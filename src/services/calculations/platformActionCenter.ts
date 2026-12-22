import {
  SUPPORT_TICKET_CATEGORIES,
  SUPPORT_TICKET_STATUSES,
  type AuditLogEntry,
  type BillingInterval,
  type GymStatus,
  type PlanChangePaymentVerificationState,
  type PlanChangeRequestRecord,
  type PlanChangeRequestStatus,
  type SaasPlanChangeType,
  type SaasSubscription,
  type SupportTicketCategory,
  type SupportTicketRecord,
  type SupportTicketStatus,
  type WhatsAppCreditPurchaseBillingMode,
  type WhatsAppCreditPurchaseRecord,
  type WhatsAppCreditPurchaseStatus,
} from '../../types/saas.ts';
import {
  diffCalendarDays,
  formatDisplayDate,
  isValidIsoDate,
} from './dateCalculations.ts';
import { formatCurrencyMinor } from './paymentCalculations.ts';
import {
  formatBillingIntervalLabel,
  formatPlanWithCycle,
  type SaasDisplayStatus,
} from './saasBillingCalculations.ts';

function formatSaasDisplayStatusLabel(status: SaasDisplayStatus): string {
  switch (status) {
    case 'PAID':
      return 'Paid';
    case 'DUE_SOON':
      return 'Due Soon';
    case 'DUE_TODAY':
      return 'Due Today';
    case 'PARTIALLY_PAID':
      return 'Partially Paid';
    case 'OVERDUE':
      return 'Overdue';
    case 'TRIAL':
      return 'Trial';
    case 'TRIAL_EXPIRED':
      return 'Trial Expired';
    case 'PENDING':
      return 'Pending';
    case 'REFUNDED':
      return 'Refunded';
    case 'CANCELLED':
      return 'Cancelled';
    default:
      return status;
  }
}

export const ACTION_CENTER_EXPIRY_WINDOW_DAYS = 7;

export type PlatformActionCategory =
  | 'UPCOMING_EXPIRY'
  | 'TRIAL_EXPIRED'
  | 'OVERDUE_PAYMENT'
  | 'PARTIALLY_PAID'
  | 'OUTSTANDING_BALANCE'
  | 'SUSPENDED_GYM'
  | 'CANCELLED_GYM'
  | 'FAILED_PAYMENT';

export type PlatformActionType =
  | 'INSPECT_TENANT'
  | 'REVIEW_BILLING'
  | 'RECORD_PAYMENT';

export interface DismissedActionItemRecord {
  itemId: string;
  gymId: string;
  category: 'SUSPENDED_GYM' | 'CANCELLED_GYM';
  stateFingerprint: string;
  dismissedByUserId: string;
  dismissedAtIso: string;
}

export interface PlatformActionCenterGymInput {
  id: string;
  gymCode?: string;
  name: string;
  status: GymStatus;
  createdAtIso: string;
  cancelledAtIso: string | null;
  subscription: SaasSubscription | null;
  paymentStatus: SaasDisplayStatus;
  outstandingMinor: number;
  nextBillingDateIso: string | null;
  openInvoiceDueDateIso?: string | null;
  trialDaysRemaining: number | null;
  trialExpired: boolean;
  canRecordPayment?: boolean;
}

export interface PlatformActionCenterOverdueInvoiceInput {
  id: string;
  invoiceNumber?: string;
  gymId: string;
  gymCode?: string;
  gymName: string;
  balanceDueMinor: number;
  dueDateIso: string;
}

export interface PlatformActionCenterPaymentInput {
  id: string;
  gymId: string;
  gymCode?: string;
  gymName: string;
  status: string;
  paymentDateIso: string;
}

export interface PlatformActionItem {
  id: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  category: PlatformActionCategory;
  statusLabel: string;
  title: string;
  description: string;
  gymId: string;
  gymCode?: string;
  gymName: string;
  targetSection: 'gyms' | 'revenue';
  actionLabel: string;
  primaryAction: PlatformActionType;
  secondaryAction?: PlatformActionType;
  canRecordPayment?: boolean;
  canIgnore: boolean;
  stateFingerprint: string;
  metadata: {
    planLabel?: string;
    expiryDateIso?: string | null;
    daysRemaining?: number | null;
    paymentStatusLabel?: string;
    suspensionReason?: string | null;
    cancellationDateIso?: string | null;
    invoiceNumber?: string;
    amountOverdueMinor?: number;
    amountDueMinor?: number;
    dueDateIso?: string | null;
  };
}

export function isIgnorableActionCategory(
  category: PlatformActionCategory
): category is 'SUSPENDED_GYM' | 'CANCELLED_GYM' {
  return category === 'SUSPENDED_GYM' || category === 'CANCELLED_GYM';
}

