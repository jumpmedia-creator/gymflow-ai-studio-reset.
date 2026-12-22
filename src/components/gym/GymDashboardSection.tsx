import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bell,
  Building2,
  Cake,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  History,
  MessageCircle,
  Play,
  QrCode,
  Send,
  ShieldAlert,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  AuditLogEntry,
  DirectWhatsAppMessageType,
  GymBranch,
  GymRecord,
  NotificationItem,
  WhatsAppBirthdayHistoryItem,
  WhatsAppBirthdayMemberItem,
} from '../../types/saas';
import type { GymRevenueSummary } from '../../services/calculations/revenueCalculations';
import type {
  GymAttendanceAnalytics,
  MemberInactivityReportItem,
} from '../../services/calculations/attendanceCalculations';
import type { RetentionMetrics } from '../../services/calculations/retentionCalculations';
import type {
  AnalyticsGranularity,
  DashboardDateRangePreset,
  GymDashboardAnalyticsBundle,
} from '../../services/calculations/dashboardAnalyticsCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';
import { apiFetch, ApiError } from '../../utils/apiClient';
import {
  buildWhatsAppChatUrl,
  DEFAULT_BIRTHDAY_WISH_TEMPLATE,
  renderBirthdayWishMessage,
  WHATSAPP_CREDITS_PER_MESSAGE,
} from '../../utils/whatsappMessageUtils';
import {
  AttendanceAnalyticsChart,
  AttendancePerformanceChart,
  MembershipDistributionDonut,
  MembershipGrowthChart,
  PaymentOverviewChart,
  RevenueTrendChart,
} from './DashboardCharts';
import { DirectWhatsAppModal } from './DirectWhatsAppModal';
import { WhatsAppAccountConfirmModal } from './WhatsAppAccountConfirmModal';

export interface ExpiringSoonMemberItem {
  membershipId: string;
  memberId: string;
  memberName: string;
  memberCode: string;
  planId: string;
  planName: string;
  endDate: string;
  daysRemaining: number;
  outstandingMinor: number;
  planPriceMinor: number;
}

export interface DashboardFilterState {
  range: DashboardDateRangePreset;
  startDate: string;
  endDate: string;
  branchId: string;
  revenueGranularity: AnalyticsGranularity | null;
  attendanceGranularity: AnalyticsGranularity | null;
}

export interface TodayCheckInItem {
  id: string;
  memberId: string;
  memberName: string;
  memberCode: string;
  checkInDate: string;
  checkInTime: string;
  method: 'QR_KIOSK' | 'MANUAL_STAFF' | 'MANUAL_OVERRIDE';
  status: 'SUCCESS';
}

export interface GymDashboardData {
  gym: GymRecord;
  todayIso: string;
  branches?: GymBranch[];
  filters?: {
    range: DashboardDateRangePreset;
    startDate: string;
    endDate: string;
    branchId: string;
    revenueGranularity: AnalyticsGranularity;
    attendanceGranularity: AnalyticsGranularity;
    growthGranularity: AnalyticsGranularity;
  };
  kpis: {
    totalMembers: number;
    activeMembers: number;
    inactiveAccounts: number;
    inactiveMembersCount?: number;
    membersWithoutActiveMembership: number;
    expiredMembers: number;
    frozenMembers: number;
    frozenPaymentRequiredCount?: number;
    expiringSoonCount?: number;
    newMembersThisMonth: number;
    todayCheckIns: number;
    uniqueVisitorsToday: number;
    monthlyRevenueMinor?: number;
    outstandingDuesMinor?: number;
  };
  analytics?: GymDashboardAnalyticsBundle | null;
  expiringSoon?: ExpiringSoonMemberItem[];
  todayCheckInsList?: TodayCheckInItem[];
  revenue: GymRevenueSummary;
  attendanceAnalytics: GymAttendanceAnalytics;
  retention: RetentionMetrics;
  renewalsDue: {
    in7Days: number;
    in15Days: number;
    in30Days: number;
    expired: number;
    upcomingList: Array<{
      membershipId: string;
      memberId: string;
      memberName: string;
      memberCode: string;
      planId?: string;
      planName: string;
      endDate: string;
      daysRemaining: number;
    }>;
  };
  inactivitySummary: {
    neverAttended: MemberInactivityReportItem[];
    inactive7Days: MemberInactivityReportItem[];
  };
  notifications: NotificationItem[];
  recentAuditLogs: AuditLogEntry[];
  todayBirthdays?: WhatsAppBirthdayMemberItem[];
  birthdayHistory?: WhatsAppBirthdayHistoryItem[];
  whatsappEntitled?: boolean;
  whatsappProviderConfigured?: boolean;
  whatsappBalanceCredits?: number;
}

interface GymDashboardSectionProps {
  data: GymDashboardData;
  filters: DashboardFilterState;
  refreshing?: boolean;
  canRunAutomation: boolean;
  onFiltersChange: (next: DashboardFilterState) => void;
  onRefresh: () => Promise<void>;
  onQuickRenewMember?: (memberId: string) => void;
  onViewMemberDetails?: (memberId: string) => void;
}

const DATE_PRESETS: Array<{
  value: DashboardDateRangePreset;
  label: string;
  title: string;
}> = [
  { value: '7d', label: '7D', title: 'Last 7 days' },
  { value: '14d', label: '14D', title: 'Last 14 days' },
  { value: '30d', label: '30D', title: 'Last 30 days' },
  { value: '3m', label: '3M', title: 'Last 3 months' },
  { value: '6m', label: '6M', title: 'Last 6 months' },
  { value: '12m', label: '12M', title: 'Last 12 months' },
  { value: 'custom', label: 'Custom', title: 'Custom date range' },
];

