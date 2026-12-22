import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  Flame,
  PauseCircle,
  ScanLine,
} from 'lucide-react';
import type {
  AttendanceMetrics,
  AttendanceRecord,
  MemberProfile,
  TabId,
} from '../types/gymflow';
import type {
  GymFrontDeskContactSummary,
  MemberPortalAccessSummary,
} from '../services/member/memberAccessService';
import { formatDisplayDate } from '../utils/checkinService';
import { GymFlowLogo } from './GymFlowLogo';
import { MemberAvatar } from './MemberAvatar';
import { MemberRestrictedAccessCard } from './member/MemberRestrictedAccessCard';

interface HomeViewProps {
  member: MemberProfile;
  metrics: AttendanceMetrics;
  recentRecords: AttendanceRecord[];
  todayIso: string;
  access?: MemberPortalAccessSummary;
  frontDeskContacts?: GymFrontDeskContactSummary;
  onOpenScanner: () => void;
  onNavigate: (tab: TabId) => void;
}

function MembershipStatusIndicator({
  membership,
}: {
  membership: MemberProfile['membership'];
}) {
  const cardStatus =
    membership.cardStatus ??
    (membership.status === 'active'
      ? 'ACTIVE'
      : membership.status === 'frozen'
        ? 'FROZEN'
        : membership.status === 'expired'
          ? 'EXPIRED'
          : 'SUSPENDED');
  const label = membership.cardStatusLabel ?? cardStatus.replace(/_/g, ' ');

  if (cardStatus === 'ACTIVE') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.06em] text-emerald-400">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>ACTIVE</span>
      </span>
    );
  }
  if (cardStatus === 'ABOUT_TO_EXPIRE') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.06em] text-amber-400">
        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>ABOUT TO EXPIRE</span>
      </span>
    );
  }
  if (cardStatus === 'PENDING_PAYMENT') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.06em] text-amber-400">
        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>PENDING PAYMENT</span>
      </span>
    );
  }
  if (cardStatus === 'FROZEN') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.06em] text-sky-400">
        <PauseCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>FROZEN</span>
      </span>
    );
  }
  if (cardStatus === 'EXPIRED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.06em] text-rose-400">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>EXPIRED</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.06em] text-rose-400">
      <Ban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function HomeView({
  member,
  metrics,
  recentRecords,
  todayIso,
  access,
  frontDeskContacts,
  onOpenScanner,
  onNavigate,
}: HomeViewProps) {
  const canCheckIn = access ? access.canCheckIn : member.membership.status === 'active';
  const goalProgress = Math.min(
    100,
    Math.round((metrics.monthlyCount / member.membership.monthlyGoal) * 100)
  );

  const lastCheckInText = metrics.lastCheckInRecord
    ? `${formatDisplayDate(metrics.lastCheckInRecord.dateIso, todayIso)} · ${
        metrics.lastCheckInRecord.checkInTime
      }`
    : 'No visits yet';

  return (
    <div className="space-y-6 md:space-y-8">
      {/* Mobile Header */}
      <header className="md:hidden flex items-center justify-between gap-4 pt-1">
        <div className="min-w-0">
          <div className="mb-2.5">
            <GymFlowLogo compact />
          </div>
          <h1 className="text-[22px] leading-tight font-bold tracking-[-0.02em] text-[#F5F7F6] truncate">
            Good morning, {member.firstName}
          </h1>
          <p className="text-xs text-[#8C949C] mt-0.5 truncate">
            {member.homeGym.name}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('profile')}
          aria-label="Open profile"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 cursor-pointer shrink-0"
        >
          <MemberAvatar src={member.avatarUrl} name={member.fullName} size="md" />
        </button>
      </header>

      {/* Desktop Welcome Row */}
      <div className="hidden md:flex items-end justify-between gap-6">
        <div>
          <p className="text-sm text-[#8C949C] mb-1">{member.homeGym.name}</p>
          <h1 className="text-3xl font-bold tracking-[-0.025em] text-[#F5F7F6]">
            Good morning, {member.firstName}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('profile')}
          aria-label="Open profile"
          className="inline-flex items-center gap-3 px-3 py-1.5 rounded-2xl hover:bg-[#14171A] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <div className="text-right">
            <p className="text-sm font-medium text-[#F5F7F6] leading-tight">
              {member.fullName}
            </p>
            <p className="text-xs font-mono text-[#8C949C] tabular-nums">
              {member.memberId}
            </p>
          </div>
          <MemberAvatar src={member.avatarUrl} name={member.fullName} size="sm" />
        </button>
      </div>

      {/* Primary Hero Row: Scan-to-Check-In CTA (or Restricted Access + Front Desk Contacts) + Membership Status Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {!canCheckIn && access && frontDeskContacts ? (
          <div className="lg:col-span-7 flex flex-col">
            <MemberRestrictedAccessCard
              access={access}
              frontDeskContacts={frontDeskContacts}
              gymName={member.homeGym.name}
              expiryDate={member.membership.expiryDate}
            />
          </div>
        ) : (
          /* Dominant Focal Anchor: SCAN TO CHECK IN */
          <section
            aria-labelledby="checkin-hero-title"
            className="lg:col-span-7 relative overflow-hidden rounded-3xl bg-[#131618] border border-[#242A2E] p-6 sm:p-7 flex flex-col justify-between"
          >
            {/* Subtle architectural top accent hairline */}
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-500/45 to-transparent"
            />

            <div className="flex items-start justify-between gap-4">
              <div className="space-y-2 max-w-md">
                <p className="text-xs font-medium text-emerald-400 tracking-wide">
                  Club Entrance Check-In
                </p>
                <h2
                  id="checkin-hero-title"
                  className="text-2xl sm:text-[28px] font-bold tracking-[-0.02em] text-[#F5F7F6] leading-tight"
                >
                  SCAN TO CHECK IN
                </h2>
                <p className="text-sm sm:text-[15px] text-[#9AA3AC] leading-relaxed">
                  Scan the QR code displayed at your gym
                </p>
              </div>

              <div
                aria-hidden="true"
                className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0"
              >
                <ScanLine className="w-6 h-6" strokeWidth={1.9} />
              </div>
            </div>

            <div className="mt-7 space-y-3.5">
              <button
                type="button"
                onClick={onOpenScanner}
                data-testid="home-scan-qr-btn"
                className="w-full min-h-[52px] px-6 py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] text-[#04140A] text-[15px] font-bold tracking-[-0.01em] flex items-center justify-center gap-2.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#131618]"
              >
                <ScanLine className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
                <span>Scan QR Code</span>
              </button>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8C949C] pt-0.5">
                {metrics.checkedInToday && metrics.todayRecord ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Checked in today at{' '}
                      <span className="font-mono tabular-nums">
                        {metrics.todayRecord.checkInTime}
                      </span>
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 shrink-0 text-[#727B84]" aria-hidden="true" />
                    <span>Not checked in yet today</span>
                  </span>
                )}
                <span className="text-[#6F7880]">{member.homeGym.hours}</span>
              </div>
            </div>
          </section>
        )}

        {/* Membership Status Card */}
        <section
          aria-labelledby="membership-status-heading"
          className="lg:col-span-5 rounded-3xl bg-[#111315] border border-[#22272B] p-6 sm:p-7 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#1E2226]">
              <h2
                id="membership-status-heading"
                className="text-sm font-semibold text-[#C9D1D7]"
              >
                Membership Status
              </h2>
              <MembershipStatusIndicator membership={member.membership} />
            </div>

            <div className="pt-5 space-y-4">
              <div>
                <p className="text-xs text-[#7E8790]">Current plan</p>
                <p className="text-lg font-bold text-[#F5F7F6] mt-0.5 tracking-[-0.015em]">
                  {member.membership.planName}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4 pt-1">
                <div>
                  <p className="text-xs text-[#7E8790]">Expiry date</p>
                  <p className="text-sm font-medium font-mono tabular-nums text-[#E5EAE8] mt-1">
                    {member.membership.expiryDate}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#7E8790]">Member ID</p>
                  <p className="text-sm font-medium font-mono tabular-nums text-[#E5EAE8] mt-1">
                    {member.memberId}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-5 mt-5 border-t border-[#1E2226] flex items-center justify-between gap-3">
            <span className="text-xs text-[#848D95] truncate">
              {member.homeGym.name}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('membership')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E5EAE8] hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0 min-h-[36px] px-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
            >
              <span>View card</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </section>
      </div>

      {/* Activity Summary Strip: 2x2 on mobile, 4-col on desktop with crisp hairline grid */}
      <section
        aria-label="Attendance summary"
        className="rounded-3xl bg-[#1E2226] border border-[#22272B] grid grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden"
      >
        {/* Today's Check-In Status */}
        <div className="bg-[#111315] p-5 sm:p-6 flex flex-col justify-between gap-2">
          <span className="text-xs text-[#848D95]">Today’s status</span>
          <div>
            <p
              className={`text-base sm:text-lg font-bold tracking-[-0.01em] ${
                metrics.checkedInToday ? 'text-emerald-400' : 'text-[#F5F7F6]'
              }`}
            >
              {metrics.checkedInToday ? 'Checked In' : 'Not Checked In'}
            </p>
            <p className="text-xs text-[#7E8790] font-mono tabular-nums mt-1">
              {metrics.todayRecord
                ? metrics.todayRecord.checkInTime
                : 'Ready to scan'}
            </p>
          </div>
        </div>

        {/* Last Check-In Time */}
        <div className="bg-[#111315] p-5 sm:p-6 flex flex-col justify-between gap-2">
          <span className="text-xs text-[#848D95]">Last check-in</span>
          <div>
            <p className="text-base sm:text-lg font-bold font-mono tabular-nums text-[#F5F7F6] tracking-[-0.01em]">
              {metrics.lastCheckInRecord
                ? metrics.lastCheckInRecord.checkInTime
                : '—'}
            </p>
            <p className="text-xs text-[#7E8790] mt-1 truncate">
              {lastCheckInText}
            </p>
          </div>
        </div>

        {/* Attendance This Month */}
        <div className="bg-[#111315] p-5 sm:p-6 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#848D95]">This month</span>
            <span className="text-[11px] font-mono tabular-nums text-[#6E7780]">
              Goal {member.membership.monthlyGoal}
            </span>
          </div>
          <div>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#F5F7F6] leading-none">
              {metrics.monthlyCount}{' '}
              <span className="text-xs font-sans font-medium text-[#848D95]">
                visits
              </span>
            </p>
            <div
              aria-hidden="true"
              className="mt-2.5 h-1.5 w-full rounded-full bg-[#1E2327] overflow-hidden"
            >
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${goalProgress}%` }}
              />
            </div>
          </div>
        </div>

        {/* Current Attendance Streak */}
        <div className="bg-[#111315] p-5 sm:p-6 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#848D95]">Current streak</span>
            <Flame className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          </div>
          <div>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#F5F7F6] leading-none">
              {metrics.currentStreak}{' '}
              <span className="text-xs font-sans font-medium text-[#848D95]">
                {metrics.currentStreak === 1 ? 'day' : 'days'}
              </span>
            </p>
            <p className="text-xs text-[#7E8790] mt-1.5">
              {metrics.checkedInToday
                ? 'Active streak maintained'
                : 'Scan today to extend'}
            </p>
          </div>
        </div>
      </section>

      {/* Recent Check-Ins List */}
      <section aria-labelledby="recent-visits-heading" className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2
            id="recent-visits-heading"
            className="text-base font-semibold text-[#F5F7F6]"
          >
            Recent Check-Ins
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('attendance')}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3AC] hover:text-emerald-400 transition-colors min-h-[36px] px-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
          >
            <span>View history</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="rounded-3xl bg-[#111315] border border-[#22272B] divide-y divide-[#1D2125]">
          {recentRecords.length === 0 ? (
            <p className="px-5 py-6 text-sm text-[#7E8790]">
              No check-ins recorded yet.
            </p>
          ) : (
            recentRecords.slice(0, 3).map((rec) => (
              <div
                key={rec.id}
                className="px-5 py-4 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#F5F7F6] truncate">
                    {rec.gymName}
                  </p>
                  <div className="flex items-center gap-2 text-xs text-[#848D95] mt-0.5">
                    <span>{formatDisplayDate(rec.dateIso, todayIso)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{rec.checkInTime}</span>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{rec.status}</span>
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
