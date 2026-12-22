import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  CreditCard,
  Download,
  FileText,
  MessageSquare,
  RotateCcw,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { SaasPaymentRecord } from '../../types/saas';
import {
  DEFAULT_GYM_TIMEZONE,
  formatDisplayDate,
  formatDisplayDateTime,
} from '../../services/calculations/dateCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import {
  formatBillingIntervalLabel,
  formatPlanWithCycle,
  formatSaasPaymentMethodLabel,
  type SaasDisplayStatus,
} from '../../services/calculations/saasBillingCalculations';
import { formatSaasPaymentStatusLabel } from '../../services/calculations/revenueCalculations';
import {
  createInvoicePdfFile,
  downloadInvoicePdf,
} from '../../utils/invoicePdf';
import {
  buildSaasInvoicePdfPayload,
  buildSaasInvoiceWhatsAppShare,
  buildWhatsAppUrlForMessage,
  formatPaymentVerificationLabel,
  resolveInvoiceDisplayNumber,
  resolvePaymentVerificationStatus,
  type ShareableSaasInvoice,
} from '../../utils/saasBillingExportAndShare';

interface SaasInvoiceDetailsModalProps {
  invoice: ShareableSaasInvoice | null;
  linkedPayments: ReadonlyArray<SaasPaymentRecord>;
  canRecordPayment: boolean;
  renderStatus: (status: SaasDisplayStatus) => ReactNode;
  onClose: () => void;
  onDownload: (invoice: ShareableSaasInvoice) => void;
  onShare: (invoice: ShareableSaasInvoice) => void;
  onRecordPayment?: (invoice: ShareableSaasInvoice) => void;
}

