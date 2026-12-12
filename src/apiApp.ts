import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db, isPostgresConfigured } from './db/index.ts';
import {
  applicationDocuments,
  applications,
  draftOtps,
  jobPosts,
  mongoIntegrations,
  tenants,
  users,
} from './db/schema.ts';
import { ensureSeeded, resetDemoData } from './db/seed.ts';
import {
  checkRateLimit,
  createCaptchaChallenge,
  createSessionToken,
  decryptDocumentPayload,
  encryptDocumentPayload,
  hashOtp,
  hashPassword,
  isSafeAssetOrHttpUrl,
  sanitizeCsvCell,
  tryDecryptDocumentPayload,
  verifyCaptchaChallenge,
  verifyPassword,
} from './lib/crypto.ts';
import {
  formatMongoError,
  getIntegrationRow,
  maskMongoUri,
  mirrorApplicationToActiveMongo,
  mirrorJobToActiveMongo,
  mirrorTenantToActiveMongo,
  sanitizeMongoUriInput,
  syncDataToMongo,
  testMongoConnection,
  validateMongoUri,
} from './lib/mongoConnector.ts';
import { getEffectiveMongoUri, getEnvMongoUri, mountStandaloneRouter } from './lib/mongoStandalone.ts';
import {
  type AuthRequest,
  requireAdmin,
  requireAuth,
  requireSuperAdmin,
} from './middleware/auth.ts';
import type { CircularStatus, PaymentChannel } from './shared/types.ts';
import {
  bulkApplicationUpdateSchema,
  isAcademicCertificateDocType,
  isAllowedDocType,
  isReferenceLetterDocType,
  jobPostSchema,
  jobPostUpdateSchema,
  mongoConfigSchema,
  parseDocumentsJson,
  paymentSchema,
  sanitizeSkillsList,
  serializeDocumentsJson,
  step1Schema,
  step2Schema,
  step3Schema,
  submitSchema,
  superAdminSubscriptionSchema,
  superAdminTenantSchema,
  tenantSettingsSchema,
} from './shared/validation.ts';

dotenv.config();

export const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '12mb' }));

const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30-minute idle timeout

function getClientIp(req: express.Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sanitizeTenantForClient<T extends Record<string, any>>(tenant: T): Omit<T, 'adminPasswordHash'> {
  const { adminPasswordHash: _omit, ...rest } = tenant;
  return rest;
}

function checkTenantClosed(tenant: { subscriptionStatus: string; subscriptionExpiry: string }): {
  isClosed: boolean;
  closedReason: 'suspended' | 'expired' | null;
} {
  if (tenant.subscriptionStatus !== 'Active') {
    return { isClosed: true, closedReason: 'suspended' };
  }
  const today = new Date().toISOString().slice(0, 10);
  if (tenant.subscriptionExpiry && tenant.subscriptionExpiry < today) {
    return { isClosed: true, closedReason: 'expired' };
  }
  return { isClosed: false, closedReason: null };
}

async function getDecryptedDocDataUri(
  applicationId: number,
  docType: 'photo' | 'signature'
): Promise<string | null> {
  const rows = await db
    .select()
    .from(applicationDocuments)
    .where(
      and(
        eq(applicationDocuments.applicationId, applicationId),
        eq(applicationDocuments.docType, docType)
      )
    );
  if (!rows[0]) return null;
  try {
    const plainB64 = decryptDocumentPayload(rows[0].encryptedData);
    return `data:${rows[0].mimeType};base64,${plainB64}`;
  } catch {
    return null;
  }
}

function getTenantCustomFields(tenant?: { customFieldsJson?: string | null } | null): Record<string, any> {
  if (!tenant?.customFieldsJson) return {};
  try {
    const parsed = JSON.parse(tenant.customFieldsJson);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function resolveJobCircularStatus(
  job: { id: number; isActive: boolean },
  tenant?: { customFieldsJson?: string | null } | null
): CircularStatus {
  if (job.isActive) return 'active';
  const cf = getTenantCustomFields(tenant);
  const stored = cf?.jobStatuses?.[String(job.id)];
  if (stored === 'paused' || stored === 'inactive' || stored === 'active') {
    return stored === 'active' ? 'paused' : stored;
  }
  return 'paused';
}

function decorateJobWithStatus<T extends { id: number; isActive: boolean }>(
  job: T,
  tenant?: { customFieldsJson?: string | null } | null
): T & { circularStatus: CircularStatus } {
  return {
    ...job,
    circularStatus: resolveJobCircularStatus(job, tenant),
  };
}

async function setTenantJobCircularStatus(
  tenantId: number,
  jobId: number,
  status: CircularStatus
): Promise<void> {
  const [tenantRow] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
  if (!tenantRow) return;
  const cf = getTenantCustomFields(tenantRow);
  const prevStatuses =
    cf.jobStatuses && typeof cf.jobStatuses === 'object' ? { ...cf.jobStatuses } : {};
  prevStatuses[String(jobId)] = status;
  cf.jobStatuses = prevStatuses;
  await db
    .update(tenants)
    .set({ customFieldsJson: JSON.stringify(cf) })
    .where(eq(tenants.id, tenantId));
}

// Health check
app.get('/api/health', (_req, res) => {
  const hasEnvMongo = Boolean(getEnvMongoUri());
  const hasEffectiveMongo = Boolean(getEffectiveMongoUri());
  const dbMode = isPostgresConfigured()
    ? 'postgres'
    : hasEffectiveMongo
    ? 'mongodb'
    : 'ephemeral';
  res.json({
    status: 'ok',
    buildVersion: '2026-12-12.1',
    features: ['fresh-step-1', 'multi-edu', 'reference-letter', 'skills-upload', 'blobs-mongo-sync'],
    dbMode,
    persistent: isPostgresConfigured() || hasEnvMongo,
    hasMongoUriEnv: hasEnvMongo,
  });
});

// Circular-in-Box Mode: Extract circular metadata via Gemini API (works across all DB modes)
app.post('/api/circular/extract', async (req, res) => {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`extract:${ip}`, 10, 60_000)) {
      return res.status(429).json({ error: 'Rate limit exceeded for circular extraction.' });
    }

    const ai = getAiClient();
    if (!ai) {
      return res.status(503).json({
        error:
          'Gemini API key is not configured in Settings > Secrets. Please configure GEMINI_API_KEY to use Circular-in-Box extraction.',
      });
    }

    const { circularText, fileBase64, mimeType } = req.body || {};
    if (!circularText && !fileBase64) {
      return res.status(400).json({ error: 'Provide circular text or upload a circular image/PDF.' });
    }

    const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
    if (fileBase64 && mimeType) {
      parts.push({
        inlineData: {
          mimeType: String(mimeType),
          data: String(fileBase64),
        },
      });
    }
    parts.push({
      text: `Extract structured recruitment circular fields from the following Bangladeshi bank/NGO/corporate job circular. Return concise Bengali and English fields.\n\n${String(circularText || '').slice(0, 6000)}`,
    });

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts },
      config: {
        systemInstruction:
          'You extract Bangladeshi recruitment circular details accurately into structured JSON. If a field is unclear, infer conservatively or return an empty string.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            bankName: { type: Type.STRING },
            positionTitleBn: { type: Type.STRING },
            positionTitleEn: { type: Type.STRING },
            educationReqBn: { type: Type.STRING },
            educationReqEn: { type: Type.STRING },
            experienceReqBn: { type: Type.STRING },
            experienceReqEn: { type: Type.STRING },
            ageLimitBn: { type: Type.STRING },
            ageLimitEn: { type: Type.STRING },
            feeAmountBdt: { type: Type.INTEGER },
            deadlineDate: { type: Type.STRING, description: 'YYYY-MM-DD if known' },
            vacancies: { type: Type.INTEGER },
            summaryBn: { type: Type.STRING },
            summaryEn: { type: Type.STRING },
          },
        },
      },
    });

    const extracted = JSON.parse((response.text ?? '{}').trim());
    res.json({ extracted });
  } catch (error: any) {
    console.error('Circular extraction failed:', error);
    res.status(500).json({
      error: error?.message || 'Failed to extract circular fields.',
    });
  }
});

if (!isPostgresConfigured()) {
  mountStandaloneRouter(app);
} else {

// Public: Single Active Public Portal (No public tenant list exposed)
app.get('/api/public/portal', async (_req, res) => {
  try {
    await ensureSeeded();
    const activeRows = await db
      .select()
      .from(tenants)
      .where(eq(tenants.isActivePublic, true))
      .orderBy(tenants.id);

    let tenant = activeRows[0];
    if (!tenant) {
      const all = await db.select().from(tenants).orderBy(tenants.id);
      tenant = all[0];
    }
    if (!tenant) {
      return res.status(404).json({ error: 'No public recruitment portal configured.' });
    }

    const closure = checkTenantClosed(tenant);
    const jobs = closure.isClosed
      ? []
      : await db
          .select()
          .from(jobPosts)
          .where(and(eq(jobPosts.tenantId, tenant.id), eq(jobPosts.isActive, true)))
          .orderBy(jobPosts.id);

    res.json({
      tenant: sanitizeTenantForClient(tenant),
      jobs: jobs.map((j) => decorateJobWithStatus(j, tenant)),
      isClosed: closure.isClosed,
      closedReason: closure.closedReason,
    });
  } catch (error) {
    console.error('Error loading active public portal:', error);
    res.status(500).json({ error: 'Failed to load public portal.' });
  }
});

// Public: Get single tenant + active job circulars by slug
app.get('/api/tenants/:slug', async (req, res) => {
  try {
    await ensureSeeded();
    const slug = String(req.params.slug || '').trim();
    const rows = await db.select().from(tenants).where(eq(tenants.slug, slug));
    const tenant = rows[0];
    if (!tenant) {
      return res.status(404).json({ error: 'Recruitment portal not found.' });
    }
    const closure = checkTenantClosed(tenant);
    const jobs = closure.isClosed
      ? []
      : await db
          .select()
          .from(jobPosts)
          .where(and(eq(jobPosts.tenantId, tenant.id), eq(jobPosts.isActive, true)))
          .orderBy(jobPosts.id);

    res.json({
      tenant: sanitizeTenantForClient(tenant),
      jobs: jobs.map((j) => decorateJobWithStatus(j, tenant)),
      isClosed: closure.isClosed,
      closedReason: closure.closedReason,
    });
  } catch (error) {
    console.error('Error loading tenant portal:', error);
    res.status(500).json({ error: 'Failed to load job portal.' });
  }
});

// Hidden Auth: Client Admin & Super Admin Login (in-memory Bearer token)
app.post('/api/auth/login', async (req, res) => {
  try {
    await ensureSeeded();
    const ip = getClientIp(req);
    if (!checkRateLimit(`login:${ip}`, 20, 60_000)) {
      return res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
    }

    const { mode, username, password } = req.body || {};
    const cleanUser = String(username || '').trim();
    const cleanPass = String(password || '');

    if (!cleanUser || !cleanPass) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    if (mode === 'super_admin') {
      if (cleanUser !== 'superadmin') {
        return res.status(401).json({ error: 'Invalid Super Admin credentials.' });
      }
      const superRows = await db
        .select()
        .from(users)
        .where(eq(users.uid, 'local-superadmin'));
      const superRow = superRows[0];
      const envOverride = process.env.SUPER_ADMIN_PASSWORD;
      const valid = envOverride
        ? cleanPass === envOverride
        : verifyPassword(cleanPass, superRow?.passwordHash);

      if (!valid) {
        return res.status(401).json({ error: 'Invalid Super Admin credentials.' });
      }

      const token = createSessionToken({
        role: 'super_admin',
        username: 'superadmin',
        tenantId: null,
        email: superRow?.email || 'superadmin@banglabank.saas',
      });

      return res.json({
        token,
        user: {
          role: 'super_admin',
          username: 'superadmin',
          tenantId: null,
          email: superRow?.email || 'superadmin@banglabank.saas',
        },
      });
    }

    // Client Admin login: prioritize currently active public tenant if username matches multiple
    const matchingTenants = await db
      .select()
      .from(tenants)
      .where(eq(tenants.adminUsername, cleanUser))
      .orderBy(desc(tenants.isActivePublic), tenants.id);

    const matchedTenant = matchingTenants.find((t) =>
      verifyPassword(cleanPass, t.adminPasswordHash)
    );

    if (!matchedTenant) {
      return res.status(401).json({ error: 'Invalid Organization Admin username or password.' });
    }

    const token = createSessionToken({
      role: 'tenant_admin',
      username: matchedTenant.adminUsername,
      tenantId: matchedTenant.id,
      email: matchedTenant.helplineEmail,
    });

    return res.json({
      token,
      user: {
        role: 'tenant_admin',
        username: matchedTenant.adminUsername,
        tenantId: matchedTenant.id,
        tenantSlug: matchedTenant.slug,
        email: matchedTenant.helplineEmail,
      },
      tenant: sanitizeTenantForClient(matchedTenant),
    });
  } catch (error) {
    console.error('Auth login error:', error);
    res.status(500).json({ error: 'Authentication service failed.' });
  }
});

// Public: Generate Step 2 Captcha challenge
app.get('/api/captcha', (req, res) => {
  const ip = getClientIp(req);
  if (!checkRateLimit(`captcha:${ip}`, 40, 60_000)) {
    return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
  }
  res.json(createCaptchaChallenge());
});

// Public: Start a new application draft
app.post('/api/applications/start', async (req, res) => {
  try {
    await ensureSeeded();
    const ip = getClientIp(req);
    if (!checkRateLimit(`start:${ip}`, 25, 60_000)) {
      return res.status(429).json({ error: 'Rate limit exceeded. Please wait.' });
    }

    const { tenantSlug, jobPostId } = req.body || {};
    const tenantRows = await db
      .select()
      .from(tenants)
      .where(eq(tenants.slug, String(tenantSlug || '')));
    const tenant = tenantRows[0];
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found.' });
    }

    const closure = checkTenantClosed(tenant);
    if (closure.isClosed) {
      return res.status(403).json({
        error: 'Recruitment portal is currently suspended or expired.',
      });
    }

    let validJobId: number | null = null;
    if (jobPostId) {
      const parsed = step1Schema.safeParse({ jobPostId: Number(jobPostId) });
      if (parsed.success) {
        const jobRows = await db
          .select()
          .from(jobPosts)
          .where(
            and(
              eq(jobPosts.id, parsed.data.jobPostId),
              eq(jobPosts.tenantId, tenant.id),
              eq(jobPosts.isActive, true)
            )
          );
        if (jobRows[0]) validJobId = jobRows[0].id;
      }
    }

    const draftToken = crypto.randomUUID();
    const initialStep = 1;

    const [created] = await db
      .insert(applications)
      .values({
        tenantId: tenant.id,
        jobPostId: validJobId,
        draftToken,
        currentStep: initialStep,
        maxStepReached: initialStep,
        status: 'draft',
        paymentStatus: 'unpaid',
        lastActivityAt: new Date(),
      })
      .returning();

    res.status(201).json({
      draftToken: created.draftToken,
      application: created,
    });
  } catch (error) {
    console.error('Failed to start application:', error);
    res.status(500).json({ error: 'Could not initialize application draft.' });
  }
});

