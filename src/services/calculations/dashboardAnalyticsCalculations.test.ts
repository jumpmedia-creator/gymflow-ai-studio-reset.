import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  GymAttendanceRecord,
  GymMemberRecord,
  InvoiceRecord,
  MembershipRecord,
  PaymentRecord,
} from '../../types/saas';
import {
  buildAttendancePerformance,
  buildAttendanceTrendSeries,
  buildMembershipDistribution,
  buildMembershipGrowthSeries,
  buildPaymentOverview,
  buildRevenueTrendSeries,
  resolveDashboardDateRange,
} from './dashboardAnalyticsCalculations.ts';

const TODAY = '2026-12-04';

function makePayment(overrides: Partial<PaymentRecord>): PaymentRecord {
  return {
    id: overrides.id ?? 'pay-1',
    idempotencyKey: overrides.idempotencyKey ?? `key-${overrides.id ?? 'pay-1'}`,
    receiptNumber: overrides.receiptNumber ?? 'RCP-1',
    gymId: overrides.gymId ?? 'gym-1',
    memberId: overrides.memberId ?? 'mem-1',
    membershipId: overrides.membershipId ?? 'ms-1',
    invoiceId: overrides.invoiceId ?? 'inv-1',
    saleCategory: overrides.saleCategory ?? 'NEW_MEMBERSHIP',
    amountMinor: overrides.amountMinor ?? 300000,
    refundAmountMinor: overrides.refundAmountMinor ?? 0,
    currency: overrides.currency ?? 'INR',
    paymentMethod: overrides.paymentMethod ?? 'UPI',
    transactionReference: overrides.transactionReference ?? 'TXN-1',
    status: overrides.status ?? 'SUCCESS',
    paymentDate: overrides.paymentDate ?? TODAY,
    createdAt: overrides.createdAt ?? '2026-12-04T09:00:00.000Z',
    createdBy: overrides.createdBy ?? 'usr-1',
    refundHistory: overrides.refundHistory ?? [],
  };
}

function makeAttendance(
  overrides: Partial<GymAttendanceRecord>
): GymAttendanceRecord {
  return {
    id: overrides.id ?? 'att-1',
    gymId: overrides.gymId ?? 'gym-1',
    memberId: overrides.memberId ?? 'mem-1',
    memberName: overrides.memberName ?? 'Member One',
    memberCode: overrides.memberCode ?? 'GYM-001',
    membershipId: overrides.membershipId ?? 'ms-1',
    checkInDate: overrides.checkInDate ?? TODAY,
    checkInTime: overrides.checkInTime ?? '7:30 AM',
    checkInHour: overrides.checkInHour ?? 7,
    checkOutTime: null,
    method: overrides.method ?? 'QR_KIOSK',
    kioskId: overrides.kioskId ?? 'kiosk-1',
    status: overrides.status ?? 'SUCCESS',
    note: overrides.note ?? '',
    createdAt: overrides.createdAt ?? '2026-12-04T02:00:00.000Z',
    timestampMs: overrides.timestampMs ?? Date.UTC(2026, 11, 4, 2, 0, 0),
  };
}

function makeMember(overrides: Partial<GymMemberRecord>): GymMemberRecord {
  return {
    id: overrides.id ?? 'mem-1',
    memberCode: overrides.memberCode ?? 'GYM-001',
    gymId: overrides.gymId ?? 'gym-1',
    userId: null,
    name: overrides.name ?? 'Member One',
    phone: overrides.phone ?? '+919876543210',
    email: overrides.email ?? 'm1@example.com',
    avatarUrl: '',
    gender: 'Male',
    dateOfBirth: '1994-05-10',
    emergencyContact: '',
    dateOfJoining: overrides.dateOfJoining ?? '2026-11-20',
    accountStatus: overrides.accountStatus ?? 'ACTIVE',
    currentMembershipId: overrides.currentMembershipId ?? 'ms-1',
    notes: '',
  };
}

