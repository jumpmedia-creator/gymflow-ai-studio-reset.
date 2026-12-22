import fs from 'node:fs';
import {
  applicationDefault,
  cert,
  getApp,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage, type Storage } from 'firebase-admin/storage';

/**
 * Centralized Server-Side Firebase Admin SDK Singleton for GymFlow.
 *
 * Security & Architecture Guarantees:
 * - Single Firebase Admin App instance targeting the existing project (`gymflow-saas-prod`).
 * - Prefers Cloud Run / GCP Application Default Credentials (attached service account)
 *   with optional `FIREBASE_SERVICE_ACCOUNT_EMAIL` (`serviceAccountId`) for IAM-based
 *   custom token signing — no downloaded JSON key file required on Cloud Run.
 * - Falls back to explicit server-side service-account environment variables only when provided.
 * - Never logs private keys, service-account JSON, passwords, or tokens.
 * - Strictly separates `sdkInitialized` from `liveVerified`: never claims live Firebase
 *   connectivity unless actual Auth / Firestore / Storage probes succeed.
 */

export type FirebaseAdminCredentialSource =
  | 'gcp-adc'
  | 'service-account-json'
  | 'client-email-key'
  | 'google-application-credentials'
  | 'none';

export type FirebaseAdminCredentialMode =
  | 'adc'
  | 'service-account-json'
  | 'client-email-key'
  | 'google-application-credentials'
  | 'none';

export type RuntimeEnvironment =
  | 'cloud-run'
  | 'ai-studio-preview'
  | 'gcp-managed'
  | 'local-development';

export type FirebaseAdminState =
  | 'initialized'
  | 'not-initialized'
  | 'token-signing-unavailable';

export type AuthReadinessStatus =
  | 'ready'
  | 'pending-password-provisioning'
  | 'firebase-admin-not-initialized'
  | 'token-signing-unavailable'
  | 'preview-not-ready';

export interface FirebaseLiveProbeResult {
  checkedAt: string;
  runtimeProjectId: string | null;
  attachedServiceAccount: string | null;
  runtimeProjectMismatch: boolean;
  authCustomTokenOk: boolean;
  authCustomTokenError: string | null;
  firestoreReadOk: boolean;
  firestoreReadError: string | null;
  storageBucketOk: boolean;
  storageBucketExists: boolean;
  storageBucketError: string | null;
}

export interface FirebaseAdminStatus {
  configured: boolean;
  sdkInitialized: boolean;
  firebaseAdminInitialized: boolean;
  liveVerified: boolean;
  credentialSource: FirebaseAdminCredentialSource;
  credentialMode: FirebaseAdminCredentialMode;
  environment: RuntimeEnvironment;
  firebaseAdminState: FirebaseAdminState;
  customTokenSigningAvailable: boolean;
  projectId: string | null;
  storageBucket: string | null;
  serviceAccountId: string | null;
  authReady: boolean;
  firestoreReady: boolean;
  storageReady: boolean;
  missingReason: string | null;
  liveProbe: FirebaseLiveProbeResult | null;
}

export interface SuperAdminCustomTokenResult {
  ok: true;
  customToken: string;
  uid: string;
}

export interface SuperAdminCustomTokenFailure {
  ok: false;
  statusCode: number;
  code: string;
  error: string;
}

export type CreateSuperAdminCustomTokenFn = (params: {
  uid: string;
  phoneE164: string;
  email: string;
  name: string;
}) => Promise<SuperAdminCustomTokenResult | SuperAdminCustomTokenFailure>;

export type RevokeFirebaseTokensFn = (uid: string) => Promise<void>;

export interface FirebaseAdminTestAdapters {
  fetchMetadata?: (metadataPath: string) => Promise<string | null>;
  initializeApp?: typeof initializeApp;
  getApps?: typeof getApps;
  credentialAdc?: typeof applicationDefault;
  credentialCert?: typeof cert;
  getAuth?: (app: App) => Auth;
  getFirestore?: (app: App, databaseId?: string) => Firestore;
  getStorage?: (app: App) => Storage;
}

let cachedAdminApp: App | null = null;
let cachedAdminAuth: Auth | null = null;
let cachedAdminAuthApp: App | null = null;
let cachedAdminFirestore: Firestore | null = null;
let cachedAdminFirestoreApp: App | null = null;
let cachedAdminStorage: Storage | null = null;
let cachedAdminStorageApp: App | null = null;
let cachedCredentialSource: FirebaseAdminCredentialSource = 'none';
let cachedServiceAccountId: string | null = null;
let cachedRuntimeProjectId: string | null = null;
let cachedAttachedServiceAccount: string | null = null;
let cachedInitError: string | null = null;
let cachedLiveProbe: FirebaseLiveProbeResult | null = null;
let lastCustomTokenSigningError: string | null = null;
let inFlightInitPromise: Promise<App | null> | null = null;
let inFlightLiveProbe: Promise<FirebaseLiveProbeResult> | null = null;
let testAdapters: FirebaseAdminTestAdapters | null = null;

function readConfiguredProjectId(): string {
  return (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCLOUD_PROJECT ||
    ''
  ).trim();
}

function resolveEffectiveProjectId(runtimeProjectId?: string | null): string {
  const configured = readConfiguredProjectId();
  if (configured) return configured;
  const fromRuntime = (runtimeProjectId ?? cachedRuntimeProjectId ?? '').trim();
  if (fromRuntime && !fromRuntime.startsWith('ais-')) {
    return fromRuntime;
  }
  return '';
}

function readConfiguredStorageBucket(projectId: string): string {
  const explicit = (
    process.env.FIREBASE_STORAGE_BUCKET ||
    process.env.VITE_FIREBASE_STORAGE_BUCKET ||
    ''
  ).trim();
  if (explicit) return explicit;
  return projectId ? `${projectId}.firebasestorage.app` : '';
}

function readConfiguredServiceAccountEmail(): string {
  return (
    process.env.FIREBASE_SERVICE_ACCOUNT_EMAIL ||
    process.env.FIREBASE_CLIENT_EMAIL ||
    cachedAttachedServiceAccount ||
    ''
  ).trim();
}

