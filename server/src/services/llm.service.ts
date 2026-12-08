import { env } from '../lib/env.js';
import { logger } from '../lib/logger.js';
import {
  clearProviderTelemetry,
  getAllProviderTelemetry,
  recordProviderFailure,
  recordProviderSuccess,
} from './llmStatus.js';
import type {
  CompanyFitLeadInput,
  FitDecisionResult,
  GeneratedPromptsResult,
  TitleFitLeadInput,
} from '../types/index.js';
import {
  fitDecisionBatchSchema,
  generatedPromptsSchema,
} from '../validators/llm.schemas.js';

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

function assertExactLeadCoverage(results: FitDecisionResult[], expectedLeadIds: string[]): void {
  const expected = new Set(expectedLeadIds);
  const received = new Set(results.map((result) => result.leadId));
  if (received.size !== results.length || received.size !== expected.size ||
      [...received].some((id) => !expected.has(id))) {
    throw new Error('LLM response did not contain exactly one valid decision for every submitted lead');
  }
}

export interface LlmService {
  generateQualificationPrompts(icpText: string): Promise<GeneratedPromptsResult>;
  evaluateCompanyFitBatch(params: {
    icpText: string;
    companyFitPrompt: string;
    leads: CompanyFitLeadInput[];
  }): Promise<FitDecisionResult[]>;
  evaluateTitleFitBatch(params: {
    icpText: string;
    titleFitPrompt: string;
    leads: TitleFitLeadInput[];
  }): Promise<FitDecisionResult[]>;
}

export class LlmNonRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmNonRetryableError';
  }
}

export class LlmRequestTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmRequestTooLargeError';
  }
}

type ProviderId = 'groq' | 'gemini' | 'nvidia' | 'cloudflare' | 'openrouter' | 'openai-compatible';

type LlmProviderConfig = {
  id: ProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
  rpm: number;
  tpm: number;
  maxConcurrency: number;
  contextTokens: number;
  extraBody?: Record<string, unknown>;
};

const PROVIDER_QUOTA_WINDOW_MS = 60_000;

const defaultProviderOrder: ProviderId[] = ['groq', 'gemini', 'nvidia', 'cloudflare', 'openrouter'];

export function getAllProviderSlots(): Array<Omit<LlmProviderConfig, 'apiKey'> & { configured: boolean }> {
  if (env.LLM_PROVIDER === 'openai') {
    return [{
      id: 'openai-compatible',
      configured: Boolean(env.LLM_API_KEY),
      baseUrl: env.LLM_BASE_URL,
      model: env.LLM_MODEL,
      rpm: env.LLM_RATE_LIMIT_MAX,
      tpm: 1000000,
      maxConcurrency: env.WORKER_CONCURRENCY_LLM,
      contextTokens: 128000,
    }];
  }

  const legacyGroq = env.LLM_BASE_URL.toLowerCase().includes('groq.com');
  const slots: Array<{ id: Exclude<ProviderId, 'openai-compatible'>; config: Omit<LlmProviderConfig, 'id'> }> = [
    {
      id: 'groq',
      config: {
        apiKey: env.LLM_GROQ_API_KEY || (legacyGroq ? env.LLM_API_KEY : ''),
        baseUrl: env.LLM_GROQ_BASE_URL || (legacyGroq ? env.LLM_BASE_URL : 'https://api.groq.com/openai/v1'),
        model: env.LLM_GROQ_MODEL || (legacyGroq ? env.LLM_MODEL : 'openai/gpt-oss-120b'),
        rpm: env.LLM_GROQ_RPM,
        tpm: env.LLM_GROQ_TPM,
        maxConcurrency: env.LLM_GROQ_MAX_CONCURRENCY,
        contextTokens: env.LLM_GROQ_CONTEXT_TOKENS,
      },
    },
    {
      id: 'gemini',
      config: {
        apiKey: env.LLM_GEMINI_API_KEY,
        baseUrl: env.LLM_GEMINI_BASE_URL,
        model: env.LLM_GEMINI_MODEL,
        rpm: env.LLM_GEMINI_RPM,
        tpm: env.LLM_GEMINI_TPM,
        maxConcurrency: env.LLM_GEMINI_MAX_CONCURRENCY,
        contextTokens: env.LLM_GEMINI_CONTEXT_TOKENS,
      },
    },
    {
      id: 'nvidia',
      config: {
        apiKey: env.LLM_NVIDIA_API_KEY,
        baseUrl: env.LLM_NVIDIA_BASE_URL,
        model: env.LLM_NVIDIA_MODEL,
        rpm: env.LLM_NVIDIA_RPM,
        tpm: env.LLM_NVIDIA_TPM,
        maxConcurrency: env.LLM_NVIDIA_MAX_CONCURRENCY,
        contextTokens: env.LLM_NVIDIA_CONTEXT_TOKENS,
      },
    },
    {
      id: 'cloudflare',
      config: {
        apiKey: env.LLM_CLOUDFLARE_API_KEY,
        baseUrl: env.LLM_CLOUDFLARE_BASE_URL,
        model: env.LLM_CLOUDFLARE_MODEL,
        rpm: env.LLM_CLOUDFLARE_RPM,
        tpm: env.LLM_CLOUDFLARE_TPM,
        maxConcurrency: env.LLM_CLOUDFLARE_MAX_CONCURRENCY,
        contextTokens: env.LLM_CLOUDFLARE_CONTEXT_TOKENS,
      },
    },
    {
      id: 'openrouter',
      config: {
        apiKey: env.LLM_OPENROUTER_API_KEY,
        baseUrl: env.LLM_OPENROUTER_BASE_URL,
        model: env.LLM_OPENROUTER_MODEL,
        rpm: env.LLM_OPENROUTER_RPM,
        tpm: env.LLM_OPENROUTER_TPM,
        maxConcurrency: env.LLM_OPENROUTER_MAX_CONCURRENCY,
        contextTokens: env.LLM_OPENROUTER_CONTEXT_TOKENS,
      },
    },
  ];

  const order = env.LLM_PROVIDER_ORDER.trim()
    ? env.LLM_PROVIDER_ORDER.split(',').map((p) => p.trim().toLowerCase())
    : defaultProviderOrder;
  const orderedIds = [
    ...order.filter((id) => defaultProviderOrder.includes(id as ProviderId)),
    ...defaultProviderOrder.filter((id) => !order.includes(id)),
  ];

  return orderedIds.map((id) => {
    const slot = slots.find((s) => s.id === id)!;
    return {
      id: slot.id,
      configured: Boolean(slot.config.apiKey && slot.config.baseUrl && slot.config.model),
      baseUrl: slot.config.baseUrl,
      model: slot.config.model,
      rpm: slot.config.rpm,
      tpm: slot.config.tpm,
      maxConcurrency: slot.config.maxConcurrency,
      contextTokens: slot.config.contextTokens,
    };
  });
}

