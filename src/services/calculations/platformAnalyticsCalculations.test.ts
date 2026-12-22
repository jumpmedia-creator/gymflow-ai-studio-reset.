import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  GymRecord,
  SaaSPlanDefinition,
  SaasInvoiceRecord,
  SaasPaymentRecord,
  SaasSubscription,
} from '../../types/saas.ts';
import { createDefaultSaasPlans } from '../entitlements/entitlementService.ts';
import { buildPlatformAnalytics } from './platformAnalyticsCalculations.ts';

function makeGym(
  id: string,
  name: string,
  status: GymRecord['status'],
  createdAtIso: string
): GymRecord {
  return {
    id,
    name,
    slug: id,
    ownerUserId: `owner-${id}`,
    status,
    createdAtIso,
    cancelledAtIso: status === 'CANCELLED' ? createdAtIso.slice(0, 10) : null,
    settings: {
      gymName: name,
      logoText: name.slice(0, 2).toUpperCase(),
      phone: '+91 98000 00000',
      email: `${id}@example.com`,
      address: 'MG Road',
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
      memberIdPrefix: 'GF',
      paymentMethods: ['UPI', 'CASH', 'CARD'],
      notificationsEnabled: true,
    },
    branches: [],
  };
}

const PLANS: SaaSPlanDefinition[] = createDefaultSaasPlans();

