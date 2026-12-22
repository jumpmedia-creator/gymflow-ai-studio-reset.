import type { AuthSessionUser, CustomStaffPermission, StaffPermission } from '../types/saas';

export interface CustomStaffPermissionDefinition {
  key: CustomStaffPermission;
  label: string;
  shortLabel: string;
  description: string;
}

/**
 * Exact 7 customizable staff permissions selectable by a Gym Owner.
 * Never add predefined roles or extra permissions to this list.
 */
export const CUSTOM_STAFF_PERMISSIONS: readonly CustomStaffPermissionDefinition[] = [
  {
    key: 'dashboard.view',
    label: 'View dashboard',
    shortLabel: 'Dashboard',
    description: 'View gym overview metrics and daily summaries.',
  },
  {
    key: 'members.view',
    label: 'View members',
    shortLabel: 'View members',
    description: 'Browse the member directory and inspect member profiles.',
  },
  {
    key: 'attendance.manualCheckIn',
    label: 'Record check-ins',
    shortLabel: 'Check-ins',
    description: 'Verify active memberships and record front-desk check-ins.',
  },
  {
    key: 'members.create',
    label: 'Add members',
    shortLabel: 'Add members',
    description: 'Register new gym members and assign an initial plan.',
  },
  {
    key: 'members.edit',
    label: 'Edit members',
    shortLabel: 'Edit members',
    description: 'Update member contact details and profile information.',
  },
  {
    key: 'members.archive',
    label: 'Delete members',
    shortLabel: 'Delete members',
    description: 'Archive or remove members while preserving attendance and payment history.',
  },
  {
    key: 'payments.create',
    label: 'Record payments',
    shortLabel: 'Payments',
    description: 'Record member payments against open dues and invoices.',
  },
] as const;

export const CUSTOM_STAFF_PERMISSION_KEYS: readonly CustomStaffPermission[] =
  CUSTOM_STAFF_PERMISSIONS.map((p) => p.key);

const CUSTOM_PERMISSION_SET = new Set<string>(CUSTOM_STAFF_PERMISSION_KEYS);

const CUSTOM_PERMISSION_LABEL_MAP = new Map<string, string>(
  CUSTOM_STAFF_PERMISSIONS.map((p) => [p.key, p.label])
);

const CUSTOM_PERMISSION_SHORT_MAP = new Map<string, string>(
  CUSTOM_STAFF_PERMISSIONS.map((p) => [p.key, p.shortLabel])
);

export function isCustomStaffPermission(value: unknown): value is CustomStaffPermission {
  return typeof value === 'string' && CUSTOM_PERMISSION_SET.has(value);
}

export interface PermissionValidationResult {
  ok: boolean;
  permissions: CustomStaffPermission[];
  invalidPermissions: string[];
  error?: string;
}

/**
 * Strictly validates an incoming custom staff permissions list against
 * the exact 7 allowed custom staff permissions.
 * - Rejects non-array inputs and any permission outside the 7 allowed keys.
 * - Deduplicates and orders permissions consistently.
 * - Never auto-grants all permissions.
 */
export function validateCustomStaffPermissions(
  raw: unknown,
  options?: { requireAtLeastOne?: boolean }
): PermissionValidationResult {
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      permissions: [],
      invalidPermissions: [],
      error: 'Access permissions must be provided as a list.',
    };
  }

  const invalidPermissions: string[] = [];
  const validSet = new Set<CustomStaffPermission>();

  for (const item of raw) {
    if (typeof item !== 'string' || !CUSTOM_PERMISSION_SET.has(item)) {
      invalidPermissions.push(String(item));
    } else {
      validSet.add(item as CustomStaffPermission);
    }
  }

  if (invalidPermissions.length > 0) {
    return {
      ok: false,
      permissions: [],
      invalidPermissions,
      error: `Unsupported staff permission(s): ${invalidPermissions.join(', ')}. Only the 7 standard staff permissions can be assigned.`,
    };
  }

  // Preserve canonical order of the 7 permissions
  const ordered = CUSTOM_STAFF_PERMISSION_KEYS.filter((key) => validSet.has(key));

  if (options?.requireAtLeastOne && ordered.length === 0) {
    return {
      ok: false,
      permissions: [],
      invalidPermissions: [],
      error: 'Select at least one access permission.',
    };
  }

  return {
    ok: true,
    permissions: ordered,
    invalidPermissions: [],
  };
}

