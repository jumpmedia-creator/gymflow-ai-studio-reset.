import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  GymAttendanceRecord,
  InvoiceRecord,
  MembershipRecord,
  PaymentRecord,
} from '../../types/saas';
import {
  computeAttendanceForDate,
  computeMemberFinancialSummary,
  computeOwnerPaymentSummary,
  deriveMemberDisplayStatus,
  derivePaymentDisplayStatus,
  evaluateMembershipPaymentActivation,
  filterAndSortOwnerPayments,
  type OwnerPaymentViewItem,
} from './ownerDashboardCalculations';

describe('Gym Owner Dashboard — Member Status & Financial Summary Calculations', () => {
  const todayIso = '2026-12-01';

  const makeMembership = (endDate: string): MembershipRecord => ({
    id: 'ms-1',
    gymId: 'gym-1',
    memberId: 'mem-1',
    planId: 'plan-1',
    planName: 'Monthly Pro',
    startDate: '2026-11-01',
    originalEndDate: endDate,
    endDate,
    activationDate: '2026-11-01',
    createdDate: '2026-11-01',
    renewalOfMembershipId: null,
    cancelledAt: null,
    suspended: false,
    freezes: [],
    statusEvents: [],
  });

  it('derives clear, non-contradictory member lifecycle statuses (Active, Expiring Soon, 3-day Grace Period, Auto-Frozen, Manual Frozen, Deleted)', () => {
    const deleted = deriveMemberDisplayStatus({
      accountStatus: 'ARCHIVED',
      effectiveMembershipStatus: 'ACTIVE',
      currentMembership: makeMembership('2026-12-20'),
      todayIso,
    });
    assert.equal(deleted.status, 'DELETED');
    assert.equal(deleted.label, 'Deleted');
    assert.equal(deleted.canCheckIn, false);

    const frozen = deriveMemberDisplayStatus({
      accountStatus: 'ACTIVE',
      effectiveMembershipStatus: 'FROZEN',
      currentMembership: makeMembership('2026-12-20'),
      todayIso,
    });
    assert.equal(frozen.status, 'FROZEN');
    assert.equal(frozen.isAutoFrozen, false);
    assert.equal(frozen.canCheckIn, false);
    assert.equal(frozen.canManualUnfreeze, true);

    const expiringSoon = deriveMemberDisplayStatus({
      accountStatus: 'ACTIVE',
      effectiveMembershipStatus: 'ACTIVE',
      currentMembership: makeMembership('2026-12-05'),
      todayIso,
    });
    assert.equal(expiringSoon.status, 'EXPIRING_SOON');
    assert.equal(expiringSoon.label, 'Expires in 4 days');
    assert.equal(expiringSoon.daysRemaining, 4);
    assert.equal(expiringSoon.canCheckIn, true);

    const expiresToday = deriveMemberDisplayStatus({
      accountStatus: 'ACTIVE',
      effectiveMembershipStatus: 'ACTIVE',
      currentMembership: makeMembership('2026-12-01'),
      todayIso,
    });
    assert.equal(expiresToday.status, 'EXPIRING_SOON');
    assert.equal(expiresToday.label, 'Expires today');
    assert.equal(expiresToday.canCheckIn, true);

    const active = deriveMemberDisplayStatus({
      accountStatus: 'ACTIVE',
      effectiveMembershipStatus: 'ACTIVE',
      currentMembership: makeMembership('2026-12-25'),
      todayIso,
    });
    assert.equal(active.status, 'ACTIVE');
    assert.equal(active.label, 'Active');
    assert.equal(active.daysRemaining, 24);
    assert.equal(active.canCheckIn, true);
    assert.equal(active.canManualFreeze, true);

    // Days 1–3 after expiry: Expired – Grace Period (member MAY continue checking in)
    const graceDay1 = deriveMemberDisplayStatus({
      accountStatus: 'ACTIVE',
      effectiveMembershipStatus: 'EXPIRED',
      currentMembership: makeMembership('2026-11-30'),
      todayIso,
    });
    assert.equal(graceDay1.status, 'EXPIRED_GRACE');
    assert.equal(graceDay1.label, 'Expired – Grace Period');
    assert.equal(graceDay1.daysOverdue, 1);
    assert.equal(graceDay1.inGracePeriod, true);
    assert.equal(graceDay1.graceDaysRemaining, 2);
    assert.equal(graceDay1.canCheckIn, true);
    assert.equal(graceDay1.requiresPaymentToReactivate, true);

    const graceDay3 = deriveMemberDisplayStatus({
      accountStatus: 'ACTIVE',
      effectiveMembershipStatus: 'EXPIRED',
      currentMembership: makeMembership('2026-11-28'),
      todayIso,
    });
    assert.equal(graceDay3.status, 'EXPIRED_GRACE');
    assert.equal(graceDay3.daysOverdue, 3);
    assert.equal(graceDay3.graceDaysRemaining, 0);
    assert.equal(graceDay3.canCheckIn, true);
    assert.equal(graceDay3.isAutoFrozen, false);

    // Day 4+ after expiry: Automatically frozen -> Frozen – Payment Required (blocked from check-in & blind unfreeze)
    const autoFrozenDay4 = deriveMemberDisplayStatus({
      accountStatus: 'ACTIVE',
      effectiveMembershipStatus: 'EXPIRED',
      currentMembership: makeMembership('2026-11-27'),
      todayIso,
    });
    assert.equal(autoFrozenDay4.status, 'FROZEN_PAYMENT_REQUIRED');
    assert.equal(autoFrozenDay4.label, 'Frozen – Payment Required');
    assert.equal(autoFrozenDay4.daysRemaining, 0);
    assert.equal(autoFrozenDay4.daysOverdue, 4);
    assert.equal(autoFrozenDay4.inGracePeriod, false);
    assert.equal(autoFrozenDay4.isAutoFrozen, true);
    assert.equal(autoFrozenDay4.canCheckIn, false);
    assert.equal(autoFrozenDay4.canManualUnfreeze, false);
    assert.equal(autoFrozenDay4.requiresPaymentToReactivate, true);
  });

  it('enforces payment activation rules: unpaid, pending verification, partial (policy disabled vs enabled), expired trial (no grace), complimentary, and authorized pay-later', () => {
    const baseInvoice: InvoiceRecord = {
      id: 'inv-act-1',
      invoiceNumber: 'INV-ACT-001',
      gymId: 'gym-1',
      memberId: 'mem-1',
      membershipId: 'ms-1',
      saleCategory: 'NEW_MEMBERSHIP',
      invoiceDate: '2026-11-01',
      dueDate: '2026-11-08',
      items: [],
      subtotalMinor: 500_000,
      discountType: 'NONE',
      discountValue: 0,
      discountMinor: 0,
      discountReason: '',
      taxRatePercent: 0,
      taxMinor: 0,
      totalMinor: 500_000,
      amountPaidMinor: 0,
      balanceDueMinor: 500_000,
      status: 'UNPAID',
      voided: false,
    };

    const ms = makeMembership('2026-12-25');

    // 1. Unpaid membership -> PENDING_PAYMENT, blocks check-in
    const unpaidEval = evaluateMembershipPaymentActivation({
      membership: ms,
      invoices: [baseInvoice],
      payments: [],
      allowPartialPaymentActivation: false,
      todayIso,
    });
    assert.equal(unpaidEval.state, 'PENDING_PAYMENT');
    assert.equal(unpaidEval.reason, 'UNPAID');

    const unpaidStatus = deriveMemberDisplayStatus({
      accountStatus: 'ACTIVE',
      effectiveMembershipStatus: 'ACTIVE',
      currentMembership: ms,
      paymentActivationState: unpaidEval.state,
      todayIso,
    });
    assert.equal(unpaidStatus.status, 'PENDING_PAYMENT');
    assert.equal(unpaidStatus.label, 'Pending Payment');
    assert.equal(unpaidStatus.canCheckIn, false);
    assert.equal(unpaidStatus.canManualFreeze, false);
    assert.equal(unpaidStatus.requiresPaymentToReactivate, true);

    // 2. Pending verification payment -> stays PENDING_PAYMENT
    const pendingPayment: PaymentRecord = {
      id: 'pay-pend',
      idempotencyKey: 'k-pend',
      receiptNumber: 'RCP-P1',
      gymId: 'gym-1',
      memberId: 'mem-1',
      membershipId: 'ms-1',
      invoiceId: 'inv-act-1',
      saleCategory: 'NEW_MEMBERSHIP',
      amountMinor: 500_000,
      refundAmountMinor: 0,
      currency: 'INR',
      paymentMethod: 'UPI',
      transactionReference: 'UTR-PENDING',
      status: 'PENDING',
      paymentDate: '2026-11-01',
      createdAt: '2026-11-01T10:00:00Z',
      createdBy: 'Owner',
      refundHistory: [],
    };
    const pendingEval = evaluateMembershipPaymentActivation({
      membership: ms,
      invoices: [baseInvoice],
      payments: [pendingPayment],
      allowPartialPaymentActivation: false,
      todayIso,
    });
    assert.equal(pendingEval.state, 'PENDING_PAYMENT');
    assert.equal(pendingEval.reason, 'PAYMENT_PENDING_VERIFICATION');
    assert.equal(pendingEval.hasPendingVerification, true);

    // 3. Partially paid -> PENDING_PAYMENT when policy disabled, ACTIVATED only when policy enabled
    const partialInvoice: InvoiceRecord = {
      ...baseInvoice,
      amountPaidMinor: 200_000,
      balanceDueMinor: 300_000,
      status: 'PARTIALLY_PAID',
    };
    const partialPayment: PaymentRecord = {
      ...pendingPayment,
      id: 'pay-part',
      amountMinor: 200_000,
      status: 'SUCCESS',
    };
    const partialBlocked = evaluateMembershipPaymentActivation({
      membership: ms,
      invoices: [partialInvoice],
      payments: [partialPayment],
      allowPartialPaymentActivation: false,
      todayIso,
    });
    assert.equal(partialBlocked.state, 'PENDING_PAYMENT');
    assert.equal(partialBlocked.reason, 'PARTIAL_PAYMENT_REQUIRES_FULL');

    const partialAllowed = evaluateMembershipPaymentActivation({
      membership: ms,
      invoices: [partialInvoice],
      payments: [partialPayment],
      allowPartialPaymentActivation: true,
      todayIso,
    });
    assert.equal(partialAllowed.state, 'ACTIVATED');
    assert.equal(partialAllowed.reason, 'PARTIAL_POLICY_ALLOWED');

    // 4. Fully paid verified -> ACTIVATED & canCheckIn: true
    const paidInvoice: InvoiceRecord = {
      ...baseInvoice,
      amountPaidMinor: 500_000,
      balanceDueMinor: 0,
      status: 'PAID',
    };
    const fullPayment: PaymentRecord = {
      ...partialPayment,
      id: 'pay-full',
      amountMinor: 500_000,
      status: 'SUCCESS',
    };
    const fullEval = evaluateMembershipPaymentActivation({
      membership: ms,
      invoices: [paidInvoice],
      payments: [fullPayment],
      allowPartialPaymentActivation: false,
      todayIso,
    });
    assert.equal(fullEval.state, 'ACTIVATED');
    assert.equal(fullEval.reason, 'FULLY_PAID');

    // 5. Trial valid vs expired (Day 1 after expiry MUST immediately block check-in with NO grace period)
    const validTrialMs: MembershipRecord = {
      ...makeMembership('2026-12-06'),
      isTrial: true,
      trialDays: 7,
    };
    const validTrialStatus = deriveMemberDisplayStatus({
      accountStatus: 'ACTIVE',
      effectiveMembershipStatus: 'ACTIVE',
      currentMembership: validTrialMs,
      todayIso,
    });
    assert.equal(validTrialStatus.status, 'TRIAL');
    assert.equal(validTrialStatus.canCheckIn, true);

    const expiredTrialMs: MembershipRecord = {
      ...makeMembership('2026-11-30'),
      isTrial: true,
      trialDays: 7,
    };
    const expiredTrialStatus = deriveMemberDisplayStatus({
      accountStatus: 'ACTIVE',
      effectiveMembershipStatus: 'EXPIRED',
      currentMembership: expiredTrialMs,
      todayIso,
    });
    assert.equal(expiredTrialStatus.status, 'FROZEN_PAYMENT_REQUIRED');
    assert.equal(expiredTrialStatus.label, 'Trial Expired – Payment Required');
    assert.equal(expiredTrialStatus.inGracePeriod, false);
    assert.equal(expiredTrialStatus.canCheckIn, false);

    // 6. Explicitly authorized complimentary & pay-later memberships remain ACTIVATED
    const compEval = evaluateMembershipPaymentActivation({
      membership: { ...ms, isComplimentary: true, complimentaryAuthorizedBy: 'usr-owner' },
      invoices: [],
      payments: [],
      allowPartialPaymentActivation: false,
      todayIso,
    });
    assert.equal(compEval.state, 'ACTIVATED');
    assert.equal(compEval.reason, 'COMPLIMENTARY');

    const payLaterEval = evaluateMembershipPaymentActivation({
      membership: { ...ms, payLaterAuthorized: true, payLaterAuthorizedBy: 'usr-owner' },
      invoices: [baseInvoice],
      payments: [],
      allowPartialPaymentActivation: false,
      todayIso,
    });
    assert.equal(payLaterEval.state, 'ACTIVATED');
    assert.equal(payLaterEval.reason, 'PAY_LATER_AUTHORIZED');
  });

  it('separates Last Payment, Paid On, Next Payment Due, and Outstanding Balance accurately', () => {
    const invoices: InvoiceRecord[] = [
      {
        id: 'inv-1',
        invoiceNumber: 'INV-001',
        gymId: 'gym-1',
        memberId: 'mem-1',
        membershipId: 'ms-1',
        saleCategory: 'NEW_MEMBERSHIP',
        invoiceDate: '2026-11-01',
        dueDate: '2026-11-05',
        items: [],
        subtotalMinor: 300_000,
        discountType: 'NONE',
        discountValue: 0,
        discountMinor: 0,
        discountReason: '',
        taxRatePercent: 0,
        taxMinor: 0,
        totalMinor: 300_000,
        amountPaidMinor: 300_000,
        balanceDueMinor: 0,
        status: 'PAID',
        voided: false,
      },
      {
        id: 'inv-2',
        invoiceNumber: 'INV-002',
        gymId: 'gym-1',
        memberId: 'mem-1',
        membershipId: 'ms-2',
        saleCategory: 'RENEWAL',
        invoiceDate: '2026-11-28',
        dueDate: '2026-12-03',
        items: [],
        subtotalMinor: 300_000,
        discountType: 'NONE',
        discountValue: 0,
        discountMinor: 0,
        discountReason: '',
        taxRatePercent: 0,
        taxMinor: 0,
        totalMinor: 300_000,
        amountPaidMinor: 100_000,
        balanceDueMinor: 200_000,
        status: 'PARTIALLY_PAID',
        voided: false,
      },
    ];

    const payments: PaymentRecord[] = [
      {
        id: 'pay-1',
        idempotencyKey: 'k1',
        receiptNumber: 'RCP-001',
        gymId: 'gym-1',
        memberId: 'mem-1',
        membershipId: 'ms-1',
        invoiceId: 'inv-1',
        saleCategory: 'NEW_MEMBERSHIP',
        amountMinor: 300_000,
        refundAmountMinor: 0,
        currency: 'INR',
        paymentMethod: 'UPI',
        transactionReference: 'UTR1',
        status: 'SUCCESS',
        paymentDate: '2026-11-01',
        createdAt: '2026-11-01T10:00:00Z',
        createdBy: 'Owner',
        refundHistory: [],
      },
      {
        id: 'pay-2',
        idempotencyKey: 'k2',
        receiptNumber: 'RCP-002',
        gymId: 'gym-1',
        memberId: 'mem-1',
        membershipId: 'ms-2',
        invoiceId: 'inv-2',
        saleCategory: 'RENEWAL',
        amountMinor: 100_000,
        refundAmountMinor: 0,
        currency: 'INR',
        paymentMethod: 'CASH',
        transactionReference: 'CASH-1',
        status: 'SUCCESS',
        paymentDate: '2026-11-28',
        createdAt: '2026-11-28T09:00:00Z',
        createdBy: 'Owner',
        refundHistory: [],
      },
      // Failed payment must NEVER count as Last Payment or Total Paid
      {
        id: 'pay-3',
        idempotencyKey: 'k3',
        receiptNumber: 'RCP-003',
        gymId: 'gym-1',
        memberId: 'mem-1',
        membershipId: 'ms-2',
        invoiceId: 'inv-2',
        saleCategory: 'RENEWAL',
        amountMinor: 200_000,
        refundAmountMinor: 0,
        currency: 'INR',
        paymentMethod: 'CARD',
        transactionReference: 'FAIL-1',
        status: 'FAILED',
        paymentDate: '2026-12-01',
        createdAt: '2026-12-01T08:00:00Z',
        createdBy: 'Owner',
        refundHistory: [],
      },
    ];

    const summary = computeMemberFinancialSummary({ invoices, payments });
    assert.equal(summary.totalPaidMinor, 400_000);
    assert.equal(summary.lastPaymentAmountMinor, 100_000);
    assert.equal(summary.lastPaymentDateIso, '2026-11-28');
    assert.equal(summary.nextPaymentDueIso, '2026-12-03');
    assert.equal(summary.outstandingMinor, 200_000);
    assert.equal(summary.openInvoiceCount, 1);

    // When all invoices are fully paid, Next Payment Due is null (NOT membership expiry)
    const paidSummary = computeMemberFinancialSummary({
      invoices: [invoices[0]],
      payments: [payments[0]],
    });
    assert.equal(paidSummary.outstandingMinor, 0);
    assert.equal(paidSummary.nextPaymentDueIso, null);
  });
});

