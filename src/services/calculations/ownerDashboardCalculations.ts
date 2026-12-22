import type {
  GymAttendanceRecord,
  InvoiceRecord,
  MemberAccountStatus,
  MembershipRecord,
  PaymentMethod,
  PaymentRecord,
} from '../../types/saas';
import {
  addCalendarDays,
  diffCalendarDays,
  getMonthRange,
  isValidIsoDate,
} from './dateCalculations.ts';

export const EXPIRING_SOON_WARNING_DAYS = 7;
export const GRACE_PERIOD_DAYS = 3;

export type MemberDisplayStatus =
  | 'ACTIVE'
  | 'TRIAL'
  | 'PENDING_PAYMENT'
  | 'EXPIRING_SOON'
  | 'EXPIRED_GRACE'
  | 'FROZEN_PAYMENT_REQUIRED'
  | 'FROZEN'
  | 'DELETED'
  | 'PENDING'
  | 'NO_PLAN';

export type MembershipPaymentActivationState = 'ACTIVATED' | 'PENDING_PAYMENT';

export type MembershipPaymentActivationReason =
  | 'NO_MEMBERSHIP'
  | 'VALID_TRIAL'
  | 'TRIAL_EXPIRED'
  | 'COMPLIMENTARY'
  | 'PAY_LATER_AUTHORIZED'
  | 'FULLY_PAID'
  | 'PARTIAL_POLICY_ALLOWED'
  | 'PARTIAL_PAYMENT_REQUIRES_FULL'
  | 'PAYMENT_PENDING_VERIFICATION'
  | 'UNPAID';

export interface MembershipPaymentActivationResult {
  state: MembershipPaymentActivationState;
  reason: MembershipPaymentActivationReason;
  verifiedPaidMinor: number;
  totalBilledMinor: number;
  balanceDueMinor: number;
  hasPendingVerification: boolean;
}

/**
 * Authoritatively evaluates whether a membership meets payment activation requirements.
 *
 * Rules:
 * - Valid non-expired Trial -> ACTIVATED (under Trial status); Expired Trial -> PENDING_PAYMENT / blocked.
 * - Explicitly authorized Complimentary membership -> ACTIVATED.
 * - Explicitly authorized Pay-Later membership -> ACTIVATED.
 * - Fully paid via verified (SUCCESS / PARTIALLY_REFUNDED) payments -> ACTIVATED.
 * - Partially paid -> ACTIVATED ONLY when gym `allowPartialPaymentActivation === true` (never assumed).
 * - Unpaid, Pending verification, Failed, or zero verified payments -> PENDING_PAYMENT.
 */
