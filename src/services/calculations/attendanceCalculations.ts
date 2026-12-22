import type { GymAttendanceRecord, GymMemberRecord } from '../../types/saas';
import { addCalendarDays, diffCalendarDays } from './dateCalculations.ts';

export interface PeakHourSummary {
  hour: number;
  label: string;
  count: number;
}

export interface GymAttendanceAnalytics {
  todayVisits: number;
  uniqueVisitorsToday: number;
  weeklyVisits: number;
  monthlyVisits: number;
  averageFrequency: number;
  attendanceRatePercent: number;
  peakHours: PeakHourSummary[];
  hourlyDistribution: PeakHourSummary[];
  dailyTrend: Array<{ dateIso: string; visits: number; uniqueVisitors: number }>;
  dailyTrend14d: Array<{ dateIso: string; visits: number; uniqueVisitors: number }>;
}

export function formatHourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12} ${suffix}`;
}

/**
 * Calculates daily/weekly/monthly attendance, unique visitors, peak hours (handling ties),
 * attendance frequency, and attendance rate safely without dividing by zero.
 */
export function calculateGymAttendanceAnalytics(params: {
  records: GymAttendanceRecord[];
  eligibleMemberCount: number;
  gymLocalTodayIso: string;
}): GymAttendanceAnalytics {
  const { records, eligibleMemberCount, gymLocalTodayIso } = params;
  const successful = records.filter((r) => r.status === 'SUCCESS');

  const todayRecords = successful.filter(
    (r) => r.checkInDate === gymLocalTodayIso
  );
  const todayVisits = todayRecords.length;
  const uniqueVisitorsToday = new Set(todayRecords.map((r) => r.memberId)).size;

  const weekStart = addCalendarDays(gymLocalTodayIso, -6);
  const weeklyRecords = successful.filter(
    (r) => r.checkInDate >= weekStart && r.checkInDate <= gymLocalTodayIso
  );
  const weeklyVisits = weeklyRecords.length;

  const monthPrefix = gymLocalTodayIso.slice(0, 7);
  const monthlyRecords = successful.filter((r) =>
    r.checkInDate.startsWith(monthPrefix)
  );
  const monthlyVisits = monthlyRecords.length;

  const uniqueMonthlyMembers = new Set(monthlyRecords.map((r) => r.memberId)).size;
  const averageFrequency =
    eligibleMemberCount > 0
      ? Number((monthlyVisits / eligibleMemberCount).toFixed(2))
      : 0;
  const attendanceRatePercent =
    eligibleMemberCount > 0
      ? Number(((uniqueMonthlyMembers / eligibleMemberCount) * 100).toFixed(1))
      : 0;

  // Hourly distribution (5 AM to 11 PM plus any other recorded hours)
  const hourCounts = new Map<number, number>();
  for (const r of successful) {
    hourCounts.set(r.checkInHour, (hourCounts.get(r.checkInHour) ?? 0) + 1);
  }

  let maxCount = 0;
  for (const count of hourCounts.values()) {
    if (count > maxCount) maxCount = count;
  }

  const hourlyDistribution: PeakHourSummary[] = [];
  for (let h = 5; h <= 22; h += 1) {
    hourlyDistribution.push({
      hour: h,
      label: formatHourLabel(h),
      count: hourCounts.get(h) ?? 0,
    });
  }

  const peakHours: PeakHourSummary[] =
    maxCount > 0
      ? Array.from(hourCounts.entries())
          .filter(([, count]) => count === maxCount)
          .sort(([a], [b]) => a - b)
          .map(([hour, count]) => ({
            hour,
            label: formatHourLabel(hour),
            count,
          }))
      : [];

  // Last 14 days trend (and last 7 days slice for backward compatibility)
  const dailyTrend14d: Array<{
    dateIso: string;
    visits: number;
    uniqueVisitors: number;
  }> = [];
  for (let offset = -13; offset <= 0; offset += 1) {
    const dateIso = addCalendarDays(gymLocalTodayIso, offset);
    const dayRecs = successful.filter((r) => r.checkInDate === dateIso);
    dailyTrend14d.push({
      dateIso,
      visits: dayRecs.length,
      uniqueVisitors: new Set(dayRecs.map((r) => r.memberId)).size,
    });
  }
  const dailyTrend = dailyTrend14d.slice(-7);

  return {
    todayVisits,
    uniqueVisitorsToday,
    weeklyVisits,
    monthlyVisits,
    averageFrequency,
    attendanceRatePercent,
    peakHours,
    hourlyDistribution,
    dailyTrend,
    dailyTrend14d,
  };
}

export type MemberActivityClassification =
  | 'NEVER_ATTENDED'
  | 'INACTIVE'
  | 'ACTIVE';

export interface MemberInactivityReportItem {
  memberId: string;
  memberName: string;
  memberCode: string;
  lastVisitDate: string | null;
  daysSinceLastVisit: number | null;
  classification: MemberActivityClassification;
  totalVisits: number;
}

/**
 * Classifies members into NEVER_ATTENDED, INACTIVE (>= thresholdDays), or ACTIVE.
 */
export function classifyMemberInactivity(params: {
  members: GymMemberRecord[];
  records: GymAttendanceRecord[];
  gymLocalTodayIso: string;
  inactivityThresholdDays?: number;
}): MemberInactivityReportItem[] {
  const {
    members,
    records,
    gymLocalTodayIso,
    inactivityThresholdDays = 7,
  } = params;

  const byMember = new Map<string, GymAttendanceRecord[]>();
  for (const r of records) {
    if (r.status !== 'SUCCESS') continue;
    const list = byMember.get(r.memberId) ?? [];
    list.push(r);
    byMember.set(r.memberId, list);
  }

  return members
    .filter((m) => m.accountStatus !== 'ARCHIVED')
    .map((member) => {
      const mRecs = byMember.get(member.id) ?? [];
      if (mRecs.length === 0) {
        return {
          memberId: member.id,
          memberName: member.name,
          memberCode: member.memberCode,
          lastVisitDate: null,
          daysSinceLastVisit: null,
          classification: 'NEVER_ATTENDED' as const,
          totalVisits: 0,
        };
      }

      const sorted = [...mRecs].sort((a, b) =>
        b.checkInDate.localeCompare(a.checkInDate)
      );
      const lastVisitDate = sorted[0].checkInDate;
      const daysSince = Math.max(
        0,
        diffCalendarDays(lastVisitDate, gymLocalTodayIso)
      );
      return {
        memberId: member.id,
        memberName: member.name,
        memberCode: member.memberCode,
        lastVisitDate,
        daysSinceLastVisit: daysSince,
        classification:
          daysSince >= inactivityThresholdDays ? 'INACTIVE' : 'ACTIVE',
        totalVisits: mRecs.length,
      };
    });
}
