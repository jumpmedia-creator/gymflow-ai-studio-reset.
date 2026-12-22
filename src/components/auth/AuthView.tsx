import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { ConfirmationResult } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  Phone,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type {
  AuthSessionUser,
  TenantPaymentRequiredInfo,
} from '../../types/saas';
import {
  clearOwnerRecaptcha,
  clearSuperAdminRecaptcha,
  fetchSuperAdminAuthConfig,
  isFirebasePhoneAuthConfigured,
  mapFirebaseAuthError,
  mapFirebasePhoneAuthError,
  sendGymOwnerOtp,
  sendMemberOtp,
  sendStaffOtp,
  sendSuperAdminOtp,
  verifyGymOwnerOtpAndCreateSession,
  verifyMemberOtpAndCreateSession,
  verifyStaffOtpAndCreateSession,
  verifySuperAdminOtpAndCreateSession,
  type SuperAdminAuthConfig,
} from '../../services/firebaseOwnerAuth';
import { ApiError } from '../../utils/apiClient';
import {
  maskE164Phone,
  normalizeIndianMobileNumber,
  normalizePhoneToE164,
} from '../../utils/phoneUtils';
import { GymFlowLogo } from '../GymFlowLogo';
import { PaymentRequiredScreen } from '../gym/PaymentRequiredScreen';

interface AuthViewProps {
  onAuthenticated: (token: string, user: AuthSessionUser) => void;
  initialAdminFlow?: boolean;
  initialSetupMode?: boolean;
  initialAdminConfig?: SuperAdminAuthConfig | null;
}

type StandardAuthTab = 'member' | 'staff' | 'owner';
type OwnerAuthStep = 'phone' | 'otp';
type StaffAuthStep = 'phone' | 'otp';
type MemberAuthStep = 'phone' | 'otp';
type AdminAuthStep = 'phone' | 'otp';

const ADMIN_RECAPTCHA_CONTAINER_ID = 'super-admin-firebase-recaptcha';
const OWNER_RECAPTCHA_CONTAINER_ID = 'gym-owner-firebase-recaptcha';
const STAFF_RECAPTCHA_CONTAINER_ID = 'gym-staff-firebase-recaptcha';
const MEMBER_RECAPTCHA_CONTAINER_ID = 'gym-member-firebase-recaptcha';
const ADMIN_OTP_RESEND_COOLDOWN_SEC = 30;
const OWNER_OTP_RESEND_COOLDOWN_SEC = 30;
const STAFF_OTP_RESEND_COOLDOWN_SEC = 30;
const MEMBER_OTP_RESEND_COOLDOWN_SEC = 30;

const COUNTRY_CODE_OPTIONS = [
  { code: '+91', label: 'IN +91' },
  { code: '+1', label: 'US +1' },
  { code: '+44', label: 'UK +44' },
  { code: '+971', label: 'AE +971' },
  { code: '+65', label: 'SG +65' },
  { code: '+61', label: 'AU +61' },
  { code: '+49', label: 'DE +49' },
  { code: '+33', label: 'FR +33' },
  { code: '+81', label: 'JP +81' },
  { code: '+64', label: 'NZ +64' },
];

function combineCountryCodeAndPhone(
  countryCode: string,
  localInput: string
): string {
  const trimmed = localInput.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('+') || trimmed.startsWith('00')) {
    return trimmed;
  }
  const digits = trimmed.replace(/[\s\-().]/g, '');
  if (!digits) return '';
  const ccDigits = countryCode.replace(/\D/g, '');
  if (
    countryCode === '+91' &&
    digits.length === 12 &&
    digits.startsWith(ccDigits)
  ) {
    return `+${digits}`;
  }
  const cleanLocal = digits.startsWith('0') ? digits.slice(1) : digits;
  return `${countryCode}${cleanLocal}`;
}

