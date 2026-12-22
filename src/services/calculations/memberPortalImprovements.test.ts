import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { MembershipRecord } from '../../types/saas';
import {
  normalizePlanFeatures,
  PRESET_PLAN_ACCESS_FEATURES,
  resolveMembershipCardStatus,
} from './membershipCalculations';
import {
  filterAndSortMemberInvoices,
  filterAndSortMemberPayments,
  type MemberInvoiceViewItem,
  type MemberPaymentViewItem,
} from './memberBillingFilters';
import {
  buildInvoicePdfFilename,
  generateInvoicePdfBytes,
} from '../../utils/invoicePdf';

function makeMembership(
  overrides: Partial<MembershipRecord> = {}
): MembershipRecord {
  return {
    id: 'ms-1',
    gymId: 'gym-1',
    memberId: 'mem-1',
    planId: 'plan-1',
    planName: 'Performance All-Access',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    originalEndDate: '2026-12-31',
    activationDate: '2026-01-01',
    createdDate: '2026-01-01',
    freezes: [],
    cancelledAt: null,
    suspended: false,
    renewalOfMembershipId: null,
    statusEvents: [],
    ...overrides,
  };
}

describe('Membership Card Status Resolution', () => {
  it('returns ACTIVE when active membership has > 7 days remaining', () => {
    const ms = makeMembership({ startDate: '2026-06-01', endDate: '2026-06-20' });
    const res = resolveMembershipCardStatus({
      membership: ms,
      gymLocalTodayIso: '2026-06-12',
    });
    assert.equal(res.status, 'ACTIVE');
    assert.equal(res.label, 'ACTIVE');
    assert.equal(res.daysRemaining, 8);
  });

  it('returns ABOUT_TO_EXPIRE when active membership has 7 days or fewer remaining (inclusive of 7 and 0)', () => {
    const ms = makeMembership({ startDate: '2026-06-01', endDate: '2026-06-20' });

    const at7 = resolveMembershipCardStatus({
      membership: ms,
      gymLocalTodayIso: '2026-06-13',
    });
    assert.equal(at7.status, 'ABOUT_TO_EXPIRE');
    assert.equal(at7.label, 'ABOUT TO EXPIRE');
    assert.equal(at7.daysRemaining, 7);

    const at0 = resolveMembershipCardStatus({
      membership: ms,
      gymLocalTodayIso: '2026-06-20',
    });
    assert.equal(at0.status, 'ABOUT_TO_EXPIRE');
    assert.equal(at0.label, 'ABOUT TO EXPIRE');
    assert.equal(at0.daysRemaining, 0);
  });

  it('returns EXPIRED once the expiry date has passed', () => {
    const ms = makeMembership({ startDate: '2026-06-01', endDate: '2026-06-20' });
    const res = resolveMembershipCardStatus({
      membership: ms,
      gymLocalTodayIso: '2026-06-21',
    });
    assert.equal(res.status, 'EXPIRED');
    assert.equal(res.label, 'EXPIRED');
    assert.equal(res.daysRemaining, 0);
  });

  it('never confuses FROZEN, SUSPENDED, INACTIVE, CANCELLED, or PENDING memberships with ABOUT TO EXPIRE', () => {
    const frozenMs = makeMembership({
      startDate: '2026-06-01',
      endDate: '2026-06-18', // only 5 days left, but frozen!
      freezes: [
        {
          id: 'fr-1',
          freezeStartDate: '2026-06-10',
          freezeEndDate: '2026-06-15',
          freezeDays: 6,
          reason: 'Travel',
          status: 'ACTIVE',
          approvedBy: 'usr-owner',
          createdAt: '2026-06-10',
        },
      ],
    });
    const frozenRes = resolveMembershipCardStatus({
      membership: frozenMs,
      gymLocalTodayIso: '2026-06-13',
    });
    assert.equal(frozenRes.status, 'FROZEN');
    assert.equal(frozenRes.label, 'FROZEN');

    const suspendedRes = resolveMembershipCardStatus({
      membership: makeMembership({
        startDate: '2026-06-01',
        endDate: '2026-06-16',
        suspended: true,
      }),
      gymLocalTodayIso: '2026-06-13',
    });
    assert.equal(suspendedRes.status, 'SUSPENDED');
    assert.equal(suspendedRes.label, 'SUSPENDED');

    const inactiveRes = resolveMembershipCardStatus({
      membership: makeMembership({
        startDate: '2026-06-01',
        endDate: '2026-06-16',
      }),
      memberAccountStatus: 'INACTIVE',
      gymLocalTodayIso: '2026-06-13',
    });
    assert.equal(inactiveRes.status, 'INACTIVE');
    assert.equal(inactiveRes.label, 'INACTIVE');

    const cancelledRes = resolveMembershipCardStatus({
      membership: makeMembership({
        startDate: '2026-06-01',
        endDate: '2026-06-16',
        cancelledAt: '2026-06-12',
      }),
      gymLocalTodayIso: '2026-06-13',
    });
    assert.equal(cancelledRes.status, 'CANCELLED');
    assert.equal(cancelledRes.label, 'CANCELLED');

    const pendingRes = resolveMembershipCardStatus({
      membership: makeMembership({
        startDate: '2026-06-16',
        endDate: '2026-06-19',
      }),
      gymLocalTodayIso: '2026-06-13',
    });
    assert.equal(pendingRes.status, 'PENDING');
    assert.equal(pendingRes.label, 'PENDING');
  });
});

