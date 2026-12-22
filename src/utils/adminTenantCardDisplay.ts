import type { GymStatus } from '../types/saas';

export interface TenantCardBillingFlagsInput {
  status: GymStatus;
  paymentStatus: string;
  trialEndDateIso?: string | null;
  trialExpired?: boolean;
  openInvoiceDueDateIso?: string | null;
  openInvoiceOverdue?: boolean;
  nextBillingDateIso?: string | null;
  nextBillingStatusLabel?: string | null;
  lastPaymentDateIso?: string | null;
  isActiveUnpaidTrial: boolean;
}

export interface TenantCardBillingFlags {
  showTrialEnd: boolean;
  showInvoiceDue: boolean;
  /** Never append duplicate "· Overdue" suffix on Invoice Due when paymentStatus already indicates Overdue */
  appendOverdueToInvoiceDue: boolean;
  /** Hide Next Billing completely for SUSPENDED or CANCELLED tenants */
  showNextBilling: boolean;
  /** Hide Last Payment for active unpaid trials and for suspended tenants with no actual payment */
  showLastPayment: boolean;
  showTrialRemaining: boolean;
}

/**
 * Computes consistent, non-duplicated billing field visibility for Super Admin
 * tenant cards and rows across Active, Trial, Overdue, Suspended, and Cancelled states.
 */
export function resolveTenantCardBillingFlags(
  input: TenantCardBillingFlagsInput
): TenantCardBillingFlags {
  const isSuspendedOrCancelled =
    input.status === 'SUSPENDED' || input.status === 'CANCELLED';

  const hasActualPayment = Boolean(
    input.lastPaymentDateIso && input.lastPaymentDateIso.trim()
  );

  const showLastPayment = input.isActiveUnpaidTrial
    ? false
    : isSuspendedOrCancelled
      ? hasActualPayment
      : true;

  return {
    showTrialEnd: Boolean(input.trialEndDateIso),
    showInvoiceDue: Boolean(input.openInvoiceDueDateIso),
    appendOverdueToInvoiceDue: false,
    showNextBilling: !isSuspendedOrCancelled,
    showLastPayment,
    showTrialRemaining: input.isActiveUnpaidTrial,
  };
}

export interface TenantCardActionsVisibilityInput {
  canRecordPayment: boolean;
  canReactivate: boolean;
  deletionState?: string | null;
  gymStatus?: GymStatus;
}

export interface TenantCardActionsVisibility {
  showInspectTenant: boolean;
  showRecordPayment: boolean;
  showViewDetails: boolean;
  showReactivate: boolean;
  showDeleteTenant: boolean;
  // Explicitly removed from tenant cards per Part 4 UI corrections
  showEditTenant: false;
  showAssignPlan: false;
  showViewBilling: false;
  showStandaloneSuspend: false;
}

export function resolveTenantCardActionsVisibility(
  input: TenantCardActionsVisibilityInput
): TenantCardActionsVisibility {
  const isSuspendedActiveRecord =
    input.gymStatus === 'SUSPENDED' && !input.deletionState;
  return {
    showInspectTenant: true,
    showRecordPayment: isSuspendedActiveRecord || Boolean(input.canRecordPayment),
    showViewDetails: true,
    showReactivate:
      !input.deletionState &&
      (isSuspendedActiveRecord || Boolean(input.canReactivate)),
    showDeleteTenant: true,
    showEditTenant: false,
    showAssignPlan: false,
    showViewBilling: false,
    showStandaloneSuspend: false,
  };
}
