import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Cake,
  CheckCircle2,
  ExternalLink,
  Eye,
  Megaphone,
  MessageCircle,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Users,
} from 'lucide-react';
import type {
  AnnouncementItem,
  WhatsAppActiveMemberOption,
  WhatsAppBirthdayHistoryItem,
  WhatsAppBirthdayMemberItem,
  WhatsAppManualMessageType,
  WhatsAppManualRecipientGroup,
  WhatsAppManualSendPreview,
} from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';
import {
  DEFAULT_BIRTHDAY_WISH_TEMPLATE,
  renderBirthdayWishMessage,
  WHATSAPP_CREDITS_PER_MESSAGE,
} from '../../utils/whatsappMessageUtils';
import { WhatsAppAccountConfirmModal } from './WhatsAppAccountConfirmModal';

const RECIPIENT_GROUPS: Array<{
  id: WhatsAppManualRecipientGroup;
  label: string;
}> = [
  { id: 'EXPIRED', label: 'Expired' },
  { id: 'DUE', label: 'Due' },
  { id: 'EXPIRING_TODAY', label: 'Expiring Today' },
  { id: 'EXPIRING_1_3_DAYS', label: 'Expiring in 1–3 Days' },
  { id: 'EXPIRING_4_7_DAYS', label: 'Expiring in 4–7 Days' },
  { id: 'EXPIRING_8_15_DAYS', label: 'Expiring in 8–15 Days' },
  { id: 'BIRTHDAY_MEMBERS', label: 'Birthday Members' },
];

const MESSAGE_TYPES: Array<{
  id: WhatsAppManualMessageType;
  label: string;
  isAnnouncement?: boolean;
}> = [
  { id: 'EXPIRY_REMINDER', label: 'Membership Expiry Reminder' },
  { id: 'MEMBERSHIP_EXPIRED', label: 'Membership Expired Reminder' },
  { id: 'PAYMENT_DUE_REMINDER', label: 'Payment Due Reminder' },
  { id: 'BIRTHDAY_WISH', label: 'Birthday Wishes' },
  { id: 'ANNOUNCEMENT_GYM_OPENING', label: 'Gym Opening Announcement', isAnnouncement: true },
  { id: 'ANNOUNCEMENT_GYM_CLOSING', label: 'Gym Closing / Holiday Notice', isAnnouncement: true },
  { id: 'ANNOUNCEMENT_CUSTOM', label: 'Custom Gym Announcement', isAnnouncement: true },
];

export interface WhatsAppRecipientsPayload {
  todayIso: string;
  gymName: string;
  timezone: string;
  activeMembers: WhatsAppActiveMemberOption[];
  birthdayMembers: WhatsAppBirthdayMemberItem[];
  birthdayHistory: WhatsAppBirthdayHistoryItem[];
}

interface GymWhatsAppManualSendProps {
  gymId: string;
  availableCredits: number;
  providerConfigured: boolean;
  onSent: () => Promise<void> | void;
  onDirectWhatsAppMember?: (memberId: string) => void;
  initialRecipients?: WhatsAppRecipientsPayload;
  initialPreview?: WhatsAppManualSendPreview | null;
}

