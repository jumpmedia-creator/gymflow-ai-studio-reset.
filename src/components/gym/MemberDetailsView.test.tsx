import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MemberDetailsView,
  type MemberDetailsResponse,
} from './MemberDetailsView';

function makeDetailsResponse(): MemberDetailsResponse {
  return {
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    todayIso: '2026-12-08',
    gym: {
      id: 'gym-rox',
      name: 'GymRox',
      address: '12 MG Road, Bengaluru',
      phone: '+919845000001',
      email: 'desk@gymrox.in',
      currency: 'INR',
      taxRatePercent: 0,
    },
    member: {
      id: 'mem-rox-1',
      memberCode: 'GYMROX-001',
      gymId: 'gym-rox',
      userId: 'usr-mem-1',
      name: 'Aarav Sharma',
      phone: '+919876501234',
      email: 'aarav@example.com',
      avatarUrl: '',
      gender: 'Male',
      dateOfBirth: '1995-08-14',
      address: '44 Indiranagar, Bengaluru',
      emergencyContact: 'Rohan Sharma +919876500000',
      dateOfJoining: '2026-11-15',
      accountStatus: 'ACTIVE',
      currentMembershipId: 'ms-rox-2',
      notes: 'Prefers morning slots',
      whatsappOptIn: true,
    },
    currentMembership: {
      id: 'ms-rox-2',
      gymId: 'gym-rox',
      memberId: 'mem-rox-1',
      planId: 'plan-qtr',
      planName: 'Quarterly Strength',
      startDate: '2026-12-01',
      originalEndDate: '2027-03-01',
      endDate: '2027-03-01',
      activationDate: '2026-12-01',
      createdDate: '2026-12-01',
      renewalOfMembershipId: 'ms-rox-1',
      cancelledAt: null,
      suspended: false,
      isTrial: false,
      trialDays: null,
      freezes: [],
      statusEvents: [],
    },
    membershipHistory: [
      {
        id: 'ms-rox-2',
        gymId: 'gym-rox',
        memberId: 'mem-rox-1',
        planId: 'plan-qtr',
        planName: 'Quarterly Strength',
        startDate: '2026-12-01',
        originalEndDate: '2027-03-01',
        endDate: '2027-03-01',
        activationDate: '2026-12-01',
        createdDate: '2026-12-01',
        renewalOfMembershipId: 'ms-rox-1',
        cancelledAt: null,
        suspended: false,
        isTrial: false,
        trialDays: null,
        freezes: [],
        statusEvents: [],
        effectiveStatus: 'ACTIVE',
      },
      {
        id: 'ms-rox-1',
        gymId: 'gym-rox',
        memberId: 'mem-rox-1',
        planId: 'plan-trial',
        planName: '7-Day Free Trial',
        startDate: '2026-11-15',
        originalEndDate: '2026-11-22',
        endDate: '2026-11-22',
        activationDate: '2026-11-15',
        createdDate: '2026-11-15',
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        isTrial: true,
        trialDays: 7,
        freezes: [],
        statusEvents: [],
        effectiveStatus: 'EXPIRED',
      },
    ],
    effectiveMembershipStatus: 'ACTIVE',
    statusSummary: {
      status: 'ACTIVE',
      label: 'Active',
      daysRemaining: 83,
      daysOverdue: 0,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      isAutoFrozen: false,
      canCheckIn: true,
      canManualFreeze: true,
      canManualUnfreeze: false,
      requiresPaymentToReactivate: false,
    },
    financialSummary: {
      totalPaidMinor: 350000,
      lastPaymentAmountMinor: 350000,
      lastPaymentDateIso: '2026-12-01',
      nextPaymentDueIso: '2026-12-15',
      outstandingMinor: 250000,
      openInvoiceCount: 1,
    },
    openInvoices: [
      {
        id: 'inv-rox-1',
        invoiceNumber: 'INV-2026-0091',
        gymId: 'gym-rox',
        memberId: 'mem-rox-1',
        membershipId: 'ms-rox-2',
        saleCategory: 'NEW_MEMBERSHIP',
        invoiceDate: '2026-12-01',
        dueDate: '2026-12-15',
        items: [
          {
            description: 'Quarterly Strength',
            quantity: 1,
            unitPriceMinor: 600000,
            amountMinor: 600000,
          },
        ],
        subtotalMinor: 600000,
        discountType: 'NONE',
        discountValue: 0,
        discountMinor: 0,
        discountReason: '',
        taxRatePercent: 0,
        taxMinor: 0,
        totalMinor: 600000,
        amountPaidMinor: 350000,
        balanceDueMinor: 250000,
        status: 'PARTIALLY_PAID',
        voided: false,
      },
    ],
    invoices: [
      {
        id: 'inv-rox-1',
        invoiceNumber: 'INV-2026-0091',
        gymId: 'gym-rox',
        memberId: 'mem-rox-1',
        membershipId: 'ms-rox-2',
        saleCategory: 'NEW_MEMBERSHIP',
        invoiceDate: '2026-12-01',
        dueDate: '2026-12-15',
        items: [
          {
            description: 'Quarterly Strength',
            quantity: 1,
            unitPriceMinor: 600000,
            amountMinor: 600000,
          },
        ],
        subtotalMinor: 600000,
        discountType: 'NONE',
        discountValue: 0,
        discountMinor: 0,
        discountReason: '',
        taxRatePercent: 0,
        taxMinor: 0,
        totalMinor: 600000,
        amountPaidMinor: 350000,
        balanceDueMinor: 250000,
        status: 'PARTIALLY_PAID',
        voided: false,
        planName: 'Quarterly Strength',
        paidDate: '2026-12-01',
        linkedPayments: [
          {
            id: 'pay-rox-1',
            receiptNumber: 'RCP-2026-0091',
            paymentDate: '2026-12-01',
            paymentMethod: 'UPI',
            amountMinor: 350000,
            transactionReference: 'UTR99887766',
            status: 'SUCCESS',
          },
        ],
      },
    ],
    payments: [
      {
        id: 'pay-rox-1',
        receiptNumber: 'RCP-2026-0091',
        invoiceNumber: 'INV-2026-0091',
        amountMinor: 350000,
        paymentMethod: 'UPI',
        paymentDate: '2026-12-01',
        createdAt: '2026-12-01T08:15:00.000Z',
        transactionReference: 'UTR99887766',
        notes: 'Initial partial UPI payment',
        rawStatus: 'SUCCESS',
        displayStatus: 'PAID',
        planName: 'Quarterly Strength',
        membershipStartDate: '2026-12-01',
        membershipEndDate: '2027-03-01',
      },
    ],
    attendance: {
      totalVisits: 4,
      recentRecords: [
        {
          id: 'att-1',
          gymId: 'gym-rox',
          memberId: 'mem-rox-1',
          memberName: 'Aarav Sharma',
          memberCode: 'GYMROX-001',
          membershipId: 'ms-rox-2',
          checkInDate: '2026-12-08',
          checkInTime: '07:15 AM',
          checkInHour: 7,
          checkOutTime: null,
          method: 'QR_KIOSK',
          kioskId: 'kiosk-1',
          status: 'SUCCESS',
          note: '',
          createdAt: '2026-12-08T01:45:00.000Z',
          timestampMs: Date.UTC(2026, 11, 8, 1, 45),
        },
      ],
      allRecords: [
        {
          id: 'att-1',
          gymId: 'gym-rox',
          memberId: 'mem-rox-1',
          memberName: 'Aarav Sharma',
          memberCode: 'GYMROX-001',
          membershipId: 'ms-rox-2',
          checkInDate: '2026-12-08',
          checkInTime: '07:15 AM',
          checkInHour: 7,
          checkOutTime: null,
          method: 'QR_KIOSK',
          kioskId: 'kiosk-1',
          status: 'SUCCESS',
          note: '',
          createdAt: '2026-12-08T01:45:00.000Z',
          timestampMs: Date.UTC(2026, 11, 8, 1, 45),
        },
      ],
      recordsByDate: [
        {
          dateIso: '2026-12-08',
          count: 1,
          records: [
            {
              id: 'att-1',
              gymId: 'gym-rox',
              memberId: 'mem-rox-1',
              memberName: 'Aarav Sharma',
              memberCode: 'GYMROX-001',
              membershipId: 'ms-rox-2',
              checkInDate: '2026-12-08',
              checkInTime: '07:15 AM',
              checkInHour: 7,
              checkOutTime: null,
              method: 'QR_KIOSK',
              kioskId: 'kiosk-1',
              status: 'SUCCESS',
              note: '',
              createdAt: '2026-12-08T01:45:00.000Z',
              timestampMs: Date.UTC(2026, 11, 8, 1, 45),
            },
          ],
        },
      ],
      dailyTrend14d: Array.from({ length: 14 }, (_, idx) => ({
        dateIso: `2026-11-${String(25 + idx).padStart(2, '0')}`,
        count: idx === 13 ? 1 : 0,
      })),
    },
    activityLogs: [
      {
        id: 'aud-1',
        scope: 'GYM',
        gymId: 'gym-rox',
        actorUserId: 'usr-owner-1',
        actorName: 'Wazid',
        actorRole: 'GYM_OWNER',
        action: 'MEMBER_CREATED',
        targetType: 'MEMBER',
        targetId: 'mem-rox-1',
        details: 'Created member GYMROX-001 (Aarav Sharma)',
        timestamp: '2026-11-15T06:00:00.000Z',
      },
      {
        id: 'aud-2',
        scope: 'GYM',
        gymId: 'gym-rox',
        actorUserId: 'usr-owner-1',
        actorName: 'Wazid',
        actorRole: 'GYM_OWNER',
        action: 'PAYMENT_RECORDED',
        targetType: 'PAYMENT',
        targetId: 'pay-rox-1',
        details: 'Recorded partial UPI payment RCP-2026-0091',
        timestamp: '2026-12-01T08:15:00.000Z',
      },
    ],
  };
}

