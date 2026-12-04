import { env } from '../lib/env.js';
import { logger } from '../lib/logger.js';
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

class LlmNonRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmNonRetryableError';
  }
}

class LlmRequestTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmRequestTooLargeError';
  }
}

type ProviderId = 'groq' | 'gemini' | 'nvidia' | 'cloudflare' | 'openai-compatible';

type LlmProviderConfig = {
  id: ProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
};

const defaultProviderOrder: ProviderId[] = ['groq', 'gemini', 'nvidia', 'cloudflare'];

function getProviderConfigs(): LlmProviderConfig[] {
  if (env.LLM_PROVIDER === 'openai') {
    return env.LLM_API_KEY
      ? [{
          id: 'openai-compatible',
          apiKey: env.LLM_API_KEY,
          baseUrl: env.LLM_BASE_URL,
          model: env.LLM_MODEL,
        }]
      : [];
  }

  const legacyGroq = env.LLM_BASE_URL.toLowerCase().includes('groq.com');
  const configurations: Record<Exclude<ProviderId, 'openai-compatible'>, Omit<LlmProviderConfig, 'id'>> = {
    groq: {
      apiKey: env.LLM_GROQ_API_KEY || (legacyGroq ? env.LLM_API_KEY : ''),
      baseUrl: env.LLM_GROQ_BASE_URL || (legacyGroq ? env.LLM_BASE_URL : 'https://api.groq.com/openai/v1'),
      model: env.LLM_GROQ_MODEL || (legacyGroq ? env.LLM_MODEL : 'openai/gpt-oss-120b'),
    },
    gemini: {
      apiKey: env.LLM_GEMINI_API_KEY,
      baseUrl: env.LLM_GEMINI_BASE_URL,
      model: env.LLM_GEMINI_MODEL,
    },
    nvidia: {
      apiKey: env.LLM_NVIDIA_API_KEY,
      baseUrl: env.LLM_NVIDIA_BASE_URL,
      model: env.LLM_NVIDIA_MODEL,
    },
    cloudflare: {
      apiKey: env.LLM_CLOUDFLARE_API_KEY,
      baseUrl: env.LLM_CLOUDFLARE_BASE_URL,
      model: env.LLM_CLOUDFLARE_MODEL,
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

function parseRetryAfterMs(headers: Headers, responseBody = ''): number {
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

class OpenAiCompatibleLlmService implements LlmService {
  private readonly cooldownUntil = new Map<string, number>();
  private readonly disabledProviders = new Map<string, string>();
  private readonly maxLeadBatchByProvider = new Map<string, number>();
  private nextProviderIndex = 0;

  constructor(private readonly providers: LlmProviderConfig[]) {}

  private async chatJson<T>(
    operationName: string,
    systemPrompt: string,
    userPrompt: string,
    schema: { parse: (data: unknown) => T },
    options: { leadCount?: number; validate?: (value: T) => void } = {},
  ): Promise<T> {
    const leadCount = options.leadCount ?? 0;
    while (true) {
      const enabledProviders = this.providers.filter((provider) => !this.disabledProviders.has(provider.id));
      if (enabledProviders.length === 0) {
        const reasons = [...this.disabledProviders.entries()]
          .map(([provider, reason]) => `${provider}: ${reason}`)
          .join('; ');
        throw new LlmNonRetryableError(`No configured LLM provider is usable. ${reasons}`);
      }

      const sizeEligibleProviders = enabledProviders.filter(
        (provider) => leadCount <= (this.maxLeadBatchByProvider.get(provider.id) ?? Number.POSITIVE_INFINITY),
      );
      if (sizeEligibleProviders.length === 0) {
        throw new LlmRequestTooLargeError(
          `No configured LLM provider accepts a batch of ${leadCount} leads; the batch must be split smaller`,
        );
      }

      const now = Date.now();
      const availableProviders = sizeEligibleProviders.filter(
        (provider) => (this.cooldownUntil.get(provider.id) ?? 0) <= now,
      );
      if (availableProviders.length === 0) {
        const nextAvailableAt = Math.min(
          ...sizeEligibleProviders.map((provider) => this.cooldownUntil.get(provider.id) ?? now),
        );
        const waitMs = Math.max(10, Math.min(nextAvailableAt - now, 60_000));
        logger.warn(
          { operationName, providerCount: sizeEligibleProviders.length, waitMs },
          'All configured LLM providers are rate-limited or temporarily unavailable; keeping the job active',
        );
        await sleep(waitMs);
        continue;
      }

      let tooLargeCount = 0;
      let transientFailureCount = 0;
      const permanentFailures: string[] = [];

      // Start each new request at a different healthy provider. This keeps a
      // multi-provider pool busy instead of using the first provider until it
      // returns a 429, while retaining ordered failover within this request.
      const startIndex = this.nextProviderIndex % availableProviders.length;
      this.nextProviderIndex = (startIndex + 1) % availableProviders.length;
      const orderedProviders = [
        ...availableProviders.slice(startIndex),
        ...availableProviders.slice(0, startIndex),
      ];

      for (const provider of orderedProviders) {
        try {
          const response = await fetch(`${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            signal: AbortSignal.timeout(60_000),
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${provider.apiKey}`,
            },
            body: JSON.stringify({
              model: provider.model,
              temperature: 0.1,
              response_format: { type: 'json_object' },
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
              ],
            }),
          });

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
              this.cooldownUntil.set(provider.id, Date.now() + delayMs);
              transientFailureCount += 1;
              logger.warn({ operationName, provider: provider.id, status: response.status, delayMs }, 'LLM provider limited or temporarily unavailable; trying fallback');
              continue;
            }

            const reason = `HTTP ${response.status}`;
            this.disabledProviders.set(provider.id, reason);
            permanentFailures.push(`${provider.id}: ${reason}`);
            logger.error({ operationName, provider: provider.id, status: response.status }, 'LLM provider rejected its configuration or request');
            continue;
          }

          let content: string | undefined;
          try {
            const payload = (await response.json()) as {
              choices?: Array<{ message?: { content?: string } }>;
            };
            content = payload.choices?.[0]?.message?.content;
            if (!content) throw new Error('LLM response had no message content');
          } catch {
            this.cooldownUntil.set(provider.id, Date.now() + (env.NODE_ENV === 'test' ? 10 : 5000));
            permanentFailures.push(`${provider.id}: invalid response envelope`);
            logger.warn({ operationName, provider: provider.id }, 'LLM provider returned an invalid response envelope; trying fallback');
            continue;
          }

          let parsed: T;
          try {
            parsed = schema.parse(JSON.parse(content)) as T;
            options.validate?.(parsed);
          } catch (err) {
            this.cooldownUntil.set(provider.id, Date.now() + (env.NODE_ENV === 'test' ? 10 : 5000));
            const detail = err instanceof Error && err.message.includes('exactly one valid decision')
              ? ` (${err.message})`
              : '';
            permanentFailures.push(`${provider.id}: invalid structured output${detail}`);
            logger.warn({ operationName, provider: provider.id }, 'LLM provider returned invalid structured output; trying fallback');
            continue;
          }

          logger.debug({ operationName, provider: provider.id, model: provider.model }, 'LLM request completed');
          return parsed;
        } catch (err) {
          if (err instanceof LlmNonRetryableError || err instanceof LlmRequestTooLargeError) {
            throw err;
          }
          const reason = err instanceof Error ? err.message : 'unknown provider error';
          const delayMs = env.NODE_ENV === 'test' ? 10 : 5000;
          this.cooldownUntil.set(provider.id, Date.now() + delayMs);
          transientFailureCount += 1;
          logger.warn({ operationName, provider: provider.id, error: reason, delayMs }, 'LLM provider request failed; trying fallback');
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
    const userPrompt = `Based on the following Ideal Customer Profile (ICP), write two detailed evaluation prompts:
1. "companyFitPrompt": Criteria to evaluate ONLY whether a target company matches the ICP (industry, size, business model, geography, pain points). Do NOT mention job titles, roles, or decision-makers in companyFitPrompt because titles are evaluated in a separate stage.
2. "titleFitPrompt": Criteria to evaluate whether a contact's job title is a relevant buyer, champion, or decision-maker for this ICP.

ICP Document:
${icpText.slice(0, 12000)}`;

    return this.chatJson('generateQualificationPrompts', systemPrompt, userPrompt, generatedPromptsSchema);
  }

  private async evaluateInChunks<TLead extends { leadId: string }>(
    operationName: string,
    systemPrompt: string,
    leads: TLead[],
    buildUserPrompt: (chunk: TLead[]) => string,
    chunkSize = 12,
  ): Promise<FitDecisionResult[]> {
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

    for (let i = 0; i < leads.length; i += chunkSize) {
      const chunk = leads.slice(i, i + chunkSize);
      allResults.push(...await evaluateChunk(chunk));
    }
    return allResults;
  }

  async evaluateCompanyFitBatch(params: {
    icpText: string;
    companyFitPrompt: string;
    leads: CompanyFitLeadInput[];
  }): Promise<FitDecisionResult[]> {
    const systemPrompt = `You are a B2B lead qualification engine. Evaluate ONLY whether each company matches the ICP and company-fit criteria using the company fields provided (companyName, companyDescription, industry, employeeCount, location).
Do NOT reject a company for missing contact or job-title information — job titles are evaluated separately in the next stage.
Return strict JSON: { "results": [{ "leadId": string, "decision": "fit" | "no_fit", "reason": string }] }.
Every leadId in the input MUST appear exactly once in results.`;

    const compactLeads = params.leads.map((lead) => ({
      leadId: lead.leadId,
      ...(lead.companyName ? { companyName: lead.companyName } : {}),
      ...(lead.companyDescription ? { companyDescription: lead.companyDescription.slice(0, 200) } : {}),
      ...(lead.industry ? { industry: lead.industry } : {}),
      ...(lead.employeeCount ? { employeeCount: lead.employeeCount } : {}),
      ...(lead.location ? { location: lead.location } : {}),
    }));

    return this.evaluateInChunks(
      'evaluateCompanyFitBatch',
      systemPrompt,
      compactLeads,
      (chunk) =>
        JSON.stringify({
          icpSummary: params.icpText.slice(0, 500),
          companyFitPrompt: params.companyFitPrompt,
          leads: chunk,
        }),
      env.BATCH_SIZE_LLM,
    );
  }

  async evaluateTitleFitBatch(params: {
    icpText: string;
    titleFitPrompt: string;
    leads: TitleFitLeadInput[];
  }): Promise<FitDecisionResult[]> {
    const systemPrompt = `You are a B2B lead qualification engine. Evaluate each contact's job title against the ICP and title-fit prompt.
Return strict JSON: { "results": [{ "leadId": string, "decision": "fit" | "no_fit", "reason": string }] }.
Every leadId in the input MUST appear exactly once in results.`;

    const compactLeads = params.leads.map((lead) => ({
      leadId: lead.leadId,
      ...(lead.jobTitle ? { jobTitle: lead.jobTitle } : {}),
      ...(lead.companyName ? { companyName: lead.companyName } : {}),
      ...(lead.industry ? { industry: lead.industry } : {}),
    }));

    return this.evaluateInChunks(
      'evaluateTitleFitBatch',
      systemPrompt,
      compactLeads,
      (chunk) =>
        JSON.stringify({
          icpSummary: params.icpText.slice(0, 400),
          titleFitPrompt: params.titleFitPrompt,
          leads: chunk,
        }),
      env.BATCH_SIZE_LLM,
    );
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
          reason: `Company appears to be outside commercial B2B ICP (${matchedNoFit})`,
        };
      }
      return {
        leadId: lead.leadId,
        decision: 'fit',
        reason: `Company "${lead.companyName || 'Unknown'}" aligns with target B2B ICP profile`,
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
          reason: `Title "${lead.jobTitle}" indicates non-decision-maker role (${rejected})`,
        };
      }
      const matched = fitKeywords.find((kw) => title.includes(kw));
      if (matched) {
        return {
          leadId: lead.leadId,
          decision: 'fit',
          reason: `Title "${lead.jobTitle}" matches buyer/champion persona (${matched})`,
        };
      }
      return {
        leadId: lead.leadId,
        decision: 'no_fit',
        reason: `Title "${lead.jobTitle}" does not match target decision-maker seniority or function`,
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