describe('Gym Owner Dashboard — Attendance by Date Calculations', () => {
  const todayIso = '2026-12-01';
  const records: GymAttendanceRecord[] = [
    {
      id: 'att-1',
      gymId: 'gym-1',
      memberId: 'mem-1',
      memberName: 'Marcus',
      memberCode: 'GYM-001',
      membershipId: 'ms-1',
      checkInDate: '2026-12-01',
      checkInTime: '7:10 AM',
      checkInHour: 7,
      checkOutTime: null,
      method: 'QR_KIOSK',
      kioskId: 'k1',
      status: 'SUCCESS',
      note: '',
      createdAt: '2026-12-01T01:40:00Z',
      timestampMs: 1000,
    },
    {
      id: 'att-2',
      gymId: 'gym-1',
      memberId: 'mem-1',
      memberName: 'Marcus',
      memberCode: 'GYM-001',
      membershipId: 'ms-1',
      checkInDate: '2026-12-01',
      checkInTime: '6:15 PM',
      checkInHour: 18,
      checkOutTime: null,
      method: 'MANUAL_STAFF',
      kioskId: null,
      status: 'SUCCESS',
      note: 'Evening session',
      createdAt: '2026-12-01T12:45:00Z',
      timestampMs: 2000,
    },
    {
      id: 'att-3',
      gymId: 'gym-1',
      memberId: 'mem-2',
      memberName: 'Priya',
      memberCode: 'GYM-002',
      membershipId: 'ms-2',
      checkInDate: '2026-11-30',
      checkInTime: '8:00 AM',
      checkInHour: 8,
      checkOutTime: null,
      method: 'QR_KIOSK',
      kioskId: 'k1',
      status: 'SUCCESS',
      note: '',
      createdAt: '2026-11-30T02:30:00Z',
      timestampMs: 500,
    },
  ];

  it('returns exact visits and unique members for today and past dates, and never fabricates future dates', () => {
    const todayRes = computeAttendanceForDate({
      records,
      selectedDateIso: '2026-12-01',
      todayIso,
    });
    assert.equal(todayRes.isToday, true);
    assert.equal(todayRes.isFutureDate, false);
    assert.equal(todayRes.selectedDateVisits, 2);
    assert.equal(todayRes.selectedDateUniqueMembers, 1);
    assert.equal(todayRes.records[0].id, 'att-2');

    const pastRes = computeAttendanceForDate({
      records,
      selectedDateIso: '2026-11-30',
      todayIso,
    });
    assert.equal(pastRes.isToday, false);
    assert.equal(pastRes.isFutureDate, false);
    assert.equal(pastRes.selectedDateVisits, 1);
    assert.equal(pastRes.selectedDateUniqueMembers, 1);
    assert.equal(pastRes.records[0].memberName, 'Priya');

    const futureRes = computeAttendanceForDate({
      records,
      selectedDateIso: '2026-12-05',
      todayIso,
    });
    assert.equal(futureRes.isFutureDate, true);
    assert.equal(futureRes.selectedDateVisits, 0);
    assert.equal(futureRes.records.length, 0);
  });
});

