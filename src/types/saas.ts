export type UserRole =
  | 'SUPER_ADMIN'
  | 'GYM_OWNER'
  | 'GYM_STAFF'
  | 'GYM_MEMBER';

export type StaffPermission =
  | 'dashboard.view'
  | 'members.view'
  | 'members.create'
  | 'members.edit'
  | 'members.archive'
  | 'members.export'
  | 'membership.view'
  | 'membership.create'
  | 'membership.edit'
  | 'membership.freeze'
  | 'membership.renew'
  | 'attendance.view'
  | 'attendance.manualCheckIn'
  | 'attendance.override'
  | 'payments.view'
  | 'payments.create'
  | 'payments.refund'
  | 'payments.export'
  | 'staff.view'
  | 'staff.create'
  | 'staff.edit'
  | 'staff.permissions'
  | 'settings.view'
  | 'settings.edit'
  | 'reports.view'
  | 'reports.export';

/** Exact 7 assignable custom permissions for gym staff accounts */
export type CustomStaffPermission =
  | 'dashboard.view'
  | 'members.view'
  | 'attendance.manualCheckIn'
  | 'members.create'
  | 'members.edit'
  | 'members.archive'
  | 'payments.create';

export const ALL_STAFF_PERMISSIONS: StaffPermission[] = [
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
  'payments.refund',
  'payments.export',
  'staff.view',
  'staff.create',
  'staff.edit',
  'staff.permissions',
  'settings.view',
  'settings.edit',
  'reports.view',
  'reports.export',
];

export const CHECK_IN_ONLY_STAFF_PERMISSIONS: StaffPermission[] = [
  'attendance.view',
  'attendance.manualCheckIn',
];

export type GymStatus = 'TRIAL' | 'ACTIVE' | 'SUSPENDED' | 'CANCELLED';

export type BillingInterval = 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY';

export type KioskQrMode = 'STATIC' | 'ROTATING';

export interface GymSettings {
  gymName: string;
  logoText: string;
  address: string;
  city?: string;
  state?: string;
  country?: string;
  phone: string;
  /** Dedicated front-desk / member Help Desk phone number (distinct from owner OTP & staff phones) */
  helpDeskPhone?: string;
  email: string;
  timezone: string; // default Asia/Kolkata
  currency: string; // default INR
  operatingHours: string;
  taxRatePercent: number; // e.g. 18 for GST
  maxStaffDiscountPercent: number;
  freezeRequiresApproval: boolean;
  allowMultipleCheckInsPerDay: boolean;
  /** Partial-payment activation policy: when false (default), partially paid memberships remain Pending Payment until fully settled. */
  allowPartialPaymentActivation?: boolean;
  minCheckInIntervalMinutes: number;
  qrMode: KioskQrMode;
  qrTokenTtlSeconds: number;
  memberIdPrefix: string;
  paymentMethods: PaymentMethod[];
  notificationsEnabled: boolean;
}

export type TenantDeletionState = 'IN_PROGRESS' | 'FAILED';

export interface GymBranch {
  id: string;
  name: string;
  code?: string;
}

export interface GymRecord {
  id: string;
  /** Standardised human-readable Gym ID (e.g. GF-KA-001). Internal `id` remains immutable. */
  gymCode?: string;
  name: string;
  slug: string;
  ownerUserId: string;
  status: GymStatus;
  createdAtIso: string; // YYYY-MM-DD in platform timezone
  cancelledAtIso: string | null;
  deletionState?: TenantDeletionState | null;
  deletionInitiatedAt?: string | null;
  deletionFailureReason?: string | null;
  branches?: GymBranch[];
  settings: GymSettings;
}

export interface OwnedGymSummary {
  id: string;
  gymCode?: string;
  name: string;
  address: string;
  city?: string;
  state?: string;
  country?: string;
  status: GymStatus;
  planId: string;
  planName: string;
  subscriptionStatus: SaasSubscription['status'];
  billingInterval: BillingInterval;
  renewalDateIso: string;
}

export type EntitlementFeatureKey =
  | 'members'
  | 'attendance_qr'
  | 'payments'
  | 'advanced_reports'
  | 'staff_management'
  | 'member_portal'
  | 'whatsapp_automation'
  | 'workout_diet'
  | 'multi_branch'
  | 'consolidated_analytics'
  | 'backup_management';

export const ALL_ENTITLEMENT_FEATURES: EntitlementFeatureKey[] = [
  'members',
  'attendance_qr',
  'payments',
  'advanced_reports',
  'staff_management',
  'member_portal',
  'whatsapp_automation',
  'workout_diet',
  'multi_branch',
  'consolidated_analytics',
  'backup_management',
];