export function GymDashboardSection({
  data,
  filters,
  refreshing = false,
  canRunAutomation,
  onFiltersChange,
  onRefresh,
  onQuickRenewMember,
  onViewMemberDetails,
}: GymDashboardSectionProps) {
  const [automationMsg, setAutomationMsg] = useState<string | null>(null);
  const [runningAuto, setRunningAuto] = useState(false);
  const [customStart, setCustomStart] = useState(
    filters.startDate || data.filters?.startDate || data.todayIso
  );
  const [customEnd, setCustomEnd] = useState(
    filters.endDate || data.filters?.endDate || data.todayIso
  );
  const [customError, setCustomError] = useState<string | null>(null);
  const [showCustomInputs, setShowCustomInputs] = useState(
    filters.range === 'custom'
  );
  const [birthdayComposerTarget, setBirthdayComposerTarget] =
    useState<WhatsAppBirthdayMemberItem | null>(null);
  const [birthdayMessageDraft, setBirthdayMessageDraft] = useState('');
  const [sendingBirthdayId, setSendingBirthdayId] = useState<string | null>(null);
  const [birthdayNotice, setBirthdayNotice] = useState<string | null>(null);
  const [birthdayError, setBirthdayError] = useState<string | null>(null);
  const [showBirthdayHistory, setShowBirthdayHistory] = useState(false);
  const [directWhatsAppTarget, setDirectWhatsAppTarget] = useState<{
    memberId: string;
    initialMessageType: DirectWhatsAppMessageType;
  } | null>(null);
  const [pendingBirthdayWaLaunch, setPendingBirthdayWaLaunch] = useState<{
    url: string;
    memberName: string;
    phone: string;
  } | null>(null);
  const hiddenBirthdayWaAnchorRef = useRef<HTMLAnchorElement | null>(null);

  const handleConfirmBirthdayWaLaunch = () => {
    if (!pendingBirthdayWaLaunch) return;
    const { url } = pendingBirthdayWaLaunch;
    setPendingBirthdayWaLaunch(null);
    if (!url.startsWith('https://wa.me/') && !url.startsWith('https://web.whatsapp.com/')) {
      return;
    }
    const anchor = hiddenBirthdayWaAnchorRef.current;
    if (anchor) {
      anchor.href = url;
      anchor.click();
    }
  };

  useEffect(() => {
    if (data.filters?.startDate && filters.range !== 'custom') {
      setCustomStart(data.filters.startDate);
    }
    if (data.filters?.endDate && filters.range !== 'custom') {
      setCustomEnd(data.filters.endDate);
    }
  }, [data.filters?.startDate, data.filters?.endDate, filters.range]);

  const currency = data.gym.settings.currency || 'INR';
  const branches = data.branches ?? data.gym.branches ?? [];

  const inactiveMembersCount =
    data.kpis.inactiveMembersCount ??
    data.inactivitySummary.neverAttended.length +
      data.inactivitySummary.inactive7Days.length;

  const expiringSoonCount =
    data.kpis.expiringSoonCount ?? (data.expiringSoon ?? []).length;

  const handlePresetSelect = (preset: DashboardDateRangePreset) => {
    setCustomError(null);
    if (preset === 'custom') {
      setShowCustomInputs(true);
      return;
    }
    setShowCustomInputs(false);
    onFiltersChange({
      ...filters,
      range: preset,
      revenueGranularity: null,
      attendanceGranularity: null,
    });
  };

  const handleApplyCustomRange = () => {
    if (!customStart || !customEnd) {
      setCustomError('Select both start and end dates.');
      return;
    }
    if (customStart > customEnd) {
      setCustomError('Start date cannot be after end date.');
      return;
    }
    setCustomError(null);
    onFiltersChange({
      ...filters,
      range: 'custom',
      startDate: customStart,
      endDate: customEnd,
      revenueGranularity: null,
      attendanceGranularity: null,
    });
  };

  const handleRunExpirations = async () => {
    setRunningAuto(true);
    setAutomationMsg(null);
    try {
      const res = await apiFetch<{
        expiring7Days: number;
        expiredCount: number;
        notificationsCreated: number;
      }>(`/api/gym/${data.gym.id}/automation/run-expirations`, { method: 'POST' });
      setAutomationMsg(
        `Checked expirations: ${res.expiring7Days} due in 7d · ${res.expiredCount} expired · ${res.notificationsCreated} new notifications dispatched.`
      );
      await onRefresh();
    } catch (err) {
      setAutomationMsg(
        err instanceof ApiError ? err.message : 'Unable to run automation.'
      );
    } finally {
      setRunningAuto(false);
    }
  };

  const todayBirthdays = data.todayBirthdays ?? [];
  const birthdayHistory = data.birthdayHistory ?? [];
  const unsentTodayBirthdays = todayBirthdays.filter(
    (b) => b.birthdayWishStatus !== 'SENT'
  );
  const sentTodayBirthdays = todayBirthdays.filter(
    (b) => b.birthdayWishStatus === 'SENT'
  );

  const openBirthdayComposer = (member: WhatsAppBirthdayMemberItem) => {
    setBirthdayError(null);
    setBirthdayNotice(null);
    setBirthdayComposerTarget(member);
    setBirthdayMessageDraft(
      renderBirthdayWishMessage(DEFAULT_BIRTHDAY_WISH_TEMPLATE, {
        memberName: member.memberName,
        gymName: data.gym.name,
      })
    );
  };

  const handleSendBirthdayWish = async () => {
    if (!birthdayComposerTarget || sendingBirthdayId) return;
    const target = birthdayComposerTarget;
    const trimmedMessage = birthdayMessageDraft.trim();
    if (!trimmedMessage) {
      setBirthdayError('Please enter a birthday message before sending.');
      return;
    }
    setSendingBirthdayId(target.memberId);
    setBirthdayError(null);
    setBirthdayNotice(null);
    try {
      const idempotencyKey = `bday-dash-${target.memberId}-${target.birthdayYear}-${Date.now()}`;
      const res = await apiFetch<{
        providerConfigured: boolean;
        sentCount: number;
        failedCount: number;
        notConfiguredCount: number;
        creditsDeducted: number;
      }>(`/api/gym/${data.gym.id}/whatsapp/manual/send`, {
        method: 'POST',
        body: {
          memberIds: [target.memberId],
          messageType: 'BIRTHDAY_WISH',
          customBirthdayMessage: trimmedMessage,
          confirmed: true,
          idempotencyKey,
        },
      });
      await onRefresh();
      if (!res.providerConfigured && res.notConfiguredCount > 0) {
        setBirthdayNotice(
          `Logged birthday wish for ${target.memberName} as NOT_CONFIGURED because WhatsApp Business API is not configured on the server (0 credits deducted). You can still use Open WhatsApp Chat.`
        );
        setBirthdayComposerTarget(null);
      } else if (res.sentCount > 0) {
        setBirthdayNotice(
          `Birthday wish sent to ${target.memberName} (${res.creditsDeducted} credit${res.creditsDeducted === 1 ? '' : 's'} deducted).`
        );
        setBirthdayComposerTarget(null);
      } else {
        setBirthdayError(
          `Delivery failed for ${target.memberName}. You can retry sending or use Open WhatsApp Chat.`
        );
      }
    } catch (err) {
      setBirthdayError(
        err instanceof ApiError ? err.message : 'Unable to send birthday wish.'
      );
    } finally {
      setSendingBirthdayId(null);
    }
  };

  const inactivityAlerts = [
    ...data.inactivitySummary.neverAttended,
    ...data.inactivitySummary.inactive7Days,
  ].slice(0, 4);

  const activeRangeSummary = data.filters
    ? `${formatDisplayDate(data.filters.startDate)} – ${formatDisplayDate(data.filters.endDate)}`
    : null;

  const trend14Days =
    data.attendanceAnalytics.dailyTrend14d &&
    data.attendanceAnalytics.dailyTrend14d.length > 0
      ? data.attendanceAnalytics.dailyTrend14d
      : data.attendanceAnalytics.dailyTrend;
  const trend14TotalVisits = trend14Days.reduce(
    (sum, item) => sum + item.visits,
    0
  );
  const trend14MaxVisits = Math.max(
    1,
    ...trend14Days.map((item) => item.visits)
  );
  const trend14AvgVisits =
    trend14Days.length > 0
      ? Number((trend14TotalVisits / trend14Days.length).toFixed(1))
      : 0;

  const todayCheckInsList = data.todayCheckInsList ?? [];

  const totalMembers = data.kpis.totalMembers;
  const healthyActiveCount = Math.max(
    0,
    data.kpis.activeMembers - expiringSoonCount
  );
  const noPlanMembersCount = Math.max(
    0,
    data.kpis.membersWithoutActiveMembership -
      data.kpis.expiredMembers -
      data.kpis.frozenMembers
  );
  const membershipStatusSegments = [
    {
      key: 'active',
      label: 'Active',
      count: healthyActiveCount,
      barClass: 'bg-emerald-500',
      textClass: 'text-emerald-400',
      dotClass: 'bg-emerald-400',
    },
    {
      key: 'expiring',
      label: 'Expiring (7d)',
      count: expiringSoonCount,
      barClass: 'bg-amber-400',
      textClass: 'text-amber-400',
      dotClass: 'bg-amber-400',
    },
    {
      key: 'expired',
      label: 'Expired',
      count: data.kpis.expiredMembers,
      barClass: 'bg-rose-500',
      textClass: 'text-rose-400',
      dotClass: 'bg-rose-400',
    },
    {
      key: 'frozen',
      label: 'Frozen',
      count: data.kpis.frozenMembers,
      barClass: 'bg-sky-400',
      textClass: 'text-sky-400',
      dotClass: 'bg-sky-400',
    },
    {
      key: 'no_plan',
      label: 'No Active Plan',
      count: noPlanMembersCount,
      barClass: 'bg-[#46505A]',
      textClass: 'text-[#9AA3AC]',
      dotClass: 'bg-[#6B747E]',
    },
  ];

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Compact Analytics Filter Toolbar */}
      <section
        data-testid="dashboard-filter-bar"
        aria-label="Dashboard filters"
        className="rounded-2xl bg-[#111315] border border-[#1E2328] px-3.5 py-3 flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <div
              role="group"
              aria-label="Date range"
              className="inline-flex flex-wrap items-center rounded-xl bg-[#0B0D0F] border border-[#1E2328] p-0.5"
            >
              {DATE_PRESETS.map((preset) => {
                const isActive =
                  preset.value === 'custom'
                    ? showCustomInputs || filters.range === 'custom'
                    : !showCustomInputs && filters.range === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    title={preset.title}
                    aria-pressed={isActive}
                    data-testid={`dashboard-range-${preset.value}`}
                    onClick={() => handlePresetSelect(preset.value)}
                    className={`min-h-[32px] px-2.5 sm:px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-inset ring-emerald-500/30'
                        : 'text-[#848D95] hover:text-[#E5EAE8]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {activeRangeSummary && (
              <span
                data-testid="dashboard-active-date-range"
                className="text-xs font-mono text-[#7E8790] inline-flex items-center gap-1.5"
              >
                <Calendar className="w-3.5 h-3.5 text-[#5E6770]" aria-hidden="true" />
                <span>{activeRangeSummary}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {branches.length > 1 && (
              <label className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B0D0F] border border-[#1E2328] px-2.5 min-h-[36px] text-xs text-[#CFD5DB]">
                <Building2 className="w-3.5 h-3.5 text-[#7E8790]" aria-hidden="true" />
                <span className="sr-only">Filter by branch</span>
                <select
                  data-testid="dashboard-branch-filter"
                  aria-label="Filter by branch"
                  value={filters.branchId}
                  onChange={(e) =>
                    onFiltersChange({
                      ...filters,
                      branchId: e.target.value,
                    })
                  }
                  className="bg-transparent text-xs font-medium text-[#F5F7F6] focus:outline-none cursor-pointer pr-1"
                >
                  <option value="ALL" className="bg-[#111315]">
                    All Branches
                  </option>
                  {branches.map((branch) => (
                    <option
                      key={branch.id}
                      value={branch.id}
                      className="bg-[#111315]"
                    >
                      {branch.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {canRunAutomation && (
              <button
                type="button"
                disabled={runningAuto}
                data-testid="dashboard-run-expirations"
                onClick={() => void handleRunExpirations()}
                className="min-h-[36px] px-3 rounded-xl bg-[#161B20] hover:bg-[#1E252C] border border-[#262D34] text-xs font-semibold text-emerald-400 inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors disabled:opacity-50"
              >
                <Play className="w-3 h-3" aria-hidden="true" />
                <span>{runningAuto ? 'Checking...' : 'Run Expiration Check'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Custom Date Range Inputs */}
        {showCustomInputs && (
          <div
            data-testid="dashboard-custom-range-panel"
            className="pt-2.5 border-t border-[#1A1F24] flex flex-wrap items-end gap-2.5"
          >
            <label className="flex flex-col gap-1 text-[11px] text-[#848D95]">
              <span>Start date</span>
              <input
                type="date"
                data-testid="dashboard-custom-start"
                value={customStart}
                max={data.todayIso}
                onChange={(e) => setCustomStart(e.target.value)}
                className="min-h-[36px] px-2.5 rounded-lg bg-[#0B0D0F] border border-[#242A30] text-xs font-mono text-[#F5F7F6] focus:outline-none focus:border-emerald-500/60"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[#848D95]">
              <span>End date</span>
              <input
                type="date"
                data-testid="dashboard-custom-end"
                value={customEnd}
                max={data.todayIso}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="min-h-[36px] px-2.5 rounded-lg bg-[#0B0D0F] border border-[#242A30] text-xs font-mono text-[#F5F7F6] focus:outline-none focus:border-emerald-500/60"
              />
            </label>
            <button
              type="button"
              data-testid="dashboard-custom-apply"
              onClick={handleApplyCustomRange}
              disabled={refreshing}
              className="min-h-[36px] px-3.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold cursor-pointer transition-colors disabled:opacity-50"
            >
              Apply Range
            </button>
            {customError && (
              <p
                data-testid="dashboard-custom-error"
                className="text-xs text-rose-400 self-center"
              >
                {customError}
              </p>
            )}
          </div>
        )}

        {automationMsg && (
          <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3 py-2">
            {automationMsg}
          </p>
        )}
      </section>

      {/* 6 Compact Actual-Data KPI Cards */}
      <section
        data-testid="dashboard-kpi-grid"
        aria-label="Gym operations KPIs"
        className={`rounded-2xl bg-[#1E2328] border border-[#1E2328] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px overflow-hidden transition-opacity ${
          refreshing ? 'opacity-70' : 'opacity-100'
        }`}
      >
        <div
          data-testid="kpi-active-members"
          className="bg-[#111315] p-3.5 sm:p-4 space-y-1 min-w-0"
        >
          <span className="text-[11px] font-medium text-[#848D95] block truncate">
            Active Members
          </span>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#F5F7F6]">
            {data.kpis.activeMembers}
          </p>
          <p className="text-[11px] text-[#7E8790] font-mono tabular-nums truncate">
            of {data.kpis.totalMembers} total · +{data.kpis.newMembersThisMonth} mo
          </p>
        </div>

        <div
          data-testid="kpi-monthly-revenue"
          className="bg-[#111315] p-3.5 sm:p-4 space-y-1 min-w-0"
        >
          <span className="text-[11px] font-medium text-[#848D95] block truncate">
            Revenue This Month
          </span>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-400 truncate">
            {formatCurrencyMinor(data.revenue.netCashCollectedMinor, currency)}
          </p>
          <p className="text-[11px] text-[#7E8790] font-mono tabular-nums truncate">
            Gross {formatCurrencyMinor(data.revenue.grossCashCollectedMinor, currency)}
            {data.revenue.refundsMinor > 0
              ? ` · -${formatCurrencyMinor(data.revenue.refundsMinor, currency)}`
              : ''}
          </p>
        </div>

        <div
          data-testid="kpi-today-attendance"
          className="bg-[#111315] p-3.5 sm:p-4 space-y-1 min-w-0"
        >
          <span className="text-[11px] font-medium text-[#848D95] block truncate">
            Today’s Attendance
          </span>
          <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#F5F7F6]">
            {data.kpis.todayCheckIns}
          </p>
          <p className="text-[11px] text-[#7E8790] font-mono tabular-nums truncate">
            {data.kpis.uniqueVisitorsToday} unique · {data.attendanceAnalytics.attendanceRatePercent}% rate
          </p>
        </div>

        <div
          data-testid="kpi-inactive-members"
          className="bg-[#111315] p-3.5 sm:p-4 space-y-1 min-w-0"
        >
          <span className="text-[11px] font-medium text-[#848D95] block truncate">
            Inactive Members
          </span>
          <p
            className={`text-xl sm:text-2xl font-bold font-mono tabular-nums ${
              inactiveMembersCount > 0 ? 'text-[#F5F7F6]' : 'text-[#848D95]'
            }`}
          >
            {inactiveMembersCount}
          </p>
          <p className="text-[11px] text-[#7E8790] font-mono tabular-nums truncate">
            {data.inactivitySummary.neverAttended.length} never ·{' '}
            {data.inactivitySummary.inactive7Days.length} 7d+
          </p>
        </div>

        <div
          data-testid="kpi-expiring-7d"
          className="bg-[#111315] p-3.5 sm:p-4 space-y-1 min-w-0"
        >
          <span className="text-[11px] font-medium text-[#848D95] block truncate">
            Expiring in 7 Days
          </span>
          <p
            className={`text-xl sm:text-2xl font-bold font-mono tabular-nums ${
              expiringSoonCount > 0 ? 'text-amber-400' : 'text-[#F5F7F6]'
            }`}
          >
            {expiringSoonCount}
          </p>
          <p className="text-[11px] text-[#7E8790] font-mono tabular-nums truncate">
            15d: {data.renewalsDue.in15Days} · 30d: {data.renewalsDue.in30Days}
          </p>
        </div>

        <div
          data-testid="kpi-outstanding-dues"
          className="bg-[#111315] p-3.5 sm:p-4 space-y-1 min-w-0"
        >
          <span className="text-[11px] font-medium text-[#848D95] block truncate">
            Outstanding Dues
          </span>
          <p
            className={`text-xl sm:text-2xl font-bold font-mono tabular-nums truncate ${
              data.revenue.outstandingBalanceMinor > 0
                ? 'text-rose-400'
                : 'text-[#F5F7F6]'
            }`}
          >
            {formatCurrencyMinor(data.revenue.outstandingBalanceMinor, currency)}
          </p>
          <p className="text-[11px] text-[#7E8790] font-mono tabular-nums truncate">
            Retention {data.retention.cohortRetentionRatePercent}%
          </p>
        </div>
      </section>

      {/* Membership Status Overview */}
      <section
        data-testid="dashboard-membership-status-overview"
        aria-label="Membership status overview"
        className="rounded-2xl bg-[#111315] border border-[#1E2328] p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[#F5F7F6]">
              Membership Status Overview
            </h2>
          </div>
          <span className="text-xs font-mono text-[#848D95]">
            {totalMembers} total · {data.kpis.activeMembers} active ·{' '}
            {data.kpis.newMembersThisMonth} joined this month
          </span>
        </div>

        <div className="h-2.5 w-full rounded-full bg-[#1A1F24] overflow-hidden flex">
          {totalMembers > 0 ? (
            membershipStatusSegments.map((seg) =>
              seg.count > 0 ? (
                <div
                  key={seg.key}
                  style={{ width: `${(seg.count / totalMembers) * 100}%` }}
                  title={`${seg.label}: ${seg.count}`}
                  className={`${seg.barClass} h-full transition-all`}
                />
              ) : null
            )
          ) : (
            <div className="w-full h-full bg-[#1E2328]" />
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {membershipStatusSegments.map((seg) => {
            const pct =
              totalMembers > 0
                ? Math.round((seg.count / totalMembers) * 100)
                : 0;
            return (
              <div
                key={seg.key}
                data-testid={`membership-status-${seg.key}`}
                className="rounded-xl bg-[#0C0E10] border border-[#1C2126] px-3 py-2 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${seg.dotClass}`}
                    aria-hidden="true"
                  />
                  <span className="text-xs text-[#A3ACB5] truncate">
                    {seg.label}
                  </span>
                </div>
                <span
                  className={`text-xs font-mono font-semibold tabular-nums shrink-0 ${seg.textClass}`}
                >
                  {seg.count}{' '}
                  <span className="text-[10px] text-[#6E7780]">({pct}%)</span>
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* 14-Day Attendance Trends + Today's Check-ins */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section
          data-testid="dashboard-14d-attendance-trends"
          aria-label="14-day attendance trends"
          className="lg:col-span-7 rounded-2xl bg-[#111315] border border-[#1E2328] p-4 sm:p-5 flex flex-col justify-between gap-4 min-w-0"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6] inline-flex items-center gap-2">
                <Activity
                  className="w-4 h-4 text-emerald-400 shrink-0"
                  aria-hidden="true"
                />
                <span>14-Day Attendance Trends</span>
              </h2>
              <p className="text-xs text-[#7E8790] mt-0.5">
                Daily successful member check-ins over the past 14 days
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
              <div className="text-right">
                <span className="text-[10px] uppercase tracking-wider text-[#6E7780] block">
                  14d Visits
                </span>
                <span className="font-semibold text-[#F5F7F6]">
                  {trend14TotalVisits}
                </span>
              </div>
              <div className="text-right">
                <span className="text-[10px] uppercase tracking-wider text-[#6E7780] block">
                  Daily Avg
                </span>
                <span className="font-semibold text-emerald-400">
                  {trend14AvgVisits}
                </span>
              </div>
              {data.attendanceAnalytics.peakHours.length > 0 && (
                <div className="text-right">
                  <span className="text-[10px] uppercase tracking-wider text-[#6E7780] block">
                    Peak Hour
                  </span>
                  <span className="font-semibold text-[#CFD5DB]">
                    {data.attendanceAnalytics.peakHours[0].label}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="pt-2">
            <div className="h-40 flex items-end gap-1.5 sm:gap-2 border-b border-[#1E2328] pb-2">
              {trend14Days.map((day, idx) => {
                const heightPct =
                  day.visits > 0
                    ? Math.max(8, Math.round((day.visits / trend14MaxVisits) * 100))
                    : 3;
                const isToday = day.dateIso === data.todayIso;
                const shortDay = day.dateIso.slice(8, 10);
                const showTick = idx === 0 || idx === 6 || idx === trend14Days.length - 1 || idx % 3 === 0;
                return (
                  <div
                    key={day.dateIso}
                    data-testid={`attendance-trend-day-${day.dateIso}`}
                    title={`${formatDisplayDate(day.dateIso)}: ${day.visits} check-in${day.visits === 1 ? '' : 's'} (${day.uniqueVisitors} unique)`}
                    className="flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-1 group"
                  >
                    <span
                      className={`text-[10px] font-mono tabular-nums transition-colors ${
                        day.visits > 0
                          ? isToday
                            ? 'text-emerald-300 font-semibold'
                            : 'text-[#848D95] group-hover:text-[#F5F7F6]'
                          : 'text-transparent group-hover:text-[#5E6770]'
                      }`}
                    >
                      {day.visits}
                    </span>
                    <div className="w-full flex-1 flex items-end">
                      <div
                        style={{ height: `${heightPct}%` }}
                        className={`w-full rounded-t-md transition-all ${
                          day.visits === 0
                            ? 'bg-[#1A1F24]'
                            : isToday
                              ? 'bg-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.35)]'
                              : 'bg-emerald-500/70 group-hover:bg-emerald-400'
                        }`}
                      />
                    </div>
                    <span
                      className={`text-[10px] font-mono tabular-nums ${
                        isToday
                          ? 'text-emerald-400 font-semibold'
                          : showTick
                            ? 'text-[#7E8790]'
                            : 'text-transparent sm:text-[#58616A]'
                      }`}
                    >
                      {isToday ? 'Today' : shortDay}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono text-[#7E8790] pt-2">
              <span>
                {trend14Days[0] ? formatDisplayDate(trend14Days[0].dateIso) : ''}
              </span>
              <span>
                Weekly: {data.attendanceAnalytics.weeklyVisits} · Monthly:{' '}
                {data.attendanceAnalytics.monthlyVisits}
              </span>
              <span>
                {trend14Days[trend14Days.length - 1]
                  ? formatDisplayDate(trend14Days[trend14Days.length - 1].dateIso)
                  : ''}
              </span>
            </div>
          </div>
        </section>

        <section
          data-testid="dashboard-today-checkins"
          aria-label="Today's check-ins"
          className="lg:col-span-5 rounded-2xl bg-[#111315] border border-[#1E2328] overflow-hidden flex flex-col min-w-0"
        >
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#1E2226] flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6] inline-flex items-center gap-2">
              <CheckCircle2
                className="w-4 h-4 text-emerald-400 shrink-0"
                aria-hidden="true"
              />
              <span>Today’s Check-ins</span>
            </h2>
            <span className="text-xs font-mono text-emerald-300">
              {data.kpis.todayCheckIns} check-in
              {data.kpis.todayCheckIns === 1 ? '' : 's'} ·{' '}
              {data.kpis.uniqueVisitorsToday} unique
            </span>
          </div>

          <div className="divide-y divide-[#1A1E22] max-h-64 overflow-y-auto">
            {todayCheckInsList.length === 0 ? (
              <div className="px-4 sm:px-5 py-8 text-center space-y-1.5">
                <Clock
                  className="w-5 h-5 text-[#5E6770] mx-auto"
                  aria-hidden="true"
                />
                <p className="text-xs text-[#848D95]">
                  No members have checked in yet today.
                </p>
                <p className="text-[11px] font-mono text-[#656E77]">
                  {formatDisplayDate(data.todayIso)}
                </p>
              </div>
            ) : (
              todayCheckInsList.map((rec) => (
                <div
                  key={rec.id}
                  data-testid={`today-checkin-row-${rec.id}`}
                  className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3 text-sm"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onViewMemberDetails?.(rec.memberId)}
                      className="font-medium text-[#F5F7F6] hover:text-emerald-400 truncate block text-left cursor-pointer"
                    >
                      {rec.memberName}
                    </button>
                    <p className="text-[11px] text-[#7E8790] font-mono truncate">
                      {rec.memberCode}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-mono font-semibold text-[#E5EAE8] tabular-nums">
                      {rec.checkInTime}
                    </p>
                    <p className="text-[10px] text-[#7E8790] inline-flex items-center justify-end gap-1">
                      {rec.method === 'QR_KIOSK' ? (
                        <>
                          <QrCode className="w-2.5 h-2.5 text-emerald-400" aria-hidden="true" />
                          <span>Kiosk QR</span>
                        </>
                      ) : (
                        <>
                          <UserCheck className="w-2.5 h-2.5 text-[#848D95]" aria-hidden="true" />
                          <span>
                            {rec.method === 'MANUAL_OVERRIDE'
                              ? 'Override'
                              : 'Staff Desk'}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Interactive Owner Analytics Charts (Revenue, Growth, Distribution, Payments & Attendance Performance) */}
      {data.analytics && (
        <div
          data-testid="dashboard-analytics-charts-grid"
          className="space-y-4"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-6 min-w-0">
              <RevenueTrendChart
                data={data.analytics.revenueTrend}
                currency={currency}
                outstandingDuesMinor={
                  data.analytics.paymentOverview.totalOutstandingMinor
                }
                loading={refreshing}
                onGranularityChange={(granularity) =>
                  onFiltersChange({
                    ...filters,
                    revenueGranularity: granularity,
                  })
                }
              />
            </div>
            <div className="lg:col-span-6 min-w-0">
              <MembershipGrowthChart data={data.analytics.membershipGrowth} />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-6 min-w-0">
              <MembershipDistributionDonut
                data={data.analytics.membershipDistribution}
              />
            </div>
            <div className="lg:col-span-6 min-w-0">
              <PaymentOverviewChart
                data={data.analytics.paymentOverview}
                currency={currency}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {data.analytics.attendancePerformance && (
              <div className="lg:col-span-6 min-w-0">
                <AttendancePerformanceChart
                  data={data.analytics.attendancePerformance}
                />
              </div>
            )}
            <div
              className={
                data.analytics.attendancePerformance
                  ? 'lg:col-span-6 min-w-0'
                  : 'lg:col-span-12 min-w-0'
              }
            >
              <AttendanceAnalyticsChart
                data={data.analytics.attendanceTrend}
                peakHoursLabel={
                  data.attendanceAnalytics.peakHours[0]?.label ?? '—'
                }
                loading={refreshing}
                onGranularityChange={(granularity) =>
                  onFiltersChange({
                    ...filters,
                    attendanceGranularity: granularity,
                  })
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* Operational Action Centre: Today's Birthdays */}
      {todayBirthdays.length === 0 ? (
        <section
          data-testid="dashboard-birthdays-empty"
          aria-label="Today's birthdays"
          className="rounded-2xl bg-[#111315] border border-[#1E2328] px-4 sm:px-5 py-3 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-[#848D95]">
              <Cake className="w-3.5 h-3.5 text-[#5E6770] shrink-0" aria-hidden="true" />
              <span className="font-semibold text-[#CFD5DB]">Today&apos;s Birthdays</span>
              <span>· No active member birthdays today</span>
            </div>
            {birthdayHistory.length > 0 && (
              <button
                type="button"
                data-testid="dashboard-toggle-birthday-history"
                onClick={() => setShowBirthdayHistory((prev) => !prev)}
                className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
              >
                <History className="w-3 h-3" aria-hidden="true" />
                <span>
                  {showBirthdayHistory
                    ? 'Hide History'
                    : `Birthday History (${birthdayHistory.length})`}
                </span>
              </button>
            )}
          </div>
          {showBirthdayHistory && birthdayHistory.length > 0 && (
            <div
              data-testid="dashboard-birthday-history"
              className="pt-2 border-t border-[#1A1E22] divide-y divide-[#1A1E22]"
            >
              {birthdayHistory.slice(0, 8).map((h) => (
                <div
                  key={h.id}
                  className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-[#E5EAE8]">{h.memberName}</span>
                    <span className="text-[11px] font-mono text-[#7E8790] ml-2">
                      {h.recipientPhone} · {formatDisplayDate(h.scheduledForDateIso)}
                    </span>
                  </div>
                  <span
                    className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-md ${
                      h.status === 'SENT' || h.status === 'DELIVERED' || h.status === 'READ'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {h.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section
          data-testid="dashboard-today-birthdays"
          aria-label="Today's birthdays"
          className="rounded-2xl bg-[#111315] border border-emerald-500/30 overflow-hidden"
        >
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#1E2226] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Cake className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6]">
                Today&apos;s Birthdays
              </h2>
              <span className="text-xs text-[#7E8790] hidden sm:inline">
                · {formatDisplayDate(data.todayIso)}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span
                data-testid="dashboard-today-birthdays-count"
                className="text-xs font-mono font-semibold text-emerald-300"
              >
                {todayBirthdays.length}{' '}
                {todayBirthdays.length === 1 ? 'birthday' : 'birthdays'}
                {sentTodayBirthdays.length > 0
                  ? ` · ${sentTodayBirthdays.length} sent`
                  : ''}
              </span>
              {(sentTodayBirthdays.length > 0 || birthdayHistory.length > 0) && (
                <button
                  type="button"
                  data-testid="dashboard-toggle-birthday-history"
                  onClick={() => setShowBirthdayHistory((prev) => !prev)}
                  className="text-[11px] font-medium text-[#9AA3AC] hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
                >
                  <History className="w-3 h-3" aria-hidden="true" />
                  <span>{showBirthdayHistory ? 'Hide History' : 'History'}</span>
                </button>
              )}
            </div>
          </div>

          {birthdayNotice && (
            <div className="px-4 sm:px-5 py-2.5 bg-emerald-500/10 border-b border-emerald-500/20 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{birthdayNotice}</span>
            </div>
          )}

          {unsentTodayBirthdays.length === 0 ? (
            <div
              data-testid="dashboard-birthdays-all-sent"
              className="px-4 sm:px-5 py-3.5 space-y-2.5"
            >
              <p className="text-xs text-emerald-300 inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>All today&apos;s birthday wishes have been sent.</span>
              </p>
              <div className="divide-y divide-[#1A1E22] rounded-xl bg-[#0B0D0F] border border-[#1E2328]">
                {sentTodayBirthdays.map((item) => (
                  <div
                    key={item.memberId}
                    data-testid={`birthday-wish-sent-${item.memberId}`}
                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onViewMemberDetails?.(item.memberId)}
                        className="font-semibold text-[#F5F7F6] hover:text-emerald-400 cursor-pointer"
                      >
                        {item.memberName}
                      </button>
                      <span className="text-[11px] font-mono text-[#7E8790] ml-2">
                        {item.phone} · DOB {formatDisplayDate(item.dateOfBirth)}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded-md">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Sent</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#1A1E22]">
              {unsentTodayBirthdays.map((item) => (
                <div
                  key={item.memberId}
                  data-testid={`today-birthday-item-${item.memberId}`}
                  className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onViewMemberDetails?.(item.memberId)}
                        className="text-sm font-semibold text-[#F5F7F6] hover:text-emerald-400 text-left truncate cursor-pointer"
                      >
                        {item.memberName}
                      </button>
                      <span
                        className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-md ${
                          item.membershipStatus === 'EXPIRING_SOON'
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {item.membershipStatusLabel}
                      </span>
                      {item.birthdayWishStatus === 'FAILED' && (
                        <span className="text-[10px] font-mono text-amber-300">
                          Previous attempt failed · Retry available
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#848D95] mt-0.5">
                      Birthday{' '}
                      <span className="font-mono text-[#CFD5DB]">
                        {formatDisplayDate(item.dateOfBirth)}
                      </span>{' '}
                      ·{' '}
                      <span className="font-mono text-[#CFD5DB]">
                        {item.phone || 'No phone'}
                      </span>
                      {item.planName ? ` · ${item.planName}` : ''}
                    </p>
                  </div>

                  {item.messagingEligible ? (
                    <button
                      type="button"
                      data-testid={`send-birthday-wish-${item.memberId}`}
                      onClick={() => openBirthdayComposer(item)}
                      className="self-start sm:self-auto min-h-[36px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                    >
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Send Birthday Wish</span>
                    </button>
                  ) : (
                    <span className="text-[11px] font-mono text-amber-300 shrink-0">
                      {item.ineligibleReason || 'WhatsApp unavailable'}
                    </span>
                  )}
                </div>
              ))}

              {sentTodayBirthdays.length > 0 && (
                <div className="px-4 sm:px-5 py-2.5 bg-[#0D1013] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#848D95]">
                    Already wished today:{' '}
                    <span className="text-[#CFD5DB] font-medium">
                      {sentTodayBirthdays.map((b) => b.memberName).join(', ')}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-emerald-300">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>{sentTodayBirthdays.length} Sent</span>
                  </span>
                </div>
              )}
            </div>
          )}

          {showBirthdayHistory && birthdayHistory.length > 0 && (
            <div
              data-testid="dashboard-birthday-history"
              className="px-4 sm:px-5 py-3 border-t border-[#1E2226] bg-[#0B0D0F] space-y-2"
            >
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7E8790]">
                Birthday Wish History ({birthdayHistory.length})
              </p>
              <div className="divide-y divide-[#1A1E22]">
                {birthdayHistory.slice(0, 10).map((h) => (
                  <div
                    key={h.id}
                    className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-[#E5EAE8]">{h.memberName}</span>
                      <span className="text-[11px] font-mono text-[#7E8790] ml-2">
                        {h.recipientPhone} · {formatDisplayDate(h.scheduledForDateIso)}
                      </span>
                    </div>
                    <span
                      className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-md ${
                        h.status === 'SENT' || h.status === 'DELIVERED' || h.status === 'READ'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {h.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Operational Action Queue: Expiring Soon (Next 7 Days) */}
      <section
        data-testid="dashboard-expiring-soon-section"
        aria-label="Memberships expiring soon"
        className="rounded-2xl bg-[#111315] border border-amber-500/25 overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#1E2226] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CalendarClock
              className="w-4 h-4 text-amber-400 shrink-0"
              aria-hidden="true"
            />
            <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6]">
              Expiring Soon
            </h2>
            <span className="text-xs text-[#7E8790] hidden sm:inline">
              · Next 7 days
            </span>
          </div>
          <span
            data-testid="dashboard-expiring-soon-count"
            className="text-xs font-mono font-semibold text-amber-300"
          >
            {(data.expiringSoon ?? []).length}{' '}
            {(data.expiringSoon ?? []).length === 1 ? 'member' : 'members'}
          </span>
        </div>

        {(data.expiringSoon ?? []).length === 0 ? (
          <p className="px-4 sm:px-5 py-4 text-xs text-[#7E8790]">
            No memberships are expiring in the next 7 days.
          </p>
        ) : (
          <div className="divide-y divide-[#1A1E22]">
            {(data.expiringSoon ?? []).map((item) => (
              <div
                key={item.membershipId}
                data-testid={`expiring-soon-item-${item.memberId}`}
                className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onViewMemberDetails?.(item.memberId)}
                      className="text-sm font-semibold text-[#F5F7F6] hover:text-emerald-400 text-left truncate cursor-pointer"
                    >
                      {item.memberName}
                    </button>
                    <span className="text-xs font-mono font-semibold text-amber-400">
                      {item.daysRemaining === 0
                        ? 'Expires today'
                        : `${item.daysRemaining}d left`}
                    </span>
                  </div>
                  <p className="text-xs text-[#848D95] mt-0.5">
                    {item.planName} · Expires{' '}
                    <span className="font-mono text-[#CFD5DB]">
                      {formatDisplayDate(item.endDate)}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-auto">
                  {canRunAutomation && (
                    <button
                      type="button"
                      data-testid={`expiring-soon-whatsapp-${item.memberId}`}
                      onClick={() =>
                        setDirectWhatsAppTarget({
                          memberId: item.memberId,
                          initialMessageType: 'MEMBERSHIP_EXPIRY',
                        })
                      }
                      className="min-h-[36px] px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Send WhatsApp</span>
                    </button>
                  )}
                  {onQuickRenewMember && (
                    <button
                      type="button"
                      data-testid={`expiring-soon-renew-${item.memberId}`}
                      onClick={() => onQuickRenewMember(item.memberId)}
                      className="min-h-[36px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Record Payment / Renew</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Renewals Due + Inactivity & Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-6 rounded-2xl bg-[#111315] border border-[#1E2328] overflow-hidden min-w-0">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#1E2226] flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6] inline-flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              <span>Renewals Due</span>
            </h2>
            <span className="text-xs font-mono text-[#848D95]">
              7d: {data.renewalsDue.in7Days} · 15d: {data.renewalsDue.in15Days} · 30d:{' '}
              {data.renewalsDue.in30Days}
            </span>
          </div>
          <div className="divide-y divide-[#1A1E22]">
            {data.renewalsDue.upcomingList.length === 0 ? (
              <p className="px-4 sm:px-5 py-5 text-xs text-[#7E8790]">
                No upcoming renewals due within 30 days.
              </p>
            ) : (
              data.renewalsDue.upcomingList.slice(0, 6).map((item) => (
                <div
                  key={item.membershipId}
                  className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-sm"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onViewMemberDetails?.(item.memberId)}
                      className="font-medium text-[#F5F7F6] hover:text-emerald-400 truncate block text-left cursor-pointer"
                    >
                      {item.memberName}
                    </button>
                    <p className="text-xs text-[#7E8790] truncate">
                      {item.planName} · {item.memberCode}
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="text-right font-mono tabular-nums">
                      <p
                        className={`text-xs font-semibold ${
                          item.daysRemaining <= 7 ? 'text-amber-400' : 'text-[#CFD5DB]'
                        }`}
                      >
                        {item.daysRemaining}d left
                      </p>
                      <p className="text-[11px] text-[#7E8790]">
                        {formatDisplayDate(item.endDate)}
                      </p>
                    </div>
                    {canRunAutomation && (
                      <button
                        type="button"
                        title="Send Direct WhatsApp"
                        aria-label={`Send WhatsApp to ${item.memberName}`}
                        onClick={() =>
                          setDirectWhatsAppTarget({
                            memberId: item.memberId,
                            initialMessageType: 'MEMBERSHIP_EXPIRY',
                          })
                        }
                        className="w-8 h-8 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="lg:col-span-6 rounded-2xl bg-[#111315] border border-[#1E2328] overflow-hidden min-w-0">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#1E2226] flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6] inline-flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>Inactivity & Alerts</span>
            </h2>
            <span className="text-xs font-mono text-[#7E8790]">
              {data.inactivitySummary.neverAttended.length} never ·{' '}
              {data.inactivitySummary.inactive7Days.length} 7d+
            </span>
          </div>
          <div className="divide-y divide-[#1A1E22]">
            {inactivityAlerts.length === 0 && data.notifications.length === 0 ? (
              <p className="px-4 sm:px-5 py-5 text-xs text-[#7E8790]">
                All active members have checked in recently.
              </p>
            ) : (
              <>
                {inactivityAlerts.map((item) => (
                  <div
                    key={item.memberId}
                    className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-sm"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onViewMemberDetails?.(item.memberId)}
                        className="font-medium text-[#F5F7F6] hover:text-emerald-400 truncate block text-left cursor-pointer"
                      >
                        {item.memberName}
                      </button>
                      <p className="text-xs font-mono text-[#7E8790] truncate">
                        {item.memberCode}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-medium text-amber-400 inline-flex items-center gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {item.classification === 'NEVER_ATTENDED'
                            ? 'Never attended'
                            : `${item.daysSinceLastVisit}d inactive`}
                        </span>
                      </span>
                      {canRunAutomation && (
                        <button
                          type="button"
                          title="Send Direct WhatsApp"
                          aria-label={`Send WhatsApp to ${item.memberName}`}
                          onClick={() =>
                            setDirectWhatsAppTarget({
                              memberId: item.memberId,
                              initialMessageType: 'GENERAL',
                            })
                          }
                          className="w-8 h-8 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {data.notifications.slice(0, 2).map((n) => (
                  <div
                    key={n.id}
                    className="px-4 sm:px-5 py-3 flex items-start gap-2.5 text-xs"
                  >
                    <Bell className="w-3.5 h-3.5 text-emerald-400 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <p className="font-semibold text-[#E5EAE8]">{n.title}</p>
                      <p className="text-[#848D95] mt-0.5 break-words">{n.message}</p>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        </section>
      </div>

      {/* Direct Birthday Wish Composer Modal */}
      {birthdayComposerTarget && (
        <div
          data-testid="birthday-wish-composer-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-2xl bg-[#111315] border border-[#242B32] shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#1E2328] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Cake className="w-4 h-4 text-emerald-400 shrink-0" />
                <h3 className="text-sm font-semibold text-[#F5F7F6] truncate">
                  Send Birthday Wish · {birthdayComposerTarget.memberName}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close birthday wish composer"
                onClick={() => {
                  if (!sendingBirthdayId) setBirthdayComposerTarget(null);
                }}
                className="p-1 rounded-lg text-[#848D95] hover:text-[#F5F7F6] hover:bg-[#1B2026] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl bg-[#0B0D0F] border border-[#1E2328] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="text-[#848D95]">Phone: </span>
                  <span className="font-mono text-[#F5F7F6]">
                    {birthdayComposerTarget.phone}
                  </span>
                </div>
                <div>
                  <span className="text-[#848D95]">Birthday: </span>
                  <span className="font-mono text-[#CFD5DB]">
                    {formatDisplayDate(birthdayComposerTarget.dateOfBirth)}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="dashboard-birthday-message"
                  className="text-xs font-medium text-[#CFD5DB]"
                >
                  Personalised Birthday Message
                </label>
                <textarea
                  id="dashboard-birthday-message"
                  data-testid="dashboard-birthday-message-input"
                  rows={4}
                  value={birthdayMessageDraft}
                  onChange={(e) => setBirthdayMessageDraft(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0D0F] border border-[#242A30] text-xs text-[#F5F7F6] leading-relaxed focus:outline-none focus:border-emerald-500/60"
                />
              </div>

              {data.whatsappEntitled !== false &&
                typeof data.whatsappBalanceCredits === 'number' && (
                  <div
                    data-testid="dashboard-birthday-credit-summary"
                    className="rounded-xl bg-[#0B0D0F] border border-[#1E2328] px-3.5 py-2.5 grid grid-cols-3 gap-2 text-xs"
                  >
                    <div>
                      <span className="text-[10px] uppercase text-[#7E8790] block">Cost</span>
                      <span className="font-mono font-semibold text-[#F5F7F6]">
                        {WHATSAPP_CREDITS_PER_MESSAGE} credits
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase text-[#7E8790] block">Available</span>
                      <span
                        className={`font-mono font-semibold ${
                          data.whatsappBalanceCredits < WHATSAPP_CREDITS_PER_MESSAGE
                            ? 'text-rose-400'
                            : 'text-emerald-400'
                        }`}
                      >
                        {data.whatsappBalanceCredits} credits
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase text-[#7E8790] block">
                        Remaining After
                      </span>
                      <span
                        className={`font-mono font-semibold ${
                          data.whatsappBalanceCredits < WHATSAPP_CREDITS_PER_MESSAGE
                            ? 'text-rose-400'
                            : 'text-[#F5F7F6]'
                        }`}
                      >
                        {Math.max(0, data.whatsappBalanceCredits - WHATSAPP_CREDITS_PER_MESSAGE)}{' '}
                        credits
                      </span>
                    </div>
                  </div>
                )}

              {data.whatsappEntitled === false ? (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 flex items-start gap-2 text-xs text-[#CFD5DB]">
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    Automated WhatsApp Business API delivery is not enabled on your current SaaS plan. You can still open WhatsApp directly below.
                  </span>
                </div>
              ) : data.whatsappProviderConfigured === false ? (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 flex items-start gap-2 text-xs text-[#CFD5DB]">
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    WhatsApp Business API credentials are not configured on the server. Sending will record <span className="font-mono text-amber-300">NOT_CONFIGURED</span> with 0 credits deducted, or you can open WhatsApp chat directly.
                  </span>
                </div>
              ) : typeof data.whatsappBalanceCredits === 'number' &&
                data.whatsappBalanceCredits < WHATSAPP_CREDITS_PER_MESSAGE ? (
                <div
                  data-testid="dashboard-birthday-insufficient-credits"
                  className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 flex items-start gap-2 text-xs text-rose-300"
                >
                  <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>
                    Insufficient WhatsApp credits: sending 1 birthday wish requires{' '}
                    <strong>{WHATSAPP_CREDITS_PER_MESSAGE} credits</strong>, but only{' '}
                    <strong>{data.whatsappBalanceCredits}</strong> credit(s) remain. Purchase a
                    credit pack or use Open WhatsApp Chat (0 credits).
                  </span>
                </div>
              ) : null}

              {birthdayError && (
                <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
                  {birthdayError}
                </p>
              )}

              <p className="text-[11px] text-[#7E8790]">
                Opening WhatsApp chat deducts 0 credits and does not automatically mark the birthday wish as sent.
              </p>

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                {(() => {
                  const waUrl = buildWhatsAppChatUrl(
                    birthdayComposerTarget.phone,
                    birthdayMessageDraft
                  );
                  return waUrl ? (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="dashboard-open-whatsapp-chat"
                      onClick={(e) => {
                        e.preventDefault();
                        setPendingBirthdayWaLaunch({
                          url: waUrl,
                          memberName: birthdayComposerTarget.memberName,
                          phone:
                            birthdayComposerTarget.normalizedPhone ||
                            birthdayComposerTarget.phone ||
                            '',
                        });
                      }}
                      className="min-h-[38px] px-3.5 rounded-xl bg-[#161B20] hover:bg-[#1E252C] border border-[#262D34] text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open WhatsApp Chat</span>
                    </a>
                  ) : null;
                })()}

                {data.whatsappEntitled !== false && (
                  <button
                    type="button"
                    data-testid="dashboard-confirm-send-birthday"
                    disabled={
                      Boolean(sendingBirthdayId) ||
                      (data.whatsappProviderConfigured !== false &&
                        typeof data.whatsappBalanceCredits === 'number' &&
                        data.whatsappBalanceCredits < WHATSAPP_CREDITS_PER_MESSAGE)
                    }
                    onClick={() => void handleSendBirthdayWish()}
                    className="min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {sendingBirthdayId
                        ? 'Sending...'
                        : `Send Birthday Wish (${WHATSAPP_CREDITS_PER_MESSAGE} credits)`}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hidden safe anchor for confirmed Birthday manual WhatsApp chat launch */}
      <a
        ref={hiddenBirthdayWaAnchorRef}
        href="https://wa.me/"
        target="_blank"
        rel="noopener noreferrer"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
      >
        Launch WhatsApp
      </a>

      <WhatsAppAccountConfirmModal
        open={Boolean(pendingBirthdayWaLaunch)}
        recipientName={pendingBirthdayWaLaunch?.memberName ?? null}
        recipientPhone={pendingBirthdayWaLaunch?.phone ?? null}
        onCancel={() => setPendingBirthdayWaLaunch(null)}
        onContinue={handleConfirmBirthdayWaLaunch}
      />

      {directWhatsAppTarget && (
        <DirectWhatsAppModal
          gymId={data.gym.id}
          memberId={directWhatsAppTarget.memberId}
          initialMessageType={directWhatsAppTarget.initialMessageType}
          onClose={() => setDirectWhatsAppTarget(null)}
          onConfirmed={() => {
            void onRefresh();
          }}
        />
      )}
    </div>
  );
}
