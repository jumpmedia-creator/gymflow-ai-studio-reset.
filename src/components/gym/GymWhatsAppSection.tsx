import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  CreditCard,
  History,
  MessageSquare,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserX,
  CheckCheck,
} from 'lucide-react';
import type {
  WhatsAppConfigRecord,
  WhatsAppCreditPack,
  WhatsAppCreditPurchaseRecord,
  WhatsAppCreditTransaction,
  WhatsAppDashboardMetrics,
  WhatsAppMessageLog,
  WhatsAppWalletRecord,
  WhatsAppWalletReconciliation,
} from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { WHATSAPP_CREDITS_PER_MESSAGE } from '../../utils/whatsappMessageUtils';
import { GymWhatsAppManualSend } from './GymWhatsAppManualSend';
import { DirectWhatsAppModal } from './DirectWhatsAppModal';

interface WhatsAppOverviewResponse {
  providerStatus: {
    configured: boolean;
    phoneNumberId: string | null;
    businessAccountId: string | null;
    webhookVerifyTokenConfigured: boolean;
    appSecretConfigured: boolean;
    graphApiVersion: string;
  };
  creditsPerMessage?: number;
  config: WhatsAppConfigRecord;
  wallet: WhatsAppWalletRecord;
  reconciliation: WhatsAppWalletReconciliation;
  metrics: WhatsAppDashboardMetrics;
  creditPacks: WhatsAppCreditPack[];
  purchases: WhatsAppCreditPurchaseRecord[];
  logs: WhatsAppMessageLog[];
  transactions: WhatsAppCreditTransaction[];
}

type WhatsAppTab = 'manual' | 'wallet' | 'logs';

interface GymWhatsAppSectionProps {
  gymId: string;
  onOpenAutomationSettings?: () => void;
}

const PURCHASE_STATUS_BADGE: Record<
  WhatsAppCreditPurchaseRecord['status'],
  { label: string; cls: string }