export interface SaaSPlanDefinition {
  id: string;
  code: 'STARTER' | 'GROWTH' | 'PRO' | 'ENTERPRISE' | string;
  name: string;
  description: string;
  /** Integer minor units (paise, INR before GST) */
  monthlyPriceMinor: number;
  /** Integer minor units (paise, INR before GST, 365 days) */
  annualPriceMinor: number;
  monthlyDurationDays: number;
  annualDurationDays: number;
  /** null means unlimited */
  maxActiveMembers: number | null;
  /** null means unlimited */
  maxBranches: number | null;
  /** null means unlimited */
  maxStaff: number | null;
  isCustomEnterprise: boolean;
  isActive: boolean;
  features: Record<EntitlementFeatureKey, boolean>;
  updatedAt: string;
}

export interface GymEntitlementOverride {
  gymId: string;
  customMonthlyPriceMinor?: number | null;
  customAnnualPriceMinor?: number | null;
  maxActiveMembers?: number | null;
  maxBranches?: number | null;
  maxStaff?: number | null;
  features?: Partial<Record<EntitlementFeatureKey, boolean>>;
  notes?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface ResolvedGymEntitlements {
  gymId: string;
  planId: string;
  planCode: string;
  planName: string;
  subscriptionStatus: SaasSubscription['status'];
  billingInterval: BillingInterval;
  isPaidPlan: boolean;
  isTrial: boolean;
  isInGracePeriod: boolean;
  graceDaysRemaining: number;
  trialDaysRemaining: number;
  trialDurationDays?: number | null;
  trialEndDateIso?: string | null;
  features: Record<EntitlementFeatureKey, boolean>;
  limits: {
    maxActiveMembers: number | null;
    maxBranches: number | null;
    maxStaff: number | null;
  };
  usage: {
    activeMembers: number;
    branches: number;
    staff: number;
  };
  canAddMember: boolean;
  canAddBranch: boolean;
  canAddStaff: boolean;
}

export type TenantDeletionStage =
  | 'attendance'
  | 'payments'
  | 'invoices'
  | 'memberships'
  | 'members'
  | 'plans'
  | 'kiosks'
  | 'notifications'
  | 'announcements'
  | 'staff'
  | 'saasPayments'
  | 'saasInvoices'
  | 'saasSubscriptions'
  | 'gymAuditLogs'
  | 'tenantUserLinks'
  | 'tenantCounters'
  | 'gymDocument';

export interface TenantDeletionCounts {
  ownerAndStaffUsers: number;
  memberUsers: number;
  staffRecords: number;
  members: number;
  memberships: number;
  plans: number;
  attendance: number;
  invoices: number;
  payments: number;
  kiosks: number;
  notifications: number;
  announcements: number;
  saasSubscriptions: number;
  saasInvoices: number;
  saasPayments: number;
  gymAuditLogs: number;
}

export interface TenantDeletionDataSummary {
  gymId: string;
  gymName: string;
  status: GymStatus;
  deletionState: TenantDeletionState | null;
  deletionFailureReason: string | null;
  counts: TenantDeletionCounts;
  totalAssociatedRecords: number;
}

export interface TenantDeletionAuditRecord {
  id: string;
  tenantId: string;
  gymName: string;
  superAdminUserId: string;
  superAdminName: string;
  superAdminEmail: string;
  superAdminPhone?: string;
  initiatedAt: string;
  completedAt: string | null;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
  failedStage: TenantDeletionStage | null;
  failureReason: string | null;
  deletedCounts: TenantDeletionCounts;
  batchesExecuted: number;
}

export interface SaasSubscription {
  id: string;
  gymId: string;
  planId?: string;
  planName: string;
  billingInterval: BillingInterval;
  /** Integer minor units (e.g., paise for INR) */
  priceMinor: number;
  status: 'ACTIVE' | 'TRIAL' | 'CANCELLED' | 'PAST_DUE';
  startDateIso: string;
  endDateIso: string;
  /** Configured trial duration in days (e.g. 7 for default free trial, or custom days) */
  trialDurationDays?: number | null;
  gracePeriodDays?: number;
  scheduledPlanId?: string | null;
  scheduledPlanName?: string | null;
  scheduledBillingInterval?: BillingInterval | null;
  scheduledChangeDateIso?: string | null;
  cancelAtPeriodEnd?: boolean;
  autoRenewAuthorized?: boolean;
}

export type SaasPlanChangeType = 'UPGRADE' | 'DOWNGRADE' | 'SAME_TIER' | 'INITIAL';

export interface SaasPlanChangeHistoryRecord {
  id: string;
  gymId: string;
  gymCode?: string;
  gymName?: string;
  previousPlanId: string | null;
  previousPlanName: string;
  previousBillingInterval: BillingInterval | null;
  previousPriceMinor: number;
  newPlanId: string;
  newPlanName: string;
  newBillingInterval: BillingInterval;
  newPriceMinor: number;
  changeType: SaasPlanChangeType;
  remainingDays: number;
  cycleDays: number;
  prorationCreditMinor: number;
  amountPayableMinor: number;
  amountChargedMinor?: number;
  refundIssuedMinor: number;
  financialTreatmentNote: string;
  effectiveDateIso: string;
  paymentId?: string | null;
  invoiceId?: string | null;
  transactionReference?: string | null;
  reason?: string;
  changedByUserId: string;
  changedByName: string;
  createdAt: string;
}

export type SaasPaymentMethod =
  | 'CASH'
  | 'UPI'
  | 'BANK_TRANSFER'
  | 'CARD'
  | 'OTHER';

export type SaasPaymentVerificationStatus =
  | 'VERIFIED'
  | 'PENDING_VERIFICATION'
  | 'UNVERIFIED'
  | 'FAILED';

export interface SaasPaymentRecord {
  id: string;
  gymId: string;
  subscriptionId: string | null;
  invoiceId?: string | null;
  category: 'RECURRING' | 'ONE_TIME';
  amountMinor: number;
  refundAmountMinor: number;
  status: PaymentStatus;
  verificationStatus?: SaasPaymentVerificationStatus;
  verifiedByName?: string | null;
  verifiedAt?: string | null;
  paymentDateIso: string;
  refundDateIso?: string | null;
  paymentMethod?: SaasPaymentMethod;
  transactionReference?: string;
  notes?: string;
  recordedByUserId?: string;
  recordedByName?: string;
  recordedByEmail?: string;
  idempotencyKey?: string;
  createdAt?: string;
  requestedPlanId?: string | null;
  requestedPlanName?: string | null;
  requestedBillingInterval?: BillingInterval | null;
}

export interface SaasRenewalEligibility {
  eligible: boolean;
  reason: string;
  daysUntilExpiry: number | null;
  renewalAvailableFromIso: string | null;
  windowDays: number;
  hasPendingRenewal: boolean;
  pendingPaymentId: string | null;
  pendingTransactionReference: string | null;
  pendingAmountMinor: number | null;
  pendingPlanName: string | null;
  pendingBillingInterval: BillingInterval | null;
  pendingSubmittedAt: string | null;
}

export interface SaasInvoiceRecord {
  id: string;
  invoiceNumber?: string;
  gymId: string;
  gymCode?: string;
  subscriptionId?: string | null;
  planId?: string | null;
  planName?: string | null;
  billingInterval?: BillingInterval | null;
  createdAtIso?: string;
  createdAt?: string;
  billingPeriodStartIso?: string | null;
  billingPeriodEndIso?: string | null;
  idempotencyKey?: string;
  totalMinor: number;
  amountPaidMinor: number;
  status: InvoiceStatus;
  dueDateIso: string;
  paidDateIso?: string | null;
}

export interface TenantPaymentRequiredInfo {
  code: 'TRIAL_EXPIRED_PAYMENT_REQUIRED';
  gymId: string;
  gymCode?: string;
  gymName: string;
  planName: string;
  billingInterval: BillingInterval;
  amountDueMinor: number;
  trialEndDateIso: string | null;
  trialDurationDays?: number | null;
  message: string;
}

export interface AuthSessionUser {
  id: string;
  email: string;
  name: string;
  phone?: string;
  role: UserRole;
  gymId: string | null;
  ownedGyms?: OwnedGymSummary[];
  memberId: string | null;
  staffRoleLabel: string | null;
  permissions: StaffPermission[];
  themePreference?: ThemePreference;
  isDemoSession?: boolean;
  trialInfo?: {
    endDateIso: string;
    daysRemaining: number;
    trialDurationDays?: number | null;
  } | null;
  tenantAccessBlocked?: TenantPaymentRequiredInfo | null;
}

export type PlanDurationType =
  | 'MONTHLY'
  | 'QUARTERLY'
  | 'HALF_YEARLY'
  | 'YEARLY'
  | 'CUSTOM_DAYS'
  | 'TRIAL';

export interface MembershipPlan {
  id: string;
  gymId: string;
  name: string;
  description: string;
  durationType: PlanDurationType;
  /** Months for calendar types (1,3,6,12) or days for CUSTOM_DAYS / TRIAL */
  durationValue: number;
  /** Integer minor units (paise) */
  priceMinor: number;
  discountAllowed: boolean;
  maxDiscountPercent: number;
  taxable: boolean;
  freezeAllowed: boolean;
  freezeLimitCount: number;
  maxFreezeDays: number;
  features: string[];
  status: 'ACTIVE' | 'ARCHIVED';
  createdAt: string;
  updatedAt: string;
}

export type EffectiveMembershipStatus =
  | 'PENDING'
  | 'PENDING_PAYMENT'
  | 'ACTIVE'
  | 'FROZEN'
  | 'EXPIRED'
  | 'CANCELLED';

export interface MembershipFreeze {
  id: string;
  freezeStartDate: string; // YYYY-MM-DD inclusive
  freezeEndDate: string; // YYYY-MM-DD inclusive
  freezeDays: number;
  reason: string;
  approvedBy: string;
  status: 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  createdAt: string;
}

export interface MembershipRecord {
  id: string;
  gymId: string;
  branchId?: string | null;
  memberId: string;
  planId: string;
  planName: string;
  startDate: string; // YYYY-MM-DD gym-local
  originalEndDate: string; // YYYY-MM-DD gym-local
  endDate: string; // YYYY-MM-DD gym-local (adjusted for freezes)
  activationDate: string;
  createdDate: string;
  renewalOfMembershipId: string | null;
  cancelledAt: string | null;
  suspended: boolean;
  isTrial?: boolean;
  trialDays?: number | null;
  /** Explicit owner/admin complimentary authorization (exempt from payment activation gate) */
  isComplimentary?: boolean;
  complimentaryAuthorizedBy?: string | null;
  complimentaryAuthorizedAt?: string | null;
  complimentaryReason?: string | null;
  /** Explicit owner/admin pay-later authorization (allows activation prior to settlement) */
  payLaterAuthorized?: boolean;
  payLaterAuthorizedBy?: string | null;
  payLaterAuthorizedAt?: string | null;
  payLaterReason?: string | null;
  /** Authoritatively reconciled activation state derived from verified payments, trial validity, and gym policy */
  paymentActivationStatus?: 'ACTIVATED' | 'PENDING_PAYMENT';
  freezes: MembershipFreeze[];
  statusEvents: Array<{
    dateIso: string;
    status: EffectiveMembershipStatus;
    note: string;
  }>;
}

export type MemberAccountStatus = 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';

export interface GymMemberRecord {
  id: string; // internal doc ID
  memberCode: string; // GYMNAME-001 (existing legacy IDs preserved)
  gymId: string;
  branchId?: string | null;
  userId: string | null;
  name: string;
  phone: string;
  email: string;
  avatarUrl: string;
  gender: string;
  dateOfBirth: string;
  address?: string;
  emergencyContact: string;
  dateOfJoining: string; // YYYY-MM-DD
  accountStatus: MemberAccountStatus;
  currentMembershipId: string | null;
  whatsappOptIn?: boolean;
  notes: string;
}

export type PaymentMethod =
  | 'CASH'
  | 'UPI'
  | 'CARD'
  | 'BANK_TRANSFER'
  | 'ONLINE';

export type PaymentStatus =
  | 'PENDING'
  | 'SUCCESS'
  | 'FAILED'
  | 'REFUNDED'
  | 'PARTIALLY_REFUNDED'
  | 'CANCELLED';

export type SaleCategory = 'NEW_MEMBERSHIP' | 'RENEWAL' | 'UPGRADE' | 'ADD_ON';

export type DiscountType = 'NONE' | 'FIXED' | 'PERCENTAGE';

export interface InvoiceLineItem {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  amountMinor: number;
}

export type InvoiceStatus =
  | 'PAID'
  | 'PARTIALLY_PAID'
  | 'UNPAID'
  | 'OVERDUE'
  | 'VOID';

export interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  gymId: string;
  branchId?: string | null;
  memberId: string;
  membershipId: string | null;
  saleCategory: SaleCategory;
  invoiceDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  items: InvoiceLineItem[];
  subtotalMinor: number;
  discountType: DiscountType;
  discountValue: number;
  discountMinor: number;
  discountReason: string;
  taxRatePercent: number;
  taxMinor: number;
  totalMinor: number;
  amountPaidMinor: number;
  balanceDueMinor: number;
  status: InvoiceStatus;
  voided: boolean;
  /** Optional idempotency key to prevent duplicate invoice generation */
  idempotencyKey?: string;
  /** Optional deferred trial-to-paid membership transition details applied once invoice is fully paid via verified payment */
  pendingConversion?: {
    planId: string;
    planName: string;
    durationType: Exclude<PlanDurationType, 'TRIAL'>;
    durationValue: number;
    trialMembershipId: string;
  } | null;
}

