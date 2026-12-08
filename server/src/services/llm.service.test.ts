import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../lib/env.js';
import { createLlmService } from './llm.service.js';

describe('OpenAiCompatibleLlmService retry and validation', () => {
  const originalFetch = globalThis.fetch;
  const originalProvider = env.LLM_PROVIDER;
  const originalKey = env.LLM_API_KEY;
  const originalLlmBatchSize = env.BATCH_SIZE_LLM;
  const originalLlmRateLimitMax = env.LLM_RATE_LIMIT_MAX;
  const originalProviderSettings = {
    order: env.LLM_PROVIDER_ORDER,
    groqKey: env.LLM_GROQ_API_KEY,
    groqBaseUrl: env.LLM_GROQ_BASE_URL,
    groqModel: env.LLM_GROQ_MODEL,
    geminiKey: env.LLM_GEMINI_API_KEY,
    geminiBaseUrl: env.LLM_GEMINI_BASE_URL,
    geminiModel: env.LLM_GEMINI_MODEL,
    nvidiaKey: env.LLM_NVIDIA_API_KEY,
    nvidiaBaseUrl: env.LLM_NVIDIA_BASE_URL,
    nvidiaModel: env.LLM_NVIDIA_MODEL,
  };

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    env.LLM_PROVIDER = originalProvider;
    env.LLM_API_KEY = originalKey;
    env.BATCH_SIZE_LLM = originalLlmBatchSize;
    env.LLM_RATE_LIMIT_MAX = originalLlmRateLimitMax;
    env.LLM_PROVIDER_ORDER = originalProviderSettings.order;
    env.LLM_GROQ_API_KEY = originalProviderSettings.groqKey;
    env.LLM_GROQ_BASE_URL = originalProviderSettings.groqBaseUrl;
    env.LLM_GROQ_MODEL = originalProviderSettings.groqModel;
    env.LLM_GEMINI_API_KEY = originalProviderSettings.geminiKey;
    env.LLM_GEMINI_BASE_URL = originalProviderSettings.geminiBaseUrl;
    env.LLM_GEMINI_MODEL = originalProviderSettings.geminiModel;
    env.LLM_NVIDIA_API_KEY = originalProviderSettings.nvidiaKey;
    env.LLM_NVIDIA_BASE_URL = originalProviderSettings.nvidiaBaseUrl;
    env.LLM_NVIDIA_MODEL = originalProviderSettings.nvidiaModel;
    vi.restoreAllMocks();
  });

  it('retries transient 503 responses and validates structured JSON output', async () => {
    env.LLM_PROVIDER = 'openai';
    env.LLM_API_KEY = 'test-key-not-real';

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    companyFitPrompt: 'Evaluate B2B SaaS companies with 20+ employees and commercial intent.',
                    titleFitPrompt: 'Evaluate VP, Director, or C-level decision-makers in Sales or RevOps.',
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const service = createLlmService();
    const prompts = await service.generateQualificationPrompts('Target B2B SaaS mid-market companies.');
    const requestBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as {
      messages: Array<{ role: string; content: string }>;
    };

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(prompts.companyFitPrompt).toContain('B2B SaaS');
    expect(prompts.titleFitPrompt).toContain('decision-makers');
    expect(requestBody.messages[1]?.content).toContain('Missing company fields are unknown');
    expect(requestBody.messages[1]?.content).toContain('Do not add industries');
  });

  it('honors a retry delay included in a provider quota error body', async () => {
    env.LLM_PROVIDER = 'openai';
    env.LLM_API_KEY = 'test-key-not-real';
    vi.useFakeTimers();

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('Rate limit reached. Please try again in 2s.', { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    companyFitPrompt: 'Qualify target companies.',
                    titleFitPrompt: 'Qualify decision-makers.',
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const service = createLlmService();
    const resultPromise = service.generateQualificationPrompts('B2B SaaS');
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    const prompts = await resultPromise;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(prompts.companyFitPrompt).toBe('Qualify target companies.');
  });

  it('waits for the configured request window instead of polling when its quota is exhausted', async () => {
    env.LLM_PROVIDER = 'openai';
    env.LLM_API_KEY = 'test-key-not-real';
    env.LLM_RATE_LIMIT_MAX = 1;
    vi.useFakeTimers();

    const fetchMock = vi.fn().mockImplementation(
      async () => new Response(
        JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                companyFitPrompt: 'Qualify target companies.',
                titleFitPrompt: 'Qualify decision-makers.',
              }),
            },
          }],
        }),
        { status: 200 },
      ),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const service = createLlmService();
    await service.generateQualificationPrompts('B2B SaaS');
    const waitingRequest = service.generateQualificationPrompts('B2B SaaS');
    await vi.advanceTimersByTimeAsync(59_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await waitingRequest;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fails fast on 401 unauthorized without retrying', async () => {
    env.LLM_PROVIDER = 'openai';
    env.LLM_API_KEY = 'invalid-key';

    const fetchMock = vi.fn().mockResolvedValue(new Response('Unauthorized', { status: 401 }));
    globalThis.fetch = fetchMock as typeof fetch;

    const service = createLlmService();
    await expect(service.generateQualificationPrompts('Target B2B SaaS.')).rejects.toThrow(
      /HTTP 401/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects batch responses missing submitted leadIds', async () => {
    env.LLM_PROVIDER = 'openai';
    env.LLM_API_KEY = 'test-key-not-real';

    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    results: [{ leadId: 'lead_1', decision: 'fit', reason: 'Strong SaaS fit' }],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const service = createLlmService();
    await expect(
      service.evaluateCompanyFitBatch({
        icpText: 'B2B SaaS',
        companyFitPrompt: 'Must be B2B SaaS',
        leads: [
          {
            leadId: 'lead_1',
            companyName: 'Acme',
            companyDescription: 'SaaS',
            industry: 'Software',
            employeeCount: '50',
            location: 'US',
          },
          {
            leadId: 'lead_2',
            companyName: 'Globex',
            companyDescription: 'Cloud',
            industry: 'Software',
            employeeCount: '100',
            location: 'US',
          },
        ],
      }),
    ).rejects.toThrow(/exactly one valid decision/i);
  });

  it('uses the configured LLM batch size and deduplicates repeated companies', async () => {
    env.LLM_PROVIDER = 'openai';
    env.LLM_API_KEY = 'test-key-not-real';
    env.BATCH_SIZE_LLM = 2;

    const makeResponse = (leadIds: string[]) =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  results: leadIds.map((leadId) => ({
                    leadId,
                    decision: 'fit',
                    reason: 'Matches target profile',
                  })),
                }),
              },
            },
          ],
        }),
        { status: 200 },
      );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(['uniq_0']));
    globalThis.fetch = fetchMock as typeof fetch;

    const service = createLlmService();
    const results = await service.evaluateCompanyFitBatch({
      icpText: 'B2B SaaS',
      companyFitPrompt: 'Must be B2B SaaS',
      leads: Array.from({ length: 5 }, (_, index) => ({
        leadId: `lead_${index + 1}`,
        companyName: 'Acme',
        companyDescription: 'SaaS',
        industry: 'Software',
        employeeCount: '50',
        location: 'US',
      })),
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(5);
  });

  it('does not deduplicate leads when company name and description are both missing', async () => {
    env.LLM_PROVIDER = 'openai';
    env.LLM_API_KEY = 'test-key-not-real';

    let submittedBody = '';
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      submittedBody = String(init?.body ?? '');
      return new Response(
        JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                results: [
                  { leadId: 'lead_unknown_1', decision: 'no_fit', reason: 'Insufficient company information' },
                  { leadId: 'lead_unknown_2', decision: 'no_fit', reason: 'Insufficient company information' },
                ],
              }),
            },
          }],
        }),
        { status: 200 },
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const service = createLlmService();
    const results = await service.evaluateCompanyFitBatch({
      icpText: 'B2B SaaS',
      companyFitPrompt: 'Assess B2B company fit',
      leads: ['lead_unknown_1', 'lead_unknown_2'].map((leadId) => ({
        leadId,
        companyName: '',
        companyDescription: '',
        industry: '',
        employeeCount: '',
        location: '',
      })),
    });

    expect(results).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(submittedBody).toContain('lead_unknown_1');
    expect(submittedBody).toContain('lead_unknown_2');
  });

  it('falls back to the next provider when one hits a request limit', async () => {
    env.LLM_PROVIDER = 'multi';
    env.LLM_PROVIDER_ORDER = 'groq,gemini';
    env.LLM_GROQ_API_KEY = 'groq-test-key';
    env.LLM_GROQ_BASE_URL = 'https://groq.test/v1';
    env.LLM_GROQ_MODEL = 'test-groq-model';
    env.LLM_GEMINI_API_KEY = 'gemini-test-key';
    env.LLM_GEMINI_BASE_URL = 'https://gemini.test/v1';
    env.LLM_GEMINI_MODEL = 'test-gemini-model';

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('Rate limit exceeded', {
          status: 429,
          headers: { 'retry-after': '60' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    results: [{ leadId: 'lead_1', decision: 'fit', reason: 'Strong SaaS fit' }],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const service = createLlmService();
    const results = await service.evaluateCompanyFitBatch({
      icpText: 'B2B SaaS',
      companyFitPrompt: 'Must be B2B SaaS',
      leads: [{
        leadId: 'lead_1',
        companyName: 'Acme',
        companyDescription: 'SaaS',
        industry: 'Software',
        employeeCount: '50',
        location: 'US',
      }],
    });

    expect(results).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('groq.test');
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('gemini.test');
  });

  it('round-robins successful requests across configured providers', async () => {
    env.LLM_PROVIDER = 'multi';
    env.LLM_PROVIDER_ORDER = 'groq,gemini';
    env.LLM_GROQ_API_KEY = 'groq-test-key';
    env.LLM_GROQ_BASE_URL = 'https://groq.test/v1';
    env.LLM_GROQ_MODEL = 'test-groq-model';
    env.LLM_GEMINI_API_KEY = 'gemini-test-key';
    env.LLM_GEMINI_BASE_URL = 'https://gemini.test/v1';
    env.LLM_GEMINI_MODEL = 'test-gemini-model';

    const response = () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        results: [{ leadId: 'lead_1', decision: 'fit', reason: 'Matches target profile' }],
      }) } }],
    }), { status: 200 });
    const fetchMock = vi.fn().mockResolvedValueOnce(response()).mockResolvedValueOnce(response());
    globalThis.fetch = fetchMock as typeof fetch;

    const service = createLlmService();
    const params = {
      icpText: 'B2B SaaS', companyFitPrompt: 'Must be B2B SaaS',
      leads: [{ leadId: 'lead_1', companyName: 'Acme', companyDescription: 'SaaS', industry: 'Software', employeeCount: '50', location: 'US' }],
    };
    await service.evaluateCompanyFitBatch(params);
    await service.evaluateCompanyFitBatch(params);

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('groq.test');
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('gemini.test');
  });

  it('does not resubmit requests to providers that return asynchronous responses', async () => {
    env.LLM_PROVIDER = 'multi';
    env.LLM_PROVIDER_ORDER = 'nvidia,gemini';
    env.LLM_NVIDIA_API_KEY = 'nvidia-test-key';
    env.LLM_NVIDIA_BASE_URL = 'https://nvidia.test/v1';
    env.LLM_NVIDIA_MODEL = 'test-nvidia-model';
    env.LLM_GEMINI_API_KEY = 'gemini-test-key';
    env.LLM_GEMINI_BASE_URL = 'https://gemini.test/v1';
    env.LLM_GEMINI_MODEL = 'test-gemini-model';

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Accepted', { status: 202 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    results: [{ leadId: 'lead_1', decision: 'fit', reason: 'Strong SaaS fit' }],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const service = createLlmService();
    const results = await service.evaluateCompanyFitBatch({
      icpText: 'B2B SaaS',
      companyFitPrompt: 'Must be B2B SaaS',
      leads: [{
        leadId: 'lead_1',
        companyName: 'Acme',
        companyDescription: 'SaaS',
        industry: 'Software',
        employeeCount: '50',
        location: 'US',
      }],
    });

    expect(results).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('nvidia.test');
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('gemini.test');
  });

  it('splits a batch when every configured provider rejects its size', async () => {
    env.LLM_PROVIDER = 'multi';
    env.LLM_PROVIDER_ORDER = 'groq';
    env.LLM_GROQ_API_KEY = 'groq-test-key';
    env.LLM_GROQ_BASE_URL = 'https://groq.test/v1';
    env.LLM_GROQ_MODEL = 'test-groq-model';
    env.BATCH_SIZE_LLM = 2;

    const makeResponse = (leadId: string) =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  results: [{ leadId, decision: 'fit', reason: 'Matches target profile' }],
                }),
              },
            },
          ],
        }),
        { status: 200 },
      );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Request too large', { status: 413 }))
      .mockResolvedValueOnce(makeResponse('lead_1'))
      .mockResolvedValueOnce(makeResponse('lead_2'));
    globalThis.fetch = fetchMock as typeof fetch;

    const service = createLlmService();
    const results = await service.evaluateCompanyFitBatch({
      icpText: 'B2B SaaS',
      companyFitPrompt: 'Must be B2B SaaS',
      leads: ['lead_1', 'lead_2'].map((leadId) => ({
        leadId,
        companyName: leadId === 'lead_1' ? 'Acme One' : 'Acme Two',
        companyDescription: leadId === 'lead_1' ? 'SaaS One' : 'SaaS Two',
        industry: 'Software',
        employeeCount: '50',
        location: 'US',
      })),
    });

    expect(results).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});