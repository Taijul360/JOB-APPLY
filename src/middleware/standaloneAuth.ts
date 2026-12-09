import type { NextFunction, Request, Response } from 'express';
import { type SessionPayload, verifySessionToken } from '../lib/crypto.ts';

export interface StandaloneAuthRequest extends Request {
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

export const requireAuth = (
  req: StandaloneAuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing Bearer token' });
  }

  const token = authHeader.split('Bearer ')[1];
  if (!token.startsWith('saas.')) {
    return res.status(401).json({ error: 'Unauthorized: Invalid session token' });
  }

  const session = verifySessionToken(token);
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized: Session expired or invalid' });
  }

  req.sessionUser = session;
  return next();
};

export const requireAdmin = (
  req: StandaloneAuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.sessionUser) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  req.adminUser = {
    id: req.sessionUser.tenantId || 0,
    uid: `session:${req.sessionUser.username}`,
    email: req.sessionUser.email,
    username: req.sessionUser.username,
    role: req.sessionUser.role,
    tenantId: req.sessionUser.tenantId,
  };
  return next();
};

export const requireSuperAdmin = (
  req: StandaloneAuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.adminUser || req.adminUser.role !== 'super_admin') {
    return res.status(403).json({ error: 'Forbidden: Super Admin access required' });
  }
  next();
};