export function evaluateMembershipPaymentActivation(params: {
  membership: MembershipRecord | null;
  invoices: InvoiceRecord[];
  payments: PaymentRecord[];
  allowPartialPaymentActivation?: boolean;
  todayIso?: string;
}): MembershipPaymentActivationResult {
  const {
    membership,
    invoices,
    payments,
    allowPartialPaymentActivation = false,
    todayIso,
  } = params;

  if (!membership) {
    return {
      state: 'PENDING_PAYMENT',
      reason: 'NO_MEMBERSHIP',
      verifiedPaidMinor: 0,
      totalBilledMinor: 0,
      balanceDueMinor: 0,
      hasPendingVerification: false,
    };
  }

  if (membership.isTrial) {
    if (todayIso && isValidIsoDate(todayIso) && todayIso > membership.endDate) {
      return {
        state: 'PENDING_PAYMENT',
        reason: 'TRIAL_EXPIRED',
        verifiedPaidMinor: 0,
        totalBilledMinor: 0,
        balanceDueMinor: 0,
        hasPendingVerification: false,
      };
    }
    return {
      state: 'ACTIVATED',
      reason: 'VALID_TRIAL',
      verifiedPaidMinor: 0,
      totalBilledMinor: 0,
      balanceDueMinor: 0,
      hasPendingVerification: false,
    };
  }

  if (
    membership.isComplimentary &&
    Boolean(membership.complimentaryAuthorizedBy?.trim())
  ) {
    return {
      state: 'ACTIVATED',
      reason: 'COMPLIMENTARY',
      verifiedPaidMinor: 0,
      totalBilledMinor: 0,
      balanceDueMinor: 0,
      hasPendingVerification: false,
    };
  }

  if (
    membership.payLaterAuthorized &&
    Boolean(membership.payLaterAuthorizedBy?.trim())
  ) {
    return {
      state: 'ACTIVATED',
      reason: 'PAY_LATER_AUTHORIZED',
      verifiedPaidMinor: 0,
      totalBilledMinor: 0,
      balanceDueMinor: 0,
      hasPendingVerification: false,
    };
  }

  const linkedInvoices = invoices.filter(
    (inv) =>
      inv &&
      !inv.voided &&
      inv.status !== 'VOID' &&
      inv.membershipId === membership.id
  );
  const linkedInvoiceIds = new Set(linkedInvoices.map((inv) => inv.id));

  const seenPayIds = new Set<string>();
  const seenIdemKeys = new Set<string>();
  const linkedPayments: PaymentRecord[] = [];

  for (const p of payments) {
    if (!p || !p.id) continue;
    const matchesMembership =
      p.membershipId === membership.id ||
      (p.invoiceId ? linkedInvoiceIds.has(p.invoiceId) : false);
    if (!matchesMembership) continue;
    if (seenPayIds.has(p.id)) continue;
    const key = p.idempotencyKey?.trim();
    if (key && seenIdemKeys.has(key)) continue;
    seenPayIds.add(p.id);
    if (key) seenIdemKeys.add(key);
    linkedPayments.push(p);
  }

  const hasPendingVerification = linkedPayments.some(
    (p) => p.status === 'PENDING'
  );

  const verifiedPaidMinor = linkedPayments.reduce((sum, p) => {
    if (p.status !== 'SUCCESS' && p.status !== 'PARTIALLY_REFUNDED') {
      return sum;
    }
    const net = Math.max(
      0,
      Math.round(p.amountMinor) - Math.max(0, Math.round(p.refundAmountMinor || 0))
    );
    return sum + net;
  }, 0);

  if (linkedInvoices.length === 0) {
    if (verifiedPaidMinor > 0) {
      return {
        state: 'ACTIVATED',
        reason: 'FULLY_PAID',
        verifiedPaidMinor,
        totalBilledMinor: verifiedPaidMinor,
        balanceDueMinor: 0,
        hasPendingVerification,
      };
    }
    return {
      state: 'PENDING_PAYMENT',
      reason: hasPendingVerification ? 'PAYMENT_PENDING_VERIFICATION' : 'UNPAID',
      verifiedPaidMinor: 0,
      totalBilledMinor: 0,
      balanceDueMinor: 0,
      hasPendingVerification,
    };
  }

  const totalBilledMinor = linkedInvoices.reduce(
    (sum, inv) => sum + Math.max(0, Math.round(inv.totalMinor)),
    0
  );

  if (
    totalBilledMinor === 0 &&
    linkedInvoices.every((inv) => inv.balanceDueMinor === 0 && inv.status === 'PAID')
  ) {
    return {
      state: 'ACTIVATED',
      reason: 'FULLY_PAID',
      verifiedPaidMinor: 0,
      totalBilledMinor: 0,
      balanceDueMinor: 0,
      hasPendingVerification,
    };
  }

  const balanceDueMinor = Math.max(0, totalBilledMinor - verifiedPaidMinor);

  if (verifiedPaidMinor >= totalBilledMinor && totalBilledMinor > 0) {
    return {
      state: 'ACTIVATED',
      reason: 'FULLY_PAID',
      verifiedPaidMinor,
      totalBilledMinor,
      balanceDueMinor: 0,
      hasPendingVerification,
    };
  }

  if (verifiedPaidMinor > 0 && balanceDueMinor > 0) {
    if (allowPartialPaymentActivation === true) {
      return {
        state: 'ACTIVATED',
        reason: 'PARTIAL_POLICY_ALLOWED',
        verifiedPaidMinor,
        totalBilledMinor,
        balanceDueMinor,
        hasPendingVerification,
      };
    }
    return {
      state: 'PENDING_PAYMENT',
      reason: 'PARTIAL_PAYMENT_REQUIRES_FULL',
      verifiedPaidMinor,
      totalBilledMinor,
      balanceDueMinor,
      hasPendingVerification,
    };
  }

  return {
    state: 'PENDING_PAYMENT',
    reason: hasPendingVerification ? 'PAYMENT_PENDING_VERIFICATION' : 'UNPAID',
    verifiedPaidMinor: 0,
    totalBilledMinor,
    balanceDueMinor: totalBilledMinor,
    hasPendingVerification,
  };
}

