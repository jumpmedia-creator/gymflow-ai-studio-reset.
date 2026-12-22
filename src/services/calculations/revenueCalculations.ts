import type {
  BillingInterval,
  GymMemberRecord,
  GymRecord,
  InvoiceRecord,
  MembershipRecord,
  PaymentRecord,
  SaasInvoiceRecord,
  SaasPaymentRecord,
  SaasSubscription,
} from '../../types/saas';
import { getGymLocalDateIso, getMonthRange } from './dateCalculations.ts';
import { getEffectiveMembershipStatus } from './membershipCalculations.ts';
import { getNetPaymentContributionMinor } from './paymentCalculations.ts';
import {
  calculatePlatformSaasBillingTotals,
  reconcileSaasInvoices,
} from './saasBillingCalculations.ts';

export interface GymRevenueSummary {
  grossCashCollectedMinor: number;
  refundsMinor: number;
  netCashCollectedMinor: number;
  newMembershipSalesMinor: number;
  renewalRevenueMinor: number;
  upgradeRevenueMinor: number;
  addonRevenueMinor: number;
  outstandingBalanceMinor: number;
}

/**
 * Calculates real cash collection, refunds, net collection, sales breakdown, and
 * outstanding invoice balances from actual payment and invoice records.
 * Never multiplies member count by plan price.
 */
export function calculateGymRevenueMetrics(params: {
  payments: PaymentRecord[];
  invoices: InvoiceRecord[];
  periodStartIso?: string;
  periodEndIso?: string;
}): GymRevenueSummary {
  const { payments, invoices, periodStartIso, periodEndIso } = params;

  let grossCashCollectedMinor = 0;
  let refundsMinor = 0;
  let newMembershipSalesMinor = 0;
  let renewalRevenueMinor = 0;
  let upgradeRevenueMinor = 0;
  let addonRevenueMinor = 0;

  for (const payment of payments) {
    const inPeriod =
      (!periodStartIso || payment.paymentDate >= periodStartIso) &&
      (!periodEndIso || payment.paymentDate <= periodEndIso);

    if (
      inPeriod &&
      (payment.status === 'SUCCESS' ||
        payment.status === 'PARTIALLY_REFUNDED' ||
        payment.status === 'REFUNDED')
    ) {
      const { grossMinor } = getNetPaymentContributionMinor(payment);
      grossCashCollectedMinor += grossMinor;

      if (payment.saleCategory === 'NEW_MEMBERSHIP') {
        newMembershipSalesMinor += grossMinor;
      } else if (payment.saleCategory === 'RENEWAL') {
        renewalRevenueMinor += grossMinor;
      } else if (payment.saleCategory === 'UPGRADE') {
        upgradeRevenueMinor += grossMinor;
      } else if (payment.saleCategory === 'ADD_ON') {
        addonRevenueMinor += grossMinor;
      }
    }

    // Refunds counted by refund date within selected period
    if (payment.refundHistory && payment.refundHistory.length > 0) {
      for (const ref of payment.refundHistory) {
        const refInPeriod =
          (!periodStartIso || ref.refundDate >= periodStartIso) &&
          (!periodEndIso || ref.refundDate <= periodEndIso);
        if (refInPeriod) {
          refundsMinor += Math.max(0, Math.round(ref.amountMinor));
        }
      }
    } else if (
      inPeriod &&
      (payment.status === 'REFUNDED' || payment.status === 'PARTIALLY_REFUNDED')
    ) {
      refundsMinor += Math.max(0, Math.round(payment.refundAmountMinor));
    }
  }

  const outstandingBalanceMinor = invoices
    .filter((inv) => !inv.voided && inv.status !== 'VOID')
    .reduce((sum, inv) => sum + Math.max(0, Math.round(inv.balanceDueMinor)), 0);

  return {
    grossCashCollectedMinor,
    refundsMinor,
    netCashCollectedMinor: grossCashCollectedMinor - refundsMinor,
    newMembershipSalesMinor,
    renewalRevenueMinor,
    upgradeRevenueMinor,
    addonRevenueMinor,
    outstandingBalanceMinor,
  };
}

