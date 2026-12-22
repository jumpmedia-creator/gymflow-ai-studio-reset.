/**
 * Part 3 SaaS Billing Utilities:
 * - Downloadable PDF invoice payload builder (template-ready, zero secrets)
 * - Honest WhatsApp invoice sharing helper (Admin & Gym Owner recipient handling)
 * - Formula-safe CSV export builders for All Invoices & All Payments directories
 */

import type {
  BillingInterval,
  SaasInvoiceRecord,
  SaasPaymentRecord,
  SaasPaymentVerificationStatus,
} from '../types/saas';
import {
  DEFAULT_GYM_TIMEZONE,
  formatDisplayDate,
  formatDisplayDateTime,
} from '../services/calculations/dateCalculations';
import { formatCurrencyMinor } from '../services/calculations/paymentCalculations';
import {
  formatBillingIntervalLabel,
  formatPlanWithCycle,
  formatSaasPaymentMethodLabel,
  type SaasDisplayStatus,
} from '../services/calculations/saasBillingCalculations';
import { formatSaasPaymentStatusLabel } from '../services/calculations/revenueCalculations';
import type { InvoicePdfPayload, InvoicePdfPaymentRef } from './invoicePdf';
import { buildInvoicePdfFilename } from './invoicePdf';
import { escapeCsvCell } from './tenantCsvExport';

export interface ShareableSaasInvoice extends SaasInvoiceRecord {
  gymCode?: string;
  gymName: string;
  ownerName?: string;
  ownerPhone?: string;
  ownerEmail?: string;
  gymAddress?: string;
  planName: string;
  billingInterval: BillingInterval | null;
  balanceDueMinor: number;
  paidDateIso: string | null;
  isOverdue?: boolean;
  displayStatus: SaasDisplayStatus;
}

export interface ExportableSaasPayment extends SaasPaymentRecord {
  gymCode?: string;
  gymName: string;
  invoiceNumber?: string | null;
  planName: string;
  billingInterval: BillingInterval | null;
}

export function resolveInvoiceDisplayNumber(
  inv: Pick<SaasInvoiceRecord, 'id' | 'invoiceNumber'>
): string {
  const num = (inv.invoiceNumber ?? '').trim();
  return num || inv.id.toUpperCase();
}

export function formatSaasInvoiceStatusLabel(status: SaasDisplayStatus): string {
  switch (status) {
    case 'PAID':
      return 'Paid';
    case 'PARTIALLY_PAID':
      return 'Partially Paid';
    case 'OVERDUE':
      return 'Overdue';
    case 'DUE_TODAY':
      return 'Due Today';
    case 'DUE_SOON':
      return 'Due Soon';
    case 'PENDING':
      return 'Unpaid';
    case 'REFUNDED':
      return 'Refunded';
    case 'CANCELLED':
      return 'Cancelled';
    case 'SUSPENDED':
      return 'Suspended';
    case 'TRIAL':
      return 'Trial';
    case 'TRIAL_EXPIRED':
      return 'Trial Expired';
    default:
      return status;
  }
}

export function resolvePaymentVerificationStatus(
  payment: Pick<SaasPaymentRecord, 'status' | 'verificationStatus'>
): SaasPaymentVerificationStatus {
  if (payment.verificationStatus) return payment.verificationStatus;
  if (
    payment.status === 'SUCCESS' ||
    payment.status === 'PARTIALLY_REFUNDED' ||
    payment.status === 'REFUNDED'
  ) {
    return 'VERIFIED';
  }
  if (payment.status === 'FAILED') return 'FAILED';
  return 'PENDING_VERIFICATION';
}

export function formatPaymentVerificationLabel(
  status: SaasPaymentVerificationStatus
): string {
  switch (status) {
    case 'VERIFIED':
      return 'Verified';
    case 'PENDING_VERIFICATION':
      return 'Pending Verification';
    case 'UNVERIFIED':
      return 'Unverified';
    case 'FAILED':
      return 'Failed';
    default:
      return 'Pending Verification';
  }
}

