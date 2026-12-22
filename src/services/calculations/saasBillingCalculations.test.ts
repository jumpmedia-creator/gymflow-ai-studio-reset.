import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  SaasInvoiceRecord,
  SaasPaymentRecord,
  SaasSubscription,
} from '../../types/saas';
import {
  formatDisplayDate,
  formatDisplayDateTime,
} from './dateCalculations';
import {
  BILLING_PREVIEW_LIMIT,
  TRIAL_DURATION_DAYS,
  calculatePlanChangeQuote,
  calculatePlanMrrMinor,
  calculatePlatformSaasBillingTotals,
  computeSaasPaymentTransition,
  deriveSaasInvoiceDisplayStatus,
  doesSaasInvoiceMatchMonth,
  doesSaasInvoiceMatchMonthForDirectory,
  doesSaasPaymentMatchMonth,
  evaluateSaasPaymentEligibility,
  evaluateTenantReactivationEligibility,
  extractTransactionYearMonth,
  filterAndSortSaasTransactions,
  formatBillingMonthLabel,
  formatBillingMonthShortLabel,
  formatPlanWithCycle,
  reconcileSaasInvoices,
  resolveTenantBillingDisplay,
  sortSaasInvoicesByDate,
  sortSaasPaymentsByDate,
  validateSaasPaymentInput,
} from './saasBillingCalculations.ts';
import { createDefaultSaasPlans } from '../entitlements/entitlementService.ts';
import {
  getPlatformSectionLabel,
  sanitizePlatformReturnPath,
} from '../../utils/tenantInspection.ts';

describe('Centralized Super Admin Date & Plan Formatting', () => {
  it('formats YYYY-MM-DD and ISO timestamps as DD MMM YYYY without timezone shifts', () => {
    assert.equal(formatDisplayDate('2026-11-29'), '29 Nov 2026');
    assert.equal(formatDisplayDate('2026-06-22'), '22 Jun 2026');
    assert.equal(formatDisplayDate('2026-11-24'), '24 Nov 2026');
    assert.equal(formatDisplayDate('2026-01-05'), '5 Jan 2026');
    // Midnight UTC ISO string must NOT shift backward in negative-offset timezones
    assert.equal(formatDisplayDate('2026-11-24T00:00:00.000Z'), '24 Nov 2026');
    assert.equal(formatDisplayDate(null), '—');
    assert.equal(formatDisplayDate(undefined, 'Not set'), 'Not set');
    assert.equal(formatDisplayDate('not-a-date', '—'), '—');
  });

  it('formats audit timestamps as human-readable date and time without seconds or timezone suffix', () => {
    const formatted = formatDisplayDateTime('2026-11-29T10:45:32.000Z', 'Asia/Kolkata');
    assert.match(formatted, /^29 Nov 2026, 4:15 PM$/i);
    assert.equal(formatDisplayDateTime(null), '—');
  });

  it('formats plan & cycle cleanly without duplicate parenthetical labels', () => {
    assert.equal(
      formatPlanWithCycle('GymFlow Growth (Quarterly)', 'QUARTERLY'),
      'Growth · Quarterly'
    );
    assert.equal(
      formatPlanWithCycle('GymFlow Scale (Yearly)', 'YEARLY'),
      'Scale · Yearly'
    );
    assert.equal(
      formatPlanWithCycle('GymFlow Starter (Monthly)', 'MONTHLY'),
      'Starter · Monthly'
    );
  });
});

