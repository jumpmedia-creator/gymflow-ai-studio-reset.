import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AuthSessionUser, GymRecord } from '../../types/saas.ts';
import { ALL_STAFF_PERMISSIONS } from '../../types/saas.ts';
import { getDefaultRouteForRole } from '../../utils/router.ts';
import { calculateGymAttendanceAnalytics } from '../../services/calculations/attendanceCalculations.ts';
import { GymPortal } from './GymPortal.tsx';
import {
  GymDashboardSection,
  type DashboardFilterState,
  type GymDashboardData,
} from './GymDashboardSection.tsx';

function makeTestGym(id = 'gym-alpha', name = 'Alpha Fitness Club'): GymRecord {
  return {
    id,
    gymCode: 'GF-KA-001',
    name,
    slug: id,
    ownerUserId: 'owner-alpha',
    status: 'ACTIVE',
    createdAtIso: '2026-01-15',
    cancelledAtIso: null,
    settings: {
      gymName: name,
      logoText: 'AF',
      phone: '+91 98000 11111',
      email: 'alpha@gymflow.test',
      address: 'Indiranagar 100ft Rd',
      city: 'Bengaluru',
      state: 'Karnataka',
      country: 'India',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      taxRatePercent: 0,
      operatingHours: '05:00 - 22:00',
      maxStaffDiscountPercent: 10,
      freezeRequiresApproval: false,
      allowMultipleCheckInsPerDay: false,
      minCheckInIntervalMinutes: 60,
      qrMode: 'ROTATING',
      qrTokenTtlSeconds: 60,
      memberIdPrefix: 'AF',
      paymentMethods: ['UPI', 'CASH', 'CARD'],
      notificationsEnabled: true,
    },
    branches: [],
  };
}

function makeOwnerUser(overrides: Partial<AuthSessionUser> = {}): AuthSessionUser {
  return {
    id: 'owner-alpha',
    name: 'Aarav Rao',
    email: 'aarav@alpha.test',
    role: 'GYM_OWNER',
    gymId: 'gym-alpha',
    memberId: null,
    staffRoleLabel: null,
    ownedGyms: [
      {
        id: 'gym-alpha',
        gymCode: 'GF-KA-001',
        name: 'Alpha Fitness Club',
        city: 'Bengaluru',
        state: 'Karnataka',
        address: 'Indiranagar 100ft Rd',
        status: 'ACTIVE',
        planId: 'plan-pro',
        planName: 'Pro',
        subscriptionStatus: 'ACTIVE',
        billingInterval: 'MONTHLY',
        renewalDateIso: '2027-01-15',
      },
      {
        id: 'gym-beta',
        gymCode: 'GF-KA-002',
        name: 'Beta Strength Studio',
        city: 'Mysuru',
        state: 'Karnataka',
        address: 'Gokulam Main Rd',
        status: 'ACTIVE',
        planId: 'plan-growth',
        planName: 'Growth',
        subscriptionStatus: 'ACTIVE',
        billingInterval: 'MONTHLY',
        renewalDateIso: '2027-01-15',
      },
    ],
    permissions: [...ALL_STAFF_PERMISSIONS],
    ...overrides,
  };
}