export interface PaymentRecord {
  id: string;
  idempotencyKey: string;
  receiptNumber: string;
  gymId: string;
  branchId?: string | null;
  memberId: string;
  membershipId: string | null;
  invoiceId: string;
  saleCategory: SaleCategory;
  amountMinor: number;
  refundAmountMinor: number;
  currency: string;
  paymentMethod: PaymentMethod;
  transactionReference: string;
  status: PaymentStatus;
  paymentDate: string; // YYYY-MM-DD
  notes?: string;
  createdAt: string;
  createdBy: string;
  refundHistory: Array<{
    id: string;
    amountMinor: number;
    reason: string;
    refundDate: string;
    processedBy: string;
    idempotencyKey?: string;
  }>;
}

export interface GymAttendanceRecord {
  id: string;
  gymId: string;
  branchId?: string | null;
  memberId: string;
  memberName: string;
  memberCode: string;
  membershipId: string | null;
  checkInDate: string; // YYYY-MM-DD gym-local
  checkInTime: string; // e.g. "07:18 AM"
  checkInHour: number; // 0-23 gym-local
  checkOutTime: string | null;
  method: 'QR_KIOSK' | 'MANUAL_STAFF' | 'MANUAL_OVERRIDE';
  kioskId: string | null;
  status: 'SUCCESS';
  note: string;
  createdAt: string;
  timestampMs: number;
  recordedByUserId?: string | null;
  recordedByName?: string | null;
  recordedByRole?: UserRole | null;
}