export interface MemberStatusSummary {
  status: MemberDisplayStatus;
  label: string;
  daysRemaining: number;
  daysOverdue: number;
  inGracePeriod: boolean;
  graceDaysRemaining: number;
  isAutoFrozen: boolean;
  canCheckIn: boolean;
  canManualFreeze: boolean;
  canManualUnfreeze: boolean;
  requiresPaymentToReactivate: boolean;
}

/**
 * Single authoritative lifecycle evaluator for gym members across Directory,
 * Member Details, Owner Dashboard, Attendance/Check-In, and Payments.
 *
 * Lifecycle rules (computed in gym local timezone YYYY-MM-DD):
 * - ARCHIVED account -> DELETED (excluded from normal views, cannot check in)
 * - Active manual freeze covering today & non-expired -> FROZEN (cannot check in, can manually unfreeze)
 * - Unpaid / pending-verification / disallowed-partial non-trial membership -> PENDING_PAYMENT
 *   ("Pending Payment", cannot check in, requires verified payment to activate)
 * - Start date in future (with verified payment or valid trial) -> PENDING (Scheduled)
 * - Valid non-expired Trial -> TRIAL, can check in
 * - Expired Trial (rawDiff < 0) -> immediately blocked from check-in (NO grace period) until paid plan activated
 * - Active & <= 7 days left -> EXPIRING_SOON ("Expires in X days" / "Expires today"), can check in
 * - Active & > 7 days left -> ACTIVE, can check in
 * - Expired paid membership 1..3 days -> EXPIRED_GRACE ("Expired – Grace Period"), MAY still check in
 * - Expired paid membership 4+ days (or suspended/cancelled) -> FROZEN_PAYMENT_REQUIRED
 */
