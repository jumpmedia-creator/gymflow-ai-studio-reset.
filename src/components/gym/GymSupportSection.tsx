import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  LifeBuoy,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  Send,
  X,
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

interface GymSupportSectionProps {
  gymId: string;
  gymName: string;
  ownerName: string;
}

interface GymTicketsListResponse {
  tickets: SupportTicketRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counts: Record<'ALL' | SupportTicketStatus, number>;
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

function makeIdempotencyKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function GymSupportSection({
  gymId,
  gymName,
  ownerName,
}: GymSupportSectionProps) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | SupportTicketStatus>(
    'ALL'
  );
  const [search, setSearch] = useState('');
  const [listData, setListData] = useState<GymTicketsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [category, setCategory] =
    useState<SupportTicketCategory>('TECHNICAL_ISSUE');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [createKey, setCreateKey] = useState(() => makeIdempotencyKey('sup'));
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [successBanner, setSuccessBanner] = useState('');

  const [selectedTicket, setSelectedTicket] =
    useState<SupportTicketRecord | null>(null);
  const [replyBody, setReplyBody] = useState('');
  const [replyKey, setReplyKey] = useState(() => makeIdempotencyKey('rep'));
  const [replying, setReplying] = useState(false);
  const [replyError, setReplyError] = useState('');

