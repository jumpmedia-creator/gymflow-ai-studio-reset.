import type { MembershipCardDisplayStatus } from '../services/calculations/membershipCalculations';

export type TabId = 'home' | 'attendance' | 'membership' | 'profile';

export type MembershipStatus = 'active' | 'expired' | 'suspended' | 'frozen';

export interface GymLocation {
  id: string;
  name: string;
  address: string;
  hours: string;
}

export interface MemberProfile {
  firstName: string;
  lastName: string;
  fullName: string;
  memberId: string;
  phone: string;
  email: string;
  dateOfBirth?: string;
  avatarUrl: string;
  homeGym: GymLocation;
  membership: {
    planName: string;
    status: MembershipStatus;
    cardStatus?: MembershipCardDisplayStatus;
    cardStatusLabel?: string;
    daysRemaining?: number;
    startDate: string;
    expiryDate: string;
    billingCycle: string;
    monthlyGoal: number;
    autoRenew: boolean;
    includedAccess: string[];
  };
}

export interface AttendanceRecord {
  id: string;
  /** ISO local date YYYY-MM-DD */
  dateIso: string;
  /** Formatted local time, e.g. "7:42 AM" */
  checkInTime: string;
  /** Epoch milliseconds for ordering */
  timestampMs: number;
  gymId: string;
  gymName: string;
  status: 'Verified';
}

export type CheckInErrorCode =
  | 'invalid_qr'
  | 'expired_qr'
  | 'revoked_qr'
  | 'already_checked_in'
  | 'wrong_gym'
  | 'inactive_kiosk'
  | 'membership_frozen'
  | 'membership_expired'
  | 'membership_suspended'
  | 'membership_pending'
  | 'membership_pending_payment'
  | 'member_deleted'
  | 'camera_permission_denied'
  | 'network_error';

export type CheckInVerificationResult =
  | {
      ok: true;
      record: AttendanceRecord;
      gymName: string;
      checkInTime: string;
      newStreak: number;
      monthlyCount: number;
    }
  | {
      ok: false;
      code: CheckInErrorCode;
      title: string;
      message: string;
    };

export interface AccountSettings {
  checkInReminders: boolean;
  weeklySummary: boolean;
  scanHaptics: boolean;
  biometricLock: boolean;
}

export interface AttendanceMetrics {
  checkedInToday: boolean;
  todayRecord: AttendanceRecord | null;
  lastCheckInRecord: AttendanceRecord | null;
  monthlyCount: number;
  weeklyCount: number;
  currentStreak: number;
}

export interface CalendarDayCell {
  dateIso: string;
  dayNumber: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  isFuture: boolean;
  record: AttendanceRecord | null;
}

export interface StreakDayBreakdown {
  dateIso: string;
  weekdayShort: string;
  dayNumber: number;
  isToday: boolean;
  visited: boolean;
  inStreak: boolean;
  isPendingToday: boolean;
  record: AttendanceRecord | null;
}

export interface StreakBreakdownSummary {
  streakCount: number;
  checkedInToday: boolean;
  days: StreakDayBreakdown[];
  earlierStreakDays: number;
  streakStartDateIso: string | null;
  streakEndDateIso: string | null;
}
