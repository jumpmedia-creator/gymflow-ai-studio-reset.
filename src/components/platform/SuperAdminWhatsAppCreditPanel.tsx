import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  MessageSquare,
  Phone,
  XCircle,
} from 'lucide-react';
import type { WhatsAppCreditPurchaseRecord } from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';

const STATUS_BADGES: Record<
  WhatsAppCreditPurchaseRecord['status'],
  { label: string; cls: string }
> = {
  PENDING_VERIFICATION: {
    label: 'Pending Verification',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  PENDING_BILLING_ADDON: {
    label: 'Next Billing Add-On',
    cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  NEEDS_ADMIN_RESOLUTION: {
    label: 'Needs Admin Resolution',
    cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
  VERIFIED: {
    label: 'Verified & Credited',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  REJECTED: {
    label: 'Rejected',
    cls: 'bg-[#1F2429] text-[#9AA3AC] border-[#2C333A]',
  },
};

interface SuperAdminWhatsAppCreditPanelProps {
  focusedPurchaseId?: string | null;
  onUpdated?: () => void;
  onBackToActionCenter?: () => void;
}

export function SuperAdminWhatsAppCreditPanel({
  focusedPurchaseId = null,
  onUpdated,
  onBackToActionCenter,
}: SuperAdminWhatsAppCreditPanelProps = {}) {
  const panelRef = useRef<HTMLElement | null>(null);
  const [purchases, setPurchases] = useState<WhatsAppCreditPurchaseRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!focusedPurchaseId) return;
    setStatusFilter('ALL');
    if (typeof window !== 'undefined') {
      requestAnimationFrame(() => {
        panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [focusedPurchaseId]);

  const loadPurchases = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = statusFilter !== 'ALL' ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiFetch<{ purchases: WhatsAppCreditPurchaseRecord[] }>(
        `/api/platform/whatsapp/credit-purchases${qs}`
      );
      setPurchases(res.purchases ?? []);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to load WhatsApp credit requests.'
      );
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadPurchases();
  }, [loadPurchases]);

  const handleVerify = async (purchase: WhatsAppCreditPurchaseRecord) => {
    if (busyId) return;
    setBusyId(purchase.id);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/platform/whatsapp/credit-purchases/${purchase.id}/verify`, {
        method: 'POST',
        body: {},
      });
      setNotice(
        `Verified and added ${purchase.credits.toLocaleString('en-IN')} WhatsApp credits to ${purchase.gymName ?? purchase.gymId}.`
      );
      await loadPurchases();
      onUpdated?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verification failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (purchaseId: string) => {
    if (busyId) return;
    if (rejectReason.trim().length < 3) {
      setError('Please enter a rejection reason (at least 3 characters).');
      return;
    }
    setBusyId(purchaseId);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/platform/whatsapp/credit-purchases/${purchaseId}/reject`, {
        method: 'POST',
        body: { reason: rejectReason.trim() },
      });
      setRejectingId(null);
      setRejectReason('');
      setNotice('WhatsApp credit purchase request rejected.');
      await loadPurchases();
      onUpdated?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Rejection failed.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingCount = purchases.filter(
    (p) => p.status === 'PENDING_VERIFICATION' || p.status === 'NEEDS_ADMIN_RESOLUTION'
  ).length;

  return (
    <section
      ref={panelRef}
      data-testid="super-admin-whatsapp-credits-panel"
      className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-4"
    >
      {onBackToActionCenter && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#1E2328]">
          <button
            type="button"
            data-testid="back-to-action-center-btn"
            onClick={onBackToActionCenter}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#181D22] hover:bg-[#222930] border border-[#2A3138] text-xs font-semibold text-[#F5F7F6] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-emerald-400" />
            <span>Back to Action Centre</span>
          </button>
          {focusedPurchaseId && (
            <span className="text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 rounded-lg">
              Opened from Action Centre · Request highlighted below
            </span>
          )}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <MessageSquare className="w-4 h-4 text-emerald-400" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-[#F5F7F6]">
                WhatsApp Credit Pack Verifications
              </h3>
              {pendingCount > 0 && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  {pendingCount} action needed
                </span>
              )}
            </div>
            <p className="text-xs text-[#8C949C] mt-0.5">
              Verify &gt;₹199 payment references and resolve ₹199 billing add-ons for cancelled or suspended gyms.
            </p>
          </div>
        </div>

        <select
          aria-label="Filter WhatsApp credit purchases"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="min-h-[36px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs text-[#F5F7F6] self-start sm:self-auto"
        >
          <option value="ALL">All Requests</option>
          <option value="PENDING_VERIFICATION">Pending Verification</option>
          <option value="NEEDS_ADMIN_RESOLUTION">Needs Admin Resolution</option>
          <option value="PENDING_BILLING_ADDON">Pending Next-Billing Add-On</option>
          <option value="VERIFIED">Verified</option>
          <option value="REJECTED">Rejected</option>
        </select>
      </div>

      {notice && (
        <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{notice}</span>
        </p>
      )}
      {error && (
        <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </p>
      )}

      {loading ? (
        <p className="text-xs text-[#7E8790] py-4">Loading credit purchase requests...</p>
      ) : purchases.length === 0 ? (
        <p className="text-xs text-[#7E8790] py-4">
          No WhatsApp credit purchase requests match this filter.
        </p>
      ) : (
        <div className="divide-y divide-[#1E2328]">
          {purchases.map((p) => {
            const badge = STATUS_BADGES[p.status];
            const isFocused = Boolean(focusedPurchaseId && p.id === focusedPurchaseId);
            const canAct =
              p.status === 'PENDING_VERIFICATION' ||
              p.status === 'NEEDS_ADMIN_RESOLUTION' ||
              p.status === 'PENDING_BILLING_ADDON';
            return (
              <div
                key={p.id}
                data-testid={`whatsapp-credit-purchase-row-${p.id}`}
                data-focused={isFocused ? 'true' : 'false'}
                className={`py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 transition-colors ${
                  isFocused
                    ? 'px-3.5 -mx-2 rounded-xl bg-emerald-500/10 border border-emerald-500/40'
                    : ''
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-semibold text-[#F5F7F6]">
                      {p.gymName ?? p.gymId}
                    </p>
                    {p.gymCode && (
                      <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#181C20] border border-[#262B30] text-[#C5CCD3]">
                        {p.gymCode}
                      </span>
                    )}
                    <span className="text-[11px] font-mono text-emerald-400">
                      {p.packLabel} ({p.credits.toLocaleString('en-IN')} credits) · {formatCurrencyMinor(p.amountMinor)}
                    </span>
                    <span className={`text-[10px] font-mono px-2 py-0.5 rounded-md border ${badge.cls}`}>
                      {badge.label}
                    </span>
                    {isFocused && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-200 border border-emerald-500/40">
                        Selected Request
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#8C949C] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>
                      Owner: {p.ownerName ?? p.requestedByName}
                    </span>
                    {p.ownerPhone && (
                      <span className="inline-flex items-center gap-1 text-[#C5CCD3]">
                        <Phone className="w-3 h-3 text-[#7E8790]" />
                        {p.ownerPhone}
                      </span>
                    )}
                    <span>· {p.requestedAt.slice(0, 10)}</span>
                    {p.paymentReference ? (
                      <span>
                        · Ref: <span className="font-mono text-[#D6DCE2]">{p.paymentReference}</span>
                      </span>
                    ) : (
                      <span>· Next Subscription Billing</span>
                    )}
                  </p>
                  {p.verifiedByName && p.verifiedAt && (
                    <p className="text-[11px] text-[#7E8790]">
                      {p.status === 'REJECTED' ? 'Rejected' : 'Verified'} by {p.verifiedByName} on{' '}
                      {p.verifiedAt.slice(0, 10)}
                      {p.rejectedReason ? ` · Reason: ${p.rejectedReason}` : ''}
                    </p>
                  )}
                  {p.resolutionNote && p.status !== 'VERIFIED' && (
                    <p className="text-[11px] text-[#9AA3AC]">{p.resolutionNote}</p>
                  )}
                </div>

                {canAct && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
                    {rejectingId === p.id ? (
                      <div className="flex items-center gap-2">
                        <input
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Rejection reason..."
                          className="min-h-[34px] px-2.5 rounded-lg bg-[#0B0D0F] border border-[#2B333C] text-xs text-[#F5F7F6]"
                        />
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => void handleReject(p.id)}
                          className="min-h-[34px] px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-xs font-semibold text-rose-300 cursor-pointer"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingId(null);
                            setRejectReason('');
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg bg-[#181D23] text-xs text-[#9AA3AC] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => void handleVerify(p)}
                          className="min-h-[34px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{busyId === p.id ? 'Processing...' : 'Verify & Credit'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => {
                            setRejectingId(p.id);
                            setRejectReason('');
                          }}
                          className="min-h-[34px] px-3 rounded-xl bg-[#181D23] hover:bg-rose-500/15 border border-[#2A323B] hover:border-rose-500/35 text-xs font-semibold text-[#CFD5DB] hover:text-rose-300 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
