import {
  ALL_ENTITLEMENT_FEATURES,
  type BillingInterval,
  type EntitlementFeatureKey,
  type GymEntitlementOverride,
  type GymRecord,
  type ResolvedGymEntitlements,
  type SaaSPlanDefinition,
  type SaasSubscription,
  type WhatsAppCreditPack,
} from '../../types/saas.ts';
import { addCalendarDays as addDaysIso, diffCalendarDays } from '../calculations/dateCalculations.ts';

export const DEFAULT_TRIAL_DAYS = 7;
export const DEFAULT_GRACE_PERIOD_DAYS = 3;
export const ANNUAL_DURATION_DAYS = 365;
export const MONTHLY_DURATION_DAYS = 30;

export const ENTITLEMENT_FEATURE_METADATA: Array<{
  key: EntitlementFeatureKey;
  label: string;
  description: string;
}> = [
  {
    key: 'members',
    label: 'Member Management',
    description: 'Member directory, profiles, memberships, and plans.',
  },
  {
    key: 'attendance_qr',
    label: 'Attendance & QR Check-In',
    description: 'Entrance kiosk QR check-in and manual attendance logging.',
  },
  {
    key: 'payments',
    label: 'Payments & Invoices',
    description: 'Invoice generation, payment recording, receipts, and dues.',
  },
  {
    key: 'advanced_reports',
    label: 'Advanced Analytics & Reports',
    description: 'Revenue trends, member growth, retention charts, and CSV exports.',
  },
  {
    key: 'staff_management',
    label: 'Staff Accounts & Permissions',
    description: 'Create staff logins with granular custom permissions.',
  },
  {
    key: 'member_portal',
    label: 'Member Self-Service Portal',
    description: 'Digital membership card, attendance history, and receipts for members.',
  },
  {
    key: 'whatsapp_automation',
    label: 'WhatsApp Expiry Automation',
    description: 'Automated WhatsApp expiry reminders, lifecycle alerts, and credit wallet.',
  },
  {
    key: 'workout_diet',
    label: 'Workout & Diet Programs',
    description: 'Structured member workout and nutrition plan assignments.',
  },
  {
    key: 'multi_branch',
    label: 'Multi-Branch Operations',
    description: 'Manage multiple physical branches inside a single gym tenant.',
  },
  {
    key: 'consolidated_analytics',
    label: 'Consolidated Multi-Gym Analytics',
    description: 'Cross-branch and portfolio-level performance comparisons.',
  },
  {
    key: 'backup_management',
    label: 'Automated Backups & Recovery',
    description: 'Scheduled encrypted snapshots, integrity checks, and controlled restore.',
  },
];

/**
 * Approved prepaid WhatsApp Credit Packs (INR before GST, stored in paise).
 */
export const APPROVED_WHATSAPP_CREDIT_PACKS: WhatsAppCreditPack[] = [
  { id: 'wa-pack-250', credits: 250, priceMinor: 19900, label: '250 Credits' },
  { id: 'wa-pack-500', credits: 500, priceMinor: 34900, label: '500 Credits' },
  { id: 'wa-pack-1000', credits: 1000, priceMinor: 64900, label: '1,000 Credits' },
  { id: 'wa-pack-2500', credits: 2500, priceMinor: 149900, label: '2,500 Credits' },
];

