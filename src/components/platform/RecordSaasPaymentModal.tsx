import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CreditCard,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  BillingInterval,
  SaaSPlanDefinition,
  SaasPaymentMethod,
} from '../../types/saas';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { formatBillingIntervalLabel } from '../../services/calculations/saasBillingCalculations';
import { getPlanPriceMinor } from '../../services/entitlements/entitlementService';
import { apiFetch, ApiError } from '../../utils/apiClient';
import {
  SAAS_PAYMENT_METHOD_OPTIONS,
  SaasPaymentFormFields,
} from './SaasPaymentFormFields';

export interface RecordSaasPaymentTarget {
  gymId: string;
  gymCode?: string;
  gymName: string;
  planId?: string | null;
  planName: string;
  billingInterval: BillingInterval | null;
  outstandingMinor: number;
  amountDueMinor: number;
  openInvoiceId: string | null;
  openInvoiceDueDateIso: string | null;
  hasPartialOpenInvoice?: boolean;
  trialEndDateIso?: string | null;
  nextBillingDateIso: string | null;
  subscriptionPriceMinor: number | null;
  isTrial?: boolean;
  isTrialExpired?: boolean;
}

interface RecordSaasPaymentModalProps {
  target: RecordSaasPaymentTarget;
  plans?: SaaSPlanDefinition[];
  defaultDateIso: string;
  onClose: () => void;
  onSuccess: (summaryMessage: string) => Promise<void> | void;
}



