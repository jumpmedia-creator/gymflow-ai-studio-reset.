import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  EyeOff,
  HelpCircle,
  History,
  MessageSquare,
  Phone,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import {
  type PlatformIgnoredOwnerRequestItem,
  type PlatformOwnerRequestActionItem,
  type PlatformOwnerRequestSummary,
  type PlatformOwnerRequestType,
} from '../../services/calculations/platformActionCenter';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { formatBillingIntervalLabel } from '../../services/calculations/saasBillingCalculations';

interface SuperAdminActionCentreRequestsProps {
  ownerRequests: PlatformOwnerRequestActionItem[];
  ignoredRequests: PlatformIgnoredOwnerRequestItem[];
  summary: PlatformOwnerRequestSummary;
  busyRequestKey: string | null;
  onOpenRequest: (item: PlatformOwnerRequestActionItem) => void;
  onIgnoreRequest: (
    item: PlatformOwnerRequestActionItem,
    note?: string
  ) => Promise<void>;
  onRestoreRequest: (item: PlatformIgnoredOwnerRequestItem) => Promise<void>;
}

function formatDateTimeDisplay(iso: string): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getTypeAccent(requestType: PlatformOwnerRequestType): {
  iconWrap: string;
  labelClass: string;
  borderHover: string;
  badgeClass: string;
} {
  if (requestType === 'WHATSAPP_CREDIT_REQUEST') {
    return {
      iconWrap: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25',
      labelClass: 'text-emerald-400',
      borderHover: 'hover:border-emerald-500/40',
      badgeClass: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
    };
  }
  if (requestType === 'PLAN_SWITCH_REQUEST') {
    return {
      iconWrap: 'bg-violet-500/15 text-violet-400 border-violet-500/25',
      labelClass: 'text-violet-400',
      borderHover: 'hover:border-violet-500/40',
      badgeClass: 'bg-violet-500/10 text-violet-300 border-violet-500/25',
    };
  }
  return {
    iconWrap: 'bg-sky-500/15 text-sky-400 border-sky-500/25',
    labelClass: 'text-sky-400',
    borderHover: 'hover:border-sky-500/40',
    badgeClass: 'bg-sky-500/10 text-sky-300 border-sky-500/25',
  };
}

function getStatusBadgeClass(item: PlatformOwnerRequestActionItem): string {
  if (item.needsPaymentVerification) {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  }
  const normalized = item.status.toUpperCase();
  if (
    normalized === 'VERIFIED' ||
    normalized === 'APPROVED' ||
    normalized === 'RESOLVED' ||
    normalized === 'CLOSED'
  ) {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  }
  if (normalized === 'REJECTED' || normalized === 'CANCELLED') {
    return 'bg-red-500/15 text-red-300 border-red-500/30';
  }
  if (normalized === 'IN_PROGRESS' || normalized === 'WAITING_FOR_OWNER') {
    return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
  }
  return 'bg-zinc-800 text-zinc-200 border-zinc-700';
}

function RequestTypeIcon({
  requestType,
}: {
  requestType: PlatformOwnerRequestType;
}) {
  if (requestType === 'WHATSAPP_CREDIT_REQUEST') {
    return <MessageSquare className="w-4 h-4" />;
  }
  if (requestType === 'PLAN_SWITCH_REQUEST') {
    return <Sparkles className="w-4 h-4" />;
  }
  return <HelpCircle className="w-4 h-4" />;
}

export const SuperAdminActionCentreRequests: React.FC<
  SuperAdminActionCentreRequestsProps