function getLatestStatusEventFingerprint(
  gymId: string,
  status: GymStatus,
  cancelledAtIso: string | null,
  auditLogs: AuditLogEntry[]
): string {
  const relevantActions = new Set([
    'SUSPEND_TENANT',
    'REACTIVATE_TENANT',
    'CANCEL_TENANT',
    'GYM_STATUS_SUSPENDED',
    'GYM_STATUS_ACTIVE',
    'GYM_STATUS_CANCELLED',
    'UPDATE_GYM_TENANT',
    'CREATE_GYM_TENANT',
  ]);
  const latestEvent = auditLogs.find(
    (log) => log.gymId === gymId && relevantActions.has(log.action)
  );
  return [
    status,
    cancelledAtIso ?? '',
    latestEvent?.id ?? 'seed',
    latestEvent?.timestamp ?? '',
  ].join('|');
}

function getLatestSuspensionReason(
  gym: PlatformActionCenterGymInput,
  overdueInvoices: PlatformActionCenterOverdueInvoiceInput[],
  auditLogs: AuditLogEntry[]
): string {
  const gymOverdue = overdueInvoices.filter((inv) => inv.gymId === gym.id);
  if (gymOverdue.length > 0) {
    const totalOverdue = gymOverdue.reduce(
      (sum, inv) => sum + inv.balanceDueMinor,
      0
    );
    return `${gymOverdue.length} overdue ${
      gymOverdue.length === 1 ? 'invoice' : 'invoices'
    } (${formatCurrencyMinor(totalOverdue, 'INR')} unpaid).`;
  }
  if (gym.outstandingMinor > 0) {
    return `Unpaid platform balance of ${formatCurrencyMinor(gym.outstandingMinor, 'INR')}.`;
  }
  const suspendLog = auditLogs.find(
    (log) =>
      log.gymId === gym.id &&
      (log.action === 'SUSPEND_TENANT' ||
        log.action === 'GYM_STATUS_SUSPENDED' ||
        (log.action === 'UPDATE_GYM_TENANT' && /suspend/i.test(log.details)))
  );
  if (suspendLog?.details) {
    return suspendLog.details;
  }
  return 'Tenant access and kiosk check-ins are paused.';
}

function formatPlanLabel(
  subscription: { planName: string; billingInterval: BillingInterval } | null
): string {
  if (!subscription) return 'No active plan';
  return formatPlanWithCycle(subscription.planName, subscription.billingInterval);
}

/**
 * Pure, deterministic Super Admin Action Center evaluator.
 * Covers:
 * - Overdue invoices / subscriptions (excluding active non-expired trial tenants)
 * - Trial expired requiring payment
 * - Partially paid tenants with remaining balance
 * - Outstanding open invoice balances requiring payment follow-up
 * - Upcoming Trial / Paid Subscription Expiry (within next 7 days: 0..7)
 * - Suspended Tenants (distinct status, ignorable)
 * - Cancelled Tenants (distinct status, ignorable)
 * - Failed SaaS payments
 *
 * Avoids duplicating billing follow-up alerts for the same tenant across overlapping
 * payment categories while keeping suspended/cancelled lifecycle notices clearly separated.
 */
