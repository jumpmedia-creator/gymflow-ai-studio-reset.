import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { App, Credential } from 'firebase-admin/app';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import type { Storage } from 'firebase-admin/storage';
import {
  ensureFirebaseAdminInitialized,
  getFirebaseAdminApp,
  getFirebaseAdminAuth,
  getFirebaseAdminFirestore,
  getFirebaseAdminStatus,
  getFirebaseAdminStorage,
  mapFirestoreAdminError,
  resetFirebaseAdminCacheForTests,
  setFirebaseAdminTestAdaptersForTests,
  verifyFirebaseAdminLiveConnectivity,
} from './firebaseAdmin.ts';
import { GymFlowFirestoreRepository } from './firestoreRepository.ts';

const ENV_KEYS = [
  'K_SERVICE',
  'K_REVISION',
  'APP_URL',
  'AI_STUDIO',
  'GOOGLE_CLOUD_PROJECT',
  'GCLOUD_PROJECT',
  'FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_PROJECT_ID',
  'FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'FIREBASE_SERVICE_ACCOUNT_EMAIL',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
  'FIREBASE_SERVICE_ACCOUNT_JSON',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'FIRESTORE_DATABASE_ID',
] as const;

type EnvSnapshot = Record<(typeof ENV_KEYS)[number], string | undefined>;

function saveEnv(): EnvSnapshot {
  const snap = {} as EnvSnapshot;
  for (const key of ENV_KEYS) {
    snap[key] = process.env[key];
  }
  return snap;
}

