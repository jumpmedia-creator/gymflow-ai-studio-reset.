import {
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut,
  type Auth,
  type ConfirmationResult,
} from 'firebase/auth';
import type { AuthSessionUser } from '../types/saas';
import {
  apiFetch,
  ApiError,
  registerFirebaseIdTokenProvider,
} from '../utils/apiClient';
import { normalizePhoneToE164 } from '../utils/phoneUtils';
import {
  getFirebaseAuth,
  getFirebaseConfigurationDiagnostics,
  isFirebaseConfigured,
} from './firebaseClient';

/**
 * Shared Firebase Authentication client service for GymFlow:
 * - Super Admin: Firebase Phone OTP -> `POST /api/auth/admin/firebase-session` (fixed authorized phone).
 * - Gym Owner:   Firebase Phone OTP -> `POST /api/auth/owner/firebase-session`.
 * - Gym Staff:   Firebase Phone OTP -> `POST /api/auth/staff/firebase-session`.
 * - Gym Member:  Firebase Phone OTP -> `POST /api/auth/member/firebase-session`.
 * - Returning:   `POST /api/auth/firebase-session/restore` (restores persisted Firebase session).
 *
 * Uses the single FirebaseApp & Auth singleton from `src/services/firebaseClient.ts`
 * with `browserLocalPersistence`.
 */

export { getFirebaseConfigurationDiagnostics };

export function isFirebasePhoneAuthConfigured(): boolean {
  return isFirebaseConfigured();
}

let activeRecaptcha: RecaptchaVerifier | null = null;
let activeRecaptchaContainerId: string | null = null;
let activeRecaptchaElement: HTMLElement | null = null;
let tokenProviderRegistered = false;

function ensureFirebaseTokenProviderRegistered(): void {
  if (tokenProviderRegistered || !isFirebaseConfigured()) return;
  tokenProviderRegistered = true;
  registerFirebaseIdTokenProvider(async () => {
    if (!isFirebaseConfigured()) return null;
    try {
      const auth = getFirebaseAuth();
      const user = auth.currentUser;
      if (!user) return null;
      return await user.getIdToken();
    } catch {
      return null;
    }
  });
}

function getFirebaseOwnerAuth(): Auth {
  ensureFirebaseTokenProviderRegistered();
  return getFirebaseAuth();
}

export function clearOwnerRecaptcha(): void {
  const containerId = activeRecaptchaContainerId;
  const trackedEl = activeRecaptchaElement;

  if (activeRecaptcha) {
    try {
      activeRecaptcha.clear();
    } catch {
      // Ignore cleanup errors if container already unmounted
    }
    activeRecaptcha = null;
    activeRecaptchaContainerId = null;
    activeRecaptchaElement = null;
  }

  // Clear any residual reCAPTCHA DOM nodes so subsequent renders never throw
  // "reCAPTCHA has already been rendered in this element".
  if (typeof document !== 'undefined') {
    const liveEl = containerId ? document.getElementById(containerId) : null;
    if (liveEl) {
      liveEl.innerHTML = '';
    }
    if (trackedEl && trackedEl !== liveEl) {
      trackedEl.innerHTML = '';
    }
  }
}

function getOrCreateRecaptchaVerifier(
  auth: Auth,
  containerId: string
): RecaptchaVerifier {
  const containerEl =
    typeof document !== 'undefined'
      ? document.getElementById(containerId)
      : null;

  if (!containerEl) {
    const missingErr = new Error('reCAPTCHA container element is not mounted.');
    (missingErr as Error & { code?: string }).code = 'auth/captcha-check-failed';
    throw missingErr;
  }

  if (
    activeRecaptcha &&
    activeRecaptchaContainerId === containerId &&
    activeRecaptchaElement === containerEl &&
    containerEl.isConnected
  ) {
    return activeRecaptcha;
  }

  clearOwnerRecaptcha();
  containerEl.innerHTML = '';

  const verifier = new RecaptchaVerifier(auth, containerEl, {
    size: 'invisible',
    'expired-callback': () => {
      clearOwnerRecaptcha();
    },
    'error-callback': () => {
      clearOwnerRecaptcha();
    },
  });
  activeRecaptcha = verifier;
  activeRecaptchaContainerId = containerId;
  activeRecaptchaElement = containerEl;
  return verifier;
}

