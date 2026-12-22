import type { InvoiceRecord, PaymentRecord } from '../../types/saas';

export const MEMBER_PREVIEW_LIMIT = 3;

export type MemberInvoiceStatusFilter =
  | 'ALL'
  | 'PAID'
  | 'PARTIAL'
  | 'UNPAID'
  | 'OVERDUE';

export type MemberPaymentStatusFilter =
  | 'ALL'
  | 'PAID'
  | 'PENDING'
  | 'FAILED'
  | 'REFUNDED';

export type MemberDirectorySort = 'NEWEST' | 'OLDEST';

export interface MemberInvoiceViewItem extends InvoiceRecord {
  planName: string;
  paidDate: string | null;
  linkedPayments: Array<{
    id: string;
    receiptNumber: string;
    paymentDate: string;
    paymentMethod: string;
    amountMinor: number;
    transactionReference: string;
    status: string;
  }>;
}

export interface MemberPaymentViewItem extends PaymentRecord {
  invoiceNumber: string;
  planName: string;
}

export function extractMemberInvoiceMonths(
  invoices: MemberInvoiceViewItem[]
): string[] {
  const set = new Set<string>();
  for (const inv of invoices) {
    if (inv.invoiceDate && inv.invoiceDate.length >= 7) {
      set.add(inv.invoiceDate.slice(0, 7));
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function extractMemberPaymentMonths(
  payments: MemberPaymentViewItem[]
): string[] {
  const set = new Set<string>();
  for (const p of payments) {
    if (p.paymentDate && p.paymentDate.length >= 7) {
      set.add(p.paymentDate.slice(0, 7));
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function deriveMemberInvoiceDisplayStatus(
  invoice: Pick<InvoiceRecord, 'status' | 'dueDate' | 'balanceDueMinor' | 'voided'>,
  todayIso: string
): 'PAID' | 'PARTIAL' | 'UNPAID' | 'OVERDUE' | 'VOID' {
  if (invoice.voided || invoice.status === 'VOID') return 'VOID';
  if (invoice.status === 'PAID' || invoice.balanceDueMinor <= 0) return 'PAID';
  if (invoice.dueDate && invoice.dueDate < todayIso && invoice.balanceDueMinor > 0) {
    return 'OVERDUE';
  }
  if (invoice.status === 'PARTIALLY_PAID') return 'PARTIAL';
  return 'UNPAID';
}

export function mapMemberPaymentStatusBucket(
  status: PaymentRecord['status']
): 'PAID' | 'PENDING' | 'FAILED' | 'REFUNDED' {
  if (status === 'SUCCESS') return 'PAID';
  if (status === 'REFUNDED' || status === 'PARTIALLY_REFUNDED') return 'REFUNDED';
  if (status === 'FAILED') return 'FAILED';
  return 'PENDING';
}

export function filterAndSortMemberInvoices(
  invoices: MemberInvoiceViewItem[],
  params: {
    todayIso: string;
    search: string;
    status: MemberInvoiceStatusFilter;
    month: string; // 'ALL' or 'YYYY-MM'
    sort: MemberDirectorySort;
  }
): MemberInvoiceViewItem[] {
  const query = params.search.trim().toLowerCase();
  const filtered = invoices.filter((inv) => {
    if (params.month !== 'ALL' && !inv.invoiceDate.startsWith(params.month)) {
      return false;
    }
    if (params.status !== 'ALL') {
      const display = deriveMemberInvoiceDisplayStatus(inv, params.todayIso);
      if (params.status === 'OVERDUE' && display !== 'OVERDUE') return false;
      if (params.status === 'PAID' && display !== 'PAID') return false;
      if (params.status === 'PARTIAL' && inv.status !== 'PARTIALLY_PAID') return false;
      if (
        params.status === 'UNPAID' &&
        display !== 'UNPAID' &&
        display !== 'OVERDUE'
      ) {
        return false;
      }
    }
    if (query) {
      const haystack = [
        inv.invoiceNumber,
        inv.planName,
        inv.invoiceDate,
        inv.paidDate ?? '',
        inv.status,
        ...inv.items.map((it) => it.description),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    const cmp = a.invoiceDate.localeCompare(b.invoiceDate);
    if (cmp !== 0) return params.sort === 'NEWEST' ? -cmp : cmp;
    const idCmp = a.invoiceNumber.localeCompare(b.invoiceNumber);
    return params.sort === 'NEWEST' ? -idCmp : idCmp;
  });
}

export function filterAndSortMemberPayments(
  payments: MemberPaymentViewItem[],
  params: {
    search: string;
    status: MemberPaymentStatusFilter;
    month: string; // 'ALL' or 'YYYY-MM'
    sort: MemberDirectorySort;
  }
): MemberPaymentViewItem[] {
  const query = params.search.trim().toLowerCase();
  const filtered = payments.filter((p) => {
    if (params.month !== 'ALL' && !p.paymentDate.startsWith(params.month)) {
      return false;
    }
    if (params.status !== 'ALL') {
      const bucket = mapMemberPaymentStatusBucket(p.status);
      if (bucket !== params.status) return false;
    }
    if (query) {
      const haystack = [
        p.receiptNumber,
        p.invoiceNumber,
        p.transactionReference,
        p.planName,
        p.paymentMethod,
        p.paymentDate,
        p.status,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    const cmp = a.paymentDate.localeCompare(b.paymentDate);
    if (cmp !== 0) return params.sort === 'NEWEST' ? -cmp : cmp;
    const cCmp = a.createdAt.localeCompare(b.createdAt);
    return params.sort === 'NEWEST' ? -cCmp : cCmp;
  });
}