function makeMembership(
  overrides: Partial<MembershipRecord>
): MembershipRecord {
  return {
    id: overrides.id ?? 'ms-1',
    gymId: overrides.gymId ?? 'gym-1',
    memberId: overrides.memberId ?? 'mem-1',
    planId: overrides.planId ?? 'plan-1',
    planName: overrides.planName ?? 'Monthly Pro',
    startDate: overrides.startDate ?? '2026-11-01',
    originalEndDate: overrides.originalEndDate ?? '2026-12-30',
    endDate: overrides.endDate ?? '2026-12-30',
    activationDate: overrides.activationDate ?? '2026-11-01',
    createdDate: overrides.createdDate ?? '2026-11-01',
    renewalOfMembershipId: null,
    cancelledAt: overrides.cancelledAt ?? null,
    suspended: overrides.suspended ?? false,
    isTrial: overrides.isTrial,
    trialDays: overrides.trialDays,
    freezes: overrides.freezes ?? [],
    statusEvents: [],
  };
}

function makeInvoice(overrides: Partial<InvoiceRecord>): InvoiceRecord {
  const totalMinor = overrides.totalMinor ?? 300000;
  const amountPaidMinor = overrides.amountPaidMinor ?? totalMinor;
  const balanceDueMinor =
    overrides.balanceDueMinor ?? Math.max(0, totalMinor - amountPaidMinor);
  return {
    id: overrides.id ?? 'inv-1',
    invoiceNumber: overrides.invoiceNumber ?? 'INV-001',
    gymId: overrides.gymId ?? 'gym-1',
    memberId: overrides.memberId ?? 'mem-1',
    membershipId: overrides.membershipId ?? 'ms-1',
    saleCategory: overrides.saleCategory ?? 'NEW_MEMBERSHIP',
    invoiceDate: overrides.invoiceDate ?? TODAY,
    dueDate: overrides.dueDate ?? TODAY,
    items: [],
    subtotalMinor: totalMinor,
    discountType: 'NONE',
    discountValue: 0,
    discountMinor: 0,
    discountReason: '',
    taxRatePercent: 0,
    taxMinor: 0,
    totalMinor,
    amountPaidMinor,
    balanceDueMinor,
    status: overrides.status ?? (balanceDueMinor === 0 ? 'PAID' : 'UNPAID'),
    voided: overrides.voided ?? false,
  };
}

test('resolveDashboardDateRange handles all presets and rejects invalid custom dates', () => {
  const r7 = resolveDashboardDateRange({ preset: '7d', todayIso: TODAY });
  assert.equal(r7.ok, true);
  if (r7.ok) {
    assert.equal(r7.range.startDate, '2026-11-28');
    assert.equal(r7.range.endDate, TODAY);
    assert.equal(r7.range.dayCount, 7);
    assert.equal(r7.range.defaultGranularity, 'daily');
  }

  const r30 = resolveDashboardDateRange({ preset: '30d', todayIso: TODAY });
  assert.equal(r30.ok, true);
  if (r30.ok) {
    assert.equal(r30.range.dayCount, 30);
    assert.equal(r30.range.defaultGranularity, 'daily');
  }

  const r3m = resolveDashboardDateRange({ preset: '3m', todayIso: TODAY });
  assert.equal(r3m.ok, true);
  if (r3m.ok) {
    assert.equal(r3m.range.startDate, '2026-09-05');
    assert.equal(r3m.range.defaultGranularity, 'weekly');
  }

  const r6m = resolveDashboardDateRange({ preset: '6m', todayIso: TODAY });
  assert.equal(r6m.ok, true);
  if (r6m.ok) {
    assert.equal(r6m.range.defaultGranularity, 'monthly');
  }

  const r12m = resolveDashboardDateRange({ preset: '12m', todayIso: TODAY });
  assert.equal(r12m.ok, true);
  if (r12m.ok) {
    assert.equal(r12m.range.startDate, '2025-12-05');
    assert.equal(r12m.range.defaultGranularity, 'monthly');
  }

  const invalidOrder = resolveDashboardDateRange({
    preset: 'custom',
    startDate: '2026-12-10',
    endDate: '2026-12-01',
    todayIso: TODAY,
  });
  assert.equal(invalidOrder.ok, false);

  const validCustom = resolveDashboardDateRange({
    preset: 'custom',
    startDate: '2026-11-01',
    endDate: '2026-12-04',
    todayIso: TODAY,
  });
  assert.equal(validCustom.ok, true);
  if (validCustom.ok) {
    assert.equal(validCustom.range.dayCount, 34);
    assert.equal(validCustom.range.defaultGranularity, 'daily');
  }
});