export function mapFirebaseAuthError(err: unknown): string {
  const rawCode =
    err instanceof ApiError
      ? err.code ?? `HTTP_${err.status}`
      : typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
  const rawMessage =
    err instanceof Error ? err.message : typeof err === 'string' ? err : '';

  const diagnostics = getFirebaseConfigurationDiagnostics();

  if (import.meta.env?.DEV) {
    console.warn('[FirebaseAuth] Error details:', {
      code: rawCode || 'UNKNOWN',
      message: rawMessage,
      status: err instanceof ApiError ? err.status : undefined,
      config: diagnostics,
    });
  }

  if (err instanceof ApiError) {
    switch (err.code) {
      case 'NETWORK_ERROR':
        return 'Unable to connect to the GymFlow backend server. Please check your internet connection and try again.';
      case 'REQUEST_TIMEOUT':
        return 'The authentication request timed out. Please try again.';
      case 'INVALID_JSON_RESPONSE':
        return 'Authentication service returned an invalid response. Please refresh and try again.';
      case 'ADMIN_PASSWORD_AUTH_RETIRED':
        return 'Super Admin password login has been retired. Please sign in using Firebase Phone OTP.';
      case 'UNAUTHORIZED_ADMIN_PHONE':
        return 'Authenticated phone number does not match the authorized Super Admin account.';
      case 'SUPER_ADMIN_ACCOUNT_NOT_FOUND':
        return 'Authorized Super Admin account was not found.';
      case 'ACCOUNT_INACTIVE':
        return 'This Super Admin account is inactive.';
      case 'UID_ALREADY_LINKED':
        return 'This Firebase identity is already associated with another account and cannot access the Super Admin Console.';
      case 'UID_CONFLICT':
        return 'Unauthorized Firebase identity for Super Admin access.';
      case 'UNSUPPORTED_AUTH_PROVIDER':
        return 'Unsupported authentication provider. Please sign in using Firebase Phone OTP.';
      case 'OTP_DISPATCH_UNCONFIGURED':
        return (
          err.message ||
          'Server OTP dispatch is not configured for this environment yet.'
        );
      case 'CAPTCHA_CHECK_FAILED':
        return 'Verification check failed. Please retry sending the OTP.';
      case 'INVALID_VERIFICATION_CODE':
        return 'The OTP code you entered is incorrect. Please check the SMS and try again.';
      case 'OTP_SESSION_EXPIRED':
        return 'This OTP has expired. Please request a new verification code.';
      case 'PHONE_AUTH_DISABLED':
        return 'Phone Authentication is not enabled in Firebase Console for gymflow-saas-prod.';
      case 'SMS_REGION_BLOCKED':
        return 'SMS delivery is blocked for this region by Firebase SMS Region Policy.';
      case 'TOO_MANY_REQUESTS':
        return err.message || 'Too many attempts. Please try again later.';
      case 'OTP_SEND_FAILED':
        return err.message || 'Unable to send OTP right now. Please retry.';
      case 'OTP_VERIFY_FAILED':
        return err.message || 'Unable to verify the OTP code. Please try again.';
      case 'FIREBASE_ADMIN_NOT_CONFIGURED':
      case 'FIREBASE_AUTH_UNCONFIGURED':
        return (
          err.message ||
          'Firebase Admin is not initialized on the server for gymflow-saas-prod.'
        );
      case 'FIREBASE_ADMIN_PERMISSION_DENIED':
        return 'Firebase Admin permissions are unavailable right now. Please contact your platform administrator.';
      case 'TOKEN_EXPIRED':
      case 'TOKEN_REVOKED':
      case 'INVALID_FIREBASE_TOKEN':
        return (
          err.message ||
          'Your Firebase authentication token is invalid, expired, or revoked. Please sign in again.'
        );
      case 'UNAUTHORIZED_ROLE':
      case 'FORBIDDEN':
      case 'SUPER_ADMIN_REQUIRED':
        return (
          err.message ||
          'Your account does not have permission to access this portal.'
        );
      case 'FIRESTORE_PERMISSION_DENIED':
        return 'Cloud Firestore denied access due to security rules. Please verify your role permissions.';
      default:
        return err.message;
    }
  }

  if (rawMessage === 'FIREBASE_NOT_CONFIGURED' || rawCode === 'auth/configuration-not-found') {
    return 'Firebase Authentication is not configured for this environment. Verify VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, and VITE_FIREBASE_APP_ID for gymflow-saas-prod.';
  }

  if (rawMessage === 'OTP_REQUEST_IN_PROGRESS') {
    return 'An OTP request is already in progress. Please wait a moment.';
  }

  switch (rawCode) {
    case 'auth/invalid-custom-token':
    case 'auth/custom-token-mismatch':
      return 'Firebase rejected the Super Admin custom authentication token. Verify that server Firebase Admin credentials belong to project gymflow-saas-prod.';
    case 'auth/id-token-expired':
    case 'auth/id-token-revoked':
    case 'auth/user-token-expired':
      return 'Your Firebase session has expired or been revoked. Please sign in again.';
    case 'permission-denied':
      return 'Cloud Firestore permission denied. Please verify Firestore security rules and your account role.';
    case 'auth/invalid-phone-number':
    case 'auth/missing-phone-number':
      return 'Invalid phone number. Please enter a valid phone number with country code.';
    case 'auth/invalid-verification-code':
      return 'The OTP code you entered is incorrect. Please check the SMS and try again.';
    case 'auth/code-expired':
    case 'auth/session-expired':
      return 'This OTP has expired. Please request a new verification code.';
    case 'auth/missing-verification-code':
      return 'Please enter the 6-digit verification code sent to your phone.';
    case 'auth/too-many-requests':
      return 'Too many attempts; try again later.';
    case 'auth/quota-exceeded':
      return 'OTP SMS quota exceeded. Please try again later.';
    case 'auth/billing-not-enabled':
      return 'Firebase SMS delivery requires the Blaze billing plan (or configure a test phone number in Firebase Console → Authentication → Sign-in method → Phone).';
    case 'auth/network-request-failed':
      return 'Check your internet connection and try again.';
    case 'auth/captcha-check-failed':
      return 'Verification failed; retry.';
    case 'auth/missing-app-credential':
    case 'auth/invalid-app-credential':
    case 'auth/app-check-token-is-invalid':
    case 'auth/invalid-app-verification-token':
    case 'auth/app-not-authorized':
      return 'App verification failed. Please refresh the page and retry.';
    case 'auth/operation-not-allowed': {
      if (/region|sms unable to be sent/i.test(rawMessage)) {
        const projectHint = diagnostics.projectId ? ` (${diagnostics.projectId})` : '';
        return `SMS delivery is blocked for this country/region by Firebase SMS Region Policy. Enable this region (e.g., India +91) in Firebase Console${projectHint} → Authentication → Settings → SMS region policy, or use a test phone number under Sign-in method → Phone.`;
      }
      return 'Phone Authentication is not enabled in Firebase Authentication. Enable Phone sign-in in Firebase Console → Authentication → Sign-in method.';
    }
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for Firebase Authentication. Add it under Firebase Console → Authentication → Settings → Authorized domains.';
    case 'auth/invalid-api-key':
      return 'Firebase authentication configuration is invalid. Please check your Firebase project settings.';
    case 'auth/web-storage-unsupported':
      return 'Browser storage is disabled. Please enable cookies/storage and try again.';
    case 'auth/user-disabled':
      return 'This authentication account has been disabled. Please contact your administrator.';
    case 'auth/internal-error':
      return 'Firebase authentication encountered an internal error. Please verify Firebase Auth settings and Authorized Domains in Firebase Console and try again.';
    default:
      if (rawCode && rawCode.startsWith('auth/')) {
        return `Authentication failed (${rawCode}). Please try again.`;
      }
      if (rawMessage && !rawMessage.includes('Cannot read properties')) {
        return rawMessage;
      }
      return 'Unable to complete authentication right now. Please try again.';
  }
}