function readConfiguredFirestoreDatabaseId(): string {
  return (process.env.FIRESTORE_DATABASE_ID ?? '').trim() || '(default)';
}

function toCredentialMode(
  source: FirebaseAdminCredentialSource
): FirebaseAdminCredentialMode {
  return source === 'gcp-adc' ? 'adc' : source;
}

export function sanitizeDiagnosticText(raw: string): string {
  return raw
    .replace(/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g, '[REDACTED_KEY]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_TOKEN]')
    .replace(/(?:ya29\.|AIza)[A-Za-z0-9._-]{10,}/g, '[REDACTED_CREDENTIAL]')
    .replace(/(?:scrypt:)?[0-9a-f]{16,128}:[0-9a-f]{64,256}/gi, '[REDACTED_HASH]')
    .replace(/\b(password|passwd|secret|token)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

/**
 * Detects the actual runtime environment without assuming every container with K_SERVICE
 * has production gymflow-saas-prod Cloud Run credentials (AI Studio preview runs in a
 * sandboxed ais-* Cloud Run container without production IAM permissions).
 */
export function detectRuntimeEnvironment(): RuntimeEnvironment {
  const kService = (process.env.K_SERVICE ?? '').trim();
  const appUrl = (process.env.APP_URL ?? '').trim();
  const gcpProject = (process.env.GOOGLE_CLOUD_PROJECT ?? '').trim();
  const effectiveRuntimeProject =
    cachedLiveProbe?.runtimeProjectId ?? cachedRuntimeProjectId ?? '';
  const effectiveServiceAccount =
    cachedLiveProbe?.attachedServiceAccount ?? cachedAttachedServiceAccount ?? '';
  const isAiStudioPreview =
    process.env.AI_STUDIO === 'true' ||
    kService.startsWith('ais-') ||
    gcpProject.startsWith('ais-') ||
    /^https?:\/\/ais-(dev|pre)-/i.test(appUrl) ||
    effectiveServiceAccount.includes('ais-sandbox@') ||
    effectiveRuntimeProject.startsWith('ais-');

  if (isAiStudioPreview) {
    return 'ai-studio-preview';
  }
  if (kService || process.env.K_REVISION) {
    return 'cloud-run';
  }
  if (process.env.GAE_APPLICATION || process.env.GCE_METADATA_HOST) {
    return 'gcp-managed';
  }
  return 'local-development';
}

function isGcpManagedRuntime(): boolean {
  const env = detectRuntimeEnvironment();
  return env === 'cloud-run' || env === 'gcp-managed';
}

function parseServiceAccountJson(raw: string): ServiceAccount | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let jsonText = trimmed;
  if (!trimmed.startsWith('{')) {
    try {
      jsonText = Buffer.from(trimmed, 'base64').toString('utf8');
    } catch {
      return null;
    }
  }
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    const projectId =
      typeof parsed.project_id === 'string'
        ? parsed.project_id.trim()
        : typeof parsed.projectId === 'string'
          ? parsed.projectId.trim()
          : '';
    const clientEmail =
      typeof parsed.client_email === 'string'
        ? parsed.client_email.trim()
        : typeof parsed.clientEmail === 'string'
          ? parsed.clientEmail.trim()
          : '';
    const privateKeyRaw =
      typeof parsed.private_key === 'string'
        ? parsed.private_key
        : typeof parsed.privateKey === 'string'
          ? parsed.privateKey
          : '';
    const privateKey = privateKeyRaw.replace(/\\n/g, '\n').trim();
    if (!projectId || !clientEmail || !privateKey) return null;
    return {
      projectId,
      clientEmail,
      privateKey,
    };
  } catch {
    return null;
  }
}

/**
 * Credential resolution order:
 * 1. Explicit server-side service account env vars ONLY when explicitly provided.
 * 2. Preferred Cloud Run / GCP Application Default Credentials (`applicationDefault()`)
 *    using the attached runtime service account (zero downloaded JSON key files).
 * 3. In AI Studio preview or local development without credentials, fail closed with an
 *    accurate non-secret diagnostic message (never use sandbox ADC or browser client fallback).
 */
