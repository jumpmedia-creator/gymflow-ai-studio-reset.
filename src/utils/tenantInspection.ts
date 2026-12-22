import type { GymStatus } from '../types/saas';

export type PlatformSection =
  | 'dashboard'
  | 'gyms'
  | 'revenue'
  | 'plans'
  | 'support'
  | 'audit';

export type InspectableGymSection =
  | 'dashboard'
  | 'members'
  | 'plans'
  | 'payments'
  | 'attendance'
  | 'kiosk'
  | 'staff'
  | 'reports'
  | 'subscription'
  | 'whatsapp'
  | 'backups'
  | 'support'
  | 'settings';

export interface PreservedSuperAdminUiState {
  gymSearch?: string;
  gymStatusFilter?: 'ALL' | GymStatus;
  gymSort?: 'newest' | 'name' | 'members' | 'mrr';
  billingSearch?: string;
  billingFilter?: 'ALL' | 'PAID' | 'PENDING' | 'OVERDUE' | 'REFUNDED';
  billingMonth?: string | null;
  allInvoicesSearch?: string;
  allInvoicesFilter?: 'ALL' | 'PAID' | 'PENDING' | 'PARTIALLY_PAID' | 'OVERDUE' | 'REFUNDED';
  allInvoicesMonth?: string | null;
  allInvoicesSort?: 'newest' | 'oldest';
  allTransactionsSearch?: string;
  allTransactionsFilter?: 'ALL' | 'PAID' | 'PENDING' | 'FAILED' | 'REFUNDED';
  allTransactionsMonth?: string | null;
  allTransactionsSort?: 'newest' | 'oldest';
  auditSearch?: string;
  auditScope?: 'ALL' | 'PLATFORM' | 'GYM';
  scrollY?: number;
}

export interface TenantInspectionContext {
  gymId: string;
  gymName?: string;
  returnPath: string;
  originSection: PlatformSection;
  selectedTenantId: string;
  reopenDetailsModal: boolean;
  preservedUiState?: PreservedSuperAdminUiState;
}

export interface ParsedInspectionLocation {
  gymId: string;
  gymSection: InspectableGymSection;
  returnPath: string;
  selectedTenantId: string;
}

const VALID_PLATFORM_RETURN_PATHS: ReadonlyMap<string, PlatformSection> = new Map([
  ['/platform/dashboard', 'dashboard'],
  ['/platform/gyms', 'gyms'],
  ['/platform/revenue', 'revenue'],
  ['/platform/revenue/invoices', 'revenue'],
  ['/platform/revenue/transactions', 'revenue'],
  ['/platform/plans', 'plans'],
  ['/platform/support', 'support'],
  ['/platform/audit', 'audit'],
]);

const VALID_GYM_SECTIONS: ReadonlySet<InspectableGymSection> = new Set([
  'dashboard',
  'members',
  'plans',
  'payments',
  'attendance',
  'kiosk',
  'staff',
  'reports',
  'subscription',
  'whatsapp',
  'backups',
  'support',
  'settings',
]);

const SAFE_GYM_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export function isValidGymId(gymId: string | null | undefined): gymId is string {
  return typeof gymId === 'string' && SAFE_GYM_ID_REGEX.test(gymId.trim());
}

/**
 * Strictly allowlists safe internal Super Admin platform routes for inspection return navigation.
 * Blocks open redirects, auth routes, gym routes, and recursive /platform/inspect/* loops.
 */
export function sanitizePlatformReturnPath(
  rawPath: string | null | undefined,
  fallback: string = '/platform/gyms'
): string {
  const safeFallback = VALID_PLATFORM_RETURN_PATHS.has(fallback)
    ? fallback
    : '/platform/gyms';

  if (typeof rawPath !== 'string') return safeFallback;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.includes('://')) {
    return safeFallback;
  }

  // Strip query/hash fragments and trailing slashes before allowlist comparison
  const pathOnly = trimmed.split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  if (VALID_PLATFORM_RETURN_PATHS.has(pathOnly)) {
    return pathOnly;
  }

  return safeFallback;
}

export function getPlatformSectionFromPath(pathname: string): PlatformSection {
  const sanitized = sanitizePlatformReturnPath(pathname, '/platform/dashboard');
  return VALID_PLATFORM_RETURN_PATHS.get(sanitized) ?? 'dashboard';
}