// Public: Fetch draft by draftToken
app.get('/api/applications/draft/:draftToken', async (req, res) => {
  try {
    const token = String(req.params.draftToken || '').trim();
    const rows = await db
      .select()
      .from(applications)
      .where(eq(applications.draftToken, token));
    const appRow = rows[0];

    if (!appRow) {
      return res.status(404).json({ error: 'Draft not found.' });
    }

    const lastAct = appRow.lastActivityAt ? new Date(appRow.lastActivityAt).getTime() : Date.now();
    const idleExpired =
      appRow.status === 'draft' && Date.now() - lastAct > IDLE_TIMEOUT_MS;

    const docs = await db
      .select()
      .from(applicationDocuments)
      .where(eq(applicationDocuments.applicationId, appRow.id));

    const docsWithPreview = docs.map((d) => {
      let dataUri = '';
      try {
        const plainB64 = decryptDocumentPayload(d.encryptedData);
        dataUri = `data:${d.mimeType};base64,${plainB64}`;
      } catch {
        dataUri = '';
      }
      return {
        id: d.id,
        docType: d.docType,
        fileName: d.fileName,
        mimeType: d.mimeType,
        fileSize: d.fileSize,
        dataUri,
      };
    });

    res.json({
      application: appRow,
      documents: docsWithPreview,
      idleExpired,
    });
  } catch (error) {
    console.error('Failed to fetch draft:', error);
    res.status(500).json({ error: 'Failed to load saved application.' });
  }
});

// Public: Touch draft activity (keep-alive or resume after OTP)
app.post('/api/applications/:draftToken/ping', async (req, res) => {
  try {
    const token = String(req.params.draftToken || '').trim();
    await db
      .update(applications)
      .set({ lastActivityAt: new Date() })
      .where(eq(applications.draftToken, token));
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to refresh session.' });
  }
});

// Public: Save Steps 1, 2, 3, or 4
app.put('/api/applications/:draftToken/step/:stepNum', async (req, res) => {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`step:${ip}`, 30, 60_000)) {
      return res.status(429).json({ error: 'Too many save requests. Please slow down.' });
    }

    const token = String(req.params.draftToken || '').trim();
    const stepNum = Number(req.params.stepNum);
    const rows = await db
      .select()
      .from(applications)
      .where(eq(applications.draftToken, token));
    const existing = rows[0];

    if (!existing) {
      return res.status(404).json({ error: 'Application draft not found.' });
    }
    if (existing.status === 'verified' || existing.status === 'submitted_pending') {
      return res.status(400).json({ error: 'Submitted applications cannot be edited.' });
    }

    if (stepNum === 1) {
      const parsed = step1Schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid position' });
      }
      const jobRows = await db
        .select()
        .from(jobPosts)
        .where(
          and(
            eq(jobPosts.id, parsed.data.jobPostId),
            eq(jobPosts.tenantId, existing.tenantId),
            eq(jobPosts.isActive, true)
          )
        );
      if (!jobRows[0]) {
        return res.status(400).json({ error: 'Selected position is unavailable.' });
      }
      const [updated] = await db
        .update(applications)
        .set({
          jobPostId: parsed.data.jobPostId,
          currentStep: Math.max(existing.currentStep, 2),
          maxStepReached: Math.max(existing.maxStepReached, 2),
          lastActivityAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(applications.id, existing.id))
        .returning();
      void mirrorApplicationToActiveMongo(existing.id);
      return res.json({ application: updated });
    }

    if (stepNum === 2) {
      if (req.body?.website_url && String(req.body.website_url).trim().length > 0) {
        return res.status(400).json({ error: 'Automated submission blocked.' });
      }
      const parsed = step2Schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid personal details',
          issues: parsed.error.issues,
        });
      }
      if (!verifyCaptchaChallenge(parsed.data.captchaId, parsed.data.captchaAnswer)) {
        return res.status(400).json({
          error: 'Security math verification failed or expired. Please try again.',
          field: 'captchaAnswer',
        });
      }

      const [updated] = await db
        .update(applications)
        .set({
          fullName: parsed.data.fullName,
          fatherName: parsed.data.fatherName,
          motherName: parsed.data.motherName,
          dob: parsed.data.dob,
          nid: parsed.data.nid,
          mobile: parsed.data.mobile,
          email: parsed.data.email,
          district: parsed.data.district,
          presentAddress: parsed.data.presentAddress,
          expectedSalary: parsed.data.expectedSalary,
          currentStep: Math.max(existing.currentStep, 3),
          maxStepReached: Math.max(existing.maxStepReached, 3),
          lastActivityAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(applications.id, existing.id))
        .returning();
      void mirrorApplicationToActiveMongo(existing.id);
      return res.json({ application: updated });
    }

    if (stepNum === 3) {
      const parsed = step3Schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid education or experience data',
        });
      }
      const [updated] = await db
        .update(applications)
        .set({
          educationJson: JSON.stringify(parsed.data.education),
          experienceJson: JSON.stringify(parsed.data.experience),
          currentStep: Math.max(existing.currentStep, 4),
          maxStepReached: Math.max(existing.maxStepReached, 4),
          lastActivityAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(applications.id, existing.id))
        .returning();
      void mirrorApplicationToActiveMongo(existing.id);
      return res.json({ application: updated });
    }

    if (stepNum === 4) {
      const docs = await db
        .select({
          docType: applicationDocuments.docType,
          fileName: applicationDocuments.fileName,
          mimeType: applicationDocuments.mimeType,
          fileSize: applicationDocuments.fileSize,
        })
        .from(applicationDocuments)
        .where(eq(applicationDocuments.applicationId, existing.id));
      const uploadedTypes = new Set(docs.map((d) => d.docType));
      const missing: string[] = [];
      for (const reqDoc of ['photo', 'signature', 'cv']) {
        if (!uploadedTypes.has(reqDoc)) missing.push(reqDoc);
      }
      if (!docs.some((d) => isAcademicCertificateDocType(d.docType))) {
        missing.push('certificate');
      }
      if (!docs.some((d) => isReferenceLetterDocType(d.docType))) {
        missing.push('reference_letter');
      }
      const hasDualNid = uploadedTypes.has('nid_front') && uploadedTypes.has('nid_back');
      if (!hasDualNid && !uploadedTypes.has('nid')) {
        if (!uploadedTypes.has('nid_front')) missing.push('nid_front');
        if (!uploadedTypes.has('nid_back')) missing.push('nid_back');
      }
      if (missing.length > 0) {
        return res.status(400).json({
          error: `Please upload all required documents: ${missing.join(', ')}`,
        });
      }
      const parsedDocsMeta = parseDocumentsJson(existing.documentsJson);
      const nextSkills = Array.isArray(req.body?.skills)
        ? sanitizeSkillsList(req.body.skills)
        : parsedDocsMeta.skills;
      const summaryMap: Record<string, { fileName: string; mimeType: string; fileSize: number }> = {};
      for (const d of docs) {
        summaryMap[d.docType] = {
          fileName: d.fileName,
          mimeType: d.mimeType,
          fileSize: d.fileSize,
        };
      }
      const [updated] = await db
        .update(applications)
        .set({
          documentsJson: serializeDocumentsJson(summaryMap, nextSkills, {
            waitingReason: parsedDocsMeta.waitingReason,
            waitingDuration: parsedDocsMeta.waitingDuration,
          }),
          currentStep: Math.max(existing.currentStep, 5),
          maxStepReached: Math.max(existing.maxStepReached, 5),
          lastActivityAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(applications.id, existing.id))
        .returning();
      void mirrorApplicationToActiveMongo(existing.id);
      return res.json({ application: updated });
    }

    return res.status(400).json({ error: 'Unsupported step number.' });
  } catch (error) {
    console.error('Error saving wizard step:', error);
    res.status(500).json({ error: 'Failed to save step.' });
  }
});

// Public: Save applicant skills list on draft
app.put('/api/applications/:draftToken/skills', async (req, res) => {
  try {
    const token = String(req.params.draftToken || '').trim();
    const rows = await db
      .select()
      .from(applications)
      .where(eq(applications.draftToken, token));
    const appRow = rows[0];
    if (!appRow) return res.status(404).json({ error: 'Draft not found.' });
    if (appRow.status === 'verified' || appRow.status === 'submitted_pending') {
      return res.status(400).json({ error: 'Cannot modify skills after submission.' });
    }

    const skills = sanitizeSkillsList(req.body?.skills);
    const { summaries, waitingReason, waitingDuration } = parseDocumentsJson(appRow.documentsJson);
    const [updated] = await db
      .update(applications)
      .set({
        documentsJson: serializeDocumentsJson(summaries, skills, {
          waitingReason,
          waitingDuration,
        }),
        lastActivityAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(applications.id, appRow.id))
      .returning();

    void mirrorApplicationToActiveMongo(appRow.id);
    res.json({ skills, application: updated });
  } catch (error) {
    console.error('Save skills error:', error);
    res.status(500).json({ error: 'Failed to save skills.' });
  }
});

// Public: Upload & encrypt document (photo, signature, nid_front, nid_back, certificate*, skill_certificate*, reference_letter*, cv)
app.post('/api/applications/:draftToken/documents', async (req, res) => {
  try {
    const token = String(req.params.draftToken || '').trim();
    const { docType, fileName, mimeType, base64Data } = req.body || {};

    if (!isAllowedDocType(docType)) {
      return res.status(400).json({ error: 'Invalid document type.' });
    }

    const normalizedMime =
      String(mimeType || '').toLowerCase() === 'image/jpg'
        ? 'image/jpeg'
        : String(mimeType || '').toLowerCase();
    const isImageOnly = docType === 'photo' || docType === 'signature';
    const allowedMimes = isImageOnly
      ? ['image/jpeg', 'image/png', 'image/webp']
      : ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

    if (!allowedMimes.includes(normalizedMime)) {
      return res.status(400).json({
        error: isImageOnly
          ? `${docType === 'photo' ? 'Passport photo' : 'Signature'} must be JPG, PNG, or WebP.`
          : 'Document must be JPG, PNG, WebP, or PDF.',
      });
    }

    const cleanBase64 = typeof base64Data === 'string'
      ? base64Data.replace(/^data:[^;]+;base64,/, '')
      : '';
    if (cleanBase64.length < 16) {
      return res.status(400).json({ error: 'File payload missing.' });
    }

    const rawBytes = Math.floor((cleanBase64.length * 3) / 4);
    if (rawBytes > 2.2 * 1024 * 1024) {
      return res.status(400).json({ error: 'File exceeds maximum 2MB size limit.' });
    }

    const rows = await db
      .select()
      .from(applications)
      .where(eq(applications.draftToken, token));
    const appRow = rows[0];
    if (!appRow) {
      return res.status(404).json({ error: 'Draft not found.' });
    }
    if (appRow.status === 'verified' || appRow.status === 'submitted_pending') {
      return res.status(400).json({ error: 'Cannot modify documents after submission.' });
    }

    const encrypted = encryptDocumentPayload(cleanBase64);

    await db
      .delete(applicationDocuments)
      .where(
        and(
          eq(applicationDocuments.applicationId, appRow.id),
          eq(applicationDocuments.docType, docType)
        )
      );

    const [savedDoc] = await db
      .insert(applicationDocuments)
      .values({
        applicationId: appRow.id,
        docType,
        fileName: String(fileName || `${docType}.bin`).slice(0, 120),
        mimeType: normalizedMime,
        fileSize: rawBytes,
        encryptedData: encrypted,
      })
      .returning({
        id: applicationDocuments.id,
        docType: applicationDocuments.docType,
        fileName: applicationDocuments.fileName,
        mimeType: applicationDocuments.mimeType,
        fileSize: applicationDocuments.fileSize,
      });

    const allDocs = await db
      .select({
        docType: applicationDocuments.docType,
        fileName: applicationDocuments.fileName,
        mimeType: applicationDocuments.mimeType,
        fileSize: applicationDocuments.fileSize,
      })
      .from(applicationDocuments)
      .where(eq(applicationDocuments.applicationId, appRow.id));

    const summaryMap: Record<string, { fileName: string; mimeType: string; fileSize: number }> = {};
    for (const d of allDocs) {
      summaryMap[d.docType] = {
        fileName: d.fileName,
        mimeType: d.mimeType,
        fileSize: d.fileSize,
      };
    }
    const parsedMeta = parseDocumentsJson(appRow.documentsJson);
    const existingSkills = parsedMeta.skills;

    await db
      .update(applications)
      .set({
        documentsJson: serializeDocumentsJson(summaryMap, existingSkills, {
          waitingReason: parsedMeta.waitingReason,
          waitingDuration: parsedMeta.waitingDuration,
        }),
        lastActivityAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(applications.id, appRow.id));

    void mirrorApplicationToActiveMongo(appRow.id);

    res.status(201).json({
      document: {
        ...savedDoc,
        dataUri: `data:${normalizedMime};base64,${cleanBase64}`,
      },
    });
  } catch (error) {
    console.error('Document upload error:', error);
    res.status(500).json({ error: 'Failed to encrypt and store document.' });
  }
});

// Public: Remove document from draft
app.delete('/api/applications/:draftToken/documents/:docType', async (req, res) => {
  try {
    const token = String(req.params.draftToken || '').trim();
    const docType = String(req.params.docType || '').trim();
    const rows = await db
      .select()
      .from(applications)
      .where(eq(applications.draftToken, token));
    const appRow = rows[0];
    if (!appRow) return res.status(404).json({ error: 'Draft not found.' });
    if (appRow.status === 'verified' || appRow.status === 'submitted_pending') {
      return res.status(400).json({ error: 'Cannot modify documents after submission.' });
    }

    await db
      .delete(applicationDocuments)
      .where(
        and(
          eq(applicationDocuments.applicationId, appRow.id),
          eq(applicationDocuments.docType, docType)
        )
      );

    const remainingDocs = await db
      .select({
        docType: applicationDocuments.docType,
        fileName: applicationDocuments.fileName,
        mimeType: applicationDocuments.mimeType,
        fileSize: applicationDocuments.fileSize,
      })
      .from(applicationDocuments)
      .where(eq(applicationDocuments.applicationId, appRow.id));

    const summaryMap: Record<string, { fileName: string; mimeType: string; fileSize: number }> = {};
    for (const d of remainingDocs) {
      summaryMap[d.docType] = {
        fileName: d.fileName,
        mimeType: d.mimeType,
        fileSize: d.fileSize,
      };
    }
    const parsedMeta = parseDocumentsJson(appRow.documentsJson);
    const existingSkills = parsedMeta.skills;
    await db
      .update(applications)
      .set({
        documentsJson: serializeDocumentsJson(summaryMap, existingSkills, {
          waitingReason: parsedMeta.waitingReason,
          waitingDuration: parsedMeta.waitingDuration,
        }),
        lastActivityAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(applications.id, appRow.id));

    void mirrorApplicationToActiveMongo(appRow.id);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete document.' });
  }
});

// Public: Step 5 Payment Gate (Dynamic Gateway Validation + Duplicate TrxID Detection)
app.post('/api/applications/:draftToken/payment', async (req, res) => {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`pay:${ip}`, 15, 60_000)) {
      return res.status(429).json({ error: 'Too many payment attempts. Please wait.' });
    }

    const token = String(req.params.draftToken || '').trim();
    const parsed = paymentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid payment details',
      });
    }

    const rows = await db
      .select()
      .from(applications)
      .where(eq(applications.draftToken, token));
    const existing = rows[0];
    if (!existing) {
      return res.status(404).json({ error: 'Application draft not found.' });
    }

    // Validate selected paymentMethod against tenant's configured active gateways
    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, existing.tenantId));
    if (tenant) {
      try {
        const channels: PaymentChannel[] = JSON.parse(tenant.paymentConfigJson);
        const activeChannels = channels.filter((c) => c.isActive !== false);
        if (
          activeChannels.length > 0 &&
          !activeChannels.some(
            (c) => c.method.toLowerCase() === parsed.data.paymentMethod.trim().toLowerCase()
          )
        ) {
          return res.status(400).json({
            error: 'Selected payment gateway is not currently active for this organization.',
          });
        }
      } catch {
        // allow fallback
      }
    }

    const normalizedTrx = parsed.data.trxId.trim().toUpperCase();

    const duplicates = await db
      .select({ id: applications.id, status: applications.status })
      .from(applications)
      .where(
        and(
          ilike(applications.trxId, normalizedTrx),
          sql`${applications.id} != ${existing.id}`,
          sql`${applications.status} != 'rejected'`
        )
      );

    if (duplicates.length > 0) {
      return res.status(409).json({
        error:
          'এই Transaction ID (TrxID) ইতিমধ্যে অন্য একটি আবেদনে ব্যবহৃত হয়েছে। প্রতিটি আবেদনের জন্য স্বতন্ত্র TrxID আবশ্যক। / Duplicate Transaction ID detected. This TrxID has already been used.',
      });
    }

    const [updated] = await db
      .update(applications)
      .set({
        paymentMethod: parsed.data.paymentMethod.trim(),
        senderNumber: parsed.data.senderNumber,
        trxId: normalizedTrx,
        paymentStatus: 'verifying',
        status: 'payment_verifying',
        currentStep: 6,
        maxStepReached: 6,
        lastActivityAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(applications.id, existing.id))
      .returning();

    void mirrorApplicationToActiveMongo(updated.id);

    res.json({ application: updated });
  } catch (error) {
    console.error('Payment gate error:', error);
    res.status(500).json({ error: 'Payment verification check failed.' });
  }
});

