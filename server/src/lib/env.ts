import dotenv from 'dotenv';
import path from 'node:path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().default(Number(process.env.PORT) || 4000),
  WORKER_HEALTH_PORT: z.coerce.number().default(4001),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  LOG_LEVEL: z.string().default('info'),
  AUTH_REQUIRED: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  JWT_SECRET: z.string().default(''),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(60000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().default(300),
  DATABASE_URL: z.string().default(
    'postgresql://postgres:postgres@localhost:5432/lead_qualification?schema=public&connection_limit=20&pool_timeout=10',
  ),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  STORAGE_BUCKET: z.string().default('lead-qualification'),
  STORAGE_REGION: z.string().default('us-east-1'),
  STORAGE_ENDPOINT: z.string().optional(),
  STORAGE_FORCE_PATH_STYLE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  STORAGE_ACCESS_KEY_ID: z.string().default('minioadmin'),
  STORAGE_SECRET_ACCESS_KEY: z.string().default('minioadmin'),
  LLM_API_KEY: z.string().default(''),
  LLM_MODEL: z.string().default('gpt-4o-mini'),
  LLM_BASE_URL: z.string().default('https://api.openai.com/v1'),
  LLM_PROVIDER: z.enum(['openai', 'multi', 'mock']).default('mock'),
  LLM_PROVIDER_ORDER: z.string().default('groq,gemini,nvidia,cloudflare,openrouter'),
  LLM_PROVIDER_COOLDOWN_MS: z.coerce.number().int().min(1000).default(60000),
  LLM_GROQ_API_KEY: z.string().default(''),
  LLM_GROQ_BASE_URL: z.string().default(''),
  LLM_GROQ_MODEL: z.string().default(''),
  LLM_GEMINI_API_KEY: z.string().default(''),
  LLM_GEMINI_BASE_URL: z.string().default('https://generativelanguage.googleapis.com/v1beta/openai'),
  LLM_GEMINI_MODEL: z.string().default('gemini-3.1-flash-lite'),
  LLM_NVIDIA_API_KEY: z.string().default(''),
  LLM_NVIDIA_BASE_URL: z.string().default('https://integrate.api.nvidia.com/v1'),
  LLM_NVIDIA_MODEL: z.string().default('meta/llama-3.1-70b-instruct'),
  LLM_NVIDIA_EXTRA_BODY: z.string().default(''),
  LLM_CLOUDFLARE_API_KEY: z.string().default(''),
  LLM_CLOUDFLARE_BASE_URL: z.string().default(''),
  LLM_CLOUDFLARE_MODEL: z.string().default('@cf/qwen/qwen3.8-27b'),
  LLM_OPENROUTER_API_KEY: z.string().default(''),
  LLM_OPENROUTER_BASE_URL: z.string().default('https://openrouter.ai/api/v1'),
  LLM_OPENROUTER_MODEL: z.string().default('meta-llama/llama-3.3-70b-instruct:free'),
  LLM_OPENROUTER_EXTRA_BODY: z.string().default(''),
  WORKER_CONCURRENCY_LLM: z.coerce.number().int().min(1).default(12),
  // Max leads assigned to one queue job. The worker also caps this to BATCH_SIZE_LLM
  // so each successful LLM request can commit its own progress checkpoint.
  LLM_PAGE_SIZE: z.coerce.number().int().min(1).default(25),
  LLM_CHUNK_CONCURRENCY: z.coerce.number().int().min(1).default(10),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30000),
  LLM_MAX_WAIT_MS: z.coerce.number().int().min(1000).default(60000),
  // Bound how long one LLM batch may remain stuck waiting for provider quotas/cooldowns.
  // BullMQ retries the batch instead of leaving the campaign apparently frozen forever.
  LLM_TOTAL_WAIT_MS: z.coerce.number().int().min(1000).default(90000),
  LLM_GROQ_RPM: z.coerce.number().int().default(30),
  LLM_GROQ_TPM: z.coerce.number().int().default(100000),
  LLM_GROQ_MAX_CONCURRENCY: z.coerce.number().int().default(10),
  LLM_GROQ_CONTEXT_TOKENS: z.coerce.number().int().default(128000),
  LLM_GEMINI_RPM: z.coerce.number().int().default(15),
  LLM_GEMINI_TPM: z.coerce.number().int().default(1000000),
  LLM_GEMINI_MAX_CONCURRENCY: z.coerce.number().int().default(10),
  LLM_GEMINI_CONTEXT_TOKENS: z.coerce.number().int().default(1000000),
  LLM_NVIDIA_RPM: z.coerce.number().int().default(30),
  LLM_NVIDIA_TPM: z.coerce.number().int().default(100000),
  LLM_NVIDIA_MAX_CONCURRENCY: z.coerce.number().int().default(10),
  LLM_NVIDIA_CONTEXT_TOKENS: z.coerce.number().int().default(128000),
  LLM_CLOUDFLARE_RPM: z.coerce.number().int().default(1000),
  LLM_CLOUDFLARE_TPM: z.coerce.number().int().default(100000),
  LLM_CLOUDFLARE_MAX_CONCURRENCY: z.coerce.number().int().default(20),
  LLM_CLOUDFLARE_CONTEXT_TOKENS: z.coerce.number().int().default(32000),
  LLM_OPENROUTER_RPM: z.coerce.number().int().default(15),
  LLM_OPENROUTER_TPM: z.coerce.number().int().default(100000),
  LLM_OPENROUTER_MAX_CONCURRENCY: z.coerce.number().int().default(4),
  LLM_OPENROUTER_CONTEXT_TOKENS: z.coerce.number().int().default(64000),
  LLM_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(600),
  LLM_RATE_LIMIT_DURATION_MS: z.coerce.number().int().min(1).default(60000),
  BATCH_SIZE_IMPORT: z.coerce.number().int().min(1).default(2000),
  BATCH_SIZE_LLM: z.coerce.number().int().min(1).default(25),
  BATCH_SIZE_POST_PROCESS: z.coerce.number().int().min(1).default(2000),
});

