import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type {
  BillingInterval,
  GymRecord,
  SaasInvoiceRecord,
  SaasPaymentRecord,
  SaasSubscription,
} from '../../types/saas';
import {
  addCalendarDays,
  formatDisplayDate,
} from '../../services/calculations/dateCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import {
  calculatePlatformSaasRevenueForPeriod,
  formatSaasPaymentStatusLabel,
} from '../../services/calculations/revenueCalculations';

export interface EnrichedSaasInvoice extends SaasInvoiceRecord {
  gymName: string;
  planName: string;
  billingInterval: BillingInterval | null;
  subscriptionStatus: SaasSubscription['status'] | null;
  balanceDueMinor: number;
  paidDateIso: string | null;
}

export interface EnrichedSaasPayment extends SaasPaymentRecord {
  gymName: string;
  planName: string;
  description?: string;
  billingInterval: BillingInterval | null;
}

export type RevenuePaymentFilter =
  | 'ALL'
  | 'RECURRING'
  | 'ONE_TIME'
  | 'PAID'
  | 'PENDING'
  | 'FAILED'
  | 'REFUNDED';

type DateRangePreset = 'ALL' | '30D' | '90D' | 'YEAR' | 'CUSTOM';

interface PlatformRevenueSectionProps {
  platformTodayIso: string;
  gyms: GymRecord[];
  subscriptions: SaasSubscription[];
  saasPayments: EnrichedSaasPayment[];
  saasInvoices: EnrichedSaasInvoice[];
  searchQuery: string;
  onSearchChange: (value: string) => void;
  activeFilter: RevenuePaymentFilter;
  onFilterChange: (value: RevenuePaymentFilter) => void;
}

function formatReadableDate(iso: string): string {
  return formatDisplayDate(iso);
}

function formatPaymentDescription(payment: EnrichedSaasPayment): string {
  if (payment.description) return payment.description;
  return payment.category === 'ONE_TIME'
    ? 'Kiosk hardware & gym onboarding setup'
    : `${payment.planName} subscription payment`;
}

function renderStatusCell(status: SaasPaymentRecord['status']) {
  const label = formatSaasPaymentStatusLabel(status);
  if (status === 'SUCCESS') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'PARTIALLY_REFUNDED' || status === 'REFUNDED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400 whitespace-nowrap">
        <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'FAILED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400 whitespace-nowrap">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#A9B2BA] whitespace-nowrap">
      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

const FILTER_OPTIONS: Array<{ id: RevenuePaymentFilter; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'RECURRING', label: 'Recurring' },
  { id: 'ONE_TIME', label: 'One-Time' },
  { id: 'PAID', label: 'Paid' },
  { id: 'PENDING', label: 'Pending' },
  { id: 'FAILED', label: 'Failed' },
  { id: 'REFUNDED', label: 'Refunded' },
];