export const mapFirebasePhoneAuthError = mapFirebaseAuthError;

export interface OwnerOtpSendResult {
  e164Phone: string;
  confirmationResult: ConfirmationResult;
}

export async function sendGymOwnerOtp(
  rawPhone: string,
  recaptchaContainerId: string
): Promise<OwnerOtpSendResult> {
  const normalized = normalizePhoneToE164(rawPhone);
  if (!normalized.valid) {
    throw new Error(normalized.error ?? 'Please enter a valid phone number.');
  }

  const auth = getFirebaseOwnerAuth();
  try {
    const recaptchaVerifier = getOrCreateRecaptchaVerifier(
      auth,
      recaptchaContainerId
    );
    const confirmationResult = await signInWithPhoneNumber(
      auth,
      normalized.e164,
      recaptchaVerifier
    );
    return {
      e164Phone: normalized.e164,
      confirmationResult,
    };
  } catch (err) {
    // Reset reCAPTCHA widget after failure so subsequent retries do not get stuck
    clearOwnerRecaptcha();
    throw err;
  }
}

export interface OwnerFirebaseSessionResponse {
  token: string;
  user: AuthSessionUser;
  firstLoginLinked: boolean;
}

export async function verifyGymOwnerOtpAndCreateSession(
  confirmationResult: ConfirmationResult,
  otpCode: string
): Promise<OwnerFirebaseSessionResponse> {
  const cleanOtp = otpCode.replace(/\D/g, '');
  if (!/^\d{6}$/.test(cleanOtp)) {
    throw new Error('Please enter a valid 6-digit verification code.');
  }

  const credential = await confirmationResult.confirm(cleanOtp);
  const idToken = await credential.user.getIdToken(true);

  try {
    return await apiFetch<OwnerFirebaseSessionResponse>(
      '/api/auth/owner/firebase-session',
      {
        method: 'POST',
        body: { idToken },
      }
    );
  } catch (err) {
    // Sign out the client Firebase Auth session if backend authorization/tenant checks reject it
    await signOutFirebaseOwner();
    throw err;
  }
}

