import {
  ALL_STAFF_PERMISSIONS,
  CHECK_IN_ONLY_STAFF_PERMISSIONS,
  type AnnouncementItem,
  type AuditLogEntry,
  type AuthSessionUser,
  type BackupRestorePlanPreview,
  type BillingInterval,
  type DiscountType,
  type EntitlementFeatureKey,
  type GymAttendanceRecord,
  type GymBackupPolicy,
  type GymBackupRecord,
  type GymEntitlementOverride,
  type GymMemberRecord,
  type GymRecord,
  type GymSettings,
  type GymStatus,
  type InvoiceRecord,
  type KioskDevice,
  type MembershipPlan,
  type MembershipRecord,
  type NotificationItem,
  type OwnedGymSummary,
  type PaymentMethod,
  type PaymentRecord,
  type PlanChangeRequestRecord,
  type PlanChangeWelcomeNotification,
  type PlanDurationType,
  type ReportsPackConfig,
  type ResolvedGymEntitlements,
  type SaaSPlanDefinition,
  type SaasInvoiceRecord,
  type SaasPaymentMethod,
  type SaasPaymentRecord,
  type SaasPlanChangeHistoryRecord,
  type SaasRenewalEligibility,
  type SaasSubscription,
  type SaleCategory,
  type StaffAccountRecord,
  type StaffPermission,
  SUPPORT_TICKET_CATEGORIES,
  SUPPORT_TICKET_STATUSES,
  type SupportTicketCategory,
  type SupportTicketEvent,
  type SupportTicketMessage,
  type SupportTicketRecord,
  type SupportTicketStatus,
  type TenantDeletionAuditRecord,
  type TenantDeletionCounts,
  type TenantDeletionDataSummary,
  type TenantDeletionStage,
  type TenantPaymentRequiredInfo,
  type ThemePreference,
  type UserRole,
  type DirectWhatsAppDraftRecord,
  type DirectWhatsAppMemberContext,
  type DirectWhatsAppMessageType,
  type DirectWhatsAppTemplateOption,
  type WhatsAppActiveMemberOption,
  type WhatsAppBirthdayHistoryItem,
  type WhatsAppBirthdayMemberItem,
  type WhatsAppConfigRecord,
  type WhatsAppCreditPurchaseRecord,
  type WhatsAppCreditTransaction,
  type WhatsAppDashboardMetrics,
  type WhatsAppManualMessageType,
  type WhatsAppManualPreviewRecipient,
  type WhatsAppManualRecipientGroup,
  type WhatsAppManualSendPreview,
  type WhatsAppMessageLog,
  type WhatsAppNotificationType,
  type WhatsAppWalletRecord,
  type WhatsAppWalletReconciliation,
} from '../src/types/saas.ts';
import {
  addCalendarDays,
  DEFAULT_GYM_TIMEZONE,
  diffCalendarDays,
  getGymLocalDateIso,
  getGymLocalTimeParts,
  isValidIsoDate,
} from '../src/services/calculations/dateCalculations.ts';
import {
  calculateMembershipEndDate,
  calculateRenewalDates,
  calculateUnfreezeAdjustment,
  classifyMembershipExpirations,
  getEffectiveMembershipStatus,
  validateAndCalculateFreeze,
} from '../src/services/calculations/membershipCalculations.ts';
import crypto from 'node:crypto';
import {
  calculateDiscountMinor,
  calculateInvoiceFinancials,
  formatCurrencyMinor,
  validatePaymentAllocation,
} from '../src/services/calculations/paymentCalculations.ts';
import {
  ALLOWED_SAAS_PAYMENT_METHODS,
  calculatePlanChangeQuote,
  computeSaasPaymentTransition,
  evaluateSaasPaymentEligibility,
  evaluateTenantReactivationEligibility,
  formatSaasPaymentMethodLabel,
  getBillingIntervalMonths,
  reconcileSaasInvoices,
  validateSaasPaymentInput,
  type RecordSaasPaymentInput,
  type SaasPlanChangeQuote,
} from '../src/services/calculations/saasBillingCalculations.ts';
import {
  evaluateMemberLifecycleStatus,
  evaluateMembershipPaymentActivation,
  type MembershipPaymentActivationResult,
} from '../src/services/calculations/ownerDashboardCalculations.ts';
import { validateDateOfBirth } from '../src/services/member/memberAccessService.ts';
import {
  evaluateRenewalEligibilityWindow,
  RENEWAL_ELIGIBILITY_WINDOW_DAYS,
} from '../src/utils/gymOwnerWorkspace.ts';
import {
  buildActionCenterRequestKey,
  isIgnorableActionCategory,
  isValidPlatformOwnerRequestType,
  type DismissedActionItemRecord,
  type IgnoredActionCenterRequestRecord,
  type PlatformActionCategory,
  type PlatformOwnerRequestType,
} from '../src/services/calculations/platformActionCenter.ts';
import {
  APPROVED_WHATSAPP_CREDIT_PACKS,
  computeSubscriptionEndDateIso,
  createDefaultSaasPlans,
  DEFAULT_GRACE_PERIOD_DAYS,
  DEFAULT_TRIAL_DAYS,
  ENTITLEMENT_FEATURE_METADATA,
  findPlanForSubscription,
  getPlanPriceMinor,
  isPlanUpgrade,
  resolveGymEntitlements,
} from '../src/services/entitlements/entitlementService.ts';
import {
  buildDirectWhatsAppLinks,
  buildWhatsAppChatUrl,
  buildWhatsAppIdempotencyKey,
  calculateWhatsAppCreditsRequired,
  computeMemberOutstandingDueMinor,
  createDefaultWhatsAppConfig,
  createDefaultWhatsAppWallet,
  DIRECT_WHATSAPP_MESSAGE_TYPES,
  DIRECT_WHATSAPP_TEMPLATES,
  dispatchWhatsAppTemplateMessage,
  evaluateWebhookStatusTransition,
  extractWhatsAppWebhookStatuses,
  getWhatsAppProviderStatus,
  isValidWhatsAppPhone,
  normalizeWhatsAppPhone,
  reconcileWhatsAppWalletFromLedger,
  renderDirectWhatsAppMessage,
  renderWhatsAppTemplatePreview,
  resolveManualRecipientGroupMembers,
  resolveMemberBirthdayWishStatus,
  selectBirthdayWishCandidates,
  selectEligibleActiveWhatsAppMembers,
  selectExpiryReminderCandidates,
  selectPaymentDueReminderCandidates,
  selectTodayBirthdayMembers,
  WHATSAPP_CREDITS_PER_MESSAGE,
  type WhatsAppFetchLike,
} from '../src/services/whatsapp/whatsappService.ts';
import {
  buildRequiredRestorePhrase,
  buildRestorePlanPreview,
  createDefaultBackupPolicy,
  pruneExpiredBackupsFromStorage,
  readAndVerifyGymBackupFromStorage,
  removeGymBackupsDirectory,
  resolveBackupBaseDir,
  writeGymBackupToStorage,
  type GymBackupPayload,
} from '../src/services/backup/backupService.ts';
import {
  formatPhoneDisplay,
  normalizePhoneToE164,
} from '../src/utils/phoneUtils.ts';
import {
  validateHelpDeskPhone,
  validatePaidOnboardingTransactionReference,
  validateTenantOwnerPhone,
  type TenantCreateFieldErrors,
} from '../src/utils/tenantValidation.ts';
import {
  findIndianStateByExactName,
  getIndianLocationCatalog,
  validateCatalogCityName,
  validateIndianStateAndCity,
} from '../src/data/indianLocations.ts';
import {
  allocateNextGymDisplayCode,
  inspectGymIdSequences,
  type StateGymSequenceAudit,
} from '../src/utils/gymIdGenerator.ts';
import {
  deriveMemberIdPrefix,
  extractMemberCodeSequence,
  formatMemberCode,
  validateMemberTrialDays,
} from '../src/utils/memberIdGenerator.ts';
import {
  hashPassword,
  parseAndVerifyKioskQrToken,
  signKioskQrToken,
  signStaticKioskQrToken,
  verifyPassword,
} from './auth.ts';
import {
  AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
  AUTHORIZED_SUPER_ADMIN_USER_ID,
  getAuthorizedSuperAdminPhone,
  getSuperAdminPasswordConfigStatus,
  isAuthorizedSuperAdminPhone,
  isLegacySuperAdminUidPlaceholder,
  PRIMARY_SUPER_ADMIN_PROFILE,
  validateNewSuperAdminPassword,
  verifySuperAdminPasswordCredential,
} from './demoAdminAuth.ts';
import type { GymFirestoreSnapshot } from './firestoreRepository.ts';

export interface StoredUserAccount {
  id: string;
  email: string;
  name: string;
  /** Normalized E.164 phone number (required & unique for GYM_OWNER accounts) */
  phone?: string;
  /** Verified Firebase Auth UID linked atomically on first OTP login */
  firebaseUid?: string | null;
  firebaseLinkedAt?: string | null;
  passwordHash: string;
  role: UserRole;
  gymId: string | null;
  memberId: string | null;
  staffId: string | null;
  active: boolean;
  themePreference?: ThemePreference;
  demoKey?: string;
}

export type OwnerFirebaseLinkResult =
  | {
      ok: true;
      user: AuthSessionUser;
      firstLoginLinked: boolean;
    }
  | {
      ok: false;
      statusCode: number;
      code:
        | 'INVALID_INPUT'
        | 'UNPROVISIONED_OWNER'
        | 'DUPLICATE_OWNER_PHONE'
        | 'UID_ALREADY_LINKED'
        | 'UID_PHONE_MISMATCH'
        | 'OWNER_INACTIVE'
        | 'TENANT_RESOLUTION_FAILED'
        | 'TENANT_SUSPENDED'
        | 'TENANT_CANCELLED'
        | 'TRIAL_EXPIRED_PAYMENT_REQUIRED';
      error: string;
      paymentRequired?: TenantPaymentRequiredInfo;
    };

export type MemberFirebaseLinkResult =
  | {
      ok: true;
      user: AuthSessionUser;
      firstLoginLinked: boolean;
    }
  | {
      ok: false;
      statusCode: number;
      code:
        | 'INVALID_INPUT'
        | 'UNREGISTERED_MEMBER'
        | 'WRONG_ROLE_LOGIN'
        | 'DUPLICATE_MEMBER_PHONE'
        | 'UID_ALREADY_LINKED'
        | 'UID_PHONE_MISMATCH'
        | 'MEMBER_INACTIVE'
        | 'TENANT_RESOLUTION_FAILED'
        | 'TENANT_SUSPENDED'
        | 'TENANT_CANCELLED'
        | 'TRIAL_EXPIRED_PAYMENT_REQUIRED';
      error: string;
    };

export const MEMBER_AVATAR_URL =
  '/src/assets/images/member_avatar_alex_1795833458725.jpg';

const RECEPTIONIST_PERMISSIONS: StaffPermission[] = [
  'dashboard.view',
  'members.view',
  'members.create',
  'members.edit',
  'membership.view',
  'membership.renew',
  'attendance.view',
  'attendance.manualCheckIn',
  'payments.view',
  'payments.create',
];

const MANAGER_PERMISSIONS: StaffPermission[] = [
  'dashboard.view',
  'members.view',
  'members.create',
  'members.edit',
  'members.archive',
  'members.export',
  'membership.view',
  'membership.create',
  'membership.edit',
  'membership.freeze',
  'membership.renew',
  'attendance.view',
  'attendance.manualCheckIn',
  'attendance.override',
  'payments.view',
  'payments.create',
  'payments.export',
  'staff.view',
  'reports.view',
  'reports.export',
];

export function escapeCsvCell(value: unknown): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export type StartupHydrationState =
  | 'UNINITIALIZED'
  | 'HYDRATED'
  | 'EMPTY_VERIFIED'
  | 'FAILED';

export interface MemberCreationIdempotencyEntry {
  memberId: string;
  membershipId: string | null;
  invoiceId: string | null;
  paymentId: string | null;
  email: string;
  createdAt: string;
}

export const MAX_MEMBER_IDEMPOTENCY_PER_GYM = 500;
export const MAX_GYM_IDEMPOTENCY_ENTRIES = 500;
export const MAX_RUNTIME_META_LIST_ITEMS = 500;

export function parseStrictPaymentStatus(
  raw: unknown,
  defaultStatus: 'SUCCESS' | 'PENDING' | 'FAILED' = 'SUCCESS'
):
  | { ok: true; value: 'SUCCESS' | 'PENDING' | 'FAILED' }
  | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: defaultStatus };
  }
  if (typeof raw !== 'string') {
    return {
      ok: false,
      error: 'Invalid paymentStatus. Allowed values are SUCCESS, PENDING, or FAILED.',
    };
  }
  const normalized = raw.trim().toUpperCase();
  if (
    normalized === 'SUCCESS' ||
    normalized === 'PENDING' ||
    normalized === 'FAILED'
  ) {
    return { ok: true, value: normalized };
  }
  return {
    ok: false,
    error: `Invalid paymentStatus "${raw}". Allowed values are SUCCESS, PENDING, or FAILED.`,
  };
}

export function extractNumericIdSuffix(id: string): number {
  const m = /-(\d+)$/.exec(id || '');
  return m ? Number(m[1]) : 0;
}

/**
 * Deterministic newest-first ordering for membership records, invariant to
 * Firestore lexicographical document retrieval order.
 */
export function compareMembershipsNewestFirst(
  a: MembershipRecord,
  b: MembershipRecord
): number {
  const endCmp = (b.endDate || '').localeCompare(a.endDate || '');
  if (endCmp !== 0) return endCmp;
  const startCmp = (b.startDate || '').localeCompare(a.startDate || '');
  if (startCmp !== 0) return startCmp;
  const createdCmp = (b.createdDate || '').localeCompare(a.createdDate || '');
  if (createdCmp !== 0) return createdCmp;
  const suffixDiff =
    extractNumericIdSuffix(b.id) - extractNumericIdSuffix(a.id);
  if (suffixDiff !== 0) return suffixDiff;
  return (b.id || '').localeCompare(a.id || '');
}

function isMembershipPaymentActivated(m: MembershipRecord): boolean {
  return m.isTrial || m.paymentActivationStatus !== 'PENDING_PAYMENT';
}

export class GymFlowStore {
  users: StoredUserAccount[] = [];
  gyms: GymRecord[] = [];
  saasSubscriptions: SaasSubscription[] = [];
  saasPayments: SaasPaymentRecord[] = [];
  saasInvoices: SaasInvoiceRecord[] = [];
  staff: StaffAccountRecord[] = [];
  plans: MembershipPlan[] = [];
  members: GymMemberRecord[] = [];
  memberships: MembershipRecord[] = [];
  invoices: InvoiceRecord[] = [];
  payments: PaymentRecord[] = [];
  attendance: GymAttendanceRecord[] = [];
  kiosks: KioskDevice[] = [];
  notifications: NotificationItem[] = [];
  announcements: AnnouncementItem[] = [];
  auditLogs: AuditLogEntry[] = [];
  /** Platform-level tenant deletion audit records stored strictly outside tenant data so they survive deletion */
  tenantDeletionAudits: TenantDeletionAuditRecord[] = [];
  /** Persistent Super Admin Action Center dismissed/ignored items (Suspended & Cancelled only) */
  dismissedActionItems: DismissedActionItemRecord[] = [];
  /** Persistent Super Admin Action Center ignored Gym Owner requests (never mutates or deletes original requests) */
  ignoredActionCenterRequests: IgnoredActionCenterRequestRecord[] = [];
  /** Centrally managed SaaS plans and feature entitlement matrix */
  saasPlans: SaaSPlanDefinition[] = [];
  /** Optional per-gym custom Enterprise limits and feature overrides */
  gymEntitlementOverrides: Record<string, GymEntitlementOverride> = {};
  /** Per-gym WhatsApp Business automation config, prepaid wallets, credit purchases, ledger, and delivery logs */
  whatsappConfigs: WhatsAppConfigRecord[] = [];
  whatsappWallets: WhatsAppWalletRecord[] = [];
  whatsappCreditPurchases: WhatsAppCreditPurchaseRecord[] = [];
  whatsappTransactions: WhatsAppCreditTransaction[] = [];
  whatsappMessageLogs: WhatsAppMessageLog[] = [];
  private manualWhatsAppSendIdempotency = new Map<string, unknown>();
  /** Per-gym direct manual WhatsApp drafts (0 credits on open; 5 credits strictly after owner confirms sent) */
  directWhatsAppDrafts: DirectWhatsAppDraftRecord[] = [];
  private directWhatsAppConfirmIdempotency = new Map<string, unknown>();
  /** Per-gym isolated backup policies & verified backup snapshots */
  backupPolicies: GymBackupPolicy[] = [];
  backupRecords: GymBackupRecord[] = [];
  /** Optional backup directory override (primarily for isolated tests) */
  backupStorageDir?: string;
  /** Optional Admin-configurable Reports Pack metadata (no invented default price) */
  reportsPackConfig: ReportsPackConfig = {
    priceMinor: null,
    currency: 'INR',
    billingNote: '',
    updatedAt: new Date().toISOString(),
    updatedBy: 'System',
  };
  /** Support tickets submitted by Gym Owners and managed by Super Admin (preserved across gym suspend/cancel) */
  supportTickets: SupportTicketRecord[] = [];
  /** Audit history of Super Admin plan upgrades & downgrades */
  saasPlanChangeHistory: SaasPlanChangeHistoryRecord[] = [];
  /** Gym Owner submitted plan change requests managed by Super Admin */
  saasPlanChangeRequests: PlanChangeRequestRecord[] = [];
  /** One-time Gym Owner dashboard welcome notifications triggered upon approved plan changes */
  planChangeWelcomeNotifications: PlanChangeWelcomeNotification[] = [];

  private memberCounters = new Map<string, number>();
  private memberCodeSeqByGym = new Map<string, number>();
  private issuedMemberCodesByGym = new Map<string, Set<string>>();
  private memberCreationIdempotencyCache = new Map<
    string,
    MemberCreationIdempotencyEntry
  >();
  private invoiceCounters = new Map<string, number>();
  private receiptCounters = new Map<string, number>();
  private revokedTokenNonces = new Set<string>();
  private inFlightCheckIns = new Set<string>();
  /** Server-side Super Admin claimed/rotated scrypt password hash (overridden by process.env.SUPER_ADMIN_PASSWORD_HASH / SUPER_ADMIN_PASSWORD) */
  superAdminClaimedPasswordHash: string | null = null;
  superAdminPasswordUpdatedAt: string | null = null;
  /** Per-user session revocation boundary (Unix ms); any token issued before this timestamp is rejected */
  private userSessionsRevokedAfterMs = new Map<string, number>();
  /** Exact revoked session JTIs so even same-millisecond logout immediately invalidates the prior token */
  private revokedSessionJtis = new Set<string>();
  /** Whether real Firestore records were hydrated into this store instance */
  firestoreHydrated = false;
  /** Authoritative startup hydration lifecycle state (fail-closed guard against empty overwrite) */
  startupHydrationState: StartupHydrationState = 'UNINITIALIZED';
  startupHydrationError: string | null = null;
  /** Optimistic concurrency `_persistVersion` per `collectionPath/docId` */
  docVersions = new Map<string, number>();
  private gymCreationIdempotencyCache = new Map<
    string,
    {
      gymId: string;
      subId: string;
      invoiceId: string | null;
      paymentId: string | null;
      ownerUserId: string;
      ownerReused: boolean;
    }
  >();
  private idSeq = 1000;
  private saasInvoiceSeq = 1003;
  private supportTicketSeq = 0;
  private planChangeRequestSeq = 0;
  private gymCodeCounters: Record<string, number> = {};
  private issuedGymCodes = new Set<string>();
  private gymCodeStateLocks = new Set<string>();
  private customCitiesByStateCode: Record<string, string[]> = {};

  constructor(now: Date = new Date(), options?: { seedDemoTenants?: boolean }) {
    const shouldSeedDemo =
      options?.seedDemoTenants !== undefined
        ? options.seedDemoTenants
        : process.env.NODE_ENV !== 'production';
    if (!shouldSeedDemo) {
      this.seedMinimalPlatform(now, process.env.NODE_ENV === 'production');
    } else {
      this.seed(now);
    }
  }

  private seedMinimalPlatform(now: Date, productionMode = false) {
    this.saasPlans = createDefaultSaasPlans(now.toISOString());
    this.gymEntitlementOverrides = {};
    this.users = [];

    if (!productionMode) {
      const defaultPwHash = hashPassword('GymFlow#2026');
      this.users.push({
        id: 'usr-super-admin',
        email: 'admin@gymflow.io',
        name: 'Siddharth Rao',
        passwordHash: defaultPwHash,
        role: 'SUPER_ADMIN',
        gymId: null,
        memberId: null,
        staffId: null,
        active: true,
        demoKey: 'super-admin',
      });
    }

    this.users.push({
      id: AUTHORIZED_SUPER_ADMIN_USER_ID,
      email: PRIMARY_SUPER_ADMIN_PROFILE.email,
      name: PRIMARY_SUPER_ADMIN_PROFILE.name,
      phone: getAuthorizedSuperAdminPhone(),
      firebaseUid: AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
      firebaseLinkedAt: null,
      passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
      role: 'SUPER_ADMIN',
      gymId: null,
      memberId: null,
      staffId: null,
      active: true,
    });
  }

  private nextId(prefix: string): string {
    this.idSeq += 1;
    return `${prefix}-${this.idSeq}`;
  }

  /**
   * Concurrency-safe, rollback-capable per-state Gym ID reservation.
   * - Derives state code strictly on the backend from the canonical state name.
   * - Accounts for both active tenants (`this.gyms`) and permanently retired/deleted
   *   IDs (`this.issuedGymCodes`) so an already-issued Gym ID is NEVER reused.
   * - Calling `rollback()` restores the exact pre-reservation counter value so failed
   *   onboarding attempts NEVER leak or burn an unissued sequence number.
   * - Calling `commit()` permanently records the issued code in `this.issuedGymCodes`.
   */
  private reserveGymCodeForState(canonicalState?: string): {
    gymCode: string;
    stateCode: string;
    sequence: number;
    previousCounter: number;
    commit: () => void;
    rollback: () => void;
  } {
    const allocation = allocateNextGymDisplayCode({
      state: canonicalState,
      stateCounters: this.gymCodeCounters,
      existingCodes: this.gyms.map((g) => g.gymCode),
      issuedCodes: this.issuedGymCodes,
    });

    if (this.gymCodeStateLocks.has(allocation.stateCode)) {
      // Restore counter before throwing so a lock contention never leaks a sequence
      if (allocation.previousCounter <= 0) {
        delete this.gymCodeCounters[allocation.stateCode];
      } else {
        this.gymCodeCounters[allocation.stateCode] = allocation.previousCounter;
      }
      throw new Error(
        `Concurrent Gym ID sequence allocation conflict for state ${allocation.stateCode}. Please retry.`
      );
    }

    this.gymCodeStateLocks.add(allocation.stateCode);
    let settled = false;

    return {
      ...allocation,
      commit: () => {
        if (settled) return;
        settled = true;
        this.issuedGymCodes.add(allocation.gymCode.toUpperCase());
        this.gymCodeStateLocks.delete(allocation.stateCode);
      },
      rollback: () => {
        if (settled) return;
        settled = true;
        if (allocation.previousCounter <= 0) {
          delete this.gymCodeCounters[allocation.stateCode];
        } else {
          this.gymCodeCounters[allocation.stateCode] = allocation.previousCounter;
        }
        this.gymCodeStateLocks.delete(allocation.stateCode);
      },
    };
  }

  allocateGymCode(state?: string): string {
    const reservation = this.reserveGymCodeForState(state);
    reservation.commit();
    return reservation.gymCode;
  }

  inspectGymIdSequences(): Record<string, StateGymSequenceAudit> {
    return inspectGymIdSequences({
      activeCodes: this.gyms.map((g) => g.gymCode),
      issuedCodes: this.issuedGymCodes,
      stateCounters: this.gymCodeCounters,
    });
  }

  getCustomCitiesByStateCode(): Record<string, string[]> {
    const clone: Record<string, string[]> = {};
    for (const [code, cities] of Object.entries(this.customCitiesByStateCode)) {
      clone[code] = [...cities];
    }
    return clone;
  }

  getIndianLocationCatalog() {
    return getIndianLocationCatalog(this.customCitiesByStateCode);
  }

  addCustomIndianCity(params: {
    state: string;
    city: string;
    actor: AuthSessionUser;
  }):
    | { ok: true; state: string; stateCode: string; city: string; cities: string[] }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only Super Admin can add cities to the official Indian location catalog.',
      };
    }

    const stateRecord = findIndianStateByExactName(params.state);
    if (!stateRecord) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Select a valid Indian State or Union Territory before adding a city.',
      };
    }

    const cityCheck = validateCatalogCityName(params.city);
    if (!cityCheck.valid) {
      return {
        ok: false,
        statusCode: 400,
        error: cityCheck.error ?? 'Enter a valid city name.',
      };
    }

    const existingCustom = this.customCitiesByStateCode[stateRecord.code] ?? [];
    const combinedLower = new Set(
      [...stateRecord.cities, ...existingCustom].map((c) => c.toLowerCase())
    );
    if (combinedLower.has(cityCheck.normalized.toLowerCase())) {
      return {
        ok: false,
        statusCode: 409,
        error: `"${cityCheck.normalized}" already exists under ${stateRecord.name}.`,
      };
    }

    const nextCustom = [...existingCustom, cityCheck.normalized];
    this.customCitiesByStateCode[stateRecord.code] = nextCustom;

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: null,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'LOCATION_CATALOG_CITY_ADDED',
      targetType: 'LOCATION_CATALOG',
      targetId: stateRecord.code,
      details: `Added city "${cityCheck.normalized}" to ${stateRecord.name} (${stateRecord.code}).`,
    });

    const updatedState = this.getIndianLocationCatalog().find(
      (s) => s.code === stateRecord.code
    );

    return {
      ok: true,
      state: stateRecord.name,
      stateCode: stateRecord.code,
      city: cityCheck.normalized,
      cities: updatedState?.cities ?? [...stateRecord.cities, ...nextCustom],
    };
  }

  nextSaasInvoiceNumber(dateIso: string): string {
    const year = /^\d{4}/.test(dateIso) ? dateIso.slice(0, 4) : '2026';
    let candidate = '';
    const existing = new Set(
      this.saasInvoices
        .map((i) => (i.invoiceNumber ?? '').toUpperCase())
        .filter(Boolean)
    );
    do {
      this.saasInvoiceSeq += 1;
      candidate = `GF-INV-${year}-${String(this.saasInvoiceSeq).padStart(4, '0')}`;
    } while (existing.has(candidate));
    return candidate;
  }

  generateNextMemberCode(gymId: string, _now: Date = new Date()): string {
    const gym = this.gyms.find((g) => g.id === gymId);
    const prefix = deriveMemberIdPrefix(gym?.name || gym?.settings.memberIdPrefix || 'MEMBER');

    let issued = this.issuedMemberCodesByGym.get(gymId);
    if (!issued) {
      issued = new Set<string>();
      this.issuedMemberCodesByGym.set(gymId, issued);
    }

    let maxExistingSeq = this.memberCodeSeqByGym.get(gymId) ?? 0;
    for (const m of this.members) {
      if (m.gymId !== gymId || !m.memberCode) continue;
      const upper = m.memberCode.trim().toUpperCase();
      if (upper) issued.add(upper);
      const seq = extractMemberCodeSequence(m.memberCode, prefix);
      if (seq !== null && seq > maxExistingSeq) {
        maxExistingSeq = seq;
      }
    }

    let nextSeq = maxExistingSeq + 1;
    let candidate = formatMemberCode(prefix, nextSeq);
    while (issued.has(candidate)) {
      nextSeq += 1;
      candidate = formatMemberCode(prefix, nextSeq);
    }

    this.memberCodeSeqByGym.set(gymId, nextSeq);
    this.memberCounters.set(gymId, Math.max(this.memberCounters.get(gymId) ?? 0, nextSeq));
    issued.add(candidate);
    return candidate;
  }

  /**
   * Safely assigns Member IDs ONLY to existing members whose memberCode is missing/blank.
   * Never alters or renumbers any member who already has a Member ID.
   */
  backfillMissingMemberCodes(gymId?: string): {
    updatedCount: number;
    updatedMembers: Array<{ memberId: string; gymId: string; memberCode: string }>;
  } {
    const targets = this.members
      .filter((m) => (!gymId || m.gymId === gymId) && !String(m.memberCode ?? '').trim())
      .sort((a, b) => a.dateOfJoining.localeCompare(b.dateOfJoining) || a.id.localeCompare(b.id));

    const updatedMembers: Array<{ memberId: string; gymId: string; memberCode: string }> = [];
    for (const member of targets) {
      const code = this.generateNextMemberCode(member.gymId);
      member.memberCode = code;
      updatedMembers.push({
        memberId: member.id,
        gymId: member.gymId,
        memberCode: code,
      });
    }
    return {
      updatedCount: updatedMembers.length,
      updatedMembers,
    };
  }

  generateNextInvoiceNumber(gymId: string, now: Date = new Date()): string {
    const gym = this.gyms.find((g) => g.id === gymId);
    const year = getGymLocalDateIso(now, gym?.settings.timezone).slice(0, 4);
    const nextNum = (this.invoiceCounters.get(gymId) ?? 0) + 1;
    this.invoiceCounters.set(gymId, nextNum);
    return `INV-${year}-${String(nextNum).padStart(5, '0')}`;
  }

  generateNextReceiptNumber(gymId: string, now: Date = new Date()): string {
    const gym = this.gyms.find((g) => g.id === gymId);
    const year = getGymLocalDateIso(now, gym?.settings.timezone).slice(0, 4);
    const nextNum = (this.receiptCounters.get(gymId) ?? 0) + 1;
    this.receiptCounters.set(gymId, nextNum);
    return `RCP-${year}-${String(nextNum).padStart(5, '0')}`;
  }

  addAuditLog(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
    const log: AuditLogEntry = {
      ...entry,
      id: this.nextId('aud'),
      timestamp: new Date().toISOString(),
    };
    this.auditLogs.unshift(log);
    return log;
  }

  addNotification(
    item: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>
  ): NotificationItem | null {
    if (this.notifications.some((n) => n.dedupeKey === item.dedupeKey)) {
      return null;
    }
    const notif: NotificationItem = {
      ...item,
      id: this.nextId('ntf'),
      read: false,
      createdAt: new Date().toISOString(),
    };
    this.notifications.unshift(notif);
    return notif;
  }

  /**
   * Dismisses an ignorable Super Admin Action Center item (Suspended or Cancelled tenant ONLY).
   * Strictly UI-alert dismissal — NEVER modifies gym status, subscription, invoices, or tenant records.
   */
  dismissActionCenterItem(params: {
    itemId: string;
    gymId: string;
    category: PlatformActionCategory;
    stateFingerprint: string;
    actorUserId: string;
  }): DismissedActionItemRecord {
    const { itemId, gymId, category, stateFingerprint, actorUserId } = params;
    if (!itemId.trim() || !gymId.trim() || !stateFingerprint.trim()) {
      throw new Error('Item ID, tenant ID, and state fingerprint are required.');
    }
    if (!isIgnorableActionCategory(category)) {
      throw new Error(
        'Only suspended or cancelled tenant alerts can be ignored in the Action Center.'
      );
    }
    const gym = this.gyms.find((g) => g.id === gymId);
    if (!gym) {
      throw new Error('Gym tenant not found.');
    }
    if (category === 'SUSPENDED_GYM' && gym.status !== 'SUSPENDED') {
      throw new Error('Tenant is no longer in Suspended status.');
    }
    if (category === 'CANCELLED_GYM' && gym.status !== 'CANCELLED') {
      throw new Error('Tenant is no longer in Cancelled status.');
    }

    const record: DismissedActionItemRecord = {
      itemId: itemId.trim(),
      gymId: gym.id,
      category,
      stateFingerprint: stateFingerprint.trim(),
      dismissedByUserId: actorUserId,
      dismissedAtIso: new Date().toISOString(),
    };

    const existingIdx = this.dismissedActionItems.findIndex(
      (d) => d.itemId === record.itemId
    );
    if (existingIdx >= 0) {
      this.dismissedActionItems[existingIdx] = record;
    } else {
      this.dismissedActionItems.unshift(record);
    }
    return record;
  }

  /**
   * Ignore a Gym Owner request card in the Super Admin Action Centre.
   * NEVER deletes, approves, rejects, refunds, cancels, or closes the original request.
   * Persists who ignored it and when, and appends an immutable platform audit entry.
   */
  ignoreActionCenterRequest(params: {
    requestType: unknown;
    requestId: unknown;
    note?: unknown;
    actor: AuthSessionUser;
  }):
    | {
        ok: true;
        ignored: IgnoredActionCenterRequestRecord;
        alreadyIgnored: boolean;
      }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only Super Admin can ignore Action Centre requests.',
      };
    }

    if (!isValidPlatformOwnerRequestType(params.requestType)) {
      return {
        ok: false,
        statusCode: 400,
        error:
          'Invalid requestType. Must be WHATSAPP_CREDIT_REQUEST, PLAN_SWITCH_REQUEST, or SUPPORT_TICKET.',
      };
    }

    const requestId =
      typeof params.requestId === 'string' ? params.requestId.trim() : '';
    if (!requestId || requestId.length > 120) {
      return {
        ok: false,
        statusCode: 400,
        error: 'A valid requestId is required.',
      };
    }

    const rawNote =
      typeof params.note === 'string' ? params.note.trim() : '';
    if (rawNote.length > 300) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Ignore note must be 300 characters or fewer.',
      };
    }

    const requestType: PlatformOwnerRequestType = params.requestType;
    let sourceGymId: string | null = null;
    let sourceSummaryLabel = requestId;

    if (requestType === 'WHATSAPP_CREDIT_REQUEST') {
      const purchase = this.whatsappCreditPurchases.find((p) => p.id === requestId);
      if (!purchase) {
        return {
          ok: false,
          statusCode: 404,
          error: 'WhatsApp credit request not found.',
        };
      }
      sourceGymId = purchase.gymId;
      sourceSummaryLabel = `${purchase.packLabel} (${purchase.credits} credits)`;
    } else if (requestType === 'PLAN_SWITCH_REQUEST') {
      const planReq = this.saasPlanChangeRequests.find((r) => r.id === requestId);
      if (!planReq) {
        return {
          ok: false,
          statusCode: 404,
          error: 'Plan switch request not found.',
        };
      }
      sourceGymId = planReq.gymId;
      sourceSummaryLabel = `${planReq.requestNumber} (${planReq.currentPlanName} -> ${planReq.requestedPlanName})`;
    } else if (requestType === 'SUPPORT_TICKET') {
      const ticket = this.supportTickets.find((t) => t.id === requestId);
      if (!ticket) {
        return {
          ok: false,
          statusCode: 404,
          error: 'Support ticket not found.',
        };
      }
      sourceGymId = ticket.gymId;
      sourceSummaryLabel = `${ticket.ticketNumber} (${ticket.subject})`;
    }

    if (!sourceGymId) {
      return {
        ok: false,
        statusCode: 404,
        error: 'Request record not found.',
      };
    }

    const key = buildActionCenterRequestKey(requestType, requestId);
    const existing = this.ignoredActionCenterRequests.find((r) => r.key === key);
    if (existing) {
      return {
        ok: true,
        ignored: existing,
        alreadyIgnored: true,
      };
    }

    const record: IgnoredActionCenterRequestRecord = {
      id: this.nextId('acign'),
      key,
      requestType,
      requestId,
      gymId: sourceGymId,
      ignoredByUserId: params.actor.id,
      ignoredByName: params.actor.name,
      ignoredAt: new Date().toISOString(),
      note: rawNote || null,
    };

    this.ignoredActionCenterRequests.unshift(record);
    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: sourceGymId,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'ACTION_CENTER_REQUEST_IGNORED',
      targetType: requestType,
      targetId: requestId,
      details: `Ignored ${requestType} ${sourceSummaryLabel} from Super Admin Action Centre without modifying original request.${rawNote ? ` Note: ${rawNote}` : ''}`,
    });

    return {
      ok: true,
      ignored: record,
      alreadyIgnored: false,
    };
  }

  /**
   * Restore a previously ignored Gym Owner request back to the active Action Centre view.
   * Records an immutable platform audit log entry.
   */
  restoreActionCenterRequest(params: {
    requestType: unknown;
    requestId: unknown;
    actor: AuthSessionUser;
  }):
    | { ok: true; restored: IgnoredActionCenterRequestRecord }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only Super Admin can restore ignored Action Centre requests.',
      };
    }

    if (!isValidPlatformOwnerRequestType(params.requestType)) {
      return {
        ok: false,
        statusCode: 400,
        error:
          'Invalid requestType. Must be WHATSAPP_CREDIT_REQUEST, PLAN_SWITCH_REQUEST, or SUPPORT_TICKET.',
      };
    }

    const requestId =
      typeof params.requestId === 'string' ? params.requestId.trim() : '';
    if (!requestId || requestId.length > 120) {
      return {
        ok: false,
        statusCode: 400,
        error: 'A valid requestId is required.',
      };
    }

    const key = buildActionCenterRequestKey(params.requestType, requestId);
    const idx = this.ignoredActionCenterRequests.findIndex((r) => r.key === key);
    if (idx < 0) {
      return {
        ok: false,
        statusCode: 404,
        error: 'Ignored Action Centre request record not found.',
      };
    }

    const [removed] = this.ignoredActionCenterRequests.splice(idx, 1);
    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: removed.gymId,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'ACTION_CENTER_REQUEST_RESTORED',
      targetType: removed.requestType,
      targetId: removed.requestId,
      details: `Restored ${removed.requestType} (${removed.requestId}) back to Super Admin Action Centre.`,
    });

    return {
      ok: true,
      restored: removed,
    };
  }

  /**
   * Single source of truth for whether a gym tenant's operational access is currently allowed.
   * - ACTIVE gyms: allowed
   * - TRIAL gyms within their 7-day trial window: allowed
   * - TRIAL gyms after trial expiration: blocked with TRIAL_EXPIRED_PAYMENT_REQUIRED
   * - SUSPENDED / CANCELLED / deletion-locked gyms: blocked
   */
  getTenantAccessStatus(
    gymId: string,
    now: Date = new Date()
  ): {
    allowed: boolean;
    isTrial: boolean;
    trialExpired: boolean;
    trialDaysRemaining: number | null;
    trialEndDateIso: string | null;
    code:
      | null
      | 'TENANT_NOT_FOUND'
      | 'TENANT_DELETION_LOCKED'
      | 'TENANT_SUSPENDED'
      | 'TENANT_CANCELLED'
      | 'TRIAL_EXPIRED_PAYMENT_REQUIRED';
    error: string | null;
    paymentRequired?: TenantPaymentRequiredInfo;
  } {
    const gym = this.gyms.find((g) => g.id === gymId);
    if (!gym) {
      return {
        allowed: false,
        isTrial: false,
        trialExpired: false,
        trialDaysRemaining: null,
        trialEndDateIso: null,
        code: 'TENANT_NOT_FOUND',
        error: 'Gym tenant not found.',
      };
    }

    if (gym.deletionState) {
      return {
        allowed: false,
        isTrial: false,
        trialExpired: false,
        trialDaysRemaining: null,
        trialEndDateIso: null,
        code: 'TENANT_DELETION_LOCKED',
        error:
          'This gym tenant is currently locked for permanent deletion and is unavailable.',
      };
    }

    if (gym.status === 'CANCELLED') {
      return {
        allowed: false,
        isTrial: false,
        trialExpired: false,
        trialDaysRemaining: null,
        trialEndDateIso: null,
        code: 'TENANT_CANCELLED',
        error:
          'Your gym tenant account has been cancelled. Please contact your GymFlow administrator.',
      };
    }

    if (gym.status === 'SUSPENDED') {
      return {
        allowed: false,
        isTrial: false,
        trialExpired: false,
        trialDaysRemaining: null,
        trialEndDateIso: null,
        code: 'TENANT_SUSPENDED',
        error:
          'Your gym tenant is currently suspended. Please contact your GymFlow administrator to restore access.',
      };
    }

    const sub = this.saasSubscriptions.find((s) => s.gymId === gym.id) ?? null;
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);

    if (gym.status === 'TRIAL' || sub?.status === 'TRIAL') {
      const hasValidTrialEnd = Boolean(sub && isValidIsoDate(sub.endDateIso));
      const trialDaysRemaining = hasValidTrialEnd
        ? diffCalendarDays(todayIso, sub!.endDateIso)
        : -1;
      if (trialDaysRemaining >= 0) {
        return {
          allowed: true,
          isTrial: true,
          trialExpired: false,
          trialDaysRemaining,
          trialEndDateIso: sub!.endDateIso,
          code: null,
          error: null,
        };
      }

      const openOutstandingMinor = this.saasInvoices
        .filter((inv) => inv.gymId === gym.id && inv.status !== 'VOID')
        .reduce(
          (sum, inv) =>
            sum + Math.max(0, Math.round(inv.totalMinor - inv.amountPaidMinor)),
          0
        );
      const amountDueMinor =
        openOutstandingMinor > 0 ? openOutstandingMinor : (sub?.priceMinor ?? 0);
      const effectiveTrialDays = sub?.trialDurationDays ?? DEFAULT_TRIAL_DAYS;
      const message = `Your ${effectiveTrialDays}-day free trial has ended. Payment is required to continue accessing GymFlow.`;

      return {
        allowed: false,
        isTrial: true,
        trialExpired: true,
        trialDaysRemaining,
        trialEndDateIso: sub?.endDateIso ?? null,
        code: 'TRIAL_EXPIRED_PAYMENT_REQUIRED',
        error: message,
        paymentRequired: {
          code: 'TRIAL_EXPIRED_PAYMENT_REQUIRED',
          gymId: gym.id,
          gymCode: gym.gymCode,
          gymName: gym.name,
          planName: sub?.planName ?? 'GymFlow Subscription',
          billingInterval: (sub?.billingInterval ?? 'MONTHLY') as BillingInterval,
          amountDueMinor,
          trialEndDateIso: sub?.endDateIso ?? null,
          trialDurationDays: effectiveTrialDays,
          message,
        },
      };
    }

    return {
      allowed: true,
      isTrial: false,
      trialExpired: false,
      trialDaysRemaining: null,
      trialEndDateIso: null,
      code: null,
      error: null,
    };
  }

  resolveSessionUser(userId: string): AuthSessionUser | null {
    const user = this.users.find((u) => u.id === userId && u.active);
    if (!user) return null;
    const themePreference: ThemePreference = user.themePreference ?? 'system';

    if (user.role === 'SUPER_ADMIN') {
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        gymId: null,
        memberId: null,
        staffRoleLabel: user.id === AUTHORIZED_SUPER_ADMIN_USER_ID ? 'Super Admin' : 'Platform Super Admin',
        permissions: [...ALL_STAFF_PERMISSIONS],
        themePreference,
      };
    }

    if (user.role === 'GYM_OWNER') {
      const ownedGymRecords = this.gyms.filter(
        (g) => g.ownerUserId === user.id && !g.deletionState
      );
      if (ownedGymRecords.length === 0) {
        return null;
      }

      const accessibleOwnedGyms = ownedGymRecords.filter(
        (g) => g.status !== 'SUSPENDED' && g.status !== 'CANCELLED'
      );
      if (accessibleOwnedGyms.length === 0) {
        return null;
      }

      let activeGym = accessibleOwnedGyms.find((g) => g.id === user.gymId);
      if (!activeGym) {
        activeGym = accessibleOwnedGyms[0];
        user.gymId = activeGym.id;
      }

      const ownedGyms = this.buildOwnedGymSummaries(ownedGymRecords);
      const access = this.getTenantAccessStatus(activeGym.id);
      const activeSub = this.saasSubscriptions.find((s) => s.gymId === activeGym.id) ?? null;
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        phone: user.phone,
        role: user.role,
        gymId: activeGym.id,
        ownedGyms,
        memberId: null,
        staffRoleLabel: 'Gym Owner',
        permissions: [...ALL_STAFF_PERMISSIONS],
        themePreference,
        trialInfo:
          access.isTrial && access.allowed && access.trialEndDateIso
            ? {
                endDateIso: access.trialEndDateIso,
                daysRemaining: access.trialDaysRemaining ?? 0,
                trialDurationDays: activeSub?.trialDurationDays ?? DEFAULT_TRIAL_DAYS,
              }
            : null,
        tenantAccessBlocked:
          !access.allowed && access.paymentRequired ? access.paymentRequired : null,
      };
    }

    if (user.role === 'GYM_STAFF') {
      const staffRec = this.staff.find(
        (s) => s.id === user.staffId && s.status === 'ACTIVE'
      );
      if (!staffRec || !user.gymId || staffRec.gymId !== user.gymId) return null;
      const staffGym = this.gyms.find((g) => g.id === staffRec.gymId);
      if (
        !staffGym ||
        staffGym.status === 'SUSPENDED' ||
        staffGym.status === 'CANCELLED' ||
        Boolean(staffGym.deletionState)
      ) {
        return null;
      }
      const access = this.getTenantAccessStatus(staffGym.id);
      if (access.trialExpired) {
        return null;
      }
      const staffSub = this.saasSubscriptions.find((s) => s.gymId === staffGym.id) ?? null;
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        phone: user.phone,
        role: user.role,
        gymId: staffRec.gymId,
        memberId: null,
        staffRoleLabel: staffRec.roleTitle,
        permissions: [...staffRec.permissions],
        themePreference,
        trialInfo:
          access.isTrial && access.allowed && access.trialEndDateIso
            ? {
                endDateIso: access.trialEndDateIso,
                daysRemaining: access.trialDaysRemaining ?? 0,
                trialDurationDays: staffSub?.trialDurationDays ?? DEFAULT_TRIAL_DAYS,
              }
            : null,
        tenantAccessBlocked:
          !access.allowed && access.paymentRequired ? access.paymentRequired : null,
      };
    }

    const memberRec = this.members.find((m) => m.id === user.memberId);
    const memberGym = this.gyms.find((g) => g.id === user.gymId);
    if (
      !memberRec ||
      memberRec.accountStatus === 'ARCHIVED' ||
      !memberGym ||
      memberGym.status === 'CANCELLED' ||
      Boolean(memberGym.deletionState)
    ) {
      return null;
    }
    const memberAccess = this.getTenantAccessStatus(memberGym.id);
    if (memberAccess.trialExpired) {
      return null;
    }

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      phone: user.phone,
      role: 'GYM_MEMBER',
      gymId: user.gymId,
      memberId: user.memberId,
      staffRoleLabel: null,
      permissions: [],
      themePreference,
    };
  }

  setUserThemePreference(
    userId: string,
    preference: unknown
  ):
    | { ok: true; themePreference: ThemePreference; user: AuthSessionUser | null }
    | { ok: false; statusCode: number; error: string } {
    if (preference !== 'light' && preference !== 'dark' && preference !== 'system') {
      return {
        ok: false,
        statusCode: 400,
        error: 'Theme preference must be "light", "dark", or "system".',
      };
    }
    const user = this.users.find((u) => u.id === userId && u.active);
    if (!user) {
      return { ok: false, statusCode: 404, error: 'User account not found.' };
    }
    user.themePreference = preference;
    return {
      ok: true,
      themePreference: preference,
      user: this.resolveSessionUser(user.id),
    };
  }

  authenticateCredentials(email: string, password: string): AuthSessionUser | null {
    const normalized = email.trim().toLowerCase();
    const user = this.users.find(
      (u) => u.email.toLowerCase() === normalized && u.active
    );
    if (!user) return null;
    if (!verifyPassword(password, user.passwordHash)) return null;
    return this.resolveSessionUser(user.id);
  }

  findUserByEmail(email: string): StoredUserAccount | null {
    const normalized = email.trim().toLowerCase();
    return this.users.find((u) => u.email.toLowerCase() === normalized) ?? null;
  }

  isOwnerPhoneInUse(phoneE164: string, excludeUserId?: string): boolean {
    const normalized = normalizePhoneToE164(phoneE164);
    if (!normalized.valid) return false;
    return this.users.some(
      (u) =>
        u.role === 'GYM_OWNER' &&
        u.id !== excludeUserId &&
        u.phone === normalized.e164
    );
  }

  isMemberPhoneInUse(phoneE164: string, excludeMemberId?: string): boolean {
    const normalized = normalizePhoneToE164(phoneE164);
    if (!normalized.valid) return false;
    const activeMemberConflict = this.members.some((m) => {
      if (m.id === excludeMemberId || m.accountStatus === 'ARCHIVED') {
        return false;
      }
      const mNorm = normalizePhoneToE164(m.phone);
      return mNorm.valid && mNorm.e164 === normalized.e164;
    });
    if (activeMemberConflict) return true;

    return this.users.some(
      (u) =>
        u.role === 'GYM_MEMBER' &&
        u.active &&
        u.memberId !== excludeMemberId &&
        u.phone === normalized.e164
    );
  }

  /**
   * Resolves a provisioned Gym Owner from server-verified Firebase Phone Auth claims
   * and atomically links `firebaseUid` on first login.
   *
   * Security invariants:
   * - Never auto-creates an owner account or tenant.
   * - Never silently overwrites an already-linked `firebaseUid`.
   * - Prevents one `firebaseUid` or phone number from binding to multiple tenants.
   * - Strictly requires active owner account (`role === 'GYM_OWNER'`) and `ACTIVE` gym tenant.
   */
  resolveAndLinkOwnerByVerifiedFirebase(params: {
    firebaseUid: string;
    phoneNumberE164: string;
  }): OwnerFirebaseLinkResult {
    const firebaseUid = params.firebaseUid.trim();
    const normalizedPhone = normalizePhoneToE164(params.phoneNumberE164);
    if (!firebaseUid || !normalizedPhone.valid) {
      return {
        ok: false,
        statusCode: 401,
        code: 'INVALID_INPUT',
        error: 'Verified phone authentication credentials are invalid.',
      };
    }

    const phoneE164 = normalizedPhone.e164;

    // 1. Check whether this Firebase UID is already linked to any account
    const existingByUid = this.users.filter((u) => u.firebaseUid === firebaseUid);
    if (existingByUid.length > 1) {
      return {
        ok: false,
        statusCode: 409,
        code: 'UID_ALREADY_LINKED',
        error:
          'This authentication account is linked to multiple records. Please contact your GymFlow administrator.',
      };
    }

    let owner: StoredUserAccount | null = null;
    let firstLoginLinked = false;

    if (existingByUid.length === 1) {
      const candidate = existingByUid[0];
      if (candidate.role !== 'GYM_OWNER') {
        return {
          ok: false,
          statusCode: 403,
          code: 'UNPROVISIONED_OWNER',
          error:
            'Your GymFlow Owner account has not been activated yet. Please contact your Gym administrator.',
        };
      }
      if (candidate.phone !== phoneE164) {
        return {
          ok: false,
          statusCode: 409,
          code: 'UID_PHONE_MISMATCH',
          error:
            'Your verified phone number no longer matches the provisioned Gym Owner record. Please contact your Gym administrator.',
        };
      }
      owner = candidate;
    } else {
      // 2. First login: look up strictly by normalized E.164 owner phone
      const phoneMatches = this.users.filter(
        (u) => u.role === 'GYM_OWNER' && u.phone === phoneE164
      );
      if (phoneMatches.length === 0) {
        return {
          ok: false,
          statusCode: 403,
          code: 'UNPROVISIONED_OWNER',
          error:
            'Your GymFlow Owner account has not been activated yet. Please contact your Gym administrator.',
        };
      }
      if (phoneMatches.length > 1) {
        return {
          ok: false,
          statusCode: 409,
          code: 'DUPLICATE_OWNER_PHONE',
          error:
            'Multiple Gym Owner accounts share this phone number. Please contact your GymFlow administrator.',
        };
      }

      const candidate = phoneMatches[0];
      if (candidate.firebaseUid && candidate.firebaseUid !== firebaseUid) {
        return {
          ok: false,
          statusCode: 409,
          code: 'UID_ALREADY_LINKED',
          error:
            'This Gym Owner account is already linked to another verified login. Please contact your Gym administrator.',
        };
      }
      owner = candidate;
    }

    // 3. Enforce active Owner account
    if (!owner.active) {
      return {
        ok: false,
        statusCode: 403,
        code: 'OWNER_INACTIVE',
        error:
          'Your Gym Owner account is currently inactive. Please contact your Gym administrator.',
      };
    }

    // 4. Resolve assigned gym tenant and enforce strict tenant binding & status
    if (!owner.gymId) {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_RESOLUTION_FAILED',
        error:
          'No gym tenant is linked to your owner account. Please contact your GymFlow administrator.',
      };
    }

    const ownedByOwner = this.gyms.filter(
      (g) => g.ownerUserId === owner.id && !g.deletionState
    );
    const accessibleOwned = ownedByOwner.filter(
      (g) => g.status !== 'SUSPENDED' && g.status !== 'CANCELLED'
    );
    let gym =
      accessibleOwned.find((g) => g.id === owner.gymId) ??
      accessibleOwned[0] ??
      ownedByOwner.find((g) => g.id === owner.gymId) ??
      ownedByOwner[0];

    if (!gym || gym.ownerUserId !== owner.id) {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_RESOLUTION_FAILED',
        error:
          'Unable to verify your gym tenant assignment. Please contact your GymFlow administrator.',
      };
    }

    if (gym.status === 'SUSPENDED') {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_SUSPENDED',
        error:
          'Your gym tenant is currently suspended. Please contact your GymFlow administrator to restore access.',
      };
    }

    if (gym.status === 'CANCELLED') {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_CANCELLED',
        error:
          'Your gym tenant account has been cancelled. Please contact your GymFlow administrator.',
      };
    }

    owner.gymId = gym.id;

    const tenantAccess = this.getTenantAccessStatus(gym.id);
    if (!tenantAccess.allowed && tenantAccess.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED') {
      return {
        ok: false,
        statusCode: 403,
        code: 'TRIAL_EXPIRED_PAYMENT_REQUIRED',
        error:
          tenantAccess.error ??
          'Your 7-day free trial has ended. Payment is required to continue accessing GymFlow.',
        paymentRequired: tenantAccess.paymentRequired,
      };
    }

    // 5. Atomic first-login Firebase UID linking (only after all authorization checks pass)
    if (!owner.firebaseUid) {
      if (this.users.some((u) => u.id !== owner.id && u.firebaseUid === firebaseUid)) {
        return {
          ok: false,
          statusCode: 409,
          code: 'UID_ALREADY_LINKED',
          error:
            'This authentication account is already linked to another user. Please contact your GymFlow administrator.',
        };
      }
      owner.firebaseUid = firebaseUid;
      owner.firebaseLinkedAt = new Date().toISOString();
      firstLoginLinked = true;

      this.addAuditLog({
        scope: 'GYM',
        gymId: gym.id,
        actorUserId: owner.id,
        actorName: owner.name,
        actorRole: 'GYM_OWNER',
        action: 'OWNER_ACCOUNT_LINKED',
        targetType: 'USER',
        targetId: owner.id,
        details: `Linked Gym Owner account (${formatPhoneDisplay(phoneE164)}) to verified phone authentication on first login.`,
      });
    }

    const sessionUser = this.resolveSessionUser(owner.id);
    if (!sessionUser) {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_RESOLUTION_FAILED',
        error:
          'Unable to initialize your Gym Owner session. Please contact your GymFlow administrator.',
      };
    }

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: owner.id,
      actorName: owner.name,
      actorRole: 'GYM_OWNER',
      action: 'OWNER_PHONE_OTP_SIGN_IN',
      targetType: 'SESSION',
      targetId: owner.id,
      details: firstLoginLinked
        ? `Gym Owner ${owner.name} completed first-time Phone OTP login and activated account.`
        : `Gym Owner ${owner.name} signed in via Phone OTP.`,
    });

    return {
      ok: true,
      user: sessionUser,
      firstLoginLinked,
    };
  }

  /**
   * Resolves a Gym Owner-provisioned Member from server-verified Firebase Phone Auth claims
   * and atomically links `firebaseUid` on first OTP login.
   *
   * Security invariants:
   * - Never auto-creates a member record during login.
   * - Resolves by authenticated Firebase UID first (never trusts phone alone after linking).
   * - Rejects Gym Owner / Staff / Admin accounts attempting Member Login with clear guidance.
   * - Enforces active member status, valid gym tenant binding, and active tenant status.
   */
  resolveAndLinkMemberByVerifiedFirebase(params: {
    firebaseUid: string;
    phoneNumberE164: string;
  }): MemberFirebaseLinkResult {
    const firebaseUid = params.firebaseUid.trim();
    const normalizedPhone = normalizePhoneToE164(params.phoneNumberE164);
    if (!firebaseUid || !normalizedPhone.valid) {
      return {
        ok: false,
        statusCode: 401,
        code: 'INVALID_INPUT',
        error: 'Verified phone authentication credentials are invalid.',
      };
    }

    const phoneE164 = normalizedPhone.e164;

    // 1. Check whether this Firebase UID is already linked to any account
    const existingByUid = this.users.filter((u) => u.firebaseUid === firebaseUid);
    if (existingByUid.length > 1) {
      return {
        ok: false,
        statusCode: 409,
        code: 'UID_ALREADY_LINKED',
        error:
          'This authentication account is linked to multiple records. Please contact your gym administrator.',
      };
    }

    let memberUser: StoredUserAccount | null = null;
    let memberRec: GymMemberRecord | null = null;
    let firstLoginLinked = false;

    if (existingByUid.length === 1) {
      const candidate = existingByUid[0];
      if (candidate.role === 'GYM_OWNER') {
        return {
          ok: false,
          statusCode: 403,
          code: 'WRONG_ROLE_LOGIN',
          error:
            'This phone number is registered to a Gym Owner account. Please switch to the Gym Owner tab to sign in.',
        };
      }
      if (candidate.role !== 'GYM_MEMBER') {
        return {
          ok: false,
          statusCode: 403,
          code: 'WRONG_ROLE_LOGIN',
          error:
            'This account does not have Member access. Please use the appropriate sign-in option.',
        };
      }

      const linkedMember = this.members.find((m) => m.id === candidate.memberId);
      if (!linkedMember) {
        return {
          ok: false,
          statusCode: 403,
          code: 'UNREGISTERED_MEMBER',
          error:
            "This phone number isn't registered with a GymFlow gym. Please contact your gym administrator.",
        };
      }

      const storedPhoneNorm = normalizePhoneToE164(
        candidate.phone ?? linkedMember.phone
      );
      if (!storedPhoneNorm.valid || storedPhoneNorm.e164 !== phoneE164) {
        return {
          ok: false,
          statusCode: 409,
          code: 'UID_PHONE_MISMATCH',
          error:
            'Your verified phone number no longer matches your registered member profile. Please contact your gym administrator.',
        };
      }

      memberUser = candidate;
      memberRec = linkedMember;
    } else {
      // 2. First login: match strictly against Gym Owner-created member records by normalized E.164 phone
      const matchingMembers = this.members.filter((m) => {
        const mNorm = normalizePhoneToE164(m.phone);
        return mNorm.valid && mNorm.e164 === phoneE164;
      });

      if (matchingMembers.length === 0) {
        const matchedOwner = this.users.find(
          (u) => u.role === 'GYM_OWNER' && u.phone === phoneE164
        );
        if (matchedOwner) {
          return {
            ok: false,
            statusCode: 403,
            code: 'WRONG_ROLE_LOGIN',
            error:
              'This phone number is registered to a Gym Owner account. Please switch to the Gym Owner tab to sign in.',
          };
        }
        const matchedStaff = this.staff.find((s) => {
          const sNorm = normalizePhoneToE164(s.phone);
          return sNorm.valid && sNorm.e164 === phoneE164;
        });
        if (matchedStaff) {
          return {
            ok: false,
            statusCode: 403,
            code: 'WRONG_ROLE_LOGIN',
            error:
              'This phone number belongs to a gym staff account. Member Login is only for registered gym members.',
          };
        }

        return {
          ok: false,
          statusCode: 403,
          code: 'UNREGISTERED_MEMBER',
          error:
            "This phone number isn't registered with a GymFlow gym. Please contact your gym administrator.",
        };
      }

      const nonArchivedMatches = matchingMembers.filter(
        (m) => m.accountStatus !== 'ARCHIVED'
      );
      const candidates =
        nonArchivedMatches.length > 0 ? nonArchivedMatches : matchingMembers;

      if (candidates.length > 1) {
        return {
          ok: false,
          statusCode: 409,
          code: 'DUPLICATE_MEMBER_PHONE',
          error:
            'Multiple member records share this phone number. Please contact your gym administrator.',
        };
      }

      memberRec = candidates[0];

      if (memberRec.userId) {
        const linkedUser = this.users.find((u) => u.id === memberRec!.userId);
        if (linkedUser) {
          if (linkedUser.role !== 'GYM_MEMBER') {
            return {
              ok: false,
              statusCode: 403,
              code: 'WRONG_ROLE_LOGIN',
              error:
                'This account does not have Member access. Please use the appropriate sign-in option.',
            };
          }
          if (linkedUser.firebaseUid && linkedUser.firebaseUid !== firebaseUid) {
            return {
              ok: false,
              statusCode: 409,
              code: 'UID_ALREADY_LINKED',
              error:
                'This member account is already linked to another verified login. Please contact your gym administrator.',
            };
          }
          memberUser = linkedUser;
        }
      }
    }

    // 3. Enforce active member account status
    if (!memberRec || memberRec.accountStatus === 'ARCHIVED') {
      return {
        ok: false,
        statusCode: 403,
        code: 'MEMBER_INACTIVE',
        error:
          'Your member account is inactive or archived. Please contact your gym administrator.',
      };
    }

    if (memberRec.accountStatus !== 'ACTIVE') {
      return {
        ok: false,
        statusCode: 403,
        code: 'MEMBER_INACTIVE',
        error:
          'Your member account is currently inactive. Please contact your gym administrator.',
      };
    }

    if (memberUser && !memberUser.active) {
      return {
        ok: false,
        statusCode: 403,
        code: 'MEMBER_INACTIVE',
        error:
          'Your member account is currently inactive. Please contact your gym administrator.',
      };
    }

    // 4. Resolve assigned gym tenant and enforce strict tenant binding & active status
    const gym = this.gyms.find((g) => g.id === memberRec!.gymId);
    if (!gym) {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_RESOLUTION_FAILED',
        error:
          'Unable to resolve your gym membership. Please contact your gym administrator.',
      };
    }

    if (gym.status === 'SUSPENDED') {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_SUSPENDED',
        error:
          'Your gym is currently suspended. Please contact your gym administrator.',
      };
    }

    if (gym.status === 'CANCELLED') {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_CANCELLED',
        error:
          'Your gym account has been cancelled. Please contact your gym administrator.',
      };
    }

    const memberTenantAccess = this.getTenantAccessStatus(gym.id);
    if (
      !memberTenantAccess.allowed &&
      memberTenantAccess.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED'
    ) {
      return {
        ok: false,
        statusCode: 403,
        code: 'TRIAL_EXPIRED_PAYMENT_REQUIRED',
        error:
          "Your gym's 7-day free trial has ended. Please contact your gym administrator.",
      };
    }

    if (
      memberUser &&
      (memberUser.gymId !== gym.id || memberUser.memberId !== memberRec.id)
    ) {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_RESOLUTION_FAILED',
        error:
          'Unable to verify your gym membership assignment. Please contact your gym administrator.',
      };
    }

    // 5. Atomic first-login Firebase UID linking (never creates a new GymMemberRecord)
    if (!memberUser) {
      if (this.users.some((u) => u.firebaseUid === firebaseUid)) {
        return {
          ok: false,
          statusCode: 409,
          code: 'UID_ALREADY_LINKED',
          error:
            'This authentication account is already linked to another user. Please contact your gym administrator.',
        };
      }
      const userId = this.nextId('usr');
      memberUser = {
        id: userId,
        email: memberRec.email || `${memberRec.id}@member.gymflow.local`,
        name: memberRec.name,
        phone: phoneE164,
        firebaseUid,
        firebaseLinkedAt: new Date().toISOString(),
        passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
        role: 'GYM_MEMBER',
        gymId: gym.id,
        memberId: memberRec.id,
        staffId: null,
        active: true,
      };
      this.users.push(memberUser);
      memberRec.userId = userId;
      firstLoginLinked = true;
    } else if (!memberUser.firebaseUid) {
      if (
        this.users.some(
          (u) => u.id !== memberUser!.id && u.firebaseUid === firebaseUid
        )
      ) {
        return {
          ok: false,
          statusCode: 409,
          code: 'UID_ALREADY_LINKED',
          error:
            'This authentication account is already linked to another user. Please contact your gym administrator.',
        };
      }
      memberUser.phone = phoneE164;
      memberUser.firebaseUid = firebaseUid;
      memberUser.firebaseLinkedAt = new Date().toISOString();
      firstLoginLinked = true;
    }

    if (firstLoginLinked) {
      this.addAuditLog({
        scope: 'GYM',
        gymId: gym.id,
        actorUserId: memberUser.id,
        actorName: memberRec.name,
        actorRole: 'GYM_MEMBER',
        action: 'MEMBER_ACCOUNT_LINKED',
        targetType: 'MEMBER',
        targetId: memberRec.id,
        details: `Linked member ${memberRec.name} (${formatPhoneDisplay(phoneE164)}) to verified phone authentication on first login.`,
      });
    }

    const sessionUser = this.resolveSessionUser(memberUser.id);
    if (!sessionUser) {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_RESOLUTION_FAILED',
        error:
          'Unable to initialize your Member session. Please contact your gym administrator.',
      };
    }

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: memberUser.id,
      actorName: memberRec.name,
      actorRole: 'GYM_MEMBER',
      action: 'MEMBER_PHONE_OTP_SIGN_IN',
      targetType: 'SESSION',
      targetId: memberUser.id,
      details: firstLoginLinked
        ? `Member ${memberRec.name} completed first-time Phone OTP login and linked account.`
        : `Member ${memberRec.name} signed in via Phone OTP.`,
    });

    return {
      ok: true,
      user: sessionUser,
      firstLoginLinked,
    };
  }

  /**
   * Resolves an authorized platform Super Admin using ONLY cryptographically verified
   * Firebase Phone Auth claims (`firebaseUid` + E.164 `phoneNumberE164`) and atomically
   * links `firebaseUid` on first OTP login.
   *
   * Security guarantees:
   * - Strictly enforces the server-side Super Admin phone allowlist.
   * - Rejects Gym Owners, Staff, Members, and all unauthorized phone numbers.
   * - Never overwrites an already-linked `firebaseUid` with a different UID.
   */
  /**
   * Resolves and activates the single authorized Super Admin session strictly from a
   * cryptographically verified Firebase Phone OTP ID token (`sign_in_provider === 'phone'`).
   *
   * Security guarantees:
   * - Accepts ONLY `sign_in_provider === 'phone'` (rejects `custom`, `anonymous`, `password`, etc.).
   * - Strictly requires the verified phone claim to match the authorized Super Admin phone number.
   * - Atomically links the real Firebase UID only once when the canonical account UID is blank or
   *   still holds the legacy placeholder (`usr-platform-admin`), and never overwrites a real UID.
   * - Rejects UIDs linked to any other account and rejects competing UIDs attempting to claim
   *   the Super Admin account.
   */
  resolveAndLinkSuperAdminByVerifiedFirebase(params: {
    firebaseUid: string;
    phoneNumberE164?: string | null;
    signInProvider?: string;
    allowInitialUidLink?: boolean;
    linkedAtIso?: string;
  }):
    | { ok: true; user: AuthSessionUser; firstLoginLinked: boolean }
    | {
        ok: false;
        statusCode: number;
        code:
          | 'INVALID_INPUT'
          | 'UNSUPPORTED_AUTH_PROVIDER'
          | 'UNAUTHORIZED_ADMIN_PHONE'
          | 'SUPER_ADMIN_ACCOUNT_NOT_FOUND'
          | 'ACCOUNT_INACTIVE'
          | 'UID_ALREADY_LINKED'
          | 'UID_CONFLICT';
        error: string;
      } {
    const firebaseUid = params.firebaseUid.trim();
    if (!firebaseUid) {
      return {
        ok: false,
        statusCode: 400,
        code: 'INVALID_INPUT',
        error: 'Verified Firebase authentication identity is incomplete.',
      };
    }

    if (params.signInProvider !== 'phone') {
      return {
        ok: false,
        statusCode: 403,
        code: 'UNSUPPORTED_AUTH_PROVIDER',
        error:
          'Unsupported authentication provider for Super Admin. Please sign in using Firebase Phone OTP.',
      };
    }

    const expectedPhone = getAuthorizedSuperAdminPhone();
    const rawClaimPhone = typeof params.phoneNumberE164 === 'string' ? params.phoneNumberE164.trim() : '';
    if (!rawClaimPhone) {
      return {
        ok: false,
        statusCode: 403,
        code: 'UNAUTHORIZED_ADMIN_PHONE',
        error: 'Verified Firebase Phone OTP claim is missing a phone number.',
      };
    }
    const normalizedClaimPhone = normalizePhoneToE164(rawClaimPhone, '+91');
    if (!normalizedClaimPhone.valid || normalizedClaimPhone.e164 !== expectedPhone) {
      return {
        ok: false,
        statusCode: 403,
        code: 'UNAUTHORIZED_ADMIN_PHONE',
        error: 'Authenticated phone number does not match the authorized Super Admin account.',
      };
    }

    // Ensure this Firebase UID is not already bound to any other user account
    const conflictingOtherUser = this.users.find(
      (u) => u.id !== AUTHORIZED_SUPER_ADMIN_USER_ID && u.firebaseUid === firebaseUid
    );
    if (conflictingOtherUser) {
      return {
        ok: false,
        statusCode: 409,
        code: 'UID_ALREADY_LINKED',
        error:
          'This Firebase identity is already associated with another account and cannot access the Super Admin Console.',
      };
    }

    const adminUser = this.users.find(
      (u) => u.id === AUTHORIZED_SUPER_ADMIN_USER_ID && u.role === 'SUPER_ADMIN'
    );
    if (!adminUser) {
      return {
        ok: false,
        statusCode: 403,
        code: 'SUPER_ADMIN_ACCOUNT_NOT_FOUND',
        error: 'Authorized Super Admin account was not found.',
      };
    }

    if (!adminUser.active) {
      return {
        ok: false,
        statusCode: 403,
        code: 'ACCOUNT_INACTIVE',
        error: 'This Super Admin account is inactive.',
      };
    }

    let firstLoginLinked = false;
    const allowLink = params.allowInitialUidLink !== false;
    const existingUid = typeof adminUser.firebaseUid === 'string' ? adminUser.firebaseUid.trim() : '';

    if (isLegacySuperAdminUidPlaceholder(existingUid)) {
      if (!allowLink) {
        return {
          ok: false,
          statusCode: 403,
          code: 'UID_CONFLICT',
          error: 'Super Admin Firebase identity is not yet linked. Please sign in with Phone OTP.',
        };
      }
      const linkedAtIso = params.linkedAtIso || new Date().toISOString();
      adminUser.firebaseUid = firebaseUid;
      adminUser.firebaseLinkedAt = linkedAtIso;
      adminUser.phone = expectedPhone;
      firstLoginLinked = true;
      this.addAuditLog({
        scope: 'PLATFORM',
        gymId: null,
        actorUserId: adminUser.id,
        actorName: adminUser.name,
        actorRole: 'SUPER_ADMIN',
        action: 'ADMIN_FIREBASE_UID_LINKED',
        targetType: 'SECURITY',
        targetId: adminUser.id,
        details: 'Linked verified Firebase Phone OTP identity to canonical Super Admin account.',
      });
    } else if (existingUid !== firebaseUid) {
      return {
        ok: false,
        statusCode: 403,
        code: 'UID_CONFLICT',
        error: 'Unauthorized Firebase identity for Super Admin access.',
      };
    } else {
      adminUser.phone = expectedPhone;
    }

    const sessionUser = this.resolveSessionUser(adminUser.id);
    if (!sessionUser) {
      return {
        ok: false,
        statusCode: 403,
        code: 'ACCOUNT_INACTIVE',
        error: 'Unable to activate Super Admin session.',
      };
    }

    return {
      ok: true,
      user: sessionUser,
      firstLoginLinked,
    };
  }

  getSuperAdminPasswordStatus(): {
    configured: boolean;
    source: 'env-hash' | 'env-password' | 'server-claimed' | 'unconfigured';
    updatedAt: string | null;
    authorizedPhoneE164: string;
  } {
    const status = getSuperAdminPasswordConfigStatus(this.superAdminClaimedPasswordHash);
    return {
      configured: status.configured,
      source: status.source,
      updatedAt: this.superAdminPasswordUpdatedAt,
      authorizedPhoneE164: getAuthorizedSuperAdminPhone(),
    };
  }

  /**
   * One-time first-run Super Admin password bootstrap.
   * Atomically hashes the initial password with scrypt ONLY when neither `SUPER_ADMIN_PASSWORD_HASH`,
   * `SUPER_ADMIN_PASSWORD`, nor a claimed hash has been configured yet. Locks itself immediately.
   */
  claimInitialSuperAdminPassword(params: {
    phone: string;
    newPassword: string;
  }):
    | { ok: true; passwordHash: string; updatedAt: string }
    | { ok: false; statusCode: number; code: string; error: string } {
    const status = getSuperAdminPasswordConfigStatus(this.superAdminClaimedPasswordHash);
    if (status.configured) {
      return {
        ok: false,
        statusCode: 409,
        code: 'ADMIN_PASSWORD_ALREADY_CONFIGURED',
        error: 'Super Admin password is already configured. Use the login screen or rotate it after signing in.',
      };
    }
    if (!isAuthorizedSuperAdminPhone(params.phone)) {
      return {
        ok: false,
        statusCode: 403,
        code: 'INVALID_ADMIN_CREDENTIALS',
        error: 'Invalid administrator mobile number.',
      };
    }
    const strength = validateNewSuperAdminPassword(params.newPassword);
    if (!strength.valid) {
      return {
        ok: false,
        statusCode: 400,
        code: 'WEAK_PASSWORD',
        error: strength.error ?? 'Password does not meet security requirements.',
      };
    }
    const passwordHash = hashPassword(params.newPassword);
    const updatedAt = new Date().toISOString();
    this.superAdminClaimedPasswordHash = passwordHash;
    this.superAdminPasswordUpdatedAt = updatedAt;

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: null,
      actorUserId: AUTHORIZED_SUPER_ADMIN_USER_ID,
      actorName: PRIMARY_SUPER_ADMIN_PROFILE.name,
      actorRole: 'SUPER_ADMIN',
      action: 'ADMIN_PASSWORD_INITIALIZED',
      targetType: 'SECURITY',
      targetId: AUTHORIZED_SUPER_ADMIN_USER_ID,
      details: 'Super Admin password initialized via secure scrypt hash.',
    });

    return { ok: true, passwordHash, updatedAt };
  }

  /**
   * Authenticated Super Admin password rotation.
   * Verifies current password, validates new password strength, hashes with scrypt,
   * revokes all prior sessions, and returns an optional `recommendedEnvHash` if the
   * deployment uses environment-variable password configuration.
   */
  rotateSuperAdminPassword(params: {
    currentPassword: string;
    newPassword: string;
    actor: AuthSessionUser;
  }):
    | {
        ok: true;
        appliedImmediately: boolean;
        source: 'env-hash' | 'env-password' | 'server-claimed';
        recommendedEnvHash: string | null;
        updatedAt: string;
        sessionsRevokedAfterSec: number;
      }
    | { ok: false; statusCode: number; code: string; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        code: 'UNAUTHORIZED_ROLE',
        error: 'Only the Super Admin can rotate the administrator password.',
      };
    }
    const verify = verifySuperAdminPasswordCredential(
      params.currentPassword,
      this.superAdminClaimedPasswordHash
    );
    if (!verify.configured || !verify.valid) {
      return {
        ok: false,
        statusCode: 401,
        code: 'INVALID_ADMIN_CREDENTIALS',
        error: 'Current Super Admin password is incorrect.',
      };
    }
    const strength = validateNewSuperAdminPassword(params.newPassword);
    if (!strength.valid) {
      return {
        ok: false,
        statusCode: 400,
        code: 'WEAK_PASSWORD',
        error: strength.error ?? 'New password does not meet security requirements.',
      };
    }
    if (params.currentPassword === params.newPassword) {
      return {
        ok: false,
        statusCode: 400,
        code: 'PASSWORD_REUSE_BLOCKED',
        error: 'New password must be different from the current password.',
      };
    }

    const nextHash = hashPassword(params.newPassword);
    const updatedAt = new Date().toISOString();
    const envControlled = verify.source === 'env-hash' || verify.source === 'env-password';

    if (!envControlled) {
      this.superAdminClaimedPasswordHash = nextHash;
      this.superAdminPasswordUpdatedAt = updatedAt;
    }

    const sessionsRevokedAfterSec = this.revokeUserSessions(AUTHORIZED_SUPER_ADMIN_USER_ID);

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: null,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: 'SUPER_ADMIN',
      action: 'ADMIN_PASSWORD_ROTATED',
      targetType: 'SECURITY',
      targetId: AUTHORIZED_SUPER_ADMIN_USER_ID,
      details: envControlled
        ? 'Generated rotated Super Admin scrypt password hash and revoked active sessions.'
        : 'Rotated Super Admin scrypt password hash and revoked active sessions.',
    });

    return {
      ok: true,
      appliedImmediately: !envControlled,
      source: verify.source === 'unconfigured' ? 'server-claimed' : verify.source,
      recommendedEnvHash: nextHash,
      updatedAt,
      sessionsRevokedAfterSec,
    };
  }

  revokeUserSessions(
    userId: string,
    options?: { jti?: string; nowMs?: number }
  ): number {
    const nowMs = options?.nowMs ?? Date.now();
    this.userSessionsRevokedAfterMs.set(userId, nowMs);
    if (options?.jti) {
      this.revokedSessionJtis.add(options.jti);
    }
    return Math.floor(nowMs / 1000);
  }

  isUserSessionRevoked(
    userId: string,
    issuedAtMs: number,
    jti?: string,
    isFirebaseAuthTime = false
  ): boolean {
    if (jti && this.revokedSessionJtis.has(jti)) {
      return true;
    }
    const cutoffMs = this.userSessionsRevokedAfterMs.get(userId);
    if (!cutoffMs) return false;
    if (isFirebaseAuthTime) {
      // Firebase JWT auth_time has 1-second resolution
      return Math.floor(issuedAtMs / 1000) < Math.floor(cutoffMs / 1000);
    }
    return issuedAtMs < cutoffMs;
  }

  getUserFirebaseUid(userId: string): string | null {
    const u = this.users.find((item) => item.id === userId);
    return u?.firebaseUid ?? null;
  }

  /**
   * Resolves an authenticated user from verified Firebase ID token claims for direct
   * `Authorization: Bearer <firebase-id-token>` verification on protected API routes.
   * Accepts ONLY `sign_in_provider === 'phone'` for all roles (SUPER_ADMIN, GYM_OWNER,
   * GYM_STAFF, GYM_MEMBER). Never silently links a placeholder Super Admin UID on read-only checks.
   */
  resolveAuthenticatedUserByFirebaseClaims(params: {
    firebaseUid: string;
    phoneNumberE164: string;
    signInProvider: string;
  }):
    | { ok: true; user: AuthSessionUser }
    | { ok: false; statusCode: number; code: string; error: string } {
    if (params.signInProvider !== 'phone') {
      return {
        ok: false,
        statusCode: 403,
        code: 'UNSUPPORTED_AUTH_PROVIDER',
        error: 'Unsupported Firebase authentication provider. Please sign in with Phone OTP.',
      };
    }

    const res = this.restoreSessionByVerifiedFirebase({
      firebaseUid: params.firebaseUid,
      phoneNumberE164: params.phoneNumberE164,
      signInProvider: 'phone',
    });
    if (!res.ok) {
      return {
        ok: false,
        statusCode: res.statusCode,
        code: res.code,
        error: res.error,
      };
    }
    return { ok: true, user: res.user };
  }

  /**
   * Non-destructively hydrates existing Firestore records into the store when Admin SDK is connected.
   * Never replaces live records with demo data and never creates duplicate collections.
   */
  /**
   * Exports platform-level runtime metadata for `systemConfig/runtimeMeta`.
   * Per-gym sequences, retired member codes, and member creation idempotency entries are
   * partitioned into `systemConfig/gymRuntimeMeta_{gymId}` (via `exportAllGymRuntimeMeta()`),
   * and plaintext member passwords are NEVER stored in any metadata document.
   */
  exportRuntimeMeta(): Record<string, unknown> {
    const gymIdemEntries = Array.from(this.gymCreationIdempotencyCache.entries()).slice(
      -MAX_GYM_IDEMPOTENCY_ENTRIES
    );
    return {
      schemaVersion: 2,
      idSeq: this.idSeq,
      saasInvoiceSeq: this.saasInvoiceSeq,
      supportTicketSeq: this.supportTicketSeq,
      planChangeRequestSeq: this.planChangeRequestSeq,
      gymCodeCounters: { ...this.gymCodeCounters },
      issuedGymCodes: Array.from(this.issuedGymCodes),
      gymCreationIdempotency: Object.fromEntries(gymIdemEntries),
      gymEntitlementOverrides: structuredClone(this.gymEntitlementOverrides),
      reportsPackConfig: structuredClone(this.reportsPackConfig),
      customCitiesByStateCode: structuredClone(this.customCitiesByStateCode),
      saasPlanChangeRequests: structuredClone(
        this.saasPlanChangeRequests.slice(0, MAX_RUNTIME_META_LIST_ITEMS)
      ),
      saasPlanChangeHistory: structuredClone(
        this.saasPlanChangeHistory.slice(0, MAX_RUNTIME_META_LIST_ITEMS)
      ),
      planChangeWelcomeNotifications: structuredClone(
        this.planChangeWelcomeNotifications.slice(0, MAX_RUNTIME_META_LIST_ITEMS)
      ),
      tenantDeletionAudits: structuredClone(
        this.tenantDeletionAudits.slice(0, MAX_RUNTIME_META_LIST_ITEMS)
      ),
      dismissedActionItems: structuredClone(
        this.dismissedActionItems.slice(0, MAX_RUNTIME_META_LIST_ITEMS)
      ),
      ignoredActionCenterRequests: structuredClone(
        this.ignoredActionCenterRequests.slice(0, MAX_RUNTIME_META_LIST_ITEMS)
      ),
      directWhatsAppDrafts: structuredClone(
        this.directWhatsAppDrafts.slice(0, MAX_RUNTIME_META_LIST_ITEMS)
      ),
    };
  }

  /**
   * Exports bounded, password-free per-gym runtime metadata for `systemConfig/gymRuntimeMeta_{gymId}`.
   */
  exportGymRuntimeMeta(gymId: string): Record<string, unknown> {
    const prefix = `${gymId}:`;
    const scopedEntries: Array<[string, MemberCreationIdempotencyEntry]> = [];
    for (const [k, v] of this.memberCreationIdempotencyCache.entries()) {
      if (k.startsWith(prefix)) {
        scopedEntries.push([
          k.slice(prefix.length),
          {
            memberId: v.memberId,
            membershipId: v.membershipId,
            invoiceId: v.invoiceId,
            paymentId: v.paymentId,
            email: v.email,
            createdAt: v.createdAt,
          },
        ]);
      }
    }
    const boundedEntries = scopedEntries.slice(-MAX_MEMBER_IDEMPOTENCY_PER_GYM);
    return {
      gymId,
      memberCounter: this.memberCounters.get(gymId) ?? 0,
      memberCodeSeq: this.memberCodeSeqByGym.get(gymId) ?? 0,
      invoiceCounter: this.invoiceCounters.get(gymId) ?? 0,
      receiptCounter: this.receiptCounters.get(gymId) ?? 0,
      issuedMemberCodes: Array.from(this.issuedMemberCodesByGym.get(gymId) ?? []),
      memberCreationIdempotency: Object.fromEntries(boundedEntries),
    };
  }

  exportAllGymRuntimeMeta(): Record<string, Record<string, unknown>> {
    const gymIds = new Set<string>();
    for (const g of this.gyms) gymIds.add(g.id);
    for (const k of this.memberCounters.keys()) gymIds.add(k);
    for (const k of this.memberCodeSeqByGym.keys()) gymIds.add(k);
    for (const k of this.invoiceCounters.keys()) gymIds.add(k);
    for (const k of this.receiptCounters.keys()) gymIds.add(k);
    for (const k of this.issuedMemberCodesByGym.keys()) gymIds.add(k);
    for (const k of this.memberCreationIdempotencyCache.keys()) {
      const idx = k.indexOf(':');
      if (idx > 0) gymIds.add(k.slice(0, idx));
    }
    const out: Record<string, Record<string, unknown>> = {};
    for (const gymId of gymIds) {
      out[gymId] = this.exportGymRuntimeMeta(gymId);
    }
    return out;
  }

  private setMemberCreationIdempotency(
    gymId: string,
    cleanKey: string,
    entry: MemberCreationIdempotencyEntry
  ): void {
    const scopedKey = `${gymId}:${cleanKey}`;
    // Re-insert so insertion order reflects recency
    this.memberCreationIdempotencyCache.delete(scopedKey);
    this.memberCreationIdempotencyCache.set(scopedKey, entry);

    // Enforce bounded per-gym capacity (FIFO eviction of oldest keys for this gym)
    const prefix = `${gymId}:`;
    const gymKeys: string[] = [];
    for (const k of this.memberCreationIdempotencyCache.keys()) {
      if (k.startsWith(prefix)) gymKeys.push(k);
    }
    const overflow = gymKeys.length - MAX_MEMBER_IDEMPOTENCY_PER_GYM;
    for (let i = 0; i < overflow; i += 1) {
      this.memberCreationIdempotencyCache.delete(gymKeys[i]);
    }
  }

  captureRollbackSnapshot(): Record<string, unknown> {
    return {
      users: structuredClone(this.users),
      gyms: structuredClone(this.gyms),
      saasSubscriptions: structuredClone(this.saasSubscriptions),
      saasPayments: structuredClone(this.saasPayments),
      saasInvoices: structuredClone(this.saasInvoices),
      staff: structuredClone(this.staff),
      plans: structuredClone(this.plans),
      members: structuredClone(this.members),
      memberships: structuredClone(this.memberships),
      invoices: structuredClone(this.invoices),
      payments: structuredClone(this.payments),
      attendance: structuredClone(this.attendance),
      kiosks: structuredClone(this.kiosks),
      notifications: structuredClone(this.notifications),
      announcements: structuredClone(this.announcements),
      auditLogs: structuredClone(this.auditLogs),
      tenantDeletionAudits: structuredClone(this.tenantDeletionAudits),
      dismissedActionItems: structuredClone(this.dismissedActionItems),
      ignoredActionCenterRequests: structuredClone(this.ignoredActionCenterRequests),
      saasPlans: structuredClone(this.saasPlans),
      gymEntitlementOverrides: structuredClone(this.gymEntitlementOverrides),
      whatsappConfigs: structuredClone(this.whatsappConfigs),
      whatsappWallets: structuredClone(this.whatsappWallets),
      whatsappCreditPurchases: structuredClone(this.whatsappCreditPurchases),
      whatsappTransactions: structuredClone(this.whatsappTransactions),
      whatsappMessageLogs: structuredClone(this.whatsappMessageLogs),
      directWhatsAppDrafts: structuredClone(this.directWhatsAppDrafts),
      backupPolicies: structuredClone(this.backupPolicies),
      backupRecords: structuredClone(this.backupRecords),
      reportsPackConfig: structuredClone(this.reportsPackConfig),
      supportTickets: structuredClone(this.supportTickets),
      saasPlanChangeHistory: structuredClone(this.saasPlanChangeHistory),
      saasPlanChangeRequests: structuredClone(this.saasPlanChangeRequests),
      planChangeWelcomeNotifications: structuredClone(this.planChangeWelcomeNotifications),
      manualWhatsAppSendIdempotency: new Map(
        Array.from(this.manualWhatsAppSendIdempotency.entries()).map(([k, v]) => [
          k,
          structuredClone(v),
        ])
      ),
      directWhatsAppConfirmIdempotency: new Map(
        Array.from(this.directWhatsAppConfirmIdempotency.entries()).map(([k, v]) => [
          k,
          structuredClone(v),
        ])
      ),
      memberCounters: new Map(this.memberCounters),
      memberCodeSeqByGym: new Map(this.memberCodeSeqByGym),
      issuedMemberCodesByGym: new Map(
        Array.from(this.issuedMemberCodesByGym.entries()).map(([k, v]) => [k, new Set(v)])
      ),
      memberCreationIdempotencyCache: new Map(
        Array.from(this.memberCreationIdempotencyCache.entries()).map(([k, v]) => [
          k,
          structuredClone(v),
        ])
      ),
      gymCreationIdempotencyCache: new Map(
        Array.from(this.gymCreationIdempotencyCache.entries()).map(([k, v]) => [
          k,
          structuredClone(v),
        ])
      ),
      invoiceCounters: new Map(this.invoiceCounters),
      receiptCounters: new Map(this.receiptCounters),
      revokedTokenNonces: new Set(this.revokedTokenNonces),
      idSeq: this.idSeq,
      saasInvoiceSeq: this.saasInvoiceSeq,
      supportTicketSeq: this.supportTicketSeq,
      planChangeRequestSeq: this.planChangeRequestSeq,
      gymCodeCounters: { ...this.gymCodeCounters },
      issuedGymCodes: new Set(this.issuedGymCodes),
      customCitiesByStateCode: structuredClone(this.customCitiesByStateCode),
      docVersions: new Map(this.docVersions),
    };
  }

  restoreRollbackSnapshot(snap: Record<string, unknown>): void {
    this.users = snap.users as StoredUserAccount[];
    this.gyms = snap.gyms as GymRecord[];
    this.saasSubscriptions = snap.saasSubscriptions as SaasSubscription[];
    this.saasPayments = snap.saasPayments as SaasPaymentRecord[];
    this.saasInvoices = snap.saasInvoices as SaasInvoiceRecord[];
    this.staff = snap.staff as StaffAccountRecord[];
    this.plans = snap.plans as MembershipPlan[];
    this.members = snap.members as GymMemberRecord[];
    this.memberships = snap.memberships as MembershipRecord[];
    this.invoices = snap.invoices as InvoiceRecord[];
    this.payments = snap.payments as PaymentRecord[];
    this.attendance = snap.attendance as GymAttendanceRecord[];
    this.kiosks = snap.kiosks as KioskDevice[];
    this.notifications = snap.notifications as NotificationItem[];
    this.announcements = snap.announcements as AnnouncementItem[];
    this.auditLogs = snap.auditLogs as AuditLogEntry[];
    this.tenantDeletionAudits = snap.tenantDeletionAudits as TenantDeletionAuditRecord[];
    this.dismissedActionItems = snap.dismissedActionItems as DismissedActionItemRecord[];
    this.ignoredActionCenterRequests =
      snap.ignoredActionCenterRequests as IgnoredActionCenterRequestRecord[];
    this.saasPlans = snap.saasPlans as SaaSPlanDefinition[];
    this.gymEntitlementOverrides =
      snap.gymEntitlementOverrides as Record<string, GymEntitlementOverride>;
    this.whatsappConfigs = snap.whatsappConfigs as WhatsAppConfigRecord[];
    this.whatsappWallets = snap.whatsappWallets as WhatsAppWalletRecord[];
    this.whatsappCreditPurchases =
      snap.whatsappCreditPurchases as WhatsAppCreditPurchaseRecord[];
    this.whatsappTransactions = snap.whatsappTransactions as WhatsAppCreditTransaction[];
    this.whatsappMessageLogs = snap.whatsappMessageLogs as WhatsAppMessageLog[];
    this.directWhatsAppDrafts = snap.directWhatsAppDrafts as DirectWhatsAppDraftRecord[];
    this.backupPolicies = snap.backupPolicies as GymBackupPolicy[];
    this.backupRecords = snap.backupRecords as GymBackupRecord[];
    this.reportsPackConfig = snap.reportsPackConfig as ReportsPackConfig;
    this.supportTickets = snap.supportTickets as SupportTicketRecord[];
    this.saasPlanChangeHistory = snap.saasPlanChangeHistory as SaasPlanChangeHistoryRecord[];
    this.saasPlanChangeRequests = snap.saasPlanChangeRequests as PlanChangeRequestRecord[];
    this.planChangeWelcomeNotifications =
      snap.planChangeWelcomeNotifications as PlanChangeWelcomeNotification[];
    this.manualWhatsAppSendIdempotency = snap.manualWhatsAppSendIdempotency as Map<
      string,
      unknown
    >;
    this.directWhatsAppConfirmIdempotency = snap.directWhatsAppConfirmIdempotency as Map<
      string,
      unknown
    >;
    this.memberCounters = snap.memberCounters as Map<string, number>;
    this.memberCodeSeqByGym = snap.memberCodeSeqByGym as Map<string, number>;
    this.issuedMemberCodesByGym = snap.issuedMemberCodesByGym as Map<string, Set<string>>;
    this.memberCreationIdempotencyCache = snap.memberCreationIdempotencyCache as Map<
      string,
      MemberCreationIdempotencyEntry
    >;
    this.gymCreationIdempotencyCache = snap.gymCreationIdempotencyCache as Map<
      string,
      {
        gymId: string;
        subId: string;
        invoiceId: string | null;
        paymentId: string | null;
        ownerUserId: string;
        ownerReused: boolean;
      }
    >;
    this.invoiceCounters = snap.invoiceCounters as Map<string, number>;
    this.receiptCounters = snap.receiptCounters as Map<string, number>;
    this.revokedTokenNonces = snap.revokedTokenNonces as Set<string>;
    this.idSeq = snap.idSeq as number;
    this.saasInvoiceSeq = snap.saasInvoiceSeq as number;
    this.supportTicketSeq = snap.supportTicketSeq as number;
    this.planChangeRequestSeq = snap.planChangeRequestSeq as number;
    this.gymCodeCounters = snap.gymCodeCounters as Record<string, number>;
    this.issuedGymCodes = snap.issuedGymCodes as Set<string>;
    this.customCitiesByStateCode = snap.customCitiesByStateCode as Record<string, string[]>;
    if (snap.docVersions instanceof Map) {
      this.docVersions = snap.docVersions as Map<string, number>;
    }
  }

  private rebuildCountersFromCurrentRecords(): void {
    // Derive max numeric suffix across all records so restarted instances never collide IDs
    const extractMaxSuffix = (ids: string[]): number => {
      let max = 0;
      for (const id of ids) {
        const m = /-(\d+)$/.exec(id);
        if (m) {
          const n = Number(m[1]);
          if (Number.isFinite(n) && n > max) max = n;
        }
      }
      return max;
    };

    const allIds = [
      ...this.gyms.map((g) => g.id),
      ...this.users.map((u) => u.id),
      ...this.staff.map((s) => s.id),
      ...this.members.map((m) => m.id),
      ...this.memberships.map((m) => m.id),
      ...this.plans.map((p) => p.id),
      ...this.attendance.map((a) => a.id),
      ...this.payments.map((p) => p.id),
      ...this.invoices.map((i) => i.id),
      ...this.saasSubscriptions.map((s) => s.id),
      ...this.saasInvoices.map((i) => i.id),
      ...this.saasPayments.map((p) => p.id),
      ...this.supportTickets.map((t) => t.id),
      ...this.auditLogs.map((a) => a.id),
      ...this.whatsappMessageLogs.map((l) => l.id),
      ...this.whatsappTransactions.map((t) => t.id),
      ...this.whatsappCreditPurchases.map((p) => p.id),
      ...this.backupRecords.map((b) => b.id),
    ];
    this.idSeq = Math.max(this.idSeq, extractMaxSuffix(allIds));

    for (const gym of this.gyms) {
      if (gym.gymCode) {
        this.issuedGymCodes.add(gym.gymCode.toUpperCase());
        const m = /^GF-([A-Z]{2,3})-(\d+)$/i.exec(gym.gymCode);
        if (m) {
          const st = m[1].toUpperCase();
          const num = Number(m[2]);
          this.gymCodeCounters[st] = Math.max(this.gymCodeCounters[st] ?? 0, num);
        }
      }
    }

    for (const member of this.members) {
      const existingSet = this.issuedMemberCodesByGym.get(member.gymId) ?? new Set<string>();
      if (member.memberCode) {
        existingSet.add(member.memberCode.toUpperCase());
        const m = /-(\d+)$/.exec(member.memberCode);
        if (m) {
          const num = Number(m[1]);
          this.memberCodeSeqByGym.set(
            member.gymId,
            Math.max(this.memberCodeSeqByGym.get(member.gymId) ?? 0, num)
          );
          this.memberCounters.set(
            member.gymId,
            Math.max(this.memberCounters.get(member.gymId) ?? 0, num)
          );
        }
      }
      this.issuedMemberCodesByGym.set(member.gymId, existingSet);
    }

    for (const inv of this.invoices) {
      const m = /-(\d+)$/.exec(inv.invoiceNumber || '');
      if (m) {
        const num = Number(m[1]);
        this.invoiceCounters.set(
          inv.gymId,
          Math.max(this.invoiceCounters.get(inv.gymId) ?? 0, num)
        );
      }
    }
    for (const pay of this.payments) {
      const m = /-(\d+)$/.exec(pay.receiptNumber || '');
      if (m) {
        const num = Number(m[1]);
        this.receiptCounters.set(
          pay.gymId,
          Math.max(this.receiptCounters.get(pay.gymId) ?? 0, num)
        );
      }
    }
    for (const saasInv of this.saasInvoices) {
      const m = /-(\d+)$/.exec(saasInv.invoiceNumber || '');
      if (m) {
        this.saasInvoiceSeq = Math.max(this.saasInvoiceSeq, Number(m[1]));
      }
    }
    for (const ticket of this.supportTickets) {
      const m = /-(\d+)$/.exec(ticket.ticketNumber || '');
      if (m) {
        this.supportTicketSeq = Math.max(this.supportTicketSeq, Number(m[1]));
      }
    }
  }

  hydrateFromFirestoreSnapshot(snapshot: GymFirestoreSnapshot): {
    hydrated: boolean;
    counts: Record<string, number>;
  } {
    const hasGymRuntimeMeta = Boolean(
      snapshot.gymRuntimeMeta && Object.keys(snapshot.gymRuntimeMeta).length > 0
    );
    const hasPlatformNotifications = Boolean(
      Array.isArray(snapshot.platformNotifications) &&
        snapshot.platformNotifications.length > 0
    );
    const hasLiveData =
      snapshot.gyms.length > 0 ||
      snapshot.users.length > 0 ||
      snapshot.saasPlans.length > 0 ||
      snapshot.supportTickets.length > 0 ||
      snapshot.platformAuditLogs.length > 0 ||
      Boolean(snapshot.runtimeMeta) ||
      hasGymRuntimeMeta ||
      hasPlatformNotifications;

    this.docVersions = new Map(
      Object.entries(snapshot.docVersions ?? {}).map(([k, v]) => [k, Number(v) || 0])
    );

    if (!hasLiveData) {
      this.startupHydrationState = 'EMPTY_VERIFIED';
      this.startupHydrationError = null;
      return { hydrated: false, counts: { gyms: 0, users: 0, saasPlans: 0 } };
    }

    const existingPrimarySuperAdmin = this.users.find(
      (u) => u.id === AUTHORIZED_SUPER_ADMIN_USER_ID
    );

    this.gyms = snapshot.gyms as unknown as GymRecord[];
    this.users = snapshot.users as unknown as StoredUserAccount[];
    if (
      !this.users.some((u) => u.id === AUTHORIZED_SUPER_ADMIN_USER_ID) &&
      existingPrimarySuperAdmin
    ) {
      this.users.push(existingPrimarySuperAdmin);
    }

    if (snapshot.saasPlans.length > 0) {
      this.saasPlans = snapshot.saasPlans as unknown as SaaSPlanDefinition[];
    }
    this.saasSubscriptions = snapshot.saasSubscriptions as unknown as SaasSubscription[];
    this.saasInvoices = snapshot.saasInvoices as unknown as SaasInvoiceRecord[];
    this.saasPayments = snapshot.saasPayments as unknown as SaasPaymentRecord[];
    this.supportTickets = snapshot.supportTickets as unknown as SupportTicketRecord[];

    const hydratedStaff: StaffAccountRecord[] = [];
    const hydratedMembers: GymMemberRecord[] = [];
    const hydratedMemberships: MembershipRecord[] = [];
    const hydratedPlans: MembershipPlan[] = [];
    const hydratedAttendance: GymAttendanceRecord[] = [];
    const hydratedPayments: PaymentRecord[] = [];
    const hydratedInvoices: InvoiceRecord[] = [];
    const hydratedNotifications: NotificationItem[] = [
      ...((snapshot.platformNotifications ?? []) as unknown as NotificationItem[]),
    ];
    const hydratedWaConfigs: WhatsAppConfigRecord[] = [];
    const hydratedWallets: WhatsAppWalletRecord[] = [];
    const hydratedWaPurchases: WhatsAppCreditPurchaseRecord[] = [];
    const hydratedWaTransactions: WhatsAppCreditTransaction[] = [];
    const hydratedWaLogs: WhatsAppMessageLog[] = [];
    const hydratedBackupPolicies: GymBackupPolicy[] = [];
    const hydratedBackupRecords: GymBackupRecord[] = [];
    const hydratedAuditLogs: AuditLogEntry[] = [
      ...(snapshot.platformAuditLogs as unknown as AuditLogEntry[]),
    ];

    for (const gymBundle of Object.values(snapshot.byGym)) {
      hydratedStaff.push(...(gymBundle.staff as unknown as StaffAccountRecord[]));
      hydratedMembers.push(...(gymBundle.members as unknown as GymMemberRecord[]));
      hydratedMemberships.push(...(gymBundle.memberships as unknown as MembershipRecord[]));
      hydratedPlans.push(...(gymBundle.plans as unknown as MembershipPlan[]));
      hydratedAttendance.push(...(gymBundle.attendance as unknown as GymAttendanceRecord[]));
      hydratedPayments.push(...(gymBundle.payments as unknown as PaymentRecord[]));
      hydratedInvoices.push(...(gymBundle.invoices as unknown as InvoiceRecord[]));
      hydratedNotifications.push(
        ...((gymBundle.notifications ?? []) as unknown as NotificationItem[])
      );

      for (const cfg of gymBundle.whatsappConfig ?? []) {
        hydratedWaConfigs.push(cfg as unknown as WhatsAppConfigRecord);
      }

      for (const rawWalletDoc of gymBundle.whatsappWallet) {
        const recordType = rawWalletDoc.recordType;
        if (recordType === 'CREDIT_PURCHASE') {
          hydratedWaPurchases.push(rawWalletDoc as unknown as WhatsAppCreditPurchaseRecord);
        } else if (recordType === 'CREDIT_TRANSACTION') {
          hydratedWaTransactions.push(rawWalletDoc as unknown as WhatsAppCreditTransaction);
        } else {
          hydratedWallets.push(rawWalletDoc as unknown as WhatsAppWalletRecord);
        }
      }

      hydratedWaLogs.push(...(gymBundle.whatsappLogs as unknown as WhatsAppMessageLog[]));

      for (const rawBackupDoc of gymBundle.backups ?? []) {
        if (rawBackupDoc.recordType === 'BACKUP_POLICY') {
          hydratedBackupPolicies.push(rawBackupDoc as unknown as GymBackupPolicy);
        } else {
          hydratedBackupRecords.push(rawBackupDoc as unknown as GymBackupRecord);
        }
      }

      hydratedAuditLogs.push(...(gymBundle.auditLogs as unknown as AuditLogEntry[]));
    }

    // Deterministic newest-first ordering so hydrated state is invariant to Firestore doc-ID order
    hydratedMemberships.sort(compareMembershipsNewestFirst);
    hydratedInvoices.sort((a, b) => {
      const dateCmp = (b.invoiceDate || '').localeCompare(a.invoiceDate || '');
      if (dateCmp !== 0) return dateCmp;
      return (
        extractNumericIdSuffix(b.id) - extractNumericIdSuffix(a.id) ||
        (b.id || '').localeCompare(a.id || '')
      );
    });
    hydratedPayments.sort((a, b) => {
      const tsCmp = (b.createdAt || '').localeCompare(a.createdAt || '');
      if (tsCmp !== 0) return tsCmp;
      return (
        extractNumericIdSuffix(b.id) - extractNumericIdSuffix(a.id) ||
        (b.id || '').localeCompare(a.id || '')
      );
    });
    hydratedMembers.sort((a, b) => {
      const dateCmp = (b.dateOfJoining || '').localeCompare(a.dateOfJoining || '');
      if (dateCmp !== 0) return dateCmp;
      return (
        extractNumericIdSuffix(b.id) - extractNumericIdSuffix(a.id) ||
        (b.id || '').localeCompare(a.id || '')
      );
    });
    hydratedAttendance.sort((a, b) => {
      const tsCmp = (b.timestampMs ?? 0) - (a.timestampMs ?? 0);
      if (tsCmp !== 0) return tsCmp;
      return (
        extractNumericIdSuffix(b.id) - extractNumericIdSuffix(a.id) ||
        (b.id || '').localeCompare(a.id || '')
      );
    });
    hydratedAuditLogs.sort((a, b) => {
      const tsCmp = (b.timestamp || '').localeCompare(a.timestamp || '');
      if (tsCmp !== 0) return tsCmp;
      return (
        extractNumericIdSuffix(b.id) - extractNumericIdSuffix(a.id) ||
        (b.id || '').localeCompare(a.id || '')
      );
    });
    hydratedNotifications.sort((a, b) => {
      const tsCmp = (b.createdAt || '').localeCompare(a.createdAt || '');
      if (tsCmp !== 0) return tsCmp;
      return (
        extractNumericIdSuffix(b.id) - extractNumericIdSuffix(a.id) ||
        (b.id || '').localeCompare(a.id || '')
      );
    });

    this.staff = hydratedStaff;
    this.members = hydratedMembers;
    this.memberships = hydratedMemberships;
    this.plans = hydratedPlans;
    this.attendance = hydratedAttendance;
    this.payments = hydratedPayments;
    this.invoices = hydratedInvoices;
    this.notifications = hydratedNotifications;
    this.whatsappConfigs = hydratedWaConfigs;
    this.whatsappWallets = hydratedWallets;
    this.whatsappCreditPurchases = hydratedWaPurchases;
    this.whatsappTransactions = hydratedWaTransactions;
    this.whatsappMessageLogs = hydratedWaLogs;
    this.backupPolicies = hydratedBackupPolicies;
    this.backupRecords = hydratedBackupRecords;
    this.auditLogs = hydratedAuditLogs;

    // Hydrate kiosks (persisted in systemConfig/gymKiosks_<gymId>, or default active kiosk per gym)
    const hydratedKiosks: KioskDevice[] = [];
    for (const gym of this.gyms) {
      const savedKiosks = snapshot.gymKiosks?.[gym.id];
      if (Array.isArray(savedKiosks) && savedKiosks.length > 0) {
        hydratedKiosks.push(...(savedKiosks as unknown as KioskDevice[]));
      } else {
        hydratedKiosks.push({
          id: `kiosk-${gym.id}-main`,
          gymId: gym.id,
          name: 'Main Reception Kiosk',
          location: 'Front Desk',
          active: true,
          staticTokenVersion: 1,
        });
      }
    }
    this.kiosks = hydratedKiosks;

    const sanitizeIdempotencyEntry = (
      raw: Record<string, unknown>
    ): MemberCreationIdempotencyEntry | null => {
      if (!raw || typeof raw.memberId !== 'string') return null;
      const legacyCreds =
        raw.credentials && typeof raw.credentials === 'object'
          ? (raw.credentials as Record<string, unknown>)
          : null;
      const email =
        typeof raw.email === 'string'
          ? raw.email
          : typeof legacyCreds?.email === 'string'
            ? legacyCreds.email
            : '';
      return {
        memberId: raw.memberId,
        membershipId: typeof raw.membershipId === 'string' ? raw.membershipId : null,
        invoiceId: typeof raw.invoiceId === 'string' ? raw.invoiceId : null,
        paymentId: typeof raw.paymentId === 'string' ? raw.paymentId : null,
        email,
        createdAt:
          typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
      };
    };

    // Restore server-only platform runtime metadata (and backward-compat legacy fields)
    const meta = snapshot.runtimeMeta;
    if (meta && typeof meta === 'object') {
      if (typeof meta.idSeq === 'number') this.idSeq = Math.max(this.idSeq, meta.idSeq);
      if (typeof meta.saasInvoiceSeq === 'number') {
        this.saasInvoiceSeq = Math.max(this.saasInvoiceSeq, meta.saasInvoiceSeq);
      }
      if (typeof meta.supportTicketSeq === 'number') {
        this.supportTicketSeq = Math.max(this.supportTicketSeq, meta.supportTicketSeq);
      }
      if (typeof meta.planChangeRequestSeq === 'number') {
        this.planChangeRequestSeq = Math.max(
          this.planChangeRequestSeq,
          meta.planChangeRequestSeq
        );
      }
      if (meta.gymCodeCounters && typeof meta.gymCodeCounters === 'object') {
        this.gymCodeCounters = {
          ...(meta.gymCodeCounters as Record<string, number>),
        };
      }
      if (Array.isArray(meta.issuedGymCodes)) {
        this.issuedGymCodes = new Set(meta.issuedGymCodes.map((c) => String(c)));
      }
      if (meta.memberCounters && typeof meta.memberCounters === 'object') {
        this.memberCounters = new Map(
          Object.entries(meta.memberCounters as Record<string, number>)
        );
      }
      if (meta.memberCodeSeqByGym && typeof meta.memberCodeSeqByGym === 'object') {
        this.memberCodeSeqByGym = new Map(
          Object.entries(meta.memberCodeSeqByGym as Record<string, number>)
        );
      }
      if (meta.issuedMemberCodesByGym && typeof meta.issuedMemberCodesByGym === 'object') {
        this.issuedMemberCodesByGym = new Map(
          Object.entries(meta.issuedMemberCodesByGym as Record<string, string[]>).map(
            ([gymId, list]) => [gymId, new Set(Array.isArray(list) ? list : [])]
          )
        );
      }
      if (meta.invoiceCounters && typeof meta.invoiceCounters === 'object') {
        this.invoiceCounters = new Map(
          Object.entries(meta.invoiceCounters as Record<string, number>)
        );
      }
      if (meta.receiptCounters && typeof meta.receiptCounters === 'object') {
        this.receiptCounters = new Map(
          Object.entries(meta.receiptCounters as Record<string, number>)
        );
      }
      if (meta.memberCreationIdempotency && typeof meta.memberCreationIdempotency === 'object') {
        this.memberCreationIdempotencyCache = new Map();
        for (const [k, v] of Object.entries(
          meta.memberCreationIdempotency as Record<string, Record<string, unknown>>
        )) {
          const clean = sanitizeIdempotencyEntry(v);
          if (clean) {
            this.memberCreationIdempotencyCache.set(k, clean);
          }
        }
      }
      if (meta.gymCreationIdempotency && typeof meta.gymCreationIdempotency === 'object') {
        this.gymCreationIdempotencyCache = new Map(
          Object.entries(
            meta.gymCreationIdempotency as Record<
              string,
              {
                gymId: string;
                subId: string;
                invoiceId: string | null;
                paymentId: string | null;
                ownerUserId: string;
                ownerReused: boolean;
              }
            >
          )
        );
      }
      if (meta.gymEntitlementOverrides && typeof meta.gymEntitlementOverrides === 'object') {
        this.gymEntitlementOverrides = meta.gymEntitlementOverrides as Record<
          string,
          GymEntitlementOverride
        >;
      }
      if (meta.reportsPackConfig && typeof meta.reportsPackConfig === 'object') {
        this.reportsPackConfig = meta.reportsPackConfig as ReportsPackConfig;
      }
      if (meta.customCitiesByStateCode && typeof meta.customCitiesByStateCode === 'object') {
        this.customCitiesByStateCode = meta.customCitiesByStateCode as Record<string, string[]>;
      }
      if (Array.isArray(meta.saasPlanChangeRequests)) {
        this.saasPlanChangeRequests = meta.saasPlanChangeRequests as PlanChangeRequestRecord[];
      }
      if (Array.isArray(meta.saasPlanChangeHistory)) {
        this.saasPlanChangeHistory = meta.saasPlanChangeHistory as SaasPlanChangeHistoryRecord[];
      }
      if (Array.isArray(meta.planChangeWelcomeNotifications)) {
        this.planChangeWelcomeNotifications =
          meta.planChangeWelcomeNotifications as PlanChangeWelcomeNotification[];
      }
      if (Array.isArray(meta.tenantDeletionAudits)) {
        this.tenantDeletionAudits = meta.tenantDeletionAudits as TenantDeletionAuditRecord[];
      }
      if (Array.isArray(meta.dismissedActionItems)) {
        this.dismissedActionItems = meta.dismissedActionItems as DismissedActionItemRecord[];
      }
      if (Array.isArray(meta.ignoredActionCenterRequests)) {
        this.ignoredActionCenterRequests =
          meta.ignoredActionCenterRequests as IgnoredActionCenterRequestRecord[];
      }
      if (Array.isArray(meta.directWhatsAppDrafts)) {
        this.directWhatsAppDrafts = meta.directWhatsAppDrafts as DirectWhatsAppDraftRecord[];
      }
    }

    // Merge partitioned per-gym runtime metadata (`systemConfig/gymRuntimeMeta_{gymId}`)
    if (snapshot.gymRuntimeMeta && typeof snapshot.gymRuntimeMeta === 'object') {
      for (const [gymId, gMeta] of Object.entries(snapshot.gymRuntimeMeta)) {
        if (!gMeta || typeof gMeta !== 'object') continue;
        if (typeof gMeta.memberCounter === 'number') {
          this.memberCounters.set(
            gymId,
            Math.max(this.memberCounters.get(gymId) ?? 0, gMeta.memberCounter)
          );
        }
        if (typeof gMeta.memberCodeSeq === 'number') {
          this.memberCodeSeqByGym.set(
            gymId,
            Math.max(this.memberCodeSeqByGym.get(gymId) ?? 0, gMeta.memberCodeSeq)
          );
        }
        if (typeof gMeta.invoiceCounter === 'number') {
          this.invoiceCounters.set(
            gymId,
            Math.max(this.invoiceCounters.get(gymId) ?? 0, gMeta.invoiceCounter)
          );
        }
        if (typeof gMeta.receiptCounter === 'number') {
          this.receiptCounters.set(
            gymId,
            Math.max(this.receiptCounters.get(gymId) ?? 0, gMeta.receiptCounter)
          );
        }
        if (Array.isArray(gMeta.issuedMemberCodes)) {
          const set = this.issuedMemberCodesByGym.get(gymId) ?? new Set<string>();
          for (const code of gMeta.issuedMemberCodes) {
            if (typeof code === 'string' && code.trim()) set.add(code.trim().toUpperCase());
          }
          this.issuedMemberCodesByGym.set(gymId, set);
        }
        if (
          gMeta.memberCreationIdempotency &&
          typeof gMeta.memberCreationIdempotency === 'object'
        ) {
          for (const [rawKey, rawVal] of Object.entries(
            gMeta.memberCreationIdempotency as Record<string, Record<string, unknown>>
          )) {
            const clean = sanitizeIdempotencyEntry(rawVal);
            if (clean) {
              this.setMemberCreationIdempotency(gymId, rawKey, clean);
            }
          }
        }
      }
    }

    this.rebuildCountersFromCurrentRecords();

    this.firestoreHydrated = true;
    this.startupHydrationState = 'HYDRATED';
    this.startupHydrationError = null;
    return {
      hydrated: true,
      counts: {
        gyms: this.gyms.length,
        users: this.users.length,
        staff: this.staff.length,
        members: this.members.length,
        memberships: this.memberships.length,
        plans: this.plans.length,
        attendance: this.attendance.length,
        payments: this.payments.length,
        invoices: this.invoices.length,
        notifications: this.notifications.length,
        subscriptions: this.saasSubscriptions.length,
        supportTickets: this.supportTickets.length,
        auditLogs: this.auditLogs.length,
        backups: this.backupRecords.length,
      },
    };
  }

  /**
   * Resolves a Gym Owner-provisioned Staff account from server-verified Firebase Phone Auth
   * claims and atomically links `firebaseUid` on first OTP login.
   *
   * Security invariants:
   * - Never auto-creates a staff record during login.
   * - Enforces active staff status (`staff.status === 'ACTIVE'` & `user.active === true`).
   * - Enforces strict single-gym binding and active tenant status.
   * - Rejects Gym Owners, Members, and Super Admins attempting Staff Login with clear guidance.
   */
  resolveAndLinkStaffByVerifiedFirebase(params: {
    firebaseUid: string;
    phoneNumberE164: string;
  }):
    | { ok: true; user: AuthSessionUser; firstLoginLinked: boolean }
    | {
        ok: false;
        statusCode: number;
        code:
          | 'INVALID_INPUT'
          | 'UNREGISTERED_STAFF'
          | 'STAFF_INACTIVE'
          | 'WRONG_ROLE_LOGIN'
          | 'UID_ALREADY_LINKED'
          | 'UID_PHONE_MISMATCH'
          | 'AMBIGUOUS_STAFF_PHONE'
          | 'TENANT_SUSPENDED'
          | 'TENANT_CANCELLED'
          | 'TRIAL_EXPIRED_PAYMENT_REQUIRED'
          | 'TENANT_RESOLUTION_FAILED';
        error: string;
      } {
    const firebaseUid = params.firebaseUid.trim();
    const normalizedPhone = normalizePhoneToE164(params.phoneNumberE164, '+91');
    if (!firebaseUid || !normalizedPhone.valid) {
      return {
        ok: false,
        statusCode: 401,
        code: 'INVALID_INPUT',
        error: 'Verified phone authentication credentials are invalid.',
      };
    }

    const phoneE164 = normalizedPhone.e164;
    const existingByUid = this.users.filter((u) => u.firebaseUid === firebaseUid);
    if (existingByUid.length > 1) {
      return {
        ok: false,
        statusCode: 409,
        code: 'UID_ALREADY_LINKED',
        error:
          'This authentication account is linked to multiple records. Please contact your Gym Owner.',
      };
    }

    let staffUser: StoredUserAccount | null = null;
    let staffRec: StaffAccountRecord | null = null;
    let firstLoginLinked = false;

    if (existingByUid.length === 1) {
      const candidate = existingByUid[0];
      if (candidate.role === 'GYM_OWNER') {
        return {
          ok: false,
          statusCode: 403,
          code: 'WRONG_ROLE_LOGIN',
          error:
            'This phone number is registered to a Gym Owner account. Please switch to the Gym Owner tab to sign in.',
        };
      }
      if (candidate.role === 'GYM_MEMBER') {
        return {
          ok: false,
          statusCode: 403,
          code: 'WRONG_ROLE_LOGIN',
          error:
            'This phone number is registered to a Member account. Please switch to the Member Login tab to sign in.',
        };
      }
      if (candidate.role !== 'GYM_STAFF') {
        return {
          ok: false,
          statusCode: 403,
          code: 'WRONG_ROLE_LOGIN',
          error:
            'This account does not have Gym Staff access. Please use the appropriate sign-in option.',
        };
      }

      const linkedStaff = this.staff.find(
        (s) => s.id === candidate.staffId && !s.isOwner
      );
      if (!linkedStaff) {
        return {
          ok: false,
          statusCode: 403,
          code: 'UNREGISTERED_STAFF',
          error:
            'This phone number is not registered as active gym staff. Please contact your Gym Owner.',
        };
      }

      const storedPhoneNorm = normalizePhoneToE164(
        candidate.phone ?? linkedStaff.phone,
        '+91'
      );
      if (!storedPhoneNorm.valid || storedPhoneNorm.e164 !== phoneE164) {
        return {
          ok: false,
          statusCode: 409,
          code: 'UID_PHONE_MISMATCH',
          error:
            'Your verified phone number no longer matches your staff profile. Please contact your Gym Owner.',
        };
      }

      staffUser = candidate;
      staffRec = linkedStaff;
    } else {
      const matchedStaffRecords = this.staff.filter((s) => {
        if (s.isOwner) return false;
        const pNorm = normalizePhoneToE164(s.phone, '+91');
        return pNorm.valid && pNorm.e164 === phoneE164;
      });

      if (matchedStaffRecords.length === 0) {
        const ownerMatch = this.users.find((u) => {
          if (u.role !== 'GYM_OWNER' || !u.phone) return false;
          const p = normalizePhoneToE164(u.phone, '+91');
          return p.valid && p.e164 === phoneE164;
        });
        if (ownerMatch) {
          return {
            ok: false,
            statusCode: 403,
            code: 'WRONG_ROLE_LOGIN',
            error:
              'This phone number is registered to a Gym Owner account. Please switch to the Gym Owner tab to sign in.',
          };
        }
        const memberMatch = this.members.find((m) => {
          if (m.accountStatus === 'ARCHIVED') return false;
          const p = normalizePhoneToE164(m.phone, '+91');
          return p.valid && p.e164 === phoneE164;
        });
        if (memberMatch) {
          return {
            ok: false,
            statusCode: 403,
            code: 'WRONG_ROLE_LOGIN',
            error:
              'This phone number is registered to a Member account. Please switch to the Member Login tab to sign in.',
          };
        }
        return {
          ok: false,
          statusCode: 403,
          code: 'UNREGISTERED_STAFF',
          error:
            'This phone number is not registered as gym staff. Please contact your Gym Owner.',
        };
      }

      if (matchedStaffRecords.length > 1) {
        return {
          ok: false,
          statusCode: 409,
          code: 'AMBIGUOUS_STAFF_PHONE',
          error:
            'This phone number matches multiple staff records. Please contact your Gym Owner.',
        };
      }

      staffRec = matchedStaffRecords[0];
      staffUser =
        this.users.find(
          (u) => u.id === staffRec!.userId && u.role === 'GYM_STAFF'
        ) ?? null;

      if (!staffUser) {
        return {
          ok: false,
          statusCode: 403,
          code: 'UNREGISTERED_STAFF',
          error:
            'Staff login account could not be verified. Please contact your Gym Owner.',
        };
      }

      if (staffUser.firebaseUid && staffUser.firebaseUid !== firebaseUid) {
        return {
          ok: false,
          statusCode: 409,
          code: 'UID_ALREADY_LINKED',
          error:
            'This staff account is already linked to another verified login. Please contact your Gym Owner.',
        };
      }
    }

    // Enforce active staff status on BOTH staff record and user record
    if (!staffRec || !staffUser || staffRec.status !== 'ACTIVE' || !staffUser.active) {
      return {
        ok: false,
        statusCode: 403,
        code: 'STAFF_INACTIVE',
        error:
          'Your staff account is inactive. Please contact your Gym Owner to reactivate access.',
      };
    }

    // Enforce strict single-tenant binding and active gym status
    if (!staffRec.gymId || staffUser.gymId !== staffRec.gymId) {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_RESOLUTION_FAILED',
        error:
          'Unable to verify your assigned gym. Please contact your Gym Owner.',
      };
    }

    const gym = this.gyms.find((g) => g.id === staffRec!.gymId);
    if (!gym || Boolean(gym.deletionState)) {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_RESOLUTION_FAILED',
        error:
          'Unable to resolve your gym tenant. Please contact your Gym Owner.',
      };
    }

    if (gym.status === 'SUSPENDED') {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_SUSPENDED',
        error:
          'Your gym is currently suspended. Please contact your Gym Owner.',
      };
    }

    if (gym.status === 'CANCELLED') {
      return {
        ok: false,
        statusCode: 403,
        code: 'TENANT_CANCELLED',
        error:
          'Your gym account has been cancelled. Please contact your Gym Owner.',
      };
    }

    const tenantAccess = this.getTenantAccessStatus(gym.id);
    if (!tenantAccess.allowed && tenantAccess.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED') {
      return {
        ok: false,
        statusCode: 403,
        code: 'TRIAL_EXPIRED_PAYMENT_REQUIRED',
        error:
          "Your gym's 7-day free trial has ended. Please contact your Gym Owner.",
      };
    }

    // Atomic first-login Firebase UID linking
    if (!staffUser.firebaseUid) {
      if (
        this.users.some(
          (u) => u.id !== staffUser!.id && u.firebaseUid === firebaseUid
        )
      ) {
        return {
          ok: false,
          statusCode: 409,
          code: 'UID_ALREADY_LINKED',
          error:
            'This authentication identity is already linked to another user.',
        };
      }
      staffUser.phone = phoneE164;
      staffUser.firebaseUid = firebaseUid;
      staffUser.firebaseLinkedAt = new Date().toISOString();
      firstLoginLinked = true;

      this.addAuditLog({
        scope: 'GYM',
        gymId: gym.id,
        actorUserId: staffUser.id,
        actorName: staffRec.name,
        actorRole: 'GYM_STAFF',
        action: 'STAFF_ACCOUNT_LINKED',
        targetType: 'STAFF',
        targetId: staffRec.id,
        details: `Linked staff account ${staffRec.name} (${formatPhoneDisplay(phoneE164)}) to verified phone authentication on first login.`,
      });
    }

    const sessionUser = this.resolveSessionUser(staffUser.id);
    if (!sessionUser) {
      return {
        ok: false,
        statusCode: 403,
        code: 'STAFF_INACTIVE',
        error:
          'Unable to initialize your staff session. Please contact your Gym Owner.',
      };
    }

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: staffUser.id,
      actorName: staffRec.name,
      actorRole: 'GYM_STAFF',
      action: 'STAFF_PHONE_OTP_SIGN_IN',
      targetType: 'SESSION',
      targetId: staffRec.id,
      details: firstLoginLinked
        ? `Staff member ${staffRec.name} completed first-time Phone OTP login.`
        : `Staff member ${staffRec.name} signed in via Phone OTP.`,
    });

    return {
      ok: true,
      user: sessionUser,
      firstLoginLinked,
    };
  }

  /**
   * Restores a returning Firebase Phone OTP session for any linked role.
   * Accepts ONLY `sign_in_provider === 'phone'`; rejects `custom` and unsupported providers.
   * Super Admin UID linking happens exclusively inside `POST /api/auth/admin/firebase-session`,
   * so session restoration requires an already-linked exact UID match for `SUPER_ADMIN`.
   */
  restoreSessionByVerifiedFirebase(params: {
    firebaseUid: string;
    phoneNumberE164: string;
    signInProvider?: string;
  }):
    | OwnerFirebaseLinkResult
    | MemberFirebaseLinkResult
    | ReturnType<GymFlowStore['resolveAndLinkStaffByVerifiedFirebase']>
    | ReturnType<GymFlowStore['resolveAndLinkSuperAdminByVerifiedFirebase']> {
    const firebaseUid = params.firebaseUid.trim();
    const provider = params.signInProvider ?? 'phone';

    if (provider !== 'phone') {
      return {
        ok: false,
        statusCode: 403,
        code: 'UNSUPPORTED_AUTH_PROVIDER',
        error: 'Unsupported Firebase authentication provider. Please sign in with Phone OTP.',
      };
    }

    const linked = this.users.find((u) => u.firebaseUid === firebaseUid);
    if (!linked) {
      return {
        ok: false,
        statusCode: 401,
        code: 'INVALID_INPUT',
        error: 'No active linked account found for this session.',
      };
    }
    if (linked.role === 'SUPER_ADMIN') {
      return this.resolveAndLinkSuperAdminByVerifiedFirebase({
        firebaseUid,
        phoneNumberE164: params.phoneNumberE164,
        signInProvider: 'phone',
        allowInitialUidLink: false,
      });
    }
    if (linked.role === 'GYM_OWNER') {
      return this.resolveAndLinkOwnerByVerifiedFirebase(params);
    }
    if (linked.role === 'GYM_STAFF') {
      return this.resolveAndLinkStaffByVerifiedFirebase(params);
    }
    if (linked.role === 'GYM_MEMBER') {
      return this.resolveAndLinkMemberByVerifiedFirebase(params);
    }
    return {
      ok: false,
      statusCode: 403,
      code: 'WRONG_ROLE_LOGIN',
      error: 'Unsupported account role for phone session restoration.',
    };
  }

  /**
   * Secure Super Admin provisioning update for a tenant's Gym Owner phone number.
   * Preserves existing Owner identity when unchanged; resets Firebase UID link only
   * when the phone number is intentionally changed so the new owner phone must verify via OTP.
   */
  updateGymOwnerPhone(
    gymId: string,
    rawOwnerPhone: string,
    actor: AuthSessionUser
  ):
    | { ok: true; ownerPhone: string; changed: boolean }
    | { ok: false; statusCode: number; error: string } {
    const gym = this.gyms.find((g) => g.id === gymId);
    if (!gym) {
      return { ok: false, statusCode: 404, error: 'Gym tenant not found.' };
    }

    const owner = this.users.find(
      (u) => u.id === gym.ownerUserId && u.role === 'GYM_OWNER'
    );
    if (!owner) {
      return {
        ok: false,
        statusCode: 404,
        error: 'Provisioned Gym Owner account not found for this tenant.',
      };
    }

    const normalized = normalizePhoneToE164(rawOwnerPhone);
    if (!normalized.valid) {
      return {
        ok: false,
        statusCode: 400,
        error: normalized.error ?? 'Please enter a valid owner phone number.',
      };
    }

    if (owner.phone === normalized.e164) {
      return { ok: true, ownerPhone: owner.phone, changed: false };
    }

    if (this.isOwnerPhoneInUse(normalized.e164, owner.id)) {
      return {
        ok: false,
        statusCode: 409,
        error: 'This owner phone number is already assigned to another gym tenant.',
      };
    }

    const previousPhone = owner.phone ?? 'unassigned';
    owner.phone = normalized.e164;
    // Reset linked Firebase UID so the newly provisioned phone must verify via OTP
    owner.firebaseUid = null;
    owner.firebaseLinkedAt = null;

    const ownerStaff = this.staff.find(
      (s) => s.userId === owner.id && s.gymId === gym.id
    );
    if (ownerStaff) {
      ownerStaff.phone = formatPhoneDisplay(normalized.e164);
    }

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: gym.id,
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'GYM_OWNER_PHONE_UPDATED',
      targetType: 'USER',
      targetId: owner.id,
      details: `Updated provisioned owner phone for ${gym.name} from ${previousPhone} to ${normalized.e164} (awaiting next OTP verification).`,
    });

    return { ok: true, ownerPhone: normalized.e164, changed: true };
  }

  authenticateDemoAccount(demoKey: string): AuthSessionUser | null {
    const user = this.users.find((u) => u.demoKey === demoKey && u.active);
    if (!user) return null;
    return this.resolveSessionUser(user.id);
  }

  /**
   * Issues a server-signed rotating kiosk QR token.
   * Strictly contains zero member PII.
   */
  issueKioskQrToken(
    gymId: string,
    kioskId: string,
    nowMs = Date.now()
  ):
    | {
        ok: true;
        mode: 'STATIC' | 'ROTATING';
        token: string;
        expUnix: number | null;
        ttlSeconds: number | null;
        staticVersion?: number;
        kiosk: KioskDevice;
      }
    | { ok: false; error: string } {
    const gym = this.gyms.find((g) => g.id === gymId);
    if (!gym) return { ok: false, error: 'Gym not found.' };
    const kioskAccess = this.getTenantAccessStatus(gym.id, new Date(nowMs));
    if (!kioskAccess.allowed) {
      return {
        ok: false,
        error:
          kioskAccess.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED'
            ? 'Cannot issue kiosk tokens because this gym trial has expired. Payment is required.'
            : 'Cannot issue kiosk tokens for a suspended gym.',
      };
    }
    const kiosk = this.kiosks.find(
      (k) => k.id === kioskId && k.gymId === gymId && k.active
    );
    if (!kiosk) {
      return { ok: false, error: 'Authorized kiosk not found.' };
    }
    const mode = gym.settings.qrMode === 'STATIC' ? 'STATIC' : 'ROTATING';
    if (mode === 'STATIC') {
      const staticVersion = Math.max(1, kiosk.staticTokenVersion ?? 1);
      kiosk.staticTokenVersion = staticVersion;
      const { token } = signStaticKioskQrToken({
        gymId,
        kioskId,
        version: staticVersion,
      });
      return {
        ok: true,
        mode: 'STATIC',
        token,
        expUnix: null,
        ttlSeconds: null,
        staticVersion,
        kiosk,
      };
    }
    const ttlSeconds = gym.settings.qrTokenTtlSeconds || 60;
    const { token, expUnix } = signKioskQrToken({
      gymId,
      kioskId,
      ttlSeconds,
      nowMs,
    });
    return { ok: true, mode: 'ROTATING', token, expUnix, ttlSeconds, kiosk };
  }

  revokeKioskToken(rawToken: string): boolean {
    const parsed = parseAndVerifyKioskQrToken(rawToken);
    if (!parsed) return false;
    this.revokedTokenNonces.add(parsed.nonce);
    if (parsed.mode === 'STATIC') {
      const kiosk = this.kiosks.find(
        (k) => k.id === parsed.kioskId && k.gymId === parsed.gymId
      );
      if (kiosk) {
        kiosk.staticTokenVersion = Math.max(
          (kiosk.staticTokenVersion ?? 1) + 1,
          (parsed.staticVersion ?? 1) + 1
        );
      }
    }
    return true;
  }

  /**
   * Transactional server-side QR kiosk check-in enforcing all 13 validation rules.
   */
  verifyKioskCheckInTx(params: {
    actorUser: AuthSessionUser;
    qrToken: string;
    claimedGymId?: string;
    claimedMemberId?: string;
    now?: Date;
  }):
    | {
        ok: true;
        message: string;
        record: GymAttendanceRecord;
        gymName: string;
        checkInTime: string;
      }
    | { ok: false; code: string; title: string; message: string; statusCode: number } {
    const now = params.now ?? new Date();
    const { actorUser, qrToken, claimedGymId, claimedMemberId } = params;

    // Never trust client-supplied memberId or gymId — derive strictly from authenticated session
    if (actorUser.role !== 'GYM_MEMBER' || !actorUser.memberId) {
      return {
        ok: false,
        code: 'unauthenticated_member',
        title: 'Member Access Required',
        message: 'Only authenticated gym members can scan kiosk check-in codes.',
        statusCode: 403,
      };
    }

    const member = this.members.find((m) => m.id === actorUser.memberId);
    if (!member) {
      return {
        ok: false,
        code: 'member_not_found',
        title: 'Member Not Found',
        message: 'Your member profile could not be verified.',
        statusCode: 404,
      };
    }

    // Explicitly reject any attempt to tamper with memberId or gymId in the check-in request
    if (claimedMemberId && claimedMemberId.trim() && claimedMemberId.trim() !== member.id) {
      return {
        ok: false,
        code: 'wrong_member',
        title: 'Unauthorized Check-In',
        message: 'You can only check in for your own member account.',
        statusCode: 403,
      };
    }
    if (
      (claimedGymId && claimedGymId.trim() && claimedGymId.trim() !== member.gymId) ||
      (actorUser.gymId && actorUser.gymId !== member.gymId)
    ) {
      return {
        ok: false,
        code: 'wrong_gym',
        title: 'Wrong Gym',
        message: 'This QR belongs to another gym',
        statusCode: 403,
      };
    }

    // 1. Validate GymFlow QR payload structure and HMAC cryptographic signature
    const parsed = parseAndVerifyKioskQrToken(qrToken);
    if (!parsed) {
      return {
        ok: false,
        code: 'invalid_qr',
        title: 'Invalid GymFlow QR code',
        message: 'Invalid QR — This is not a valid GymFlow gym check-in code.',
        statusCode: 400,
      };
    }

    // 2. Reject revoked or expired rotating QR tokens
    if (this.revokedTokenNonces.has(parsed.nonce)) {
      return {
        ok: false,
        code: 'revoked_qr',
        title: 'QR Code Expired',
        message: 'QR code expired. Please scan the latest code',
        statusCode: 400,
      };
    }

    const nowUnix = Math.floor(now.getTime() / 1000);
    if (parsed.mode === 'ROTATING' && parsed.expUnix < nowUnix) {
      return {
        ok: false,
        code: 'expired_qr',
        title: 'QR Code Expired',
        message: 'QR code expired. Please scan the latest code',
        statusCode: 400,
      };
    }

    // 3. Validate gym/tenant identity (check tenant match before lookup to avoid leaking gym existence)
    if (member.gymId !== parsed.gymId) {
      return {
        ok: false,
        code: 'wrong_gym',
        title: 'Wrong Gym',
        message: 'This QR belongs to another gym',
        statusCode: 403,
      };
    }

    const gym = this.gyms.find((g) => g.id === parsed.gymId);
    if (!gym) {
      return {
        ok: false,
        code: 'invalid_qr',
        title: 'Invalid GymFlow QR code',
        message: 'Invalid QR — This is not a valid GymFlow gym check-in code.',
        statusCode: 400,
      };
    }

    // 4. Verify gym subscription/account status
    const checkInAccess = this.getTenantAccessStatus(gym.id, now);
    if (!checkInAccess.allowed) {
      if (checkInAccess.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED') {
        return {
          ok: false,
          code: 'trial_expired',
          title: 'Trial Expired',
          message:
            'Check-ins are paused because this gym trial has ended and payment is required.',
          statusCode: 403,
        };
      }
      return {
        ok: false,
        code: 'gym_suspended',
        title: 'Gym Suspended',
        message: 'Check-ins are currently paused because this gym is suspended.',
        statusCode: 403,
      };
    }

    // 5. Verify kiosk identity and active status
    const kiosk = this.kiosks.find(
      (k) => k.id === parsed.kioskId && k.gymId === gym.id
    );
    if (!kiosk || !kiosk.active) {
      return {
        ok: false,
        code: 'inactive_kiosk',
        title: 'Kiosk Inactive',
        message: 'This kiosk is currently inactive',
        statusCode: 403,
      };
    }

    // 6. Validate static QR mode and version when applicable
    if (parsed.mode === 'STATIC') {
      if (gym.settings.qrMode !== 'STATIC') {
        return {
          ok: false,
          code: 'static_qr_disabled',
          title: 'QR Code Expired',
          message: 'QR code expired. Please scan the latest code',
          statusCode: 400,
        };
      }
      const activeVersion = Math.max(1, kiosk.staticTokenVersion ?? 1);
      if ((parsed.staticVersion ?? 0) !== activeVersion) {
        return {
          ok: false,
          code: 'revoked_qr',
          title: 'QR Code Expired',
          message: 'QR code expired. Please scan the latest code',
          statusCode: 400,
        };
      }
    }

    // 7. Verify member account & membership eligibility in gym-local timezone (default Asia/Kolkata)
    if (member.accountStatus === 'ARCHIVED') {
      return {
        ok: false,
        code: 'member_deleted',
        title: 'Account Disabled',
        message: 'Your member account is no longer active. Please contact the front desk of your gym.',
        statusCode: 403,
      };
    }
    if (member.accountStatus === 'INACTIVE') {
      return {
        ok: false,
        code: 'membership_suspended',
        title: 'Membership Suspended',
        message: 'Membership is currently suspended',
        statusCode: 403,
      };
    }

    const gymTodayIso = getGymLocalDateIso(
      now,
      gym.settings.timezone || DEFAULT_GYM_TIMEZONE
    );
    const membership = this.getMemberCurrentMembership(member.id, gymTodayIso);

    if (!membership) {
      return {
        ok: false,
        code: 'membership_expired',
        title: 'Membership Expired',
        message: 'Membership has expired',
        statusCode: 403,
      };
    }

    if (membership.suspended) {
      return {
        ok: false,
        code: 'membership_suspended',
        title: 'Membership Suspended',
        message: 'Membership is currently suspended',
        statusCode: 403,
      };
    }

    const {
      paymentActivation,
      effectiveStatus: effStatus,
      lifecycle,
    } = this.getMemberLifecycleContext(gym.id, member, gymTodayIso);

    if (effStatus === 'FROZEN' || lifecycle.status === 'FROZEN') {
      return {
        ok: false,
        code: 'membership_frozen',
        title: 'Membership Frozen',
        message: 'Membership is frozen. Contact your gym',
        statusCode: 403,
      };
    }
    if (
      lifecycle.status === 'PENDING_PAYMENT' ||
      effStatus === 'PENDING_PAYMENT'
    ) {
      return {
        ok: false,
        code: 'membership_pending_payment',
        title: 'Membership Pending Payment',
        message:
          paymentActivation.reason === 'PAYMENT_PENDING_VERIFICATION'
            ? 'Your payment is pending verification. QR check-in will unlock once payment is verified.'
            : paymentActivation.reason === 'PARTIAL_PAYMENT_REQUIRES_FULL'
              ? 'Your membership requires full payment before check-in is enabled. Please settle the remaining balance at the front desk.'
              : 'Your membership is pending payment verification. Please complete payment at the front desk to check in.',
        statusCode: 403,
      };
    }
    if (effStatus === 'PENDING' || lifecycle.status === 'PENDING') {
      return {
        ok: false,
        code: 'membership_pending',
        title: 'Membership Not Started',
        message: `Your membership starts on ${membership.startDate}.`,
        statusCode: 403,
      };
    }
    if (
      effStatus === 'EXPIRED' ||
      effStatus === 'CANCELLED' ||
      gymTodayIso > membership.endDate ||
      !lifecycle.canCheckIn
    ) {
      return {
        ok: false,
        code: 'membership_expired',
        title: membership.isTrial ? 'Trial Expired' : 'Membership Expired',
        message: membership.isTrial
          ? 'Your trial period has ended. Please activate a paid membership to check in.'
          : 'Membership has expired',
        statusCode: 403,
      };
    }

    // 8. Strict once-per-gym-local-calendar-day duplicate prevention with atomic lock
    const lockKey = `${gym.id}:${member.id}:${gymTodayIso}`;
    if (this.inFlightCheckIns.has(lockKey)) {
      return {
        ok: false,
        code: 'already_checked_in',
        title: 'Already checked in today',
        message: 'Already checked in today',
        statusCode: 409,
      };
    }

    this.inFlightCheckIns.add(lockKey);
    try {
      const alreadyCheckedInToday = this.attendance.some(
        (a) =>
          a.gymId === gym.id &&
          a.memberId === member.id &&
          a.checkInDate === gymTodayIso &&
          a.status === 'SUCCESS'
      );
      if (alreadyCheckedInToday) {
        return {
          ok: false,
          code: 'already_checked_in',
          title: 'Already checked in today',
          message: 'Already checked in today',
          statusCode: 409,
        };
      }

      const { label: checkInTime, hour24 } = getGymLocalTimeParts(
        now,
        gym.settings.timezone
      );
      const record: GymAttendanceRecord = {
        id: this.nextId('att'),
        gymId: gym.id,
        memberId: member.id,
        memberName: member.name,
        memberCode: member.memberCode,
        membershipId: membership.id,
        checkInDate: gymTodayIso,
        checkInTime,
        checkInHour: hour24,
        checkOutTime: null,
        method: 'QR_KIOSK',
        kioskId: kiosk.id,
        status: 'SUCCESS',
        note: `Verified via ${kiosk.name}`,
        createdAt: now.toISOString(),
        timestampMs: now.getTime(),
      };

      this.attendance.unshift(record);
      this.addNotification({
        dedupeKey: `checkin:${member.id}:${gymTodayIso}:${record.id}`,
        gymId: gym.id,
        recipientRole: 'MEMBER',
        recipientUserId: member.userId,
        memberId: member.id,
        category: 'CHECK_IN',
        title: 'Check-In Confirmed',
        message: `Checked in at ${gym.name} at ${checkInTime}.`,
      });
      this.addAuditLog({
        scope: 'GYM',
        gymId: gym.id,
        actorUserId: actorUser.id,
        actorName: actorUser.name,
        actorRole: actorUser.role,
        action: 'KIOSK_CHECK_IN',
        targetType: 'ATTENDANCE',
        targetId: record.id,
        details: `${member.memberCode} checked in via kiosk ${kiosk.id}`,
      });

      return {
        ok: true,
        message: 'Check-in successful',
        record,
        gymName: gym.name,
        checkInTime,
      };
    } finally {
      this.inFlightCheckIns.delete(lockKey);
    }
  }

  /**
   * Staff manual check-in with strict permission & audited override enforcement.
   */
  manualCheckInTx(params: {
    actorUser: AuthSessionUser;
    gymId: string;
    memberId: string;
    reason?: string;
    overrideInactive?: boolean;
    now?: Date;
  }):
    | { ok: true; record: GymAttendanceRecord }
    | { ok: false; error: string; statusCode: number } {
    const { actorUser, gymId, memberId, reason = '', overrideInactive = false } =
      params;
    const now = params.now ?? new Date();

    if (actorUser.role === 'GYM_STAFF') {
      // Always re-verify live active staff record, user status, gym ownership, and check-in permission
      const liveUser = this.users.find((u) => u.id === actorUser.id && u.active);
      const liveStaff = liveUser
        ? this.staff.find(
            (s) =>
              s.id === liveUser.staffId &&
              s.gymId === gymId &&
              s.status === 'ACTIVE'
          )
        : null;
      if (
        !liveUser ||
        !liveStaff ||
        !liveStaff.permissions.includes('attendance.manualCheckIn')
      ) {
        return {
          ok: false,
          error:
            'Your staff account is inactive or not authorized to record check-ins for this gym.',
          statusCode: 403,
        };
      }
    }

    const gym = this.gyms.find((g) => g.id === gymId);
    if (!gym) {
      return { ok: false, error: 'Gym is unavailable or suspended.', statusCode: 403 };
    }
    const manualAccess = this.getTenantAccessStatus(gym.id, now);
    if (!manualAccess.allowed) {
      return {
        ok: false,
        error: manualAccess.error ?? 'Gym is unavailable or suspended.',
        statusCode: manualAccess.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED' ? 402 : 403,
      };
    }

    const member = this.members.find(
      (m) => m.id === memberId && m.gymId === gymId
    );
    if (!member) {
      return { ok: false, error: 'Member not found in this gym.', statusCode: 404 };
    }
    if (member.accountStatus === 'ARCHIVED') {
      return { ok: false, error: 'Archived members cannot check in.', statusCode: 400 };
    }

    const gymTodayIso = getGymLocalDateIso(now, gym.settings.timezone);
    const lockKey = `checkin:${gymId}:${member.id}:${gymTodayIso}`;
    if (this.inFlightCheckIns.has(lockKey)) {
      return {
        ok: false,
        error: 'A check-in for this member is already being processed.',
        statusCode: 409,
      };
    }

    this.inFlightCheckIns.add(lockKey);
    try {
      const {
        currentMembership: membership,
        paymentActivation,
        effectiveStatus: effStatus,
        lifecycle,
      } = this.getMemberLifecycleContext(gymId, member, gymTodayIso);
      const isEffectiveActive = lifecycle.canCheckIn;
      const canOverride =
        actorUser.role === 'SUPER_ADMIN' ||
        actorUser.role === 'GYM_OWNER' ||
        actorUser.permissions.includes('attendance.override');

      if (!isEffectiveActive) {
        if (!overrideInactive) {
          const rejectionMessage =
            lifecycle.status === 'PENDING_PAYMENT'
              ? paymentActivation.reason === 'PAYMENT_PENDING_VERIFICATION'
                ? 'Check-in rejected: membership payment is pending verification.'
                : paymentActivation.reason === 'PARTIAL_PAYMENT_REQUIRES_FULL'
                  ? 'Check-in rejected: membership requires full payment before activation.'
                  : 'Check-in rejected: membership is pending payment verification.'
              : membership?.isTrial &&
                  (effStatus === 'EXPIRED' || gymTodayIso > membership.endDate)
                ? 'Check-in rejected: trial has expired. Activate a paid membership to check in.'
                : lifecycle.status === 'FROZEN_PAYMENT_REQUIRED'
                  ? 'Check-in rejected: membership is frozen due to required payment.'
                  : lifecycle.status === 'FROZEN'
                    ? 'Check-in rejected: membership is currently frozen.'
                    : effStatus === 'SUSPENDED'
                      ? 'Check-in rejected: membership is currently suspended.'
                      : effStatus === 'EXPIRED' || lifecycle.status === 'EXPIRED_GRACE'
                        ? 'Check-in rejected: membership has expired.'
                        : 'Member does not have an active membership.';
          return {
            ok: false,
            error: rejectionMessage,
            statusCode: 400,
          };
        }
        if (!canOverride) {
          return {
            ok: false,
            error: 'Missing attendance.override permission to bypass membership status.',
            statusCode: 403,
          };
        }
        if (!reason.trim()) {
          return {
            ok: false,
            error: 'An audit reason is required for membership override check-ins.',
            statusCode: 400,
          };
        }
      }

      const alreadyToday = this.attendance.some(
        (a) =>
          a.gymId === gymId &&
          a.memberId === member.id &&
          a.checkInDate === gymTodayIso &&
          a.status === 'SUCCESS'
      );
      if (
        !gym.settings.allowMultipleCheckInsPerDay &&
        alreadyToday &&
        !(overrideInactive && canOverride)
      ) {
        return {
          ok: false,
          error: 'Already Checked In — this member has already checked in today.',
          statusCode: 409,
        };
      }

      const { label: checkInTime, hour24 } = getGymLocalTimeParts(
        now,
        gym.settings.timezone
      );
      const record: GymAttendanceRecord = {
        id: this.nextId('att'),
        gymId,
        memberId: member.id,
        memberName: member.name,
        memberCode: member.memberCode,
        membershipId: membership?.id ?? null,
        checkInDate: gymTodayIso,
        checkInTime,
        checkInHour: hour24,
        checkOutTime: null,
        method:
          overrideInactive && !isEffectiveActive
            ? 'MANUAL_OVERRIDE'
            : 'MANUAL_STAFF',
        kioskId: null,
        status: 'SUCCESS',
        note:
          reason.trim() ||
          (actorUser.role === 'GYM_STAFF'
            ? `Staff check-in by ${actorUser.name}`
            : `Front desk check-in by ${actorUser.name}`),
        createdAt: now.toISOString(),
        timestampMs: now.getTime(),
        recordedByUserId: actorUser.id,
        recordedByName: actorUser.name,
        recordedByRole: actorUser.role,
      };
      this.attendance.unshift(record);
      this.addAuditLog({
        scope: 'GYM',
        gymId,
        actorUserId: actorUser.id,
        actorName: actorUser.name,
        actorRole: actorUser.role,
        action:
          record.method === 'MANUAL_OVERRIDE'
            ? 'MANUAL_CHECK_IN_OVERRIDE'
            : actorUser.role === 'GYM_STAFF'
              ? 'STAFF_CHECK_IN'
              : 'MANUAL_CHECK_IN',
        targetType: 'ATTENDANCE',
        targetId: record.id,
        details: `${member.memberCode} (${member.name}): ${record.note}`,
      });

      return { ok: true, record };
    } finally {
      this.inFlightCheckIns.delete(lockKey);
    }
  }

  getMemberCurrentMembership(
    memberId: string,
    gymTodayIso: string
  ): MembershipRecord | null {
    const memberShips = this.memberships.filter((m) => m.memberId === memberId);
    if (memberShips.length === 0) return null;

    // Exclude trial memberships that have been superseded by an active/frozen ACTIVATED paid membership
    const supersededTrialIds = new Set(
      memberShips
        .filter((m) => {
          if (m.isTrial || !m.renewalOfMembershipId) return false;
          if (!isMembershipPaymentActivated(m)) return false;
          const s = getEffectiveMembershipStatus(m, gymTodayIso);
          return s === 'ACTIVE' || s === 'FROZEN';
        })
        .map((m) => m.renewalOfMembershipId!)
    );

    const eligible = memberShips.filter(
      (m) => !(m.isTrial && supersededTrialIds.has(m.id))
    );
    const pool = eligible.length > 0 ? eligible : memberShips;

    // Prefer ACTIVE or FROZEN covering today; within those, strictly prefer verified/activated
    // memberships over unpaid PENDING_PAYMENT renewals so an unpaid immediate renewal never
    // shadows an active paid membership, and tie-break deterministically newest-first.
    const activeOrFrozenCandidates = pool.filter((m) => {
      const s = getEffectiveMembershipStatus(m, gymTodayIso);
      return s === 'ACTIVE' || s === 'FROZEN';
    });
    if (activeOrFrozenCandidates.length > 0) {
      const activatedActive = activeOrFrozenCandidates.filter(
        isMembershipPaymentActivated
      );
      const preferredGroup =
        activatedActive.length > 0 ? activatedActive : activeOrFrozenCandidates;
      return [...preferredGroup].sort(compareMembershipsNewestFirst)[0];
    }

    const pendingCandidates = pool.filter(
      (m) => getEffectiveMembershipStatus(m, gymTodayIso) === 'PENDING'
    );
    if (pendingCandidates.length > 0) {
      const activatedPending = pendingCandidates.filter(isMembershipPaymentActivated);
      const preferredPending =
        activatedPending.length > 0 ? activatedPending : pendingCandidates;
      return [...preferredPending].sort((a, b) => {
        const startCmp = (a.startDate || '').localeCompare(b.startDate || '');
        if (startCmp !== 0) return startCmp;
        return compareMembershipsNewestFirst(a, b);
      })[0];
    }

    return [...pool].sort(compareMembershipsNewestFirst)[0];
  }

  /**
   * Authoritatively evaluates whether a membership meets verified-payment activation
   * rules for its gym (respecting valid trials, authorized complimentary/pay-later
   * memberships, and the gym's explicit allowPartialPaymentActivation policy which
   * strictly defaults to false).
   */
  evaluateMembershipPaymentActivationForGym(
    gymId: string,
    membership: MembershipRecord | null,
    todayIso: string
  ): MembershipPaymentActivationResult {
    const gym = this.gyms.find((g) => g.id === gymId);
    const allowPartialPaymentActivation =
      gym?.settings.allowPartialPaymentActivation === true;
    const memberInvoices = membership
      ? this.invoices.filter(
          (i) => i.gymId === gymId && i.memberId === membership.memberId
        )
      : [];
    const memberPayments = membership
      ? this.payments.filter(
          (p) => p.gymId === gymId && p.memberId === membership.memberId
        )
      : [];
    return evaluateMembershipPaymentActivation({
      membership,
      invoices: memberInvoices,
      payments: memberPayments,
      allowPartialPaymentActivation,
      todayIso,
    });
  }

  /**
   * Single authoritative lifecycle context resolver for every backend route & check-in gate.
   * Ensures Membership Status (including Pending Payment & strict expired trials) is
   * identical across Directory, Member Details, Dashboard, Member Portal, QR & Manual Check-In.
   */
  getMemberLifecycleContext(
    gymId: string,
    member: GymMemberRecord,
    todayIso: string
  ) {
    const currentMembership = this.getMemberCurrentMembership(member.id, todayIso);
    const paymentActivation = this.evaluateMembershipPaymentActivationForGym(
      gymId,
      currentMembership,
      todayIso
    );
    const rawEff = currentMembership
      ? currentMembership.suspended
        ? 'SUSPENDED'
        : getEffectiveMembershipStatus(currentMembership, todayIso)
      : 'NONE';
    const effectiveStatus =
      currentMembership &&
      !currentMembership.isTrial &&
      (rawEff === 'ACTIVE' || rawEff === 'PENDING') &&
      paymentActivation.state === 'PENDING_PAYMENT'
        ? 'PENDING_PAYMENT'
        : rawEff;
    const lifecycle = evaluateMemberLifecycleStatus({
      accountStatus: member.accountStatus,
      effectiveMembershipStatus: effectiveStatus,
      currentMembership,
      todayIso,
      paymentActivationState: paymentActivation.state,
    });
    return {
      currentMembership,
      paymentActivation,
      effectiveStatus,
      lifecycle,
    };
  }

  /**
   * Audits existing member records and reconciles membership paymentActivationStatus
   * strictly from verified payment records, valid trial dates, and the gym's payment policy.
   * - Never fabricates payments or invoices.
   * - Never deletes existing records.
   * - Preserves valid complimentary and explicitly authorized pay-later memberships.
   */
  auditAndReconcileMemberActivations(params?: {
    gymId?: string;
    dryRun?: boolean;
    actorUser?: AuthSessionUser;
    now?: Date;
  }): {
    dryRun: boolean;
    auditedCount: number;
    updatedCount: number;
    pendingPaymentCount: number;
    preservedComplimentaryCount: number;
    preservedPayLaterCount: number;
    corrections: Array<{
      gymId: string;
      memberId: string;
      memberCode: string;
      memberName: string;
      membershipId: string;
      previousState: 'ACTIVATED' | 'PENDING_PAYMENT';
      newState: 'ACTIVATED' | 'PENDING_PAYMENT';
      reason: MembershipPaymentActivationResult['reason'];
    }>;
  } {
    const dryRun = params?.dryRun === true;
    const now = params?.now ?? new Date();
    const targetMembers = this.members.filter(
      (m) =>
        m.accountStatus !== 'ARCHIVED' &&
        (!params?.gymId || m.gymId === params.gymId)
    );

    let auditedCount = 0;
    let updatedCount = 0;
    let pendingPaymentCount = 0;
    let preservedComplimentaryCount = 0;
    let preservedPayLaterCount = 0;
    const corrections: Array<{
      gymId: string;
      memberId: string;
      memberCode: string;
      memberName: string;
      membershipId: string;
      previousState: 'ACTIVATED' | 'PENDING_PAYMENT';
      newState: 'ACTIVATED' | 'PENDING_PAYMENT';
      reason: MembershipPaymentActivationResult['reason'];
    }> = [];

    for (const member of targetMembers) {
      const gym = this.gyms.find((g) => g.id === member.gymId);
      if (!gym) continue;
      const todayIso = getGymLocalDateIso(now, gym.settings.timezone);
      const membership = this.getMemberCurrentMembership(member.id, todayIso);
      if (!membership) continue;

      auditedCount += 1;
      const activation = this.evaluateMembershipPaymentActivationForGym(
        gym.id,
        membership,
        todayIso
      );

      if (activation.reason === 'COMPLIMENTARY') {
        preservedComplimentaryCount += 1;
      } else if (activation.reason === 'PAY_LATER_AUTHORIZED') {
        preservedPayLaterCount += 1;
      }

      if (activation.state === 'PENDING_PAYMENT') {
        pendingPaymentCount += 1;
      }

      const lastEvent = membership.statusEvents[membership.statusEvents.length - 1];
      const previousState: 'ACTIVATED' | 'PENDING_PAYMENT' =
        membership.paymentActivationStatus ??
        (lastEvent?.status === 'PENDING_PAYMENT' ? 'PENDING_PAYMENT' : 'ACTIVATED');

      const needsStateSync =
        membership.paymentActivationStatus !== activation.state ||
        previousState !== activation.state;

      if (needsStateSync) {
        if (previousState !== activation.state) {
          corrections.push({
            gymId: gym.id,
            memberId: member.id,
            memberCode: member.memberCode,
            memberName: member.name,
            membershipId: membership.id,
            previousState,
            newState: activation.state,
            reason: activation.reason,
          });
        }

        if (!dryRun) {
          membership.paymentActivationStatus = activation.state;
          if (previousState !== activation.state) {
            updatedCount += 1;
            const note =
              activation.state === 'PENDING_PAYMENT'
                ? activation.reason === 'PARTIAL_PAYMENT_REQUIRES_FULL'
                  ? 'Reconciled to Pending Payment: partial payment does not activate membership under gym policy'
                  : activation.reason === 'PAYMENT_PENDING_VERIFICATION'
                    ? 'Reconciled to Pending Payment: awaiting payment verification'
                    : activation.reason === 'TRIAL_EXPIRED'
                      ? 'Reconciled: trial expired — paid membership required'
                      : 'Reconciled to Pending Payment: no verified payment recorded'
                : 'Reconciled to Active: verified payment / authorization confirmed';
            membership.statusEvents.push({
              dateIso: todayIso,
              status:
                activation.state === 'PENDING_PAYMENT'
                  ? 'PENDING_PAYMENT'
                  : getEffectiveMembershipStatus(membership, todayIso),
              note,
            });
            if (params?.actorUser) {
              this.addAuditLog({
                scope: 'GYM',
                gymId: gym.id,
                actorUserId: params.actorUser.id,
                actorName: params.actorUser.name,
                actorRole: params.actorUser.role,
                action: 'MEMBERSHIP_ACTIVATION_RECONCILED',
                targetType: 'MEMBERSHIP',
                targetId: membership.id,
                details: `Reconciled ${member.memberCode} (${previousState} → ${activation.state}; reason: ${activation.reason})`,
              });
            }
          }
        } else if (previousState !== activation.state) {
          updatedCount += 1;
        }
      }
    }

    return {
      dryRun,
      auditedCount,
      updatedCount,
      pendingPaymentCount,
      preservedComplimentaryCount,
      preservedPayLaterCount,
      corrections,
    };
  }

  /**
   * Atomically creates a member + assigned login account + optional initial membership + invoice + payment + audit log.
   * Member provisioning is restricted exclusively to the Gym Owner (or inspecting Super Admin).
   */
  createMemberTx(params: {
    actorUser: AuthSessionUser;
    gymId: string;
    name: string;
    phone: string;
    email: string;
    password?: string;
    gender?: string;
    dateOfBirth?: string;
    address?: string;
    avatarUrl?: string;
    emergencyContact?: string;
    notes?: string;
    planId?: string;
    onboardingMode?: 'TRIAL' | 'PAID';
    trialDays?: number;
    startDate?: string;
    discountType?: DiscountType;
    discountValue?: number;
    discountReason?: string;
    initialPaymentMinor?: number;
    paymentMethod?: PaymentMethod;
    paymentDate?: string;
    paymentStatus?: 'SUCCESS' | 'PENDING' | 'FAILED' | string;
    transactionReference?: string;
    paymentNotes?: string;
    idempotencyKey?: string;
    whatsappOptIn?: boolean;
    isComplimentary?: boolean;
    complimentaryReason?: string;
    payLaterAuthorized?: boolean;
    payLaterReason?: string;
  }):
    | {
        ok: true;
        member: GymMemberRecord;
        membership: MembershipRecord | null;
        invoice: InvoiceRecord | null;
        payment: PaymentRecord | null;
        credentials: {
          email: string;
          password: string | null;
          passwordRedacted?: boolean;
        };
        idempotentReplay?: boolean;
      }
    | { ok: false; error: string } {
    const onboardingMode: 'TRIAL' | 'PAID' =
      params.onboardingMode === 'TRIAL' ? 'TRIAL' : 'PAID';

    const requestedComplimentary = params.isComplimentary === true;
    const requestedPayLater = params.payLaterAuthorized === true;
    const canAuthorizePaymentExemption =
      params.actorUser.role === 'GYM_OWNER' ||
      params.actorUser.role === 'SUPER_ADMIN';

    if (
      (requestedComplimentary || requestedPayLater) &&
      !canAuthorizePaymentExemption
    ) {
      return {
        ok: false,
        error:
          'Only the Gym Owner or Super Admin can authorize complimentary or pay-later membership activation.',
      };
    }

    if (params.actorUser.role === 'GYM_STAFF') {
      const liveUser = this.users.find(
        (u) => u.id === params.actorUser.id && u.active
      );
      const liveStaff = liveUser
        ? this.staff.find(
            (s) =>
              s.id === liveUser.staffId &&
              s.gymId === params.gymId &&
              s.status === 'ACTIVE'
          )
        : null;
      if (
        !liveUser ||
        !liveStaff ||
        !liveStaff.permissions.includes('members.create')
      ) {
        return {
          ok: false,
          error:
            'Missing required permission (Add members) to create member accounts.',
        };
      }
      if (
        onboardingMode === 'PAID' &&
        params.initialPaymentMinor &&
        params.initialPaymentMinor > 0 &&
        !liveStaff.permissions.includes('payments.create')
      ) {
        return {
          ok: false,
          error:
            'Missing required permission (Record payments) to record an initial payment.',
        };
      }
    } else if (
      params.actorUser.role !== 'GYM_OWNER' &&
      params.actorUser.role !== 'SUPER_ADMIN'
    ) {
      return {
        ok: false,
        error:
          'You are not authorized to create member accounts.',
      };
    }

    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) return { ok: false, error: 'Gym not found.' };

    // Idempotency protection against duplicate submissions / retries
    const cleanIdempotencyKey = (params.idempotencyKey ?? '').trim();
    const scopedIdempotencyKey = cleanIdempotencyKey
      ? `${gym.id}:${cleanIdempotencyKey}`
      : '';
    if (scopedIdempotencyKey) {
      const cached = this.memberCreationIdempotencyCache.get(scopedIdempotencyKey);
      if (cached) {
        const existingMember = this.members.find(
          (m) => m.id === cached.memberId && m.gymId === gym.id
        );
        if (existingMember) {
          return {
            ok: true,
            member: existingMember,
            membership: cached.membershipId
              ? this.memberships.find((ms) => ms.id === cached.membershipId) ?? null
              : null,
            invoice: cached.invoiceId
              ? this.invoices.find((inv) => inv.id === cached.invoiceId) ?? null
              : null,
            payment: cached.paymentId
              ? this.payments.find((p) => p.id === cached.paymentId) ?? null
              : null,
            credentials: {
              email: cached.email,
              password: null,
              passwordRedacted: true,
            },
            idempotentReplay: true,
          };
        }
      }
    }

    const createMemberAccess = this.getTenantAccessStatus(gym.id);
    if (!createMemberAccess.allowed) {
      return {
        ok: false,
        error:
          createMemberAccess.code === 'TRIAL_EXPIRED_PAYMENT_REQUIRED'
            ? 'Cannot create members because this gym trial has expired. Payment is required.'
            : 'Cannot create members for an inactive gym.',
      };
    }
    if (!params.name.trim()) return { ok: false, error: 'Member name is required.' };
    const normalizedPhone = normalizePhoneToE164(params.phone);
    if (!normalizedPhone.valid) {
      return {
        ok: false,
        error:
          normalizedPhone.error ??
          'A valid member phone number (including country code or 10 digits) is required.',
      };
    }
    if (this.isMemberPhoneInUse(normalizedPhone.e164)) {
      return {
        ok: false,
        error: 'A member with this phone number is already registered.',
      };
    }
    if (this.isOwnerPhoneInUse(normalizedPhone.e164)) {
      return {
        ok: false,
        error: 'This phone number is already assigned to a Gym Owner account.',
      };
    }

    const normalizedEmail = (params.email ?? '').trim().toLowerCase();
    if (
      normalizedEmail &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
    ) {
      return {
        ok: false,
        error: 'Please enter a valid email address or leave it blank.',
      };
    }
    if (
      normalizedEmail &&
      this.users.some((u) => u.email.toLowerCase() === normalizedEmail)
    ) {
      return {
        ok: false,
        error: 'An account with this email already exists.',
      };
    }

    const rawPassword = (params.password ?? '').trim();
    if (rawPassword && rawPassword.length < 8) {
      return {
        ok: false,
        error: 'Assigned member password must be at least 8 characters.',
      };
    }
    const assignedPassword =
      rawPassword ||
      `GF-${crypto.randomBytes(5).toString('hex').slice(0, 8)}!`;

    const rawAvatarUrl = (params.avatarUrl ?? '').trim();
    let safeAvatarUrl = MEMBER_AVATAR_URL;
    if (rawAvatarUrl) {
      const lowerUrl = rawAvatarUrl.toLowerCase();
      const isSafe =
        lowerUrl.startsWith('https://') ||
        lowerUrl.startsWith('http://') ||
        lowerUrl.startsWith('data:image/');
      if (!isSafe) {
        return {
          ok: false,
          error: 'Member photo URL must use https://, http://, or a valid image upload.',
        };
      }
      safeAvatarUrl = rawAvatarUrl.slice(0, 2000);
    }

    const now = new Date();
    const todayIso = getGymLocalDateIso(
      now,
      gym.settings.timezone || DEFAULT_GYM_TIMEZONE
    );
    const dobValidation = validateDateOfBirth(params.dateOfBirth, todayIso);
    if (!dobValidation.valid) {
      return {
        ok: false,
        error: dobValidation.error ?? 'Invalid date of birth.',
      };
    }

    const startDate = (params.startDate ?? '').trim() || todayIso;
    if (!isValidIsoDate(startDate)) {
      return { ok: false, error: 'Membership start date must be a valid YYYY-MM-DD date.' };
    }

    // Validate plan, trial days, discount, and payment BEFORE generating a Member ID
    // so failed attempts never consume or burn a sequence number.
    let selectedPlan: MembershipPlan | null = null;
    if (params.planId) {
      selectedPlan =
        this.plans.find(
          (p) => p.id === params.planId && p.gymId === gym.id && p.status === 'ACTIVE'
        ) ?? null;
      if (!selectedPlan) {
        return { ok: false, error: 'Selected membership plan not found.' };
      }
    }

    let validatedTrialDays: number | null = null;
    if (onboardingMode === 'TRIAL') {
      const trialValidation = validateMemberTrialDays(params.trialDays);
      if (!trialValidation.valid) {
        return { ok: false, error: trialValidation.error };
      }
      validatedTrialDays = trialValidation.days;
    }

    let plannedFin: ReturnType<typeof calculateInvoiceFinancials> | null = null;
    let plannedTaxRate = 0;
    let plannedItems: Array<{
      description: string;
      quantity: number;
      unitPriceMinor: number;
      amountMinor: number;
    }> = [];
    let validatedInitialPaymentMinor = 0;

    if (onboardingMode === 'PAID' && selectedPlan) {
      const staffDiscountCap = 100;
      const discountRes = calculateDiscountMinor({
        subtotalMinor: selectedPlan.priceMinor,
        discountType: params.discountType ?? 'NONE',
        discountValue: params.discountValue ?? 0,
        maxAllowedPercent: selectedPlan.discountAllowed
          ? selectedPlan.maxDiscountPercent
          : 0,
        staffMaxDiscountPercent: staffDiscountCap,
      });
      if (!discountRes.valid) {
        return { ok: false, error: discountRes.error ?? 'Invalid discount.' };
      }

      plannedTaxRate = selectedPlan.taxable ? gym.settings.taxRatePercent : 0;
      plannedItems = [
        {
          description: `${selectedPlan.name} Membership`,
          quantity: 1,
          unitPriceMinor: selectedPlan.priceMinor,
          amountMinor: selectedPlan.priceMinor,
        },
      ];
      plannedFin = calculateInvoiceFinancials({
        items: plannedItems,
        discountMinor: discountRes.discountMinor,
        taxRatePercent: plannedTaxRate,
        amountPaidMinor: 0,
        voided: false,
        dueDateIso: addCalendarDays(todayIso, 7),
        gymLocalTodayIso: todayIso,
      });

      const rawInitPay = params.initialPaymentMinor ?? 0;
      if (
        typeof rawInitPay !== 'number' ||
        !Number.isFinite(rawInitPay) ||
        rawInitPay < 0
      ) {
        return {
          ok: false,
          error: 'Payment amount received must be a valid non-negative amount.',
        };
      }
      validatedInitialPaymentMinor = Math.round(rawInitPay);
      if (validatedInitialPaymentMinor > plannedFin.totalMinor) {
        return {
          ok: false,
          error: `Payment amount cannot exceed the total membership fee (${(
            plannedFin.totalMinor / 100
          ).toFixed(2)}).`,
        };
      }
    }

    // Strict F3 paymentStatus validation before allocating IDs or mutating state
    const parsedPaymentStatus = parseStrictPaymentStatus(
      params.paymentStatus,
      'SUCCESS'
    );
    if (!parsedPaymentStatus.ok) {
      return { ok: false, error: parsedPaymentStatus.error };
    }
    const effectiveInitialPaymentStatus = parsedPaymentStatus.value;

    // Pre-validate paymentDate BEFORE allocating IDs or mutating state (F2)
    let validatedPaymentDate = todayIso;
    if (typeof params.paymentDate === 'string' && params.paymentDate.trim()) {
      const candidate = params.paymentDate.trim();
      if (!isValidIsoDate(candidate)) {
        return {
          ok: false,
          error: 'Invalid payment date format. Expected YYYY-MM-DD.',
        };
      }
      if (candidate > todayIso) {
        return { ok: false, error: 'Payment date cannot be in the future.' };
      }
      validatedPaymentDate = candidate;
    }

    const preMutationSnap = this.captureRollbackSnapshot();

    const memberId = this.nextId('mem');
    const userId = this.nextId('usr');
    const memberCode = this.generateNextMemberCode(gym.id, now);
    const accountEmail =
      normalizedEmail || `${memberId}@member.gymflow.local`;

    const member: GymMemberRecord = {
      id: memberId,
      memberCode,
      gymId: gym.id,
      userId,
      name: params.name.trim(),
      phone: formatPhoneDisplay(normalizedPhone.e164),
      email: normalizedEmail,
      avatarUrl: safeAvatarUrl,
      gender: (params.gender ?? '').trim() || 'Unspecified',
      dateOfBirth: dobValidation.value,
      address: (params.address ?? '').trim(),
      emergencyContact: (params.emergencyContact ?? '').trim(),
      dateOfJoining: todayIso,
      accountStatus: 'ACTIVE',
      currentMembershipId: null,
      notes: (params.notes ?? '').trim(),
      whatsappOptIn:
        params.whatsappOptIn !== undefined ? Boolean(params.whatsappOptIn) : true,
    };

    const memberUserAccount: StoredUserAccount = {
      id: userId,
      email: accountEmail,
      name: params.name.trim(),
      phone: normalizedPhone.e164,
      firebaseUid: null,
      firebaseLinkedAt: null,
      passwordHash: hashPassword(assignedPassword),
      role: 'GYM_MEMBER',
      gymId: gym.id,
      memberId,
      staffId: null,
      active: true,
    };

    let membership: MembershipRecord | null = null;
    let invoice: InvoiceRecord | null = null;
    let payment: PaymentRecord | null = null;

    if (onboardingMode === 'TRIAL' && validatedTrialDays !== null) {
      const endDate = calculateMembershipEndDate(
        startDate,
        'TRIAL',
        validatedTrialDays
      );
      const membershipId = this.nextId('ms');
      membership = {
        id: membershipId,
        gymId: gym.id,
        memberId: member.id,
        planId: selectedPlan?.id ?? 'trial-custom',
        planName: selectedPlan
          ? `${selectedPlan.name} (${validatedTrialDays}-Day Trial)`
          : `${validatedTrialDays}-Day Trial`,
        startDate,
        originalEndDate: endDate,
        endDate,
        activationDate: startDate,
        createdDate: todayIso,
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        isTrial: true,
        trialDays: validatedTrialDays,
        paymentActivationStatus: 'ACTIVATED',
        freezes: [],
        statusEvents: [
          {
            dateIso: todayIso,
            status: startDate > todayIso ? 'PENDING' : 'ACTIVE',
            note: `Trial membership created (${validatedTrialDays} day${validatedTrialDays === 1 ? '' : 's'}, expires ${endDate})`,
          },
        ],
      };
      member.currentMembershipId = membershipId;

      // Trial memberships create NO invoice and NO payment record
      this.members.unshift(member);
      this.users.push(memberUserAccount);
      this.memberships.unshift(membership);
    } else if (selectedPlan && plannedFin) {
      const endDate = calculateMembershipEndDate(
        startDate,
        selectedPlan.durationType,
        selectedPlan.durationValue
      );

      const isComplimentaryAuthorized =
        requestedComplimentary && canAuthorizePaymentExemption;
      const isPayLaterAuthorized =
        !isComplimentaryAuthorized &&
        requestedPayLater &&
        canAuthorizePaymentExemption;

      const initialActivationStatus: 'ACTIVATED' | 'PENDING_PAYMENT' =
        isComplimentaryAuthorized || isPayLaterAuthorized
          ? 'ACTIVATED'
          : 'PENDING_PAYMENT';

      const membershipId = this.nextId('ms');
      membership = {
        id: membershipId,
        gymId: gym.id,
        memberId: member.id,
        planId: selectedPlan.id,
        planName: selectedPlan.name,
        startDate,
        originalEndDate: endDate,
        endDate,
        activationDate: startDate,
        createdDate: todayIso,
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        isTrial: false,
        trialDays: null,
        isComplimentary: isComplimentaryAuthorized || undefined,
        complimentaryAuthorizedBy: isComplimentaryAuthorized
          ? params.actorUser.name
          : null,
        complimentaryAuthorizedAt: isComplimentaryAuthorized
          ? now.toISOString()
          : null,
        complimentaryReason: isComplimentaryAuthorized
          ? (params.complimentaryReason ?? '').trim() || 'Owner-authorized complimentary membership'
          : null,
        payLaterAuthorized: isPayLaterAuthorized || undefined,
        payLaterAuthorizedBy: isPayLaterAuthorized ? params.actorUser.name : null,
        payLaterAuthorizedAt: isPayLaterAuthorized ? now.toISOString() : null,
        payLaterReason: isPayLaterAuthorized
          ? (params.payLaterReason ?? '').trim() || 'Owner-authorized pay-later membership'
          : null,
        paymentActivationStatus: initialActivationStatus,
        freezes: [],
        statusEvents: [
          {
            dateIso: todayIso,
            status:
              initialActivationStatus === 'PENDING_PAYMENT'
                ? 'PENDING_PAYMENT'
                : startDate > todayIso
                  ? 'PENDING'
                  : 'ACTIVE',
            note: isComplimentaryAuthorized
              ? 'Complimentary membership activated by owner'
              : isPayLaterAuthorized
                ? 'Pay-later membership activated by owner authorization'
                : 'Initial paid membership created — pending payment verification',
          },
        ],
      };
      member.currentMembershipId = membershipId;

      if (!isComplimentaryAuthorized) {
        invoice = {
          id: this.nextId('inv'),
          invoiceNumber: this.generateNextInvoiceNumber(gym.id, now),
          gymId: gym.id,
          memberId: member.id,
          membershipId,
          saleCategory: 'NEW_MEMBERSHIP',
          invoiceDate: todayIso,
          dueDate: addCalendarDays(todayIso, 7),
          items: plannedItems,
          subtotalMinor: plannedFin.subtotalMinor,
          discountType: params.discountType ?? 'NONE',
          discountValue: params.discountValue ?? 0,
          discountMinor: plannedFin.discountMinor,
          discountReason: params.discountReason ?? '',
          taxRatePercent: plannedTaxRate,
          taxMinor: plannedFin.taxMinor,
          totalMinor: plannedFin.totalMinor,
          amountPaidMinor: 0,
          balanceDueMinor: plannedFin.balanceDueMinor,
          status: plannedFin.status,
          voided: false,
        };
      }

      // Commit member, user account, membership, invoice together before allocating initial payment
      this.members.unshift(member);
      this.users.push(memberUserAccount);
      this.memberships.unshift(membership);
      if (invoice) {
        this.invoices.unshift(invoice);
      }

      if (invoice && validatedInitialPaymentMinor > 0) {
        const payRes = this.recordPaymentTx({
          actorUser: params.actorUser,
          gymId: gym.id,
          invoiceId: invoice.id,
          amountMinor: validatedInitialPaymentMinor,
          paymentMethod: params.paymentMethod ?? 'UPI',
          paymentDate: validatedPaymentDate,
          status: effectiveInitialPaymentStatus,
          notes: (params.paymentNotes ?? '').trim() || undefined,
          idempotencyKey: cleanIdempotencyKey
            ? `init-pay-${cleanIdempotencyKey}`
            : `init-${invoice.id}`,
          transactionReference:
            (params.transactionReference ?? '').trim() || `INIT-${memberCode}`,
        });
        if (!payRes.ok) {
          // Atomically roll back member, user, membership, invoice & counters on payment failure (F2)
          this.restoreRollbackSnapshot(preMutationSnap);
          return { ok: false, error: payRes.error };
        }
        payment = payRes.payment;
        invoice = payRes.invoice;
      }

      // Re-verify authoritative payment activation state (covers ₹0 100%-discounted paid invoices too)
      const finalActivation = this.evaluateMembershipPaymentActivationForGym(
        gym.id,
        membership,
        todayIso
      );
      if (membership.paymentActivationStatus !== finalActivation.state) {
        membership.paymentActivationStatus = finalActivation.state;
        if (finalActivation.state === 'ACTIVATED') {
          membership.statusEvents.push({
            dateIso: todayIso,
            status: startDate > todayIso ? 'PENDING' : 'ACTIVE',
            note: 'Membership activated after verified payment',
          });
        }
      }
    } else {
      this.members.unshift(member);
      this.users.push(memberUserAccount);
    }

    this.addNotification({
      dedupeKey: `new-member:${member.id}`,
      gymId: gym.id,
      recipientRole: 'OWNER',
      recipientUserId: gym.ownerUserId,
      memberId: member.id,
      category: 'SYSTEM',
      title: 'New Member Joined',
      message: `${member.name} (${member.memberCode}) registered at ${gym.name}.`,
    });
    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actorUser.id,
      actorName: params.actorUser.name,
      actorRole: params.actorUser.role,
      action: 'MEMBER_CREATED',
      targetType: 'MEMBER',
      targetId: member.id,
      details: `Created ${member.name} (${member.memberCode})${
        normalizedEmail ? ` (${normalizedEmail})` : ''
      }${
        membership
          ? membership.isTrial
            ? ` on ${membership.trialDays}-day Trial (${membership.planName})`
            : ` on Paid plan ${membership.planName}`
          : ''
      }${
        invoice
          ? ` · Invoice ${invoice.invoiceNumber} (${invoice.status}, paid ${(
              invoice.amountPaidMinor / 100
            ).toFixed(2)}, due ${(invoice.balanceDueMinor / 100).toFixed(2)})`
          : ''
      }`,
    });

    const credentials = { email: normalizedEmail, password: assignedPassword };
    if (cleanIdempotencyKey) {
      // Never store plaintext password in idempotency cache or Firestore metadata (F4)
      this.setMemberCreationIdempotency(gym.id, cleanIdempotencyKey, {
        memberId: member.id,
        membershipId: membership?.id ?? null,
        invoiceId: invoice?.id ?? null,
        paymentId: payment?.id ?? null,
        email: normalizedEmail,
        createdAt: now.toISOString(),
      });
    }

    return {
      ok: true,
      member,
      membership,
      invoice,
      payment,
      credentials,
    };
  }

  /**
   * Atomically renews a membership or records a paid plan payment for a Trial member.
   * For Trial members, the trial membership and trial expiry date are preserved until
   * verified payment(s) fully settle the paid plan invoice (balanceDueMinor === 0).
   */
  renewMembershipTx(params: {
    actorUser: AuthSessionUser;
    gymId: string;
    memberId: string;
    planId: string;
    billingDurationType?: Exclude<PlanDurationType, 'TRIAL'>;
    billingDurationValue?: number;
    customTotalFeeMinor?: number;
    immediateRenewal?: boolean;
    explicitStartDate?: string;
    frozenPolicy?: 'EXTEND_AFTER_END' | 'UNFREEZE_IMMEDIATE';
    discountType?: DiscountType;
    discountValue?: number;
    discountReason?: string;
    initialPaymentMinor?: number;
    paymentMethod?: PaymentMethod;
    paymentDate?: string;
    paymentStatus?: 'SUCCESS' | 'PENDING' | 'FAILED' | string;
    notes?: string;
    transactionReference?: string;
    idempotencyKey?: string;
    isComplimentary?: boolean;
    complimentaryReason?: string;
    payLaterAuthorized?: boolean;
    payLaterReason?: string;
  }):
    | {
        ok: true;
        membership: MembershipRecord;
        invoice: InvoiceRecord;
        payment: PaymentRecord | null;
        trialConverted?: boolean;
      }
    | { ok: false; error: string } {
    const requestedComplimentary = params.isComplimentary === true;
    const requestedPayLater = params.payLaterAuthorized === true;
    const canAuthorizePaymentExemption =
      params.actorUser.role === 'GYM_OWNER' ||
      params.actorUser.role === 'SUPER_ADMIN';
    if (
      (requestedComplimentary || requestedPayLater) &&
      !canAuthorizePaymentExemption
    ) {
      return {
        ok: false,
        error:
          'Only the Gym Owner or Super Admin can authorize complimentary or pay-later membership activation.',
      };
    }

    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) return { ok: false, error: 'Gym not found.' };
    const member = this.members.find(
      (m) => m.id === params.memberId && m.gymId === gym.id
    );
    if (!member) return { ok: false, error: 'Member not found.' };
    if (member.accountStatus === 'ARCHIVED') {
      return { ok: false, error: 'Restore deleted member before renewing.' };
    }
    const plan = this.plans.find(
      (p) => p.id === params.planId && p.gymId === gym.id && p.status === 'ACTIVE'
    );
    if (!plan) return { ok: false, error: 'Plan not found.' };

    const cleanIdempotencyKey = params.idempotencyKey?.trim();
    if (
      cleanIdempotencyKey &&
      (this.payments.some(
        (p) => p.gymId === gym.id && p.idempotencyKey === cleanIdempotencyKey
      ) ||
        this.invoices.some(
          (i) => i.gymId === gym.id && i.idempotencyKey === cleanIdempotencyKey
        ))
    ) {
      return {
        ok: false,
        error: 'Duplicate payment submission blocked by idempotency check.',
      };
    }

    const now = new Date();
    const todayIso = getGymLocalDateIso(now, gym.settings.timezone);
    const previous = this.getMemberCurrentMembership(member.id, todayIso);
    const isTrialMember = Boolean(previous?.isTrial);

    if (isTrialMember && plan.durationType === 'TRIAL') {
      return {
        ok: false,
        error: 'Select a paid membership plan to convert a trial member.',
      };
    }

    // Validate optional billing duration override
    const ALLOWED_PAID_DURATIONS: ReadonlyArray<Exclude<PlanDurationType, 'TRIAL'>> = [
      'MONTHLY',
      'QUARTERLY',
      'HALF_YEARLY',
      'YEARLY',
      'CUSTOM_DAYS',
    ];
    let effectiveDurationType: PlanDurationType = plan.durationType;
    let effectiveDurationValue: number = plan.durationValue;

    if (params.billingDurationType !== undefined) {
      if (!ALLOWED_PAID_DURATIONS.includes(params.billingDurationType)) {
        return { ok: false, error: 'Invalid billing duration type.' };
      }
      effectiveDurationType = params.billingDurationType;
      if (params.billingDurationValue !== undefined) {
        const val = Number(params.billingDurationValue);
        const maxVal = effectiveDurationType === 'CUSTOM_DAYS' ? 365 : 24;
        if (!Number.isInteger(val) || val < 1 || val > maxVal) {
          return {
            ok: false,
            error:
              effectiveDurationType === 'CUSTOM_DAYS'
                ? 'Custom billing duration must be between 1 and 365 days.'
                : 'Billing duration value must be a positive integer.',
          };
        }
        effectiveDurationValue = val;
      } else {
        effectiveDurationValue =
          effectiveDurationType === plan.durationType ? plan.durationValue : 1;
      }
    } else if (params.billingDurationValue !== undefined) {
      const val = Number(params.billingDurationValue);
      const maxVal = effectiveDurationType === 'CUSTOM_DAYS' ? 365 : 24;
      if (!Number.isInteger(val) || val < 1 || val > maxVal) {
        return { ok: false, error: 'Invalid billing duration value.' };
      }
      effectiveDurationValue = val;
    }

    const effectivePlanForDates: MembershipPlan = {
      ...plan,
      durationType: effectiveDurationType,
      durationValue: effectiveDurationValue,
    };

    const parsedRenewalPaymentStatus = parseStrictPaymentStatus(
      params.paymentStatus,
      'SUCCESS'
    );
    if (!parsedRenewalPaymentStatus.ok) {
      return { ok: false, error: parsedRenewalPaymentStatus.error };
    }
    const effectivePaymentStatus = parsedRenewalPaymentStatus.value;

    // Validate paymentDate up front before mutating any state
    if (typeof params.paymentDate === 'string' && params.paymentDate.trim()) {
      const candidate = params.paymentDate.trim();
      if (!isValidIsoDate(candidate)) {
        return {
          ok: false,
          error: 'Invalid payment date format. Expected YYYY-MM-DD.',
        };
      }
      if (candidate > todayIso) {
        return { ok: false, error: 'Payment date cannot be in the future.' };
      }
    }

    // Validate staff payment permission up front if payment amount is provided
    const requestedInitialPaymentMinor =
      params.initialPaymentMinor !== undefined
        ? Math.round(Number(params.initialPaymentMinor))
        : 0;
    if (
      !Number.isFinite(requestedInitialPaymentMinor) ||
      requestedInitialPaymentMinor < 0
    ) {
      return { ok: false, error: 'Payment amount must be a valid non-negative number.' };
    }
    if (isTrialMember && requestedInitialPaymentMinor <= 0) {
      return {
        ok: false,
        error:
          'Enter a payment amount greater than 0 to record a payment for a trial member.',
      };
    }

    if (requestedInitialPaymentMinor > 0 && params.actorUser.role === 'GYM_STAFF') {
      const liveUser = this.users.find(
        (u) => u.id === params.actorUser.id && u.active
      );
      const liveStaff = liveUser
        ? this.staff.find(
            (s) =>
              s.id === liveUser.staffId &&
              s.gymId === params.gymId &&
              s.status === 'ACTIVE'
          )
        : null;
      if (
        !liveUser ||
        !liveStaff ||
        !liveStaff.permissions.includes('payments.create')
      ) {
        return {
          ok: false,
          error:
            'Missing required permission (Record payments) to record member payments.',
        };
      }
    }

    const staffRec = this.staff.find((s) => s.userId === params.actorUser.id);
    const staffDiscountCap =
      params.actorUser.role === 'GYM_STAFF'
        ? staffRec?.maxDiscountPercent ?? gym.settings.maxStaffDiscountPercent
        : 100;

    const discountRes = calculateDiscountMinor({
      subtotalMinor: plan.priceMinor,
      discountType: params.discountType ?? 'NONE',
      discountValue: params.discountValue ?? 0,
      maxAllowedPercent: plan.discountAllowed ? plan.maxDiscountPercent : 0,
      staffMaxDiscountPercent: staffDiscountCap,
    });
    if (!discountRes.valid) {
      return { ok: false, error: discountRes.error ?? 'Invalid discount.' };
    }

    const defaultTaxRate = plan.taxable ? gym.settings.taxRatePercent : 0;
    const defaultFin = calculateInvoiceFinancials({
      items: [
        {
          description: `${plan.name} ${isTrialMember ? 'Membership' : 'Renewal'}`,
          quantity: 1,
          unitPriceMinor: plan.priceMinor,
          amountMinor: plan.priceMinor,
        },
      ],
      discountMinor: discountRes.discountMinor,
      taxRatePercent: defaultTaxRate,
      amountPaidMinor: 0,
      voided: false,
      dueDateIso: addCalendarDays(todayIso, 7),
      gymLocalTodayIso: todayIso,
    });

    // Build authoritative invoice line items & totals (supporting optional custom total fee)
    let invoiceTaxRate = defaultTaxRate;
    let invoiceDiscountType: DiscountType = params.discountType ?? 'NONE';
    let invoiceDiscountValue = params.discountValue ?? 0;
    let invoiceDiscountMinor = discountRes.discountMinor;
    let items = [
      {
        description: `${plan.name} ${isTrialMember ? 'Membership' : 'Renewal'}`,
        quantity: 1,
        unitPriceMinor: plan.priceMinor,
        amountMinor: plan.priceMinor,
      },
    ];

    if (
      params.customTotalFeeMinor !== undefined &&
      params.customTotalFeeMinor !== null
    ) {
      const customTotal = Math.round(Number(params.customTotalFeeMinor));
      if (!Number.isInteger(customTotal) || customTotal <= 0 || customTotal > 100_000_000_00) {
        return {
          ok: false,
          error: 'Total fee must be a positive amount.',
        };
      }
      if (customTotal !== defaultFin.totalMinor) {
        invoiceDiscountType = 'NONE';
        invoiceDiscountValue = 0;
        invoiceDiscountMinor = 0;
        if (defaultTaxRate > 0) {
          const approxBase = Math.round((customTotal * 100) / (100 + defaultTaxRate));
          let matchedBase: number | null = null;
          for (const delta of [0, -1, 1, -2, 2]) {
            const candidate = approxBase + delta;
            if (candidate <= 0) continue;
            const computed =
              candidate + Math.round((candidate * defaultTaxRate) / 100);
            if (computed === customTotal) {
              matchedBase = candidate;
              break;
            }
          }
          if (matchedBase !== null) {
            items = [
              {
                description: `${plan.name} ${isTrialMember ? 'Membership' : 'Renewal'}`,
                quantity: 1,
                unitPriceMinor: matchedBase,
                amountMinor: matchedBase,
              },
            ];
            invoiceTaxRate = defaultTaxRate;
          } else {
            items = [
              {
                description: `${plan.name} ${isTrialMember ? 'Membership' : 'Renewal'} (incl. taxes)`,
                quantity: 1,
                unitPriceMinor: customTotal,
                amountMinor: customTotal,
              },
            ];
            invoiceTaxRate = 0;
          }
        } else {
          items = [
            {
              description: `${plan.name} ${isTrialMember ? 'Membership' : 'Renewal'}`,
              quantity: 1,
              unitPriceMinor: customTotal,
              amountMinor: customTotal,
            },
          ];
          invoiceTaxRate = 0;
        }
      }
    }

    const invoiceDueDateIso =
      isTrialMember && previous && isValidIsoDate(previous.endDate) && previous.endDate >= todayIso
        ? previous.endDate
        : addCalendarDays(todayIso, 7);

    const fin = calculateInvoiceFinancials({
      items,
      discountMinor: invoiceDiscountMinor,
      taxRatePercent: invoiceTaxRate,
      amountPaidMinor: 0,
      voided: false,
      dueDateIso: invoiceDueDateIso,
      gymLocalTodayIso: todayIso,
    });

    if (isTrialMember && fin.totalMinor <= 0) {
      return {
        ok: false,
        error: 'Total fee must be greater than zero for a paid membership.',
      };
    }

    if (requestedInitialPaymentMinor > fin.totalMinor) {
      return {
        ok: false,
        error: 'Payment amount cannot exceed total fee amount.',
      };
    }

    // TRIAL MEMBER FLOW:
    // Preserve trial status & trial expiry date until verified payment(s) fully settle the invoice.
    if (isTrialMember && previous) {
      const existingOpenConversionInvoice = this.invoices.find(
        (i) =>
          i.gymId === gym.id &&
          i.memberId === member.id &&
          !i.voided &&
          i.status !== 'VOID' &&
          i.balanceDueMinor > 0 &&
          Boolean(i.pendingConversion)
      );

      if (
        existingOpenConversionInvoice &&
        existingOpenConversionInvoice.amountPaidMinor > 0
      ) {
        return {
          ok: false,
          error: `This trial member already has an open partially paid invoice (${existingOpenConversionInvoice.invoiceNumber}). Record the remaining balance against that invoice instead of creating a duplicate.`,
        };
      }

      const pendingConversion = {
        planId: plan.id,
        planName: plan.name,
        durationType: (effectiveDurationType === 'TRIAL'
          ? 'MONTHLY'
          : effectiveDurationType) as Exclude<PlanDurationType, 'TRIAL'>,
        durationValue: effectiveDurationValue,
        trialMembershipId: previous.id,
      };

      const preTrialMutationSnap = this.captureRollbackSnapshot();

      let targetInvoice: InvoiceRecord;
      if (existingOpenConversionInvoice) {
        // Reuse existing unpaid conversion invoice to prevent duplicate invoices
        existingOpenConversionInvoice.items = items;
        existingOpenConversionInvoice.subtotalMinor = fin.subtotalMinor;
        existingOpenConversionInvoice.discountType = invoiceDiscountType;
        existingOpenConversionInvoice.discountValue = invoiceDiscountValue;
        existingOpenConversionInvoice.discountMinor = fin.discountMinor;
        existingOpenConversionInvoice.discountReason = params.discountReason ?? '';
        existingOpenConversionInvoice.taxRatePercent = invoiceTaxRate;
        existingOpenConversionInvoice.taxMinor = fin.taxMinor;
        existingOpenConversionInvoice.totalMinor = fin.totalMinor;
        existingOpenConversionInvoice.balanceDueMinor = fin.balanceDueMinor;
        existingOpenConversionInvoice.status = fin.status;
        existingOpenConversionInvoice.dueDate = invoiceDueDateIso;
        existingOpenConversionInvoice.pendingConversion = pendingConversion;
        if (cleanIdempotencyKey) {
          existingOpenConversionInvoice.idempotencyKey = cleanIdempotencyKey;
        }
        targetInvoice = existingOpenConversionInvoice;
      } else {
        targetInvoice = {
          id: this.nextId('inv'),
          invoiceNumber: this.generateNextInvoiceNumber(gym.id, now),
          gymId: gym.id,
          memberId: member.id,
          membershipId: null,
          saleCategory: 'NEW_MEMBERSHIP',
          invoiceDate: todayIso,
          dueDate: invoiceDueDateIso,
          items,
          subtotalMinor: fin.subtotalMinor,
          discountType: invoiceDiscountType,
          discountValue: invoiceDiscountValue,
          discountMinor: fin.discountMinor,
          discountReason: params.discountReason ?? '',
          taxRatePercent: invoiceTaxRate,
          taxMinor: fin.taxMinor,
          totalMinor: fin.totalMinor,
          amountPaidMinor: 0,
          balanceDueMinor: fin.balanceDueMinor,
          status: fin.status,
          voided: false,
          idempotencyKey: cleanIdempotencyKey || undefined,
          pendingConversion,
        };
        this.invoices.unshift(targetInvoice);
      }

      const payRes = this.recordPaymentTx({
        actorUser: params.actorUser,
        gymId: gym.id,
        invoiceId: targetInvoice.id,
        amountMinor: requestedInitialPaymentMinor,
        paymentMethod: params.paymentMethod ?? 'UPI',
        paymentDate: params.paymentDate,
        notes: params.notes,
        status: effectivePaymentStatus,
        idempotencyKey: cleanIdempotencyKey || `trial-pay-${targetInvoice.id}-${Date.now()}`,
        transactionReference:
          params.transactionReference?.trim() || `PAY-${member.memberCode}`,
      });

      if (!payRes.ok) {
        // Atomically restore full store state (including reused/created invoice & counters) (F2)
        this.restoreRollbackSnapshot(preTrialMutationSnap);
        return { ok: false, error: payRes.error };
      }

      const updatedMembership =
        payRes.convertedMembership ??
        this.getMemberCurrentMembership(member.id, todayIso) ??
        previous;

      return {
        ok: true,
        membership: updatedMembership,
        invoice: payRes.invoice,
        payment: payRes.payment,
        trialConverted: Boolean(payRes.convertedMembership),
      };
    }

    // STANDARD NON-TRIAL RENEWAL FLOW
    let dates;
    try {
      dates = calculateRenewalDates({
        previousMembership: previous,
        plan: effectivePlanForDates,
        gymLocalTodayIso: todayIso,
        immediateRenewal: params.immediateRenewal,
        explicitStartDate: params.explicitStartDate,
        frozenPolicy: params.frozenPolicy,
      });
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to compute renewal dates.',
      };
    }

    const isComplimentaryAuthorized =
      requestedComplimentary && canAuthorizePaymentExemption;
    const isPayLaterAuthorized =
      !isComplimentaryAuthorized &&
      requestedPayLater &&
      canAuthorizePaymentExemption;
    const initialActivationStatus: 'ACTIVATED' | 'PENDING_PAYMENT' =
      isComplimentaryAuthorized || isPayLaterAuthorized
        ? 'ACTIVATED'
        : 'PENDING_PAYMENT';

    const preRenewalMutationSnap = this.captureRollbackSnapshot();

    const membershipId = this.nextId('ms');
    const membership: MembershipRecord = {
      id: membershipId,
      gymId: gym.id,
      memberId: member.id,
      planId: plan.id,
      planName: plan.name,
      startDate: dates.startDate,
      originalEndDate: dates.endDate,
      endDate: dates.endDate,
      activationDate: dates.startDate,
      createdDate: todayIso,
      renewalOfMembershipId: previous?.id ?? null,
      cancelledAt: null,
      suspended: false,
      isTrial: false,
      trialDays: null,
      isComplimentary: isComplimentaryAuthorized || undefined,
      complimentaryAuthorizedBy: isComplimentaryAuthorized
        ? params.actorUser.name
        : null,
      complimentaryAuthorizedAt: isComplimentaryAuthorized
        ? now.toISOString()
        : null,
      complimentaryReason: isComplimentaryAuthorized
        ? (params.complimentaryReason ?? '').trim() || 'Owner-authorized complimentary renewal'
        : null,
      payLaterAuthorized: isPayLaterAuthorized || undefined,
      payLaterAuthorizedBy: isPayLaterAuthorized ? params.actorUser.name : null,
      payLaterAuthorizedAt: isPayLaterAuthorized ? now.toISOString() : null,
      payLaterReason: isPayLaterAuthorized
        ? (params.payLaterReason ?? '').trim() || 'Owner-authorized pay-later renewal'
        : null,
      paymentActivationStatus: initialActivationStatus,
      freezes: [],
      statusEvents: [
        {
          dateIso: todayIso,
          status:
            initialActivationStatus === 'PENDING_PAYMENT'
              ? 'PENDING_PAYMENT'
              : dates.startDate > todayIso
                ? 'PENDING'
                : 'ACTIVE',
          note:
            initialActivationStatus === 'PENDING_PAYMENT'
              ? `Renewal created (${dates.policyApplied}) — pending payment verification`
              : `Renewed (${dates.policyApplied})`,
        },
      ],
    };

    const invoice: InvoiceRecord = {
      id: this.nextId('inv'),
      invoiceNumber: this.generateNextInvoiceNumber(gym.id, now),
      gymId: gym.id,
      memberId: member.id,
      membershipId,
      saleCategory: 'RENEWAL',
      invoiceDate: todayIso,
      dueDate: addCalendarDays(todayIso, 7),
      items,
      subtotalMinor: fin.subtotalMinor,
      discountType: invoiceDiscountType,
      discountValue: invoiceDiscountValue,
      discountMinor: fin.discountMinor,
      discountReason: params.discountReason ?? '',
      taxRatePercent: invoiceTaxRate,
      taxMinor: fin.taxMinor,
      totalMinor: fin.totalMinor,
      amountPaidMinor: 0,
      balanceDueMinor: fin.balanceDueMinor,
      status: fin.status,
      voided: false,
      idempotencyKey: cleanIdempotencyKey || undefined,
    };

    // Clear any stale active freeze on an expired/suspended previous membership upon renewal
    if (previous && (previous.endDate < todayIso || previous.suspended)) {
      previous.suspended = false;
      for (const f of previous.freezes) {
        if (f.status === 'ACTIVE') {
          f.status = 'COMPLETED';
        }
      }
    }

    this.memberships.unshift(membership);
    this.invoices.unshift(invoice);

    let payment: PaymentRecord | null = null;
    if (requestedInitialPaymentMinor > 0) {
      const payRes = this.recordPaymentTx({
        actorUser: params.actorUser,
        gymId: gym.id,
        invoiceId: invoice.id,
        amountMinor: Math.min(requestedInitialPaymentMinor, invoice.totalMinor),
        paymentMethod: params.paymentMethod ?? 'UPI',
        paymentDate: params.paymentDate,
        notes: params.notes,
        status: effectivePaymentStatus,
        idempotencyKey: cleanIdempotencyKey || `ren-${invoice.id}`,
        transactionReference:
          params.transactionReference?.trim() || `REN-${member.memberCode}`,
      });
      if (!payRes.ok) {
        // Atomically roll back membership, invoice, counters & previous freeze mutations (F2)
        this.restoreRollbackSnapshot(preRenewalMutationSnap);
        return { ok: false, error: payRes.error };
      }
      payment = payRes.payment;
    }

    const finalActivation = this.evaluateMembershipPaymentActivationForGym(
      gym.id,
      membership,
      todayIso
    );
    if (membership.paymentActivationStatus !== finalActivation.state) {
      membership.paymentActivationStatus = finalActivation.state;
      if (finalActivation.state === 'ACTIVATED') {
        membership.statusEvents.push({
          dateIso: todayIso,
          status: dates.startDate > todayIso ? 'PENDING' : 'ACTIVE',
          note: `Renewal activated (${dates.policyApplied})`,
        });
      }
    }

    // Only overwrite member.currentMembershipId when the renewal is activated OR the previous
    // membership is not currently active/frozen+activated, preventing unpaid immediate renewals
    // from shadowing an existing active paid membership (F10).
    const previousIsCurrentlyActive = Boolean(
      previous &&
        isMembershipPaymentActivated(previous) &&
        (['ACTIVE', 'FROZEN'] as const).includes(
          getEffectiveMembershipStatus(previous, todayIso) as 'ACTIVE' | 'FROZEN'
        )
    );
    if (finalActivation.state === 'ACTIVATED' || !previousIsCurrentlyActive) {
      member.currentMembershipId = membershipId;
    }
    if (member.accountStatus === 'INACTIVE') {
      member.accountStatus = 'ACTIVE';
    }

    this.addNotification({
      dedupeKey: `renewal:${membershipId}`,
      gymId: gym.id,
      recipientRole: 'MEMBER',
      recipientUserId: member.userId,
      memberId: member.id,
      category: 'MEMBERSHIP_RENEWED',
      title: 'Membership Renewed',
      message: `Your ${plan.name} plan is scheduled from ${dates.startDate} to ${dates.endDate}.`,
    });
    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actorUser.id,
      actorName: params.actorUser.name,
      actorRole: params.actorUser.role,
      action: 'MEMBERSHIP_RENEWED',
      targetType: 'MEMBERSHIP',
      targetId: membershipId,
      details: `Renewed ${member.memberCode} on ${plan.name} (${dates.startDate} to ${dates.endDate})`,
    });

    return { ok: true, membership, invoice, payment };
  }

  freezeMembershipTx(params: {
    actorUser: AuthSessionUser;
    gymId: string;
    membershipId: string;
    freezeStartDate: string;
    freezeEndDate: string;
    reason: string;
  }): { ok: true; membership: MembershipRecord } | { ok: false; error: string } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) return { ok: false, error: 'Gym not found.' };
    const membership = this.memberships.find(
      (m) => m.id === params.membershipId && m.gymId === gym.id
    );
    if (!membership) return { ok: false, error: 'Membership not found.' };
    const plan = this.plans.find((p) => p.id === membership.planId);
    if (!plan) return { ok: false, error: 'Associated plan not found.' };

    const todayIso = getGymLocalDateIso(new Date(), gym.settings.timezone);
    const paymentActivation = this.evaluateMembershipPaymentActivationForGym(
      gym.id,
      membership,
      todayIso
    );
    if (paymentActivation.state === 'PENDING_PAYMENT') {
      return {
        ok: false,
        error: 'Cannot freeze a membership that is pending payment verification.',
      };
    }
    const check = validateAndCalculateFreeze({
      membership,
      plan,
      freezeStartDate: params.freezeStartDate,
      freezeEndDate: params.freezeEndDate,
      gymLocalTodayIso: todayIso,
    });
    if (!check.valid) {
      return { ok: false, error: check.error ?? 'Invalid freeze request.' };
    }

    membership.freezes.push({
      id: this.nextId('frz'),
      freezeStartDate: params.freezeStartDate,
      freezeEndDate: params.freezeEndDate,
      freezeDays: check.freezeDays,
      reason: params.reason.trim() || 'Member request',
      approvedBy: params.actorUser.name,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    });
    membership.endDate = check.adjustedEndDate;
    membership.statusEvents.push({
      dateIso: todayIso,
      status: 'FROZEN',
      note: `Frozen ${check.freezeDays} days (${params.freezeStartDate} to ${params.freezeEndDate}); end extended to ${check.adjustedEndDate}`,
    });

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actorUser.id,
      actorName: params.actorUser.name,
      actorRole: params.actorUser.role,
      action: 'MEMBERSHIP_FROZEN',
      targetType: 'MEMBERSHIP',
      targetId: membership.id,
      details: `Frozen ${check.freezeDays} days; new expiry ${check.adjustedEndDate}`,
    });

    return { ok: true, membership };
  }

  unfreezeMembershipTx(params: {
    actorUser: AuthSessionUser;
    gymId: string;
    membershipId: string;
  }): { ok: true; membership: MembershipRecord } | { ok: false; error: string } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) return { ok: false, error: 'Gym not found.' };
    const membership = this.memberships.find(
      (m) => m.id === params.membershipId && m.gymId === gym.id
    );
    if (!membership) return { ok: false, error: 'Membership not found.' };
    const activeFreeze = membership.freezes.find((f) => f.status === 'ACTIVE');
    if (!activeFreeze) {
      return {
        ok: false,
        error:
          'No active manual freeze found. If this membership expired, record a renewal payment to reactivate.',
      };
    }

    const todayIso = getGymLocalDateIso(new Date(), gym.settings.timezone);
    const adj = calculateUnfreezeAdjustment(membership, activeFreeze, todayIso);
    if (adj.adjustedEndDate < todayIso) {
      return {
        ok: false,
        error:
          'Membership has expired and cannot be unfrozen without payment. Record a renewal payment to reactivate.',
      };
    }
    activeFreeze.status = 'COMPLETED';
    activeFreeze.freezeEndDate = todayIso < activeFreeze.freezeStartDate
      ? activeFreeze.freezeStartDate
      : todayIso;
    activeFreeze.freezeDays = adj.usedDays;
    membership.endDate = adj.adjustedEndDate;
    membership.statusEvents.push({
      dateIso: todayIso,
      status: getEffectiveMembershipStatus(membership, todayIso),
      note: `Unfrozen early; ${adj.usedDays} freeze days applied, end date ${adj.adjustedEndDate}`,
    });

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actorUser.id,
      actorName: params.actorUser.name,
      actorRole: params.actorUser.role,
      action: 'MEMBERSHIP_UNFROZEN',
      targetType: 'MEMBERSHIP',
      targetId: membership.id,
      details: `Unfrozen; adjusted expiry ${adj.adjustedEndDate}`,
    });

    return { ok: true, membership };
  }

  /**
   * Atomically records a payment, allocates to invoice, updates balance/status,
   * generates receipt, notifications, and audit log.
   */
  recordPaymentTx(params: {
    actorUser: AuthSessionUser;
    gymId: string;
    invoiceId?: string;
    memberId?: string;
    amountMinor: number;
    paymentMethod: PaymentMethod;
    paymentDate?: string;
    notes?: string;
    transactionReference?: string;
    idempotencyKey?: string;
    status?: 'SUCCESS' | 'PENDING' | 'FAILED' | string;
  }):
    | {
        ok: true;
        payment: PaymentRecord;
        invoice: InvoiceRecord;
        convertedMembership?: MembershipRecord | null;
        membershipActivated: boolean;
      }
    | { ok: false; error: string } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) return { ok: false, error: 'Gym not found.' };

    if (params.actorUser.role === 'GYM_STAFF') {
      const liveUser = this.users.find(
        (u) => u.id === params.actorUser.id && u.active
      );
      const liveStaff = liveUser
        ? this.staff.find(
            (s) =>
              s.id === liveUser.staffId &&
              s.gymId === params.gymId &&
              s.status === 'ACTIVE'
          )
        : null;
      if (
        !liveUser ||
        !liveStaff ||
        !liveStaff.permissions.includes('payments.create')
      ) {
        return {
          ok: false,
          error:
            'Missing required permission (Record payments) to record member payments.',
        };
      }
    }

    let invoice = params.invoiceId
      ? this.invoices.find(
          (i) => i.id === params.invoiceId && i.gymId === gym.id
        )
      : undefined;

    if (!invoice && params.memberId) {
      const openForMember = this.invoices
        .filter(
          (i) =>
            i.gymId === gym.id &&
            i.memberId === params.memberId &&
            !i.voided &&
            i.status !== 'VOID' &&
            i.balanceDueMinor > 0
        )
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      invoice = openForMember[0];
    }

    if (!invoice) {
      return {
        ok: false,
        error: params.memberId
          ? 'No open unpaid invoice found for this member.'
          : 'Invoice not found.',
      };
    }

    const now = new Date();
    const todayIso = getGymLocalDateIso(now, gym.settings.timezone);
    let paymentDate = todayIso;
    if (typeof params.paymentDate === 'string' && params.paymentDate.trim()) {
      const candidate = params.paymentDate.trim();
      if (!isValidIsoDate(candidate)) {
        return { ok: false, error: 'Invalid payment date format. Expected YYYY-MM-DD.' };
      }
      if (candidate > todayIso) {
        return { ok: false, error: 'Payment date cannot be in the future.' };
      }
      paymentDate = candidate;
    }

    const idempotencyKey =
      params.idempotencyKey?.trim() ||
      `pay-${invoice.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const validation = validatePaymentAllocation({
      invoice,
      amountMinor: params.amountMinor,
      gymId: gym.id,
      memberId: invoice.memberId,
      idempotencyKey,
      existingPayments: this.payments,
    });
    if (!validation.valid) {
      return { ok: false, error: validation.error ?? 'Invalid payment.' };
    }

    const parsedStatus = parseStrictPaymentStatus(params.status, 'SUCCESS');
    if (!parsedStatus.ok) {
      return { ok: false, error: parsedStatus.error };
    }
    const status = parsedStatus.value;
    const cleanNotes =
      typeof params.notes === 'string' ? params.notes.trim().slice(0, 240) : '';

    const payment: PaymentRecord = {
      id: this.nextId('pay'),
      idempotencyKey,
      receiptNumber: this.generateNextReceiptNumber(gym.id, now),
      gymId: gym.id,
      memberId: invoice.memberId,
      membershipId: invoice.membershipId,
      invoiceId: invoice.id,
      saleCategory: invoice.saleCategory,
      amountMinor: params.amountMinor,
      refundAmountMinor: 0,
      currency: gym.settings.currency,
      paymentMethod: params.paymentMethod,
      transactionReference:
        params.transactionReference?.trim() || `TXN-${Date.now().toString().slice(-6)}`,
      status,
      paymentDate,
      notes: cleanNotes || undefined,
      createdAt: now.toISOString(),
      createdBy: params.actorUser.name,
      refundHistory: [],
    };

    this.payments.unshift(payment);

    let convertedMembership: MembershipRecord | null = null;
    let membershipActivated = false;

    if (status === 'SUCCESS') {
      const newPaid = Math.min(
        invoice.totalMinor,
        invoice.amountPaidMinor + params.amountMinor
      );
      const recomputed = calculateInvoiceFinancials({
        items: invoice.items,
        discountMinor: invoice.discountMinor,
        taxRatePercent: invoice.taxRatePercent,
        amountPaidMinor: newPaid,
        voided: invoice.voided,
        dueDateIso: invoice.dueDate,
        gymLocalTodayIso: todayIso,
      });
      invoice.amountPaidMinor = recomputed.amountPaidMinor;
      invoice.balanceDueMinor = recomputed.balanceDueMinor;
      invoice.status = recomputed.status;

      const member = this.members.find((m) => m.id === invoice.memberId);

      // Supersede any stale PENDING payment entries once this invoice is fully settled
      if (invoice.status === 'PAID' && invoice.balanceDueMinor === 0) {
        for (const existingPay of this.payments) {
          if (
            existingPay.id !== payment.id &&
            existingPay.gymId === gym.id &&
            existingPay.invoiceId === invoice.id &&
            existingPay.status === 'PENDING'
          ) {
            existingPay.status = 'CANCELLED';
            existingPay.notes = existingPay.notes
              ? `${existingPay.notes} · Superseded by verified payment ${payment.receiptNumber}`
              : `Superseded by verified payment ${payment.receiptNumber}`;
          }
        }
      }

      // Complete deferred Trial -> Paid membership transition ONLY when verified payments
      // have fully settled the invoice (balanceDueMinor === 0).
      if (
        invoice.status === 'PAID' &&
        invoice.balanceDueMinor === 0 &&
        invoice.pendingConversion &&
        member &&
        member.accountStatus !== 'ARCHIVED'
      ) {
        const conv = invoice.pendingConversion;
        const paidStartDate = paymentDate;
        const paidEndDate = calculateMembershipEndDate(
          paidStartDate,
          conv.durationType,
          conv.durationValue
        );
        const newMembershipId = this.nextId('ms');
        const paidMembership: MembershipRecord = {
          id: newMembershipId,
          gymId: gym.id,
          memberId: member.id,
          planId: conv.planId,
          planName: conv.planName,
          startDate: paidStartDate,
          originalEndDate: paidEndDate,
          endDate: paidEndDate,
          activationDate: paidStartDate,
          createdDate: todayIso,
          renewalOfMembershipId: conv.trialMembershipId,
          cancelledAt: null,
          suspended: false,
          isTrial: false,
          trialDays: null,
          paymentActivationStatus: 'ACTIVATED',
          freezes: [],
          statusEvents: [
            {
              dateIso: todayIso,
              status: paidStartDate > todayIso ? 'PENDING' : 'ACTIVE',
              note: `Converted from Trial to Paid (${conv.planName}) after verified payment settlement`,
            },
          ],
        };

        // Preserve historical trial membership record and original trial endDate intact
        const trialRecord = this.memberships.find(
          (m) => m.id === conv.trialMembershipId && m.memberId === member.id
        );
        if (trialRecord) {
          trialRecord.statusEvents.push({
            dateIso: todayIso,
            status: 'ACTIVE',
            note: `Completed trial transition to Paid plan ${conv.planName} (${paidStartDate} to ${paidEndDate})`,
          });
        }

        this.memberships.unshift(paidMembership);
        member.currentMembershipId = newMembershipId;
        if (member.accountStatus === 'INACTIVE') {
          member.accountStatus = 'ACTIVE';
        }
        invoice.membershipId = newMembershipId;
        invoice.pendingConversion = null;
        payment.membershipId = newMembershipId;

        // Back-link earlier verified partial payments on this invoice to the activated membership
        for (const invPay of this.payments) {
          if (
            invPay.invoiceId === invoice.id &&
            invPay.status === 'SUCCESS' &&
            !invPay.membershipId
          ) {
            invPay.membershipId = newMembershipId;
          }
        }

        convertedMembership = paidMembership;
        membershipActivated = true;

        this.addNotification({
          dedupeKey: `trial-convert:${newMembershipId}`,
          gymId: gym.id,
          recipientRole: 'MEMBER',
          recipientUserId: member.userId,
          memberId: member.id,
          category: 'MEMBERSHIP_RENEWED',
          title: 'Paid Membership Activated',
          message: `Your ${conv.planName} membership is now active from ${paidStartDate} to ${paidEndDate}.`,
        });
        this.addAuditLog({
          scope: 'GYM',
          gymId: gym.id,
          actorUserId: params.actorUser.id,
          actorName: params.actorUser.name,
          actorRole: params.actorUser.role,
          action: 'TRIAL_CONVERTED_TO_PAID',
          targetType: 'MEMBERSHIP',
          targetId: newMembershipId,
          details: `Converted trial member ${member.memberCode} to Paid plan ${conv.planName} (${paidStartDate} to ${paidEndDate}) via invoice ${invoice.invoiceNumber}`,
        });
      }

      // Activate linked Pending Payment membership once verified payment satisfies gym policy
      if (!convertedMembership && invoice.membershipId) {
        const linkedMembership = this.memberships.find(
          (m) => m.id === invoice.membershipId && m.gymId === gym.id
        );
        if (linkedMembership && !linkedMembership.isTrial) {
          const prevActivation =
            linkedMembership.paymentActivationStatus ?? 'PENDING_PAYMENT';
          const nextActivation = this.evaluateMembershipPaymentActivationForGym(
            gym.id,
            linkedMembership,
            todayIso
          );
          linkedMembership.paymentActivationStatus = nextActivation.state;
          if (nextActivation.state === 'ACTIVATED') {
            membershipActivated = true;
          }
          if (
            prevActivation === 'PENDING_PAYMENT' &&
            nextActivation.state === 'ACTIVATED'
          ) {
            linkedMembership.statusEvents.push({
              dateIso: todayIso,
              status:
                linkedMembership.startDate > todayIso ? 'PENDING' : 'ACTIVE',
              note:
                nextActivation.reason === 'PARTIAL_POLICY_ALLOWED'
                  ? `Activated after verified partial payment (${payment.receiptNumber}) per gym partial-payment policy`
                  : `Activated after verified payment settlement (${payment.receiptNumber})`,
            });
            if (member && member.accountStatus === 'INACTIVE') {
              member.accountStatus = 'ACTIVE';
            }
            if (member) {
              const resolvedCurrent = this.getMemberCurrentMembership(
                member.id,
                todayIso
              );
              if (resolvedCurrent?.id === linkedMembership.id) {
                member.currentMembershipId = linkedMembership.id;
              }
            }
            this.addNotification({
              dedupeKey: `ms-activate:${linkedMembership.id}:${payment.id}`,
              gymId: gym.id,
              recipientRole: 'MEMBER',
              recipientUserId: member?.userId ?? null,
              memberId: invoice.memberId,
              category: 'MEMBERSHIP_RENEWED',
              title: 'Membership Activated',
              message: `Your ${linkedMembership.planName} membership is now active after verified payment ${payment.receiptNumber}.`,
            });
            this.addAuditLog({
              scope: 'GYM',
              gymId: gym.id,
              actorUserId: params.actorUser.id,
              actorName: params.actorUser.name,
              actorRole: params.actorUser.role,
              action: 'MEMBERSHIP_ACTIVATED_BY_PAYMENT',
              targetType: 'MEMBERSHIP',
              targetId: linkedMembership.id,
              details: `Activated ${member?.memberCode ?? invoice.memberId} (${nextActivation.reason}) via verified receipt ${payment.receiptNumber}`,
            });
          }
        }
      }

      this.addNotification({
        dedupeKey: `pay-ok:${payment.id}`,
        gymId: gym.id,
        recipientRole: 'MEMBER',
        recipientUserId: member?.userId ?? null,
        memberId: invoice.memberId,
        category: 'PAYMENT_RECEIVED',
        title: 'Payment Receipt Issued',
        message: `Receipt ${payment.receiptNumber} recorded for invoice ${invoice.invoiceNumber}.`,
      });
    } else if (status === 'FAILED') {
      const member = this.members.find((m) => m.id === invoice.memberId);
      this.addNotification({
        dedupeKey: `pay-fail:${payment.id}`,
        gymId: gym.id,
        recipientRole: 'MEMBER',
        recipientUserId: member?.userId ?? null,
        memberId: invoice.memberId,
        category: 'PAYMENT_FAILED',
        title: 'Payment Failed',
        message: `Payment attempt for invoice ${invoice.invoiceNumber} did not succeed.`,
      });
    }

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actorUser.id,
      actorName: params.actorUser.name,
      actorRole: params.actorUser.role,
      action: `PAYMENT_${status}`,
      targetType: 'PAYMENT',
      targetId: payment.id,
      details: `${payment.receiptNumber} (${params.paymentMethod}) minor=${params.amountMinor} for ${invoice.invoiceNumber}`,
    });

    return { ok: true, payment, invoice, convertedMembership, membershipActivated };
  }

  /**
   * Processes a controlled full or partial refund without altering original payment amount.
   */
  refundPaymentTx(params: {
    actorUser: AuthSessionUser;
    gymId: string;
    paymentId: string;
    refundAmountMinor: number;
    reason: string;
    idempotencyKey?: string;
  }):
    | {
        ok: true;
        payment: PaymentRecord;
        invoice: InvoiceRecord | null;
        idempotentReplay?: boolean;
        membershipActivationReverted?: boolean;
      }
    | { ok: false; error: string } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) return { ok: false, error: 'Gym not found.' };
    const payment = this.payments.find(
      (p) => p.id === params.paymentId && p.gymId === gym.id
    );
    if (!payment) return { ok: false, error: 'Payment not found.' };

    const cleanIdemKey = params.idempotencyKey?.trim();
    if (
      cleanIdemKey &&
      payment.refundHistory.some((r) => r.idempotencyKey === cleanIdemKey)
    ) {
      const existingInvoice =
        this.invoices.find((i) => i.id === payment.invoiceId) ?? null;
      return {
        ok: true,
        payment,
        invoice: existingInvoice,
        idempotentReplay: true,
        membershipActivationReverted: false,
      };
    }

    if (
      payment.status !== 'SUCCESS' &&
      payment.status !== 'PARTIALLY_REFUNDED'
    ) {
      return {
        ok: false,
        error: 'Only successful payments can be refunded.',
      };
    }

    const remainingRefundable = payment.amountMinor - payment.refundAmountMinor;
    if (
      !Number.isInteger(params.refundAmountMinor) ||
      params.refundAmountMinor <= 0 ||
      params.refundAmountMinor > remainingRefundable
    ) {
      return {
        ok: false,
        error: 'Refund amount must be between 1 and the remaining paid amount.',
      };
    }

    const todayIso = getGymLocalDateIso(new Date(), gym.settings.timezone);
    payment.refundAmountMinor += params.refundAmountMinor;
    payment.status =
      payment.refundAmountMinor >= payment.amountMinor
        ? 'REFUNDED'
        : 'PARTIALLY_REFUNDED';
    payment.refundHistory.push({
      id: this.nextId('ref'),
      amountMinor: params.refundAmountMinor,
      reason: params.reason.trim() || 'Refund processed',
      refundDate: todayIso,
      processedBy: params.actorUser.name,
      ...(cleanIdemKey ? { idempotencyKey: cleanIdemKey } : {}),
    });

    const invoice =
      this.invoices.find((i) => i.id === payment.invoiceId) ?? null;
    let membershipActivationReverted = false;
    if (invoice && !invoice.voided) {
      const updatedPaid = Math.max(
        0,
        invoice.amountPaidMinor - params.refundAmountMinor
      );
      const recomputed = calculateInvoiceFinancials({
        items: invoice.items,
        discountMinor: invoice.discountMinor,
        taxRatePercent: invoice.taxRatePercent,
        amountPaidMinor: updatedPaid,
        voided: invoice.voided,
        dueDateIso: invoice.dueDate,
        gymLocalTodayIso: todayIso,
      });
      invoice.amountPaidMinor = recomputed.amountPaidMinor;
      invoice.balanceDueMinor = recomputed.balanceDueMinor;
      invoice.status = recomputed.status;

      // Re-evaluate linked membership payment activation status so payment, invoice,
      // refund, and membership activation never disagree after a refund.
      if (invoice.membershipId) {
        const linkedMembership = this.memberships.find(
          (m) => m.id === invoice.membershipId && m.gymId === gym.id
        );
        if (linkedMembership && !linkedMembership.isTrial) {
          const prevState = linkedMembership.paymentActivationStatus ?? 'ACTIVATED';
          const evaluated = this.evaluateMembershipPaymentActivationForGym(
            gym.id,
            linkedMembership,
            todayIso
          );
          if (prevState === 'ACTIVATED' && evaluated.state === 'PENDING_PAYMENT') {
            linkedMembership.paymentActivationStatus = 'PENDING_PAYMENT';
            linkedMembership.statusEvents.push({
              dateIso: todayIso,
              status: 'PENDING',
              note: `Reverted to Pending Payment after refund of ${payment.receiptNumber} (${params.reason.trim() || 'Refund processed'})`,
            });
            membershipActivationReverted = true;
            this.addAuditLog({
              scope: 'GYM',
              gymId: gym.id,
              actorUserId: params.actorUser.id,
              actorName: params.actorUser.name,
              actorRole: params.actorUser.role,
              action: 'MEMBERSHIP_ACTIVATION_REVERTED_BY_REFUND',
              targetType: 'MEMBERSHIP',
              targetId: linkedMembership.id,
              details: `Reverted membership ${linkedMembership.id} to PENDING_PAYMENT after refund on ${payment.receiptNumber} (invoice ${invoice.invoiceNumber} paid=${invoice.amountPaidMinor}, due=${invoice.balanceDueMinor})`,
            });
          }
        }
      }
    }

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actorUser.id,
      actorName: params.actorUser.name,
      actorRole: params.actorUser.role,
      action: 'PAYMENT_REFUNDED',
      targetType: 'PAYMENT',
      targetId: payment.id,
      details: `Refunded minor=${params.refundAmountMinor} (${params.reason || 'Requested'})`,
    });

    return { ok: true, payment, invoice, membershipActivationReverted };
  }

  /**
   * Idempotent automated expiration sweep for one gym or all active gyms.
   * Running twice on the same day creates zero duplicate notifications.
   */
  runExpirationAutomation(
    actorUser: AuthSessionUser,
    targetGymId?: string,
    now: Date = new Date()
  ): {
    gymsProcessed: number;
    notificationsCreated: number;
    expiring7Days: number;
    expiring15Days: number;
    expiring30Days: number;
    expiredCount: number;
  } {
    const gymsToProcess = targetGymId
      ? this.gyms.filter((g) => g.id === targetGymId)
      : this.gyms.filter((g) => this.getTenantAccessStatus(g.id, now).allowed);

    let notificationsCreated = 0;
    let expiring7Days = 0;
    let expiring15Days = 0;
    let expiring30Days = 0;
    let expiredCount = 0;

    for (const gym of gymsToProcess) {
      const todayIso = getGymLocalDateIso(now, gym.settings.timezone);
      const gymMemberships = this.memberships.filter((m) => m.gymId === gym.id);
      const buckets = classifyMembershipExpirations(gymMemberships, todayIso, true);

      expiring7Days += buckets.expiringIn7Days.length;
      expiring15Days += buckets.expiringIn15Days.length;
      expiring30Days += buckets.expiringIn30Days.length;
      expiredCount += buckets.expired.length;

      for (const ms of buckets.expiringIn7Days) {
        const member = this.members.find((m) => m.id === ms.memberId);
        if (!member || member.accountStatus === 'ARCHIVED') continue;
        const created = this.addNotification({
          dedupeKey: `exp7:${ms.id}:${todayIso}`,
          gymId: gym.id,
          recipientRole: 'MEMBER',
          recipientUserId: member.userId,
          memberId: member.id,
          category: 'MEMBERSHIP_EXPIRING',
          title: 'Membership Expiring Soon',
          message: `Your ${ms.planName} membership expires on ${ms.endDate}. Renew early to avoid interruption.`,
        });
        if (created) notificationsCreated += 1;
      }

      for (const ms of buckets.expired) {
        const member = this.members.find((m) => m.id === ms.memberId);
        if (!member || member.accountStatus === 'ARCHIVED') continue;
        const created = this.addNotification({
          dedupeKey: `expired:${ms.id}`,
          gymId: gym.id,
          recipientRole: 'MEMBER',
          recipientUserId: member.userId,
          memberId: member.id,
          category: 'MEMBERSHIP_EXPIRED',
          title: 'Membership Expired',
          message: `Your ${ms.planName} membership expired on ${ms.endDate}.`,
        });
        if (created) notificationsCreated += 1;
      }

      this.addAuditLog({
        scope: 'GYM',
        gymId: gym.id,
        actorUserId: actorUser.id,
        actorName: actorUser.name,
        actorRole: actorUser.role,
        action: 'EXPIRATION_AUTOMATION_RUN',
        targetType: 'GYM',
        targetId: gym.id,
        details: `7d=${buckets.expiringIn7Days.length}, 15d=${buckets.expiringIn15Days.length}, 30d=${buckets.expiringIn30Days.length}, expired=${buckets.expired.length}`,
      });
    }

    return {
      gymsProcessed: gymsToProcess.length,
      notificationsCreated,
      expiring7Days,
      expiring15Days,
      expiring30Days,
      expiredCount,
    };
  }

  private seed(now: Date) {
    this.userSessionsRevokedAfterMs.clear();
    this.revokedSessionJtis.clear();
    this.superAdminClaimedPasswordHash = null;
    this.superAdminPasswordUpdatedAt = null;
    this.firestoreHydrated = false;
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const defaultPwHash = hashPassword('GymFlow#2026');

    const defaultSettings = (
      name: string,
      address: string,
      city: string,
      state: string,
      country: string,
      phone: string,
      email: string,
      prefix: string
    ): GymSettings => ({
      gymName: name,
      logoText: name,
      address,
      city,
      state,
      country,
      phone,
      email,
      timezone: DEFAULT_GYM_TIMEZONE,
      currency: 'INR',
      operatingHours: '5:00 AM – 11:00 PM',
      taxRatePercent: 18,
      maxStaffDiscountPercent: 15,
      freezeRequiresApproval: true,
      allowMultipleCheckInsPerDay: false,
      allowPartialPaymentActivation: false,
      minCheckInIntervalMinutes: 120,
      qrMode: 'ROTATING',
      qrTokenTtlSeconds: 60,
      memberIdPrefix: prefix,
      paymentMethods: ['UPI', 'CARD', 'CASH', 'BANK_TRANSFER', 'ONLINE'],
      notificationsEnabled: true,
    });

    // 4 Multi-tenant gyms (2 Active, 1 Suspended, 1 Cancelled for realistic Super Admin metrics)
    this.gyms = [
      {
        id: 'gym-meridian',
        name: 'GymFlow Meridian Club',
        slug: 'meridian-club',
        ownerUserId: 'usr-owner-meridian',
        status: 'ACTIVE',
        createdAtIso: addCalendarDays(todayIso, -160),
        cancelledAtIso: null,
        settings: defaultSettings(
          'GymFlow Meridian Club',
          '420 Indiranagar 100ft Rd, Bengaluru, KA',
          'Bengaluru',
          'Karnataka',
          'India',
          '+91 80 4123 9900',
          'frontdesk@meridian.gymflow.io',
          'GYM'
        ),
      },
      {
        id: 'gym-foundry',
        name: 'GymFlow Foundry Fitness',
        slug: 'foundry-fitness',
        ownerUserId: 'usr-owner-foundry',
        status: 'ACTIVE',
        createdAtIso: addCalendarDays(todayIso, -12),
        cancelledAtIso: null,
        settings: defaultSettings(
          'GymFlow Foundry Fitness',
          '88 Bandra West Linking Rd, Mumbai, MH',
          'Mumbai',
          'Maharashtra',
          'India',
          '+91 22 2640 8821',
          'hello@foundry.gymflow.io',
          'FND'
        ),
      },
      {
        id: 'gym-apex',
        name: 'Apex Iron Collective',
        slug: 'apex-iron',
        ownerUserId: 'usr-owner-apex',
        status: 'SUSPENDED',
        createdAtIso: addCalendarDays(todayIso, -95),
        cancelledAtIso: null,
        settings: defaultSettings(
          'Apex Iron Collective',
          '14 Jubilee Hills Rd 36, Hyderabad, TS',
          'Hyderabad',
          'Telangana',
          'India',
          '+91 40 2355 7710',
          'ops@apexiron.io',
          'APX'
        ),
      },
      {
        id: 'gym-pulse',
        name: 'Pulse Athletics Studio',
        slug: 'pulse-athletics',
        ownerUserId: 'usr-owner-pulse',
        status: 'CANCELLED',
        createdAtIso: addCalendarDays(todayIso, -210),
        cancelledAtIso: addCalendarDays(todayIso, -5),
        settings: defaultSettings(
          'Pulse Athletics Studio',
          '210 Koregaon Park, Pune, MH',
          'Pune',
          'Maharashtra',
          'India',
          '+91 20 2615 4400',
          'admin@pulseathletics.io',
          'PLS'
        ),
      },
    ];

    // Assign human-readable standardized Gym IDs (GF-STATE-001) without altering immutable internal gym.id
    for (const seededGym of this.gyms) {
      if (!seededGym.gymCode) {
        seededGym.gymCode = this.allocateGymCode(seededGym.settings.state);
      }
    }

    // Centrally managed SaaS plans (Starter, Growth, Pro, Enterprise)
    this.saasPlans = createDefaultSaasPlans(now.toISOString());
    this.gymEntitlementOverrides = {};

    // SaaS Subscriptions (separated completely from Gym member revenue)
    this.saasSubscriptions = [
      {
        id: 'sub-meridian',
        gymId: 'gym-meridian',
        planId: 'plan-pro',
        planName: 'GymFlow Scale (Yearly)',
        billingInterval: 'YEARLY',
        priceMinor: 9_600_000, // ₹96,000 / yr -> ₹8,000 MRR
        status: 'ACTIVE',
        startDateIso: addCalendarDays(todayIso, -160),
        endDateIso: addCalendarDays(todayIso, 205),
        gracePeriodDays: DEFAULT_GRACE_PERIOD_DAYS,
        autoRenewAuthorized: false,
      },
      {
        id: 'sub-foundry',
        gymId: 'gym-foundry',
        planId: 'plan-growth',
        planName: 'GymFlow Growth (Quarterly)',
        billingInterval: 'QUARTERLY',
        priceMinor: 1_500_000, // ₹15,000 / qtr -> ₹5,000 MRR
        status: 'ACTIVE',
        startDateIso: addCalendarDays(todayIso, -12),
        endDateIso: addCalendarDays(todayIso, 78),
        gracePeriodDays: DEFAULT_GRACE_PERIOD_DAYS,
        autoRenewAuthorized: false,
      },
      {
        id: 'sub-apex',
        gymId: 'gym-apex',
        planId: 'plan-starter',
        planName: 'GymFlow Starter (Monthly)',
        billingInterval: 'MONTHLY',
        priceMinor: 350_000, // ₹3,500 / mo
        status: 'PAST_DUE',
        startDateIso: addCalendarDays(todayIso, -35),
        endDateIso: addCalendarDays(todayIso, -5),
        gracePeriodDays: DEFAULT_GRACE_PERIOD_DAYS,
        autoRenewAuthorized: false,
      },
      {
        id: 'sub-pulse',
        gymId: 'gym-pulse',
        planId: 'plan-starter',
        planName: 'GymFlow Starter (Monthly)',
        billingInterval: 'MONTHLY',
        priceMinor: 350_000,
        status: 'CANCELLED',
        startDateIso: addCalendarDays(todayIso, -210),
        endDateIso: addCalendarDays(todayIso, -5),
        gracePeriodDays: DEFAULT_GRACE_PERIOD_DAYS,
        autoRenewAuthorized: false,
      },
    ];

    this.saasPayments = [
      {
        id: 'spay-1',
        gymId: 'gym-meridian',
        subscriptionId: 'sub-meridian',
        invoiceId: 'sinv-1',
        category: 'RECURRING',
        amountMinor: 9_600_000,
        refundAmountMinor: 0,
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
        verifiedByName: 'Siddharth Rao',
        paymentDateIso: addCalendarDays(todayIso, -160),
        paymentMethod: 'BANK_TRANSFER',
        transactionReference: 'NEFT-MRD-96000',
        notes: 'Annual Scale subscription settlement',
        recordedByUserId: 'usr-super-admin',
        recordedByName: 'Siddharth Rao',
        recordedByEmail: 'admin@gymflow.io',
      },
      {
        id: 'spay-2',
        gymId: 'gym-meridian',
        subscriptionId: null,
        invoiceId: null,
        category: 'ONE_TIME',
        amountMinor: 1_200_000, // ₹12,000 kiosk hardware onboarding
        refundAmountMinor: 0,
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
        verifiedByName: 'Siddharth Rao',
        paymentDateIso: addCalendarDays(todayIso, -155),
        paymentMethod: 'UPI',
        transactionReference: 'UPI-MRD-KIOSK01',
        notes: 'Front-desk kiosk hardware & setup fee',
        recordedByUserId: 'usr-super-admin',
        recordedByName: 'Siddharth Rao',
        recordedByEmail: 'admin@gymflow.io',
      },
      {
        id: 'spay-3',
        gymId: 'gym-foundry',
        subscriptionId: 'sub-foundry',
        invoiceId: 'sinv-2',
        category: 'RECURRING',
        amountMinor: 1_500_000,
        refundAmountMinor: 0,
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
        verifiedByName: 'Siddharth Rao',
        paymentDateIso: addCalendarDays(todayIso, -12),
        paymentMethod: 'UPI',
        transactionReference: 'UPI-FND-15000',
        notes: 'Quarterly Growth onboarding payment',
        recordedByUserId: 'usr-super-admin',
        recordedByName: 'Siddharth Rao',
        recordedByEmail: 'admin@gymflow.io',
      },
      {
        id: 'spay-4',
        gymId: 'gym-pulse',
        subscriptionId: 'sub-pulse',
        invoiceId: null,
        category: 'RECURRING',
        amountMinor: 350_000,
        refundAmountMinor: 150_000,
        status: 'PARTIALLY_REFUNDED',
        verificationStatus: 'VERIFIED',
        verifiedByName: 'Siddharth Rao',
        paymentDateIso: addCalendarDays(todayIso, -35),
        refundDateIso: addCalendarDays(todayIso, -5),
        paymentMethod: 'CARD',
        transactionReference: 'CARD-PLS-3500',
        notes: 'Prorated cancellation refund issued',
        recordedByUserId: 'usr-super-admin',
        recordedByName: 'Siddharth Rao',
        recordedByEmail: 'admin@gymflow.io',
      },
    ];

    const seedYear = todayIso.slice(0, 4);
    this.saasInvoices = [
      {
        id: 'sinv-1',
        invoiceNumber: `GF-INV-${seedYear}-1001`,
        gymId: 'gym-meridian',
        subscriptionId: 'sub-meridian',
        planId: 'plan-pro',
        planName: 'GymFlow Scale (Yearly)',
        billingInterval: 'YEARLY',
        createdAtIso: addCalendarDays(todayIso, -160),
        billingPeriodStartIso: addCalendarDays(todayIso, -160),
        billingPeriodEndIso: addCalendarDays(todayIso, 205),
        totalMinor: 9_600_000,
        amountPaidMinor: 9_600_000,
        status: 'PAID',
        dueDateIso: addCalendarDays(todayIso, -153),
        paidDateIso: addCalendarDays(todayIso, -160),
      },
      {
        id: 'sinv-2',
        invoiceNumber: `GF-INV-${seedYear}-1002`,
        gymId: 'gym-foundry',
        subscriptionId: 'sub-foundry',
        planId: 'plan-growth',
        planName: 'GymFlow Growth (Quarterly)',
        billingInterval: 'QUARTERLY',
        createdAtIso: addCalendarDays(todayIso, -12),
        billingPeriodStartIso: addCalendarDays(todayIso, -12),
        billingPeriodEndIso: addCalendarDays(todayIso, 78),
        totalMinor: 1_500_000,
        amountPaidMinor: 1_500_000,
        status: 'PAID',
        dueDateIso: addCalendarDays(todayIso, -5),
        paidDateIso: addCalendarDays(todayIso, -12),
      },
      {
        id: 'sinv-3',
        invoiceNumber: `GF-INV-${seedYear}-1003`,
        gymId: 'gym-apex',
        subscriptionId: 'sub-apex',
        planId: 'plan-starter',
        planName: 'GymFlow Starter (Monthly)',
        billingInterval: 'MONTHLY',
        createdAtIso: addCalendarDays(todayIso, -12),
        billingPeriodStartIso: addCalendarDays(todayIso, -35),
        billingPeriodEndIso: addCalendarDays(todayIso, -5),
        totalMinor: 350_000,
        amountPaidMinor: 0,
        status: 'OVERDUE',
        dueDateIso: addCalendarDays(todayIso, -5),
        paidDateIso: null,
      },
    ];
    this.saasInvoiceSeq = 1003;

    // Staff & Users
    this.staff = [
      {
        id: 'stf-meridian-owner',
        userId: 'usr-owner-meridian',
        gymId: 'gym-meridian',
        name: 'Vikram Deshmukh',
        email: 'owner@meridian.gymflow.io',
        phone: '+91 98450 11220',
        roleTitle: 'Owner',
        isOwner: true,
        permissions: [...ALL_STAFF_PERMISSIONS],
        maxDiscountPercent: 100,
        status: 'ACTIVE',
        createdAt: addCalendarDays(todayIso, -160),
      },
      {
        id: 'stf-meridian-reception',
        userId: 'usr-staff-meridian',
        gymId: 'gym-meridian',
        name: 'Ananya Sharma',
        email: 'staff@meridian.gymflow.io',
        phone: '+91 98450 33441',
        roleTitle: 'Receptionist',
        isOwner: false,
        permissions: [...RECEPTIONIST_PERMISSIONS],
        maxDiscountPercent: 10,
        status: 'ACTIVE',
        createdAt: addCalendarDays(todayIso, -90),
      },
      {
        id: 'stf-meridian-manager',
        userId: 'usr-manager-meridian',
        gymId: 'gym-meridian',
        name: 'Kabir Menon',
        email: 'manager@meridian.gymflow.io',
        phone: '+91 98450 77889',
        roleTitle: 'Manager',
        isOwner: false,
        permissions: [...MANAGER_PERMISSIONS],
        maxDiscountPercent: 15,
        status: 'ACTIVE',
        createdAt: addCalendarDays(todayIso, -120),
      },
      {
        id: 'stf-meridian-checkin',
        userId: 'usr-staff-checkin-meridian',
        gymId: 'gym-meridian',
        name: 'Rohan Verma',
        email: 'rohan.desk@meridian.gymflow.io',
        phone: '+91 98450 99881',
        roleTitle: 'Check-In Staff',
        isOwner: false,
        permissions: [...CHECK_IN_ONLY_STAFF_PERMISSIONS],
        maxDiscountPercent: 0,
        status: 'ACTIVE',
        createdAt: addCalendarDays(todayIso, -30),
      },
      {
        id: 'stf-foundry-owner',
        userId: 'usr-owner-foundry',
        gymId: 'gym-foundry',
        name: 'Rhea Kapoor',
        email: 'owner@foundry.gymflow.io',
        phone: '+91 98201 55667',
        roleTitle: 'Owner',
        isOwner: true,
        permissions: [...ALL_STAFF_PERMISSIONS],
        maxDiscountPercent: 100,
        status: 'ACTIVE',
        createdAt: addCalendarDays(todayIso, -12),
      },
      {
        id: 'stf-apex-owner',
        userId: 'usr-owner-apex',
        gymId: 'gym-apex',
        name: 'Arjun Reddy',
        email: 'owner@apexiron.io',
        phone: '+91 98490 44110',
        roleTitle: 'Owner',
        isOwner: true,
        permissions: [...ALL_STAFF_PERMISSIONS],
        maxDiscountPercent: 100,
        status: 'ACTIVE',
        createdAt: addCalendarDays(todayIso, -95),
      },
      {
        id: 'stf-pulse-owner',
        userId: 'usr-owner-pulse',
        gymId: 'gym-pulse',
        name: 'Meera Kulkarni',
        email: 'owner@pulseathletics.io',
        phone: '+91 98230 77880',
        roleTitle: 'Owner',
        isOwner: true,
        permissions: [...ALL_STAFF_PERMISSIONS],
        maxDiscountPercent: 100,
        status: 'INACTIVE',
        createdAt: addCalendarDays(todayIso, -210),
      },
    ];

    this.users = [
      {
        id: 'usr-super-admin',
        email: 'admin@gymflow.io',
        name: 'Siddharth Rao',
        passwordHash: defaultPwHash,
        role: 'SUPER_ADMIN',
        gymId: null,
        memberId: null,
        staffId: null,
        active: true,
        demoKey: 'super-admin',
      },
      {
        id: AUTHORIZED_SUPER_ADMIN_USER_ID,
        email: PRIMARY_SUPER_ADMIN_PROFILE.email,
        name: PRIMARY_SUPER_ADMIN_PROFILE.name,
        phone: getAuthorizedSuperAdminPhone(),
        firebaseUid: AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
        firebaseLinkedAt: null,
        passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
        role: 'SUPER_ADMIN',
        gymId: null,
        memberId: null,
        staffId: null,
        active: true,
      },
      {
        id: 'usr-owner-meridian',
        email: 'owner@meridian.gymflow.io',
        name: 'Vikram Deshmukh',
        phone: '+919845011220',
        firebaseUid: null,
        firebaseLinkedAt: null,
        passwordHash: defaultPwHash,
        role: 'GYM_OWNER',
        gymId: 'gym-meridian',
        memberId: null,
        staffId: 'stf-meridian-owner',
        active: true,
        demoKey: 'owner-meridian',
      },
      {
        id: 'usr-staff-meridian',
        email: 'staff@meridian.gymflow.io',
        name: 'Ananya Sharma',
        phone: '+919845033441',
        firebaseUid: null,
        firebaseLinkedAt: null,
        passwordHash: defaultPwHash,
        role: 'GYM_STAFF',
        gymId: 'gym-meridian',
        memberId: null,
        staffId: 'stf-meridian-reception',
        active: true,
        demoKey: 'staff-meridian',
      },
      {
        id: 'usr-manager-meridian',
        email: 'manager@meridian.gymflow.io',
        name: 'Kabir Menon',
        phone: '+919845077889',
        firebaseUid: null,
        firebaseLinkedAt: null,
        passwordHash: defaultPwHash,
        role: 'GYM_STAFF',
        gymId: 'gym-meridian',
        memberId: null,
        staffId: 'stf-meridian-manager',
        active: true,
      },
      {
        id: 'usr-staff-checkin-meridian',
        email: 'rohan.desk@meridian.gymflow.io',
        name: 'Rohan Verma',
        phone: '+919845099881',
        firebaseUid: null,
        firebaseLinkedAt: null,
        passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
        role: 'GYM_STAFF',
        gymId: 'gym-meridian',
        memberId: null,
        staffId: 'stf-meridian-checkin',
        active: true,
        demoKey: 'staff-meridian-checkin',
      },
      {
        id: 'usr-owner-foundry',
        email: 'owner@foundry.gymflow.io',
        name: 'Rhea Kapoor',
        phone: '+919820155667',
        firebaseUid: null,
        firebaseLinkedAt: null,
        passwordHash: defaultPwHash,
        role: 'GYM_OWNER',
        gymId: 'gym-foundry',
        memberId: null,
        staffId: 'stf-foundry-owner',
        active: true,
        demoKey: 'owner-foundry',
      },
      {
        id: 'usr-owner-apex',
        email: 'owner@apexiron.io',
        name: 'Arjun Reddy',
        phone: '+919849044110',
        firebaseUid: null,
        firebaseLinkedAt: null,
        passwordHash: defaultPwHash,
        role: 'GYM_OWNER',
        gymId: 'gym-apex',
        memberId: null,
        staffId: 'stf-apex-owner',
        active: true,
      },
      {
        id: 'usr-owner-pulse',
        email: 'owner@pulseathletics.io',
        name: 'Meera Kulkarni',
        phone: '+919823077880',
        firebaseUid: null,
        firebaseLinkedAt: null,
        passwordHash: defaultPwHash,
        role: 'GYM_OWNER',
        gymId: 'gym-pulse',
        memberId: null,
        staffId: 'stf-pulse-owner',
        active: true,
      },
      {
        id: 'usr-member-marcus',
        email: 'marcus@meridian.gymflow.io',
        name: 'Marcus Cole',
        phone: '+919845084920',
        firebaseUid: null,
        firebaseLinkedAt: null,
        passwordHash: defaultPwHash,
        role: 'GYM_MEMBER',
        gymId: 'gym-meridian',
        memberId: 'mem-marcus',
        staffId: null,
        active: true,
        demoKey: 'member-marcus',
      },
      {
        id: 'usr-member-priya',
        email: 'priya@foundry.gymflow.io',
        name: 'Priya Nair',
        phone: '+919820231044',
        firebaseUid: null,
        firebaseLinkedAt: null,
        passwordHash: defaultPwHash,
        role: 'GYM_MEMBER',
        gymId: 'gym-foundry',
        memberId: 'mem-priya',
        staffId: null,
        active: true,
        demoKey: 'member-priya',
      },
    ];

    // Kiosks
    this.kiosks = [
      {
        id: 'kiosk-meridian-main',
        gymId: 'gym-meridian',
        name: 'Main Lobby Entrance Kiosk',
        location: 'Ground Floor Turnstile A',
        active: true,
      },
      {
        id: 'kiosk-foundry-main',
        gymId: 'gym-foundry',
        name: 'Foundry Reception Kiosk',
        location: 'Bandra Entrance Desk',
        active: true,
      },
    ];

    // Membership Plans (INR minor units: ₹1 = 100 paise)
    this.plans = [
      {
        id: 'plan-meridian-annual',
        gymId: 'gym-meridian',
        name: 'Performance All-Access',
        description: 'Full annual gym floor, sauna, cold plunge, and priority classes.',
        durationType: 'YEARLY',
        durationValue: 1,
        priceMinor: 2_400_000, // ₹24,000
        discountAllowed: true,
        maxDiscountPercent: 20,
        taxable: true,
        freezeAllowed: true,
        freezeLimitCount: 3,
        maxFreezeDays: 45,
        features: [
          'Unlimited strength & conditioning floor access',
          'Sauna, cold plunge & recovery lounge',
          'Complimentary locker & towel service',
          '2 guest passes per quarter',
        ],
        status: 'ACTIVE',
        createdAt: addCalendarDays(todayIso, -150),
        updatedAt: addCalendarDays(todayIso, -10),
      },
      {
        id: 'plan-meridian-quarterly',
        gymId: 'gym-meridian',
        name: 'Quarterly Strength',
        description: '90-day calendar commitment with locker and group mobility sessions.',
        durationType: 'QUARTERLY',
        durationValue: 1,
        priceMinor: 720_000, // ₹7,200
        discountAllowed: true,
        maxDiscountPercent: 15,
        taxable: true,
        freezeAllowed: true,
        freezeLimitCount: 1,
        maxFreezeDays: 14,
        features: [
          'Unlimited floor access during operating hours',
          'Weekly mobility & turf sessions',
          '14-day travel freeze allowance',
        ],
        status: 'ACTIVE',
        createdAt: addCalendarDays(todayIso, -150),
        updatedAt: addCalendarDays(todayIso, -10),
      },
      {
        id: 'plan-meridian-monthly',
        gymId: 'gym-meridian',
        name: 'Monthly Flex',
        description: 'Flexible calendar-month membership with no long-term lock-in.',
        durationType: 'MONTHLY',
        durationValue: 1,
        priceMinor: 280_000, // ₹2,800
        discountAllowed: true,
        maxDiscountPercent: 10,
        taxable: true,
        freezeAllowed: false,
        freezeLimitCount: 0,
        maxFreezeDays: 0,
        features: ['Full gym floor access', 'Locker & shower amenities'],
        status: 'ACTIVE',
        createdAt: addCalendarDays(todayIso, -150),
        updatedAt: addCalendarDays(todayIso, -10),
      },
      {
        id: 'plan-meridian-trial',
        gymId: 'gym-meridian',
        name: '7-Day Club Trial',
        description: 'Introductory 7-day pass for prospective members.',
        durationType: 'TRIAL',
        durationValue: 7,
        priceMinor: 50_000, // ₹500
        discountAllowed: false,
        maxDiscountPercent: 0,
        taxable: false,
        freezeAllowed: false,
        freezeLimitCount: 0,
        maxFreezeDays: 0,
        features: ['7 consecutive days of club access', '1 onboarding assessment'],
        status: 'ACTIVE',
        createdAt: addCalendarDays(todayIso, -120),
        updatedAt: addCalendarDays(todayIso, -10),
      },
      {
        id: 'plan-foundry-monthly',
        gymId: 'gym-foundry',
        name: 'Foundry Monthly Pro',
        description: '24/7 Bandra club access and Olympic lifting platforms.',
        durationType: 'MONTHLY',
        durationValue: 1,
        priceMinor: 350_000, // ₹3,500
        discountAllowed: true,
        maxDiscountPercent: 15,
        taxable: true,
        freezeAllowed: true,
        freezeLimitCount: 1,
        maxFreezeDays: 7,
        features: ['24/7 club entry', 'Lifting platforms & conditioning turf'],
        status: 'ACTIVE',
        createdAt: addCalendarDays(todayIso, -12),
        updatedAt: addCalendarDays(todayIso, -12),
      },
    ];

    // Seed Members (Gym Meridian + Gym Foundry isolated)
    this.memberCounters.set('gym-meridian', 6);
    this.memberCounters.set('gym-foundry', 2);
    this.invoiceCounters.set('gym-meridian', 7);
    this.invoiceCounters.set('gym-foundry', 2);
    this.receiptCounters.set('gym-meridian', 6);
    this.receiptCounters.set('gym-foundry', 2);

    this.members = [
      {
        id: 'mem-marcus',
        memberCode: 'GYM-2026-000001',
        gymId: 'gym-meridian',
        userId: 'usr-member-marcus',
        name: 'Marcus Cole',
        phone: '+91 98450 84920',
        email: 'marcus@meridian.gymflow.io',
        avatarUrl: MEMBER_AVATAR_URL,
        gender: 'Male',
        dateOfBirth: '1994-04-12',
        emergencyContact: 'Elena Cole · +91 98450 84921',
        dateOfJoining: addCalendarDays(todayIso, -150),
        accountStatus: 'ACTIVE',
        currentMembershipId: 'ms-marcus',
        notes: 'Consistent morning lifter; marathon prep.',
      },
      {
        id: 'mem-aarav',
        memberCode: 'GYM-2026-000002',
        gymId: 'gym-meridian',
        userId: null,
        name: 'Aarav Patel',
        phone: '+91 98451 22310',
        email: 'aarav.patel@example.com',
        avatarUrl: '',
        gender: 'Male',
        dateOfBirth: '1991-09-21',
        emergencyContact: 'Neha Patel · +91 98451 22311',
        dateOfJoining: addCalendarDays(todayIso, -85),
        accountStatus: 'ACTIVE',
        currentMembershipId: 'ms-aarav',
        notes: 'Expiring within 7 days — follow up on renewal.',
      },
      {
        id: 'mem-meera',
        memberCode: 'GYM-2026-000003',
        gymId: 'gym-meridian',
        userId: null,
        name: 'Meera Krishnan',
        phone: '+91 98452 71045',
        email: 'meera.k@example.com',
        avatarUrl: '',
        gender: 'Female',
        dateOfBirth: '1996-11-03',
        emergencyContact: 'Raghav Krishnan · +91 98452 71046',
        dateOfJoining: addCalendarDays(todayIso, -40),
        accountStatus: 'ACTIVE',
        currentMembershipId: 'ms-meera',
        notes: 'Currently frozen for international travel.',
      },
      {
        id: 'mem-dev',
        memberCode: 'GYM-2026-000004',
        gymId: 'gym-meridian',
        userId: null,
        name: 'Devansh Joshi',
        phone: '+91 98453 49012',
        email: 'devansh.j@example.com',
        avatarUrl: '',
        gender: 'Male',
        dateOfBirth: '1989-02-17',
        emergencyContact: 'Sonal Joshi · +91 98453 49013',
        dateOfJoining: addCalendarDays(todayIso, -10),
        accountStatus: 'ACTIVE',
        currentMembershipId: 'ms-dev',
        notes: 'New member this month; partial invoice balance remaining.',
      },
      {
        id: 'mem-tara',
        memberCode: 'GYM-2026-000005',
        gymId: 'gym-meridian',
        userId: null,
        name: 'Tara Sundaram',
        phone: '+91 98454 66109',
        email: 'tara.s@example.com',
        avatarUrl: '',
        gender: 'Female',
        dateOfBirth: '1993-07-30',
        emergencyContact: '',
        dateOfJoining: addCalendarDays(todayIso, -65),
        accountStatus: 'INACTIVE',
        currentMembershipId: 'ms-tara',
        notes: 'Membership expired last week.',
      },
      {
        id: 'mem-kiran',
        memberCode: 'GYM-2026-000006',
        gymId: 'gym-meridian',
        userId: null,
        name: 'Kiran Rao',
        phone: '+91 98455 88321',
        email: 'kiran.rao@example.com',
        avatarUrl: '',
        gender: 'Male',
        dateOfBirth: '1997-01-08',
        emergencyContact: '',
        dateOfJoining: addCalendarDays(todayIso, -4),
        accountStatus: 'ACTIVE',
        currentMembershipId: 'ms-kiran',
        notes: 'Signed up this week; has not checked in yet.',
      },
      // Isolated Tenant B (Foundry Fitness)
      {
        id: 'mem-priya',
        memberCode: 'FND-2026-000001',
        gymId: 'gym-foundry',
        userId: 'usr-member-priya',
        name: 'Priya Nair',
        phone: '+91 98202 31044',
        email: 'priya@foundry.gymflow.io',
        avatarUrl: '',
        gender: 'Female',
        dateOfBirth: '1995-08-19',
        emergencyContact: '',
        dateOfJoining: addCalendarDays(todayIso, -10),
        accountStatus: 'ACTIVE',
        currentMembershipId: 'ms-priya',
        notes: 'Foundry founding member.',
      },
      {
        id: 'mem-rohan',
        memberCode: 'FND-2026-000002',
        gymId: 'gym-foundry',
        userId: null,
        name: 'Rohan Verma',
        phone: '+91 98203 90011',
        email: 'rohan.v@example.com',
        avatarUrl: '',
        gender: 'Male',
        dateOfBirth: '1992-12-05',
        emergencyContact: '',
        dateOfJoining: addCalendarDays(todayIso, -6),
        accountStatus: 'ACTIVE',
        currentMembershipId: 'ms-rohan',
        notes: 'Foundry evening lifter.',
      },
    ];

    // Memberships
    this.memberships = [
      {
        id: 'ms-marcus',
        gymId: 'gym-meridian',
        memberId: 'mem-marcus',
        planId: 'plan-meridian-annual',
        planName: 'Performance All-Access',
        startDate: addCalendarDays(todayIso, -150),
        originalEndDate: addCalendarDays(todayIso, 215),
        endDate: addCalendarDays(todayIso, 215),
        activationDate: addCalendarDays(todayIso, -150),
        createdDate: addCalendarDays(todayIso, -150),
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        freezes: [],
        statusEvents: [
          {
            dateIso: addCalendarDays(todayIso, -150),
            status: 'ACTIVE',
            note: 'Annual plan activated',
          },
        ],
      },
      {
        id: 'ms-aarav',
        gymId: 'gym-meridian',
        memberId: 'mem-aarav',
        planId: 'plan-meridian-quarterly',
        planName: 'Quarterly Strength',
        startDate: addCalendarDays(todayIso, -85),
        originalEndDate: addCalendarDays(todayIso, 5),
        endDate: addCalendarDays(todayIso, 5),
        activationDate: addCalendarDays(todayIso, -85),
        createdDate: addCalendarDays(todayIso, -85),
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        freezes: [],
        statusEvents: [
          {
            dateIso: addCalendarDays(todayIso, -85),
            status: 'ACTIVE',
            note: 'Quarterly plan activated',
          },
        ],
      },
      {
        id: 'ms-meera',
        gymId: 'gym-meridian',
        memberId: 'mem-meera',
        planId: 'plan-meridian-quarterly',
        planName: 'Quarterly Strength',
        startDate: addCalendarDays(todayIso, -40),
        originalEndDate: addCalendarDays(todayIso, 50),
        endDate: addCalendarDays(todayIso, 60),
        activationDate: addCalendarDays(todayIso, -40),
        createdDate: addCalendarDays(todayIso, -40),
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        freezes: [
          {
            id: 'frz-meera-1',
            freezeStartDate: addCalendarDays(todayIso, -3),
            freezeEndDate: addCalendarDays(todayIso, 6),
            freezeDays: 10,
            reason: 'Business travel',
            approvedBy: 'Vikram Deshmukh',
            status: 'ACTIVE',
            createdAt: addCalendarDays(todayIso, -4),
          },
        ],
        statusEvents: [
          {
            dateIso: addCalendarDays(todayIso, -3),
            status: 'FROZEN',
            note: '10-day travel freeze approved',
          },
        ],
      },
      {
        id: 'ms-dev',
        gymId: 'gym-meridian',
        memberId: 'mem-dev',
        planId: 'plan-meridian-quarterly',
        planName: 'Quarterly Strength',
        startDate: addCalendarDays(todayIso, -10),
        originalEndDate: addCalendarDays(todayIso, 80),
        endDate: addCalendarDays(todayIso, 80),
        activationDate: addCalendarDays(todayIso, -10),
        createdDate: addCalendarDays(todayIso, -10),
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        freezes: [],
        statusEvents: [
          {
            dateIso: addCalendarDays(todayIso, -10),
            status: 'ACTIVE',
            note: 'Joined on Quarterly Strength',
          },
        ],
      },
      {
        id: 'ms-tara',
        gymId: 'gym-meridian',
        memberId: 'mem-tara',
        planId: 'plan-meridian-monthly',
        planName: 'Monthly Flex',
        startDate: addCalendarDays(todayIso, -42),
        originalEndDate: addCalendarDays(todayIso, -12),
        endDate: addCalendarDays(todayIso, -12),
        activationDate: addCalendarDays(todayIso, -42),
        createdDate: addCalendarDays(todayIso, -42),
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        freezes: [],
        statusEvents: [
          {
            dateIso: addCalendarDays(todayIso, -42),
            status: 'ACTIVE',
            note: 'Monthly plan started',
          },
        ],
      },
      {
        id: 'ms-kiran',
        gymId: 'gym-meridian',
        memberId: 'mem-kiran',
        planId: 'plan-meridian-monthly',
        planName: 'Monthly Flex',
        startDate: addCalendarDays(todayIso, -4),
        originalEndDate: addCalendarDays(todayIso, 26),
        endDate: addCalendarDays(todayIso, 26),
        activationDate: addCalendarDays(todayIso, -4),
        createdDate: addCalendarDays(todayIso, -4),
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        freezes: [],
        statusEvents: [
          {
            dateIso: addCalendarDays(todayIso, -4),
            status: 'ACTIVE',
            note: 'Monthly flex plan started',
          },
        ],
      },
      // Foundry Tenant B Memberships
      {
        id: 'ms-priya',
        gymId: 'gym-foundry',
        memberId: 'mem-priya',
        planId: 'plan-foundry-monthly',
        planName: 'Foundry Monthly Pro',
        startDate: addCalendarDays(todayIso, -10),
        originalEndDate: addCalendarDays(todayIso, 20),
        endDate: addCalendarDays(todayIso, 20),
        activationDate: addCalendarDays(todayIso, -10),
        createdDate: addCalendarDays(todayIso, -10),
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        freezes: [],
        statusEvents: [
          {
            dateIso: addCalendarDays(todayIso, -10),
            status: 'ACTIVE',
            note: 'Foundry Pro activated',
          },
        ],
      },
      {
        id: 'ms-rohan',
        gymId: 'gym-foundry',
        memberId: 'mem-rohan',
        planId: 'plan-foundry-monthly',
        planName: 'Foundry Monthly Pro',
        startDate: addCalendarDays(todayIso, -6),
        originalEndDate: addCalendarDays(todayIso, 24),
        endDate: addCalendarDays(todayIso, 24),
        activationDate: addCalendarDays(todayIso, -6),
        createdDate: addCalendarDays(todayIso, -6),
        renewalOfMembershipId: null,
        cancelledAt: null,
        suspended: false,
        freezes: [],
        statusEvents: [
          {
            dateIso: addCalendarDays(todayIso, -6),
            status: 'ACTIVE',
            note: 'Foundry Pro activated',
          },
        ],
      },
    ];

    // Invoices & Payments (real minor units with tax 18% GST)
    this.invoices = [
      {
        id: 'inv-marcus-1',
        invoiceNumber: 'INV-2026-00001',
        gymId: 'gym-meridian',
        memberId: 'mem-marcus',
        membershipId: 'ms-marcus',
        saleCategory: 'NEW_MEMBERSHIP',
        invoiceDate: addCalendarDays(todayIso, -150),
        dueDate: addCalendarDays(todayIso, -143),
        items: [
          {
            description: 'Performance All-Access Membership',
            quantity: 1,
            unitPriceMinor: 2_400_000,
            amountMinor: 2_400_000,
          },
        ],
        subtotalMinor: 2_400_000,
        discountType: 'PERCENTAGE',
        discountValue: 10,
        discountMinor: 240_000,
        discountReason: 'Annual Loyalty Discount',
        taxRatePercent: 18,
        taxMinor: 388_800,
        totalMinor: 2_548_800,
        amountPaidMinor: 2_548_800,
        balanceDueMinor: 0,
        status: 'PAID',
        voided: false,
      },
      {
        id: 'inv-dev-1',
        invoiceNumber: 'INV-2026-00004',
        gymId: 'gym-meridian',
        memberId: 'mem-dev',
        membershipId: 'ms-dev',
        saleCategory: 'NEW_MEMBERSHIP',
        invoiceDate: addCalendarDays(todayIso, -10),
        dueDate: addCalendarDays(todayIso, -3),
        items: [
          {
            description: 'Quarterly Strength Membership',
            quantity: 1,
            unitPriceMinor: 720_000,
            amountMinor: 720_000,
          },
        ],
        subtotalMinor: 720_000,
        discountType: 'NONE',
        discountValue: 0,
        discountMinor: 0,
        discountReason: '',
        taxRatePercent: 18,
        taxMinor: 129_600,
        totalMinor: 849_600,
        amountPaidMinor: 500_000,
        balanceDueMinor: 349_600,
        status: 'OVERDUE',
        voided: false,
      },
      {
        id: 'inv-kiran-1',
        invoiceNumber: 'INV-2026-00006',
        gymId: 'gym-meridian',
        memberId: 'mem-kiran',
        membershipId: 'ms-kiran',
        saleCategory: 'NEW_MEMBERSHIP',
        invoiceDate: addCalendarDays(todayIso, -4),
        dueDate: addCalendarDays(todayIso, 3),
        items: [
          {
            description: 'Monthly Flex Membership',
            quantity: 1,
            unitPriceMinor: 280_000,
            amountMinor: 280_000,
          },
        ],
        subtotalMinor: 280_000,
        discountType: 'NONE',
        discountValue: 0,
        discountMinor: 0,
        discountReason: '',
        taxRatePercent: 18,
        taxMinor: 50_400,
        totalMinor: 330_400,
        amountPaidMinor: 330_400,
        balanceDueMinor: 0,
        status: 'PAID',
        voided: false,
      },
      {
        id: 'inv-aarav-ren',
        invoiceNumber: 'INV-2026-00005',
        gymId: 'gym-meridian',
        memberId: 'mem-aarav',
        membershipId: 'ms-aarav',
        saleCategory: 'RENEWAL',
        invoiceDate: addCalendarDays(todayIso, -2),
        dueDate: addCalendarDays(todayIso, 5),
        items: [
          {
            description: 'Quarterly Strength Advance Renewal',
            quantity: 1,
            unitPriceMinor: 720_000,
            amountMinor: 720_000,
          },
        ],
        subtotalMinor: 720_000,
        discountType: 'FIXED',
        discountValue: 50_000,
        discountMinor: 50_000,
        discountReason: 'Early Renewal Offer',
        taxRatePercent: 18,
        taxMinor: 120_600,
        totalMinor: 790_600,
        amountPaidMinor: 790_600,
        balanceDueMinor: 0,
        status: 'PAID',
        voided: false,
      },
      {
        id: 'inv-priya-1',
        invoiceNumber: 'INV-2026-00001',
        gymId: 'gym-foundry',
        memberId: 'mem-priya',
        membershipId: 'ms-priya',
        saleCategory: 'NEW_MEMBERSHIP',
        invoiceDate: addCalendarDays(todayIso, -10),
        dueDate: addCalendarDays(todayIso, -3),
        items: [
          {
            description: 'Foundry Monthly Pro',
            quantity: 1,
            unitPriceMinor: 350_000,
            amountMinor: 350_000,
          },
        ],
        subtotalMinor: 350_000,
        discountType: 'NONE',
        discountValue: 0,
        discountMinor: 0,
        discountReason: '',
        taxRatePercent: 18,
        taxMinor: 63_000,
        totalMinor: 413_000,
        amountPaidMinor: 413_000,
        balanceDueMinor: 0,
        status: 'PAID',
        voided: false,
      },
    ];

    this.payments = [
      {
        id: 'pay-marcus-1',
        idempotencyKey: 'seed-marcus-1',
        receiptNumber: 'RCP-2026-00001',
        gymId: 'gym-meridian',
        memberId: 'mem-marcus',
        membershipId: 'ms-marcus',
        invoiceId: 'inv-marcus-1',
        saleCategory: 'NEW_MEMBERSHIP',
        amountMinor: 2_548_800,
        refundAmountMinor: 0,
        currency: 'INR',
        paymentMethod: 'CARD',
        transactionReference: 'VISA-9012',
        status: 'SUCCESS',
        paymentDate: addCalendarDays(todayIso, -150),
        createdAt: addCalendarDays(todayIso, -150),
        createdBy: 'Vikram Deshmukh',
        refundHistory: [],
      },
      {
        id: 'pay-dev-1',
        idempotencyKey: 'seed-dev-1',
        receiptNumber: 'RCP-2026-00004',
        gymId: 'gym-meridian',
        memberId: 'mem-dev',
        membershipId: 'ms-dev',
        invoiceId: 'inv-dev-1',
        saleCategory: 'NEW_MEMBERSHIP',
        amountMinor: 500_000,
        refundAmountMinor: 0,
        currency: 'INR',
        paymentMethod: 'UPI',
        transactionReference: 'UPI-4481920',
        status: 'SUCCESS',
        paymentDate: addCalendarDays(todayIso, -10),
        createdAt: addCalendarDays(todayIso, -10),
        createdBy: 'Ananya Sharma',
        refundHistory: [],
      },
      {
        id: 'pay-kiran-1',
        idempotencyKey: 'seed-kiran-1',
        receiptNumber: 'RCP-2026-00005',
        gymId: 'gym-meridian',
        memberId: 'mem-kiran',
        membershipId: 'ms-kiran',
        invoiceId: 'inv-kiran-1',
        saleCategory: 'NEW_MEMBERSHIP',
        amountMinor: 330_400,
        refundAmountMinor: 0,
        currency: 'INR',
        paymentMethod: 'UPI',
        transactionReference: 'UPI-7710294',
        status: 'SUCCESS',
        paymentDate: addCalendarDays(todayIso, -4),
        createdAt: addCalendarDays(todayIso, -4),
        createdBy: 'Ananya Sharma',
        refundHistory: [],
      },
      {
        id: 'pay-aarav-1',
        idempotencyKey: 'seed-aarav-1',
        receiptNumber: 'RCP-2026-00006',
        gymId: 'gym-meridian',
        memberId: 'mem-aarav',
        membershipId: 'ms-aarav',
        invoiceId: 'inv-aarav-ren',
        saleCategory: 'RENEWAL',
        amountMinor: 790_600,
        refundAmountMinor: 0,
        currency: 'INR',
        paymentMethod: 'CARD',
        transactionReference: 'MC-3309',
        status: 'SUCCESS',
        paymentDate: addCalendarDays(todayIso, -2),
        createdAt: addCalendarDays(todayIso, -2),
        createdBy: 'Vikram Deshmukh',
        refundHistory: [],
      },
      {
        id: 'pay-failed-demo',
        idempotencyKey: 'seed-failed-1',
        receiptNumber: 'RCP-2026-00007',
        gymId: 'gym-meridian',
        memberId: 'mem-dev',
        membershipId: 'ms-dev',
        invoiceId: 'inv-dev-1',
        saleCategory: 'NEW_MEMBERSHIP',
        amountMinor: 349_600,
        refundAmountMinor: 0,
        currency: 'INR',
        paymentMethod: 'ONLINE',
        transactionReference: 'PG-DECLINED-88',
        status: 'FAILED',
        paymentDate: addCalendarDays(todayIso, -2),
        createdAt: addCalendarDays(todayIso, -2),
        createdBy: 'Online Gateway',
        refundHistory: [],
      },
      {
        id: 'pay-priya-1',
        idempotencyKey: 'seed-priya-1',
        receiptNumber: 'RCP-2026-00001',
        gymId: 'gym-foundry',
        memberId: 'mem-priya',
        membershipId: 'ms-priya',
        invoiceId: 'inv-priya-1',
        saleCategory: 'NEW_MEMBERSHIP',
        amountMinor: 413_000,
        refundAmountMinor: 0,
        currency: 'INR',
        paymentMethod: 'UPI',
        transactionReference: 'UPI-FND-01',
        status: 'SUCCESS',
        paymentDate: addCalendarDays(todayIso, -10),
        createdAt: addCalendarDays(todayIso, -10),
        createdBy: 'Rhea Kapoor',
        refundHistory: [],
      },
    ];

    // Seed Attendance: Marcus has a 4-day streak ending yesterday + earlier month visits (ready to check in today!)
    const marcusOffsets = [
      { daysAgo: 1, hour: 7, time: '7:18 AM' },
      { daysAgo: 2, hour: 7, time: '7:04 AM' },
      { daysAgo: 3, hour: 18, time: '6:12 PM' },
      { daysAgo: 4, hour: 7, time: '7:32 AM' },
      { daysAgo: 6, hour: 8, time: '8:45 AM' },
      { daysAgo: 8, hour: 7, time: '7:11 AM' },
      { daysAgo: 9, hour: 17, time: '5:50 PM' },
      { daysAgo: 11, hour: 7, time: '7:26 AM' },
      { daysAgo: 13, hour: 9, time: '9:15 AM' },
      { daysAgo: 15, hour: 7, time: '7:08 AM' },
    ];

    this.attendance = [
      // Today's gym visitors (not Marcus yet so Marcus can test scanning in!)
      {
        id: 'att-today-aarav',
        gymId: 'gym-meridian',
        memberId: 'mem-aarav',
        memberName: 'Aarav Patel',
        memberCode: 'GYM-2026-000002',
        membershipId: 'ms-aarav',
        checkInDate: todayIso,
        checkInTime: '6:40 AM',
        checkInHour: 6,
        checkOutTime: null,
        method: 'QR_KIOSK',
        kioskId: 'kiosk-meridian-main',
        status: 'SUCCESS',
        note: 'Verified via Main Lobby Entrance Kiosk',
        createdAt: now.toISOString(),
        timestampMs: now.getTime() - 3_600_000,
      },
      {
        id: 'att-today-dev',
        gymId: 'gym-meridian',
        memberId: 'mem-dev',
        memberName: 'Devansh Joshi',
        memberCode: 'GYM-2026-000004',
        membershipId: 'ms-dev',
        checkInDate: todayIso,
        checkInTime: '7:15 AM',
        checkInHour: 7,
        checkOutTime: null,
        method: 'QR_KIOSK',
        kioskId: 'kiosk-meridian-main',
        status: 'SUCCESS',
        note: 'Verified via Main Lobby Entrance Kiosk',
        createdAt: now.toISOString(),
        timestampMs: now.getTime() - 1_800_000,
      },
      ...marcusOffsets.map((o, idx) => {
        const dIso = addCalendarDays(todayIso, -o.daysAgo);
        return {
          id: `att-marcus-${idx}`,
          gymId: 'gym-meridian',
          memberId: 'mem-marcus',
          memberName: 'Marcus Cole',
          memberCode: 'GYM-2026-000001',
          membershipId: 'ms-marcus',
          checkInDate: dIso,
          checkInTime: o.time,
          checkInHour: o.hour,
          checkOutTime: null,
          method: 'QR_KIOSK' as const,
          kioskId: 'kiosk-meridian-main',
          status: 'SUCCESS' as const,
          note: 'Verified via Main Lobby Entrance Kiosk',
          createdAt: dIso,
          timestampMs: now.getTime() - o.daysAgo * 86_400_000,
        };
      }),
      {
        id: 'att-tara-old',
        gymId: 'gym-meridian',
        memberId: 'mem-tara',
        memberName: 'Tara Sundaram',
        memberCode: 'GYM-2026-000005',
        membershipId: 'ms-tara',
        checkInDate: addCalendarDays(todayIso, -18),
        checkInTime: '6:20 PM',
        checkInHour: 18,
        checkOutTime: null,
        method: 'QR_KIOSK',
        kioskId: 'kiosk-meridian-main',
        status: 'SUCCESS',
        note: 'Verified via Main Lobby Entrance Kiosk',
        createdAt: addCalendarDays(todayIso, -18),
        timestampMs: now.getTime() - 18 * 86_400_000,
      },
      // Foundry Tenant B attendance
      {
        id: 'att-priya-today',
        gymId: 'gym-foundry',
        memberId: 'mem-priya',
        memberName: 'Priya Nair',
        memberCode: 'FND-2026-000001',
        membershipId: 'ms-priya',
        checkInDate: todayIso,
        checkInTime: '8:05 AM',
        checkInHour: 8,
        checkOutTime: null,
        method: 'QR_KIOSK',
        kioskId: 'kiosk-foundry-main',
        status: 'SUCCESS',
        note: 'Verified via Foundry Reception Kiosk',
        createdAt: now.toISOString(),
        timestampMs: now.getTime() - 2_400_000,
      },
    ];

    this.announcements = [
      {
        id: 'ann-1',
        gymId: 'gym-meridian',
        title: 'Recovery Lounge Extended Hours',
        body: 'The contrast therapy sauna and cold plunge suite is now open until 10:30 PM on weekdays.',
        publishedAt: addCalendarDays(todayIso, -2),
        authorName: 'Vikram Deshmukh',
      },
      {
        id: 'ann-2',
        gymId: 'gym-meridian',
        title: 'Sunday Mobility Clinic',
        body: 'Join Coach Kabir at 9:00 AM on the turf for a 45-minute hip & shoulder longevity clinic.',
        publishedAt: addCalendarDays(todayIso, -5),
        authorName: 'Kabir Menon',
      },
    ];

    this.notifications = [
      {
        id: 'ntf-seed-1',
        dedupeKey: 'seed-welcome-marcus',
        gymId: 'gym-meridian',
        recipientRole: 'MEMBER',
        recipientUserId: 'usr-member-marcus',
        memberId: 'mem-marcus',
        category: 'ANNOUNCEMENT',
        title: '4-Day Streak Active',
        message: 'Scan the entrance kiosk QR today to lock in day 5 of your active streak.',
        read: false,
        createdAt: now.toISOString(),
      },
      {
        id: 'ntf-seed-2',
        dedupeKey: 'seed-owner-overdue',
        gymId: 'gym-meridian',
        recipientRole: 'OWNER',
        recipientUserId: 'usr-owner-meridian',
        memberId: 'mem-dev',
        category: 'PAYMENT_FAILED',
        title: 'Overdue Invoice Balance',
        message: 'Devansh Joshi has ₹3,496 remaining on INV-2026-00004.',
        read: false,
        createdAt: now.toISOString(),
      },
    ];

    this.auditLogs = [
      {
        id: 'aud-seed-1',
        scope: 'PLATFORM',
        gymId: 'gym-foundry',
        actorUserId: 'usr-super-admin',
        actorName: 'Siddharth Rao',
        actorRole: 'SUPER_ADMIN',
        action: 'GYM_ONBOARDED',
        targetType: 'GYM',
        targetId: 'gym-foundry',
        details: 'Onboarded GymFlow Foundry Fitness on Quarterly plan',
        timestamp: addCalendarDays(todayIso, -12),
      },
      {
        id: 'aud-seed-2',
        scope: 'GYM',
        gymId: 'gym-meridian',
        actorUserId: 'usr-owner-meridian',
        actorName: 'Vikram Deshmukh',
        actorRole: 'GYM_OWNER',
        action: 'MEMBERSHIP_FROZEN',
        targetType: 'MEMBERSHIP',
        targetId: 'ms-meera',
        details: 'Approved 10-day travel freeze for Meera Krishnan',
        timestamp: addCalendarDays(todayIso, -3),
      },
    ];

    // Initialize isolated per-gym WhatsApp configs, prepaid wallets, and backup policies
    this.whatsappConfigs = this.gyms.map((g) =>
      createDefaultWhatsAppConfig(g.id, g.name, g.settings.timezone, now.toISOString())
    );
    this.whatsappWallets = this.gyms.map((g) =>
      createDefaultWhatsAppWallet(g.id, now.toISOString())
    );
    this.whatsappCreditPurchases = [];
    this.whatsappTransactions = [];
    this.whatsappMessageLogs = [];
    this.manualWhatsAppSendIdempotency.clear();
    this.directWhatsAppDrafts = [];
    this.directWhatsAppConfirmIdempotency.clear();
    this.backupPolicies = this.gyms.map((g) =>
      createDefaultBackupPolicy(g.id, now.toISOString())
    );
    this.backupRecords = [];

    // Reconcile existing seeded memberships strictly against verified payment records & gym policy
    this.auditAndReconcileMemberActivations({ now });
  }

  /**
   * Idempotently ensures a single first subscription invoice exists when a
   * tenant's free trial has expired without any successful payment.
   * Never creates duplicate invoices and never mutates historical records.
   */
  ensureExpiredTrialFirstInvoice(
    gymId: string,
    todayIso: string
  ): SaasInvoiceRecord | null {
    const gym = this.gyms.find((g) => g.id === gymId);
    if (!gym || gym.status === 'CANCELLED' || gym.deletionState) return null;

    const sub = this.saasSubscriptions.find((s) => s.gymId === gym.id) ?? null;
    if (!sub || sub.status === 'CANCELLED' || sub.priceMinor <= 0) return null;

    const isTrialTenant = gym.status === 'TRIAL' || sub.status === 'TRIAL';
    if (!isTrialTenant || !isValidIsoDate(sub.endDateIso)) return null;

    const trialDaysRemaining = diffCalendarDays(todayIso, sub.endDateIso);
    if (trialDaysRemaining >= 0) return null;

    // Never create an invoice if a successful payment already exists for this tenant
    const hasSuccessfulPayment = this.saasPayments.some(
      (p) =>
        p.gymId === gym.id &&
        (p.status === 'SUCCESS' ||
          p.status === 'PARTIALLY_REFUNDED' ||
          p.status === 'REFUNDED')
    );
    if (hasSuccessfulPayment) return null;

    // Never create duplicates if any non-void invoice already exists for this tenant
    const existingInvoice = this.saasInvoices.find(
      (inv) => inv.gymId === gym.id && inv.status !== 'VOID'
    );
    if (existingInvoice) return existingInvoice;

    const firstInvoiceId = `sinv-trial-${gym.id}`;
    const existingById = this.saasInvoices.find((inv) => inv.id === firstInvoiceId);
    if (existingById) return existingById;

    // Do not immediately mark the newly generated post-trial invoice as OVERDUE
    // on the day the trial expires: honour the subscription's post-expiry grace period
    // so overdue rules apply only once the due date has genuinely passed.
    const graceDays = Math.max(0, sub.gracePeriodDays ?? DEFAULT_GRACE_PERIOD_DAYS);
    const invoiceDueDateIso = addCalendarDays(sub.endDateIso, graceDays);

    const firstInvoice: SaasInvoiceRecord = {
      id: firstInvoiceId,
      invoiceNumber: this.nextSaasInvoiceNumber(todayIso),
      gymId: gym.id,
      gymCode: gym.gymCode,
      subscriptionId: sub.id,
      planId: sub.planId ?? null,
      planName: sub.planName,
      billingInterval: sub.billingInterval,
      createdAtIso: todayIso,
      createdAt: new Date().toISOString(),
      totalMinor: sub.priceMinor,
      amountPaidMinor: 0,
      status: invoiceDueDateIso < todayIso ? 'OVERDUE' : 'UNPAID',
      dueDateIso: invoiceDueDateIso,
      paidDateIso: null,
    };
    this.saasInvoices.unshift(firstInvoice);
    return firstInvoice;
  }

  /**
   * Idempotently generates a Monthly or Annual SaaS subscription invoice with a full
   * historical snapshot (plan, billing tenure, authoritative fee, unique invoice number).
   * Later plan price updates never mutate this historical invoice.
   */
  generateSaasSubscriptionInvoice(params: {
    gymId: string;
    billingInterval?: BillingInterval;
    dueDateIso?: string;
    idempotencyKey?: string;
    actor: AuthSessionUser;
    now?: Date;
  }):
    | { ok: true; invoice: SaasInvoiceRecord; idempotentReplay: boolean }
    | { ok: false; statusCode: number; error: string } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) {
      return { ok: false, statusCode: 404, error: 'Gym tenant not found.' };
    }
    if (gym.deletionState) {
      return {
        ok: false,
        statusCode: 409,
        error: 'Cannot generate an invoice for a tenant that is being deleted.',
      };
    }
    const sub = this.saasSubscriptions.find((s) => s.gymId === gym.id) ?? null;
    if (!sub) {
      return {
        ok: false,
        statusCode: 400,
        error: 'No subscription exists for this tenant.',
      };
    }
    if (gym.status === 'CANCELLED' || sub.status === 'CANCELLED') {
      return {
        ok: false,
        statusCode: 409,
        error: 'Cannot generate a new subscription invoice for a cancelled tenant.',
      };
    }

    const cleanIdem = (params.idempotencyKey ?? '').trim().slice(0, 128);
    if (cleanIdem) {
      const existingByIdem = this.saasInvoices.find(
        (i) => i.gymId === gym.id && i.idempotencyKey === cleanIdem
      );
      if (existingByIdem) {
        return { ok: true, invoice: existingByIdem, idempotentReplay: true };
      }
    }

    const now = params.now ?? new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const interval: BillingInterval = params.billingInterval ?? sub.billingInterval;
    const plan = findPlanForSubscription(sub, this.saasPlans);
    const override = this.gymEntitlementOverrides[gym.id] ?? null;

    // Use authoritative server pricing from Plans & Features (or Enterprise custom subscription price)
    const computedPlanPrice = getPlanPriceMinor(plan, interval, override);
    const authoritativeAmountMinor =
      plan.isCustomEnterprise && computedPlanPrice <= 0
        ? Math.max(0, Math.round(sub.priceMinor))
        : computedPlanPrice > 0
          ? computedPlanPrice
          : Math.max(0, Math.round(sub.priceMinor));

    if (authoritativeAmountMinor < 100) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Subscription amount must be at least ₹1 to generate an invoice.',
      };
    }

    const dueDateIso =
      params.dueDateIso && isValidIsoDate(params.dueDateIso.trim())
        ? params.dueDateIso.trim()
        : addCalendarDays(todayIso, 7);

    const periodStartIso = todayIso;
    const periodEndIso = computeSubscriptionEndDateIso(periodStartIso, interval, plan);
    const cycleLabel =
      interval === 'YEARLY'
        ? 'Annual'
        : interval === 'MONTHLY'
          ? 'Monthly'
          : interval === 'QUARTERLY'
            ? 'Quarterly'
            : 'Half-Yearly';
    const planSnapshotName = `${plan.name} (${cycleLabel})`;

    const invoice: SaasInvoiceRecord = {
      id: this.nextId('sinv'),
      invoiceNumber: this.nextSaasInvoiceNumber(todayIso),
      gymId: gym.id,
      subscriptionId: sub.id,
      planId: plan.id,
      planName: planSnapshotName,
      billingInterval: interval,
      createdAtIso: todayIso,
      createdAt: now.toISOString(),
      billingPeriodStartIso: periodStartIso,
      billingPeriodEndIso: periodEndIso,
      idempotencyKey: cleanIdem || undefined,
      totalMinor: authoritativeAmountMinor,
      amountPaidMinor: 0,
      status: dueDateIso < todayIso ? 'OVERDUE' : 'UNPAID',
      dueDateIso,
      paidDateIso: null,
    };

    this.saasInvoices.unshift(invoice);

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'SAAS_INVOICE_GENERATED',
      targetType: 'SAAS_INVOICE',
      targetId: invoice.id,
      details: `Generated invoice ${invoice.invoiceNumber} (${planSnapshotName}, ${formatCurrencyMinor(
        invoice.totalMinor,
        'INR'
      )}, due ${dueDateIso}) for ${gym.name}.`,
    });

    return { ok: true, invoice, idempotentReplay: false };
  }

  /**
   * Shared duplicate transaction reference check across SaaS payments and active plan change requests.
   * When scopeGymId is provided (existing tenant Record Payment), matches payments for that tenant;
   * otherwise checks globally across all non-failed/non-cancelled SaaS payments and plan change requests.
   */
  private hasDuplicateSaasTransactionReference(
    rawTxRef: string,
    scopeGymId?: string
  ): boolean {
    const normalized = rawTxRef.trim().toUpperCase();
    if (!normalized) return false;
    if (scopeGymId) {
      return this.saasPayments.some(
        (p) =>
          p.gymId === scopeGymId &&
          p.status !== 'FAILED' &&
          (p.transactionReference ?? '').trim().toUpperCase() === normalized
      );
    }
    const paymentConflict = this.saasPayments.some(
      (p) =>
        p.status !== 'FAILED' &&
        p.status !== 'CANCELLED' &&
        (p.transactionReference ?? '').trim().toUpperCase() === normalized
    );
    if (paymentConflict) return true;
    return this.saasPlanChangeRequests.some(
      (r) =>
        r.status !== 'REJECTED' &&
        r.status !== 'CANCELLED' &&
        ((r.transactionReference ?? '').trim().toUpperCase() === normalized ||
          (r.verifiedTransactionReference ?? '').trim().toUpperCase() === normalized)
    );
  }

  /**
   * Atomically records a manual SaaS platform payment for a gym tenant.
   * Strictly isolated from gym member payments and invoices.
   */
  recordSaasPayment(
    input: RecordSaasPaymentInput & {
      planId?: string | null;
      billingInterval?: BillingInterval | null;
    }
  ):
    | {
        ok: true;
        payment: SaasPaymentRecord;
        invoice: SaasInvoiceRecord;
        subscription: SaasSubscription | null;
        outstandingMinor: number;
        gym: GymRecord;
        autoReactivated: boolean;
      }
    | { ok: false; statusCode: number; error: string } {
    const gym = this.gyms.find((g) => g.id === input.gymId);
    if (!gym) {
      return { ok: false, statusCode: 404, error: 'Gym tenant not found.' };
    }

    const nowForInvoiceCheck = new Date();
    const todayIsoForInvoiceCheck = getGymLocalDateIso(
      nowForInvoiceCheck,
      DEFAULT_GYM_TIMEZONE
    );
    this.ensureExpiredTrialFirstInvoice(gym.id, todayIsoForInvoiceCheck);

    const cleanIdempotencyKey =
      typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
    if (
      cleanIdempotencyKey &&
      this.saasPayments.some((p) => p.idempotencyKey === cleanIdempotencyKey)
    ) {
      return {
        ok: false,
        statusCode: 409,
        error: 'Duplicate payment submission blocked. This payment was already recorded.',
      };
    }

    const cleanTxRef =
      typeof input.transactionReference === 'string'
        ? input.transactionReference.trim()
        : '';
    if (
      cleanTxRef &&
      this.hasDuplicateSaasTransactionReference(cleanTxRef, gym.id)
    ) {
      return {
        ok: false,
        statusCode: 409,
        error: `Duplicate payment reference "${cleanTxRef}" is already recorded for this tenant.`,
      };
    }

    // Locate target open SaaS invoice for this tenant (oldest open invoice if not specified)
    let targetInvoiceIndex = -1;
    if (input.invoiceId) {
      targetInvoiceIndex = this.saasInvoices.findIndex(
        (inv) =>
          inv.id === input.invoiceId &&
          inv.gymId === gym.id &&
          inv.status !== 'VOID' &&
          inv.totalMinor - inv.amountPaidMinor > 0
      );
      if (targetInvoiceIndex === -1) {
        return {
          ok: false,
          statusCode: 400,
          error: 'Specified SaaS invoice is not open for payment.',
        };
      }
    } else {
      const openInvoices = this.saasInvoices
        .map((inv, idx) => ({ inv, idx }))
        .filter(
          ({ inv }) =>
            inv.gymId === gym.id &&
            inv.status !== 'VOID' &&
            inv.totalMinor - inv.amountPaidMinor > 0
        )
        .sort((a, b) => a.inv.dueDateIso.localeCompare(b.inv.dueDateIso));
      if (openInvoices.length > 0) {
        targetInvoiceIndex = openInvoices[0].idx;
      }
    }

    const subIndex = this.saasSubscriptions.findIndex((s) => s.gymId === gym.id);
    const subscription = subIndex >= 0 ? this.saasSubscriptions[subIndex] : null;

    // Resolve optional plan & billing tenure selection authoritatively from backend SaaS plans
    let requestedPlan: SaaSPlanDefinition | null = null;
    if (input.planId) {
      requestedPlan =
        this.saasPlans.find((p) => p.id === input.planId && p.isActive) ?? null;
      if (!requestedPlan) {
        return {
          ok: false,
          statusCode: 400,
          error: 'Selected subscription plan is not available.',
        };
      }
    }
    const effectivePlan =
      requestedPlan ??
      (subscription ? findPlanForSubscription(subscription, this.saasPlans) : null);
    const requestedInterval: BillingInterval | null =
      input.billingInterval === 'MONTHLY' || input.billingInterval === 'YEARLY'
        ? input.billingInterval
        : null;
    const effectiveInterval: BillingInterval =
      requestedInterval ?? subscription?.billingInterval ?? 'MONTHLY';
    const isPlanOrTenureSelectionChange = Boolean(
      effectivePlan &&
        subscription &&
        ((requestedPlan && requestedPlan.id !== subscription.planId) ||
          (requestedInterval && requestedInterval !== subscription.billingInterval))
    );
    const effectiveOverride = this.gymEntitlementOverrides[gym.id] ?? null;
    const authoritativeSelectedPriceMinor = effectivePlan
      ? getPlanPriceMinor(effectivePlan, effectiveInterval, effectiveOverride)
      : (subscription?.priceMinor ?? 0);

    const targetInvoice =
      targetInvoiceIndex >= 0 ? this.saasInvoices[targetInvoiceIndex] : null;

    if (
      isPlanOrTenureSelectionChange &&
      targetInvoice &&
      targetInvoice.amountPaidMinor > 0
    ) {
      return {
        ok: false,
        statusCode: 400,
        error:
          'This tenant has a partially paid open invoice. Settle the remaining balance before switching plan or billing tenure.',
      };
    }

    const openBalanceMinor = targetInvoice
      ? isPlanOrTenureSelectionChange &&
        targetInvoice.amountPaidMinor === 0 &&
        authoritativeSelectedPriceMinor > 0
        ? authoritativeSelectedPriceMinor
        : Math.max(
            0,
            Math.round(targetInvoice.totalMinor - targetInvoice.amountPaidMinor)
          )
      : null;

    const validation = validateSaasPaymentInput(input, openBalanceMinor);
    if (!validation.valid || !validation.normalized) {
      return {
        ok: false,
        statusCode: 400,
        error: validation.error ?? 'Invalid payment details.',
      };
    }

    const now = new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);

    // Server-side 7-day billing window & status eligibility enforcement
    const openInvoicesForGym = this.saasInvoices
      .filter(
        (inv) =>
          inv.gymId === gym.id &&
          inv.status !== 'VOID' &&
          inv.totalMinor - inv.amountPaidMinor > 0
      )
      .sort((a, b) => a.dueDateIso.localeCompare(b.dueDateIso));
    const currentOutstandingMinor = openInvoicesForGym.reduce(
      (sum, inv) => sum + Math.max(0, Math.round(inv.totalMinor - inv.amountPaidMinor)),
      0
    );
    const eligibility = evaluateSaasPaymentEligibility({
      gymStatus: gym.status,
      subscription,
      todayIso,
      outstandingMinor: currentOutstandingMinor,
      earliestOpenInvoiceDueDateIso: openInvoicesForGym[0]?.dueDateIso ?? null,
      hasPartialOpenInvoice: openInvoicesForGym.some((i) => i.amountPaidMinor > 0),
    });

    if (!eligibility.eligible) {
      const eligibilityErrors: Record<typeof eligibility.reason, string> = {
        CANCELLED: 'Payments cannot be recorded for a cancelled subscription.',
        NO_BILLING_RECORD:
          'No active subscription billing record exists for this tenant.',
        SUSPENDED_NOT_ALLOWED:
          'This suspended tenant has no overdue balance eligible for collection.',
        NOT_YET_DUE:
          'Payments can only be recorded within 7 days of the next billing date or when overdue.',
        TRIAL_ACTIVE: '',
        TRIAL_EXPIRED: '',
        OVERDUE: '',
        DUE_TODAY: '',
        DUE_WITHIN_7_DAYS: '',
      };
      return {
        ok: false,
        statusCode: 400,
        error:
          eligibilityErrors[eligibility.reason] ||
          'This tenant is not currently eligible for payment recording.',
      };
    }

    const uniqueSuffix = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
    const paymentId = `spay-${uniqueSuffix}`;
    const newInvoiceId = `sinv-${uniqueSuffix}`;

    const effectiveCycleLabel =
      effectiveInterval === 'YEARLY'
        ? 'Annual'
        : effectiveInterval === 'MONTHLY'
          ? 'Monthly'
          : effectiveInterval === 'QUARTERLY'
            ? 'Quarterly'
            : 'Half-Yearly';
    const effectivePlanDisplayName = effectivePlan
      ? `${effectivePlan.name} (${effectiveCycleLabel})`
      : (subscription?.planName ?? 'SaaS Subscription');

    // Never treat an unverified reference (e.g. unverified UPI ref) as a successful payment:
    // store it as PENDING / PENDING_VERIFICATION without crediting invoice or activating subscription.
    if (input.verificationStatus === 'PENDING_VERIFICATION') {
      const pendingInvoiceTotalMinor =
        isPlanOrTenureSelectionChange && authoritativeSelectedPriceMinor > 0
          ? Math.max(authoritativeSelectedPriceMinor, validation.normalized.amountMinor)
          : subscription && subscription.priceMinor > 0
            ? Math.max(subscription.priceMinor, validation.normalized.amountMinor)
            : validation.normalized.amountMinor;

      const pendingInvoice =
        targetInvoice ??
        ({
          id: newInvoiceId,
          invoiceNumber: this.nextSaasInvoiceNumber(todayIso),
          gymId: gym.id,
          subscriptionId: subscription?.id ?? null,
          planId: effectivePlan?.id ?? subscription?.planId ?? null,
          planName: effectivePlanDisplayName,
          billingInterval: effectiveInterval,
          createdAtIso: todayIso,
          createdAt: now.toISOString(),
          totalMinor: pendingInvoiceTotalMinor,
          amountPaidMinor: 0,
          status:
            subscription && isValidIsoDate(subscription.endDateIso) && subscription.endDateIso < todayIso
              ? 'OVERDUE'
              : 'UNPAID',
          dueDateIso:
            subscription && isValidIsoDate(subscription.endDateIso)
              ? subscription.endDateIso
              : validation.normalized.paymentDateIso,
          paidDateIso: null,
        } satisfies SaasInvoiceRecord);

      if (!targetInvoice) {
        this.saasInvoices.unshift(pendingInvoice);
      }

      const pendingPayment: SaasPaymentRecord = {
        id: paymentId,
        gymId: gym.id,
        subscriptionId: subscription?.id ?? null,
        invoiceId: pendingInvoice.id,
        category: 'RECURRING',
        amountMinor: validation.normalized.amountMinor,
        refundAmountMinor: 0,
        status: 'PENDING',
        verificationStatus: 'PENDING_VERIFICATION',
        verifiedByName: null,
        verifiedAt: null,
        paymentDateIso: validation.normalized.paymentDateIso,
        paymentMethod: validation.normalized.paymentMethod,
        transactionReference: validation.normalized.transactionReference || undefined,
        notes: validation.normalized.notes || undefined,
        recordedByUserId: input.recordedBy.userId,
        recordedByName: input.recordedBy.name,
        recordedByEmail: input.recordedBy.email,
        idempotencyKey: validation.normalized.idempotencyKey || undefined,
        createdAt: now.toISOString(),
        requestedPlanId: isPlanOrTenureSelectionChange ? (effectivePlan?.id ?? null) : null,
        requestedPlanName: isPlanOrTenureSelectionChange ? (effectivePlan?.name ?? null) : null,
        requestedBillingInterval: isPlanOrTenureSelectionChange ? effectiveInterval : null,
      };
      this.saasPayments.unshift(pendingPayment);

      const pendingOutstandingMinor = this.saasInvoices
        .filter((inv) => inv.gymId === gym.id && inv.status !== 'VOID')
        .reduce(
          (sum, inv) => sum + Math.max(0, Math.round(inv.totalMinor - inv.amountPaidMinor)),
          0
        );

      this.addAuditLog({
        scope: 'PLATFORM',
        gymId: gym.id,
        actorUserId: input.recordedBy.userId,
        actorName: input.recordedBy.name,
        actorRole: 'SUPER_ADMIN',
        action: 'SAAS_PAYMENT_PENDING_VERIFICATION',
        targetType: 'SAAS_PAYMENT',
        targetId: pendingPayment.id,
        details: `Logged unverified ${formatSaasPaymentMethodLabel(
          pendingPayment.paymentMethod
        )} payment (${formatCurrencyMinor(pendingPayment.amountMinor, 'INR')}) for ${
          gym.name
        } (${effectivePlanDisplayName}) as PENDING verification. Invoice and subscription remain unchanged until verified.`,
      });

      return {
        ok: true,
        payment: pendingPayment,
        invoice: pendingInvoice,
        subscription,
        outstandingMinor: pendingOutstandingMinor,
        gym,
        autoReactivated: false,
      };
    }

    // Prepare invoice & subscription snapshot for verified settlement without creating duplicate invoices
    const invoiceForTransition: SaasInvoiceRecord | null =
      targetInvoice && isPlanOrTenureSelectionChange && targetInvoice.amountPaidMinor === 0
        ? {
            ...targetInvoice,
            planId: effectivePlan?.id ?? targetInvoice.planId,
            planName: effectivePlanDisplayName,
            billingInterval: effectiveInterval,
            totalMinor:
              authoritativeSelectedPriceMinor > 0
                ? authoritativeSelectedPriceMinor
                : validation.normalized.amountMinor,
          }
        : targetInvoice;

    const subscriptionForTransition: SaasSubscription | null =
      subscription && isPlanOrTenureSelectionChange && effectivePlan
        ? {
            ...subscription,
            planId: effectivePlan.id,
            planName: effectivePlanDisplayName,
            billingInterval: effectiveInterval,
            priceMinor:
              authoritativeSelectedPriceMinor > 0
                ? authoritativeSelectedPriceMinor
                : validation.normalized.amountMinor,
          }
        : subscription;

    const transition = computeSaasPaymentTransition({
      paymentId,
      newInvoiceId,
      newInvoiceNumber: invoiceForTransition ? undefined : this.nextSaasInvoiceNumber(todayIso),
      gymId: gym.id,
      amountMinor: validation.normalized.amountMinor,
      paymentMethod: validation.normalized.paymentMethod,
      paymentDateIso: validation.normalized.paymentDateIso,
      transactionReference: validation.normalized.transactionReference,
      notes: validation.normalized.notes,
      idempotencyKey: validation.normalized.idempotencyKey,
      createdAtIsoTimestamp: now.toISOString(),
      todayIso,
      recordedBy: input.recordedBy,
      targetInvoice: invoiceForTransition,
      subscription: subscriptionForTransition,
    });

    if (isPlanOrTenureSelectionChange && effectivePlan) {
      transition.updatedInvoice.planId = effectivePlan.id;
      transition.updatedInvoice.planName = effectivePlanDisplayName;
      transition.updatedInvoice.billingInterval = effectiveInterval;
      transition.payment.requestedPlanId = effectivePlan.id;
      transition.payment.requestedPlanName = effectivePlan.name;
      transition.payment.requestedBillingInterval = effectiveInterval;
    }
    if (!transition.updatedInvoice.gymCode && gym.gymCode) {
      transition.updatedInvoice.gymCode = gym.gymCode;
    }

    // Apply all SaaS state updates atomically together
    this.saasPayments.unshift(transition.payment);
    if (transition.createdNewInvoice) {
      this.saasInvoices.unshift(transition.updatedInvoice);
    } else if (targetInvoiceIndex >= 0) {
      this.saasInvoices[targetInvoiceIndex] = transition.updatedInvoice;
    }

    // Reconcile any superseded pending payment entries once this invoice is fully settled
    // so Payment Overview never shows stale pending counts for a paid invoice.
    if (transition.updatedInvoice.status === 'PAID') {
      for (const existingPay of this.saasPayments) {
        if (
          existingPay.id !== transition.payment.id &&
          existingPay.gymId === gym.id &&
          existingPay.invoiceId === transition.updatedInvoice.id &&
          (existingPay.status === 'PENDING' ||
            existingPay.verificationStatus === 'PENDING_VERIFICATION')
        ) {
          existingPay.status = 'CANCELLED';
          existingPay.verificationStatus = 'FAILED';
          existingPay.notes = existingPay.notes
            ? `${existingPay.notes} · Superseded by verified settlement ${transition.payment.id}`
            : `Superseded by verified settlement ${transition.payment.id}`;
        }
      }
    }
    if (subIndex >= 0 && transition.updatedSubscription) {
      let nextSub = transition.updatedSubscription;
      if (
        isPlanOrTenureSelectionChange &&
        effectivePlan &&
        transition.updatedInvoice.status === 'PAID'
      ) {
        const origEnd = subscription?.endDateIso ?? '';
        const baseStart =
          subscription &&
          subscription.status === 'ACTIVE' &&
          isValidIsoDate(origEnd) &&
          diffCalendarDays(todayIso, origEnd) >= 0
            ? origEnd
            : todayIso;
        const newEndDateIso = computeSubscriptionEndDateIso(
          baseStart,
          effectiveInterval,
          effectivePlan
        );
        nextSub = {
          ...nextSub,
          planId: effectivePlan.id,
          planName: effectivePlanDisplayName,
          billingInterval: effectiveInterval,
          priceMinor:
            authoritativeSelectedPriceMinor > 0
              ? authoritativeSelectedPriceMinor
              : validation.normalized.amountMinor,
          endDateIso: newEndDateIso,
          scheduledPlanId: null,
          scheduledPlanName: null,
          scheduledBillingInterval: null,
          scheduledChangeDateIso: null,
        };
        transition.updatedInvoice.billingPeriodStartIso = baseStart;
        transition.updatedInvoice.billingPeriodEndIso = newEndDateIso;
        transition.updatedSubscription = nextSub;
      }
      this.saasSubscriptions[subIndex] = nextSub;
    }

    const totalOutstandingMinor = this.saasInvoices
      .filter((inv) => inv.gymId === gym.id && inv.status !== 'VOID')
      .reduce(
        (sum, inv) => sum + Math.max(0, Math.round(inv.totalMinor - inv.amountPaidMinor)),
        0
      );

    // Update billing state FIRST (already applied above), then restore/activate
    // tenant access ONLY once the outstanding balance is cleared and the subscription
    // is ACTIVE and non-expired.
    let autoReactivated = false;
    const previousGymStatus = gym.status;
    if ((gym.status === 'SUSPENDED' || gym.status === 'TRIAL') && !gym.deletionState) {
      const latestSub = subIndex >= 0 ? this.saasSubscriptions[subIndex] : null;
      if (gym.status === 'TRIAL') {
        const subValidAndPaid =
          totalOutstandingMinor === 0 &&
          Boolean(latestSub) &&
          latestSub!.status === 'ACTIVE' &&
          isValidIsoDate(latestSub!.endDateIso) &&
          diffCalendarDays(todayIso, latestSub!.endDateIso) >= 0;
        if (subValidAndPaid) {
          gym.status = 'ACTIVE';
          gym.cancelledAtIso = null;
          autoReactivated = true;
        }
      } else {
        const reactivationCheck = evaluateTenantReactivationEligibility({
          gymStatus: gym.status,
          deletionState: gym.deletionState ?? null,
          subscription: latestSub,
          todayIso,
          outstandingMinor: totalOutstandingMinor,
        });
        if (reactivationCheck.canReactivate) {
          gym.status = 'ACTIVE';
          gym.cancelledAtIso = null;
          autoReactivated = true;
        }
      }
    }

    const refSuffix = transition.payment.transactionReference
      ? ` · Ref ${transition.payment.transactionReference}`
      : '';
    const settlementNote = transition.settledFullInvoice
      ? ' (invoice settled)'
      : ` (${formatCurrencyMinor(transition.remainingInvoiceBalanceMinor, 'INR')} remaining)`;

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: gym.id,
      actorUserId: input.recordedBy.userId,
      actorName: input.recordedBy.name,
      actorRole: 'SUPER_ADMIN',
      action: 'SAAS_PAYMENT_RECORDED',
      targetType: 'SAAS_PAYMENT',
      targetId: transition.payment.id,
      details: `Recorded ${formatCurrencyMinor(transition.payment.amountMinor, 'INR')} via ${formatSaasPaymentMethodLabel(transition.payment.paymentMethod)} for ${gym.name}${refSuffix}${settlementNote}`,
    });

    if (autoReactivated) {
      this.addAuditLog({
        scope: 'PLATFORM',
        gymId: gym.id,
        actorUserId: input.recordedBy.userId,
        actorName: input.recordedBy.name,
        actorRole: 'SUPER_ADMIN',
        action: 'GYM_AUTO_REACTIVATED_ON_PAYMENT',
        targetType: 'GYM',
        targetId: gym.id,
        details:
          previousGymStatus === 'TRIAL'
            ? `Converted ${gym.name} from Trial to ACTIVE after full SaaS payment settlement`
            : `Automatically restored ${gym.name} status to ACTIVE after full SaaS payment settlement`,
      });
    }

    // Settle any pending ₹199 next-billing WhatsApp credit add-ons once SaaS payment is verified
    this.settlePendingWhatsAppBillingAddonsForGym({
      gymId: gym.id,
      saasPaymentId: transition.payment.id,
      saasInvoiceId: transition.updatedInvoice.id,
      actorUserId: input.recordedBy.userId,
      actorName: input.recordedBy.name,
    });

    return {
      ok: true,
      payment: transition.payment,
      invoice: transition.updatedInvoice,
      subscription: transition.updatedSubscription,
      outstandingMinor: totalOutstandingMinor,
      gym,
      autoReactivated,
    };
  }

  /**
   * Verifies a previously logged PENDING_VERIFICATION SaaS payment, atomically crediting
   * its invoice and updating subscription state (never reactivating CANCELLED tenants).
   */
  verifyPendingSaasPayment(params: {
    paymentId: string;
    actor: AuthSessionUser;
    now?: Date;
  }):
    | {
        ok: true;
        payment: SaasPaymentRecord;
        invoice: SaasInvoiceRecord | null;
        subscription: SaasSubscription | null;
        outstandingMinor: number;
        gym: GymRecord;
        autoReactivated: boolean;
      }
    | { ok: false; statusCode: number; error: string } {
    const payIdx = this.saasPayments.findIndex((p) => p.id === params.paymentId);
    if (payIdx === -1) {
      return { ok: false, statusCode: 404, error: 'Payment record not found.' };
    }
    const existing = this.saasPayments[payIdx];
    if (existing.status !== 'PENDING') {
      return {
        ok: false,
        statusCode: 409,
        error: `Payment is already in ${existing.status} state and cannot be verified again.`,
      };
    }
    const gym = this.gyms.find((g) => g.id === existing.gymId);
    if (!gym) {
      return { ok: false, statusCode: 404, error: 'Gym tenant not found.' };
    }
    if (gym.deletionState) {
      return {
        ok: false,
        statusCode: 409,
        error: 'Cannot verify payments for a tenant that is being deleted.',
      };
    }

    const subIndex = this.saasSubscriptions.findIndex((s) => s.gymId === gym.id);
    const subscription = subIndex >= 0 ? this.saasSubscriptions[subIndex] : null;
    if (gym.status === 'CANCELLED' || subscription?.status === 'CANCELLED') {
      return {
        ok: false,
        statusCode: 409,
        error: 'Cannot verify and apply payment to a cancelled subscription.',
      };
    }

    const now = params.now ?? new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const invIndex = existing.invoiceId
      ? this.saasInvoices.findIndex(
          (i) => i.id === existing.invoiceId && i.gymId === gym.id && i.status !== 'VOID'
        )
      : -1;
    const targetInvoice = invIndex >= 0 ? this.saasInvoices[invIndex] : null;

    if (targetInvoice) {
      const remainingBefore = Math.max(
        0,
        Math.round(targetInvoice.totalMinor - targetInvoice.amountPaidMinor)
      );
      if (existing.amountMinor > remainingBefore) {
        return {
          ok: false,
          statusCode: 409,
          error: `Pending payment exceeds remaining invoice balance of ${formatCurrencyMinor(
            remainingBefore,
            'INR'
          )}.`,
        };
      }
    }

    const transition = computeSaasPaymentTransition({
      paymentId: existing.id,
      newInvoiceId: this.nextId('sinv'),
      newInvoiceNumber: targetInvoice ? undefined : this.nextSaasInvoiceNumber(todayIso),
      gymId: gym.id,
      amountMinor: existing.amountMinor,
      paymentMethod: existing.paymentMethod ?? 'UPI',
      paymentDateIso: existing.paymentDateIso,
      transactionReference: existing.transactionReference ?? '',
      notes: existing.notes ?? '',
      idempotencyKey: existing.idempotencyKey ?? '',
      createdAtIsoTimestamp: existing.createdAt ?? now.toISOString(),
      todayIso,
      recordedBy: {
        userId: params.actor.id,
        name: params.actor.name,
        email: params.actor.email,
      },
      targetInvoice,
      subscription,
    });

    const verifiedPayment: SaasPaymentRecord = {
      ...existing,
      invoiceId: transition.updatedInvoice.id,
      subscriptionId: transition.updatedSubscription?.id ?? existing.subscriptionId,
      status: 'SUCCESS',
      verificationStatus: 'VERIFIED',
      verifiedByName: params.actor.name,
      verifiedAt: now.toISOString(),
    };
    this.saasPayments[payIdx] = verifiedPayment;

    if (transition.createdNewInvoice) {
      this.saasInvoices.unshift(transition.updatedInvoice);
    } else if (invIndex >= 0) {
      this.saasInvoices[invIndex] = transition.updatedInvoice;
    }
    if (subIndex >= 0 && transition.updatedSubscription) {
      let nextSub = transition.updatedSubscription;
      if (
        transition.updatedInvoice.status === 'PAID' &&
        (existing.requestedPlanId || existing.requestedBillingInterval)
      ) {
        const reqPlan =
          (existing.requestedPlanId
            ? this.saasPlans.find((p) => p.id === existing.requestedPlanId)
            : null) ?? findPlanForSubscription(nextSub, this.saasPlans);
        const reqInterval: BillingInterval =
          existing.requestedBillingInterval ?? nextSub.billingInterval;
        const override = this.gymEntitlementOverrides[gym.id] ?? null;
        const origEnd = subscription?.endDateIso ?? '';
        const baseStart =
          subscription &&
          subscription.status === 'ACTIVE' &&
          isValidIsoDate(origEnd) &&
          diffCalendarDays(todayIso, origEnd) >= 0
            ? origEnd
            : todayIso;
        const newEndDateIso = computeSubscriptionEndDateIso(
          baseStart,
          reqInterval,
          reqPlan
        );
        const cycleLabel =
          reqInterval === 'YEARLY'
            ? 'Annual'
            : reqInterval === 'MONTHLY'
              ? 'Monthly'
              : reqInterval === 'QUARTERLY'
                ? 'Quarterly'
                : 'Half-Yearly';
        nextSub = {
          ...nextSub,
          planId: reqPlan.id,
          planName: `${reqPlan.name} (${cycleLabel})`,
          billingInterval: reqInterval,
          priceMinor: getPlanPriceMinor(reqPlan, reqInterval, override),
          status: 'ACTIVE',
          startDateIso:
            subscription?.status === 'ACTIVE'
              ? subscription.startDateIso
              : todayIso,
          endDateIso: newEndDateIso,
          cancelAtPeriodEnd: false,
          scheduledPlanId: null,
          scheduledPlanName: null,
          scheduledBillingInterval: null,
          scheduledChangeDateIso: null,
        };
        transition.updatedInvoice.billingPeriodStartIso = baseStart;
        transition.updatedInvoice.billingPeriodEndIso = newEndDateIso;
        transition.updatedInvoice.planId = reqPlan.id;
        transition.updatedInvoice.planName = nextSub.planName;
        transition.updatedInvoice.billingInterval = reqInterval;
        transition.updatedSubscription = nextSub;
      }
      this.saasSubscriptions[subIndex] = nextSub;
    }

    const totalOutstandingMinor = this.saasInvoices
      .filter((inv) => inv.gymId === gym.id && inv.status !== 'VOID')
      .reduce(
        (sum, inv) => sum + Math.max(0, Math.round(inv.totalMinor - inv.amountPaidMinor)),
        0
      );

    let autoReactivated = false;
    if ((gym.status === 'SUSPENDED' || gym.status === 'TRIAL') && !gym.deletionState) {
      const latestSub = subIndex >= 0 ? this.saasSubscriptions[subIndex] : null;
      const canRestore =
        totalOutstandingMinor === 0 &&
        Boolean(latestSub) &&
        latestSub!.status === 'ACTIVE' &&
        isValidIsoDate(latestSub!.endDateIso) &&
        diffCalendarDays(todayIso, latestSub!.endDateIso) >= 0;
      if (canRestore) {
        gym.status = 'ACTIVE';
        gym.cancelledAtIso = null;
        autoReactivated = true;
      }
    }

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: 'SUPER_ADMIN',
      action: 'SAAS_PAYMENT_VERIFIED',
      targetType: 'SAAS_PAYMENT',
      targetId: verifiedPayment.id,
      details: `Verified payment ${verifiedPayment.id} (${formatCurrencyMinor(
        verifiedPayment.amountMinor,
        'INR'
      )}) for ${gym.name}.`,
    });

    // Settle any pending ₹199 next-billing WhatsApp credit add-ons once SaaS payment is verified
    this.settlePendingWhatsAppBillingAddonsForGym({
      gymId: gym.id,
      saasPaymentId: verifiedPayment.id,
      saasInvoiceId: transition.updatedInvoice.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
    });

    return {
      ok: true,
      payment: verifiedPayment,
      invoice: transition.updatedInvoice,
      subscription: transition.updatedSubscription,
      outstandingMinor: totalOutstandingMinor,
      gym,
      autoReactivated,
    };
  }

  /**
   * Tenant-isolated lookup for a single SaaS invoice and its linked payments.
   * Prevents invoice ID guessing across tenants.
   */
  getSaasInvoiceDetailForActor(params: {
    invoiceId: string;
    gymId?: string;
    actor: AuthSessionUser;
    now?: Date;
  }) {
    const inv = this.saasInvoices.find((i) => i.id === params.invoiceId);
    if (!inv) return null;
    if (params.gymId && inv.gymId !== params.gymId) return null;

    if (params.actor.role !== 'SUPER_ADMIN') {
      const ownedIds = new Set(
        this.gyms.filter((g) => g.ownerUserId === params.actor.id).map((g) => g.id)
      );
      if (params.actor.gymId) ownedIds.add(params.actor.gymId);
      if (!ownedIds.has(inv.gymId)) {
        return null;
      }
    }

    const gym = this.gyms.find((g) => g.id === inv.gymId) ?? null;
    const sub = this.saasSubscriptions.find((s) => s.gymId === inv.gymId) ?? null;
    const owner = gym ? this.users.find((u) => u.id === gym.ownerUserId) ?? null : null;
    const todayIso = getGymLocalDateIso(params.now ?? new Date(), DEFAULT_GYM_TIMEZONE);
    const reconciled = reconcileSaasInvoices({
      saasInvoices: [inv],
      saasPayments: this.saasPayments.filter((p) => p.gymId === inv.gymId),
      gyms: gym ? [gym] : [],
      subscriptions: sub ? [sub] : [],
      todayIso,
    })[0];

    const linkedPayments = this.saasPayments
      .filter((p) => p.gymId === inv.gymId && p.invoiceId === inv.id)
      .sort((a, b) => b.paymentDateIso.localeCompare(a.paymentDateIso));

    return {
      invoice: {
        ...reconciled,
        invoiceNumber: inv.invoiceNumber || inv.id.toUpperCase(),
        gymCode: gym?.gymCode ?? inv.gymCode ?? '',
        gymName: gym?.name ?? inv.gymId,
        ownerName: owner?.name ?? 'Club Owner',
        ownerPhone: owner?.phone ?? '',
        ownerEmail: owner?.email ?? gym?.settings.email ?? '',
        planName: inv.planName ?? sub?.planName ?? 'No active plan',
        billingInterval: inv.billingInterval ?? sub?.billingInterval ?? null,
        subscriptionStatus: sub?.status ?? null,
        createdAtIso: inv.createdAtIso ?? inv.dueDateIso,
      },
      payments: linkedPayments,
    };
  }

  /**
   * Returns true if the specified gym tenant has entered deletion (in-progress or failed pending retry).
   */
  isTenantDeletionLocked(gymId: string): boolean {
    const gym = this.gyms.find((g) => g.id === gymId);
    return Boolean(gym?.deletionState);
  }

  private countTenantData(gymId: string): TenantDeletionCounts {
    const ownerAndStaffUsers = this.users.filter(
      (u) =>
        u.gymId === gymId &&
        u.role !== 'SUPER_ADMIN' &&
        (u.role === 'GYM_OWNER' || u.role === 'GYM_STAFF')
    ).length;
    const memberUsers = this.users.filter(
      (u) => u.gymId === gymId && u.role === 'GYM_MEMBER'
    ).length;

    return {
      ownerAndStaffUsers,
      memberUsers,
      staffRecords: this.staff.filter((s) => s.gymId === gymId).length,
      members: this.members.filter((m) => m.gymId === gymId).length,
      memberships: this.memberships.filter((ms) => ms.gymId === gymId).length,
      plans: this.plans.filter((p) => p.gymId === gymId).length,
      attendance: this.attendance.filter((a) => a.gymId === gymId).length,
      invoices: this.invoices.filter((i) => i.gymId === gymId).length,
      payments: this.payments.filter((p) => p.gymId === gymId).length,
      kiosks: this.kiosks.filter((k) => k.gymId === gymId).length,
      notifications: this.notifications.filter((n) => n.gymId === gymId).length,
      announcements: this.announcements.filter((a) => a.gymId === gymId).length,
      saasSubscriptions: this.saasSubscriptions.filter((s) => s.gymId === gymId)
        .length,
      saasInvoices: this.saasInvoices.filter((i) => i.gymId === gymId).length,
      saasPayments: this.saasPayments.filter((p) => p.gymId === gymId).length,
      gymAuditLogs: this.auditLogs.filter(
        (l) => l.scope === 'GYM' && l.gymId === gymId
      ).length,
    };
  }

  /**
   * Computes a live, authoritative inventory of all tenant-owned data across every collection
   * for display in the Super Admin Delete Tenant confirmation dialog.
   */
  getTenantDeletionSummary(gymId: string): TenantDeletionDataSummary | null {
    const cleanGymId = gymId.trim();
    if (!cleanGymId) return null;
    const gym = this.gyms.find((g) => g.id === cleanGymId);
    if (!gym) return null;

    const counts = this.countTenantData(gym.id);
    const totalAssociatedRecords =
      counts.ownerAndStaffUsers +
      counts.memberUsers +
      counts.staffRecords +
      counts.members +
      counts.memberships +
      counts.plans +
      counts.attendance +
      counts.invoices +
      counts.payments +
      counts.kiosks +
      counts.notifications +
      counts.announcements +
      counts.saasSubscriptions +
      counts.saasInvoices +
      counts.saasPayments +
      counts.gymAuditLogs;

    return {
      gymId: gym.id,
      gymName: gym.name,
      status: gym.status,
      deletionState: gym.deletionState ?? null,
      deletionFailureReason: gym.deletionFailureReason ?? null,
      counts,
      totalAssociatedRecords,
    };
  }

  /**
   * Removes matching items from a collection in bounded batches (default 400 per batch,
   * staying below Firestore's 500-write batch cap) so large tenants delete safely and
   * idempotently across retries.
   */
  private deleteInBatches<T>(
    collection: T[],
    predicate: (item: T) => boolean,
    batchSize: number
  ): { deleted: number; batches: number } {
    const safeBatchSize = Math.max(1, Math.min(450, Math.floor(batchSize)));
    let totalDeleted = 0;
    let batches = 0;

    while (true) {
      let removedInBatch = 0;
      for (let i = collection.length - 1; i >= 0 && removedInBatch < safeBatchSize; i--) {
        if (predicate(collection[i])) {
          collection.splice(i, 1);
          removedInBatch += 1;
        }
      }
      if (removedInBatch === 0) break;
      totalDeleted += removedInBatch;
      batches += 1;
    }

    return { deleted: totalDeleted, batches };
  }

  /**
   * Verifies that zero tenant-owned records remain across every scoped collection
   * (while strictly preserving platform audit logs, Super Admin accounts, and other tenants).
   */
  private verifyTenantCompletelyRemoved(gymId: string): {
    complete: boolean;
    remainingSummary: Record<string, number>;
  } {
    const counts = this.countTenantData(gymId);
    const remaining: Record<string, number> = {};

    const checks: Array<[string, number]> = [
      ['ownerAndStaffUsers', counts.ownerAndStaffUsers],
      ['memberUsers', counts.memberUsers],
      ['staffRecords', counts.staffRecords],
      ['members', counts.members],
      ['memberships', counts.memberships],
      ['plans', counts.plans],
      ['attendance', counts.attendance],
      ['invoices', counts.invoices],
      ['payments', counts.payments],
      ['kiosks', counts.kiosks],
      ['notifications', counts.notifications],
      ['announcements', counts.announcements],
      ['saasSubscriptions', counts.saasSubscriptions],
      ['saasInvoices', counts.saasInvoices],
      ['saasPayments', counts.saasPayments],
      ['gymAuditLogs', counts.gymAuditLogs],
      ['gymDocument', this.gyms.filter((g) => g.id === gymId).length],
      [
        'tenantCounters',
        (this.memberCounters.has(gymId) ? 1 : 0) +
          (this.invoiceCounters.has(gymId) ? 1 : 0) +
          (this.receiptCounters.has(gymId) ? 1 : 0),
      ],
    ];

    for (const [key, count] of checks) {
      if (count > 0) {
        remaining[key] = count;
      }
    }

    return {
      complete: Object.keys(remaining).length === 0,
      remainingSummary: remaining,
    };
  }

  /**
   * Backend-controlled, staged, batched permanent tenant deletion workflow.
   *
   * Security & Safety Guarantees:
   * - Requires an authenticated `SUPER_ADMIN` actor and exact `confirmGymName === gym.name`.
   * - Marks the tenant as `deletionState = 'IN_PROGRESS'` and disables tenant operations BEFORE deleting data.
   * - Deletes child/subcollection records in bounded batches (`batchSize <= 450`) before removing the parent gym record.
   * - Never deletes `SUPER_ADMIN` accounts, shared Firebase Auth identities, or other tenants' records.
   * - Preserves platform-level audit records outside tenant scope (`scope: 'PLATFORM'`, `gymId: null`, `tenantDeletionAudits`).
   * - Handles partial failures safely (marks `deletionState = 'FAILED'` so operations stay blocked and retry is idempotent).
   * - Verifies complete removal across every collection before reporting success.
   */
  deleteTenantSafely(params: {
    gymId: string;
    confirmGymName: string;
    actor: AuthSessionUser;
    batchSize?: number;
    /** Optional deterministic test hook to simulate a mid-deletion stage failure */
    onBeforeStage?: (stage: TenantDeletionStage) => void;
  }):
    | {
        ok: true;
        auditRecord: TenantDeletionAuditRecord;
        deletedCounts: TenantDeletionCounts;
        batchesExecuted: number;
      }
    | {
        ok: false;
        statusCode: number;
        code:
          | 'FORBIDDEN'
          | 'INVALID_TENANT_ID'
          | 'TENANT_NOT_FOUND'
          | 'CONFIRMATION_MISMATCH'
          | 'DELETION_IN_PROGRESS'
          | 'DELETION_FAILED';
        error: string;
        auditRecord?: TenantDeletionAuditRecord;
      } {
    if (!params.actor || params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        code: 'FORBIDDEN',
        error: 'Only authenticated Super Administrators may delete gym tenants.',
      };
    }

    const cleanGymId = typeof params.gymId === 'string' ? params.gymId.trim() : '';
    if (!cleanGymId || !/^[a-zA-Z0-9_-]{2,80}$/.test(cleanGymId)) {
      return {
        ok: false,
        statusCode: 400,
        code: 'INVALID_TENANT_ID',
        error: 'Invalid tenant identifier.',
      };
    }

    const gym = this.gyms.find((g) => g.id === cleanGymId);
    if (!gym) {
      return {
        ok: false,
        statusCode: 404,
        code: 'TENANT_NOT_FOUND',
        error: 'Gym tenant not found.',
      };
    }

    if (gym.deletionState === 'IN_PROGRESS') {
      return {
        ok: false,
        statusCode: 409,
        code: 'DELETION_IN_PROGRESS',
        error: 'Tenant deletion is already in progress.',
      };
    }

    const confirmGymName =
      typeof params.confirmGymName === 'string' ? params.confirmGymName : '';
    if (confirmGymName !== gym.name) {
      return {
        ok: false,
        statusCode: 400,
        code: 'CONFIRMATION_MISMATCH',
        error: `Confirmation text must match the exact gym name "${gym.name}".`,
      };
    }

    const isRetry = gym.deletionState === 'FAILED';
    const initiatedAt = new Date().toISOString();
    const todayIso = getGymLocalDateIso(new Date(), DEFAULT_GYM_TIMEZONE);
    const batchSize = params.batchSize ?? 400;

    // 1. Lock tenant immediately BEFORE deleting any data so normal operations cannot continue
    gym.deletionState = 'IN_PROGRESS';
    gym.deletionInitiatedAt = gym.deletionInitiatedAt ?? initiatedAt;
    gym.deletionFailureReason = null;
    gym.status = 'CANCELLED';
    gym.cancelledAtIso = gym.cancelledAtIso ?? todayIso;

    for (const sub of this.saasSubscriptions) {
      if (sub.gymId === gym.id) {
        sub.status = 'CANCELLED';
      }
    }
    for (const kiosk of this.kiosks) {
      if (kiosk.gymId === gym.id) {
        kiosk.active = false;
      }
    }
    for (const u of this.users) {
      if (u.gymId === gym.id && u.role !== 'SUPER_ADMIN') {
        u.active = false;
      }
    }

    const deletedCounts: TenantDeletionCounts = {
      ownerAndStaffUsers: 0,
      memberUsers: 0,
      staffRecords: 0,
      members: 0,
      memberships: 0,
      plans: 0,
      attendance: 0,
      invoices: 0,
      payments: 0,
      kiosks: 0,
      notifications: 0,
      announcements: 0,
      saasSubscriptions: 0,
      saasInvoices: 0,
      saasPayments: 0,
      gymAuditLogs: 0,
    };

    const auditRecord: TenantDeletionAuditRecord = {
      id: this.nextId('tdel'),
      tenantId: gym.id,
      gymName: gym.name,
      superAdminUserId: params.actor.id,
      superAdminName: params.actor.name,
      superAdminEmail: params.actor.email,
      superAdminPhone: params.actor.phone,
      initiatedAt,
      completedAt: null,
      status: 'IN_PROGRESS',
      failedStage: null,
      failureReason: null,
      deletedCounts: { ...deletedCounts },
      batchesExecuted: 0,
    };
    this.tenantDeletionAudits.unshift(auditRecord);

    // Platform-scoped audit record stored OUTSIDE tenant data (`gymId: null`) so it strictly survives deletion
    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: null,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: isRetry ? 'TENANT_DELETION_RETRIED' : 'TENANT_DELETION_INITIATED',
      targetType: 'GYM',
      targetId: gym.id,
      details: `${isRetry ? 'Retried' : 'Initiated'} permanent deletion of tenant "${gym.name}" (${gym.id}) by ${params.actor.name} (${params.actor.email || params.actor.id}).`,
    });

    let currentStage: TenantDeletionStage = 'attendance';
    let batchesExecuted = 0;

    const runStage = (stage: TenantDeletionStage, fn: () => void) => {
      currentStage = stage;
      params.onBeforeStage?.(stage);
      fn();
    };

    try {
      // 2. Delete all tenant-scoped child collections in bounded batches (strictly bottom-up)
      runStage('attendance', () => {
        const res = this.deleteInBatches(
          this.attendance,
          (a) => a.gymId === gym.id,
          batchSize
        );
        deletedCounts.attendance += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('payments', () => {
        const res = this.deleteInBatches(
          this.payments,
          (p) => p.gymId === gym.id,
          batchSize
        );
        deletedCounts.payments += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('invoices', () => {
        const res = this.deleteInBatches(
          this.invoices,
          (i) => i.gymId === gym.id,
          batchSize
        );
        deletedCounts.invoices += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('memberships', () => {
        const res = this.deleteInBatches(
          this.memberships,
          (ms) => ms.gymId === gym.id,
          batchSize
        );
        deletedCounts.memberships += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('members', () => {
        const res = this.deleteInBatches(
          this.members,
          (m) => m.gymId === gym.id,
          batchSize
        );
        deletedCounts.members += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('plans', () => {
        const res = this.deleteInBatches(
          this.plans,
          (p) => p.gymId === gym.id,
          batchSize
        );
        deletedCounts.plans += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('kiosks', () => {
        const res = this.deleteInBatches(
          this.kiosks,
          (k) => k.gymId === gym.id,
          batchSize
        );
        deletedCounts.kiosks += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('notifications', () => {
        const res = this.deleteInBatches(
          this.notifications,
          (n) => n.gymId === gym.id,
          batchSize
        );
        deletedCounts.notifications += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('announcements', () => {
        const res = this.deleteInBatches(
          this.announcements,
          (a) => a.gymId === gym.id,
          batchSize
        );
        deletedCounts.announcements += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('staff', () => {
        const res = this.deleteInBatches(
          this.staff,
          (s) => s.gymId === gym.id,
          batchSize
        );
        deletedCounts.staffRecords += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('saasPayments', () => {
        const res = this.deleteInBatches(
          this.saasPayments,
          (p) => p.gymId === gym.id,
          batchSize
        );
        deletedCounts.saasPayments += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('saasInvoices', () => {
        const res = this.deleteInBatches(
          this.saasInvoices,
          (i) => i.gymId === gym.id,
          batchSize
        );
        deletedCounts.saasInvoices += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('saasSubscriptions', () => {
        const res = this.deleteInBatches(
          this.saasSubscriptions,
          (s) => s.gymId === gym.id,
          batchSize
        );
        deletedCounts.saasSubscriptions += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('gymAuditLogs', () => {
        // Delete ONLY tenant-scoped ('GYM') audit logs; strictly preserve all 'PLATFORM' audit records
        const res = this.deleteInBatches(
          this.auditLogs,
          (l) => l.scope === 'GYM' && l.gymId === gym.id,
          batchSize
        );
        deletedCounts.gymAuditLogs += res.deleted;
        batchesExecuted += res.batches;
      });

      runStage('tenantUserLinks', () => {
        // Remove ONLY tenant-specific user access links (NEVER delete SUPER_ADMIN,
        // other tenants' users, or multi-gym owners who still own another gym)
        const remainingGymsForOwner = (ownerId: string) =>
          this.gyms.filter((g) => g.ownerUserId === ownerId && g.id !== gym.id);

        for (const u of this.users) {
          if (u.role === 'GYM_OWNER' && u.gymId === gym.id) {
            const others = remainingGymsForOwner(u.id);
            if (others.length > 0) {
              u.gymId = others[0].id;
            }
          }
        }

        const ownerStaffRes = this.deleteInBatches(
          this.users,
          (u) =>
            u.gymId === gym.id &&
            u.role !== 'SUPER_ADMIN' &&
            (u.role === 'GYM_STAFF' ||
              (u.role === 'GYM_OWNER' && remainingGymsForOwner(u.id).length === 0)),
          batchSize
        );
        deletedCounts.ownerAndStaffUsers += ownerStaffRes.deleted;
        batchesExecuted += ownerStaffRes.batches;

        const memberUserRes = this.deleteInBatches(
          this.users,
          (u) => u.gymId === gym.id && u.role === 'GYM_MEMBER',
          batchSize
        );
        deletedCounts.memberUsers += memberUserRes.deleted;
        batchesExecuted += memberUserRes.batches;
      });

      runStage('tenantCounters', () => {
        this.memberCounters.delete(gym.id);
        this.memberCodeSeqByGym.delete(gym.id);
        this.issuedMemberCodesByGym.delete(gym.id);
        for (const key of this.memberCreationIdempotencyCache.keys()) {
          if (key.startsWith(`${gym.id}:`)) {
            this.memberCreationIdempotencyCache.delete(key);
          }
        }
        this.invoiceCounters.delete(gym.id);
        this.receiptCounters.delete(gym.id);
        this.dismissedActionItems = this.dismissedActionItems.filter(
          (d) => d.gymId !== gym.id
        );
        this.ignoredActionCenterRequests = this.ignoredActionCenterRequests.filter(
          (r) => r.gymId !== gym.id
        );
        delete this.gymEntitlementOverrides[gym.id];
        this.whatsappConfigs = this.whatsappConfigs.filter((c) => c.gymId !== gym.id);
        this.whatsappWallets = this.whatsappWallets.filter((w) => w.gymId !== gym.id);
        this.whatsappCreditPurchases = this.whatsappCreditPurchases.filter(
          (p) => p.gymId !== gym.id
        );
        this.whatsappTransactions = this.whatsappTransactions.filter(
          (t) => t.gymId !== gym.id
        );
        this.whatsappMessageLogs = this.whatsappMessageLogs.filter(
          (m) => m.gymId !== gym.id
        );
        this.directWhatsAppDrafts = this.directWhatsAppDrafts.filter(
          (d) => d.gymId !== gym.id
        );
        this.backupPolicies = this.backupPolicies.filter((p) => p.gymId !== gym.id);
        this.backupRecords = this.backupRecords.filter((r) => r.gymId !== gym.id);
        removeGymBackupsDirectory(gym.id, this.getBackupBaseDir());
      });

      // 3. Delete parent gym document & embedded settings strictly LAST
      // Permanently retain the tenant's issued Gym ID so it can never be reused.
      runStage('gymDocument', () => {
        if (gym.gymCode && gym.gymCode.trim()) {
          this.issuedGymCodes.add(gym.gymCode.trim().toUpperCase());
        }
        const res = this.deleteInBatches(
          this.gyms,
          (g) => g.id === gym.id,
          batchSize
        );
        batchesExecuted += res.batches;
      });

      // 4. Verify complete removal before reporting success
      const verification = this.verifyTenantCompletelyRemoved(gym.id);
      if (!verification.complete) {
        throw new Error(
          `Incomplete tenant cleanup detected: ${JSON.stringify(verification.remainingSummary)}`
        );
      }

      const completedAt = new Date().toISOString();
      auditRecord.status = 'COMPLETED';
      auditRecord.completedAt = completedAt;
      auditRecord.deletedCounts = { ...deletedCounts };
      auditRecord.batchesExecuted = batchesExecuted;

      const totalRemoved = Object.values(deletedCounts).reduce(
        (sum, count) => sum + count,
        0
      );

      this.addAuditLog({
        scope: 'PLATFORM',
        gymId: null,
        actorUserId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action: 'TENANT_DELETION_COMPLETED',
        targetType: 'GYM',
        targetId: gym.id,
        details: `Permanently deleted tenant "${gym.name}" (${gym.id}): removed ${totalRemoved} associated records across ${batchesExecuted} batch(es). Platform audit logs and Super Admin accounts preserved.`,
      });

      return {
        ok: true,
        auditRecord,
        deletedCounts,
        batchesExecuted,
      };
    } catch (err) {
      const failureReason =
        err instanceof Error ? err.message : 'Unexpected deletion error.';
      const failedAt = new Date().toISOString();

      // Keep the parent gym locked in FAILED state so normal operations remain blocked and retry is safe
      gym.deletionState = 'FAILED';
      gym.deletionFailureReason = `Failed during stage "${currentStage}": ${failureReason}`;
      gym.status = 'CANCELLED';

      auditRecord.status = 'FAILED';
      auditRecord.completedAt = failedAt;
      auditRecord.failedStage = currentStage;
      auditRecord.failureReason = failureReason;
      auditRecord.deletedCounts = { ...deletedCounts };
      auditRecord.batchesExecuted = batchesExecuted;

      this.addAuditLog({
        scope: 'PLATFORM',
        gymId: null,
        actorUserId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action: 'TENANT_DELETION_FAILED',
        targetType: 'GYM',
        targetId: gym.id,
        details: `Deletion of tenant "${gym.name}" (${gym.id}) failed at stage "${currentStage}": ${failureReason}. Tenant remains locked and ready for safe retry.`,
      });

      return {
        ok: false,
        statusCode: 500,
        code: 'DELETION_FAILED',
        error: `Tenant deletion failed at stage "${currentStage}": ${failureReason}. The tenant remains locked and you can safely retry deletion.`,
        auditRecord,
      };
    }
  }

  // =========================================================================
  // MODULE 1: MULTI-GYM & SAME-NAME GYM MANAGEMENT
  // =========================================================================

  canUserAccessGym(user: AuthSessionUser, targetGymId: string): boolean {
    if (user.role === 'SUPER_ADMIN') return true;
    const gym = this.gyms.find((g) => g.id === targetGymId && !g.deletionState);
    if (!gym) return false;
    if (user.role === 'GYM_OWNER') {
      return gym.ownerUserId === user.id;
    }
    if (user.role === 'GYM_STAFF') {
      return user.gymId === targetGymId;
    }
    return false;
  }

  buildOwnedGymSummaries(gymRecords: GymRecord[]): OwnedGymSummary[] {
    return gymRecords.map((g) => {
      const sub = this.saasSubscriptions.find((s) => s.gymId === g.id);
      const plan = findPlanForSubscription(sub, this.saasPlans);
      return {
        id: g.id,
        gymCode: g.gymCode,
        name: g.name,
        address: g.settings.address || '',
        city: g.settings.city || '',
        state: g.settings.state || '',
        country: g.settings.country || 'India',
        status: g.status,
        planId: plan.id,
        planName: sub?.planName || plan.name,
        subscriptionStatus: sub?.status ?? 'TRIAL',
        billingInterval: sub?.billingInterval ?? 'MONTHLY',
        renewalDateIso: sub?.endDateIso ?? g.createdAtIso,
      };
    });
  }

  getOwnerGyms(ownerUserId: string, query?: string): OwnedGymSummary[] {
    const owned = this.gyms.filter(
      (g) => g.ownerUserId === ownerUserId && !g.deletionState
    );
    const summaries = this.buildOwnedGymSummaries(owned);
    const q = (query ?? '').trim().toLowerCase();
    if (!q) return summaries;
    return summaries.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        g.address.toLowerCase().includes(q) ||
        (g.city ?? '').toLowerCase().includes(q) ||
        (g.state ?? '').toLowerCase().includes(q) ||
        (g.gymCode ?? '').toLowerCase().includes(q) ||
        g.id.toLowerCase().includes(q)
    );
  }

  createGymTenantBySuperAdmin(params: {
    name: string;
    ownerName: string;
    ownerPhone: string;
    ownerEmail?: string;
    helpDeskPhone?: string;
    phone?: string;
    city?: string;
    state?: string;
    country?: string;
    address?: string;
    planId?: string;
    billingInterval?: BillingInterval | string;
    subscriptionMode?: 'TRIAL' | 'PAID' | string;
    trialMode?: 'DEFAULT_7_DAYS' | 'CUSTOM' | string;
    trialDays?: number | string;
    priceMinor?: number;
    customPriceMinor?: number | null;
    payment?: {
      paymentMethod?: string;
      paymentDateIso?: string;
      transactionReference?: string;
      notes?: string;
      amountMinor?: number;
      verificationStatus?: string;
    };
    idempotencyKey?: string;
    actor: AuthSessionUser;
    now?: Date;
    /** Optional test hook invoked inside the atomic commit transaction before finalizing commit. */
    onBeforeCommit?: () => void;
  }):
    | {
        ok: true;
        statusCode: 200 | 201;
        gym: GymRecord;
        subscription: SaasSubscription;
        initialInvoice: SaasInvoiceRecord | null;
        initialPayment: SaasPaymentRecord | null;
        ownerReused: boolean;
        idempotentReplay: boolean;
      }
    | {
        ok: false;
        statusCode: number;
        error: string;
        fieldErrors?: TenantCreateFieldErrors;
      } {
    const idemKey = (params.idempotencyKey ?? '').trim().slice(0, 128);
    if (idemKey) {
      const existing = this.gymCreationIdempotencyCache.get(idemKey);
      if (existing) {
        const gym = this.gyms.find((g) => g.id === existing.gymId);
        const subscription = this.saasSubscriptions.find((s) => s.id === existing.subId);
        if (gym && subscription) {
          const initialInvoice = existing.invoiceId
            ? (this.saasInvoices.find((i) => i.id === existing.invoiceId) ?? null)
            : null;
          const initialPayment = existing.paymentId
            ? (this.saasPayments.find((p) => p.id === existing.paymentId) ?? null)
            : null;
          return {
            ok: true,
            statusCode: 200,
            gym,
            subscription,
            initialInvoice,
            initialPayment,
            ownerReused: existing.ownerReused,
            idempotentReplay: true,
          };
        }
      }
    }

    const fieldErrors: TenantCreateFieldErrors = {};
    const name = (params.name ?? '').trim();
    const ownerName = (params.ownerName ?? '').trim();
    const rawOwnerPhone = (params.ownerPhone ?? '').trim();
    const ownerEmail = (params.ownerEmail ?? '').trim().toLowerCase();
    const clubPhone = (params.phone ?? '').trim();
    const city = (params.city ?? '').trim();
    const state = (params.state ?? '').trim();
    const country = (params.country ?? '').trim() || 'India';
    const address = (params.address ?? '').trim();
    const explicitPlanId = (params.planId ?? '').trim();
    const hasExplicitPlan = explicitPlanId.length > 0;
    const subscriptionMode: 'TRIAL' | 'PAID' =
      params.subscriptionMode === 'PAID' ? 'PAID' : 'TRIAL';

    if (
      params.subscriptionMode !== undefined &&
      params.subscriptionMode !== 'TRIAL' &&
      params.subscriptionMode !== 'PAID'
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Subscription mode must be either TRIAL or PAID.',
      };
    }

    if (name.length < 2 || name.length > 120) {
      fieldErrors.name = 'Gym name must be between 2 and 120 characters.';
    }
    if (ownerName.length < 2 || ownerName.length > 100) {
      fieldErrors.ownerName = 'Owner name must be between 2 and 100 characters.';
    }

    const phoneValidation = validateTenantOwnerPhone(rawOwnerPhone);
    if (!phoneValidation.valid) {
      fieldErrors.ownerPhone =
        phoneValidation.error ?? 'Enter a valid 10-digit Indian mobile number.';
    }

    const helpDeskValidation = validateHelpDeskPhone(params.helpDeskPhone ?? '');
    if (!helpDeskValidation.valid) {
      fieldErrors.helpDeskPhone =
        helpDeskValidation.error ?? 'Enter a valid Help Desk contact number.';
    }

    // Free trials for newly created tenants are strictly fixed at 7 calendar days on the backend.
    // Reject any client-submitted custom trial mode or custom duration override.
    if (subscriptionMode === 'TRIAL') {
      const requestedCustomMode =
        typeof params.trialMode === 'string' &&
        params.trialMode.trim() !== '' &&
        params.trialMode !== 'DEFAULT_7_DAYS' &&
        params.trialMode !== 'DEFAULT_7';
      const hasRawTrialDays =
        params.trialDays !== undefined &&
        params.trialDays !== null &&
        String(params.trialDays).trim() !== '';
      const parsedRequestedDays = hasRawTrialDays
        ? Number(String(params.trialDays).trim())
        : DEFAULT_TRIAL_DAYS;
      if (
        requestedCustomMode ||
        (hasRawTrialDays &&
          (!Number.isInteger(parsedRequestedDays) ||
            parsedRequestedDays !== DEFAULT_TRIAL_DAYS))
      ) {
        return {
          ok: false,
          statusCode: 400,
          error: `Custom trial durations are not supported. Free trials are fixed at ${DEFAULT_TRIAL_DAYS} days.`,
        };
      }
    }
    const resolvedTrialDays = DEFAULT_TRIAL_DAYS;

    if (ownerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
      fieldErrors.ownerEmail = 'Please enter a valid owner email address.';
    }

    // Validate official Indian State/UT and dependent City against the authoritative catalog.
    // State code for Gym ID generation is derived strictly on the backend from this validated state.
    let canonicalState = state;
    let canonicalCity = city;
    if (hasExplicitPlan || params.state !== undefined || params.city !== undefined) {
      const locationValidation = validateIndianStateAndCity({
        state,
        city,
        extraCitiesByStateCode: this.customCitiesByStateCode,
      });
      if (locationValidation.stateError) {
        fieldErrors.state = locationValidation.stateError;
      }
      if (locationValidation.cityError) {
        fieldErrors.city = locationValidation.cityError;
      }
      if (locationValidation.valid) {
        canonicalState = locationValidation.canonicalState ?? state;
        canonicalCity = locationValidation.canonicalCity ?? city;
      }
    }
    if (hasExplicitPlan) {
      if (address.length < 3 || address.length > 240) {
        fieldErrors.address = 'Street address is required (at least 3 characters).';
      }
    }

    let selectedPlan: SaaSPlanDefinition | undefined;
    let billingInterval: BillingInterval = 'MONTHLY';

    if (hasExplicitPlan) {
      selectedPlan = this.saasPlans.find((p) => p.id === explicitPlanId && p.isActive);
      if (!selectedPlan) {
        fieldErrors.planId = 'Selected subscription plan is invalid or inactive.';
      }
      if (params.billingInterval === 'YEARLY') {
        billingInterval = 'YEARLY';
      } else if (params.billingInterval === 'MONTHLY') {
        billingInterval = 'MONTHLY';
      } else {
        fieldErrors.billingInterval = 'Billing tenure must be Monthly or Annual.';
      }
    } else {
      // Legacy caller compatibility (no explicit planId supplied)
      const rawInterval = params.billingInterval;
      billingInterval =
        rawInterval === 'QUARTERLY' ||
        rawInterval === 'HALF_YEARLY' ||
        rawInterval === 'YEARLY'
          ? rawInterval
          : 'MONTHLY';
      const fallbackPlanCode =
        billingInterval === 'YEARLY'
          ? 'PRO'
          : billingInterval === 'QUARTERLY' || billingInterval === 'HALF_YEARLY'
          ? 'GROWTH'
          : 'STARTER';
      selectedPlan =
        this.saasPlans.find((p) => p.code === fallbackPlanCode && p.isActive) ??
        this.saasPlans.find((p) => p.isActive) ??
        this.saasPlans[0];
    }

    let authoritativePriceMinor = 0;
    if (selectedPlan) {
      if (hasExplicitPlan) {
        if (selectedPlan.isCustomEnterprise) {
          const parsedCustom =
            params.customPriceMinor !== undefined && params.customPriceMinor !== null
              ? Math.round(Number(params.customPriceMinor))
              : 0;
          if (subscriptionMode === 'PAID' && (!Number.isFinite(parsedCustom) || parsedCustom < 10_000)) {
            fieldErrors.customPriceMinor =
              'Enter an agreed Enterprise subscription fee of at least ₹100 for paid onboarding.';
          } else if (Number.isFinite(parsedCustom) && parsedCustom > 0) {
            authoritativePriceMinor = parsedCustom;
          } else {
            authoritativePriceMinor = 0;
          }
        } else {
          // Authoritative server-side price from Plans & Features (NEVER trust client price)
          authoritativePriceMinor = getPlanPriceMinor(selectedPlan, billingInterval, null);
        }
      } else {
        const legacyPrice = Math.round(Number(params.priceMinor) || 0);
        if (legacyPrice < 10_000) {
          fieldErrors.customPriceMinor = 'Subscription fee must be at least ₹100.';
        } else {
          authoritativePriceMinor = legacyPrice;
        }
      }
    }

    const now = params.now ?? new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);

    // Paid Subscription onboarding reuses the existing Record Payment validator (validateSaasPaymentInput)
    // and supports both full and partial verified payments before creating and activating the tenant.
    let verifiedPaymentMethod: SaasPaymentMethod | null = null;
    let verifiedPaymentDateIso = todayIso;
    let verifiedTxRef = '';
    let verifiedPaymentNotes = '';
    let verifiedPaymentAmountMinor = authoritativePriceMinor;
    let duplicateRefError: string | null = null;

    if (subscriptionMode === 'PAID') {
      const pay = params.payment;
      if (!pay) {
        fieldErrors.transactionReference =
          'Complete payment verification (method and transaction reference) to create a Paid Subscription.';
      } else {
        if (
          pay.verificationStatus &&
          pay.verificationStatus !== 'VERIFIED'
        ) {
          return {
            ok: false,
            statusCode: 400,
            error:
              'Payment verification failed. A Paid Subscription can only be activated after verified payment succeeds.',
            fieldErrors: {
              transactionReference:
                'Payment must be verified before activating a Paid Subscription.',
            },
          };
        }

        const rawMethod = typeof pay.paymentMethod === 'string' ? pay.paymentMethod.trim() : '';
        const rawDate = typeof pay.paymentDateIso === 'string' ? pay.paymentDateIso.trim() : '';
        const effectiveDateIso = rawDate || todayIso;
        const rawRef =
          typeof pay.transactionReference === 'string'
            ? pay.transactionReference.trim()
            : '';
        const rawNotes = typeof pay.notes === 'string' ? pay.notes.trim() : '';

        if (rawNotes.length > 500) {
          fieldErrors.paymentNotes = 'Payment notes cannot exceed 500 characters.';
        }

        const hasExplicitAmount =
          pay.amountMinor !== undefined && pay.amountMinor !== null;
        const submittedAmountMinor = hasExplicitAmount
          ? Number(pay.amountMinor)
          : authoritativePriceMinor;

        // Reuse the exact existing Record Payment validator (allows full OR partial payment: >= ₹1 and <= total payable)
        const saasPaymentCheck = validateSaasPaymentInput(
          {
            gymId: 'pending-onboarding',
            amountMinor: submittedAmountMinor,
            paymentMethod: rawMethod as SaasPaymentMethod,
            paymentDateIso: effectiveDateIso,
            transactionReference: rawRef,
            notes: rawNotes,
            idempotencyKey: idemKey || undefined,
            recordedBy: {
              userId: params.actor.id,
              name: params.actor.name,
              email: params.actor.email,
            },
          },
          authoritativePriceMinor > 0 ? authoritativePriceMinor : null
        );

        if (
          !Number.isFinite(submittedAmountMinor) ||
          !Number.isInteger(submittedAmountMinor) ||
          submittedAmountMinor < 100
        ) {
          fieldErrors.paymentAmountInr = 'Payment amount must be at least ₹1.';
        } else if (
          authoritativePriceMinor > 0 &&
          submittedAmountMinor > authoritativePriceMinor
        ) {
          fieldErrors.paymentAmountInr = `Payment amount cannot exceed the total payable amount (${formatCurrencyMinor(authoritativePriceMinor, 'INR')}).`;
        } else {
          verifiedPaymentAmountMinor = submittedAmountMinor;
        }

        if (!ALLOWED_SAAS_PAYMENT_METHODS.includes(rawMethod as SaasPaymentMethod)) {
          fieldErrors.paymentMethod =
            'Select a valid payment method (UPI, Bank Transfer, Cash, Card, or Other).';
        } else {
          verifiedPaymentMethod = rawMethod as SaasPaymentMethod;
        }

        if (!isValidIsoDate(effectiveDateIso)) {
          fieldErrors.paymentDateIso = 'Enter a valid payment date in YYYY-MM-DD format.';
        } else if (effectiveDateIso > todayIso) {
          fieldErrors.paymentDateIso = 'Payment date cannot be in the future.';
        } else {
          verifiedPaymentDateIso = effectiveDateIso;
        }

        const txRefCheck = validatePaidOnboardingTransactionReference(rawRef);
        if (!txRefCheck.valid) {
          fieldErrors.transactionReference =
            txRefCheck.error ??
            'Enter a verified transaction reference / UTR (3–100 characters).';
        } else {
          verifiedTxRef = txRefCheck.normalized;
          if (this.hasDuplicateSaasTransactionReference(verifiedTxRef)) {
            duplicateRefError = `Transaction reference "${verifiedTxRef}" has already been recorded on another payment. Verify and enter a unique transaction reference.`;
          }
        }

        if (
          idemKey &&
          this.saasPayments.some((p) => p.idempotencyKey === idemKey)
        ) {
          return {
            ok: false,
            statusCode: 409,
            error:
              'Duplicate payment submission blocked. This payment was already recorded.',
          };
        }

        if (
          !saasPaymentCheck.valid &&
          !fieldErrors.paymentMethod &&
          !fieldErrors.paymentDateIso &&
          !fieldErrors.paymentAmountInr &&
          !fieldErrors.transactionReference
        ) {
          fieldErrors.paymentAmountInr =
            saasPaymentCheck.error ?? 'Invalid payment details.';
        }

        verifiedPaymentNotes = saasPaymentCheck.normalized?.notes ?? rawNotes.slice(0, 500);
      }
    }

    const firstError = Object.values(fieldErrors)[0];
    if (firstError || !phoneValidation.valid || !selectedPlan) {
      return {
        ok: false,
        statusCode: 400,
        error: firstError ?? 'Please review the highlighted fields and try again.',
        fieldErrors,
      };
    }

    if (duplicateRefError) {
      return {
        ok: false,
        statusCode: 409,
        error: duplicateRefError,
        fieldErrors: {
          transactionReference: duplicateRefError,
        },
      };
    }

    const normalizedE164 = phoneValidation.e164;

    // Multi-gym under one owner: reuse existing active GYM_OWNER by normalized phone
    const usersWithPhone = this.users.filter((u) => u.phone === normalizedE164);
    const nonOwnerWithPhone = usersWithPhone.find((u) => u.role !== 'GYM_OWNER');
    if (nonOwnerWithPhone) {
      return {
        ok: false,
        statusCode: 409,
        error: 'This mobile number is already registered to a non-owner account.',
        fieldErrors: {
          ownerPhone: 'This mobile number belongs to a non-owner account and cannot be reused.',
        },
      };
    }

    const existingOwner = usersWithPhone.find((u) => u.role === 'GYM_OWNER') ?? null;
    if (existingOwner && !existingOwner.active) {
      return {
        ok: false,
        statusCode: 409,
        error: 'An inactive Gym Owner account already exists for this mobile number.',
        fieldErrors: {
          ownerPhone: 'This owner account is inactive. Reactivate it before adding another gym.',
        },
      };
    }

    if (
      ownerEmail &&
      this.users.some(
        (u) =>
          u.id !== existingOwner?.id &&
          u.email &&
          u.email.toLowerCase() === ownerEmail
      )
    ) {
      return {
        ok: false,
        statusCode: 409,
        error: 'An account with this owner email already exists.',
        fieldErrors: {
          ownerEmail: 'This email address is already linked to another user account.',
        },
      };
    }

    const uniqueSuffix = crypto.randomBytes(5).toString('hex');
    const slugBase =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32) || 'club';
    // Globally unique gymId independent of gym name (allows exact same-name gyms)
    const gymId = `gym-${slugBase}-${uniqueSuffix}`;
    const ownerReused = Boolean(existingOwner);
    const ownerUserId = existingOwner ? existingOwner.id : `usr-owner-${uniqueSuffix}`;
    const ownerStaffId = `stf-owner-${uniqueSuffix}`;
    const subId = `sub-${gymId}`;
    const prefix =
      name
        .replace(/[^a-zA-Z]/g, '')
        .toUpperCase()
        .slice(0, 3) || 'GYM';

    const intervalLabel =
      billingInterval === 'YEARLY'
        ? 'Annual'
        : billingInterval === 'QUARTERLY'
        ? 'Quarterly'
        : billingInterval === 'HALF_YEARLY'
        ? 'Half-Yearly'
        : 'Monthly';
    const planDisplayName = hasExplicitPlan
      ? `${selectedPlan.name} (${intervalLabel})`
      : `${selectedPlan.name} (${intervalLabel})`;

    const effectiveAddress =
      address || [canonicalCity, canonicalState, country].filter(Boolean).join(', ') || 'India';
    const effectiveOwnerEmail = ownerEmail || existingOwner?.email || '';
    const normalizedHelpDeskPhone = helpDeskValidation.e164 || '';

    const newGym: GymRecord = {
      id: gymId,
      // Assigned transactionally inside the atomic commit block below so failed
      // attempts or pre-commit errors NEVER burn a state sequence number.
      gymCode: '',
      name,
      slug: gymId,
      ownerUserId,
      status: subscriptionMode === 'TRIAL' ? 'TRIAL' : 'ACTIVE',
      createdAtIso: todayIso,
      cancelledAtIso: null,
      branches: [{ id: `br-${uniqueSuffix}-main`, name: 'Main Branch', code: 'MAIN' }],
      settings: {
        gymName: name,
        logoText: name,
        address: effectiveAddress,
        city: canonicalCity,
        state: canonicalState,
        country,
        phone: clubPhone || formatPhoneDisplay(normalizedE164),
        helpDeskPhone: normalizedHelpDeskPhone || undefined,
        email: effectiveOwnerEmail,
        timezone: DEFAULT_GYM_TIMEZONE,
        currency: 'INR',
        operatingHours: '5:00 AM – 11:00 PM',
        taxRatePercent: 18,
        maxStaffDiscountPercent: 15,
        freezeRequiresApproval: true,
        allowMultipleCheckInsPerDay: false,
        allowPartialPaymentActivation: false,
        minCheckInIntervalMinutes: 120,
        qrMode: 'ROTATING',
        qrTokenTtlSeconds: 60,
        memberIdPrefix: prefix,
        paymentMethods: ['UPI', 'CARD', 'CASH', 'BANK_TRANSFER', 'ONLINE'],
        notificationsEnabled: true,
      },
    };

    const trialEndIso = addCalendarDays(todayIso, resolvedTrialDays);
    const paidPeriodEndIso = computeSubscriptionEndDateIso(
      todayIso,
      billingInterval,
      selectedPlan
    );

    const subscription: SaasSubscription = {
      id: subId,
      gymId,
      planId: selectedPlan.id,
      planName: planDisplayName,
      billingInterval,
      priceMinor: authoritativePriceMinor,
      status: subscriptionMode === 'TRIAL' ? 'TRIAL' : 'ACTIVE',
      startDateIso: todayIso,
      endDateIso: subscriptionMode === 'TRIAL' ? trialEndIso : paidPeriodEndIso,
      trialDurationDays: subscriptionMode === 'TRIAL' ? resolvedTrialDays : null,
      gracePeriodDays: DEFAULT_GRACE_PERIOD_DAYS,
      autoRenewAuthorized: false,
    };

    // Paid Subscription onboarding reuses the exact existing Record Payment transition engine
    // (computeSaasPaymentTransition + nextSaasInvoiceNumber) to create the PAID or PARTIALLY_PAID
    // invoice and VERIFIED payment record with server-calculated remaining balance.
    // Free Trial onboarding creates ZERO invoice and ZERO payment record.
    let initialInvoice: SaasInvoiceRecord | null = null;
    let initialPayment: SaasPaymentRecord | null = null;
    let initialRemainingBalanceMinor = 0;

    if (subscriptionMode === 'PAID' && verifiedPaymentMethod) {
      const paymentTransition = computeSaasPaymentTransition({
        paymentId: this.nextId('spay'),
        newInvoiceId: this.nextId('sinv'),
        newInvoiceNumber: this.nextSaasInvoiceNumber(todayIso),
        gymId,
        amountMinor: verifiedPaymentAmountMinor,
        paymentMethod: verifiedPaymentMethod,
        paymentDateIso: verifiedPaymentDateIso,
        transactionReference: verifiedTxRef,
        notes:
          verifiedPaymentNotes ||
          `Verified onboarding payment for ${planDisplayName}`,
        idempotencyKey: idemKey || '',
        createdAtIsoTimestamp: now.toISOString(),
        todayIso,
        recordedBy: {
          userId: params.actor.id,
          name: params.actor.name,
          email: params.actor.email,
        },
        targetInvoice: null,
        subscription,
        invoiceTotalMinor: authoritativePriceMinor,
      });

      initialRemainingBalanceMinor = paymentTransition.remainingInvoiceBalanceMinor;
      const partialDueDateIso = addCalendarDays(todayIso, DEFAULT_GRACE_PERIOD_DAYS);

      initialInvoice = {
        ...paymentTransition.updatedInvoice,
        gymCode: '',
        subscriptionId: subId,
        planId: selectedPlan.id,
        planName: planDisplayName,
        billingInterval,
        billingPeriodStartIso: todayIso,
        billingPeriodEndIso: paidPeriodEndIso,
        dueDateIso: paymentTransition.settledFullInvoice
          ? todayIso
          : partialDueDateIso,
        paidDateIso: paymentTransition.settledFullInvoice
          ? verifiedPaymentDateIso
          : null,
      };

      initialPayment = {
        ...paymentTransition.payment,
        subscriptionId: subId,
        invoiceId: initialInvoice.id,
        requestedPlanId: selectedPlan.id,
        requestedPlanName: selectedPlan.name,
        requestedBillingInterval: billingInterval,
      };
    }

    // Atomic commit with rollback snapshots (no partial gym without subscription/invoice/payment)
    const snapGyms = this.gyms.length;
    const snapUsers = this.users.length;
    const snapStaff = this.staff.length;
    const snapKiosks = this.kiosks.length;
    const snapPlans = this.plans.length;
    const snapSubs = this.saasSubscriptions.length;
    const snapInvoices = this.saasInvoices.length;
    const snapPayments = this.saasPayments.length;
    const snapWaConfigs = this.whatsappConfigs.length;
    const snapWaWallets = this.whatsappWallets.length;
    const snapBackupPolicies = this.backupPolicies.length;
    const snapAuditLogs = this.auditLogs.length;
    const hadOverride = Object.prototype.hasOwnProperty.call(
      this.gymEntitlementOverrides,
      gymId
    );

    let gymCodeReservation: ReturnType<GymFlowStore['reserveGymCodeForState']> | null = null;

    try {
      // Reserve next per-state Gym ID strictly inside the atomic transaction.
      // State code is derived exclusively on the server from the validated official state name.
      gymCodeReservation = this.reserveGymCodeForState(canonicalState);
      const gymCode = gymCodeReservation.gymCode;
      newGym.gymCode = gymCode;
      if (initialInvoice) {
        initialInvoice.gymCode = gymCode;
      }

      this.gyms.unshift(newGym);
      if (!ownerReused) {
        this.users.push({
          id: ownerUserId,
          email: effectiveOwnerEmail,
          name: ownerName,
          phone: normalizedE164,
          firebaseUid: null,
          firebaseLinkedAt: null,
          passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
          role: 'GYM_OWNER',
          gymId,
          memberId: null,
          staffId: ownerStaffId,
          active: true,
        });
      }
      this.staff.push({
        id: ownerStaffId,
        userId: ownerUserId,
        gymId,
        name: existingOwner ? existingOwner.name : ownerName,
        email: effectiveOwnerEmail,
        phone: formatPhoneDisplay(normalizedE164),
        roleTitle: 'Owner',
        isOwner: true,
        permissions: [...ALL_STAFF_PERMISSIONS],
        maxDiscountPercent: 100,
        status: 'ACTIVE',
        createdAt: todayIso,
      });
      this.kiosks.push({
        id: `kiosk-${gymId}-main`,
        gymId,
        name: `${name} Main Kiosk`,
        location: effectiveAddress || 'Front Entrance',
        active: true,
        staticTokenVersion: 1,
      });
      this.plans.push({
        id: this.nextId('plan'),
        gymId,
        name: 'Monthly Membership',
        description: 'Standard monthly gym access',
        durationType: 'MONTHLY',
        durationValue: 1,
        priceMinor: 150000,
        discountAllowed: true,
        maxDiscountPercent: 15,
        taxable: true,
        freezeAllowed: true,
        freezeLimitCount: 1,
        maxFreezeDays: 15,
        features: ['Full gym floor access', 'QR kiosk check-in'],
        status: 'ACTIVE',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
      this.saasSubscriptions.unshift(subscription);
      if (initialInvoice) {
        this.saasInvoices.unshift(initialInvoice);
      }
      if (initialPayment) {
        this.saasPayments.unshift(initialPayment);
      }
      if (selectedPlan.isCustomEnterprise && authoritativePriceMinor > 0) {
        this.gymEntitlementOverrides[gymId] = {
          gymId,
          customMonthlyPriceMinor:
            billingInterval === 'MONTHLY' ? authoritativePriceMinor : undefined,
          customAnnualPriceMinor:
            billingInterval === 'YEARLY' ? authoritativePriceMinor : undefined,
          updatedAt: now.toISOString(),
          updatedBy: params.actor.name,
        };
      }
      this.whatsappConfigs.push(
        createDefaultWhatsAppConfig(gymId, name, DEFAULT_GYM_TIMEZONE, now.toISOString())
      );
      this.whatsappWallets.push(createDefaultWhatsAppWallet(gymId, now.toISOString()));
      this.backupPolicies.push(createDefaultBackupPolicy(gymId, now.toISOString()));

      const onboardingSettlementNote =
        initialRemainingBalanceMinor === 0
          ? '(invoice settled)'
          : `(${formatCurrencyMinor(initialRemainingBalanceMinor, 'INR')} remaining)`;
      const modeSummary =
        subscriptionMode === 'TRIAL'
          ? `${resolvedTrialDays}-day free trial (ends ${trialEndIso})`
          : `verified paid subscription (${formatCurrencyMinor(verifiedPaymentAmountMinor, 'INR')} of ${formatCurrencyMinor(authoritativePriceMinor, 'INR')} via ${formatSaasPaymentMethodLabel(verifiedPaymentMethod!)}, Ref ${verifiedTxRef}, invoice ${initialInvoice?.invoiceNumber ?? ''} ${onboardingSettlementNote}, active through ${paidPeriodEndIso})`;
      const locationSummary = [canonicalCity, canonicalState].filter(Boolean).join(', ');

      this.addAuditLog({
        scope: 'PLATFORM',
        gymId,
        actorUserId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action: 'GYM_CREATED',
        targetType: 'GYM',
        targetId: gymId,
        details: `Created tenant ${name} (${gymCode})${locationSummary ? ` · ${locationSummary}` : ''} on ${planDisplayName} · ${modeSummary}${ownerReused ? ' · linked to existing owner account' : ''}.`,
      });

      if (initialPayment && initialInvoice) {
        this.addAuditLog({
          scope: 'PLATFORM',
          gymId,
          actorUserId: params.actor.id,
          actorName: params.actor.name,
          actorRole: 'SUPER_ADMIN',
          action: 'SAAS_PAYMENT_RECORDED',
          targetType: 'SAAS_PAYMENT',
          targetId: initialPayment.id,
          details: `Recorded ${formatCurrencyMinor(initialPayment.amountMinor, 'INR')} via ${formatSaasPaymentMethodLabel(initialPayment.paymentMethod)} for ${name} · Ref ${verifiedTxRef} · Invoice ${initialInvoice.invoiceNumber} ${onboardingSettlementNote}`,
        });
      }

      if (params.onBeforeCommit) {
        params.onBeforeCommit();
      }

      // Finalize issued Gym ID only after every record in the transaction succeeded
      gymCodeReservation.commit();
    } catch (err) {
      // Roll back every collection AND the reserved Gym ID sequence counter so
      // failed onboarding attempts never leak or burn sequence numbers.
      gymCodeReservation?.rollback();
      this.gyms.splice(0, this.gyms.length - snapGyms);
      this.users.length = snapUsers;
      this.staff.length = snapStaff;
      this.kiosks.length = snapKiosks;
      this.plans.length = snapPlans;
      this.saasSubscriptions.splice(0, this.saasSubscriptions.length - snapSubs);
      this.saasInvoices.splice(0, this.saasInvoices.length - snapInvoices);
      this.saasPayments.splice(0, this.saasPayments.length - snapPayments);
      this.whatsappConfigs.length = snapWaConfigs;
      this.whatsappWallets.length = snapWaWallets;
      this.backupPolicies.length = snapBackupPolicies;
      this.auditLogs.splice(0, this.auditLogs.length - snapAuditLogs);
      if (!hadOverride) {
        delete this.gymEntitlementOverrides[gymId];
      }
      return {
        ok: false,
        statusCode: 500,
        error:
          err instanceof Error
            ? `Failed to create gym tenant atomically: ${err.message}`
            : 'Failed to create gym tenant atomically.',
      };
    }

    if (idemKey) {
      this.gymCreationIdempotencyCache.set(idemKey, {
        gymId,
        subId,
        invoiceId: initialInvoice?.id ?? null,
        paymentId: initialPayment?.id ?? null,
        ownerUserId,
        ownerReused,
      });
    }

    return {
      ok: true,
      statusCode: 201,
      gym: newGym,
      subscription,
      initialInvoice,
      initialPayment,
      ownerReused,
      idempotentReplay: false,
    };
  }

  createGymForOwner(params: {
    ownerUserId: string;
    name: string;
    address?: string;
    city?: string;
    state?: string;
    country?: string;
    phone?: string;
    email?: string;
    planId?: string;
    billingInterval?: BillingInterval;
    switchToNew?: boolean;
    now?: Date;
  }):
    | { ok: true; gym: GymRecord; subscription: SaasSubscription; sessionUser: AuthSessionUser }
    | { ok: false; statusCode: number; error: string } {
    const owner = this.users.find(
      (u) => u.id === params.ownerUserId && u.role === 'GYM_OWNER' && u.active
    );
    if (!owner) {
      return { ok: false, statusCode: 403, error: 'Only active gym owners can create gyms.' };
    }

    const trimmedName = (params.name ?? '').trim();
    if (trimmedName.length < 2 || trimmedName.length > 120) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Gym name must be between 2 and 120 characters.',
      };
    }

    const now = params.now ?? new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    // Globally unique gymId independent of gym name (allows exact same-name gyms)
    const uniqueSuffix = crypto.randomBytes(5).toString('hex');
    const gymId = `gym-${uniqueSuffix}`;
    const baseSlug = trimmedName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'gym';
    const slug = `${baseSlug}-${uniqueSuffix.slice(0, 6)}`;
    const prefix =
      trimmedName
        .replace(/[^a-zA-Z]/g, '')
        .toUpperCase()
        .slice(0, 3) || 'GYM';

    const requestedPlan = params.planId
      ? this.saasPlans.find((p) => p.id === params.planId && p.isActive)
      : null;
    if (requestedPlan?.isCustomEnterprise) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Enterprise plans are configured with custom limits by Super Admin.',
      };
    }

    const selectedPlan =
      requestedPlan ??
      this.saasPlans.find((p) => p.code === 'GROWTH' && p.isActive && !p.isCustomEnterprise) ??
      this.saasPlans.find((p) => p.isActive && !p.isCustomEnterprise) ??
      this.saasPlans[0];

    const billingInterval: BillingInterval =
      params.billingInterval === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const planPriceMinor = getPlanPriceMinor(selectedPlan, billingInterval, null);

    const rawOwnerState = (params.state ?? '').trim();
    const rawOwnerCity = (params.city ?? '').trim();
    let canonicalOwnerState = rawOwnerState;
    let canonicalOwnerCity = rawOwnerCity;
    if (rawOwnerState || rawOwnerCity) {
      const ownerLocationCheck = validateIndianStateAndCity({
        state: rawOwnerState,
        city: rawOwnerCity,
        extraCitiesByStateCode: this.customCitiesByStateCode,
      });
      if (!ownerLocationCheck.valid) {
        return {
          ok: false,
          statusCode: 400,
          error:
            ownerLocationCheck.stateError ??
            ownerLocationCheck.cityError ??
            'Select a valid Indian State/UT and matching City.',
        };
      }
      canonicalOwnerState = ownerLocationCheck.canonicalState ?? rawOwnerState;
      canonicalOwnerCity = ownerLocationCheck.canonicalCity ?? rawOwnerCity;
    }

    const ownerGymCodeReservation = this.reserveGymCodeForState(canonicalOwnerState);
    const gymCode = ownerGymCodeReservation.gymCode;
    const newGym: GymRecord = {
      id: gymId,
      gymCode,
      name: trimmedName,
      slug,
      ownerUserId: owner.id,
      status: 'TRIAL',
      createdAtIso: todayIso,
      cancelledAtIso: null,
      branches: [{ id: `br-${uniqueSuffix}-main`, name: 'Main Branch', code: 'MAIN' }],
      settings: {
        gymName: trimmedName,
        logoText: trimmedName,
        address: (params.address ?? '').trim(),
        city: canonicalOwnerCity,
        state: canonicalOwnerState,
        country: (params.country ?? '').trim() || 'India',
        phone: (params.phone ?? owner.phone ?? '').trim(),
        email: (params.email ?? owner.email ?? '').trim(),
        timezone: DEFAULT_GYM_TIMEZONE,
        currency: 'INR',
        operatingHours: '5:00 AM – 11:00 PM',
        taxRatePercent: 18,
        maxStaffDiscountPercent: 15,
        freezeRequiresApproval: true,
        allowMultipleCheckInsPerDay: false,
        allowPartialPaymentActivation: false,
        minCheckInIntervalMinutes: 120,
        qrMode: 'ROTATING',
        qrTokenTtlSeconds: 60,
        memberIdPrefix: prefix,
        paymentMethods: ['UPI', 'CARD', 'CASH', 'BANK_TRANSFER', 'ONLINE'],
        notificationsEnabled: true,
      },
    };
    this.gyms.push(newGym);
    ownerGymCodeReservation.commit();

    // Independent 7-day free trial (no card required)
    const trialEndDateIso = addCalendarDays(todayIso, DEFAULT_TRIAL_DAYS);
    const subscription: SaasSubscription = {
      id: this.nextId('sub'),
      gymId,
      planId: selectedPlan.id,
      planName: `${selectedPlan.name} (${billingInterval === 'YEARLY' ? 'Annual' : 'Monthly'})`,
      billingInterval,
      priceMinor: planPriceMinor,
      status: 'TRIAL',
      startDateIso: todayIso,
      endDateIso: trialEndDateIso,
      trialDurationDays: DEFAULT_TRIAL_DAYS,
      gracePeriodDays: DEFAULT_GRACE_PERIOD_DAYS,
      autoRenewAuthorized: false,
    };
    this.saasSubscriptions.push(subscription);

    // Independent default entrance kiosk, membership plan, owner staff record, WhatsApp config/wallet, backup policy
    this.kiosks.push({
      id: `kiosk-${uniqueSuffix}-1`,
      gymId,
      name: 'Main Entrance Kiosk',
      location: newGym.settings.address || 'Front Desk',
      active: true,
      staticTokenVersion: 1,
    });

    this.plans.push({
      id: this.nextId('plan'),
      gymId,
      name: 'Monthly Membership',
      description: 'Standard monthly gym access',
      durationType: 'MONTHLY',
      durationValue: 1,
      priceMinor: 150000,
      discountAllowed: true,
      maxDiscountPercent: 15,
      taxable: true,
      freezeAllowed: true,
      freezeLimitCount: 1,
      maxFreezeDays: 15,
      features: ['Full gym floor access', 'QR kiosk check-in'],
      status: 'ACTIVE',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });

    this.staff.push({
      id: this.nextId('stf'),
      userId: owner.id,
      gymId,
      name: owner.name,
      email: owner.email,
      phone: owner.phone ?? '',
      roleTitle: 'Owner',
      isOwner: true,
      permissions: [...ALL_STAFF_PERMISSIONS],
      maxDiscountPercent: 100,
      status: 'ACTIVE',
      createdAt: now.toISOString(),
    });

    this.whatsappConfigs.push(
      createDefaultWhatsAppConfig(gymId, trimmedName, DEFAULT_GYM_TIMEZONE, now.toISOString())
    );
    this.whatsappWallets.push(createDefaultWhatsAppWallet(gymId, now.toISOString()));
    this.backupPolicies.push(createDefaultBackupPolicy(gymId, now.toISOString()));

    if (params.switchToNew === true) {
      owner.gymId = gymId;
    }

    this.addAuditLog({
      scope: 'GYM',
      gymId,
      actorUserId: owner.id,
      actorName: owner.name,
      actorRole: 'GYM_OWNER',
      action: 'GYM_CREATED',
      targetType: 'GYM',
      targetId: gymId,
      details: `Created new gym "${trimmedName}" (${gymId}) with 7-day free trial on ${selectedPlan.name}.`,
    });

    const sessionUser = this.resolveSessionUser(owner.id)!;
    return { ok: true, gym: newGym, subscription, sessionUser };
  }

  switchOwnerActiveGym(
    ownerUserId: string,
    targetGymId: string
  ):
    | { ok: true; sessionUser: AuthSessionUser; activeGym: GymRecord }
    | { ok: false; statusCode: number; error: string } {
    const owner = this.users.find(
      (u) => u.id === ownerUserId && u.role === 'GYM_OWNER' && u.active
    );
    if (!owner) {
      return { ok: false, statusCode: 403, error: 'Active gym owner account required.' };
    }
    const targetGym = this.gyms.find(
      (g) => g.id === targetGymId && g.ownerUserId === owner.id && !g.deletionState
    );
    if (!targetGym) {
      return {
        ok: false,
        statusCode: 403,
        error: 'You do not have ownership access to the requested gym.',
      };
    }
    if (targetGym.status === 'SUSPENDED' || targetGym.status === 'CANCELLED') {
      return {
        ok: false,
        statusCode: 403,
        error: `Cannot switch to "${targetGym.name}" because it is ${targetGym.status.toLowerCase()}.`,
      };
    }
    owner.gymId = targetGym.id;
    const sessionUser = this.resolveSessionUser(owner.id);
    if (!sessionUser) {
      return { ok: false, statusCode: 403, error: 'Unable to activate requested gym session.' };
    }
    return { ok: true, sessionUser, activeGym: targetGym };
  }

  // =========================================================================
  // MODULES 3 & 4: CENTRAL ENTITLEMENTS, SUBSCRIPTIONS & SUPER ADMIN PLANS
  // =========================================================================

  resolveGymEntitlementsForGym(
    gymId: string,
    now: Date = new Date()
  ): ResolvedGymEntitlements | null {
    const gym = this.gyms.find((g) => g.id === gymId);
    if (!gym) return null;
    const sub = this.saasSubscriptions.find((s) => s.gymId === gymId) ?? null;
    const override = this.gymEntitlementOverrides[gymId] ?? null;
    const todayIso = getGymLocalDateIso(now, gym.settings.timezone || DEFAULT_GYM_TIMEZONE);

    const activeMemberCount = this.members.filter(
      (m) => m.gymId === gymId && m.accountStatus === 'ACTIVE'
    ).length;
    const branchCount = Math.max(1, gym.branches?.length ?? 1);
    const staffCount = this.staff.filter(
      (s) => s.gymId === gymId && !s.isOwner && s.status === 'ACTIVE'
    ).length;

    return resolveGymEntitlements({
      gym,
      subscription: sub,
      plans: this.saasPlans,
      override,
      activeMemberCount,
      branchCount,
      staffCount,
      asOfDateIso: todayIso,
    });
  }

  checkGymFeatureAccess(
    gymId: string,
    feature: EntitlementFeatureKey
  ): { allowed: boolean; planName?: string; error?: string } {
    const ent = this.resolveGymEntitlementsForGym(gymId);
    if (!ent) {
      return { allowed: false, error: 'Gym tenant not found.' };
    }
    if (ent.features[feature]) {
      return { allowed: true, planName: ent.planName };
    }
    return {
      allowed: false,
      planName: ent.planName,
      error: `Your current plan (${ent.planName}) does not include "${feature}". Upgrade your subscription to enable this feature.`,
    };
  }

  getGymRenewalEligibility(
    gymId: string,
    now: Date = new Date()
  ): SaasRenewalEligibility | null {
    const gym = this.gyms.find((g) => g.id === gymId);
    const sub = this.saasSubscriptions.find((s) => s.gymId === gymId);
    if (!gym || !sub) return null;

    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const outstandingMinor = this.saasInvoices
      .filter((inv) => inv.gymId === gymId && inv.status !== 'VOID')
      .reduce(
        (sum, inv) => sum + Math.max(0, Math.round(inv.totalMinor - inv.amountPaidMinor)),
        0
      );
    const pendingPayment =
      this.saasPayments.find(
        (p) =>
          p.gymId === gymId &&
          (p.status === 'PENDING' || p.verificationStatus === 'PENDING_VERIFICATION')
      ) ?? null;

    const evaluated = evaluateRenewalEligibilityWindow({
      gymStatus: gym.status,
      subscriptionStatus: sub.status,
      endDateIso: sub.endDateIso,
      todayIso,
      outstandingMinor,
      hasPendingRenewal: Boolean(pendingPayment),
      windowDays: RENEWAL_ELIGIBILITY_WINDOW_DAYS,
    });

    return {
      ...evaluated,
      hasPendingRenewal: Boolean(pendingPayment),
      pendingPaymentId: pendingPayment?.id ?? null,
      pendingTransactionReference: pendingPayment?.transactionReference ?? null,
      pendingAmountMinor: pendingPayment?.amountMinor ?? null,
      pendingPlanName: pendingPayment?.requestedPlanName ?? sub.planName ?? null,
      pendingBillingInterval:
        pendingPayment?.requestedBillingInterval ?? sub.billingInterval ?? null,
      pendingSubmittedAt: pendingPayment?.createdAt ?? pendingPayment?.paymentDateIso ?? null,
    };
  }

  getGymSubscriptionOverview(gymId: string, now: Date = new Date()) {
    const gym = this.gyms.find((g) => g.id === gymId);
    if (!gym) return null;
    const subscription = this.saasSubscriptions.find((s) => s.gymId === gymId) ?? null;
    const entitlements = this.resolveGymEntitlementsForGym(gymId, now);
    const renewalEligibility = this.getGymRenewalEligibility(gymId, now);
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const gymPayments = this.saasPayments
      .filter((p) => p.gymId === gymId)
      .sort((a, b) => b.paymentDateIso.localeCompare(a.paymentDateIso));
    const reconciledGymInvoices = reconcileSaasInvoices({
      saasInvoices: this.saasInvoices.filter((i) => i.gymId === gymId),
      saasPayments: gymPayments,
      gyms: [gym],
      subscriptions: subscription ? [subscription] : [],
      todayIso,
    }).map((inv) => ({
      ...inv,
      gymCode: gym.gymCode ?? inv.gymCode,
      invoiceNumber: inv.invoiceNumber || inv.id.toUpperCase(),
      planName: inv.planName ?? subscription?.planName ?? 'Subscription',
      billingInterval: inv.billingInterval ?? subscription?.billingInterval ?? null,
      createdAtIso: inv.createdAtIso ?? inv.dueDateIso,
    }));
    const invoices = reconciledGymInvoices.sort((a, b) =>
      (b.createdAtIso ?? b.dueDateIso).localeCompare(a.createdAtIso ?? a.dueDateIso)
    );
    const payments = gymPayments;
    const wallet = this.getOrCreateWhatsAppWallet(gymId);
    const transactions = this.whatsappTransactions
      .filter((t) => t.gymId === gymId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const whatsappCreditPurchases = this.whatsappCreditPurchases
      .filter((p) => p.gymId === gymId)
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
    const whatsappReconciliation = reconcileWhatsAppWalletFromLedger(wallet, transactions);

    return {
      gym: {
        id: gym.id,
        gymCode: gym.gymCode ?? '',
        name: gym.name,
        address: gym.settings.address,
        city: gym.settings.city ?? '',
        state: gym.settings.state ?? '',
        country: gym.settings.country ?? 'India',
        phone: gym.settings.phone,
        helpDeskPhone: gym.settings.helpDeskPhone ?? '',
        status: gym.status,
      },
      subscription,
      entitlements,
      renewalEligibility,
      override: this.gymEntitlementOverrides[gymId] ?? null,
      availablePlans: this.saasPlans.filter((p) => p.isActive),
      invoices,
      payments,
      whatsappWallet: wallet,
      whatsappReconciliation,
      whatsappCreditPacks: APPROVED_WHATSAPP_CREDIT_PACKS,
      whatsappCreditPurchases: whatsappCreditPurchases.slice(0, 25),
      whatsappTransactions: transactions.slice(0, 25),
      planChangeRequests: this.listPlanChangeRequestsForGym(gymId),
      planChangeNotifications: this.listPlanChangeNotificationsForGym(gymId),
    };
  }

  changeGymSubscriptionPlan(params: {
    gymId: string;
    targetPlanId: string;
    billingInterval: BillingInterval;
    confirmExplicit: boolean;
    actor: AuthSessionUser;
    now?: Date;
  }):
    | { ok: true; mode: 'IMMEDIATE_UPGRADE' | 'SCHEDULED_DOWNGRADE'; subscription: SaasSubscription; entitlements: ResolvedGymEntitlements }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error:
          'Gym owners cannot assign or switch plans directly. Please submit a Plan Change Request for Super Admin review and approval.',
      };
    }
    if (!params.confirmExplicit) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Explicit owner confirmation is required before changing subscription plans.',
      };
    }
    const gym = this.gyms.find((g) => g.id === params.gymId);
    const sub = this.saasSubscriptions.find((s) => s.gymId === params.gymId);
    if (!gym || !sub) {
      return { ok: false, statusCode: 404, error: 'Gym subscription not found.' };
    }
    const targetPlan = this.saasPlans.find(
      (p) => p.id === params.targetPlanId && p.isActive
    );
    if (!targetPlan) {
      return { ok: false, statusCode: 404, error: 'Selected plan not found.' };
    }
    if (targetPlan.isCustomEnterprise && params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 400,
        error: 'Enterprise plans are configured with custom limits by GymFlow Super Admin.',
      };
    }

    const currentPlan = findPlanForSubscription(sub, this.saasPlans);
    const now = params.now ?? new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const override = this.gymEntitlementOverrides[gym.id] ?? null;
    const targetInterval: BillingInterval =
      params.billingInterval === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const newPriceMinor = getPlanPriceMinor(targetPlan, targetInterval, override);

    const isUpgrade =
      sub.status === 'TRIAL' ||
      sub.status === 'CANCELLED' ||
      sub.status === 'PAST_DUE' ||
      isPlanUpgrade(currentPlan, targetPlan, sub.billingInterval, targetInterval);

    if (isUpgrade) {
      sub.planId = targetPlan.id;
      sub.planName = `${targetPlan.name} (${targetInterval === 'YEARLY' ? 'Annual' : 'Monthly'})`;
      sub.billingInterval = targetInterval;
      sub.priceMinor = newPriceMinor;
      sub.scheduledPlanId = null;
      sub.scheduledPlanName = null;
      sub.scheduledBillingInterval = null;
      sub.scheduledChangeDateIso = null;
      sub.cancelAtPeriodEnd = false;
      if (sub.status !== 'TRIAL') {
        sub.startDateIso = todayIso;
        sub.endDateIso = computeSubscriptionEndDateIso(todayIso, targetInterval, targetPlan);
        sub.status = 'ACTIVE';
        gym.status = 'ACTIVE';
      }

      this.addAuditLog({
        scope: 'GYM',
        gymId: gym.id,
        actorUserId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action: 'SUBSCRIPTION_PLAN_UPGRADED',
        targetType: 'SUBSCRIPTION',
        targetId: sub.id,
        details: `Upgraded gym "${gym.name}" to ${sub.planName} (${formatCurrencyMinor(newPriceMinor)}).`,
      });

      return {
        ok: true,
        mode: 'IMMEDIATE_UPGRADE',
        subscription: sub,
        entitlements: this.resolveGymEntitlementsForGym(gym.id, now)!,
      };
    }

    // Downgrades are scheduled cleanly for end of current billing period (zero data loss)
    sub.scheduledPlanId = targetPlan.id;
    sub.scheduledPlanName = `${targetPlan.name} (${targetInterval === 'YEARLY' ? 'Annual' : 'Monthly'})`;
    sub.scheduledBillingInterval = targetInterval;
    sub.scheduledChangeDateIso = sub.endDateIso;

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'SUBSCRIPTION_DOWNGRADE_SCHEDULED',
      targetType: 'SUBSCRIPTION',
      targetId: sub.id,
      details: `Scheduled downgrade of "${gym.name}" to ${sub.scheduledPlanName} effective ${sub.endDateIso}. Existing data preserved.`,
    });

    return {
      ok: true,
      mode: 'SCHEDULED_DOWNGRADE',
      subscription: sub,
      entitlements: this.resolveGymEntitlementsForGym(gym.id, now)!,
    };
  }

  cancelGymSubscription(params: {
    gymId: string;
    actor: AuthSessionUser;
    reason?: string;
  }):
    | { ok: true; subscription: SaasSubscription }
    | { ok: false; statusCode: number; error: string } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    const sub = this.saasSubscriptions.find((s) => s.gymId === params.gymId);
    if (!gym || !sub) {
      return { ok: false, statusCode: 404, error: 'Gym subscription not found.' };
    }
    sub.cancelAtPeriodEnd = true;
    sub.autoRenewAuthorized = false;

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'SUBSCRIPTION_CANCEL_SCHEDULED',
      targetType: 'SUBSCRIPTION',
      targetId: sub.id,
      details: `Scheduled subscription cancellation at period end (${sub.endDateIso}). All gym data preserved.${params.reason ? ` Reason: ${params.reason}` : ''}`,
    });
    return { ok: true, subscription: sub };
  }

  renewGymSubscription(params: {
    gymId: string;
    targetPlanId?: string;
    billingInterval?: BillingInterval;
    paymentMethod?: 'UPI' | 'CARD' | 'BANK_TRANSFER' | 'CASH' | 'OTHER';
    transactionReference?: string;
    confirmExplicit: boolean;
    actor: AuthSessionUser;
    now?: Date;
  }):
    | {
        ok: true;
        pendingVerification: boolean;
        subscription: SaasSubscription;
        invoice: SaasInvoiceRecord;
        payment: SaasPaymentRecord;
        renewalEligibility: SaasRenewalEligibility | null;
      }
    | {
        ok: false;
        statusCode: number;
        error: string;
        renewalEligibility?: SaasRenewalEligibility | null;
      } {
    if (!params.confirmExplicit) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Explicit payment confirmation is required to renew a subscription.',
      };
    }
    const gym = this.gyms.find((g) => g.id === params.gymId);
    const sub = this.saasSubscriptions.find((s) => s.gymId === params.gymId);
    if (!gym || !sub) {
      return { ok: false, statusCode: 404, error: 'Gym subscription not found.' };
    }
    if (gym.deletionState) {
      return {
        ok: false,
        statusCode: 409,
        error: 'Cannot submit renewals while tenant deletion is in progress.',
      };
    }
    if (gym.status === 'CANCELLED' || sub.status === 'CANCELLED') {
      return {
        ok: false,
        statusCode: 400,
        error:
          'Cancelled subscriptions cannot be renewed directly. Please contact Super Admin.',
      };
    }

    const now = params.now ?? new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const eligibility = this.getGymRenewalEligibility(gym.id, now);
    if (eligibility?.hasPendingRenewal) {
      return {
        ok: false,
        statusCode: 409,
        error:
          'A renewal payment reference is already pending Super Admin verification for this gym.',
        renewalEligibility: eligibility,
      };
    }
    if (eligibility && !eligibility.eligible) {
      return {
        ok: false,
        statusCode: 400,
        error: eligibility.reason,
        renewalEligibility: eligibility,
      };
    }

    const currentPlan = findPlanForSubscription(sub, this.saasPlans);
    const plan = params.targetPlanId
      ? this.saasPlans.find((p) => p.id === params.targetPlanId && p.isActive) ?? null
      : currentPlan;
    if (!plan) {
      return { ok: false, statusCode: 404, error: 'Selected subscription plan not found.' };
    }
    if (plan.isCustomEnterprise && params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Enterprise plans require Super Admin setup. Please contact support.',
      };
    }

    const interval: BillingInterval = params.billingInterval ?? sub.billingInterval;
    const override = this.gymEntitlementOverrides[gym.id] ?? null;
    const amountMinor = getPlanPriceMinor(plan, interval, override);

    const trimmedRef = (params.transactionReference ?? '').trim();
    if (params.actor.role === 'GYM_OWNER' && trimmedRef.length < 4) {
      return {
        ok: false,
        statusCode: 400,
        error:
          'Please enter a valid UPI / payment reference number (at least 4 characters).',
      };
    }
    if (trimmedRef) {
      const normalizedRef = trimmedRef.toLowerCase();
      const duplicateRef = this.saasPayments.find(
        (p) =>
          p.status !== 'FAILED' &&
          (p.transactionReference ?? '').trim().toLowerCase() === normalizedRef
      );
      if (duplicateRef) {
        return {
          ok: false,
          statusCode: 409,
          error:
            'This payment reference has already been submitted. Please verify the reference number.',
        };
      }
    }

    const baseDate =
      sub.endDateIso > todayIso && sub.status === 'ACTIVE' ? sub.endDateIso : todayIso;
    const newEndDateIso = computeSubscriptionEndDateIso(baseDate, interval, plan);

    const cycleLabel =
      interval === 'YEARLY'
        ? 'Annual'
        : interval === 'MONTHLY'
          ? 'Monthly'
          : interval === 'QUARTERLY'
            ? 'Quarterly'
            : 'Half-Yearly';
    const planSnapshotName = `${plan.name} (${cycleLabel})`;

    // Gym Owner renewal submissions MUST wait for Super Admin verification (never self-activate)
    if (params.actor.role === 'GYM_OWNER') {
      const invoice: SaasInvoiceRecord = {
        id: this.nextId('sinv'),
        invoiceNumber: this.nextSaasInvoiceNumber(todayIso),
        gymId: gym.id,
        subscriptionId: sub.id,
        planId: plan.id,
        planName: planSnapshotName,
        billingInterval: interval,
        createdAtIso: todayIso,
        createdAt: now.toISOString(),
        billingPeriodStartIso: baseDate,
        billingPeriodEndIso: newEndDateIso,
        totalMinor: amountMinor,
        amountPaidMinor: 0,
        status: 'UNPAID',
        dueDateIso: todayIso,
        paidDateIso: null,
      };
      this.saasInvoices.unshift(invoice);

      const payment: SaasPaymentRecord = {
        id: this.nextId('spay'),
        gymId: gym.id,
        subscriptionId: sub.id,
        invoiceId: invoice.id,
        category: 'RECURRING',
        amountMinor,
        refundAmountMinor: 0,
        status: 'PENDING',
        verificationStatus: 'PENDING_VERIFICATION',
        verifiedByName: null,
        verifiedAt: null,
        paymentDateIso: todayIso,
        paymentMethod: params.paymentMethod ?? 'UPI',
        transactionReference: trimmedRef,
        notes: `Owner renewal payment submitted for ${planSnapshotName} — awaiting Super Admin verification.`,
        recordedByUserId: params.actor.id,
        recordedByName: params.actor.name,
        recordedByEmail: params.actor.email,
        createdAt: now.toISOString(),
        requestedPlanId: plan.id,
        requestedPlanName: plan.name,
        requestedBillingInterval: interval,
      };
      this.saasPayments.unshift(payment);

      this.addAuditLog({
        scope: 'GYM',
        gymId: gym.id,
        actorUserId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action: 'SAAS_RENEWAL_SUBMITTED_PENDING_VERIFICATION',
        targetType: 'SAAS_PAYMENT',
        targetId: payment.id,
        details: `Submitted renewal payment (${formatCurrencyMinor(amountMinor)}, Ref: ${trimmedRef}) for ${planSnapshotName}. Awaiting Super Admin verification.`,
      });

      return {
        ok: true,
        pendingVerification: true,
        subscription: sub,
        invoice,
        payment,
        renewalEligibility: this.getGymRenewalEligibility(gym.id, now),
      };
    }

    // Super Admin direct settlement
    const invoice: SaasInvoiceRecord = {
      id: this.nextId('sinv'),
      invoiceNumber: this.nextSaasInvoiceNumber(todayIso),
      gymId: gym.id,
      subscriptionId: sub.id,
      planId: plan.id,
      planName: planSnapshotName,
      billingInterval: interval,
      createdAtIso: todayIso,
      createdAt: now.toISOString(),
      billingPeriodStartIso: baseDate,
      billingPeriodEndIso: newEndDateIso,
      totalMinor: amountMinor,
      amountPaidMinor: amountMinor,
      status: 'PAID',
      dueDateIso: todayIso,
      paidDateIso: todayIso,
    };
    this.saasInvoices.unshift(invoice);

    const payment: SaasPaymentRecord = {
      id: this.nextId('spay'),
      gymId: gym.id,
      subscriptionId: sub.id,
      invoiceId: invoice.id,
      category: 'RECURRING',
      amountMinor,
      refundAmountMinor: 0,
      status: 'SUCCESS',
      verificationStatus: 'VERIFIED',
      verifiedByName: params.actor.name,
      verifiedAt: now.toISOString(),
      paymentDateIso: todayIso,
      paymentMethod: params.paymentMethod ?? 'UPI',
      transactionReference:
        trimmedRef || `REN-${gym.id}-${Date.now().toString(36).toUpperCase()}`,
      notes: `Subscription renewal for ${planSnapshotName}`,
      recordedByUserId: params.actor.id,
      recordedByName: params.actor.name,
      recordedByEmail: params.actor.email,
      createdAt: now.toISOString(),
      requestedPlanId: plan.id,
      requestedPlanName: plan.name,
      requestedBillingInterval: interval,
    };
    this.saasPayments.unshift(payment);

    sub.planId = plan.id;
    sub.planName = planSnapshotName;
    sub.billingInterval = interval;
    sub.priceMinor = amountMinor;
    sub.status = 'ACTIVE';
    sub.startDateIso = todayIso;
    sub.endDateIso = newEndDateIso;
    sub.cancelAtPeriodEnd = false;
    gym.status = 'ACTIVE';

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'SUBSCRIPTION_RENEWED',
      targetType: 'SUBSCRIPTION',
      targetId: sub.id,
      details: `Renewed ${planSnapshotName} for ${formatCurrencyMinor(amountMinor)}. Active through ${newEndDateIso}.`,
    });

    return {
      ok: true,
      pendingVerification: false,
      subscription: sub,
      invoice,
      payment,
      renewalEligibility: this.getGymRenewalEligibility(gym.id, now),
    };
  }

  listSaasPlans(): SaaSPlanDefinition[] {
    return this.saasPlans.map((p) => ({ ...p, features: { ...p.features } }));
  }

  createSaasPlan(
    input: Omit<SaaSPlanDefinition, 'id' | 'updatedAt'>,
    actor: AuthSessionUser
  ): SaaSPlanDefinition {
    const plan: SaaSPlanDefinition = {
      ...input,
      id: `plan-${crypto.randomBytes(4).toString('hex')}`,
      code: input.code.trim().toUpperCase(),
      name: input.name.trim(),
      updatedAt: new Date().toISOString(),
    };
    this.saasPlans.push(plan);
    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: null,
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'SAAS_PLAN_CREATED',
      targetType: 'SAAS_PLAN',
      targetId: plan.id,
      details: `Created SaaS plan "${plan.name}" (${plan.code}).`,
    });
    return plan;
  }

  updateSaasPlan(
    planId: string,
    patch: Partial<Omit<SaaSPlanDefinition, 'id'>>,
    actor: AuthSessionUser
  ): SaaSPlanDefinition | null {
    const plan = this.saasPlans.find((p) => p.id === planId);
    if (!plan) return null;
    if (patch.name !== undefined) plan.name = patch.name.trim();
    if (patch.description !== undefined) plan.description = patch.description.trim();
    if (patch.monthlyPriceMinor !== undefined) {
      plan.monthlyPriceMinor = Math.max(0, Math.round(patch.monthlyPriceMinor));
    }
    if (patch.annualPriceMinor !== undefined) {
      plan.annualPriceMinor = Math.max(0, Math.round(patch.annualPriceMinor));
    }
    if (patch.monthlyDurationDays !== undefined) {
      plan.monthlyDurationDays = Math.max(1, Math.round(patch.monthlyDurationDays));
    }
    if (patch.annualDurationDays !== undefined) {
      plan.annualDurationDays = Math.max(1, Math.round(patch.annualDurationDays));
    }
    if (patch.maxActiveMembers !== undefined) {
      plan.maxActiveMembers =
        patch.maxActiveMembers === null ? null : Math.max(1, Math.round(patch.maxActiveMembers));
    }
    if (patch.maxBranches !== undefined) {
      plan.maxBranches =
        patch.maxBranches === null ? null : Math.max(1, Math.round(patch.maxBranches));
    }
    if (patch.maxStaff !== undefined) {
      plan.maxStaff =
        patch.maxStaff === null ? null : Math.max(0, Math.round(patch.maxStaff));
    }
    if (patch.isActive !== undefined) plan.isActive = Boolean(patch.isActive);
    if (patch.features) {
      plan.features = { ...plan.features, ...patch.features };
    }
    plan.updatedAt = new Date().toISOString();

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: null,
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'SAAS_PLAN_UPDATED',
      targetType: 'SAAS_PLAN',
      targetId: plan.id,
      details: `Updated SaaS plan "${plan.name}" pricing, limits, and entitlements.`,
    });
    return plan;
  }

  previewGymPlanChange(params: {
    gymId: string;
    planId: string;
    billingInterval?: BillingInterval | string;
    override?: Omit<GymEntitlementOverride, 'gymId' | 'updatedAt' | 'updatedBy'> | null;
    now?: Date;
  }):
    | {
        ok: true;
        gymId: string;
        gymCode: string;
        gymName: string;
        gymStatus: GymStatus;
        ownerName: string;
        ownerPhone: string;
        quote: SaasPlanChangeQuote;
      }
    | { ok: false; statusCode: number; error: string } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    const sub = this.saasSubscriptions.find((s) => s.gymId === params.gymId);
    const targetPlan = this.saasPlans.find((p) => p.id === params.planId);
    if (!gym || !sub || !targetPlan) {
      return { ok: false, statusCode: 404, error: 'Gym, subscription, or plan not found.' };
    }
    if (gym.deletionState) {
      return {
        ok: false,
        statusCode: 409,
        error: 'This tenant is locked for deletion and cannot have its plan modified.',
      };
    }
    if (gym.status === 'CANCELLED') {
      return {
        ok: false,
        statusCode: 409,
        error: 'Cannot change plan for a cancelled tenant.',
      };
    }
    if (!targetPlan.isActive) {
      return { ok: false, statusCode: 400, error: 'Cannot assign an inactive plan.' };
    }
    const allowedIntervals: BillingInterval[] = [
      'MONTHLY',
      'YEARLY',
      'QUARTERLY',
      'HALF_YEARLY',
    ];
    if (
      params.billingInterval !== undefined &&
      !allowedIntervals.includes(params.billingInterval as BillingInterval)
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Billing tenure must be Monthly or Annual.',
      };
    }

    const now = params.now ?? new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const currentPlan = findPlanForSubscription(sub, this.saasPlans);
    const targetInterval: BillingInterval =
      (params.billingInterval as BillingInterval | undefined) ?? sub.billingInterval;

    const existingOverride = this.gymEntitlementOverrides[gym.id] ?? null;
    const effectiveOverride: GymEntitlementOverride | null =
      params.override === null
        ? null
        : params.override
          ? {
              ...params.override,
              gymId: gym.id,
              updatedAt: now.toISOString(),
              updatedBy: 'preview',
              ...(targetPlan.isCustomEnterprise
                ? {}
                : {
                    customMonthlyPriceMinor: undefined,
                    customAnnualPriceMinor: undefined,
                  }),
            }
          : existingOverride;

    const targetPriceMinor = getPlanPriceMinor(
      targetPlan,
      targetInterval,
      effectiveOverride
    );

    const quote = calculatePlanChangeQuote({
      gymStatus: gym.status,
      subscription: sub,
      currentPlan,
      targetPlan,
      targetBillingInterval: targetInterval,
      targetPriceMinor,
      todayIso,
    });
    const owner = this.users.find((u) => u.id === gym.ownerUserId) ?? null;

    return {
      ok: true,
      gymId: gym.id,
      gymCode: gym.gymCode ?? gym.id,
      gymName: gym.name,
      gymStatus: gym.status,
      ownerName: owner?.name ?? 'Club Owner',
      ownerPhone: owner?.phone ?? gym.settings.phone ?? '',
      quote,
    };
  }

  assignGymPlanAndOverrides(params: {
    gymId: string;
    planId: string;
    billingInterval?: BillingInterval | string;
    override?: Omit<GymEntitlementOverride, 'gymId' | 'updatedAt' | 'updatedBy'> | null;
    reason?: string;
    paymentMethod?: PaymentMethod | string;
    transactionReference?: string;
    paymentDateIso?: string;
    notes?: string;
    idempotencyKey?: string;
    amountMinor?: number;
    actor: AuthSessionUser;
    now?: Date;
  }):
    | {
        ok: true;
        subscription: SaasSubscription;
        entitlements: ResolvedGymEntitlements;
        gymName: string;
        gymCode: string;
        ownerName: string;
        ownerPhone: string;
        planName: string;
        billingInterval: BillingInterval;
        quote: SaasPlanChangeQuote;
        planChangeRecord: SaasPlanChangeHistoryRecord;
        invoice: SaasInvoiceRecord | null;
        payment: SaasPaymentRecord | null;
      }
    | { ok: false; statusCode: number; error: string; code?: string; quote?: SaasPlanChangeQuote } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    const sub = this.saasSubscriptions.find((s) => s.gymId === params.gymId);
    const plan = this.saasPlans.find((p) => p.id === params.planId);
    if (!gym || !sub || !plan) {
      return { ok: false, statusCode: 404, error: 'Gym, subscription, or plan not found.' };
    }
    if (gym.deletionState) {
      return {
        ok: false,
        statusCode: 409,
        error: 'This tenant is locked for deletion and cannot have its plan modified.',
      };
    }
    if (gym.status === 'CANCELLED') {
      return {
        ok: false,
        statusCode: 409,
        error: 'Cannot assign a plan to a cancelled tenant. Reactivate the tenant first.',
      };
    }
    if (!plan.isActive) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Cannot assign an inactive plan.',
      };
    }

    const allowedIntervals: BillingInterval[] = [
      'MONTHLY',
      'YEARLY',
      'QUARTERLY',
      'HALF_YEARLY',
    ];
    if (
      params.billingInterval !== undefined &&
      !allowedIntervals.includes(params.billingInterval as BillingInterval)
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Billing tenure must be Monthly or Annual.',
      };
    }

    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const currentPlan = findPlanForSubscription(sub, this.saasPlans);
    const previousPlanId = sub.planId ?? currentPlan.id;
    const previousPlanName = currentPlan.name;
    const previousBillingInterval = sub.billingInterval;
    const previousPriceMinor = sub.priceMinor;

    const interval: BillingInterval =
      (params.billingInterval as BillingInterval | undefined) ?? sub.billingInterval;

    // Preview override before committing anything so payment validation runs atomically first
    const candidateOverride: GymEntitlementOverride | null =
      params.override === null
        ? null
        : params.override
          ? {
              ...params.override,
              gymId: gym.id,
              updatedAt: nowIso,
              updatedBy: params.actor.name,
              ...(plan.isCustomEnterprise
                ? {}
                : {
                    customMonthlyPriceMinor: undefined,
                    customAnnualPriceMinor: undefined,
                  }),
            }
          : (this.gymEntitlementOverrides[gym.id] ?? null);

    const targetPriceMinor = getPlanPriceMinor(
      plan,
      interval,
      candidateOverride
    );

    const quote = calculatePlanChangeQuote({
      gymStatus: gym.status,
      subscription: sub,
      currentPlan,
      targetPlan: plan,
      targetBillingInterval: interval,
      targetPriceMinor,
      todayIso,
    });

    // UPGRADE PAYMENT VERIFICATION GATE:
    // Upgrading an active paid subscription with a positive prorated difference requires
    // verified payment details before activating the higher plan and entitlements.
    let createdInvoice: SaasInvoiceRecord | null = null;
    let createdPayment: SaasPaymentRecord | null = null;

    if (quote.requiresPaymentVerification) {
      const allowedMethods: SaasPaymentMethod[] = [
        'UPI',
        'CARD',
        'CASH',
        'BANK_TRANSFER',
        'OTHER',
      ];
      const methodRaw = typeof params.paymentMethod === 'string' ? params.paymentMethod.trim() : '';
      if (!allowedMethods.includes(methodRaw as SaasPaymentMethod)) {
        return {
          ok: false,
          statusCode: 400,
          code: 'UPGRADE_PAYMENT_REQUIRED',
          error: `Upgrading to ${plan.name} requires verified payment of ${formatCurrencyMinor(quote.amountPayableMinor, 'INR')}. Select a payment method and enter the transaction reference.`,
          quote,
        };
      }
      const txRef = typeof params.transactionReference === 'string' ? params.transactionReference.trim() : '';
      if (txRef.length < 3 || txRef.length > 100) {
        return {
          ok: false,
          statusCode: 400,
          code: 'UPGRADE_REFERENCE_REQUIRED',
          error: 'Enter a valid transaction reference (3–100 characters) to verify the upgrade payment.',
          quote,
        };
      }
      const normalizedRef = txRef.toLowerCase();
      const duplicateRef = this.saasPayments.find(
        (p) =>
          p.status !== 'FAILED' &&
          p.status !== 'CANCELLED' &&
          (p.transactionReference ?? '').trim().toLowerCase() === normalizedRef
      );
      if (duplicateRef) {
        return {
          ok: false,
          statusCode: 409,
          code: 'DUPLICATE_TRANSACTION_REFERENCE',
          error: `Transaction reference "${txRef}" has already been recorded on another payment.`,
          quote,
        };
      }
      if (
        params.amountMinor !== undefined &&
        Number.isFinite(params.amountMinor) &&
        Math.round(params.amountMinor) !== quote.amountPayableMinor
      ) {
        return {
          ok: false,
          statusCode: 400,
          code: 'UPGRADE_AMOUNT_MISMATCH',
          error: `Upgrade payment amount must match the server-calculated difference of ${formatCurrencyMinor(quote.amountPayableMinor, 'INR')}.`,
          quote,
        };
      }

      const paymentDateIso =
        params.paymentDateIso && isValidIsoDate(params.paymentDateIso)
          ? params.paymentDateIso
          : todayIso;

      const invoiceId = this.nextId('sinv');
      const paymentId = this.nextId('spay');
      const invoiceNumber = this.nextSaasInvoiceNumber(todayIso);
      const intervalLabel =
        interval === 'YEARLY'
          ? 'Annual'
          : interval === 'MONTHLY'
            ? 'Monthly'
            : interval === 'QUARTERLY'
              ? 'Quarterly'
              : 'Half-Yearly';

      createdInvoice = {
        id: invoiceId,
        invoiceNumber,
        gymId: gym.id,
        gymCode: gym.gymCode,
        subscriptionId: sub.id,
        planId: plan.id,
        planName: `${plan.name} (${intervalLabel}) · Plan Upgrade`,
        billingInterval: interval,
        createdAtIso: todayIso,
        createdAt: nowIso,
        billingPeriodStartIso: todayIso,
        billingPeriodEndIso: quote.newPeriodEndDateIso,
        totalMinor: quote.amountPayableMinor,
        amountPaidMinor: quote.amountPayableMinor,
        status: 'PAID',
        dueDateIso: todayIso,
        paidDateIso: paymentDateIso,
      };

      createdPayment = {
        id: paymentId,
        gymId: gym.id,
        subscriptionId: sub.id,
        invoiceId,
        amountMinor: quote.amountPayableMinor,
        refundAmountMinor: 0,
        category: 'RECURRING',
        paymentMethod: methodRaw as SaasPaymentMethod,
        paymentDateIso,
        transactionReference: txRef,
        notes:
          (params.notes ?? '').trim() ||
          `Prorated plan upgrade from ${currentPlan.name} (${previousBillingInterval}) to ${plan.name} (${interval})`,
        idempotencyKey: params.idempotencyKey?.trim() || undefined,
        status: 'SUCCESS',
        verificationStatus: 'VERIFIED',
        verifiedAt: nowIso,
        verifiedByName: params.actor.name,
        requestedPlanId: plan.id,
        requestedPlanName: plan.name,
        requestedBillingInterval: interval,
        recordedByUserId: params.actor.id,
        recordedByName: params.actor.name,
        createdAt: nowIso,
      };
    }

    // Commit override changes
    if (params.override === null) {
      delete this.gymEntitlementOverrides[gym.id];
    } else if (candidateOverride) {
      this.gymEntitlementOverrides[gym.id] = candidateOverride;
    }

    const authoritativePriceMinor = quote.targetPriceMinor;
    const intervalLabel =
      interval === 'YEARLY'
        ? 'Annual'
        : interval === 'MONTHLY'
          ? 'Monthly'
          : interval === 'QUARTERLY'
            ? 'Quarterly'
            : 'Half-Yearly';

    // Preserve subscription status & gym status — assigning a plan NEVER bypasses unpaid onboarding
    sub.planId = plan.id;
    sub.planName = `${plan.name} (${intervalLabel})`;
    sub.billingInterval = interval;
    sub.priceMinor = authoritativePriceMinor;
    if (quote.changeType === 'UPGRADE' && quote.requiresPaymentVerification) {
      sub.endDateIso = quote.newPeriodEndDateIso;
      sub.scheduledPlanId = null;
      sub.scheduledPlanName = null;
      sub.scheduledBillingInterval = null;
      sub.scheduledChangeDateIso = null;
    } else if (quote.changeType === 'DOWNGRADE') {
      // Immediate downgrade: ₹0 refund/credit, keep existing billing period end date, preserve all gym data
      sub.scheduledPlanId = null;
      sub.scheduledPlanName = null;
      sub.scheduledBillingInterval = null;
      sub.scheduledChangeDateIso = null;
    }

    if (createdInvoice) {
      this.saasInvoices.unshift(createdInvoice);
    }
    if (createdPayment) {
      this.saasPayments.unshift(createdPayment);
    }

    // If this tenant has an unpaid initial onboarding invoice (zero paid), sync its amount to the newly assigned plan
    if (sub.status === 'PAST_DUE' && gym.status === 'SUSPENDED' && authoritativePriceMinor > 0) {
      const unpaidPendingInvoices = this.saasInvoices.filter(
        (i) => i.gymId === gym.id && i.status === 'UNPAID' && i.amountPaidMinor === 0
      );
      if (
        unpaidPendingInvoices.length === 1 &&
        unpaidPendingInvoices[0].dueDateIso >= todayIso
      ) {
        unpaidPendingInvoices[0].totalMinor = authoritativePriceMinor;
        unpaidPendingInvoices[0].planId = plan.id;
        unpaidPendingInvoices[0].planName = sub.planName;
        unpaidPendingInvoices[0].billingInterval = interval;
      }
    }

    const planChangeRecord: SaasPlanChangeHistoryRecord = {
      id: this.nextId('pch'),
      gymId: gym.id,
      gymCode: gym.gymCode,
      gymName: gym.name,
      changeType: quote.changeType,
      previousPlanId,
      previousPlanName,
      previousBillingInterval,
      previousPriceMinor,
      newPlanId: plan.id,
      newPlanName: plan.name,
      newBillingInterval: interval,
      newPriceMinor: authoritativePriceMinor,
      remainingDays: quote.remainingDays,
      cycleDays: quote.cycleDays,
      prorationCreditMinor: quote.prorationCreditMinor,
      amountPayableMinor: quote.amountPayableMinor,
      amountChargedMinor: createdPayment ? createdPayment.amountMinor : 0,
      refundIssuedMinor: 0,
      financialTreatmentNote: quote.financialTreatmentNote,
      effectiveDateIso: quote.effectiveDateIso,
      invoiceId: createdInvoice?.id ?? null,
      paymentId: createdPayment?.id ?? null,
      transactionReference: createdPayment?.transactionReference ?? null,
      reason: (params.reason ?? '').trim() || undefined,
      changedByUserId: params.actor.id,
      changedByName: params.actor.name,
      createdAt: nowIso,
    };
    this.saasPlanChangeHistory.unshift(planChangeRecord);

    const auditAction =
      quote.changeType === 'UPGRADE'
        ? 'GYM_PLAN_UPGRADED'
        : quote.changeType === 'DOWNGRADE'
          ? 'GYM_PLAN_DOWNGRADED'
          : 'GYM_PLAN_ASSIGNED';

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: auditAction,
      targetType: 'GYM',
      targetId: gym.id,
      details: `${quote.changeType}: "${previousPlanName}" (${previousBillingInterval}) -> "${plan.name}" (${interval}) for "${gym.name}" (${gym.gymCode ?? gym.id}). ${quote.financialTreatmentNote}${createdPayment?.transactionReference ? ` · Ref ${createdPayment.transactionReference}` : ''}${params.reason?.trim() ? ` · Reason: ${params.reason.trim()}` : ''}`,
    });

    const owner = this.users.find((u) => u.id === gym.ownerUserId) ?? null;

    return {
      ok: true,
      subscription: sub,
      entitlements: this.resolveGymEntitlementsForGym(gym.id)!,
      gymName: gym.name,
      gymCode: gym.gymCode ?? gym.id,
      ownerName: owner?.name ?? 'Club Owner',
      ownerPhone: owner?.phone ?? gym.settings.phone ?? '',
      planName: plan.name,
      billingInterval: interval,
      quote,
      planChangeRecord,
      invoice: createdInvoice,
      payment: createdPayment,
    };
  }

  // =========================================================================
  // MODULE 4B: PLAN CHANGE REQUESTS & WELCOME NOTIFICATIONS
  // =========================================================================

  private nextPlanChangeRequestNumber(dateIso: string): string {
    const year = /^\d{4}/.test(dateIso) ? dateIso.slice(0, 4) : '2026';
    const existing = new Set(
      this.saasPlanChangeRequests.map((r) => r.requestNumber.toUpperCase())
    );
    let candidate = '';
    do {
      this.planChangeRequestSeq += 1;
      candidate = `PCR-${year}-${String(this.planChangeRequestSeq).padStart(4, '0')}`;
    } while (existing.has(candidate));
    return candidate;
  }

  private extractEnabledFeatureList(
    features: Record<EntitlementFeatureKey, boolean>
  ): Array<{ key: EntitlementFeatureKey; label: string }> {
    return ENTITLEMENT_FEATURE_METADATA.filter((item) => Boolean(features[item.key])).map(
      (item) => ({
        key: item.key,
        label: item.label,
      })
    );
  }

  private isDuplicateSaasTransactionRef(
    normalizedRef: string,
    excludeRequestId?: string
  ): boolean {
    const paymentConflict = this.saasPayments.some(
      (p) =>
        p.status !== 'FAILED' &&
        (p.transactionReference ?? '').trim().toUpperCase() === normalizedRef
    );
    if (paymentConflict) return true;
    const requestConflict = this.saasPlanChangeRequests.some(
      (r) =>
        r.id !== excludeRequestId &&
        r.status !== 'REJECTED' &&
        r.status !== 'CANCELLED' &&
        ((r.transactionReference ?? '').trim().toUpperCase() === normalizedRef ||
          (r.verifiedTransactionReference ?? '').trim().toUpperCase() === normalizedRef)
    );
    return requestConflict;
  }

  private enrichPlanChangeRequest(
    record: PlanChangeRequestRecord
  ): PlanChangeRequestRecord {
    const gym = this.gyms.find((g) => g.id === record.gymId) ?? null;
    const owner = gym
      ? this.users.find((u) => u.id === gym.ownerUserId) ?? null
      : this.users.find((u) => u.id === record.ownerUserId) ?? null;
    return {
      ...record,
      gymCode: gym?.gymCode ?? record.gymCode,
      gymName: gym?.name ?? record.gymName,
      ownerName: owner?.name ?? record.ownerName,
      ownerPhone: owner?.phone ?? gym?.settings.phone ?? record.ownerPhone,
      ownerEmail: owner?.email ?? gym?.settings.email ?? record.ownerEmail,
    };
  }

  listPlanChangeRequestsForGym(gymId: string): PlanChangeRequestRecord[] {
    return this.saasPlanChangeRequests
      .filter((r) => r.gymId === gymId)
      .map((r) => this.enrichPlanChangeRequest(r))
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
  }

  listAllPlanChangeRequestsForSuperAdmin(): PlanChangeRequestRecord[] {
    return this.saasPlanChangeRequests
      .map((r) => this.enrichPlanChangeRequest(r))
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
  }

  getPendingPlanChangeWelcomeForGym(
    gymId: string,
    ownerUserId?: string
  ): PlanChangeWelcomeNotification | null {
    const match = this.planChangeWelcomeNotifications.find(
      (n) =>
        n.gymId === gymId &&
        n.dismissedAt === null &&
        (!ownerUserId || n.ownerUserId === ownerUserId)
    );
    return match ? { ...match } : null;
  }

  listPlanChangeNotificationsForGym(gymId: string): PlanChangeWelcomeNotification[] {
    return this.planChangeWelcomeNotifications
      .filter((n) => n.gymId === gymId)
      .map((n) => ({ ...n }))
      .sort((a, b) => b.approvedAt.localeCompare(a.approvedAt));
  }

  previewGymPlanChangeRequest(params: {
    gymId: string;
    targetPlanId: string;
    targetBillingInterval: BillingInterval;
    now?: Date;
  }):
    | {
        ok: true;
        quote: SaasPlanChangeQuote;
        targetPlan: SaaSPlanDefinition;
        requestedEnabledFeatures: Array<{ key: EntitlementFeatureKey; label: string }>;
        requestedLimits: {
          maxActiveMembers: number | null;
          maxStaff: number | null;
          maxBranches: number | null;
        };
        hasActiveRequest: boolean;
        activeRequest: PlanChangeRequestRecord | null;
      }
    | { ok: false; statusCode: number; error: string } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) {
      return { ok: false, statusCode: 404, error: 'Gym tenant not found.' };
    }
    if (gym.status === 'CANCELLED' || gym.deletionState) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Cancelled or deleted gyms cannot request plan changes.',
      };
    }
    const targetPlan = this.saasPlans.find(
      (p) => p.id === params.targetPlanId && p.isActive
    );
    if (!targetPlan) {
      return { ok: false, statusCode: 404, error: 'Selected plan not found.' };
    }
    if (targetPlan.isCustomEnterprise) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Enterprise plans are configured directly with GymFlow sales & support.',
      };
    }
    const now = params.now ?? new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const sub = this.saasSubscriptions.find((s) => s.gymId === gym.id) ?? null;
    const currentPlan = sub ? findPlanForSubscription(sub, this.saasPlans) : null;
    const targetInterval: BillingInterval =
      params.targetBillingInterval === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const override = this.gymEntitlementOverrides[gym.id] ?? null;

    if (
      sub &&
      currentPlan &&
      currentPlan.id === targetPlan.id &&
      sub.billingInterval === targetInterval &&
      sub.status === 'ACTIVE'
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Your gym is already subscribed to this plan and billing period.',
      };
    }

    const quote = calculatePlanChangeQuote({
      gymStatus: gym.status,
      subscription: sub,
      currentPlan,
      targetPlan,
      targetBillingInterval: targetInterval,
      targetPriceMinor: getPlanPriceMinor(targetPlan, targetInterval, override),
      todayIso,
    });

    const activeRequest =
      this.saasPlanChangeRequests.find(
        (r) =>
          r.gymId === gym.id &&
          (r.status === 'PENDING' || r.status === 'PAYMENT_AWAITING_VERIFICATION')
      ) ?? null;

    return {
      ok: true,
      quote,
      targetPlan,
      requestedEnabledFeatures: this.extractEnabledFeatureList(targetPlan.features),
      requestedLimits: {
        maxActiveMembers: override?.maxActiveMembers ?? targetPlan.maxActiveMembers,
        maxStaff: override?.maxStaff ?? targetPlan.maxStaff,
        maxBranches: override?.maxBranches ?? targetPlan.maxBranches,
      },
      hasActiveRequest: Boolean(activeRequest),
      activeRequest: activeRequest ? this.enrichPlanChangeRequest(activeRequest) : null,
    };
  }

  createPlanChangeRequest(params: {
    gymId: string;
    targetPlanId: string;
    targetBillingInterval: BillingInterval;
    transactionReference?: string;
    paymentMethod?: SaasPaymentMethod;
    paymentDateIso?: string;
    notes?: string;
    confirmExplicit: boolean;
    actor: AuthSessionUser;
    now?: Date;
  }):
    | { ok: true; request: PlanChangeRequestRecord; quote: SaasPlanChangeQuote }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'GYM_OWNER') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only authenticated Gym Owners can submit plan change requests.',
      };
    }
    if (!params.confirmExplicit) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Explicit confirmation is required before submitting a plan change request.',
      };
    }
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym || gym.ownerUserId !== params.actor.id) {
      return {
        ok: false,
        statusCode: 403,
        error: 'You can only submit plan change requests for a gym you own.',
      };
    }
    const existingActive = this.saasPlanChangeRequests.find(
      (r) =>
        r.gymId === gym.id &&
        (r.status === 'PENDING' || r.status === 'PAYMENT_AWAITING_VERIFICATION')
    );
    if (existingActive) {
      return {
        ok: false,
        statusCode: 409,
        error: `An active plan change request (${existingActive.requestNumber}) is already open for this gym. Cancel it before submitting a new request.`,
      };
    }

    const now = params.now ?? new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const preview = this.previewGymPlanChangeRequest({
      gymId: gym.id,
      targetPlanId: params.targetPlanId,
      targetBillingInterval: params.targetBillingInterval,
      now,
    });
    if (!preview.ok) return preview;

    const { quote, targetPlan, requestedEnabledFeatures, requestedLimits } = preview;

    const rawTxRef = (params.transactionReference ?? '').trim();
    let cleanedTxRef: string | null = null;
    let paymentMethod: SaasPaymentMethod | null = null;
    let paymentDateIso: string | null = null;

    if (rawTxRef) {
      if (!quote.requiresPaymentVerification || quote.amountPayableMinor <= 0) {
        return {
          ok: false,
          statusCode: 400,
          error: 'No payment reference is required because ₹0 is payable for this plan change.',
        };
      }
      if (rawTxRef.length < 3 || rawTxRef.length > 100) {
        return {
          ok: false,
          statusCode: 400,
          error: 'Transaction reference must be between 3 and 100 characters.',
        };
      }
      const normalizedRef = rawTxRef.toUpperCase();
      if (this.isDuplicateSaasTransactionRef(normalizedRef)) {
        return {
          ok: false,
          statusCode: 409,
          error: `Transaction reference "${rawTxRef}" has already been used for another payment or request.`,
        };
      }
      const allowedMethods: SaasPaymentMethod[] = [
        'UPI',
        'BANK_TRANSFER',
        'CARD',
        'CASH',
        'OTHER',
      ];
      paymentMethod =
        params.paymentMethod && allowedMethods.includes(params.paymentMethod)
          ? params.paymentMethod
          : 'UPI';
      const candidateDate = (params.paymentDateIso ?? '').trim() || todayIso;
      if (!isValidIsoDate(candidateDate) || candidateDate > todayIso) {
        return {
          ok: false,
          statusCode: 400,
          error: 'Payment date must be a valid date and cannot be in the future.',
        };
      }
      cleanedTxRef = rawTxRef;
      paymentDateIso = candidateDate;
    }

    const ownerNotes = (params.notes ?? '').trim().slice(0, 500) || null;
    const owner = this.users.find((u) => u.id === gym.ownerUserId) ?? null;
    const nowIso = now.toISOString();
    const requestNumber = this.nextPlanChangeRequestNumber(todayIso);
    const status =
      quote.requiresPaymentVerification && cleanedTxRef
        ? 'PAYMENT_AWAITING_VERIFICATION'
        : 'PENDING';

    const record: PlanChangeRequestRecord = {
      id: this.nextId('pcr'),
      requestNumber,
      gymId: gym.id,
      gymCode: gym.gymCode ?? gym.id,
      gymName: gym.name,
      ownerUserId: params.actor.id,
      ownerName: owner?.name ?? params.actor.name,
      ownerPhone: owner?.phone ?? gym.settings.phone ?? '',
      ownerEmail: owner?.email ?? params.actor.email,
      currentPlanId: quote.currentPlanId,
      currentPlanName: quote.currentPlanName,
      currentBillingInterval: quote.currentBillingInterval ?? 'MONTHLY',
      requestedPlanId: targetPlan.id,
      requestedPlanName: targetPlan.name,
      requestedBillingInterval: quote.targetBillingInterval,
      changeType: quote.changeType,
      currentPlanPriceMinor: quote.currentPriceMinor,
      requestedPlanPriceMinor: quote.targetPriceMinor,
      prorationCreditMinor: quote.prorationCreditMinor,
      amountPayableMinor: quote.amountPayableMinor,
      refundIssuedMinor: quote.refundIssuedMinor,
      requiresPaymentVerification: quote.requiresPaymentVerification,
      financialTreatmentNote: quote.financialTreatmentNote,
      addedFeatures: quote.addedFeatures,
      removedFeatures: quote.removedFeatures,
      requestedEnabledFeatures,
      requestedLimits,
      transactionReference: cleanedTxRef,
      paymentMethod,
      paymentDateIso,
      ownerNotes,
      paymentVerificationState: quote.requiresPaymentVerification
        ? 'UNVERIFIED'
        : 'NOT_REQUIRED',
      verifiedAmountMinor: null,
      verifiedPaymentMethod: null,
      verifiedPaymentDateIso: null,
      verifiedTransactionReference: null,
      verifiedByUserId: null,
      verifiedByName: null,
      verifiedAt: null,
      verificationNotes: null,
      status,
      requestedAt: nowIso,
      requestedDateIso: todayIso,
      effectiveDateIso: null,
      newPeriodEndDateIso: null,
      approvedByUserId: null,
      approvedByName: null,
      approvedAt: null,
      rejectedByUserId: null,
      rejectedByName: null,
      rejectedAt: null,
      rejectionReason: null,
      cancelledByUserId: null,
      cancelledByName: null,
      cancelledAt: null,
      invoiceId: null,
      invoiceNumber: null,
      paymentId: null,
      planChangeHistoryId: null,
    };

    this.saasPlanChangeRequests.unshift(record);

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'PLAN_CHANGE_REQUEST_CREATED',
      targetType: 'PLAN_CHANGE_REQUEST',
      targetId: record.id,
      details: `${record.requestNumber}: ${quote.changeType} requested from "${quote.currentPlanName}" to "${targetPlan.name}" (${quote.targetBillingInterval}). Payable: ${formatCurrencyMinor(quote.amountPayableMinor, 'INR')}.${cleanedTxRef ? ` Ref: ${cleanedTxRef}` : ''}`,
    });

    return { ok: true, request: this.enrichPlanChangeRequest(record), quote };
  }

  submitPlanChangeRequestPaymentRef(params: {
    gymId: string;
    requestId: string;
    transactionReference: string;
    paymentMethod?: SaasPaymentMethod;
    paymentDateIso?: string;
    notes?: string;
    actor: AuthSessionUser;
    now?: Date;
  }):
    | { ok: true; request: PlanChangeRequestRecord }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'GYM_OWNER') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only authenticated Gym Owners can submit payment references for their requests.',
      };
    }
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym || gym.ownerUserId !== params.actor.id) {
      return { ok: false, statusCode: 403, error: 'Cross-gym access denied.' };
    }
    const req = this.saasPlanChangeRequests.find(
      (r) => r.id === params.requestId && r.gymId === gym.id
    );
    if (!req) {
      return { ok: false, statusCode: 404, error: 'Plan change request not found.' };
    }
    if (req.status !== 'PENDING' && req.status !== 'PAYMENT_AWAITING_VERIFICATION') {
      return {
        ok: false,
        statusCode: 409,
        error: `Cannot update payment reference on a ${req.status.toLowerCase()} request.`,
      };
    }
    if (req.paymentVerificationState === 'VERIFIED') {
      return {
        ok: false,
        statusCode: 409,
        error: 'Payment has already been verified by Super Admin.',
      };
    }
    if (!req.requiresPaymentVerification || req.amountPayableMinor <= 0) {
      return {
        ok: false,
        statusCode: 400,
        error: 'This request does not require payment verification.',
      };
    }

    const rawTxRef = (params.transactionReference ?? '').trim();
    if (rawTxRef.length < 3 || rawTxRef.length > 100) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Transaction reference must be between 3 and 100 characters.',
      };
    }
    const normalizedRef = rawTxRef.toUpperCase();
    if (this.isDuplicateSaasTransactionRef(normalizedRef, req.id)) {
      return {
        ok: false,
        statusCode: 409,
        error: `Transaction reference "${rawTxRef}" has already been used for another payment or request.`,
      };
    }

    const now = params.now ?? new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const allowedMethods: SaasPaymentMethod[] = [
      'UPI',
      'BANK_TRANSFER',
      'CARD',
      'CASH',
      'OTHER',
    ];
    const method: SaasPaymentMethod =
      params.paymentMethod && allowedMethods.includes(params.paymentMethod)
        ? params.paymentMethod
        : 'UPI';
    const paymentDateIso = (params.paymentDateIso ?? '').trim() || todayIso;
    if (!isValidIsoDate(paymentDateIso) || paymentDateIso > todayIso) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Payment date must be a valid date and cannot be in the future.',
      };
    }

    req.transactionReference = rawTxRef;
    req.paymentMethod = method;
    req.paymentDateIso = paymentDateIso;
    if (params.notes !== undefined) {
      req.ownerNotes = params.notes.trim().slice(0, 500) || req.ownerNotes;
    }
    req.status = 'PAYMENT_AWAITING_VERIFICATION';
    req.paymentVerificationState = 'UNVERIFIED';

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'PLAN_CHANGE_PAYMENT_REF_SUBMITTED',
      targetType: 'PLAN_CHANGE_REQUEST',
      targetId: req.id,
      details: `${req.requestNumber}: Payment reference "${rawTxRef}" (${formatSaasPaymentMethodLabel(method)}) submitted for Super Admin verification.`,
    });

    return { ok: true, request: this.enrichPlanChangeRequest(req) };
  }

  cancelPlanChangeRequest(params: {
    gymId: string;
    requestId: string;
    actor: AuthSessionUser;
    now?: Date;
  }):
    | { ok: true; request: PlanChangeRequestRecord }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'GYM_OWNER') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only authenticated Gym Owners can cancel their plan change requests.',
      };
    }
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym || gym.ownerUserId !== params.actor.id) {
      return { ok: false, statusCode: 403, error: 'Cross-gym access denied.' };
    }
    const req = this.saasPlanChangeRequests.find(
      (r) => r.id === params.requestId && r.gymId === gym.id
    );
    if (!req) {
      return { ok: false, statusCode: 404, error: 'Plan change request not found.' };
    }
    if (req.status !== 'PENDING' && req.status !== 'PAYMENT_AWAITING_VERIFICATION') {
      return {
        ok: false,
        statusCode: 409,
        error: `Only pending requests can be cancelled. Current status: ${req.status}.`,
      };
    }

    const now = params.now ?? new Date();
    req.status = 'CANCELLED';
    req.cancelledByUserId = params.actor.id;
    req.cancelledByName = params.actor.name;
    req.cancelledAt = now.toISOString();

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'PLAN_CHANGE_REQUEST_CANCELLED',
      targetType: 'PLAN_CHANGE_REQUEST',
      targetId: req.id,
      details: `${req.requestNumber}: Plan change request to "${req.requestedPlanName}" cancelled by Gym Owner.`,
    });

    return { ok: true, request: this.enrichPlanChangeRequest(req) };
  }

  verifyPlanChangeRequestPayment(params: {
    requestId: string;
    paymentMethod: SaasPaymentMethod;
    paymentDateIso: string;
    transactionReference: string;
    amountMinor: number;
    notes?: string;
    actor: AuthSessionUser;
    now?: Date;
  }):
    | { ok: true; request: PlanChangeRequestRecord; quote: SaasPlanChangeQuote }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only Super Admin can verify plan change payments.',
      };
    }
    const req = this.saasPlanChangeRequests.find((r) => r.id === params.requestId);
    if (!req) {
      return { ok: false, statusCode: 404, error: 'Plan change request not found.' };
    }
    if (req.status !== 'PENDING' && req.status !== 'PAYMENT_AWAITING_VERIFICATION') {
      return {
        ok: false,
        statusCode: 409,
        error: `Cannot verify payment on a ${req.status.toLowerCase()} request.`,
      };
    }

    const now = params.now ?? new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const gym = this.gyms.find((g) => g.id === req.gymId);
    const sub = this.saasSubscriptions.find((s) => s.gymId === req.gymId) ?? null;
    const currentPlan = sub ? findPlanForSubscription(sub, this.saasPlans) : null;
    const targetPlan = this.saasPlans.find(
      (p) => p.id === req.requestedPlanId && p.isActive
    );
    if (!gym || !targetPlan) {
      return { ok: false, statusCode: 404, error: 'Target gym or plan no longer exists.' };
    }

    const override = this.gymEntitlementOverrides[gym.id] ?? null;
    const quote = calculatePlanChangeQuote({
      gymStatus: gym.status,
      subscription: sub,
      currentPlan,
      targetPlan,
      targetBillingInterval: req.requestedBillingInterval,
      targetPriceMinor: getPlanPriceMinor(
        targetPlan,
        req.requestedBillingInterval,
        override
      ),
      todayIso,
    });

    if (!quote.requiresPaymentVerification || quote.amountPayableMinor <= 0) {
      return {
        ok: false,
        statusCode: 400,
        error: 'No payment verification is required for this plan change request.',
      };
    }

    const allowedMethods: SaasPaymentMethod[] = [
      'UPI',
      'BANK_TRANSFER',
      'CARD',
      'CASH',
      'OTHER',
    ];
    if (!allowedMethods.includes(params.paymentMethod)) {
      return { ok: false, statusCode: 400, error: 'Select a valid payment method.' };
    }

    const paymentDateIso = (params.paymentDateIso ?? '').trim();
    if (!isValidIsoDate(paymentDateIso) || paymentDateIso > todayIso) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Payment date must be a valid date and cannot be in the future.',
      };
    }

    const txRef = (params.transactionReference ?? '').trim();
    if (txRef.length < 3 || txRef.length > 100) {
      return {
        ok: false,
        statusCode: 400,
        error: 'A valid transaction reference (3–100 characters) is required to verify payment.',
      };
    }
    const normalizedRef = txRef.toUpperCase();
    if (this.isDuplicateSaasTransactionRef(normalizedRef, req.id)) {
      return {
        ok: false,
        statusCode: 409,
        error: `Transaction reference "${txRef}" has already been recorded on another payment or request.`,
      };
    }

    const amountMinor = Math.round(Number(params.amountMinor));
    if (!Number.isFinite(amountMinor) || amountMinor !== quote.amountPayableMinor) {
      return {
        ok: false,
        statusCode: 400,
        error: `Verified payment amount must exactly match the server-calculated payable amount (${formatCurrencyMinor(quote.amountPayableMinor, 'INR')}).`,
      };
    }

    req.amountPayableMinor = quote.amountPayableMinor;
    req.prorationCreditMinor = quote.prorationCreditMinor;
    req.financialTreatmentNote = quote.financialTreatmentNote;
    req.transactionReference = txRef;
    req.paymentMethod = params.paymentMethod;
    req.paymentDateIso = paymentDateIso;
    req.paymentVerificationState = 'VERIFIED';
    req.verifiedAmountMinor = quote.amountPayableMinor;
    req.verifiedPaymentMethod = params.paymentMethod;
    req.verifiedPaymentDateIso = paymentDateIso;
    req.verifiedTransactionReference = txRef;
    req.verifiedByUserId = params.actor.id;
    req.verifiedByName = params.actor.name;
    req.verifiedAt = now.toISOString();
    req.verificationNotes = (params.notes ?? '').trim().slice(0, 500) || null;
    req.status = 'PAYMENT_AWAITING_VERIFICATION';

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'PLAN_CHANGE_PAYMENT_VERIFIED',
      targetType: 'PLAN_CHANGE_REQUEST',
      targetId: req.id,
      details: `${req.requestNumber}: Verified ${formatCurrencyMinor(quote.amountPayableMinor, 'INR')} via ${formatSaasPaymentMethodLabel(params.paymentMethod)} (Ref: ${txRef}) for "${gym.name}".`,
    });

    return { ok: true, request: this.enrichPlanChangeRequest(req), quote };
  }

  approvePlanChangeRequest(params: {
    requestId: string;
    confirmExplicit: boolean;
    notes?: string;
    actor: AuthSessionUser;
    now?: Date;
  }):
    | {
        ok: true;
        request: PlanChangeRequestRecord;
        subscription: SaasSubscription;
        entitlements: ResolvedGymEntitlements;
        quote: SaasPlanChangeQuote;
        invoice: SaasInvoiceRecord | null;
        payment: SaasPaymentRecord | null;
        planChangeRecord: SaasPlanChangeHistoryRecord;
        welcomeNotification: PlanChangeWelcomeNotification;
      }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only Super Admin can approve plan change requests.',
      };
    }
    if (!params.confirmExplicit) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Explicit Super Admin confirmation is required before approving a plan change.',
      };
    }

    const req = this.saasPlanChangeRequests.find((r) => r.id === params.requestId);
    if (!req) {
      return { ok: false, statusCode: 404, error: 'Plan change request not found.' };
    }
    if (req.status === 'APPROVED') {
      return {
        ok: false,
        statusCode: 409,
        error: `Plan change request ${req.requestNumber} has already been approved.`,
      };
    }
    if (req.status !== 'PENDING' && req.status !== 'PAYMENT_AWAITING_VERIFICATION') {
      return {
        ok: false,
        statusCode: 409,
        error: `Cannot approve a ${req.status.toLowerCase()} plan change request.`,
      };
    }

    const now = params.now ?? new Date();
    const todayIso = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE);
    const gym = this.gyms.find((g) => g.id === req.gymId);
    const sub = this.saasSubscriptions.find((s) => s.gymId === req.gymId) ?? null;
    const currentPlan = sub ? findPlanForSubscription(sub, this.saasPlans) : null;
    const targetPlan = this.saasPlans.find(
      (p) => p.id === req.requestedPlanId && p.isActive
    );
    if (!gym || !targetPlan) {
      return { ok: false, statusCode: 404, error: 'Target gym or plan no longer exists.' };
    }

    const override = this.gymEntitlementOverrides[gym.id] ?? null;
    const liveQuote = calculatePlanChangeQuote({
      gymStatus: gym.status,
      subscription: sub,
      currentPlan,
      targetPlan,
      targetBillingInterval: req.requestedBillingInterval,
      targetPriceMinor: getPlanPriceMinor(
        targetPlan,
        req.requestedBillingInterval,
        override
      ),
      todayIso,
    });

    if (liveQuote.requiresPaymentVerification && liveQuote.amountPayableMinor > 0) {
      if (
        req.paymentVerificationState !== 'VERIFIED' ||
        !req.verifiedTransactionReference ||
        !req.verifiedPaymentMethod ||
        !req.verifiedPaymentDateIso ||
        req.verifiedAmountMinor === null
      ) {
        return {
          ok: false,
          statusCode: 400,
          error:
            'Payment must be explicitly verified by Super Admin before approving a paid plan upgrade.',
        };
      }
      if (req.verifiedAmountMinor !== liveQuote.amountPayableMinor) {
        return {
          ok: false,
          statusCode: 409,
          error: `Payable amount has changed to ${formatCurrencyMinor(liveQuote.amountPayableMinor, 'INR')}. Please re-verify the payment before approving.`,
        };
      }
    }

    // Apply atomically via the existing verified SaaS plan assignment engine
    const reasonParts = [
      `Plan Change Request ${req.requestNumber}`,
      (params.notes ?? '').trim(),
    ].filter(Boolean);

    const hasPaidUpgrade =
      liveQuote.requiresPaymentVerification && liveQuote.amountPayableMinor > 0;

    const applied = this.assignGymPlanAndOverrides({
      gymId: gym.id,
      planId: targetPlan.id,
      billingInterval: req.requestedBillingInterval,
      reason: reasonParts.join(' · '),
      ...(hasPaidUpgrade
        ? {
            paymentMethod: req.verifiedPaymentMethod!,
            paymentDateIso: req.verifiedPaymentDateIso!,
            transactionReference: req.verifiedTransactionReference!,
            amountMinor: req.verifiedAmountMinor!,
            notes:
              req.verificationNotes ??
              `Verified for ${req.requestNumber} by ${req.verifiedByName ?? params.actor.name}`,
          }
        : {}),
      actor: params.actor,
      now,
    });

    if (!applied.ok) {
      return applied;
    }

    const nowIso = now.toISOString();
    req.status = 'APPROVED';
    req.amountPayableMinor = applied.quote.amountPayableMinor;
    req.prorationCreditMinor = applied.quote.prorationCreditMinor;
    req.financialTreatmentNote = applied.quote.financialTreatmentNote;
    req.addedFeatures = applied.quote.addedFeatures;
    req.removedFeatures = applied.quote.removedFeatures;
    req.effectiveDateIso = applied.quote.effectiveDateIso;
    req.newPeriodEndDateIso = applied.subscription.endDateIso ?? applied.quote.newPeriodEndDateIso;
    req.approvedByUserId = params.actor.id;
    req.approvedByName = params.actor.name;
    req.approvedAt = nowIso;
    req.invoiceId = applied.invoice?.id ?? null;
    req.invoiceNumber = applied.invoice?.invoiceNumber ?? null;
    req.paymentId = applied.payment?.id ?? null;
    req.planChangeHistoryId = applied.planChangeRecord.id;

    // Create one-time Gym Owner dashboard welcome notification from live resolved entitlements
    const welcomeNotification: PlanChangeWelcomeNotification = {
      id: this.nextId('pwn'),
      requestId: req.id,
      requestNumber: req.requestNumber,
      gymId: gym.id,
      gymName: gym.name,
      ownerUserId: gym.ownerUserId,
      changeType: applied.quote.changeType,
      previousPlanName: applied.quote.currentPlanName,
      newPlanId: targetPlan.id,
      newPlanName: targetPlan.name,
      billingInterval: applied.billingInterval,
      effectiveDateIso: applied.quote.effectiveDateIso,
      nextBillingDateIso: applied.subscription.endDateIso ?? null,
      enabledFeatures: this.extractEnabledFeatureList(applied.entitlements.features),
      limits: {
        maxActiveMembers: applied.entitlements.limits.maxActiveMembers,
        maxStaff: applied.entitlements.limits.maxStaff,
        maxBranches: applied.entitlements.limits.maxBranches,
      },
      approvedByName: params.actor.name,
      approvedAt: nowIso,
      dismissedAt: null,
    };
    this.planChangeWelcomeNotifications.unshift(welcomeNotification);

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'PLAN_CHANGE_REQUEST_APPROVED',
      targetType: 'PLAN_CHANGE_REQUEST',
      targetId: req.id,
      details: `${req.requestNumber} approved by ${params.actor.name}: "${gym.name}" moved from "${applied.quote.currentPlanName}" to "${targetPlan.name}" (${applied.billingInterval}).`,
    });

    return {
      ok: true,
      request: this.enrichPlanChangeRequest(req),
      subscription: applied.subscription,
      entitlements: applied.entitlements,
      quote: applied.quote,
      invoice: applied.invoice,
      payment: applied.payment,
      planChangeRecord: applied.planChangeRecord,
      welcomeNotification,
    };
  }

  rejectPlanChangeRequest(params: {
    requestId: string;
    reason: string;
    actor: AuthSessionUser;
    now?: Date;
  }):
    | { ok: true; request: PlanChangeRequestRecord }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only Super Admin can reject plan change requests.',
      };
    }
    const req = this.saasPlanChangeRequests.find((r) => r.id === params.requestId);
    if (!req) {
      return { ok: false, statusCode: 404, error: 'Plan change request not found.' };
    }
    if (req.status !== 'PENDING' && req.status !== 'PAYMENT_AWAITING_VERIFICATION') {
      return {
        ok: false,
        statusCode: 409,
        error: `Cannot reject a ${req.status.toLowerCase()} plan change request.`,
      };
    }
    const reason = (params.reason ?? '').trim();
    if (reason.length < 3 || reason.length > 500) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Please provide a rejection reason (3–500 characters).',
      };
    }

    const now = params.now ?? new Date();
    req.status = 'REJECTED';
    req.rejectedByUserId = params.actor.id;
    req.rejectedByName = params.actor.name;
    req.rejectedAt = now.toISOString();
    req.rejectionReason = reason;

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: req.gymId,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'PLAN_CHANGE_REQUEST_REJECTED',
      targetType: 'PLAN_CHANGE_REQUEST',
      targetId: req.id,
      details: `${req.requestNumber} rejected by ${params.actor.name}: ${reason}`,
    });

    return { ok: true, request: this.enrichPlanChangeRequest(req) };
  }

  dismissPlanChangeWelcomeNotification(params: {
    gymId: string;
    notificationId: string;
    actor: AuthSessionUser;
    now?: Date;
  }):
    | { ok: true; notification: PlanChangeWelcomeNotification }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'GYM_OWNER') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only the Gym Owner can dismiss their plan welcome notification.',
      };
    }
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym || gym.ownerUserId !== params.actor.id) {
      return { ok: false, statusCode: 403, error: 'Cross-gym access denied.' };
    }
    const notification = this.planChangeWelcomeNotifications.find(
      (n) => n.id === params.notificationId && n.gymId === gym.id
    );
    if (!notification) {
      return { ok: false, statusCode: 404, error: 'Notification not found.' };
    }
    if (!notification.dismissedAt) {
      notification.dismissedAt = (params.now ?? new Date()).toISOString();
    }
    return { ok: true, notification: { ...notification } };
  }

  // =========================================================================
  // MODULE 2: WHATSAPP AUTOMATION & PREPAID CREDITS
  // =========================================================================

  getOrCreateWhatsAppConfig(gymId: string): WhatsAppConfigRecord {
    let cfg = this.whatsappConfigs.find((c) => c.gymId === gymId);
    if (!cfg) {
      const gym = this.gyms.find((g) => g.id === gymId);
      cfg = createDefaultWhatsAppConfig(
        gymId,
        gym?.name ?? 'GymFlow',
        gym?.settings.timezone ?? DEFAULT_GYM_TIMEZONE
      );
      this.whatsappConfigs.push(cfg);
    }
    return cfg;
  }

  getOrCreateWhatsAppWallet(gymId: string): WhatsAppWalletRecord {
    let wallet = this.whatsappWallets.find((w) => w.gymId === gymId);
    if (!wallet) {
      wallet = createDefaultWhatsAppWallet(gymId);
      this.whatsappWallets.push(wallet);
    }
    return wallet;
  }

  getGymWhatsAppOverview(gymId: string, env: NodeJS.ProcessEnv = process.env) {
    const config = this.getOrCreateWhatsAppConfig(gymId);
    const wallet = this.getOrCreateWhatsAppWallet(gymId);
    const providerStatus = getWhatsAppProviderStatus(env);
    const gym = this.gyms.find((g) => g.id === gymId);
    const todayIso = getGymLocalDateIso(
      new Date(),
      gym?.settings.timezone || config.timezone || DEFAULT_GYM_TIMEZONE
    );
    const logs = this.whatsappMessageLogs
      .filter((l) => l.gymId === gymId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const transactions = this.whatsappTransactions
      .filter((t) => t.gymId === gymId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const purchases = this.whatsappCreditPurchases
      .filter((p) => p.gymId === gymId)
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));

    const reconciliation: WhatsAppWalletReconciliation = reconcileWhatsAppWalletFromLedger(
      wallet,
      transactions
    );

    const gymMembers = this.members.filter((m) => m.gymId === gymId);
    const gymMemberships = this.memberships.filter((ms) => ms.gymId === gymId);
    const gymInvoices = this.invoices.filter((inv) => inv.gymId === gymId);

    const expiredMembers = resolveManualRecipientGroupMembers({
      gymId,
      groups: ['EXPIRED'],
      todayIso,
      members: gymMembers,
      memberships: gymMemberships,
      invoices: gymInvoices,
    });

    // Automated WhatsApp Business API delivery counts remain strictly separate from direct owner-sent messages
    const apiLogs = logs.filter((l) => l.deliveryChannel !== 'DIRECT_WHATSAPP' && l.status !== 'OWNER_CONFIRMED_SENT');
    const directConfirmedTotal = logs.filter((l) => l.status === 'OWNER_CONFIRMED_SENT').length;
    const sentTotal = apiLogs.filter(
      (l) => l.status === 'SENT' || l.status === 'DELIVERED' || l.status === 'READ'
    ).length;
    const readTotal = apiLogs.filter((l) => l.status === 'READ').length;

    const metrics: WhatsAppDashboardMetrics = {
      credits: wallet.balanceCredits,
      expired: expiredMembers.length,
      sent: sentTotal,
      read: readTotal,
    };

    const summary = {
      sent: apiLogs.filter((l) => l.status === 'SENT').length,
      delivered: apiLogs.filter((l) => l.status === 'DELIVERED' || l.status === 'READ').length,
      read: readTotal,
      failed: apiLogs.filter((l) => l.status === 'FAILED' || l.status === 'NOT_CONFIGURED').length,
      directConfirmed: directConfirmedTotal,
      total: logs.length,
    };

    // Live eligibility & real-data sample previews for the 4 automation categories in Settings
    const expiryAll = selectExpiryReminderCandidates({
      gymId,
      todayIso,
      config: { ...config, enabled: true },
      members: gymMembers,
      memberships: gymMemberships,
      existingLogs: logs,
    });
    const expiringCandidates = expiryAll.filter((c) => c.notificationType !== 'MEMBERSHIP_EXPIRED');
    const expiredCandidates = expiryAll.filter((c) => c.notificationType === 'MEMBERSHIP_EXPIRED');
    const dueCandidates = selectPaymentDueReminderCandidates({
      gymId,
      todayIso,
      config: {
        ...config,
        enabled: true,
        schedules: { ...config.schedules, paymentDueReminder: true },
      },
      members: gymMembers,
      invoices: gymInvoices,
      existingLogs: logs,
    });
    const birthdayCandidates = selectBirthdayWishCandidates({
      gymId,
      todayIso,
      config: {
        ...config,
        enabled: true,
        schedules: { ...config.schedules, birthdayWishes: true },
      },
      members: gymMembers,
      memberships: gymMemberships,
      existingLogs: logs,
    });

    const sampleMember = gymMembers.find((m) => m.accountStatus === 'ACTIVE') ?? gymMembers[0];
    const sampleGymName = gym?.name ?? config.senderDisplayName;
    const sampleName = sampleMember?.name ?? 'Member';

    const automationEligibility = {
      expiryReminders: {
        eligibleCount: expiringCandidates.length,
        requiredCredits: expiringCandidates.length,
        previewText: renderWhatsAppTemplatePreview('EXPIRY_REMINDER_3D', {
          memberName: expiringCandidates[0]?.member.name ?? sampleName,
          gymName: sampleGymName,
          planName: expiringCandidates[0]?.membership.planName ?? 'Monthly Plan',
          expiryDate: expiringCandidates[0]?.membership.endDate ?? addCalendarDays(todayIso, 3),
        }).bodyText,
      },
      membershipExpired: {
        eligibleCount: expiredCandidates.length,
        requiredCredits: expiredCandidates.length,
        previewText: renderWhatsAppTemplatePreview('MEMBERSHIP_EXPIRED', {
          memberName: expiredCandidates[0]?.member.name ?? sampleName,
          gymName: sampleGymName,
          planName: expiredCandidates[0]?.membership.planName ?? 'Monthly Plan',
          expiryDate: expiredCandidates[0]?.membership.endDate ?? addCalendarDays(todayIso, -1),
        }).bodyText,
      },
      paymentDue: {
        eligibleCount: dueCandidates.length,
        requiredCredits: dueCandidates.length,
        previewText: renderWhatsAppTemplatePreview('PAYMENT_DUE_REMINDER', {
          memberName: dueCandidates[0]?.member.name ?? sampleName,
          gymName: sampleGymName,
          dueAmountFormatted: formatCurrencyMinor(
            dueCandidates[0]?.dueAmountMinor ?? 150000,
            gym?.settings.currency || 'INR'
          ),
        }).bodyText,
      },
      birthdayWishes: {
        eligibleCount: birthdayCandidates.length,
        requiredCredits: birthdayCandidates.length,
        previewText: renderWhatsAppTemplatePreview('BIRTHDAY_WISH', {
          memberName: birthdayCandidates[0]?.member.name ?? sampleName,
          gymName: sampleGymName,
        }).bodyText,
      },
    };

    return {
      providerStatus,
      config,
      wallet,
      reconciliation,
      metrics,
      creditsPerMessage: WHATSAPP_CREDITS_PER_MESSAGE,
      creditPacks: APPROVED_WHATSAPP_CREDIT_PACKS,
      purchases: purchases.slice(0, 50),
      automationEligibility,
      summary,
      logs: logs.slice(0, 100),
      transactions: transactions.slice(0, 100),
    };
  }

  updateGymWhatsAppConfig(
    gymId: string,
    patch: Partial<
      Pick<
        WhatsAppConfigRecord,
        'enabled' | 'senderDisplayName' | 'lowCreditAlertThreshold' | 'schedules' | 'templates'
      >
    >,
    actor: AuthSessionUser
  ): WhatsAppConfigRecord {
    const cfg = this.getOrCreateWhatsAppConfig(gymId);
    if (patch.enabled !== undefined) cfg.enabled = Boolean(patch.enabled);
    if (patch.senderDisplayName !== undefined) {
      cfg.senderDisplayName = patch.senderDisplayName.trim().slice(0, 80) || cfg.senderDisplayName;
    }
    if (patch.lowCreditAlertThreshold !== undefined) {
      cfg.lowCreditAlertThreshold = Math.max(0, Math.round(patch.lowCreditAlertThreshold));
    }
    if (patch.schedules) {
      cfg.schedules = { ...cfg.schedules, ...patch.schedules };
    }
    if (patch.templates) {
      for (const [k, v] of Object.entries(patch.templates)) {
        const key = k as WhatsAppNotificationType;
        if (cfg.templates[key] && v) {
          cfg.templates[key] = {
            ...cfg.templates[key],
            enabled: v.enabled ?? cfg.templates[key].enabled,
            templateName: (v.templateName ?? cfg.templates[key].templateName).trim(),
            languageCode: (v.languageCode ?? cfg.templates[key].languageCode).trim() || 'en',
          };
        }
      }
    }
    cfg.updatedAt = new Date().toISOString();

    const wallet = this.getOrCreateWhatsAppWallet(gymId);
    wallet.lowCreditAlertActive = wallet.balanceCredits <= cfg.lowCreditAlertThreshold;

    this.addAuditLog({
      scope: 'GYM',
      gymId,
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'WHATSAPP_CONFIG_UPDATED',
      targetType: 'WHATSAPP_CONFIG',
      targetId: gymId,
      details: `Updated WhatsApp automation settings (enabled=${cfg.enabled}, low-credit threshold=${cfg.lowCreditAlertThreshold}).`,
    });
    return cfg;
  }

  /**
   * Honest WhatsApp credit pack purchase workflow:
   * - ₹199 pack (wa-pack-250): creates PENDING_BILLING_ADDON attached to next subscription payment
   *   (0 immediate credits; credits added ONLY after subscription payment is verified).
   *   If subscription is cancelled/suspended/missing, records NEEDS_ADMIN_RESOLUTION for Super Admin.
   * - >₹199 packs (₹349, ₹649, ₹1,499): requires non-empty unique paymentReference; rejects duplicates (409);
   *   creates PENDING_VERIFICATION purchase (0 immediate credits) until verified by Super Admin.
   */
  purchaseWhatsAppCreditPack(params: {
    gymId: string;
    packId: string;
    paymentReference?: string;
    idempotencyKey?: string;
    actor: AuthSessionUser;
  }):
    | {
        ok: true;
        wallet: WhatsAppWalletRecord;
        purchase: WhatsAppCreditPurchaseRecord;
        transaction: WhatsAppCreditTransaction | null;
      }
    | { ok: false; statusCode: number; error: string } {
    const pack = APPROVED_WHATSAPP_CREDIT_PACKS.find((p) => p.id === params.packId);
    if (!pack) {
      return { ok: false, statusCode: 400, error: 'Invalid WhatsApp credit pack selected.' };
    }
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) {
      return { ok: false, statusCode: 404, error: 'Gym not found.' };
    }

    const cleanIdempotency = (params.idempotencyKey ?? '').trim();
    if (cleanIdempotency) {
      const existingByKey = this.whatsappCreditPurchases.find(
        (p) => p.gymId === params.gymId && p.idempotencyKey === cleanIdempotency
      );
      if (existingByKey) {
        return {
          ok: true,
          wallet: this.getOrCreateWhatsAppWallet(params.gymId),
          purchase: existingByKey,
          transaction: null,
        };
      }
    }

    const wallet = this.getOrCreateWhatsAppWallet(params.gymId);
    const nowIso = new Date().toISOString();

    // Case 1: ₹199 starter pack -> billed on next subscription cycle (never adds immediate credits)
    if (pack.priceMinor <= 19900) {
      const sub = this.saasSubscriptions.find((s) => s.gymId === params.gymId) ?? null;
      const canAttachToNextBilling =
        gym.status !== 'CANCELLED' &&
        gym.status !== 'SUSPENDED' &&
        !gym.deletionState &&
        Boolean(sub) &&
        sub!.status !== 'CANCELLED';

      const status: WhatsAppCreditPurchaseRecord['status'] = canAttachToNextBilling
        ? 'PENDING_BILLING_ADDON'
        : 'NEEDS_ADMIN_RESOLUTION';

      const purchase: WhatsAppCreditPurchaseRecord = {
        id: this.nextId('wap'),
        gymId: params.gymId,
        gymName: gym.name,
        ownerName: params.actor.name,
        packId: pack.id,
        packLabel: pack.label,
        credits: pack.credits,
        amountMinor: pack.priceMinor,
        billingMode: 'NEXT_SUBSCRIPTION_BILLING',
        status,
        paymentReference: null,
        linkedSaasInvoiceId: null,
        linkedSaasPaymentId: null,
        requestedByUserId: params.actor.id,
        requestedByName: params.actor.name,
        requestedAt: nowIso,
        verifiedByUserId: null,
        verifiedByName: null,
        verifiedAt: null,
        rejectedReason: null,
        resolutionNote: canAttachToNextBilling
          ? 'Attached as a pending billing add-on to your next GymFlow subscription payment. 250 credits will be added automatically once that subscription payment is verified.'
          : 'Gym subscription is cancelled, suspended, or unavailable for next-cycle billing attachment. Requires Super Admin review and resolution.',
        idempotencyKey: cleanIdempotency || undefined,
      };
      this.whatsappCreditPurchases.unshift(purchase);

      this.addAuditLog({
        scope: 'GYM',
        gymId: params.gymId,
        actorUserId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action:
          status === 'PENDING_BILLING_ADDON'
            ? 'WHATSAPP_CREDITS_PENDING_BILLING_ADDON'
            : 'WHATSAPP_CREDITS_NEEDS_ADMIN_RESOLUTION',
        targetType: 'WHATSAPP_CREDIT_PURCHASE',
        targetId: purchase.id,
        details:
          status === 'PENDING_BILLING_ADDON'
            ? `Requested ${pack.label} (${formatCurrencyMinor(pack.priceMinor)}) as next-subscription billing add-on. 0 credits added until subscription payment is verified.`
            : `Requested ${pack.label} while subscription is inactive/cancelled; flagged NEEDS_ADMIN_RESOLUTION for Super Admin.`,
      });

      return { ok: true, wallet, purchase, transaction: null };
    }

    // Case 2: >₹199 packs -> require unique payment reference + Super Admin verification
    const cleanRef = (params.paymentReference ?? '').trim();
    if (cleanRef.length < 4) {
      return {
        ok: false,
        statusCode: 400,
        error:
          'A valid payment transaction / UTR reference (at least 4 characters) is required for credit packs above ₹199.',
      };
    }

    const duplicateRef = this.whatsappCreditPurchases.find(
      (p) =>
        p.status !== 'REJECTED' &&
        (p.paymentReference ?? '').trim().toLowerCase() === cleanRef.toLowerCase()
    );
    if (duplicateRef) {
      return {
        ok: false,
        statusCode: 409,
        error: `Duplicate payment reference "${cleanRef}" has already been submitted.`,
      };
    }

    const purchase: WhatsAppCreditPurchaseRecord = {
      id: this.nextId('wap'),
      gymId: params.gymId,
      gymName: gym.name,
      ownerName: params.actor.name,
      packId: pack.id,
      packLabel: pack.label,
      credits: pack.credits,
      amountMinor: pack.priceMinor,
      billingMode: 'PAYMENT_REFERENCE_VERIFICATION',
      status: 'PENDING_VERIFICATION',
      paymentReference: cleanRef,
      linkedSaasInvoiceId: null,
      linkedSaasPaymentId: null,
      requestedByUserId: params.actor.id,
      requestedByName: params.actor.name,
      requestedAt: nowIso,
      verifiedByUserId: null,
      verifiedByName: null,
      verifiedAt: null,
      rejectedReason: null,
      resolutionNote:
        'Submitted with payment reference for Super Admin verification. Credits will be added once verified.',
      idempotencyKey: cleanIdempotency || undefined,
    };
    this.whatsappCreditPurchases.unshift(purchase);

    this.addAuditLog({
      scope: 'GYM',
      gymId: params.gymId,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'WHATSAPP_CREDITS_SUBMITTED_FOR_VERIFICATION',
      targetType: 'WHATSAPP_CREDIT_PURCHASE',
      targetId: purchase.id,
      details: `Submitted ${pack.label} (${formatCurrencyMinor(pack.priceMinor)}) with payment reference ${cleanRef}. Pending Super Admin verification (0 credits added yet).`,
    });

    return { ok: true, wallet, purchase, transaction: null };
  }

  /**
   * Automatically credits any PENDING_BILLING_ADDON ₹199 WhatsApp credit purchases for `gymId`
   * ONLY after a corresponding GymFlow SaaS subscription payment is verified.
   */
  settlePendingWhatsAppBillingAddonsForGym(params: {
    gymId: string;
    saasPaymentId: string;
    saasInvoiceId: string | null;
    actorUserId: string;
    actorName: string;
  }): number {
    const pendingAddons = this.whatsappCreditPurchases.filter(
      (p) => p.gymId === params.gymId && p.status === 'PENDING_BILLING_ADDON'
    );
    if (pendingAddons.length === 0) return 0;

    const wallet = this.getOrCreateWhatsAppWallet(params.gymId);
    const config = this.getOrCreateWhatsAppConfig(params.gymId);
    const nowIso = new Date().toISOString();
    let totalCredited = 0;

    for (const purchase of pendingAddons) {
      purchase.status = 'VERIFIED';
      purchase.linkedSaasPaymentId = params.saasPaymentId;
      purchase.linkedSaasInvoiceId = params.saasInvoiceId;
      purchase.verifiedByUserId = params.actorUserId;
      purchase.verifiedByName = params.actorName;
      purchase.verifiedAt = nowIso;
      purchase.resolutionNote = `Settled automatically upon verified subscription payment ${params.saasPaymentId}.`;

      wallet.balanceCredits += purchase.credits;
      wallet.totalPurchasedCredits += purchase.credits;
      wallet.lowCreditAlertActive = wallet.balanceCredits <= config.lowCreditAlertThreshold;
      wallet.updatedAt = nowIso;
      totalCredited += purchase.credits;

      this.whatsappTransactions.unshift({
        id: this.nextId('watx'),
        gymId: params.gymId,
        type: 'CREDITS_ADDED',
        creditsDelta: purchase.credits,
        balanceAfter: wallet.balanceCredits,
        packId: purchase.packId,
        purchaseId: purchase.id,
        amountMinor: purchase.amountMinor,
        paymentReference: params.saasPaymentId,
        note: `Credited ${purchase.packLabel} after subscription payment ${params.saasPaymentId} verification`,
        createdAt: nowIso,
        createdBy: params.actorName,
      });

      this.addAuditLog({
        scope: 'PLATFORM',
        gymId: params.gymId,
        actorUserId: params.actorUserId,
        actorName: params.actorName,
        actorRole: 'SUPER_ADMIN',
        action: 'WHATSAPP_BILLING_ADDON_SETTLED',
        targetType: 'WHATSAPP_CREDIT_PURCHASE',
        targetId: purchase.id,
        details: `Settled ${purchase.credits} WhatsApp credits from pending ₹199 billing add-on after SaaS payment ${params.saasPaymentId} verification.`,
      });
    }

    return totalCredited;
  }

  listAllWhatsAppCreditPurchases(statusFilter?: string): WhatsAppCreditPurchaseRecord[] {
    const gymById = new Map(this.gyms.map((g) => [g.id, g]));
    const userById = new Map(this.users.map((u) => [u.id, u]));
    return this.whatsappCreditPurchases
      .filter((p) => (!statusFilter || statusFilter === 'ALL' ? true : p.status === statusFilter))
      .map((p) => {
        const gym = gymById.get(p.gymId);
        const owner = gym ? userById.get(gym.ownerUserId) : null;
        return {
          ...p,
          gymCode: gym?.gymCode ?? p.gymCode ?? p.gymId,
          gymName: gym?.name ?? p.gymName ?? p.gymId,
          ownerName: owner?.name ?? p.ownerName ?? p.requestedByName,
          ownerPhone: owner?.phone ?? gym?.settings.phone ?? p.ownerPhone,
        };
      })
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
  }

  verifyWhatsAppCreditPurchase(params: {
    purchaseId: string;
    resolutionNote?: string;
    actor: AuthSessionUser;
  }):
    | {
        ok: true;
        purchase: WhatsAppCreditPurchaseRecord;
        wallet: WhatsAppWalletRecord;
        transaction: WhatsAppCreditTransaction;
      }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only Super Admin can verify WhatsApp credit purchases.',
      };
    }

    const purchase = this.whatsappCreditPurchases.find((p) => p.id === params.purchaseId);
    if (!purchase) {
      return { ok: false, statusCode: 404, error: 'WhatsApp credit purchase not found.' };
    }
    if (purchase.status === 'VERIFIED') {
      return {
        ok: false,
        statusCode: 409,
        error: 'This credit purchase was already verified and credited.',
      };
    }
    if (purchase.status === 'REJECTED') {
      return {
        ok: false,
        statusCode: 409,
        error: 'This credit purchase was already rejected and cannot be verified.',
      };
    }

    const wallet = this.getOrCreateWhatsAppWallet(purchase.gymId);
    const config = this.getOrCreateWhatsAppConfig(purchase.gymId);
    const nowIso = new Date().toISOString();

    purchase.status = 'VERIFIED';
    purchase.verifiedByUserId = params.actor.id;
    purchase.verifiedByName = params.actor.name;
    purchase.verifiedAt = nowIso;
    if (params.resolutionNote && params.resolutionNote.trim()) {
      purchase.resolutionNote = params.resolutionNote.trim().slice(0, 300);
    }

    wallet.balanceCredits += purchase.credits;
    wallet.totalPurchasedCredits += purchase.credits;
    wallet.lowCreditAlertActive = wallet.balanceCredits <= config.lowCreditAlertThreshold;
    wallet.updatedAt = nowIso;

    const tx: WhatsAppCreditTransaction = {
      id: this.nextId('watx'),
      gymId: purchase.gymId,
      type: 'CREDITS_ADDED',
      creditsDelta: purchase.credits,
      balanceAfter: wallet.balanceCredits,
      packId: purchase.packId,
      purchaseId: purchase.id,
      amountMinor: purchase.amountMinor,
      paymentReference: purchase.paymentReference,
      note: `Verified ${purchase.packLabel} (${formatCurrencyMinor(purchase.amountMinor)})${
        purchase.paymentReference ? ` · Ref ${purchase.paymentReference}` : ''
      }`,
      createdAt: nowIso,
      createdBy: params.actor.name,
    };
    this.whatsappTransactions.unshift(tx);

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: purchase.gymId,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: 'SUPER_ADMIN',
      action: 'WHATSAPP_CREDITS_VERIFIED',
      targetType: 'WHATSAPP_CREDIT_PURCHASE',
      targetId: purchase.id,
      details: `Verified ${purchase.packLabel} (${purchase.credits} credits) for gym ${purchase.gymId}. New wallet balance: ${wallet.balanceCredits}.`,
    });

    return { ok: true, purchase, wallet, transaction: tx };
  }

  rejectWhatsAppCreditPurchase(params: {
    purchaseId: string;
    reason: string;
    actor: AuthSessionUser;
  }):
    | { ok: true; purchase: WhatsAppCreditPurchaseRecord }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only Super Admin can reject WhatsApp credit purchases.',
      };
    }

    const cleanReason = (params.reason ?? '').trim();
    if (cleanReason.length < 3) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Please provide a rejection reason (at least 3 characters).',
      };
    }

    const purchase = this.whatsappCreditPurchases.find((p) => p.id === params.purchaseId);
    if (!purchase) {
      return { ok: false, statusCode: 404, error: 'WhatsApp credit purchase not found.' };
    }
    if (purchase.status === 'VERIFIED' || purchase.status === 'REJECTED') {
      return {
        ok: false,
        statusCode: 409,
        error: `Credit purchase is already ${purchase.status} and cannot be modified.`,
      };
    }

    const nowIso = new Date().toISOString();
    purchase.status = 'REJECTED';
    purchase.rejectedReason = cleanReason.slice(0, 300);
    purchase.verifiedByUserId = params.actor.id;
    purchase.verifiedByName = params.actor.name;
    purchase.verifiedAt = nowIso;

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: purchase.gymId,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: 'SUPER_ADMIN',
      action: 'WHATSAPP_CREDITS_REJECTED',
      targetType: 'WHATSAPP_CREDIT_PURCHASE',
      targetId: purchase.id,
      details: `Rejected ${purchase.packLabel} (${formatCurrencyMinor(purchase.amountMinor)}) for gym ${purchase.gymId}. Reason: ${purchase.rejectedReason}`,
    });

    return { ok: true, purchase };
  }

  getGymWhatsAppRecipients(gymId: string): {
    todayIso: string;
    gymName: string;
    timezone: string;
    activeMembers: WhatsAppActiveMemberOption[];
    birthdayMembers: WhatsAppBirthdayMemberItem[];
    birthdayHistory: WhatsAppBirthdayHistoryItem[];
  } {
    const gym = this.gyms.find((g) => g.id === gymId);
    const config = this.getOrCreateWhatsAppConfig(gymId);
    const timezone = gym?.settings.timezone || config.timezone || DEFAULT_GYM_TIMEZONE;
    const todayIso = getGymLocalDateIso(new Date(), timezone);
    const gymMembers = this.members.filter((m) => m.gymId === gymId);
    const gymMemberships = this.memberships.filter((ms) => ms.gymId === gymId);
    const gymLogs = this.whatsappMessageLogs.filter((l) => l.gymId === gymId);

    const activeMembers = selectEligibleActiveWhatsAppMembers({
      gymId,
      todayIso,
      members: gymMembers,
      memberships: gymMemberships,
      existingLogs: gymLogs,
    });

    const birthdayMembers = selectTodayBirthdayMembers({
      gymId,
      todayIso,
      members: gymMembers,
      memberships: gymMemberships,
      existingLogs: gymLogs,
      onlyMessagingEligible: false,
    });

    const birthdayHistory: WhatsAppBirthdayHistoryItem[] = gymLogs
      .filter((l) => l.notificationType === 'BIRTHDAY_WISH')
      .slice(0, 50)
      .map((l) => ({
        id: l.id,
        memberId: l.memberId,
        memberName: l.memberName,
        recipientPhone: l.recipientPhone,
        status: l.status,
        providerMessageId: l.providerMessageId,
        scheduledForDateIso: l.scheduledForDateIso,
        birthdayYear: l.scheduledForDateIso.slice(0, 4),
        renderedMessage: l.renderedMessage ?? null,
        errorMessage: l.errorMessage,
        createdAt: l.createdAt,
      }));

    return {
      todayIso,
      gymName: gym?.name ?? config.senderDisplayName ?? 'Your Gym',
      timezone,
      activeMembers,
      birthdayMembers,
      birthdayHistory,
    };
  }

  getGymTodayBirthdays(
    gymId: string,
    branchId = 'ALL',
    env?: NodeJS.ProcessEnv
  ): {
    todayIso: string;
    todayBirthdays: WhatsAppBirthdayMemberItem[];
    birthdayHistory: WhatsAppBirthdayHistoryItem[];
    whatsappEntitled: boolean;
    whatsappProviderConfigured: boolean;
    whatsappBalanceCredits: number;
  } {
    const gym = this.gyms.find((g) => g.id === gymId);
    const config = this.getOrCreateWhatsAppConfig(gymId);
    const wallet = this.getOrCreateWhatsAppWallet(gymId);
    const timezone = gym?.settings.timezone || config.timezone || DEFAULT_GYM_TIMEZONE;
    const todayIso = getGymLocalDateIso(new Date(), timezone);
    const allGymMembers = this.members.filter((m) => m.gymId === gymId);
    const scopedMembers =
      branchId && branchId !== 'ALL'
        ? allGymMembers.filter((m) => m.branchId === branchId)
        : allGymMembers;
    const scopedMemberIds = new Set(scopedMembers.map((m) => m.id));
    const gymMemberships = this.memberships.filter((ms) => ms.gymId === gymId);
    const gymLogs = this.whatsappMessageLogs.filter((l) => l.gymId === gymId);

    const todayBirthdays = selectTodayBirthdayMembers({
      gymId,
      todayIso,
      members: scopedMembers,
      memberships: gymMemberships,
      existingLogs: gymLogs,
      onlyMessagingEligible: false,
    });

    const birthdayHistory: WhatsAppBirthdayHistoryItem[] = gymLogs
      .filter(
        (l) =>
          l.notificationType === 'BIRTHDAY_WISH' &&
          (!branchId || branchId === 'ALL' || scopedMemberIds.has(l.memberId))
      )
      .slice(0, 30)
      .map((l) => ({
        id: l.id,
        memberId: l.memberId,
        memberName: l.memberName,
        recipientPhone: l.recipientPhone,
        status: l.status,
        providerMessageId: l.providerMessageId,
        scheduledForDateIso: l.scheduledForDateIso,
        birthdayYear: l.scheduledForDateIso.slice(0, 4),
        renderedMessage: l.renderedMessage ?? null,
        errorMessage: l.errorMessage,
        createdAt: l.createdAt,
      }));

    return {
      todayIso,
      todayBirthdays,
      birthdayHistory,
      whatsappEntitled: this.checkGymFeatureAccess(gymId, 'whatsapp_automation').allowed,
      whatsappProviderConfigured: getWhatsAppProviderStatus(env).configured,
      whatsappBalanceCredits: wallet.balanceCredits,
    };
  }

  private resolveManualTemplateMapping(
    config: WhatsAppConfigRecord,
    messageType: WhatsAppManualMessageType
  ): { notificationType: WhatsAppNotificationType; templateName: string; languageCode: string } {
    if (messageType === 'BIRTHDAY_WISH') {
      const t = config.templates.BIRTHDAY_WISH;
      return {
        notificationType: 'BIRTHDAY_WISH',
        templateName: t?.templateName || 'gymflow_birthday_wish',
        languageCode: t?.languageCode || 'en',
      };
    }
    if (messageType === 'MEMBERSHIP_EXPIRED') {
      const t = config.templates.MEMBERSHIP_EXPIRED;
      return {
        notificationType: 'MEMBERSHIP_EXPIRED',
        templateName: t?.templateName || 'gymflow_membership_expired',
        languageCode: t?.languageCode || 'en',
      };
    }
    if (messageType === 'PAYMENT_DUE_REMINDER') {
      const t = config.templates.PAYMENT_DUE_REMINDER;
      return {
        notificationType: 'PAYMENT_DUE_REMINDER',
        templateName: t?.templateName || 'gymflow_payment_due_reminder',
        languageCode: t?.languageCode || 'en',
      };
    }
    if (
      messageType === 'ANNOUNCEMENT_GYM_OPENING' ||
      messageType === 'ANNOUNCEMENT_GYM_CLOSING' ||
      messageType === 'ANNOUNCEMENT_CUSTOM'
    ) {
      const t = config.templates.MANUAL_ANNOUNCEMENT;
      return {
        notificationType: 'MANUAL_ANNOUNCEMENT',
        templateName: t?.templateName || 'gymflow_gym_announcement',
        languageCode: t?.languageCode || 'en',
      };
    }
    const t = config.templates.MANUAL_REMINDER ?? config.templates.EXPIRY_REMINDER_3D;
    return {
      notificationType: 'MANUAL_REMINDER',
      templateName: t?.templateName || 'gymflow_member_reminder',
      languageCode: t?.languageCode || 'en',
    };
  }

  previewManualWhatsAppSend(params: {
    gymId: string;
    groups?: WhatsAppManualRecipientGroup[];
    memberIds?: string[];
    messageType: WhatsAppManualMessageType;
    announcementId?: string;
    customAnnouncementTitle?: string;
    customAnnouncementBody?: string;
    customBirthdayMessage?: string;
    env?: NodeJS.ProcessEnv;
  }):
    | { ok: true; preview: WhatsAppManualSendPreview }
    | { ok: false; statusCode: number; error: string } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) {
      return { ok: false, statusCode: 404, error: 'Gym not found.' };
    }

    const validGroups: WhatsAppManualRecipientGroup[] = [
      'EXPIRED',
      'DUE',
      'EXPIRING_TODAY',
      'EXPIRING_1_3_DAYS',
      'EXPIRING_4_7_DAYS',
      'EXPIRING_8_15_DAYS',
      'BIRTHDAY_MEMBERS',
    ];
    const groups = (params.groups ?? []).filter((g): g is WhatsAppManualRecipientGroup =>
      validGroups.includes(g)
    );
    const individualIds = Array.isArray(params.memberIds)
      ? params.memberIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];

    const config = this.getOrCreateWhatsAppConfig(params.gymId);
    const wallet = this.getOrCreateWhatsAppWallet(params.gymId);
    const providerStatus = getWhatsAppProviderStatus(params.env);
    const todayIso = getGymLocalDateIso(
      new Date(),
      gym.settings.timezone || config.timezone || DEFAULT_GYM_TIMEZONE
    );
    const birthdayYear = todayIso.slice(0, 4);

    const gymMembers = this.members.filter((m) => m.gymId === params.gymId);
    const gymMemberships = this.memberships.filter((ms) => ms.gymId === params.gymId);
    const gymInvoices = this.invoices.filter((inv) => inv.gymId === params.gymId);
    const gymLogs = this.whatsappMessageLogs.filter((l) => l.gymId === params.gymId);
    const membershipById = new Map(gymMemberships.map((ms) => [ms.id, ms]));

    const groupMembers = resolveManualRecipientGroupMembers({
      gymId: params.gymId,
      groups,
      todayIso,
      members: gymMembers,
      memberships: gymMemberships,
      invoices: gymInvoices,
    });

    const memberById = new Map(gymMembers.map((m) => [m.id, m]));
    const dedupedMembers = new Map<string, GymMemberRecord>();
    for (const m of groupMembers) {
      dedupedMembers.set(m.id, m);
    }
    for (const id of individualIds) {
      const m = memberById.get(id);
      if (m && m.accountStatus !== 'ARCHIVED') {
        dedupedMembers.set(m.id, m);
      }
    }

    const existingAnnouncement = params.announcementId
      ? this.announcements.find(
          (a) => a.id === params.announcementId && a.gymId === params.gymId
        ) ?? null
      : null;

    const cleanCustomBirthdayMessage =
      typeof params.customBirthdayMessage === 'string'
        ? params.customBirthdayMessage.trim().slice(0, 1000)
        : undefined;

    const recipients: WhatsAppManualPreviewRecipient[] = [];
    for (const member of dedupedMembers.values()) {
      const rawPhone = member.phone ?? '';
      const normalized = isValidWhatsAppPhone(rawPhone) ? normalizeWhatsAppPhone(rawPhone) : null;
      const dueAmountMinor = computeMemberOutstandingDueMinor(member.id, gymInvoices);
      const ms = member.currentMembershipId
        ? membershipById.get(member.currentMembershipId) ?? null
        : null;

      const recipientRendered = renderWhatsAppTemplatePreview(params.messageType, {
        memberName: member.name,
        gymName: gym.name,
        planName: ms?.planName ?? 'Membership',
        expiryDate: ms?.endDate ?? todayIso,
        dueAmountFormatted: formatCurrencyMinor(
          dueAmountMinor,
          gym.settings.currency || 'INR'
        ),
        announcementTitle:
          (params.customAnnouncementTitle ?? '').trim() || existingAnnouncement?.title || '',
        announcementBody:
          (params.customAnnouncementBody ?? '').trim() || existingAnnouncement?.body || '',
        customBirthdayMessage: cleanCustomBirthdayMessage,
      });

      let valid = true;
      let exclusionReason: string | null = null;
      let birthdayWishAlreadySent = false;

      if (member.whatsappOptIn === false) {
        valid = false;
        exclusionReason = 'Member opted out of WhatsApp';
      } else if (!normalized) {
        valid = false;
        exclusionReason = 'Invalid or missing WhatsApp number';
      } else if (params.messageType === 'BIRTHDAY_WISH') {
        const bdayStatus = resolveMemberBirthdayWishStatus({
          gymId: params.gymId,
          memberId: member.id,
          birthdayYear,
          existingLogs: gymLogs,
        });
        if (bdayStatus.status === 'SENT') {
          valid = false;
          birthdayWishAlreadySent = true;
          exclusionReason = `Birthday wish already sent for ${birthdayYear}`;
        }
      }

      recipients.push({
        memberId: member.id,
        memberName: member.name,
        memberCode: member.memberCode,
        rawPhone,
        normalizedPhone: normalized,
        valid,
        exclusionReason,
        dueAmountMinor,
        membershipEndDate: ms?.endDate ?? null,
        birthdayDate: (member.dateOfBirth ?? '').trim() || null,
        birthdayWishAlreadySent,
        personalizedMessage: recipientRendered.bodyText,
        waChatUrl: normalized
          ? buildWhatsAppChatUrl(rawPhone, recipientRendered.bodyText)
          : null,
      });
    }

    const validRecipients = recipients.filter((r) => r.valid);
    const invalidOrOptedOutCount = recipients.length - validRecipients.length;

    const firstSample = validRecipients[0] ?? recipients[0];
    const sampleMember = firstSample ? memberById.get(firstSample.memberId) : null;
    const sampleMs = sampleMember?.currentMembershipId
      ? membershipById.get(sampleMember.currentMembershipId) ?? null
      : null;

    const mapping = this.resolveManualTemplateMapping(config, params.messageType);
    const rendered = renderWhatsAppTemplatePreview(params.messageType, {
      memberName: firstSample?.memberName ?? 'Member',
      gymName: gym.name,
      planName: sampleMs?.planName ?? 'Membership',
      expiryDate: sampleMs?.endDate ?? todayIso,
      dueAmountFormatted: formatCurrencyMinor(
        firstSample?.dueAmountMinor ?? 0,
        gym.settings.currency || 'INR'
      ),
      announcementTitle:
        (params.customAnnouncementTitle ?? '').trim() || existingAnnouncement?.title || '',
      announcementBody:
        (params.customAnnouncementBody ?? '').trim() || existingAnnouncement?.body || '',
      customBirthdayMessage: cleanCustomBirthdayMessage,
    });

    const estimatedCredits = calculateWhatsAppCreditsRequired(validRecipients.length);
    const remainingCreditsAfter = Math.max(0, wallet.balanceCredits - estimatedCredits);
    const shortfallCredits = Math.max(0, estimatedCredits - wallet.balanceCredits);
    return {
      ok: true,
      preview: {
        totalSelected: recipients.length,
        validCount: validRecipients.length,
        invalidOrOptedOutCount,
        creditsPerMessage: WHATSAPP_CREDITS_PER_MESSAGE,
        estimatedCredits,
        availableCredits: wallet.balanceCredits,
        remainingCreditsAfter,
        shortfallCredits,
        hasSufficientCredits: wallet.balanceCredits >= estimatedCredits,
        providerConfigured: providerStatus.configured,
        messageType: params.messageType,
        templateName: mapping.templateName,
        previewText: rendered.bodyText,
        recipients,
      },
    };
  }

  async executeManualWhatsAppSend(params: {
    gymId: string;
    groups?: WhatsAppManualRecipientGroup[];
    memberIds?: string[];
    messageType: WhatsAppManualMessageType;
    announcementId?: string;
    customAnnouncementTitle?: string;
    customAnnouncementBody?: string;
    customBirthdayMessage?: string;
    confirmed: boolean;
    idempotencyKey?: string;
    actor: AuthSessionUser;
    env?: NodeJS.ProcessEnv;
    fetchImpl?: WhatsAppFetchLike;
  }): Promise<
    | {
        ok: true;
        providerConfigured: boolean;
        totalTargeted: number;
        sentCount: number;
        failedCount: number;
        notConfiguredCount: number;
        excludedCount: number;
        creditsDeducted: number;
        wallet: WhatsAppWalletRecord;
        logs: WhatsAppMessageLog[];
      }
    | { ok: false; statusCode: number; error: string }
  > {
    if (params.confirmed !== true) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Explicit confirmation is required before sending manual WhatsApp messages.',
      };
    }

    const cleanKey = (params.idempotencyKey ?? '').trim();
    if (cleanKey) {
      const cacheKey = `${params.gymId}:${cleanKey}`;
      const cached = this.manualWhatsAppSendIdempotency.get(cacheKey);
      if (cached) {
        return cached as {
          ok: true;
          providerConfigured: boolean;
          totalTargeted: number;
          sentCount: number;
          failedCount: number;
          notConfiguredCount: number;
          excludedCount: number;
          creditsDeducted: number;
          wallet: WhatsAppWalletRecord;
          logs: WhatsAppMessageLog[];
        };
      }
    }

    const previewRes = this.previewManualWhatsAppSend({
      gymId: params.gymId,
      groups: params.groups,
      memberIds: params.memberIds,
      messageType: params.messageType,
      announcementId: params.announcementId,
      customAnnouncementTitle: params.customAnnouncementTitle,
      customAnnouncementBody: params.customAnnouncementBody,
      customBirthdayMessage: params.customBirthdayMessage,
      env: params.env,
    });
    if (!previewRes.ok) return previewRes;

    const preview = previewRes.preview;
    if (preview.validCount === 0) {
      const allAlreadyWished =
        params.messageType === 'BIRTHDAY_WISH' &&
        preview.recipients.length > 0 &&
        preview.recipients.every((r) => r.birthdayWishAlreadySent);
      return {
        ok: false,
        statusCode: allAlreadyWished ? 409 : 400,
        error: allAlreadyWished
          ? 'Birthday wish has already been sent for the selected member(s) this year.'
          : 'No valid, opted-in WhatsApp recipients selected.',
      };
    }

    const wallet = this.getOrCreateWhatsAppWallet(params.gymId);
    const requiredCredits = calculateWhatsAppCreditsRequired(preview.validCount);
    if (
      preview.providerConfigured &&
      (wallet.balanceCredits < WHATSAPP_CREDITS_PER_MESSAGE ||
        wallet.balanceCredits < requiredCredits)
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: `Insufficient WhatsApp credits. ${preview.validCount} recipient message(s) require ${requiredCredits} credits (${WHATSAPP_CREDITS_PER_MESSAGE} credits per message), but only ${wallet.balanceCredits} credit(s) are available.`,
      };
    }

    const gym = this.gyms.find((g) => g.id === params.gymId)!;
    const config = this.getOrCreateWhatsAppConfig(params.gymId);
    const todayIso = getGymLocalDateIso(
      new Date(),
      gym.settings.timezone || config.timezone || DEFAULT_GYM_TIMEZONE
    );
    const birthdayYear = todayIso.slice(0, 4);
    const mapping = this.resolveManualTemplateMapping(config, params.messageType);
    const existingAnnouncement = params.announcementId
      ? this.announcements.find(
          (a) => a.id === params.announcementId && a.gymId === params.gymId
        ) ?? null
      : null;

    const membershipById = new Map(
      this.memberships.filter((ms) => ms.gymId === params.gymId).map((ms) => [ms.id, ms])
    );
    const memberById = new Map(
      this.members.filter((m) => m.gymId === params.gymId).map((m) => [m.id, m])
    );

    const cleanCustomBirthdayMessage =
      typeof params.customBirthdayMessage === 'string'
        ? params.customBirthdayMessage.trim().slice(0, 1000)
        : undefined;

    const validRecipients = preview.recipients.filter((r) => r.valid);
    const batchId = cleanKey || this.nextId('waman');
    const createdLogs: WhatsAppMessageLog[] = [];
    let sentCount = 0;
    let failedCount = 0;
    let notConfiguredCount = 0;
    let creditsDeducted = 0;

    for (const recipient of validRecipients) {
      if (params.messageType === 'BIRTHDAY_WISH') {
        const bdayCheck = resolveMemberBirthdayWishStatus({
          gymId: params.gymId,
          memberId: recipient.memberId,
          birthdayYear,
          existingLogs: this.whatsappMessageLogs,
        });
        if (bdayCheck.status === 'SENT') {
          continue;
        }
      }

      const member = memberById.get(recipient.memberId);
      const ms = member?.currentMembershipId
        ? membershipById.get(member.currentMembershipId) ?? null
        : null;
      const rendered = renderWhatsAppTemplatePreview(params.messageType, {
        memberName: recipient.memberName,
        gymName: gym.name,
        planName: ms?.planName ?? 'Membership',
        expiryDate: ms?.endDate ?? todayIso,
        dueAmountFormatted: formatCurrencyMinor(
          recipient.dueAmountMinor ?? 0,
          gym.settings.currency || 'INR'
        ),
        announcementTitle:
          (params.customAnnouncementTitle ?? '').trim() || existingAnnouncement?.title || '',
        announcementBody:
          (params.customAnnouncementBody ?? '').trim() || existingAnnouncement?.body || '',
        customBirthdayMessage: cleanCustomBirthdayMessage,
      });

      const sendRes = await dispatchWhatsAppTemplateMessage({
        recipientPhone: recipient.rawPhone,
        templateName: mapping.templateName,
        languageCode: mapping.languageCode,
        bodyParameters: rendered.parameters,
        walletBalanceCredits: wallet.balanceCredits,
        env: params.env,
        fetchImpl: params.fetchImpl,
      });

      const nowIso = new Date().toISOString();
      const logIdempotencyKey =
        params.messageType === 'BIRTHDAY_WISH'
          ? buildWhatsAppIdempotencyKey({
              gymId: params.gymId,
              memberId: recipient.memberId,
              membershipId: ms?.id ?? null,
              notificationType: 'BIRTHDAY_WISH',
              targetDateIso: todayIso,
            })
          : `wa-manual:${params.gymId}:${batchId}:${recipient.memberId}`;

      const log: WhatsAppMessageLog = {
        id: this.nextId('wamsg'),
        gymId: params.gymId,
        memberId: recipient.memberId,
        memberName: recipient.memberName,
        recipientPhone: recipient.normalizedPhone ?? normalizeWhatsAppPhone(recipient.rawPhone),
        membershipId: ms?.id ?? null,
        notificationType: mapping.notificationType,
        templateName: mapping.templateName,
        idempotencyKey: logIdempotencyKey,
        status: sendRes.status,
        providerMessageId: sendRes.providerMessageId,
        creditsDeducted: sendRes.creditsToDeduct,
        attempts: 1,
        errorCode: sendRes.errorCode,
        errorMessage: sendRes.errorMessage,
        renderedMessage: rendered.bodyText,
        scheduledForDateIso: todayIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.whatsappMessageLogs.unshift(log);
      createdLogs.push(log);

      if (
        sendRes.status === 'SENT' &&
        sendRes.creditsToDeduct > 0 &&
        wallet.balanceCredits >= sendRes.creditsToDeduct
      ) {
        sentCount += 1;
        creditsDeducted += sendRes.creditsToDeduct;
        wallet.balanceCredits -= sendRes.creditsToDeduct;
        wallet.totalConsumedCredits += sendRes.creditsToDeduct;
        wallet.lowCreditAlertActive = wallet.balanceCredits <= config.lowCreditAlertThreshold;
        wallet.updatedAt = nowIso;

        this.whatsappTransactions.unshift({
          id: this.nextId('watx'),
          gymId: params.gymId,
          type: 'CONSUMPTION',
          creditsDelta: -sendRes.creditsToDeduct,
          balanceAfter: wallet.balanceCredits,
          messageLogId: log.id,
          memberId: recipient.memberId,
          memberName: recipient.memberName,
          note: `Manual ${params.messageType} sent to ${recipient.memberName} (${sendRes.creditsToDeduct} credits)`,
          createdAt: nowIso,
          createdBy: params.actor.name,
        });
      } else if (sendRes.status === 'NOT_CONFIGURED') {
        notConfiguredCount += 1;
      } else {
        failedCount += 1;
      }
    }

    this.addAuditLog({
      scope: 'GYM',
      gymId: params.gymId,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'WHATSAPP_MANUAL_SEND',
      targetType: 'WHATSAPP_BATCH',
      targetId: batchId,
      details: `Manual WhatsApp (${params.messageType}) targeted ${validRecipients.length} valid recipients (sent=${sentCount}, notConfigured=${notConfiguredCount}, failed=${failedCount}, creditsDeducted=${creditsDeducted}).`,
    });

    const response = {
      ok: true as const,
      providerConfigured: preview.providerConfigured,
      totalTargeted: validRecipients.length,
      sentCount,
      failedCount,
      notConfiguredCount,
      excludedCount: preview.invalidOrOptedOutCount,
      creditsDeducted,
      wallet,
      logs: createdLogs,
    };

    if (cleanKey) {
      this.manualWhatsAppSendIdempotency.set(`${params.gymId}:${cleanKey}`, response);
    }
    return response;
  }

  private getGymOwnerDisallowedPhones(gymId: string): string[] {
    const gym = this.gyms.find((g) => g.id === gymId);
    const phones: string[] = [];
    if (gym?.settings.phone) phones.push(gym.settings.phone);
    if (gym?.ownerUserId) {
      const owner = this.users.find((u) => u.id === gym.ownerUserId);
      if (owner?.phone) phones.push(owner.phone);
    }
    return phones;
  }

  private mapDirectMessageTypeToNotificationType(
    messageType: DirectWhatsAppMessageType
  ): WhatsAppNotificationType {
    switch (messageType) {
      case 'PAYMENT_REMINDER':
        return 'PAYMENT_DUE_REMINDER';
      case 'ANNOUNCEMENT':
        return 'MANUAL_ANNOUNCEMENT';
      case 'MEMBERSHIP_EXPIRY':
      case 'GENERAL':
      default:
        return 'MANUAL_REMINDER';
    }
  }

  /**
   * Returns single-member context, wallet balance, normalized phone status, and pre-rendered templates
   * for direct manual WhatsApp messaging (no PDFs, no WhatsApp Business API credentials required).
   * Deducts 0 credits.
   */
  getDirectWhatsAppMemberContext(
    gymId: string,
    memberId: string
  ):
    | { ok: true; context: DirectWhatsAppMemberContext }
    | { ok: false; statusCode: number; error: string } {
    const gym = this.gyms.find((g) => g.id === gymId);
    if (!gym) {
      return { ok: false, statusCode: 404, error: 'Gym not found.' };
    }
    const member = this.members.find(
      (m) => m.id === memberId && m.gymId === gymId && m.accountStatus !== 'ARCHIVED'
    );
    if (!member) {
      return { ok: false, statusCode: 404, error: 'Member not found in this gym.' };
    }

    const membership = member.currentMembershipId
      ? this.memberships.find(
          (ms) => ms.id === member.currentMembershipId && ms.gymId === gymId
        ) ?? null
      : null;

    const gymInvoices = this.invoices.filter((inv) => inv.gymId === gymId);
    const outstandingDueMinor = computeMemberOutstandingDueMinor(member.id, gymInvoices);
    const outstandingDueFormatted =
      outstandingDueMinor > 0
        ? formatCurrencyMinor(outstandingDueMinor, gym.settings.currency || 'INR')
        : 'no overdue amount';

    const disallowedOwnerPhones = this.getGymOwnerDisallowedPhones(gymId);
    const linkProbe = buildDirectWhatsAppLinks({
      recipientPhone: member.phone,
      messageText: 'probe',
      disallowedOwnerPhones,
    });

    const wallet = this.getOrCreateWhatsAppWallet(gymId);
    const creditsRequired = WHATSAPP_CREDITS_PER_MESSAGE;
    const hasSufficientCredits = wallet.balanceCredits >= creditsRequired;

    const templates: DirectWhatsAppTemplateOption[] = DIRECT_WHATSAPP_TEMPLATES.map((tpl) => ({
      type: tpl.type,
      label: tpl.label,
      description: tpl.description,
      templateText: tpl.templateText,
      renderedText: renderDirectWhatsAppMessage(tpl.templateText, {
        memberName: member.name,
        gymName: gym.name,
        planName: membership?.planName ?? 'Membership',
        expiryDate: membership?.endDate ?? 'your upcoming billing date',
        amountDueFormatted: outstandingDueFormatted,
      }),
    }));

    const recentDirectLogs = this.whatsappMessageLogs
      .filter(
        (l) =>
          l.gymId === gymId &&
          l.memberId === member.id &&
          (l.deliveryChannel === 'DIRECT_WHATSAPP' || l.status === 'OWNER_CONFIRMED_SENT')
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 10);

    return {
      ok: true,
      context: {
        gymId,
        gymName: gym.name,
        member: {
          id: member.id,
          memberCode: member.memberCode,
          name: member.name,
          phone: member.phone,
          normalizedPhone: linkProbe.ok ? linkProbe.normalizedPhone : null,
          phoneValid: linkProbe.ok,
          phoneError: linkProbe.ok ? null : linkProbe.error,
          planName: membership?.planName ?? null,
          membershipEndDate: membership?.endDate ?? null,
          outstandingDueMinor,
          outstandingDueFormatted,
        },
        wallet: {
          balanceCredits: wallet.balanceCredits,
          creditsRequired,
          hasSufficientCredits,
          remainingAfterSend: Math.max(0, wallet.balanceCredits - creditsRequired),
        },
        templates,
        recentDirectLogs,
      },
    };
  }

  /**
   * Prepares a direct manual WhatsApp session and generates safe `wa.me` + WhatsApp Web fallback links.
   * Strictly resolves recipient phone from the gym's member record, prevents targeting the owner's phone,
   * verifies at least 5 credits are available, and deducts ZERO credits upon opening WhatsApp.
   */
  prepareDirectWhatsAppSession(params: {
    gymId: string;
    memberId: string;
    messageType: DirectWhatsAppMessageType;
    messageText: string;
    actor: AuthSessionUser;
  }):
    | {
        ok: true;
        draft: DirectWhatsAppDraftRecord;
        waMeUrl: string;
        whatsappWebUrl: string;
        availableCredits: number;
        creditsRequired: number;
      }
    | { ok: false; statusCode: number; error: string } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) {
      return { ok: false, statusCode: 404, error: 'Gym not found.' };
    }
    if (!DIRECT_WHATSAPP_MESSAGE_TYPES.includes(params.messageType)) {
      return { ok: false, statusCode: 400, error: 'Invalid direct WhatsApp message type.' };
    }

    const member = this.members.find(
      (m) => m.id === params.memberId && m.gymId === params.gymId && m.accountStatus !== 'ARCHIVED'
    );
    if (!member) {
      return { ok: false, statusCode: 404, error: 'Member not found in this gym.' };
    }

    const wallet = this.getOrCreateWhatsAppWallet(params.gymId);
    const creditsRequired = WHATSAPP_CREDITS_PER_MESSAGE;
    if (wallet.balanceCredits < creditsRequired) {
      return {
        ok: false,
        statusCode: 400,
        error: `Insufficient WhatsApp credits. Sending a direct message requires ${creditsRequired} credits, but your wallet only has ${wallet.balanceCredits} credit(s). Please top up your WhatsApp wallet first.`,
      };
    }

    const membership = member.currentMembershipId
      ? this.memberships.find(
          (ms) => ms.id === member.currentMembershipId && ms.gymId === params.gymId
        ) ?? null
      : null;
    const gymInvoices = this.invoices.filter((inv) => inv.gymId === params.gymId);
    const outstandingDueMinor = computeMemberOutstandingDueMinor(member.id, gymInvoices);
    const outstandingDueFormatted =
      outstandingDueMinor > 0
        ? formatCurrencyMinor(outstandingDueMinor, gym.settings.currency || 'INR')
        : 'no overdue amount';

    const resolvedMessage = renderDirectWhatsAppMessage(params.messageText, {
      memberName: member.name,
      gymName: gym.name,
      planName: membership?.planName ?? 'Membership',
      expiryDate: membership?.endDate ?? 'your upcoming billing date',
      amountDueFormatted: outstandingDueFormatted,
    });

    const linkResult = buildDirectWhatsAppLinks({
      recipientPhone: member.phone,
      messageText: resolvedMessage,
      disallowedOwnerPhones: this.getGymOwnerDisallowedPhones(params.gymId),
    });
    if (!linkResult.ok) {
      return { ok: false, statusCode: 400, error: linkResult.error };
    }

    const nowIso = new Date().toISOString();
    const draft: DirectWhatsAppDraftRecord = {
      id: this.nextId('wadir'),
      gymId: params.gymId,
      memberId: member.id,
      memberName: member.name,
      memberCode: member.memberCode,
      recipientPhone: `+${linkResult.normalizedPhone}`,
      normalizedPhone: linkResult.normalizedPhone,
      messageType: params.messageType,
      messageText: resolvedMessage,
      waMeUrl: linkResult.waMeUrl,
      whatsappWebUrl: linkResult.whatsappWebUrl,
      status: 'OPENED',
      creditsRequired,
      creditsDeducted: 0,
      messageLogId: null,
      transactionId: null,
      createdByUserId: params.actor.id,
      createdByName: params.actor.name,
      createdAt: nowIso,
      confirmedAt: null,
      cancelledAt: null,
      confirmIdempotencyKey: null,
    };

    this.directWhatsAppDrafts.unshift(draft);

    return {
      ok: true,
      draft,
      waMeUrl: draft.waMeUrl,
      whatsappWebUrl: draft.whatsappWebUrl,
      availableCredits: wallet.balanceCredits,
      creditsRequired,
    };
  }

  /**
   * Confirms that the Gym Owner sent the prepared direct WhatsApp message.
   * - Deducts strictly WHATSAPP_CREDITS_PER_MESSAGE (5) on the backend
   * - Never allows negative wallet balance
   * - Prevents duplicate confirmation & duplicate deduction via idempotency key + draft state
   * - Records status strictly as OWNER_CONFIRMED_SENT (never DELIVERED or READ)
   */
  confirmDirectWhatsAppSent(params: {
    gymId: string;
    draftId: string;
    idempotencyKey?: string;
    actor: AuthSessionUser;
  }):
    | {
        ok: true;
        duplicate: boolean;
        draft: DirectWhatsAppDraftRecord;
        log: WhatsAppMessageLog;
        transaction: WhatsAppCreditTransaction | null;
        wallet: WhatsAppWalletRecord;
        creditsDeducted: number;
      }
    | { ok: false; statusCode: number; error: string } {
    const cleanKey = (params.idempotencyKey ?? '').trim().slice(0, 128);
    if (cleanKey) {
      const cacheKey = `${params.gymId}:${params.draftId}:${cleanKey}`;
      const cached = this.directWhatsAppConfirmIdempotency.get(cacheKey) as
        | {
            draft: DirectWhatsAppDraftRecord;
            log: WhatsAppMessageLog;
            transaction: WhatsAppCreditTransaction | null;
          }
        | undefined;
      if (cached) {
        return {
          ok: true,
          duplicate: true,
          draft: cached.draft,
          log: cached.log,
          transaction: cached.transaction,
          wallet: this.getOrCreateWhatsAppWallet(params.gymId),
          creditsDeducted: 0,
        };
      }
    }

    const draft = this.directWhatsAppDrafts.find(
      (d) => d.id === params.draftId && d.gymId === params.gymId
    );
    if (!draft) {
      return { ok: false, statusCode: 404, error: 'Direct WhatsApp message session not found.' };
    }

    if (draft.status === 'OWNER_CONFIRMED_SENT') {
      return {
        ok: false,
        statusCode: 409,
        error:
          'This WhatsApp message has already been confirmed as sent. Duplicate credit deduction was prevented.',
      };
    }

    if (draft.status === 'CANCELLED') {
      return {
        ok: false,
        statusCode: 409,
        error: 'This WhatsApp message session was cancelled and cannot be confirmed.',
      };
    }

    const wallet = this.getOrCreateWhatsAppWallet(params.gymId);
    const config = this.getOrCreateWhatsAppConfig(params.gymId);
    const gym = this.gyms.find((g) => g.id === params.gymId);
    const cost = WHATSAPP_CREDITS_PER_MESSAGE;

    if (wallet.balanceCredits < cost) {
      return {
        ok: false,
        statusCode: 400,
        error: `Insufficient WhatsApp credits. Confirming this message requires ${cost} credits, but only ${wallet.balanceCredits} credit(s) remain.`,
      };
    }

    const nowIso = new Date().toISOString();
    const todayIso = getGymLocalDateIso(
      new Date(),
      gym?.settings.timezone || config.timezone || DEFAULT_GYM_TIMEZONE
    );
    const member = this.members.find(
      (m) => m.id === draft.memberId && m.gymId === params.gymId
    );

    wallet.balanceCredits -= cost;
    wallet.totalConsumedCredits += cost;
    wallet.lowCreditAlertActive = wallet.balanceCredits <= config.lowCreditAlertThreshold;
    wallet.updatedAt = nowIso;

    const logId = this.nextId('walog');
    const log: WhatsAppMessageLog = {
      id: logId,
      gymId: params.gymId,
      memberId: draft.memberId,
      memberName: draft.memberName,
      recipientPhone: draft.recipientPhone,
      membershipId: member?.currentMembershipId ?? null,
      notificationType: this.mapDirectMessageTypeToNotificationType(draft.messageType),
      templateName: `direct_whatsapp_${draft.messageType.toLowerCase()}`,
      idempotencyKey: `direct:${params.gymId}:${draft.id}`,
      status: 'OWNER_CONFIRMED_SENT',
      providerMessageId: null,
      creditsDeducted: cost,
      creditReversed: false,
      attempts: 1,
      errorCode: null,
      errorMessage: null,
      renderedMessage: draft.messageText,
      deliveryChannel: 'DIRECT_WHATSAPP',
      directMessageType: draft.messageType,
      scheduledForDateIso: todayIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.whatsappMessageLogs.unshift(log);

    const tx: WhatsAppCreditTransaction = {
      id: this.nextId('watx'),
      gymId: params.gymId,
      type: 'CONSUMPTION',
      creditsDelta: -cost,
      balanceAfter: wallet.balanceCredits,
      messageLogId: log.id,
      memberId: draft.memberId,
      memberName: draft.memberName,
      note: `Direct WhatsApp (${draft.messageType}) confirmed sent to ${draft.memberName} (${cost} credits)`,
      createdAt: nowIso,
      createdBy: params.actor.name,
    };
    this.whatsappTransactions.unshift(tx);

    draft.status = 'OWNER_CONFIRMED_SENT';
    draft.creditsDeducted = cost;
    draft.messageLogId = log.id;
    draft.transactionId = tx.id;
    draft.confirmedAt = nowIso;
    draft.confirmIdempotencyKey = cleanKey || null;

    this.addAuditLog({
      scope: 'GYM',
      gymId: params.gymId,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'WHATSAPP_DIRECT_CONFIRMED_SENT',
      targetType: 'WHATSAPP_MESSAGE',
      targetId: log.id,
      details: `Owner confirmed direct WhatsApp (${draft.messageType}) sent to ${draft.memberName} (${draft.recipientPhone}); deducted ${cost} credits (balance ${wallet.balanceCredits}).`,
    });

    if (cleanKey) {
      this.directWhatsAppConfirmIdempotency.set(`${params.gymId}:${draft.id}:${cleanKey}`, {
        draft,
        log,
        transaction: tx,
      });
    }

    return {
      ok: true,
      duplicate: false,
      draft,
      log,
      transaction: tx,
      wallet,
      creditsDeducted: cost,
    };
  }

  /**
   * Cancels an unconfirmed direct WhatsApp session. Deducts ZERO credits.
   */
  cancelDirectWhatsAppSession(params: {
    gymId: string;
    draftId: string;
  }):
    | { ok: true; draft: DirectWhatsAppDraftRecord; creditsDeducted: 0 }
    | { ok: false; statusCode: number; error: string } {
    const draft = this.directWhatsAppDrafts.find(
      (d) => d.id === params.draftId && d.gymId === params.gymId
    );
    if (!draft) {
      return { ok: false, statusCode: 404, error: 'Direct WhatsApp message session not found.' };
    }
    if (draft.status === 'OWNER_CONFIRMED_SENT') {
      return {
        ok: false,
        statusCode: 409,
        error: 'Cannot cancel a message that has already been confirmed as sent.',
      };
    }
    if (draft.status !== 'CANCELLED') {
      draft.status = 'CANCELLED';
      draft.creditsDeducted = 0;
      draft.cancelledAt = new Date().toISOString();
    }
    return { ok: true, draft, creditsDeducted: 0 };
  }

  async sendWhatsAppNotification(params: {
    gymId: string;
    memberId: string;
    membershipId?: string | null;
    notificationType: WhatsAppNotificationType;
    targetDateIso: string;
    bodyParameters?: string[];
    env?: NodeJS.ProcessEnv;
    fetchImpl?: WhatsAppFetchLike;
  }): Promise<{ skipped: boolean; reason?: string; log?: WhatsAppMessageLog }> {
    const entitlementCheck = this.checkGymFeatureAccess(params.gymId, 'whatsapp_automation');
    if (!entitlementCheck.allowed) {
      return { skipped: true, reason: 'FEATURE_NOT_ENTITLED' };
    }

    const config = this.getOrCreateWhatsAppConfig(params.gymId);
    if (!config.enabled) {
      return { skipped: true, reason: 'WHATSAPP_DISABLED' };
    }
    const templateCfg = config.templates[params.notificationType];
    if (!templateCfg || !templateCfg.enabled) {
      return { skipped: true, reason: 'TEMPLATE_DISABLED' };
    }
    const cleanTemplateName = (templateCfg.templateName ?? '').trim();
    if (!/^[a-z0-9_]{2,128}$/.test(cleanTemplateName)) {
      return { skipped: true, reason: 'INVALID_TEMPLATE' };
    }

    const member = this.members.find(
      (m) => m.id === params.memberId && m.gymId === params.gymId
    );
    if (!member) {
      return { skipped: true, reason: 'MEMBER_NOT_FOUND' };
    }
    if (member.whatsappOptIn === false) {
      return { skipped: true, reason: 'MEMBER_OPTED_OUT' };
    }

    const idempotencyKey = buildWhatsAppIdempotencyKey({
      gymId: params.gymId,
      memberId: member.id,
      membershipId: params.membershipId ?? member.currentMembershipId,
      notificationType: params.notificationType,
      targetDateIso: params.targetDateIso,
    });

    const alreadySent = this.whatsappMessageLogs.find(
      (l) =>
        l.idempotencyKey === idempotencyKey &&
        l.status !== 'FAILED' &&
        l.status !== 'NOT_CONFIGURED'
    );
    if (alreadySent) {
      return { skipped: true, reason: 'DUPLICATE_PREVENTED', log: alreadySent };
    }

    const wallet = this.getOrCreateWhatsAppWallet(params.gymId);
    const gym = this.gyms.find((g) => g.id === params.gymId);
    const rawBodyParams = params.bodyParameters ?? [
      member.name,
      gym?.name ?? config.senderDisplayName,
      params.targetDateIso,
    ];
    const bodyParams = rawBodyParams.map((p) => String(p ?? '').trim());
    if (bodyParams.some((p) => !p)) {
      return { skipped: true, reason: 'INVALID_TEMPLATE_PARAMETERS' };
    }

    const sendRes = await dispatchWhatsAppTemplateMessage({
      recipientPhone: member.phone,
      templateName: cleanTemplateName,
      languageCode: templateCfg.languageCode,
      bodyParameters: bodyParams,
      walletBalanceCredits: wallet.balanceCredits,
      env: params.env,
      fetchImpl: params.fetchImpl,
    });

    const nowIso = new Date().toISOString();
    const log: WhatsAppMessageLog = {
      id: this.nextId('wamsg'),
      gymId: params.gymId,
      memberId: member.id,
      memberName: member.name,
      recipientPhone: normalizeWhatsAppPhone(member.phone),
      membershipId: params.membershipId ?? member.currentMembershipId,
      notificationType: params.notificationType,
      templateName: templateCfg.templateName,
      idempotencyKey,
      status: sendRes.status,
      providerMessageId: sendRes.providerMessageId,
      creditsDeducted: sendRes.creditsToDeduct,
      attempts: 1,
      errorCode: sendRes.errorCode,
      errorMessage: sendRes.errorMessage,
      scheduledForDateIso: params.targetDateIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.whatsappMessageLogs.unshift(log);

    if (
      sendRes.status === 'SENT' &&
      sendRes.creditsToDeduct > 0 &&
      wallet.balanceCredits >= sendRes.creditsToDeduct
    ) {
      wallet.balanceCredits -= sendRes.creditsToDeduct;
      wallet.totalConsumedCredits += sendRes.creditsToDeduct;
      wallet.lowCreditAlertActive = wallet.balanceCredits <= config.lowCreditAlertThreshold;
      wallet.updatedAt = nowIso;

      this.whatsappTransactions.unshift({
        id: this.nextId('watx'),
        gymId: params.gymId,
        type: 'CONSUMPTION',
        creditsDelta: -sendRes.creditsToDeduct,
        balanceAfter: wallet.balanceCredits,
        messageLogId: log.id,
        memberId: member.id,
        memberName: member.name,
        note: `${params.notificationType} sent to ${member.name} (${sendRes.creditsToDeduct} credits)`,
        createdAt: nowIso,
        createdBy: 'WhatsApp Scheduler',
      });

      this.addAuditLog({
        scope: 'GYM',
        gymId: params.gymId,
        actorUserId: 'system-whatsapp-scheduler',
        actorName: 'WhatsApp Scheduler',
        actorRole: 'SUPER_ADMIN',
        action: 'WHATSAPP_CREDIT_DEDUCTED',
        targetType: 'WHATSAPP_WALLET',
        targetId: log.id,
        details: `Automated ${params.notificationType} deducted ${sendRes.creditsToDeduct} credits for ${member.name} (balance=${wallet.balanceCredits}).`,
      });

      if (wallet.lowCreditAlertActive) {
        const dedupeKey = `wa-low-credit:${params.gymId}:${params.targetDateIso}`;
        if (!this.notifications.some((n) => n.dedupeKey === dedupeKey)) {
          this.notifications.unshift({
            id: this.nextId('ntf'),
            dedupeKey,
            gymId: params.gymId,
            recipientRole: 'OWNER',
            recipientUserId: gym?.ownerUserId ?? null,
            memberId: null,
            category: 'SYSTEM',
            title: 'Low WhatsApp Credit Balance',
            message: `Remaining WhatsApp credits (${wallet.balanceCredits}) reached your alert threshold (${config.lowCreditAlertThreshold}). Top up credits to keep reminders running.`,
            read: false,
            createdAt: nowIso,
          });
        }
      }
    }

    return { skipped: false, log };
  }

  async runScheduledWhatsAppRemindersForGym(
    gymId: string,
    options?: { now?: Date; env?: NodeJS.ProcessEnv; fetchImpl?: WhatsAppFetchLike }
  ): Promise<{
    candidatesCount: number;
    sentCount: number;
    failedCount: number;
    notConfiguredCount: number;
    logs: WhatsAppMessageLog[];
  }> {
    const gym = this.gyms.find((g) => g.id === gymId);
    if (!gym || gym.status === 'SUSPENDED' || gym.status === 'CANCELLED' || gym.deletionState) {
      return { candidatesCount: 0, sentCount: 0, failedCount: 0, notConfiguredCount: 0, logs: [] };
    }
    const entCheck = this.checkGymFeatureAccess(gymId, 'whatsapp_automation');
    if (!entCheck.allowed) {
      return { candidatesCount: 0, sentCount: 0, failedCount: 0, notConfiguredCount: 0, logs: [] };
    }

    const config = this.getOrCreateWhatsAppConfig(gymId);
    const todayIso = getGymLocalDateIso(
      options?.now ?? new Date(),
      gym.settings.timezone || config.timezone || DEFAULT_GYM_TIMEZONE
    );

    const gymMembers = this.members.filter((m) => m.gymId === gymId);
    const gymMemberships = this.memberships.filter((ms) => ms.gymId === gymId);
    const gymInvoices = this.invoices.filter((inv) => inv.gymId === gymId);
    const existingLogs = this.whatsappMessageLogs.filter((l) => l.gymId === gymId);

    // 1 & 2. Membership Expiry + Membership Expired
    const expiryCandidates = selectExpiryReminderCandidates({
      gymId,
      todayIso,
      config,
      members: gymMembers,
      memberships: gymMemberships,
      existingLogs,
    });

    // 3. Payment Due Reminders (gym member invoices only)
    const dueCandidates = selectPaymentDueReminderCandidates({
      gymId,
      todayIso,
      config,
      members: gymMembers,
      invoices: gymInvoices,
      existingLogs,
    });

    // 4. Birthday Wishes (active members, matching DOB in Asia/Kolkata, max 1/year)
    const birthdayCandidates = selectBirthdayWishCandidates({
      gymId,
      todayIso,
      config,
      members: gymMembers,
      memberships: gymMemberships,
      existingLogs,
    });

    const createdLogs: WhatsAppMessageLog[] = [];
    let sentCount = 0;
    let failedCount = 0;
    let notConfiguredCount = 0;

    const recordResult = (res: { skipped: boolean; log?: WhatsAppMessageLog }) => {
      if (!res.skipped && res.log) {
        createdLogs.push(res.log);
        if (res.log.status === 'SENT') sentCount += 1;
        else if (res.log.status === 'NOT_CONFIGURED') notConfiguredCount += 1;
        else failedCount += 1;
      }
    };

    for (const c of expiryCandidates) {
      const res = await this.sendWhatsAppNotification({
        gymId,
        memberId: c.member.id,
        membershipId: c.membership.id,
        notificationType: c.notificationType,
        targetDateIso: todayIso,
        bodyParameters: [c.member.name, gym.name, c.membership.planName, c.membership.endDate],
        env: options?.env,
        fetchImpl: options?.fetchImpl,
      });
      recordResult(res);
    }

    for (const c of dueCandidates) {
      const res = await this.sendWhatsAppNotification({
        gymId,
        memberId: c.member.id,
        membershipId: c.member.currentMembershipId,
        notificationType: 'PAYMENT_DUE_REMINDER',
        targetDateIso: todayIso,
        bodyParameters: [
          c.member.name,
          gym.name,
          formatCurrencyMinor(c.dueAmountMinor, gym.settings.currency || 'INR'),
        ],
        env: options?.env,
        fetchImpl: options?.fetchImpl,
      });
      recordResult(res);
    }

    for (const c of birthdayCandidates) {
      const res = await this.sendWhatsAppNotification({
        gymId,
        memberId: c.member.id,
        membershipId: c.membership.id,
        notificationType: 'BIRTHDAY_WISH',
        targetDateIso: todayIso,
        bodyParameters: [c.member.name, gym.name],
        env: options?.env,
        fetchImpl: options?.fetchImpl,
      });
      recordResult(res);
    }

    return {
      candidatesCount: expiryCandidates.length + dueCandidates.length + birthdayCandidates.length,
      sentCount,
      failedCount,
      notConfiguredCount,
      logs: createdLogs,
    };
  }

  async runScheduledWhatsAppRemindersForAllGyms(options?: {
    now?: Date;
    env?: NodeJS.ProcessEnv;
    fetchImpl?: WhatsAppFetchLike;
  }): Promise<void> {
    for (const gym of this.gyms) {
      if (gym.status === 'ACTIVE' || gym.status === 'TRIAL') {
        await this.runScheduledWhatsAppRemindersForGym(gym.id, options);
      }
    }
  }

  async retryWhatsAppMessage(params: {
    gymId: string;
    messageLogId: string;
    actor: AuthSessionUser;
    env?: NodeJS.ProcessEnv;
    fetchImpl?: WhatsAppFetchLike;
  }): Promise<
    | { ok: true; log: WhatsAppMessageLog }
    | { ok: false; statusCode: number; error: string }
  > {
    const log = this.whatsappMessageLogs.find(
      (l) => l.id === params.messageLogId && l.gymId === params.gymId
    );
    if (!log) {
      return { ok: false, statusCode: 404, error: 'WhatsApp message log not found.' };
    }
    if (
      log.deliveryChannel === 'DIRECT_WHATSAPP' ||
      log.status === 'OWNER_CONFIRMED_SENT'
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Direct manual WhatsApp messages cannot be retried via WhatsApp Business API.',
      };
    }
    if (log.status === 'SENT' || log.status === 'DELIVERED' || log.status === 'READ') {
      return { ok: false, statusCode: 400, error: 'Message was already sent successfully.' };
    }
    const wallet = this.getOrCreateWhatsAppWallet(params.gymId);
    const config = this.getOrCreateWhatsAppConfig(params.gymId);
    const gym = this.gyms.find((g) => g.id === params.gymId);
    const sendRes = await dispatchWhatsAppTemplateMessage({
      recipientPhone: log.recipientPhone,
      templateName: log.templateName,
      languageCode: config.templates[log.notificationType]?.languageCode ?? 'en',
      bodyParameters: [log.memberName, gym?.name ?? config.senderDisplayName, log.scheduledForDateIso],
      walletBalanceCredits: wallet.balanceCredits,
      env: params.env,
      fetchImpl: params.fetchImpl,
    });

    const nowIso = new Date().toISOString();
    log.attempts += 1;
    log.status = sendRes.status;
    log.providerMessageId = sendRes.providerMessageId;
    log.errorCode = sendRes.errorCode;
    log.errorMessage = sendRes.errorMessage;
    log.updatedAt = nowIso;

    if (
      sendRes.status === 'SENT' &&
      sendRes.creditsToDeduct > 0 &&
      wallet.balanceCredits >= sendRes.creditsToDeduct
    ) {
      log.creditsDeducted += sendRes.creditsToDeduct;
      log.creditReversed = false;
      wallet.balanceCredits -= sendRes.creditsToDeduct;
      wallet.totalConsumedCredits += sendRes.creditsToDeduct;
      wallet.lowCreditAlertActive = wallet.balanceCredits <= config.lowCreditAlertThreshold;
      wallet.updatedAt = nowIso;

      this.whatsappTransactions.unshift({
        id: this.nextId('watx'),
        gymId: params.gymId,
        type: 'CONSUMPTION',
        creditsDelta: -sendRes.creditsToDeduct,
        balanceAfter: wallet.balanceCredits,
        messageLogId: log.id,
        memberId: log.memberId,
        memberName: log.memberName,
        note: `Retry succeeded for ${log.notificationType} to ${log.memberName} (${sendRes.creditsToDeduct} credits)`,
        createdAt: nowIso,
        createdBy: params.actor.name,
      });

      this.addAuditLog({
        scope: 'GYM',
        gymId: params.gymId,
        actorUserId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action: 'WHATSAPP_RETRY_CREDIT_DEDUCTED',
        targetType: 'WHATSAPP_WALLET',
        targetId: log.id,
        details: `Retry of ${log.notificationType} deducted ${sendRes.creditsToDeduct} credits for ${log.memberName} (balance=${wallet.balanceCredits}).`,
      });
    }

    return { ok: true, log };
  }

  /**
   * Idempotent, monotonic WhatsApp Business webhook status processor:
   * - Safely ignores malformed payloads and unknown providerMessageIds without throwing
   * - Prevents out-of-order regressions (e.g. READ -> DELIVERED)
   * - Deduplicates repeated status events
   * - Reverses deducted credit ONCE on async FAILED webhook notification
   */
  applyWhatsAppWebhookPayload(payload: unknown): {
    updated: number;
    updatedCount: number;
    duplicates: number;
    ignored: number;
    creditsReversed: number;
  } {
    const updates = extractWhatsAppWebhookStatuses(payload);
    let updated = 0;
    let duplicates = 0;
    let ignored = 0;
    let creditsReversed = 0;
    const nowIso = new Date().toISOString();

    for (const upd of updates) {
      const log = this.whatsappMessageLogs.find(
        (l) => l.providerMessageId === upd.providerMessageId
      );
      if (!log) {
        ignored += 1;
        continue;
      }

      const decision = evaluateWebhookStatusTransition(log.status, upd.status);
      if (decision === 'DUPLICATE') {
        duplicates += 1;
        continue;
      }
      if (decision === 'IGNORE') {
        ignored += 1;
        continue;
      }

      log.status = upd.status;
      if (upd.errorCode) log.errorCode = upd.errorCode;
      if (upd.errorMessage) log.errorMessage = upd.errorMessage;
      log.updatedAt = nowIso;
      updated += 1;

      if (upd.status === 'FAILED' && log.creditsDeducted > 0 && !log.creditReversed) {
        const refundCredits = log.creditsDeducted;
        const wallet = this.getOrCreateWhatsAppWallet(log.gymId);
        const config = this.getOrCreateWhatsAppConfig(log.gymId);
        wallet.balanceCredits += refundCredits;
        wallet.totalConsumedCredits = Math.max(0, wallet.totalConsumedCredits - refundCredits);
        wallet.lowCreditAlertActive = wallet.balanceCredits <= config.lowCreditAlertThreshold;
        wallet.updatedAt = nowIso;
        log.creditReversed = true;
        creditsReversed += refundCredits;

        this.whatsappTransactions.unshift({
          id: this.nextId('watx'),
          gymId: log.gymId,
          type: 'REVERSAL',
          creditsDelta: refundCredits,
          balanceAfter: wallet.balanceCredits,
          messageLogId: log.id,
          memberId: log.memberId,
          memberName: log.memberName,
          note: `Reversed ${refundCredits} credit(s) after async provider failure (${upd.errorCode ?? 'FAILED'})`,
          createdAt: nowIso,
          createdBy: 'WhatsApp Webhook',
        });

        this.addAuditLog({
          scope: 'GYM',
          gymId: log.gymId,
          actorUserId: 'system-whatsapp-webhook',
          actorName: 'WhatsApp Webhook',
          actorRole: 'SUPER_ADMIN',
          action: 'WHATSAPP_CREDIT_REVERSAL',
          targetType: 'WHATSAPP_WALLET',
          targetId: log.id,
          details: `Reversed ${refundCredits} credit(s) after async provider failure (${upd.errorCode ?? 'FAILED'}); balance=${wallet.balanceCredits}.`,
        });
      }
    }

    return {
      updated,
      updatedCount: updated,
      duplicates,
      ignored,
      creditsReversed,
    };
  }

  // =========================================================================
  // MODULE 5: AUTOMATIC BACKUP & CONTROLLED RECOVERY
  // =========================================================================

  getBackupBaseDir(): string {
    return this.backupStorageDir ?? resolveBackupBaseDir();
  }

  getOrCreateBackupPolicy(gymId: string): GymBackupPolicy {
    let policy = this.backupPolicies.find((p) => p.gymId === gymId);
    if (!policy) {
      policy = createDefaultBackupPolicy(gymId);
      this.backupPolicies.push(policy);
    }
    return policy;
  }

  getGymBackupsOverview(gymId: string) {
    const policy = this.getOrCreateBackupPolicy(gymId);
    const records = this.backupRecords
      .filter((r) => r.gymId === gymId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const auditTrail = this.auditLogs
      .filter(
        (a) =>
          a.gymId === gymId &&
          (a.action.startsWith('GYM_BACKUP_') || a.action === 'BACKUP_POLICY_UPDATED')
      )
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, 30);

    return {
      policy,
      backups: records,
      auditTrail,
    };
  }

  updateGymBackupPolicy(
    gymId: string,
    patch: Partial<Pick<GymBackupPolicy, 'autoBackupEnabled' | 'frequency' | 'retentionCount' | 'retentionDays'>>,
    actor: AuthSessionUser
  ): GymBackupPolicy {
    const policy = this.getOrCreateBackupPolicy(gymId);
    if (patch.autoBackupEnabled !== undefined) {
      policy.autoBackupEnabled = Boolean(patch.autoBackupEnabled);
    }
    if (patch.frequency === 'DAILY' || patch.frequency === 'WEEKLY') {
      policy.frequency = patch.frequency;
    }
    if (patch.retentionCount !== undefined) {
      policy.retentionCount = Math.min(90, Math.max(1, Math.round(patch.retentionCount)));
    }
    if (patch.retentionDays !== undefined) {
      policy.retentionDays = Math.min(365, Math.max(1, Math.round(patch.retentionDays)));
    }
    const intervalMs = (policy.frequency === 'WEEKLY' ? 7 : 1) * 24 * 60 * 60 * 1000;
    const nowIso = new Date().toISOString();
    policy.nextScheduledBackupAt = policy.autoBackupEnabled
      ? new Date(Date.now() + intervalMs).toISOString()
      : null;
    policy.updatedAt = nowIso;

    this.addAuditLog({
      scope: 'GYM',
      gymId,
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'BACKUP_POLICY_UPDATED',
      targetType: 'BACKUP_POLICY',
      targetId: gymId,
      details: `Updated backup policy (auto=${policy.autoBackupEnabled}, frequency=${policy.frequency}, retention=${policy.retentionCount} snapshots / ${policy.retentionDays}d).`,
    });
    return policy;
  }

  private collectCurrentGymRecordCounts(gymId: string): GymBackupRecord['recordCounts'] {
    return {
      members: this.members.filter((m) => m.gymId === gymId).length,
      memberships: this.memberships.filter((ms) => ms.gymId === gymId).length,
      plans: this.plans.filter((p) => p.gymId === gymId).length,
      attendance: this.attendance.filter((a) => a.gymId === gymId).length,
      invoices: this.invoices.filter((i) => i.gymId === gymId).length,
      payments: this.payments.filter((p) => p.gymId === gymId).length,
      staff: this.staff.filter((s) => s.gymId === gymId).length,
      kiosks: this.kiosks.filter((k) => k.gymId === gymId).length,
      announcements: this.announcements.filter((a) => a.gymId === gymId).length,
      notifications: this.notifications.filter((n) => n.gymId === gymId).length,
    };
  }

  createGymBackupSnapshot(params: {
    gymId: string;
    trigger: GymBackupRecord['trigger'];
    actorUserId: string;
    actorName: string;
    actorRole: UserRole;
    now?: Date;
  }):
    | { ok: true; record: GymBackupRecord; prunedIds: string[] }
    | { ok: false; statusCode: number; error: string } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) {
      return { ok: false, statusCode: 404, error: 'Gym not found.' };
    }

    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    const backupId = `bkp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const policy = this.getOrCreateBackupPolicy(gym.id);

    const payload: GymBackupPayload = {
      schemaVersion: 1,
      backupId,
      gymId: gym.id,
      gymName: gym.name,
      createdAt: nowIso,
      createdBy: params.actorName,
      gym: structuredClone(gym),
      members: structuredClone(this.members.filter((m) => m.gymId === gym.id)),
      memberships: structuredClone(this.memberships.filter((ms) => ms.gymId === gym.id)),
      plans: structuredClone(this.plans.filter((p) => p.gymId === gym.id)),
      attendance: structuredClone(this.attendance.filter((a) => a.gymId === gym.id)),
      invoices: structuredClone(this.invoices.filter((i) => i.gymId === gym.id)),
      payments: structuredClone(this.payments.filter((p) => p.gymId === gym.id)),
      staff: structuredClone(this.staff.filter((s) => s.gymId === gym.id)),
      kiosks: structuredClone(this.kiosks.filter((k) => k.gymId === gym.id)),
      announcements: structuredClone(this.announcements.filter((a) => a.gymId === gym.id)),
      notifications: structuredClone(this.notifications.filter((n) => n.gymId === gym.id)),
      whatsappConfig: structuredClone(
        this.whatsappConfigs.find((c) => c.gymId === gym.id) ?? null
      ),
      whatsappWallet: structuredClone(
        this.whatsappWallets.find((w) => w.gymId === gym.id) ?? null
      ),
    };

    try {
      const baseDir = this.getBackupBaseDir();
      const record = writeGymBackupToStorage({
        baseDir,
        payload,
        trigger: params.trigger,
      });

      this.backupRecords.unshift(record);

      const gymRecords = this.backupRecords.filter((r) => r.gymId === gym.id);
      const { kept, prunedIds } = pruneExpiredBackupsFromStorage({
        baseDir,
        records: gymRecords,
        policy,
        nowMs: now.getTime(),
      });
      if (prunedIds.length > 0) {
        const keptIds = new Set(kept.map((k) => k.id));
        this.backupRecords = this.backupRecords.filter(
          (r) => r.gymId !== gym.id || keptIds.has(r.id)
        );
      }

      const intervalMs = (policy.frequency === 'WEEKLY' ? 7 : 1) * 24 * 60 * 60 * 1000;
      policy.lastSuccessfulBackupAt = nowIso;
      policy.lastFailureReason = null;
      policy.nextScheduledBackupAt = policy.autoBackupEnabled
        ? new Date(now.getTime() + intervalMs).toISOString()
        : null;
      policy.updatedAt = nowIso;

      this.addAuditLog({
        scope: 'GYM',
        gymId: gym.id,
        actorUserId: params.actorUserId,
        actorName: params.actorName,
        actorRole: params.actorRole,
        action: 'GYM_BACKUP_CREATED',
        targetType: 'BACKUP',
        targetId: record.id,
        details: `Created ${params.trigger} backup (${record.id}, ${record.sizeBytes} bytes, SHA-256 ${record.sha256Checksum.slice(0, 12)}...).`,
      });

      return { ok: true, record, prunedIds };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Backup write failed.';
      policy.lastFailedBackupAt = nowIso;
      policy.lastFailureReason = message;
      policy.updatedAt = nowIso;

      this.addAuditLog({
        scope: 'GYM',
        gymId: gym.id,
        actorUserId: params.actorUserId,
        actorName: params.actorName,
        actorRole: params.actorRole,
        action: 'GYM_BACKUP_FAILED',
        targetType: 'BACKUP',
        targetId: backupId,
        details: `Backup failed for gym "${gym.name}": ${message}`,
      });

      return { ok: false, statusCode: 500, error: message };
    }
  }

  runDueScheduledBackups(now: Date = new Date()): number {
    let executed = 0;
    for (const gym of this.gyms) {
      if (gym.status !== 'ACTIVE' && gym.status !== 'TRIAL') continue;
      if (gym.deletionState) continue;
      const ent = this.checkGymFeatureAccess(gym.id, 'backup_management');
      if (!ent.allowed) continue;

      const policy = this.getOrCreateBackupPolicy(gym.id);
      if (!policy.autoBackupEnabled) continue;
      if (
        policy.nextScheduledBackupAt &&
        Date.parse(policy.nextScheduledBackupAt) > now.getTime()
      ) {
        continue;
      }

      const res = this.createGymBackupSnapshot({
        gymId: gym.id,
        trigger: 'SCHEDULED',
        actorUserId: 'system-scheduler',
        actorName: 'GymFlow Backup Scheduler',
        actorRole: 'SUPER_ADMIN',
        now,
      });
      if (res.ok) executed += 1;
    }
    return executed;
  }

  verifyGymBackup(
    gymId: string,
    backupId: string
  ): { found: boolean; valid: boolean; reason: string | null; record?: GymBackupRecord } {
    const record = this.backupRecords.find(
      (r) => r.id === backupId && r.gymId === gymId
    );
    if (!record) {
      return { found: false, valid: false, reason: 'Backup record not found.' };
    }
    const result = readAndVerifyGymBackupFromStorage({
      baseDir: this.getBackupBaseDir(),
      record,
    });
    record.verifiedAt = new Date().toISOString();
    record.integrityValid = result.valid;
    if (!result.valid) {
      record.errorMessage = result.reason;
    }
    return {
      found: true,
      valid: result.valid,
      reason: result.reason,
      record,
    };
  }

  exportGymBackupPayload(gymId: string, backupId: string) {
    const record = this.backupRecords.find(
      (r) => r.id === backupId && r.gymId === gymId
    );
    if (!record) return null;
    const verification = readAndVerifyGymBackupFromStorage({
      baseDir: this.getBackupBaseDir(),
      record,
    });
    if (!verification.valid || !verification.envelope) return null;
    return verification.envelope;
  }

  previewGymBackupRestore(
    gymId: string,
    backupId: string
  ): BackupRestorePlanPreview | null {
    const record = this.backupRecords.find(
      (r) => r.id === backupId && r.gymId === gymId
    );
    if (!record) return null;
    const check = this.verifyGymBackup(gymId, backupId);
    const currentCounts = this.collectCurrentGymRecordCounts(gymId);
    return buildRestorePlanPreview({
      record,
      integrityValid: check.valid,
      currentCounts,
    });
  }

  executeGymBackupRestore(params: {
    gymId: string;
    backupId: string;
    confirmationText: string;
    actor: AuthSessionUser;
  }):
    | { ok: true; safetyBackupId: string; restoredRecordCounts: GymBackupRecord['recordCounts'] }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'GYM_OWNER' && params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only the Gym Owner or Super Admin can execute a controlled backup restore.',
      };
    }

    const expectedPhrase = buildRequiredRestorePhrase(params.gymId);
    if (params.confirmationText.trim() !== expectedPhrase) {
      return {
        ok: false,
        statusCode: 400,
        error: `Confirmation phrase mismatch. Type "${expectedPhrase}" exactly to confirm restore.`,
      };
    }

    const record = this.backupRecords.find(
      (r) => r.id === params.backupId && r.gymId === params.gymId
    );
    if (!record) {
      return { ok: false, statusCode: 404, error: 'Backup record not found.' };
    }

    const verification = readAndVerifyGymBackupFromStorage({
      baseDir: this.getBackupBaseDir(),
      record,
    });
    if (!verification.valid || !verification.envelope) {
      return {
        ok: false,
        statusCode: 409,
        error:
          verification.reason ??
          'Backup integrity check failed. Refusing to restore corrupted snapshot.',
      };
    }

    // Create mandatory pre-restore safety backup before touching live gym data
    const safetyBackup = this.createGymBackupSnapshot({
      gymId: params.gymId,
      trigger: 'PRE_RESTORE_SAFETY',
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
    });
    if (!safetyBackup.ok) {
      return {
        ok: false,
        statusCode: 500,
        error: `Aborted restore: unable to create pre-restore safety backup (${safetyBackup.error}).`,
      };
    }

    const payload = verification.envelope.payload;

    // Replace ONLY this gym's data cleanly (strict multi-tenant isolation)
    const gymIdx = this.gyms.findIndex((g) => g.id === params.gymId);
    if (gymIdx >= 0) {
      this.gyms[gymIdx] = structuredClone(payload.gym);
    }
    this.members = [
      ...this.members.filter((m) => m.gymId !== params.gymId),
      ...structuredClone(payload.members),
    ];
    this.memberships = [
      ...this.memberships.filter((ms) => ms.gymId !== params.gymId),
      ...structuredClone(payload.memberships),
    ];
    this.plans = [
      ...this.plans.filter((p) => p.gymId !== params.gymId),
      ...structuredClone(payload.plans),
    ];
    this.attendance = [
      ...this.attendance.filter((a) => a.gymId !== params.gymId),
      ...structuredClone(payload.attendance),
    ];
    this.invoices = [
      ...this.invoices.filter((i) => i.gymId !== params.gymId),
      ...structuredClone(payload.invoices),
    ];
    this.payments = [
      ...this.payments.filter((p) => p.gymId !== params.gymId),
      ...structuredClone(payload.payments),
    ];
    this.staff = [
      ...this.staff.filter((s) => s.gymId !== params.gymId),
      ...structuredClone(payload.staff),
    ];
    this.kiosks = [
      ...this.kiosks.filter((k) => k.gymId !== params.gymId),
      ...structuredClone(payload.kiosks),
    ];
    this.announcements = [
      ...this.announcements.filter((a) => a.gymId !== params.gymId),
      ...structuredClone(payload.announcements),
    ];
    this.notifications = [
      ...this.notifications.filter((n) => n.gymId !== params.gymId),
      ...structuredClone(payload.notifications),
    ];
    if (payload.whatsappConfig) {
      this.whatsappConfigs = [
        ...this.whatsappConfigs.filter((c) => c.gymId !== params.gymId),
        structuredClone(payload.whatsappConfig),
      ];
    }

    record.status = 'RESTORED';

    this.addAuditLog({
      scope: 'GYM',
      gymId: params.gymId,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'GYM_BACKUP_RESTORED',
      targetType: 'BACKUP',
      targetId: record.id,
      details: `Restored gym "${payload.gymName}" from backup ${record.id} (created ${record.createdAt}). Pre-restore safety snapshot saved as ${safetyBackup.record.id}.`,
    });

    return {
      ok: true,
      safetyBackupId: safetyBackup.record.id,
      restoredRecordCounts: record.recordCounts,
    };
  }

  // =========================================================================
  // PART 5: PER-GYM REPORTS PACK & SUPPORT TICKETS
  // =========================================================================

  getReportsPackConfig(): ReportsPackConfig {
    return { ...this.reportsPackConfig };
  }

  updateReportsPackConfig(params: {
    priceMinor: number | null;
    billingNote?: string;
    actor: AuthSessionUser;
  }):
    | { ok: true; config: ReportsPackConfig }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return { ok: false, statusCode: 403, error: 'Super Admin authorization required.' };
    }
    if (
      params.priceMinor !== null &&
      (!Number.isFinite(params.priceMinor) || params.priceMinor < 0)
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Reports pack price must be blank or a non-negative amount.',
      };
    }
    const cleanNote =
      typeof params.billingNote === 'string'
        ? params.billingNote.trim().slice(0, 300)
        : this.reportsPackConfig.billingNote;
    this.reportsPackConfig = {
      priceMinor:
        params.priceMinor === null ? null : Math.round(params.priceMinor),
      currency: 'INR',
      billingNote: cleanNote,
      updatedAt: new Date().toISOString(),
      updatedBy: params.actor.name,
    };
    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: null,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'REPORTS_PACK_CONFIG_UPDATED',
      targetType: 'SAAS_PLAN',
      targetId: 'advanced_reports',
      details: `Updated Reports Pack configuration (${
        this.reportsPackConfig.priceMinor !== null
          ? formatCurrencyMinor(this.reportsPackConfig.priceMinor, 'INR')
          : 'Contact Admin pricing'
      }).`,
    });
    return { ok: true, config: this.getReportsPackConfig() };
  }

  setGymReportsPackAccess(params: {
    gymId: string;
    enabled: boolean;
    actor: AuthSessionUser;
  }):
    | {
        ok: true;
        gymId: string;
        gymName: string;
        enabled: boolean;
        entitlements: ResolvedGymEntitlements;
      }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only Super Admin can enable or disable the Reports pack for a gym.',
      };
    }
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) {
      return { ok: false, statusCode: 404, error: 'Gym tenant not found.' };
    }
    const nowIso = new Date().toISOString();
    const existing = this.gymEntitlementOverrides[gym.id];
    this.gymEntitlementOverrides[gym.id] = {
      ...(existing ?? { gymId: gym.id, updatedAt: nowIso, updatedBy: params.actor.name }),
      gymId: gym.id,
      features: {
        ...(existing?.features ?? {}),
        advanced_reports: Boolean(params.enabled),
      },
      updatedAt: nowIso,
      updatedBy: params.actor.name,
    };

    const entitlements = this.resolveGymEntitlementsForGym(gym.id)!;

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: params.enabled
        ? 'GYM_REPORTS_PACK_ENABLED'
        : 'GYM_REPORTS_PACK_DISABLED',
      targetType: 'GYM',
      targetId: gym.id,
      details: `${params.enabled ? 'Enabled' : 'Disabled'} Reports pack for "${gym.name}" (${gym.id}). Historical data preserved.`,
    });

    return {
      ok: true,
      gymId: gym.id,
      gymName: gym.name,
      enabled: entitlements.features.advanced_reports,
      entitlements,
    };
  }

  createSupportTicket(params: {
    gymId: string;
    actor: AuthSessionUser;
    category: string;
    subject: string;
    description: string;
    idempotencyKey?: string;
  }):
    | { ok: true; ticket: SupportTicketRecord; duplicate: boolean }
    | { ok: false; statusCode: number; error: string } {
    const gym = this.gyms.find((g) => g.id === params.gymId);
    if (!gym) {
      return { ok: false, statusCode: 404, error: 'Gym not found.' };
    }

    const validCategory = SUPPORT_TICKET_CATEGORIES.find(
      (c) => c.value === params.category
    );
    if (!validCategory) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Please select a valid support category.',
      };
    }

    const subject = typeof params.subject === 'string' ? params.subject.trim() : '';
    const description =
      typeof params.description === 'string' ? params.description.trim() : '';

    if (subject.length < 3 || subject.length > 160) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Subject must be between 3 and 160 characters.',
      };
    }
    if (description.length < 5 || description.length > 4000) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Description must be between 5 and 4000 characters.',
      };
    }

    const cleanKey =
      typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim()
        ? params.idempotencyKey.trim().slice(0, 128)
        : undefined;

    if (cleanKey) {
      const existingByKey = this.supportTickets.find(
        (t) => t.gymId === gym.id && t.idempotencyKey === cleanKey
      );
      if (existingByKey) {
        return { ok: true, ticket: structuredClone(existingByKey), duplicate: true };
      }
    }

    // Prevent rapid duplicate submissions (same gym, category, subject, description within 60s)
    const nowMs = Date.now();
    const recentDup = this.supportTickets.find((t) => {
      if (t.gymId !== gym.id) return false;
      if (t.category !== validCategory.value) return false;
      if (t.subject.toLowerCase() !== subject.toLowerCase()) return false;
      if (t.description.toLowerCase() !== description.toLowerCase()) return false;
      const createdMs = new Date(t.createdAt).getTime();
      return Number.isFinite(createdMs) && nowMs - createdMs <= 60_000;
    });
    if (recentDup) {
      return { ok: true, ticket: structuredClone(recentDup), duplicate: true };
    }

    const ownerAccount =
      params.actor.role === 'GYM_OWNER'
        ? { id: params.actor.id, name: params.actor.name }
        : this.users.find(
            (u) =>
              u.role === 'GYM_OWNER' &&
              (u.id === gym.ownerUserId || u.gymId === gym.id)
          ) ?? { id: params.actor.id, name: params.actor.name };

    const now = new Date();
    const nowIso = now.toISOString();
    const year = getGymLocalDateIso(now, DEFAULT_GYM_TIMEZONE).slice(0, 4);
    this.supportTicketSeq += 1;
    const ticketId = this.nextId('sup');
    const ticketNumber = `SUP-${year}-${String(this.supportTicketSeq).padStart(6, '0')}`;

    const initialMessage: SupportTicketMessage = {
      id: this.nextId('supmsg'),
      ticketId,
      senderUserId: params.actor.id,
      senderName: params.actor.name,
      senderRole: params.actor.role,
      body: description,
      createdAt: nowIso,
      idempotencyKey: cleanKey,
    };

    const createdEvent: SupportTicketEvent = {
      id: this.nextId('supevt'),
      type: 'CREATED',
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      toStatus: 'OPEN',
      note: `Ticket opened under ${validCategory.label}`,
      createdAt: nowIso,
    };

    const ticket: SupportTicketRecord = {
      id: ticketId,
      ticketNumber,
      gymId: gym.id,
      gymName: gym.name,
      ownerUserId: ownerAccount.id,
      ownerName: ownerAccount.name,
      category: validCategory.value,
      subject,
      description,
      status: 'OPEN',
      messages: [initialMessage],
      history: [createdEvent],
      createdAt: nowIso,
      updatedAt: nowIso,
      idempotencyKey: cleanKey,
    };

    this.supportTickets.unshift(ticket);

    this.addAuditLog({
      scope: 'GYM',
      gymId: gym.id,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'SUPPORT_TICKET_CREATED',
      targetType: 'GYM',
      targetId: ticket.id,
      details: `Created support ticket ${ticket.ticketNumber} (${validCategory.label}): ${subject}`,
    });

    return { ok: true, ticket: structuredClone(ticket), duplicate: false };
  }

  private summarizeTicketCounts(tickets: SupportTicketRecord[]) {
    const counts: Record<'ALL' | SupportTicketStatus, number> = {
      ALL: tickets.length,
      OPEN: 0,
      IN_PROGRESS: 0,
      WAITING_FOR_OWNER: 0,
      RESOLVED: 0,
      CLOSED: 0,
    };
    for (const t of tickets) {
      counts[t.status] = (counts[t.status] ?? 0) + 1;
    }
    return counts;
  }

  listGymSupportTickets(params: {
    gymId: string;
    status?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }) {
    const gymTickets = this.supportTickets.filter((t) => t.gymId === params.gymId);
    const counts = this.summarizeTicketCounts(gymTickets);

    let filtered = gymTickets;
    if (
      params.status &&
      params.status !== 'ALL' &&
      SUPPORT_TICKET_STATUSES.some((s) => s.value === params.status)
    ) {
      filtered = filtered.filter((t) => t.status === params.status);
    }

    const q = typeof params.search === 'string' ? params.search.trim().toLowerCase() : '';
    if (q) {
      filtered = filtered.filter(
        (t) =>
          t.ticketNumber.toLowerCase().includes(q) ||
          t.subject.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q)
      );
    }

    filtered = [...filtered].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const pageSize = Math.min(50, Math.max(1, Math.round(params.pageSize ?? 20)));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(totalPages, Math.max(1, Math.round(params.page ?? 1)));
    const startIdx = (page - 1) * pageSize;

    return {
      tickets: filtered.slice(startIdx, startIdx + pageSize).map((t) => structuredClone(t)),
      total,
      page,
      pageSize,
      totalPages,
      counts,
    };
  }

  listAllSupportTickets(params: {
    status?: string;
    search?: string;
    gymId?: string;
    page?: number;
    pageSize?: number;
  }) {
    let base = [...this.supportTickets];
    if (params.gymId && params.gymId.trim()) {
      base = base.filter((t) => t.gymId === params.gymId!.trim());
    }
    const counts = this.summarizeTicketCounts(base);

    let filtered = base;
    if (
      params.status &&
      params.status !== 'ALL' &&
      SUPPORT_TICKET_STATUSES.some((s) => s.value === params.status)
    ) {
      filtered = filtered.filter((t) => t.status === params.status);
    }

    const q = typeof params.search === 'string' ? params.search.trim().toLowerCase() : '';
    if (q) {
      filtered = filtered.filter(
        (t) =>
          t.ticketNumber.toLowerCase().includes(q) ||
          t.gymName.toLowerCase().includes(q) ||
          t.ownerName.toLowerCase().includes(q) ||
          t.subject.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q)
      );
    }

    filtered = [...filtered].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const pageSize = Math.min(50, Math.max(1, Math.round(params.pageSize ?? 20)));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(totalPages, Math.max(1, Math.round(params.page ?? 1)));
    const startIdx = (page - 1) * pageSize;

    return {
      tickets: filtered.slice(startIdx, startIdx + pageSize).map((t) => structuredClone(t)),
      total,
      page,
      pageSize,
      totalPages,
      counts,
    };
  }

  getSupportTicketById(ticketId: string): SupportTicketRecord | null {
    const found = this.supportTickets.find(
      (t) => t.id === ticketId || t.ticketNumber === ticketId
    );
    return found ? structuredClone(found) : null;
  }

  replyToSupportTicket(params: {
    ticketId: string;
    actor: AuthSessionUser;
    body: string;
    idempotencyKey?: string;
    nextStatus?: SupportTicketStatus;
  }):
    | {
        ok: true;
        ticket: SupportTicketRecord;
        message: SupportTicketMessage;
        duplicate: boolean;
      }
    | { ok: false; statusCode: number; error: string } {
    const ticket = this.supportTickets.find(
      (t) => t.id === params.ticketId || t.ticketNumber === params.ticketId
    );
    if (!ticket) {
      return { ok: false, statusCode: 404, error: 'Support ticket not found.' };
    }

    const body = typeof params.body === 'string' ? params.body.trim() : '';
    if (body.length < 1 || body.length > 4000) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Reply message must be between 1 and 4000 characters.',
      };
    }

    // Non-Super Admin cannot change ticket status to Admin-only statuses
    if (params.nextStatus !== undefined && params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only Super Admin can change support ticket status.',
      };
    }

    let validNextStatus: SupportTicketStatus | null = null;
    if (params.actor.role === 'SUPER_ADMIN' && params.nextStatus) {
      const matched = SUPPORT_TICKET_STATUSES.find(
        (s) => s.value === params.nextStatus
      );
      if (!matched) {
        return { ok: false, statusCode: 400, error: 'Invalid ticket status.' };
      }
      validNextStatus = matched.value;
    }

    const cleanKey =
      typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim()
        ? params.idempotencyKey.trim().slice(0, 128)
        : undefined;

    if (cleanKey) {
      const existingMsg = ticket.messages.find((m) => m.idempotencyKey === cleanKey);
      if (existingMsg) {
        return {
          ok: true,
          ticket: structuredClone(ticket),
          message: structuredClone(existingMsg),
          duplicate: true,
        };
      }
    }

    const nowIso = new Date().toISOString();
    const message: SupportTicketMessage = {
      id: this.nextId('supmsg'),
      ticketId: ticket.id,
      senderUserId: params.actor.id,
      senderName: params.actor.name,
      senderRole: params.actor.role,
      body,
      createdAt: nowIso,
      idempotencyKey: cleanKey,
    };

    ticket.messages.push(message);
    ticket.history.push({
      id: this.nextId('supevt'),
      type: 'REPLY',
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      createdAt: nowIso,
    });

    if (validNextStatus && ticket.status !== validNextStatus) {
      const prevStatus = ticket.status;
      ticket.status = validNextStatus;
      ticket.history.push({
        id: this.nextId('supevt'),
        type: 'STATUS_CHANGED',
        actorUserId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        fromStatus: prevStatus,
        toStatus: validNextStatus,
        createdAt: nowIso,
      });
    }

    ticket.updatedAt = nowIso;

    if (params.actor.role === 'SUPER_ADMIN') {
      this.addNotification({
        gymId: ticket.gymId,
        recipientUserId: ticket.ownerUserId,
        memberId: null,
        recipientRole: 'OWNER',
        category: 'SYSTEM',
        title: `Support Reply · ${ticket.ticketNumber}`,
        message: `${params.actor.name} replied to "${ticket.subject}": ${body.slice(0, 120)}${body.length > 120 ? '…' : ''}`,
        dedupeKey: `support-reply:${ticket.id}:${message.id}`,
      });
    }

    return {
      ok: true,
      ticket: structuredClone(ticket),
      message: structuredClone(message),
      duplicate: false,
    };
  }

  updateSupportTicketStatus(params: {
    ticketId: string;
    actor: AuthSessionUser;
    status: string;
    assignedToName?: string;
    note?: string;
  }):
    | { ok: true; ticket: SupportTicketRecord }
    | { ok: false; statusCode: number; error: string } {
    if (params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Only Super Admin can update support ticket status.',
      };
    }

    const ticket = this.supportTickets.find(
      (t) => t.id === params.ticketId || t.ticketNumber === params.ticketId
    );
    if (!ticket) {
      return { ok: false, statusCode: 404, error: 'Support ticket not found.' };
    }

    const validStatus = SUPPORT_TICKET_STATUSES.find(
      (s) => s.value === params.status
    );
    if (!validStatus) {
      return { ok: false, statusCode: 400, error: 'Invalid support ticket status.' };
    }

    const nowIso = new Date().toISOString();
    const prevStatus = ticket.status;
    ticket.status = validStatus.value;

    if (typeof params.assignedToName === 'string') {
      const cleanAssignee = params.assignedToName.trim().slice(0, 80);
      ticket.assignedToName = cleanAssignee || undefined;
      ticket.assignedToUserId = cleanAssignee ? params.actor.id : undefined;
    }

    const cleanNote =
      typeof params.note === 'string' && params.note.trim()
        ? params.note.trim().slice(0, 300)
        : undefined;

    ticket.history.push({
      id: this.nextId('supevt'),
      type: 'STATUS_CHANGED',
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      fromStatus: prevStatus,
      toStatus: validStatus.value,
      note: cleanNote,
      createdAt: nowIso,
    });
    ticket.updatedAt = nowIso;

    this.addNotification({
      gymId: ticket.gymId,
      recipientUserId: ticket.ownerUserId,
      memberId: null,
      recipientRole: 'OWNER',
      category: 'SYSTEM',
      title: `Support Ticket ${validStatus.label} · ${ticket.ticketNumber}`,
      message: `Ticket "${ticket.subject}" was updated from ${prevStatus.replace(/_/g, ' ')} to ${validStatus.label}.${cleanNote ? ` Note: ${cleanNote}` : ''}`,
      dedupeKey: `support-status:${ticket.id}:${nowIso}`,
    });

    this.addAuditLog({
      scope: 'PLATFORM',
      gymId: ticket.gymId,
      actorUserId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'SUPPORT_TICKET_STATUS_UPDATED',
      targetType: 'GYM',
      targetId: ticket.id,
      details: `Updated ticket ${ticket.ticketNumber} (${ticket.gymName}) from ${prevStatus} to ${validStatus.value}.`,
    });

    return { ok: true, ticket: structuredClone(ticket) };
  }
}

export const store = new GymFlowStore();
