import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Eye,
  Layers,
  Loader2,
  MessageSquare,
  Minus,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  BillingInterval,
  SaaSPlanDefinition,
  SaasPaymentMethod,
} from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import {
  DEFAULT_GYM_TIMEZONE,
  formatDisplayDate,
  getGymLocalDateIso,
} from '../../services/calculations/dateCalculations';
import {
  formatBillingIntervalLabel,
  formatSaasPaymentMethodLabel,
  type SaasPlanChangeQuote,
} from '../../services/calculations/saasBillingCalculations';
import { ENTITLEMENT_FEATURE_METADATA } from '../../services/entitlements/entitlementService';
import { formatGymCityState } from '../../utils/tenantValidation';
import {
  buildWhatsAppUrlForMessage,
  normalizePhoneForWhatsApp,
} from '../../utils/saasBillingExportAndShare';

export interface AssignableGymOption {
  id: string;
  gymCode?: string;
  name: string;
  city?: string;
  state?: string;
  status: string;
  planId?: string | null;
  planName: string;
  billingInterval?: BillingInterval | null;
}

export interface PlanAssignmentSuccessInfo {
  gymId: string;
  gymCode?: string;
  gymName: string;
  ownerName?: string;
  ownerPhone?: string;
  previousPlanName?: string;
  planName: string;
  billingInterval: BillingInterval;
  priceMinor: number;
  changeType?: SaasPlanChangeQuote['changeType'];
  effectiveDateIso?: string;
  newPeriodEndDateIso?: string;
  amountPaidMinor?: number;
  paymentMethod?: string | null;
  transactionReference?: string | null;
}

interface AssignGymPlanModalProps {
  open: boolean;
  gyms: AssignableGymOption[];
  plans: SaaSPlanDefinition[];
  initialGymId?: string | null;
  onClose: () => void;
  onAssigned: (info: PlanAssignmentSuccessInfo) => void | Promise<void>;
}

interface PlanPreviewResponse {
  ok: true;
  gymId: string;
  gymCode: string;
  gymName: string;
  gymStatus: string;
  ownerName: string;
  ownerPhone: string;
  quote: SaasPlanChangeQuote;
}