> = ({
  ownerRequests,
  ignoredRequests,
  summary,
  busyRequestKey,
  onOpenRequest,
  onIgnoreRequest,
  onRestoreRequest,
}) => {
  const [viewMode, setViewMode] = useState<'ACTIVE' | 'IGNORED'>('ACTIVE');
  const [typeFilter, setTypeFilter] = useState<
    PlatformOwnerRequestType | 'ALL'
  >('ALL');
  const [pendingIgnoreItem, setPendingIgnoreItem] =
    useState<PlatformOwnerRequestActionItem | null>(null);
  const [ignoreNote, setIgnoreNote] = useState('');
  const [ignoreSubmitting, setIgnoreSubmitting] = useState(false);

  const visibleActiveRequests = useMemo(() => {
    if (typeFilter === 'ALL') return ownerRequests;
    return ownerRequests.filter((item) => item.requestType === typeFilter);
  }, [ownerRequests, typeFilter]);

  const handleToggleTypeFilter = (target: PlatformOwnerRequestType) => {
    setViewMode('ACTIVE');
    setTypeFilter((prev) => (prev === target ? 'ALL' : target));
  };

  const handleConfirmIgnore = async () => {
    if (!pendingIgnoreItem || ignoreSubmitting) return;
    setIgnoreSubmitting(true);
    try {
      await onIgnoreRequest(
        pendingIgnoreItem,
        ignoreNote.trim() ? ignoreNote.trim() : undefined
      );
      setPendingIgnoreItem(null);
      setIgnoreNote('');
    } finally {
      setIgnoreSubmitting(false);
    }
  };

  return (
    <div
      data-testid="platform-owner-requests-section"
      className="rounded-xl border border-[#22272B] bg-[#0B0D0F]/70 p-4 space-y-4"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h3 className="text-sm font-bold text-white tracking-tight">
            Gym Owner Requests
          </h3>
          <span
            data-testid="ac-unresolved-total-badge"
            className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
              summary.unresolvedTotal > 0
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : 'bg-[#161A1D] text-zinc-400 border-[#262B30]'
            }`}
          >
            {summary.unresolvedTotal > 0
              ? `${summary.unresolvedTotal} unresolved`
              : '0 unresolved'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {viewMode === 'ACTIVE' && typeFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setTypeFilter('ALL')}
              className="px-2.5 py-1 rounded-lg border border-[#262B30] bg-[#161A1D] hover:bg-[#1E2328] text-[11px] font-semibold text-zinc-300"
            >
              Show All Types
            </button>
          )}
          <button
            type="button"
            data-testid="toggle-ignored-requests-btn"
            onClick={() =>
              setViewMode((prev) => (prev === 'ACTIVE' ? 'IGNORED' : 'ACTIVE'))
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
              viewMode === 'IGNORED'
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                : 'border-[#262B30] bg-[#161A1D] hover:bg-[#1E2328] text-zinc-300'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            {viewMode === 'IGNORED'
              ? `Back to Active (${summary.unresolvedTotal})`
              : `Ignored History (${summary.ignoredRequestsCount})`}
          </button>
        </div>
      </div>

      {/* 4-Card Summary Counts */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => handleToggleTypeFilter('WHATSAPP_CREDIT_REQUEST')}
          data-testid="ac-count-whatsapp"
          className={`text-left p-3 rounded-lg border transition-colors ${
            viewMode === 'ACTIVE' && typeFilter === 'WHATSAPP_CREDIT_REQUEST'
              ? 'border-emerald-500/50 bg-emerald-500/10'
              : 'border-[#1E2328] bg-[#111315] hover:border-[#2C333A]'
          }`}
        >
          <div className="text-[11px] font-medium text-zinc-400">
            Pending WhatsApp Credit Requests
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-xl font-bold text-white tabular-nums">
              {summary.pendingWhatsAppCreditRequests}
            </span>
            <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleToggleTypeFilter('PLAN_SWITCH_REQUEST')}
          data-testid="ac-count-plan-switch"
          className={`text-left p-3 rounded-lg border transition-colors ${
            viewMode === 'ACTIVE' && typeFilter === 'PLAN_SWITCH_REQUEST'
              ? 'border-violet-500/50 bg-violet-500/10'
              : 'border-[#1E2328] bg-[#111315] hover:border-[#2C333A]'
          }`}
        >
          <div className="text-[11px] font-medium text-zinc-400">
            Pending Plan Switch Requests
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-xl font-bold text-white tabular-nums">
              {summary.pendingPlanSwitchRequests}
            </span>
            <Sparkles className="w-3.5 h-3.5 text-violet-400" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleToggleTypeFilter('SUPPORT_TICKET')}
          data-testid="ac-count-support"
          className={`text-left p-3 rounded-lg border transition-colors ${
            viewMode === 'ACTIVE' && typeFilter === 'SUPPORT_TICKET'
              ? 'border-sky-500/50 bg-sky-500/10'
              : 'border-[#1E2328] bg-[#111315] hover:border-[#2C333A]'
          }`}
        >
          <div className="text-[11px] font-medium text-zinc-400">
            Open Support Tickets
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-xl font-bold text-white tabular-nums">
              {summary.openSupportTickets}
            </span>
            <HelpCircle className="w-3.5 h-3.5 text-sky-400" />
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setViewMode((prev) => (prev === 'IGNORED' ? 'ACTIVE' : 'IGNORED'))
          }
          data-testid="ac-count-ignored"
          className={`text-left p-3 rounded-lg border transition-colors ${
            viewMode === 'IGNORED'
              ? 'border-amber-500/50 bg-amber-500/10'
              : 'border-[#1E2328] bg-[#111315] hover:border-[#2C333A]'
          }`}
        >
          <div className="text-[11px] font-medium text-zinc-400">
            Ignored Requests
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-xl font-bold text-white tabular-nums">
              {summary.ignoredRequestsCount}
            </span>
            <EyeOff className="w-3.5 h-3.5 text-amber-400" />
          </div>
        </button>
      </div>

      {/* Active Requests View */}
      {viewMode === 'ACTIVE' ? (
        visibleActiveRequests.length === 0 ? (
          <div
            data-testid="owner-requests-empty"
            className="rounded-lg border border-[#1E2328] bg-[#111315] px-4 py-6 text-center"
          >
            <CheckCircle2 className="w-6 h-6 text-emerald-400 mx-auto mb-1.5" />
            <p className="text-xs font-semibold text-white">
              {typeFilter === 'ALL'
                ? 'No pending Gym Owner requests'
                : 'No pending requests in this category'}
            </p>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              New WhatsApp credit requests, plan switch requests, and support
              tickets appear here automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleActiveRequests.map((item) => {
              const accent = getTypeAccent(item.requestType);
              const isBusy = busyRequestKey === item.id;
              return (
                <div
                  key={item.id}
                  data-testid={`owner-request-card-${item.requestId}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenRequest(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenRequest(item);
                    }
                  }}
                  className={`group cursor-pointer rounded-xl border border-[#22272B] ${accent.borderHover} bg-[#111315] p-3.5 transition-colors`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                    {/* Left Body */}
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div
                        className={`mt-0.5 w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${accent.iconWrap}`}
                      >
                        <RequestTypeIcon requestType={item.requestType} />
                      </div>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        {/* Top Label & Badges */}
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-xs font-bold tracking-tight ${accent.labelClass}`}
                          >
                            {item.typeLabel}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${getStatusBadgeClass(
                              item
                            )}`}
                          >
                            {item.statusLabel}
                          </span>
                          {item.needsPaymentVerification && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-[10px] font-bold text-amber-300">
                              <ShieldAlert className="w-3 h-3" />
                              Needs Verification
                            </span>
                          )}
                        </div>

                        {/* Gym Identity & Owner */}
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                          <span className="font-semibold text-white">
                            {item.gymName}
                          </span>
                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[#181C20] border border-[#262B30] text-zinc-300">
                            {item.gymCode}
                          </span>
                          <span className="text-zinc-400">
                            Owner:{' '}
                            <span className="text-zinc-200 font-medium">
                              {item.ownerName}
                            </span>
                          </span>
                          {item.requestType === 'WHATSAPP_CREDIT_REQUEST' &&
                            item.ownerPhone && (
                              <span className="inline-flex items-center gap-1 text-zinc-400">
                                <Phone className="w-3 h-3 text-zinc-500" />
                                <span className="text-zinc-300">
                                  {item.ownerPhone}
                                </span>
                              </span>
                            )}
                        </div>

                        {/* Request-Specific Metadata Strip */}
                        {item.requestType === 'WHATSAPP_CREDIT_REQUEST' && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-300">
                            <span>
                              Package:{' '}
                              <strong className="text-white">
                                {item.details.packLabel ?? 'WhatsApp Credits'}
                              </strong>{' '}
                              ({(item.details.credits ?? 0).toLocaleString('en-IN')}{' '}
                              credits)
                            </span>
                            <span>
                              Payable:{' '}
                              <strong className="text-emerald-300">
                                {formatCurrencyMinor(
                                  item.details.amountMinor ?? 0
                                )}
                              </strong>
                            </span>
                            {item.details.paymentReference && (
                              <span>
                                Ref:{' '}
                                <code className="font-mono text-[11px] text-zinc-200 bg-[#181C20] px-1.5 py-0.5 rounded">
                                  {item.details.paymentReference}
                                </code>
                              </span>
                            )}
                          </div>
                        )}

                        {item.requestType === 'PLAN_SWITCH_REQUEST' && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-300">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="text-zinc-400">
                                {item.details.currentPlanName}
                              </span>
                              <ArrowRight className="w-3 h-3 text-zinc-500" />
                              <strong className="text-white">
                                {item.details.requestedPlanName}
                              </strong>
                            </span>
                            {item.details.requestedBillingInterval && (
                              <span>
                                Tenure:{' '}
                                <strong className="text-zinc-200">
                                  {formatBillingIntervalLabel(
                                    item.details.requestedBillingInterval
                                  )}
                                </strong>
                              </span>
                            )}
                            <span>
                              Payable:{' '}
                              <strong className="text-emerald-300">
                                {formatCurrencyMinor(
                                  item.details.amountPayableMinor ?? 0
                                )}
                              </strong>
                            </span>
                            {item.details.paymentReference && (
                              <span>
                                Ref:{' '}
                                <code className="font-mono text-[11px] text-zinc-200 bg-[#181C20] px-1.5 py-0.5 rounded">
                                  {item.details.paymentReference}
                                </code>
                              </span>
                            )}
                          </div>
                        )}

                        {item.requestType === 'SUPPORT_TICKET' && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-300">
                            {item.details.ticketNumber && (
                              <span className="font-mono text-[11px] text-sky-300 bg-sky-500/10 border border-sky-500/20 px-1.5 py-0.5 rounded">
                                {item.details.ticketNumber}
                              </span>
                            )}
                            {item.details.categoryLabel && (
                              <span className="text-zinc-400">
                                {item.details.categoryLabel}
                              </span>
                            )}
                            <span className="font-medium text-white truncate max-w-xl">
                              {item.details.subject ?? item.summary}
                            </span>
                          </div>
                        )}

                        {/* Timestamp */}
                        <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
                          <Clock className="w-3 h-3" />
                          <span>
                            Submitted {formatDateTimeDisplay(item.submittedAt)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Right Action Buttons */}
                    <div className="flex items-center gap-2 shrink-0 self-end lg:self-center">
                      <button
                        type="button"
                        data-testid={`open-owner-request-${item.requestId}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenRequest(item);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07110C] text-xs font-bold transition-colors"
                      >
                        {item.actionLabel}
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        data-testid={`ignore-owner-request-${item.requestId}`}
                        disabled={isBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPendingIgnoreItem(item);
                          setIgnoreNote('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#2A3036] bg-[#161A1D] hover:bg-[#1E2328] text-zinc-300 hover:text-white text-xs font-semibold transition-colors disabled:opacity-50"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                        Ignore
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* Ignored Requests History View */
        <div
          data-testid="ignored-owner-requests-view"
          className="space-y-2.5"
        >
          <div className="flex items-center justify-between text-xs text-zinc-400 px-1">
            <span>
              Ignored requests remain untouched in their original management
              sections. Restore any unresolved item back to the Action Centre
              below.
            </span>
          </div>

          {ignoredRequests.length === 0 ? (
            <div className="rounded-lg border border-[#1E2328] bg-[#111315] px-4 py-6 text-center">
              <p className="text-xs font-semibold text-zinc-300">
                No ignored Gym Owner requests
              </p>
              <p className="text-[11px] text-zinc-500 mt-0.5">
                Requests ignored from the Action Centre will be tracked here
                with who ignored them and when.
              </p>
            </div>
          ) : (
            ignoredRequests.map((item) => {
              const isBusy = busyRequestKey === item.id;
              return (
                <div
                  key={item.id}
                  data-testid={`ignored-owner-request-card-${item.requestId}`}
                  className="rounded-xl border border-[#22272B] bg-[#111315] p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-zinc-200">
                        {item.typeLabel}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${getStatusBadgeClass(
                          item
                        )}`}
                      >
                        {item.statusLabel}
                      </span>
                      {item.isResolved && (
                        <span className="px-2 py-0.5 rounded border border-zinc-700 bg-zinc-800/80 text-[10px] font-semibold text-zinc-400">
                          Already Resolved
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
                      <span className="font-semibold text-white">
                        {item.gymName}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-400">
                        {item.gymCode}
                      </span>
                      <span className="text-zinc-400">· {item.summary}</span>
                    </div>

                    <div className="text-[11px] text-zinc-500">
                      Ignored by{' '}
                      <span className="text-zinc-300 font-medium">
                        {item.ignoredByName}
                      </span>{' '}
                      on {formatDateTimeDisplay(item.ignoredAt)}
                      {item.ignoreNote ? ` · Note: ${item.ignoreNote}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenRequest(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#2A3036] bg-[#161A1D] hover:bg-[#1E2328] text-xs font-semibold text-zinc-200"
                    >
                      Open Original
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      data-testid={`restore-owner-request-${item.requestId}`}
                      disabled={isBusy}
                      onClick={() => onRestoreRequest(item)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 text-xs font-bold transition-colors disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restore to Action Centre
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Confirmation Modal for Ignore */}
      {pendingIgnoreItem && (
        <div
          data-testid="ignore-owner-request-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !ignoreSubmitting && setPendingIgnoreItem(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#262B30] bg-[#111315] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-base font-bold text-white">
                  Ignore Request in Action Centre?
                </h4>
                <p className="text-xs text-zinc-400 mt-1">
                  {pendingIgnoreItem.gymName} ({pendingIgnoreItem.gymCode}) ·{' '}
                  {pendingIgnoreItem.typeLabel}
                </p>
              </div>
              <button
                type="button"
                disabled={ignoreSubmitting}
                onClick={() => setPendingIgnoreItem(null)}
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-[#1C2126]"
                aria-label="Close confirmation dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-200 leading-relaxed">
              Ignoring removes this card from the Action Centre only. The
              original request will <strong>not</strong> be deleted, approved,
              rejected, refunded, cancelled, or closed, and will stay available
              in its management section. You can restore it anytime from Ignored
              History.
            </div>

            <div>
              <label
                htmlFor="ignore-request-note"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Optional internal note
              </label>
              <input
                id="ignore-request-note"
                type="text"
                maxLength={300}
                value={ignoreNote}
                onChange={(e) => setIgnoreNote(e.target.value)}
                placeholder="e.g. Waiting for bank statement settlement"
                className="w-full rounded-lg border border-[#2A3036] bg-[#0B0D0F] px-3 py-2 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={ignoreSubmitting}
                onClick={() => setPendingIgnoreItem(null)}
                className="px-3.5 py-2 rounded-lg border border-[#2A3036] bg-[#161A1D] hover:bg-[#1E2328] text-xs font-semibold text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-ignore-owner-request-btn"
                disabled={ignoreSubmitting}
                onClick={handleConfirmIgnore}
                className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D0F] text-xs font-bold transition-colors disabled:opacity-50"
              >
                {ignoreSubmitting ? 'Ignoring…' : 'Confirm Ignore'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
