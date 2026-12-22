import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type WheelEvent,
} from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Ban,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Eye,
  Info,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  AuditLogEntry,
  AuthSessionUser,
  BillingInterval,
  GymRecord,
  GymStatus,
  ReportsPackConfig,
  SaaSPlanDefinition,
  SaasInvoiceRecord,
  SaasPaymentRecord,
  SaasSubscription,
} from '../../types/saas';
import type { PlatformSaasMetrics } from '../../services/calculations/revenueCalculations';
import {
  DEFAULT_GYM_TIMEZONE,
  formatDisplayDate,
  formatDisplayDateTime,
  getGymLocalDateIso,
} from '../../services/calculations/dateCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import {
  BILLING_PREVIEW_LIMIT,
  calculatePlatformSaasBillingTotals,
  doesSaasInvoiceMatchMonth,
  doesSaasInvoiceMatchMonthForDirectory,
  doesSaasPaymentMatchMonth,
  extractTransactionYearMonth,
  filterAndSortSaasTransactions,
  formatBillingMonthLabel,
  formatBillingIntervalLabel,
  formatPlanWithCycle,
  formatSaasPaymentMethodLabel,
  sortSaasInvoicesByDate,
  sortSaasPaymentsByDate,
  type SaasDisplayStatus,
  type SaasRecordSortOrder,
  type SaasTransactionStatusFilter,
} from '../../services/calculations/saasBillingCalculations';
import type {
  PlatformActionItem,
  PlatformIgnoredOwnerRequestItem,
  PlatformOwnerRequestActionItem,
  PlatformOwnerRequestSummary,
  PlatformOwnerRequestType,
} from '../../services/calculations/platformActionCenter';
import { apiFetch, ApiError } from '../../utils/apiClient';
import {
  resolveTenantCardActionsVisibility,
  resolveTenantCardBillingFlags,
} from '../../utils/adminTenantCardDisplay';
import {
  formatPhoneDisplay,
  normalizePhoneToE164,
} from '../../utils/phoneUtils';
import { navigate, useLocation } from '../../utils/router';
import {
  sanitizePlatformReturnPath,
  type PlatformSection,
  type PreservedSuperAdminUiState,
  type TenantInspectionContext,
} from '../../utils/tenantInspection';
import {
  getTenantDetailsBackLabel,
  shouldHideAdminMainNav,
} from '../../utils/superAdminNavigation';
import { GymFlowLogo } from '../GymFlowLogo';
import {
  RecordSaasPaymentModal,
  type RecordSaasPaymentTarget,
} from './RecordSaasPaymentModal';
import {
  TenantActionConfirmModal,
  type TenantActionConfirmTarget,
} from './TenantActionConfirmModal';
import {
  DeleteTenantConfirmModal,
  type DeleteTenantTarget,
} from './DeleteTenantConfirmModal';
import { SaasMonthPicker } from './SaasMonthPicker';
import {
  AllInvoicesView,
  AllTransactionsView,
  SaasInvoiceCard,
  SaasPaymentRow,
  type AllInvoicesStatusFilter,
} from './SaasBillingDirectoryViews';
import {
  SaasInvoiceDetailsModal,
  SaasWhatsAppShareModal,
} from './SaasInvoiceDetailsModal';
import { SuperAdminPlansSection } from './SuperAdminPlansSection';
import { PlatformAnalyticsCharts } from './PlatformAnalyticsCharts';
import { SuperAdminSupportSection } from './SuperAdminSupportSection';
import { SuperAdminWhatsAppCreditPanel } from './SuperAdminWhatsAppCreditPanel';
import { SuperAdminActionCentreRequests } from './SuperAdminActionCentreRequests';
import { SuperAdminSecurityCard } from './SuperAdminSecurityCard';
import { AddGymTenantModal } from './AddGymTenantModal';
import {
  AssignGymPlanModal,
  PlanAssignedSuccessModal,
  type PlanAssignmentSuccessInfo,
} from './AssignGymPlanModal';
import {
  formatGymCityState,
  validateHelpDeskPhone,
  validateTenantEditLocation,
} from '../../utils/tenantValidation';
import {
  getIndianLocationCatalog,
  type IndianStateLocation,
} from '../../data/indianLocations';
import { IndianStateCityFields } from './IndianLocationSelects';
import { triggerTenantsCsvDownload } from '../../utils/tenantCsvExport';
import { downloadInvoicePdf } from '../../utils/invoicePdf';
import {
  buildSaasInvoicePdfPayload,
  resolveInvoiceDisplayNumber,
  triggerSaasInvoicesCsvDownload,
  triggerSaasPaymentsCsvDownload,
} from '../../utils/saasBillingExportAndShare';
import { resolveDisplayGymId } from '../../utils/gymIdGenerator';
import type { SaasPlanChangeHistoryRecord } from '../../types/saas';

interface PlatformGymRow extends GymRecord {
  gymCode?: string;
  helpDeskPhone?: string;
  city?: string;
  state?: string;
  country?: string;
  planId?: string | null;
  planCode?: string | null;
  resolvedPlanName?: string;
  memberCount: number;
  activeMemberCount: number;
  staffCount: number;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  ownerFirebaseLinked: boolean;
  subscription: SaasSubscription | null;
  planMrrMinor?: number;
  normalizedMrrMinor: number;
  paymentStatus: SaasDisplayStatus;
  canRecordPayment: boolean;
  paymentEligibilityReason: string;
  canReactivate: boolean;
  reactivationBlockReason: string;
  reactivationBlockMessage?: string | null;
  trialDurationDays?: number | null;
  trialEndDateIso?: string | null;
  trialDaysRemaining?: number | null;
  trialExpired?: boolean;
  daysUntilBilling: number | null;
  outstandingMinor: number;
  openInvoiceId: string | null;
  openInvoiceDueDateIso: string | null;
  openInvoiceOverdue?: boolean;
  openInvoiceTotalMinor: number | null;
  lastPaymentDateIso: string | null;
  nextBillingDateIso: string | null;
  nextBillingStatusLabel?: string | null;
  reportsPackEnabled?: boolean;
}

function isActiveUnpaidTrial(gym: PlatformGymRow): boolean {
  return (
    gym.status === 'TRIAL' &&
    !gym.trialExpired &&
    !gym.lastPaymentDateIso
  );
}

interface EnrichedSaasInvoice extends SaasInvoiceRecord {
  gymCode?: string;
  gymName: string;
  gymAddress?: string;
  ownerName?: string;
  ownerPhone?: string;
  ownerEmail?: string;
  planName: string;
  billingInterval: BillingInterval | null;
  subscriptionStatus: SaasSubscription['status'] | null;
  balanceDueMinor: number;
  paidDateIso: string | null;
  isOverdue: boolean;
  displayStatus: SaasDisplayStatus;
}

interface EnrichedSaasPayment extends SaasPaymentRecord {
  gymCode?: string;
  gymName: string;
  invoiceNumber?: string | null;
  planName: string;
  billingInterval: BillingInterval | null;
}

interface PlatformDashboardPayload {
  platformTodayIso: string;
  metrics: PlatformSaasMetrics;
  billingSummary: {
    overdueInvoiceCount: number;
    pendingInvoiceCount: number;
    pendingPaymentGymsCount: number;
  };
  openSupportTicketsCount?: number;
  reportsPackConfig?: ReportsPackConfig;
  actionItems: PlatformActionItem[];
  ownerRequests?: PlatformOwnerRequestActionItem[];
  ignoredOwnerRequests?: PlatformIgnoredOwnerRequestItem[];
  ownerRequestSummary?: PlatformOwnerRequestSummary;
  gyms: PlatformGymRow[];
  saasPlans?: SaaSPlanDefinition[];
  subscriptions: SaasSubscription[];
  saasInvoices: EnrichedSaasInvoice[];
  saasPayments: EnrichedSaasPayment[];
  planChangeHistory?: SaasPlanChangeHistoryRecord[];
  auditLogs: AuditLogEntry[];
}

export interface RestoredSuperAdminContext {
  selectedTenantId: string | null;
  reopenDetailsModal: boolean;
  preservedUiState?: PreservedSuperAdminUiState;
  restoreNonce: number;
}

interface SuperAdminPortalProps {
  user: AuthSessionUser;
  pathname: string;
  onLogout: () => void;
  onInspectTenant: (context: TenantInspectionContext) => void;
  restoredContext?: RestoredSuperAdminContext | null;
}

type GymSortOption = 'newest' | 'name' | 'members' | 'mrr';
type BillingFilterOption = 'ALL' | 'PAID' | 'PENDING' | 'OVERDUE' | 'REFUNDED';
type AuditScopeFilter = 'ALL' | 'PLATFORM' | 'GYM';

type BillingSubView = 'overview' | 'invoices' | 'transactions';

function getSection(pathname: string): PlatformSection {
  if (pathname.startsWith('/platform/gyms')) return 'gyms';
  if (pathname.startsWith('/platform/revenue')) return 'revenue';
  if (pathname.startsWith('/platform/plans')) return 'plans';
  if (pathname.startsWith('/platform/support')) return 'support';
  if (pathname.startsWith('/platform/audit')) return 'audit';
  return 'dashboard';
}

function getBillingSubView(pathname: string): BillingSubView {
  if (pathname.startsWith('/platform/revenue/invoices')) return 'invoices';
  if (pathname.startsWith('/platform/revenue/transactions')) return 'transactions';
  return 'overview';
}

function formatActionTitle(action: string): string {
  return action
    .split('_')
    .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
    .join(' ');
}

function renderGymStatus(status: GymStatus, trialExpired?: boolean) {
  if (status === 'TRIAL') {
    if (trialExpired) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Trial Expired</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-400">
        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Trial</span>
      </span>
    );
  }
  if (status === 'ACTIVE') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Active</span>
      </span>
    );
  }
  if (status === 'SUSPENDED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Suspended</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
      <Ban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>Cancelled</span>
    </span>
  );
}

function renderBillingStatus(status: SaasDisplayStatus) {
  switch (status) {
    case 'PAID':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Paid</span>
        </span>
      );
    case 'DUE_SOON':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Due Soon</span>
        </span>
      );
    case 'TRIAL':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-400">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Trial</span>
        </span>
      );
    case 'TRIAL_EXPIRED':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Trial Expired</span>
        </span>
      );
    case 'DUE_TODAY':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Due Today</span>
        </span>
      );
    case 'PARTIALLY_PAID':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Partially Paid</span>
        </span>
      );
    case 'PENDING':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Pending</span>
        </span>
      );
    case 'OVERDUE':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Overdue</span>
        </span>
      );
    case 'REFUNDED':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
          <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Refunded</span>
        </span>
      );
    case 'SUSPENDED':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Suspended</span>
        </span>
      );
    case 'CANCELLED':
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#8C949C]">
          <Ban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Cancelled</span>
        </span>
      );
  }
}

function renderSaasPaymentStatus(status: SaasPaymentRecord['status']) {
  if (status === 'SUCCESS') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Paid</span>
      </span>
    );
  }
  if (status === 'PARTIALLY_REFUNDED' || status === 'REFUNDED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
        <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{status === 'REFUNDED' ? 'Refunded' : 'Partially Refunded'}</span>
      </span>
    );
  }
  if (status === 'FAILED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Failed</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#8C949C]">
      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>Pending</span>
    </span>
  );
}

