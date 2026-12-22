import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addCalendarDays,
  addCalendarMonths,
  addCalendarYears,
  diffCalendarDays,
  inclusiveCalendarDays,
} from './dateCalculations';
import {
  calculateDaysRemaining,
  calculateMembershipEndDate,
  calculateRenewalDates,
  calculateUnfreezeAdjustment,
  classifyMembershipExpirations,
  getEffectiveMembershipStatus,
  validateAndCalculateFreeze,
} from './membershipCalculations';
import {
  calculateDiscountMinor,
  calculateInvoiceFinancials,
  determineInvoiceStatus,
  formatCurrencyMinor,
  getNetPaymentContributionMinor,
  validatePaymentAllocation,
} from './paymentCalculations';
import {
  calculateGrowthRatePercent,
  calculateGymRevenueMetrics,
  calculatePlatformSaasMetrics,
  calculatePlatformSaasRevenueForPeriod,
  formatSaasPaymentStatusLabel,
  normalizeToMrrMinor,
} from './revenueCalculations';
import {
  calculateGymAttendanceAnalytics,
  classifyMemberInactivity,
} from './attendanceCalculations';
import { calculateRetentionAndChurnMetrics } from './retentionCalculations';
import type {
  GymAttendanceRecord,
  GymMemberRecord,
  GymRecord,
  InvoiceRecord,
  MembershipPlan,
  MembershipRecord,
  PaymentRecord,
  SaasInvoiceRecord,
  SaasPaymentRecord,
  SaasSubscription,
} from '../../types/saas';

const samplePlan: MembershipPlan = {
  id: 'plan-1',
  gymId: 'gym-1',
  name: 'Annual Pro',
  description: 'Full access',
  durationType: 'YEARLY',
  durationValue: 1,
  priceMinor: 2_400_000,
  discountAllowed: true,
  maxDiscountPercent: 20,
  taxable: true,
  freezeAllowed: true,
  freezeLimitCount: 2,
  maxFreezeDays: 30,
  features: ['Full access'],
  status: 'ACTIVE',
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
};

function makeMembership(overrides: Partial<MembershipRecord> = {}): MembershipRecord {
  return {
    id: 'ms-1',
    gymId: 'gym-1',
    memberId: 'mem-1',
    planId: 'plan-1',
    planName: 'Annual Pro',
    startDate: '2026-01-01',
    originalEndDate: '2026-12-31',
    endDate: '2026-12-31',
    activationDate: '2026-01-01',
    createdDate: '2026-01-01',
    renewalOfMembershipId: null,
    cancelledAt: null,
    suspended: false,
    freezes: [],
    statusEvents: [],
    ...overrides,
  };
}