// Public: Step 6 Final Submit
app.post('/api/applications/:draftToken/submit', async (req, res) => {
  try {
    const token = String(req.params.draftToken || '').trim();
    const parsed = submitSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Declaration must be accepted.',
      });
    }

    const rows = await db
      .select()
      .from(applications)
      .where(eq(applications.draftToken, token));
    const existing = rows[0];
    if (!existing) {
      return res.status(404).json({ error: 'Application not found.' });
    }

    if (existing.successToken && existing.applicationCode) {
      return res.json({
        successToken: existing.successToken,
        applicationCode: existing.applicationCode,
      });
    }

    if (
      !existing.trxId ||
      (existing.paymentStatus !== 'verifying' && existing.paymentStatus !== 'approved')
    ) {
      return res.status(403).json({
        error:
          'Payment verification is incomplete. Step 6 remains locked until a valid TrxID is submitted in Step 5.',
      });
    }

    if (!existing.jobPostId || !existing.fullName || !existing.nid || !existing.mobile) {
      return res.status(400).json({
        error: 'Incomplete application profile. Please review earlier steps.',
      });
    }

    const result = await db.transaction(async (tx) => {
      const [updatedTenant] = await tx
        .update(tenants)
        .set({
          appSequence: sql`${tenants.appSequence} + 1`,
        })
        .where(eq(tenants.id, existing.tenantId))
        .returning();

      const year = new Date().getFullYear();
      const paddedSeq = String(updatedTenant.appSequence).padStart(6, '0');
      const applicationCode = `${updatedTenant.idPrefix}-${year}-${paddedSeq}`;
      const successToken = crypto.randomBytes(24).toString('hex');

      const [finalized] = await tx
        .update(applications)
        .set({
          applicationCode,
          successToken,
          declarationAccepted: true,
          status:
            existing.paymentStatus === 'approved' ? 'verified' : 'submitted_pending',
          submittedAt: new Date(),
          lastActivityAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(applications.id, existing.id))
        .returning();

      return finalized;
    });

    await mirrorApplicationToActiveMongo(result.id);

    res.json({
      successToken: result.successToken,
      applicationCode: result.applicationCode,
    });
  } catch (error) {
    console.error('Final submit error:', error);
    res.status(500).json({ error: 'Failed to finalize application.' });
  }
});

// Public: One-time / token-protected success screen payload
app.get('/api/applications/success/:token', async (req, res) => {
  try {
    const token = String(req.params.token || '').trim();
    const rows = await db
      .select()
      .from(applications)
      .where(eq(applications.successToken, token));
    const appRow = rows[0];
    if (!appRow) {
      return res.status(404).json({ error: 'Protected registration link not found or expired.' });
    }

    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, appRow.tenantId));
    const [job] = appRow.jobPostId
      ? await db.select().from(jobPosts).where(eq(jobPosts.id, appRow.jobPostId))
      : [null];

    const isFirstView = !appRow.successViewedAt;
    const viewedAgoMs = appRow.successViewedAt
      ? Date.now() - new Date(appRow.successViewedAt).getTime()
      : 0;

    const linkExpiredAfterView = !isFirstView && viewedAgoMs > 10 * 60 * 1000;

    if (isFirstView) {
      await db
        .update(applications)
        .set({ successViewedAt: new Date() })
        .where(eq(applications.id, appRow.id));
    }

    if (linkExpiredAfterView) {
      return res.status(410).json({
        expired: true,
        applicationCode: appRow.applicationCode,
        tenantSlug: tenant?.slug,
        error:
          'This one-time confirmation link has been sealed after viewing. Use your Application ID on the Track / Download Applicant Copy page.',
      });
    }

    const [photoDataUri, signatureDataUri] = await Promise.all([
      getDecryptedDocDataUri(appRow.id, 'photo'),
      getDecryptedDocDataUri(appRow.id, 'signature'),
    ]);

    res.json({
      isFirstView,
      application: {
        applicationCode: appRow.applicationCode,
        fullName: appRow.fullName,
        fatherName: appRow.fatherName,
        motherName: appRow.motherName,
        dob: appRow.dob,
        nid: appRow.nid,
        mobile: appRow.mobile,
        email: appRow.email,
        district: appRow.district,
        presentAddress: appRow.presentAddress,
        education: appRow.educationJson ? JSON.parse(appRow.educationJson) : [],
        experience: appRow.experienceJson ? JSON.parse(appRow.experienceJson) : [],
        paymentMethod: appRow.paymentMethod,
        trxId: appRow.trxId,
        paymentStatus: appRow.paymentStatus,
        status: appRow.status,
        examSeatPlan: appRow.examSeatPlan,
        submittedAt: appRow.submittedAt,
        updatedAt: appRow.updatedAt,
      },
      tenant: tenant ? sanitizeTenantForClient(tenant) : null,
      job,
      photoDataUri,
      signatureDataUri,
    });
  } catch (error) {
    console.error('Success screen load error:', error);
    res.status(500).json({ error: 'Failed to load confirmation card.' });
  }
});

// Public: Track & Download Applicant Copy by exact Application ID
app.get('/api/status', async (req, res) => {
  try {
    await ensureSeeded();
    const code = String(req.query.id || '').trim().toUpperCase();
    if (!code) {
      return res.status(400).json({ error: 'Application ID is required.' });
    }

    const rows = await db
      .select()
      .from(applications)
      .where(ilike(applications.applicationCode, code));

    const match = rows[0];
    if (!match) {
      return res.status(404).json({ error: 'No application found with that ID.' });
    }

    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, match.tenantId));

    const [job] = match.jobPostId
      ? await db
          .select({
            titleBn: jobPosts.titleBn,
            titleEn: jobPosts.titleEn,
            code: jobPosts.code,
            deadlineDate: jobPosts.deadlineDate,
          })
          .from(jobPosts)
          .where(eq(jobPosts.id, match.jobPostId))
      : [null];

    const [photoDataUri, signatureDataUri] = await Promise.all([
      getDecryptedDocDataUri(match.id, 'photo'),
      getDecryptedDocDataUri(match.id, 'signature'),
    ]);

    const rawNid = match.nid || '';
    const maskedNid =
      rawNid.length > 4 ? `${'*'.repeat(rawNid.length - 4)}${rawNid.slice(-4)}` : rawNid;
    const parsedMeta = parseDocumentsJson(match.documentsJson);

    res.json({
      applicationCode: match.applicationCode,
      status: match.status,
      paymentStatus: match.paymentStatus,
      submittedAt: match.submittedAt,
      updatedAt: match.updatedAt,
      fullName: match.fullName,
      fatherName: match.fatherName,
      motherName: match.motherName,
      dob: match.dob,
      nid: maskedNid,
      mobile: match.mobile,
      email: match.email,
      district: match.district,
      presentAddress: match.presentAddress,
      paymentMethod: match.paymentMethod,
      trxId: match.trxId,
      examSeatPlan: match.examSeatPlan,
      adminNotes: match.adminNotes || null,
      waitingReason: parsedMeta.waitingReason || null,
      waitingDuration: parsedMeta.waitingDuration || null,
      education: match.educationJson ? JSON.parse(match.educationJson) : [],
      experience: match.experienceJson ? JSON.parse(match.experienceJson) : [],
      photoDataUri,
      signatureDataUri,
      tenant: tenant ? sanitizeTenantForClient(tenant) : null,
      job,
    });
  } catch (error) {
    console.error('Status lookup error:', error);
    res.status(500).json({ error: 'Failed to look up application status.' });
  }
});

// Public: Draft Recovery via Mobile + OTP
app.post('/api/otp/request', async (req, res) => {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`otp:${ip}`, 10, 60_000)) {
      return res.status(429).json({ error: 'Too many OTP requests. Please wait a minute.' });
    }

    const { tenantSlug, mobile } = req.body || {};
    const cleanMobile = String(mobile || '').trim();
    if (!/^01[3-9]\d{8}$/.test(cleanMobile)) {
      return res.status(400).json({ error: 'Enter a valid 11-digit BD mobile number.' });
    }

    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.slug, String(tenantSlug || '')));
    if (!tenant) {
      return res.status(404).json({ error: 'Recruitment portal not found.' });
    }

    const matchingDrafts = await db
      .select({ id: applications.id })
      .from(applications)
      .where(
        and(
          eq(applications.tenantId, tenant.id),
          eq(applications.mobile, cleanMobile),
          or(eq(applications.status, 'draft'), eq(applications.status, 'payment_verifying'))
        )
      );

    if (matchingDrafts.length === 0) {
      return res.status(404).json({
        error: 'No saved draft found for this mobile number under this portal.',
      });
    }

    const otpCode = String(crypto.randomInt(100000, 999999));
    const otpHash = hashOtp(cleanMobile, otpCode);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await db.insert(draftOtps).values({
      tenantId: tenant.id,
      mobile: cleanMobile,
      otpCodeHash: otpHash,
      expiresAt,
      attempts: 0,
    });

    res.json({
      sent: true,
      expiresInMinutes: 10,
      demoOtpHint: process.env.SMS_API_KEY ? undefined : otpCode,
    });
  } catch (error) {
    console.error('OTP request error:', error);
    res.status(500).json({ error: 'Failed to generate recovery OTP.' });
  }
});

