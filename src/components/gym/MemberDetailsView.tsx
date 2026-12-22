import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  CalendarCheck,
  Check,
  Clock,
  Copy,
  CreditCard,
  Download,
  FileText,
  History,
  MessageCircle,
  PauseCircle,
  Pencil,
  PlayCircle,
  RotateCcw,
  Share2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  AuditLogEntry,
  GymAttendanceRecord,
  GymMemberRecord,
  InvoiceRecord,
  MembershipRecord,
  PaymentMethod,
} from '../../types/saas';
import type {
  MemberDisplayStatus,
  MemberFinancialSummary,
  MemberStatusSummary,
  OwnerPaymentDisplayStatus,
} from '../../services/calculations/ownerDashboardCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import {
  addCalendarDays,
  formatDisplayDate,
} from '../../services/calculations/dateCalculations';
import { apiFetch, ApiError } from '../../utils/apiClient';
import {
  downloadInvoicePdf,
  shareInvoicePdf,
  type InvoicePdfPayload,
} from '../../utils/invoicePdf';

export interface MemberDetailPaymentItem {
  id: string;
  receiptNumber: string;
  invoiceNumber: string;
  amountMinor: number;
  paymentMethod: PaymentMethod;
  paymentDate: string;
  createdAt: string;
  transactionReference: string;
  notes: string;
  rawStatus: string;
  displayStatus: OwnerPaymentDisplayStatus;
  planName: string | null;
  membershipStartDate: string | null;
  membershipEndDate: string | null;
}

export interface MemberDetailInvoiceItem extends InvoiceRecord {
  planName: string;
  paidDate: string | null;
  linkedPayments: Array<{
    id: string;
    receiptNumber: string;
    paymentDate: string;
    paymentMethod: string;
    amountMinor: number;
    transactionReference: string;
    status: string;
  }>;
}

export interface MemberDetailMembershipItem extends MembershipRecord {
  effectiveStatus?: string;
}

export interface MemberDetailsResponse {
  currency: string;
  timezone: string;
  todayIso: string;
  gym?: {
    id: string;
    name: string;
    address: string;
    phone: string;
    email: string;
    currency: string;
    taxRatePercent: number;
  };
  member: GymMemberRecord;
  currentMembership: MembershipRecord | null;
  membershipHistory?: MemberDetailMembershipItem[];
  effectiveMembershipStatus: string;
  statusSummary: MemberStatusSummary;
  financialSummary: MemberFinancialSummary;
  openInvoices: InvoiceRecord[];
  invoices?: MemberDetailInvoiceItem[];
  payments: MemberDetailPaymentItem[];
  attendance: {
    totalVisits: number;
    recentRecords: GymAttendanceRecord[];
    allRecords?: GymAttendanceRecord[];
    recordsByDate: Array<{
      dateIso: string;
      count: number;
      records: GymAttendanceRecord[];
    }>;
    dailyTrend14d?: Array<{
      dateIso: string;
      count: number;
    }>;
  };
  activityLogs?: AuditLogEntry[];
}

interface MemberDetailsViewProps {
  gymId: string;
  memberId: string;
  refreshKey: number;
  canEdit: boolean;
  canRecordPayment: boolean;
  canRenew: boolean;
  canFreeze: boolean;
  canDelete: boolean;
  onBack: () => void;
  onRequestEdit: (member: GymMemberRecord) => void;
  onRequestPayment: (details: MemberDetailsResponse) => void;
  onRequestFreeze: (details: MemberDetailsResponse) => void;
  onRequestUnfreeze: (details: MemberDetailsResponse) => void;
  onRequestDeleteOrRestore: (details: MemberDetailsResponse) => void;
  onRequestDirectWhatsApp?: (details: MemberDetailsResponse) => void;
  /** Optional preloaded data & initial tab for SSR/unit tests */
  initialData?: MemberDetailsResponse | null;
  initialTab?: DetailsTab;
}

export type DetailsTab =
  | 'OVERVIEW'
  | 'MEMBERSHIPS'
  | 'PAYMENTS'
  | 'ATTENDANCE'
  | 'ACTIVITY';
type AttendanceDateRange = 'ALL' | '7D' | '30D' | 'DATE';

export function statusBadgeStyle(status: MemberDisplayStatus): string {
  switch (status) {
    case 'ACTIVE':
      return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
    case 'TRIAL':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'PENDING_PAYMENT':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'EXPIRING_SOON':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'EXPIRED_GRACE':
      return 'bg-orange-500/15 text-orange-300 border-orange-500/30';
    case 'FROZEN_PAYMENT_REQUIRED':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    case 'FROZEN':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'PENDING':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30';
    case 'DELETED':
    default:
      return 'bg-[#1D2227] text-[#9AA3AC] border-[#2B323A]';
  }
}