export function evaluateMemberLifecycleStatus(params: {
  accountStatus: MemberAccountStatus;
  effectiveMembershipStatus?: string;
  currentMembership: MembershipRecord | null;
  todayIso: string;
  expiringSoonDays?: number;
  gracePeriodDays?: number;
  paymentActivationState?: MembershipPaymentActivationState;
}): MemberStatusSummary {
  const {
    accountStatus,
    effectiveMembershipStatus,
    currentMembership,
    todayIso,
    expiringSoonDays = EXPIRING_SOON_WARNING_DAYS,
    gracePeriodDays = GRACE_PERIOD_DAYS,
    paymentActivationState,
  } = params;

  if (accountStatus === 'ARCHIVED') {
    return {
      status: 'DELETED',
      label: 'Deleted',
      daysRemaining: 0,
      daysOverdue: 0,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      isAutoFrozen: false,
      canCheckIn: false,
      canManualFreeze: false,
      canManualUnfreeze: false,
      requiresPaymentToReactivate: false,
    };
  }

  if (!currentMembership || effectiveMembershipStatus === 'NONE') {
    return {
      status: 'NO_PLAN',
      label: 'No Plan',
      daysRemaining: 0,
      daysOverdue: 0,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      isAutoFrozen: false,
      canCheckIn: false,
      canManualFreeze: false,
      canManualUnfreeze: false,
      requiresPaymentToReactivate: true,
    };
  }

  const rawDiff = diffCalendarDays(todayIso, currentMembership.endDate);
  const daysRemaining = Math.max(0, rawDiff);
  const daysOverdue = rawDiff < 0 ? Math.abs(rawDiff) : 0;

  if (
    currentMembership.cancelledAt ||
    currentMembership.suspended ||
    effectiveMembershipStatus === 'CANCELLED' ||
    effectiveMembershipStatus === 'SUSPENDED'
  ) {
    return {
      status: 'FROZEN_PAYMENT_REQUIRED',
      label: 'Frozen – Payment Required',
      daysRemaining: 0,
      daysOverdue,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      isAutoFrozen: true,
      canCheckIn: false,
      canManualFreeze: false,
      canManualUnfreeze: false,
      requiresPaymentToReactivate: true,
    };
  }

  const hasActiveManualFreeze =
    effectiveMembershipStatus === 'FROZEN' ||
    currentMembership.freezes.some(
      (f) =>
        f.status === 'ACTIVE' &&
        todayIso >= f.freezeStartDate &&
        todayIso <= f.freezeEndDate
    );

  if (hasActiveManualFreeze) {
    if (rawDiff < 0) {
      return {
        status: 'FROZEN_PAYMENT_REQUIRED',
        label: 'Frozen – Payment Required',
        daysRemaining: 0,
        daysOverdue: Math.max(1, daysOverdue),
        inGracePeriod: false,
        graceDaysRemaining: 0,
        isAutoFrozen: true,
        canCheckIn: false,
        canManualFreeze: false,
        canManualUnfreeze: false,
        requiresPaymentToReactivate: true,
      };
    }
    return {
      status: 'FROZEN',
      label: 'Frozen',
      daysRemaining,
      daysOverdue: 0,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      isAutoFrozen: false,
      canCheckIn: false,
      canManualFreeze: false,
      canManualUnfreeze: true,
      requiresPaymentToReactivate: false,
    };
  }

  if (rawDiff < 0 || effectiveMembershipStatus === 'EXPIRED') {
    const overdue = Math.max(1, daysOverdue);

    // Expired trials NEVER enter the paid-member grace period: block check-in immediately.
    if (currentMembership.isTrial) {
      return {
        status: 'FROZEN_PAYMENT_REQUIRED',
        label: 'Trial Expired – Payment Required',
        daysRemaining: 0,
        daysOverdue: overdue,
        inGracePeriod: false,
        graceDaysRemaining: 0,
        isAutoFrozen: true,
        canCheckIn: false,
        canManualFreeze: false,
        canManualUnfreeze: false,
        requiresPaymentToReactivate: true,
      };
    }

    const resolvedPaymentState =
      paymentActivationState ?? currentMembership.paymentActivationStatus ?? 'ACTIVATED';
    if (resolvedPaymentState === 'PENDING_PAYMENT') {
      return {
        status: 'PENDING_PAYMENT',
        label: 'Pending Payment',
        daysRemaining: 0,
        daysOverdue: overdue,
        inGracePeriod: false,
        graceDaysRemaining: 0,
        isAutoFrozen: false,
        canCheckIn: false,
        canManualFreeze: false,
        canManualUnfreeze: false,
        requiresPaymentToReactivate: true,
      };
    }

    if (overdue <= gracePeriodDays) {
      return {
        status: 'EXPIRED_GRACE',
        label: 'Expired – Grace Period',
        daysRemaining: 0,
        daysOverdue: overdue,
        inGracePeriod: true,
        graceDaysRemaining: Math.max(0, gracePeriodDays - overdue),
        isAutoFrozen: false,
        canCheckIn: true,
        canManualFreeze: false,
        canManualUnfreeze: false,
        requiresPaymentToReactivate: true,
      };
    }

    return {
      status: 'FROZEN_PAYMENT_REQUIRED',
      label: 'Frozen – Payment Required',
      daysRemaining: 0,
      daysOverdue: overdue,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      isAutoFrozen: true,
      canCheckIn: false,
      canManualFreeze: false,
      canManualUnfreeze: false,
      requiresPaymentToReactivate: true,
    };
  }

  if (!currentMembership.isTrial) {
    const resolvedPaymentState =
      effectiveMembershipStatus === 'PENDING_PAYMENT'
        ? 'PENDING_PAYMENT'
        : paymentActivationState ??
          currentMembership.paymentActivationStatus ??
          'ACTIVATED';

    if (resolvedPaymentState === 'PENDING_PAYMENT') {
      return {
        status: 'PENDING_PAYMENT',
        label: 'Pending Payment',
        daysRemaining,
        daysOverdue: 0,
        inGracePeriod: false,
        graceDaysRemaining: 0,
        isAutoFrozen: false,
        canCheckIn: false,
        canManualFreeze: false,
        canManualUnfreeze: false,
        requiresPaymentToReactivate: true,
      };
    }
  }

  if (
    effectiveMembershipStatus === 'PENDING' ||
    todayIso < currentMembership.startDate
  ) {
    return {
      status: 'PENDING',
      label: 'Scheduled',
      daysRemaining,
      daysOverdue: 0,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      isAutoFrozen: false,
      canCheckIn: false,
      canManualFreeze: false,
      canManualUnfreeze: false,
      requiresPaymentToReactivate: false,
    };
  }

  if (currentMembership.isTrial) {
    return {
      status: 'TRIAL',
      label:
        daysRemaining === 0
          ? 'Trial · Ends today'
          : `Trial (${daysRemaining}d left)`,
      daysRemaining,
      daysOverdue: 0,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      isAutoFrozen: false,
      canCheckIn: true,
      canManualFreeze: false,
      canManualUnfreeze: false,
      requiresPaymentToReactivate: false,
    };
  }

  if (daysRemaining <= expiringSoonDays) {
    return {
      status: 'EXPIRING_SOON',
      label:
        daysRemaining === 0
          ? 'Expires today'
          : `Expires in ${daysRemaining} day${daysRemaining === 1 ? '' : 's'}`,
      daysRemaining,
      daysOverdue: 0,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      isAutoFrozen: false,
      canCheckIn: true,
      canManualFreeze: true,
      canManualUnfreeze: false,
      requiresPaymentToReactivate: false,
    };
  }

  return {
    status: 'ACTIVE',
    label: 'Active',
    daysRemaining,
    daysOverdue: 0,
    inGracePeriod: false,
    graceDaysRemaining: 0,
    isAutoFrozen: false,
    canCheckIn: true,
    canManualFreeze: true,
    canManualUnfreeze: false,
    requiresPaymentToReactivate: false,
  };
}