test('buildRevenueTrendSeries deduplicates payments, excludes failed/pending, separates refunds, and computes net accurately', () => {
  const payments: PaymentRecord[] = [
    makePayment({
      id: 'p-1',
      idempotencyKey: 'idem-1',
      amountMinor: 500000,
      status: 'SUCCESS',
      paymentDate: '2026-12-01',
    }),
    // Duplicate idempotencyKey must be ignored
    makePayment({
      id: 'p-1-dup',
      idempotencyKey: 'idem-1',
      amountMinor: 500000,
      status: 'SUCCESS',
      paymentDate: '2026-12-01',
    }),
    // Failed & Pending must be excluded
    makePayment({
      id: 'p-fail',
      amountMinor: 200000,
      status: 'FAILED',
      paymentDate: '2026-12-02',
    }),
    makePayment({
      id: 'p-pend',
      amountMinor: 150000,
      status: 'PENDING',
      paymentDate: '2026-12-02',
    }),
    // Partially refunded: ₹4,000 paid on Dec 2, ₹1,000 refunded on Dec 3
    makePayment({
      id: 'p-partial-ref',
      amountMinor: 400000,
      refundAmountMinor: 100000,
      status: 'PARTIALLY_REFUNDED',
      paymentDate: '2026-12-02',
      refundHistory: [
        {
          id: 'ref-1',
          amountMinor: 100000,
          reason: 'Plan downgrade',
          refundDate: '2026-12-03',
          processedBy: 'owner',
        },
      ],
    }),
    // Fully refunded: ₹2,500 paid on Dec 3, ₹2,500 refunded on Dec 4 -> net 0 across period
    makePayment({
      id: 'p-full-ref',
      amountMinor: 250000,
      refundAmountMinor: 250000,
      status: 'REFUNDED',
      paymentDate: '2026-12-03',
      refundHistory: [
        {
          id: 'ref-2',
          amountMinor: 250000,
          reason: 'Duplicate charge reversed',
          refundDate: '2026-12-04',
          processedBy: 'owner',
        },
      ],
    }),
  ];

  const daily = buildRevenueTrendSeries({
    payments,
    startDate: '2026-12-01',
    endDate: '2026-12-04',
    granularity: 'daily',
  });

  assert.equal(daily.points.length, 4);
  assert.equal(daily.totalGrossMinor, 1150000); // 500k + 400k + 250k
  assert.equal(daily.totalRefundsMinor, 350000); // 100k + 250k
  assert.equal(daily.totalNetMinor, 800000); // 500k + 300k + 0
  assert.equal(daily.totalPaymentCount, 3);
  assert.equal(daily.totalRefundCount, 2);
  assert.equal(daily.excludedFailedCount, 1);
  assert.equal(daily.excludedPendingCount, 1);

  const dec1 = daily.points.find((p) => p.key === '2026-12-01')!;
  assert.equal(dec1.grossMinor, 500000);
  assert.equal(dec1.netMinor, 500000);

  const dec3 = daily.points.find((p) => p.key === '2026-12-03')!;
  assert.equal(dec3.grossMinor, 250000);
  assert.equal(dec3.refundsMinor, 100000);
  assert.equal(dec3.netMinor, 150000);

  const dec4 = daily.points.find((p) => p.key === '2026-12-04')!;
  assert.equal(dec4.grossMinor, 0);
  assert.equal(dec4.refundsMinor, 250000);
  assert.equal(dec4.netMinor, -250000);
});