app.post('/api/otp/verify', async (req, res) => {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`otpverify:${ip}`, 15, 60_000)) {
      return res.status(429).json({ error: 'Too many OTP verification attempts.' });
    }

    const { tenantSlug, mobile, otp } = req.body || {};
    const cleanMobile = String(mobile || '').trim();
    const cleanOtp = String(otp || '').trim();

    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.slug, String(tenantSlug || '')));
    if (!tenant) return res.status(404).json({ error: 'Recruitment portal not found.' });

    const otpRows = await db
      .select()
      .from(draftOtps)
      .where(and(eq(draftOtps.tenantId, tenant.id), eq(draftOtps.mobile, cleanMobile)))
      .orderBy(desc(draftOtps.createdAt));

    const latestOtp = otpRows[0];
    if (!latestOtp || new Date(latestOtp.expiresAt).getTime() < Date.now()) {
      return res.status(400).json({ error: 'OTP expired or not requested.' });
    }
    if (latestOtp.attempts >= 5) {
      return res.status(429).json({ error: 'Too many failed OTP attempts. Request a new OTP.' });
    }

    const expectedHash = hashOtp(cleanMobile, cleanOtp);
    if (expectedHash !== latestOtp.otpCodeHash) {
      await db
        .update(draftOtps)
        .set({ attempts: latestOtp.attempts + 1 })
        .where(eq(draftOtps.id, latestOtp.id));
      return res.status(400).json({ error: 'Invalid OTP code.' });
    }

    const drafts = await db
      .select({
        draftToken: applications.draftToken,
        currentStep: applications.currentStep,
        fullName: applications.fullName,
        updatedAt: applications.updatedAt,
      })
      .from(applications)
      .where(
        and(
          eq(applications.tenantId, tenant.id),
          eq(applications.mobile, cleanMobile),
          or(eq(applications.status, 'draft'), eq(applications.status, 'payment_verifying'))
        )
      )
      .orderBy(desc(applications.updatedAt));

    if (!drafts[0]) {
      return res.status(404).json({ error: 'No active draft found.' });
    }

    await db
      .update(applications)
      .set({ lastActivityAt: new Date() })
      .where(eq(applications.draftToken, drafts[0].draftToken));

    res.json({ draftToken: drafts[0].draftToken, drafts });
  } catch (error) {
    console.error('OTP verify error:', error);
    res.status(500).json({ error: 'Failed to verify OTP.' });
  }
});

// (Circular-in-Box extraction mounted above for all runtime modes)

// ================= SUPER ADMIN ROUTES (Hidden Multi-Tenant SaaS Control) =================

app.get(
  '/api/super-admin/tenants',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (_req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const [allTenants, allApps, allJobs] = await Promise.all([
        db.select().from(tenants).orderBy(tenants.id),
        db.select().from(applications).orderBy(desc(applications.updatedAt)),
        db.select().from(jobPosts),
      ]);

      const tenantMap = new Map(allTenants.map((t) => [t.id, t]));
      const jobMap = new Map(allJobs.map((j) => [j.id, j]));

      const statsByTenant = new Map<
        number,
        { total: number; verified: number; pending: number; revenueBdt: number }
      >();
      for (const t of allTenants) {
        statsByTenant.set(t.id, { total: 0, verified: 0, pending: 0, revenueBdt: 0 });
      }

      for (const a of allApps) {
        const entry = statsByTenant.get(a.tenantId);
        if (!entry) continue;
        entry.total += 1;
        if (a.status === 'verified') entry.verified += 1;
        if (a.status === 'submitted_pending' || a.status === 'payment_verifying') {
          entry.pending += 1;
        }
        if (a.paymentMethod && a.paymentStatus !== 'unpaid' && a.paymentStatus !== 'rejected') {
          const fee = tenantMap.get(a.tenantId)?.feeAmount ?? 500;
          entry.revenueBdt += fee;
        }
      }

      const activeJobsByTenant = new Map<number, number>();
      for (const j of allJobs) {
        if (j.isActive) {
          activeJobsByTenant.set(j.tenantId, (activeJobsByTenant.get(j.tenantId) || 0) + 1);
        }
      }

      const today = new Date().toISOString().slice(0, 10);
      const in30Days = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

      const enriched = allTenants.map((t) => {
        const st = statsByTenant.get(t.id) || { total: 0, verified: 0, pending: 0, revenueBdt: 0 };
        return {
          ...sanitizeTenantForClient(t),
          applicantCount: st.total,
          verifiedCount: st.verified,
          pendingCount: st.pending,
          activeJobCount: activeJobsByTenant.get(t.id) || 0,
          revenueBdt: st.revenueBdt,
        };
      });

      const platformStats = {
        totalOrgs: enriched.length,
        activeSubs: enriched.filter((t) => t.subscriptionStatus === 'Active' && t.subscriptionExpiry >= today).length,
        suspendedSubs: enriched.filter((t) => t.subscriptionStatus !== 'Active' || t.subscriptionExpiry < today).length,
        expiringSoonCount: enriched.filter(
          (t) => t.subscriptionStatus === 'Active' && t.subscriptionExpiry >= today && t.subscriptionExpiry <= in30Days
        ).length,
        totalApplicants: enriched.reduce((sum, t) => sum + (t.applicantCount || 0), 0),
        totalVerified: enriched.reduce((sum, t) => sum + (t.verifiedCount || 0), 0),
        totalPending: enriched.reduce((sum, t) => sum + (t.pendingCount || 0), 0),
        totalRevenueBdt: enriched.reduce((sum, t) => sum + (t.revenueBdt || 0), 0),
        totalActiveJobs: enriched.reduce((sum, t) => sum + (t.activeJobCount || 0), 0),
      };

      const sortedFeedApps = [...allApps]
        .filter((a) => a.status !== 'draft')
        .sort((a, b) => {
          const ta = new Date(a.submittedAt || a.updatedAt || 0).getTime();
          const tb = new Date(b.submittedAt || b.updatedAt || 0).getTime();
          if (tb !== ta) return tb - ta;
          return b.id - a.id;
        });

      const recentGlobalApps = sortedFeedApps
        .slice(0, 250)
        .map((a) => {
          const t = tenantMap.get(a.tenantId);
          const j = a.jobPostId ? jobMap.get(a.jobPostId) : null;
          const rawNid = a.nid || '';
          const maskedNid =
            rawNid.length > 4 ? `${'*'.repeat(rawNid.length - 4)}${rawNid.slice(-4)}` : rawNid;
          const parsedDocs = parseDocumentsJson(a.documentsJson);
          return {
            id: a.id,
            tenantId: a.tenantId,
            tenantNameEn: t?.nameEn || '',
            tenantPrefix: t?.idPrefix || '',
            applicationCode: a.applicationCode,
            fullName: a.fullName,
            nid: maskedNid,
            mobile: a.mobile,
            district: a.district,
            jobTitleEn: j?.titleEn || '',
            paymentMethod: a.paymentMethod,
            trxId: a.trxId,
            feeAmount: t?.feeAmount || 0,
            status: a.status,
            paymentStatus: a.paymentStatus,
            examSeatPlan: a.examSeatPlan,
            waitingReason: (a as any).waitingReason ?? parsedDocs.waitingReason ?? null,
            waitingDuration: (a as any).waitingDuration ?? parsedDocs.waitingDuration ?? null,
            submittedAt: a.submittedAt || a.updatedAt,
          };
        });

      res.json({ tenants: enriched, platformStats, recentGlobalApps });
    } catch (error) {
      console.error('Super Admin list tenants error:', error);
      res.status(500).json({ error: 'Failed to load client organizations.' });
    }
  }
);

app.get(
  '/api/super-admin/tenants/:id/overview',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const rows = await db.select().from(tenants).where(eq(tenants.id, id));
      const tenant = rows[0];
      if (!tenant) {
        return res.status(404).json({ error: 'Organization not found.' });
      }

      const [orgJobs, orgApps] = await Promise.all([
        db.select().from(jobPosts).where(eq(jobPosts.tenantId, id)).orderBy(desc(jobPosts.id)),
        db
          .select()
          .from(applications)
          .where(eq(applications.tenantId, id))
          .orderBy(desc(applications.updatedAt)),
      ]);

      const appCountByJob = new Map<number, number>();
      for (const a of orgApps) {
        if (a.jobPostId) {
          appCountByJob.set(a.jobPostId, (appCountByJob.get(a.jobPostId) || 0) + 1);
        }
      }

      let gateways: PaymentChannel[] = [];
      try {
        gateways = JSON.parse(tenant.paymentConfigJson) as PaymentChannel[];
      } catch {
        gateways = [];
      }

      const recentApps = orgApps.slice(0, 100).map((a) => {
        const rawNid = a.nid || '';
        const maskedNid =
          rawNid.length > 4 ? `${'*'.repeat(rawNid.length - 4)}${rawNid.slice(-4)}` : rawNid;
        return {
          id: a.id,
          applicationCode: a.applicationCode,
          fullName: a.fullName,
          nid: maskedNid,
          mobile: a.mobile,
          district: a.district,
          paymentMethod: a.paymentMethod,
          trxId: a.trxId,
          status: a.status,
          paymentStatus: a.paymentStatus,
          examSeatPlan: a.examSeatPlan,
          submittedAt: a.submittedAt || a.updatedAt,
        };
      });

      res.json({
        tenant: sanitizeTenantForClient(tenant),
        jobs: orgJobs.map((j) => ({
          ...decorateJobWithStatus(j, tenant),
          applicantCount: appCountByJob.get(j.id) || 0,
        })),
        gateways,
        recentApps,
        summary: {
          totalApps: orgApps.length,
          verifiedApps: orgApps.filter((a) => a.status === 'verified').length,
          pendingApps: orgApps.filter(
            (a) => a.status === 'submitted_pending' || a.status === 'payment_verifying'
          ).length,
          rejectedApps: orgApps.filter((a) => a.status === 'rejected').length,
        },
      });
    } catch (error) {
      console.error('Super Admin org overview error:', error);
      res.status(500).json({ error: 'Failed to load organization overview.' });
    }
  }
);

app.patch(
  '/api/super-admin/tenants/:id/subscription',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const parsed = superAdminSubscriptionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid subscription update.',
        });
      }

      const updates: Partial<typeof tenants.$inferInsert> = {};
      if (parsed.data.subscriptionStatus) {
        updates.subscriptionStatus = parsed.data.subscriptionStatus;
      }
      if (parsed.data.subscriptionExpiry) {
        updates.subscriptionExpiry = parsed.data.subscriptionExpiry;
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ error: 'No subscription fields provided.' });
      }

      const [updated] = await db
        .update(tenants)
        .set(updates)
        .where(eq(tenants.id, id))
        .returning();

      if (!updated) {
        return res.status(404).json({ error: 'Organization not found.' });
      }

      void mirrorTenantToActiveMongo(id);

      res.json({ tenant: sanitizeTenantForClient(updated) });
    } catch (error) {
      console.error('Subscription update error:', error);
      res.status(500).json({ error: 'Failed to update subscription.' });
    }
  }
);

app.post(
  '/api/super-admin/tenants',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const parsed = superAdminTenantSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid organization details.',
        });
      }
      if (!parsed.data.adminPassword || parsed.data.adminPassword.length < 4) {
        return res.status(400).json({
          error: 'Initial Admin Password (min 4 chars) is required for new organization.',
        });
      }
      if (!isSafeAssetOrHttpUrl(parsed.data.logoUrl)) {
        return res.status(400).json({ error: 'Invalid logo URL or image format.' });
      }
      const coverUrl =
        parsed.data.coverImageUrl || '/assets/aistudio/AB-Bank-Photo-.-1-768x512_360655f5.jpg';
      if (!isSafeAssetOrHttpUrl(coverUrl)) {
        return res.status(400).json({ error: 'Invalid cover image format.' });
      }

      const created = await db.transaction(async (tx) => {
        if (parsed.data.isActivePublic) {
          await tx.update(tenants).set({ isActivePublic: false });
        }

        const [newTenant] = await tx
          .insert(tenants)
          .values({
            slug: parsed.data.slug,
            subdomain: parsed.data.subdomain,
            nameBn: parsed.data.nameBn,
            nameEn: parsed.data.nameEn,
            taglineBn: parsed.data.taglineBn,
            taglineEn: parsed.data.taglineEn,
            logoUrl: parsed.data.logoUrl,
            coverImageUrl: coverUrl,
            faviconUrl: parsed.data.logoUrl,
            primaryColor: parsed.data.primaryColor,
            navyColor: parsed.data.navyColor,
            helplinePhone: parsed.data.helplinePhone,
            helplineEmail: parsed.data.helplineEmail,
            address: parsed.data.address,
            idPrefix: parsed.data.idPrefix.toUpperCase(),
            feeAmount: parsed.data.feeAmount,
            deadlineDays: parsed.data.deadlineDays,
            contactWindowBn: parsed.data.contactWindowBn,
            contactWindowEn: parsed.data.contactWindowEn,
            retentionNoticeBn:
              'আপনার NID, ছবি ও সনদপত্রসমূহ AES-256 এনক্রিপ্টেড ভল্টে সংরক্ষিত থাকে।',
            retentionNoticeEn:
              'All identity documents and certificates are encrypted at rest via AES-256.',
            appSequence: 100,
            isActivePublic: Boolean(parsed.data.isActivePublic),
            subscriptionStatus: parsed.data.subscriptionStatus,
            subscriptionExpiry: parsed.data.subscriptionExpiry,
            adminUsername: parsed.data.adminUsername,
            adminPasswordHash: hashPassword(parsed.data.adminPassword!),
            paymentConfigJson: JSON.stringify([
              {
                id: 'gw-bkash',
                method: 'bKash',
                accountNumber: '01700-000000',
                accountType: 'Merchant (Payment)',
                badgeColor: '#E2136E',
                isActive: true,
                instructionsBn: 'বিকাশ অ্যাপ থেকে মার্চেন্ট পেমেন্ট সম্পন্ন করে TrxID লিখুন।',
                instructionsEn: 'Send fee via bKash Merchant Pay and enter your TrxID.',
              },
              {
                id: 'gw-nagad',
                method: 'Nagad',
                accountNumber: '01800-000000',
                accountType: 'Merchant (Payment)',
                badgeColor: '#F26522',
                isActive: true,
                instructionsBn: 'নগদ অ্যাপ থেকে ফি পরিশোধ করে TrxID সংরক্ষণ করুন।',
                instructionsEn: 'Pay fee via Nagad Merchant Pay and submit TrxID.',
              },
            ]),
            customFieldsJson: JSON.stringify({
              requireFatherName: true,
              requireMotherName: true,
              requireAddress: true,
              showExpectedSalary: false,
              requireExperience: false,
              poweredByEnabled: parsed.data.poweredByEnabled ?? true,
              poweredByText: parsed.data.poweredByText?.trim() || `Powered by ${parsed.data.nameEn}`,
            }),
          })
          .returning();

        const futureDeadline = new Date(
          Date.now() + parsed.data.deadlineDays * 86400000
        )
          .toISOString()
          .slice(0, 10);

        const [defaultJob] = await tx
          .insert(jobPosts)
          .values({
            tenantId: newTenant.id,
            code: `${newTenant.idPrefix}-2026-01`,
            titleBn: 'ম্যানেজমেন্ট ট্রেইনি / অফিসার',
            titleEn: 'Management Trainee / Officer',
            departmentBn: 'সাধারণ ও কর্পোরেট বিভাগ',
            departmentEn: 'General & Corporate Operations',
            circularSummaryBn: `${newTenant.nameBn}-এ দক্ষ ও উদ্যমী স্নাতকদের জন্য অফিশিয়াল নিয়োগ বিজ্ঞপ্তি।`,
            circularSummaryEn: `Official recruitment opening for graduates at ${newTenant.nameEn}.`,
            educationReqBn: 'স্নাতক / স্নাতকোত্তর ডিগ্রি',
            educationReqEn: 'Bachelor or Master degree from a recognized university',
            experienceReqBn: 'অভিজ্ঞতা অগ্রাধিকারযোগ্য (ফ্রেশাররাও আবেদন করতে পারবেন)',
            experienceReqEn: 'Fresh graduates or experienced candidates encouraged',
            ageLimitBn: 'সর্বোচ্চ ৩০ বছর',
            ageLimitEn: 'Maximum 30 years',
            salaryRangeBn: 'প্রতিষ্ঠানের বেতন কাঠামো অনুযায়ী',
            salaryRangeEn: 'Competitive institutional package',
            vacancies: 25,
            deadlineDate: futureDeadline,
            isActive: true,
          })
          .returning();

        return { newTenant, defaultJob };
      });

      void mirrorTenantToActiveMongo(created.newTenant.id);
      if (created.defaultJob) void mirrorJobToActiveMongo(created.defaultJob.id);

      res.status(201).json({ tenant: sanitizeTenantForClient(created.newTenant) });
    } catch (error: any) {
      console.error('Super Admin create tenant error:', error);
      res.status(500).json({ error: error?.message || 'Failed to create organization.' });
    }
  }
);