/**
 * Alias kept for callers importing deriveMemberDisplayStatus — delegates directly
 * to evaluateMemberLifecycleStatus so there is strictly one source of truth.
 */
export const deriveMemberDisplayStatus = evaluateMemberLifecycleStatus;

export interface MemberFinancialSummary {
  totalPaidMinor: number;
  lastPaymentAmountMinor: number | null;
  lastPaymentDateIso: string | null;
  nextPaymentDueIso: string | null;
  outstandingMinor: number;
  openInvoiceCount: number;
}

function isSuccessfulCollectionPayment(payment: PaymentRecord): boolean {
  return (
    payment.status === 'SUCCESS' || payment.status === 'PARTIALLY_REFUNDED'
  );
}

/**
 * Computes member financial summary strictly from persisted invoices and payments.
 * Keeps Next Payment Due strictly separate from membership expiry date.
 */
export function computeMemberFinancialSummary(params: {
  invoices: InvoiceRecord[];
  payments: PaymentRecord[];
}): MemberFinancialSummary {
  const activeInvoices = params.invoices.filter(
    (inv) => !inv.voided && inv.status !== 'VOID'
  );
  const openInvoices = activeInvoices
    .filter((inv) => inv.balanceDueMinor > 0)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  const outstandingMinor = openInvoices.reduce(
    (sum, inv) => sum + Math.max(0, Math.round(inv.balanceDueMinor)),
    0
  );

  // Next Payment Due comes strictly from open unpaid/partially-paid invoices — never fabricated from membership expiry
  const nextPaymentDueIso = openInvoices[0]?.dueDate ?? null;

  const successfulPayments = params.payments
    .filter(isSuccessfulCollectionPayment)
    .sort((a, b) => {
      const dateCmp = b.paymentDate.localeCompare(a.paymentDate);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt.localeCompare(a.createdAt);
    });

  const totalPaidMinor = successfulPayments.reduce(
    (sum, p) => sum + Math.max(0, Math.round(p.amountMinor)),
    0
  );

  const latest = successfulPayments[0] ?? null;

  return {
    totalPaidMinor,
    lastPaymentAmountMinor: latest ? Math.max(0, Math.round(latest.amountMinor)) : null,
    lastPaymentDateIso: latest?.paymentDate ?? null,
    nextPaymentDueIso,
    outstandingMinor,
    openInvoiceCount: openInvoices.length,
  };
}

export interface AttendanceByDateResult {
  selectedDateIso: string;
  todayIso: string;
  isToday: boolean;
  isFutureDate: boolean;
  selectedDateVisits: number;
  selectedDateUniqueMembers: number;
  records: GymAttendanceRecord[];
}

/**
 * Filters gym attendance for a specific YYYY-MM-DD date in the gym's timezone.
 * Never fabricates records for future dates.
 */
