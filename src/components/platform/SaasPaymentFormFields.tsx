import { CheckCircle2 } from 'lucide-react';
import type { SaasPaymentMethod } from '../../types/saas';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';

export const SAAS_PAYMENT_METHOD_OPTIONS: Array<{
  value: SaasPaymentMethod;
  label: string;
}> = [
  { value: 'UPI', label: 'UPI' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
  { value: 'CASH', label: 'Cash' },
  { value: 'CARD', label: 'Card' },
  { value: 'OTHER', label: 'Other' },
];

export interface SaasPaymentSettlementPreview {
  tone: 'settled' | 'partial' | 'over' | 'error';
  text: string;
}

export interface SaasPaymentFieldErrors {
  amountInr?: string;
  paymentMethod?: string;
  paymentDateIso?: string;
  transactionReference?: string;
  notes?: string;
}

export interface SaasPaymentFieldTestIds {
  amountInput?: string;
  methodSelect?: string;
  dateInput?: string;
  dateFormatted?: string;
  refInput?: string;
  notesInput?: string;
  refError?: string;
}

export interface SaasPaymentFormFieldsProps {
  idPrefix: string;
  amountInr: string;
  onAmountInrChange: (value: string) => void;
  fullAmountDueMinor?: number;
  fullAmountDueLabel?: string;
  settlementPreview?: SaasPaymentSettlementPreview | null;
  paymentMethod: SaasPaymentMethod;
  onPaymentMethodChange: (method: SaasPaymentMethod) => void;
  paymentDateIso: string;
  onPaymentDateIsoChange: (dateIso: string) => void;
  maxDateIso?: string;
  transactionReference: string;
  onTransactionReferenceChange: (ref: string) => void;
  requireTransactionReference?: boolean;
  transactionReferenceHelperText?: string;
  notes: string;
  onNotesChange: (notes: string) => void;
  notesPlaceholder?: string;
  errors?: SaasPaymentFieldErrors;
  testIds?: SaasPaymentFieldTestIds;
  compact?: boolean;
  disabled?: boolean;
}

export function SaasPaymentFormFields({
  idPrefix,
  amountInr,
  onAmountInrChange,
  fullAmountDueMinor = 0,
  fullAmountDueLabel = 'Use full amount due',
  settlementPreview,
  paymentMethod,
  onPaymentMethodChange,
  paymentDateIso,
  onPaymentDateIsoChange,
  maxDateIso,
  transactionReference,
  onTransactionReferenceChange,
  requireTransactionReference = false,
  transactionReferenceHelperText,
  notes,
  onNotesChange,
  notesPlaceholder = 'Add reconciliation note or installment details...',
  errors,
  testIds,
  compact = false,
  disabled = false,
}: SaasPaymentFormFieldsProps) {
  const inputHeight = compact ? 'min-h-[40px]' : 'min-h-[44px]';
  const amountHeight = compact ? 'min-h-[42px]' : 'min-h-[46px]';
  const labelClass = compact
    ? 'text-[11px] font-medium text-[#A9B2BA]'
    : 'text-xs font-medium text-[#A9B2BA]';

  const borderFor = (hasErr?: boolean) =>
    hasErr
      ? 'border-rose-500/70 focus:border-rose-400'
      : 'border-[#242A2F] focus:border-emerald-500';

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      {/* Payment Amount (INR) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`${idPrefix}-amount`} className={labelClass}>
            Payment Amount (INR) <span className="text-rose-400">*</span>
          </label>
          {fullAmountDueMinor > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onAmountInrChange(
                  String(Number((fullAmountDueMinor / 100).toFixed(2)))
                )
              }
              className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer disabled:opacity-50"
            >
              {fullAmountDueLabel}
            </button>
          )}
        </div>
        <input
          id={`${idPrefix}-amount`}
          data-testid={testIds?.amountInput}
          type="number"
          inputMode="decimal"
          step="0.01"
          min="1"
          required
          disabled={disabled}
          value={amountInr}
          onChange={(e) => onAmountInrChange(e.target.value)}
          placeholder="1499"
          className={`w-full ${amountHeight} px-3.5 rounded-xl bg-[#0B0D0F] border ${borderFor(Boolean(errors?.amountInr))} text-base font-mono tabular-nums text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none disabled:opacity-60`}
        />
        {errors?.amountInr ? (
          <p className="text-[11px] text-rose-400">{errors.amountInr}</p>
        ) : (
          settlementPreview && (
            <p
              className={`text-xs flex items-center gap-1.5 ${
                settlementPreview.tone === 'settled'
                  ? 'text-emerald-400'
                  : settlementPreview.tone === 'partial'
                    ? 'text-amber-300'
                    : 'text-rose-400'
              }`}
            >
              {settlementPreview.tone === 'settled' && (
                <CheckCircle2
                  className="w-3.5 h-3.5 shrink-0"
                  aria-hidden="true"
                />
              )}
              <span>{settlementPreview.text}</span>
            </p>
          )
        )}
      </div>

      {/* Payment Method & Payment Date */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label htmlFor={`${idPrefix}-method`} className={labelClass}>
            Payment Method <span className="text-rose-400">*</span>
          </label>
          <select
            id={`${idPrefix}-method`}
            data-testid={testIds?.methodSelect}
            disabled={disabled}
            value={paymentMethod}
            onChange={(e) =>
              onPaymentMethodChange(e.target.value as SaasPaymentMethod)
            }
            className={`w-full ${inputHeight} px-3 rounded-xl bg-[#0B0D0F] border ${borderFor(Boolean(errors?.paymentMethod))} text-sm text-[#F5F7F6] focus:outline-none disabled:opacity-60`}
          >
            {SAAS_PAYMENT_METHOD_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {errors?.paymentMethod && (
            <p className="text-[11px] text-rose-400">{errors.paymentMethod}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor={`${idPrefix}-date`} className={labelClass}>
            Payment Date <span className="text-rose-400">*</span>
          </label>
          <input
            id={`${idPrefix}-date`}
            data-testid={testIds?.dateInput}
            type="date"
            required
            disabled={disabled}
            max={maxDateIso}
            value={paymentDateIso}
            onChange={(e) => onPaymentDateIsoChange(e.target.value)}
            className={`w-full ${inputHeight} px-3 rounded-xl bg-[#0B0D0F] border ${borderFor(Boolean(errors?.paymentDateIso))} text-sm text-[#F5F7F6] focus:outline-none disabled:opacity-60`}
          />
          {errors?.paymentDateIso ? (
            <p className="text-[11px] text-rose-400">{errors.paymentDateIso}</p>
          ) : (
            paymentDateIso && (
              <p
                data-testid={testIds?.dateFormatted}
                className="text-[11px] text-[#7E8790]"
              >
                Selected: {formatDisplayDate(paymentDateIso)}
              </p>
            )
          )}
        </div>
      </div>

      {/* Transaction / Reference Number */}
      <div className="space-y-1.5">
        <label htmlFor={`${idPrefix}-ref`} className={labelClass}>
          Transaction / Reference Number{' '}
          {requireTransactionReference ? (
            <span className="text-rose-400">*</span>
          ) : (
            <span className="text-[#6E7780]">(optional)</span>
          )}
        </label>
        <input
          id={`${idPrefix}-ref`}
          data-testid={testIds?.refInput}
          type="text"
          maxLength={100}
          disabled={disabled}
          value={transactionReference}
          onChange={(e) => onTransactionReferenceChange(e.target.value)}
          placeholder="e.g., UTR202611290048 or Receipt #104"
          className={`w-full ${inputHeight} px-3.5 rounded-xl bg-[#0B0D0F] border ${borderFor(Boolean(errors?.transactionReference))} text-sm font-mono text-[#F5F7F6] placeholder:font-sans placeholder:text-[#5C646D] focus:outline-none disabled:opacity-60`}
        />
        {errors?.transactionReference ? (
          <p
            className="text-[11px] text-rose-400"
            data-testid={testIds?.refError}
          >
            {errors.transactionReference}
          </p>
        ) : (
          transactionReferenceHelperText && (
            <p className="text-[10px] text-[#68717A]">
              {transactionReferenceHelperText}
            </p>
          )
        )}
      </div>

      {/* Notes */}
      <div className="space-y-1.5">
        <label htmlFor={`${idPrefix}-notes`} className={labelClass}>
          Notes <span className="text-[#6E7780]">(optional)</span>
        </label>
        <textarea
          id={`${idPrefix}-notes`}
          data-testid={testIds?.notesInput}
          rows={2}
          maxLength={500}
          disabled={disabled}
          value={notes}
          onChange={(e) => onNotesChange(e.target.value)}
          placeholder={notesPlaceholder}
          className={`w-full px-3.5 py-2.5 rounded-xl bg-[#0B0D0F] border ${borderFor(Boolean(errors?.notes))} text-sm text-[#F5F7F6] placeholder:text-[#5C646D] focus:outline-none resize-none disabled:opacity-60`}
        />
        {errors?.notes && (
          <p className="text-[11px] text-rose-400">{errors.notes}</p>
        )}
      </div>
    </div>
  );
}
