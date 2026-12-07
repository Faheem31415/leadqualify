import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './lib/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { redis } from './lib/redis.js';
import { authMiddleware } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { rateLimitMiddleware, requestIdMiddleware } from './middleware/security.js';
import { authRouter } from './routes/auth.routes.js';
import { campaignRouter } from './routes/campaign.routes.js';
import { settingsRouter } from './routes/settings.routes.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(requestIdMiddleware);
  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_URL,
      credentials: true,
    }),
  );
  app.use(compression());
  app.use(express.json({ limit: '2mb' }));

  app.use((req, _res, next) => {
    logger.debug({ requestId: req.requestId, method: req.method, path: req.path }, 'Incoming HTTP request');
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.get('/ready', async (_req, res) => {
    const [pgResult, redisResult] = await Promise.allSettled([
      prisma.$queryRaw`SELECT 1`,
      redis.ping(),
    ]);
    const pgOk = pgResult.status === 'fulfilled';
    const redisOk = redisResult.status === 'fulfilled';
    if (pgOk && redisOk) {
      res.json({ status: 'ready', postgres: 'ok', redis: 'ok', timestamp: new Date().toISOString() });
      return;
    }
    logger.error(
      {
        pgErr: pgResult.status === 'rejected' ? pgResult.reason : undefined,
        redisErr: redisResult.status === 'rejected' ? redisResult.reason : undefined,
      },
      'Readiness check failed',
    );
    res.status(503).json({
      status: 'not_ready',
      postgres: pgOk ? 'ok' : 'error',
      redis: redisOk ? 'ok' : 'error',
    });
  });

  app.use('/api/auth', rateLimitMiddleware, authRouter);
  app.use('/api', rateLimitMiddleware, authMiddleware);
  app.use('/api/campaigns', campaignRouter);
  app.use('/api/settings', settingsRouter);

  app.use(errorHandler);

  return app;
}
