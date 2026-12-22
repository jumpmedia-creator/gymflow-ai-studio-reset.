import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type { AuthSessionUser } from '../../types/saas';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';
import { apiFetch, ApiError } from '../../utils/apiClient';
import { formatPhoneDisplay } from '../../utils/phoneUtils';
import { GymFlowLogo } from '../GymFlowLogo';

interface StaffCheckInMemberItem {
  id: string;
  memberCode: string;
  name: string;
  phone: string;
  planName: string;
  membershipStatus: string;
  membershipStatusLabel: string;
  membershipEndDate: string | null;
  eligibleForCheckIn: boolean;
  ineligibleReason: string | null;
  checkedInToday: boolean;
  todayCheckInTime: string | null;
  todayCheckInMethod: string | null;
}

interface StaffTodayCheckInRecord {
  id: string;
  memberId: string;
  memberName: string;
  memberCode: string;
  checkInDate: string;
  checkInTime: string;
  method: 'QR_KIOSK' | 'MANUAL_STAFF' | 'MANUAL_OVERRIDE';
  status: 'SUCCESS';
  recordedByUserId: string | null;
  recordedByName: string | null;
  recordedByRole: string | null;
}

interface StaffCheckInPortalProps {
  user: AuthSessionUser;
  onLogout: () => void;
  embedded?: boolean;
}