export function buildPlatformActionCenterItems(params: {
  gyms: PlatformActionCenterGymInput[];
  overdueInvoices: PlatformActionCenterOverdueInvoiceInput[];
  payments: PlatformActionCenterPaymentInput[];
  auditLogs: AuditLogEntry[];
  dismissedItems: DismissedActionItemRecord[];
  todayIso: string;
}): PlatformActionItem[] {
  const {
    gyms,
    overdueInvoices,
    payments,
    auditLogs,
    dismissedItems,
    todayIso,
  } = params;

  const gymById = new Map<string, PlatformActionCenterGymInput>();
  for (const g of gyms) {
    gymById.set(g.id, g);
  }

  const dismissedByItemId = new Map<string, DismissedActionItemRecord>();
  for (const record of dismissedItems) {
    dismissedByItemId.set(record.itemId, record);
  }

  const isCurrentlyDismissed = (
    itemId: string,
    category: PlatformActionCategory,
    stateFingerprint: string
  ): boolean => {
    if (!isIgnorableActionCategory(category)) return false;
    const match = dismissedByItemId.get(itemId);
    if (!match) return false;
    return (
      match.category === category && match.stateFingerprint === stateFingerprint
    );
  };

  const items: PlatformActionItem[] = [];
  const gymsWithBillingFollowUp = new Set<string>();

  // 1. Overdue SaaS Invoices (CRITICAL — never ignorable; never treat an active non-expired trial as overdue paid)
  for (const inv of overdueInvoices) {
    const matchedGym = gymById.get(inv.gymId);
    if (matchedGym && matchedGym.status === 'TRIAL' && !matchedGym.trialExpired) {
      continue;
    }
    const invoiceNumber = (inv.invoiceNumber || inv.id).toUpperCase();
    gymsWithBillingFollowUp.add(inv.gymId);
    items.push({
      id: `act-overdue-${inv.id}`,
      severity: 'CRITICAL',
      category: 'OVERDUE_PAYMENT',
      statusLabel: 'Overdue Payment',
      title: `${inv.gymName} · Invoice ${invoiceNumber}`,
      description: `Invoice ${invoiceNumber} · ${formatCurrencyMinor(inv.balanceDueMinor, 'INR')} overdue · Due ${formatDisplayDate(inv.dueDateIso)}`,
      gymId: inv.gymId,
      gymCode: inv.gymCode ?? matchedGym?.gymCode,
      gymName: inv.gymName,
      targetSection: 'revenue',
      actionLabel: 'Review Billing',
      primaryAction: 'INSPECT_TENANT',
      secondaryAction: 'REVIEW_BILLING',
      canRecordPayment: matchedGym?.canRecordPayment ?? true,
      canIgnore: false,
      stateFingerprint: `OVERDUE|${inv.id}|${inv.balanceDueMinor}|${inv.dueDateIso}`,
      metadata: {
        planLabel: matchedGym ? formatPlanLabel(matchedGym.subscription) : undefined,
        invoiceNumber,
        amountOverdueMinor: inv.balanceDueMinor,
        amountDueMinor: inv.balanceDueMinor,
        dueDateIso: inv.dueDateIso,
        paymentStatusLabel: 'Overdue',
      },
    });
  }

  for (const gym of gyms) {
    const planLabel = formatPlanLabel(gym.subscription);
    const paymentStatusLabel = formatSaasDisplayStatusLabel(gym.paymentStatus);
    const isActiveNonExpiredTrial = gym.status === 'TRIAL' && !gym.trialExpired;

    // 2. Trial Expired (CRITICAL — never ignorable)
    if (gym.status === 'TRIAL' && gym.trialExpired) {
      const expiryIso = gym.nextBillingDateIso ?? gym.subscription?.endDateIso ?? null;
      const amountDue = gym.outstandingMinor > 0 ? gym.outstandingMinor : (gym.subscription?.priceMinor ?? 0);
      gymsWithBillingFollowUp.add(gym.id);
      items.push({
        id: `act-trial-expired-${gym.id}`,
        severity: 'CRITICAL',
        category: 'TRIAL_EXPIRED',
        statusLabel: 'Trial Expired',
        title: `${gym.name} · Free trial expired`,
        description: `${planLabel} · Trial ended ${formatDisplayDate(expiryIso)} · Payment required to restore access.`,
        gymId: gym.id,
        gymCode: gym.gymCode,
        gymName: gym.name,
        targetSection: 'revenue',
        actionLabel: 'Review Billing',
        primaryAction: 'REVIEW_BILLING',
        secondaryAction: 'RECORD_PAYMENT',
        canRecordPayment: gym.canRecordPayment ?? true,
        canIgnore: false,
        stateFingerprint: `TRIAL_EXPIRED|${gym.id}|${expiryIso ?? ''}`,
        metadata: {
          planLabel,
          expiryDateIso: expiryIso,
          dueDateIso: expiryIso,
          amountDueMinor: amountDue,
          daysRemaining: gym.trialDaysRemaining ?? 0,
          paymentStatusLabel,
        },
      });
    }

    // 3. Partially Paid Tenants (WARNING — deduplicated if already listed under overdue invoice)
    if (
      !gymsWithBillingFollowUp.has(gym.id) &&
      gym.status !== 'CANCELLED' &&
      !isActiveNonExpiredTrial &&
      gym.paymentStatus === 'PARTIALLY_PAID' &&
      gym.outstandingMinor > 0
    ) {
      const dueIso = gym.openInvoiceDueDateIso ?? gym.nextBillingDateIso ?? gym.subscription?.endDateIso ?? null;
      gymsWithBillingFollowUp.add(gym.id);
      items.push({
        id: `act-partial-${gym.id}`,
        severity: 'WARNING',
        category: 'PARTIALLY_PAID',
        statusLabel: 'Partially Paid',
        title: `${gym.name} · Balance remaining`,
        description: `${planLabel} · ${formatCurrencyMinor(gym.outstandingMinor, 'INR')} remaining${dueIso ? ` · Due ${formatDisplayDate(dueIso)}` : ''}`,
        gymId: gym.id,
        gymCode: gym.gymCode,
        gymName: gym.name,
        targetSection: 'revenue',
        actionLabel: 'Record Payment',
        primaryAction: 'RECORD_PAYMENT',
        secondaryAction: 'INSPECT_TENANT',
        canRecordPayment: gym.canRecordPayment ?? true,
        canIgnore: false,
        stateFingerprint: `PARTIAL|${gym.id}|${gym.outstandingMinor}|${dueIso ?? ''}`,
        metadata: {
          planLabel,
          amountDueMinor: gym.outstandingMinor,
          amountOverdueMinor: gym.outstandingMinor,
          dueDateIso: dueIso,
          paymentStatusLabel,
        },
      });
    }

    // 4. Outstanding Open Invoice Balance / Payment Follow-up (deduplicated; never active trial)
    if (
      !gymsWithBillingFollowUp.has(gym.id) &&
      gym.status !== 'CANCELLED' &&
      !isActiveNonExpiredTrial &&
      gym.outstandingMinor > 0
    ) {
      const dueIso = gym.openInvoiceDueDateIso ?? gym.nextBillingDateIso ?? gym.subscription?.endDateIso ?? null;
      gymsWithBillingFollowUp.add(gym.id);
      items.push({
        id: `act-outstanding-${gym.id}`,
        severity: 'WARNING',
        category: 'OUTSTANDING_BALANCE',
        statusLabel: 'Payment Follow-up',
        title: `${gym.name} · Outstanding balance`,
        description: `${planLabel} · ${formatCurrencyMinor(gym.outstandingMinor, 'INR')} due${dueIso ? ` · Due ${formatDisplayDate(dueIso)}` : ''}`,
        gymId: gym.id,
        gymCode: gym.gymCode,
        gymName: gym.name,
        targetSection: 'revenue',
        actionLabel: 'Record Payment',
        primaryAction: 'RECORD_PAYMENT',
        secondaryAction: 'INSPECT_TENANT',
        canRecordPayment: gym.canRecordPayment ?? true,
        canIgnore: false,
        stateFingerprint: `OUTSTANDING|${gym.id}|${gym.outstandingMinor}|${dueIso ?? ''}`,
        metadata: {
          planLabel,
          amountDueMinor: gym.outstandingMinor,
          amountOverdueMinor: gym.outstandingMinor,
          dueDateIso: dueIso,
          paymentStatusLabel,
        },
      });
    }

    // 5. Upcoming Trial / Paid Subscription Expiry (within next 7 days: 0..7) — deduplicated against billing follow-up
    if (
      !gymsWithBillingFollowUp.has(gym.id) &&
      ((gym.status === 'TRIAL' && !gym.trialExpired) ||
        (gym.status === 'ACTIVE' && gym.subscription?.status === 'ACTIVE'))
    ) {
      const expiryIso = gym.subscription?.endDateIso ?? gym.nextBillingDateIso;
      if (expiryIso && isValidIsoDate(expiryIso)) {
        const daysLeft = diffCalendarDays(todayIso, expiryIso);
        if (daysLeft >= 0 && daysLeft <= ACTION_CENTER_EXPIRY_WINDOW_DAYS) {
          const isTrial = gym.status === 'TRIAL';
          const daysText =
            daysLeft === 0
              ? 'Expires today'
              : daysLeft === 1
                ? '1 day remaining'
                : `${daysLeft} days remaining`;
          const renewalAmount = gym.subscription?.priceMinor ?? 0;

          items.push({
            id: `act-expiring-${gym.id}`,
            severity: 'WARNING',
            category: 'UPCOMING_EXPIRY',
            statusLabel: isTrial ? 'Trial Expiring Soon' : 'Subscription Expiring Soon',
            title: `${gym.name} · ${daysText}`,
            description: `${planLabel} · ${
              isTrial ? 'Trial ends' : 'Next billing'
            } ${formatDisplayDate(expiryIso)} · Status: ${paymentStatusLabel}`,
            gymId: gym.id,
            gymCode: gym.gymCode,
            gymName: gym.name,
            targetSection: 'gyms',
            actionLabel: 'View Details',
            primaryAction: 'INSPECT_TENANT',
            secondaryAction: 'RECORD_PAYMENT',
            canRecordPayment: gym.canRecordPayment ?? true,
            canIgnore: false,
            stateFingerprint: `EXPIRING|${gym.id}|${expiryIso}|${gym.status}`,
            metadata: {
              planLabel,
              expiryDateIso: expiryIso,
              dueDateIso: expiryIso,
              amountDueMinor: renewalAmount,
              daysRemaining: daysLeft,
              paymentStatusLabel,
            },
          });
        }
      }
    }

    // 6. Suspended Tenants (distinct lifecycle status — Ignorable)
    if (gym.status === 'SUSPENDED') {
      const itemId = `act-suspended-${gym.id}`;
      const stateFingerprint = getLatestStatusEventFingerprint(
        gym.id,
        gym.status,
        gym.cancelledAtIso,
        auditLogs
      );
      if (!isCurrentlyDismissed(itemId, 'SUSPENDED_GYM', stateFingerprint)) {
        const suspensionReason = getLatestSuspensionReason(
          gym,
          overdueInvoices,
          auditLogs
        );
        items.push({
          id: itemId,
          severity: 'CRITICAL',
          category: 'SUSPENDED_GYM',
          statusLabel: 'Suspended Tenant',
          title: `${gym.name} is suspended`,
          description: suspensionReason,
          gymId: gym.id,
          gymCode: gym.gymCode,
          gymName: gym.name,
          targetSection: 'gyms',
          actionLabel: 'View Details',
          primaryAction: 'INSPECT_TENANT',
          canRecordPayment: gym.canRecordPayment,
          canIgnore: true,
          stateFingerprint,
          metadata: {
            planLabel,
            suspensionReason,
            amountDueMinor: gym.outstandingMinor > 0 ? gym.outstandingMinor : undefined,
            paymentStatusLabel,
          },
        });
      }
    }

    // 7. Cancelled Tenants (distinct lifecycle status — Ignorable)
    if (gym.status === 'CANCELLED') {
      const itemId = `act-cancelled-${gym.id}`;
      const stateFingerprint = getLatestStatusEventFingerprint(
        gym.id,
        gym.status,
        gym.cancelledAtIso,
        auditLogs
      );
      if (!isCurrentlyDismissed(itemId, 'CANCELLED_GYM', stateFingerprint)) {
        const cancelDateText = gym.cancelledAtIso
          ? `Cancelled on ${formatDisplayDate(gym.cancelledAtIso)}`
          : 'Subscription cancelled';
        items.push({
          id: itemId,
          severity: 'INFO',
          category: 'CANCELLED_GYM',
          statusLabel: 'Cancelled Tenant',
          title: `${gym.name} is cancelled`,
          description: `${cancelDateText}${planLabel !== 'No active plan' ? ` · Previous plan: ${planLabel}` : ''}`,
          gymId: gym.id,
          gymCode: gym.gymCode,
          gymName: gym.name,
          targetSection: 'gyms',
          actionLabel: 'View Details',
          primaryAction: 'INSPECT_TENANT',
          canRecordPayment: false,
          canIgnore: true,
          stateFingerprint,
          metadata: {
            planLabel,
            cancellationDateIso: gym.cancelledAtIso,
            paymentStatusLabel,
          },
        });
      }
    }
  }

  // 8. Failed SaaS Payments (if any exist — never ignorable)
  for (const pay of payments) {
    if (pay.status === 'FAILED') {
      const matchedGym = gymById.get(pay.gymId);
      items.push({
        id: `act-failed-pay-${pay.id}`,
        severity: 'WARNING',
        category: 'FAILED_PAYMENT',
        statusLabel: 'Failed Payment',
        title: `${pay.gymName} · Failed SaaS payment`,
        description: `Payment ${pay.id.toUpperCase()} on ${formatDisplayDate(pay.paymentDateIso)} failed to settle.`,
        gymId: pay.gymId,
        gymCode: pay.gymCode ?? matchedGym?.gymCode,
        gymName: pay.gymName,
        targetSection: 'revenue',
        actionLabel: 'Review Billing',
        primaryAction: 'INSPECT_TENANT',
        secondaryAction: 'REVIEW_BILLING',
        canRecordPayment: matchedGym?.canRecordPayment,
        canIgnore: false,
        stateFingerprint: `FAILED_PAY|${pay.id}`,
        metadata: {
          invoiceNumber: pay.id.toUpperCase(),
          dueDateIso: pay.paymentDateIso,
        },
      });
    }
  }

  return items;
}