export function computeAttendanceForDate(params: {
  records: GymAttendanceRecord[];
  selectedDateIso: string;
  todayIso: string;
}): AttendanceByDateResult {
  const selectedDateIso = isValidIsoDate(params.selectedDateIso)
    ? params.selectedDateIso
    : params.todayIso;
  const isToday = selectedDateIso === params.todayIso;
  const isFutureDate = selectedDateIso > params.todayIso;

  if (isFutureDate) {
    return {
      selectedDateIso,
      todayIso: params.todayIso,
      isToday: false,
      isFutureDate: true,
      selectedDateVisits: 0,
      selectedDateUniqueMembers: 0,
      records: [],
    };
  }

  const dayRecords = params.records
    .filter((r) => r.checkInDate === selectedDateIso)
    .sort((a, b) => b.timestampMs - a.timestampMs);

  const successfulDay = dayRecords.filter((r) => r.status === 'SUCCESS');
  const uniqueMembers = new Set(successfulDay.map((r) => r.memberId)).size;

  return {
    selectedDateIso,
    todayIso: params.todayIso,
    isToday,
    isFutureDate: false,
    selectedDateVisits: successfulDay.length,
    selectedDateUniqueMembers: uniqueMembers,
    records: dayRecords,
  };
}

export interface OwnerPaymentSummary {
  collectedThisMonthMinor: number;
  totalCollectedMinor: number;
  outstandingDuesMinor: number;
  paymentsTodayMinor: number;
  paymentsTodayCount: number;
}

/**
 * Computes the 4 simplified Gym Owner Payments summary cards from real payment & invoice records.
 * Excludes FAILED, PENDING, CANCELLED, and fully REFUNDED records from collected totals,
 * and never produces confusing negative net-cash values.
 */
export function computeOwnerPaymentSummary(params: {
  payments: PaymentRecord[];
  invoices: InvoiceRecord[];
  todayIso: string;
}): OwnerPaymentSummary {
  const { start: monthStart, end: monthEnd } = getMonthRange(params.todayIso);

  let collectedThisMonthMinor = 0;
  let totalCollectedMinor = 0;
  let paymentsTodayMinor = 0;
  let paymentsTodayCount = 0;

  for (const payment of params.payments) {
    if (!isSuccessfulCollectionPayment(payment)) continue;
    const amt = Math.max(0, Math.round(payment.amountMinor));
    totalCollectedMinor += amt;

    if (payment.paymentDate >= monthStart && payment.paymentDate <= monthEnd) {
      collectedThisMonthMinor += amt;
    }
    if (payment.paymentDate === params.todayIso) {
      paymentsTodayMinor += amt;
      paymentsTodayCount += 1;
    }
  }

  const outstandingDuesMinor = params.invoices
    .filter((inv) => !inv.voided && inv.status !== 'VOID')
    .reduce((sum, inv) => sum + Math.max(0, Math.round(inv.balanceDueMinor)), 0);

  return {
    collectedThisMonthMinor,
    totalCollectedMinor,
    outstandingDuesMinor,
    paymentsTodayMinor,
    paymentsTodayCount,
  };
}

export type OwnerPaymentDisplayStatus = 'PAID' | 'PARTIAL' | 'PENDING' | 'FAILED';

export interface OwnerPaymentViewItem {
  id: string;
  receiptNumber: string;
  invoiceId: string;
  invoiceNumber: string;
  memberId: string;
  memberName: string;
  memberCode: string;
  memberPhone: string;
  amountMinor: number;
  paymentMethod: PaymentMethod;
  paymentDate: string;
  createdAt: string;
  transactionReference: string;
  notes: string;
  rawStatus: PaymentRecord['status'];
  displayStatus: OwnerPaymentDisplayStatus;
  planName: string | null;
  membershipStartDate: string | null;
  membershipEndDate: string | null;
  invoiceTotalMinor: number;
  previousBalanceMinor: number;
  remainingBalanceMinor: number;
}

/**
 * Maps a persisted PaymentRecord + its linked InvoiceRecord to a clear, non-redundant owner status.
 */
