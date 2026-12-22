import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  isMemberCardEligibleForRecordPayment,
  MemberDirectoryCard,
  resolveMemberCardNextBillingDate,
  resolveMemberCardPaymentStatus,
  resolveMemberCardStatus,
  resolveTrialRemainingLabel,
  type MemberDirectoryCardData,
} from './MemberDirectoryCard';

function makeMember(
  overrides: Partial<MemberDirectoryCardData> = {}
): MemberDirectoryCardData {
  return {
    id: overrides.id ?? 'mem-1',
    memberCode: overrides.memberCode ?? 'GYMROX-001',
    gymId: overrides.gymId ?? 'gym-rox',
    userId: overrides.userId ?? 'usr-1',
    name: overrides.name ?? 'Aarav Sharma',
    phone: overrides.phone ?? '+919876543210',
    email: overrides.email ?? 'aarav@example.com',
    avatarUrl: overrides.avatarUrl ?? '',
    gender: overrides.gender ?? 'Male',
    dateOfBirth: overrides.dateOfBirth ?? '1995-08-14',
    emergencyContact: overrides.emergencyContact ?? '',
    dateOfJoining: overrides.dateOfJoining ?? '2026-11-01',
    accountStatus: overrides.accountStatus ?? 'ACTIVE',
    currentMembershipId: overrides.currentMembershipId ?? 'ms-1',
    notes: overrides.notes ?? '',
    currentMembership:
      overrides.currentMembership !== undefined
        ? overrides.currentMembership
        : {
            id: 'ms-1',
            gymId: 'gym-rox',
            memberId: 'mem-1',
            planId: 'plan-qtr',
            planName: 'Quarterly Pro',
            startDate: '2026-12-01',
            originalEndDate: '2027-03-01',
            endDate: '2027-03-01',
            activationDate: '2026-12-01',
            createdDate: '2026-12-01',
            renewalOfMembershipId: null,
            cancelledAt: null,
            suspended: false,
            freezes: [],
            statusEvents: [],
          },
    effectiveMembershipStatus: overrides.effectiveMembershipStatus ?? 'ACTIVE',
    displayStatus: overrides.displayStatus ?? 'ACTIVE',
    statusLabel: overrides.statusLabel ?? 'Active',
    daysRemaining: overrides.daysRemaining,
    totalPaidMinor: overrides.totalPaidMinor ?? 600000,
    lastPaymentAmountMinor:
      overrides.lastPaymentAmountMinor !== undefined
        ? overrides.lastPaymentAmountMinor
        : 600000,
    lastPaymentDateIso:
      overrides.lastPaymentDateIso !== undefined
        ? overrides.lastPaymentDateIso
        : '2026-12-01',
    nextPaymentDueIso:
      overrides.nextPaymentDueIso !== undefined ? overrides.nextPaymentDueIso : null,
    outstandingMinor: overrides.outstandingMinor ?? 0,
    openInvoiceCount: overrides.openInvoiceCount ?? 0,
    openInvoices: overrides.openInvoices ?? [],
  };
}

