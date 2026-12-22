import type { AccountSettings, AttendanceRecord, MemberProfile } from '../types/gymflow';
import { AUTHORIZED_GYMS, shiftDateIso, toLocalDateIso } from '../utils/checkinService';

export const MEMBER_AVATAR_PATH = '/src/assets/images/member_avatar_alex_1795833458725.jpg';
export const GYM_KIOSK_LOBBY_PATH = '/src/assets/images/gym_kiosk_lobby_1795833460551.jpg';

export const INITIAL_MEMBER_PROFILE: MemberProfile = {
  firstName: 'Marcus',
  lastName: 'Cole',
  fullName: 'Marcus Cole',
  memberId: 'GF-849201',
  phone: '+1 (206) 555-0194',
  email: 'marcus.cole@example.com',
  avatarUrl: MEMBER_AVATAR_PATH,
  homeGym: AUTHORIZED_GYMS['meridian-01'],
  membership: {
    planName: 'Performance All-Access',
    status: 'active',
    startDate: 'Jun 1, 2026',
    expiryDate: 'May 31, 2027',
    billingCycle: 'Annual · Auto-renew',
    monthlyGoal: 16,
    autoRenew: true,
    includedAccess: [
      'Unlimited all-club floor & strength zone access',
      'Sauna, cold plunge & recovery lounge',
      'Complimentary locker & towel service',
      '2 guest passes per quarter',
    ],
  },
};

export const INITIAL_ACCOUNT_SETTINGS: AccountSettings = {
  checkInReminders: true,
  weeklySummary: true,
  scanHaptics: true,
  biometricLock: false,
};

/**
 * Generates deterministic, realistic historical check-ins anchored relative to today
 * so the member starts with an active 4-day streak ending yesterday and ready to check in today.
 */
export function buildInitialAttendanceHistory(now: Date = new Date()): AttendanceRecord[] {
  const todayIso = toLocalDateIso(now);

  const offsets: Array<{
    daysAgo: number;
    hour: number;
    minute: number;
    timeLabel: string;
    gymId: 'meridian-01' | 'foundry-02';
  }> = [
    { daysAgo: 1, hour: 7, minute: 18, timeLabel: '7:18 AM', gymId: 'meridian-01' },
    { daysAgo: 2, hour: 7, minute: 4, timeLabel: '7:04 AM', gymId: 'meridian-01' },
    { daysAgo: 3, hour: 18, minute: 12, timeLabel: '6:12 PM', gymId: 'foundry-02' },
    { daysAgo: 4, hour: 7, minute: 32, timeLabel: '7:32 AM', gymId: 'meridian-01' },
    { daysAgo: 6, hour: 8, minute: 45, timeLabel: '8:45 AM', gymId: 'meridian-01' },
    { daysAgo: 8, hour: 7, minute: 11, timeLabel: '7:11 AM', gymId: 'meridian-01' },
    { daysAgo: 9, hour: 17, minute: 50, timeLabel: '5:50 PM', gymId: 'foundry-02' },
    { daysAgo: 11, hour: 7, minute: 26, timeLabel: '7:26 AM', gymId: 'meridian-01' },
    { daysAgo: 13, hour: 9, minute: 15, timeLabel: '9:15 AM', gymId: 'meridian-01' },
    { daysAgo: 15, hour: 7, minute: 8, timeLabel: '7:08 AM', gymId: 'meridian-01' },
    { daysAgo: 17, hour: 18, minute: 24, timeLabel: '6:24 PM', gymId: 'foundry-02' },
    { daysAgo: 19, hour: 7, minute: 19, timeLabel: '7:19 AM', gymId: 'meridian-01' },
    { daysAgo: 21, hour: 8, minute: 5, timeLabel: '8:05 AM', gymId: 'meridian-01' },
    { daysAgo: 24, hour: 7, minute: 40, timeLabel: '7:40 AM', gymId: 'meridian-01' },
  ];

  return offsets.map((entry) => {
    const dateIso = shiftDateIso(todayIso, -entry.daysAgo);
    const [y, m, d] = dateIso.split('-').map(Number);
    const gym = AUTHORIZED_GYMS[entry.gymId];
    return {
      id: `att-${dateIso}`,
      dateIso,
      checkInTime: entry.timeLabel,
      timestampMs: new Date(y, m - 1, d, entry.hour, entry.minute, 0).getTime(),
      gymId: gym.id,
      gymName: gym.name,
      status: 'Verified',
    };
  });
}