describe('Date & Membership Calculation Engine', () => {
  it('handles calendar month-end and leap-year transitions accurately', () => {
    // Non-leap year: Jan 29 -> Feb 28
    assert.equal(addCalendarMonths('2025-01-29', 1), '2025-02-28');
    // Leap year: Jan 29 -> Feb 29
    assert.equal(addCalendarMonths('2024-01-29', 1), '2024-02-29');
    // Jan 31 + 1 month in non-leap year -> Feb 28
    assert.equal(addCalendarMonths('2026-01-31', 1), '2026-02-28');
    // Leap year Feb 29 + 1 year -> Feb 28
    assert.equal(addCalendarYears('2024-02-29', 1), '2025-02-28');
    // Calendar differences
    assert.equal(diffCalendarDays('2026-03-01', '2026-03-11'), 10);
    assert.equal(inclusiveCalendarDays('2026-03-01', '2026-03-10'), 10);
  });

  it('computes all plan duration types correctly', () => {
    assert.equal(calculateMembershipEndDate('2026-01-15', 'MONTHLY', 1), '2026-02-15');
    assert.equal(calculateMembershipEndDate('2026-01-15', 'QUARTERLY', 1), '2026-04-15');
    assert.equal(calculateMembershipEndDate('2026-01-15', 'HALF_YEARLY', 1), '2026-07-15');
    assert.equal(calculateMembershipEndDate('2024-02-29', 'YEARLY', 1), '2025-02-28');
    assert.equal(calculateMembershipEndDate('2026-05-01', 'CUSTOM_DAYS', 10), '2026-05-10');
    assert.equal(calculateMembershipEndDate('2026-05-01', 'TRIAL', 7), '2026-05-07');
  });

  it('derives effective membership status dynamically (PENDING, ACTIVE, FROZEN, EXPIRED, CANCELLED)', () => {
    const futureMs = makeMembership({ startDate: '2026-06-01', endDate: '2026-07-01' });
    assert.equal(getEffectiveMembershipStatus(futureMs, '2026-05-20'), 'PENDING');
    assert.equal(getEffectiveMembershipStatus(futureMs, '2026-06-15'), 'ACTIVE');
    assert.equal(getEffectiveMembershipStatus(futureMs, '2026-07-02'), 'EXPIRED');
    assert.equal(calculateDaysRemaining(futureMs, '2026-07-02'), 0);

    const cancelledMs = makeMembership({ cancelledAt: '2026-03-01' });
    assert.equal(getEffectiveMembershipStatus(cancelledMs, '2026-02-15'), 'CANCELLED');
    assert.equal(calculateDaysRemaining(cancelledMs, '2026-02-15'), 0);

    const frozenMs = makeMembership({
      freezes: [
        {
          id: 'frz-1',
          freezeStartDate: '2026-04-01',
          freezeEndDate: '2026-04-10',
          freezeDays: 10,
          reason: 'Travel',
          status: 'ACTIVE',
          approvedBy: 'Owner',
          createdAt: '2026-03-30',
        },
      ],
    });
    assert.equal(getEffectiveMembershipStatus(frozenMs, '2026-04-05'), 'FROZEN');
    assert.equal(getEffectiveMembershipStatus(frozenMs, '2026-04-11'), 'ACTIVE');
  });

  it('enforces renewal rules for Active, Expired, and Frozen memberships', () => {
    const monthlyPlan: MembershipPlan = { ...samplePlan, durationType: 'MONTHLY', durationValue: 1 };
    const activeMs = makeMembership({ startDate: '2026-05-01', endDate: '2026-05-31' });

    // Active default: starts previous endDate + 1 day
    const rActive = calculateRenewalDates({
      previousMembership: activeMs,
      plan: monthlyPlan,
      gymLocalTodayIso: '2026-05-20',
    });
    assert.equal(rActive.startDate, '2026-06-01');
    assert.equal(rActive.endDate, '2026-07-01');
    assert.equal(rActive.policyApplied, 'AFTER_CURRENT_END');

    // Active immediate override
    const rImmediate = calculateRenewalDates({
      previousMembership: activeMs,
      plan: monthlyPlan,
      gymLocalTodayIso: '2026-05-20',
      immediateRenewal: true,
    });
    assert.equal(rImmediate.startDate, '2026-05-20');
    assert.equal(rImmediate.policyApplied, 'IMMEDIATE');

    // Expired: starts today
    const expiredMs = makeMembership({ startDate: '2026-01-01', endDate: '2026-02-01' });
    const rExpired = calculateRenewalDates({
      previousMembership: expiredMs,
      plan: monthlyPlan,
      gymLocalTodayIso: '2026-05-20',
    });
    assert.equal(rExpired.startDate, '2026-05-20');
    assert.equal(rExpired.policyApplied, 'EXPIRED_TODAY');

    // Frozen: throws without explicit frozenPolicy
    const frozenMs = makeMembership({
      startDate: '2026-04-01',
      endDate: '2026-06-10',
      freezes: [
        {
          id: 'f1',
          freezeStartDate: '2026-05-15',
          freezeEndDate: '2026-05-25',
          freezeDays: 11,
          reason: 'Injury',
          status: 'ACTIVE',
          approvedBy: 'Owner',
          createdAt: '2026-05-15',
        },
      ],
    });
    assert.throws(() =>
      calculateRenewalDates({
        previousMembership: frozenMs,
        plan: monthlyPlan,
        gymLocalTodayIso: '2026-05-20',
      })
    );
    const rFrozen = calculateRenewalDates({
      previousMembership: frozenMs,
      plan: monthlyPlan,
      gymLocalTodayIso: '2026-05-20',
      frozenPolicy: 'EXTEND_AFTER_END',
    });
    assert.equal(rFrozen.startDate, '2026-06-11');
    assert.equal(rFrozen.policyApplied, 'FROZEN_AFTER_END');
  });

  it('validates freezes (overlap, limits, inclusive day extension) and early unfreeze adjustment', () => {
    const ms = makeMembership({ startDate: '2026-01-01', endDate: '2026-06-30' });
    const okFreeze = validateAndCalculateFreeze({
      membership: ms,
      plan: samplePlan,
      freezeStartDate: '2026-03-01',
      freezeEndDate: '2026-03-10',
      gymLocalTodayIso: '2026-03-01',
    });
    assert.equal(okFreeze.valid, true);
    assert.equal(okFreeze.freezeDays, 10);
    assert.equal(okFreeze.adjustedEndDate, '2026-07-10');

    // Overlap rejection
    const msWithFreeze = makeMembership({
      startDate: '2026-01-01',
      endDate: '2026-07-10',
      freezes: [
        {
          id: 'f1',
          freezeStartDate: '2026-03-01',
          freezeEndDate: '2026-03-10',
          freezeDays: 10,
          reason: 'Travel',
          status: 'ACTIVE',
          approvedBy: 'Owner',
          createdAt: '2026-03-01',
        },
      ],
    });
    const overlap = validateAndCalculateFreeze({
      membership: msWithFreeze,
      plan: samplePlan,
      freezeStartDate: '2026-03-08',
      freezeEndDate: '2026-03-15',
      gymLocalTodayIso: '2026-03-05',
    });
    assert.equal(overlap.valid, false);
    assert.match(overlap.error ?? '', /overlap/i);

    // Exceeds maxFreezeDays (30)
    const tooLong = validateAndCalculateFreeze({
      membership: msWithFreeze,
      plan: samplePlan,
      freezeStartDate: '2026-04-01',
      freezeEndDate: '2026-04-25',
      gymLocalTodayIso: '2026-03-20',
    });
    assert.equal(tooLong.valid, false);

    // Early unfreeze on day 4 of 10 -> 6 unused days refunded from endDate
    const unfreezeAdj = calculateUnfreezeAdjustment(
      msWithFreeze,
      msWithFreeze.freezes[0],
      '2026-03-04'
    );
    assert.equal(unfreezeAdj.usedDays, 4);
    assert.equal(unfreezeAdj.adjustedEndDate, addCalendarDays('2026-07-10', -6));
  });

  it('classifies expiration buckets and excludes already-renewed memberships', () => {
    const today = '2026-06-01';
    const msExp5 = makeMembership({ id: 'm-5', endDate: '2026-06-06' });
    const msExp5Renewed = makeMembership({ id: 'm-5-r', endDate: '2026-06-06' });
    const msRenewalChild = makeMembership({
      id: 'm-child',
      startDate: '2026-06-07',
      endDate: '2026-07-07',
      renewalOfMembershipId: 'm-5-r',
    });
    const msExp12 = makeMembership({ id: 'm-12', endDate: '2026-06-13' });
    const msExp25 = makeMembership({ id: 'm-25', endDate: '2026-06-26' });
    const msExpired = makeMembership({ id: 'm-exp', endDate: '2026-05-20' });

    const buckets = classifyMembershipExpirations(
      [msExp5, msExp5Renewed, msRenewalChild, msExp12, msExp25, msExpired],
      today,
      true
    );
    assert.deepEqual(buckets.expiringIn7Days.map((m) => m.id), ['m-5']);
    assert.deepEqual(buckets.expiringIn15Days.map((m) => m.id), ['m-5', 'm-12']);
    assert.deepEqual(buckets.expiringIn30Days.map((m) => m.id), ['m-5', 'm-12', 'm-25']);
    assert.deepEqual(buckets.expired.map((m) => m.id), ['m-exp']);
  });
});

