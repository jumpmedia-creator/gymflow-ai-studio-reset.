import type {
  BillingInterval,
  GymRecord,
  SaaSPlanDefinition,
  SaasInvoiceRecord,
  SaasPaymentMethod,
  SaasPaymentRecord,
  SaasSubscription,
} from '../../types/saas';
import {
  DEFAULT_GYM_TIMEZONE,
  diffCalendarDays,
  getGymLocalDateIso,
} from './dateCalculations.ts';
import {
  buildTimeBuckets,
  resolveDashboardDateRange,
  type AnalyticsGranularity,
  type DashboardDateRangePreset,
} from './dashboardAnalyticsCalculations.ts';
import {
  formatSaasPaymentMethodLabel,
  reconcileSaasInvoices,
} from './saasBillingCalculations.ts';

export interface PlatformTenantGrowthPoint {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
  newGyms: number;
  cumulativeGyms: number;
}

export interface PlatformTenantGrowthSeries {
  granularity: AnalyticsGranularity;
  startDate: string;
  endDate: string;
  totalRegisteredGyms: number;
  newGymsInRange: number;
  points: PlatformTenantGrowthPoint[];
}

export interface PlatformDistributionSlice {
  key: string;
  label: string;
  count: number;
  percentage: number;
  tone: 'emerald' | 'sky' | 'amber' | 'rose' | 'violet' | 'slate';
}

export interface PlatformSubscriptionDistribution {
  totalGyms: number;
  byPlan: PlatformDistributionSlice[];
  byStatus: PlatformDistributionSlice[];
}

export interface PlatformRevenueTrendPoint {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
  grossMinor: number;
  refundsMinor: number;
  netMinor: number;
  monthlyMinor: number;
  annualMinor: number;
  otherIntervalMinor: number;
  oneTimeMinor: number;
  paymentCount: number;
}

export interface PlatformRevenueTrendSeries {
  granularity: AnalyticsGranularity;
  startDate: string;
  endDate: string;
  currency: string;
  grossVerifiedMinor: number;
  refundsMinor: number;
  netVerifiedMinor: number;
  monthlyPlanMinor: number;
  annualPlanMinor: number;
  otherIntervalMinor: number;
  oneTimeMinor: number;
  verifiedPaymentCount: number;
  points: PlatformRevenueTrendPoint[];
}

export interface PlatformPaymentStatusSummary {
  count: number;
  amountMinor: number;
}

export interface PlatformPaymentOverview {
  startDate: string;
  endDate: string;
  totalPayments: number;
  successful: PlatformPaymentStatusSummary;
  pendingVerification: PlatformPaymentStatusSummary;
  failed: PlatformPaymentStatusSummary;
  refunded: PlatformPaymentStatusSummary;
}

export interface PlatformOutstandingAgeBucket {
  key: 'NOT_YET_DUE' | 'OVERDUE_1_15' | 'OVERDUE_16_30' | 'OVERDUE_30_PLUS';
  label: string;
  count: number;
  amountMinor: number;
  isOverdue: boolean;
}

export interface PlatformOutstandingRevenue {
  asOfDateIso: string;
  totalOutstandingMinor: number;
  totalOpenInvoices: number;
  overdue: {
    count: number;
    amountMinor: number;
    percentage: number;
  };
  notYetDue: {
    count: number;
    amountMinor: number;
    percentage: number;
  };
  byAgeBucket: PlatformOutstandingAgeBucket[];
}

export interface PlatformStateTenantStatusBreakdown {
  active: number;
  trial: number;
  suspended: number;
  cancelled: number;
}

export interface PlatformStateTenantItem {
  key: string;
  state: string;
  isUnknown: boolean;
  count: number;
  percentage: number;
  byStatus: PlatformStateTenantStatusBreakdown;
}

export interface PlatformTenantsByState {
  startDate: string;
  endDate: string;
  totalRegisteredGyms: number;
  totalGymsInRange: number;
  stateCount: number;
  unknownCount: number;
  items: PlatformStateTenantItem[];
}

export interface PlatformPaymentModeItem {
  method: SaasPaymentMethod;
  label: string;
  grossVerifiedMinor: number;
  refundsMinor: number;
  netVerifiedMinor: number;
  transactionCount: number;
  refundCount: number;
  percentage: number;
  tone: 'emerald' | 'sky' | 'amber' | 'violet' | 'slate';
}

export interface PlatformPaymentsByMode {
  startDate: string;
  endDate: string;
  currency: string;
  grossVerifiedMinor: number;
  refundsMinor: number;
  netVerifiedMinor: number;
  verifiedTransactionCount: number;
  refundedTransactionCount: number;
  items: PlatformPaymentModeItem[];
}