export interface MemberOtpSendResult {
  e164Phone: string;
  confirmationResult: ConfirmationResult;
}

export async function sendMemberOtp(
  rawPhone: string,
  recaptchaContainerId: string,
  defaultCountryCode = '+91'
): Promise<MemberOtpSendResult> {
  const normalized = normalizePhoneToE164(rawPhone, defaultCountryCode);
  if (!normalized.valid) {
    throw new Error(normalized.error ?? 'Please enter a valid phone number.');
  }

  const auth = getFirebaseOwnerAuth();
  try {
    const recaptchaVerifier = getOrCreateRecaptchaVerifier(
      auth,
      recaptchaContainerId
    );
    const confirmationResult = await signInWithPhoneNumber(
      auth,
      normalized.e164,
      recaptchaVerifier
    );
    return {
      e164Phone: normalized.e164,
      confirmationResult,
    };
  } catch (err) {
    clearOwnerRecaptcha();
    throw err;
  }
}

export interface MemberFirebaseSessionResponse {
  token: string;
  user: AuthSessionUser;
  firstLoginLinked: boolean;
}

export async function verifyMemberOtpAndCreateSession(
  confirmationResult: ConfirmationResult,
  otpCode: string
): Promise<MemberFirebaseSessionResponse> {
  const cleanOtp = otpCode.replace(/\D/g, '');
  if (!/^\d{6}$/.test(cleanOtp)) {
    throw new Error('Please enter a valid 6-digit verification code.');
  }

  const credential = await confirmationResult.confirm(cleanOtp);
  const idToken = await credential.user.getIdToken(true);

  try {
    return await apiFetch<MemberFirebaseSessionResponse>(
      '/api/auth/member/firebase-session',
      {
        method: 'POST',
        body: { idToken },
      }
    );
  } catch (err) {
    // Sign out client Firebase Auth session if backend rejects (unregistered, inactive, or wrong role)
    await signOutFirebaseOwner();
    throw err;
  }
}

export interface StaffOtpSendResult {
  e164Phone: string;
  confirmationResult: ConfirmationResult;
}

export interface StaffFirebaseSessionResponse {
  token: string;
  user: AuthSessionUser;
  firstLoginLinked: boolean;
}