app.patch(
  '/api/super-admin/tenants/:id',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const parsed = superAdminTenantSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid organization update.',
        });
      }
      if (!isSafeAssetOrHttpUrl(parsed.data.logoUrl)) {
        return res.status(400).json({ error: 'Invalid logo URL or image format.' });
      }
      if (parsed.data.coverImageUrl && !isSafeAssetOrHttpUrl(parsed.data.coverImageUrl)) {
        return res.status(400).json({ error: 'Invalid cover image format.' });
      }

      const updated = await db.transaction(async (tx) => {
        if (parsed.data.isActivePublic) {
          await tx.update(tenants).set({ isActivePublic: false });
        }

        const updateFields: Record<string, any> = {
          slug: parsed.data.slug,
          subdomain: parsed.data.subdomain,
          nameBn: parsed.data.nameBn,
          nameEn: parsed.data.nameEn,
          taglineBn: parsed.data.taglineBn,
          taglineEn: parsed.data.taglineEn,
          logoUrl: parsed.data.logoUrl,
          faviconUrl: parsed.data.logoUrl,
          primaryColor: parsed.data.primaryColor,
          navyColor: parsed.data.navyColor,
          helplinePhone: parsed.data.helplinePhone,
          helplineEmail: parsed.data.helplineEmail,
          address: parsed.data.address,
          idPrefix: parsed.data.idPrefix.toUpperCase(),
          feeAmount: parsed.data.feeAmount,
          deadlineDays: parsed.data.deadlineDays,
          contactWindowBn: parsed.data.contactWindowBn,
          contactWindowEn: parsed.data.contactWindowEn,
          subscriptionStatus: parsed.data.subscriptionStatus,
          subscriptionExpiry: parsed.data.subscriptionExpiry,
          adminUsername: parsed.data.adminUsername,
        };

        if (parsed.data.coverImageUrl) {
          updateFields.coverImageUrl = parsed.data.coverImageUrl;
        }
        if (typeof parsed.data.isActivePublic === 'boolean') {
          updateFields.isActivePublic = parsed.data.isActivePublic;
        }
        if (parsed.data.adminPassword && parsed.data.adminPassword.length >= 4) {
          updateFields.adminPasswordHash = hashPassword(parsed.data.adminPassword);
        }

        if (
          typeof parsed.data.poweredByEnabled === 'boolean' ||
          typeof parsed.data.poweredByText === 'string'
        ) {
          const [existingTenant] = await tx.select().from(tenants).where(eq(tenants.id, id));
          let existingCf: Record<string, any> = {};
          try {
            existingCf = JSON.parse(existingTenant?.customFieldsJson || '{}');
          } catch {
            existingCf = {};
          }
          updateFields.customFieldsJson = JSON.stringify({
            ...existingCf,
            requireFatherName: Boolean(existingCf.requireFatherName ?? true),
            requireMotherName: Boolean(existingCf.requireMotherName ?? true),
            requireAddress: Boolean(existingCf.requireAddress ?? true),
            showExpectedSalary: Boolean(existingCf.showExpectedSalary ?? false),
            requireExperience: Boolean(existingCf.requireExperience ?? false),
            poweredByEnabled:
              typeof parsed.data.poweredByEnabled === 'boolean'
                ? parsed.data.poweredByEnabled
                : existingCf.poweredByEnabled !== false,
            poweredByText:
              typeof parsed.data.poweredByText === 'string'
                ? parsed.data.poweredByText.trim()
                : existingCf.poweredByText || '',
          });
        }

        const [row] = await tx
          .update(tenants)
          .set(updateFields)
          .where(eq(tenants.id, id))
          .returning();
        return row;
      });

      if (!updated) {
        return res.status(404).json({ error: 'Organization not found.' });
      }

      void mirrorTenantToActiveMongo(id);

      res.json({ tenant: sanitizeTenantForClient(updated) });
    } catch (error) {
      console.error('Super Admin update tenant error:', error);
      res.status(500).json({ error: 'Failed to update organization.' });
    }
  }
);

app.post(
  '/api/super-admin/tenants/:id/activate',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const rows = await db.select().from(tenants).where(eq(tenants.id, id));
      if (!rows[0]) {
        return res.status(404).json({ error: 'Organization not found.' });
      }

      const activated = await db.transaction(async (tx) => {
        await tx.update(tenants).set({ isActivePublic: false });
        const [row] = await tx
          .update(tenants)
          .set({ isActivePublic: true })
          .where(eq(tenants.id, id))
          .returning();
        return row;
      });

      const allAfterActivate = await db.select({ id: tenants.id }).from(tenants);
      for (const item of allAfterActivate) {
        void mirrorTenantToActiveMongo(item.id);
      }

      res.json({ tenant: sanitizeTenantForClient(activated) });
    } catch (error) {
      console.error('Super Admin activate error:', error);
      res.status(500).json({ error: 'Failed to switch active public portal.' });
    }
  }
);

app.get(
  '/api/super-admin/jobs',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (_req, res) => {
    try {
      const [allTenants, allJobs, allApps] = await Promise.all([
        db.select().from(tenants).orderBy(tenants.id),
        db.select().from(jobPosts).orderBy(desc(jobPosts.id)),
        db.select({ jobPostId: applications.jobPostId, status: applications.status }).from(applications),
      ]);
      const tenantMap = new Map(allTenants.map((t) => [t.id, t]));
      const jobs = allJobs.map((j) => {
        const t = tenantMap.get(j.tenantId);
        const applicantCount = allApps.filter(
          (a) => a.jobPostId === j.id && a.status !== 'draft'
        ).length;
        return {
          ...decorateJobWithStatus(j, t),
          tenantNameEn: t?.nameEn || 'Organization',
          tenantNameBn: t?.nameBn || 'প্রতিষ্ঠান',
          applicantCount,
        };
      });
      res.json({ jobs });
    } catch (error) {
      console.error('Super Admin list jobs error:', error);
      res.status(500).json({ error: 'Failed to load job circulars.' });
    }
  }
);

app.post(
  '/api/super-admin/tenants/:id/jobs',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const tenantId = Number(req.params.id);
      const [tenantRow] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
      if (!tenantRow) return res.status(404).json({ error: 'Organization not found.' });

      const parsed = jobPostSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid job circular.' });
      }
      const { circularStatus, ...jobFields } = parsed.data;
      const targetStatus: CircularStatus =
        circularStatus || (jobFields.isActive === false ? 'paused' : 'active');

      const [created] = await db
        .insert(jobPosts)
        .values({
          tenantId,
          ...jobFields,
          isActive: targetStatus === 'active',
        })
        .returning();

      await setTenantJobCircularStatus(tenantId, created.id, targetStatus);
      void mirrorJobToActiveMongo(created.id);
      void mirrorTenantToActiveMongo(tenantId);

      res.status(201).json({ job: { ...created, circularStatus: targetStatus } });
    } catch (error) {
      console.error('Super Admin create job error:', error);
      res.status(500).json({ error: 'Failed to create job circular.' });
    }
  }
);

app.patch(
  '/api/super-admin/jobs/:id',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const rows = await db.select().from(jobPosts).where(eq(jobPosts.id, id));
      const existing = rows[0];
      if (!existing) return res.status(404).json({ error: 'Job not found.' });

      const parsed = jobPostUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid circular update.',
        });
      }

      const d = parsed.data;
      const [tenantRow] = await db.select().from(tenants).where(eq(tenants.id, existing.tenantId));
      const nextCircularStatus: CircularStatus =
        d.circularStatus ??
        (typeof d.isActive === 'boolean'
          ? d.isActive
            ? 'active'
            : 'paused'
          : resolveJobCircularStatus(existing, tenantRow));

      const [updated] = await db
        .update(jobPosts)
        .set({
          isActive: nextCircularStatus === 'active',
          code: d.code ?? existing.code,
          titleBn: d.titleBn ?? existing.titleBn,
          titleEn: d.titleEn ?? existing.titleEn,
          departmentBn: d.departmentBn ?? existing.departmentBn,
          departmentEn: d.departmentEn ?? existing.departmentEn,
          circularSummaryBn: d.circularSummaryBn ?? existing.circularSummaryBn,
          circularSummaryEn: d.circularSummaryEn ?? existing.circularSummaryEn,
          educationReqBn: d.educationReqBn ?? existing.educationReqBn,
          educationReqEn: d.educationReqEn ?? existing.educationReqEn,
          experienceReqBn: d.experienceReqBn ?? existing.experienceReqBn,
          experienceReqEn: d.experienceReqEn ?? existing.experienceReqEn,
          ageLimitBn: d.ageLimitBn ?? existing.ageLimitBn,
          ageLimitEn: d.ageLimitEn ?? existing.ageLimitEn,
          salaryRangeBn: d.salaryRangeBn ?? existing.salaryRangeBn,
          salaryRangeEn: d.salaryRangeEn ?? existing.salaryRangeEn,
          vacancies: typeof d.vacancies === 'number' ? d.vacancies : existing.vacancies,
          deadlineDate: d.deadlineDate ?? existing.deadlineDate,
        })
        .where(eq(jobPosts.id, id))
        .returning();

      await setTenantJobCircularStatus(existing.tenantId, id, nextCircularStatus);
      void mirrorJobToActiveMongo(id);
      void mirrorTenantToActiveMongo(existing.tenantId);

      res.json({ job: { ...updated, circularStatus: nextCircularStatus } });
    } catch (error) {
      console.error('Super Admin update job error:', error);
      res.status(500).json({ error: 'Failed to update job circular.' });
    }
  }
);

app.delete(
  '/api/super-admin/jobs/:id',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const force = String(req.query.force || '').toLowerCase() === 'true';
      const rows = await db.select().from(jobPosts).where(eq(jobPosts.id, id));
      const existing = rows[0];
      if (!existing) return res.status(404).json({ error: 'Job not found.' });

      const referencingApps = await db
        .select({ id: applications.id })
        .from(applications)
        .where(eq(applications.jobPostId, id));

      if (referencingApps.length > 0 && !force) {
        await db.update(jobPosts).set({ isActive: false }).where(eq(jobPosts.id, id));
        await setTenantJobCircularStatus(existing.tenantId, id, 'inactive');
        void mirrorJobToActiveMongo(id);
        void mirrorTenantToActiveMongo(existing.tenantId);
        return res.json({ ok: true, archived: true });
      }

      if (referencingApps.length > 0 && force) {
        await db.update(applications).set({ jobPostId: null }).where(eq(applications.jobPostId, id));
      }

      await db.delete(jobPosts).where(eq(jobPosts.id, id));
      void mirrorJobToActiveMongo(id, { tenantId: existing.tenantId });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete job post.' });
    }
  }
);

app.delete(
  '/api/super-admin/tenants/:id',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const all = await db.select().from(tenants).orderBy(tenants.id);
      if (all.length <= 1) {
        return res.status(400).json({ error: 'At least one organization must remain.' });
      }
      const target = all.find((t) => t.id === id);
      if (!target) {
        return res.status(404).json({ error: 'Organization not found.' });
      }

      await db.transaction(async (tx) => {
        await tx.delete(tenants).where(eq(tenants.id, id));
        if (target.isActivePublic) {
          const fallback = all.find((t) => t.id !== id);
          if (fallback) {
            await tx
              .update(tenants)
              .set({ isActivePublic: true })
              .where(eq(tenants.id, fallback.id));
          }
        }
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Super Admin delete error:', error);
      res.status(500).json({ error: 'Failed to delete organization.' });
    }
  }
);

app.post(
  '/api/super-admin/reset-demo',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (_req: AuthRequest, res) => {
    try {
      await resetDemoData();
      const all = await db.select().from(tenants).orderBy(tenants.id);
      res.json({
        ok: true,
        tenants: all.map((t) => sanitizeTenantForClient(t)),
      });
    } catch (error) {
      console.error('Reset demo data error:', error);
      res.status(500).json({ error: 'Failed to reset demo data.' });
    }
  }
);

// ================= CLIENT ADMIN ROUTES (Role & Tenant Guarded) =================

app.get('/api/admin/me', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const allTenants = await db.select().from(tenants).orderBy(tenants.id);
    const scopedTenant = req.adminUser?.tenantId
      ? allTenants.find((t) => t.id === req.adminUser!.tenantId) || null
      : allTenants.find((t) => t.isActivePublic) || allTenants[0] || null;

    res.json({
      user: req.adminUser,
      tenant: scopedTenant ? sanitizeTenantForClient(scopedTenant) : null,
      tenants: req.adminUser?.role === 'super_admin'
        ? allTenants.map((t) => sanitizeTenantForClient(t))
        : scopedTenant
        ? [sanitizeTenantForClient(scopedTenant)]
        : [],
    });
  } catch {
    res.status(500).json({ error: 'Failed to load admin profile.' });
  }
});