function resolveAdminCredential(): {
  source: FirebaseAdminCredentialSource;
  serviceAccount?: ServiceAccount;
  serviceAccountId?: string;
  useAdc?: boolean;
  error?: string;
} {
  const projectId = readConfiguredProjectId();
  const runtimeEnv = detectRuntimeEnvironment();

  const saJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '').trim();
  if (saJson) {
    const parsed = parseServiceAccountJson(saJson);
    if (!parsed) {
      return {
        source: 'none',
        error:
          'FIREBASE_SERVICE_ACCOUNT_JSON is set but could not be parsed as a valid Firebase service account.',
      };
    }
    return {
      source: 'service-account-json',
      serviceAccount: parsed,
      serviceAccountId: parsed.clientEmail,
    };
  }

  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL ?? '').trim();
  const privateKeyRaw = (process.env.FIREBASE_PRIVATE_KEY ?? '').trim();
  if (Boolean(clientEmail) !== Boolean(privateKeyRaw)) {
    return {
      source: 'none',
      error:
        'Both FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY must be set together when using key-based credentials.',
    };
  }
  if (clientEmail && privateKeyRaw) {
    if (!projectId) {
      return {
        source: 'none',
        error:
          'FIREBASE_PROJECT_ID is required when using FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.',
      };
    }
    return {
      source: 'client-email-key',
      serviceAccount: {
        projectId,
        clientEmail,
        privateKey: privateKeyRaw.replace(/\\n/g, '\n'),
      },
      serviceAccountId: clientEmail,
    };
  }

  const gacPath = (process.env.GOOGLE_APPLICATION_CREDENTIALS ?? '').trim();
  if (gacPath) {
    try {
      if (!fs.existsSync(gacPath)) {
        return {
          source: 'none',
          error: 'GOOGLE_APPLICATION_CREDENTIALS points to a file that does not exist.',
        };
      }
      const fileRaw = fs.readFileSync(gacPath, 'utf8');
      const parsed = parseServiceAccountJson(fileRaw);
      if (!parsed) {
        return {
          source: 'none',
          error:
            'GOOGLE_APPLICATION_CREDENTIALS file is not a valid Firebase service account JSON.',
        };
      }
      return {
        source: 'google-application-credentials',
        serviceAccount: parsed,
        serviceAccountId: parsed.clientEmail,
      };
    } catch {
      return {
        source: 'none',
        error: 'Unable to read GOOGLE_APPLICATION_CREDENTIALS file.',
      };
    }
  }

  // Preferred production Cloud Run path: attached runtime service account via ADC
  if (isGcpManagedRuntime()) {
    const effectiveProjectId = resolveEffectiveProjectId();
    if (!effectiveProjectId) {
      return {
        source: 'none',
        error:
          'FIREBASE_PROJECT_ID is not configured and GCP metadata project ID is not yet available for Cloud Run ADC initialization.',
      };
    }
    const saEmail = readConfiguredServiceAccountEmail();
    return {
      source: 'gcp-adc',
      useAdc: true,
      ...(saEmail ? { serviceAccountId: saEmail } : {}),
    };
  }

  if (runtimeEnv === 'ai-studio-preview') {
    return {
      source: 'none',
      error:
        'AI Studio preview does not hold production Cloud Run credentials for gymflow-saas-prod. Live Firebase Admin verification must be performed after deployment in the authorized Cloud Run environment.',
    };
  }

  return {
    source: 'none',
    error:
      'Firebase Admin SDK is not initialized in this environment. Production uses Cloud Run Application Default Credentials attached to the gymflow-saas-prod runtime service account.',
  };
}

export function setFirebaseAdminTestAdaptersForTests(
  adapters: FirebaseAdminTestAdapters | null
): void {
  testAdapters = adapters;
}

export function resetFirebaseAdminCacheForTests(): void {
  cachedAdminApp = null;
  cachedAdminAuth = null;
  cachedAdminAuthApp = null;
  cachedAdminFirestore = null;
  cachedAdminFirestoreApp = null;
  cachedAdminStorage = null;
  cachedAdminStorageApp = null;
  cachedCredentialSource = 'none';
  cachedServiceAccountId = null;
  cachedRuntimeProjectId = null;
  cachedAttachedServiceAccount = null;
  cachedInitError = null;
  cachedLiveProbe = null;
  lastCustomTokenSigningError = null;
  inFlightInitPromise = null;
  inFlightLiveProbe = null;
  testAdapters = null;
}

function getDefaultExistingApp(): App | null {
  const listApps = testAdapters?.getApps ?? getApps;
  const apps = listApps();
  const existingDefault = apps.find((candidate) => candidate.name === '[DEFAULT]');
  return existingDefault ?? null;
}

function adoptExistingDefaultApp(existingDefault: App): App | null {
  const configuredProjectId = resolveEffectiveProjectId();
  const appProjectId =
    typeof existingDefault.options?.projectId === 'string'
      ? existingDefault.options.projectId.trim()
      : '';

  if (configuredProjectId && appProjectId && appProjectId !== configuredProjectId) {
    cachedAdminApp = null;
    cachedCredentialSource = 'none';
    cachedServiceAccountId = null;
    cachedInitError = `Existing Firebase Admin app project (${appProjectId}) does not match configured FIREBASE_PROJECT_ID (${configuredProjectId}).`;
    return null;
  }

  cachedAdminApp = existingDefault;
  if (cachedCredentialSource === 'none') {
    const resolved = resolveAdminCredential();
    cachedCredentialSource = resolved.source;
    cachedServiceAccountId = resolved.serviceAccountId ?? null;
  }
  cachedInitError = null;
  return cachedAdminApp;
}

/**
 * Synchronously returns or initializes the single default Firebase Admin App instance.
 * Safe across repeated calls, cold starts, and existing named Firebase apps.
 * Never permanently locks out retries if a transient initialization error occurred.
 */
export function getFirebaseAdminApp(): App | null {
  if (cachedAdminApp) return cachedAdminApp;

  const existingDefault = getDefaultExistingApp();
  if (existingDefault) {
    return adoptExistingDefaultApp(existingDefault);
  }

  const configuredProjectId = resolveEffectiveProjectId();
  const resolved = resolveAdminCredential();
  if (resolved.source === 'none') {
    cachedCredentialSource = 'none';
    cachedServiceAccountId = null;
    cachedInitError =
      resolved.error ?? 'Firebase Admin SDK is not initialized.';
    return null;
  }

  const resolvedProjectId = resolved.serviceAccount?.projectId || configuredProjectId;
  if (!resolvedProjectId) {
    cachedCredentialSource = 'none';
    cachedServiceAccountId = null;
    cachedInitError = 'FIREBASE_PROJECT_ID is not configured.';
    return null;
  }

  if (
    configuredProjectId &&
    resolved.serviceAccount?.projectId &&
    resolved.serviceAccount.projectId !== configuredProjectId
  ) {
    cachedCredentialSource = 'none';
    cachedServiceAccountId = null;
    cachedInitError = `Firebase Admin service account project (${resolved.serviceAccount.projectId}) does not match configured FIREBASE_PROJECT_ID (${configuredProjectId}).`;
    return null;
  }

  if (
    resolved.source === 'gcp-adc' &&
    cachedRuntimeProjectId &&
    resolvedProjectId !== cachedRuntimeProjectId
  ) {
    cachedCredentialSource = 'none';
    cachedServiceAccountId = null;
    cachedInitError = `Runtime GCP project (${cachedRuntimeProjectId}) does not match configured Firebase project (${resolvedProjectId}).`;
    return null;
  }

  const storageBucket = readConfiguredStorageBucket(resolvedProjectId);
  const initFn = testAdapters?.initializeApp ?? initializeApp;
  const certFn = testAdapters?.credentialCert ?? cert;
  const adcFn = testAdapters?.credentialAdc ?? applicationDefault;

  try {
    const credential = resolved.serviceAccount
      ? certFn(resolved.serviceAccount)
      : adcFn();

    cachedAdminApp = initFn({
      credential,
      projectId: resolvedProjectId,
      ...(resolved.serviceAccountId
        ? { serviceAccountId: resolved.serviceAccountId }
        : {}),
      ...(storageBucket ? { storageBucket } : {}),
    });
    cachedCredentialSource = resolved.source;
    cachedServiceAccountId = resolved.serviceAccountId ?? null;
    cachedInitError = null;
    return cachedAdminApp;
  } catch (err) {
    // Handle concurrent cold-start initialization race cleanly
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    if (code === 'app/duplicate-app') {
      const concurrentApp = getDefaultExistingApp();
      if (concurrentApp) {
        return adoptExistingDefaultApp(concurrentApp);
      }
    }
    cachedAdminApp = null;
    cachedCredentialSource = 'none';
    cachedServiceAccountId = null;
    cachedInitError =
      err instanceof Error
        ? `Firebase Admin initialization failed: ${sanitizeDiagnosticText(err.message)}`
        : 'Firebase Admin initialization failed.';
    return null;
  }
}

