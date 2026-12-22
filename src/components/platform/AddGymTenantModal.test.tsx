import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDefaultSaasPlans } from '../../services/entitlements/entitlementService.ts';
import { IndianStateCityFields } from './IndianLocationSelects.tsx';
import { AddGymTenantModal } from './AddGymTenantModal.tsx';
import { RecordSaasPaymentModal } from './RecordSaasPaymentModal.tsx';

describe('AddGymTenantModal & RecordSaasPaymentModal UI integration', () => {
  const defaultPlans = createDefaultSaasPlans('2026-12-05T00:00:00.000Z');
  const growthPlan = defaultPlans.find((p) => p.code === 'GROWTH')!;

  it('Free Trial mode renders fixed 7-Day Free Trial, searchable Indian State/City dropdowns, and displays NO payment form or summary', () => {
    const html = renderToStaticMarkup(
      <AddGymTenantModal
        open
        plans={defaultPlans}
        defaultDateIso="2026-12-07"
        initialSubscriptionMode="TRIAL"
        onClose={() => {}}
        onCreated={() => {}}
      />
    );

    assert.match(html, /data-testid="tenant-fixed-trial-label"/);
    assert.match(html, /7-Day Free Trial/);
    assert.match(html, /data-testid="indian-state-city-fields"/);
    assert.match(html, /data-state-count="36"/);
    assert.match(html, /data-testid="tenant-input-state"/);
    assert.match(html, /data-testid="tenant-input-city"/);
    assert.match(html, /role="combobox"/);
    assert.match(html, /Select a State \/ UT first/);
    assert.doesNotMatch(html, /data-testid="tenant-paid-payment-section"/);
    assert.doesNotMatch(html, /data-testid="tenant-input-payment-amount"/);
    assert.doesNotMatch(html, /data-testid="tenant-select-payment-method"/);
    assert.doesNotMatch(html, /data-testid="tenant-input-payment-reference"/);
    assert.doesNotMatch(html, /data-testid="tenant-paid-payment-summary"/);
  });

  it('IndianStateCityFields enables dependent City dropdown only after a valid State/UT is selected and displays state code badge', () => {
    const noStateHtml = renderToStaticMarkup(
      <IndianStateCityFields
        stateValue=""
        cityValue=""
        onStateChange={() => {}}
        onCityChange={() => {}}
      />
    );
    assert.match(noStateHtml, /data-state-count="36"/);
    assert.match(noStateHtml, /disabled=""/);
    assert.match(noStateHtml, /Select a State \/ UT first/);

    const kaHtml = renderToStaticMarkup(
      <IndianStateCityFields
        stateValue="Karnataka"
        cityValue="Bengaluru"
        onStateChange={() => {}}
        onCityChange={() => {}}
      />
    );
    assert.match(kaHtml, /data-testid="tenant-input-state-code"[^>]*>KA</);
    assert.match(kaHtml, /Search city in Karnataka/);
    assert.match(kaHtml, /value="Karnataka"/);
    assert.match(kaHtml, /value="Bengaluru"/);

    const mpHtml = renderToStaticMarkup(
      <IndianStateCityFields
        stateValue="Madhya Pradesh"
        cityValue=""
        onStateChange={() => {}}
        onCityChange={() => {}}
      />
    );
    assert.match(mpHtml, /data-testid="tenant-input-state-code"[^>]*>MP</);
    assert.match(mpHtml, /Search city in Madhya Pradesh/);
  });

  it('Paid Subscription mode displays the complete shared Record Payment form, Payment Summary, and hides trial controls', () => {
    const html = renderToStaticMarkup(
      <AddGymTenantModal
        open
        plans={defaultPlans}
        defaultDateIso="2026-12-07"
        initialSubscriptionMode="PAID"
        onClose={() => {}}
        onCreated={() => {}}
      />
    );

    // Complete shared Record Payment fields present
    assert.match(html, /data-testid="tenant-paid-payment-section"/);
    assert.match(html, /data-testid="tenant-input-payment-amount"/);
    assert.match(html, /data-testid="tenant-select-payment-method"/);
    assert.match(html, /data-testid="tenant-input-payment-date"/);
    assert.match(html, /data-testid="tenant-payment-date-formatted"/);
    assert.match(html, /data-testid="tenant-input-payment-reference"/);
    assert.match(html, /data-testid="tenant-input-payment-notes"/);

    // All supported payment methods rendered
    for (const label of ['UPI', 'Bank Transfer', 'Cash', 'Card', 'Other']) {
      assert.match(html, new RegExp(`>${label}<`));
    }

    // Authoritative default Growth Monthly price populated
    assert.match(
      html,
      new RegExp(`value="${growthPlan.monthlyPriceMinor / 100}"`)
    );

    // Structured Payment Summary present
    assert.match(html, /data-testid="tenant-paid-payment-summary"/);
    assert.match(html, /Selected Plan/);
    assert.match(html, /Billing Tenure/);
    assert.match(html, /Total payable/);
    assert.match(html, /Taxes \/ Adjustments/);
    assert.match(html, /Payment received/);
    assert.match(html, /Remaining due/);
    assert.match(html, /data-testid="tenant-paid-status-badge"[^>]*>Paid</);

    // No trial duration controls shown in Paid mode
    assert.doesNotMatch(html, /data-testid="tenant-trial-duration-section"/);
    assert.doesNotMatch(html, /data-testid="tenant-fixed-trial-label"/);
  });

  it('Paid Subscription dynamically calculates Remaining due and shows Partially Paid badge for partial payments', () => {
    const growthOnly = defaultPlans.filter((p) => p.code === 'GROWTH');
    const html = renderToStaticMarkup(
      <AddGymTenantModal
        open
        plans={growthOnly}
        defaultDateIso="2026-12-07"
        initialSubscriptionMode="PAID"
        initialPaymentAmountInr="885"
        onClose={() => {}}
        onCreated={() => {}}
      />
    );

    // Growth Monthly is ₹1,499; ₹885 received -> ₹614 remaining due & Partially Paid badge
    assert.match(html, /value="885"/);
    assert.match(html, /data-testid="tenant-paid-status-badge"[^>]*>Partially Paid</);
    assert.match(html, /data-testid="tenant-paid-final-payable"[^>]*>₹1,499</);
    assert.match(html, /data-testid="tenant-paid-amount-received"[^>]*>₹885</);
    assert.match(html, /data-testid="tenant-paid-remaining-due"[^>]*>₹614</);
  });

  it('Existing RecordSaasPaymentModal preserves all fields and test IDs unchanged', () => {
    const html = renderToStaticMarkup(
      <RecordSaasPaymentModal
        target={{
          gymId: 'gym-test-1',
          gymCode: 'GF-KA-0001',
          gymName: 'Meridian Athletic Club',
          planId: growthPlan.id,
          planName: 'Growth (Monthly)',
          billingInterval: 'MONTHLY',
          outstandingMinor: growthPlan.monthlyPriceMinor,
          amountDueMinor: growthPlan.monthlyPriceMinor,
          openInvoiceId: 'sinv-1',
          openInvoiceDueDateIso: '2026-12-07',
          nextBillingDateIso: '2026-12-07',
          subscriptionPriceMinor: growthPlan.monthlyPriceMinor,
        }}
        plans={defaultPlans}
        defaultDateIso="2026-12-07"
        onClose={() => {}}
        onSuccess={() => {}}
      />
    );

    assert.match(html, /data-testid="record-payment-plan-select"/);
    assert.match(html, /data-testid="record-payment-amount-input"/);
    assert.match(html, /data-testid="record-payment-method-select"/);
    assert.match(html, /data-testid="record-payment-date-input"/);
    assert.match(html, /data-testid="record-payment-date-formatted"/);
    assert.match(html, /data-testid="record-payment-ref-input"/);
    assert.match(html, /data-testid="record-payment-notes-input"/);
    assert.match(html, /data-testid="review-record-payment-button"/);
  });
});