test('buildAttendanceTrendSeries deduplicates same-member same-day visits and supports weekly/monthly aggregation', () => {
  const records: GymAttendanceRecord[] = [
    makeAttendance({ id: 'a1', memberId: 'm1', checkInDate: '2026-11-30' }),
    // Same member same day duplicate scan must not double count
    makeAttendance({ id: 'a2', memberId: 'm1', checkInDate: '2026-11-30' }),
    makeAttendance({ id: 'a3', memberId: 'm2', checkInDate: '2026-11-30' }),
    makeAttendance({ id: 'a4', memberId: 'm1', checkInDate: '2026-12-01' }),
    // Invalid non-SUCCESS record ignored
    makeAttendance({
      id: 'a5',
      memberId: 'm3',
      checkInDate: '2026-12-01',
      status: 'FAILED' as unknown as 'SUCCESS',
    }),
  ];

  const daily = buildAttendanceTrendSeries({
    records,
    startDate: '2026-11-30',
    endDate: '2026-12-02',
    granularity: 'daily',
  });
  assert.equal(daily.totalCheckIns, 3);
  assert.equal(daily.uniqueMembers, 2);
  assert.equal(daily.points[0].checkIns, 2);
  assert.equal(daily.points[1].checkIns, 1);
  assert.equal(daily.points[2].checkIns, 0);

  const monthly = buildAttendanceTrendSeries({
    records,
    startDate: '2026-11-01',
    endDate: '2026-12-04',
    granularity: 'monthly',
  });
  assert.equal(monthly.points.length, 2);
  assert.equal(monthly.points[0].checkIns, 2);
  assert.equal(monthly.points[1].checkIns, 1);
});

test('buildMembershipGrowthSeries tracks new registrations vs already-expired memberships cleanly', () => {
  const members: GymMemberRecord[] = [
    makeMember({ id: 'm1', dateOfJoining: '2026-11-10' }),
    makeMember({ id: 'm2', dateOfJoining: '2026-12-01' }),
    makeMember({ id: 'm3', dateOfJoining: '2026-12-02' }),
  ];
  const memberships: MembershipRecord[] = [
    // Expired in Nov
    makeMembership({ id: 'ms1', memberId: 'm1', endDate: '2026-11-25' }),
    // Expired Dec 2 (< TODAY)
    makeMembership({ id: 'ms2', memberId: 'm2', endDate: '2026-12-02' }),
    // Ends TODAY (not yet expired)
    makeMembership({ id: 'ms3', memberId: 'm3', endDate: TODAY }),
  ];

  const growth = buildMembershipGrowthSeries({
    members,
    memberships,
    startDate: '2026-11-01',
    endDate: '2026-12-04',
    todayIso: TODAY,
    granularity: 'monthly',
  });

  assert.equal(growth.points.length, 2);
  assert.equal(growth.totalNewRegistrations, 3);
  assert.equal(growth.totalExpiredMemberships, 2);
  assert.equal(growth.netGrowth, 1);
  assert.equal(growth.points[0].newRegistrations, 1);
  assert.equal(growth.points[0].expiredMemberships, 1);
  assert.equal(growth.points[1].newRegistrations, 2);
  assert.equal(growth.points[1].expiredMemberships, 1);
});