export function SuperAdminPortal({
  user,
  pathname,
  onLogout,
  onInspectTenant,
  restoredContext,
}: SuperAdminPortalProps) {
  const section = getSection(pathname);
  const billingSubView = getBillingSubView(pathname);
  const [data, setData] = useState<PlatformDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [ignoringActionId, setIgnoringActionId] = useState<string | null>(null);

  // Gym tenant search, filter & sort (initialized from restoredContext when returning from inspection)
  const [gymSearch, setGymSearch] = useState(
    () => restoredContext?.preservedUiState?.gymSearch ?? ''
  );
  const [gymStatusFilter, setGymStatusFilter] = useState<'ALL' | GymStatus>(
    () => restoredContext?.preservedUiState?.gymStatusFilter ?? 'ALL'
  );
  const [gymSort, setGymSort] = useState<GymSortOption>(
    () => restoredContext?.preservedUiState?.gymSort ?? 'newest'
  );

  // Billing overview search, status & month filter (default: All Time)
  const [billingSearch, setBillingSearch] = useState(
    () => restoredContext?.preservedUiState?.billingSearch ?? ''
  );
  const [billingFilter, setBillingFilter] = useState<BillingFilterOption>(
    () => restoredContext?.preservedUiState?.billingFilter ?? 'ALL'
  );
  const [billingMonth, setBillingMonth] = useState<string | null>(
    () => restoredContext?.preservedUiState?.billingMonth ?? null
  );

  // Dedicated All Invoices view filters & sort (independent from main Billing preview state)
  const [allInvoicesSearch, setAllInvoicesSearch] = useState(
    () => restoredContext?.preservedUiState?.allInvoicesSearch ?? ''
  );
  const [allInvoicesFilter, setAllInvoicesFilter] = useState<AllInvoicesStatusFilter>(
    () => restoredContext?.preservedUiState?.allInvoicesFilter ?? 'ALL'
  );
  const [allInvoicesMonth, setAllInvoicesMonth] = useState<string | null>(
    () => restoredContext?.preservedUiState?.allInvoicesMonth ?? null
  );
  const [allInvoicesSort, setAllInvoicesSort] = useState<SaasRecordSortOrder>(
    () => restoredContext?.preservedUiState?.allInvoicesSort ?? 'newest'
  );

  // Dedicated All Transactions view filters & sort (independent from main Billing preview state)
  const [allTransactionsSearch, setAllTransactionsSearch] = useState(
    () => restoredContext?.preservedUiState?.allTransactionsSearch ?? ''
  );
  const [allTransactionsFilter, setAllTransactionsFilter] =
    useState<SaasTransactionStatusFilter>(
      () => restoredContext?.preservedUiState?.allTransactionsFilter ?? 'ALL'
    );
  const [allTransactionsMonth, setAllTransactionsMonth] = useState<string | null>(
    () => restoredContext?.preservedUiState?.allTransactionsMonth ?? null
  );
  const [allTransactionsSort, setAllTransactionsSort] =
    useState<SaasRecordSortOrder>(
      () => restoredContext?.preservedUiState?.allTransactionsSort ?? 'newest'
    );

  // Saved scroll position for Billing & Revenue overview when navigating into full-list views
  const billingOverviewScrollYRef = useRef<number>(0);
  const prevBillingSubViewRef = useRef<BillingSubView>(billingSubView);
  const navScrollRef = useRef<HTMLElement | null>(null);
  const tenantDetailsScrollYRef = useRef<number>(0);
  const tenantDetailsOriginSectionRef = useRef<PlatformSection>(section);
  const initialLoadDoneRef = useRef(false);

  // Audit search & scope filter
  const [auditSearch, setAuditSearch] = useState(
    () => restoredContext?.preservedUiState?.auditSearch ?? ''
  );
  const [auditScope, setAuditScope] = useState<AuditScopeFilter>(
    () => restoredContext?.preservedUiState?.auditScope ?? 'ALL'
  );

  // Modals & selected tenant preservation
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [assignPlanModal, setAssignPlanModal] = useState<{
    open: boolean;
    initialGymId: string | null;
  }>({ open: false, initialGymId: null });
  const [planSuccessInfo, setPlanSuccessInfo] =
    useState<PlanAssignmentSuccessInfo | null>(null);
  const [selectedGymId, setSelectedGymId] = useState<string | null>(() =>
    restoredContext?.reopenDetailsModal
      ? restoredContext.selectedTenantId
      : null
  );
  const [highlightedGymId, setHighlightedGymId] = useState<string | null>(
    () => restoredContext?.selectedTenantId ?? null
  );
  const [editingGymId, setEditingGymId] = useState<string | null>(null);
  const [paymentModalTarget, setPaymentModalTarget] =
    useState<RecordSaasPaymentTarget | null>(null);
  const [confirmActionTarget, setConfirmActionTarget] =
    useState<TenantActionConfirmTarget | null>(null);
  const [confirmActionError, setConfirmActionError] = useState<string | null>(
    null
  );
  const statusChangeInFlightRef = useRef(false);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTenantTarget | null>(
    null
  );
  const [detailsInvoice, setDetailsInvoice] =
    useState<EnrichedSaasInvoice | null>(null);
  const [shareInvoice, setShareInvoice] =
    useState<EnrichedSaasInvoice | null>(null);
  const [verifyingPaymentId, setVerifyingPaymentId] = useState<string | null>(
    null
  );
  const [togglingReportsGymId, setTogglingReportsGymId] = useState<string | null>(
    null
  );
  const [busyOwnerRequestKey, setBusyOwnerRequestKey] = useState<string | null>(
    null
  );
  const [actionCenterFocus, setActionCenterFocus] = useState<{
    requestType: PlatformOwnerRequestType;
    requestId: string;
    returnScrollY: number;
    fromActionCenter: boolean;
  } | null>(null);
  const routerLocation = useLocation();

  // Keep deep-linked Action Centre request ID in sync with URL query params across refreshes/history
  useEffect(() => {
    const params = new URLSearchParams(routerLocation.search);
    const reqId = params.get('requestId')?.trim() || '';
    const fromAc = params.get('from') === 'action-center';
    if (!reqId) {
      if (section === 'dashboard') {
        setActionCenterFocus(null);
      }
      return;
    }
    const inferredType: PlatformOwnerRequestType | null =
      section === 'revenue'
        ? 'WHATSAPP_CREDIT_REQUEST'
        : section === 'plans'
          ? 'PLAN_SWITCH_REQUEST'
          : section === 'support'
            ? 'SUPPORT_TICKET'
            : null;
    if (!inferredType) return;
    setActionCenterFocus((prev) =>
      prev && prev.requestId === reqId && prev.requestType === inferredType
        ? prev
        : {
            requestType: inferredType,
            requestId: reqId,
            returnScrollY: prev?.returnScrollY ?? 0,
            fromActionCenter: fromAc,
          }
    );
  }, [routerLocation.search, section]);

  const handleToggleReportsPack = async (gym: PlatformGymRow) => {
    if (togglingReportsGymId) return;
    const nextEnabled = !gym.reportsPackEnabled;
    setTogglingReportsGymId(gym.id);
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/platform/gyms/${encodeURIComponent(gym.id)}/reports-pack`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      setFeedback(
        `${nextEnabled ? 'Enabled' : 'Disabled'} Reports Pack for ${gym.name}. Historical data is preserved.`
      );
      await loadData(true);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to update Reports Pack access.'
      );
    } finally {
      setTogglingReportsGymId(null);
    }
  };

  // Re-sync preserved filters, selected tenant, and scroll position when returning from inspection
  useEffect(() => {
    if (!restoredContext) return;
    const ui = restoredContext.preservedUiState;
    if (ui) {
      if (ui.gymSearch !== undefined) setGymSearch(ui.gymSearch);
      if (ui.gymStatusFilter !== undefined) setGymStatusFilter(ui.gymStatusFilter);
      if (ui.gymSort !== undefined) setGymSort(ui.gymSort);
      if (ui.billingSearch !== undefined) setBillingSearch(ui.billingSearch);
      if (ui.billingFilter !== undefined) setBillingFilter(ui.billingFilter);
      if (ui.billingMonth !== undefined) setBillingMonth(ui.billingMonth);
      if (ui.allInvoicesSearch !== undefined) setAllInvoicesSearch(ui.allInvoicesSearch);
      if (ui.allInvoicesFilter !== undefined) setAllInvoicesFilter(ui.allInvoicesFilter);
      if (ui.allInvoicesMonth !== undefined) setAllInvoicesMonth(ui.allInvoicesMonth);
      if (ui.allInvoicesSort !== undefined) setAllInvoicesSort(ui.allInvoicesSort);
      if (ui.allTransactionsSearch !== undefined) setAllTransactionsSearch(ui.allTransactionsSearch);
      if (ui.allTransactionsFilter !== undefined) setAllTransactionsFilter(ui.allTransactionsFilter);
      if (ui.allTransactionsMonth !== undefined) setAllTransactionsMonth(ui.allTransactionsMonth);
      if (ui.allTransactionsSort !== undefined) setAllTransactionsSort(ui.allTransactionsSort);
      if (ui.auditSearch !== undefined) setAuditSearch(ui.auditSearch);
      if (ui.auditScope !== undefined) setAuditScope(ui.auditScope);
    }
    setHighlightedGymId(restoredContext.selectedTenantId);
    if (restoredContext.reopenDetailsModal && restoredContext.selectedTenantId) {
      tenantDetailsOriginSectionRef.current = section;
      setSelectedGymId(restoredContext.selectedTenantId);
    }
    if (typeof window !== 'undefined' && typeof ui?.scrollY === 'number' && ui.scrollY > 0) {
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: ui.scrollY, behavior: 'instant' as ScrollBehavior });
      });
    }
  }, [restoredContext]);

  // Restore Billing & Revenue overview scroll position when returning from All Invoices / All Transactions
  // (works identically for both the in-app Back button and the browser Back button).
  useEffect(() => {
    const prev = prevBillingSubViewRef.current;
    prevBillingSubViewRef.current = billingSubView;
    if (
      section === 'revenue' &&
      billingSubView === 'overview' &&
      (prev === 'invoices' || prev === 'transactions') &&
      typeof window !== 'undefined'
    ) {
      const targetScrollY = billingOverviewScrollYRef.current;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          window.scrollTo({
            top: targetScrollY,
            behavior: 'instant' as ScrollBehavior,
          });
        });
      });
    }
  }, [section, billingSubView]);

  const openBillingSubView = useCallback((subView: 'invoices' | 'transactions') => {
    if (typeof window !== 'undefined') {
      billingOverviewScrollYRef.current = window.scrollY;
    }
    navigate(`/platform/revenue/${subView}`);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, []);

  const returnToBillingOverview = useCallback(() => {
    navigate('/platform/revenue');
  }, []);

  const openTenantDetails = useCallback(
    (gymId: string, originSectionOverride?: PlatformSection) => {
      if (typeof window !== 'undefined') {
        tenantDetailsScrollYRef.current = window.scrollY;
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      }
      tenantDetailsOriginSectionRef.current = originSectionOverride ?? section;
      setHighlightedGymId(gymId);
      setSelectedGymId(gymId);
    },
    [section]
  );

  const closeTenantDetails = useCallback(() => {
    setSelectedGymId(null);
    if (typeof window !== 'undefined') {
      const targetScrollY = tenantDetailsScrollYRef.current;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          window.scrollTo({
            top: targetScrollY,
            behavior: 'instant' as ScrollBehavior,
          });
        });
      });
    }
  }, []);

  const handleNavWheel = useCallback((e: WheelEvent<HTMLElement>) => {
    const el = navScrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
    }
  }, []);

  const launchTenantInspection = (
    gym: { id: string; name?: string },
    options?: { fromDetailsModal?: boolean }
  ) => {
    const returnPath = sanitizePlatformReturnPath(
      pathname,
      `/platform/${section}`
    );
    const preservedUiState: PreservedSuperAdminUiState = {
      gymSearch,
      gymStatusFilter,
      gymSort,
      billingSearch,
      billingFilter,
      billingMonth,
      allInvoicesSearch,
      allInvoicesFilter,
      allInvoicesMonth,
      allInvoicesSort,
      allTransactionsSearch,
      allTransactionsFilter,
      allTransactionsMonth,
      allTransactionsSort,
      auditSearch,
      auditScope,
      scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
    };
    setHighlightedGymId(gym.id);
    onInspectTenant({
      gymId: gym.id,
      gymName: gym.name,
      returnPath,
      originSection: section,
      selectedTenantId: gym.id,
      reopenDetailsModal: Boolean(options?.fromDetailsModal),
      preservedUiState,
    });
  };

  const openRecordPaymentModal = (gym: PlatformGymRow) => {
    if (!gym.canRecordPayment) {
      if (gym.status === 'SUSPENDED' && gym.outstandingMinor === 0 && gym.canReactivate) {
        showToast(
          `No payment due for ${gym.name} (₹0 balance). Use Reactivate to restore access directly.`
        );
      }
      return;
    }
    const hasPartialOpenInvoice = Boolean(
      gym.openInvoiceId &&
        data?.saasInvoices.some(
          (inv) => inv.id === gym.openInvoiceId && inv.amountPaidMinor > 0
        )
    );
    setPaymentModalTarget({
      gymId: gym.id,
      gymCode: resolveDisplayGymId(gym),
      gymName: gym.name,
      planId: gym.planId ?? gym.subscription?.planId ?? null,
      planName: gym.subscription?.planName ?? 'SaaS Subscription',
      billingInterval: gym.subscription?.billingInterval ?? null,
      outstandingMinor: gym.outstandingMinor,
      amountDueMinor:
        gym.outstandingMinor > 0
          ? gym.outstandingMinor
          : (gym.subscription?.priceMinor ?? 0),
      openInvoiceId: gym.openInvoiceId,
      openInvoiceDueDateIso: gym.openInvoiceDueDateIso,
      hasPartialOpenInvoice,
      trialEndDateIso: gym.trialEndDateIso ?? null,
      nextBillingDateIso: gym.nextBillingDateIso,
      subscriptionPriceMinor: gym.subscription?.priceMinor ?? null,
      isTrial: gym.status === 'TRIAL' || gym.subscription?.status === 'TRIAL',
      isTrialExpired: Boolean(gym.trialExpired),
    });
  };

  const openConfirmActionModal = (
    gym: PlatformGymRow,
    mode: 'suspend' | 'cancel' | 'reactivate'
  ) => {
    if (mode === 'reactivate' && gym.status !== 'SUSPENDED' && !gym.canReactivate) {
      return;
    }
    const blockedReason =
      mode === 'reactivate' && !gym.canReactivate
        ? gym.reactivationBlockMessage ||
          'Verified payment is required before reactivating this suspended gym tenant.'
        : null;
    setConfirmActionError(null);
    setConfirmActionTarget({
      mode,
      gymId: gym.id,
      gymCode: resolveDisplayGymId(gym),
      gymName: gym.name,
      currentStatus: gym.status,
      planLabel: gym.subscription
        ? formatPlanWithCycle(
            gym.subscription.planName,
            gym.subscription.billingInterval
          )
        : 'No active subscription',
      nextBillingDateIso: gym.nextBillingDateIso,
      reactivationBlockedReason: blockedReason,
      outstandingMinor: gym.outstandingMinor,
      canRecordPayment: gym.canRecordPayment,
    });
  };

  const openDeleteTenantModal = (gym: PlatformGymRow) => {
    setDeleteTarget({
      gymId: gym.id,
      gymName: gym.name,
      status: gym.status,
      deletionState: gym.deletionState ?? null,
      deletionFailureReason: gym.deletionFailureReason ?? null,
    });
  };

  // Edit Gym form state
  const [editName, setEditName] = useState('');
  const [editCity, setEditCity] = useState('');
  const [editState, setEditState] = useState('');
  const [editOriginalCity, setEditOriginalCity] = useState('');
  const [editOriginalState, setEditOriginalState] = useState('');
  const [editGymCodeDisplay, setEditGymCodeDisplay] = useState('');
  const [editCountry, setEditCountry] = useState('India');
  const [editAddress, setEditAddress] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editHelpDeskPhone, setEditHelpDeskPhone] = useState('');
  const [editOwnerPhone, setEditOwnerPhone] = useState('');
  const [editInterval, setEditInterval] = useState<BillingInterval>('MONTHLY');
  const [editPriceInr, setEditPriceInr] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editLocationErrors, setEditLocationErrors] = useState<{
    state?: string;
    city?: string;
  }>({});
  const [indianLocationCatalog, setIndianLocationCatalog] = useState<
    IndianStateLocation[]
  >(() => getIndianLocationCatalog());

  const loadData = useCallback(async (isSilent = false) => {
    if (!isSilent) {
      setLoading(true);
    }
    setError(null);
    try {
      const payload = await apiFetch<PlatformDashboardPayload>('/api/platform/dashboard');
      setData(payload);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to load platform data.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initialLoadDoneRef.current) {
      initialLoadDoneRef.current = true;
      void loadData(false);
      return;
    }
    void loadData(true);
  }, [loadData, section, billingSubView]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => {
      setFeedback((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const handleStatusChange = async (
    gymId: string,
    gymLabel: string,
    status: GymStatus
  ): Promise<{ ok: boolean; skipped?: boolean; errorMessage?: string }> => {
    if (statusChangeInFlightRef.current) {
      return { ok: false, skipped: true };
    }
    statusChangeInFlightRef.current = true;
    setBusyId(gymId);
    setError(null);
    try {
      await apiFetch(`/api/platform/gyms/${encodeURIComponent(gymId)}/status`, {
        method: 'PATCH',
        body: { status },
      });
      await loadData(true);
      const statusVerb =
        status === 'ACTIVE'
          ? 'reactivated'
          : status === 'SUSPENDED'
            ? 'suspended'
            : 'cancelled';
      showToast(`${gymLabel} has been ${statusVerb}.`);
      return { ok: true };
    } catch (err) {
      const errorMessage =
        err instanceof ApiError ? err.message : 'Status update failed.';
      setError(errorMessage);
      return { ok: false, errorMessage };
    } finally {
      statusChangeInFlightRef.current = false;
      setBusyId(null);
    }
  };

  const openEditModal = (gym: PlatformGymRow) => {
    const initialCity = gym.city ?? gym.settings.city ?? '';
    const initialState = gym.state ?? gym.settings.state ?? '';
    setEditingGymId(gym.id);
    setEditName(gym.name);
    setEditCity(initialCity);
    setEditState(initialState);
    setEditOriginalCity(initialCity);
    setEditOriginalState(initialState);
    setEditGymCodeDisplay(resolveDisplayGymId(gym));
    setEditCountry(gym.country ?? gym.settings.country ?? 'India');
    setEditAddress(gym.settings.address);
    setEditPhone(gym.settings.phone);
    setEditHelpDeskPhone(gym.helpDeskPhone ?? gym.settings.helpDeskPhone ?? '');
    setEditOwnerPhone(gym.ownerPhone ? formatPhoneDisplay(gym.ownerPhone) : '');
    setEditInterval(gym.subscription?.billingInterval ?? 'MONTHLY');
    setEditPriceInr(
      gym.subscription ? String(Math.round(gym.subscription.priceMinor / 100)) : '4500'
    );
    setEditError(null);
    setEditLocationErrors({});
    apiFetch<{ states: IndianStateLocation[] }>('/api/platform/locations/india')
      .then((res) => {
        if (Array.isArray(res.states) && res.states.length > 0) {
          setIndianLocationCatalog(res.states);
        }
      })
      .catch(() => {
        // Keep built-in 28 States + 8 UTs catalog if fetch fails
      });
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingGymId || savingEdit) return;
    setEditError(null);
    setEditLocationErrors({});

    if (!editName.trim()) {
      setEditError('Gym name is required.');
      return;
    }

    const extraCitiesMap: Record<string, string[]> = {};
    for (const entry of indianLocationCatalog) {
      extraCitiesMap[entry.code] = [...entry.cities];
    }
    const locationCheck = validateTenantEditLocation({
      state: editState.trim(),
      city: editCity.trim(),
      previousState: editOriginalState,
      previousCity: editOriginalCity,
      extraCitiesByStateCode: extraCitiesMap,
    });
    if (!locationCheck.valid) {
      setEditLocationErrors({
        state: locationCheck.stateError,
        city: locationCheck.cityError,
      });
      setEditError(
        locationCheck.stateError ??
          locationCheck.cityError ??
          'Select a valid Indian State/UT and matching City.'
      );
      return;
    }

    const helpDeskCheck = validateHelpDeskPhone(editHelpDeskPhone);
    if (!helpDeskCheck.valid) {
      setEditError(
        helpDeskCheck.error ?? 'Please enter a valid Help Desk contact number.'
      );
      return;
    }

    let normalizedOwnerPhoneE164: string | undefined;
    if (editOwnerPhone.trim()) {
      const normalized = normalizePhoneToE164(editOwnerPhone);
      if (!normalized.valid) {
        setEditError(
          normalized.error ?? 'Please enter a valid owner phone number.'
        );
        return;
      }
      normalizedOwnerPhoneE164 = normalized.e164;
    }

    const parsedPriceMinor = Math.round(Number(editPriceInr) * 100);
    if (!Number.isFinite(parsedPriceMinor) || parsedPriceMinor < 10_000) {
      setEditError('SaaS subscription fee must be at least ₹100.');
      return;
    }

    setSavingEdit(true);
    try {
      await apiFetch(`/api/platform/gyms/${editingGymId}`, {
        method: 'PATCH',
        body: {
          name: editName.trim(),
          city: editCity.trim(),
          state: editState.trim(),
          country: editCountry.trim() || 'India',
          address: editAddress.trim(),
          phone: editPhone.trim(),
          helpDeskPhone: helpDeskCheck.e164,
          ...(normalizedOwnerPhoneE164
            ? { ownerPhone: normalizedOwnerPhoneE164 }
            : {}),
          billingInterval: editInterval,
          priceMinor: parsedPriceMinor,
        },
      });
      setEditingGymId(null);
      await loadData(true);
      showToast(`Updated tenant profile for ${editName.trim()}.`);
    } catch (err) {
      if (err instanceof ApiError) {
        const body = err.data as {
          fieldErrors?: { state?: string; city?: string };
        } | null;
        if (body?.fieldErrors) {
          setEditLocationErrors(body.fieldErrors);
        }
        setEditError(err.message);
      } else {
        setEditError('Failed to save tenant changes.');
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const openBillingForGym = (gymId: string, filter: BillingFilterOption = 'ALL') => {
    setSelectedGymId(null);
    setBillingSearch(gymId);
    setBillingFilter(filter);
    setBillingMonth(null);
    navigate('/platform/revenue');
  };

  const handleActionItemClick = (item: PlatformActionItem) => {
    if (item.targetSection === 'revenue') {
      const filter: BillingFilterOption =
        item.category === 'OVERDUE_PAYMENT' ? 'OVERDUE' : 'ALL';
      openBillingForGym(item.gymId, filter);
      return;
    }
    openTenantDetails(item.gymId, section);
  };

  const handleIgnoreActionItem = async (item: PlatformActionItem) => {
    if (!item.canIgnore || ignoringActionId) return;
    setError(null);
    setIgnoringActionId(item.id);
    try {
      await apiFetch('/api/platform/action-center/dismiss', {
        method: 'POST',
        body: {
          itemId: item.id,
          gymId: item.gymId,
          category: item.category,
          stateFingerprint: item.stateFingerprint,
        },
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              actionItems: prev.actionItems.filter((a) => a.id !== item.id),
            }
          : prev
      );
      showToast(
        `Dismissed ${item.gymName} from Action Center. Tenant status was not changed.`
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to dismiss Action Center item.'
      );
    } finally {
      setIgnoringActionId(null);
    }
  };

  const handleOpenOwnerRequest = (item: PlatformOwnerRequestActionItem) => {
    const scrollY = typeof window !== 'undefined' ? window.scrollY : 0;
    setActionCenterFocus({
      requestType: item.requestType,
      requestId: item.requestId,
      returnScrollY: scrollY,
      fromActionCenter: true,
    });
    const encodedId = encodeURIComponent(item.requestId);
    const navState = {
      actionCenterRequestId: item.requestId,
      actionCenterRequestType: item.requestType,
      fromActionCenter: true,
      returnScrollY: scrollY,
    };
    if (item.requestType === 'WHATSAPP_CREDIT_REQUEST') {
      setBillingSearch('');
      setBillingFilter('ALL');
      setBillingMonth(null);
      navigate(
        `/platform/revenue?requestId=${encodedId}&from=action-center`,
        false,
        navState
      );
      return;
    }
    if (item.requestType === 'PLAN_SWITCH_REQUEST') {
      navigate(
        `/platform/plans?requestId=${encodedId}&from=action-center`,
        false,
        navState
      );
      return;
    }
    navigate(
      `/platform/support?requestId=${encodedId}&from=action-center`,
      false,
      navState
    );
  };

  const handleBackToActionCenter = () => {
    const savedScrollY = actionCenterFocus?.returnScrollY ?? 0;
    setActionCenterFocus(null);
    navigate('/platform/dashboard');
    void loadData(true);
    if (typeof window !== 'undefined') {
      requestAnimationFrame(() => {
        window.scrollTo({ top: savedScrollY, behavior: 'auto' });
      });
    }
  };

  const handleIgnoreOwnerRequest = async (
    item: PlatformOwnerRequestActionItem,
    note?: string
  ) => {
    if (busyOwnerRequestKey) return;
    setError(null);
    setBusyOwnerRequestKey(item.id);
    try {
      await apiFetch('/api/platform/action-center/requests/ignore', {
        method: 'POST',
        body: {
          requestType: item.requestType,
          requestId: item.requestId,
          note,
        },
      });
      await loadData(true);
      showToast(
        `Ignored ${item.gymName} request in Action Centre only. Original request remains unchanged.`
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to ignore Action Centre request.'
      );
    } finally {
      setBusyOwnerRequestKey(null);
    }
  };

  const handleRestoreOwnerRequest = async (
    item: PlatformIgnoredOwnerRequestItem
  ) => {
    if (busyOwnerRequestKey) return;
    setError(null);
    setBusyOwnerRequestKey(item.id);
    try {
      await apiFetch('/api/platform/action-center/requests/restore', {
        method: 'POST',
        body: {
          requestType: item.requestType,
          requestId: item.requestId,
        },
      });
      await loadData(true);
      showToast(`Restored ${item.gymName} request to Action Centre.`);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to restore Action Centre request.'
      );
    } finally {
      setBusyOwnerRequestKey(null);
    }
  };

  const filteredGyms = useMemo(() => {
    if (!data) return [];
    const q = gymSearch.trim().toLowerCase();
    const list = data.gyms.filter((g) => {
      if (gymStatusFilter !== 'ALL' && g.status !== gymStatusFilter) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        g.id.toLowerCase().includes(q) ||
        (g.gymCode ?? '').toLowerCase().includes(q) ||
        g.ownerEmail.toLowerCase().includes(q) ||
        g.ownerName.toLowerCase().includes(q) ||
        (g.ownerPhone ?? '').toLowerCase().includes(q) ||
        (g.helpDeskPhone ?? g.settings.helpDeskPhone ?? '').toLowerCase().includes(q) ||
        (g.city ?? g.settings.city ?? '').toLowerCase().includes(q) ||
        (g.state ?? g.settings.state ?? '').toLowerCase().includes(q) ||
        (g.subscription?.planName ?? '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      switch (gymSort) {
        case 'name':
          return a.name.localeCompare(b.name);
        case 'members':
          return b.memberCount - a.memberCount;
        case 'mrr':
          return (b.planMrrMinor ?? b.normalizedMrrMinor) - (a.planMrrMinor ?? a.normalizedMrrMinor);
        case 'newest':
        default:
          return b.createdAtIso.localeCompare(a.createdAtIso);
      }
    });
  }, [data, gymSearch, gymStatusFilter, gymSort]);

  const handleExportTenantsCsv = () => {
    if (filteredGyms.length === 0) {
      showToast('No gym tenants available to export for the current filter.');
      return;
    }
    const rows = filteredGyms.map((g) => ({
      id: resolveDisplayGymId(g),
      name: g.name,
      ownerName: g.ownerName,
      ownerPhone: g.ownerPhone ? formatPhoneDisplay(g.ownerPhone) : '',
      ownerEmail: g.ownerEmail || '',
      city: g.city ?? g.settings.city ?? '',
      state: g.state ?? g.settings.state ?? '',
      country: g.country ?? g.settings.country ?? 'India',
      address: g.settings.address ?? '',
      planName: g.resolvedPlanName ?? g.subscription?.planName ?? 'No Plan',
      billingInterval: g.subscription?.billingInterval ?? null,
      subscriptionStatus: g.subscription?.status ?? g.status,
      gymStatus: g.status,
      trialEndDateIso: g.trialEndDateIso ?? null,
      nextBillingDateIso: g.nextBillingDateIso ?? null,
      lastPaymentDateIso: g.lastPaymentDateIso ?? null,
    }));
    triggerTenantsCsvDownload(rows, data?.platformTodayIso);
    showToast(`Exported ${rows.length} gym tenant${rows.length === 1 ? '' : 's'} to CSV.`);
  };

  const availableBillingMonths = useMemo(() => {
    const months = new Set<string>();
    if (!data) return months;
    for (const p of data.saasPayments) {
      const payYm = extractTransactionYearMonth(
        p.paymentDateIso,
        DEFAULT_GYM_TIMEZONE
      );
      if (payYm) months.add(payYm);
      if (p.refundAmountMinor > 0) {
        const refYm = extractTransactionYearMonth(
          p.refundDateIso ?? p.paymentDateIso,
          DEFAULT_GYM_TIMEZONE
        );
        if (refYm) months.add(refYm);
      }
    }
    return months;
  }, [data]);

  const billingPeriodTotals = useMemo(
    () =>
      calculatePlatformSaasBillingTotals({
        saasPayments: data?.saasPayments ?? [],
        selectedMonthYm: billingMonth,
        timezone: DEFAULT_GYM_TIMEZONE,
      }),
    [data?.saasPayments, billingMonth]
  );

  const availableInvoiceMonths = useMemo(() => {
    const months = new Set<string>();
    if (!data) return months;
    for (const inv of data.saasInvoices) {
      const createdSource = inv.createdAtIso ?? inv.createdAt ?? inv.dueDateIso;
      const createdYm = extractTransactionYearMonth(
        createdSource,
        DEFAULT_GYM_TIMEZONE
      );
      if (createdYm) months.add(createdYm);
    }
    return months;
  }, [data]);

  const filteredInvoices = useMemo(() => {
    if (!data) return [];
    const q = billingSearch.trim().toLowerCase();
    const matched = data.saasInvoices.filter((inv) => {
      if (
        !doesSaasInvoiceMatchMonth(
          inv,
          data.saasPayments,
          billingMonth,
          billingFilter,
          DEFAULT_GYM_TIMEZONE
        )
      ) {
        return false;
      }
      if (billingFilter === 'PAID' && inv.displayStatus !== 'PAID') return false;
      if (
        billingFilter === 'PENDING' &&
        inv.displayStatus !== 'PENDING' &&
        inv.displayStatus !== 'DUE_SOON' &&
        inv.displayStatus !== 'DUE_TODAY' &&
        inv.displayStatus !== 'PARTIALLY_PAID'
      ) {
        return false;
      }
      if (
        billingFilter === 'OVERDUE' &&
        inv.displayStatus !== 'OVERDUE' &&
        !inv.isOverdue
      ) {
        return false;
      }
      if (billingFilter === 'REFUNDED') {
        const hasRefund =
          inv.displayStatus === 'REFUNDED' ||
          data.saasPayments.some(
            (p) =>
              p.invoiceId === inv.id &&
              p.refundAmountMinor > 0 &&
              doesSaasPaymentMatchMonth(
                p,
                billingMonth,
                'REFUNDED',
                DEFAULT_GYM_TIMEZONE
              )
          );
        if (!hasRefund) return false;
      }
      if (!q) return true;
      return (
        inv.gymName.toLowerCase().includes(q) ||
        (inv.gymCode ?? '').toLowerCase().includes(q) ||
        inv.gymId.toLowerCase().includes(q) ||
        inv.id.toLowerCase().includes(q) ||
        (inv.invoiceNumber ?? '').toLowerCase().includes(q) ||
        inv.planName.toLowerCase().includes(q)
      );
    });
    return sortSaasInvoicesByDate(matched, 'newest');
  }, [data, billingSearch, billingFilter, billingMonth]);

  const previewInvoices = useMemo(
    () => filteredInvoices.slice(0, BILLING_PREVIEW_LIMIT),
    [filteredInvoices]
  );

  const filteredPayments = useMemo(() => {
    if (!data) return [];
    const q = billingSearch.trim().toLowerCase();
    const matched = data.saasPayments.filter((p) => {
      if (
        !doesSaasPaymentMatchMonth(
          p,
          billingMonth,
          billingFilter,
          DEFAULT_GYM_TIMEZONE
        )
      ) {
        return false;
      }
      if (billingFilter === 'PAID' && p.status !== 'SUCCESS') return false;
      if (billingFilter === 'PENDING' && p.status !== 'PENDING') return false;
      if (billingFilter === 'OVERDUE' && p.status !== 'FAILED') return false;
      if (
        billingFilter === 'REFUNDED' &&
        p.status !== 'REFUNDED' &&
        p.status !== 'PARTIALLY_REFUNDED' &&
        p.refundAmountMinor <= 0
      ) {
        return false;
      }
      if (!q) return true;
      return (
        p.gymName.toLowerCase().includes(q) ||
        (p.gymCode ?? '').toLowerCase().includes(q) ||
        p.gymId.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.invoiceId ?? '').toLowerCase().includes(q) ||
        p.planName.toLowerCase().includes(q) ||
        (p.transactionReference ?? '').toLowerCase().includes(q) ||
        (p.recordedByName ?? '').toLowerCase().includes(q)
      );
    });
    return sortSaasPaymentsByDate(matched, 'newest');
  }, [data, billingSearch, billingFilter, billingMonth]);

  const previewPayments = useMemo(
    () => filteredPayments.slice(0, BILLING_PREVIEW_LIMIT),
    [filteredPayments]
  );

  const directoryInvoices = useMemo(() => {
    if (!data) return [];
    const q = allInvoicesSearch.trim().toLowerCase();
    const matched = data.saasInvoices.filter((inv) => {
      if (
        !doesSaasInvoiceMatchMonthForDirectory(
          inv,
          data.saasPayments,
          allInvoicesMonth,
          allInvoicesFilter === 'PARTIALLY_PAID' ? 'PENDING' : allInvoicesFilter,
          DEFAULT_GYM_TIMEZONE
        )
      ) {
        return false;
      }
      if (allInvoicesFilter === 'PAID' && inv.displayStatus !== 'PAID') {
        return false;
      }
      if (
        allInvoicesFilter === 'PARTIALLY_PAID' &&
        inv.displayStatus !== 'PARTIALLY_PAID'
      ) {
        return false;
      }
      if (
        allInvoicesFilter === 'PENDING' &&
        inv.displayStatus !== 'PENDING' &&
        inv.displayStatus !== 'DUE_SOON' &&
        inv.displayStatus !== 'DUE_TODAY'
      ) {
        return false;
      }
      if (
        allInvoicesFilter === 'OVERDUE' &&
        inv.displayStatus !== 'OVERDUE' &&
        !inv.isOverdue
      ) {
        return false;
      }
      if (allInvoicesFilter === 'REFUNDED') {
        const hasRefund =
          inv.displayStatus === 'REFUNDED' ||
          data.saasPayments.some(
            (p) => p.invoiceId === inv.id && p.refundAmountMinor > 0
          );
        if (!hasRefund) return false;
      }
      if (!q) return true;
      return (
        inv.gymName.toLowerCase().includes(q) ||
        (inv.gymCode ?? '').toLowerCase().includes(q) ||
        inv.gymId.toLowerCase().includes(q) ||
        inv.id.toLowerCase().includes(q) ||
        (inv.invoiceNumber ?? '').toLowerCase().includes(q) ||
        inv.planName.toLowerCase().includes(q)
      );
    });
    return sortSaasInvoicesByDate(matched, allInvoicesSort);
  }, [
    data,
    allInvoicesSearch,
    allInvoicesFilter,
    allInvoicesMonth,
    allInvoicesSort,
  ]);

  const directoryTransactions = useMemo(() => {
    if (!data) return [];
    return filterAndSortSaasTransactions({
      payments: data.saasPayments,
      search: allTransactionsSearch,
      statusFilter: allTransactionsFilter,
      selectedMonthYm: allTransactionsMonth,
      sortOrder: allTransactionsSort,
      timezone: DEFAULT_GYM_TIMEZONE,
    });
  }, [
    data,
    allTransactionsSearch,
    allTransactionsFilter,
    allTransactionsMonth,
    allTransactionsSort,
  ]);

  const handleDownloadInvoice = useCallback(
    (inv: EnrichedSaasInvoice) => {
      const payload = buildSaasInvoicePdfPayload({
        invoice: inv,
        linkedPayments: data?.saasPayments ?? [],
      });
      const { filename } = downloadInvoicePdf(payload);
      showToast(`Downloaded ${filename}`);
    },
    [data?.saasPayments]
  );

  const handleVerifyPendingPayment = useCallback(
    async (paymentId: string) => {
      if (verifyingPaymentId) return;
      setVerifyingPaymentId(paymentId);
      setError(null);
      try {
        await apiFetch(`/api/platform/payments/${encodeURIComponent(paymentId)}/verify`, {
          method: 'POST',
          body: {},
        });
        await loadData(true);
        showToast('Payment verified and applied to invoice balance.');
      } catch (err) {
        setError(
          err instanceof ApiError
            ? err.message
            : 'Unable to verify pending payment.'
        );
      } finally {
        setVerifyingPaymentId(null);
      }
    },
    [verifyingPaymentId, loadData]
  );

  const handleExportInvoicesCsv = useCallback(() => {
    if (directoryInvoices.length === 0) {
      showToast('No invoices match the current filter to export.');
      return;
    }
    triggerSaasInvoicesCsvDownload(
      directoryInvoices,
      allInvoicesMonth ?? data?.platformTodayIso
    );
    showToast(
      `Exported ${directoryInvoices.length} invoice${directoryInvoices.length === 1 ? '' : 's'} to CSV.`
    );
  }, [directoryInvoices, allInvoicesMonth, data?.platformTodayIso]);

  const handleExportPaymentsCsv = useCallback(() => {
    if (directoryTransactions.length === 0) {
      showToast('No payment records match the current filter to export.');
      return;
    }
    triggerSaasPaymentsCsvDownload(
      directoryTransactions,
      allTransactionsMonth ?? data?.platformTodayIso
    );
    showToast(
      `Exported ${directoryTransactions.length} payment${directoryTransactions.length === 1 ? '' : 's'} to CSV.`
    );
  }, [directoryTransactions, allTransactionsMonth, data?.platformTodayIso]);

  const filteredAuditLogs = useMemo(() => {
    if (!data) return [];
    const q = auditSearch.trim().toLowerCase();
    return data.auditLogs.filter((log) => {
      if (auditScope !== 'ALL' && log.scope !== auditScope) return false;
      if (!q) return true;
      return (
        log.action.toLowerCase().includes(q) ||
        log.details.toLowerCase().includes(q) ||
        log.actorName.toLowerCase().includes(q) ||
        (log.gymId ?? 'platform').toLowerCase().includes(q)
      );
    });
  }, [data, auditSearch, auditScope]);

  const selectedGym = useMemo(
    () => (data && selectedGymId ? data.gyms.find((g) => g.id === selectedGymId) ?? null : null),
    [data, selectedGymId]
  );

  const navItems: Array<{
    id: PlatformSection;
    label: string;
    mobileLabel: string;
    path: string;
    icon: typeof LayoutDashboard;
  }> = [
    {
      id: 'dashboard',
      label: 'Overview',
      mobileLabel: 'Overview',
      path: '/platform/dashboard',
      icon: LayoutDashboard,
    },
    {
      id: 'gyms',
      label: 'Gym Tenants',
      mobileLabel: 'Tenants',
      path: '/platform/gyms',
      icon: Building2,
    },
    {
      id: 'revenue',
      label: 'Billing & Revenue',
      mobileLabel: 'Billing',
      path: '/platform/revenue',
      icon: CreditCard,
    },
    {
      id: 'plans',
      label: 'Plans & Features',
      mobileLabel: 'Plans',
      path: '/platform/plans',
      icon: Layers,
    },
    {
      id: 'support',
      label: 'Help & Support',
      mobileLabel: 'Support',
      path: '/platform/support',
      icon: LifeBuoy,
    },
    {
      id: 'audit',
      label: 'Activity & System',
      mobileLabel: 'Activity',
      path: '/platform/audit',
      icon: ScrollText,
    },
  ];

  const metrics = data?.metrics;
  const billingSummary = data?.billingSummary;
  const hideMainNav = shouldHideAdminMainNav({
    section,
    billingSubView,
    selectedTenantId: selectedGym ? selectedGym.id : null,
  });

  useEffect(() => {
    if (hideMainNav) return;
    const navEl = navScrollRef.current;
    if (!navEl) return;
    const activeBtn = navEl.querySelector<HTMLElement>('[aria-current="page"]');
    activeBtn?.scrollIntoView({
      behavior: 'smooth',
      inline: 'nearest',
      block: 'nearest',
    });
  }, [section, hideMainNav]);

  return (
    <div className="min-h-screen bg-[#090A0B] text-[#F5F7F6] flex flex-col overflow-x-hidden">
      {/* Compact Super Admin Top Bar + Horizontal Scrolling Main Navigation */}
      <header className="sticky top-0 z-30 bg-[#0D0F11]/95 backdrop-blur-md border-b border-[#1E2328] shrink-0">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <GymFlowLogo compact />
            <span className="h-4 w-px bg-[#222830] shrink-0" aria-hidden="true" />
            <span className="text-[11px] font-mono font-semibold uppercase tracking-wider text-emerald-400 truncate">
              Super Admin
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-[#A9B2BA] max-w-[200px]">
              <ShieldCheck
                className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                aria-hidden="true"
              />
              <span className="truncate font-medium text-[#E5EAE8]">{user.name}</span>
            </div>
            <button
              type="button"
              data-testid="platform-logout-button"
              onClick={onLogout}
              className="min-h-[36px] px-3 rounded-xl bg-[#161A1E] hover:bg-[#1E242A] border border-[#252B31] text-xs font-semibold text-[#CFD5DB] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>

        {/* Main Horizontal Scrolling Navigation (hidden on detail views) */}
        {!hideMainNav && (
          <nav
            ref={navScrollRef}
            aria-label="Platform navigation"
            data-testid="platform-main-nav"
            onWheel={handleNavWheel}
            className="border-t border-[#1A1F24] overflow-x-auto no-scrollbar overscroll-x-contain"
          >
            <div className="max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 py-2 flex items-center gap-1.5 w-max min-w-full">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`platform-nav-${item.id}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      if (selectedGymId) setSelectedGymId(null);
                      navigate(item.path);
                    }}
                    className={`whitespace-nowrap shrink-0 min-h-[38px] px-3.5 py-1.5 rounded-xl inline-flex items-center gap-2 text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#131B18] text-[#F5F7F6] border border-emerald-500/40'
                        : 'text-[#8C949C] hover:text-[#E5EAE8] hover:bg-[#14181C] border border-transparent'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-400' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{item.label}</span>
                    {item.id === 'support' &&
                      (data?.openSupportTicketsCount ?? 0) > 0 && (
                        <span className="ml-0.5 px-1.5 py-0.2 rounded-md bg-emerald-500/20 text-emerald-300 font-mono text-[10px] tabular-nums">
                          {data?.openSupportTicketsCount}
                        </span>
                      )}
                  </button>
                );
              })}
            </div>
          </nav>
        )}
      </header>

      {/* Main Content Workspace */}
      <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-4 sm:py-5 max-w-6xl w-full mx-auto space-y-4">
        {feedback && (
          <div
            role="status"
            data-testid="platform-feedback-banner"
            className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-3 text-sm text-emerald-300 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>{feedback}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Dismiss notification"
              className="text-emerald-300/70 hover:text-emerald-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            data-testid="platform-error-banner"
            className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-sm text-rose-300 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
              <span className="break-words">{error}</span>
            </div>
            <button
              type="button"
              data-testid="platform-retry-button"
              onClick={() => void loadData(Boolean(data))}
              className="min-h-[34px] px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-semibold text-rose-200 shrink-0 transition-colors cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {loading && !data ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-sm text-[#8C949C]">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-400" aria-hidden="true" />
            <span>Loading platform operations data...</span>
          </div>
        ) : selectedGym && data ? (
          /* ==================== DEDICATED TENANT DETAILS VIEW (MAIN NAV HIDDEN) ==================== */
          <div
            data-testid="gym-details-view"
            className="space-y-4 sm:space-y-5"
          >
            <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#1D2227]">
              <div className="space-y-2.5 min-w-0">
                <button
                  type="button"
                  data-testid="tenant-details-back-btn"
                  onClick={closeTenantDetails}
                  className="min-h-[38px] px-3 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#242A30] text-xs font-semibold text-[#D6DCE2] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {getTenantDetailsBackLabel(tenantDetailsOriginSectionRef.current)}
                  </span>
                </button>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.025em] text-[#F5F7F6] truncate">
                      {selectedGym.name}
                    </h1>
                    {renderGymStatus(selectedGym.status, selectedGym.trialExpired)}
                  </div>
                  <p className="text-xs text-[#7E8790] mt-1">
                    Gym ID:{' '}
                    <span
                      data-testid="tenant-details-gym-code"
                      className="font-mono font-semibold text-emerald-400"
                    >
                      {resolveDisplayGymId(selectedGym)}
                    </span>{' '}
                    · Registered {formatDisplayDate(selectedGym.createdAtIso)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="modal-inspect-tenant-btn"
                  onClick={() =>
                    launchTenantInspection(
                      { id: selectedGym.id, name: selectedGym.name },
                      { fromDetailsModal: true }
                    )
                  }
                  className="min-h-[38px] px-3.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-xs font-semibold text-amber-300 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Inspect Tenant</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                {(selectedGym.canRecordPayment ||
                  (selectedGym.status === 'SUSPENDED' && !selectedGym.deletionState)) && (
                  <button
                    type="button"
                    data-testid="modal-record-payment-btn"
                    onClick={() => openRecordPaymentModal(selectedGym)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-semibold text-emerald-400 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Record Payment</span>
                  </button>
                )}
                {!selectedGym.deletionState &&
                  (selectedGym.status === 'SUSPENDED' || selectedGym.canReactivate) && (
                    <button
                      type="button"
                      data-testid="modal-reactivate-tenant-btn"
                      disabled={busyId === selectedGym.id}
                      onClick={() => openConfirmActionModal(selectedGym, 'reactivate')}
                      className="min-h-[38px] px-3.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Reactivate</span>
                    </button>
                  )}
                {selectedGym.status !== 'CANCELLED' && !selectedGym.deletionState && (
                  <button
                    type="button"
                    data-testid="modal-assign-plan-btn"
                    onClick={() =>
                      setAssignPlanModal({ open: true, initialGymId: selectedGym.id })
                    }
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#181D22] hover:bg-[#222A31] border border-emerald-500/30 text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Assign Plan</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openEditModal(selectedGym)}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#181D22] hover:bg-[#222A31] border border-[#283038] text-xs font-semibold text-[#F5F7F6] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Edit Tenant</span>
                </button>
              </div>
            </header>

            {/* Profile & Subscription Summary */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-2.5 text-xs">
                <h2 className="font-semibold text-[#F5F7F6] text-sm">Tenant Profile</h2>
                <div className="flex items-start gap-2 text-[#A9B2BA]">
                  <Users className="w-3.5 h-3.5 text-[#6D7680] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Owner: {selectedGym.ownerName}</span>
                </div>
                <div className="flex items-start gap-2 text-[#A9B2BA]">
                  <Phone className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>
                      Owner OTP Phone:{' '}
                      <span className="font-mono text-[#F5F7F6]">
                        {selectedGym.ownerPhone
                          ? formatPhoneDisplay(selectedGym.ownerPhone)
                          : 'Not provisioned'}
                      </span>
                    </span>
                    <span
                      className={`text-[11px] font-semibold ${
                        selectedGym.ownerFirebaseLinked
                          ? 'text-emerald-400'
                          : 'text-[#8C949C]'
                      }`}
                    >
                      {selectedGym.ownerFirebaseLinked
                        ? '· OTP Linked'
                        : '· Pending First Login'}
                    </span>
                  </span>
                </div>
                {selectedGym.ownerEmail && (
                  <div className="flex items-start gap-2 text-[#A9B2BA]">
                    <Mail className="w-3.5 h-3.5 text-[#6D7680] shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="break-all">{selectedGym.ownerEmail}</span>
                  </div>
                )}
                <div className="flex items-start gap-2 text-[#A9B2BA]">
                  <Phone className="w-3.5 h-3.5 text-[#6D7680] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Club Desk: {selectedGym.settings.phone}</span>
                </div>
                <div
                  data-testid="tenant-details-help-desk-phone"
                  className="flex items-start gap-2 text-[#A9B2BA]"
                >
                  <Phone className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Help Desk:{' '}
                    <span className="font-mono text-[#F5F7F6]">
                      {selectedGym.helpDeskPhone ||
                        selectedGym.settings.helpDeskPhone ||
                        'Not configured'}
                    </span>
                  </span>
                </div>
                {formatGymCityState(
                  selectedGym.city ?? selectedGym.settings.city,
                  selectedGym.state ?? selectedGym.settings.state
                ) && (
                  <div className="flex items-start gap-2 text-[#A9B2BA]">
                    <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      {formatGymCityState(
                        selectedGym.city ?? selectedGym.settings.city,
                        selectedGym.state ?? selectedGym.settings.state
                      )}
                      {selectedGym.country ?? selectedGym.settings.country
                        ? `, ${selectedGym.country ?? selectedGym.settings.country}`
                        : ''}
                    </span>
                  </div>
                )}
                <div className="flex items-start gap-2 text-[#A9B2BA]">
                  <MapPin className="w-3.5 h-3.5 text-[#6D7680] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{selectedGym.settings.address}</span>
                </div>
              </section>

              <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-2 text-xs">
                <h2 className="font-semibold text-[#F5F7F6] text-sm">
                  SaaS Subscription &amp; Scale
                </h2>
                <p className="text-[#D6DCE2] font-medium">
                  {selectedGym.subscription
                    ? formatPlanWithCycle(
                        selectedGym.subscription.planName,
                        selectedGym.subscription.billingInterval
                      )
                    : 'No active subscription'}
                </p>
                <div className="flex items-center justify-between text-[#A9B2BA] pt-1">
                  <span>Billing Tenure</span>
                  <span className="font-medium text-[#F5F7F6]">
                    {formatBillingIntervalLabel(selectedGym.subscription?.billingInterval)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[#A9B2BA]">
                  <span>
                    Plan MRR
                    {selectedGym.status === 'TRIAL' && (
                      <span className="ml-1.5 text-[10px] text-sky-400 font-medium">
                        (Trial · excluded from revenue)
                      </span>
                    )}
                  </span>
                  <span
                    data-testid="tenant-details-plan-mrr"
                    className="font-mono tabular-nums text-emerald-400 font-semibold"
                  >
                    {formatCurrencyMinor(
                      selectedGym.planMrrMinor ?? selectedGym.normalizedMrrMinor,
                      'INR'
                    )}
                    /mo
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[#A9B2BA]">
                  <span>Members</span>
                  <span className="font-mono tabular-nums text-[#F5F7F6]">
                    {selectedGym.activeMemberCount} active / {selectedGym.memberCount} total
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[#A9B2BA]">
                  <span>Active Staff</span>
                  <span className="font-mono tabular-nums text-[#F5F7F6]">
                    {selectedGym.staffCount} staff
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 mt-1 border-t border-[#1C2127] text-[#A9B2BA]">
                  <div>
                    <span className="text-[#F5F7F6] font-medium">Reports Pack</span>
                    <span
                      className={`ml-2 text-[11px] font-semibold ${
                        selectedGym.reportsPackEnabled
                          ? 'text-emerald-400'
                          : 'text-[#8C949C]'
                      }`}
                    >
                      {selectedGym.reportsPackEnabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="tenant-toggle-reports-pack-btn"
                    disabled={togglingReportsGymId === selectedGym.id}
                    onClick={() => void handleToggleReportsPack(selectedGym)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                      selectedGym.reportsPackEnabled
                        ? 'bg-[#181B1F] border-[#2C313A] text-[#E5E7EB] hover:border-amber-500/50 hover:text-amber-300'
                        : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25'
                    }`}
                  >
                    {togglingReportsGymId === selectedGym.id
                      ? 'Updating...'
                      : selectedGym.reportsPackEnabled
                        ? 'Disable Reports'
                        : 'Enable Reports'}
                  </button>
                </div>
                {selectedGym.trialEndDateIso && (
                  <div className="flex items-center justify-between text-[#A9B2BA]">
                    <span>
                      {selectedGym.trialExpired ? 'Trial End Date' : 'Trial Ends'}
                    </span>
                    <span className="font-medium text-[#F5F7F6]">
                      {formatDisplayDate(selectedGym.trialEndDateIso)}
                      {!selectedGym.trialExpired &&
                        typeof selectedGym.trialDaysRemaining === 'number' && (
                          <span className="text-emerald-400 ml-1">
                            ({selectedGym.trialDaysRemaining}d left)
                          </span>
                        )}
                    </span>
                  </div>
                )}
                {(() => {
                  const detailBillingFlags = resolveTenantCardBillingFlags({
                    status: selectedGym.status,
                    paymentStatus: selectedGym.paymentStatus,
                    trialEndDateIso: selectedGym.trialEndDateIso,
                    trialExpired: selectedGym.trialExpired,
                    openInvoiceDueDateIso: selectedGym.openInvoiceDueDateIso,
                    openInvoiceOverdue: selectedGym.openInvoiceOverdue,
                    nextBillingDateIso: selectedGym.nextBillingDateIso,
                    nextBillingStatusLabel: selectedGym.nextBillingStatusLabel,
                    lastPaymentDateIso: selectedGym.lastPaymentDateIso,
                    isActiveUnpaidTrial: isActiveUnpaidTrial(selectedGym),
                  });
                  return (
                    <>
                      {detailBillingFlags.showInvoiceDue &&
                        selectedGym.openInvoiceDueDateIso && (
                          <div className="flex items-center justify-between text-[#A9B2BA]">
                            <span>Outstanding Invoice Due</span>
                            <span
                              className={`font-medium ${
                                selectedGym.openInvoiceOverdue
                                  ? 'text-rose-400'
                                  : 'text-amber-300'
                              }`}
                            >
                              {formatDisplayDate(
                                selectedGym.openInvoiceDueDateIso
                              )}
                            </span>
                          </div>
                        )}
                      {detailBillingFlags.showNextBilling && (
                        <div className="flex items-center justify-between text-[#A9B2BA]">
                          <span>Next Billing</span>
                          <span className="font-medium text-[#F5F7F6]">
                            {selectedGym.nextBillingDateIso
                              ? formatDisplayDate(selectedGym.nextBillingDateIso)
                              : (selectedGym.nextBillingStatusLabel ??
                                'Awaiting payment')}
                          </span>
                        </div>
                      )}
                      {detailBillingFlags.showLastPayment && (
                        <div
                          className="flex items-center justify-between text-[#A9B2BA]"
                          data-testid="tenant-details-last-payment"
                        >
                          <span>Last Payment</span>
                          <span className="font-medium text-[#F5F7F6]">
                            {selectedGym.lastPaymentDateIso
                              ? formatDisplayDate(
                                  selectedGym.lastPaymentDateIso
                                )
                              : 'None yet'}
                          </span>
                        </div>
                      )}
                    </>
                  );
                })()}
              </section>
            </div>

            {/* Tenant Billing & Payment History */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#F5F7F6]">
                  SaaS Billing &amp; Payment History
                </h2>
                <button
                  type="button"
                  onClick={() => openBillingForGym(selectedGym.id)}
                  className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Open in Billing</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
              <div className="rounded-2xl bg-[#111315] border border-[#22272B] divide-y divide-[#1A1F24]">
                {data.saasInvoices.filter((i) => i.gymId === selectedGym.id).length === 0 ? (
                  <p className="px-4 py-4 text-xs text-[#7E8790]">
                    No SaaS invoices recorded for this tenant yet.
                  </p>
                ) : (
                  data.saasInvoices
                    .filter((i) => i.gymId === selectedGym.id)
                    .map((inv) => {
                      const isPaidInv =
                        inv.balanceDueMinor === 0 && inv.displayStatus === 'PAID';
                      return (
                        <div
                          key={inv.id}
                          className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <p className="font-semibold text-[#E5EAE8]">
                              <span className="font-mono">
                                {resolveInvoiceDisplayNumber(inv)}
                              </span>
                              {' · '}
                              {isPaidInv
                                ? `Paid ${inv.paidDateIso ? formatDisplayDate(inv.paidDateIso) : '—'} (Original due ${formatDisplayDate(inv.dueDateIso)})`
                                : `Due ${formatDisplayDate(inv.dueDateIso)}`}
                            </p>
                            <p className="text-[#7E8790]">
                              Amount:{' '}
                              <span className="font-mono tabular-nums text-[#CFD5DB]">
                                {formatCurrencyMinor(inv.totalMinor, 'INR')}
                              </span>
                              {inv.balanceDueMinor > 0 && inv.amountPaidMinor > 0
                                ? ` · Paid ${formatCurrencyMinor(inv.amountPaidMinor, 'INR')} · Remaining ${formatCurrencyMinor(inv.balanceDueMinor, 'INR')}`
                                : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {renderBillingStatus(inv.displayStatus)}
                            <button
                              type="button"
                              onClick={() => setDetailsInvoice(inv)}
                              className="px-2.5 py-1 rounded-lg bg-[#161B20] hover:bg-[#1E252C] border border-[#262E36] text-[11px] font-semibold text-[#D6DCE2] cursor-pointer"
                            >
                              Details
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadInvoice(inv)}
                              className="px-2.5 py-1 rounded-lg bg-[#161B20] hover:bg-[#1E252C] border border-[#262E36] text-[11px] font-semibold text-[#D6DCE2] cursor-pointer"
                            >
                              PDF
                            </button>
                          </div>
                        </div>
                      );
                    })
                )}
              </div>

              {data.saasPayments.filter((p) => p.gymId === selectedGym.id).length > 0 && (
                <div className="rounded-2xl bg-[#111315] border border-[#22272B] divide-y divide-[#1A1F24]">
                  {data.saasPayments
                    .filter((p) => p.gymId === selectedGym.id)
                    .slice(0, 6)
                    .map((pay) => (
                      <div
                        key={pay.id}
                        className="px-4 py-3 flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-semibold text-[#E5EAE8]">
                            {formatCurrencyMinor(pay.amountMinor, 'INR')} ·{' '}
                            {formatSaasPaymentMethodLabel(pay.paymentMethod)}
                          </p>
                          <p className="text-[#8C949C]">
                            {formatDisplayDate(pay.paymentDateIso)}
                            {pay.transactionReference
                              ? ` · ${pay.transactionReference}`
                              : ''}
                          </p>
                          {pay.recordedByName && (
                            <p className="text-[#68717A]">
                              Recorded by: {pay.recordedByName}
                            </p>
                          )}
                        </div>
                        {renderSaasPaymentStatus(pay.status)}
                      </div>
                    ))}
                </div>
              )}
            </section>

            {/* Tenant Recent Activity */}
            <section className="space-y-2.5">
              <h2 className="text-sm font-semibold text-[#F5F7F6]">Recent Tenant Activity</h2>
              <div className="rounded-2xl bg-[#111315] border border-[#22272B] divide-y divide-[#1A1F24]">
                {data.auditLogs.filter(
                  (l) => l.gymId === selectedGym.id || l.targetId === selectedGym.id
                ).length === 0 ? (
                  <p className="px-4 py-4 text-xs text-[#7E8790]">
                    No recent audit events recorded for this tenant.
                  </p>
                ) : (
                  data.auditLogs
                    .filter((l) => l.gymId === selectedGym.id || l.targetId === selectedGym.id)
                    .slice(0, 6)
                    .map((log) => (
                      <div
                        key={log.id}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#E5EAE8]">
                            {formatActionTitle(log.action)}
                          </p>
                          <p className="text-[#7E8790] truncate">{log.details}</p>
                        </div>
                        <span className="tabular-nums text-[#68717A] shrink-0">
                          {formatDisplayDateTime(log.timestamp)}
                        </span>
                      </div>
                    ))
                )}
              </div>
            </section>

            {/* Account Lifecycle Actions */}
            <section className="pt-3 border-t border-[#1F252B] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {selectedGym.status === 'ACTIVE' && !selectedGym.deletionState && (
                  <button
                    type="button"
                    data-testid="modal-suspend-gym-btn"
                    disabled={busyId === selectedGym.id}
                    onClick={() => openConfirmActionModal(selectedGym, 'suspend')}
                    className="min-h-[40px] px-3.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-semibold cursor-pointer"
                  >
                    Suspend Gym
                  </button>
                )}
                {selectedGym.canReactivate && (
                  <button
                    type="button"
                    data-testid="modal-reactivate-gym-btn"
                    disabled={busyId === selectedGym.id || Boolean(selectedGym.deletionState)}
                    onClick={() =>
                      openConfirmActionModal(selectedGym, 'reactivate')
                    }
                    className="min-h-[40px] px-3.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    Reactivate Gym
                  </button>
                )}
                {selectedGym.status !== 'CANCELLED' && (
                  <button
                    type="button"
                    data-testid="modal-cancel-tenant-btn"
                    disabled={busyId === selectedGym.id || Boolean(selectedGym.deletionState)}
                    onClick={() => openConfirmActionModal(selectedGym, 'cancel')}
                    className="min-h-[40px] px-3.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    Cancel Tenant
                  </button>
                )}
                <button
                  type="button"
                  data-testid="modal-delete-tenant-btn"
                  disabled={busyId === selectedGym.id}
                  onClick={() => openDeleteTenantModal(selectedGym)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-400 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {selectedGym.deletionState === 'FAILED'
                      ? 'Retry Delete Tenant'
                      : 'Delete Tenant'}
                  </span>
                </button>
              </div>
            </section>
          </div>
        ) : (
          data &&
          metrics &&
          billingSummary && (
            <>
              {/* ==================== OVERVIEW SECTION ==================== */}
              {section === 'dashboard' && (
                <div className="space-y-4 sm:space-y-5">
                  {/* Compact Executive KPI Strip (MRR, ARR, Active Gyms, Total Members) */}
                  <section
                    aria-label="Platform SaaS KPIs"
                    className="space-y-3.5"
                  >
                    <div
                      data-testid="overview-kpi-strip"
                      className="rounded-2xl bg-[#111315] border border-[#22272B] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#1E2226]"
                    >
                      <div className="p-4 sm:p-5 space-y-1">
                        <span className="text-[11px] font-medium text-[#8C949C] block">
                          MRR (Active Recurring)
                        </span>
                        <p
                          data-testid="kpi-mrr"
                          className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-400"
                        >
                          {formatCurrencyMinor(metrics.mrrMinor, 'INR')}
                        </p>
                        <p className="text-[11px] text-[#737D87]">
                          Normalized monthly plans
                        </p>
                      </div>

                      <div className="p-4 sm:p-5 space-y-1 border-l border-[#1E2226] lg:border-l-0">
                        <span className="text-[11px] font-medium text-[#8C949C] block">
                          ARR (MRR × 12)
                        </span>
                        <p
                          data-testid="kpi-arr"
                          className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#F5F7F6]"
                        >
                          {formatCurrencyMinor(metrics.arrMinor, 'INR')}
                        </p>
                        <p className="text-[11px] text-[#737D87]">
                          Annualized run rate
                        </p>
                      </div>

                      <div className="p-4 sm:p-5 space-y-1">
                        <span className="text-[11px] font-medium text-[#8C949C] block">
                          Active Gyms
                        </span>
                        <p
                          data-testid="kpi-active-gyms"
                          className="text-xl sm:text-2xl font-bold tracking-[-0.02em] tabular-nums text-[#F5F7F6]"
                        >
                          {metrics.activeGyms}{' '}
                          <span className="text-xs font-medium text-[#7E8790]">
                            / {metrics.totalGyms}
                          </span>
                        </p>
                        <p className="text-[11px] text-[#737D87] tabular-nums">
                          {metrics.trialGyms > 0 ? `${metrics.trialGyms} trial · ` : ''}
                          {metrics.suspendedGyms} susp · {metrics.cancelledGyms} canc
                        </p>
                      </div>

                      <div className="p-4 sm:p-5 space-y-1 border-l border-[#1E2226] lg:border-l-0">
                        <span className="text-[11px] font-medium text-[#8C949C] block">
                          Members Across Gyms
                        </span>
                        <p
                          data-testid="kpi-total-members"
                          className="text-xl sm:text-2xl font-bold tracking-[-0.02em] tabular-nums text-[#F5F7F6]"
                        >
                          {metrics.totalMembers}
                        </p>
                        <p className="text-[11px] text-[#737D87] tabular-nums">
                          {metrics.activeMembers} active · +{metrics.gymGrowthRatePercent}% growth
                        </p>
                      </div>
                    </div>

                    {/* Consolidated Financial Cards: Outstanding Invoices + 2-Column Financial Summary */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
                      <article
                        data-testid="overview-outstanding-card"
                        className="lg:col-span-5 rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-[#8C949C]">
                              Outstanding Invoices
                            </span>
                            <CreditCard
                              className="w-4 h-4 text-[#6D7680]"
                              aria-hidden="true"
                            />
                          </div>
                          <p
                            data-testid="kpi-outstanding"
                            className={`text-2xl sm:text-3xl font-bold font-mono tabular-nums ${
                              metrics.outstandingInvoicesMinor > 0
                                ? 'text-amber-400'
                                : 'text-emerald-400'
                            }`}
                          >
                            {formatCurrencyMinor(metrics.outstandingInvoicesMinor, 'INR')}
                          </p>
                          <p className="text-xs text-[#7E8790] tabular-nums">
                            {billingSummary.overdueInvoiceCount} overdue{' '}
                            {billingSummary.overdueInvoiceCount === 1 ? 'invoice' : 'invoices'} ·{' '}
                            {billingSummary.pendingInvoiceCount} unpaid total (
                            {formatCurrencyMinor(metrics.outstandingInvoicesMinor, 'INR')})
                          </p>
                        </div>
                        <div className="pt-1">
                          <button
                            type="button"
                            data-testid="kpi-open-billing-button"
                            onClick={() => {
                              setBillingSearch('');
                              setBillingFilter(
                                billingSummary.overdueInvoiceCount > 0 ? 'OVERDUE' : 'ALL'
                              );
                              navigate('/platform/revenue');
                            }}
                            className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <span>Open Billing</span>
                            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </article>

                      <article
                        data-testid="overview-financial-summary-card"
                        className="lg:col-span-7 rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5"
                      >
                        <div className="grid grid-cols-2 gap-x-6 gap-y-4">
                          <div>
                            <p className="text-xs text-[#7E8790]">Cash Collected (Gross)</p>
                            <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1">
                              {formatCurrencyMinor(metrics.cashCollectedMinor, 'INR')}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-[#7E8790]">Recurring Collected (Net)</p>
                            <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
                              {formatCurrencyMinor(metrics.recurringRevenueMinor, 'INR')}
                            </p>
                            {metrics.recurringRefundsMinor > 0 && (
                              <p className="text-[11px] font-mono tabular-nums text-[#737D87] mt-0.5">
                                <span className="whitespace-nowrap">
                                  Gross {formatCurrencyMinor(metrics.recurringGrossCollectedMinor, 'INR')}
                                </span>{' '}
                                ·{' '}
                                <span className="whitespace-nowrap">
                                  −{formatCurrencyMinor(metrics.recurringRefundsMinor, 'INR')} refunded
                                </span>
                              </p>
                            )}
                          </div>
                          <div>
                            <p className="text-xs text-[#7E8790]">One-Time Revenue</p>
                            <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1">
                              {formatCurrencyMinor(metrics.oneTimeRevenueMinor, 'INR')}
                            </p>
                            {metrics.oneTimeRefundsMinor > 0 && (
                              <p className="text-[11px] font-mono tabular-nums text-[#737D87] mt-0.5">
                                <span className="whitespace-nowrap">
                                  Net {formatCurrencyMinor(metrics.oneTimeNetRevenueMinor, 'INR')}
                                </span>{' '}
                                ·{' '}
                                <span className="whitespace-nowrap">
                                  −{formatCurrencyMinor(metrics.oneTimeRefundsMinor, 'INR')} refunded
                                </span>
                              </p>
                            )}
                          </div>
                          <div>
                            <p className="text-xs text-[#7E8790]">Refunds Issued</p>
                            <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-amber-400 mt-1">
                              {formatCurrencyMinor(metrics.refundsMinor, 'INR')}
                            </p>
                          </div>
                        </div>
                      </article>
                    </div>
                  </section>

                  {/* Action Center — Gym Owner Requests + Subscription & Billing Alerts (strictly separated) */}
                  <section
                    aria-labelledby="action-center-heading"
                    data-testid="platform-action-center"
                    className="rounded-2xl bg-[#111315] border border-[#22272B] overflow-hidden"
                  >
                    <div className="px-4 sm:px-5 py-3.5 border-b border-[#1E2226] flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2
                          id="action-center-heading"
                          className="text-sm sm:text-base font-semibold text-[#F5F7F6]"
                        >
                          Action Center
                        </h2>
                        <p className="text-[11px] text-[#8C949C] mt-0.5">
                          Centralised Gym Owner requests and platform subscription alerts
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-mono tabular-nums px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                          {data.ownerRequestSummary?.unresolvedTotal ??
                            data.ownerRequests?.length ??
                            0}{' '}
                          owner{' '}
                          {(data.ownerRequestSummary?.unresolvedTotal ??
                            data.ownerRequests?.length ??
                            0) === 1
                            ? 'request'
                            : 'requests'}
                        </span>
                        <span className="text-xs font-mono tabular-nums text-[#8C949C]">
                          {data.actionItems.length}{' '}
                          {data.actionItems.length === 1 ? 'alert' : 'alerts'}
                        </span>
                      </div>
                    </div>

                    {/* Section 1: Centralised Gym Owner Requests */}
                    <div className="p-4 sm:p-5 border-b border-[#1E2226]">
                      <SuperAdminActionCentreRequests
                        ownerRequests={data.ownerRequests ?? []}
                        ignoredRequests={data.ignoredOwnerRequests ?? []}
                        summary={
                          data.ownerRequestSummary ?? {
                            pendingWhatsAppCreditRequests: 0,
                            pendingPlanSwitchRequests: 0,
                            openSupportTickets: 0,
                            unresolvedTotal: 0,
                            ignoredRequestsCount: 0,
                          }
                        }
                        busyRequestKey={busyOwnerRequestKey}
                        onOpenRequest={handleOpenOwnerRequest}
                        onIgnoreRequest={handleIgnoreOwnerRequest}
                        onRestoreRequest={handleRestoreOwnerRequest}
                      />
                    </div>

                    {/* Section 2: Existing Subscription & Billing Alerts (preserved separately) */}
                    <div className="px-4 sm:px-5 py-2.5 bg-[#0D1013]/70 border-b border-[#1A1E22] flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[#9AA3AC]">
                        Subscription &amp; Billing Alerts
                      </h3>
                      <span className="text-[11px] font-mono tabular-nums text-[#7E8790]">
                        {data.actionItems.length}{' '}
                        {data.actionItems.length === 1 ? 'item' : 'items'}
                      </span>
                    </div>

                    {data.actionItems.length === 0 ? (
                      <div className="px-6 py-8 text-center space-y-1.5">
                        <CheckCircle2
                          className="w-6 h-6 text-emerald-400 mx-auto"
                          aria-hidden="true"
                        />
                        <p className="text-sm font-semibold text-[#F5F7F6]">
                          Everything is up to date.
                        </p>
                        <p className="text-xs text-[#7E8790]">
                          No expiring subscriptions, overdue balances, pending payments, or status alerts require review.
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-[#1A1E22]">
                        {data.actionItems.map((item) => {
                          const matchedGym = data.gyms.find((g) => g.id === item.gymId) ?? null;
                          const displayCode =
                            item.gymCode || (matchedGym ? resolveDisplayGymId(matchedGym) : '');
                          const SeverityIcon =
                            item.category === 'CANCELLED_GYM'
                              ? Ban
                              : item.category === 'UPCOMING_EXPIRY' ||
                                  item.category === 'PARTIALLY_PAID' ||
                                  item.category === 'OUTSTANDING_BALANCE'
                                ? Clock
                                : item.severity === 'CRITICAL'
                                  ? AlertCircle
                                  : item.severity === 'WARNING'
                                    ? AlertTriangle
                                    : Info;
                          const severityColor =
                            item.category === 'CANCELLED_GYM'
                              ? 'text-[#A9B2BA]'
                              : item.severity === 'CRITICAL'
                                ? 'text-rose-400'
                                : item.severity === 'WARNING'
                                  ? 'text-amber-400'
                                  : 'text-emerald-400';

                          return (
                            <div
                              key={item.id}
                              data-testid={`action-item-${item.id}`}
                              data-action-category={item.category}
                              className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#15191D] transition-colors"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                  <span
                                    className={`inline-flex items-center gap-1.5 text-xs font-semibold ${severityColor}`}
                                  >
                                    <SeverityIcon
                                      className="w-3.5 h-3.5 shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span>{item.statusLabel}</span>
                                  </span>
                                  <span className="text-xs font-semibold text-[#F5F7F6]">
                                    {item.gymName}
                                  </span>
                                  {displayCode && (
                                    <span className="text-[11px] font-mono text-[#8C949C]">
                                      {displayCode}
                                    </span>
                                  )}
                                  {typeof item.metadata.amountDueMinor === 'number' &&
                                    item.metadata.amountDueMinor > 0 && (
                                      <span className="text-[11px] font-mono tabular-nums font-semibold text-amber-300 bg-amber-500/10 border border-amber-500/25 px-1.5 py-0.5 rounded-md">
                                        {formatCurrencyMinor(
                                          item.metadata.amountDueMinor,
                                          'INR'
                                        )}
                                      </span>
                                    )}
                                  {item.category === 'UPCOMING_EXPIRY' &&
                                    typeof item.metadata.daysRemaining === 'number' && (
                                      <span className="text-[11px] font-mono text-amber-300 bg-amber-500/10 border border-amber-500/25 px-1.5 py-0.5 rounded-md">
                                        {item.metadata.daysRemaining === 0
                                          ? 'Today'
                                          : `${item.metadata.daysRemaining}d left`}
                                      </span>
                                    )}
                                  {item.metadata.dueDateIso && (
                                    <span className="text-[11px] font-mono text-[#7E8790]">
                                      Due {formatDisplayDate(item.metadata.dueDateIso)}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-[#9AA3AC] leading-relaxed">
                                  {item.description}
                                </p>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                {matchedGym && (
                                  <button
                                    type="button"
                                    data-testid={`action-details-btn-${item.id}`}
                                    onClick={() => openTenantDetails(matchedGym.id, 'dashboard')}
                                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#181D22] hover:bg-[#21282F] border border-[#283038] text-xs font-semibold text-[#E5EAE8] inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                                  >
                                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>View Details</span>
                                  </button>
                                )}

                                {matchedGym &&
                                  (item.canRecordPayment ||
                                    item.primaryAction === 'RECORD_PAYMENT' ||
                                    item.secondaryAction === 'RECORD_PAYMENT') &&
                                  matchedGym.canRecordPayment && (
                                    <button
                                      type="button"
                                      data-testid={`action-record-payment-btn-${item.id}`}
                                      onClick={() => openRecordPaymentModal(matchedGym)}
                                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-semibold text-emerald-400 inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                                    >
                                      <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>Record Payment</span>
                                    </button>
                                  )}

                                {item.primaryAction === 'REVIEW_BILLING' &&
                                  !(
                                    matchedGym &&
                                    item.canRecordPayment &&
                                    matchedGym.canRecordPayment
                                  ) && (
                                    <button
                                      type="button"
                                      data-testid={`action-billing-btn-${item.id}`}
                                      onClick={() => handleActionItemClick(item)}
                                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#181D22] hover:bg-[#21282F] border border-[#283038] text-xs font-semibold text-[#E5EAE8] inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                                    >
                                      <span>Review Billing</span>
                                      <ArrowRight
                                        className="w-3.5 h-3.5 text-emerald-400"
                                        aria-hidden="true"
                                      />
                                    </button>
                                  )}

                                {item.canIgnore && (
                                  <button
                                    type="button"
                                    data-testid={`action-ignore-btn-${item.id}`}
                                    disabled={ignoringActionId === item.id}
                                    onClick={() => void handleIgnoreActionItem(item)}
                                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#14181C] hover:bg-[#1C2228] border border-[#262C33] text-xs font-semibold text-[#A9B2BA] hover:text-[#F5F7F6] inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors disabled:opacity-50 cursor-pointer"
                                  >
                                    {ignoringActionId === item.id ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                    ) : (
                                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                                    )}
                                    <span>Ignore</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* Admin Dashboard Charts: Tenant Growth, Subscription Distribution, Verified Revenue Trend, Payment Overview, Gym Tenants by State, Payments by Mode, Outstanding Revenue */}
                  <PlatformAnalyticsCharts
                    mode="full"
                    refreshKey={`${data.gyms
                      .map(
                        (g) =>
                          `${g.id}:${g.status}:${g.state ?? ''}:${g.subscription?.planId ?? ''}`
                      )
                      .join('|')}|${data.saasPayments.length}|${data.saasInvoices.length}|${
                      metrics.cashCollectedMinor
                    }|${metrics.outstandingInvoicesMinor}|${metrics.refundsMinor}`}
                  />

                  {/* Executive Snapshot: Tenant Portfolio */}
                  <section
                    data-testid="overview-tenant-snapshot"
                    className="rounded-3xl bg-[#111315] border border-[#22272B] p-5 sm:p-6 space-y-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <h2 className="text-base font-semibold text-[#F5F7F6]">
                        Tenant Portfolio Snapshot
                      </h2>
                      <button
                        type="button"
                        onClick={() => navigate('/platform/gyms')}
                        className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <span>All Tenants</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="divide-y divide-[#1A1E22] border-t border-[#1E2226]">
                      {data.gyms.slice(0, 4).map((gym) => (
                        <div
                          key={gym.id}
                          data-selected-tenant={
                            highlightedGymId === gym.id ? 'true' : undefined
                          }
                          className={`py-3 flex items-center justify-between gap-3 rounded-xl transition-colors ${
                            highlightedGymId === gym.id
                              ? 'bg-emerald-500/[0.06] px-2.5 -mx-2.5 ring-1 ring-emerald-500/25'
                              : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => openTenantDetails(gym.id, 'dashboard')}
                              className="text-sm font-semibold text-[#F5F7F6] hover:text-emerald-400 truncate block text-left transition-colors cursor-pointer"
                            >
                              {gym.name}
                            </button>
                            <p className="text-xs text-[#7E8790] mt-0.5">
                              <span className="font-mono text-[#9AA3AC]">
                                {resolveDisplayGymId(gym)}
                              </span>{' '}
                              · {gym.activeMemberCount} active / {gym.memberCount} members ·{' '}
                              {gym.subscription
                                ? formatPlanWithCycle(
                                    gym.subscription.planName,
                                    gym.subscription.billingInterval
                                  )
                                : 'No Plan'}
                            </p>
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0">
                            <div className="text-right space-y-0.5">
                              {renderGymStatus(gym.status, gym.trialExpired)}
                              <p className="text-xs font-mono tabular-nums text-[#8C949C]">
                                {formatCurrencyMinor(
                                  gym.planMrrMinor ?? gym.normalizedMrrMinor,
                                  'INR'
                                )}
                                /mo
                                {gym.status === 'TRIAL' && (
                                  <span className="text-[10px] text-sky-400 ml-1">
                                    (Trial)
                                  </span>
                                )}
                              </p>
                            </div>
                            <button
                              type="button"
                              data-testid={`overview-inspect-btn-${gym.id}`}
                              onClick={() =>
                                launchTenantInspection({
                                  id: gym.id,
                                  name: gym.name,
                                })
                              }
                              title={`Inspect ${gym.name}`}
                              className="min-h-[34px] px-2.5 rounded-lg bg-[#161B1F] hover:bg-[#1E252B] border border-[#283038] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <span>Inspect</span>
                              <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              )}

              {/* ==================== GYM TENANTS SECTION ==================== */}
              {section === 'gyms' && (
                <div className="space-y-4">
                  {/* Search, Status Filter, Sort & Add Action Bar */}
                  <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 min-w-0">
                      <div className="relative flex-1 min-w-0">
                        <Search
                          className="w-4 h-4 text-[#6D7680] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          data-testid="gym-search-input"
                          value={gymSearch}
                          onChange={(e) => setGymSearch(e.target.value)}
                          placeholder="Search by gym, owner, city, state, or ID..."
                          className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          data-testid="export-tenants-csv-btn"
                          onClick={handleExportTenantsCsv}
                          disabled={filteredGyms.length === 0}
                          className="min-h-[42px] px-3.5 rounded-xl bg-[#181D22] hover:bg-[#222A31] border border-[#283038] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                          <span className="whitespace-nowrap">Export CSV</span>
                        </button>
                        <button
                          type="button"
                          data-testid="add-gym-tenant-button"
                          onClick={() => setShowCreateModal(true)}
                          className="min-h-[42px] px-3.5 sm:px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                        >
                          <Plus className="w-4 h-4" aria-hidden="true" />
                          <span className="whitespace-nowrap">Add Gym Tenant</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div
                        role="group"
                        aria-label="Filter tenants by status"
                        className="flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 rounded-xl bg-[#0B0D0F] border border-[#1E2226] w-full sm:w-auto"
                      >
                        {(['ALL', 'TRIAL', 'ACTIVE', 'SUSPENDED', 'CANCELLED'] as const).map(
                          (status) => (
                            <button
                              key={status}
                              type="button"
                              data-testid={`gym-filter-${status.toLowerCase()}`}
                              onClick={() => setGymStatusFilter(status)}
                              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                gymStatusFilter === status
                                  ? 'bg-[#1D2329] text-[#F5F7F6]'
                                  : 'text-[#848D95] hover:text-[#D6DCE2]'
                              }`}
                            >
                              {status === 'ALL'
                                ? 'All'
                                : status.charAt(0) + status.slice(1).toLowerCase()}
                            </button>
                          )
                        )}
                      </div>

                      <select
                        aria-label="Sort gym tenants"
                        value={gymSort}
                        onChange={(e) => setGymSort(e.target.value as GymSortOption)}
                        className="min-h-[42px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs font-semibold text-[#D6DCE2] focus:outline-none focus:border-emerald-500 w-full sm:w-auto"
                      >
                        <option value="newest">Sort: Newest</option>
                        <option value="name">Sort: Name (A–Z)</option>
                        <option value="members">Sort: Most Members</option>
                        <option value="mrr">Sort: Highest MRR</option>
                      </select>
                    </div>
                  </section>

                  {/* Tenant Results */}
                  {filteredGyms.length === 0 ? (
                    <div className="rounded-3xl bg-[#111315] border border-[#22272B] px-6 py-12 text-center space-y-2">
                      <Building2
                        className="w-7 h-7 text-[#6D7680] mx-auto"
                        aria-hidden="true"
                      />
                      <p className="text-sm font-semibold text-[#F5F7F6]">
                        No gym tenants match your filters.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setGymSearch('');
                          setGymStatusFilter('ALL');
                        }}
                        className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                      >
                        Clear search &amp; filters
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Desktop Table (md+) */}
                      <section className="hidden md:block rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden">
                        <div className="px-6 py-4 border-b border-[#1E2226] flex items-center justify-between">
                          <h2 className="text-base font-semibold text-[#F5F7F6]">
                            Registered Gym Tenants
                          </h2>
                          <span className="text-xs font-mono tabular-nums text-[#7E8790]">
                            Showing {filteredGyms.length} of {data.gyms.length} gyms
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="border-b border-[#1E2226] text-[11px] uppercase tracking-wider text-[#7E8790]">
                                <th className="py-3.5 px-5 font-medium">Gym, Owner &amp; Location</th>
                                <th className="py-3.5 px-4 font-medium">Status</th>
                                <th className="py-3.5 px-4 font-medium">Plan &amp; Tenure</th>
                                <th className="py-3.5 px-4 font-medium">Members</th>
                                <th className="py-3.5 px-4 font-medium">Billing</th>
                                <th className="py-3.5 px-5 font-medium text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#1A1E22] text-sm">
                              {filteredGyms.map((gym) => {
                                const cityState = formatGymCityState(
                                  gym.city ?? gym.settings.city,
                                  gym.state ?? gym.settings.state
                                );
                                const billingFlags = resolveTenantCardBillingFlags({
                                  status: gym.status,
                                  paymentStatus: gym.paymentStatus,
                                  trialEndDateIso: gym.trialEndDateIso,
                                  trialExpired: gym.trialExpired,
                                  openInvoiceDueDateIso: gym.openInvoiceDueDateIso,
                                  openInvoiceOverdue: gym.openInvoiceOverdue,
                                  nextBillingDateIso: gym.nextBillingDateIso,
                                  nextBillingStatusLabel: gym.nextBillingStatusLabel,
                                  lastPaymentDateIso: gym.lastPaymentDateIso,
                                  isActiveUnpaidTrial: isActiveUnpaidTrial(gym),
                                });
                                const cardActions = resolveTenantCardActionsVisibility({
                                  canRecordPayment: gym.canRecordPayment,
                                  canReactivate: gym.canReactivate,
                                  deletionState: gym.deletionState ?? null,
                                  gymStatus: gym.status,
                                });
                                return (
                                <tr
                                  key={gym.id}
                                  data-testid={`gym-row-${gym.id}`}
                                  data-selected-tenant={
                                    highlightedGymId === gym.id ? 'true' : undefined
                                  }
                                  className={`transition-colors ${
                                    highlightedGymId === gym.id
                                      ? 'bg-emerald-500/[0.07] hover:bg-emerald-500/[0.1]'
                                      : 'hover:bg-[#15191D]'
                                  }`}
                                >
                                  <td className="py-4 px-5">
                                    <p className="font-semibold text-[#F5F7F6]">{gym.name}</p>
                                    <p className="text-xs text-[#A9B2BA] mt-0.5">
                                      <span>{gym.ownerName}</span>
                                      {cityState && (
                                        <span className="text-[#7E8790]"> · {cityState}</span>
                                      )}
                                    </p>
                                    <p className="text-[11px] font-mono text-[#7E8790] mt-0.5 whitespace-nowrap">
                                      <span className="text-emerald-400/90 font-semibold">
                                        {resolveDisplayGymId(gym)}
                                      </span>
                                      {highlightedGymId === gym.id && (
                                        <span
                                          data-testid={`gym-selected-indicator-${gym.id}`}
                                          className="text-emerald-400 font-semibold"
                                        >
                                          {' · Selected'}
                                        </span>
                                      )}
                                      {gym.deletionState === 'FAILED' && (
                                        <span className="text-rose-400 font-semibold">
                                          {' · Deletion Failed'}
                                        </span>
                                      )}
                                    </p>
                                  </td>
                                  <td className="py-4 px-4">
                                    {renderGymStatus(gym.status, gym.trialExpired)}
                                  </td>
                                  <td className="py-4 px-4">
                                    <p className="text-sm font-medium text-[#E5EAE8]">
                                      {gym.resolvedPlanName ??
                                        gym.subscription?.planName ??
                                        'No active plan'}
                                    </p>
                                    <p className="text-xs text-[#8C949C] mt-0.5">
                                      {gym.subscription
                                        ? formatBillingIntervalLabel(
                                            gym.subscription.billingInterval
                                          )
                                        : '—'}
                                      {gym.subscription && (
                                        <span className="font-mono tabular-nums text-[#7E8790]">
                                          {' · '}
                                          {formatCurrencyMinor(
                                            gym.subscription.priceMinor,
                                            'INR'
                                          )}
                                        </span>
                                      )}
                                    </p>
                                    <p
                                      data-testid={`gym-plan-mrr-${gym.id}`}
                                      className="text-[11px] font-mono tabular-nums text-emerald-400/90 mt-0.5"
                                    >
                                      Plan MRR:{' '}
                                      {formatCurrencyMinor(
                                        gym.planMrrMinor ?? gym.normalizedMrrMinor,
                                        'INR'
                                      )}
                                      /mo
                                      {gym.status === 'TRIAL' && (
                                        <span className="text-sky-400 font-sans ml-1">
                                          (Trial)
                                        </span>
                                      )}
                                    </p>
                                  </td>
                                  <td className="py-4 px-4 font-mono tabular-nums text-[#D6DCE2] whitespace-nowrap">
                                    <p>{gym.memberCount} total</p>
                                    <p className="text-xs text-[#7E8790]">
                                      {gym.activeMemberCount} active
                                    </p>
                                  </td>
                                  <td className="py-4 px-4 whitespace-nowrap">
                                    <div className="space-y-1">
                                      <div className="flex items-center gap-2">
                                        {renderBillingStatus(gym.paymentStatus)}
                                        {gym.outstandingMinor > 0 && (
                                          <span
                                            data-testid={`gym-outstanding-${gym.id}`}
                                            className="text-xs font-mono tabular-nums font-semibold text-amber-300"
                                          >
                                            {formatCurrencyMinor(gym.outstandingMinor, 'INR')} due
                                          </span>
                                        )}
                                      </div>
                                      {gym.trialEndDateIso && (
                                        <p
                                          data-testid={`gym-trial-end-${gym.id}`}
                                          className="text-xs text-[#A9B2BA]"
                                        >
                                          {gym.trialExpired
                                            ? `Trial ended: ${formatDisplayDate(gym.trialEndDateIso)}`
                                            : `Trial ends: ${formatDisplayDate(gym.trialEndDateIso)}${
                                                typeof gym.trialDaysRemaining === 'number'
                                                  ? ` (${gym.trialDaysRemaining}d left)`
                                                  : ''
                                              }`}
                                        </p>
                                      )}
                                      {billingFlags.showInvoiceDue &&
                                        gym.openInvoiceDueDateIso && (
                                          <p
                                            data-testid={`gym-invoice-due-${gym.id}`}
                                            className={`text-xs ${
                                              gym.openInvoiceOverdue
                                                ? 'text-rose-400 font-medium'
                                                : 'text-amber-300'
                                            }`}
                                          >
                                            Invoice due:{' '}
                                            {formatDisplayDate(
                                              gym.openInvoiceDueDateIso
                                            )}
                                          </p>
                                        )}
                                      {billingFlags.showNextBilling && (
                                        <p
                                          data-testid={`gym-next-billing-${gym.id}`}
                                          className="text-xs text-[#A9B2BA]"
                                        >
                                          Next billing:{' '}
                                          <span className="text-[#E5EAE8] font-medium">
                                            {gym.nextBillingDateIso
                                              ? formatDisplayDate(
                                                  gym.nextBillingDateIso
                                                )
                                              : (gym.nextBillingStatusLabel ??
                                                'Awaiting payment')}
                                          </span>
                                        </p>
                                      )}
                                      {billingFlags.showLastPayment && (
                                        <p
                                          data-testid={`gym-last-payment-${gym.id}`}
                                          className="text-[11px] text-[#737D87]"
                                        >
                                          Last payment:{' '}
                                          {gym.lastPaymentDateIso
                                            ? formatDisplayDate(
                                                gym.lastPaymentDateIso
                                              )
                                            : 'None yet'}
                                        </p>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-4 px-5 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                                      {cardActions.showInspectTenant && (
                                        <button
                                          type="button"
                                          data-testid={`gym-inspect-btn-${gym.id}`}
                                          onClick={() =>
                                            launchTenantInspection({
                                              id: gym.id,
                                              name: gym.name,
                                            })
                                          }
                                          className="min-h-[34px] px-2.5 rounded-lg bg-[#1A2026] hover:bg-[#232B33] border border-amber-500/35 text-xs font-semibold text-amber-300 inline-flex items-center gap-1 cursor-pointer"
                                        >
                                          <span>Inspect Tenant</span>
                                          <ArrowUpRight
                                            className="w-3.5 h-3.5"
                                            aria-hidden="true"
                                          />
                                        </button>
                                      )}
                                      {cardActions.showRecordPayment && (
                                        <button
                                          type="button"
                                          data-testid={`gym-record-payment-btn-${gym.id}`}
                                          onClick={() => openRecordPaymentModal(gym)}
                                          className="min-h-[34px] px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-semibold text-emerald-400 inline-flex items-center gap-1 cursor-pointer"
                                        >
                                          <CreditCard
                                            className="w-3.5 h-3.5"
                                            aria-hidden="true"
                                          />
                                          <span>Record Payment</span>
                                        </button>
                                      )}
                                      {cardActions.showViewDetails && (
                                        <button
                                          type="button"
                                          data-testid={`gym-details-btn-${gym.id}`}
                                          onClick={() =>
                                            openTenantDetails(gym.id, 'gyms')
                                          }
                                          className="min-h-[34px] px-2.5 rounded-lg bg-[#191F24] hover:bg-[#222A31] border border-[#283038] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-1 cursor-pointer"
                                        >
                                          <Eye
                                            className="w-3.5 h-3.5"
                                            aria-hidden="true"
                                          />
                                          <span>View Details</span>
                                        </button>
                                      )}
                                      {cardActions.showReactivate && (
                                        <button
                                          type="button"
                                          data-testid={`gym-reactivate-btn-${gym.id}`}
                                          disabled={busyId === gym.id}
                                          onClick={() =>
                                            openConfirmActionModal(
                                              gym,
                                              'reactivate'
                                            )
                                          }
                                          className="min-h-[34px] px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-400 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                                        >
                                          Reactivate
                                        </button>
                                      )}
                                      {cardActions.showDeleteTenant && (
                                        <button
                                          type="button"
                                          data-testid={`gym-delete-btn-${gym.id}`}
                                          disabled={busyId === gym.id}
                                          onClick={() =>
                                            openDeleteTenantModal(gym)
                                          }
                                          className="min-h-[34px] px-2.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-400 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                                        >
                                          <Trash2
                                            className="w-3 h-3"
                                            aria-hidden="true"
                                          />
                                          <span>
                                            {gym.deletionState === 'FAILED'
                                              ? 'Retry Delete'
                                              : 'Delete Tenant'}
                                          </span>
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </section>

                      {/* Mobile Cards (< md) — Clean Tenant Billing Hierarchy & Zero Overflow */}
                      <section className="md:hidden space-y-3">
                        <div className="flex items-center justify-between px-1">
                          <h2 className="text-sm font-semibold text-[#F5F7F6]">
                            Registered Gym Tenants
                          </h2>
                          <span className="text-xs font-mono tabular-nums text-[#7E8790]">
                            {filteredGyms.length} of {data.gyms.length}
                          </span>
                        </div>
                        {filteredGyms.map((gym) => {
                          const cityState = formatGymCityState(
                            gym.city ?? gym.settings.city,
                            gym.state ?? gym.settings.state
                          );
                          const billingFlags = resolveTenantCardBillingFlags({
                            status: gym.status,
                            paymentStatus: gym.paymentStatus,
                            trialEndDateIso: gym.trialEndDateIso,
                            trialExpired: gym.trialExpired,
                            openInvoiceDueDateIso: gym.openInvoiceDueDateIso,
                            openInvoiceOverdue: gym.openInvoiceOverdue,
                            nextBillingDateIso: gym.nextBillingDateIso,
                            nextBillingStatusLabel: gym.nextBillingStatusLabel,
                            lastPaymentDateIso: gym.lastPaymentDateIso,
                            isActiveUnpaidTrial: isActiveUnpaidTrial(gym),
                          });
                          const cardActions = resolveTenantCardActionsVisibility({
                            canRecordPayment: gym.canRecordPayment,
                            canReactivate: gym.canReactivate,
                            deletionState: gym.deletionState ?? null,
                            gymStatus: gym.status,
                          });
                          return (
                          <article
                            key={gym.id}
                            data-testid={`gym-mobile-card-${gym.id}`}
                            data-selected-tenant={
                              highlightedGymId === gym.id ? 'true' : undefined
                            }
                            className={`rounded-2xl bg-[#111315] border p-4 space-y-3.5 transition-colors ${
                              highlightedGymId === gym.id
                                ? 'border-emerald-500/45 ring-1 ring-emerald-500/25'
                                : 'border-[#22272B]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-base font-semibold text-[#F5F7F6] truncate">
                                  {gym.name}
                                </p>
                                <p className="text-[11px] font-mono text-emerald-400/90 mt-0.5">
                                  {resolveDisplayGymId(gym)}
                                </p>
                                <p className="text-xs text-[#A9B2BA] truncate mt-0.5">
                                  {gym.ownerName}
                                  {cityState ? ` · ${cityState}` : ''}
                                </p>
                                <p className="text-xs text-[#8C949C] truncate mt-0.5">
                                  {gym.resolvedPlanName ??
                                    gym.subscription?.planName ??
                                    'No active plan'}
                                  {gym.subscription
                                    ? ` · ${formatBillingIntervalLabel(
                                        gym.subscription.billingInterval
                                      )}`
                                    : ''}
                                </p>
                              </div>
                              <div className="shrink-0">
                                {renderGymStatus(gym.status, gym.trialExpired)}
                              </div>
                            </div>

                            {/* Uniform left-aligned 2-column billing info grid */}
                            <div className="grid grid-cols-2 gap-x-4 gap-y-3 pt-3 border-t border-[#1D2227] text-xs">
                              <div className="min-w-0">
                                <p className="text-[#7E8790]">Payment Status</p>
                                <div className="mt-1">
                                  {renderBillingStatus(gym.paymentStatus)}
                                </div>
                              </div>
                              <div className="min-w-0">
                                <p className="text-[#7E8790]">Amount Due</p>
                                <p
                                  data-testid={`gym-mobile-amount-due-${gym.id}`}
                                  className={`font-mono tabular-nums font-semibold mt-1 ${
                                    gym.outstandingMinor > 0
                                      ? 'text-amber-300'
                                      : 'text-emerald-400'
                                  }`}
                                >
                                  {formatCurrencyMinor(gym.outstandingMinor, 'INR')}
                                </p>
                              </div>
                              {billingFlags.showTrialEnd && gym.trialEndDateIso && (
                                <div className="min-w-0">
                                  <p className="text-[#7E8790]">
                                    {gym.trialExpired ? 'Trial Ended' : 'Trial Ends'}
                                  </p>
                                  <p className="font-medium text-[#E5EAE8] mt-0.5">
                                    {formatDisplayDate(gym.trialEndDateIso)}
                                  </p>
                                </div>
                              )}
                              {billingFlags.showInvoiceDue &&
                                gym.openInvoiceDueDateIso && (
                                  <div className="min-w-0">
                                    <p className="text-[#7E8790]">Invoice Due</p>
                                    <p
                                      data-testid={`gym-mobile-invoice-due-${gym.id}`}
                                      className={`font-medium mt-0.5 ${
                                        gym.openInvoiceOverdue
                                          ? 'text-rose-400'
                                          : 'text-amber-300'
                                      }`}
                                    >
                                      {formatDisplayDate(
                                        gym.openInvoiceDueDateIso
                                      )}
                                    </p>
                                  </div>
                                )}
                              {billingFlags.showNextBilling && (
                                <div
                                  className="min-w-0"
                                  data-testid={`gym-mobile-next-billing-${gym.id}`}
                                >
                                  <p className="text-[#7E8790]">Next Billing</p>
                                  <p className="font-medium text-[#E5EAE8] mt-0.5">
                                    {gym.nextBillingDateIso
                                      ? formatDisplayDate(gym.nextBillingDateIso)
                                      : (gym.nextBillingStatusLabel ??
                                        'Awaiting payment')}
                                  </p>
                                </div>
                              )}
                              {billingFlags.showLastPayment && (
                                <div
                                  className="min-w-0"
                                  data-testid={`gym-mobile-last-payment-${gym.id}`}
                                >
                                  <p className="text-[#7E8790]">Last Payment</p>
                                  <p className="font-medium text-[#D6DCE2] mt-0.5">
                                    {gym.lastPaymentDateIso
                                      ? formatDisplayDate(gym.lastPaymentDateIso)
                                      : 'None yet'}
                                  </p>
                                </div>
                              )}
                              {billingFlags.showTrialRemaining && (
                                <div className="min-w-0">
                                  <p className="text-[#7E8790]">Trial Remaining</p>
                                  <p className="font-medium text-emerald-400 mt-0.5">
                                    {typeof gym.trialDaysRemaining === 'number'
                                      ? `${gym.trialDaysRemaining} days left`
                                      : 'Active Trial'}
                                  </p>
                                </div>
                              )}
                              <div className="min-w-0">
                                <p className="text-[#7E8790]">Plan MRR</p>
                                <p className="font-mono tabular-nums text-[#D6DCE2] mt-0.5">
                                  {formatCurrencyMinor(
                                    gym.planMrrMinor ?? gym.normalizedMrrMinor,
                                    'INR'
                                  )}
                                  /mo
                                  {gym.status === 'TRIAL' && (
                                    <span className="block text-[10px] font-sans text-sky-400">
                                      Trial · Not counted in revenue
                                    </span>
                                  )}
                                </p>
                              </div>
                              <div className="min-w-0">
                                <p className="text-[#7E8790]">Members</p>
                                <p className="font-mono tabular-nums text-[#D6DCE2] mt-0.5">
                                  {gym.activeMemberCount} / {gym.memberCount}{' '}
                                  active
                                </p>
                              </div>
                            </div>

                            {/* Clean compact two-column action grid */}
                            <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2 pt-3 border-t border-[#1D2227]">
                              {cardActions.showInspectTenant && (
                                <button
                                  type="button"
                                  data-testid={`gym-inspect-mobile-btn-${gym.id}`}
                                  onClick={() =>
                                    launchTenantInspection({
                                      id: gym.id,
                                      name: gym.name,
                                    })
                                  }
                                  className="min-h-[40px] px-3 rounded-xl bg-[#1A2026] hover:bg-[#232B33] border border-amber-500/35 text-xs font-semibold text-amber-300 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                                >
                                  <span>Inspect Tenant</span>
                                  <ArrowUpRight
                                    className="w-3.5 h-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                </button>
                              )}
                              {cardActions.showRecordPayment && (
                                <button
                                  type="button"
                                  data-testid={`gym-record-payment-mobile-btn-${gym.id}`}
                                  onClick={() => openRecordPaymentModal(gym)}
                                  className="min-h-[40px] px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-semibold text-emerald-400 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                                >
                                  <CreditCard
                                    className="w-3.5 h-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>Record Payment</span>
                                </button>
                              )}
                              {cardActions.showViewDetails && (
                                <button
                                  type="button"
                                  data-testid={`gym-details-mobile-btn-${gym.id}`}
                                  onClick={() =>
                                    openTenantDetails(gym.id, 'gyms')
                                  }
                                  className="min-h-[40px] px-3 rounded-xl bg-[#181D22] hover:bg-[#222A31] border border-[#283038] text-xs font-semibold text-[#F5F7F6] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                                >
                                  <Eye
                                    className="w-3.5 h-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>View Details</span>
                                </button>
                              )}
                              {cardActions.showReactivate && (
                                <button
                                  type="button"
                                  data-testid={`gym-reactivate-mobile-btn-${gym.id}`}
                                  disabled={busyId === gym.id}
                                  onClick={() =>
                                    openConfirmActionModal(gym, 'reactivate')
                                  }
                                  className="min-h-[40px] px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-400 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                                >
                                  <CheckCircle2
                                    className="w-3.5 h-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>Reactivate</span>
                                </button>
                              )}
                              {cardActions.showDeleteTenant && (
                                <button
                                  type="button"
                                  data-testid={`gym-delete-mobile-btn-${gym.id}`}
                                  disabled={busyId === gym.id}
                                  onClick={() => openDeleteTenantModal(gym)}
                                  className="min-h-[40px] px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-400 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                                >
                                  <Trash2
                                    className="w-3.5 h-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {gym.deletionState === 'FAILED'
                                      ? 'Retry Delete'
                                      : 'Delete Tenant'}
                                  </span>
                                </button>
                              )}
                            </div>
                          </article>
                          );
                        })}
                      </section>
                    </>
                  )}
                </div>
              )}

              {/* ==================== BILLING & REVENUE SECTION ==================== */}
              {section === 'revenue' && billingSubView === 'invoices' && (
                <AllInvoicesView
                  invoices={directoryInvoices}
                  totalCount={data.saasInvoices.length}
                  search={allInvoicesSearch}
                  onSearchChange={setAllInvoicesSearch}
                  statusFilter={allInvoicesFilter}
                  onStatusFilterChange={setAllInvoicesFilter}
                  monthFilter={allInvoicesMonth}
                  onMonthFilterChange={setAllInvoicesMonth}
                  sortOrder={allInvoicesSort}
                  onSortOrderChange={setAllInvoicesSort}
                  defaultYear={Number(
                    (data.platformTodayIso ?? '2026-01-01').slice(0, 4)
                  )}
                  activeMonths={availableInvoiceMonths}
                  highlightedGymId={highlightedGymId}
                  canRecordPaymentForGym={(gymId) =>
                    Boolean(data.gyms.find((g) => g.id === gymId)?.canRecordPayment)
                  }
                  renderStatus={renderBillingStatus}
                  onRecordPaymentForGym={(gymId) => {
                    const matched = data.gyms.find((g) => g.id === gymId);
                    if (matched) openRecordPaymentModal(matched);
                  }}
                  onViewInvoiceDetails={(inv) => setDetailsInvoice(inv)}
                  onDownloadInvoice={(inv) => handleDownloadInvoice(inv)}
                  onShareInvoice={(inv) => setShareInvoice(inv)}
                  onExportCsv={handleExportInvoicesCsv}
                  onBack={returnToBillingOverview}
                />
              )}

              {section === 'revenue' && billingSubView === 'transactions' && (
                <AllTransactionsView
                  transactions={directoryTransactions}
                  totalCount={data.saasPayments.length}
                  search={allTransactionsSearch}
                  onSearchChange={setAllTransactionsSearch}
                  statusFilter={allTransactionsFilter}
                  onStatusFilterChange={setAllTransactionsFilter}
                  monthFilter={allTransactionsMonth}
                  onMonthFilterChange={setAllTransactionsMonth}
                  sortOrder={allTransactionsSort}
                  onSortOrderChange={setAllTransactionsSort}
                  defaultYear={Number(
                    (data.platformTodayIso ?? '2026-01-01').slice(0, 4)
                  )}
                  activeMonths={availableBillingMonths}
                  renderStatus={renderSaasPaymentStatus}
                  verifyingPaymentId={verifyingPaymentId}
                  onVerifyPayment={(paymentId) => {
                    void handleVerifyPendingPayment(paymentId);
                  }}
                  onExportCsv={handleExportPaymentsCsv}
                  onBack={returnToBillingOverview}
                />
              )}

              {section === 'revenue' && billingSubView === 'overview' && (
                <div className="space-y-4 sm:space-y-5">
                  {/* Consolidated Financial Layout: Compact Recurring Strip + Outstanding Invoices + 2-Column Financial Summary */}
                  <section
                    aria-label="Platform SaaS financial metrics"
                    className="space-y-3.5"
                  >
                    {/* Compact Recurring & Net Strip */}
                    <div
                      data-testid="billing-recurring-strip"
                      className="rounded-2xl bg-[#111315] border border-[#22272B] grid grid-cols-3 divide-x divide-[#1E2226]"
                    >
                      <div className="px-3.5 sm:px-5 py-3.5">
                        <span className="text-[11px] text-[#8C949C] block truncate">
                          MRR (Recurring)
                        </span>
                        <p className="text-base sm:text-xl font-bold font-mono tabular-nums text-emerald-400 mt-0.5">
                          {formatCurrencyMinor(metrics.mrrMinor, 'INR')}
                        </p>
                      </div>
                      <div className="px-3.5 sm:px-5 py-3.5">
                        <span className="text-[11px] text-[#8C949C] block truncate">
                          ARR (MRR × 12)
                        </span>
                        <p className="text-base sm:text-xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-0.5">
                          {formatCurrencyMinor(metrics.arrMinor, 'INR')}
                        </p>
                      </div>
                      <div className="px-3.5 sm:px-5 py-3.5">
                        <span className="text-[11px] text-[#8C949C] block truncate">
                          Net Cash
                        </span>
                        <p
                          data-testid="billing-net-cash"
                          className="text-base sm:text-xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-0.5"
                        >
                          {formatCurrencyMinor(billingPeriodTotals.netCashMinor, 'INR')}
                        </p>
                      </div>
                    </div>

                    {/* Grouped 2-Card Financial Summary Row */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
                      {/* Outstanding Invoices Summary Card */}
                      <article
                        data-testid="billing-outstanding-card"
                        className="lg:col-span-5 rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 flex flex-col justify-center space-y-1.5"
                      >
                        <span className="text-xs font-medium text-[#8C949C]">
                          Outstanding Invoices
                        </span>
                        <p
                          data-testid="billing-outstanding-amount"
                          className={`text-2xl sm:text-3xl font-bold font-mono tabular-nums ${
                            metrics.outstandingInvoicesMinor > 0
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                          }`}
                        >
                          {formatCurrencyMinor(metrics.outstandingInvoicesMinor, 'INR')}
                        </p>
                        <p className="text-xs text-[#7E8790] tabular-nums">
                          {billingSummary.overdueInvoiceCount} overdue ·{' '}
                          {billingSummary.pendingInvoiceCount} unpaid total (
                          {formatCurrencyMinor(metrics.outstandingInvoicesMinor, 'INR')})
                        </p>
                      </article>

                      {/* Single Grouped 2-Column Financial Summary Card */}
                      <article
                        data-testid="billing-financial-summary-card"
                        className="lg:col-span-7 rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-3"
                      >
                        {billingMonth && (
                          <div
                            data-testid="billing-active-month-banner"
                            className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#1E2226] text-xs"
                          >
                            <span className="text-[#9AA3AC]">
                              Showing transactions for{' '}
                              <span className="font-semibold text-emerald-400">
                                {formatBillingMonthLabel(billingMonth)}
                              </span>
                            </span>
                            <button
                              type="button"
                              data-testid="billing-summary-reset-month-btn"
                              onClick={() => setBillingMonth(null)}
                              className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer shrink-0"
                            >
                              All Time
                            </button>
                          </div>
                        )}
                        <div className="grid grid-cols-2 gap-x-6 gap-y-4">
                          <div>
                            <p className="text-xs text-[#7E8790]">Cash Collected (Gross)</p>
                            <p
                              data-testid="billing-cash-gross"
                              className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1"
                            >
                              {formatCurrencyMinor(
                                billingPeriodTotals.cashCollectedGrossMinor,
                                'INR'
                              )}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-[#7E8790]">Recurring Collected (Net)</p>
                            <p
                              data-testid="billing-recurring-net"
                              className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-400 mt-1"
                            >
                              {formatCurrencyMinor(
                                billingPeriodTotals.recurringCollectedNetMinor,
                                'INR'
                              )}
                            </p>
                            {billingPeriodTotals.recurringRefundsMinor > 0 && (
                              <p
                                data-testid="billing-recurring-gross-sub"
                                className="text-[11px] font-mono tabular-nums text-[#737D87] mt-0.5"
                              >
                                <span className="whitespace-nowrap">
                                  Gross{' '}
                                  {formatCurrencyMinor(
                                    billingPeriodTotals.recurringGrossCollectedMinor,
                                    'INR'
                                  )}
                                </span>{' '}
                                ·{' '}
                                <span className="whitespace-nowrap">
                                  −
                                  {formatCurrencyMinor(
                                    billingPeriodTotals.recurringRefundsMinor,
                                    'INR'
                                  )}{' '}
                                  refunded
                                </span>
                              </p>
                            )}
                          </div>
                          <div>
                            <p className="text-xs text-[#7E8790]">One-Time Revenue</p>
                            <p
                              data-testid="billing-one-time"
                              className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1"
                            >
                              {formatCurrencyMinor(
                                billingPeriodTotals.oneTimeRevenueMinor,
                                'INR'
                              )}
                            </p>
                            {billingPeriodTotals.oneTimeRefundsMinor > 0 && (
                              <p
                                data-testid="billing-one-time-net-sub"
                                className="text-[11px] font-mono tabular-nums text-[#737D87] mt-0.5"
                              >
                                <span className="whitespace-nowrap">
                                  Net{' '}
                                  {formatCurrencyMinor(
                                    billingPeriodTotals.oneTimeNetRevenueMinor,
                                    'INR'
                                  )}
                                </span>{' '}
                                ·{' '}
                                <span className="whitespace-nowrap">
                                  −
                                  {formatCurrencyMinor(
                                    billingPeriodTotals.oneTimeRefundsMinor,
                                    'INR'
                                  )}{' '}
                                  refunded
                                </span>
                              </p>
                            )}
                          </div>
                          <div>
                            <p className="text-xs text-[#7E8790]">Refunds Issued</p>
                            <p
                              data-testid="billing-refunds"
                              className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-amber-400 mt-1"
                            >
                              {formatCurrencyMinor(
                                billingPeriodTotals.refundsIssuedMinor,
                                'INR'
                              )}
                            </p>
                          </div>
                        </div>
                      </article>
                    </div>
                  </section>

                  {/* Billing Search, Month & Status Filter Controls */}
                  <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 min-w-0">
                      <div className="relative flex-1 min-w-0">
                        <Search
                          className="w-4 h-4 text-[#6D7680] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          data-testid="billing-search-input"
                          value={billingSearch}
                          onChange={(e) => setBillingSearch(e.target.value)}
                          placeholder="Search by gym name, tenant ID, or invoice ID..."
                          className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500"
                        />
                      </div>

                      <SaasMonthPicker
                        value={billingMonth}
                        defaultYear={Number(
                          (data.platformTodayIso ?? '2026-01-01').slice(0, 4)
                        )}
                        activeMonths={availableBillingMonths}
                        onChange={setBillingMonth}
                      />
                    </div>

                    <div
                      role="group"
                      aria-label="Filter billing records"
                      className="flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 rounded-xl bg-[#0B0D0F] border border-[#1E2226] w-full lg:w-auto"
                    >
                      {(['ALL', 'PAID', 'PENDING', 'OVERDUE', 'REFUNDED'] as const).map(
                        (opt) => (
                          <button
                            key={opt}
                            type="button"
                            data-testid={`billing-filter-${opt.toLowerCase()}`}
                            onClick={() => setBillingFilter(opt)}
                            className={`min-h-[36px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                              billingFilter === opt
                                ? 'bg-[#1D2329] text-[#F5F7F6]'
                                : 'text-[#848D95] hover:text-[#D6DCE2]'
                            }`}
                          >
                            {opt === 'ALL'
                              ? 'All'
                              : opt.charAt(0) + opt.slice(1).toLowerCase()}
                          </button>
                        )
                      )}
                    </div>
                  </section>

                  {/* SaaS Subscription Invoices — Compact 3-Item Preview */}
                  <section
                    data-testid="saas-invoices-section"
                    className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden"
                  >
                    <div className="px-5 sm:px-6 py-3.5 border-b border-[#1E2226] flex items-center justify-between gap-2">
                      <h2 className="text-base font-semibold text-[#F5F7F6]">
                        SaaS Subscription Invoices
                      </h2>
                      <span
                        data-testid="saas-invoices-preview-count"
                        className="text-xs font-mono tabular-nums text-[#7E8790]"
                      >
                        {filteredInvoices.length > BILLING_PREVIEW_LIMIT
                          ? `Showing ${previewInvoices.length} of ${filteredInvoices.length}`
                          : `${filteredInvoices.length} ${filteredInvoices.length === 1 ? 'invoice' : 'invoices'}`}
                      </span>
                    </div>

                    {previewInvoices.length === 0 ? (
                      <div className="px-6 py-10 text-center text-sm text-[#8C949C]">
                        No SaaS invoices match the current filter.
                      </div>
                    ) : (
                      <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {previewInvoices.map((inv) => {
                          const matchedGym = data.gyms.find((g) => g.id === inv.gymId);
                          return (
                            <SaasInvoiceCard
                              key={inv.id}
                              invoice={inv}
                              highlighted={highlightedGymId === inv.gymId}
                              canRecordPayment={Boolean(matchedGym?.canRecordPayment)}
                              renderStatus={renderBillingStatus}
                              onRecordPayment={
                                matchedGym
                                  ? () => openRecordPaymentModal(matchedGym)
                                  : undefined
                              }
                              onViewDetails={() => setDetailsInvoice(inv)}
                              onDownload={() => handleDownloadInvoice(inv)}
                              onShare={() => setShareInvoice(inv)}
                            />
                          );
                        })}
                      </div>
                    )}

                    {data.saasInvoices.length > 0 && (
                      <div className="px-5 sm:px-6 py-3.5 border-t border-[#1E2226] bg-[#0D1013]/60 flex items-center justify-between gap-3">
                        <span className="text-xs text-[#7E8790] tabular-nums">
                          {filteredInvoices.length > BILLING_PREVIEW_LIMIT
                            ? `${filteredInvoices.length - previewInvoices.length} more matching ${filteredInvoices.length - previewInvoices.length === 1 ? 'invoice' : 'invoices'}`
                            : `${data.saasInvoices.length} total ${data.saasInvoices.length === 1 ? 'invoice' : 'invoices'} in billing records`}
                        </span>
                        <button
                          type="button"
                          data-testid="see-all-invoices-btn"
                          onClick={() => openBillingSubView('invoices')}
                          className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                            filteredInvoices.length > BILLING_PREVIEW_LIMIT
                              ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-400'
                              : 'bg-[#161B20] hover:bg-[#1E252C] border border-[#262E36] text-[#D6DCE2]'
                          }`}
                        >
                          <span>See All Invoices</span>
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </section>

                  {/* SaaS Payment History — Compact 3-Item Preview */}
                  <section
                    data-testid="saas-payment-history"
                    className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden"
                  >
                    <div className="px-5 sm:px-6 py-3.5 border-b border-[#1E2226] flex items-center justify-between gap-2">
                      <h2 className="text-base font-semibold text-[#F5F7F6]">
                        Payment History
                      </h2>
                      <span
                        data-testid="saas-payments-preview-count"
                        className="text-xs font-mono tabular-nums text-[#7E8790]"
                      >
                        {filteredPayments.length > BILLING_PREVIEW_LIMIT
                          ? `Showing ${previewPayments.length} of ${filteredPayments.length}`
                          : `${filteredPayments.length} ${filteredPayments.length === 1 ? 'record' : 'records'}`}
                      </span>
                    </div>

                    {previewPayments.length === 0 ? (
                      <div className="px-6 py-10 text-center text-sm text-[#8C949C]">
                        No payment transactions match the current filter.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#1A1E22]">
                        {previewPayments.map((p) => (
                          <SaasPaymentRow
                            key={p.id}
                            payment={p}
                            renderStatus={renderSaasPaymentStatus}
                            verifying={verifyingPaymentId === p.id}
                            onVerifyPayment={(paymentId) => {
                              void handleVerifyPendingPayment(paymentId);
                            }}
                          />
                        ))}
                      </div>
                    )}

                    {data.saasPayments.length > 0 && (
                      <div className="px-5 sm:px-6 py-3.5 border-t border-[#1E2226] bg-[#0D1013]/60 flex items-center justify-between gap-3">
                        <span className="text-xs text-[#7E8790] tabular-nums">
                          {filteredPayments.length > BILLING_PREVIEW_LIMIT
                            ? `${filteredPayments.length - previewPayments.length} more matching ${filteredPayments.length - previewPayments.length === 1 ? 'payment' : 'payments'}`
                            : `${data.saasPayments.length} total ${data.saasPayments.length === 1 ? 'payment' : 'payments'} recorded`}
                        </span>
                        <button
                          type="button"
                          data-testid="see-all-transactions-btn"
                          onClick={() => openBillingSubView('transactions')}
                          className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                            filteredPayments.length > BILLING_PREVIEW_LIMIT
                              ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-400'
                              : 'bg-[#161B20] hover:bg-[#1E252C] border border-[#262E36] text-[#D6DCE2]'
                          }`}
                        >
                          <span>See All Payments</span>
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </section>

                  <SuperAdminWhatsAppCreditPanel
                    focusedPurchaseId={
                      actionCenterFocus?.requestType === 'WHATSAPP_CREDIT_REQUEST'
                        ? actionCenterFocus.requestId
                        : null
                    }
                    onUpdated={() => void loadData(true)}
                    onBackToActionCenter={
                      actionCenterFocus?.fromActionCenter &&
                      actionCenterFocus.requestType === 'WHATSAPP_CREDIT_REQUEST'
                        ? handleBackToActionCenter
                        : undefined
                    }
                  />
                </div>
              )}

              {/* ==================== PLANS & FEATURE ENTITLEMENTS SECTION ==================== */}
              {section === 'plans' && (
                <SuperAdminPlansSection
                  gyms={(data?.gyms ?? []).map((g) => ({
                    id: g.id,
                    name: g.name,
                    city: g.city ?? g.settings.city ?? '',
                    state: g.state ?? g.settings.state ?? '',
                    status: g.status,
                    planId: g.planId ?? g.subscription?.planId ?? null,
                    planName: g.resolvedPlanName ?? g.subscription?.planName ?? 'No plan',
                    billingInterval: g.subscription?.billingInterval ?? null,
                    reportsPackEnabled: Boolean(g.reportsPackEnabled),
                  }))}
                  reportsPackConfig={data?.reportsPackConfig ?? null}
                  onChanged={() => void loadData(true)}
                  focusedRequestId={
                    actionCenterFocus?.requestType === 'PLAN_SWITCH_REQUEST'
                      ? actionCenterFocus.requestId
                      : null
                  }
                  onBackToActionCenter={
                    actionCenterFocus?.fromActionCenter &&
                    actionCenterFocus.requestType === 'PLAN_SWITCH_REQUEST'
                      ? handleBackToActionCenter
                      : undefined
                  }
                />
              )}

              {/* ==================== HELP & SUPPORT QUEUE SECTION ==================== */}
              {section === 'support' && (
                <SuperAdminSupportSection
                  onTicketUpdated={() => void loadData(true)}
                  focusedTicketId={
                    actionCenterFocus?.requestType === 'SUPPORT_TICKET'
                      ? actionCenterFocus.requestId
                      : null
                  }
                  onBackToActionCenter={
                    actionCenterFocus?.fromActionCenter &&
                    actionCenterFocus.requestType === 'SUPPORT_TICKET'
                      ? handleBackToActionCenter
                      : undefined
                  }
                />
              )}

              {/* ==================== ACTIVITY & SYSTEM SECTION ==================== */}
              {section === 'audit' && (
                <div className="space-y-5">
                  <SuperAdminSecurityCard onRotatedSignOut={onLogout} />

                  <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="relative flex-1 min-w-0">
                      <Search
                        className="w-4 h-4 text-[#6D7680] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        data-testid="audit-search-input"
                        value={auditSearch}
                        onChange={(e) => setAuditSearch(e.target.value)}
                        placeholder="Search activity by action, actor, gym ID, or description..."
                        className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div
                      role="group"
                      aria-label="Filter activity scope"
                      className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0B0D0F] border border-[#1E2226] w-full sm:w-auto"
                    >
                      {(
                        [
                          { id: 'ALL', label: 'All Events' },
                          { id: 'PLATFORM', label: 'Platform' },
                          { id: 'GYM', label: 'Tenants' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setAuditScope(opt.id)}
                          className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                            auditScope === opt.id
                              ? 'bg-[#1D2329] text-[#F5F7F6]'
                              : 'text-[#848D95] hover:text-[#D6DCE2]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden">
                    <div className="px-5 sm:px-6 py-4 border-b border-[#1E2226] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Activity
                          className="w-4 h-4 text-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                        <h2 className="text-base font-semibold text-[#F5F7F6]">
                          Platform &amp; Tenant Audit Trail
                        </h2>
                      </div>
                      <span className="text-xs font-mono tabular-nums text-[#7E8790]">
                        {filteredAuditLogs.length} events
                      </span>
                    </div>

                    {filteredAuditLogs.length === 0 ? (
                      <div className="px-6 py-12 text-center text-sm text-[#8C949C]">
                        No system activity events match your search.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#1A1E22]">
                        {filteredAuditLogs.map((log) => (
                          <div
                            key={log.id}
                            className="px-5 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[#15191D] transition-colors"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-sm font-semibold text-[#F5F7F6]">
                                  {formatActionTitle(log.action)}
                                </span>
                                <span className="text-xs font-mono text-emerald-400/90">
                                  {log.scope === 'PLATFORM' ? 'Platform' : log.gymId ?? 'Tenant'}
                                </span>
                              </div>
                              <p className="text-xs text-[#A9B2BA]">{log.details}</p>
                              <p className="text-xs text-[#737D87]">
                                Performed by {log.actorName} ({log.actorRole.replace('_', ' ')})
                              </p>
                            </div>
                            <span className="text-xs tabular-nums text-[#6E7780] shrink-0">
                              {formatDisplayDateTime(log.timestamp)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              )}
            </>
          )
        )}
      </main>

      {/* Tenant Details is rendered as a dedicated full-width detail view inside <main> with main nav hidden */}

      {/* ==================== EDIT TENANT MODAL ==================== */}
      {editingGymId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit gym tenant"
          data-testid="edit-gym-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#F5F7F6]">Edit Gym Tenant</h2>
              <button
                type="button"
                onClick={() => setEditingGymId(null)}
                aria-label="Close edit modal"
                className="p-2 rounded-xl text-[#8C949C] hover:text-[#F5F7F6] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div className="space-y-1">
                <label htmlFor="edit-gym-name" className="text-xs font-medium text-[#A9B2BA]">
                  Gym Name *
                </label>
                <input
                  id="edit-gym-name"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-2.5">
                <IndianStateCityFields
                  stateValue={editState}
                  cityValue={editCity}
                  catalog={indianLocationCatalog}
                  onCatalogUpdated={setIndianLocationCatalog}
                  onStateChange={(nextState) => {
                    setEditState(nextState);
                    if (nextState !== editState) {
                      setEditCity('');
                    }
                    setEditLocationErrors({});
                    if (editError) setEditError(null);
                  }}
                  onCityChange={(nextCity) => {
                    setEditCity(nextCity);
                    setEditLocationErrors((prev) => ({ ...prev, city: undefined }));
                    if (editError) setEditError(null);
                  }}
                  stateError={editLocationErrors.state}
                  cityError={editLocationErrors.city}
                  required={false}
                  allowAddCity
                  legacyHint
                  stateInputId="edit-gym-state"
                  cityInputId="edit-gym-city"
                  stateTestId="edit-gym-state"
                  cityTestId="edit-gym-city"
                />
                <div className="space-y-1">
                  <label htmlFor="edit-gym-country" className="text-xs font-medium text-[#A9B2BA]">
                    Country
                  </label>
                  <input
                    id="edit-gym-country"
                    value={editCountry}
                    onChange={(e) => setEditCountry(e.target.value)}
                    placeholder="India"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] focus:outline-none focus:border-emerald-500"
                  />
                  {editGymCodeDisplay && (
                    <p className="text-[11px] text-[#7A848E]">
                      Issued Gym ID <span className="font-mono text-[#CBD3DA]">{editGymCodeDisplay}</span> is permanent and will not change when editing location.
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="edit-gym-address" className="text-xs font-medium text-[#A9B2BA]">
                  Address
                </label>
                <input
                  id="edit-gym-address"
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="edit-gym-phone" className="text-xs font-medium text-[#A9B2BA]">
                  Contact Phone
                </label>
                <input
                  id="edit-gym-phone"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="edit-help-desk-phone" className="text-xs font-medium text-[#A9B2BA]">
                  Help Desk Number
                </label>
                <input
                  id="edit-help-desk-phone"
                  data-testid="edit-help-desk-phone-input"
                  type="tel"
                  value={editHelpDeskPhone}
                  onChange={(e) => setEditHelpDeskPhone(e.target.value)}
                  placeholder="+91 98765 00000"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500"
                />
                <p className="text-[11px] text-[#7A848E]">
                  Front-desk / member support contact shown to gym members (separate from Owner OTP phone).
                </p>
              </div>

              <div className="space-y-1">
                <label htmlFor="edit-owner-phone" className="text-xs font-medium text-[#A9B2BA]">
                  Owner Phone (OTP Login)
                </label>
                <input
                  id="edit-owner-phone"
                  data-testid="edit-owner-phone-input"
                  type="tel"
                  value={editOwnerPhone}
                  onChange={(e) => setEditOwnerPhone(e.target.value)}
                  placeholder="+91 98450 11220"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500"
                />
                <p className="text-[11px] text-[#7A848E]">
                  Leave unchanged to preserve the Owner&apos;s existing OTP login link.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="edit-gym-interval" className="text-xs font-medium text-[#A9B2BA]">
                    Billing Cycle
                  </label>
                  <select
                    id="edit-gym-interval"
                    value={editInterval}
                    onChange={(e) => setEditInterval(e.target.value as BillingInterval)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] focus:outline-none focus:border-emerald-500"
                  >
                    <option value="MONTHLY">Monthly</option>
                    <option value="QUARTERLY">Quarterly</option>
                    <option value="HALF_YEARLY">Half-Yearly</option>
                    <option value="YEARLY">Yearly</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="edit-gym-fee" className="text-xs font-medium text-[#A9B2BA]">
                    SaaS Fee (INR) *
                  </label>
                  <input
                    id="edit-gym-fee"
                    type="number"
                    min={100}
                    required
                    value={editPriceInr}
                    onChange={(e) => setEditPriceInr(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6] focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {editError && (
                <p role="alert" className="text-xs text-rose-400">
                  {editError}
                </p>
              )}

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingGymId(null)}
                  className="flex-1 min-h-[46px] rounded-2xl bg-[#181C20] hover:bg-[#21272D] text-xs font-semibold text-[#D6DCE2] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="flex-1 min-h-[46px] rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {savingEdit ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>Save Changes</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== ADD GYM TENANT MODAL ==================== */}
      <AddGymTenantModal
        open={showCreateModal}
        plans={data?.saasPlans ?? []}
        defaultDateIso={data?.platformTodayIso}
        onClose={() => setShowCreateModal(false)}
        onCreated={async (result) => {
          await loadData(true);
          setHighlightedGymId(result.gym.id);
          const ownerNote = result.ownerReused
            ? ' Linked to existing owner account.'
            : '';
          const trialDays = result.subscription.trialDurationDays ?? 7;
          const invoiceNote = result.initialInvoice?.invoiceNumber
            ? ` Invoice ${result.initialInvoice.invoiceNumber} issued.`
            : '';
          const partialRemainingMinor =
            result.initialInvoice &&
            result.initialInvoice.status === 'PARTIALLY_PAID'
              ? Math.max(
                  0,
                  result.initialInvoice.totalMinor -
                    (result.initialInvoice.amountPaidMinor ??
                      result.initialPayment?.amountMinor ??
                      0)
                )
              : 0;
          const statusNote =
            result.subscription.status === 'TRIAL'
              ? `${trialDays}-day free trial active.`
              : partialRemainingMinor > 0
                ? `Active (Partially Paid · ${formatCurrencyMinor(partialRemainingMinor, 'INR')} due).${invoiceNote}`
                : `Paid subscription verified and active.${invoiceNote}`;
          const codeNote = result.gym.gymCode ? ` (${result.gym.gymCode})` : '';
          showToast(
            `${result.gym.name}${codeNote} created on ${result.subscription.planName}. ${statusNote}${ownerNote}`
          );
        }}
      />

      {/* ==================== ASSIGN PLAN MODAL ==================== */}
      <AssignGymPlanModal
        open={assignPlanModal.open}
        gyms={(data?.gyms ?? []).map((g) => ({
          id: g.id,
          gymCode: resolveDisplayGymId(g),
          name: g.name,
          city: g.city ?? g.settings.city ?? '',
          state: g.state ?? g.settings.state ?? '',
          status: g.status,
          planId: g.planId ?? g.subscription?.planId ?? null,
          planName: g.resolvedPlanName ?? g.subscription?.planName ?? 'No plan',
          billingInterval: g.subscription?.billingInterval ?? null,
        }))}
        plans={data?.saasPlans ?? []}
        initialGymId={assignPlanModal.initialGymId}
        onClose={() => setAssignPlanModal({ open: false, initialGymId: null })}
        onAssigned={async (info) => {
          await loadData(true);
          setHighlightedGymId(info.gymId);
          setPlanSuccessInfo(info);
        }}
      />

      {/* ==================== PLAN ASSIGNED SUCCESS CONFIRMATION ==================== */}
      <PlanAssignedSuccessModal
        info={planSuccessInfo}
        onClose={() => setPlanSuccessInfo(null)}
        onCheckBilling={(gymId) => {
          openBillingForGym(gymId);
        }}
        onViewTenant={(gymId) => {
          openTenantDetails(gymId, section);
        }}
      />

      {/* ==================== RECORD SAAS PAYMENT MODAL ==================== */}
      {paymentModalTarget && (
        <RecordSaasPaymentModal
          target={paymentModalTarget}
          plans={data?.saasPlans ?? []}
          defaultDateIso={
            data?.platformTodayIso ??
            getGymLocalDateIso(new Date(), DEFAULT_GYM_TIMEZONE)
          }
          onClose={() => setPaymentModalTarget(null)}
          onSuccess={async (message) => {
            setPaymentModalTarget(null);
            await loadData(true);
            showToast(message);
          }}
        />
      )}

      {/* ==================== INVOICE DETAILS & WHATSAPP SHARE MODALS ==================== */}
      <SaasInvoiceDetailsModal
        invoice={detailsInvoice}
        linkedPayments={data?.saasPayments ?? []}
        canRecordPayment={Boolean(
          detailsInvoice &&
            data?.gyms.find((g) => g.id === detailsInvoice.gymId)?.canRecordPayment
        )}
        renderStatus={renderBillingStatus}
        onClose={() => setDetailsInvoice(null)}
        onDownload={(inv) => handleDownloadInvoice(inv as EnrichedSaasInvoice)}
        onShare={(inv) => {
          setDetailsInvoice(null);
          setShareInvoice(inv as EnrichedSaasInvoice);
        }}
        onRecordPayment={(inv) => {
          const matched = data?.gyms.find((g) => g.id === inv.gymId);
          setDetailsInvoice(null);
          if (matched) openRecordPaymentModal(matched);
        }}
      />

      <SaasWhatsAppShareModal
        invoice={shareInvoice}
        linkedPayments={data?.saasPayments ?? []}
        onClose={() => setShareInvoice(null)}
        onDownloaded={(filename) => showToast(`Downloaded ${filename}`)}
      />

      {/* ==================== REACTIVATE / SUSPEND / CANCEL CONFIRMATION MODAL ==================== */}
      {confirmActionTarget && (
        <TenantActionConfirmModal
          target={confirmActionTarget}
          submitting={busyId === confirmActionTarget.gymId}
          errorMessage={confirmActionError}
          onCancel={() => {
            if (busyId === confirmActionTarget.gymId || statusChangeInFlightRef.current) {
              return;
            }
            setConfirmActionError(null);
            setConfirmActionTarget(null);
          }}
          onRecordPaymentInstead={(gymIdToPay) => {
            const matched = data?.gyms.find((g) => g.id === gymIdToPay) ?? null;
            setConfirmActionError(null);
            setConfirmActionTarget(null);
            if (matched) {
              openRecordPaymentModal(matched);
            }
          }}
          onConfirm={async () => {
            const nextStatus: GymStatus =
              confirmActionTarget.mode === 'reactivate'
                ? 'ACTIVE'
                : confirmActionTarget.mode === 'suspend'
                  ? 'SUSPENDED'
                  : 'CANCELLED';
            const gymIdToUpdate = confirmActionTarget.gymId;
            const gymLabel = confirmActionTarget.gymName;
            setConfirmActionError(null);
            const result = await handleStatusChange(
              gymIdToUpdate,
              gymLabel,
              nextStatus
            );
            if (result.ok) {
              setConfirmActionTarget(null);
              setConfirmActionError(null);
              if (nextStatus === 'CANCELLED') {
                setSelectedGymId(null);
              }
            } else if (!result.skipped) {
              setConfirmActionError(
                result.errorMessage ?? 'Unable to update tenant status.'
              );
            }
          }}
        />
      )}

      {/* ==================== SUSPEND OR PERMANENT DELETE TENANT MODAL ==================== */}
      {deleteTarget && (
        <DeleteTenantConfirmModal
          target={deleteTarget}
          onCancel={() => setDeleteTarget(null)}
          onSuspend={async (suspendedGymId, suspendedGymName) => {
            const result = await handleStatusChange(
              suspendedGymId,
              suspendedGymName,
              'SUSPENDED'
            );
            if (result.ok) {
              setDeleteTarget(null);
            }
            return result;
          }}
          onDeleted={async (deletedGymId, deletedGymName) => {
            setDeleteTarget(null);
            if (selectedGymId === deletedGymId) {
              setSelectedGymId(null);
            }
            if (highlightedGymId === deletedGymId) {
              setHighlightedGymId(null);
            }
            await loadData(true);
            showToast(
              `Tenant "${deletedGymName}" and all associated data have been permanently deleted.`
            );
          }}
        />
      )}
    </div>
  );
}
