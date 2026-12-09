import serverless from 'serverless-http';
import { app } from '../../src/apiApp.ts';

const serverlessHandler = serverless(app, {
  request(req: any) {
    // Normalize /.netlify/functions/api/... back to /api/... so Express route matchers hit cleanly
    if (typeof req.url === 'string' && req.url.startsWith('/.netlify/functions/api')) {
      const stripped = req.url.slice('/.netlify/functions/api'.length);
      req.url = `/api${stripped.startsWith('/') ? stripped : stripped ? `/${stripped}` : ''}`;
    }
    if (typeof req.originalUrl === 'string' && req.originalUrl.startsWith('/.netlify/functions/api')) {
      const stripped = req.originalUrl.slice('/.netlify/functions/api'.length);
      req.originalUrl = `/api${stripped.startsWith('/') ? stripped : stripped ? `/${stripped}` : ''}`;
    }
  },
});

export const handler = async (event: any, context: any) => {
  // Normalize Netlify path forwarding when invoked directly or via [[redirects]]
  if (typeof event?.path === 'string' && event.path.startsWith('/.netlify/functions/api')) {
    const rest = event.path.slice('/.netlify/functions/api'.length);
    event.path = `/api${rest}`;
  }
  return serverlessHandler(event, context);
};