app.get('/api/admin/dashboard', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const tenantIdParam = req.query.tenantId ? Number(req.query.tenantId) : null;
    const scopedTenantId = req.adminUser?.tenantId || tenantIdParam;

    const allApps = scopedTenantId
      ? await db
          .select()
          .from(applications)
          .where(eq(applications.tenantId, scopedTenantId))
      : await db.select().from(applications);

    const allTenants = await db.select().from(tenants);
    const tenantFeeMap = new Map(allTenants.map((t) => [t.id, t.feeAmount]));

    const total = allApps.length;
    const pendingPayments = allApps.filter(
      (a) => a.paymentStatus === 'verifying' || a.status === 'payment_verifying'
    ).length;
    const verified = allApps.filter((a) => a.status === 'verified').length;
    const submittedPending = allApps.filter((a) => a.status === 'submitted_pending').length;
    const rejected = allApps.filter((a) => a.status === 'rejected').length;

    // Duplicate TrxID detection map
    const trxCounts = new Map<string, number>();
    for (const a of allApps) {
      if (a.trxId && a.status !== 'rejected') {
        const key = a.trxId.trim().toUpperCase();
        trxCounts.set(key, (trxCounts.get(key) || 0) + 1);
      }
    }
    const duplicateTrxIds = Array.from(trxCounts.entries())
      .filter(([, cnt]) => cnt > 1)
      .map(([trx]) => trx);

    // Revenue & Gateway Breakdown
    let totalRevenueBdt = 0;
    let verifiedRevenueBdt = 0;
    const gatewayStats = new Map<string, { method: string; count: number; revenueBdt: number }>();

    for (const a of allApps) {
      if (!a.paymentMethod || a.paymentStatus === 'unpaid' || a.paymentStatus === 'rejected') {
        continue;
      }
      const fee = tenantFeeMap.get(a.tenantId) ?? 500;
      totalRevenueBdt += fee;
      if (a.paymentStatus === 'approved' || a.status === 'verified') {
        verifiedRevenueBdt += fee;
      }
      const key = a.paymentMethod.trim();
      const prev = gatewayStats.get(key) || { method: key, count: 0, revenueBdt: 0 };
      prev.count += 1;
      prev.revenueBdt += fee;
      gatewayStats.set(key, prev);
    }

    // Education Qualification Distribution
    const eduBuckets = new Map<string, number>();
    for (const a of allApps) {
      if (!a.educationJson) continue;
      try {
        const list = JSON.parse(a.educationJson) as Array<{ degree?: string }>;
        const topDegree = (list[0]?.degree || '').toLowerCase();
        let label = 'Other / Diploma';
        if (/(mba|msc|m\.sc|mss|ma|master)/i.test(topDegree)) {
          label = 'Masters / MBA';
        } else if (/(bsc|b\.sc|eng|cse|eee)/i.test(topDegree)) {
          label = 'B.Sc / Engineering';
        } else if (/(bba|bss|ba|b\.com|hon|bachelor)/i.test(topDegree)) {
          label = 'BBA / Honours / Bachelor';
        }
        eduBuckets.set(label, (eduBuckets.get(label) || 0) + 1);
      } catch {
        // ignore invalid json
      }
    }
    const educationBreakdown = Array.from(eduBuckets.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count);

    // District Distribution
    const districtMap = new Map<string, number>();
    for (const a of allApps) {
      const dist = (a.district || 'Unspecified').trim();
      districtMap.set(dist, (districtMap.get(dist) || 0) + 1);
    }
    const districtBreakdown = Array.from(districtMap.entries())
      .map(([district, count]) => ({ district, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    const scopedJobs = scopedTenantId
      ? await db.select().from(jobPosts).where(eq(jobPosts.tenantId, scopedTenantId))
      : await db.select().from(jobPosts);

    const positionBreakdown = scopedJobs.map((j) => {
      const jobApps = allApps.filter((a) => a.jobPostId === j.id);
      return {
        jobId: j.id,
        code: j.code,
        titleBn: j.titleBn,
        titleEn: j.titleEn,
        vacancies: j.vacancies,
        isActive: j.isActive,
        applicantCount: jobApps.length,
        verifiedCount: jobApps.filter((a) => a.status === 'verified').length,
      };
    });

    // Step-by-step funnel
    const funnel = [1, 2, 3, 4, 5, 6].map((step) => ({
      step,
      count: allApps.filter((a) => a.maxStepReached >= step).length,
    }));

    // Daily counts for last 7 days
    const dailyMap = new Map<string, number>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      dailyMap.set(d, 0);
    }
    for (const a of allApps) {
      if (a.createdAt) {
        const dayKey = new Date(a.createdAt).toISOString().slice(0, 10);
        if (dailyMap.has(dayKey)) {
          dailyMap.set(dayKey, (dailyMap.get(dayKey) || 0) + 1);
        }
      }
    }
    const daily = Array.from(dailyMap.entries()).map(([date, count]) => ({ date, count }));

    res.json({
      metrics: {
        total,
        pendingPayments,
        submittedPending,
        verified,
        rejected,
        duplicateTrxCount: duplicateTrxIds.length,
        totalRevenueBdt,
        verifiedRevenueBdt,
      },
      gatewayBreakdown: Array.from(gatewayStats.values()).sort((a, b) => b.revenueBdt - a.revenueBdt),
      educationBreakdown,
      districtBreakdown,
      positionBreakdown,
      duplicateTrxIds,
      funnel,
      daily,
    });
  } catch (error) {
    console.error('Admin dashboard error:', error);
    res.status(500).json({ error: 'Failed to load dashboard metrics.' });
  }
});

app.get('/api/admin/applications', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const tenantIdParam = req.query.tenantId ? Number(req.query.tenantId) : null;
    const scopedTenantId = req.adminUser?.tenantId || tenantIdParam;
    const statusFilter = String(req.query.status || 'all');
    const jobFilter = req.query.jobPostId ? Number(req.query.jobPostId) : null;
    const districtFilter = String(req.query.district || '').trim();
    const gatewayFilter = String(req.query.paymentMethod || '').trim();
    const duplicatesOnly = req.query.duplicatesOnly === 'true';
    const search = String(req.query.q || '').trim().toLowerCase();

    const rows = scopedTenantId
      ? await db
          .select()
          .from(applications)
          .where(eq(applications.tenantId, scopedTenantId))
          .orderBy(desc(applications.updatedAt))
      : await db.select().from(applications).orderBy(desc(applications.updatedAt));

    const allTenants = await db.select().from(tenants);
    const allJobs = await db.select().from(jobPosts);
    const tenantMap = new Map(allTenants.map((t) => [t.id, t]));
    const jobMap = new Map(allJobs.map((j) => [j.id, j]));

    const trxCounts = new Map<string, number>();
    for (const r of rows) {
      if (r.trxId && r.status !== 'rejected') {
        const key = r.trxId.trim().toUpperCase();
        trxCounts.set(key, (trxCounts.get(key) || 0) + 1);
      }
    }

    const availableDistricts = Array.from(
      new Set(rows.map((r) => (r.district || '').trim()).filter(Boolean))
    ).sort();
    const availableGateways = Array.from(
      new Set(rows.map((r) => (r.paymentMethod || '').trim()).filter(Boolean))
    ).sort();

    const enriched = rows
      .map((r) => {
        const t = tenantMap.get(r.tenantId);
        const j = r.jobPostId ? jobMap.get(r.jobPostId) : null;
        const trxKey = r.trxId ? r.trxId.trim().toUpperCase() : '';
        const parsedMeta = parseDocumentsJson(r.documentsJson);
        return {
          ...r,
          waitingReason: parsedMeta.waitingReason || null,
          waitingDuration: parsedMeta.waitingDuration || null,
          tenantNameBn: t?.nameBn || '',
          tenantNameEn: t?.nameEn || '',
          jobTitleBn: j?.titleBn || '',
          jobTitleEn: j?.titleEn || '',
          isDuplicateTrx: Boolean(trxKey && (trxCounts.get(trxKey) || 0) > 1),
        };
      })
      .filter((r) => (statusFilter === 'all' ? true : r.status === statusFilter))
      .filter((r) => (jobFilter ? r.jobPostId === jobFilter : true))
      .filter((r) => (districtFilter ? (r.district || '').toLowerCase() === districtFilter.toLowerCase() : true))
      .filter((r) => (gatewayFilter ? (r.paymentMethod || '').toLowerCase() === gatewayFilter.toLowerCase() : true))
      .filter((r) => (duplicatesOnly ? r.isDuplicateTrx : true))
      .filter((r) => {
        if (!search) return true;
        return (
          (r.applicationCode || '').toLowerCase().includes(search) ||
          (r.fullName || '').toLowerCase().includes(search) ||
          (r.mobile || '').toLowerCase().includes(search) ||
          (r.trxId || '').toLowerCase().includes(search) ||
          (r.nid || '').toLowerCase().includes(search) ||
          (r.district || '').toLowerCase().includes(search)
        );
      });

    res.json({
      applications: enriched,
      availableDistricts,
      availableGateways,
    });
  } catch (error) {
    console.error('Admin applications list error:', error);
    res.status(500).json({ error: 'Failed to load applications.' });
  }
});

app.post('/api/admin/applications/bulk', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const parsed = bulkApplicationUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid bulk update request.',
      });
    }

    const { ids, status, paymentStatus, examSeatPlan, adminNotes, waitingReason, waitingDuration } =
      parsed.data;
    const existingRows = await db
      .select({ id: applications.id, tenantId: applications.tenantId, documentsJson: applications.documentsJson })
      .from(applications)
      .where(inArray(applications.id, ids));

    if (existingRows.length === 0) {
      return res.status(404).json({ error: 'No matching applications found.' });
    }

    if (
      req.adminUser?.tenantId &&
      existingRows.some((r) => r.tenantId !== req.adminUser!.tenantId)
    ) {
      return res.status(403).json({ error: 'Forbidden: some selected applicants belong to another organization.' });
    }

    const updateSet: Record<string, any> = {
      updatedAt: new Date(),
    };
    if (status) updateSet.status = status;
    if (paymentStatus) {
      updateSet.paymentStatus = paymentStatus;
      if (paymentStatus === 'approved') updateSet.paymentVerifiedAt = new Date();
    }
    if (typeof examSeatPlan === 'string' && examSeatPlan.trim().length > 0) {
      updateSet.examSeatPlan = examSeatPlan.trim().slice(0, 400);
    }
    if (typeof adminNotes === 'string' && adminNotes.trim().length > 0) {
      updateSet.adminNotes = adminNotes.trim().slice(0, 600);
    }

    const hasWaitingPatch = typeof waitingReason === 'string' || typeof waitingDuration === 'string';
    if (hasWaitingPatch) {
      for (const row of existingRows) {
        const meta = parseDocumentsJson(row.documentsJson);
        const nextReason =
          typeof waitingReason === 'string' ? waitingReason.trim().slice(0, 500) : meta.waitingReason;
        const nextDuration =
          typeof waitingDuration === 'string' ? waitingDuration.trim().slice(0, 120) : meta.waitingDuration;
        await db
          .update(applications)
          .set({
            ...updateSet,
            documentsJson: serializeDocumentsJson(meta.summaries, meta.skills, {
              waitingReason: nextReason,
              waitingDuration: nextDuration,
            }),
          })
          .where(eq(applications.id, row.id));
      }
      await Promise.all(existingRows.map((u) => mirrorApplicationToActiveMongo(u.id)));
      return res.json({ updatedCount: existingRows.length });
    }

    const updated = await db
      .update(applications)
      .set(updateSet)
      .where(inArray(applications.id, ids))
      .returning({ id: applications.id });

    void Promise.all(updated.map((u) => mirrorApplicationToActiveMongo(u.id)));

    res.json({ updatedCount: updated.length });
  } catch (error) {
    console.error('Bulk update error:', error);
    res.status(500).json({ error: 'Failed to run bulk update.' });
  }
});

app.get('/api/admin/applications/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const rows = await db.select().from(applications).where(eq(applications.id, id));
    const appRow = rows[0];
    if (!appRow) return res.status(404).json({ error: 'Application not found.' });

    if (req.adminUser?.tenantId && appRow.tenantId !== req.adminUser.tenantId) {
      return res.status(403).json({ error: 'Forbidden for this organization.' });
    }

    const [docs, [tenantRow], jobRows] = await Promise.all([
      db
        .select()
        .from(applicationDocuments)
        .where(eq(applicationDocuments.applicationId, appRow.id)),
      db.select().from(tenants).where(eq(tenants.id, appRow.tenantId)),
      appRow.jobPostId
        ? db.select().from(jobPosts).where(eq(jobPosts.id, appRow.jobPostId))
        : Promise.resolve([]),
    ]);
    const jobRow = jobRows[0] || null;

    const decryptedDocs = docs.map((d) => {
      let dataUri = '';
      try {
        const plainB64 = decryptDocumentPayload(d.encryptedData);
        dataUri = `data:${d.mimeType};base64,${plainB64}`;
      } catch {
        dataUri = '';
      }
      return {
        id: d.id,
        docType: d.docType,
        fileName: d.fileName,
        mimeType: d.mimeType,
        fileSize: d.fileSize,
        dataUri,
      };
    });

    const parsedMeta = parseDocumentsJson(appRow.documentsJson);

    res.json({
      application: {
        ...appRow,
        waitingReason: parsedMeta.waitingReason || null,
        waitingDuration: parsedMeta.waitingDuration || null,
        tenantNameEn: tenantRow?.nameEn || '',
        tenantNameBn: tenantRow?.nameBn || '',
        jobTitleEn: jobRow?.titleEn || '',
        jobTitleBn: jobRow?.titleBn || '',
        jobCode: jobRow?.code || '',
      },
      documents: decryptedDocs,
    });
  } catch (error) {
    console.error('Admin application detail error:', error);
    res.status(500).json({ error: 'Failed to load application detail.' });
  }
});

