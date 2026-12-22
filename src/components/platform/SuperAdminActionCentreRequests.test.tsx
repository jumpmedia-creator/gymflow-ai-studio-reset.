import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SuperAdminActionCentreRequests } from './SuperAdminActionCentreRequests.tsx';
import type {
  PlatformIgnoredOwnerRequestItem,
  PlatformOwnerRequestActionItem,
  PlatformOwnerRequestSummary,
} from '../../services/calculations/platformActionCenter.ts';

describe('SuperAdminActionCentreRequests UI — Centralised Gym Owner Requests', () => {
  const activeRequests: PlatformOwnerRequestActionItem[] = [
    {
      id: 'WHATSAPP_CREDIT_REQUEST:wacp-101',
      requestId: 'wacp-101',
      requestType: 'WHATSAPP_CREDIT_REQUEST',
      typeLabel: 'New WhatsApp Credit Request',
      priorityTier: 1,
      needsPaymentVerification: true,
      gymId: 'gym-1',
      gymCode: 'GF-KA-001',
      gymName: 'GymRox Fitness',
      ownerName: 'Wazid',
      ownerPhone: '+91 98450 55555',
      status: 'PENDING_VERIFICATION',
      statusLabel: 'Pending Verification',
      submittedAt: '2026-12-08T10:15:00.000Z',
      updatedAt: '2026-12-08T10:15:00.000Z',
      summary: '1,000 Credits Pack (1,000 credits)',
      actionLabel: 'Review Request',
      targetSection: 'revenue',
      details: {
        packLabel: '1,000 Credits Pack',
        credits: 1000,
        amountMinor: 49900,
        billingMode: 'PAYMENT_REFERENCE_VERIFICATION',
        paymentReference: 'UTR-WA-445566',
      },
    },
    {
      id: 'PLAN_SWITCH_REQUEST:pcr-202',
      requestId: 'pcr-202',
      requestType: 'PLAN_SWITCH_REQUEST',
      typeLabel: 'New Plan Switch Request',
      priorityTier: 1,
      needsPaymentVerification: true,
      gymId: 'gym-2',
      gymCode: 'GF-MH-002',
      gymName: 'Foundry Strength',
      ownerName: 'Aisha Khan',
      ownerPhone: '+91 98200 66666',
      status: 'PAYMENT_AWAITING_VERIFICATION',
      statusLabel: 'Payment Awaiting Verification',
      submittedAt: '2026-12-08T09:30:00.000Z',
      updatedAt: '2026-12-08T09:30:00.000Z',
      summary: 'GymFlow Starter -> GymFlow Growth',
      actionLabel: 'Review Request',
      targetSection: 'plans',
      details: {
        requestNumber: 'PCR-2026-0099',
        currentPlanName: 'GymFlow Starter',
        currentBillingInterval: 'MONTHLY',
        requestedPlanName: 'GymFlow Growth',
        requestedBillingInterval: 'YEARLY',
        changeType: 'UPGRADE',
        amountPayableMinor: 3899900,
        paymentVerificationState: 'UNVERIFIED',
        paymentReference: 'UTR-PLAN-778899',
      },
    },
    {
      id: 'SUPPORT_TICKET:tkt-303',
      requestId: 'tkt-303',
      requestType: 'SUPPORT_TICKET',
      typeLabel: 'New Support Ticket',
      priorityTier: 2,
      needsPaymentVerification: false,
      gymId: 'gym-1',
      gymCode: 'GF-KA-001',
      gymName: 'GymRox Fitness',
      ownerName: 'Wazid',
      ownerPhone: '+91 98450 55555',
      status: 'OPEN',
      statusLabel: 'Open',
      submittedAt: '2026-12-08T08:45:00.000Z',
      updatedAt: '2026-12-08T08:45:00.000Z',
      summary: 'Twice payment done',
      actionLabel: 'View Ticket',
      targetSection: 'support',
      details: {
        ticketNumber: 'TKT-2026-0088',
        category: 'TECHNICAL_ISSUE',
        categoryLabel: 'Technical Issue',
        subject: 'Twice payment done',
      },
    },
  ];

  const ignoredRequests: PlatformIgnoredOwnerRequestItem[] = [
    {
      ...activeRequests[2],
      id: 'SUPPORT_TICKET:tkt-ignored',
      requestId: 'tkt-ignored',
      isResolved: false,
      ignoredByUserId: 'usr-sa-1',
      ignoredByName: 'Platform Admin',
      ignoredAt: '2026-12-08T11:00:00.000Z',
      ignoreNote: 'Tracked offline',
    },
  ];

  const summary: PlatformOwnerRequestSummary = {
    pendingWhatsAppCreditRequests: 1,
    pendingPlanSwitchRequests: 1,
    openSupportTickets: 1,
    unresolvedTotal: 3,
    ignoredRequestsCount: 1,
  };

  it('renders all 3 owner request types, Gym IDs, summary counters, direct action buttons, and Ignore option', () => {
    const html = renderToStaticMarkup(
      <SuperAdminActionCentreRequests
        ownerRequests={activeRequests}
        ignoredRequests={ignoredRequests}
        summary={summary}
        busyRequestKey={null}
        onOpenRequest={() => {}}
        onIgnoreRequest={async () => {}}
        onRestoreRequest={async () => {}}
      />
    );

    // Header & unresolved badge + Ignored History toggle
    assert.ok(html.includes('Gym Owner Requests'));
    assert.ok(html.includes('3 unresolved'));
    assert.ok(html.includes('Ignored History (1)'));

    // 4 summary counter labels
    assert.ok(html.includes('Pending WhatsApp Credit Requests'));
    assert.ok(html.includes('Pending Plan Switch Requests'));
    assert.ok(html.includes('Open Support Tickets'));
    assert.ok(html.includes('Ignored Requests'));

    // WhatsApp Credit Request details
    assert.ok(html.includes('New WhatsApp Credit Request'));
    assert.ok(html.includes('GymRox Fitness'));
    assert.ok(html.includes('GF-KA-001'));
    assert.ok(html.includes('+91 98450 55555'));
    assert.ok(html.includes('1,000 Credits Pack'));
    assert.ok(html.includes('UTR-WA-445566'));

    // Plan Switch Request details
    assert.ok(html.includes('New Plan Switch Request'));
    assert.ok(html.includes('Foundry Strength'));
    assert.ok(html.includes('GF-MH-002'));
    assert.ok(html.includes('GymFlow Starter'));
    assert.ok(html.includes('GymFlow Growth'));
    assert.ok(html.includes('UTR-PLAN-778899'));

    // Support Ticket details
    assert.ok(html.includes('New Support Ticket'));
    assert.ok(html.includes('TKT-2026-0088'));
    assert.ok(html.includes('Technical Issue'));
    assert.ok(html.includes('Twice payment done'));

    // Direct actions & Ignore buttons
    assert.ok(html.includes('Review Request'));
    assert.ok(html.includes('View Ticket'));
    assert.ok(html.includes('Ignore'));
  });

  it('renders clean empty state when no owner requests are pending', () => {
    const html = renderToStaticMarkup(
      <SuperAdminActionCentreRequests
        ownerRequests={[]}
        ignoredRequests={[]}
        summary={{
          pendingWhatsAppCreditRequests: 0,
          pendingPlanSwitchRequests: 0,
          openSupportTickets: 0,
          unresolvedTotal: 0,
          ignoredRequestsCount: 0,
        }}
        busyRequestKey={null}
        onOpenRequest={() => {}}
        onIgnoreRequest={async () => {}}
        onRestoreRequest={async () => {}}
      />
    );

    assert.ok(html.includes('0 unresolved'));
    assert.ok(html.includes('No pending Gym Owner requests'));
  });
});