export function derivePaymentDisplayStatus(
  payment: Pick<PaymentRecord, 'status'>,
  invoice: Pick<InvoiceRecord, 'balanceDueMinor'> | null | undefined
): OwnerPaymentDisplayStatus {
  if (payment.status === 'FAILED' || payment.status === 'CANCELLED') {
    return 'FAILED';
  }
  if (payment.status === 'PENDING') {
    return 'PENDING';
  }
  if (invoice && invoice.balanceDueMinor > 0) {
    return 'PARTIAL';
  }
  return 'PAID';
}

export type PaymentStatusFilter = 'ALL' | 'PAID' | 'PENDING' | 'FAILED';
export type PaymentDateFilter = 'ALL' | 'TODAY' | 'THIS_WEEK' | 'THIS_MONTH' | 'CUSTOM';
export type PaymentSortOption = 'NEWEST' | 'OLDEST' | 'HIGHEST' | 'LOWEST';

/**
 * Pure search, status filter, date range filter, and sorting for the Gym Owner Payments list.
 */
export function filterAndSortOwnerPayments(params: {
  payments: OwnerPaymentViewItem[];
  search: string;
  statusFilter: PaymentStatusFilter;
  dateFilter: PaymentDateFilter;
  customStartIso?: string;
  customEndIso?: string;
  sortBy: PaymentSortOption;
  todayIso: string;
}): OwnerPaymentViewItem[] {
  const q = params.search.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  const { start: monthStart, end: monthEnd } = getMonthRange(params.todayIso);
  const weekStart = addCalendarDays(params.todayIso, -6);

  const filtered = params.payments.filter((item) => {
    // Status filter
    if (params.statusFilter === 'PAID') {
      if (item.displayStatus !== 'PAID' && item.displayStatus !== 'PARTIAL') {
        return false;
      }
    } else if (params.statusFilter === 'PENDING') {
      if (item.displayStatus !== 'PENDING') return false;
    } else if (params.statusFilter === 'FAILED') {
      if (item.displayStatus !== 'FAILED') return false;
    }

    // Date filter
    if (params.dateFilter === 'TODAY') {
      if (item.paymentDate !== params.todayIso) return false;
    } else if (params.dateFilter === 'THIS_WEEK') {
      if (item.paymentDate < weekStart || item.paymentDate > params.todayIso) {
        return false;
      }
    } else if (params.dateFilter === 'THIS_MONTH') {
      if (item.paymentDate < monthStart || item.paymentDate > monthEnd) {
        return false;
      }
    } else if (params.dateFilter === 'CUSTOM') {
      const start = params.customStartIso?.trim() ?? '';
      const end = params.customEndIso?.trim() ?? '';
      if (start && isValidIsoDate(start) && item.paymentDate < start) {
        return false;
      }
      if (end && isValidIsoDate(end) && item.paymentDate > end) {
        return false;
      }
    }

    // Search filter (member name, member ID, phone, receipt number, transaction reference)
    if (q) {
      const phoneDigits = item.memberPhone.replace(/\D/g, '');
      const matches =
        item.memberName.toLowerCase().includes(q) ||
        item.memberCode.toLowerCase().includes(q) ||
        item.memberPhone.toLowerCase().includes(q) ||
        (qDigits.length >= 3 && phoneDigits.includes(qDigits)) ||
        item.receiptNumber.toLowerCase().includes(q) ||
        item.transactionReference.toLowerCase().includes(q) ||
        item.invoiceNumber.toLowerCase().includes(q);
      if (!matches) return false;
    }

    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (params.sortBy === 'OLDEST') {
      const d = a.paymentDate.localeCompare(b.paymentDate);
      return d !== 0 ? d : a.createdAt.localeCompare(b.createdAt);
    }
    if (params.sortBy === 'HIGHEST') {
      const amtDiff = b.amountMinor - a.amountMinor;
      return amtDiff !== 0 ? amtDiff : b.createdAt.localeCompare(a.createdAt);
    }
    if (params.sortBy === 'LOWEST') {
      const amtDiff = a.amountMinor - b.amountMinor;
      return amtDiff !== 0 ? amtDiff : b.createdAt.localeCompare(a.createdAt);
    }
    // NEWEST (default)
    const d = b.paymentDate.localeCompare(a.paymentDate);
    return d !== 0 ? d : b.createdAt.localeCompare(a.createdAt);
  });

  return sorted;
}