export async function sendStaffOtp(
  rawPhone: string,
  recaptchaContainerId: string
): Promise<StaffOtpSendResult> {
  const normalized = normalizePhoneToE164(rawPhone, '+91');
  if (!normalized.valid || !/^\+91[6-9]\d{9}$/.test(normalized.e164)) {
    throw new Error(
      'Enter a valid 10-digit Indian mobile number with +91 (e.g. +91 98450 99881).'
    );
  }

  const auth = getFirebaseOwnerAuth();
  try {
    const recaptchaVerifier = getOrCreateRecaptchaVerifier(
      auth,
      recaptchaContainerId
    );
    const confirmationResult = await signInWithPhoneNumber(
      auth,
      normalized.e164,
      recaptchaVerifier
    );
    return {
      e164Phone: normalized.e164,
      confirmationResult,
    };
  } catch (err) {
    clearOwnerRecaptcha();
    throw err;
  }
}

export async function verifyStaffOtpAndCreateSession(
  confirmationResult: ConfirmationResult,
  otpCode: string
): Promise<StaffFirebaseSessionResponse> {
  const cleanOtp = otpCode.replace(/\D/g, '');
  if (!/^\d{6}$/.test(cleanOtp)) {
    throw new Error('Please enter a valid 6-digit verification code.');
  }

  const credential = await confirmationResult.confirm(cleanOtp);
  const idToken = await credential.user.getIdToken(true);

  try {
    return await apiFetch<StaffFirebaseSessionResponse>(
      '/api/auth/staff/firebase-session',
      {
        method: 'POST',
        body: { idToken },
      }
    );
  } catch (err) {
    await signOutFirebaseOwner();
    throw err;
  }
}

/**
 * Restores a returning Firebase Phone Auth session (Member, Staff, or Gym Owner) seamlessly
 * when their persisted Firebase Auth session is still valid, avoiding repeated daily OTP prompts.
 */
export async function restoreFirebasePhoneSession(): Promise<OwnerFirebaseSessionResponse | null> {
  if (!isFirebasePhoneAuthConfigured()) {
    return null;
  }

  try {
    const auth = getFirebaseOwnerAuth();
    await auth.authStateReady();
    const currentUser = auth.currentUser;
    if (!currentUser) {
      return null;
    }

    const idToken = await currentUser.getIdToken();
    return await apiFetch<OwnerFirebaseSessionResponse>(
      '/api/auth/firebase-session/restore',
      {
        method: 'POST',
        body: { idToken },
      }
    );
  } catch {
    await signOutFirebaseOwner();
    return null;
  }
}

/**
 * Restores a returning Gym Owner session seamlessly if their persisted Firebase Auth
 * session is still valid, avoiding repeated daily OTP prompts.
 */
export async function restoreOwnerSessionFromFirebase(): Promise<OwnerFirebaseSessionResponse | null> {
  if (!isFirebasePhoneAuthConfigured()) {
    return null;
  }

  try {
    const auth = getFirebaseOwnerAuth();
    await auth.authStateReady();
    const currentUser = auth.currentUser;
    if (!currentUser) {
      return null;
    }

    const idToken = await currentUser.getIdToken();
    return await apiFetch<OwnerFirebaseSessionResponse>(
      '/api/auth/owner/firebase-session',
      {
        method: 'POST',
        body: { idToken },
      }
    );
  } catch {
    await signOutFirebaseOwner();
    return null;
  }
}

export interface SuperAdminAuthConfig {
  authMethod: 'FIREBASE_PHONE_OTP';
  otpEnabled: boolean;
  uidLinked?: boolean;
  firebaseAdminConfigured: boolean;
  firebaseAdminInitialized: boolean;
  firebaseSdkInitialized: boolean;
  firebaseLiveVerified: boolean;
  firebaseAdminState:
    | 'initialized'
    | 'not-initialized'
    | 'token-signing-unavailable';
  firebaseProjectId: string | null;
  environment:
    | 'cloud-run'
    | 'ai-studio-preview'
    | 'gcp-managed'
    | 'local-development';
  readinessStatus:
    | 'ready'
    | 'pending-password-provisioning'
    | 'firebase-admin-not-initialized'
    | 'token-signing-unavailable'
    | 'preview-not-ready';
}

export interface SuperAdminFirebaseSessionResponse {
  token: string;
  user: AuthSessionUser;
  firstLoginLinked: boolean;
}