export interface PlatformAnalyticsPayload {
  timezone: string;
  todayIso: string;
  currency: string;
  filters: {
    range: DashboardDateRangePreset;
    startDate: string;
    endDate: string;
    tenantGranularity: AnalyticsGranularity;
    revenueGranularity: AnalyticsGranularity;
  };
  tenantGrowth: PlatformTenantGrowthSeries;
  subscriptionDistribution: PlatformSubscriptionDistribution;
  revenueTrend: PlatformRevenueTrendSeries;
  paymentOverview: PlatformPaymentOverview;
  outstandingRevenue: PlatformOutstandingRevenue;
  tenantsByState: PlatformTenantsByState;
  paymentsByMode: PlatformPaymentsByMode;
}

function roundPct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function extractGymRegistrationDateIso(
  gym: GymRecord,
  timezone: string = DEFAULT_GYM_TIMEZONE
): string {
  const raw = gym.createdAtIso;
  if (!raw) return '1970-01-01';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return raw.slice(0, 10);
  }
  return getGymLocalDateIso(parsed, timezone);
}

function extractPaymentDateIso(
  payment: SaasPaymentRecord,
  timezone: string = DEFAULT_GYM_TIMEZONE
): string {
  const raw = payment.paymentDateIso || payment.createdAt || '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return raw.slice(0, 10);
  }
  return getGymLocalDateIso(parsed, timezone);
}

function extractRefundDateIso(
  payment: SaasPaymentRecord,
  timezone: string = DEFAULT_GYM_TIMEZONE
): string {
  const raw = payment.refundDateIso || payment.paymentDateIso || payment.createdAt || '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return raw.slice(0, 10);
  }
  return getGymLocalDateIso(parsed, timezone);
}

function dedupePaymentsById(payments: SaasPaymentRecord[]): SaasPaymentRecord[] {
  const map = new Map<string, SaasPaymentRecord>();
  for (const p of payments) {
    if (!p.id) continue;
    map.set(p.id, p);
  }
  return Array.from(map.values());
}

function isFailedOrCancelledPayment(payment: SaasPaymentRecord): boolean {
  return (
    payment.status === 'FAILED' ||
    payment.status === 'CANCELLED' ||
    payment.verificationStatus === 'FAILED'
  );
}

function isPendingVerificationPayment(payment: SaasPaymentRecord): boolean {
  if (isFailedOrCancelledPayment(payment)) return false;
  if (
    payment.status === 'SUCCESS' ||
    payment.status === 'PARTIALLY_REFUNDED' ||
    payment.status === 'REFUNDED'
  ) {
    // Only treat as pending if explicitly marked PENDING_VERIFICATION while NOT already verified
    return payment.verificationStatus === 'PENDING_VERIFICATION';
  }
  return (
    payment.status === 'PENDING' ||
    payment.verificationStatus === 'PENDING_VERIFICATION'
  );
}

function isVerifiedCollectionPayment(payment: SaasPaymentRecord): boolean {
  if (isFailedOrCancelledPayment(payment)) return false;
  if (isPendingVerificationPayment(payment)) return false;
  if (payment.verificationStatus === 'UNVERIFIED') return false;
  return (
    payment.status === 'SUCCESS' ||
    payment.status === 'PARTIALLY_REFUNDED' ||
    payment.status === 'REFUNDED'
  );
}

function resolvePaymentRefundMinor(payment: SaasPaymentRecord): number {
  if (payment.status === 'REFUNDED') {
    return Math.max(0, Math.round(payment.refundAmountMinor || payment.amountMinor));
  }
  if (payment.status === 'PARTIALLY_REFUNDED') {
    return Math.max(
      0,
      Math.min(payment.amountMinor, Math.round(payment.refundAmountMinor || 0))
    );
  }
  return 0;
}

function resolvePaymentBillingInterval(
  payment: SaasPaymentRecord,
  invoiceById: Map<string, SaasInvoiceRecord>,
  subByGymId: Map<string, SaasSubscription>
): BillingInterval | null {
  // One-time charges (hardware/setup/add-ons) must NOT be misclassified as Monthly or Annual subscription collections
  if (payment.category === 'ONE_TIME') return null;
  if (payment.requestedBillingInterval) return payment.requestedBillingInterval;
  if (payment.invoiceId) {
    const inv = invoiceById.get(payment.invoiceId);
    if (inv?.billingInterval) return inv.billingInterval;
  }
  const sub = subByGymId.get(payment.gymId);
  return sub?.billingInterval ?? null;
}

