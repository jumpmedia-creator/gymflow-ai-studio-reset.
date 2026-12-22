import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Cake,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  Play,
  Save,
  ShieldAlert,
  UserX,
} from 'lucide-react';
import type {
  WhatsAppConfigRecord,
  WhatsAppNotificationType,
  WhatsAppWalletRecord,
} from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';

interface AutomationEligibilityCard {
  eligibleCount: number;
  requiredCredits: number;
  previewText: string;
}

interface WhatsAppAutomationOverview {
  providerStatus: {
    configured: boolean;
    graphApiVersion: string;
  };
  config: WhatsAppConfigRecord;
  wallet: WhatsAppWalletRecord;
  automationEligibility?: {
    expiryReminders: AutomationEligibilityCard;
    membershipExpired: AutomationEligibilityCard;
    paymentDue: AutomationEligibilityCard;
    birthdayWishes: AutomationEligibilityCard;
  };
}

type AutomationSubKey = 'expiry' | 'expired' | 'paymentDue' | 'birthday';

interface GymWhatsAppAutomationSettingsProps {
  gymId: string;
  canEdit: boolean;
  entitled: boolean;
  onNavigateSubscription?: () => void;
}

export function GymWhatsAppAutomationSettings({
  gymId,
  canEdit,
  entitled,
  onNavigateSubscription,
}: GymWhatsAppAutomationSettingsProps) {
  const [data, setData] = useState<WhatsAppAutomationOverview | null>(null);
  const [draft, setDraft] = useState<WhatsAppConfigRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<AutomationSubKey | null>('expiry');

  const loadConfig = useCallback(async () => {
    if (!entitled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<WhatsAppAutomationOverview>(`/api/gym/${gymId}/whatsapp`);
      setData(res);
      setDraft(res.config);
      setDirty(false);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to load WhatsApp automation settings.'
      );
    } finally {
      setLoading(false);
    }
  }, [gymId, entitled]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const updateDraft = (updater: (prev: WhatsAppConfigRecord) => WhatsAppConfigRecord) => {
    setDraft((prev) => {
      if (!prev) return prev;
      setDirty(true);
      setNotice(null);
      return updater(prev);
    });
  };

  const updateTemplateName = (type: WhatsAppNotificationType, templateName: string) => {
    updateDraft((prev) => ({
      ...prev,
      templates: {
        ...prev.templates,
        [type]: {
          ...(prev.templates[type] ?? { type, enabled: true, templateName, languageCode: 'en' }),
          templateName,
        },
      },
    }));
  };

  const handleSave = async () => {
    if (!draft || saving || !canEdit) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ config: WhatsAppConfigRecord }>(
        `/api/gym/${gymId}/whatsapp/settings`,
        {
          method: 'PATCH',
          body: {
            enabled: draft.enabled,
            senderDisplayName: draft.senderDisplayName,
            lowCreditAlertThreshold: draft.lowCreditAlertThreshold,
            schedules: draft.schedules,
            templates: draft.templates,
          },
        }
      );
      setDraft(res.config);
      setDirty(false);
      setNotice('WhatsApp automation settings saved for this gym.');
      await loadConfig();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save automation settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleRunNow = async () => {
    if (running || !canEdit) return;
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        candidatesCount: number;
        sentCount: number;
        failedCount: number;
        notConfiguredCount: number;
      }>(`/api/gym/${gymId}/whatsapp/run-reminders`, { method: 'POST' });

      if (res.candidatesCount === 0) {
        setNotice('Automation check completed: 0 eligible members due right now.');
      } else if (res.notConfiguredCount > 0) {
        setNotice(
          `Evaluated ${res.candidatesCount} eligible member(s). Logged ${res.notConfiguredCount} as NOT_CONFIGURED because WhatsApp Business API credentials are not set on the server (0 credits deducted).`
        );
      } else {
        setNotice(
          `Processed ${res.candidatesCount} automated message(s): ${res.sentCount} sent, ${res.failedCount} failed.`
        );
      }
      await loadConfig();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to run automation check.');
    } finally {
      setRunning(false);
    }
  };

  if (!entitled) {
    return (
      <div className="rounded-2xl bg-[#0B0D0F] border border-amber-500/30 p-4 space-y-2.5">
        <p className="text-xs font-semibold text-amber-300">
          WhatsApp Automation Requires Growth, Pro, or Enterprise
        </p>
        <p className="text-xs text-[#8C949C]">
          Upgrade this gym&apos;s subscription plan to configure automated expiry, payment due, and birthday WhatsApp reminders.
        </p>
        {onNavigateSubscription && (
          <button
            type="button"
            onClick={onNavigateSubscription}
            className="min-h-[36px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold cursor-pointer"
          >
            View Plans
          </button>
        )}
      </div>
    );
  }

  if (loading || !data || !draft) {
    return <p className="text-xs text-[#848D95] py-3">Loading WhatsApp automation settings...</p>;
  }

  const elig = data.automationEligibility;
  const availableCredits = data.wallet.balanceCredits;

  const sections: Array<{
    key: AutomationSubKey;
    title: string;
    subtitle: string;
    icon: typeof CalendarClock;
    enabled: boolean;
    eligibility?: AutomationEligibilityCard;
    content: React.ReactNode;
  }> = [
    {
      key: 'expiry',
      title: '1. Membership Expiry Reminders',
      subtitle: 'Automated reminders 7, 3, 1 day before and on expiry day',
      icon: CalendarClock,
      enabled: Boolean(
        draft.schedules.days7Before ||
          draft.schedules.days3Before ||
          draft.schedules.days1Before ||
          draft.schedules.onExpiryDay
      ),
      eligibility: elig?.expiryReminders,
      content: (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {(
              [
                ['days7Before', '7 days before expiry', 'EXPIRY_REMINDER_7D'],
                ['days3Before', '3 days before expiry', 'EXPIRY_REMINDER_3D'],
                ['days1Before', '1 day before expiry', 'EXPIRY_REMINDER_1D'],
                ['onExpiryDay', 'On expiry date (0 days)', 'EXPIRY_REMINDER_0D'],
              ] as const
            ).map(([field, label, tplKey]) => (
              <div
                key={field}
                className="rounded-xl bg-[#111315] border border-[#22272B] p-3 space-y-2"
              >
                <label className="flex items-center gap-2 text-xs text-[#E5EAE8] font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(draft.schedules[field])}
                    onChange={(e) =>
                      updateDraft((prev) => ({
                        ...prev,
                        schedules: { ...prev.schedules, [field]: e.target.checked },
                      }))
                    }
                    className="accent-emerald-500"
                  />
                  <span>{label}</span>
                </label>
                <input
                  disabled={!canEdit}
                  value={draft.templates[tplKey]?.templateName ?? ''}
                  onChange={(e) => updateTemplateName(tplKey, e.target.value)}
                  placeholder="Approved template name"
                  className="w-full min-h-[34px] px-2.5 rounded-lg bg-[#0B0D0F] border border-[#242A2F] text-[11px] font-mono text-[#CFD5DB]"
                />
              </div>
            ))}
          </div>
        </div>
      ),
    },
    {
      key: 'expired',
      title: '2. Membership Expired Reminders',
      subtitle: 'Follow-up reminder sent 1 day after membership expires',
      icon: UserX,
      enabled: Boolean(draft.schedules.membershipExpired),
      eligibility: elig?.membershipExpired,
      content: (
        <div className="space-y-2.5">
          <label className="flex items-center gap-2 text-xs text-[#E5EAE8] font-medium cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={Boolean(draft.schedules.membershipExpired)}
              onChange={(e) =>
                updateDraft((prev) => ({
                  ...prev,
                  schedules: { ...prev.schedules, membershipExpired: e.target.checked },
                }))
              }
              className="accent-emerald-500"
            />
            <span>Enable Membership Expired reminder (+1 day after expiry)</span>
          </label>
          <div>
            <label className="text-[11px] text-[#8C949C]">Approved Template Name</label>
            <input
              disabled={!canEdit}
              value={draft.templates.MEMBERSHIP_EXPIRED?.templateName ?? ''}
              onChange={(e) => updateTemplateName('MEMBERSHIP_EXPIRED', e.target.value)}
              className="w-full min-h-[36px] mt-1 px-3 rounded-lg bg-[#0B0D0F] border border-[#242A2F] text-xs font-mono text-[#CFD5DB]"
            />
          </div>
        </div>
      ),
    },
    {
      key: 'paymentDue',
      title: '3. Payment Due Reminders',
      subtitle: 'Targets members with actual unpaid gym member invoices only',
      icon: CreditCard,
      enabled: draft.schedules.paymentDueReminder !== false,
      eligibility: elig?.paymentDue,
      content: (
        <div className="space-y-2.5">
          <label className="flex items-center gap-2 text-xs text-[#E5EAE8] font-medium cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={draft.schedules.paymentDueReminder !== false}
              onChange={(e) =>
                updateDraft((prev) => ({
                  ...prev,
                  schedules: { ...prev.schedules, paymentDueReminder: e.target.checked },
                }))
              }
              className="accent-emerald-500"
            />
            <span>Enable Payment Due reminders for unpaid member invoices</span>
          </label>
          <p className="text-[11px] text-[#7E8790]">
            Strictly isolated to this gym&apos;s unpaid member balances. GymFlow SaaS subscription invoices are never included.
          </p>
          <div>
            <label className="text-[11px] text-[#8C949C]">Approved Template Name</label>
            <input
              disabled={!canEdit}
              value={draft.templates.PAYMENT_DUE_REMINDER?.templateName ?? 'gymflow_payment_due_reminder'}
              onChange={(e) => updateTemplateName('PAYMENT_DUE_REMINDER', e.target.value)}
              className="w-full min-h-[36px] mt-1 px-3 rounded-lg bg-[#0B0D0F] border border-[#242A2F] text-xs font-mono text-[#CFD5DB]"
            />
          </div>
        </div>
      ),
    },
    {
      key: 'birthday',
      title: '4. Birthday Wishes',
      subtitle: 'Active members with matching date of birth (Asia/Kolkata, max 1/year)',
      icon: Cake,
      enabled: Boolean(draft.schedules.birthdayWishes),
      eligibility: elig?.birthdayWishes,
      content: (
        <div className="space-y-2.5">
          <label className="flex items-center gap-2 text-xs text-[#E5EAE8] font-medium cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={Boolean(draft.schedules.birthdayWishes)}
              onChange={(e) =>
                updateDraft((prev) => ({
                  ...prev,
                  schedules: { ...prev.schedules, birthdayWishes: e.target.checked },
                }))
              }
              className="accent-emerald-500"
            />
            <span>Enable automated Birthday Wishes for active members (off by default)</span>
          </label>
          <p className="text-[11px] text-[#7E8790]">
            Members without a saved date of birth or with expired/inactive memberships are skipped automatically.
          </p>
          <div>
            <label className="text-[11px] text-[#8C949C]">Approved Template Name</label>
            <input
              disabled={!canEdit}
              value={draft.templates.BIRTHDAY_WISH?.templateName ?? 'gymflow_birthday_wish'}
              onChange={(e) => updateTemplateName('BIRTHDAY_WISH', e.target.value)}
              className="w-full min-h-[36px] mt-1 px-3 rounded-lg bg-[#0B0D0F] border border-[#242A2F] text-xs font-mono text-[#CFD5DB]"
            />
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4" data-testid="settings-whatsapp-automation">
      {!data.providerStatus.configured && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <p className="text-xs text-[#CFD5DB] leading-relaxed">
            <strong className="text-amber-300">Provider Not Configured:</strong> WhatsApp Business API credentials are not configured on the server yet. Your automation preferences are saved cleanly, and runs log <span className="font-mono text-amber-300">NOT_CONFIGURED</span> with 0 credits deducted until credentials are added.
          </p>
        </div>
      )}

      {/* Master controls */}
      <div className="rounded-2xl bg-[#0B0D0F] border border-[#20262C] p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <label className="flex items-center gap-2.5 text-xs font-semibold text-[#F5F7F6] cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={draft.enabled}
              onChange={(e) =>
                updateDraft((prev) => ({ ...prev, enabled: e.target.checked }))
              }
              className="accent-emerald-500"
            />
            <span>Enable Automated WhatsApp Messaging for this Gym</span>
          </label>
          <span
            className={`text-[11px] font-mono px-2.5 py-1 rounded-lg self-start sm:self-auto ${
              dirty
                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25'
            }`}
          >
            {dirty ? 'Unsaved changes' : 'Saved'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <label className="text-[11px] text-[#8C949C]">Sender Display Name</label>
            <input
              disabled={!canEdit}
              value={draft.senderDisplayName}
              onChange={(e) =>
                updateDraft((prev) => ({ ...prev, senderDisplayName: e.target.value }))
              }
              className="w-full min-h-[38px] mt-1 px-3 rounded-xl bg-[#111315] border border-[#242A2F] text-xs text-[#F5F7F6]"
            />
          </div>
          <div>
            <label className="text-[11px] text-[#8C949C]">
              Low-Credit Alert Threshold (Current balance: {availableCredits.toLocaleString('en-IN')})
            </label>
            <input
              type="number"
              min={0}
              disabled={!canEdit}
              value={draft.lowCreditAlertThreshold}
              onChange={(e) =>
                updateDraft((prev) => ({
                  ...prev,
                  lowCreditAlertThreshold: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="w-full min-h-[38px] mt-1 px-3 rounded-xl bg-[#111315] border border-[#242A2F] text-xs font-mono text-[#F5F7F6]"
            />
          </div>
        </div>
      </div>

      {/* 4 Expandable Automation Sub-sections */}
      <div className="space-y-2.5">
        {sections.map((sec) => {
          const Icon = sec.icon;
          const isOpen = openKey === sec.key;
          const reqCredits = sec.eligibility?.requiredCredits ?? 0;
          const lowForRun = reqCredits > availableCredits;

          return (
            <div
              key={sec.key}
              className="rounded-2xl bg-[#0B0D0F] border border-[#20262C] overflow-hidden"
            >
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpenKey(isOpen ? null : sec.key)}
                className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#13171B] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-[#14191E] border border-[#222930] flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#F5F7F6] truncate">{sec.title}</p>
                    <p className="text-[11px] text-[#7E8790] truncate">{sec.subtitle}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded-md ${
                      sec.enabled
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-[#1A1F24] text-[#848D95]'
                    }`}
                  >
                    {sec.enabled ? 'ON' : 'OFF'}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#848D95] transition-transform ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </div>
              </button>

              {isOpen && (
                <div className="px-4 pb-4 pt-1 border-t border-[#1A1F24] space-y-3">
                  {sec.content}

                  {sec.eligibility && (
                    <div className="rounded-xl bg-[#111315] border border-[#22272B] p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="text-[#9AA3AC]">
                          Eligible today:{' '}
                          <strong className="font-mono text-[#F5F7F6]">
                            {sec.eligibility.eligibleCount}
                          </strong>
                        </span>
                        <span
                          className={
                            lowForRun ? 'text-amber-300 font-mono' : 'text-emerald-400 font-mono'
                          }
                        >
                          Est. credits: {reqCredits} / {availableCredits} available
                        </span>
                      </div>
                      <div className="rounded-lg bg-[#0B0D0F] border border-[#1E2328] p-2.5">
                        <p className="text-[10px] uppercase tracking-wider text-[#6E7780] font-semibold mb-1">
                          Live Message Preview
                        </p>
                        <p className="text-xs text-[#D6DCE2] leading-relaxed">
                          {sec.eligibility.previewText}
                        </p>
                      </div>
                      {lowForRun && (
                        <p className="text-[11px] text-amber-300 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>Wallet balance is lower than today&apos;s eligible recipients.</span>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Transactional confirmations (compact row) */}
      <div className="rounded-2xl bg-[#0B0D0F] border border-[#20262C] p-3.5 flex flex-wrap items-center gap-4">
        <span className="text-[11px] font-semibold text-[#8C949C]">
          Transactional Confirmations:
        </span>
        <label className="flex items-center gap-2 text-xs text-[#CFD5DB] cursor-pointer">
          <input
            type="checkbox"
            disabled={!canEdit}
            checked={Boolean(draft.schedules.paymentConfirmation)}
            onChange={(e) =>
              updateDraft((prev) => ({
                ...prev,
                schedules: { ...prev.schedules, paymentConfirmation: e.target.checked },
              }))
            }
            className="accent-emerald-500"
          />
          <span>Payment Confirmation</span>
        </label>
        <label className="flex items-center gap-2 text-xs text-[#CFD5DB] cursor-pointer">
          <input
            type="checkbox"
            disabled={!canEdit}
            checked={Boolean(draft.schedules.renewalConfirmation)}
            onChange={(e) =>
              updateDraft((prev) => ({
                ...prev,
                schedules: { ...prev.schedules, renewalConfirmation: e.target.checked },
              }))
            }
            className="accent-emerald-500"
          />
          <span>Renewal Confirmation</span>
        </label>
      </div>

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

      {canEdit && (
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04140A] text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{saving ? 'Saving...' : 'Save Automation Settings'}</span>
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => void handleRunNow()}
            className="min-h-[40px] px-4 rounded-xl bg-[#161B20] hover:bg-[#1E252C] disabled:opacity-50 border border-[#262E36] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-2 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            <span>{running ? 'Running Check...' : 'Run Scheduled Check Now'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
