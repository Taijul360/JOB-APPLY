import net from 'node:net';
import { MongoClient } from 'mongodb';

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

export function sanitizeMongoUriInput(rawUri: string): string {
  let cleaned = String(rawUri || '').trim();
  // Strip accidental .env variable assignment prefix (e.g. MONGODB_URI="mongodb+srv://...")
  cleaned = cleaned.replace(/^(?:export\s+)?(?:MONGODB_URI|MONGO_URI|MONGODB_CONNECTION_STRING|DATABASE_URL)\s*=\s*/i, '');
  cleaned = cleaned.trim();
  // Strip wrapping single or double quotes
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

export function validateMongoUri(rawUri: string): { ok: true; uri: string } | { ok: false; error: string } {
  const uri = sanitizeMongoUriInput(rawUri);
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
  return sanitizeMongoUriInput(uri).replace(/^(mongodb(?:\+srv)?:\/\/[^:/?#]+:)([^@/?#]+)(@)/i, '$1****$3');
}

export function formatMongoError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || 'MongoDB connection failed.');
  if (/authentication failed|bad auth/i.test(msg)) {
    return 'Authentication failed: Verify your MongoDB Atlas database username and password (and URL-encode special characters like @ or #).';
  }
  if (/server selection timed out|enotfound|etimedout|econnrefused|ssl|tls/i.test(msg)) {
    return 'Could not reach MongoDB cluster: Ensure Network Access allows 0.0.0.0/0 in MongoDB Atlas and the cluster hostname is correct.';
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
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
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
