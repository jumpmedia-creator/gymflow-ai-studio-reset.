import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  ExternalLink,
  Globe,
  Loader2,
  MessageCircle,
  Phone,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../../utils/apiClient';
import type {
  DirectWhatsAppDraftRecord,
  DirectWhatsAppMemberContext,
  DirectWhatsAppMessageType,
  WhatsAppMessageLog,
  WhatsAppWalletRecord,
} from '../../types/saas';
import {
  renderDirectWhatsAppMessage,
  WHATSAPP_CREDITS_PER_MESSAGE,
} from '../../utils/whatsappMessageUtils';
import { WhatsAppAccountConfirmModal } from './WhatsAppAccountConfirmModal';

export interface DirectWhatsAppModalProps {
  gymId: string;
  memberId: string | null;
  initialMessageType?: DirectWhatsAppMessageType;
  onClose: () => void;
  onConfirmed?: (result: { creditsDeducted: number; balanceCredits: number }) => void;
}

interface PrepareResponse {
  ok: true;
  draft: DirectWhatsAppDraftRecord;
  waMeUrl: string;
  whatsappWebUrl: string;
  availableCredits: number;
  creditsRequired: number;
}

interface ConfirmResponse {
  ok: true;
  duplicate: boolean;
  draft: DirectWhatsAppDraftRecord;
  log: WhatsAppMessageLog;
  wallet: WhatsAppWalletRecord;
  creditsDeducted: number;
}

const PLACEHOLDER_TOKENS: ReadonlyArray<{ token: string; label: string }> = [
  { token: '{member_name}', label: 'Member Name' },
  { token: '{gym_name}', label: 'Gym Name' },
  { token: '{plan_name}', label: 'Plan' },
  { token: '{expiry_date}', label: 'Expiry Date' },
  { token: '{amount_due}', label: 'Amount Due' },
];

function isSafeWhatsAppUrl(url: string, expectedPrefix: 'https://wa.me/' | 'https://web.whatsapp.com/'): boolean {
  return typeof url === 'string' && url.startsWith(expectedPrefix);
}

function createConfirmIdempotencyKey(draftId: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `direct-confirm-${draftId}-${rand}`;
}

