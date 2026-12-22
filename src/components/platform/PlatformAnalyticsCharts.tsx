import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Building2,
  Calendar,
  CreditCard,
  Layers,
  Loader2,
  MapPin,
  RefreshCw,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type {
  AnalyticsGranularity,
  DashboardDateRangePreset,
} from '../../services/calculations/dashboardAnalyticsCalculations';
import type {
  PlatformAnalyticsPayload,
  PlatformDistributionSlice,
  PlatformPaymentModeItem,
} from '../../services/calculations/platformAnalyticsCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';
import { apiFetch, ApiError } from '../../utils/apiClient';

interface PlatformAnalyticsChartsProps {
  /** Change this value to refresh platform charts when underlying tenant/billing state changes */
  refreshKey?: number | string;
  /** 'billing' renders Verified Revenue Trend + Payment Overview for Billing & Revenue */
  mode?: 'full' | 'billing';
  /** Optional preloaded analytics payload (for deterministic SSR/unit tests) */
  initialData?: PlatformAnalyticsPayload | null;
  /** Optional preloaded error state (for deterministic SSR/unit tests) */
  initialError?: string;
}

const RANGE_PRESETS: Array<{ value: DashboardDateRangePreset; label: string }> = [
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '3m', label: '3M' },
  { value: '6m', label: '6M' },
  { value: '12m', label: '12M' },
  { value: 'custom', label: 'Custom' },
];

const GRANULARITY_OPTIONS: Array<{ value: AnalyticsGranularity; label: string }> = [
  { value: 'daily', label: 'Day' },
  { value: 'weekly', label: 'Week' },
  { value: 'monthly', label: 'Month' },
];

function formatCompactMoney(minor: number, currency: string): string {
  const major = Math.abs(minor) / 100;
  const sign = minor < 0 ? '-' : '';
  const sym = currency === 'INR' ? '₹' : `${currency} `;
  if (major >= 10000000) return `${sign}${sym}${(major / 10000000).toFixed(1)}Cr`;
  if (major >= 100000) return `${sign}${sym}${(major / 100000).toFixed(1)}L`;
  if (major >= 1000) return `${sign}${sym}${(major / 1000).toFixed(1)}k`;
  return `${sign}${sym}${Math.round(major)}`;
}

function getSliceColor(tone: PlatformDistributionSlice['tone']): {
  bar: string;
  dot: string;
  text: string;
  stroke: string;
} {
  switch (tone) {
    case 'emerald':
      return {
        bar: 'bg-[#10B981]',
        dot: 'bg-[#10B981]',
        text: 'text-[#10B981]',
        stroke: '#10B981',
      };
    case 'sky':
      return {
        bar: 'bg-[#38BDF8]',
        dot: 'bg-[#38BDF8]',
        text: 'text-[#38BDF8]',
        stroke: '#38BDF8',
      };
    case 'amber':
      return {
        bar: 'bg-[#F59E0B]',
        dot: 'bg-[#F59E0B]',
        text: 'text-[#F59E0B]',
        stroke: '#F59E0B',
      };
    case 'rose':
      return {
        bar: 'bg-[#F43F5E]',
        dot: 'bg-[#F43F5E]',
        text: 'text-[#F43F5E]',
        stroke: '#F43F5E',
      };
    case 'violet':
      return {
        bar: 'bg-[#A78BFA]',
        dot: 'bg-[#A78BFA]',
        text: 'text-[#A78BFA]',
        stroke: '#A78BFA',
      };
    default:
      return {
        bar: 'bg-[#64748B]',
        dot: 'bg-[#64748B]',
        text: 'text-[#9CA3AF]',
        stroke: '#64748B',
      };
  }
}

function getTickIndices(length: number, maxTicks: number): Set<number> {
  const result = new Set<number>();
  if (length <= 0) return result;
  if (length <= maxTicks) {
    for (let i = 0; i < length; i++) result.add(i);
    return result;
  }
  result.add(0);
  result.add(length - 1);
  const step = (length - 1) / (maxTicks - 1);
  for (let i = 1; i < maxTicks - 1; i++) {
    result.add(Math.round(i * step));
  }
  return result;
}