function createIdempotencyKey(gymId: string): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `saas-pay-${gymId}-${crypto.randomUUID()}`;
  }
  return `saas-pay-${gymId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function RecordSaasPaymentModal({
  target,
  plans = [],
  defaultDateIso,
  onClose,
  onSuccess,
}: RecordSaasPaymentModalProps) {
  const activePlans = useMemo(
    () => plans.filter((p) => p.isActive),
    [plans]
  );

  const initialPlanId = useMemo(() => {
    if (target.planId && activePlans.some((p) => p.id === target.planId)) {
      return target.planId;
    }
    const lowerName = target.planName.toLowerCase();
    const byName = activePlans.find((p) =>
      lowerName.includes(p.name.toLowerCase())
    );
    return byName?.id ?? activePlans[0]?.id ?? '';
  }, [activePlans, target.planId, target.planName]);

  const initialInterval: 'MONTHLY' | 'YEARLY' =
    target.billingInterval === 'YEARLY' ? 'YEARLY' : 'MONTHLY';

  const [selectedPlanId, setSelectedPlanId] = useState<string>(initialPlanId);
  const [selectedTenure, setSelectedTenure] =
    useState<'MONTHLY' | 'YEARLY'>(initialInterval);

  const selectedPlan = useMemo(
    () => activePlans.find((p) => p.id === selectedPlanId) ?? null,
    [activePlans, selectedPlanId]
  );

  const planOrTenureChanged = Boolean(
    activePlans.length > 0 &&
      (selectedPlanId !== initialPlanId || selectedTenure !== initialInterval)
  );

  const authoritativePlanPriceMinor = useMemo(() => {
    if (!selectedPlan) {
      return target.subscriptionPriceMinor ?? 0;
    }
    return getPlanPriceMinor(selectedPlan, selectedTenure, null);
  }, [selectedPlan, selectedTenure, target.subscriptionPriceMinor]);

  const effectiveChargeMinor = useMemo(() => {
    if (planOrTenureChanged && authoritativePlanPriceMinor > 0) {
      return authoritativePlanPriceMinor;
    }
    if (target.outstandingMinor > 0) {
      return target.outstandingMinor;
    }
    if (authoritativePlanPriceMinor > 0) {
      return authoritativePlanPriceMinor;
    }
    return target.amountDueMinor > 0
      ? target.amountDueMinor
      : (target.subscriptionPriceMinor ?? 0);
  }, [
    authoritativePlanPriceMinor,
    planOrTenureChanged,
    target.amountDueMinor,
    target.outstandingMinor,
    target.subscriptionPriceMinor,
  ]);

  const initialRupees =
    effectiveChargeMinor > 0
      ? String(Number((effectiveChargeMinor / 100).toFixed(2)))
      : '';

  const [amountInr, setAmountInr] = useState(initialRupees);
  const [paymentMethod, setPaymentMethod] = useState<SaasPaymentMethod>('UPI');
  const [paymentDateIso, setPaymentDateIso] = useState(defaultDateIso);
  const [transactionReference, setTransactionReference] = useState('');
  const [notes, setNotes] = useState('');
  const [showConfirmStep, setShowConfirmStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitInFlightRef = useRef(false);

  const handlePlanOrTenureChange = (
    nextPlanId: string,
    nextTenure: 'MONTHLY' | 'YEARLY'
  ) => {
    setSelectedPlanId(nextPlanId);
    setSelectedTenure(nextTenure);
    setError(null);
    const matched = activePlans.find((p) => p.id === nextPlanId) ?? null;
    if (matched) {
      const nextPriceMinor = getPlanPriceMinor(matched, nextTenure, null);
      if (nextPriceMinor > 0) {
        setAmountInr(String(Number((nextPriceMinor / 100).toFixed(2))));
      } else {
        setAmountInr('');
      }
    }
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        if (showConfirmStep) {
          setShowConfirmStep(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [submitting, showConfirmStep, onClose]);

  const idempotencyKey = useMemo(
    () => createIdempotencyKey(target.gymId),
    [target.gymId]
  );

  const parsedAmountMinor = useMemo(() => {
    const num = Number(amountInr);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num * 100);
  }, [amountInr]);

  const maxAllowedBalanceMinor = useMemo(() => {
    if (planOrTenureChanged) {
      return authoritativePlanPriceMinor > 0 ? authoritativePlanPriceMinor : 0;
    }
    return target.outstandingMinor;
  }, [authoritativePlanPriceMinor, planOrTenureChanged, target.outstandingMinor]);

  const billingPeriodLabel = useMemo(() => {
    const dueIso =
      target.openInvoiceDueDateIso ??
      target.trialEndDateIso ??
      target.nextBillingDateIso;
    const formattedDue = dueIso ? formatDisplayDate(dueIso) : null;
    if (target.openInvoiceId) {
      return formattedDue
        ? `Invoice ${target.openInvoiceId.toUpperCase()} · Due ${formattedDue}`
        : `Invoice ${target.openInvoiceId.toUpperCase()}`;
    }
    if (target.isTrialExpired) {
      return formattedDue
        ? `Free trial ended ${formattedDue}`
        : 'Expired free trial';
    }
    if (target.isTrial) {
      return formattedDue
        ? `Free trial ends ${formattedDue}`
        : 'Active free trial';
    }
    return formattedDue
      ? `Renewal due ${formattedDue}`
      : 'Upcoming billing cycle';
  }, [
    target.openInvoiceId,
    target.openInvoiceDueDateIso,
    target.trialEndDateIso,
    target.nextBillingDateIso,
    target.isTrial,
    target.isTrialExpired,
  ]);

  const settlementPreview = useMemo(() => {
    if (maxAllowedBalanceMinor <= 0 || parsedAmountMinor <= 0) return null;
    if (parsedAmountMinor > maxAllowedBalanceMinor) {
      return {
        tone: 'error' as const,
        text: `Amount exceeds expected balance by ${formatCurrencyMinor(parsedAmountMinor - maxAllowedBalanceMinor, 'INR')}.`,
      };
    }
    const remaining = maxAllowedBalanceMinor - parsedAmountMinor;
    if (remaining === 0) {
      return {
        tone: 'settled' as const,
        text: 'This payment fully settles the subscription invoice (₹0 remaining).',
      };
    }
    return {
      tone: 'partial' as const,
      text: `Partial payment — ${formatCurrencyMinor(remaining, 'INR')} will remain outstanding.`,
    };
  }, [maxAllowedBalanceMinor, parsedAmountMinor]);

  const validateInputs = (): boolean => {
    setError(null);
    if (!Number.isFinite(parsedAmountMinor) || parsedAmountMinor < 100) {
      setError('Enter a valid payment amount of at least ₹1.');
      return false;
    }
    if (maxAllowedBalanceMinor > 0 && parsedAmountMinor > maxAllowedBalanceMinor) {
      setError(
        `Payment amount cannot exceed the open balance of ${formatCurrencyMinor(maxAllowedBalanceMinor, 'INR')}.`
      );
      return false;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDateIso)) {
      setError('Please select a valid payment date.');
      return false;
    }
    return true;
  };

  const handleReviewSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (submitting || submitInFlightRef.current) return;
    if (!validateInputs()) return;
    setShowConfirmStep(true);
  };

  const handleConfirmRecordPayment = async () => {
    if (submitting || submitInFlightRef.current) return;
    if (!validateInputs()) {
      setShowConfirmStep(false);
      return;
    }

    submitInFlightRef.current = true;
    setSubmitting(true);
    try {
      const response = await apiFetch<{
        payment: { id: string; amountMinor: number };
        invoice: { id: string; status: string };
        outstandingMinor: number;
        autoReactivated?: boolean;
      }>(`/api/platform/gyms/${target.gymId}/payments`, {
        method: 'POST',
        body: {
          amountMinor: parsedAmountMinor,
          paymentMethod,
          paymentDateIso,
          transactionReference: transactionReference.trim(),
          notes: notes.trim(),
          invoiceId: target.openInvoiceId,
          idempotencyKey,
          verificationStatus: 'VERIFIED',
          planId: selectedPlanId || undefined,
          billingInterval: selectedTenure,
        },
      });

      const statusText =
        response.outstandingMinor === 0
          ? response.autoReactivated
            ? target.isTrial || target.isTrialExpired
              ? 'Payment verified and tenant converted from Trial to Active.'
              : 'Invoice fully settled (₹0 outstanding) and tenant access restored to Active.'
            : 'Invoice fully settled (₹0 outstanding).'
          : `${formatCurrencyMinor(response.outstandingMinor, 'INR')} remaining outstanding.`;

      await onSuccess(
        `Recorded ${formatCurrencyMinor(response.payment.amountMinor, 'INR')} SaaS payment for ${target.gymName}. ${statusText}`
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to record payment right now. Please try again.'
      );
      setShowConfirmStep(false);
    } finally {
      submitInFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const canChangePlanSelection =
    activePlans.length > 0 && !target.hasPartialOpenInvoice;

  const selectedMethodLabel =
    SAAS_PAYMENT_METHOD_OPTIONS.find((opt) => opt.value === paymentMethod)?.label ??
    paymentMethod;

  const displayGymId = target.gymCode || target.gymId;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-saas-payment-title"
      data-testid="record-payment-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-5 shadow-[0_24px_60px_rgba(0,0,0,0.55)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
              <CreditCard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Platform SaaS Billing</span>
            </div>
            <h2
              id="record-saas-payment-title"
              className="text-lg font-bold text-[#F5F7F6] mt-1"
            >
              {showConfirmStep ? 'Confirm Payment Details' : 'Record SaaS Payment'}
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close record payment modal"
            data-testid="close-record-payment-modal"
            className="p-2 rounded-xl text-[#8C949C] hover:text-[#F5F7F6] hover:bg-[#1B2026] disabled:opacity-50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tenant & Billing Summary */}
        <div className="rounded-2xl bg-[#0D1013] border border-[#1E242A] p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wider text-[#7E8790]">
                Gym Tenant
              </p>
              <p
                data-testid="record-payment-gym-name"
                className="text-sm font-semibold text-[#F5F7F6] truncate mt-0.5"
              >
                {target.gymName}
              </p>
              <p
                data-testid="record-payment-gym-id"
                className="text-[11px] font-mono text-emerald-400/90 mt-0.5"
              >
                {displayGymId}
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[11px] uppercase tracking-wider text-[#7E8790]">
                Amount Due
              </p>
              <p
                data-testid="record-payment-amount-due"
                className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
                  effectiveChargeMinor > 0 ? 'text-amber-400' : 'text-emerald-400'
                }`}
              >
                {effectiveChargeMinor > 0
                  ? formatCurrencyMinor(effectiveChargeMinor, 'INR')
                  : 'Custom'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-2 pt-3 border-t border-[#1A2026] text-xs">
            <div className="min-w-0">
              <p className="text-[11px] text-[#7E8790]">Billing Period</p>
              <p
                data-testid="record-payment-billing-period"
                className="font-medium text-[#D6DCE2] mt-0.5"
              >
                {billingPeriodLabel}
              </p>
            </div>
            <div className="min-w-0 text-right">
              <p className="text-[11px] text-[#7E8790]">Current Balance</p>
              <p
                data-testid="record-payment-outstanding"
                className={`font-mono tabular-nums font-semibold mt-0.5 ${
                  target.outstandingMinor > 0
                    ? 'text-amber-300'
                    : 'text-emerald-400'
                }`}
              >
                {formatCurrencyMinor(target.outstandingMinor, 'INR')}
              </p>
            </div>
          </div>
        </div>

        {showConfirmStep ? (
          <div className="space-y-4" data-testid="record-payment-confirm-step">
            <div className="rounded-2xl bg-[#0D1013] border border-emerald-500/30 p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8C949C]">Plan &amp; Billing Tenure</span>
                <span className="font-semibold text-[#F5F7F6]">
                  {selectedPlan?.name ?? target.planName} ·{' '}
                  {formatBillingIntervalLabel(selectedTenure)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8C949C]">Verified Amount</span>
                <span className="font-mono font-bold text-sm text-emerald-400 tabular-nums">
                  {formatCurrencyMinor(parsedAmountMinor, 'INR')}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8C949C]">Payment Method</span>
                <span className="font-medium text-[#E5EAE8]">
                  {selectedMethodLabel}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8C949C]">Payment Date</span>
                <span className="font-medium text-[#E5EAE8]">
                  {formatDisplayDate(paymentDateIso)}
                </span>
              </div>
              {transactionReference.trim() && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8C949C]">Transaction Reference</span>
                  <span className="font-mono text-[#E5EAE8] truncate max-w-[60%]">
                    {transactionReference.trim()}
                  </span>
                </div>
              )}
              {notes.trim() && (
                <div className="pt-2 border-t border-[#1A2026]">
                  <p className="text-[#8C949C] mb-0.5">Notes</p>
                  <p className="text-[#D6DCE2] whitespace-pre-wrap break-words">
                    {notes.trim()}
                  </p>
                </div>
              )}
            </div>

            <div className="rounded-xl bg-emerald-500/8 border border-emerald-500/25 px-3.5 py-2.5 text-xs text-emerald-200/95 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Confirming records this as a verified payment, updates the invoice balance, and activates or restores the gym subscription immediately if settled.
              </span>
            </div>

            {error && (
              <div
                role="alert"
                data-testid="record-payment-error"
                className="flex items-start gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5"
              >
                <AlertCircle
                  className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{error}</span>
              </div>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowConfirmStep(false)}
                data-testid="back-to-edit-payment-button"
                className="flex-1 min-h-[46px] rounded-2xl bg-[#181C20] hover:bg-[#21272D] disabled:opacity-50 text-xs font-semibold text-[#D6DCE2] transition-colors cursor-pointer"
              >
                Back to Edit
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmRecordPayment()}
                data-testid="confirm-record-payment-button"
                className="flex-1 min-h-[46px] px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2
                      className="w-4 h-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Recording...</span>
                  </>
                ) : (
                  <span>Confirm &amp; Record Payment</span>
                )}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleReviewSubmit} className="space-y-4">
            {/* Subscription Plan & Billing Tenure Selection (Authoritative Backend Pricing) */}
            {activePlans.length > 0 && (
              <div className="rounded-2xl bg-[#0D1013] border border-[#1E242A] p-3.5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="saas-payment-plan"
                      className="text-xs font-medium text-[#A9B2BA]"
                    >
                      Subscription Plan *
                    </label>
                    <select
                      id="saas-payment-plan"
                      data-testid="record-payment-plan-select"
                      disabled={!canChangePlanSelection}
                      value={selectedPlanId}
                      onChange={(e) =>
                        handlePlanOrTenureChange(e.target.value, selectedTenure)
                      }
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6] disabled:opacity-60 focus:outline-none focus:border-emerald-500"
                    >
                      {activePlans.map((plan) => {
                        const pMinor = getPlanPriceMinor(
                          plan,
                          selectedTenure,
                          null
                        );
                        return (
                          <option key={plan.id} value={plan.id}>
                            {plan.name}{' '}
                            {plan.isCustomEnterprise && pMinor === 0
                              ? '(Custom)'
                              : `(${formatCurrencyMinor(pMinor, 'INR')}/${selectedTenure === 'YEARLY' ? 'yr' : 'mo'})`}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-[#A9B2BA] block">
                      Billing Tenure *
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['MONTHLY', 'YEARLY'] as const).map((tenure) => (
                        <button
                          key={tenure}
                          type="button"
                          disabled={!canChangePlanSelection}
                          data-testid={`record-payment-tenure-${tenure.toLowerCase()}`}
                          onClick={() =>
                            handlePlanOrTenureChange(selectedPlanId, tenure)
                          }
                          className={`min-h-[42px] px-2.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                            selectedTenure === tenure
                              ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                              : 'bg-[#0B0D0F] border-[#242A2F] text-[#9AA3AC] hover:text-[#F5F7F6]'
                          }`}
                        >
                          {formatBillingIntervalLabel(tenure)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs pt-2 border-t border-[#1A2026]">
                  <span className="text-[#8C949C]">Configured Plan Price</span>
                  <span
                    data-testid="record-payment-authoritative-price"
                    className="font-mono font-semibold text-[#F5F7F6]"
                  >
                    {selectedPlan?.isCustomEnterprise &&
                    authoritativePlanPriceMinor === 0
                      ? 'Custom (Enter agreed amount)'
                      : `${formatCurrencyMinor(authoritativePlanPriceMinor, 'INR')} / ${selectedTenure === 'YEARLY' ? 'Annual' : 'Monthly'}`}
                  </span>
                </div>

                <p className="text-[11px] text-[#7E8790] flex items-start gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    {target.hasPartialOpenInvoice
                      ? 'Plan switching is locked while a partially paid invoice is open.'
                      : 'Record verified funds received from the gym owner to settle and activate the plan.'}
                  </span>
                </p>
              </div>
            )}

            <SaasPaymentFormFields
              idPrefix="saas-payment"
              amountInr={amountInr}
              onAmountInrChange={(value) => {
                setAmountInr(value);
                if (error) setError(null);
              }}
              fullAmountDueMinor={effectiveChargeMinor}
              fullAmountDueLabel="Use full amount due"
              settlementPreview={settlementPreview}
              paymentMethod={paymentMethod}
              onPaymentMethodChange={setPaymentMethod}
              paymentDateIso={paymentDateIso}
              onPaymentDateIsoChange={setPaymentDateIso}
              transactionReference={transactionReference}
              onTransactionReferenceChange={setTransactionReference}
              requireTransactionReference={false}
              notes={notes}
              onNotesChange={setNotes}
              disabled={submitting}
              testIds={{
                amountInput: 'record-payment-amount-input',
                methodSelect: 'record-payment-method-select',
                dateInput: 'record-payment-date-input',
                dateFormatted: 'record-payment-date-formatted',
                refInput: 'record-payment-ref-input',
                notesInput: 'record-payment-notes-input',
              }}
            />

            {error && (
              <div
                role="alert"
                data-testid="record-payment-error"
                className="flex items-start gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5"
              >
                <AlertCircle
                  className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{error}</span>
              </div>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                data-testid="cancel-record-payment-button"
                className="flex-1 min-h-[46px] rounded-2xl bg-[#181C20] hover:bg-[#21272D] disabled:opacity-50 text-xs font-semibold text-[#D6DCE2] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                data-testid="review-record-payment-button"
                className="flex-1 min-h-[46px] px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>Review &amp; Confirm</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
