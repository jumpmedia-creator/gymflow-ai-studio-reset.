import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Calendar,
  Download,
  FileText,
  Receipt,
  Search,
  Share2,
} from 'lucide-react';
import type { GymMemberRecord, GymRecord, PaymentMethod } from '../../types/saas';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';
import {
  deriveMemberInvoiceDisplayStatus,
  extractMemberInvoiceMonths,
  extractMemberPaymentMonths,
  filterAndSortMemberInvoices,
  filterAndSortMemberPayments,
  mapMemberPaymentStatusBucket,
  type MemberDirectorySort,
  type MemberInvoiceStatusFilter,
  type MemberInvoiceViewItem,
  type MemberPaymentStatusFilter,
  type MemberPaymentViewItem,
} from '../../services/calculations/memberBillingFilters';
import {
  downloadInvoicePdf,
  shareInvoicePdf,
  type InvoicePdfPayload,
} from '../../utils/invoicePdf';

function formatMethodLabel(method: PaymentMethod | string): string {
  switch (method) {
    case 'BANK_TRANSFER':
      return 'Bank Transfer';
    case 'CASH':
      return 'Cash';
    case 'CARD':
      return 'Card';
    case 'ONLINE':
      return 'Online';
    default:
      return 'UPI';
  }
}

function formatMonthLabel(monthIso: string): string {
  const [y, m] = monthIso.split('-').map(Number);
  if (!y || !m) return monthIso;
  const dt = new Date(Date.UTC(y, m - 1, 1));
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function invoiceStatusStyle(status: string): string {
  switch (status) {
    case 'PAID':
      return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
    case 'PARTIAL':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'OVERDUE':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    case 'VOID':
      return 'bg-[#1D2227] text-[#8C949C] border-[#2B323A]';
    default:
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
  }
}

function paymentStatusStyle(bucket: string): string {
  switch (bucket) {
    case 'PAID':
      return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
    case 'REFUNDED':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'FAILED':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    default:
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
  }
}

export function buildMemberInvoicePdfPayload(params: {
  invoice: MemberInvoiceViewItem;
  gym: GymRecord;
  member: GymMemberRecord;
  todayIso: string;
}): InvoicePdfPayload {
  const { invoice, gym, member, todayIso } = params;
  const displayStatus = deriveMemberInvoiceDisplayStatus(invoice, todayIso);
  return {
    gymName: gym.name,
    gymAddress: gym.settings.address,
    gymPhone: gym.settings.phone,
    gymEmail: gym.settings.email,
    invoiceNumber: invoice.invoiceNumber,
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    paidDate: invoice.paidDate,
    status: displayStatus,
    memberName: member.name,
    memberCode: member.memberCode,
    memberEmail: member.email,
    memberPhone: member.phone,
    planName: invoice.planName,
    currency: gym.settings.currency || 'INR',
    items: invoice.items,
    subtotalMinor: invoice.subtotalMinor,
    discountMinor: invoice.discountMinor,
    taxRatePercent: invoice.taxRatePercent,
    taxMinor: invoice.taxMinor,
    totalMinor: invoice.totalMinor,
    amountPaidMinor: invoice.amountPaidMinor,
    balanceDueMinor: invoice.balanceDueMinor,
    payments: invoice.linkedPayments,
  };
}

export function MemberInvoiceRow({
  invoice,
  gym,
  member,
  todayIso,
  currency,
  onActionNotice,
}: {
  invoice: MemberInvoiceViewItem;
  gym: GymRecord;
  member: GymMemberRecord;
  todayIso: string;
  currency: string;
  onActionNotice?: (msg: string) => void;
}) {
  const [sharing, setSharing] = useState(false);
  const displayStatus = deriveMemberInvoiceDisplayStatus(invoice, todayIso);

  const handleDownload = () => {
    const payload = buildMemberInvoicePdfPayload({ invoice, gym, member, todayIso });
    const { filename } = downloadInvoicePdf(payload);
    onActionNotice?.(`Downloaded ${filename}`);
  };

  const handleShare = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      const payload = buildMemberInvoicePdfPayload({ invoice, gym, member, todayIso });
      const res = await shareInvoicePdf(payload);
      if (res.method === 'shared') {
        onActionNotice?.(`Shared ${res.filename}`);
      } else if (res.method === 'downloaded') {
        onActionNotice?.(`Saved ${res.filename} to share`);
      }
    } finally {
      setSharing(false);
    }
  };

  return (
    <div
      data-testid={`member-invoice-row-${invoice.id}`}
      className="px-5 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold font-mono text-[#F5F7F6]">
            {invoice.invoiceNumber}
          </span>
          <span
            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${invoiceStatusStyle(
              displayStatus
            )}`}
          >
            {displayStatus}
          </span>
        </div>
        <p className="text-sm text-[#D6DCE2] truncate">{invoice.planName}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#848D95]">
          <span>
            Invoice date:{' '}
            <span className="font-mono text-[#B3BBC3]">
              {formatDisplayDate(invoice.invoiceDate)}
            </span>
          </span>
          {invoice.paidDate && (
            <span>
              Paid on:{' '}
              <span className="font-mono text-emerald-400">
                {formatDisplayDate(invoice.paidDate)}
              </span>
            </span>
          )}
          {!invoice.paidDate && invoice.dueDate && (
            <span>
              Due:{' '}
              <span className="font-mono text-[#B3BBC3]">
                {formatDisplayDate(invoice.dueDate)}
              </span>
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-col sm:items-end gap-2.5 shrink-0">
        <div className="sm:text-right font-mono tabular-nums">
          <p className="text-sm font-bold text-[#F5F7F6]">
            {formatCurrencyMinor(invoice.totalMinor, currency)}
          </p>
          {invoice.balanceDueMinor > 0 ? (
            <p className="text-xs text-amber-400">
              Outstanding {formatCurrencyMinor(invoice.balanceDueMinor, currency)}
            </p>
          ) : (
            <p className="text-xs text-emerald-400">
              Paid {formatCurrencyMinor(invoice.amountPaidMinor, currency)}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleDownload}
            data-testid={`download-invoice-${invoice.id}`}
            className="min-h-[36px] px-3 rounded-xl bg-[#181C20] hover:bg-[#22282E] border border-[#282F36] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            <span>Download Invoice</span>
          </button>
          <button
            type="button"
            disabled={sharing}
            onClick={() => void handleShare()}
            data-testid={`share-invoice-${invoice.id}`}
            className="min-h-[36px] px-3 rounded-xl bg-[#181C20] hover:bg-[#22282E] border border-[#282F36] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
          >
            <Share2 className="w-3.5 h-3.5 text-[#9AA3AC]" aria-hidden="true" />
            <span>Share</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function MemberPaymentRow({
  payment,
  currency,
}: {
  payment: MemberPaymentViewItem;
  currency: string;
}) {
  const bucket = mapMemberPaymentStatusBucket(payment.status);
  const statusLabel =
    bucket === 'PAID'
      ? 'Paid'
      : bucket === 'REFUNDED'
        ? 'Refunded'
        : bucket === 'FAILED'
          ? 'Failed'
          : 'Pending';

  return (
    <div
      data-testid={`member-payment-row-${payment.id}`}
      className="px-5 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-[#F5F7F6] truncate">
            {payment.planName}
          </span>
          <span
            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${paymentStatusStyle(
              bucket
            )}`}
          >
            {statusLabel}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#848D95]">
          <span className="font-mono text-[#B3BBC3]">
            {formatDisplayDate(payment.paymentDate)}
          </span>
          <span>{formatMethodLabel(payment.paymentMethod)}</span>
          {payment.invoiceNumber && (
            <span className="font-mono text-[#8C949C]">
              {payment.invoiceNumber}
            </span>
          )}
        </div>
        <p className="text-[11px] font-mono text-[#6F7881] truncate">
          {payment.receiptNumber}
          {payment.transactionReference ? ` · ${payment.transactionReference}` : ''}
        </p>
      </div>

      <div className="sm:text-right font-mono tabular-nums shrink-0">
        <p className="text-sm font-bold text-[#F5F7F6]">
          {formatCurrencyMinor(payment.amountMinor, currency)}
        </p>
        {payment.refundAmountMinor > 0 && (
          <p className="text-xs text-amber-400">
            Refunded {formatCurrencyMinor(payment.refundAmountMinor, currency)}
          </p>
        )}
      </div>
    </div>
  );
}

