import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDefaultSaasPlans } from '../services/entitlements/entitlementService.ts';
import {
  INDIAN_STATES_AND_UTS,
  getCitiesForIndianState,
  validateIndianStateAndCity,
} from '../data/indianLocations.ts';
import {
  DEFAULT_TRIAL_DURATION_DAYS,
  formatGymCityState,
  validateHelpDeskPhone,
  validateTenantCreateForm,
  validateTenantEditLocation,
  validateTenantOwnerPhone,
} from './tenantValidation.ts';

describe('tenantValidation (Part 2 — Tenant Creation & Plan Assignment)', () => {
  const defaultPlans = createDefaultSaasPlans('2026-12-05T00:00:00.000Z');

  it('validates Indian mobile numbers strictly (10-digit starting 6–9 or +91 prefix)', () => {
    assert.deepEqual(validateTenantOwnerPhone('9845011220'), {
      valid: true,
      e164: '+919845011220',
    });
    assert.deepEqual(validateTenantOwnerPhone('+91 98450 11220'), {
      valid: true,
      e164: '+919845011220',
    });
    assert.deepEqual(validateTenantOwnerPhone('6000012345'), {
      valid: true,
      e164: '+916000012345',
    });

    // Rejects invalid leading digits for Indian numbers & short numbers
    assert.equal(validateTenantOwnerPhone('5123456789').valid, false);
    assert.equal(validateTenantOwnerPhone('+91 1234567890').valid, false);
    assert.equal(validateTenantOwnerPhone('12345').valid, false);
    assert.equal(validateTenantOwnerPhone('').valid, false);
  });

  it('validates Help Desk contact numbers cleanly (optional by default, strict when provided)', () => {
    assert.deepEqual(validateHelpDeskPhone(''), { valid: true, e164: '' });
    assert.deepEqual(validateHelpDeskPhone('9876543210'), {
      valid: true,
      e164: '+919876543210',
    });
    assert.deepEqual(validateHelpDeskPhone('+91 98111 22334'), {
      valid: true,
      e164: '+919811122334',
    });
    assert.equal(validateHelpDeskPhone('1234').valid, false);
    assert.equal(validateHelpDeskPhone('', { required: true }).valid, false);
  });

  it('always resolves free trial duration to fixed 7 days', () => {
    assert.equal(DEFAULT_TRIAL_DURATION_DAYS, 7);
  });

  it('requires city, state, address, gym name, owner name, phone, plan, and tenure with field-level errors', () => {
    const missing = validateTenantCreateForm(
      {
        name: '',
        ownerName: '',
        ownerPhone: '',
        ownerEmail: 'not-an-email',
        phone: '',
        city: '',
        state: '',
        country: 'India',
        address: '',
        planId: '',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
      defaultPlans
    );

    assert.equal(missing.valid, false);
    assert.ok(missing.fieldErrors.name);
    assert.ok(missing.fieldErrors.ownerName);
    assert.ok(missing.fieldErrors.ownerPhone);
    assert.ok(missing.fieldErrors.ownerEmail);
    assert.ok(missing.fieldErrors.city);
    assert.ok(missing.fieldErrors.state);
    assert.ok(missing.fieldErrors.address);
    assert.ok(missing.fieldErrors.planId);
  });

  it('accepts a complete tenant form with Help Desk Number and fixed 7-day trial and rejects invalid Help Desk numbers', () => {
    const validStandard = validateTenantCreateForm(
      {
        name: 'Iron Peak Fitness',
        ownerName: 'Aarav Kulkarni',
        ownerPhone: '9820011223',
        helpDeskPhone: '9820099887',
        ownerEmail: 'aarav@ironpeak.in',
        phone: '',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: '12 Baner Road, Near Balewadi High Street',
        planId: 'plan-growth',
        billingInterval: 'YEARLY',
        subscriptionMode: 'TRIAL',
      },
      defaultPlans
    );
    assert.equal(validStandard.valid, true);
    assert.equal(validStandard.normalizedOwnerPhone, '+919820011223');
    assert.equal(validStandard.normalizedHelpDeskPhone, '+919820099887');
    assert.equal(validStandard.resolvedTrialDays, 7);

    const invalidHelpDesk = validateTenantCreateForm(
      {
        name: 'Iron Peak Fitness',
        ownerName: 'Aarav Kulkarni',
        ownerPhone: '9820011223',
        helpDeskPhone: '99',
        ownerEmail: 'aarav@ironpeak.in',
        phone: '',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: '12 Baner Road',
        planId: 'plan-growth',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
      defaultPlans
    );
    assert.equal(invalidHelpDesk.valid, false);
    assert.ok(invalidHelpDesk.fieldErrors.helpDeskPhone);

    const enterprisePaidMissingFee = validateTenantCreateForm(
      {
        name: 'Titan Enterprise',
        ownerName: 'Meera Nair',
        ownerPhone: '9876501234',
        ownerEmail: '',
        phone: '',
        city: 'Kochi',
        state: 'Kerala',
        country: 'India',
        address: 'MG Road Tower 2',
        planId: 'plan-enterprise',
        billingInterval: 'YEARLY',
        subscriptionMode: 'PAID',
        customEnterprisePriceInr: '0',
      },
      defaultPlans
    );
    assert.equal(enterprisePaidMissingFee.valid, false);
    assert.ok(enterprisePaidMissingFee.fieldErrors.customEnterprisePriceInr);

    const enterprisePaidValid = validateTenantCreateForm(
      {
        name: 'Titan Enterprise',
        ownerName: 'Meera Nair',
        ownerPhone: '9876501234',
        ownerEmail: '',
        phone: '',
        city: 'Kochi',
        state: 'Kerala',
        country: 'India',
        address: 'MG Road Tower 2',
        planId: 'plan-enterprise',
        billingInterval: 'YEARLY',
        subscriptionMode: 'PAID',
        customEnterprisePriceInr: '49990',
        payment: {
          paymentMethod: 'BANK_TRANSFER',
          paymentDateIso: '2026-12-05',
          transactionReference: 'NEFT-TITAN-2026',
        },
        todayIso: '2026-12-05',
      },
      defaultPlans
    );
    assert.equal(enterprisePaidValid.valid, true);

    const paidMissingVerification = validateTenantCreateForm(
      {
        name: 'Titan Paid Missing Ref',
        ownerName: 'Meera Nair',
        ownerPhone: '9876501234',
        ownerEmail: '',
        phone: '',
        city: 'Kochi',
        state: 'Kerala',
        country: 'India',
        address: 'MG Road Tower 2',
        planId: 'plan-growth',
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          paymentMethod: 'UPI',
          paymentDateIso: '2026-12-10',
          transactionReference: 'ab',
        },
        todayIso: '2026-12-05',
      },
      defaultPlans
    );
    assert.equal(paidMissingVerification.valid, false);
    assert.ok(paidMissingVerification.fieldErrors.transactionReference);
    assert.ok(paidMissingVerification.fieldErrors.paymentDateIso);
  });

  it('formats City & State cleanly without stray commas', () => {
    assert.equal(formatGymCityState('Bengaluru', 'Karnataka'), 'Bengaluru, Karnataka');
    assert.equal(formatGymCityState('Mumbai', ''), 'Mumbai');
    assert.equal(formatGymCityState('', 'Delhi'), 'Delhi');
    assert.equal(formatGymCityState('', ''), '');
    assert.equal(
      formatGymCityState({ city: 'Pune', state: 'Maharashtra' }),
      'Pune, Maharashtra'
    );
  });

  it('validates Paid Subscription payment amounts (Monthly, Annual, Enterprise), notes, and strict transaction references while keeping Free Trial free of payment fields', () => {
    const starterPlan = defaultPlans.find((p) => p.code === 'STARTER')!;
    const growthPlan = defaultPlans.find((p) => p.code === 'GROWTH')!;
    const enterprisePlan = defaultPlans.find((p) => p.code === 'ENTERPRISE')!;

    // 1. Free Trial requires no payment fields at all
    const trialRes = validateTenantCreateForm(
      {
        name: 'Zenith Trial Gym',
        ownerName: 'Rohan Sharma',
        ownerPhone: '9811223344',
        ownerEmail: '',
        phone: '',
        city: 'Jaipur',
        state: 'Rajasthan',
        country: 'India',
        address: '45 Tonk Road',
        planId: starterPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'TRIAL',
      },
      defaultPlans
    );
    assert.equal(trialRes.valid, true);
    assert.equal(trialRes.resolvedTrialDays, 7);

    // 2. Paid Monthly exact price passes, tampered amount fails
    const monthlyExact = validateTenantCreateForm(
      {
        name: 'Pulse Paid Monthly',
        ownerName: 'Rohan Sharma',
        ownerPhone: '9811223344',
        ownerEmail: '',
        phone: '',
        city: 'Jaipur',
        state: 'Rajasthan',
        country: 'India',
        address: '45 Tonk Road',
        planId: starterPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          amountInr: String(starterPlan.monthlyPriceMinor / 100),
          paymentMethod: 'UPI',
          paymentDateIso: '2026-12-05',
          transactionReference: 'UTR202612050091',
          notes: 'Settled via UPI',
        },
        todayIso: '2026-12-05',
      },
      defaultPlans
    );
    assert.equal(monthlyExact.valid, true);

    // 2. Partial payment (₹885 on ₹1,499 Growth Monthly) is allowed; overpayment, zero, and negative are rejected
    const partialAllowed = validateTenantCreateForm(
      {
        name: 'Pulse Paid Partial',
        ownerName: 'Rohan Sharma',
        ownerPhone: '9811223344',
        ownerEmail: '',
        phone: '',
        city: 'Jaipur',
        state: 'Rajasthan',
        country: 'India',
        address: '45 Tonk Road',
        planId: growthPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          amountInr: '885',
          paymentMethod: 'BANK_TRANSFER',
          paymentDateIso: '2026-12-05',
          transactionReference: 'NEFT-2026-8841',
        },
        todayIso: '2026-12-05',
      },
      defaultPlans
    );
    assert.equal(partialAllowed.valid, true);

    const overpaymentRejected = validateTenantCreateForm(
      {
        name: 'Pulse Paid Overpayment',
        ownerName: 'Rohan Sharma',
        ownerPhone: '9811223344',
        ownerEmail: '',
        phone: '',
        city: 'Jaipur',
        state: 'Rajasthan',
        country: 'India',
        address: '45 Tonk Road',
        planId: starterPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          amountInr: String(starterPlan.monthlyPriceMinor / 100 + 100),
          paymentMethod: 'BANK_TRANSFER',
          paymentDateIso: '2026-12-05',
          transactionReference: 'NEFT-2026-8842',
        },
        todayIso: '2026-12-05',
      },
      defaultPlans
    );
    assert.equal(overpaymentRejected.valid, false);
    assert.ok(overpaymentRejected.fieldErrors.paymentAmountInr);

    for (const invalidAmt of ['0', '-250', '500.123']) {
      const badAmtRes = validateTenantCreateForm(
        {
          name: 'Pulse Bad Amount',
          ownerName: 'Rohan Sharma',
          ownerPhone: '9811223344',
          ownerEmail: '',
          phone: '',
          city: 'Jaipur',
          state: 'Rajasthan',
          country: 'India',
          address: '45 Tonk Road',
          planId: growthPlan.id,
          billingInterval: 'MONTHLY',
          subscriptionMode: 'PAID',
          payment: {
            amountInr: invalidAmt,
            paymentMethod: 'UPI',
            paymentDateIso: '2026-12-05',
            transactionReference: 'UPI-2026-9911',
          },
          todayIso: '2026-12-05',
        },
        defaultPlans
      );
      assert.equal(badAmtRes.valid, false);
      assert.ok(badAmtRes.fieldErrors.paymentAmountInr);
    }

    // 3. Enterprise custom pricing matches entered payment amount
    const enterpriseMatch = validateTenantCreateForm(
      {
        name: 'Apex Enterprise Hub',
        ownerName: 'Ananya Verma',
        ownerPhone: '9822334455',
        ownerEmail: '',
        phone: '',
        city: 'Hyderabad',
        state: 'Telangana',
        country: 'India',
        address: 'HITEC City Tower 4',
        planId: enterprisePlan.id,
        billingInterval: 'YEARLY',
        subscriptionMode: 'PAID',
        customEnterprisePriceInr: '75000',
        payment: {
          amountInr: '75000',
          paymentMethod: 'BANK_TRANSFER',
          paymentDateIso: '2026-12-05',
          transactionReference: 'RTGS/APEX/2026',
          notes: 'Annual enterprise contract',
        },
        todayIso: '2026-12-05',
      },
      defaultPlans
    );
    assert.equal(enterpriseMatch.valid, true);

    // 4. Rejects punctuation-only or invalid transaction references & oversized notes
    const badRefAndNotes = validateTenantCreateForm(
      {
        name: 'Invalid Ref Gym',
        ownerName: 'Ananya Verma',
        ownerPhone: '9822334455',
        ownerEmail: '',
        phone: '',
        city: 'Hyderabad',
        state: 'Telangana',
        country: 'India',
        address: 'HITEC City',
        planId: starterPlan.id,
        billingInterval: 'MONTHLY',
        subscriptionMode: 'PAID',
        payment: {
          amountInr: String(starterPlan.monthlyPriceMinor / 100),
          paymentMethod: 'CARD',
          paymentDateIso: '2026-12-05',
          transactionReference: '---###---',
          notes: 'x'.repeat(501),
        },
        todayIso: '2026-12-05',
      },
      defaultPlans
    );
    assert.equal(badRefAndNotes.valid, false);
    assert.ok(badRefAndNotes.fieldErrors.transactionReference);
    assert.ok(badRefAndNotes.fieldErrors.paymentNotes);
  });

  it('enforces official 28 Indian States + 8 Union Territories and state-scoped Cities across Add and Edit Tenant validation', () => {
    assert.equal(INDIAN_STATES_AND_UTS.length, 36);
    assert.equal(
      INDIAN_STATES_AND_UTS.filter((s) => s.type === 'STATE').length,
      28
    );
    assert.equal(
      INDIAN_STATES_AND_UTS.filter((s) => s.type === 'UT').length,
      8
    );
    for (const entry of INDIAN_STATES_AND_UTS) {
      assert.ok(
        entry.cities.length >= 1,
        `${entry.name} must have at least one official city`
      );
    }

    // 1. Reject arbitrary state and arbitrary city
    const fakeState = validateIndianStateAndCity({
      state: 'Atlantis',
      city: 'Bengaluru',
    });
    assert.equal(fakeState.valid, false);
    assert.ok(fakeState.stateError);

    // 2. Reject city belonging to a different state (Mumbai under Karnataka)
    const crossState = validateIndianStateAndCity({
      state: 'Karnataka',
      city: 'Mumbai',
    });
    assert.equal(crossState.valid, false);
    assert.equal(crossState.stateError, undefined);
    assert.ok(crossState.cityError);

    // 3. Accept valid State & UT pairs + Super Admin custom catalog city
    assert.equal(
      validateIndianStateAndCity({ state: 'Karnataka', city: 'Bengaluru' }).valid,
      true
    );
    assert.equal(
      validateIndianStateAndCity({ state: 'Madhya Pradesh', city: 'Indore' }).valid,
      true
    );
    assert.equal(
      validateIndianStateAndCity({ state: 'Delhi', city: 'New Delhi' }).valid,
      true
    );
    assert.equal(
      validateIndianStateAndCity({ state: 'Ladakh', city: 'Leh' }).valid,
      true
    );
    assert.equal(
      validateIndianStateAndCity({
        state: 'Karnataka',
        city: 'Kundapura',
        extraCitiesByStateCode: { KA: ['Kundapura'] },
      }).valid,
      true
    );
    assert.ok(getCitiesForIndianState('Madhya Pradesh').includes('Bhopal'));
    assert.equal(getCitiesForIndianState('Madhya Pradesh').includes('Bengaluru'), false);

    // 4. Edit Tenant location validation: preserves untouched legacy/blank locations,
    //    rejects invalid edits or state-change without valid city, accepts valid updates.
    const untouchedLegacy = validateTenantEditLocation({
      state: '',
      city: '',
      previousState: '',
      previousCity: '',
    });
    assert.equal(untouchedLegacy.valid, true);
    assert.equal(untouchedLegacy.shouldUpdateState, false);

    const invalidStateChangeOldCity = validateTenantEditLocation({
      state: 'Madhya Pradesh',
      city: 'Bengaluru',
      previousState: 'Karnataka',
      previousCity: 'Bengaluru',
    });
    assert.equal(invalidStateChangeOldCity.valid, false);
    assert.ok(invalidStateChangeOldCity.cityError);

    const validEditUpdate = validateTenantEditLocation({
      state: 'Madhya Pradesh',
      city: 'Indore',
      previousState: 'Karnataka',
      previousCity: 'Bengaluru',
    });
    assert.equal(validEditUpdate.valid, true);
    assert.equal(validEditUpdate.canonicalState, 'Madhya Pradesh');
    assert.equal(validEditUpdate.canonicalCity, 'Indore');
  });
});
