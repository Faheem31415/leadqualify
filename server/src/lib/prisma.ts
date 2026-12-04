import { PrismaClient } from '@prisma/client';
import { logger } from './logger.js';

declare global {
  // eslint-disable-next-line no-var
  var __prisma: PrismaClient | undefined;
}

export const prisma =
  global.__prisma ??
  new PrismaClient({
    log: [
      { emit: 'event', level: 'error' },
      { emit: 'event', level: 'warn' },
    ],
  });

prisma.$on('error' as never, (e: unknown) => {
  logger.error({ err: e }, 'Prisma client error');
});

prisma.$on('warn' as never, (e: unknown) => {
  logger.warn({ warn: e }, 'Prisma client warning');
});

if (process.env.NODE_ENV !== 'production') {
  global.__prisma = prisma;
}
