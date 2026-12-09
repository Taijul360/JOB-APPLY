import serverless from 'serverless-http';
import { app } from '../../src/apiApp.ts';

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

export const handler = async (event: any, context: any) => {
  if (context && typeof context === 'object') {
    context.callbackWaitsForEmptyEventLoop = false;
  }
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
