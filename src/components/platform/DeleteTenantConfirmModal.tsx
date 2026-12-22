import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Loader2,
  PauseCircle,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type {
  GymStatus,
  TenantDeletionDataSummary,
  TenantDeletionState,
} from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';

export interface DeleteTenantTarget {
  gymId: string;
  gymName: string;
  status?: GymStatus;
  deletionState?: TenantDeletionState | null;
  deletionFailureReason?: string | null;
}

interface DeleteTenantConfirmModalProps {
  target: DeleteTenantTarget;
  onCancel: () => void;
  onSuspend?: (
    gymId: string,
    gymName: string
  ) => Promise<{ ok: boolean; errorMessage?: string }>;
  onDeleted: (
    deletedGymId: string,
    deletedGymName: string
  ) => Promise<void> | void;
}

type ModalMode = 'choose' | 'suspend' | 'delete';

export function DeleteTenantConfirmModal({
  target,
  onCancel,
  onSuspend,
  onDeleted,
}: DeleteTenantConfirmModalProps) {
  const [summary, setSummary] = useState<TenantDeletionDataSummary | null>(
    null
  );
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [confirmInput, setConfirmInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isRetry =
    target.deletionState === 'FAILED' || summary?.deletionState === 'FAILED';
  const canSuspend =
    Boolean(onSuspend) &&
    !isRetry &&
    target.status !== 'SUSPENDED' &&
    target.status !== 'CANCELLED';

  const [mode, setMode] = useState<ModalMode>(canSuspend ? 'choose' : 'delete');

  const isExactMatch = confirmInput === target.gymName;
  const hasMismatch = confirmInput.length > 0 && !isExactMatch;

  useEffect(() => {
    setMode(canSuspend ? 'choose' : 'delete');
    setConfirmInput('');
    setActionError(null);
  }, [canSuspend, target.gymId]);

  useEffect(() => {
    let active = true;
    setLoadingSummary(true);
    setSummaryError(null);

    apiFetch<{ summary: TenantDeletionDataSummary }>(
      `/api/platform/gyms/${encodeURIComponent(target.gymId)}/deletion-summary`
    )
      .then((res) => {
        if (!active) return;
        setSummary(res.summary);
      })
      .catch((err) => {
        if (!active) return;
        setSummaryError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load tenant data summary.'
        );
      })
      .finally(() => {
        if (active) setLoadingSummary(false);
      });

    return () => {
      active = false;
    };
  }, [target.gymId]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [submitting, onCancel]);

  const handleConfirmSuspend = async () => {
    if (!onSuspend || submitting) return;
    setSubmitting(true);
    setActionError(null);
    try {
      const result = await onSuspend(target.gymId, target.gymName);
      if (!result.ok) {
        setActionError(
          result.errorMessage ?? 'Unable to suspend this tenant right now.'
        );
      }
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'Unable to suspend this tenant right now.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async (e: FormEvent) => {
    e.preventDefault();
    if (!isExactMatch || submitting) return;
    setSubmitting(true);
    setActionError(null);

    try {
      await apiFetch(
        `/api/platform/gyms/${encodeURIComponent(target.gymId)}`,
        {
          method: 'DELETE',
          body: { confirmGymName: confirmInput },
        }
      );
      await onDeleted(target.gymId, target.gymName);
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'Tenant deletion failed. The tenant remains locked and you can safely retry.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const counts = summary?.counts;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-tenant-confirm-title"
      data-testid="delete-tenant-confirm-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onCancel();
        }
      }}
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        className={`w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-[#121518] border p-5 sm:p-6 space-y-5 shadow-[0_24px_60px_rgba(0,0,0,0.65)] ${
          mode === 'suspend'
            ? 'border-amber-500/35'
            : 'border-rose-500/35'
        }`}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
                mode === 'suspend'
                  ? 'bg-amber-500/15 border-amber-500/35 text-amber-400'
                  : 'bg-rose-500/15 border-rose-500/35 text-rose-400'
              }`}
            >
              {mode === 'suspend' ? (
                <PauseCircle className="w-5 h-5" aria-hidden="true" />
              ) : (
                <Trash2 className="w-5 h-5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <p
                className={`text-[11px] font-semibold uppercase tracking-wider ${
                  mode === 'suspend' ? 'text-amber-400' : 'text-rose-400'
                }`}
              >
                {mode === 'choose'
                  ? 'Tenant Access & Removal'
                  : mode === 'suspend'
                    ? 'Temporary Reversible Action'
                    : isRetry
                      ? 'Retry Permanent Deletion'
                      : 'Permanent Destructive Action'}
              </p>
              <h2
                id="delete-tenant-confirm-title"
                className="text-lg font-bold text-[#F5F7F6] mt-0.5"
              >
                {mode === 'choose'
                  ? 'Suspend or Delete Tenant'
                  : mode === 'suspend'
                    ? 'Confirm Suspend Tenant'
                    : 'Delete Gym Tenant'}
              </h2>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            aria-label="Close tenant action dialog"
            data-testid="delete-tenant-close-button"
            className="p-2 rounded-xl text-[#8C949C] hover:text-[#F5F7F6] hover:bg-[#1B2026] disabled:opacity-50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Target Gym Identification */}
        <div className="rounded-2xl bg-[#0D1013] border border-[#1E242A] p-4 space-y-1">
          <p className="text-[11px] uppercase tracking-wider text-[#7E8790]">
            Target Gym Tenant
          </p>
          <p
            data-testid="delete-modal-gym-name"
            className="text-base font-semibold text-[#F5F7F6]"
          >
            {target.gymName}
          </p>
          <p className="text-xs text-[#8C949C]">
            Tenant ID:{' '}
            <span
              data-testid="delete-modal-tenant-id"
              className="font-mono text-[#CFD5DB]"
            >
              {target.gymId}
            </span>
          </p>
        </div>

        {/* STEP 1: Clear Choice Between Option A (Suspend) and Option B (Permanent Delete) */}
        {mode === 'choose' && (
          <div className="space-y-3" data-testid="delete-modal-choice-step">
            <p className="text-xs text-[#9AA4AE] leading-relaxed">
              Choose how you want to proceed. Neither action runs until you confirm in the next step.
            </p>

            {/* Option A: Suspend Tenant */}
            <div className="rounded-2xl bg-amber-500/[0.06] border border-amber-500/30 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <PauseCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0">
                  <p className="text-sm font-semibold text-amber-200">
                    Option A: Suspend Tenant
                  </p>
                  <p className="text-xs text-[#C2CAD2] leading-relaxed">
                    Temporarily pause access for this gym. Preserves the gym profile, owner, members, attendance, invoices, payments, and history. Reversible anytime.
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="choose-suspend-tenant-btn"
                onClick={() => {
                  setActionError(null);
                  setMode('suspend');
                }}
                className="w-full min-h-[42px] px-4 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs font-bold text-amber-300 transition-colors cursor-pointer"
              >
                Continue to Suspend Tenant
              </button>
            </div>

            {/* Option B: Permanent Delete Tenant */}
            <div className="rounded-2xl bg-rose-500/[0.06] border border-rose-500/30 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <Trash2 className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0">
                  <p className="text-sm font-semibold text-rose-300">
                    Option B: Delete Tenant Permanently
                  </p>
                  <p className="text-xs text-[#C2CAD2] leading-relaxed">
                    Permanently removes this gym and all tenant-owned records. Cannot be undone. Platform financial and deletion audit records required for retention are preserved.
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="choose-delete-tenant-btn"
                onClick={() => {
                  setActionError(null);
                  setConfirmInput('');
                  setMode('delete');
                }}
                className="w-full min-h-[42px] px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-xs font-bold text-rose-300 transition-colors cursor-pointer"
              >
                Continue to Permanent Deletion
              </button>
            </div>

            <div className="pt-1">
              <button
                type="button"
                onClick={onCancel}
                data-testid="delete-tenant-cancel-button"
                className="w-full min-h-[42px] px-4 rounded-2xl bg-[#181C20] hover:bg-[#21272D] text-xs font-semibold text-[#D6DCE2] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* OPTION A CONFIRMATION: Suspend Tenant */}
        {mode === 'suspend' && (
          <div className="space-y-4" data-testid="suspend-tenant-confirm-step">
            <div className="rounded-2xl bg-amber-500/[0.08] border border-amber-500/30 p-4 space-y-2 text-xs text-[#D6DCE2] leading-relaxed">
              <p className="font-semibold text-amber-300">
                Suspending &ldquo;{target.gymName}&rdquo; will temporarily block gym operations and logins.
              </p>
              <ul className="list-disc pl-4 space-y-1 text-[#B9C2CA]">
                <li>Gym profile, owner, staff, and member records stay intact.</li>
                <li>All invoices, payment receipts, and attendance history remain preserved.</li>
                <li>You can reactivate this tenant anytime after billing requirements are met.</li>
              </ul>
            </div>

            {actionError && (
              <div
                role="alert"
                data-testid="suspend-tenant-error"
                className="flex items-start gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3.5 py-2.5"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{actionError}</span>
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setActionError(null);
                  setMode('choose');
                }}
                className="flex-1 min-h-[44px] px-4 rounded-2xl bg-[#181C20] hover:bg-[#21272D] disabled:opacity-50 text-xs font-semibold text-[#D6DCE2] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                data-testid="confirm-suspend-tenant-btn"
                onClick={() => void handleConfirmSuspend()}
                className="flex-1 min-h-[44px] px-4 rounded-2xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[#120D02] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Suspending...</span>
                  </>
                ) : (
                  <>
                    <PauseCircle className="w-4 h-4" />
                    <span>Confirm Suspend</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* OPTION B CONFIRMATION: Permanent Delete Tenant */}
        {mode === 'delete' && (
          <>
            {(target.deletionFailureReason ||
              summary?.deletionFailureReason) && (
              <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-start gap-2.5 text-xs text-amber-200">
                <AlertTriangle
                  className="w-4 h-4 text-amber-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-semibold text-amber-300">
                    Previous deletion attempt did not finish
                  </p>
                  <p className="text-amber-200/90">
                    {summary?.deletionFailureReason ??
                      target.deletionFailureReason}
                  </p>
                </div>
              </div>
            )}

            <div className="rounded-2xl bg-rose-500/[0.08] border border-rose-500/25 p-4 space-y-3 text-xs text-[#CFD5DB] leading-relaxed">
              <div className="flex items-start gap-2">
                <ShieldAlert
                  className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <p className="font-semibold text-rose-300">
                  This action is permanent and cannot be undone. All tenant-owned data below will be permanently removed:
                </p>
              </div>

              {loadingSummary ? (
                <div className="flex items-center gap-2 text-[#9AA4AE] py-2">
                  <Loader2
                    className="w-3.5 h-3.5 animate-spin text-rose-400"
                    aria-hidden="true"
                  />
                  <span>Calculating associated tenant records...</span>
                </div>
              ) : summaryError ? (
                <p className="text-rose-300">{summaryError}</p>
              ) : counts ? (
                <div
                  data-testid="delete-modal-data-summary"
                  className="grid grid-cols-2 gap-x-4 gap-y-1.5 pt-1 text-[11px] text-[#C2CAD2]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span>Gym Profile &amp; Settings</span>
                    <span className="font-mono text-[#F5F7F6]">1</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Owner &amp; Staff Links</span>
                    <span className="font-mono text-[#F5F7F6]">
                      {counts.ownerAndStaffUsers + counts.staffRecords}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Members &amp; Links</span>
                    <span className="font-mono text-[#F5F7F6]">
                      {counts.members} ({counts.memberUsers} linked)
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Membership Plans</span>
                    <span className="font-mono text-[#F5F7F6]">
                      {counts.plans}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Membership History</span>
                    <span className="font-mono text-[#F5F7F6]">
                      {counts.memberships}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Attendance Records</span>
                    <span className="font-mono text-[#F5F7F6]">
                      {counts.attendance}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Member Invoices &amp; Payments</span>
                    <span className="font-mono text-[#F5F7F6]">
                      {counts.invoices + counts.payments}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>SaaS Billing Records</span>
                    <span className="font-mono text-[#F5F7F6]">
                      {counts.saasSubscriptions +
                        counts.saasInvoices +
                        counts.saasPayments}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Kiosk / QR Devices</span>
                    <span className="font-mono text-[#F5F7F6]">
                      {counts.kiosks}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Alerts, Posts &amp; Gym Logs</span>
                    <span className="font-mono text-[#F5F7F6]">
                      {counts.notifications +
                        counts.announcements +
                        counts.gymAuditLogs}
                    </span>
                  </div>
                </div>
              ) : null}

              <p className="text-[11px] text-[#9EA7B0] pt-1 border-t border-rose-500/20">
                Super Admin accounts, other gym tenants, shared Firebase Auth identities, and platform deletion audit records are preserved.
              </p>
            </div>

            <form onSubmit={handleConfirmDelete} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="delete-tenant-confirm-input"
                  className="block text-xs font-medium text-[#CFD5DB]"
                >
                  Type{' '}
                  <span className="font-mono font-semibold text-[#F5F7F6] select-all">
                    {target.gymName}
                  </span>{' '}
                  exactly to confirm permanent deletion:
                </label>
                <input
                  id="delete-tenant-confirm-input"
                  data-testid="delete-tenant-confirm-input"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={submitting}
                  value={confirmInput}
                  onChange={(e) => setConfirmInput(e.target.value)}
                  placeholder={target.gymName}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#2A3138] text-sm text-[#F5F7F6] placeholder:text-[#4F5861] focus:outline-none focus:border-rose-500 disabled:opacity-60"
                />
                {hasMismatch && (
                  <p
                    data-testid="delete-tenant-mismatch-hint"
                    className="text-[11px] text-rose-400"
                  >
                    Confirmation text must match &ldquo;{target.gymName}&rdquo;
                    exactly (case-sensitive).
                  </p>
                )}
              </div>

              {actionError && (
                <div
                  role="alert"
                  data-testid="delete-tenant-error"
                  className="flex items-start gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3.5 py-2.5"
                >
                  <AlertCircle
                    className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{actionError}</span>
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
                {canSuspend ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setActionError(null);
                      setMode('choose');
                    }}
                    className="flex-1 min-h-[46px] px-4 rounded-2xl bg-[#181C20] hover:bg-[#21272D] disabled:opacity-50 text-xs font-semibold text-[#D6DCE2] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={onCancel}
                    data-testid="delete-tenant-cancel-button"
                    className="flex-1 min-h-[46px] px-4 rounded-2xl bg-[#181C20] hover:bg-[#21272D] disabled:opacity-50 text-xs font-semibold text-[#D6DCE2] transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={!isExactMatch || submitting}
                  data-testid="delete-tenant-submit-button"
                  className="flex-1 min-h-[46px] px-4 rounded-2xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2
                        className="w-4 h-4 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Deleting Tenant...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {isRetry ? 'Retry Delete Tenant' : 'Delete Tenant'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