function parseExtraBody(raw: string): Record<string, unknown> | undefined {
  if (!raw.trim()) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // fall through to the warning below
  }
  logger.warn('Ignoring invalid LLM_*_EXTRA_BODY value (it must be a JSON object)');
  return undefined;
}

function getProviderConfigs(): LlmProviderConfig[] {
  if (env.LLM_PROVIDER === 'openai') {
    return env.LLM_API_KEY
      ? [{
          id: 'openai-compatible',
          apiKey: env.LLM_API_KEY,
          baseUrl: env.LLM_BASE_URL,
          model: env.LLM_MODEL,
          rpm: env.LLM_RATE_LIMIT_MAX,
          tpm: 1000000,
          maxConcurrency: env.WORKER_CONCURRENCY_LLM,
          contextTokens: 128000,
        }]
      : [];
  }

  const legacyGroq = env.LLM_BASE_URL.toLowerCase().includes('groq.com');
  const configurations: Record<Exclude<ProviderId, 'openai-compatible'>, Omit<LlmProviderConfig, 'id'>> = {
    groq: {
      apiKey: env.LLM_GROQ_API_KEY || (legacyGroq ? env.LLM_API_KEY : ''),
      baseUrl: env.LLM_GROQ_BASE_URL || (legacyGroq ? env.LLM_BASE_URL : 'https://api.groq.com/openai/v1'),
      model: env.LLM_GROQ_MODEL || (legacyGroq ? env.LLM_MODEL : 'openai/gpt-oss-120b'),
      rpm: env.LLM_GROQ_RPM,
      tpm: env.LLM_GROQ_TPM,
      maxConcurrency: env.LLM_GROQ_MAX_CONCURRENCY,
      contextTokens: env.LLM_GROQ_CONTEXT_TOKENS,
    },
    gemini: {
      apiKey: env.LLM_GEMINI_API_KEY,
      baseUrl: env.LLM_GEMINI_BASE_URL,
      model: env.LLM_GEMINI_MODEL,
      rpm: env.LLM_GEMINI_RPM,
      tpm: env.LLM_GEMINI_TPM,
      maxConcurrency: env.LLM_GEMINI_MAX_CONCURRENCY,
      contextTokens: env.LLM_GEMINI_CONTEXT_TOKENS,
    },
    nvidia: {
      apiKey: env.LLM_NVIDIA_API_KEY,
      baseUrl: env.LLM_NVIDIA_BASE_URL,
      model: env.LLM_NVIDIA_MODEL,
      rpm: env.LLM_NVIDIA_RPM,
      tpm: env.LLM_NVIDIA_TPM,
      maxConcurrency: env.LLM_NVIDIA_MAX_CONCURRENCY,
      contextTokens: env.LLM_NVIDIA_CONTEXT_TOKENS,
      extraBody: parseExtraBody(env.LLM_NVIDIA_EXTRA_BODY),
    },
    cloudflare: {
      apiKey: env.LLM_CLOUDFLARE_API_KEY,
      baseUrl: env.LLM_CLOUDFLARE_BASE_URL,
      model: env.LLM_CLOUDFLARE_MODEL,
      rpm: env.LLM_CLOUDFLARE_RPM,
      tpm: env.LLM_CLOUDFLARE_TPM,
      maxConcurrency: env.LLM_CLOUDFLARE_MAX_CONCURRENCY,
      contextTokens: env.LLM_CLOUDFLARE_CONTEXT_TOKENS,
    },
    openrouter: {
      apiKey: env.LLM_OPENROUTER_API_KEY,
      baseUrl: env.LLM_OPENROUTER_BASE_URL,
      model: env.LLM_OPENROUTER_MODEL,
      rpm: env.LLM_OPENROUTER_RPM,
      tpm: env.LLM_OPENROUTER_TPM,
      maxConcurrency: env.LLM_OPENROUTER_MAX_CONCURRENCY,
      contextTokens: env.LLM_OPENROUTER_CONTEXT_TOKENS,
      extraBody: parseExtraBody(env.LLM_OPENROUTER_EXTRA_BODY),
    },
  };
  const order = env.LLM_PROVIDER_ORDER.trim()
    ? env.LLM_PROVIDER_ORDER.split(',').map((provider) => provider.trim().toLowerCase())
    : defaultProviderOrder;
  const uniqueOrder = [...new Set(order)];
  const unknownProviders = uniqueOrder.filter(
    (provider) => !defaultProviderOrder.includes(provider as ProviderId),
  );
  if (unknownProviders.length > 0) {
    throw new Error(`Unknown LLM provider IDs in LLM_PROVIDER_ORDER: ${unknownProviders.join(', ')}`);
  }

  return uniqueOrder.flatMap((id) => {
    const config = configurations[id as Exclude<ProviderId, 'openai-compatible'>];
    if (!config.apiKey) {
      logger.warn({ provider: id }, 'Skipping LLM provider because its API key is not configured');
      return [];
    }
    if (!config.baseUrl || !config.model) {
      logger.warn({ provider: id }, 'Skipping LLM provider with incomplete endpoint or model configuration');
      return [];
    }
    return [{ id: id as ProviderId, ...config }];
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headers?: Headers, responseBody = ''): number {
  if (!headers || typeof headers.get !== 'function') {
    return env.NODE_ENV === 'test' ? 10 : env.LLM_PROVIDER_COOLDOWN_MS;
  }

  const retryAfter = headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.max(1000, seconds * 1000);
    const retryAt = Date.parse(retryAfter);
    if (Number.isFinite(retryAt)) return Math.max(1000, retryAt - Date.now());
  }

  const reset = headers.get('x-ratelimit-reset-tokens')
    ?? headers.get('x-ratelimit-reset-requests')
    ?? headers.get('ratelimit-reset');
  if (reset) {
    const units = [...reset.matchAll(/(\d+(?:\.\d+)?)\s*(ms|s|m|h)/gi)];
    if (units.length > 0) {
      const multipliers: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };
      return Math.max(
        1000,
        units.reduce((total, [, value, unit]) => total + Number(value) * (multipliers[unit.toLowerCase()] ?? 0), 0),
      );
    }
  }

  const retryMessage = responseBody.match(
    /(?:try again|retry)(?: in)?\s+((?:\d+(?:\.\d+)?\s*(?:ms|s|m|h)\s*)+)/i,
  );
  if (retryMessage) {
    const units = [...retryMessage[1].matchAll(/(\d+(?:\.\d+)?)\s*(ms|s|m|h)/gi)];
    if (units.length > 0) {
      const multipliers: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };
      return Math.max(
        1000,
        units.reduce((total, [, value, unit]) => total + Number(value) * (multipliers[unit.toLowerCase()] ?? 0), 0),
      );
    }
  }

  return env.NODE_ENV === 'test' ? 10 : env.LLM_PROVIDER_COOLDOWN_MS;
}

