import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APPROVED_WHATSAPP_CREDIT_PACKS,
  ANNUAL_DURATION_DAYS,
  DEFAULT_GRACE_PERIOD_DAYS,
  DEFAULT_TRIAL_DAYS,
  computeSubscriptionEndDateIso,
  createDefaultSaasPlans,
  evaluateSubscriptionGraceWindow,
  isFeatureEntitled,
  isPlanUpgrade,
  resolveGymEntitlements,
} from './entitlementService';
import type { GymRecord, SaasSubscription } from '../../types/saas';

const sampleGym: GymRecord = {
  id: 'gym-test-1',
  name: 'Iron Pulse',
  slug: 'iron-pulse',
  ownerUserId: 'usr-owner-1',
  status: 'ACTIVE',
  createdAtIso: '2026-01-01',
  cancelledAtIso: null,
  settings: {
    gymName: 'Iron Pulse',
    logoText: 'IP',
    address: 'Indiranagar, Bengaluru',
    phone: '+919800011111',
    email: 'desk@ironpulse.in',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    operatingHours: '05:00 - 22:00',
    taxRatePercent: 18,
    maxStaffDiscountPercent: 10,
    freezeRequiresApproval: false,
    allowMultipleCheckInsPerDay: false,
    minCheckInIntervalMinutes: 30,
    qrMode: 'ROTATING',
    qrTokenTtlSeconds: 60,
    memberIdPrefix: 'IP',
    paymentMethods: ['UPI', 'CASH', 'CARD'],
    notificationsEnabled: true,
  },
};

test('default SaaS plans match approved INR pricing and active member limits', () => {
  const plans = createDefaultSaasPlans();
  const starter = plans.find((p) => p.code === 'STARTER')!;
  const growth = plans.find((p) => p.code === 'GROWTH')!;
  const pro = plans.find((p) => p.code === 'PRO')!;
  const enterprise = plans.find((p) => p.code === 'ENTERPRISE')!;

  assert.equal(starter.monthlyPriceMinor, 79900);
  assert.equal(starter.annualPriceMinor, 799000);
  assert.equal(starter.maxActiveMembers, 100);
  assert.equal(starter.features.whatsapp_automation, false);
  assert.equal(starter.features.advanced_reports, false);
  assert.equal(starter.features.backup_management, true);

  assert.equal(growth.monthlyPriceMinor, 149900);
  assert.equal(growth.annualPriceMinor, 1499000);
  assert.equal(growth.maxActiveMembers, 500);
  assert.equal(growth.features.whatsapp_automation, true);
  assert.equal(growth.features.advanced_reports, true);

  assert.equal(pro.monthlyPriceMinor, 249900);
  assert.equal(pro.annualPriceMinor, 2499000);
  assert.equal(pro.maxActiveMembers, null);
  assert.equal(pro.features.multi_branch, true);
  assert.equal(pro.features.consolidated_analytics, true);

  assert.equal(enterprise.isCustomEnterprise, true);
  assert.equal(enterprise.maxActiveMembers, null);
  assert.equal(DEFAULT_TRIAL_DAYS, 7);
  assert.equal(DEFAULT_GRACE_PERIOD_DAYS, 3);
  assert.equal(ANNUAL_DURATION_DAYS, 365);
});

test('approved WhatsApp prepaid credit packs match exact INR before GST schedule', () => {
  assert.deepEqual(
    APPROVED_WHATSAPP_CREDIT_PACKS.map((p) => [p.credits, p.priceMinor]),
    [
      [250, 19900],
      [500, 34900],
      [1000, 64900],
      [2500, 149900],
    ]
  );
});

test('computes 365-day annual and 30-day monthly subscription end dates accurately', () => {
  const plans = createDefaultSaasPlans();
  const growth = plans.find((p) => p.code === 'GROWTH')!;
  assert.equal(computeSubscriptionEndDateIso('2026-01-01', 'YEARLY', growth), '2027-01-01');
  assert.equal(computeSubscriptionEndDateIso('2026-01-01', 'MONTHLY', growth), '2026-01-31');
});

