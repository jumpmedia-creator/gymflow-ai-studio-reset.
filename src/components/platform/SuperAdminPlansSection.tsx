import { useCallback, useEffect, useState } from 'react';
import { BarChart3, Check, Layers, Plus, Save } from 'lucide-react';
import type {
  EntitlementFeatureKey,
  ReportsPackConfig,
  SaaSPlanDefinition,
} from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { ENTITLEMENT_FEATURE_METADATA } from '../../services/entitlements/entitlementService';
import type { AssignableGymOption } from './AssignGymPlanModal';
import { SuperAdminPlanChangeRequestsPanel } from './SuperAdminPlanChangeRequestsPanel';

interface SuperAdminPlansSectionProps {
  gyms: Array<AssignableGymOption & { reportsPackEnabled?: boolean }>;
  reportsPackConfig?: ReportsPackConfig | null;
  onChanged?: () => void;
  focusedRequestId?: string | null;
  onBackToActionCenter?: () => void;
}

export function SuperAdminPlansSection({
  gyms,
  reportsPackConfig,
  onChanged,
  focusedRequestId = null,
  onBackToActionCenter,
}: SuperAdminPlansSectionProps) {
  const [plans, setPlans] = useState<SaaSPlanDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [draft, setDraft] = useState<SaaSPlanDefinition | null>(null);
  const [saving, setSaving] = useState(false);

  const [reportsPriceInr, setReportsPriceInr] = useState<string>(() =>
    reportsPackConfig && reportsPackConfig.priceMinor !== null
      ? String(Math.round(reportsPackConfig.priceMinor / 100))
      : ''
  );
  const [reportsBillingNote, setReportsBillingNote] = useState<string>(
    () => reportsPackConfig?.billingNote ?? ''
  );
  const [savingReportsCfg, setSavingReportsCfg] = useState(false);
  const [togglingGymId, setTogglingGymId] = useState<string | null>(null);

  useEffect(() => {
    if (!reportsPackConfig) return;
    setReportsPriceInr(
      reportsPackConfig.priceMinor !== null
        ? String(Math.round(reportsPackConfig.priceMinor / 100))
        : ''
    );
    setReportsBillingNote(reportsPackConfig.billingNote ?? '');
  }, [reportsPackConfig]);

  const handleSaveReportsConfig = async () => {
    if (savingReportsCfg) return;
    setSavingReportsCfg(true);
    setError(null);
    setNotice(null);
    try {
      const trimmed = reportsPriceInr.trim();
      const priceMinor =
        trimmed === '' ? null : Math.max(0, Math.round(Number(trimmed) * 100));
      await apiFetch('/api/platform/reports-pack/config', {
        method: 'PATCH',
        body: JSON.stringify({
          priceMinor,
          billingNote: reportsBillingNote.trim(),
        }),
      });
      setNotice('Saved Reports Pack configuration.');
      onChanged?.();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to save Reports Pack configuration.'
      );
    } finally {
      setSavingReportsCfg(false);
    }
  };

  const handleToggleGymReports = async (gymId: string, enabled: boolean) => {
    if (togglingGymId) return;
    setTogglingGymId(gymId);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/platform/gyms/${encodeURIComponent(gymId)}/reports-pack`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      });
      setNotice(
        `${enabled ? 'Enabled' : 'Disabled'} Reports Pack for gym. Historical data preserved.`
      );
      onChanged?.();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to update per-gym Reports Pack status.'
      );
    } finally {
      setTogglingGymId(null);
    }
  };

  const loadPlans = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ plans: SaaSPlanDefinition[] }>('/api/platform/plans');
      setPlans(res.plans);
      if (res.plans.length > 0 && !editingPlanId) {
        setEditingPlanId(res.plans[0].id);
        setDraft(structuredClone(res.plans[0]));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load SaaS plans.');
    } finally {
      setLoading(false);
    }
  }, [editingPlanId]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  const selectPlan = (plan: SaaSPlanDefinition) => {
    setEditingPlanId(plan.id);
    setDraft(structuredClone(plan));
    setNotice(null);
    setError(null);
  };

  const handleSavePlan = async () => {
    if (!draft || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ plan: SaaSPlanDefinition }>(
        `/api/platform/plans/${draft.id}`,
        {
          method: 'PATCH',
          body: {
            name: draft.name,
            description: draft.description,
            monthlyPriceMinor: draft.monthlyPriceMinor,
            annualPriceMinor: draft.annualPriceMinor,
            monthlyDurationDays: draft.monthlyDurationDays,
            annualDurationDays: draft.annualDurationDays,
            maxActiveMembers: draft.maxActiveMembers,
            maxBranches: draft.maxBranches,
            maxStaff: draft.maxStaff,
            isActive: draft.isActive,
            features: draft.features,
          },
        }
      );
      setPlans((prev) => prev.map((p) => (p.id === res.plan.id ? res.plan : p)));
      setDraft(structuredClone(res.plan));
      setNotice(`Saved "${res.plan.name}" plan pricing, limits, and feature entitlements.`);
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save plan.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCustomPlan = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ plan: SaaSPlanDefinition }>('/api/platform/plans', {
        method: 'POST',
        body: {
          code: `CUSTOM_${Date.now().toString(36).slice(-4).toUpperCase()}`,
          name: 'Custom Studio Plan',
          description: 'Custom tier configured by Super Admin',
          monthlyPriceMinor: 199900,
          annualPriceMinor: 1999000,
          monthlyDurationDays: 30,
          annualDurationDays: 365,
          maxActiveMembers: 300,
          maxBranches: 2,
          maxStaff: 8,
          features: {
            members: true,
            attendance_qr: true,
            payments: true,
            advanced_reports: true,
            staff_management: true,
            member_portal: true,
            whatsapp_automation: true,
            workout_diet: false,
            multi_branch: false,
            consolidated_analytics: false,
            backup_management: true,
          },
        },
      });
      setPlans((prev) => [...prev, res.plan]);
      selectPlan(res.plan);
      setNotice(`Created new plan "${res.plan.name}".`);
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create plan.');
    }
  };

  if (loading && plans.length === 0) {
    return (
      <div className="h-64 rounded-2xl bg-[#111315] border border-[#1E2328] animate-pulse" />
    );
  }

  return (
    <div className="space-y-6" data-testid="super-admin-plans-section">
      {notice && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-300 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadPlans()}
            className="min-h-[30px] px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-semibold text-rose-200 shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Plans Selector & Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#F5F7F6] flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-400" />
              <span>SaaS Plans</span>
            </h2>
            <button
              type="button"
              onClick={() => void handleCreateCustomPlan()}
              className="px-2.5 py-1.5 rounded-lg bg-[#181C21] hover:bg-[#222830] border border-[#2A3139] text-[11px] font-semibold text-[#E5EAE8] inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-emerald-400" />
              <span>New Plan</span>
            </button>
          </div>

          <div className="space-y-2">
            {plans.map((p) => {
              const selected = p.id === editingPlanId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => selectPlan(p)}
                  data-testid={`admin-plan-select-${p.code.toLowerCase()}`}
                  className={`w-full rounded-xl p-3.5 text-left border transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[#131B18] border-emerald-500/50'
                      : 'bg-[#111315] border-[#1E2328] hover:bg-[#161A1E]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-[#F5F7F6]">{p.name}</span>
                    <span className="text-[10px] font-mono text-[#7E8790]">{p.code}</span>
                  </div>
                  <p className="text-xs font-mono text-emerald-400 mt-1">
                    {p.isCustomEnterprise
                      ? 'Custom Enterprise Pricing'
                      : `${formatCurrencyMinor(p.monthlyPriceMinor)}/mo · ${formatCurrencyMinor(p.annualPriceMinor)}/yr`}
                  </p>
                  <p className="text-[11px] text-[#8C949C] mt-0.5">
                    Members: {p.maxActiveMembers === null ? 'Unlimited' : p.maxActiveMembers} ·
                    Staff: {p.maxStaff === null ? 'Unlimited' : p.maxStaff}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Entitlement Matrix & Limits Editor */}
        {draft && (
          <div className="lg:col-span-8 rounded-2xl bg-[#111315] border border-[#1E2328] p-5 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#F5F7F6]">
                  Edit Plan — {draft.name}
                </h3>
                <p className="text-xs text-[#8C949C]">
                  Changes immediately govern central backend & UI entitlements for gyms on this plan.
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSavePlan()}
                data-testid="save-admin-plan-btn"
                className="min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Plan'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-[#7E8790] mb-1">Plan Name</label>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs text-[#F5F7F6]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#7E8790] mb-1">Monthly Price (INR)</label>
                <input
                  type="number"
                  min={0}
                  value={Math.round(draft.monthlyPriceMinor / 100)}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      monthlyPriceMinor: Math.max(0, Number(e.target.value) || 0) * 100,
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs font-mono text-[#F5F7F6]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#7E8790] mb-1">Annual Price (INR, 365d)</label>
                <input
                  type="number"
                  min={0}
                  value={Math.round(draft.annualPriceMinor / 100)}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      annualPriceMinor: Math.max(0, Number(e.target.value) || 0) * 100,
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs font-mono text-[#F5F7F6]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#7E8790] mb-1">
                  Max Active Members (blank = Unlimited)
                </label>
                <input
                  type="number"
                  min={1}
                  placeholder="Unlimited"
                  value={draft.maxActiveMembers ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      maxActiveMembers:
                        e.target.value.trim() === ''
                          ? null
                          : Math.max(1, Number(e.target.value) || 1),
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs font-mono text-[#F5F7F6]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#7E8790] mb-1">
                  Max Staff (blank = Unlimited)
                </label>
                <input
                  type="number"
                  min={0}
                  placeholder="Unlimited"
                  value={draft.maxStaff ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      maxStaff:
                        e.target.value.trim() === ''
                          ? null
                          : Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs font-mono text-[#F5F7F6]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#7E8790] mb-1">
                  Max Branches (blank = Unlimited)
                </label>
                <input
                  type="number"
                  min={1}
                  placeholder="Unlimited"
                  value={draft.maxBranches ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      maxBranches:
                        e.target.value.trim() === ''
                          ? null
                          : Math.max(1, Number(e.target.value) || 1),
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs font-mono text-[#F5F7F6]"
                />
              </div>
            </div>

            {/* Feature Checkboxes */}
            <div className="space-y-2.5 pt-3 border-t border-[#1E2328]">
              <p className="text-xs font-bold text-[#F5F7F6]">
                Included Feature Entitlements (Enforced Across Backend & UI)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {ENTITLEMENT_FEATURE_METADATA.map((meta) => {
                  const checked = Boolean(draft.features[meta.key]);
                  return (
                    <label
                      key={meta.key}
                      className="flex items-start gap-2.5 rounded-xl bg-[#0D1013] border border-[#1E2328] p-3 cursor-pointer hover:border-[#2A333C]"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            features: {
                              ...draft.features,
                              [meta.key as EntitlementFeatureKey]: e.target.checked,
                            },
                          })
                        }
                        className="accent-emerald-500 w-4 h-4 mt-0.5 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#F5F7F6]">{meta.label}</p>
                        <p className="text-[11px] text-[#7E8790]">{meta.description}</p>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Plan Change Requests Panel (replaces direct Assign Plan) */}
      <SuperAdminPlanChangeRequestsPanel
        onPlanChanged={onChanged}
        focusedRequestId={focusedRequestId}
        onBackToActionCenter={onBackToActionCenter}
      />

      {/* Reports Feature Pack — Per-Gym Access & Optional Configuration */}
      <section className="rounded-2xl bg-[#111315] border border-[#1E2328] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <BarChart3 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-[#F5F7F6]">
                Reports Feature Pack — Per-Gym Access
              </h3>
              <p className="text-xs text-[#8C949C] mt-0.5">
                Enable or disable the optional Reports &amp; Analytics pack per gym. Disabling Reports hides analytics while preserving all historical data.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={savingReportsCfg}
            onClick={() => void handleSaveReportsConfig()}
            className="min-h-[36px] px-3.5 rounded-xl bg-[#181C21] hover:bg-[#222830] border border-[#2A3139] text-xs font-semibold text-[#F5F7F6] inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5 text-emerald-400" />
            <span>{savingReportsCfg ? 'Saving...' : 'Save Pack Info'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] text-[#7E8790] mb-1">
              Optional Reports Pack Price (INR — leave blank for Contact Admin)
            </label>
            <input
              type="number"
              min={0}
              placeholder="Not set (Contact Admin)"
              value={reportsPriceInr}
              onChange={(e) => setReportsPriceInr(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs font-mono text-[#F5F7F6] placeholder:text-[#5E6770]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#7E8790] mb-1">
              Optional Activation / Contact Note (shown on Locked Reports screen)
            </label>
            <input
              type="text"
              maxLength={300}
              placeholder="Contact GymFlow Support to activate Reports for your gym."
              value={reportsBillingNote}
              onChange={(e) => setReportsBillingNote(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#0D1013] border border-[#1E2328] text-xs text-[#F5F7F6] placeholder:text-[#5E6770]"
            />
          </div>
        </div>

        {gyms.length > 0 && (
          <div className="divide-y divide-[#1A1E24] rounded-xl bg-[#0D1013] border border-[#1E2328]">
            {gyms.map((g) => {
              const enabled = Boolean(g.reportsPackEnabled);
              return (
                <div
                  key={g.id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#F5F7F6] truncate">
                      {g.name}{' '}
                      <span className="font-mono text-[10px] text-[#6B7280] font-normal">
                        ({g.id})
                      </span>
                    </p>
                    <p className="text-[11px] text-[#8C949C] truncate">
                      {g.planName} ·{' '}
                      <span
                        className={
                          enabled ? 'text-emerald-400 font-medium' : 'text-[#8C949C]'
                        }
                      >
                        Reports {enabled ? 'Enabled' : 'Locked'}
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={togglingGymId === g.id}
                    onClick={() => void handleToggleGymReports(g.id, !enabled)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors shrink-0 cursor-pointer disabled:opacity-50 ${
                      enabled
                        ? 'bg-[#181B1F] border-[#2C313A] text-[#E5E7EB] hover:border-amber-500/50 hover:text-amber-300'
                        : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25'
                    }`}
                  >
                    {togglingGymId === g.id
                      ? 'Updating...'
                      : enabled
                        ? 'Disable'
                        : 'Enable'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
