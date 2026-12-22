import type { PlatformSection } from './tenantInspection';

export type AdminBillingSubView = 'overview' | 'invoices' | 'transactions';

export interface AdminNavVisibilityInput {
  section: PlatformSection;
  billingSubView: AdminBillingSubView;
  selectedTenantId: string | null;
}

/**
 * Main horizontal Super Admin navigation is hidden when viewing dedicated
 * detail views (All Invoices, All Payments / Transactions, and Tenant Details)
 * so the detail workspace gets maximum focus and space.
 */
export function shouldHideAdminMainNav(input: AdminNavVisibilityInput): boolean {
  if (input.selectedTenantId) {
    return true;
  }
  if (
    input.section === 'revenue' &&
    (input.billingSubView === 'invoices' ||
      input.billingSubView === 'transactions')
  ) {
    return true;
  }
  return false;
}

export function getAdminSectionLabel(section: PlatformSection): string {
  switch (section) {
    case 'dashboard':
      return 'Overview';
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
  }
}

export function getTenantDetailsBackLabel(section: PlatformSection): string {
  return `Back to ${getAdminSectionLabel(section)}`;
}