function isRateLimitMessage(message: string): boolean {
  const normalized = message.toLowerCase();
  return normalized.includes('rate_limit') ||
    normalized.includes('rate limit') ||
    normalized.includes('tokens per minute') ||
    normalized.includes('token limit') ||
    normalized.includes('too many requests') ||
    normalized.includes('tpm') ||
    normalized.includes('insufficient_quota') ||
    normalized.includes('quota exceeded');
}

function isTooLargeMessage(message: string): boolean {
  const normalized = message.toLowerCase();
  return normalized.includes('request too large') ||
    normalized.includes('context length') ||
    normalized.includes('maximum context') ||
    normalized.includes('input is too long');
}

export class OpenAiCompatibleLlmService implements LlmService {
  private readonly cooldownUntil = new Map<string, number>();
  private readonly disabledProviders = new Map<string, string>();
  private readonly maxLeadBatchByProvider = new Map<string, number>();
  private readonly activeConcurrency = new Map<string, number>();
  private readonly requestWindows = new Map<string, number[]>();
  private readonly tokenWindows = new Map<string, Array<{ at: number; tokens: number }>>();
  private nextProviderIndex = 0;

  public adaptiveBatchSize = env.BATCH_SIZE_LLM;
  public adaptiveConcurrency = env.LLM_CHUNK_CONCURRENCY;

  constructor(private readonly providers: LlmProviderConfig[]) {}

  private updateHeaderCapacity(providerId: string, headers?: Headers): void {
    if (!headers || typeof headers.get !== 'function') return;
    const remReq = headers.get('x-ratelimit-remaining-requests');
    const remTok = headers.get('x-ratelimit-remaining-tokens');
    if (remReq !== null && Number(remReq) <= 1) {
      const delayMs = parseRetryAfterMs(headers);
      this.cooldownUntil.set(providerId, Date.now() + delayMs);
    } else if (remTok !== null && Number(remTok) <= 1000) {
      const delayMs = parseRetryAfterMs(headers);
      this.cooldownUntil.set(providerId, Date.now() + delayMs);
    }
  }

  private adaptSuccess(latencyMs: number): void {
    if (latencyMs < 2500) {
      this.adaptiveBatchSize = Math.min(env.BATCH_SIZE_LLM * 2, this.adaptiveBatchSize + 1);
      this.adaptiveConcurrency = Math.min(env.LLM_CHUNK_CONCURRENCY * 2, this.adaptiveConcurrency + 1);
    }
  }

  private adaptFailure(): void {
    this.adaptiveBatchSize = Math.max(1, Math.floor(this.adaptiveBatchSize * 0.5));
    this.adaptiveConcurrency = Math.max(1, Math.floor(this.adaptiveConcurrency * 0.5));
  }

  private recordRequest(provider: LlmProviderConfig, tokens: number): void {
    const now = Date.now();
    const requests = (this.requestWindows.get(provider.id) ?? []).filter((at) => now - at < 60_000);
    requests.push(now);
    this.requestWindows.set(provider.id, requests);

    const tokenEvents = (this.tokenWindows.get(provider.id) ?? []).filter((event) => now - event.at < 60_000);
    tokenEvents.push({ at: now, tokens });
    this.tokenWindows.set(provider.id, tokenEvents);
  }

  private isWithinConfiguredQuota(provider: LlmProviderConfig, estimatedTokens: number): boolean {
    const now = Date.now();
    const requests = (this.requestWindows.get(provider.id) ?? [])
      .filter((at) => now - at < PROVIDER_QUOTA_WINDOW_MS);
    const tokenEvents = (this.tokenWindows.get(provider.id) ?? [])
      .filter((event) => now - event.at < PROVIDER_QUOTA_WINDOW_MS);
    const usedTokens = tokenEvents.reduce((sum, event) => sum + event.tokens, 0);
    return requests.length < provider.rpm &&
      usedTokens + estimatedTokens <= provider.tpm &&
      (this.activeConcurrency.get(provider.id) ?? 0) < provider.maxConcurrency;
  }

  private getProviderAvailabilityWaitMs(
    provider: LlmProviderConfig,
    estimatedTokens: number,
    now: number,
  ): number {
    const requests = (this.requestWindows.get(provider.id) ?? [])
      .filter((at) => now - at < PROVIDER_QUOTA_WINDOW_MS);
    const tokenEvents = (this.tokenWindows.get(provider.id) ?? [])
      .filter((event) => now - event.at < PROVIDER_QUOTA_WINDOW_MS);
    const usedTokens = tokenEvents.reduce((sum, event) => sum + event.tokens, 0);

    const requestWaitMs = requests.length >= provider.rpm
      ? Math.max(1, requests[0]! + PROVIDER_QUOTA_WINDOW_MS - now)
      : 0;

    let tokenWaitMs = 0;
    if (usedTokens + estimatedTokens > provider.tpm) {
      tokenWaitMs = Number.POSITIVE_INFINITY;
      let remainingTokens = usedTokens;
      for (const event of tokenEvents) {
        remainingTokens -= event.tokens;
        if (remainingTokens + estimatedTokens <= provider.tpm) {
          tokenWaitMs = Math.max(1, event.at + PROVIDER_QUOTA_WINDOW_MS - now);
          break;
        }
      }
    }

    const cooldownWaitMs = Math.max(0, (this.cooldownUntil.get(provider.id) ?? 0) - now);
    const concurrencyWaitMs = (this.activeConcurrency.get(provider.id) ?? 0) >= provider.maxConcurrency
      ? 250
      : 0;

    return Math.max(requestWaitMs, tokenWaitMs, cooldownWaitMs, concurrencyWaitMs);
  }

