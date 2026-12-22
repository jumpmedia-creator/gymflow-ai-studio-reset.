import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GYM_TIMEZONE,
  addCalendarDays,
  addCalendarMonths,
  formatDisplayDate,
  getGymLocalDateIso,
} from './dateCalculations';
import {
  calculatePlatformSaasBillingTotals,
  computeSaasPaymentTransition,
  doesSaasInvoiceMatchMonthForDirectory,
  filterAndSortSaasTransactions,
  reconcileSaasInvoices,
} from './saasBillingCalculations';
import { calculatePlatformSaasMetrics } from './revenueCalculations';
import {
  buildSaasInvoicePdfPayload,
  buildSaasInvoiceWhatsAppShare,
  buildSaasInvoicesCsv,
  buildSaasPaymentsCsv,
  normalizePhoneForWhatsApp,
} from '../../utils/saasBillingExportAndShare';
import type {
  GymRecord,
  SaasInvoiceRecord,
  SaasPaymentRecord,
  SaasSubscription,
} from '../../types/saas';

const sampleGym: GymRecord = {
  id: 'gym-test',
  name: 'Apex Test Gym',
  slug: 'apex-test-gym',
  status: 'ACTIVE',
  createdAtIso: '2026-01-15',
  cancelledAtIso: null,
  ownerUserId: 'user-owner-test',
  settings: {
    gymName: 'Apex Test Gym',
    logoText: 'AT',
    address: 'MG Road, Bengaluru',
    phone: '+91 98765 43210',
    email: 'apex@example.com',
    timezone: DEFAULT_GYM_TIMEZONE,
    currency: 'INR',
    operatingHours: '06:00 - 22:00',
    taxRatePercent: 0,
    maxStaffDiscountPercent: 10,
    freezeRequiresApproval: false,
    allowMultipleCheckInsPerDay: false,
    minCheckInIntervalMinutes: 60,
    qrMode: 'ROTATING',
    qrTokenTtlSeconds: 60,
    memberIdPrefix: 'AT',
    paymentMethods: ['UPI', 'CASH'],
    notificationsEnabled: true,
  },
};