/**
 * Normalizes a SaaS subscription price into Monthly Recurring Revenue (integer minor units).
 */
export function normalizeToMrrMinor(
  priceMinor: number,
  interval: BillingInterval
): number {
  const safePrice = Math.max(0, Math.round(priceMinor));
  switch (interval) {
    case 'MONTHLY':
      return safePrice;
    case 'QUARTERLY':
      return Math.round(safePrice / 3);
    case 'HALF_YEARLY':
      return Math.round(safePrice / 6);
    case 'YEARLY':
      return Math.round(safePrice / 12);
  }
}

/**
 * Safe growth rate percentage: ((current - previous) / previous) * 100.
 * Never divides by zero.
 */
export function calculateGrowthRatePercent(
  currentValue: number,
  previousValue: number
): number {
  if (previousValue <= 0) {
    return currentValue > 0 ? 100 : 0;
  }
  return Number((((currentValue - previousValue) / previousValue) * 100).toFixed(1));
}

export interface PlatformSaasMetrics {
  totalGyms: number;
  activeGyms: number;
  trialGyms: number;
  suspendedGyms: number;
  cancelledGyms: number;
  newGymsThisMonth: number;
  totalMembers: number;
  activeMembers: number;
  gymGrowthRatePercent: number;
  gymChurnRatePercent: number;
  mrrMinor: number;
  arrMinor: number;
  cashCollectedMinor: number;
  recurringGrossCollectedMinor: number;
  recurringRefundsMinor: number;
  recurringRevenueMinor: number;
  oneTimeRevenueMinor: number;
  oneTimeRefundsMinor: number;
  oneTimeNetRevenueMinor: number;
  refundsMinor: number;
  outstandingInvoicesMinor: number;
  netRevenueMinor: number;
}

/**
 * Calculates Super Admin platform-level KPIs & SaaS revenue metrics without mixing
 * gym member dues with GymFlow SaaS subscription revenue.
 */