  private async chatJson<T>(
    operationName: string,
    systemPrompt: string,
    userPrompt: string,
    schema: { parse: (data: unknown) => T },
    options: { leadCount?: number; validate?: (value: T) => void } = {},
  ): Promise<T> {
    const leadCount = options.leadCount ?? 0;
    const estTokens = estimateTokens(systemPrompt + userPrompt);
    const waitStartedAt = Date.now();
    let waitingForProvider = false;

    while (true) {
      const elapsedWaitMs = Date.now() - waitStartedAt;
      if (elapsedWaitMs >= env.LLM_TOTAL_WAIT_MS) {
        // Throw a normal Error so BullMQ can retry this batch with its configured backoff.
        throw new Error(
          `LLM provider wait budget exceeded (${env.LLM_TOTAL_WAIT_MS}ms) for ${operationName}; batch will be retried`,
        );
      }

      const enabledProviders = this.providers.filter((provider) => !this.disabledProviders.has(provider.id));
      if (enabledProviders.length === 0) {
        const reasons = [...this.disabledProviders.entries()]
          .map(([provider, reason]) => `${provider}: ${reason}`)
          .join('; ');
        throw new LlmNonRetryableError(`No configured LLM provider is usable. ${reasons}`);
      }

      const sizeEligibleProviders = enabledProviders.filter(
        (provider) =>
          leadCount <= (this.maxLeadBatchByProvider.get(provider.id) ?? Number.POSITIVE_INFINITY) &&
          estTokens <= provider.contextTokens &&
          estTokens <= provider.tpm &&
          provider.rpm > 0 &&
          provider.maxConcurrency > 0,
      );
      if (sizeEligibleProviders.length === 0) {
        throw new LlmRequestTooLargeError(
          `No configured LLM provider accepts a batch of ${leadCount} leads (${estTokens} tokens) within its context and TPM limits; the batch must be split smaller`,
        );
      }

      const now = Date.now();
      const availableProviders = sizeEligibleProviders.filter(
        (provider) =>
          (this.cooldownUntil.get(provider.id) ?? 0) <= now &&
          this.isWithinConfiguredQuota(provider, estTokens),
      );
      if (availableProviders.length === 0) {
        const nextProviderAvailability = Math.min(
          ...sizeEligibleProviders.map((provider) =>
            this.getProviderAvailabilityWaitMs(provider, estTokens, now),
          ),
        );
        if (!Number.isFinite(nextProviderAvailability)) {
          throw new LlmNonRetryableError(
            `No configured LLM provider can accept a request of ${estTokens} estimated tokens`,
          );
        }
        const remainingWaitBudget = Math.max(10, env.LLM_TOTAL_WAIT_MS - elapsedWaitMs);
        const waitMs = Math.max(
          10,
          Math.min(nextProviderAvailability, env.LLM_MAX_WAIT_MS, remainingWaitBudget),
        );
        if (!waitingForProvider) {
          logger.warn(
            { operationName, providerCount: sizeEligibleProviders.length, waitMs },
            'All configured LLM providers are rate-limited or temporarily unavailable; keeping the job active',
          );
          waitingForProvider = true;
        }
        await sleep(waitMs);
        continue;
      }
      waitingForProvider = false;

      let tooLargeCount = 0;
      let transientFailureCount = 0;
      const permanentFailures: string[] = [];

      const startIndex = this.nextProviderIndex % availableProviders.length;
      this.nextProviderIndex = (startIndex + 1) % availableProviders.length;
      const orderedProviders = [
        ...availableProviders.slice(startIndex),
        ...availableProviders.slice(0, startIndex),
      ];

      for (const provider of orderedProviders) {
        const currentActive = this.activeConcurrency.get(provider.id) ?? 0;
        if (currentActive >= provider.maxConcurrency) {
          continue;
        }

        this.activeConcurrency.set(provider.id, currentActive + 1);
        this.recordRequest(provider, estTokens);
        const startTime = Date.now();
        try {
          const response = await fetch(`${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            signal: AbortSignal.timeout(env.LLM_TIMEOUT_MS),
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${provider.apiKey}`,
            },
            body: JSON.stringify({
              model: provider.model,
              temperature: 0.1,
              response_format: { type: 'json_object' },
              max_tokens: 4096,
              ...provider.extraBody,
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
              ],
            }),
          });

          if (!response) {
            throw new Error('LLM provider returned no HTTP response');
          }
          this.updateHeaderCapacity(provider.id, response.headers);

          if (response.status === 202) {
            const reason = 'HTTP 202 asynchronous responses are not supported';
            this.disabledProviders.set(provider.id, reason);
            permanentFailures.push(`${provider.id}: ${reason}`);
            logger.error({ operationName, provider: provider.id }, 'LLM provider requires asynchronous polling; disabling it and trying fallback');
            continue;
          }

          if (!response.ok) {
            const errorText = (await response.text()).slice(0, 1000);
            if (response.status === 413 || isTooLargeMessage(errorText)) {
              tooLargeCount += 1;
              this.adaptFailure();
              if (leadCount > 0) {
                this.maxLeadBatchByProvider.set(
                  provider.id,
                  Math.min(this.maxLeadBatchByProvider.get(provider.id) ?? Number.POSITIVE_INFINITY, leadCount - 1),
                );
              } else {
                this.disabledProviders.set(provider.id, 'request exceeds provider input limit');
              }
              logger.warn({ operationName, provider: provider.id, leadCount }, 'LLM request exceeded provider size limits; trying fallback');
              continue;
            }

            if (
              response.status === 408 ||
              response.status === 429 ||
              response.status >= 500 ||
              isRateLimitMessage(errorText)
            ) {
              const delayMs = parseRetryAfterMs(response.headers, errorText);
              const until = Date.now() + delayMs;
              this.cooldownUntil.set(provider.id, until);
              transientFailureCount += 1;
              this.adaptFailure();
              const isExhausted = response.status === 429 || isRateLimitMessage(errorText);
              void recordProviderFailure({
                providerId: provider.id,
                status: isExhausted ? 'exhausted' : 'cooldown',
                cooldownUntil: until,
                error: `HTTP ${response.status}: ${errorText.slice(0, 180)}`,
                statusCode: response.status,
              });
              logger.warn({ operationName, provider: provider.id, status: response.status, delayMs }, 'LLM provider limited or temporarily unavailable; trying fallback');
              continue;
            }

            const reason = `HTTP ${response.status}`;
            this.disabledProviders.set(provider.id, reason);
            permanentFailures.push(`${provider.id}: ${reason}`);
            void recordProviderFailure({
              providerId: provider.id,
              status: 'disabled',
              error: `${reason}: ${errorText.slice(0, 180)}`,
              statusCode: response.status,
            });
            logger.error({ operationName, provider: provider.id, status: response.status }, 'LLM provider rejected its configuration or request');
            continue;
          }

          let content: string | undefined;
          let finishReason: string | undefined;
          try {
            const payload = (await response.json()) as {
              choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
            };
            content = payload.choices?.[0]?.message?.content;
            finishReason = payload.choices?.[0]?.finish_reason;
            if (!content) throw new Error('LLM response had no message content');
          } catch {
            this.cooldownUntil.set(provider.id, Date.now() + (env.NODE_ENV === 'test' ? 10 : 5000));
            permanentFailures.push(`${provider.id}: invalid response envelope`);
            logger.warn({ operationName, provider: provider.id }, 'LLM provider returned an invalid response envelope; trying fallback');
            continue;
          }

          let parsed: T;
          try {
            parsed = schema.parse(JSON.parse(extractJson(content))) as T;
            options.validate?.(parsed);
          } catch (err) {
            this.cooldownUntil.set(provider.id, Date.now() + (env.NODE_ENV === 'test' ? 10 : 5000));
            const errMessage = err instanceof Error ? err.message : 'unknown';
            const detail = finishReason === 'length'
              ? ' (truncated: finish_reason=length)'
              : errMessage.includes('exactly one valid decision')
                ? ` (${errMessage})`
                : '';
            permanentFailures.push(`${provider.id}: invalid structured output${detail}`);
            logger.warn(
              { operationName, provider: provider.id, finishReason, error: errMessage.slice(0, 500), rawPreview: String(content).slice(0, 1500) },
              'LLM provider returned invalid structured output; trying fallback',
            );
            continue;
          }

          const durationMs = Date.now() - startTime;
          this.adaptSuccess(durationMs);
          void recordProviderSuccess(provider.id, durationMs);
          logger.debug({ operationName, provider: provider.id, model: provider.model, durationMs }, 'LLM request completed');
          return parsed;
        } catch (err) {
          if (err instanceof LlmNonRetryableError || err instanceof LlmRequestTooLargeError) {
            throw err;
          }
          const reason = err instanceof Error ? err.message : 'unknown provider error';
          const delayMs = env.NODE_ENV === 'test' ? 10 : 5000;
          const until = Date.now() + delayMs;
          this.cooldownUntil.set(provider.id, until);
          transientFailureCount += 1;
          this.adaptFailure();
          void recordProviderFailure({
            providerId: provider.id,
            status: 'cooldown',
            cooldownUntil: until,
            error: reason,
          });
          logger.warn({ operationName, provider: provider.id, error: reason, delayMs }, 'LLM provider request failed; trying fallback');
        } finally {
          const active = this.activeConcurrency.get(provider.id) ?? 1;
          this.activeConcurrency.set(provider.id, Math.max(0, active - 1));
        }
      }

      if (tooLargeCount === availableProviders.length) {
        throw new LlmRequestTooLargeError(
          `All available LLM providers rejected a batch of ${leadCount} leads as too large`,
        );
      }

      if (transientFailureCount > 0) continue;

      const stillEnabledForSize = this.providers.some(
        (provider) =>
          !this.disabledProviders.has(provider.id) &&
          leadCount <= (this.maxLeadBatchByProvider.get(provider.id) ?? Number.POSITIVE_INFINITY),
      );
      if (!stillEnabledForSize && tooLargeCount > 0) {
        throw new LlmRequestTooLargeError(
          `No configured LLM provider accepts a batch of ${leadCount} leads; the batch must be split smaller`,
        );
      }

      throw new LlmNonRetryableError(
        `All configured LLM providers failed for ${operationName}${permanentFailures.length ? `: ${permanentFailures.join('; ')}` : ''}`,
      );
    }
  }

  async generateQualificationPrompts(icpText: string): Promise<GeneratedPromptsResult> {
    const systemPrompt =
      'You are an expert B2B outbound sales strategist. Return strict JSON with keys "companyFitPrompt" and "titleFitPrompt".';
    const userPrompt = `Based only on the following Ideal Customer Profile (ICP), write two concise, specific evaluation prompts:
1. "companyFitPrompt": Evaluate ONLY company-level ICP criteria. Separate must-have requirements from preferences. Do not add industries, size limits, geographies, business models, pain points, or exclusions that the ICP does not state. Missing company fields are unknown, not evidence of a mismatch; reject only when supplied evidence clearly conflicts with an explicit must-have. Do not mention job titles or decision-makers.
2. "titleFitPrompt": Evaluate ONLY whether the contact's job title matches buyer functions and seniority explicitly supported by the ICP. Do not invent extra requirements or use company fit to decide title fit.
Both prompts must be standalone, use only the CSV fields provided to the qualification stage, and require a short reason citing the evidence. Never rely on outside research or assumptions.

ICP Document:
${icpText.slice(0, 12000)}`;

    return this.chatJson('generateQualificationPrompts', systemPrompt, userPrompt, generatedPromptsSchema);
  }

  private async evaluateInChunks<TLead extends { leadId: string }>(
    operationName: string,
    systemPrompt: string,
    leads: TLead[],
    buildUserPrompt: (chunk: TLead[]) => string,
    chunkSize = env.BATCH_SIZE_LLM,
  ): Promise<FitDecisionResult[]> {
    if (leads.length === 0) return [];
    const allResults: FitDecisionResult[] = [];

    const evaluateChunk = async (chunk: TLead[]): Promise<FitDecisionResult[]> => {
      try {
        const parsed = await this.chatJson(
          operationName,
          systemPrompt,
          buildUserPrompt(chunk),
          fitDecisionBatchSchema,
          {
            leadCount: chunk.length,
            validate: (value) => assertExactLeadCoverage(value.results, chunk.map((lead) => lead.leadId)),
          },
        );
        return parsed.results;
      } catch (err) {
        if (!(err instanceof LlmRequestTooLargeError) || chunk.length < 2) throw err;
        const midpoint = Math.floor(chunk.length / 2);
        logger.warn(
          { operationName, previousBatchSize: chunk.length, nextBatchSize: midpoint },
          'Splitting LLM request after all providers rejected its size',
        );
        return [
          ...await evaluateChunk(chunk.slice(0, midpoint)),
          ...await evaluateChunk(chunk.slice(midpoint)),
        ];
      }
    };

    const chunks: TLead[][] = [];
    const size = Math.max(1, Math.min(chunkSize, this.adaptiveBatchSize));
    for (let i = 0; i < leads.length; i += size) {
      chunks.push(leads.slice(i, i + size));
    }

    const concurrency = Math.max(1, this.adaptiveConcurrency);
    for (let i = 0; i < chunks.length; i += concurrency) {
      const batch = chunks.slice(i, i + concurrency);
      const batchResults = await Promise.all(batch.map((c) => evaluateChunk(c)));
      for (const res of batchResults) {
        allResults.push(...res);
      }
    }

    return allResults;
  }

  async evaluateCompanyFitBatch(params: {
    icpText: string;
    companyFitPrompt: string;
    leads: CompanyFitLeadInput[];
  }): Promise<FitDecisionResult[]> {
    if (params.leads.length === 0) return [];

    const companyGroups = new Map<string, {
      sample: CompanyFitLeadInput;
      leadIds: string[];
    }>();

    for (const lead of params.leads) {
      const normalizedCompanyFields = [
        lead.companyName,
        lead.companyDescription,
        lead.industry,
        lead.employeeCount,
        lead.location,
      ].map((value) => (value ?? '').trim().toLowerCase());
      const hasCompanyIdentity = Boolean(normalizedCompanyFields[0] || normalizedCompanyFields[1]);
      // If both name and description are absent, do not treat every blank record
      // as the same company. Otherwise thousands of unrelated unknown companies
      // would be collapsed into one LLM example and inherit one decision.
      const key = hasCompanyIdentity
        ? JSON.stringify(normalizedCompanyFields)
        : `lead:${lead.leadId}`;
      const existing = companyGroups.get(key);
      if (existing) {
        existing.leadIds.push(lead.leadId);
      } else {
        companyGroups.set(key, {
          sample: lead,
          leadIds: [lead.leadId],
        });
      }
    }

    const uniqueItems = Array.from(companyGroups.values());
    const syntheticLeads = uniqueItems.map((item, idx) => {
      const leadId = item.leadIds.length === 1 ? item.leadIds[0]! : `uniq_${idx}`;
      return {
        leadId,
        ...(item.sample.companyName ? { companyName: item.sample.companyName } : {}),
        ...(item.sample.companyDescription ? { companyDescription: item.sample.companyDescription.slice(0, 200) } : {}),
        ...(item.sample.industry ? { industry: item.sample.industry } : {}),
        ...(item.sample.employeeCount ? { employeeCount: item.sample.employeeCount } : {}),
        ...(item.sample.location ? { location: item.sample.location } : {}),
      };
    });

    const systemPrompt = `You are a B2B lead qualification engine. Evaluate ONLY whether each company matches the ICP and company-fit criteria using the company fields provided (companyName, companyDescription, industry, employeeCount, location).
Follow the saved company-fit prompt exactly; do not invent extra requirements or use outside knowledge. Missing company fields are unknown, not evidence of a mismatch. Mark no_fit only when supplied evidence clearly conflicts with an explicit must-have in the saved prompt. Do NOT reject a company for missing contact or job-title information — job titles are evaluated separately in the next stage.
Return strict JSON: { "results": [{ "leadId": string, "decision": "fit" | "no_fit", "reason": string }] }. Keep reason under 8 words.
Every leadId in the input MUST appear exactly once in results.`;

    const uniqueDecisions = await this.evaluateInChunks(
      'evaluateCompanyFitBatch',
      systemPrompt,
      syntheticLeads,
      (chunk) =>
        JSON.stringify({
          icpSummary: params.icpText.slice(0, 500),
          companyFitPrompt: params.companyFitPrompt,
          leads: chunk,
        }),
      env.BATCH_SIZE_LLM,
    );

    const decisionMap = new Map(uniqueDecisions.map((d) => [d.leadId, d]));
    const results: FitDecisionResult[] = [];

    for (let idx = 0; idx < uniqueItems.length; idx++) {
      const item = uniqueItems[idx]!;
      const uniqId = item.leadIds.length === 1 ? item.leadIds[0]! : `uniq_${idx}`;
      const dec = decisionMap.get(uniqId) ?? {
        leadId: uniqId,
        decision: 'no_fit' as const,
        reason: 'No decision returned for company fit',
      };

      for (const origLeadId of item.leadIds) {
        results.push({
          leadId: origLeadId,
          decision: dec.decision,
          reason: dec.reason,
        });
      }
    }

    assertExactLeadCoverage(results, params.leads.map((l) => l.leadId));
    return results;
  }

  async evaluateTitleFitBatch(params: {
    icpText: string;
    titleFitPrompt: string;
    leads: TitleFitLeadInput[];
  }): Promise<FitDecisionResult[]> {
    if (params.leads.length === 0) return [];

    const titleGroups = new Map<string, {
      sample: TitleFitLeadInput;
      leadIds: string[];
    }>();

    for (const lead of params.leads) {
      const key = `${(lead.jobTitle || '').toLowerCase().trim()}::${(lead.industry || '').toLowerCase().trim()}`;
      const existing = titleGroups.get(key);
      if (existing) {
        existing.leadIds.push(lead.leadId);
      } else {
        titleGroups.set(key, {
          sample: lead,
          leadIds: [lead.leadId],
        });
      }
    }

    const uniqueItems = Array.from(titleGroups.values());
    const syntheticLeads = uniqueItems.map((item, idx) => {
      const leadId = item.leadIds.length === 1 ? item.leadIds[0]! : `uniq_${idx}`;
      return {
        leadId,
        ...(item.sample.jobTitle ? { jobTitle: item.sample.jobTitle } : {}),
        ...(item.sample.companyName ? { companyName: item.sample.companyName } : {}),
        ...(item.sample.industry ? { industry: item.sample.industry } : {}),
      };
    });

    const systemPrompt = `You are a B2B lead qualification engine. Evaluate each contact's job title against the ICP and title-fit prompt. Follow the saved title-fit prompt exactly and do not invent extra requirements or use outside knowledge. Judge title fit only from the supplied job title and ICP-relevant buyer function/seniority.
Return strict JSON: { "results": [{ "leadId": string, "decision": "fit" | "no_fit", "reason": string }] }. Keep reason under 8 words.
Every leadId in the input MUST appear exactly once in results.`;

    const uniqueDecisions = await this.evaluateInChunks(
      'evaluateTitleFitBatch',
      systemPrompt,
      syntheticLeads,
      (chunk) =>
        JSON.stringify({
          icpSummary: params.icpText.slice(0, 400),
          titleFitPrompt: params.titleFitPrompt,
          leads: chunk,
        }),
      env.BATCH_SIZE_LLM,
    );

    const decisionMap = new Map(uniqueDecisions.map((d) => [d.leadId, d]));
    const results: FitDecisionResult[] = [];

    for (let idx = 0; idx < uniqueItems.length; idx++) {
      const item = uniqueItems[idx]!;
      const uniqId = item.leadIds.length === 1 ? item.leadIds[0]! : `uniq_${idx}`;
      const dec = decisionMap.get(uniqId) ?? {
        leadId: uniqId,
        decision: 'no_fit' as const,
        reason: 'No decision returned for title fit',
      };

      for (const origLeadId of item.leadIds) {
        results.push({
          leadId: origLeadId,
          decision: dec.decision,
          reason: dec.reason,
        });
      }
    }

    assertExactLeadCoverage(results, params.leads.map((l) => l.leadId));
    return results;
  }
}

