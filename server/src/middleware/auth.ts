import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../lib/env.js';
import { AppError, UnauthorizedError } from '../lib/errors.js';
import { userRepository } from '../repositories/user.repository.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: 'admin' | 'member';
  organizationId: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      requestId?: string;
    }
  }
}

function verifyHs256Jwt(token: string, secret: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) return null;
    if (typeof payload.sub !== 'string' || !payload.sub.trim()) return null;
    if (typeof payload.orgId !== 'string' || !payload.orgId.trim()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function signHs256Jwt(
  claims: {
    sub: string;
    email: string;
    role: 'admin' | 'member';
    orgId: string;
    tokenVersion?: number;
    sid?: string;
  },
  secret: string,
  expiresInSeconds = 60 * 60 * 24,
): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      ...claims,
      iat: nowSec,
      exp: nowSec + expiresInSeconds,
    }),
  ).toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts as [string, string];
  const expectedBuf = Buffer.from(hashHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (expectedBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, derivedBuf);
}

export function getJwtSigningSecret(): string {
  if (env.JWT_SECRET.length >= 32) {
    return env.JWT_SECRET;
  }
  if (env.NODE_ENV === 'production' || env.AUTH_REQUIRED) {
    throw new AppError(500, 'AUTH_MISCONFIGURED', 'JWT_SECRET is not configured');
  }
  return 'local-dev-only-jwt-secret-not-for-production';
}

/**
 * Authentication-ready middleware.
 * When AUTH_REQUIRED=true, enforces a valid HS256 JWT signed with JWT_SECRET.
 * In local/dev mode (AUTH_REQUIRED=false), attaches a default workspace context
 * while still validating Bearer tokens using the same signing secret.
 */
export async function authMiddleware(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (token) {
    let secret: string;
    try {
      secret = getJwtSigningSecret();
    } catch (err) {
      return next(err);
    }
    const claims = verifyHs256Jwt(token, secret);
    if (!claims) {
      return next(new UnauthorizedError('Invalid or expired authentication token'));
    }
    req.user = {
      id: String(claims.sub ?? 'usr_authenticated'),
      email: String(claims.email ?? 'operator@company.com'),
      role: claims.role === 'member' ? 'member' : 'admin',
      organizationId: String(claims.orgId ?? 'org_default'),
    };
    if (typeof claims.sid === 'string') {
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const session = await userRepository.findActiveSession(tokenHash);
      if (!session || session.userId !== claims.sub) {
        return next(new UnauthorizedError('Authentication session has been revoked'));
      }
      if (typeof claims.tokenVersion === 'number' &&
          claims.tokenVersion !== session.user.tokenVersion) {
        return next(new UnauthorizedError('Authentication session has been revoked'));
      }
      req.user.role = session.user.role === 'member' ? 'member' : 'admin';
      req.user.organizationId = session.user.organizationId;
    }
    return next();
  }

  if (env.AUTH_REQUIRED) {
    return next(new UnauthorizedError('Bearer token required'));
  }

  req.user = {
    id: 'usr_default',
    email: 'sales-ops@leadqual.local',
    role: 'admin',
    organizationId: 'org_default',
  };
  next();
}