export function DirectWhatsAppModal({
  gymId,
  memberId,
  initialMessageType = 'GENERAL',
  onClose,
  onConfirmed,
}: DirectWhatsAppModalProps) {
  const [context, setContext] = useState<DirectWhatsAppMemberContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [messageType, setMessageType] = useState<DirectWhatsAppMessageType>(initialMessageType);
  const [messageText, setMessageText] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [showAccountConfirm, setShowAccountConfirm] = useState(false);

  // Step 2: Opened WhatsApp draft awaiting explicit owner confirmation
  const [activeDraft, setActiveDraft] = useState<DirectWhatsAppDraftRecord | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  // Step 3: Confirmed result
  const [confirmedResult, setConfirmedResult] = useState<ConfirmResponse | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hiddenLaunchAnchorRef = useRef<HTMLAnchorElement | null>(null);

  const loadContext = useCallback(async () => {
    if (!memberId) return;
    setLoading(true);
    setLoadError(null);
    setActionError(null);
    try {
      const data = await apiFetch<DirectWhatsAppMemberContext>(
        `/api/gym/${gymId}/whatsapp/direct/context/${encodeURIComponent(memberId)}`
      );
      setContext(data);
      const chosenType: DirectWhatsAppMessageType =
        data.templates.some((t) => t.type === initialMessageType)
          ? initialMessageType
          : 'GENERAL';
      setMessageType(chosenType);
      const tpl =
        data.templates.find((t) => t.type === chosenType) ?? data.templates[0];
      setMessageText(tpl?.renderedText ?? '');
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load direct WhatsApp details.'
      );
    } finally {
      setLoading(false);
    }
  }, [gymId, memberId, initialMessageType]);

  useEffect(() => {
    if (!memberId) return;
    setShowAccountConfirm(false);
    setActiveDraft(null);
    setConfirmKey(null);
    setConfirmedResult(null);
    void loadContext();
  }, [memberId, loadContext]);

  const resolvedPreview = useMemo(() => {
    if (!context) return messageText;
    return renderDirectWhatsAppMessage(messageText, {
      memberName: context.member.name,
      gymName: context.gymName,
      planName: context.member.planName ?? 'Membership',
      expiryDate: context.member.membershipEndDate ?? 'your upcoming billing date',
      amountDueFormatted: context.member.outstandingDueFormatted,
    });
  }, [context, messageText]);

  const hasUnresolvedPlaceholders = useMemo(
    () => /\{(member_name|gym_name|plan_name|expiry_date|amount_due)\}/i.test(messageText),
    [messageText]
  );

  if (!memberId) return null;

  const handleSelectTemplate = (type: DirectWhatsAppMessageType) => {
    setMessageType(type);
    setActionError(null);
    const tpl = context?.templates.find((t) => t.type === type);
    if (tpl) {
      setMessageText(tpl.renderedText);
    }
  };

  const handleInsertPlaceholder = (token: string) => {
    const el = textareaRef.current;
    if (!el) {
      setMessageText((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${token}`.slice(0, 1000));
      return;
    }
    const start = el.selectionStart ?? messageText.length;
    const end = el.selectionEnd ?? messageText.length;
    const next = `${messageText.slice(0, start)}${token}${messageText.slice(end)}`.slice(0, 1000);
    setMessageText(next);
    requestAnimationFrame(() => {
      el.focus();
      const caret = Math.min(start + token.length, next.length);
      el.setSelectionRange(caret, caret);
    });
  };

  const triggerSafeExternalLaunch = (url: string) => {
    if (!isSafeWhatsAppUrl(url, 'https://wa.me/')) return;
    const anchor = hiddenLaunchAnchorRef.current;
    if (anchor) {
      anchor.href = url;
      anchor.click();
    }
  };

  const handleRequestOpenWhatsApp = () => {
    if (!context || !memberId || preparing) return;
    setActionError(null);

    if (!context.member.phoneValid) {
      setActionError(
        context.member.phoneError ??
          'This member does not have a valid registered phone number.'
      );
      return;
    }
    if (!context.wallet.hasSufficientCredits) {
      setActionError(
        `Insufficient WhatsApp credits. Sending requires ${context.wallet.creditsRequired} credits, and your wallet currently has ${context.wallet.balanceCredits} credit(s).`
      );
      return;
    }
    if (!resolvedPreview.trim()) {
      setActionError('Please enter a message before opening WhatsApp.');
      return;
    }

    // Always require explicit Gym WhatsApp account verification before opening WhatsApp (0 credits deducted)
    setShowAccountConfirm(true);
  };

  const handleConfirmAccountAndOpenWhatsApp = async () => {
    if (!context || !memberId || preparing) return;
    setActionError(null);

    if (!context.member.phoneValid || !context.wallet.hasSufficientCredits || !resolvedPreview.trim()) {
      setShowAccountConfirm(false);
      return;
    }

    setPreparing(true);
    try {
      const prepared = await apiFetch<PrepareResponse>(
        `/api/gym/${gymId}/whatsapp/direct/prepare`,
        {
          method: 'POST',
          body: JSON.stringify({
            memberId,
            messageType,
            messageText: resolvedPreview,
          }),
        }
      );

      setShowAccountConfirm(false);
      setActiveDraft(prepared.draft);
      setConfirmKey(createConfirmIdempotencyKey(prepared.draft.id));

      // Open WhatsApp deep link (installed app on mobile; Desktop/Web deep-link on PC) with 0 credits deducted
      triggerSafeExternalLaunch(prepared.waMeUrl);
    } catch (err) {
      setShowAccountConfirm(false);
      setActionError(
        err instanceof Error ? err.message : 'Unable to prepare WhatsApp chat.'
      );
    } finally {
      setPreparing(false);
    }
  };

  const handleConfirmSent = async () => {
    if (!activeDraft || confirming) return;
    setConfirming(true);
    setActionError(null);
    try {
      const stableKey = confirmKey ?? createConfirmIdempotencyKey(activeDraft.id);
      if (!confirmKey) setConfirmKey(stableKey);

      const res = await apiFetch<ConfirmResponse>(
        `/api/gym/${gymId}/whatsapp/direct/${encodeURIComponent(activeDraft.id)}/confirm`,
        {
          method: 'POST',
          body: JSON.stringify({ idempotencyKey: stableKey }),
        }
      );
      setConfirmedResult(res);
      setContext((prev) =>
        prev
          ? {
              ...prev,
              wallet: {
                ...prev.wallet,
                balanceCredits: res.wallet.balanceCredits,
                hasSufficientCredits: res.wallet.balanceCredits >= WHATSAPP_CREDITS_PER_MESSAGE,
                remainingAfterSend: Math.max(
                  0,
                  res.wallet.balanceCredits - WHATSAPP_CREDITS_PER_MESSAGE
                ),
              },
              recentDirectLogs: [res.log, ...prev.recentDirectLogs].slice(0, 10),
            }
          : prev
      );
      onConfirmed?.({
        creditsDeducted: res.creditsDeducted,
        balanceCredits: res.wallet.balanceCredits,
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to confirm sent message.'
      );
    } finally {
      setConfirming(false);
    }
  };

  const handleCancelDraft = async () => {
    if (cancelling) return;
    if (!activeDraft || confirmedResult) {
      onClose();
      return;
    }
    setCancelling(true);
    setActionError(null);
    try {
      await apiFetch(
        `/api/gym/${gymId}/whatsapp/direct/${encodeURIComponent(activeDraft.id)}/cancel`,
        {
          method: 'POST',
        }
      );
      onClose();
    } catch {
      onClose();
    } finally {
      setCancelling(false);
    }
  };

  const creditsRequired = context?.wallet.creditsRequired ?? WHATSAPP_CREDITS_PER_MESSAGE;
  const availableCredits = context?.wallet.balanceCredits ?? 0;
  const canLaunch =
    Boolean(context) &&
    Boolean(context?.member.phoneValid) &&
    Boolean(context?.wallet.hasSufficientCredits) &&
    resolvedPreview.trim().length > 0 &&
    !preparing;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="direct-whatsapp-modal-title"
    >
      {/* Hidden safe anchor for OS / WhatsApp app deep-link launch (avoids window.open) */}
      <a
        ref={hiddenLaunchAnchorRef}
        href="https://wa.me/"
        target="_blank"
        rel="noopener noreferrer"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
      >
        Launch WhatsApp
      </a>

      <div className="w-full max-w-xl rounded-2xl bg-[#111315] border border-[#22272B] shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1E2328] flex items-start justify-between gap-3 bg-[#0E1113]">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h2
                id="direct-whatsapp-modal-title"
                className="text-base font-bold text-[#F5F7F6] tracking-tight"
              >
                Send WhatsApp Message
              </h2>
              <p className="text-xs text-[#8C949C] mt-0.5">
                Opens your own WhatsApp directly to this member&apos;s chat. No PDFs or API setup required.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleCancelDraft()}
            disabled={confirming || cancelling}
            aria-label="Close direct WhatsApp dialog"
            className="w-8 h-8 rounded-lg bg-[#171B1F] hover:bg-[#222830] border border-[#252C34] flex items-center justify-center text-[#9BA3AB] hover:text-[#F5F7F6] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          {loading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-[#8C949C]">
              <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
              <p className="text-xs">Loading member contact and WhatsApp wallet...</p>
            </div>
          ) : loadError || !context ? (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-4 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-2 text-xs text-rose-200">
                <p className="font-semibold">Unable to open direct WhatsApp composer</p>
                <p>{loadError ?? 'Member record could not be loaded.'}</p>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-lg bg-[#1A1F24] hover:bg-[#242B32] text-[#F5F7F6] font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Recipient + Credit Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl bg-[#0B0D0F] border border-[#20262C] p-3.5 space-y-1">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-[#7E8790]">
                    Recipient Member
                  </p>
                  <p className="text-sm font-semibold text-[#F5F7F6] truncate">
                    {context.member.name}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#9BA3AB]">
                    <span className="font-mono text-[11px] text-[#7E8790]">
                      {context.member.memberCode}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-300">
                      <Phone className="w-3 h-3" />
                      {context.member.normalizedPhone
                        ? `+${context.member.normalizedPhone}`
                        : context.member.phone || 'No phone number'}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl bg-[#0B0D0F] border border-[#20262C] p-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-mono uppercase tracking-wider text-[#7E8790]">
                      WhatsApp Credits
                    </p>
                    <Coins className="w-3.5 h-3.5 text-emerald-400" />
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span
                      className={`text-lg font-bold font-mono ${
                        context.wallet.hasSufficientCredits ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {availableCredits.toLocaleString('en-IN')}
                    </span>
                    <span className="text-xs text-[#8C949C]">available</span>
                  </div>
                  <p className="text-[11px] text-[#8C949C]">
                    Required:{' '}
                    <span className="font-mono font-semibold text-[#E5EAE8]">
                      {creditsRequired} credits
                    </span>{' '}
                    · Deducted only after you confirm sent
                  </p>
                </div>
              </div>

              {/* Validation Banners */}
              {!context.member.phoneValid && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 flex items-start gap-2.5 text-xs text-rose-200">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-rose-300">Invalid or Missing Phone Number</p>
                    <p className="mt-0.5">{context.member.phoneError}</p>
                  </div>
                </div>
              )}

              {context.member.phoneValid && !context.wallet.hasSufficientCredits && !confirmedResult && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-start gap-2.5 text-xs text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-amber-300">Insufficient WhatsApp Credits</p>
                    <p className="mt-0.5">
                      Each confirmed direct WhatsApp message requires {creditsRequired} credits. You
                      currently have {availableCredits} credit{availableCredits === 1 ? '' : 's'}.
                      Purchase a credit pack in the WhatsApp tab to send this message.
                    </p>
                  </div>
                </div>
              )}

              {actionError && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 flex items-start gap-2 text-xs text-rose-200">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{actionError}</span>
                </div>
              )}

              {/* STEP 3: Confirmed Sent Result */}
              {confirmedResult ? (
                <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-emerald-300">
                          Message Recorded as Owner Confirmed Sent
                        </h3>
                        <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-200 border border-emerald-500/30">
                          OWNER_CONFIRMED_SENT
                        </span>
                      </div>
                      <p className="text-xs text-[#D3DCD8]">
                        Recorded for <strong className="text-[#F5F7F6]">{confirmedResult.draft.memberName}</strong>{' '}
                        ({confirmedResult.draft.recipientPhone}).{' '}
                        {confirmedResult.duplicate
                          ? 'Duplicate confirmation prevented (0 additional credits deducted).'
                          : `${confirmedResult.creditsDeducted} credits deducted from your WhatsApp wallet.`}
                      </p>
                      <p className="text-[11px] font-mono text-emerald-300/90">
                        Remaining balance: {confirmedResult.wallet.balanceCredits.toLocaleString('en-IN')} credits
                      </p>
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#0B0D0F] border border-[#1E252B] p-3 text-xs text-[#C6D0CC] whitespace-pre-wrap">
                    {confirmedResult.draft.messageText}
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onClose}
                      className="min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold transition-colors cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              ) : activeDraft ? (
                /* STEP 2: Confirmation After Returning From WhatsApp */
                <div className="space-y-4">
                  <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-4 space-y-2">
                    <div className="flex items-center gap-2 text-emerald-300 text-xs font-semibold">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>WhatsApp Chat Ready — 0 Credits Deducted Yet</span>
                    </div>
                    <p className="text-xs text-[#C6D0CC]">
                      Review or edit the prefilled message inside WhatsApp and press Send there.
                      When you return to GymFlow, confirm below so we record this message and deduct{' '}
                      <strong className="text-[#F5F7F6]">{creditsRequired} credits</strong>.
                    </p>
                  </div>

                  {/* Message Summary */}
                  <div className="rounded-xl bg-[#0B0D0F] border border-[#20262C] p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[#7E8790]">
                      <span className="font-mono uppercase">Prepared Message</span>
                      <span className="font-mono text-[#9BA3AB]">{activeDraft.messageType.replace(/_/g, ' ')}</span>
                    </div>
                    <p className="text-xs text-[#E5EAE8] whitespace-pre-wrap leading-relaxed">
                      {activeDraft.messageText}
                    </p>
                  </div>

                  {/* WhatsApp App & WhatsApp Web Fallback */}
                  <div className="rounded-xl bg-[#0E1216] border border-[#222931] p-3.5 space-y-2.5">
                    <p className="text-xs text-[#9BA3AB]">
                      Didn&apos;t see WhatsApp open, or messaging from a computer without the app installed?
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {isSafeWhatsAppUrl(activeDraft.waMeUrl, 'https://wa.me/') && (
                        <a
                          href={activeDraft.waMeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[36px] px-3.5 rounded-lg bg-[#171D23] hover:bg-[#202830] border border-[#2A343E] text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5 transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Open WhatsApp App</span>
                        </a>
                      )}
                      {isSafeWhatsAppUrl(activeDraft.whatsappWebUrl, 'https://web.whatsapp.com/') && (
                        <a
                          href={activeDraft.whatsappWebUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[36px] px-3.5 rounded-lg bg-[#171D23] hover:bg-[#202830] border border-[#2A343E] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Globe className="w-3.5 h-3.5 text-sky-400" />
                          <span>Open WhatsApp Web (Fallback)</span>
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Confirmation Actions */}
                  <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-end gap-2.5 border-t border-[#1E2328]">
                    <button
                      type="button"
                      disabled={confirming || cancelling}
                      onClick={() => void handleCancelDraft()}
                      className="min-h-[42px] px-4 rounded-xl bg-[#171B1F] hover:bg-[#222830] border border-[#262E36] text-xs font-semibold text-[#C6D0CC] transition-colors cursor-pointer"
                    >
                      {cancelling ? 'Cancelling...' : 'Cancel / Not Sent (0 Credits)'}
                    </button>
                    <button
                      type="button"
                      disabled={confirming || cancelling}
                      onClick={() => void handleConfirmSent()}
                      className="min-h-[42px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04140A] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      {confirming ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Recording...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Yes, I Sent It (-{creditsRequired} Credits)</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                /* STEP 1: Compose Message */
                <div className="space-y-4">
                  {/* Template Selector */}
                  <div className="space-y-2">
                    <label className="block text-[11px] font-mono uppercase tracking-wider text-[#8C949C]">
                      Message Template
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {context.templates.map((tpl) => {
                        const active = tpl.type === messageType;
                        return (
                          <button
                            key={tpl.type}
                            type="button"
                            onClick={() => handleSelectTemplate(tpl.type)}
                            className={`px-3 py-2 rounded-xl border text-left text-xs font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                                : 'bg-[#0B0D0F] border-[#20262C] text-[#B8C0C8] hover:border-[#2E3740] hover:text-[#F5F7F6]'
                            }`}
                          >
                            {tpl.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Message Composer */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="direct-whatsapp-composer"
                        className="text-[11px] font-mono uppercase tracking-wider text-[#8C949C]"
                      >
                        Message Text (Editable Before &amp; Inside WhatsApp)
                      </label>
                      <span className="text-[11px] font-mono text-[#7E8790]">
                        {messageText.length}/1000
                      </span>
                    </div>
                    <textarea
                      id="direct-whatsapp-composer"
                      ref={textareaRef}
                      rows={5}
                      maxLength={1000}
                      value={messageText}
                      onChange={(e) => {
                        setMessageText(e.target.value);
                        setActionError(null);
                      }}
                      placeholder="Write your message to this member..."
                      className="w-full rounded-xl bg-[#0B0D0F] border border-[#242B32] focus:border-emerald-500/60 focus:outline-none px-3.5 py-3 text-sm text-[#F5F7F6] placeholder:text-[#656E78] resize-y"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-[#7E8790] mr-1">Insert placeholder:</span>
                      {PLACEHOLDER_TOKENS.map((item) => (
                        <button
                          key={item.token}
                          type="button"
                          onClick={() => handleInsertPlaceholder(item.token)}
                          className="px-2 py-1 rounded-md bg-[#161A1F] hover:bg-[#20262E] border border-[#262E36] text-[11px] font-mono text-[#C6D0CC] cursor-pointer transition-colors"
                          title={`Insert ${item.label}`}
                        >
                          {item.token}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Live Preview when raw placeholders are present */}
                  {hasUnresolvedPlaceholders && (
                    <div className="rounded-xl bg-[#0B0D0F] border border-[#1E252B] p-3 space-y-1">
                      <p className="text-[10px] font-mono uppercase tracking-wider text-emerald-400">
                        Resolved Preview
                      </p>
                      <p className="text-xs text-[#D3DCD8] whitespace-pre-wrap leading-relaxed">
                        {resolvedPreview}
                      </p>
                    </div>
                  )}

                  {/* Step 1 Footer */}
                  <div className="pt-2 border-t border-[#1E2328] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="text-[11px] text-[#8C949C]">
                      Opening WhatsApp deducts <strong className="text-[#E5EAE8]">0 credits</strong>.
                      You&apos;ll confirm after sending ({creditsRequired} credits).
                    </p>
                    <div className="flex items-center justify-end gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={onClose}
                        className="min-h-[40px] px-4 rounded-xl bg-[#171B1F] hover:bg-[#222830] border border-[#262E36] text-xs font-semibold text-[#C6D0CC] transition-colors cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={!canLaunch}
                        onClick={handleRequestOpenWhatsApp}
                        className="min-h-[40px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-[#04140A] text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        {preparing ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Opening...</span>
                          </>
                        ) : (
                          <>
                            <Send className="w-3.5 h-3.5" />
                            <span>Open WhatsApp</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <WhatsAppAccountConfirmModal
        open={showAccountConfirm}
        recipientName={context?.member.name ?? null}
        recipientPhone={
          context?.member.normalizedPhone
            ? `+${context.member.normalizedPhone}`
            : context?.member.phone ?? null
        }
        continuing={preparing}
        onCancel={() => {
          if (!preparing) setShowAccountConfirm(false);
        }}
        onContinue={() => void handleConfirmAccountAndOpenWhatsApp()}
      />
    </div>
  );
}
