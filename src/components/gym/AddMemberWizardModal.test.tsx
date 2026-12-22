import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MembershipPlan } from '../../types/saas';
import { AddMemberWizardModal } from './AddMemberWizardModal';

const SAMPLE_PLANS: MembershipPlan[] = [
  {
    id: 'plan-monthly',
    gymId: 'gym-rox',
    name: 'Monthly Pro',
    description: 'Full floor + cardio access',
    durationType: 'MONTHLY',
    durationValue: 1,
    priceMinor: 250000,
    discountAllowed: true,
    maxDiscountPercent: 20,
    taxable: true,
    freezeAllowed: true,
    freezeLimitCount: 1,
    maxFreezeDays: 14,
    status: 'ACTIVE',
    features: ['Gym Floor', 'Cardio Zone'],
    createdAt: '2026-11-01',
    updatedAt: '2026-11-01',
  },
  {
    id: 'plan-quarterly',
    gymId: 'gym-rox',
    name: 'Quarterly Strength',
    description: '3 months unlimited access',
    durationType: 'QUARTERLY',
    durationValue: 3,
    priceMinor: 650000,
    discountAllowed: true,
    maxDiscountPercent: 15,
    taxable: false,
    freezeAllowed: true,
    freezeLimitCount: 2,
    maxFreezeDays: 30,
    status: 'ACTIVE',
    features: ['Gym Floor', 'PT Intro'],
    createdAt: '2026-11-01',
    updatedAt: '2026-11-01',
  },
];

describe('AddMemberWizardModal three-step onboarding UI', () => {
  const baseProps = {
    gymId: 'gym-rox',
    gymName: 'GymRox',
    currency: 'INR',
    taxRatePercent: 0,
    todayIso: '2026-12-08',
    plans: SAMPLE_PLANS,
    canRecordPayment: true,
    onClose: () => {},
    onCreated: () => {},
  };

  it('renders Step 1 Member Profile fields with optional DOB, address, emergency contact, photo, and Next button', () => {
    const html = renderToStaticMarkup(
      <AddMemberWizardModal {...baseProps} initialStep={1} />
    );
    assert.ok(html.includes('data-testid="add-member-wizard-modal"'));
    assert.ok(html.includes('data-testid="member-wizard-stepper"'));
    assert.ok(html.includes('data-testid="wizard-step-1"'));
    assert.ok(html.includes('data-testid="add-member-name"'));
    assert.ok(html.includes('data-testid="add-member-phone"'));
    assert.ok(html.includes('data-testid="add-member-email"'));
    assert.ok(html.includes('data-testid="add-member-dob"'));
    assert.ok(html.includes('data-testid="add-member-gender"'));
    assert.ok(html.includes('data-testid="add-member-address"'));
    assert.ok(html.includes('data-testid="add-member-emergency"'));
    assert.ok(html.includes('data-testid="add-member-photo"'));
    assert.ok(html.includes('data-testid="wizard-step-1-next"'));
  });

  it('renders Step 2 in Paid Membership mode with discount, partial/full payment, remaining due, and status badge', () => {
    const html = renderToStaticMarkup(
      <AddMemberWizardModal
        {...baseProps}
        initialStep={2}
        initialOnboardingMode="PAID"
      />
    );
    assert.ok(html.includes('data-testid="wizard-step-2"'));
    assert.ok(html.includes('data-testid="wizard-mode-paid"'));
    assert.ok(html.includes('data-testid="wizard-mode-trial"'));
    assert.ok(html.includes('data-testid="wizard-paid-panel"'));
    assert.ok(html.includes('data-testid="wizard-plan-select"'));
    assert.ok(html.includes('data-testid="wizard-discount-type"'));
    assert.ok(html.includes('data-testid="wizard-total-fee"'));
    assert.ok(html.includes('data-testid="wizard-amount-received"'));
    assert.ok(html.includes('data-testid="wizard-remaining-due"'));
    assert.ok(html.includes('data-testid="wizard-payment-status-badge"'));
    assert.ok(html.includes('data-testid="wizard-payment-method"'));
    assert.ok(html.includes('data-testid="wizard-transaction-ref"'));
    assert.ok(html.includes('data-testid="wizard-step-2-back"'));
    assert.ok(html.includes('data-testid="wizard-step-2-next"'));
  });

  it('renders Step 2 in Trial Membership mode with custom trial days input and expiry preview without payment fields', () => {
    const html = renderToStaticMarkup(
      <AddMemberWizardModal
        {...baseProps}
        initialStep={2}
        initialOnboardingMode="TRIAL"
      />
    );
    assert.ok(html.includes('data-testid="wizard-step-2"'));
    assert.ok(html.includes('data-testid="wizard-trial-panel"'));
    assert.ok(html.includes('data-testid="wizard-trial-days-input"'));
    assert.ok(html.includes('data-testid="wizard-trial-expiry-preview"'));
    assert.equal(html.includes('data-testid="wizard-paid-panel"'), false);
  });

  it('renders Step 3 Review & Create summary with Back and Confirm & Create Member actions', () => {
    const html = renderToStaticMarkup(
      <AddMemberWizardModal {...baseProps} initialStep={3} />
    );
    assert.ok(html.includes('data-testid="wizard-step-3"'));
    assert.ok(html.includes('data-testid="wizard-step-3-back"'));
    assert.ok(html.includes('data-testid="wizard-confirm-create"'));
    assert.ok(html.includes('Confirm &amp; Create Member'));
  });
});
