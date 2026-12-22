import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  CreditCard,
  MapPin,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type { SaaSPlanDefinition, SaasPaymentMethod } from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';
import {
  DEFAULT_GYM_TIMEZONE,
  formatDisplayDate,
  getGymLocalDateIso,
} from '../../services/calculations/dateCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { ENTITLEMENT_FEATURE_METADATA } from '../../services/entitlements/entitlementService';
import {
  DEFAULT_TRIAL_DURATION_DAYS,
  validateTenantCreateForm,
  type TenantCreateFieldErrors,
  type TenantOnboardingMode,
} from '../../utils/tenantValidation';
import {
  getIndianLocationCatalog,
  type IndianStateLocation,
} from '../../data/indianLocations';
import {
  SAAS_PAYMENT_METHOD_OPTIONS,
  SaasPaymentFormFields,
  type SaasPaymentSettlementPreview,
} from './SaasPaymentFormFields';
import { IndianStateCityFields } from './IndianLocationSelects';

export interface CreatedTenantResult {
  gym: { id: string; gymCode?: string; name: string; status: string };
  subscription: {
    id: string;
    planName: string;
    billingInterval: string;
    priceMinor: number;
    status: string;
    trialDurationDays?: number | null;
    startDateIso?: string;
    endDateIso?: string;
  };
  initialInvoice?: {
    id: string;
    invoiceNumber?: string;
    status: string;
    totalMinor: number;
    amountPaidMinor?: number;
    dueDateIso?: string | null;
    paidDateIso?: string | null;
  } | null;
  initialPayment?: {
    id: string;
    status: string;
    verificationStatus?: string;
    paymentMethod?: SaasPaymentMethod;
    paymentDateIso?: string;
    transactionReference?: string;
    amountMinor: number;
    notes?: string;
  } | null;
  ownerReused?: boolean;
  idempotentReplay?: boolean;
}

interface AddGymTenantModalProps {
  open: boolean;
  plans: SaaSPlanDefinition[];
  defaultDateIso?: string;
  initialSubscriptionMode?: TenantOnboardingMode;
  initialPaymentAmountInr?: string;
  onClose: () => void;
  onCreated: (result: CreatedTenantResult) => void | Promise<void>;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tenant-create-${crypto.randomUUID()}`;
  }
  return `tenant-create-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const createInitialForm = (
  todayIso: string,
  initialMode: TenantOnboardingMode = 'TRIAL',
  initialAmountInr = ''
) => ({
  name: '',
  ownerName: '',
  ownerPhone: '',
  ownerEmail: '',
  helpDeskPhone: '',
  phone: '',
  city: '',
  state: '',
  country: 'India',
  address: '',
  billingInterval: 'MONTHLY' as 'MONTHLY' | 'YEARLY',
  subscriptionMode: initialMode,
  customPriceInr: '',
  paymentAmountInr: initialAmountInr,
  paymentMethod: 'UPI' as SaasPaymentMethod,
  paymentDateIso: todayIso,
  transactionReference: '',
  paymentNotes: '',
});

export function AddGymTenantModal({
  open,
  plans,
  defaultDateIso,
  initialSubscriptionMode = 'TRIAL',
  initialPaymentAmountInr,
  onClose,
  onCreated,
}: AddGymTenantModalProps) {
  const todayIso = useMemo(
    () =>
      defaultDateIso && /^\d{4}-\d{2}-\d{2}$/.test(defaultDateIso)
        ? defaultDateIso
        : getGymLocalDateIso(new Date(), DEFAULT_GYM_TIMEZONE),
    [defaultDateIso]
  );

  const activePlans = useMemo(
    () => plans.filter((p) => p.isActive),
    [plans]
  );

  const defaultPlan = useMemo(
    () =>
      activePlans.find((p) => p.code === 'GROWTH') ??
      activePlans[0] ??
      null,
    [activePlans]
  );

  const defaultPlanId = defaultPlan?.id ?? '';
  const initialDefaultAmountInr =
    initialPaymentAmountInr !== undefined
      ? initialPaymentAmountInr
      : defaultPlan && !defaultPlan.isCustomEnterprise && defaultPlan.monthlyPriceMinor > 0
        ? String(Number((defaultPlan.monthlyPriceMinor / 100).toFixed(2)))
        : '';

  const [form, setForm] = useState(() =>
    createInitialForm(todayIso, initialSubscriptionMode, initialDefaultAmountInr)
  );
  const [planId, setPlanId] = useState(defaultPlanId);
  const [fieldErrors, setFieldErrors] = useState<TenantCreateFieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showPaidConfirmStep, setShowPaidConfirmStep] = useState(false);
  const [createdResult, setCreatedResult] = useState<CreatedTenantResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [locationCatalog, setLocationCatalog] = useState<IndianStateLocation[]>(() =>
    getIndianLocationCatalog()
  );