// ============================================================================
// CENTRALISED GYM OWNER REQUESTS IN SUPER ADMIN ACTION CENTRE
// ============================================================================

export type PlatformOwnerRequestType =
  | 'WHATSAPP_CREDIT_REQUEST'
  | 'PLAN_SWITCH_REQUEST'
  | 'SUPPORT_TICKET';

export const PLATFORM_OWNER_REQUEST_TYPES: ReadonlyArray<PlatformOwnerRequestType> = [
  'WHATSAPP_CREDIT_REQUEST',
  'PLAN_SWITCH_REQUEST',
  'SUPPORT_TICKET',
];

export function isValidPlatformOwnerRequestType(
  value: unknown
): value is PlatformOwnerRequestType {
  return (
    value === 'WHATSAPP_CREDIT_REQUEST' ||
    value === 'PLAN_SWITCH_REQUEST' ||
    value === 'SUPPORT_TICKET'
  );
}

export function buildActionCenterRequestKey(
  requestType: PlatformOwnerRequestType,
  requestId: string
): string {
  return `${requestType}:${requestId.trim()}`;
}

export interface IgnoredActionCenterRequestRecord {
  id: string;
  key: string;
  requestType: PlatformOwnerRequestType;
  requestId: string;
  gymId: string;
  ignoredByUserId: string;
  ignoredByName: string;
  ignoredAt: string;
  note: string | null;
}

