import type {
  BillingInterval,
  GymRecord,
  GymStatus,
  InvoiceStatus,
  SaaSPlanDefinition,
  SaasInvoiceRecord,
  SaasPaymentMethod,
  SaasPaymentRecord,
  SaasSubscription,
  TenantDeletionState,
} from '../../types/saas';
import {
  addCalendarDays,
  addCalendarMonths,
  DEFAULT_GYM_TIMEZONE,
  diffCalendarDays,
  getGymLocalDateIso,
  isValidIsoDate,
} from './dateCalculations.ts';
import { formatCurrencyMinor } from './paymentCalculations.ts';

export const SAAS_PAYMENT_WINDOW_DAYS = 7;
export const TRIAL_DURATION_DAYS = 7;

export const ALLOWED_SAAS_PAYMENT_METHODS: readonly SaasPaymentMethod[] = [
  'CASH',
  'UPI',
  'BANK_TRANSFER',
  'CARD',
  'OTHER',
] as const;

export function formatSaasPaymentMethodLabel(
  method: SaasPaymentMethod | undefined | null
): string {
  switch (method) {
    case 'CASH':
      return 'Cash';
    case 'UPI':
      return 'UPI';
    case 'BANK_TRANSFER':
      return 'Bank Transfer';
    case 'CARD':
      return 'Card';
    case 'OTHER':
      return 'Other';
    default:
      return 'Bank Transfer';
  }
}

export function formatBillingIntervalLabel(
  interval: BillingInterval | null | undefined
): string {
  switch (interval) {
    case 'MONTHLY':
      return 'Monthly';
    case 'QUARTERLY':
      return 'Quarterly';
    case 'HALF_YEARLY':
      return 'Half-Yearly';
    case 'YEARLY':
      return 'Yearly';
    default:
      return 'No Cycle';
  }
}

/**
 * Formats plan & cycle cleanly without duplicate parenthetical cycle text,
 * e.g. ("GymFlow Growth (Quarterly)", "QUARTERLY") -> "Growth · Quarterly".
 */
export function formatPlanWithCycle(
  planName: string | null | undefined,
  interval: BillingInterval | null | undefined
): string {
  const rawPlan = (planName ?? '').trim();
  const stripped = rawPlan
    .replace(/^GymFlow\s+/i, '')
    .replace(/\s*\((Monthly|Quarterly|Half-Yearly|Yearly|Annual)\)\s*$/i, '')
    .trim();
  const cleanPlan = stripped || rawPlan || 'Subscription';
  if (!interval) return cleanPlan;
  return `${cleanPlan} · ${formatBillingIntervalLabel(interval)}`;
}

export function getBillingIntervalMonths(interval: BillingInterval): number {
  switch (interval) {
    case 'MONTHLY':
      return 1;
    case 'QUARTERLY':
      return 3;
    case 'HALF_YEARLY':
      return 6;
    case 'YEARLY':
      return 12;
  }
}

export type SaasDisplayStatus =
  | 'PAID'
  | 'TRIAL'
  | 'TRIAL_EXPIRED'
  | 'PENDING'
  | 'DUE_SOON'
  | 'DUE_TODAY'
  | 'OVERDUE'
  | 'PARTIALLY_PAID'
  | 'REFUNDED'
  | 'SUSPENDED'
  | 'CANCELLED';

export interface SaasPaymentEligibilityInput {
  gymStatus: GymStatus;
  subscription: SaasSubscription | null;
  todayIso: string;
  outstandingMinor: number;
  earliestOpenInvoiceDueDateIso?: string | null;
  hasPartialOpenInvoice?: boolean;
  /**
   * Preserves existing GymFlow policy allowing collection on overdue/unpaid suspended
   * tenants (e.g. PAST_DUE or open balance settlement) while hiding payment collection
   * for suspended tenants that do not have an overdue or unpaid balance.
   */
  allowSuspendedOverdueCollection?: boolean;
}

export interface SaasPaymentEligibilityResult {
  eligible: boolean;
  reason:
    | 'OVERDUE'
    | 'DUE_TODAY'
    | 'DUE_WITHIN_7_DAYS'
    | 'NOT_YET_DUE'
    | 'TRIAL_ACTIVE'
    | 'TRIAL_EXPIRED'
    | 'CANCELLED'
    | 'SUSPENDED_NOT_ALLOWED'
    | 'NO_BILLING_RECORD';
  daysUntilBilling: number | null;
  effectiveBillingDateIso: string | null;
  billingStatus: SaasDisplayStatus;
}

export type TenantReactivationBlockReason =
  | 'ELIGIBLE'
  | 'ALREADY_ACTIVE'
  | 'DELETION_LOCKED'
  | 'CANCELLED'
  | 'TRIAL_ACTIVE'
  | 'TRIAL_EXPIRED_UNPAID'
  | 'OUTSTANDING_PAYMENT'
  | 'SUBSCRIPTION_PAST_DUE'
  | 'SUBSCRIPTION_EXPIRED'
  | 'NO_VALID_SUBSCRIPTION';

export interface TenantReactivationEligibilityInput {
  gymStatus: GymStatus;
  deletionState?: TenantDeletionState | null;
  subscription: SaasSubscription | null;
  todayIso: string;
  outstandingMinor: number;
}

export interface TenantReactivationEligibilityResult {
  canReactivate: boolean;
  reason: TenantReactivationBlockReason;
  errorCode: string | null;
  errorMessage: string | null;
}

/**
 * Single source of truth for whether a Gym tenant can be manually reactivated.
 * Enforces strict payment-first rules:
 * - Newly created trial tenants (active or expired), overdue, unpaid, expired-unpaid,
 *   past-due, cancelled, deletion-locked, and already-active tenants CANNOT be reactivated.
 * - ONLY suspended tenants with ₹0 outstanding balance and a valid, non-expired PAID
 *   (`ACTIVE`) subscription are eligible for manual reactivation.
 */
export function evaluateTenantReactivationEligibility(
  input: TenantReactivationEligibilityInput
): TenantReactivationEligibilityResult {
  const { gymStatus, deletionState, subscription, todayIso, outstandingMinor } =
    input;

  if (deletionState) {
    return {
      canReactivate: false,
      reason: 'DELETION_LOCKED',
      errorCode: 'TENANT_DELETION_LOCKED',
      errorMessage:
        'This tenant is locked for deletion and cannot change status or be reactivated. Retry deletion to finish removing it.',
    };
  }

  if (gymStatus === 'ACTIVE') {
    return {
      canReactivate: false,
      reason: 'ALREADY_ACTIVE',
      errorCode: null,
      errorMessage: null,
    };
  }

  if (gymStatus === 'CANCELLED' || subscription?.status === 'CANCELLED') {
    return {
      canReactivate: false,
      reason: 'CANCELLED',
      errorCode: 'TENANT_CANCELLED_CANNOT_REACTIVATE',
      errorMessage:
        'Cancelled tenants cannot be reactivated directly because their subscription is cancelled.',
    };
  }

  // Never allow reactivation for any trial tenant (active, expired, or suspended without payment)
  if (gymStatus === 'TRIAL' || subscription?.status === 'TRIAL') {
    const isTrialExpired =
      !subscription ||
      !isValidIsoDate(subscription.endDateIso) ||
      diffCalendarDays(todayIso, subscription.endDateIso) < 0;
    return {
      canReactivate: false,
      reason: isTrialExpired ? 'TRIAL_EXPIRED_UNPAID' : 'TRIAL_ACTIVE',
      errorCode: 'PAYMENT_REQUIRED_FOR_REACTIVATION',
      errorMessage: isTrialExpired
        ? 'Cannot reactivate an expired trial tenant before payment is received. Record payment first.'
        : 'Trial tenants cannot be reactivated without a recorded subscription payment.',
    };
  }

  if (outstandingMinor > 0) {
    return {
      canReactivate: false,
      reason: 'OUTSTANDING_PAYMENT',
      errorCode: 'PAYMENT_REQUIRED_FOR_REACTIVATION',
      errorMessage:
        'Cannot reactivate tenant while an outstanding payment exists. Record payment first.',
    };
  }

  if (!subscription || !isValidIsoDate(subscription.endDateIso)) {
    return {
      canReactivate: false,
      reason: 'NO_VALID_SUBSCRIPTION',
      errorCode: 'SUBSCRIPTION_INVALID_FOR_REACTIVATION',
      errorMessage:
        'Cannot reactivate tenant without a valid active subscription.',
    };
  }

  if (subscription.status === 'PAST_DUE') {
    return {
      canReactivate: false,
      reason: 'SUBSCRIPTION_PAST_DUE',
      errorCode: 'PAYMENT_REQUIRED_FOR_REACTIVATION',
      errorMessage:
        'Cannot reactivate tenant while the subscription is past due. Record payment first.',
    };
  }

  const daysUntilEnd = diffCalendarDays(todayIso, subscription.endDateIso);
  if (daysUntilEnd < 0) {
    return {
      canReactivate: false,
      reason: 'SUBSCRIPTION_EXPIRED',
      errorCode: 'PAYMENT_REQUIRED_FOR_REACTIVATION',
      errorMessage:
        'Cannot reactivate tenant because the subscription has expired. Record payment first.',
    };
  }

  return {
    canReactivate: true,
    reason: 'ELIGIBLE',
    errorCode: null,
    errorMessage: null,
  };
}