export interface SuperAdminOtpSendResult {
  sessionInfo: string;
}

export interface PlatformFirebaseStatusResponse {
  firebaseAdminInitialized: boolean;
  firebaseProjectId: string | null;
  credentialMode: string;
  customTokenSigningAvailable: boolean;
  environment: string;
  readinessStatus: string;
  firebaseAdminState: string;
  projectId: string | null;
  storageBucket: string | null;
  adminSdkConfigured: boolean;
  credentialSource: string;
  authReady: boolean;
  firestoreReady: boolean;
  storageReady: boolean;
  firestoreHydrated: boolean;
  missingReason: string | null;
  superAdminAuth: {
    mode: string;
    otpEnabled: boolean;
    uidLinked?: boolean;
    authorizedPhoneConfigured?: boolean;
  };
  collections: {
    root: string[];
    gymSubcollections: string[];
  };
}

export async function fetchSuperAdminAuthConfig(): Promise<SuperAdminAuthConfig> {
  return apiFetch<SuperAdminAuthConfig>('/api/auth/admin/config', {
    method: 'GET',
  });
}

export async function fetchPlatformFirebaseStatus(): Promise<PlatformFirebaseStatusResponse> {
  return apiFetch<PlatformFirebaseStatusResponse>('/api/platform/firebase-status', {
    method: 'GET',
  });
}

export interface SuperAdminRecaptchaVerifierLike {
  render?: () => Promise<number>;
  verify: () => Promise<string>;
  clear: () => void;
}

export interface SuperAdminRecaptchaTestHooks {
  getAuth?: () => Auth;
  createVerifier?: (
    auth: Auth,
    containerEl: HTMLElement,
    params: {
      size: 'invisible';
      'expired-callback': () => void;
      'error-callback': () => void;
    }
  ) => SuperAdminRecaptchaVerifierLike;
  resetWidget?: (widgetId: number) => void;
  sendOtpRequest?: (recaptchaToken: string) => Promise<{ ok: boolean; sessionInfo: string }>;
}

let activeSuperAdminRecaptcha: SuperAdminRecaptchaVerifierLike | null = null;
let activeSuperAdminContainerId: string | null = null;
let activeSuperAdminContainerEl: HTMLElement | null = null;
let activeSuperAdminSlotEl: HTMLElement | null = null;
let activeSuperAdminWidgetId: number | null = null;
let superAdminVerifierExecuted = false;
let superAdminOtpInFlight = false;
let superAdminRecaptchaTestHooks: SuperAdminRecaptchaTestHooks | null = null;

export function setSuperAdminRecaptchaTestHooksForTests(
  hooks: SuperAdminRecaptchaTestHooks | null
): void {
  superAdminRecaptchaTestHooks = hooks;
}

export function getSuperAdminRecaptchaStateForTests(): {
  hasActiveVerifier: boolean;
  containerId: string | null;
  widgetId: number | null;
  executed: boolean;
  inFlight: boolean;
} {
  return {
    hasActiveVerifier: activeSuperAdminRecaptcha !== null,
    containerId: activeSuperAdminContainerId,
    widgetId: activeSuperAdminWidgetId,
    executed: superAdminVerifierExecuted,
    inFlight: superAdminOtpInFlight,
  };
}

function isVerifierInvalidationError(err: unknown): boolean {
  const rawCode =
    err instanceof ApiError
      ? err.code ?? ''
      : typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
  const rawMessage =
    err instanceof Error ? err.message : typeof err === 'string' ? err : '';

  if (
    rawCode === 'CAPTCHA_CHECK_FAILED' ||
    rawCode === 'auth/captcha-check-failed' ||
    rawCode === 'auth/invalid-app-credential' ||
    rawCode === 'auth/missing-app-credential' ||
    rawCode === 'auth/internal-error'
  ) {
    return true;
  }

  return /already been rendered|recaptcha.*(removed|expired|destroyed|invalid)|container element is not mounted/i.test(
    rawMessage
  );
}

function isAlreadyRenderedError(err: unknown): boolean {
  const rawMessage =
    err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return /already been rendered|has been removed|destroyed/i.test(rawMessage);
}

