import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActionCenterRequestKey,
  buildPlatformActionCenterItems,
  buildPlatformOwnerRequestActionItems,
  isIgnorableActionCategory,
  type DismissedActionItemRecord,
  type IgnoredActionCenterRequestRecord,
  type PlatformActionCenterGymInput,
} from './platformActionCenter.ts';
import type {
  AuditLogEntry,
  PlanChangeRequestRecord,
  SupportTicketRecord,
  WhatsAppCreditPurchaseRecord,
} from '../../types/saas.ts';

const TODAY = '2026-12-02';

function makeGym(
  overrides: Partial<PlatformActionCenterGymInput>
): PlatformActionCenterGymInput {
  return {
    id: 'gym-1',
    name: 'Test Gym',
    status: 'ACTIVE',
    createdAtIso: '2026-10-01',
    cancelledAtIso: null,
    subscription: {
      id: 'sub-1',
      gymId: 'gym-1',
      planName: 'GymFlow Growth',
      billingInterval: 'MONTHLY',
      priceMinor: 450_000,
      status: 'ACTIVE',
      startDateIso: '2026-11-02',
      endDateIso: '2026-12-20',
    },
    paymentStatus: 'PAID',
    outstandingMinor: 0,
    nextBillingDateIso: '2026-12-20',
    trialDaysRemaining: null,
    trialExpired: false,
    ...overrides,
  };
}

