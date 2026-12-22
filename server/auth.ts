import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type {
  AuthSessionUser,
  EntitlementFeatureKey,
  StaffPermission,
  UserRole,
} from '../src/types/saas.ts';

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const KIOSK_TOKEN_SECRET =
  process.env.KIOSK_TOKEN_SECRET && process.env.KIOSK_TOKEN_SECRET.length >= 16
    ? process.env.KIOSK_TOKEN_SECRET
    : crypto.randomBytes(32).toString('hex');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

interface SessionPayload {
  uid: string;
  iat: number;
  iatMs: number;
  jti: string;
  exp: number;
}

export const DEFAULT_SESSION_TTL_SECONDS = 7 * 86_400; // 7 days for returning sessions
// Firebase Hosting strips all incoming cookies except `__session` when proxying to Cloud Run.
export const SESSION_COOKIE_NAME = '__session';
export const LEGACY_SESSION_COOKIE_NAME = 'gymflow_session';

export function signSessionToken(
  userId: string,
  ttlSeconds = DEFAULT_SESSION_TTL_SECONDS
): string {
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const payload: SessionPayload = {
    uid: userId,
    iat: nowSec,
    iatMs: nowMs,
    jti: crypto.randomBytes(10).toString('hex'),
    exp: nowSec + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function parseSessionCookie(req: Request): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  let legacyValue: string | null = null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    if (!rawVal) continue;
    if (key === SESSION_COOKIE_NAME) {
      return decodeURIComponent(rawVal);
    }
    if (key === LEGACY_SESSION_COOKIE_NAME && !legacyValue) {
      legacyValue = decodeURIComponent(rawVal);
    }
  }
  return legacyValue;
}