/**
 * Formats an Indian or international phone number into digits suitable for `https://wa.me/<digits>`.
 * Returns null if no valid dialable phone number is present.
 */
export function normalizePhoneForWhatsApp(rawPhone: string | null | undefined): string | null {
  if (!rawPhone || typeof rawPhone !== 'string') return null;
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `91${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
    return `91${digits.slice(1)}`;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return digits;
  }
  return null;
}

export function buildWhatsAppUrlForMessage(
  recipientDigits: string | null,
  message: string
): string {
  const encodedText = encodeURIComponent(message);
  return recipientDigits
    ? `https://wa.me/${recipientDigits}?text=${encodedText}`
    : `https://wa.me/?text=${encodedText}`;
}

/**
 * Structured, template-ready PDF payload for a SaaS subscription invoice.
 * Excludes internal database secrets/tokens and uses stable `invoiceNumber`.
 */
export function buildSaasInvoicePdfPayload(params: {
  invoice: ShareableSaasInvoice;
  linkedPayments?: ReadonlyArray<SaasPaymentRecord>;
}): InvoicePdfPayload {
  const { invoice, linkedPayments = [] } = params;
  const invoiceNumber = resolveInvoiceDisplayNumber(invoice);
  const createdDate = invoice.createdAtIso
    ? formatDisplayDate(invoice.createdAtIso)
    : formatDisplayDate(invoice.dueDateIso);
  const dueDate = formatDisplayDate(invoice.dueDateIso);
  const paidDate =
    invoice.balanceDueMinor === 0 && invoice.paidDateIso
      ? formatDisplayDate(invoice.paidDateIso)
      : null;
  const planLabel = formatPlanWithCycle(invoice.planName, invoice.billingInterval);

  const paymentRefs: InvoicePdfPaymentRef[] = linkedPayments
    .filter((p) => p.invoiceId === invoice.id && p.gymId === invoice.gymId)
    .map((p) => ({
      receiptNumber: p.transactionReference || p.id.toUpperCase(),
      paymentDate: formatDisplayDate(p.paymentDateIso),
      paymentMethod: formatSaasPaymentMethodLabel(p.paymentMethod),
      amountMinor: p.amountMinor,
      transactionReference: p.transactionReference,
      status: `${formatSaasPaymentStatusLabel(p.status)} (${formatPaymentVerificationLabel(
        resolvePaymentVerificationStatus(p)
      )})`,
    }));

  const periodSuffix =
    invoice.billingPeriodStartIso && invoice.billingPeriodEndIso
      ? ` (${formatDisplayDate(invoice.billingPeriodStartIso)} to ${formatDisplayDate(
          invoice.billingPeriodEndIso
        )})`
      : '';

  return {
    gymName: 'GymFlow Platform Billing',
    gymAddress: 'SaaS Subscription Billing · India (IST)',
    gymEmail: 'billing@gymflow.io',
    invoiceNumber,
    invoiceDate: createdDate,
    dueDate,
    paidDate,
    status: formatSaasInvoiceStatusLabel(invoice.displayStatus),
    memberName: invoice.ownerName
      ? `${invoice.gymName} (${invoice.ownerName})`
      : invoice.gymName,
    memberCode: invoice.gymCode || invoice.gymId,
    memberPhone: invoice.ownerPhone || undefined,
    memberEmail: invoice.ownerEmail || undefined,
    planName: planLabel,
    currency: 'INR',
    items: [
      {
        description: `${planLabel} Subscription${periodSuffix}`,
        quantity: 1,
        unitPriceMinor: invoice.totalMinor,
        amountMinor: invoice.totalMinor,
      },
    ],
    subtotalMinor: invoice.totalMinor,
    discountMinor: 0,
    taxRatePercent: 0,
    taxMinor: 0,
    totalMinor: invoice.totalMinor,
    amountPaidMinor: invoice.amountPaidMinor,
    balanceDueMinor: invoice.balanceDueMinor,
    payments: paymentRefs,
  };
}

export interface WhatsAppInvoiceSharePayload {
  recipientDigits: string | null;
  recipientDisplay: string | null;
  message: string;
  whatsappUrl: string;
  suggestedPdfFilename: string;
  hasSecureShareUrl: boolean;
}