function resetRenderedSuperAdminWidget(): void {
  if (!superAdminVerifierExecuted || activeSuperAdminWidgetId === null) {
    return;
  }
  const widgetId = activeSuperAdminWidgetId;
  try {
    if (superAdminRecaptchaTestHooks?.resetWidget) {
      superAdminRecaptchaTestHooks.resetWidget(widgetId);
      return;
    }
    const grecaptcha = (
      globalThis as { grecaptcha?: { reset?: (id: number) => void } }
    ).grecaptcha;
    if (grecaptcha && typeof grecaptcha.reset === 'function') {
      grecaptcha.reset(widgetId);
    }
  } catch {
    // If resetting the widget throws, let verify() decide or recover cleanly once
  }
}

/**
 * Safely clears and detaches the active Super Admin RecaptchaVerifier and removes
 * its dedicated inner slot node so any future verifier always renders into a fresh
 * DOM element (preventing "reCAPTCHA has already been rendered in this element").
 */
export function clearSuperAdminRecaptcha(): void {
  const verifier = activeSuperAdminRecaptcha;
  const slotEl = activeSuperAdminSlotEl;
  const containerId = activeSuperAdminContainerId;
  const trackedContainerEl = activeSuperAdminContainerEl;

  activeSuperAdminRecaptcha = null;
  activeSuperAdminContainerId = null;
  activeSuperAdminContainerEl = null;
  activeSuperAdminSlotEl = null;
  activeSuperAdminWidgetId = null;
  superAdminVerifierExecuted = false;

  if (verifier) {
    try {
      verifier.clear();
    } catch {
      // Ignore cleanup errors if container already unmounted
    }
  }

  if (slotEl) {
    try {
      slotEl.remove();
    } catch {
      // Ignore DOM removal errors
    }
  }

  if (typeof document !== 'undefined') {
    const liveEl = containerId ? document.getElementById(containerId) : null;
    if (liveEl) {
      liveEl.innerHTML = '';
    }
    if (trackedContainerEl && trackedContainerEl !== liveEl) {
      trackedContainerEl.innerHTML = '';
    }
  }
}

function getOrCreateSuperAdminRecaptchaVerifier(
  auth: Auth,
  containerId: string
): SuperAdminRecaptchaVerifierLike {
  const containerEl =
    typeof document !== 'undefined'
      ? document.getElementById(containerId)
      : null;

  if (!containerEl) {
    const missingErr = new Error('reCAPTCHA container element is not mounted.');
    (missingErr as Error & { code?: string }).code = 'auth/captcha-check-failed';
    throw missingErr;
  }

  // Reuse the exact existing active verifier while its container and slot remain connected
  if (
    activeSuperAdminRecaptcha &&
    activeSuperAdminContainerId === containerId &&
    activeSuperAdminContainerEl === containerEl &&
    activeSuperAdminSlotEl &&
    containerEl.isConnected &&
    activeSuperAdminSlotEl.isConnected
  ) {
    return activeSuperAdminRecaptcha;
  }

  clearSuperAdminRecaptcha();
  containerEl.innerHTML = '';

  // Always mount each newly created RecaptchaVerifier into a brand-new child slot
  // element so Google's reCAPTCHA widget registry never sees a previously rendered node.
  const slotEl = document.createElement('div');
  slotEl.setAttribute('data-recaptcha-slot', 'super-admin');
  containerEl.appendChild(slotEl);

  const createVerifier =
    superAdminRecaptchaTestHooks?.createVerifier ??
    ((a, el, params) => new RecaptchaVerifier(a, el, params));

  let createdVerifier: SuperAdminRecaptchaVerifierLike | null = null;
  const cleanupIfCurrent = () => {
    if (activeSuperAdminRecaptcha === createdVerifier) {
      clearSuperAdminRecaptcha();
    }
  };

  createdVerifier = createVerifier(auth, slotEl, {
    size: 'invisible',
    'expired-callback': cleanupIfCurrent,
    'error-callback': cleanupIfCurrent,
  });

  activeSuperAdminRecaptcha = createdVerifier;
  activeSuperAdminContainerId = containerId;
  activeSuperAdminContainerEl = containerEl;
  activeSuperAdminSlotEl = slotEl;
  activeSuperAdminWidgetId = null;
  superAdminVerifierExecuted = false;
  return createdVerifier;
}

