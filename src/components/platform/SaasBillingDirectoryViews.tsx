import type { ReactNode } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  MessageSquare,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type {
  BillingInterval,
  SaasInvoiceRecord,
  SaasPaymentRecord,
  SaasSubscription,
} from '../../types/saas';
import {
  DEFAULT_GYM_TIMEZONE,
  formatDisplayDate,
  formatDisplayDateTime,
} from '../../services/calculations/dateCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import {
  formatBillingIntervalLabel,
  formatBillingMonthLabel,
  formatPlanWithCycle,
  formatSaasPaymentMethodLabel,
  type SaasBillingStatusFilter,
  type SaasDisplayStatus,
  type SaasRecordSortOrder,
  type SaasTransactionStatusFilter,
} from '../../services/calculations/saasBillingCalculations';
import {
  formatPaymentVerificationLabel,
  resolveInvoiceDisplayNumber,
  resolvePaymentVerificationStatus,
} from '../../utils/saasBillingExportAndShare';
import { SaasMonthPicker } from './SaasMonthPicker';

export type AllInvoicesStatusFilter = SaasBillingStatusFilter | 'PARTIALLY_PAID';

export interface BillingDirectoryInvoice extends SaasInvoiceRecord {
  gymCode?: string;
  gymName: string;
  gymAddress?: string;
  ownerName?: string;
  ownerPhone?: string;
  ownerEmail?: string;
  planName: string;
  billingInterval: BillingInterval | null;
  subscriptionStatus: SaasSubscription['status'] | null;
  balanceDueMinor: number;
  paidDateIso: string | null;
  isOverdue: boolean;
  displayStatus: SaasDisplayStatus;
}

export interface BillingDirectoryPayment extends SaasPaymentRecord {
  gymCode?: string;
  gymName: string;
  invoiceNumber?: string | null;
  planName: string;
  billingInterval: BillingInterval | null;
}

export interface SaasInvoiceCardProps {
  invoice: BillingDirectoryInvoice;
  highlighted: boolean;
  canRecordPayment: boolean;
  renderStatus: (status: SaasDisplayStatus) => ReactNode;
  onRecordPayment?: () => void;
  onViewDetails: () => void;
  onDownload: () => void;
  onShare: () => void;
}

/**
 * Shared SaaS subscription invoice card used on Billing & Revenue preview and All Invoices.
 * Enforces Part 3 actions (View Details, Download Invoice, Share Invoice, and Record Payment when eligible)
 * and removes Inspect Tenant from invoice views.
 */