test('evaluates 7-day trial countdown and 3-day post-expiry grace period accurately', () => {
  const trialSub: SaasSubscription = {
    id: 'sub-trial',
    gymId: sampleGym.id,
    planId: 'plan-growth',
    planName: 'Growth',
    billingInterval: 'MONTHLY',
    priceMinor: 149900,
    startDateIso: '2026-04-01',
    endDateIso: '2026-04-08',
    status: 'TRIAL',
    gracePeriodDays: 3,
  };
  const trialCheck = evaluateSubscriptionGraceWindow(trialSub, '2026-04-05');
  assert.equal(trialCheck.isTrial, true);
  assert.equal(trialCheck.trialDaysRemaining, 3);
  assert.equal(trialCheck.isExpiredBeyondGrace, false);

  const expiredSub: SaasSubscription = {
    ...trialSub,
    status: 'PAST_DUE',
    endDateIso: '2026-04-10',
  };
  const day2Grace = evaluateSubscriptionGraceWindow(expiredSub, '2026-04-12');
  assert.equal(day2Grace.isInGracePeriod, true);
  assert.equal(day2Grace.graceDaysRemaining, 1);
  assert.equal(day2Grace.isExpiredBeyondGrace, false);

  const day4Past = evaluateSubscriptionGraceWindow(expiredSub, '2026-04-14');
  assert.equal(day4Past.isInGracePeriod, false);
  assert.equal(day4Past.isExpiredBeyondGrace, true);
});

test('resolves plan entitlements, active member caps, and custom Enterprise overrides', () => {
  const plans = createDefaultSaasPlans();
  const starterSub: SaasSubscription = {
    id: 'sub-1',
    gymId: sampleGym.id,
    planId: 'plan-starter',
    planName: 'Starter',
    billingInterval: 'MONTHLY',
    priceMinor: 79900,
    startDateIso: '2026-04-01',
    endDateIso: '2026-05-01',
    status: 'ACTIVE',
  };

  const atLimit = resolveGymEntitlements({
    gym: sampleGym,
    subscription: starterSub,
    plans,
    activeMemberCount: 100,
    branchCount: 1,
    staffCount: 2,
    asOfDateIso: '2026-04-15',
  });
  assert.equal(atLimit.canAddMember, false);
  assert.equal(atLimit.canAddStaff, true);
  assert.equal(isFeatureEntitled(atLimit, 'whatsapp_automation'), false);
  assert.equal(isFeatureEntitled(atLimit, 'backup_management'), true);

  // Enterprise/custom per-gym override elevates limit & unlocks WhatsApp without changing plan for other gyms
  const overridden = resolveGymEntitlements({
    gym: sampleGym,
    subscription: starterSub,
    plans,
    override: {
      gymId: sampleGym.id,
      maxActiveMembers: 250,
      features: { whatsapp_automation: true },
      updatedAt: '2026-04-15T00:00:00.000Z',
    },
    activeMemberCount: 100,
    branchCount: 1,
    staffCount: 2,
    asOfDateIso: '2026-04-15',
  });
  assert.equal(overridden.canAddMember, true);
  assert.equal(overridden.limits.maxActiveMembers, 250);
  assert.equal(isFeatureEntitled(overridden, 'whatsapp_automation'), true);

  const starterPlan = plans.find((p) => p.code === 'STARTER')!;
  const growthPlan = plans.find((p) => p.code === 'GROWTH')!;
  assert.equal(isPlanUpgrade(starterPlan, growthPlan, 'MONTHLY', 'MONTHLY'), true);
  assert.equal(isPlanUpgrade(growthPlan, starterPlan, 'MONTHLY', 'MONTHLY'), false);
  assert.equal(isPlanUpgrade(growthPlan, growthPlan, 'MONTHLY', 'YEARLY'), true);
});