/**
 * Single-flight async initialization helper for Cloud Run cold starts.
 * Discovers GCP metadata project ID and attached runtime service account before
 * attempting ADC initialization, while coalescing concurrent callers onto one promise.
 */
export async function ensureFirebaseAdminInitialized(): Promise<App | null> {
  if (cachedAdminApp) return cachedAdminApp;
  if (inFlightInitPromise) return inFlightInitPromise;

  const task = (async (): Promise<App | null> => {
    if (isGcpManagedRuntime()) {
      const [runtimeProjectId, attachedServiceAccount] = await Promise.all([
        fetchMetadataString('project/project-id'),
        fetchMetadataString('instance/service-accounts/default/email'),
      ]);
      if (runtimeProjectId) {
        cachedRuntimeProjectId = runtimeProjectId;
      }
      if (attachedServiceAccount) {
        cachedAttachedServiceAccount = attachedServiceAccount;
      }
    }
    return getFirebaseAdminApp();
  })();

  inFlightInitPromise = task;
  try {
    return await task;
  } finally {
    if (inFlightInitPromise === task) {
      inFlightInitPromise = null;
    }
  }
}

export function getFirebaseAdminAuth(): Auth | null {
  const app = getFirebaseAdminApp();
  if (!app) return null;
  if (cachedAdminAuth && cachedAdminAuthApp === app) {
    return cachedAdminAuth;
  }
  try {
    const authFn = testAdapters?.getAuth ?? getAuth;
    cachedAdminAuth = authFn(app);
    cachedAdminAuthApp = app;
    return cachedAdminAuth;
  } catch {
    return null;
  }
}

export function getFirebaseAdminFirestore(): Firestore | null {
  const app = getFirebaseAdminApp();
  if (!app) return null;
  if (cachedAdminFirestore && cachedAdminFirestoreApp === app) {
    return cachedAdminFirestore;
  }
  try {
    const firestoreFn = testAdapters?.getFirestore ?? getFirestore;
    const databaseId = readConfiguredFirestoreDatabaseId();
    // Target the existing default database (`(default)` in firebase.json) unless explicitly overridden
    cachedAdminFirestore =
      databaseId === '(default)' ? firestoreFn(app) : firestoreFn(app, databaseId);
    cachedAdminFirestoreApp = app;
    return cachedAdminFirestore;
  } catch {
    return null;
  }
}

export function getFirebaseAdminStorage(): Storage | null {
  const app = getFirebaseAdminApp();
  if (!app) return null;
  if (cachedAdminStorage && cachedAdminStorageApp === app) {
    return cachedAdminStorage;
  }
  try {
    const storageFn = testAdapters?.getStorage ?? getStorage;
    cachedAdminStorage = storageFn(app);
    cachedAdminStorageApp = app;
    return cachedAdminStorage;
  } catch {
    return null;
  }
}