class MockLlmService implements LlmService {
  async generateQualificationPrompts(icpText: string): Promise<GeneratedPromptsResult> {
    const excerpt = icpText.trim().slice(0, 220).replace(/\s+/g, ' ');
    return {
      companyFitPrompt: `Evaluate whether the company is a strong B2B fit for our ICP (${excerpt || 'B2B SaaS / Technology'}). Mark as "fit" if the company operates in B2B software, SaaS, fintech, cloud, healthcare tech, or enterprise services with 10+ employees and clear commercial intent. Mark as "no_fit" for government agencies, schools, non-profits, solo freelancers, or unrelated consumer brick-and-mortar shops.`,
      titleFitPrompt: `Evaluate whether the lead's job title represents a relevant decision-maker or champion. Mark as "fit" for VP, Head of, Director, Chief/C-level (CEO, CRO, CMO, CTO, COO), Founder, or Senior Manager in Sales, Revenue Operations, Marketing, Growth, Engineering, IT, or Product. Mark as "no_fit" for interns, students, assistants, unrelated facility/support roles, or junior individual contributors.`,
    };
  }

  async evaluateCompanyFitBatch(params: {
    icpText: string;
    companyFitPrompt: string;
    leads: CompanyFitLeadInput[];
  }): Promise<FitDecisionResult[]> {
    const noFitKeywords = ['university', 'school', 'government', 'municipality', 'bakery', 'salon', 'clinic'];
    return params.leads.map((lead) => {
      const text = `${lead.companyName} ${lead.industry} ${lead.companyDescription}`.toLowerCase();
      const matchedNoFit = noFitKeywords.find((kw) => text.includes(kw));
      if (matchedNoFit) {
        return {
          leadId: lead.leadId,
          decision: 'no_fit',
          reason: `Outside B2B ICP (${matchedNoFit})`,
        };
      }
      return {
        leadId: lead.leadId,
        decision: 'fit',
        reason: `Company "${lead.companyName || 'Unknown'}" matches ICP`,
      };
    });
  }