const PAYMENT_METHOD_OPTIONS: Array<{
  value: SaasPaymentMethod;
  label: string;
}> = [
  { value: 'UPI', label: 'UPI' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
  { value: 'CASH', label: 'Cash' },
  { value: 'CARD', label: 'Card' },
  { value: 'OTHER', label: 'Other' },
];

function createPlanChangeIdempotencyKey(gymId: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `plan-change-${gymId}-${crypto.randomUUID()}`;
  }
  return `plan-change-${gymId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function AssignGymPlanModal({
  open,
  gyms,
  plans,
  initialGymId,
  onClose,
  onAssigned,
}: AssignGymPlanModalProps) {
  const activePlans = useMemo(() => plans.filter((p) => p.isActive), [plans]);
  const assignableGyms = useMemo(
    () => gyms.filter((g) => g.status !== 'CANCELLED'),
    [gyms]
  );

  const todayIso = useMemo(
    () => getGymLocalDateIso(new Date(), DEFAULT_GYM_TIMEZONE),
    []
  );

  const [selectedGymId, setSelectedGymId] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [billingInterval, setBillingInterval] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [customMaxMembers, setCustomMaxMembers] = useState('');
  const [customMaxStaff, setCustomMaxStaff] = useState('');
  const [customPriceInr, setCustomPriceInr] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<SaasPaymentMethod>('UPI');
  const [transactionReference, setTransactionReference] = useState('');
  const [paymentDateIso, setPaymentDateIso] = useState(todayIso);
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [preview, setPreview] = useState<PlanPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [showConfirmStep, setShowConfirmStep] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const inFlightRef = useRef(false);
  const previewSeqRef = useRef(0);
  const idempotencyKeyRef = useRef('');

  const clearForm = () => {
    setSelectedGymId('');
    setSelectedPlanId('');
    setBillingInterval('MONTHLY');
    setCustomMaxMembers('');
    setCustomMaxStaff('');
    setCustomPriceInr('');
    setPaymentMethod('UPI');
    setTransactionReference('');
    setPaymentDateIso(todayIso);
    setReason('');
    setNotes('');
    setPreview(null);
    setShowConfirmStep(false);
    setError(null);
  };

  useEffect(() => {
    if (!open) return;
    const targetGym =
      (initialGymId
        ? assignableGyms.find((g) => g.id === initialGymId)
        : assignableGyms[0]) ?? assignableGyms[0];
    setSelectedGymId(targetGym?.id ?? '');

    const matchedPlan =
      (targetGym?.planId
        ? activePlans.find((p) => p.id === targetGym.planId)
        : null) ??
      activePlans.find((p) => p.code === 'GROWTH') ??
      activePlans[0];
    setSelectedPlanId(matchedPlan?.id ?? '');
    setBillingInterval(
      targetGym?.billingInterval === 'YEARLY' ? 'YEARLY' : 'MONTHLY'
    );
    setCustomMaxMembers('');
    setCustomMaxStaff('');
    setCustomPriceInr('');
    setPaymentMethod('UPI');
    setTransactionReference('');
    setPaymentDateIso(todayIso);
    setReason('');
    setNotes('');
    setPreview(null);
    setShowConfirmStep(false);
    setError(null);
    setSubmitting(false);
    inFlightRef.current = false;
    idempotencyKeyRef.current = createPlanChangeIdempotencyKey(targetGym?.id ?? 'gym');
  }, [open, initialGymId, assignableGyms, activePlans, todayIso]);

  const selectedGym = useMemo(
    () => assignableGyms.find((g) => g.id === selectedGymId) ?? null,
    [assignableGyms, selectedGymId]
  );
  const selectedPlan = useMemo(
    () => activePlans.find((p) => p.id === selectedPlanId) ?? null,
    [activePlans, selectedPlanId]
  );
  const includedFeatures = useMemo(() => {
    if (!selectedPlan) return [];
    return ENTITLEMENT_FEATURE_METADATA.filter((meta) =>
      Boolean(selectedPlan.features[meta.key])
    );
  }, [selectedPlan]);

  const buildOverridePayload = () => {
    if (!selectedPlan?.isCustomEnterprise) return null;
    const override = {
      ...(customMaxMembers.trim()
        ? { maxActiveMembers: Math.max(1, Math.round(Number(customMaxMembers))) }
        : {}),
      ...(customMaxStaff.trim()
        ? { maxStaff: Math.max(0, Math.round(Number(customMaxStaff))) }
        : {}),
      ...(customPriceInr.trim()
        ? billingInterval === 'YEARLY'
          ? { customAnnualPriceMinor: Math.round(Number(customPriceInr) * 100) }
          : { customMonthlyPriceMinor: Math.round(Number(customPriceInr) * 100) }
        : {}),
    };
    return Object.keys(override).length > 0 ? override : null;
  };

  // Fetch authoritative server-side plan change quote whenever selection changes
  useEffect(() => {
    if (!open || !selectedGymId || !selectedPlanId || !selectedPlan) {
      setPreview(null);
      return;
    }

    const seq = ++previewSeqRef.current;
    setLoadingPreview(true);

    const timer = window.setTimeout(() => {
      const overridePayload = buildOverridePayload();
      void apiFetch<PlanPreviewResponse>(
        `/api/platform/gyms/${selectedGymId}/plan/preview`,
        {
          method: 'POST',
          body: {
            planId: selectedPlanId,
            billingInterval,
            override: overridePayload,
          },
        }
      )
        .then((res) => {
          if (previewSeqRef.current !== seq) return;
          setPreview(res);
        })
        .catch(() => {
          if (previewSeqRef.current !== seq) return;
          setPreview(null);
        })
        .finally(() => {
          if (previewSeqRef.current === seq) {
            setLoadingPreview(false);
          }
        });
    }, 120);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    selectedGymId,
    selectedPlanId,
    billingInterval,
    customPriceInr,
    customMaxMembers,
    customMaxStaff,
  ]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        if (showConfirmStep) {
          setShowConfirmStep(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, submitting, showConfirmStep, onClose]);

  if (!open) return null;

  const quote = preview?.quote ?? null;

  const handleGymSelect = (nextGymId: string) => {
    setSelectedGymId(nextGymId);
    const gym = assignableGyms.find((g) => g.id === nextGymId);
    if (gym?.planId && activePlans.some((p) => p.id === gym.planId)) {
      setSelectedPlanId(gym.planId);
    }
    if (gym?.billingInterval === 'YEARLY' || gym?.billingInterval === 'MONTHLY') {
      setBillingInterval(gym.billingInterval);
    }
    setShowConfirmStep(false);
    setError(null);
    idempotencyKeyRef.current = createPlanChangeIdempotencyKey(nextGymId);
  };

  const validateBeforeConfirm = (): boolean => {
    setError(null);
    if (!selectedGymId) {
      setError('Please select a gym tenant.');
      return false;
    }
    if (!selectedPlanId || !selectedPlan) {
      setError('Please select a valid subscription plan.');
      return false;
    }
    if (selectedPlan.isCustomEnterprise && customPriceInr.trim() !== '') {
      const parsed = Math.round((Number(customPriceInr) || 0) * 100);
      if (parsed < 10_000) {
        setError('Custom Enterprise price must be at least ₹100.');
        return false;
      }
    }
    if (quote?.requiresPaymentVerification) {
      const txRef = transactionReference.trim();
      if (txRef.length < 3) {
        setError(
          `Upgrading an active subscription requires a verified payment reference (at least 3 characters) for ${formatCurrencyMinor(quote.amountPayableMinor, 'INR')}.`
        );
        return false;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDateIso)) {
        setError('Please select a valid payment date.');
        return false;
      }
    }
    return true;
  };

  const handleReviewSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || submitting) return;
    if (!validateBeforeConfirm()) return;
    setShowConfirmStep(true);
  };

  const handleConfirmAssign = async () => {
    if (inFlightRef.current || submitting || !selectedPlan) return;
    if (!validateBeforeConfirm()) {
      setShowConfirmStep(false);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      const overridePayload = buildOverridePayload();
      const res = await apiFetch<{
        ok: boolean;
        subscription: {
          planName: string;
          billingInterval: BillingInterval;
          priceMinor: number;
          endDateIso?: string;
        };
        gymName?: string;
        gymCode?: string;
        ownerName?: string;
        ownerPhone?: string;
        planName?: string;
        billingInterval?: BillingInterval;
        quote?: SaasPlanChangeQuote;
        payment?: {
          amountMinor: number;
          paymentMethod: string;
          transactionReference?: string;
        } | null;
      }>(`/api/platform/gyms/${selectedGymId}/plan`, {
        method: 'PATCH',
        body: {
          planId: selectedPlanId,
          billingInterval,
          override: overridePayload,
          reason: reason.trim() || undefined,
          ...(quote?.requiresPaymentVerification
            ? {
                paymentMethod,
                transactionReference: transactionReference.trim(),
                paymentDateIso,
                notes: notes.trim() || undefined,
                amountMinor: quote.amountPayableMinor,
                idempotencyKey:
                  idempotencyKeyRef.current ||
                  createPlanChangeIdempotencyKey(selectedGymId),
              }
            : {}),
        },
      });

      const resolvedQuote = res.quote ?? quote;
      const confirmedInfo: PlanAssignmentSuccessInfo = {
        gymId: selectedGymId,
        gymCode: res.gymCode ?? preview?.gymCode ?? selectedGym?.gymCode,
        gymName: res.gymName ?? selectedGym?.name ?? selectedGymId,
        ownerName: res.ownerName ?? preview?.ownerName,
        ownerPhone: res.ownerPhone ?? preview?.ownerPhone,
        previousPlanName:
          resolvedQuote?.currentPlanName ?? selectedGym?.planName,
        planName: res.planName ?? selectedPlan.name,
        billingInterval: res.billingInterval ?? res.subscription.billingInterval,
        priceMinor: res.subscription.priceMinor,
        changeType: resolvedQuote?.changeType,
        effectiveDateIso: resolvedQuote?.effectiveDateIso ?? todayIso,
        newPeriodEndDateIso:
          resolvedQuote?.newPeriodEndDateIso ?? res.subscription.endDateIso,
        amountPaidMinor: res.payment?.amountMinor ?? 0,
        paymentMethod: res.payment?.paymentMethod ?? null,
        transactionReference: res.payment?.transactionReference ?? null,
      };

      clearForm();
      onClose();
      await onAssigned(confirmedInfo);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to assign subscription plan. Please try again.'
      );
      setShowConfirmStep(false);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const priceDisplay = selectedPlan
    ? selectedPlan.isCustomEnterprise
      ? customPriceInr.trim()
        ? formatCurrencyMinor(Math.round((Number(customPriceInr) || 0) * 100))
        : 'Custom Pricing'
      : formatCurrencyMinor(
          billingInterval === 'YEARLY'
            ? selectedPlan.annualPriceMinor
            : selectedPlan.monthlyPriceMinor
        )
    : '—';

  const displayGymCode = preview?.gymCode ?? selectedGym?.gymCode ?? selectedGymId;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="assign-plan-modal-title"
      data-testid="assign-gym-plan-modal"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#111315] border border-[#222830] shadow-2xl my-auto max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1E2328] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h3
                id="assign-plan-modal-title"
                className="text-base font-bold text-[#F5F7F6] truncate"
              >
                {showConfirmStep
                  ? 'Confirm Subscription Plan Change'
                  : 'Assign or Change Subscription Plan'}
              </h3>
              <p className="text-[11px] text-[#7E8790] truncate">
                {showConfirmStep
                  ? 'Review plan pricing, payment details, and feature changes before confirming.'
                  : 'Upgrade, downgrade, or assign a plan for this gym without affecting other tenants.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close Assign Plan modal"
            className="w-8 h-8 rounded-lg hover:bg-[#1A1E23] text-[#7E8790] hover:text-[#F5F7F6] flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-4">
          {error && (
            <div
              role="alert"
              data-testid="assign-plan-error"
              className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          {showConfirmStep && selectedPlan ? (
            <div className="space-y-4" data-testid="assign-plan-confirm-step">
              <div className="rounded-xl bg-[#0D1013] border border-emerald-500/30 p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8C949C]">Gym Tenant</span>
                  <span className="font-semibold text-[#F5F7F6] text-right">
                    {selectedGym?.name ?? selectedGymId}{' '}
                    <span className="font-mono text-emerald-400/90">
                      ({displayGymCode})
                    </span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8C949C]">Current Plan</span>
                  <span className="font-medium text-[#CFD5DB]">
                    {quote?.currentPlanName ?? selectedGym?.planName ?? 'None'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8C949C]">New Plan</span>
                  <span className="font-bold text-emerald-400">
                    {selectedPlan.name} ({formatBillingIntervalLabel(billingInterval)})
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8C949C]">Effective Date</span>
                  <span className="font-medium text-[#E5EAE8]">
                    {formatDisplayDate(quote?.effectiveDateIso ?? todayIso)}
                  </span>
                </div>
                {quote?.newPeriodEndDateIso && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8C949C]">Current Cycle End</span>
                    <span className="font-medium text-[#E5EAE8]">
                      {formatDisplayDate(quote.newPeriodEndDateIso)}
                    </span>
                  </div>
                )}
                <div className="pt-2 border-t border-[#1A2026] flex items-center justify-between gap-2">
                  <span className="text-[#8C949C]">
                    {quote?.requiresPaymentVerification
                      ? 'Verified Upgrade Payment'
                      : 'Immediate Charge / Refund'}
                  </span>
                  <span
                    className={`font-mono font-bold text-sm ${
                      quote?.requiresPaymentVerification
                        ? 'text-emerald-400'
                        : 'text-[#E5EAE8]'
                    }`}
                  >
                    {quote?.requiresPaymentVerification
                      ? formatCurrencyMinor(quote.amountPayableMinor, 'INR')
                      : '₹0'}
                  </span>
                </div>
                {quote?.requiresPaymentVerification && (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#8C949C]">Method &amp; Date</span>
                      <span className="text-[#E5EAE8]">
                        {formatSaasPaymentMethodLabel(paymentMethod)} ·{' '}
                        {formatDisplayDate(paymentDateIso)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#8C949C]">Transaction Reference</span>
                      <span className="font-mono text-[#E5EAE8]">
                        {transactionReference.trim()}
                      </span>
                    </div>
                  </>
                )}
              </div>

              {quote && (quote.addedFeatures.length > 0 || quote.removedFeatures.length > 0) && (
                <div className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-3.5 space-y-2 text-xs">
                  <p className="font-semibold text-[#E5EAE8]">Entitlement Changes</p>
                  {quote.addedFeatures.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {quote.addedFeatures.map((f) => (
                        <span
                          key={f.key}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/30 text-[11px] text-emerald-300"
                        >
                          <Check className="w-3 h-3 shrink-0" />
                          {f.label}
                        </span>
                      ))}
                    </div>
                  )}
                  {quote.removedFeatures.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {quote.removedFeatures.map((f) => (
                        <span
                          key={f.key}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/12 border border-amber-500/30 text-[11px] text-amber-300"
                        >
                          <Minus className="w-3 h-3 shrink-0" />
                          {f.label} (gated)
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {quote && (
                <div className="rounded-xl bg-[#0D1013] border border-[#1E2328] px-3.5 py-2.5 text-[11px] text-[#A9B2BA] flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{quote.financialTreatmentNote}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#1E2328]">
                <button
                  type="button"
                  onClick={() => setShowConfirmStep(false)}
                  disabled={submitting}
                  data-testid="assign-plan-back-btn"
                  className="min-h-[40px] px-4 rounded-xl bg-[#181C21] hover:bg-[#222830] text-xs font-semibold text-[#D5DCE2] cursor-pointer disabled:opacity-50"
                >
                  Back to Edit
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleConfirmAssign()}
                  data-testid="confirm-assign-plan-btn"
                  className="min-h-[40px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Applying Plan...</span>
                    </>
                  ) : (
                    <span>
                      {quote?.changeType === 'UPGRADE' && quote.requiresPaymentVerification
                        ? 'Verify Payment & Upgrade Plan'
                        : quote?.changeType === 'DOWNGRADE'
                          ? 'Confirm Immediate Downgrade'
                          : 'Confirm Plan Assignment'}
                    </span>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleReviewSubmit} className="space-y-4">
              {/* Target Gym */}
              <div>
                <label
                  htmlFor="assign-target-gym"
                  className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                >
                  Gym Tenant
                </label>
                <select
                  id="assign-target-gym"
                  value={selectedGymId}
                  onChange={(e) => handleGymSelect(e.target.value)}
                  disabled={Boolean(initialGymId)}
                  data-testid="assign-select-gym"
                  className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-sm text-[#F5F7F6] focus:outline-none focus:border-emerald-500/60 disabled:opacity-80"
                >
                  {assignableGyms.length === 0 ? (
                    <option value="">No eligible gyms</option>
                  ) : (
                    assignableGyms.map((g) => {
                      const loc = formatGymCityState(g.city, g.state);
                      return (
                        <option key={g.id} value={g.id}>
                          {g.name}
                          {loc ? ` · ${loc}` : ''} ({g.gymCode || g.id})
                        </option>
                      );
                    })
                  )}
                </select>
              </div>

              {/* Plan & Tenure dropdowns */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="assign-plan-select"
                    className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                  >
                    Subscription Plan
                  </label>
                  <select
                    id="assign-plan-select"
                    value={selectedPlanId}
                    onChange={(e) => {
                      setSelectedPlanId(e.target.value);
                      setError(null);
                    }}
                    data-testid="assign-select-plan"
                    className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-sm text-[#F5F7F6] focus:outline-none focus:border-emerald-500/60"
                  >
                    {activePlans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.isCustomEnterprise
                          ? ' (Custom)'
                          : ` — ${formatCurrencyMinor(
                              billingInterval === 'YEARLY'
                                ? p.annualPriceMinor
                                : p.monthlyPriceMinor
                            )}/${billingInterval === 'YEARLY' ? 'yr' : 'mo'}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="assign-tenure-select"
                    className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                  >
                    Billing Tenure
                  </label>
                  <select
                    id="assign-tenure-select"
                    value={billingInterval}
                    onChange={(e) =>
                      setBillingInterval(
                        e.target.value === 'YEARLY' ? 'YEARLY' : 'MONTHLY'
                      )
                    }
                    data-testid="assign-select-tenure"
                    className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-sm text-[#F5F7F6] focus:outline-none focus:border-emerald-500/60"
                  >
                    <option value="MONTHLY">Monthly</option>
                    <option value="YEARLY">Annual</option>
                  </select>
                </div>
              </div>

              {/* Optional Enterprise overrides */}
              {selectedPlan?.isCustomEnterprise && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[11px] text-[#9BA3AB] mb-1">
                      Custom Fee (INR)
                    </label>
                    <input
                      type="number"
                      min={100}
                      placeholder="Optional"
                      value={customPriceInr}
                      onChange={(e) => setCustomPriceInr(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs font-mono text-[#F5F7F6]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#9BA3AB] mb-1">
                      Member Cap
                    </label>
                    <input
                      type="number"
                      min={1}
                      placeholder="Unlimited"
                      value={customMaxMembers}
                      onChange={(e) => setCustomMaxMembers(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs font-mono text-[#F5F7F6]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#9BA3AB] mb-1">
                      Staff Cap
                    </label>
                    <input
                      type="number"
                      min={0}
                      placeholder="Unlimited"
                      value={customMaxStaff}
                      onChange={(e) => setCustomMaxStaff(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs font-mono text-[#F5F7F6]"
                    />
                  </div>
                </div>
              )}

              {/* Server-Authoritative Upgrade / Downgrade Quote Panel */}
              {loadingPreview ? (
                <div className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-3.5 text-xs text-[#8C949C] flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                  <span>Calculating authoritative plan change quote...</span>
                </div>
              ) : quote ? (
                <div
                  data-testid="assign-plan-quote-card"
                  className={`rounded-xl border p-3.5 space-y-2.5 text-xs ${
                    quote.changeType === 'UPGRADE'
                      ? 'bg-emerald-500/[0.06] border-emerald-500/35'
                      : quote.changeType === 'DOWNGRADE'
                        ? 'bg-amber-500/[0.06] border-amber-500/35'
                        : 'bg-[#0D1013] border-[#1E2328]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 font-bold text-[#F5F7F6]">
                      {quote.changeType === 'UPGRADE' ? (
                        <ArrowUpRight className="w-4 h-4 text-emerald-400" />
                      ) : quote.changeType === 'DOWNGRADE' ? (
                        <ArrowDownRight className="w-4 h-4 text-amber-400" />
                      ) : (
                        <Layers className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                      <span>
                        {quote.changeType === 'UPGRADE'
                          ? 'Plan Upgrade'
                          : quote.changeType === 'DOWNGRADE'
                            ? 'Plan Downgrade'
                            : 'Plan Assignment'}
                      </span>
                    </div>
                    {quote.isActivePaidSubscription && (
                      <span className="text-[11px] font-mono text-[#9BA3AB]">
                        {quote.remainingDays}d left in cycle
                      </span>
                    )}
                  </div>

                  <p className="text-[11px] text-[#CFD5DB] leading-relaxed">
                    {quote.financialTreatmentNote}
                  </p>

                  {quote.requiresPaymentVerification && (
                    <div className="pt-2 border-t border-emerald-500/20 flex items-center justify-between gap-2">
                      <span className="text-[#9BA3AB]">Prorated Payable Now</span>
                      <span
                        data-testid="assign-plan-payable-amount"
                        className="font-mono font-bold text-sm text-emerald-400"
                      >
                        {formatCurrencyMinor(quote.amountPayableMinor, 'INR')}
                      </span>
                    </div>
                  )}

                  {(quote.addedFeatures.length > 0 || quote.removedFeatures.length > 0) && (
                    <div className="pt-2 border-t border-[#1F252B] flex flex-wrap gap-1.5">
                      {quote.addedFeatures.map((f) => (
                        <span
                          key={f.key}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/30 text-[10px] text-emerald-300"
                        >
                          <Check className="w-2.5 h-2.5" />
                          +{f.label}
                        </span>
                      ))}
                      {quote.removedFeatures.map((f) => (
                        <span
                          key={f.key}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/12 border border-amber-500/30 text-[10px] text-amber-300"
                        >
                          <Minus className="w-2.5 h-2.5" />
                          {f.label} gated
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {/* Upgrade Payment Verification Fields (Required for Active Paid Upgrades) */}
              {quote?.requiresPaymentVerification && (
                <div
                  data-testid="assign-plan-upgrade-payment-fields"
                  className="rounded-xl bg-[#0D1013] border border-emerald-500/30 p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5">
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>Upgrade Payment Verification (Required)</span>
                    </span>
                    <span className="text-xs font-mono font-bold text-emerald-400">
                      {formatCurrencyMinor(quote.amountPayableMinor, 'INR')}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="upgrade-payment-method"
                        className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                      >
                        Payment Method *
                      </label>
                      <select
                        id="upgrade-payment-method"
                        data-testid="assign-upgrade-payment-method"
                        value={paymentMethod}
                        onChange={(e) =>
                          setPaymentMethod(e.target.value as SaasPaymentMethod)
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs text-[#F5F7F6]"
                      >
                        {PAYMENT_METHOD_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="upgrade-payment-date"
                        className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                      >
                        Payment Date *
                      </label>
                      <input
                        id="upgrade-payment-date"
                        data-testid="assign-upgrade-payment-date"
                        type="date"
                        value={paymentDateIso}
                        onChange={(e) => setPaymentDateIso(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs text-[#F5F7F6]"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="upgrade-transaction-ref"
                      className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                    >
                      Transaction / UTR Reference *
                    </label>
                    <input
                      id="upgrade-transaction-ref"
                      data-testid="assign-upgrade-tx-ref"
                      type="text"
                      maxLength={100}
                      value={transactionReference}
                      onChange={(e) => {
                        setTransactionReference(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="e.g., UTR20261206UPG001"
                      className="w-full px-3 py-2 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs font-mono text-[#F5F7F6] placeholder:font-sans placeholder:text-[#5C646D]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="upgrade-payment-notes"
                      className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                    >
                      Payment Notes <span className="text-[#68717A]">(optional)</span>
                    </label>
                    <input
                      id="upgrade-payment-notes"
                      type="text"
                      maxLength={300}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Optional reconciliation note"
                      className="w-full px-3 py-2 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs text-[#F5F7F6]"
                    />
                  </div>
                </div>
              )}

              {/* Optional Reason for Audit Trail */}
              <div>
                <label
                  htmlFor="assign-plan-reason"
                  className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                >
                  Change Reason / Audit Note{' '}
                  <span className="text-[#68717A]">(optional)</span>
                </label>
                <input
                  id="assign-plan-reason"
                  data-testid="assign-plan-reason-input"
                  type="text"
                  maxLength={250}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g., Owner requested Growth to Pro upgrade"
                  className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs text-[#F5F7F6] placeholder:text-[#5C646D]"
                />
              </div>

              {/* Plan Preview */}
              {selectedPlan && (
                <div
                  className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-3.5 space-y-2.5"
                  data-testid="assign-plan-preview"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-[#F5F7F6]">
                        {selectedPlan.name} ·{' '}
                        {billingInterval === 'YEARLY' ? 'Annual' : 'Monthly'}
                      </p>
                      <p className="text-[11px] text-[#8C949C] mt-0.5">
                        {selectedPlan.description}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-sm font-mono font-bold text-emerald-400">
                        {priceDisplay}
                      </p>
                      <p className="text-[10px] text-[#7E8790]">
                        {selectedPlan.maxActiveMembers === null
                          ? 'Unlimited members'
                          : `${selectedPlan.maxActiveMembers} members`}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#1A1F24]">
                    {includedFeatures.map((feat) => (
                      <span
                        key={feat.key}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#14191D] border border-[#232A31] text-[10px] text-[#C8D0D8]"
                      >
                        <Check className="w-2.5 h-2.5 text-emerald-400 shrink-0" />
                        {feat.label}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Footer */}
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#1E2328]">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={submitting}
                  className="min-h-[40px] px-4 rounded-xl bg-[#181C21] hover:bg-[#222830] text-xs font-semibold text-[#D5DCE2] cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !selectedGymId || !selectedPlanId}
                  data-testid="review-assign-plan-btn"
                  className="min-h-[40px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  Review &amp; Confirm
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

interface PlanAssignedSuccessModalProps {
  info: PlanAssignmentSuccessInfo | null;
  onClose: () => void;
  onCheckBilling: (gymId: string) => void;
  onViewTenant: (gymId: string) => void;
}

export function PlanAssignedSuccessModal({
  info,
  onClose,
  onCheckBilling,
  onViewTenant,
}: PlanAssignedSuccessModalProps) {
  const defaultWhatsAppMessage = useMemo(() => {
    if (!info) return '';
    const tenureLabel = formatBillingIntervalLabel(info.billingInterval);
    const gymLabel = info.gymCode
      ? `${info.gymName} (${info.gymCode})`
      : info.gymName;
    const effectiveDisplay = info.effectiveDateIso
      ? formatDisplayDate(info.effectiveDateIso)
      : 'Today';
    const paymentLine =
      info.amountPaidMinor && info.amountPaidMinor > 0
        ? `Upgrade Payment Verified: ${formatCurrencyMinor(info.amountPaidMinor, 'INR')}${
            info.paymentMethod
              ? ` via ${formatSaasPaymentMethodLabel(info.paymentMethod as SaasPaymentMethod)}`
              : ''
          }${info.transactionReference ? ` (Ref: ${info.transactionReference})` : ''}`
        : info.changeType === 'DOWNGRADE'
          ? 'Payment / Refund: ₹0 (Immediate downgrade — all existing gym records remain safely preserved).'
          : `Plan Rate: ${info.priceMinor > 0 ? formatCurrencyMinor(info.priceMinor, 'INR') : 'Custom Pricing'} (${tenureLabel})`;

    return [
      `Hello${info.ownerName ? ` ${info.ownerName}` : ''},`,
      `Your GymFlow subscription for ${gymLabel} has been updated.`,
      `New Plan: ${info.planName} (${tenureLabel})`,
      `Effective Date: ${effectiveDisplay}`,
      ...(info.newPeriodEndDateIso
        ? [`Current Billing Cycle End: ${formatDisplayDate(info.newPeriodEndDateIso)}`]
        : []),
      paymentLine,
      'Thank you for choosing GymFlow.',
    ].join('\n');
  }, [info]);

  const [waMessage, setWaMessage] = useState('');

  useEffect(() => {
    if (info) {
      setWaMessage(defaultWhatsAppMessage);
    }
  }, [info, defaultWhatsAppMessage]);

  if (!info) return null;

  const tenureLabel = formatBillingIntervalLabel(info.billingInterval);
  const recipientDigits = normalizePhoneForWhatsApp(info.ownerPhone);
  const finalWaMessage = waMessage.trim() || defaultWhatsAppMessage;
  const whatsappUrl = buildWhatsAppUrlForMessage(recipientDigits, finalWaMessage);
  const isEdited = waMessage !== defaultWhatsAppMessage;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="plan-assigned-success-title"
      data-testid="plan-assigned-success-modal"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#111315] border border-emerald-500/35 shadow-2xl p-5 space-y-4 my-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h3
                id="plan-assigned-success-title"
                className="text-base font-bold text-[#F5F7F6]"
              >
                Plan Updated Successfully
              </h3>
              <p className="text-xs text-[#8C949C] mt-0.5">
                {info.gymName}{' '}
                {info.gymCode ? (
                  <span className="font-mono text-emerald-400/90">
                    ({info.gymCode})
                  </span>
                ) : null}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close confirmation dialog"
            className="w-8 h-8 rounded-lg hover:bg-[#1A1E23] text-[#7E8790] hover:text-[#F5F7F6] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-3.5 space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#7E8790]">Tenant</span>
            <span className="font-semibold text-[#F5F7F6]">
              {info.gymName}
              {info.gymCode ? ` · ${info.gymCode}` : ''}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#7E8790]">Assigned Plan</span>
            <span className="font-semibold text-emerald-400">
              {info.planName} ({tenureLabel})
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#7E8790]">Plan Rate</span>
            <span className="font-mono font-semibold text-[#F5F7F6]">
              {info.priceMinor > 0
                ? formatCurrencyMinor(info.priceMinor)
                : 'Custom Pricing'}
            </span>
          </div>
          {info.amountPaidMinor && info.amountPaidMinor > 0 ? (
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#1A1F24]">
              <span className="text-[#7E8790]">Upgrade Payment Verified</span>
              <span className="font-mono font-bold text-emerald-400">
                {formatCurrencyMinor(info.amountPaidMinor, 'INR')}
              </span>
            </div>
          ) : null}
        </div>

        {/* Editable WhatsApp Notification for Gym Owner (Manual Send Only) */}
        <div className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="plan-success-whatsapp-editor"
              className="text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-1.5"
            >
              <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
              <span>Notify Gym Owner via WhatsApp (editable)</span>
            </label>
            {isEdited && (
              <button
                type="button"
                onClick={() => setWaMessage(defaultWhatsAppMessage)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}
          </div>
          <textarea
            id="plan-success-whatsapp-editor"
            data-testid="plan-success-whatsapp-editor"
            rows={5}
            maxLength={2000}
            value={waMessage}
            onChange={(e) => setWaMessage(e.target.value)}
            className="w-full rounded-xl bg-[#0B0D0F] border border-[#242A2F] focus:border-emerald-500 focus:outline-none p-2.5 text-xs text-[#E5EAE8] leading-relaxed resize-y"
          />
          <div className="flex items-center justify-between gap-2 text-[11px] text-[#7E8790]">
            <span>
              {recipientDigits
                ? `Recipient: +${recipientDigits}`
                : 'Choose recipient in WhatsApp'}
            </span>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="plan-success-open-whatsapp-link"
              className="min-h-[34px] px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5"
            >
              <span>Open WhatsApp</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              const targetId = info.gymId;
              onClose();
              onCheckBilling(targetId);
            }}
            data-testid="plan-success-check-billing-btn"
            className="min-h-[40px] px-4 rounded-xl bg-[#181C21] hover:bg-[#222830] border border-[#2A3139] text-xs font-semibold text-[#E5EAE8] inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <CreditCard className="w-3.5 h-3.5 text-emerald-400" />
            <span>Check Billing</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const targetId = info.gymId;
              onClose();
              onViewTenant(targetId);
            }}
            data-testid="plan-success-view-tenant-btn"
            className="min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>View Tenant</span>
          </button>
        </div>
      </div>
    </div>
  );
}