async function fetchMetadataString(metadataPath: string): Promise<string | null> {
  if (testAdapters?.fetchMetadata) {
    return testAdapters.fetchMetadata(metadataPath);
  }
  if (!isGcpManagedRuntime()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(
      `http://169.254.169.254/computeMetadata/v1/${metadataPath}`,
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: controller.signal,
      }
    );
    if (!res.ok) return null;
    const text = (await res.text()).trim();
    return text || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Performs strictly non-destructive, read-only live probes against Firebase Auth,
 * Cloud Firestore, and Firebase Storage for the configured project (`gymflow-saas-prod`).
 *
 * Security & Concurrency Guarantees:
 * - Single-flight coalescing prevents duplicate concurrent probes during cold starts.
 * - Discovers GCP metadata project ID / runtime service account BEFORE ADC initialization.
 * - NEVER mints a Firebase Custom Token as a diagnostic side effect.
 * - Uses strictly read-only `auth.listUsers(1)`, `saasPlans.limit(1).get()`, and `bucket.exists()`.
 * - Never writes or modifies production customer documents, and never logs secrets or tokens.
 */
export async function verifyFirebaseAdminLiveConnectivity(): Promise<FirebaseLiveProbeResult> {
  if (inFlightLiveProbe) {
    return inFlightLiveProbe;
  }

  const probeTask = (async (): Promise<FirebaseLiveProbeResult> => {
    const [runtimeProjectId, attachedServiceAccount] = await Promise.all([
      fetchMetadataString('project/project-id'),
      fetchMetadataString('instance/service-accounts/default/email'),
    ]);

    if (runtimeProjectId) {
      cachedRuntimeProjectId = runtimeProjectId;
    }
    if (attachedServiceAccount) {
      cachedAttachedServiceAccount = attachedServiceAccount;
    }

    const app = getFirebaseAdminApp();
    if (app && attachedServiceAccount && !cachedServiceAccountId && cachedCredentialSource === 'gcp-adc') {
      cachedServiceAccountId = attachedServiceAccount;
    }

    const targetProjectId =
      (app?.options?.projectId as string | undefined) ||
      resolveEffectiveProjectId(runtimeProjectId) ||
      null;

    const runtimeProjectMismatch = Boolean(
      cachedCredentialSource === 'gcp-adc' &&
        runtimeProjectId &&
        targetProjectId &&
        runtimeProjectId !== targetProjectId
    );

    let authCustomTokenOk = false;
    let authCustomTokenError: string | null = null;
    let firestoreReadOk = false;
    let firestoreReadError: string | null = null;
    let storageBucketOk = false;
    let storageBucketExists = false;
    let storageBucketError: string | null = null;

    const adminAuth = getFirebaseAdminAuth();
    if (!adminAuth) {
      authCustomTokenError =
        cachedInitError || 'Firebase Admin Auth SDK is not initialized.';
    } else if (runtimeProjectMismatch) {
      authCustomTokenError = `Runtime GCP project (${runtimeProjectId}) does not match configured Firebase project (${targetProjectId}).`;
    } else if (lastCustomTokenSigningError) {
      authCustomTokenError = lastCustomTokenSigningError;
    } else {
      try {
        // Read-only Firebase Auth Admin verification (does NOT mint a custom token as a side effect)
        await adminAuth.listUsers(1);
        const signingIdentityAvailable =
          cachedCredentialSource !== 'gcp-adc' ||
          Boolean(cachedServiceAccountId || attachedServiceAccount);
        if (signingIdentityAvailable) {
          authCustomTokenOk = true;
        } else {
          authCustomTokenError =
            'Firebase Admin Auth is reachable, but no runtime service account identity is available for IAM custom-token signing.';
        }
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code ?? '')
            : '';
        const msg = sanitizeDiagnosticText(
          err instanceof Error ? err.message : 'Firebase Admin Auth verification failed.'
        );
        authCustomTokenError = code ? `${code}: ${msg}` : msg;
      }
    }

    const db = getFirebaseAdminFirestore();
    if (!db) {
      firestoreReadError =
        cachedInitError || 'Firebase Admin Firestore SDK is not initialized.';
    } else if (runtimeProjectMismatch) {
      firestoreReadError = `Runtime GCP project (${runtimeProjectId}) does not match configured Firebase project (${targetProjectId}).`;
    } else {
      try {
        await db.collection('saasPlans').limit(1).get();
        firestoreReadOk = true;
      } catch (err) {
        const mapped = mapFirestoreAdminError(err);
        const rawMsg = sanitizeDiagnosticText(err instanceof Error ? err.message : '');
        firestoreReadError = `${mapped.code}: ${rawMsg || mapped.error}`;
      }
    }

    const storage = getFirebaseAdminStorage();
    if (!storage) {
      storageBucketError =
        cachedInitError || 'Firebase Admin Storage SDK is not initialized.';
    } else if (runtimeProjectMismatch) {
      storageBucketError = `Runtime GCP project (${runtimeProjectId}) does not match configured Firebase project (${targetProjectId}).`;
    } else {
      try {
        const [exists] = await storage.bucket().exists();
        storageBucketExists = Boolean(exists);
        storageBucketOk = storageBucketExists;
        if (!storageBucketExists) {
          storageBucketError =
            'Storage bucket does not exist or the attached service account lacks storage.buckets.get permission.';
        }
      } catch (err) {
        const msg = sanitizeDiagnosticText(
          err instanceof Error ? err.message : 'Storage bucket check failed.'
        );
        storageBucketError = msg;
      }
    }

    cachedLiveProbe = {
      checkedAt: new Date().toISOString(),
      runtimeProjectId,
      attachedServiceAccount,
      runtimeProjectMismatch,
      authCustomTokenOk,
      authCustomTokenError,
      firestoreReadOk,
      firestoreReadError,
      storageBucketOk,
      storageBucketExists,
      storageBucketError,
    };

    return cachedLiveProbe;
  })();

  inFlightLiveProbe = probeTask;
  try {
    return await probeTask;
  } finally {
    if (inFlightLiveProbe === probeTask) {
      inFlightLiveProbe = null;
    }
  }
}

export function computeAuthReadinessStatus(params: {
  adminStatus: FirebaseAdminStatus;
  superAdminPasswordConfigured: boolean;
  authMethod?: 'FIREBASE_PHONE_OTP' | 'PASSWORD_CUSTOM_TOKEN';
}): AuthReadinessStatus {
  const { adminStatus, superAdminPasswordConfigured, authMethod } = params;
  if (!adminStatus.sdkInitialized) {
    return adminStatus.environment === 'ai-studio-preview'
      ? 'preview-not-ready'
      : 'firebase-admin-not-initialized';
  }
  if (authMethod === 'FIREBASE_PHONE_OTP') {
    return 'ready';
  }
  if (!adminStatus.customTokenSigningAvailable) {
    return 'token-signing-unavailable';
  }
  if (!superAdminPasswordConfigured) {
    return 'pending-password-provisioning';
  }
  return 'ready';
}