export function buildPlatformTenantGrowthSeries(params: {
  gyms: GymRecord[];
  startDate: string;
  endDate: string;
  granularity: AnalyticsGranularity;
  timezone?: string;
}): PlatformTenantGrowthSeries {
  const tz = params.timezone || DEFAULT_GYM_TIMEZONE;
  const buckets = buildTimeBuckets(
    params.startDate,
    params.endDate,
    params.granularity
  );

  // Deduplicate gyms by id so each gym is counted once
  const uniqueGyms = Array.from(
    new Map(params.gyms.map((g) => [g.id, g])).values()
  );

  const gymDates = uniqueGyms.map((g) => ({
    id: g.id,
    dateIso: extractGymRegistrationDateIso(g, tz),
  }));

  const priorCount = gymDates.filter((g) => g.dateIso < params.startDate).length;
  let runningTotal = priorCount;
  let newGymsInRange = 0;

  const points: PlatformTenantGrowthPoint[] = buckets.map((bucket) => {
    const newGyms = gymDates.filter(
      (g) => g.dateIso >= bucket.startDate && g.dateIso <= bucket.endDate
    ).length;
    runningTotal += newGyms;
    newGymsInRange += newGyms;
    return {
      key: bucket.key,
      label: bucket.label,
      startDate: bucket.startDate,
      endDate: bucket.endDate,
      newGyms,
      cumulativeGyms: runningTotal,
    };
  });

  return {
    granularity: params.granularity,
    startDate: params.startDate,
    endDate: params.endDate,
    totalRegisteredGyms: uniqueGyms.length,
    newGymsInRange,
    points,
  };
}

export function buildPlatformSubscriptionDistribution(params: {
  gyms: GymRecord[];
  subscriptions: SaasSubscription[];
  plans: SaaSPlanDefinition[];
}): PlatformSubscriptionDistribution {
  const uniqueGyms = Array.from(
    new Map(params.gyms.map((g) => [g.id, g])).values()
  );
  const subByGymId = new Map<string, SaasSubscription>();
  for (const sub of params.subscriptions) {
    subByGymId.set(sub.gymId, sub);
  }
  const planById = new Map<string, SaaSPlanDefinition>();
  for (const plan of params.plans) {
    planById.set(plan.id, plan);
  }

  const planCounts: Record<string, number> = {
    STARTER: 0,
    GROWTH: 0,
    PRO: 0,
    ENTERPRISE: 0,
    OTHER: 0,
  };

  const statusCounts: Record<string, number> = {
    TRIAL: 0,
    ACTIVE: 0,
    PAST_DUE: 0,
    SUSPENDED: 0,
    CANCELLED: 0,
  };

  for (const gym of uniqueGyms) {
    const sub = subByGymId.get(gym.id);
    const plan = sub?.planId ? planById.get(sub.planId) : undefined;
    const code = (plan?.code || '').toUpperCase();
    const name = (plan?.name || sub?.planName || '').toLowerCase();

    if (code === 'STARTER' || name.includes('starter')) {
      planCounts.STARTER += 1;
    } else if (code === 'GROWTH' || name.includes('growth')) {
      planCounts.GROWTH += 1;
    } else if (code === 'PRO' || name.includes('pro')) {
      planCounts.PRO += 1;
    } else if (code === 'ENTERPRISE' || name.includes('enterprise')) {
      planCounts.ENTERPRISE += 1;
    } else {
      planCounts.OTHER += 1;
    }

    // Status reconciliation consistent with tenant & subscription lifecycle
    if (gym.status === 'CANCELLED' || sub?.status === 'CANCELLED') {
      statusCounts.CANCELLED += 1;
    } else if (gym.status === 'SUSPENDED') {
      statusCounts.SUSPENDED += 1;
    } else if (sub?.status === 'PAST_DUE') {
      statusCounts.PAST_DUE += 1;
    } else if (gym.status === 'TRIAL' || sub?.status === 'TRIAL') {
      statusCounts.TRIAL += 1;
    } else {
      statusCounts.ACTIVE += 1;
    }
  }

  const total = uniqueGyms.length;
  const byPlan: PlatformDistributionSlice[] = [
    {
      key: 'STARTER',
      label: 'Starter',
      count: planCounts.STARTER,
      percentage: roundPct(planCounts.STARTER, total),
      tone: 'slate',
    },
    {
      key: 'GROWTH',
      label: 'Growth',
      count: planCounts.GROWTH,
      percentage: roundPct(planCounts.GROWTH, total),
      tone: 'sky',
    },
    {
      key: 'PRO',
      label: 'Pro',
      count: planCounts.PRO,
      percentage: roundPct(planCounts.PRO, total),
      tone: 'emerald',
    },
    {
      key: 'ENTERPRISE',
      label: 'Enterprise',
      count: planCounts.ENTERPRISE,
      percentage: roundPct(planCounts.ENTERPRISE, total),
      tone: 'violet',
    },
  ];
  if (planCounts.OTHER > 0) {
    byPlan.push({
      key: 'OTHER',
      label: 'Other / Custom',
      count: planCounts.OTHER,
      percentage: roundPct(planCounts.OTHER, total),
      tone: 'amber',
    });
  }

  const byStatus: PlatformDistributionSlice[] = [
    {
      key: 'ACTIVE',
      label: 'Active',
      count: statusCounts.ACTIVE,
      percentage: roundPct(statusCounts.ACTIVE, total),
      tone: 'emerald',
    },
    {
      key: 'TRIAL',
      label: 'Trial',
      count: statusCounts.TRIAL,
      percentage: roundPct(statusCounts.TRIAL, total),
      tone: 'sky',
    },
    {
      key: 'PAST_DUE',
      label: 'Past Due',
      count: statusCounts.PAST_DUE,
      percentage: roundPct(statusCounts.PAST_DUE, total),
      tone: 'amber',
    },
    {
      key: 'SUSPENDED',
      label: 'Suspended',
      count: statusCounts.SUSPENDED,
      percentage: roundPct(statusCounts.SUSPENDED, total),
      tone: 'rose',
    },
    {
      key: 'CANCELLED',
      label: 'Cancelled',
      count: statusCounts.CANCELLED,
      percentage: roundPct(statusCounts.CANCELLED, total),
      tone: 'slate',
    },
  ];

  return {
    totalGyms: total,
    byPlan,
    byStatus,
  };
}