/**
 * Builds a concise, honest WhatsApp share message & `https://wa.me/` handoff URL.
 * - Uses the recipient phone number when available (Gym Owner for Admin workflow; member/recipient for Gym Owner workflow).
 * - Never invents a public unauthenticated invoice URL.
 * - Never claims WhatsApp delivered the invoice.
 */
export function buildSaasInvoiceWhatsAppShare(params: {
  invoice: ShareableSaasInvoice;
  recipientPhone?: string | null;
  recipientName?: string | null;
  secureInvoiceUrl?: string | null;
}): WhatsAppInvoiceSharePayload {
  const { invoice, recipientPhone, recipientName, secureInvoiceUrl } = params;
  const invoiceNumber = resolveInvoiceDisplayNumber(invoice);
  const suggestedPdfFilename = buildInvoicePdfFilename(invoiceNumber);
  const recipientDigits = normalizePhoneForWhatsApp(recipientPhone ?? invoice.ownerPhone);

  const amountFormatted = formatCurrencyMinor(invoice.totalMinor, 'INR');
  const statusLabel = formatSaasInvoiceStatusLabel(invoice.displayStatus);
  const planLabel = formatPlanWithCycle(invoice.planName, invoice.billingInterval);
  const gymLabel = invoice.gymCode
    ? `${invoice.gymName} (${invoice.gymCode})`
    : invoice.gymName;

  const dateLine =
    invoice.balanceDueMinor === 0 && invoice.paidDateIso
      ? `Paid on: ${formatDisplayDate(invoice.paidDateIso)} (Original due date: ${formatDisplayDate(invoice.dueDateIso)})`
      : invoice.balanceDueMinor > 0 && invoice.amountPaidMinor > 0
        ? `Paid: ${formatCurrencyMinor(invoice.amountPaidMinor, 'INR')} | Balance due: ${formatCurrencyMinor(invoice.balanceDueMinor, 'INR')} (Due: ${formatDisplayDate(invoice.dueDateIso)})`
        : `Due date: ${formatDisplayDate(invoice.dueDateIso)} | Balance due: ${formatCurrencyMinor(invoice.balanceDueMinor, 'INR')}`;

  const safeSecureUrl =
    secureInvoiceUrl && /^https?:\/\//i.test(secureInvoiceUrl.trim())
      ? secureInvoiceUrl.trim()
      : null;

  const lines = [
    `Hello${recipientName ? ` ${recipientName.trim()}` : ''},`,
    `GymFlow Subscription Invoice ${invoiceNumber} for ${gymLabel}`,
    `Plan: ${planLabel}`,
    `Amount: ${amountFormatted} | Status: ${statusLabel}`,
    dateLine,
    safeSecureUrl
      ? `Invoice link (sign-in required): ${safeSecureUrl}`
      : `PDF Invoice: ${suggestedPdfFilename} (attached / included for your records).`,
  ];

  const message = lines.join('\n');
  const whatsappUrl = buildWhatsAppUrlForMessage(recipientDigits, message);

  return {
    recipientDigits,
    recipientDisplay: recipientDigits ? `+${recipientDigits}` : null,
    message,
    whatsappUrl,
    suggestedPdfFilename,
    hasSecureShareUrl: Boolean(safeSecureUrl),
  };
}

// ==================== SAFE CSV EXPORTS (ALL INVOICES & ALL PAYMENTS) ====================

export const SAAS_INVOICES_CSV_HEADERS = [
  'Invoice Number',
  'Gym Name',
  'Tenant ID',
  'Subscription Plan',
  'Billing Tenure',
  'Invoice Creation Date',
  'Original Due Date',
  'Payment Date',
  'Amount (INR)',
  'Amount Paid (INR)',
  'Outstanding Balance (INR)',
  'Status',
] as const;

function formatInrPlain(minor: number): string {
  const safe = Number.isFinite(minor) ? Math.round(minor) : 0;
  return (safe / 100).toFixed(2);
}