  async evaluateTitleFitBatch(params: {
    icpText: string;
    titleFitPrompt: string;
    leads: TitleFitLeadInput[];
  }): Promise<FitDecisionResult[]> {
    const fitKeywords = [
      'vp',
      'vice president',
      'director',
      'head',
      'chief',
      'ceo',
      'cro',
      'cmo',
      'cto',
      'coo',
      'founder',
      'revops',
      'revenue',
      'sales',
      'growth',
      'marketing',
      'manager',
    ];
    const noFitKeywords = ['intern', 'student', 'assistant', 'receptionist', 'janitor', 'volunteer'];

    return params.leads.map((lead) => {
      const title = lead.jobTitle.toLowerCase();
      if (!title.trim()) {
        return {
          leadId: lead.leadId,
          decision: 'no_fit',
          reason: 'Missing job title',
        };
      }
      const rejected = noFitKeywords.find((kw) => title.includes(kw));
      if (rejected) {
        return {
          leadId: lead.leadId,
          decision: 'no_fit',
          reason: `Non-decision maker (${rejected})`,
        };
      }
      const matched = fitKeywords.find((kw) => title.includes(kw));
      if (matched) {
        return {
          leadId: lead.leadId,
          decision: 'fit',
          reason: `Matches buyer persona (${matched})`,
        };
      }
      return {
        leadId: lead.leadId,
        decision: 'no_fit',
        reason: 'Does not match target seniority',
      };
    });
  }
}