export function createDefaultSaasPlans(nowIso = new Date().toISOString()): SaaSPlanDefinition[] {
  return [
    {
      id: 'plan-starter',
      code: 'STARTER',
      name: 'Starter',
      description: 'Essential gym management for growing single-location fitness studios.',
      monthlyPriceMinor: 79900, // ₹799
      annualPriceMinor: 799000, // ₹7,990 (365 days)
      monthlyDurationDays: MONTHLY_DURATION_DAYS,
      annualDurationDays: ANNUAL_DURATION_DAYS,
      maxActiveMembers: 100,
      maxBranches: 1,
      maxStaff: 3,
      isCustomEnterprise: false,
      isActive: true,
      features: {
        members: true,
        attendance_qr: true,
        payments: true,
        advanced_reports: false,
        staff_management: true,
        member_portal: true,
        whatsapp_automation: false,
        workout_diet: false,
        multi_branch: false,
        consolidated_analytics: false,
        backup_management: true,
      },
      updatedAt: nowIso,
    },
    {
      id: 'plan-growth',
      code: 'GROWTH',
      name: 'Growth',
      description: 'Full analytics, WhatsApp expiry automation, and scale up to 500 active members.',
      monthlyPriceMinor: 149900, // ₹1,499
      annualPriceMinor: 1499000, // ₹14,990 (365 days)
      monthlyDurationDays: MONTHLY_DURATION_DAYS,
      annualDurationDays: ANNUAL_DURATION_DAYS,
      maxActiveMembers: 500,
      maxBranches: 2,
      maxStaff: 10,
      isCustomEnterprise: false,
      isActive: true,
      features: {
        members: true,
        attendance_qr: true,
        payments: true,
        advanced_reports: true,
        staff_management: true,
        member_portal: true,
        whatsapp_automation: true,
        workout_diet: true,
        multi_branch: false,
        consolidated_analytics: false,
        backup_management: true,
      },
      updatedAt: nowIso,
    },
    {
      id: 'plan-pro',
      code: 'PRO',
      name: 'Pro',
      description: 'Unlimited active members, multi-branch operations, consolidated analytics, and priority backup.',
      monthlyPriceMinor: 249900, // ₹2,499
      annualPriceMinor: 2499000, // ₹24,990 (365 days)
      monthlyDurationDays: MONTHLY_DURATION_DAYS,
      annualDurationDays: ANNUAL_DURATION_DAYS,
      maxActiveMembers: null, // Unlimited
      maxBranches: 5,
      maxStaff: null, // Unlimited
      isCustomEnterprise: false,
      isActive: true,
      features: {
        members: true,
        attendance_qr: true,
        payments: true,
        advanced_reports: true,
        staff_management: true,
        member_portal: true,
        whatsapp_automation: true,
        workout_diet: true,
        multi_branch: true,
        consolidated_analytics: true,
        backup_management: true,
      },
      updatedAt: nowIso,
    },
    {
      id: 'plan-enterprise',
      code: 'ENTERPRISE',
      name: 'Enterprise',
      description: 'Custom multi-gym chains with tailored limits, SLA, and custom entitlements configured by Super Admin.',
      monthlyPriceMinor: 0,
      annualPriceMinor: 0,
      monthlyDurationDays: MONTHLY_DURATION_DAYS,
      annualDurationDays: ANNUAL_DURATION_DAYS,
      maxActiveMembers: null,
      maxBranches: null,
      maxStaff: null,
      isCustomEnterprise: true,
      isActive: true,
      features: {
        members: true,
        attendance_qr: true,
        payments: true,
        advanced_reports: true,
        staff_management: true,
        member_portal: true,
        whatsapp_automation: true,
        workout_diet: true,
        multi_branch: true,
        consolidated_analytics: true,
        backup_management: true,
      },
      updatedAt: nowIso,
    },
  ];
}

export function findPlanForSubscription(
  subscription: SaasSubscription | undefined | null,
  plans: SaaSPlanDefinition[]
): SaaSPlanDefinition {
  if (subscription?.planId) {
    const byId = plans.find((p) => p.id === subscription.planId);
    if (byId) return byId;
  }
  const normalizedName = (subscription?.planName ?? '').trim().toLowerCase();
  if (normalizedName) {
    const exact = plans.find(
      (p) =>
        p.name.toLowerCase() === normalizedName ||
        p.code.toLowerCase() === normalizedName
    );
    if (exact) return exact;
    if (normalizedName.includes('enterprise')) {
      const ent = plans.find((p) => p.code === 'ENTERPRISE');
      if (ent) return ent;
    }
    if (normalizedName.includes('pro') || normalizedName.includes('scale')) {
      const pro = plans.find((p) => p.code === 'PRO');
      if (pro) return pro;
    }
    if (normalizedName.includes('growth')) {
      const growth = plans.find((p) => p.code === 'GROWTH');
      if (growth) return growth;
    }
    if (normalizedName.includes('starter')) {
      const starter = plans.find((p) => p.code === 'STARTER');
      if (starter) return starter;
    }
  }
  return plans.find((p) => p.code === 'PRO') ?? plans[0] ?? createDefaultSaasPlans()[2];
}

export function getPlanPriceMinor(
  plan: SaaSPlanDefinition,
  interval: BillingInterval,
  override?: GymEntitlementOverride | null
): number {
  if (interval === 'YEARLY') {
    if (
      override?.customAnnualPriceMinor !== undefined &&
      override?.customAnnualPriceMinor !== null
    ) {
      return override.customAnnualPriceMinor;
    }
    return plan.annualPriceMinor;
  }
  if (
    override?.customMonthlyPriceMinor !== undefined &&
    override?.customMonthlyPriceMinor !== null
  ) {
    return override.customMonthlyPriceMinor;
  }
  if (interval === 'QUARTERLY') return plan.monthlyPriceMinor * 3;
  if (interval === 'HALF_YEARLY') return plan.monthlyPriceMinor * 6;
  return plan.monthlyPriceMinor;
}