  const inFlightRef = useRef(false);
  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey());

  // Reset form and mint a fresh idempotency key every time the modal opens
  useEffect(() => {
    if (open) {
      setForm(
        createInitialForm(todayIso, initialSubscriptionMode, initialDefaultAmountInr)
      );
      setPlanId(defaultPlanId);
      setFieldErrors({});
      setSubmitError(null);
      setShowPaidConfirmStep(false);
      setCreatedResult(null);
      setSubmitting(false);
      inFlightRef.current = false;
      idempotencyKeyRef.current = generateIdempotencyKey();
    }
  }, [open, defaultPlanId, initialDefaultAmountInr, initialSubscriptionMode, todayIso]);

  // Fetch authoritative Indian State/City catalog (including any Super Admin added cities)
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    apiFetch<{ states: IndianStateLocation[] }>('/api/platform/locations/india')
      .then((res) => {
        if (!cancelled && Array.isArray(res.states) && res.states.length > 0) {
          setLocationCatalog(res.states);
        }
      })
      .catch(() => {
        // Fallback to built-in 28 States + 8 UTs catalog silently if offline/test
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const extraCitiesByStateCode = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const entry of locationCatalog) {
      map[entry.code] = [...entry.cities];
    }
    return map;
  }, [locationCatalog]);

  useEffect(() => {
    if (open && !planId && defaultPlanId) {
      setPlanId(defaultPlanId);
    }
  }, [open, planId, defaultPlanId]);

  const selectedPlan = useMemo(
    () => activePlans.find((p) => p.id === planId) ?? null,
    [activePlans, planId]
  );

  const payableAmountMinor = useMemo(() => {
    if (!selectedPlan) return 0;
    if (selectedPlan.isCustomEnterprise) {
      return form.customPriceInr.trim() !== ''
        ? Math.max(0, Math.round((Number(form.customPriceInr) || 0) * 100))
        : 0;
    }
    return form.billingInterval === 'YEARLY'
      ? selectedPlan.annualPriceMinor
      : selectedPlan.monthlyPriceMinor;
  }, [selectedPlan, form.customPriceInr, form.billingInterval]);

  // Keep the Record Payment amount field synced with the authoritative plan/tenure/Enterprise price
  useEffect(() => {
    if (!open) return;
    const syncedInr =
      payableAmountMinor > 0
        ? String(Number((payableAmountMinor / 100).toFixed(2)))
        : '';
    setForm((prev) =>
      prev.paymentAmountInr === syncedInr
        ? prev
        : { ...prev, paymentAmountInr: syncedInr }
    );
  }, [open, payableAmountMinor, form.subscriptionMode]);

  const includedFeatures = useMemo(() => {
    if (!selectedPlan) return [];
    return ENTITLEMENT_FEATURE_METADATA.filter(
      (meta) => Boolean(selectedPlan.features[meta.key])
    );
  }, [selectedPlan]);

  const enteredPaymentAmountMinor = useMemo(() => {
    const parsed = Number(form.paymentAmountInr);
    if (!form.paymentAmountInr.trim() || !Number.isFinite(parsed) || parsed <= 0) {
      return 0;
    }
    return Math.round(parsed * 100);
  }, [form.paymentAmountInr]);

  const remainingBalanceMinor = useMemo(() => {
    if (payableAmountMinor <= 0) return 0;
    if (enteredPaymentAmountMinor <= 0) return payableAmountMinor;
    return Math.max(0, payableAmountMinor - enteredPaymentAmountMinor);
  }, [payableAmountMinor, enteredPaymentAmountMinor]);

  const isPartialOnboardingPayment =
    payableAmountMinor > 0 &&
    enteredPaymentAmountMinor >= 100 &&
    enteredPaymentAmountMinor < payableAmountMinor;

  const isOverpaymentAttempt =
    payableAmountMinor > 0 && enteredPaymentAmountMinor > payableAmountMinor;

  const paymentSettlementPreview: SaasPaymentSettlementPreview | null = useMemo(() => {
    if (payableAmountMinor <= 0) {
      return selectedPlan?.isCustomEnterprise
        ? {
            tone: 'partial',
            text: 'Enter the agreed Enterprise fee above to populate the payable amount.',
          }
        : null;
    }
    if (enteredPaymentAmountMinor <= 0) return null;
    if (enteredPaymentAmountMinor > payableAmountMinor) {
      return {
        tone: 'error',
        text: `Amount exceeds the total payable amount of ${formatCurrencyMinor(payableAmountMinor, 'INR')}.`,
      };
    }
    if (enteredPaymentAmountMinor === payableAmountMinor) {
      return {
        tone: 'settled',
        text: `Full amount received (${formatCurrencyMinor(payableAmountMinor, 'INR')}) — invoice will be marked Paid (₹0 due).`,
      };
    }
    return {
      tone: 'partial',
      text: `Partial payment of ${formatCurrencyMinor(enteredPaymentAmountMinor, 'INR')} — ${formatCurrencyMinor(payableAmountMinor - enteredPaymentAmountMinor, 'INR')} remaining due (Partially Paid).`,
    };
  }, [payableAmountMinor, enteredPaymentAmountMinor, selectedPlan]);

  if (!open) return null;

  const updateField = <K extends keyof ReturnType<typeof createInitialForm>>(
    key: K,
    value: ReturnType<typeof createInitialForm>[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (key === 'subscriptionMode') {
      setShowPaidConfirmStep(false);
    }
    if (fieldErrors[key as keyof TenantCreateFieldErrors]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key as keyof TenantCreateFieldErrors];
        return next;
      });
    }
    if (submitError) setSubmitError(null);
  };

  const handlePlanChange = (nextPlanId: string) => {
    setPlanId(nextPlanId);
    setShowPaidConfirmStep(false);
    if (fieldErrors.planId || fieldErrors.customPriceMinor || fieldErrors.customEnterprisePriceInr) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next.planId;
        delete next.customPriceMinor;
        delete next.customEnterprisePriceInr;
        return next;
      });
    }
    if (submitError) setSubmitError(null);
  };

  const billingPeriodSummary =
    form.billingInterval === 'YEARLY'
      ? `Annual (${selectedPlan?.annualDurationDays ?? 365} days)`
      : `Monthly (${selectedPlan?.monthlyDurationDays ?? 30} days)`;

  const validateCurrentForm = () => {
    return validateTenantCreateForm(
      {
        name: form.name,
        ownerName: form.ownerName,
        ownerPhone: form.ownerPhone,
        ownerEmail: form.ownerEmail,
        helpDeskPhone: form.helpDeskPhone,
        phone: form.phone,
        city: form.city,
        state: form.state,
        country: form.country,
        address: form.address,
        planId,
        billingInterval: form.billingInterval,
        subscriptionMode: form.subscriptionMode,
        customEnterprisePriceInr: form.customPriceInr,
        ...(form.subscriptionMode === 'PAID'
          ? {
              payment: {
                amountInr: form.paymentAmountInr,
                paymentMethod: form.paymentMethod,
                paymentDateIso: form.paymentDateIso,
                transactionReference: form.transactionReference,
                notes: form.paymentNotes,
              },
              todayIso,
            }
          : {}),
      },
      activePlans,
      extraCitiesByStateCode
    );
  };

  const commitTenantCreation = async () => {
    if (inFlightRef.current || submitting) return;

    const parsedCustomMinor =
      form.customPriceInr.trim() !== ''
        ? Math.round((Number(form.customPriceInr) || 0) * 100)
        : null;

    const validation = validateCurrentForm();
    if (!validation.valid) {
      setShowPaidConfirmStep(false);
      setFieldErrors(validation.fieldErrors);
      setSubmitError(
        Object.values(validation.fieldErrors)[0] ??
          'Please correct the highlighted fields.'
      );
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    setFieldErrors({});

    try {
      const result = await apiFetch<CreatedTenantResult>('/api/platform/gyms', {
        method: 'POST',
        body: {
          name: form.name.trim(),
          ownerName: form.ownerName.trim(),
          ownerPhone: form.ownerPhone.trim(),
          ownerEmail: form.ownerEmail.trim(),
          helpDeskPhone: form.helpDeskPhone.trim(),
          phone: form.phone.trim(),
          city: form.city.trim(),
          state: form.state.trim(),
          country: form.country.trim() || 'India',
          address: form.address.trim(),
          planId,
          billingInterval: form.billingInterval,
          subscriptionMode: form.subscriptionMode,
          ...(form.subscriptionMode === 'PAID'
            ? {
                payment: {
                  paymentMethod: form.paymentMethod,
                  paymentDateIso: form.paymentDateIso.trim() || todayIso,
                  transactionReference: form.transactionReference.trim(),
                  notes: form.paymentNotes.trim(),
                  amountMinor: enteredPaymentAmountMinor || payableAmountMinor,
                  verificationStatus: 'VERIFIED',
                },
              }
            : {}),
          ...(selectedPlan?.isCustomEnterprise && parsedCustomMinor !== null
            ? { customPriceMinor: parsedCustomMinor }
            : {}),
          idempotencyKey: idempotencyKeyRef.current,
        },
      });

      // Reset form state and show clear Success Confirmation with Gym ID, Plan, Payment & Invoice details
      setForm(createInitialForm(todayIso));
      setFieldErrors({});
      setSubmitError(null);
      setShowPaidConfirmStep(false);
      setCreatedResult(result);
      idempotencyKeyRef.current = generateIdempotencyKey();
      await onCreated(result);
    } catch (err) {
      setShowPaidConfirmStep(false);
      // Mint a fresh key so the Admin can fix any payment/field error and retry safely
      idempotencyKeyRef.current = generateIdempotencyKey();
      if (err instanceof ApiError) {
        const data = err.data as
          | { fieldErrors?: TenantCreateFieldErrors; error?: string }
          | undefined;
        if (data?.fieldErrors) {
          setFieldErrors(data.fieldErrors);
        }
        setSubmitError(err.message);
      } else {
        setSubmitError('Unable to create gym tenant. Please try again.');
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || submitting) return;

    const validation = validateCurrentForm();
    if (!validation.valid) {
      setFieldErrors(validation.fieldErrors);
      setSubmitError(
        Object.values(validation.fieldErrors)[0] ??
          'Please correct the highlighted fields.'
      );
      return;
    }

    if (form.subscriptionMode === 'PAID' && !showPaidConfirmStep) {
      setFieldErrors({});
      setSubmitError(null);
      setShowPaidConfirmStep(true);
      return;
    }

    await commitTenantCreation();
  };

  const selectedPriceLabel = selectedPlan
    ? selectedPlan.isCustomEnterprise
      ? form.customPriceInr.trim()
        ? formatCurrencyMinor(Math.round((Number(form.customPriceInr) || 0) * 100))
        : 'Custom Pricing'
      : formatCurrencyMinor(
          form.billingInterval === 'YEARLY'
            ? selectedPlan.annualPriceMinor
            : selectedPlan.monthlyPriceMinor
        )
    : '—';

  const inputBase =
    'w-full px-3 py-2 rounded-xl bg-[#0D1013] border text-sm text-[#F5F7F6] placeholder-[#525A62] focus:outline-none transition-colors';

  const inputClass = (hasError: boolean) =>
    `${inputBase} ${
      hasError
        ? 'border-rose-500/70 focus:border-rose-400'
        : 'border-[#1E2328] focus:border-emerald-500/60'
    }`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-gym-tenant-title"
      data-testid="add-gym-tenant-modal"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-[#111315] border border-[#222830] shadow-2xl my-auto max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1E2328] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              {createdResult ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              ) : (
                <Building2 className="w-4 h-4 text-emerald-400" />
              )}
            </div>
            <div className="min-w-0">
              <h3
                id="add-gym-tenant-title"
                className="text-base font-bold text-[#F5F7F6] truncate"
              >
                {createdResult ? 'Gym Tenant Created' : 'Add Gym Tenant'}
              </h3>
              <p className="text-[11px] text-[#7E8790] truncate">
                {createdResult
                  ? createdResult.initialPayment
                    ? 'Verified payment recorded, invoice issued, and paid subscription activated.'
                    : 'Gym profile created and 7-day free trial activated.'
                  : 'Create the gym profile, owner link, and subscription together.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close Add Gym Tenant modal"
            className="w-8 h-8 rounded-lg hover:bg-[#1A1E23] text-[#7E8790] hover:text-[#F5F7F6] flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {createdResult ? (
          <div
            className="p-5 overflow-y-auto space-y-4"
            data-testid="tenant-created-success"
          >
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-4 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-bold text-[#F5F7F6]">
                  {createdResult.gym.name} is now{' '}
                  {createdResult.subscription.status === 'ACTIVE'
                    ? 'Active'
                    : 'on Free Trial'}
                </p>
                <p className="text-xs text-[#A9B2BA]">
                  {createdResult.initialPayment
                    ? 'Payment was verified and recorded through the platform billing workflow.'
                    : `${createdResult.subscription.trialDurationDays ?? DEFAULT_TRIAL_DURATION_DAYS}-day free trial is active with no invoice issued during trial.`}
                  {createdResult.ownerReused
                    ? ' Linked to the existing Gym Owner account.'
                    : ''}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8C949C]">Gym Name</span>
                <span className="font-semibold text-[#F5F7F6]">
                  {createdResult.gym.name}
                </span>
              </div>
              {createdResult.gym.gymCode && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8C949C]">Gym ID</span>
                  <span
                    className="font-mono font-semibold text-emerald-300"
                    data-testid="created-tenant-gym-code"
                  >
                    {createdResult.gym.gymCode}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8C949C]">Assigned Plan</span>
                <span
                  className="font-semibold text-[#F5F7F6]"
                  data-testid="created-tenant-plan-name"
                >
                  {createdResult.subscription.planName}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8C949C]">Subscription Status</span>
                <span className="font-semibold text-emerald-400">
                  {createdResult.subscription.status === 'ACTIVE'
                    ? 'Active (Paid)'
                    : `${createdResult.subscription.trialDurationDays ?? DEFAULT_TRIAL_DURATION_DAYS}-Day Free Trial`}
                </span>
              </div>
              {createdResult.subscription.endDateIso && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8C949C]">
                    {createdResult.subscription.status === 'ACTIVE'
                      ? 'Next Billing Date'
                      : 'Trial Ends'}
                  </span>
                  <span className="font-mono text-[#E5EAE8]">
                    {formatDisplayDate(createdResult.subscription.endDateIso)}
                  </span>
                </div>
              )}

              {createdResult.initialPayment && createdResult.initialInvoice && (() => {
                const invTotalMinor = createdResult.initialInvoice.totalMinor;
                const invPaidMinor =
                  createdResult.initialInvoice.amountPaidMinor ??
                  createdResult.initialPayment.amountMinor;
                const invRemainingMinor = Math.max(0, invTotalMinor - invPaidMinor);
                const isPartial = invRemainingMinor > 0;
                return (
                  <>
                    <div className="pt-2.5 mt-1 border-t border-[#1E2328] flex items-center justify-between gap-2">
                      <span className="text-[#8C949C]">Invoice Reference</span>
                      <span
                        className="font-mono font-semibold text-[#F5F7F6]"
                        data-testid="created-tenant-invoice-number"
                      >
                        {createdResult.initialInvoice.invoiceNumber ??
                          createdResult.initialInvoice.id}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#8C949C]">Invoice Status</span>
                      <span
                        data-testid="created-tenant-invoice-status"
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                          isPartial
                            ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        }`}
                      >
                        {isPartial ? 'Partially Paid' : 'Paid'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#8C949C]">Total Invoice Amount</span>
                      <span className="font-mono text-[#E5EAE8]">
                        {formatCurrencyMinor(invTotalMinor, 'INR')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#8C949C]">Verified Payment Received</span>
                      <span
                        className="font-mono font-bold text-emerald-400"
                        data-testid="created-tenant-payment-amount"
                      >
                        {formatCurrencyMinor(
                          createdResult.initialPayment.amountMinor,
                          'INR'
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#8C949C]">Remaining Due</span>
                      <span
                        data-testid="created-tenant-remaining-due"
                        className={`font-mono font-bold ${
                          isPartial ? 'text-amber-300' : 'text-emerald-400'
                        }`}
                      >
                        {formatCurrencyMinor(invRemainingMinor, 'INR')}
                      </span>
                    </div>
                    {createdResult.initialPayment.paymentMethod && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#8C949C]">Payment Method</span>
                        <span className="text-[#E5EAE8]">
                          {SAAS_PAYMENT_METHOD_OPTIONS.find(
                            (m) =>
                              m.value === createdResult.initialPayment?.paymentMethod
                          )?.label ?? createdResult.initialPayment.paymentMethod}
                        </span>
                      </div>
                    )}
                    {createdResult.initialPayment.transactionReference && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#8C949C]">Transaction Reference</span>
                        <span className="font-mono text-[#E5EAE8] truncate max-w-[60%]">
                          {createdResult.initialPayment.transactionReference}
                        </span>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            <div className="flex items-center justify-end pt-2 border-t border-[#1E2328]">
              <button
                type="button"
                onClick={onClose}
                data-testid="created-tenant-done-btn"
                className="min-h-[42px] px-6 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
        /* Form Body */
        <form
          onSubmit={handleSubmit}
          noValidate
          className="overflow-y-auto px-5 py-4 space-y-5"
        >
          {submitError && (
            <div
              role="alert"
              data-testid="add-tenant-form-error"
              className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{submitError}</span>
            </div>
          )}

          {/* Section 1: Gym & Owner Details */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#8C949C]">
              <User className="w-3.5 h-3.5 text-emerald-400" />
              <span>Gym & Owner Information</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="tenant-gym-name"
                  className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                >
                  Gym Name <span className="text-rose-400">*</span>
                </label>
                <input
                  id="tenant-gym-name"
                  type="text"
                  value={form.name}
                  onChange={(e) => updateField('name', e.target.value)}
                  placeholder="e.g. Iron Peak Fitness"
                  className={inputClass(Boolean(fieldErrors.name))}
                  data-testid="tenant-input-name"
                />
                {fieldErrors.name && (
                  <p className="text-[11px] text-rose-400 mt-1" data-testid="error-name">
                    {fieldErrors.name}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="tenant-owner-name"
                  className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                >
                  Owner Name <span className="text-rose-400">*</span>
                </label>
                <input
                  id="tenant-owner-name"
                  type="text"
                  value={form.ownerName}
                  onChange={(e) => updateField('ownerName', e.target.value)}
                  placeholder="Full name"
                  className={inputClass(Boolean(fieldErrors.ownerName))}
                  data-testid="tenant-input-owner-name"
                />
                {fieldErrors.ownerName && (
                  <p className="text-[11px] text-rose-400 mt-1" data-testid="error-ownerName">
                    {fieldErrors.ownerName}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="tenant-owner-phone"
                  className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                >
                  Owner Mobile Number <span className="text-rose-400">*</span>
                </label>
                <input
                  id="tenant-owner-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  value={form.ownerPhone}
                  onChange={(e) => updateField('ownerPhone', e.target.value)}
                  placeholder="10-digit Indian mobile"
                  className={`${inputClass(Boolean(fieldErrors.ownerPhone))} font-mono`}
                  data-testid="tenant-input-owner-phone"
                />
                {fieldErrors.ownerPhone ? (
                  <p className="text-[11px] text-rose-400 mt-1" data-testid="error-ownerPhone">
                    {fieldErrors.ownerPhone}
                  </p>
                ) : (
                  <p className="text-[10px] text-[#68717A] mt-1">
                    Existing owner mobile automatically links this gym to their account.
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="tenant-owner-email"
                  className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                >
                  Owner Email <span className="text-[#5C656E]">(optional)</span>
                </label>
                <input
                  id="tenant-owner-email"
                  type="email"
                  value={form.ownerEmail}
                  onChange={(e) => updateField('ownerEmail', e.target.value)}
                  placeholder="owner@gym.in"
                  className={inputClass(Boolean(fieldErrors.ownerEmail))}
                  data-testid="tenant-input-owner-email"
                />
                {fieldErrors.ownerEmail && (
                  <p className="text-[11px] text-rose-400 mt-1" data-testid="error-ownerEmail">
                    {fieldErrors.ownerEmail}
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="tenant-help-desk-phone"
                  className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                >
                  Help Desk Number <span className="text-[#5C656E]">(optional)</span>
                </label>
                <input
                  id="tenant-help-desk-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  value={form.helpDeskPhone}
                  onChange={(e) => updateField('helpDeskPhone', e.target.value)}
                  placeholder="Front-desk / member support mobile number"
                  className={`${inputClass(Boolean(fieldErrors.helpDeskPhone))} font-mono`}
                  data-testid="tenant-input-help-desk-phone"
                />
                {fieldErrors.helpDeskPhone ? (
                  <p className="text-[11px] text-rose-400 mt-1" data-testid="error-helpDeskPhone">
                    {fieldErrors.helpDeskPhone}
                  </p>
                ) : (
                  <p className="text-[10px] text-[#68717A] mt-1">
                    Displayed to gym members for front-desk support (separate from Owner OTP login mobile).
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Section 2: Location Details */}
          <div className="space-y-3 pt-1 border-t border-[#1C2126]">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#8C949C] pt-2">
              <MapPin className="w-3.5 h-3.5 text-emerald-400" />
              <span>Location & Address</span>
            </div>

            <IndianStateCityFields
              stateValue={form.state}
              cityValue={form.city}
              catalog={locationCatalog}
              onCatalogUpdated={setLocationCatalog}
              onStateChange={(nextState) => {
                setForm((prev) => ({
                  ...prev,
                  state: nextState,
                  city: nextState !== prev.state ? '' : prev.city,
                }));
                setFieldErrors((prev) => {
                  const next = { ...prev };
                  delete next.state;
                  delete next.city;
                  return next;
                });
                if (submitError) setSubmitError(null);
              }}
              onCityChange={(nextCity) => updateField('city', nextCity)}
              stateError={fieldErrors.state}
              cityError={fieldErrors.city}
              required
              allowAddCity
              stateInputId="tenant-state"
              cityInputId="tenant-city"
              stateTestId="tenant-input-state"
              cityTestId="tenant-input-city"
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="tenant-country"
                  className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                >
                  Country
                </label>
                <input
                  id="tenant-country"
                  type="text"
                  value={form.country}
                  onChange={(e) => updateField('country', e.target.value)}
                  placeholder="India"
                  className={inputClass(false)}
                  data-testid="tenant-input-country"
                />
              </div>
              <div className="sm:col-span-2 flex items-end">
                <p className="text-[11px] text-[#7A848E] leading-relaxed pb-2">
                  Gym ID state prefix (e.g. <span className="font-mono text-[#A9B2BA]">GF-KA-001</span>) is derived automatically on the server from the selected official Indian State or Union Territory.
                </p>
              </div>
            </div>

            <div>
              <label
                htmlFor="tenant-address"
                className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
              >
                Full Address <span className="text-rose-400">*</span>
              </label>
              <input
                id="tenant-address"
                type="text"
                value={form.address}
                onChange={(e) => updateField('address', e.target.value)}
                placeholder="Street, area, landmark, PIN code"
                className={inputClass(Boolean(fieldErrors.address))}
                data-testid="tenant-input-address"
              />
              {fieldErrors.address && (
                <p className="text-[11px] text-rose-400 mt-1" data-testid="error-address">
                  {fieldErrors.address}
                </p>
              )}
            </div>
          </div>

          {/* Section 3: Subscription Plan & Billing Tenure */}
          <div className="space-y-3 pt-1 border-t border-[#1C2126]">
            <div className="flex items-center justify-between gap-2 pt-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#8C949C]">
                <CreditCard className="w-3.5 h-3.5 text-emerald-400" />
                <span>Subscription Plan & Billing</span>
              </div>
              <span className="text-[10px] text-[#68717A]">
                Pricing synced from Plans & Features
              </span>
            </div>

            {/* Compact dropdown controls */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="tenant-plan"
                  className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                >
                  Subscription Plan <span className="text-rose-400">*</span>
                </label>
                <select
                  id="tenant-plan"
                  value={planId}
                  onChange={(e) => handlePlanChange(e.target.value)}
                  className={inputClass(Boolean(fieldErrors.planId))}
                  data-testid="tenant-select-plan"
                >
                  {activePlans.length === 0 ? (
                    <option value="">No active plans available</option>
                  ) : (
                    activePlans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.isCustomEnterprise
                          ? ' (Custom)'
                          : ` — ${formatCurrencyMinor(
                              form.billingInterval === 'YEARLY'
                                ? p.annualPriceMinor
                                : p.monthlyPriceMinor
                            )}/${form.billingInterval === 'YEARLY' ? 'yr' : 'mo'}`}
                      </option>
                    ))
                  )}
                </select>
                {fieldErrors.planId && (
                  <p className="text-[11px] text-rose-400 mt-1">{fieldErrors.planId}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="tenant-tenure"
                  className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                >
                  Billing Tenure <span className="text-rose-400">*</span>
                </label>
                <select
                  id="tenant-tenure"
                  value={form.billingInterval}
                  onChange={(e) =>
                    updateField(
                      'billingInterval',
                      e.target.value === 'YEARLY' ? 'YEARLY' : 'MONTHLY'
                    )
                  }
                  className={inputClass(Boolean(fieldErrors.billingInterval))}
                  data-testid="tenant-select-tenure"
                >
                  <option value="MONTHLY">Monthly</option>
                  <option value="YEARLY">Annual</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="tenant-mode"
                  className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                >
                  Onboarding Mode
                </label>
                <select
                  id="tenant-mode"
                  value={form.subscriptionMode}
                  onChange={(e) =>
                    updateField(
                      'subscriptionMode',
                      e.target.value === 'PAID' ? 'PAID' : 'TRIAL'
                    )
                  }
                  className={inputClass(false)}
                  data-testid="tenant-select-mode"
                >
                  <option value="TRIAL">Free Trial</option>
                  <option value="PAID">Paid Subscription</option>
                </select>
              </div>
            </div>

            {/* Fixed 7-Day Free Trial Display */}
            {form.subscriptionMode === 'TRIAL' && (
              <div
                className="rounded-xl bg-[#0D1013] border border-[#1E2328] px-3 py-2.5 flex items-center justify-between gap-2"
                data-testid="tenant-trial-duration-section"
              >
                <span className="text-[11px] font-medium text-[#9BA3AB]">
                  Trial Duration
                </span>
                <span
                  className="text-xs font-semibold text-emerald-300"
                  data-testid="tenant-fixed-trial-label"
                >
                  {DEFAULT_TRIAL_DURATION_DAYS}-Day Free Trial
                </span>
              </div>
            )}

            {/* Compact Plan Comparison Selector Cards */}
            {activePlans.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {activePlans.map((p) => {
                  const isSelected = p.id === planId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handlePlanChange(p.id)}
                      data-testid={`tenant-plan-card-${p.code.toLowerCase()}`}
                      className={`rounded-xl p-2.5 text-left border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#122019] border-emerald-500/60'
                          : 'bg-[#0D1013] border-[#1E2328] hover:border-[#2C343D]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold text-[#F5F7F6] truncate">
                          {p.name}
                        </span>
                        {isSelected && (
                          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] font-mono font-semibold text-emerald-400 mt-1">
                        {p.isCustomEnterprise
                          ? 'Custom'
                          : form.billingInterval === 'YEARLY'
                          ? `${formatCurrencyMinor(p.annualPriceMinor)}/yr`
                          : `${formatCurrencyMinor(p.monthlyPriceMinor)}/mo`}
                      </p>
                      <p className="text-[10px] text-[#7E8790] mt-0.5 truncate">
                        {p.isCustomEnterprise
                          ? 'Tailored caps'
                          : `${
                              p.maxActiveMembers === null
                                ? 'Unlimited'
                                : p.maxActiveMembers
                            } members`}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Enterprise Custom Price input (only when Enterprise plan selected) */}
            {selectedPlan?.isCustomEnterprise && (
              <div>
                <label
                  htmlFor="tenant-enterprise-price"
                  className="block text-[11px] font-medium text-[#9BA3AB] mb-1"
                >
                  Agreed Enterprise Fee (INR /{' '}
                  {form.billingInterval === 'YEARLY' ? 'Annual' : 'Monthly'})
                  {form.subscriptionMode === 'PAID' && (
                    <span className="text-rose-400"> *</span>
                  )}
                </label>
                <input
                  id="tenant-enterprise-price"
                  type="number"
                  min={100}
                  value={form.customPriceInr}
                  onChange={(e) => updateField('customPriceInr', e.target.value)}
                  placeholder="Enter agreed amount in INR"
                  className={`${inputClass(
                    Boolean(
                      fieldErrors.customEnterprisePriceInr ||
                        fieldErrors.customPriceMinor
                    )
                  )} font-mono`}
                  data-testid="tenant-input-custom-price"
                />
                {(fieldErrors.customEnterprisePriceInr ||
                  fieldErrors.customPriceMinor) && (
                  <p className="text-[11px] text-rose-400 mt-1">
                    {fieldErrors.customEnterprisePriceInr ||
                      fieldErrors.customPriceMinor}
                  </p>
                )}
              </div>
            )}

            {/* Selected Plan Preview */}
            {selectedPlan && (
              <div
                className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-3.5 space-y-2.5"
                data-testid="selected-plan-summary"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-[#F5F7F6]">
                        {selectedPlan.name}
                      </span>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-400">
                        {form.billingInterval === 'YEARLY' ? 'Annual' : 'Monthly'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#8C949C] mt-0.5">
                      {selectedPlan.description}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-mono font-bold text-emerald-400">
                      {selectedPriceLabel}
                    </p>
                    {!selectedPlan.isCustomEnterprise && (
                      <p className="text-[10px] text-[#7E8790] font-mono">
                        {formatCurrencyMinor(selectedPlan.monthlyPriceMinor)}/mo ·{' '}
                        {formatCurrencyMinor(selectedPlan.annualPriceMinor)}/yr
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#A9B2BA] pt-1.5 border-t border-[#1A1F24]">
                  <span>
                    Members:{' '}
                    <strong className="text-[#F5F7F6]">
                      {selectedPlan.maxActiveMembers === null
                        ? 'Unlimited'
                        : selectedPlan.maxActiveMembers}
                    </strong>
                  </span>
                  <span>
                    Staff:{' '}
                    <strong className="text-[#F5F7F6]">
                      {selectedPlan.maxStaff === null
                        ? 'Unlimited'
                        : selectedPlan.maxStaff}
                    </strong>
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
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

            {/* Onboarding Mode Notice / Record & Verify Payment Flow */}
            {form.subscriptionMode === 'TRIAL' ? (
              <div className="rounded-xl bg-emerald-500/5 border border-emerald-500/20 px-3 py-2 text-[11px] text-[#A9B2BA] flex items-start gap-2">
                <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Starts with a{' '}
                  <strong className="text-[#F5F7F6]">
                    {DEFAULT_TRIAL_DURATION_DAYS}-day free trial
                  </strong>{' '}
                  on {selectedPlan?.name ?? 'the selected plan'}. No invoice or payment is created during trial.
                </span>
              </div>
            ) : (
              <div
                className="rounded-xl bg-[#0D1013] border border-emerald-500/30 p-3.5 space-y-3"
                data-testid="tenant-paid-payment-section"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#1E2328]">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div>
                      <p className="text-xs font-bold text-[#F5F7F6]">
                        Record & Verify Payment
                      </p>
                      <p className="text-[11px] text-[#8C949C]">
                        {selectedPlan?.name ?? 'Selected Plan'} · {billingPeriodSummary}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] uppercase tracking-wider text-[#7E8790]">
                      Amount Payable
                    </p>
                    <p
                      className="text-base font-mono font-bold text-emerald-400"
                      data-testid="tenant-paid-amount-payable"
                    >
                      {payableAmountMinor > 0
                        ? formatCurrencyMinor(payableAmountMinor, 'INR')
                        : 'Enter fee above'}
                    </p>
                  </div>
                </div>

                {!showPaidConfirmStep ? (
                  <div className="space-y-3.5">
                    <SaasPaymentFormFields
                      idPrefix="tenant-payment"
                      compact
                      disabled={submitting}
                      amountInr={form.paymentAmountInr}
                      onAmountInrChange={(value) => {
                        setForm((prev) => ({ ...prev, paymentAmountInr: value }));
                        if (fieldErrors.paymentAmountInr) {
                          setFieldErrors((prev) => {
                            const next = { ...prev };
                            delete next.paymentAmountInr;
                            return next;
                          });
                        }
                        if (submitError) setSubmitError(null);
                      }}
                      fullAmountDueMinor={payableAmountMinor}
                      fullAmountDueLabel="Use full plan amount"
                      settlementPreview={paymentSettlementPreview}
                      paymentMethod={form.paymentMethod}
                      onPaymentMethodChange={(method) =>
                        updateField('paymentMethod', method)
                      }
                      paymentDateIso={form.paymentDateIso}
                      onPaymentDateIsoChange={(dateIso) =>
                        updateField('paymentDateIso', dateIso)
                      }
                      maxDateIso={todayIso}
                      transactionReference={form.transactionReference}
                      onTransactionReferenceChange={(ref) =>
                        updateField('transactionReference', ref)
                      }
                      requireTransactionReference
                      transactionReferenceHelperText="Required to verify payment and activate the paid subscription immediately."
                      notes={form.paymentNotes}
                      onNotesChange={(notes) => updateField('paymentNotes', notes)}
                      notesPlaceholder="Optional payment remark or receipt reference..."
                      errors={{
                        amountInr: fieldErrors.paymentAmountInr,
                        paymentMethod: fieldErrors.paymentMethod,
                        paymentDateIso: fieldErrors.paymentDateIso,
                        transactionReference: fieldErrors.transactionReference,
                        notes: fieldErrors.paymentNotes,
                      }}
                      testIds={{
                        amountInput: 'tenant-input-payment-amount',
                        methodSelect: 'tenant-select-payment-method',
                        dateInput: 'tenant-input-payment-date',
                        dateFormatted: 'tenant-payment-date-formatted',
                        refInput: 'tenant-input-payment-reference',
                        refError: 'error-transactionReference',
                        notesInput: 'tenant-input-payment-notes',
                      }}
                    />

                    {/* Clear Dynamic Payment & Remaining Balance Summary before submission */}
                    <div
                      className="rounded-xl bg-[#111519] border border-[#222A32] p-3 space-y-2 text-xs"
                      data-testid="tenant-paid-payment-summary"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[#8C949C]">
                            Payment Summary
                          </p>
                          <p className="text-xs font-semibold text-[#F5F7F6] mt-0.5">
                            {selectedPlan?.name ?? 'Selected Plan'} ·{' '}
                            {form.billingInterval === 'YEARLY' ? 'Annual' : 'Monthly'}
                          </p>
                        </div>
                        {payableAmountMinor > 0 && !isOverpaymentAttempt && (
                          <span
                            data-testid="tenant-paid-status-badge"
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide border ${
                              isPartialOnboardingPayment
                                ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                                : enteredPaymentAmountMinor === payableAmountMinor
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                  : 'bg-[#1A2026] text-[#9AA3AC] border-[#2C353F]'
                            }`}
                          >
                            {isPartialOnboardingPayment
                              ? 'Partially Paid'
                              : enteredPaymentAmountMinor === payableAmountMinor
                                ? 'Paid'
                                : 'Pending Amount'}
                          </span>
                        )}
                      </div>

                      <div className="space-y-1.5 pt-1 border-t border-[#1E252C]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#8C949C]">Selected Plan</span>
                          <span className="font-semibold text-[#F5F7F6]">
                            {selectedPlan?.name ?? '—'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#8C949C]">Billing Tenure</span>
                          <span className="text-[#E5EAE8]">{billingPeriodSummary}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#8C949C]">Total payable</span>
                          <span
                            className="font-mono font-semibold text-[#F5F7F6] tabular-nums"
                            data-testid="tenant-paid-final-payable"
                          >
                            {payableAmountMinor > 0
                              ? formatCurrencyMinor(payableAmountMinor, 'INR')
                              : 'Enter fee above'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#8C949C]">Taxes / Adjustments</span>
                          <span className="font-mono text-[#9AA3AC]">
                            ₹0 (Before GST)
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#8C949C]">Payment received</span>
                          <span
                            className="font-mono font-semibold text-emerald-400 tabular-nums"
                            data-testid="tenant-paid-amount-received"
                          >
                            {enteredPaymentAmountMinor > 0
                              ? formatCurrencyMinor(enteredPaymentAmountMinor, 'INR')
                              : '₹0'}
                          </span>
                        </div>
                      </div>

                      <div className="pt-2 mt-1 border-t border-[#222A32] flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#F5F7F6]">
                          Remaining due
                        </span>
                        <span
                          data-testid="tenant-paid-remaining-due"
                          className={`text-base font-mono font-bold tabular-nums ${
                            isOverpaymentAttempt
                              ? 'text-rose-400'
                              : isPartialOnboardingPayment
                                ? 'text-amber-300'
                                : 'text-emerald-400'
                          }`}
                        >
                          {payableAmountMinor > 0
                            ? formatCurrencyMinor(remainingBalanceMinor, 'INR')
                            : '—'}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`rounded-xl p-3 space-y-2 border ${
                      isPartialOnboardingPayment
                        ? 'bg-amber-500/8 border-amber-500/35'
                        : 'bg-emerald-500/8 border-emerald-500/35'
                    }`}
                    data-testid="tenant-paid-confirm-step"
                  >
                    <div
                      className={`flex items-center justify-between gap-2 text-xs font-bold ${
                        isPartialOnboardingPayment ? 'text-amber-300' : 'text-emerald-300'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>Confirm Verified Payment Details</span>
                      </div>
                      <span className="text-[10px] uppercase tracking-wide px-2 py-0.5 rounded bg-black/25">
                        {isPartialOnboardingPayment ? 'Partially Paid' : 'Paid'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
                      <div>
                        <span className="text-[#7E8790]">Gym:</span>{' '}
                        <span className="text-[#F5F7F6] font-semibold">
                          {form.name.trim()}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#7E8790]">Plan:</span>{' '}
                        <span className="text-[#F5F7F6] font-semibold">
                          {selectedPlan?.name} (
                          {form.billingInterval === 'YEARLY' ? 'Annual' : 'Monthly'})
                        </span>
                      </div>
                      <div>
                        <span className="text-[#7E8790]">Total Payable:</span>{' '}
                        <span className="text-[#F5F7F6] font-mono font-semibold">
                          {formatCurrencyMinor(payableAmountMinor, 'INR')}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#7E8790]">Payment Received:</span>{' '}
                        <span className="text-emerald-400 font-mono font-bold">
                          {formatCurrencyMinor(enteredPaymentAmountMinor, 'INR')}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#7E8790]">Remaining Due:</span>{' '}
                        <span
                          className={`font-mono font-bold ${
                            isPartialOnboardingPayment ? 'text-amber-300' : 'text-emerald-400'
                          }`}
                        >
                          {formatCurrencyMinor(remainingBalanceMinor, 'INR')}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#7E8790]">Method:</span>{' '}
                        <span className="text-[#F5F7F6] font-semibold">
                          {SAAS_PAYMENT_METHOD_OPTIONS.find(
                            (m) => m.value === form.paymentMethod
                          )?.label ?? form.paymentMethod}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#7E8790]">Date:</span>{' '}
                        <span className="text-[#F5F7F6] font-mono">
                          {formatDisplayDate(form.paymentDateIso || todayIso)}
                        </span>
                      </div>
                      <div className="truncate">
                        <span className="text-[#7E8790]">Reference:</span>{' '}
                        <span className="text-[#F5F7F6] font-mono">
                          {form.transactionReference.trim()}
                        </span>
                      </div>
                    </div>
                    {form.paymentNotes.trim() && (
                      <div className="text-[11px] pt-1 border-t border-white/10">
                        <span className="text-[#7E8790]">Notes:</span>{' '}
                        <span className="text-[#D5DCE2] whitespace-pre-wrap break-words">
                          {form.paymentNotes.trim()}
                        </span>
                      </div>
                    )}
                    <p
                      className={`text-[10px] pt-1 border-t border-white/10 ${
                        isPartialOnboardingPayment
                          ? 'text-amber-200/90'
                          : 'text-emerald-200/85'
                      }`}
                    >
                      {isPartialOnboardingPayment
                        ? `Confirming will record ${formatCurrencyMinor(enteredPaymentAmountMinor, 'INR')}, issue a Partially Paid invoice with ${formatCurrencyMinor(remainingBalanceMinor, 'INR')} remaining due, and activate this gym tenant immediately.`
                        : 'Confirming will verify payment, issue the Paid invoice (₹0 due), and activate this gym tenant immediately.'}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#1E2328]">
            {showPaidConfirmStep ? (
              <button
                type="button"
                onClick={() => setShowPaidConfirmStep(false)}
                disabled={submitting}
                className="min-h-[40px] px-4 rounded-xl bg-[#181C21] hover:bg-[#222830] text-xs font-semibold text-[#D5DCE2] cursor-pointer disabled:opacity-50"
              >
                Edit Details
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[40px] px-4 rounded-xl bg-[#181C21] hover:bg-[#222830] text-xs font-semibold text-[#D5DCE2] cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={submitting || activePlans.length === 0}
              data-testid={
                showPaidConfirmStep
                  ? 'confirm-paid-onboarding-btn'
                  : 'submit-create-tenant-btn'
              }
              className="min-h-[40px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {submitting
                ? form.subscriptionMode === 'PAID'
                  ? 'Verifying & Activating...'
                  : 'Creating Tenant...'
                : form.subscriptionMode === 'PAID'
                  ? showPaidConfirmStep
                    ? 'Confirm Payment & Activate Tenant'
                    : 'Review & Verify Payment'
                  : 'Create Gym Tenant'}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}
