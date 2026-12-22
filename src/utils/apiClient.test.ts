import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  apiDownloadCsv,
  apiFetch,
  ApiError,
  getRequestCredentials,
  normalizeApiBaseUrl,
  registerFirebaseIdTokenProvider,
  resolveApiUrl,
  setAuthToken,
} from './apiClient.ts';

describe('apiClient VITE_API_BASE_URL & fetch contract', () => {
  it('retains relative same-origin paths when VITE_API_BASE_URL is unset or blank', () => {
    assert.equal(normalizeApiBaseUrl(''), '');
    assert.equal(normalizeApiBaseUrl('   '), '');
    assert.equal(normalizeApiBaseUrl(undefined), '');
    assert.equal(resolveApiUrl('/api/health', ''), '/api/health');
    assert.equal(resolveApiUrl('api/auth/admin/config', ''), '/api/auth/admin/config');
  });

  it('normalizes and applies a configured VITE_API_BASE_URL origin cleanly', () => {
    assert.equal(
      normalizeApiBaseUrl('https://gymflow-api-xyz.a.run.app/'),
      'https://gymflow-api-xyz.a.run.app'
    );
    assert.equal(
      normalizeApiBaseUrl('https://gymflow-api-xyz.a.run.app///'),
      'https://gymflow-api-xyz.a.run.app'
    );
    assert.equal(
      resolveApiUrl('/api/auth/admin/config', 'https://gymflow-api-xyz.a.run.app/'),
      'https://gymflow-api-xyz.a.run.app/api/auth/admin/config'
    );
    assert.equal(
      resolveApiUrl('/api/health', 'https://example.com/backend/'),
      'https://example.com/backend/api/health'
    );
    assert.equal(
      resolveApiUrl('https://other.example.com/api/ping', 'https://gymflow-api-xyz.a.run.app'),
      'https://other.example.com/api/ping'
    );
  });

  it('rejects invalid protocols, embedded credentials, query strings, and fragments in VITE_API_BASE_URL', () => {
    assert.throws(() => normalizeApiBaseUrl('javascript:alert(1)'));
    assert.throws(() => normalizeApiBaseUrl('ftp://example.com'));
    assert.throws(() => normalizeApiBaseUrl('not-a-url'));
    assert.throws(() => normalizeApiBaseUrl('https://user:pass@example.com'));
    assert.throws(() => normalizeApiBaseUrl('https://example.com?foo=bar'));
    assert.throws(() => normalizeApiBaseUrl('https://example.com#section'));
  });

  it('selects same-origin credentials locally/unified and include for cross-origin Cloud Run URLs', () => {
    assert.equal(getRequestCredentials('/api/health', 'https://gymflow-saas-prod.web.app'), 'same-origin');
    assert.equal(
      getRequestCredentials(
        'https://gymflow-saas-prod.web.app/api/health',
        'https://gymflow-saas-prod.web.app'
      ),
      'same-origin'
    );
    assert.equal(
      getRequestCredentials(
        'https://gymflow-api-abc.a.run.app/api/health',
        'https://ais-dev-example.asia-southeast1.run.app'
      ),
      'include'
    );
  });

  it('preserves credentials, Authorization header, no-store GET caching, and ApiError handling', async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];

    try {
      setAuthToken('session-tok-123');
      registerFirebaseIdTokenProvider(null);

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ input, init });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const data = await apiFetch<{ ok: boolean }>('/api/health');
      assert.deepEqual(data, { ok: true });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].input, '/api/health');
      assert.equal(calls[0].init?.method, 'GET');
      assert.equal(calls[0].init?.credentials, 'same-origin');
      assert.equal(calls[0].init?.cache, 'no-store');
      assert.equal(
        (calls[0].init?.headers as Record<string, string>).Authorization,
        'Bearer session-tok-123'
      );

      // POST omits GET-only cache override and includes Content-Type
      await apiFetch<{ ok: boolean }>('/api/test', {
        method: 'POST',
        body: { a: 1 },
      });
      assert.equal(calls[1].init?.method, 'POST');
      assert.equal(calls[1].init?.cache, undefined);
      assert.equal(
        (calls[1].init?.headers as Record<string, string>)['Content-Type'],
        'application/json'
      );

      // Backend JSON error preserves status and code in ApiError
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'Denied', code: 'ACCESS_DENIED' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      await assert.rejects(
        () => apiFetch('/api/protected'),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 403 &&
          err.code === 'ACCESS_DENIED' &&
          err.message === 'Denied'
      );

      // CSV download preserves credentials and Authorization header
      const csvCalls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        csvCalls.push({ input, init });
        return new Response('a,b\n1,2', { status: 200 });
      }) as typeof fetch;

      const origDoc = globalThis.document;
      const origCreateObj = URL.createObjectURL;
      const origRevokeObj = URL.revokeObjectURL;
      const fakeAnchor = {
        href: '',
        download: '',
        click() {},
        remove() {},
      };
      globalThis.document = {
        createElement: () => fakeAnchor,
        body: { appendChild: () => {} },
      } as unknown as Document;
      URL.createObjectURL = () => 'blob:mock';
      URL.revokeObjectURL = () => {};
      try {
        await apiDownloadCsv('/api/export.csv', 'export.csv');
      } finally {
        globalThis.document = origDoc;
        URL.createObjectURL = origCreateObj;
        URL.revokeObjectURL = origRevokeObj;
      }
      assert.equal(csvCalls[0].input, '/api/export.csv');
      assert.equal(csvCalls[0].init?.credentials, 'same-origin');
      assert.equal(
        (csvCalls[0].init?.headers as Record<string, string>).Authorization,
        'Bearer session-tok-123'
      );
    } finally {
      setAuthToken(null);
      globalThis.fetch = originalFetch;
    }
  });
});
