import crypto from 'node:crypto';
import express from 'express';
import {
  ALL_ENTITLEMENT_FEATURES,
  ALL_STAFF_PERMISSIONS,
  type BillingInterval,
  type DirectWhatsAppMessageType,
  type EntitlementFeatureKey,
  type GymStatus,
  type StaffPermission,
} from '../src/types/saas.ts';
import {
  CUSTOM_STAFF_PERMISSION_KEYS,
  validateCustomStaffPermissions,
} from '../src/utils/staffPermissions.ts';
import {
  addCalendarDays,
  DEFAULT_GYM_TIMEZONE,
  diffCalendarDays,
  formatDisplayDate,
  getGymLocalDateIso,
  getMonthRange,
  isValidIsoDate,
} from '../src/services/calculations/dateCalculations.ts';
import {
  calculateDaysRemaining,
  classifyMembershipExpirations,
  getEffectiveMembershipStatus,
  normalizePlanFeatures,
  resolveMembershipCardStatus,
} from '../src/services/calculations/membershipCalculations.ts';
import {
  calculateGymRevenueMetrics,
  calculatePlatformSaasMetrics,
  normalizeToMrrMinor,
} from '../src/services/calculations/revenueCalculations.ts';
import { formatCurrencyMinor } from '../src/services/calculations/paymentCalculations.ts';
import {
  calculatePlanMrrMinor,
  evaluateSaasPaymentEligibility,
  evaluateTenantReactivationEligibility,
  reconcileSaasInvoices,
  resolveTenantBillingDisplay,
  TRIAL_DURATION_DAYS,
} from '../src/services/calculations/saasBillingCalculations.ts';
import {
  validateHelpDeskPhone,
  validateTenantEditLocation,
} from '../src/utils/tenantValidation.ts';
import {
  calculateGymAttendanceAnalytics,
  classifyMemberInactivity,
} from '../src/services/calculations/attendanceCalculations.ts';
import {
  computeAttendanceForDate,
  computeMemberFinancialSummary,
  computeOwnerPaymentSummary,
  deriveMemberDisplayStatus,
  derivePaymentDisplayStatus,
  evaluateMemberLifecycleStatus,
} from '../src/services/calculations/ownerDashboardCalculations.ts';
import {
  buildAttendancePerformance,
  buildAttendanceTrendSeries,
  buildMembershipDistribution,
  buildMembershipGrowthSeries,
  buildPaymentOverview,
  buildRevenueTrendSeries,
  parseAnalyticsGranularity,
  parseDateRangePreset,
  resolveDashboardDateRange,
} from '../src/services/calculations/dashboardAnalyticsCalculations.ts';
import { calculateRetentionAndChurnMetrics } from '../src/services/calculations/retentionCalculations.ts';
import {
  buildPlatformActionCenterItems,
  buildPlatformOwnerRequestActionItems,
  isIgnorableActionCategory,
  isValidPlatformOwnerRequestType,
  type PlatformActionCategory,
} from '../src/services/calculations/platformActionCenter.ts';
import { buildPlatformAnalytics } from '../src/services/calculations/platformAnalyticsCalculations.ts';
import {
  calculateAttendanceMetrics,
  buildStreakBreakdown,
} from '../src/utils/checkinService.ts';
import {
  resolveGymFrontDeskContacts,
  resolveMemberPortalAccess,
  validateDateOfBirth,
} from '../src/services/member/memberAccessService.ts';
import {
  formatPhoneDisplay,
  normalizeIndianMobileNumber,
  normalizePhoneToE164,
} from '../src/utils/phoneUtils.ts';
import {
  clearSessionCookie,
  createAuthMiddleware,
  createFeatureEntitlementMiddleware,
  createGymAccessMiddleware,
  hashPassword,
  parseSessionCookie,
  requireRoles,
  setSessionCookie,
  signKioskQrToken,
  signSessionToken,
  verifySessionToken,
  type AuthenticatedRequest,
} from './auth.ts';
import { verifyWhatsAppWebhookSignature } from '../src/services/whatsapp/whatsappService.ts';
import {
  AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
  AUTHORIZED_SUPER_ADMIN_USER_ID,
  FailedLoginProtector,
  getAuthorizedSuperAdminPhone,
  isLegacySuperAdminUidPlaceholder,
} from './demoAdminAuth.ts';
import {
  computeAuthReadinessStatus,
  confirmSuperAdminPhoneOtp,
  detectRuntimeEnvironment,
  dispatchSuperAdminPhoneOtp,
  getFirebaseAdminStatus,
  revokeFirebaseAdminUserTokens,
  verifyFirebaseAdminLiveConnectivity,
  type CreateSuperAdminCustomTokenFn,
  type RevokeFirebaseTokensFn,
  type SendSuperAdminPhoneOtpFn,
  type VerifySuperAdminPhoneOtpFn,
} from './firebaseAdmin.ts';
import {
  FIRESTORE_GYM_SUBCOLLECTIONS,
  FIRESTORE_ROOT_COLLECTIONS,
  firestoreRepository as defaultFirestoreRepository,
  type GymFlowFirestoreRepository,
} from './firestoreRepository.ts';
import {
  createFirestorePersistenceMiddleware,
  wrapAsyncMutationHandler,
  type FirestorePersistenceCoordinator,
} from './firestorePersistence.ts';
import { SharedSecurityStateStore } from './securityStateStore.ts';
import {
  AuthRateLimiter,
  getConfiguredFirebaseProjectId,
  verifyFirebaseIdToken,
  type FirebaseIdTokenVerifier,
  type FirebasePhoneIdTokenVerifier,
} from './firebaseIdToken.ts';
import {
  escapeCsvCell,
  parseStrictPaymentStatus,
  type GymFlowStore,
} from './store.ts';

function extractClientIdempotencyKey(req: express.Request): string | undefined {
  const bodyKey =
    typeof req.body?.idempotencyKey === 'string' && req.body.idempotencyKey.trim()
      ? req.body.idempotencyKey.trim()
      : undefined;
  if (bodyKey) return bodyKey;
  const headerKey =
    req.header('idempotency-key')?.trim() ||
    req.header('x-idempotency-key')?.trim() ||
    undefined;
  return headerKey || undefined;
}

export function isDemoAuthEnabledInRuntime(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return false;
  }
  return process.env.ENABLE_DEMO_AUTH === 'true';
}

export interface ApiRouterOptions {
  /** Optional override for automated tests to verify Firebase Phone/Custom ID tokens without external network calls */
  verifyFirebasePhoneIdToken?: FirebasePhoneIdTokenVerifier;
  /** Optional override for verifying any Firebase ID token (phone or custom) */
  verifyFirebaseIdToken?: FirebaseIdTokenVerifier;
  /** Optional override for minting Super Admin Firebase Custom Tokens in automated tests */
  createSuperAdminCustomToken?: CreateSuperAdminCustomTokenFn;
  /** Optional override for revoking Firebase refresh tokens on logout/password rotation */
  revokeFirebaseTokens?: RevokeFirebaseTokensFn;
  /** Optional override for dispatching Super Admin Firebase Phone OTP in automated tests */
  sendSuperAdminPhoneOtp?: SendSuperAdminPhoneOtpFn;
  /** Optional override for confirming Super Admin Firebase Phone OTP in automated tests */
  verifySuperAdminPhoneOtp?: VerifySuperAdminPhoneOtpFn;
  /** Optional custom rate limiter instance for owner OTP verification */
  ownerAuthRateLimiter?: AuthRateLimiter;
  /** Optional custom rate limiter instance for Super Admin login endpoints */
  adminOtpRateLimiter?: AuthRateLimiter;
  /** Optional custom failed-login lockout guard for Super Admin password login */
  adminFailedLoginProtector?: FailedLoginProtector;
  /** Optional injected Firestore repository for tests */
  firestoreRepo?: GymFlowFirestoreRepository;
  /** Optional shared security state store for multi-instance Cloud Run lockout, rate limiting & revocation */
  securityStateStore?: SharedSecurityStateStore;
  /** Explicit non-production opt-in for /api/auth/demo-session (strictly ignored when NODE_ENV=production) */
  enableDemoSession?: boolean;
  /** Enforce fail-closed Firestore persistence on all mutating routes (defaults to NODE_ENV === 'production') */
  requireFirestorePersistence?: boolean;
  /** Enforce fail-closed startup hydration guard (defaults to active persistence mode) */
  requireStartupHydration?: boolean;
  /** Optional shared persistence coordinator (shared between API router and background scheduler) */
  persistenceCoordinator?: FirestorePersistenceCoordinator;
  /** Optional test override for single-transaction op limit */
  singleTxMaxOps?: number;
  /** Optional test override for recoverable multi-chunk size */
  maxOpsPerChunk?: number;
}

export function buildHealthPayload() {
  const adminStatus = getFirebaseAdminStatus();
  const project =
    adminStatus.projectId || getConfiguredFirebaseProjectId() || 'gymflow-saas-prod';
  return {
    status: 'ok' as const,
    ok: true as const,
    service: 'gymflow-api' as const,
    project,
    projectId: project,
    environment: adminStatus.environment,
    timestamp: new Date().toISOString(),
  };
}