export function StaffCheckInPortal({
  user,
  onLogout,
  embedded = false,
}: StaffCheckInPortalProps) {
  const gymId = user.gymId ?? '';

  const [gymName, setGymName] = useState('Gym Check-In Desk');
  const [todayIso, setTodayIso] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [members, setMembers] = useState<StaffCheckInMemberItem[]>([]);
  const [todaySummary, setTodaySummary] = useState({
    todayVisits: 0,
    uniqueToday: 0,
    staffRecordedToday: 0,
  });
  const [todayRecords, setTodayRecords] = useState<StaffTodayCheckInRecord[]>(
    []
  );
  const [loading, setLoading] = useState(true);
  const [checkingInMemberId, setCheckingInMemberId] = useState<string | null>(
    null
  );
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'warning' | 'error';
    title: string;
    detail: string;
  } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadData = useCallback(
    async (queryText: string) => {
      if (!gymId) return;
      setLoading(true);
      setLoadError(null);
      try {
        const qs = queryText.trim()
          ? `?q=${encodeURIComponent(queryText.trim())}`
          : '';
        const [membersRes, todayRes] = await Promise.all([
          apiFetch<{
            gymName: string;
            todayIso: string;
            members: StaffCheckInMemberItem[];
          }>(`/api/gym/${gymId}/staff-checkin/members${qs}`),
          apiFetch<{
            gymName: string;
            todayIso: string;
            summary: {
              todayVisits: number;
              uniqueToday: number;
              staffRecordedToday: number;
            };
            records: StaffTodayCheckInRecord[];
          }>(`/api/gym/${gymId}/staff-checkin/today`),
        ]);
        setGymName(membersRes.gymName || todayRes.gymName);
        setTodayIso(membersRes.todayIso || todayRes.todayIso);
        setMembers(membersRes.members);
        setTodaySummary(todayRes.summary);
        setTodayRecords(todayRes.records);
      } catch (err) {
        setLoadError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load check-in desk data.'
        );
      } finally {
        setLoading(false);
      }
    },
    [gymId]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData(searchQuery);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [loadData, searchQuery]);

  const handleRecordCheckIn = async (member: StaffCheckInMemberItem) => {
    if (!gymId || checkingInMemberId) return;
    setCheckingInMemberId(member.id);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        ok: true;
        message: string;
        record: StaffTodayCheckInRecord;
      }>(`/api/gym/${gymId}/staff-checkin`, {
        method: 'POST',
        body: { memberId: member.id },
      });
      setFeedback({
        tone: 'success',
        title: res.message || 'Check-In Recorded',
        detail: `${member.name} (${member.memberCode}) checked in at ${res.record.checkInTime}.`,
      });
      await loadData(searchQuery);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setFeedback({
          tone: 'warning',
          title: 'Already Checked In',
          detail: err.message,
        });
      } else {
        setFeedback({
          tone: 'error',
          title: 'Check-In Rejected',
          detail:
            err instanceof ApiError
              ? err.message
              : 'Unable to record member check-in.',
        });
      }
      await loadData(searchQuery);
    } finally {
      setCheckingInMemberId(null);
    }
  };

  const renderStatusBadge = (member: StaffCheckInMemberItem) => {
    if (member.checkedInToday) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-semibold text-emerald-400">
          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
          <span>Checked In · {member.todayCheckInTime}</span>
        </span>
      );
    }
    if (member.eligibleForCheckIn) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-semibold text-emerald-300">
          Active
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-rose-500/12 border border-rose-500/30 text-[11px] font-semibold text-rose-300">
        {member.membershipStatusLabel || 'Inactive'}
      </span>
    );
  };

  const formatRecordMethod = (rec: StaffTodayCheckInRecord) => {
    if (rec.method === 'QR_KIOSK') return 'Kiosk QR';
    if (rec.method === 'MANUAL_OVERRIDE') return 'Override';
    if (rec.recordedByRole === 'GYM_STAFF') {
      return rec.recordedByName ? `Staff · ${rec.recordedByName}` : 'Staff';
    }
    return rec.recordedByName ? `Front Desk · ${rec.recordedByName}` : 'Front Desk';
  };

  return (
    <div
      data-testid="staff-checkin-portal"
      className={
        embedded
          ? 'text-[#F5F7F6] flex flex-col'
          : 'min-h-screen bg-[#090A0B] text-[#F5F7F6] flex flex-col'
      }
    >
      {!embedded && (
        <header className="sticky top-0 z-30 border-b border-[#1D2227] bg-[#0D0F11]/95 backdrop-blur">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="hidden sm:block shrink-0">
                <GymFlowLogo compact />
              </div>
              <div className="hidden sm:block h-5 w-px bg-[#222830] shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#F5F7F6] truncate">
                  {gymName}
                </p>
                <p className="text-[11px] text-[#7E8790] truncate">
                  {user.name} · Record check-ins
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void loadData(searchQuery)}
                aria-label="Refresh check-in desk"
                className="min-h-[38px] px-3 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#242A30] text-xs font-semibold text-[#CFD5DB] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-emerald-400' : ''}`}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">Sync</span>
              </button>
              <button
                type="button"
                data-testid="staff-logout-btn"
                onClick={onLogout}
                className="min-h-[38px] px-3 rounded-xl bg-[#161A1E] hover:bg-[#1E242A] border border-[#242A30] text-xs font-semibold text-[#CFD5DB] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </header>
      )}

      <main
        className={
          embedded
            ? 'flex-1 w-full space-y-5'
            : 'flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5'
        }
      >
        {/* Heading + Today Stats */}
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-mono text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>CHECK-IN DESK</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.025em] text-[#F5F7F6] mt-1">
              Member Check-In
            </h1>
            <p className="text-xs sm:text-sm text-[#8C949C] mt-0.5">
              {todayIso
                ? `Verify active memberships and record check-ins for ${formatDisplayDate(todayIso)}.`
                : 'Search registered gym members and record valid check-ins.'}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:gap-2.5 shrink-0">
            <div className="rounded-xl bg-[#111315] border border-[#22272B] px-3 py-2 text-center">
              <p className="text-[10px] uppercase tracking-wider text-[#7E8790]">
                Today
              </p>
              <p
                data-testid="staff-desk-today-visits"
                className="text-base font-bold font-mono tabular-nums text-[#F5F7F6]"
              >
                {todaySummary.todayVisits}
              </p>
            </div>
            <div className="rounded-xl bg-[#111315] border border-emerald-500/25 px-3 py-2 text-center">
              <p className="text-[10px] uppercase tracking-wider text-[#7E8790]">
                Unique
              </p>
              <p
                data-testid="staff-desk-unique-today"
                className="text-base font-bold font-mono tabular-nums text-emerald-400"
              >
                {todaySummary.uniqueToday}
              </p>
            </div>
            <div className="rounded-xl bg-[#111315] border border-[#22272B] px-3 py-2 text-center">
              <p className="text-[10px] uppercase tracking-wider text-[#7E8790]">
                By You
              </p>
              <p
                data-testid="staff-desk-by-you"
                className="text-base font-bold font-mono tabular-nums text-[#F5F7F6]"
              >
                {todaySummary.staffRecordedToday}
              </p>
            </div>
          </div>
        </section>

        {/* Feedback Banner */}
        {feedback && (
          <div
            role="status"
            data-testid="staff-checkin-feedback"
            className={`rounded-2xl border px-4 py-3.5 flex items-start gap-3 text-sm ${
              feedback.tone === 'success'
                ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200'
                : feedback.tone === 'warning'
                  ? 'bg-amber-500/12 border-amber-500/35 text-amber-200'
                  : 'bg-rose-500/12 border-rose-500/35 text-rose-200'
            }`}
          >
            {feedback.tone === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            ) : feedback.tone === 'warning' ? (
              <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            )}
            <div className="min-w-0">
              <p className="font-semibold">{feedback.title}</p>
              <p className="text-xs opacity-90 mt-0.5">{feedback.detail}</p>
            </div>
          </div>
        )}

        {loadError && (
          <div
            role="alert"
            className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-xs text-rose-300"
          >
            {loadError}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Member Search & Check-In Panel */}
          <section className="lg:col-span-7 rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-[#1E2226] space-y-3">
              <label
                htmlFor="staff-member-search"
                className="block text-xs font-semibold text-[#CFD5DB]"
              >
                Find Member to Check In
              </label>
              <div className="relative">
                <Search
                  className="w-4 h-4 text-[#6D7680] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="staff-member-search"
                  data-testid="staff-member-search-input"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by member name, Member ID, or mobile..."
                  className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] placeholder:text-[#66707A] focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="divide-y divide-[#1A1E22] max-h-[540px] overflow-y-auto">
              {loading && members.length === 0 ? (
                <p className="px-5 py-10 text-center text-sm text-[#848D95]">
                  Loading gym members...
                </p>
              ) : members.length === 0 ? (
                <p className="px-5 py-10 text-center text-sm text-[#848D95]">
                  No registered members match &ldquo;{searchQuery}&rdquo;.
                </p>
              ) : (
                members.map((member) => {
                  const busy = checkingInMemberId === member.id;
                  return (
                    <div
                      key={member.id}
                      data-testid={`staff-member-card-${member.id}`}
                      className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#14181C] transition-colors"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-[#F5F7F6] truncate">
                            {member.name}
                          </p>
                          {renderStatusBadge(member)}
                        </div>
                        <p className="text-xs font-mono text-[#8C949C]">
                          {member.memberCode} · {formatPhoneDisplay(member.phone)}
                        </p>
                        <p className="text-xs text-[#737D87]">
                          {member.planName}
                          {member.membershipEndDate
                            ? ` · Valid until ${formatDisplayDate(member.membershipEndDate)}`
                            : ''}
                        </p>
                        {!member.eligibleForCheckIn && member.ineligibleReason && (
                          <p className="text-[11px] text-rose-400 font-medium">
                            {member.ineligibleReason}
                          </p>
                        )}
                      </div>

                      <div className="shrink-0">
                        {member.checkedInToday ? (
                          <button
                            type="button"
                            data-testid={`staff-checkin-btn-${member.id}`}
                            disabled={busy}
                            onClick={() => void handleRecordCheckIn(member)}
                            className="w-full sm:w-auto min-h-[42px] px-3.5 rounded-xl bg-[#161C20] hover:bg-[#1D242A] border border-emerald-500/30 text-xs font-semibold text-emerald-400 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Already Checked In</span>
                          </button>
                        ) : member.eligibleForCheckIn ? (
                          <button
                            type="button"
                            data-testid={`staff-checkin-btn-${member.id}`}
                            disabled={busy}
                            onClick={() => void handleRecordCheckIn(member)}
                            className="w-full sm:w-auto min-h-[42px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                          >
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>{busy ? 'Recording...' : 'Check In'}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            data-testid={`staff-checkin-btn-${member.id}`}
                            disabled
                            className="w-full sm:w-auto min-h-[42px] px-3.5 rounded-xl bg-[#16191D] border border-[#242A30] text-xs font-semibold text-[#6D7680] cursor-not-allowed"
                          >
                            Ineligible
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Today's Check-In History */}
          <section
            data-testid="staff-today-history"
            className="lg:col-span-5 rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden"
          >
            <div className="px-4 sm:px-5 py-4 border-b border-[#1E2226] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock
                  className="w-4 h-4 text-emerald-400 shrink-0"
                  aria-hidden="true"
                />
                <h2 className="text-sm font-semibold text-[#F5F7F6]">
                  Today&apos;s Check-Ins
                </h2>
              </div>
              <span className="text-xs font-mono text-[#7E8790]">
                {todayRecords.length} visits
              </span>
            </div>

            <div className="divide-y divide-[#1A1E22] max-h-[540px] overflow-y-auto">
              {todayRecords.length === 0 ? (
                <p className="px-5 py-10 text-center text-xs text-[#848D95]">
                  No members have checked in yet today.
                </p>
              ) : (
                todayRecords.map((rec) => (
                  <div
                    key={rec.id}
                    data-testid={`staff-history-item-${rec.id}`}
                    className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#F5F7F6] truncate">
                        {rec.memberName}
                      </p>
                      <p className="text-[#7E8790] truncate mt-0.5">
                        <span className="font-mono">{rec.memberCode}</span> ·{' '}
                        {formatRecordMethod(rec)}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono tabular-nums text-[#E5EAE8]">
                        {rec.checkInTime}
                      </p>
                      <span className="text-[11px] font-medium text-emerald-400">
                        Checked In
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