export function buildPlatformRevenueTrendSeries(params: {
  payments: SaasPaymentRecord[];
  invoices: SaasInvoiceRecord[];
  subscriptions: SaasSubscription[];
  startDate: string;
  endDate: string;
  granularity: AnalyticsGranularity;
  currency?: string;
  timezone?: string;
}): PlatformRevenueTrendSeries {
  const tz = params.timezone || DEFAULT_GYM_TIMEZONE;
  const buckets = buildTimeBuckets(
    params.startDate,
    params.endDate,
    params.granularity
  );
  const uniquePayments = dedupePaymentsById(params.payments);
  const invoiceById = new Map<string, SaasInvoiceRecord>();
  for (const inv of params.invoices) {
    invoiceById.set(inv.id, inv);
  }
  const subByGymId = new Map<string, SaasSubscription>();
  for (const sub of params.subscriptions) {
    subByGymId.set(sub.gymId, sub);
  }

  let grossVerifiedMinor = 0;
  let refundsMinor = 0;
  let monthlyPlanMinor = 0;
  let annualPlanMinor = 0;
  let otherIntervalMinor = 0;
  let oneTimeMinor = 0;
  let verifiedPaymentCount = 0;

  const points: PlatformRevenueTrendPoint[] = buckets.map((bucket) => {
    let bucketGross = 0;
    let bucketRefunds = 0;
    let bucketMonthly = 0;
    let bucketAnnual = 0;
    let bucketOther = 0;
    let bucketOneTime = 0;
    let bucketCount = 0;

    for (const payment of uniquePayments) {
      if (!isVerifiedCollectionPayment(payment)) continue;

      const payDate = extractPaymentDateIso(payment, tz);
      if (payDate >= bucket.startDate && payDate <= bucket.endDate) {
        const amt = Math.max(0, Math.round(payment.amountMinor));
        bucketGross += amt;
        bucketCount += 1;

        if (payment.category === 'ONE_TIME') {
          bucketOneTime += amt;
          bucketOther += amt;
        } else {
          const interval = resolvePaymentBillingInterval(
            payment,
            invoiceById,
            subByGymId
          );
          if (interval === 'MONTHLY') {
            bucketMonthly += amt;
          } else if (interval === 'YEARLY') {
            bucketAnnual += amt;
          } else {
            bucketOther += amt;
          }
        }
      }

      const refundAmt = resolvePaymentRefundMinor(payment);
      if (refundAmt > 0) {
        const refDate = extractRefundDateIso(payment, tz);
        if (refDate >= bucket.startDate && refDate <= bucket.endDate) {
          bucketRefunds += refundAmt;
        }
      }
    }

    grossVerifiedMinor += bucketGross;
    refundsMinor += bucketRefunds;
    monthlyPlanMinor += bucketMonthly;
    annualPlanMinor += bucketAnnual;
    otherIntervalMinor += bucketOther;
    oneTimeMinor += bucketOneTime;
    verifiedPaymentCount += bucketCount;

    return {
      key: bucket.key,
      label: bucket.label,
      startDate: bucket.startDate,
      endDate: bucket.endDate,
      grossMinor: bucketGross,
      refundsMinor: bucketRefunds,
      netMinor: bucketGross - bucketRefunds,
      monthlyMinor: bucketMonthly,
      annualMinor: bucketAnnual,
      otherIntervalMinor: bucketOther,
      oneTimeMinor: bucketOneTime,
      paymentCount: bucketCount,
    };
  });

  return {
    granularity: params.granularity,
    startDate: params.startDate,
    endDate: params.endDate,
    currency: params.currency || 'INR',
    grossVerifiedMinor,
    refundsMinor,
    netVerifiedMinor: grossVerifiedMinor - refundsMinor,
    monthlyPlanMinor,
    annualPlanMinor,
    otherIntervalMinor,
    oneTimeMinor,
    verifiedPaymentCount,
    points,
  };
}