export interface PlatformOwnerRequestActionItem {
  /** Deterministic canonical key: `${requestType}:${requestId}` (prevents duplicates) */
  id: string;
  requestId: string;
  requestType: PlatformOwnerRequestType;
  typeLabel:
    | 'New WhatsApp Credit Request'
    | 'New Plan Switch Request'
    | 'New Support Ticket';
  /** 1 = needs payment verification / urgent admin resolution; 2 = pending action / open; 3 = in progress / waiting */
  priorityTier: 1 | 2 | 3;
  needsPaymentVerification: boolean;
  gymId: string;
  gymCode: string;
  gymName: string;
  ownerName: string;
  ownerPhone: string | null;
  status: string;
  statusLabel: string;
  submittedAt: string;
  updatedAt: string;
  summary: string;
  actionLabel: 'Review Request' | 'View Ticket';
  targetSection: 'revenue' | 'plans' | 'support';
  details: {
    // WhatsApp credit request fields
    packLabel?: string;
    credits?: number;
    amountMinor?: number;
    billingMode?: WhatsAppCreditPurchaseBillingMode;
    // Plan switch request fields
    requestNumber?: string;
    currentPlanName?: string;
    currentBillingInterval?: BillingInterval;
    requestedPlanName?: string;
    requestedBillingInterval?: BillingInterval;
    changeType?: SaasPlanChangeType;
    amountPayableMinor?: number;
    paymentVerificationState?: PlanChangePaymentVerificationState;
    // Shared payment reference
    paymentReference?: string | null;
    // Support ticket fields
    ticketNumber?: string;
    category?: SupportTicketCategory;
    categoryLabel?: string;
    subject?: string;
  };
}