export function setSessionCookie(
  req: Request,
  res: Response,
  token: string,
  ttlSeconds = DEFAULT_SESSION_TTL_SECONDS
): void {
  const isSecure =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    isSecure ? 'SameSite=None' : 'SameSite=Lax',
    `Max-Age=${Math.max(60, Math.floor(ttlSeconds))}`,
  ];
  if (isSecure) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isSecure =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production';
  const buildExpiredCookie = (name: string): string => {
    const parts = [
      `${name}=`,
      'Path=/',
      'HttpOnly',
      isSecure ? 'SameSite=None' : 'SameSite=Lax',
      'Max-Age=0',
    ];
    if (isSecure) {
      parts.push('Secure', 'Partitioned');
    }
    return parts.join('; ');
  };
  res.setHeader('Set-Cookie', [
    buildExpiredCookie(SESSION_COOKIE_NAME),
    buildExpiredCookie(LEGACY_SESSION_COOKIE_NAME),
  ]);
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SessionPayload;
    if (
      typeof parsed.uid !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    const iat = typeof parsed.iat === 'number' ? parsed.iat : 0;
    return {
      uid: parsed.uid,
      iat,
      iatMs: typeof parsed.iatMs === 'number' ? parsed.iatMs : iat * 1000,
      jti: typeof parsed.jti === 'string' ? parsed.jti : '',
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

/**
 * Signs a stateless temporary rotating kiosk QR payload.
 * Format: GFK2:<gymId>:<kioskId>:<nonce>:<expUnix>:<sig>
 * Strictly contains ZERO member UID or PII.
 */
export function signKioskQrToken(params: {
  gymId: string;
  kioskId: string;
  ttlSeconds: number;
  nowMs?: number;
}): { token: string; nonce: string; expUnix: number } {
  const nowMs = params.nowMs ?? Date.now();
  const expUnix = Math.floor(nowMs / 1000) + params.ttlSeconds;
  const nonce = crypto.randomBytes(6).toString('hex');
  const body = `GFK2:${params.gymId}:${params.kioskId}:${nonce}:${expUnix}`;
  const sig = crypto
    .createHmac('sha256', KIOSK_TOKEN_SECRET)
    .update(body)
    .digest('base64url')
    .slice(0, 16);
  return { token: `${body}:${sig}`, nonce, expUnix };
}

/**
 * Signs a stable static kiosk QR payload bound to gym, kiosk, and revocable version.
 * Format: GFKS1:<gymId>:<kioskId>:v<version>:<sig>
 * Strictly contains ZERO member UID or PII.
 */
export function signStaticKioskQrToken(params: {
  gymId: string;
  kioskId: string;
  version: number;
}): { token: string; nonce: string; staticVersion: number } {
  const safeVersion = Math.max(1, Math.floor(params.version));
  const body = `GFKS1:${params.gymId}:${params.kioskId}:v${safeVersion}`;
  const sig = crypto
    .createHmac('sha256', KIOSK_TOKEN_SECRET)
    .update(body)
    .digest('base64url')
    .slice(0, 16);
  return {
    token: `${body}:${sig}`,
    nonce: `static:${params.gymId}:${params.kioskId}:v${safeVersion}`,
    staticVersion: safeVersion,
  };
}

export interface VerifiedKioskToken {
  mode: 'ROTATING' | 'STATIC';
  gymId: string;
  kioskId: string;
  nonce: string;
  expUnix: number;
  staticVersion?: number;
}

export function parseAndVerifyKioskQrToken(
  rawToken: string
): VerifiedKioskToken | null {
  const trimmed = rawToken.trim();
  if (!trimmed || trimmed.length > 180) return null;
  if (/(uid|member|email|phone|password|user_id)/i.test(trimmed)) return null;

  const parts = trimmed.split(':');
  if (parts[0] === 'GFKS1') {
    if (parts.length !== 5) return null;
    const [version, gymId, kioskId, verToken, sig] = parts;
    if (!/^[a-zA-Z0-9_-]{2,40}$/.test(gymId)) return null;
    if (!/^[a-zA-Z0-9_-]{2,40}$/.test(kioskId)) return null;
    if (!/^v\d{1,6}$/.test(verToken)) return null;

    const body = `${version}:${gymId}:${kioskId}:${verToken}`;
    const expectedSig = crypto
      .createHmac('sha256', KIOSK_TOKEN_SECRET)
      .update(body)
      .digest('base64url')
      .slice(0, 16);

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const staticVersion = Number(verToken.slice(1));
    return {
      mode: 'STATIC',
      gymId,
      kioskId,
      nonce: `static:${gymId}:${kioskId}:${verToken}`,
      expUnix: 0,
      staticVersion,
    };
  }

  if (parts.length !== 6) return null;
  const [version, gymId, kioskId, nonce, expStr, sig] = parts;
  if (version !== 'GFK2') return null;
  if (!/^[a-zA-Z0-9_-]{2,40}$/.test(gymId)) return null;
  if (!/^[a-zA-Z0-9_-]{2,40}$/.test(kioskId)) return null;
  if (!/^[a-f0-9]{8,24}$/i.test(nonce)) return null;
  if (!/^\d{9,12}$/.test(expStr)) return null;

  const body = `${version}:${gymId}:${kioskId}:${nonce}:${expStr}`;
  const expectedSig = crypto
    .createHmac('sha256', KIOSK_TOKEN_SECRET)
    .update(body)
    .digest('base64url')
    .slice(0, 16);

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  return {
    mode: 'ROTATING',
    gymId,
    kioskId,
    nonce,
    expUnix: Number(expStr),
  };
}

export interface AuthenticatedRequest extends Request {
  sessionUser?: AuthSessionUser;
  authMethod?: 'SESSION_TOKEN' | 'FIREBASE_ID_TOKEN';
}

export type UserResolver = (userId: string) => AuthSessionUser | null;

export interface AuthMiddlewareOptions {
  /** Optional server-side revocation check (`true` rejects the token; supports async shared stores) */
  isSessionRevoked?: (
    userId: string,
    issuedAtMs: number,
    jti?: string,
    isFirebaseAuthTime?: boolean
  ) => boolean | Promise<boolean>;
  /** Optional Firebase ID token verifier enabling direct `Authorization: Bearer <firebase-id-token>` on protected routes */
  verifyFirebaseBearerToken?: (
    idToken: string
  ) => Promise<
    | { ok: true; user: AuthSessionUser; authTime: number }
    | { ok: false; statusCode: number; code: string; error: string }
  >;
}

export function createAuthMiddleware(
  resolveUser: UserResolver,
  options: AuthMiddlewareOptions = {}
) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    let bearerToken: string | null = null;
    let token: string | null = null;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      bearerToken = authHeader.slice(7).trim();
      token = bearerToken;
    } else {
      token = parseSessionCookie(req);
    }

    if (!token) {
      res.status(401).json({
        error: 'Authentication required.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    const isAbortedOrEnded = () =>
      Boolean(
        res.locals.__gymflowPersistenceAborted ||
          res.destroyed ||
          res.writableEnded
      );

    // 1. Check if caller supplied a 3-segment Firebase ID token (JWT) in Authorization: Bearer
    if (
      bearerToken &&
      bearerToken.split('.').length === 3 &&
      options.verifyFirebaseBearerToken
    ) {
      res.locals.__gymflowAuthInFlight = true;
      void (async () => {
        try {
          const result = await options.verifyFirebaseBearerToken!(bearerToken!);
          if (isAbortedOrEnded()) return;
          if (!result.ok) {
            res.status(result.statusCode).json({
              error: result.error,
              code: result.code,
            });
            return;
          }
          if (
            options.isSessionRevoked &&
            (await options.isSessionRevoked(
              result.user.id,
              result.authTime * 1000,
              undefined,
              true
            ))
          ) {
            if (isAbortedOrEnded()) return;
            res.status(401).json({
              error: 'Your session has been revoked. Please sign in again.',
              code: 'TOKEN_REVOKED',
            });
            return;
          }
          if (isAbortedOrEnded()) return;
          req.sessionUser = result.user;
          req.authMethod = 'FIREBASE_ID_TOKEN';
          res.locals.__gymflowAuthInFlight = false;
          next();
        } catch {
          if (isAbortedOrEnded()) return;
          res.status(401).json({
            error: 'Invalid or expired Firebase authentication token.',
            code: 'TOKEN_INVALID',
          });
        } finally {
          res.locals.__gymflowAuthInFlight = false;
          if (isAbortedOrEnded()) {
            const cleanup = res.locals.__gymflowRollbackAndRelease as
              | (() => void)
              | undefined;
            cleanup?.();
          }
        }
      })();
      return;
    }

    // 2. Otherwise verify signed server session token (Bearer or HttpOnly cookie)
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({
        error: 'Session expired or invalid.',
        code: 'SESSION_INVALID',
      });
      return;
    }

    res.locals.__gymflowAuthInFlight = true;
    void (async () => {
      try {
        if (
          options.isSessionRevoked &&
          (await options.isSessionRevoked(
            payload.uid,
            payload.iatMs,
            payload.jti,
            false
          ))
        ) {
          if (isAbortedOrEnded()) return;
          res.status(401).json({
            error: 'Your session has been revoked. Please sign in again.',
            code: 'SESSION_REVOKED',
          });
          return;
        }
        if (isAbortedOrEnded()) return;
        const user = resolveUser(payload.uid);
        if (!user) {
          res.status(401).json({
            error: 'Account not found or inactive.',
            code: 'ACCOUNT_INACTIVE',
          });
          return;
        }
        req.sessionUser = user;
        req.authMethod = 'SESSION_TOKEN';
        res.locals.__gymflowAuthInFlight = false;
        next();
      } catch {
        if (isAbortedOrEnded()) return;
        res.status(401).json({
          error: 'Unable to verify session status. Please sign in again.',
          code: 'SESSION_INVALID',
        });
      } finally {
        res.locals.__gymflowAuthInFlight = false;
        if (isAbortedOrEnded()) {
          const cleanup = res.locals.__gymflowRollbackAndRelease as
            | (() => void)
            | undefined;
          cleanup?.();
        }
      }
    })();
  };
}

export function requireRoles(...allowed: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const user = req.sessionUser;
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowed.includes(user.role)) {
      res.status(403).json({ error: 'Access forbidden for your role.' });
      return;
    }
    next();
  };
}