export function buildPlatformPaymentOverview(params: {
  payments: SaasPaymentRecord[];
  invoices?: SaasInvoiceRecord[];
  startDate: string;
  endDate: string;
  timezone?: string;
}): PlatformPaymentOverview {
  const tz = params.timezone || DEFAULT_GYM_TIMEZONE;
  const uniquePayments = dedupePaymentsById(params.payments);

  // Any invoice already settled (PAID) or voided (VOID) — or already settled by a verified payment —
  // cannot have live pending payments; older pending records on those invoices are superseded.
  const settledOrVoidInvoiceIds = new Set<string>();
  for (const inv of params.invoices ?? []) {
    if (inv.status === 'PAID' || inv.status === 'VOID') {
      settledOrVoidInvoiceIds.add(inv.id);
    }
  }
  for (const p of uniquePayments) {
    if (p.invoiceId && isVerifiedCollectionPayment(p)) {
      const inv = (params.invoices ?? []).find((i) => i.id === p.invoiceId);
      if (!inv || inv.status === 'PAID' || inv.status === 'VOID') {
        settledOrVoidInvoiceIds.add(p.invoiceId);
      }
    }
  }

  const successful = { count: 0, amountMinor: 0 };
  const pendingVerification = { count: 0, amountMinor: 0 };
  const failed = { count: 0, amountMinor: 0 };
  const refunded = { count: 0, amountMinor: 0 };

  let totalPayments = 0;

  for (const payment of uniquePayments) {
    const payDate = extractPaymentDateIso(payment, tz);
    const inRange = payDate >= params.startDate && payDate <= params.endDate;
    const refundAmt = resolvePaymentRefundMinor(payment);
    const refDate = refundAmt > 0 ? extractRefundDateIso(payment, tz) : '';
    const refundInRange =
      refundAmt > 0 && refDate >= params.startDate && refDate <= params.endDate;

    if (inRange) {
      totalPayments += 1;
      const amt = Math.max(0, Math.round(payment.amountMinor));
      const isSupersededPending =
        isPendingVerificationPayment(payment) &&
        Boolean(payment.invoiceId && settledOrVoidInvoiceIds.has(payment.invoiceId));

      if (isFailedOrCancelledPayment(payment) || isSupersededPending) {
        failed.count += 1;
        failed.amountMinor += amt;
      } else if (isPendingVerificationPayment(payment)) {
        pendingVerification.count += 1;
        pendingVerification.amountMinor += amt;
      } else if (
        payment.status === 'SUCCESS' ||
        payment.status === 'PARTIALLY_REFUNDED' ||
        payment.status === 'REFUNDED'
      ) {
        successful.count += 1;
        successful.amountMinor += amt;
      }
    }

    if (refundInRange) {
      refunded.count += 1;
      refunded.amountMinor += refundAmt;
    }
  }

  return {
    startDate: params.startDate,
    endDate: params.endDate,
    totalPayments,
    successful,
    pendingVerification,
    failed,
    refunded,
  };
}

