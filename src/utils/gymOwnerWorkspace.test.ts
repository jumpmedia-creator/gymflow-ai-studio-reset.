import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateRenewalEligibilityWindow,
  formatGymCityState,
  formatGymHeaderAddress,
  formatPlanMemberLimitLabel,
  RENEWAL_ELIGIBILITY_WINDOW_DAYS,
  shouldShowGymSwitcher,
} from './gymOwnerWorkspace.ts';
import { createDefaultSaasPlans } from '../services/entitlements/entitlementService.ts';
import type { OwnedGymSummary } from '../types/saas.ts';

function makeOwnedGym(id: string, name: string, address: string, city: string, state: string): OwnedGymSummary {
  return {
    id,
    name,
    address,
    city,
    state,
    country: 'India',
    status: 'ACTIVE',
    planId: 'plan-growth',
    planName: 'Growth (Monthly)',
    subscriptionStatus: 'ACTIVE',
    billingInterval: 'MONTHLY',
    renewalDateIso: '2026-06-01',
  };
}

describe('Part 4 — Gym Owner Header, Multi-Gym Switcher, and Renewal Eligibility', () => {
  it('formats gym header address with street address and cleanly falls back to city & state when address is incomplete', () => {
    assert.equal(
      formatGymHeaderAddress({
        address: '100ft Rd, Indiranagar, Bengaluru, Karnataka',
        city: 'Bengaluru',
        state: 'Karnataka',
      }),
      '100ft Rd, Indiranagar, Bengaluru, Karnataka'
    );

    // Street address without city/state appends locality concisely
    assert.equal(
      formatGymHeaderAddress({
        address: '42 Linking Road',
        city: 'Mumbai',
        state: 'Maharashtra',
      }),
      '42 Linking Road, Mumbai, Maharashtra'
    );

    // Blank address falls back to city, state
    assert.equal(
      formatGymHeaderAddress({
        address: '',
        city: 'Pune',
        state: 'Maharashtra',
      }),
      'Pune, Maharashtra'
    );

    // Partial city only
    assert.equal(
      formatGymHeaderAddress({
        address: '   ',
        city: 'Jaipur',
        state: '',
      }),
      'Jaipur'
    );

    // City + state helper
    assert.equal(
      formatGymCityState({ city: 'Bengaluru', state: 'Karnataka' }),
      'Bengaluru, Karnataka'
    );
  });

  it('shows multi-gym switcher dropdown ONLY when owner has more than one gym', () => {
    const oneGym = [makeOwnedGym('gym-1', 'Iron Core', 'Indiranagar', 'Bengaluru', 'Karnataka')];
    const twoSameNameGyms = [
      makeOwnedGym('gym-1', 'Iron Core', 'Indiranagar 100ft Rd', 'Bengaluru', 'Karnataka'),
      makeOwnedGym('gym-2', 'Iron Core', 'Koramangala 4th Block', 'Bengaluru', 'Karnataka'),
    ];

    assert.equal(shouldShowGymSwitcher('GYM_OWNER', []), false);
    assert.equal(shouldShowGymSwitcher('GYM_OWNER', oneGym), false);
    assert.equal(shouldShowGymSwitcher('GYM_OWNER', twoSameNameGyms), true);
    assert.equal(shouldShowGymSwitcher('GYM_STAFF', twoSameNameGyms), false);
    assert.equal(shouldShowGymSwitcher('SUPER_ADMIN', twoSameNameGyms), false);
  });

  it('enforces the 7-day pre-expiry renewal eligibility window and blocks cancelled or duplicate pending renewals', () => {
    assert.equal(RENEWAL_ELIGIBILITY_WINDOW_DAYS, 7);

    // Paid ACTIVE gym with 20 days remaining -> NOT eligible yet
    const tooEarly = evaluateRenewalEligibilityWindow({
      gymStatus: 'ACTIVE',
      subscriptionStatus: 'ACTIVE',
      endDateIso: '2026-05-25',
      todayIso: '2026-05-05',
      outstandingMinor: 0,
      hasPendingRenewal: false,
    });
    assert.equal(tooEarly.eligible, false);
    assert.equal(tooEarly.daysUntilExpiry, 20);
    assert.equal(tooEarly.renewalAvailableFromIso, '2026-05-18');

    // Paid ACTIVE gym with exactly 7 days remaining -> ELIGIBLE
    const withinWindow = evaluateRenewalEligibilityWindow({
      gymStatus: 'ACTIVE',
      subscriptionStatus: 'ACTIVE',
      endDateIso: '2026-05-12',
      todayIso: '2026-05-05',
      outstandingMinor: 0,
      hasPendingRenewal: false,
    });
    assert.equal(withinWindow.eligible, true);
    assert.equal(withinWindow.daysUntilExpiry, 7);

    // Already has a pending UPI payment awaiting verification -> BLOCKED
    const alreadyPending = evaluateRenewalEligibilityWindow({
      gymStatus: 'ACTIVE',
      subscriptionStatus: 'ACTIVE',
      endDateIso: '2026-05-08',
      todayIso: '2026-05-05',
      outstandingMinor: 0,
      hasPendingRenewal: true,
    });
    assert.equal(alreadyPending.eligible, false);
    assert.match(alreadyPending.reason, /awaiting Super Admin verification/i);

    // Cancelled subscription -> BLOCKED forever from direct renewal
    const cancelled = evaluateRenewalEligibilityWindow({
      gymStatus: 'CANCELLED',
      subscriptionStatus: 'CANCELLED',
      endDateIso: '2026-05-01',
      todayIso: '2026-05-05',
      outstandingMinor: 149900,
      hasPendingRenewal: false,
    });
    assert.equal(cancelled.eligible, false);
    assert.match(cancelled.reason, /cancelled/i);

    // Trial gym -> ELIGIBLE to submit paid renewal for Admin verification
    const trial = evaluateRenewalEligibilityWindow({
      gymStatus: 'TRIAL',
      subscriptionStatus: 'TRIAL',
      endDateIso: '2026-05-10',
      todayIso: '2026-05-05',
      outstandingMinor: 0,
      hasPendingRenewal: false,
    });
    assert.equal(trial.eligible, true);
  });

  it('formats authoritative plan member limits accurately for Starter, Growth, Pro, and Enterprise', () => {
    const plans = createDefaultSaasPlans();
    const starter = plans.find((p) => p.code === 'STARTER')!;
    const growth = plans.find((p) => p.code === 'GROWTH')!;
    const pro = plans.find((p) => p.code === 'PRO')!;
    const enterprise = plans.find((p) => p.code === 'ENTERPRISE')!;

    assert.equal(formatPlanMemberLimitLabel(starter), 'Up to 100');
    assert.equal(formatPlanMemberLimitLabel(growth), 'Up to 500');
    assert.equal(formatPlanMemberLimitLabel(pro), 'Unlimited');
    assert.equal(formatPlanMemberLimitLabel(enterprise), 'Configurable');
  });
});
