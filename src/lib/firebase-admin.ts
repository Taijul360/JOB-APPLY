import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, getApps } from 'firebase-admin/app';
import { type Auth, getAuth } from 'firebase-admin/auth';

function resolveProjectId(): string | null {
  if (process.env.FIREBASE_PROJECT_ID) {
    return process.env.FIREBASE_PROJECT_ID;
  }
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (parsed?.projectId) return String(parsed.projectId);
    }
  } catch {
    // Firebase Admin optional when using built-in SaaS auth
  }
  return null;
}

let cachedAuth: Auth | null = null;

export function getAdminAuth(): Auth | null {
  if (cachedAuth) return cachedAuth;
  try {
    const projectId = resolveProjectId();
    if (!projectId) return null;
    if (!getApps().length) {
      initializeApp({ projectId });
    }
    cachedAuth = getAuth();
    return cachedAuth;
  } catch {
    return null;
  }
}

export const adminAuth = getAdminAuth();
