import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { createApp } from '../server.ts';
import { createApiRouter } from './routes.ts';
import { GymFlowStore } from './store.ts';

function listen(app: express.Express): Promise<{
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

describe('Cloud Run /api/health endpoint', () => {
  it('returns HTTP 200 with required status/service/project fields on createApp and preserves 404/401/CORS behavior', async () => {
    const app = createApp();
    const srv = await listen(app);
    try {
      // 1. Direct GET /api/health
      const res = await fetch(`${srv.baseUrl}/api/health`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('cache-control') ?? '', /no-store/i);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.status, 'ok');
      assert.equal(body.ok, true);
      assert.equal(body.service, 'gymflow-api');
      assert.equal(body.project, 'gymflow-saas-prod');
      assert.equal(body.projectId, 'gymflow-saas-prod');
      assert.equal(typeof body.timestamp, 'string');
      assert.equal(body.secret, undefined);
      assert.equal(body.setupToken, undefined);

      // 2. Trailing slash compatibility (/api/health/)
      const slashRes = await fetch(`${srv.baseUrl}/api/health/`);
      assert.equal(slashRes.status, 200);
      const slashBody = (await slashRes.json()) as Record<string, unknown>;
      assert.equal(slashBody.status, 'ok');
      assert.equal(slashBody.service, 'gymflow-api');

      // 3. CORS allowlist remains enforced on /api/health
      const allowedRes = await fetch(`${srv.baseUrl}/api/health`, {
        headers: { Origin: 'https://gymflow-saas-prod.web.app' },
      });
      assert.equal(allowedRes.status, 200);
      assert.equal(
        allowedRes.headers.get('access-control-allow-origin'),
        'https://gymflow-saas-prod.web.app'
      );

      const deniedRes = await fetch(`${srv.baseUrl}/api/health`, {
        headers: { Origin: 'https://evil.example.com' },
      });
      assert.equal(deniedRes.headers.get('access-control-allow-origin'), null);

      // 4. Unknown API routes still return 404 API_NOT_FOUND
      const missingRes = await fetch(`${srv.baseUrl}/api/does-not-exist`);
      assert.equal(missingRes.status, 404);
      const missingBody = (await missingRes.json()) as Record<string, unknown>;
      assert.equal(missingBody.code, 'API_NOT_FOUND');

      // 5. Protected endpoints still require authentication
      const protectedRes = await fetch(`${srv.baseUrl}/api/platform/firebase-status`);
      assert.equal(protectedRes.status, 401);
      const protectedBody = (await protectedRes.json()) as Record<string, unknown>;
      assert.equal(protectedBody.code, 'AUTH_REQUIRED');
    } finally {
      await srv.close();
    }
  });

  it('serves GET /api/health through createApiRouter even when store hydration failed (fail-closed mode)', async () => {
    const store = new GymFlowStore(new Date(), { seedDemoTenants: false });
    store.startupHydrationState = 'FAILED';
    store.startupHydrationError = 'Simulated Firestore unavailable';

    const app = express();
    app.use(
      '/api',
      createApiRouter(store, {
        requireFirestorePersistence: true,
        requireStartupHydration: true,
      })
    );
    const srv = await listen(app);
    try {
      const res = await fetch(`${srv.baseUrl}/api/health`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.status, 'ok');
      assert.equal(body.service, 'gymflow-api');
      assert.equal(body.project, 'gymflow-saas-prod');
    } finally {
      await srv.close();
    }
  });
});