/**
 * Evaluates whether Super Admin may record a SaaS payment for a gym tenant.
 * Uses pure UTC calendar day arithmetic (no timezone shifts).
 *
 * Eligible ONLY when:
 * - Subscription's actual billing/renewal date is within the next 7 days (0..7), OR
 * - Subscription/open invoice is already overdue (< 0 days or PAST_DUE), OR
 * - Suspended tenant has an unpaid/overdue balance or expired unpaid subscription.
 *
 * Ineligible when:
 * - Active non-expired Trial with zero outstanding balance,
 * - More than 7 days remain (e.g. 8 days, 15 days, etc.) with no unpaid balance,
 * - Subscription or tenant is CANCELLED,
 * - Tenant is SUSPENDED with zero outstanding balance and a non-expired subscription,
 * - No applicable subscription billing record exists.
 */
export function evaluateSaasPaymentEligibility(
  input: SaasPaymentEligibilityInput
): SaasPaymentEligibilityResult {
  const {
    gymStatus,
    subscription,
    todayIso,
    outstandingMinor,
    earliestOpenInvoiceDueDateIso,
    hasPartialOpenInvoice = false,
    allowSuspendedOverdueCollection = true,
  } = input;

  if (gymStatus === 'CANCELLED' || subscription?.status === 'CANCELLED') {
    return {
      eligible: false,
      reason: 'CANCELLED',
      daysUntilBilling: null,
      effectiveBillingDateIso: null,
      billingStatus: 'CANCELLED',
    };
  }

  if (!subscription || !isValidIsoDate(subscription.endDateIso)) {
    return {
      eligible: false,
      reason: 'NO_BILLING_RECORD',
      daysUntilBilling: null,
      effectiveBillingDateIso: null,
      billingStatus: gymStatus === 'SUSPENDED' ? 'SUSPENDED' : 'PENDING',
    };
  }

  const candidateInvoiceDate =
    outstandingMinor > 0 &&
    earliestOpenInvoiceDueDateIso &&
    isValidIsoDate(earliestOpenInvoiceDueDateIso)
      ? earliestOpenInvoiceDueDateIso
      : null;

  const effectiveBillingDateIso =
    candidateInvoiceDate && candidateInvoiceDate < subscription.endDateIso
      ? candidateInvoiceDate
      : subscription.endDateIso;

  const daysUntilBilling = diffCalendarDays(todayIso, effectiveBillingDateIso);

  // Trial lifecycle rules:
  // - Active 7-day trial: display Trial status while allowing early payment collection to convert directly to Active.
  // - Expired trial or partial unpaid balance: Record Payment enabled to convert or settle remaining balance.
  if (gymStatus === 'TRIAL' || subscription.status === 'TRIAL') {
    const trialDaysRemaining = diffCalendarDays(todayIso, subscription.endDateIso);
    if (trialDaysRemaining >= 0 && outstandingMinor === 0) {
      return {
        eligible: true,
        reason: 'TRIAL_ACTIVE',
        daysUntilBilling: trialDaysRemaining,
        effectiveBillingDateIso: subscription.endDateIso,
        billingStatus: 'TRIAL',
      };
    }
    return {
      eligible: true,
      reason: 'TRIAL_EXPIRED',
      daysUntilBilling: trialDaysRemaining,
      effectiveBillingDateIso: subscription.endDateIso,
      billingStatus: hasPartialOpenInvoice ? 'PARTIALLY_PAID' : 'TRIAL_EXPIRED',
    };
  }

  const isOverdue =
    daysUntilBilling < 0 ||
    (subscription.status === 'PAST_DUE' && daysUntilBilling <= 0);
  const isDueToday = !isOverdue && daysUntilBilling === 0;
  const isDueWithinWindow =
    !isOverdue &&
    daysUntilBilling > 0 &&
    daysUntilBilling <= SAAS_PAYMENT_WINDOW_DAYS;

  if (gymStatus === 'SUSPENDED') {
    const hasOverdueOrUnpaidBilling =
      isOverdue ||
      outstandingMinor > 0 ||
      subscription.status === 'PAST_DUE';
    if (allowSuspendedOverdueCollection && hasOverdueOrUnpaidBilling) {
      return {
        eligible: true,
        reason: isOverdue
          ? 'OVERDUE'
          : isDueToday
            ? 'DUE_TODAY'
            : 'DUE_WITHIN_7_DAYS',
        daysUntilBilling,
        effectiveBillingDateIso,
        billingStatus: hasPartialOpenInvoice
          ? 'PARTIALLY_PAID'
          : isOverdue
            ? 'OVERDUE'
            : isDueToday
              ? 'DUE_TODAY'
              : 'PENDING',
      };
    }
    return {
      eligible: false,
      reason: 'SUSPENDED_NOT_ALLOWED',
      daysUntilBilling,
      effectiveBillingDateIso,
      billingStatus:
        outstandingMinor === 0 && daysUntilBilling > SAAS_PAYMENT_WINDOW_DAYS
          ? 'PAID'
          : 'SUSPENDED',
    };
  }

  if (isOverdue) {
    return {
      eligible: true,
      reason: 'OVERDUE',
      daysUntilBilling,
      effectiveBillingDateIso,
      billingStatus: hasPartialOpenInvoice ? 'PARTIALLY_PAID' : 'OVERDUE',
    };
  }

  if (isDueToday) {
    return {
      eligible: true,
      reason: 'DUE_TODAY',
      daysUntilBilling,
      effectiveBillingDateIso,
      billingStatus: hasPartialOpenInvoice ? 'PARTIALLY_PAID' : 'DUE_TODAY',
    };
  }

  if (isDueWithinWindow) {
    return {
      eligible: true,
      reason: 'DUE_WITHIN_7_DAYS',
      daysUntilBilling,
      effectiveBillingDateIso,
      billingStatus: hasPartialOpenInvoice ? 'PARTIALLY_PAID' : 'DUE_SOON',
    };
  }

  if (hasPartialOpenInvoice && outstandingMinor > 0) {
    return {
      eligible: true,
      reason: 'DUE_WITHIN_7_DAYS',
      daysUntilBilling,
      effectiveBillingDateIso,
      billingStatus: 'PARTIALLY_PAID',
    };
  }

  return {
    eligible: false,
    reason: 'NOT_YET_DUE',
    daysUntilBilling,
    effectiveBillingDateIso,
    billingStatus: outstandingMinor > 0 ? 'PENDING' : 'PAID',
  };
}

/**
 * Derives human-readable SaaS invoice display status without mutating stored invoice records.
 */
export function deriveSaasInvoiceDisplayStatus(params: {
  invoiceStatus: InvoiceStatus;
  balanceDueMinor: number;
  amountPaidMinor: number;
  dueDateIso: string;
  todayIso: string;
  hasRefund?: boolean;
  gymStatus?: GymStatus | null;
  subscriptionStatus?: SaasSubscription['status'] | null;
}): SaasDisplayStatus {
  const {
    invoiceStatus,
    balanceDueMinor,
    amountPaidMinor,
    dueDateIso,
    todayIso,
    hasRefund = false,
    gymStatus,
    subscriptionStatus,
  } = params;

  if (invoiceStatus === 'VOID') return 'CANCELLED';
  if (hasRefund && balanceDueMinor === 0) return 'REFUNDED';
  if (balanceDueMinor === 0) return 'PAID';
  if (gymStatus === 'CANCELLED' || subscriptionStatus === 'CANCELLED') {
    return 'CANCELLED';
  }
  if (amountPaidMinor > 0) return 'PARTIALLY_PAID';

  if (isValidIsoDate(dueDateIso) && isValidIsoDate(todayIso)) {
    const daysUntilDue = diffCalendarDays(todayIso, dueDateIso);
    if (daysUntilDue < 0) return 'OVERDUE';
    if (daysUntilDue === 0) return 'DUE_TODAY';
    if (daysUntilDue <= SAAS_PAYMENT_WINDOW_DAYS) return 'DUE_SOON';
  }
  return 'PENDING';
}