test('buildMembershipDistribution classifies every non-archived member into exactly one category', () => {
  const members: GymMemberRecord[] = [
    makeMember({ id: 'm-active' }),
    makeMember({ id: 'm-expiring' }),
    makeMember({ id: 'm-expired-grace' }),
    makeMember({ id: 'm-auto-frozen' }),
    makeMember({ id: 'm-manual-freeze' }),
    makeMember({ id: 'm-archived', accountStatus: 'ARCHIVED' }),
  ];

  const map = new Map<string, MembershipRecord>([
    ['m-active', makeMembership({ id: 'ms-a', memberId: 'm-active', endDate: '2026-12-30' })],
    ['m-expiring', makeMembership({ id: 'ms-e', memberId: 'm-expiring', endDate: '2026-12-08' })],
    ['m-expired-grace', makeMembership({ id: 'ms-g', memberId: 'm-expired-grace', endDate: '2026-12-02' })],
    ['m-auto-frozen', makeMembership({ id: 'ms-af', memberId: 'm-auto-frozen', endDate: '2026-11-20' })],
    [
      'm-manual-freeze',
      makeMembership({
        id: 'ms-f',
        memberId: 'm-manual-freeze',
        endDate: '2027-01-15',
        freezes: [
          {
            id: 'fr-1',
            freezeStartDate: '2026-12-01',
            freezeEndDate: '2026-12-10',
            freezeDays: 10,
            reason: 'Travel',
            approvedBy: 'owner',
            status: 'ACTIVE',
            createdAt: '2026-12-01T00:00:00Z',
          },
        ],
      }),
    ],
  ]);

  const dist = buildMembershipDistribution({
    members,
    getCurrentMembership: (id) => map.get(id) ?? null,
    todayIso: TODAY,
  });

  assert.equal(dist.totalMembers, 5);
  const byCat = Object.fromEntries(dist.segments.map((s) => [s.category, s.count]));
  assert.equal(byCat.ACTIVE, 1);
  assert.equal(byCat.EXPIRING_SOON, 1);
  assert.equal(byCat.EXPIRED, 2); // expired grace + auto-frozen expired
  assert.equal(byCat.FROZEN, 1); // manual freeze
  assert.equal(
    dist.segments.reduce((sum, s) => sum + s.count, 0),
    dist.totalMembers
  );
});

test('buildPaymentOverview reconciles Paid, Partial, Pending, Overdue and separates collected vs outstanding', () => {
  const invoices: InvoiceRecord[] = [
    makeInvoice({
      id: 'inv-paid',
      totalMinor: 500000,
      amountPaidMinor: 500000,
      balanceDueMinor: 0,
      invoiceDate: '2026-12-01',
      dueDate: '2026-12-05',
      status: 'PAID',
    }),
    makeInvoice({
      id: 'inv-partial',
      totalMinor: 400000,
      amountPaidMinor: 150000,
      balanceDueMinor: 250000,
      invoiceDate: '2026-12-02',
      dueDate: '2026-12-10',
      status: 'PARTIALLY_PAID',
    }),
    makeInvoice({
      id: 'inv-pending',
      totalMinor: 300000,
      amountPaidMinor: 0,
      balanceDueMinor: 300000,
      invoiceDate: '2026-12-03',
      dueDate: '2026-12-15',
      status: 'UNPAID',
    }),
    makeInvoice({
      id: 'inv-overdue',
      totalMinor: 200000,
      amountPaidMinor: 0,
      balanceDueMinor: 200000,
      invoiceDate: '2026-11-20',
      dueDate: '2026-11-28',
      status: 'OVERDUE',
    }),
    // Void invoice must be ignored
    makeInvoice({
      id: 'inv-void',
      totalMinor: 999900,
      amountPaidMinor: 0,
      balanceDueMinor: 999900,
      invoiceDate: '2026-12-01',
      dueDate: '2026-12-01',
      status: 'VOID',
      voided: true,
    }),
  ];

  const overview = buildPaymentOverview({
    invoices,
    payments: [
      makePayment({ id: 'pf1', status: 'FAILED', paymentDate: '2026-12-02' }),
      makePayment({ id: 'pp1', status: 'PENDING', paymentDate: '2026-12-03' }),
    ],
    startDate: '2026-11-15',
    endDate: TODAY,
    todayIso: TODAY,
  });

  assert.equal(overview.totalInvoices, 4);
  assert.equal(overview.totalBilledMinor, 1400000);
  assert.equal(overview.totalCollectedMinor, 650000); // 500k + 150k
  assert.equal(overview.totalOutstandingMinor, 750000); // 250k + 300k + 200k
  assert.equal(
    overview.totalCollectedMinor + overview.totalOutstandingMinor,
    overview.totalBilledMinor
  );
  assert.equal(overview.failedPaymentCount, 1);
  assert.equal(overview.pendingPaymentCount, 1);

  const byCat = Object.fromEntries(overview.buckets.map((b) => [b.category, b]));
  assert.equal(byCat.PAID.count, 1);
  assert.equal(byCat.PARTIAL.count, 1);
  assert.equal(byCat.PENDING.count, 1);
  assert.equal(byCat.OVERDUE.count, 1);
});