export function AuthView({
  onAuthenticated,
  initialAdminFlow = false,
  initialSetupMode = false,
  initialAdminConfig = null,
}: AuthViewProps) {
  // Member Login Phone + Firebase OTP state
  const [memberStep, setMemberStep] = useState<MemberAuthStep>('phone');
  const [memberCountryCode, setMemberCountryCode] = useState('+91');
  const [memberPhoneInput, setMemberPhoneInput] = useState('');
  const [memberNormalizedPhone, setMemberNormalizedPhone] = useState('');
  const [memberOtpCode, setMemberOtpCode] = useState('');
  const [memberConfirmation, setMemberConfirmation] =
    useState<ConfirmationResult | null>(null);
  const [memberBusy, setMemberBusy] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberInfo, setMemberInfo] = useState<string | null>(null);
  const [memberResendCooldown, setMemberResendCooldown] = useState(0);

  // Active standard login tab
  const [authTab, setAuthTab] = useState<StandardAuthTab>('member');

  // Staff Phone + Firebase OTP state
  const [staffStep, setStaffStep] = useState<StaffAuthStep>('phone');
  const [staffPhoneInput, setStaffPhoneInput] = useState('');
  const [staffNormalizedPhone, setStaffNormalizedPhone] = useState('');
  const [staffOtpCode, setStaffOtpCode] = useState('');
  const [staffConfirmation, setStaffConfirmation] =
    useState<ConfirmationResult | null>(null);
  const [staffBusy, setStaffBusy] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [staffInfo, setStaffInfo] = useState<string | null>(null);
  const [staffResendCooldown, setStaffResendCooldown] = useState(0);

  // Gym Owner Phone + Firebase OTP state (completely separate from demo Admin OTP)
  const [ownerStep, setOwnerStep] = useState<OwnerAuthStep>('phone');
  const [ownerPhoneInput, setOwnerPhoneInput] = useState('');
  const [ownerNormalizedPhone, setOwnerNormalizedPhone] = useState('');
  const [ownerOtpCode, setOwnerOtpCode] = useState('');
  const [ownerConfirmation, setOwnerConfirmation] =
    useState<ConfirmationResult | null>(null);
  const [ownerBusy, setOwnerBusy] = useState(false);
  const [ownerError, setOwnerError] = useState<string | null>(null);
  const [ownerInfo, setOwnerInfo] = useState<string | null>(null);
  const [ownerResendCooldown, setOwnerResendCooldown] = useState(0);
  const [ownerPaymentRequired, setOwnerPaymentRequired] =
    useState<TenantPaymentRequiredInfo | null>(null);

  // Super Admin Firebase Phone OTP state (fixed authorized mobile number)
  const [isAdminFlow, setIsAdminFlow] = useState(initialAdminFlow);
  const [adminStep, setAdminStep] = useState<AdminAuthStep>('phone');
  const [adminOtpCode, setAdminOtpCode] = useState('');
  const [adminSessionInfo, setAdminSessionInfo] = useState<string | null>(null);
  const [adminResendCooldown, setAdminResendCooldown] = useState(0);
  const [adminConfig, setAdminConfig] = useState<SuperAdminAuthConfig | null>(
    initialAdminConfig
  );
  const [adminConfigLoading, setAdminConfigLoading] = useState(!initialAdminConfig);
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminInfo, setAdminInfo] = useState<string | null>(
    initialSetupMode
      ? 'Super Admin password setup has been replaced by Firebase Phone OTP. Request a verification code below to sign in.'
      : null
  );
  const configRequestSeqRef = useRef(0);
  const adminOtpInFlightRef = useRef(false);
  const prevRoutePropsRef = useRef({ initialAdminFlow, initialSetupMode });

  useEffect(() => {
    if (memberResendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setMemberResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [memberResendCooldown]);

  useEffect(() => {
    if (staffResendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setStaffResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [staffResendCooldown]);

  useEffect(() => {
    if (ownerResendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setOwnerResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [ownerResendCooldown]);

  useEffect(() => {
    if (adminResendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setAdminResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [adminResendCooldown]);

  // Sync only when route props genuinely change (avoids resetting user state during re-renders)
  useEffect(() => {
    const prev = prevRoutePropsRef.current;
    if (
      prev.initialAdminFlow !== initialAdminFlow ||
      prev.initialSetupMode !== initialSetupMode
    ) {
      prevRoutePropsRef.current = { initialAdminFlow, initialSetupMode };
      setIsAdminFlow(initialAdminFlow);
      if (initialSetupMode) {
        setAdminInfo(
          'Super Admin password setup has been replaced by Firebase Phone OTP. Request a verification code below to sign in.'
        );
      }
    }
  }, [initialAdminFlow, initialSetupMode]);

  const fetchAndApplyAdminConfig = useCallback(
    async (options: { source: 'mount' | 'manual' }) => {
      const requestId = ++configRequestSeqRef.current;
      setAdminConfigLoading(true);
      if (options.source === 'manual') {
        setAdminError(null);
        setAdminInfo(null);
      }
      try {
        const cfg = await fetchSuperAdminAuthConfig();
        if (requestId !== configRequestSeqRef.current) return;
        setAdminConfig(cfg);
        if (options.source === 'manual') {
          if (cfg.firebaseAdminState === 'initialized') {
            setAdminInfo(
              'Firebase Admin and Phone OTP sign-in are ready.'
            );
          } else {
            setAdminInfo(
              'Super Admin Phone OTP configuration loaded. Live Firebase Admin verification requires the authorized Cloud Run environment.'
            );
          }
        }
      } catch (err) {
        if (requestId !== configRequestSeqRef.current) return;
        const message = mapFirebaseAuthError(err);
        setAdminError(
          `Unable to verify Super Admin authentication status: ${message}`
        );
      } finally {
        if (requestId === configRequestSeqRef.current) {
          setAdminConfigLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!isAdminFlow) return;
    void fetchAndApplyAdminConfig({ source: 'mount' });
    return () => {
      configRequestSeqRef.current += 1;
      clearSuperAdminRecaptcha();
    };
  }, [fetchAndApplyAdminConfig, isAdminFlow]);

  useEffect(() => {
    return () => {
      clearOwnerRecaptcha();
      clearSuperAdminRecaptcha();
    };
  }, []);

  const resetMemberOtpState = () => {
    clearOwnerRecaptcha();
    setMemberStep('phone');
    setMemberOtpCode('');
    setMemberConfirmation(null);
    setMemberError(null);
    setMemberInfo(null);
    setMemberResendCooldown(0);
  };

  const resetStaffOtpState = () => {
    clearOwnerRecaptcha();
    setStaffStep('phone');
    setStaffOtpCode('');
    setStaffConfirmation(null);
    setStaffError(null);
    setStaffInfo(null);
    setStaffResendCooldown(0);
  };

  const resetOwnerOtpState = () => {
    clearOwnerRecaptcha();
    setOwnerStep('phone');
    setOwnerOtpCode('');
    setOwnerConfirmation(null);
    setOwnerError(null);
    setOwnerInfo(null);
    setOwnerResendCooldown(0);
  };

  const selectMemberLoginTab = () => {
    setMemberError(null);
    resetStaffOtpState();
    resetOwnerOtpState();
    setAuthTab('member');
  };

  const selectStaffOtpTab = () => {
    setStaffError(null);
    resetMemberOtpState();
    resetOwnerOtpState();
    setAuthTab('staff');
  };

  const selectOwnerOtpTab = () => {
    setOwnerError(null);
    resetMemberOtpState();
    resetStaffOtpState();
    setAuthTab('owner');
  };

  const resetAdminOtpState = () => {
    clearSuperAdminRecaptcha();
    setAdminStep('phone');
    setAdminOtpCode('');
    setAdminSessionInfo(null);
    setAdminError(null);
    setAdminInfo(null);
    setAdminResendCooldown(0);
  };

  const openAdminFlow = () => {
    resetAdminOtpState();
    setIsAdminFlow(true);
    setMemberError(null);
  };

  const closeAdminFlow = () => {
    resetAdminOtpState();
    setIsAdminFlow(false);
  };

  const handleRequestMemberOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (memberBusy) return;
    setMemberError(null);
    setMemberInfo(null);

    const combined = combineCountryCodeAndPhone(
      memberCountryCode,
      memberPhoneInput
    );
    const normalized = normalizePhoneToE164(combined, memberCountryCode);
    if (!normalized.valid) {
      setMemberError(
        normalized.error ??
          'Please enter a valid phone number (e.g. 98450 84920).'
      );
      return;
    }

    if (!isFirebasePhoneAuthConfigured()) {
      setMemberError(
        'Phone OTP authentication is not configured for this environment yet. Please contact your GymFlow administrator.'
      );
      return;
    }

    setMemberBusy(true);
    try {
      const result = await sendMemberOtp(
        normalized.e164,
        MEMBER_RECAPTCHA_CONTAINER_ID,
        memberCountryCode
      );
      setMemberNormalizedPhone(result.e164Phone);
      setMemberConfirmation(result.confirmationResult);
      setMemberOtpCode('');
      setMemberStep('otp');
      setMemberResendCooldown(MEMBER_OTP_RESEND_COOLDOWN_SEC);
      setMemberInfo(
        `A 6-digit OTP has been sent via SMS to ${maskE164Phone(result.e164Phone)}.`
      );
    } catch (err) {
      setMemberError(mapFirebasePhoneAuthError(err));
    } finally {
      setMemberBusy(false);
    }
  };

  const handleResendMemberOtp = async () => {
    if (memberBusy || memberResendCooldown > 0) return;
    setMemberError(null);
    setMemberInfo(null);

    const combined =
      memberNormalizedPhone ||
      combineCountryCodeAndPhone(memberCountryCode, memberPhoneInput);
    const normalized = normalizePhoneToE164(combined, memberCountryCode);
    if (!normalized.valid) {
      setMemberError(normalized.error ?? 'Please enter a valid phone number.');
      return;
    }

    setMemberBusy(true);
    try {
      clearOwnerRecaptcha();
      const result = await sendMemberOtp(
        normalized.e164,
        MEMBER_RECAPTCHA_CONTAINER_ID,
        memberCountryCode
      );
      setMemberNormalizedPhone(result.e164Phone);
      setMemberConfirmation(result.confirmationResult);
      setMemberOtpCode('');
      setMemberResendCooldown(MEMBER_OTP_RESEND_COOLDOWN_SEC);
      setMemberInfo(
        `A new 6-digit OTP has been sent to ${maskE164Phone(result.e164Phone)}.`
      );
    } catch (err) {
      setMemberError(mapFirebasePhoneAuthError(err));
    } finally {
      setMemberBusy(false);
    }
  };

  const handleVerifyMemberOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (memberBusy) return;
    setMemberError(null);

    const cleanOtp = memberOtpCode.replace(/\D/g, '');
    if (!/^\d{6}$/.test(cleanOtp)) {
      setMemberError('Please enter a valid 6-digit OTP.');
      return;
    }
    if (!memberConfirmation) {
      setMemberError('Your OTP session expired. Please request a new OTP.');
      setMemberStep('phone');
      return;
    }

    setMemberBusy(true);
    try {
      const session = await verifyMemberOtpAndCreateSession(
        memberConfirmation,
        cleanOtp
      );
      onAuthenticated(session.token, session.user);
    } catch (err) {
      setMemberError(mapFirebasePhoneAuthError(err));
    } finally {
      setMemberBusy(false);
    }
  };

  const handleRequestAdminOtp = async (e?: FormEvent) => {
    e?.preventDefault();
    if (adminBusy || adminOtpInFlightRef.current) return;
    setAdminError(null);
    setAdminInfo(null);

    if (!isFirebasePhoneAuthConfigured()) {
      setAdminError(
        'Phone OTP authentication is not configured for this environment yet. Verify your Firebase web config for gymflow-saas-prod.'
      );
      return;
    }

    adminOtpInFlightRef.current = true;
    setAdminBusy(true);
    try {
      const result = await sendSuperAdminOtp(ADMIN_RECAPTCHA_CONTAINER_ID);
      setAdminSessionInfo(result.sessionInfo);
      setAdminOtpCode('');
      setAdminStep('otp');
      setAdminResendCooldown(ADMIN_OTP_RESEND_COOLDOWN_SEC);
      setAdminInfo(
        'A 6-digit verification code has been sent via SMS to the authorized Super Admin phone.'
      );
    } catch (err) {
      setAdminError(mapFirebasePhoneAuthError(err));
    } finally {
      adminOtpInFlightRef.current = false;
      setAdminBusy(false);
    }
  };

  const handleResendAdminOtp = async () => {
    if (adminBusy || adminOtpInFlightRef.current || adminResendCooldown > 0) return;
    setAdminError(null);
    setAdminInfo(null);

    if (!isFirebasePhoneAuthConfigured()) {
      setAdminError(
        'Phone OTP authentication is not configured for this environment yet.'
      );
      return;
    }

    adminOtpInFlightRef.current = true;
    setAdminBusy(true);
    try {
      // Reuse the existing Super Admin RecaptchaVerifier instance across resends
      const result = await sendSuperAdminOtp(ADMIN_RECAPTCHA_CONTAINER_ID);
      setAdminSessionInfo(result.sessionInfo);
      setAdminOtpCode('');
      setAdminResendCooldown(ADMIN_OTP_RESEND_COOLDOWN_SEC);
      setAdminInfo(
        'A new 6-digit verification code has been sent via SMS to the authorized Super Admin phone.'
      );
    } catch (err) {
      setAdminError(mapFirebasePhoneAuthError(err));
    } finally {
      adminOtpInFlightRef.current = false;
      setAdminBusy(false);
    }
  };

  const handleVerifyAdminOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (adminBusy || adminOtpInFlightRef.current) return;
    setAdminError(null);

    const cleanOtp = adminOtpCode.replace(/\D/g, '');
    if (!/^\d{6}$/.test(cleanOtp)) {
      setAdminError('Please enter a valid 6-digit OTP.');
      return;
    }
    if (!adminSessionInfo) {
      setAdminError('Your OTP session expired. Please request a new OTP.');
      setAdminStep('phone');
      return;
    }

    adminOtpInFlightRef.current = true;
    setAdminBusy(true);
    try {
      const session = await verifySuperAdminOtpAndCreateSession(
        adminSessionInfo,
        cleanOtp
      );
      setAdminOtpCode('');
      setAdminSessionInfo(null);
      clearSuperAdminRecaptcha();
      onAuthenticated(session.token, session.user);
    } catch (err) {
      setAdminError(mapFirebaseAuthError(err));
    } finally {
      adminOtpInFlightRef.current = false;
      setAdminBusy(false);
    }
  };

  const handleRequestOwnerOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (ownerBusy) return;
    setOwnerError(null);
    setOwnerInfo(null);

    const normalized = normalizePhoneToE164(ownerPhoneInput);
    if (!normalized.valid) {
      setOwnerError(
        normalized.error ??
          'Please enter a valid phone number (e.g. +91 98450 11220).'
      );
      return;
    }

    if (!isFirebasePhoneAuthConfigured()) {
      setOwnerError(
        'Phone OTP authentication is not configured for this environment yet. Please contact your GymFlow administrator.'
      );
      return;
    }

    setOwnerBusy(true);
    try {
      const result = await sendGymOwnerOtp(
        normalized.e164,
        OWNER_RECAPTCHA_CONTAINER_ID
      );
      setOwnerNormalizedPhone(result.e164Phone);
      setOwnerConfirmation(result.confirmationResult);
      setOwnerOtpCode('');
      setOwnerStep('otp');
      setOwnerResendCooldown(OWNER_OTP_RESEND_COOLDOWN_SEC);
      setOwnerInfo(
        `A 6-digit verification code has been sent to ${maskE164Phone(result.e164Phone)}.`
      );
    } catch (err) {
      setOwnerError(mapFirebasePhoneAuthError(err));
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleResendOwnerOtp = async () => {
    if (ownerBusy || ownerResendCooldown > 0) return;
    setOwnerError(null);
    setOwnerInfo(null);

    const targetPhone = ownerNormalizedPhone || ownerPhoneInput;
    const normalized = normalizePhoneToE164(targetPhone);
    if (!normalized.valid) {
      setOwnerError('Please re-enter your phone number to request a new code.');
      setOwnerStep('phone');
      return;
    }

    setOwnerBusy(true);
    try {
      clearOwnerRecaptcha();
      const result = await sendGymOwnerOtp(
        normalized.e164,
        OWNER_RECAPTCHA_CONTAINER_ID
      );
      setOwnerNormalizedPhone(result.e164Phone);
      setOwnerConfirmation(result.confirmationResult);
      setOwnerOtpCode('');
      setOwnerResendCooldown(OWNER_OTP_RESEND_COOLDOWN_SEC);
      setOwnerInfo(
        `A new 6-digit verification code was sent to ${maskE164Phone(result.e164Phone)}.`
      );
    } catch (err) {
      setOwnerError(mapFirebasePhoneAuthError(err));
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleVerifyOwnerOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (ownerBusy) return;
    setOwnerError(null);

    const cleanOtp = ownerOtpCode.replace(/\D/g, '');
    if (!/^\d{6}$/.test(cleanOtp)) {
      setOwnerError('Please enter the 6-digit numeric verification code.');
      return;
    }

    if (!ownerConfirmation) {
      setOwnerError('Your OTP session expired. Please request a new verification code.');
      setOwnerStep('phone');
      return;
    }

    setOwnerBusy(true);
    try {
      const session = await verifyGymOwnerOtpAndCreateSession(
        ownerConfirmation,
        cleanOtp
      );
      onAuthenticated(session.token, session.user);
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED' &&
        err.data?.paymentRequired &&
        typeof err.data.paymentRequired === 'object'
      ) {
        setOwnerPaymentRequired(
          err.data.paymentRequired as TenantPaymentRequiredInfo
        );
        return;
      }
      setOwnerError(mapFirebasePhoneAuthError(err));
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleRequestStaffOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (staffBusy) return;
    setStaffError(null);
    setStaffInfo(null);

    const normalized = normalizeIndianMobileNumber(staffPhoneInput);
    if (!normalized.valid) {
      setStaffError(
        normalized.error ??
          'Please enter a valid Indian mobile number (e.g. +91 98450 99881).'
      );
      return;
    }

    if (!isFirebasePhoneAuthConfigured()) {
      setStaffError(
        'Phone OTP authentication is not configured for this environment yet. Please contact your Gym Owner.'
      );
      return;
    }

    setStaffBusy(true);
    try {
      const result = await sendStaffOtp(
        normalized.e164,
        STAFF_RECAPTCHA_CONTAINER_ID
      );
      setStaffNormalizedPhone(result.e164Phone);
      setStaffConfirmation(result.confirmationResult);
      setStaffOtpCode('');
      setStaffStep('otp');
      setStaffResendCooldown(STAFF_OTP_RESEND_COOLDOWN_SEC);
      setStaffInfo(
        `A 6-digit verification code has been sent to ${maskE164Phone(result.e164Phone)}.`
      );
    } catch (err) {
      setStaffError(mapFirebasePhoneAuthError(err));
    } finally {
      setStaffBusy(false);
    }
  };

  const handleResendStaffOtp = async () => {
    if (staffBusy || staffResendCooldown > 0) return;
    setStaffError(null);
    setStaffInfo(null);

    const targetPhone = staffNormalizedPhone || staffPhoneInput;
    const normalized = normalizeIndianMobileNumber(targetPhone);
    if (!normalized.valid) {
      setStaffError('Please re-enter your Indian mobile number to request a new code.');
      setStaffStep('phone');
      return;
    }

    setStaffBusy(true);
    try {
      clearOwnerRecaptcha();
      const result = await sendStaffOtp(
        normalized.e164,
        STAFF_RECAPTCHA_CONTAINER_ID
      );
      setStaffNormalizedPhone(result.e164Phone);
      setStaffConfirmation(result.confirmationResult);
      setStaffOtpCode('');
      setStaffResendCooldown(STAFF_OTP_RESEND_COOLDOWN_SEC);
      setStaffInfo(
        `A new 6-digit verification code was sent to ${maskE164Phone(result.e164Phone)}.`
      );
    } catch (err) {
      setStaffError(mapFirebasePhoneAuthError(err));
    } finally {
      setStaffBusy(false);
    }
  };

  const handleVerifyStaffOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (staffBusy) return;
    setStaffError(null);

    const cleanOtp = staffOtpCode.replace(/\D/g, '');
    if (!/^\d{6}$/.test(cleanOtp)) {
      setStaffError('Please enter the 6-digit numeric verification code.');
      return;
    }

    if (!staffConfirmation) {
      setStaffError('Your OTP session expired. Please request a new verification code.');
      setStaffStep('phone');
      return;
    }

    setStaffBusy(true);
    try {
      const session = await verifyStaffOtpAndCreateSession(
        staffConfirmation,
        cleanOtp
      );
      onAuthenticated(session.token, session.user);
    } catch (err) {
      setStaffError(mapFirebasePhoneAuthError(err));
    } finally {
      setStaffBusy(false);
    }
  };

  if (ownerPaymentRequired) {
    return (
      <PaymentRequiredScreen
        info={ownerPaymentRequired}
        signOutLabel="Back to Login"
        onSignOut={() => {
          setOwnerPaymentRequired(null);
          setOwnerStep('phone');
          setOwnerOtpCode('');
          setOwnerConfirmation(null);
          setOwnerError(null);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#090A0B] text-[#F5F7F6] flex flex-col overflow-x-hidden">
      {/* Clean Responsive Header */}
      <header className="w-full border-b border-[#1A1E22] bg-[#090A0B]/95">
        <div className="w-full max-w-5xl mx-auto px-4 sm:px-8 py-4 sm:py-5 flex items-center justify-between gap-3">
          <GymFlowLogo />

          {isAdminFlow ? (
            <button
              type="button"
              onClick={closeAdminFlow}
              data-testid="back-to-signin-header-button"
              className="min-h-[44px] px-3.5 sm:px-4 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#262D34] text-xs sm:text-sm font-semibold text-[#D6DCE2] inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4 text-[#8C949C]" aria-hidden="true" />
              <span>User Sign In</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={openAdminFlow}
              data-testid="admin-login-button"
              className="min-h-[44px] px-3.5 sm:px-4 rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/35 text-xs sm:text-sm font-semibold text-emerald-400 inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Admin Login</span>
            </button>
          )}
        </div>
      </header>

      {/* Centered Authentication Interface */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-8 py-8 sm:py-14 flex items-center justify-center">
        {isAdminFlow ? (
          <section
            aria-labelledby="admin-auth-heading"
            data-testid="admin-login-panel"
            className="w-full max-w-md rounded-3xl bg-[#111315] border border-[#22282D] p-6 sm:p-8 shadow-[0_24px_60px_rgba(0,0,0,0.45)]"
          >
            <div className="flex items-start justify-between gap-3 mb-5">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-400">
                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Platform Console Access</span>
                </div>
                <h1
                  id="admin-auth-heading"
                  className="text-2xl font-bold tracking-[-0.02em] text-[#F5F7F6]"
                >
                  Super Admin Login
                </h1>
                <p className="text-sm text-[#8C949C]">
                  {adminStep === 'phone'
                    ? 'Verify your identity using a 6-digit Firebase Phone OTP sent to the authorized Super Admin phone.'
                    : 'Enter the 6-digit OTP sent to the authorized Super Admin phone.'}
                </p>
              </div>
            </div>

            {adminConfig && (
              <div
                data-testid="admin-readiness-panel"
                className="mb-5 rounded-2xl bg-[#0B0D0F] border border-[#20262C] p-3.5 space-y-2.5"
              >
                <div
                  data-testid="admin-auth-method-status"
                  className="flex items-center justify-between gap-3 text-xs"
                >
                  <span className="text-[#9BA4AD] font-medium">
                    Sign-In Method
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400 shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Firebase Phone OTP</span>
                  </span>
                </div>

                <div className="h-px bg-[#1B2025]" />

                <div
                  data-testid="admin-firebase-admin-status"
                  className="flex items-center justify-between gap-3 text-xs"
                >
                  <span className="text-[#9BA4AD] font-medium">
                    Firebase Admin
                  </span>
                  {adminConfig.firebaseAdminState === 'initialized' ? (
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Initialized</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300 shrink-0">
                      <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Not initialized</span>
                    </span>
                  )}
                </div>

                {adminConfig.firebaseAdminState !== 'initialized' && (
                  <div
                    role="status"
                    data-testid="admin-firebase-config-warning"
                    className="mt-1 flex items-start gap-2 text-xs rounded-xl px-3 py-2.5 border text-amber-200 bg-amber-500/10 border-amber-500/25"
                  >
                    <AlertCircle
                      className="w-4 h-4 shrink-0 mt-0.5 text-amber-400"
                      aria-hidden="true"
                    />
                    <span className="leading-relaxed">
                      {adminConfig.environment === 'ai-studio-preview'
                        ? `This AI Studio preview does not hold production Cloud Run credentials for ${adminConfig.firebaseProjectId || 'gymflow-saas-prod'}. Live session verification requires the authorized Cloud Run backend.`
                        : adminConfig.environment === 'local-development'
                          ? `Firebase Admin is not initialized in local development for ${adminConfig.firebaseProjectId || 'gymflow-saas-prod'}. Production runs with Cloud Run Application Default Credentials.`
                          : `Firebase Admin is not initialized on the server for ${adminConfig.firebaseProjectId || 'gymflow-saas-prod'}. Verify Cloud Run Application Default Credentials on the runtime service account.`}
                    </span>
                  </div>
                )}
              </div>
            )}

            {adminInfo && (
              <div
                data-testid="admin-auth-info"
                className="mb-5 text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3.5 py-2.5"
              >
                {adminInfo}
              </div>
            )}

            {/* Invisible reCAPTCHA mount point for Firebase Phone Authentication */}
            <div id={ADMIN_RECAPTCHA_CONTAINER_ID} aria-hidden="true" />

            {adminStep === 'phone' ? (
              <form
                onSubmit={handleRequestAdminOtp}
                data-testid="admin-otp-request-form"
                className="space-y-4"
              >
                {adminError && (
                  <div
                    role="alert"
                    data-testid="admin-auth-error"
                    className="flex items-start gap-2.5 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5"
                  >
                    <AlertCircle
                      className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{adminError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={adminBusy || adminConfigLoading}
                  data-testid="admin-send-otp-button"
                  className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {adminBusy ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Sending OTP...</span>
                    </>
                  ) : (
                    <>
                      <span>Send OTP</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form
                onSubmit={handleVerifyAdminOtp}
                data-testid="admin-otp-verify-form"
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <label
                    htmlFor="admin-otp-input"
                    className="block text-xs font-medium text-[#A9B2BA]"
                  >
                    6-Digit Verification Code (OTP)
                  </label>
                  <input
                    id="admin-otp-input"
                    data-testid="admin-otp-input"
                    name="admin-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    value={adminOtpCode}
                    onChange={(e) => {
                      const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 6);
                      setAdminOtpCode(digitsOnly);
                      if (adminError) setAdminError(null);
                    }}
                    placeholder="Enter 6-digit OTP"
                    className="w-full min-h-[48px] px-4 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-center text-lg font-mono tracking-[0.35em] tabular-nums text-[#F5F7F6] placeholder:tracking-normal placeholder:text-sm placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500 transition-colors"
                  />
                </div>

                {adminError && (
                  <div
                    role="alert"
                    data-testid="admin-auth-error"
                    className="flex items-start gap-2.5 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5"
                  >
                    <AlertCircle
                      className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{adminError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={adminBusy || adminOtpCode.replace(/\D/g, '').length !== 6}
                  data-testid="admin-verify-otp-button"
                  className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {adminBusy ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Verifying OTP...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      <span>Verify OTP</span>
                    </>
                  )}
                </button>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={resetAdminOtpState}
                    disabled={adminBusy}
                    data-testid="admin-otp-back-button"
                    className="text-xs font-medium text-[#8C949C] hover:text-[#F5F7F6] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Back</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleResendAdminOtp()}
                    disabled={adminBusy || adminResendCooldown > 0}
                    data-testid="admin-resend-otp-button"
                    className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 disabled:text-[#6D7680] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {adminResendCooldown > 0
                        ? `Resend OTP in ${adminResendCooldown}s`
                        : 'Resend OTP'}
                    </span>
                  </button>
                </div>
              </form>
            )}

            <div className="mt-6 pt-5 border-t border-[#1D2227] flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={closeAdminFlow}
                className="text-xs font-medium text-[#8C949C] hover:text-[#F5F7F6] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Back to Gym &amp; Member Sign In</span>
              </button>
            </div>
          </section>
        ) : (
          <section
            aria-labelledby="auth-heading"
            data-testid="standard-auth-panel"
            className="w-full max-w-md rounded-3xl bg-[#111315] border border-[#22272B] p-6 sm:p-8 shadow-[0_24px_60px_rgba(0,0,0,0.45)]"
          >
            <div className="space-y-1.5 mb-6">
              <h1
                id="auth-heading"
                className="text-2xl font-bold tracking-[-0.02em] text-[#F5F7F6]"
              >
                {authTab === 'owner'
                  ? 'Gym Owner Sign In'
                  : authTab === 'staff'
                    ? 'Staff Sign In'
                    : 'Member Login'}
              </h1>
              <p className="text-sm text-[#8C949C]">
                {authTab === 'owner'
                  ? ownerStep === 'phone'
                    ? 'Sign in with your registered phone number and one-time passcode.'
                    : `Enter the 6-digit OTP sent to ${maskE164Phone(ownerNormalizedPhone)}.`
                  : authTab === 'staff'
                    ? staffStep === 'phone'
                      ? 'Check-in staff sign in using the Indian mobile number registered by your gym owner.'
                      : `Enter the 6-digit OTP sent to ${maskE164Phone(staffNormalizedPhone)}.`
                    : memberStep === 'phone'
                      ? 'Sign in with your registered mobile number and one-time passcode.'
                      : `Enter the 6-digit OTP sent to ${maskE164Phone(memberNormalizedPhone)}.`}
              </p>
            </div>

            {/* Mode Switch — Member Login, Staff & Gym Owner */}
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-[#0B0D0F] border border-[#1E2226] mb-6">
              <button
                type="button"
                data-testid="tab-member-login"
                aria-pressed={authTab === 'member'}
                onClick={selectMemberLoginTab}
                className={`min-h-[42px] px-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  authTab === 'member'
                    ? 'bg-[#1D2227] border-[#2C343C] text-[#F5F7F6]'
                    : 'border-transparent text-[#848D95] hover:text-[#D5DBE0]'
                }`}
              >
                Member Login
              </button>
              <button
                type="button"
                data-testid="tab-staff-otp-signin"
                aria-pressed={authTab === 'staff'}
                onClick={selectStaffOtpTab}
                className={`min-h-[42px] px-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  authTab === 'staff'
                    ? 'bg-[#1D2227] border-[#2C343C] text-[#F5F7F6]'
                    : 'border-transparent text-[#848D95] hover:text-[#D5DBE0]'
                }`}
              >
                Staff
              </button>
              <button
                type="button"
                data-testid="tab-owner-otp-signin"
                aria-pressed={authTab === 'owner'}
                onClick={selectOwnerOtpTab}
                className={`min-h-[42px] px-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  authTab === 'owner'
                    ? 'bg-[#1D2227] border-[#2C343C] text-[#F5F7F6]'
                    : 'border-transparent text-[#848D95] hover:text-[#D5DBE0]'
                }`}
              >
                Gym Owner
              </button>
            </div>

            {authTab === 'owner' ? (
              <div data-testid="owner-otp-panel">
                <div id={OWNER_RECAPTCHA_CONTAINER_ID} aria-hidden="true" />

                {ownerStep === 'phone' ? (
                  <form onSubmit={handleRequestOwnerOtp} className="space-y-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="owner-otp-phone"
                        className="block text-xs font-medium text-[#A9B2BA]"
                      >
                        Registered owner phone number
                      </label>
                      <div className="relative">
                        <Phone
                          className="w-4 h-4 text-[#6E7780] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="owner-otp-phone"
                          data-testid="owner-phone-input"
                          type="tel"
                          inputMode="tel"
                          autoComplete="tel"
                          required
                          value={ownerPhoneInput}
                          onChange={(e) => setOwnerPhoneInput(e.target.value)}
                          placeholder="+91 98450 11220"
                          className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono tracking-wider text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500 transition-colors"
                        />
                      </div>
                      <p className="text-[11px] text-[#7A848E]">
                        Enter the phone number provisioned by your GymFlow administrator.
                      </p>
                    </div>

                    {ownerError && (
                      <div
                        role="alert"
                        data-testid="owner-otp-error"
                        className="flex items-start gap-2.5 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5"
                      >
                        <AlertCircle
                          className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{ownerError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={ownerBusy}
                      data-testid="owner-send-otp-btn"
                      className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      {ownerBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          <span>Sending OTP...</span>
                        </>
                      ) : (
                        <>
                          <span>Send OTP</span>
                          <ArrowRight className="w-4 h-4" aria-hidden="true" />
                        </>
                      )}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOwnerOtp} className="space-y-4">
                    {ownerInfo && (
                      <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3.5 py-2.5">
                        {ownerInfo}
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label
                        htmlFor="owner-otp-code"
                        className="block text-xs font-medium text-[#A9B2BA]"
                      >
                        6-digit verification code
                      </label>
                      <div className="relative">
                        <KeyRound
                          className="w-4 h-4 text-[#6E7780] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="owner-otp-code"
                          data-testid="owner-otp-input"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          required
                          maxLength={6}
                          value={ownerOtpCode}
                          onChange={(e) =>
                            setOwnerOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                          }
                          placeholder="Enter 6-digit OTP"
                          className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-base font-mono tracking-[0.28em] text-[#F5F7F6] placeholder:tracking-normal placeholder:text-sm placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500 transition-colors"
                        />
                      </div>
                    </div>

                    {ownerError && (
                      <div
                        role="alert"
                        data-testid="owner-otp-error"
                        className="flex items-start gap-2.5 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5"
                      >
                        <AlertCircle
                          className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{ownerError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={ownerBusy}
                      data-testid="owner-verify-otp-btn"
                      className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      {ownerBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          <span>Verifying OTP...</span>
                        </>
                      ) : (
                        <>
                          <span>Verify &amp; Sign In</span>
                          <ArrowRight className="w-4 h-4" aria-hidden="true" />
                        </>
                      )}
                    </button>

                    <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                      <button
                        type="button"
                        disabled={ownerBusy}
                        onClick={resetOwnerOtpState}
                        className="text-[#8C949C] hover:text-[#F5F7F6] transition-colors cursor-pointer"
                      >
                        Change number
                      </button>
                      <button
                        type="button"
                        disabled={ownerBusy || ownerResendCooldown > 0}
                        data-testid="owner-resend-otp-btn"
                        onClick={handleResendOwnerOtp}
                        className="font-semibold text-emerald-400 hover:text-emerald-300 disabled:text-[#6E7780] disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        {ownerResendCooldown > 0
                          ? `Resend OTP (${ownerResendCooldown}s)`
                          : 'Resend OTP'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ) : authTab === 'staff' ? (
              <div data-testid="staff-otp-panel">
                <div id={STAFF_RECAPTCHA_CONTAINER_ID} aria-hidden="true" />

                {staffStep === 'phone' ? (
                  <form onSubmit={handleRequestStaffOtp} className="space-y-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="staff-otp-phone"
                        className="block text-xs font-medium text-[#A9B2BA]"
                      >
                        Registered staff mobile number (+91)
                      </label>
                      <div className="relative">
                        <Phone
                          className="w-4 h-4 text-[#6E7780] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="staff-otp-phone"
                          data-testid="staff-phone-input"
                          type="tel"
                          inputMode="tel"
                          autoComplete="tel"
                          required
                          value={staffPhoneInput}
                          onChange={(e) => {
                            setStaffPhoneInput(e.target.value);
                            if (staffError) setStaffError(null);
                          }}
                          placeholder="+91 98450 99881"
                          className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono tracking-wider text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500 transition-colors"
                        />
                      </div>
                      <p className="text-[11px] text-[#7A848E]">
                        Enter the Indian mobile number added by your gym owner for check-in desk access.
                      </p>
                    </div>

                    {staffError && (
                      <div
                        role="alert"
                        data-testid="staff-otp-error"
                        className="flex items-start gap-2.5 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5"
                      >
                        <AlertCircle
                          className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{staffError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={staffBusy}
                      data-testid="staff-send-otp-btn"
                      className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      {staffBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          <span>Sending OTP...</span>
                        </>
                      ) : (
                        <>
                          <span>Send OTP</span>
                          <ArrowRight className="w-4 h-4" aria-hidden="true" />
                        </>
                      )}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyStaffOtp} className="space-y-4">
                    {staffInfo && (
                      <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3.5 py-2.5">
                        {staffInfo}
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label
                        htmlFor="staff-otp-code"
                        className="block text-xs font-medium text-[#A9B2BA]"
                      >
                        6-digit verification code
                      </label>
                      <div className="relative">
                        <KeyRound
                          className="w-4 h-4 text-[#6E7780] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="staff-otp-code"
                          data-testid="staff-otp-input"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          required
                          autoFocus
                          maxLength={6}
                          value={staffOtpCode}
                          onChange={(e) => {
                            setStaffOtpCode(
                              e.target.value.replace(/\D/g, '').slice(0, 6)
                            );
                            if (staffError) setStaffError(null);
                          }}
                          placeholder="Enter 6-digit OTP"
                          className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-base font-mono tracking-[0.28em] text-[#F5F7F6] placeholder:tracking-normal placeholder:text-sm placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500 transition-colors"
                        />
                      </div>
                    </div>

                    {staffError && (
                      <div
                        role="alert"
                        data-testid="staff-otp-error"
                        className="flex items-start gap-2.5 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5"
                      >
                        <AlertCircle
                          className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{staffError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={staffBusy}
                      data-testid="staff-verify-otp-btn"
                      className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      {staffBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          <span>Verifying OTP...</span>
                        </>
                      ) : (
                        <>
                          <span>Verify &amp; Open Check-In</span>
                          <ArrowRight className="w-4 h-4" aria-hidden="true" />
                        </>
                      )}
                    </button>

                    <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                      <button
                        type="button"
                        disabled={staffBusy}
                        onClick={resetStaffOtpState}
                        className="text-[#8C949C] hover:text-[#F5F7F6] transition-colors cursor-pointer"
                      >
                        Change number
                      </button>
                      <button
                        type="button"
                        disabled={staffBusy || staffResendCooldown > 0}
                        data-testid="staff-resend-otp-btn"
                        onClick={handleResendStaffOtp}
                        className="font-semibold text-emerald-400 hover:text-emerald-300 disabled:text-[#6E7780] disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        {staffResendCooldown > 0
                          ? `Resend OTP (${staffResendCooldown}s)`
                          : 'Resend OTP'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ) : (
              <div data-testid="member-otp-panel">
                <div id={MEMBER_RECAPTCHA_CONTAINER_ID} aria-hidden="true" />

                {memberStep === 'phone' ? (
                  <form onSubmit={handleRequestMemberOtp} className="space-y-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="member-otp-phone"
                        className="block text-xs font-medium text-[#A9B2BA]"
                      >
                        Mobile number
                      </label>
                      <div className="flex items-stretch gap-2">
                        <select
                          aria-label="Country code"
                          data-testid="member-country-code-select"
                          value={memberCountryCode}
                          onChange={(e) => {
                            setMemberCountryCode(e.target.value);
                            if (memberError) setMemberError(null);
                          }}
                          className="min-h-[46px] px-2.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs font-mono font-semibold text-[#F5F7F6] focus:outline-none focus:border-emerald-500 transition-colors shrink-0"
                        >
                          {COUNTRY_CODE_OPTIONS.map((opt) => (
                            <option key={opt.code} value={opt.code}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <div className="relative flex-1 min-w-0">
                          <Phone
                            className="w-4 h-4 text-[#6E7780] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            id="member-otp-phone"
                            data-testid="member-phone-input"
                            type="tel"
                            inputMode="tel"
                            autoComplete="tel-national"
                            required
                            value={memberPhoneInput}
                            onChange={(e) => {
                              setMemberPhoneInput(e.target.value);
                              if (memberError) setMemberError(null);
                            }}
                            placeholder="98450 84920"
                            className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono tracking-wider text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500 transition-colors"
                          />
                        </div>
                      </div>
                      <p className="text-[11px] text-[#7A848E]">
                        Enter the phone number registered by your gym.
                      </p>
                    </div>

                    {memberError && (
                      <div
                        role="alert"
                        data-testid="member-otp-error"
                        className="flex items-start gap-2.5 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5"
                      >
                        <AlertCircle
                          className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{memberError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={memberBusy}
                      data-testid="member-send-otp-btn"
                      className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      {memberBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          <span>Sending OTP...</span>
                        </>
                      ) : (
                        <>
                          <span>Continue / Send OTP</span>
                          <ArrowRight className="w-4 h-4" aria-hidden="true" />
                        </>
                      )}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyMemberOtp} className="space-y-4">
                    {memberInfo && (
                      <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3.5 py-2.5">
                        {memberInfo}
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label
                        htmlFor="member-otp-code"
                        className="block text-xs font-medium text-[#A9B2BA]"
                      >
                        6-digit verification code
                      </label>
                      <div className="relative">
                        <KeyRound
                          className="w-4 h-4 text-[#6E7780] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="member-otp-code"
                          data-testid="member-otp-input"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          required
                          autoFocus
                          maxLength={6}
                          value={memberOtpCode}
                          onChange={(e) => {
                            setMemberOtpCode(
                              e.target.value.replace(/\D/g, '').slice(0, 6)
                            );
                            if (memberError) setMemberError(null);
                          }}
                          placeholder="Enter 6-digit OTP"
                          className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-base font-mono tracking-[0.28em] text-[#F5F7F6] placeholder:tracking-normal placeholder:text-sm placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500 transition-colors"
                        />
                      </div>
                    </div>

                    {memberError && (
                      <div
                        role="alert"
                        data-testid="member-otp-error"
                        className="flex items-start gap-2.5 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5"
                      >
                        <AlertCircle
                          className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{memberError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={memberBusy}
                      data-testid="member-verify-otp-btn"
                      className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      {memberBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          <span>Verifying OTP...</span>
                        </>
                      ) : (
                        <>
                          <span>Verify &amp; Sign In</span>
                          <ArrowRight className="w-4 h-4" aria-hidden="true" />
                        </>
                      )}
                    </button>

                    <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                      <button
                        type="button"
                        disabled={memberBusy}
                        onClick={resetMemberOtpState}
                        className="text-[#8C949C] hover:text-[#F5F7F6] transition-colors cursor-pointer"
                      >
                        Change number
                      </button>
                      <button
                        type="button"
                        disabled={memberBusy || memberResendCooldown > 0}
                        data-testid="member-resend-otp-btn"
                        onClick={handleResendMemberOtp}
                        className="font-semibold text-emerald-400 hover:text-emerald-300 disabled:text-[#6E7780] disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        {memberResendCooldown > 0
                          ? `Resend OTP (${memberResendCooldown}s)`
                          : 'Resend OTP'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
