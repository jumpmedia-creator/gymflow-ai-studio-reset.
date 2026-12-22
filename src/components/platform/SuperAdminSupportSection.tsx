import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  LifeBuoy,
  Loader2,
  MessageSquare,
  RotateCcw,
  Search,
  Send,
  User,
} from 'lucide-react';
import {
  SUPPORT_TICKET_CATEGORIES,
  SUPPORT_TICKET_STATUSES,
  type SupportTicketCategory,
  type SupportTicketRecord,
  type SupportTicketStatus,
} from '../../types/saas';
import { formatDisplayDateTime } from '../../services/calculations/dateCalculations';
import { apiFetch, ApiError } from '../../utils/apiClient';

interface AdminTicketsListResponse {
  tickets: SupportTicketRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counts: Record<'ALL' | SupportTicketStatus, number>;
}

interface SuperAdminSupportSectionProps {
  onTicketUpdated?: () => void;
  focusedTicketId?: string | null;
  onBackToActionCenter?: () => void;
}

function getStatusBadgeClasses(status: SupportTicketStatus): string {
  switch (status) {
    case 'OPEN':
      return 'bg-[#38BDF8]/10 text-[#7DD3FC] border-[#38BDF8]/30';
    case 'IN_PROGRESS':
      return 'bg-[#F59E0B]/10 text-[#FCD34D] border-[#F59E0B]/30';
    case 'WAITING_FOR_OWNER':
      return 'bg-[#A78BFA]/10 text-[#C4B5FD] border-[#A78BFA]/30';
    case 'RESOLVED':
      return 'bg-[#10B981]/10 text-[#6EE7B7] border-[#10B981]/30';
    case 'CLOSED':
      return 'bg-[#64748B]/15 text-[#9CA3AF] border-[#374151]';
  }
}

function getStatusLabel(status: SupportTicketStatus): string {
  return (
    SUPPORT_TICKET_STATUSES.find((s) => s.value === status)?.label ?? status
  );
}

function getCategoryLabel(category: SupportTicketCategory): string {
  return (
    SUPPORT_TICKET_CATEGORIES.find((c) => c.value === category)?.label ??
    category
  );
}