describe('Payments, Discounts & Invoice Calculation Engine', () => {
  it('validates fixed & percentage discounts with staff/plan cap enforcement', () => {
    const pct = calculateDiscountMinor({
      subtotalMinor: 1_000_000,
      discountType: 'PERCENTAGE',
      discountValue: 15,
      maxAllowedPercent: 20,
      staffMaxDiscountPercent: 15,
    });
    assert.equal(pct.valid, true);
    assert.equal(pct.discountMinor, 150_000);
    assert.equal(pct.finalMinor, 850_000);

    const pctOverStaffCap = calculateDiscountMinor({
      subtotalMinor: 1_000_000,
      discountType: 'PERCENTAGE',
      discountValue: 18,
      maxAllowedPercent: 20,
      staffMaxDiscountPercent: 15,
    });
    assert.equal(pctOverStaffCap.valid, false);

    const fixedOverSub = calculateDiscountMinor({
      subtotalMinor: 200_000,
      discountType: 'FIXED',
      discountValue: 250_000,
    });
    assert.equal(fixedOverSub.valid, false);
  });

  it('computes invoice totals, GST tax, balance clamping, and status priority', () => {
    const fin = calculateInvoiceFinancials({
      items: [{ description: 'Quarterly Plan', quantity: 1, unitPriceMinor: 720_000, amountMinor: 720_000 }],
      discountMinor: 50_000,
      taxRatePercent: 18,
      amountPaidMinor: 300_000,
      voided: false,
      dueDateIso: '2026-06-15',
      gymLocalTodayIso: '2026-06-10',
    });
    assert.equal(fin.subtotalMinor, 720_000);
    assert.equal(fin.taxableMinor, 670_000);
    assert.equal(fin.taxMinor, 120_600);
    assert.equal(fin.totalMinor, 790_600);
    assert.equal(fin.balanceDueMinor, 490_600);
    assert.equal(fin.status, 'PARTIALLY_PAID');

    // Overdue priority over PARTIALLY_PAID
    assert.equal(
      determineInvoiceStatus({
        voided: false,
        totalMinor: 790_600,
        amountPaidMinor: 300_000,
        dueDateIso: '2026-06-05',
        gymLocalTodayIso: '2026-06-10',
      }),
      'OVERDUE'
    );
    // Void priority over everything
    assert.equal(
      determineInvoiceStatus({
        voided: true,
        totalMinor: 790_600,
        amountPaidMinor: 790_600,
        dueDateIso: '2026-06-05',
        gymLocalTodayIso: '2026-06-10',
      }),
      'VOID'
    );
    // Currency formatting (INR)
    assert.match(formatCurrencyMinor(500_000, 'INR'), /5,000/);
  });

  it('validates payment allocations, idempotency, and excludes failed/pending from revenue', () => {
    const invoice: InvoiceRecord = {
      id: 'inv-1',
      invoiceNumber: 'INV-1',
      gymId: 'gym-1',
      memberId: 'mem-1',
      membershipId: 'ms-1',
      saleCategory: 'NEW_MEMBERSHIP',
      invoiceDate: '2026-06-01',
      dueDate: '2026-06-08',
      items: [],
      subtotalMinor: 500_000,
      discountType: 'NONE',
      discountValue: 0,
      discountMinor: 0,
      discountReason: '',
      taxRatePercent: 0,
      taxMinor: 0,
      totalMinor: 500_000,
      amountPaidMinor: 200_000,
      balanceDueMinor: 300_000,
      status: 'PARTIALLY_PAID',
      voided: false,
    };

    const existing: PaymentRecord[] = [
      {
        id: 'p1',
        idempotencyKey: 'idem-1',
        receiptNumber: 'RCP-1',
        gymId: 'gym-1',
        memberId: 'mem-1',
        membershipId: 'ms-1',
        invoiceId: 'inv-1',
        saleCategory: 'NEW_MEMBERSHIP',
        amountMinor: 200_000,
        refundAmountMinor: 0,
        currency: 'INR',
        paymentMethod: 'UPI',
        transactionReference: 'REF1',
        status: 'SUCCESS',
        paymentDate: '2026-06-01',
        createdAt: '2026-06-01',
        createdBy: 'Owner',
        refundHistory: [],
      },
    ];

    // Duplicate idempotency rejected
    assert.equal(
      validatePaymentAllocation({
        invoice,
        amountMinor: 100_000,
        gymId: 'gym-1',
        memberId: 'mem-1',
        idempotencyKey: 'idem-1',
        existingPayments: existing,
      }).valid,
      false
    );
    // Overpayment rejected
    assert.equal(
      validatePaymentAllocation({
        invoice,
        amountMinor: 400_000,
        gymId: 'gym-1',
        memberId: 'mem-1',
        idempotencyKey: 'idem-2',
        existingPayments: existing,
      }).valid,
      false
    );

    // Failed/Pending payments contribute 0
    const failedContrib = getNetPaymentContributionMinor({
      ...existing[0],
      status: 'FAILED',
    });
    assert.equal(failedContrib.netMinor, 0);
    assert.equal(failedContrib.grossMinor, 0);
  });
});