export function createLlmService(): LlmService {
  if (env.LLM_PROVIDER === 'multi') {
    const providers = getProviderConfigs();
    if (providers.length === 0) {
      throw new LlmNonRetryableError(
        'LLM_PROVIDER=multi requires at least one configured provider API key and a valid provider order',
      );
    }
    logger.info(
      { providers: providers.map(({ id, model }) => ({ id, model })) },
      'Using sequential LLM provider failover',
    );
    return new OpenAiCompatibleLlmService(providers);
  }

  if (env.LLM_PROVIDER === 'openai' && env.LLM_API_KEY) {
    logger.info({ model: env.LLM_MODEL }, 'Using OpenAI-compatible LLM service');
    return new OpenAiCompatibleLlmService(getProviderConfigs());
  }
  logger.info('Using MockLlmService (set LLM_PROVIDER=openai and LLM_API_KEY for live LLM)');
  return new MockLlmService();
}

export const llmService: LlmService = createLlmService();

export async function getLlmSettingsOverview() {
  const slots = getAllProviderSlots();
  const telemetry = await getAllProviderTelemetry();
  const now = Date.now();

  const providers = slots.map((slot) => {
    const t = telemetry[slot.id];
    const cooldownUntil = t?.cooldownUntil ?? 0;
    const remainingSeconds = cooldownUntil > now ? Math.ceil((cooldownUntil - now) / 1000) : 0;

    let status: 'healthy' | 'cooldown' | 'exhausted' | 'disabled' | 'idle' | 'unconfigured';
    if (!slot.configured) {
      status = 'unconfigured';
    } else if (!t) {
      status = 'idle';
    } else if ((t.status === 'exhausted' || t.status === 'cooldown') && remainingSeconds <= 0) {
      status = 'idle';
    } else {
      status = t.status;
    }

    let endpointHost = '';
    try {
      endpointHost = slot.baseUrl ? new URL(slot.baseUrl).host : '';
    } catch {
      endpointHost = slot.baseUrl;
    }

    return {
      id: slot.id,
      configured: slot.configured,
      model: slot.model,
      endpointHost,
      rpm: slot.rpm,
      tpm: slot.tpm,
      maxConcurrency: slot.maxConcurrency,
      contextTokens: slot.contextTokens,
      status,
      cooldownUntil,
      cooldownRemainingSeconds: remainingSeconds,
      lastError: remainingSeconds > 0 || status === 'disabled' ? (t?.lastError ?? null) : null,
      lastStatusCode: t?.lastStatusCode ?? null,
      lastSuccessAt: t?.lastSuccessAt ?? null,
      lastLatencyMs: t?.lastLatencyMs ?? null,
      successCount: t?.successCount ?? 0,
      errorCount: t?.errorCount ?? 0,
    };
  });

  return {
    providerMode: env.LLM_PROVIDER,
    failoverOrder: providers.filter((p) => p.configured).map((p) => p.id),
    workerSettings: {
      workerConcurrencyLlm: env.WORKER_CONCURRENCY_LLM,
      batchSizeLlm: env.BATCH_SIZE_LLM,
      llmPageSize: env.LLM_PAGE_SIZE,
      llmChunkConcurrency: env.LLM_CHUNK_CONCURRENCY,
      llmTimeoutMs: env.LLM_TIMEOUT_MS,
      llmProviderCooldownMs: env.LLM_PROVIDER_COOLDOWN_MS,
      batchSizeImport: env.BATCH_SIZE_IMPORT,
      batchSizePostProcess: env.BATCH_SIZE_POST_PROCESS,
    },
    providers,
  };
}

