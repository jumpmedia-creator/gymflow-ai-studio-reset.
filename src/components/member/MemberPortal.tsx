import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Bell, FileText, Megaphone, Receipt } from 'lucide-react';
import type {
  AccountSettings,
  AttendanceMetrics,
  AttendanceRecord,
  CheckInErrorCode,
  CheckInVerificationResult,
  MemberProfile,
  MembershipStatus,
  TabId,
} from '../../types/gymflow';
import type {
  AnnouncementItem,
  GymMemberRecord,
  GymRecord,
  MembershipPlan,
  MembershipRecord,
  NotificationItem,
} from '../../types/saas';
import type { MembershipCardDisplayStatus } from '../../services/calculations/membershipCalculations';
import type {
  GymFrontDeskContactSummary,
  MemberPortalAccessSummary,
} from '../../services/member/memberAccessService';
import {
  MEMBER_PREVIEW_LIMIT,
  type MemberInvoiceViewItem,
  type MemberPaymentViewItem,
} from '../../services/calculations/memberBillingFilters';
import {
  CHECKIN_ERROR_COPY,
  calculateAttendanceMetrics,
} from '../../utils/checkinService';
import { apiFetch, ApiError } from '../../utils/apiClient';
import { navigate } from '../../utils/router';
import { HomeView } from '../HomeView';
import { AttendanceView } from '../AttendanceView';
import { MembershipView } from '../MembershipView';
import { ProfileView } from '../ProfileView';
import { DesktopTopBar, MobileBottomNav } from '../Navigation';
import {
  QrScannerModal,
  type ServerSimulateScenario,
} from '../QrScannerModal';
import {
  MemberAllInvoicesView,
  MemberAllPaymentsView,
  MemberInvoiceRow,
  MemberPaymentRow,
} from './MemberBillingDirectoryViews';

interface MemberDashboardPayload {
  todayIso: string;
  gym: GymRecord;
  member: GymMemberRecord;
  membership: MembershipRecord | null;
  effectiveStatus: string;
  cardStatus: MembershipCardDisplayStatus;
  cardStatusLabel: string;
  daysRemaining: number;
  access: MemberPortalAccessSummary;
  frontDeskContacts: GymFrontDeskContactSummary;
  plan: MembershipPlan | null;
  attendance: AttendanceRecord[];
  metrics: AttendanceMetrics;
  invoices: MemberInvoiceViewItem[];
  payments: MemberPaymentViewItem[];
  notifications: NotificationItem[];
  announcements: AnnouncementItem[];
}

interface MemberPortalProps {
  pathname: string;
  onLogout: () => void;
}

type MembershipSubView = 'OVERVIEW' | 'ALL_INVOICES' | 'ALL_PAYMENTS';

function tabFromPath(pathname: string): TabId {
  if (pathname.startsWith('/member/attendance')) return 'attendance';
  if (pathname.startsWith('/member/membership')) return 'membership';
  if (pathname.startsWith('/member/profile')) return 'profile';
  return 'home';
}

function membershipSubViewFromPath(pathname: string): MembershipSubView {
  if (pathname === '/member/membership/invoices') return 'ALL_INVOICES';
  if (pathname === '/member/membership/payments') return 'ALL_PAYMENTS';
  return 'OVERVIEW';
}

function pathFromTab(tab: TabId): string {
  switch (tab) {
    case 'attendance':
      return '/member/attendance';
    case 'membership':
      return '/member/membership';
    case 'profile':
      return '/member/profile';
    default:
      return '/member/home';
  }
}

function mapEffectiveStatus(eff: string): MembershipStatus {
  if (eff === 'ACTIVE' || eff === 'TRIAL') return 'active';
  if (eff === 'FROZEN') return 'frozen';
  if (eff === 'SUSPENDED') return 'suspended';
  return 'expired';
}

const VALID_CHECKIN_ERROR_CODES = new Set<CheckInErrorCode>([
  'invalid_qr',
  'expired_qr',
  'revoked_qr',
  'already_checked_in',
  'wrong_gym',
  'inactive_kiosk',
  'membership_frozen',
  'membership_expired',
  'membership_suspended',
  'membership_pending',
  'membership_pending_payment',
  'member_deleted',
  'camera_permission_denied',
  'network_error',
]);