  const loadTickets = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiFetch<GymTicketsListResponse>(
        `/api/gym/${encodeURIComponent(gymId)}/support/tickets?${qs.toString()}`
      );
      setListData(res);
      setSelectedTicket((prev) =>
        prev ? res.tickets.find((t) => t.id === prev.id) ?? prev : null
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load support tickets.'
      );
    } finally {
      setLoading(false);
    }
  }, [gymId, statusFilter, search]);

  useEffect(() => {
    setSelectedTicket(null);
    setShowCreateForm(false);
    setSuccessBanner('');
  }, [gymId]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  const handleCreateTicket = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError('');
    setSuccessBanner('');

    if (subject.trim().length < 3 || subject.trim().length > 160) {
      setFormError('Subject must be between 3 and 160 characters.');
      return;
    }
    if (description.trim().length < 5 || description.trim().length > 4000) {
      setFormError('Description must be between 5 and 4000 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{
        ticket: SupportTicketRecord;
        duplicate: boolean;
      }>(`/api/gym/${encodeURIComponent(gymId)}/support/tickets`, {
        method: 'POST',
        body: {
          category,
          subject: subject.trim(),
          description: description.trim(),
          idempotencyKey: createKey,
        },
      });
      setSubject('');
      setDescription('');
      setCreateKey(makeIdempotencyKey('sup'));
      setShowCreateForm(false);
      setSelectedTicket(res.ticket);
      setSuccessBanner(
        res.duplicate
          ? `Support ticket ${res.ticket.ticketNumber} was already submitted and is open below.`
          : `Support ticket ${res.ticket.ticketNumber} has been submitted. Our team will review it and reply here.`
      );
      await loadTickets();
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : 'Could not submit support ticket. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || replying) return;
    setReplyError('');
    if (!replyBody.trim()) {
      setReplyError('Please enter a reply message.');
      return;
    }
    setReplying(true);
    try {
      const res = await apiFetch<{ ticket: SupportTicketRecord }>(
        `/api/gym/${encodeURIComponent(gymId)}/support/tickets/${encodeURIComponent(selectedTicket.id)}/replies`,
        {
          method: 'POST',
          body: {
            body: replyBody.trim(),
            idempotencyKey: replyKey,
          },
        }
      );
      setSelectedTicket(res.ticket);
      setReplyBody('');
      setReplyKey(makeIdempotencyKey('rep'));
      await loadTickets();
    } catch (err) {
      setReplyError(
        err instanceof ApiError ? err.message : 'Unable to send reply.'
      );
    } finally {
      setReplying(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#111315] border border-[#1E2328] rounded-xl px-4 py-3.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#10B981]/10 border border-[#10B981]/25 flex items-center justify-center shrink-0">
            <LifeBuoy className="w-4 h-4 text-[#10B981]" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-white tracking-tight">
              Help &amp; Support
            </h1>
            <p className="text-xs text-[#9CA3AF] truncate">
              Submit issues, billing questions, or feedback for{' '}
              <span className="text-white font-medium">{gymName}</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowCreateForm((v) => !v);
            setFormError('');
            setCreateKey(makeIdempotencyKey('sup'));
          }}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#10B981] text-[#051B11] text-xs font-semibold hover:bg-[#059669] transition-colors cursor-pointer shrink-0"
        >
          {showCreateForm ? (
            <>
              <X className="w-3.5 h-3.5" />
              Close Form
            </>
          ) : (
            <>
              <Plus className="w-3.5 h-3.5" />
              New Support Ticket
            </>
          )}
        </button>
      </div>

      {successBanner && (
        <div
          data-testid="support-success-banner"
          className="bg-[#10B981]/10 border border-[#10B981]/30 rounded-xl px-4 py-3 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 text-xs text-[#6EE7B7]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessBanner('')}
            className="text-[#6EE7B7] hover:text-white cursor-pointer"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* New Ticket Form */}
      {showCreateForm && (
        <form
          data-testid="support-ticket-form"
          onSubmit={handleCreateTicket}
          className="bg-[#111315] border border-[#1E2328] rounded-xl p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2328] pb-3">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Submit a Support Request
              </h2>
              <p className="text-xs text-[#9CA3AF] mt-0.5">
                Automatically linked to{' '}
                <span className="text-white">{gymName}</span> · Owner:{' '}
                <span className="text-white">{ownerName}</span>
              </p>
            </div>
          </div>

          {formError && (
            <div
              data-testid="support-form-error"
              className="bg-[#F43F5E]/10 border border-[#F43F5E]/30 rounded-lg px-3 py-2 flex items-center gap-2 text-xs text-[#FDA4AF]"
            >
              <AlertCircle className="w-4 h-4 text-[#F43F5E] shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="support-category"
                className="block text-xs font-medium text-[#D1D5DB]"
              >
                Category
              </label>
              <select
                id="support-category"
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as SupportTicketCategory)
                }
                className="w-full bg-[#0B0D0F] border border-[#22272B] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#10B981]"
              >
                {SUPPORT_TICKET_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value} className="bg-[#111315]">
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="support-subject"
                className="block text-xs font-medium text-[#D1D5DB]"
              >
                Subject
              </label>
              <input
                id="support-subject"
                type="text"
                maxLength={160}
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Brief summary of your question or issue"
                className="w-full bg-[#0B0D0F] border border-[#22272B] rounded-lg px-3 py-2 text-sm text-white placeholder-[#6B7280] focus:outline-none focus:border-[#10B981]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="support-description"
              className="block text-xs font-medium text-[#D1D5DB]"
            >
              Description
            </label>
            <textarea
              id="support-description"
              rows={4}
              maxLength={4000}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explain what happened, what you need help with, or your suggestion..."
              className="w-full bg-[#0B0D0F] border border-[#22272B] rounded-lg px-3 py-2 text-sm text-white placeholder-[#6B7280] focus:outline-none focus:border-[#10B981] resize-y"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-3.5 py-2 rounded-lg bg-[#181B1F] border border-[#2C313A] text-xs font-medium text-[#D1D5DB] hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#10B981] text-[#051B11] text-xs font-semibold hover:bg-[#059669] disabled:opacity-50 cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              Submit Ticket
            </button>
          </div>
        </form>
      )}

      {/* Filter + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { value: 'ALL', label: 'All' },
              ...SUPPORT_TICKET_STATUSES,
            ] as const
          ).map((st) => {
            const count = listData?.counts?.[st.value] ?? 0;
            const active = statusFilter === st.value;
            return (
              <button
                key={st.value}
                type="button"
                onClick={() => setStatusFilter(st.value)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#6EE7B7]'
                    : 'bg-[#111315] border-[#1E2328] text-[#9CA3AF] hover:text-white'
                }`}
              >
                {st.label}{' '}
                <span className="font-mono tabular-nums opacity-75">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ticket ID or subject..."
            className="w-full bg-[#111315] border border-[#1E2328] rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#6B7280] focus:outline-none focus:border-[#10B981]"
          />
        </div>
      </div>

      {error && (
        <div className="bg-[#F43F5E]/10 border border-[#F43F5E]/30 rounded-xl px-4 py-3 text-xs text-[#FDA4AF] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-[#F43F5E] shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Split Tickets List + Conversation Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 bg-[#111315] border border-[#1E2328] rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#1E2328] flex items-center justify-between">
            <span className="text-xs font-semibold text-[#D1D5DB]">
              Your Tickets ({listData?.total ?? 0})
            </span>
          </div>

          {loading && !listData ? (
            <div className="p-8 flex items-center justify-center">
              <Loader2 className="w-5 h-5 text-[#10B981] animate-spin" />
            </div>
          ) : !listData || listData.tickets.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <MessageSquare className="w-7 h-7 text-[#374151] mx-auto" />
              <p className="text-xs text-[#9CA3AF]">
                No support tickets yet for {gymName}.
              </p>
              <button
                type="button"
                onClick={() => setShowCreateForm(true)}
                className="text-xs font-medium text-[#10B981] hover:underline cursor-pointer"
              >
                Create your first support ticket
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#1A1E24] max-h-[540px] overflow-y-auto">
              {listData.tickets.map((ticket) => {
                const isSelected = selectedTicket?.id === ticket.id;
                return (
                  <button
                    key={ticket.id}
                    type="button"
                    onClick={() => {
                      setSelectedTicket(ticket);
                      setReplyError('');
                    }}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                      isSelected ? 'bg-[#181C21]' : 'hover:bg-[#15181C]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-[#9CA3AF]">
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
                    <div className="flex items-center justify-between gap-2 mt-1.5 text-[11px] text-[#6B7280]">
                      <span>{getCategoryLabel(ticket.category)}</span>
                      <span className="font-mono tabular-nums">
                        {formatDisplayDateTime(ticket.updatedAt)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Ticket Detail & Conversation */}
        <div className="lg:col-span-7 bg-[#111315] border border-[#1E2328] rounded-xl flex flex-col min-h-[420px]">
          {!selectedTicket ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
              <LifeBuoy className="w-8 h-8 text-[#2C313A]" />
              <p className="text-sm font-medium text-[#D1D5DB]">
                Select a ticket to view conversation
              </p>
              <p className="text-xs text-[#6B7280] max-w-xs">
                Admin replies and status updates appear directly inside your
                ticket conversation here.
              </p>
            </div>
          ) : (
            <>
              <div className="px-4 py-3.5 border-b border-[#1E2328] space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono text-[#10B981]">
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
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#6B7280]">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    Opened {formatDisplayDateTime(selectedTicket.createdAt)}
                  </span>
                  <span>
                    Updated {formatDisplayDateTime(selectedTicket.updatedAt)}
                  </span>
                </div>
              </div>

              {/* Messages Thread */}
              <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[360px]">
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
                            ({isAdmin ? 'GymFlow Support' : 'Gym Owner'})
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
              </div>

              {/* Owner Reply Box */}
              <form
                onSubmit={handleSendReply}
                className="p-3.5 border-t border-[#1E2328] space-y-2 bg-[#0D0F12] rounded-b-xl"
              >
                {replyError && (
                  <p className="text-xs text-[#FDA4AF]">{replyError}</p>
                )}
                <div className="flex gap-2">
                  <textarea
                    rows={2}
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder="Write a reply to GymFlow Support..."
                    className="flex-1 bg-[#111315] border border-[#22272B] rounded-lg px-3 py-2 text-xs text-white placeholder-[#6B7280] focus:outline-none focus:border-[#10B981] resize-none"
                  />
                  <button
                    type="submit"
                    disabled={replying || !replyBody.trim()}
                    className="self-end inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#10B981] text-[#051B11] text-xs font-semibold hover:bg-[#059669] disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {replying ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    Reply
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
