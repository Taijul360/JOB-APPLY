import { MongoClient } from 'mongodb';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  applicationDocuments,
  applications,
  jobPosts,
  mongoIntegrations,
  tenants,
} from '../db/schema.ts';
import { decryptDocumentPayload } from './crypto.ts';
import {
  formatMongoError,
  maskMongoUri,
  sanitizeMongoUriInput,
  testMongoConnection,
  validateMongoUri,
} from './mongoUtils.ts';
import { parseDocumentsJson } from '../shared/validation.ts';

export { formatMongoError, maskMongoUri, sanitizeMongoUriInput, testMongoConnection, validateMongoUri };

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

    const appIds = appRows.map((a) => a.id);
    const docRows =
      appIds.length > 0
        ? await db
            .select()
            .from(applicationDocuments)
            .where(inArray(applicationDocuments.applicationId, appIds))
        : [];

    const tenantsCol = mongoDb.collection(`${prefix}tenants`);
    const jobsCol = mongoDb.collection(`${prefix}job_posts`);
    const appsCol = mongoDb.collection(`${prefix}applications`);
    const docsCol = mongoDb.collection(`${prefix}application_documents`);

    if (tenantRows.length > 0) {
      await tenantsCol.bulkWrite(
        tenantRows.map((t) => {
          const { adminPasswordHash: _omit, ...safeTenant } = t;
          return {
            updateOne: {
              filter: { pgId: t.id },
              update: {
                $set: {
                  ...safeTenant,
                  pgId: t.id,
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
                ...j,
                pgId: j.id,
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
        appRows.map((a) => ({
          updateOne: {
            filter: { pgId: a.id },
            update: {
              $set: serializeAppForMongo(a),
            },
            upsert: true,
          },
        }))
      );
    }

    if (docRows.length > 0) {
      await docsCol.bulkWrite(
        docRows.map((d) => ({
          updateOne: {
            filter: { pgId: d.id },
            update: {
              $set: {
                id: d.id,
                pgId: d.id,
                applicationId: d.applicationId,
                docType: d.docType,
                fileName: d.fileName,
                mimeType: d.mimeType,
                fileSize: d.fileSize,
                encryptedData: d.encryptedData,
                createdAt: d.createdAt,
                syncedAt: new Date(),
              },
            },
            upsert: true,
          },
        }))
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

function serializeAppForMongo(a: typeof applications.$inferSelect) {
  const rawNid = a.nid || '';
  const maskedNid =
    rawNid.length > 4 ? `${'*'.repeat(rawNid.length - 4)}${rawNid.slice(-4)}` : rawNid;
  const parsedDocs = parseDocumentsJson(a.documentsJson);
  return {
    id: a.id,
    pgId: a.id,
    tenantId: a.tenantId,
    jobPostId: a.jobPostId,
    draftToken: a.draftToken,
    applicationCode: a.applicationCode,
    status: a.status,
    currentStep: a.currentStep,
    maxStepReached: a.maxStepReached,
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
    documentsJson: a.documentsJson,
    skills: parsedDocs.skills,
    paymentMethod: a.paymentMethod,
    senderNumber: a.senderNumber,
    trxId: a.trxId,
    paymentStatus: a.paymentStatus,
    examSeatPlan: a.examSeatPlan,
    adminNotes: a.adminNotes,
    lastActivityAt: a.lastActivityAt,
    submittedAt: a.submittedAt,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    syncedAt: new Date(),
  };
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function resolveActiveTargetsForTenant(tenantId: number | null) {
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
      (tenantId !== null && i.scope === 'tenant' && i.tenantId === tenantId)
  );

  const envUri = process.env.MONGODB_URI;
  const result: Array<{
    cfgId: number | null;
    uri: string;
    databaseName: string;
    collectionPrefix: string;
  }> = [];

  for (const cfg of targets) {
    try {
      const plainUri = decryptDocumentPayload(cfg.encryptedUri);
      result.push({
        cfgId: cfg.id,
        uri: plainUri,
        databaseName: cfg.databaseName,
        collectionPrefix: cfg.collectionPrefix || '',
      });
    } catch {
      // skip invalid encrypted uri
    }
  }

  if (result.length === 0 && envUri) {
    result.push({
      cfgId: null,
      uri: envUri,
      databaseName: process.env.MONGODB_DB_NAME || 'banglabank_recruitment',
      collectionPrefix: '',
    });
  }

  return result;
}

async function withMongoTarget(
  target: { cfgId: number | null; uri: string; databaseName: string; collectionPrefix: string },
  fn: (mongoDb: ReturnType<MongoClient['db']>, prefix: string) => Promise<void>
) {
  const check = validateMongoUri(target.uri);
  if (!check.ok) return;
  const client = new MongoClient(check.uri, {
    serverSelectionTimeoutMS: 6000,
    connectTimeoutMS: 6000,
  });
  try {
    await client.connect();
    await fn(client.db(target.databaseName), target.collectionPrefix || '');
    if (target.cfgId) {
      await db
        .update(mongoIntegrations)
        .set({ lastSyncedAt: new Date(), lastError: null })
        .where(eq(mongoIntegrations.id, target.cfgId));
    }
  } catch (err) {
    if (target.cfgId) {
      await db
        .update(mongoIntegrations)
        .set({ lastError: formatMongoError(err) })
        .where(eq(mongoIntegrations.id, target.cfgId));
    }
  } finally {
    await client.close().catch(() => {});
  }
}

// Background auto-mirror helper called after application step / document / submit / admin review
export async function mirrorApplicationToActiveMongo(appId: number): Promise<void> {
  try {
    const [appRow] = await db.select().from(applications).where(eq(applications.id, appId));
    if (!appRow) return;

    const appDocs = await db
      .select()
      .from(applicationDocuments)
      .where(eq(applicationDocuments.applicationId, appRow.id));

    const targets = await resolveActiveTargetsForTenant(appRow.tenantId);
    for (const target of targets) {
      await withMongoTarget(target, async (mongoDb, prefix) => {
        await mongoDb.collection(`${prefix}applications`).updateOne(
          { pgId: appRow.id },
          { $set: serializeAppForMongo(appRow) },
          { upsert: true }
        );
        if (appDocs.length > 0) {
          await mongoDb.collection(`${prefix}application_documents`).bulkWrite(
            appDocs.map((d) => ({
              updateOne: {
                filter: { pgId: d.id },
                update: {
                  $set: {
                    id: d.id,
                    pgId: d.id,
                    applicationId: d.applicationId,
                    docType: d.docType,
                    fileName: d.fileName,
                    mimeType: d.mimeType,
                    fileSize: d.fileSize,
                    encryptedData: d.encryptedData,
                    createdAt: d.createdAt,
                    syncedAt: new Date(),
                  },
                },
                upsert: true,
              },
            }))
          );
        }
      });
    }
  } catch (err) {
    console.error('Background MongoDB mirror error (application):', err);
  }
}

// Background auto-mirror helper called after tenant branding/settings/subscription updates
export async function mirrorTenantToActiveMongo(tenantId: number): Promise<void> {
  try {
    const [tenantRow] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
    if (!tenantRow) return;
    const { adminPasswordHash: _omit, ...safeTenant } = tenantRow;

    const targets = await resolveActiveTargetsForTenant(tenantRow.id);
    for (const target of targets) {
      await withMongoTarget(target, async (mongoDb, prefix) => {
        await mongoDb.collection(`${prefix}tenants`).updateOne(
          { pgId: tenantRow.id },
          { $set: { ...safeTenant, pgId: tenantRow.id, syncedAt: new Date() } },
          { upsert: true }
        );
      });
    }
  } catch (err) {
    console.error('Background MongoDB mirror error (tenant):', err);
  }
}

// Background auto-mirror helper called after job circular create / edit / status / delete
export async function mirrorJobToActiveMongo(
  jobId: number,
  deleted?: { tenantId: number }
): Promise<void> {
  try {
    if (deleted) {
      const targets = await resolveActiveTargetsForTenant(deleted.tenantId);
      for (const target of targets) {
        await withMongoTarget(target, async (mongoDb, prefix) => {
          await mongoDb.collection(`${prefix}job_posts`).deleteOne({ pgId: jobId });
        });
      }
      return;
    }

    const [jobRow] = await db.select().from(jobPosts).where(eq(jobPosts.id, jobId));
    if (!jobRow) return;
    const targets = await resolveActiveTargetsForTenant(jobRow.tenantId);
    for (const target of targets) {
      await withMongoTarget(target, async (mongoDb, prefix) => {
        await mongoDb.collection(`${prefix}job_posts`).updateOne(
          { pgId: jobRow.id },
          { $set: { ...jobRow, pgId: jobRow.id, syncedAt: new Date() } },
          { upsert: true }
        );
      });
    }
  } catch (err) {
    console.error('Background MongoDB mirror error (job):', err);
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

