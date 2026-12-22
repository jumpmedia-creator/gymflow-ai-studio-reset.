import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../utils/apiClient';
import type {
  PlanChangeRequestRecord,
  PlanChangeRequestStatus,
  SaasPaymentMethod,
} from '../../types/saas';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';
import {
  formatBillingIntervalLabel,
  formatSaasPaymentMethodLabel,
} from '../../services/calculations/saasBillingCalculations';
import {
  buildWhatsAppUrlForMessage,
  normalizePhoneForWhatsApp,
} from '../../utils/saasBillingExportAndShare';

interface SuperAdminPlanChangeRequestsPanelProps {
  onPlanChanged?: () => void;
  focusedRequestId?: string | null;
  onBackToActionCenter?: () => void;
}

type StatusFilter = 'ALL' | PlanChangeRequestStatus;

const STATUS_META: Record<
  PlanChangeRequestStatus,
  { label: string; className: string }
> = {
  PENDING: {
    label: 'Pending',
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
    className: 'bg-red-500/15 text-red-300 border-red-500/35',
  },
  CANCELLED: {
    label: 'Cancelled',
    className: 'bg-[#1D2329] text-[#9BA3AB] border-[#2E363E]',
  },
};

const PAYMENT_METHODS: Array<{ value: SaasPaymentMethod; label: string }> = [
  { value: 'UPI', label: 'UPI' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer (NEFT / IMPS / RTGS)' },
  { value: 'CARD', label: 'Card' },
  { value: 'CASH', label: 'Cash' },
  { value: 'OTHER', label: 'Other' },
];

function formatLimitLabel(val: number | null): string {
  return val === null ? 'Unlimited' : String(val);
}

interface ApprovedWhatsAppNotifyState {
  request: PlanChangeRequestRecord;
  message: string;
  recipientDigits: string | null;
  recipientDisplay: string;
}

export function SuperAdminPlanChangeRequestsPanel({
  onPlanChanged,
  focusedRequestId = null,
  onBackToActionCenter,
}: SuperAdminPlanChangeRequestsPanelProps) {
  const panelRef = useRef<HTMLElement | null>(null);
  const autoOpenedIdRef = useRef<string | null>(null);
  const [requests, setRequests] = useState<PlanChangeRequestRecord[]>([]);
  const [platformTodayIso, setPlatformTodayIso] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  // Detail modal state
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [verifyMethod, setVerifyMethod] = useState<SaasPaymentMethod>('UPI');
  const [verifyDateIso, setVerifyDateIso] = useState('');
  const [verifyTxRef, setVerifyTxRef] = useState('');
  const [verifyAmountRupees, setVerifyAmountRupees] = useState('');
  const [verifyNotes, setVerifyNotes] = useState('');
  const [verifying, setVerifying] = useState(false);

  // Reject state
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [rejecting, setRejecting] = useState(false);

  // Explicit approval confirmation dialog state
  const [confirmApproveOpen, setConfirmApproveOpen] = useState(false);
  const [approvalNotes, setApprovalNotes] = useState('');
  const [approving, setApproving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Post-approval editable WhatsApp notification modal
  const [whatsAppNotify, setWhatsAppNotify] =
    useState<ApprovedWhatsAppNotifyState | null>(null);
  const [copiedMsg, setCopiedMsg] = useState(false);

  const loadRequests = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        requests: PlanChangeRequestRecord[];
        platformTodayIso: string;
      }>('/api/platform/plan-change-requests');
      setRequests(res.requests ?? []);
      setPlatformTodayIso(res.platformTodayIso || '');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load plan change requests.'
      );
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const selectedRequest = useMemo(
    () => requests.find((r) => r.id === selectedRequestId) ?? null,
    [requests, selectedRequestId]
  );

  const openRequestDetail = useCallback((req: PlanChangeRequestRecord) => {
    setSelectedRequestId(req.id);
    setModalError(null);
    setShowRejectBox(false);
    setRejectReason('');
    setConfirmApproveOpen(false);
    setApprovalNotes('');
    setVerifyMethod(req.verifiedPaymentMethod ?? req.paymentMethod ?? 'UPI');
    setVerifyDateIso(
      req.verifiedPaymentDateIso ?? req.paymentDateIso ?? platformTodayIso ?? ''
    );
    setVerifyTxRef(req.verifiedTransactionReference ?? req.transactionReference ?? '');
    setVerifyAmountRupees(
      req.amountPayableMinor > 0 ? (req.amountPayableMinor / 100).toFixed(2) : '0.00'
    );
    setVerifyNotes(req.verificationNotes ?? '');
  }, [platformTodayIso]);

  const closeRequestDetail = () => {
    setSelectedRequestId(null);
    setConfirmApproveOpen(false);
    setShowRejectBox(false);
    setModalError(null);
  };

  const counts = useMemo(() => {
    const map: Record<StatusFilter, number> = {
      ALL: requests.length,
      PENDING: 0,
      PAYMENT_AWAITING_VERIFICATION: 0,
      APPROVED: 0,
      REJECTED: 0,
      CANCELLED: 0,
    };
    for (const r of requests) {
      map[r.status] = (map[r.status] ?? 0) + 1;
    }
    return map;
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (!q) return true;
      const haystack = [
        r.requestNumber,
        r.gymName,
        r.gymCode,
        r.gymId,
        r.ownerName,
        r.ownerPhone,
        r.currentPlanName,
        r.requestedPlanName,
        r.transactionReference ?? '',
        r.verifiedTransactionReference ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [requests, search, statusFilter]);

  const handleVerifyPayment = async () => {
    if (!selectedRequest) return;
    setModalError(null);
    const parsedRupees = Number(verifyAmountRupees);
    if (!Number.isFinite(parsedRupees) || parsedRupees <= 0) {
      setModalError('Enter a valid verified payment amount.');
      return;
    }
    const amountMinor = Math.round(parsedRupees * 100);
    if (!verifyTxRef.trim() || verifyTxRef.trim().length < 3) {
      setModalError('Enter a valid transaction reference (minimum 3 characters).');
      return;
    }

    setVerifying(true);
    try {
      const res = await apiFetch<{ request: PlanChangeRequestRecord }>(
        `/api/platform/plan-change-requests/${selectedRequest.id}/verify-payment`,
        {
          method: 'POST',
          body: {
            paymentMethod: verifyMethod,
            paymentDateIso: verifyDateIso,
            transactionReference: verifyTxRef.trim(),
            amountMinor,
            notes: verifyNotes.trim() || undefined,
          },
        }
      );
      setRequests((prev) =>
        prev.map((r) => (r.id === res.request.id ? res.request : r))
      );
      setBanner(
        `Payment verified for ${res.request.requestNumber} (${res.request.gymName}). You may now approve the plan change.`
      );
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : 'Payment verification failed.'
      );
    } finally {
      setVerifying(false);
    }
  };

  const handleConfirmApprove = async () => {
    if (!selectedRequest) return;
    setModalError(null);
    setApproving(true);
    try {
      const res = await apiFetch<{
        request: PlanChangeRequestRecord;
      }>(`/api/platform/plan-change-requests/${selectedRequest.id}/approve`, {
        method: 'POST',
        body: {
          confirmExplicit: true,
          notes: approvalNotes.trim() || undefined,
        },
      });
      setRequests((prev) =>
        prev.map((r) => (r.id === res.request.id ? res.request : r))
      );
      const updated = res.request;
      setBanner(
        `${updated.requestNumber} approved. ${updated.gymName} is now on GymFlow ${updated.requestedPlanName} (${formatBillingIntervalLabel(updated.requestedBillingInterval)}).`
      );
      closeRequestDetail();
      onPlanChanged?.();

      // Open editable WhatsApp notification modal for the Gym Owner
      const digits = normalizePhoneForWhatsApp(updated.ownerPhone);
      const actionVerb =
        updated.changeType === 'UPGRADE'
          ? 'upgraded'
          : updated.changeType === 'DOWNGRADE'
            ? 'updated'
            : 'changed';
      const lines = [
        `Hello ${updated.ownerName},`,
        '',
        `Great news! Your plan change request (${updated.requestNumber}) for ${updated.gymName} has been approved.`,
        '',
        `New Plan: GymFlow ${updated.requestedPlanName} (${formatBillingIntervalLabel(updated.requestedBillingInterval)})`,
        `Effective Date: ${updated.effectiveDateIso ? formatDisplayDate(updated.effectiveDateIso) : 'Today'}`,
      ];
      if (updated.newPeriodEndDateIso) {
        lines.push(`Next Billing Date: ${formatDisplayDate(updated.newPeriodEndDateIso)}`);
      }
      if (updated.verifiedAmountMinor && updated.verifiedAmountMinor > 0) {
        lines.push(
          `Verified Payment: ${formatCurrencyMinor(updated.verifiedAmountMinor, 'INR')}${updated.verifiedTransactionReference ? ` (Ref: ${updated.verifiedTransactionReference})` : ''}`
        );
      }
      if (updated.invoiceNumber) {
        lines.push(`Invoice Number: ${updated.invoiceNumber}`);
      }
      lines.push(
        '',
        `Your subscription has been ${actionVerb} and your updated features are active on your GymFlow dashboard.`,
        '',
        'Thank you for using GymFlow!'
      );
      setCopiedMsg(false);
      setWhatsAppNotify({
        request: updated,
        message: lines.join('\n'),
        recipientDigits: digits,
        recipientDisplay: updated.ownerPhone || 'No owner phone on file',
      });
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : 'Failed to approve plan change request.'
      );
      setConfirmApproveOpen(false);
    } finally {
      setApproving(false);
    }
  };

  const handleReject = async () => {
    if (!selectedRequest) return;
    setModalError(null);
    if (rejectReason.trim().length < 3) {
      setModalError('Please enter a rejection reason (at least 3 characters).');
      return;
    }
    setRejecting(true);
    try {
      const res = await apiFetch<{ request: PlanChangeRequestRecord }>(
        `/api/platform/plan-change-requests/${selectedRequest.id}/reject`,
        {
          method: 'POST',
          body: { reason: rejectReason.trim() },
        }
      );
      setRequests((prev) =>
        prev.map((r) => (r.id === res.request.id ? res.request : r))
      );
      setBanner(
        `${res.request.requestNumber} for ${res.request.gymName} has been rejected.`
      );
      closeRequestDetail();
      onPlanChanged?.();
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : 'Failed to reject plan change request.'
      );
    } finally {
      setRejecting(false);
    }
  };

  const isSelectedOpen =
    selectedRequest &&
    (selectedRequest.status === 'PENDING' ||
      selectedRequest.status === 'PAYMENT_AWAITING_VERIFICATION');

  const canApproveSelected = Boolean(
    isSelectedOpen &&
      (!selectedRequest.requiresPaymentVerification ||
        selectedRequest.amountPayableMinor <= 0 ||
        selectedRequest.paymentVerificationState === 'VERIFIED')
  );

  useEffect(() => {
    if (!focusedRequestId) {
      autoOpenedIdRef.current = null;
      return;
    }
    if (autoOpenedIdRef.current === focusedRequestId) return;
    const match = requests.find((r) => r.id === focusedRequestId);
    if (!match) return;
    autoOpenedIdRef.current = focusedRequestId;
    setSearch('');
    setStatusFilter('ALL');
    openRequestDetail(match);
    if (typeof window !== 'undefined') {
      requestAnimationFrame(() => {
        panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [focusedRequestId, requests, openRequestDetail]);

  return (
    <section
      ref={panelRef}
      data-testid="plan-change-requests-panel"
      className="rounded-2xl bg-[#111315] border border-[#22272B] p-5 space-y-4"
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
          {focusedRequestId && (
            <span className="text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 rounded-lg">
              Opened from Action Centre · Exact request loaded
            </span>
          )}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-[#F5F7F6]">
            Plan Change Requests
          </h3>
          <p className="text-xs text-[#8C949C] mt-0.5">
            Review Gym Owner plan upgrade and downgrade requests, verify paid upgrade
            transactions, and apply plan changes with full audit history.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadRequests()}
          disabled={loading}
          className="min-h-[38px] px-3.5 rounded-xl bg-[#181D22] hover:bg-[#222930] border border-[#2A3138] text-xs font-semibold text-[#D6DCE2] inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh Requests</span>
        </button>
      </div>

      {banner && (
        <div
          role="status"
          className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-300 flex items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            {banner}
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-emerald-200 hover:text-white cursor-pointer"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-xs text-red-300 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Search & Status Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search
            className="w-4 h-4 text-[#6D7680] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by Request ID, gym name, Gym ID, owner, plan, or transaction ref..."
            aria-label="Search plan change requests"
            className="w-full min-h-[40px] pl-10 pr-3.5 rounded-xl bg-[#0D1013] border border-[#262D34] text-xs text-[#F5F7F6] placeholder:text-[#6D7680] focus:outline-none focus:border-emerald-500/60"
          />
        </div>

        <div
          role="tablist"
          aria-label="Filter plan change requests by status"
          className="flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              { key: 'ALL', label: 'All' },
              { key: 'PENDING', label: 'Pending' },
              {
                key: 'PAYMENT_AWAITING_VERIFICATION',
                label: 'Awaiting Verification',
              },
              { key: 'APPROVED', label: 'Approved' },
              { key: 'REJECTED', label: 'Rejected' },
              { key: 'CANCELLED', label: 'Cancelled' },
            ] as Array<{ key: StatusFilter; label: string }>
          ).map((tab) => {
            const active = statusFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(tab.key)}
                className={`min-h-[34px] px-3 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  active
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-[#0D1013] border-[#232930] text-[#9BA3AB] hover:text-[#F5F7F6]'
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono text-[10px] opacity-80">
                  {counts[tab.key]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Request List */}
      {loading ? (
        <div className="space-y-2.5">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="h-20 rounded-xl bg-[#0D1013] border border-[#1E2328] animate-pulse"
            />
          ))}
        </div>
      ) : filteredRequests.length === 0 ? (
        <div className="rounded-xl bg-[#0D1013] border border-dashed border-[#262E36] px-5 py-8 text-center">
          <p className="text-sm font-semibold text-[#D6DCE2]">
            {requests.length === 0
              ? 'No plan change requests yet'
              : 'No requests match your current search or filter'}
          </p>
          <p className="text-xs text-[#8C949C] mt-1">
            When a Gym Owner submits a plan upgrade or downgrade request from their
            Subscription page, it will appear here for review and approval.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#22272B]">
          <table className="w-full text-left border-collapse min-w-[920px]">
            <thead>
              <tr className="bg-[#0D1013] border-b border-[#22272B] text-[11px] uppercase tracking-wider text-[#8C949C]">
                <th className="py-3 px-3.5 font-semibold">Request & Date</th>
                <th className="py-3 px-3.5 font-semibold">Gym & Owner</th>
                <th className="py-3 px-3.5 font-semibold">Plan Transition</th>
                <th className="py-3 px-3.5 font-semibold">Payable & Reference</th>
                <th className="py-3 px-3.5 font-semibold">Status</th>
                <th className="py-3 px-3.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D2227] text-xs">
              {filteredRequests.map((req) => {
                const statusBadge = STATUS_META[req.status];
                const displayRef =
                  req.verifiedTransactionReference || req.transactionReference;
                const isFocused = Boolean(
                  focusedRequestId && req.id === focusedRequestId
                );
                return (
                  <tr
                    key={req.id}
                    data-testid={`plan-change-request-row-${req.requestNumber}`}
                    data-focused={isFocused ? 'true' : 'false'}
                    className={`transition-colors ${
                      isFocused
                        ? 'bg-emerald-500/10 hover:bg-emerald-500/15'
                        : 'bg-[#111315] hover:bg-[#15191D]'
                    }`}
                  >
                    <td className="py-3.5 px-3.5 align-top">
                      <p className="font-mono font-bold text-[#F5F7F6]">
                        {req.requestNumber}
                      </p>
                      <p className="text-[11px] text-[#8C949C] mt-0.5">
                        {formatDisplayDate(req.requestedDateIso)}
                      </p>
                      <span
                        className={`inline-block mt-1 px-2 py-0.5 rounded text-[10px] font-semibold border ${
                          req.changeType === 'UPGRADE'
                            ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                            : req.changeType === 'DOWNGRADE'
                              ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                              : 'bg-[#1A2026] text-[#B8C0C8] border-[#2A323A]'
                        }`}
                      >
                        {req.changeType === 'UPGRADE'
                          ? 'Upgrade'
                          : req.changeType === 'DOWNGRADE'
                            ? 'Downgrade'
                            : 'Cycle Switch'}
                      </span>
                    </td>

                    <td className="py-3.5 px-3.5 align-top">
                      <p className="font-semibold text-[#F5F7F6]">{req.gymName}</p>
                      <p className="text-[11px] font-mono text-[#8C949C]">
                        {req.gymCode}
                      </p>
                      <p className="text-[11px] text-[#C5CCD3] mt-1">
                        {req.ownerName}
                        {req.ownerPhone ? ` · ${req.ownerPhone}` : ''}
                      </p>
                    </td>

                    <td className="py-3.5 px-3.5 align-top">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[#B8C0C8] font-medium">
                          {req.currentPlanName}
                        </span>
                        <span className="text-[10px] text-[#7D858E]">
                          ({formatBillingIntervalLabel(req.currentBillingInterval)})
                        </span>
                        <ArrowRight
                          className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="text-[#F5F7F6] font-semibold">
                          {req.requestedPlanName}
                        </span>
                        <span className="text-[10px] text-emerald-300">
                          ({formatBillingIntervalLabel(req.requestedBillingInterval)})
                        </span>
                      </div>
                      {req.approvedByName && req.approvedAt && (
                        <p className="text-[10px] text-emerald-400/90 mt-1">
                          Approved by {req.approvedByName}
                        </p>
                      )}
                      {req.rejectionReason && (
                        <p className="text-[10px] text-red-300/90 mt-1 line-clamp-1">
                          Reason: {req.rejectionReason}
                        </p>
                      )}
                    </td>

                    <td className="py-3.5 px-3.5 align-top">
                      <p className="font-mono font-bold text-[#F5F7F6]">
                        {formatCurrencyMinor(req.amountPayableMinor, 'INR')}
                      </p>
                      {displayRef ? (
                        <p className="text-[11px] font-mono text-emerald-300 mt-0.5 break-all">
                          Ref: {displayRef}
                        </p>
                      ) : (
                        <p className="text-[11px] text-[#7D858E] mt-0.5">
                          {req.requiresPaymentVerification && req.amountPayableMinor > 0
                            ? 'Reference not submitted'
                            : 'No payment required'}
                        </p>
                      )}
                      {req.paymentVerificationState === 'VERIFIED' && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400 mt-1">
                          <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                          Payment Verified
                        </span>
                      )}
                    </td>

                    <td className="py-3.5 px-3.5 align-top">
                      <span
                        className={`inline-flex items-center px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${statusBadge.className}`}
                      >
                        {statusBadge.label}
                      </span>
                    </td>

                    <td className="py-3.5 px-3.5 align-top text-right">
                      <button
                        type="button"
                        data-testid={`open-plan-request-${req.requestNumber}`}
                        onClick={() => openRequestDetail(req)}
                        className="min-h-[34px] px-3 rounded-lg bg-[#181D22] hover:bg-[#222A31] border border-[#2C353E] text-xs font-semibold text-[#F5F7F6] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>
                          {req.status === 'PENDING' ||
                          req.status === 'PAYMENT_AWAITING_VERIFICATION'
                            ? 'Review'
                            : 'View'}
                        </span>
                        <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ==================== REQUEST DETAIL & VERIFICATION MODAL ==================== */}
      {selectedRequest && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pcr-detail-title"
        >
          <div className="w-full max-w-2xl rounded-2xl bg-[#111315] border border-[#262D34] shadow-2xl overflow-hidden my-auto max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-[#22272B] flex items-center justify-between gap-3 shrink-0">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h4
                    id="pcr-detail-title"
                    className="text-base font-bold text-[#F5F7F6] font-mono"
                  >
                    {selectedRequest.requestNumber}
                  </h4>
                  <span
                    className={`px-2.5 py-0.5 rounded-lg text-[11px] font-semibold border ${STATUS_META[selectedRequest.status].className}`}
                  >
                    {STATUS_META[selectedRequest.status].label}
                  </span>
                </div>
                <p className="text-xs text-[#8C949C] mt-0.5">
                  {selectedRequest.gymName} ({selectedRequest.gymCode}) · Owner:{' '}
                  {selectedRequest.ownerName}
                  {selectedRequest.ownerPhone ? ` · ${selectedRequest.ownerPhone}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onBackToActionCenter && (
                  <button
                    type="button"
                    onClick={onBackToActionCenter}
                    className="px-2.5 py-1.5 rounded-lg bg-[#181D22] hover:bg-[#232A31] border border-[#2A3138] text-[11px] font-semibold text-[#E5EAE8] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Action Centre</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeRequestDetail}
                  aria-label="Close plan change request details"
                  className="w-8 h-8 rounded-lg bg-[#181D22] hover:bg-[#232A31] text-[#9BA3AB] hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {modalError && (
                <div
                  role="alert"
                  className="rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-300 flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{modalError}</span>
                </div>
              )}

              {/* Plan Comparison & Financial Breakdown */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-[#8C949C]">
                    Current Plan
                  </p>
                  <p className="text-sm font-bold text-[#F5F7F6] mt-1">
                    {selectedRequest.currentPlanName}
                  </p>
                  <p className="text-xs text-[#9BA3AB] mt-0.5">
                    {formatBillingIntervalLabel(selectedRequest.currentBillingInterval)} ·{' '}
                    {formatCurrencyMinor(selectedRequest.currentPlanPriceMinor, 'INR')}
                  </p>
                </div>
                <div className="rounded-xl bg-emerald-500/5 border border-emerald-500/30 p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-emerald-400">
                    Requested Plan ({selectedRequest.changeType})
                  </p>
                  <p className="text-sm font-bold text-[#F5F7F6] mt-1">
                    {selectedRequest.requestedPlanName}
                  </p>
                  <p className="text-xs text-emerald-300 mt-0.5">
                    {formatBillingIntervalLabel(selectedRequest.requestedBillingInterval)}{' '}
                    · {formatCurrencyMinor(selectedRequest.requestedPlanPriceMinor, 'INR')}
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#8C949C]">Proration Credit</span>
                  <span className="font-mono text-[#D6DCE2]">
                    {formatCurrencyMinor(selectedRequest.prorationCreditMinor, 'INR')}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#8C949C]">Server-Calculated Payable Amount</span>
                  <span className="font-mono text-base font-bold text-emerald-400">
                    {formatCurrencyMinor(selectedRequest.amountPayableMinor, 'INR')}
                  </span>
                </div>
                <p className="text-[11px] text-[#9BA3AB] pt-1 border-t border-[#1E2328]">
                  {selectedRequest.financialTreatmentNote}
                </p>
                {selectedRequest.changeType === 'DOWNGRADE' && (
                  <p className="text-[11px] text-amber-300 font-medium">
                    Downgrade Policy: ₹0 refund / ₹0 cash credit. Existing members,
                    attendance records, and historical billing data are strictly preserved.
                  </p>
                )}
              </div>

              {/* Feature Entitlement Diff */}
              <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-4 space-y-3 text-xs">
                <p className="font-semibold text-[#F5F7F6]">
                  Entitlement & Limit Summary for {selectedRequest.requestedPlanName}
                </p>
                <div className="grid grid-cols-3 gap-2 text-[11px]">
                  <div className="rounded-lg bg-[#14181C] px-3 py-2 border border-[#22272B]">
                    <span className="text-[#8C949C] block">Active Members</span>
                    <span className="font-mono font-semibold text-[#F5F7F6]">
                      {formatLimitLabel(selectedRequest.requestedLimits.maxActiveMembers)}
                    </span>
                  </div>
                  <div className="rounded-lg bg-[#14181C] px-3 py-2 border border-[#22272B]">
                    <span className="text-[#8C949C] block">Staff Accounts</span>
                    <span className="font-mono font-semibold text-[#F5F7F6]">
                      {formatLimitLabel(selectedRequest.requestedLimits.maxStaff)}
                    </span>
                  </div>
                  <div className="rounded-lg bg-[#14181C] px-3 py-2 border border-[#22272B]">
                    <span className="text-[#8C949C] block">Branches</span>
                    <span className="font-mono font-semibold text-[#F5F7F6]">
                      {formatLimitLabel(selectedRequest.requestedLimits.maxBranches)}
                    </span>
                  </div>
                </div>

                {selectedRequest.addedFeatures.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold text-emerald-400 mb-1">
                      Features Unlocked
                    </p>
                    <ul className="flex flex-wrap gap-1.5">
                      {selectedRequest.addedFeatures.map((f) => (
                        <li
                          key={f.key}
                          className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-200"
                        >
                          + {f.label}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {selectedRequest.removedFeatures.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold text-amber-300 mb-1">
                      Features Removed on Downgrade
                    </p>
                    <ul className="flex flex-wrap gap-1.5">
                      {selectedRequest.removedFeatures.map((f) => (
                        <li
                          key={f.key}
                          className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200"
                        >
                          - {f.label}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {selectedRequest.ownerNotes && (
                  <p className="text-[11px] text-[#B8C0C8] pt-1 border-t border-[#1E2328]">
                    <span className="text-[#8C949C]">Owner Note:</span>{' '}
                    {selectedRequest.ownerNotes}
                  </p>
                )}
              </div>

              {/* Payment Verification Panel for Paid Upgrades */}
              {selectedRequest.requiresPaymentVerification &&
                selectedRequest.amountPayableMinor > 0 && (
                  <div
                    data-testid="pcr-payment-verification-box"
                    className={`rounded-xl p-4 border space-y-3 ${
                      selectedRequest.paymentVerificationState === 'VERIFIED'
                        ? 'bg-emerald-500/5 border-emerald-500/35'
                        : 'bg-[#0D1013] border-amber-500/35'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <CreditCard
                          className="w-4 h-4 text-emerald-400"
                          aria-hidden="true"
                        />
                        <h5 className="text-xs font-bold text-[#F5F7F6]">
                          Payment Verification (Required Before Approval)
                        </h5>
                      </div>
                      {selectedRequest.paymentVerificationState === 'VERIFIED' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-semibold text-emerald-300">
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-[11px] font-semibold text-amber-300">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                          Not Yet Verified
                        </span>
                      )}
                    </div>

                    {selectedRequest.paymentVerificationState === 'VERIFIED' ? (
                      <div className="text-xs text-[#C5CCD3] space-y-1">
                        <p>
                          Verified Amount:{' '}
                          <span className="font-mono font-bold text-emerald-300">
                            {formatCurrencyMinor(
                              selectedRequest.verifiedAmountMinor ?? 0,
                              'INR'
                            )}
                          </span>{' '}
                          via{' '}
                          {formatSaasPaymentMethodLabel(
                            selectedRequest.verifiedPaymentMethod ?? undefined
                          )}
                        </p>
                        <p>
                          Transaction Reference:{' '}
                          <span className="font-mono text-[#F5F7F6]">
                            {selectedRequest.verifiedTransactionReference}
                          </span>
                        </p>
                        <p className="text-[11px] text-[#8C949C]">
                          Verified by {selectedRequest.verifiedByName} on{' '}
                          {selectedRequest.verifiedPaymentDateIso
                            ? formatDisplayDate(selectedRequest.verifiedPaymentDateIso)
                            : 'today'}
                        </p>
                      </div>
                    ) : isSelectedOpen ? (
                      <div className="space-y-3">
                        <p className="text-[11px] text-[#9BA3AB]">
                          A submitted transaction reference is not proof of payment on its
                          own. Confirm receipt in your bank/UPI statement, then verify
                          below to unlock approval.
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-medium text-[#B8C0C8] mb-1">
                              Payment Method
                            </label>
                            <select
                              value={verifyMethod}
                              onChange={(e) =>
                                setVerifyMethod(e.target.value as SaasPaymentMethod)
                              }
                              className="w-full min-h-[38px] px-3 rounded-lg bg-[#14181C] border border-[#2A323A] text-xs text-[#F5F7F6]"
                            >
                              {PAYMENT_METHODS.map((m) => (
                                <option key={m.value} value={m.value}>
                                  {m.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-[#B8C0C8] mb-1">
                              Payment Date
                            </label>
                            <input
                              type="date"
                              value={verifyDateIso}
                              max={platformTodayIso || undefined}
                              onChange={(e) => setVerifyDateIso(e.target.value)}
                              className="w-full min-h-[38px] px-3 rounded-lg bg-[#14181C] border border-[#2A323A] text-xs text-[#F5F7F6]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-[#B8C0C8] mb-1">
                              Transaction Reference (UTR / Receipt)
                            </label>
                            <input
                              type="text"
                              value={verifyTxRef}
                              onChange={(e) => setVerifyTxRef(e.target.value)}
                              placeholder="Enter verified UPI / bank reference"
                              className="w-full min-h-[38px] px-3 rounded-lg bg-[#14181C] border border-[#2A323A] text-xs font-mono text-[#F5F7F6]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-[#B8C0C8] mb-1">
                              Verified Amount (INR)
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={verifyAmountRupees}
                              onChange={(e) => setVerifyAmountRupees(e.target.value)}
                              className="w-full min-h-[38px] px-3 rounded-lg bg-[#14181C] border border-[#2A323A] text-xs font-mono text-[#F5F7F6]"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#B8C0C8] mb-1">
                            Verification Notes (Optional)
                          </label>
                          <input
                            type="text"
                            value={verifyNotes}
                            onChange={(e) => setVerifyNotes(e.target.value)}
                            placeholder="e.g. Verified in Kotak settlement statement"
                            className="w-full min-h-[38px] px-3 rounded-lg bg-[#14181C] border border-[#2A323A] text-xs text-[#F5F7F6]"
                          />
                        </div>
                        <button
                          type="button"
                          data-testid="pcr-verify-payment-btn"
                          disabled={verifying}
                          onClick={() => void handleVerifyPayment()}
                          className="min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#07110B] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                          <span>{verifying ? 'Verifying...' : 'Verify Payment'}</span>
                        </button>
                      </div>
                    ) : null}
                  </div>
                )}

              {/* Reject reason input */}
              {isSelectedOpen && showRejectBox && (
                <div className="rounded-xl bg-red-500/5 border border-red-500/30 p-4 space-y-2.5">
                  <label className="block text-xs font-semibold text-red-300">
                    Reason for Rejection
                  </label>
                  <textarea
                    rows={2}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Explain clearly why this plan change request is being rejected..."
                    className="w-full px-3 py-2 rounded-lg bg-[#0D1013] border border-red-500/30 text-xs text-[#F5F7F6]"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowRejectBox(false)}
                      className="min-h-[34px] px-3 rounded-lg bg-[#181D22] text-xs text-[#B8C0C8] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      data-testid="pcr-confirm-reject-btn"
                      disabled={rejecting}
                      onClick={() => void handleReject()}
                      className="min-h-[34px] px-3.5 rounded-lg bg-red-500 hover:bg-red-400 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {rejecting ? 'Rejecting...' : 'Confirm Rejection'}
                    </button>
                  </div>
                </div>
              )}

              {/* Audit metadata for completed requests */}
              {!isSelectedOpen && (
                <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-3.5 text-xs text-[#9BA3AB] space-y-1">
                  {selectedRequest.status === 'APPROVED' && (
                    <>
                      <p className="text-emerald-300 font-semibold">
                        Approved by {selectedRequest.approvedByName}
                        {selectedRequest.effectiveDateIso
                          ? ` · Effective ${formatDisplayDate(selectedRequest.effectiveDateIso)}`
                          : ''}
                      </p>
                      {selectedRequest.invoiceNumber && (
                        <p>
                          Linked Invoice:{' '}
                          <span className="font-mono text-[#F5F7F6]">
                            {selectedRequest.invoiceNumber}
                          </span>
                        </p>
                      )}
                    </>
                  )}
                  {selectedRequest.status === 'REJECTED' && (
                    <p className="text-red-300">
                      Rejected by {selectedRequest.rejectedByName}:{' '}
                      {selectedRequest.rejectionReason}
                    </p>
                  )}
                  {selectedRequest.status === 'CANCELLED' && (
                    <p>Cancelled by {selectedRequest.cancelledByName}</p>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-[#22272B] bg-[#0D1013] flex items-center justify-between gap-3 shrink-0">
              {isSelectedOpen ? (
                <>
                  <button
                    type="button"
                    data-testid="pcr-open-reject-btn"
                    onClick={() => setShowRejectBox((v) => !v)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-xs font-semibold text-red-300 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Reject Request</span>
                  </button>
                  <button
                    type="button"
                    data-testid="pcr-open-approve-confirm-btn"
                    disabled={!canApproveSelected}
                    onClick={() => setConfirmApproveOpen(true)}
                    title={
                      canApproveSelected
                        ? 'Review final confirmation before applying plan change'
                        : 'Verify payment before approving this paid upgrade'
                    }
                    className="min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#07110B] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    <span>Approve Plan Change</span>
                  </button>
                </>
              ) : (
                <div className="ml-auto">
                  <button
                    type="button"
                    onClick={closeRequestDetail}
                    className="min-h-[38px] px-4 rounded-xl bg-[#181D22] hover:bg-[#222930] border border-[#2B333B] text-xs font-semibold text-[#F5F7F6] cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== EXPLICIT APPROVAL CONFIRMATION DIALOG ==================== */}
      {selectedRequest && confirmApproveOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pcr-approve-confirm-title"
        >
          <div className="w-full max-w-lg rounded-2xl bg-[#111315] border border-emerald-500/40 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#22272B] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                <h4
                  id="pcr-approve-confirm-title"
                  className="text-sm font-bold text-[#F5F7F6]"
                >
                  Confirm Plan Change Approval
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setConfirmApproveOpen(false)}
                className="text-[#8C949C] hover:text-white cursor-pointer"
                aria-label="Cancel approval confirmation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <p className="text-[#C5CCD3]">
                This will immediately update ONLY this gym&apos;s subscription and
                feature entitlements:
              </p>

              <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-3.5 space-y-2">
                <div className="flex justify-between gap-2">
                  <span className="text-[#8C949C]">Gym</span>
                  <span className="font-semibold text-[#F5F7F6] text-right">
                    {selectedRequest.gymName} ({selectedRequest.gymCode})
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#8C949C]">Current Plan</span>
                  <span className="text-[#D6DCE2]">
                    {selectedRequest.currentPlanName} (
                    {formatBillingIntervalLabel(selectedRequest.currentBillingInterval)})
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#8C949C]">New Plan</span>
                  <span className="font-semibold text-emerald-300">
                    {selectedRequest.requestedPlanName} (
                    {formatBillingIntervalLabel(selectedRequest.requestedBillingInterval)})
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#8C949C]">Effective Date</span>
                  <span className="font-mono text-[#F5F7F6]">
                    {platformTodayIso ? formatDisplayDate(platformTodayIso) : 'Today'}
                  </span>
                </div>
                {selectedRequest.verifiedAmountMinor !== null &&
                selectedRequest.verifiedAmountMinor > 0 ? (
                  <div className="flex justify-between gap-2">
                    <span className="text-[#8C949C]">Verified Transaction</span>
                    <span className="font-mono font-bold text-emerald-400">
                      {formatCurrencyMinor(selectedRequest.verifiedAmountMinor, 'INR')} ·{' '}
                      {selectedRequest.verifiedTransactionReference}
                    </span>
                  </div>
                ) : (
                  <div className="flex justify-between gap-2">
                    <span className="text-[#8C949C]">Billing Adjustment</span>
                    <span className="text-amber-300 font-medium">
                      ₹0 (No refund / credit issued)
                    </span>
                  </div>
                )}
              </div>

              <div className="rounded-xl bg-[#0D1013] border border-[#22272B] p-3.5 space-y-1.5">
                <p className="text-[11px] font-semibold text-[#F5F7F6]">
                  Active Entitlements After Approval
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {selectedRequest.requestedEnabledFeatures.map((f) => (
                    <span
                      key={f.key}
                      className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[10px] text-emerald-200"
                    >
                      {f.label}
                    </span>
                  ))}
                </div>
                {selectedRequest.removedFeatures.length > 0 && (
                  <p className="text-[11px] text-amber-300 pt-1">
                    Removed on downgrade:{' '}
                    {selectedRequest.removedFeatures.map((f) => f.label).join(', ')}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[#B8C0C8] mb-1">
                  Approval Audit Note (Optional)
                </label>
                <input
                  type="text"
                  value={approvalNotes}
                  onChange={(e) => setApprovalNotes(e.target.value)}
                  placeholder="Optional internal note for plan change history"
                  className="w-full min-h-[36px] px-3 rounded-lg bg-[#0D1013] border border-[#2A323A] text-xs text-[#F5F7F6]"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#22272B] bg-[#0D1013] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={approving}
                onClick={() => setConfirmApproveOpen(false)}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#181D22] hover:bg-[#232A31] text-xs font-semibold text-[#D6DCE2] cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                data-testid="pcr-confirm-approve-btn"
                disabled={approving}
                onClick={() => void handleConfirmApprove()}
                className="min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#07110B] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>{approving ? 'Applying Plan...' : 'Confirm & Apply Plan'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== POST-APPROVAL WHATSAPP NOTIFICATION MODAL ==================== */}
      {whatsAppNotify && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pcr-whatsapp-notify-title"
        >
          <div className="w-full max-w-lg rounded-2xl bg-[#111315] border border-emerald-500/35 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#22272B] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquare
                  className="w-4 h-4 text-emerald-400"
                  aria-hidden="true"
                />
                <h4
                  id="pcr-whatsapp-notify-title"
                  className="text-sm font-bold text-[#F5F7F6]"
                >
                  Notify Gym Owner via WhatsApp
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setWhatsAppNotify(null)}
                className="text-[#8C949C] hover:text-white cursor-pointer"
                aria-label="Close WhatsApp notification modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <p className="text-[#B8C0C8]">
                Plan change approved for{' '}
                <strong className="text-[#F5F7F6]">
                  {whatsAppNotify.request.gymName}
                </strong>
                . Review or customize the confirmation message below before opening
                WhatsApp.
              </p>
              <p className="text-[11px] text-[#8C949C]">
                Recipient: {whatsAppNotify.request.ownerName} (
                {whatsAppNotify.recipientDisplay})
              </p>
              <textarea
                rows={8}
                value={whatsAppNotify.message}
                onChange={(e) =>
                  setWhatsAppNotify((prev) =>
                    prev ? { ...prev, message: e.target.value } : null
                  )
                }
                aria-label="Editable WhatsApp plan approval message"
                className="w-full px-3 py-2.5 rounded-xl bg-[#0D1013] border border-[#28313A] text-xs text-[#F5F7F6] leading-relaxed"
              />
            </div>

            <div className="px-5 py-3.5 border-t border-[#22272B] bg-[#0D1013] flex items-center justify-between gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  if (navigator.clipboard) {
                    void navigator.clipboard.writeText(whatsAppNotify.message);
                    setCopiedMsg(true);
                  }
                }}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#181D22] hover:bg-[#232A31] border border-[#2A323A] text-xs font-semibold text-[#D6DCE2] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{copiedMsg ? 'Copied' : 'Copy Message'}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setWhatsAppNotify(null)}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#181D22] hover:bg-[#232A31] text-xs font-semibold text-[#B8C0C8] cursor-pointer"
                >
                  Done
                </button>
                <a
                  href={buildWhatsAppUrlForMessage(
                    whatsAppNotify.recipientDigits,
                    whatsAppNotify.message
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#07110B] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <span>Open WhatsApp</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