export function GymWhatsAppManualSend({
  gymId,
  availableCredits,
  providerConfigured,
  onSent,
  onDirectWhatsAppMember,
  initialRecipients,
  initialPreview = null,
}: GymWhatsAppManualSendProps) {
  const [activeMembers, setActiveMembers] = useState<WhatsAppActiveMemberOption[]>(
    initialRecipients?.activeMembers ?? []
  );
  const [birthdayMembers, setBirthdayMembers] = useState<WhatsAppBirthdayMemberItem[]>(
    initialRecipients?.birthdayMembers ?? []
  );
  const [gymName, setGymName] = useState<string>(initialRecipients?.gymName ?? 'Your Gym');
  const [todayIso, setTodayIso] = useState<string>(initialRecipients?.todayIso ?? '');
  const [loadingRecipients, setLoadingRecipients] = useState(!initialRecipients);

  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [selectedGroups, setSelectedGroups] = useState<WhatsAppManualRecipientGroup[]>([]);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [messageType, setMessageType] = useState<WhatsAppManualMessageType>('EXPIRY_REMINDER');
  const [announcementId, setAnnouncementId] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [customBody, setCustomBody] = useState('');
  const [birthdayTemplateText, setBirthdayTemplateText] = useState(
    DEFAULT_BIRTHDAY_WISH_TEMPLATE
  );

  const [preview, setPreview] = useState<WhatsAppManualSendPreview | null>(initialPreview);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingWhatsAppLaunch, setPendingWhatsAppLaunch] = useState<{
    url: string;
    memberName: string;
    phone: string;
  } | null>(null);
  const hiddenWaLaunchAnchorRef = useRef<HTMLAnchorElement | null>(null);

  const handleConfirmPendingWhatsAppLaunch = () => {
    if (!pendingWhatsAppLaunch) return;
    const { url } = pendingWhatsAppLaunch;
    setPendingWhatsAppLaunch(null);
    if (!url.startsWith('https://wa.me/') && !url.startsWith('https://web.whatsapp.com/')) {
      return;
    }
    const anchor = hiddenWaLaunchAnchorRef.current;
    if (anchor) {
      anchor.href = url;
      anchor.click();
    }
  };

  const loadSources = useCallback(async () => {
    setLoadingRecipients(true);
    try {
      const [recRes, setRes] = await Promise.all([
        apiFetch<WhatsAppRecipientsPayload>(`/api/gym/${gymId}/whatsapp/recipients`),
        apiFetch<{ announcements: AnnouncementItem[] }>(`/api/gym/${gymId}/settings`),
      ]);
      setActiveMembers(recRes.activeMembers ?? []);
      setBirthdayMembers(recRes.birthdayMembers ?? []);
      setGymName(recRes.gymName || 'Your Gym');
      setTodayIso(recRes.todayIso || '');
      setAnnouncements(setRes.announcements ?? []);
    } catch {
      // Silent fallback; owner can still use group selection
    } finally {
      setLoadingRecipients(false);
    }
  }, [gymId]);

  useEffect(() => {
    if (initialRecipients) return;
    void loadSources();
  }, [loadSources, initialRecipients]);

  const filteredActiveMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return activeMembers;
    return activeMembers.filter(
      (m) =>
        m.memberName.toLowerCase().includes(q) ||
        (m.memberCode ?? '').toLowerCase().includes(q) ||
        (m.phone ?? '').toLowerCase().includes(q) ||
        (m.normalizedPhone ?? '').toLowerCase().includes(q)
    );
  }, [activeMembers, memberSearch]);

  const selectedMemberIdSet = useMemo(
    () => new Set(selectedMemberIds),
    [selectedMemberIds]
  );

  const unsentEligibleBirthdays = useMemo(
    () =>
      birthdayMembers.filter(
        (b) => b.messagingEligible && b.birthdayWishStatus !== 'SENT'
      ),
    [birthdayMembers]
  );

  const isAnnouncementType = Boolean(
    MESSAGE_TYPES.find((t) => t.id === messageType)?.isAnnouncement
  );
  const isBirthdayType = messageType === 'BIRTHDAY_WISH';

  const sampleBirthdayMemberName = useMemo(() => {
    const selectedMatch =
      birthdayMembers.find((b) => selectedMemberIdSet.has(b.memberId)) ??
      activeMembers.find((m) => selectedMemberIdSet.has(m.memberId)) ??
      birthdayMembers[0] ??
      activeMembers[0];
    return selectedMatch?.memberName || 'Member';
  }, [birthdayMembers, activeMembers, selectedMemberIdSet]);

  const liveBirthdaySamplePreview = useMemo(
    () =>
      renderBirthdayWishMessage(birthdayTemplateText, {
        memberName: sampleBirthdayMemberName,
        gymName,
      }),
    [birthdayTemplateText, sampleBirthdayMemberName, gymName]
  );

  const toggleGroup = (id: WhatsAppManualRecipientGroup) => {
    setConfirmed(false);
    setPreview(null);
    setSelectedGroups((prev) => {
      const exists = prev.includes(id);
      const next = exists ? prev.filter((x) => x !== id) : [...prev, id];
      if (!exists && id === 'BIRTHDAY_MEMBERS' && prev.length === 0) {
        setMessageType('BIRTHDAY_WISH');
      }
      return next;
    });
  };

  const toggleMember = (id: string) => {
    setConfirmed(false);
    setPreview(null);
    setSelectedMemberIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSelectAllFilteredActive = () => {
    setConfirmed(false);
    setPreview(null);
    setSelectedMemberIds((prev) => {
      const next = new Set(prev);
      for (const m of filteredActiveMembers) {
        next.add(m.memberId);
      }
      return Array.from(next);
    });
  };

  const handleClearSelectedMembers = () => {
    setConfirmed(false);
    setPreview(null);
    setSelectedMemberIds([]);
  };

  const handleSelectAllUnsentBirthdays = () => {
    setConfirmed(false);
    setPreview(null);
    setSelectedMemberIds((prev) => {
      const next = new Set(prev);
      for (const b of unsentEligibleBirthdays) {
        next.add(b.memberId);
      }
      return Array.from(next);
    });
    setMessageType('BIRTHDAY_WISH');
  };

  const handleInsertPlaceholder = (token: '{member_name}' | '{gym_name}') => {
    setPreview(null);
    setConfirmed(false);
    setBirthdayTemplateText((prev) =>
      prev.endsWith(' ') || prev.length === 0 ? `${prev}${token}` : `${prev} ${token}`
    );
  };

  const handleLoadPreview = useCallback(async () => {
    if (selectedGroups.length === 0 && selectedMemberIds.length === 0) {
      setError('Select at least one recipient group or active member first.');
      return;
    }
    setLoadingPreview(true);
    setError(null);
    setNotice(null);
    setConfirmed(false);
    try {
      const res = await apiFetch<WhatsAppManualSendPreview>(
        `/api/gym/${gymId}/whatsapp/manual/preview`,
        {
          method: 'POST',
          body: {
            groups: selectedGroups,
            memberIds: selectedMemberIds,
            messageType,
            announcementId: announcementId || undefined,
            customAnnouncementTitle: customTitle.trim() || undefined,
            customAnnouncementBody: customBody.trim() || undefined,
            customBirthdayMessage: isBirthdayType
              ? birthdayTemplateText.trim() || DEFAULT_BIRTHDAY_WISH_TEMPLATE
              : undefined,
          },
        }
      );
      setPreview(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to generate send preview.');
    } finally {
      setLoadingPreview(false);
    }
  }, [
    gymId,
    selectedGroups,
    selectedMemberIds,
    messageType,
    announcementId,
    customTitle,
    customBody,
    isBirthdayType,
    birthdayTemplateText,
  ]);

  const handleSend = async () => {
    if (!preview || !confirmed || sending) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const idempotencyKey = `man-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await apiFetch<{
        providerConfigured: boolean;
        totalTargeted: number;
        sentCount: number;
        failedCount: number;
        notConfiguredCount: number;
        excludedCount: number;
        creditsDeducted: number;
      }>(`/api/gym/${gymId}/whatsapp/manual/send`, {
        method: 'POST',
        body: {
          groups: selectedGroups,
          memberIds: selectedMemberIds,
          messageType,
          announcementId: announcementId || undefined,
          customAnnouncementTitle: customTitle.trim() || undefined,
          customAnnouncementBody: customBody.trim() || undefined,
          customBirthdayMessage: isBirthdayType
            ? birthdayTemplateText.trim() || DEFAULT_BIRTHDAY_WISH_TEMPLATE
            : undefined,
          confirmed: true,
          idempotencyKey,
        },
      });

      if (!res.providerConfigured && res.notConfiguredCount > 0) {
        setNotice(
          `Logged ${res.notConfiguredCount} recipient(s) as NOT_CONFIGURED because WhatsApp Business API credentials are not set on the server. 0 credits deducted.`
        );
      } else {
        setNotice(
          `WhatsApp send completed: ${res.sentCount} sent, ${res.failedCount} failed, ${res.creditsDeducted} credit(s) deducted.`
        );
      }
      setConfirmed(false);
      setPreview(null);
      await Promise.all([onSent(), loadSources()]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Manual WhatsApp send failed.');
    } finally {
      setSending(false);
    }
  };

  const costPerMessage = preview?.creditsPerMessage ?? WHATSAPP_CREDITS_PER_MESSAGE;
  const totalCreditsRequired = preview ? preview.estimatedCredits : 0;
  const remainingCreditsAfter = preview
    ? (preview.remainingCreditsAfter ?? Math.max(0, availableCredits - totalCreditsRequired))
    : availableCredits;
  const hasInsufficientCredits =
    Boolean(preview) &&
    preview!.validCount > 0 &&
    (availableCredits < costPerMessage ||
      availableCredits < totalCreditsRequired ||
      !preview!.hasSufficientCredits);
  const blockedByBalance = Boolean(preview) && providerConfigured && hasInsufficientCredits;

  const validPreviewRecipients = useMemo(
    () => (preview ? preview.recipients.filter((r) => r.valid) : []),
    [preview]
  );

  return (
    <div className="space-y-5" data-testid="whatsapp-manual-send">
      {/* Hidden safe anchor for confirmed manual WhatsApp launches */}
      <a
        ref={hiddenWaLaunchAnchorRef}
        href="https://wa.me/"
        target="_blank"
        rel="noopener noreferrer"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
      >
        Launch WhatsApp
      </a>
      {/* Step 1: Recipients */}
      <div className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 className="text-sm font-semibold text-[#F5F7F6]">1. Select Recipients</h3>
          </div>
          <span
            data-testid="whatsapp-selection-summary"
            className="text-[11px] font-mono text-[#8C949C]"
          >
            {selectedGroups.length} group(s) · {selectedMemberIds.length} active member(s) selected
          </span>
        </div>

        {/* 6 Existing Membership Groups + Birthday Members */}
        <div className="space-y-2">
          <p className="text-[11px] text-[#8C949C]">Membership, Due &amp; Birthday Groups</p>
          <div className="flex flex-wrap gap-2">
            {RECIPIENT_GROUPS.map((g) => {
              const active = selectedGroups.includes(g.id);
              const isBirthdayGroup = g.id === 'BIRTHDAY_MEMBERS';
              return (
                <button
                  key={g.id}
                  type="button"
                  data-testid={`whatsapp-group-${g.id.toLowerCase()}`}
                  onClick={() => toggleGroup(g.id)}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-medium border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                    active
                      ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                      : 'bg-[#0B0D0F] border-[#242A2F] text-[#B7C0C8] hover:border-[#343E47]'
                  }`}
                >
                  {isBirthdayGroup && <Cake className="w-3.5 h-3.5 shrink-0" />}
                  <span>{g.label}</span>
                  {isBirthdayGroup && birthdayMembers.length > 0 && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300">
                      {birthdayMembers.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Today's Birthday Members Panel */}
        {(birthdayMembers.length > 0 || selectedGroups.includes('BIRTHDAY_MEMBERS')) && (
          <div
            data-testid="whatsapp-birthday-members-panel"
            className="rounded-xl bg-[#0B0D0F] border border-emerald-500/25 p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cake className="w-4 h-4 text-emerald-400 shrink-0" />
                <p className="text-xs font-semibold text-[#F5F7F6]">
                  Birthday Members{todayIso ? ` · ${formatDisplayDate(todayIso)}` : ''}
                </p>
                <span className="text-[11px] font-mono text-emerald-300">
                  {birthdayMembers.length} today
                </span>
              </div>
              {unsentEligibleBirthdays.length > 0 && (
                <button
                  type="button"
                  data-testid="whatsapp-select-all-birthdays"
                  onClick={handleSelectAllUnsentBirthdays}
                  className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                >
                  Select Unsent ({unsentEligibleBirthdays.length}) &amp; Use Birthday Template
                </button>
              )}
            </div>

            {birthdayMembers.length === 0 ? (
              <p className="text-xs text-[#7E8790]">
                No active members have a birthday today.
              </p>
            ) : (
              <div className="divide-y divide-[#1A1F24] rounded-lg border border-[#1E2328] overflow-hidden">
                {birthdayMembers.map((b) => {
                  const isSent = b.birthdayWishStatus === 'SENT';
                  const disabled = isSent || !b.messagingEligible;
                  const checked = selectedMemberIdSet.has(b.memberId);
                  return (
                    <label
                      key={b.memberId}
                      data-testid={`whatsapp-birthday-row-${b.memberId}`}
                      className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs ${
                        disabled
                          ? 'bg-[#0D1013] opacity-75 cursor-not-allowed'
                          : 'hover:bg-[#14181D] cursor-pointer'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => toggleMember(b.memberId)}
                          className="accent-emerald-500 shrink-0"
                        />
                        <span className="min-w-0">
                          <span className="text-[#F5F7F6] font-medium block truncate">
                            {b.memberName}
                          </span>
                          <span className="text-[11px] font-mono text-[#7E8790] block">
                            {b.phone || 'No phone'} · DOB {formatDisplayDate(b.dateOfBirth)}
                          </span>
                        </span>
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        {isSent ? (
                          <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                            Sent
                          </span>
                        ) : !b.messagingEligible ? (
                          <span className="text-[10px] font-mono text-amber-300">
                            {b.ineligibleReason || 'Ineligible'}
                          </span>
                        ) : b.birthdayWishStatus === 'FAILED' ? (
                          <span className="text-[10px] font-mono text-amber-300">
                            Retry available
                          </span>
                        ) : (
                          <span className="text-[10px] font-mono text-[#8C949C]">
                            {b.membershipStatusLabel}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
            <p className="text-[11px] text-[#7E8790]">
              Birthday wishes are sent only when you review and confirm below.
            </p>
          </div>
        )}

        {/* Select Active Members */}
        <div
          data-testid="whatsapp-select-active-members"
          className="space-y-2.5 pt-1"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-[#F5F7F6]">
                Select Active Members
              </h4>
              <p className="text-[11px] text-[#8C949C]">
                Search and select any active member with a valid WhatsApp number (automatically deduplicated with selected groups).
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span
                data-testid="whatsapp-selected-active-count"
                className="text-[11px] font-mono text-emerald-400"
              >
                {selectedMemberIds.length} selected
              </span>
              <button
                type="button"
                data-testid="whatsapp-select-all-active"
                disabled={filteredActiveMembers.length === 0}
                onClick={handleSelectAllFilteredActive}
                className="min-h-[30px] px-2.5 rounded-lg bg-[#161B20] hover:bg-[#1E252C] border border-[#262D34] text-[11px] font-medium text-[#E5EAE8] disabled:opacity-45 cursor-pointer"
              >
                Select All
              </button>
              <button
                type="button"
                data-testid="whatsapp-clear-active-selection"
                disabled={selectedMemberIds.length === 0}
                onClick={handleClearSelectedMembers}
                className="min-h-[30px] px-2.5 rounded-lg bg-[#0B0D0F] hover:bg-[#161B20] border border-[#242A2F] text-[11px] font-medium text-[#9AA3AC] disabled:opacity-45 cursor-pointer"
              >
                Clear Selection
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#7E8790] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              data-testid="whatsapp-active-member-search"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="Search active members by name, membership ID, or phone..."
              className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs text-[#F5F7F6] placeholder:text-[#66707A]"
            />
          </div>

          <div className="max-h-56 overflow-y-auto rounded-xl bg-[#0B0D0F] border border-[#20262C] divide-y divide-[#1A1F24]">
            {loadingRecipients ? (
              <p className="p-3 text-xs text-[#7E8790]">Loading eligible active members...</p>
            ) : filteredActiveMembers.length === 0 ? (
              <p className="p-3 text-xs text-[#7E8790]">
                {activeMembers.length === 0
                  ? 'No active members with valid WhatsApp numbers found.'
                  : 'No matching active members found.'}
              </p>
            ) : (
              filteredActiveMembers.map((m) => {
                const checked = selectedMemberIdSet.has(m.memberId);
                return (
                  <label
                    key={m.memberId}
                    data-testid={`whatsapp-active-member-row-${m.memberId}`}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-3 px-3 py-2.5 text-xs transition-colors cursor-pointer ${
                      checked ? 'bg-emerald-500/8' : 'hover:bg-[#14181D]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleMember(m.memberId)}
                        className="accent-emerald-500 shrink-0"
                      />
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5">
                          <span className="text-[#F5F7F6] font-medium truncate">
                            {m.memberName}
                          </span>
                          {m.isBirthdayToday && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 rounded-md shrink-0">
                              <Cake className="w-2.5 h-2.5" />
                              Birthday
                            </span>
                          )}
                        </span>
                        <span className="text-[11px] font-mono text-[#7E8790] block truncate">
                          {m.memberCode} · {m.phone}
                        </span>
                      </span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0 pl-6 sm:pl-0">
                      <span className="text-[11px] font-mono text-[#9AA3AC]">
                        Expires {formatDisplayDate(m.membershipEndDate)}
                      </span>
                      {onDirectWhatsAppMember && (
                        <button
                          type="button"
                          data-testid={`whatsapp-direct-member-${m.memberId}`}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            onDirectWhatsAppMember(m.memberId);
                          }}
                          className="min-h-[28px] px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[11px] font-semibold text-emerald-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <MessageCircle className="w-3 h-3" aria-hidden="true" />
                          <span>Send WhatsApp</span>
                        </button>
                      )}
                    </span>
                  </label>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Step 2: Message Template / Announcement */}
      <div className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Megaphone className="w-4 h-4 text-emerald-400 shrink-0" />
          <h3 className="text-sm font-semibold text-[#F5F7F6]">2. Message Template</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {MESSAGE_TYPES.map((t) => {
            const active = messageType === t.id;
            return (
              <button
                key={t.id}
                type="button"
                data-testid={`whatsapp-template-${t.id.toLowerCase()}`}
                onClick={() => {
                  setMessageType(t.id);
                  setPreview(null);
                  setConfirmed(false);
                }}
                className={`min-h-[40px] px-3 py-2 rounded-xl text-left text-xs font-medium border transition-colors cursor-pointer inline-flex items-center gap-2 ${
                  active
                    ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                    : 'bg-[#0B0D0F] border-[#242A2F] text-[#B7C0C8] hover:border-[#343E47]'
                }`}
              >
                {t.id === 'BIRTHDAY_WISH' && <Cake className="w-3.5 h-3.5 shrink-0" />}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {isBirthdayType && (
          <div className="rounded-xl bg-[#0B0D0F] border border-[#22272B] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="birthday-template-editor"
                className="text-[11px] font-semibold text-[#CFD5DB]"
              >
                Birthday Wishes Message (personalised per member)
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleInsertPlaceholder('{member_name}')}
                  className="px-2 py-1 rounded-md bg-[#161B20] border border-[#262D34] text-[10px] font-mono text-emerald-300 hover:bg-[#1E252C] cursor-pointer"
                >
                  + {'{member_name}'}
                </button>
                <button
                  type="button"
                  onClick={() => handleInsertPlaceholder('{gym_name}')}
                  className="px-2 py-1 rounded-md bg-[#161B20] border border-[#262D34] text-[10px] font-mono text-emerald-300 hover:bg-[#1E252C] cursor-pointer"
                >
                  + {'{gym_name}'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBirthdayTemplateText(DEFAULT_BIRTHDAY_WISH_TEMPLATE);
                    setPreview(null);
                    setConfirmed(false);
                  }}
                  className="px-2 py-1 rounded-md bg-[#111315] border border-[#242A2F] text-[10px] text-[#9AA3AC] hover:text-[#F5F7F6] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  <span>Reset</span>
                </button>
              </div>
            </div>
            <textarea
              id="birthday-template-editor"
              data-testid="birthday-template-editor"
              rows={3}
              value={birthdayTemplateText}
              onChange={(e) => {
                setBirthdayTemplateText(e.target.value);
                setPreview(null);
                setConfirmed(false);
              }}
              className="w-full px-3 py-2 rounded-xl bg-[#111315] border border-[#242A2F] text-xs text-[#F5F7F6] leading-relaxed focus:outline-none focus:border-emerald-500/50"
            />
            <div className="rounded-lg bg-[#111315] border border-[#1E2328] p-2.5 space-y-1">
              <p className="text-[10px] uppercase tracking-wider text-[#7E8790] font-semibold">
                Live Preview ({sampleBirthdayMemberName})
              </p>
              <p className="text-xs text-[#E5EAE8] leading-relaxed">
                {liveBirthdaySamplePreview}
              </p>
            </div>
          </div>
        )}

        {isAnnouncementType && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {announcements.length > 0 && (
              <div className="sm:col-span-2">
                <label className="text-[11px] text-[#8C949C]">
                  Use Existing Club Announcement (Optional)
                </label>
                <select
                  value={announcementId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setAnnouncementId(id);
                    const found = announcements.find((a) => a.id === id);
                    if (found) {
                      setCustomTitle(found.title);
                      setCustomBody(found.body);
                    }
                    setPreview(null);
                    setConfirmed(false);
                  }}
                  className="w-full min-h-[40px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs text-[#F5F7F6]"
                >
                  <option value="">Write custom announcement details</option>
                  {announcements.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title} ({a.publishedAt})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="text-[11px] text-[#8C949C]">Announcement Headline</label>
              <input
                value={customTitle}
                onChange={(e) => {
                  setCustomTitle(e.target.value);
                  setPreview(null);
                }}
                placeholder="e.g., Open 5:30 AM tomorrow"
                className="w-full min-h-[40px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs text-[#F5F7F6]"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#8C949C]">Details</label>
              <input
                value={customBody}
                onChange={(e) => {
                  setCustomBody(e.target.value);
                  setPreview(null);
                }}
                placeholder="e.g., Holiday hours 6 AM – 12 PM"
                className="w-full min-h-[40px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs text-[#F5F7F6]"
              />
            </div>
          </div>
        )}

        <div>
          <button
            type="button"
            data-testid="whatsapp-generate-preview"
            disabled={loadingPreview}
            onClick={() => void handleLoadPreview()}
            className="min-h-[40px] px-4 rounded-xl bg-[#181D23] hover:bg-[#222931] border border-[#2B343E] text-xs font-semibold text-emerald-400 inline-flex items-center gap-2 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{loadingPreview ? 'Generating Preview...' : 'Preview Recipients & Credits'}</span>
          </button>
        </div>
      </div>

      {/* Step 3: Live Preview & Confirmation */}
      {preview && (
        <div
          data-testid="whatsapp-manual-preview"
          className="rounded-2xl bg-[#111315] border border-emerald-500/30 p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#F5F7F6]">3. Preview &amp; Confirm</h3>
            <span className="text-[11px] font-mono text-[#8C949C]">
              Template: {preview.templateName}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <div
              data-testid="whatsapp-cost-per-message"
              className="rounded-xl bg-[#0B0D0F] border border-[#20262C] p-3"
            >
              <p className="text-[10px] uppercase text-[#7E8790]">Cost / Message</p>
              <p className="text-lg font-bold font-mono text-[#F5F7F6]">
                {costPerMessage}{' '}
                <span className="text-[11px] font-normal text-[#8C949C]">credits</span>
              </p>
              <p className="text-[10px] text-[#7E8790] mt-0.5">Per sent recipient</p>
            </div>
            <div
              data-testid="whatsapp-selected-recipients"
              className="rounded-xl bg-[#0B0D0F] border border-[#20262C] p-3"
            >
              <p className="text-[10px] uppercase text-[#7E8790]">Recipients</p>
              <p className="text-lg font-bold font-mono text-emerald-400">
                {preview.validCount}
              </p>
              <p className="text-[10px] text-[#7E8790] mt-0.5">
                {preview.totalSelected} selected · {preview.invalidOrOptedOutCount} excluded
              </p>
            </div>
            <div
              data-testid="whatsapp-total-credits-required"
              className="rounded-xl bg-[#0B0D0F] border border-[#20262C] p-3"
            >
              <p className="text-[10px] uppercase text-[#7E8790]">Total Required</p>
              <p
                className={`text-lg font-bold font-mono ${
                  hasInsufficientCredits ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {totalCreditsRequired}{' '}
                <span className="text-[11px] font-normal text-[#8C949C]">credits</span>
              </p>
              <p className="text-[10px] font-mono text-[#7E8790] mt-0.5">
                {preview.validCount} × {costPerMessage} credits
              </p>
            </div>
            <div
              data-testid="whatsapp-available-credits"
              className="rounded-xl bg-[#0B0D0F] border border-[#20262C] p-3"
            >
              <p className="text-[10px] uppercase text-[#7E8790]">Available Balance</p>
              <p
                className={`text-lg font-bold font-mono ${
                  availableCredits < costPerMessage ? 'text-rose-400' : 'text-[#F5F7F6]'
                }`}
              >
                {availableCredits}{' '}
                <span className="text-[11px] font-normal text-[#8C949C]">credits</span>
              </p>
              <p className="text-[10px] font-mono text-[#7E8790] mt-0.5">
                {Math.floor(availableCredits / costPerMessage)} msg capacity
              </p>
            </div>
            <div
              data-testid="whatsapp-remaining-credits-after"
              className="rounded-xl bg-[#0B0D0F] border border-[#20262C] p-3 col-span-2 sm:col-span-1"
            >
              <p className="text-[10px] uppercase text-[#7E8790]">Remaining After</p>
              <p
                className={`text-lg font-bold font-mono ${
                  hasInsufficientCredits ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {remainingCreditsAfter}{' '}
                <span className="text-[11px] font-normal text-[#8C949C]">credits</span>
              </p>
              <p className="text-[10px] text-[#7E8790] mt-0.5">
                {hasInsufficientCredits
                  ? `Short by ${Math.max(0, totalCreditsRequired - availableCredits)} credits`
                  : 'After confirmed send'}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[#0B0D0F] border border-[#20262C] p-3.5 space-y-1">
            <p className="text-[10px] uppercase tracking-wider text-[#7E8790] font-semibold">
              Sample Resolved Message
            </p>
            <p className="text-xs text-[#E5EAE8] leading-relaxed">{preview.previewText}</p>
          </div>

          {validPreviewRecipients.length > 0 && (
            <div
              data-testid="whatsapp-recipient-previews"
              className="rounded-xl bg-[#0B0D0F] border border-[#20262C] p-3.5 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10px] uppercase tracking-wider text-[#7E8790] font-semibold">
                  Personalised Recipient Previews ({validPreviewRecipients.length})
                </p>
                <span className="text-[10px] text-[#7E8790]">
                  Opening WhatsApp chat deducts 0 credits and does not automatically mark the message as sent.
                </span>
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-[#1A1F24]">
                {validPreviewRecipients.map((r) => (
                  <div
                    key={r.memberId}
                    className="py-2 flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium text-[#F5F7F6]">
                        {r.memberName}{' '}
                        <span className="font-mono text-[11px] text-[#7E8790]">
                          {r.normalizedPhone || r.rawPhone}
                        </span>
                      </p>
                      <p className="text-[11px] text-[#B7C0C8] leading-relaxed break-words">
                        {r.personalizedMessage || preview.previewText}
                      </p>
                    </div>
                    {r.waChatUrl && (
                      <a
                        href={r.waChatUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          e.preventDefault();
                          setPendingWhatsAppLaunch({
                            url: r.waChatUrl!,
                            memberName: r.memberName,
                            phone: r.normalizedPhone || r.rawPhone || '',
                          });
                        }}
                        className="self-start shrink-0 min-h-[30px] px-2.5 rounded-lg bg-[#161B20] hover:bg-[#1E252C] border border-[#262D34] text-[11px] font-medium text-emerald-300 inline-flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Open WhatsApp</span>
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {preview.invalidOrOptedOutCount > 0 && (
            <div className="rounded-xl bg-amber-500/8 border border-amber-500/25 p-3 space-y-1.5">
              <p className="text-[11px] font-semibold text-amber-300">
                Excluded Recipients ({preview.invalidOrOptedOutCount})
              </p>
              <div className="max-h-28 overflow-y-auto space-y-1">
                {preview.recipients
                  .filter((r) => !r.valid)
                  .map((r) => (
                    <p key={r.memberId} className="text-[11px] text-[#CFD5DB]">
                      <strong>{r.memberName}</strong>: {r.exclusionReason}
                    </p>
                  ))}
              </div>
            </div>
          )}

          {!providerConfigured && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 flex items-start gap-2.5 text-xs text-[#CFD5DB]">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                WhatsApp Business API credentials are not configured on the server. Confirming will log each valid recipient as <span className="font-mono text-amber-300">NOT_CONFIGURED</span> with 0 credits deducted.
              </span>
            </div>
          )}

          {blockedByBalance && (
            <div
              data-testid="whatsapp-insufficient-balance-alert"
              className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 flex items-start gap-2 text-xs text-rose-300"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Insufficient WhatsApp credits: {preview.validCount} recipient message(s) require{' '}
                <strong>{totalCreditsRequired} credits</strong> ({costPerMessage} credits per message),
                but only <strong>{availableCredits}</strong> credit(s) remain in your wallet. Purchase a
                credit pack before sending.
              </span>
            </div>
          )}

          <label className="flex items-start gap-2.5 text-xs text-[#E5EAE8] cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={preview.validCount === 0 || blockedByBalance}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="accent-emerald-500 mt-0.5 shrink-0"
            />
            <span>
              I confirm sending this WhatsApp template to <strong>{preview.validCount}</strong> valid
              recipient(s)
              {providerConfigured
                ? ` using ${totalCreditsRequired} credits (${costPerMessage} credits per message; ${remainingCreditsAfter} credits remaining after send)`
                : ''}
              .
            </span>
          </label>

          <button
            type="button"
            disabled={!confirmed || sending || preview.validCount === 0 || blockedByBalance}
            onClick={() => void handleSend()}
            className="w-full sm:w-auto min-h-[42px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-[#04140A] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>
              {sending
                ? 'Sending...'
                : `Confirm & Send (${preview.validCount} · ${totalCreditsRequired} credits)`}
            </span>
          </button>
        </div>
      )}

      {notice && (
        <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{notice}</span>
        </p>
      )}
      {error && (
        <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5">
          {error}
        </p>
      )}

      <WhatsAppAccountConfirmModal
        open={Boolean(pendingWhatsAppLaunch)}
        recipientName={pendingWhatsAppLaunch?.memberName ?? null}
        recipientPhone={pendingWhatsAppLaunch?.phone ?? null}
        onCancel={() => setPendingWhatsAppLaunch(null)}
        onContinue={handleConfirmPendingWhatsAppLaunch}
      />
    </div>
  );
}