test('empty dataset returns zero-valued series cleanly without NaN or errors', () => {
  const rev = buildRevenueTrendSeries({
    payments: [],
    startDate: '2026-12-01',
    endDate: '2026-12-04',
    granularity: 'daily',
  });
  assert.equal(rev.totalNetMinor, 0);
  assert.equal(rev.points.length, 4);

  const att = buildAttendanceTrendSeries({
    records: [],
    startDate: '2026-12-01',
    endDate: '2026-12-04',
    granularity: 'daily',
  });
  assert.equal(att.totalCheckIns, 0);
  assert.equal(att.averagePerBucket, 0);
  assert.equal(att.peakBucketLabel, null);

  const dist = buildMembershipDistribution({
    members: [],
    getCurrentMembership: () => null,
    todayIso: TODAY,
  });
  assert.equal(dist.totalMembers, 0);
  assert.equal(dist.segments.every((s) => s.sharePercent === 0), true);

  const pay = buildPaymentOverview({
    invoices: [],
    payments: [],
    startDate: '2026-12-01',
    endDate: '2026-12-04',
    todayIso: TODAY,
  });
  assert.equal(pay.totalInvoices, 0);
  assert.equal(pay.collectionRatePercent, 0);
});

test('resolveDashboardDateRange supports 14d preset accurately', () => {
  const r14 = resolveDashboardDateRange({ preset: '14d', todayIso: TODAY });
  assert.equal(r14.ok, true);
  if (r14.ok) {
    assert.equal(r14.range.preset, '14d');
    assert.equal(r14.range.dayCount, 14);
    assert.equal(r14.range.startDate, '2026-11-21');
    assert.equal(r14.range.endDate, TODAY);
    assert.equal(r14.range.defaultGranularity, 'daily');
  }
});

