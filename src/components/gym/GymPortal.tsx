import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  CalendarCheck,
  CreditCard,
  DatabaseBackup,
  Eye,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  LogOut,
  MessageSquare,
  QrCode,
  Settings,
  ShieldCheck,
  Sparkles,
  Tag,
  UserCheck,
  Users,
} from 'lucide-react';
import type {
  AuthSessionUser,
  PlanChangeWelcomeNotification,
  ReportsPackConfig,
  ResolvedGymEntitlements,
  StaffPermission,
  TenantPaymentRequiredInfo,
} from '../../types/saas';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';
import { formatBillingIntervalLabel } from '../../services/calculations/saasBillingCalculations';
import { apiFetch, ApiError } from '../../utils/apiClient';
import { navigate } from '../../utils/router';
import {
  buildInspectionUrl,
  type InspectableGymSection,
} from '../../utils/tenantInspection';
import { GymSwitcher } from './GymSwitcher';
import {
  GymDashboardSection,
  type DashboardFilterState,
  type GymDashboardData,
} from './GymDashboardSection';
import { GymSubscriptionSection } from './GymSubscriptionSection';
import { GymWhatsAppSection } from './GymWhatsAppSection';
import { GymBackupSection } from './GymBackupSection';
import { PaymentRequiredScreen } from './PaymentRequiredScreen';
import { GymMembersSection } from './GymMembersSection';
import { GymFinancialsSection, GymPlansSection } from './GymFinancialsSection';
import { GymKioskSection } from './GymKioskSection';
import { GymStaffSection } from './GymStaffSection';
import { StaffCheckInPortal } from './StaffCheckInPortal';
import { GymReportsSection } from './GymReportsSection';
import { GymSupportSection } from './GymSupportSection';
import {
  GymAttendanceSection,
  GymSettingsSection,
} from './GymOperationsSection';

export interface GymInspectionModeConfig {
  gymId: string;
  gymName?: string;
  gymSection: InspectableGymSection;
  returnPath: string;
  returnSectionLabel: string;
  selectedTenantId: string;
  onExitInspection: () => void;
}

interface GymPortalProps {
  user: AuthSessionUser;
  pathname: string;
  onLogout: () => void;
  onRefreshSession?: () => Promise<void> | void;
  onSessionUpdated?: (user: AuthSessionUser) => void;
  inspectionMode?: GymInspectionModeConfig;
}

type GymSection = InspectableGymSection | 'checkin' | 'no-access';

const DEFAULT_DASHBOARD_FILTERS: DashboardFilterState = {
  range: '30d',
  startDate: '',
  endDate: '',
  branchId: 'ALL',
  revenueGranularity: null,
  attendanceGranularity: null,
};

function resolveSection(pathname: string): GymSection {
  if (pathname.startsWith('/gym/dashboard')) return 'dashboard';
  if (pathname.startsWith('/gym/members')) return 'members';
  if (pathname.startsWith('/gym/plans')) return 'plans';
  if (pathname.startsWith('/gym/payments')) return 'payments';
  if (pathname.startsWith('/gym/checkin')) return 'checkin';
  if (pathname.startsWith('/gym/attendance')) return 'attendance';
  if (pathname.startsWith('/gym/kiosk')) return 'kiosk';
  if (pathname.startsWith('/gym/staff')) return 'staff';
  if (pathname.startsWith('/gym/reports')) return 'reports';
  if (pathname.startsWith('/gym/subscription')) return 'subscription';
  if (pathname.startsWith('/gym/whatsapp')) return 'whatsapp';
  if (pathname.startsWith('/gym/backups')) return 'backups';
  if (pathname.startsWith('/gym/support')) return 'support';
  if (pathname.startsWith('/gym/settings')) return 'settings';
  if (pathname.startsWith('/gym/no-access')) return 'no-access';
  return 'dashboard';
}

const SECTION_TITLES: Record<GymSection, string> = {
  dashboard: 'Dashboard',
  members: 'Members Directory',
  plans: 'Membership Plans',
  payments: 'Payments',
  checkin: 'Check-In Desk',
  attendance: 'Attendance',
  kiosk: 'Entrance Kiosk QR Display',
  staff: 'Staff Management',
  reports: 'Analytics & Reports',
  subscription: 'Subscriptions',
  whatsapp: 'WhatsApp',
  backups: 'Backups & Data Recovery',
  support: 'Help & Support',
  settings: 'Settings',
  'no-access': 'Access Restricted',
};

interface WorkspaceContextData {
  gymId: string;
  gymCode?: string;
  gymName: string;
  gymAddress?: string;
  gymCity?: string;
  gymState?: string;
  gymCountry?: string;
  timezone: string;
  currency: string;
  taxRatePercent?: number;
  todayIso: string;
  entitlements?: ResolvedGymEntitlements | null;
  reportsPackConfig?: ReportsPackConfig | null;
  pendingPlanChangeWelcome?: PlanChangeWelcomeNotification | null;
}