describe('platformAnalyticsCalculations', () => {
  it('computes tenant growth, subscription distribution, verified revenue excluding pending/failed, refunds, and overdue vs not-yet-due outstanding balances in Asia/Kolkata timezone', () => {
    // 2026-11-30T20:00:00Z is 2026-12-01 01:30 IST
    const gyms: GymRecord[] = [
      makeGym('g1', 'Iron Core', 'ACTIVE', '2026-10-10T09:00:00+05:30'),
      makeGym('g2', 'Pulse Studio', 'TRIAL', '2026-11-12T10:00:00+05:30'),
      makeGym('g3', 'Peak Lab', 'SUSPENDED', '2026-11-30T20:00:00Z'), // 2026-12-01 IST
      makeGym('g4', 'Apex Gym', 'CANCELLED', '2026-12-02T11:00:00+05:30'),
      makeGym('g5', 'Titan Club', 'ACTIVE', '2026-12-03T11:00:00+05:30'),
    ];

    const subscriptions: SaasSubscription[] = [
      {
        id: 'sub-1',
        gymId: 'g1',
        planId: 'plan-pro',
        planName: 'Pro (Annual)',
        billingInterval: 'YEARLY',
        priceMinor: 6_999_000,
        status: 'ACTIVE',
        startDateIso: '2026-10-10',
        endDateIso: '2027-10-10',
      },
      {
        id: 'sub-2',
        gymId: 'g2',
        planId: 'plan-starter',
        planName: 'Starter (Monthly)',
        billingInterval: 'MONTHLY',
        priceMinor: 199_900,
        status: 'TRIAL',
        startDateIso: '2026-11-12',
        endDateIso: '2026-12-12',
      },
      {
        id: 'sub-3',
        gymId: 'g3',
        planId: 'plan-growth',
        planName: 'Growth (Monthly)',
        billingInterval: 'MONTHLY',
        priceMinor: 399_900,
        status: 'PAST_DUE',
        startDateIso: '2026-11-01',
        endDateIso: '2026-11-25',
      },
      {
        id: 'sub-4',
        gymId: 'g4',
        planId: 'plan-starter',
        planName: 'Starter (Monthly)',
        billingInterval: 'MONTHLY',
        priceMinor: 199_900,
        status: 'CANCELLED',
        startDateIso: '2026-11-01',
        endDateIso: '2026-12-01',
      },
      {
        id: 'sub-5',
        gymId: 'g5',
        planId: 'plan-enterprise',
        planName: 'Enterprise (Annual)',
        billingInterval: 'YEARLY',
        priceMinor: 12_000_000,
        status: 'ACTIVE',
        startDateIso: '2026-12-03',
        endDateIso: '2027-12-03',
      },
    ];

    const invoices: SaasInvoiceRecord[] = [
      {
        id: 'inv-1',
        invoiceNumber: 'SAAS-2026-001',
        gymId: 'g1',
        totalMinor: 6_999_000,
        amountPaidMinor: 6_999_000,
        status: 'PAID',
        dueDateIso: '2026-10-15',
        paidDateIso: '2026-10-10',
        billingInterval: 'YEARLY',
      },
      {
        id: 'inv-2',
        invoiceNumber: 'SAAS-2026-002',
        gymId: 'g3',
        totalMinor: 399_900,
        amountPaidMinor: 0,
        status: 'OVERDUE',
        dueDateIso: '2026-11-25',
        paidDateIso: null,
        billingInterval: 'MONTHLY',
      },
      {
        id: 'inv-3',
        invoiceNumber: 'SAAS-2026-003',
        gymId: 'g5',
        totalMinor: 500_000,
        amountPaidMinor: 0,
        status: 'UNPAID',
        dueDateIso: '2026-12-20',
        paidDateIso: null,
        billingInterval: 'MONTHLY',
      },
    ];

    const payments: SaasPaymentRecord[] = [
      // Verified Annual payment
      {
        id: 'pay-1',
        gymId: 'g1',
        subscriptionId: 'sub-1',
        invoiceId: 'inv-1',
        category: 'RECURRING',
        amountMinor: 6_999_000,
        refundAmountMinor: 0,
        paymentDateIso: '2026-10-10',
        paymentMethod: 'BANK_TRANSFER',
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
      },
      // Verified Monthly payment with partial refund
      {
        id: 'pay-2',
        gymId: 'g5',
        subscriptionId: 'sub-5',
        category: 'RECURRING',
        amountMinor: 400_000,
        refundAmountMinor: 100_000,
        refundDateIso: '2026-12-04',
        paymentDateIso: '2026-12-03',
        paymentMethod: 'UPI',
        status: 'PARTIALLY_REFUNDED',
        verificationStatus: 'VERIFIED',
        requestedBillingInterval: 'MONTHLY',
      },
      // Pending verification — MUST be excluded from verified revenue
      {
        id: 'pay-pending',
        gymId: 'g2',
        subscriptionId: 'sub-2',
        category: 'RECURRING',
        amountMinor: 199_900,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-04',
        paymentMethod: 'UPI',
        status: 'PENDING',
        verificationStatus: 'PENDING_VERIFICATION',
      },
      // Failed — MUST be excluded from verified revenue
      {
        id: 'pay-failed',
        gymId: 'g3',
        subscriptionId: 'sub-3',
        category: 'RECURRING',
        amountMinor: 399_900,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-04',
        paymentMethod: 'CARD',
        status: 'FAILED',
      },
    ];

    const result = buildPlatformAnalytics({
      gyms,
      subscriptions,
      plans: PLANS,
      invoices,
      payments,
      todayIso: '2026-12-05',
      range: 'custom',
      customStartDate: '2026-10-01',
      customEndDate: '2026-12-05',
      tenantGranularity: 'monthly',
      revenueGranularity: 'monthly',
    });

    // 1. Tenant growth with IST boundary verification (g3 2026-11-30T20:00:00Z -> Dec 2026 IST)
    assert.equal(result.tenantGrowth.totalRegisteredGyms, 5);
    assert.equal(result.tenantGrowth.newGymsInRange, 5);
    const decPoint = result.tenantGrowth.points.find((p) => p.startDate === '2026-12-01');
    assert.ok(decPoint, 'Expected Dec 2026 bucket');
    assert.equal(decPoint!.newGyms, 3); // g3 (IST Dec 1), g4, g5
    assert.equal(decPoint!.cumulativeGyms, 5);

    // 2. Subscription distribution by Plan & Status
    assert.equal(result.subscriptionDistribution.totalGyms, 5);
    const planMap = Object.fromEntries(
      result.subscriptionDistribution.byPlan.map((s) => [s.key, s.count])
    );
    assert.equal(planMap.STARTER, 2);
    assert.equal(planMap.GROWTH, 1);
    assert.equal(planMap.PRO, 1);
    assert.equal(planMap.ENTERPRISE, 1);

    const statusMap = Object.fromEntries(
      result.subscriptionDistribution.byStatus.map((s) => [s.key, s.count])
    );
    assert.equal(statusMap.ACTIVE, 2);
    assert.equal(statusMap.TRIAL, 1);
    assert.equal(statusMap.SUSPENDED, 1);
    assert.equal(statusMap.CANCELLED, 1);

    // 3. Verified revenue trend: excludes PENDING and FAILED, subtracts refunds consistently
    assert.equal(result.revenueTrend.grossVerifiedMinor, 7_399_000);
    assert.equal(result.revenueTrend.refundsMinor, 100_000);
    assert.equal(result.revenueTrend.netVerifiedMinor, 7_299_000);
    assert.equal(result.revenueTrend.annualPlanMinor, 6_999_000);
    assert.equal(result.revenueTrend.monthlyPlanMinor, 400_000);

    // 4. Payment overview counts & amounts
    assert.equal(result.paymentOverview.successful.count, 2);
    assert.equal(result.paymentOverview.successful.amountMinor, 7_399_000);
    assert.equal(result.paymentOverview.pendingVerification.count, 1);
    assert.equal(result.paymentOverview.pendingVerification.amountMinor, 199_900);
    assert.equal(result.paymentOverview.failed.count, 1);
    assert.equal(result.paymentOverview.failed.amountMinor, 399_900);
    assert.equal(result.paymentOverview.refunded.count, 1);
    assert.equal(result.paymentOverview.refunded.amountMinor, 100_000);

    // 5. Outstanding revenue splits Overdue vs Not Yet Due
    assert.equal(result.outstandingRevenue.totalOutstandingMinor, 899_900);
    assert.equal(result.outstandingRevenue.overdue.count, 1);
    assert.equal(result.outstandingRevenue.overdue.amountMinor, 399_900);
    assert.equal(result.outstandingRevenue.notYetDue.count, 1);
    assert.equal(result.outstandingRevenue.notYetDue.amountMinor, 500_000);
  });

  it('separates one-time revenue from monthly/annual recurring bars and never counts FAILED/CANCELLED records as pending verification', () => {
    const gyms: GymRecord[] = [
      makeGym('g1', 'Iron Core', 'ACTIVE', '2026-11-01T10:00:00+05:30'),
    ];
    const subscriptions: SaasSubscription[] = [
      {
        id: 'sub-1',
        gymId: 'g1',
        planId: 'plan-growth',
        planName: 'Growth (Monthly)',
        billingInterval: 'MONTHLY',
        priceMinor: 149_900,
        status: 'ACTIVE',
        startDateIso: '2026-11-01',
        endDateIso: '2026-12-01',
      },
    ];
    const payments: SaasPaymentRecord[] = [
      {
        id: 'pay-monthly',
        gymId: 'g1',
        subscriptionId: 'sub-1',
        category: 'RECURRING',
        amountMinor: 149_900,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-01',
        paymentMethod: 'UPI',
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
        requestedBillingInterval: 'MONTHLY',
      },
      {
        id: 'pay-onetime',
        gymId: 'g1',
        subscriptionId: null,
        category: 'ONE_TIME',
        amountMinor: 50_000,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-02',
        paymentMethod: 'BANK_TRANSFER',
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
      },
      // Failed payment that previously had verificationStatus='PENDING_VERIFICATION' MUST NOT be counted as pending
      {
        id: 'pay-superseded-failed',
        gymId: 'g1',
        subscriptionId: 'sub-1',
        category: 'RECURRING',
        amountMinor: 149_900,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-01',
        paymentMethod: 'UPI',
        status: 'FAILED',
        verificationStatus: 'PENDING_VERIFICATION',
      },
      {
        id: 'pay-superseded-cancelled',
        gymId: 'g1',
        subscriptionId: 'sub-1',
        category: 'RECURRING',
        amountMinor: 149_900,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-01',
        paymentMethod: 'UPI',
        status: 'CANCELLED',
        verificationStatus: 'PENDING_VERIFICATION',
      },
    ];

    const result = buildPlatformAnalytics({
      gyms,
      subscriptions,
      plans: PLANS,
      invoices: [],
      payments,
      todayIso: '2026-12-05',
      range: 'custom',
      customStartDate: '2026-12-01',
      customEndDate: '2026-12-05',
      tenantGranularity: 'monthly',
      revenueGranularity: 'monthly',
    });

    assert.equal(result.revenueTrend.monthlyPlanMinor, 149_900);
    assert.equal(result.revenueTrend.annualPlanMinor, 0);
    assert.equal(result.revenueTrend.oneTimeMinor, 50_000);
    assert.equal(result.revenueTrend.grossVerifiedMinor, 199_900);
    assert.equal(result.paymentOverview.pendingVerification.count, 0);
    assert.equal(result.paymentOverview.failed.count, 2);
    assert.equal(result.paymentOverview.successful.count, 2);
  });

  it('excludes legacy pending payments superseded by PAID/VOID invoices from pending count and classifies overdue aging buckets accurately', () => {
    const gyms: GymRecord[] = [
      makeGym('g1', 'Atlas Iron', 'ACTIVE', '2026-09-10T10:00:00+05:30'),
      makeGym('g2', 'Pulse Club', 'SUSPENDED', '2026-10-01T10:00:00+05:30'),
      makeGym('g3', 'Forge Gym', 'SUSPENDED', '2026-10-15T10:00:00+05:30'),
      makeGym('g4', 'Nova Fit', 'TRIAL', '2026-11-28T10:00:00+05:30'),
    ];
    const subscriptions: SaasSubscription[] = [
      {
        id: 'sub-1',
        gymId: 'g1',
        planId: 'plan-pro',
        planName: 'Pro (Monthly)',
        billingInterval: 'MONTHLY',
        priceMinor: 249_900,
        status: 'ACTIVE',
        startDateIso: '2026-11-05',
        endDateIso: '2026-12-05',
      },
      {
        id: 'sub-2',
        gymId: 'g2',
        planId: 'plan-growth',
        planName: 'Growth (Monthly)',
        billingInterval: 'MONTHLY',
        priceMinor: 149_900,
        status: 'PAST_DUE',
        startDateIso: '2026-10-01',
        endDateIso: '2026-11-01',
      },
      {
        id: 'sub-3',
        gymId: 'g3',
        planId: 'plan-starter',
        planName: 'Starter (Monthly)',
        billingInterval: 'MONTHLY',
        priceMinor: 99_900,
        status: 'PAST_DUE',
        startDateIso: '2026-10-15',
        endDateIso: '2026-11-15',
      },
      {
        id: 'sub-4',
        gymId: 'g4',
        planId: 'plan-starter',
        planName: 'Starter (Monthly)',
        billingInterval: 'MONTHLY',
        priceMinor: 99_900,
        status: 'TRIAL',
        startDateIso: '2026-11-28',
        endDateIso: '2026-12-05',
      },
    ];
    const invoices: SaasInvoiceRecord[] = [
      {
        id: 'inv-paid',
        invoiceNumber: 'SAAS-2026-101',
        gymId: 'g1',
        totalMinor: 249_900,
        amountPaidMinor: 249_900,
        status: 'PAID',
        dueDateIso: '2026-11-10',
        paidDateIso: '2026-11-08',
        billingInterval: 'MONTHLY',
      },
      {
        id: 'inv-overdue-35d',
        invoiceNumber: 'SAAS-2026-102',
        gymId: 'g2',
        totalMinor: 149_900,
        amountPaidMinor: 0,
        status: 'OVERDUE',
        dueDateIso: '2026-10-31', // 35 days late as of 2026-12-05
        paidDateIso: null,
        billingInterval: 'MONTHLY',
      },
      {
        id: 'inv-overdue-20d',
        invoiceNumber: 'SAAS-2026-103',
        gymId: 'g3',
        totalMinor: 99_900,
        amountPaidMinor: 0,
        status: 'OVERDUE',
        dueDateIso: '2026-11-15', // 20 days late as of 2026-12-05
        paidDateIso: null,
        billingInterval: 'MONTHLY',
      },
      {
        id: 'inv-overdue-5d',
        invoiceNumber: 'SAAS-2026-104',
        gymId: 'g3',
        totalMinor: 50_000,
        amountPaidMinor: 0,
        status: 'OVERDUE',
        dueDateIso: '2026-11-30', // 5 days late as of 2026-12-05
        paidDateIso: null,
        billingInterval: 'MONTHLY',
      },
      {
        id: 'inv-upcoming',
        invoiceNumber: 'SAAS-2026-105',
        gymId: 'g1',
        totalMinor: 249_900,
        amountPaidMinor: 0,
        status: 'UNPAID',
        dueDateIso: '2026-12-15', // Not yet due
        paidDateIso: null,
        billingInterval: 'MONTHLY',
      },
    ];
    const payments: SaasPaymentRecord[] = [
      // Legacy pending attempt referencing inv-paid (superseded because inv-paid is already PAID)
      {
        id: 'pay-legacy-superseded',
        gymId: 'g1',
        subscriptionId: 'sub-1',
        invoiceId: 'inv-paid',
        category: 'RECURRING',
        amountMinor: 249_900,
        refundAmountMinor: 0,
        paymentDateIso: '2026-11-07',
        paymentMethod: 'UPI',
        status: 'PENDING',
        verificationStatus: 'PENDING_VERIFICATION',
      },
      // Verified settlement for inv-paid
      {
        id: 'pay-verified-settled',
        gymId: 'g1',
        subscriptionId: 'sub-1',
        invoiceId: 'inv-paid',
        category: 'RECURRING',
        amountMinor: 249_900,
        refundAmountMinor: 0,
        paymentDateIso: '2026-11-08',
        paymentMethod: 'UPI',
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
      },
    ];

    const result = buildPlatformAnalytics({
      gyms,
      subscriptions,
      plans: PLANS,
      invoices,
      payments,
      todayIso: '2026-12-05',
      range: 'custom',
      customStartDate: '2026-11-01',
      customEndDate: '2026-12-05',
    });

    // Superseded pending record MUST NOT be counted in pendingVerification
    assert.equal(result.paymentOverview.pendingVerification.count, 0);
    assert.equal(result.paymentOverview.failed.count, 1);
    assert.equal(result.paymentOverview.successful.count, 1);

    // Aging buckets across Outstanding Revenue
    const ageMap = Object.fromEntries(
      result.outstandingRevenue.byAgeBucket.map((b) => [b.key, b])
    );
    assert.equal(ageMap.NOT_YET_DUE.count, 1);
    assert.equal(ageMap.NOT_YET_DUE.amountMinor, 249_900);
    assert.equal(ageMap.OVERDUE_1_15.count, 1);
    assert.equal(ageMap.OVERDUE_1_15.amountMinor, 50_000);
    assert.equal(ageMap.OVERDUE_16_30.count, 1);
    assert.equal(ageMap.OVERDUE_16_30.amountMinor, 99_900);
    assert.equal(ageMap.OVERDUE_30_PLUS.count, 1);
    assert.equal(ageMap.OVERDUE_30_PLUS.amountMinor, 149_900);
    assert.equal(
      result.outstandingRevenue.totalOutstandingMinor,
      249_900 + 50_000 + 99_900 + 149_900
    );
  });

  it('aggregates Gym Tenants by State (sorted highest-first, Unknown separated, status mix) and Payments by Mode (verified-only, partials, refunds, no double-count) and updates both across date ranges', () => {
    const mkStateGym = (
      id: string,
      status: GymRecord['status'],
      createdAtIso: string,
      state: string | undefined
    ): GymRecord => {
      const g = makeGym(id, `Gym ${id}`, status, createdAtIso);
      g.settings.state = state;
      return g;
    };

    const gyms: GymRecord[] = [
      mkStateGym('st-1', 'ACTIVE', '2026-10-10T10:00:00+05:30', 'Maharashtra'),
      mkStateGym('st-2', 'TRIAL', '2026-11-15T10:00:00+05:30', '  maharashtra '),
      mkStateGym('st-3', 'SUSPENDED', '2026-12-02T10:00:00+05:30', 'Maharashtra'),
      mkStateGym('st-4', 'ACTIVE', '2026-12-03T10:00:00+05:30', 'Karnataka'),
      mkStateGym('st-5', 'CANCELLED', '2026-12-04T10:00:00+05:30', 'Karnataka'),
      mkStateGym('st-6', 'ACTIVE', '2026-12-04T12:00:00+05:30', ''), // missing state -> Unknown
      mkStateGym('st-7', 'TRIAL', '2026-12-05T09:00:00+05:30', undefined), // missing state -> Unknown
    ];

    const subscriptions: SaasSubscription[] = gyms.map((g, idx) => ({
      id: `sub-st-${idx}`,
      gymId: g.id,
      planId: 'plan-growth',
      planName: 'Growth (Monthly)',
      billingInterval: 'MONTHLY',
      priceMinor: 149_900,
      status:
        g.status === 'CANCELLED'
          ? 'CANCELLED'
          : g.status === 'TRIAL'
            ? 'TRIAL'
            : g.status === 'SUSPENDED'
              ? 'PAST_DUE'
              : 'ACTIVE',
      startDateIso: '2026-10-01',
      endDateIso: '2026-12-31',
    }));

    const invoices: SaasInvoiceRecord[] = [
      {
        id: 'inv-partial-1',
        invoiceNumber: 'SAAS-2026-901',
        gymId: 'st-4',
        totalMinor: 149_900,
        amountPaidMinor: 149_900,
        status: 'PAID',
        dueDateIso: '2026-12-10',
        paidDateIso: '2026-12-04',
        billingInterval: 'MONTHLY',
      },
    ];

    const payments: SaasPaymentRecord[] = [
      // Partial payment #1 on inv-partial-1 via UPI (₹885)
      {
        id: 'pm-upi-1',
        gymId: 'st-4',
        subscriptionId: 'sub-st-3',
        invoiceId: 'inv-partial-1',
        category: 'RECURRING',
        amountMinor: 88_500,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-03',
        paymentMethod: 'UPI',
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
      },
      // Duplicate ID of pm-upi-1 MUST be deduplicated (never double-counted)
      {
        id: 'pm-upi-1',
        gymId: 'st-4',
        subscriptionId: 'sub-st-3',
        invoiceId: 'inv-partial-1',
        category: 'RECURRING',
        amountMinor: 88_500,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-03',
        paymentMethod: 'UPI',
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
      },
      // Partial payment #2 settling inv-partial-1 via Bank Transfer (₹614)
      {
        id: 'pm-bank-1',
        gymId: 'st-4',
        subscriptionId: 'sub-st-3',
        invoiceId: 'inv-partial-1',
        category: 'RECURRING',
        amountMinor: 61_400,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-04',
        paymentMethod: 'BANK_TRANSFER',
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
      },
      // Verified Cash payment in October (outside Dec range, inside Oct-Dec range)
      {
        id: 'pm-cash-oct',
        gymId: 'st-1',
        subscriptionId: 'sub-st-0',
        category: 'RECURRING',
        amountMinor: 200_000,
        refundAmountMinor: 0,
        paymentDateIso: '2026-10-12',
        paymentMethod: 'CASH',
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
      },
      // Verified Card payment with partial refund (₹1,000 paid, ₹250 refunded -> ₹750 net)
      {
        id: 'pm-card-ref',
        gymId: 'st-6',
        subscriptionId: 'sub-st-5',
        category: 'RECURRING',
        amountMinor: 100_000,
        refundAmountMinor: 25_000,
        paymentDateIso: '2026-12-02',
        refundDateIso: '2026-12-04',
        paymentMethod: 'CARD',
        status: 'PARTIALLY_REFUNDED',
        verificationStatus: 'VERIFIED',
      },
      // Fully refunded Other payment (₹500 paid, ₹500 refunded -> ₹0 net, never double-counted)
      {
        id: 'pm-other-fullref',
        gymId: 'st-6',
        subscriptionId: 'sub-st-5',
        category: 'ONE_TIME',
        amountMinor: 50_000,
        refundAmountMinor: 50_000,
        paymentDateIso: '2026-12-02',
        refundDateIso: '2026-12-03',
        paymentMethod: 'OTHER',
        status: 'REFUNDED',
        verificationStatus: 'VERIFIED',
      },
      // Excluded: Pending, Failed, Cancelled, and Unverified
      {
        id: 'pm-pending',
        gymId: 'st-2',
        subscriptionId: 'sub-st-1',
        category: 'RECURRING',
        amountMinor: 149_900,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-04',
        paymentMethod: 'UPI',
        status: 'PENDING',
        verificationStatus: 'PENDING_VERIFICATION',
      },
      {
        id: 'pm-failed',
        gymId: 'st-3',
        subscriptionId: 'sub-st-2',
        category: 'RECURRING',
        amountMinor: 149_900,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-04',
        paymentMethod: 'CARD',
        status: 'FAILED',
        verificationStatus: 'FAILED',
      },
      {
        id: 'pm-unverified',
        gymId: 'st-7',
        subscriptionId: 'sub-st-6',
        category: 'RECURRING',
        amountMinor: 149_900,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-05',
        paymentMethod: 'CASH',
        status: 'SUCCESS',
        verificationStatus: 'UNVERIFIED',
      },
    ];

    // Wide range: Oct 1 – Dec 5 (all 7 gyms, all verified payments)
    const wide = buildPlatformAnalytics({
      gyms,
      subscriptions,
      plans: PLANS,
      invoices,
      payments,
      todayIso: '2026-12-05',
      range: 'custom',
      customStartDate: '2026-10-01',
      customEndDate: '2026-12-05',
    });

    // 1 & 2. State counts sorted highest-first; Unknown separated; statuses reconciled
    assert.equal(wide.tenantsByState.totalGymsInRange, 7);
    assert.equal(wide.tenantsByState.totalRegisteredGyms, 7);
    assert.equal(wide.tenantsByState.stateCount, 2);
    assert.equal(wide.tenantsByState.unknownCount, 2);
    assert.deepEqual(
      wide.tenantsByState.items.map((i) => [i.state, i.count, i.isUnknown]),
      [
        ['Maharashtra', 3, false],
        ['Karnataka', 2, false],
        ['Unknown', 2, true],
      ]
    );
    const mh = wide.tenantsByState.items[0];
    assert.deepEqual(mh.byStatus, { active: 1, trial: 1, suspended: 1, cancelled: 0 });
    assert.equal(mh.percentage, 42.9);

    // 3, 4, 5, 6. Payments by mode: verified only, partials exact, refunds deducted without double-counting
    assert.equal(wide.paymentsByMode.grossVerifiedMinor, 499_900); // 88500 + 61400 + 200000 + 100000 + 50000
    assert.equal(wide.paymentsByMode.refundsMinor, 75_000); // 25000 + 50000
    assert.equal(wide.paymentsByMode.netVerifiedMinor, 424_900);
    assert.equal(
      wide.paymentsByMode.netVerifiedMinor,
      wide.revenueTrend.netVerifiedMinor,
      'Payments by Mode net verified must match Verified Revenue Trend net verified'
    );
    assert.equal(wide.paymentsByMode.verifiedTransactionCount, 5);
    assert.equal(wide.paymentsByMode.refundedTransactionCount, 2);

    const modeByKey = Object.fromEntries(
      wide.paymentsByMode.items.map((m) => [m.method, m])
    );
    assert.equal(modeByKey.CASH.netVerifiedMinor, 200_000);
    assert.equal(modeByKey.CASH.transactionCount, 1);
    assert.equal(modeByKey.UPI.netVerifiedMinor, 88_500);
    assert.equal(modeByKey.UPI.transactionCount, 1);
    assert.equal(modeByKey.CARD.grossVerifiedMinor, 100_000);
    assert.equal(modeByKey.CARD.refundsMinor, 25_000);
    assert.equal(modeByKey.CARD.netVerifiedMinor, 75_000);
    assert.equal(modeByKey.CARD.transactionCount, 1);
    assert.equal(modeByKey.BANK_TRANSFER.netVerifiedMinor, 61_400);
    assert.equal(modeByKey.BANK_TRANSFER.transactionCount, 1);
    assert.equal(modeByKey.OTHER.grossVerifiedMinor, 50_000);
    assert.equal(modeByKey.OTHER.refundsMinor, 50_000);
    assert.equal(modeByKey.OTHER.netVerifiedMinor, 0);

    // 7. Narrow range: Dec 1 – Dec 5 updates BOTH charts cleanly
    const narrow = buildPlatformAnalytics({
      gyms,
      subscriptions,
      plans: PLANS,
      invoices,
      payments,
      todayIso: '2026-12-05',
      range: 'custom',
      customStartDate: '2026-12-01',
      customEndDate: '2026-12-05',
    });
    assert.equal(narrow.tenantsByState.totalGymsInRange, 5); // excludes st-1 (Oct) & st-2 (Nov)
    assert.equal(narrow.tenantsByState.totalRegisteredGyms, 7);
    assert.deepEqual(
      narrow.tenantsByState.items.map((i) => [i.state, i.count]),
      [
        ['Karnataka', 2],
        ['Unknown', 2],
        ['Maharashtra', 1],
      ]
    );
    // Cash payment from Oct 12 excluded in Dec range
    assert.equal(narrow.paymentsByMode.grossVerifiedMinor, 299_900);
    assert.equal(narrow.paymentsByMode.refundsMinor, 75_000);
    assert.equal(narrow.paymentsByMode.netVerifiedMinor, 224_900);
    const narrowModeByKey = Object.fromEntries(
      narrow.paymentsByMode.items.map((m) => [m.method, m])
    );
    assert.equal(narrowModeByKey.CASH.netVerifiedMinor, 0);
    assert.equal(narrowModeByKey.CASH.transactionCount, 0);
  });
});
