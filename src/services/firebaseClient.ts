import {
  getApp,
  getApps,
  initializeApp,
  type FirebaseApp,
  type FirebaseOptions,
} from 'firebase/app';
import {
  browserLocalPersistence,
  connectAuthEmulator,
  getAuth,
  setPersistence,
  type Auth,
} from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';
import {
  getAnalytics,
  isSupported as isAnalyticsSupported,
  type Analytics,
} from 'firebase/analytics';

/**
 * Centralized Firebase Client Singleton for GymFlow.
 *
 * Guarantees:
 * - Single FirebaseApp instance across the entire application (`getApps().length > 0 ? getApp() : initializeApp(config)`).
 * - Single Auth instance with `browserLocalPersistence` for persistent Super Admin, Gym Owner, and Member sessions.
 * - Lazy Firestore and optional browser Analytics singletons bound to the exact same FirebaseApp.
 * - Reads public Firebase Web SDK configuration exclusively from `VITE_FIREBASE_*` environment variables
 *   (with optional fallback to a root `firebase-applet-config.json` if present).
 * - Never exposes Firebase Admin SDK credentials or service-account keys in client code.
 */

export interface FirebaseWebConfig extends FirebaseOptions {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
}

const optionalAppletConfigModules: Record<
  string,
  { default?: Partial<FirebaseWebConfig> }
> =
  typeof import.meta.glob === 'function'
    ? import.meta.glob<{ default?: Partial<FirebaseWebConfig> }>(
        '/firebase-applet-config.json',
        { eager: true }
      )
    : {};

function readEnv(key: string): string {
  const env = (import.meta.env ?? {}) as Record<string, string | undefined>;
  return (env[key] ?? '').trim();
}

function readAppletConfigFile(): FirebaseWebConfig | null {
  const mod = optionalAppletConfigModules['/firebase-applet-config.json'];
  const raw = mod?.default;
  if (!raw) return null;
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
  const authDomain =
    typeof raw.authDomain === 'string' ? raw.authDomain.trim() : '';
  const projectId =
    typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
  const appId = typeof raw.appId === 'string' ? raw.appId.trim() : '';
  if (!apiKey || !authDomain || !projectId || !appId) return null;
  if (projectId === 'remixed-project-id') return null;

  const storageBucket =
    typeof raw.storageBucket === 'string' ? raw.storageBucket.trim() : '';
  const messagingSenderId =
    typeof raw.messagingSenderId === 'string'
      ? raw.messagingSenderId.trim()
      : '';
  const measurementId =
    typeof raw.measurementId === 'string' ? raw.measurementId.trim() : '';

  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    ...(measurementId ? { measurementId } : {}),
  };
}

export function resolveFirebaseWebConfig(): {
  config: FirebaseWebConfig;
  source: 'env' | 'applet-config';
} | null {
  const apiKey = readEnv('VITE_FIREBASE_API_KEY');
  const authDomain = readEnv('VITE_FIREBASE_AUTH_DOMAIN');
  const projectId = readEnv('VITE_FIREBASE_PROJECT_ID');
  const appId = readEnv('VITE_FIREBASE_APP_ID');

  if (apiKey && authDomain && projectId && appId) {
    const storageBucket = readEnv('VITE_FIREBASE_STORAGE_BUCKET');
    const messagingSenderId = readEnv('VITE_FIREBASE_MESSAGING_SENDER_ID');
    const measurementId = readEnv('VITE_FIREBASE_MEASUREMENT_ID');

    return {
      config: {
        apiKey,
        authDomain,
        projectId,
        appId,
        ...(storageBucket ? { storageBucket } : {}),
        ...(messagingSenderId ? { messagingSenderId } : {}),
        ...(measurementId ? { measurementId } : {}),
      },
      source: 'env',
    };
  }

  const appletConfig = readAppletConfigFile();
  if (appletConfig) {
    return {
      config: appletConfig,
      source: 'applet-config',
    };
  }

  return null;
}

export function isFirebaseConfigured(): boolean {
  return resolveFirebaseWebConfig() !== null;
}