describe('7-Day Billing Window Eligibility & Invoice Display Status', () => {
  const baseSub = (
    endDateIso: string,
    status: SaasSubscription['status'] = 'ACTIVE'
  ): SaasSubscription => ({
    id: 'sub-test',
    gymId: 'gym-test',
    planName: 'GymFlow Growth (Monthly)',
    billingInterval: 'MONTHLY',
    priceMinor: 500_000,
    status,
    startDateIso: '2026-10-29',
    endDateIso,
  });

  const todayIso = '2026-11-29';

  it('hides Record Payment when more than 7 days remain (15 days, 8 days)', () => {
    const fifteenDays = evaluateSaasPaymentEligibility({
      gymStatus: 'ACTIVE',
      subscription: baseSub('2026-12-14'),
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(fifteenDays.eligible, false);
    assert.equal(fifteenDays.reason, 'NOT_YET_DUE');
    assert.equal(fifteenDays.daysUntilBilling, 15);
    assert.equal(fifteenDays.billingStatus, 'PAID');

    const eightDays = evaluateSaasPaymentEligibility({
      gymStatus: 'ACTIVE',
      subscription: baseSub('2026-12-07'),
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(eightDays.eligible, false);
    assert.equal(eightDays.reason, 'NOT_YET_DUE');
    assert.equal(eightDays.daysUntilBilling, 8);
  });

  it('shows Record Payment when within 7 days (7 days, 3 days), due today (0 days), or overdue (< 0 days)', () => {
    const sevenDays = evaluateSaasPaymentEligibility({
      gymStatus: 'ACTIVE',
      subscription: baseSub('2026-12-06'),
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(sevenDays.eligible, true);
    assert.equal(sevenDays.reason, 'DUE_WITHIN_7_DAYS');
    assert.equal(sevenDays.daysUntilBilling, 7);
    assert.equal(sevenDays.billingStatus, 'DUE_SOON');

    const threeDays = evaluateSaasPaymentEligibility({
      gymStatus: 'ACTIVE',
      subscription: baseSub('2026-12-02'),
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(threeDays.eligible, true);
    assert.equal(threeDays.reason, 'DUE_WITHIN_7_DAYS');
    assert.equal(threeDays.daysUntilBilling, 3);
    assert.equal(threeDays.billingStatus, 'DUE_SOON');

    const dueToday = evaluateSaasPaymentEligibility({
      gymStatus: 'ACTIVE',
      subscription: baseSub('2026-11-29'),
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(dueToday.eligible, true);
    assert.equal(dueToday.reason, 'DUE_TODAY');
    assert.equal(dueToday.daysUntilBilling, 0);
    assert.equal(dueToday.billingStatus, 'DUE_TODAY');

    const overdue = evaluateSaasPaymentEligibility({
      gymStatus: 'ACTIVE',
      subscription: baseSub('2026-11-24', 'PAST_DUE'),
      todayIso,
      outstandingMinor: 500_000,
    });
    assert.equal(overdue.eligible, true);
    assert.equal(overdue.reason, 'OVERDUE');
    assert.equal(overdue.daysUntilBilling, -5);
    assert.equal(overdue.billingStatus, 'OVERDUE');
  });

  it('hides Record Payment for cancelled tenants, missing billing records, and non-overdue suspended tenants', () => {
    const cancelled = evaluateSaasPaymentEligibility({
      gymStatus: 'CANCELLED',
      subscription: baseSub('2026-11-24', 'CANCELLED'),
      todayIso,
      outstandingMinor: 500_000,
    });
    assert.equal(cancelled.eligible, false);
    assert.equal(cancelled.reason, 'CANCELLED');
    assert.equal(cancelled.billingStatus, 'CANCELLED');

    const noSub = evaluateSaasPaymentEligibility({
      gymStatus: 'ACTIVE',
      subscription: null,
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(noSub.eligible, false);
    assert.equal(noSub.reason, 'NO_BILLING_RECORD');

    const suspendedCurrent = evaluateSaasPaymentEligibility({
      gymStatus: 'SUSPENDED',
      subscription: baseSub('2026-12-02', 'ACTIVE'),
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(suspendedCurrent.eligible, false);
    assert.equal(suspendedCurrent.reason, 'SUSPENDED_NOT_ALLOWED');

    const suspendedOverdueDisallowed = evaluateSaasPaymentEligibility({
      gymStatus: 'SUSPENDED',
      subscription: baseSub('2026-11-24', 'PAST_DUE'),
      todayIso,
      outstandingMinor: 350_000,
      allowSuspendedOverdueCollection: false,
    });
    assert.equal(suspendedOverdueDisallowed.eligible, false);
    assert.equal(suspendedOverdueDisallowed.reason, 'SUSPENDED_NOT_ALLOWED');

    // Existing GymFlow rule: overdue suspended tenant with unpaid balance remains collectible
    const suspendedOverdueAllowed = evaluateSaasPaymentEligibility({
      gymStatus: 'SUSPENDED',
      subscription: baseSub('2026-11-24', 'PAST_DUE'),
      todayIso,
      outstandingMinor: 350_000,
      allowSuspendedOverdueCollection: true,
    });
    assert.equal(suspendedOverdueAllowed.eligible, true);
    assert.equal(suspendedOverdueAllowed.reason, 'OVERDUE');
  });

  it('derives accurate invoice display statuses across Paid, Pending, Due Soon, Due Today, Overdue, Partially Paid, Refunded, and Cancelled', () => {
    assert.equal(
      deriveSaasInvoiceDisplayStatus({
        invoiceStatus: 'PAID',
        balanceDueMinor: 0,
        amountPaidMinor: 1500_000,
        dueDateIso: '2026-11-24',
        todayIso,
      }),
      'PAID'
    );
    assert.equal(
      deriveSaasInvoiceDisplayStatus({
        invoiceStatus: 'PAID',
        balanceDueMinor: 0,
        amountPaidMinor: 1500_000,
        dueDateIso: '2026-11-24',
        todayIso,
        hasRefund: true,
      }),
      'REFUNDED'
    );
    assert.equal(
      deriveSaasInvoiceDisplayStatus({
        invoiceStatus: 'PARTIALLY_PAID',
        balanceDueMinor: 200_000,
        amountPaidMinor: 150_000,
        dueDateIso: '2026-11-24',
        todayIso,
      }),
      'PARTIALLY_PAID'
    );
    assert.equal(
      deriveSaasInvoiceDisplayStatus({
        invoiceStatus: 'OVERDUE',
        balanceDueMinor: 350_000,
        amountPaidMinor: 0,
        dueDateIso: '2026-11-24',
        todayIso,
      }),
      'OVERDUE'
    );
    assert.equal(
      deriveSaasInvoiceDisplayStatus({
        invoiceStatus: 'UNPAID',
        balanceDueMinor: 350_000,
        amountPaidMinor: 0,
        dueDateIso: '2026-11-29',
        todayIso,
      }),
      'DUE_TODAY'
    );
    assert.equal(
      deriveSaasInvoiceDisplayStatus({
        invoiceStatus: 'UNPAID',
        balanceDueMinor: 350_000,
        amountPaidMinor: 0,
        dueDateIso: '2026-12-03',
        todayIso,
      }),
      'DUE_SOON'
    );
    assert.equal(
      deriveSaasInvoiceDisplayStatus({
        invoiceStatus: 'UNPAID',
        balanceDueMinor: 350_000,
        amountPaidMinor: 0,
        dueDateIso: '2026-12-20',
        todayIso,
      }),
      'PENDING'
    );
    assert.equal(
      deriveSaasInvoiceDisplayStatus({
        invoiceStatus: 'VOID',
        balanceDueMinor: 0,
        amountPaidMinor: 0,
        dueDateIso: '2026-11-24',
        todayIso,
      }),
      'CANCELLED'
    );
  });
});

describe('Platform SaaS Manual Payment Calculations', () => {
  const admin = {
    userId: 'usr-demo-super-admin',
    name: 'Wazid Admin',
    email: 'wazid999@gmail.com',
  };

  it('validates payment amount, method, date, and overpayment guards', () => {
    const zeroAmt = validateSaasPaymentInput(
      {
        gymId: 'gym-apex',
        amountMinor: 0,
        paymentMethod: 'UPI',
        paymentDateIso: '2026-11-29',
        recordedBy: admin,
      },
      350_000
    );
    assert.equal(zeroAmt.valid, false);

    const overPay = validateSaasPaymentInput(
      {
        gymId: 'gym-apex',
        amountMinor: 500_000,
        paymentMethod: 'UPI',
        paymentDateIso: '2026-11-29',
        recordedBy: admin,
      },
      350_000
    );
    assert.equal(overPay.valid, false);
    assert.match(overPay.error ?? '', /cannot exceed/i);

    const badMethod = validateSaasPaymentInput(
      {
        gymId: 'gym-apex',
        amountMinor: 100_000,
        paymentMethod: 'CRYPTO',
        paymentDateIso: '2026-11-29',
        recordedBy: admin,
      },
      350_000
    );
    assert.equal(badMethod.valid, false);

    const badDate = validateSaasPaymentInput(
      {
        gymId: 'gym-apex',
        amountMinor: 100_000,
        paymentMethod: 'CASH',
        paymentDateIso: '2026-02-30',
        recordedBy: admin,
      },
      350_000
    );
    assert.equal(badDate.valid, false);

    const valid = validateSaasPaymentInput(
      {
        gymId: 'gym-apex',
        amountMinor: 150_000,
        paymentMethod: 'BANK_TRANSFER',
        paymentDateIso: '2026-11-29',
        transactionReference: '  NEFT-123  ',
        notes: '  First installment  ',
        recordedBy: admin,
      },
      350_000
    );
    assert.equal(valid.valid, true);
    assert.equal(valid.normalized?.transactionReference, 'NEFT-123');
    assert.equal(valid.normalized?.notes, 'First installment');
  });

  it('applies partial payment without marking invoice Paid or prematurely advancing subscription', () => {
    const overdueInvoice: SaasInvoiceRecord = {
      id: 'sinv-3',
      gymId: 'gym-apex',
      totalMinor: 350_000,
      amountPaidMinor: 0,
      status: 'OVERDUE',
      dueDateIso: '2026-11-24',
      paidDateIso: null,
    };
    const pastDueSub: SaasSubscription = {
      id: 'sub-apex',
      gymId: 'gym-apex',
      planName: 'GymFlow Starter (Monthly)',
      billingInterval: 'MONTHLY',
      priceMinor: 350_000,
      status: 'PAST_DUE',
      startDateIso: '2026-10-25',
      endDateIso: '2026-11-24',
    };

    const res = computeSaasPaymentTransition({
      paymentId: 'spay-part-1',
      newInvoiceId: 'sinv-unused',
      gymId: 'gym-apex',
      amountMinor: 150_000,
      paymentMethod: 'UPI',
      paymentDateIso: '2026-11-29',
      transactionReference: 'UPI-1',
      notes: 'Partial installment',
      idempotencyKey: 'idem-part-1',
      createdAtIsoTimestamp: '2026-11-29T06:00:00.000Z',
      todayIso: '2026-11-29',
      recordedBy: admin,
      targetInvoice: overdueInvoice,
      subscription: pastDueSub,
    });

    assert.equal(res.settledFullInvoice, false);
    assert.equal(res.createdNewInvoice, false);
    assert.equal(res.updatedInvoice.amountPaidMinor, 150_000);
    assert.equal(res.updatedInvoice.status, 'PARTIALLY_PAID');
    assert.equal(res.updatedInvoice.paidDateIso, null);
    assert.equal(res.remainingInvoiceBalanceMinor, 200_000);
    assert.equal(res.updatedSubscription?.status, 'PAST_DUE');
    assert.equal(res.updatedSubscription?.endDateIso, '2026-11-24');
    assert.equal(res.payment.invoiceId, 'sinv-3');
    assert.equal(res.payment.recordedByName, 'Wazid Admin');
  });

  it('fully settles overdue invoice, clears balance to 0, and advances Next Billing by billing cycle', () => {
    const partialInvoice: SaasInvoiceRecord = {
      id: 'sinv-3',
      gymId: 'gym-apex',
      totalMinor: 350_000,
      amountPaidMinor: 150_000,
      status: 'PARTIALLY_PAID',
      dueDateIso: '2026-11-24',
      paidDateIso: null,
    };
    const pastDueSub: SaasSubscription = {
      id: 'sub-apex',
      gymId: 'gym-apex',
      planName: 'GymFlow Starter (Monthly)',
      billingInterval: 'MONTHLY',
      priceMinor: 350_000,
      status: 'PAST_DUE',
      startDateIso: '2026-10-25',
      endDateIso: '2026-11-24',
    };

    const res = computeSaasPaymentTransition({
      paymentId: 'spay-final-2',
      newInvoiceId: 'sinv-unused',
      gymId: 'gym-apex',
      amountMinor: 200_000,
      paymentMethod: 'BANK_TRANSFER',
      paymentDateIso: '2026-11-29',
      transactionReference: 'NEFT-2',
      notes: 'Final balance settled',
      idempotencyKey: 'idem-final-2',
      createdAtIsoTimestamp: '2026-11-29T06:05:00.000Z',
      todayIso: '2026-11-29',
      recordedBy: admin,
      targetInvoice: partialInvoice,
      subscription: pastDueSub,
    });

    assert.equal(res.settledFullInvoice, true);
    assert.equal(res.updatedInvoice.amountPaidMinor, 350_000);
    assert.equal(res.updatedInvoice.status, 'PAID');
    assert.equal(res.updatedInvoice.paidDateIso, '2026-11-29');
    assert.equal(res.remainingInvoiceBalanceMinor, 0);
    assert.equal(res.updatedSubscription?.status, 'ACTIVE');
    assert.equal(res.updatedSubscription?.endDateIso, '2026-12-29');
  });

  it('advances Next Billing from existing cycle endDateIso when paying within the 7-day renewal window', () => {
    const upcomingSub: SaasSubscription = {
      id: 'sub-renew',
      gymId: 'gym-renew',
      planName: 'GymFlow Starter (Monthly)',
      billingInterval: 'MONTHLY',
      priceMinor: 350_000,
      status: 'ACTIVE',
      startDateIso: '2026-11-04',
      endDateIso: '2026-12-04',
    };

    const res = computeSaasPaymentTransition({
      paymentId: 'spay-renew-1',
      newInvoiceId: 'sinv-renew-1',
      gymId: 'gym-renew',
      amountMinor: 350_000,
      paymentMethod: 'UPI',
      paymentDateIso: '2026-11-29',
      transactionReference: 'UPI-RENEW',
      notes: 'Early renewal within 7-day window',
      idempotencyKey: 'idem-renew-1',
      createdAtIsoTimestamp: '2026-11-29T06:10:00.000Z',
      todayIso: '2026-11-29',
      recordedBy: admin,
      targetInvoice: null,
      subscription: upcomingSub,
    });

    assert.equal(res.settledFullInvoice, true);
    assert.equal(res.updatedInvoice.dueDateIso, '2026-12-04');
    assert.equal(res.updatedInvoice.paidDateIso, '2026-11-29');
    assert.equal(res.updatedSubscription?.status, 'ACTIVE');
    assert.equal(res.updatedSubscription?.endDateIso, '2027-01-04');
  });
});

describe('Payment-First Tenant Reactivation & Action Button Eligibility', () => {
  const todayIso = '2026-11-29';
  const makeSub = (
    endDateIso: string,
    status: SaasSubscription['status']
  ): SaasSubscription => ({
    id: 'sub-elig',
    gymId: 'gym-elig',
    planName: 'GymFlow Starter (Monthly)',
    billingInterval: 'MONTHLY',
    priceMinor: 350_000,
    status,
    startDateIso: '2026-10-29',
    endDateIso,
  });

  it('blocks Reactivate and shows Record Payment when tenant is overdue or has outstanding payment', () => {
    const overdueSub = makeSub('2026-11-24', 'PAST_DUE');
    const pay = evaluateSaasPaymentEligibility({
      gymStatus: 'SUSPENDED',
      subscription: overdueSub,
      todayIso,
      outstandingMinor: 350_000,
    });
    const react = evaluateTenantReactivationEligibility({
      gymStatus: 'SUSPENDED',
      subscription: overdueSub,
      todayIso,
      outstandingMinor: 350_000,
    });
    assert.equal(pay.eligible, true);
    assert.equal(pay.billingStatus, 'OVERDUE');
    assert.equal(react.canReactivate, false);
    assert.equal(react.reason, 'OUTSTANDING_PAYMENT');
    assert.equal(react.errorCode, 'PAYMENT_REQUIRED_FOR_REACTIVATION');

    // Suspended with unpaid open balance even before endDateIso -> payment first, no Reactivate
    const unpaidSub = makeSub('2026-12-10', 'ACTIVE');
    const payUnpaid = evaluateSaasPaymentEligibility({
      gymStatus: 'SUSPENDED',
      subscription: unpaidSub,
      todayIso,
      outstandingMinor: 150_000,
      hasPartialOpenInvoice: true,
    });
    const reactUnpaid = evaluateTenantReactivationEligibility({
      gymStatus: 'SUSPENDED',
      subscription: unpaidSub,
      todayIso,
      outstandingMinor: 150_000,
    });
    assert.equal(payUnpaid.eligible, true);
    assert.equal(payUnpaid.billingStatus, 'PARTIALLY_PAID');
    assert.equal(reactUnpaid.canReactivate, false);
    assert.equal(reactUnpaid.reason, 'OUTSTANDING_PAYMENT');
  });

  it('blocks Reactivate and shows Record Payment for expired unpaid tenants', () => {
    const expiredSub = makeSub('2026-11-20', 'ACTIVE');
    const pay = evaluateSaasPaymentEligibility({
      gymStatus: 'SUSPENDED',
      subscription: expiredSub,
      todayIso,
      outstandingMinor: 0,
    });
    const react = evaluateTenantReactivationEligibility({
      gymStatus: 'SUSPENDED',
      subscription: expiredSub,
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(pay.eligible, true);
    assert.equal(react.canReactivate, false);
    assert.equal(react.reason, 'SUBSCRIPTION_EXPIRED');
    assert.equal(react.errorCode, 'PAYMENT_REQUIRED_FOR_REACTIVATION');
  });

  it('allows Reactivate (and hides Record Payment) for suspended tenants that are fully paid with a valid subscription', () => {
    const validSub = makeSub('2026-12-20', 'ACTIVE');
    const pay = evaluateSaasPaymentEligibility({
      gymStatus: 'SUSPENDED',
      subscription: validSub,
      todayIso,
      outstandingMinor: 0,
    });
    const react = evaluateTenantReactivationEligibility({
      gymStatus: 'SUSPENDED',
      subscription: validSub,
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(pay.eligible, false);
    assert.equal(react.canReactivate, true);
    assert.equal(react.reason, 'ELIGIBLE');
  });

  it('shows Trial status, enables early Record Payment, and blocks unpaid Reactivate on active 7-day trials', () => {
    assert.equal(TRIAL_DURATION_DAYS, 7);
    const trialSub = makeSub('2026-12-06', 'TRIAL');
    const pay = evaluateSaasPaymentEligibility({
      gymStatus: 'TRIAL',
      subscription: trialSub,
      todayIso,
      outstandingMinor: 0,
    });
    const react = evaluateTenantReactivationEligibility({
      gymStatus: 'TRIAL',
      subscription: trialSub,
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(pay.eligible, true);
    assert.equal(pay.reason, 'TRIAL_ACTIVE');
    assert.equal(pay.billingStatus, 'TRIAL');
    assert.equal(react.canReactivate, false);
    assert.equal(react.reason, 'TRIAL_ACTIVE');
    assert.equal(react.errorCode, 'PAYMENT_REQUIRED_FOR_REACTIVATION');
  });

  it('shows Record Payment and strictly blocks Reactivate for expired unpaid trials and suspended unpaid trials', () => {
    const expiredTrialSub = makeSub('2026-11-28', 'TRIAL');
    const payExpired = evaluateSaasPaymentEligibility({
      gymStatus: 'TRIAL',
      subscription: expiredTrialSub,
      todayIso,
      outstandingMinor: 0,
    });
    const reactExpired = evaluateTenantReactivationEligibility({
      gymStatus: 'TRIAL',
      subscription: expiredTrialSub,
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(payExpired.eligible, true);
    assert.equal(payExpired.reason, 'TRIAL_EXPIRED');
    assert.equal(payExpired.billingStatus, 'TRIAL_EXPIRED');
    assert.equal(reactExpired.canReactivate, false);
    assert.equal(reactExpired.reason, 'TRIAL_EXPIRED_UNPAID');
    assert.equal(reactExpired.errorCode, 'PAYMENT_REQUIRED_FOR_REACTIVATION');

    // Suspended trial without payment must NEVER be reactivatable
    const reactSuspendedTrial = evaluateTenantReactivationEligibility({
      gymStatus: 'SUSPENDED',
      subscription: makeSub('2026-12-06', 'TRIAL'),
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(reactSuspendedTrial.canReactivate, false);
    assert.equal(reactSuspendedTrial.errorCode, 'PAYMENT_REQUIRED_FOR_REACTIVATION');
  });

  it('handles partial vs full payment transitions when converting an expired unpaid trial to paid ACTIVE', () => {
    const expiredTrialSub: SaasSubscription = {
      id: 'sub-trial-conv',
      gymId: 'gym-trial-conv',
      planName: 'GymFlow Growth (Monthly)',
      billingInterval: 'MONTHLY',
      priceMinor: 450_000,
      status: 'TRIAL',
      startDateIso: '2026-11-20',
      endDateIso: '2026-11-27',
    };
    const admin = { userId: 'usr-sa', name: 'Super Admin', email: 'admin@gymflow.io' };

    // Partial payment on expired trial creates PARTIALLY_PAID invoice for full priceMinor and keeps subscription in TRIAL
    const partialRes = computeSaasPaymentTransition({
      paymentId: 'spay-trial-1',
      newInvoiceId: 'sinv-trial-1',
      gymId: 'gym-trial-conv',
      amountMinor: 200_000,
      paymentMethod: 'UPI',
      paymentDateIso: '2026-11-29',
      transactionReference: 'UTR-TRIAL-1',
      notes: 'Partial trial conversion payment',
      idempotencyKey: 'idem-trial-1',
      createdAtIsoTimestamp: '2026-11-29T08:00:00.000Z',
      todayIso,
      recordedBy: admin,
      targetInvoice: null,
      subscription: expiredTrialSub,
    });
    assert.equal(partialRes.settledFullInvoice, false);
    assert.equal(partialRes.updatedInvoice.totalMinor, 450_000);
    assert.equal(partialRes.updatedInvoice.amountPaidMinor, 200_000);
    assert.equal(partialRes.updatedInvoice.status, 'PARTIALLY_PAID');
    assert.equal(partialRes.updatedSubscription?.status, 'TRIAL');

    // Paying remaining 250_000 settles invoice & converts subscription from TRIAL -> ACTIVE with full billing cycle
    const finalRes = computeSaasPaymentTransition({
      paymentId: 'spay-trial-2',
      newInvoiceId: 'sinv-trial-2',
      gymId: 'gym-trial-conv',
      amountMinor: 250_000,
      paymentMethod: 'BANK_TRANSFER',
      paymentDateIso: '2026-11-29',
      transactionReference: 'UTR-TRIAL-2',
      notes: 'Final trial conversion payment',
      idempotencyKey: 'idem-trial-2',
      createdAtIsoTimestamp: '2026-11-29T08:05:00.000Z',
      todayIso,
      recordedBy: admin,
      targetInvoice: partialRes.updatedInvoice,
      subscription: partialRes.updatedSubscription,
    });
    assert.equal(finalRes.settledFullInvoice, true);
    assert.equal(finalRes.updatedInvoice.status, 'PAID');
    assert.equal(finalRes.updatedSubscription?.status, 'ACTIVE');
    assert.equal(finalRes.updatedSubscription?.startDateIso, '2026-11-29');
    assert.equal(finalRes.updatedSubscription?.endDateIso, '2026-12-29');
  });

  it('blocks Reactivate and Record Payment for cancelled tenants and hides Reactivate for active paid tenants', () => {
    const cancelledSub = makeSub('2026-12-20', 'CANCELLED');
    const payCancelled = evaluateSaasPaymentEligibility({
      gymStatus: 'CANCELLED',
      subscription: cancelledSub,
      todayIso,
      outstandingMinor: 0,
    });
    const reactCancelled = evaluateTenantReactivationEligibility({
      gymStatus: 'CANCELLED',
      subscription: cancelledSub,
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(payCancelled.eligible, false);
    assert.equal(reactCancelled.canReactivate, false);
    assert.equal(reactCancelled.reason, 'CANCELLED');
    assert.equal(reactCancelled.errorCode, 'TENANT_CANCELLED_CANNOT_REACTIVATE');

    const activePaidSub = makeSub('2026-12-25', 'ACTIVE');
    const reactActive = evaluateTenantReactivationEligibility({
      gymStatus: 'ACTIVE',
      subscription: activePaidSub,
      todayIso,
      outstandingMinor: 0,
    });
    assert.equal(reactActive.canReactivate, false);
    assert.equal(reactActive.reason, 'ALREADY_ACTIVE');
  });
});

describe('Super Admin Monthly Payment Filter & Transaction-Date Revenue Totals', () => {
  const samplePayments: SaasPaymentRecord[] = [
    {
      id: 'spay-jun-rec',
      gymId: 'gym-meridian',
      subscriptionId: 'sub-meridian',
      invoiceId: 'sinv-jun',
      category: 'RECURRING',
      amountMinor: 9_600_000,
      refundAmountMinor: 0,
      status: 'SUCCESS',
      paymentDateIso: '2026-06-25',
      paymentMethod: 'BANK_TRANSFER',
    },
    {
      id: 'spay-jun-ot',
      gymId: 'gym-meridian',
      subscriptionId: null,
      invoiceId: null,
      category: 'ONE_TIME',
      amountMinor: 1_200_000,
      refundAmountMinor: 0,
      status: 'SUCCESS',
      paymentDateIso: '2026-06-30',
      paymentMethod: 'UPI',
    },
    {
      id: 'spay-oct-refunded-in-nov',
      gymId: 'gym-pulse',
      subscriptionId: 'sub-pulse',
      invoiceId: 'sinv-oct',
      category: 'RECURRING',
      amountMinor: 350_000,
      refundAmountMinor: 150_000,
      status: 'PARTIALLY_REFUNDED',
      paymentDateIso: '2026-10-28',
      refundDateIso: '2026-11-27',
      paymentMethod: 'CARD',
    },
    {
      id: 'spay-nov-rec',
      gymId: 'gym-foundry',
      subscriptionId: 'sub-foundry',
      invoiceId: 'sinv-nov',
      category: 'RECURRING',
      amountMinor: 1_500_000,
      refundAmountMinor: 0,
      status: 'SUCCESS',
      paymentDateIso: '2026-11-20',
      paymentMethod: 'UPI',
    },
    {
      id: 'spay-nov-pending',
      gymId: 'gym-apex',
      subscriptionId: 'sub-apex',
      invoiceId: 'sinv-unpaid',
      category: 'RECURRING',
      amountMinor: 350_000,
      refundAmountMinor: 0,
      status: 'PENDING',
      paymentDateIso: '2026-11-25',
      paymentMethod: 'UPI',
    },
    {
      id: 'spay-nov-failed',
      gymId: 'gym-apex',
      subscriptionId: 'sub-apex',
      invoiceId: 'sinv-unpaid',
      category: 'RECURRING',
      amountMinor: 350_000,
      refundAmountMinor: 0,
      status: 'FAILED',
      paymentDateIso: '2026-11-26',
      paymentMethod: 'CARD',
    },
  ];

  it('extracts transaction YYYY-MM accurately across ISO dates and UTC timestamps in Asia/Kolkata', () => {
    assert.equal(extractTransactionYearMonth('2026-11-20'), '2026-11');
    assert.equal(extractTransactionYearMonth('2026-11'), '2026-11');
    // 2026-11-30T20:00:00Z is 2026-12-01T01:30:00+05:30 in Asia/Kolkata
    assert.equal(
      extractTransactionYearMonth('2026-11-30T20:00:00Z', 'Asia/Kolkata'),
      '2026-12'
    );
    assert.equal(
      extractTransactionYearMonth('2026-11-30T20:00:00Z', 'UTC'),
      '2026-11'
    );
    assert.equal(formatBillingMonthLabel(null), 'All Time');
    assert.equal(formatBillingMonthLabel('2026-11'), 'November 2026');
    assert.equal(formatBillingMonthShortLabel('2026-11'), 'Nov 2026');
  });

  it('computes exact All Time totals and excludes PENDING/FAILED payments and duplicate IDs', () => {
    const duplicated = [...samplePayments, samplePayments[0]];
    const allTime = calculatePlatformSaasBillingTotals({
      saasPayments: duplicated,
      selectedMonthYm: null,
    });
    assert.equal(allTime.cashCollectedGrossMinor, 12_650_000);
    assert.equal(allTime.refundsIssuedMinor, 150_000);
    assert.equal(allTime.recurringCollectedNetMinor, 11_300_000);
    assert.equal(allTime.oneTimeRevenueMinor, 1_200_000);
    assert.equal(allTime.netCashMinor, 12_500_000);
    assert.equal(allTime.paymentCount, 4);
    assert.equal(allTime.refundCount, 1);
  });

  it('attributes payments to paymentDateIso and cross-month refunds strictly to refundDateIso', () => {
    const jun = calculatePlatformSaasBillingTotals({
      saasPayments: samplePayments,
      selectedMonthYm: '2026-06',
    });
    assert.equal(jun.cashCollectedGrossMinor, 10_800_000);
    assert.equal(jun.recurringCollectedNetMinor, 9_600_000);
    assert.equal(jun.oneTimeRevenueMinor, 1_200_000);
    assert.equal(jun.refundsIssuedMinor, 0);
    assert.equal(jun.netCashMinor, 10_800_000);

    // October collected ₹3,500; its ₹1,500 refund happened in November so Oct refunds = ₹0
    const oct = calculatePlatformSaasBillingTotals({
      saasPayments: samplePayments,
      selectedMonthYm: '2026-10',
    });
    assert.equal(oct.cashCollectedGrossMinor, 350_000);
    assert.equal(oct.recurringCollectedNetMinor, 350_000);
    assert.equal(oct.oneTimeRevenueMinor, 0);
    assert.equal(oct.refundsIssuedMinor, 0);
    assert.equal(oct.netCashMinor, 350_000);

    // November collected ₹15,000 and issued ₹1,500 refund from the Oct payment
    const nov = calculatePlatformSaasBillingTotals({
      saasPayments: samplePayments,
      selectedMonthYm: '2026-11',
    });
    assert.equal(nov.cashCollectedGrossMinor, 1_500_000);
    assert.equal(nov.refundsIssuedMinor, 150_000);
    assert.equal(nov.recurringCollectedNetMinor, 1_350_000);
    assert.equal(nov.oneTimeRevenueMinor, 0);
    assert.equal(nov.netCashMinor, 1_350_000);

    // Empty month returns zero across all figures
    const dec = calculatePlatformSaasBillingTotals({
      saasPayments: samplePayments,
      selectedMonthYm: '2026-12',
    });
    assert.equal(dec.cashCollectedGrossMinor, 0);
    assert.equal(dec.recurringCollectedNetMinor, 0);
    assert.equal(dec.oneTimeRevenueMinor, 0);
    assert.equal(dec.refundsIssuedMinor, 0);
    assert.equal(dec.netCashMinor, 0);

    // Monthly totals sum cleanly to All Time totals (zero double counting)
    assert.equal(
      jun.cashCollectedGrossMinor +
        oct.cashCollectedGrossMinor +
        nov.cashCollectedGrossMinor,
      12_650_000
    );
    assert.equal(
      jun.refundsIssuedMinor + oct.refundsIssuedMinor + nov.refundsIssuedMinor,
      150_000
    );
    assert.equal(
      jun.recurringCollectedNetMinor +
        oct.recurringCollectedNetMinor +
        nov.recurringCollectedNetMinor,
      11_300_000
    );
  });

  it('filters payment & invoice rows by actual transaction dates and never substitutes dueDateIso', () => {
    const unpaidNovDueInvoice: SaasInvoiceRecord = {
      id: 'sinv-unpaid-due-nov',
      gymId: 'gym-apex',
      totalMinor: 350_000,
      amountPaidMinor: 0,
      status: 'OVERDUE',
      dueDateIso: '2026-11-27',
      paidDateIso: null,
    };
    const paidJunDueJulInvoice: SaasInvoiceRecord = {
      id: 'sinv-jun',
      gymId: 'gym-meridian',
      totalMinor: 9_600_000,
      amountPaidMinor: 9_600_000,
      status: 'PAID',
      dueDateIso: '2026-07-02',
      paidDateIso: '2026-06-25',
    };

    // All Time includes unpaid invoices
    assert.equal(
      doesSaasInvoiceMatchMonth(unpaidNovDueInvoice, samplePayments, null, 'ALL'),
      true
    );
    // Selected month Nov 2026 must NOT match unpaid invoice based on dueDateIso
    assert.equal(
      doesSaasInvoiceMatchMonth(unpaidNovDueInvoice, samplePayments, '2026-11', 'ALL'),
      false
    );
    // Paid invoice matches payment month (Jun 2026), NOT due date month (Jul 2026)
    assert.equal(
      doesSaasInvoiceMatchMonth(paidJunDueJulInvoice, samplePayments, '2026-06', 'ALL'),
      true
    );
    assert.equal(
      doesSaasInvoiceMatchMonth(paidJunDueJulInvoice, samplePayments, '2026-07', 'ALL'),
      false
    );

    // Cross-month refund filter: REFUNDED filter matches Nov (refundDateIso), not Oct (paymentDateIso)
    const crossMonthRefundPayment = samplePayments[2];
    assert.equal(
      doesSaasPaymentMatchMonth(crossMonthRefundPayment, '2026-11', 'REFUNDED'),
      true
    );
    assert.equal(
      doesSaasPaymentMatchMonth(crossMonthRefundPayment, '2026-10', 'REFUNDED'),
      false
    );
    assert.equal(
      doesSaasPaymentMatchMonth(crossMonthRefundPayment, '2026-10', 'ALL'),
      true
    );
    assert.equal(
      doesSaasPaymentMatchMonth(crossMonthRefundPayment, '2026-11', 'ALL'),
      true
    );
  });

  it('enforces strict reconciliation identities even when both recurring and one-time payments have refunds', () => {
    const mixedPayments: SaasPaymentRecord[] = [
      ...samplePayments,
      {
        id: 'spay-one-time-refunded',
        gymId: 'gym-foundry',
        subscriptionId: null,
        invoiceId: null,
        category: 'ONE_TIME',
        amountMinor: 500_000,
        refundAmountMinor: 200_000,
        status: 'PARTIALLY_REFUNDED',
        paymentDateIso: '2026-11-10',
        refundDateIso: '2026-11-15',
        paymentMethod: 'UPI',
      },
    ];

    for (const month of [null, '2026-06', '2026-10', '2026-11', '2026-12']) {
      const totals = calculatePlatformSaasBillingTotals({
        saasPayments: mixedPayments,
        selectedMonthYm: month,
      });
      // Identity 1: Gross Collected = Recurring Gross Collected + One-Time Revenue
      assert.equal(
        totals.cashCollectedGrossMinor,
        totals.recurringGrossCollectedMinor + totals.oneTimeRevenueMinor
      );
      // Identity 2: Net Collected = Gross Collected - Refunds Issued
      assert.equal(
        totals.netCashMinor,
        totals.cashCollectedGrossMinor - totals.refundsIssuedMinor
      );
      // Identity 3: Recurring Net Collected = Recurring Gross - Recurring Refunds
      assert.equal(
        totals.recurringCollectedNetMinor,
        totals.recurringGrossCollectedMinor - totals.recurringRefundsMinor
      );
      // Identity 4: Refunds Issued = Recurring Refunds + One-Time Refunds
      assert.equal(
        totals.refundsIssuedMinor,
        totals.recurringRefundsMinor + totals.oneTimeRefundsMinor
      );
    }

    const novMixed = calculatePlatformSaasBillingTotals({
      saasPayments: mixedPayments,
      selectedMonthYm: '2026-11',
    });
    assert.equal(novMixed.recurringGrossCollectedMinor, 1_500_000);
    assert.equal(novMixed.oneTimeRevenueMinor, 500_000);
    assert.equal(novMixed.cashCollectedGrossMinor, 2_000_000);
    assert.equal(novMixed.recurringRefundsMinor, 150_000);
    assert.equal(novMixed.oneTimeRefundsMinor, 200_000);
    assert.equal(novMixed.refundsIssuedMinor, 350_000);
    assert.equal(novMixed.recurringCollectedNetMinor, 1_350_000);
    assert.equal(novMixed.oneTimeNetRevenueMinor, 300_000);
    assert.equal(novMixed.netCashMinor, 1_650_000);
  });

  it('reconciles invoice balances against associated payments and excludes paid, cancelled, void, and fully refunded invoices from outstanding totals', () => {
    const invoices: SaasInvoiceRecord[] = [
      // Paid invoice
      { id: 'inv-paid', gymId: 'g-active', totalMinor: 9_600_000, amountPaidMinor: 9_600_000, status: 'PAID', dueDateIso: '2026-07-01', paidDateIso: '2026-06-25' },
      // Invoice whose stored amountPaidMinor is stale (0), but has a linked ₹1,500 partial payment -> reconciled balance = ₹2,000
      { id: 'inv-stale-partial', gymId: 'g-suspended', totalMinor: 350_000, amountPaidMinor: 0, status: 'OVERDUE', dueDateIso: '2026-11-20', paidDateIso: null },
      // Duplicate of inv-stale-partial -> must be deduplicated
      { id: 'inv-stale-partial', gymId: 'g-suspended', totalMinor: 350_000, amountPaidMinor: 0, status: 'OVERDUE', dueDateIso: '2026-11-20', paidDateIso: null },
      // VOID invoice -> excluded
      { id: 'inv-void', gymId: 'g-active', totalMinor: 400_000, amountPaidMinor: 0, status: 'VOID', dueDateIso: '2026-11-15', paidDateIso: null },
      // Cancelled tenant invoice -> excluded
      { id: 'inv-cancelled-gym', gymId: 'g-cancelled', totalMinor: 350_000, amountPaidMinor: 0, status: 'OVERDUE', dueDateIso: '2026-11-15', paidDateIso: null },
      // Fully refunded invoice -> excluded even if stored amountPaidMinor was zeroed
      { id: 'inv-fully-refunded', gymId: 'g-active', totalMinor: 500_000, amountPaidMinor: 0, status: 'UNPAID', dueDateIso: '2026-11-18', paidDateIso: null },
    ];
    const payments: SaasPaymentRecord[] = [
      { id: 'p-paid', gymId: 'g-active', subscriptionId: 's1', invoiceId: 'inv-paid', category: 'RECURRING', amountMinor: 9_600_000, refundAmountMinor: 0, status: 'SUCCESS', paymentDateIso: '2026-06-25' },
      { id: 'p-partial', gymId: 'g-suspended', subscriptionId: 's2', invoiceId: 'inv-stale-partial', category: 'RECURRING', amountMinor: 150_000, refundAmountMinor: 0, status: 'SUCCESS', paymentDateIso: '2026-11-22' },
      // Duplicate payment ID must not double-credit inv-stale-partial
      { id: 'p-partial', gymId: 'g-suspended', subscriptionId: 's2', invoiceId: 'inv-stale-partial', category: 'RECURRING', amountMinor: 150_000, refundAmountMinor: 0, status: 'SUCCESS', paymentDateIso: '2026-11-22' },
      { id: 'p-full-ref', gymId: 'g-active', subscriptionId: 's1', invoiceId: 'inv-fully-refunded', category: 'RECURRING', amountMinor: 500_000, refundAmountMinor: 500_000, status: 'REFUNDED', paymentDateIso: '2026-11-18', refundDateIso: '2026-11-21' },
      // Unlinked recurring refund on g-suspended must NOT contaminate inv-stale-partial
      { id: 'p-unlinked-ref', gymId: 'g-suspended', subscriptionId: 's2', invoiceId: null, category: 'RECURRING', amountMinor: 350_000, refundAmountMinor: 100_000, status: 'PARTIALLY_REFUNDED', paymentDateIso: '2026-10-01', refundDateIso: '2026-10-15' },
    ];

    const reconciled = reconcileSaasInvoices({
      saasInvoices: invoices,
      saasPayments: payments,
      gyms: [
        { id: 'g-active', status: 'ACTIVE' },
        { id: 'g-suspended', status: 'SUSPENDED' },
        { id: 'g-cancelled', status: 'CANCELLED' },
      ],
      subscriptions: [
        { gymId: 'g-active', status: 'ACTIVE' },
        { gymId: 'g-suspended', status: 'PAST_DUE' },
        { gymId: 'g-cancelled', status: 'CANCELLED' },
      ],
      todayIso: '2026-12-03',
    });

    assert.equal(reconciled.length, 5); // Deduplicated

    const paid = reconciled.find((i) => i.id === 'inv-paid')!;
    assert.equal(paid.isOutstanding, false);
    assert.equal(paid.balanceDueMinor, 0);

    const partial = reconciled.find((i) => i.id === 'inv-stale-partial')!;
    assert.equal(partial.amountPaidMinor, 150_000);
    assert.equal(partial.balanceDueMinor, 200_000);
    assert.equal(partial.isOutstanding, true);
    assert.equal(partial.isOverdue, true);
    assert.equal(partial.hasRefund, false); // Unlinked payment did NOT contaminate this invoice

    const voidInv = reconciled.find((i) => i.id === 'inv-void')!;
    assert.equal(voidInv.isOutstanding, false);
    assert.equal(voidInv.balanceDueMinor, 0);

    const cancelledInv = reconciled.find((i) => i.id === 'inv-cancelled-gym')!;
    assert.equal(cancelledInv.isCancelled, true);
    assert.equal(cancelledInv.isOutstanding, false);
    assert.equal(cancelledInv.balanceDueMinor, 0);

    const refundedInv = reconciled.find((i) => i.id === 'inv-fully-refunded')!;
    assert.equal(refundedInv.isFullyRefunded, true);
    assert.equal(refundedInv.isOutstanding, false);
    assert.equal(refundedInv.balanceDueMinor, 0);
    assert.equal(refundedInv.displayStatus, 'REFUNDED');

    const totalOutstanding = reconciled
      .filter((i) => i.isOutstanding)
      .reduce((sum, i) => sum + i.balanceDueMinor, 0);
    assert.equal(totalOutstanding, 200_000);
  });
});

describe('Billing Preview Limit, Directory Sorting & Separate Invoice/Transaction Filtering', () => {
  const dirInvoices: SaasInvoiceRecord[] = [
    {
      id: 'sinv-1',
      gymId: 'gym-meridian',
      totalMinor: 9_600_000,
      amountPaidMinor: 9_600_000,
      status: 'PAID',
      dueDateIso: '2026-07-02',
      paidDateIso: '2026-06-25',
    },
    {
      id: 'sinv-2',
      gymId: 'gym-foundry',
      totalMinor: 1_500_000,
      amountPaidMinor: 1_500_000,
      status: 'PAID',
      dueDateIso: '2026-11-25',
      paidDateIso: '2026-11-20',
    },
    {
      id: 'sinv-3',
      gymId: 'gym-apex',
      totalMinor: 350_000,
      amountPaidMinor: 0,
      status: 'OVERDUE',
      dueDateIso: '2026-11-27',
      paidDateIso: null,
    },
    {
      id: 'sinv-4',
      gymId: 'gym-titan',
      totalMinor: 450_000,
      amountPaidMinor: 0,
      status: 'UNPAID',
      dueDateIso: '2026-12-05',
      paidDateIso: null,
    },
  ];

  const dirPayments = [
    {
      id: 'spay-1',
      gymId: 'gym-meridian',
      gymName: 'Meridian Athletic Club',
      planName: 'Enterprise Yearly',
      subscriptionId: 'sub-meridian',
      invoiceId: 'sinv-1',
      category: 'RECURRING' as const,
      amountMinor: 9_600_000,
      refundAmountMinor: 0,
      status: 'SUCCESS' as const,
      paymentDateIso: '2026-06-25',
      paymentMethod: 'BANK_TRANSFER' as const,
      transactionReference: 'NEFT-882101',
    },
    {
      id: 'spay-2',
      gymId: 'gym-meridian',
      gymName: 'Meridian Athletic Club',
      planName: 'One-Time Setup',
      subscriptionId: null,
      invoiceId: null,
      category: 'ONE_TIME' as const,
      amountMinor: 1_200_000,
      refundAmountMinor: 0,
      status: 'SUCCESS' as const,
      paymentDateIso: '2026-06-30',
      paymentMethod: 'UPI' as const,
      transactionReference: 'UPI-551900',
    },
    {
      id: 'spay-3',
      gymId: 'gym-foundry',
      gymName: 'Iron Foundry Gym',
      planName: 'Growth Quarterly',
      subscriptionId: 'sub-foundry',
      invoiceId: 'sinv-2',
      category: 'RECURRING' as const,
      amountMinor: 1_500_000,
      refundAmountMinor: 0,
      status: 'SUCCESS' as const,
      paymentDateIso: '2026-11-20',
      paymentMethod: 'UPI' as const,
      transactionReference: 'UPI-994120',
    },
    {
      id: 'spay-4',
      gymId: 'gym-pulse',
      gymName: 'Pulse Athletics Studio',
      planName: 'Starter Monthly',
      subscriptionId: 'sub-pulse',
      invoiceId: null,
      category: 'RECURRING' as const,
      amountMinor: 350_000,
      refundAmountMinor: 150_000,
      status: 'PARTIALLY_REFUNDED' as const,
      paymentDateIso: '2026-10-28',
      refundDateIso: '2026-11-27',
      paymentMethod: 'CARD' as const,
      transactionReference: 'CARD-401290',
    },
    {
      id: 'spay-5',
      gymId: 'gym-apex',
      gymName: 'Apex Barbell',
      planName: 'Starter Monthly',
      subscriptionId: 'sub-apex',
      invoiceId: 'sinv-3',
      category: 'RECURRING' as const,
      amountMinor: 350_000,
      refundAmountMinor: 0,
      status: 'FAILED' as const,
      paymentDateIso: '2026-11-28',
      paymentMethod: 'CARD' as const,
      transactionReference: 'CARD-FAIL-99',
    },
  ];

  it('caps preview lists to BILLING_PREVIEW_LIMIT (3) and sorts newest/oldest accurately', () => {
    assert.equal(BILLING_PREVIEW_LIMIT, 3);

    const newestInvoices = sortSaasInvoicesByDate(dirInvoices, 'newest');
    assert.deepEqual(
      newestInvoices.map((i) => i.id),
      ['sinv-4', 'sinv-3', 'sinv-2', 'sinv-1']
    );
    assert.equal(newestInvoices.slice(0, BILLING_PREVIEW_LIMIT).length, 3);

    const oldestInvoices = sortSaasInvoicesByDate(dirInvoices, 'oldest');
    assert.deepEqual(
      oldestInvoices.map((i) => i.id),
      ['sinv-1', 'sinv-2', 'sinv-3', 'sinv-4']
    );

    const newestPayments = sortSaasPaymentsByDate(dirPayments, 'newest');
    assert.deepEqual(
      newestPayments.map((p) => p.id),
      ['spay-5', 'spay-3', 'spay-4', 'spay-2', 'spay-1']
    );
    assert.equal(newestPayments.slice(0, BILLING_PREVIEW_LIMIT).length, 3);
  });

  it('matches directory invoice months by invoice creation date (falling back to dueDateIso for legacy invoices)', () => {
    // Legacy invoice sinv-1 (no createdAtIso, due Jul 2026) falls back to dueDateIso Jul 2026
    assert.equal(
      doesSaasInvoiceMatchMonthForDirectory(dirInvoices[0], dirPayments, '2026-07', 'ALL'),
      true
    );
    assert.equal(
      doesSaasInvoiceMatchMonthForDirectory(dirInvoices[0], dirPayments, '2026-06', 'ALL'),
      false
    );
    // Invoice with explicit createdAtIso matches its creation month
    assert.equal(
      doesSaasInvoiceMatchMonthForDirectory(
        { ...dirInvoices[0], createdAtIso: '2026-06-20' },
        dirPayments,
        '2026-06',
        'ALL'
      ),
      true
    );
    // Unpaid overdue invoice sinv-3 (due Nov 2026) matches Nov 2026
    assert.equal(
      doesSaasInvoiceMatchMonthForDirectory(dirInvoices[2], dirPayments, '2026-11', 'ALL'),
      true
    );
  });

  it('filters and sorts All Transactions by search, status (Paid/Pending/Failed/Refunded), month, and order', () => {
    // Search by reference ID
    const byRef = filterAndSortSaasTransactions({
      payments: dirPayments,
      search: 'NEFT-882101',
      statusFilter: 'ALL',
      selectedMonthYm: null,
      sortOrder: 'newest',
    });
    assert.deepEqual(byRef.map((p) => p.id), ['spay-1']);

    // Search by invoice number
    const byInv = filterAndSortSaasTransactions({
      payments: dirPayments,
      search: 'SINV-2',
      statusFilter: 'ALL',
      selectedMonthYm: null,
      sortOrder: 'newest',
    });
    assert.deepEqual(byInv.map((p) => p.id), ['spay-3']);

    // Filter FAILED in Nov 2026
    const failedNov = filterAndSortSaasTransactions({
      payments: dirPayments,
      search: '',
      statusFilter: 'FAILED',
      selectedMonthYm: '2026-11',
      sortOrder: 'newest',
    });
    assert.deepEqual(failedNov.map((p) => p.id), ['spay-5']);

    // Filter REFUNDED in Nov 2026 matches spay-4 by refundDateIso (Nov 27), not Oct 28
    const refundedNov = filterAndSortSaasTransactions({
      payments: dirPayments,
      search: '',
      statusFilter: 'REFUNDED',
      selectedMonthYm: '2026-11',
      sortOrder: 'newest',
    });
    assert.deepEqual(refundedNov.map((p) => p.id), ['spay-4']);

    const refundedOct = filterAndSortSaasTransactions({
      payments: dirPayments,
      search: '',
      statusFilter: 'REFUNDED',
      selectedMonthYm: '2026-10',
      sortOrder: 'newest',
    });
    assert.equal(refundedOct.length, 0);

    // Sort oldest returns spay-1 first
    const allOldest = filterAndSortSaasTransactions({
      payments: dirPayments,
      search: '',
      statusFilter: 'ALL',
      selectedMonthYm: null,
      sortOrder: 'oldest',
    });
    assert.equal(allOldest[0].id, 'spay-1');
    assert.equal(allOldest[allOldest.length - 1].id, 'spay-5');
  });

  it('allowlists /platform/revenue/invoices and /platform/revenue/transactions as safe inspection return paths', () => {
    assert.equal(
      sanitizePlatformReturnPath('/platform/revenue/invoices'),
      '/platform/revenue/invoices'
    );
    assert.equal(
      sanitizePlatformReturnPath('/platform/revenue/transactions'),
      '/platform/revenue/transactions'
    );
    assert.equal(
      getPlatformSectionLabel('/platform/revenue/invoices'),
      'All Invoices'
    );
    assert.equal(
      getPlatformSectionLabel('/platform/revenue/transactions'),
      'All Payments'
    );
  });
});

describe('Trial Expiry Without Payment — Tenant Billing Display Resolution', () => {
  const todayIso = '2026-12-04';

  it('shows None yet for Last Payment, separate Trial End Date & Invoice Due Date, Overdue only after due date, and Awaiting payment for Next Billing when trial expires unpaid', () => {
    const sub: SaasSubscription = {
      id: 'sub-trial-exp',
      gymId: 'gym-trial-exp',
      planName: 'GymFlow Growth (Monthly)',
      billingInterval: 'MONTHLY',
      priceMinor: 450_000,
      status: 'TRIAL',
      startDateIso: '2026-11-24',
      endDateIso: '2026-12-01',
    };
    const res = resolveTenantBillingDisplay({
      gymStatus: 'TRIAL',
      subscription: sub,
      todayIso,
      lastPaymentDateIso: null,
      openInvoiceDueDateIso: '2026-12-01',
      outstandingMinor: 450_000,
    });
    assert.equal(res.trialEndDateIso, '2026-12-01');
    assert.equal(res.lastPaymentDateIso, null);
    assert.equal(res.lastPaymentLabel, 'None yet');
    assert.equal(res.openInvoiceDueDateIso, '2026-12-01');
    assert.equal(res.openInvoiceOverdue, true);
    assert.equal(res.nextBillingDateIso, null);
    assert.equal(res.nextBillingStatusLabel, 'Awaiting payment');
  });

  it('does NOT mark an active trial or future/today due date as Overdue and never invents a past payment', () => {
    const activeTrial: SaasSubscription = {
      id: 'sub-trial-act',
      gymId: 'gym-trial-act',
      planName: 'GymFlow Starter (Monthly)',
      billingInterval: 'MONTHLY',
      priceMinor: 350_000,
      status: 'TRIAL',
      startDateIso: '2026-12-01',
      endDateIso: '2026-12-08',
    };
    const res = resolveTenantBillingDisplay({
      gymStatus: 'TRIAL',
      subscription: activeTrial,
      todayIso,
      lastPaymentDateIso: null,
      openInvoiceDueDateIso: '2026-12-04', // Due today -> NOT overdue
      outstandingMinor: 350_000,
    });
    assert.equal(res.trialEndDateIso, '2026-12-08');
    assert.equal(res.lastPaymentDateIso, null);
    assert.equal(res.lastPaymentLabel, 'None yet');
    assert.equal(res.openInvoiceOverdue, false);
    assert.equal(res.nextBillingDateIso, null);
    assert.equal(res.nextBillingStatusLabel, 'Awaiting payment');
  });

  it('shows real Last Payment and future Next Billing once paid & ACTIVE, and never shows a past due date as Next Billing when overdue', () => {
    const activePaid: SaasSubscription = {
      id: 'sub-paid',
      gymId: 'gym-paid',
      planName: 'GymFlow Growth (Monthly)',
      billingInterval: 'MONTHLY',
      priceMinor: 450_000,
      status: 'ACTIVE',
      startDateIso: '2026-12-04',
      endDateIso: '2027-01-04',
    };
    const paidDisplay = resolveTenantBillingDisplay({
      gymStatus: 'ACTIVE',
      subscription: activePaid,
      todayIso,
      lastPaymentDateIso: '2026-12-04',
      openInvoiceDueDateIso: null,
      outstandingMinor: 0,
    });
    assert.equal(paidDisplay.trialEndDateIso, null);
    assert.equal(paidDisplay.lastPaymentDateIso, '2026-12-04');
    assert.equal(paidDisplay.nextBillingDateIso, '2027-01-04');
    assert.equal(paidDisplay.nextBillingStatusLabel, null);
    assert.equal(paidDisplay.openInvoiceOverdue, false);

    const overduePaid: SaasSubscription = {
      ...activePaid,
      status: 'PAST_DUE',
      endDateIso: '2026-11-28',
    };
    const overdueDisplay = resolveTenantBillingDisplay({
      gymStatus: 'SUSPENDED',
      subscription: overduePaid,
      todayIso,
      lastPaymentDateIso: '2026-10-28',
      openInvoiceDueDateIso: '2026-11-28',
      outstandingMinor: 450_000,
    });
    assert.equal(overdueDisplay.lastPaymentDateIso, '2026-10-28');
    assert.equal(overdueDisplay.openInvoiceDueDateIso, '2026-11-28');
    assert.equal(overdueDisplay.openInvoiceOverdue, true);
    assert.equal(overdueDisplay.nextBillingDateIso, null);
    assert.equal(overdueDisplay.nextBillingStatusLabel, 'Awaiting payment');
  });
});

describe('Plan MRR During Trial & Active Plan Upgrade / Downgrade Quotes', () => {
  const plans = createDefaultSaasPlans('2026-12-01T00:00:00.000Z');
  const starterPlan = plans.find((p) => p.code === 'STARTER')!;
  const growthPlan = plans.find((p) => p.code === 'GROWTH')!;
  const proPlan = plans.find((p) => p.code === 'PRO')!;

  it('computes Plan MRR for Monthly and Annual subscriptions (including Trial tenants)', () => {
    assert.equal(
      calculatePlanMrrMinor({
        subscription: { priceMinor: 149_900, billingInterval: 'MONTHLY' },
        plan: growthPlan,
      }),
      149_900
    );
    assert.equal(
      calculatePlanMrrMinor({
        subscription: { priceMinor: 1_499_000, billingInterval: 'YEARLY' },
        plan: growthPlan,
      }),
      Math.round(1_499_000 / 12)
    );
    // Trial tenant with priceMinor: 0 falls back cleanly to selected plan's pricing
    assert.equal(
      calculatePlanMrrMinor({
        subscription: { priceMinor: 0, billingInterval: 'MONTHLY' },
        plan: proPlan,
      }),
      proPlan.monthlyPriceMinor
    );
  });

  it('calculates prorated upgrade quote requiring verified payment and immediate ₹0 downgrade quote', () => {
    const activeStarterSub: SaasSubscription = {
      id: 'sub-up-1',
      gymId: 'gym-up-1',
      planId: starterPlan.id,
      planName: 'Starter (Monthly)',
      billingInterval: 'MONTHLY',
      priceMinor: starterPlan.monthlyPriceMinor,
      status: 'ACTIVE',
      startDateIso: '2026-11-20',
      endDateIso: '2026-12-20',
    };

    const upgradeQuote = calculatePlanChangeQuote({
      gymStatus: 'ACTIVE',
      subscription: activeStarterSub,
      currentPlan: starterPlan,
      targetPlan: proPlan,
      targetBillingInterval: 'MONTHLY',
      targetPriceMinor: proPlan.monthlyPriceMinor,
      todayIso: '2026-12-05',
    });

    assert.equal(upgradeQuote.changeType, 'UPGRADE');
    assert.equal(upgradeQuote.isActivePaidSubscription, true);
    assert.equal(upgradeQuote.requiresPaymentVerification, true);
    assert.ok(upgradeQuote.prorationCreditMinor > 0);
    assert.equal(
      upgradeQuote.amountPayableMinor,
      Math.round(((proPlan.monthlyPriceMinor - starterPlan.monthlyPriceMinor) * 15) / 30)
    );
    assert.equal(upgradeQuote.refundIssuedMinor, 0);
    assert.ok(upgradeQuote.addedFeatures.length > 0);

    const activeProSub: SaasSubscription = {
      id: 'sub-dn-1',
      gymId: 'gym-dn-1',
      planId: proPlan.id,
      planName: 'Pro (Monthly)',
      billingInterval: 'MONTHLY',
      priceMinor: proPlan.monthlyPriceMinor,
      status: 'ACTIVE',
      startDateIso: '2026-11-20',
      endDateIso: '2026-12-20',
    };

    const downgradeQuote = calculatePlanChangeQuote({
      gymStatus: 'ACTIVE',
      subscription: activeProSub,
      currentPlan: proPlan,
      targetPlan: starterPlan,
      targetBillingInterval: 'MONTHLY',
      targetPriceMinor: starterPlan.monthlyPriceMinor,
      todayIso: '2026-12-05',
    });

    assert.equal(downgradeQuote.changeType, 'DOWNGRADE');
    assert.equal(downgradeQuote.isActivePaidSubscription, true);
    assert.equal(downgradeQuote.requiresPaymentVerification, false);
    assert.equal(downgradeQuote.amountPayableMinor, 0);
    assert.equal(downgradeQuote.refundIssuedMinor, 0);
    assert.equal(downgradeQuote.newPeriodEndDateIso, '2026-12-20');
    assert.ok(downgradeQuote.removedFeatures.length > 0);
  });
});