/**
 * Extracts only the subset of the 7 customizable permissions currently held
 * by a staff account (without escalating or adding any permissions).
 */
export function extractCustomStaffPermissions(
  permissions: readonly StaffPermission[]
): CustomStaffPermission[] {
  const held = new Set<string>(permissions);
  return CUSTOM_STAFF_PERMISSION_KEYS.filter((key) => held.has(key));
}

export function getCustomPermissionLabel(key: CustomStaffPermission): string {
  return CUSTOM_PERMISSION_LABEL_MAP.get(key) ?? key;
}

export function getCustomPermissionShortLabel(key: CustomStaffPermission): string {
  return CUSTOM_PERMISSION_SHORT_MAP.get(key) ?? key;
}

/**
 * Produces a concise human-readable access summary for Staff Management lists.
 * Never outputs predefined role titles (Receptionist, Manager, Trainer).
 */
export function summarizeStaffPermissions(
  permissions: readonly StaffPermission[]
): {
  labels: string[];
  shortLabels: string[];
  summaryText: string;
  count: number;
} {
  const custom = extractCustomStaffPermissions(permissions);
  const labels = custom.map(getCustomPermissionLabel);
  const shortLabels = custom.map(getCustomPermissionShortLabel);

  if (custom.length === 0) {
    return {
      labels: [],
      shortLabels: [],
      summaryText: 'No permissions assigned',
      count: 0,
    };
  }

  if (custom.length === CUSTOM_STAFF_PERMISSION_KEYS.length) {
    return {
      labels,
      shortLabels,
      summaryText: 'All 7 permissions',
      count: custom.length,
    };
  }

  if (labels.length <= 3) {
    return {
      labels,
      shortLabels,
      summaryText: labels.join(' · '),
      count: custom.length,
    };
  }

  return {
    labels,
    shortLabels,
    summaryText: `${labels.slice(0, 2).join(' · ')} +${labels.length - 2} more`,
    count: custom.length,
  };
}

/**
 * Returns true ONLY when a GYM_STAFF account has exclusively check-in access
 * (attendance.manualCheckIn) and none of the other 6 customizable permissions.
 */
export function isOnlyCheckInStaff(
  user: Pick<AuthSessionUser, 'role' | 'permissions'>
): boolean {
  if (user.role !== 'GYM_STAFF') return false;
  const custom = extractCustomStaffPermissions(user.permissions);
  return custom.length === 1 && custom[0] === 'attendance.manualCheckIn';
}

/**
 * Resolves the first authorized route for a GYM_STAFF member based on
 * their exact granted permissions.
 */
export function getStaffDefaultRoute(
  permissions: readonly StaffPermission[] | undefined
): string {
  const perms = new Set<string>(permissions ?? []);
  if (perms.has('dashboard.view')) {
    return '/gym/dashboard';
  }
  const custom = extractCustomStaffPermissions(permissions ?? []);
  if (custom.length === 1 && custom[0] === 'attendance.manualCheckIn') {
    return '/gym/checkin';
  }
  if (perms.has('members.view') || perms.has('members.create')) {
    return '/gym/members';
  }
  if (perms.has('attendance.manualCheckIn')) {
    return '/gym/checkin';
  }
  if (perms.has('payments.view') || perms.has('payments.create')) {
    return '/gym/payments';
  }
  if (perms.has('members.edit') || perms.has('members.archive')) {
    return '/gym/members';
  }
  return '/gym/no-access';
}