describe('MemberDetailsView full page rendering', () => {
  const baseProps = {
    gymId: 'gym-rox',
    memberId: 'mem-rox-1',
    refreshKey: 0,
    canEdit: true,
    canRecordPayment: true,
    canRenew: true,
    canFreeze: true,
    canDelete: true,
    onBack: () => {},
    onRequestEdit: () => {},
    onRequestPayment: () => {},
    onRequestFreeze: () => {},
    onRequestUnfreeze: () => {},
    onRequestDeleteOrRestore: () => {},
    initialData: makeDetailsResponse(),
  };

  it('renders Member Profile overview with Member ID, address, emergency contact, and Back to Members navigation', () => {
    const html = renderToStaticMarkup(
      <MemberDetailsView {...baseProps} initialTab="OVERVIEW" />
    );
    assert.ok(html.includes('data-testid="member-details-view"'));
    assert.ok(html.includes('data-testid="member-overview-panel"'));
    assert.ok(html.includes('Back to Members'));
    assert.ok(html.includes('GYMROX-001'));
    assert.ok(html.includes('Aarav Sharma'));
    assert.ok(html.includes('44 Indiranagar, Bengaluru'));
    assert.ok(html.includes('Rohan Sharma +919876500000'));
    assert.ok(html.includes('Quarterly Strength'));
    assert.ok(html.includes('data-testid="member-details-code"'));
  });

  it('renders Membership History with Paid and Trial plans clearly tagged', () => {
    const html = renderToStaticMarkup(
      <MemberDetailsView {...baseProps} initialTab="MEMBERSHIPS" />
    );
    assert.ok(html.includes('data-testid="member-memberships-panel"'));
    assert.ok(html.includes('data-testid="membership-history-card-ms-rox-2"'));
    assert.ok(html.includes('data-testid="membership-history-card-ms-rox-1"'));
    assert.ok(html.includes('Quarterly Strength'));
    assert.ok(html.includes('7-Day Free Trial'));
    assert.ok(html.includes('Trial'));
    assert.ok(html.includes('Paid'));
  });

  it('renders Payment History with total billed, verified received, remaining due, and invoices', () => {
    const html = renderToStaticMarkup(
      <MemberDetailsView {...baseProps} initialTab="PAYMENTS" />
    );
    assert.ok(html.includes('data-testid="member-payments-panel"'));
    assert.ok(html.includes('Total Verified Received'));
    assert.ok(html.includes('Remaining Balance Due'));
    assert.ok(html.includes('INV-2026-0091'));
    assert.ok(html.includes('RCP-2026-0091'));
    assert.ok(html.includes('UTR99887766'));
  });

  it('renders Attendance History with total check-ins and 14-day trend bars', () => {
    const html = renderToStaticMarkup(
      <MemberDetailsView {...baseProps} initialTab="ATTENDANCE" />
    );
    assert.ok(html.includes('data-testid="member-attendance-panel"'));
    assert.ok(html.includes('data-testid="member-attendance-trend-14d"'));
    assert.ok(html.includes('07:15 AM'));
  });

  it('renders Activity & Audit History from real backend audit log entries', () => {
    const html = renderToStaticMarkup(
      <MemberDetailsView {...baseProps} initialTab="ACTIVITY" />
    );
    assert.ok(html.includes('data-testid="member-activity-panel"'));
    assert.ok(html.includes('data-testid="member-activity-row-aud-1"'));
    assert.ok(html.includes('data-testid="member-activity-row-aud-2"'));
    assert.ok(html.includes('Created member GYMROX-001 (Aarav Sharma)'));
    assert.ok(html.includes('Wazid'));
  });
});