export function getPlatformSectionLabel(pathname: string): string {
  const sanitized = sanitizePlatformReturnPath(pathname, '/platform/dashboard');
  if (sanitized === '/platform/revenue/invoices') return 'All Invoices';
  if (sanitized === '/platform/revenue/transactions') return 'All Payments';
  switch (getPlatformSectionFromPath(sanitized)) {
    case 'gyms':
      return 'Gym Tenants';
    case 'revenue':
      return 'Billing & Revenue';
    case 'plans':
      return 'Plans & Features';
    case 'support':
      return 'Help & Support';
    case 'audit':
      return 'Activity & System';
    case 'dashboard':
    default:
      return 'Platform Overview';
  }
}

export function sanitizeInspectableGymSection(
  rawSection: string | null | undefined
): InspectableGymSection {
  if (
    typeof rawSection === 'string' &&
    VALID_GYM_SECTIONS.has(rawSection as InspectableGymSection)
  ) {
    return rawSection as InspectableGymSection;
  }
  return 'dashboard';
}

export function buildInspectionUrl(
  gymId: string,
  gymSection: InspectableGymSection,
  returnPath: string,
  selectedTenantId?: string
): string {
  const cleanGymId = isValidGymId(gymId) ? gymId.trim() : '';
  const safeSection = sanitizeInspectableGymSection(gymSection);
  const safeReturnPath = sanitizePlatformReturnPath(returnPath, '/platform/gyms');
  const safeSelectedTenant = isValidGymId(selectedTenantId)
    ? selectedTenantId.trim()
    : cleanGymId;

  const params = new URLSearchParams();
  params.set('returnTo', safeReturnPath);
  if (safeSelectedTenant) {
    params.set('selectedTenant', safeSelectedTenant);
  }

  return `/platform/inspect/${encodeURIComponent(cleanGymId)}/${safeSection}?${params.toString()}`;
}

export function parseInspectionLocation(
  pathname: string,
  search: string = ''
): ParsedInspectionLocation | null {
  if (!pathname.startsWith('/platform/inspect/')) return null;

  const rest = pathname.slice('/platform/inspect/'.length);
  const segments = rest.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  let decodedGymId = '';
  try {
    decodedGymId = decodeURIComponent(segments[0]).trim();
  } catch {
    return null;
  }

  if (!isValidGymId(decodedGymId)) return null;

  const gymSection = sanitizeInspectableGymSection(segments[1] ?? 'dashboard');
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  const returnPath = sanitizePlatformReturnPath(
    params.get('returnTo'),
    '/platform/gyms'
  );
  const rawSelectedTenant = params.get('selectedTenant');
  const selectedTenantId = isValidGymId(rawSelectedTenant)
    ? rawSelectedTenant.trim()
    : decodedGymId;

  return {
    gymId: decodedGymId,
    gymSection,
    returnPath,
    selectedTenantId,
  };
}

export interface ResolvedReturnTarget {
  returnPath: string;
  originSection: PlatformSection;
  selectedTenantId: string | null;
  reopenDetailsModal: boolean;
  preservedUiState?: PreservedSuperAdminUiState;
}

/**
 * Resolves the exact Super Admin destination and restored context when exiting inspection mode.
 * Works consistently from live React state, URL query parameters, or browser history fallback.
 */
export function resolveInspectionReturnTarget(
  savedContext: TenantInspectionContext | null,
  parsedLocation: ParsedInspectionLocation | null
): ResolvedReturnTarget {
  const fallbackReturnPath = parsedLocation?.returnPath ?? '/platform/gyms';
  const returnPath = sanitizePlatformReturnPath(
    savedContext?.returnPath ?? fallbackReturnPath,
    fallbackReturnPath
  );

  const rawSelectedTenant =
    savedContext?.selectedTenantId ??
    parsedLocation?.selectedTenantId ??
    parsedLocation?.gymId ??
    null;

  return {
    returnPath,
    originSection: getPlatformSectionFromPath(returnPath),
    selectedTenantId: isValidGymId(rawSelectedTenant) ? rawSelectedTenant : null,
    reopenDetailsModal: Boolean(savedContext?.reopenDetailsModal),
    preservedUiState: savedContext?.preservedUiState,
  };
}