export interface ResolveTenantBillingDisplayInput {
  gymStatus: GymStatus;
  subscription: SaasSubscription | null;
  todayIso: string;
  outstandingMinor: number;
  openInvoiceDueDateIso?: string | null;
  lastPaymentDateIso?: string | null;
}

export interface TenantBillingDisplayResult {
  isTrialTenant: boolean;
  trialEndDateIso: string | null;
  trialDaysRemaining: number | null;
  trialExpired: boolean;
  lastPaymentDateIso: string | null;
  lastPaymentLabel: string;
  openInvoiceDueDateIso: string | null;
  openInvoiceOverdue: boolean;
  nextBillingDateIso: string | null;
  nextBillingStatusLabel: string | null;
}

/**
 * Pure source of truth for displaying tenant subscription billing dates and statuses.
 *
 * Guarantees:
 * - Never fabricates a previous payment or substitutes Trial End Date as Last Payment.
 * - Exposes Trial End Date and Open Invoice Due Date separately.
 * - Marks an open invoice overdue ONLY when dueDateIso < todayIso and balance > 0.
 * - Never displays an expired trial end date or past invoice due date as a future Next Billing date.
 * - Returns `nextBillingDateIso: null` and `nextBillingStatusLabel: 'Awaiting payment'` when
 *   no future renewal cycle date exists yet.
 */
export function resolveTenantBillingDisplay(
  input: ResolveTenantBillingDisplayInput
): TenantBillingDisplayResult {
  const {
    gymStatus,
    subscription,
    todayIso,
    outstandingMinor,
    openInvoiceDueDateIso: rawOpenInvoiceDueDateIso = null,
    lastPaymentDateIso: rawLastPaymentDateIso = null,
  } = input;

  const isTrialTenant =
    gymStatus === 'TRIAL' || subscription?.status === 'TRIAL';

  const trialEndDateIso =
    isTrialTenant && subscription && isValidIsoDate(subscription.endDateIso)
      ? subscription.endDateIso
      : null;

  const trialDaysRemaining =
    trialEndDateIso && isValidIsoDate(todayIso)
      ? diffCalendarDays(todayIso, trialEndDateIso)
      : null;

  const trialExpired =
    isTrialTenant && (trialDaysRemaining === null || trialDaysRemaining < 0);

  const lastPaymentDateIso =
    rawLastPaymentDateIso && isValidIsoDate(rawLastPaymentDateIso)
      ? rawLastPaymentDateIso
      : null;

  const openInvoiceDueDateIso =
    outstandingMinor > 0 &&
    rawOpenInvoiceDueDateIso &&
    isValidIsoDate(rawOpenInvoiceDueDateIso)
      ? rawOpenInvoiceDueDateIso
      : null;

  const openInvoiceOverdue = Boolean(
    openInvoiceDueDateIso &&
      outstandingMinor > 0 &&
      isValidIsoDate(todayIso) &&
      openInvoiceDueDateIso < todayIso
  );

  let nextBillingDateIso: string | null = null;
  let nextBillingStatusLabel: string | null = null;

  if (gymStatus === 'CANCELLED' || subscription?.status === 'CANCELLED') {
    nextBillingDateIso = null;
    nextBillingStatusLabel = 'Cancelled';
  } else if (isTrialTenant) {
    // Unpaid trial (active or expired) has no confirmed future renewal date until first payment settles.
    nextBillingDateIso = null;
    nextBillingStatusLabel = 'Awaiting payment';
  } else if (!subscription || !isValidIsoDate(subscription.endDateIso)) {
    nextBillingDateIso = null;
    nextBillingStatusLabel = 'No renewal scheduled';
  } else if (
    (isValidIsoDate(todayIso) && subscription.endDateIso < todayIso) ||
    (subscription.status === 'PAST_DUE' &&
      outstandingMinor > 0 &&
      isValidIsoDate(todayIso) &&
      subscription.endDateIso <= todayIso)
  ) {
    // Never show an expired/past billing date as a future Next Billing date.
    nextBillingDateIso = null;
    nextBillingStatusLabel = 'Awaiting payment';
  } else {
    nextBillingDateIso = subscription.endDateIso;
    nextBillingStatusLabel = null;
  }

  return {
    isTrialTenant,
    trialEndDateIso,
    trialDaysRemaining,
    trialExpired,
    lastPaymentDateIso,
    lastPaymentLabel: lastPaymentDateIso ?? 'None yet',
    openInvoiceDueDateIso,
    openInvoiceOverdue,
    nextBillingDateIso,
    nextBillingStatusLabel,
  };
}

export interface RecordSaasPaymentInput {
  gymId: string;
  amountMinor: number;
  paymentMethod: string;
  paymentDateIso: string;
  transactionReference?: string;
  notes?: string;
  invoiceId?: string | null;
  idempotencyKey?: string;
  verificationStatus?: 'VERIFIED' | 'PENDING_VERIFICATION';
  recordedBy: {
    userId: string;
    name: string;
    email: string;
  };
}

export interface SaasPaymentValidationResult {
  valid: boolean;
  error?: string;
  normalized?: {
    amountMinor: number;
    paymentMethod: SaasPaymentMethod;
    paymentDateIso: string;
    transactionReference: string;
    notes: string;
    idempotencyKey: string;
  };
}

export function validateSaasPaymentInput(
  input: RecordSaasPaymentInput,
  openInvoiceBalanceMinor: number | null
): SaasPaymentValidationResult {
  if (
    typeof input.amountMinor !== 'number' ||
    !Number.isFinite(input.amountMinor) ||
    !Number.isInteger(input.amountMinor) ||
    input.amountMinor < 100
  ) {
    return {
      valid: false,
      error: 'Payment amount must be at least ₹1.',
    };
  }

  // Cap single manual payment at ₹10,00,00,000 to guard against overflow/corrupt input
  if (input.amountMinor > 10_000_000_000) {
    return {
      valid: false,
      error: 'Payment amount exceeds the maximum allowed limit.',
    };
  }

  if (
    openInvoiceBalanceMinor !== null &&
    openInvoiceBalanceMinor > 0 &&
    input.amountMinor > openInvoiceBalanceMinor
  ) {
    return {
      valid: false,
      error: `Payment amount cannot exceed the open invoice balance of ${formatCurrencyMinor(openInvoiceBalanceMinor, 'INR')}.`,
    };
  }

  const method = input.paymentMethod as SaasPaymentMethod;
  if (!ALLOWED_SAAS_PAYMENT_METHODS.includes(method)) {
    return {
      valid: false,
      error: 'Select a valid payment method (Cash, UPI, Bank Transfer, Card, or Other).',
    };
  }

  const paymentDateIso =
    typeof input.paymentDateIso === 'string' ? input.paymentDateIso.trim() : '';
  if (!isValidIsoDate(paymentDateIso)) {
    return {
      valid: false,
      error: 'Enter a valid payment date in YYYY-MM-DD format.',
    };
  }

  const transactionReference =
    typeof input.transactionReference === 'string'
      ? input.transactionReference.trim().slice(0, 100)
      : '';

  const notes =
    typeof input.notes === 'string' ? input.notes.trim().slice(0, 500) : '';

  const idempotencyKey =
    typeof input.idempotencyKey === 'string'
      ? input.idempotencyKey.trim().slice(0, 128)
      : '';

  return {
    valid: true,
    normalized: {
      amountMinor: input.amountMinor,
      paymentMethod: method,
      paymentDateIso,
      transactionReference,
      notes,
      idempotencyKey,
    },
  };
}

export interface ComputeSaasPaymentTransitionInput {
  paymentId: string;
  newInvoiceId: string;
  newInvoiceNumber?: string;
  gymId: string;
  amountMinor: number;
  paymentMethod: SaasPaymentMethod;
  paymentDateIso: string;
  transactionReference: string;
  notes: string;
  idempotencyKey: string;
  createdAtIsoTimestamp: string;
  todayIso: string;
  recordedBy: {
    userId: string;
    name: string;
    email: string;
  };
  targetInvoice: SaasInvoiceRecord | null;
  subscription: SaasSubscription | null;
  /** Optional authoritative full invoice total (minor units) when issuing a new onboarding invoice that may be partially paid. */
  invoiceTotalMinor?: number | null;
}

export interface SaasPaymentTransitionResult {
  payment: SaasPaymentRecord;
  updatedInvoice: SaasInvoiceRecord;
  createdNewInvoice: boolean;
  updatedSubscription: SaasSubscription | null;
  remainingInvoiceBalanceMinor: number;
  settledFullInvoice: boolean;
}