describe('MemberDirectoryCard — compact dark-theme Active & Trial member cards', () => {
  it('renders a Fully Paid Active member card without Amount Due and with View Details + Record Payment actions', () => {
    const member = makeMember();
    const html = renderToStaticMarkup(
      <MemberDirectoryCard
        member={member}
        currency="INR"
        onViewDetails={() => {}}
        onRecordPayment={() => {}}
      />
    );

    assert.ok(html.includes('data-testid="member-card-mem-1"'));
    assert.ok(html.includes('Aarav Sharma'));
    assert.ok(html.includes('GYMROX-001'));
    assert.ok(html.includes('Quarterly Pro'));
    assert.ok(html.includes('Active'));
    assert.ok(html.includes('Fully Paid'));
    assert.ok(html.includes('Next Billing'));
    assert.ok(html.includes('1 Mar 2027'));
    assert.ok(html.includes('Last Payment'));
    assert.ok(html.includes('1 Dec 2026'));

    // Amount Due must NOT be shown when there is no outstanding balance
    assert.equal(html.includes('data-testid="member-card-amount-due-mem-1"'), false);
    assert.equal(html.includes('Amount Due'), false);

    // Actions must be View Details + Record Payment — NO Inspect, Edit, Delete, or Restore
    assert.ok(html.includes('data-testid="view-member-details-mem-1"'));
    assert.ok(html.includes('View Details'));
    assert.ok(html.includes('data-testid="record-payment-card-mem-1"'));
    assert.ok(html.includes('Record Payment'));
    assert.equal(html.includes('Inspect'), false);
    assert.equal(html.includes('Delete'), false);
    assert.equal(html.includes('Restore'), false);
    assert.equal((html.match(/<button\b/g) ?? []).length, 2);
  });

  it('renders a Trial member card with Trial status, remaining trial days, next billing date, View Details, and Record Payment', () => {
    const trialMember = makeMember({
      id: 'mem-trial',
      memberCode: 'GYMROX-010',
      name: 'Meera Iyer',
      displayStatus: 'TRIAL',
      statusLabel: 'Trial (7d left)',
      daysRemaining: 7,
      totalPaidMinor: 0,
      lastPaymentAmountMinor: null,
      lastPaymentDateIso: null,
      nextPaymentDueIso: null,
      outstandingMinor: 0,
      openInvoiceCount: 0,
      openInvoices: [],
      currentMembership: {
        id: 'ms-trial',
        gymId: 'gym-rox',
        memberId: 'mem-trial',
        planId: 'trial-custom',
        planName: '7-Day Trial',
        startDate: '2026-12-09',
        originalEndDate: '2026-12-16',
        endDate: '2026-12-16',
        activationDate: '2026-12-09',
        createdDate: '2026-12-09',
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        isTrial: true,
        trialDays: 7,
        freezes: [],
        statusEvents: [],
      },
    });

    assert.equal(isMemberCardEligibleForRecordPayment(trialMember), true);
    assert.equal(resolveTrialRemainingLabel(trialMember), '7 days left');
    assert.equal(
      resolveTrialRemainingLabel({ daysRemaining: 1, statusLabel: 'Trial (1d left)' }),
      '1 day left'
    );
    assert.equal(
      resolveTrialRemainingLabel({ daysRemaining: 0, statusLabel: 'Trial · Ends today' }),
      'Ends today'
    );

    const html = renderToStaticMarkup(
      <MemberDirectoryCard
        member={trialMember}
        currency="INR"
        onViewDetails={() => {}}
        onRecordPayment={() => {}}
      />
    );

    assert.ok(html.includes('Meera Iyer'));
    assert.ok(html.includes('GYMROX-010'));
    assert.ok(html.includes('Trial · 7 days left'));
    assert.ok(html.includes('Next Billing'));
    assert.ok(html.includes('16 Dec 2026'));
    // Last Payment omitted when not available
    assert.equal(html.includes('Last Payment'), false);
    // Both View Details and Record Payment MUST be displayed on Trial cards
    assert.ok(html.includes('data-testid="view-member-details-mem-trial"'));
    assert.ok(html.includes('data-testid="record-payment-card-mem-trial"'));
    assert.ok(html.includes('Record Payment'));
    assert.equal((html.match(/<button\b/g) ?? []).length, 2);
  });

  it('renders a Trial member card with a verified partial payment showing remaining trial days, Partially Paid, Amount Due, Last Payment, and Record Payment', () => {
    const partialTrial = makeMember({
      id: 'mem-trial-partial',
      memberCode: 'GYMROX-011',
      name: 'Kabir Verma',
      displayStatus: 'TRIAL',
      statusLabel: 'Trial (5d left)',
      daysRemaining: 5,
      totalPaidMinor: 200000,
      lastPaymentAmountMinor: 200000,
      lastPaymentDateIso: '2026-12-09',
      nextPaymentDueIso: '2026-12-14',
      outstandingMinor: 300000,
      openInvoiceCount: 1,
      openInvoices: [
        {
          id: 'inv-trial-1',
          invoiceNumber: 'INV-2026-011',
          dueDate: '2026-12-14',
          totalMinor: 500000,
          amountPaidMinor: 200000,
          balanceDueMinor: 300000,
          status: 'PARTIALLY_PAID',
        },
      ],
      currentMembership: {
        id: 'ms-trial-2',
        gymId: 'gym-rox',
        memberId: 'mem-trial-partial',
        planId: 'trial-custom',
        planName: '7-Day Trial',
        startDate: '2026-12-08',
        originalEndDate: '2026-12-14',
        endDate: '2026-12-14',
        activationDate: '2026-12-08',
        createdDate: '2026-12-08',
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        isTrial: true,
        trialDays: 7,
        freezes: [],
        statusEvents: [],
      },
    });

    const html = renderToStaticMarkup(
      <MemberDirectoryCard
        member={partialTrial}
        currency="INR"
        onViewDetails={() => {}}
        onRecordPayment={() => {}}
      />
    );

    assert.ok(html.includes('Trial · 5 days left'));
    assert.ok(html.includes('Partially Paid'));
    assert.ok(html.includes('data-testid="member-card-amount-due-mem-trial-partial"'));
    assert.ok(html.includes('14 Dec 2026'));
    assert.ok(html.includes('Last Payment'));
    assert.ok(html.includes('9 Dec 2026'));
    assert.ok(html.includes('data-testid="record-payment-card-mem-trial-partial"'));
    assert.equal((html.match(/<button\b/g) ?? []).length, 2);
  });

  it('preserves Unpaid state accurately and NEVER labels an unpaid member as Partially Paid', () => {
    const freshUnpaid = makeMember({
      id: 'mem-unpaid',
      memberCode: 'GYMROX-003',
      name: 'Rohan Mehta',
      totalPaidMinor: 0,
      lastPaymentAmountMinor: null,
      lastPaymentDateIso: null,
      nextPaymentDueIso: '2026-12-15',
      outstandingMinor: 300000,
      openInvoiceCount: 1,
      openInvoices: [
        {
          id: 'inv-3',
          invoiceNumber: 'INV-2026-003',
          dueDate: '2026-12-15',
          totalMinor: 300000,
          amountPaidMinor: 0,
          balanceDueMinor: 300000,
          status: 'UNPAID',
        },
      ],
    });

    assert.deepEqual(resolveMemberCardPaymentStatus(freshUnpaid), {
      kind: 'UNPAID',
      label: 'Unpaid',
    });

    const html = renderToStaticMarkup(
      <MemberDirectoryCard
        member={freshUnpaid}
        currency="INR"
        onViewDetails={() => {}}
        onRecordPayment={() => {}}
      />
    );
    assert.ok(html.includes('Unpaid'));
    assert.equal(html.includes('Partially Paid'), false);
    assert.ok(html.includes('data-testid="member-card-amount-due-mem-unpaid"'));
    assert.equal(html.includes('Last Payment'), false);

    // Returning member with an unpaid renewal invoice (0 paid on open invoice)
    const unpaidRenewal = makeMember({
      id: 'mem-unpaid-renewal',
      totalPaidMinor: 300000,
      outstandingMinor: 300000,
      openInvoiceCount: 1,
      openInvoices: [
        {
          id: 'inv-renew',
          invoiceNumber: 'INV-2026-009',
          dueDate: '2026-12-20',
          totalMinor: 300000,
          amountPaidMinor: 0,
          balanceDueMinor: 300000,
          status: 'UNPAID',
        },
      ],
    });
    assert.deepEqual(resolveMemberCardPaymentStatus(unpaidRenewal), {
      kind: 'UNPAID',
      label: 'Unpaid',
    });
  });

  it('maps Active, Expired, Suspended, and Frozen statuses accurately, hides Record Payment on Archived cards, and never invents Next Billing dates', () => {
    assert.equal(
      resolveMemberCardStatus(makeMember({ displayStatus: 'ACTIVE' })).label,
      'Active'
    );
    assert.equal(
      resolveMemberCardStatus(makeMember({ displayStatus: 'EXPIRING_SOON' })).label,
      'Active'
    );
    assert.equal(
      resolveMemberCardStatus(
        makeMember({
          displayStatus: 'EXPIRED_GRACE',
          effectiveMembershipStatus: 'EXPIRED',
        })
      ).label,
      'Expired'
    );
    assert.equal(
      resolveMemberCardStatus(
        makeMember({
          effectiveMembershipStatus: 'SUSPENDED',
          currentMembership: {
            ...makeMember().currentMembership!,
            suspended: true,
          },
        })
      ).label,
      'Suspended'
    );
    assert.equal(
      resolveMemberCardStatus(
        makeMember({
          displayStatus: 'FROZEN',
          effectiveMembershipStatus: 'FROZEN',
        })
      ).label,
      'Frozen'
    );

    const archivedMember = makeMember({
      id: 'mem-arch',
      accountStatus: 'ARCHIVED',
      displayStatus: 'DELETED',
    });
    assert.equal(isMemberCardEligibleForRecordPayment(archivedMember), false);
    const archivedHtml = renderToStaticMarkup(
      <MemberDirectoryCard
        member={archivedMember}
        currency="INR"
        onViewDetails={() => {}}
        onRecordPayment={() => {}}
      />
    );
    assert.equal(archivedHtml.includes('Record Payment'), false);
    assert.equal((archivedHtml.match(/<button\b/g) ?? []).length, 1);

    // Member with no membership and no open invoice must return null (rendered as "—")
    const noPlanMember = makeMember({
      currentMembership: null,
      nextPaymentDueIso: null,
      displayStatus: 'NO_PLAN',
      effectiveMembershipStatus: 'NONE',
      totalPaidMinor: 0,
      lastPaymentDateIso: null,
    });
    assert.equal(resolveMemberCardNextBillingDate(noPlanMember), null);
    const html = renderToStaticMarkup(
      <MemberDirectoryCard
        member={noPlanMember}
        currency="INR"
        onViewDetails={() => {}}
        onRecordPayment={() => {}}
      />
    );
    assert.ok(html.includes('Next Billing'));
    assert.ok(html.includes('—'));
  });

  it('shows Membership Status: Pending Payment and Payment Status: Unpaid separately while keeping Record Payment available', () => {
    const pendingUnpaid = makeMember({
      id: 'mem-pending-unpaid',
      memberCode: 'GYMROX-055',
      name: 'Siddharth Rao',
      displayStatus: 'PENDING_PAYMENT',
      effectiveMembershipStatus: 'PENDING_PAYMENT',
      statusLabel: 'Pending Payment',
      totalPaidMinor: 0,
      lastPaymentAmountMinor: null,
      lastPaymentDateIso: null,
      nextPaymentDueIso: '2026-12-16',
      outstandingMinor: 350000,
      openInvoiceCount: 1,
      openInvoices: [
        {
          id: 'inv-pp-1',
          invoiceNumber: 'INV-2026-055',
          dueDate: '2026-12-16',
          totalMinor: 350000,
          amountPaidMinor: 0,
          balanceDueMinor: 350000,
          status: 'UNPAID',
        },
      ],
    });

    assert.deepEqual(resolveMemberCardStatus(pendingUnpaid), {
      kind: 'PENDING_PAYMENT',
      label: 'Pending Payment',
    });
    assert.deepEqual(resolveMemberCardPaymentStatus(pendingUnpaid), {
      kind: 'UNPAID',
      label: 'Unpaid',
    });
    assert.equal(isMemberCardEligibleForRecordPayment(pendingUnpaid), true);

    const html = renderToStaticMarkup(
      <MemberDirectoryCard
        member={pendingUnpaid}
        currency="INR"
        onViewDetails={() => {}}
        onRecordPayment={() => {}}
      />
    );
    assert.ok(html.includes('Pending Payment'));
    assert.ok(html.includes('Unpaid'));
    assert.equal(html.includes('>Active<'), false);
    assert.ok(html.includes('data-testid="record-payment-card-mem-pending-unpaid"'));
    assert.ok(html.includes('data-testid="view-member-details-mem-pending-unpaid"'));

    const complimentaryMember = makeMember({
      id: 'mem-comp',
      totalPaidMinor: 0,
      outstandingMinor: 0,
      openInvoices: [],
      currentMembership: {
        ...makeMember().currentMembership!,
        isComplimentary: true,
      },
    });
    assert.deepEqual(resolveMemberCardPaymentStatus(complimentaryMember), {
      kind: 'COMPLIMENTARY',
      label: 'Complimentary',
    });
  });
});