export function SaasInvoiceDetailsModal({
  invoice,
  linkedPayments,
  canRecordPayment,
  renderStatus,
  onClose,
  onDownload,
  onShare,
  onRecordPayment,
}: SaasInvoiceDetailsModalProps) {
  useEffect(() => {
    if (!invoice) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [invoice, onClose]);

  if (!invoice) return null;

  const invoiceNumber = resolveInvoiceDisplayNumber(invoice);
  const isPaid = invoice.balanceDueMinor === 0 && invoice.displayStatus === 'PAID';
  const showRecordPayment =
    Boolean(canRecordPayment && onRecordPayment) && invoice.balanceDueMinor > 0;
  const relevantPayments = linkedPayments.filter(
    (p) => p.invoiceId === invoice.id && p.gymId === invoice.gymId
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="saas-invoice-details-title"
      data-testid="saas-invoice-details-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-5 shadow-[0_24px_60px_rgba(0,0,0,0.55)]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
              <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Invoice Details</span>
            </div>
            <h2
              id="saas-invoice-details-title"
              className="text-lg font-bold font-mono text-[#F5F7F6] mt-0.5 truncate"
            >
              {invoiceNumber}
            </h2>
            <p className="text-xs text-[#8C949C] mt-0.5 truncate">
              {invoice.gymName} ·{' '}
              <span className="font-mono text-emerald-400/90">
                {invoice.gymCode || invoice.gymId}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {renderStatus(invoice.displayStatus)}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close invoice details"
              data-testid="close-invoice-details-btn"
              className="p-2 rounded-xl text-[#8C949C] hover:text-[#F5F7F6] hover:bg-[#1B2026] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Amounts Summary */}
        <div className="rounded-2xl bg-[#0D1013] border border-[#1E242A] p-4 grid grid-cols-3 gap-3">
          <div>
            <p className="text-[11px] text-[#7E8790]">Invoice Amount</p>
            <p className="text-base font-bold font-mono tabular-nums text-[#F5F7F6] mt-0.5">
              {formatCurrencyMinor(invoice.totalMinor, 'INR')}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[#7E8790]">Amount Paid</p>
            <p className="text-base font-bold font-mono tabular-nums text-emerald-400 mt-0.5">
              {formatCurrencyMinor(invoice.amountPaidMinor, 'INR')}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[#7E8790]">Outstanding</p>
            <p
              className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
                invoice.balanceDueMinor > 0 ? 'text-amber-300' : 'text-[#8C949C]'
              }`}
            >
              {formatCurrencyMinor(invoice.balanceDueMinor, 'INR')}
            </p>
          </div>
        </div>

        {/* Metadata Grid */}
        <div className="rounded-2xl bg-[#0D1013] border border-[#1E242A] p-4 grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
          <div>
            <p className="text-[#7E8790]">Subscription Plan</p>
            <p className="font-medium text-[#E5EAE8] mt-0.5">
              {formatPlanWithCycle(invoice.planName, invoice.billingInterval)}
            </p>
          </div>
          <div>
            <p className="text-[#7E8790]">Billing Tenure</p>
            <p className="font-medium text-[#E5EAE8] mt-0.5">
              {formatBillingIntervalLabel(invoice.billingInterval)}
            </p>
          </div>
          <div>
            <p className="text-[#7E8790]">Invoice Created</p>
            <p className="font-medium text-[#E5EAE8] mt-0.5">
              {formatDisplayDate(invoice.createdAtIso ?? invoice.dueDateIso)}
            </p>
          </div>
          <div>
            <p className="text-[#7E8790]">
              {isPaid ? 'Original Due Date' : 'Due Date'}
            </p>
            <p
              className={`font-medium mt-0.5 ${
                isPaid
                  ? 'text-[#8C949C]'
                  : invoice.isOverdue
                    ? 'text-rose-400'
                    : 'text-[#E5EAE8]'
              }`}
            >
              {formatDisplayDate(invoice.dueDateIso)}
            </p>
          </div>
          {isPaid && invoice.paidDateIso && (
            <div className="col-span-2 pt-2 border-t border-[#1A2026] flex items-center justify-between">
              <span className="text-[#7E8790]">Payment Date</span>
              <span className="font-semibold text-emerald-400">
                {formatDisplayDate(invoice.paidDateIso)}
              </span>
            </div>
          )}
          {invoice.billingPeriodStartIso && invoice.billingPeriodEndIso && (
            <div className="col-span-2 pt-2 border-t border-[#1A2026] flex items-center justify-between">
              <span className="text-[#7E8790]">Billing Period</span>
              <span className="font-medium text-[#D6DCE2]">
                {formatDisplayDate(invoice.billingPeriodStartIso)} –{' '}
                {formatDisplayDate(invoice.billingPeriodEndIso)}
              </span>
            </div>
          )}
        </div>

        {/* Linked Payments */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-[#CFD5DB]">
            Linked Payments ({relevantPayments.length})
          </h3>
          {relevantPayments.length === 0 ? (
            <p className="text-xs text-[#7E8790] rounded-xl bg-[#0D1013] border border-[#1E242A] px-3.5 py-3">
              No payment records linked to this invoice yet.
            </p>
          ) : (
            <div className="rounded-xl bg-[#0D1013] border border-[#1E242A] divide-y divide-[#1A2026]">
              {relevantPayments.map((p) => {
                const verStatus = resolvePaymentVerificationStatus(p);
                return (
                  <div
                    key={p.id}
                    className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-semibold text-[#E5EAE8] font-mono tabular-nums">
                        {formatCurrencyMinor(p.amountMinor, 'INR')} ·{' '}
                        {formatSaasPaymentMethodLabel(p.paymentMethod)}
                      </p>
                      <p className="text-[#8C949C] truncate">
                        {p.createdAt
                          ? formatDisplayDateTime(p.createdAt, DEFAULT_GYM_TIMEZONE)
                          : formatDisplayDate(p.paymentDateIso)}
                        {p.transactionReference ? ` · ${p.transactionReference}` : ''}
                      </p>
                    </div>
                    <div className="text-right shrink-0 space-y-0.5">
                      <p className="font-semibold text-[#CFD5DB]">
                        {formatSaasPaymentStatusLabel(p.status)}
                      </p>
                      <p
                        className={`text-[11px] ${
                          verStatus === 'VERIFIED'
                            ? 'text-emerald-400'
                            : verStatus === 'FAILED'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {formatPaymentVerificationLabel(verStatus)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Actions (NO Inspect Tenant action) */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#1E242A]">
          <button
            type="button"
            data-testid="invoice-details-download-btn"
            onClick={() => onDownload(invoice)}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#181D22] hover:bg-[#222A31] border border-[#283038] text-xs font-semibold text-[#F5F7F6] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Download Invoice</span>
          </button>
          <button
            type="button"
            data-testid="invoice-details-share-btn"
            onClick={() => onShare(invoice)}
            className="min-h-[40px] px-3.5 rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/35 text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Share Invoice</span>
          </button>
          {showRecordPayment && onRecordPayment && (
            <button
              type="button"
              data-testid="invoice-details-record-payment-btn"
              onClick={() => onRecordPayment(invoice)}
              className="min-h-[40px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Record Payment</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface SaasWhatsAppShareModalProps {
  invoice: ShareableSaasInvoice | null;
  linkedPayments: ReadonlyArray<SaasPaymentRecord>;
  recipientPhoneOverride?: string | null;
  recipientNameOverride?: string | null;
  onClose: () => void;
  onDownloaded?: (filename: string) => void;
}

export function SaasWhatsAppShareModal({
  invoice,
  linkedPayments,
  recipientPhoneOverride,
  recipientNameOverride,
  onClose,
  onDownloaded,
}: SaasWhatsAppShareModalProps) {
  const share = useMemo(() => {
    if (!invoice) return null;
    return buildSaasInvoiceWhatsAppShare({
      invoice,
      recipientPhone: recipientPhoneOverride ?? invoice.ownerPhone,
      recipientName: recipientNameOverride ?? invoice.ownerName,
    });
  }, [invoice, recipientPhoneOverride, recipientNameOverride]);

  const [editedMessage, setEditedMessage] = useState('');
  const [sharing, setSharing] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  useEffect(() => {
    if (!invoice || !share) return;
    setEditedMessage(share.message);
    setStatusNote(null);
    setSharing(false);
  }, [invoice?.id, share?.message]);

  useEffect(() => {
    if (!invoice) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !sharing) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [invoice, sharing, onClose]);

  if (!invoice || !share) return null;

  const isEdited = editedMessage !== share.message;
  const finalMessage = editedMessage.trim() || share.message;

  const openWhatsAppLink = (url: string) => {
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleShareOnWhatsApp = async () => {
    if (sharing) return;
    setSharing(true);
    setStatusNote(null);

    try {
      const payload = buildSaasInvoicePdfPayload({ invoice, linkedPayments });
      const { file, filename } = createInvoicePdfFile(payload);

      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        try {
          await navigator.share({
            title: `GymFlow Invoice ${resolveInvoiceDisplayNumber(invoice)}`,
            text: finalMessage,
            files: [file],
          });
          setStatusNote(
            `Shared ${filename} and your message via the device share sheet.`
          );
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
          // Fall through cleanly to PDF download + WhatsApp handoff when native file share is unavailable
        }
      }

      downloadInvoicePdf(payload);
      onDownloaded?.(filename);
      const whatsappUrl = buildWhatsAppUrlForMessage(
        share.recipientDigits,
        finalMessage
      );
      openWhatsAppLink(whatsappUrl);
      setStatusNote(
        `Downloaded ${filename} and opened WhatsApp with your edited message — attach the PDF before sending.`
      );
    } finally {
      setSharing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-invoice-whatsapp-title"
      data-testid="share-invoice-whatsapp-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !sharing) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-4 shadow-[0_24px_60px_rgba(0,0,0,0.55)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
              <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Share Invoice via WhatsApp</span>
            </div>
            <h2
              id="share-invoice-whatsapp-title"
              className="text-base font-bold text-[#F5F7F6] mt-0.5 truncate"
            >
              {resolveInvoiceDisplayNumber(invoice)} · {invoice.gymName}
            </h2>
          </div>
          <button
            type="button"
            disabled={sharing}
            onClick={onClose}
            aria-label="Close share dialog"
            className="p-2 rounded-xl text-[#8C949C] hover:text-[#F5F7F6] hover:bg-[#1B2026] cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-xl bg-[#0D1013] border border-[#1E242A] px-3.5 py-2.5 text-xs flex items-center justify-between gap-2">
          <span className="text-[#8C949C]">Recipient</span>
          <span
            data-testid="share-invoice-recipient"
            className="font-mono font-medium text-[#E5EAE8] text-right"
          >
            {share.recipientDisplay
              ? `${recipientNameOverride ?? invoice.ownerName ?? 'Owner'} (${share.recipientDisplay})`
              : 'No recipient phone on file (choose contact in WhatsApp)'}
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="share-invoice-message-editor"
              className="text-[11px] font-medium text-[#8C949C]"
            >
              WhatsApp Message (editable)
            </label>
            {isEdited && (
              <button
                type="button"
                onClick={() => setEditedMessage(share.message)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>Reset message</span>
              </button>
            )}
          </div>
          <textarea
            id="share-invoice-message-editor"
            data-testid="share-invoice-message-editor"
            rows={6}
            maxLength={2000}
            value={editedMessage}
            onChange={(e) => setEditedMessage(e.target.value)}
            className="w-full font-sans text-xs text-[#E5EAE8] rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500 focus:outline-none p-3 leading-relaxed resize-y"
          />
        </div>

        <div className="flex items-start gap-2 rounded-xl bg-[#0D1013] border border-[#1E242A] px-3 py-2 text-[11px] text-[#8C949C]">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Generates <span className="font-mono text-[#CFD5DB]">{share.suggestedPdfFilename}</span> locally and opens WhatsApp with your edited message. No public invoice URL is exposed and nothing is sent automatically.
          </span>
        </div>

        {statusNote && (
          <div
            role="status"
            data-testid="share-invoice-status-note"
            className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-xs text-emerald-300"
          >
            {statusNote}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={sharing}
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl bg-[#181D22] hover:bg-[#222A31] border border-[#283038] text-xs font-semibold text-[#CFD5DB] cursor-pointer disabled:opacity-50"
          >
            Close
          </button>
          <button
            type="button"
            disabled={sharing}
            onClick={() => void handleShareOnWhatsApp()}
            data-testid="share-invoice-whatsapp-submit-btn"
            className="flex-1 min-h-[42px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{sharing ? 'Preparing PDF...' : 'Share on WhatsApp (PDF + Message)'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