describe('Super Admin Action Center — Rules, Expiry Window & Ignore Logic', () => {
  it('shows upcoming trial and paid subscriptions expiring within 7 days and excludes >7 days', () => {
    const trialExpiringIn5 = makeGym({
      id: 'gym-trial-5',
      name: 'Trial Five Gym',
      status: 'TRIAL',
      paymentStatus: 'TRIAL',
      trialDaysRemaining: 5,
      trialExpired: false,
      nextBillingDateIso: '2026-12-07',
      subscription: {
        id: 'sub-t5',
        gymId: 'gym-trial-5',
        planName: 'GymFlow Starter',
        billingInterval: 'MONTHLY',
        priceMinor: 250_000,
        status: 'TRIAL',
        startDateIso: '2026-11-30',
        endDateIso: '2026-12-07',
      },
    });

    const activeExpiringToday = makeGym({
      id: 'gym-active-0',
      name: 'Due Today Club',
      status: 'ACTIVE',
      paymentStatus: 'DUE_TODAY',
      nextBillingDateIso: TODAY,
      subscription: {
        id: 'sub-a0',
        gymId: 'gym-active-0',
        planName: 'GymFlow Scale',
        billingInterval: 'YEARLY',
        priceMinor: 9_600_000,
        status: 'ACTIVE',
        startDateIso: '2025-12-02',
        endDateIso: TODAY,
      },
    });

    const activeFarOut = makeGym({
      id: 'gym-far',
      name: 'Far Out Fitness',
      status: 'ACTIVE',
      paymentStatus: 'PAID',
      nextBillingDateIso: '2026-12-15',
      subscription: {
        id: 'sub-far',
        gymId: 'gym-far',
        planName: 'GymFlow Scale',
        billingInterval: 'MONTHLY',
        priceMinor: 800_000,
        status: 'ACTIVE',
        startDateIso: '2026-11-15',
        endDateIso: '2026-12-15',
      },
    });

    const items = buildPlatformActionCenterItems({
      gyms: [trialExpiringIn5, activeExpiringToday, activeFarOut],
      overdueInvoices: [],
      payments: [],
      auditLogs: [],
      dismissedItems: [],
      todayIso: TODAY,
    });

    assert.equal(items.length, 2);
    const t5 = items.find((i) => i.gymId === 'gym-trial-5');
    assert.ok(t5);
    assert.equal(t5.category, 'UPCOMING_EXPIRY');
    assert.equal(t5.canIgnore, false);
    assert.equal(t5.metadata.daysRemaining, 5);
    assert.equal(t5.metadata.paymentStatusLabel, 'Trial');
    assert.equal(t5.secondaryAction, 'RECORD_PAYMENT');

    const a0 = items.find((i) => i.gymId === 'gym-active-0');
    assert.ok(a0);
    assert.equal(a0.category, 'UPCOMING_EXPIRY');
    assert.equal(a0.canIgnore, false);
    assert.equal(a0.metadata.daysRemaining, 0);
    assert.match(a0.title, /Expires today/i);
  });

  it('allows Ignore ONLY for Suspended and Cancelled tenants, never for Overdue or Upcoming Expiry', () => {
    assert.equal(isIgnorableActionCategory('SUSPENDED_GYM'), true);
    assert.equal(isIgnorableActionCategory('CANCELLED_GYM'), true);
    assert.equal(isIgnorableActionCategory('UPCOMING_EXPIRY'), false);
    assert.equal(isIgnorableActionCategory('OVERDUE_PAYMENT'), false);
    assert.equal(isIgnorableActionCategory('TRIAL_EXPIRED'), false);
    assert.equal(isIgnorableActionCategory('FAILED_PAYMENT'), false);

    const suspendedGym = makeGym({
      id: 'gym-susp',
      name: 'Apex Iron',
      status: 'SUSPENDED',
      paymentStatus: 'OVERDUE',
      outstandingMinor: 500_000,
    });
    const cancelledGym = makeGym({
      id: 'gym-canc',
      name: 'Pulse Studio',
      status: 'CANCELLED',
      cancelledAtIso: '2026-11-27',
      paymentStatus: 'CANCELLED',
    });

    const items = buildPlatformActionCenterItems({
      gyms: [suspendedGym, cancelledGym],
      overdueInvoices: [
        {
          id: 'saas-inv-9',
          gymId: 'gym-susp',
          gymName: 'Apex Iron',
          balanceDueMinor: 500_000,
          dueDateIso: '2026-11-25',
        },
      ],
      payments: [],
      auditLogs: [],
      dismissedItems: [],
      todayIso: TODAY,
    });

    const overdueItem = items.find((i) => i.category === 'OVERDUE_PAYMENT');
    const suspItem = items.find((i) => i.category === 'SUSPENDED_GYM');
    const cancItem = items.find((i) => i.category === 'CANCELLED_GYM');

    assert.ok(overdueItem && suspItem && cancItem);
    assert.equal(overdueItem.canIgnore, false);
    assert.equal(overdueItem.primaryAction, 'INSPECT_TENANT');
    assert.equal(overdueItem.secondaryAction, 'REVIEW_BILLING');

    assert.equal(suspItem.canIgnore, true);
    assert.equal(suspItem.primaryAction, 'INSPECT_TENANT');
    assert.equal(suspItem.secondaryAction, undefined);
    assert.match(suspItem.description, /overdue invoice/i);

    assert.equal(cancItem.canIgnore, true);
    assert.equal(cancItem.metadata.cancellationDateIso, '2026-11-27');
    assert.match(cancItem.description, /27 Nov 2026/);
  });

  it('hides dismissed suspended/cancelled items while state is unchanged, and re-shows them after a new status event', () => {
    const cancelledGym = makeGym({
      id: 'gym-canc',
      name: 'Pulse Studio',
      status: 'CANCELLED',
      cancelledAtIso: '2026-11-27',
      paymentStatus: 'CANCELLED',
    });

    const initialItems = buildPlatformActionCenterItems({
      gyms: [cancelledGym],
      overdueInvoices: [],
      payments: [],
      auditLogs: [],
      dismissedItems: [],
      todayIso: TODAY,
    });
    assert.equal(initialItems.length, 1);

    const dismissed: DismissedActionItemRecord[] = [
      {
        itemId: initialItems[0].id,
        gymId: 'gym-canc',
        category: 'CANCELLED_GYM',
        stateFingerprint: initialItems[0].stateFingerprint,
        dismissedByUserId: 'usr-super-1',
        dismissedAtIso: '2026-12-02T10:00:00.000Z',
      },
    ];

    // Same state -> remains dismissed
    const afterDismiss = buildPlatformActionCenterItems({
      gyms: [cancelledGym],
      overdueInvoices: [],
      payments: [],
      auditLogs: [],
      dismissedItems: dismissed,
      todayIso: TODAY,
    });
    assert.equal(afterDismiss.length, 0);

    // New status event in audit logs (e.g. reactivated then cancelled again) -> reappears!
    const newAuditEvent: AuditLogEntry = {
      id: 'aud-9999',
      scope: 'PLATFORM',
      gymId: 'gym-canc',
      actorUserId: 'usr-super-1',
      actorName: 'Super Admin',
      actorRole: 'SUPER_ADMIN',
      action: 'CANCEL_TENANT',
      targetType: 'GYM',
      targetId: 'gym-canc',
      details: 'Cancelled again',
      timestamp: '2026-12-02T12:00:00.000Z',
    };
    const afterNewEvent = buildPlatformActionCenterItems({
      gyms: [cancelledGym],
      overdueInvoices: [],
      payments: [],
      auditLogs: [newAuditEvent],
      dismissedItems: dismissed,
      todayIso: TODAY,
    });
    assert.equal(afterNewEvent.length, 1);
  });

  it('surfaces partially paid and outstanding balances with gymCode and Record Payment CTA, and never duplicates overdue alerts', () => {
    const partialGym = makeGym({
      id: 'gym-partial',
      gymCode: 'GF-MH-004',
      name: 'Partial Fitness',
      status: 'ACTIVE',
      paymentStatus: 'PARTIALLY_PAID',
      outstandingMinor: 150_000,
      nextBillingDateIso: '2026-12-28',
      openInvoiceDueDateIso: '2026-12-10',
    });

    const activeTrialFarOut = makeGym({
      id: 'gym-trial-ok',
      gymCode: 'GF-KA-009',
      name: 'Fresh Trial Gym',
      status: 'TRIAL',
      paymentStatus: 'TRIAL',
      outstandingMinor: 0,
      trialDaysRemaining: 14,
      trialExpired: false,
      nextBillingDateIso: '2026-12-16',
    });

    const items = buildPlatformActionCenterItems({
      gyms: [partialGym, activeTrialFarOut],
      overdueInvoices: [],
      payments: [],
      auditLogs: [],
      dismissedItems: [],
      todayIso: TODAY,
    });

    assert.equal(items.length, 1);
    assert.equal(items[0].gymId, 'gym-partial');
    assert.equal(items[0].gymCode, 'GF-MH-004');
    assert.equal(items[0].category, 'PARTIALLY_PAID');
    assert.equal(items[0].metadata.amountDueMinor, 150_000);
    assert.equal(items[0].primaryAction, 'RECORD_PAYMENT');
    assert.equal(items[0].secondaryAction, 'INSPECT_TENANT');
  });
});

