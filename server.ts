import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  apiJsonErrorHandler,
  buildHealthPayload,
  createApiRouter,
} from './server/routes.ts';
import { createCorsMiddleware } from './server/cors.ts';
import { startServerScheduler } from './server/scheduler.ts';
import { store } from './server/store.ts';
import {
  getFirebaseAdminStatus,
  verifyFirebaseAdminLiveConnectivity,
} from './server/firebaseAdmin.ts';
import { firestoreRepository } from './server/firestoreRepository.ts';
import { getSuperAdminSetupTokenStatus } from './server/demoAdminAuth.ts';
import {
  FirestorePersistenceCoordinator,
  hydrateStoreFromFirestore,
} from './server/firestorePersistence.ts';

export function createApp(options?: {
  persistenceCoordinator?: FirestorePersistenceCoordinator;
}) {
  const app = express();
  app.disable('x-powered-by');
  // Trust the first proxy hop (Google Cloud Run HTTPS load balancer) for real client IPs and Secure cookies
  app.set('trust proxy', 1);
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 16) {
      console.warn(
        '[GymFlow Security] SESSION_SECRET is missing or shorter than 16 characters in production. Configure SESSION_SECRET via Secret Manager so multi-instance Cloud Run sessions remain consistent.'
      );
    }
    if (!process.env.KIOSK_TOKEN_SECRET || process.env.KIOSK_TOKEN_SECRET.length < 16) {
      console.warn(
        '[GymFlow Security] KIOSK_TOKEN_SECRET is missing or shorter than 16 characters in production. Configure KIOSK_TOKEN_SECRET via Secret Manager so rotating/static kiosk QR tokens validate across Cloud Run instances.'
      );
    }
  }
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    })
  );

  app.use('/api', createCorsMiddleware());
  // Register read-only liveness endpoint directly on the app (never shadowed, zero auth/DB dependency)
  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(buildHealthPayload());
  });
  app.use(
    '/api',
    createApiRouter(store, {
      firestoreRepo: firestoreRepository,
      persistenceCoordinator: options?.persistenceCoordinator,
    })
  );
  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: 'API endpoint not found.',
      code: 'API_NOT_FOUND',
    });
  });
  app.use(apiJsonErrorHandler);
  return app;
}

async function hydrateFromExistingFirestoreIfConfigured() {
  const probe = await verifyFirebaseAdminLiveConnectivity();
  const adminStatus = getFirebaseAdminStatus();

  if (!probe.firestoreReadOk) {
    const reason =
      adminStatus.missingReason ??
      probe.firestoreReadError ??
      'insufficient credentials or API disabled';
    if (process.env.NODE_ENV === 'production' || firestoreRepository.isConnected()) {
      // Fail closed (F6): never allow an unhydrated empty store to accept writes and overwrite production metadata
      store.startupHydrationState = 'FAILED';
      store.startupHydrationError = `Live Firestore connection NOT active for project "${adminStatus.projectId}": ${reason}`;
    }
    console.warn(
      `[GymFlow Firebase] Live Firestore connection NOT active for project "${adminStatus.projectId}": ${reason}`
    );
    return;
  }

  try {
    const hydrated = await hydrateStoreFromFirestore(store, firestoreRepository);
    if (hydrated.ok && hydrated.hydrated) {
      console.log(
        `[GymFlow Firebase] Connected to Firestore (${adminStatus.projectId}). Hydrated live records: ${hydrated.counts.gyms ?? 0} gyms, ${hydrated.counts.members ?? 0} members, ${hydrated.counts.users ?? 0} users, ${hydrated.counts.payments ?? 0} payments, ${hydrated.counts.invoices ?? 0} invoices, ${hydrated.counts.notifications ?? 0} notifications.`
      );
    } else if (!hydrated.ok) {
      store.startupHydrationState = 'FAILED';
      store.startupHydrationError =
        hydrated.error ?? `Firestore snapshot read failed (${hydrated.code})`;
      console.warn(
        `[GymFlow Firebase] Firestore snapshot read FAILED (${hydrated.code}) — server entering fail-closed mode until hydration succeeds: ${hydrated.error}`
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    store.startupHydrationState = 'FAILED';
    store.startupHydrationError = msg;
    console.warn(
      '[GymFlow Firebase] Non-destructive Firestore startup check encountered an error — server entering fail-closed mode:',
      msg
    );
  }
}

async function startServer() {
  await hydrateFromExistingFirestoreIfConfigured();
  const sharedPersistenceCoordinator = new FirestorePersistenceCoordinator(
    store,
    firestoreRepository,
    {
      requireFirestorePersistence: process.env.NODE_ENV === 'production',
    }
  );
  const app = createApp({
    persistenceCoordinator: sharedPersistenceCoordinator,
  });
  const httpServer = http.createServer(app);
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: disableHmr ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  startServerScheduler(store, {
    persistenceCoordinator: sharedPersistenceCoordinator,
  });

  httpServer.listen(port, '0.0.0.0', () => {
    const adminStatus = getFirebaseAdminStatus();
    const pwStatus = store.getSuperAdminPasswordStatus();
    const setupTokenStatus = getSuperAdminSetupTokenStatus();
    console.log(
      `[GymFlow Startup] project=${adminStatus.projectId ?? 'unset'} env=${adminStatus.environment} credentialMode=${adminStatus.credentialMode} sdkInitialized=${adminStatus.sdkInitialized} liveVerified=${adminStatus.liveVerified} firestoreHydrated=${store.firestoreHydrated} superAdminPasswordConfigured=${pwStatus.configured} setupTokenStatus=${setupTokenStatus}`
    );
    console.log(`GymFlow unified server running on http://0.0.0.0:${port}`);
  });
}

// Start server only when executed directly (allows importing createApp in tests)
const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith('server.ts');

if (isMainModule) {
  void startServer();
}