function makeDashboardData(): GymDashboardData {
  const todayIso = '2026-12-08';
  const attendanceAnalytics = calculateGymAttendanceAnalytics({
    records: [
      {
        id: 'att-1',
        gymId: 'gym-alpha',
        memberId: 'mem-1',
        memberName: 'Priya Nair',
        memberCode: 'AF-1001',
        membershipId: 'ms-1',
        checkInDate: todayIso,
        checkInTime: '07:15 AM',
        checkInHour: 7,
        checkOutTime: null,
        method: 'QR_KIOSK',
        kioskId: 'kiosk-1',
        status: 'SUCCESS',
        note: '',
        createdAt: '2026-12-08T01:45:00.000Z',
        timestampMs: 1796694300000,
      },
      {
        id: 'att-2',
        gymId: 'gym-alpha',
        memberId: 'mem-2',
        memberName: 'Rohan Menon',
        memberCode: 'AF-1002',
        membershipId: 'ms-2',
        checkInDate: '2026-12-07',
        checkInTime: '06:30 PM',
        checkInHour: 18,
        checkOutTime: null,
        method: 'MANUAL_STAFF',
        kioskId: null,
        status: 'SUCCESS',
        note: '',
        createdAt: '2026-12-07T13:00:00.000Z',
        timestampMs: 1796648400000,
      },
    ],
    eligibleMemberCount: 10,
    gymLocalTodayIso: todayIso,
  });

  return {
    gym: makeTestGym(),
    todayIso,
    branches: [],
    filters: {
      range: '30d',
      startDate: '2026-11-09',
      endDate: todayIso,
      branchId: 'ALL',
      revenueGranularity: 'daily',
      attendanceGranularity: 'daily',
      growthGranularity: 'daily',
    },
    kpis: {
      totalMembers: 15,
      activeMembers: 10,
      inactiveAccounts: 1,
      inactiveMembersCount: 3,
      membersWithoutActiveMembership: 5,
      expiredMembers: 2,
      frozenMembers: 1,
      frozenPaymentRequiredCount: 0,
      expiringSoonCount: 2,
      newMembersThisMonth: 4,
      todayCheckIns: 1,
      uniqueVisitorsToday: 1,
      monthlyRevenueMinor: 1250000,
      outstandingDuesMinor: 150000,
    },
    analytics: null,
    expiringSoon: [
      {
        membershipId: 'ms-exp-1',
        memberId: 'mem-exp-1',
        memberName: 'Kavya Sharma',
        memberCode: 'AF-1009',
        planId: 'plan-1',
        planName: 'Quarterly Pro',
        endDate: '2026-12-11',
        daysRemaining: 3,
        outstandingMinor: 0,
        planPriceMinor: 450000,
      },
    ],
    todayCheckInsList: [
      {
        id: 'att-1',
        memberId: 'mem-1',
        memberName: 'Priya Nair',
        memberCode: 'AF-1001',
        checkInDate: todayIso,
        checkInTime: '07:15 AM',
        method: 'QR_KIOSK',
        status: 'SUCCESS',
      },
    ],
    revenue: {
      grossCashCollectedMinor: 1300000,
      refundsMinor: 50000,
      netCashCollectedMinor: 1250000,
      newMembershipSalesMinor: 600000,
      renewalRevenueMinor: 550000,
      upgradeRevenueMinor: 100000,
      addonRevenueMinor: 50000,
      outstandingBalanceMinor: 150000,
    },
    attendanceAnalytics,
    retention: {
      cohortRetentionRatePercent: 80,
      cohortStartCount: 10,
      cohortRemainingCount: 8,
      renewalRatePercent: 80,
      eligibleExpiredCount: 10,
      renewedWithinWindowCount: 8,
      memberChurnRatePercent: 20,
      churnedCount: 2,
    },
    renewalsDue: {
      in7Days: 2,
      in15Days: 3,
      in30Days: 5,
      expired: 2,
      upcomingList: [
        {
          membershipId: 'ms-exp-1',
          memberId: 'mem-exp-1',
          memberName: 'Kavya Sharma',
          memberCode: 'AF-1009',
          planId: 'plan-1',
          planName: 'Quarterly Pro',
          endDate: '2026-12-11',
          daysRemaining: 3,
        },
      ],
    },
    inactivitySummary: {
      neverAttended: [
        {
          memberId: 'mem-never',
          memberName: 'Dev Patel',
          memberCode: 'AF-1012',
          lastVisitDate: null,
          daysSinceLastVisit: null,
          classification: 'NEVER_ATTENDED',
          totalVisits: 0,
        },
      ],
      inactive7Days: [
        {
          memberId: 'mem-7d',
          memberName: 'Neha Verma',
          memberCode: 'AF-1013',
          lastVisitDate: '2026-11-25',
          daysSinceLastVisit: 13,
          classification: 'INACTIVE',
          totalVisits: 4,
        },
      ],
    },
    notifications: [
      {
        id: 'notif-1',
        dedupeKey: 'exp-ms-exp-1',
        gymId: 'gym-alpha',
        recipientRole: 'OWNER',
        recipientUserId: 'owner-alpha',
        memberId: 'mem-exp-1',
        category: 'MEMBERSHIP_EXPIRING',
        title: 'Membership expiring soon',
        message: 'Kavya Sharma expires in 3 days.',
        createdAt: '2026-12-08T02:00:00.000Z',
        read: false,
      },
    ],
    recentAuditLogs: [],
  };
}