/**
 * Pure atomic transition for recording a manual SaaS tenant payment.
 * - Never touches gym member invoices or payments.
 * - Updates existing open invoice (PARTIALLY_PAID vs PAID) or creates a new settled SaaS invoice if no open balance exists.
 * - Advances subscription Next Billing date ONLY when an open/overdue invoice is fully settled or a new full-cycle payment is recorded.
 */
export function computeSaasPaymentTransition(
  params: ComputeSaasPaymentTransitionInput
): SaasPaymentTransitionResult {
  const {
    paymentId,
    newInvoiceId,
    newInvoiceNumber,
    gymId,
    amountMinor,
    paymentMethod,
    paymentDateIso,
    transactionReference,
    notes,
    idempotencyKey,
    createdAtIsoTimestamp,
    todayIso,
    recordedBy,
    targetInvoice,
    subscription,
    invoiceTotalMinor,
  } = params;

  let updatedInvoice: SaasInvoiceRecord;
  let createdNewInvoice = false;
  let settledFullInvoice = false;

  if (targetInvoice) {
    const nextAmountPaidMinor = Math.min(
      targetInvoice.totalMinor,
      Math.round(targetInvoice.amountPaidMinor + amountMinor)
    );
    const remaining = Math.max(0, targetInvoice.totalMinor - nextAmountPaidMinor);
    settledFullInvoice = remaining === 0;

    const nextStatus: InvoiceStatus = settledFullInvoice
      ? 'PAID'
      : nextAmountPaidMinor > 0
        ? 'PARTIALLY_PAID'
        : targetInvoice.dueDateIso < todayIso
          ? 'OVERDUE'
          : 'UNPAID';

    updatedInvoice = {
      ...targetInvoice,
      amountPaidMinor: nextAmountPaidMinor,
      status: nextStatus,
      paidDateIso: settledFullInvoice
        ? paymentDateIso
        : (targetInvoice.paidDateIso ?? null),
    };
  } else {
    // No open invoice: record an explicit SaaS invoice tied to this payment.
    // For unpaid trial tenants or paid onboarding with an authoritative plan total,
    // bill against the full configured subscription fee so partial payments leave the
    // exact remaining balance open until fully settled.
    createdNewInvoice = true;
    const isTrialSubscription = subscription?.status === 'TRIAL';
    const hasExplicitInvoiceTotal =
      typeof invoiceTotalMinor === 'number' &&
      Number.isFinite(invoiceTotalMinor) &&
      invoiceTotalMinor > 0;
    const expectedTotalMinor = hasExplicitInvoiceTotal
      ? Math.max(Math.round(invoiceTotalMinor!), amountMinor)
      : isTrialSubscription && subscription && subscription.priceMinor > 0
        ? Math.max(subscription.priceMinor, amountMinor)
        : amountMinor;
    const appliedPaidMinor = Math.min(expectedTotalMinor, Math.round(amountMinor));
    const remaining = Math.max(0, expectedTotalMinor - appliedPaidMinor);
    settledFullInvoice = remaining === 0;

    const invoiceDueDateIso =
      subscription && isValidIsoDate(subscription.endDateIso)
        ? subscription.endDateIso
        : paymentDateIso;
    updatedInvoice = {
      id: newInvoiceId,
      invoiceNumber: newInvoiceNumber || newInvoiceId.toUpperCase(),
      gymId,
      subscriptionId: subscription?.id ?? null,
      planId: subscription?.planId ?? null,
      planName: subscription?.planName ?? null,
      billingInterval: subscription?.billingInterval ?? null,
      createdAtIso: todayIso,
      createdAt: createdAtIsoTimestamp,
      totalMinor: expectedTotalMinor,
      amountPaidMinor: appliedPaidMinor,
      status: settledFullInvoice ? 'PAID' : 'PARTIALLY_PAID',
      dueDateIso: invoiceDueDateIso,
      paidDateIso: settledFullInvoice ? paymentDateIso : null,
    };
  }

  const remainingInvoiceBalanceMinor = Math.max(
    0,
    Math.round(updatedInvoice.totalMinor - updatedInvoice.amountPaidMinor)
  );

  // Advance Next Billing date only when invoice is fully settled and subscription exists & is not cancelled
  let updatedSubscription: SaasSubscription | null = subscription
    ? { ...subscription }
    : null;

  if (
    updatedSubscription &&
    settledFullInvoice &&
    updatedSubscription.status !== 'CANCELLED'
  ) {
    const cycleMonths = getBillingIntervalMonths(
      updatedSubscription.billingInterval
    );
    const daysUntilEnd = isValidIsoDate(updatedSubscription.endDateIso)
      ? diffCalendarDays(todayIso, updatedSubscription.endDateIso)
      : 0;
    const wasTrial = updatedSubscription.status === 'TRIAL';
    const wasOverdueOrPastDue =
      updatedSubscription.status === 'PAST_DUE' ||
      updatedSubscription.endDateIso <= paymentDateIso ||
      updatedSubscription.endDateIso <= todayIso;
    const isWithinRenewalWindow =
      daysUntilEnd >= 0 && daysUntilEnd <= SAAS_PAYMENT_WINDOW_DAYS;

    const isSettlingActiveCurrentCycleInvoice = Boolean(
      targetInvoice &&
        updatedSubscription.status === 'ACTIVE' &&
        targetInvoice.billingPeriodEndIso &&
        targetInvoice.billingPeriodEndIso === updatedSubscription.endDateIso &&
        isValidIsoDate(updatedSubscription.endDateIso) &&
        updatedSubscription.endDateIso > todayIso
    );

    if (isSettlingActiveCurrentCycleInvoice) {
      // Settling the remaining balance of an already-active cycle's invoice keeps the
      // original subscription start and next-billing dates intact.
      updatedSubscription = {
        ...updatedSubscription,
        status: 'ACTIVE',
      };
    } else if (wasTrial) {
      // Converting an unpaid trial to an active paid subscription starts a fresh full paid cycle
      updatedSubscription = {
        ...updatedSubscription,
        status: 'ACTIVE',
        startDateIso: paymentDateIso,
        endDateIso: addCalendarMonths(paymentDateIso, cycleMonths),
      };
    } else if (wasOverdueOrPastDue) {
      const anchorDate =
        paymentDateIso >= updatedSubscription.endDateIso
          ? paymentDateIso
          : updatedSubscription.endDateIso;
      updatedSubscription = {
        ...updatedSubscription,
        status: 'ACTIVE',
        endDateIso: addCalendarMonths(anchorDate, cycleMonths),
      };
    } else if (
      isWithinRenewalWindow ||
      (createdNewInvoice && amountMinor >= updatedSubscription.priceMinor)
    ) {
      // Advance renewal cleanly from current endDateIso so tenant keeps remaining days in cycle
      updatedSubscription = {
        ...updatedSubscription,
        status: 'ACTIVE',
        endDateIso: addCalendarMonths(updatedSubscription.endDateIso, cycleMonths),
      };
    }
  }

  const payment: SaasPaymentRecord = {
    id: paymentId,
    gymId,
    subscriptionId: updatedSubscription?.id ?? null,
    invoiceId: updatedInvoice.id,
    category: 'RECURRING',
    amountMinor,
    refundAmountMinor: 0,
    status: 'SUCCESS',
    verificationStatus: 'VERIFIED',
    verifiedByName: recordedBy.name,
    verifiedAt: createdAtIsoTimestamp,
    paymentDateIso,
    paymentMethod,
    transactionReference: transactionReference || undefined,
    notes: notes || undefined,
    recordedByUserId: recordedBy.userId,
    recordedByName: recordedBy.name,
    recordedByEmail: recordedBy.email,
    idempotencyKey: idempotencyKey || undefined,
    createdAt: createdAtIsoTimestamp,
  };

  return {
    payment,
    updatedInvoice,
    createdNewInvoice,
    updatedSubscription,
    remainingInvoiceBalanceMinor,
    settledFullInvoice,
  };
}

export type SaasBillingStatusFilter =
  | 'ALL'
  | 'PAID'
  | 'PENDING'
  | 'OVERDUE'
  | 'REFUNDED';

export interface PlatformSaasBillingTotals {
  cashCollectedGrossMinor: number;
  recurringGrossCollectedMinor: number;
  recurringRefundsMinor: number;
  recurringCollectedNetMinor: number;
  oneTimeRevenueMinor: number;
  oneTimeRefundsMinor: number;
  oneTimeNetRevenueMinor: number;
  refundsIssuedMinor: number;
  netCashMinor: number;
  paymentCount: number;
  refundCount: number;
}