export function calculatePlatformSaasMetrics(params: {
  gyms: GymRecord[];
  members: GymMemberRecord[];
  memberships: MembershipRecord[];
  subscriptions: SaasSubscription[];
  saasPayments: SaasPaymentRecord[];
  saasInvoices: SaasInvoiceRecord[];
  platformTodayIso: string;
}): PlatformSaasMetrics {
  const {
    gyms,
    members,
    memberships,
    subscriptions,
    saasPayments,
    saasInvoices,
    platformTodayIso,
  } = params;

  const { start: monthStart, end: monthEnd } = getMonthRange(platformTodayIso);

  const totalGyms = gyms.length;
  const activeGyms = gyms.filter((g) => g.status === 'ACTIVE').length;
  const trialGyms = gyms.filter((g) => g.status === 'TRIAL').length;
  const suspendedGyms = gyms.filter((g) => g.status === 'SUSPENDED').length;
  const cancelledGyms = gyms.filter((g) => g.status === 'CANCELLED').length;
  const newGymsThisMonth = gyms.filter(
    (g) => g.createdAtIso >= monthStart && g.createdAtIso <= monthEnd
  ).length;

  // Previous period gyms = gyms created before current month start
  const previousPeriodGyms = gyms.filter(
    (g) => g.createdAtIso < monthStart
  ).length;
  const gymGrowthRatePercent = calculateGrowthRatePercent(
    totalGyms,
    previousPeriodGyms
  );

  // Churn rate = gyms cancelled in current month / gyms active at start of month
  const gymsActiveAtStart = gyms.filter(
    (g) =>
      g.createdAtIso < monthStart &&
      (!g.cancelledAtIso || g.cancelledAtIso >= monthStart)
  ).length;
  const gymsLostThisMonth = gyms.filter(
    (g) =>
      g.status === 'CANCELLED' &&
      g.cancelledAtIso !== null &&
      g.cancelledAtIso >= monthStart &&
      g.cancelledAtIso <= monthEnd
  ).length;
  const gymChurnRatePercent =
    gymsActiveAtStart > 0
      ? Number(((gymsLostThisMonth / gymsActiveAtStart) * 100).toFixed(1))
      : 0;

  // Total & Active members across gyms without double counting
  const nonArchivedMembers = members.filter(
    (m) => m.accountStatus !== 'ARCHIVED'
  );
  const memberIds = new Set(nonArchivedMembers.map((m) => m.id));
  const totalMembers = memberIds.size;

  const activeMemberIdSet = new Set<string>();
  for (const ms of memberships) {
    if (
      memberIds.has(ms.memberId) &&
      getEffectiveMembershipStatus(ms, platformTodayIso) === 'ACTIVE'
    ) {
      activeMemberIdSet.add(ms.memberId);
    }
  }
  const activeMembers = activeMemberIdSet.size;

  // MRR & ARR: active recurring subscriptions only on active gyms (deduplicated, exclude cancelled/past-due)
  const activeGymIds = new Set(
    gyms.filter((g) => g.status === 'ACTIVE').map((g) => g.id)
  );
  const seenSubIds = new Set<string>();
  let mrrMinor = 0;
  for (const sub of subscriptions) {
    if (seenSubIds.has(sub.id)) continue;
    seenSubIds.add(sub.id);
    if (
      sub.status === 'ACTIVE' &&
      (gyms.length === 0 || activeGymIds.has(sub.gymId))
    ) {
      mrrMinor += normalizeToMrrMinor(sub.priceMinor, sub.billingInterval);
    }
  }
  const arrMinor = mrrMinor * 12;

  // Real SaaS payment & refund totals via single unified calculation function
  const billingTotals = calculatePlatformSaasBillingTotals({
    saasPayments,
    selectedMonthYm: null,
  });

  // Unpaid SaaS invoices reconciled against linked payments & lifecycle status
  // (excludes paid, void/cancelled, and fully refunded invoices; never counted as collected cash)
  const reconciledInvoices = reconcileSaasInvoices({
    saasInvoices,
    saasPayments,
    gyms,
    subscriptions,
    todayIso: platformTodayIso,
  });
  const outstandingInvoicesMinor = reconciledInvoices
    .filter((inv) => inv.isOutstanding)
    .reduce((sum, inv) => sum + inv.balanceDueMinor, 0);

  return {
    totalGyms,
    activeGyms,
    trialGyms,
    suspendedGyms,
    cancelledGyms,
    newGymsThisMonth,
    totalMembers,
    activeMembers,
    gymGrowthRatePercent,
    gymChurnRatePercent,
    mrrMinor,
    arrMinor,
    cashCollectedMinor: billingTotals.cashCollectedGrossMinor,
    recurringGrossCollectedMinor: billingTotals.recurringGrossCollectedMinor,
    recurringRefundsMinor: billingTotals.recurringRefundsMinor,
    recurringRevenueMinor: billingTotals.recurringCollectedNetMinor,
    oneTimeRevenueMinor: billingTotals.oneTimeRevenueMinor,
    oneTimeRefundsMinor: billingTotals.oneTimeRefundsMinor,
    oneTimeNetRevenueMinor: billingTotals.oneTimeNetRevenueMinor,
    refundsMinor: billingTotals.refundsIssuedMinor,
    outstandingInvoicesMinor,
    netRevenueMinor: billingTotals.netCashMinor,
  };
}

export type HumanSaasPaymentStatus =
  | 'Paid'
  | 'Pending'
  | 'Failed'
  | 'Partially Refunded'
  | 'Refunded';

/**
 * Maps internal technical SaaS payment statuses to business-friendly labels.
 */
export function formatSaasPaymentStatusLabel(
  status: SaasPaymentRecord['status']
): HumanSaasPaymentStatus {
  switch (status) {
    case 'SUCCESS':
      return 'Paid';
    case 'PENDING':
      return 'Pending';
    case 'FAILED':
      return 'Failed';
    case 'PARTIALLY_REFUNDED':
      return 'Partially Refunded';
    case 'REFUNDED':
      return 'Refunded';
    default:
      return 'Pending';
  }
}