export interface PlatformIgnoredOwnerRequestItem
  extends PlatformOwnerRequestActionItem {
  isResolved: boolean;
  ignoredByUserId: string;
  ignoredByName: string;
  ignoredAt: string;
  ignoreNote: string | null;
}

export interface PlatformOwnerRequestSummary {
  pendingWhatsAppCreditRequests: number;
  pendingPlanSwitchRequests: number;
  openSupportTickets: number;
  unresolvedTotal: number;
  ignoredRequestsCount: number;
}

export interface PlatformOwnerRequestActionCenterResult {
  activeRequests: PlatformOwnerRequestActionItem[];
  ignoredRequests: PlatformIgnoredOwnerRequestItem[];
  summary: PlatformOwnerRequestSummary;
}

const ACTIVE_WHATSAPP_CREDIT_STATUSES = new Set<WhatsAppCreditPurchaseStatus>([
  'PENDING_VERIFICATION',
  'NEEDS_ADMIN_RESOLUTION',
  'PENDING_BILLING_ADDON',
]);

const ACTIVE_PLAN_CHANGE_STATUSES = new Set<PlanChangeRequestStatus>([
  'PENDING',
  'PAYMENT_AWAITING_VERIFICATION',
]);

const ACTIVE_SUPPORT_TICKET_STATUSES = new Set<SupportTicketStatus>([
  'OPEN',
  'IN_PROGRESS',
  'WAITING_FOR_OWNER',
]);

function formatWhatsAppPurchaseStatusLabel(
  status: WhatsAppCreditPurchaseStatus
): string {
  switch (status) {
    case 'PENDING_VERIFICATION':
      return 'Pending Verification';
    case 'NEEDS_ADMIN_RESOLUTION':
      return 'Needs Admin Resolution';
    case 'PENDING_BILLING_ADDON':
      return 'Next Billing Add-On';
    case 'VERIFIED':
      return 'Verified & Credited';
    case 'REJECTED':
      return 'Rejected';
    default:
      return status;
  }
}

function formatPlanChangeStatusLabel(status: PlanChangeRequestStatus): string {
  switch (status) {
    case 'PENDING':
      return 'Pending';
    case 'PAYMENT_AWAITING_VERIFICATION':
      return 'Payment Awaiting Verification';
    case 'APPROVED':
      return 'Approved';
    case 'REJECTED':
      return 'Rejected';
    case 'CANCELLED':
      return 'Cancelled';
    default:
      return status;
  }
}

function formatSupportStatusLabel(status: SupportTicketStatus): string {
  return (
    SUPPORT_TICKET_STATUSES.find((s) => s.value === status)?.label ?? status
  );
}

function formatSupportCategoryLabel(category: SupportTicketCategory): string {
  return (
    SUPPORT_TICKET_CATEGORIES.find((c) => c.value === category)?.label ??
    category
  );
}

export interface PlatformOwnerRequestGymLookup {
  id: string;
  gymCode?: string;
  name: string;
  ownerName?: string;
  ownerPhone?: string;
}

/**
 * Pure, deterministic evaluator for Gym Owner Requests in Super Admin Action Centre.
 * Uses the existing request collections as single source of truth:
 * - WhatsApp Credit Requests (PENDING_VERIFICATION, NEEDS_ADMIN_RESOLUTION, PENDING_BILLING_ADDON)
 * - Plan Switch Requests (PENDING, PAYMENT_AWAITING_VERIFICATION)
 * - Support Tickets (OPEN, IN_PROGRESS, WAITING_FOR_OWNER)
 *
 * Deduplicates by canonical key `${requestType}:${requestId}`, prioritises requests
 * requiring payment verification or Admin action, then sorts newest-first.
 * Separates ignored items cleanly without mutating or deleting underlying records.
 */
