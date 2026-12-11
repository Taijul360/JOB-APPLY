import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { connectLambda, getStore } from '@netlify/blobs';

const CONFIG_STORE = 'banglabank-config';
const STATE_STORE = 'banglabank-state';
const MASTER_KEY_BLOB = 'blob-master-key';
const MONGO_CFG_BLOB = 'mongo-runtime-config-v1';
const PORTAL_STATE_BLOB = 'portal-snapshot-v2';

function getDiskCacheDir(): string {
  const configured = process.env.PORTAL_DATA_DIR?.trim();
  if (configured) return configured;
  return path.join(os.tmpdir(), 'banglabank-portal-persistence');
}

async function ensureDiskDir(): Promise<string | null> {
  try {
    const dir = getDiskCacheDir();
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    return dir;
  } catch {
    return null;
  }
}

async function writeDiskFile(name: string, content: string): Promise<boolean> {
  try {
    const dir = await ensureDiskDir();
    if (!dir) return false;
    const target = path.join(dir, name);
    const tmp = `${target}.${process.pid}.tmp`;
    await fs.writeFile(tmp, content, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(tmp, target);
    return true;
  } catch {
    return false;
  }
}

async function readDiskFile(name: string): Promise<string | null> {
  try {
    const target = path.join(getDiskCacheDir(), name);
    return await fs.readFile(target, 'utf8');
  } catch {
    return null;
  }
}

async function deleteDiskFile(name: string): Promise<void> {
  try {
    await fs.unlink(path.join(getDiskCacheDir(), name));
  } catch {
    // ignore missing file
  }
}

export interface PersistedMongoBlobConfig {
  encryptedUri: string;
  maskedUri: string;
  databaseName: string;
  collectionPrefix: string;
  autoSync: boolean;
  scope: 'platform' | 'tenant';
  tenantId: number | null;
  updatedAt: string;
}

export interface PersistedPortalSnapshot {
  seedVersion: number;
  tenants: any[];
  jobPosts: any[];
  applications: any[];
  documents: any[];
  mongoIntegrations: any[];
  superPasswordHash: string;
  userMutated?: boolean;
  updatedAt: string;
}

export function initNetlifyBlobsFromLambdaEvent(event: any): void {
  try {
    if (event && typeof event === 'object' && typeof event.blobs === 'string') {
      connectLambda(event);
    }
  } catch {
    // Ignore when running outside Netlify Lambda context
  }
}

function getDecodedBlobsContext(): Record<string, any> | null {
  try {
    const raw =
      (globalThis as any).netlifyBlobsContext ||
      process.env.NETLIFY_BLOBS_CONTEXT;
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const parsed = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
    if (parsed && typeof parsed === 'object') return parsed;
    return null;
  } catch {
    return null;
  }
}

export function isNetlifyBlobsAvailable(): boolean {
  const ctx = getDecodedBlobsContext();
  return Boolean(ctx && ctx.siteID && ctx.token);
}

export async function isLocalDiskPersistenceWritable(): Promise<boolean> {
  return Boolean(await ensureDiskDir());
}

async function readBlobSafe<T = any>(
  storeName: string,
  key: string,
  type: 'text' | 'json'
): Promise<T | null> {
  const store = getStore(storeName);
  const ctx = getDecodedBlobsContext();
  if (ctx?.uncachedEdgeURL) {
    try {
      return (await store.get(key, { type, consistency: 'strong' } as any)) as T | null;
    } catch (err: any) {
      if (err?.name !== 'BlobsConsistencyError') throw err;
    }
  }
  return (await store.get(key, { type } as any)) as T | null;
}

function cacheBlobSessionSeed(key: Buffer): void {
  try {
    (globalThis as any).__netlifyBlobSessionSeed = crypto
      .createHash('sha256')
      .update(key)
      .update('session-seed-v1')
      .digest('hex');
  } catch {
    // ignore
  }
}

function getDeterministicBlobFallbackKey(): Buffer | null {
  const seed = [
    (globalThis as any).__netlifyDeploymentSeed,
    process.env.SITE_ID,
    process.env.AWS_LAMBDA_FUNCTION_NAME,
    process.env.URL,
    process.env.APP_URL,
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim())
    .join('|');
  if (!seed) return null;
  return crypto
    .createHash('sha256')
    .update(`banglabank-blob-master-v1|${seed}`)
    .digest();
}

async function getOrCreateMasterKey(): Promise<Buffer | null> {
  if (isNetlifyBlobsAvailable()) {
    try {
      const store = getStore(CONFIG_STORE);
      const existing = await readBlobSafe<string>(CONFIG_STORE, MASTER_KEY_BLOB, 'text');
      if (existing && /^[0-9a-f]{64}$/i.test(existing.trim())) {
        const buf = Buffer.from(existing.trim(), 'hex');
        cacheBlobSessionSeed(buf);
        await writeDiskFile(`${MASTER_KEY_BLOB}.hex`, existing.trim());
        return buf;
      }
      const generated = getDeterministicBlobFallbackKey() ?? crypto.randomBytes(32);
      const hex = generated.toString('hex');
      await store.set(MASTER_KEY_BLOB, hex);
      cacheBlobSessionSeed(generated);
      await writeDiskFile(`${MASTER_KEY_BLOB}.hex`, hex);
      return generated;
    } catch (err) {
      console.warn('Netlify Blobs master key warning:', err);
    }
  }

  // Fallback to deterministic site key or local/tmp key file when Netlify Blobs is unavailable
  const deterministic = getDeterministicBlobFallbackKey();
  if (deterministic) {
    cacheBlobSessionSeed(deterministic);
    await writeDiskFile(`${MASTER_KEY_BLOB}.hex`, deterministic.toString('hex'));
    return deterministic;
  }

  try {
    const existingDisk = await readDiskFile(`${MASTER_KEY_BLOB}.hex`);
    if (existingDisk && /^[0-9a-f]{64}$/i.test(existingDisk.trim())) {
      const buf = Buffer.from(existingDisk.trim(), 'hex');
      cacheBlobSessionSeed(buf);
      return buf;
    }
    const generated = crypto.randomBytes(32);
    const hex = generated.toString('hex');
    const saved = await writeDiskFile(`${MASTER_KEY_BLOB}.hex`, hex);
    if (!saved) return null;
    cacheBlobSessionSeed(generated);
    return generated;
  } catch {
    return null;
  }
}

function encryptWithBlobKey(plain: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('base64')}`;
}

function decryptWithBlobKey(payload: string, key: Buffer): string | null {
  try {
    const [ivHex, tagHex, dataB64] = payload.split(':');
    if (!ivHex || !tagHex || !dataB64) return null;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
}

export async function savePersistedMongoConfigToBlobs(params: {
  uri: string;
  maskedUri: string;
  databaseName: string;
  collectionPrefix: string;
  autoSync: boolean;
  scope: 'platform' | 'tenant';
  tenantId: number | null;
}): Promise<boolean> {
  const key = await getOrCreateMasterKey();
  if (!key) return false;
  const payload: PersistedMongoBlobConfig = {
    encryptedUri: encryptWithBlobKey(params.uri, key),
    maskedUri: params.maskedUri,
    databaseName: params.databaseName,
    collectionPrefix: params.collectionPrefix || '',
    autoSync: Boolean(params.autoSync),
    scope: params.scope,
    tenantId: params.tenantId ?? null,
    updatedAt: new Date().toISOString(),
  };

  let savedToBlobs = false;
  if (isNetlifyBlobsAvailable()) {
    try {
      const store = getStore(CONFIG_STORE);
      await store.setJSON(MONGO_CFG_BLOB, payload);
      savedToBlobs = true;
    } catch (err) {
      console.warn('Netlify Blobs Mongo config save warning:', err);
    }
  }
  const savedToDisk = await writeDiskFile(`${MONGO_CFG_BLOB}.json`, JSON.stringify(payload));
  return savedToBlobs || savedToDisk;
}

export async function loadPersistedMongoConfigFromBlobs(): Promise<{
  uri: string;
  maskedUri: string;
  databaseName: string;
  collectionPrefix: string;
  autoSync: boolean;
  scope: 'platform' | 'tenant';
  tenantId: number | null;
  updatedAt: string;
} | null> {
  const key = await getOrCreateMasterKey();
  if (!key) return null;

  let data: PersistedMongoBlobConfig | null = null;
  if (isNetlifyBlobsAvailable()) {
    try {
      data = await readBlobSafe<PersistedMongoBlobConfig>(
        CONFIG_STORE,
        MONGO_CFG_BLOB,
        'json'
      );
    } catch (err) {
      console.warn('Netlify Blobs Mongo config load warning:', err);
    }
  }

  if (!data) {
    const rawDisk = await readDiskFile(`${MONGO_CFG_BLOB}.json`);
    if (rawDisk) {
      try {
        data = JSON.parse(rawDisk) as PersistedMongoBlobConfig;
      } catch {
        data = null;
      }
    }
  }

  if (!data || !data.encryptedUri) return null;
  let uri = decryptWithBlobKey(data.encryptedUri, key);
  if (!uri) {
    const fallbackKey = getDeterministicBlobFallbackKey();
    if (fallbackKey) {
      uri = decryptWithBlobKey(data.encryptedUri, fallbackKey);
    }
  }
  if (!uri) return null;
  return {
    uri,
    maskedUri: data.maskedUri,
    databaseName: data.databaseName,
    collectionPrefix: data.collectionPrefix || '',
    autoSync: Boolean(data.autoSync),
    scope: data.scope || 'platform',
    tenantId: data.tenantId ?? null,
    updatedAt: data.updatedAt,
  };
}

export async function clearPersistedMongoConfigFromBlobs(): Promise<void> {
  if (isNetlifyBlobsAvailable()) {
    try {
      const store = getStore(CONFIG_STORE);
      await store.delete(MONGO_CFG_BLOB);
    } catch {
      // ignore cleanup failure
    }
  }
  await deleteDiskFile(`${MONGO_CFG_BLOB}.json`);
}

export async function savePortalStateToBlobs(
  snapshot: Omit<PersistedPortalSnapshot, 'updatedAt'>
): Promise<boolean> {
  const payload: PersistedPortalSnapshot = {
    ...snapshot,
    updatedAt: new Date().toISOString(),
  };
  let savedToBlobs = false;
  if (isNetlifyBlobsAvailable()) {
    try {
      const store = getStore(STATE_STORE);
      await store.setJSON(PORTAL_STATE_BLOB, payload);
      savedToBlobs = true;
    } catch (err) {
      console.warn('Netlify Blobs state save warning:', err);
    }
  }
  const savedToDisk = await writeDiskFile(`${PORTAL_STATE_BLOB}.json`, JSON.stringify(payload));
  return savedToBlobs || savedToDisk;
}

export async function loadPortalStateFromBlobs(): Promise<PersistedPortalSnapshot | null> {
  let blobData: PersistedPortalSnapshot | null = null;
  let diskData: PersistedPortalSnapshot | null = null;

  if (isNetlifyBlobsAvailable()) {
    try {
      blobData = await readBlobSafe<PersistedPortalSnapshot>(
        STATE_STORE,
        PORTAL_STATE_BLOB,
        'json'
      );
    } catch (err) {
      console.warn('Netlify Blobs state load warning:', err);
    }
  }

  const rawDisk = await readDiskFile(`${PORTAL_STATE_BLOB}.json`);
  if (rawDisk) {
    try {
      diskData = JSON.parse(rawDisk) as PersistedPortalSnapshot;
    } catch {
      diskData = null;
    }
  }

  const validBlob = blobData && Array.isArray(blobData.tenants) && blobData.tenants.length > 0 ? blobData : null;
  const validDisk = diskData && Array.isArray(diskData.tenants) && diskData.tenants.length > 0 ? diskData : null;

  if (validBlob && validDisk) {
    return (validDisk.updatedAt || '') > (validBlob.updatedAt || '') ? validDisk : validBlob;
  }
  return validBlob || validDisk;
}
