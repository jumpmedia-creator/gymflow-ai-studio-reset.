import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveTenantCardActionsVisibility,
  resolveTenantCardBillingFlags,
} from './adminTenantCardDisplay.ts';

describe('adminTenantCardDisplay', () => {
  it('hides Next Billing and never duplicates Overdue for suspended tenants', () => {
    const flags = resolveTenantCardBillingFlags({
      status: 'SUSPENDED',
      paymentStatus: 'OVERDUE',
      trialEndDateIso: null,
      trialExpired: false,
      openInvoiceDueDateIso: '2026-11-30',
      openInvoiceOverdue: true,
      nextBillingDateIso: null,
      nextBillingStatusLabel: 'Awaiting payment',
      lastPaymentDateIso: null,
      isActiveUnpaidTrial: false,
    });

    assert.equal(flags.showInvoiceDue, true);
    assert.equal(flags.appendOverdueToInvoiceDue, false);
    assert.equal(flags.showNextBilling, false);
    assert.equal(flags.showLastPayment, false);
    assert.equal(flags.showTrialRemaining, false);
  });

  it('shows Last Payment for a suspended tenant when an actual payment exists', () => {
    const flags = resolveTenantCardBillingFlags({
      status: 'SUSPENDED',
      paymentStatus: 'OVERDUE',
      openInvoiceDueDateIso: '2026-11-30',
      openInvoiceOverdue: true,
      nextBillingDateIso: null,
      lastPaymentDateIso: '2026-10-15',
      isActiveUnpaidTrial: false,
    });

    assert.equal(flags.showNextBilling, false);
    assert.equal(flags.showLastPayment, true);
    assert.equal(flags.appendOverdueToInvoiceDue, false);
  });

  it('hides Next Billing and Last Payment without payments for cancelled tenants', () => {
    const flags = resolveTenantCardBillingFlags({
      status: 'CANCELLED',
      paymentStatus: 'OVERDUE',
      openInvoiceDueDateIso: null,
      openInvoiceOverdue: false,
      nextBillingDateIso: null,
      lastPaymentDateIso: null,
      isActiveUnpaidTrial: false,
    });

    assert.equal(flags.showNextBilling, false);
    assert.equal(flags.showLastPayment, false);
  });

  it('shows Next Billing and Last Payment for active paid tenants without duplicate Overdue text', () => {
    const flags = resolveTenantCardBillingFlags({
      status: 'ACTIVE',
      paymentStatus: 'PAID',
      openInvoiceDueDateIso: null,
      openInvoiceOverdue: false,
      nextBillingDateIso: '2026-12-31',
      lastPaymentDateIso: '2026-11-30',
      isActiveUnpaidTrial: false,
    });

    assert.equal(flags.showInvoiceDue, false);
    assert.equal(flags.appendOverdueToInvoiceDue, false);
    assert.equal(flags.showNextBilling, true);
    assert.equal(flags.showLastPayment, true);
    assert.equal(flags.showTrialRemaining, false);
  });

  it('hides Last Payment and shows Trial Remaining for active unpaid trials', () => {
    const flags = resolveTenantCardBillingFlags({
      status: 'TRIAL',
      paymentStatus: 'TRIAL',
      trialEndDateIso: '2026-12-19',
      trialExpired: false,
      openInvoiceDueDateIso: null,
      nextBillingDateIso: null,
      nextBillingStatusLabel: 'After trial ends',
      lastPaymentDateIso: null,
      isActiveUnpaidTrial: true,
    });

    assert.equal(flags.showTrialEnd, true);
    assert.equal(flags.showNextBilling, true);
    assert.equal(flags.showLastPayment, false);
    assert.equal(flags.showTrialRemaining, true);
  });

  it('removes Edit Tenant, Assign Plan, View Billing, and standalone Suspend from tenant cards', () => {
    const eligible = resolveTenantCardActionsVisibility({
      canRecordPayment: true,
      canReactivate: false,
      deletionState: null,
    });

    assert.equal(eligible.showInspectTenant, true);
    assert.equal(eligible.showRecordPayment, true);
    assert.equal(eligible.showViewDetails, true);
    assert.equal(eligible.showReactivate, false);
    assert.equal(eligible.showDeleteTenant, true);
    assert.equal(eligible.showEditTenant, false);
    assert.equal(eligible.showAssignPlan, false);
    assert.equal(eligible.showViewBilling, false);
    assert.equal(eligible.showStandaloneSuspend, false);

    const ineligible = resolveTenantCardActionsVisibility({
      canRecordPayment: false,
      canReactivate: true,
      deletionState: null,
    });

    assert.equal(ineligible.showRecordPayment, false);
    assert.equal(ineligible.showReactivate, true);
    assert.equal(ineligible.showDeleteTenant, true);

    const failedDelete = resolveTenantCardActionsVisibility({
      canRecordPayment: false,
      canReactivate: true,
      deletionState: 'FAILED',
    });

    assert.equal(failedDelete.showReactivate, false);
    assert.equal(failedDelete.showDeleteTenant, true);

    // Suspended tenant with unpaid balance shows BOTH Reactivate and Record Payment
    const suspendedUnpaid = resolveTenantCardActionsVisibility({
      gymStatus: 'SUSPENDED',
      canRecordPayment: true,
      canReactivate: false,
      deletionState: null,
    });
    assert.equal(suspendedUnpaid.showReactivate, true);
    assert.equal(suspendedUnpaid.showRecordPayment, true);

    // Cancelled tenant never shows Reactivate or Record Payment
    const cancelledTenant = resolveTenantCardActionsVisibility({
      gymStatus: 'CANCELLED',
      canRecordPayment: false,
      canReactivate: false,
      deletionState: null,
    });
    assert.equal(cancelledTenant.showReactivate, false);
    assert.equal(cancelledTenant.showRecordPayment, false);
  });
});