export function PlatformRevenueSection({
  platformTodayIso,
  gyms,
  subscriptions,
  saasPayments,
  saasInvoices,
  searchQuery,
  onSearchChange,
  activeFilter,
  onFilterChange,
}: PlatformRevenueSectionProps) {
  const [datePreset, setDatePreset] = useState<DateRangePreset>('ALL');
  const [customStartIso, setCustomStartIso] = useState<string>(
    addCalendarDays(platformTodayIso, -90)
  );
  const [customEndIso, setCustomEndIso] = useState<string>(platformTodayIso);
  const [expandedPaymentId, setExpandedPaymentId] = useState<string | null>(null);

  const { periodStartIso, periodEndIso, periodLabel } = useMemo(() => {
    switch (datePreset) {
      case '30D':
        return {
          periodStartIso: addCalendarDays(platformTodayIso, -30),
          periodEndIso: platformTodayIso,
          periodLabel: 'Last 30 days',
        };
      case '90D':
        return {
          periodStartIso: addCalendarDays(platformTodayIso, -90),
          periodEndIso: platformTodayIso,
          periodLabel: 'Last 90 days',
        };
      case 'YEAR':
        return {
          periodStartIso: `${platformTodayIso.slice(0, 4)}-01-01`,
          periodEndIso: platformTodayIso,
          periodLabel: `Year to date (${platformTodayIso.slice(0, 4)})`,
        };
      case 'CUSTOM':
        return {
          periodStartIso: customStartIso || undefined,
          periodEndIso: customEndIso || undefined,
          periodLabel:
            customStartIso && customEndIso
              ? `${formatReadableDate(customStartIso)} – ${formatReadableDate(customEndIso)}`
              : 'Custom range',
        };
      case 'ALL':
      default:
        return {
          periodStartIso: undefined,
          periodEndIso: undefined,
          periodLabel: 'All time',
        };
    }
  }, [datePreset, platformTodayIso, customStartIso, customEndIso]);

  // Deduplicated, period-consistent SaaS revenue calculations
  const summary = useMemo(
    () =>
      calculatePlatformSaasRevenueForPeriod({
        saasPayments,
        saasInvoices,
        subscriptions,
        gyms,
        periodStartIso,
        periodEndIso,
      }),
    [saasPayments, saasInvoices, subscriptions, gyms, periodStartIso, periodEndIso]
  );

  // Deduplicated payment history filtered by Date Range + Type/Status filter + Search
  const filteredPayments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const seen = new Set<string>();
    return saasPayments.filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);

      if (periodStartIso && p.paymentDateIso < periodStartIso) return false;
      if (periodEndIso && p.paymentDateIso > periodEndIso) return false;

      if (activeFilter === 'RECURRING' && p.category !== 'RECURRING') return false;
      if (activeFilter === 'ONE_TIME' && p.category !== 'ONE_TIME') return false;
      if (activeFilter === 'PAID' && p.status !== 'SUCCESS') return false;
      if (activeFilter === 'PENDING' && p.status !== 'PENDING') return false;
      if (activeFilter === 'FAILED' && p.status !== 'FAILED') return false;
      if (
        activeFilter === 'REFUNDED' &&
        p.status !== 'REFUNDED' &&
        p.status !== 'PARTIALLY_REFUNDED' &&
        p.refundAmountMinor <= 0
      ) {
        return false;
      }

      if (!q) return true;
      const desc = formatPaymentDescription(p).toLowerCase();
      return (
        p.gymName.toLowerCase().includes(q) ||
        p.gymId.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        desc.includes(q)
      );
    });
  }, [saasPayments, periodStartIso, periodEndIso, activeFilter, searchQuery]);

  // Outstanding unpaid invoices (strictly separated from collected cash)
  const unpaidInvoices = useMemo(() => {
    const seen = new Set<string>();
    return saasInvoices.filter((inv) => {
      if (seen.has(inv.id)) return false;
      seen.add(inv.id);
      return inv.status !== 'PAID' && inv.status !== 'VOID' && inv.balanceDueMinor > 0;
    });
  }, [saasInvoices]);

  const hasActiveFilters =
    datePreset !== 'ALL' || activeFilter !== 'ALL' || searchQuery.trim().length > 0;

  const resetAllFilters = () => {
    setDatePreset('ALL');
    onFilterChange('ALL');
    onSearchChange('');
  };

  return (
    <div className="space-y-6">
      {/* Period Selector & SaaS Accounting Scope */}
      <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-[#A9B2BA]">
            <ShieldCheck
              className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>
              <strong className="text-[#F5F7F6] font-semibold">
                GymFlow SaaS Income Only:
              </strong>{' '}
              Tracks tenant subscription payments to GymFlow. Gym member fees and unpaid invoices are excluded from collected revenue.
            </span>
          </div>

          {/* Date Range Segmented Controls */}
          <div
            role="group"
            aria-label="Revenue date range"
            className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#0B0D0F] border border-[#1E2226] shrink-0"
          >
            {(
              [
                { id: 'ALL', label: 'All Time' },
                { id: '30D', label: '30D' },
                { id: '90D', label: '90D' },
                { id: 'YEAR', label: 'YTD' },
                { id: 'CUSTOM', label: 'Custom' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`revenue-range-${opt.id.toLowerCase()}`}
                onClick={() => setDatePreset(opt.id)}
                className={`min-h-[36px] px-2 sm:px-2.5 rounded-lg text-[11px] sm:text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  datePreset === opt.id
                    ? 'bg-[#1D2329] text-[#F5F7F6]'
                    : 'text-[#848D95] hover:text-[#D6DCE2]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {datePreset === 'CUSTOM' && (
          <div className="pt-3 border-t border-[#1D2227] grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="text-xs text-[#8C949C] inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                <span>From date</span>
              </span>
              <input
                type="date"
                data-testid="revenue-date-from"
                value={customStartIso}
                onChange={(e) => setCustomStartIso(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs font-mono text-[#F5F7F6] focus:outline-none focus:border-emerald-500"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-xs text-[#8C949C] inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                <span>To date</span>
              </span>
              <input
                type="date"
                data-testid="revenue-date-to"
                value={customEndIso}
                onChange={(e) => setCustomEndIso(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs font-mono text-[#F5F7F6] focus:outline-none focus:border-emerald-500"
              />
            </label>
          </div>
        )}
      </section>

      {/* Revenue Overview — Clear Separation: Collected Cash vs Projected Recurring */}
      <section aria-label="Revenue overview" className="space-y-4">
        {/* Group 1: Collected Cash & Balances */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <h2 className="text-xs font-semibold text-[#8C949C]">
              Collected Cash &amp; Balances
            </h2>
            <span className="text-xs font-mono text-[#6D7680]">{periodLabel}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <article className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-1.5">
              <p className="text-xs font-medium text-[#8C949C]">Total Collected</p>
              <p
                data-testid="rev-total-collected"
                className="text-2xl font-bold font-mono tabular-nums text-[#F5F7F6]"
              >
                {formatCurrencyMinor(summary.totalCollectedMinor, 'INR')}
              </p>
              <p className="text-xs text-[#737D87] tabular-nums">
                {summary.successfulPaymentCount} successful{' '}
                {summary.successfulPaymentCount === 1 ? 'payment' : 'payments'}
              </p>
            </article>

            <article className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-1.5">
              <p className="text-xs font-medium text-[#8C949C]">Refunds</p>
              <p
                data-testid="rev-refunds"
                className="text-2xl font-bold font-mono tabular-nums text-amber-400"
              >
                {formatCurrencyMinor(summary.refundsMinor, 'INR')}
              </p>
              <p className="text-xs text-[#737D87] tabular-nums">
                {summary.refundRatePercent}% of collected payments
              </p>
            </article>

            <article className="rounded-2xl bg-[#111315] border border-emerald-500/30 p-4 sm:p-5 space-y-1.5">
              <p className="text-xs font-medium text-[#8C949C]">Net Collected</p>
              <p
                data-testid="rev-net-collected"
                className="text-2xl font-bold font-mono tabular-nums text-emerald-400"
              >
                {formatCurrencyMinor(summary.netCollectedMinor, 'INR')}
              </p>
              <p className="text-xs text-[#737D87]">
                Total Collected minus actual refunds
              </p>
            </article>

            <article className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-1.5">
              <p className="text-xs font-medium text-[#8C949C]">Outstanding Payments</p>
              <p
                data-testid="rev-outstanding"
                className={`text-2xl font-bold font-mono tabular-nums ${
                  summary.outstandingPaymentsMinor > 0
                    ? 'text-rose-400'
                    : 'text-[#F5F7F6]'
                }`}
              >
                {formatCurrencyMinor(summary.outstandingPaymentsMinor, 'INR')}
              </p>
              <p className="text-xs text-[#737D87] tabular-nums">
                {summary.unpaidInvoicesCount} unpaid{' '}
                {summary.unpaidInvoicesCount === 1 ? 'invoice' : 'invoices'} · not in cash
              </p>
            </article>
          </div>
        </div>

        {/* Group 2: Projected Recurring Run Rate */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <h2 className="text-xs font-semibold text-[#8C949C]">
              Projected Recurring Revenue
            </h2>
            <span className="text-xs text-[#6D7680]">
              Active recurring subscriptions only
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <article className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-1.5">
              <p className="text-xs font-medium text-[#8C949C]">
                Monthly Recurring Revenue (MRR)
              </p>
              <p
                data-testid="rev-mrr"
                className="text-2xl font-bold font-mono tabular-nums text-emerald-400"
              >
                {formatCurrencyMinor(summary.mrrMinor, 'INR')}
              </p>
              <p className="text-xs text-[#737D87] tabular-nums">
                Normalized monthly value across {summary.activePayingSubscriptionsCount}{' '}
                active paying {summary.activePayingSubscriptionsCount === 1 ? 'gym' : 'gyms'}
              </p>
            </article>

            <article className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-1.5">
              <p className="text-xs font-medium text-[#8C949C]">
                Annual Recurring Revenue (ARR)
              </p>
              <p
                data-testid="rev-arr"
                className="text-2xl font-bold font-mono tabular-nums text-[#F5F7F6]"
              >
                {formatCurrencyMinor(summary.arrMinor, 'INR')}
              </p>
              <p className="text-xs text-[#737D87]">
                Calculated as MRR × 12 · excludes one-time fees
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* Revenue Breakdown */}
      <section
        aria-labelledby="revenue-breakdown-heading"
        data-testid="revenue-breakdown-section"
        className="rounded-3xl bg-[#111315] border border-[#22272B] p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <h2
            id="revenue-breakdown-heading"
            className="text-base font-semibold text-[#F5F7F6]"
          >
            Revenue Breakdown
          </h2>
          <span className="text-xs text-[#7E8790]">
            Reconciled for {periodLabel.toLowerCase()}
          </span>
        </div>

        <div className="divide-y divide-[#1D2227]">
          {/* Recurring Subscription Revenue */}
          <div className="py-3.5 space-y-2">
            <div className="flex items-baseline justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#E5EAE8]">
                  Recurring Subscription Revenue
                </p>
                <p className="text-xs text-[#737D87]">
                  Collected from recurring SaaS plan renewals &amp; subscriptions
                </p>
              </div>
              <div className="text-right font-mono tabular-nums shrink-0">
                <p
                  data-testid="breakdown-recurring"
                  className="text-sm font-semibold text-[#F5F7F6]"
                >
                  {formatCurrencyMinor(summary.recurringCollectedMinor, 'INR')}
                </p>
                <p className="text-xs text-emerald-400">
                  {summary.recurringSharePercent}% of collected
                </p>
              </div>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#1B2025] overflow-hidden">
              <div
                className="h-full bg-emerald-500 rounded-full"
                style={{ width: `${Math.min(100, summary.recurringSharePercent)}%` }}
              />
            </div>
          </div>

          {/* One-Time Payments */}
          <div className="py-3.5 space-y-2">
            <div className="flex items-baseline justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#E5EAE8]">One-Time Payments</p>
                <p className="text-xs text-[#737D87]">
                  Kiosk hardware, setup, and non-recurring onboarding fees
                </p>
              </div>
              <div className="text-right font-mono tabular-nums shrink-0">
                <p
                  data-testid="breakdown-onetime"
                  className="text-sm font-semibold text-[#F5F7F6]"
                >
                  {formatCurrencyMinor(summary.oneTimeCollectedMinor, 'INR')}
                </p>
                <p className="text-xs text-[#8C949C]">
                  {summary.oneTimeSharePercent}% of collected
                </p>
              </div>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#1B2025] overflow-hidden">
              <div
                className="h-full bg-[#64748B] rounded-full"
                style={{ width: `${Math.min(100, summary.oneTimeSharePercent)}%` }}
              />
            </div>
          </div>

          {/* Refunds */}
          <div className="py-3.5 flex items-baseline justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#E5EAE8]">Refunds</p>
              <p className="text-xs text-[#737D87]">
                Actual refunded amount deducted from collected revenue
              </p>
            </div>
            <div className="text-right font-mono tabular-nums shrink-0">
              <p
                data-testid="breakdown-refunds"
                className="text-sm font-semibold text-amber-400"
              >
                {summary.refundsMinor > 0 ? '−' : ''}
                {formatCurrencyMinor(summary.refundsMinor, 'INR')}
              </p>
              <p className="text-xs text-[#8C949C]">
                {summary.refundRatePercent}% refund rate
              </p>
            </div>
          </div>

          {/* Net Collected */}
          <div className="pt-4 flex items-baseline justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#F5F7F6]">Net Collected</p>
              <p className="text-xs text-[#737D87]">
                Actual retained cash after refunds
              </p>
            </div>
            <div className="text-right font-mono tabular-nums shrink-0">
              <p
                data-testid="breakdown-net"
                className="text-base font-bold text-emerald-400"
              >
                {formatCurrencyMinor(summary.netCollectedMinor, 'INR')}
              </p>
              <p className="text-xs text-emerald-400/90">
                {summary.netRetentionPercent}% retained
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Unpaid Invoices Summary (only shown if outstanding balances exist) */}
      {unpaidInvoices.length > 0 && (
        <section
          aria-labelledby="outstanding-invoices-heading"
          className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden"
        >
          <div className="px-5 sm:px-6 py-4 border-b border-[#1E2226] flex items-center justify-between gap-2">
            <div>
              <h2
                id="outstanding-invoices-heading"
                className="text-sm font-semibold text-[#F5F7F6]"
              >
                Unpaid Tenant Invoices
              </h2>
              <p className="text-xs text-[#7E8790] mt-0.5">
                Tracked under Outstanding Payments — never included in Total Collected
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-rose-400 font-semibold shrink-0">
              {formatCurrencyMinor(summary.outstandingPaymentsMinor, 'INR')}
            </span>
          </div>
          <div className="divide-y divide-[#1A1E22]">
            {unpaidInvoices.map((inv) => (
              <div
                key={inv.id}
                className="px-5 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#F5F7F6] truncate">
                    {inv.gymName}
                  </p>
                  <p className="text-xs text-[#7E8790]">
                    {inv.planName} · Due {formatReadableDate(inv.dueDateIso)}
                  </p>
                </div>
                <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
                    <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{inv.status === 'OVERDUE' ? 'Overdue' : 'Unpaid'}</span>
                  </span>
                  <span className="text-sm font-mono font-semibold tabular-nums text-[#F5F7F6]">
                    {formatCurrencyMinor(inv.balanceDueMinor, 'INR')}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Payment History + Functional Filters */}
      <section
        aria-labelledby="payment-history-heading"
        className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden"
      >
        <div className="p-4 sm:p-6 border-b border-[#1E2226] space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2
                id="payment-history-heading"
                className="text-base font-semibold text-[#F5F7F6]"
              >
                Payment History
              </h2>
              <p className="text-xs text-[#7E8790] mt-0.5">
                Tenant payments to GymFlow for {periodLabel.toLowerCase()}
              </p>
            </div>
            <span
              data-testid="payment-history-count"
              className="text-xs font-mono tabular-nums text-[#8C949C] shrink-0"
            >
              {filteredPayments.length}{' '}
              {filteredPayments.length === 1 ? 'payment' : 'payments'}
            </span>
          </div>

          {/* Search Input */}
          <div className="relative">
            <Search
              className="w-4 h-4 text-[#6D7680] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              data-testid="billing-search-input"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search by gym name, description, or reference..."
              className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500"
            />
          </div>

          {/* Functional Filter Controls (wraps cleanly on mobile — zero horizontal scroll) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Filter payments by type or status"
              className="flex flex-wrap items-center gap-1.5"
            >
              {FILTER_OPTIONS.map((opt) => {
                const isActive = activeFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`payment-filter-${opt.id.toLowerCase()}`}
                    onClick={() => onFilterChange(opt.id)}
                    className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer border ${
                      isActive
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                        : 'bg-[#0B0D0F] border-[#22272C] text-[#9AA3AC] hover:text-[#F5F7F6] hover:border-[#323A42]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                data-testid="revenue-reset-filters"
                onClick={resetAllFilters}
                className="min-h-[36px] px-2.5 text-xs font-semibold text-[#8C949C] hover:text-[#F5F7F6] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* Empty State */}
        {filteredPayments.length === 0 ? (
          <div
            data-testid="payment-history-empty"
            className="px-6 py-12 text-center space-y-2"
          >
            <p className="text-sm font-semibold text-[#F5F7F6]">
              No payments match your selected filters.
            </p>
            <p className="text-xs text-[#7E8790]">
              Try choosing a wider date range or clearing the active filter.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="mt-2 min-h-[40px] px-4 rounded-xl bg-[#181D22] hover:bg-[#222A31] border border-[#283038] text-xs font-semibold text-emerald-400 cursor-pointer"
              >
                Show All Payments
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table (md+) */}
            <div className="hidden md:block">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E2226] text-[11px] uppercase tracking-wider text-[#7E8790]">
                    <th className="py-3.5 px-6 font-medium">Gym / Tenant</th>
                    <th className="py-3.5 px-4 font-medium">Description</th>
                    <th className="py-3.5 px-4 font-medium">Type</th>
                    <th className="py-3.5 px-4 font-medium">Date</th>
                    <th className="py-3.5 px-4 font-medium">Status</th>
                    <th className="py-3.5 px-6 font-medium text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A1E22] text-sm">
                  {filteredPayments.map((payment) => (
                    <tr
                      key={payment.id}
                      data-testid={`payment-row-${payment.id}`}
                      className="hover:bg-[#15191D] transition-colors"
                    >
                      <td className="py-4 px-6">
                        <p className="font-semibold text-[#F5F7F6]">{payment.gymName}</p>
                        <p className="text-xs font-mono text-[#737D87] mt-0.5">
                          {payment.id.toUpperCase()}
                        </p>
                      </td>
                      <td className="py-4 px-4 text-[#CFD5DB]">
                        {formatPaymentDescription(payment)}
                      </td>
                      <td className="py-4 px-4 text-xs font-medium text-[#A9B2BA] whitespace-nowrap">
                        {payment.category === 'RECURRING' ? 'Recurring' : 'One-Time'}
                      </td>
                      <td className="py-4 px-4 text-xs font-mono tabular-nums text-[#A9B2BA] whitespace-nowrap">
                        {formatReadableDate(payment.paymentDateIso)}
                      </td>
                      <td className="py-4 px-4">{renderStatusCell(payment.status)}</td>
                      <td className="py-4 px-6 text-right font-mono tabular-nums whitespace-nowrap">
                        <p className="font-semibold text-[#F5F7F6]">
                          {formatCurrencyMinor(payment.amountMinor, 'INR')}
                        </p>
                        {payment.refundAmountMinor > 0 && (
                          <p className="text-xs text-amber-400 mt-0.5">
                            Refunded: {formatCurrencyMinor(payment.refundAmountMinor, 'INR')}
                          </p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Expandable Payment Cards (< md) — Zero Horizontal Scrolling */}
            <div className="md:hidden divide-y divide-[#1A1E22]">
              {filteredPayments.map((payment) => {
                const isExpanded = expandedPaymentId === payment.id;
                const netRetained = Math.max(
                  0,
                  payment.amountMinor - payment.refundAmountMinor
                );

                return (
                  <article
                    key={payment.id}
                    data-testid={`mobile-payment-card-${payment.id}`}
                    className="p-4"
                  >
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() =>
                        setExpandedPaymentId(isExpanded ? null : payment.id)
                      }
                      className="w-full text-left space-y-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-xl"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#F5F7F6] truncate">
                            {payment.gymName}
                          </p>
                          <p className="text-xs text-[#8C949C] mt-0.5 line-clamp-1">
                            {formatPaymentDescription(payment)}
                          </p>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <p className="text-sm font-bold text-[#F5F7F6]">
                            {formatCurrencyMinor(payment.amountMinor, 'INR')}
                          </p>
                          {payment.refundAmountMinor > 0 && (
                            <p className="text-[11px] text-amber-400">
                              −{formatCurrencyMinor(payment.refundAmountMinor, 'INR')} refund
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#7E8790] min-w-0 whitespace-nowrap">
                          <span>
                            {payment.category === 'RECURRING' ? 'Recurring' : 'One-Time'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatReadableDate(payment.paymentDateIso)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {renderStatusCell(payment.status)}
                          {isExpanded ? (
                            <ChevronUp
                              className="w-4 h-4 text-[#6D7680]"
                              aria-hidden="true"
                            />
                          ) : (
                            <ChevronDown
                              className="w-4 h-4 text-[#6D7680]"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="mt-3 pt-3 border-t border-[#1D2227] space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#7E8790]">Payment Reference</span>
                          <span className="font-mono text-[#D6DCE2]">
                            {payment.id.toUpperCase()}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#7E8790]">Description</span>
                          <span className="text-[#D6DCE2] text-right">
                            {formatPaymentDescription(payment)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#7E8790]">Payment Type</span>
                          <span className="text-[#D6DCE2]">
                            {payment.category === 'RECURRING'
                              ? 'Recurring Subscription'
                              : 'One-Time Payment'}
                          </span>
                        </div>
                        {payment.refundAmountMinor > 0 && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#7E8790]">Refund Issued</span>
                            <span className="font-mono tabular-nums text-amber-400">
                              {formatCurrencyMinor(payment.refundAmountMinor, 'INR')}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#7E8790]">Net Retained</span>
                          <span className="font-mono tabular-nums font-semibold text-emerald-400">
                            {payment.status === 'FAILED' || payment.status === 'PENDING'
                              ? formatCurrencyMinor(0, 'INR')
                              : formatCurrencyMinor(netRetained, 'INR')}
                          </span>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