describe('Revenue, Platform SaaS MRR/ARR, Attendance & Retention Analytics', () => {
  it('computes gym revenue accurately with refunds and excludes failed payments', () => {
    const payments: PaymentRecord[] = [
      {
        id: 'p1',
        idempotencyKey: 'k1',
        receiptNumber: 'R1',
        gymId: 'g1',
        memberId: 'm1',
        membershipId: 'ms1',
        invoiceId: 'i1',
        saleCategory: 'NEW_MEMBERSHIP',
        amountMinor: 500_000,
        refundAmountMinor: 100_000,
        currency: 'INR',
        paymentMethod: 'UPI',
        transactionReference: '',
        status: 'PARTIALLY_REFUNDED',
        paymentDate: '2026-06-02',
        createdAt: '2026-06-02',
        createdBy: 'Owner',
        refundHistory: [
          { id: 'r1', amountMinor: 100_000, reason: 'Partial', refundDate: '2026-06-05', processedBy: 'Owner' },
        ],
      },
      {
        id: 'p2',
        idempotencyKey: 'k2',
        receiptNumber: 'R2',
        gymId: 'g1',
        memberId: 'm2',
        membershipId: 'ms2',
        invoiceId: 'i2',
        saleCategory: 'RENEWAL',
        amountMinor: 300_000,
        refundAmountMinor: 0,
        currency: 'INR',
        paymentMethod: 'CARD',
        transactionReference: '',
        status: 'SUCCESS',
        paymentDate: '2026-06-06',
        createdAt: '2026-06-06',
        createdBy: 'Owner',
        refundHistory: [],
      },
      {
        id: 'p3',
        idempotencyKey: 'k3',
        receiptNumber: 'R3',
        gymId: 'g1',
        memberId: 'm3',
        membershipId: 'ms3',
        invoiceId: 'i3',
        saleCategory: 'NEW_MEMBERSHIP',
        amountMinor: 999_000,
        refundAmountMinor: 0,
        currency: 'INR',
        paymentMethod: 'CARD',
        transactionReference: '',
        status: 'FAILED',
        paymentDate: '2026-06-06',
        createdAt: '2026-06-06',
        createdBy: 'Owner',
        refundHistory: [],
      },
    ];
    const invoices: InvoiceRecord[] = [
      {
        id: 'i1',
        invoiceNumber: 'INV-1',
        gymId: 'g1',
        memberId: 'm1',
        membershipId: 'ms1',
        saleCategory: 'NEW_MEMBERSHIP',
        invoiceDate: '2026-06-02',
        dueDate: '2026-06-10',
        items: [],
        subtotalMinor: 500_000,
        discountType: 'NONE',
        discountValue: 0,
        discountMinor: 0,
        discountReason: '',
        taxRatePercent: 0,
        taxMinor: 0,
        totalMinor: 500_000,
        amountPaidMinor: 350_000,
        balanceDueMinor: 150_000,
        status: 'PARTIALLY_PAID',
        voided: false,
      },
    ];

    const rev = calculateGymRevenueMetrics({
      payments,
      invoices,
      periodStartIso: '2026-06-01',
      periodEndIso: '2026-06-30',
    });
    assert.equal(rev.grossCashCollectedMinor, 800_000);
    assert.equal(rev.refundsMinor, 100_000);
    assert.equal(rev.netCashCollectedMinor, 700_000);
    assert.equal(rev.newMembershipSalesMinor, 500_000);
    assert.equal(rev.renewalRevenueMinor, 300_000);
    assert.equal(rev.outstandingBalanceMinor, 150_000);
  });

  it('normalizes MRR/ARR across billing intervals and calculates platform SaaS KPIs safely', () => {
    assert.equal(normalizeToMrrMinor(600_000, 'MONTHLY'), 600_000);
    assert.equal(normalizeToMrrMinor(1_800_000, 'QUARTERLY'), 600_000);
    assert.equal(normalizeToMrrMinor(3_600_000, 'HALF_YEARLY'), 600_000);
    assert.equal(normalizeToMrrMinor(12_000_000, 'YEARLY'), 1_000_000);
    assert.equal(calculateGrowthRatePercent(10, 0), 100);
    assert.equal(calculateGrowthRatePercent(0, 0), 0);

    const gyms: GymRecord[] = [
      { id: 'g1', name: 'G1', slug: 'g1', ownerUserId: 'u1', status: 'ACTIVE', createdAtIso: '2026-01-10', cancelledAtIso: null, settings: {} as GymRecord['settings'] },
      { id: 'g2', name: 'G2', slug: 'g2', ownerUserId: 'u2', status: 'CANCELLED', createdAtIso: '2026-02-10', cancelledAtIso: '2026-06-05', settings: {} as GymRecord['settings'] },
      { id: 'g3', name: 'G3', slug: 'g3', ownerUserId: 'u3', status: 'ACTIVE', createdAtIso: '2026-06-02', cancelledAtIso: null, settings: {} as GymRecord['settings'] },
    ];
    const subs: SaasSubscription[] = [
      { id: 's1', gymId: 'g1', planName: 'Annual', billingInterval: 'YEARLY', priceMinor: 12_000_000, status: 'ACTIVE', startDateIso: '2026-01-10', endDateIso: '2027-01-10' },
      { id: 's2', gymId: 'g2', planName: 'Monthly', billingInterval: 'MONTHLY', priceMinor: 500_000, status: 'CANCELLED', startDateIso: '2026-02-10', endDateIso: '2026-06-05' },
      { id: 's3', gymId: 'g3', planName: 'Quarterly', billingInterval: 'QUARTERLY', priceMinor: 1_500_000, status: 'ACTIVE', startDateIso: '2026-06-02', endDateIso: '2026-09-02' },
    ];
    const saasPayments: SaasPaymentRecord[] = [
      { id: 'sp1', gymId: 'g1', subscriptionId: 's1', category: 'RECURRING', amountMinor: 12_000_000, refundAmountMinor: 0, status: 'SUCCESS', paymentDateIso: '2026-01-10' },
      { id: 'sp2', gymId: 'g3', subscriptionId: 's3', category: 'ONE_TIME', amountMinor: 200_000, refundAmountMinor: 50_000, status: 'PARTIALLY_REFUNDED', paymentDateIso: '2026-06-02' },
    ];
    const saasInvoices: SaasInvoiceRecord[] = [
      // Open partially-paid invoice on an active gym -> ₹4,000 outstanding
      { id: 'si1', gymId: 'g3', totalMinor: 500_000, amountPaidMinor: 100_000, status: 'OVERDUE', dueDateIso: '2026-05-01' },
      // Cancelled tenant invoice -> MUST be excluded from Outstanding Invoices
      { id: 'si2-cancelled', gymId: 'g2', totalMinor: 500_000, amountPaidMinor: 0, status: 'OVERDUE', dueDateIso: '2026-05-01' },
    ];

    const platform = calculatePlatformSaasMetrics({
      gyms,
      members: [],
      memberships: [],
      subscriptions: subs,
      saasPayments,
      saasInvoices,
      platformTodayIso: '2026-06-15',
    });
    assert.equal(platform.mrrMinor, 1_500_000); // 1,000,000 + 500,000 (cancelled excluded)
    assert.equal(platform.arrMinor, 18_000_000);
    assert.equal(platform.gymChurnRatePercent, 50); // 1 cancelled / 2 active at start
    assert.equal(platform.outstandingInvoicesMinor, 400_000);
    assert.equal(platform.cashCollectedMinor, 12_200_000);
    assert.equal(platform.recurringGrossCollectedMinor, 12_000_000);
    assert.equal(platform.oneTimeRevenueMinor, 200_000);
    assert.equal(
      platform.cashCollectedMinor,
      platform.recurringGrossCollectedMinor + platform.oneTimeRevenueMinor
    );
    assert.equal(platform.refundsMinor, 50_000);
    assert.equal(platform.netRevenueMinor, 12_150_000);
    assert.equal(
      platform.netRevenueMinor,
      platform.cashCollectedMinor - platform.refundsMinor
    );

    // Zero active gyms -> MRR & ARR must be 0 even if a non-active gym has a stale ACTIVE subscription
    const zeroActiveMetrics = calculatePlatformSaasMetrics({
      gyms: [{ ...gyms[1], status: 'SUSPENDED' }],
      members: [],
      memberships: [],
      subscriptions: [{ ...subs[1], status: 'ACTIVE' }],
      saasPayments: [],
      saasInvoices: [],
      platformTodayIso: '2026-06-15',
    });
    assert.equal(zeroActiveMetrics.mrrMinor, 0);
    assert.equal(zeroActiveMetrics.arrMinor, 0);
  });

  it('enforces SaaS period accounting rules: deduplication, failed/pending/unpaid exclusion, refunds, MRR isolation, and human status labels', () => {
    const gyms: GymRecord[] = [
      { id: 'g1', name: 'Active Yearly', slug: 'g1', ownerUserId: 'u1', status: 'ACTIVE', createdAtIso: '2026-01-10', cancelledAtIso: null, settings: {} as GymRecord['settings'] },
      { id: 'g2', name: 'Suspended Gym', slug: 'g2', ownerUserId: 'u2', status: 'SUSPENDED', createdAtIso: '2026-02-10', cancelledAtIso: null, settings: {} as GymRecord['settings'] },
      { id: 'g3', name: 'Active Monthly', slug: 'g3', ownerUserId: 'u3', status: 'ACTIVE', createdAtIso: '2026-05-01', cancelledAtIso: null, settings: {} as GymRecord['settings'] },
    ];
    const subs: SaasSubscription[] = [
      { id: 's1', gymId: 'g1', planName: 'Scale Yearly', billingInterval: 'YEARLY', priceMinor: 9_600_000, status: 'ACTIVE', startDateIso: '2026-01-10', endDateIso: '2027-01-10' },
      // Duplicate subscription ID must not double-count MRR
      { id: 's1', gymId: 'g1', planName: 'Scale Yearly', billingInterval: 'YEARLY', priceMinor: 9_600_000, status: 'ACTIVE', startDateIso: '2026-01-10', endDateIso: '2027-01-10' },
      // Suspended gym subscription must not contribute to MRR even if marked ACTIVE
      { id: 's2', gymId: 'g2', planName: 'Starter Monthly', billingInterval: 'MONTHLY', priceMinor: 350_000, status: 'ACTIVE', startDateIso: '2026-02-10', endDateIso: '2026-06-10' },
      { id: 's3', gymId: 'g3', planName: 'Starter Monthly', billingInterval: 'MONTHLY', priceMinor: 400_000, status: 'ACTIVE', startDateIso: '2026-05-01', endDateIso: '2026-06-01' },
    ];
    const saasPayments: SaasPaymentRecord[] = [
      { id: 'p1', gymId: 'g1', subscriptionId: 's1', category: 'RECURRING', amountMinor: 9_600_000, refundAmountMinor: 0, status: 'SUCCESS', paymentDateIso: '2026-01-10' },
      // Duplicate payment ID must not be counted twice
      { id: 'p1', gymId: 'g1', subscriptionId: 's1', category: 'RECURRING', amountMinor: 9_600_000, refundAmountMinor: 0, status: 'SUCCESS', paymentDateIso: '2026-01-10' },
      { id: 'p2', gymId: 'g1', subscriptionId: null, category: 'ONE_TIME', amountMinor: 1_200_000, refundAmountMinor: 0, status: 'SUCCESS', paymentDateIso: '2026-05-12' },
      { id: 'p3', gymId: 'g3', subscriptionId: 's3', category: 'RECURRING', amountMinor: 400_000, refundAmountMinor: 100_000, status: 'PARTIALLY_REFUNDED', paymentDateIso: '2026-05-15' },
      // FAILED and PENDING must never count toward collected revenue
      { id: 'p4', gymId: 'g2', subscriptionId: 's2', category: 'RECURRING', amountMinor: 350_000, refundAmountMinor: 0, status: 'FAILED', paymentDateIso: '2026-05-18' },
      { id: 'p5', gymId: 'g2', subscriptionId: 's2', category: 'RECURRING', amountMinor: 350_000, refundAmountMinor: 0, status: 'PENDING', paymentDateIso: '2026-05-19' },
    ];
    const saasInvoices: SaasInvoiceRecord[] = [
      { id: 'i1', gymId: 'g2', totalMinor: 350_000, amountPaidMinor: 0, status: 'OVERDUE', dueDateIso: '2026-05-10' },
      // Duplicate invoice ID must not double-count outstanding
      { id: 'i1', gymId: 'g2', totalMinor: 350_000, amountPaidMinor: 0, status: 'OVERDUE', dueDateIso: '2026-05-10' },
    ];

    // All-time check
    const allTime = calculatePlatformSaasRevenueForPeriod({
      saasPayments,
      saasInvoices,
      subscriptions: subs,
      gyms,
    });
    assert.equal(allTime.totalCollectedMinor, 11_200_000); // 9.6M + 1.2M + 0.4M
    assert.equal(allTime.recurringCollectedMinor, 10_000_000); // 9.6M + 0.4M
    assert.equal(allTime.oneTimeCollectedMinor, 1_200_000);
    assert.equal(allTime.refundsMinor, 100_000);
    assert.equal(allTime.netCollectedMinor, 11_100_000);
    assert.equal(allTime.outstandingPaymentsMinor, 350_000); // Unpaid invoice never counted in Total Collected
    assert.equal(allTime.mrrMinor, 1_200_000); // 800k (yearly/12) + 400k (monthly); one-time & suspended excluded
    assert.equal(allTime.arrMinor, 14_400_000); // MRR * 12

    // Date-range check (May 2026 only): excludes Jan payment from cash, keeps current MRR/ARR intact
    const mayOnly = calculatePlatformSaasRevenueForPeriod({
      saasPayments,
      saasInvoices,
      subscriptions: subs,
      gyms,
      periodStartIso: '2026-05-01',
      periodEndIso: '2026-05-31',
    });
    assert.equal(mayOnly.totalCollectedMinor, 1_600_000); // 1.2M + 0.4M
    assert.equal(mayOnly.recurringCollectedMinor, 400_000);
    assert.equal(mayOnly.oneTimeCollectedMinor, 1_200_000);
    assert.equal(mayOnly.recurringSharePercent, 25);
    assert.equal(mayOnly.oneTimeSharePercent, 75);
    assert.equal(mayOnly.refundsMinor, 100_000);
    assert.equal(mayOnly.netCollectedMinor, 1_500_000);
    assert.equal(mayOnly.mrrMinor, 1_200_000);

    // Human-friendly payment statuses
    assert.equal(formatSaasPaymentStatusLabel('SUCCESS'), 'Paid');
    assert.equal(formatSaasPaymentStatusLabel('PENDING'), 'Pending');
    assert.equal(formatSaasPaymentStatusLabel('FAILED'), 'Failed');
    assert.equal(formatSaasPaymentStatusLabel('PARTIALLY_REFUNDED'), 'Partially Refunded');
    assert.equal(formatSaasPaymentStatusLabel('REFUNDED'), 'Refunded');
  });

  it('handles attendance peak-hour ties, inactivity classifications, and zero-denominator retention/churn', () => {
    const records: GymAttendanceRecord[] = [
      { id: 'a1', gymId: 'g1', memberId: 'm1', memberName: 'A', memberCode: 'G-1', kioskId: 'k1', membershipId: 'ms1', checkInDate: '2026-06-15', checkInTime: '07:10 AM', checkInHour: 7, checkOutTime: null, timestampMs: 1, method: 'QR_KIOSK', status: 'SUCCESS', note: '', createdAt: '2026-06-15' },
      { id: 'a2', gymId: 'g1', memberId: 'm2', memberName: 'B', memberCode: 'G-2', kioskId: 'k1', membershipId: 'ms2', checkInDate: '2026-06-15', checkInTime: '07:45 AM', checkInHour: 7, checkOutTime: null, timestampMs: 2, method: 'QR_KIOSK', status: 'SUCCESS', note: '', createdAt: '2026-06-15' },
      { id: 'a3', gymId: 'g1', memberId: 'm1', memberName: 'A', memberCode: 'G-1', kioskId: 'k1', membershipId: 'ms1', checkInDate: '2026-06-15', checkInTime: '06:15 PM', checkInHour: 18, checkOutTime: null, timestampMs: 3, method: 'QR_KIOSK', status: 'SUCCESS', note: '', createdAt: '2026-06-15' },
      { id: 'a4', gymId: 'g1', memberId: 'm2', memberName: 'B', memberCode: 'G-2', kioskId: 'k1', membershipId: 'ms2', checkInDate: '2026-06-15', checkInTime: '06:30 PM', checkInHour: 18, checkOutTime: null, timestampMs: 4, method: 'QR_KIOSK', status: 'SUCCESS', note: '', createdAt: '2026-06-15' },
    ];
    const att = calculateGymAttendanceAnalytics({
      records,
      eligibleMemberCount: 4,
      gymLocalTodayIso: '2026-06-15',
    });
    assert.equal(att.todayVisits, 4);
    assert.equal(att.uniqueVisitorsToday, 2);
    assert.deepEqual(att.peakHours.map((p) => p.hour), [7, 18]); // tie preserved

    const members: GymMemberRecord[] = [
      { id: 'm1', userId: null, gymId: 'g1', memberCode: 'G-1', name: 'Active', phone: '', email: '', avatarUrl: '', gender: 'Prefer not to say', dateOfBirth: '', emergencyContact: '', notes: '', dateOfJoining: '2026-01-01', accountStatus: 'ACTIVE', currentMembershipId: null },
      { id: 'm3', userId: null, gymId: 'g1', memberCode: 'G-3', name: 'Never', phone: '', email: '', avatarUrl: '', gender: 'Prefer not to say', dateOfBirth: '', emergencyContact: '', notes: '', dateOfJoining: '2026-06-01', accountStatus: 'ACTIVE', currentMembershipId: null },
    ];
    const inact = classifyMemberInactivity({
      members,
      records,
      gymLocalTodayIso: '2026-06-15',
      inactivityThresholdDays: 7,
    });
    assert.equal(inact.find((i) => i.memberId === 'm1')?.classification, 'ACTIVE');
    assert.equal(inact.find((i) => i.memberId === 'm3')?.classification, 'NEVER_ATTENDED');

    // Empty dataset -> zero-denominator safe
    const emptyRet = calculateRetentionAndChurnMetrics({
      memberships: [],
      periodStartIso: '2026-05-01',
      periodEndIso: '2026-06-01',
    });
    assert.equal(emptyRet.cohortRetentionRatePercent, 0);
    assert.equal(emptyRet.renewalRatePercent, 0);
    assert.equal(emptyRet.memberChurnRatePercent, 0);
  });
});