export interface KioskDevice {
  id: string;
  gymId: string;
  name: string;
  location: string;
  active: boolean;
  staticTokenVersion?: number;
}

export interface StaffAccountRecord {
  id: string;
  userId: string;
  gymId: string;
  name: string;
  email: string;
  phone: string;
  roleTitle:
    | 'Owner'
    | 'Manager'
    | 'Receptionist'
    | 'Trainer'
    | 'Check-In Staff'
    | 'Custom';
  isOwner: boolean;
  permissions: StaffPermission[];
  maxDiscountPercent: number;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  dedupeKey: string;
  gymId: string;
  recipientRole: 'MEMBER' | 'OWNER';
  recipientUserId: string | null;
  memberId: string | null;
  category:
    | 'MEMBERSHIP_EXPIRING'
    | 'MEMBERSHIP_EXPIRED'
    | 'MEMBERSHIP_RENEWED'
    | 'PAYMENT_RECEIVED'
    | 'PAYMENT_FAILED'
    | 'CHECK_IN'
    | 'ANNOUNCEMENT'
    | 'SYSTEM';
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface AnnouncementItem {
  id: string;
  gymId: string;
  title: string;
  body: string;
  publishedAt: string;
  authorName: string;
}

export interface AuditLogEntry {
  id: string;
  scope: 'PLATFORM' | 'GYM';
  gymId: string | null;
  actorUserId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  timestamp: string;
}

export type WhatsAppNotificationType =
  | 'EXPIRY_REMINDER_7D'
  | 'EXPIRY_REMINDER_3D'
  | 'EXPIRY_REMINDER_1D'
  | 'EXPIRY_REMINDER_0D'
  | 'MEMBERSHIP_EXPIRED'
  | 'PAYMENT_DUE_REMINDER'
  | 'BIRTHDAY_WISH'
  | 'PAYMENT_CONFIRMATION'
  | 'RENEWAL_CONFIRMATION'
  | 'MANUAL_REMINDER'
  | 'MANUAL_ANNOUNCEMENT';

export type WhatsAppDeliveryStatus =
  | 'QUEUED'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'FAILED'
  | 'NOT_CONFIGURED'
  | 'OWNER_CONFIRMED_SENT';

export type WhatsAppDeliveryChannel = 'WHATSAPP_BUSINESS_API' | 'DIRECT_WHATSAPP';

export type DirectWhatsAppMessageType =
  | 'PAYMENT_REMINDER'
  | 'MEMBERSHIP_EXPIRY'
  | 'ANNOUNCEMENT'
  | 'GENERAL';

export type DirectWhatsAppDraftStatus = 'OPENED' | 'OWNER_CONFIRMED_SENT' | 'CANCELLED';

export interface DirectWhatsAppTemplateOption {
  type: DirectWhatsAppMessageType;
  label: string;
  description: string;
  templateText: string;
  renderedText: string;
}

export interface DirectWhatsAppDraftRecord {
  id: string;
  gymId: string;
  memberId: string;
  memberName: string;
  memberCode: string;
  recipientPhone: string;
  normalizedPhone: string;
  messageType: DirectWhatsAppMessageType;
  messageText: string;
  waMeUrl: string;
  whatsappWebUrl: string;
  status: DirectWhatsAppDraftStatus;
  creditsRequired: number;
  creditsDeducted: number;
  messageLogId: string | null;
  transactionId: string | null;
  createdByUserId: string;
  createdByName: string;
  createdAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
  confirmIdempotencyKey: string | null;
}

export interface DirectWhatsAppMemberContext {
  gymId: string;
  gymName: string;
  member: {
    id: string;
    memberCode: string;
    name: string;
    phone: string;
    normalizedPhone: string | null;
    phoneValid: boolean;
    phoneError: string | null;
    planName: string | null;
    membershipEndDate: string | null;
    outstandingDueMinor: number;
    outstandingDueFormatted: string;
  };
  wallet: {
    balanceCredits: number;
    creditsRequired: number;
    hasSufficientCredits: boolean;
    remainingAfterSend: number;
  };
  templates: DirectWhatsAppTemplateOption[];
  recentDirectLogs: WhatsAppMessageLog[];
}

export interface WhatsAppCreditPack {
  id: string;
  credits: number;
  priceMinor: number; // INR paise before GST
  label: string;
}

export interface WhatsAppTemplateMapping {
  type: WhatsAppNotificationType;
  enabled: boolean;
  templateName: string;
  languageCode: string;
}

export interface WhatsAppConfigRecord {
  gymId: string;
  enabled: boolean;
  timezone: string;
  senderDisplayName: string;
  lowCreditAlertThreshold: number;
  schedules: {
    days7Before: boolean;
    days3Before: boolean;
    days1Before: boolean;
    onExpiryDay: boolean;
    membershipExpired: boolean;
    paymentDueReminder?: boolean;
    birthdayWishes?: boolean;
    paymentConfirmation: boolean;
    renewalConfirmation: boolean;
  };
  templates: Record<WhatsAppNotificationType, WhatsAppTemplateMapping>;
  updatedAt: string;
}

export interface WhatsAppWalletRecord {
  gymId: string;
  balanceCredits: number;
  totalPurchasedCredits: number;
  totalConsumedCredits: number;
  lowCreditAlertActive: boolean;
  updatedAt: string;
}

export type WhatsAppCreditPurchaseBillingMode =
  | 'NEXT_SUBSCRIPTION_BILLING'
  | 'PAYMENT_REFERENCE_VERIFICATION';

export type WhatsAppCreditPurchaseStatus =
  | 'PENDING_BILLING_ADDON'
  | 'PENDING_VERIFICATION'
  | 'VERIFIED'
  | 'REJECTED'
  | 'NEEDS_ADMIN_RESOLUTION';

export interface WhatsAppCreditPurchaseRecord {
  id: string;
  gymId: string;
  gymCode?: string;
  gymName?: string;
  ownerName?: string;
  ownerPhone?: string;
  packId: string;
  packLabel: string;
  credits: number;
  amountMinor: number;
  billingMode: WhatsAppCreditPurchaseBillingMode;
  status: WhatsAppCreditPurchaseStatus;
  paymentReference: string | null;
  linkedSaasInvoiceId: string | null;
  linkedSaasPaymentId: string | null;
  requestedByUserId: string;
  requestedByName: string;
  requestedAt: string;
  verifiedByUserId: string | null;
  verifiedByName: string | null;
  verifiedAt: string | null;
  rejectedReason: string | null;
  resolutionNote: string | null;
  idempotencyKey?: string;
}

export type WhatsAppCreditTransactionType =
  | 'PURCHASE'
  | 'CREDITS_ADDED'
  | 'CONSUMPTION'
  | 'REFUND'
  | 'REVERSAL'
  | 'ADJUSTMENT';

export interface WhatsAppCreditTransaction {
  id: string;
  gymId: string;
  type: WhatsAppCreditTransactionType;
  creditsDelta: number;
  balanceAfter: number;
  packId?: string | null;
  purchaseId?: string | null;
  amountMinor?: number | null;
  paymentReference?: string | null;
  messageLogId?: string | null;
  memberId?: string | null;
  memberName?: string | null;
  note: string;
  createdAt: string;
  createdBy: string;
}

export interface WhatsAppWalletReconciliation {
  recordedBalance: number;
  ledgerComputedBalance: number;
  isReconciled: boolean;
  ledgerEntryCount: number;
}

export interface WhatsAppDashboardMetrics {
  credits: number;
  expired: number;
  sent: number;
  read: number;
}

export type WhatsAppManualRecipientGroup =
  | 'EXPIRED'
  | 'DUE'
  | 'EXPIRING_TODAY'
  | 'EXPIRING_1_3_DAYS'
  | 'EXPIRING_4_7_DAYS'
  | 'EXPIRING_8_15_DAYS'
  | 'BIRTHDAY_MEMBERS';

export type WhatsAppManualMessageType =
  | 'EXPIRY_REMINDER'
  | 'MEMBERSHIP_EXPIRED'
  | 'PAYMENT_DUE_REMINDER'
  | 'BIRTHDAY_WISH'
  | 'ANNOUNCEMENT_GYM_OPENING'
  | 'ANNOUNCEMENT_GYM_CLOSING'
  | 'ANNOUNCEMENT_CUSTOM';

export type BirthdayWishSendStatus = 'PENDING' | 'SENT' | 'FAILED';

export interface WhatsAppActiveMemberOption {
  memberId: string;
  memberName: string;
  memberCode: string;
  phone: string;
  normalizedPhone: string;
  planName: string;
  membershipEndDate: string;
  dateOfBirth: string | null;
  isBirthdayToday: boolean;
  birthdayWishStatus: BirthdayWishSendStatus;
}

export interface WhatsAppBirthdayMemberItem {
  memberId: string;
  memberName: string;
  memberCode: string;
  phone: string;
  normalizedPhone: string | null;
  dateOfBirth: string;
  membershipStatus: 'ACTIVE' | 'EXPIRING_SOON';
  membershipStatusLabel: string;
  planName: string;
  membershipEndDate: string;
  whatsappOptIn: boolean;
  messagingEligible: boolean;
  ineligibleReason: string | null;
  birthdayWishStatus: BirthdayWishSendStatus;
  deliveryStatus: WhatsAppDeliveryStatus | null;
  sentAt: string | null;
  providerMessageId: string | null;
  lastError: string | null;
  birthdayYear: string;
}

export interface WhatsAppBirthdayHistoryItem {
  id: string;
  memberId: string;
  memberName: string;
  recipientPhone: string;
  status: WhatsAppDeliveryStatus;
  providerMessageId: string | null;
  scheduledForDateIso: string;
  birthdayYear: string;
  renderedMessage?: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface WhatsAppManualPreviewRecipient {
  memberId: string;
  memberName: string;
  memberCode?: string;
  rawPhone: string;
  normalizedPhone: string | null;
  valid: boolean;
  exclusionReason: string | null;
  dueAmountMinor?: number;
  membershipEndDate?: string | null;
  birthdayDate?: string | null;
  birthdayWishAlreadySent?: boolean;
  personalizedMessage?: string;
  waChatUrl?: string | null;
}

export interface WhatsAppManualSendPreview {
  totalSelected: number;
  validCount: number;
  invalidOrOptedOutCount: number;
  creditsPerMessage?: number;
  estimatedCredits: number;
  availableCredits: number;
  remainingCreditsAfter?: number;
  shortfallCredits?: number;
  hasSufficientCredits: boolean;
  providerConfigured: boolean;
  messageType: WhatsAppManualMessageType;
  templateName: string;
  previewText: string;
  recipients: WhatsAppManualPreviewRecipient[];
}

export interface WhatsAppMessageLog {
  id: string;
  gymId: string;
  memberId: string;
  memberName: string;
  recipientPhone: string;
  membershipId: string | null;
  notificationType: WhatsAppNotificationType;
  templateName: string;
  idempotencyKey: string;
  status: WhatsAppDeliveryStatus;
  providerMessageId: string | null;
  creditsDeducted: number;
  creditReversed?: boolean;
  attempts: number;
  errorCode: string | null;
  errorMessage: string | null;
  renderedMessage?: string | null;
  deliveryChannel?: WhatsAppDeliveryChannel;
  directMessageType?: DirectWhatsAppMessageType;
  scheduledForDateIso: string;
  createdAt: string;
  updatedAt: string;
}

export type BackupStatus = 'COMPLETED' | 'FAILED' | 'RESTORED';

export interface GymBackupPolicy {
  gymId: string;
  autoBackupEnabled: boolean;
  frequency: 'DAILY' | 'WEEKLY';
  retentionCount: number; // number of backups to keep
  retentionDays: number;
  lastSuccessfulBackupAt: string | null;
  lastFailedBackupAt: string | null;
  lastFailureReason: string | null;
  nextScheduledBackupAt: string | null;
  updatedAt: string;
}

export interface GymBackupRecord {
  id: string;
  gymId: string;
  trigger: 'SCHEDULED' | 'MANUAL' | 'PRE_RESTORE_SAFETY';
  status: BackupStatus;
  storageKey: string; // relative path inside isolated BACKUP_STORAGE_DIR
  sha256Checksum: string;
  sizeBytes: number;
  recordCounts: {
    members: number;
    memberships: number;
    plans: number;
    attendance: number;
    invoices: number;
    payments: number;
    staff: number;
    kiosks: number;
    announcements: number;
    notifications: number;
  };
  verifiedAt: string | null;
  integrityValid: boolean | null;
  errorMessage: string | null;
  createdAt: string;
  createdBy: string;
}

export interface BackupRestorePlanPreview {
  backupId: string;
  gymId: string;
  backupCreatedAt: string;
  integrityValid: boolean;
  requiredConfirmationPhrase: string;
  currentCounts: GymBackupRecord['recordCounts'];
  backupCounts: GymBackupRecord['recordCounts'];
  warnings: string[];
}

export type ThemePreference = 'light' | 'dark' | 'system';

// ==================== PART 5: REPORTS PACK & SUPPORT TICKETS ====================

export interface ReportsPackConfig {
  /** Optional Admin-configured price in minor units (paise). Null means contact/custom pricing — never invented. */
  priceMinor: number | null;
  currency: string;
  billingNote: string;
  updatedAt: string;
  updatedBy: string;
}

export type SupportTicketCategory =
  | 'TECHNICAL_ISSUE'
  | 'BILLING_SUBSCRIPTION'
  | 'ATTENDANCE_QR'
  | 'MEMBER_MANAGEMENT'
  | 'FEATURE_REQUEST'
  | 'GENERAL_FEEDBACK';

export const SUPPORT_TICKET_CATEGORIES: Array<{
  value: SupportTicketCategory;
  label: string;
}> = [
  { value: 'TECHNICAL_ISSUE', label: 'Technical Issue' },
  { value: 'BILLING_SUBSCRIPTION', label: 'Billing & Subscription' },
  { value: 'ATTENDANCE_QR', label: 'Attendance / QR' },
  { value: 'MEMBER_MANAGEMENT', label: 'Member Management' },
  { value: 'FEATURE_REQUEST', label: 'Feature Request' },
  { value: 'GENERAL_FEEDBACK', label: 'General Feedback' },
];

export type SupportTicketStatus =
  | 'OPEN'
  | 'IN_PROGRESS'
  | 'WAITING_FOR_OWNER'
  | 'RESOLVED'
  | 'CLOSED';

export const SUPPORT_TICKET_STATUSES: Array<{
  value: SupportTicketStatus;
  label: string;
}> = [
  { value: 'OPEN', label: 'Open' },
  { value: 'IN_PROGRESS', label: 'In Progress' },
  { value: 'WAITING_FOR_OWNER', label: 'Waiting for Owner' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: 'CLOSED', label: 'Closed' },
];

export interface SupportTicketMessage {
  id: string;
  ticketId: string;
  senderUserId: string;
  senderName: string;
  senderRole: UserRole;
  body: string;
  createdAt: string;
  idempotencyKey?: string;
}

export interface SupportTicketEvent {
  id: string;
  type: 'CREATED' | 'REPLY' | 'STATUS_CHANGED' | 'ASSIGNED';
  actorUserId: string;
  actorName: string;
  actorRole: UserRole;
  fromStatus?: SupportTicketStatus;
  toStatus?: SupportTicketStatus;
  note?: string;
  createdAt: string;
}

export interface SupportTicketRecord {
  id: string;
  ticketNumber: string;
  gymId: string;
  gymName: string;
  ownerUserId: string;
  ownerName: string;
  category: SupportTicketCategory;
  subject: string;
  description: string;
  status: SupportTicketStatus;
  assignedToUserId?: string;
  assignedToName?: string;
  messages: SupportTicketMessage[];
  history: SupportTicketEvent[];
  createdAt: string;
  updatedAt: string;
  idempotencyKey?: string;
}

export type PlanChangeRequestStatus =
  | 'PENDING'
  | 'PAYMENT_AWAITING_VERIFICATION'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED';

export type PlanChangePaymentVerificationState =
  | 'NOT_REQUIRED'
  | 'UNVERIFIED'
  | 'VERIFIED';

export interface PlanChangeRequestRecord {
  id: string;
  requestNumber: string;
  gymId: string;
  gymCode: string;
  gymName: string;
  ownerUserId: string;
  ownerName: string;
  ownerPhone: string;
  ownerEmail: string;
  currentPlanId: string | null;
  currentPlanName: string;
  currentBillingInterval: BillingInterval;
  requestedPlanId: string;
  requestedPlanName: string;
  requestedBillingInterval: BillingInterval;
  changeType: 'UPGRADE' | 'DOWNGRADE' | 'SAME_TIER' | 'INITIAL';
  currentPlanPriceMinor: number;
  requestedPlanPriceMinor: number;
  prorationCreditMinor: number;
  amountPayableMinor: number;
  refundIssuedMinor: number;
  requiresPaymentVerification: boolean;
  financialTreatmentNote: string;
  addedFeatures: Array<{ key: string; label: string }>;
  removedFeatures: Array<{ key: string; label: string }>;
  requestedEnabledFeatures: Array<{ key: EntitlementFeatureKey; label: string }>;
  requestedLimits: {
    maxActiveMembers: number | null;
    maxStaff: number | null;
    maxBranches: number | null;
  };
  transactionReference: string | null;
  paymentMethod: SaasPaymentMethod | null;
  paymentDateIso: string | null;
  ownerNotes: string | null;
  paymentVerificationState: PlanChangePaymentVerificationState;
  verifiedAmountMinor: number | null;
  verifiedPaymentMethod: SaasPaymentMethod | null;
  verifiedPaymentDateIso: string | null;
  verifiedTransactionReference: string | null;
  verifiedByUserId: string | null;
  verifiedByName: string | null;
  verifiedAt: string | null;
  verificationNotes: string | null;
  status: PlanChangeRequestStatus;
  requestedAt: string;
  requestedDateIso: string;
  effectiveDateIso: string | null;
  newPeriodEndDateIso: string | null;
  approvedByUserId: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  rejectedByUserId: string | null;
  rejectedByName: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  cancelledByUserId: string | null;
  cancelledByName: string | null;
  cancelledAt: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  paymentId: string | null;
  planChangeHistoryId: string | null;
}

export interface PlanChangeWelcomeNotification {
  id: string;
  requestId: string;
  requestNumber: string;
  gymId: string;
  gymName: string;
  ownerUserId: string;
  changeType: 'UPGRADE' | 'DOWNGRADE' | 'SAME_TIER' | 'INITIAL';
  previousPlanName: string;
  newPlanId: string;
  newPlanName: string;
  billingInterval: BillingInterval;
  effectiveDateIso: string;
  nextBillingDateIso: string | null;
  enabledFeatures: Array<{ key: EntitlementFeatureKey; label: string }>;
  limits: {
    maxActiveMembers: number | null;
    maxStaff: number | null;
    maxBranches: number | null;
  };
  approvedByName: string;
  approvedAt: string;
  dismissedAt: string | null;
}