export function computeSubscriptionEndDateIso(
  startDateIso: string,
  interval: BillingInterval,
  plan?: SaaSPlanDefinition | null
): string {
  if (interval === 'YEARLY') {
    const days = plan?.annualDurationDays ?? ANNUAL_DURATION_DAYS;
    return addDaysIso(startDateIso, Math.max(1, days));
  }
  if (interval === 'QUARTERLY') {
    return addDaysIso(startDateIso, 90);
  }
  if (interval === 'HALF_YEARLY') {
    return addDaysIso(startDateIso, 180);
  }
  const days = plan?.monthlyDurationDays ?? MONTHLY_DURATION_DAYS;
  return addDaysIso(startDateIso, Math.max(1, days));
}

export interface GraceEvaluation {
  isTrial: boolean;
  trialDaysRemaining: number;
  isInGracePeriod: boolean;
  graceDaysRemaining: number;
  graceEndDateIso: string;
  isExpiredBeyondGrace: boolean;
}

/**
 * Evaluates 7-day trial countdown and 3-day post-expiry grace period.
 * Data is NEVER deleted after expiry or cancellation.
 */
export function evaluateSubscriptionGraceWindow(
  subscription: SaasSubscription | undefined | null,
  asOfDateIso: string
): GraceEvaluation {
  if (!subscription) {
    return {
      isTrial: false,
      trialDaysRemaining: 0,
      isInGracePeriod: false,
      graceDaysRemaining: 0,
      graceEndDateIso: asOfDateIso,
      isExpiredBeyondGrace: false,
    };
  }

  const graceDays = subscription.gracePeriodDays ?? DEFAULT_GRACE_PERIOD_DAYS;
  const graceEndDateIso = addDaysIso(subscription.endDateIso, graceDays);

  if (subscription.status === 'TRIAL') {
    const daysLeft = diffCalendarDays(asOfDateIso, subscription.endDateIso);
    return {
      isTrial: true,
      trialDaysRemaining: Math.max(0, daysLeft),
      isInGracePeriod: false,
      graceDaysRemaining: 0,
      graceEndDateIso: subscription.endDateIso,
      isExpiredBeyondGrace: daysLeft < 0,
    };
  }

  if (subscription.status === 'CANCELLED') {
    return {
      isTrial: false,
      trialDaysRemaining: 0,
      isInGracePeriod: false,
      graceDaysRemaining: 0,
      graceEndDateIso: subscription.endDateIso,
      isExpiredBeyondGrace: asOfDateIso > subscription.endDateIso,
    };
  }

  const daysPastEnd = diffCalendarDays(subscription.endDateIso, asOfDateIso);
  if (daysPastEnd > 0 && daysPastEnd <= graceDays) {
    return {
      isTrial: false,
      trialDaysRemaining: 0,
      isInGracePeriod: true,
      graceDaysRemaining: Math.max(0, graceDays - daysPastEnd),
      graceEndDateIso,
      isExpiredBeyondGrace: false,
    };
  }

  if (daysPastEnd > graceDays) {
    return {
      isTrial: false,
      trialDaysRemaining: 0,
      isInGracePeriod: false,
      graceDaysRemaining: 0,
      graceEndDateIso,
      isExpiredBeyondGrace: true,
    };
  }

  return {
    isTrial: false,
    trialDaysRemaining: 0,
    isInGracePeriod: false,
    graceDaysRemaining: 0,
    graceEndDateIso,
    isExpiredBeyondGrace: false,
  };
}

/**
 * Single source of truth for resolving a gym's active feature entitlements and resource limits.
 * Combines SaaSPlanDefinition + optional per-gym GymEntitlementOverride (Enterprise custom limits).
 */