export function PlatformAnalyticsCharts({
  refreshKey = 0,
  mode = 'full',
  initialData = null,
  initialError = '',
}: PlatformAnalyticsChartsProps) {
  const [range, setRange] = useState<DashboardDateRangePreset>(
    initialData?.filters.range ?? '6m'
  );
  const [customStart, setCustomStart] = useState(
    initialData?.filters.startDate ?? ''
  );
  const [customEnd, setCustomEnd] = useState(
    initialData?.filters.endDate ?? ''
  );
  const [tenantGranularity, setTenantGranularity] =
    useState<AnalyticsGranularity>(
      initialData?.filters.tenantGranularity ?? 'monthly'
    );
  const [revenueGranularity, setRevenueGranularity] =
    useState<AnalyticsGranularity>(
      initialData?.filters.revenueGranularity ?? 'monthly'
    );
  const [distView, setDistView] = useState<'status' | 'plan'>('status');

  const [data, setData] = useState<PlatformAnalyticsPayload | null>(initialData);
  const [loading, setLoading] = useState(!initialData && !initialError);
  const [error, setError] = useState(initialError);

  const [hoveredTenantIdx, setHoveredTenantIdx] = useState<number | null>(null);
  const [hoveredRevenueIdx, setHoveredRevenueIdx] = useState<number | null>(null);
  const [hoveredStateKey, setHoveredStateKey] = useState<string | null>(null);
  const [hoveredPaymentMode, setHoveredPaymentMode] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      qs.set('range', range);
      qs.set('tenantGranularity', tenantGranularity);
      qs.set('revenueGranularity', revenueGranularity);
      if (range === 'custom' && customStart && customEnd) {
        qs.set('startDate', customStart);
        qs.set('endDate', customEnd);
      }
      const res = await apiFetch<PlatformAnalyticsPayload>(
        `/api/platform/analytics?${qs.toString()}`
      );
      setData(res);
      if (!customStart && res.filters.startDate) {
        setCustomStart(res.filters.startDate);
      }
      if (!customEnd && res.filters.endDate) {
        setCustomEnd(res.filters.endDate);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load platform analytics.'
      );
    } finally {
      setLoading(false);
    }
  }, [range, customStart, customEnd, tenantGranularity, revenueGranularity]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, refreshKey]);

  const handleRangeChange = (next: DashboardDateRangePreset) => {
    setRange(next);
    if (next === '7d' || next === '30d') {
      setTenantGranularity('daily');
      setRevenueGranularity('daily');
    } else if (next === '3m') {
      setTenantGranularity('weekly');
      setRevenueGranularity('weekly');
    } else if (next === '6m' || next === '12m') {
      setTenantGranularity('monthly');
      setRevenueGranularity('monthly');
    }
  };

  return (
    <section
      aria-label={
        mode === 'billing' ? 'Revenue & Payment Analytics' : 'Admin Dashboard Charts'
      }
      data-testid={
        mode === 'billing' ? 'billing-analytics-charts' : 'admin-dashboard-charts'
      }
      className="space-y-4"
    >
      {/* Date Filter Bar: compact card header only in Billing mode; borderless inline toolbar in Admin Overview (no separate Platform Analytics card) */}
      {mode === 'billing' ? (
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-[#111315] border border-[#1E2328] rounded-xl px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#10B981]/10 border border-[#10B981]/25 flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4 text-[#10B981]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white tracking-tight">
                Revenue &amp; Payment Analytics
              </h2>
              <p className="text-[11px] text-[#9CA3AF] truncate">
                {data
                  ? `${formatDisplayDate(data.filters.startDate)} – ${formatDisplayDate(data.filters.endDate)} · IST (Asia/Kolkata)`
                  : 'Verified platform billing, collections, and payment status'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center bg-[#0B0D0F] border border-[#1E2328] rounded-lg p-0.5">
              {RANGE_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => handleRangeChange(preset.value)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    range === preset.value
                      ? 'bg-[#10B981] text-[#051B11] font-semibold'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {range === 'custom' && (
              <div className="flex items-center gap-1.5 bg-[#0B0D0F] border border-[#1E2328] rounded-lg px-2 py-1">
                <Calendar className="w-3.5 h-3.5 text-[#6B7280]" />
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  aria-label="Analytics start date"
                  className="bg-transparent text-xs text-white font-mono focus:outline-none"
                />
                <span className="text-[#6B7280] text-xs">–</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  aria-label="Analytics end date"
                  className="bg-transparent text-xs text-white font-mono focus:outline-none"
                />
              </div>
            )}
          </div>
        </div>
      ) : (
        <div
          data-testid="admin-charts-date-filter"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
        >
          <p className="text-xs text-[#8C949C] font-mono tabular-nums">
            {data
              ? `${formatDisplayDate(data.filters.startDate)} – ${formatDisplayDate(data.filters.endDate)} · IST (Asia/Kolkata)`
              : 'Loading chart date range…'}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center bg-[#111315] border border-[#22272B] rounded-lg p-0.5">
              {RANGE_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => handleRangeChange(preset.value)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    range === preset.value
                      ? 'bg-[#10B981] text-[#051B11] font-semibold'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {range === 'custom' && (
              <div className="flex items-center gap-1.5 bg-[#111315] border border-[#22272B] rounded-lg px-2 py-1">
                <Calendar className="w-3.5 h-3.5 text-[#6B7280]" />
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  aria-label="Chart start date"
                  className="bg-transparent text-xs text-white font-mono focus:outline-none"
                />
                <span className="text-[#6B7280] text-xs">–</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  aria-label="Chart end date"
                  className="bg-transparent text-xs text-white font-mono focus:outline-none"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="bg-[#F43F5E]/10 border border-[#F43F5E]/30 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#FDA4AF]">
            <AlertCircle className="w-4 h-4 text-[#F43F5E] shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadAnalytics()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#181B1F] border border-[#2C313A] text-xs text-white hover:border-[#10B981] transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Initial Loading Skeleton */}
      {loading && !data ? (
        <div
          data-testid="admin-charts-loading"
          className="grid grid-cols-1 lg:grid-cols-12 gap-4"
        >
          {(mode === 'billing' ? [7, 5] : [7, 5, 7, 5, 6, 6, 12]).map((cols, idx) => (
            <div
              key={idx}
              className={`${
                cols === 7
                  ? 'lg:col-span-7'
                  : cols === 5
                    ? 'lg:col-span-5'
                    : cols === 6
                      ? 'lg:col-span-6'
                      : 'lg:col-span-12'
              } bg-[#111315] border border-[#1E2328] rounded-xl p-4 h-56 flex items-center justify-center`}
            >
              <Loader2 className="w-5 h-5 text-[#10B981] animate-spin" />
            </div>
          ))}
        </div>
      ) : data ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* 1. TENANT GROWTH */}
          {mode === 'full' && (
          <div
            data-testid="admin-chart-tenant-growth"
            className="lg:col-span-7 bg-[#111315] border border-[#1E2328] rounded-xl p-4 flex flex-col justify-between"
          >
            <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
              <div>
                <div className="flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-[#10B981]" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
                    Tenant Growth
                  </h3>
                </div>
                <div className="flex items-baseline gap-3 mt-1">
                  <span className="text-xl font-bold text-white font-mono tabular-nums">
                    {data.tenantGrowth.totalRegisteredGyms}
                  </span>
                  <span className="text-xs text-[#9CA3AF]">
                    total registered ·{' '}
                    <span className="text-[#10B981] font-mono tabular-nums font-medium">
                      +{data.tenantGrowth.newGymsInRange}
                    </span>{' '}
                    in range
                  </span>
                </div>
              </div>
              <div className="inline-flex items-center bg-[#0B0D0F] border border-[#1E2328] rounded-lg p-0.5">
                {GRANULARITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setTenantGranularity(opt.value)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                      tenantGranularity === opt.value
                        ? 'bg-[#1F242B] text-white'
                        : 'text-[#6B7280] hover:text-[#D1D5DB]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {data.tenantGrowth.points.length === 0 ? (
              <div className="h-44 flex items-center justify-center text-xs text-[#6B7280]">
                No tenant registrations recorded in this period.
              </div>
            ) : (
              <TenantGrowthSvgChart
                points={data.tenantGrowth.points}
                hoveredIdx={hoveredTenantIdx}
                onHover={setHoveredTenantIdx}
              />
            )}

            <div className="flex items-center justify-between text-[11px] text-[#6B7280] pt-2 mt-1 border-t border-[#1A1E24]">
              <div className="flex items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#10B981]/65" />
                  New gyms
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-[#38BDF8]" />
                  Total gyms
                </span>
              </div>
              {hoveredTenantIdx !== null &&
                data.tenantGrowth.points[hoveredTenantIdx] && (
                  <span className="font-mono tabular-nums text-[#E5E7EB]">
                    {data.tenantGrowth.points[hoveredTenantIdx].label}: +
                    {data.tenantGrowth.points[hoveredTenantIdx].newGyms} new ·{' '}
                    {data.tenantGrowth.points[hoveredTenantIdx].cumulativeGyms}{' '}
                    total
                  </span>
                )}
            </div>
          </div>
          )}

          {/* 2. SUBSCRIPTION DISTRIBUTION */}
          {mode === 'full' && (() => {
            const statusOrder = ['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED'];
            const visibleStatusSlices = statusOrder
              .map((key) =>
                data.subscriptionDistribution.byStatus.find((s) => s.key === key)
              )
              .filter(
                (s): s is PlatformDistributionSlice =>
                  Boolean(s) && !(s!.key === 'PAST_DUE' && s!.count === 0)
              );
            const activeSlices =
              distView === 'status'
                ? visibleStatusSlices
                : data.subscriptionDistribution.byPlan;
            return (
          <div
            data-testid="admin-chart-subscription-distribution"
            className="lg:col-span-5 bg-[#111315] border border-[#1E2328] rounded-xl p-4 flex flex-col justify-between"
          >
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <div className="flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
                    Subscription Distribution
                  </h3>
                </div>
                <p className="text-xs text-[#9CA3AF] mt-1">
                  <span className="text-white font-semibold font-mono tabular-nums">
                    {data.subscriptionDistribution.totalGyms}
                  </span>{' '}
                  registered tenants across{' '}
                  {distView === 'status' ? 'lifecycle statuses' : 'plans'}
                </p>
              </div>
              <div className="inline-flex items-center bg-[#0B0D0F] border border-[#1E2328] rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => setDistView('status')}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                    distView === 'status'
                      ? 'bg-[#1F242B] text-white'
                      : 'text-[#6B7280] hover:text-[#D1D5DB]'
                  }`}
                >
                  By Status
                </button>
                <button
                  type="button"
                  onClick={() => setDistView('plan')}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                    distView === 'plan'
                      ? 'bg-[#1F242B] text-white'
                      : 'text-[#6B7280] hover:text-[#D1D5DB]'
                  }`}
                >
                  By Plan
                </button>
              </div>
            </div>

            {data.subscriptionDistribution.totalGyms === 0 ? (
              <div className="h-44 flex items-center justify-center text-xs text-[#6B7280]">
                No gyms registered yet.
              </div>
            ) : (
              <div className="space-y-3 my-auto">
                {/* Stacked horizontal bar */}
                <div className="h-2.5 w-full rounded-full bg-[#181B1F] overflow-hidden flex">
                  {activeSlices
                    .filter((s) => s.count > 0)
                    .map((slice) => (
                      <div
                        key={slice.key}
                        style={{ width: `${Math.max(2, slice.percentage)}%` }}
                        className={`${getSliceColor(slice.tone).bar} h-full border-r border-[#111315] last:border-r-0`}
                        title={`${slice.label}: ${slice.count} (${slice.percentage}%)`}
                      />
                    ))}
                </div>

                {/* Distribution rows */}
                <div className="space-y-2">
                  {activeSlices.map((slice) => {
                    const colors = getSliceColor(slice.tone);
                    return (
                      <div
                        key={slice.key}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${colors.dot}`}
                          />
                          <span className="text-[#E5E7EB] truncate">
                            {slice.label}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                          <span className="text-white font-semibold">
                            {slice.count}
                          </span>
                          <span className="text-[#6B7280] w-11 text-right">
                            {slice.percentage.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
            );
          })()}

          {/* 3. REVENUE TREND */}
          <div
            data-testid="admin-chart-verified-revenue-trend"
            className="lg:col-span-7 bg-[#111315] border border-[#1E2328] rounded-xl p-4 flex flex-col justify-between"
          >
            <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
              <div>
                <div className="flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-[#10B981]" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
                    Verified Revenue Trend
                  </h3>
                </div>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mt-1">
                  <span className="text-xl font-bold text-white font-mono tabular-nums">
                    {formatCurrencyMinor(
                      data.revenueTrend.netVerifiedMinor,
                      data.revenueTrend.currency
                    )}
                  </span>
                  <span className="text-xs text-[#9CA3AF]">
                    net verified ·{' '}
                    <span className="font-mono tabular-nums text-[#E5E7EB]">
                      {formatCurrencyMinor(
                        data.revenueTrend.grossVerifiedMinor,
                        data.revenueTrend.currency
                      )}
                    </span>{' '}
                    gross
                    {data.revenueTrend.refundsMinor > 0 && (
                      <>
                        {' · '}
                        <span className="font-mono tabular-nums text-[#F43F5E]">
                          -
                          {formatCurrencyMinor(
                            data.revenueTrend.refundsMinor,
                            data.revenueTrend.currency
                          )}
                        </span>{' '}
                        refunded
                      </>
                    )}
                  </span>
                </div>
              </div>

              <div className="inline-flex items-center bg-[#0B0D0F] border border-[#1E2328] rounded-lg p-0.5">
                {GRANULARITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setRevenueGranularity(opt.value)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                      revenueGranularity === opt.value
                        ? 'bg-[#1F242B] text-white'
                        : 'text-[#6B7280] hover:text-[#D1D5DB]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {data.revenueTrend.grossVerifiedMinor === 0 &&
            data.revenueTrend.refundsMinor === 0 ? (
              <div className="h-44 flex items-center justify-center text-xs text-[#6B7280]">
                No verified SaaS payments in the selected date range.
              </div>
            ) : (
              <RevenueTrendSvgChart
                points={data.revenueTrend.points}
                currency={data.revenueTrend.currency}
                hoveredIdx={hoveredRevenueIdx}
                onHover={setHoveredRevenueIdx}
              />
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9CA3AF] pt-2 mt-1 border-t border-[#1A1E24]">
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#10B981]" />
                  Monthly:{' '}
                  <span className="text-white">
                    {formatCurrencyMinor(
                      data.revenueTrend.monthlyPlanMinor,
                      data.revenueTrend.currency
                    )}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#38BDF8]" />
                  Annual:{' '}
                  <span className="text-white">
                    {formatCurrencyMinor(
                      data.revenueTrend.annualPlanMinor,
                      data.revenueTrend.currency
                    )}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#A78BFA]" />
                  One-Time:{' '}
                  <span className="text-white">
                    {formatCurrencyMinor(
                      data.revenueTrend.oneTimeMinor ?? 0,
                      data.revenueTrend.currency
                    )}
                  </span>
                </span>
              </div>
              {hoveredRevenueIdx !== null &&
              data.revenueTrend.points[hoveredRevenueIdx] ? (
                <span className="font-mono tabular-nums text-[#E5E7EB]">
                  {data.revenueTrend.points[hoveredRevenueIdx].label}: Monthly{' '}
                  {formatCurrencyMinor(
                    data.revenueTrend.points[hoveredRevenueIdx].monthlyMinor,
                    data.revenueTrend.currency
                  )}{' '}
                  · Annual{' '}
                  {formatCurrencyMinor(
                    data.revenueTrend.points[hoveredRevenueIdx].annualMinor,
                    data.revenueTrend.currency
                  )}{' '}
                  · One-Time{' '}
                  {formatCurrencyMinor(
                    data.revenueTrend.points[hoveredRevenueIdx].oneTimeMinor ?? 0,
                    data.revenueTrend.currency
                  )}{' '}
                  · Net{' '}
                  {formatCurrencyMinor(
                    data.revenueTrend.points[hoveredRevenueIdx].netMinor,
                    data.revenueTrend.currency
                  )}
                </span>
              ) : (
                <span className="text-[#6B7280]">
                  Hover a period for INR breakdown
                </span>
              )}
            </div>

            <p className="mt-2 rounded-lg bg-[#0B0D0F] border border-[#1E2328] px-3 py-2 text-[11px] leading-relaxed text-[#9CA3AF]">
              <span className="font-medium text-[#E5E7EB]">How this chart works:</span>{' '}
              <span className="text-[#10B981] font-medium">Monthly</span> shows verified
              collections from Monthly plans;{' '}
              <span className="text-[#38BDF8] font-medium">Annual</span> shows full
              verified cash collected on Annual plans in the period paid (not divided by
              12);{' '}
              <span className="text-[#A78BFA] font-medium">One-Time</span> shows verified
              setup, hardware, or add-on collections. Pending, failed, rejected, and
              superseded payments are excluded, and refunds are tracked separately from
              Net Verified revenue.
            </p>
          </div>

          {/* 4. PAYMENT OVERVIEW */}
          <div
            data-testid="admin-chart-payment-overview"
            className="lg:col-span-5 bg-[#111315] border border-[#1E2328] rounded-xl p-4 flex flex-col justify-between"
          >
            <div className="mb-3">
              <div className="flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-[#10B981]" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
                  Payment Overview
                </h3>
              </div>
              <p className="text-xs text-[#9CA3AF] mt-1">
                <span className="text-white font-semibold font-mono tabular-nums">
                  {data.paymentOverview.totalPayments}
                </span>{' '}
                SaaS payment record{data.paymentOverview.totalPayments === 1 ? '' : 's'} in
                selected period
              </p>
            </div>

            <div className="space-y-3 my-auto">
              {[
                {
                  label: 'Successful',
                  hint: 'Verified & settled payments',
                  count: data.paymentOverview.successful.count,
                  amountMinor: data.paymentOverview.successful.amountMinor,
                  bar: 'bg-[#10B981]',
                  text: 'text-[#10B981]',
                },
                {
                  label: 'Pending Verification',
                  hint: 'Submitted & awaiting review',
                  count: data.paymentOverview.pendingVerification.count,
                  amountMinor:
                    data.paymentOverview.pendingVerification.amountMinor,
                  bar: 'bg-[#F59E0B]',
                  text: 'text-[#F59E0B]',
                },
                {
                  label: 'Failed / Rejected',
                  hint: 'Declined, failed, or superseded',
                  count: data.paymentOverview.failed.count,
                  amountMinor: data.paymentOverview.failed.amountMinor,
                  bar: 'bg-[#F43F5E]',
                  text: 'text-[#F43F5E]',
                },
                {
                  label: 'Refunded',
                  hint: 'Full or partial refunds issued',
                  count: data.paymentOverview.refunded.count,
                  amountMinor: data.paymentOverview.refunded.amountMinor,
                  bar: 'bg-[#A78BFA]',
                  text: 'text-[#A78BFA]',
                },
              ].map((row) => {
                const maxAmt = Math.max(
                  1,
                  data.paymentOverview.successful.amountMinor,
                  data.paymentOverview.pendingVerification.amountMinor,
                  data.paymentOverview.failed.amountMinor,
                  data.paymentOverview.refunded.amountMinor
                );
                const widthPct =
                  row.amountMinor > 0
                    ? Math.max(4, Math.round((row.amountMinor / maxAmt) * 100))
                    : 0;
                return (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="text-[#E5E7EB] font-medium">
                          {row.label}
                        </span>
                        <span className="block text-[10px] text-[#6B7280]">
                          {row.hint}
                        </span>
                      </div>
                      <span className="font-mono tabular-nums shrink-0">
                        <span className={`font-semibold ${row.text}`}>
                          {formatCurrencyMinor(
                            row.amountMinor,
                            data.currency
                          )}
                        </span>
                        <span className="text-[#6B7280] ml-2">
                          ({row.count})
                        </span>
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#181B1F] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${row.bar} transition-all`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 5. GYM TENANTS BY STATE */}
          {mode === 'full' && data.tenantsByState && (() => {
            const stateData = data.tenantsByState;
            const maxStateCount = Math.max(
              1,
              ...stateData.items.map((item) => item.count)
            );
            const activeHoveredState = hoveredStateKey
              ? stateData.items.find((i) => i.key === hoveredStateKey) ?? null
              : null;

            return (
              <div
                data-testid="admin-chart-tenants-by-state"
                className="lg:col-span-6 bg-[#111315] border border-[#1E2328] rounded-xl p-4 flex flex-col justify-between"
              >
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
                        Gym Tenants by State
                      </h3>
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 mt-1">
                      <span className="text-xl font-bold text-white font-mono tabular-nums">
                        {stateData.totalGymsInRange}
                      </span>
                      <span className="text-xs text-[#9CA3AF]">
                        gym{stateData.totalGymsInRange === 1 ? '' : 's'} registered in period
                        {stateData.stateCount > 0 && (
                          <>
                            {' · '}
                            <span className="text-[#E5E7EB] font-mono tabular-nums">
                              {stateData.stateCount}
                            </span>{' '}
                            state{stateData.stateCount === 1 ? '' : 's'}
                          </>
                        )}
                        {stateData.unknownCount > 0 && (
                          <>
                            {' · '}
                            <span className="text-[#F59E0B] font-mono tabular-nums">
                              {stateData.unknownCount}
                            </span>{' '}
                            Unknown
                          </>
                        )}
                      </span>
                    </div>
                  </div>
                  {loading && (
                    <Loader2
                      className="w-3.5 h-3.5 text-[#10B981] animate-spin shrink-0 mt-0.5"
                      aria-label="Updating state distribution"
                    />
                  )}
                </div>

                {stateData.items.length === 0 ? (
                  <div
                    data-testid="tenants-by-state-empty"
                    className="h-44 flex items-center justify-center text-xs text-[#6B7280] text-center px-3"
                  >
                    No gym tenants registered in the selected date range.
                  </div>
                ) : (
                  <div
                    role="list"
                    aria-label="Gym tenants grouped by registered state"
                    className="space-y-2.5 my-auto max-h-64 overflow-y-auto pr-1"
                    onMouseLeave={() => setHoveredStateKey(null)}
                  >
                    {stateData.items.map((item) => {
                      const barWidthPct = Math.max(
                        6,
                        Math.round((item.count / maxStateCount) * 100)
                      );
                      const isHovered = hoveredStateKey === item.key;
                      const activePct =
                        item.count > 0 ? (item.byStatus.active / item.count) * 100 : 0;
                      const trialPct =
                        item.count > 0 ? (item.byStatus.trial / item.count) * 100 : 0;
                      const suspendedPct =
                        item.count > 0
                          ? (item.byStatus.suspended / item.count) * 100
                          : 0;
                      const cancelledPct =
                        item.count > 0
                          ? (item.byStatus.cancelled / item.count) * 100
                          : 0;
                      const tooltipText = `${item.state}: ${item.count} gym${
                        item.count === 1 ? '' : 's'
                      } (${item.percentage.toFixed(1)}%) · ${
                        item.byStatus.active
                      } Active, ${item.byStatus.trial} Trial, ${
                        item.byStatus.suspended
                      } Suspended, ${item.byStatus.cancelled} Cancelled`;

                      return (
                        <div
                          key={item.key}
                          role="listitem"
                          tabIndex={0}
                          data-testid={`state-chart-row-${item.key}`}
                          title={tooltipText}
                          onMouseEnter={() => setHoveredStateKey(item.key)}
                          onFocus={() => setHoveredStateKey(item.key)}
                          onBlur={() => setHoveredStateKey(null)}
                          className={`rounded-lg px-2 py-1.5 transition-colors outline-none cursor-default ${
                            isHovered
                              ? 'bg-[#181C21]'
                              : 'hover:bg-[#16191D]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs mb-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`truncate font-medium ${
                                  item.isUnknown
                                    ? 'text-[#F59E0B] italic'
                                    : 'text-[#E5E7EB]'
                                }`}
                              >
                                {item.state}
                              </span>
                              {item.isUnknown && (
                                <span className="text-[10px] text-[#9CA3AF] shrink-0">
                                  (missing state)
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0 font-mono tabular-nums">
                              <span className="text-white font-semibold">
                                {item.count}
                              </span>
                              <span className="text-[#6B7280] w-11 text-right">
                                {item.percentage.toFixed(1)}%
                              </span>
                            </div>
                          </div>

                          {/* Horizontal proportional bar segmented by tenant lifecycle status */}
                          <div className="h-2.5 w-full rounded-full bg-[#181B1F] overflow-hidden">
                            <div
                              className="h-full rounded-full overflow-hidden flex transition-all"
                              style={{ width: `${barWidthPct}%` }}
                            >
                              {item.byStatus.active > 0 && (
                                <div
                                  className="h-full bg-[#10B981]"
                                  style={{ width: `${activePct}%` }}
                                />
                              )}
                              {item.byStatus.trial > 0 && (
                                <div
                                  className="h-full bg-[#38BDF8]"
                                  style={{ width: `${trialPct}%` }}
                                />
                              )}
                              {item.byStatus.suspended > 0 && (
                                <div
                                  className="h-full bg-[#F43F5E]"
                                  style={{ width: `${suspendedPct}%` }}
                                />
                              )}
                              {item.byStatus.cancelled > 0 && (
                                <div
                                  className="h-full bg-[#64748B]"
                                  style={{ width: `${cancelledPct}%` }}
                                />
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B7280] pt-2.5 mt-2 border-t border-[#1A1E24]">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                      Active
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#38BDF8]" />
                      Trial
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#F43F5E]" />
                      Suspended
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#64748B]" />
                      Cancelled
                    </span>
                  </div>
                  {activeHoveredState ? (
                    <span
                      data-testid="tenants-by-state-tooltip"
                      className="font-mono tabular-nums text-[#E5E7EB]"
                    >
                      {activeHoveredState.state}: {activeHoveredState.count} (
                      {activeHoveredState.byStatus.active}A ·{' '}
                      {activeHoveredState.byStatus.trial}T ·{' '}
                      {activeHoveredState.byStatus.suspended}S ·{' '}
                      {activeHoveredState.byStatus.cancelled}C)
                    </span>
                  ) : (
                    <span>
                      {stateData.totalRegisteredGyms !== stateData.totalGymsInRange
                        ? `${stateData.totalRegisteredGyms} total registered`
                        : 'Hover a state for status mix'}
                    </span>
                  )}
                </div>
              </div>
            );
          })()}

          {/* 6. PAYMENTS BY MODE */}
          {mode === 'full' && data.paymentsByMode && (() => {
            const modeData = data.paymentsByMode;
            const activeHoveredMode = hoveredPaymentMode
              ? modeData.items.find((m) => m.method === hoveredPaymentMode) ?? null
              : null;
            const hasVerifiedActivity =
              modeData.grossVerifiedMinor > 0 || modeData.refundsMinor > 0;

            return (
              <div
                data-testid="admin-chart-payments-by-mode"
                className="lg:col-span-6 bg-[#111315] border border-[#1E2328] rounded-xl p-4 flex flex-col justify-between"
              >
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Wallet className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
                        Payments by Mode
                      </h3>
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 mt-1">
                      <span className="text-xl font-bold text-white font-mono tabular-nums">
                        {formatCurrencyMinor(
                          modeData.netVerifiedMinor,
                          modeData.currency
                        )}
                      </span>
                      <span className="text-xs text-[#9CA3AF]">
                        net verified ·{' '}
                        <span className="text-[#E5E7EB] font-mono tabular-nums">
                          {modeData.verifiedTransactionCount}
                        </span>{' '}
                        txn{modeData.verifiedTransactionCount === 1 ? '' : 's'}
                        {modeData.refundsMinor > 0 && (
                          <>
                            {' · '}
                            <span className="text-[#F43F5E] font-mono tabular-nums">
                              -
                              {formatCurrencyMinor(
                                modeData.refundsMinor,
                                modeData.currency
                              )}
                            </span>{' '}
                            refunded
                          </>
                        )}
                      </span>
                    </div>
                  </div>
                  {loading && (
                    <Loader2
                      className="w-3.5 h-3.5 text-[#10B981] animate-spin shrink-0 mt-0.5"
                      aria-label="Updating payment modes"
                    />
                  )}
                </div>

                {!hasVerifiedActivity ? (
                  <div
                    data-testid="payments-by-mode-empty"
                    className="h-44 flex items-center justify-center text-xs text-[#6B7280] text-center px-3"
                  >
                    No verified SaaS payments in the selected date range.
                  </div>
                ) : (
                  <div
                    className="flex flex-col sm:flex-row items-center gap-5 my-auto"
                    onMouseLeave={() => setHoveredPaymentMode(null)}
                  >
                    <PaymentsByModeDonutSvgChart
                      items={modeData.items}
                      currency={modeData.currency}
                      netTotalMinor={modeData.netVerifiedMinor}
                      totalTxns={modeData.verifiedTransactionCount}
                      hoveredMethod={hoveredPaymentMode}
                      onHover={setHoveredPaymentMode}
                    />

                    <div
                      role="list"
                      aria-label="Verified payments grouped by payment method"
                      className="flex-1 w-full space-y-2"
                    >
                      {modeData.items.map((item) => {
                        const colors = getSliceColor(item.tone);
                        const isHovered = hoveredPaymentMode === item.method;
                        const isEmptyMode =
                          item.transactionCount === 0 && item.refundCount === 0;
                        const tooltipText = `${item.label}: ${formatCurrencyMinor(
                          item.netVerifiedMinor,
                          modeData.currency
                        )} net (${item.percentage.toFixed(1)}%) · ${
                          item.transactionCount
                        } verified txn${item.transactionCount === 1 ? '' : 's'}${
                          item.refundsMinor > 0
                            ? ` · Gross ${formatCurrencyMinor(
                                item.grossVerifiedMinor,
                                modeData.currency
                              )} · Refunded -${formatCurrencyMinor(
                                item.refundsMinor,
                                modeData.currency
                              )}`
                            : ''
                        }`;

                        return (
                          <div
                            key={item.method}
                            role="listitem"
                            tabIndex={0}
                            data-testid={`payment-mode-row-${item.method}`}
                            title={tooltipText}
                            onMouseEnter={() => setHoveredPaymentMode(item.method)}
                            onFocus={() => setHoveredPaymentMode(item.method)}
                            onBlur={() => setHoveredPaymentMode(null)}
                            className={`flex items-center justify-between gap-2 text-xs rounded-lg px-2 py-1 transition-colors outline-none cursor-default ${
                              isHovered
                                ? 'bg-[#181C21]'
                                : 'hover:bg-[#16191D]'
                            } ${isEmptyMode ? 'opacity-55' : ''}`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-2.5 h-2.5 rounded-full shrink-0 ${colors.dot}`}
                              />
                              <div className="min-w-0">
                                <span className="text-[#E5E7EB] font-medium block truncate">
                                  {item.label}
                                </span>
                                <span className="text-[10px] text-[#6B7280] font-mono tabular-nums block">
                                  {item.transactionCount} txn
                                  {item.transactionCount === 1 ? '' : 's'}
                                  {item.refundsMinor > 0 && (
                                    <span className="text-[#FDA4AF] ml-1.5">
                                      (-
                                      {formatCurrencyMinor(
                                        item.refundsMinor,
                                        modeData.currency
                                      )}{' '}
                                      ref)
                                    </span>
                                  )}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2.5 shrink-0 font-mono tabular-nums">
                              <span
                                className={`font-semibold ${
                                  item.netVerifiedMinor > 0
                                    ? 'text-white'
                                    : item.netVerifiedMinor < 0
                                      ? 'text-[#FDA4AF]'
                                      : 'text-[#6B7280]'
                                }`}
                              >
                                {formatCurrencyMinor(
                                  item.netVerifiedMinor,
                                  modeData.currency
                                )}
                              </span>
                              <span className="text-[#6B7280] w-11 text-right">
                                {item.percentage.toFixed(1)}%
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B7280] pt-2.5 mt-2 border-t border-[#1A1E24]">
                  {activeHoveredMode ? (
                    <span
                      data-testid="payments-by-mode-tooltip"
                      className="font-mono tabular-nums text-[#E5E7EB]"
                    >
                      {activeHoveredMode.label}: Net{' '}
                      {formatCurrencyMinor(
                        activeHoveredMode.netVerifiedMinor,
                        modeData.currency
                      )}{' '}
                      · Gross{' '}
                      {formatCurrencyMinor(
                        activeHoveredMode.grossVerifiedMinor,
                        modeData.currency
                      )}
                      {activeHoveredMode.refundsMinor > 0 && (
                        <>
                          {' · Refunded -'}
                          {formatCurrencyMinor(
                            activeHoveredMode.refundsMinor,
                            modeData.currency
                          )}
                        </>
                      )}{' '}
                      ({activeHoveredMode.transactionCount} txn
                      {activeHoveredMode.transactionCount === 1 ? '' : 's'})
                    </span>
                  ) : (
                    <span>
                      Verified collections only · Pending, failed &amp; unverified
                      excluded
                      {modeData.refundsMinor > 0
                        ? ` · Gross ${formatCurrencyMinor(
                            modeData.grossVerifiedMinor,
                            modeData.currency
                          )}`
                        : ''}
                    </span>
                  )}
                </div>
              </div>
            );
          })()}

          {/* 7. OUTSTANDING REVENUE */}
          {mode === 'full' && (
          <div
            data-testid="admin-chart-outstanding-revenue"
            className="lg:col-span-12 bg-[#111315] border border-[#1E2328] rounded-xl p-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
              <div>
                <div className="flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B]" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
                    Outstanding Revenue
                  </h3>
                </div>
                <div className="flex flex-wrap items-baseline gap-3 mt-1">
                  <span className="text-xl font-bold text-white font-mono tabular-nums">
                    {formatCurrencyMinor(
                      data.outstandingRevenue.totalOutstandingMinor,
                      data.currency
                    )}
                  </span>
                  <span className="text-xs text-[#9CA3AF]">
                    across{' '}
                    <span className="text-white font-mono tabular-nums">
                      {data.outstandingRevenue.totalOpenInvoices}
                    </span>{' '}
                    open invoice
                    {data.outstandingRevenue.totalOpenInvoices === 1 ? '' : 's'}{' '}
                    as of {formatDisplayDate(data.outstandingRevenue.asOfDateIso)}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#F43F5E]" />
                  <span className="text-[#9CA3AF]">Overdue:</span>
                  <span className="text-[#FDA4AF] font-semibold">
                    {formatCurrencyMinor(
                      data.outstandingRevenue.overdue.amountMinor,
                      data.currency
                    )}
                  </span>
                  <span className="text-[#6B7280]">
                    ({data.outstandingRevenue.overdue.count})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#38BDF8]" />
                  <span className="text-[#9CA3AF]">Not Yet Due:</span>
                  <span className="text-[#7DD3FC] font-semibold">
                    {formatCurrencyMinor(
                      data.outstandingRevenue.notYetDue.amountMinor,
                      data.currency
                    )}
                  </span>
                  <span className="text-[#6B7280]">
                    ({data.outstandingRevenue.notYetDue.count})
                  </span>
                </div>
              </div>
            </div>

            {data.outstandingRevenue.totalOutstandingMinor === 0 ? (
              <div className="rounded-lg bg-[#0B0D0F] border border-[#1E2328] px-4 py-3 text-xs text-[#10B981]">
                All SaaS invoices are settled — zero outstanding balance.
              </div>
            ) : (
              <div className="space-y-3">
                {/* Split Overdue vs Not-Yet-Due bar */}
                <div className="h-3 w-full rounded-full bg-[#181B1F] overflow-hidden flex">
                  {data.outstandingRevenue.overdue.amountMinor > 0 && (
                    <div
                      className="h-full bg-[#F43F5E]"
                      style={{
                        width: `${Math.max(3, data.outstandingRevenue.overdue.percentage)}%`,
                      }}
                      title={`Overdue: ${formatCurrencyMinor(
                        data.outstandingRevenue.overdue.amountMinor,
                        data.currency
                      )} (${data.outstandingRevenue.overdue.percentage}%)`}
                    />
                  )}
                  {data.outstandingRevenue.notYetDue.amountMinor > 0 && (
                    <div
                      className="h-full bg-[#38BDF8]"
                      style={{
                        width: `${Math.max(3, data.outstandingRevenue.notYetDue.percentage)}%`,
                      }}
                      title={`Not Yet Due: ${formatCurrencyMinor(
                        data.outstandingRevenue.notYetDue.amountMinor,
                        data.currency
                      )} (${data.outstandingRevenue.notYetDue.percentage}%)`}
                    />
                  )}
                </div>

                {/* Aging breakdown grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {data.outstandingRevenue.byAgeBucket.map((bucket) => (
                    <div
                      key={bucket.key}
                      className="bg-[#0B0D0F] border border-[#1E2328] rounded-lg px-3 py-2"
                    >
                      <p className="text-[11px] text-[#9CA3AF]">
                        {bucket.label}
                      </p>
                      <p
                        className={`text-sm font-semibold font-mono tabular-nums mt-0.5 ${
                          bucket.isOverdue && bucket.amountMinor > 0
                            ? 'text-[#FDA4AF]'
                            : 'text-white'
                        }`}
                      >
                        {formatCurrencyMinor(bucket.amountMinor, data.currency)}
                      </p>
                      <p className="text-[11px] text-[#6B7280] font-mono tabular-nums">
                        {bucket.count} invoice{bucket.count === 1 ? '' : 's'}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

function TenantGrowthSvgChart({
  points,
  hoveredIdx,
  onHover,
}: {
  points: PlatformAnalyticsPayload['tenantGrowth']['points'];
  hoveredIdx: number | null;
  onHover: (idx: number | null) => void;
}) {
  const width = 560;
  const height = 176;
  const padL = 32;
  const padR = 16;
  const padT = 14;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxCum = Math.max(1, ...points.map((p) => p.cumulativeGyms));
  const maxNew = Math.max(1, ...points.map((p) => p.newGyms));
  const tickSet = getTickIndices(points.length, 6);

  const stepX = points.length > 1 ? plotW / (points.length - 1) : plotW / 2;
  const barW = Math.min(22, Math.max(6, (plotW / Math.max(1, points.length)) * 0.45));

  const lineCoords = points.map((p, i) => {
    const x = points.length > 1 ? padL + i * stepX : padL + plotW / 2;
    const y = padT + plotH - (p.cumulativeGyms / maxCum) * plotH;
    return { x, y };
  });

  const linePath = lineCoords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');

  return (
    <div className="w-full overflow-hidden">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-44 select-none"
        role="img"
        aria-label="Tenant growth chart"
        onMouseLeave={() => onHover(null)}
      >
        {[0, 0.5, 1].map((ratio) => {
          const y = padT + plotH - ratio * plotH;
          const labelVal = Math.round(maxCum * ratio);
          return (
            <g key={ratio}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke="#1E2328"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                fill="#6B7280"
                fontSize="10"
                fontFamily="monospace"
              >
                {labelVal}
              </text>
            </g>
          );
        })}

        {/* New gyms bars */}
        {points.map((p, i) => {
          const cx = lineCoords[i].x;
          const barH = (p.newGyms / maxNew) * (plotH * 0.65);
          const isHovered = hoveredIdx === i;
          return (
            <g
              key={p.key}
              onMouseEnter={() => onHover(i)}
              className="cursor-pointer"
            >
              <title>{`${p.label}: +${p.newGyms} new · ${p.cumulativeGyms} total`}</title>
              <rect
                x={cx - barW / 2}
                y={padT + plotH - barH}
                width={barW}
                height={Math.max(barH, p.newGyms > 0 ? 3 : 0)}
                rx={2}
                fill={isHovered ? '#10B981' : 'rgba(16, 185, 129, 0.45)'}
              />
              {/* Invisible hover hitbox */}
              <rect
                x={cx - Math.max(barW, stepX / 2)}
                y={padT}
                width={Math.max(barW * 2, stepX)}
                height={plotH}
                fill="transparent"
              />
              {tickSet.has(i) && (
                <text
                  x={cx}
                  y={height - 6}
                  textAnchor="middle"
                  fill="#6B7280"
                  fontSize="10"
                  fontFamily="monospace"
                >
                  {p.label}
                </text>
              )}
            </g>
          );
        })}

        {/* Cumulative gyms line */}
        {lineCoords.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke="#38BDF8"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {lineCoords.map((c, i) => (
          <circle
            key={points[i].key}
            cx={c.x}
            cy={c.y}
            r={hoveredIdx === i ? 4.5 : 2.5}
            fill={hoveredIdx === i ? '#FFFFFF' : '#38BDF8'}
            stroke="#111315"
            strokeWidth="1.5"
          />
        ))}
      </svg>
    </div>
  );
}

function RevenueTrendSvgChart({
  points,
  currency,
  hoveredIdx,
  onHover,
}: {
  points: PlatformAnalyticsPayload['revenueTrend']['points'];
  currency: string;
  hoveredIdx: number | null;
  onHover: (idx: number | null) => void;
}) {
  const width = 560;
  const height = 180;
  const padL = 54;
  const padR = 16;
  const padT = 14;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const hasOneTime = points.some((p) => (p.oneTimeMinor ?? 0) > 0);
  const maxVal = Math.max(
    100,
    ...points.map((p) =>
      Math.max(
        p.monthlyMinor,
        p.annualMinor,
        p.oneTimeMinor ?? 0,
        p.netMinor,
        p.grossMinor,
        0
      )
    )
  );
  const tickSet = getTickIndices(points.length, 6);
  const slotW = points.length > 0 ? plotW / points.length : plotW;
  const pairGap = 2;
  const barCount = hasOneTime ? 3 : 2;
  const singleBarW = Math.min(
    hasOneTime ? 13 : 18,
    Math.max(4, (slotW * 0.72) / barCount)
  );

  const coords = points.map((p, i) => {
    const cx = padL + i * slotW + slotW / 2;
    const netY = padT + plotH - (Math.max(0, p.netMinor) / maxVal) * plotH;
    return { cx, netY };
  });

  const netLinePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.cx.toFixed(1)} ${c.netY.toFixed(1)}`)
    .join(' ');

  return (
    <div className="w-full overflow-hidden">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-44 select-none"
        role="img"
        aria-label="Verified revenue trend chart comparing Monthly, Annual, and One-Time collections"
        onMouseLeave={() => onHover(null)}
      >
        {[0, 0.5, 1].map((ratio) => {
          const y = padT + plotH - ratio * plotH;
          const labelVal = Math.round(maxVal * ratio);
          return (
            <g key={ratio}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke="#1E2328"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                fill="#6B7280"
                fontSize="10"
                fontFamily="monospace"
              >
                {formatCompactMoney(labelVal, currency)}
              </text>
            </g>
          );
        })}

        {/* Grouped Monthly (Emerald), Annual (Sky), and One-Time (Violet) verified collection bars */}
        {points.map((p, i) => {
          const { cx } = coords[i];
          const monthlyH = (Math.max(0, p.monthlyMinor) / maxVal) * plotH;
          const annualH = (Math.max(0, p.annualMinor) / maxVal) * plotH;
          const oneTimeH = (Math.max(0, p.oneTimeMinor ?? 0) / maxVal) * plotH;
          const isHovered = hoveredIdx === i;
          const groupW = barCount * singleBarW + (barCount - 1) * pairGap;
          const startX = cx - groupW / 2;
          return (
            <g
              key={p.key}
              onMouseEnter={() => onHover(i)}
              className="cursor-pointer"
            >
              <title>{`${p.label}: Monthly ${formatCurrencyMinor(
                p.monthlyMinor,
                currency
              )} · Annual ${formatCurrencyMinor(
                p.annualMinor,
                currency
              )} · One-Time ${formatCurrencyMinor(
                p.oneTimeMinor ?? 0,
                currency
              )} · Net ${formatCurrencyMinor(p.netMinor, currency)}`}</title>
              {isHovered && (
                <rect
                  x={padL + i * slotW + 1}
                  y={padT}
                  width={Math.max(12, slotW - 2)}
                  height={plotH}
                  rx={4}
                  fill="rgba(255, 255, 255, 0.04)"
                />
              )}
              <rect
                x={startX}
                y={padT + plotH - (p.monthlyMinor > 0 ? Math.max(3, monthlyH) : 0)}
                width={singleBarW}
                height={p.monthlyMinor > 0 ? Math.max(3, monthlyH) : 0}
                rx={2}
                fill={isHovered ? '#10B981' : 'rgba(16, 185, 129, 0.78)'}
              />
              <rect
                x={startX + singleBarW + pairGap}
                y={padT + plotH - (p.annualMinor > 0 ? Math.max(3, annualH) : 0)}
                width={singleBarW}
                height={p.annualMinor > 0 ? Math.max(3, annualH) : 0}
                rx={2}
                fill={isHovered ? '#38BDF8' : 'rgba(56, 189, 248, 0.78)'}
              />
              {hasOneTime && (
                <rect
                  x={startX + (singleBarW + pairGap) * 2}
                  y={
                    padT +
                    plotH -
                    ((p.oneTimeMinor ?? 0) > 0 ? Math.max(3, oneTimeH) : 0)
                  }
                  width={singleBarW}
                  height={(p.oneTimeMinor ?? 0) > 0 ? Math.max(3, oneTimeH) : 0}
                  rx={2}
                  fill={isHovered ? '#A78BFA' : 'rgba(167, 139, 250, 0.78)'}
                />
              )}
              <rect
                x={padL + i * slotW}
                y={padT}
                width={slotW}
                height={plotH}
                fill="transparent"
              />
              {tickSet.has(i) && (
                <text
                  x={cx}
                  y={height - 6}
                  textAnchor="middle"
                  fill={isHovered ? '#E5E7EB' : '#6B7280'}
                  fontSize="10"
                  fontFamily="monospace"
                >
                  {p.label}
                </text>
              )}
            </g>
          );
        })}

        {/* Subtle Net Verified overlay line */}
        {coords.length > 1 && (
          <path
            d={netLinePath}
            fill="none"
            stroke="rgba(245, 247, 246, 0.45)"
            strokeWidth="1.5"
            strokeDasharray="4 3"
            strokeLinecap="round"
            strokeLinejoin="round"
            pointerEvents="none"
          />
        )}
      </svg>
    </div>
  );
}

function PaymentsByModeDonutSvgChart({
  items,
  currency,
  netTotalMinor,
  totalTxns,
  hoveredMethod,
  onHover,
}: {
  items: PlatformPaymentModeItem[];
  currency: string;
  netTotalMinor: number;
  totalTxns: number;
  hoveredMethod: string | null;
  onHover: (method: string | null) => void;
}) {
  const size = 156;
  const center = size / 2;
  const radius = 56;
  const circumference = 2 * Math.PI * radius;

  const positiveItems = items.filter((i) => i.netVerifiedMinor > 0);
  const positiveSum = positiveItems.reduce(
    (sum, i) => sum + i.netVerifiedMinor,
    0
  );

  let offset = 0;
  const arcs = positiveItems.map((item) => {
    const fraction = positiveSum > 0 ? item.netVerifiedMinor / positiveSum : 0;
    const dashLength = fraction * circumference;
    const arc = {
      item,
      stroke: getSliceColor(item.tone).stroke,
      dashLength,
      dashOffset: -offset,
    };
    offset += dashLength;
    return arc;
  });

  const hoveredItem = hoveredMethod
    ? items.find((i) => i.method === hoveredMethod) ?? null
    : null;

  return (
    <div className="relative shrink-0 w-[156px] h-[156px] flex items-center justify-center">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="w-full h-full -rotate-90 select-none"
        role="img"
        aria-label="Payments by mode donut chart"
      >
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="#181B1F"
          strokeWidth="20"
        />
        {arcs.map(({ item, stroke, dashLength, dashOffset }) => {
          const isHovered = hoveredMethod === item.method;
          const gap = arcs.length > 1 ? 2 : 0;
          const visibleDash = Math.max(2, dashLength - gap);
          return (
            <circle
              key={item.method}
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke={stroke}
              strokeWidth={isHovered ? 24 : 20}
              strokeDasharray={`${visibleDash} ${circumference}`}
              strokeDashoffset={dashOffset}
              className="transition-all duration-150 cursor-pointer"
              opacity={hoveredMethod && !isHovered ? 0.4 : 1}
              onMouseEnter={() => onHover(item.method)}
              onMouseLeave={() => onHover(null)}
            >
              <title>{`${item.label}: ${formatCurrencyMinor(
                item.netVerifiedMinor,
                currency
              )} (${item.percentage.toFixed(1)}%) · ${item.transactionCount} txn${
                item.transactionCount === 1 ? '' : 's'
              }`}</title>
            </circle>
          );
        })}
      </svg>

      {/* Center readout */}
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
        {hoveredItem ? (
          <>
            <span className="text-[10px] uppercase tracking-wider text-[#9CA3AF] truncate max-w-[96px]">
              {hoveredItem.label}
            </span>
            <span className="text-sm font-bold text-white font-mono tabular-nums mt-0.5">
              {formatCompactMoney(hoveredItem.netVerifiedMinor, currency)}
            </span>
            <span className="text-[10px] text-[#10B981] font-mono tabular-nums">
              {hoveredItem.percentage.toFixed(1)}% · {hoveredItem.transactionCount}
            </span>
          </>
        ) : (
          <>
            <span className="text-[10px] uppercase tracking-wider text-[#9CA3AF]">
              Net Verified
            </span>
            <span className="text-sm font-bold text-white font-mono tabular-nums mt-0.5">
              {formatCompactMoney(netTotalMinor, currency)}
            </span>
            <span className="text-[10px] text-[#6B7280] font-mono tabular-nums">
              {totalTxns} txn{totalTxns === 1 ? '' : 's'}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