export function getFirebaseAdminStatus(): FirebaseAdminStatus {
  const app = getFirebaseAdminApp();
  const environment = detectRuntimeEnvironment();
  const projectId = resolveEffectiveProjectId() || null;
  const storageBucket = projectId ? readConfiguredStorageBucket(projectId) : null;

  if (!app) {
    return {
      configured: false,
      sdkInitialized: false,
      firebaseAdminInitialized: false,
      liveVerified: false,
      credentialSource: 'none',
      credentialMode: 'none',
      environment,
      firebaseAdminState: 'not-initialized',
      customTokenSigningAvailable: false,
      projectId,
      storageBucket,
      serviceAccountId: null,
      authReady: false,
      firestoreReady: false,
      storageReady: false,
      missingReason: cachedInitError,
      liveProbe: cachedLiveProbe,
    };
  }

  const probe = cachedLiveProbe;
  const liveVerified = Boolean(
    probe &&
      probe.authCustomTokenOk &&
      probe.firestoreReadOk &&
      !probe.runtimeProjectMismatch &&
      !lastCustomTokenSigningError
  );
  const authReady = Boolean(probe && probe.authCustomTokenOk && !lastCustomTokenSigningError);
  const firestoreReady = probe ? probe.firestoreReadOk : false;
  const storageReady = probe ? probe.storageBucketOk : false;

  const customTokenSigningAvailable = Boolean(
    !lastCustomTokenSigningError &&
      !(probe && probe.runtimeProjectMismatch) &&
      (probe ? probe.authCustomTokenOk : cachedCredentialSource !== 'none')
  );

  const firebaseAdminState: FirebaseAdminState = customTokenSigningAvailable
    ? 'initialized'
    : 'token-signing-unavailable';

  let missingReason = cachedInitError;
  if (!missingReason && lastCustomTokenSigningError) {
    missingReason = lastCustomTokenSigningError;
  }
  if (!missingReason && probe && !liveVerified) {
    const reasons: string[] = [];
    if (probe.runtimeProjectMismatch) {
      reasons.push(
        `Attached runtime project (${probe.runtimeProjectId ?? 'unknown'}) does not match ${projectId}.`
      );
    }
    if (!probe.authCustomTokenOk && probe.authCustomTokenError) {
      reasons.push(`Auth: ${probe.authCustomTokenError}`);
    }
    if (!probe.firestoreReadOk && probe.firestoreReadError) {
      reasons.push(`Firestore: ${probe.firestoreReadError}`);
    }
    missingReason =
      reasons.join(' | ') || 'Live Firebase verification has not succeeded.';
  }

  return {
    configured: liveVerified,
    sdkInitialized: true,
    firebaseAdminInitialized: true,
    liveVerified,
    credentialSource: cachedCredentialSource,
    credentialMode: toCredentialMode(cachedCredentialSource),
    environment,
    firebaseAdminState,
    customTokenSigningAvailable,
    projectId: (app.options.projectId as string | undefined) ?? projectId,
    storageBucket: (app.options.storageBucket as string | undefined) ?? storageBucket,
    serviceAccountId: cachedServiceAccountId,
    authReady,
    firestoreReady,
    storageReady,
    missingReason,
    liveProbe: probe,
  };
}

/**
 * Mints a Firebase Custom Auth token strictly for the single authorized Super Admin UID.
 * Never logs credentials, private keys, or tokens. Fails closed (503) with a safe generic
 * client error if Firebase Admin SDK is unavailable or custom-token signing fails.
 */
export async function createSuperAdminCustomToken(params: {
  uid: string;
  phoneE164: string;
  email: string;
  name: string;
}): Promise<SuperAdminCustomTokenResult | SuperAdminCustomTokenFailure> {
  const adminAuth = getFirebaseAdminAuth();
  if (!adminAuth) {
    const status = getFirebaseAdminStatus();
    console.error('[GymFlow FirebaseAdmin] Super Admin custom token requested while Admin SDK is uninitialized:', {
      environment: status.environment,
      projectId: status.projectId,
      credentialMode: status.credentialMode,
    });
    return {
      ok: false,
      statusCode: 503,
      code: 'FIREBASE_ADMIN_NOT_CONFIGURED',
      error:
        status.environment === 'ai-studio-preview'
          ? 'Firebase Admin is not initialized in this preview environment. Super Admin sign-in must be verified in the deployed Cloud Run environment.'
          : 'Firebase Admin is not initialized on the server. Please contact your platform administrator.',
    };
  }

  try {
    // Ensure the authorized Super Admin Firebase user record exists without modifying unrelated users
    try {
      await adminAuth.getUser(params.uid);
    } catch (lookupErr) {
      const code =
        typeof lookupErr === 'object' && lookupErr !== null && 'code' in lookupErr
          ? String((lookupErr as { code?: unknown }).code ?? '')
          : '';
      if (code === 'auth/user-not-found') {
        await adminAuth.createUser({
          uid: params.uid,
          displayName: params.name,
          phoneNumber: params.phoneE164,
          email: params.email,
          disabled: false,
        });
      } else {
        throw lookupErr;
      }
    }

    // Persist authoritative custom user claims on the Super Admin record so
    // `request.auth.token.role == 'SUPER_ADMIN'` remains valid both on initial
    // signInWithCustomToken() and across all subsequent ID token refreshes.
    await adminAuth.setCustomUserClaims(params.uid, {
      role: 'SUPER_ADMIN',
      authMethod: 'password',
    });

    const customToken = await adminAuth.createCustomToken(params.uid, {
      role: 'SUPER_ADMIN',
      authMethod: 'password',
    });

    lastCustomTokenSigningError = null;

    return {
      ok: true,
      customToken,
      uid: params.uid,
    };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : 'UNKNOWN';
    const safeSummary = sanitizeDiagnosticText(
      err instanceof Error ? err.message : 'Custom token signing failed.'
    );
    lastCustomTokenSigningError = `Custom token signing unavailable (${code})`;

    // Record detailed diagnostic context in server logs WITHOUT exposing credentials, keys, or tokens
    console.error('[GymFlow FirebaseAdmin] Super Admin custom token signing failed:', {
      code,
      summary: safeSummary,
      environment: detectRuntimeEnvironment(),
      projectId: readConfiguredProjectId() || null,
      credentialMode: toCredentialMode(cachedCredentialSource),
      hasServiceAccountId: Boolean(cachedServiceAccountId),
    });

    if (
      code === 'auth/insufficient-permission' ||
      code === 'app/invalid-credential'
    ) {
      return {
        ok: false,
        statusCode: 503,
        code: 'FIREBASE_ADMIN_PERMISSION_DENIED',
        error:
          'Unable to complete Super Admin sign-in right now because Firebase authentication token signing is unavailable. Please contact your platform administrator.',
      };
    }
    return {
      ok: false,
      statusCode: 503,
      code: 'FIREBASE_CUSTOM_TOKEN_ERROR',
      error:
        'Unable to complete Super Admin sign-in right now because Firebase authentication token signing failed. Please try again or contact your platform administrator.',
    };
  }
}