export function createApiRouter(
  store: GymFlowStore,
  options: ApiRouterOptions = {}
) {
  const router = express.Router();
  const firebaseTokenVerifier: FirebaseIdTokenVerifier =
    options.verifyFirebaseIdToken ??
    options.verifyFirebasePhoneIdToken ??
    verifyFirebaseIdToken;
  const firebasePhoneOnlyVerifier: FirebasePhoneIdTokenVerifier = (idToken, opts) =>
    firebaseTokenVerifier(idToken, {
      ...opts,
      allowedProviders: ['phone'],
    });
  const revokeFirebaseTokens: RevokeFirebaseTokensFn =
    options.revokeFirebaseTokens ?? revokeFirebaseAdminUserTokens;
  const sendSuperAdminPhoneOtp: SendSuperAdminPhoneOtpFn =
    options.sendSuperAdminPhoneOtp ?? dispatchSuperAdminPhoneOtp;
  const verifySuperAdminPhoneOtp: VerifySuperAdminPhoneOtpFn =
    options.verifySuperAdminPhoneOtp ?? confirmSuperAdminPhoneOtp;
  const activeFirestoreRepo = options.firestoreRepo ?? defaultFirestoreRepository;
  const sharedSecurityStore =
    options.securityStateStore ??
    new SharedSecurityStateStore({
      firestoreRepo: activeFirestoreRepo,
      maxFailures: 5,
      lockoutMs: 5 * 60 * 1000,
    });
  // Structured, secret-safe security audit logger emitted to Cloud Logging (survives 4xx/5xx store rollbacks).
  // Never logs phone numbers (raw or masked), tokens, OTP codes, passwords, or credentials.
  const logSuperAdminAuthAudit = (event: {
    outcome:
      | 'ADMIN_OTP_SENT'
      | 'ADMIN_OTP_SEND_FAILED'
      | 'ADMIN_LOGIN_RATE_LIMITED'
      | 'ADMIN_LOGIN_FAILED'
      | 'ADMIN_LOGIN_FIRESTORE_ERROR'
      | 'ADMIN_LOGIN_UID_LINKED'
      | 'ADMIN_LOGIN_SUCCEEDED'
      | 'ADMIN_LOGIN_REVOKED';
    ip: string;
    reason?: string;
    statusCode: number;
  }) => {
    const entry = JSON.stringify({
      audit: 'SUPER_ADMIN_AUTH',
      timestamp: new Date().toISOString(),
      outcome: event.outcome,
      statusCode: event.statusCode,
      ip: event.ip || 'unknown',
      ...(event.reason ? { reason: event.reason } : {}),
    });
    if (event.statusCode >= 400) {
      console.warn(entry);
    } else {
      console.info(entry);
    }
  };
  // Phase 3A / 3A.1 persistence safety invariant:
  // Every asynchronous mutating route handler (POST/PUT/PATCH/DELETE) mounted on this
  // Express 4 router MUST be wrapped with `wrapAsyncMutationHandler(...)` so unhandled
  // Promise rejections or silent early returns after client disconnect deterministically
  // roll back uncommitted store mutations and release the persistence coordinator mutex.
  router.use(
    options.persistenceCoordinator
      ? options.persistenceCoordinator.middleware()
      : createFirestorePersistenceMiddleware(store, activeFirestoreRepo, {
          requireFirestorePersistence: options.requireFirestorePersistence,
          requireStartupHydration: options.requireStartupHydration,
          singleTxMaxOps: options.singleTxMaxOps,
          maxOpsPerChunk: options.maxOpsPerChunk,
        })
  );
  const demoSessionAllowed = () => {
    if (process.env.NODE_ENV === 'production') {
      return false;
    }
    if (typeof options.enableDemoSession === 'boolean') {
      return options.enableDemoSession;
    }
    return isDemoAuthEnabledInRuntime();
  };

  const ownerAuthRateLimiter =
    options.ownerAuthRateLimiter ?? new AuthRateLimiter(15, 15 * 60 * 1000);
  const adminLoginRateLimiter =
    options.adminOtpRateLimiter ?? new AuthRateLimiter(20, 15 * 60 * 1000);

  const checkAnySessionRevoked = async (
    uid: string,
    issuedAtMs: number,
    jti?: string,
    isFirebaseAuthTime = false
  ): Promise<boolean> => {
    if (store.isUserSessionRevoked(uid, issuedAtMs, jti, isFirebaseAuthTime)) {
      return true;
    }
    return sharedSecurityStore.isSessionRevoked(
      uid,
      issuedAtMs,
      jti,
      isFirebaseAuthTime
    );
  };

  const requireAuth = createAuthMiddleware((uid) => store.resolveSessionUser(uid), {
    isSessionRevoked: checkAnySessionRevoked,
    verifyFirebaseBearerToken: async (idToken) => {
      const verification = await firebaseTokenVerifier(idToken, {
        allowedProviders: ['phone'],
      });
      if (!verification.ok) {
        return verification;
      }
      const resolved = store.resolveAuthenticatedUserByFirebaseClaims({
        firebaseUid: verification.claims.uid,
        phoneNumberE164: verification.claims.phoneNumber,
        signInProvider: verification.claims.signInProvider,
      });
      if (!resolved.ok) {
        return resolved;
      }
      return {
        ok: true,
        user: resolved.user,
        authTime: verification.claims.authTime,
      };
    },
  });
  const requireGymAccess = createGymAccessMiddleware(
    (gymId) => store.getTenantAccessStatus(gymId),
    (user, gymId) => store.canUserAccessGym(user, gymId)
  );
  const requireGymFeature = createFeatureEntitlementMiddleware((gymId, feature) =>
    store.checkGymFeatureAccess(gymId, feature)
  );

  // ==================== HEALTH CHECK ====================
  // Read-only liveness check for Cloud Run and Firebase Hosting rewrite verification (zero secrets or DB writes).
  router.get('/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(buildHealthPayload());
  });

  // ==================== AUTH ROUTES ====================
  router.post('/auth/login', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const matchedAccount = store.findUserByEmail(email);

    // Super Admin MUST authenticate exclusively via Firebase Phone OTP on the Super Admin login panel
    if (matchedAccount && matchedAccount.role === 'SUPER_ADMIN') {
      res.status(403).json({
        error:
          'Super Admin must sign in using Firebase Phone OTP on the Super Admin Login panel.',
        code: 'SUPER_ADMIN_EMAIL_LOGIN_DISABLED',
      });
      return;
    }

    // Gym Owners authenticate exclusively via Phone Number + Firebase OTP
    if (matchedAccount && matchedAccount.role === 'GYM_OWNER') {
      res.status(403).json({
        error:
          'Gym Owners sign in using Phone Number + OTP. Please switch to the Gym Owner tab.',
      });
      return;
    }

    // In production, disable legacy demo email/password login for all roles (Firebase Auth only)
    if (process.env.NODE_ENV === 'production') {
      res.status(403).json({
        error:
          'Legacy email/password login is disabled in production. Sign in with Phone OTP or Super Admin login.',
        code: 'LEGACY_PASSWORD_LOGIN_DISABLED',
      });
      return;
    }

    const user = store.authenticateCredentials(email, password);
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const token = signSessionToken(user.id);
    setSessionCookie(req, res, token);
    res.json({ token, user });
  });

  // Production Gym Owner Phone + Firebase OTP session exchange
  router.post(
    '/auth/owner/firebase-session',
    wrapAsyncMutationHandler(async (req, res) => {
    const rateKey = req.ip || req.socket.remoteAddress || 'unknown';
    const rateCheck = ownerAuthRateLimiter.consume(rateKey);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: `Too many verification attempts. Please try again in ${rateCheck.retryAfterSec} seconds.`,
      });
      return;
    }

    // Security: accept ONLY the Firebase ID token. Ignore any client-supplied phone/uid/role/gymId.
    const idToken =
      typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    const verification = await firebasePhoneOnlyVerifier(idToken);
    if (!verification.ok) {
      res.status(verification.statusCode).json({
        error: verification.error,
        code: verification.code,
      });
      return;
    }

    const linkResult = store.resolveAndLinkOwnerByVerifiedFirebase({
      firebaseUid: verification.claims.uid,
      phoneNumberE164: verification.claims.phoneNumber,
    });
    if (!linkResult.ok) {
      res.status(linkResult.statusCode).json({
        error: linkResult.error,
        code: linkResult.code,
        ...(linkResult.paymentRequired
          ? { paymentRequired: linkResult.paymentRequired }
          : {}),
      });
      return;
    }

    const token = signSessionToken(linkResult.user.id);
    setSessionCookie(req, res, token);
    res.json({
      token,
      user: linkResult.user,
      firstLoginLinked: linkResult.firstLoginLinked,
    });
    })
  );

  // Production Member Phone + Firebase OTP session exchange
  router.post(
    '/auth/member/firebase-session',
    wrapAsyncMutationHandler(async (req, res) => {
    const rateKey = `member:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    const rateCheck = ownerAuthRateLimiter.consume(rateKey);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: `Too many verification attempts. Please try again in ${rateCheck.retryAfterSec} seconds.`,
      });
      return;
    }

    // Security: accept ONLY the Firebase ID token. Ignore any client-supplied phone/uid/role/gymId/memberId.
    const idToken =
      typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    const verification = await firebasePhoneOnlyVerifier(idToken);
    if (!verification.ok) {
      res.status(verification.statusCode).json({
        error: verification.error,
        code: verification.code,
      });
      return;
    }

    const linkResult = store.resolveAndLinkMemberByVerifiedFirebase({
      firebaseUid: verification.claims.uid,
      phoneNumberE164: verification.claims.phoneNumber,
    });
    if (!linkResult.ok) {
      res.status(linkResult.statusCode).json({
        error: linkResult.error,
        code: linkResult.code,
      });
      return;
    }

    const token = signSessionToken(linkResult.user.id);
    setSessionCookie(req, res, token);
    res.json({
      token,
      user: linkResult.user,
      firstLoginLinked: linkResult.firstLoginLinked,
    });
    })
  );

  // Production Gym Staff Phone + Firebase OTP session exchange
  router.post(
    '/auth/staff/firebase-session',
    wrapAsyncMutationHandler(async (req, res) => {
    const rateKey = `staff:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    const rateCheck = ownerAuthRateLimiter.consume(rateKey);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: `Too many verification attempts. Please try again in ${rateCheck.retryAfterSec} seconds.`,
      });
      return;
    }

    // Security: accept ONLY the Firebase ID token. Ignore any client-supplied phone/uid/role/gymId.
    const idToken =
      typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    const verification = await firebasePhoneOnlyVerifier(idToken);
    if (!verification.ok) {
      res.status(verification.statusCode).json({
        error: verification.error,
        code: verification.code,
      });
      return;
    }

    const linkResult = store.resolveAndLinkStaffByVerifiedFirebase({
      firebaseUid: verification.claims.uid,
      phoneNumberE164: verification.claims.phoneNumber,
    });
    if (!linkResult.ok) {
      res.status(linkResult.statusCode).json({
        error: linkResult.error,
        code: linkResult.code,
      });
      return;
    }

    const token = signSessionToken(linkResult.user.id);
    setSessionCookie(req, res, token);
    res.json({
      token,
      user: linkResult.user,
      firstLoginLinked: linkResult.firstLoginLinked,
    });
    })
  );

  // Returning Firebase Auth session restore
  // Accepts ONLY Firebase Phone OTP (`sign_in_provider === 'phone'`) for all roles.
  router.post(
    '/auth/firebase-session/restore',
    wrapAsyncMutationHandler(async (req, res) => {
    const rateKey = `restore:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    const rateCheck = ownerAuthRateLimiter.consume(rateKey);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: `Too many verification attempts. Please try again in ${rateCheck.retryAfterSec} seconds.`,
      });
      return;
    }

    const idToken =
      typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    const verification = await firebaseTokenVerifier(idToken, {
      allowedProviders: ['phone'],
    });
    if (!verification.ok) {
      const code =
        verification.code === 'PROVIDER_NOT_PHONE'
          ? 'UNSUPPORTED_AUTH_PROVIDER'
          : verification.code;
      res.status(verification.statusCode).json({
        error: verification.error,
        code,
      });
      return;
    }

    const restoreResult = store.restoreSessionByVerifiedFirebase({
      firebaseUid: verification.claims.uid,
      phoneNumberE164: verification.claims.phoneNumber,
      signInProvider: verification.claims.signInProvider,
    });
    if (!restoreResult.ok) {
      const paymentRequired =
        'paymentRequired' in restoreResult ? restoreResult.paymentRequired : undefined;
      res.status(restoreResult.statusCode).json({
        error: restoreResult.error,
        code: restoreResult.code,
        ...(paymentRequired ? { paymentRequired } : {}),
      });
      return;
    }

    if (
      await checkAnySessionRevoked(
        restoreResult.user.id,
        verification.claims.authTime * 1000,
        undefined,
        true
      )
    ) {
      res.status(401).json({
        error: 'Your Firebase session was revoked. Please sign in again.',
        code: 'TOKEN_REVOKED',
      });
      return;
    }

    const token = signSessionToken(restoreResult.user.id);
    setSessionCookie(req, res, token);
    res.json({
      token,
      user: restoreResult.user,
      firstLoginLinked: restoreResult.firstLoginLinked,
    });
    })
  );

  // Public self-registration is strictly disabled — members are created exclusively by their Gym Owner
  router.post('/auth/register', (_req, res) => {
    res.status(403).json({
      error:
        'Public member sign-up is disabled. Please contact your gym administrator to register your phone number.',
    });
  });

  // Minimal safe public status for the Super Admin Firebase Phone OTP login screen.
  // Never exposes the authorized phone number, Firebase UIDs, password hashes, secrets, or IAM errors.
  router.get('/auth/admin/config', (_req, res) => {
    try {
      const adminStatus = getFirebaseAdminStatus();
      const currentAdminUid = store.getUserFirebaseUid(AUTHORIZED_SUPER_ADMIN_USER_ID);
      const uidLinked = !isLegacySuperAdminUidPlaceholder(currentAdminUid);
      const readinessStatus = computeAuthReadinessStatus({
        adminStatus,
        superAdminPasswordConfigured: true,
        authMethod: 'FIREBASE_PHONE_OTP',
      });
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.json({
        authMethod: 'FIREBASE_PHONE_OTP',
        otpEnabled: true,
        uidLinked,
        firebaseAdminConfigured: adminStatus.configured,
        firebaseAdminInitialized: adminStatus.firebaseAdminInitialized,
        firebaseSdkInitialized: adminStatus.sdkInitialized,
        firebaseLiveVerified: adminStatus.liveVerified,
        firebaseAdminState: adminStatus.firebaseAdminState,
        firebaseProjectId:
          adminStatus.projectId || getConfiguredFirebaseProjectId() || null,
        environment: adminStatus.environment,
        readinessStatus,
      });
    } catch (err) {
      console.error(
        '[GymFlow SuperAdmin] Unexpected error in GET /api/auth/admin/config:',
        err instanceof Error ? err.message : 'unknown'
      );
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.status(503).json({
        error: 'Unable to verify Super Admin authentication status right now. Please try again.',
        code: 'ADMIN_STATUS_UNAVAILABLE',
      });
    }
  });

  // Retired Super Admin password authentication & provisioning endpoints (410 Gone)
  const sendAdminPasswordRetired = (_req: express.Request, res: express.Response) => {
    res.status(410).json({
      error:
        'Super Admin password authentication has been retired. Please sign in using Firebase Phone OTP.',
      code: 'ADMIN_PASSWORD_AUTH_RETIRED',
    });
  };

  router.post('/auth/admin/setup-password', sendAdminPasswordRetired);
  router.post('/auth/admin/password-login', sendAdminPasswordRetired);
  router.post('/auth/admin/rotate-password', sendAdminPasswordRetired);
  router.post('/auth/admin/check-phone', sendAdminPasswordRetired);

  // Shared Super Admin Firebase Phone OTP verification, atomic UID binding, and session issuance.
  // Never trusts client-submitted phone numbers, UIDs, roles, or authorization flags.
  // Never logs or returns the authorized phone number.
  const completeSuperAdminFirebaseSession = async (
    req: express.Request,
    res: express.Response,
    idToken: string,
    ipKey: string
  ): Promise<void> => {
    const verification = await firebaseTokenVerifier(idToken, {
      allowedProviders: ['phone'],
    });
    if (!verification.ok) {
      const mappedCode =
        verification.code === 'PROVIDER_NOT_PHONE'
          ? 'UNSUPPORTED_AUTH_PROVIDER'
          : verification.code;
      logSuperAdminAuthAudit({
        outcome: 'ADMIN_LOGIN_FAILED',
        ip: ipKey,
        reason: mappedCode,
        statusCode: verification.statusCode,
      });
      res.status(verification.statusCode).json({
        error: verification.error,
        code: mappedCode,
      });
      return;
    }

    const expectedPhone = getAuthorizedSuperAdminPhone();
    const rawClaimPhone =
      typeof verification.claims.phoneNumber === 'string'
        ? verification.claims.phoneNumber.trim()
        : '';
    const normalizedClaim = rawClaimPhone
      ? normalizePhoneToE164(rawClaimPhone, '+91')
      : null;

    if (!normalizedClaim?.valid || normalizedClaim.e164 !== expectedPhone) {
      logSuperAdminAuthAudit({
        outcome: 'ADMIN_LOGIN_FAILED',
        ip: ipKey,
        reason: 'unauthorized_phone',
        statusCode: 403,
      });
      res.status(403).json({
        error:
          'Authenticated phone number does not match the authorized Super Admin account.',
        code: 'UNAUTHORIZED_ADMIN_PHONE',
      });
      return;
    }

    if (
      await checkAnySessionRevoked(
        AUTHORIZED_SUPER_ADMIN_USER_ID,
        verification.claims.authTime * 1000,
        undefined,
        true
      )
    ) {
      logSuperAdminAuthAudit({
        outcome: 'ADMIN_LOGIN_REVOKED',
        ip: ipKey,
        reason: 'token_revoked',
        statusCode: 401,
      });
      res.status(401).json({
        error: 'Your Firebase session was revoked. Please sign in again.',
        code: 'TOKEN_REVOKED',
      });
      return;
    }

    const linkedAtIso = new Date().toISOString();
    let persistedLinkedAt = linkedAtIso;

    // Fail closed against Firestore before mutating in-memory state: atomically migrate
    // the legacy placeholder UID exactly once across multi-instance Cloud Run containers.
    if (activeFirestoreRepo.isConnected()) {
      const txResult = await activeFirestoreRepo.linkSuperAdminFirebaseUidOnce({
        userId: AUTHORIZED_SUPER_ADMIN_USER_ID,
        legacyPlaceholderUid: AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
        firebaseUid: verification.claims.uid,
        phoneE164: expectedPhone,
        linkedAtIso,
      });
      if (!txResult.ok) {
        logSuperAdminAuthAudit({
          outcome:
            txResult.statusCode >= 500
              ? 'ADMIN_LOGIN_FIRESTORE_ERROR'
              : 'ADMIN_LOGIN_FAILED',
          ip: ipKey,
          reason: txResult.code,
          statusCode: txResult.statusCode,
        });
        res.status(txResult.statusCode).json({
          error: txResult.error,
          code: txResult.code,
        });
        return;
      }
      persistedLinkedAt = txResult.data.firebaseLinkedAt;
    }

    const linkResult = store.resolveAndLinkSuperAdminByVerifiedFirebase({
      firebaseUid: verification.claims.uid,
      phoneNumberE164: verification.claims.phoneNumber,
      signInProvider: verification.claims.signInProvider,
      allowInitialUidLink: true,
      linkedAtIso: persistedLinkedAt,
    });
    if (!linkResult.ok) {
      logSuperAdminAuthAudit({
        outcome: 'ADMIN_LOGIN_FAILED',
        ip: ipKey,
        reason: linkResult.code,
        statusCode: linkResult.statusCode,
      });
      res.status(linkResult.statusCode).json({
        error: linkResult.error,
        code: linkResult.code,
      });
      return;
    }

    const token = signSessionToken(linkResult.user.id);
    setSessionCookie(req, res, token);
    store.addAuditLog({
      scope: 'PLATFORM',
      gymId: null,
      actorUserId: linkResult.user.id,
      actorName: linkResult.user.name,
      actorRole: 'SUPER_ADMIN',
      action: 'ADMIN_SIGN_IN',
      targetType: 'SESSION',
      targetId: linkResult.user.id,
      details: `Super Admin authenticated via Firebase Phone OTP (${linkResult.user.email})`,
    });
    logSuperAdminAuthAudit({
      outcome: linkResult.firstLoginLinked
        ? 'ADMIN_LOGIN_UID_LINKED'
        : 'ADMIN_LOGIN_SUCCEEDED',
      ip: ipKey,
      statusCode: 200,
    });
    res.json({
      token,
      user: linkResult.user,
      firstLoginLinked: linkResult.firstLoginLinked,
    });
  };

  // Fixed-destination Super Admin Firebase Phone OTP Dispatch
  // Sends OTP solely to the privately configured backend SUPER_ADMIN_PHONE using the client's
  // Firebase RecaptchaVerifier token. Never accepts, returns, or logs any phone number.
  router.post(
    '/auth/admin/send-otp',
    wrapAsyncMutationHandler(async (req, res) => {
      const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
      const rateKey = `admin-send-otp:${ipKey}`;
      const rateCheck = adminLoginRateLimiter.consume(rateKey);
      if (!rateCheck.allowed) {
        logSuperAdminAuthAudit({
          outcome: 'ADMIN_LOGIN_RATE_LIMITED',
          ip: ipKey,
          reason: 'send_otp_rate_limit',
          statusCode: 429,
        });
        res.status(429).json({
          error: `Too many OTP requests. Please try again in ${rateCheck.retryAfterSec} seconds.`,
          code: 'TOO_MANY_REQUESTS',
        });
        return;
      }

      const sharedRate = await sharedSecurityStore.consumeRateLimit(
        rateKey,
        10,
        15 * 60 * 1000
      );
      if (!sharedRate.allowed) {
        logSuperAdminAuthAudit({
          outcome: 'ADMIN_LOGIN_RATE_LIMITED',
          ip: ipKey,
          reason: 'shared_send_otp_rate_limit',
          statusCode: 429,
        });
        res.status(429).json({
          error: `Too many OTP requests. Please try again in ${sharedRate.retryAfterSec} seconds.`,
          code: 'TOO_MANY_REQUESTS',
        });
        return;
      }

      const recaptchaToken =
        typeof req.body?.recaptchaToken === 'string'
          ? req.body.recaptchaToken.trim()
          : '';
      if (!recaptchaToken) {
        res.status(400).json({
          error: 'Verification check is required before requesting an OTP.',
          code: 'CAPTCHA_CHECK_FAILED',
        });
        return;
      }

      const authorizedPhone = getAuthorizedSuperAdminPhone();
      const dispatchResult = await sendSuperAdminPhoneOtp({
        phoneNumberE164: authorizedPhone,
        recaptchaToken,
      });
      if (!dispatchResult.ok) {
        logSuperAdminAuthAudit({
          outcome: 'ADMIN_OTP_SEND_FAILED',
          ip: ipKey,
          reason: dispatchResult.code,
          statusCode: dispatchResult.statusCode,
        });
        res.status(dispatchResult.statusCode).json({
          error: dispatchResult.error,
          code: dispatchResult.code,
        });
        return;
      }

      logSuperAdminAuthAudit({
        outcome: 'ADMIN_OTP_SENT',
        ip: ipKey,
        statusCode: 200,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        sessionInfo: dispatchResult.sessionInfo,
      });
    })
  );

  // Fixed-destination Super Admin Firebase Phone OTP Verification & Session Exchange
  // Confirms the 6-digit OTP server-side via Firebase Identity Toolkit, verifies the resulting
  // Firebase ID token via Firebase Admin SDK, binds/checks the canonical Super Admin UID, and
  // creates the secure HttpOnly session without ever exposing the authorized phone number.
  router.post(
    '/auth/admin/verify-otp',
    wrapAsyncMutationHandler(async (req, res) => {
      const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
      const rateKey = `admin-session:${ipKey}`;
      const rateCheck = adminLoginRateLimiter.consume(rateKey);
      if (!rateCheck.allowed) {
        logSuperAdminAuthAudit({
          outcome: 'ADMIN_LOGIN_RATE_LIMITED',
          ip: ipKey,
          reason: 'local_rate_limit',
          statusCode: 429,
        });
        res.status(429).json({
          error: `Too many verification attempts. Please try again in ${rateCheck.retryAfterSec} seconds.`,
          code: 'TOO_MANY_REQUESTS',
        });
        return;
      }

      const sharedRate = await sharedSecurityStore.consumeRateLimit(
        rateKey,
        25,
        15 * 60 * 1000
      );
      if (!sharedRate.allowed) {
        logSuperAdminAuthAudit({
          outcome: 'ADMIN_LOGIN_RATE_LIMITED',
          ip: ipKey,
          reason: 'shared_rate_limit',
          statusCode: 429,
        });
        res.status(429).json({
          error: `Too many verification attempts. Please try again in ${sharedRate.retryAfterSec} seconds.`,
          code: 'TOO_MANY_REQUESTS',
        });
        return;
      }

      const sessionInfo =
        typeof req.body?.sessionInfo === 'string' ? req.body.sessionInfo.trim() : '';
      const rawOtp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
      const cleanOtp = rawOtp.replace(/\D/g, '');
      if (!sessionInfo || !/^\d{6}$/.test(cleanOtp)) {
        res.status(400).json({
          error: 'Please enter a valid 6-digit verification code.',
          code: 'INVALID_VERIFICATION_CODE',
        });
        return;
      }

      const confirmResult = await verifySuperAdminPhoneOtp({
        sessionInfo,
        code: cleanOtp,
      });
      if (!confirmResult.ok) {
        logSuperAdminAuthAudit({
          outcome: 'ADMIN_LOGIN_FAILED',
          ip: ipKey,
          reason: confirmResult.code,
          statusCode: confirmResult.statusCode,
        });
        res.status(confirmResult.statusCode).json({
          error: confirmResult.error,
          code: confirmResult.code,
        });
        return;
      }

      await completeSuperAdminFirebaseSession(req, res, confirmResult.idToken, ipKey);
    })
  );

  // Super Admin Firebase Phone OTP Session Exchange (direct verified ID token path)
  router.post(
    '/auth/admin/firebase-session',
    wrapAsyncMutationHandler(async (req, res) => {
      const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
      const rateKey = `admin-session:${ipKey}`;
      const rateCheck = adminLoginRateLimiter.consume(rateKey);
      if (!rateCheck.allowed) {
        logSuperAdminAuthAudit({
          outcome: 'ADMIN_LOGIN_RATE_LIMITED',
          ip: ipKey,
          reason: 'local_rate_limit',
          statusCode: 429,
        });
        res.status(429).json({
          error: `Too many verification attempts. Please try again in ${rateCheck.retryAfterSec} seconds.`,
          code: 'TOO_MANY_REQUESTS',
        });
        return;
      }

      const sharedRate = await sharedSecurityStore.consumeRateLimit(
        rateKey,
        25,
        15 * 60 * 1000
      );
      if (!sharedRate.allowed) {
        logSuperAdminAuthAudit({
          outcome: 'ADMIN_LOGIN_RATE_LIMITED',
          ip: ipKey,
          reason: 'shared_rate_limit',
          statusCode: 429,
        });
        res.status(429).json({
          error: `Too many verification attempts. Please try again in ${sharedRate.retryAfterSec} seconds.`,
          code: 'TOO_MANY_REQUESTS',
        });
        return;
      }

      const idToken =
        typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
      await completeSuperAdminFirebaseSession(req, res, idToken, ipKey);
    })
  );

  // Legacy hardcoded demo OTP routes are permanently disabled
  router.post('/auth/demo-admin/request-otp', (_req, res) => {
    res.status(410).json({
      error:
        'Legacy demo OTP login has been permanently disabled. Super Admin signs in using Firebase Phone OTP.',
      code: 'LEGACY_OTP_DISABLED',
    });
  });

  router.post('/auth/demo-admin/verify-otp', (_req, res) => {
    res.status(410).json({
      error:
        'Legacy demo OTP verification has been permanently disabled. Super Admin signs in using Firebase Phone OTP.',
      code: 'LEGACY_OTP_DISABLED',
    });
  });

  // Gated strictly behind non-production ENABLE_DEMO_AUTH=true (ALWAYS disabled when NODE_ENV=production)
  router.post('/auth/demo-session', (req, res) => {
    if (!demoSessionAllowed()) {
      res.status(403).json({
        error: 'Demo authentication is disabled in this environment.',
        code: 'DEMO_AUTH_DISABLED',
      });
      return;
    }

    const demoKey = typeof req.body?.demoKey === 'string' ? req.body.demoKey : '';
    const user = store.authenticateDemoAccount(demoKey);
    if (!user) {
      res.status(400).json({ error: 'Unknown demo role key.' });
      return;
    }
    const token = signSessionToken(user.id);
    setSessionCookie(req, res, token);
    res.json({ token, user });
  });

  // Secure logout with multi-instance session revocation + Firebase refresh-token revocation
  router.post(
    '/auth/logout',
    wrapAsyncMutationHandler(async (req, res) => {
    const authHeader = req.headers.authorization;
    const rawBearer =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const cookieToken = parseSessionCookie(req);

    let revokedUserId: string | null = null;
    let revokedJti: string | undefined;
    let firebaseUidToRevoke: string | null = null;

    const candidateSessionToken =
      rawBearer && rawBearer.split('.').length === 2 ? rawBearer : cookieToken;
    if (candidateSessionToken) {
      const payload = verifySessionToken(candidateSessionToken);
      if (payload) {
        revokedUserId = payload.uid;
        revokedJti = payload.jti || undefined;
        firebaseUidToRevoke = store.getUserFirebaseUid(payload.uid);
      }
    }

    if (!revokedUserId && rawBearer && rawBearer.split('.').length === 3) {
      const fbCheck = await firebaseTokenVerifier(rawBearer, {
        allowedProviders: ['phone'],
      });
      if (fbCheck.ok) {
        firebaseUidToRevoke = fbCheck.claims.uid;
        const resolved = store.resolveAuthenticatedUserByFirebaseClaims({
          firebaseUid: fbCheck.claims.uid,
          phoneNumberE164: fbCheck.claims.phoneNumber,
          signInProvider: fbCheck.claims.signInProvider,
        });
        if (resolved.ok) {
          revokedUserId = resolved.user.id;
        }
      }
    }

    if (revokedUserId) {
      store.revokeUserSessions(revokedUserId, { jti: revokedJti });
      await sharedSecurityStore.recordSessionRevocation(revokedUserId, {
        jti: revokedJti,
      });
    }
    if (firebaseUidToRevoke) {
      await revokeFirebaseTokens(firebaseUidToRevoke);
    }

    clearSessionCookie(req, res);
    res.json({ ok: true, revoked: Boolean(revokedUserId || firebaseUidToRevoke) });
    })
  );

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.sessionUser, authMethod: req.authMethod ?? 'SESSION_TOKEN' });
  });

  // Honest Firebase Admin & Firestore readiness diagnostics (Super Admin only; strictly read-only, never mints custom tokens)
  router.get(
    '/platform/firebase-status',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    async (req, res) => {
      if (req.query?.probe === 'live') {
        await verifyFirebaseAdminLiveConnectivity();
      }
      const adminStatus = getFirebaseAdminStatus();
      const currentAdminUid = store.getUserFirebaseUid(AUTHORIZED_SUPER_ADMIN_USER_ID);
      const uidLinked = !isLegacySuperAdminUidPlaceholder(currentAdminUid);
      const firebaseProjectId =
        adminStatus.projectId || getConfiguredFirebaseProjectId() || null;
      const readinessStatus = computeAuthReadinessStatus({
        adminStatus,
        superAdminPasswordConfigured: true,
        authMethod: 'FIREBASE_PHONE_OTP',
      });
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.json({
        // Standardized safe readiness diagnostic fields (never returns secrets/keys/tokens/hashes)
        firebaseAdminInitialized: adminStatus.firebaseAdminInitialized,
        firebaseProjectId,
        credentialMode: adminStatus.credentialMode,
        customTokenSigningAvailable: adminStatus.customTokenSigningAvailable,
        environment: adminStatus.environment,
        readinessStatus,
        firebaseAdminState: adminStatus.firebaseAdminState,
        // Existing structured platform status fields preserved for compatibility
        projectId: firebaseProjectId,
        storageBucket: adminStatus.storageBucket,
        adminSdkConfigured: adminStatus.configured,
        sdkInitialized: adminStatus.sdkInitialized,
        liveVerified: adminStatus.liveVerified,
        credentialSource: adminStatus.credentialSource,
        serviceAccountId: adminStatus.serviceAccountId,
        authReady: adminStatus.authReady,
        firestoreReady: adminStatus.firestoreReady,
        storageReady: adminStatus.storageReady,
        firestoreHydrated: store.firestoreHydrated,
        missingReason: adminStatus.missingReason,
        liveProbe: adminStatus.liveProbe,
        demoAuthEnabled: demoSessionAllowed(),
        sharedSecurityStateBackend: activeFirestoreRepo.isConnected()
          ? 'firestore-systemConfig'
          : 'in-memory-fallback',
        superAdminAuth: {
          mode: 'FIREBASE_PHONE_OTP',
          otpEnabled: true,
          uidLinked,
          authorizedPhoneConfigured: Boolean(getAuthorizedSuperAdminPhone()),
        },
        collections: {
          root: Object.values(FIRESTORE_ROOT_COLLECTIONS),
          gymSubcollections: Object.values(FIRESTORE_GYM_SUBCOLLECTIONS),
        },
      });
    }
  );

  router.patch('/auth/preferences', requireAuth, (req: AuthenticatedRequest, res) => {
    const result = store.setUserThemePreference(
      req.sessionUser!.id,
      req.body?.themePreference
    );
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    res.json({
      themePreference: result.themePreference,
      user: result.user,
    });
  });

  // ==================== SUPER ADMIN ROUTES (/api/platform/*) ====================
  router.get(
    '/platform/dashboard',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (_req, res) => {
      const todayIso = getGymLocalDateIso(new Date(), DEFAULT_GYM_TIMEZONE);
      for (const gym of store.gyms) {
        store.ensureExpiredTrialFirstInvoice(gym.id, todayIso);
      }
      const metrics = calculatePlatformSaasMetrics({
        gyms: store.gyms,
        members: store.members,
        memberships: store.memberships,
        subscriptions: store.saasSubscriptions,
        saasPayments: store.saasPayments,
        saasInvoices: store.saasInvoices,
        platformTodayIso: todayIso,
      });

      const gymById = new Map(store.gyms.map((g) => [g.id, g]));
      const gymNameById = new Map(store.gyms.map((g) => [g.id, g.name]));
      const subByGymId = new Map(store.saasSubscriptions.map((s) => [s.gymId, s]));
      const ownerById = new Map(store.users.map((u) => [u.id, u]));

      const reconciledInvoices = reconcileSaasInvoices({
        saasInvoices: store.saasInvoices,
        saasPayments: store.saasPayments,
        gyms: store.gyms,
        subscriptions: store.saasSubscriptions,
        todayIso,
      });

      const enrichedInvoices = reconciledInvoices.map((inv) => {
        const gym = gymById.get(inv.gymId) ?? null;
        const owner = gym ? ownerById.get(gym.ownerUserId) ?? null : null;
        const sub = subByGymId.get(inv.gymId) ?? null;
        return {
          ...inv,
          invoiceNumber: inv.invoiceNumber || inv.id.toUpperCase(),
          createdAtIso: inv.createdAtIso ?? inv.dueDateIso,
          gymCode: gym?.gymCode ?? inv.gymCode ?? '',
          gymName: gym?.name ?? inv.gymId,
          gymAddress: gym?.settings.address ?? '',
          ownerName: owner?.name ?? 'Club Owner',
          ownerPhone: owner?.phone ?? '',
          ownerEmail: owner?.email ?? gym?.settings.email ?? '',
          // Historical snapshot fields take precedence over mutable current subscription
          planName: inv.planName ?? sub?.planName ?? 'No active plan',
          billingInterval: inv.billingInterval ?? sub?.billingInterval ?? null,
          subscriptionStatus: sub?.status ?? null,
        };
      });

      const invoiceById = new Map(enrichedInvoices.map((i) => [i.id, i]));

      const enrichedPayments = store.saasPayments.map((p) => {
        const linkedInv = p.invoiceId ? invoiceById.get(p.invoiceId) ?? null : null;
        const sub = p.subscriptionId
          ? store.saasSubscriptions.find((s) => s.id === p.subscriptionId) ?? null
          : subByGymId.get(p.gymId) ?? null;
        const resolvedVerificationStatus =
          p.verificationStatus ??
          (p.status === 'SUCCESS' ||
          p.status === 'PARTIALLY_REFUNDED' ||
          p.status === 'REFUNDED'
            ? 'VERIFIED'
            : p.status === 'FAILED' || p.status === 'CANCELLED'
              ? 'FAILED'
              : 'PENDING_VERIFICATION');
        return {
          ...p,
          verificationStatus: resolvedVerificationStatus,
          invoiceNumber: linkedInv?.invoiceNumber ?? (p.invoiceId ? p.invoiceId.toUpperCase() : null),
          gymCode: gymById.get(p.gymId)?.gymCode ?? linkedInv?.gymCode ?? '',
          gymName: gymNameById.get(p.gymId) ?? p.gymId,
          planName:
            linkedInv?.planName ??
            sub?.planName ??
            (p.category === 'ONE_TIME' ? 'One-Time Setup' : 'Subscription'),
          billingInterval: linkedInv?.billingInterval ?? sub?.billingInterval ?? null,
        };
      });

      const overdueInvoices = enrichedInvoices.filter((inv) => inv.isOverdue);
      const pendingInvoices = enrichedInvoices.filter((inv) => inv.isOutstanding);
      const pendingPaymentGymIds = new Set(pendingInvoices.map((i) => i.gymId));

      const gymRows = store.gyms.map((gym) => {
        const gymMembers = store.members.filter(
          (m) => m.gymId === gym.id && m.accountStatus !== 'ARCHIVED'
        );
        const gymMemberships = store.memberships.filter((m) => m.gymId === gym.id);
        const activeMemberCount = new Set(
          gymMemberships
            .filter((ms) => getEffectiveMembershipStatus(ms, todayIso) === 'ACTIVE')
            .map((ms) => ms.memberId)
        ).size;
        const staffCount = store.staff.filter(
          (s) => s.gymId === gym.id && s.status === 'ACTIVE'
        ).length;
        const ownerUser = store.users.find((u) => u.id === gym.ownerUserId);
        const sub = subByGymId.get(gym.id) ?? null;
        const gymInvoices = enrichedInvoices.filter((i) => i.gymId === gym.id);
        const openInvoices = gymInvoices
          .filter((i) => i.isOutstanding)
          .sort((a, b) => a.dueDateIso.localeCompare(b.dueDateIso));
        const outstandingMinor = openInvoices.reduce(
          (sum, inv) => sum + inv.balanceDueMinor,
          0
        );
        const gymPayments = enrichedPayments.filter(
          (p) =>
            p.gymId === gym.id &&
            (p.status === 'SUCCESS' ||
              p.status === 'PARTIALLY_REFUNDED' ||
              p.status === 'REFUNDED')
        );
        const lastPaymentDateIso =
          gymPayments
            .map((p) => p.paymentDateIso)
            .sort((a, b) => b.localeCompare(a))[0] ?? null;

        const eligibility = evaluateSaasPaymentEligibility({
          gymStatus: gym.status,
          subscription: sub,
          todayIso,
          outstandingMinor,
          earliestOpenInvoiceDueDateIso: openInvoices[0]?.dueDateIso ?? null,
          hasPartialOpenInvoice: openInvoices.some(
            (i) => i.status === 'PARTIALLY_PAID'
          ),
        });

        const reactivationEligibility = evaluateTenantReactivationEligibility({
          gymStatus: gym.status,
          deletionState: gym.deletionState ?? null,
          subscription: sub,
          todayIso,
          outstandingMinor,
        });

        const billingDisplay = resolveTenantBillingDisplay({
          gymStatus: gym.status,
          subscription: sub,
          todayIso,
          outstandingMinor,
          openInvoiceDueDateIso: openInvoices[0]?.dueDateIso ?? null,
          lastPaymentDateIso,
        });

        const matchedPlan = store.saasPlans.find((p) => p.id === sub?.planId) ?? null;
        const planMrrMinor = calculatePlanMrrMinor({
          subscription: sub,
          plan: matchedPlan,
        });

        return {
          ...gym,
          gymCode: gym.gymCode ?? '',
          helpDeskPhone: gym.settings.helpDeskPhone ?? '',
          city: gym.settings.city ?? '',
          state: gym.settings.state ?? '',
          country: gym.settings.country ?? 'India',
          planId: sub?.planId ?? matchedPlan?.id ?? null,
          planCode: matchedPlan?.code ?? null,
          resolvedPlanName: matchedPlan?.name ?? sub?.planName ?? 'No Plan',
          memberCount: gymMembers.length,
          activeMemberCount,
          staffCount,
          ownerName: ownerUser?.name ?? 'Club Owner',
          ownerEmail: ownerUser?.email ?? gym.settings.email,
          ownerPhone: ownerUser?.phone ?? '',
          ownerFirebaseLinked: Boolean(ownerUser?.firebaseUid),
          subscription: sub,
          planMrrMinor,
          normalizedMrrMinor:
            gym.status === 'ACTIVE' && sub && sub.status === 'ACTIVE'
              ? normalizeToMrrMinor(sub.priceMinor, sub.billingInterval)
              : 0,
          paymentStatus: eligibility.billingStatus,
          canRecordPayment: eligibility.eligible && !gym.deletionState,
          paymentEligibilityReason: eligibility.reason,
          canReactivate: reactivationEligibility.canReactivate,
          reactivationBlockReason: reactivationEligibility.reason,
          reactivationBlockMessage: reactivationEligibility.errorMessage,
          trialDurationDays: sub?.trialDurationDays ?? null,
          trialEndDateIso: billingDisplay.trialEndDateIso,
          trialDaysRemaining: billingDisplay.trialDaysRemaining,
          trialExpired: billingDisplay.trialExpired,
          daysUntilBilling: eligibility.daysUntilBilling,
          outstandingMinor,
          openInvoiceId: openInvoices[0]?.id ?? null,
          openInvoiceDueDateIso: billingDisplay.openInvoiceDueDateIso,
          openInvoiceOverdue: billingDisplay.openInvoiceOverdue,
          openInvoiceTotalMinor: openInvoices[0]?.totalMinor ?? null,
          lastPaymentDateIso: billingDisplay.lastPaymentDateIso,
          nextBillingDateIso: billingDisplay.nextBillingDateIso,
          nextBillingStatusLabel: billingDisplay.nextBillingStatusLabel,
          reportsPackEnabled:
            store.resolveGymEntitlementsForGym(gym.id)?.features.advanced_reports ??
            false,
        };
      });

      // Real Action Center items derived strictly from actual platform records
      const actionItems = buildPlatformActionCenterItems({
        gyms: gymRows,
        overdueInvoices,
        payments: enrichedPayments,
        auditLogs: store.auditLogs,
        dismissedItems: store.dismissedActionItems,
        todayIso,
      });

      const openSupportTicketsCount = store.supportTickets.filter(
        (t) =>
          t.status === 'OPEN' ||
          t.status === 'IN_PROGRESS' ||
          t.status === 'WAITING_FOR_OWNER'
      ).length;

      // Centralised Gym Owner Requests for Action Centre (kept strictly separate from subscription/billing alerts)
      const ownerRequestActionCenter = buildPlatformOwnerRequestActionItems({
        gyms: gymRows.map((g) => ({
          id: g.id,
          gymCode: g.gymCode,
          name: g.name,
          ownerName: g.ownerName,
          ownerPhone: g.ownerPhone,
        })),
        whatsappCreditPurchases: store.listAllWhatsAppCreditPurchases(),
        planChangeRequests: store.listAllPlanChangeRequestsForSuperAdmin(),
        supportTickets: store.supportTickets,
        ignoredRecords: store.ignoredActionCenterRequests,
      });

      res.json({
        platformTodayIso: todayIso,
        metrics,
        billingSummary: {
          overdueInvoiceCount: overdueInvoices.length,
          pendingInvoiceCount: pendingInvoices.length,
          pendingPaymentGymsCount: pendingPaymentGymIds.size,
        },
        openSupportTicketsCount,
        reportsPackConfig: store.getReportsPackConfig(),
        actionItems,
        ownerRequests: ownerRequestActionCenter.activeRequests,
        ignoredOwnerRequests: ownerRequestActionCenter.ignoredRequests,
        ownerRequestSummary: ownerRequestActionCenter.summary,
        gyms: gymRows,
        saasPlans: store.listSaasPlans(),
        subscriptions: store.saasSubscriptions,
        saasInvoices: enrichedInvoices,
        saasPayments: enrichedPayments,
        planChangeHistory: store.saasPlanChangeHistory.slice(0, 50),
        auditLogs: store.auditLogs.slice(0, 50),
        tenantDeletionAudits: store.tenantDeletionAudits.slice(0, 50),
      });
    }
  );

  // Super Admin Platform Analytics Charts (platform-level, never gated by gym Reports pack, zero owner PII)
  router.get(
    '/platform/analytics',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req, res) => {
      const todayIso = getGymLocalDateIso(new Date(), DEFAULT_GYM_TIMEZONE);
      const range = parseDateRangePreset(req.query.range, '6m');
      const customStartDate =
        typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
      const customEndDate =
        typeof req.query.endDate === 'string' ? req.query.endDate : undefined;
      const rangeResolution = resolveDashboardDateRange({
        todayIso,
        preset: range,
        startDate: customStartDate,
        endDate: customEndDate,
      });
      if (rangeResolution.ok === false) {
        res.status(400).json({ error: rangeResolution.error });
        return;
      }
      const activeRange = rangeResolution.range;
      const tenantGranularity =
        parseAnalyticsGranularity(req.query.tenantGranularity) ??
        activeRange.defaultGranularity;
      const revenueGranularity =
        parseAnalyticsGranularity(req.query.revenueGranularity) ??
        activeRange.defaultGranularity;

      const analytics = buildPlatformAnalytics({
        gyms: store.gyms,
        subscriptions: store.saasSubscriptions,
        plans: store.saasPlans,
        invoices: store.saasInvoices,
        payments: store.saasPayments,
        todayIso,
        range: activeRange.preset,
        customStartDate: activeRange.startDate,
        customEndDate: activeRange.endDate,
        tenantGranularity,
        revenueGranularity,
        currency: 'INR',
        timezone: DEFAULT_GYM_TIMEZONE,
      });

      res.json(analytics);
    }
  );

  router.post(
    '/platform/action-center/dismiss',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req, res) => {
      const aReq = req as AuthenticatedRequest;
      const itemId =
        typeof req.body?.itemId === 'string' ? req.body.itemId.trim() : '';
      const gymId =
        typeof req.body?.gymId === 'string' ? req.body.gymId.trim() : '';
      const category = (
        typeof req.body?.category === 'string' ? req.body.category.trim() : ''
      ) as PlatformActionCategory;
      const stateFingerprint =
        typeof req.body?.stateFingerprint === 'string'
          ? req.body.stateFingerprint.trim()
          : '';

      if (!itemId || !gymId || !stateFingerprint) {
        res.status(400).json({
          error: 'itemId, gymId, and stateFingerprint are required.',
        });
        return;
      }

      if (!isIgnorableActionCategory(category)) {
        res.status(400).json({
          error:
            'Only suspended or cancelled tenant alerts can be ignored in the Action Center.',
        });
        return;
      }

      try {
        const dismissed = store.dismissActionCenterItem({
          itemId,
          gymId,
          category,
          stateFingerprint,
          actorUserId: aReq.sessionUser!.id,
        });
        res.status(200).json({ dismissed });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Unable to dismiss Action Center item.',
        });
      }
    }
  );

  // Ignore a Gym Owner request card in the Super Admin Action Centre (never mutates/deletes original request)
  router.post(
    '/platform/action-center/requests/ignore',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req, res) => {
      const aReq = req as AuthenticatedRequest;
      const requestType =
        typeof req.body?.requestType === 'string' ? req.body.requestType.trim() : '';
      const requestId =
        typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
      const note =
        typeof req.body?.note === 'string' ? req.body.note.trim() : undefined;

      if (!isValidPlatformOwnerRequestType(requestType) || !requestId) {
        res.status(400).json({
          error: 'Valid requestType and requestId are required.',
        });
        return;
      }

      const result = store.ignoreActionCenterRequest({
        requestType,
        requestId,
        note,
        actor: aReq.sessionUser!,
      });

      if (result.ok === false) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }

      res.status(200).json({
        ignored: result.ignored,
        alreadyIgnored: result.alreadyIgnored,
      });
    }
  );

  // Restore an ignored Gym Owner request back into the active Super Admin Action Centre
  router.post(
    '/platform/action-center/requests/restore',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req, res) => {
      const aReq = req as AuthenticatedRequest;
      const requestType =
        typeof req.body?.requestType === 'string' ? req.body.requestType.trim() : '';
      const requestId =
        typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';

      if (!isValidPlatformOwnerRequestType(requestType) || !requestId) {
        res.status(400).json({
          error: 'Valid requestType and requestId are required.',
        });
        return;
      }

      const result = store.restoreActionCenterRequest({
        requestType,
        requestId,
        actor: aReq.sessionUser!,
      });

      if (result.ok === false) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }

      res.status(200).json({
        restored: result.restored,
      });
    }
  );

  router.get(
    '/platform/locations/india',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (_req: AuthenticatedRequest, res) => {
      res.json({
        states: store.getIndianLocationCatalog(),
      });
    }
  );

  router.post(
    '/platform/locations/india/cities',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const state = typeof req.body?.state === 'string' ? req.body.state : '';
      const city = typeof req.body?.city === 'string' ? req.body.city : '';
      const result = store.addCustomIndianCity({
        state,
        city,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.status(201).json({
        state: result.state,
        stateCode: result.stateCode,
        city: result.city,
        cities: result.cities,
        states: store.getIndianLocationCatalog(),
      });
    }
  );

  router.get(
    '/platform/gym-id-sequences',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (_req: AuthenticatedRequest, res) => {
      res.json({
        sequences: store.inspectGymIdSequences(),
      });
    }
  );

  router.post(
    '/platform/gyms',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const headerIdemKey = req.header('idempotency-key');
      const bodyIdemKey =
        typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : '';
      const idempotencyKey = (bodyIdemKey || headerIdemKey || '').trim() || undefined;

      const result = store.createGymTenantBySuperAdmin({
        name: typeof req.body?.name === 'string' ? req.body.name : '',
        ownerName: typeof req.body?.ownerName === 'string' ? req.body.ownerName : '',
        ownerPhone: typeof req.body?.ownerPhone === 'string' ? req.body.ownerPhone : '',
        ownerEmail: typeof req.body?.ownerEmail === 'string' ? req.body.ownerEmail : '',
        helpDeskPhone:
          typeof req.body?.helpDeskPhone === 'string' ? req.body.helpDeskPhone : undefined,
        phone: typeof req.body?.phone === 'string' ? req.body.phone : '',
        city: typeof req.body?.city === 'string' ? req.body.city : undefined,
        state: typeof req.body?.state === 'string' ? req.body.state : undefined,
        country: typeof req.body?.country === 'string' ? req.body.country : undefined,
        address: typeof req.body?.address === 'string' ? req.body.address : undefined,
        planId: typeof req.body?.planId === 'string' ? req.body.planId : undefined,
        billingInterval:
          typeof req.body?.billingInterval === 'string'
            ? req.body.billingInterval
            : undefined,
        subscriptionMode:
          typeof req.body?.subscriptionMode === 'string'
            ? req.body.subscriptionMode
            : undefined,
        trialMode:
          typeof req.body?.trialMode === 'string' ? req.body.trialMode : undefined,
        trialDays:
          req.body?.trialDays !== undefined && req.body?.trialDays !== null
            ? req.body.trialDays
            : undefined,
        priceMinor:
          req.body?.priceMinor !== undefined ? Number(req.body.priceMinor) : undefined,
        customPriceMinor:
          req.body?.customPriceMinor !== undefined && req.body?.customPriceMinor !== null
            ? Number(req.body.customPriceMinor)
            : null,
        payment:
          req.body?.payment && typeof req.body.payment === 'object'
            ? {
                paymentMethod:
                  typeof req.body.payment.paymentMethod === 'string'
                    ? req.body.payment.paymentMethod
                    : undefined,
                paymentDateIso:
                  typeof req.body.payment.paymentDateIso === 'string'
                    ? req.body.payment.paymentDateIso
                    : undefined,
                transactionReference:
                  typeof req.body.payment.transactionReference === 'string'
                    ? req.body.payment.transactionReference
                    : undefined,
                notes:
                  typeof req.body.payment.notes === 'string'
                    ? req.body.payment.notes
                    : undefined,
                amountMinor:
                  req.body.payment.amountMinor !== undefined &&
                  req.body.payment.amountMinor !== null
                    ? Number(req.body.payment.amountMinor)
                    : undefined,
                verificationStatus:
                  typeof req.body.payment.verificationStatus === 'string'
                    ? req.body.payment.verificationStatus
                    : undefined,
              }
            : undefined,
        idempotencyKey,
        actor: req.sessionUser!,
      });

      if (!result.ok) {
        res.status(result.statusCode).json({
          error: result.error,
          ...(result.fieldErrors ? { fieldErrors: result.fieldErrors } : {}),
        });
        return;
      }

      res.status(result.statusCode).json({
        gym: result.gym,
        subscription: result.subscription,
        initialInvoice: result.initialInvoice,
        initialPayment: result.initialPayment,
        ownerReused: result.ownerReused,
        idempotentReplay: result.idempotentReplay,
      });
    }
  );

  router.patch(
    '/platform/gyms/:gymId',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const gym = store.gyms.find((g) => g.id === req.params.gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym tenant not found.' });
        return;
      }
      if (gym.deletionState) {
        res.status(409).json({
          error:
            'This tenant is locked for deletion and cannot be modified. Retry deletion to finish removing it.',
          code: 'TENANT_DELETION_LOCKED',
        });
        return;
      }

      const nextName =
        typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const nextAddress =
        typeof req.body?.address === 'string' ? req.body.address.trim() : '';
      const nextCity =
        typeof req.body?.city === 'string' ? req.body.city.trim() : undefined;
      const nextState =
        typeof req.body?.state === 'string' ? req.body.state.trim() : undefined;
      const nextCountry =
        typeof req.body?.country === 'string' ? req.body.country.trim() : undefined;
      const nextPhone =
        typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
      const hasHelpDeskPhone = typeof req.body?.helpDeskPhone === 'string';
      const rawHelpDeskPhone = hasHelpDeskPhone ? req.body.helpDeskPhone.trim() : '';
      const nextOwnerPhone =
        typeof req.body?.ownerPhone === 'string'
          ? req.body.ownerPhone.trim()
          : '';
      const rawInterval = req.body?.billingInterval;
      const nextInterval: BillingInterval | null =
        rawInterval === 'MONTHLY' ||
        rawInterval === 'QUARTERLY' ||
        rawInterval === 'HALF_YEARLY' ||
        rawInterval === 'YEARLY'
          ? rawInterval
          : null;
      const nextPriceMinor =
        typeof req.body?.priceMinor === 'number' && Number.isFinite(req.body.priceMinor)
          ? Math.max(0, Math.round(req.body.priceMinor))
          : null;

      if (nextName && (nextName.length < 2 || nextName.length > 120)) {
        res
          .status(400)
          .json({ error: 'Gym name must be between 2 and 120 characters.' });
        return;
      }
      const locationValidation = validateTenantEditLocation({
        state: nextState,
        city: nextCity,
        previousState: gym.settings.state,
        previousCity: gym.settings.city,
        extraCitiesByStateCode: store.getCustomCitiesByStateCode(),
      });
      if (!locationValidation.valid) {
        const fieldErrors: { state?: string; city?: string } = {};
        if (locationValidation.stateError) {
          fieldErrors.state = locationValidation.stateError;
        }
        if (locationValidation.cityError) {
          fieldErrors.city = locationValidation.cityError;
        }
        res.status(400).json({
          error:
            locationValidation.stateError ??
            locationValidation.cityError ??
            'Select a valid Indian State/UT and matching City.',
          fieldErrors,
        });
        return;
      }
      let validatedHelpDeskPhone: string | undefined;
      if (hasHelpDeskPhone) {
        const hdCheck = validateHelpDeskPhone(rawHelpDeskPhone);
        if (!hdCheck.valid) {
          res.status(400).json({
            error: hdCheck.error ?? 'Enter a valid Help Desk contact number.',
          });
          return;
        }
        validatedHelpDeskPhone = hdCheck.e164;
      }

      // Validate and apply optional Owner Phone provisioning update BEFORE mutating gym fields
      if (nextOwnerPhone) {
        const ownerUpdate = store.updateGymOwnerPhone(
          gym.id,
          nextOwnerPhone,
          req.sessionUser!
        );
        if (!ownerUpdate.ok) {
          res.status(ownerUpdate.statusCode).json({ error: ownerUpdate.error });
          return;
        }
      }

      if (nextName) {
        gym.name = nextName;
        gym.settings.gymName = nextName;
        gym.settings.logoText = nextName;
      }
      if (nextAddress) gym.settings.address = nextAddress;
      if (locationValidation.shouldUpdateState && locationValidation.canonicalState !== undefined) {
        gym.settings.state = locationValidation.canonicalState;
      }
      if (locationValidation.shouldUpdateCity && locationValidation.canonicalCity !== undefined) {
        gym.settings.city = locationValidation.canonicalCity;
      }
      if (nextCountry !== undefined && nextCountry.length > 0) {
        gym.settings.country = nextCountry;
      }
      if (nextPhone) gym.settings.phone = nextPhone;
      if (hasHelpDeskPhone) {
        gym.settings.helpDeskPhone = validatedHelpDeskPhone || undefined;
      }

      const sub = store.saasSubscriptions.find((s) => s.gymId === gym.id);
      if (sub && (nextInterval || nextPriceMinor !== null)) {
        if (nextInterval) {
          sub.billingInterval = nextInterval;
          const matchedPlan = store.saasPlans.find((p) => p.id === sub.planId);
          const intervalLabel =
            nextInterval === 'YEARLY'
              ? 'Annual'
              : nextInterval === 'QUARTERLY'
              ? 'Quarterly'
              : nextInterval === 'HALF_YEARLY'
              ? 'Half-Yearly'
              : 'Monthly';
          sub.planName = matchedPlan
            ? `${matchedPlan.name} (${intervalLabel})`
            : `GymFlow (${intervalLabel})`;
        }
        if (nextPriceMinor !== null && nextPriceMinor >= 10_000) {
          sub.priceMinor = nextPriceMinor;
        }
      }

      store.addAuditLog({
        scope: 'PLATFORM',
        gymId: gym.id,
        actorUserId: req.sessionUser!.id,
        actorName: req.sessionUser!.name,
        actorRole: req.sessionUser!.role,
        action: 'GYM_UPDATED',
        targetType: 'GYM',
        targetId: gym.id,
        details: `Updated tenant details for ${gym.name}`,
      });

      const ownerUser = store.users.find((u) => u.id === gym.ownerUserId);
      res.json({
        gym,
        subscription: sub ?? null,
        ownerPhone: ownerUser?.phone ?? '',
        ownerFirebaseLinked: Boolean(ownerUser?.firebaseUid),
      });
    }
  );

  router.patch(
    '/platform/gyms/:gymId/status',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const gym = store.gyms.find((g) => g.id === req.params.gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }
      if (gym.deletionState) {
        res.status(409).json({
          error:
            'This tenant is locked for deletion and cannot change status or be reactivated. Retry deletion to finish removing it.',
          code: 'TENANT_DELETION_LOCKED',
        });
        return;
      }
      const nextStatus = req.body?.status as GymStatus;
      if (!['ACTIVE', 'SUSPENDED', 'CANCELLED'].includes(nextStatus)) {
        res.status(400).json({ error: 'Invalid gym status.' });
        return;
      }
      const todayIso = getGymLocalDateIso(new Date(), DEFAULT_GYM_TIMEZONE);
      const sub = store.saasSubscriptions.find((s) => s.gymId === gym.id) ?? null;
      const outstandingMinor = store.saasInvoices
        .filter((inv) => inv.gymId === gym.id && inv.status !== 'VOID')
        .reduce(
          (sum, inv) =>
            sum + Math.max(0, Math.round(inv.totalMinor - inv.amountPaidMinor)),
          0
        );

      if (nextStatus === 'ACTIVE' && gym.status !== 'ACTIVE') {
        const reactivationEligibility = evaluateTenantReactivationEligibility({
          gymStatus: gym.status,
          deletionState: gym.deletionState ?? null,
          subscription: sub,
          todayIso,
          outstandingMinor,
        });
        if (!reactivationEligibility.canReactivate) {
          res.status(409).json({
            error:
              reactivationEligibility.errorMessage ??
              'This tenant cannot be reactivated until billing requirements are satisfied.',
            code:
              reactivationEligibility.errorCode ??
              'REACTIVATION_NOT_ELIGIBLE',
          });
          return;
        }
      }

      gym.status = nextStatus;
      gym.cancelledAtIso = nextStatus === 'CANCELLED' ? todayIso : null;

      if (sub) {
        if (nextStatus === 'CANCELLED') {
          sub.status = 'CANCELLED';
        } else if (nextStatus === 'ACTIVE') {
          if (sub.status !== 'TRIAL') {
            sub.status = 'ACTIVE';
          }
        } else if (nextStatus === 'SUSPENDED') {
          const isExpired =
            isValidIsoDate(sub.endDateIso) &&
            diffCalendarDays(todayIso, sub.endDateIso) < 0;
          if (outstandingMinor > 0 || isExpired) {
            sub.status = 'PAST_DUE';
          }
        }
      }

      store.addAuditLog({
        scope: 'PLATFORM',
        gymId: gym.id,
        actorUserId: req.sessionUser!.id,
        actorName: req.sessionUser!.name,
        actorRole: req.sessionUser!.role,
        action: `GYM_STATUS_${nextStatus}`,
        targetType: 'GYM',
        targetId: gym.id,
        details: `Updated ${gym.name} status to ${nextStatus}`,
      });

      res.json({ gym });
    }
  );

  router.post(
    '/platform/gyms/:gymId/payments',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const gymId = String(req.params.gymId ?? '').trim();
      const amountMinor = Number(req.body?.amountMinor);
      const paymentMethod =
        typeof req.body?.paymentMethod === 'string' ? req.body.paymentMethod : '';
      const paymentDateIso =
        typeof req.body?.paymentDateIso === 'string'
          ? req.body.paymentDateIso
          : getGymLocalDateIso(new Date(), DEFAULT_GYM_TIMEZONE);
      const transactionReference =
        typeof req.body?.transactionReference === 'string'
          ? req.body.transactionReference
          : '';
      const notes = typeof req.body?.notes === 'string' ? req.body.notes : '';
      const invoiceId =
        typeof req.body?.invoiceId === 'string' && req.body.invoiceId.trim()
          ? req.body.invoiceId.trim()
          : null;
      const idempotencyKey =
        typeof req.body?.idempotencyKey === 'string'
          ? req.body.idempotencyKey
          : '';

      if (store.isTenantDeletionLocked(gymId)) {
        res.status(409).json({
          error:
            'Payments cannot be recorded for a tenant that is being deleted.',
          code: 'TENANT_DELETION_LOCKED',
        });
        return;
      }

      const verificationStatus =
        req.body?.verificationStatus === 'PENDING_VERIFICATION'
          ? 'PENDING_VERIFICATION'
          : 'VERIFIED';

      const planId =
        typeof req.body?.planId === 'string' && req.body.planId.trim()
          ? req.body.planId.trim()
          : null;
      const rawBillingInterval = req.body?.billingInterval;
      const billingInterval: BillingInterval | null =
        rawBillingInterval === 'MONTHLY' || rawBillingInterval === 'YEARLY'
          ? rawBillingInterval
          : null;

      const result = store.recordSaasPayment({
        gymId,
        amountMinor,
        paymentMethod,
        paymentDateIso,
        transactionReference,
        notes,
        invoiceId,
        idempotencyKey,
        verificationStatus,
        planId,
        billingInterval,
        recordedBy: {
          userId: req.sessionUser!.id,
          name: req.sessionUser!.name,
          email: req.sessionUser!.email,
        },
      });

      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }

      res.status(201).json({
        payment: result.payment,
        invoice: result.invoice,
        subscription: result.subscription,
        outstandingMinor: result.outstandingMinor,
        gym: result.gym,
        autoReactivated: result.autoReactivated,
      });
    }
  );

  // Idempotent Monthly / Annual SaaS invoice generation with historical snapshot
  router.post(
    '/platform/gyms/:gymId/invoices',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const gymId = String(req.params.gymId ?? '').trim();
      const rawInterval = req.body?.billingInterval;
      const billingInterval: BillingInterval | undefined =
        rawInterval === 'MONTHLY' ||
        rawInterval === 'QUARTERLY' ||
        rawInterval === 'HALF_YEARLY' ||
        rawInterval === 'YEARLY'
          ? rawInterval
          : undefined;
      const dueDateIso =
        typeof req.body?.dueDateIso === 'string' ? req.body.dueDateIso.trim() : undefined;
      const headerIdem =
        typeof req.headers['idempotency-key'] === 'string'
          ? req.headers['idempotency-key']
          : '';
      const idempotencyKey =
        typeof req.body?.idempotencyKey === 'string' && req.body.idempotencyKey.trim()
          ? req.body.idempotencyKey.trim()
          : headerIdem;

      const result = store.generateSaasSubscriptionInvoice({
        gymId,
        billingInterval,
        dueDateIso,
        idempotencyKey,
        actor: req.sessionUser!,
      });

      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }

      res.status(result.idempotentReplay ? 200 : 201).json({
        invoice: result.invoice,
        idempotentReplay: result.idempotentReplay,
      });
    }
  );

  // Verify a pending SaaS payment and atomically credit its invoice & subscription
  router.post(
    '/platform/payments/:paymentId/verify',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const paymentId = String(req.params.paymentId ?? '').trim();
      const result = store.verifyPendingSaasPayment({
        paymentId,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json({
        payment: result.payment,
        invoice: result.invoice,
        subscription: result.subscription,
        outstandingMinor: result.outstandingMinor,
        gym: result.gym,
        autoReactivated: result.autoReactivated,
      });
    }
  );

  // Authorized single SaaS invoice detail lookup for Super Admin
  router.get(
    '/platform/invoices/:invoiceId',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const invoiceId = String(req.params.invoiceId ?? '').trim();
      const detail = store.getSaasInvoiceDetailForActor({
        invoiceId,
        actor: req.sessionUser!,
      });
      if (!detail) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      res.json(detail);
    }
  );

  // Live pre-deletion inventory for Super Admin confirmation dialog
  router.get(
    '/platform/gyms/:gymId/deletion-summary',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const gymId = String(req.params.gymId ?? '').trim();
      if (!gymId || !/^[a-zA-Z0-9_-]{2,80}$/.test(gymId)) {
        res.status(400).json({ error: 'Invalid tenant identifier.' });
        return;
      }
      const summary = store.getTenantDeletionSummary(gymId);
      if (!summary) {
        res.status(404).json({ error: 'Gym tenant not found.' });
        return;
      }
      res.json({ summary });
    }
  );

  // Permanent Super Admin-only tenant deletion with backend gym-name verification & audit logging
  router.delete(
    '/platform/gyms/:gymId',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const gymId = String(req.params.gymId ?? '').trim();
      const confirmGymName =
        typeof req.body?.confirmGymName === 'string'
          ? req.body.confirmGymName
          : '';

      const result = store.deleteTenantSafely({
        gymId,
        confirmGymName,
        actor: req.sessionUser!,
      });

      if (!result.ok) {
        res.status(result.statusCode).json({
          error: result.error,
          code: result.code,
          ...(result.auditRecord ? { auditRecord: result.auditRecord } : {}),
        });
        return;
      }

      res.json({
        deleted: true,
        tenantId: gymId,
        gymName: result.auditRecord.gymName,
        auditRecord: result.auditRecord,
        deletedCounts: result.deletedCounts,
        batchesExecuted: result.batchesExecuted,
      });
    }
  );

  // ==================== GYM OWNER / STAFF ROUTES (/api/gym/:gymId/*) ====================
  // Block all normal operational gym routes once a tenant enters deletion
  router.use('/gym/:gymId', (req, res, next) => {
    const gymId = String(req.params.gymId ?? '').trim();
    if (gymId && store.isTenantDeletionLocked(gymId)) {
      res.status(409).json({
        error:
          'This gym tenant is currently locked for permanent deletion and is unavailable.',
        code: 'TENANT_DELETION_LOCKED',
      });
      return;
    }
    next();
  });

  router.get(
    '/gym/:gymId/workspace-context',
    requireAuth,
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }
      const timezone = gym.settings.timezone || DEFAULT_GYM_TIMEZONE;
      const todayIso = getGymLocalDateIso(new Date(), timezone);
      const entitlements = store.resolveGymEntitlementsForGym(gym.id);
      const pendingPlanChangeWelcome =
        req.sessionUser?.role === 'GYM_OWNER' && gym.ownerUserId === req.sessionUser.id
          ? store.getPendingPlanChangeWelcomeForGym(gym.id, req.sessionUser.id)
          : null;
      res.json({
        gymId: gym.id,
        gymCode: gym.gymCode ?? '',
        gymName: gym.name,
        gymAddress: gym.settings.address || '',
        gymCity: gym.settings.city || '',
        gymState: gym.settings.state || '',
        gymCountry: gym.settings.country || 'India',
        helpDeskPhone: gym.settings.helpDeskPhone || '',
        timezone,
        currency: gym.settings.currency,
        taxRatePercent: gym.settings.taxRatePercent,
        todayIso,
        entitlements,
        reportsPackConfig: store.getReportsPackConfig(),
        pendingPlanChangeWelcome,
        planChangeNotifications:
          req.sessionUser?.role === 'GYM_OWNER'
            ? store.listPlanChangeNotificationsForGym(gym.id)
            : [],
      });
    }
  );

  router.get(
    '/gym/:gymId/dashboard',
    requireAuth,
    requireGymAccess('dashboard.view'),
    (req, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }

      const todayIso = getGymLocalDateIso(new Date(), gym.settings.timezone);
      const { start: monthStart, end: monthEnd } = getMonthRange(todayIso);

      // Parse & validate date range filters
      const preset = parseDateRangePreset(req.query.range, '30d');
      const rangeResolution = resolveDashboardDateRange({
        preset,
        startDate:
          typeof req.query.startDate === 'string'
            ? req.query.startDate
            : undefined,
        endDate:
          typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        todayIso,
      });
      if (rangeResolution.ok === false) {
        res.status(400).json({ error: rangeResolution.error });
        return;
      }
      const activeRange = rangeResolution.range;

      const revenueGranularity =
        parseAnalyticsGranularity(req.query.revenueGranularity) ??
        parseAnalyticsGranularity(req.query.granularity) ??
        activeRange.defaultGranularity;
      const attendanceGranularity =
        parseAnalyticsGranularity(req.query.attendanceGranularity) ??
        parseAnalyticsGranularity(req.query.granularity) ??
        activeRange.defaultGranularity;
      const growthGranularity =
        parseAnalyticsGranularity(req.query.growthGranularity) ??
        activeRange.defaultGranularity;

      // Validate optional branch filter with strict tenant/branch isolation
      const gymBranches = gym.branches ?? [];
      const rawBranchId =
        typeof req.query.branchId === 'string'
          ? req.query.branchId.trim()
          : 'ALL';
      const activeBranchId =
        !rawBranchId || rawBranchId === 'ALL' ? 'ALL' : rawBranchId;
      if (
        activeBranchId !== 'ALL' &&
        !gymBranches.some((b) => b.id === activeBranchId)
      ) {
        res
          .status(400)
          .json({ error: 'Invalid or unauthorized branch selection.' });
        return;
      }

      const allGymMembersUnscoped = store.members.filter(
        (m) => m.gymId === gymId
      );
      const allGymMembers =
        activeBranchId === 'ALL'
          ? allGymMembersUnscoped
          : allGymMembersUnscoped.filter((m) => m.branchId === activeBranchId);

      const branchMemberIds = new Set(allGymMembers.map((m) => m.id));
      const gymMembers = allGymMembers.filter(
        (m) => m.accountStatus !== 'ARCHIVED'
      );

      const matchesBranch = (
        recordBranchId: string | null | undefined,
        memberId: string
      ): boolean => {
        if (activeBranchId === 'ALL') return true;
        if (recordBranchId) return recordBranchId === activeBranchId;
        return branchMemberIds.has(memberId);
      };

      const gymMemberships = store.memberships.filter(
        (m) => m.gymId === gymId && matchesBranch(m.branchId, m.memberId)
      );
      const gymPayments = store.payments.filter(
        (p) => p.gymId === gymId && matchesBranch(p.branchId, p.memberId)
      );
      const gymInvoices = store.invoices.filter(
        (i) => i.gymId === gymId && matchesBranch(i.branchId, i.memberId)
      );
      const gymAttendance = store.attendance.filter(
        (a) => a.gymId === gymId && matchesBranch(a.branchId, a.memberId)
      );

      let activeMembers = 0;
      let expiredMembers = 0;
      let frozenMembers = 0;
      let frozenPaymentRequiredCount = 0;
      let membersWithoutActiveMembership = 0;
      const expiringSoon: Array<{
        membershipId: string;
        memberId: string;
        memberName: string;
        memberCode: string;
        planId: string;
        planName: string;
        endDate: string;
        daysRemaining: number;
        outstandingMinor: number;
        planPriceMinor: number;
      }> = [];

      const planById = new Map(
        store.plans.filter((p) => p.gymId === gymId).map((p) => [p.id, p])
      );

      const currentMembershipByMember = new Map<
        string,
        ReturnType<typeof store.getMemberCurrentMembership>
      >();
      const paymentActivationByMember = new Map<
        string,
        'ACTIVATED' | 'PENDING_PAYMENT'
      >();

      for (const m of gymMembers) {
        const {
          currentMembership: current,
          paymentActivation,
          lifecycle,
        } = store.getMemberLifecycleContext(gymId, m, todayIso);
        currentMembershipByMember.set(m.id, current);
        paymentActivationByMember.set(m.id, paymentActivation.state);

        if (
          lifecycle.status === 'ACTIVE' ||
          lifecycle.status === 'TRIAL' ||
          lifecycle.status === 'EXPIRING_SOON'
        ) {
          activeMembers += 1;
          if (lifecycle.status === 'EXPIRING_SOON' && current) {
            const memberInvoices = gymInvoices.filter((i) => i.memberId === m.id);
            const memberPayments = gymPayments.filter((p) => p.memberId === m.id);
            const fin = computeMemberFinancialSummary({
              invoices: memberInvoices,
              payments: memberPayments,
            });
            const plan = planById.get(current.planId);
            expiringSoon.push({
              membershipId: current.id,
              memberId: m.id,
              memberName: m.name,
              memberCode: m.memberCode,
              planId: current.planId,
              planName: current.planName,
              endDate: current.endDate,
              daysRemaining: lifecycle.daysRemaining,
              outstandingMinor: fin.outstandingMinor,
              planPriceMinor: plan?.priceMinor ?? 0,
            });
          }
        } else {
          membersWithoutActiveMembership += 1;
          if (lifecycle.status === 'EXPIRED_GRACE') {
            expiredMembers += 1;
          } else if (
            lifecycle.status === 'FROZEN' ||
            lifecycle.status === 'FROZEN_PAYMENT_REQUIRED'
          ) {
            frozenMembers += 1;
            if (lifecycle.status === 'FROZEN_PAYMENT_REQUIRED') {
              frozenPaymentRequiredCount += 1;
            }
          }
        }
      }

      expiringSoon.sort(
        (a, b) =>
          a.daysRemaining - b.daysRemaining ||
          a.memberName.localeCompare(b.memberName)
      );

      const inactiveAccounts = gymMembers.filter(
        (m) => m.accountStatus === 'INACTIVE'
      ).length;
      const newMembersThisMonth = gymMembers.filter(
        (m) => m.dateOfJoining >= monthStart && m.dateOfJoining <= monthEnd
      ).length;

      const revenue = calculateGymRevenueMetrics({
        payments: gymPayments,
        invoices: gymInvoices,
        periodStartIso: monthStart,
        periodEndIso: monthEnd,
      });

      const attendanceAnalytics = calculateGymAttendanceAnalytics({
        records: gymAttendance,
        eligibleMemberCount: activeMembers,
        gymLocalTodayIso: todayIso,
      });

      const activeMemberIds = new Set(gymMembers.map((m) => m.id));
      const nonArchivedMemberships = gymMemberships.filter((ms) =>
        activeMemberIds.has(ms.memberId)
      );
      const expirations = classifyMembershipExpirations(
        nonArchivedMemberships,
        todayIso,
        true
      );

      const retention = calculateRetentionAndChurnMetrics({
        memberships: gymMemberships,
        periodStartIso: activeRange.startDate,
        periodEndIso: activeRange.endDate,
        renewalWindowDays: 30,
      });

      const inactivity = classifyMemberInactivity({
        members: gymMembers,
        records: gymAttendance,
        gymLocalTodayIso: todayIso,
        inactivityThresholdDays: 7,
      });

      const neverAttended = inactivity.filter(
        (i) => i.classification === 'NEVER_ATTENDED'
      );
      const inactive7Days = inactivity.filter(
        (i) => i.classification === 'INACTIVE'
      );

      const reportsEntitled = store.checkGymFeatureAccess(
        gymId,
        'advanced_reports'
      ).allowed;

      const start14d = addCalendarDays(todayIso, -13);
      const analytics = reportsEntitled
        ? {
            revenueTrend: buildRevenueTrendSeries({
              payments: gymPayments,
              startDate: activeRange.startDate,
              endDate: activeRange.endDate,
              granularity: revenueGranularity,
            }),
            attendanceTrend: buildAttendanceTrendSeries({
              records: gymAttendance,
              startDate: activeRange.startDate,
              endDate: activeRange.endDate,
              granularity: attendanceGranularity,
            }),
            attendanceTrend14d: buildAttendanceTrendSeries({
              records: gymAttendance,
              startDate: start14d,
              endDate: todayIso,
              granularity: 'daily',
            }),
            membershipGrowth: buildMembershipGrowthSeries({
              members: allGymMembers,
              memberships: gymMemberships,
              startDate: activeRange.startDate,
              endDate: activeRange.endDate,
              todayIso,
              granularity: growthGranularity,
            }),
            membershipDistribution: buildMembershipDistribution({
              members: gymMembers,
              getCurrentMembership: (memberId) =>
                currentMembershipByMember.get(memberId) ?? null,
              getPaymentActivationState: (memberId) =>
                paymentActivationByMember.get(memberId) ?? 'PENDING_PAYMENT',
              todayIso,
            }),
            paymentOverview: buildPaymentOverview({
              invoices: gymInvoices,
              payments: gymPayments,
              startDate: activeRange.startDate,
              endDate: activeRange.endDate,
              todayIso,
            }),
            attendancePerformance: buildAttendancePerformance({
              records: gymAttendance,
              members: gymMembers,
              getCurrentMembership: (memberId) =>
                currentMembershipByMember.get(memberId) ?? null,
              getPaymentActivationState: (memberId) =>
                paymentActivationByMember.get(memberId) ?? 'PENDING_PAYMENT',
              startDate: activeRange.startDate,
              endDate: activeRange.endDate,
              todayIso,
              inactivityThresholdDays: 7,
            }),
          }
        : null;

      const todayCheckInsList = gymAttendance
        .filter((a) => a.status === 'SUCCESS' && a.checkInDate === todayIso)
        .sort((a, b) => b.timestampMs - a.timestampMs)
        .slice(0, 25)
        .map((a) => ({
          id: a.id,
          memberId: a.memberId,
          memberName: a.memberName,
          memberCode: a.memberCode,
          checkInDate: a.checkInDate,
          checkInTime: a.checkInTime,
          method: a.method,
          status: a.status,
        }));

      const birthdayInfo = store.getGymTodayBirthdays(gymId, activeBranchId);

      res.json({
        gym,
        todayIso,
        branches: gymBranches,
        reportsEntitled,
        whatsappEntitled: birthdayInfo.whatsappEntitled,
        whatsappProviderConfigured: birthdayInfo.whatsappProviderConfigured,
        whatsappBalanceCredits: birthdayInfo.whatsappBalanceCredits,
        filters: {
          range: activeRange.preset,
          startDate: activeRange.startDate,
          endDate: activeRange.endDate,
          branchId: activeBranchId,
          revenueGranularity,
          attendanceGranularity,
          growthGranularity,
        },
        kpis: {
          totalMembers: gymMembers.length,
          activeMembers,
          inactiveAccounts,
          inactiveMembersCount: neverAttended.length + inactive7Days.length,
          membersWithoutActiveMembership,
          expiredMembers,
          frozenMembers,
          frozenPaymentRequiredCount,
          expiringSoonCount: expiringSoon.length,
          newMembersThisMonth,
          todayCheckIns: attendanceAnalytics.todayVisits,
          uniqueVisitorsToday: attendanceAnalytics.uniqueVisitorsToday,
          monthlyRevenueMinor: revenue.netCashCollectedMinor,
          outstandingDuesMinor: revenue.outstandingBalanceMinor,
        },
        analytics,
        expiringSoon,
        todayBirthdays: birthdayInfo.todayBirthdays,
        birthdayHistory: birthdayInfo.birthdayHistory,
        todayCheckInsList,
        revenue,
        attendanceAnalytics,
        retention,
        renewalsDue: {
          in7Days: expiringSoon.length,
          in15Days: expirations.expiringIn15Days.length,
          in30Days: expirations.expiringIn30Days.length,
          expired: expiredMembers + frozenPaymentRequiredCount,
          upcomingList: expirations.expiringIn30Days.map((ms) => {
            const member = gymMembers.find((m) => m.id === ms.memberId);
            return {
              membershipId: ms.id,
              memberId: ms.memberId,
              memberName: member?.name ?? 'Unknown',
              memberCode: member?.memberCode ?? '',
              planId: ms.planId,
              planName: ms.planName,
              endDate: ms.endDate,
              daysRemaining: calculateDaysRemaining(ms, todayIso),
            };
          }),
        },
        inactivitySummary: {
          neverAttended,
          inactive7Days,
        },
        notifications: store.notifications
          .filter((n) => n.gymId === gymId && n.recipientRole === 'OWNER')
          .slice(0, 10),
        recentAuditLogs: store.auditLogs
          .filter((l) => l.gymId === gymId)
          .slice(0, 10),
      });
    }
  );

  // Members: paginated, server-side search/filter/sort
  router.get(
    '/gym/:gymId/members',
    requireAuth,
    requireGymAccess('members.view'),
    (req, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }
      const todayIso = getGymLocalDateIso(new Date(), gym.settings.timezone);
      const q =
        typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const statusFilter =
        typeof req.query.status === 'string' ? req.query.status : 'ALL';
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 12));

      let rows = store.members
        .filter((m) => m.gymId === gymId)
        .map((member) => {
          const {
            currentMembership,
            paymentActivation,
            effectiveStatus,
            lifecycle: statusSummary,
          } = store.getMemberLifecycleContext(gymId, member, todayIso);
          const memberInvoices = store.invoices.filter(
            (i) => i.memberId === member.id && i.gymId === gymId
          );
          const memberPayments = store.payments.filter(
            (p) => p.memberId === member.id && p.gymId === gymId
          );
          const financialSummary = computeMemberFinancialSummary({
            invoices: memberInvoices,
            payments: memberPayments,
          });
          const openInvoices = memberInvoices
            .filter((i) => !i.voided && i.status !== 'VOID' && i.balanceDueMinor > 0)
            .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
            .map((i) => ({
              id: i.id,
              invoiceNumber: i.invoiceNumber,
              dueDate: i.dueDate,
              totalMinor: i.totalMinor,
              amountPaidMinor: i.amountPaidMinor,
              balanceDueMinor: i.balanceDueMinor,
              status: i.status,
            }));
          const visitCount = store.attendance.filter(
            (a) => a.memberId === member.id && a.gymId === gymId && a.status === 'SUCCESS'
          ).length;

          return {
            ...member,
            currentMembership,
            effectiveMembershipStatus: effectiveStatus,
            paymentActivationState: paymentActivation.state,
            paymentActivationReason: paymentActivation.reason,
            displayStatus: statusSummary.status,
            statusLabel: statusSummary.label,
            daysRemaining: statusSummary.daysRemaining,
            daysOverdue: statusSummary.daysOverdue,
            inGracePeriod: statusSummary.inGracePeriod,
            graceDaysRemaining: statusSummary.graceDaysRemaining,
            isAutoFrozen: statusSummary.isAutoFrozen,
            canCheckIn: statusSummary.canCheckIn,
            canManualFreeze: statusSummary.canManualFreeze,
            canManualUnfreeze: statusSummary.canManualUnfreeze,
            requiresPaymentToReactivate: statusSummary.requiresPaymentToReactivate,
            totalPaidMinor: financialSummary.totalPaidMinor,
            lastPaymentAmountMinor: financialSummary.lastPaymentAmountMinor,
            lastPaymentDateIso: financialSummary.lastPaymentDateIso,
            nextPaymentDueIso: financialSummary.nextPaymentDueIso,
            outstandingMinor: financialSummary.outstandingMinor,
            openInvoiceCount: financialSummary.openInvoiceCount,
            openInvoices,
            visitCount,
          };
        });

      if (statusFilter === 'DELETED' || statusFilter === 'ARCHIVED') {
        rows = rows.filter((r) => r.accountStatus === 'ARCHIVED');
      } else {
        rows = rows.filter((r) => r.accountStatus !== 'ARCHIVED');
        if (statusFilter === 'ACTIVE') {
          rows = rows.filter(
            (r) =>
              r.displayStatus === 'ACTIVE' ||
              r.displayStatus === 'TRIAL' ||
              r.displayStatus === 'EXPIRING_SOON'
          );
        } else if (statusFilter === 'TRIAL') {
          rows = rows.filter((r) => r.displayStatus === 'TRIAL');
        } else if (statusFilter === 'PENDING_PAYMENT') {
          rows = rows.filter((r) => r.displayStatus === 'PENDING_PAYMENT');
        } else if (statusFilter === 'EXPIRING_SOON') {
          rows = rows.filter((r) => r.displayStatus === 'EXPIRING_SOON');
        } else if (statusFilter === 'EXPIRED') {
          rows = rows.filter(
            (r) =>
              r.displayStatus === 'EXPIRED_GRACE' ||
              (r.currentMembership?.isTrial &&
                r.effectiveMembershipStatus === 'EXPIRED')
          );
        } else if (statusFilter === 'FROZEN') {
          rows = rows.filter(
            (r) =>
              r.displayStatus === 'FROZEN' ||
              (r.displayStatus === 'FROZEN_PAYMENT_REQUIRED' &&
                !(r.currentMembership?.isTrial &&
                  r.effectiveMembershipStatus === 'EXPIRED'))
          );
        } else if (statusFilter !== 'ALL') {
          rows = rows.filter((r) => r.displayStatus === statusFilter);
        }
      }

      if (q) {
        const qDigits = q.replace(/\D/g, '');
        rows = rows.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            r.memberCode.toLowerCase().includes(q) ||
            r.phone.toLowerCase().includes(q) ||
            (qDigits.length >= 3 && r.phone.replace(/\D/g, '').includes(qDigits)) ||
            r.email.toLowerCase().includes(q)
        );
      }

      const total = rows.length;
      const start = (page - 1) * limit;
      const items = rows.slice(start, start + limit);

      res.json({
        items,
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      });
    }
  );

  // Member Details: comprehensive membership, payment summary, payment history, and attendance history
  router.get(
    '/gym/:gymId/members/:memberId/details',
    requireAuth,
    requireGymAccess('members.view'),
    (req, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }
      const member = store.members.find(
        (m) => m.id === req.params.memberId && m.gymId === gymId
      );
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      const todayIso = getGymLocalDateIso(new Date(), gym.settings.timezone);
      const {
        currentMembership,
        effectiveStatus,
        lifecycle: statusSummary,
      } = store.getMemberLifecycleContext(gymId, member, todayIso);

      const memberInvoices = store.invoices.filter(
        (i) => i.memberId === member.id && i.gymId === gymId
      );
      const memberPayments = store.payments.filter(
        (p) => p.memberId === member.id && p.gymId === gymId
      );
      const financialSummary = computeMemberFinancialSummary({
        invoices: memberInvoices,
        payments: memberPayments,
      });

      const openInvoices = memberInvoices
        .filter((i) => !i.voided && i.status !== 'VOID' && i.balanceDueMinor > 0)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

      const paymentHistory = [...memberPayments]
        .sort((a, b) => {
          const d = b.paymentDate.localeCompare(a.paymentDate);
          return d !== 0 ? d : b.createdAt.localeCompare(a.createdAt);
        })
        .map((p) => {
          const inv = memberInvoices.find((i) => i.id === p.invoiceId);
          const ms =
            (p.membershipId
              ? store.memberships.find((m) => m.id === p.membershipId && m.gymId === gymId)
              : null) ??
            (inv?.membershipId
              ? store.memberships.find((m) => m.id === inv.membershipId && m.gymId === gymId)
              : null);
          return {
            id: p.id,
            receiptNumber: p.receiptNumber,
            invoiceNumber: inv?.invoiceNumber ?? '',
            amountMinor: p.amountMinor,
            paymentMethod: p.paymentMethod,
            paymentDate: p.paymentDate,
            createdAt: p.createdAt,
            transactionReference: p.transactionReference,
            notes: p.notes ?? '',
            rawStatus: p.status,
            displayStatus: derivePaymentDisplayStatus(p, inv),
            planName: ms?.planName ?? inv?.items[0]?.description ?? null,
            membershipStartDate: ms?.startDate ?? null,
            membershipEndDate: ms?.endDate ?? null,
          };
        });

      const memberAttendance = store.attendance
        .filter((a) => a.memberId === member.id && a.gymId === gymId && a.status === 'SUCCESS')
        .sort((a, b) => b.timestampMs - a.timestampMs);

      const byDateMap = new Map<string, typeof memberAttendance>();
      for (const rec of memberAttendance) {
        const list = byDateMap.get(rec.checkInDate) ?? [];
        list.push(rec);
        byDateMap.set(rec.checkInDate, list);
      }
      const recordsByDate = Array.from(byDateMap.entries())
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([dateIso, recs]) => ({
          dateIso,
          count: recs.length,
          records: recs,
        }));

      const allMemberInvoices = [...memberInvoices]
        .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate))
        .map((inv) => {
          const ms = inv.membershipId
            ? store.memberships.find(
                (m) => m.id === inv.membershipId && m.gymId === gymId
              )
            : null;
          const linked = memberPayments
            .filter((p) => p.invoiceId === inv.id)
            .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
          const paidPayments = linked.filter(
            (p) => p.status === 'SUCCESS' || p.status === 'PARTIALLY_REFUNDED'
          );
          const paidDate =
            inv.status === 'PAID' || inv.balanceDueMinor <= 0
              ? paidPayments[0]?.paymentDate ?? null
              : paidPayments[0]?.paymentDate ?? null;
          return {
            ...inv,
            planName: ms?.planName ?? inv.items[0]?.description ?? inv.saleCategory,
            paidDate,
            linkedPayments: linked.map((p) => ({
              id: p.id,
              receiptNumber: p.receiptNumber,
              paymentDate: p.paymentDate,
              paymentMethod: p.paymentMethod,
              amountMinor: p.amountMinor,
              transactionReference: p.transactionReference,
              status: p.status,
            })),
          };
        });

      const membershipHistory = store.memberships
        .filter((ms) => ms.memberId === member.id && ms.gymId === gymId)
        .sort(
          (a, b) =>
            b.startDate.localeCompare(a.startDate) ||
            b.createdDate.localeCompare(a.createdDate)
        )
        .map((ms) => {
          const rawMsEff = ms.suspended
            ? 'SUSPENDED'
            : getEffectiveMembershipStatus(ms, todayIso);
          const msPayActivation = store.evaluateMembershipPaymentActivationForGym(
            gymId,
            ms,
            todayIso
          );
          const msEff =
            !ms.isTrial &&
            (rawMsEff === 'ACTIVE' || rawMsEff === 'PENDING') &&
            msPayActivation.state === 'PENDING_PAYMENT'
              ? 'PENDING_PAYMENT'
              : rawMsEff;
          return {
            ...ms,
            effectiveStatus: msEff,
          };
        });

      const membershipIdSet = new Set(membershipHistory.map((ms) => ms.id));
      const invoiceIdSet = new Set(memberInvoices.map((inv) => inv.id));
      const paymentIdSet = new Set(memberPayments.map((p) => p.id));
      const memberCodeUpper = (member.memberCode || '').trim().toUpperCase();

      const activityLogs = store.auditLogs
        .filter((log) => {
          if (log.gymId !== gymId) return false;
          if (log.targetId === member.id) return true;
          if (membershipIdSet.has(log.targetId)) return true;
          if (invoiceIdSet.has(log.targetId)) return true;
          if (paymentIdSet.has(log.targetId)) return true;
          if (
            memberCodeUpper &&
            log.details.toUpperCase().includes(memberCodeUpper)
          ) {
            return true;
          }
          return false;
        })
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
        .slice(0, 100);

      const dailyTrend14d: Array<{ dateIso: string; count: number }> = [];
      for (let offset = -13; offset <= 0; offset += 1) {
        const dIso = addCalendarDays(todayIso, offset);
        dailyTrend14d.push({
          dateIso: dIso,
          count: byDateMap.get(dIso)?.length ?? 0,
        });
      }

      res.json({
        currency: gym.settings.currency,
        timezone: gym.settings.timezone,
        todayIso,
        gym: {
          id: gym.id,
          name: gym.name,
          address: gym.settings.address,
          phone: gym.settings.phone,
          email: gym.settings.email,
          currency: gym.settings.currency,
          taxRatePercent: gym.settings.taxRatePercent,
        },
        member,
        currentMembership,
        membershipHistory,
        effectiveMembershipStatus: effectiveStatus,
        statusSummary,
        financialSummary,
        openInvoices,
        invoices: allMemberInvoices,
        payments: paymentHistory,
        attendance: {
          totalVisits: memberAttendance.length,
          recentRecords: memberAttendance.slice(0, 12),
          allRecords: memberAttendance,
          recordsByDate,
          dailyTrend14d,
        },
        activityLogs,
      });
    }
  );

  router.post(
    '/gym/:gymId/members',
    requireAuth,
    requireGymAccess('members.create'),
    requireGymFeature('members'),
    (req: AuthenticatedRequest, res) => {
      const ent = store.resolveGymEntitlementsForGym(req.params.gymId);
      if (ent && !ent.canAddMember && req.sessionUser?.role !== 'SUPER_ADMIN') {
        res.status(403).json({
          error: `Active member limit reached (${ent.usage.activeMembers}/${ent.limits.maxActiveMembers}) for your ${ent.planName} plan. Upgrade your subscription to add more members.`,
          code: 'PLAN_LIMIT_REACHED',
          limitType: 'maxActiveMembers',
        });
        return;
      }
      const rawOnboardingMode =
        typeof req.body?.onboardingMode === 'string'
          ? req.body.onboardingMode.trim().toUpperCase()
          : 'PAID';
      const onboardingMode: 'TRIAL' | 'PAID' =
        rawOnboardingMode === 'TRIAL' ? 'TRIAL' : 'PAID';

      const parsedPaymentStatus = parseStrictPaymentStatus(
        req.body?.paymentStatus,
        'SUCCESS'
      );
      if (!parsedPaymentStatus.ok) {
        res.status(400).json({ error: parsedPaymentStatus.error });
        return;
      }

      const result = store.createMemberTx({
        actorUser: req.sessionUser!,
        // Always derive gymId from verified route param; ignore client-submitted gymId/memberCode
        gymId: req.params.gymId,
        name: String(req.body?.name ?? ''),
        phone: String(req.body?.phone ?? ''),
        email: String(req.body?.email ?? ''),
        password:
          typeof req.body?.password === 'string' ? req.body.password : undefined,
        gender: typeof req.body?.gender === 'string' ? req.body.gender : undefined,
        dateOfBirth:
          typeof req.body?.dateOfBirth === 'string'
            ? req.body.dateOfBirth
            : undefined,
        address:
          typeof req.body?.address === 'string' ? req.body.address : undefined,
        avatarUrl:
          typeof req.body?.avatarUrl === 'string'
            ? req.body.avatarUrl
            : undefined,
        emergencyContact:
          typeof req.body?.emergencyContact === 'string'
            ? req.body.emergencyContact
            : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        planId: typeof req.body?.planId === 'string' ? req.body.planId : undefined,
        onboardingMode,
        trialDays:
          req.body?.trialDays !== undefined && req.body?.trialDays !== ''
            ? Number(req.body.trialDays)
            : undefined,
        startDate:
          typeof req.body?.startDate === 'string' ? req.body.startDate : undefined,
        discountType: req.body?.discountType,
        discountValue: Number(req.body?.discountValue) || 0,
        discountReason:
          typeof req.body?.discountReason === 'string'
            ? req.body.discountReason
            : '',
        initialPaymentMinor:
          req.body?.initialPaymentMinor !== undefined
            ? Number(req.body.initialPaymentMinor)
            : 0,
        paymentMethod: req.body?.paymentMethod,
        paymentDate:
          typeof req.body?.paymentDate === 'string'
            ? req.body.paymentDate
            : undefined,
        paymentStatus: parsedPaymentStatus.value,
        transactionReference:
          typeof req.body?.transactionReference === 'string'
            ? req.body.transactionReference
            : undefined,
        paymentNotes:
          typeof req.body?.paymentNotes === 'string'
            ? req.body.paymentNotes
            : undefined,
        idempotencyKey: extractClientIdempotencyKey(req),
        whatsappOptIn:
          typeof req.body?.whatsappOptIn === 'boolean'
            ? req.body.whatsappOptIn
            : undefined,
        isComplimentary: req.body?.isComplimentary === true,
        complimentaryReason:
          typeof req.body?.complimentaryReason === 'string'
            ? req.body.complimentaryReason
            : undefined,
        payLaterAuthorized: req.body?.payLaterAuthorized === true,
        payLaterReason:
          typeof req.body?.payLaterReason === 'string'
            ? req.body.payLaterReason
            : undefined,
      });

      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.status(result.idempotentReplay ? 200 : 201).json(result);
    }
  );

  // Audit & reconcile existing member activation states strictly from verified payments, trial dates, and gym policy
  router.post(
    '/gym/:gymId/members/reconcile-activations',
    requireAuth,
    requireGymAccess('settings.edit'),
    (req: AuthenticatedRequest, res) => {
      if (
        req.sessionUser?.role !== 'GYM_OWNER' &&
        req.sessionUser?.role !== 'SUPER_ADMIN'
      ) {
        res.status(403).json({
          error: 'Only the Gym Owner or Super Admin can reconcile member activation records.',
        });
        return;
      }
      const dryRun = req.body?.dryRun === true;
      const report = store.auditAndReconcileMemberActivations({
        gymId: req.params.gymId,
        dryRun,
        actorUser: req.sessionUser!,
      });
      res.json(report);
    }
  );

  // Backfill missing Member IDs ONLY for members with blank memberCode (never alters existing IDs)
  router.post(
    '/gym/:gymId/members/backfill-ids',
    requireAuth,
    requireRoles('SUPER_ADMIN', 'GYM_OWNER'),
    requireGymAccess('members.edit'),
    (req: AuthenticatedRequest, res) => {
      const result = store.backfillMissingMemberCodes(req.params.gymId);
      if (result.updatedCount > 0) {
        store.addAuditLog({
          scope: 'GYM',
          gymId: req.params.gymId,
          actorUserId: req.sessionUser!.id,
          actorName: req.sessionUser!.name,
          actorRole: req.sessionUser!.role,
          action: 'MEMBER_IDS_BACKFILLED',
          targetType: 'GYM',
          targetId: req.params.gymId,
          details: `Backfilled ${result.updatedCount} missing Member ID(s) without altering existing IDs`,
        });
      }
      res.json(result);
    }
  );

  router.patch(
    '/gym/:gymId/members/:memberId',
    requireAuth,
    requireGymAccess('members.edit'),
    (req: AuthenticatedRequest, res) => {
      const member = store.members.find(
        (m) => m.id === req.params.memberId && m.gymId === req.params.gymId
      );
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }
      if (typeof req.body?.name === 'string' && req.body.name.trim()) {
        member.name = req.body.name.trim();
      }
      if (typeof req.body?.phone === 'string' && req.body.phone.trim()) {
        const normalized = normalizePhoneToE164(req.body.phone.trim());
        if (!normalized.valid) {
          res.status(400).json({ error: normalized.error ?? 'Invalid phone number.' });
          return;
        }
        const conflictUser = store.users.find(
          (u) =>
            u.id !== member.userId &&
            u.phone &&
            normalizePhoneToE164(u.phone).e164 === normalized.e164
        );
        if (conflictUser) {
          res.status(409).json({
            error: 'Another account is already registered with this phone number.',
          });
          return;
        }
        member.phone = formatPhoneDisplay(normalized.e164);
        if (member.userId) {
          const linkedUser = store.users.find((u) => u.id === member.userId);
          if (linkedUser) {
            const prevE164 = linkedUser.phone
              ? normalizePhoneToE164(linkedUser.phone).e164
              : '';
            linkedUser.phone = normalized.e164;
            if (prevE164 !== normalized.e164) {
              linkedUser.firebaseUid = null;
              linkedUser.firebaseLinkedAt = null;
            }
          }
        }
      }
      if (typeof req.body?.email === 'string') {
        member.email = req.body.email.trim().toLowerCase();
        if (member.userId && member.email) {
          const linkedUser = store.users.find((u) => u.id === member.userId);
          if (linkedUser) linkedUser.email = member.email;
        }
      }
      if (typeof req.body?.notes === 'string') {
        member.notes = req.body.notes.trim().slice(0, 500);
      }
      if (typeof req.body?.address === 'string') {
        member.address = req.body.address.trim().slice(0, 300);
      }
      if (typeof req.body?.gender === 'string') {
        member.gender = req.body.gender.trim().slice(0, 40) || 'Unspecified';
      }
      if (typeof req.body?.avatarUrl === 'string') {
        const trimmedAvatar = req.body.avatarUrl.trim();
        if (!trimmedAvatar) {
          // Keep existing avatar if cleared
        } else {
          const lower = trimmedAvatar.toLowerCase();
          if (
            !lower.startsWith('https://') &&
            !lower.startsWith('http://') &&
            !lower.startsWith('data:image/')
          ) {
            res.status(400).json({
              error: 'Member photo URL must use https://, http://, or a valid image upload.',
            });
            return;
          }
          member.avatarUrl = trimmedAvatar.slice(0, 2000);
        }
      }
      if (typeof req.body?.emergencyContact === 'string') {
        member.emergencyContact = req.body.emergencyContact.trim().slice(0, 120);
      }
      if (typeof req.body?.whatsappOptIn === 'boolean') {
        member.whatsappOptIn = req.body.whatsappOptIn;
      }
      if (req.body?.dateOfBirth !== undefined) {
        const gym = store.gyms.find((g) => g.id === req.params.gymId);
        const todayIso = getGymLocalDateIso(
          new Date(),
          gym?.settings.timezone || DEFAULT_GYM_TIMEZONE
        );
        const dobRes = validateDateOfBirth(
          typeof req.body.dateOfBirth === 'string' ? req.body.dateOfBirth : '',
          todayIso
        );
        if (!dobRes.valid) {
          res.status(400).json({ error: dobRes.error ?? 'Invalid date of birth.' });
          return;
        }
        member.dateOfBirth = dobRes.value;
      }

      store.addAuditLog({
        scope: 'GYM',
        gymId: req.params.gymId,
        actorUserId: req.sessionUser!.id,
        actorName: req.sessionUser!.name,
        actorRole: req.sessionUser!.role,
        action: 'MEMBER_UPDATED',
        targetType: 'MEMBER',
        targetId: member.id,
        details: `Updated profile for ${member.memberCode}`,
      });
      res.json({ member });
    }
  );

  router.post(
    '/gym/:gymId/members/:memberId/archive',
    requireAuth,
    requireGymAccess('members.archive'),
    (req: AuthenticatedRequest, res) => {
      const member = store.members.find(
        (m) => m.id === req.params.memberId && m.gymId === req.params.gymId
      );
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }
      const restore = Boolean(req.body?.restore);
      member.accountStatus = restore ? 'ACTIVE' : 'ARCHIVED';
      if (member.userId) {
        const linkedUser = store.users.find((u) => u.id === member.userId);
        if (linkedUser) {
          linkedUser.active = restore;
        }
      }
      store.addAuditLog({
        scope: 'GYM',
        gymId: req.params.gymId,
        actorUserId: req.sessionUser!.id,
        actorName: req.sessionUser!.name,
        actorRole: req.sessionUser!.role,
        action: restore ? 'MEMBER_RESTORED' : 'MEMBER_ARCHIVED',
        targetType: 'MEMBER',
        targetId: member.id,
        details: `${restore ? 'Restored' : 'Archived'} ${member.memberCode} (financial & attendance history preserved)`,
      });
      res.json({ member });
    }
  );

  router.delete(
    '/gym/:gymId/members/:memberId',
    requireAuth,
    requireGymAccess('members.archive'),
    (req: AuthenticatedRequest, res) => {
      const member = store.members.find(
        (m) => m.id === req.params.memberId && m.gymId === req.params.gymId
      );
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }
      member.accountStatus = 'ARCHIVED';
      if (member.userId) {
        const linkedUser = store.users.find((u) => u.id === member.userId);
        if (linkedUser) {
          linkedUser.active = false;
        }
      }
      store.addAuditLog({
        scope: 'GYM',
        gymId: req.params.gymId,
        actorUserId: req.sessionUser!.id,
        actorName: req.sessionUser!.name,
        actorRole: req.sessionUser!.role,
        action: 'MEMBER_ARCHIVED',
        targetType: 'MEMBER',
        targetId: member.id,
        details: `Deleted/archived ${member.memberCode} (financial & attendance history preserved)`,
      });
      res.json({ member, deleted: true });
    }
  );

  router.get(
    '/gym/:gymId/members/export.csv',
    requireAuth,
    requireGymAccess('members.export'),
    (req, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      const todayIso = getGymLocalDateIso(new Date(), gym?.settings.timezone);
      const gymMembers = store.members.filter((m) => m.gymId === gymId);

      const header = [
        'Member ID',
        'Name',
        'Phone',
        'Email',
        'Joined',
        'Account Status',
        'Current Plan',
        'Effective Status',
        'Expiry Date',
      ].join(',');

      const lines = gymMembers.map((m) => {
        const { currentMembership: ms, lifecycle } =
          store.getMemberLifecycleContext(gymId, m, todayIso);
        return [
          m.memberCode,
          m.name,
          m.phone,
          m.email,
          m.dateOfJoining,
          m.accountStatus,
          ms?.planName ?? '',
          lifecycle.label,
          ms?.endDate ?? '',
        ]
          .map(escapeCsvCell)
          .join(',');
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="gymflow-members-${gymId}.csv"`
      );
      res.send([header, ...lines].join('\n'));
    }
  );

  // Plans
  router.get(
    '/gym/:gymId/plans',
    requireAuth,
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const user = req.sessionUser!;
      if (
        user.role === 'GYM_STAFF' &&
        !user.permissions.includes('membership.view') &&
        !user.permissions.includes('members.create')
      ) {
        res.status(403).json({
          error: 'Missing required staff permission: membership.view or members.create',
        });
        return;
      }
      const plans = store.plans.filter((p) => p.gymId === req.params.gymId);
      res.json({ plans });
    }
  );

  router.post(
    '/gym/:gymId/plans',
    requireAuth,
    requireGymAccess('membership.create'),
    (req: AuthenticatedRequest, res) => {
      const gymId = req.params.gymId;
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const durationType = req.body?.durationType;
      const durationValue = Math.max(1, Math.floor(Number(req.body?.durationValue) || 1));
      const priceMinor = Math.max(0, Math.round(Number(req.body?.priceMinor) || 0));

      if (!name || priceMinor <= 0) {
        res.status(400).json({ error: 'Plan name and positive price are required.' });
        return;
      }
      const validTypes = [
        'MONTHLY',
        'QUARTERLY',
        'HALF_YEARLY',
        'YEARLY',
        'CUSTOM_DAYS',
        'TRIAL',
      ];
      if (!validTypes.includes(durationType)) {
        res.status(400).json({ error: 'Invalid plan duration type.' });
        return;
      }

      const todayIso = getGymLocalDateIso(new Date(), DEFAULT_GYM_TIMEZONE);
      const plan = {
        id: `plan-${gymId}-${Date.now()}`,
        gymId,
        name,
        description:
          typeof req.body?.description === 'string'
            ? req.body.description.trim()
            : '',
        durationType,
        durationValue,
        priceMinor,
        discountAllowed: Boolean(req.body?.discountAllowed ?? true),
        maxDiscountPercent: Math.min(
          100,
          Math.max(0, Number(req.body?.maxDiscountPercent) || 15)
        ),
        taxable: Boolean(req.body?.taxable ?? true),
        freezeAllowed: Boolean(req.body?.freezeAllowed ?? false),
        freezeLimitCount: Math.max(0, Math.floor(Number(req.body?.freezeLimitCount) || 0)),
        maxFreezeDays: Math.max(0, Math.floor(Number(req.body?.maxFreezeDays) || 0)),
        features: Array.isArray(req.body?.features)
          ? normalizePlanFeatures(req.body.features)
          : [],
        status: 'ACTIVE' as const,
        createdAt: todayIso,
        updatedAt: todayIso,
      };
      store.plans.unshift(plan);
      store.addAuditLog({
        scope: 'GYM',
        gymId,
        actorUserId: req.sessionUser!.id,
        actorName: req.sessionUser!.name,
        actorRole: req.sessionUser!.role,
        action: 'PLAN_CREATED',
        targetType: 'PLAN',
        targetId: plan.id,
        details: `Created plan ${plan.name} (${plan.durationType}) with ${plan.features.length} access features`,
      });
      res.status(201).json({ plan });
    }
  );

  router.patch(
    '/gym/:gymId/plans/:planId',
    requireAuth,
    requireGymAccess('membership.edit'),
    (req: AuthenticatedRequest, res) => {
      const gymId = req.params.gymId;
      const plan = store.plans.find(
        (p) => p.id === req.params.planId && p.gymId === gymId
      );
      if (!plan) {
        res.status(404).json({ error: 'Membership plan not found.' });
        return;
      }

      if (typeof req.body?.name === 'string') {
        const trimmed = req.body.name.trim();
        if (!trimmed) {
          res.status(400).json({ error: 'Plan name cannot be empty.' });
          return;
        }
        plan.name = trimmed;
      }
      if (typeof req.body?.description === 'string') {
        plan.description = req.body.description.trim();
      }
      if (req.body?.priceMinor !== undefined) {
        const nextPrice = Math.round(Number(req.body.priceMinor));
        if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
          res.status(400).json({ error: 'Plan price must be positive.' });
          return;
        }
        plan.priceMinor = nextPrice;
      }
      if (typeof req.body?.freezeAllowed === 'boolean') {
        plan.freezeAllowed = req.body.freezeAllowed;
        if (!plan.freezeAllowed) {
          plan.freezeLimitCount = 0;
          plan.maxFreezeDays = 0;
        }
      }
      if (req.body?.maxFreezeDays !== undefined && plan.freezeAllowed) {
        plan.maxFreezeDays = Math.max(
          0,
          Math.floor(Number(req.body.maxFreezeDays) || 0)
        );
      }
      if (req.body?.freezeLimitCount !== undefined && plan.freezeAllowed) {
        plan.freezeLimitCount = Math.max(
          0,
          Math.floor(Number(req.body.freezeLimitCount) || 0)
        );
      }
      if (typeof req.body?.taxable === 'boolean') {
        plan.taxable = req.body.taxable;
      }
      if (req.body?.maxDiscountPercent !== undefined) {
        plan.maxDiscountPercent = Math.min(
          100,
          Math.max(0, Number(req.body.maxDiscountPercent) || 0)
        );
      }
      if (Array.isArray(req.body?.features)) {
        plan.features = normalizePlanFeatures(req.body.features);
      }
      if (req.body?.status === 'ACTIVE' || req.body?.status === 'INACTIVE') {
        plan.status = req.body.status;
      }

      const gym = store.gyms.find((g) => g.id === gymId);
      plan.updatedAt = getGymLocalDateIso(
        new Date(),
        gym?.settings.timezone ?? DEFAULT_GYM_TIMEZONE
      );

      // Strictly updates plan template only — never mutates historical memberships, invoices, or payments
      store.addAuditLog({
        scope: 'GYM',
        gymId,
        actorUserId: req.sessionUser!.id,
        actorName: req.sessionUser!.name,
        actorRole: req.sessionUser!.role,
        action: 'PLAN_UPDATED',
        targetType: 'PLAN',
        targetId: plan.id,
        details: `Updated plan ${plan.name} (${plan.features.length} included access features)`,
      });
      res.json({ plan });
    }
  );

  // Membership lifecycle: Renew, Freeze, Unfreeze, Cancel
  router.post(
    '/gym/:gymId/memberships/renew',
    requireAuth,
    requireGymAccess('membership.renew'),
    (req: AuthenticatedRequest, res) => {
      const rawCustomTotal = req.body?.customTotalFeeMinor;
      const customTotalFeeMinor =
        rawCustomTotal !== undefined &&
        rawCustomTotal !== null &&
        String(rawCustomTotal).trim() !== ''
          ? Math.round(Number(rawCustomTotal))
          : undefined;
      const rawDurationVal = req.body?.billingDurationValue;
      const billingDurationValue =
        rawDurationVal !== undefined &&
        rawDurationVal !== null &&
        String(rawDurationVal).trim() !== ''
          ? Math.round(Number(rawDurationVal))
          : undefined;

      const parsedRenewalPaymentStatus = parseStrictPaymentStatus(
        req.body?.paymentStatus,
        'SUCCESS'
      );
      if (!parsedRenewalPaymentStatus.ok) {
        res.status(400).json({ error: parsedRenewalPaymentStatus.error });
        return;
      }

      const result = store.renewMembershipTx({
        actorUser: req.sessionUser!,
        gymId: req.params.gymId,
        memberId: String(req.body?.memberId ?? ''),
        planId: String(req.body?.planId ?? ''),
        billingDurationType:
          typeof req.body?.billingDurationType === 'string' &&
          req.body.billingDurationType.trim()
            ? (req.body.billingDurationType.trim() as
                | 'MONTHLY'
                | 'QUARTERLY'
                | 'HALF_YEARLY'
                | 'YEARLY'
                | 'CUSTOM_DAYS')
            : undefined,
        billingDurationValue,
        customTotalFeeMinor,
        immediateRenewal: Boolean(req.body?.immediateRenewal),
        explicitStartDate:
          typeof req.body?.explicitStartDate === 'string' &&
          req.body.explicitStartDate
            ? req.body.explicitStartDate
            : undefined,
        frozenPolicy: req.body?.frozenPolicy,
        discountType: req.body?.discountType,
        discountValue: Number(req.body?.discountValue) || 0,
        discountReason: String(req.body?.discountReason ?? ''),
        initialPaymentMinor: Number(req.body?.initialPaymentMinor) || 0,
        paymentMethod: req.body?.paymentMethod,
        paymentDate:
          typeof req.body?.paymentDate === 'string'
            ? req.body.paymentDate
            : undefined,
        paymentStatus: parsedRenewalPaymentStatus.value,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        transactionReference:
          typeof req.body?.transactionReference === 'string'
            ? req.body.transactionReference
            : undefined,
        idempotencyKey: extractClientIdempotencyKey(req),
        isComplimentary: req.body?.isComplimentary === true,
        complimentaryReason:
          typeof req.body?.complimentaryReason === 'string'
            ? req.body.complimentaryReason
            : undefined,
        payLaterAuthorized: req.body?.payLaterAuthorized === true,
        payLaterReason:
          typeof req.body?.payLaterReason === 'string'
            ? req.body.payLaterReason
            : undefined,
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.status(201).json(result);
    }
  );

  router.post(
    '/gym/:gymId/memberships/:membershipId/freeze',
    requireAuth,
    requireGymAccess('membership.freeze'),
    (req: AuthenticatedRequest, res) => {
      const result = store.freezeMembershipTx({
        actorUser: req.sessionUser!,
        gymId: req.params.gymId,
        membershipId: req.params.membershipId,
        freezeStartDate: String(req.body?.freezeStartDate ?? ''),
        freezeEndDate: String(req.body?.freezeEndDate ?? ''),
        reason: String(req.body?.reason ?? ''),
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/gym/:gymId/memberships/:membershipId/unfreeze',
    requireAuth,
    requireGymAccess('membership.freeze'),
    (req: AuthenticatedRequest, res) => {
      const result = store.unfreezeMembershipTx({
        actorUser: req.sessionUser!,
        gymId: req.params.gymId,
        membershipId: req.params.membershipId,
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  // Invoices & Payments
  router.get(
    '/gym/:gymId/financials',
    requireAuth,
    requireGymAccess('payments.view'),
    (req, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      const timezone = gym?.settings.timezone ?? DEFAULT_GYM_TIMEZONE;
      const todayIso = getGymLocalDateIso(new Date(), timezone);
      const { start: monthStart, end: monthEnd } = getMonthRange(todayIso);

      const rawInvoices = store.invoices.filter((i) => i.gymId === gymId);
      const rawPayments = store.payments.filter((p) => p.gymId === gymId);
      const gymMembers = store.members.filter((m) => m.gymId === gymId);
      const memberById = new Map(gymMembers.map((m) => [m.id, m]));
      const invoiceById = new Map(rawInvoices.map((i) => [i.id, i]));
      const membershipById = new Map(
        store.memberships
          .filter((ms) => ms.gymId === gymId)
          .map((ms) => [ms.id, ms])
      );

      // Compute running balance before/after each payment per invoice in chronological order
      const paymentsByInvoice = new Map<string, typeof rawPayments>();
      for (const p of rawPayments) {
        const list = paymentsByInvoice.get(p.invoiceId) ?? [];
        list.push(p);
        paymentsByInvoice.set(p.invoiceId, list);
      }
      const balanceSnapshots = new Map<
        string,
        { previousBalanceMinor: number; remainingBalanceMinor: number }
      >();
      for (const [invId, invPays] of paymentsByInvoice.entries()) {
        const inv = invoiceById.get(invId);
        let runningBalance = inv?.totalMinor ?? 0;
        const chronological = [...invPays].sort((a, b) => {
          const d = a.paymentDate.localeCompare(b.paymentDate);
          return d !== 0 ? d : a.createdAt.localeCompare(b.createdAt);
        });
        for (const p of chronological) {
          const prevBal = runningBalance;
          if (p.status === 'SUCCESS' || p.status === 'PARTIALLY_REFUNDED') {
            runningBalance = Math.max(0, runningBalance - p.amountMinor);
          }
          balanceSnapshots.set(p.id, {
            previousBalanceMinor: prevBal,
            remainingBalanceMinor: runningBalance,
          });
        }
      }

      const gymInvoices = rawInvoices.map((inv) => {
        const member = memberById.get(inv.memberId);
        const ms = inv.membershipId ? membershipById.get(inv.membershipId) : null;
        const linked = (paymentsByInvoice.get(inv.id) ?? []).sort((a, b) =>
          b.paymentDate.localeCompare(a.paymentDate)
        );
        const paidPayment = linked.find(
          (p) => p.status === 'SUCCESS' || p.status === 'PARTIALLY_REFUNDED'
        );
        return {
          ...inv,
          memberName: member?.name ?? 'Unknown',
          memberCode: member?.memberCode ?? '',
          memberPhone: member?.phone ?? '',
          memberEmail: member?.email ?? '',
          planName: ms?.planName ?? inv.items[0]?.description ?? null,
          paidDate: paidPayment?.paymentDate ?? null,
          linkedPayments: linked.map((p) => ({
            id: p.id,
            receiptNumber: p.receiptNumber,
            paymentDate: p.paymentDate,
            paymentMethod: p.paymentMethod,
            amountMinor: p.amountMinor,
            transactionReference: p.transactionReference,
            status: p.status,
          })),
        };
      });

      const gymPayments = rawPayments.map((pay) => {
        const member = memberById.get(pay.memberId);
        const inv = invoiceById.get(pay.invoiceId);
        const ms =
          (pay.membershipId ? membershipById.get(pay.membershipId) : null) ??
          (inv?.membershipId ? membershipById.get(inv.membershipId) : null);
        const snap = balanceSnapshots.get(pay.id);
        return {
          ...pay,
          memberName: member?.name ?? 'Unknown',
          memberCode: member?.memberCode ?? '',
          memberPhone: member?.phone ?? '',
          invoiceNumber: inv?.invoiceNumber ?? '',
          invoiceTotalMinor: inv?.totalMinor ?? pay.amountMinor,
          notes: pay.notes ?? '',
          displayStatus: derivePaymentDisplayStatus(pay, inv),
          planName: ms?.planName ?? inv?.items[0]?.description ?? null,
          membershipStartDate: ms?.startDate ?? null,
          membershipEndDate: ms?.endDate ?? null,
          previousBalanceMinor:
            snap?.previousBalanceMinor ?? inv?.totalMinor ?? pay.amountMinor,
          remainingBalanceMinor:
            snap?.remainingBalanceMinor ?? inv?.balanceDueMinor ?? 0,
        };
      });

      const summary = computeOwnerPaymentSummary({
        payments: rawPayments,
        invoices: rawInvoices,
        todayIso,
      });

      const monthlyRevenue = calculateGymRevenueMetrics({
        payments: rawPayments,
        invoices: rawInvoices,
        periodStartIso: monthStart,
        periodEndIso: monthEnd,
      });
      const allTimeRevenue = calculateGymRevenueMetrics({
        payments: rawPayments,
        invoices: rawInvoices,
      });

      // Members eligible for recording a payment (shows current plan + open invoices)
      const recordableMembers = gymMembers
        .filter((m) => m.accountStatus !== 'ARCHIVED')
        .map((m) => {
          const currentMs = store.getMemberCurrentMembership(m.id, todayIso);
          const openInvoices = rawInvoices
            .filter(
              (i) =>
                i.memberId === m.id &&
                !i.voided &&
                i.status !== 'VOID' &&
                i.balanceDueMinor > 0
            )
            .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
            .map((i) => ({
              id: i.id,
              invoiceNumber: i.invoiceNumber,
              dueDate: i.dueDate,
              totalMinor: i.totalMinor,
              amountPaidMinor: i.amountPaidMinor,
              balanceDueMinor: i.balanceDueMinor,
              status: i.status,
            }));
          const outstandingMinor = openInvoices.reduce(
            (sum, i) => sum + i.balanceDueMinor,
            0
          );
          return {
            id: m.id,
            name: m.name,
            memberCode: m.memberCode,
            phone: m.phone,
            currentPlanName: currentMs?.planName ?? null,
            outstandingMinor,
            openInvoices,
          };
        })
        .sort((a, b) => b.outstandingMinor - a.outstandingMinor || a.name.localeCompare(b.name));

      res.json({
        currency: gym?.settings.currency ?? 'INR',
        timezone,
        todayIso,
        gym: gym
          ? {
              id: gym.id,
              name: gym.name,
              address: gym.settings.address,
              phone: gym.settings.phone,
              email: gym.settings.email,
              currency: gym.settings.currency,
              taxRatePercent: gym.settings.taxRatePercent,
            }
          : null,
        summary,
        monthlyRevenue,
        allTimeRevenue,
        invoices: gymInvoices,
        payments: gymPayments,
        recordableMembers,
      });
    }
  );

  // Scoped payment-recording lookup for staff who have payments.create without full financial analytics
  router.get(
    '/gym/:gymId/payments/recordable',
    requireAuth,
    requireGymAccess('payments.create'),
    (req, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }
      const timezone = gym.settings.timezone || DEFAULT_GYM_TIMEZONE;
      const todayIso = getGymLocalDateIso(new Date(), timezone);
      const gymMembers = store.members.filter(
        (m) => m.gymId === gymId && m.accountStatus !== 'ARCHIVED'
      );
      const rawInvoices = store.invoices.filter((i) => i.gymId === gymId);

      const recordableMembers = gymMembers
        .map((m) => {
          const currentMs = store.getMemberCurrentMembership(m.id, todayIso);
          const openInvoices = rawInvoices
            .filter(
              (i) =>
                i.memberId === m.id &&
                !i.voided &&
                i.status !== 'VOID' &&
                i.balanceDueMinor > 0
            )
            .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
            .map((i) => ({
              id: i.id,
              invoiceNumber: i.invoiceNumber,
              dueDate: i.dueDate,
              totalMinor: i.totalMinor,
              amountPaidMinor: i.amountPaidMinor,
              balanceDueMinor: i.balanceDueMinor,
              status: i.status,
            }));
          const outstandingMinor = openInvoices.reduce(
            (sum, i) => sum + i.balanceDueMinor,
            0
          );
          return {
            id: m.id,
            name: m.name,
            memberCode: m.memberCode,
            phone: m.phone,
            currentPlanName: currentMs?.planName ?? null,
            outstandingMinor,
            openInvoices,
          };
        })
        .sort(
          (a, b) =>
            b.outstandingMinor - a.outstandingMinor ||
            a.name.localeCompare(b.name)
        );

      res.json({
        currency: gym.settings.currency ?? 'INR',
        timezone,
        todayIso,
        recordableMembers,
      });
    }
  );

  router.post(
    '/gym/:gymId/payments',
    requireAuth,
    requireGymAccess('payments.create'),
    (req: AuthenticatedRequest, res) => {
      const parsedStatus = parseStrictPaymentStatus(
        req.body?.status ?? req.body?.paymentStatus,
        'SUCCESS'
      );
      if (!parsedStatus.ok) {
        res.status(400).json({ error: parsedStatus.error });
        return;
      }
      const result = store.recordPaymentTx({
        actorUser: req.sessionUser!,
        gymId: req.params.gymId,
        invoiceId:
          typeof req.body?.invoiceId === 'string' && req.body.invoiceId.trim()
            ? req.body.invoiceId.trim()
            : undefined,
        memberId:
          typeof req.body?.memberId === 'string' && req.body.memberId.trim()
            ? req.body.memberId.trim()
            : undefined,
        amountMinor: Math.round(Number(req.body?.amountMinor) || 0),
        paymentMethod: req.body?.paymentMethod || 'UPI',
        paymentDate:
          typeof req.body?.paymentDate === 'string'
            ? req.body.paymentDate
            : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        transactionReference: String(req.body?.transactionReference ?? ''),
        idempotencyKey: extractClientIdempotencyKey(req),
        status: parsedStatus.value,
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.status(201).json(result);
    }
  );

  router.post(
    '/gym/:gymId/payments/:paymentId/refund',
    requireAuth,
    requireGymAccess('payments.refund'),
    (req: AuthenticatedRequest, res) => {
      const refundIdemKey = extractClientIdempotencyKey(req);
      const result = store.refundPaymentTx({
        actorUser: req.sessionUser!,
        gymId: req.params.gymId,
        paymentId: req.params.paymentId,
        refundAmountMinor: Math.round(Number(req.body?.refundAmountMinor) || 0),
        reason: String(req.body?.reason ?? ''),
        idempotencyKey: refundIdemKey,
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  // Attendance & Kiosk
  router.get(
    '/gym/:gymId/attendance',
    requireAuth,
    requireGymAccess('attendance.view'),
    (req, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }
      const timezone = gym.settings.timezone || DEFAULT_GYM_TIMEZONE;
      const todayIso = getGymLocalDateIso(new Date(), timezone);
      const rawDate =
        typeof req.query.date === 'string' ? req.query.date.trim() : '';
      if (rawDate && !isValidIsoDate(rawDate)) {
        res.status(400).json({ error: 'Invalid date parameter. Use YYYY-MM-DD.' });
        return;
      }
      const selectedDateIso = rawDate || todayIso;

      const gymAttendance = store.attendance.filter((a) => a.gymId === gymId);
      const allGymMembers = store.members.filter((m) => m.gymId === gymId);
      const memberPhoneById = new Map(allGymMembers.map((m) => [m.id, m.phone]));
      const activeGymMembers = allGymMembers.filter(
        (m) => m.accountStatus !== 'ARCHIVED'
      );
      const activeCount = activeGymMembers.filter((m) => {
        const ms = store.getMemberCurrentMembership(m.id, todayIso);
        return ms && getEffectiveMembershipStatus(ms, todayIso) === 'ACTIVE';
      }).length;

      const analytics = calculateGymAttendanceAnalytics({
        records: gymAttendance,
        eligibleMemberCount: activeCount,
        gymLocalTodayIso: todayIso,
      });
      const inactivity = classifyMemberInactivity({
        members: activeGymMembers,
        records: gymAttendance,
        gymLocalTodayIso: todayIso,
        inactivityThresholdDays: Number(req.query.inactivityDays) || 7,
      });

      const dayResult = computeAttendanceForDate({
        records: gymAttendance,
        selectedDateIso,
        todayIso,
      });

      const enrichedDayRecords = dayResult.records.map((rec) => ({
        ...rec,
        memberPhone: memberPhoneById.get(rec.memberId) ?? '',
      }));

      res.json({
        gymName: gym.name,
        timezone,
        todayIso,
        selectedDateIso: dayResult.selectedDateIso,
        isToday: dayResult.isToday,
        isFutureDate: dayResult.isFutureDate,
        selectedDateVisits: dayResult.selectedDateVisits,
        selectedDateUniqueMembers: dayResult.selectedDateUniqueMembers,
        analytics,
        inactivity,
        records: enrichedDayRecords,
      });
    }
  );

  // Attendance CSV Export (single date or date range) — restricted to reports.export (blocks check-in-only staff)
  router.get(
    '/gym/:gymId/attendance/export.csv',
    requireAuth,
    requireGymAccess('reports.export'),
    (req, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }
      const timezone = gym.settings.timezone || DEFAULT_GYM_TIMEZONE;
      const todayIso = getGymLocalDateIso(new Date(), timezone);

      const singleDate =
        typeof req.query.date === 'string' ? req.query.date.trim() : '';
      const startDateRaw =
        typeof req.query.startDate === 'string' ? req.query.startDate.trim() : '';
      const endDateRaw =
        typeof req.query.endDate === 'string' ? req.query.endDate.trim() : '';

      let startDate = todayIso;
      let endDate = todayIso;

      if (startDateRaw || endDateRaw) {
        if (!isValidIsoDate(startDateRaw) || !isValidIsoDate(endDateRaw)) {
          res.status(400).json({
            error: 'Both startDate and endDate must be valid YYYY-MM-DD dates.',
          });
          return;
        }
        if (startDateRaw > endDateRaw) {
          res.status(400).json({
            error: 'Start date cannot be after end date.',
          });
          return;
        }
        startDate = startDateRaw;
        endDate = endDateRaw;
      } else if (singleDate) {
        if (!isValidIsoDate(singleDate)) {
          res.status(400).json({ error: 'Invalid date parameter. Use YYYY-MM-DD.' });
          return;
        }
        startDate = singleDate;
        endDate = singleDate;
      }

      const memberPhoneById = new Map(
        store.members.filter((m) => m.gymId === gymId).map((m) => [m.id, m.phone])
      );

      const q =
        typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const qDigits = q.replace(/\D/g, '');
      const methodFilter =
        typeof req.query.method === 'string' ? req.query.method.trim().toUpperCase() : 'ALL';

      // Never fabricate future records — strictly filter persisted records <= todayIso
      const matching = store.attendance
        .filter((a) => {
          if (
            a.gymId !== gymId ||
            a.checkInDate < startDate ||
            a.checkInDate > endDate ||
            a.checkInDate > todayIso
          ) {
            return false;
          }
          if (methodFilter === 'QR_KIOSK' && a.method !== 'QR_KIOSK') {
            return false;
          }
          if (
            methodFilter === 'MANUAL' &&
            a.method !== 'MANUAL_STAFF' &&
            a.method !== 'MANUAL_OVERRIDE'
          ) {
            return false;
          }
          if (q) {
            const phone = memberPhoneById.get(a.memberId) ?? '';
            const phoneDigits = phone.replace(/\D/g, '');
            const hit =
              a.memberName.toLowerCase().includes(q) ||
              a.memberCode.toLowerCase().includes(q) ||
              phone.toLowerCase().includes(q) ||
              (qDigits.length >= 3 && phoneDigits.includes(qDigits));
            if (!hit) return false;
          }
          return true;
        })
        .sort((a, b) => {
          const d = b.checkInDate.localeCompare(a.checkInDate);
          return d !== 0 ? d : b.timestampMs - a.timestampMs;
        });

      const header = [
        'Gym Name',
        'Attendance Date',
        'Member Name',
        'Member ID',
        'Phone Number',
        'Check-In Time',
        'Check-In Method',
        'Attendance Status',
        'Notes',
        'Recorded By',
      ].join(',');

      const lines = matching.map((rec) => {
        const methodLabel =
          rec.method === 'QR_KIOSK'
            ? 'Kiosk QR'
            : rec.method === 'MANUAL_OVERRIDE'
              ? 'Manual Override'
              : rec.recordedByRole === 'GYM_STAFF'
                ? 'Staff'
                : 'Front Desk';
        const recordedByLabel =
          rec.method === 'QR_KIOSK'
            ? 'Member QR Scan'
            : rec.recordedByName
              ? rec.recordedByName
              : 'Front Desk';
        const statusLabel = rec.status === 'SUCCESS' ? 'Checked In' : rec.status;
        return [
          gym.name,
          rec.checkInDate,
          rec.memberName,
          rec.memberCode,
          memberPhoneById.get(rec.memberId) ?? '',
          rec.checkInTime,
          methodLabel,
          statusLabel,
          rec.note ?? '',
          recordedByLabel,
        ]
          .map(escapeCsvCell)
          .join(',');
      });

      const safeSlug = gym.slug.replace(/[^a-zA-Z0-9_-]/g, '') || gymId;
      const dateTag = startDate === endDate ? startDate : `${startDate}_to_${endDate}`;

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="attendance-${safeSlug}-${dateTag}.csv"`
      );
      // UTF-8 BOM ensures Excel opens UTF-8 characters cleanly
      res.send(`\uFEFF${[header, ...lines].join('\n')}`);
    }
  );

  router.post(
    '/gym/:gymId/attendance/manual',
    requireAuth,
    requireGymAccess('attendance.manualCheckIn'),
    (req: AuthenticatedRequest, res) => {
      const result = store.manualCheckInTx({
        actorUser: req.sessionUser!,
        gymId: req.params.gymId,
        memberId: String(req.body?.memberId ?? ''),
        reason: typeof req.body?.reason === 'string' ? req.body.reason : '',
        overrideInactive: Boolean(req.body?.overrideInactive),
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.status(201).json({ record: result.record });
    }
  );

  router.get(
    '/gym/:gymId/kiosks',
    requireAuth,
    requireGymAccess('attendance.view'),
    (req, res) => {
      const gym = store.gyms.find((g) => g.id === req.params.gymId);
      const kiosks = store.kiosks.filter((k) => k.gymId === req.params.gymId);
      res.json({
        kiosks,
        qrMode: gym?.settings.qrMode ?? 'ROTATING',
        qrTokenTtlSeconds: gym?.settings.qrTokenTtlSeconds ?? 60,
      });
    }
  );

  router.post(
    '/gym/:gymId/kiosks/:kioskId/token',
    requireAuth,
    requireGymAccess('attendance.view'),
    (req, res) => {
      const result = store.issueKioskQrToken(
        req.params.gymId,
        req.params.kioskId
      );
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/gym/:gymId/kiosks/revoke',
    requireAuth,
    requireGymAccess('settings.edit'),
    (req, res) => {
      const token = typeof req.body?.token === 'string' ? req.body.token : '';
      const revoked = store.revokeKioskToken(token);
      res.json({ revoked });
    }
  );

  // ==================== CHECK-IN-ONLY STAFF PORTAL ROUTES ====================
  // Strictly scoped to this gym, returning ONLY minimal non-sensitive member info
  // required to verify membership eligibility and record check-ins.
  router.get(
    '/gym/:gymId/staff-checkin/members',
    requireAuth,
    requireGymAccess('attendance.manualCheckIn'),
    (req, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }
      const timezone = gym.settings.timezone || DEFAULT_GYM_TIMEZONE;
      const todayIso = getGymLocalDateIso(new Date(), timezone);
      const q =
        typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const qDigits = q.replace(/\D/g, '');

      const todayCheckInByMemberId = new Map<
        string,
        { checkInTime: string; method: string; recordedByName?: string | null }
      >();
      for (const rec of store.attendance) {
        if (
          rec.gymId === gymId &&
          rec.checkInDate === todayIso &&
          rec.status === 'SUCCESS' &&
          !todayCheckInByMemberId.has(rec.memberId)
        ) {
          todayCheckInByMemberId.set(rec.memberId, {
            checkInTime: rec.checkInTime,
            method: rec.method,
            recordedByName: rec.recordedByName ?? null,
          });
        }
      }

      const members = store.members
        .filter((m) => {
          if (m.gymId !== gymId || m.accountStatus === 'ARCHIVED') return false;
          if (!q) return true;
          const phoneDigits = m.phone.replace(/\D/g, '');
          return (
            m.name.toLowerCase().includes(q) ||
            m.memberCode.toLowerCase().includes(q) ||
            m.phone.toLowerCase().includes(q) ||
            (qDigits.length >= 3 && phoneDigits.includes(qDigits))
          );
        })
        .map((member) => {
          const {
            currentMembership: membership,
            paymentActivation,
            effectiveStatus: effStatus,
            lifecycle,
          } = store.getMemberLifecycleContext(gymId, member, todayIso);
          const todayRec = todayCheckInByMemberId.get(member.id) ?? null;

          let ineligibleReason: string | null = null;
          if (!lifecycle.canCheckIn) {
            if (lifecycle.status === 'PENDING_PAYMENT') {
              ineligibleReason =
                paymentActivation.reason === 'PAYMENT_PENDING_VERIFICATION'
                  ? 'Pending payment verification'
                  : paymentActivation.reason === 'PARTIAL_PAYMENT_REQUIRES_FULL'
                    ? 'Pending Payment — full payment required to activate'
                    : 'Pending Payment — payment required before check-in';
            } else if (
              membership?.isTrial &&
              (effStatus === 'EXPIRED' || todayIso > membership.endDate)
            ) {
              ineligibleReason = 'Trial expired — paid membership required';
            } else if (lifecycle.status === 'FROZEN_PAYMENT_REQUIRED') {
              ineligibleReason = 'Membership frozen — payment required';
            } else if (lifecycle.status === 'FROZEN') {
              ineligibleReason = 'Membership is currently frozen';
            } else if (effStatus === 'SUSPENDED') {
              ineligibleReason = 'Membership is suspended';
            } else if (
              effStatus === 'EXPIRED' ||
              lifecycle.status === 'EXPIRED_GRACE'
            ) {
              ineligibleReason = 'Membership has expired';
            } else {
              ineligibleReason = 'No active membership';
            }
          }

          return {
            id: member.id,
            memberCode: member.memberCode,
            name: member.name,
            phone: member.phone,
            planName: membership?.planName ?? 'No Active Plan',
            membershipStatus: lifecycle.status,
            membershipStatusLabel: lifecycle.label,
            membershipEndDate: membership?.endDate ?? null,
            eligibleForCheckIn: lifecycle.canCheckIn,
            ineligibleReason,
            checkedInToday: Boolean(todayRec),
            todayCheckInTime: todayRec?.checkInTime ?? null,
            todayCheckInMethod: todayRec?.method ?? null,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));

      res.json({
        gymName: gym.name,
        timezone,
        todayIso,
        members,
      });
    }
  );

  router.get(
    '/gym/:gymId/staff-checkin/today',
    requireAuth,
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const user = req.sessionUser!;
      if (
        user.role === 'GYM_STAFF' &&
        !user.permissions.includes('attendance.manualCheckIn') &&
        !user.permissions.includes('attendance.view')
      ) {
        res.status(403).json({
          error: 'Missing required staff permission: attendance.manualCheckIn',
        });
        return;
      }
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }
      const timezone = gym.settings.timezone || DEFAULT_GYM_TIMEZONE;
      const todayIso = getGymLocalDateIso(new Date(), timezone);
      const gymAttendance = store.attendance.filter((a) => a.gymId === gymId);
      const dayResult = computeAttendanceForDate({
        records: gymAttendance,
        selectedDateIso: todayIso,
        todayIso,
      });

      const staffRecordedToday = dayResult.records.filter(
        (r) => r.recordedByUserId === req.sessionUser!.id
      ).length;

      res.json({
        gymName: gym.name,
        timezone,
        todayIso,
        summary: {
          todayVisits: dayResult.selectedDateVisits,
          uniqueToday: dayResult.selectedDateUniqueMembers,
          staffRecordedToday,
        },
        records: dayResult.records.map((rec) => ({
          id: rec.id,
          memberId: rec.memberId,
          memberName: rec.memberName,
          memberCode: rec.memberCode,
          checkInDate: rec.checkInDate,
          checkInTime: rec.checkInTime,
          method: rec.method,
          status: rec.status,
          recordedByUserId: rec.recordedByUserId ?? null,
          recordedByName: rec.recordedByName ?? null,
          recordedByRole: rec.recordedByRole ?? null,
        })),
      });
    }
  );

  router.post(
    '/gym/:gymId/staff-checkin',
    requireAuth,
    requireGymAccess('attendance.manualCheckIn'),
    (req: AuthenticatedRequest, res) => {
      // Security: Check-In Staff endpoint strictly disallows overriding inactive memberships
      const result = store.manualCheckInTx({
        actorUser: req.sessionUser!,
        gymId: req.params.gymId,
        memberId: String(req.body?.memberId ?? ''),
        reason: typeof req.body?.reason === 'string' ? req.body.reason : '',
        overrideInactive: false,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({
          error: result.error,
          code: result.statusCode === 409 ? 'ALREADY_CHECKED_IN' : 'CHECK_IN_REJECTED',
        });
        return;
      }
      res.status(201).json({
        ok: true,
        message: 'Check-In Recorded',
        record: result.record,
      });
    }
  );

  // ==================== STAFF MANAGEMENT ROUTES (GYM OWNER & SUPER ADMIN ONLY) ====================
  router.get(
    '/gym/:gymId/staff',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess('staff.view'),
    (req, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      const timezone = gym?.settings.timezone || DEFAULT_GYM_TIMEZONE;
      const todayIso = getGymLocalDateIso(new Date(), timezone);

      const gymAttendance = store.attendance.filter(
        (a) => a.gymId === gymId && a.status === 'SUCCESS'
      );

      const staffList = store.staff
        .filter((s) => s.gymId === gymId)
        .map((s) => {
          const linkedUser = store.users.find((u) => u.id === s.userId);
          const recorded = gymAttendance.filter(
            (a) => a.recordedByUserId === s.userId
          );
          const todayCheckIns = recorded.filter(
            (a) => a.checkInDate === todayIso
          ).length;
          const lastRec = recorded.sort((a, b) => b.timestampMs - a.timestampMs)[0];
          return {
            ...s,
            firebaseLinked: Boolean(linkedUser?.firebaseUid),
            todayCheckIns,
            totalCheckIns: recorded.length,
            lastCheckInAt: lastRec
              ? `${lastRec.checkInDate} · ${lastRec.checkInTime}`
              : null,
          };
        });

      res.json({
        staff: staffList,
        assignablePermissions: [...CUSTOM_STAFF_PERMISSION_KEYS],
        allPermissions: [...CUSTOM_STAFF_PERMISSION_KEYS],
      });
    }
  );

  router.post(
    '/gym/:gymId/staff',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess('staff.create'),
    requireGymFeature('staff_management'),
    (req: AuthenticatedRequest, res) => {
      const gymId = req.params.gymId;
      const ent = store.resolveGymEntitlementsForGym(gymId);
      if (ent && !ent.canAddStaff && req.sessionUser?.role !== 'SUPER_ADMIN') {
        res.status(403).json({
          error: `Staff limit reached (${ent.usage.staff}/${ent.limits.maxStaff}) for your ${ent.planName} plan. Upgrade your subscription to add more staff.`,
          code: 'PLAN_LIMIT_REACHED',
          limitType: 'maxStaff',
        });
        return;
      }
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const rawPhone =
        typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
      const rawEmail =
        typeof req.body?.email === 'string'
          ? req.body.email.trim().toLowerCase()
          : '';
      const rawStatus =
        typeof req.body?.status === 'string'
          ? req.body.status.trim().toUpperCase()
          : 'ACTIVE';
      const status: 'ACTIVE' | 'INACTIVE' =
        rawStatus === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';

      if (name.length < 2 || name.length > 80) {
        res.status(400).json({
          error: 'Enter the staff member’s full name (2–80 characters).',
        });
        return;
      }

      const phoneNorm = normalizeIndianMobileNumber(rawPhone);
      if (!phoneNorm.valid) {
        res.status(400).json({
          error:
            phoneNorm.error ??
            'Enter a valid 10-digit Indian mobile number (+91).',
        });
        return;
      }

      if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
        res.status(400).json({ error: 'Enter a valid email address or leave it blank.' });
        return;
      }

      // Strictly validate permissions against the exact 7 allowed custom staff permissions.
      // Never auto-grant all permissions; require explicit selection.
      const permValidation = validateCustomStaffPermissions(req.body?.permissions, {
        requireAtLeastOne: true,
      });
      if (!permValidation.ok) {
        res.status(400).json({
          error:
            permValidation.error ??
            'Select valid access permissions from the 7 supported staff permissions.',
        });
        return;
      }

      const phoneInUseByUser = store.users.some((u) => {
        if (!u.phone) return false;
        const n = normalizePhoneToE164(u.phone, '+91');
        return n.valid && n.e164 === phoneNorm.e164;
      });
      const phoneInUseByStaff = store.staff.some((s) => {
        const n = normalizePhoneToE164(s.phone, '+91');
        return n.valid && n.e164 === phoneNorm.e164;
      });
      if (phoneInUseByUser || phoneInUseByStaff) {
        res.status(409).json({
          error: 'This mobile number is already registered to another account.',
        });
        return;
      }

      if (
        rawEmail &&
        store.users.some((u) => u.email.toLowerCase() === rawEmail)
      ) {
        res.status(409).json({ error: 'Email address is already registered.' });
        return;
      }

      const uniqueSuffix = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
      const staffId = `stf-${uniqueSuffix}`;
      const userId = `usr-stf-${uniqueSuffix}`;
      const formattedPhone = formatPhoneDisplay(phoneNorm.e164);
      const internalEmail = rawEmail || `${staffId}@staff.gymflow.local`;

      // No predefined roles or designations — store custom permission set only.
      const staffRec = {
        id: staffId,
        userId,
        gymId,
        name,
        email: rawEmail,
        phone: formattedPhone,
        roleTitle: 'Custom' as const,
        isOwner: false,
        permissions: [...permValidation.permissions] as StaffPermission[],
        maxDiscountPercent: 0,
        status,
        createdAt: getGymLocalDateIso(new Date(), DEFAULT_GYM_TIMEZONE),
      };

      store.staff.push(staffRec);
      store.users.push({
        id: userId,
        email: internalEmail,
        name,
        phone: phoneNorm.e164,
        firebaseUid: null,
        firebaseLinkedAt: null,
        passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
        role: 'GYM_STAFF',
        gymId,
        memberId: null,
        staffId,
        active: status === 'ACTIVE',
      });

      store.addAuditLog({
        scope: 'GYM',
        gymId,
        actorUserId: req.sessionUser!.id,
        actorName: req.sessionUser!.name,
        actorRole: req.sessionUser!.role,
        action: 'STAFF_CREATED',
        targetType: 'STAFF',
        targetId: staffId,
        details: `Added staff member ${name} (${formattedPhone}, ${status}) with permissions: ${permValidation.permissions.join(', ')}`,
      });

      res.status(201).json({
        staff: {
          ...staffRec,
          firebaseLinked: false,
          todayCheckIns: 0,
          totalCheckIns: 0,
          lastCheckInAt: null,
        },
      });
    }
  );

  router.patch(
    '/gym/:gymId/staff/:staffId',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess('staff.edit'),
    (req: AuthenticatedRequest, res) => {
      const gymId = req.params.gymId;
      const target = store.staff.find(
        (s) => s.id === req.params.staffId && s.gymId === gymId
      );
      if (!target) {
        res.status(404).json({ error: 'Staff member not found.' });
        return;
      }
      if (target.isOwner) {
        res
          .status(403)
          .json({ error: 'Gym Owner account cannot be edited from Staff Management.' });
        return;
      }
      if (target.userId === req.sessionUser!.id) {
        res
          .status(403)
          .json({ error: 'Staff members cannot modify their own account.' });
        return;
      }

      const linkedUser = store.users.find((u) => u.id === target.userId);
      if (!linkedUser) {
        res.status(404).json({ error: 'Linked staff user account not found.' });
        return;
      }

      const nextName =
        typeof req.body?.name === 'string'
          ? req.body.name.trim()
          : target.name;
      if (nextName.length < 2 || nextName.length > 80) {
        res.status(400).json({
          error: 'Enter a valid full name (2–80 characters).',
        });
        return;
      }

      let nextPhoneE164 =
        normalizePhoneToE164(linkedUser.phone ?? target.phone, '+91').e164;
      let nextFormattedPhone = target.phone;
      let phoneChanged = false;

      if (typeof req.body?.phone === 'string') {
        const phoneNorm = normalizeIndianMobileNumber(req.body.phone);
        if (!phoneNorm.valid) {
          res.status(400).json({
            error:
              phoneNorm.error ??
              'Enter a valid 10-digit Indian mobile number (+91).',
          });
          return;
        }
        const phoneConflictUser = store.users.some((u) => {
          if (u.id === linkedUser.id || !u.phone) return false;
          const n = normalizePhoneToE164(u.phone, '+91');
          return n.valid && n.e164 === phoneNorm.e164;
        });
        const phoneConflictStaff = store.staff.some((s) => {
          if (s.id === target.id) return false;
          const n = normalizePhoneToE164(s.phone, '+91');
          return n.valid && n.e164 === phoneNorm.e164;
        });
        if (phoneConflictUser || phoneConflictStaff) {
          res.status(409).json({
            error: 'This mobile number is already registered to another account.',
          });
          return;
        }
        phoneChanged = phoneNorm.e164 !== nextPhoneE164;
        nextPhoneE164 = phoneNorm.e164;
        nextFormattedPhone = formatPhoneDisplay(phoneNorm.e164);
      }

      let nextEmail = target.email;
      if (typeof req.body?.email === 'string') {
        const trimmedEmail = req.body.email.trim().toLowerCase();
        if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
          res
            .status(400)
            .json({ error: 'Enter a valid email address or leave it blank.' });
          return;
        }
        if (
          trimmedEmail &&
          store.users.some(
            (u) =>
              u.id !== linkedUser.id && u.email.toLowerCase() === trimmedEmail
          )
        ) {
          res.status(409).json({ error: 'Email address is already registered.' });
          return;
        }
        nextEmail = trimmedEmail;
      }

      let nextStatus = target.status;
      if (typeof req.body?.status === 'string') {
        const normalizedStatus = req.body.status.trim().toUpperCase();
        if (normalizedStatus !== 'ACTIVE' && normalizedStatus !== 'INACTIVE') {
          res.status(400).json({ error: 'Status must be ACTIVE or INACTIVE.' });
          return;
        }
        nextStatus = normalizedStatus;
      }

      let permissionsChanged = false;
      let nextPermissions: StaffPermission[] = target.permissions;
      if (req.body?.permissions !== undefined) {
        const permValidation = validateCustomStaffPermissions(req.body.permissions);
        if (!permValidation.ok) {
          res.status(400).json({
            error:
              permValidation.error ??
              'Only the 7 supported staff permissions can be assigned.',
          });
          return;
        }
        const prevKey = [...target.permissions].sort().join(',');
        const nextKey = [...permValidation.permissions].sort().join(',');
        permissionsChanged = prevKey !== nextKey;
        nextPermissions = [...permValidation.permissions];
      }

      const previousStatus = target.status;
      target.name = nextName;
      target.phone = nextFormattedPhone;
      target.email = nextEmail;
      target.status = nextStatus;
      if (req.body?.permissions !== undefined) {
        target.permissions = nextPermissions;
      }

      linkedUser.name = nextName;
      linkedUser.phone = nextPhoneE164;
      linkedUser.email = nextEmail || `${target.id}@staff.gymflow.local`;
      linkedUser.active = nextStatus === 'ACTIVE';
      if (phoneChanged) {
        // Require fresh OTP verification when mobile number changes
        linkedUser.firebaseUid = null;
        linkedUser.firebaseLinkedAt = null;
      }

      if (permissionsChanged) {
        store.addAuditLog({
          scope: 'GYM',
          gymId,
          actorUserId: req.sessionUser!.id,
          actorName: req.sessionUser!.name,
          actorRole: req.sessionUser!.role,
          action: 'STAFF_PERMISSIONS_UPDATED',
          targetType: 'STAFF',
          targetId: target.id,
          details: `Updated permissions for ${target.name} (${nextPermissions.length} granted: ${nextPermissions.join(', ') || 'none'})`,
        });
      }

      if (previousStatus !== nextStatus || !permissionsChanged) {
        store.addAuditLog({
          scope: 'GYM',
          gymId,
          actorUserId: req.sessionUser!.id,
          actorName: req.sessionUser!.name,
          actorRole: req.sessionUser!.role,
          action:
            previousStatus !== nextStatus ? 'STAFF_STATUS_CHANGED' : 'STAFF_UPDATED',
          targetType: 'STAFF',
          targetId: target.id,
          details:
            previousStatus !== nextStatus
              ? `Changed ${target.name} status from ${previousStatus} to ${nextStatus}`
              : `Updated staff details for ${target.name} (${nextFormattedPhone})`,
        });
      }

      res.json({
        staff: {
          ...target,
          firebaseLinked: Boolean(linkedUser.firebaseUid),
        },
      });
    }
  );

  router.delete(
    '/gym/:gymId/staff/:staffId',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess('staff.edit'),
    (req: AuthenticatedRequest, res) => {
      const gymId = req.params.gymId;
      const staffIdx = store.staff.findIndex(
        (s) => s.id === req.params.staffId && s.gymId === gymId
      );
      if (staffIdx === -1) {
        res.status(404).json({ error: 'Staff member not found.' });
        return;
      }
      const target = store.staff[staffIdx];
      if (target.isOwner) {
        res.status(403).json({
          error: 'Gym Owner account cannot be removed from Staff Management.',
        });
        return;
      }
      if (target.userId === req.sessionUser!.id) {
        res
          .status(403)
          .json({ error: 'You cannot remove your own account access.' });
        return;
      }

      // Immediately revoke staff access and remove login user so active sessions fail immediately
      // while preserving all historical attendance, payment, and audit records.
      store.staff.splice(staffIdx, 1);
      const userIdx = store.users.findIndex((u) => u.id === target.userId);
      if (userIdx !== -1) {
        store.users.splice(userIdx, 1);
      }

      store.addAuditLog({
        scope: 'GYM',
        gymId,
        actorUserId: req.sessionUser!.id,
        actorName: req.sessionUser!.name,
        actorRole: req.sessionUser!.role,
        action: 'STAFF_REMOVED',
        targetType: 'STAFF',
        targetId: target.id,
        details: `Removed staff access for ${target.name} (${target.phone}). Historical attendance and payment records preserved.`,
      });

      res.json({ ok: true, removedStaffId: target.id });
    }
  );

  router.get(
    '/gym/:gymId/staff/:staffId/activity',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess('staff.view'),
    (req, res) => {
      const gymId = req.params.gymId;
      const target = store.staff.find(
        (s) => s.id === req.params.staffId && s.gymId === gymId
      );
      if (!target) {
        res.status(404).json({ error: 'Staff member not found.' });
        return;
      }
      const gym = store.gyms.find((g) => g.id === gymId);
      const timezone = gym?.settings.timezone || DEFAULT_GYM_TIMEZONE;
      const todayIso = getGymLocalDateIso(new Date(), timezone);

      const records = store.attendance
        .filter(
          (a) =>
            a.gymId === gymId &&
            a.recordedByUserId === target.userId &&
            a.status === 'SUCCESS'
        )
        .sort((a, b) => b.timestampMs - a.timestampMs);

      const todayCheckIns = records.filter(
        (r) => r.checkInDate === todayIso
      ).length;
      const uniqueMembersCount = new Set(records.map((r) => r.memberId)).size;

      res.json({
        staff: {
          id: target.id,
          userId: target.userId,
          name: target.name,
          phone: target.phone,
          roleTitle: target.roleTitle,
          status: target.status,
        },
        summary: {
          todayCheckIns,
          totalCheckIns: records.length,
          uniqueMembersCount,
        },
        records: records.slice(0, 100),
      });
    }
  );

  router.patch(
    '/gym/:gymId/staff/:staffId/permissions',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess('staff.permissions'),
    (req: AuthenticatedRequest, res) => {
      const target = store.staff.find(
        (s) => s.id === req.params.staffId && s.gymId === req.params.gymId
      );
      if (!target) {
        res.status(404).json({ error: 'Staff member not found.' });
        return;
      }
      // Owner cannot be demoted or modified via staff endpoint
      if (target.isOwner) {
        res
          .status(403)
          .json({ error: 'Gym Owner permissions cannot be demoted or modified.' });
        return;
      }
      // Staff cannot elevate themselves
      if (target.userId === req.sessionUser!.id) {
        res
          .status(403)
          .json({ error: 'Staff members cannot modify their own permissions.' });
        return;
      }

      const permValidation = validateCustomStaffPermissions(req.body?.permissions);
      if (!permValidation.ok) {
        res.status(400).json({
          error:
            permValidation.error ??
            'Only the 7 supported staff permissions can be assigned.',
        });
        return;
      }

      target.permissions = [...permValidation.permissions];

      store.addAuditLog({
        scope: 'GYM',
        gymId: req.params.gymId,
        actorUserId: req.sessionUser!.id,
        actorName: req.sessionUser!.name,
        actorRole: req.sessionUser!.role,
        action: 'STAFF_PERMISSIONS_UPDATED',
        targetType: 'STAFF',
        targetId: target.id,
        details: `Updated permissions for ${target.name} (${permValidation.permissions.length} granted: ${permValidation.permissions.join(', ') || 'none'})`,
      });

      res.json({ staff: target });
    }
  );

  // Settings & Announcements
  router.get(
    '/gym/:gymId/settings',
    requireAuth,
    requireGymAccess('settings.view'),
    (req, res) => {
      const gym = store.gyms.find((g) => g.id === req.params.gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }
      res.json({
        settings: gym.settings,
        announcements: store.announcements.filter(
          (a) => a.gymId === req.params.gymId
        ),
      });
    }
  );

  router.patch(
    '/gym/:gymId/settings',
    requireAuth,
    requireGymAccess('settings.edit'),
    (req: AuthenticatedRequest, res) => {
      const gym = store.gyms.find((g) => g.id === req.params.gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }
      const allowed = req.body ?? {};
      if (typeof allowed.gymName === 'string' && allowed.gymName.trim()) {
        gym.settings.gymName = allowed.gymName.trim();
        gym.name = allowed.gymName.trim();
      }
      if (typeof allowed.address === 'string') gym.settings.address = allowed.address.trim();
      if (typeof allowed.city === 'string') gym.settings.city = allowed.city.trim();
      if (typeof allowed.state === 'string') gym.settings.state = allowed.state.trim();
      if (typeof allowed.country === 'string') gym.settings.country = allowed.country.trim();
      if (typeof allowed.phone === 'string') gym.settings.phone = allowed.phone.trim();
      if (typeof allowed.helpDeskPhone === 'string') {
        const hdCheck = validateHelpDeskPhone(allowed.helpDeskPhone);
        if (!hdCheck.valid) {
          res.status(400).json({
            error: hdCheck.error ?? 'Enter a valid Help Desk contact number.',
          });
          return;
        }
        gym.settings.helpDeskPhone = hdCheck.e164 || undefined;
      }
      if (typeof allowed.email === 'string') gym.settings.email = allowed.email.trim();
      if (typeof allowed.timezone === 'string' && allowed.timezone.trim()) {
        gym.settings.timezone = allowed.timezone.trim();
      }
      if (typeof allowed.currency === 'string' && allowed.currency.trim()) {
        gym.settings.currency = allowed.currency.trim().toUpperCase();
      }
      if (typeof allowed.operatingHours === 'string') {
        gym.settings.operatingHours = allowed.operatingHours;
      }
      if (typeof allowed.taxRatePercent === 'number') {
        gym.settings.taxRatePercent = Math.min(50, Math.max(0, allowed.taxRatePercent));
      }
      let partialPolicyChanged = false;
      if (typeof allowed.allowPartialPaymentActivation === 'boolean') {
        const prev = gym.settings.allowPartialPaymentActivation === true;
        gym.settings.allowPartialPaymentActivation =
          allowed.allowPartialPaymentActivation;
        partialPolicyChanged = prev !== allowed.allowPartialPaymentActivation;
      }
      if (typeof allowed.allowMultipleCheckInsPerDay === 'boolean') {
        gym.settings.allowMultipleCheckInsPerDay = allowed.allowMultipleCheckInsPerDay;
      }
      if (allowed.qrMode === 'STATIC' || allowed.qrMode === 'ROTATING') {
        gym.settings.qrMode = allowed.qrMode;
      }
      if (typeof allowed.qrTokenTtlSeconds === 'number') {
        gym.settings.qrTokenTtlSeconds = Math.min(
          300,
          Math.max(15, Math.round(allowed.qrTokenTtlSeconds))
        );
      }

      if (partialPolicyChanged) {
        store.auditAndReconcileMemberActivations({
          gymId: gym.id,
          actorUser: req.sessionUser!,
        });
      }

      store.addAuditLog({
        scope: 'GYM',
        gymId: gym.id,
        actorUserId: req.sessionUser!.id,
        actorName: req.sessionUser!.name,
        actorRole: req.sessionUser!.role,
        action: 'SETTINGS_UPDATED',
        targetType: 'GYM',
        targetId: gym.id,
        details: `Updated gym settings (${gym.settings.currency}, ${gym.settings.timezone}, partialPaymentActivation=${Boolean(gym.settings.allowPartialPaymentActivation)})`,
      });

      res.json({ settings: gym.settings });
    }
  );

  router.post(
    '/gym/:gymId/announcements',
    requireAuth,
    requireGymAccess('settings.edit'),
    (req: AuthenticatedRequest, res) => {
      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
      if (!title || !body) {
        res.status(400).json({ error: 'Announcement title and message are required.' });
        return;
      }
      const gym = store.gyms.find((g) => g.id === req.params.gymId);
      const item = {
        id: `ann-${Date.now()}`,
        gymId: req.params.gymId,
        title,
        body,
        publishedAt: getGymLocalDateIso(new Date(), gym?.settings.timezone),
        authorName: req.sessionUser!.name,
      };
      store.announcements.unshift(item);
      res.status(201).json({ announcement: item });
    }
  );

  // Reports & Automation (Protected by strict Reports Pack entitlement)
  const resolveGymReportFilters = (
    req: express.Request,
    gym: (typeof store.gyms)[number]
  ) => {
    const todayIso = getGymLocalDateIso(new Date(), gym.settings.timezone);
    const period =
      req.query.period === 'daily' || req.query.period === 'weekly'
        ? req.query.period
        : 'monthly';

    const rawMonth =
      typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month.trim())
        ? req.query.month.trim()
        : '';

    const hasExplicitRange =
      typeof req.query.range === 'string' ||
      typeof req.query.startDate === 'string' ||
      typeof req.query.endDate === 'string' ||
      Boolean(rawMonth);

    let startIso: string;
    let endIso: string;
    let rangePreset = parseDateRangePreset(req.query.range, '30d');
    let defaultGranularity: 'daily' | 'weekly' | 'monthly' = 'daily';

    if (rawMonth) {
      const mRange = getMonthRange(`${rawMonth}-01`);
      startIso = mRange.start;
      endIso = mRange.end;
      rangePreset = 'custom';
      defaultGranularity = 'daily';
    } else if (hasExplicitRange) {
      const rangeResolution = resolveDashboardDateRange({
        todayIso,
        preset: rangePreset,
        startDate:
          typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate:
          typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      });
      if (rangeResolution.ok) {
        startIso = rangeResolution.range.startDate;
        endIso = rangeResolution.range.endDate;
        rangePreset = rangeResolution.range.preset;
        defaultGranularity = rangeResolution.range.defaultGranularity;
      } else {
        const { start: monthStart, end: monthEnd } = getMonthRange(todayIso);
        startIso = monthStart;
        endIso = monthEnd;
        rangePreset = '30d';
        defaultGranularity = 'daily';
      }
    } else {
      const { start: monthStart, end: monthEnd } = getMonthRange(todayIso);
      startIso =
        period === 'daily'
          ? todayIso
          : period === 'weekly'
            ? addCalendarDays(todayIso, -6)
            : monthStart;
      endIso = period === 'monthly' ? monthEnd : todayIso;
      defaultGranularity = 'daily';
    }

    const gymBranches = gym.branches ?? [];
    const requestedBranchId =
      typeof req.query.branchId === 'string' ? req.query.branchId.trim() : 'ALL';
    const activeBranchId =
      requestedBranchId !== 'ALL' &&
      gymBranches.some((b) => b.id === requestedBranchId)
        ? requestedBranchId
        : 'ALL';

    const allowedMemberStatuses = new Set([
      'ALL',
      'ACTIVE',
      'EXPIRING_SOON',
      'EXPIRED',
      'FROZEN',
      'INACTIVE',
    ]);
    const rawMemberStatus =
      typeof req.query.memberStatus === 'string'
        ? req.query.memberStatus.trim().toUpperCase()
        : 'ALL';
    const memberStatus = allowedMemberStatuses.has(rawMemberStatus)
      ? rawMemberStatus
      : 'ALL';

    const allowedPaymentStatuses = new Set([
      'ALL',
      'PAID',
      'PENDING',
      'FAILED',
      'REFUNDED',
    ]);
    const rawPaymentStatus =
      typeof req.query.paymentStatus === 'string'
        ? req.query.paymentStatus.trim().toUpperCase()
        : 'ALL';
    const paymentStatus = allowedPaymentStatuses.has(rawPaymentStatus)
      ? rawPaymentStatus
      : 'ALL';

    const revenueGranularity =
      parseAnalyticsGranularity(req.query.revenueGranularity) ??
      defaultGranularity;
    const attendanceGranularity =
      parseAnalyticsGranularity(req.query.attendanceGranularity) ??
      defaultGranularity;
    const growthGranularity =
      parseAnalyticsGranularity(req.query.growthGranularity) ??
      defaultGranularity;

    return {
      todayIso,
      period,
      month: rawMonth || null,
      range: rangePreset,
      startIso,
      endIso,
      branchId: activeBranchId,
      memberStatus,
      paymentStatus,
      revenueGranularity,
      attendanceGranularity,
      growthGranularity,
    };
  };

  router.get(
    '/gym/:gymId/reports',
    requireAuth,
    requireGymAccess('reports.view'),
    requireGymFeature('advanced_reports'),
    (req, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }

      const filters = resolveGymReportFilters(req, gym);
      const { todayIso, startIso, endIso } = filters;

      const allGymMembers = store.members.filter(
        (m) =>
          m.gymId === gymId &&
          (filters.branchId === 'ALL' || (m.branchId ?? '') === filters.branchId)
      );
      const nonArchivedMembers = allGymMembers.filter(
        (m) => m.accountStatus !== 'ARCHIVED'
      );

      const currentMembershipByMember = new Map(
        nonArchivedMembers.map((m) => [
          m.id,
          store.getMemberCurrentMembership(m.id, todayIso),
        ])
      );

      const matchesMemberStatus = (member: (typeof nonArchivedMembers)[number]) => {
        if (filters.memberStatus === 'ALL') return true;
        const ms = currentMembershipByMember.get(member.id) ?? null;
        const eff = ms ? getEffectiveMembershipStatus(ms, todayIso) : 'NONE';
        if (filters.memberStatus === 'INACTIVE') {
          return member.accountStatus !== 'ACTIVE' || eff === 'NONE';
        }
        if (filters.memberStatus === 'EXPIRING_SOON') {
          return (
            eff === 'ACTIVE' &&
            ms !== null &&
            calculateDaysRemaining(ms, todayIso) >= 0 &&
            calculateDaysRemaining(ms, todayIso) <= 7
          );
        }
        return eff === filters.memberStatus;
      };

      const filteredMembers = nonArchivedMembers.filter(matchesMemberStatus);
      const allowedMemberIds = new Set(filteredMembers.map((m) => m.id));

      const gymMemberships = store.memberships.filter(
        (ms) =>
          ms.gymId === gymId &&
          (filters.memberStatus === 'ALL' && filters.branchId === 'ALL'
            ? true
            : allowedMemberIds.has(ms.memberId))
      );

      const matchesPaymentStatus = (p: (typeof store.payments)[number]) => {
        if (filters.paymentStatus === 'ALL') return true;
        if (filters.paymentStatus === 'PAID') {
          return p.status === 'SUCCESS';
        }
        if (filters.paymentStatus === 'PENDING') {
          return p.status === 'PENDING';
        }
        if (filters.paymentStatus === 'FAILED') {
          return p.status === 'FAILED' || p.status === 'CANCELLED';
        }
        if (filters.paymentStatus === 'REFUNDED') {
          return p.status === 'REFUNDED' || p.status === 'PARTIALLY_REFUNDED';
        }
        return true;
      };

      const gymPayments = store.payments.filter(
        (p) =>
          p.gymId === gymId &&
          (filters.memberStatus === 'ALL' && filters.branchId === 'ALL'
            ? true
            : allowedMemberIds.has(p.memberId)) &&
          matchesPaymentStatus(p)
      );

      const gymInvoices = store.invoices.filter(
        (i) =>
          i.gymId === gymId &&
          (filters.memberStatus === 'ALL' && filters.branchId === 'ALL'
            ? true
            : allowedMemberIds.has(i.memberId))
      );

      const gymAttendanceAll = store.attendance.filter(
        (a) =>
          a.gymId === gymId &&
          (filters.memberStatus === 'ALL' && filters.branchId === 'ALL'
            ? true
            : allowedMemberIds.has(a.memberId))
      );

      const gymAttendanceInRange = gymAttendanceAll.filter(
        (a) => a.checkInDate >= startIso && a.checkInDate <= endIso
      );

      const activeMembers = filteredMembers.filter((m) => {
        const ms = currentMembershipByMember.get(m.id);
        return ms && getEffectiveMembershipStatus(ms, todayIso) === 'ACTIVE';
      }).length;

      const revenue = calculateGymRevenueMetrics({
        payments: gymPayments,
        invoices: gymInvoices,
        periodStartIso: startIso,
        periodEndIso: endIso,
      });

      const attendance = calculateGymAttendanceAnalytics({
        records: gymAttendanceInRange,
        eligibleMemberCount: activeMembers,
        gymLocalTodayIso: todayIso,
      });

      const retention = calculateRetentionAndChurnMetrics({
        memberships: gymMemberships,
        periodStartIso: startIso,
        periodEndIso: endIso,
      });

      const analytics = {
        revenueTrend: buildRevenueTrendSeries({
          payments: gymPayments,
          startDate: startIso,
          endDate: endIso,
          granularity: filters.revenueGranularity,
        }),
        attendanceTrend: buildAttendanceTrendSeries({
          records: gymAttendanceAll,
          startDate: startIso,
          endDate: endIso,
          granularity: filters.attendanceGranularity,
        }),
        membershipGrowth: buildMembershipGrowthSeries({
          members:
            filters.memberStatus === 'ALL' ? allGymMembers : filteredMembers,
          memberships: gymMemberships,
          startDate: startIso,
          endDate: endIso,
          todayIso,
          granularity: filters.growthGranularity,
        }),
        membershipDistribution: buildMembershipDistribution({
          members: filteredMembers,
          getCurrentMembership: (memberId) =>
            currentMembershipByMember.get(memberId) ?? null,
          todayIso,
        }),
        paymentOverview: buildPaymentOverview({
          invoices: gymInvoices,
          payments: gymPayments,
          startDate: startIso,
          endDate: endIso,
          todayIso,
        }),
      };

      res.json({
        period: filters.period,
        todayIso,
        startIso,
        endIso,
        currency: gym.settings.currency,
        branches: gym.branches ?? [],
        filters: {
          range: filters.range,
          startDate: startIso,
          endDate: endIso,
          month: filters.month,
          branchId: filters.branchId,
          memberStatus: filters.memberStatus,
          paymentStatus: filters.paymentStatus,
          revenueGranularity: filters.revenueGranularity,
          attendanceGranularity: filters.attendanceGranularity,
          growthGranularity: filters.growthGranularity,
        },
        summary: {
          totalMembers: filteredMembers.length,
          activeMembers,
          newMembers: filteredMembers.filter(
            (m) => m.dateOfJoining >= startIso && m.dateOfJoining <= endIso
          ).length,
          renewals: gymMemberships.filter(
            (ms) =>
              Boolean(ms.renewalOfMembershipId) &&
              ms.createdDate >= startIso &&
              ms.createdDate <= endIso
          ).length,
          totalVisits: gymAttendanceInRange.length,
          uniqueVisitors: new Set(gymAttendanceInRange.map((a) => a.memberId)).size,
        },
        revenue,
        attendance,
        retention,
        analytics,
      });
    }
  );

  // Reports Safe CSV Export (strictly scoped to selected gymId + active filters + formula-injection neutralization)
  router.get(
    '/gym/:gymId/reports/export.csv',
    requireAuth,
    requireGymAccess('reports.export'),
    requireGymFeature('advanced_reports'),
    (req, res) => {
      const gymId = req.params.gymId;
      const gym = store.gyms.find((g) => g.id === gymId);
      if (!gym) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }

      const filters = resolveGymReportFilters(req, gym);
      const { todayIso, startIso, endIso } = filters;
      const rawType =
        typeof req.query.reportType === 'string'
          ? req.query.reportType.trim().toLowerCase()
          : 'revenue';
      const reportType = ['revenue', 'payments', 'attendance', 'members'].includes(
        rawType
      )
        ? rawType
        : 'revenue';

      const allGymMembers = store.members.filter(
        (m) =>
          m.gymId === gymId &&
          m.accountStatus !== 'ARCHIVED' &&
          (filters.branchId === 'ALL' || (m.branchId ?? '') === filters.branchId)
      );
      const memberById = new Map(allGymMembers.map((m) => [m.id, m]));
      const currentMembershipByMember = new Map(
        allGymMembers.map((m) => [
          m.id,
          store.getMemberCurrentMembership(m.id, todayIso),
        ])
      );

      const filteredMembers = allGymMembers.filter((member) => {
        if (filters.memberStatus === 'ALL') return true;
        const ms = currentMembershipByMember.get(member.id) ?? null;
        const eff = ms ? getEffectiveMembershipStatus(ms, todayIso) : 'NONE';
        if (filters.memberStatus === 'INACTIVE') {
          return member.accountStatus !== 'ACTIVE' || eff === 'NONE';
        }
        if (filters.memberStatus === 'EXPIRING_SOON') {
          return (
            eff === 'ACTIVE' &&
            ms !== null &&
            calculateDaysRemaining(ms, todayIso) >= 0 &&
            calculateDaysRemaining(ms, todayIso) <= 7
          );
        }
        return eff === filters.memberStatus;
      });
      const allowedMemberIds = new Set(filteredMembers.map((m) => m.id));

      let header: string[] = [];
      let rows: unknown[][] = [];

      if (reportType === 'members') {
        header = [
          'Gym Name',
          'Member Code',
          'Member Name',
          'Joined Date',
          'Account Status',
          'Plan',
          'Membership Status',
          'Expiry Date',
        ];
        rows = filteredMembers.map((m) => {
          const ms = currentMembershipByMember.get(m.id) ?? null;
          const eff = ms ? getEffectiveMembershipStatus(ms, todayIso) : 'NONE';
          return [
            gym.name,
            m.memberCode,
            m.name,
            m.dateOfJoining,
            m.accountStatus,
            ms?.planName ?? '',
            eff,
            ms?.endDate ?? '',
          ];
        });
      } else if (reportType === 'attendance') {
        header = [
          'Gym Name',
          'Check-In Date',
          'Check-In Time',
          'Member Code',
          'Member Name',
          'Method',
          'Status',
        ];
        const gymAttendance = store.attendance.filter(
          (a) =>
            a.gymId === gymId &&
            a.checkInDate >= startIso &&
            a.checkInDate <= endIso &&
            (filters.memberStatus === 'ALL' && filters.branchId === 'ALL'
              ? true
              : allowedMemberIds.has(a.memberId))
        );
        rows = gymAttendance.map((a) => {
          const member = memberById.get(a.memberId);
          return [
            gym.name,
            a.checkInDate,
            a.checkInTime,
            member?.memberCode ?? a.memberId,
            member?.name ?? 'Member',
            a.method,
            a.status,
          ];
        });
      } else {
        // revenue or payments
        header = [
          'Gym Name',
          'Payment Date',
          'Receipt Number',
          'Member Code',
          'Member Name',
          'Category',
          'Method',
          'Status',
          'Amount',
          'Refunded Amount',
          'Net Amount',
          'Currency',
        ];
        const gymPayments = store.payments.filter((p) => {
          if (p.gymId !== gymId) return false;
          if (p.paymentDate < startIso || p.paymentDate > endIso) return false;
          if (
            (filters.memberStatus !== 'ALL' || filters.branchId !== 'ALL') &&
            !allowedMemberIds.has(p.memberId)
          ) {
            return false;
          }
          if (reportType === 'revenue') {
            return (
              p.status === 'SUCCESS' ||
              p.status === 'PARTIALLY_REFUNDED' ||
              p.status === 'REFUNDED'
            );
          }
          if (filters.paymentStatus === 'PAID') return p.status === 'SUCCESS';
          if (filters.paymentStatus === 'PENDING') return p.status === 'PENDING';
          if (filters.paymentStatus === 'FAILED') {
            return p.status === 'FAILED' || p.status === 'CANCELLED';
          }
          if (filters.paymentStatus === 'REFUNDED') {
            return p.status === 'REFUNDED' || p.status === 'PARTIALLY_REFUNDED';
          }
          return true;
        });

        rows = gymPayments.map((p) => {
          const member = memberById.get(p.memberId);
          const refundMinor =
            p.status === 'REFUNDED'
              ? p.refundAmountMinor || p.amountMinor
              : p.status === 'PARTIALLY_REFUNDED'
                ? p.refundAmountMinor || 0
                : 0;
          const netMinor = Math.max(0, p.amountMinor - refundMinor);
          return [
            gym.name,
            p.paymentDate,
            p.receiptNumber,
            member?.memberCode ?? p.memberId,
            member?.name ?? 'Member',
            p.saleCategory,
            p.paymentMethod,
            p.status,
            (p.amountMinor / 100).toFixed(2),
            (refundMinor / 100).toFixed(2),
            (netMinor / 100).toFixed(2),
            gym.settings.currency,
          ];
        });
      }

      const csvLines = [
        header.map(escapeCsvCell).join(','),
        ...rows.map((r) => r.map(escapeCsvCell).join(',')),
      ];

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="gymflow-report-${reportType}-${gymId}-${startIso}-to-${endIso}.csv"`
      );
      res.send(csvLines.join('\n'));
    }
  );

  router.post(
    '/gym/:gymId/automation/run-expirations',
    requireAuth,
    requireGymAccess('settings.edit'),
    (req: AuthenticatedRequest, res) => {
      const summary = store.runExpirationAutomation(
        req.sessionUser!,
        req.params.gymId
      );
      res.json(summary);
    }
  );

  // ==================== MEMBER PORTAL ROUTES (/api/member/*) ====================
  router.get(
    '/member/dashboard',
    requireAuth,
    requireRoles('GYM_MEMBER'),
    (req: AuthenticatedRequest, res) => {
      const user = req.sessionUser!;
      const member = store.members.find((m) => m.id === user.memberId);
      if (!member) {
        res.status(404).json({ error: 'Member profile not found.' });
        return;
      }
      if (user.gymId && member.gymId !== user.gymId) {
        res.status(403).json({ error: 'Member does not belong to this gym.' });
        return;
      }
      const gym = store.gyms.find((g) => g.id === member.gymId);
      if (!gym) {
        res.status(404).json({ error: 'Associated gym not found.' });
        return;
      }

      const todayIso = getGymLocalDateIso(
        new Date(),
        gym.settings.timezone || DEFAULT_GYM_TIMEZONE
      );
      const {
        currentMembership,
        paymentActivation,
        effectiveStatus: lifecycleEffStatus,
      } = store.getMemberLifecycleContext(gym.id, member, todayIso);
      const effectiveStatus = currentMembership ? lifecycleEffStatus : 'EXPIRED';
      const cardStatusInfo = resolveMembershipCardStatus({
        membership: currentMembership,
        memberAccountStatus: member.accountStatus,
        gymLocalTodayIso: todayIso,
        paymentActivationState: paymentActivation.state,
      });
      const daysRemaining = cardStatusInfo.daysRemaining;
      const plan = currentMembership
        ? store.plans.find((p) => p.id === currentMembership.planId) ?? null
        : null;

      // Strict member isolation: only this member's attendance, invoices, payments, notifications
      const myAttendance = store.attendance
        .filter((a) => a.memberId === member.id && a.gymId === gym.id)
        .map((a) => ({
          id: a.id,
          dateIso: a.checkInDate,
          checkInTime: a.checkInTime,
          timestampMs: a.timestampMs,
          gymId: a.gymId,
          gymName: gym.name,
          status: 'Verified' as const,
        }));

      const metrics = calculateAttendanceMetrics(myAttendance, todayIso);
      const streakBreakdown = buildStreakBreakdown(myAttendance, todayIso);

      const rawMyInvoices = store.invoices.filter(
        (i) => i.memberId === member.id && i.gymId === gym.id
      );
      const rawMyPayments = store.payments.filter(
        (p) => p.memberId === member.id && p.gymId === gym.id
      );
      const memberMembershipById = new Map(
        store.memberships
          .filter((ms) => ms.memberId === member.id && ms.gymId === gym.id)
          .map((ms) => [ms.id, ms])
      );
      const invoiceById = new Map(rawMyInvoices.map((i) => [i.id, i]));

      const myInvoices = [...rawMyInvoices]
        .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate))
        .map((inv) => {
          const ms = inv.membershipId
            ? memberMembershipById.get(inv.membershipId)
            : null;
          const linked = rawMyPayments
            .filter((p) => p.invoiceId === inv.id)
            .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
          const latestSuccessful = linked.find(
            (p) => p.status === 'SUCCESS' || p.status === 'PARTIALLY_REFUNDED'
          );
          return {
            ...inv,
            planName:
              ms?.planName ?? inv.items[0]?.description ?? inv.saleCategory,
            paidDate: latestSuccessful?.paymentDate ?? null,
            linkedPayments: linked.map((p) => ({
              id: p.id,
              receiptNumber: p.receiptNumber,
              paymentDate: p.paymentDate,
              paymentMethod: p.paymentMethod,
              amountMinor: p.amountMinor,
              transactionReference: p.transactionReference,
              status: p.status,
            })),
          };
        });

      const myPayments = [...rawMyPayments]
        .sort((a, b) => {
          const d = b.paymentDate.localeCompare(a.paymentDate);
          return d !== 0 ? d : b.createdAt.localeCompare(a.createdAt);
        })
        .map((p) => {
          const inv = invoiceById.get(p.invoiceId);
          const ms =
            (p.membershipId ? memberMembershipById.get(p.membershipId) : null) ??
            (inv?.membershipId ? memberMembershipById.get(inv.membershipId) : null);
          return {
            ...p,
            invoiceNumber: inv?.invoiceNumber ?? '',
            planName:
              ms?.planName ?? inv?.items[0]?.description ?? 'Membership Payment',
          };
        });

      const myNotifications = store.notifications.filter(
        (n) =>
          n.gymId === gym.id &&
          n.recipientRole === 'MEMBER' &&
          (n.memberId === member.id || n.memberId === null)
      );
      const gymAnnouncements = store.announcements.filter(
        (a) => a.gymId === gym.id
      );
      const activeKiosk =
        store.kiosks.find((k) => k.gymId === gym.id && k.active) ?? null;
      const access = resolveMemberPortalAccess({
        member,
        membership: currentMembership,
        todayIso,
        paymentActivationState: paymentActivation.state,
      });
      const frontDeskContacts = resolveGymFrontDeskContacts({
        gym,
        staff: store.staff,
        users: store.users,
      });

      res.json({
        todayIso,
        gym,
        member,
        membership: currentMembership,
        effectiveStatus,
        cardStatus: cardStatusInfo.status,
        cardStatusLabel: cardStatusInfo.label,
        daysRemaining,
        access,
        frontDeskContacts,
        plan,
        attendance: myAttendance,
        metrics,
        streakBreakdown,
        invoices: myInvoices,
        payments: myPayments,
        notifications: myNotifications,
        announcements: gymAnnouncements,
        kioskId: activeKiosk?.id ?? null,
      });
    }
  );

  // Member requests a fresh kiosk token strictly for preview/simulated scanner testing
  // (in production the physical kiosk displays this token on its own screen)
  router.post(
    '/member/checkin/scan',
    requireAuth,
    requireRoles('GYM_MEMBER'),
    (req: AuthenticatedRequest, res) => {
      const qrToken =
        typeof req.body?.qrToken === 'string' ? req.body.qrToken : '';
      const claimedGymId =
        typeof req.body?.gymId === 'string' ? req.body.gymId : undefined;
      const claimedMemberId =
        typeof req.body?.memberId === 'string' ? req.body.memberId : undefined;
      const result = store.verifyKioskCheckInTx({
        actorUser: req.sessionUser!,
        qrToken,
        claimedGymId,
        claimedMemberId,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({
          ok: false,
          code: result.code,
          title: result.title,
          message: result.message,
        });
        return;
      }
      res.status(201).json(result);
    }
  );

  // Member simulator helper: fetches a valid temporary kiosk token from their home gym's active kiosk
  // ONLY for testing in non-production environments without a physical kiosk screen next to the webcam.
  router.post(
    '/member/checkin/simulate-kiosk-scan',
    requireAuth,
    requireRoles('GYM_MEMBER'),
    (req: AuthenticatedRequest, res) => {
      if (process.env.NODE_ENV === 'production') {
        res.status(403).json({
          error: 'Kiosk check-in simulation is disabled in production.',
          code: 'SIMULATOR_DISABLED_IN_PRODUCTION',
        });
        return;
      }

      const user = req.sessionUser!;
      const gymId = user.gymId;
      if (!gymId) {
        res.status(400).json({ error: 'Member has no gym association.' });
        return;
      }
      const scenario = String(req.body?.scenario ?? 'valid');

      let token = '';
      if (scenario === 'invalid') {
        token = 'https://example.com/not-a-gymflow-qr';
      } else if (scenario === 'wrong_gym') {
        const validIdRe = /^[a-zA-Z0-9_-]{2,40}$/;
        const piiKeywordRe = /(uid|member|email|phone|password|user_id)/i;
        const otherGym = store.gyms.find(
          (g) => g.id !== gymId && validIdRe.test(g.id) && !piiKeywordRe.test(g.id)
        );
        const otherKiosk = otherGym
          ? store.kiosks.find(
              (k) =>
                k.gymId === otherGym.id &&
                validIdRe.test(k.id) &&
                !piiKeywordRe.test(k.id)
            )
          : null;
        token = signKioskQrToken({
          gymId: otherGym?.id ?? 'gym-other-tenant',
          kioskId: otherKiosk?.id ?? 'kiosk-other',
          ttlSeconds: 60,
        }).token;
      } else if (scenario === 'inactive_kiosk') {
        const validIdRe = /^[a-zA-Z0-9_-]{2,40}$/;
        const inactiveKiosk = store.kiosks.find(
          (k) => k.gymId === gymId && !k.active && validIdRe.test(k.id)
        );
        token = signKioskQrToken({
          gymId,
          kioskId: inactiveKiosk?.id ?? 'kiosk-inactive-test',
          ttlSeconds: 60,
        }).token;
      } else {
        const kiosk = store.kiosks.find((k) => k.gymId === gymId && k.active);
        if (!kiosk) {
          res.status(403).json({
            ok: false,
            code: 'inactive_kiosk',
            title: 'Kiosk Inactive',
            message: 'This kiosk is currently inactive',
          });
          return;
        }
        if (scenario === 'expired') {
          const expiredIssued = store.issueKioskQrToken(
            gymId,
            kiosk.id,
            Date.now() - 180_000
          );
          token = expiredIssued.ok ? expiredIssued.token : 'EXPIRED';
        } else if (scenario === 'revoked') {
          const revIssued = store.issueKioskQrToken(gymId, kiosk.id);
          if (revIssued.ok) {
            store.revokeKioskToken(revIssued.token);
            token = revIssued.token;
          }
        } else {
          const issued = store.issueKioskQrToken(gymId, kiosk.id);
          if (!issued.ok) {
            res.status(400).json({
              ok: false,
              code: 'gym_suspended',
              title: 'Check-In Unavailable',
              message: issued.error,
            });
            return;
          }
          token = issued.token;
        }
      }

      const result = store.verifyKioskCheckInTx({
        actorUser: user,
        qrToken: token,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({
          ok: false,
          code: result.code,
          title: result.title,
          message: result.message,
        });
        return;
      }
      res.status(201).json(result);
    }
  );

  // Explicit tenant-guarded member lookup endpoint (verifies member isolation, staff members.view permission, and tenant status)
  router.get(
    '/member/profile/:memberId',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.sessionUser!;
      const target = store.members.find((m) => m.id === req.params.memberId);
      if (!target) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }
      if (user.role === 'GYM_MEMBER' && user.memberId !== target.id) {
        res
          .status(403)
          .json({ error: 'Members can access only their own profile data.' });
        return;
      }
      if (
        (user.role === 'GYM_OWNER' || user.role === 'GYM_STAFF') &&
        !store.canUserAccessGym(user, target.gymId)
      ) {
        res
          .status(403)
          .json({ error: 'Cross-tenant member access is forbidden.' });
        return;
      }
      if (user.role !== 'SUPER_ADMIN') {
        const tenantAccess = store.getTenantAccessStatus(target.gymId);
        if (!tenantAccess.allowed) {
          const statusCode =
            tenantAccess.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED' ? 402 : 403;
          res.status(statusCode).json({
            error:
              tenantAccess.error ??
              'Access to this gym tenant is currently blocked.',
            code: tenantAccess.code ?? 'TENANT_ACCESS_BLOCKED',
            ...(tenantAccess.paymentRequired
              ? { paymentRequired: tenantAccess.paymentRequired }
              : {}),
          });
          return;
        }
      }
      if (user.role === 'GYM_STAFF' && !user.permissions.includes('members.view')) {
        res.status(403).json({
          error: 'Missing required staff permission: members.view',
          code: 'MISSING_STAFF_PERMISSION',
        });
        return;
      }
      res.json({ member: target });
    }
  );

  // ==================== MODULE 1: MULTI-GYM OWNER ROUTES ====================
  router.get(
    '/owner/gyms',
    requireAuth,
    requireRoles('GYM_OWNER'),
    (req: AuthenticatedRequest, res) => {
      const query = typeof req.query.q === 'string' ? req.query.q : '';
      const gyms = store.getOwnerGyms(req.sessionUser!.id, query);
      res.json({
        activeGymId: req.sessionUser!.gymId,
        gyms,
      });
    }
  );

  router.post(
    '/owner/gyms',
    requireAuth,
    requireRoles('GYM_OWNER'),
    (req: AuthenticatedRequest, res) => {
      const name = typeof req.body?.name === 'string' ? req.body.name : '';
      const address = typeof req.body?.address === 'string' ? req.body.address : '';
      const city = typeof req.body?.city === 'string' ? req.body.city : undefined;
      const state = typeof req.body?.state === 'string' ? req.body.state : undefined;
      const country = typeof req.body?.country === 'string' ? req.body.country : undefined;
      const phone = typeof req.body?.phone === 'string' ? req.body.phone : undefined;
      const email = typeof req.body?.email === 'string' ? req.body.email : undefined;
      const planId = typeof req.body?.planId === 'string' ? req.body.planId : undefined;
      const billingInterval =
        req.body?.billingInterval === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
      const switchToNew = req.body?.switchToNew === true;

      const result = store.createGymForOwner({
        ownerUserId: req.sessionUser!.id,
        name,
        address,
        city,
        state,
        country,
        phone,
        email,
        planId,
        billingInterval,
        switchToNew,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.status(201).json({
        gym: result.gym,
        subscription: result.subscription,
        user: result.sessionUser,
      });
    }
  );

  router.post(
    '/owner/active-gym',
    requireAuth,
    requireRoles('GYM_OWNER'),
    (req: AuthenticatedRequest, res) => {
      const gymId = typeof req.body?.gymId === 'string' ? req.body.gymId.trim() : '';
      if (!gymId) {
        res.status(400).json({ error: 'Target gymId is required.' });
        return;
      }
      const result = store.switchOwnerActiveGym(req.sessionUser!.id, gymId);
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json({
        user: result.sessionUser,
        activeGym: {
          id: result.activeGym.id,
          name: result.activeGym.name,
          address: result.activeGym.settings.address,
          city: result.activeGym.settings.city ?? '',
          state: result.activeGym.settings.state ?? '',
          status: result.activeGym.status,
        },
      });
    }
  );

  // ==================== MODULE 3: GYM SUBSCRIPTION & ENTITLEMENTS ====================
  router.get(
    '/gym/:gymId/entitlements',
    requireAuth,
    requireGymAccess(),
    (req, res) => {
      const entitlements = store.resolveGymEntitlementsForGym(req.params.gymId);
      if (!entitlements) {
        res.status(404).json({ error: 'Gym not found.' });
        return;
      }
      res.json({ entitlements });
    }
  );

  router.get(
    '/gym/:gymId/subscription',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req, res) => {
      const overview = store.getGymSubscriptionOverview(req.params.gymId);
      if (!overview) {
        res.status(404).json({ error: 'Gym subscription not found.' });
        return;
      }
      res.json(overview);
    }
  );

  // Strictly tenant-isolated SaaS invoice lookup for Gym Owners (blocks ID guessing across gyms)
  router.get(
    '/gym/:gymId/saas-invoices/:invoiceId',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const gymId = String(req.params.gymId ?? '').trim();
      const invoiceId = String(req.params.invoiceId ?? '').trim();
      const detail = store.getSaasInvoiceDetailForActor({
        invoiceId,
        gymId,
        actor: req.sessionUser!,
      });
      if (!detail) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      res.json(detail);
    }
  );

  router.post(
    '/gym/:gymId/subscription/change-plan',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const targetPlanId =
        typeof req.body?.targetPlanId === 'string' ? req.body.targetPlanId.trim() : '';
      const billingInterval: BillingInterval =
        req.body?.billingInterval === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
      const confirmExplicit = req.body?.confirmExplicit === true;

      const result = store.changeGymSubscriptionPlan({
        gymId: req.params.gymId,
        targetPlanId,
        billingInterval,
        confirmExplicit,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/gym/:gymId/subscription/cancel',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      const result = store.cancelGymSubscription({
        gymId: req.params.gymId,
        actor: req.sessionUser!,
        reason,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/gym/:gymId/subscription/renew',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const targetPlanId =
        typeof req.body?.targetPlanId === 'string' && req.body.targetPlanId.trim()
          ? req.body.targetPlanId.trim()
          : undefined;
      const billingInterval =
        req.body?.billingInterval === 'YEARLY' || req.body?.billingInterval === 'MONTHLY'
          ? (req.body.billingInterval as BillingInterval)
          : undefined;
      const result = store.renewGymSubscription({
        gymId: req.params.gymId,
        targetPlanId,
        billingInterval,
        paymentMethod: req.body?.paymentMethod,
        transactionReference:
          typeof req.body?.transactionReference === 'string'
            ? req.body.transactionReference
            : undefined,
        confirmExplicit: req.body?.confirmExplicit === true,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({
          error: result.error,
          renewalEligibility: result.renewalEligibility ?? undefined,
        });
        return;
      }
      res.json(result);
    }
  );

  // ==================== PLAN CHANGE REQUESTS (GYM OWNER) ====================
  router.get(
    '/gym/:gymId/plan-change-requests',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req, res) => {
      const gymId = String(req.params.gymId ?? '').trim();
      res.json({
        requests: store.listPlanChangeRequestsForGym(gymId),
        notifications: store.listPlanChangeNotificationsForGym(gymId),
      });
    }
  );

  router.post(
    '/gym/:gymId/plan-change-requests/preview',
    requireAuth,
    requireRoles('GYM_OWNER'),
    requireGymAccess(),
    (req, res) => {
      const gymId = String(req.params.gymId ?? '').trim();
      const targetPlanId =
        typeof req.body?.targetPlanId === 'string' ? req.body.targetPlanId.trim() : '';
      const targetBillingInterval: BillingInterval =
        req.body?.billingInterval === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
      if (!targetPlanId) {
        res.status(400).json({ error: 'targetPlanId is required.' });
        return;
      }
      const result = store.previewGymPlanChangeRequest({
        gymId,
        targetPlanId,
        targetBillingInterval,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/gym/:gymId/plan-change-requests',
    requireAuth,
    requireRoles('GYM_OWNER'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const gymId = String(req.params.gymId ?? '').trim();
      const targetPlanId =
        typeof req.body?.targetPlanId === 'string' ? req.body.targetPlanId.trim() : '';
      const targetBillingInterval: BillingInterval =
        req.body?.billingInterval === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
      const transactionReference =
        typeof req.body?.transactionReference === 'string'
          ? req.body.transactionReference
          : undefined;
      const paymentMethod =
        typeof req.body?.paymentMethod === 'string' ? req.body.paymentMethod : undefined;
      const paymentDateIso =
        typeof req.body?.paymentDateIso === 'string' ? req.body.paymentDateIso : undefined;
      const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;
      const confirmExplicit = req.body?.confirmExplicit === true;

      if (!targetPlanId) {
        res.status(400).json({ error: 'targetPlanId is required.' });
        return;
      }

      const result = store.createPlanChangeRequest({
        gymId,
        targetPlanId,
        targetBillingInterval,
        transactionReference,
        paymentMethod: paymentMethod as
          | 'UPI'
          | 'CARD'
          | 'BANK_TRANSFER'
          | 'CASH'
          | 'OTHER'
          | undefined,
        paymentDateIso,
        notes,
        confirmExplicit,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.status(201).json(result);
    }
  );

  router.post(
    '/gym/:gymId/plan-change-requests/:requestId/payment-reference',
    requireAuth,
    requireRoles('GYM_OWNER'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const gymId = String(req.params.gymId ?? '').trim();
      const requestId = String(req.params.requestId ?? '').trim();
      const transactionReference =
        typeof req.body?.transactionReference === 'string'
          ? req.body.transactionReference
          : '';
      const paymentMethod =
        typeof req.body?.paymentMethod === 'string' ? req.body.paymentMethod : undefined;
      const paymentDateIso =
        typeof req.body?.paymentDateIso === 'string' ? req.body.paymentDateIso : undefined;
      const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;

      const result = store.submitPlanChangeRequestPaymentRef({
        gymId,
        requestId,
        transactionReference,
        paymentMethod: paymentMethod as
          | 'UPI'
          | 'CARD'
          | 'BANK_TRANSFER'
          | 'CASH'
          | 'OTHER'
          | undefined,
        paymentDateIso,
        notes,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/gym/:gymId/plan-change-requests/:requestId/cancel',
    requireAuth,
    requireRoles('GYM_OWNER'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const gymId = String(req.params.gymId ?? '').trim();
      const requestId = String(req.params.requestId ?? '').trim();
      const result = store.cancelPlanChangeRequest({
        gymId,
        requestId,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/gym/:gymId/plan-change-notifications/:notificationId/dismiss',
    requireAuth,
    requireRoles('GYM_OWNER'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const gymId = String(req.params.gymId ?? '').trim();
      const notificationId = String(req.params.notificationId ?? '').trim();
      const result = store.dismissPlanChangeWelcomeNotification({
        gymId,
        notificationId,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  // ==================== PLAN CHANGE REQUESTS (SUPER ADMIN) ====================
  router.get(
    '/platform/plan-change-requests',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (_req, res) => {
      res.json({
        requests: store.listAllPlanChangeRequestsForSuperAdmin(),
        platformTodayIso: getGymLocalDateIso(new Date(), DEFAULT_GYM_TIMEZONE),
      });
    }
  );

  router.post(
    '/platform/plan-change-requests/:requestId/verify-payment',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const requestId = String(req.params.requestId ?? '').trim();
      const paymentMethod =
        typeof req.body?.paymentMethod === 'string' ? req.body.paymentMethod : '';
      const paymentDateIso =
        typeof req.body?.paymentDateIso === 'string' ? req.body.paymentDateIso : '';
      const transactionReference =
        typeof req.body?.transactionReference === 'string'
          ? req.body.transactionReference
          : '';
      const amountMinor = Number(req.body?.amountMinor);
      const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;

      const result = store.verifyPlanChangeRequestPayment({
        requestId,
        paymentMethod: paymentMethod as
          | 'UPI'
          | 'CARD'
          | 'BANK_TRANSFER'
          | 'CASH'
          | 'OTHER',
        paymentDateIso,
        transactionReference,
        amountMinor,
        notes,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/platform/plan-change-requests/:requestId/approve',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const requestId = String(req.params.requestId ?? '').trim();
      const confirmExplicit = req.body?.confirmExplicit === true;
      const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;
      const result = store.approvePlanChangeRequest({
        requestId,
        confirmExplicit,
        notes,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/platform/plan-change-requests/:requestId/reject',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const requestId = String(req.params.requestId ?? '').trim();
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
      const result = store.rejectPlanChangeRequest({
        requestId,
        reason,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  // ==================== MODULE 4: SUPER ADMIN PLAN & FEATURE CONTROL ====================
  router.get(
    '/platform/plans',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (_req, res) => {
      res.json({
        plans: store.listSaasPlans(),
        featureKeys: [...ALL_ENTITLEMENT_FEATURES],
      });
    }
  );

  router.post(
    '/platform/plans',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
      if (name.length < 2 || code.length < 2) {
        res.status(400).json({ error: 'Plan name and code are required (min 2 characters).' });
        return;
      }
      const features = {} as Record<EntitlementFeatureKey, boolean>;
      for (const k of ALL_ENTITLEMENT_FEATURES) {
        features[k] = Boolean(req.body?.features?.[k]);
      }
      const plan = store.createSaasPlan(
        {
          code,
          name,
          description: typeof req.body?.description === 'string' ? req.body.description : '',
          monthlyPriceMinor: Math.max(0, Math.round(Number(req.body?.monthlyPriceMinor) || 0)),
          annualPriceMinor: Math.max(0, Math.round(Number(req.body?.annualPriceMinor) || 0)),
          monthlyDurationDays: Math.max(1, Math.round(Number(req.body?.monthlyDurationDays) || 30)),
          annualDurationDays: Math.max(1, Math.round(Number(req.body?.annualDurationDays) || 365)),
          maxActiveMembers:
            req.body?.maxActiveMembers === null || req.body?.maxActiveMembers === ''
              ? null
              : Math.max(1, Math.round(Number(req.body?.maxActiveMembers) || 100)),
          maxBranches:
            req.body?.maxBranches === null || req.body?.maxBranches === ''
              ? null
              : Math.max(1, Math.round(Number(req.body?.maxBranches) || 1)),
          maxStaff:
            req.body?.maxStaff === null || req.body?.maxStaff === ''
              ? null
              : Math.max(0, Math.round(Number(req.body?.maxStaff) || 3)),
          isCustomEnterprise: Boolean(req.body?.isCustomEnterprise),
          isActive: req.body?.isActive !== false,
          features,
        },
        req.sessionUser!
      );
      res.status(201).json({ plan });
    }
  );

  router.patch(
    '/platform/plans/:planId',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const updated = store.updateSaasPlan(req.params.planId, req.body ?? {}, req.sessionUser!);
      if (!updated) {
        res.status(404).json({ error: 'SaaS plan not found.' });
        return;
      }
      res.json({ plan: updated });
    }
  );

  router.post(
    '/platform/gyms/:gymId/plan/preview',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const planId = typeof req.body?.planId === 'string' ? req.body.planId.trim() : '';
      if (!planId) {
        res.status(400).json({ error: 'planId is required.' });
        return;
      }
      const result = store.previewGymPlanChange({
        gymId: req.params.gymId,
        planId,
        billingInterval: req.body?.billingInterval,
        override: req.body?.override,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.patch(
    '/platform/gyms/:gymId/plan',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const planId = typeof req.body?.planId === 'string' ? req.body.planId.trim() : '';
      if (!planId) {
        res.status(400).json({ error: 'planId is required.' });
        return;
      }
      const result = store.assignGymPlanAndOverrides({
        gymId: req.params.gymId,
        planId,
        billingInterval: req.body?.billingInterval,
        override: req.body?.override,
        reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
        paymentMethod:
          typeof req.body?.paymentMethod === 'string' ? req.body.paymentMethod : undefined,
        transactionReference:
          typeof req.body?.transactionReference === 'string'
            ? req.body.transactionReference
            : undefined,
        paymentDateIso:
          typeof req.body?.paymentDateIso === 'string' ? req.body.paymentDateIso : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        idempotencyKey:
          typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined,
        amountMinor:
          typeof req.body?.amountMinor === 'number' ? req.body.amountMinor : undefined,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({
          error: result.error,
          ...(result.code ? { code: result.code } : {}),
          ...(result.quote ? { quote: result.quote } : {}),
        });
        return;
      }
      res.json(result);
    }
  );

  // ==================== MODULE 2: WHATSAPP AUTOMATION & PREPAID CREDITS ====================
  router.get(
    '/gym/:gymId/whatsapp',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('whatsapp_automation'),
    (req, res) => {
      const overview = store.getGymWhatsAppOverview(req.params.gymId);
      res.json(overview);
    }
  );

  router.patch(
    '/gym/:gymId/whatsapp/settings',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('whatsapp_automation'),
    (req: AuthenticatedRequest, res) => {
      const config = store.updateGymWhatsAppConfig(
        req.params.gymId,
        req.body ?? {},
        req.sessionUser!
      );
      res.json({ config });
    }
  );

  router.post(
    '/gym/:gymId/whatsapp/credits/purchase',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const packId = typeof req.body?.packId === 'string' ? req.body.packId.trim() : '';
      const paymentReference =
        typeof req.body?.paymentReference === 'string'
          ? req.body.paymentReference.trim()
          : undefined;
      const idempotencyKey =
        typeof req.body?.idempotencyKey === 'string'
          ? req.body.idempotencyKey.trim()
          : undefined;
      const result = store.purchaseWhatsAppCreditPack({
        gymId: req.params.gymId,
        packId,
        paymentReference,
        idempotencyKey,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.status(201).json(result);
    }
  );

  router.get(
    '/gym/:gymId/whatsapp/recipients',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('whatsapp_automation'),
    (req, res) => {
      const recipients = store.getGymWhatsAppRecipients(req.params.gymId);
      res.json(recipients);
    }
  );

  router.post(
    '/gym/:gymId/whatsapp/manual/preview',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('whatsapp_automation'),
    (req: AuthenticatedRequest, res) => {
      const result = store.previewManualWhatsAppSend({
        gymId: req.params.gymId,
        groups: Array.isArray(req.body?.groups) ? req.body.groups : [],
        memberIds: Array.isArray(req.body?.memberIds) ? req.body.memberIds : [],
        messageType: req.body?.messageType || 'EXPIRY_REMINDER',
        announcementId:
          typeof req.body?.announcementId === 'string' ? req.body.announcementId : undefined,
        customAnnouncementTitle:
          typeof req.body?.customAnnouncementTitle === 'string'
            ? req.body.customAnnouncementTitle
            : undefined,
        customAnnouncementBody:
          typeof req.body?.customAnnouncementBody === 'string'
            ? req.body.customAnnouncementBody
            : undefined,
        customBirthdayMessage:
          typeof req.body?.customBirthdayMessage === 'string'
            ? req.body.customBirthdayMessage
            : undefined,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json({ ...result.preview, preview: result.preview });
    }
  );

  router.post(
    '/gym/:gymId/whatsapp/manual/send',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('whatsapp_automation'),
    wrapAsyncMutationHandler(async (req: AuthenticatedRequest, res) => {
      const forbiddenCreditOverrideFields = [
        'creditsToDeduct',
        'creditsDeducted',
        'creditCost',
        'creditsPerMessage',
        'deductionAmount',
        'costPerMessage',
        'estimatedCredits',
      ];
      if (
        req.body &&
        typeof req.body === 'object' &&
        forbiddenCreditOverrideFields.some(
          (field) => (req.body as Record<string, unknown>)[field] !== undefined
        )
      ) {
        res.status(400).json({
          error:
            'WhatsApp credit deduction is calculated strictly by the server (5 credits per message) and cannot be overridden by the client.',
        });
        return;
      }

      const result = await store.executeManualWhatsAppSend({
        gymId: req.params.gymId,
        groups: Array.isArray(req.body?.groups) ? req.body.groups : [],
        memberIds: Array.isArray(req.body?.memberIds) ? req.body.memberIds : [],
        messageType: req.body?.messageType || 'EXPIRY_REMINDER',
        announcementId:
          typeof req.body?.announcementId === 'string' ? req.body.announcementId : undefined,
        customAnnouncementTitle:
          typeof req.body?.customAnnouncementTitle === 'string'
            ? req.body.customAnnouncementTitle
            : undefined,
        customAnnouncementBody:
          typeof req.body?.customAnnouncementBody === 'string'
            ? req.body.customAnnouncementBody
            : undefined,
        customBirthdayMessage:
          typeof req.body?.customBirthdayMessage === 'string'
            ? req.body.customBirthdayMessage
            : undefined,
        confirmed: req.body?.confirmed === true,
        idempotencyKey:
          typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  router.get(
    '/platform/whatsapp/credit-purchases',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req, res) => {
      const statusFilter =
        typeof req.query.status === 'string' ? req.query.status.trim() : undefined;
      const purchases = store.listAllWhatsAppCreditPurchases(statusFilter);
      res.json({ purchases });
    }
  );

  router.post(
    '/platform/whatsapp/credit-purchases/:purchaseId/verify',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const result = store.verifyWhatsAppCreditPurchase({
        purchaseId: req.params.purchaseId,
        resolutionNote:
          typeof req.body?.resolutionNote === 'string' ? req.body.resolutionNote : undefined,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/platform/whatsapp/credit-purchases/:purchaseId/reject',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const result = store.rejectWhatsAppCreditPurchase({
        purchaseId: req.params.purchaseId,
        reason: typeof req.body?.reason === 'string' ? req.body.reason : '',
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/gym/:gymId/whatsapp/run-reminders',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('whatsapp_automation'),
    wrapAsyncMutationHandler(async (req, res) => {
      const summary = await store.runScheduledWhatsAppRemindersForGym(req.params.gymId);
      res.json(summary);
    })
  );

  router.post(
    '/gym/:gymId/whatsapp/messages/:messageId/retry',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('whatsapp_automation'),
    wrapAsyncMutationHandler(async (req: AuthenticatedRequest, res) => {
      const result = await store.retryWhatsAppMessage({
        gymId: req.params.gymId,
        messageLogId: req.params.messageId,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  // =========================================================================
  // DIRECT MANUAL WHATSAPP MESSAGING (No PDF, No API Provider Required)
  // =========================================================================

  router.get(
    '/gym/:gymId/whatsapp/direct/context/:memberId',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req, res) => {
      const result = store.getDirectWhatsAppMemberContext(
        req.params.gymId,
        req.params.memberId
      );
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result.context);
    }
  );

  router.post(
    '/gym/:gymId/whatsapp/direct/prepare',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      // Never accept client-supplied recipient phone overrides, credit overrides, or PDF/attachment payloads
      if (
        body.recipientPhone !== undefined ||
        body.phone !== undefined ||
        body.credits !== undefined ||
        body.creditsToDeduct !== undefined ||
        body.deductCredits !== undefined ||
        body.creditAmount !== undefined ||
        body.attachment !== undefined ||
        body.pdfUrl !== undefined ||
        body.documentUrl !== undefined
      ) {
        res.status(400).json({
          error:
            'Client-submitted phone overrides, credit amounts, or attachments are not permitted for direct WhatsApp messages.',
        });
        return;
      }

      const memberId = typeof body.memberId === 'string' ? body.memberId.trim() : '';
      const messageType = typeof body.messageType === 'string' ? body.messageType.trim() : '';
      const messageText = typeof body.messageText === 'string' ? body.messageText : '';

      if (!memberId) {
        res.status(400).json({ error: 'Member ID is required.' });
        return;
      }

      const result = store.prepareDirectWhatsAppSession({
        gymId: req.params.gymId,
        memberId,
        messageType: messageType as DirectWhatsAppMessageType,
        messageText,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.status(201).json(result);
    }
  );

  router.post(
    '/gym/:gymId/whatsapp/direct/:draftId/confirm',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      // Strictly reject any client-supplied credit deduction amount
      if (
        body.credits !== undefined ||
        body.creditsToDeduct !== undefined ||
        body.creditAmount !== undefined ||
        body.deductCredits !== undefined ||
        body.cost !== undefined
      ) {
        res.status(400).json({
          error: 'Credit deduction is enforced strictly on the server (5 credits per sent message).',
        });
        return;
      }

      const idempotencyKey =
        typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : undefined;

      const result = store.confirmDirectWhatsAppSent({
        gymId: req.params.gymId,
        draftId: req.params.draftId,
        idempotencyKey,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/gym/:gymId/whatsapp/direct/:draftId/cancel',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req, res) => {
      const result = store.cancelDirectWhatsAppSession({
        gymId: req.params.gymId,
        draftId: req.params.draftId,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  // Official Meta WhatsApp Cloud API Webhook Verification & Delivery Status Updates
  router.get('/webhooks/whatsapp', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const expectedToken = (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? '').trim();

    if (
      mode === 'subscribe' &&
      expectedToken &&
      typeof token === 'string' &&
      token === expectedToken &&
      typeof challenge === 'string'
    ) {
      res.status(200).type('text/plain').send(challenge);
      return;
    }
    res.status(403).json({ error: 'Webhook verification failed.' });
  });

  router.post('/webhooks/whatsapp', (req, res) => {
    const appSecret = (process.env.WHATSAPP_APP_SECRET ?? '').trim();
    if (!appSecret) {
      res.status(503).json({
        error: 'WhatsApp webhook app secret is not configured on this server.',
      });
      return;
    }
    const signature = req.header('x-hub-signature-256');
    const rawBody =
      (req as express.Request & { rawBody?: Buffer }).rawBody ??
      Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');

    if (!verifyWhatsAppWebhookSignature({ rawBody, signatureHeader: signature, appSecret })) {
      res.status(401).json({ error: 'Invalid WhatsApp webhook signature.' });
      return;
    }

    const result = store.applyWhatsAppWebhookPayload(req.body);
    res.status(200).json({ ok: true, ...result });
  });

  // ==================== MODULE 5: AUTOMATIC BACKUP & CONTROLLED RECOVERY ====================
  router.get(
    '/gym/:gymId/backups',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('backup_management'),
    (req, res) => {
      const overview = store.getGymBackupsOverview(req.params.gymId);
      res.json(overview);
    }
  );

  router.patch(
    '/gym/:gymId/backups/policy',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('backup_management'),
    (req: AuthenticatedRequest, res) => {
      const policy = store.updateGymBackupPolicy(
        req.params.gymId,
        req.body ?? {},
        req.sessionUser!
      );
      res.json({ policy });
    }
  );

  router.post(
    '/gym/:gymId/backups/run',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('backup_management'),
    (req: AuthenticatedRequest, res) => {
      const result = store.createGymBackupSnapshot({
        gymId: req.params.gymId,
        trigger: 'MANUAL',
        actorUserId: req.sessionUser!.id,
        actorName: req.sessionUser!.name,
        actorRole: req.sessionUser!.role,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.status(201).json(result);
    }
  );

  router.get(
    '/gym/:gymId/backups/:backupId/verify',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('backup_management'),
    (req, res) => {
      const verification = store.verifyGymBackup(req.params.gymId, req.params.backupId);
      if (!verification.found) {
        res.status(404).json({ error: verification.reason ?? 'Backup not found.' });
        return;
      }
      res.json(verification);
    }
  );

  router.get(
    '/gym/:gymId/backups/:backupId/export',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('backup_management'),
    (req, res) => {
      const envelope = store.exportGymBackupPayload(req.params.gymId, req.params.backupId);
      if (!envelope) {
        res.status(404).json({ error: 'Verified backup snapshot not found.' });
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="gymflow-backup-${req.params.gymId}-${req.params.backupId}.json"`
      );
      res.send(JSON.stringify(envelope, null, 2));
    }
  );

  router.post(
    '/gym/:gymId/backups/:backupId/restore-preview',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('backup_management'),
    (req, res) => {
      const preview = store.previewGymBackupRestore(req.params.gymId, req.params.backupId);
      if (!preview) {
        res.status(404).json({ error: 'Backup not found.' });
        return;
      }
      res.json({ preview });
    }
  );

  router.post(
    '/gym/:gymId/backups/:backupId/restore',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    requireGymFeature('backup_management'),
    (req: AuthenticatedRequest, res) => {
      const confirmationText =
        typeof req.body?.confirmationText === 'string' ? req.body.confirmationText : '';
      const result = store.executeGymBackupRestore({
        gymId: req.params.gymId,
        backupId: req.params.backupId,
        confirmationText,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  // ==================== PART 5: REPORTS PACK ADMIN CONTROLS ====================
  router.get(
    '/platform/reports-pack/config',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (_req, res) => {
      res.json({ config: store.getReportsPackConfig() });
    }
  );

  router.patch(
    '/platform/reports-pack/config',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const rawPrice = req.body?.priceMinor;
      const priceMinor =
        rawPrice === null || rawPrice === '' || rawPrice === undefined
          ? null
          : Number(rawPrice);
      const result = store.updateReportsPackConfig({
        priceMinor,
        billingNote:
          typeof req.body?.billingNote === 'string'
            ? req.body.billingNote
            : undefined,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  router.patch(
    '/platform/gyms/:gymId/reports-pack',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      if (typeof req.body?.enabled !== 'boolean') {
        res.status(400).json({ error: 'enabled boolean field is required.' });
        return;
      }
      const result = store.setGymReportsPackAccess({
        gymId: req.params.gymId,
        enabled: req.body.enabled,
        actor: req.sessionUser!,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  // ==================== PART 5: SUPPORT TICKETS (GYM OWNER) ====================
  router.get(
    '/gym/:gymId/support/tickets',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req, res) => {
      const gymId = req.params.gymId;
      const status =
        typeof req.query.status === 'string' ? req.query.status : 'ALL';
      const search =
        typeof req.query.search === 'string' ? req.query.search : '';
      const page = Number(req.query.page) || 1;
      const pageSize = Number(req.query.pageSize) || 20;

      res.json(
        store.listGymSupportTickets({
          gymId,
          status,
          search,
          page,
          pageSize,
        })
      );
    }
  );

  router.post(
    '/gym/:gymId/support/tickets',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        res.status(400).json({
          error:
            'Invalid support ticket payload. Please provide category, subject, and description.',
        });
        return;
      }
      const result = store.createSupportTicket({
        gymId: req.params.gymId,
        actor: req.sessionUser!,
        category: String(req.body?.category ?? ''),
        subject: String(req.body?.subject ?? ''),
        description: String(req.body?.description ?? ''),
        idempotencyKey:
          typeof req.body?.idempotencyKey === 'string'
            ? req.body.idempotencyKey
            : undefined,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.status(result.duplicate ? 200 : 201).json(result);
    }
  );

  router.get(
    '/gym/:gymId/support/tickets/:ticketId',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req, res) => {
      const ticket = store.getSupportTicketById(req.params.ticketId);
      if (!ticket || ticket.gymId !== req.params.gymId) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }
      res.json({ ticket });
    }
  );

  router.post(
    '/gym/:gymId/support/tickets/:ticketId/replies',
    requireAuth,
    requireRoles('GYM_OWNER', 'SUPER_ADMIN'),
    requireGymAccess(),
    (req: AuthenticatedRequest, res) => {
      const existing = store.getSupportTicketById(req.params.ticketId);
      if (!existing || existing.gymId !== req.params.gymId) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }
      if (
        (req.body?.status !== undefined || req.body?.nextStatus !== undefined) &&
        req.sessionUser!.role !== 'SUPER_ADMIN'
      ) {
        res.status(403).json({
          error: 'Only Super Admin can change support ticket status.',
        });
        return;
      }
      const result = store.replyToSupportTicket({
        ticketId: existing.id,
        actor: req.sessionUser!,
        body: String(req.body?.body ?? ''),
        idempotencyKey:
          typeof req.body?.idempotencyKey === 'string'
            ? req.body.idempotencyKey
            : undefined,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.status(result.duplicate ? 200 : 201).json(result);
    }
  );

  // Explicit guard: Gym Owners cannot mutate ticket status on gym-scoped paths
  router.patch(
    '/gym/:gymId/support/tickets/:ticketId/status',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const existing = store.getSupportTicketById(req.params.ticketId);
      if (!existing || existing.gymId !== req.params.gymId) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }
      const result = store.updateSupportTicketStatus({
        ticketId: existing.id,
        actor: req.sessionUser!,
        status: String(req.body?.status ?? ''),
        assignedToName:
          typeof req.body?.assignedToName === 'string'
            ? req.body.assignedToName
            : undefined,
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  // ==================== PART 5: SUPPORT TICKETS (SUPER ADMIN) ====================
  router.get(
    '/platform/support/tickets',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req, res) => {
      const status =
        typeof req.query.status === 'string' ? req.query.status : 'ALL';
      const search =
        typeof req.query.search === 'string' ? req.query.search : '';
      const gymId =
        typeof req.query.gymId === 'string' ? req.query.gymId : undefined;
      const page = Number(req.query.page) || 1;
      const pageSize = Number(req.query.pageSize) || 20;

      res.json(
        store.listAllSupportTickets({
          status,
          search,
          gymId,
          page,
          pageSize,
        })
      );
    }
  );

  router.get(
    '/platform/support/tickets/:ticketId',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req, res) => {
      const ticket = store.getSupportTicketById(req.params.ticketId);
      if (!ticket) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }
      res.json({ ticket });
    }
  );

  router.post(
    '/platform/support/tickets/:ticketId/replies',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const result = store.replyToSupportTicket({
        ticketId: req.params.ticketId,
        actor: req.sessionUser!,
        body: String(req.body?.body ?? ''),
        idempotencyKey:
          typeof req.body?.idempotencyKey === 'string'
            ? req.body.idempotencyKey
            : undefined,
        nextStatus:
          typeof req.body?.nextStatus === 'string' && req.body.nextStatus.trim()
            ? (req.body.nextStatus.trim() as never)
            : undefined,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.status(result.duplicate ? 200 : 201).json(result);
    }
  );

  router.patch(
    '/platform/support/tickets/:ticketId/status',
    requireAuth,
    requireRoles('SUPER_ADMIN'),
    (req: AuthenticatedRequest, res) => {
      const result = store.updateSupportTicketStatus({
        ticketId: req.params.ticketId,
        actor: req.sessionUser!,
        status: String(req.body?.status ?? ''),
        assignedToName:
          typeof req.body?.assignedToName === 'string'
            ? req.body.assignedToName
            : undefined,
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
      });
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  // Ensure any synchronous or asynchronous route error forwarded via next(err)
  // atomically rolls back uncommitted mutations and releases the persistence mutex (F12).
  router.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      const cleanup = res.locals.__gymflowRollbackAndRelease as
        | (() => void)
        | undefined;
      cleanup?.();
      next(err);
    }
  );

  return router;
}

export function apiJsonErrorHandler(
  err: unknown,
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const bodyParserErr = err as {
    status?: number;
    statusCode?: number;
    type?: string;
  };
  if (
    req.path.startsWith('/api') &&
    (bodyParserErr?.type === 'entity.parse.failed' ||
      (err instanceof SyntaxError &&
        (bodyParserErr?.status === 400 || bodyParserErr?.statusCode === 400)))
  ) {
    res.status(400).json({
      error: 'Invalid request payload format. Expected a valid JSON object.',
      code: 'INVALID_JSON_PAYLOAD',
    });
    return;
  }
  if (req.path.startsWith('/api') && bodyParserErr?.type === 'entity.too.large') {
    res.status(413).json({
      error: 'Request payload is too large.',
      code: 'PAYLOAD_TOO_LARGE',
    });
    return;
  }
  next(err);
}

