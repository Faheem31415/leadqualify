import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { User } from '@prisma/client';
import { env } from '../lib/env.js';
import { AppError, ConflictError, UnauthorizedError } from '../lib/errors.js';
import { hashPassword, signHs256Jwt, verifyPassword } from '../middleware/auth.js';
import { userRepository } from '../repositories/user.repository.js';
import { logger } from '../lib/logger.js';

function getSigningSecret(): string {
  if (env.JWT_SECRET.length >= 32) {
    return env.JWT_SECRET;
  }
  if (env.NODE_ENV === 'production' || env.AUTH_REQUIRED) {
    throw new AppError(500, 'AUTH_MISCONFIGURED', 'JWT_SECRET is not configured');
  }
  return 'local-dev-only-jwt-secret-not-for-production';
}

export class AuthController {
  private async issueSession(user: User) {
    const secret = getSigningSecret();
    const sid = crypto.randomUUID();
    const refreshToken = crypto.randomBytes(48).toString('base64url');
    const refreshHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const role = user.role === 'member' ? 'member' : 'admin';
    const accessToken = signHs256Jwt(
      {
        sub: user.id,
        email: user.email,
        role,
        orgId: user.organizationId,
        tokenVersion: user.tokenVersion,
        sid,
      },
      secret,
      15 * 60,
    );
    const tokenHash = crypto.createHash('sha256').update(accessToken).digest('hex');
    await userRepository.createSession({
      userId: user.id,
      tokenHash,
      refreshHash,
      expiresAt,
    });
    return {
      accessToken,
      refreshToken,
      expiresInSeconds: 15 * 60,
    };
  }

  async register(req: Request, res: Response): Promise<void> {
    const { email, password, name } = req.body as {
      email: string;
      password: string;
      name?: string;
    };

    const existing = await userRepository.findByEmail(email);
    if (existing) {
      throw new ConflictError('An account with this email already exists');
    }

    const organizationId = `org_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const passwordHash = hashPassword(password);
    const user = await userRepository.create({
      email,
      passwordHash,
      name,
      organizationId,
      role: 'admin',
    });

    const session = await this.issueSession(user);

    res.status(201).json({
      data: {
        token: session.accessToken,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        expiresInSeconds: session.expiresInSeconds,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role === 'member' ? 'member' : 'admin',
          organizationId: user.organizationId,
        },
      },
    });
  }

  async login(req: Request, res: Response): Promise<void> {
    const { email, password } = req.body as { email: string; password: string };
    const user = await userRepository.findByEmail(email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const session = await this.issueSession(user);

    res.json({
      data: {
        token: session.accessToken,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        expiresInSeconds: session.expiresInSeconds,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role === 'member' ? 'member' : 'admin',
          organizationId: user.organizationId,
        },
      },
    });
  }

  async me(req: Request, res: Response): Promise<void> {
    res.json({
      data: {
        user: req.user ?? null,
        authRequired: env.AUTH_REQUIRED,
      },
    });
  }

  async refresh(req: Request, res: Response): Promise<void> {
    const refreshToken = String(req.body.refreshToken);
    const refreshHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
    const session = await userRepository.findActiveSessionByRefresh(refreshHash);
    if (!session) {
      throw new UnauthorizedError('Refresh token is invalid or expired');
    }
    await userRepository.revokeSession(
      await this.getStoredAccessTokenHash(session),
    );
    const rotated = await this.issueSession(session.user);
    res.json({
      data: {
        token: rotated.accessToken,
        accessToken: rotated.accessToken,
        refreshToken: rotated.refreshToken,
        expiresInSeconds: rotated.expiresInSeconds,
      },
    });
  }

  private async getStoredAccessTokenHash(session: { tokenHash: string }): Promise<string> {
    return session.tokenHash;
  }

  async logout(req: Request, res: Response): Promise<void> {
    const refreshToken = typeof req.body.refreshToken === 'string'
      ? req.body.refreshToken
      : null;
    if (refreshToken) {
      const refreshHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
      const session = await userRepository.findActiveSessionByRefresh(refreshHash);
      if (session) await userRepository.revokeSession(session.tokenHash);
    } else if (req.user?.id) {
      await userRepository.revokeSessions(req.user.id);
    }
    res.json({ data: { loggedOut: true } });
  }

  async requestPasswordReset(req: Request, res: Response): Promise<void> {
    const email = String(req.body.email).trim().toLowerCase();
    const user = await userRepository.findByEmail(email);

    if (user) {
      const token = crypto.randomBytes(48).toString('base64url');
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      await userRepository.createPasswordResetToken({
        userId: user.id,
        tokenHash,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      if (env.NODE_ENV === 'production') {
        logger.error(
          { userId: user.id },
          'Password reset token was created but no transactional email provider is configured',
        );
      } else {
        logger.info(
          { userId: user.id, resetToken: token },
          'Development password reset token',
        );
      }
    }

    res.json({
      data: {
        message: 'If an account exists for that email, password reset instructions have been sent.',
      },
    });
  }

  async resetPassword(req: Request, res: Response): Promise<void> {
    const token = String(req.body.token);
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const reset = await userRepository.findActivePasswordResetToken(tokenHash);
    if (!reset) {
      throw new UnauthorizedError('Reset token is invalid or expired');
    }

    await userRepository.updatePassword(reset.userId, hashPassword(String(req.body.password)));
    await userRepository.consumePasswordResetToken(reset.id);
    await userRepository.revokeSessions(reset.userId);

    res.json({ data: { passwordReset: true } });
  }
}

export const authController = new AuthController();
