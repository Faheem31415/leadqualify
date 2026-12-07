import type { Campaign, CampaignProgress, ExportRecord, Lead } from '@/types';

const API_ORIGIN = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ?? '';
const API_BASE = `${API_ORIGIN}/api`;

export interface AuthUser {
  id: string;
  email: string;
  name?: string | null;
  role: 'admin' | 'member';
  organizationId: string;
}

const ACCESS_TOKEN_KEY = 'leadqual_access_token';
const REFRESH_TOKEN_KEY = 'leadqual_refresh_token';

export function getAccessToken(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(ACCESS_TOKEN_KEY) ?? window.sessionStorage.getItem(ACCESS_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAccessToken(token: string): void {
  try {
    window.localStorage.setItem(ACCESS_TOKEN_KEY, token);
    window.sessionStorage.removeItem(ACCESS_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getRefreshToken(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(REFRESH_TOKEN_KEY) ?? window.sessionStorage.getItem(REFRESH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setRefreshToken(token: string): void {
  try {
    window.localStorage.setItem(REFRESH_TOKEN_KEY, token);
    window.sessionStorage.removeItem(REFRESH_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export function clearAccessToken(): void {
  try {
    window.localStorage.removeItem(ACCESS_TOKEN_KEY);
    window.localStorage.removeItem(REFRESH_TOKEN_KEY);
    window.sessionStorage.removeItem(ACCESS_TOKEN_KEY);
    window.sessionStorage.removeItem(REFRESH_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

let refreshInFlight: Promise<boolean> | null = null;

async function refreshAccessToken(): Promise<boolean> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    const refreshToken = getRefreshToken();
    if (!refreshToken) return false;

    try {
      const refreshResponse = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!refreshResponse.ok) {
        return false;
      }
      const payload = (await refreshResponse.json()) as {
        data: { token: string; refreshToken: string };
      };
      setAccessToken(payload.data.token);
      setRefreshToken(payload.data.refreshToken);
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const doRequest = async (): Promise<{ response: Response; usedToken: string | null }> => {
    const token = getAccessToken();
    const response = await fetch(`${API_BASE}${url}`, {
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers ?? {}),
      },
      ...init,
    });
    return { response, usedToken: token };
  };

  let { response: res, usedToken } = await doRequest();

  if (res.status === 401 && url !== '/auth/refresh' && url !== '/auth/login' && url !== '/auth/register') {
    const currentToken = getAccessToken();
    if (currentToken && currentToken !== usedToken) {
      ({ response: res, usedToken } = await doRequest());
    } else if (await refreshAccessToken()) {
      ({ response: res, usedToken } = await doRequest());
    }
  }

  if (res.status === 401 && typeof window !== 'undefined') {
    const currentToken = getAccessToken();
    if (currentToken === usedToken) {
      window.dispatchEvent(new CustomEvent('leadqual:unauthorized'));
    }
  }

  if (!res.ok) {
    const errPayload = await res.json().catch(() => null);
    const msg = errPayload?.error?.message ?? `Request failed (${res.status})`;
    throw new Error(msg);
  }

  return res.json() as Promise<T>;
}

export const authApi = {
  register: async (payload: { email: string; password: string; name?: string }) =>
    requestJson<{ data: { token: string; refreshToken?: string; user: AuthUser } }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: async (payload: { email: string; password: string }) =>
    requestJson<{ data: { token: string; refreshToken?: string; user: AuthUser } }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  me: async () =>
    requestJson<{ data: { user: AuthUser | null; authRequired: boolean } }>('/auth/me'),

  refresh: async (refreshToken: string) =>
    requestJson<{ data: { token: string; refreshToken: string; expiresInSeconds: number } }>('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }),

  logout: async (refreshToken?: string) =>
    requestJson<{ data: { loggedOut: boolean } }>('/auth/logout', {
      method: 'POST',
      body: JSON.stringify(refreshToken ? { refreshToken } : {}),
    }),

  requestPasswordReset: async (email: string) =>
    requestJson<{ data: { message: string } }>('/auth/password-reset/request', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: async (token: string, password: string) =>
    requestJson<{ data: { passwordReset: boolean } }>('/auth/password-reset', {
      method: 'POST',
      body: JSON.stringify({ token, password }),
    }),
};

export const campaignApi = {
  list: async (params: { cursor?: string; limit?: number; search?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params.cursor) qs.set('cursor', params.cursor);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.search) qs.set('search', params.search);
    if (params.status && params.status !== 'ALL') qs.set('status', params.status);
    return requestJson<{ data: Campaign[]; meta: { nextCursor: string | null } }>(
      `/campaigns?${qs.toString()}`,
    );
  },

  create: async (name: string) => {
    return requestJson<{ data: Campaign }>('/campaigns', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
  },

  getById: async (campaignId: string) => {
    return requestJson<{ data: Campaign }>(`/campaigns/${campaignId}`);
  },

  presignUpload: async (
    campaignId: string,
    payload: { fileType: 'csv' | 'icp_pdf'; fileName: string; contentType: string; fileSizeBytes: number },
  ) => {
    return requestJson<{
      data: { uploadUrl: string; fileKey: string; expiresInSeconds: number };
    }>(`/campaigns/${campaignId}/uploads/presign`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  uploadFileToPresignedUrl: (
    uploadUrl: string,
    file: File,
    onProgress: (percent: number) => void,
  ): Promise<void> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl);
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(100);
          resolve();
        } else {
          reject(new Error(`Storage upload failed (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error('Network error during file upload'));
      xhr.send(file);
    });
  },

  startImport: async (campaignId: string, payload: { csvFileKey: string; icpFileKey: string }) => {
    return requestJson<{ data: Campaign }>(`/campaigns/${campaignId}/import`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getProgress: async (campaignId: string) => {
    return requestJson<{ data: CampaignProgress }>(`/campaigns/${campaignId}/progress`);
  },

  savePrompts: async (
    campaignId: string,
    payload: { companyFitPrompt: string; titleFitPrompt: string },
  ) => {
    return requestJson<{ data: Campaign }>(`/campaigns/${campaignId}/prompts`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  start: async (campaignId: string) => {
    return requestJson<{ data: Campaign }>(`/campaigns/${campaignId}/start`, {
      method: 'POST',
    });
  },

  pause: async (campaignId: string) => {
    return requestJson<{ data: Campaign }>(`/campaigns/${campaignId}/pause`, {
      method: 'POST',
    });
  },

  resume: async (campaignId: string) => {
    return requestJson<{ data: Campaign }>(`/campaigns/${campaignId}/resume`, {
      method: 'POST',
    });
  },

  retry: async (campaignId: string) => {
    return requestJson<{ data: Campaign }>(`/campaigns/${campaignId}/retry`, {
      method: 'POST',
    });
  },

  cancel: async (campaignId: string) => {
    return requestJson<{ data: Campaign }>(`/campaigns/${campaignId}/cancel`, {
      method: 'POST',
    });
  },

  delete: async (campaignId: string) => {
    return requestJson<{ data: { id: string; deleted: boolean } }>(`/campaigns/${campaignId}`, {
      method: 'DELETE',
    });
  },

  listLeads: async (
    campaignId: string,
    params: {
      cursor?: string;
      limit?: number;
      search?: string;
      status?: string;
      sort?: string;
      includeTotal?: boolean;
    },
  ) => {
    const qs = new URLSearchParams();
    if (params.cursor) qs.set('cursor', params.cursor);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.search) qs.set('search', params.search);
    if (params.status) qs.set('status', params.status);
    if (params.sort) qs.set('sort', params.sort);
    if (params.includeTotal === false) qs.set('includeTotal', 'false');
    return requestJson<{
      data: Lead[];
      meta: { nextCursor: string | null; totalMatching: number | null };
    }>(`/campaigns/${campaignId}/leads?${qs.toString()}`);
  },

  requestExport: async (
    campaignId: string,
    filters?: { status?: string; search?: string },
  ) => {
    return requestJson<{ data: ExportRecord }>(`/campaigns/${campaignId}/exports`, {
      method: 'POST',
      body: JSON.stringify({
        status: filters?.status || 'QUALIFIED',
        ...(filters?.search ? { search: filters.search } : {}),
      }),
    });
  },

  listExports: async (campaignId: string) => {
    return requestJson<{ data: ExportRecord[] }>(`/campaigns/${campaignId}/exports`);
  },
};

export type ProviderStatusState =
  | 'healthy'
  | 'cooldown'
  | 'exhausted'
  | 'disabled'
  | 'idle'
  | 'unconfigured';

export interface LlmProviderStatus {
  id: string;
  configured: boolean;
  model: string;
  endpointHost: string;
  rpm: number;
  tpm: number;
  maxConcurrency: number;
  contextTokens: number;
  status: ProviderStatusState;
  cooldownUntil: number;
  cooldownRemainingSeconds: number;
  lastError: string | null;
  lastStatusCode: number | null;
  lastSuccessAt: number | null;
  lastLatencyMs: number | null;
  successCount: number;
  errorCount: number;
}

export interface LlmSettingsOverview {
  providerMode: 'openai' | 'multi' | 'mock';
  failoverOrder: string[];
  workerSettings: {
    workerConcurrencyLlm: number;
    batchSizeLlm: number;
    llmPageSize: number;
    llmChunkConcurrency: number;
    llmTimeoutMs: number;
    llmProviderCooldownMs: number;
    batchSizeImport: number;
    batchSizePostProcess: number;
  };
  providers: LlmProviderStatus[];
}

export const settingsApi = {
  getLlmOverview: async () =>
    requestJson<{ data: LlmSettingsOverview }>('/settings/llm'),

  testProvider: async (providerId: string) =>
    requestJson<{
      data: {
        providerId: string;
        ok: boolean;
        statusCode: number | null;
        latencyMs: number;
        error: string | null;
      };
    }>('/settings/llm/test', {
      method: 'POST',
      body: JSON.stringify({ providerId }),
    }),

  resetCooldowns: async (providerId?: string) =>
    requestJson<{ data: { cleared: boolean } }>('/settings/llm/reset', {
      method: 'POST',
      body: JSON.stringify(providerId ? { providerId } : {}),
    }),
};
