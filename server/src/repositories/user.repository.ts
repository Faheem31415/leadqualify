import type { User } from '@prisma/client';
import { prisma } from '../lib/prisma.js';

export class UserRepository {
  async findByEmail(email: string): Promise<User | null> {
    return prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  }

  async findById(id: string): Promise<User | null> {
    return prisma.user.findUnique({ where: { id } });
  }

  async create(params: {
    email: string;
    passwordHash: string;
    name?: string;
    organizationId: string;
    role?: 'admin' | 'member';
  }): Promise<User> {
    return prisma.user.create({
      data: {
        email: params.email.trim().toLowerCase(),
        passwordHash: params.passwordHash,
        name: params.name?.trim() || null,
        organizationId: params.organizationId,
        role: params.role ?? 'admin',
      },
    });
  }

  async updatePassword(id: string, passwordHash: string): Promise<User> {
    return prisma.user.update({
      where: { id },
      data: {
        passwordHash,
        tokenVersion: { increment: 1 },
      },
    });
  }

  async revokeSessions(userId: string): Promise<void> {
    await prisma.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async createSession(params: {
    userId: string;
    tokenHash: string;
    refreshHash: string;
    expiresAt: Date;
  }): Promise<void> {
    await prisma.authSession.create({ data: params });
  }

  async findActiveSession(tokenHash: string) {
    return prisma.authSession.findFirst({
      where: {
        tokenHash,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: { user: true },
    });
  }

  async findActiveSessionByRefresh(refreshHash: string) {
    return prisma.authSession.findFirst({
      where: {
        refreshHash,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: { user: true },
    });
  }

  async revokeSession(tokenHash: string): Promise<void> {
    await prisma.authSession.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async createPasswordResetToken(params: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    await prisma.passwordResetToken.updateMany({
      where: { userId: params.userId, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    await prisma.passwordResetToken.create({ data: params });
  }

  async findActivePasswordResetToken(tokenHash: string) {
    return prisma.passwordResetToken.findFirst({
      where: {
        tokenHash,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: { user: true },
    });
  }

  async consumePasswordResetToken(id: string): Promise<void> {
    await prisma.passwordResetToken.update({
      where: { id },
      data: { usedAt: new Date() },
    });
  }
}

export const userRepository = new UserRepository();