async function obtainSuperAdminRecaptchaToken(
  auth: Auth,
  recaptchaContainerId: string
): Promise<string> {
  const attemptVerify = async (): Promise<string> => {
    const verifier = getOrCreateSuperAdminRecaptchaVerifier(
      auth,
      recaptchaContainerId
    );
    if (activeSuperAdminWidgetId === null && typeof verifier.render === 'function') {
      const widgetId = await verifier.render();
      if (typeof widgetId === 'number' && Number.isFinite(widgetId)) {
        activeSuperAdminWidgetId = widgetId;
      }
    } else {
      resetRenderedSuperAdminWidget();
    }
    const token = await verifier.verify();
    superAdminVerifierExecuted = true;
    return token;
  };

  try {
    return await attemptVerify();
  } catch (err) {
    if (isAlreadyRenderedError(err)) {
      // Single bounded recovery into a brand-new slot element if external DOM state invalidated the widget
      clearSuperAdminRecaptcha();
      return await attemptVerify();
    }
    throw err;
  }
}

/**
 * Requests a Firebase Phone OTP sent strictly to the privately configured backend
 * Super Admin phone number using the shared Firebase Auth singleton and a dedicated,
 * reused invisible RecaptchaVerifier. Never reads, sends, receives, or exposes any phone number.
 */
export async function sendSuperAdminOtp(
  recaptchaContainerId: string
): Promise<SuperAdminOtpSendResult> {
  if (superAdminOtpInFlight) {
    throw new Error('OTP_REQUEST_IN_PROGRESS');
  }

  superAdminOtpInFlight = true;
  try {
    const auth = superAdminRecaptchaTestHooks?.getAuth
      ? superAdminRecaptchaTestHooks.getAuth()
      : getFirebaseOwnerAuth();

    const recaptchaToken = await obtainSuperAdminRecaptchaToken(
      auth,
      recaptchaContainerId
    );

    const res = superAdminRecaptchaTestHooks?.sendOtpRequest
      ? await superAdminRecaptchaTestHooks.sendOtpRequest(recaptchaToken)
      : await apiFetch<{ ok: boolean; sessionInfo: string }>(
          '/api/auth/admin/send-otp',
          {
            method: 'POST',
            body: { recaptchaToken },
          }
        );

    if (!res?.sessionInfo) {
      throw new Error('Unable to start OTP verification. Please retry.');
    }
    return {
      sessionInfo: res.sessionInfo,
    };
  } catch (err) {
    // Only clear the verifier when the verifier/captcha itself became invalid.
    // Keep healthy verifiers alive across transient backend/network/rate-limit errors.
    if (isVerifierInvalidationError(err)) {
      clearSuperAdminRecaptcha();
    }
    throw err;
  } finally {
    superAdminOtpInFlight = false;
  }
}

/**
 * Verifies the 6-digit Firebase Phone OTP server-side via `POST /api/auth/admin/verify-otp`,
 * where the backend validates the resulting Firebase Phone ID token with Firebase Admin SDK
 * and establishes the Super Admin session cookie without exposing any phone number.
 */
export async function verifySuperAdminOtpAndCreateSession(
  sessionInfo: string,
  otpCode: string
): Promise<SuperAdminFirebaseSessionResponse> {
  const cleanSession = sessionInfo.trim();
  const cleanOtp = otpCode.replace(/\D/g, '');
  if (!cleanSession) {
    throw new Error('Your OTP session expired. Please request a new OTP.');
  }
  if (!/^\d{6}$/.test(cleanOtp)) {
    throw new Error('Please enter a valid 6-digit verification code.');
  }

  return apiFetch<SuperAdminFirebaseSessionResponse>(
    '/api/auth/admin/verify-otp',
    {
      method: 'POST',
      body: { sessionInfo: cleanSession, otp: cleanOtp },
    }
  );
}

export async function signOutFirebaseOwner(): Promise<void> {
  clearOwnerRecaptcha();
  clearSuperAdminRecaptcha();
  if (!isFirebaseConfigured()) return;
  try {
    await signOut(getFirebaseAuth());
  } catch {
    // Ignore sign-out errors during cleanup
  }
}