> = {
  PENDING_BILLING_ADDON: {
    label: 'Pending Next Billing',
    cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  PENDING_VERIFICATION: {
    label: 'Pending Verification',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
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

export function GymWhatsAppSection({
  gymId,
  onOpenAutomationSettings,
}: GymWhatsAppSectionProps) {
  const [data, setData] = useState<WhatsAppOverviewResponse | null>(null);
  const [activeTab, setActiveTab] = useState<WhatsAppTab>('manual');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [purchasingPackId, setPurchasingPackId] = useState<string | null>(null);
  const [selectedRefPack, setSelectedRefPack] = useState<WhatsAppCreditPack | null>(null);
  const [paymentRefInput, setPaymentRefInput] = useState('');
  const [directWhatsAppMemberId, setDirectWhatsAppMemberId] = useState<string | null>(null);

  const loadWhatsApp = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<WhatsAppOverviewResponse>(`/api/gym/${gymId}/whatsapp`);
      setData(res);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to load WhatsApp dashboard.'
      );
    } finally {
      setLoading(false);
    }
  }, [gymId]);

  useEffect(() => {
    void loadWhatsApp();
  }, [loadWhatsApp]);

  const handleRetryMessage = async (messageId: string) => {
    if (retryingId) return;
    setRetryingId(messageId);
    setError(null);
    try {
      await apiFetch(`/api/gym/${gymId}/whatsapp/messages/${messageId}/retry`, {
        method: 'POST',
      });
      await loadWhatsApp();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Retry failed.');
    } finally {
      setRetryingId(null);
    }
  };

  const handlePurchasePack = async (pack: WhatsAppCreditPack, paymentReference?: string) => {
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
      const idempotencyKey = `wap-${pack.id}-${Date.now()}`;
      const res = await apiFetch<{ purchase: WhatsAppCreditPurchaseRecord }>(
        `/api/gym/${gymId}/whatsapp/credits/purchase`,
        {
          method: 'POST',
          body: {
            packId: pack.id,
            paymentReference: paymentReference?.trim() || undefined,
            idempotencyKey,
          },
        }
      );

      if (res.purchase.status === 'PENDING_BILLING_ADDON') {
        setNotice(
          `${pack.label} (${formatCurrencyMinor(pack.priceMinor)}) attached to your next GymFlow subscription payment. 250 credits will be added automatically once that subscription payment is verified.`
        );
      } else if (res.purchase.status === 'NEEDS_ADMIN_RESOLUTION') {
        setNotice(
          `${pack.label} recorded as Needs Admin Resolution because this gym's subscription is inactive/cancelled. A Super Admin will review and resolve it.`
        );
      } else {
        setNotice(
          `${pack.label} submitted with payment reference ${res.purchase.paymentReference}. Credits will be added to this gym's wallet once verified by Super Admin.`
        );
      }
      setSelectedRefPack(null);
      setPaymentRefInput('');
      await loadWhatsApp();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to submit credit purchase.');
    } finally {
      setPurchasingPackId(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-2xl bg-[#111315] border border-[#1E2328]" />
          ))}
        </div>
        <div className="h-64 rounded-2xl bg-[#111315] border border-[#1E2328]" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-2xl bg-[#111315] border border-[#1E2328] p-6 text-sm text-rose-300">
        {error ?? 'Unable to load WhatsApp dashboard.'}
      </div>
    );
  }

  const metrics = data.metrics;
  const costPerMessage = data.creditsPerMessage ?? WHATSAPP_CREDITS_PER_MESSAGE;
  const messagesRemaining = Math.floor(metrics.credits / costPerMessage);

  return (
    <div className="space-y-5" data-testid="gym-whatsapp-section">
      {/* Honest Provider Status + Link to Automation Settings */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {data.providerStatus.configured ? (
          <div className="flex-1 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 flex items-center gap-2.5 text-xs">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="text-[#D6DCE2]">
              <strong className="text-emerald-300">WhatsApp Business Connected</strong> (
              {data.providerStatus.graphApiVersion})
            </span>
          </div>
        ) : (
          <div
            data-testid="whatsapp-unconfigured-banner"
            className="flex-1 rounded-2xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 flex items-start gap-2.5 text-xs"
          >
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span className="text-[#CFD5DB]">
              <strong className="text-amber-300">WhatsApp Provider Not Configured:</strong> Server credentials are not set yet. Sends log <span className="font-mono text-amber-300">NOT_CONFIGURED</span> with 0 credits deducted.
            </span>
          </div>
        )}

        {onOpenAutomationSettings && (
          <button
            type="button"
            onClick={onOpenAutomationSettings}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#111315] hover:bg-[#191E23] border border-[#242B32] text-xs font-semibold text-[#E5EAE8] inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            <Settings className="w-3.5 h-3.5 text-emerald-400" />
            <span>Automation Settings</span>
          </button>
        )}
      </div>

      {/* ONLY 4 Primary Dashboard Metrics: Credits, Expired, Sent, Read */}
      <section
        aria-label="WhatsApp key metrics"
        data-testid="whatsapp-4-metrics"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3"
      >
        <div className="rounded-2xl bg-[#111315] border border-[#22272B] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#8C949C]">Credits</span>
            <Coins className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          </div>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1.5 ${
              metrics.credits < costPerMessage ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            {metrics.credits.toLocaleString('en-IN')}
          </p>
          <p className="text-[11px] font-mono text-[#7E8790] mt-1">
            {costPerMessage} credits / msg · {messagesRemaining} msg{messagesRemaining === 1 ? '' : 's'}
          </p>
          {metrics.credits < costPerMessage ? (
            <p className="text-[11px] text-rose-300 mt-0.5">
              Insufficient (&lt; {costPerMessage} credits)
            </p>
          ) : data.wallet.lowCreditAlertActive ? (
            <p className="text-[11px] text-amber-300 mt-0.5">Low balance</p>
          ) : null}
        </div>

        <div className="rounded-2xl bg-[#111315] border border-[#22272B] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#8C949C]">Expired</span>
            <UserX className="w-4 h-4 text-amber-400" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1.5">
            {metrics.expired.toLocaleString('en-IN')}
          </p>
        </div>

        <div className="rounded-2xl bg-[#111315] border border-[#22272B] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#8C949C]">Sent</span>
            <MessageSquare className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1.5">
            {metrics.sent.toLocaleString('en-IN')}
          </p>
        </div>

        <div className="rounded-2xl bg-[#111315] border border-[#22272B] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#8C949C]">Read</span>
            <CheckCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1.5">
            {metrics.read.toLocaleString('en-IN')}
          </p>
        </div>
      </section>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#1E2328] pb-3">
        {(
          [
            { id: 'manual', label: 'Manual Send', icon: Send },
            { id: 'wallet', label: 'Credit Wallet', icon: CreditCard },
            { id: 'logs', label: `Delivery Logs (${data.logs.length})`, icon: History },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                active
                  ? 'bg-emerald-500 text-[#04140A]'
                  : 'bg-[#111315] text-[#B7C0C8] border border-[#22272B] hover:border-[#323B43]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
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

      {/* TAB 1: Manual WhatsApp Messaging */}
      {activeTab === 'manual' && (
        <GymWhatsAppManualSend
          gymId={gymId}
          availableCredits={data.wallet.balanceCredits}
          providerConfigured={data.providerStatus.configured}
          onSent={loadWhatsApp}
          onDirectWhatsAppMember={(memberId) => setDirectWhatsAppMemberId(memberId)}
        />
      )}

      {/* TAB 2: Credit Wallet & Honest Pack Purchase */}
      {activeTab === 'wallet' && (
        <div className="space-y-5">
          {/* Credit Packs */}
          <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#F5F7F6]">Buy WhatsApp Credit Packs</h3>
                <p className="text-xs text-[#8C949C] mt-0.5">
                  Rate: <strong className="text-[#E5EAE8]">{costPerMessage} credits per sent recipient message</strong> · Available:{' '}
                  <span className="font-mono text-emerald-400">
                    {data.wallet.balanceCredits.toLocaleString('en-IN')} credits
                  </span>{' '}
                  ({messagesRemaining} message{messagesRemaining === 1 ? '' : 's'}). ₹199 pack attaches to your next subscription payment; packs above ₹199 require a payment reference verified by Super Admin.
                </p>
              </div>
              <span
                className={`text-[11px] font-mono px-2.5 py-1 rounded-lg border inline-flex items-center gap-1.5 self-start sm:self-auto ${
                  data.reconciliation.isReconciled
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                    : 'bg-rose-500/10 text-rose-300 border-rose-500/30'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>
                  Ledger {data.reconciliation.isReconciled ? 'Reconciled' : 'Mismatch'} ({data.reconciliation.ledgerEntryCount} entries)
                </span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {data.creditPacks.map((pack) => {
                const isNextBilling = pack.priceMinor <= 19900;
                const packMessages = Math.floor(pack.credits / costPerMessage);
                return (
                  <div
                    key={pack.id}
                    className="rounded-xl bg-[#0B0D0F] border border-[#20262C] p-4 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <p className="text-xs font-semibold text-[#F5F7F6]">{pack.label}</p>
                      <p className="text-xl font-bold font-mono text-emerald-400 mt-1">
                        {formatCurrencyMinor(pack.priceMinor)}
                      </p>
                      <p className="text-[11px] font-mono text-emerald-300/90 mt-1">
                        {packMessages} messages ({costPerMessage} credits/msg)
                      </p>
                      <p className="text-[11px] text-[#7E8790] mt-1">
                        {isNextBilling
                          ? 'Added to next subscription billing (credited upon payment verification)'
                          : 'Requires UPI/bank payment reference & Super Admin verification'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={purchasingPackId === pack.id}
                      onClick={() => void handlePurchasePack(pack)}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#181D23] hover:bg-emerald-500 hover:text-[#04140A] border border-[#262E36] text-xs font-semibold text-[#E5EAE8] transition-colors cursor-pointer"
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

            {/* Inline Payment Reference Submission for >₹199 Packs */}
            {selectedRefPack && (
              <div className="rounded-xl bg-[#0B0D0F] border border-emerald-500/35 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#F5F7F6]">
                    Submit Payment Reference for {selectedRefPack.label} (
                    {formatCurrencyMinor(selectedRefPack.priceMinor)})
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRefPack(null);
                      setPaymentRefInput('');
                    }}
                    className="text-xs text-[#8C949C] hover:text-[#F5F7F6] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
                <p className="text-[11px] text-[#8C949C]">
                  Enter your unique UPI / bank transfer transaction reference (UTR). Credits are added to this gym&apos;s wallet strictly after Super Admin verification.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={paymentRefInput}
                    onChange={(e) => setPaymentRefInput(e.target.value)}
                    placeholder="Enter unique UTR / payment reference..."
                    className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#111315] border border-[#242A2F] text-xs font-mono text-[#F5F7F6]"
                  />
                  <button
                    type="button"
                    disabled={purchasingPackId === selectedRefPack.id || paymentRefInput.trim().length < 4}
                    onClick={() => void handlePurchasePack(selectedRefPack, paymentRefInput)}
                    className="min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-[#04140A] text-xs font-bold cursor-pointer"
                  >
                    Submit for Verification
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Credit Purchase Requests */}
          {data.purchases.length > 0 && (
            <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#F5F7F6]">Credit Purchase Requests</h3>
              <div className="divide-y divide-[#1E2328]">
                {data.purchases.map((p) => {
                  const badge = PURCHASE_STATUS_BADGE[p.status];
                  return (
                    <div
                      key={p.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#F5F7F6]">{p.packLabel}</span>
                          <span className="font-mono text-emerald-400">
                            {formatCurrencyMinor(p.amountMinor)}
                          </span>
                          <span className={`text-[10px] font-mono px-2 py-0.5 rounded-md border ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#8C949C]">
                          Requested {p.requestedAt.slice(0, 10)}
                          {p.paymentReference ? ` · Ref ${p.paymentReference}` : ''}
                          {p.verifiedByName ? ` · Verified by ${p.verifiedByName}` : ''}
                          {p.rejectedReason ? ` · Reason: ${p.rejectedReason}` : ''}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Wallet Ledger */}
          <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#F5F7F6]">Wallet Credit Ledger</h3>
              <span className="text-[11px] font-mono text-[#7E8790]">
                1 entry per confirmed recipient message ({costPerMessage} credits)
              </span>
            </div>
            {data.transactions.length === 0 ? (
              <p className="text-xs text-[#7E8790]">No wallet credit movements recorded yet.</p>
            ) : (
              <div className="divide-y divide-[#1E2328]">
                {data.transactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="text-[#E5EAE8] truncate">{tx.note}</p>
                      <p className="text-[11px] text-[#7E8790] font-mono truncate">
                        {tx.type}
                        {tx.memberName ? ` · ${tx.memberName}` : tx.memberId ? ` · Member ${tx.memberId}` : ''}
                        {tx.messageLogId ? ` · Log ${tx.messageLogId}` : ''}
                        {' · '}
                        {tx.createdAt.slice(0, 19).replace('T', ' ')} · {tx.createdBy}
                      </p>
                    </div>
                    <div className="text-right font-mono shrink-0">
                      <p className={tx.creditsDelta >= 0 ? 'text-emerald-400 font-bold' : 'text-amber-300 font-bold'}>
                        {tx.creditsDelta >= 0 ? `+${tx.creditsDelta}` : tx.creditsDelta} credits
                      </p>
                      <p className="text-[10px] text-[#7E8790]">Bal {tx.balanceAfter}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: Delivery Logs */}
      {activeTab === 'logs' && (
        <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#F5F7F6]">WhatsApp Delivery Logs</h3>
            <span className="text-[11px] font-mono text-[#7E8790]">
              {costPerMessage} credits deducted per sent message
            </span>
          </div>
          {data.logs.length === 0 ? (
            <p className="text-xs text-[#7E8790]">No WhatsApp messages logged for this gym yet.</p>
          ) : (
            <div className="divide-y divide-[#1E2328]">
              {data.logs.map((log) => {
                const isDirect =
                  log.deliveryChannel === 'DIRECT_WHATSAPP' ||
                  log.status === 'OWNER_CONFIRMED_SENT';
                const statusLabel =
                  log.status === 'OWNER_CONFIRMED_SENT'
                    ? 'Owner Confirmed Sent'
                    : log.status;
                return (
                  <div
                    key={log.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#F5F7F6]">{log.memberName}</span>
                        <span className="font-mono text-[11px] text-[#8C949C]">
                          {log.recipientPhone}
                        </span>
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded-md ${
                            log.status === 'OWNER_CONFIRMED_SENT'
                              ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                              : log.status === 'READ' ||
                                  log.status === 'DELIVERED' ||
                                  log.status === 'SENT'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : log.status === 'NOT_CONFIGURED'
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {statusLabel}
                        </span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-[#161B20] text-[#9BA3AB] border border-[#252D35]">
                          {isDirect ? 'Direct WhatsApp' : 'WhatsApp Business API'}
                        </span>
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded-md ${
                            log.creditReversed
                              ? 'bg-sky-500/15 text-sky-300'
                              : log.creditsDeducted > 0
                                ? 'bg-[#181D23] text-amber-300 border border-[#262E36]'
                                : 'bg-[#181D23] text-[#8C949C] border border-[#242B32]'
                          }`}
                        >
                          {log.creditReversed
                            ? `${log.creditsDeducted} credits reversed`
                            : log.creditsDeducted > 0
                              ? `-${log.creditsDeducted} credits`
                              : '0 credits'}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#7E8790]">
                        {isDirect && log.directMessageType
                          ? log.directMessageType
                          : log.notificationType}{' '}
                        · {log.templateName} · {log.createdAt.slice(0, 10)}
                      </p>
                      {isDirect && log.renderedMessage && (
                        <p className="text-[11px] text-[#A6B0B8] line-clamp-2">
                          {log.renderedMessage}
                        </p>
                      )}
                      {log.errorMessage && (
                        <p className="text-[11px] text-amber-300/90">{log.errorMessage}</p>
                      )}
                    </div>
                    {!isDirect &&
                      (log.status === 'FAILED' || log.status === 'NOT_CONFIGURED') && (
                        <button
                          type="button"
                          disabled={retryingId === log.id}
                          onClick={() => void handleRetryMessage(log.id)}
                          className="min-h-[34px] px-3 rounded-lg bg-[#181D23] hover:bg-[#222931] border border-[#28313A] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto shrink-0"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>{retryingId === log.id ? 'Retrying...' : 'Retry'}</span>
                        </button>
                      )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {directWhatsAppMemberId && (
        <DirectWhatsAppModal
          gymId={gymId}
          memberId={directWhatsAppMemberId}
          onClose={() => setDirectWhatsAppMemberId(null)}
          onConfirmed={({ creditsDeducted, balanceCredits }) => {
            setNotice(
              `Direct WhatsApp message recorded as Owner Confirmed Sent (-${creditsDeducted} credits · ${balanceCredits} credits remaining).`
            );
            void loadWhatsApp();
          }}
        />
      )}
    </div>
  );
}