function restoreEnv(snap: EnvSnapshot): void {
  for (const key of ENV_KEYS) {
    if (snap[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = snap[key];
    }
  }
}

function clearAuthEnv(): void {
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
}

function createFakeApp(projectId: string, name = '[DEFAULT]', serviceAccountId?: string): App {
  return {
    name,
    options: {
      projectId,
      storageBucket: `${projectId}.firebasestorage.app`,
      ...(serviceAccountId ? { serviceAccountId } : {}),
    },
  } as unknown as App;
}

function createFakeServices(options?: {
  authError?: unknown;
  firestoreError?: unknown;
  storageExists?: boolean;
  storageError?: unknown;
  onAuthCall?: () => void;
  onFirestoreCall?: () => void;
  onStorageCall?: () => void;
}) {
  const fakeAuth = {
    async listUsers() {
      options?.onAuthCall?.();
      if (options?.authError) throw options.authError;
      return { users: [] };
    },
  } as unknown as Auth;

  const fakeFirestore = {
    collection() {
      return {
        limit() {
          return {
            async get() {
              options?.onFirestoreCall?.();
              if (options?.firestoreError) throw options.firestoreError;
              return { docs: [] };
            },
          };
        },
        doc() {
          return {
            async get() {
              options?.onFirestoreCall?.();
              if (options?.firestoreError) throw options.firestoreError;
              return { exists: false, data: () => undefined };
            },
          };
        },
      };
    },
  } as unknown as Firestore;

  const fakeStorage = {
    bucket() {
      return {
        async exists() {
          options?.onStorageCall?.();
          if (options?.storageError) throw options.storageError;
          return [options?.storageExists ?? true];
        },
      };
    },
  } as unknown as Storage;

  return { fakeAuth, fakeFirestore, fakeStorage };
}

describe('Firebase Admin SDK & Firestore Initialization Suite', () => {
  let savedEnv: EnvSnapshot;

  beforeEach(() => {
    savedEnv = saveEnv();
    clearAuthEnv();
    resetFirebaseAdminCacheForTests();
  });

  afterEach(() => {
    resetFirebaseAdminCacheForTests();
    restoreEnv(savedEnv);
  });

  it('initializes once via Cloud Run ADC for gymflow-saas-prod and reuses the same App across Auth, Firestore, Storage, and Repository', async () => {
    process.env.K_SERVICE = 'gymflow-api';
    process.env.K_REVISION = 'gymflow-api-00010';
    process.env.FIREBASE_PROJECT_ID = 'gymflow-saas-prod';
    process.env.FIREBASE_SERVICE_ACCOUNT_EMAIL =
      'gymflow-api@gymflow-saas-prod.iam.gserviceaccount.com';

    let initCalls = 0;
    let adcCalls = 0;
    let authFactoryCalls = 0;
    let firestoreFactoryCalls = 0;
    let storageFactoryCalls = 0;
    let activeApps: App[] = [];
    const seenApps: App[] = [];
    const { fakeAuth, fakeFirestore, fakeStorage } = createFakeServices();

    setFirebaseAdminTestAdaptersForTests({
      getApps: () => activeApps,
      credentialAdc: () => {
        adcCalls += 1;
        return { kind: 'adc' } as unknown as Credential;
      },
      initializeApp: (opts) => {
        initCalls += 1;
        assert.equal(opts?.projectId, 'gymflow-saas-prod');
        assert.equal(
          opts?.serviceAccountId,
          'gymflow-api@gymflow-saas-prod.iam.gserviceaccount.com'
        );
        assert.equal(opts?.storageBucket, 'gymflow-saas-prod.firebasestorage.app');
        const created = createFakeApp(
          String(opts?.projectId),
          '[DEFAULT]',
          opts?.serviceAccountId
        );
        activeApps = [created];
        return created;
      },
      getAuth: (app) => {
        authFactoryCalls += 1;
        seenApps.push(app);
        return fakeAuth;
      },
      getFirestore: (app) => {
        firestoreFactoryCalls += 1;
        seenApps.push(app);
        return fakeFirestore;
      },
      getStorage: (app) => {
        storageFactoryCalls += 1;
        seenApps.push(app);
        return fakeStorage;
      },
      fetchMetadata: async (metaPath) => {
        if (metaPath === 'project/project-id') return 'gymflow-saas-prod';
        if (metaPath === 'instance/service-accounts/default/email') {
          return 'gymflow-api@gymflow-saas-prod.iam.gserviceaccount.com';
        }
        return null;
      },
    });

    const app1 = getFirebaseAdminApp();
    const app2 = getFirebaseAdminApp();
    assert.ok(app1);
    assert.equal(app1, app2);
    assert.equal(initCalls, 1);
    assert.equal(adcCalls, 1);

    // Repeated service lookups must reuse cached instances on the exact same App
    assert.equal(getFirebaseAdminAuth(), fakeAuth);
    assert.equal(getFirebaseAdminAuth(), fakeAuth);
    assert.equal(getFirebaseAdminFirestore(), fakeFirestore);
    assert.equal(getFirebaseAdminFirestore(), fakeFirestore);
    assert.equal(getFirebaseAdminStorage(), fakeStorage);
    assert.equal(getFirebaseAdminStorage(), fakeStorage);
    assert.equal(authFactoryCalls, 1);
    assert.equal(firestoreFactoryCalls, 1);
    assert.equal(storageFactoryCalls, 1);
    assert.ok(seenApps.every((a) => a === app1));

    const repo = new GymFlowFirestoreRepository();
    assert.equal(repo.isConnected(), true);
    assert.equal(repo.isSharedStateReady(), false, 'must wait for live probe before claiming ready');

    const probe = await verifyFirebaseAdminLiveConnectivity();
    assert.equal(probe.runtimeProjectMismatch, false);
    assert.equal(probe.authCustomTokenOk, true);
    assert.equal(probe.firestoreReadOk, true);
    assert.equal(probe.storageBucketOk, true);

    const status = getFirebaseAdminStatus();
    assert.equal(status.sdkInitialized, true);
    assert.equal(status.firebaseAdminInitialized, true);
    assert.equal(status.liveVerified, true);
    assert.equal(status.credentialMode, 'adc');
    assert.equal(status.projectId, 'gymflow-saas-prod');
    assert.equal(status.authReady, true);
    assert.equal(status.firestoreReady, true);
    assert.equal(status.storageReady, true);
    assert.equal(repo.isSharedStateReady(), true);

    const connStatus = repo.getConnectionStatus();
    assert.equal(connStatus.connected, true);
    assert.equal(connStatus.sharedStateReady, true);
    assert.equal(connStatus.projectId, 'gymflow-saas-prod');
    assert.equal(connStatus.credentialMode, 'adc');
    assert.equal(connStatus.missingReason, null);
  });

  it('discovers gymflow-saas-prod and attached service account from Cloud Run metadata and coalesces concurrent cold-start calls', async () => {
    process.env.K_SERVICE = 'gymflow-api';
    // Deliberately omit FIREBASE_PROJECT_ID and FIREBASE_SERVICE_ACCOUNT_EMAIL

    let metadataCalls = 0;
    let initCalls = 0;
    let authProbeCalls = 0;
    let firestoreProbeCalls = 0;
    let activeApps: App[] = [];

    const { fakeAuth, fakeFirestore, fakeStorage } = createFakeServices({
      onAuthCall: () => {
        authProbeCalls += 1;
      },
      onFirestoreCall: () => {
        firestoreProbeCalls += 1;
      },
    });

    setFirebaseAdminTestAdaptersForTests({
      getApps: () => activeApps,
      credentialAdc: () => ({ kind: 'adc' }) as unknown as Credential,
      initializeApp: (opts) => {
        initCalls += 1;
        const created = createFakeApp(
          String(opts?.projectId),
          '[DEFAULT]',
          opts?.serviceAccountId
        );
        activeApps = [created];
        return created;
      },
      getAuth: () => fakeAuth,
      getFirestore: () => fakeFirestore,
      getStorage: () => fakeStorage,
      fetchMetadata: async (metaPath) => {
        metadataCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        if (metaPath === 'project/project-id') return 'gymflow-saas-prod';
        if (metaPath === 'instance/service-accounts/default/email') {
          return 'gymflow-runtime@gymflow-saas-prod.iam.gserviceaccount.com';
        }
        return null;
      },
    });

    // Synchronous cold-start before metadata cannot guess a project ID (and must NOT permanently latch failure)
    assert.equal(getFirebaseAdminApp(), null);

    // Concurrent async cold-start calls must coalesce onto ONE metadata fetch + ONE init
    const [a1, a2, a3] = await Promise.all([
      ensureFirebaseAdminInitialized(),
      ensureFirebaseAdminInitialized(),
      ensureFirebaseAdminInitialized(),
    ]);
    assert.ok(a1);
    assert.equal(a1, a2);
    assert.equal(a2, a3);
    assert.equal(initCalls, 1);
    assert.equal(metadataCalls, 2); // project-id + service account email fetched once

    // Concurrent live connectivity probes must coalesce onto ONE Auth + Firestore probe
    const [p1, p2, p3] = await Promise.all([
      verifyFirebaseAdminLiveConnectivity(),
      verifyFirebaseAdminLiveConnectivity(),
      verifyFirebaseAdminLiveConnectivity(),
    ]);
    assert.equal(p1, p2);
    assert.equal(p2, p3);
    assert.equal(authProbeCalls, 1);
    assert.equal(firestoreProbeCalls, 1);
    assert.equal(p1.authCustomTokenOk, true);
    assert.equal(p1.firestoreReadOk, true);
  });

  it('fails closed when credentials are missing in AI Studio preview or local development without leaking secrets', async () => {
    // 1. AI Studio preview sandbox (even with K_SERVICE set!)
    process.env.K_SERVICE = 'ais-dev-preview123';
    process.env.APP_URL = 'https://ais-dev-preview123.asia-southeast1.run.app';
    process.env.FIREBASE_PROJECT_ID = 'gymflow-saas-prod';

    assert.equal(getFirebaseAdminApp(), null);
    const previewStatus = getFirebaseAdminStatus();
    assert.equal(previewStatus.environment, 'ai-studio-preview');
    assert.equal(previewStatus.sdkInitialized, false);
    assert.equal(previewStatus.firebaseAdminInitialized, false);
    assert.equal(previewStatus.firestoreReady, false);
    assert.equal(previewStatus.credentialMode, 'none');
    assert.match(previewStatus.missingReason ?? '', /AI Studio preview/i);

    const repo = new GymFlowFirestoreRepository();
    assert.equal(repo.isConnected(), false);
    assert.equal(repo.isSharedStateReady(), false);
    const readRes = await repo.readRootDocument('users', 'usr-platform-admin');
    assert.equal(readRes.ok, false);
    if (!readRes.ok) {
      assert.equal(readRes.statusCode, 503);
      assert.equal(readRes.code, 'FIRESTORE_NOT_CONFIGURED');
    }

    // 2. Local development without credentials
    resetFirebaseAdminCacheForTests();
    clearAuthEnv();
    process.env.FIREBASE_PROJECT_ID = 'gymflow-saas-prod';
    const localStatus = getFirebaseAdminStatus();
    assert.equal(localStatus.environment, 'local-development');
    assert.equal(localStatus.sdkInitialized, false);
    assert.equal(localStatus.firestoreReady, false);

    // 3. Partial client-email / private-key misconfiguration (must NOT print secret)
    resetFirebaseAdminCacheForTests();
    clearAuthEnv();
    process.env.FIREBASE_PROJECT_ID = 'gymflow-saas-prod';
    process.env.FIREBASE_CLIENT_EMAIL = 'svc@gymflow-saas-prod.iam.gserviceaccount.com';
    assert.equal(getFirebaseAdminApp(), null);
    assert.match(
      getFirebaseAdminStatus().missingReason ?? '',
      /FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY/i
    );

    // 4. Non-existent GOOGLE_APPLICATION_CREDENTIALS file path
    resetFirebaseAdminCacheForTests();
    clearAuthEnv();
    process.env.GOOGLE_APPLICATION_CREDENTIALS = '/nonexistent/path/creds.json';
    assert.equal(getFirebaseAdminApp(), null);
    assert.match(
      getFirebaseAdminStatus().missingReason ?? '',
      /does not exist/i
    );
  });

  it('refuses sandbox ais-* runtime metadata and rejects mismatched [DEFAULT] apps while safely ignoring unrelated named apps', async () => {
    process.env.K_SERVICE = 'gymflow-api';
    process.env.FIREBASE_PROJECT_ID = 'gymflow-saas-prod';

    // 1. Sandbox metadata returned by Cloud Run metadata server -> must refuse ADC init
    let initCalls = 0;
    setFirebaseAdminTestAdaptersForTests({
      getApps: () => [],
      initializeApp: () => {
        initCalls += 1;
        return createFakeApp('ais-sandbox-999');
      },
      fetchMetadata: async (metaPath) => {
        if (metaPath === 'project/project-id') return 'ais-sandbox-999';
        if (metaPath === 'instance/service-accounts/default/email') {
          return 'ais-sandbox@ais-sandbox-999.iam.gserviceaccount.com';
        }
        return null;
      },
    });
    const refused = await ensureFirebaseAdminInitialized();
    assert.equal(refused, null);
    assert.equal(initCalls, 0);
    assert.equal(getFirebaseAdminStatus().environment, 'ai-studio-preview');

    // 2. Existing named app only does NOT crash getFirebaseAdminApp()
    resetFirebaseAdminCacheForTests();
    let createdDefault: App | null = null;
    const namedApp = createFakeApp('gymflow-saas-prod', 'gymflow-emulator-integration');
    setFirebaseAdminTestAdaptersForTests({
      getApps: () => (createdDefault ? [namedApp, createdDefault] : [namedApp]),
      credentialAdc: () => ({ kind: 'adc' }) as unknown as Credential,
      initializeApp: (opts) => {
        createdDefault = createFakeApp(String(opts?.projectId), '[DEFAULT]');
        return createdDefault;
      },
    });
    const defaultApp = getFirebaseAdminApp();
    assert.ok(defaultApp);
    assert.equal(defaultApp?.name, '[DEFAULT]');
    assert.notEqual(defaultApp, namedApp);

    // 3. Existing [DEFAULT] app targeting wrong project -> fail closed
    resetFirebaseAdminCacheForTests();
    const wrongDefault = createFakeApp('wrong-project-id', '[DEFAULT]');
    setFirebaseAdminTestAdaptersForTests({
      getApps: () => [wrongDefault],
    });
    assert.equal(getFirebaseAdminApp(), null);
    assert.match(
      getFirebaseAdminStatus().missingReason ?? '',
      /does not match configured FIREBASE_PROJECT_ID/i
    );

    // 4. Concurrent app/duplicate-app race adopts the matching [DEFAULT] app safely
    resetFirebaseAdminCacheForTests();
    const raceWinner = createFakeApp('gymflow-saas-prod', '[DEFAULT]');
    let getAppsCount = 0;
    setFirebaseAdminTestAdaptersForTests({
      getApps: () => {
        getAppsCount += 1;
        return getAppsCount === 1 ? [] : [raceWinner];
      },
      credentialAdc: () => ({ kind: 'adc' }) as unknown as Credential,
      initializeApp: () => {
        const dup = new Error('The default Firebase app already exists.') as Error & {
          code?: string;
        };
        dup.code = 'app/duplicate-app';
        throw dup;
      },
    });
    assert.equal(getFirebaseAdminApp(), raceWinner);
  });

  it('surfaces Firestore permission-denied, unavailable, not-found, unauthenticated, and quota failures honestly', async () => {
    process.env.K_SERVICE = 'gymflow-api';
    process.env.FIREBASE_PROJECT_ID = 'gymflow-saas-prod';
    process.env.FIREBASE_SERVICE_ACCOUNT_EMAIL =
      'gymflow-api@gymflow-saas-prod.iam.gserviceaccount.com';

    const permErr = Object.assign(
      new Error('7 PERMISSION_DENIED: Missing or insufficient permissions'),
      { code: '7' }
    );
    const { fakeAuth, fakeFirestore, fakeStorage } = createFakeServices({
      firestoreError: permErr,
    });

    let activeApps: App[] = [];
    setFirebaseAdminTestAdaptersForTests({
      getApps: () => activeApps,
      credentialAdc: () => ({ kind: 'adc' }) as unknown as Credential,
      initializeApp: (opts) => {
        const app = createFakeApp(String(opts?.projectId), '[DEFAULT]');
        activeApps = [app];
        return app;
      },
      getAuth: () => fakeAuth,
      getFirestore: () => fakeFirestore,
      getStorage: () => fakeStorage,
      fetchMetadata: async (metaPath) => {
        if (metaPath === 'project/project-id') return 'gymflow-saas-prod';
        if (metaPath === 'instance/service-accounts/default/email') {
          return 'gymflow-api@gymflow-saas-prod.iam.gserviceaccount.com';
        }
        return null;
      },
    });

    const probe = await verifyFirebaseAdminLiveConnectivity();
    assert.equal(probe.authCustomTokenOk, true);
    assert.equal(probe.firestoreReadOk, false);
    assert.match(probe.firestoreReadError ?? '', /FIRESTORE_PERMISSION_DENIED/);

    const status = getFirebaseAdminStatus();
    assert.equal(status.sdkInitialized, true);
    assert.equal(status.liveVerified, false);
    assert.equal(status.firestoreReady, false);
    assert.match(status.missingReason ?? '', /FIRESTORE_PERMISSION_DENIED/);

    const repo = new GymFlowFirestoreRepository();
    assert.equal(repo.isConnected(), true);
    assert.equal(repo.isSharedStateReady(), false);
    const readRes = await repo.readRootDocument('users', 'usr-platform-admin');
    assert.equal(readRes.ok, false);
    if (!readRes.ok) {
      assert.equal(readRes.statusCode, 403);
      assert.equal(readRes.code, 'FIRESTORE_PERMISSION_DENIED');
    }

    // Verify all standard Firestore gRPC/SDK error mappings
    assert.equal(
      mapFirestoreAdminError({ code: 'permission-denied' }).code,
      'FIRESTORE_PERMISSION_DENIED'
    );
    assert.equal(
      mapFirestoreAdminError({ code: '16' }).code,
      'FIRESTORE_UNAUTHENTICATED'
    );
    assert.equal(
      mapFirestoreAdminError({ code: '5' }).code,
      'FIRESTORE_UNAVAILABLE'
    );
    assert.equal(
      mapFirestoreAdminError({ code: '14' }).code,
      'FIRESTORE_UNAVAILABLE'
    );
    assert.equal(
      mapFirestoreAdminError({ code: '8' }).code,
      'FIRESTORE_UNAVAILABLE'
    );
    assert.equal(
      mapFirestoreAdminError({ code: 'resource-exhausted' }).statusCode,
      503
    );
  });
});