app.patch('/api/admin/applications/:id/status', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const { status: rawStatus, paymentStatus, adminNotes, examSeatPlan, waitingReason, waitingDuration } =
      req.body || {};
    const status = rawStatus === 'waiting' ? 'submitted_pending' : rawStatus;

    const validStatuses = ['draft', 'payment_verifying', 'submitted_pending', 'verified', 'rejected'];
    const validPayStatuses = ['unpaid', 'verifying', 'approved', 'rejected'];

    if (status && !validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status value.' });
    }
    if (paymentStatus && !validPayStatuses.includes(paymentStatus)) {
      return res.status(400).json({ error: 'Invalid payment status value.' });
    }

    const rows = await db.select().from(applications).where(eq(applications.id, id));
    const existing = rows[0];
    if (!existing) return res.status(404).json({ error: 'Application not found.' });

    if (req.adminUser?.tenantId && existing.tenantId !== req.adminUser.tenantId) {
      return res.status(403).json({ error: 'Forbidden for this organization.' });
    }

    const existingMeta = parseDocumentsJson(existing.documentsJson);
    const nextWaitingReason =
      typeof waitingReason === 'string' ? waitingReason.trim().slice(0, 500) : existingMeta.waitingReason;
    const nextWaitingDuration =
      typeof waitingDuration === 'string' ? waitingDuration.trim().slice(0, 120) : existingMeta.waitingDuration;

    const [updated] = await db
      .update(applications)
      .set({
        status: status || existing.status,
        paymentStatus: paymentStatus || existing.paymentStatus,
        paymentVerifiedAt:
          paymentStatus === 'approved' ? new Date() : existing.paymentVerifiedAt,
        adminNotes: typeof adminNotes === 'string' ? adminNotes.slice(0, 600) : existing.adminNotes,
        examSeatPlan:
          typeof examSeatPlan === 'string'
            ? examSeatPlan.trim().slice(0, 400) || null
            : existing.examSeatPlan,
        documentsJson: serializeDocumentsJson(existingMeta.summaries, existingMeta.skills, {
          waitingReason: nextWaitingReason,
          waitingDuration: nextWaitingDuration,
        }),
        updatedAt: new Date(),
      })
      .where(eq(applications.id, id))
      .returning();

    void mirrorApplicationToActiveMongo(id);

    res.json({
      application: {
        ...updated,
        waitingReason: nextWaitingReason || null,
        waitingDuration: nextWaitingDuration || null,
      },
    });
  } catch (error) {
    console.error('Status update error:', error);
    res.status(500).json({ error: 'Failed to update status.' });
  }
});

app.get('/api/admin/applications/export/csv', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const tenantIdParam = req.query.tenantId ? Number(req.query.tenantId) : null;
    const scopedTenantId = req.adminUser?.tenantId || tenantIdParam;

    const rows = scopedTenantId
      ? await db
          .select()
          .from(applications)
          .where(eq(applications.tenantId, scopedTenantId))
          .orderBy(desc(applications.createdAt))
      : await db.select().from(applications).orderBy(desc(applications.createdAt));

    const header = [
      'Application ID',
      'Full Name',
      'District',
      'Mobile',
      'Email',
      'NID',
      'Payment Gateway',
      'TrxID',
      'Payment Status',
      'Status',
      'Exam Seat Plan',
      'Submitted At',
    ].join(',');

    const lines = rows.map((r) =>
      [
        sanitizeCsvCell(r.applicationCode || 'DRAFT'),
        sanitizeCsvCell(r.fullName || ''),
        sanitizeCsvCell(r.district || ''),
        sanitizeCsvCell(r.mobile || ''),
        sanitizeCsvCell(r.email || ''),
        sanitizeCsvCell(r.nid || ''),
        sanitizeCsvCell(r.paymentMethod || ''),
        sanitizeCsvCell(r.trxId || ''),
        sanitizeCsvCell(r.paymentStatus),
        sanitizeCsvCell(r.status),
        sanitizeCsvCell(r.examSeatPlan || ''),
        sanitizeCsvCell(r.submittedAt ? new Date(r.submittedAt).toISOString() : ''),
      ].join(',')
    );

    const csv = [header, ...lines].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="applications-export.csv"');
    res.send('\uFEFF' + csv);
  } catch (error) {
    console.error('CSV export error:', error);
    res.status(500).json({ error: 'Failed to export CSV.' });
  }
});

app.patch('/api/admin/tenants/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (req.adminUser?.tenantId && id !== req.adminUser.tenantId) {
      return res.status(403).json({ error: 'Forbidden for this organization.' });
    }

    const parsed = tenantSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid organization settings',
      });
    }

    if (!isSafeAssetOrHttpUrl(parsed.data.logoUrl)) {
      return res.status(400).json({ error: 'Invalid logo URL or image format.' });
    }
    if (parsed.data.coverImageUrl && !isSafeAssetOrHttpUrl(parsed.data.coverImageUrl)) {
      return res.status(400).json({ error: 'Invalid cover image format.' });
    }

    const [existingTenant] = await db.select().from(tenants).where(eq(tenants.id, id));
    if (!existingTenant) {
      return res.status(404).json({ error: 'Organization not found.' });
    }
    const existingCf = getTenantCustomFields(existingTenant);
    const mergedCustomFields = {
      ...parsed.data.customFields,
      jobStatuses:
        parsed.data.customFields.jobStatuses ||
        (existingCf.jobStatuses && typeof existingCf.jobStatuses === 'object'
          ? existingCf.jobStatuses
          : undefined),
    };

    const updateSet: Record<string, any> = {
      nameBn: parsed.data.nameBn,
      nameEn: parsed.data.nameEn,
      taglineBn: parsed.data.taglineBn,
      taglineEn: parsed.data.taglineEn,
      logoUrl: parsed.data.logoUrl,
      faviconUrl: parsed.data.logoUrl,
      primaryColor: parsed.data.primaryColor,
      navyColor: parsed.data.navyColor,
      idPrefix: parsed.data.idPrefix,
      feeAmount: parsed.data.feeAmount,
      deadlineDays: parsed.data.deadlineDays,
      contactWindowBn: parsed.data.contactWindowBn,
      contactWindowEn: parsed.data.contactWindowEn,
      paymentConfigJson: JSON.stringify(parsed.data.paymentConfig),
      customFieldsJson: JSON.stringify(mergedCustomFields),
    };

    if (parsed.data.coverImageUrl) updateSet.coverImageUrl = parsed.data.coverImageUrl;
    if (parsed.data.helplinePhone) updateSet.helplinePhone = parsed.data.helplinePhone;
    if (parsed.data.helplineEmail) updateSet.helplineEmail = parsed.data.helplineEmail;
    if (parsed.data.address) updateSet.address = parsed.data.address;

    const [updated] = await db
      .update(tenants)
      .set(updateSet)
      .where(eq(tenants.id, id))
      .returning();

    void mirrorTenantToActiveMongo(id);

    res.json({ tenant: sanitizeTenantForClient(updated) });
  } catch (error) {
    console.error('Update tenant error:', error);
    res.status(500).json({ error: 'Failed to update organization settings.' });
  }
});

app.get('/api/admin/tenants/:id/jobs', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (req.adminUser?.tenantId && id !== req.adminUser.tenantId) {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    const [[tenantRow], jobs] = await Promise.all([
      db.select().from(tenants).where(eq(tenants.id, id)),
      db.select().from(jobPosts).where(eq(jobPosts.tenantId, id)).orderBy(desc(jobPosts.id)),
    ]);
    res.json({ jobs: jobs.map((j) => decorateJobWithStatus(j, tenantRow)) });
  } catch {
    res.status(500).json({ error: 'Failed to load jobs.' });
  }
});

app.post('/api/admin/tenants/:id/jobs', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (req.adminUser?.tenantId && id !== req.adminUser.tenantId) {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    const parsed = jobPostSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid job circular' });
    }

    const { circularStatus, ...jobFields } = parsed.data;
    const targetStatus: CircularStatus =
      circularStatus || (jobFields.isActive === false ? 'paused' : 'active');

    const [created] = await db
      .insert(jobPosts)
      .values({
        tenantId: id,
        ...jobFields,
        isActive: targetStatus === 'active',
      })
      .returning();

    await setTenantJobCircularStatus(id, created.id, targetStatus);
    void mirrorJobToActiveMongo(created.id);
    void mirrorTenantToActiveMongo(id);

    res.status(201).json({ job: { ...created, circularStatus: targetStatus } });
  } catch (error) {
    console.error('Create job post error:', error);
    res.status(500).json({ error: 'Failed to create job circular.' });
  }
});

app.patch('/api/admin/jobs/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const rows = await db.select().from(jobPosts).where(eq(jobPosts.id, id));
    const existing = rows[0];
    if (!existing) return res.status(404).json({ error: 'Job not found.' });

    if (req.adminUser?.tenantId && existing.tenantId !== req.adminUser.tenantId) {
      return res.status(403).json({ error: 'Forbidden.' });
    }

    const parsed = jobPostUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid circular update.',
      });
    }

    const d = parsed.data;
    const [tenantRow] = await db.select().from(tenants).where(eq(tenants.id, existing.tenantId));
    const nextCircularStatus: CircularStatus =
      d.circularStatus ??
      (typeof d.isActive === 'boolean'
        ? d.isActive
          ? 'active'
          : 'paused'
        : resolveJobCircularStatus(existing, tenantRow));

    const [updated] = await db
      .update(jobPosts)
      .set({
        isActive: nextCircularStatus === 'active',
        code: d.code ?? existing.code,
        titleBn: d.titleBn ?? existing.titleBn,
        titleEn: d.titleEn ?? existing.titleEn,
        departmentBn: d.departmentBn ?? existing.departmentBn,
        departmentEn: d.departmentEn ?? existing.departmentEn,
        circularSummaryBn: d.circularSummaryBn ?? existing.circularSummaryBn,
        circularSummaryEn: d.circularSummaryEn ?? existing.circularSummaryEn,
        educationReqBn: d.educationReqBn ?? existing.educationReqBn,
        educationReqEn: d.educationReqEn ?? existing.educationReqEn,
        experienceReqBn: d.experienceReqBn ?? existing.experienceReqBn,
        experienceReqEn: d.experienceReqEn ?? existing.experienceReqEn,
        ageLimitBn: d.ageLimitBn ?? existing.ageLimitBn,
        ageLimitEn: d.ageLimitEn ?? existing.ageLimitEn,
        salaryRangeBn: d.salaryRangeBn ?? existing.salaryRangeBn,
        salaryRangeEn: d.salaryRangeEn ?? existing.salaryRangeEn,
        vacancies: typeof d.vacancies === 'number' ? d.vacancies : existing.vacancies,
        deadlineDate: d.deadlineDate ?? existing.deadlineDate,
      })
      .where(eq(jobPosts.id, id))
      .returning();

    await setTenantJobCircularStatus(existing.tenantId, id, nextCircularStatus);
    void mirrorJobToActiveMongo(id);
    void mirrorTenantToActiveMongo(existing.tenantId);

    res.json({ job: { ...updated, circularStatus: nextCircularStatus } });
  } catch (error) {
    console.error('Update job post error:', error);
    res.status(500).json({ error: 'Failed to update job post.' });
  }
});

app.delete('/api/admin/jobs/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const force = String(req.query.force || '').toLowerCase() === 'true';
    const rows = await db.select().from(jobPosts).where(eq(jobPosts.id, id));
    const existing = rows[0];
    if (!existing) return res.status(404).json({ error: 'Job not found.' });

    if (req.adminUser?.tenantId && existing.tenantId !== req.adminUser.tenantId) {
      return res.status(403).json({ error: 'Forbidden.' });
    }

    const referencingApps = await db
      .select({ id: applications.id })
      .from(applications)
      .where(eq(applications.jobPostId, id));

    if (referencingApps.length > 0 && !force) {
      await db.update(jobPosts).set({ isActive: false }).where(eq(jobPosts.id, id));
      await setTenantJobCircularStatus(existing.tenantId, id, 'inactive');
      void mirrorJobToActiveMongo(id);
      void mirrorTenantToActiveMongo(existing.tenantId);
      return res.json({ ok: true, archived: true });
    }

    if (referencingApps.length > 0 && force) {
      await db.update(applications).set({ jobPostId: null }).where(eq(applications.jobPostId, id));
    }

    await db.delete(jobPosts).where(eq(jobPosts.id, id));
    void mirrorJobToActiveMongo(id, { tenantId: existing.tenantId });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete job post.' });
  }
});

// ================= MONGODB ATLAS INTEGRATION ROUTES =================

function buildMongoStatusResponse(
  row: typeof mongoIntegrations.$inferSelect | null,
  scope: 'platform' | 'tenant',
  tenantId: number | null
) {
  if (!row) {
    const envUri = getEnvMongoUri();
    if (envUri) {
      return {
        configured: true,
        source: 'env' as const,
        scope,
        tenantId,
        maskedUri: maskMongoUri(envUri),
        databaseName: process.env.MONGODB_DB_NAME || 'banglabank_recruitment',
        collectionPrefix: '',
        autoSync: true,
        status: 'connected' as const,
        dbMode: 'postgres' as const,
        persistent: true,
        lastError: null,
        lastTestedAt: null,
        lastSyncedAt: null,
        lastSyncSummary: null,
      };
    }
    return {
      configured: false,
      source: 'none' as const,
      scope,
      tenantId,
      maskedUri: '',
      databaseName: scope === 'platform' ? 'banglabank_recruitment' : `org_${tenantId}_recruitment`,
      collectionPrefix: scope === 'platform' ? '' : `org_${tenantId}_`,
      autoSync: true,
      status: 'disconnected' as const,
      dbMode: 'postgres' as const,
      persistent: true,
      lastError: null,
      lastTestedAt: null,
      lastSyncedAt: null,
      lastSyncSummary: null,
    };
  }

  let summary = null;
  if (row.lastSyncSummary) {
    try {
      summary = JSON.parse(row.lastSyncSummary);
    } catch {
      summary = null;
    }
  }

  return {
    configured: true,
    source: 'database' as const,
    scope,
    tenantId,
    maskedUri: row.maskedUri,
    databaseName: row.databaseName,
    collectionPrefix: row.collectionPrefix,
    autoSync: row.autoSync,
    status: row.status as 'connected' | 'error' | 'disconnected',
    dbMode: 'postgres' as const,
    persistent: true,
    lastError: row.lastError,
    lastTestedAt: row.lastTestedAt ? row.lastTestedAt.toISOString() : null,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    lastSyncSummary: summary,
  };
}

