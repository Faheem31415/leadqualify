import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../lib/env.js';
import { AppError } from '../lib/errors.js';
import { redis } from '../lib/redis.js';

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-request-id'];
  const requestId = typeof incoming === 'string' && incoming.trim() ? incoming.trim() : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}


export async function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (env.NODE_ENV === 'test') return next();

  try {
    const key = `rate-limit:${req.ip || 'unknown'}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.pexpire(key, env.RATE_LIMIT_WINDOW_MS);
    const ttl = await redis.pttl(key);
    if (count > env.RATE_LIMIT_MAX_REQUESTS) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(ttl / 1000))));
      return next(new AppError(429, 'RATE_LIMITED', 'Too many requests, please slow down'));
    }
    next();
  } catch (error) {
    // Fail closed: an unavailable shared limiter must not silently disable API protection.
    next(new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'Request protection is temporarily unavailable'));
  }
}
