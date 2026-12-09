import net from 'node:net';
import { MongoClient } from 'mongodb';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { applications, jobPosts, mongoIntegrations, tenants } from '../db/schema.ts';
import { decryptDocumentPayload } from './crypto.ts';

const BLOCKED_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  'metadata.google.internal',
  '169.254.169.254',
]);

function isPrivateOrBlockedHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;
  if (BLOCKED_HOSTS.has(clean)) return true;
  if (clean.endsWith('.local') || clean.endsWith('.internal') || clean.endsWith('.localhost')) {
    return true;
  }
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  }
  if (net.isIPv6(clean)) {
    if (clean === '::1' || clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

export function validateMongoUri(rawUri: string): { ok: true; uri: string } | { ok: false; error: string } {
  const uri = rawUri.trim();
  if (!/^mongodb(\+srv)?:\/\//i.test(uri)) {
    return {
      ok: false,
      error: 'Connection string must start with mongodb+srv:// or mongodb://',
    };
  }
  if (/\s/.test(uri)) {
    return {
      ok: false,
      error: 'Connection string must not contain spaces or line breaks.',
    };
  }

  // Extract authority segment between :// and first / or ?
  const withoutScheme = uri.replace(/^mongodb(\+srv)?:\/\//i, '');
  const authorityEnd = withoutScheme.search(/[/?]/);
  const authority = authorityEnd === -1 ? withoutScheme : withoutScheme.slice(0, authorityEnd);
  const atIndex = authority.lastIndexOf('@');
  const hostListPart = atIndex === -1 ? authority : authority.slice(atIndex + 1);

  if (!hostListPart) {
    return { ok: false, error: 'Missing MongoDB cluster host address.' };
  }

  const hosts = hostListPart.split(',');
  for (const h of hosts) {
    const hostOnly = h.trim().replace(/:\d+$/, '');
    if (isPrivateOrBlockedHost(hostOnly)) {
      return {
        ok: false,
        error:
          'Private/loopback hosts (localhost, 127.0.0.1, internal IPs) are blocked. Use a public MongoDB Atlas cluster host.',
      };
    }
  }

  return { ok: true, uri };
}

export function maskMongoUri(uri: string): string {
  // Mask password between user: and @ while keeping cluster host visible
  return uri.replace(/^(mongodb(?:\+srv)?:\/\/[^:/?#]+:)([^@/?#]+)(@)/i, '$1****$3');
}

export function formatMongoError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || 'MongoDB connection failed.');
  if (/authentication failed|bad auth/i.test(msg)) {
    return 'Authentication failed: Verify your MongoDB Atlas database username and password (and URL-encode special characters like @ or #).';
  }
  if (/server selection timed out|enotfound|etimedout|econnrefused|ssl|tls/i.test(msg)) {
    return 'Could not reach MongoDB cluster: Ensure Network Access allows 0.0.0.0/0 (or Cloud Run IPs) in MongoDB Atlas and the cluster hostname is correct.';
  }
  return msg.slice(0, 260);
}

export async function testMongoConnection(
  uri: string,
  databaseName: string
): Promise<{ ok: true; latencyMs: number; collectionsCount: number } | { ok: false; error: string }> {
  const check = validateMongoUri(uri);
  if (!check.ok) {
    return check;
  }

  const client = new MongoClient(check.uri, {
    serverSelectionTimeoutMS: 6000,
    connectTimeoutMS: 6000,
  });

  const startedAt = Date.now();
  try {
    await client.connect();
    const mongoDb = client.db(databaseName);
    await mongoDb.command({ ping: 1 });
    const cols = await mongoDb.listCollections().toArray();
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      collectionsCount: cols.length,
    };
  } catch (err) {
    return {
      ok: false,
      error: formatMongoError(err),
    };
  } finally {
    await client.close().catch(() => {});
  }
}

export async function syncDataToMongo(params: {
  uri: string;
  databaseName: string;
  collectionPrefix?: string;
  tenantId?: number | null;
}): Promise<{ tenantsSynced: number; jobsSynced: number; applicationsSynced: number }> {
  const check = validateMongoUri(params.uri);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const prefix = (params.collectionPrefix || '').trim();
  const scopeTenantId = params.tenantId ?? null;

  const client = new MongoClient(check.uri, {
    serverSelectionTimeoutMS: 8000,
    connectTimeoutMS: 8000,
  });

  try {
    await client.connect();
    const mongoDb = client.db(params.databaseName);

    const tenantRows = scopeTenantId
      ? await db.select().from(tenants).where(eq(tenants.id, scopeTenantId))
      : await db.select().from(tenants);

    const jobRows = scopeTenantId
      ? await db.select().from(jobPosts).where(eq(jobPosts.tenantId, scopeTenantId))
      : await db.select().from(jobPosts);

    const appRows = scopeTenantId
      ? await db.select().from(applications).where(eq(applications.tenantId, scopeTenantId))
      : await db.select().from(applications);

    const tenantsCol = mongoDb.collection(`${prefix}tenants`);
    const jobsCol = mongoDb.collection(`${prefix}job_posts`);
    const appsCol = mongoDb.collection(`${prefix}applications`);

    if (tenantRows.length > 0) {
      await tenantsCol.bulkWrite(
        tenantRows.map((t) => {
          const { adminPasswordHash: _omit, ...safeTenant } = t;
          return {
            updateOne: {
              filter: { pgId: t.id },
              update: {
                $set: {
                  pgId: t.id,
                  ...safeTenant,
                  syncedAt: new Date(),
                },
              },
              upsert: true,
            },
          };
        })
      );
    }

    if (jobRows.length > 0) {
      await jobsCol.bulkWrite(
        jobRows.map((j) => ({
          updateOne: {
            filter: { pgId: j.id },
            update: {
              $set: {
                pgId: j.id,
                ...j,
                syncedAt: new Date(),
              },
            },
            upsert: true,
          },
        }))
      );
    }

    if (appRows.length > 0) {
      await appsCol.bulkWrite(
        appRows.map((a) => {
          const rawNid = a.nid || '';
          const maskedNid =
            rawNid.length > 4 ? `${'*'.repeat(rawNid.length - 4)}${rawNid.slice(-4)}` : rawNid;
          return {
            updateOne: {
              filter: { pgId: a.id },
              update: {
                $set: {
                  pgId: a.id,
                  tenantId: a.tenantId,
                  jobPostId: a.jobPostId,
                  applicationCode: a.applicationCode,
                  status: a.status,
                  fullName: a.fullName,
                  fatherName: a.fatherName,
                  motherName: a.motherName,
                  dob: a.dob,
                  nidMasked: maskedNid,
                  mobile: a.mobile,
                  email: a.email,
                  district: a.district,
                  presentAddress: a.presentAddress,
                  expectedSalary: a.expectedSalary,
                  education: a.educationJson ? safeJsonParse(a.educationJson, []) : [],
                  experience: a.experienceJson ? safeJsonParse(a.experienceJson, []) : [],
                  paymentMethod: a.paymentMethod,
                  senderNumber: a.senderNumber,
                  trxId: a.trxId,
                  paymentStatus: a.paymentStatus,
                  examSeatPlan: a.examSeatPlan,
                  submittedAt: a.submittedAt,
                  updatedAt: a.updatedAt,
                  syncedAt: new Date(),
                },
              },
              upsert: true,
            },
          };
        })
      );
    }

    return {
      tenantsSynced: tenantRows.length,
      jobsSynced: jobRows.length,
      applicationsSynced: appRows.length,
    };
  } finally {
    await client.close().catch(() => {});
  }
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// Background auto-mirror helper called after application submit / admin review
export async function mirrorApplicationToActiveMongo(appId: number): Promise<void> {
  try {
    const [appRow] = await db.select().from(applications).where(eq(applications.id, appId));
    if (!appRow) return;

    const integrations = await db
      .select()
      .from(mongoIntegrations)
      .where(
        and(
          eq(mongoIntegrations.autoSync, true),
          eq(mongoIntegrations.status, 'connected')
        )
      );

    const targets = integrations.filter(
      (i) =>
        (i.scope === 'platform' && i.tenantId === null) ||
        (i.scope === 'tenant' && i.tenantId === appRow.tenantId)
    );

    const envUri = process.env.MONGODB_URI;
    if (targets.length === 0 && envUri) {
      await upsertSingleAppToMongo({
        uri: envUri,
        databaseName: process.env.MONGODB_DB_NAME || 'banglabank_recruitment',
        collectionPrefix: '',
        appRow,
      });
      return;
    }

    for (const cfg of targets) {
      try {
        const plainUri = decryptDocumentPayload(cfg.encryptedUri);
        await upsertSingleAppToMongo({
          uri: plainUri,
          databaseName: cfg.databaseName,
          collectionPrefix: cfg.collectionPrefix,
          appRow,
        });
        await db
          .update(mongoIntegrations)
          .set({ lastSyncedAt: new Date(), lastError: null })
          .where(eq(mongoIntegrations.id, cfg.id));
      } catch (err) {
        await db
          .update(mongoIntegrations)
          .set({ lastError: formatMongoError(err) })
          .where(eq(mongoIntegrations.id, cfg.id));
      }
    }
  } catch (err) {
    console.error('Background MongoDB mirror error:', err);
  }
}

async function upsertSingleAppToMongo(params: {
  uri: string;
  databaseName: string;
  collectionPrefix: string;
  appRow: typeof applications.$inferSelect;
}): Promise<void> {
  const check = validateMongoUri(params.uri);
  if (!check.ok) return;
  const client = new MongoClient(check.uri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
  });
  try {
    await client.connect();
    const col = client
      .db(params.databaseName)
      .collection(`${params.collectionPrefix || ''}applications`);
    const a = params.appRow;
    const rawNid = a.nid || '';
    const maskedNid =
      rawNid.length > 4 ? `${'*'.repeat(rawNid.length - 4)}${rawNid.slice(-4)}` : rawNid;
    await col.updateOne(
      { pgId: a.id },
      {
        $set: {
          pgId: a.id,
          tenantId: a.tenantId,
          jobPostId: a.jobPostId,
          applicationCode: a.applicationCode,
          status: a.status,
          fullName: a.fullName,
          fatherName: a.fatherName,
          motherName: a.motherName,
          dob: a.dob,
          nidMasked: maskedNid,
          mobile: a.mobile,
          email: a.email,
          district: a.district,
          presentAddress: a.presentAddress,
          expectedSalary: a.expectedSalary,
          education: a.educationJson ? safeJsonParse(a.educationJson, []) : [],
          experience: a.experienceJson ? safeJsonParse(a.experienceJson, []) : [],
          paymentMethod: a.paymentMethod,
          senderNumber: a.senderNumber,
          trxId: a.trxId,
          paymentStatus: a.paymentStatus,
          examSeatPlan: a.examSeatPlan,
          submittedAt: a.submittedAt,
          updatedAt: a.updatedAt,
          syncedAt: new Date(),
        },
      },
      { upsert: true }
    );
  } finally {
    await client.close().catch(() => {});
  }
}

export async function getIntegrationRow(scope: 'platform' | 'tenant', tenantId: number | null) {
  if (scope === 'platform') {
    const rows = await db
      .select()
      .from(mongoIntegrations)
      .where(and(eq(mongoIntegrations.scope, 'platform'), isNull(mongoIntegrations.tenantId)));
    return rows[0] || null;
  }
  if (!tenantId) return null;
  const rows = await db
    .select()
    .from(mongoIntegrations)
    .where(and(eq(mongoIntegrations.scope, 'tenant'), eq(mongoIntegrations.tenantId, tenantId)));
  return rows[0] || null;
}