export function formatNextPaymentDue(params: {
  nextPaymentDueIso: string | null;
  membershipExpiryIso: string | null;
  displayStatus: MemberDisplayStatus;
  compact?: boolean;
}): { label: string; className: string } {
  const { nextPaymentDueIso, membershipExpiryIso, displayStatus, compact } = params;
  if (displayStatus === 'DELETED') {
    return { label: '—', className: 'text-[#7E8790]' };
  }
  if (nextPaymentDueIso) {
    return {
      label: formatDisplayDate(nextPaymentDueIso),
      className: 'text-amber-300',
    };
  }
  if (displayStatus === 'FROZEN_PAYMENT_REQUIRED') {
    return {
      label: membershipExpiryIso
        ? compact
          ? `${formatDisplayDate(membershipExpiryIso)} · Overdue`
          : `${formatDisplayDate(membershipExpiryIso)} (Overdue)`
        : 'Payment required',
      className: 'text-rose-300',
    };
  }
  if (displayStatus === 'EXPIRED_GRACE') {
    return {
      label: membershipExpiryIso
        ? compact
          ? `${formatDisplayDate(membershipExpiryIso)} · Due`
          : `${formatDisplayDate(membershipExpiryIso)} (Renewal due)`
        : 'Renewal due',
      className: 'text-amber-300',
    };
  }
  if (membershipExpiryIso) {
    return {
      label: formatDisplayDate(membershipExpiryIso),
      className:
        displayStatus === 'EXPIRING_SOON' ? 'text-amber-300' : 'text-[#D6DCE2]',
    };
  }
  return { label: '—', className: 'text-[#7E8790]' };
}