export function buildPlatformOutstandingRevenue(params: {
  gyms: GymRecord[];
  subscriptions: SaasSubscription[];
  invoices: SaasInvoiceRecord[];
  payments: SaasPaymentRecord[];
  todayIso: string;
}): PlatformOutstandingRevenue {
  const reconciled = reconcileSaasInvoices({
    saasInvoices: params.invoices,
    saasPayments: params.payments,
    gyms: params.gyms,
    subscriptions: params.subscriptions,
    todayIso: params.todayIso,
  });

  // Only open invoices with positive remaining balance (exclude VOID / PAID)
  const openInvoices = reconciled.filter(
    (inv) => inv.status !== 'VOID' && inv.balanceDueMinor > 0
  );

  let totalOutstandingMinor = 0;
  let overdueCount = 0;
  let overdueMinor = 0;
  let notYetDueCount = 0;
  let notYetDueMinor = 0;

  const buckets: Record<
    PlatformOutstandingAgeBucket['key'],
    { count: number; amountMinor: number }
  > = {
    NOT_YET_DUE: { count: 0, amountMinor: 0 },
    OVERDUE_1_15: { count: 0, amountMinor: 0 },
    OVERDUE_16_30: { count: 0, amountMinor: 0 },
    OVERDUE_30_PLUS: { count: 0, amountMinor: 0 },
  };

  for (const inv of openInvoices) {
    const balance = Math.max(0, Math.round(inv.balanceDueMinor));
    totalOutstandingMinor += balance;
    if (inv.isOverdue) {
      overdueCount += 1;
      overdueMinor += balance;
      const daysLate = Math.max(1, diffCalendarDays(inv.dueDateIso, params.todayIso));
      if (daysLate <= 15) {
        buckets.OVERDUE_1_15.count += 1;
        buckets.OVERDUE_1_15.amountMinor += balance;
      } else if (daysLate <= 30) {
        buckets.OVERDUE_16_30.count += 1;
        buckets.OVERDUE_16_30.amountMinor += balance;
      } else {
        buckets.OVERDUE_30_PLUS.count += 1;
        buckets.OVERDUE_30_PLUS.amountMinor += balance;
      }
    } else {
      notYetDueCount += 1;
      notYetDueMinor += balance;
      buckets.NOT_YET_DUE.count += 1;
      buckets.NOT_YET_DUE.amountMinor += balance;
    }
  }

  return {
    asOfDateIso: params.todayIso,
    totalOutstandingMinor,
    totalOpenInvoices: openInvoices.length,
    overdue: {
      count: overdueCount,
      amountMinor: overdueMinor,
      percentage: roundPct(overdueMinor, totalOutstandingMinor),
    },
    notYetDue: {
      count: notYetDueCount,
      amountMinor: notYetDueMinor,
      percentage: roundPct(notYetDueMinor, totalOutstandingMinor),
    },
    byAgeBucket: [
      {
        key: 'NOT_YET_DUE',
        label: 'Not Yet Due',
        count: buckets.NOT_YET_DUE.count,
        amountMinor: buckets.NOT_YET_DUE.amountMinor,
        isOverdue: false,
      },
      {
        key: 'OVERDUE_1_15',
        label: '1–15d Overdue',
        count: buckets.OVERDUE_1_15.count,
        amountMinor: buckets.OVERDUE_1_15.amountMinor,
        isOverdue: true,
      },
      {
        key: 'OVERDUE_16_30',
        label: '16–30d Overdue',
        count: buckets.OVERDUE_16_30.count,
        amountMinor: buckets.OVERDUE_16_30.amountMinor,
        isOverdue: true,
      },
      {
        key: 'OVERDUE_30_PLUS',
        label: '30d+ Overdue',
        count: buckets.OVERDUE_30_PLUS.count,
        amountMinor: buckets.OVERDUE_30_PLUS.amountMinor,
        isOverdue: true,
      },
    ],
  };
}

export function buildPlatformTenantsByState(params: {
  gyms: GymRecord[];
  subscriptions: SaasSubscription[];
  startDate: string;
  endDate: string;
  timezone?: string;
}): PlatformTenantsByState {
  const tz = params.timezone || DEFAULT_GYM_TIMEZONE;
  const uniqueGyms = Array.from(
    new Map(params.gyms.map((g) => [g.id, g])).values()
  );
  const subByGymId = new Map<string, SaasSubscription>();
  for (const sub of params.subscriptions) {
    subByGymId.set(sub.gymId, sub);
  }

  const gymsInRange = uniqueGyms.filter((gym) => {
    const regDateIso = extractGymRegistrationDateIso(gym, tz);
    return regDateIso >= params.startDate && regDateIso <= params.endDate;
  });

  const stateBuckets = new Map<
    string,
    {
      key: string;
      state: string;
      isUnknown: boolean;
      count: number;
      byStatus: PlatformStateTenantStatusBreakdown;
    }
  >();

  for (const gym of gymsInRange) {
    const rawState = String(gym.settings?.state ?? '')
      .trim()
      .replace(/\s+/g, ' ');
    const isUnknown = !rawState || rawState.toLowerCase() === 'unknown';
    const key = isUnknown ? 'UNKNOWN' : rawState.toLowerCase();
    const displayLabel = isUnknown ? 'Unknown' : rawState;

    let bucket = stateBuckets.get(key);
    if (!bucket) {
      bucket = {
        key,
        state: displayLabel,
        isUnknown,
        count: 0,
        byStatus: {
          active: 0,
          trial: 0,
          suspended: 0,
          cancelled: 0,
        },
      };
      stateBuckets.set(key, bucket);
    }

    bucket.count += 1;
    const sub = subByGymId.get(gym.id);
    if (gym.status === 'CANCELLED' || sub?.status === 'CANCELLED') {
      bucket.byStatus.cancelled += 1;
    } else if (gym.status === 'SUSPENDED') {
      bucket.byStatus.suspended += 1;
    } else if (gym.status === 'TRIAL' || sub?.status === 'TRIAL') {
      bucket.byStatus.trial += 1;
    } else {
      bucket.byStatus.active += 1;
    }
  }

  const totalGymsInRange = gymsInRange.length;
  const items: PlatformStateTenantItem[] = Array.from(stateBuckets.values())
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (a.isUnknown !== b.isUnknown) return a.isUnknown ? 1 : -1;
      return a.state.localeCompare(b.state);
    })
    .map((bucket) => ({
      ...bucket,
      percentage: roundPct(bucket.count, totalGymsInRange),
    }));

  const unknownBucket = stateBuckets.get('UNKNOWN');
  const namedStateCount = items.filter((i) => !i.isUnknown).length;

  return {
    startDate: params.startDate,
    endDate: params.endDate,
    totalRegisteredGyms: uniqueGyms.length,
    totalGymsInRange,
    stateCount: namedStateCount,
    unknownCount: unknownBucket?.count ?? 0,
    items,
  };
}