describe('Gym Owner Dashboard — Simplified Payments Summary, Search, Filter & Sort', () => {
  const todayIso = '2026-12-01';

  const makePayment = (
    overrides: Partial<PaymentRecord>
  ): PaymentRecord => ({
    id: 'pay-x',
    idempotencyKey: 'k-x',
    receiptNumber: 'RCP-001',
    gymId: 'gym-1',
    memberId: 'mem-1',
    membershipId: 'ms-1',
    invoiceId: 'inv-1',
    saleCategory: 'NEW_MEMBERSHIP',
    amountMinor: 300_000,
    refundAmountMinor: 0,
    currency: 'INR',
    paymentMethod: 'UPI',
    transactionReference: 'UTR-100',
    status: 'SUCCESS',
    paymentDate: '2026-12-01',
    createdAt: '2026-12-01T08:00:00Z',
    createdBy: 'Owner',
    refundHistory: [],
    ...overrides,
  });

  const makeInvoice = (
    overrides: Partial<InvoiceRecord>
  ): InvoiceRecord => ({
    id: 'inv-1',
    invoiceNumber: 'INV-001',
    gymId: 'gym-1',
    memberId: 'mem-1',
    membershipId: 'ms-1',
    saleCategory: 'NEW_MEMBERSHIP',
    invoiceDate: '2026-12-01',
    dueDate: '2026-12-05',
    items: [],
    subtotalMinor: 300_000,
    discountType: 'NONE',
    discountValue: 0,
    discountMinor: 0,
    discountReason: '',
    taxRatePercent: 0,
    taxMinor: 0,
    totalMinor: 300_000,
    amountPaidMinor: 300_000,
    balanceDueMinor: 0,
    status: 'PAID',
    voided: false,
    ...overrides,
  });

  it('computes Collected This Month, Total Collected, Outstanding Dues, and Payments Today cleanly', () => {
    const payments: PaymentRecord[] = [
      makePayment({ id: 'p1', amountMinor: 300_000, paymentDate: '2026-12-01', status: 'SUCCESS' }),
      makePayment({ id: 'p2', amountMinor: 150_000, paymentDate: '2026-12-01', status: 'SUCCESS' }),
      makePayment({ id: 'p3', amountMinor: 500_000, paymentDate: '2026-11-15', status: 'SUCCESS' }),
      // Pending & Failed must NOT inflate collected totals
      makePayment({ id: 'p4', amountMinor: 200_000, paymentDate: '2026-12-01', status: 'PENDING' }),
      makePayment({ id: 'p5', amountMinor: 400_000, paymentDate: '2026-12-01', status: 'FAILED' }),
    ];
    const invoices: InvoiceRecord[] = [
      makeInvoice({ id: 'i1', balanceDueMinor: 0, status: 'PAID' }),
      makeInvoice({ id: 'i2', balanceDueMinor: 250_000, status: 'PARTIALLY_PAID' }),
      makeInvoice({ id: 'i3', balanceDueMinor: 100_000, status: 'VOID', voided: true }),
    ];

    const summary = computeOwnerPaymentSummary({ payments, invoices, todayIso });
    assert.equal(summary.collectedThisMonthMinor, 450_000);
    assert.equal(summary.totalCollectedMinor, 950_000);
    assert.equal(summary.outstandingDuesMinor, 250_000);
    assert.equal(summary.paymentsTodayMinor, 450_000);
    assert.equal(summary.paymentsTodayCount, 2);
  });

  it('derives Paid vs Partial vs Pending vs Failed cleanly and filters/sorts payments accurately', () => {
    assert.equal(derivePaymentDisplayStatus({ status: 'SUCCESS' }, { balanceDueMinor: 0 }), 'PAID');
    assert.equal(derivePaymentDisplayStatus({ status: 'SUCCESS' }, { balanceDueMinor: 50_000 }), 'PARTIAL');
    assert.equal(derivePaymentDisplayStatus({ status: 'PENDING' }, { balanceDueMinor: 50_000 }), 'PENDING');
    assert.equal(derivePaymentDisplayStatus({ status: 'FAILED' }, { balanceDueMinor: 50_000 }), 'FAILED');

    const items: OwnerPaymentViewItem[] = [
      {
        id: 'p1',
        receiptNumber: 'RCP-2026-0001',
        invoiceId: 'inv-1',
        invoiceNumber: 'INV-2026-0001',
        memberId: 'mem-1',
        memberName: 'Marcus Vance',
        memberCode: 'MRD-001',
        memberPhone: '+91 98450 11111',
        amountMinor: 350_000,
        paymentMethod: 'UPI',
        paymentDate: '2026-12-01',
        createdAt: '2026-12-01T10:00:00Z',
        transactionReference: 'UTR-MARCUS-99',
        notes: '',
        rawStatus: 'SUCCESS',
        displayStatus: 'PAID',
        planName: 'Quarterly Pro',
        membershipStartDate: '2026-12-01',
        membershipEndDate: '2027-03-01',
        invoiceTotalMinor: 350_000,
        previousBalanceMinor: 350_000,
        remainingBalanceMinor: 0,
      },
      {
        id: 'p2',
        receiptNumber: 'RCP-2026-0002',
        invoiceId: 'inv-2',
        invoiceNumber: 'INV-2026-0002',
        memberId: 'mem-2',
        memberName: 'Priya Menon',
        memberCode: 'MRD-002',
        memberPhone: '+91 98450 22222',
        amountMinor: 100_000,
        paymentMethod: 'CASH',
        paymentDate: '2026-11-28',
        createdAt: '2026-11-28T09:00:00Z',
        transactionReference: 'CASH-PRIYA-12',
        notes: 'Partial upfront',
        rawStatus: 'SUCCESS',
        displayStatus: 'PARTIAL',
        planName: 'Monthly Base',
        membershipStartDate: '2026-11-28',
        membershipEndDate: '2026-12-28',
        invoiceTotalMinor: 250_000,
        previousBalanceMinor: 250_000,
        remainingBalanceMinor: 150_000,
      },
      {
        id: 'p3',
        receiptNumber: 'RCP-2026-0003',
        invoiceId: 'inv-3',
        invoiceNumber: 'INV-2026-0003',
        memberId: 'mem-3',
        memberName: 'Rohan Iyer',
        memberCode: 'MRD-003',
        memberPhone: '+91 98450 33333',
        amountMinor: 500_000,
        paymentMethod: 'CARD',
        paymentDate: '2026-11-10',
        createdAt: '2026-11-10T09:00:00Z',
        transactionReference: 'CARD-FAIL-77',
        notes: '',
        rawStatus: 'FAILED',
        displayStatus: 'FAILED',
        planName: 'Yearly Elite',
        membershipStartDate: '2026-11-10',
        membershipEndDate: '2027-11-10',
        invoiceTotalMinor: 500_000,
        previousBalanceMinor: 500_000,
        remainingBalanceMinor: 500_000,
      },
    ];

    // Search by phone digits, receipt number, transaction reference
    assert.equal(
      filterAndSortOwnerPayments({
        payments: items,
        search: '9845022222',
        statusFilter: 'ALL',
        dateFilter: 'ALL',
        sortBy: 'NEWEST',
        todayIso,
      }).map((p) => p.id)[0],
      'p2'
    );
    assert.equal(
      filterAndSortOwnerPayments({
        payments: items,
        search: 'CARD-FAIL-77',
        statusFilter: 'ALL',
        dateFilter: 'ALL',
        sortBy: 'NEWEST',
        todayIso,
      }).map((p) => p.id)[0],
      'p3'
    );

    // Filter by status & date
    assert.deepEqual(
      filterAndSortOwnerPayments({
        payments: items,
        search: '',
        statusFilter: 'PAID',
        dateFilter: 'THIS_WEEK',
        sortBy: 'NEWEST',
        todayIso,
      }).map((p) => p.id),
      ['p1', 'p2']
    );

    // Sort by HIGHEST & LOWEST
    assert.deepEqual(
      filterAndSortOwnerPayments({
        payments: items,
        search: '',
        statusFilter: 'ALL',
        dateFilter: 'ALL',
        sortBy: 'HIGHEST',
        todayIso,
      }).map((p) => p.id),
      ['p3', 'p1', 'p2']
    );
    assert.deepEqual(
      filterAndSortOwnerPayments({
        payments: items,
        search: '',
        statusFilter: 'ALL',
        dateFilter: 'ALL',
        sortBy: 'LOWEST',
        todayIso,
      }).map((p) => p.id),
      ['p2', 'p1', 'p3']
    );
  });
});
