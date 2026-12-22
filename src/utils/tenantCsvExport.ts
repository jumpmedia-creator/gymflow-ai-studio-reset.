import type { BillingInterval, GymStatus } from '../types/saas';
import { formatBillingIntervalLabel } from '../services/calculations/saasBillingCalculations';

export interface ExportableTenantRow {
  id: string;
  name: string;
  ownerName: string;
  ownerPhone: string;
  ownerEmail: string;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  address?: string | null;
  planName: string;
  billingInterval: BillingInterval | null;
  subscriptionStatus: string;
  gymStatus: GymStatus;
  trialEndDateIso: string | null;
  nextBillingDateIso: string | null;
  lastPaymentDateIso: string | null;
}

export const TENANT_CSV_HEADERS = [
  'Gym Name',
  'Gym ID',
  'Owner Name',
  'Owner Mobile',
  'Owner Email',
  'City',
  'State',
  'Country',
  'Address',
  'Plan',
  'Billing Tenure',
  'Subscription Status',
  'Trial End Date',
  'Next Billing Date',
  'Last Payment Date',
] as const;

/**
 * Escapes a single CSV cell per RFC 4180 while neutralizing spreadsheet formula
 * injection (=, @, tab, CR, or leading +/- formula expressions). Phone numbers
 * starting with + followed by digits are safely quoted as plain text.
 */
export function escapeCsvCell(raw: string | number | null | undefined): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const trimmedStart = str.trimStart();
  let safe = str;

  if (
    trimmedStart.startsWith('=') ||
    trimmedStart.startsWith('@') ||
    str.startsWith('\t') ||
    str.startsWith('\r') ||
    ((trimmedStart.startsWith('+') || trimmedStart.startsWith('-')) &&
      !/^\+\d[\d\s()-]*$/.test(trimmedStart))
  ) {
    safe = `'${str}`;
  }

  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function formatTenureForCsv(interval: BillingInterval | null): string {
  if (!interval) return '';
  if (interval === 'YEARLY') return 'Annual';
  return formatBillingIntervalLabel(interval);
}

export function buildTenantsCsv(rows: ExportableTenantRow[]): string {
  const lines: string[] = [TENANT_CSV_HEADERS.map(escapeCsvCell).join(',')];

  for (const row of rows) {
    const isTrial =
      row.gymStatus === 'TRIAL' || row.subscriptionStatus === 'TRIAL';
    const cells: string[] = [
      row.name,
      row.id,
      row.ownerName,
      row.ownerPhone,
      row.ownerEmail || '',
      (row.city ?? '').trim(),
      (row.state ?? '').trim(),
      (row.country ?? '').trim() || 'India',
      (row.address ?? '').trim(),
      row.planName,
      formatTenureForCsv(row.billingInterval),
      row.subscriptionStatus || row.gymStatus,
      row.trialEndDateIso ?? '',
      row.nextBillingDateIso ?? '',
      // Only include Last Payment Date when an actual payment exists (never infer from start/trial date)
      row.lastPaymentDateIso && !(!row.lastPaymentDateIso && isTrial)
        ? row.lastPaymentDateIso
        : '',
    ];
    lines.push(cells.map(escapeCsvCell).join(','));
  }

  return `${lines.join('\r\n')}\r\n`;
}

export function triggerTenantsCsvDownload(
  rows: ExportableTenantRow[],
  dateIso?: string
): void {
  const csv = buildTenantsCsv(rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const stamp = (dateIso || new Date().toISOString().slice(0, 10)).replace(
    /[^0-9-]/g,
    ''
  );
  link.href = url;
  link.setAttribute('download', `gymflow-tenants-${stamp}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
