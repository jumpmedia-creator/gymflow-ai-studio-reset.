import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  CreditCard,
  Download,
  MessageSquare,
  Minus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  BillingInterval,
  GymEntitlementOverride,
  PlanChangeRequestRecord,
  PlanChangeRequestStatus,
  PlanChangeWelcomeNotification,
  ResolvedGymEntitlements,
  SaaSPlanDefinition,
  SaasInvoiceRecord,
  SaasPaymentMethod,
  SaasPaymentRecord,
  SaasRenewalEligibility,
  SaasSubscription,
  UserRole,
  WhatsAppCreditPack,
  WhatsAppCreditTransaction,
  WhatsAppWalletRecord,
} from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';
import {
  ENTITLEMENT_FEATURE_METADATA,
  getPlanPriceMinor,
} from '../../services/entitlements/entitlementService';
import {
  formatBillingIntervalLabel,
  type SaasDisplayStatus,
  type SaasPlanChangeQuote,
} from '../../services/calculations/saasBillingCalculations';
import { downloadInvoicePdf } from '../../utils/invoicePdf';
import {
  buildSaasInvoicePdfPayload,
  formatSaasInvoiceStatusLabel,
  resolveInvoiceDisplayNumber,
  type ShareableSaasInvoice,
} from '../../utils/saasBillingExportAndShare';
import {
  formatBillingTenureShort,
  formatPlanMemberLimitLabel,
} from '../../utils/gymOwnerWorkspace';
import { SaasWhatsAppShareModal } from '../platform/SaasInvoiceDetailsModal';

interface ReconciledOwnerSaasInvoice extends SaasInvoiceRecord {
  balanceDueMinor?: number;
  paidDateIso?: string | null;
  isOverdue?: boolean;
  displayStatus?: SaasDisplayStatus;
}

interface SubscriptionOverviewResponse {
  gym: {
    id: string;
    gymCode?: string;
    name: string;
    address: string;
    city?: string;
    state?: string;
    status: string;
    phone?: string;
  };
  subscription: SaasSubscription | null;
  entitlements: ResolvedGymEntitlements | null;
  renewalEligibility?: SaasRenewalEligibility | null;
  override?: GymEntitlementOverride | null;
  availablePlans: SaaSPlanDefinition[];
  invoices: ReconciledOwnerSaasInvoice[];
  payments: SaasPaymentRecord[];
  whatsappWallet: WhatsAppWalletRecord;
  whatsappCreditPacks: WhatsAppCreditPack[];
  whatsappTransactions: WhatsAppCreditTransaction[];
  planChangeRequests?: PlanChangeRequestRecord[];
  planChangeNotifications?: PlanChangeWelcomeNotification[];
}

interface PlanChangeRequestPreviewData {
  quote: SaasPlanChangeQuote;
  targetPlan: SaaSPlanDefinition;
  requestedEnabledFeatures: Array<{ key: string; label: string }>;
  requestedLimits: {
    maxActiveMembers: number | null;
    maxStaff: number | null;
    maxBranches: number | null;
  };
  hasActiveRequest: boolean;
}

const REQUEST_STATUS_STYLE: Record<
  PlanChangeRequestStatus,
  { label: string; className: string }
> = {
  PENDING: {
    label: 'Pending Review',
    className: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  },
  PAYMENT_AWAITING_VERIFICATION: {
    label: 'Payment Awaiting Verification',
    className: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  },
  APPROVED: {
    label: 'Approved',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  },
  REJECTED: {
    label: 'Rejected',
    className: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  },
  CANCELLED: {
    label: 'Cancelled',
    className: 'bg-[#1D2329] text-[#9AA3AC] border-[#2C343D]',
  },
};

interface GymSubscriptionSectionProps {
  gymId: string;
  actorRole?: UserRole;
  onEntitlementsChanged?: () => void;
}

