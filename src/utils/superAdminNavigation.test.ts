import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getAdminSectionLabel,
  getTenantDetailsBackLabel,
  shouldHideAdminMainNav,
} from './superAdminNavigation';
import { normalizeAdminPhoneInput } from '../services/demoAdminAuth';

describe('Super Admin Navigation & Detail View Visibility (Part 1)', () => {
  it('shows main horizontal navigation on all top-level Super Admin sections', () => {
    assert.equal(
      shouldHideAdminMainNav({
        section: 'dashboard',
        billingSubView: 'overview',
        selectedTenantId: null,
      }),
      false
    );
    assert.equal(
      shouldHideAdminMainNav({
        section: 'gyms',
        billingSubView: 'overview',
        selectedTenantId: null,
      }),
      false
    );
    assert.equal(
      shouldHideAdminMainNav({
        section: 'revenue',
        billingSubView: 'overview',
        selectedTenantId: null,
      }),
      false
    );
    assert.equal(
      shouldHideAdminMainNav({
        section: 'plans',
        billingSubView: 'overview',
        selectedTenantId: null,
      }),
      false
    );
    assert.equal(
      shouldHideAdminMainNav({
        section: 'audit',
        billingSubView: 'overview',
        selectedTenantId: null,
      }),
      false
    );
  });

  it('hides main horizontal navigation on All Invoices detail page', () => {
    assert.equal(
      shouldHideAdminMainNav({
        section: 'revenue',
        billingSubView: 'invoices',
        selectedTenantId: null,
      }),
      true
    );
  });

  it('hides main horizontal navigation on All Payments / All Transactions detail page', () => {
    assert.equal(
      shouldHideAdminMainNav({
        section: 'revenue',
        billingSubView: 'transactions',
        selectedTenantId: null,
      }),
      true
    );
  });

  it('hides main horizontal navigation on Tenant Details view regardless of origin section', () => {
    assert.equal(
      shouldHideAdminMainNav({
        section: 'gyms',
        billingSubView: 'overview',
        selectedTenantId: 'gym-1',
      }),
      true
    );
    assert.equal(
      shouldHideAdminMainNav({
        section: 'dashboard',
        billingSubView: 'overview',
        selectedTenantId: 'gym-1',
      }),
      true
    );
  });

  it('builds clear Back labels preserving the previous Super Admin section', () => {
    assert.equal(getAdminSectionLabel('dashboard'), 'Overview');
    assert.equal(getAdminSectionLabel('gyms'), 'Gym Tenants');
    assert.equal(getAdminSectionLabel('revenue'), 'Billing & Revenue');
    assert.equal(getAdminSectionLabel('plans'), 'Plans & Features');
    assert.equal(getAdminSectionLabel('audit'), 'Activity & System');

    assert.equal(getTenantDetailsBackLabel('gyms'), 'Back to Gym Tenants');
    assert.equal(getTenantDetailsBackLabel('dashboard'), 'Back to Overview');
    assert.equal(
      getTenantDetailsBackLabel('revenue'),
      'Back to Billing & Revenue'
    );
  });
});

describe('Super Admin Login Phone Validation (No Prefill / No Real Number Leak)', () => {
  it('rejects empty phone input with a clear error message', () => {
    const res = normalizeAdminPhoneInput('   ');
    assert.equal(res.valid, false);
    assert.equal(res.e164, '');
    assert.ok(res.error && res.error.length > 0);
    assert.equal(/\+\d{1,3}\s?\d{8,}/.test(res.error), false);
  });

  it('rejects malformed phone input without exposing any real admin phone number', () => {
    const res = normalizeAdminPhoneInput('abc123');
    assert.equal(res.valid, false);
    assert.ok(res.error && res.error.length > 0);
    assert.equal(/\+\d{1,3}\s?\d{8,}/.test(res.error), false);
  });

  it('normalizes valid Indian 10-digit and +91 E.164 phone numbers and rejects non-Indian numbers', () => {
    const local = normalizeAdminPhoneInput('9876543210');
    assert.equal(local.valid, true);
    assert.equal(local.e164, '+919876543210');

    const indianE164 = normalizeAdminPhoneInput('+91 98765 43210');
    assert.equal(indianE164.valid, true);
    assert.equal(indianE164.e164, '+919876543210');

    const nonIndian = normalizeAdminPhoneInput('+1 415 555 0199');
    assert.equal(nonIndian.valid, false);
    assert.equal(nonIndian.e164, '');
    assert.ok(nonIndian.error && nonIndian.error.length > 0);
    assert.equal(/\+\d{1,3}\s?\d{8,}/.test(nonIndian.error), false);
  });
});