export interface PlatformSaasPeriodRevenue {
  totalCollectedMinor: number;
  recurringCollectedMinor: number;
  oneTimeCollectedMinor: number;
  refundsMinor: number;
  netCollectedMinor: number;
  recurringSharePercent: number;
  oneTimeSharePercent: number;
  refundRatePercent: number;
  netRetentionPercent: number;
  mrrMinor: number;
  arrMinor: number;
  activePayingSubscriptionsCount: number;
  outstandingPaymentsMinor: number;
  unpaidInvoicesCount: number;
  successfulPaymentCount: number;
}

function safePercent(part: number, total: number): number {
  if (total <= 0) return 0;
  return Number(((part / total) * 100).toFixed(1));
}

/**
 * Computes consistent, deduplicated SaaS Revenue & Payments metrics for a chosen
 * date range while keeping projected recurring revenue (MRR/ARR) and unpaid
 * outstanding balances strictly separated from actual cash collected.
 */
export function calculatePlatformSaasRevenueForPeriod(params: {
  saasPayments: SaasPaymentRecord[];
  saasInvoices: SaasInvoiceRecord[];
  subscriptions: SaasSubscription[];
  gyms?: GymRecord[];
  periodStartIso?: string;
  periodEndIso?: string;
}): PlatformSaasPeriodRevenue {
  const {
    saasPayments,
    saasInvoices,
    subscriptions,
    gyms,
    periodStartIso,
    periodEndIso,
  } = params;

  const activeGymIds = gyms
    ? new Set(gyms.filter((g) => g.status === 'ACTIVE').map((g) => g.id))
    : null;

  // Projected MRR / ARR: active recurring subscriptions only (never historical cash or one-time)
  const seenSubIds = new Set<string>();
  let mrrMinor = 0;
  let activePayingSubscriptionsCount = 0;
  for (const sub of subscriptions) {
    if (seenSubIds.has(sub.id)) continue;
    seenSubIds.add(sub.id);
    if (
      sub.status === 'ACTIVE' &&
      (!activeGymIds || activeGymIds.has(sub.gymId))
    ) {
      mrrMinor += normalizeToMrrMinor(sub.priceMinor, sub.billingInterval);
      activePayingSubscriptionsCount += 1;
    }
  }
  const arrMinor = mrrMinor * 12;

  // Collected Cash & Refunds within selected date range via unified calculation function
  const periodTotals = calculatePlatformSaasBillingTotals({
    saasPayments,
    selectedMonthYm: null,
    periodStartIso,
    periodEndIso,
  });

  const totalCollectedMinor = periodTotals.cashCollectedGrossMinor;
  const recurringCollectedMinor = periodTotals.recurringGrossCollectedMinor;
  const oneTimeCollectedMinor = periodTotals.oneTimeRevenueMinor;
  const refundsMinor = periodTotals.refundsIssuedMinor;
  const netCollectedMinor = periodTotals.netCashMinor;
  const successfulPaymentCount = periodTotals.paymentCount;

  // Outstanding balances owed to GymFlow (reconciled; never counted as collected revenue)
  const reconciledInvoices = reconcileSaasInvoices({
    saasInvoices,
    saasPayments,
    gyms: gyms ?? [],
    subscriptions,
    todayIso: periodEndIso ?? getGymLocalDateIso(),
  });
  const openInvoices = reconciledInvoices.filter((inv) => inv.isOutstanding);
  const outstandingPaymentsMinor = openInvoices.reduce(
    (sum, inv) => sum + inv.balanceDueMinor,
    0
  );
  const unpaidInvoicesCount = openInvoices.length;

  return {
    totalCollectedMinor,
    recurringCollectedMinor,
    oneTimeCollectedMinor,
    refundsMinor,
    netCollectedMinor,
    recurringSharePercent: safePercent(recurringCollectedMinor, totalCollectedMinor),
    oneTimeSharePercent: safePercent(oneTimeCollectedMinor, totalCollectedMinor),
    refundRatePercent: safePercent(refundsMinor, totalCollectedMinor),
    netRetentionPercent: safePercent(netCollectedMinor, totalCollectedMinor),
    mrrMinor,
    arrMinor,
    activePayingSubscriptionsCount,
    outstandingPaymentsMinor,
    unpaidInvoicesCount,
    successfulPaymentCount,
  };
}