export function GymSubscriptionSection({
  gymId,
  actorRole = 'GYM_OWNER',
  onEntitlementsChanged,
}: GymSubscriptionSectionProps) {
  const [data, setData] = useState<SubscriptionOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [billingToggle, setBillingToggle] = useState<'MONTHLY' | 'YEARLY'>(
    'MONTHLY'
  );

  // Plan Change Request workflow state (replaces direct owner self-assignment)
  const [pendingPlanChange, setPendingPlanChange] =
    useState<SaaSPlanDefinition | null>(null);
  const [requestInterval, setRequestInterval] =
    useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [requestPreview, setRequestPreview] =
    useState<PlanChangeRequestPreviewData | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [requestPreviewError, setRequestPreviewError] = useState<string | null>(
    null
  );
  const [requestTxRef, setRequestTxRef] = useState('');
  const [requestPaymentMethod, setRequestPaymentMethod] =
    useState<SaasPaymentMethod>('UPI');
  const [requestNotes, setRequestNotes] = useState('');
  const [requestConfirmed, setRequestConfirmed] = useState(false);
  const [attachRefInput, setAttachRefInput] = useState('');
  const [attachRefMethod, setAttachRefMethod] =
    useState<SaasPaymentMethod>('UPI');
  const [attachingRef, setAttachingRef] = useState(false);
  const [cancellingRequestId, setCancellingRequestId] = useState<string | null>(
    null
  );

  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [confirmRenewOpen, setConfirmRenewOpen] = useState(false);
  const [renewPlanId, setRenewPlanId] = useState<string>('');
  const [renewInterval, setRenewInterval] =
    useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [renewRef, setRenewRef] = useState('');
  const [renewError, setRenewError] = useState<string | null>(null);
  const [purchasingPackId, setPurchasingPackId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [shareInvoice, setShareInvoice] =
    useState<ShareableSaasInvoice | null>(null);

  const loadSubscription = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<SubscriptionOverviewResponse>(
        `/api/gym/${gymId}/subscription`
      );
      setData(res);
      if (res.subscription?.billingInterval === 'YEARLY') {
        setBillingToggle('YEARLY');
      } else {
        setBillingToggle('MONTHLY');
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load subscription details.'
      );
    } finally {
      setLoading(false);
    }
  }, [gymId]);

  useEffect(() => {
    void loadSubscription();
  }, [loadSubscription]);

  const selectableRenewalPlans = useMemo(
    () =>
      (data?.availablePlans ?? []).filter(
        (p) => p.isActive && !p.isCustomEnterprise
      ),
    [data?.availablePlans]
  );

  const openRenewModal = () => {
    const currentPlanId =
      data?.entitlements?.planId ?? data?.subscription?.planId ?? '';
    const defaultPlan =
      selectableRenewalPlans.find((p) => p.id === currentPlanId)?.id ??
      selectableRenewalPlans[0]?.id ??
      '';
    setRenewPlanId(defaultPlan);
    setRenewInterval(
      data?.subscription?.billingInterval === 'YEARLY' ? 'YEARLY' : 'MONTHLY'
    );
    setRenewRef('');
    setRenewError(null);
    setConfirmRenewOpen(true);
  };

  const loadPlanChangePreview = useCallback(
    async (planId: string, interval: 'MONTHLY' | 'YEARLY') => {
      setLoadingPreview(true);
      setRequestPreviewError(null);
      try {
        const res = await apiFetch<PlanChangeRequestPreviewData>(
          `/api/gym/${gymId}/plan-change-requests/preview`,
          {
            method: 'POST',
            body: {
              targetPlanId: planId,
              billingInterval: interval,
            },
          }
        );
        setRequestPreview(res);
      } catch (err) {
        setRequestPreview(null);
        setRequestPreviewError(
          err instanceof ApiError
            ? err.message
            : 'Unable to calculate plan change preview.'
        );
      } finally {
        setLoadingPreview(false);
      }
    },
    [gymId]
  );

  const openRequestPlanChangeModal = (plan: SaaSPlanDefinition) => {
    setPendingPlanChange(plan);
    setRequestInterval(billingToggle);
    setRequestTxRef('');
    setRequestPaymentMethod('UPI');
    setRequestNotes('');
    setRequestConfirmed(false);
    setRequestPreview(null);
    setRequestPreviewError(null);
    void loadPlanChangePreview(plan.id, billingToggle);
  };

  const handleSubmitPlanChangeRequest = async () => {
    if (!pendingPlanChange || submitting || !requestConfirmed) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    setRequestPreviewError(null);
    try {
      const res = await apiFetch<{
        request: PlanChangeRequestRecord;
      }>(`/api/gym/${gymId}/plan-change-requests`, {
        method: 'POST',
        body: {
          targetPlanId: pendingPlanChange.id,
          billingInterval: requestInterval,
          transactionReference: requestTxRef.trim() || undefined,
          paymentMethod: requestTxRef.trim() ? requestPaymentMethod : undefined,
          notes: requestNotes.trim() || undefined,
          confirmExplicit: true,
        },
      });
      setNotice(
        `Plan change request ${res.request.requestNumber} submitted for ${res.request.requestedPlanName} (${formatBillingIntervalLabel(res.request.requestedBillingInterval)}). Super Admin will review and process your request.`
      );
      setPendingPlanChange(null);
      setRequestPreview(null);
      await loadSubscription();
      onEntitlementsChanged?.();
    } catch (err) {
      setRequestPreviewError(
        err instanceof ApiError
          ? err.message
          : 'Failed to submit plan change request.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleAttachPaymentRef = async (requestId: string) => {
    if (!attachRefInput.trim() || attachingRef) return;
    setAttachingRef(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ request: PlanChangeRequestRecord }>(
        `/api/gym/${gymId}/plan-change-requests/${requestId}/payment-reference`,
        {
          method: 'POST',
          body: {
            transactionReference: attachRefInput.trim(),
            paymentMethod: attachRefMethod,
          },
        }
      );
      setAttachRefInput('');
      setNotice(
        `Payment reference ${res.request.transactionReference} submitted for ${res.request.requestNumber}. Status updated to Payment Awaiting Verification.`
      );
      await loadSubscription();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to submit payment reference.'
      );
    } finally {
      setAttachingRef(false);
    }
  };

  const handleCancelPlanChangeRequest = async (requestId: string) => {
    if (cancellingRequestId) return;
    setCancellingRequestId(requestId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ request: PlanChangeRequestRecord }>(
        `/api/gym/${gymId}/plan-change-requests/${requestId}/cancel`,
        { method: 'POST' }
      );
      setNotice(`Plan change request ${res.request.requestNumber} has been cancelled.`);
      await loadSubscription();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to cancel plan change request.'
      );
    } finally {
      setCancellingRequestId(null);
    }
  };

  const handleCancelSubscription = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/gym/${gymId}/subscription/cancel`, {
        method: 'POST',
        body: { reason: 'Owner requested cancellation at period end' },
      });
      setConfirmCancelOpen(false);
      setNotice(
        'Cancellation scheduled for end of current billing period. Your gym data will remain safely preserved.'
      );
      await loadSubscription();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Cancellation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenewSubscription = async () => {
    if (submitting) return;
    const trimmedRef = renewRef.trim();
    if (actorRole === 'GYM_OWNER' && trimmedRef.length < 4) {
      setRenewError(
        'Enter a valid UPI / bank payment reference number (at least 4 characters).'
      );
      return;
    }

    setSubmitting(true);
    setRenewError(null);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        pendingVerification?: boolean;
      }>(`/api/gym/${gymId}/subscription/renew`, {
        method: 'POST',
        body: {
          targetPlanId: renewPlanId || undefined,
          billingInterval: renewInterval as BillingInterval,
          paymentMethod: 'UPI',
          transactionReference: trimmedRef || undefined,
          confirmExplicit: true,
        },
      });
      setConfirmRenewOpen(false);
      setRenewRef('');
      setNotice(
        res.pendingVerification
          ? 'Renewal payment submitted and marked Pending Verification. Super Admin will verify your UPI reference and activate the updated plan.'
          : 'Subscription renewed successfully. Invoice and payment receipt recorded.'
      );
      await loadSubscription();
      onEntitlementsChanged?.();
    } catch (err) {
      setRenewError(
        err instanceof ApiError ? err.message : 'Renewal request failed.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const [selectedRefPack, setSelectedRefPack] =
    useState<WhatsAppCreditPack | null>(null);
  const [waPaymentRef, setWaPaymentRef] = useState('');

  const handlePurchaseCredits = async (
    pack: WhatsAppCreditPack,
    paymentReference?: string
  ) => {
    if (purchasingPackId) return;
    if (pack.priceMinor > 19900 && (!paymentReference || paymentReference.trim().length < 4)) {
      setSelectedRefPack(pack);
      setError(null);
      return;
    }
    setPurchasingPackId(pack.id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ purchase?: { status: string; paymentReference?: string | null } }>(
        `/api/gym/${gymId}/whatsapp/credits/purchase`,
        {
          method: 'POST',
          body: {
            packId: pack.id,
            paymentReference: paymentReference?.trim() || undefined,
            idempotencyKey: `sub-wap-${pack.id}-${Date.now()}`,
          },
        }
      );
      if (res.purchase?.status === 'PENDING_BILLING_ADDON') {
        setNotice(
          `${pack.label} attached to your next subscription payment. Credits will be added once that subscription payment is verified.`
        );
      } else if (res.purchase?.status === 'NEEDS_ADMIN_RESOLUTION') {
        setNotice(
          `${pack.label} recorded as Needs Admin Resolution because the subscription is inactive/cancelled.`
        );
      } else {
        setNotice(
          `${pack.label} submitted with payment reference ${res.purchase?.paymentReference ?? paymentReference}. Credits will be added once verified by Super Admin.`
        );
      }
      setSelectedRefPack(null);
      setWaPaymentRef('');
      await loadSubscription();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Failed to submit credit purchase.'
      );
    } finally {
      setPurchasingPackId(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-36 rounded-2xl bg-[#111315] border border-[#1E2328]" />
        <div className="h-64 rounded-2xl bg-[#111315] border border-[#1E2328]" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-2xl bg-[#111315] border border-[#1E2328] p-6 text-sm text-rose-300 flex items-center justify-between gap-3">
        <span>{error ?? 'Unable to load subscription information.'}</span>
        <button
          type="button"
          onClick={() => void loadSubscription()}
          className="min-h-[36px] px-3 rounded-lg bg-[#1A2026] text-xs font-semibold text-[#F5F7F6] cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const {
    subscription,
    entitlements,
    renewalEligibility,
    override,
    availablePlans,
    invoices,
    payments,
    whatsappWallet,
    whatsappCreditPacks,
  } = data;

  const usagePct = (used: number, max: number | null) =>
    max === null
      ? 0
      : Math.min(100, Math.round((used / Math.max(1, max)) * 100));

  const selectedRenewPlan =
    selectableRenewalPlans.find((p) => p.id === renewPlanId) ??
    selectableRenewalPlans[0] ??
    null;
  const selectedRenewPriceMinor = selectedRenewPlan
    ? getPlanPriceMinor(
        selectedRenewPlan,
        renewInterval,
        entitlements?.planId === selectedRenewPlan.id ? override ?? null : null
      )
    : subscription?.priceMinor ?? 0;

  const canRenew = renewalEligibility ? renewalEligibility.eligible : true;
  const hasPendingRenewal = Boolean(renewalEligibility?.hasPendingRenewal);

  return (
    <div className="space-y-6" data-testid="gym-subscription-section">
      {notice && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs font-medium text-emerald-300 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs font-medium text-rose-300">
          {error}
        </div>
      )}

      {/* Current Subscription Summary */}
      <section className="rounded-2xl bg-[#111315] border border-[#1E2328] p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-mono uppercase tracking-wider text-[#7E8790]">
                {data.gym.name} · {data.gym.gymCode || data.gym.id}
              </span>
              <span
                className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-md ${
                  subscription?.status === 'ACTIVE'
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : subscription?.status === 'TRIAL'
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'bg-rose-500/15 text-rose-300'
                }`}
              >
                {subscription?.status ?? 'TRIAL'}
              </span>
              {entitlements?.isTrial && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-amber-300">
                  {entitlements.trialDaysRemaining <= 0
                    ? 'Free trial ends today'
                    : entitlements.trialDaysRemaining === 1
                      ? '1 day left in free trial'
                      : `${entitlements.trialDaysRemaining} days left in free trial`}
                </span>
              )}
              {entitlements?.isInGracePeriod && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300">
                  Grace period · {entitlements.graceDaysRemaining}d remaining
                </span>
              )}
            </div>
            <h2 className="text-xl font-bold text-[#F5F7F6]">
              {entitlements?.planName ?? subscription?.planName ?? 'Gym Plan'}
            </h2>
            <p className="text-xs text-[#8C949C]">
              Tenure:{' '}
              <span className="text-[#E5EAE8] font-medium">
                {formatBillingTenureShort(
                  subscription?.billingInterval ?? 'MONTHLY'
                )}
              </span>{' '}
              · Price:{' '}
              <span className="text-[#E5EAE8] font-mono font-semibold">
                {formatCurrencyMinor(subscription?.priceMinor ?? 0)}
              </span>{' '}
              (before GST) · Expiry / Renewal Date:{' '}
              <span className="text-[#E5EAE8] font-mono">
                {subscription?.endDateIso
                  ? formatDisplayDate(subscription.endDateIso)
                  : '—'}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasPendingRenewal ? (
              <span
                data-testid="renewal-pending-badge"
                className="min-h-[38px] px-3.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-300 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Pending Verification</span>
              </span>
            ) : (
              <button
                type="button"
                disabled={!canRenew}
                onClick={openRenewModal}
                data-testid="renew-subscription-btn"
                className="min-h-[38px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 disabled:cursor-not-allowed text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Renew Subscription</span>
              </button>
            )}
            {subscription &&
              !subscription.cancelAtPeriodEnd &&
              subscription.status !== 'CANCELLED' && (
                <button
                  type="button"
                  onClick={() => setConfirmCancelOpen(true)}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#181C21] hover:bg-[#222830] border border-[#2A3139] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
                >
                  Cancel at Period End
                </button>
              )}
          </div>
        </div>

        {/* Pending Verification Banner */}
        {hasPendingRenewal && renewalEligibility && (
          <div
            data-testid="pending-verification-banner"
            className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5"
          >
            <Clock className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold text-amber-100">
                Renewal Payment Pending Verification
              </p>
              <p className="text-amber-200/90">
                Reference{' '}
                <span className="font-mono font-semibold text-amber-100">
                  {renewalEligibility.pendingTransactionReference || '—'}
                </span>
                {typeof renewalEligibility.pendingAmountMinor === 'number' && (
                  <>
                    {' '}
                    for{' '}
                    <span className="font-mono font-semibold text-amber-100">
                      {formatCurrencyMinor(
                        renewalEligibility.pendingAmountMinor
                      )}
                    </span>
                  </>
                )}
                {renewalEligibility.pendingPlanName && (
                  <>
                    {' '}
                    ({renewalEligibility.pendingPlanName} ·{' '}
                    {formatBillingTenureShort(
                      renewalEligibility.pendingBillingInterval ?? 'MONTHLY'
                    )}
                    )
                  </>
                )}{' '}
                is awaiting Super Admin verification. Your subscription plan and
                expiry date will update immediately once verified.
              </p>
            </div>
          </div>
        )}

        {/* Renewal Window Info Banner when not eligible yet */}
        {!hasPendingRenewal && renewalEligibility && !renewalEligibility.eligible && (
          <div
            data-testid="renewal-ineligible-banner"
            className="rounded-xl bg-[#0D1013] border border-[#222830] px-3.5 py-2.5 text-xs text-[#9AA4AE] flex items-center gap-2"
          >
            <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{renewalEligibility.reason}</span>
          </div>
        )}

        {subscription?.scheduledPlanName && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 text-xs text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
            <span>
              Scheduled downgrade to{' '}
              <strong>{subscription.scheduledPlanName}</strong> effective{' '}
              <span className="font-mono">
                {subscription.scheduledChangeDateIso}
              </span>
              . All existing data remains preserved.
            </span>
          </div>
        )}

        {subscription?.cancelAtPeriodEnd && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 text-xs text-rose-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
            <span>
              Cancellation scheduled for{' '}
              <span className="font-mono">{subscription.endDateIso}</span>. No
              automatic charges will occur and your gym records remain
              preserved.
            </span>
          </div>
        )}

        {/* Usage vs Plan Limits */}
        {entitlements && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[#1E2328]">
            {[
              {
                label: 'Active Members',
                used: entitlements.usage.activeMembers,
                max: entitlements.limits.maxActiveMembers,
              },
              {
                label: 'Staff Accounts',
                used: entitlements.usage.staff,
                max: entitlements.limits.maxStaff,
              },
              {
                label: 'Branches',
                used: entitlements.usage.branches,
                max: entitlements.limits.maxBranches,
              },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#8C949C]">{item.label}</span>
                  <span className="font-mono font-semibold text-[#F5F7F6]">
                    {item.used} / {item.max === null ? 'Unlimited' : item.max}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[#1C2127] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all"
                    style={{
                      width:
                        item.max === null
                          ? '20%'
                          : `${Math.max(4, usagePct(item.used, item.max))}%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Authoritative Subscription Plan Comparison Table */}
      <section
        data-testid="subscription-comparison-table"
        className="rounded-2xl bg-[#111315] border border-[#1E2328] p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[#F5F7F6]">
              Subscription Plan Comparison
            </h3>
            <p className="text-xs text-[#8C949C]">
              Compare monthly &amp; annual pricing, member limits, and included
              features. Pricing shown in INR before GST.
            </p>
          </div>
          {override && (
            <span className="self-start sm:self-auto px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-medium text-emerald-300">
              Custom Admin override active on current plan
            </span>
          )}
        </div>

        <div className="overflow-x-auto -mx-2 px-2">
          <table className="w-full min-w-[640px] text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#1E242B]">
                <th className="py-3 pr-4 text-[11px] font-semibold uppercase tracking-wider text-[#7E8790] w-48">
                  Plan &amp; Capability
                </th>
                {availablePlans.map((plan) => {
                  const isCurrent = entitlements?.planId === plan.id;
                  return (
                    <th
                      key={plan.id}
                      data-testid={`comparison-col-${plan.code.toLowerCase()}`}
                      className={`py-3 px-3 text-center align-top rounded-t-xl ${
                        isCurrent
                          ? 'bg-emerald-500/10 border-x border-t border-emerald-500/30'
                          : ''
                      }`}
                    >
                      <div className="flex flex-col items-center gap-1">
                        <span className="text-sm font-bold text-[#F5F7F6]">
                          {plan.name}
                        </span>
                        {isCurrent && (
                          <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-[10px] font-mono font-bold text-emerald-300">
                            CURRENT PLAN
                          </span>
                        )}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A1F24]">
              {/* Monthly Price */}
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#CFD5DB]">
                  Monthly Price
                </td>
                {availablePlans.map((plan) => {
                  const isCurrent = entitlements?.planId === plan.id;
                  const monthlyMinor = getPlanPriceMinor(
                    plan,
                    'MONTHLY',
                    isCurrent ? override ?? null : null
                  );
                  return (
                    <td
                      key={plan.id}
                      className={`py-2.5 px-3 text-center font-mono font-semibold text-[#F5F7F6] ${
                        isCurrent
                          ? 'bg-emerald-500/8 border-x border-emerald-500/30'
                          : ''
                      }`}
                    >
                      {plan.isCustomEnterprise && monthlyMinor === 0
                        ? 'Custom'
                        : `${formatCurrencyMinor(monthlyMinor)}/mo`}
                    </td>
                  );
                })}
              </tr>

              {/* Annual Price */}
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#CFD5DB]">
                  Annual Price (365 days)
                </td>
                {availablePlans.map((plan) => {
                  const isCurrent = entitlements?.planId === plan.id;
                  const annualMinor = getPlanPriceMinor(
                    plan,
                    'YEARLY',
                    isCurrent ? override ?? null : null
                  );
                  return (
                    <td
                      key={plan.id}
                      className={`py-2.5 px-3 text-center font-mono font-semibold text-[#F5F7F6] ${
                        isCurrent
                          ? 'bg-emerald-500/8 border-x border-emerald-500/30'
                          : ''
                      }`}
                    >
                      {plan.isCustomEnterprise && annualMinor === 0
                        ? 'Custom'
                        : `${formatCurrencyMinor(annualMinor)}/yr`}
                    </td>
                  );
                })}
              </tr>

              {/* Active Member Limit */}
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#CFD5DB]">
                  Active Members
                </td>
                {availablePlans.map((plan) => {
                  const isCurrent = entitlements?.planId === plan.id;
                  const limitLabel =
                    isCurrent && entitlements
                      ? entitlements.limits.maxActiveMembers === null
                        ? plan.isCustomEnterprise
                          ? 'Configurable'
                          : 'Unlimited'
                        : `Up to ${entitlements.limits.maxActiveMembers.toLocaleString('en-IN')}`
                      : formatPlanMemberLimitLabel(plan);
                  return (
                    <td
                      key={plan.id}
                      className={`py-2.5 px-3 text-center text-[#D6DCE2] ${
                        isCurrent
                          ? 'bg-emerald-500/8 border-x border-emerald-500/30 font-semibold'
                          : ''
                      }`}
                    >
                      {limitLabel}
                    </td>
                  );
                })}
              </tr>

              {/* Staff Limit */}
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#CFD5DB]">
                  Staff Accounts
                </td>
                {availablePlans.map((plan) => {
                  const isCurrent = entitlements?.planId === plan.id;
                  const staffMax =
                    isCurrent && entitlements
                      ? entitlements.limits.maxStaff
                      : plan.maxStaff;
                  return (
                    <td
                      key={plan.id}
                      className={`py-2.5 px-3 text-center text-[#9AA4AE] ${
                        isCurrent
                          ? 'bg-emerald-500/8 border-x border-emerald-500/30 text-[#E5EAE8]'
                          : ''
                      }`}
                    >
                      {plan.isCustomEnterprise && staffMax === null
                        ? 'Configurable'
                        : staffMax === null
                          ? 'Unlimited'
                          : `Up to ${staffMax}`}
                    </td>
                  );
                })}
              </tr>

              {/* Feature Availability Matrix */}
              {ENTITLEMENT_FEATURE_METADATA.map((meta) => (
                <tr key={meta.key}>
                  <td className="py-2.5 pr-4 text-[#B8C0C8]">{meta.label}</td>
                  {availablePlans.map((plan) => {
                    const isCurrent = entitlements?.planId === plan.id;
                    const enabled =
                      isCurrent && entitlements
                        ? Boolean(entitlements.features[meta.key])
                        : Boolean(plan.features[meta.key]);
                    return (
                      <td
                        key={plan.id}
                        className={`py-2.5 px-3 text-center ${
                          isCurrent
                            ? 'bg-emerald-500/8 border-x border-emerald-500/30'
                            : ''
                        }`}
                      >
                        {enabled ? (
                          <span
                            aria-label={`${meta.label} included in ${plan.name}`}
                            className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-400"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </span>
                        ) : (
                          <span
                            aria-label={`${meta.label} not included in ${plan.name}`}
                            className="inline-flex items-center justify-center text-[#555F69]"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="text-[11px] text-[#7E8790]">
          Feature access and member limits are enforced automatically from your
          active plan. For Enterprise plans or custom limits, contact Super
          Admin.
        </p>
      </section>

      {/* Request Plan Change Section (Owner Submits Request -> Super Admin Verifies & Approves) */}
      {(() => {
        const planRequests = data.planChangeRequests ?? [];
        const activePlanRequest =
          planRequests.find(
            (r) =>
              r.status === 'PENDING' ||
              r.status === 'PAYMENT_AWAITING_VERIFICATION'
          ) ?? null;

        return (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#F5F7F6]">
                  Request Plan Change
                </h3>
                <p className="text-xs text-[#8C949C]">
                  Submit an upgrade or downgrade request for{' '}
                  <strong>{data.gym.name}</strong>. Super Admin verifies paid
                  upgrades and applies plan changes with zero data loss.
                </p>
              </div>
              <div className="inline-flex rounded-xl bg-[#111315] border border-[#222830] p-1 self-start">
                <button
                  type="button"
                  onClick={() => setBillingToggle('MONTHLY')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    billingToggle === 'MONTHLY'
                      ? 'bg-emerald-500 text-[#04140A]'
                      : 'text-[#9AA3AC] hover:text-[#F5F7F6]'
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setBillingToggle('YEARLY')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    billingToggle === 'YEARLY'
                      ? 'bg-emerald-500 text-[#04140A]'
                      : 'text-[#9AA3AC] hover:text-[#F5F7F6]'
                  }`}
                >
                  Annual (365 days · Save 2 mo)
                </button>
              </div>
            </div>

            {/* Active Plan Change Request Banner */}
            {activePlanRequest && (
              <div
                data-testid="active-plan-change-request-banner"
                className="rounded-2xl bg-[#11171A] border border-emerald-500/35 p-4 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-emerald-400">
                        {activePlanRequest.requestNumber}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold border ${REQUEST_STATUS_STYLE[activePlanRequest.status].className}`}
                      >
                        {REQUEST_STATUS_STYLE[activePlanRequest.status].label}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-[#F5F7F6] mt-1">
                      {activePlanRequest.currentPlanName} →{' '}
                      {activePlanRequest.requestedPlanName} (
                      {formatBillingIntervalLabel(
                        activePlanRequest.requestedBillingInterval
                      )}
                      )
                    </p>
                    <p className="text-xs text-[#9AA3AC] mt-0.5">
                      Payable:{' '}
                      <span className="font-mono font-bold text-[#F5F7F6]">
                        {formatCurrencyMinor(activePlanRequest.amountPayableMinor)}
                      </span>
                      {activePlanRequest.transactionReference
                        ? ` · Ref: ${activePlanRequest.transactionReference}`
                        : ''}
                      {' · Requested on '}
                      {formatDisplayDate(activePlanRequest.requestedDateIso)}
                    </p>
                  </div>

                  {actorRole === 'GYM_OWNER' && (
                    <button
                      type="button"
                      data-testid="cancel-plan-change-request-btn"
                      disabled={cancellingRequestId === activePlanRequest.id}
                      onClick={() =>
                        void handleCancelPlanChangeRequest(activePlanRequest.id)
                      }
                      className="min-h-[36px] px-3.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-xs font-semibold text-rose-300 cursor-pointer self-start sm:self-center disabled:opacity-50"
                    >
                      {cancellingRequestId === activePlanRequest.id
                        ? 'Cancelling...'
                        : 'Cancel Request'}
                    </button>
                  )}
                </div>

                {/* Allow owner to submit/update payment reference if paid upgrade is not yet verified */}
                {actorRole === 'GYM_OWNER' &&
                  activePlanRequest.requiresPaymentVerification &&
                  activePlanRequest.amountPayableMinor > 0 &&
                  activePlanRequest.paymentVerificationState !== 'VERIFIED' && (
                    <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-3 flex flex-col sm:flex-row sm:items-end gap-2.5">
                      <div className="flex-1 min-w-0">
                        <label className="block text-[11px] font-medium text-[#9AA3AC] mb-1">
                          {activePlanRequest.transactionReference
                            ? 'Update Payment Reference (UTR / Receipt)'
                            : 'Submit Payment Reference (UTR / Receipt)'}
                        </label>
                        <input
                          type="text"
                          value={attachRefInput}
                          onChange={(e) => setAttachRefInput(e.target.value)}
                          placeholder="e.g. UTR9876543210"
                          className="w-full min-h-[36px] px-3 rounded-lg bg-[#14181C] border border-[#2A323A] text-xs font-mono text-[#F5F7F6]"
                        />
                      </div>
                      <div className="sm:w-36">
                        <label className="block text-[11px] font-medium text-[#9AA3AC] mb-1">
                          Method
                        </label>
                        <select
                          value={attachRefMethod}
                          onChange={(e) =>
                            setAttachRefMethod(e.target.value as SaasPaymentMethod)
                          }
                          className="w-full min-h-[36px] px-2.5 rounded-lg bg-[#14181C] border border-[#2A323A] text-xs text-[#F5F7F6]"
                        >
                          <option value="UPI">UPI</option>
                          <option value="BANK_TRANSFER">Bank Transfer</option>
                          <option value="CARD">Card</option>
                          <option value="CASH">Cash</option>
                          <option value="OTHER">Other</option>
                        </select>
                      </div>
                      <button
                        type="button"
                        disabled={attachingRef || attachRefInput.trim().length < 3}
                        onClick={() =>
                          void handleAttachPaymentRef(activePlanRequest.id)
                        }
                        className="min-h-[36px] px-3.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold cursor-pointer disabled:opacity-45 shrink-0"
                      >
                        {attachingRef ? 'Submitting...' : 'Submit Reference'}
                      </button>
                    </div>
                  )}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
              {availablePlans.map((plan) => {
                const isCurrent = entitlements?.planId === plan.id;
                const isSameCycle =
                  isCurrent && subscription?.billingInterval === billingToggle;
                const priceMinor = getPlanPriceMinor(
                  plan,
                  billingToggle,
                  isCurrent ? override ?? null : null
                );
                const disabled =
                  isSameCycle ||
                  Boolean(activePlanRequest) ||
                  actorRole !== 'GYM_OWNER';

                return (
                  <div
                    key={plan.id}
                    data-testid={`plan-card-${plan.code.toLowerCase()}`}
                    className={`rounded-2xl p-4 flex flex-col justify-between gap-4 border ${
                      isCurrent
                        ? 'bg-[#121816] border-emerald-500/45'
                        : 'bg-[#111315] border-[#1E2328]'
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-sm font-bold text-[#F5F7F6]">
                          {plan.name}
                        </h4>
                        {isCurrent && (
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
                            CURRENT
                          </span>
                        )}
                      </div>
                      <div>
                        {plan.isCustomEnterprise && priceMinor === 0 ? (
                          <p className="text-xl font-bold text-[#F5F7F6]">Custom</p>
                        ) : (
                          <div className="flex items-baseline gap-1">
                            <span className="text-xl font-bold font-mono text-[#F5F7F6]">
                              {formatCurrencyMinor(priceMinor)}
                            </span>
                            <span className="text-[11px] text-[#7E8790]">
                              /{billingToggle === 'YEARLY' ? 'year' : 'month'}
                            </span>
                          </div>
                        )}
                        <p className="text-[11px] text-[#8C949C] mt-1">
                          {formatPlanMemberLimitLabel(plan)} active members
                        </p>
                      </div>
                    </div>

                    {plan.isCustomEnterprise ? (
                      <div className="rounded-xl bg-[#0D1013] border border-[#1E2328] px-3 py-2 text-[11px] text-[#9AA3AC] text-center">
                        Contact Super Admin
                      </div>
                    ) : (
                      <button
                        type="button"
                        data-testid={`request-plan-change-${plan.code.toLowerCase()}`}
                        disabled={disabled}
                        onClick={() => openRequestPlanChangeModal(plan)}
                        title={
                          activePlanRequest
                            ? `Active request ${activePlanRequest.requestNumber} is already pending`
                            : undefined
                        }
                        className={`w-full min-h-[38px] px-3 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          isCurrent
                            ? 'bg-[#1A2026] text-[#CFD5DB] border border-[#2A3139]'
                            : 'bg-emerald-500 hover:bg-emerald-400 text-[#04140A]'
                        }`}
                      >
                        {isSameCycle
                          ? 'Current Plan'
                          : activePlanRequest
                            ? 'Request Pending'
                            : `Request ${plan.name}`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Plan Change Request History */}
            {planRequests.length > 0 && (
              <div className="rounded-2xl bg-[#111315] border border-[#1E2328] p-4 space-y-2.5">
                <h4 className="text-xs font-bold text-[#F5F7F6] uppercase tracking-wider">
                  Plan Change Request History
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs min-w-[600px]">
                    <thead>
                      <tr className="border-b border-[#1E2328] text-[11px] text-[#8C949C]">
                        <th className="py-2 pr-3 font-semibold">Request ID</th>
                        <th className="py-2 pr-3 font-semibold">Plan Change</th>
                        <th className="py-2 pr-3 font-semibold">Payable</th>
                        <th className="py-2 pr-3 font-semibold">Date</th>
                        <th className="py-2 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A1F24]">
                      {planRequests.slice(0, 8).map((r) => (
                        <tr key={r.id}>
                          <td className="py-2.5 pr-3 font-mono font-semibold text-[#F5F7F6]">
                            {r.requestNumber}
                          </td>
                          <td className="py-2.5 pr-3 text-[#CFD5DB]">
                            {r.currentPlanName} →{' '}
                            <span className="font-semibold text-[#F5F7F6]">
                              {r.requestedPlanName}
                            </span>{' '}
                            <span className="text-[11px] text-[#8C949C]">
                              ({formatBillingIntervalLabel(r.requestedBillingInterval)})
                            </span>
                            {r.rejectionReason && (
                              <p className="text-[11px] text-rose-300 mt-0.5">
                                Reason: {r.rejectionReason}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[#F5F7F6]">
                            {formatCurrencyMinor(r.amountPayableMinor)}
                          </td>
                          <td className="py-2.5 pr-3 text-[#9AA3AC]">
                            {formatDisplayDate(r.requestedDateIso)}
                          </td>
                          <td className="py-2.5">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-lg text-[10px] font-semibold border ${REQUEST_STATUS_STYLE[r.status].className}`}
                            >
                              {REQUEST_STATUS_STYLE[r.status].label}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        );
      })()}

      {/* Separate Prepaid WhatsApp Credits Section */}
      <section className="rounded-2xl bg-[#111315] border border-[#1E2328] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4 text-emerald-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#F5F7F6]">
                Prepaid WhatsApp Credits (Separate Wallet)
              </h3>
              <p className="text-xs text-[#8C949C]">
                Credits belong strictly to <strong>{data.gym.name}</strong> and
                are separate from your software subscription.
              </p>
            </div>
          </div>
          <div className="rounded-xl bg-[#0D1013] border border-[#1E2328] px-4 py-2 text-right">
            <p className="text-[10px] font-mono uppercase text-[#7E8790]">
              Available Credits
            </p>
            <p className="text-lg font-bold font-mono text-emerald-400">
              {whatsappWallet.balanceCredits.toLocaleString('en-IN')}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {whatsappCreditPacks.map((pack) => {
            const isNextBilling = pack.priceMinor <= 19900;
            return (
              <div
                key={pack.id}
                className="rounded-xl bg-[#0D1013] border border-[#1E2328] p-3.5 flex flex-col justify-between gap-3"
              >
                <div>
                  <p className="text-xs font-semibold text-[#F5F7F6]">
                    {pack.label}
                  </p>
                  <p className="text-lg font-bold font-mono text-emerald-400 mt-0.5">
                    {formatCurrencyMinor(pack.priceMinor)}
                  </p>
                  <p className="text-[10px] text-[#7E8790]">
                    {isNextBilling
                      ? 'Next subscription billing (credited after verification)'
                      : 'Requires payment ref & Super Admin verification'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={purchasingPackId === pack.id}
                  onClick={() => void handlePurchaseCredits(pack)}
                  className="w-full min-h-[34px] px-3 rounded-lg bg-[#181D23] hover:bg-emerald-500 hover:text-[#04140A] border border-[#262E36] text-xs font-semibold text-[#E5EAE8] transition-colors cursor-pointer"
                >
                  {purchasingPackId === pack.id
                    ? 'Submitting...'
                    : isNextBilling
                      ? 'Attach to Next Billing'
                      : 'Submit Payment Ref'}
                </button>
              </div>
            );
          })}
        </div>

        {selectedRefPack && (
          <div className="rounded-xl bg-[#0D1013] border border-emerald-500/35 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#F5F7F6]">
                Payment Reference for {selectedRefPack.label} (
                {formatCurrencyMinor(selectedRefPack.priceMinor)})
              </p>
              <button
                type="button"
                onClick={() => {
                  setSelectedRefPack(null);
                  setWaPaymentRef('');
                }}
                className="text-xs text-[#8C949C] hover:text-[#F5F7F6] cursor-pointer"
              >
                Cancel
              </button>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={waPaymentRef}
                onChange={(e) => setWaPaymentRef(e.target.value)}
                placeholder="Enter unique UTR / payment reference..."
                className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#111315] border border-[#242A2F] text-xs font-mono text-[#F5F7F6]"
              />
              <button
                type="button"
                disabled={purchasingPackId === selectedRefPack.id || waPaymentRef.trim().length < 4}
                onClick={() => void handlePurchaseCredits(selectedRefPack, waPaymentRef)}
                className="min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-[#04140A] text-xs font-bold cursor-pointer"
              >
                Submit for Verification
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Invoices & Payment History */}
      <section className="rounded-2xl bg-[#111315] border border-[#1E2328] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-bold text-[#F5F7F6]">
            Subscription Invoices &amp; Payment History
          </h3>
        </div>
        {invoices.length === 0 && payments.length === 0 ? (
          <p className="text-xs text-[#7E8790]">
            No invoices or payments recorded yet for this gym.
          </p>
        ) : (
          <div className="space-y-4">
            {invoices.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#1E2328] text-[11px] text-[#7E8790]">
                      <th className="py-2 pr-3 font-medium">Invoice</th>
                      <th className="py-2 pr-3 font-medium">Dates</th>
                      <th className="py-2 pr-3 font-medium">Amount</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A1F24]">
                    {invoices.map((inv) => {
                      const balanceDueMinor =
                        typeof inv.balanceDueMinor === 'number'
                          ? inv.balanceDueMinor
                          : Math.max(0, inv.totalMinor - inv.amountPaidMinor);
                      const displayStatus: SaasDisplayStatus =
                        inv.displayStatus ??
                        (balanceDueMinor === 0
                          ? 'PAID'
                          : inv.status === 'OVERDUE'
                            ? 'OVERDUE'
                            : inv.amountPaidMinor > 0
                              ? 'PARTIALLY_PAID'
                              : 'PENDING');
                      const isPaid =
                        balanceDueMinor === 0 && displayStatus === 'PAID';
                      const shareable: ShareableSaasInvoice = {
                        ...inv,
                        gymCode: data.gym.gymCode,
                        gymName: data.gym.name,
                        gymAddress: data.gym.address,
                        ownerPhone: data.gym.phone,
                        planName:
                          inv.planName ??
                          subscription?.planName ??
                          'Subscription',
                        billingInterval:
                          inv.billingInterval ??
                          subscription?.billingInterval ??
                          null,
                        balanceDueMinor,
                        paidDateIso: inv.paidDateIso ?? null,
                        isOverdue: Boolean(inv.isOverdue),
                        displayStatus,
                      };
                      const invoiceNumber = resolveInvoiceDisplayNumber(inv);
                      return (
                        <tr
                          key={inv.id}
                          data-testid={`owner-saas-invoice-${inv.id}`}
                        >
                          <td className="py-2.5 pr-3">
                            <p className="font-mono font-semibold text-[#E5EAE8]">
                              {invoiceNumber}
                            </p>
                            <p className="text-[11px] text-[#7E8790]">
                              {shareable.planName}
                            </p>
                          </td>
                          <td className="py-2.5 pr-3 text-[#9AA3AC] space-y-0.5">
                            {isPaid ? (
                              <>
                                <p className="text-emerald-300 font-medium">
                                  Paid{' '}
                                  {inv.paidDateIso
                                    ? formatDisplayDate(inv.paidDateIso)
                                    : '—'}
                                </p>
                                <p className="text-[11px] text-[#737D87]">
                                  Original due{' '}
                                  {formatDisplayDate(inv.dueDateIso)}
                                </p>
                              </>
                            ) : (
                              <>
                                <p
                                  className={
                                    inv.isOverdue
                                      ? 'text-rose-300 font-medium'
                                      : 'text-[#CFD5DB]'
                                  }
                                >
                                  Due {formatDisplayDate(inv.dueDateIso)}
                                </p>
                                {inv.createdAtIso && (
                                  <p className="text-[11px] text-[#737D87]">
                                    Issued {formatDisplayDate(inv.createdAtIso)}
                                  </p>
                                )}
                              </>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums">
                            <p className="font-semibold text-[#F5F7F6]">
                              {formatCurrencyMinor(inv.totalMinor)}
                            </p>
                            {balanceDueMinor > 0 && inv.amountPaidMinor > 0 && (
                              <p className="text-[11px] text-amber-300">
                                Bal {formatCurrencyMinor(balanceDueMinor)}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                                isPaid
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : displayStatus === 'OVERDUE'
                                    ? 'bg-rose-500/15 text-rose-300'
                                    : 'bg-amber-500/15 text-amber-300'
                              }`}
                            >
                              {formatSaasInvoiceStatusLabel(displayStatus)}
                            </span>
                          </td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                data-testid={`owner-invoice-download-${inv.id}`}
                                onClick={() => {
                                  const payload = buildSaasInvoicePdfPayload({
                                    invoice: shareable,
                                    linkedPayments: payments,
                                  });
                                  const { filename } =
                                    downloadInvoicePdf(payload);
                                  setNotice(`Downloaded ${filename}`);
                                }}
                                className="min-h-[30px] px-2.5 rounded-lg bg-[#161B20] hover:bg-[#1E252C] border border-[#262E36] text-[11px] font-semibold text-[#E5EAE8] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Download
                                  className="w-3 h-3"
                                  aria-hidden="true"
                                />
                                <span>PDF</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`owner-invoice-share-${inv.id}`}
                                onClick={() => setShareInvoice(shareable)}
                                className="min-h-[30px] px-2.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-[11px] font-semibold text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <MessageSquare
                                  className="w-3 h-3"
                                  aria-hidden="true"
                                />
                                <span>Share</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {payments.length > 0 && (
              <div className="overflow-x-auto pt-2 border-t border-[#1E2328]">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7E8790] mb-2">
                  Payment Receipts
                </p>
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#1E2328] text-[11px] text-[#7E8790]">
                      <th className="py-2 pr-3 font-medium">Reference</th>
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 pr-3 font-medium">Method / Plan</th>
                      <th className="py-2 pr-3 font-medium">Amount</th>
                      <th className="py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A1F24]">
                    {payments.map((p) => {
                      const isPendingVerification =
                        p.status === 'PENDING' ||
                        p.verificationStatus === 'PENDING_VERIFICATION';
                      return (
                        <tr key={p.id}>
                          <td className="py-2.5 pr-3 font-mono text-[#E5EAE8]">
                            {p.transactionReference || p.id}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[#9AA3AC]">
                            {formatDisplayDate(p.paymentDateIso)}
                          </td>
                          <td className="py-2.5 pr-3 text-[#CFD5DB]">
                            {p.paymentMethod ?? 'UPI'}
                            {p.requestedPlanName
                              ? ` · ${p.requestedPlanName} (${formatBillingTenureShort(
                                  p.requestedBillingInterval ?? 'MONTHLY'
                                )})`
                              : ` · ${p.category}`}
                          </td>
                          <td className="py-2.5 pr-3 font-mono font-semibold text-[#F5F7F6]">
                            {formatCurrencyMinor(p.amountMinor)}
                          </td>
                          <td className="py-2.5">
                            <span
                              className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                                isPendingVerification
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : p.status === 'SUCCESS'
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : 'bg-rose-500/15 text-rose-300'
                              }`}
                            >
                              {isPendingVerification
                                ? 'PENDING VERIFICATION'
                                : p.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      <SaasWhatsAppShareModal
        invoice={shareInvoice}
        linkedPayments={payments}
        recipientPhoneOverride={data.gym.phone ?? null}
        recipientNameOverride={data.gym.name}
        onClose={() => setShareInvoice(null)}
        onDownloaded={(filename) => setNotice(`Downloaded ${filename}`)}
      />

      {/* Request Plan Change Confirmation Modal */}
      {pendingPlanChange && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="request-plan-change-modal"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="w-full max-w-lg rounded-2xl bg-[#111315] border border-[#232A31] p-5 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-emerald-400">
                <Sparkles className="w-4 h-4" />
                <h3 className="text-sm font-bold text-[#F5F7F6]">
                  Request Plan Change — {pendingPlanChange.name}
                </h3>
              </div>
              <div className="inline-flex rounded-lg bg-[#0D1013] border border-[#222830] p-0.5">
                {(['MONTHLY', 'YEARLY'] as const).map((interval) => (
                  <button
                    key={interval}
                    type="button"
                    onClick={() => {
                      setRequestInterval(interval);
                      setRequestConfirmed(false);
                      void loadPlanChangePreview(pendingPlanChange.id, interval);
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      requestInterval === interval
                        ? 'bg-emerald-500 text-[#04140A]'
                        : 'text-[#9AA3AC] hover:text-white'
                    }`}
                  >
                    {interval === 'YEARLY' ? 'Annual' : 'Monthly'}
                  </button>
                ))}
              </div>
            </div>

            {requestPreviewError && (
              <div
                role="alert"
                className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300"
              >
                {requestPreviewError}
              </div>
            )}

            {loadingPreview ? (
              <div className="h-28 rounded-xl bg-[#0D1013] border border-[#1E2328] animate-pulse" />
            ) : requestPreview ? (
              <div className="space-y-3 text-xs">
                <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-3.5 space-y-2">
                  <div className="flex justify-between gap-2">
                    <span className="text-[#8C949C]">Current Plan</span>
                    <span className="text-[#CFD5DB]">
                      {requestPreview.quote.currentPlanName} (
                      {formatBillingIntervalLabel(
                        requestPreview.quote.currentBillingInterval
                      )}
                      )
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#8C949C]">Requested Plan</span>
                    <span className="font-semibold text-emerald-300">
                      {requestPreview.quote.targetPlanName} (
                      {formatBillingIntervalLabel(
                        requestPreview.quote.targetBillingInterval
                      )}
                      )
                    </span>
                  </div>
                  {requestPreview.quote.prorationCreditMinor > 0 && (
                    <div className="flex justify-between gap-2">
                      <span className="text-[#8C949C]">Proration Credit</span>
                      <span className="font-mono text-[#CFD5DB]">
                        -{formatCurrencyMinor(requestPreview.quote.prorationCreditMinor)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2 pt-1 border-t border-[#1E2328]">
                    <span className="text-[#8C949C] font-semibold">
                      Estimated Amount Payable
                    </span>
                    <span className="font-mono font-bold text-sm text-emerald-400">
                      {formatCurrencyMinor(requestPreview.quote.amountPayableMinor)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#9AA3AC]">
                    {requestPreview.quote.financialTreatmentNote}
                  </p>
                </div>

                {requestPreview.quote.addedFeatures.length > 0 && (
                  <div className="rounded-xl bg-emerald-500/5 border border-emerald-500/25 p-3">
                    <p className="text-[11px] font-semibold text-emerald-300 mb-1">
                      New Benefits Unlocked on Approval
                    </p>
                    <p className="text-[11px] text-emerald-100/90">
                      {requestPreview.quote.addedFeatures
                        .map((f) => f.label)
                        .join(' · ')}
                    </p>
                  </div>
                )}

                {requestPreview.quote.removedFeatures.length > 0 && (
                  <div className="rounded-xl bg-amber-500/5 border border-amber-500/25 p-3">
                    <p className="text-[11px] font-semibold text-amber-300 mb-1">
                      Features Not Included in {pendingPlanChange.name}
                    </p>
                    <p className="text-[11px] text-amber-100/90">
                      {requestPreview.quote.removedFeatures
                        .map((f) => f.label)
                        .join(' · ')}
                    </p>
                  </div>
                )}

                {requestPreview.quote.requiresPaymentVerification &&
                  requestPreview.quote.amountPayableMinor > 0 && (
                    <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-3.5 space-y-2.5">
                      <p className="text-[11px] font-semibold text-[#F5F7F6]">
                        Optional: Payment / UTR Reference (if already transferred)
                      </p>
                      <p className="text-[11px] text-[#8C949C]">
                        You may submit your UPI/bank reference now or after
                        creating this request. Super Admin verifies payment before
                        approving paid upgrades.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={requestTxRef}
                          onChange={(e) => setRequestTxRef(e.target.value)}
                          placeholder="UPI / Bank UTR (optional)"
                          className="sm:col-span-2 min-h-[36px] px-3 rounded-lg bg-[#14181C] border border-[#2A323A] text-xs font-mono text-[#F5F7F6]"
                        />
                        <select
                          value={requestPaymentMethod}
                          onChange={(e) =>
                            setRequestPaymentMethod(
                              e.target.value as SaasPaymentMethod
                            )
                          }
                          className="min-h-[36px] px-2.5 rounded-lg bg-[#14181C] border border-[#2A323A] text-xs text-[#F5F7F6]"
                        >
                          <option value="UPI">UPI</option>
                          <option value="BANK_TRANSFER">Bank Transfer</option>
                          <option value="CARD">Card</option>
                          <option value="CASH">Cash</option>
                          <option value="OTHER">Other</option>
                        </select>
                      </div>
                    </div>
                  )}

                <div>
                  <label className="block text-[11px] text-[#9AA3AC] mb-1">
                    Note for Super Admin (Optional)
                  </label>
                  <input
                    type="text"
                    value={requestNotes}
                    onChange={(e) => setRequestNotes(e.target.value)}
                    placeholder="Optional note about your gym's plan change"
                    className="w-full min-h-[36px] px-3 rounded-lg bg-[#0D1013] border border-[#262D34] text-xs text-[#F5F7F6]"
                  />
                </div>

                <label className="flex items-start gap-2.5 rounded-xl bg-[#0D1013] border border-[#22272B] p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requestConfirmed}
                    onChange={(e) => setRequestConfirmed(e.target.checked)}
                    className="mt-0.5 accent-emerald-500"
                  />
                  <span className="text-[11px] text-[#CFD5DB] leading-relaxed">
                    I confirm requesting a plan change for{' '}
                    <strong>{data.gym.name}</strong> to{' '}
                    <strong>
                      {pendingPlanChange.name} (
                      {formatBillingIntervalLabel(requestInterval)})
                    </strong>
                    . My current plan will remain active until Super Admin
                    verifies and approves this request.
                  </span>
                </label>
              </div>
            ) : null}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingPlanChange(null);
                  setRequestPreview(null);
                }}
                className="min-h-[38px] px-4 rounded-xl bg-[#181C21] border border-[#2A3139] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="submit-plan-change-request-btn"
                disabled={
                  submitting ||
                  loadingPreview ||
                  !requestPreview ||
                  !requestConfirmed
                }
                onClick={() => void handleSubmitPlanChangeRequest()}
                className="min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {submitting ? 'Submitting...' : 'Submit Plan Change Request'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Renew Subscription Modal (UPI Pending Verification Workflow) */}
      {confirmRenewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="renew-subscription-modal"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#111315] border border-[#232A31] p-5 space-y-4">
            <div className="flex items-center gap-2 text-emerald-400">
              <ShieldCheck className="w-4 h-4" />
              <h3 className="text-sm font-bold text-[#F5F7F6]">
                Renew Subscription — {data.gym.name}
              </h3>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#CFD5DB] mb-1">
                  Select Plan
                </label>
                <select
                  value={renewPlanId}
                  onChange={(e) => setRenewPlanId(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B0D0F] border border-[#232A31] text-sm text-[#F5F7F6]"
                >
                  {selectableRenewalPlans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (
                      {formatCurrencyMinor(
                        getPlanPriceMinor(
                          p,
                          renewInterval,
                          entitlements?.planId === p.id
                            ? override ?? null
                            : null
                        )
                      )}
                      /{renewInterval === 'YEARLY' ? 'yr' : 'mo'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CFD5DB] mb-1">
                  Billing Tenure
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['MONTHLY', 'YEARLY'] as const).map((intervalOption) => (
                    <button
                      key={intervalOption}
                      type="button"
                      onClick={() => setRenewInterval(intervalOption)}
                      className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                        renewInterval === intervalOption
                          ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                          : 'bg-[#0B0D0F] border-[#232A31] text-[#9AA4AE]'
                      }`}
                    >
                      {intervalOption === 'YEARLY'
                        ? 'Annual (365 days)'
                        : 'Monthly'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl bg-[#0C0F12] border border-[#1E2328] p-3 flex items-center justify-between gap-2">
                <span className="text-xs text-[#9AA4AE]">Amount Payable</span>
                <span className="text-base font-bold font-mono text-emerald-400">
                  {formatCurrencyMinor(selectedRenewPriceMinor)}
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CFD5DB] mb-1">
                  UPI / Bank Payment Reference{' '}
                  {actorRole === 'GYM_OWNER' ? '*' : '(optional)'}
                </label>
                <input
                  type="text"
                  data-testid="renew-upi-reference-input"
                  value={renewRef}
                  onChange={(e) => {
                    setRenewRef(e.target.value);
                    setRenewError(null);
                  }}
                  placeholder="Enter UPI UTR / transaction reference"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B0D0F] border border-[#232A31] text-sm text-[#F5F7F6]"
                />
                {actorRole === 'GYM_OWNER' && (
                  <p className="mt-1.5 text-[11px] text-[#8C949C]">
                    Your renewal will be marked{' '}
                    <strong className="text-amber-300">
                      Pending Verification
                    </strong>{' '}
                    until Super Admin confirms your UPI reference.
                  </p>
                )}
              </div>

              {renewError && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
                  {renewError}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRenewOpen(false)}
                className="min-h-[38px] px-4 rounded-xl bg-[#181C21] border border-[#2A3139] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="submit-renewal-btn"
                disabled={submitting}
                onClick={() => void handleRenewSubscription()}
                className="min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-xs font-bold cursor-pointer"
              >
                {submitting
                  ? 'Submitting...'
                  : actorRole === 'GYM_OWNER'
                    ? 'Submit for Verification'
                    : 'Confirm Renewal'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Cancel Modal */}
      {confirmCancelOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#111315] border border-[#232A31] p-5 space-y-4">
            <h3 className="text-sm font-bold text-[#F5F7F6]">
              Cancel Subscription at Period End?
            </h3>
            <p className="text-xs text-[#9AA3AC]">
              Your gym remains active through{' '}
              <span className="font-mono text-[#F5F7F6]">
                {subscription?.endDateIso}
              </span>
              . No future charges will be billed, and all member, attendance,
              and payment data will be preserved.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmCancelOpen(false)}
                className="min-h-[38px] px-4 rounded-xl bg-[#181C21] border border-[#2A3139] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
              >
                Keep Active
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleCancelSubscription()}
                className="min-h-[38px] px-4 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-bold cursor-pointer"
              >
                Confirm Cancellation
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