const SUPPORTED_SAAS_PAYMENT_MODES: Array<{
  method: SaasPaymentMethod;
  tone: PlatformPaymentModeItem['tone'];
  order: number;
}> = [
  { method: 'UPI', tone: 'emerald', order: 0 },
  { method: 'BANK_TRANSFER', tone: 'sky', order: 1 },
  { method: 'CASH', tone: 'amber', order: 2 },
  { method: 'CARD', tone: 'violet', order: 3 },
  { method: 'OTHER', tone: 'slate', order: 4 },
];

function normalizeSaasPaymentMode(
  rawMethod: SaasPaymentMethod | string | undefined | null
): SaasPaymentMethod {
  switch (String(rawMethod ?? '').toUpperCase().trim()) {
    case 'UPI':
      return 'UPI';
    case 'BANK_TRANSFER':
      return 'BANK_TRANSFER';
    case 'CASH':
      return 'CASH';
    case 'CARD':
      return 'CARD';
    default:
      return 'OTHER';
  }
}

export function buildPlatformPaymentsByMode(params: {
  payments: SaasPaymentRecord[];
  startDate: string;
  endDate: string;
  currency?: string;
  timezone?: string;
}): PlatformPaymentsByMode {
  const tz = params.timezone || DEFAULT_GYM_TIMEZONE;
  const uniquePayments = dedupePaymentsById(params.payments);

  const buckets = new Map<
    SaasPaymentMethod,
    {
      method: SaasPaymentMethod;
      label: string;
      tone: PlatformPaymentModeItem['tone'];
      order: number;
      grossVerifiedMinor: number;
      refundsMinor: number;
      transactionCount: number;
      refundCount: number;
    }
  >();

  for (const cfg of SUPPORTED_SAAS_PAYMENT_MODES) {
    buckets.set(cfg.method, {
      method: cfg.method,
      label: formatSaasPaymentMethodLabel(cfg.method),
      tone: cfg.tone,
      order: cfg.order,
      grossVerifiedMinor: 0,
      refundsMinor: 0,
      transactionCount: 0,
      refundCount: 0,
    });
  }

  let grossVerifiedMinor = 0;
  let refundsMinor = 0;
  let verifiedTransactionCount = 0;
  let refundedTransactionCount = 0;

  for (const payment of uniquePayments) {
    if (!isVerifiedCollectionPayment(payment)) continue;

    const method = normalizeSaasPaymentMode(payment.paymentMethod);
    const bucket = buckets.get(method)!;

    const payDate = extractPaymentDateIso(payment, tz);
    if (payDate >= params.startDate && payDate <= params.endDate) {
      const amt = Math.max(0, Math.round(payment.amountMinor));
      bucket.grossVerifiedMinor += amt;
      bucket.transactionCount += 1;
      grossVerifiedMinor += amt;
      verifiedTransactionCount += 1;
    }

    const refundAmt = resolvePaymentRefundMinor(payment);
    if (refundAmt > 0) {
      const refDate = extractRefundDateIso(payment, tz);
      if (refDate >= params.startDate && refDate <= params.endDate) {
        bucket.refundsMinor += refundAmt;
        bucket.refundCount += 1;
        refundsMinor += refundAmt;
        refundedTransactionCount += 1;
      }
    }
  }

  const rawItems = Array.from(buckets.values()).map((bucket) => ({
    ...bucket,
    netVerifiedMinor: bucket.grossVerifiedMinor - bucket.refundsMinor,
  }));

  const positiveNetTotal = rawItems.reduce(
    (sum, item) => sum + Math.max(0, item.netVerifiedMinor),
    0
  );

  const items: PlatformPaymentModeItem[] = rawItems
    .sort((a, b) => {
      if (b.netVerifiedMinor !== a.netVerifiedMinor) {
        return b.netVerifiedMinor - a.netVerifiedMinor;
      }
      if (b.grossVerifiedMinor !== a.grossVerifiedMinor) {
        return b.grossVerifiedMinor - a.grossVerifiedMinor;
      }
      if (b.transactionCount !== a.transactionCount) {
        return b.transactionCount - a.transactionCount;
      }
      return a.order - b.order;
    })
    .map(({ order: _order, ...item }) => ({
      ...item,
      percentage:
        positiveNetTotal > 0 && item.netVerifiedMinor > 0
          ? roundPct(item.netVerifiedMinor, positiveNetTotal)
          : 0,
    }));

  return {
    startDate: params.startDate,
    endDate: params.endDate,
    currency: params.currency || 'INR',
    grossVerifiedMinor,
    refundsMinor,
    netVerifiedMinor: grossVerifiedMinor - refundsMinor,
    verifiedTransactionCount,
    refundedTransactionCount,
    items,
  };
}

