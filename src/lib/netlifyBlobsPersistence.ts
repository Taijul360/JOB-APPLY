import crypto from 'node:crypto';
import { connectLambda, getStore } from '@netlify/blobs';

const CONFIG_STORE = 'banglabank-config';
const STATE_STORE = 'banglabank-state';
const MASTER_KEY_BLOB = 'blob-master-key';
const MONGO_CFG_BLOB = 'mongo-runtime-config-v1';
const PORTAL_STATE_BLOB = 'portal-snapshot-v2';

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

async function getOrCreateBlobMasterKey(): Promise<Buffer | null> {
  if (!isNetlifyBlobsAvailable()) return null;
  try {
    const store = getStore(CONFIG_STORE);
    const existing = await readBlobSafe<string>(CONFIG_STORE, MASTER_KEY_BLOB, 'text');
    if (existing && /^[0-9a-f]{64}$/i.test(existing.trim())) {
      const buf = Buffer.from(existing.trim(), 'hex');
      cacheBlobSessionSeed(buf);
      return buf;
    }
    const generated = crypto.randomBytes(32);
    await store.set(MASTER_KEY_BLOB, generated.toString('hex'));
    cacheBlobSessionSeed(generated);
    return generated;
  } catch (err) {
    console.warn('Netlify Blobs master key warning:', err);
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
  if (!isNetlifyBlobsAvailable()) return false;
  try {
    const key = await getOrCreateBlobMasterKey();
    if (!key) return false;
    const store = getStore(CONFIG_STORE);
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
    await store.setJSON(MONGO_CFG_BLOB, payload);
    return true;
  } catch (err) {
    console.warn('Netlify Blobs Mongo config save warning:', err);
    return false;
  }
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
  if (!isNetlifyBlobsAvailable()) return null;
  try {
    const key = await getOrCreateBlobMasterKey();
    if (!key) return null;
    const data = await readBlobSafe<PersistedMongoBlobConfig>(
      CONFIG_STORE,
      MONGO_CFG_BLOB,
      'json'
    );
    if (!data || !data.encryptedUri) return null;
    const uri = decryptWithBlobKey(data.encryptedUri, key);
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
  } catch (err) {
    console.warn('Netlify Blobs Mongo config load warning:', err);
    return null;
  }
}

export async function clearPersistedMongoConfigFromBlobs(): Promise<void> {
  if (!isNetlifyBlobsAvailable()) return;
  try {
    const store = getStore(CONFIG_STORE);
    await store.delete(MONGO_CFG_BLOB);
  } catch {
    // ignore cleanup failure
  }
}

export async function savePortalStateToBlobs(
  snapshot: Omit<PersistedPortalSnapshot, 'updatedAt'>
): Promise<boolean> {
  if (!isNetlifyBlobsAvailable()) return false;
  try {
    const store = getStore(STATE_STORE);
    const payload: PersistedPortalSnapshot = {
      ...snapshot,
      updatedAt: new Date().toISOString(),
    };
    await store.setJSON(PORTAL_STATE_BLOB, payload);
    return true;
  } catch (err) {
    console.warn('Netlify Blobs state save warning:', err);
    return false;
  }
}

export async function loadPortalStateFromBlobs(): Promise<PersistedPortalSnapshot | null> {
  if (!isNetlifyBlobsAvailable()) return null;
  try {
    const data = await readBlobSafe<PersistedPortalSnapshot>(
      STATE_STORE,
      PORTAL_STATE_BLOB,
      'json'
    );
    if (!data || !Array.isArray(data.tenants) || data.tenants.length === 0) {
      return null;
    }
    return data;
  } catch (err) {
    console.warn('Netlify Blobs state load warning:', err);
    return null;
  }
}
