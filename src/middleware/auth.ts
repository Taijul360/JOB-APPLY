import type { NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { count, eq } from 'drizzle-orm';
import { type SessionPayload, verifySessionToken } from '../lib/crypto.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  sessionUser?: SessionPayload;
  adminUser?: {
    id: number;
    uid: string;
    email: string;
    username: string;
    role: 'super_admin' | 'tenant_admin';
    tenantId: number | null;
  };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing Bearer token' });
  }

  const token = authHeader.split('Bearer ')[1];

  // 1. Check custom HMAC-signed SaaS session token first
  if (token.startsWith('saas.')) {
    const session = verifySessionToken(token);
    if (!session) {
      return res.status(401).json({ error: 'Unauthorized: Session expired or invalid' });
    }
    req.sessionUser = session;
    return next();
  }

  // 2. Fall back to Firebase ID token verification
  if (!adminAuth) {
    return res.status(401).json({ error: 'Unauthorized: Invalid session token' });
  }
  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    req.user = decodedToken;
    next();
  } catch (error) {
    console.error('Error verifying token:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};

export const requireAdmin = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (req.sessionUser) {
    req.adminUser = {
      id: req.sessionUser.tenantId || 0,
      uid: `session:${req.sessionUser.username}`,
      email: req.sessionUser.email,
      username: req.sessionUser.username,
      role: req.sessionUser.role,
      tenantId: req.sessionUser.tenantId,
    };
    return next();
  }

  if (!req.user || !req.user.uid) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const email = (req.user.email || '').toLowerCase();
    const existingRows = await db
      .select()
      .from(users)
      .where(eq(users.uid, req.user.uid));

    let adminRecord = existingRows[0];

    if (!adminRecord) {
      const allowedList = (process.env.ADMIN_EMAILS || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

      const totalUsersRes = await db.select({ total: count() }).from(users);
      const isFirstUser = Number(totalUsersRes[0]?.total ?? 0) === 0;
      const isExplicitlyAllowed =
        allowedList.length === 0 ? isFirstUser : allowedList.includes(email);

      if (!isExplicitlyAllowed && !isFirstUser) {
        return res.status(403).json({
          error: 'Forbidden: Your account does not have administrator privileges.',
        });
      }

      const upserted = await db
        .insert(users)
        .values({
          uid: req.user.uid,
          email: email || 'admin@bankcareers.bd',
          displayName: req.user.name || email,
          role: 'super_admin',
          tenantId: null,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email: email || 'admin@bankcareers.bd',
            displayName: req.user.name || email,
          },
        })
        .returning();

      adminRecord = upserted[0];
    }

    if (adminRecord.role !== 'super_admin' && adminRecord.role !== 'tenant_admin') {
      return res.status(403).json({ error: 'Forbidden: Admin access required' });
    }

    req.adminUser = {
      id: adminRecord.id,
      uid: adminRecord.uid,
      email: adminRecord.email,
      username: adminRecord.email,
      role: adminRecord.role as 'super_admin' | 'tenant_admin',
      tenantId: adminRecord.tenantId,
    };

    next();
  } catch (error) {
    console.error('Admin verification failed:', error);
    return res.status(500).json({ error: 'Failed to verify administrator privileges' });
  }
};

export const requireSuperAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.adminUser || req.adminUser.role !== 'super_admin') {
    return res.status(403).json({ error: 'Forbidden: Super Admin access required' });
  }
  next();
};