describe('Configurable Plan Included Access Normalization', () => {
  it('trims, deduplicates case-insensitively, removes blanks, and supports empty feature lists', () => {
    assert.ok(PRESET_PLAN_ACCESS_FEATURES.includes('24/7 club entry'));
    assert.ok(PRESET_PLAN_ACCESS_FEATURES.includes('Swimming pool'));

    const normalized = normalizePlanFeatures([
      '  24/7 club entry  ',
      'weight training area',
      'Weight Training Area',
      '',
      '   ',
      'Sauna & Steam',
    ]);
    assert.deepEqual(normalized, [
      '24/7 club entry',
      'weight training area',
      'Sauna & Steam',
    ]);
    assert.deepEqual(normalizePlanFeatures([]), []);
  });
});

describe('Invoice PDF-1.4 Generation', () => {
  it('generates a valid standards-compliant PDF containing gym, invoice, tax, and payment reference data', () => {
    const bytes = generateInvoicePdfBytes({
      gymName: 'GymFlow Meridian Club',
      gymAddress: '14 Indiranagar 100ft Rd, Bengaluru',
      gymPhone: '+91 80 4120 8899',
      gymEmail: 'desk@meridianclub.in',
      invoiceNumber: 'INV-2026-0042',
      invoiceDate: '2026-06-01',
      dueDate: '2026-06-08',
      paidDate: '2026-06-01',
      status: 'PAID',
      memberName: 'Marcus Vance',
      memberCode: 'MRD-2026-000001',
      memberEmail: 'marcus@example.com',
      memberPhone: '+91 98450 11220',
      planName: 'Performance All-Access',
      currency: 'INR',
      items: [
        {
          description: 'Performance All-Access (Annual)',
          quantity: 1,
          unitPriceMinor: 2_400_000,
          totalMinor: 2_400_000,
        },
      ],
      subtotalMinor: 2_400_000,
      discountMinor: 100_000,
      taxRatePercent: 18,
      taxMinor: 414_000,
      totalMinor: 2_714_000,
      amountPaidMinor: 2_714_000,
      balanceDueMinor: 0,
      payments: [
        {
          receiptNumber: 'RCPT-2026-0042',
          paymentDate: '2026-06-01',
          paymentMethod: 'UPI',
          amountMinor: 2_714_000,
          transactionReference: 'UPI-99881122',
          status: 'SUCCESS',
        },
      ],
    });

    const text = new TextDecoder('latin1').decode(bytes);
    assert.equal(text.startsWith('%PDF-1.4\n'), true);
    assert.equal(text.includes('%%EOF'), true);
    assert.equal(text.includes('GymFlow Meridian Club'), true);
    assert.equal(text.includes('INV-2026-0042'), true);
    assert.equal(text.includes('Marcus Vance'), true);
    assert.equal(text.includes('MRD-2026-000001'), true);
    assert.equal(text.includes('Tax \\(18%\\)'), true);
    assert.equal(text.includes('INR 27,140.00'), true);
    assert.equal(text.includes('RCPT-2026-0042'), true);
    assert.equal(text.includes('UPI-99881122'), true);
    assert.equal(buildInvoicePdfFilename('INV-2026-0042'), 'Invoice-INV-2026-0042.pdf');
  });
});