export function MemberAllInvoicesView({
  invoices,
  gym,
  member,
  todayIso,
  currency,
  onBack,
}: {
  invoices: MemberInvoiceViewItem[];
  gym: GymRecord;
  member: GymMemberRecord;
  todayIso: string;
  currency: string;
  onBack: () => void;
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] =
    useState<MemberInvoiceStatusFilter>('ALL');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [sort, setSort] = useState<MemberDirectorySort>('NEWEST');
  const [notice, setNotice] = useState<string | null>(null);

  const months = useMemo(() => extractMemberInvoiceMonths(invoices), [invoices]);
  const filtered = useMemo(
    () =>
      filterAndSortMemberInvoices(invoices, {
        todayIso,
        search,
        status: statusFilter,
        month: monthFilter,
        sort,
      }),
    [invoices, todayIso, search, statusFilter, monthFilter, sort]
  );

  const handleNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3000);
  };

  return (
    <div className="space-y-5" data-testid="member-all-invoices-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            data-testid="member-all-invoices-back-btn"
            className="min-h-[40px] px-3.5 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#242A30] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-2 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4 text-[#9AA3AC]" aria-hidden="true" />
            <span>Back</span>
          </button>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-[#F5F7F6] truncate">
              All Invoices
            </h1>
            <p className="text-xs text-[#8C949C]">
              {filtered.length} of {invoices.length} invoice
              {invoices.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>
      </div>

      {notice && (
        <div
          data-testid="member-invoice-action-notice"
          className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-3 text-xs text-emerald-300"
        >
          {notice}
        </div>
      )}

      {/* Search, Month/Year & Sort Controls */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-[#737C85] absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="member-invoices-search-input"
              placeholder="Search invoice number or plan..."
              className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl bg-[#111315] border border-[#22272B] text-sm text-[#F5F7F6] placeholder:text-[#636C75] focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative flex-1 sm:flex-none">
              <Calendar
                className="w-3.5 h-3.5 text-[#7E8790] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <select
                aria-label="Filter invoices by month"
                data-testid="member-invoices-month-select"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="w-full sm:w-auto min-h-[42px] pl-8 pr-3 rounded-xl bg-[#111315] border border-[#22272B] text-xs font-medium text-[#E5EAE8]"
              >
                <option value="ALL">All Time</option>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {formatMonthLabel(m)}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              data-testid="member-invoices-sort-btn"
              onClick={() =>
                setSort((prev) => (prev === 'NEWEST' ? 'OLDEST' : 'NEWEST'))
              }
              className="min-h-[42px] px-3 rounded-xl bg-[#111315] hover:bg-[#181C20] border border-[#22272B] text-xs font-medium text-[#E5EAE8] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-[#8C949C]" aria-hidden="true" />
              <span>{sort === 'NEWEST' ? 'Newest' : 'Oldest'}</span>
            </button>
          </div>
        </div>

        {/* Status Filter Bar */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['ALL', 'All'],
              ['PAID', 'Paid'],
              ['PARTIAL', 'Partial'],
              ['UNPAID', 'Unpaid'],
              ['OVERDUE', 'Overdue'],
            ] as Array<[MemberInvoiceStatusFilter, string]>
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              data-testid={`member-invoices-status-${val.toLowerCase()}`}
              onClick={() => setStatusFilter(val)}
              className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                statusFilter === val
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35'
                  : 'bg-[#111315] text-[#9AA3AC] border-[#22272B] hover:text-[#E5EAE8]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Full Invoice List */}
      <section className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-[#1E2226] flex items-center gap-2">
          <FileText className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#F5F7F6]">Invoices</h2>
        </div>
        <div className="divide-y divide-[#1D2125]">
          {filtered.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-[#7E8790]">
              No invoices match your search or filters.
            </p>
          ) : (
            filtered.map((inv) => (
              <MemberInvoiceRow
                key={inv.id}
                invoice={inv}
                gym={gym}
                member={member}
                todayIso={todayIso}
                currency={currency}
                onActionNotice={handleNotice}
              />
            ))
          )}
        </div>
      </section>
    </div>
  );
}

export function MemberAllPaymentsView({
  payments,
  currency,
  onBack,
}: {
  payments: MemberPaymentViewItem[];
  currency: string;
  onBack: () => void;
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] =
    useState<MemberPaymentStatusFilter>('ALL');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [sort, setSort] = useState<MemberDirectorySort>('NEWEST');

  const months = useMemo(() => extractMemberPaymentMonths(payments), [payments]);
  const filtered = useMemo(
    () =>
      filterAndSortMemberPayments(payments, {
        search,
        status: statusFilter,
        month: monthFilter,
        sort,
      }),
    [payments, search, statusFilter, monthFilter, sort]
  );

  return (
    <div className="space-y-5" data-testid="member-all-payments-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            data-testid="member-all-payments-back-btn"
            className="min-h-[40px] px-3.5 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#242A30] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-2 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4 text-[#9AA3AC]" aria-hidden="true" />
            <span>Back</span>
          </button>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-[#F5F7F6] truncate">
              Payment History
            </h1>
            <p className="text-xs text-[#8C949C]">
              {filtered.length} of {payments.length} payment
              {payments.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>
      </div>

      {/* Search, Month/Year & Sort Controls */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-[#737C85] absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="member-payments-search-input"
              placeholder="Search receipt, reference, invoice, or plan..."
              className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl bg-[#111315] border border-[#22272B] text-sm text-[#F5F7F6] placeholder:text-[#636C75] focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative flex-1 sm:flex-none">
              <Calendar
                className="w-3.5 h-3.5 text-[#7E8790] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <select
                aria-label="Filter payments by month"
                data-testid="member-payments-month-select"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="w-full sm:w-auto min-h-[42px] pl-8 pr-3 rounded-xl bg-[#111315] border border-[#22272B] text-xs font-medium text-[#E5EAE8]"
              >
                <option value="ALL">All Time</option>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {formatMonthLabel(m)}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              data-testid="member-payments-sort-btn"
              onClick={() =>
                setSort((prev) => (prev === 'NEWEST' ? 'OLDEST' : 'NEWEST'))
              }
              className="min-h-[42px] px-3 rounded-xl bg-[#111315] hover:bg-[#181C20] border border-[#22272B] text-xs font-medium text-[#E5EAE8] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-[#8C949C]" aria-hidden="true" />
              <span>{sort === 'NEWEST' ? 'Newest' : 'Oldest'}</span>
            </button>
          </div>
        </div>

        {/* Status Filter Bar */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['ALL', 'All'],
              ['PAID', 'Paid'],
              ['PENDING', 'Pending'],
              ['FAILED', 'Failed'],
              ['REFUNDED', 'Refunded'],
            ] as Array<[MemberPaymentStatusFilter, string]>
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              data-testid={`member-payments-status-${val.toLowerCase()}`}
              onClick={() => setStatusFilter(val)}
              className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                statusFilter === val
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35'
                  : 'bg-[#111315] text-[#9AA3AC] border-[#22272B] hover:text-[#E5EAE8]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Full Payment History List */}
      <section className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-[#1E2226] flex items-center gap-2">
          <Receipt className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#F5F7F6]">Payments</h2>
        </div>
        <div className="divide-y divide-[#1D2125]">
          {filtered.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-[#7E8790]">
              No payment records match your search or filters.
            </p>
          ) : (
            filtered.map((p) => (
              <MemberPaymentRow key={p.id} payment={p} currency={currency} />
            ))
          )}
        </div>
      </section>
    </div>
  );
}