describe('Part 3 — IST Date Calculation, Month/Year/Leap Boundaries, and Status Transitions', () => {
  it('formats pure YYYY-MM-DD calendar dates without timezone drift and shifts full UTC timestamps into Asia/Kolkata', () => {
    // Pure calendar dates must NEVER shift across timezones
    assert.equal(formatDisplayDate('2026-12-29'), '29 Dec 2026');
    assert.equal(formatDisplayDate('2026-12-30'), '30 Dec 2026');
    assert.equal(formatDisplayDate('2024-02-29'), '29 Feb 2024');
    assert.equal(formatDisplayDate('2026-01-01'), '1 Jan 2026');

    // Late-night UTC timestamp (20:30 UTC on Dec 31 = 02:00 IST on Jan 1 next year!)
    const utcLateDec31 = '2026-12-31T20:30:00.000Z';
    assert.equal(getGymLocalDateIso(new Date(utcLateDec31), DEFAULT_GYM_TIMEZONE), '2027-01-01');
    assert.equal(formatDisplayDate(utcLateDec31, '—', DEFAULT_GYM_TIMEZONE), '1 Jan 2027');

    // Early UTC timestamp (18:00 UTC on Dec 29 = 23:30 IST on Dec 29)
    const utcBeforeIstMidnight = '2026-12-29T18:00:00.000Z';
    assert.equal(formatDisplayDate(utcBeforeIstMidnight, '—', DEFAULT_GYM_TIMEZONE), '29 Dec 2026');

    // Just after IST midnight (18:35 UTC on Dec 29 = 00:05 IST on Dec 30)
    const utcAfterIstMidnight = '2026-12-29T18:35:00.000Z';
    assert.equal(formatDisplayDate(utcAfterIstMidnight, '—', DEFAULT_GYM_TIMEZONE), '30 Dec 2026');
  });

  it('handles month-end, leap-year, and year-end calendar arithmetic cleanly', () => {
    assert.equal(addCalendarMonths('2026-01-31', 1), '2026-02-28');
    assert.equal(addCalendarMonths('2024-01-31', 1), '2024-02-29'); // leap year
    assert.equal(addCalendarMonths('2024-02-29', 12), '2025-02-28'); // leap -> non-leap
    assert.equal(addCalendarMonths('2026-11-30', 1), '2026-12-30');
    assert.equal(addCalendarMonths('2026-12-31', 1), '2027-01-31');
    assert.equal(addCalendarDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addCalendarDays('2026-12-05', -5), '2026-11-30');
  });

  it('enforces exact overdue boundary (dueDateIso < todayIso) and never marks Paid invoices overdue', () => {
    const sub: SaasSubscription = {
      id: 'sub-test',
      gymId: 'gym-test',
      planName: 'Growth',
      billingInterval: 'MONTHLY',
      priceMinor: 149_900,
      startDateIso: '2026-11-01',
      endDateIso: '2026-12-01',
      status: 'ACTIVE',
    };

    const invoices: SaasInvoiceRecord[] = [
      // Paid invoice whose original due date is in the past -> MUST be PAID, NEVER OVERDUE
      {
        id: 'sinv-paid',
        invoiceNumber: 'GF-INV-2026-1001',
        gymId: 'gym-test',
        totalMinor: 149_900,
        amountPaidMinor: 149_900,
        dueDateIso: '2026-11-01',
        createdAtIso: '2026-10-25',
        status: 'PAID',
      },
      // Unpaid invoice due TODAY (2026-12-05) -> DUE_TODAY, NOT overdue
      {
        id: 'sinv-due-today',
        invoiceNumber: 'GF-INV-2026-1002',
        gymId: 'gym-test',
        totalMinor: 149_900,
        amountPaidMinor: 0,
        dueDateIso: '2026-12-05',
        createdAtIso: '2026-11-28',
        status: 'UNPAID',
      },
      // Unpaid invoice due YESTERDAY (2026-12-04) -> OVERDUE
      {
        id: 'sinv-overdue',
        invoiceNumber: 'GF-INV-2026-1003',
        gymId: 'gym-test',
        totalMinor: 149_900,
        amountPaidMinor: 0,
        dueDateIso: '2026-12-04',
        createdAtIso: '2026-11-20',
        status: 'UNPAID',
      },
      // Partially paid invoice due in the future -> PARTIALLY_PAID, no paidDateIso
      {
        id: 'sinv-partial',
        invoiceNumber: 'GF-INV-2026-1004',
        gymId: 'gym-test',
        totalMinor: 149_900,
        amountPaidMinor: 50_000,
        dueDateIso: '2026-12-10',
        createdAtIso: '2026-12-01',
        status: 'PARTIALLY_PAID',
      },
    ];

    const payments: SaasPaymentRecord[] = [
      {
        id: 'spay-1',
        gymId: 'gym-test',
        subscriptionId: 'sub-test',
        invoiceId: 'sinv-paid',
        amountMinor: 149_900,
        refundAmountMinor: 0,
        paymentDateIso: '2026-11-02',
        category: 'RECURRING',
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
      },
      {
        id: 'spay-partial',
        gymId: 'gym-test',
        subscriptionId: 'sub-test',
        invoiceId: 'sinv-partial',
        amountMinor: 50_000,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-02',
        category: 'RECURRING',
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
      },
    ];

    const reconciled = reconcileSaasInvoices({
      saasInvoices: invoices,
      saasPayments: payments,
      gyms: [sampleGym],
      subscriptions: [sub],
      todayIso: '2026-12-05',
    });

    const paidInv = reconciled.find((i) => i.id === 'sinv-paid')!;
    assert.equal(paidInv.displayStatus, 'PAID');
    assert.equal(paidInv.isOverdue, false);
    assert.equal(paidInv.paidDateIso, '2026-11-02');
    assert.equal(paidInv.balanceDueMinor, 0);

    const dueTodayInv = reconciled.find((i) => i.id === 'sinv-due-today')!;
    assert.equal(dueTodayInv.displayStatus, 'DUE_TODAY');
    assert.equal(dueTodayInv.isOverdue, false);
    assert.equal(dueTodayInv.paidDateIso, null);

    const overdueInv = reconciled.find((i) => i.id === 'sinv-overdue')!;
    assert.equal(overdueInv.displayStatus, 'OVERDUE');
    assert.equal(overdueInv.isOverdue, true);
    assert.equal(overdueInv.paidDateIso, null);
    assert.equal(overdueInv.balanceDueMinor, 149_900);

    const partialInv = reconciled.find((i) => i.id === 'sinv-partial')!;
    assert.equal(partialInv.displayStatus, 'PARTIALLY_PAID');
    assert.equal(partialInv.isOverdue, false);
    assert.equal(partialInv.paidDateIso, null);
    assert.equal(partialInv.balanceDueMinor, 99_900);
  });

  it('anchors next billing date deterministically when payment date is before vs after endDateIso', () => {
    const sub: SaasSubscription = {
      id: 'sub-anchor',
      gymId: 'gym-test',
      planName: 'Growth',
      billingInterval: 'MONTHLY',
      priceMinor: 350_000,
      startDateIso: '2026-10-30',
      endDateIso: '2026-11-30',
      status: 'PAST_DUE',
    };
    const openInv: SaasInvoiceRecord = {
      id: 'sinv-open',
      invoiceNumber: 'GF-INV-2026-1009',
      gymId: 'gym-test',
      totalMinor: 350_000,
      amountPaidMinor: 0,
      dueDateIso: '2026-11-30',
      createdAtIso: '2026-11-25',
      status: 'OVERDUE',
    };

    // Paying on 2026-11-29 (before 2026-11-30 endDate) preserves 2026-11-30 anchor -> 2026-12-30
    const earlyPay = computeSaasPaymentTransition({
      paymentId: 'spay-early',
      newInvoiceId: 'sinv-unused',
      newInvoiceNumber: 'GF-INV-2026-1010',
      gymId: 'gym-test',
      amountMinor: 350_000,
      paymentMethod: 'UPI',
      paymentDateIso: '2026-11-29',
      transactionReference: 'UPI-EARLY-1',
      notes: 'Early settlement',
      idempotencyKey: 'idem-early',
      createdAtIsoTimestamp: '2026-11-29T10:00:00.000Z',
      todayIso: '2026-12-05',
      recordedBy: { userId: 'admin-1', name: 'Admin', email: 'admin@gymflow.io' },
      targetInvoice: openInv,
      subscription: sub,
    });
    assert.equal(earlyPay.settledFullInvoice, true);
    assert.equal(earlyPay.updatedSubscription?.endDateIso, '2026-12-30');

    // Paying on 2026-12-05 (after 2026-11-30 endDate) anchors from payment date -> 2027-01-05
    const latePay = computeSaasPaymentTransition({
      paymentId: 'spay-late',
      newInvoiceId: 'sinv-unused',
      newInvoiceNumber: 'GF-INV-2026-1011',
      gymId: 'gym-test',
      amountMinor: 350_000,
      paymentMethod: 'UPI',
      paymentDateIso: '2026-12-05',
      transactionReference: 'UPI-LATE-1',
      notes: 'Late settlement',
      idempotencyKey: 'idem-late',
      createdAtIsoTimestamp: '2026-12-05T10:00:00.000Z',
      todayIso: '2026-12-05',
      recordedBy: { userId: 'admin-1', name: 'Admin', email: 'admin@gymflow.io' },
      targetInvoice: openInv,
      subscription: sub,
    });
    assert.equal(latePay.settledFullInvoice, true);
    assert.equal(latePay.updatedSubscription?.endDateIso, '2027-01-05');
  });
});

