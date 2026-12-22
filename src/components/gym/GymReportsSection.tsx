import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Building2,
  Calendar,
  Download,
  Filter,
  LifeBuoy,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { GymBranch, ReportsPackConfig } from '../../types/saas';
import type {
  AnalyticsGranularity,
  DashboardDateRangePreset,
  GymDashboardAnalyticsBundle,
} from '../../services/calculations/dashboardAnalyticsCalculations';
import type { GymRevenueSummary } from '../../services/calculations/revenueCalculations';
import type { GymAttendanceAnalytics } from '../../services/calculations/attendanceCalculations';
import type { RetentionMetrics } from '../../services/calculations/retentionCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';
import { apiFetch, ApiError, getAuthToken, resolveApiUrl } from '../../utils/apiClient';
import {
  AttendanceAnalyticsChart,
  MembershipDistributionDonut,
  MembershipGrowthChart,
  PaymentOverviewChart,
  RevenueTrendChart,
} from './DashboardCharts';

interface GymReportsResponse {
  period: 'daily' | 'weekly' | 'monthly';
  todayIso: string;
  startIso: string;
  endIso: string;
  currency: string;
  branches: GymBranch[];
  filters: {
    range: DashboardDateRangePreset;
    startDate: string;
    endDate: string;
    month: string | null;
    branchId: string;
    memberStatus: string;
    paymentStatus: string;
    revenueGranularity: AnalyticsGranularity;
    attendanceGranularity: AnalyticsGranularity;
    growthGranularity: AnalyticsGranularity;
  };
  summary: {
    totalMembers: number;
    activeMembers: number;
    newMembers: number;
    renewals: number;
    totalVisits: number;
    uniqueVisitors: number;
  };
  revenue: GymRevenueSummary;
  attendance: GymAttendanceAnalytics;
  retention: RetentionMetrics;
  analytics: GymDashboardAnalyticsBundle;
}

interface GymReportsSectionProps {
  gymId: string;
  gymName?: string;
  entitlementsLoaded: boolean;
  reportsEntitled: boolean;
  canExport?: boolean;
  reportsPackConfig?: ReportsPackConfig | null;
  onNavigateSupport?: () => void;
  onNavigateSubscription?: () => void;
}

const RANGE_PRESETS: Array<{ value: DashboardDateRangePreset; label: string }> = [
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '3m', label: '3M' },
  { value: '6m', label: '6M' },
  { value: '12m', label: '12M' },
  { value: 'custom', label: 'Custom' },
];

