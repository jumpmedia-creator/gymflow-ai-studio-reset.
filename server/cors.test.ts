import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  buildAllowedOrigins,
  createCorsMiddleware,
  normalizeAllowedOrigin,
} from './cors.ts';

function startTempServer(app: express.Express): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

describe('Cloud Run CORS middleware & cross-origin auth header support', () => {
  it('validates and normalizes allowlisted origins while rejecting wildcards and unsafe values', () => {
    assert.equal(normalizeAllowedOrigin('*'), null);
    assert.equal(normalizeAllowedOrigin('javascript:alert(1)'), null);
    assert.equal(normalizeAllowedOrigin('http://evil.example.com'), null);
    assert.equal(normalizeAllowedOrigin('https://user:pass@example.com'), null);
    assert.equal(
      normalizeAllowedOrigin('https://gymflow-saas-prod.web.app/some/path'),
      'https://gymflow-saas-prod.web.app'
    );
    assert.equal(
      normalizeAllowedOrigin('http://localhost:3000'),
      'http://localhost:3000'
    );

    const prodOrigins = buildAllowedOrigins({
      nodeEnv: 'production',
      appUrl: 'https://custom.gymflow.example',
      corsAllowedOriginsEnv:
        'https://ais-dev-example.run.app, *, http://insecure.example.com, https://ais-pre-example.run.app',
    });
    assert.ok(prodOrigins.has('https://gymflow-saas-prod.web.app'));
    assert.ok(prodOrigins.has('https://gymflow-saas-prod.firebaseapp.com'));
    assert.ok(prodOrigins.has('https://custom.gymflow.example'));
    assert.ok(prodOrigins.has('https://ais-dev-example.run.app'));
    assert.ok(prodOrigins.has('https://ais-pre-example.run.app'));
    assert.ok(!prodOrigins.has('http://localhost:3000'));
    assert.ok(!prodOrigins.has('http://insecure.example.com'));
    assert.ok(!prodOrigins.has('*'));
  });

  it('allows OPTIONS preflight with Authorization header and credentials for allowlisted origins', async () => {
    const app = express();
    app.use(
      '/api',
      createCorsMiddleware({
        nodeEnv: 'production',
        corsAllowedOriginsEnv: 'https://ais-dev-test.asia-southeast1.run.app',
      })
    );
    app.get('/api/health', (_req, res) => {
      res.json({ ok: true });
    });
    app.get('/api/me', (req, res) => {
      res.json({ hasAuth: Boolean(req.headers.authorization) });
    });

    const srv = await startTempServer(app);
    try {
      // 1. Allowlisted origin preflight (with Firebase ID token Authorization header)
      const preflightRes = await fetch(`${srv.baseUrl}/api/me`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://ais-dev-test.asia-southeast1.run.app',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'Authorization, Content-Type',
        },
      });
      assert.equal(preflightRes.status, 204);
      assert.equal(
        preflightRes.headers.get('access-control-allow-origin'),
        'https://ais-dev-test.asia-southeast1.run.app'
      );
      assert.equal(
        preflightRes.headers.get('access-control-allow-credentials'),
        'true'
      );
      assert.match(
        preflightRes.headers.get('access-control-allow-headers') ?? '',
        /Authorization/i
      );
      assert.match(preflightRes.headers.get('vary') ?? '', /Origin/i);

      // 2. Allowlisted actual request carrying Bearer Firebase ID token
      const authRes = await fetch(`${srv.baseUrl}/api/me`, {
        headers: {
          Origin: 'https://gymflow-saas-prod.web.app',
          Authorization: 'Bearer fake-firebase-id-token',
        },
      });
      assert.equal(authRes.status, 200);
      assert.equal(
        authRes.headers.get('access-control-allow-origin'),
        'https://gymflow-saas-prod.web.app'
      );
      assert.equal(
        authRes.headers.get('access-control-allow-credentials'),
        'true'
      );
      assert.deepEqual(await authRes.json(), { hasAuth: true });

      // 3. Disallowed origin preflight -> 403 without ACAO header
      const deniedPreflight = await fetch(`${srv.baseUrl}/api/me`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://attacker.example.com',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'Authorization',
        },
      });
      assert.equal(deniedPreflight.status, 403);
      assert.equal(deniedPreflight.headers.get('access-control-allow-origin'), null);
      assert.equal(deniedPreflight.headers.get('access-control-allow-credentials'), null);

      // 4. Disallowed origin simple request -> no CORS headers emitted
      const deniedSimple = await fetch(`${srv.baseUrl}/api/health`, {
        headers: { Origin: 'https://attacker.example.com' },
      });
      assert.equal(deniedSimple.headers.get('access-control-allow-origin'), null);
      assert.equal(deniedSimple.headers.get('access-control-allow-credentials'), null);

      // 5. Server-to-server request without Origin header passes untouched
      const s2s = await fetch(`${srv.baseUrl}/api/health`);
      assert.equal(s2s.status, 200);
      assert.equal(s2s.headers.get('access-control-allow-origin'), null);
      assert.deepEqual(await s2s.json(), { ok: true });
    } finally {
      await srv.close();
    }
  });
});