function normalizeCheckInErrorCode(raw: unknown): CheckInErrorCode {
  if (typeof raw === 'string' && VALID_CHECKIN_ERROR_CODES.has(raw as CheckInErrorCode)) {
    return raw as CheckInErrorCode;
  }
  return 'invalid_qr';
}

export function MemberPortal({ pathname, onLogout }: MemberPortalProps) {
  const activeTab = tabFromPath(pathname);
  const membershipSubView = membershipSubViewFromPath(pathname);
  const [data, setData] = useState<MemberDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [billingNotice, setBillingNotice] = useState<string | null>(null);
  const [settings, setSettings] = useState<AccountSettings>({
    checkInReminders: true,
    weeklySummary: true,
    scanHaptics: true,
    biometricLock: false,
  });

  // Preserve exact scroll position when opening See All Invoices / See All Payments and returning via Back
  const membershipScrollYRef = useRef<number>(0);
  const shouldRestoreMembershipScrollRef = useRef<boolean>(false);
  const prevSubViewRef = useRef<MembershipSubView>(membershipSubView);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<MemberDashboardPayload>('/api/member/dashboard');
      setData(res);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to load member portal.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  // Restore scroll position seamlessly on both in-app Back button and browser Back navigation
  useEffect(() => {
    const prev = prevSubViewRef.current;
    prevSubViewRef.current = membershipSubView;

    if (
      activeTab === 'membership' &&
      membershipSubView === 'OVERVIEW' &&
      (prev === 'ALL_INVOICES' ||
        prev === 'ALL_PAYMENTS' ||
        shouldRestoreMembershipScrollRef.current)
    ) {
      shouldRestoreMembershipScrollRef.current = false;
      const targetY = membershipScrollYRef.current;
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: targetY, behavior: 'auto' });
      });
    } else if (
      activeTab === 'membership' &&
      (membershipSubView === 'ALL_INVOICES' ||
        membershipSubView === 'ALL_PAYMENTS')
    ) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [activeTab, membershipSubView]);

  const handleTabNavigate = (tab: TabId) => {
    shouldRestoreMembershipScrollRef.current = false;
    navigate(pathFromTab(tab));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openMembershipSubView = (target: 'invoices' | 'payments') => {
    membershipScrollYRef.current = window.scrollY;
    navigate(`/member/membership/${target}`);
  };

  const handleBackToMembership = () => {
    shouldRestoreMembershipScrollRef.current = true;
    navigate('/member/membership');
  };

  const showBillingNotice = (msg: string) => {
    setBillingNotice(msg);
    window.setTimeout(
      () => setBillingNotice((prev) => (prev === msg ? null : prev)),
      3000
    );
  };

  const memberProfile: MemberProfile | null = useMemo(() => {
    if (!data) return null;
    const parts = data.member.name.trim().split(/\s+/);
    const firstName = parts[0] || data.member.name;
    const lastName = parts.slice(1).join(' ');
    const mappedStatus = mapEffectiveStatus(data.effectiveStatus);
    const resolvedCard = {
      status: data.cardStatus ?? 'ACTIVE',
      label: data.cardStatusLabel ?? data.cardStatus ?? 'ACTIVE',
    };
    return {
      memberId: data.member.memberCode,
      firstName,
      lastName,
      fullName: data.member.name,
      email: data.member.email,
      phone: data.member.phone,
      dateOfBirth: data.member.dateOfBirth || undefined,
      avatarUrl:
        data.member.avatarUrl ??
        '/src/assets/images/member_avatar_alex_1795833458725.jpg',
      homeGym: {
        id: data.gym.id,
        name: data.gym.name,
        address: data.gym.settings.address,
        hours: data.gym.settings.operatingHours,
      },
      membership: {
        planName: data.membership?.planName ?? 'No Active Plan',
        status: mappedStatus,
        cardStatus: resolvedCard.status,
        cardStatusLabel: resolvedCard.label,
        daysRemaining: data.daysRemaining,
        startDate: data.membership?.startDate ?? data.todayIso,
        expiryDate: data.membership?.endDate ?? '—',
        billingCycle: data.plan?.durationType ?? 'Standard',
        monthlyGoal: 18,
        autoRenew: true,
        // Strictly display only configured access features for this member's plan
        includedAccess: Array.isArray(data.plan?.features)
          ? data.plan.features
          : [],
      },
    };
  }, [data]);

  const metrics = useMemo(() => {
    if (!data) return null;
    return calculateAttendanceMetrics(data.attendance, data.todayIso);
  }, [data]);

  const mapServerCheckInResponse = (
    res: {
      ok?: boolean;
      record?: {
        id: string;
        checkInDate: string;
        checkInTime: string;
        timestampMs: number;
        gymId: string;
      };
      gymName?: string;
    }
  ): CheckInVerificationResult => {
    // Never show check-in success unless the backend confirmed attendance creation
    if (!res?.ok || !res.record?.id) {
      return {
        ok: false,
        code: 'network_error',
        ...CHECKIN_ERROR_COPY.network_error,
      };
    }

    const record: AttendanceRecord = {
      id: res.record.id,
      dateIso: res.record.checkInDate,
      checkInTime: res.record.checkInTime,
      timestampMs: res.record.timestampMs,
      gymId: res.record.gymId,
      gymName: res.gymName ?? data?.gym.name ?? 'Gym',
      status: 'Verified',
    };
    const nextList = [record, ...(data?.attendance ?? [])];
    const nextMetrics = calculateAttendanceMetrics(
      nextList,
      data?.todayIso ?? res.record.checkInDate
    );
    return {
      ok: true,
      record,
      gymName: record.gymName,
      checkInTime: res.record.checkInTime,
      newStreak: nextMetrics.currentStreak,
      monthlyCount: nextMetrics.monthlyCount,
    };
  };

  const handleServerVerifyToken = async (
    qrToken: string
  ): Promise<CheckInVerificationResult> => {
    try {
      const res = await apiFetch<{
        ok: true;
        record: {
          id: string;
          checkInDate: string;
          checkInTime: string;
          timestampMs: number;
          gymId: string;
        };
        gymName: string;
      }>('/api/member/checkin/scan', {
        method: 'POST',
        body: { qrToken },
      });
      return mapServerCheckInResponse(res);
    } catch (err) {
      if (err instanceof ApiError && err.data && err.status > 0) {
        const code = normalizeCheckInErrorCode(err.data.code);
        return {
          ok: false,
          code,
          title: String(err.data.title ?? CHECKIN_ERROR_COPY[code].title),
          message: String(err.data.message ?? CHECKIN_ERROR_COPY[code].message),
        };
      }
      return {
        ok: false,
        code: 'network_error',
        ...CHECKIN_ERROR_COPY.network_error,
      };
    }
  };

  const handleServerSimulateScenario = async (
    scenario: ServerSimulateScenario
  ): Promise<CheckInVerificationResult> => {
    try {
      const res = await apiFetch<{
        ok: true;
        record: {
          id: string;
          checkInDate: string;
          checkInTime: string;
          timestampMs: number;
          gymId: string;
        };
        gymName: string;
      }>('/api/member/checkin/simulate-kiosk-scan', {
        method: 'POST',
        body: { scenario },
      });
      return mapServerCheckInResponse(res);
    } catch (err) {
      if (err instanceof ApiError && err.data && err.status > 0) {
        const code = normalizeCheckInErrorCode(err.data.code);
        return {
          ok: false,
          code,
          title: String(err.data.title ?? CHECKIN_ERROR_COPY[code].title),
          message: String(err.data.message ?? CHECKIN_ERROR_COPY[code].message),
        };
      }
      return {
        ok: false,
        code: 'network_error',
        ...CHECKIN_ERROR_COPY.network_error,
      };
    }
  };

  const handleCheckInVerified = (_record: AttendanceRecord) => {
    void loadDashboard();
  };

  if (loading && !data) {
    return (
      <div className="min-h-screen bg-[#090A0B] text-[#8C949C] flex items-center justify-center text-sm">
        Loading your GymFlow member portal...
      </div>
    );
  }

  if (error || !data || !memberProfile || !metrics) {
    return (
      <div className="min-h-screen bg-[#090A0B] text-[#F5F7F6] flex flex-col items-center justify-center p-6 gap-4 text-center">
        <p className="text-sm text-rose-400">
          {error ?? 'Unable to load member data.'}
        </p>
        <button
          type="button"
          onClick={onLogout}
          className="px-4 py-2.5 rounded-xl bg-[#181C20] text-xs font-semibold cursor-pointer"
        >
          Back to Sign In
        </button>
      </div>
    );
  }

  const currency = data.gym.settings.currency || 'INR';
  const previewInvoices = data.invoices.slice(0, MEMBER_PREVIEW_LIMIT);
  const previewPayments = data.payments.slice(0, MEMBER_PREVIEW_LIMIT);
  const canCheckIn = Boolean(data.access?.canCheckIn);

  const handleOpenScanner = () => {
    if (!canCheckIn) return;
    setScannerOpen(true);
  };

  return (
    <div className="min-h-screen bg-[#090A0B] text-[#F5F7F6] flex flex-col">
      <DesktopTopBar
        activeTab={activeTab}
        onSelectTab={handleTabNavigate}
        onOpenScanner={handleOpenScanner}
        canCheckIn={canCheckIn}
      />

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-5 pb-28 md:py-10 space-y-6">
        {activeTab === 'home' && (
          <>
            <HomeView
              member={memberProfile}
              metrics={metrics}
              recentRecords={data.attendance}
              todayIso={data.todayIso}
              access={data.access}
              frontDeskContacts={data.frontDeskContacts}
              onOpenScanner={handleOpenScanner}
              onNavigate={handleTabNavigate}
            />

            {/* Days Remaining + Club Announcements & Notifications */}
            {(data.announcements.length > 0 || data.notifications.length > 0) && (
              <section
                aria-label="Club updates and announcements"
                className="grid grid-cols-1 lg:grid-cols-12 gap-5"
              >
                <div className="lg:col-span-7 rounded-3xl bg-[#111315] border border-[#22272B] p-5 sm:p-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-[#F5F7F6] inline-flex items-center gap-2">
                      <Megaphone className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                      <span>Gym Announcements</span>
                    </h2>
                    <span className="text-xs font-mono text-emerald-400">
                      {data.daysRemaining}d remaining on plan
                    </span>
                  </div>
                  <div className="divide-y divide-[#1D2125]">
                    {data.announcements.slice(0, 2).map((a) => (
                      <div key={a.id} className="py-3 first:pt-1 last:pb-0">
                        <p className="text-sm font-medium text-[#E5EAE8]">{a.title}</p>
                        <p className="text-xs text-[#848D95] mt-0.5">{a.body}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-5 rounded-3xl bg-[#111315] border border-[#22272B] p-5 sm:p-6 space-y-3">
                  <h2 className="text-sm font-semibold text-[#F5F7F6] inline-flex items-center gap-2">
                    <Bell className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                    <span>Notifications</span>
                  </h2>
                  <div className="divide-y divide-[#1D2125]">
                    {data.notifications.length === 0 ? (
                      <p className="text-xs text-[#7E8790]">
                        All caught up — no unread alerts.
                      </p>
                    ) : (
                      data.notifications.slice(0, 3).map((n) => (
                        <div key={n.id} className="py-2.5 first:pt-0 last:pb-0">
                          <p className="text-xs font-semibold text-[#E5EAE8]">{n.title}</p>
                          <p className="text-xs text-[#848D95] mt-0.5">{n.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </section>
            )}
          </>
        )}

        {activeTab === 'attendance' && (
          <AttendanceView
            records={data.attendance}
            metrics={metrics}
            todayIso={data.todayIso}
          />
        )}

        {activeTab === 'membership' && membershipSubView === 'ALL_INVOICES' && (
          <MemberAllInvoicesView
            invoices={data.invoices}
            gym={data.gym}
            member={data.member}
            todayIso={data.todayIso}
            currency={currency}
            onBack={handleBackToMembership}
          />
        )}

        {activeTab === 'membership' && membershipSubView === 'ALL_PAYMENTS' && (
          <MemberAllPaymentsView
            payments={data.payments}
            currency={currency}
            onBack={handleBackToMembership}
          />
        )}

        {activeTab === 'membership' && membershipSubView === 'OVERVIEW' && (
          <>
            <MembershipView
              member={memberProfile}
              access={data.access}
              frontDeskContacts={data.frontDeskContacts}
              onOpenScanner={handleOpenScanner}
            />

            {billingNotice && (
              <div
                data-testid="member-billing-notice"
                className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-3 text-xs text-emerald-300"
              >
                {billingNotice}
              </div>
            )}

            {/* Compact Invoices Preview (Latest 3 + See All) */}
            <section
              aria-label="My invoices"
              data-testid="member-invoices-preview"
              className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden"
            >
              <div className="px-5 sm:px-6 py-4 border-b border-[#1E2226] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-[#F5F7F6] truncate">
                    My Invoices
                  </h2>
                  <span className="text-xs font-mono text-[#7E8790]">
                    ({data.invoices.length})
                  </span>
                </div>
                <span className="text-xs font-mono text-emerald-400 shrink-0">
                  {data.daysRemaining} days left
                </span>
              </div>

              <div className="divide-y divide-[#1D2125]">
                {previewInvoices.length === 0 ? (
                  <p className="px-6 py-6 text-sm text-[#7E8790]">
                    No invoices recorded yet.
                  </p>
                ) : (
                  previewInvoices.map((inv) => (
                    <MemberInvoiceRow
                      key={inv.id}
                      invoice={inv}
                      gym={data.gym}
                      member={data.member}
                      todayIso={data.todayIso}
                      currency={currency}
                      onActionNotice={showBillingNotice}
                    />
                  ))
                )}
              </div>

              {data.invoices.length > 0 && (
                <div className="px-5 sm:px-6 py-3.5 border-t border-[#1E2226] bg-[#0D1013] flex items-center justify-between gap-3">
                  <span className="text-xs text-[#7E8790]">
                    Showing {previewInvoices.length} of {data.invoices.length}
                  </span>
                  <button
                    type="button"
                    data-testid="member-see-all-invoices-btn"
                    onClick={() => openMembershipSubView('invoices')}
                    className="min-h-[36px] px-3 rounded-xl bg-[#181C20] hover:bg-[#22282E] border border-[#282F36] text-xs font-semibold text-emerald-400 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <span>See All Invoices</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </section>

            {/* Compact Payment History Preview (Latest 3 + See All) */}
            <section
              aria-label="Payment history"
              data-testid="member-payments-preview"
              className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden"
            >
              <div className="px-5 sm:px-6 py-4 border-b border-[#1E2226] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Receipt className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-[#F5F7F6] truncate">
                    Payment History
                  </h2>
                  <span className="text-xs font-mono text-[#7E8790]">
                    ({data.payments.length})
                  </span>
                </div>
              </div>

              <div className="divide-y divide-[#1D2125]">
                {previewPayments.length === 0 ? (
                  <p className="px-6 py-6 text-sm text-[#7E8790]">
                    No payment records yet.
                  </p>
                ) : (
                  previewPayments.map((pay) => (
                    <MemberPaymentRow
                      key={pay.id}
                      payment={pay}
                      currency={currency}
                    />
                  ))
                )}
              </div>

              {data.payments.length > 0 && (
                <div className="px-5 sm:px-6 py-3.5 border-t border-[#1E2226] bg-[#0D1013] flex items-center justify-between gap-3">
                  <span className="text-xs text-[#7E8790]">
                    Showing {previewPayments.length} of {data.payments.length}
                  </span>
                  <button
                    type="button"
                    data-testid="member-see-all-payments-btn"
                    onClick={() => openMembershipSubView('payments')}
                    className="min-h-[36px] px-3 rounded-xl bg-[#181C20] hover:bg-[#22282E] border border-[#282F36] text-xs font-semibold text-emerald-400 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <span>See All Payments</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </section>
          </>
        )}

        {activeTab === 'profile' && (
          <ProfileView
            member={memberProfile}
            settings={settings}
            onToggleSetting={(key) =>
              setSettings((prev) => ({ ...prev, [key]: !prev[key] }))
            }
            onNavigate={handleTabNavigate}
            onLogout={onLogout}
          />
        )}
      </main>

      <MobileBottomNav activeTab={activeTab} onSelectTab={handleTabNavigate} />

      {canCheckIn && (
        <QrScannerModal
          isOpen={scannerOpen}
          membershipStatus={memberProfile.membership.status}
          existingRecords={data.attendance}
          onClose={() => setScannerOpen(false)}
          onCheckInVerified={handleCheckInVerified}
          onVerifyServerToken={handleServerVerifyToken}
          onSimulateServerScenario={handleServerSimulateScenario}
        />
      )}
    </div>
  );
}