export async function revokeFirebaseAdminUserTokens(uid: string): Promise<void> {
  const adminAuth = getFirebaseAdminAuth();
  if (!adminAuth || !uid.trim()) return;
  try {
    await adminAuth.revokeRefreshTokens(uid.trim());
  } catch {
    // Best-effort Firebase refresh-token revocation; shared server revocation epoch enforces immediate invalidation
  }
}

export interface MappedFirestoreError {
  statusCode: number;
  code:
    | 'FIRESTORE_PERMISSION_DENIED'
    | 'FIRESTORE_UNAUTHENTICATED'
    | 'FIRESTORE_UNAVAILABLE'
    | 'FIRESTORE_NOT_CONFIGURED'
    | 'FIRESTORE_CONFLICT_STALE_WRITE'
    | 'FIRESTORE_DOCUMENT_TOO_LARGE'
    | 'FIRESTORE_ERROR';
  error: string;
}

export function mapFirestoreAdminError(err: unknown): MappedFirestoreError {
  const rawCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const rawMessage = err instanceof Error ? err.message : '';

  if (
    rawCode === '7' ||
    rawCode === 'permission-denied' ||
    /PERMISSION_DENIED/i.test(rawMessage)
  ) {
    return {
      statusCode: 403,
      code: 'FIRESTORE_PERMISSION_DENIED',
      error:
        'Firestore permission denied. Verify Cloud Firestore API is enabled and the attached service account has roles/datastore.user on gymflow-saas-prod.',
    };
  }
  if (
    rawCode === '16' ||
    rawCode === 'unauthenticated' ||
    /UNAUTHENTICATED/i.test(rawMessage)
  ) {
    return {
      statusCode: 401,
      code: 'FIRESTORE_UNAUTHENTICATED',
      error: 'Firebase authentication credentials are invalid or expired.',
    };
  }
  if (
    rawCode === '5' ||
    rawCode === 'not-found' ||
    /NOT_FOUND/i.test(rawMessage)
  ) {
    return {
      statusCode: 503,
      code: 'FIRESTORE_UNAVAILABLE',
      error:
        'Cloud Firestore database (default) was not found for gymflow-saas-prod. Verify Firestore is created in the Firebase Console.',
    };
  }
  if (
    rawCode === '9' ||
    rawCode === 'failed-precondition' ||
    /FAILED_PRECONDITION/i.test(rawMessage)
  ) {
    return {
      statusCode: 503,
      code: 'FIRESTORE_UNAVAILABLE',
      error:
        'Cloud Firestore returned a precondition error. Confirm the Cloud Firestore API is enabled and required indexes exist on gymflow-saas-prod.',
    };
  }
  if (
    rawCode === '8' ||
    rawCode === 'resource-exhausted' ||
    /RESOURCE_EXHAUSTED/i.test(rawMessage)
  ) {
    return {
      statusCode: 503,
      code: 'FIRESTORE_UNAVAILABLE',
      error:
        'Cloud Firestore quota or rate limit was temporarily reached. Please retry shortly.',
    };
  }
  if (
    rawCode === '14' ||
    rawCode === 'unavailable' ||
    /UNAVAILABLE|DEADLINE_EXCEEDED/i.test(rawMessage)
  ) {
    return {
      statusCode: 503,
      code: 'FIRESTORE_UNAVAILABLE',
      error:
        'Unable to reach Cloud Firestore right now. Please check your connection and try again.',
    };
  }
  return {
    statusCode: 500,
    code: 'FIRESTORE_ERROR',
    error: 'A Firestore storage error occurred. Please try again.',
  };
}

export type SuperAdminPhoneOtpDispatchResult =
  | { ok: true; sessionInfo: string }
  | { ok: false; statusCode: number; code: string; error: string };

export type SuperAdminPhoneOtpConfirmResult =
  | { ok: true; idToken: string }
  | { ok: false; statusCode: number; code: string; error: string };

export type SendSuperAdminPhoneOtpFn = (params: {
  phoneNumberE164: string;
  recaptchaToken: string;
}) => Promise<SuperAdminPhoneOtpDispatchResult>;

export type VerifySuperAdminPhoneOtpFn = (params: {
  sessionInfo: string;
  code: string;
}) => Promise<SuperAdminPhoneOtpConfirmResult>;

/**
 * Resolves the Firebase Web API key on the server for calling Identity Toolkit
 * Phone Auth REST endpoints (`accounts:sendVerificationCode` / `accounts:signInWithPhoneNumber`).
 * Never returned to clients or written to logs.
 */
export function resolveServerFirebaseWebApiKey(): string | null {
  const serverKey = (process.env.FIREBASE_WEB_API_KEY ?? '').trim();
  if (serverKey) return serverKey;
  const fallbackViteKey = (process.env.VITE_FIREBASE_API_KEY ?? '').trim();
  if (fallbackViteKey) return fallbackViteKey;
  return null;
}

function buildIdentityToolkitUrl(
  action: 'sendVerificationCode' | 'signInWithPhoneNumber',
  apiKey: string
): string {
  const emulatorHost = (process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '').trim();
  if (
    emulatorHost &&
    process.env.NODE_ENV !== 'production' &&
    /^(127\.0\.0\.1|localhost):\d{2,5}$/.test(emulatorHost)
  ) {
    return `http://${emulatorHost}/identitytoolkit.googleapis.com/v1/accounts:${action}?key=${encodeURIComponent(apiKey)}`;
  }
  return `https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${encodeURIComponent(apiKey)}`;
}