export type AppEnv = z.infer<typeof envSchema>;
export const env: AppEnv = envSchema.parse(process.env);

if (env.AUTH_REQUIRED && env.JWT_SECRET.length < 32 && env.NODE_ENV !== 'test') {
  throw new Error('JWT_SECRET must contain at least 32 characters when AUTH_REQUIRED=true');
}

if (env.NODE_ENV === 'production') {
  const errors: string[] = [];
  if (!env.AUTH_REQUIRED) errors.push('AUTH_REQUIRED must be true');
  if (env.JWT_SECRET.length < 32) errors.push('JWT_SECRET must contain at least 32 characters');
  const hasPoolKey = Boolean(
    env.LLM_GROQ_API_KEY ||
    (env.LLM_BASE_URL.toLowerCase().includes('groq.com') && env.LLM_API_KEY) ||
    env.LLM_GEMINI_API_KEY ||
    env.LLM_NVIDIA_API_KEY ||
    env.LLM_CLOUDFLARE_API_KEY ||
    env.LLM_OPENROUTER_API_KEY,
  );
  if (
    env.LLM_PROVIDER === 'mock' ||
    (env.LLM_PROVIDER === 'openai' && !env.LLM_API_KEY) ||
    (env.LLM_PROVIDER === 'multi' && !hasPoolKey)
  ) {
    errors.push('Configure a live LLM provider or provider pool for production');
  }
  if (env.STORAGE_ACCESS_KEY_ID === 'minioadmin' || env.STORAGE_SECRET_ACCESS_KEY === 'minioadmin') {
    errors.push('Replace default MinIO credentials in production');
  }
  if (/localhost|127\.0\.0\.1/.test(new URL(env.DATABASE_URL).hostname)) {
    errors.push('DATABASE_URL must point to a production database');
  }
  if (/localhost|127\.0\.0\.1/.test(new URL(env.REDIS_URL).hostname)) {
    errors.push('REDIS_URL must point to a production Redis service');
  }
  if (errors.length) throw new Error(`Unsafe production configuration: ${errors.join('; ')}`);
}