export function MemberDetailsView({
  gymId,
  memberId,
  refreshKey,
  canEdit,
  canRecordPayment,
  canRenew,
  canFreeze,
  canDelete,
  onBack,
  onRequestEdit,
  onRequestPayment,
  onRequestFreeze,
  onRequestUnfreeze,
  onRequestDeleteOrRestore,
  onRequestDirectWhatsApp,
  initialData = null,
  initialTab = 'OVERVIEW',
}: MemberDetailsViewProps) {
  const [data, setData] = useState<MemberDetailsResponse | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DetailsTab>(initialTab);
  const [attRange, setAttRange] = useState<AttendanceDateRange>('ALL');
  const [attSpecificDate, setAttSpecificDate] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [invoiceNotice, setInvoiceNotice] = useState<string | null>(null);

  const loadDetails = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<MemberDetailsResponse>(
        `/api/gym/${gymId}/members/${memberId}/details`
      );
      setData(res);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to load member details.'
      );
    } finally {
      setLoading(false);
    }
  }, [gymId, memberId]);

  useEffect(() => {
    if (initialData && refreshKey === 0) return;
    void loadDetails();
  }, [initialData, loadDetails, refreshKey]);

  const allAttendanceRecords = useMemo(() => {
    if (!data) return [];
    if (data.attendance.allRecords) return data.attendance.allRecords;
    return data.attendance.recordsByDate.flatMap((g) => g.records);
  }, [data]);

  const filteredAttendance = useMemo(() => {
    if (!data) return [];
    const today = data.todayIso;
    if (attRange === '7D') {
      const cutoff = addCalendarDays(today, -6);
      return allAttendanceRecords.filter((r) => r.checkInDate >= cutoff);
    }
    if (attRange === '30D') {
      const cutoff = addCalendarDays(today, -29);
      return allAttendanceRecords.filter((r) => r.checkInDate >= cutoff);
    }
    if (attRange === 'DATE' && attSpecificDate) {
      return allAttendanceRecords.filter((r) => r.checkInDate === attSpecificDate);
    }
    return allAttendanceRecords;
  }, [allAttendanceRecords, attRange, attSpecificDate, data]);

  const handleCopyRef = (id: string, value: string) => {
    if (!value) return;
    void navigator.clipboard?.writeText(value);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const formatMethod = (m: PaymentMethod) =>
    m === 'BANK_TRANSFER' ? 'Bank Transfer' : m;

  const paymentStatusStyle = (s: OwnerPaymentDisplayStatus) => {
    switch (s) {
      case 'PAID':
        return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
      case 'PARTIAL':
        return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
      case 'PENDING':
        return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
      case 'FAILED':
        return 'bg-rose-500/15 text-rose-400 border-rose-500/30';
    }
  };

  const paymentStatusLabel = (s: OwnerPaymentDisplayStatus) =>
    s === 'PAID'
      ? 'Paid'
      : s === 'PARTIAL'
        ? 'Partial'
        : s === 'PENDING'
          ? 'Pending'
          : 'Failed';

  const isDeleted = data?.member.accountStatus === 'ARCHIVED';
  const status = data?.statusSummary;
  const canDoPaymentAction =
    !isDeleted &&
    Boolean(status) &&
    ((canRecordPayment &&
      ((data?.financialSummary.outstandingMinor ?? 0) > 0 ||
        status!.status === 'PENDING_PAYMENT')) ||
      (canRenew &&
        (status!.requiresPaymentToReactivate ||
          status!.status === 'PENDING_PAYMENT' ||
          status!.status === 'EXPIRING_SOON' ||
          status!.status === 'ACTIVE' ||
          status!.status === 'TRIAL')));

  const isPrimaryPaymentUrgent = Boolean(
    status &&
      (status.status === 'PENDING_PAYMENT' ||
        status.status === 'FROZEN_PAYMENT_REQUIRED' ||
        status.status === 'EXPIRED_GRACE' ||
        status.status === 'NO_PLAN' ||
        (data?.financialSummary.outstandingMinor ?? 0) > 0)
  );

  return (
    <div className="space-y-5" data-testid="member-details-view">
      {/* Top Back Bar */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          data-testid="member-details-back-btn"
          className="min-h-[40px] px-3.5 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#242A30] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-2 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-[#9AA3AC]" aria-hidden="true" />
          <span>Back to Members</span>
        </button>

        {data && (
          <span
            data-testid="member-details-status-badge"
            className={`px-3 py-1 rounded-full text-xs font-semibold border ${statusBadgeStyle(
              data.statusSummary.status
            )}`}
          >
            {data.statusSummary.label}
          </span>
        )}
      </div>

      {loading && !data ? (
        <div className="rounded-3xl bg-[#111315] border border-[#22272B] p-8 text-center text-sm text-[#848D95]">
          Loading member profile...
        </div>
      ) : error ? (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 p-5 text-sm text-rose-300 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadDetails()}
            className="min-h-[36px] px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs font-semibold text-rose-200 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : data ? (
        <>
          {/* Member Header + Tabs */}
          <section className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden">
            <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-[#1E2226] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  {data.member.avatarUrl ? (
                    <img
                      src={data.member.avatarUrl}
                      alt={data.member.name}
                      className="w-12 h-12 rounded-2xl object-cover border border-[#262D34] bg-[#0B0D0F] shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-sm font-bold text-emerald-300 shrink-0">
                      {data.member.name
                        .split(' ')
                        .map((part) => part[0])
                        .filter(Boolean)
                        .slice(0, 2)
                        .join('')
                        .toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <h2 className="text-xl sm:text-2xl font-bold text-[#F5F7F6] tracking-[-0.02em] truncate">
                      {data.member.name}
                    </h2>
                    <p className="text-xs font-mono text-[#7E8790] mt-0.5 truncate">
                      <span
                        data-testid="member-details-code"
                        className="text-emerald-300 font-semibold"
                      >
                        {data.member.memberCode}
                      </span>{' '}
                      · {data.member.phone}
                    </p>
                  </div>
                </div>
                <span
                  data-testid="member-details-status-badge"
                  className={`inline-flex px-3 py-1 rounded-full text-xs font-semibold border shrink-0 ${statusBadgeStyle(
                    data.statusSummary.status
                  )}`}
                >
                  {data.statusSummary.label}
                </span>
              </div>

              {/* Lifecycle Notice Banner when Pending Payment / Grace Period / Auto-Frozen / Deleted */}
              {data.statusSummary.status === 'PENDING_PAYMENT' && (
                <div
                  data-testid="member-pending-payment-banner"
                  className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 text-xs text-amber-200"
                >
                  Membership is Pending Payment. Both manual attendance check-in and QR
                  kiosk check-in are blocked until a verified payment activates this
                  membership.
                </div>
              )}

              {data.statusSummary.status === 'EXPIRED_GRACE' && (
                <div
                  data-testid="member-grace-banner"
                  className="rounded-xl bg-orange-500/10 border border-orange-500/25 px-4 py-2.5 text-xs text-orange-200"
                >
                  Expired {data.statusSummary.daysOverdue} day
                  {data.statusSummary.daysOverdue === 1 ? '' : 's'} ago — currently in the
                  3-day grace period ({data.statusSummary.graceDaysRemaining} day
                  {data.statusSummary.graceDaysRemaining === 1 ? '' : 's'} left before
                  automatic freeze). Check-in remains enabled until grace ends.
                </div>
              )}

              {data.statusSummary.status === 'FROZEN_PAYMENT_REQUIRED' && (
                <div
                  data-testid="member-autofrozen-banner"
                  className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-2.5 text-xs text-rose-200"
                >
                  {data.currentMembership?.isTrial
                    ? 'Trial membership has expired. Check-in is blocked until a paid membership is activated with verified payment.'
                    : 'Automatically frozen after the 3-day grace period. Check-in is blocked until a renewal payment is recorded.'}
                </div>
              )}

              {isDeleted && (
                <div className="rounded-xl bg-[#181C20] border border-[#2B323A] px-4 py-2.5 text-xs text-[#9AA3AC]">
                  This member was removed from the active directory. All payment and
                  attendance history is preserved for audit.
                </div>
              )}

              {/* Full 5-Section Tab Navigation */}
              <div
                role="tablist"
                aria-label="Member detail sections"
                className="flex items-center gap-1 border-b border-[#1E2226] -mx-5 sm:-mx-6 px-5 sm:px-6 -mb-4 overflow-x-auto"
              >
                {(
                  [
                    { id: 'OVERVIEW', label: 'Member Profile', testId: 'member-tab-overview' },
                    {
                      id: 'MEMBERSHIPS',
                      label: `Membership History (${(data.membershipHistory ?? (data.currentMembership ? [data.currentMembership] : [])).length})`,
                      testId: 'member-tab-memberships',
                    },
                    {
                      id: 'PAYMENTS',
                      label: `Payment History (${data.payments.length})`,
                      testId: 'member-tab-payments',
                    },
                    {
                      id: 'ATTENDANCE',
                      label: `Attendance History (${data.attendance.totalVisits})`,
                      testId: 'member-tab-attendance',
                    },
                    {
                      id: 'ACTIVITY',
                      label: `Activity & Audit (${(data.activityLogs ?? []).length})`,
                      testId: 'member-tab-activity',
                    },
                  ] as const
                ).map((tab) => {
                  const selected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      data-testid={tab.testId}
                      onClick={() => setActiveTab(tab.id)}
                      className={`px-3.5 py-3 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
                        selected
                          ? 'border-emerald-400 text-emerald-400'
                          : 'border-transparent text-[#8C949C] hover:text-[#E5EAE8]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* TAB 1: OVERVIEW */}
            {activeTab === 'OVERVIEW' && (
              <div className="p-5 sm:p-6 space-y-6" data-testid="member-overview-panel">
                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4 text-sm">
                  <div>
                    <dt className="text-xs text-[#7E8790]">Member Name</dt>
                    <dd className="text-[#F5F7F6] font-medium mt-0.5">
                      {data.member.name}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Member ID</dt>
                    <dd className="font-mono text-[#E5EAE8] mt-0.5">
                      {data.member.memberCode}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Phone Number</dt>
                    <dd className="font-mono text-[#E5EAE8] mt-0.5">
                      {data.member.phone}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Email Address</dt>
                    <dd className="text-[#E5EAE8] mt-0.5 break-all">
                      {data.member.email || 'Not provided'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Date of Birth</dt>
                    <dd
                      data-testid="member-details-dob"
                      className="font-mono tabular-nums text-[#E5EAE8] mt-0.5"
                    >
                      {data.member.dateOfBirth
                        ? formatDisplayDate(data.member.dateOfBirth)
                        : 'Not provided'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Gender</dt>
                    <dd className="text-[#E5EAE8] mt-0.5">
                      {data.member.gender || 'Unspecified'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Date of Joining</dt>
                    <dd className="font-mono tabular-nums text-[#E5EAE8] mt-0.5">
                      {formatDisplayDate(data.member.dateOfJoining)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Address</dt>
                    <dd className="text-[#E5EAE8] mt-0.5">
                      {data.member.address || 'Not provided'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Emergency Contact</dt>
                    <dd className="text-[#E5EAE8] mt-0.5">
                      {data.member.emergencyContact || 'Not provided'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Membership Plan</dt>
                    <dd className="text-[#F5F7F6] font-medium mt-0.5 flex items-center gap-2 flex-wrap">
                      <span>{data.currentMembership?.planName ?? 'No plan assigned'}</span>
                      {data.currentMembership && (
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${
                            data.currentMembership.isTrial
                              ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                              : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          }`}
                        >
                          {data.currentMembership.isTrial ? 'Trial' : 'Paid'}
                        </span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Membership Start Date</dt>
                    <dd className="font-mono tabular-nums text-[#E5EAE8] mt-0.5">
                      {data.currentMembership
                        ? formatDisplayDate(data.currentMembership.startDate)
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Membership Expiry Date</dt>
                    <dd className="font-mono tabular-nums text-[#E5EAE8] mt-0.5">
                      {data.currentMembership
                        ? formatDisplayDate(data.currentMembership.endDate)
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Current Status</dt>
                    <dd className="mt-1">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold border ${statusBadgeStyle(
                          data.statusSummary.status
                        )}`}
                      >
                        {data.statusSummary.label}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Last Payment</dt>
                    <dd className="font-mono tabular-nums text-[#E5EAE8] mt-0.5">
                      {data.financialSummary.lastPaymentAmountMinor !== null
                        ? formatCurrencyMinor(
                            data.financialSummary.lastPaymentAmountMinor,
                            data.currency
                          )
                        : '—'}
                      {data.financialSummary.lastPaymentDateIso && (
                        <span className="text-xs font-sans text-[#7E8790] ml-1.5">
                          on {formatDisplayDate(data.financialSummary.lastPaymentDateIso)}
                        </span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#7E8790]">Next Payment Due</dt>
                    {(() => {
                      const due = formatNextPaymentDue({
                        nextPaymentDueIso: data.financialSummary.nextPaymentDueIso,
                        membershipExpiryIso: data.currentMembership?.endDate ?? null,
                        displayStatus: data.statusSummary.status,
                      });
                      return (
                        <dd className={`font-mono tabular-nums mt-0.5 ${due.className}`}>
                          {due.label}
                        </dd>
                      );
                    })()}
                  </div>
                  {data.financialSummary.outstandingMinor > 0 && (
                    <div>
                      <dt className="text-xs text-[#7E8790]">Outstanding Balance</dt>
                      <dd className="font-mono tabular-nums font-semibold text-amber-400 mt-0.5">
                        {formatCurrencyMinor(
                          data.financialSummary.outstandingMinor,
                          data.currency
                        )}
                      </dd>
                    </div>
                  )}
                  {data.member.notes && (
                    <div className="sm:col-span-2 lg:col-span-3">
                      <dt className="text-xs text-[#7E8790]">Notes</dt>
                      <dd className="text-[#CFD5DB] mt-0.5">{data.member.notes}</dd>
                    </div>
                  )}
                </dl>

                {/* Clean Action Buttons */}
                <div className="pt-5 border-t border-[#1E2226] flex flex-wrap items-center gap-2.5">
                  {isDeleted ? (
                    canDelete && (
                      <button
                        type="button"
                        data-testid="details-restore-member-btn"
                        onClick={() => onRequestDeleteOrRestore(data)}
                        className="min-h-[42px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" aria-hidden="true" />
                        <span>Restore Member</span>
                      </button>
                    )
                  ) : (
                    <>
                      {canDoPaymentAction && (
                        <button
                          type="button"
                          data-testid="details-record-payment-btn"
                          onClick={() => onRequestPayment(data)}
                          className={`min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 cursor-pointer ${
                            isPrimaryPaymentUrgent
                              ? 'bg-emerald-500 hover:bg-emerald-400 text-[#04140A]'
                              : 'bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300'
                          }`}
                        >
                          <CreditCard className="w-4 h-4" aria-hidden="true" />
                          <span>Record Payment</span>
                        </button>
                      )}

                      {onRequestDirectWhatsApp && (
                        <button
                          type="button"
                          data-testid="details-send-whatsapp-btn"
                          onClick={() => onRequestDirectWhatsApp(data)}
                          className="min-h-[42px] px-4 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-semibold text-emerald-300 inline-flex items-center gap-2 cursor-pointer transition-colors"
                        >
                          <MessageCircle className="w-4 h-4" aria-hidden="true" />
                          <span>Send WhatsApp</span>
                        </button>
                      )}

                      {canEdit && (
                        <button
                          type="button"
                          data-testid="details-edit-member-btn"
                          onClick={() => onRequestEdit(data.member)}
                          className="min-h-[42px] px-4 rounded-xl bg-[#161B20] hover:bg-[#1E252C] border border-[#262D34] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-2 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5 text-[#9AA3AC]" aria-hidden="true" />
                          <span>Edit Member</span>
                        </button>
                      )}

                      {canFreeze && data.statusSummary.canManualFreeze && (
                        <button
                          type="button"
                          data-testid="details-freeze-btn"
                          onClick={() => onRequestFreeze(data)}
                          className="min-h-[42px] px-4 rounded-xl bg-[#161B20] hover:bg-[#1E252C] border border-[#262D34] text-xs font-semibold text-sky-300 inline-flex items-center gap-2 cursor-pointer"
                        >
                          <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Freeze</span>
                        </button>
                      )}

                      {canFreeze && data.statusSummary.canManualUnfreeze && (
                        <button
                          type="button"
                          data-testid="details-unfreeze-btn"
                          onClick={() => onRequestUnfreeze(data)}
                          className="min-h-[42px] px-4 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-xs font-semibold text-sky-300 inline-flex items-center gap-2 cursor-pointer"
                        >
                          <PlayCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Unfreeze</span>
                        </button>
                      )}

                      {canDelete && (
                        <button
                          type="button"
                          data-testid="details-delete-member-btn"
                          onClick={() => onRequestDeleteOrRestore(data)}
                          className="min-h-[42px] px-4 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-xs font-semibold text-rose-300 inline-flex items-center gap-2 cursor-pointer sm:ml-auto"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Delete Member</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: MEMBERSHIP HISTORY */}
            {activeTab === 'MEMBERSHIPS' && (
              <div className="p-5 sm:p-6 space-y-4" data-testid="member-memberships-panel">
                {(() => {
                  const history =
                    data.membershipHistory && data.membershipHistory.length > 0
                      ? data.membershipHistory
                      : data.currentMembership
                        ? [data.currentMembership]
                        : [];
                  if (history.length === 0) {
                    return (
                      <p className="py-8 text-center text-sm text-[#7E8790]">
                        No membership records found for this member yet.
                      </p>
                    );
                  }
                  return (
                    <div className="space-y-3">
                      {history.map((ms) => {
                        const isCurrent = data.currentMembership?.id === ms.id;
                        return (
                          <div
                            key={ms.id}
                            data-testid={`membership-history-card-${ms.id}`}
                            className="rounded-2xl bg-[#0E1114] border border-[#1E2328] p-4 space-y-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-semibold text-[#F5F7F6]">
                                  {ms.planName}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                                    ms.isTrial
                                      ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                                      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                  }`}
                                >
                                  {ms.isTrial
                                    ? `Trial${ms.trialDays ? ` (${ms.trialDays}d)` : ''}`
                                    : 'Paid'}
                                </span>
                                {isCurrent && (
                                  <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[#181D23] text-[#CFD5DB] border border-[#2B333B]">
                                    Current
                                  </span>
                                )}
                                {ms.renewalOfMembershipId && (
                                  <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                                    Renewal
                                  </span>
                                )}
                              </div>
                              <span className="text-xs font-mono text-[#9AA3AC]">
                                {formatDisplayDate(ms.startDate)} →{' '}
                                {formatDisplayDate(ms.endDate)}
                              </span>
                            </div>

                            {ms.freezes && ms.freezes.length > 0 && (
                              <div className="text-xs text-sky-300/90 space-y-1">
                                {ms.freezes.map((fr) => (
                                  <p key={fr.id} className="font-mono text-[11px]">
                                    Freeze ({fr.status}): {formatDisplayDate(fr.freezeStartDate)} →{' '}
                                    {formatDisplayDate(fr.freezeEndDate)}
                                    {fr.reason ? ` · ${fr.reason}` : ''}
                                  </p>
                                ))}
                              </div>
                            )}

                            {ms.statusEvents && ms.statusEvents.length > 0 && (
                              <div className="pt-2 border-t border-[#1A1F24] space-y-1">
                                {ms.statusEvents.map((ev, idx) => (
                                  <div
                                    key={`${ms.id}-ev-${idx}`}
                                    className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                                  >
                                    <span className="text-[#A3ACB5]">{ev.note}</span>
                                    <span className="font-mono text-[#6E7780]">
                                      {ev.status} · {formatDisplayDate(ev.dateIso)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* TAB 4: ATTENDANCE HISTORY */}
            {activeTab === 'ATTENDANCE' && (
              <div className="p-5 sm:p-6 space-y-5" data-testid="member-attendance-panel">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm text-[#D6DCE2]">
                    <CalendarCheck
                      className="w-4 h-4 text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      Total check-ins:{' '}
                      <strong className="font-mono text-[#F5F7F6]">
                        {data.attendance.totalVisits}
                      </strong>
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Filter attendance date range"
                      value={attRange}
                      onChange={(e) => {
                        const next = e.target.value as AttendanceDateRange;
                        setAttRange(next);
                        if (next === 'DATE' && !attSpecificDate) {
                          setAttSpecificDate(data.todayIso);
                        }
                      }}
                      className="min-h-[38px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs text-[#E5EAE8]"
                    >
                      <option value="ALL">All Dates</option>
                      <option value="7D">Last 7 Days</option>
                      <option value="30D">Last 30 Days</option>
                      <option value="DATE">Specific Date</option>
                    </select>

                    {attRange === 'DATE' && (
                      <input
                        type="date"
                        aria-label="Filter specific check-in date"
                        value={attSpecificDate}
                        max={data.todayIso}
                        onChange={(e) => setAttSpecificDate(e.target.value)}
                        className="min-h-[38px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs font-mono text-[#F5F7F6] [color-scheme:dark]"
                      />
                    )}
                  </div>
                </div>

                {/* Real-Data 14-Day Attendance Trend */}
                {data.attendance.dailyTrend14d && data.attendance.dailyTrend14d.length > 0 && (
                  <div
                    data-testid="member-attendance-trend-14d"
                    className="rounded-2xl bg-[#0E1114] border border-[#1E2328] p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#E5EAE8] inline-flex items-center gap-1.5">
                        <Activity className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                        14-Day Check-In Trend
                      </span>
                      <span className="font-mono text-[#7E8790]">
                        {data.attendance.dailyTrend14d.reduce((s, d) => s + d.count, 0)} visits in last 14 days
                      </span>
                    </div>
                    <div className="h-20 flex items-end gap-1.5 border-b border-[#1E2328] pb-1.5">
                      {(() => {
                        const maxC = Math.max(
                          1,
                          ...data.attendance.dailyTrend14d!.map((d) => d.count)
                        );
                        return data.attendance.dailyTrend14d!.map((pt) => {
                          const pct = pt.count > 0 ? Math.max(20, Math.round((pt.count / maxC) * 100)) : 6;
                          return (
                            <div
                              key={pt.dateIso}
                              title={`${formatDisplayDate(pt.dateIso)}: ${pt.count} check-in${pt.count === 1 ? '' : 's'}`}
                              className="flex-1 h-full flex flex-col items-center justify-end gap-1"
                            >
                              <div className="w-full flex-1 flex items-end">
                                <div
                                  style={{ height: `${pct}%` }}
                                  className={`w-full rounded-t ${
                                    pt.count > 0 ? 'bg-emerald-400' : 'bg-[#1A1F24]'
                                  }`}
                                />
                              </div>
                              <span className="text-[9px] font-mono text-[#6E7780]">
                                {pt.dateIso.slice(8, 10)}
                              </span>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  </div>
                )}

                {filteredAttendance.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#7E8790]">
                    No attendance records found for this selection.
                  </p>
                ) : (
                  <div className="divide-y divide-[#1A1E22] border border-[#1E2226] rounded-2xl overflow-hidden">
                    {filteredAttendance.map((rec) => (
                      <div
                        key={rec.id}
                        className="px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm bg-[#0E1114]"
                      >
                        <div className="min-w-0">
                          <p className="font-mono text-[#F5F7F6]">
                            {formatDisplayDate(rec.checkInDate)}
                          </p>
                          <p className="text-[11px] text-[#7E8790] mt-0.5">
                            {rec.method === 'QR_KIOSK'
                              ? 'Kiosk QR'
                              : rec.method === 'MANUAL_OVERRIDE'
                                ? 'Manual Override'
                                : 'Front Desk'}
                          </p>
                        </div>
                        <span className="font-mono tabular-nums text-emerald-400 font-medium shrink-0">
                          {rec.checkInTime}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: INVOICES & PAYMENT HISTORY */}
            {activeTab === 'PAYMENTS' && (
              <div className="p-5 sm:p-6 space-y-5" data-testid="member-payments-panel">
                {/* Financial Totals Summary */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-2xl bg-[#0E1114] border border-[#1E2328] p-3.5">
                    <p className="text-[11px] uppercase tracking-wider text-[#7E8790]">
                      Total Fees Billed
                    </p>
                    <p className="text-base font-mono font-bold tabular-nums text-[#F5F7F6] mt-1">
                      {formatCurrencyMinor(
                        (data.invoices ?? [])
                          .filter((i) => !i.voided && i.status !== 'VOID')
                          .reduce((sum, i) => sum + i.totalMinor, 0),
                        data.currency
                      )}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#0E1114] border border-[#1E2328] p-3.5">
                    <p className="text-[11px] uppercase tracking-wider text-[#7E8790]">
                      Total Verified Received
                    </p>
                    <p className="text-base font-mono font-bold tabular-nums text-emerald-400 mt-1">
                      {formatCurrencyMinor(
                        data.financialSummary.totalPaidMinor,
                        data.currency
                      )}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#0E1114] border border-[#1E2328] p-3.5">
                    <p className="text-[11px] uppercase tracking-wider text-[#7E8790]">
                      Remaining Balance Due
                    </p>
                    <p
                      className={`text-base font-mono font-bold tabular-nums mt-1 ${
                        data.financialSummary.outstandingMinor > 0
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {formatCurrencyMinor(
                        data.financialSummary.outstandingMinor,
                        data.currency
                      )}
                    </p>
                  </div>
                </div>

                {invoiceNotice && (
                  <p
                    data-testid="member-details-invoice-notice"
                    className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-4 py-2.5"
                  >
                    {invoiceNotice}
                  </p>
                )}

                {/* Member Invoices with Download & Share PDF Actions */}
                {data.invoices && data.invoices.length > 0 && (
                  <div className="space-y-2.5" data-testid="member-details-invoices-list">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#8C949C]">
                      <FileText className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                      <span>Invoices ({data.invoices.length})</span>
                    </div>
                    <div className="divide-y divide-[#1A1E22] border border-[#1E2226] rounded-2xl overflow-hidden bg-[#0E1114]">
                      {data.invoices.map((inv) => {
                        const pdfPayload: InvoicePdfPayload = {
                          gymName: data.gym?.name ?? 'GymFlow Club',
                          gymAddress: data.gym?.address,
                          gymPhone: data.gym?.phone,
                          gymEmail: data.gym?.email,
                          invoiceNumber: inv.invoiceNumber,
                          invoiceDate: inv.invoiceDate,
                          dueDate: inv.dueDate,
                          paidDate: inv.paidDate,
                          status: inv.status,
                          memberName: data.member.name,
                          memberCode: data.member.memberCode,
                          memberEmail: data.member.email,
                          memberPhone: data.member.phone,
                          planName: inv.planName,
                          currency: data.currency,
                          items: inv.items,
                          subtotalMinor: inv.subtotalMinor,
                          discountMinor: inv.discountMinor,
                          taxRatePercent: inv.taxRatePercent,
                          taxMinor: inv.taxMinor,
                          totalMinor: inv.totalMinor,
                          amountPaidMinor: inv.amountPaidMinor,
                          balanceDueMinor: inv.balanceDueMinor,
                          payments: inv.linkedPayments,
                        };
                        return (
                          <div
                            key={inv.id}
                            className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-semibold text-[#F5F7F6]">
                                  {inv.invoiceNumber}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                                    inv.status === 'PAID'
                                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                      : inv.status === 'PARTIALLY_PAID'
                                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                        : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                  }`}
                                >
                                  {inv.status}
                                </span>
                              </div>
                              <p className="text-[#C9D1D7] truncate">{inv.planName}</p>
                              <p className="font-mono text-[11px] text-[#7E8790]">
                                Issued {formatDisplayDate(inv.invoiceDate)}
                                {inv.paidDate
                                  ? ` · Paid ${formatDisplayDate(inv.paidDate)}`
                                  : ` · Due ${formatDisplayDate(inv.dueDate)}`}
                              </p>
                            </div>
                            <div className="flex flex-col sm:items-end gap-2 shrink-0">
                              <div className="sm:text-right font-mono tabular-nums">
                                <p className="text-sm font-bold text-[#F5F7F6]">
                                  {formatCurrencyMinor(inv.totalMinor, data.currency)}
                                </p>
                                {inv.balanceDueMinor > 0 && (
                                  <p className="text-[11px] text-amber-400">
                                    Due {formatCurrencyMinor(inv.balanceDueMinor, data.currency)}
                                  </p>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  data-testid={`member-detail-download-inv-${inv.id}`}
                                  onClick={() => {
                                    const { filename } = downloadInvoicePdf(pdfPayload);
                                    setInvoiceNotice(`Downloaded ${filename}`);
                                  }}
                                  className="min-h-[32px] px-2.5 rounded-lg bg-[#161B20] hover:bg-[#1E252C] border border-[#262D34] text-[11px] font-semibold text-[#E5EAE8] inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Download className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                                  <span>Download</span>
                                </button>
                                <button
                                  type="button"
                                  data-testid={`member-detail-share-inv-${inv.id}`}
                                  onClick={() => {
                                    void shareInvoicePdf(pdfPayload).then((res) => {
                                      if (res.method === 'shared') {
                                        setInvoiceNotice(`Shared ${res.filename}`);
                                      } else if (res.method === 'downloaded') {
                                        setInvoiceNotice(`Saved ${res.filename} to share`);
                                      }
                                    });
                                  }}
                                  className="min-h-[32px] px-2.5 rounded-lg bg-[#161B20] hover:bg-[#1E252C] border border-[#262D34] text-[11px] font-semibold text-[#E5EAE8] inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Share2 className="w-3 h-3 text-[#9AA3AC]" aria-hidden="true" />
                                  <span>Share</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {data.payments.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#7E8790]">
                    No payment records yet for this member.
                  </p>
                ) : (
                  <>
                    {/* Mobile compact list */}
                    <div className="md:hidden divide-y divide-[#1A1E22] border border-[#1E2226] rounded-2xl overflow-hidden">
                      {data.payments.map((p) => (
                        <div key={p.id} className="p-3.5 bg-[#0E1114] space-y-1.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono tabular-nums text-sm font-bold text-[#F5F7F6]">
                              {formatCurrencyMinor(p.amountMinor, data.currency)}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${paymentStatusStyle(
                                p.displayStatus
                              )}`}
                            >
                              {paymentStatusLabel(p.displayStatus)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[#9AA3AC]">
                            <span>{formatDisplayDate(p.paymentDate)}</span>
                            <span>{formatMethod(p.paymentMethod)}</span>
                          </div>
                          {(p.planName || p.membershipStartDate) && (
                            <p className="text-[11px] text-[#7E8790]">
                              {p.planName ?? 'Membership'}
                              {p.membershipStartDate && p.membershipEndDate
                                ? ` · ${formatDisplayDate(p.membershipStartDate)} → ${formatDisplayDate(p.membershipEndDate)}`
                                : ''}
                            </p>
                          )}
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <span className="font-mono text-[11px] text-[#7E8790] truncate">
                              {p.receiptNumber}
                              {p.transactionReference ? ` · ${p.transactionReference}` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyRef(
                                  p.id,
                                  p.transactionReference || p.receiptNumber
                                )
                              }
                              aria-label={`Copy reference for ${p.receiptNumber}`}
                              className="p-1 text-[#8C949C] hover:text-white cursor-pointer shrink-0"
                            >
                              {copiedId === p.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Desktop clean table */}
                    <div className="hidden md:block overflow-x-auto border border-[#1E2226] rounded-2xl">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#1E2226] text-[11px] uppercase tracking-wider text-[#7E8790] bg-[#0D1013]">
                            <th className="py-3 px-4 font-medium">Payment Date</th>
                            <th className="py-3 px-4 font-medium">Amount</th>
                            <th className="py-3 px-4 font-medium">Method</th>
                            <th className="py-3 px-4 font-medium">Status</th>
                            <th className="py-3 px-4 font-medium">Membership Period</th>
                            <th className="py-3 px-4 font-medium text-right">Receipt / Ref</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1A1E22] bg-[#0E1114]">
                          {data.payments.map((p) => (
                            <tr key={p.id}>
                              <td className="py-3 px-4 font-mono text-[#E5EAE8] whitespace-nowrap">
                                {formatDisplayDate(p.paymentDate)}
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums font-semibold text-[#F5F7F6] whitespace-nowrap">
                                {formatCurrencyMinor(p.amountMinor, data.currency)}
                              </td>
                              <td className="py-3 px-4 text-[#A9B2BA] whitespace-nowrap">
                                {formatMethod(p.paymentMethod)}
                              </td>
                              <td className="py-3 px-4 whitespace-nowrap">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${paymentStatusStyle(
                                    p.displayStatus
                                  )}`}
                                >
                                  {paymentStatusLabel(p.displayStatus)}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-[#9AA3AC]">
                                <span className="text-[#D6DCE2]">
                                  {p.planName ?? '—'}
                                </span>
                                {p.membershipStartDate && p.membershipEndDate && (
                                  <span className="block font-mono text-[11px] text-[#7E8790]">
                                    {formatDisplayDate(p.membershipStartDate)} →{' '}
                                    {formatDisplayDate(p.membershipEndDate)}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-[#8C949C] whitespace-nowrap">
                                <span>{p.receiptNumber}</span>
                                {p.transactionReference && (
                                  <span className="block text-[11px] text-[#6F7881]">
                                    {p.transactionReference}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* TAB 5: MEMBER ACTIVITY & AUDIT HISTORY */}
            {activeTab === 'ACTIVITY' && (
              <div className="p-5 sm:p-6 space-y-4" data-testid="member-activity-panel">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#8C949C] inline-flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    Activity &amp; Audit History
                  </span>
                  <span className="text-xs font-mono text-[#7E8790]">
                    {(data.activityLogs ?? []).length} recorded event
                    {(data.activityLogs ?? []).length === 1 ? '' : 's'}
                  </span>
                </div>

                {!data.activityLogs || data.activityLogs.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#7E8790]">
                    No audit activity recorded for this member yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[#1A1E22] border border-[#1E2226] rounded-2xl overflow-hidden bg-[#0E1114]">
                    {data.activityLogs.map((log) => (
                      <div
                        key={log.id}
                        data-testid={`member-activity-row-${log.id}`}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#161B20] border border-[#242C34] font-mono text-[10px] font-semibold text-emerald-300">
                              <ShieldCheck className="w-2.5 h-2.5" aria-hidden="true" />
                              {log.action}
                            </span>
                            <span className="text-[#848D95]">
                              by <strong className="text-[#D6DCE2]">{log.actorName}</strong> (
                              {log.actorRole})
                            </span>
                          </div>
                          <p className="text-[#E5EAE8] break-words">{log.details}</p>
                        </div>
                        <span className="font-mono text-[11px] text-[#7E8790] inline-flex items-center gap-1 shrink-0">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          {new Date(log.timestamp).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
