import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  CreditCard,
  ShieldCheck,
  Sparkles,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  DiscountType,
  GymMemberRecord,
  InvoiceRecord,
  MembershipPlan,
  MembershipRecord,
  PaymentMethod,
  PaymentRecord,
} from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';
import { normalizePhoneToE164 } from '../../utils/phoneUtils';
import {
  MAX_MEMBER_TRIAL_DAYS,
  validateMemberTrialDays,
} from '../../utils/memberIdGenerator';
import { calculateMembershipEndDate } from '../../services/calculations/membershipCalculations';
import {
  calculateDiscountMinor,
  calculateInvoiceFinancials,
  formatCurrencyMinor,
} from '../../services/calculations/paymentCalculations';
import {
  addCalendarDays,
  formatDisplayDate,
} from '../../services/calculations/dateCalculations';

export type MemberWizardStep = 1 | 2 | 3;
export type MemberOnboardingMode = 'PAID' | 'TRIAL';

export interface CreatedMemberWizardResult {
  member: GymMemberRecord;
  membership: MembershipRecord | null;
  invoice: InvoiceRecord | null;
  payment: PaymentRecord | null;
  idempotentReplay?: boolean;
}

export interface AddMemberWizardModalProps {
  gymId: string;
  gymName?: string;
  currency: string;
  taxRatePercent?: number;
  todayIso: string;
  plans: MembershipPlan[];
  canRecordPayment: boolean;
  onClose: () => void;
  onCreated: (result: CreatedMemberWizardResult) => void | Promise<void>;
  onViewMember?: (memberId: string) => void;
  /** Optional initial step for testing */
  initialStep?: MemberWizardStep;
  /** Optional initial onboarding mode for testing */
  initialOnboardingMode?: MemberOnboardingMode;
}

const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'UPI', label: 'UPI' },
  { value: 'CASH', label: 'Cash' },
  { value: 'CARD', label: 'Card' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
  { value: 'ONLINE', label: 'Online' },
];

const GENDER_OPTIONS = [
  'Unspecified',
  'Male',
  'Female',
  'Non-binary',
  'Prefer not to say',
];

function createSessionIdempotencyKey(gymId: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `mem-onboard-${gymId}-${Date.now()}-${rand}`;
}

