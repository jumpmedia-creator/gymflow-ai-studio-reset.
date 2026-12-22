import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizePhoneToE164 } from '../src/utils/phoneUtils.ts';
import { getFirebaseAdminAuth } from './firebaseAdmin.ts';

/**
 * Server-side Firebase ID Token cryptographic verifier for GymFlow.
 *
 * Security guarantees:
 * - Supports Firebase Admin SDK `verifyIdToken(idToken, true)` (with revocation check) when Admin SDK
 *   credentials are configured, and falls back to strict RS256 cryptographic verification against
 *   Google's official Firebase Auth public x509 certificates.
 * - Strictly checks JWT header (`alg === "RS256"`, valid `kid`), `aud === projectId`,
 *   `iss === https://securetoken.google.com/<projectId>`, `exp`, `iat`, `auth_time`,
 *   non-empty `sub` (Firebase UID), and strict `firebase.sign_in_provider` allowlist:
 *     - Gym Owner / Gym Staff / Gym Member: `sign_in_provider === "phone"` + verified E.164 `phone_number`.
 *     - Super Admin: `sign_in_provider === "custom"` (password-verified Firebase Custom Auth; NO OTP).
 * - Never trusts client-supplied phone numbers, UIDs, or role claims.
 * - Supports Firebase Auth Emulator unsigned tokens ONLY when `FIREBASE_AUTH_EMULATOR_HOST`
 *   is explicitly configured and `NODE_ENV !== 'production'`.
 */

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const CLOCK_SKEW_SECONDS = 300; // 5 minutes tolerance for clock drift

export type AllowedFirebaseProvider = 'phone' | 'custom';

export interface VerifiedFirebasePhoneClaims {
  uid: string;
  phoneNumber: string; // Normalized E.164 (or empty string for custom-token sessions resolved by UID)
  authTime: number;
  signInProvider: string;
  /** Custom claim role (required to equal 'SUPER_ADMIN' for custom-provider tokens) */
  role?: string;
  authMethod?: string;
}

export type FirebaseIdTokenVerificationResult =
  | { ok: true; claims: VerifiedFirebasePhoneClaims }
  | { ok: false; statusCode: number; code: string; error: string };

export type FirebaseIdTokenVerifier = (
  idToken: string,
  options?: VerifyFirebaseTokenOptions
) => Promise<FirebaseIdTokenVerificationResult>;

// Backward-compatible alias
export type FirebasePhoneIdTokenVerifier = FirebaseIdTokenVerifier;