describe('buildPlatformOwnerRequestActionItems — Centralised Gym Owner Requests', () => {
  const gyms = [
    {
      id: 'gym-1',
      gymCode: 'GF-KA-001',
      name: 'Meridian Athletic Club',
      ownerName: 'Rohan Mehta',
      ownerPhone: '+91 98450 11111',
    },
    {
      id: 'gym-2',
      gymCode: 'GF-MH-002',
      name: 'Foundry Strength',
      ownerName: 'Aisha Khan',
      ownerPhone: '+91 98200 22222',
    },
  ];

  const waPending: WhatsAppCreditPurchaseRecord = {
    id: 'wacp-1',
    gymId: 'gym-1',
    packId: 'wa-pack-1000',
    packLabel: '1,000 Credits Pack',
    credits: 1000,
    amountMinor: 49900,
    billingMode: 'PAYMENT_REFERENCE_VERIFICATION',
    status: 'PENDING_VERIFICATION',
    paymentReference: 'UTR-WA-998811',
    linkedSaasInvoiceId: null,
    linkedSaasPaymentId: null,
    requestedByUserId: 'usr-owner-1',
    requestedByName: 'Rohan Mehta',
    requestedAt: '2026-12-02T09:00:00.000Z',
    verifiedByUserId: null,
    verifiedByName: null,
    verifiedAt: null,
    rejectedReason: null,
    resolutionNote: null,
  };

  const waVerified: WhatsAppCreditPurchaseRecord = {
    ...waPending,
    id: 'wacp-verified',
    status: 'VERIFIED',
    verifiedByUserId: 'usr-admin',
    verifiedByName: 'Super Admin',
    verifiedAt: '2026-12-02T10:00:00.000Z',
  };

  const planSwitchAwaiting: PlanChangeRequestRecord = {
    id: 'pcr-1',
    requestNumber: 'PCR-2026-0001',
    gymId: 'gym-2',
    gymCode: 'GF-MH-002',
    gymName: 'Foundry Strength',
    ownerUserId: 'usr-owner-2',
    ownerName: 'Aisha Khan',
    ownerPhone: '+91 98200 22222',
    ownerEmail: 'aisha@foundry.in',
    currentPlanId: 'plan-starter',
    currentPlanName: 'GymFlow Starter',
    currentBillingInterval: 'MONTHLY',
    requestedPlanId: 'plan-growth',
    requestedPlanName: 'GymFlow Growth',
    requestedBillingInterval: 'YEARLY',
    changeType: 'UPGRADE',
    currentPlanPriceMinor: 199900,
    requestedPlanPriceMinor: 3999900,
    prorationCreditMinor: 100000,
    amountPayableMinor: 3899900,
    refundIssuedMinor: 0,
    requiresPaymentVerification: true,
    financialTreatmentNote: 'Prorated upgrade',
    addedFeatures: [],
    removedFeatures: [],
    requestedEnabledFeatures: [],
    requestedLimits: {
      maxActiveMembers: 500,
      maxStaff: 10,
      maxBranches: 3,
    },
    transactionReference: 'UTR-PLAN-554433',
    paymentMethod: 'UPI',
    paymentDateIso: '2026-12-02',
    ownerNotes: 'Upgrading to yearly growth plan',
    paymentVerificationState: 'UNVERIFIED',
    verifiedAmountMinor: null,
    verifiedPaymentMethod: null,
    verifiedPaymentDateIso: null,
    verifiedTransactionReference: null,
    verifiedByUserId: null,
    verifiedByName: null,
    verifiedAt: null,
    verificationNotes: null,
    status: 'PAYMENT_AWAITING_VERIFICATION',
    requestedAt: '2026-12-02T10:30:00.000Z',
    requestedDateIso: '2026-12-02',
    effectiveDateIso: null,
    newPeriodEndDateIso: null,
    approvedByUserId: null,
    approvedByName: null,
    approvedAt: null,
    rejectedByUserId: null,
    rejectedByName: null,
    rejectedAt: null,
    rejectionReason: null,
    cancelledByUserId: null,
    cancelledByName: null,
    cancelledAt: null,
    invoiceId: null,
    invoiceNumber: null,
    paymentId: null,
    planChangeHistoryId: null,
  };

  const planSwitchApproved: PlanChangeRequestRecord = {
    ...planSwitchAwaiting,
    id: 'pcr-approved',
    requestNumber: 'PCR-2026-0002',
    status: 'APPROVED',
  };

  const openTicket: SupportTicketRecord = {
    id: 'tkt-1',
    ticketNumber: 'TKT-2026-0001',
    gymId: 'gym-1',
    gymName: 'Meridian Athletic Club',
    ownerUserId: 'usr-owner-1',
    ownerName: 'Rohan Mehta',
    category: 'TECHNICAL_ISSUE',
    subject: 'Twice payment done',
    description: 'Charged twice on UPI',
    status: 'OPEN',
    assignedToUserId: undefined,
    assignedToName: undefined,
    createdAt: '2026-12-02T11:00:00.000Z',
    updatedAt: '2026-12-02T11:00:00.000Z',
    messages: [],
    history: [],
  };

  const closedTicket: SupportTicketRecord = {
    ...openTicket,
    id: 'tkt-closed',
    ticketNumber: 'TKT-2026-0002',
    status: 'CLOSED',
  };

  it('includes all 3 unresolved owner request types, excludes resolved/closed/approved items, deduplicates, and sorts priority + newest first', () => {
    const result = buildPlatformOwnerRequestActionItems({
      gyms,
      whatsappCreditPurchases: [waPending, waPending, waVerified], // duplicate waPending + resolved waVerified
      planChangeRequests: [planSwitchAwaiting, planSwitchApproved],
      supportTickets: [openTicket, closedTicket],
      ignoredRecords: [],
    });

    assert.equal(result.activeRequests.length, 3);
    assert.equal(result.summary.pendingWhatsAppCreditRequests, 1);
    assert.equal(result.summary.pendingPlanSwitchRequests, 1);
    assert.equal(result.summary.openSupportTickets, 1);
    assert.equal(result.summary.unresolvedTotal, 3);
    assert.equal(result.summary.ignoredRequestsCount, 0);

    // Priority tier 1 (payment verification needed) comes before tier 2 (regular open ticket),
    // and within tier 1, newer planSwitchAwaiting (10:30) precedes older waPending (09:00)
    assert.equal(result.activeRequests[0].requestId, 'pcr-1');
    assert.equal(result.activeRequests[0].typeLabel, 'New Plan Switch Request');
    assert.equal(result.activeRequests[0].actionLabel, 'Review Request');
    assert.equal(result.activeRequests[0].targetSection, 'plans');
    assert.equal(result.activeRequests[0].needsPaymentVerification, true);
    assert.equal(result.activeRequests[0].details.paymentReference, 'UTR-PLAN-554433');

    assert.equal(result.activeRequests[1].requestId, 'wacp-1');
    assert.equal(result.activeRequests[1].typeLabel, 'New WhatsApp Credit Request');
    assert.equal(result.activeRequests[1].actionLabel, 'Review Request');
    assert.equal(result.activeRequests[1].targetSection, 'revenue');
    assert.equal(result.activeRequests[1].gymCode, 'GF-KA-001');
    assert.equal(result.activeRequests[1].ownerPhone, '+91 98450 11111');
    assert.equal(result.activeRequests[1].details.credits, 1000);
    assert.equal(result.activeRequests[1].details.paymentReference, 'UTR-WA-998811');

    assert.equal(result.activeRequests[2].requestId, 'tkt-1');
    assert.equal(result.activeRequests[2].typeLabel, 'New Support Ticket');
    assert.equal(result.activeRequests[2].actionLabel, 'View Ticket');
    assert.equal(result.activeRequests[2].targetSection, 'support');
    assert.equal(result.activeRequests[2].details.ticketNumber, 'TKT-2026-0001');
    assert.equal(result.activeRequests[2].details.subject, 'Twice payment done');
  });

  it('separates ignored requests into ignoredRequests with audit attribution without deleting or mutating source records, and restores cleanly', () => {
    const ignoredRecord: IgnoredActionCenterRequestRecord = {
      id: 'acign-1',
      key: buildActionCenterRequestKey('WHATSAPP_CREDIT_REQUEST', 'wacp-1'),
      requestType: 'WHATSAPP_CREDIT_REQUEST',
      requestId: 'wacp-1',
      gymId: 'gym-1',
      ignoredByUserId: 'usr-admin',
      ignoredByName: 'Platform Super Admin',
      ignoredAt: '2026-12-02T12:00:00.000Z',
      note: 'Waiting for bank confirmation',
    };

    const withIgnore = buildPlatformOwnerRequestActionItems({
      gyms,
      whatsappCreditPurchases: [waPending],
      planChangeRequests: [planSwitchAwaiting],
      supportTickets: [openTicket],
      ignoredRecords: [ignoredRecord],
    });

    assert.equal(withIgnore.activeRequests.length, 2);
    assert.equal(
      withIgnore.activeRequests.some((r) => r.requestId === 'wacp-1'),
      false
    );
    assert.equal(withIgnore.ignoredRequests.length, 1);
    assert.equal(withIgnore.ignoredRequests[0].requestId, 'wacp-1');
    assert.equal(withIgnore.ignoredRequests[0].ignoredByName, 'Platform Super Admin');
    assert.equal(withIgnore.ignoredRequests[0].ignoreNote, 'Waiting for bank confirmation');
    assert.equal(withIgnore.ignoredRequests[0].isResolved, false);
    assert.equal(withIgnore.summary.pendingWhatsAppCreditRequests, 0);
    assert.equal(withIgnore.summary.ignoredRequestsCount, 1);
    assert.equal(waPending.status, 'PENDING_VERIFICATION');

    // Removing the ignore record restores it immediately
    const restored = buildPlatformOwnerRequestActionItems({
      gyms,
      whatsappCreditPurchases: [waPending],
      planChangeRequests: [planSwitchAwaiting],
      supportTickets: [openTicket],
      ignoredRecords: [],
    });

    assert.equal(restored.activeRequests.length, 3);
    assert.equal(restored.ignoredRequests.length, 0);
    assert.equal(restored.summary.pendingWhatsAppCreditRequests, 1);
  });
});