describe('Member Portal Billing Directory Filters', () => {
  const sampleInvoices: MemberInvoiceViewItem[] = [
    {
      id: 'inv-1',
      gymId: 'gym-1',
      memberId: 'mem-1',
      membershipId: 'ms-1',
      invoiceNumber: 'INV-2026-0001',
      saleCategory: 'NEW_MEMBERSHIP',
      items: [{ description: 'Annual Plan', quantity: 1, unitPriceMinor: 2400000, amountMinor: 2400000 }],
      subtotalMinor: 2400000,
      discountType: 'NONE',
      discountValue: 0,
      discountMinor: 0,
      discountReason: '',
      taxRatePercent: 18,
      taxMinor: 432000,
      totalMinor: 2832000,
      amountPaidMinor: 2832000,
      balanceDueMinor: 0,
      status: 'PAID',
      invoiceDate: '2026-05-01',
      dueDate: '2026-05-08',
      voided: false,
      planName: 'Performance All-Access',
      paidDate: '2026-05-01',
      linkedPayments: [],
    },
    {
      id: 'inv-2',
      gymId: 'gym-1',
      memberId: 'mem-1',
      membershipId: 'ms-2',
      invoiceNumber: 'INV-2026-0002',
      saleCategory: 'ADD_ON',
      items: [{ description: 'PT Pack', quantity: 1, unitPriceMinor: 500000, amountMinor: 500000 }],
      subtotalMinor: 500000,
      discountType: 'NONE',
      discountValue: 0,
      discountMinor: 0,
      discountReason: '',
      taxRatePercent: 18,
      taxMinor: 90000,
      totalMinor: 590000,
      amountPaidMinor: 0,
      balanceDueMinor: 590000,
      status: 'UNPAID',
      invoiceDate: '2026-06-01',
      dueDate: '2026-06-05',
      voided: false,
      planName: 'Personal Training Pack',
      paidDate: null,
      linkedPayments: [],
    },
  ];

  const samplePayments: MemberPaymentViewItem[] = [
    {
      id: 'pay-1',
      idempotencyKey: 'idem-1',
      gymId: 'gym-1',
      memberId: 'mem-1',
      invoiceId: 'inv-1',
      membershipId: 'ms-1',
      saleCategory: 'NEW_MEMBERSHIP',
      currency: 'INR',
      receiptNumber: 'RCPT-001',
      amountMinor: 2832000,
      paymentMethod: 'UPI',
      paymentDate: '2026-05-01',
      status: 'SUCCESS',
      refundAmountMinor: 0,
      transactionReference: 'UPI-5001',
      notes: '',
      createdAt: '2026-05-01T08:00:00Z',
      createdBy: 'u-1',
      refundHistory: [],
      invoiceNumber: 'INV-2026-0001',
      planName: 'Performance All-Access',
    },
    {
      id: 'pay-2',
      idempotencyKey: 'idem-2',
      gymId: 'gym-1',
      memberId: 'mem-1',
      invoiceId: 'inv-2',
      membershipId: 'ms-2',
      saleCategory: 'ADD_ON',
      currency: 'INR',
      receiptNumber: 'RCPT-002',
      amountMinor: 100000,
      paymentMethod: 'CARD',
      paymentDate: '2026-06-02',
      status: 'REFUNDED',
      refundAmountMinor: 100000,
      transactionReference: 'CARD-9911',
      notes: '',
      createdAt: '2026-06-02T09:00:00Z',
      createdBy: 'u-1',
      refundHistory: [],
      invoiceNumber: 'INV-2026-0002',
      planName: 'Personal Training Pack',
    },
  ];

  it('filters and sorts invoices by search, status (including overdue), month, and order', () => {
    const overdue = filterAndSortMemberInvoices(sampleInvoices, {
      todayIso: '2026-06-10',
      search: '',
      status: 'OVERDUE',
      month: 'ALL',
      sort: 'NEWEST',
    });
    assert.equal(overdue.length, 1);
    assert.equal(overdue[0].id, 'inv-2');

    const mayOnly = filterAndSortMemberInvoices(sampleInvoices, {
      todayIso: '2026-06-10',
      search: '0001',
      status: 'PAID',
      month: '2026-05',
      sort: 'OLDEST',
    });
    assert.equal(mayOnly.length, 1);
    assert.equal(mayOnly[0].id, 'inv-1');
  });

  it('filters and sorts payments by search, status, month, and order', () => {
    const refunded = filterAndSortMemberPayments(samplePayments, {
      search: 'CARD-9911',
      status: 'REFUNDED',
      month: '2026-06',
      sort: 'NEWEST',
    });
    assert.equal(refunded.length, 1);
    assert.equal(refunded[0].id, 'pay-2');
  });
});
