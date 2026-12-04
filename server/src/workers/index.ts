import http from 'node:http';
import { env } from '../lib/env.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { redis } from '../lib/redis.js';
import { startWorkers } from './qualification.workers.js';

const workers = startWorkers();

const healthServer = http.createServer(async (req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'worker', timestamp: new Date().toISOString() }));
    return;
  }

  if (req.url === '/ready') {
    const [pgResult, redisResult] = await Promise.allSettled([
      prisma.$queryRaw`SELECT 1`,
      redis.ping(),
    ]);
    const pgOk = pgResult.status === 'fulfilled';
    const redisOk = redisResult.status === 'fulfilled';
    if (pgOk && redisOk) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ready', postgres: 'ok', redis: 'ok', workers: workers.length }));
      return;
    }
    logger.error(
      {
        pgErr: pgResult.status === 'rejected' ? pgResult.reason : undefined,
        redisErr: redisResult.status === 'rejected' ? redisResult.reason : undefined,
      },
      'Worker readiness check failed',
    );
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: 'not_ready',
        postgres: pgOk ? 'ok' : 'error',
        redis: redisOk ? 'ok' : 'error',
      }),
    );
    return;
  }

  res.writeHead(404);
  res.end();
});

healthServer.listen(env.WORKER_HEALTH_PORT, () => {
  logger.info({ port: env.WORKER_HEALTH_PORT }, 'Worker health server listening');
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'Shutting down qualification workers...');
  healthServer.close();
  await Promise.all(workers.map((w) => w.close()));
  await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
