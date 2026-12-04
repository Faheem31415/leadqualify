import { Redis } from 'ioredis';
import { env } from './env.js';
import { logger } from './logger.js';

export function createRedisConnection(name = 'default'): Redis {
  const isTls = env.REDIS_URL.startsWith('rediss://');
  const client = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    keepAlive: 30000,
    connectTimeout: 20000,
    ...(isTls ? { tls: {} } : {}),
    retryStrategy(times) {
      return Math.min(times * 200, 5000);
    },
  });

  client.on('error', (err) => {
    logger.error({ err, redisClient: name }, 'Redis connection error');
  });

  client.on('connect', () => {
    logger.debug({ redisClient: name }, 'Redis connected');
  });

  return client;
}

export const redis = createRedisConnection('api');