describe('Gym Owner Dashboard Restoration — Routing, Navigation & Content', () => {
  it('routes GYM_OWNER and dashboard-permitted staff to /gym/dashboard while preserving other role defaults', () => {
    assert.equal(getDefaultRouteForRole('GYM_OWNER'), '/gym/dashboard');
    assert.equal(
      getDefaultRouteForRole('GYM_STAFF', ['dashboard.view']),
      '/gym/dashboard'
    );
    assert.equal(
      getDefaultRouteForRole('GYM_STAFF', ['members.view']),
      '/gym/members'
    );
    assert.equal(
      getDefaultRouteForRole('GYM_STAFF', ['attendance.manualCheckIn']),
      '/gym/checkin'
    );
    assert.equal(getDefaultRouteForRole('GYM_MEMBER'), '/member/home');
    assert.equal(getDefaultRouteForRole('SUPER_ADMIN'), '/platform/dashboard');
  });

  it('renders Dashboard as the first navigation item for Gym Owner and preserves all other sections', () => {
    const ownerHtml = renderToStaticMarkup(
      <GymPortal
        user={makeOwnerUser()}
        pathname="/gym/dashboard"
        onLogout={() => {}}
      />
    );

    const dashNavIdx = ownerHtml.indexOf('data-testid="gym-nav-dashboard"');
    const membersNavIdx = ownerHtml.indexOf('data-testid="gym-nav-members"');
    const reportsNavIdx = ownerHtml.indexOf('data-testid="gym-nav-reports"');
    const subNavIdx = ownerHtml.indexOf('data-testid="gym-nav-subscription"');
    const settingsNavIdx = ownerHtml.indexOf('data-testid="gym-nav-settings"');

    assert.ok(dashNavIdx > -1, 'Dashboard nav button must be rendered');
    assert.ok(
      dashNavIdx < membersNavIdx,
      'Dashboard must appear before Members in Gym Owner navigation'
    );
    assert.ok(reportsNavIdx > -1, 'Reports section must remain separate and visible');
    assert.ok(subNavIdx > -1, 'Subscriptions section must remain visible');
    assert.ok(settingsNavIdx > -1, 'Settings section must remain visible');
    assert.match(ownerHtml, /<h1[^>]*>Dashboard<\/h1>/);
  });

  it('respects staff dashboard.view permission in navigation', () => {
    const staffWithoutDash = renderToStaticMarkup(
      <GymPortal
        user={makeOwnerUser({
          id: 'staff-1',
          role: 'GYM_STAFF',
          ownedGyms: undefined,
          permissions: ['members.view', 'attendance.view'],
        })}
        pathname="/gym/members"
        onLogout={() => {}}
      />
    );
    assert.equal(
      staffWithoutDash.includes('data-testid="gym-nav-dashboard"'),
      false,
      'Staff without dashboard.view must not see Dashboard nav'
    );

    const staffWithDash = renderToStaticMarkup(
      <GymPortal
        user={makeOwnerUser({
          id: 'staff-2',
          role: 'GYM_STAFF',
          ownedGyms: undefined,
          permissions: ['dashboard.view', 'members.view'],
        })}
        pathname="/gym/dashboard"
        onLogout={() => {}}
      />
    );
    assert.ok(
      staffWithDash.includes('data-testid="gym-nav-dashboard"'),
      'Staff with dashboard.view must see Dashboard nav'
    );
  });

  it('renders all core operational dashboard KPIs, 14-day attendance trends, today check-ins, expiry alerts, and membership status overview', () => {
    const data = makeDashboardData();
    const filters: DashboardFilterState = {
      range: '30d',
      startDate: '2026-11-09',
      endDate: '2026-12-08',
      branchId: 'ALL',
      revenueGranularity: null,
      attendanceGranularity: null,
    };

    assert.equal(data.attendanceAnalytics.dailyTrend14d.length, 14);
    assert.equal(data.attendanceAnalytics.dailyTrend.length, 7);

    const html = renderToStaticMarkup(
      <GymDashboardSection
        data={data}
        filters={filters}
        canRunAutomation={true}
        onFiltersChange={() => {}}
        onRefresh={async () => {}}
        onQuickRenewMember={() => {}}
        onViewMemberDetails={() => {}}
      />
    );

    // Core KPI cards
    assert.ok(html.includes('data-testid="kpi-active-members"'));
    assert.ok(html.includes('of 15 total'));
    assert.ok(html.includes('data-testid="kpi-monthly-revenue"'));
    assert.ok(html.includes('data-testid="kpi-today-attendance"'));
    assert.ok(html.includes('20% rate'));
    assert.ok(html.includes('data-testid="kpi-inactive-members"'));
    assert.ok(html.includes('data-testid="kpi-expiring-7d"'));
    assert.ok(html.includes('data-testid="kpi-outstanding-dues"'));

    // Membership Status Overview
    assert.ok(html.includes('data-testid="dashboard-membership-status-overview"'));
    assert.ok(html.includes('Membership Status Overview'));
    assert.ok(html.includes('data-testid="membership-status-active"'));
    assert.ok(html.includes('data-testid="membership-status-expiring"'));
    assert.ok(html.includes('data-testid="membership-status-expired"'));
    assert.ok(html.includes('data-testid="membership-status-frozen"'));

    // 14-Day Attendance Trends (14 distinct day columns)
    assert.ok(html.includes('data-testid="dashboard-14d-attendance-trends"'));
    assert.ok(html.includes('14-Day Attendance Trends'));
    const trendDayMatches = html.match(/data-testid="attendance-trend-day-/g) ?? [];
    assert.equal(trendDayMatches.length, 14);

    // Today's Check-ins
    assert.ok(html.includes('data-testid="dashboard-today-checkins"'));
    assert.ok(html.includes('Priya Nair'));
    assert.ok(html.includes('07:15 AM'));
    assert.ok(html.includes('Kiosk QR'));

    // Expiry alerts & inactivity & notifications
    assert.ok(html.includes('data-testid="dashboard-expiring-soon-section"'));
    assert.ok(html.includes('Kavya Sharma'));
    assert.ok(html.includes('Record Payment / Renew'));
    assert.ok(html.includes('Dev Patel'));
    assert.ok(html.includes('Neha Verma'));
    assert.ok(html.includes('Membership expiring soon'));

    // Compact empty state when no birthdays today
    assert.ok(html.includes('data-testid="dashboard-birthdays-empty"'));
    assert.ok(html.includes('No active member birthdays today'));
  });

  it('renders Today’s Birthdays in Action Centre with Send Birthday Wish for unsent members and Sent status without repeating sent reminders', () => {
    const filters: DashboardFilterState = {
      range: '30d',
      startDate: '2026-11-09',
      endDate: '2026-12-08',
      branchId: 'ALL',
      revenueGranularity: null,
      attendanceGranularity: null,
    };

    // Case 1: One unsent birthday member + one already-sent birthday member
    const mixedData: GymDashboardData = {
      ...makeDashboardData(),
      todayBirthdays: [
        {
          memberId: 'mem-bday-1',
          memberName: 'Ananya Deshmukh',
          memberCode: 'AF-1050',
          phone: '+91 98450 55443',
          normalizedPhone: '+919845055443',
          dateOfBirth: '1997-12-08',
          membershipStatus: 'ACTIVE',
          membershipStatusLabel: 'Active',
          planName: 'Annual Pro',
          membershipEndDate: '2027-06-01',
          whatsappOptIn: true,
          messagingEligible: true,
          ineligibleReason: null,
          birthdayWishStatus: 'PENDING',
          deliveryStatus: null,
          sentAt: null,
          providerMessageId: null,
          lastError: null,
          birthdayYear: '2026',
        },
        {
          memberId: 'mem-bday-2',
          memberName: 'Siddharth Rao',
          memberCode: 'AF-1051',
          phone: '+91 98450 66554',
          normalizedPhone: '+919845066554',
          dateOfBirth: '1993-12-08',
          membershipStatus: 'ACTIVE',
          membershipStatusLabel: 'Active',
          planName: 'Quarterly Pro',
          membershipEndDate: '2027-02-01',
          whatsappOptIn: true,
          messagingEligible: true,
          ineligibleReason: null,
          birthdayWishStatus: 'SENT',
          deliveryStatus: 'SENT',
          sentAt: '2026-12-08T05:00:00.000Z',
          providerMessageId: 'wamid.sid.2026',
          lastError: null,
          birthdayYear: '2026',
        },
      ],
      birthdayHistory: [
        {
          id: 'wa-hist-1',
          memberId: 'mem-bday-2',
          memberName: 'Siddharth Rao',
          recipientPhone: '+919845066554',
          status: 'SENT',
          providerMessageId: 'wamid.sid.2026',
          scheduledForDateIso: '2026-12-08',
          birthdayYear: '2026',
          errorMessage: null,
          createdAt: '2026-12-08T05:00:00.000Z',
        },
      ],
    };

    const mixedHtml = renderToStaticMarkup(
      <GymDashboardSection
        data={mixedData}
        filters={filters}
        canRunAutomation={true}
        onFiltersChange={() => {}}
        onRefresh={async () => {}}
      />
    );
    assert.ok(mixedHtml.includes('data-testid="dashboard-today-birthdays"'));
    assert.ok(mixedHtml.includes('2 birthdays · 1 sent'));
    assert.ok(mixedHtml.includes('data-testid="today-birthday-item-mem-bday-1"'));
    assert.ok(mixedHtml.includes('Ananya Deshmukh'));
    assert.ok(mixedHtml.includes('+91 98450 55443'));
    assert.ok(mixedHtml.includes('data-testid="send-birthday-wish-mem-bday-1"'));
    assert.equal(
      mixedHtml.includes('data-testid="send-birthday-wish-mem-bday-2"'),
      false,
      'Already-sent birthday member must not show an unsent Send Birthday Wish reminder button'
    );
    assert.ok(mixedHtml.includes('1 Sent'));

    // Case 2: All today's birthday wishes sent -> shows Sent badge and confirmation, zero unsent buttons
    const allSentData: GymDashboardData = {
      ...mixedData,
      todayBirthdays: mixedData.todayBirthdays!.map((b) => ({
        ...b,
        birthdayWishStatus: 'SENT',
        deliveryStatus: 'SENT',
      })),
    };
    const allSentHtml = renderToStaticMarkup(
      <GymDashboardSection
        data={allSentData}
        filters={filters}
        canRunAutomation={true}
        onFiltersChange={() => {}}
        onRefresh={async () => {}}
      />
    );
    assert.ok(allSentHtml.includes('data-testid="dashboard-birthdays-all-sent"'));
    assert.ok(allSentHtml.includes('data-testid="birthday-wish-sent-mem-bday-1"'));
    assert.ok(allSentHtml.includes('data-testid="birthday-wish-sent-mem-bday-2"'));
    assert.equal(allSentHtml.includes('data-testid="send-birthday-wish-'), false);
  });

  it('renders 14D date preset and all six interactive analytics charts when analytics bundle is present', () => {
    const filters: DashboardFilterState = {
      range: '14d',
      startDate: '2026-11-25',
      endDate: '2026-12-08',
      branchId: 'ALL',
      revenueGranularity: null,
      attendanceGranularity: null,
    };

    const withAnalytics: GymDashboardData = {
      ...makeDashboardData(),
      analytics: {
        revenueTrend: {
          granularity: 'daily',
          startDate: '2026-11-25',
          endDate: '2026-12-08',
          points: [
            {
              key: '2026-12-07',
              label: '7 Dec',
              startDate: '2026-12-07',
              endDate: '2026-12-07',
              grossMinor: 400000,
              refundsMinor: 0,
              netMinor: 400000,
              paymentCount: 2,
              refundCount: 0,
            },
            {
              key: '2026-12-08',
              label: '8 Dec',
              startDate: '2026-12-08',
              endDate: '2026-12-08',
              grossMinor: 350000,
              refundsMinor: 50000,
              netMinor: 300000,
              paymentCount: 1,
              refundCount: 1,
            },
          ],
          totalGrossMinor: 750000,
          totalRefundsMinor: 50000,
          totalNetMinor: 700000,
          totalPaymentCount: 3,
          totalRefundCount: 1,
          excludedFailedCount: 0,
          excludedPendingCount: 0,
        },
        attendanceTrend: {
          granularity: 'daily',
          startDate: '2026-11-25',
          endDate: '2026-12-08',
          points: [
            {
              key: '2026-12-07',
              label: '7 Dec',
              startDate: '2026-12-07',
              endDate: '2026-12-07',
              checkIns: 11,
              uniqueMembers: 11,
            },
            {
              key: '2026-12-08',
              label: '8 Dec',
              startDate: '2026-12-08',
              endDate: '2026-12-08',
              checkIns: 14,
              uniqueMembers: 14,
            },
          ],
          totalCheckIns: 25,
          uniqueMembers: 18,
          averagePerBucket: 12.5,
          peakBucketLabel: '8 Dec',
          peakBucketCount: 14,
        },
        membershipGrowth: {
          granularity: 'daily',
          startDate: '2026-11-25',
          endDate: '2026-12-08',
          points: [
            {
              key: '2026-12-07',
              label: '7 Dec',
              startDate: '2026-12-07',
              endDate: '2026-12-07',
              newRegistrations: 2,
              expiredMemberships: 0,
              netChange: 2,
            },
            {
              key: '2026-12-08',
              label: '8 Dec',
              startDate: '2026-12-08',
              endDate: '2026-12-08',
              newRegistrations: 3,
              expiredMemberships: 1,
              netChange: 2,
            },
          ],
          totalNewRegistrations: 5,
          totalExpiredMemberships: 1,
          netGrowth: 4,
        },
        membershipDistribution: {
          totalMembers: 22,
          segments: [
            { category: 'ACTIVE', label: 'Active', count: 16, sharePercent: 72.7 },
            { category: 'EXPIRING_SOON', label: 'Expiring Soon', count: 3, sharePercent: 13.6 },
            { category: 'EXPIRED', label: 'Expired', count: 2, sharePercent: 9.1 },
            { category: 'FROZEN', label: 'Frozen', count: 1, sharePercent: 4.5 },
          ],
          detailedSegments: [
            { category: 'ACTIVE', label: 'Active', count: 14, sharePercent: 63.6 },
            { category: 'TRIAL', label: 'Trial', count: 2, sharePercent: 9.1 },
            { category: 'EXPIRING_SOON', label: 'Expiring Soon', count: 3, sharePercent: 13.6 },
            { category: 'EXPIRED', label: 'Expired', count: 1, sharePercent: 4.5 },
            { category: 'SUSPENDED', label: 'Suspended', count: 1, sharePercent: 4.5 },
            { category: 'FROZEN', label: 'Frozen', count: 1, sharePercent: 4.5 },
          ],
        },
        paymentOverview: {
          startDate: '2026-11-25',
          endDate: '2026-12-08',
          totalInvoices: 10,
          totalBilledMinor: 1000000,
          totalCollectedMinor: 750000,
          totalOutstandingMinor: 250000,
          collectionRatePercent: 75,
          failedPaymentCount: 0,
          pendingPaymentCount: 0,
          buckets: [
            { category: 'PAID', label: 'Paid', count: 6, totalBilledMinor: 600000, collectedMinor: 600000, outstandingMinor: 0 },
            { category: 'PARTIAL', label: 'Partial', count: 2, totalBilledMinor: 300000, collectedMinor: 150000, outstandingMinor: 150000 },
            { category: 'PENDING', label: 'Pending', count: 1, totalBilledMinor: 50000, collectedMinor: 0, outstandingMinor: 50000 },
            { category: 'OVERDUE', label: 'Overdue', count: 1, totalBilledMinor: 50000, collectedMinor: 0, outstandingMinor: 50000 },
          ],
        },
        attendancePerformance: {
          startDate: '2026-11-25',
          endDate: '2026-12-08',
          dayCount: 14,
          totalCheckIns: 64,
          averageDailyCheckIns: 4.6,
          peakDays: ['Monday', 'Wednesday'],
          peakDayCount: 14,
          activeEngagedMembers: 15,
          inactiveMembersCount: 5,
          neverAttendedCount: 1,
          totalActivePool: 20,
          dayOfWeek: [
            { dayIndex: 0, label: 'Mon', fullLabel: 'Monday', checkIns: 14, uniqueMembers: 12, averagePerOccurrence: 7 },
            { dayIndex: 1, label: 'Tue', fullLabel: 'Tuesday', checkIns: 9, uniqueMembers: 8, averagePerOccurrence: 4.5 },
            { dayIndex: 2, label: 'Wed', fullLabel: 'Wednesday', checkIns: 14, uniqueMembers: 11, averagePerOccurrence: 7 },
            { dayIndex: 3, label: 'Thu', fullLabel: 'Thursday', checkIns: 8, uniqueMembers: 7, averagePerOccurrence: 4 },
            { dayIndex: 4, label: 'Fri', fullLabel: 'Friday', checkIns: 10, uniqueMembers: 9, averagePerOccurrence: 5 },
            { dayIndex: 5, label: 'Sat', fullLabel: 'Saturday', checkIns: 6, uniqueMembers: 6, averagePerOccurrence: 3 },
            { dayIndex: 6, label: 'Sun', fullLabel: 'Sunday', checkIns: 3, uniqueMembers: 3, averagePerOccurrence: 1.5 },
          ],
        },
      },
    };

    const html = renderToStaticMarkup(
      <GymDashboardSection
        data={withAnalytics}
        filters={filters}
        canRunAutomation={true}
        onFiltersChange={() => {}}
        onRefresh={async () => {}}
      />
    );

    assert.ok(html.includes('data-testid="dashboard-range-14d"'));
    assert.ok(html.includes('data-testid="dashboard-14d-attendance-trends"'));
    assert.ok(html.includes('data-testid="dashboard-analytics-charts-grid"'));
    assert.ok(html.includes('data-testid="chart-revenue-trend"'));
    assert.ok(html.includes('data-testid="chart-membership-growth"'));
    assert.ok(html.includes('data-testid="chart-membership-distribution"'));
    assert.ok(html.includes('data-testid="distribution-segment-trial"'));
    assert.ok(html.includes('data-testid="distribution-segment-suspended"'));
    assert.ok(html.includes('data-testid="chart-payment-overview"'));
    assert.ok(html.includes('data-testid="chart-attendance-performance"'));
    assert.ok(html.includes('data-testid="chart-attendance-analytics"'));
    assert.ok(html.includes('Monday, Wednesday'));
  });
});