export function SaasInvoiceCard({
  invoice: inv,
  highlighted,
  canRecordPayment,
  renderStatus,
  onRecordPayment,
  onViewDetails,
  onDownload,
  onShare,
}: SaasInvoiceCardProps) {
  const showRecordPayment =
    Boolean(canRecordPayment && onRecordPayment) && inv.balanceDueMinor > 0;
  const isPaid = inv.balanceDueMinor === 0 && inv.displayStatus === 'PAID';
  const invoiceNumber = resolveInvoiceDisplayNumber(inv);

  return (
    <article
      data-testid={`saas-invoice-card-${inv.id}`}
      data-selected-tenant={highlighted ? 'true' : undefined}
      className={`rounded-2xl bg-[#0D1013] border p-4 flex flex-col justify-between gap-3.5 transition-colors ${
        highlighted
          ? 'border-emerald-500/45 ring-1 ring-emerald-500/20'
          : 'border-[#1E242A] hover:border-[#2B333B]'
      }`}
    >
      <div className="space-y-3">
        {/* Row 1: Gym Name, Tenant ID, Invoice Number, Plan & Status */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h3 className="text-sm font-semibold text-[#F5F7F6] truncate">
                {inv.gymName}
              </h3>
              <span className="text-[11px] font-mono text-emerald-400/90 shrink-0">
                {inv.gymCode || inv.gymId}
              </span>
            </div>
            <p className="text-xs text-[#8C949C] mt-0.5">
              <span className="font-mono text-[#CFD5DB]">{invoiceNumber}</span>
              {' · '}
              <span className="text-[#D6DCE2]">
                {formatPlanWithCycle(inv.planName, inv.billingInterval)}
              </span>
              {inv.billingInterval ? (
                <span className="text-[#7E8790]">
                  {' '}
                  ({formatBillingIntervalLabel(inv.billingInterval)})
                </span>
              ) : null}
            </p>
          </div>
          <div data-testid={`saas-invoice-status-${inv.id}`} className="shrink-0">
            {renderStatus(inv.displayStatus)}
          </div>
        </div>

        {/* Row 2: Amount / Paid / Balance & Dates */}
        <div className="pt-2.5 border-t border-[#1A2026] flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-[11px] text-[#737D87]">
              {inv.balanceDueMinor > 0 && inv.amountPaidMinor > 0
                ? 'Total / Paid / Balance'
                : 'Invoice Amount'}
            </p>
            <p className="text-base sm:text-lg font-bold font-mono tabular-nums text-[#F5F7F6]">
              {formatCurrencyMinor(inv.totalMinor, 'INR')}
            </p>
            {inv.balanceDueMinor > 0 && inv.amountPaidMinor > 0 ? (
              <p className="text-xs font-mono tabular-nums text-amber-300">
                Paid {formatCurrencyMinor(inv.amountPaidMinor, 'INR')} · Balance{' '}
                {formatCurrencyMinor(inv.balanceDueMinor, 'INR')}
              </p>
            ) : inv.balanceDueMinor > 0 ? (
              <p className="text-[11px] font-mono tabular-nums text-[#8C949C]">
                Outstanding: {formatCurrencyMinor(inv.balanceDueMinor, 'INR')}
              </p>
            ) : (
              <p className="text-[11px] font-mono tabular-nums text-emerald-400/90">
                Paid: {formatCurrencyMinor(inv.amountPaidMinor, 'INR')} · Balance ₹0
              </p>
            )}
          </div>

          <div className="text-right space-y-0.5 text-xs">
            <p className="text-[11px] text-[#7E8790]">
              Created:{' '}
              <span className="text-[#B8C0C8]">
                {formatDisplayDate(inv.createdAtIso ?? inv.dueDateIso)}
              </span>
            </p>
            {isPaid ? (
              <>
                {inv.paidDateIso && (
                  <p
                    data-testid={`saas-invoice-paid-${inv.id}`}
                    className="text-emerald-400"
                  >
                    <span className="text-emerald-400/75">Paid on: </span>
                    <span className="font-medium">
                      {formatDisplayDate(inv.paidDateIso)}
                    </span>
                  </p>
                )}
                <p
                  data-testid={`saas-invoice-due-${inv.id}`}
                  className="text-[11px] text-[#737D87]"
                >
                  Original due: {formatDisplayDate(inv.dueDateIso)}
                </p>
              </>
            ) : (
              <p
                data-testid={`saas-invoice-due-${inv.id}`}
                className={inv.isOverdue ? 'text-rose-400' : 'text-[#CFD5DB]'}
              >
                <span className={inv.isOverdue ? 'text-rose-400/80' : 'text-[#7E8790]'}>
                  Due:{' '}
                </span>
                <span className="font-medium">
                  {formatDisplayDate(inv.dueDateIso)}
                </span>
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Row 3: Actions (Download, Share, View Details, optional Record Payment — NO Inspect Tenant) */}
      <div className="pt-2.5 border-t border-[#1A2026] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid={`invoice-view-details-btn-${inv.id}`}
            onClick={onViewDetails}
            className="min-h-[34px] px-2.5 rounded-lg bg-[#161B20] hover:bg-[#1F262D] border border-[#262E36] text-xs font-medium text-[#E5EAE8] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Details</span>
          </button>
          <button
            type="button"
            data-testid={`invoice-download-btn-${inv.id}`}
            onClick={onDownload}
            className="min-h-[34px] px-2.5 rounded-lg bg-[#161B20] hover:bg-[#1F262D] border border-[#262E36] text-xs font-medium text-[#D6DCE2] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Download</span>
          </button>
          <button
            type="button"
            data-testid={`invoice-share-btn-${inv.id}`}
            onClick={onShare}
            className="min-h-[34px] px-2.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-xs font-medium text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Share</span>
          </button>
        </div>

        {showRecordPayment && onRecordPayment && (
          <button
            type="button"
            data-testid={`invoice-record-payment-btn-${inv.id}`}
            onClick={onRecordPayment}
            className="min-h-[34px] px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-semibold text-emerald-400 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Record Payment</span>
          </button>
        )}
      </div>
    </article>
  );
}

export interface SaasPaymentRowProps {
  payment: BillingDirectoryPayment;
  renderStatus: (status: SaasPaymentRecord['status']) => ReactNode;
  onVerifyPayment?: (paymentId: string) => void;
  verifying?: boolean;
}

/**
 * Compact, auditable SaaS payment row showing reference, invoice number, gym, plan,
 * amount, payment method, IST timestamp, verification status, and transaction status.
 */
export function SaasPaymentRow({
  payment: p,
  renderStatus,
  onVerifyPayment,
  verifying = false,
}: SaasPaymentRowProps) {
  const verificationStatus = resolvePaymentVerificationStatus(p);
  const verificationLabel = formatPaymentVerificationLabel(verificationStatus);
  const timestampDisplay = p.createdAt
    ? formatDisplayDateTime(p.createdAt, DEFAULT_GYM_TIMEZONE)
    : formatDisplayDate(p.paymentDateIso);

  return (
    <div
      data-testid={`saas-payment-row-${p.id}`}
      className="px-4 sm:px-5 py-3.5 space-y-1.5 hover:bg-[#15191D] transition-colors"
    >
      {/* Primary Row */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <p className="text-sm font-semibold text-[#F5F7F6] truncate">
              {p.gymName}
            </p>
            <span className="text-[11px] font-mono text-emerald-400/90 shrink-0">
              {p.gymCode || p.gymId}
            </span>
          </div>
          <p className="text-xs text-[#8C949C] mt-0.5">
            {p.category === 'ONE_TIME'
              ? 'One-Time Setup'
              : formatPlanWithCycle(p.planName, p.billingInterval)}
          </p>
        </div>

        <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-[#F5F7F6]">
              {formatCurrencyMinor(p.amountMinor, 'INR')}
            </span>
            {renderStatus(p.status)}
          </div>
          {p.refundAmountMinor > 0 && (
            <p className="text-xs font-mono tabular-nums text-amber-400">
              Refunded: {formatCurrencyMinor(p.refundAmountMinor, 'INR')}
              {p.refundDateIso ? ` · ${formatDisplayDate(p.refundDateIso)}` : ''}
            </p>
          )}
        </div>
      </div>

      {/* Secondary Row: Timestamp · Method · Reference · Verification Status */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#CFD5DB]">
        <span className="font-medium text-[#E5EAE8]">{timestampDisplay}</span>
        <span className="text-[#4F5861]" aria-hidden="true">
          ·
        </span>
        <span>{formatSaasPaymentMethodLabel(p.paymentMethod)}</span>
        <span className="text-[#4F5861]" aria-hidden="true">
          ·
        </span>
        <span className="font-mono text-[#A9B2BA]">
          Ref: {p.transactionReference || p.id.toUpperCase()}
        </span>
        <span className="text-[#4F5861]" aria-hidden="true">
          ·
        </span>
        <span
          data-testid={`saas-payment-verification-${p.id}`}
          className={`inline-flex items-center gap-1 font-medium ${
            verificationStatus === 'VERIFIED'
              ? 'text-emerald-400'
              : verificationStatus === 'FAILED'
                ? 'text-rose-400'
                : 'text-amber-300'
          }`}
        >
          <ShieldCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>{verificationLabel}</span>
        </span>
      </div>

      {/* Audit Metadata & Optional Verify Action */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#737D87]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span>
            Invoice:{' '}
            <span className="font-mono text-[#95A0AA]">
              {p.invoiceNumber || (p.invoiceId ? p.invoiceId.toUpperCase() : 'Standalone')}
            </span>
          </span>
          {p.recordedByName && <span>Recorded by: {p.recordedByName}</span>}
          {p.notes && <span className="text-[#95A0AA]">Note: {p.notes}</span>}
        </div>

        {p.status === 'PENDING' && onVerifyPayment && (
          <button
            type="button"
            disabled={verifying}
            data-testid={`verify-payment-btn-${p.id}`}
            onClick={() => onVerifyPayment(p.id)}
            className="min-h-[30px] px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[11px] font-semibold text-emerald-300 inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
          >
            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
            <span>{verifying ? 'Verifying...' : 'Verify Payment'}</span>
          </button>
        )}
      </div>
    </div>
  );
}

interface AllInvoicesViewProps {
  invoices: BillingDirectoryInvoice[];
  totalCount: number;
  search: string;
  onSearchChange: (value: string) => void;
  statusFilter: AllInvoicesStatusFilter;
  onStatusFilterChange: (value: AllInvoicesStatusFilter) => void;
  monthFilter: string | null;
  onMonthFilterChange: (value: string | null) => void;
  sortOrder: SaasRecordSortOrder;
  onSortOrderChange: (value: SaasRecordSortOrder) => void;
  defaultYear: number;
  activeMonths: ReadonlySet<string>;
  highlightedGymId: string | null;
  canRecordPaymentForGym: (gymId: string) => boolean;
  renderStatus: (status: SaasDisplayStatus) => ReactNode;
  onRecordPaymentForGym: (gymId: string) => void;
  onViewInvoiceDetails: (invoice: BillingDirectoryInvoice) => void;
  onDownloadInvoice: (invoice: BillingDirectoryInvoice) => void;
  onShareInvoice: (invoice: BillingDirectoryInvoice) => void;
  onExportCsv: () => void;
  onBack: () => void;
}

const INVOICE_FILTER_OPTIONS: ReadonlyArray<{
  id: AllInvoicesStatusFilter;
  label: string;
}> = [
  { id: 'ALL', label: 'All' },
  { id: 'PAID', label: 'Paid' },
  { id: 'PENDING', label: 'Unpaid' },
  { id: 'PARTIALLY_PAID', label: 'Partial' },
  { id: 'OVERDUE', label: 'Overdue' },
  { id: 'REFUNDED', label: 'Refunded' },
];

export function AllInvoicesView({
  invoices,
  totalCount,
  search,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  monthFilter,
  onMonthFilterChange,
  sortOrder,
  onSortOrderChange,
  defaultYear,
  activeMonths,
  highlightedGymId,
  canRecordPaymentForGym,
  renderStatus,
  onRecordPaymentForGym,
  onViewInvoiceDetails,
  onDownloadInvoice,
  onShareInvoice,
  onExportCsv,
  onBack,
}: AllInvoicesViewProps) {
  const hasActiveFilters =
    Boolean(search.trim()) || statusFilter !== 'ALL' || monthFilter !== null;

  return (
    <div data-testid="all-invoices-view" className="space-y-3.5">
      {/* Compact Header with Back & Export CSV (NO horizontal nav, NO Refresh/Sync) */}
      <header className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-[#1D2227]">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <button
            type="button"
            data-testid="all-invoices-back-btn"
            onClick={onBack}
            className="min-h-[36px] px-3 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#242A30] text-xs font-semibold text-[#D6DCE2] inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back</span>
          </button>
          <h1 className="text-base sm:text-lg font-bold tracking-[-0.02em] text-[#F5F7F6]">
            All Invoices
          </h1>
          <span
            data-testid="all-invoices-count"
            className="text-xs font-mono tabular-nums text-[#8C949C]"
          >
            ({invoices.length === totalCount
              ? totalCount
              : `${invoices.length} / ${totalCount}`})
          </span>
        </div>

        <button
          type="button"
          data-testid="all-invoices-export-csv-btn"
          disabled={invoices.length === 0}
          onClick={onExportCsv}
          className="min-h-[36px] px-3 rounded-xl bg-[#14181C] hover:bg-[#1C2127] disabled:opacity-40 border border-[#262E36] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <Download className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
          <span>Export CSV</span>
        </button>
      </header>

      {/* Search, Month (creation date), Sort & Status Filters */}
      <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-3.5 space-y-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search
                className="w-4 h-4 text-[#6D7680] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                data-testid="all-invoices-search-input"
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search gym name, tenant ID, invoice number, or plan..."
                className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <SaasMonthPicker
                value={monthFilter}
                defaultYear={defaultYear}
                activeMonths={activeMonths}
                onChange={onMonthFilterChange}
              />

              <select
                aria-label="Sort invoices"
                data-testid="all-invoices-sort-select"
                value={sortOrder}
                onChange={(e) =>
                  onSortOrderChange(e.target.value as SaasRecordSortOrder)
                }
                className="min-h-[42px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs font-semibold text-[#D6DCE2] focus:outline-none focus:border-emerald-500 flex-1 sm:flex-none"
              >
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
              </select>
            </div>
          </div>

          <div
            role="group"
            aria-label="Filter invoices by status"
            className="flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 rounded-xl bg-[#0B0D0F] border border-[#1E2226] w-full lg:w-auto overflow-x-auto"
          >
            {INVOICE_FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`all-invoices-filter-${opt.id.toLowerCase()}`}
                onClick={() => onStatusFilterChange(opt.id)}
                className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  statusFilter === opt.id
                    ? 'bg-[#1D2329] text-[#F5F7F6]'
                    : 'text-[#848D95] hover:text-[#D6DCE2]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {monthFilter && (
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#1E2226] text-xs">
            <span className="text-[#9AA3AC]">
              Created in{' '}
              <span className="font-semibold text-emerald-400">
                {formatBillingMonthLabel(monthFilter)}
              </span>
            </span>
            <button
              type="button"
              onClick={() => onMonthFilterChange(null)}
              className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer shrink-0"
            >
              All Time
            </button>
          </div>
        )}
      </section>

      {/* Complete Invoices List */}
      <section
        data-testid="all-invoices-list"
        className="rounded-2xl bg-[#111315] border border-[#22272B] overflow-hidden"
      >
        {invoices.length === 0 ? (
          <div className="px-6 py-10 text-center space-y-2">
            <p className="text-sm text-[#8C949C]">
              No SaaS invoices match the current filter.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  onStatusFilterChange('ALL');
                  onMonthFilterChange(null);
                }}
                className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="p-3.5 sm:p-4 grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {invoices.map((inv) => (
              <SaasInvoiceCard
                key={inv.id}
                invoice={inv}
                highlighted={highlightedGymId === inv.gymId}
                canRecordPayment={canRecordPaymentForGym(inv.gymId)}
                renderStatus={renderStatus}
                onRecordPayment={() => onRecordPaymentForGym(inv.gymId)}
                onViewDetails={() => onViewInvoiceDetails(inv)}
                onDownload={() => onDownloadInvoice(inv)}
                onShare={() => onShareInvoice(inv)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

interface AllTransactionsViewProps {
  transactions: BillingDirectoryPayment[];
  totalCount: number;
  search: string;
  onSearchChange: (value: string) => void;
  statusFilter: SaasTransactionStatusFilter;
  onStatusFilterChange: (value: SaasTransactionStatusFilter) => void;
  monthFilter: string | null;
  onMonthFilterChange: (value: string | null) => void;
  sortOrder: SaasRecordSortOrder;
  onSortOrderChange: (value: SaasRecordSortOrder) => void;
  defaultYear: number;
  activeMonths: ReadonlySet<string>;
  renderStatus: (status: SaasPaymentRecord['status']) => ReactNode;
  verifyingPaymentId?: string | null;
  onVerifyPayment?: (paymentId: string) => void;
  onExportCsv: () => void;
  onBack: () => void;
}

const PAYMENT_FILTER_OPTIONS: ReadonlyArray<{
  id: SaasTransactionStatusFilter;
  label: string;
}> = [
  { id: 'ALL', label: 'All' },
  { id: 'PAID', label: 'Successful' },
  { id: 'PENDING', label: 'Pending' },
  { id: 'FAILED', label: 'Failed' },
  { id: 'REFUNDED', label: 'Refunded' },
];

export function AllTransactionsView({
  transactions,
  totalCount,
  search,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  monthFilter,
  onMonthFilterChange,
  sortOrder,
  onSortOrderChange,
  defaultYear,
  activeMonths,
  renderStatus,
  verifyingPaymentId = null,
  onVerifyPayment,
  onExportCsv,
  onBack,
}: AllTransactionsViewProps) {
  const hasActiveFilters =
    Boolean(search.trim()) || statusFilter !== 'ALL' || monthFilter !== null;

  return (
    <div data-testid="all-transactions-view" className="space-y-3.5">
      {/* Compact Header with Back & Export CSV (NO horizontal nav, NO Refresh/Sync) */}
      <header className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-[#1D2227]">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <button
            type="button"
            data-testid="all-transactions-back-btn"
            onClick={onBack}
            className="min-h-[36px] px-3 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#242A30] text-xs font-semibold text-[#D6DCE2] inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back</span>
          </button>
          <h1 className="text-base sm:text-lg font-bold tracking-[-0.02em] text-[#F5F7F6]">
            All Payments
          </h1>
          <span
            data-testid="all-transactions-count"
            className="text-xs font-mono tabular-nums text-[#8C949C]"
          >
            ({transactions.length === totalCount
              ? totalCount
              : `${transactions.length} / ${totalCount}`})
          </span>
        </div>

        <button
          type="button"
          data-testid="all-payments-export-csv-btn"
          disabled={transactions.length === 0}
          onClick={onExportCsv}
          className="min-h-[36px] px-3 rounded-xl bg-[#14181C] hover:bg-[#1C2127] disabled:opacity-40 border border-[#262E36] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <Download className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
          <span>Export CSV</span>
        </button>
      </header>

      {/* Search, Month (payment timestamp), Sort & Status Filters */}
      <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-3.5 space-y-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search
                className="w-4 h-4 text-[#6D7680] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                data-testid="all-transactions-search-input"
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search reference, invoice number, gym name, or tenant ID..."
                className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <SaasMonthPicker
                value={monthFilter}
                defaultYear={defaultYear}
                activeMonths={activeMonths}
                onChange={onMonthFilterChange}
              />

              <select
                aria-label="Sort payments"
                data-testid="all-transactions-sort-select"
                value={sortOrder}
                onChange={(e) =>
                  onSortOrderChange(e.target.value as SaasRecordSortOrder)
                }
                className="min-h-[42px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs font-semibold text-[#D6DCE2] focus:outline-none focus:border-emerald-500 flex-1 sm:flex-none"
              >
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
              </select>
            </div>
          </div>

          <div
            role="group"
            aria-label="Filter payments by status"
            className="flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 rounded-xl bg-[#0B0D0F] border border-[#1E2226] w-full lg:w-auto overflow-x-auto"
          >
            {PAYMENT_FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`all-transactions-filter-${opt.id.toLowerCase()}`}
                onClick={() => onStatusFilterChange(opt.id)}
                className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  statusFilter === opt.id
                    ? 'bg-[#1D2329] text-[#F5F7F6]'
                    : 'text-[#848D95] hover:text-[#D6DCE2]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {monthFilter && (
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#1E2226] text-xs">
            <span className="text-[#9AA3AC]">
              Payments in{' '}
              <span className="font-semibold text-emerald-400">
                {formatBillingMonthLabel(monthFilter)}
              </span>
            </span>
            <button
              type="button"
              onClick={() => onMonthFilterChange(null)}
              className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer shrink-0"
            >
              All Time
            </button>
          </div>
        )}
      </section>

      {/* Complete Payments History */}
      <section
        data-testid="all-transactions-list"
        className="rounded-2xl bg-[#111315] border border-[#22272B] overflow-hidden"
      >
        {transactions.length === 0 ? (
          <div className="px-6 py-10 text-center space-y-2">
            <p className="text-sm text-[#8C949C]">
              No payment records match the current filter.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  onStatusFilterChange('ALL');
                  onMonthFilterChange(null);
                }}
                className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[#1A1E22]">
            {transactions.map((p) => (
              <SaasPaymentRow
                key={p.id}
                payment={p}
                renderStatus={renderStatus}
                onVerifyPayment={onVerifyPayment}
                verifying={verifyingPaymentId === p.id}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