const YEAR_MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

const MONTH_LONG_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/**
 * Normalizes a calendar date (`YYYY-MM-DD`) or full ISO timestamp into a
 * `YYYY-MM-DD` date string in the platform's configured IANA timezone.
 */
export function extractTransactionDateIso(
  rawDateOrTimestamp: string | null | undefined,
  timezone: string = DEFAULT_GYM_TIMEZONE
): string | null {
  if (typeof rawDateOrTimestamp !== 'string') return null;
  const trimmed = rawDateOrTimestamp.trim();
  if (!trimmed) return null;

  if (isValidIsoDate(trimmed)) {
    return trimmed;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return getGymLocalDateIso(parsed, timezone);
}

/**
 * Normalizes a calendar date (`YYYY-MM-DD`), year-month (`YYYY-MM`), or full ISO timestamp
 * into a `YYYY-MM` bucket using the platform's configured IANA timezone.
 */
export function extractTransactionYearMonth(
  rawDateOrTimestamp: string | null | undefined,
  timezone: string = DEFAULT_GYM_TIMEZONE
): string | null {
  if (typeof rawDateOrTimestamp !== 'string') return null;
  const trimmed = rawDateOrTimestamp.trim();
  if (!trimmed) return null;

  if (YEAR_MONTH_RE.test(trimmed)) {
    return trimmed;
  }

  const dateIso = extractTransactionDateIso(trimmed, timezone);
  return dateIso ? dateIso.slice(0, 7) : null;
}

export function normalizeSelectedBillingMonth(
  yearMonth: string | null | undefined
): string | null {
  if (typeof yearMonth !== 'string') return null;
  const trimmed = yearMonth.trim();
  return YEAR_MONTH_RE.test(trimmed) ? trimmed : null;
}

export function formatBillingMonthLabel(
  yearMonth: string | null | undefined
): string {
  const normalized = normalizeSelectedBillingMonth(yearMonth);
  if (!normalized) return 'All Time';
  const [yearStr, monthStr] = normalized.split('-');
  const monthIdx = Number(monthStr) - 1;
  return `${MONTH_LONG_NAMES[monthIdx]} ${yearStr}`;
}

export function formatBillingMonthShortLabel(
  yearMonth: string | null | undefined
): string {
  const normalized = normalizeSelectedBillingMonth(yearMonth);
  if (!normalized) return 'All Time';
  const [yearStr, monthStr] = normalized.split('-');
  const monthIdx = Number(monthStr) - 1;
  return `${MONTH_SHORT_NAMES[monthIdx]} ${yearStr}`;
}

function isDateWithinPeriod(params: {
  rawDate: string | null | undefined;
  targetMonth: string | null;
  periodStartIso?: string;
  periodEndIso?: string;
  timezone: string;
}): boolean {
  const { rawDate, targetMonth, periodStartIso, periodEndIso, timezone } = params;
  if (!targetMonth && !periodStartIso && !periodEndIso) {
    return true;
  }

  if (targetMonth) {
    const ym = extractTransactionYearMonth(rawDate, timezone);
    if (!ym || ym !== targetMonth) return false;
  }

  if (periodStartIso || periodEndIso) {
    const dateIso = extractTransactionDateIso(rawDate, timezone);
    if (!dateIso) return false;
    if (periodStartIso && dateIso < periodStartIso) return false;
    if (periodEndIso && dateIso > periodEndIso) return false;
  }

  return true;
}

/**
 * Single source of truth for Platform SaaS collected cash & refund figures across
 * All Time, monthly filters, and custom date-range views.
 *
 * Financial identities strictly enforced:
 * - Gross Collected = Recurring Gross Collected + One-Time Revenue (mutually exclusive)
 * - Refunds Issued = Recurring Refunds + One-Time Refunds (completed refunds only)
 * - Net Collected = Gross Collected - Refunds Issued
 * - Recurring Net Collected = Recurring Gross Collected - Recurring Refunds
 * - One-Time Net Revenue = One-Time Revenue - One-Time Refunds
 *
 * Date attribution:
 * - Successful payments (`SUCCESS`, `PARTIALLY_REFUNDED`, `REFUNDED`) use `paymentDateIso`.
 * - Completed refunds (`refundAmountMinor > 0`) use `refundDateIso ?? paymentDateIso`.
 * - Unpaid (`PENDING`), failed (`FAILED`), and duplicate payment IDs are never counted.
 */
export function calculatePlatformSaasBillingTotals(params: {
  saasPayments: SaasPaymentRecord[];
  selectedMonthYm: string | null;
  periodStartIso?: string;
  periodEndIso?: string;
  timezone?: string;
}): PlatformSaasBillingTotals {
  const {
    saasPayments,
    selectedMonthYm,
    periodStartIso,
    periodEndIso,
    timezone = DEFAULT_GYM_TIMEZONE,
  } = params;

  const targetMonth = normalizeSelectedBillingMonth(selectedMonthYm);
  const seenPaymentIds = new Set<string>();

  let recurringGrossCollectedMinor = 0;
  let recurringRefundsMinor = 0;
  let oneTimeRevenueMinor = 0;
  let oneTimeRefundsMinor = 0;
  let paymentCount = 0;
  let refundCount = 0;

  for (const p of saasPayments) {
    if (seenPaymentIds.has(p.id)) continue;
    seenPaymentIds.add(p.id);

    if (
      p.status !== 'SUCCESS' &&
      p.status !== 'PARTIALLY_REFUNDED' &&
      p.status !== 'REFUNDED'
    ) {
      continue;
    }

    const amount = Math.max(0, Math.round(p.amountMinor));
    const refund = Math.min(amount, Math.max(0, Math.round(p.refundAmountMinor)));

    const includePayment = isDateWithinPeriod({
      rawDate: p.paymentDateIso,
      targetMonth,
      periodStartIso,
      periodEndIso,
      timezone,
    });
    const includeRefund =
      refund > 0 &&
      isDateWithinPeriod({
        rawDate: p.refundDateIso ?? p.paymentDateIso,
        targetMonth,
        periodStartIso,
        periodEndIso,
        timezone,
      });

    if (includePayment) {
      paymentCount += 1;
      if (p.category === 'RECURRING') {
        recurringGrossCollectedMinor += amount;
      } else {
        oneTimeRevenueMinor += amount;
      }
    }

    if (includeRefund) {
      refundCount += 1;
      if (p.category === 'RECURRING') {
        recurringRefundsMinor += refund;
      } else {
        oneTimeRefundsMinor += refund;
      }
    }
  }

  const cashCollectedGrossMinor =
    recurringGrossCollectedMinor + oneTimeRevenueMinor;
  const refundsIssuedMinor = recurringRefundsMinor + oneTimeRefundsMinor;
  const recurringCollectedNetMinor =
    recurringGrossCollectedMinor - recurringRefundsMinor;
  const oneTimeNetRevenueMinor = oneTimeRevenueMinor - oneTimeRefundsMinor;

  return {
    cashCollectedGrossMinor,
    recurringGrossCollectedMinor,
    recurringRefundsMinor,
    recurringCollectedNetMinor,
    oneTimeRevenueMinor,
    oneTimeRefundsMinor,
    oneTimeNetRevenueMinor,
    refundsIssuedMinor,
    netCashMinor: cashCollectedGrossMinor - refundsIssuedMinor,
    paymentCount,
    refundCount,
  };
}

export interface ReconciledSaasInvoice extends SaasInvoiceRecord {
  balanceDueMinor: number;
  linkedGrossPaidMinor: number;
  linkedRefundedMinor: number;
  hasRefund: boolean;
  isFullyRefunded: boolean;
  isCancelled: boolean;
  isOutstanding: boolean;
  isOverdue: boolean;
  displayStatus: SaasDisplayStatus;
}

/**
 * Reconciles SaaS invoices against their explicitly linked payment/refund
 * transactions (matching both `invoiceId` and `gymId`) and tenant/subscription
 * lifecycle state without mutating stored historical records.
 *
 * Rules:
 * - Deduplicates invoices by `id` and successful payments by `id`.
 * - Never cross-links un-invoiced payments (`invoiceId === null`) onto an invoice.
 * - Excludes paid, cancelled (`VOID`, cancelled gym, cancelled subscription), and
 *   fully refunded invoices from `isOutstanding` and sets their `balanceDueMinor` to `0`.
 */
export function reconcileSaasInvoices(params: {
  saasInvoices: SaasInvoiceRecord[];
  saasPayments: SaasPaymentRecord[];
  gyms?: ReadonlyArray<Pick<GymRecord, 'id' | 'status'>>;
  subscriptions?: ReadonlyArray<Pick<SaasSubscription, 'gymId' | 'status'>>;
  todayIso: string;
}): ReconciledSaasInvoice[] {
  const {
    saasInvoices,
    saasPayments,
    gyms = [],
    subscriptions = [],
    todayIso,
  } = params;

  const gymStatusById = new Map<string, GymStatus>();
  for (const g of gyms) {
    gymStatusById.set(g.id, g.status);
  }

  const subStatusByGymId = new Map<string, SaasSubscription['status']>();
  for (const s of subscriptions) {
    subStatusByGymId.set(s.gymId, s.status);
  }

  // Deduplicate successful payments and index strictly by explicit invoiceId + gymId
  const seenPaymentIds = new Set<string>();
  const paymentsByInvoiceKey = new Map<string, SaasPaymentRecord[]>();
  for (const p of saasPayments) {
    if (seenPaymentIds.has(p.id)) continue;
    seenPaymentIds.add(p.id);
    if (!p.invoiceId) continue;
    if (
      p.status !== 'SUCCESS' &&
      p.status !== 'PARTIALLY_REFUNDED' &&
      p.status !== 'REFUNDED'
    ) {
      continue;
    }
    const key = `${p.gymId}::${p.invoiceId}`;
    const existing = paymentsByInvoiceKey.get(key);
    if (existing) {
      existing.push(p);
    } else {
      paymentsByInvoiceKey.set(key, [p]);
    }
  }

  const seenInvoiceIds = new Set<string>();
  const reconciled: ReconciledSaasInvoice[] = [];

  for (const inv of saasInvoices) {
    if (seenInvoiceIds.has(inv.id)) continue;
    seenInvoiceIds.add(inv.id);

    const safeTotal = Math.max(0, Math.round(inv.totalMinor));
    const linkedPayments =
      paymentsByInvoiceKey.get(`${inv.gymId}::${inv.id}`) ?? [];

    const linkedGrossPaidMinor = linkedPayments.reduce(
      (sum, p) => sum + Math.max(0, Math.round(p.amountMinor)),
      0
    );
    const linkedRefundedMinor = linkedPayments.reduce((sum, p) => {
      const amt = Math.max(0, Math.round(p.amountMinor));
      return sum + Math.min(amt, Math.max(0, Math.round(p.refundAmountMinor)));
    }, 0);

    const reconciledAmountPaidMinor =
      linkedPayments.length > 0
        ? Math.min(safeTotal, linkedGrossPaidMinor)
        : Math.min(safeTotal, Math.max(0, Math.round(inv.amountPaidMinor)));

    const hasRefund =
      linkedRefundedMinor > 0 ||
      linkedPayments.some(
        (p) => p.status === 'REFUNDED' || p.status === 'PARTIALLY_REFUNDED'
      );

    const isFullyRefunded =
      linkedPayments.length > 0 &&
      safeTotal > 0 &&
      linkedGrossPaidMinor >= safeTotal &&
      linkedRefundedMinor >= linkedGrossPaidMinor;

    const gymStatus = gymStatusById.get(inv.gymId) ?? null;
    const subscriptionStatus = subStatusByGymId.get(inv.gymId) ?? null;
    const isCancelled =
      inv.status === 'VOID' ||
      gymStatus === 'CANCELLED' ||
      subscriptionStatus === 'CANCELLED';

    const balanceDueMinor =
      isCancelled || isFullyRefunded || inv.status === 'PAID'
        ? 0
        : Math.max(0, safeTotal - reconciledAmountPaidMinor);

    const isOutstanding =
      !isCancelled &&
      !isFullyRefunded &&
      inv.status !== 'VOID' &&
      inv.status !== 'PAID' &&
      balanceDueMinor > 0;

    const isOverdue =
      isOutstanding &&
      isValidIsoDate(inv.dueDateIso) &&
      isValidIsoDate(todayIso) &&
      inv.dueDateIso < todayIso;

    const latestPaymentDateIso =
      linkedPayments
        .map((p) => p.paymentDateIso)
        .filter((d) => isValidIsoDate(d))
        .sort((a, b) => b.localeCompare(a))[0] ?? null;

    // Never display a paid date on unpaid or partially paid invoices
    const paidDateIso =
      balanceDueMinor === 0 && !isCancelled
        ? (inv.paidDateIso ?? latestPaymentDateIso ?? null)
        : null;

    let derivedStatus: InvoiceStatus = inv.status;
    if (inv.status === 'VOID') {
      derivedStatus = 'VOID';
    } else if (isFullyRefunded || balanceDueMinor === 0) {
      derivedStatus = isCancelled ? inv.status : 'PAID';
    } else if (reconciledAmountPaidMinor > 0) {
      derivedStatus = 'PARTIALLY_PAID';
    } else if (isOverdue) {
      derivedStatus = 'OVERDUE';
    } else {
      derivedStatus = 'UNPAID';
    }

    const displayStatus = deriveSaasInvoiceDisplayStatus({
      invoiceStatus: derivedStatus,
      balanceDueMinor,
      amountPaidMinor: reconciledAmountPaidMinor,
      dueDateIso: inv.dueDateIso,
      todayIso,
      hasRefund,
      gymStatus,
      subscriptionStatus,
    });

    reconciled.push({
      ...inv,
      totalMinor: safeTotal,
      amountPaidMinor: reconciledAmountPaidMinor,
      status: derivedStatus,
      paidDateIso,
      balanceDueMinor,
      linkedGrossPaidMinor,
      linkedRefundedMinor,
      hasRefund,
      isFullyRefunded,
      isCancelled,
      isOutstanding,
      isOverdue,
      displayStatus,
    });
  }

  return reconciled;
}

/**
 * Determines whether a SaaS payment transaction belongs to the selected month,
 * respecting actual payment and refund transaction dates.
 */
export function doesSaasPaymentMatchMonth(
  payment: Pick<
    SaasPaymentRecord,
    'paymentDateIso' | 'refundDateIso' | 'refundAmountMinor' | 'status'
  >,
  selectedMonthYm: string | null,
  statusFilter: SaasBillingStatusFilter = 'ALL',
  timezone: string = DEFAULT_GYM_TIMEZONE
): boolean {
  const targetMonth = normalizeSelectedBillingMonth(selectedMonthYm);
  if (!targetMonth) return true;

  const paymentYm = extractTransactionYearMonth(payment.paymentDateIso, timezone);
  const hasRefund =
    payment.refundAmountMinor > 0 ||
    payment.status === 'REFUNDED' ||
    payment.status === 'PARTIALLY_REFUNDED';
  const refundYm = hasRefund
    ? extractTransactionYearMonth(
        payment.refundDateIso ?? payment.paymentDateIso,
        timezone
      )
    : null;

  if (statusFilter === 'REFUNDED') {
    return hasRefund && refundYm === targetMonth;
  }

  if (statusFilter === 'PAID') {
    return paymentYm === targetMonth;
  }

  return paymentYm === targetMonth || (hasRefund && refundYm === targetMonth);
}

/**
 * Determines whether a SaaS invoice has an actual payment or refund transaction
 * in the selected month. Never substitutes invoice creation date or due date.
 */
export function doesSaasInvoiceMatchMonth(
  invoice: Pick<SaasInvoiceRecord, 'id' | 'paidDateIso'>,
  linkedPayments: ReadonlyArray<
    Pick<
      SaasPaymentRecord,
      'invoiceId' | 'paymentDateIso' | 'refundDateIso' | 'refundAmountMinor' | 'status'
    >
  >,
  selectedMonthYm: string | null,
  statusFilter: SaasBillingStatusFilter = 'ALL',
  timezone: string = DEFAULT_GYM_TIMEZONE
): boolean {
  const targetMonth = normalizeSelectedBillingMonth(selectedMonthYm);
  if (!targetMonth) return true;

  const matchingPayments = linkedPayments.filter(
    (p) =>
      p.invoiceId === invoice.id &&
      (p.status === 'SUCCESS' ||
        p.status === 'PARTIALLY_REFUNDED' ||
        p.status === 'REFUNDED') &&
      doesSaasPaymentMatchMonth(p, targetMonth, statusFilter, timezone)
  );
  if (matchingPayments.length > 0) {
    return true;
  }

  if (statusFilter === 'REFUNDED') {
    return false;
  }

  if (invoice.paidDateIso) {
    const paidYm = extractTransactionYearMonth(invoice.paidDateIso, timezone);
    if (paidYm === targetMonth) {
      return true;
    }
  }

  return false;
}

export const BILLING_PREVIEW_LIMIT = 3;

export type SaasRecordSortOrder = 'newest' | 'oldest';

export type SaasTransactionStatusFilter =
  | 'ALL'
  | 'PAID'
  | 'PENDING'
  | 'FAILED'
  | 'REFUNDED';

/**
 * Sorts SaaS invoices chronologically using the invoice's effective activity date
 * (`paidDateIso ?? dueDateIso`), breaking ties deterministically by invoice ID.
 */
export function sortSaasInvoicesByDate<
  T extends Pick<SaasInvoiceRecord, 'id' | 'dueDateIso' | 'paidDateIso'>,
>(invoices: ReadonlyArray<T>, sortOrder: SaasRecordSortOrder = 'newest'): T[] {
  const dir = sortOrder === 'oldest' ? 1 : -1;
  return [...invoices].sort((a, b) => {
    const dateA = a.paidDateIso || a.dueDateIso || '';
    const dateB = b.paidDateIso || b.dueDateIso || '';
    const cmp = dateA.localeCompare(dateB);
    if (cmp !== 0) return cmp * dir;
    return a.id.localeCompare(b.id) * dir;
  });
}

/**
 * Sorts SaaS payment transactions chronologically using `paymentDateIso`,
 * breaking ties deterministically by `createdAt` then payment ID.
 */
export function sortSaasPaymentsByDate<
  T extends Pick<
    SaasPaymentRecord,
    'id' | 'paymentDateIso' | 'refundDateIso' | 'createdAt'
  >,
>(payments: ReadonlyArray<T>, sortOrder: SaasRecordSortOrder = 'newest'): T[] {
  const dir = sortOrder === 'oldest' ? 1 : -1;
  return [...payments].sort((a, b) => {
    const dateA = a.paymentDateIso || '';
    const dateB = b.paymentDateIso || '';
    const cmp = dateA.localeCompare(dateB);
    if (cmp !== 0) return cmp * dir;
    const createdCmp = (a.createdAt ?? '').localeCompare(b.createdAt ?? '');
    if (createdCmp !== 0) return createdCmp * dir;
    return a.id.localeCompare(b.id) * dir;
  });
}

/**
 * Month matching specifically for the dedicated `All Invoices` directory view.
 * Filters invoices using the invoice creation date (`createdAtIso` / `createdAt`,
 * falling back to `dueDateIso` only for legacy invoices lacking a creation date)
 * evaluated in Asia/Kolkata.
 */
export function doesSaasInvoiceMatchMonthForDirectory(
  invoice: Pick<SaasInvoiceRecord, 'id' | 'dueDateIso' | 'paidDateIso' | 'createdAtIso' | 'createdAt'>,
  _linkedPayments: ReadonlyArray<
    Pick<
      SaasPaymentRecord,
      'invoiceId' | 'paymentDateIso' | 'refundDateIso' | 'refundAmountMinor' | 'status'
    >
  >,
  selectedMonthYm: string | null,
  _statusFilter: SaasBillingStatusFilter = 'ALL',
  timezone: string = DEFAULT_GYM_TIMEZONE
): boolean {
  const targetMonth = normalizeSelectedBillingMonth(selectedMonthYm);
  if (!targetMonth) return true;

  const creationSource =
    invoice.createdAtIso ?? invoice.createdAt ?? invoice.dueDateIso;
  return extractTransactionYearMonth(creationSource, timezone) === targetMonth;
}

/**
 * Filters and sorts SaaS payment transactions for the dedicated `All Transactions` view.
 */
export function filterAndSortSaasTransactions<
  T extends SaasPaymentRecord & { gymName: string; planName: string },
>(params: {
  payments: ReadonlyArray<T>;
  search: string;
  statusFilter: SaasTransactionStatusFilter;
  selectedMonthYm: string | null;
  sortOrder: SaasRecordSortOrder;
  timezone?: string;
}): T[] {
  const {
    payments,
    search,
    statusFilter,
    selectedMonthYm,
    sortOrder,
    timezone = DEFAULT_GYM_TIMEZONE,
  } = params;

  const q = search.trim().toLowerCase();
  const monthStatusMode: SaasBillingStatusFilter =
    statusFilter === 'REFUNDED'
      ? 'REFUNDED'
      : statusFilter === 'PAID'
        ? 'PAID'
        : 'ALL';

  const filtered = payments.filter((p) => {
    if (
      !doesSaasPaymentMatchMonth(p, selectedMonthYm, monthStatusMode, timezone)
    ) {
      return false;
    }
    if (statusFilter === 'PAID' && p.status !== 'SUCCESS') return false;
    if (statusFilter === 'PENDING' && p.status !== 'PENDING') return false;
    if (statusFilter === 'FAILED' && p.status !== 'FAILED') return false;
    if (
      statusFilter === 'REFUNDED' &&
      p.status !== 'REFUNDED' &&
      p.status !== 'PARTIALLY_REFUNDED' &&
      p.refundAmountMinor <= 0
    ) {
      return false;
    }
    if (!q) return true;
    return (
      p.gymName.toLowerCase().includes(q) ||
      ((p as { gymCode?: string }).gymCode ?? '').toLowerCase().includes(q) ||
      p.gymId.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      (p.invoiceId ?? '').toLowerCase().includes(q) ||
      (p.transactionReference ?? '').toLowerCase().includes(q) ||
      p.planName.toLowerCase().includes(q) ||
      (p.recordedByName ?? '').toLowerCase().includes(q)
    );
  });

  return sortSaasPaymentsByDate(filtered, sortOrder);
}

/**
 * Calculates the selected Plan MRR (Monthly Recurring Equivalent) for display on
 * ANY tenant including Trial tenants:
 * - Monthly plan -> monthlyPriceMinor
 * - Annual plan -> Math.round(annualPriceMinor / 12)
 * - Quarterly / Half-Yearly -> normalized monthly equivalent
 *
 * NOTE: Trial tenants' Plan MRR is informational ONLY and MUST NEVER be counted
 * in platform active recurring MRR or collected revenue totals.
 */
export function calculatePlanMrrMinor(params: {
  subscription: Pick<SaasSubscription, 'priceMinor' | 'billingInterval'> | null | undefined;
  plan?: Pick<SaaSPlanDefinition, 'monthlyPriceMinor' | 'annualPriceMinor'> | null;
}): number {
  const sub = params.subscription;
  if (!sub) return 0;
  const price = Math.max(0, Math.round(sub.priceMinor));
  const effectivePrice =
    price > 0
      ? price
      : params.plan
        ? sub.billingInterval === 'YEARLY'
          ? Math.max(0, Math.round(params.plan.annualPriceMinor))
          : Math.max(0, Math.round(params.plan.monthlyPriceMinor))
        : 0;
  if (effectivePrice <= 0) return 0;
  switch (sub.billingInterval) {
    case 'YEARLY':
      return Math.round(effectivePrice / 12);
    case 'HALF_YEARLY':
      return Math.round(effectivePrice / 6);
    case 'QUARTERLY':
      return Math.round(effectivePrice / 3);
    case 'MONTHLY':
    default:
      return effectivePrice;
  }
}

export interface PlanEntitlementDiffItem {
  key: string;
  label: string;
  change: 'ADDED' | 'REMOVED';
}

export interface SaasPlanChangeQuote {
  changeType: 'UPGRADE' | 'DOWNGRADE' | 'SAME_TIER' | 'INITIAL';
  isActivePaidSubscription: boolean;
  requiresPaymentVerification: boolean;
  currentPlanId: string | null;
  currentPlanName: string;
  currentBillingInterval: BillingInterval;
  currentPriceMinor: number;
  targetPlanId: string;
  targetPlanName: string;
  targetBillingInterval: BillingInterval;
  targetPriceMinor: number;
  cycleDays: number;
  remainingDays: number;
  prorationCreditMinor: number;
  amountPayableMinor: number;
  refundIssuedMinor: number;
  effectiveDateIso: string;
  newPeriodEndDateIso: string;
  financialTreatmentNote: string;
  addedFeatures: PlanEntitlementDiffItem[];
  removedFeatures: PlanEntitlementDiffItem[];
}

const PLAN_FEATURE_LABELS: Record<string, string> = {
  members: 'Member Management',
  attendance_qr: 'Attendance & QR Check-In',
  payments: 'Payments & Invoices',
  advanced_reports: 'Advanced Analytics & Reports',
  staff_management: 'Staff Accounts & Permissions',
  member_portal: 'Member Self-Service Portal',
  whatsapp_automation: 'WhatsApp Expiry Automation',
  workout_diet: 'Workout & Diet Programs',
  multi_branch: 'Multi-Branch Operations',
  consolidated_analytics: 'Consolidated Multi-Gym Analytics',
  backup_management: 'Automated Backups & Recovery',
};

function resolveCycleDays(interval: BillingInterval): number {
  switch (interval) {
    case 'YEARLY':
      return 365;
    case 'HALF_YEARLY':
      return 180;
    case 'QUARTERLY':
      return 90;
    case 'MONTHLY':
    default:
      return 30;
  }
}

function getTierOrder(code: string, monthlyPriceMinor: number): number {
  const rankMap: Record<string, number> = {
    STARTER: 1,
    GROWTH: 2,
    PRO: 3,
    ENTERPRISE: 4,
  };
  const mapped = rankMap[String(code ?? '').toUpperCase()];
  if (mapped !== undefined) return mapped;
  if (monthlyPriceMinor >= 249900) return 3;
  if (monthlyPriceMinor >= 149900) return 2;
  return 1;
}

/**
 * Authoritative server-side plan change calculator for Super Admin Upgrade & Downgrade:
 * - Active paid UPGRADE: calculates immediate-upgrade prorated payable difference.
 *   Payment MUST be collected and verified before activating the upgraded plan and entitlements.
 * - Active paid DOWNGRADE: applies immediately with ₹0 refund / ₹0 cash credit while preserving
 *   all existing gym data and gating removed entitlements cleanly.
 * - Trial / unpaid tenant plan change: updates the selected plan without activating paid status.
 */
export function calculatePlanChangeQuote(params: {
  gymStatus: GymStatus;
  subscription: SaasSubscription | null;
  currentPlan: SaaSPlanDefinition | null;
  targetPlan: SaaSPlanDefinition;
  targetBillingInterval: BillingInterval;
  targetPriceMinor: number;
  todayIso: string;
}): SaasPlanChangeQuote {
  const {
    gymStatus,
    subscription,
    currentPlan,
    targetPlan,
    targetBillingInterval,
    targetPriceMinor,
    todayIso,
  } = params;

  const currentInterval: BillingInterval =
    subscription?.billingInterval ?? 'MONTHLY';
  const currentPriceMinor = Math.max(0, Math.round(subscription?.priceMinor ?? 0));
  const cleanTargetPriceMinor = Math.max(0, Math.round(targetPriceMinor));

  const isActivePaidSubscription =
    gymStatus === 'ACTIVE' &&
    Boolean(subscription) &&
    subscription!.status === 'ACTIVE' &&
    isValidIsoDate(subscription!.endDateIso) &&
    diffCalendarDays(todayIso, subscription!.endDateIso) >= 0;

  let changeType: SaasPlanChangeQuote['changeType'] = 'INITIAL';
  if (currentPlan && subscription) {
    const curRank = getTierOrder(currentPlan.code, currentPlan.monthlyPriceMinor);
    const tgtRank = getTierOrder(targetPlan.code, targetPlan.monthlyPriceMinor);
    if (tgtRank > curRank) {
      changeType = 'UPGRADE';
    } else if (tgtRank < curRank) {
      changeType = 'DOWNGRADE';
    } else if (currentInterval !== 'YEARLY' && targetBillingInterval === 'YEARLY') {
      changeType = 'UPGRADE';
    } else if (currentInterval === 'YEARLY' && targetBillingInterval !== 'YEARLY') {
      changeType = 'DOWNGRADE';
    } else if (cleanTargetPriceMinor > currentPriceMinor) {
      changeType = 'UPGRADE';
    } else if (cleanTargetPriceMinor < currentPriceMinor) {
      changeType = 'DOWNGRADE';
    } else {
      changeType = 'SAME_TIER';
    }
  }

  const cycleDays =
    subscription &&
    isValidIsoDate(subscription.startDateIso) &&
    isValidIsoDate(subscription.endDateIso)
      ? Math.max(1, diffCalendarDays(subscription.startDateIso, subscription.endDateIso))
      : resolveCycleDays(currentInterval);

  const remainingDays =
    subscription && isValidIsoDate(subscription.endDateIso)
      ? Math.max(0, Math.min(cycleDays, diffCalendarDays(todayIso, subscription.endDateIso)))
      : 0;

  const addedFeatures: PlanEntitlementDiffItem[] = [];
  const removedFeatures: PlanEntitlementDiffItem[] = [];
  if (currentPlan) {
    const keys = Object.keys(PLAN_FEATURE_LABELS);
    for (const key of keys) {
      const had = Boolean(
        currentPlan.features[key as keyof typeof currentPlan.features]
      );
      const willHave = Boolean(
        targetPlan.features[key as keyof typeof targetPlan.features]
      );
      if (!had && willHave) {
        addedFeatures.push({
          key,
          label: PLAN_FEATURE_LABELS[key] ?? key,
          change: 'ADDED',
        });
      } else if (had && !willHave) {
        removedFeatures.push({
          key,
          label: PLAN_FEATURE_LABELS[key] ?? key,
          change: 'REMOVED',
        });
      }
    }
  }

  let prorationCreditMinor = 0;
  let amountPayableMinor = 0;
  const refundIssuedMinor = 0;
  let requiresPaymentVerification = false;
  let newPeriodEndDateIso =
    subscription?.endDateIso && isValidIsoDate(subscription.endDateIso)
      ? subscription.endDateIso
      : addCalendarDays(todayIso, resolveCycleDays(targetBillingInterval));
  let financialTreatmentNote = 'Plan assignment updated.';

  if (isActivePaidSubscription && changeType === 'UPGRADE') {
    if (currentInterval === targetBillingInterval && remainingDays > 0) {
      const priceDiffMinor = Math.max(0, cleanTargetPriceMinor - currentPriceMinor);
      prorationCreditMinor = Math.round(
        (currentPriceMinor * remainingDays) / cycleDays
      );
      amountPayableMinor = Math.max(
        0,
        Math.round((priceDiffMinor * remainingDays) / cycleDays)
      );
      newPeriodEndDateIso = subscription!.endDateIso;
      financialTreatmentNote = `Immediate prorated upgrade for ${remainingDays} remaining day${remainingDays === 1 ? '' : 's'} of the current ${formatBillingIntervalLabel(currentInterval).toLowerCase()} cycle.`;
    } else {
      prorationCreditMinor =
        remainingDays > 0
          ? Math.round((currentPriceMinor * remainingDays) / cycleDays)
          : 0;
      amountPayableMinor = Math.max(0, cleanTargetPriceMinor - prorationCreditMinor);
      newPeriodEndDateIso = addCalendarDays(
        todayIso,
        resolveCycleDays(targetBillingInterval)
      );
      financialTreatmentNote = `Immediate upgrade to ${formatBillingIntervalLabel(targetBillingInterval)} billing with unused current-cycle credit applied.`;
    }
    requiresPaymentVerification = amountPayableMinor > 0;
  } else if (isActivePaidSubscription && changeType === 'DOWNGRADE') {
    prorationCreditMinor = 0;
    amountPayableMinor = 0;
    requiresPaymentVerification = false;
    newPeriodEndDateIso = subscription!.endDateIso;
    financialTreatmentNote =
      'Immediate downgrade applied with ₹0 refund and ₹0 cash credit. Existing member, attendance, billing, and report data remain intact while higher-tier features are gated.';
  } else if (!isActivePaidSubscription) {
    prorationCreditMinor = 0;
    amountPayableMinor = 0;
    requiresPaymentVerification = false;
    financialTreatmentNote =
      gymStatus === 'TRIAL'
        ? 'Selected plan updated for this trial tenant. Trial remains non-billable until payment is recorded.'
        : 'Assigned plan updated. Subscription remains inactive until payment is recorded and verified.';
  } else {
    prorationCreditMinor = 0;
    amountPayableMinor = 0;
    requiresPaymentVerification = false;
    financialTreatmentNote =
      'Same-tier plan configuration updated with no additional charge.';
  }

  return {
    changeType,
    isActivePaidSubscription,
    requiresPaymentVerification,
    currentPlanId: currentPlan?.id ?? subscription?.planId ?? null,
    currentPlanName: currentPlan?.name ?? subscription?.planName ?? 'No plan',
    currentBillingInterval: currentInterval,
    currentPriceMinor,
    targetPlanId: targetPlan.id,
    targetPlanName: targetPlan.name,
    targetBillingInterval,
    targetPriceMinor: cleanTargetPriceMinor,
    cycleDays,
    remainingDays,
    prorationCreditMinor,
    amountPayableMinor,
    refundIssuedMinor,
    effectiveDateIso: todayIso,
    newPeriodEndDateIso,
    financialTreatmentNote,
    addedFeatures,
    removedFeatures,
  };
}