test('buildMembershipDistribution exposes detailedSegments with Trial and Suspended while preserving legacy segments', () => {
  const members: GymMemberRecord[] = [
    makeMember({ id: 'm-active' }),
    makeMember({ id: 'm-trial' }),
    makeMember({ id: 'm-expiring' }),
    makeMember({ id: 'm-expired' }),
    makeMember({ id: 'm-suspended' }),
    makeMember({ id: 'm-frozen' }),
  ];

  const map = new Map<string, MembershipRecord>([
    ['m-active', makeMembership({ id: 'ms-a', memberId: 'm-active', endDate: '2026-12-30' })],
    [
      'm-trial',
      makeMembership({
        id: 'ms-t',
        memberId: 'm-trial',
        endDate: '2026-12-11',
        isTrial: true,
        trialDays: 7,
      }),
    ],
    ['m-expiring', makeMembership({ id: 'ms-e', memberId: 'm-expiring', endDate: '2026-12-08' })],
    ['m-expired', makeMembership({ id: 'ms-x', memberId: 'm-expired', endDate: '2026-11-20' })],
    [
      'm-suspended',
      makeMembership({
        id: 'ms-s',
        memberId: 'm-suspended',
        endDate: '2026-12-30',
        suspended: true,
      }),
    ],
    [
      'm-frozen',
      makeMembership({
        id: 'ms-f',
        memberId: 'm-frozen',
        endDate: '2027-01-10',
        freezes: [
          {
            id: 'fr-2',
            freezeStartDate: '2026-12-01',
            freezeEndDate: '2026-12-10',
            freezeDays: 10,
            reason: 'Medical',
            approvedBy: 'owner',
            status: 'ACTIVE',
            createdAt: '2026-12-01T00:00:00Z',
          },
        ],
      }),
    ],
  ]);

  const dist = buildMembershipDistribution({
    members,
    getCurrentMembership: (id) => map.get(id) ?? null,
    todayIso: TODAY,
  });

  assert.equal(dist.totalMembers, 6);
  // Legacy 4-bucket contract preserved
  assert.deepEqual(
    dist.segments.map((s) => s.category),
    ['ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'FROZEN']
  );
  assert.equal(
    dist.segments.reduce((s, x) => s + x.count, 0),
    6
  );

  // Detailed 6-bucket distribution separates TRIAL and SUSPENDED cleanly
  assert.ok(dist.detailedSegments);
  const byDetailed = Object.fromEntries(
    dist.detailedSegments!.map((s) => [s.category, s.count])
  );
  assert.equal(byDetailed.ACTIVE, 1);
  assert.equal(byDetailed.TRIAL, 1);
  assert.equal(byDetailed.EXPIRING_SOON, 1);
  assert.equal(byDetailed.EXPIRED, 1);
  assert.equal(byDetailed.SUSPENDED, 1);
  assert.equal(byDetailed.FROZEN, 1);
  assert.equal(
    dist.detailedSegments!.reduce((s, x) => s + x.count, 0),
    6
  );
});

test('buildAttendancePerformance computes weekday distribution, peak days, averages, and active vs inactive breakdown', () => {
  // 2026-12-04 is a Friday
  const members: GymMemberRecord[] = [
    makeMember({ id: 'm1' }),
    makeMember({ id: 'm2' }),
    makeMember({ id: 'm3' }),
    makeMember({ id: 'm4' }),
  ];
  const map = new Map<string, MembershipRecord>([
    ['m1', makeMembership({ id: 'ms1', memberId: 'm1', endDate: '2026-12-30' })],
    ['m2', makeMembership({ id: 'ms2', memberId: 'm2', endDate: '2026-12-30' })],
    ['m3', makeMembership({ id: 'ms3', memberId: 'm3', endDate: '2026-12-30' })],
    // m4 expired -> excluded from active-vs-inactive cohort
    ['m4', makeMembership({ id: 'ms4', memberId: 'm4', endDate: '2026-11-01' })],
  ]);

  const records: GymAttendanceRecord[] = [
    // Friday 2026-12-04: 2 unique check-ins (m1 + m2)
    makeAttendance({ id: 'a1', memberId: 'm1', checkInDate: '2026-12-04' }),
    makeAttendance({ id: 'a1-dup', memberId: 'm1', checkInDate: '2026-12-04' }),
    makeAttendance({ id: 'a2', memberId: 'm2', checkInDate: '2026-12-04' }),
    // Wednesday 2026-12-02: 1 check-in (m1)
    makeAttendance({ id: 'a3', memberId: 'm1', checkInDate: '2026-12-02' }),
    // Old check-in > 7 days ago for m3 (makes m3 inactive 7d+)
    makeAttendance({ id: 'a4', memberId: 'm3', checkInDate: '2026-11-15' }),
  ];

  const perf = buildAttendancePerformance({
    records,
    members,
    getCurrentMembership: (id) => map.get(id) ?? null,
    startDate: '2026-11-28',
    endDate: TODAY,
    todayIso: TODAY,
  });

  assert.equal(perf.dayOfWeek.length, 7);
  assert.equal(perf.totalCheckIns, 3);
  assert.equal(perf.peakDayCount, 2);
  assert.deepEqual(perf.peakDays, ['Friday']);
  assert.equal(perf.activeEngagedMembers, 2); // m1, m2
  assert.equal(perf.inactiveMembersCount, 1); // m3
  assert.equal(perf.neverAttendedCount, 0);
  assert.equal(perf.totalActivePool, 3);
});

