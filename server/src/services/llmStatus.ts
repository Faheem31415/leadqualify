import { env } from '../lib/env.js';
import { logger } from '../lib/logger.js';
import { redis } from '../lib/redis.js';

export type ProviderRuntimeState =
  | 'healthy'
  | 'cooldown'
  | 'exhausted'
  | 'disabled'
  | 'idle'
  | 'unconfigured';

export interface ProviderTelemetry {
  status: ProviderRuntimeState;
  cooldownUntil: number;
  lastError: string | null;
  lastStatusCode: number | null;
  lastSuccessAt: number | null;
  lastLatencyMs: number | null;
  successCount: number;
  errorCount: number;
  updatedAt: number;
}

const REDIS_STATUS_KEY = 'leadqual:llm:provider_status';

function shouldUseRedisTelemetry(): boolean {
  return env.NODE_ENV !== 'test';
}

export async function recordProviderSuccess(providerId: string, latencyMs: number): Promise<void> {
  if (!shouldUseRedisTelemetry()) return;
  try {
    const existingRaw = await redis.hget(REDIS_STATUS_KEY, providerId);
    const existing = existingRaw ? (JSON.parse(existingRaw) as Partial<ProviderTelemetry>) : {};
    const next: ProviderTelemetry = {
      status: 'healthy',
      cooldownUntil: 0,
      lastError: null,
      lastStatusCode: null,
      lastSuccessAt: Date.now(),
      lastLatencyMs: latencyMs,
      successCount: (existing.successCount ?? 0) + 1,
      errorCount: existing.errorCount ?? 0,
      updatedAt: Date.now(),
    };
    await redis.hset(REDIS_STATUS_KEY, providerId, JSON.stringify(next));
  } catch (err) {
    logger.debug({ err, providerId }, 'Failed to publish LLM provider success telemetry');
  }
}

export async function recordProviderFailure(params: {
  providerId: string;
  status: 'cooldown' | 'exhausted' | 'disabled';
  cooldownUntil?: number;
  error: string;
  statusCode?: number | null;
}): Promise<void> {
  if (!shouldUseRedisTelemetry()) return;
  try {
    const existingRaw = await redis.hget(REDIS_STATUS_KEY, params.providerId);
    const existing = existingRaw ? (JSON.parse(existingRaw) as Partial<ProviderTelemetry>) : {};
    const next: ProviderTelemetry = {
      status: params.status,
      cooldownUntil: params.cooldownUntil ?? 0,
      lastError: params.error,
      lastStatusCode: params.statusCode ?? null,
      lastSuccessAt: existing.lastSuccessAt ?? null,
      lastLatencyMs: existing.lastLatencyMs ?? null,
      successCount: existing.successCount ?? 0,
      errorCount: (existing.errorCount ?? 0) + 1,
      updatedAt: Date.now(),
    };
    await redis.hset(REDIS_STATUS_KEY, params.providerId, JSON.stringify(next));
  } catch (err) {
    logger.debug({ err, providerId: params.providerId }, 'Failed to publish LLM provider failure telemetry');
  }
}

export async function getAllProviderTelemetry(): Promise<Record<string, ProviderTelemetry>> {
  if (!shouldUseRedisTelemetry()) return {};
  try {
    const rawMap = await redis.hgetall(REDIS_STATUS_KEY);
    const result: Record<string, ProviderTelemetry> = {};
    for (const [providerId, raw] of Object.entries(rawMap)) {
      try {
        result[providerId] = JSON.parse(raw) as ProviderTelemetry;
      } catch {
        // ignore malformed telemetry entries
      }
    }
    return result;
  } catch (err) {
    logger.debug({ err }, 'Failed to read LLM provider telemetry from Redis');
    return {};
  }
}

export async function clearProviderTelemetry(providerId?: string): Promise<void> {
  if (!shouldUseRedisTelemetry()) return;
  try {
    if (providerId) {
      await redis.hdel(REDIS_STATUS_KEY, providerId);
    } else {
      await redis.del(REDIS_STATUS_KEY);
    }
  } catch (err) {
    logger.debug({ err, providerId }, 'Failed to clear LLM provider telemetry in Redis');
  }
}
