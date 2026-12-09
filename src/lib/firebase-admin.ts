import fs from 'node:fs';
import path from 'node:path';

export interface FirebaseDecodedUser {
  uid: string;
  email?: string;
  name?: string;
}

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

export async function verifyFirebaseIdToken(token: string): Promise<FirebaseDecodedUser | null> {
  const projectId = resolveProjectId();
  if (!projectId) return null;
  try {
    const { initializeApp, getApps } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    if (!getApps().length) {
      initializeApp({ projectId });
    }
    const decoded = await getAuth().verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email,
      name: decoded.name,
    };
  } catch {
    return null;
  }
}