export const AddMemberWizardModal: React.FC<AddMemberWizardModalProps> = ({
  gymId,
  gymName,
  currency,
  taxRatePercent = 0,
  todayIso,
  plans,
  canRecordPayment,
  onClose,
  onCreated,
  onViewMember,
  initialStep = 1,
  initialOnboardingMode = 'PAID',
}) => {
  const activePlans = useMemo(
    () => plans.filter((p) => p.status === 'ACTIVE'),
    [plans]
  );

  const [step, setStep] = useState<MemberWizardStep>(initialStep);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    createSessionIdempotencyKey(gymId)
  );

  // Step 1 — Member Profile
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState('Unspecified');
  const [address, setAddress] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);

  // Step 2 — Membership & Payment
  const [onboardingMode, setOnboardingMode] =
    useState<MemberOnboardingMode>(initialOnboardingMode);
  const [planId, setPlanId] = useState<string>(activePlans[0]?.id ?? '');
  const [startDate, setStartDate] = useState<string>(todayIso);
  const [trialDaysInput, setTrialDaysInput] = useState<string>('7');

  // Paid mode financial fields
  const [discountType, setDiscountType] = useState<DiscountType>('NONE');
  const [discountValue, setDiscountValue] = useState<string>('0');
  const [discountReason, setDiscountReason] = useState<string>('');
  const [amountReceivedInr, setAmountReceivedInr] = useState<string>(() => {
    const first = activePlans[0];
    if (!first || !canRecordPayment) return '0';
    const taxRate = first.taxable ? taxRatePercent : 0;
    const fin = calculateInvoiceFinancials({
      items: [
        {
          description: `${first.name} Membership`,
          quantity: 1,
          unitPriceMinor: first.priceMinor,
          amountMinor: first.priceMinor,
        },
      ],
      discountMinor: 0,
      taxRatePercent: taxRate,
      amountPaidMinor: 0,
      voided: false,
      dueDateIso: addCalendarDays(todayIso, 7),
      gymLocalTodayIso: todayIso,
    });
    return String(Number((fin.totalMinor / 100).toFixed(2)));
  });
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [transactionReference, setTransactionReference] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayIso);
  const [paymentNotes, setPaymentNotes] = useState('');

  // Submission & validation state
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [createdResult, setCreatedResult] =
    useState<CreatedMemberWizardResult | null>(null);

  const selectedPlan = useMemo(
    () => activePlans.find((p) => p.id === planId) ?? null,
    [activePlans, planId]
  );

  // Live trial expiry calculation
  const trialSummary = useMemo(() => {
    const check = validateMemberTrialDays(trialDaysInput, MAX_MEMBER_TRIAL_DAYS);
    if (!check.valid) {
      return { valid: false as const, error: check.error, days: 0, expiryIso: null };
    }
    let expiryIso: string | null = null;
    try {
      expiryIso = calculateMembershipEndDate(
        startDate || todayIso,
        'TRIAL',
        check.days
      );
    } catch {
      expiryIso = null;
    }
    return { valid: true as const, error: null, days: check.days, expiryIso };
  }, [trialDaysInput, startDate, todayIso]);

  // Live paid membership & payment calculation reusing authoritative domain helpers
  const paidSummary = useMemo(() => {
    if (!selectedPlan) {
      return {
        hasPlan: false,
        expiryIso: null as string | null,
        subtotalMinor: 0,
        discountMinor: 0,
        discountError: null as string | null,
        taxRate: 0,
        taxMinor: 0,
        totalMinor: 0,
        receivedMinor: 0,
        remainingDueMinor: 0,
        paymentStatus: 'UNPAID' as 'PAID' | 'PARTIALLY_PAID' | 'UNPAID',
        paymentStatusLabel: 'Unpaid',
        paymentError: null as string | null,
      };
    }

    let expiryIso: string | null = null;
    try {
      expiryIso = calculateMembershipEndDate(
        startDate || todayIso,
        selectedPlan.durationType,
        selectedPlan.durationValue
      );
    } catch {
      expiryIso = null;
    }

    const rawDiscountNum =
      discountType === 'FIXED'
        ? Math.round((Number(discountValue) || 0) * 100)
        : Number(discountValue) || 0;
    const discountRes = calculateDiscountMinor({
      subtotalMinor: selectedPlan.priceMinor,
      discountType,
      discountValue: rawDiscountNum,
      maxAllowedPercent: selectedPlan.discountAllowed
        ? selectedPlan.maxDiscountPercent
        : 0,
      staffMaxDiscountPercent: 100,
    });

    const taxRate = selectedPlan.taxable ? taxRatePercent : 0;
    const fin = calculateInvoiceFinancials({
      items: [
        {
          description: `${selectedPlan.name} Membership`,
          quantity: 1,
          unitPriceMinor: selectedPlan.priceMinor,
          amountMinor: selectedPlan.priceMinor,
        },
      ],
      discountMinor: discountRes.valid ? discountRes.discountMinor : 0,
      taxRatePercent: taxRate,
      amountPaidMinor: 0,
      voided: false,
      dueDateIso: addCalendarDays(todayIso, 7),
      gymLocalTodayIso: todayIso,
    });

    const parsedInr = amountReceivedInr.trim() === '' ? 0 : Number(amountReceivedInr);
    let paymentError: string | null = null;
    let receivedMinor = 0;

    if (!canRecordPayment) {
      receivedMinor = 0;
    } else if (!Number.isFinite(parsedInr) || parsedInr < 0) {
      paymentError = 'Enter a valid non-negative payment amount.';
    } else {
      receivedMinor = Math.round(parsedInr * 100);
      if (receivedMinor > fin.totalMinor) {
        paymentError = `Payment received cannot exceed total fee (${formatCurrencyMinor(
          fin.totalMinor,
          currency
        )}).`;
      }
    }

    const remainingDueMinor = Math.max(0, fin.totalMinor - receivedMinor);
    const paymentStatus: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' =
      fin.totalMinor === 0 || remainingDueMinor === 0
        ? 'PAID'
        : receivedMinor > 0
          ? 'PARTIALLY_PAID'
          : 'UNPAID';
    const paymentStatusLabel =
      paymentStatus === 'PAID'
        ? 'Paid'
        : paymentStatus === 'PARTIALLY_PAID'
          ? 'Partially Paid'
          : 'Unpaid';

    return {
      hasPlan: true,
      expiryIso,
      subtotalMinor: fin.subtotalMinor,
      discountMinor: discountRes.valid ? discountRes.discountMinor : 0,
      discountError: discountRes.valid ? null : discountRes.error ?? 'Invalid discount.',
      taxRate,
      taxMinor: fin.taxMinor,
      totalMinor: fin.totalMinor,
      receivedMinor,
      remainingDueMinor,
      paymentStatus,
      paymentStatusLabel,
      paymentError,
    };
  }, [
    selectedPlan,
    startDate,
    todayIso,
    discountType,
    discountValue,
    taxRatePercent,
    amountReceivedInr,
    canRecordPayment,
    currency,
  ]);

  const handlePlanChange = (nextPlanId: string) => {
    setPlanId(nextPlanId);
    setDiscountType('NONE');
    setDiscountValue('0');
    const nextPlan = activePlans.find((p) => p.id === nextPlanId);
    if (nextPlan && canRecordPayment) {
      const taxRate = nextPlan.taxable ? taxRatePercent : 0;
      const fin = calculateInvoiceFinancials({
        items: [
          {
            description: `${nextPlan.name} Membership`,
            quantity: 1,
            unitPriceMinor: nextPlan.priceMinor,
            amountMinor: nextPlan.priceMinor,
          },
        ],
        discountMinor: 0,
        taxRatePercent: taxRate,
        amountPaidMinor: 0,
        voided: false,
        dueDateIso: addCalendarDays(todayIso, 7),
        gymLocalTodayIso: todayIso,
      });
      setAmountReceivedInr(String(Number((fin.totalMinor / 100).toFixed(2))));
    } else {
      setAmountReceivedInr('0');
    }
  };

  const validateStep1 = (): string | null => {
    if (!name.trim()) return 'Full name is required.';
    if (name.trim().length < 2) return 'Please enter the member’s full name.';
    const phoneCheck = normalizePhoneToE164(phone);
    if (!phoneCheck.valid) {
      return (
        phoneCheck.error ??
        'Please enter a valid 10-digit Indian mobile number (e.g., +91 98765 43210).'
      );
    }
    const trimmedEmail = email.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      return 'Please enter a valid email address or leave it blank.';
    }
    if (dateOfBirth.trim() && dateOfBirth.trim() > todayIso) {
      return 'Date of birth cannot be in the future.';
    }
    const trimmedPhoto = avatarUrl.trim();
    if (trimmedPhoto) {
      const lower = trimmedPhoto.toLowerCase();
      if (
        !lower.startsWith('https://') &&
        !lower.startsWith('http://') &&
        !lower.startsWith('data:image/')
      ) {
        return 'Member photo URL must start with https:// or http://.';
      }
    }
    return null;
  };

  const validateStep2 = (): string | null => {
    if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      return 'Please select a valid membership start date.';
    }
    if (onboardingMode === 'TRIAL') {
      if (!trialSummary.valid) return trialSummary.error;
      return null;
    }
    // Paid mode
    if (!selectedPlan) {
      return 'Please select a membership plan for paid onboarding.';
    }
    if (paidSummary.discountError) return paidSummary.discountError;
    if (paidSummary.paymentError) return paidSummary.paymentError;
    if (
      canRecordPayment &&
      paidSummary.receivedMinor > 0 &&
      paymentDate &&
      !/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)
    ) {
      return 'Please enter a valid payment date.';
    }
    return null;
  };

  const handleNext = () => {
    setFieldError(null);
    if (step === 1) {
      const err = validateStep1();
      if (err) {
        setFieldError(err);
        return;
      }
      setStep(2);
    } else if (step === 2) {
      const err = validateStep2();
      if (err) {
        setFieldError(err);
        return;
      }
      setStep(3);
    }
  };

  const handleBack = () => {
    setFieldError(null);
    if (step === 3) setStep(2);
    else if (step === 2) setStep(1);
  };

  const handleConfirmCreate = async () => {
    if (submitting) return;
    const err1 = validateStep1();
    if (err1) {
      setFieldError(err1);
      setStep(1);
      return;
    }
    const err2 = validateStep2();
    if (err2) {
      setFieldError(err2);
      setStep(2);
      return;
    }

    setFieldError(null);
    setSubmitting(true);
    try {
      const discountValuePayload =
        onboardingMode === 'PAID'
          ? discountType === 'FIXED'
            ? Math.round((Number(discountValue) || 0) * 100)
            : Number(discountValue) || 0
          : 0;

      const res = await apiFetch<CreatedMemberWizardResult>(
        `/api/gym/${gymId}/members`,
        {
          method: 'POST',
          body: {
            name: name.trim(),
            phone: phone.trim(),
            email: email.trim() || undefined,
            dateOfBirth: dateOfBirth.trim() || undefined,
            gender,
            address: address.trim() || undefined,
            emergencyContact: emergencyContact.trim() || undefined,
            avatarUrl: avatarUrl.trim() || undefined,
            notes: notes.trim() || undefined,
            whatsappOptIn,
            onboardingMode,
            planId: planId || undefined,
            startDate,
            trialDays:
              onboardingMode === 'TRIAL' ? trialSummary.days : undefined,
            discountType: onboardingMode === 'PAID' ? discountType : 'NONE',
            discountValue: discountValuePayload,
            discountReason:
              onboardingMode === 'PAID' ? discountReason.trim() : '',
            initialPaymentMinor:
              onboardingMode === 'PAID' && canRecordPayment
                ? paidSummary.receivedMinor
                : 0,
            paymentMethod:
              onboardingMode === 'PAID' ? paymentMethod : undefined,
            paymentDate:
              onboardingMode === 'PAID' && paidSummary.receivedMinor > 0
                ? paymentDate || todayIso
                : undefined,
            transactionReference:
              onboardingMode === 'PAID' && transactionReference.trim()
                ? transactionReference.trim()
                : undefined,
            paymentNotes:
              onboardingMode === 'PAID' && paymentNotes.trim()
                ? paymentNotes.trim()
                : undefined,
            idempotencyKey,
          },
        }
      );

      setCreatedResult(res);
      await onCreated(res);
    } catch (err) {
      setFieldError(
        err instanceof ApiError ? err.message : 'Failed to create member.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const resetForAnother = () => {
    setCreatedResult(null);
    setStep(1);
    setIdempotencyKey(createSessionIdempotencyKey(gymId));
    setName('');
    setPhone('');
    setEmail('');
    setDateOfBirth('');
    setGender('Unspecified');
    setAddress('');
    setEmergencyContact('');
    setAvatarUrl('');
    setNotes('');
    setWhatsappOptIn(true);
    setOnboardingMode('PAID');
    setStartDate(todayIso);
    setTrialDaysInput('7');
    setDiscountType('NONE');
    setDiscountValue('0');
    setDiscountReason('');
    setTransactionReference('');
    setPaymentDate(todayIso);
    setPaymentNotes('');
    setFieldError(null);
    if (activePlans[0]) {
      handlePlanChange(activePlans[0].id);
    }
  };

  const stepsMeta: Array<{ num: MemberWizardStep; label: string }> = [
    { num: 1, label: 'Member Profile' },
    { num: 2, label: 'Membership & Payment' },
    { num: 3, label: 'Review & Create' },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add new member"
      data-testid="add-member-wizard-modal"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-[#1E2328] flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[#F5F7F6]">
                {createdResult ? 'Member Created' : 'Add New Member'}
              </h2>
            </div>
            <p className="text-xs text-[#848D95] mt-0.5">
              {gymName
                ? `Onboarding into ${gymName} · Automatic Member ID generated on creation`
                : 'Three-step member onboarding with automatic Member ID'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-2 rounded-xl text-[#8C949C] hover:text-white hover:bg-[#1B2026] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Stepper Bar (hidden on success screen) */}
        {!createdResult && (
          <div
            data-testid="member-wizard-stepper"
            className="px-5 sm:px-6 py-3 bg-[#0E1114] border-b border-[#1E2328]"
          >
            <ol className="grid grid-cols-3 gap-2">
              {stepsMeta.map((s) => {
                const isDone = step > s.num;
                const isCurrent = step === s.num;
                return (
                  <li
                    key={s.num}
                    data-testid={`wizard-step-indicator-${s.num}`}
                    className={`flex items-center gap-2 rounded-xl px-2.5 py-2 border text-xs transition-colors ${
                      isCurrent
                        ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300 font-semibold'
                        : isDone
                          ? 'bg-[#14191E] border-emerald-500/20 text-[#D6DCE2]'
                          : 'bg-[#111418] border-[#1D2227] text-[#6E7780]'
                    }`}
                  >
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-mono shrink-0 ${
                        isCurrent
                          ? 'bg-emerald-500 text-[#04140A] font-bold'
                          : isDone
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-[#1B2026] text-[#7E8790]'
                      }`}
                    >
                      {isDone ? <Check className="w-3 h-3" /> : s.num}
                    </span>
                    <span className="truncate">{s.label}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-4">
          {fieldError && (
            <div
              role="alert"
              data-testid="wizard-error-banner"
              className="rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{fieldError}</span>
            </div>
          )}

          {/* SUCCESS SCREEN */}
          {createdResult ? (
            <div data-testid="wizard-success-screen" className="space-y-5">
              <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-5 text-center space-y-2.5">
                <CheckCircle2
                  className="w-9 h-9 text-emerald-400 mx-auto"
                  aria-hidden="true"
                />
                <h3 className="text-base font-bold text-[#F5F7F6]">
                  {createdResult.member.name} has been added
                </h3>
                <div className="inline-flex items-center gap-2 rounded-xl bg-[#0B0D0F] border border-emerald-500/40 px-4 py-2">
                  <span className="text-[11px] uppercase tracking-wider text-[#848D95]">
                    Member ID
                  </span>
                  <span
                    data-testid="created-member-code"
                    className="text-sm font-mono font-bold text-emerald-300"
                  >
                    {createdResult.member.memberCode}
                  </span>
                </div>
                <p className="text-xs text-[#A3ACB5]">
                  They can sign in via Member Login using{' '}
                  <span className="font-mono text-[#E5EAE8]">
                    {createdResult.member.phone}
                  </span>{' '}
                  and SMS OTP.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-[#0C0F12] border border-[#1E2328] p-3.5 space-y-1">
                  <p className="text-[11px] uppercase tracking-wider text-[#7E8790]">
                    Membership
                  </p>
                  <p className="font-semibold text-[#F5F7F6]">
                    {createdResult.membership?.planName ?? 'No plan assigned'}
                  </p>
                  {createdResult.membership && (
                    <p className="text-[#8C949C] font-mono">
                      {createdResult.membership.isTrial ? 'Trial · ' : 'Paid · '}
                      {formatDisplayDate(createdResult.membership.startDate)} →{' '}
                      {formatDisplayDate(createdResult.membership.endDate)}
                    </p>
                  )}
                </div>

                <div className="rounded-xl bg-[#0C0F12] border border-[#1E2328] p-3.5 space-y-1">
                  <p className="text-[11px] uppercase tracking-wider text-[#7E8790]">
                    Payment &amp; Balance
                  </p>
                  {createdResult.membership?.isTrial ? (
                    <>
                      <p className="font-semibold text-sky-300">
                        Trial Membership — ₹0 Billed
                      </p>
                      <p className="text-[#8C949C]">No invoice or payment created</p>
                    </>
                  ) : createdResult.invoice ? (
                    <>
                      <p className="font-semibold text-[#F5F7F6] font-mono tabular-nums">
                        Paid{' '}
                        {formatCurrencyMinor(
                          createdResult.invoice.amountPaidMinor,
                          currency
                        )}{' '}
                        of{' '}
                        {formatCurrencyMinor(
                          createdResult.invoice.totalMinor,
                          currency
                        )}
                      </p>
                      <p className="text-[#8C949C] font-mono tabular-nums">
                        Remaining Due:{' '}
                        <span
                          className={
                            createdResult.invoice.balanceDueMinor > 0
                              ? 'text-amber-300 font-semibold'
                              : 'text-emerald-300 font-semibold'
                          }
                        >
                          {formatCurrencyMinor(
                            createdResult.invoice.balanceDueMinor,
                            currency
                          )}
                        </span>{' '}
                        ({createdResult.invoice.status.replace('_', ' ')})
                      </p>
                    </>
                  ) : (
                    <p className="text-[#8C949C]">No invoice generated</p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={resetForAnother}
                  data-testid="wizard-add-another-btn"
                  className="min-h-[42px] px-4 rounded-xl bg-[#161B20] hover:bg-[#20262D] border border-[#262D34] text-xs font-semibold text-[#E5EAE8] cursor-pointer"
                >
                  Add Another Member
                </button>
                {onViewMember && (
                  <button
                    type="button"
                    onClick={() => {
                      onViewMember(createdResult.member.id);
                      onClose();
                    }}
                    data-testid="wizard-view-member-btn"
                    className="min-h-[42px] px-4 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-xs font-semibold text-emerald-300 cursor-pointer"
                  >
                    View Member Profile
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  data-testid="wizard-done-btn"
                  className="min-h-[42px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : step === 1 ? (
            /* STEP 1 — MEMBER PROFILE */
            <div data-testid="wizard-step-1" className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="text-xs font-medium text-[#A9B2BA]">
                    Full Name <span className="text-red-400">*</span>
                  </label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Riya Kapoor"
                    data-testid="add-member-name"
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500/60 focus:outline-none text-sm text-[#F5F7F6]"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-[#A9B2BA]">
                    Mobile Number <span className="text-red-400">*</span>
                  </label>
                  <input
                    required
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98450 55443"
                    data-testid="add-member-phone"
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500/60 focus:outline-none text-sm font-mono text-[#F5F7F6]"
                  />
                  <p className="text-[11px] text-[#7E8790] mt-1">
                    Used for Member Login (Phone + OTP) &amp; WhatsApp updates.
                  </p>
                </div>

                <div>
                  <label className="text-xs font-medium text-[#A9B2BA]">
                    Email Address (Optional)
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="riya@example.com"
                    data-testid="add-member-email"
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500/60 focus:outline-none text-sm text-[#F5F7F6]"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-[#A9B2BA]">
                    Date of Birth (Optional)
                  </label>
                  <input
                    type="date"
                    value={dateOfBirth}
                    max={todayIso}
                    onChange={(e) => setDateOfBirth(e.target.value)}
                    data-testid="add-member-dob"
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500/60 focus:outline-none text-sm font-mono text-[#F5F7F6] [color-scheme:dark]"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-[#A9B2BA]">
                    Gender
                  </label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value)}
                    data-testid="add-member-gender"
                    className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500/60 focus:outline-none text-sm text-[#F5F7F6]"
                  >
                    {GENDER_OPTIONS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="text-xs font-medium text-[#A9B2BA]">
                    Address (Optional)
                  </label>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Indiranagar, Bengaluru"
                    data-testid="add-member-address"
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500/60 focus:outline-none text-sm text-[#F5F7F6]"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-[#A9B2BA]">
                    Emergency Contact (Optional)
                  </label>
                  <input
                    value={emergencyContact}
                    onChange={(e) => setEmergencyContact(e.target.value)}
                    placeholder="Name & phone number"
                    data-testid="add-member-emergency"
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500/60 focus:outline-none text-sm text-[#F5F7F6]"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-[#A9B2BA]">
                    Member Photo URL (Optional)
                  </label>
                  <input
                    type="url"
                    value={avatarUrl}
                    onChange={(e) => setAvatarUrl(e.target.value)}
                    placeholder="https://..."
                    data-testid="add-member-photo"
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500/60 focus:outline-none text-sm text-[#F5F7F6]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="text-xs font-medium text-[#A9B2BA]">
                    Notes (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Goals, trainer notes, medical considerations..."
                    data-testid="add-member-notes"
                    className="w-full mt-1 px-3.5 py-2.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500/60 focus:outline-none text-sm text-[#F5F7F6]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-[#CFD5DB] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={whatsappOptIn}
                  onChange={(e) => setWhatsappOptIn(e.target.checked)}
                  data-testid="add-member-whatsapp-optin"
                  className="rounded border-[#2A3138] bg-[#0B0D0F] accent-emerald-500"
                />
                <span>Opt in to WhatsApp reminders and birthday wishes</span>
              </label>

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#1E2328]">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-4 rounded-xl bg-[#161B20] hover:bg-[#1E242A] text-xs font-semibold text-[#A9B2BA] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleNext}
                  data-testid="wizard-step-1-next"
                  className="min-h-[42px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Next: Membership &amp; Payment</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : step === 2 ? (
            /* STEP 2 — MEMBERSHIP & PAYMENT */
            <div data-testid="wizard-step-2" className="space-y-4">
              {/* Onboarding Mode Switcher */}
              <div>
                <p className="text-xs font-medium text-[#A9B2BA] mb-2">
                  Membership Type
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="wizard-mode-paid"
                    onClick={() => {
                      setOnboardingMode('PAID');
                      setFieldError(null);
                    }}
                    className={`rounded-2xl p-3.5 border text-left transition-colors cursor-pointer ${
                      onboardingMode === 'PAID'
                        ? 'bg-emerald-500/10 border-emerald-500/50 text-[#F5F7F6]'
                        : 'bg-[#0C0F12] border-[#1E2328] text-[#9AA3AC] hover:border-[#2C343D]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold inline-flex items-center gap-1.5">
                        <CreditCard
                          className="w-4 h-4 text-emerald-400"
                          aria-hidden="true"
                        />
                        Paid Membership
                      </span>
                      {onboardingMode === 'PAID' && (
                        <Check className="w-4 h-4 text-emerald-400" />
                      )}
                    </div>
                    <p className="text-[11px] text-[#848D95] mt-1">
                      Assign a plan with full, partial, or pay-later billing.
                    </p>
                  </button>

                  <button
                    type="button"
                    data-testid="wizard-mode-trial"
                    onClick={() => {
                      setOnboardingMode('TRIAL');
                      setFieldError(null);
                    }}
                    className={`rounded-2xl p-3.5 border text-left transition-colors cursor-pointer ${
                      onboardingMode === 'TRIAL'
                        ? 'bg-sky-500/10 border-sky-500/50 text-[#F5F7F6]'
                        : 'bg-[#0C0F12] border-[#1E2328] text-[#9AA3AC] hover:border-[#2C343D]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold inline-flex items-center gap-1.5">
                        <Sparkles
                          className="w-4 h-4 text-sky-400"
                          aria-hidden="true"
                        />
                        Trial Membership
                      </span>
                      {onboardingMode === 'TRIAL' && (
                        <Check className="w-4 h-4 text-sky-400" />
                      )}
                    </div>
                    <p className="text-[11px] text-[#848D95] mt-1">
                      Custom trial days (1–{MAX_MEMBER_TRIAL_DAYS}d). No invoice or payment created.
                    </p>
                  </button>
                </div>
              </div>

              {/* Plan & Start Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="text-xs font-medium text-[#A9B2BA]">
                    {onboardingMode === 'TRIAL'
                      ? 'Reference Plan (Optional)'
                      : 'Membership Plan'}
                    {onboardingMode === 'PAID' && (
                      <span className="text-red-400"> *</span>
                    )}
                  </label>
                  <select
                    value={planId}
                    onChange={(e) => handlePlanChange(e.target.value)}
                    data-testid="wizard-plan-select"
                    className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500/60 focus:outline-none text-sm text-[#F5F7F6]"
                  >
                    <option value="">
                      {onboardingMode === 'TRIAL'
                        ? 'General Gym Trial'
                        : 'Select a membership plan'}
                    </option>
                    {activePlans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {formatCurrencyMinor(p.priceMinor, currency)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium text-[#A9B2BA]">
                    Start Date <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    data-testid="wizard-start-date"
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500/60 focus:outline-none text-sm font-mono text-[#F5F7F6] [color-scheme:dark]"
                  />
                </div>
              </div>

              {/* TRIAL BRANCH */}
              {onboardingMode === 'TRIAL' ? (
                <div
                  data-testid="wizard-trial-panel"
                  className="rounded-2xl bg-[#0C1015] border border-sky-500/30 p-4 space-y-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-sky-300">
                      Custom Trial Duration (Days)
                    </label>
                    <div className="flex items-center gap-1.5">
                      {[3, 7, 14, 30].map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setTrialDaysInput(String(d))}
                          className={`px-2 py-0.5 rounded-lg text-[11px] font-mono border cursor-pointer ${
                            trialDaysInput === String(d)
                              ? 'bg-sky-500/20 border-sky-400/50 text-sky-200 font-semibold'
                              : 'bg-[#12171D] border-[#242B33] text-[#8C949C] hover:text-white'
                          }`}
                        >
                          {d}d
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                    <div>
                      <input
                        type="number"
                        min={1}
                        max={MAX_MEMBER_TRIAL_DAYS}
                        step={1}
                        value={trialDaysInput}
                        onChange={(e) => setTrialDaysInput(e.target.value)}
                        data-testid="wizard-trial-days-input"
                        className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                      />
                      <p className="text-[11px] text-[#7E8790] mt-1">
                        Enter 1 to {MAX_MEMBER_TRIAL_DAYS} whole days.
                      </p>
                    </div>

                    <div className="rounded-xl bg-[#0B0D0F] border border-[#1E252D] px-3.5 py-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-[#7E8790]">
                        Auto-Calculated Trial Expiry
                      </p>
                      <p
                        data-testid="wizard-trial-expiry-preview"
                        className="text-sm font-mono font-semibold text-sky-300 mt-0.5"
                      >
                        {trialSummary.valid && trialSummary.expiryIso
                          ? formatDisplayDate(trialSummary.expiryIso)
                          : 'Enter valid trial days'}
                      </p>
                    </div>
                  </div>

                  <p className="text-[11px] text-[#8C949C] leading-relaxed">
                    Trial memberships collect <strong className="text-[#E5EAE8]">₹0</strong> and
                    generate <strong className="text-[#E5EAE8]">no invoice or payment record</strong>.
                    This applies only to this member and never affects your gym&apos;s GymFlow subscription trial.
                  </p>
                </div>
              ) : (
                /* PAID BRANCH */
                <div data-testid="wizard-paid-panel" className="space-y-4">
                  {/* Discount row */}
                  {selectedPlan && selectedPlan.discountAllowed && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="text-xs text-[#A9B2BA]">Discount Type</label>
                        <select
                          value={discountType}
                          onChange={(e) =>
                            setDiscountType(e.target.value as DiscountType)
                          }
                          data-testid="wizard-discount-type"
                          className="w-full min-h-[42px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                        >
                          <option value="NONE">No Discount</option>
                          <option value="PERCENTAGE">Percentage (%)</option>
                          <option value="FIXED">Fixed ({currency})</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-xs text-[#A9B2BA]">
                          Discount Value
                        </label>
                        <input
                          type="number"
                          min={0}
                          disabled={discountType === 'NONE'}
                          value={discountValue}
                          onChange={(e) => setDiscountValue(e.target.value)}
                          data-testid="wizard-discount-value"
                          className="w-full min-h-[42px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] disabled:opacity-40 text-sm font-mono text-[#F5F7F6]"
                        />
                      </div>
                      <div>
                        <label className="text-xs text-[#A9B2BA]">
                          Discount Reason
                        </label>
                        <input
                          disabled={discountType === 'NONE'}
                          value={discountReason}
                          onChange={(e) => setDiscountReason(e.target.value)}
                          placeholder="Promo / referral"
                          className="w-full min-h-[42px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] disabled:opacity-40 text-sm text-[#F5F7F6]"
                        />
                      </div>
                    </div>
                  )}

                  {/* Fee Breakdown Card */}
                  {selectedPlan && (
                    <div className="rounded-2xl bg-[#0C0F12] border border-[#1E2328] p-4 space-y-2 text-xs">
                      <div className="flex items-center justify-between text-[#9AA3AC]">
                        <span>
                          {selectedPlan.name}
                          {paidSummary.expiryIso
                            ? ` (ends ${formatDisplayDate(paidSummary.expiryIso)})`
                            : ''}
                        </span>
                        <span className="font-mono tabular-nums text-[#E5EAE8]">
                          {formatCurrencyMinor(paidSummary.subtotalMinor, currency)}
                        </span>
                      </div>
                      {paidSummary.discountMinor > 0 && (
                        <div className="flex items-center justify-between text-emerald-300">
                          <span>Discount</span>
                          <span className="font-mono tabular-nums">
                            -{formatCurrencyMinor(paidSummary.discountMinor, currency)}
                          </span>
                        </div>
                      )}
                      {paidSummary.taxMinor > 0 && (
                        <div className="flex items-center justify-between text-[#9AA3AC]">
                          <span>Tax ({paidSummary.taxRate}%)</span>
                          <span className="font-mono tabular-nums text-[#E5EAE8]">
                            {formatCurrencyMinor(paidSummary.taxMinor, currency)}
                          </span>
                        </div>
                      )}
                      <div className="pt-2 border-t border-[#1E2328] flex items-center justify-between text-sm font-semibold">
                        <span className="text-[#F5F7F6]">Total Membership Fee</span>
                        <span
                          data-testid="wizard-total-fee"
                          className="font-mono tabular-nums text-emerald-400"
                        >
                          {formatCurrencyMinor(paidSummary.totalMinor, currency)}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Payment Collection */}
                  {canRecordPayment && selectedPlan && (
                    <div className="rounded-2xl bg-[#0C0F12] border border-[#1E2328] p-4 space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#E5EAE8]">
                          Payment Collection (Full, Partial, or Pay Later)
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setAmountReceivedInr(
                                String(Number((paidSummary.totalMinor / 100).toFixed(2)))
                              )
                            }
                            className="px-2 py-0.5 rounded-lg text-[11px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 cursor-pointer"
                          >
                            Full
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setAmountReceivedInr(
                                String(
                                  Number(
                                    (
                                      Math.round(paidSummary.totalMinor / 2) / 100
                                    ).toFixed(2)
                                  )
                                )
                              )
                            }
                            className="px-2 py-0.5 rounded-lg text-[11px] bg-amber-500/15 text-amber-300 border border-amber-500/30 cursor-pointer"
                          >
                            50%
                          </button>
                          <button
                            type="button"
                            onClick={() => setAmountReceivedInr('0')}
                            className="px-2 py-0.5 rounded-lg text-[11px] bg-[#171C21] text-[#A3ACB5] border border-[#262E36] cursor-pointer"
                          >
                            ₹0 Later
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-xs text-[#A9B2BA]">
                            Payment Amount Received ({currency})
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={amountReceivedInr}
                            onChange={(e) => setAmountReceivedInr(e.target.value)}
                            data-testid="wizard-amount-received"
                            className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono tabular-nums text-[#F5F7F6]"
                          />
                        </div>

                        <div>
                          <label className="text-xs text-[#A9B2BA]">
                            Remaining Amount Due
                          </label>
                          <div
                            data-testid="wizard-remaining-due"
                            className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#111519] border border-[#1E242A] flex items-center justify-between text-sm font-mono tabular-nums"
                          >
                            <span
                              className={
                                paidSummary.remainingDueMinor > 0
                                  ? 'text-amber-300 font-semibold'
                                  : 'text-emerald-400 font-semibold'
                              }
                            >
                              {formatCurrencyMinor(
                                paidSummary.remainingDueMinor,
                                currency
                              )}
                            </span>
                            <span
                              data-testid="wizard-payment-status-badge"
                              className={`text-[11px] font-sans font-semibold px-2 py-0.5 rounded-md ${
                                paidSummary.paymentStatus === 'PAID'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : paidSummary.paymentStatus === 'PARTIALLY_PAID'
                                    ? 'bg-amber-500/15 text-amber-300'
                                    : 'bg-red-500/15 text-red-300'
                              }`}
                            >
                              {paidSummary.paymentStatusLabel}
                            </span>
                          </div>
                        </div>

                        <div>
                          <label className="text-xs text-[#A9B2BA]">
                            Payment Method
                          </label>
                          <select
                            value={paymentMethod}
                            onChange={(e) =>
                              setPaymentMethod(e.target.value as PaymentMethod)
                            }
                            data-testid="wizard-payment-method"
                            className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                          >
                            {PAYMENT_METHODS.map((pm) => (
                              <option key={pm.value} value={pm.value}>
                                {pm.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="text-xs text-[#A9B2BA]">
                            Payment Date
                          </label>
                          <input
                            type="date"
                            value={paymentDate}
                            onChange={(e) => setPaymentDate(e.target.value)}
                            data-testid="wizard-payment-date"
                            className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6] [color-scheme:dark]"
                          />
                        </div>

                        <div>
                          <label className="text-xs text-[#A9B2BA]">
                            Transaction Reference (Optional)
                          </label>
                          <input
                            value={transactionReference}
                            onChange={(e) =>
                              setTransactionReference(e.target.value)
                            }
                            placeholder="UPI UTR / Receipt #"
                            data-testid="wizard-transaction-ref"
                            className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                          />
                        </div>

                        <div>
                          <label className="text-xs text-[#A9B2BA]">
                            Payment Remarks (Optional)
                          </label>
                          <input
                            value={paymentNotes}
                            onChange={(e) => setPaymentNotes(e.target.value)}
                            placeholder="Balance promised by 15th"
                            data-testid="wizard-payment-notes"
                            className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#1E2328]">
                <button
                  type="button"
                  onClick={handleBack}
                  data-testid="wizard-step-2-back"
                  className="min-h-[42px] px-4 rounded-xl bg-[#161B20] hover:bg-[#1E242A] text-xs font-semibold text-[#CFD5DB] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={handleNext}
                  data-testid="wizard-step-2-next"
                  className="min-h-[42px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Next: Review &amp; Confirm</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : (
            /* STEP 3 — REVIEW & CREATE MEMBER */
            <div data-testid="wizard-step-3" className="space-y-4">
              {/* Profile Summary */}
              <div className="rounded-2xl bg-[#0C0F12] border border-[#1E2328] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-400 inline-flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5" aria-hidden="true" />
                    Member Profile
                  </h3>
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="text-[11px] text-[#8C949C] hover:text-emerald-300 cursor-pointer"
                  >
                    Edit
                  </button>
                </div>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  <div>
                    <dt className="text-[#7E8790]">Full Name</dt>
                    <dd className="font-semibold text-[#F5F7F6]">{name.trim()}</dd>
                  </div>
                  <div>
                    <dt className="text-[#7E8790]">Mobile Number</dt>
                    <dd className="font-mono text-[#E5EAE8]">{phone.trim()}</dd>
                  </div>
                  {email.trim() && (
                    <div>
                      <dt className="text-[#7E8790]">Email</dt>
                      <dd className="text-[#D6DCE2]">{email.trim()}</dd>
                    </div>
                  )}
                  {dateOfBirth && (
                    <div>
                      <dt className="text-[#7E8790]">Date of Birth</dt>
                      <dd className="font-mono text-[#D6DCE2]">
                        {formatDisplayDate(dateOfBirth)}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-[#7E8790]">Gender</dt>
                    <dd className="text-[#D6DCE2]">{gender}</dd>
                  </div>
                  {address.trim() && (
                    <div>
                      <dt className="text-[#7E8790]">Address</dt>
                      <dd className="text-[#D6DCE2]">{address.trim()}</dd>
                    </div>
                  )}
                  {emergencyContact.trim() && (
                    <div>
                      <dt className="text-[#7E8790]">Emergency Contact</dt>
                      <dd className="text-[#D6DCE2]">{emergencyContact.trim()}</dd>
                    </div>
                  )}
                </dl>
              </div>

              {/* Membership Summary */}
              <div className="rounded-2xl bg-[#0C0F12] border border-[#1E2328] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-400 inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                    Membership Details
                  </h3>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="text-[11px] text-[#8C949C] hover:text-emerald-300 cursor-pointer"
                  >
                    Edit
                  </button>
                </div>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  <div>
                    <dt className="text-[#7E8790]">Membership Type</dt>
                    <dd className="font-semibold text-[#F5F7F6]">
                      {onboardingMode === 'TRIAL'
                        ? `Trial Membership (${trialSummary.days} day${trialSummary.days === 1 ? '' : 's'})`
                        : 'Paid Membership'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#7E8790]">Plan</dt>
                    <dd className="text-[#E5EAE8]">
                      {selectedPlan
                        ? selectedPlan.name
                        : onboardingMode === 'TRIAL'
                          ? `${trialSummary.days}-Day Trial`
                          : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#7E8790]">Start Date</dt>
                    <dd className="font-mono text-[#E5EAE8]">
                      {formatDisplayDate(startDate)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#7E8790]">Expiry Date</dt>
                    <dd className="font-mono text-[#E5EAE8]">
                      {onboardingMode === 'TRIAL'
                        ? trialSummary.expiryIso
                          ? formatDisplayDate(trialSummary.expiryIso)
                          : '—'
                        : paidSummary.expiryIso
                          ? formatDisplayDate(paidSummary.expiryIso)
                          : '—'}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Payment Summary */}
              <div className="rounded-2xl bg-[#0C0F12] border border-[#1E2328] p-4 space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-400 inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Payment Summary
                </h3>
                {onboardingMode === 'TRIAL' ? (
                  <p className="text-xs text-sky-300">
                    Trial Membership — ₹0 payable. No invoice or payment transaction will be created.
                  </p>
                ) : (
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[#7E8790]">Total Membership Fee</span>
                      <span className="font-mono tabular-nums text-[#E5EAE8]">
                        {formatCurrencyMinor(paidSummary.totalMinor, currency)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#7E8790]">Amount Received Now</span>
                      <span className="font-mono tabular-nums font-semibold text-emerald-400">
                        {formatCurrencyMinor(paidSummary.receivedMinor, currency)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#7E8790]">Remaining Balance Due</span>
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          paidSummary.remainingDueMinor > 0
                            ? 'text-amber-300'
                            : 'text-emerald-400'
                        }`}
                      >
                        {formatCurrencyMinor(paidSummary.remainingDueMinor, currency)}
                      </span>
                    </div>
                    <div className="flex justify-between pt-1.5 border-t border-[#1E2328]">
                      <span className="text-[#7E8790]">Payment Status</span>
                      <span className="font-semibold text-[#F5F7F6]">
                        {paidSummary.paymentStatusLabel}
                        {paidSummary.receivedMinor > 0
                          ? ` · ${paymentMethod}`
                          : ''}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#7E8790]">Membership Status</span>
                      <span
                        className={`font-semibold ${
                          paidSummary.paymentStatus === 'PAID'
                            ? 'text-emerald-400'
                            : 'text-amber-300'
                        }`}
                      >
                        {paidSummary.paymentStatus === 'PAID'
                          ? 'Active (upon verified payment)'
                          : paidSummary.paymentStatus === 'PARTIALLY_PAID'
                            ? 'Pending Payment (unless partial policy enabled)'
                            : 'Pending Payment (check-in blocked until paid)'}
                      </span>
                    </div>
                    {transactionReference.trim() && (
                      <div className="flex justify-between">
                        <span className="text-[#7E8790]">Transaction Ref</span>
                        <span className="font-mono text-[#CFD5DB]">
                          {transactionReference.trim()}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#1E2328]">
                <button
                  type="button"
                  onClick={handleBack}
                  disabled={submitting}
                  data-testid="wizard-step-3-back"
                  className="min-h-[42px] px-4 rounded-xl bg-[#161B20] hover:bg-[#1E242A] disabled:opacity-50 text-xs font-semibold text-[#CFD5DB] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmCreate()}
                  disabled={submitting}
                  data-testid="wizard-confirm-create"
                  className="min-h-[44px] px-6 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {submitting ? 'Creating Member...' : 'Confirm & Create Member'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