export function buildPlatformAnalytics(params: {
  gyms: GymRecord[];
  subscriptions: SaasSubscription[];
  plans: SaaSPlanDefinition[];
  invoices: SaasInvoiceRecord[];
  payments: SaasPaymentRecord[];
  todayIso: string;
  range?: DashboardDateRangePreset;
  customStartDate?: string;
  customEndDate?: string;
  tenantGranularity?: AnalyticsGranularity;
  revenueGranularity?: AnalyticsGranularity;
  currency?: string;
  timezone?: string;
}): PlatformAnalyticsPayload {
  const tz = params.timezone || DEFAULT_GYM_TIMEZONE;
  const resolved = resolveDashboardDateRange({
    todayIso: params.todayIso,
    preset: params.range ?? '6m',
    startDate: params.customStartDate,
    endDate: params.customEndDate,
  });
  const fallbackResolved = resolveDashboardDateRange({
    todayIso: params.todayIso,
    preset: '6m',
  });
  const activeRange = resolved.ok
    ? resolved.range
    : fallbackResolved.ok
      ? fallbackResolved.range
      : {
          preset: '6m' as const,
          startDate: params.todayIso,
          endDate: params.todayIso,
          defaultGranularity: 'monthly' as const,
        };

  const tenantGranularity =
    params.tenantGranularity ?? activeRange.defaultGranularity;
  const revenueGranularity =
    params.revenueGranularity ?? activeRange.defaultGranularity;

  return {
    timezone: tz,
    todayIso: params.todayIso,
    currency: params.currency || 'INR',
    filters: {
      range: activeRange.preset,
      startDate: activeRange.startDate,
      endDate: activeRange.endDate,
      tenantGranularity,
      revenueGranularity,
    },
    tenantGrowth: buildPlatformTenantGrowthSeries({
      gyms: params.gyms,
      startDate: activeRange.startDate,
      endDate: activeRange.endDate,
      granularity: tenantGranularity,
      timezone: tz,
    }),
    subscriptionDistribution: buildPlatformSubscriptionDistribution({
      gyms: params.gyms,
      subscriptions: params.subscriptions,
      plans: params.plans,
    }),
    revenueTrend: buildPlatformRevenueTrendSeries({
      payments: params.payments,
      invoices: params.invoices,
      subscriptions: params.subscriptions,
      startDate: activeRange.startDate,
      endDate: activeRange.endDate,
      granularity: revenueGranularity,
      currency: params.currency || 'INR',
      timezone: tz,
    }),
    paymentOverview: buildPlatformPaymentOverview({
      payments: params.payments,
      invoices: params.invoices,
      startDate: activeRange.startDate,
      endDate: activeRange.endDate,
      timezone: tz,
    }),
    outstandingRevenue: buildPlatformOutstandingRevenue({
      gyms: params.gyms,
      subscriptions: params.subscriptions,
      invoices: params.invoices,
      payments: params.payments,
      todayIso: params.todayIso,
    }),
    tenantsByState: buildPlatformTenantsByState({
      gyms: params.gyms,
      subscriptions: params.subscriptions,
      startDate: activeRange.startDate,
      endDate: activeRange.endDate,
      timezone: tz,
    }),
    paymentsByMode: buildPlatformPaymentsByMode({
      payments: params.payments,
      startDate: activeRange.startDate,
      endDate: activeRange.endDate,
      currency: params.currency || 'INR',
      timezone: tz,
    }),
  };
}