export async function testConfiguredProvider(providerId: string): Promise<{
  providerId: string;
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  error: string | null;
}> {
  const configs = getProviderConfigs();
  const provider = configs.find((p) => p.id === providerId);
  if (!provider) {
    return {
      providerId,
      ok: false,
      statusCode: null,
      latencyMs: 0,
      error: 'Provider is not configured (missing API key or base URL)',
    };
  }

  const startTime = Date.now();
  try {
    const response = await fetch(`${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${provider.apiKey}`,
      },
      body: JSON.stringify({
        model: provider.model,
        temperature: 0,
        max_tokens: 8,
        messages: [{ role: 'user', content: 'Reply with OK' }],
      }),
      signal: AbortSignal.timeout(Math.min(env.LLM_TIMEOUT_MS, 15000)),
    });

    const latencyMs = Date.now() - startTime;
    if (response.ok) {
      await recordProviderSuccess(provider.id, latencyMs);
      return {
        providerId: provider.id,
        ok: true,
        statusCode: response.status,
        latencyMs,
        error: null,
      };
    }

    const errorText = await response.text().catch(() => '');
    const delayMs = parseRetryAfterMs(response.headers, errorText);
    const isExhausted = response.status === 429 || isRateLimitMessage(errorText);
    const status = response.status >= 400 && response.status < 500 && !isExhausted && response.status !== 408
      ? 'disabled'
      : isExhausted
        ? 'exhausted'
        : 'cooldown';

    await recordProviderFailure({
      providerId: provider.id,
      status,
      cooldownUntil: status === 'disabled' ? 0 : Date.now() + delayMs,
      error: `HTTP ${response.status}: ${errorText.slice(0, 180)}`,
      statusCode: response.status,
    });

    return {
      providerId: provider.id,
      ok: false,
      statusCode: response.status,
      latencyMs,
      error: `HTTP ${response.status}: ${errorText.slice(0, 180)}`,
    };
  } catch (err) {
    const latencyMs = Date.now() - startTime;
    const message = err instanceof Error ? err.message : 'Network or timeout error';
    await recordProviderFailure({
      providerId: provider.id,
      status: 'cooldown',
      cooldownUntil: Date.now() + env.LLM_PROVIDER_COOLDOWN_MS,
      error: message,
    });
    return {
      providerId: provider.id,
      ok: false,
      statusCode: null,
      latencyMs,
      error: message,
    };
  }
}

export { clearProviderTelemetry };
function extractJson(raw: string): string {
  let s = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1]?.trim() ?? s;
  const first = s.search(/[\[{]/);
  const last = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
  if (first !== -1 && last > first) s = s.slice(first, last + 1);
  return s;
}
