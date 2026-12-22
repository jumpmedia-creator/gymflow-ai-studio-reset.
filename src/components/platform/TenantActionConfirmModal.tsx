import { useEffect, useRef } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  CreditCard,
  Loader2,
  X,
} from 'lucide-react';
import type { GymStatus } from '../../types/saas';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';

export interface TenantActionConfirmTarget {
  mode: 'suspend' | 'cancel' | 'reactivate';
  gymId: string;
  gymCode?: string;
  gymName: string;
  currentStatus?: GymStatus;
  planLabel: string;
  nextBillingDateIso: string | null;
  reactivationBlockedReason?: string | null;
  outstandingMinor?: number;
  canRecordPayment?: boolean;
}

interface TenantActionConfirmModalProps {
  target: TenantActionConfirmTarget;
  submitting: boolean;
  errorMessage?: string | null;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
  onRecordPaymentInstead?: (gymId: string) => void;
}

function formatStatusLabel(status: GymStatus | undefined): string {
  if (status === 'CANCELLED') return 'Cancelled';
  if (status === 'ACTIVE') return 'Active';
  if (status === 'TRIAL') return 'Trial';
  return 'Suspended';
}

export function TenantActionConfirmModal({
  target,
  submitting,
  errorMessage,
  onCancel,
  onConfirm,
  onRecordPaymentInstead,
}: TenantActionConfirmModalProps) {
  const isSuspend = target.mode === 'suspend';
  const isReactivate = target.mode === 'reactivate';
  const isReactivationBlockedByBilling =
    isReactivate && Boolean(target.reactivationBlockedReason);
  const inFlightRef = useRef(false);

  const currentStatusLabel = formatStatusLabel(target.currentStatus);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting && !inFlightRef.current) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [submitting, onCancel]);

  const handleConfirmClick = async () => {
    if (submitting || inFlightRef.current || isReactivationBlockedByBilling) return;
    inFlightRef.current = true;
    try {
      await onConfirm();
    } finally {
      inFlightRef.current = false;
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tenant-action-confirm-title"
      data-testid={
        isReactivate
          ? 'reactivate-confirm-modal'
          : isSuspend
            ? 'suspend-confirm-modal'
            : 'cancel-tenant-confirm-modal'
      }
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting && !inFlightRef.current) {
          onCancel();
        }
      }}
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-5 shadow-[0_24px_60px_rgba(0,0,0,0.6)]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
                isReactivationBlockedByBilling
                  ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                  : isReactivate
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                    : isSuspend
                      ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                      : 'bg-rose-500/15 border-rose-500/30 text-rose-400'
              }`}
            >
              {isReactivationBlockedByBilling ? (
                <CreditCard className="w-5 h-5" aria-hidden="true" />
              ) : isReactivate ? (
                <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
              ) : isSuspend ? (
                <AlertTriangle className="w-5 h-5" aria-hidden="true" />
              ) : (
                <Ban className="w-5 h-5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <p
                className={`text-[11px] font-semibold uppercase tracking-wider ${
                  isReactivationBlockedByBilling
                    ? 'text-amber-400'
                    : isReactivate
                      ? 'text-emerald-400'
                      : isSuspend
                        ? 'text-amber-400'
                        : 'text-rose-400'
                }`}
              >
                {isReactivationBlockedByBilling
                  ? 'Payment Required First'
                  : isReactivate
                    ? 'Access Restoration'
                    : isSuspend
                      ? 'Access Restriction'
                      : 'Immediate Cancellation'}
              </p>
              <h2
                id="tenant-action-confirm-title"
                className="text-lg font-bold text-[#F5F7F6] mt-0.5"
              >
                {isReactivationBlockedByBilling
                  ? 'Settle Payment to Reactivate'
                  : isReactivate
                    ? 'Reactivate Gym Tenant'
                    : isSuspend
                      ? 'Suspend Gym Tenant'
                      : 'Cancel Subscription & Tenant'}
              </h2>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            aria-label="Close confirmation dialog"
            data-testid="confirm-modal-close-button"
            className="p-2 rounded-xl text-[#8C949C] hover:text-[#F5F7F6] hover:bg-[#1B2026] disabled:opacity-50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Target Tenant Summary */}
        <div className="rounded-2xl bg-[#0D1013] border border-[#1E242A] p-4 space-y-2.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] uppercase tracking-wider text-[#7E8790]">
                Selected Gym
              </p>
              {target.gymCode && (
                <span className="text-[11px] font-mono text-emerald-400">
                  {target.gymCode}
                </span>
              )}
            </div>
            <p
              data-testid="confirm-modal-gym-name"
              className="text-base font-semibold text-[#F5F7F6]"
            >
              {target.gymName}
            </p>
            <p className="text-xs text-[#8C949C]">
              {target.planLabel}
              {target.nextBillingDateIso
                ? ` · Current billing date: ${formatDisplayDate(target.nextBillingDateIso)}`
                : ''}
            </p>
            {isReactivationBlockedByBilling &&
              typeof target.outstandingMinor === 'number' &&
              target.outstandingMinor > 0 && (
                <p className="text-xs font-mono tabular-nums text-amber-300 pt-1">
                  Outstanding balance: {formatCurrencyMinor(target.outstandingMinor, 'INR')}
                </p>
              )}
          </div>

          {isReactivate && !isReactivationBlockedByBilling && (
            <div className="pt-2.5 border-t border-[#1E242A] flex items-center justify-between gap-2 text-xs">
              <div className="space-y-1">
                <p className="text-[11px] uppercase tracking-wider text-[#7E8790]">
                  Current status
                </p>
                <span
                  data-testid="confirm-modal-current-status"
                  className={`inline-flex items-center px-2.5 py-1 rounded-full font-semibold border ${
                    target.currentStatus === 'CANCELLED'
                      ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                      : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                  }`}
                >
                  {currentStatusLabel}
                </span>
              </div>
              <ArrowRight
                className="w-4 h-4 text-[#6B747E] shrink-0 mt-4"
                aria-hidden="true"
              />
              <div className="space-y-1 text-right">
                <p className="text-[11px] uppercase tracking-wider text-[#7E8790]">
                  New status
                </p>
                <span
                  data-testid="confirm-modal-new-status"
                  className="inline-flex items-center px-2.5 py-1 rounded-full font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-400"
                >
                  Active
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Clear Effect Explanation */}
        {isReactivationBlockedByBilling ? (
          <div
            data-testid="reactivation-payment-required-notice"
            className="rounded-2xl bg-amber-500/[0.08] border border-amber-500/25 p-4 space-y-2 text-xs text-[#CFD5DB] leading-relaxed"
          >
            <p className="font-semibold text-amber-300">
              Verified payment is required before reactivation:
            </p>
            <p className="text-[#D6DCE2]">{target.reactivationBlockedReason}</p>
            <p className="text-[#9AA3AC]">
              Once you record and verify the payment, this gym tenant will automatically
              become <strong className="text-emerald-400">Active</strong> and its owner
              access and entitlements will be restored immediately.
            </p>
          </div>
        ) : isReactivate ? (
          <div className="rounded-2xl bg-emerald-500/[0.07] border border-emerald-500/20 p-4 space-y-2 text-xs text-[#CFD5DB] leading-relaxed">
            <p className="font-semibold text-emerald-300">
              What happens when you reactivate this gym:
            </p>
            <ul className="space-y-1.5 list-disc pl-4 text-[#B8C0C8]">
              <li>
                Reactivation{' '}
                <strong className="text-[#F5F7F6]">
                  restores the tenant&apos;s access to GymFlow
                </strong>{' '}
                for the gym owner and staff immediately.
              </li>
              <li>
                Kiosk QR member check-ins and regular gym operations will resume
                right away.
              </li>
              <li>
                The tenant&apos;s SaaS subscription status returns to Active
                under its existing billing plan.
              </li>
            </ul>
          </div>
        ) : isSuspend ? (
          <div className="rounded-2xl bg-amber-500/[0.07] border border-amber-500/20 p-4 space-y-2 text-xs text-[#CFD5DB] leading-relaxed">
            <p className="font-semibold text-amber-300">
              What happens when you suspend this gym:
            </p>
            <ul className="space-y-1.5 list-disc pl-4 text-[#B8C0C8]">
              <li>
                The gym owner and staff will{' '}
                <strong className="text-[#F5F7F6]">immediately lose access</strong>{' '}
                to their GymFlow operations portal.
              </li>
              <li>
                Kiosk QR member check-ins will be paused immediately until the
                gym is reactivated.
              </li>
              <li>
                All member records, billing invoices, and payment history remain
                preserved and can be restored anytime via Reactivate.
              </li>
            </ul>
          </div>
        ) : (
          <div className="rounded-2xl bg-rose-500/[0.08] border border-rose-500/25 p-4 space-y-2 text-xs text-[#CFD5DB] leading-relaxed">
            <p className="font-semibold text-rose-300">
              Effective Immediately — What cancellation does:
            </p>
            <ul className="space-y-1.5 list-disc pl-4 text-[#B8C0C8]">
              <li>
                Cancellation takes effect{' '}
                <strong className="text-[#F5F7F6]">immediately</strong> (it is
                not scheduled for the end of the billing period).
              </li>
              <li>
                The SaaS subscription is marked Cancelled right away, removing
                this tenant from active recurring MRR billing and disabling
                portal and kiosk access.
              </li>
              <li>
                Existing invoices, recorded payments, and audit logs are
                retained for financial reporting and compliance.
              </li>
            </ul>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            data-testid="confirm-modal-error"
            className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 text-xs text-rose-300 flex items-start gap-2"
          >
            <AlertCircle
              className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            data-testid="confirm-modal-cancel-button"
            className="flex-1 min-h-[46px] px-4 rounded-2xl bg-[#181C20] hover:bg-[#21272D] disabled:opacity-50 text-xs font-semibold text-[#D6DCE2] transition-colors cursor-pointer"
          >
            {isReactivationBlockedByBilling
              ? 'Close'
              : isReactivate || isSuspend
                ? 'Cancel'
                : 'Keep Subscription'}
          </button>
          {isReactivationBlockedByBilling ? (
            target.canRecordPayment && onRecordPaymentInstead ? (
              <button
                type="button"
                data-testid="reactivation-record-payment-cta"
                onClick={() => onRecordPaymentInstead(target.gymId)}
                className="flex-1 min-h-[46px] px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-[#052014] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <CreditCard className="w-4 h-4" aria-hidden="true" />
                <span>Record Payment</span>
              </button>
            ) : null
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleConfirmClick()}
              data-testid={
                isReactivate
                  ? 'confirm-reactivate-button'
                  : isSuspend
                    ? 'confirm-suspend-button'
                    : 'confirm-cancel-tenant-button'
              }
              className={`flex-1 min-h-[46px] px-4 rounded-2xl disabled:opacity-60 text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                isReactivate
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-[#052014]'
                  : isSuspend
                    ? 'bg-amber-500 hover:bg-amber-400 text-[#1A1202]'
                    : 'bg-rose-500 hover:bg-rose-400 text-[#1B0509]'
              }`}
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>
                    {isReactivate
                      ? 'Reactivating...'
                      : isSuspend
                        ? 'Suspending...'
                        : 'Cancelling...'}
                  </span>
                </>
              ) : (
                <span>
                  {isReactivate
                    ? 'Confirm Reactivation'
                    : isSuspend
                      ? 'Confirm Suspend'
                      : 'Confirm Cancellation'}
                </span>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