interface CachedCerts {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let cachedGoogleCerts: CachedCerts | null = null;

function decodeBase64UrlToString(segment: string): string {
  const padded = segment
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(segment.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64').toString('utf8');
}

function decodeBase64UrlToBuffer(segment: string): Buffer {
  const padded = segment
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(segment.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64');
}

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) return 3600;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 60 ? parsed : 3600;
}

async function fetchGooglePublicCerts(
  forceRefresh = false
): Promise<Record<string, string>> {
  const nowMs = Date.now();
  if (!forceRefresh && cachedGoogleCerts && cachedGoogleCerts.expiresAtMs > nowMs) {
    return cachedGoogleCerts.certs;
  }

  const res = await fetch(FIREBASE_CERTS_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Unable to fetch Firebase public keys (HTTP ${res.status}).`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const maxAgeSec = parseMaxAgeSeconds(res.headers.get('cache-control'));
  cachedGoogleCerts = {
    certs,
    expiresAtMs: nowMs + maxAgeSec * 1000,
  };
  return certs;
}

let cachedAppletConfigProjectId: string | null | undefined;

function readProjectIdFromAppletConfig(): string {
  if (cachedAppletConfigProjectId !== undefined) {
    return cachedAppletConfigProjectId ?? '';
  }
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) {
      cachedAppletConfigProjectId = null;
      return '';
    }
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      projectId?: unknown;
    };
    const pid = typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
    if (!pid || pid === 'remixed-project-id') {
      cachedAppletConfigProjectId = null;
      return '';
    }
    cachedAppletConfigProjectId = pid;
    return pid;
  } catch {
    cachedAppletConfigProjectId = null;
    return '';
  }
}

export function getConfiguredFirebaseProjectId(): string {
  const envProjectId = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    ''
  ).trim();
  if (envProjectId) {
    return envProjectId;
  }
  return readProjectIdFromAppletConfig();
}

export interface VerifyFirebaseTokenOptions {
  projectId?: string;
  nowSeconds?: number;
  /** Restrict accepted Firebase `sign_in_provider` values. Defaults to `['phone']`. */
  allowedProviders?: AllowedFirebaseProvider[];
  /** Optional override for tests to inject trusted PEM public keys by `kid` without network calls */
  publicKeysByKid?: Record<string, string>;
  /** Optional explicit emulator mode flag for tests */
  allowEmulator?: boolean;
  /** When true (default), prefer Firebase Admin SDK `verifyIdToken(token, true)` if configured */
  useAdminSdk?: boolean;
}

function validateProviderAndPhoneClaims(params: {
  uid: string;
  authTime: number;
  signInProvider: string;
  rawPhone: string;
  allowedProviders: AllowedFirebaseProvider[];
  roleClaim?: string;
  authMethodClaim?: string;
}): FirebaseIdTokenVerificationResult {
  const {
    uid,
    authTime,
    signInProvider,
    rawPhone,
    allowedProviders,
    roleClaim,
    authMethodClaim,
  } = params;

  if (!allowedProviders.includes(signInProvider as AllowedFirebaseProvider)) {
    if (allowedProviders.length === 1 && allowedProviders[0] === 'phone') {
      return {
        ok: false,
        statusCode: 403,
        code: 'PROVIDER_NOT_PHONE',
        error: 'Phone OTP verification is required for this login.',
      };
    }
    return {
      ok: false,
      statusCode: 403,
      code: 'UNSUPPORTED_AUTH_PROVIDER',
      error: 'Unsupported authentication provider for this endpoint.',
    };
  }

  if (signInProvider === 'phone') {
    const normalizedPhone = normalizePhoneToE164(rawPhone);
    if (!normalizedPhone.valid) {
      return {
        ok: false,
        statusCode: 401,
        code: 'TOKEN_MISSING_PHONE',
        error: 'Verified phone number is missing from your authentication session.',
      };
    }
    return {
      ok: true,
      claims: {
        uid,
        phoneNumber: normalizedPhone.e164,
        authTime,
        signInProvider,
      },
    };
  }

  // For Firebase Custom Auth (`sign_in_provider === 'custom'`), enforce the
  // server-minted `role === 'SUPER_ADMIN'` custom claim in addition to UID verification.
  if (roleClaim !== 'SUPER_ADMIN') {
    return {
      ok: false,
      statusCode: 403,
      code: 'ADMIN_CLAIM_REQUIRED',
      error:
        'Super Admin custom-token role claim is missing or invalid. Please sign in again.',
    };
  }

  const normalizedOptional = rawPhone ? normalizePhoneToE164(rawPhone, '+91') : null;
  return {
    ok: true,
    claims: {
      uid,
      phoneNumber: normalizedOptional?.valid ? normalizedOptional.e164 : '',
      authTime,
      signInProvider,
      role: roleClaim,
      ...(authMethodClaim ? { authMethod: authMethodClaim } : {}),
    },
  };
}

export async function verifyFirebaseIdToken(
  idToken: string,
  options: VerifyFirebaseTokenOptions = {}
): Promise<FirebaseIdTokenVerificationResult> {
  if (typeof idToken !== 'string' || !idToken.trim()) {
    return {
      ok: false,
      statusCode: 401,
      code: 'TOKEN_MISSING',
      error: 'Authentication token is missing. Please sign in again.',
    };
  }

  const allowedProviders: AllowedFirebaseProvider[] =
    options.allowedProviders && options.allowedProviders.length > 0
      ? options.allowedProviders
      : ['phone'];

  const projectId = (options.projectId ?? getConfiguredFirebaseProjectId()).trim();
  if (!projectId) {
    return {
      ok: false,
      statusCode: 503,
      code: 'FIREBASE_NOT_CONFIGURED',
      error:
        'Firebase Authentication is not configured on the server yet. Set FIREBASE_PROJECT_ID=gymflow-saas-prod and Firebase Admin credentials.',
    };
  }

  // Prefer official Firebase Admin SDK `verifyIdToken(idToken, true)` (checks revocation too!)
  // when running with real Admin SDK credentials and no test key override.
  const shouldUseAdminSdk =
    options.useAdminSdk !== false &&
    !options.publicKeysByKid &&
    options.allowEmulator === undefined &&
    options.nowSeconds === undefined;

  if (shouldUseAdminSdk) {
    const adminAuth = getFirebaseAdminAuth();
    if (adminAuth) {
      try {
        const decoded = await adminAuth.verifyIdToken(idToken.trim(), true);
        const signInProvider =
          decoded.firebase && typeof decoded.firebase.sign_in_provider === 'string'
            ? decoded.firebase.sign_in_provider
            : '';
        const rawPhone =
          typeof decoded.phone_number === 'string' ? decoded.phone_number.trim() : '';
        const roleClaim = typeof decoded.role === 'string' ? decoded.role : undefined;
        const authMethodClaim =
          typeof decoded.authMethod === 'string' ? decoded.authMethod : undefined;
        return validateProviderAndPhoneClaims({
          uid: decoded.uid,
          authTime: typeof decoded.auth_time === 'number' ? decoded.auth_time : 0,
          signInProvider,
          rawPhone,
          allowedProviders,
          roleClaim,
          authMethodClaim,
        });
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code ?? '')
            : '';
        if (code === 'auth/id-token-revoked') {
          return {
            ok: false,
            statusCode: 401,
            code: 'TOKEN_REVOKED',
            error: 'Your Firebase session was revoked. Please sign in again.',
          };
        }
        if (code === 'auth/id-token-expired') {
          return {
            ok: false,
            statusCode: 401,
            code: 'TOKEN_EXPIRED',
            error: 'Your Firebase authentication session has expired. Please sign in again.',
          };
        }
        return {
          ok: false,
          statusCode: 401,
          code: 'TOKEN_INVALID_SIGNATURE',
          error: 'Invalid or expired Firebase authentication token. Please sign in again.',
        };
      }
    }
  }

  const segments = idToken.trim().split('.');
  if (segments.length !== 3) {
    return {
      ok: false,
      statusCode: 401,
      code: 'TOKEN_MALFORMED',
      error: 'Invalid authentication token. Please sign in again.',
    };
  }

  const [headerB64, payloadB64, signatureB64] = segments;

  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(decodeBase64UrlToString(headerB64)) as Record<string, unknown>;
    payload = JSON.parse(decodeBase64UrlToString(payloadB64)) as Record<string, unknown>;
  } catch {
    return {
      ok: false,
      statusCode: 401,
      code: 'TOKEN_MALFORMED',
      error: 'Unable to parse authentication token. Please sign in again.',
    };
  }

  const emulatorAllowed =
    options.allowEmulator ??
    (Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim()) &&
      process.env.NODE_ENV !== 'production');

  const alg = typeof header.alg === 'string' ? header.alg : '';
  const kid = typeof header.kid === 'string' ? header.kid : '';

  if (alg === 'none') {
    if (!emulatorAllowed) {
      return {
        ok: false,
        statusCode: 401,
        code: 'TOKEN_UNSIGNED_REJECTED',
        error: 'Unsigned authentication tokens are not accepted.',
      };
    }
  } else if (alg === 'RS256') {
    if (!kid) {
      return {
        ok: false,
        statusCode: 401,
        code: 'TOKEN_MISSING_KID',
        error: 'Invalid authentication token signature metadata.',
      };
    }

    let certPem: string | undefined;
    try {
      if (options.publicKeysByKid) {
        certPem = options.publicKeysByKid[kid];
      } else {
        let certs = await fetchGooglePublicCerts(false);
        certPem = certs[kid];
        if (!certPem) {
          // Keys may have rotated; force one refresh
          certs = await fetchGooglePublicCerts(true);
          certPem = certs[kid];
        }
      }
    } catch {
      return {
        ok: false,
        statusCode: 503,
        code: 'CERTS_UNAVAILABLE',
        error:
          'Unable to verify your login right now due to a network issue. Please try again.',
      };
    }

    if (!certPem) {
      return {
        ok: false,
        statusCode: 401,
        code: 'TOKEN_UNKNOWN_KID',
        error: 'Authentication token signature key is not recognized.',
      };
    }

    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
    const signatureBuf = decodeBase64UrlToBuffer(signatureB64);
    let signatureValid = false;
    try {
      signatureValid = crypto.verify(
        'RSA-SHA256',
        signingInput,
        certPem,
        signatureBuf
      );
    } catch {
      signatureValid = false;
    }

    if (!signatureValid) {
      return {
        ok: false,
        statusCode: 401,
        code: 'TOKEN_INVALID_SIGNATURE',
        error: 'Authentication token verification failed. Please sign in again.',
      };
    }
  } else {
    return {
      ok: false,
      statusCode: 401,
      code: 'TOKEN_UNSUPPORTED_ALG',
      error: 'Unsupported authentication token algorithm.',
    };
  }

  // Validate standard Firebase ID token claims
  const nowSec = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.aud !== projectId) {
    return {
      ok: false,
      statusCode: 401,
      code: 'TOKEN_WRONG_AUDIENCE',
      error: 'Authentication token does not belong to this GymFlow project.',
    };
  }

  if (payload.iss !== expectedIssuer) {
    return {
      ok: false,
      statusCode: 401,
      code: 'TOKEN_WRONG_ISSUER',
      error: 'Authentication token issuer is invalid.',
    };
  }

  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : 0;
  const authTime = typeof payload.auth_time === 'number' ? payload.auth_time : 0;

  if (!exp || exp <= nowSec) {
    return {
      ok: false,
      statusCode: 401,
      code: 'TOKEN_EXPIRED',
      error: 'Your authentication session expired. Please sign in again.',
    };
  }

  if (!iat || iat > nowSec + CLOCK_SKEW_SECONDS) {
    return {
      ok: false,
      statusCode: 401,
      code: 'TOKEN_INVALID_IAT',
      error: 'Authentication token timestamp is invalid.',
    };
  }

  if (!authTime || authTime > nowSec + CLOCK_SKEW_SECONDS) {
    return {
      ok: false,
      statusCode: 401,
      code: 'TOKEN_INVALID_AUTH_TIME',
      error: 'Authentication time claim is invalid.',
    };
  }

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!sub || sub.length > 128) {
    return {
      ok: false,
      statusCode: 401,
      code: 'TOKEN_INVALID_UID',
      error: 'Authentication token is missing a valid user identity.',
    };
  }

  const firebaseClaim =
    payload.firebase && typeof payload.firebase === 'object'
      ? (payload.firebase as Record<string, unknown>)
      : null;
  const signInProvider =
    firebaseClaim && typeof firebaseClaim.sign_in_provider === 'string'
      ? firebaseClaim.sign_in_provider
      : '';
  const rawPhone =
    typeof payload.phone_number === 'string' ? payload.phone_number.trim() : '';

  const roleClaim = typeof payload.role === 'string' ? payload.role : undefined;
  const authMethodClaim =
    typeof payload.authMethod === 'string' ? payload.authMethod : undefined;

  return validateProviderAndPhoneClaims({
    uid: sub,
    authTime,
    signInProvider,
    rawPhone,
    allowedProviders,
    roleClaim,
    authMethodClaim,
  });
}

export async function verifyFirebasePhoneIdToken(
  idToken: string,
  options: VerifyFirebaseTokenOptions = {}
): Promise<FirebaseIdTokenVerificationResult> {
  return verifyFirebaseIdToken(idToken, {
    ...options,
    allowedProviders: options.allowedProviders ?? ['phone'],
  });
}

/**
 * Simple sliding-window in-memory rate limiter for authentication endpoints
 * to prevent brute-force attempts or phone enumeration abuse.
 */
export class AuthRateLimiter {
  private hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  consume(key: string, nowMs = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const cutoff = nowMs - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= this.maxRequests) {
      const oldest = recent[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.hits.set(key, recent);
      return { allowed: false, retryAfterSec };
    }
    recent.push(nowMs);
    this.hits.set(key, recent);
    return { allowed: true, retryAfterSec: 0 };
  }

  clear(): void {
    this.hits.clear();
  }
}
