import express from 'express';
import serverless from 'serverless-http';
import { GoogleGenAI, Type } from '@google/genai';
import { checkRateLimit } from '../../src/lib/crypto.ts';
import {
  getEffectiveMongoUri,
  getEnvMongoUri,
  hydrateStandalonePersistence,
  isServerPersistenceActive,
  mountStandaloneRouter,
} from '../../src/lib/mongoStandalone.ts';
import {
  initNetlifyBlobsFromLambdaEvent,
  isNetlifyBlobsAvailable,
} from '../../src/lib/netlifyBlobsPersistence.ts';

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '12mb' }));

function getClientIp(req: express.Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

app.get('/api/health', async (_req, res) => {
  await hydrateStandalonePersistence();
  const hasMongoUriEnv = Boolean(getEnvMongoUri());
  const hasAnyMongoUri = Boolean(getEffectiveMongoUri());
  const blobsActive = isNetlifyBlobsAvailable();
  res.json({
    status: 'ok',
    runtime: 'netlify-serverless',
    buildVersion: '2026-12-12.1',
    features: ['fresh-step-1', 'multi-edu', 'reference-letter', 'skills-upload', 'blobs-mongo-sync'],
    dbMode: hasAnyMongoUri ? 'mongodb' : 'ephemeral',
    persistent: isServerPersistenceActive(),
    hasMongoUriEnv,
    blobsActive,
  });
});

app.post('/api/circular/extract', async (req, res) => {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`extract:${ip}`, 10, 60_000)) {
      return res.status(429).json({ error: 'Rate limit exceeded for circular extraction.' });
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      return res.status(503).json({
        error: 'Gemini API key is not configured in environment variables.',
      });
    }
    const { circularText, fileBase64, mimeType } = req.body || {};
    if (!circularText && !fileBase64) {
      return res.status(400).json({ error: 'Provide circular text or upload a circular image/PDF.' });
    }
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
    if (fileBase64 && mimeType) {
      parts.push({ inlineData: { mimeType: String(mimeType), data: String(fileBase64) } });
    }
    parts.push({
      text: `Extract structured recruitment circular fields from the following Bangladeshi bank/NGO/corporate job circular. Return concise Bengali and English fields.\n\n${String(circularText || '').slice(0, 6000)}`,
    });
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts },
      config: {
        systemInstruction:
          'You extract Bangladeshi recruitment circular details accurately into structured JSON.',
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
            deadlineDate: { type: Type.STRING },
            vacancies: { type: Type.INTEGER },
            summaryBn: { type: Type.STRING },
            summaryEn: { type: Type.STRING },
          },
        },
      },
    });
    res.json({ extracted: JSON.parse((response.text ?? '{}').trim()) });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Failed to extract circular fields.' });
  }
});

mountStandaloneRouter(app);

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled serverless API error:', err);
  if (res.headersSent) return;
  const status =
    typeof err?.status === 'number' ? err.status : typeof err?.statusCode === 'number' ? err.statusCode : 500;
  res.status(status).json({ error: err?.message || 'Unexpected server error.' });
});

function normalizeApiPath(raw: string): string {
  if (raw.startsWith('/.netlify/functions/api')) {
    const rest = raw.slice('/.netlify/functions/api'.length);
    return `/api${rest.startsWith('/') ? rest : rest ? `/${rest}` : ''}`;
  }
  return raw;
}

const serverlessHandler = serverless(app, {
  request(req: any) {
    if (typeof req.url === 'string') {
      req.url = normalizeApiPath(req.url);
    }
    if (typeof req.originalUrl === 'string') {
      req.originalUrl = normalizeApiPath(req.originalUrl);
    }
  },
});

function initNetlifyDeploymentSeed(event: any): void {
  try {
    const headers = (event && typeof event === 'object' && event.headers) || {};
    const siteId =
      String(
        headers['x-nf-site-id'] ||
          headers['X-Nf-Site-Id'] ||
          process.env.SITE_ID ||
          ''
      ).trim();
    const fnName = String(process.env.AWS_LAMBDA_FUNCTION_NAME || '').trim();
    const host = String(
      headers['x-forwarded-host'] || headers['host'] || process.env.URL || ''
    )
      .split(',')[0]
      .trim()
      .toLowerCase();

    if (siteId) {
      (globalThis as any).__netlifySiteId = siteId;
    }
    const seedParts = [siteId, fnName, !siteId && !fnName ? host : ''].filter(Boolean);
    if (seedParts.length > 0) {
      (globalThis as any).__netlifyDeploymentSeed = seedParts.join('|');
    }
  } catch {
    // ignore outside Lambda context
  }
}

export const handler = async (event: any, context: any) => {
  if (context && typeof context === 'object') {
    context.callbackWaitsForEmptyEventLoop = false;
  }
  initNetlifyDeploymentSeed(event);
  initNetlifyBlobsFromLambdaEvent(event);
  await hydrateStandalonePersistence();
  if (event && typeof event.path === 'string') {
    event.path = normalizeApiPath(event.path);
  }
  if (event && typeof event.rawUrl === 'string') {
    try {
      const parsed = new URL(event.rawUrl);
      if (parsed.pathname.startsWith('/.netlify/functions/api')) {
        parsed.pathname = normalizeApiPath(parsed.pathname);
        event.rawUrl = parsed.toString();
      }
    } catch {
      // ignore malformed rawUrl
    }
  }
  try {
    return await serverlessHandler(event, context);
  } catch (err: any) {
    console.error('Netlify function error:', err);
    return {
      statusCode: 500,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ error: err?.message || 'Internal serverless API error.' }),
    };
  }
};