function mapIdentityToolkitPhoneError(
  rawMessage: string,
  action: 'send' | 'verify'
): { statusCode: number; code: string; error: string } {
  const upper = rawMessage.toUpperCase();
  if (
    upper.includes('CAPTCHA_CHECK_FAILED') ||
    upper.includes('MISSING_RECAPTCHA_TOKEN') ||
    upper.includes('INVALID_APP_CREDENTIAL')
  ) {
    return {
      statusCode: 400,
      code: 'CAPTCHA_CHECK_FAILED',
      error: 'Verification check failed. Please retry sending the OTP.',
    };
  }
  if (upper.includes('TOO_MANY_ATTEMPTS_TRY_LATER') || upper.includes('QUOTA_EXCEEDED')) {
    return {
      statusCode: 429,
      code: 'TOO_MANY_REQUESTS',
      error: 'Too many OTP attempts right now. Please try again later.',
    };
  }
  if (upper.includes('INVALID_CODE')) {
    return {
      statusCode: 401,
      code: 'INVALID_VERIFICATION_CODE',
      error: 'The OTP code you entered is incorrect. Please check the SMS and try again.',
    };
  }
  if (upper.includes('SESSION_EXPIRED') || upper.includes('CODE_EXPIRED')) {
    return {
      statusCode: 401,
      code: 'OTP_SESSION_EXPIRED',
      error: 'This OTP has expired. Please request a new verification code.',
    };
  }
  if (upper.includes('OPERATION_NOT_ALLOWED')) {
    if (upper.includes('REGION') || /SMS UNABLE TO BE SENT/i.test(rawMessage)) {
      return {
        statusCode: 403,
        code: 'SMS_REGION_BLOCKED',
        error:
          'SMS delivery is blocked for this region by Firebase SMS Region Policy. Enable the required region in Firebase Console.',
      };
    }
    return {
      statusCode: 503,
      code: 'PHONE_AUTH_DISABLED',
      error:
        'Phone Authentication is not enabled in Firebase Console for gymflow-saas-prod.',
    };
  }
  if (upper.includes('BILLING_NOT_ENABLED')) {
    return {
      statusCode: 503,
      code: 'OTP_DISPATCH_UNCONFIGURED',
      error: 'Firebase SMS delivery requires an active Blaze billing plan.',
    };
  }
  if (action === 'send') {
    return {
      statusCode: 502,
      code: 'OTP_SEND_FAILED',
      error: 'Unable to send OTP right now. Please retry.',
    };
  }
  return {
    statusCode: 401,
    code: 'OTP_VERIFY_FAILED',
    error: 'Unable to verify the OTP code. Please check the code and try again.',
  };
}

/**
 * Dispatches a Firebase Phone Authentication OTP exclusively on the server using the
 * privately configured authorized Super Admin phone number and client reCAPTCHA token.
 * Never logs or returns the phone number.
 */
export const dispatchSuperAdminPhoneOtp: SendSuperAdminPhoneOtpFn = async ({
  phoneNumberE164,
  recaptchaToken,
}) => {
  const apiKey = resolveServerFirebaseWebApiKey();
  if (!apiKey) {
    return {
      ok: false,
      statusCode: 503,
      code: 'OTP_DISPATCH_UNCONFIGURED',
      error:
        'Server OTP dispatch is not configured. Set FIREBASE_WEB_API_KEY on the backend service.',
    };
  }

  const cleanToken = recaptchaToken.trim();
  if (!cleanToken) {
    return {
      ok: false,
      statusCode: 400,
      code: 'CAPTCHA_CHECK_FAILED',
      error: 'Verification check is required before requesting an OTP.',
    };
  }

  const url = buildIdentityToolkitUrl('sendVerificationCode', apiKey);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phoneNumber: phoneNumberE164,
        recaptchaToken: cleanToken,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      sessionInfo?: unknown;
      error?: { message?: unknown };
    };
    if (!response.ok || typeof payload.sessionInfo !== 'string' || !payload.sessionInfo.trim()) {
      const errMsg =
        typeof payload.error?.message === 'string' ? payload.error.message : '';
      const mapped = mapIdentityToolkitPhoneError(errMsg, 'send');
      return { ok: false, ...mapped };
    }
    return {
      ok: true,
      sessionInfo: payload.sessionInfo.trim(),
    };
  } catch {
    return {
      ok: false,
      statusCode: 503,
      code: 'OTP_SEND_FAILED',
      error: 'Unable to reach Firebase Phone Authentication right now. Please try again.',
    };
  }
};

/**
 * Confirms a 6-digit Firebase Phone OTP server-side via Identity Toolkit and returns
 * only the verified Firebase ID token (never exposes the phone number to clients or logs).
 */
export const confirmSuperAdminPhoneOtp: VerifySuperAdminPhoneOtpFn = async ({
  sessionInfo,
  code,
}) => {
  const apiKey = resolveServerFirebaseWebApiKey();
  if (!apiKey) {
    return {
      ok: false,
      statusCode: 503,
      code: 'OTP_DISPATCH_UNCONFIGURED',
      error:
        'Server OTP verification is not configured. Set FIREBASE_WEB_API_KEY on the backend service.',
    };
  }

  const cleanSession = sessionInfo.trim();
  const cleanCode = code.replace(/\D/g, '');
  if (!cleanSession || !/^\d{6}$/.test(cleanCode)) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_VERIFICATION_CODE',
      error: 'Please enter a valid 6-digit verification code.',
    };
  }

  const url = buildIdentityToolkitUrl('signInWithPhoneNumber', apiKey);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionInfo: cleanSession,
        code: cleanCode,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      idToken?: unknown;
      error?: { message?: unknown };
    };
    if (!response.ok || typeof payload.idToken !== 'string' || !payload.idToken.trim()) {
      const errMsg =
        typeof payload.error?.message === 'string' ? payload.error.message : '';
      const mapped = mapIdentityToolkitPhoneError(errMsg, 'verify');
      return { ok: false, ...mapped };
    }
    return {
      ok: true,
      idToken: payload.idToken.trim(),
    };
  } catch {
    return {
      ok: false,
      statusCode: 503,
      code: 'OTP_VERIFY_FAILED',
      error: 'Unable to reach Firebase Phone Authentication right now. Please try again.',
    };
  }
};

