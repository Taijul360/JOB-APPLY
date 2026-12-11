import crypto from 'crypto';

// Session/HMAC & document encryption keys: read explicit env vars first, then derive a
// deterministic deployment key via HKDF from runtime environment secrets/identifiers so
// stateless serverless function containers verify each other's tokens consistently.
const EPHEMERAL_HMAC_SECRET = crypto.randomBytes(32);
const EPHEMERAL_DOC_KEY = crypto.randomBytes(32);

function deriveDeploymentKey(purpose: 'hmac' | 'doc'): Buffer | null {
  const seedParts = [
    process.env.SESSION_SECRET,
    process.env.DOCUMENT_ENCRYPTION_KEY,
    process.env.SQL_PASSWORD,
    process.env.PGPASSWORD,
    process.env.MONGODB_URI,
    process.env.MONGO_URI,
    process.env.MONGODB_CONNECTION_STRING,
    process.env.NETLIFY_DATABASE_URL,
    process.env.DATABASE_URL,
    process.env.GEMINI_API_KEY,
    process.env.SUPER_ADMIN_PASSWORD,
    process.env.SITE_ID,
    process.env.SITE_NAME,
    process.env.URL,
    process.env.DEPLOY_PRIME_URL,
    process.env.APP_URL,
    process.env.AWS_LAMBDA_FUNCTION_NAME,
    process.env.FIREBASE_PROJECT_ID,
    (globalThis as any).__netlifyDeploymentSeed,
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim());

  if (seedParts.length === 0) {
    const blobSeed = (globalThis as any).__netlifyBlobSessionSeed;
    if (typeof blobSeed === 'string' && blobSeed.length >= 16) {
      seedParts.push(blobSeed);
    } else {
      return null;
    }
  }

  const salt = Buffer.from(
    (
      (globalThis as any).__netlifySiteId ||
      process.env.SITE_ID ||
      process.env.APP_URL ||
      process.env.URL ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      'portal-runtime-salt'
    ).trim(),
    'utf8'
  );
  const info = Buffer.from(
    purpose === 'hmac' ? 'recruitment-session-hmac-v2' : 'recruitment-doc-aes256-v2',
    'utf8'
  );

  return Buffer.from(
    crypto.hkdfSync('sha256', Buffer.from(seedParts.join('|'), 'utf8'), salt, info, 32)
  );
}

function getHmacKey(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim() || process.env.DOCUMENT_ENCRYPTION_KEY?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  return deriveDeploymentKey('hmac') ?? EPHEMERAL_HMAC_SECRET;
}

function getDocEncryptionKey(): Buffer {
  const envKey = process.env.DOCUMENT_ENCRYPTION_KEY?.trim() || process.env.SESSION_SECRET?.trim();
  if (envKey && envKey.length >= 16) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  return deriveDeploymentKey('doc') ?? EPHEMERAL_DOC_KEY;
}

export function encryptDocumentPayload(plainBase64: string): string {
  const key = getDocEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBase64, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('base64')}`;
}

export function decryptDocumentPayload(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted document payload');
  }
  const [ivHex, tagHex, dataB64] = parts;
  const key = getDocEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function tryDecryptDocumentPayload(payload: string | null | undefined): string | null {
  if (!payload) return null;
  try {
    return decryptDocumentPayload(payload);
  } catch {
    return null;
  }
}

// Password hashing & verification with salted scrypt
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!password || !storedHash || !storedHash.includes(':')) return false;
  try {
    const [salt, keyHex] = storedHash.split(':');
    if (!salt || !keyHex) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

export interface SessionPayload {
  role: 'super_admin' | 'tenant_admin';
  username: string;
  tenantId: number | null;
  email: string;
  exp: number;
}

export function createSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + 12 * 60 * 60 * 1000, // 12 hours
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getHmacKey()).update(encoded).digest('base64url');
  return `saas.${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  try {
    if (!token.startsWith('saas.')) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [, encoded, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', getHmacKey()).update(encoded).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (parsed.role !== 'super_admin' && parsed.role !== 'tenant_admin') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function hashOtp(mobile: string, otp: string): string {
  return crypto
    .createHmac('sha256', getHmacKey())
    .update(`${mobile}:${otp}`)
    .digest('hex');
}

export interface CaptchaChallenge {
  captchaId: string;
  questionBn: string;
  questionEn: string;
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
function toBnNumber(n: number): string {
  return String(n)
    .split('')
    .map((d) => BN_DIGITS[Number(d)] ?? d)
    .join('');
}

export function createCaptchaChallenge(): CaptchaChallenge {
  const a = crypto.randomInt(2, 15);
  const b = crypto.randomInt(1, 12);
  const answer = a + b;
  const expiresAt = Date.now() + 15 * 60 * 1000;
  const nonce = crypto.randomBytes(8).toString('hex');
  const payload = `${answer}.${expiresAt}.${nonce}`;
  const sig = crypto.createHmac('sha256', getHmacKey()).update(payload).digest('hex');
  const captchaId = Buffer.from(`${payload}.${sig}`).toString('base64url');
  return {
    captchaId,
    questionBn: `${toBnNumber(a)} + ${toBnNumber(b)} = কত?`,
    questionEn: `${a} + ${b} = ?`,
  };
}

export function verifyCaptchaChallenge(captchaId: string, userAnswer: string): boolean {
  try {
    const decoded = Buffer.from(captchaId, 'base64url').toString('utf8');
    const parts = decoded.split('.');
    if (parts.length !== 4) return false;
    const [expectedStr, expiresStr, nonce, sig] = parts;
    const payload = `${expectedStr}.${expiresStr}.${nonce}`;
    const expectedSig = crypto
      .createHmac('sha256', getHmacKey())
      .update(payload)
      .digest('hex');

    if (!crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expectedSig, 'hex'))) {
      return false;
    }
    if (Date.now() > Number(expiresStr)) {
      return false;
    }
    const normalized = userAnswer
      .trim()
      .replace(/[০-৯]/g, (ch) => String(BN_DIGITS.indexOf(ch)));
    return normalized === expectedStr;
  } catch {
    return false;
  }
}

// Simple in-memory sliding-window rate limiter per IP + bucket
const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(key: string, maxHits: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (hits.length >= maxHits) {
    rateBuckets.set(key, hits);
    return false;
  }
  hits.push(now);
  rateBuckets.set(key, hits);
  return true;
}

export function sanitizeCsvCell(val: unknown): string {
  const str = String(val ?? '').replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function isSafeAssetOrHttpUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('data:')) {
    // Allow only validated PNG/JPEG/WebP base64 images up to ~2.8MB (no SVG/HTML/JS)
    return (
      url.length <= 3_000_000 &&
      /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(url)
    );
  }
  if (url.startsWith('/src/assets/') || url.startsWith('/')) {
    return !url.startsWith('//');
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