export interface TenantAccessCheckResult {
  allowed: boolean;
  code: string | null;
  error: string | null;
  paymentRequired?: unknown;
}

export interface FeatureEntitlementCheckResult {
  allowed: boolean;
  error?: string;
  planName?: string;
}

export function createGymAccessMiddleware(
  checkTenantAccess?: (gymId: string) => TenantAccessCheckResult,
  canUserAccessGym?: (user: AuthSessionUser, targetGymId: string) => boolean
) {
  return function requireGymAccess(permission?: StaffPermission) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const user = req.sessionUser;
      if (!user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const targetGymId = req.params.gymId;
      if (!targetGymId) {
        res.status(400).json({ error: 'Gym identifier is required.' });
        return;
      }
      if (user.role === 'SUPER_ADMIN') {
        next();
        return;
      }
      if (user.role !== 'GYM_OWNER' && user.role !== 'GYM_STAFF') {
        res.status(403).json({ error: 'Members cannot access gym management endpoints.' });
        return;
      }
      const hasGymOwnershipOrAssignment = canUserAccessGym
        ? canUserAccessGym(user, targetGymId)
        : user.gymId === targetGymId;

      if (!hasGymOwnershipOrAssignment) {
        res.status(403).json({ error: 'Tenant isolation violation: unauthorized gym access.' });
        return;
      }
      if (checkTenantAccess) {
        const access = checkTenantAccess(targetGymId);
        if (!access.allowed) {
          const statusCode =
            access.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED' ? 402 : 403;
          res.status(statusCode).json({
            error: access.error ?? 'Access to this gym tenant is currently blocked.',
            code: access.code ?? 'TENANT_ACCESS_BLOCKED',
            ...(access.paymentRequired ? { paymentRequired: access.paymentRequired } : {}),
          });
          return;
        }
      }
      if (user.role === 'GYM_STAFF' && permission) {
        if (!user.permissions.includes(permission)) {
          res.status(403).json({
            error: `Missing required staff permission: ${permission}`,
          });
          return;
        }
      }
      next();
    };
  };
}

export function createFeatureEntitlementMiddleware(
  checkFeature: (gymId: string, feature: EntitlementFeatureKey) => FeatureEntitlementCheckResult
) {
  return function requireGymFeature(feature: EntitlementFeatureKey) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const user = req.sessionUser;
      if (!user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (user.role === 'SUPER_ADMIN') {
        next();
        return;
      }
      const targetGymId = req.params.gymId;
      if (!targetGymId) {
        res.status(400).json({ error: 'Gym identifier is required.' });
        return;
      }
      const check = checkFeature(targetGymId, feature);
      if (!check.allowed) {
        res.status(403).json({
          error:
            check.error ??
            `Feature "${feature}" is not included in your current subscription plan (${check.planName ?? 'Current Plan'}). Upgrade your plan to unlock this feature.`,
          code: 'FEATURE_NOT_ENTITLED',
          feature,
          planName: check.planName ?? null,
        });
        return;
      }
      next();
    };
  };
}

export const requireGymAccess = createGymAccessMiddleware();