async function resolveTargetMongoUri(
  suppliedUri: string,
  row: typeof mongoIntegrations.$inferSelect | null,
  _scope: 'platform' | 'tenant'
): Promise<string | null> {
  const cleanedSupplied = sanitizeMongoUriInput(suppliedUri);
  if (cleanedSupplied) {
    return cleanedSupplied;
  }
  if (row) {
    const decrypted = tryDecryptDocumentPayload(row.encryptedUri);
    if (decrypted) return sanitizeMongoUriInput(decrypted);
  }
  const envUri = getEnvMongoUri();
  if (envUri) return envUri;
  return null;
}

// Super Admin: Platform-wide MongoDB status
app.get(
  '/api/super-admin/integrations/mongodb',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (_req: AuthRequest, res) => {
    try {
      const row = await getIntegrationRow('platform', null);
      res.json({ integration: buildMongoStatusResponse(row, 'platform', null) });
    } catch (error) {
      console.error('Load platform MongoDB integration error:', error);
      res.status(500).json({ error: 'Failed to load MongoDB connection status.' });
    }
  }
);

app.post(
  '/api/super-admin/integrations/mongodb/test',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const parsed = mongoConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid config.' });
      }
      const existing = await getIntegrationRow('platform', null);
      const uri = await resolveTargetMongoUri(parsed.data.uri, existing, 'platform');
      if (!uri) {
        return res.status(400).json({ error: 'Enter your MongoDB Atlas connection URI first.' });
      }

      const result = await testMongoConnection(uri, parsed.data.databaseName);
      if (!result.ok) {
        if (existing) {
          await db
            .update(mongoIntegrations)
            .set({ status: 'error', lastError: result.error, lastTestedAt: new Date(), updatedAt: new Date() })
            .where(eq(mongoIntegrations.id, existing.id));
        }
        return res.status(400).json({ ok: false, error: result.error });
      }

      if (existing) {
        await db
          .update(mongoIntegrations)
          .set({ status: 'connected', lastError: null, lastTestedAt: new Date(), updatedAt: new Date() })
          .where(eq(mongoIntegrations.id, existing.id));
      }

      res.json({
        ok: true,
        latencyMs: result.latencyMs,
        collectionsCount: result.collectionsCount,
        maskedUri: maskMongoUri(uri),
      });
    } catch (error) {
      res.status(500).json({ ok: false, error: formatMongoError(error) });
    }
  }
);

app.post(
  '/api/super-admin/integrations/mongodb/save',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    try {
      const parsed = mongoConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid config.' });
      }
      const existing = await getIntegrationRow('platform', null);
      const uri = await resolveTargetMongoUri(parsed.data.uri, existing, 'platform');
      if (!uri) {
        return res.status(400).json({ error: 'MongoDB Atlas connection URI is required.' });
      }

      const uriCheck = validateMongoUri(uri);
      if (!uriCheck.ok) {
        return res.status(400).json({ error: uriCheck.error });
      }

      const ping = await testMongoConnection(uriCheck.uri, parsed.data.databaseName);
      if (!ping.ok) {
        return res.status(400).json({ error: ping.error });
      }

      const encryptedUri = encryptDocumentPayload(uriCheck.uri);
      const masked = maskMongoUri(uriCheck.uri);
      const now = new Date();

      let savedRow: typeof mongoIntegrations.$inferSelect;
      if (existing) {
        const [updated] = await db
          .update(mongoIntegrations)
          .set({
            encryptedUri,
            maskedUri: masked,
            databaseName: parsed.data.databaseName,
            collectionPrefix: parsed.data.collectionPrefix,
            autoSync: parsed.data.autoSync,
            status: 'connected',
            lastError: null,
            lastTestedAt: now,
            updatedAt: now,
          })
          .where(eq(mongoIntegrations.id, existing.id))
          .returning();
        savedRow = updated;
      } else {
        const [inserted] = await db
          .insert(mongoIntegrations)
          .values({
            scope: 'platform',
            tenantId: null,
            encryptedUri,
            maskedUri: masked,
            databaseName: parsed.data.databaseName,
            collectionPrefix: parsed.data.collectionPrefix,
            autoSync: parsed.data.autoSync,
            status: 'connected',
            lastError: null,
            lastTestedAt: now,
            updatedAt: now,
          })
          .returning();
        savedRow = inserted;
      }

      let syncStats: { tenantsSynced: number; jobsSynced: number; applicationsSynced: number } | null = null;
      if (parsed.data.syncNow) {
        syncStats = await syncDataToMongo({
          uri: uriCheck.uri,
          databaseName: parsed.data.databaseName,
          collectionPrefix: parsed.data.collectionPrefix,
          tenantId: null,
        });
        const [afterSync] = await db
          .update(mongoIntegrations)
          .set({
            lastSyncedAt: new Date(),
            lastSyncSummary: JSON.stringify(syncStats),
            updatedAt: new Date(),
          })
          .where(eq(mongoIntegrations.id, savedRow.id))
          .returning();
        savedRow = afterSync;
      }

      res.json({
        integration: buildMongoStatusResponse(savedRow, 'platform', null),
        latencyMs: ping.latencyMs,
        syncStats,
      });
    } catch (error) {
      res.status(500).json({ error: formatMongoError(error) });
    }
  }
);

app.post(
  '/api/super-admin/integrations/mongodb/sync',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (_req: AuthRequest, res) => {
    try {
      const existing = await getIntegrationRow('platform', null);
      const uri = await resolveTargetMongoUri('', existing, 'platform');
      if (!uri) {
        return res.status(400).json({ error: 'MongoDB is not connected yet. Configure URI first.' });
      }
      const dbName = existing?.databaseName || process.env.MONGODB_DB_NAME || 'banglabank_recruitment';
      const prefix = existing?.collectionPrefix || '';

      const syncStats = await syncDataToMongo({
        uri,
        databaseName: dbName,
        collectionPrefix: prefix,
        tenantId: null,
      });

      if (existing) {
        const [updated] = await db
          .update(mongoIntegrations)
          .set({
            status: 'connected',
            lastError: null,
            lastSyncedAt: new Date(),
            lastSyncSummary: JSON.stringify(syncStats),
            updatedAt: new Date(),
          })
          .where(eq(mongoIntegrations.id, existing.id))
          .returning();
        return res.json({
          syncStats,
          integration: buildMongoStatusResponse(updated, 'platform', null),
        });
      }

      res.json({ syncStats });
    } catch (error) {
      res.status(500).json({ error: formatMongoError(error) });
    }
  }
);

app.delete(
  '/api/super-admin/integrations/mongodb',
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
  async (_req: AuthRequest, res) => {
    try {
      const existing = await getIntegrationRow('platform', null);
      if (existing) {
        await db.delete(mongoIntegrations).where(eq(mongoIntegrations.id, existing.id));
      }
      res.json({
        integration: buildMongoStatusResponse(null, 'platform', null),
      });
    } catch {
      res.status(500).json({ error: 'Failed to disconnect MongoDB.' });
    }
  }
);

// Client Admin: Organization-scoped MongoDB routes
function resolveScopedTenantIdForMongo(req: AuthRequest): number | null {
  const requested = req.query.tenantId
    ? Number(req.query.tenantId)
    : req.body?.tenantId
    ? Number(req.body.tenantId)
    : null;
  if (req.adminUser?.tenantId) {
    if (requested && requested !== req.adminUser.tenantId) return null;
    return req.adminUser.tenantId;
  }
  return requested || null;
}

app.get('/api/admin/integrations/mongodb', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const tenantId = resolveScopedTenantIdForMongo(req);
    if (!tenantId) {
      return res.status(403).json({ error: 'Organization scope required.' });
    }
    const row = await getIntegrationRow('tenant', tenantId);
    res.json({ integration: buildMongoStatusResponse(row, 'tenant', tenantId) });
  } catch {
    res.status(500).json({ error: 'Failed to load organization MongoDB status.' });
  }
});

app.post('/api/admin/integrations/mongodb/test', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const tenantId = resolveScopedTenantIdForMongo(req);
    if (!tenantId) {
      return res.status(403).json({ error: 'Organization scope required or forbidden.' });
    }
    const parsed = mongoConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid config.' });
    }
    const existing = await getIntegrationRow('tenant', tenantId);
    const uri = await resolveTargetMongoUri(parsed.data.uri, existing, 'tenant');
    if (!uri) {
      return res.status(400).json({ error: 'Enter your MongoDB Atlas connection URI first.' });
    }
    const result = await testMongoConnection(uri, parsed.data.databaseName);
    if (!result.ok) {
      if (existing) {
        await db
          .update(mongoIntegrations)
          .set({ status: 'error', lastError: result.error, lastTestedAt: new Date(), updatedAt: new Date() })
          .where(eq(mongoIntegrations.id, existing.id));
      }
      return res.status(400).json({ ok: false, error: result.error });
    }
    if (existing) {
      await db
        .update(mongoIntegrations)
        .set({ status: 'connected', lastError: null, lastTestedAt: new Date(), updatedAt: new Date() })
        .where(eq(mongoIntegrations.id, existing.id));
    }
    res.json({
      ok: true,
      latencyMs: result.latencyMs,
      collectionsCount: result.collectionsCount,
      maskedUri: maskMongoUri(uri),
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: formatMongoError(error) });
  }
});

app.post('/api/admin/integrations/mongodb/save', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const tenantId = resolveScopedTenantIdForMongo(req);
    if (!tenantId) {
      return res.status(403).json({ error: 'Organization scope required or forbidden.' });
    }
    const parsed = mongoConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid config.' });
    }
    const existing = await getIntegrationRow('tenant', tenantId);
    const uri = await resolveTargetMongoUri(parsed.data.uri, existing, 'tenant');
    if (!uri) {
      return res.status(400).json({ error: 'MongoDB Atlas connection URI is required.' });
    }
    const uriCheck = validateMongoUri(uri);
    if (!uriCheck.ok) {
      return res.status(400).json({ error: uriCheck.error });
    }
    const ping = await testMongoConnection(uriCheck.uri, parsed.data.databaseName);
    if (!ping.ok) {
      return res.status(400).json({ error: ping.error });
    }

    const encryptedUri = encryptDocumentPayload(uriCheck.uri);
    const masked = maskMongoUri(uriCheck.uri);
    const now = new Date();

    let savedRow: typeof mongoIntegrations.$inferSelect;
    if (existing) {
      const [updated] = await db
        .update(mongoIntegrations)
        .set({
          encryptedUri,
          maskedUri: masked,
          databaseName: parsed.data.databaseName,
          collectionPrefix: parsed.data.collectionPrefix,
          autoSync: parsed.data.autoSync,
          status: 'connected',
          lastError: null,
          lastTestedAt: now,
          updatedAt: now,
        })
        .where(eq(mongoIntegrations.id, existing.id))
        .returning();
      savedRow = updated;
    } else {
      const [inserted] = await db
        .insert(mongoIntegrations)
        .values({
          scope: 'tenant',
          tenantId,
          encryptedUri,
          maskedUri: masked,
          databaseName: parsed.data.databaseName,
          collectionPrefix: parsed.data.collectionPrefix,
          autoSync: parsed.data.autoSync,
          status: 'connected',
          lastError: null,
          lastTestedAt: now,
          updatedAt: now,
        })
        .returning();
      savedRow = inserted;
    }

    let syncStats: { tenantsSynced: number; jobsSynced: number; applicationsSynced: number } | null = null;
    if (parsed.data.syncNow) {
      syncStats = await syncDataToMongo({
        uri: uriCheck.uri,
        databaseName: parsed.data.databaseName,
        collectionPrefix: parsed.data.collectionPrefix,
        tenantId,
      });
      const [afterSync] = await db
        .update(mongoIntegrations)
        .set({
          lastSyncedAt: new Date(),
          lastSyncSummary: JSON.stringify(syncStats),
          updatedAt: new Date(),
        })
        .where(eq(mongoIntegrations.id, savedRow.id))
        .returning();
      savedRow = afterSync;
    }

    res.json({
      integration: buildMongoStatusResponse(savedRow, 'tenant', tenantId),
      latencyMs: ping.latencyMs,
      syncStats,
    });
  } catch (error) {
    res.status(500).json({ error: formatMongoError(error) });
  }
});

app.post('/api/admin/integrations/mongodb/sync', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const tenantId = resolveScopedTenantIdForMongo(req);
    if (!tenantId) {
      return res.status(403).json({ error: 'Organization scope required or forbidden.' });
    }
    const existing = await getIntegrationRow('tenant', tenantId);
    const uri = await resolveTargetMongoUri('', existing, 'tenant');
    if (!uri) {
      return res.status(400).json({ error: 'MongoDB is not connected for this organization yet.' });
    }

    const dbName = existing?.databaseName || process.env.MONGODB_DB_NAME || 'banglabank_recruitment';
    const prefix = existing?.collectionPrefix || '';

    const syncStats = await syncDataToMongo({
      uri,
      databaseName: dbName,
      collectionPrefix: prefix,
      tenantId,
    });

    if (existing) {
      const [updated] = await db
        .update(mongoIntegrations)
        .set({
          status: 'connected',
          lastError: null,
          lastSyncedAt: new Date(),
          lastSyncSummary: JSON.stringify(syncStats),
          updatedAt: new Date(),
        })
        .where(eq(mongoIntegrations.id, existing.id))
        .returning();

      return res.json({
        syncStats,
        integration: buildMongoStatusResponse(updated, 'tenant', tenantId),
      });
    }

    res.json({ syncStats });
  } catch (error) {
    res.status(500).json({ error: formatMongoError(error) });
  }
});

app.delete('/api/admin/integrations/mongodb', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const tenantId = resolveScopedTenantIdForMongo(req);
    if (!tenantId) {
      return res.status(403).json({ error: 'Organization scope required or forbidden.' });
    }
    const existing = await getIntegrationRow('tenant', tenantId);
    if (existing) {
      await db.delete(mongoIntegrations).where(eq(mongoIntegrations.id, existing.id));
    }
    res.json({
      integration: buildMongoStatusResponse(null, 'tenant', tenantId),
    });
  } catch {
    res.status(500).json({ error: 'Failed to disconnect organization MongoDB.' });
  }
});

}

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled API error:', err);
  if (res.headersSent) return;
  const status = typeof err?.status === 'number' ? err.status : typeof err?.statusCode === 'number' ? err.statusCode : 500;
  res.status(status).json({
    error: err?.message || 'Unexpected server error.',
  });
});

export default app;
