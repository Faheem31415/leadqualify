import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  campaignApi,
  clearAccessToken,
  getAccessToken,
  getRefreshToken,
  setAccessToken,
  setRefreshToken,
} from './api';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

describe('api auth token persistence and refresh deduplication', () => {
  const events: string[] = [];

  beforeEach(() => {
    events.length = 0;
    const localStorage = createMemoryStorage();
    const sessionStorage = createMemoryStorage();

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage,
        sessionStorage,
        dispatchEvent: (event: Event) => {
          events.push(event.type);
          return true;
        },
      },
    });
    Object.defineProperty(globalThis, 'CustomEvent', {
      configurable: true,
      value: class CustomEventPolyfill {
        type: string;
        constructor(type: string) {
          this.type = type;
        }
      },
    });
  });

  it('persists tokens in localStorage and clears both storages on clearAccessToken', () => {
    setAccessToken('access-1');
    setRefreshToken('refresh-1');

    expect(getAccessToken()).toBe('access-1');
    expect(getRefreshToken()).toBe('refresh-1');

    clearAccessToken();

    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
  });

  it('deduplicates concurrent 401 refresh calls without logging out', async () => {
    setAccessToken('expired-access');
    setRefreshToken('refresh-1');

    let refreshCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/auth/refresh')) {
        refreshCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return new Response(
          JSON.stringify({ data: { token: 'fresh-access', refreshToken: 'refresh-2' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      const authHeader = new Headers(init?.headers).get('Authorization');
      if (authHeader === 'Bearer fresh-access') {
        return new Response(
          JSON.stringify({ data: { id: 'camp_1', name: 'Test' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ error: { message: 'Expired' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    vi.stubGlobal('fetch', fetchMock);

    const [r1, r2] = await Promise.all([
      campaignApi.getById('camp_1'),
      campaignApi.getById('camp_1'),
    ]);

    expect(refreshCount).toBe(1);
    expect(r1.data).toEqual({ id: 'camp_1', name: 'Test' });
    expect(r2.data).toEqual({ id: 'camp_1', name: 'Test' });
    expect(getAccessToken()).toBe('fresh-access');
    expect(getRefreshToken()).toBe('refresh-2');
    expect(events).not.toContain('leadqual:unauthorized');
  });

  it('retries with newly stored token instead of firing unauthorized for stale unauthenticated requests', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const authHeader = new Headers(init?.headers).get('Authorization');
      if (!authHeader) {
        // Simulate user logging in while the unauthenticated request was in flight
        setAccessToken('new-login-token');
        return new Response(JSON.stringify({ error: { message: 'Unauthorized' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (authHeader === 'Bearer new-login-token') {
        return new Response(JSON.stringify({ data: [], meta: { nextCursor: null } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 500 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const res = await campaignApi.list({});
    expect(res.data).toEqual([]);
    expect(events).not.toContain('leadqual:unauthorized');
  });

  it('dispatches leadqual:unauthorized when refresh fails', async () => {
    setAccessToken('expired-access');
    setRefreshToken('bad-refresh');

    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ error: { message: 'Unauthorized' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    vi.stubGlobal('fetch', fetchMock);

    await expect(campaignApi.getById('camp_1')).rejects.toThrow('Unauthorized');
    expect(events).toContain('leadqual:unauthorized');
  });
});