describe('Part 3 — Month Filtering, Safe CSV Export, PDF Payload, WhatsApp Share, and Financial Reconciliation', () => {
  it('filters All Invoices by invoice creation date and All Payments by actual payment timestamp/date', () => {
    const invCreatedNovDueDec: SaasInvoiceRecord & { paidDateIso: string | null } = {
      id: 'sinv-cross-month',
      invoiceNumber: 'GF-INV-2026-2001',
      gymId: 'gym-test',
      totalMinor: 149_900,
      amountPaidMinor: 149_900,
      createdAtIso: '2026-11-28',
      dueDateIso: '2026-12-05',
      paidDateIso: '2026-12-03',
      status: 'PAID',
    };

    const payInDec: SaasPaymentRecord & {
      gymName: string;
      planName: string;
      billingInterval: 'MONTHLY';
    } = {
      id: 'spay-dec',
      gymId: 'gym-test',
      subscriptionId: 'sub-test',
      gymName: 'Apex Test Gym',
      planName: 'Growth',
      billingInterval: 'MONTHLY',
      invoiceId: 'sinv-cross-month',
      amountMinor: 149_900,
      refundAmountMinor: 0,
      paymentDateIso: '2026-12-03',
      createdAt: '2026-12-03T10:30:00.000Z',
      category: 'RECURRING',
      status: 'SUCCESS',
      verificationStatus: 'VERIFIED',
    };

    // Invoice created in Nov 2026 must match 2026-11, NOT 2026-12 (even though due/paid in Dec)
    assert.equal(
      doesSaasInvoiceMatchMonthForDirectory(
        invCreatedNovDueDec,
        [payInDec],
        '2026-11',
        'ALL',
        DEFAULT_GYM_TIMEZONE
      ),
      true
    );
    assert.equal(
      doesSaasInvoiceMatchMonthForDirectory(
        invCreatedNovDueDec,
        [payInDec],
        '2026-12',
        'ALL',
        DEFAULT_GYM_TIMEZONE
      ),
      false
    );

    // Payment received in Dec 2026 must match 2026-12, NOT 2026-11
    const decPayments = filterAndSortSaasTransactions({
      payments: [payInDec],
      search: '',
      statusFilter: 'ALL',
      selectedMonthYm: '2026-12',
      sortOrder: 'newest',
      timezone: DEFAULT_GYM_TIMEZONE,
    });
    assert.equal(decPayments.length, 1);

    const novPayments = filterAndSortSaasTransactions({
      payments: [payInDec],
      search: '',
      statusFilter: 'ALL',
      selectedMonthYm: '2026-11',
      sortOrder: 'newest',
      timezone: DEFAULT_GYM_TIMEZONE,
    });
    assert.equal(novPayments.length, 0);
  });

  it('builds safe PDF payloads and honest WhatsApp share links with zero fake public URLs', () => {
    assert.equal(normalizePhoneForWhatsApp('9876543210'), '919876543210');
    assert.equal(normalizePhoneForWhatsApp('+91 98765-43210'), '919876543210');
    assert.equal(normalizePhoneForWhatsApp('12345'), null);

    const shareable = {
      id: 'sinv-1',
      invoiceNumber: 'GF-INV-2026-1001',
      gymId: 'gym-meridian',
      gymName: 'Meridian Strength',
      ownerName: 'Vikram Rao',
      ownerPhone: '+91 98450 11220',
      planName: 'Enterprise',
      billingInterval: 'YEARLY' as const,
      totalMinor: 9_600_000,
      amountPaidMinor: 9_600_000,
      balanceDueMinor: 0,
      createdAtIso: '2026-10-01',
      dueDateIso: '2026-10-01',
      paidDateIso: '2026-10-01',
      isOverdue: false,
      status: 'PAID' as const,
      displayStatus: 'PAID' as const,
    };

    const pdfPayload = buildSaasInvoicePdfPayload({
      invoice: shareable,
      linkedPayments: [],
    });
    assert.equal(pdfPayload.invoiceNumber, 'GF-INV-2026-1001');
    assert.equal(pdfPayload.status, 'Paid');
    assert.equal(pdfPayload.balanceDueMinor, 0);

    const share = buildSaasInvoiceWhatsAppShare({ invoice: shareable });
    assert.equal(share.recipientDigits, '919845011220');
    assert.equal(share.hasSecureShareUrl, false);
    assert.ok(share.whatsappUrl.startsWith('https://wa.me/919845011220?text='));
    assert.ok(share.message.includes('GF-INV-2026-1001'));
    assert.ok(share.message.includes('Meridian Strength'));
    assert.equal(share.message.includes('http://'), false);
    assert.equal(share.message.includes('https://'), false);
  });

  it('neutralizes spreadsheet formula injection in All Invoices and All Payments CSV exports', () => {
    const invoicesCsv = buildSaasInvoicesCsv([
      {
        id: 'sinv-sec',
        invoiceNumber: 'GF-INV-2026-3001',
        gymId: 'gym-sec',
        gymName: '=HYPERLINK("http://evil.example","Click")',
        planName: '+Pro',
        billingInterval: 'MONTHLY',
        totalMinor: 249_900,
        amountPaidMinor: 0,
        balanceDueMinor: 249_900,
        createdAtIso: '2026-12-01',
        dueDateIso: '2026-12-08',
        paidDateIso: null,
        isOverdue: false,
        status: 'UNPAID',
        displayStatus: 'PENDING',
      },
    ]);
    assert.ok(invoicesCsv.includes("'=HYPERLINK"));
    assert.ok(invoicesCsv.includes("'+Pro"));
    assert.equal(invoicesCsv.includes('apiKey'), false);

    const paymentsCsv = buildSaasPaymentsCsv([
      {
        id: 'spay-sec',
        gymId: 'gym-sec',
        subscriptionId: 'sub-sec',
        gymName: '@SUM(A1:A5)',
        invoiceId: 'sinv-sec',
        invoiceNumber: 'GF-INV-2026-3001',
        planName: 'Pro',
        billingInterval: 'MONTHLY',
        amountMinor: 249_900,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-02',
        paymentMethod: 'UPI',
        transactionReference: '-CMD|calc',
        category: 'RECURRING',
        status: 'PENDING',
        verificationStatus: 'PENDING_VERIFICATION',
      },
    ]);
    assert.ok(paymentsCsv.includes("'@SUM(A1:A5)"));
    assert.ok(paymentsCsv.includes("'-CMD|calc"));
    assert.ok(paymentsCsv.includes('Pending Verification'));
  });

  it('verifies exact financial formulas and explains the historical ₹2,000 gap without fake records', () => {
    const gyms: GymRecord[] = [
      { ...sampleGym, id: 'gym-meridian', name: 'Meridian', status: 'ACTIVE' },
      { ...sampleGym, id: 'gym-foundry', name: 'Foundry', status: 'ACTIVE' },
      { ...sampleGym, id: 'gym-pulse', name: 'Pulse', status: 'CANCELLED' },
      { ...sampleGym, id: 'gym-apex', name: 'Apex', status: 'SUSPENDED' },
    ];
    const subscriptions: SaasSubscription[] = [
      {
        id: 'sub-1',
        gymId: 'gym-meridian',
        planName: 'Enterprise',
        billingInterval: 'YEARLY',
        priceMinor: 9_600_000,
        startDateIso: '2026-01-01',
        endDateIso: '2027-01-01',
        status: 'ACTIVE',
      },
      {
        id: 'sub-2',
        gymId: 'gym-foundry',
        planName: 'Growth',
        billingInterval: 'QUARTERLY',
        priceMinor: 1_500_000,
        startDateIso: '2026-10-01',
        endDateIso: '2027-01-01',
        status: 'ACTIVE',
      },
      {
        id: 'sub-3',
        gymId: 'gym-pulse',
        planName: 'Starter',
        billingInterval: 'MONTHLY',
        priceMinor: 350_000,
        startDateIso: '2026-09-01',
        endDateIso: '2026-10-01',
        status: 'CANCELLED',
      },
      {
        id: 'sub-4',
        gymId: 'gym-apex',
        planName: 'Starter',
        billingInterval: 'MONTHLY',
        priceMinor: 350_000,
        startDateIso: '2026-11-01',
        endDateIso: '2026-11-30',
        status: 'PAST_DUE',
      },
    ];
    const invoices: SaasInvoiceRecord[] = [
      {
        id: 'sinv-1',
        gymId: 'gym-meridian',
        totalMinor: 9_600_000,
        amountPaidMinor: 9_600_000,
        dueDateIso: '2026-10-01',
        status: 'PAID',
      },
      {
        id: 'sinv-2',
        gymId: 'gym-foundry',
        totalMinor: 1_500_000,
        amountPaidMinor: 1_500_000,
        dueDateIso: '2026-11-01',
        status: 'PAID',
      },
      {
        id: 'sinv-3',
        gymId: 'gym-apex',
        totalMinor: 350_000,
        amountPaidMinor: 0,
        dueDateIso: '2026-11-30',
        status: 'OVERDUE',
      },
    ];
    const payments: SaasPaymentRecord[] = [
      {
        id: 'spay-1',
        gymId: 'gym-meridian',
        subscriptionId: 'sub-1',
        invoiceId: 'sinv-1',
        amountMinor: 9_600_000,
        refundAmountMinor: 0,
        paymentDateIso: '2026-10-01',
        category: 'RECURRING',
        status: 'SUCCESS',
      },
      {
        id: 'spay-2',
        gymId: 'gym-meridian',
        subscriptionId: 'sub-1',
        invoiceId: null,
        amountMinor: 1_200_000,
        refundAmountMinor: 0,
        paymentDateIso: '2026-10-01',
        category: 'ONE_TIME',
        status: 'SUCCESS',
      },
      {
        id: 'spay-3',
        gymId: 'gym-foundry',
        subscriptionId: 'sub-2',
        invoiceId: 'sinv-2',
        amountMinor: 1_500_000,
        refundAmountMinor: 0,
        paymentDateIso: '2026-11-01',
        category: 'RECURRING',
        status: 'SUCCESS',
      },
      {
        id: 'spay-4',
        gymId: 'gym-pulse',
        subscriptionId: 'sub-3',
        invoiceId: null,
        amountMinor: 350_000,
        refundAmountMinor: 150_000,
        paymentDateIso: '2026-09-01',
        category: 'RECURRING',
        status: 'PARTIALLY_REFUNDED',
      },
      // Pending unverified payment MUST NOT count toward collected totals
      {
        id: 'spay-pending',
        gymId: 'gym-apex',
        subscriptionId: 'sub-4',
        invoiceId: 'sinv-3',
        amountMinor: 350_000,
        refundAmountMinor: 0,
        paymentDateIso: '2026-12-05',
        category: 'RECURRING',
        status: 'PENDING',
        verificationStatus: 'PENDING_VERIFICATION',
      },
    ];

    const metrics = calculatePlatformSaasMetrics({
      gyms,
      members: [],
      memberships: [],
      subscriptions,
      saasPayments: payments,
      saasInvoices: invoices,
      platformTodayIso: '2026-12-05',
    });

    // MRR = 96,000/12 (8,000) + 15,000/3 (5,000) = ₹13,000 = 1,300,000 minor
    assert.equal(metrics.mrrMinor, 1_300_000);
    assert.equal(metrics.arrMinor, metrics.mrrMinor * 12);
    assert.equal(metrics.cashCollectedMinor, 12_650_000); // ₹1,26,500
    assert.equal(metrics.refundsMinor, 150_000); // ₹1,500
    assert.equal(metrics.netRevenueMinor, 12_500_000); // ₹1,25,000
    assert.equal(metrics.oneTimeRevenueMinor, 1_200_000); // ₹12,000
    assert.equal(metrics.recurringRevenueMinor, 11_300_000); // ₹1,13,000
    assert.equal(metrics.outstandingInvoicesMinor, 350_000); // ₹3,500

    // Paid invoices total = ₹96,000 + ₹15,000 = ₹1,11,000 (11,100,000 minor)
    const paidInvoicesTotalMinor = invoices
      .filter((i) => i.status === 'PAID')
      .reduce((acc, i) => acc + i.amountPaidMinor, 0);
    assert.equal(paidInvoicesTotalMinor, 11_100_000);

    // Unlinked recurring payment net (spay-4 on gym-pulse) = ₹3,500 - ₹1,500 = ₹2,000 (200,000 minor)
    const unlinkedRecurringNetMinor = payments
      .filter(
        (p) =>
          p.category === 'RECURRING' &&
          !p.invoiceId &&
          p.status !== 'PENDING' &&
          p.status !== 'FAILED'
      )
      .reduce((acc, p) => acc + (p.amountMinor - p.refundAmountMinor), 0);
    assert.equal(unlinkedRecurringNetMinor, 200_000);
    assert.equal(
      paidInvoicesTotalMinor + unlinkedRecurringNetMinor,
      metrics.recurringRevenueMinor
    );

    const periodTotals = calculatePlatformSaasBillingTotals({
      saasPayments: payments,
      selectedMonthYm: null,
      timezone: DEFAULT_GYM_TIMEZONE,
    });
    assert.equal(periodTotals.netCashMinor, 12_500_000);
    assert.equal(periodTotals.recurringCollectedNetMinor, 11_300_000);
  });
});