export function buildPlatformOwnerRequestActionItems(params: {
  gyms: PlatformOwnerRequestGymLookup[];
  whatsappCreditPurchases: WhatsAppCreditPurchaseRecord[];
  planChangeRequests: PlanChangeRequestRecord[];
  supportTickets: SupportTicketRecord[];
  ignoredRecords: IgnoredActionCenterRequestRecord[];
}): PlatformOwnerRequestActionCenterResult {
  const {
    gyms,
    whatsappCreditPurchases,
    planChangeRequests,
    supportTickets,
    ignoredRecords,
  } = params;

  const gymById = new Map<string, PlatformOwnerRequestGymLookup>();
  for (const g of gyms) {
    gymById.set(g.id, g);
  }

  const ignoredByKey = new Map<string, IgnoredActionCenterRequestRecord>();
  for (const rec of ignoredRecords) {
    const key = buildActionCenterRequestKey(rec.requestType, rec.requestId);
    if (!ignoredByKey.has(key)) {
      ignoredByKey.set(key, rec);
    }
  }

  const seenKeys = new Set<string>();
  const activeRequests: PlatformOwnerRequestActionItem[] = [];
  const ignoredRequests: PlatformIgnoredOwnerRequestItem[] = [];

  const registerItem = (
    item: PlatformOwnerRequestActionItem,
    isActiveStatus: boolean
  ) => {
    if (seenKeys.has(item.id)) return;
    seenKeys.add(item.id);

    const ignoreRec = ignoredByKey.get(item.id);
    if (ignoreRec) {
      ignoredRequests.push({
        ...item,
        isResolved: !isActiveStatus,
        ignoredByUserId: ignoreRec.ignoredByUserId,
        ignoredByName: ignoreRec.ignoredByName,
        ignoredAt: ignoreRec.ignoredAt,
        ignoreNote: ignoreRec.note,
      });
      return;
    }

    if (isActiveStatus) {
      activeRequests.push(item);
    }
  };

  // A. WhatsApp Credit Requests
  for (const purchase of whatsappCreditPurchases) {
    const key = buildActionCenterRequestKey(
      'WHATSAPP_CREDIT_REQUEST',
      purchase.id
    );
    const gym = gymById.get(purchase.gymId);
    const gymName = purchase.gymName ?? gym?.name ?? purchase.gymId;
    const gymCode = purchase.gymCode ?? gym?.gymCode ?? purchase.gymId;
    const ownerName =
      purchase.ownerName ?? gym?.ownerName ?? purchase.requestedByName;
    const ownerPhone = purchase.ownerPhone ?? gym?.ownerPhone ?? null;
    const isActiveStatus = ACTIVE_WHATSAPP_CREDIT_STATUSES.has(purchase.status);
    const needsPaymentVerification =
      purchase.status === 'PENDING_VERIFICATION' ||
      purchase.status === 'NEEDS_ADMIN_RESOLUTION';
    const priorityTier: 1 | 2 | 3 = needsPaymentVerification ? 1 : 2;
    const amountText = formatCurrencyMinor(purchase.amountMinor, 'INR');
    const refPart = purchase.paymentReference
      ? ` · Ref: ${purchase.paymentReference}`
      : ' · Next billing add-on';
    const summary = `${purchase.packLabel} (${purchase.credits.toLocaleString('en-IN')} credits) · ${amountText}${refPart}`;

    registerItem(
      {
        id: key,
        requestId: purchase.id,
        requestType: 'WHATSAPP_CREDIT_REQUEST',
        typeLabel: 'New WhatsApp Credit Request',
        priorityTier,
        needsPaymentVerification,
        gymId: purchase.gymId,
        gymCode,
        gymName,
        ownerName,
        ownerPhone,
        status: purchase.status,
        statusLabel: formatWhatsAppPurchaseStatusLabel(purchase.status),
        submittedAt: purchase.requestedAt,
        updatedAt: purchase.verifiedAt ?? purchase.requestedAt,
        summary,
        actionLabel: 'Review Request',
        targetSection: 'revenue',
        details: {
          packLabel: purchase.packLabel,
          credits: purchase.credits,
          amountMinor: purchase.amountMinor,
          billingMode: purchase.billingMode,
          paymentReference: purchase.paymentReference,
        },
      },
      isActiveStatus
    );
  }

  // B. Plan Switch Requests
  for (const req of planChangeRequests) {
    const key = buildActionCenterRequestKey('PLAN_SWITCH_REQUEST', req.id);
    const gym = gymById.get(req.gymId);
    const gymName = req.gymName || gym?.name || req.gymId;
    const gymCode = req.gymCode || gym?.gymCode || req.gymId;
    const ownerName = req.ownerName || gym?.ownerName || 'Gym Owner';
    const ownerPhone = req.ownerPhone || gym?.ownerPhone || null;
    const isActiveStatus = ACTIVE_PLAN_CHANGE_STATUSES.has(req.status);
    const needsPaymentVerification =
      req.status === 'PAYMENT_AWAITING_VERIFICATION' ||
      (req.requiresPaymentVerification &&
        req.amountPayableMinor > 0 &&
        req.paymentVerificationState !== 'VERIFIED');
    const priorityTier: 1 | 2 | 3 = needsPaymentVerification ? 1 : 2;
    const txRef = req.verifiedTransactionReference || req.transactionReference || null;
    const tenureLabel = formatBillingIntervalLabel(req.requestedBillingInterval);
    const payableText =
      req.amountPayableMinor > 0
        ? ` · Payable ${formatCurrencyMinor(req.amountPayableMinor, 'INR')}`
        : ' · ₹0 payable';
    const refPart = txRef ? ` · Ref: ${txRef}` : '';
    const summary = `${req.currentPlanName} → ${req.requestedPlanName} (${tenureLabel})${payableText}${refPart}`;

    registerItem(
      {
        id: key,
        requestId: req.id,
        requestType: 'PLAN_SWITCH_REQUEST',
        typeLabel: 'New Plan Switch Request',
        priorityTier,
        needsPaymentVerification,
        gymId: req.gymId,
        gymCode,
        gymName,
        ownerName,
        ownerPhone,
        status: req.status,
        statusLabel: formatPlanChangeStatusLabel(req.status),
        submittedAt: req.requestedAt,
        updatedAt:
          req.approvedAt ??
          req.rejectedAt ??
          req.cancelledAt ??
          req.verifiedAt ??
          req.requestedAt,
        summary,
        actionLabel: 'Review Request',
        targetSection: 'plans',
        details: {
          requestNumber: req.requestNumber,
          currentPlanName: req.currentPlanName,
          currentBillingInterval: req.currentBillingInterval,
          requestedPlanName: req.requestedPlanName,
          requestedBillingInterval: req.requestedBillingInterval,
          changeType: req.changeType,
          amountPayableMinor: req.amountPayableMinor,
          paymentVerificationState: req.paymentVerificationState,
          paymentReference: txRef,
        },
      },
      isActiveStatus
    );
  }

  // C. Support Tickets
  for (const ticket of supportTickets) {
    const key = buildActionCenterRequestKey('SUPPORT_TICKET', ticket.id);
    const gym = gymById.get(ticket.gymId);
    const gymName = ticket.gymName || gym?.name || ticket.gymId;
    const gymCode = gym?.gymCode || ticket.gymId;
    const ownerName = ticket.ownerName || gym?.ownerName || 'Gym Owner';
    const ownerPhone = gym?.ownerPhone ?? null;
    const isActiveStatus = ACTIVE_SUPPORT_TICKET_STATUSES.has(ticket.status);
    const categoryLabel = formatSupportCategoryLabel(ticket.category);
    const isBillingDispute =
      ticket.category === 'BILLING_SUBSCRIPTION' && ticket.status === 'OPEN';
    const priorityTier: 1 | 2 | 3 = isBillingDispute
      ? 1
      : ticket.status === 'OPEN'
        ? 2
        : 3;
    const summary = `${ticket.ticketNumber} · ${categoryLabel} · ${ticket.subject}`;

    registerItem(
      {
        id: key,
        requestId: ticket.id,
        requestType: 'SUPPORT_TICKET',
        typeLabel: 'New Support Ticket',
        priorityTier,
        needsPaymentVerification: false,
        gymId: ticket.gymId,
        gymCode,
        gymName,
        ownerName,
        ownerPhone,
        status: ticket.status,
        statusLabel: formatSupportStatusLabel(ticket.status),
        submittedAt: ticket.createdAt,
        updatedAt: ticket.updatedAt,
        summary,
        actionLabel: 'View Ticket',
        targetSection: 'support',
        details: {
          ticketNumber: ticket.ticketNumber,
          category: ticket.category,
          categoryLabel,
          subject: ticket.subject,
        },
      },
      isActiveStatus
    );
  }

  // Sort active requests: highest priority tier first (payment verification / admin action), then newest first
  activeRequests.sort((a, b) => {
    if (a.priorityTier !== b.priorityTier) {
      return a.priorityTier - b.priorityTier;
    }
    return b.submittedAt.localeCompare(a.submittedAt);
  });

  // Sort ignored requests: most recently ignored first
  ignoredRequests.sort((a, b) => b.ignoredAt.localeCompare(a.ignoredAt));

  const pendingWhatsAppCreditRequests = activeRequests.filter(
    (r) => r.requestType === 'WHATSAPP_CREDIT_REQUEST'
  ).length;
  const pendingPlanSwitchRequests = activeRequests.filter(
    (r) => r.requestType === 'PLAN_SWITCH_REQUEST'
  ).length;
  const openSupportTickets = activeRequests.filter(
    (r) => r.requestType === 'SUPPORT_TICKET'
  ).length;

  return {
    activeRequests,
    ignoredRequests,
    summary: {
      pendingWhatsAppCreditRequests,
      pendingPlanSwitchRequests,
      openSupportTickets,
      unresolvedTotal: activeRequests.length,
      ignoredRequestsCount: ignoredRequests.length,
    },
  };
}