export function getFirebaseConfigurationDiagnostics(): {
  configured: boolean;
  source: 'env' | 'applet-config' | 'none';
  projectId: string | null;
  authDomain: string | null;
  storageBucket: string | null;
  messagingSenderId: string | null;
  hasMeasurementId: boolean;
  missingKeys: string[];
} {
  const resolved = resolveFirebaseWebConfig();
  if (resolved) {
    return {
      configured: true,
      source: resolved.source,
      projectId: resolved.config.projectId,
      authDomain: resolved.config.authDomain,
      storageBucket: resolved.config.storageBucket ?? null,
      messagingSenderId: resolved.config.messagingSenderId ?? null,
      hasMeasurementId: Boolean(resolved.config.measurementId),
      missingKeys: [],
    };
  }

  const missingKeys: string[] = [];
  if (!readEnv('VITE_FIREBASE_API_KEY')) missingKeys.push('VITE_FIREBASE_API_KEY');
  if (!readEnv('VITE_FIREBASE_AUTH_DOMAIN'))
    missingKeys.push('VITE_FIREBASE_AUTH_DOMAIN');
  if (!readEnv('VITE_FIREBASE_PROJECT_ID'))
    missingKeys.push('VITE_FIREBASE_PROJECT_ID');
  if (!readEnv('VITE_FIREBASE_APP_ID')) missingKeys.push('VITE_FIREBASE_APP_ID');

  return {
    configured: false,
    source: 'none',
    projectId: null,
    authDomain: null,
    storageBucket: null,
    messagingSenderId: null,
    hasMeasurementId: false,
    missingKeys,
  };
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let cachedStorage: FirebaseStorage | null = null;
let cachedAnalytics: Analytics | null = null;
let emulatorConnected = false;

export function getFirebaseApp(): FirebaseApp {
  if (cachedApp) return cachedApp;

  const resolved = resolveFirebaseWebConfig();
  if (!resolved) {
    const err = new Error('FIREBASE_NOT_CONFIGURED');
    (err as Error & { code?: string }).code = 'auth/configuration-not-found';
    throw err;
  }

  const app: FirebaseApp =
    getApps().length > 0 ? getApp() : initializeApp(resolved.config);
  cachedApp = app;
  return app;
}

export function getFirebaseAuth(): Auth {
  if (cachedAuth) return cachedAuth;

  const app = getFirebaseApp();
  const auth = getAuth(app);
  void setPersistence(auth, browserLocalPersistence).catch(() => {
    // Fallback gracefully if browser restricts IndexedDB/local persistence
  });

  const emulatorHost = readEnv('VITE_FIREBASE_AUTH_EMULATOR_HOST');
  if (emulatorHost && import.meta.env.DEV && !emulatorConnected) {
    const emulatorUrl = emulatorHost.startsWith('http')
      ? emulatorHost
      : `http://${emulatorHost}`;
    connectAuthEmulator(auth, emulatorUrl, { disableWarnings: true });
    emulatorConnected = true;
  }

  cachedAuth = auth;
  return auth;
}

export function getFirebaseDb(): Firestore {
  if (cachedDb) return cachedDb;
  const app = getFirebaseApp();
  cachedDb = getFirestore(app);
  return cachedDb;
}

export function getFirebaseStorage(): FirebaseStorage {
  if (cachedStorage) return cachedStorage;
  const app = getFirebaseApp();
  cachedStorage = getStorage(app);
  return cachedStorage;
}

export function mapFirestoreClientError(err: unknown): {
  code: string;
  message: string;
} {
  const rawCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '').toLowerCase()
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');

  if (rawCode.includes('permission-denied')) {
    return {
      code: 'FIRESTORE_PERMISSION_DENIED',
      message:
        'Firestore access was denied by security rules. Please verify your signed-in role and Firestore rules.',
    };
  }
  if (rawCode.includes('unauthenticated')) {
    return {
      code: 'FIRESTORE_UNAUTHENTICATED',
      message: 'Your Firebase session is missing or expired. Please sign in again.',
    };
  }
  if (rawCode.includes('unavailable') || rawCode.includes('deadline-exceeded')) {
    return {
      code: 'FIRESTORE_UNAVAILABLE',
      message: 'Unable to reach Cloud Firestore right now. Please check your connection and retry.',
    };
  }
  if (rawCode.includes('failed-precondition')) {
    return {
      code: 'FIRESTORE_INDEX_REQUIRED',
      message: 'A required Firestore index or precondition is missing for this query.',
    };
  }
  return {
    code: rawCode || 'FIRESTORE_ERROR',
    message: rawMessage || 'Unexpected Cloud Firestore error occurred.',
  };
}

export async function getFirebaseAnalytics(): Promise<Analytics | null> {
  if (cachedAnalytics) return cachedAnalytics;
  if (typeof window === 'undefined') return null;

  const resolved = resolveFirebaseWebConfig();
  if (!resolved?.config.measurementId) return null;

  try {
    const supported = await isAnalyticsSupported();
    if (!supported) return null;
    cachedAnalytics = getAnalytics(getFirebaseApp());
    return cachedAnalytics;
  } catch {
    return null;
  }
}