export function GymReportsSection({
  gymId,
  gymName,
  entitlementsLoaded,
  reportsEntitled,
  canExport = true,
  reportsPackConfig,
  onNavigateSupport,
  onNavigateSubscription,
}: GymReportsSectionProps) {
  const [range, setRange] = useState<DashboardDateRangePreset>('30d');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [selectedMonth, setSelectedMonth] = useState('');
  const [branchId, setBranchId] = useState('ALL');
  const [memberStatus, setMemberStatus] = useState('ALL');
  const [paymentStatus, setPaymentStatus] = useState('ALL');
  const [revenueGranularity, setRevenueGranularity] =
    useState<AnalyticsGranularity>('daily');
  const [attendanceGranularity, setAttendanceGranularity] =
    useState<AnalyticsGranularity>('daily');
  const [growthGranularity, setGrowthGranularity] =
    useState<AnalyticsGranularity>('daily');

  const [data, setData] = useState<GymReportsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [backendLocked, setBackendLocked] = useState(false);
  const [exportingType, setExportingType] = useState<string | null>(null);
  const [exportError, setExportError] = useState('');

  // Reset filters when active gym changes
  useEffect(() => {
    setData(null);
    setBranchId('ALL');
    setBackendLocked(false);
    setError('');
    setExportError('');
  }, [gymId]);

  const buildQueryParams = useCallback(() => {
    const qs = new URLSearchParams();
    if (selectedMonth) {
      qs.set('month', selectedMonth);
    } else {
      qs.set('range', range);
      if (range === 'custom' && customStart && customEnd) {
        qs.set('startDate', customStart);
        qs.set('endDate', customEnd);
      }
    }
    if (branchId && branchId !== 'ALL') qs.set('branchId', branchId);
    if (memberStatus && memberStatus !== 'ALL')
      qs.set('memberStatus', memberStatus);
    if (paymentStatus && paymentStatus !== 'ALL')
      qs.set('paymentStatus', paymentStatus);
    qs.set('revenueGranularity', revenueGranularity);
    qs.set('attendanceGranularity', attendanceGranularity);
    qs.set('growthGranularity', growthGranularity);
    return qs;
  }, [
    selectedMonth,
    range,
    customStart,
    customEnd,
    branchId,
    memberStatus,
    paymentStatus,
    revenueGranularity,
    attendanceGranularity,
    growthGranularity,
  ]);

  const loadReports = useCallback(async () => {
    if (!entitlementsLoaded || !reportsEntitled) return;
    setLoading(true);
    setError('');
    setBackendLocked(false);
    try {
      const qs = buildQueryParams();
      const res = await apiFetch<GymReportsResponse>(
        `/api/gym/${encodeURIComponent(gymId)}/reports?${qs.toString()}`
      );
      setData(res);
      if (!customStart && res.startIso) setCustomStart(res.startIso);
      if (!customEnd && res.endIso) setCustomEnd(res.endIso);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setBackendLocked(true);
        setData(null);
      } else {
        setError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load reports for this gym.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [entitlementsLoaded, reportsEntitled, gymId, buildQueryParams, customStart, customEnd]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handleRangeChange = (next: DashboardDateRangePreset) => {
    setSelectedMonth('');
    setRange(next);
    if (next === '7d' || next === '30d') {
      setRevenueGranularity('daily');
      setAttendanceGranularity('daily');
      setGrowthGranularity('daily');
    } else if (next === '3m') {
      setRevenueGranularity('weekly');
      setAttendanceGranularity('weekly');
      setGrowthGranularity('weekly');
    } else if (next === '6m' || next === '12m') {
      setRevenueGranularity('monthly');
      setAttendanceGranularity('monthly');
      setGrowthGranularity('monthly');
    }
  };

  const handleExportCsv = async (
    reportType: 'revenue' | 'payments' | 'attendance' | 'members'
  ) => {
    setExportingType(reportType);
    setExportError('');
    try {
      const qs = buildQueryParams();
      qs.set('reportType', reportType);
      const token = getAuthToken();
      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(
        resolveApiUrl(
          `/api/gym/${encodeURIComponent(gymId)}/reports/export.csv?${qs.toString()}`
        ),
        {
          method: 'GET',
          headers,
          credentials: 'include',
        }
      );

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || 'Export failed.');
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gymflow-${reportType}-report-${gymId}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Unable to export CSV.'
      );
    } finally {
      setExportingType(null);
    }
  };

  // Do not render charts or make unauthorized requests while entitlements are still loading
  if (!entitlementsLoaded) {
    return (
      <div className="bg-[#111315] border border-[#1E2328] rounded-xl p-10 flex items-center justify-center">
        <Loader2 className="w-5 h-5 text-[#10B981] animate-spin" />
      </div>
    );
  }

  // Locked Reports Screen — never renders charts or loads report data when Reports Pack is disabled
  if (!reportsEntitled || backendLocked) {
    const hasAdminPrice =
      reportsPackConfig &&
      reportsPackConfig.priceMinor !== null &&
      reportsPackConfig.priceMinor >= 0;

    return (
      <div className="max-w-2xl mx-auto py-6">
        <div className="bg-[#111315] border border-[#1E2328] rounded-2xl p-6 sm:p-8 space-y-5">
          <div className="flex items-start gap-4">
            <div className="w-11 h-11 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5 text-[#F59E0B]" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-semibold text-white">
                Reports Pack is not enabled for {gymName || 'this gym'}
              </h1>
              <p className="text-sm text-[#9CA3AF] leading-relaxed">
                Reports &amp; Analytics is an optional paid feature pack
                controlled per gym by the GymFlow Admin team. It unlocks
                interactive Revenue, Attendance, Membership Growth, Membership
                Status, and Payment charts along with filtered CSV exports.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="bg-[#0B0D0F] border border-[#1E2328] rounded-xl p-3.5 space-y-1">
              <p className="text-xs font-medium text-white">
                Historical Data Preserved
              </p>
              <p className="text-xs text-[#9CA3AF]">
                All member, payment, and attendance records continue to be
                recorded normally. When Reports is enabled, your full
                historical analytics become available immediately.
              </p>
            </div>
            <div className="bg-[#0B0D0F] border border-[#1E2328] rounded-xl p-3.5 space-y-1">
              <p className="text-xs font-medium text-white">
                How to Enable Reports
              </p>
              <p className="text-xs text-[#9CA3AF]">
                {hasAdminPrice ? (
                  <>
                    Optional Reports Pack:{' '}
                    <span className="text-[#10B981] font-mono font-semibold">
                      {formatCurrencyMinor(
                        reportsPackConfig!.priceMinor!,
                        reportsPackConfig!.currency || 'INR'
                      )}
                    </span>
                    .{' '}
                  </>
                ) : null}
                {reportsPackConfig?.billingNote
                  ? reportsPackConfig.billingNote
                  : 'Contact GymFlow Support or upgrade your subscription plan to activate Reports for this gym.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#1E2328]">
            {onNavigateSupport && (
              <button
                type="button"
                onClick={onNavigateSupport}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#10B981] text-[#051B11] text-sm font-semibold hover:bg-[#059669] transition-colors cursor-pointer"
              >
                <LifeBuoy className="w-4 h-4" />
                Request Reports Pack via Support
              </button>
            )}
            {onNavigateSubscription && (
              <button
                type="button"
                onClick={onNavigateSubscription}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#181B1F] border border-[#2C313A] text-sm font-medium text-white hover:border-[#10B981] transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-[#10B981]" />
                View Subscription Plan
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const currency = data?.currency || 'INR';

  return (
    <div className="space-y-4">
      {/* Header + Export Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-[#111315] border border-[#1E2328] rounded-xl px-4 py-3.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#10B981]/10 border border-[#10B981]/25 flex items-center justify-center shrink-0">
            <BarChart3 className="w-4 h-4 text-[#10B981]" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-white tracking-tight">
              Reports &amp; Analytics
            </h1>
            <p className="text-xs text-[#9CA3AF] truncate">
              {data
                ? `${formatDisplayDate(data.startIso)} – ${formatDisplayDate(data.endIso)} · Scoped to ${gymName || 'selected gym'}`
                : 'Revenue, attendance, membership growth, and payment reports'}
            </p>
          </div>
        </div>

        {canExport && (
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'revenue', label: 'Revenue CSV' },
                { id: 'payments', label: 'Payments CSV' },
                { id: 'attendance', label: 'Attendance CSV' },
                { id: 'members', label: 'Members CSV' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                disabled={exportingType !== null || loading}
                onClick={() => void handleExportCsv(btn.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#181B1F] border border-[#2C313A] text-xs font-medium text-[#E5E7EB] hover:border-[#10B981] hover:text-white disabled:opacity-50 transition-colors cursor-pointer"
              >
                {exportingType === btn.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#10B981]" />
                ) : (
                  <Download className="w-3.5 h-3.5 text-[#10B981]" />
                )}
                {btn.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Filter Bar */}
      <div className="bg-[#111315] border border-[#1E2328] rounded-xl px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center bg-[#0B0D0F] border border-[#1E2328] rounded-lg p-0.5">
              {RANGE_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => handleRangeChange(preset.value)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    !selectedMonth && range === preset.value
                      ? 'bg-[#10B981] text-[#051B11] font-semibold'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {range === 'custom' && !selectedMonth && (
              <div className="flex items-center gap-1.5 bg-[#0B0D0F] border border-[#1E2328] rounded-lg px-2 py-1">
                <Calendar className="w-3.5 h-3.5 text-[#6B7280]" />
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  aria-label="Report start date"
                  className="bg-transparent text-xs text-white font-mono focus:outline-none"
                />
                <span className="text-[#6B7280] text-xs">–</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  aria-label="Report end date"
                  className="bg-transparent text-xs text-white font-mono focus:outline-none"
                />
              </div>
            )}

            {/* Month selector */}
            <div className="flex items-center gap-1.5 bg-[#0B0D0F] border border-[#1E2328] rounded-lg px-2.5 py-1">
              <span className="text-[11px] text-[#6B7280]">Month:</span>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                aria-label="Filter report by month"
                className="bg-transparent text-xs text-white font-mono focus:outline-none"
              />
              {selectedMonth && (
                <button
                  type="button"
                  onClick={() => setSelectedMonth('')}
                  className="text-[11px] text-[#9CA3AF] hover:text-white ml-1 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Filter className="w-3.5 h-3.5 text-[#6B7280] hidden sm:block" />

            {data && data.branches.length > 1 && (
              <div className="inline-flex items-center gap-1.5 bg-[#0B0D0F] border border-[#1E2328] rounded-lg px-2 py-1">
                <Building2 className="w-3.5 h-3.5 text-[#6B7280]" />
                <select
                  value={branchId}
                  onChange={(e) => setBranchId(e.target.value)}
                  aria-label="Filter by branch"
                  className="bg-transparent text-xs text-white focus:outline-none"
                >
                  <option value="ALL" className="bg-[#111315]">
                    All Branches
                  </option>
                  {data.branches.map((b) => (
                    <option key={b.id} value={b.id} className="bg-[#111315]">
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <select
              value={memberStatus}
              onChange={(e) => setMemberStatus(e.target.value)}
              aria-label="Filter by membership status"
              className="bg-[#0B0D0F] border border-[#1E2328] rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-[#10B981]"
            >
              <option value="ALL" className="bg-[#111315]">
                All Member Statuses
              </option>
              <option value="ACTIVE" className="bg-[#111315]">
                Active Members
              </option>
              <option value="EXPIRING_SOON" className="bg-[#111315]">
                Expiring in 7d
              </option>
              <option value="EXPIRED" className="bg-[#111315]">
                Expired
              </option>
              <option value="FROZEN" className="bg-[#111315]">
                Frozen
              </option>
              <option value="INACTIVE" className="bg-[#111315]">
                Inactive
              </option>
            </select>

            <select
              value={paymentStatus}
              onChange={(e) => setPaymentStatus(e.target.value)}
              aria-label="Filter by payment status"
              className="bg-[#0B0D0F] border border-[#1E2328] rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-[#10B981]"
            >
              <option value="ALL" className="bg-[#111315]">
                All Payment Statuses
              </option>
              <option value="PAID" className="bg-[#111315]">
                Paid
              </option>
              <option value="PENDING" className="bg-[#111315]">
                Pending
              </option>
              <option value="FAILED" className="bg-[#111315]">
                Failed
              </option>
              <option value="REFUNDED" className="bg-[#111315]">
                Refunded
              </option>
            </select>
          </div>
        </div>
      </div>

      {/* Errors */}
      {(error || exportError) && (
        <div className="bg-[#F43F5E]/10 border border-[#F43F5E]/30 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#FDA4AF]">
            <AlertCircle className="w-4 h-4 text-[#F43F5E] shrink-0" />
            <span>{error || exportError}</span>
          </div>
          {error && (
            <button
              type="button"
              onClick={() => void loadReports()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#181B1F] border border-[#2C313A] text-xs text-white hover:border-[#10B981] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      {loading && !data ? (
        <div className="bg-[#111315] border border-[#1E2328] rounded-xl p-12 flex items-center justify-center">
          <Loader2 className="w-5 h-5 text-[#10B981] animate-spin" />
        </div>
      ) : data ? (
        <>
          {/* Compact Period KPI Strip */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            {[
              {
                label: 'Net Collected',
                value: formatCurrencyMinor(
                  data.revenue.netCashCollectedMinor,
                  currency
                ),
                sub: `Gross ${formatCurrencyMinor(data.revenue.grossCashCollectedMinor, currency)}`,
                accent: 'text-[#10B981]',
              },
              {
                label: 'Outstanding Dues',
                value: formatCurrencyMinor(
                  data.revenue.outstandingBalanceMinor,
                  currency
                ),
                sub:
                  data.revenue.refundsMinor > 0
                    ? `Refunds ${formatCurrencyMinor(data.revenue.refundsMinor, currency)}`
                    : 'Open invoices',
                accent:
                  data.revenue.outstandingBalanceMinor > 0
                    ? 'text-[#F59E0B]'
                    : 'text-white',
              },
              {
                label: 'Active Members',
                value: String(data.summary.activeMembers),
                sub: `${data.summary.totalMembers} matched`,
                accent: 'text-white',
              },
              {
                label: 'New Joins',
                value: String(data.summary.newMembers),
                sub: `${data.summary.renewals} renewals`,
                accent: 'text-[#38BDF8]',
              },
              {
                label: 'Total Visits',
                value: String(data.summary.totalVisits),
                sub: `${data.summary.uniqueVisitors} unique visitors`,
                accent: 'text-white',
              },
              {
                label: 'Retention Rate',
                value: `${data.retention.cohortRetentionRatePercent}%`,
                sub: `${data.retention.memberChurnRatePercent}% churn`,
                accent: 'text-[#10B981]',
              },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="bg-[#111315] border border-[#1E2328] rounded-xl px-3.5 py-3"
              >
                <p className="text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]">
                  {kpi.label}
                </p>
                <p
                  className={`text-lg font-bold font-mono tabular-nums mt-1 ${kpi.accent}`}
                >
                  {kpi.value}
                </p>
                <p className="text-[11px] text-[#6B7280] mt-0.5 truncate">
                  {kpi.sub}
                </p>
              </div>
            ))}
          </div>

          {/* Interactive Charts Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-8 min-w-0">
              <RevenueTrendChart
                data={data.analytics.revenueTrend}
                currency={currency}
                loading={loading}
                onGranularityChange={setRevenueGranularity}
              />
            </div>
            <div className="lg:col-span-4 min-w-0">
              <MembershipDistributionDonut
                data={data.analytics.membershipDistribution}
              />
            </div>
            <div className="lg:col-span-7 min-w-0">
              <AttendanceAnalyticsChart
                data={data.analytics.attendanceTrend}
                peakHoursLabel={
                  data.attendance.peakHours.length > 0
                    ? data.attendance.peakHours.map((p) => p.label).join(', ')
                    : '—'
                }
                loading={loading}
                onGranularityChange={setAttendanceGranularity}
              />
            </div>
            <div className="lg:col-span-5 min-w-0">
              <PaymentOverviewChart
                data={data.analytics.paymentOverview}
                currency={currency}
              />
            </div>
            <div className="lg:col-span-12 min-w-0">
              <MembershipGrowthChart data={data.analytics.membershipGrowth} />
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