export function GymPortal({
  user,
  pathname,
  onLogout,
  onRefreshSession,
  onSessionUpdated,
  inspectionMode,
}: GymPortalProps) {
  const isInspection = Boolean(inspectionMode);
  const gymId = inspectionMode?.gymId ?? user.gymId ?? '';
  const hasPerm = (p: StaffPermission) =>
    user.role === 'SUPER_ADMIN' || user.permissions.includes(p);

  const section: GymSection = inspectionMode
    ? inspectionMode.gymSection
    : resolveSection(pathname);

  const routeMemberMatch = !isInspection
    ? pathname.match(/^\/gym\/members\/([^/?#]+)/)
    : null;
  const routeMemberId = routeMemberMatch
    ? decodeURIComponent(routeMemberMatch[1])
    : null;

  const [workspaceCtx, setWorkspaceCtx] = useState<WorkspaceContextData | null>(
    null
  );
  const [loadingContext, setLoadingContext] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dashboardData, setDashboardData] = useState<GymDashboardData | null>(
    null
  );
  const [dashboardFilters, setDashboardFilters] = useState<DashboardFilterState>(
    DEFAULT_DASHBOARD_FILTERS
  );
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [refreshingDashboard, setRefreshingDashboard] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [paymentRequiredBlock, setPaymentRequiredBlock] =
    useState<TenantPaymentRequiredInfo | null>(
      !isInspection ? (user.tenantAccessBlocked ?? null) : null
    );
  const [checkingPaymentStatus, setCheckingPaymentStatus] = useState(false);
  const [dismissingWelcome, setDismissingWelcome] = useState(false);
  const [memberFocus, setMemberFocus] = useState<{
    memberId: string;
    action: 'DETAILS' | 'PAYMENT';
  } | null>(null);
  const [settingsOpenSection, setSettingsOpenSection] = useState<
    'appearance' | 'clubProfile' | 'kiosk' | 'announcements' | 'whatsappAutomation'
  >('appearance');
  const mobileNavRefs = useRef<
    Partial<Record<GymSection, HTMLButtonElement | null>>
  >({});
  const lastGymIdRef = useRef<string>(gymId);
  const dashboardReqIdRef = useRef(0);

  useEffect(() => {
    const activeBtn = mobileNavRefs.current[section];
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({
        behavior: 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    }
  }, [section]);

  useEffect(() => {
    if (!isInspection) {
      setPaymentRequiredBlock(user.tenantAccessBlocked ?? null);
    } else {
      setPaymentRequiredBlock(null);
    }
  }, [isInspection, user.tenantAccessBlocked]);

  const loadWorkspaceContext = useCallback(async () => {
    if (!gymId) return;
    if (
      !isInspection &&
      user.tenantAccessBlocked?.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED'
    ) {
      setPaymentRequiredBlock(user.tenantAccessBlocked);
      setLoadingContext(false);
      return;
    }

    setLoadingContext(true);
    setError(null);
    try {
      const ctx = await apiFetch<WorkspaceContextData>(
        `/api/gym/${gymId}/workspace-context`
      );
      setPaymentRequiredBlock(null);
      setWorkspaceCtx(ctx);
    } catch (err) {
      if (
        !isInspection &&
        err instanceof ApiError &&
        err.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED' &&
        err.data?.paymentRequired &&
        typeof err.data.paymentRequired === 'object'
      ) {
        setPaymentRequiredBlock(
          err.data.paymentRequired as TenantPaymentRequiredInfo
        );
        setWorkspaceCtx(null);
        return;
      }
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load gym workspace details.'
      );
    } finally {
      setLoadingContext(false);
    }
  }, [gymId, isInspection, user.tenantAccessBlocked]);

  const canViewDashboard =
    user.role === 'SUPER_ADMIN' || user.permissions.includes('dashboard.view');

  const loadDashboard = useCallback(
    async (isRefresh = false) => {
      if (!gymId || !canViewDashboard) return;
      if (
        !isInspection &&
        user.tenantAccessBlocked?.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED'
      ) {
        setLoadingDashboard(false);
        setRefreshingDashboard(false);
        return;
      }

      const reqId = ++dashboardReqIdRef.current;
      if (isRefresh) {
        setRefreshingDashboard(true);
      } else {
        setLoadingDashboard(true);
      }
      setDashboardError(null);

      try {
        const params = new URLSearchParams();
        params.set('range', dashboardFilters.range);
        if (
          dashboardFilters.range === 'custom' &&
          dashboardFilters.startDate &&
          dashboardFilters.endDate
        ) {
          params.set('startDate', dashboardFilters.startDate);
          params.set('endDate', dashboardFilters.endDate);
        }
        if (dashboardFilters.branchId && dashboardFilters.branchId !== 'ALL') {
          params.set('branchId', dashboardFilters.branchId);
        }
        if (dashboardFilters.revenueGranularity) {
          params.set('revenueGranularity', dashboardFilters.revenueGranularity);
        }
        if (dashboardFilters.attendanceGranularity) {
          params.set(
            'attendanceGranularity',
            dashboardFilters.attendanceGranularity
          );
        }

        const payload = await apiFetch<GymDashboardData>(
          `/api/gym/${gymId}/dashboard?${params.toString()}`
        );
        if (reqId !== dashboardReqIdRef.current) return;
        setPaymentRequiredBlock(null);
        setDashboardData(payload);
      } catch (err) {
        if (reqId !== dashboardReqIdRef.current) return;
        if (
          !isInspection &&
          err instanceof ApiError &&
          err.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED' &&
          err.data?.paymentRequired &&
          typeof err.data.paymentRequired === 'object'
        ) {
          setPaymentRequiredBlock(
            err.data.paymentRequired as TenantPaymentRequiredInfo
          );
          setDashboardData(null);
          return;
        }
        setDashboardError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load gym dashboard.'
        );
      } finally {
        if (reqId === dashboardReqIdRef.current) {
          setLoadingDashboard(false);
          setRefreshingDashboard(false);
        }
      }
    },
    [
      gymId,
      canViewDashboard,
      isInspection,
      user.tenantAccessBlocked,
      dashboardFilters,
    ]
  );

  useEffect(() => {
    if (lastGymIdRef.current !== gymId) {
      lastGymIdRef.current = gymId;
      dashboardReqIdRef.current += 1;
      setWorkspaceCtx(null);
      setDashboardData(null);
      setDashboardError(null);
      setDashboardFilters(DEFAULT_DASHBOARD_FILTERS);
      setMemberFocus(null);
      setError(null);
    }
    void loadWorkspaceContext();
  }, [gymId, loadWorkspaceContext]);

  useEffect(() => {
    if (section !== 'dashboard' || !canViewDashboard || !gymId) return;
    const hasCurrentGymData = Boolean(
      dashboardData && dashboardData.gym.id === gymId
    );
    void loadDashboard(hasCurrentGymData);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, gymId, canViewDashboard, loadDashboard]);

  const handleCheckPaymentStatus = async () => {
    if (checkingPaymentStatus) return;
    setCheckingPaymentStatus(true);
    try {
      if (onRefreshSession) {
        await onRefreshSession();
      }
      const ctx = await apiFetch<WorkspaceContextData>(
        `/api/gym/${gymId}/workspace-context`
      );
      setPaymentRequiredBlock(null);
      setWorkspaceCtx(ctx);
      if (section === 'dashboard' && canViewDashboard) {
        void loadDashboard(false);
      }
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED' &&
        err.data?.paymentRequired &&
        typeof err.data.paymentRequired === 'object'
      ) {
        setPaymentRequiredBlock(
          err.data.paymentRequired as TenantPaymentRequiredInfo
        );
      }
    } finally {
      setCheckingPaymentStatus(false);
    }
  };

  const handleDismissPlanWelcome = async (notificationId: string) => {
    if (dismissingWelcome) return;
    setDismissingWelcome(true);
    try {
      await apiFetch(
        `/api/gym/${gymId}/plan-change-notifications/${notificationId}/dismiss`,
        { method: 'POST' }
      );
      setWorkspaceCtx((prev) =>
        prev ? { ...prev, pendingPlanChangeWelcome: null } : prev
      );
    } catch {
      // Keep non-blocking dismissal state clean if already dismissed
      setWorkspaceCtx((prev) =>
        prev ? { ...prev, pendingPlanChangeWelcome: null } : prev
      );
    } finally {
      setDismissingWelcome(false);
    }
  };

  const entitlements = workspaceCtx?.entitlements ?? null;
  const isFeatureEnabled = (
    featureKey: keyof ResolvedGymEntitlements['features']
  ) => {
    if (user.role === 'SUPER_ADMIN') return true;
    if (!entitlements) return true;
    return Boolean(entitlements.features[featureKey]);
  };

  const allNavItems: Array<{
    id: Exclude<GymSection, 'no-access'>;
    label: string;
    shortLabel: string;
    path: string;
    icon: typeof Users;
    allowed: boolean;
    locked?: boolean;
  }> = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      shortLabel: 'Dashboard',
      path: '/gym/dashboard',
      icon: LayoutDashboard,
      allowed: hasPerm('dashboard.view'),
    },
    {
      id: 'members',
      label: 'Members',
      shortLabel: 'Members',
      path: '/gym/members',
      icon: Users,
      allowed: hasPerm('members.view') || hasPerm('members.create'),
    },
    {
      id: 'plans',
      label: 'Plans',
      shortLabel: 'Plans',
      path: '/gym/plans',
      icon: Tag,
      allowed: hasPerm('membership.view'),
    },
    {
      id: 'payments',
      label: 'Payments',
      shortLabel: 'Payments',
      path: '/gym/payments',
      icon: CreditCard,
      allowed: hasPerm('payments.view') || hasPerm('payments.create'),
    },
    {
      id: 'checkin',
      label: 'Check-In Desk',
      shortLabel: 'Check-In',
      path: '/gym/checkin',
      icon: CalendarCheck,
      allowed:
        hasPerm('attendance.manualCheckIn') && !hasPerm('attendance.view'),
    },
    {
      id: 'attendance',
      label: 'Attendance',
      shortLabel: 'Attendance',
      path: '/gym/attendance',
      icon: CalendarCheck,
      allowed: hasPerm('attendance.view'),
    },
    {
      id: 'kiosk',
      label: 'Entrance Kiosk QR',
      shortLabel: 'Kiosk QR',
      path: '/gym/kiosk',
      icon: QrCode,
      allowed: hasPerm('attendance.view'),
    },
    {
      id: 'staff',
      label: 'Staff',
      shortLabel: 'Staff',
      path: '/gym/staff',
      icon: UserCheck,
      allowed:
        (user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN') &&
        hasPerm('staff.view'),
      locked: !isFeatureEnabled('staff_management'),
    },
    {
      id: 'reports',
      label: 'Reports',
      shortLabel: 'Reports',
      path: '/gym/reports',
      icon: BarChart3,
      allowed: hasPerm('reports.view'),
      locked: !isFeatureEnabled('advanced_reports'),
    },
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      shortLabel: 'WhatsApp',
      path: '/gym/whatsapp',
      icon: MessageSquare,
      allowed: user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN',
      locked: !isFeatureEnabled('whatsapp_automation'),
    },
    {
      id: 'backups',
      label: 'Backups',
      shortLabel: 'Backups',
      path: '/gym/backups',
      icon: DatabaseBackup,
      allowed: user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN',
      locked: !isFeatureEnabled('backup_management'),
    },
    {
      id: 'subscription',
      label: 'Subscriptions',
      shortLabel: 'Subscriptions',
      path: '/gym/subscription',
      icon: Sparkles,
      allowed: user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN',
    },
    {
      id: 'support',
      label: 'Help & Support',
      shortLabel: 'Support',
      path: '/gym/support',
      icon: LifeBuoy,
      allowed: user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN',
    },
    {
      id: 'settings',
      label: 'Settings',
      shortLabel: 'Settings',
      path: '/gym/settings',
      icon: Settings,
      allowed: hasPerm('settings.view'),
    },
  ];
  const navItems = allNavItems.filter((item) => item.allowed);

  // Keep owners & staff on an authorized section (defaulting bare /gym to Dashboard or first permitted section)
  useEffect(() => {
    if (isInspection) return;
    if (navItems.length === 0) {
      if (section !== 'no-access') {
        navigate('/gym/no-access', true);
      }
      return;
    }
    if (pathname === '/gym' || pathname === '/gym/') {
      navigate(navItems[0].path, true);
      return;
    }
    const isCurrentAllowed = navItems.some((item) => item.id === section);
    if (!isCurrentAllowed) {
      navigate(navItems[0].path, true);
    }
  }, [isInspection, navItems, pathname, section]);

  const handleNavClick = (item: (typeof allNavItems)[number]) => {
    if (inspectionMode) {
      const inspectableSection =
        item.id === 'checkin' ? 'attendance' : item.id;
      const nextUrl = buildInspectionUrl(
        gymId,
        inspectableSection,
        inspectionMode.returnPath,
        inspectionMode.selectedTenantId
      );
      const currentState =
        typeof window !== 'undefined' ? window.history.state : undefined;
      navigate(nextUrl, true, currentState);
    } else {
      navigate(item.path);
    }
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  };

  const activeOwnedGym = (user.ownedGyms ?? []).find((g) => g.id === gymId);
  const gymName =
    workspaceCtx?.gymName ??
    activeOwnedGym?.name ??
    inspectionMode?.gymName ??
    'Gym Workspace';
  const currency = workspaceCtx?.currency ?? 'INR';
  const todayIso =
    workspaceCtx?.todayIso ?? new Date().toISOString().slice(0, 10);
  const timezone = workspaceCtx?.timezone ?? 'Asia/Kolkata';

  if (!isInspection && paymentRequiredBlock) {
    return (
      <PaymentRequiredScreen
        info={paymentRequiredBlock}
        checking={checkingPaymentStatus}
        onCheckStatus={() => void handleCheckPaymentStatus()}
        onSignOut={onLogout}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#090A0B] text-[#F5F7F6] flex flex-col overflow-x-clip">
      {/* Super Admin Tenant Inspection Banner — unmistakably separates inspection from normal Owner login */}
      {inspectionMode && (
        <div
          role="region"
          aria-label="Super Admin tenant inspection bar"
          data-testid="inspection-mode-banner"
          className="sticky top-0 z-40 w-full bg-[#12161A] border-b border-amber-500/35 px-4 sm:px-6 py-2.5"
        >
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2.5 sm:gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                <Eye className="w-4 h-4 text-amber-400" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-amber-400">
                    Super Admin Inspection Mode
                  </span>
                  <span className="text-xs font-semibold text-[#F5F7F6] truncate">
                    {gymName}
                  </span>
                  <span className="hidden sm:inline text-[11px] font-mono text-[#7E8790]">
                    ({gymId})
                  </span>
                </div>
                <p className="text-[11px] text-[#9BA3AC] truncate">
                  Signed in as{' '}
                  <span className="text-[#E5EAE8] font-medium">{user.name}</span>{' '}
                  (Super Admin)
                  <span className="hidden sm:inline"> · Admin session preserved</span>
                </p>
              </div>
            </div>

            <button
              type="button"
              data-testid="exit-inspection-button"
              onClick={inspectionMode.onExitInspection}
              className="min-h-[40px] px-3.5 sm:px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Exit Inspection</span>
              <span className="hidden sm:inline font-semibold opacity-85">
                · Back to {inspectionMode.returnSectionLabel}
              </span>
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 flex flex-col lg:flex-row min-w-0">
        {/* Navigation Sidebar (Desktop) / Responsive Top Shell (Mobile & Tablet) */}
        <aside
          className={`w-full lg:w-64 lg:sticky ${
            isInspection
              ? 'lg:top-[57px] lg:h-[calc(100vh-57px)]'
              : 'lg:top-0 lg:h-screen'
          } bg-[#0D0F11] border-b lg:border-b-0 lg:border-r border-[#1E2328] flex flex-col justify-between shrink-0 z-20`}
        >
          <div className="flex flex-col min-h-0">
            {/* Actual Gym Identity & Multi-Gym Switcher (replaces generic GYMFLOW header) */}
            <div className="px-3.5 sm:px-4 py-2.5 lg:py-3.5 border-b border-[#1A1F24]">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <GymSwitcher
                    user={user}
                    activeGymId={gymId}
                    fallbackGymName={gymName}
                    fallbackGymCode={workspaceCtx?.gymCode ?? activeOwnedGym?.gymCode}
                    fallbackAddress={workspaceCtx?.gymAddress ?? activeOwnedGym?.address}
                    fallbackCity={workspaceCtx?.gymCity ?? activeOwnedGym?.city}
                    fallbackState={workspaceCtx?.gymState ?? activeOwnedGym?.state}
                    disabled={isInspection}
                    onSessionUpdated={(nextUser) => {
                      onSessionUpdated?.(nextUser);
                    }}
                    onGymSwitched={() => {
                      dashboardReqIdRef.current += 1;
                      setDashboardData(null);
                      setDashboardError(null);
                      setDashboardFilters(DEFAULT_DASHBOARD_FILTERS);
                      setMemberFocus(null);
                      const targetPath = hasPerm('dashboard.view')
                        ? '/gym/dashboard'
                        : navItems[0]?.path ?? '/gym/members';
                      navigate(targetPath);
                      if (typeof window !== 'undefined') {
                        window.scrollTo({
                          top: 0,
                          behavior: 'instant' as ScrollBehavior,
                        });
                      }
                    }}
                  />
                </div>
                {!inspectionMode && (
                  <button
                    type="button"
                    onClick={onLogout}
                    aria-label="Sign out"
                    className="lg:hidden min-h-[42px] px-3 rounded-xl bg-[#161A1E] hover:bg-[#1E242A] border border-[#242A30] text-xs font-semibold text-[#CFD5DB] inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Sign out</span>
                  </button>
                )}
              </div>
            </div>

            {/* Primary Navigation — Compact horizontal scrollable tab bar on mobile/tablet; vertical sidebar on desktop */}
            <nav
              aria-label="Gym operations navigation"
              data-testid="gym-owner-nav"
              className="px-3 py-2 lg:p-3 overflow-x-auto lg:overflow-x-visible lg:overflow-y-auto"
            >
              <div className="flex flex-nowrap lg:flex-col gap-1.5 w-max lg:w-full">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        mobileNavRefs.current[item.id] = el;
                      }}
                      type="button"
                      onClick={() => handleNavClick(item)}
                      data-testid={`gym-nav-${item.id}`}
                      aria-label={item.label}
                      aria-current={active ? 'page' : undefined}
                      className={`min-h-[38px] lg:min-h-[44px] px-3 lg:px-3.5 py-1.5 lg:py-2 rounded-xl flex items-center justify-center lg:justify-start gap-2 lg:gap-3 text-xs lg:text-sm font-medium whitespace-nowrap shrink-0 lg:shrink lg:w-full transition-colors cursor-pointer select-none ${
                        active
                          ? 'bg-emerald-500/15 lg:bg-[#191E23] text-emerald-300 lg:text-[#F5F7F6] ring-1 ring-inset ring-emerald-500/40 lg:ring-emerald-500/30'
                          : 'text-[#8C949C] hover:text-[#E5EAE8] hover:bg-[#13171B]'
                      }`}
                    >
                      <Icon
                        className={`w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0 ${
                          active ? 'text-emerald-400' : 'text-[#7E8790]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="lg:hidden">{item.shortLabel}</span>
                      <span className="hidden lg:inline truncate flex-1 text-left">
                        {item.label}
                      </span>
                      {item.locked && (
                        <Lock
                          className="w-3 h-3 text-amber-400 shrink-0"
                          aria-label="Upgrade required"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </nav>
          </div>

          {/* Desktop Footer */}
          <div className="hidden lg:block p-4 border-t border-[#1A1F24] space-y-3 shrink-0">
            <div className="px-2">
              <div className="flex items-center gap-1.5">
                {isInspection && (
                  <ShieldCheck
                    className="w-3.5 h-3.5 text-amber-400 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <p className="text-sm font-medium text-[#F5F7F6] truncate">
                  {user.name}
                </p>
              </div>
              <p className="text-xs text-[#7E8790] truncate">
                {isInspection
                  ? 'Super Admin (Inspecting)'
                  : user.role === 'GYM_STAFF'
                    ? 'Staff Access'
                    : user.staffRoleLabel ?? user.role}
              </p>
            </div>
            {inspectionMode ? (
              <button
                type="button"
                data-testid="sidebar-exit-inspection-button"
                onClick={inspectionMode.onExitInspection}
                className="w-full min-h-[42px] px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-xs font-semibold text-amber-300 flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Back to {inspectionMode.returnSectionLabel}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onLogout}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#15191D] hover:bg-[#1D2228] border border-[#22272C] text-xs font-semibold text-[#CFD5DB] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Switch Role / Sign Out</span>
              </button>
            )}
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-5 sm:py-7 max-w-6xl w-full mx-auto space-y-6">
          {/* Compact Top-Right Free Trial Countdown Indicator (no bulky banners) */}
          {entitlements?.isTrial && (
            <div className="flex justify-end">
              <button
                type="button"
                data-testid="gym-trial-header-indicator"
                onClick={() => {
                  const subItem = navItems.find((item) => item.id === 'subscription');
                  if (subItem) {
                    handleNavClick(subItem);
                  } else if (!isInspection) {
                    navigate('/gym/subscription');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-[11px] font-semibold text-amber-300 transition-colors cursor-pointer"
              >
                <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>
                  {entitlements.trialDaysRemaining <= 0
                    ? 'Free trial ends today'
                    : entitlements.trialDaysRemaining === 1
                      ? '1 day left in free trial'
                      : `${entitlements.trialDaysRemaining} days left in free trial`}
                </span>
              </button>
            </div>
          )}

          {![
            'members',
            'plans',
            'payments',
            'attendance',
            'checkin',
            'kiosk',
            'staff',
            'no-access',
          ].includes(section) && (
            <header className="pb-3.5 border-b border-[#1D2227]">
              <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.025em] text-[#F5F7F6]">
                {SECTION_TITLES[section]}
              </h1>
            </header>
          )}

          {error && (
            <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-sm text-rose-300 flex items-center justify-between gap-3 flex-wrap">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadWorkspaceContext()}
                className="min-h-[36px] px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs font-semibold text-rose-200 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {section === 'no-access' && (
            <div className="rounded-2xl bg-[#111315] border border-[#22272C] p-8 text-center max-w-md mx-auto mt-10 space-y-3">
              <ShieldCheck
                className="w-8 h-8 text-[#7E8790] mx-auto"
                aria-hidden="true"
              />
              <h1 className="text-lg font-bold text-[#F5F7F6]">
                No Access Permissions Assigned
              </h1>
              <p className="text-xs text-[#9AA3AC] leading-relaxed">
                Your staff account does not currently have any active workspace
                permissions. Please contact your Gym Owner to enable access.
              </p>
              <button
                type="button"
                onClick={onLogout}
                className="min-h-[40px] px-4 rounded-xl bg-[#181C21] hover:bg-[#222830] border border-[#2B323A] text-xs font-semibold text-[#F5F7F6] cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          )}

          {section === 'dashboard' && hasPerm('dashboard.view') && (
            <>
              {dashboardError && !dashboardData && (
                <div
                  data-testid="dashboard-error-banner"
                  className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-sm text-rose-300 flex items-center justify-between gap-3 flex-wrap"
                >
                  <span>{dashboardError}</span>
                  <button
                    type="button"
                    onClick={() => void loadDashboard(false)}
                    className="min-h-[36px] px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs font-semibold text-rose-200 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              )}

              {(!dashboardData || dashboardData.gym.id !== gymId) &&
                loadingDashboard && (
                  <div
                    data-testid="dashboard-loading-skeleton"
                    className="space-y-4 animate-pulse"
                  >
                    <div className="h-14 rounded-2xl bg-[#111315] border border-[#1E2328]" />
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                      {Array.from({ length: 6 }).map((_, idx) => (
                        <div
                          key={idx}
                          className="h-24 rounded-2xl bg-[#111315] border border-[#1E2328]"
                        />
                      ))}
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                      <div className="lg:col-span-7 h-64 rounded-2xl bg-[#111315] border border-[#1E2328]" />
                      <div className="lg:col-span-5 h-64 rounded-2xl bg-[#111315] border border-[#1E2328]" />
                    </div>
                  </div>
                )}

              {dashboardData && dashboardData.gym.id === gymId && (
                <GymDashboardSection
                  key={gymId}
                  data={dashboardData}
                  filters={dashboardFilters}
                  refreshing={refreshingDashboard}
                  canRunAutomation={
                    user.role === 'GYM_OWNER' ||
                    user.role === 'SUPER_ADMIN' ||
                    hasPerm('settings.edit')
                  }
                  onFiltersChange={setDashboardFilters}
                  onRefresh={async () => {
                    await Promise.all([
                      loadDashboard(true),
                      loadWorkspaceContext(),
                    ]);
                  }}
                  onQuickRenewMember={
                    hasPerm('members.view') || hasPerm('payments.create')
                      ? (memberId) => {
                          setMemberFocus({ memberId, action: 'PAYMENT' });
                          const membersItem = navItems.find(
                            (item) => item.id === 'members'
                          );
                          if (membersItem) {
                            handleNavClick(membersItem);
                          } else if (!isInspection) {
                            navigate('/gym/members');
                          }
                        }
                      : undefined
                  }
                  onViewMemberDetails={
                    hasPerm('members.view')
                      ? (memberId) => {
                          setMemberFocus({ memberId, action: 'DETAILS' });
                          const membersItem = navItems.find(
                            (item) => item.id === 'members'
                          );
                          if (membersItem) {
                            handleNavClick(membersItem);
                          } else if (!isInspection) {
                            navigate('/gym/members');
                          }
                        }
                      : undefined
                  }
                />
              )}
            </>
          )}

          {section === 'members' &&
            (hasPerm('members.view') || hasPerm('members.create')) && (
              <GymMembersSection
                key={gymId}
                gymId={gymId}
                gymName={gymName}
                currency={currency}
                taxRatePercent={workspaceCtx?.taxRatePercent ?? 0}
                todayIso={todayIso}
                permissions={user.permissions}
                actorRole={user.role}
                routeMemberId={routeMemberId}
                onRouteMemberChange={
                  !isInspection
                    ? (memberId) =>
                        navigate(
                          memberId
                            ? `/gym/members/${encodeURIComponent(memberId)}`
                            : '/gym/members'
                        )
                    : undefined
                }
                initialFocusMemberId={memberFocus?.memberId ?? null}
                initialFocusAction={memberFocus?.action ?? null}
                onClearInitialFocus={() => setMemberFocus(null)}
                onDataChanged={() => void loadWorkspaceContext()}
              />
            )}
          {section === 'plans' && hasPerm('membership.view') && (
            <GymPlansSection
              key={gymId}
              gymId={gymId}
              currency={currency}
              permissions={user.permissions}
              onSync={loadWorkspaceContext}
              syncing={loadingContext}
            />
          )}
          {section === 'payments' &&
            (hasPerm('payments.view') || hasPerm('payments.create')) && (
              <GymFinancialsSection
                key={gymId}
                gymId={gymId}
                permissions={user.permissions}
                todayIso={todayIso}
                onSync={loadWorkspaceContext}
                syncing={loadingContext}
              />
            )}
          {section === 'checkin' && hasPerm('attendance.manualCheckIn') && (
            <StaffCheckInPortal
              key={gymId}
              user={user}
              onLogout={onLogout}
              embedded
            />
          )}
          {section === 'attendance' && hasPerm('attendance.view') && (
            <GymAttendanceSection
              key={gymId}
              gymId={gymId}
              permissions={user.permissions}
              todayIso={todayIso}
              timezone={timezone}
            />
          )}
          {section === 'kiosk' && hasPerm('attendance.view') && (
            <GymKioskSection
              key={gymId}
              gymId={gymId}
              gymName={gymName}
              onOpenSettings={
                hasPerm('settings.view')
                  ? () => {
                      const settingsItem = navItems.find(
                        (item) => item.id === 'settings'
                      );
                      if (settingsItem) {
                        handleNavClick(settingsItem);
                      }
                    }
                  : undefined
              }
            />
          )}
          {section === 'staff' &&
            (user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN') &&
            hasPerm('staff.view') && (
              <GymStaffSection
                key={gymId}
                gymId={gymId}
                permissions={user.permissions}
                currentUserId={user.id}
                onDataChanged={() => void loadWorkspaceContext()}
              />
            )}
          {section === 'reports' && hasPerm('reports.view') && (
            <GymReportsSection
              key={gymId}
              gymId={gymId}
              gymName={gymName}
              entitlementsLoaded={Boolean(entitlements) || !loadingContext}
              reportsEntitled={
                Boolean(entitlements?.features.advanced_reports)
              }
              canExport={hasPerm('reports.export')}
              reportsPackConfig={workspaceCtx?.reportsPackConfig ?? null}
              onNavigateSupport={
                user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN'
                  ? () => navigate('/gym/support')
                  : undefined
              }
              onNavigateSubscription={
                user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN'
                  ? () => navigate('/gym/subscription')
                  : undefined
              }
            />
          )}
          {section === 'subscription' &&
            (user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN') && (
              <GymSubscriptionSection
                key={gymId}
                gymId={gymId}
                actorRole={user.role}
                onEntitlementsChanged={() => {
                  void loadWorkspaceContext();
                  void onRefreshSession?.();
                }}
              />
            )}
          {section === 'whatsapp' &&
            (user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN') &&
            (isFeatureEnabled('whatsapp_automation') ? (
              <GymWhatsAppSection
                key={gymId}
                gymId={gymId}
                onOpenAutomationSettings={() => {
                  setSettingsOpenSection('whatsappAutomation');
                  navigate('/gym/settings');
                }}
              />
            ) : (
              <div className="rounded-2xl bg-[#111315] border border-amber-500/30 p-6 space-y-3">
                <div className="flex items-center gap-2 text-amber-400">
                  <Lock className="w-4 h-4" />
                  <h2 className="text-sm font-bold text-[#F5F7F6]">
                    WhatsApp Automation Requires Growth, Pro, or Enterprise
                  </h2>
                </div>
                <p className="text-xs text-[#9AA3AC]">
                  Upgrade your gym’s plan to enable manual WhatsApp messaging, prepaid credit wallets, and automated expiry, payment due, and birthday reminders.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/gym/subscription')}
                  className="min-h-[36px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold cursor-pointer"
                >
                  Upgrade Plan
                </button>
              </div>
            ))}
          {section === 'backups' &&
            (user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN') &&
            (isFeatureEnabled('backup_management') ? (
              <GymBackupSection
                key={gymId}
                gymId={gymId}
                onDataRestored={() => void loadWorkspaceContext()}
              />
            ) : (
              <div className="rounded-2xl bg-[#111315] border border-amber-500/30 p-6 space-y-3">
                <div className="flex items-center gap-2 text-amber-400">
                  <Lock className="w-4 h-4" />
                  <h2 className="text-sm font-bold text-[#F5F7F6]">
                    Backup Management Unavailable on Current Plan
                  </h2>
                </div>
                <p className="text-xs text-[#9AA3AC]">
                  Upgrade to any paid plan to unlock automated snapshots,
                  integrity verification, and controlled recovery.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/gym/subscription')}
                  className="min-h-[36px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold cursor-pointer"
                >
                  View Subscriptions
                </button>
              </div>
            ))}
          {section === 'support' &&
            (user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN') && (
              <GymSupportSection
                key={gymId}
                gymId={gymId}
                gymName={gymName}
                ownerName={user.name}
              />
            )}
          {section === 'settings' && hasPerm('settings.view') && (
            <GymSettingsSection
              key={gymId}
              gymId={gymId}
              userId={user.id}
              userRole={user.role}
              userThemePreference={user.themePreference}
              isInspection={isInspection}
              ownedGyms={user.ownedGyms ?? []}
              permissions={user.permissions}
              whatsappEntitled={isFeatureEnabled('whatsapp_automation')}
              initialOpenSection={settingsOpenSection}
              onNavigateSubscription={
                user.role === 'GYM_OWNER' || user.role === 'SUPER_ADMIN'
                  ? () => navigate('/gym/subscription')
                  : undefined
              }
              onSessionUpdated={onSessionUpdated}
              onSettingsUpdated={() => {
                void loadWorkspaceContext();
                void onRefreshSession?.();
              }}
            />
          )}
        </main>
      </div>

      {/* One-Time Plan Change Welcome Popup (shown once after Super Admin approves a plan change) */}
      {!isInspection &&
        user.role === 'GYM_OWNER' &&
        workspaceCtx?.pendingPlanChangeWelcome && (() => {
          const welcome = workspaceCtx.pendingPlanChangeWelcome;
          const isUpgrade = welcome.changeType === 'UPGRADE';
          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="plan-change-welcome-title"
              data-testid="plan-change-welcome-modal"
              className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
            >
              <div className="w-full max-w-lg rounded-2xl bg-[#111315] border border-emerald-500/45 shadow-2xl overflow-hidden my-auto">
                <div className="px-6 py-5 bg-gradient-to-br from-emerald-500/15 via-[#111715] to-[#111315] border-b border-[#22272B]">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-semibold text-emerald-300 mb-3">
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {isUpgrade ? 'Subscription Upgraded' : 'Subscription Updated'}
                    </span>
                  </div>
                  <h2
                    id="plan-change-welcome-title"
                    className="text-xl font-bold text-[#F5F7F6]"
                  >
                    Welcome to GymFlow {welcome.newPlanName}!
                  </h2>
                  <p className="text-xs text-[#B8C0C8] mt-1">
                    {isUpgrade
                      ? `Your subscription for ${welcome.gymName} has been successfully upgraded.`
                      : `Your subscription for ${welcome.gymName} has been updated to GymFlow ${welcome.newPlanName}.`}
                  </p>
                </div>

                <div className="p-6 space-y-4 text-xs">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-3">
                      <span className="text-[11px] text-[#8C949C] block">
                        New Plan
                      </span>
                      <span className="text-sm font-bold text-emerald-400 mt-0.5 block">
                        GymFlow {welcome.newPlanName}
                      </span>
                    </div>
                    <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-3">
                      <span className="text-[11px] text-[#8C949C] block">
                        Billing Period
                      </span>
                      <span className="text-sm font-semibold text-[#F5F7F6] mt-0.5 block">
                        {formatBillingIntervalLabel(welcome.billingInterval)}
                      </span>
                    </div>
                    <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-3">
                      <span className="text-[11px] text-[#8C949C] block">
                        Effective Date
                      </span>
                      <span className="font-mono font-semibold text-[#F5F7F6] mt-0.5 block">
                        {formatDisplayDate(welcome.effectiveDateIso)}
                      </span>
                    </div>
                    {welcome.nextBillingDateIso && (
                      <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-3">
                        <span className="text-[11px] text-[#8C949C] block">
                          Next Billing Date
                        </span>
                        <span className="font-mono font-semibold text-[#F5F7F6] mt-0.5 block">
                          {formatDisplayDate(welcome.nextBillingDateIso)}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-4 space-y-2.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA3AB]">
                      Key Benefits &amp; Enabled Features
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {welcome.enabledFeatures.map((feature) => (
                        <span
                          key={feature.key}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-200"
                        >
                          <ShieldCheck
                            className="w-3 h-3 text-emerald-400"
                            aria-hidden="true"
                          />
                          {feature.label}
                        </span>
                      ))}
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#1E2328] text-[11px]">
                      <div>
                        <span className="text-[#8C949C] block">Members Limit</span>
                        <span className="font-mono font-semibold text-[#F5F7F6]">
                          {welcome.limits.maxActiveMembers === null
                            ? 'Unlimited'
                            : welcome.limits.maxActiveMembers}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#8C949C] block">Staff Accounts</span>
                        <span className="font-mono font-semibold text-[#F5F7F6]">
                          {welcome.limits.maxStaff === null
                            ? 'Unlimited'
                            : welcome.limits.maxStaff}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#8C949C] block">Branches</span>
                        <span className="font-mono font-semibold text-[#F5F7F6]">
                          {welcome.limits.maxBranches === null
                            ? 'Unlimited'
                            : welcome.limits.maxBranches}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="px-6 py-4 bg-[#0D1013] border-t border-[#22272B] flex items-center justify-end">
                  <button
                    type="button"
                    data-testid="dismiss-plan-welcome-btn"
                    disabled={dismissingWelcome}
                    onClick={() => void handleDismissPlanWelcome(welcome.id)}
                    className="min-h-[40px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {dismissingWelcome ? 'Saving...' : 'Explore My Updated Plan'}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
}