function makeKey(): string {
  return `adm-rep-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function SuperAdminSupportSection({
  onTicketUpdated,
  focusedTicketId = null,
  onBackToActionCenter,
}: SuperAdminSupportSectionProps) {
  const autoSelectedIdRef = useRef<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | SupportTicketStatus>(
    'ALL'
  );
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const [data, setData] = useState<AdminTicketsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedTicket, setSelectedTicket] =
    useState<SupportTicketRecord | null>(null);
  const [replyBody, setReplyBody] = useState('');
  const [replyNextStatus, setReplyNextStatus] = useState<
    '' | SupportTicketStatus
  >('');
  const [replyKey, setReplyKey] = useState(() => makeKey());
  const [replying, setReplying] = useState(false);

  const [statusDraft, setStatusDraft] = useState<SupportTicketStatus>('OPEN');
  const [assigneeDraft, setAssigneeDraft] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (search.trim()) qs.set('search', search.trim());
      qs.set('page', String(page));
      qs.set('pageSize', String(pageSize));
      const res = await apiFetch<AdminTicketsListResponse>(
        `/api/platform/support/tickets?${qs.toString()}`
      );
      setData(res);
      setSelectedTicket((prev) => {
        if (!prev) return null;
        return res.tickets.find((t) => t.id === prev.id) ?? prev;
      });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load support queue.'
      );
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search, page]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    setPage(1);
  }, [statusFilter, search]);

  const handleSelectTicket = useCallback((ticket: SupportTicketRecord) => {
    setSelectedTicket(ticket);
    setStatusDraft(ticket.status);
    setAssigneeDraft(ticket.assignedToName ?? '');
    setReplyBody('');
    setReplyNextStatus('');
    setActionMessage('');
    setActionError('');
    setReplyKey(makeKey());
  }, []);

  useEffect(() => {
    if (!focusedTicketId) {
      autoSelectedIdRef.current = null;
      return;
    }
    if (autoSelectedIdRef.current === focusedTicketId) return;

    const existing = data?.tickets.find((t) => t.id === focusedTicketId);
    if (existing) {
      autoSelectedIdRef.current = focusedTicketId;
      handleSelectTicket(existing);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch<{ ticket: SupportTicketRecord }>(
          `/api/platform/support/tickets/${encodeURIComponent(focusedTicketId)}`
        );
        if (!cancelled && res.ticket) {
          autoSelectedIdRef.current = focusedTicketId;
          handleSelectTicket(res.ticket);
        }
      } catch {
        // Fallback: queue load will still display available tickets
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [focusedTicketId, data?.tickets, handleSelectTicket]);

  const handleSendAdminReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || replying || !replyBody.trim()) return;
    setReplying(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await apiFetch<{ ticket: SupportTicketRecord }>(
        `/api/platform/support/tickets/${encodeURIComponent(selectedTicket.id)}/replies`,
        {
          method: 'POST',
          body: {
            body: replyBody.trim(),
            nextStatus: replyNextStatus || undefined,
            idempotencyKey: replyKey,
          },
        }
      );
      setSelectedTicket(res.ticket);
      setStatusDraft(res.ticket.status);
      setReplyBody('');
      setReplyNextStatus('');
      setReplyKey(makeKey());
      setActionMessage(
        'Reply posted. Visible immediately in the Gym Owner’s Help & Support inbox.'
      );
      await loadQueue();
      onTicketUpdated?.();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Could not send reply.'
      );
    } finally {
      setReplying(false);
    }
  };

  const handleUpdateStatus = async (
    nextStatus: SupportTicketStatus,
    note?: string
  ) => {
    if (!selectedTicket || updatingStatus) return;
    setUpdatingStatus(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await apiFetch<{ ticket: SupportTicketRecord }>(
        `/api/platform/support/tickets/${encodeURIComponent(selectedTicket.id)}/status`,
        {
          method: 'PATCH',
          body: {
            status: nextStatus,
            assignedToName: assigneeDraft,
            note,
          },
        }
      );
      setSelectedTicket(res.ticket);
      setStatusDraft(res.ticket.status);
      setActionMessage(
        `Ticket status updated to ${getStatusLabel(res.ticket.status)}. In-app notification recorded for the owner.`
      );
      await loadQueue();
      onTicketUpdated?.();
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'Unable to update ticket status.'
      );
    } finally {
      setUpdatingStatus(false);
    }
  };

  return (
    <div className="space-y-4">
      {onBackToActionCenter && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#111315] border border-[#1E2328] rounded-xl px-4 py-2.5">
          <button
            type="button"
            data-testid="back-to-action-center-btn"
            onClick={onBackToActionCenter}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#181D22] hover:bg-[#222930] border border-[#2A3138] text-xs font-semibold text-[#F5F7F6] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-[#10B981]" />
            <span>Back to Action Centre</span>
          </button>
          {focusedTicketId && (
            <span className="text-[11px] font-mono text-[#6EE7B7] bg-[#10B981]/10 border border-[#10B981]/25 px-2.5 py-1 rounded-lg">
              Opened from Action Centre · Exact ticket loaded
            </span>
          )}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#111315] border border-[#1E2328] rounded-xl px-4 py-3.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#10B981]/10 border border-[#10B981]/25 flex items-center justify-center shrink-0">
            <LifeBuoy className="w-4 h-4 text-[#10B981]" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-white tracking-tight">
              Support Ticket Queue
            </h1>
            <p className="text-xs text-[#9CA3AF]">
              Manage owner support tickets across all gyms · Replies appear
              in-app for gym owners
            </p>
          </div>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ticket ID, gym, or subject..."
            className="w-full bg-[#0B0D0F] border border-[#22272B] rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#6B7280] focus:outline-none focus:border-[#10B981]"
          />
        </div>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { value: 'ALL', label: 'All Tickets' },
            ...SUPPORT_TICKET_STATUSES,
          ] as const
        ).map((st) => {
          const count = data?.counts?.[st.value] ?? 0;
          const active = statusFilter === st.value;
          return (
            <button
              key={st.value}
              type="button"
              onClick={() => setStatusFilter(st.value)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                active
                  ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#6EE7B7]'
                  : 'bg-[#111315] border-[#1E2328] text-[#9CA3AF] hover:text-white'
              }`}
            >
              {st.label}{' '}
              <span className="font-mono tabular-nums opacity-75 ml-1">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="bg-[#F43F5E]/10 border border-[#F43F5E]/30 rounded-xl px-4 py-3 text-xs text-[#FDA4AF] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-[#F43F5E] shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Queue + Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Ticket Queue List */}
        <div className="lg:col-span-5 bg-[#111315] border border-[#1E2328] rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-[#1E2328] flex items-center justify-between text-xs text-[#9CA3AF]">
            <span className="font-semibold text-[#E5E7EB]">
              Tickets ({data?.total ?? 0})
            </span>
            {data && data.totalPages > 1 && (
              <span className="font-mono tabular-nums">
                Page {data.page}/{data.totalPages}
              </span>
            )}
          </div>

          {loading && !data ? (
            <div className="p-8 flex items-center justify-center">
              <Loader2 className="w-5 h-5 text-[#10B981] animate-spin" />
            </div>
          ) : !data || data.tickets.length === 0 ? (
            <div className="p-8 text-center space-y-1.5">
              <MessageSquare className="w-7 h-7 text-[#374151] mx-auto" />
              <p className="text-xs text-[#9CA3AF]">
                No support tickets match the current filter.
              </p>
            </div>
          ) : (
            <>
              <div className="divide-y divide-[#1A1E24] max-h-[560px] overflow-y-auto">
                {data.tickets.map((ticket) => {
                  const isSelected = selectedTicket?.id === ticket.id;
                  return (
                    <button
                      key={ticket.id}
                      type="button"
                      onClick={() => handleSelectTicket(ticket)}
                      className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                        isSelected ? 'bg-[#181C21]' : 'hover:bg-[#15181C]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono text-[#10B981]">
                          {ticket.ticketNumber}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${getStatusBadgeClasses(
                            ticket.status
                          )}`}
                        >
                          {getStatusLabel(ticket.status)}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-white mt-1 line-clamp-1">
                        {ticket.subject}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11px] text-[#9CA3AF]">
                        <span className="inline-flex items-center gap-1">
                          <Building2 className="w-3 h-3 text-[#6B7280]" />
                          {ticket.gymName}
                        </span>
                        <span>·</span>
                        <span>{ticket.ownerName}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-1.5 text-[10px] text-[#6B7280]">
                        <span>{getCategoryLabel(ticket.category)}</span>
                        <span className="font-mono tabular-nums">
                          {formatDisplayDateTime(ticket.updatedAt)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {data.totalPages > 1 && (
                <div className="px-4 py-2.5 border-t border-[#1E2328] flex items-center justify-between">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#181B1F] border border-[#2C313A] text-xs text-white disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>
                  <span className="text-xs font-mono text-[#9CA3AF]">
                    {data.page} / {data.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= data.totalPages}
                    onClick={() =>
                      setPage((p) => Math.min(data.totalPages, p + 1))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#181B1F] border border-[#2C313A] text-xs text-white disabled:opacity-40 cursor-pointer"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Ticket Detail & Admin Actions */}
        <div className="lg:col-span-7 bg-[#111315] border border-[#1E2328] rounded-xl flex flex-col min-h-[480px]">
          {!selectedTicket ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
              <LifeBuoy className="w-8 h-8 text-[#2C313A]" />
              <p className="text-sm font-medium text-[#D1D5DB]">
                Select a ticket from the queue
              </p>
              <p className="text-xs text-[#6B7280] max-w-sm">
                Review complete conversation history, reply to the Gym Owner,
                and update ticket status.
              </p>
            </div>
          ) : (
            <>
              {/* Ticket Meta Header */}
              <div className="px-4 py-3.5 border-b border-[#1E2328] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-semibold text-[#10B981]">
                      {selectedTicket.ticketNumber}
                    </span>
                    <span className="text-xs text-[#6B7280]">·</span>
                    <span className="text-xs text-[#9CA3AF]">
                      {getCategoryLabel(selectedTicket.category)}
                    </span>
                  </div>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${getStatusBadgeClasses(
                      selectedTicket.status
                    )}`}
                  >
                    {getStatusLabel(selectedTicket.status)}
                  </span>
                </div>

                <h2 className="text-sm font-semibold text-white">
                  {selectedTicket.subject}
                </h2>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#9CA3AF]">
                  <span className="inline-flex items-center gap-1">
                    <Building2 className="w-3 h-3 text-[#6B7280]" />
                    {selectedTicket.gymName}{' '}
                    <span className="font-mono text-[#6B7280]">
                      ({selectedTicket.gymId})
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <User className="w-3 h-3 text-[#6B7280]" />
                    {selectedTicket.ownerName}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3 text-[#6B7280]" />
                    Created {formatDisplayDateTime(selectedTicket.createdAt)}
                  </span>
                </div>

                {/* Status & Quick Actions Bar */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#1A1E24]">
                  <select
                    value={statusDraft}
                    onChange={(e) =>
                      setStatusDraft(e.target.value as SupportTicketStatus)
                    }
                    aria-label="Ticket status"
                    className="bg-[#0B0D0F] border border-[#22272B] rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-[#10B981]"
                  >
                    {SUPPORT_TICKET_STATUSES.map((st) => (
                      <option
                        key={st.value}
                        value={st.value}
                        className="bg-[#111315]"
                      >
                        {st.label}
                      </option>
                    ))}
                  </select>

                  <input
                    type="text"
                    value={assigneeDraft}
                    onChange={(e) => setAssigneeDraft(e.target.value)}
                    placeholder="Assignee (optional)"
                    maxLength={80}
                    className="bg-[#0B0D0F] border border-[#22272B] rounded-lg px-2.5 py-1 text-xs text-white placeholder-[#6B7280] w-36 focus:outline-none focus:border-[#10B981]"
                  />

                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => void handleUpdateStatus(statusDraft)}
                    className="px-2.5 py-1 rounded-lg bg-[#181B1F] border border-[#2C313A] text-xs font-medium text-white hover:border-[#10B981] disabled:opacity-50 cursor-pointer"
                  >
                    Update Status
                  </button>

                  {selectedTicket.status !== 'RESOLVED' &&
                  selectedTicket.status !== 'CLOSED' ? (
                    <button
                      type="button"
                      disabled={updatingStatus}
                      onClick={() => void handleUpdateStatus('RESOLVED')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#10B981]/15 border border-[#10B981]/35 text-xs font-medium text-[#6EE7B7] hover:bg-[#10B981]/25 disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      Mark Resolved
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={updatingStatus}
                      onClick={() =>
                        void handleUpdateStatus('OPEN', 'Reopened by Admin')
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#38BDF8]/15 border border-[#38BDF8]/35 text-xs font-medium text-[#7DD3FC] hover:bg-[#38BDF8]/25 disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reopen Ticket
                    </button>
                  )}
                </div>

                {actionMessage && (
                  <p className="text-[11px] text-[#6EE7B7]">{actionMessage}</p>
                )}
                {actionError && (
                  <p className="text-[11px] text-[#FDA4AF]">{actionError}</p>
                )}
              </div>

              {/* Conversation Thread + History */}
              <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[340px]">
                {selectedTicket.messages.map((msg) => {
                  const isAdmin = msg.senderRole === 'SUPER_ADMIN';
                  return (
                    <div
                      key={msg.id}
                      className={`rounded-xl p-3 border ${
                        isAdmin
                          ? 'bg-[#10B981]/5 border-[#10B981]/25'
                          : 'bg-[#0B0D0F] border-[#1E2328]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span
                          className={`text-xs font-semibold ${
                            isAdmin ? 'text-[#6EE7B7]' : 'text-white'
                          }`}
                        >
                          {msg.senderName}{' '}
                          <span className="text-[10px] font-normal text-[#9CA3AF]">
                            ({isAdmin ? 'Super Admin' : 'Gym Owner'})
                          </span>
                        </span>
                        <span className="text-[10px] font-mono text-[#6B7280]">
                          {formatDisplayDateTime(msg.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-[#E5E7EB] whitespace-pre-wrap leading-relaxed">
                        {msg.body}
                      </p>
                    </div>
                  );
                })}

                {selectedTicket.history.filter(
                  (h) => h.type === 'STATUS_CHANGED'
                ).length > 0 && (
                  <div className="pt-2 border-t border-[#1A1E24] space-y-1">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                      Status History
                    </p>
                    {selectedTicket.history
                      .filter((h) => h.type === 'STATUS_CHANGED')
                      .map((ev) => (
                        <div
                          key={ev.id}
                          className="flex items-center justify-between gap-2 text-[11px] text-[#9CA3AF]"
                        >
                          <span>
                            {ev.actorName}:{' '}
                            {ev.fromStatus
                              ? getStatusLabel(ev.fromStatus)
                              : 'New'}{' '}
                            →{' '}
                            {ev.toStatus ? getStatusLabel(ev.toStatus) : ''}
                            {ev.note ? ` (${ev.note})` : ''}
                          </span>
                          <span className="font-mono text-[10px] text-[#6B7280]">
                            {formatDisplayDateTime(ev.createdAt)}
                          </span>
                        </div>
                      ))}
                  </div>
                )}
              </div>

              {/* Admin Reply Composer */}
              <form
                onSubmit={handleSendAdminReply}
                className="p-3.5 border-t border-[#1E2328] space-y-2.5 bg-[#0D0F12] rounded-b-xl"
              >
                <textarea
                  rows={2}
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder="Write a reply to the gym owner..."
                  className="w-full bg-[#111315] border border-[#22272B] rounded-lg px-3 py-2 text-xs text-white placeholder-[#6B7280] focus:outline-none focus:border-[#10B981] resize-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[#6B7280]">
                      Also set status:
                    </span>
                    <select
                      value={replyNextStatus}
                      onChange={(e) =>
                        setReplyNextStatus(
                          e.target.value as '' | SupportTicketStatus
                        )
                      }
                      aria-label="Optional status update with reply"
                      className="bg-[#111315] border border-[#22272B] rounded-md px-2 py-1 text-[11px] text-white focus:outline-none focus:border-[#10B981]"
                    >
                      <option value="" className="bg-[#111315]">
                        Keep current
                      </option>
                      {SUPPORT_TICKET_STATUSES.map((st) => (
                        <option
                          key={st.value}
                          value={st.value}
                          className="bg-[#111315]"
                        >
                          {st.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="submit"
                    disabled={replying || !replyBody.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#10B981] text-[#051B11] text-xs font-semibold hover:bg-[#059669] disabled:opacity-50 cursor-pointer"
                  >
                    {replying ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    Send Reply
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