export function resolveGymEntitlements(params: {
  gym: GymRecord;
  subscription: SaasSubscription | undefined | null;
  plans: SaaSPlanDefinition[];
  override?: GymEntitlementOverride | null;
  activeMemberCount: number;
  branchCount: number;
  staffCount: number;
  asOfDateIso: string;
}): ResolvedGymEntitlements {
  const plan = findPlanForSubscription(params.subscription, params.plans);
  const override = params.override ?? null;
  const grace = evaluateSubscriptionGraceWindow(params.subscription, params.asOfDateIso);

  const features = {} as Record<EntitlementFeatureKey, boolean>;
  for (const key of ALL_ENTITLEMENT_FEATURES) {
    const baseVal = Boolean(plan.features[key]);
    const overrideVal = override?.features?.[key];
    features[key] = overrideVal !== undefined ? Boolean(overrideVal) : baseVal;
  }

  const maxActiveMembers =
    override && override.maxActiveMembers !== undefined
      ? override.maxActiveMembers
      : plan.maxActiveMembers;
  const maxBranches =
    override && override.maxBranches !== undefined
      ? override.maxBranches
      : plan.maxBranches;
  const maxStaff =
    override && override.maxStaff !== undefined ? override.maxStaff : plan.maxStaff;

  const isPaidPlan =
    params.subscription?.status === 'ACTIVE' ||
    (params.subscription?.status === 'PAST_DUE' && grace.isInGracePeriod);

  // Every paid plan receives basic data protection & backup export.
  if (isPaidPlan && !features.backup_management) {
    features.backup_management = true;
  }

  const canAddMember =
    maxActiveMembers === null || params.activeMemberCount < maxActiveMembers;
  const canAddBranch = maxBranches === null || params.branchCount < maxBranches;
  const canAddStaff = maxStaff === null || params.staffCount < maxStaff;

  return {
    gymId: params.gym.id,
    planId: plan.id,
    planCode: plan.code,
    planName: plan.name,
    subscriptionStatus: params.subscription?.status ?? 'TRIAL',
    billingInterval: params.subscription?.billingInterval ?? 'MONTHLY',
    isPaidPlan,
    isTrial: grace.isTrial,
    isInGracePeriod: grace.isInGracePeriod,
    graceDaysRemaining: grace.graceDaysRemaining,
    trialDaysRemaining: grace.trialDaysRemaining,
    trialDurationDays:
      params.subscription?.status === 'TRIAL'
        ? (params.subscription.trialDurationDays ?? DEFAULT_TRIAL_DAYS)
        : null,
    trialEndDateIso:
      params.subscription?.status === 'TRIAL'
        ? params.subscription.endDateIso
        : null,
    features,
    limits: {
      maxActiveMembers,
      maxBranches,
      maxStaff,
    },
    usage: {
      activeMembers: params.activeMemberCount,
      branches: params.branchCount,
      staff: params.staffCount,
    },
    canAddMember,
    canAddBranch,
    canAddStaff,
  };
}

export function getPlanTierRank(plan: Pick<SaaSPlanDefinition, 'code' | 'monthlyPriceMinor'>): number {
  const rankOrder: Record<string, number> = {
    STARTER: 1,
    GROWTH: 2,
    PRO: 3,
    ENTERPRISE: 4,
  };
  const explicit = rankOrder[String(plan.code ?? '').toUpperCase()];
  if (explicit !== undefined) return explicit;
  if (plan.monthlyPriceMinor >= 249900) return 3;
  if (plan.monthlyPriceMinor >= 149900) return 2;
  return 1;
}

export function classifyPlanTierDirection(
  currentPlan: SaaSPlanDefinition,
  targetPlan: SaaSPlanDefinition,
  currentInterval: BillingInterval,
  targetInterval: BillingInterval
): 'UPGRADE' | 'DOWNGRADE' | 'SAME_TIER' {
  const currentRank = getPlanTierRank(currentPlan);
  const targetRank = getPlanTierRank(targetPlan);
  if (targetRank > currentRank) return 'UPGRADE';
  if (targetRank < currentRank) return 'DOWNGRADE';
  if (currentInterval !== 'YEARLY' && targetInterval === 'YEARLY') return 'UPGRADE';
  if (currentInterval === 'YEARLY' && targetInterval !== 'YEARLY') return 'DOWNGRADE';
  if (targetPlan.monthlyPriceMinor > currentPlan.monthlyPriceMinor) return 'UPGRADE';
  if (targetPlan.monthlyPriceMinor < currentPlan.monthlyPriceMinor) return 'DOWNGRADE';
  return 'SAME_TIER';
}

export function isPlanUpgrade(
  currentPlan: SaaSPlanDefinition,
  targetPlan: SaaSPlanDefinition,
  currentInterval: BillingInterval,
  targetInterval: BillingInterval
): boolean {
  return (
    classifyPlanTierDirection(currentPlan, targetPlan, currentInterval, targetInterval) ===
    'UPGRADE'
  );
}

export function isFeatureEntitled(
  entitlements: ResolvedGymEntitlements,
  feature: EntitlementFeatureKey
): boolean {
  return Boolean(entitlements.features[feature]);
}