export function buildSaasInvoicesCsv(
  invoices: ReadonlyArray<ShareableSaasInvoice>
): string {
  const headerLine = SAAS_INVOICES_CSV_HEADERS.map((h) => escapeCsvCell(h)).join(',');
  const rows = invoices.map((inv) => {
    const invoiceNumber = resolveInvoiceDisplayNumber(inv);
    const createdDate = inv.createdAtIso
      ? formatDisplayDate(inv.createdAtIso)
      : formatDisplayDate(inv.dueDateIso);
    const dueDate = formatDisplayDate(inv.dueDateIso);
    const paidDate =
      inv.balanceDueMinor === 0 && inv.paidDateIso
        ? formatDisplayDate(inv.paidDateIso)
        : '';

    return [
      invoiceNumber,
      inv.gymName,
      inv.gymCode || inv.gymId,
      inv.planName,
      formatBillingIntervalLabel(inv.billingInterval),
      createdDate,
      dueDate,
      paidDate,
      formatInrPlain(inv.totalMinor),
      formatInrPlain(inv.amountPaidMinor),
      formatInrPlain(inv.balanceDueMinor),
      formatSaasInvoiceStatusLabel(inv.displayStatus),
    ]
      .map((cell) => escapeCsvCell(cell))
      .join(',');
  });
  return [headerLine, ...rows].join('\r\n');
}

export function triggerSaasInvoicesCsvDownload(
  invoices: ReadonlyArray<ShareableSaasInvoice>,
  dateStampIso?: string
): string {
  const csv = buildSaasInvoicesCsv(invoices);
  const stamp = (dateStampIso ?? '').replace(/[^0-9-]/g, '') || 'export';
  const filename = `gymflow-saas-invoices-${stamp}.csv`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return filename;
}

export const SAAS_PAYMENTS_CSV_HEADERS = [
  'Payment Reference',
  'Payment ID',
  'Gym Name',
  'Tenant ID',
  'Invoice Number',
  'Subscription Plan',
  'Category',
  'Amount (INR)',
  'Refunded (INR)',
  'Payment Method',
  'Payment Timestamp (IST)',
  'Verification Status',
  'Transaction Status',
  'Recorded By',
] as const;

export function buildSaasPaymentsCsv(
  payments: ReadonlyArray<ExportableSaasPayment>
): string {
  const headerLine = SAAS_PAYMENTS_CSV_HEADERS.map((h) => escapeCsvCell(h)).join(',');
  const rows = payments.map((p) => {
    const verificationStatus = resolvePaymentVerificationStatus(p);
    const timestampDisplay = p.createdAt
      ? formatDisplayDateTime(p.createdAt, DEFAULT_GYM_TIMEZONE)
      : formatDisplayDate(p.paymentDateIso);

    return [
      p.transactionReference || p.id.toUpperCase(),
      p.id.toUpperCase(),
      p.gymName,
      p.gymCode || p.gymId,
      p.invoiceNumber || (p.invoiceId ? p.invoiceId.toUpperCase() : ''),
      p.category === 'ONE_TIME'
        ? 'One-Time Setup'
        : formatPlanWithCycle(p.planName, p.billingInterval),
      p.category === 'ONE_TIME' ? 'One-Time' : 'Recurring',
      formatInrPlain(p.amountMinor),
      formatInrPlain(p.refundAmountMinor),
      formatSaasPaymentMethodLabel(p.paymentMethod),
      timestampDisplay,
      formatPaymentVerificationLabel(verificationStatus),
      formatSaasPaymentStatusLabel(p.status),
      p.recordedByName ?? '',
    ]
      .map((cell) => escapeCsvCell(cell))
      .join(',');
  });
  return [headerLine, ...rows].join('\r\n');
}

export function triggerSaasPaymentsCsvDownload(
  payments: ReadonlyArray<ExportableSaasPayment>,
  dateStampIso?: string
): string {
  const csv = buildSaasPaymentsCsv(payments);
  const stamp = (dateStampIso ?? '').replace(/[^0-9-]/g, '') || 'export';
  const filename = `gymflow-saas-payments-${stamp}.csv`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return filename;
}
