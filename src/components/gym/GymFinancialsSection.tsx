import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowUpDown,
  Calendar,
  Check,
  Copy,
  CreditCard,
  Download,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Share2,
  X,
} from 'lucide-react';
import type {
  InvoiceRecord,
  MembershipPlan,
  PaymentMethod,
  PaymentRecord,
  PlanDurationType,
  StaffPermission,
} from '../../types/saas';
import {
  normalizePlanFeatures,
  PRESET_PLAN_ACCESS_FEATURES,
} from '../../services/calculations/membershipCalculations';
import {
  downloadInvoicePdf,
  shareInvoicePdf,
  type InvoicePdfPayload,
} from '../../utils/invoicePdf';
import {
  filterAndSortOwnerPayments,
  type OwnerPaymentDisplayStatus,
  type OwnerPaymentSummary,
  type OwnerPaymentViewItem,
  type PaymentDateFilter,
  type PaymentSortOption,
  type PaymentStatusFilter,
} from '../../services/calculations/ownerDashboardCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import {
  formatDisplayDate,
  formatDisplayDateTime,
} from '../../services/calculations/dateCalculations';
import { apiFetch, ApiError } from '../../utils/apiClient';

interface ApiEnrichedPayment extends PaymentRecord {
  memberName: string;
  memberCode: string;
  memberPhone: string;
  invoiceNumber: string;
  invoiceTotalMinor: number;
  notes: string;
  displayStatus: OwnerPaymentDisplayStatus;
  planName: string | null;
  membershipStartDate: string | null;
  membershipEndDate: string | null;
  previousBalanceMinor: number;
  remainingBalanceMinor: number;
}

interface RecordableMemberOption {
  id: string;
  name: string;
  memberCode: string;
  phone: string;
  currentPlanName: string | null;
  outstandingMinor: number;
  openInvoices: Array<{
    id: string;
    invoiceNumber: string;
    dueDate: string;
    totalMinor: number;
    amountPaidMinor: number;
    balanceDueMinor: number;
    status: string;
  }>;
}

interface ApiEnrichedInvoice extends InvoiceRecord {
  memberName: string;
  memberCode: string;
  memberPhone: string;
  memberEmail?: string;
  planName: string | null;
  paidDate?: string | null;
  linkedPayments?: Array<{
    id: string;
    receiptNumber: string;
    paymentDate: string;
    paymentMethod: string;
    amountMinor: number;
    transactionReference: string;
    status: string;
  }>;
}

interface FinancialsGymInfo {
  id: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  currency: string;
  taxRatePercent: number;
}

interface FinancialsPayload {
  currency: string;
  timezone: string;
  todayIso: string;
  gym?: FinancialsGymInfo | null;
  summary: OwnerPaymentSummary;
  invoices?: ApiEnrichedInvoice[];
  payments: ApiEnrichedPayment[];
  recordableMembers: RecordableMemberOption[];
}

function PlanFeaturesEditor({
  features,
  onChange,
}: {
  features: string[];
  onChange: (next: string[]) => void;
}) {
  const [customInput, setCustomInput] = useState('');

  const lowerSet = useMemo(
    () => new Set(features.map((f) => f.toLowerCase())),
    [features]
  );

  const togglePreset = (preset: string) => {
    const key = preset.toLowerCase();
    if (lowerSet.has(key)) {
      onChange(features.filter((f) => f.toLowerCase() !== key));
    } else {
      onChange(normalizePlanFeatures([...features, preset]));
    }
  };

  const addCustomFeature = () => {
    const cleaned = customInput.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    onChange(normalizePlanFeatures([...features, cleaned]));
    setCustomInput('');
  };

  const removeFeature = (feature: string) => {
    onChange(features.filter((f) => f !== feature));
  };

  const presetLowerSet = useMemo(
    () => new Set(PRESET_PLAN_ACCESS_FEATURES.map((p) => p.toLowerCase())),
    []
  );
  const customFeatures = features.filter(
    (f) => !presetLowerSet.has(f.toLowerCase())
  );

  return (
    <div className="space-y-3 pt-1" data-testid="plan-features-editor">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#CFD5DB]">
          Included Access Features
        </span>
        <span className="text-[11px] font-mono text-[#7E8790]">
          {features.length} selected
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        {PRESET_PLAN_ACCESS_FEATURES.map((preset) => {
          const checked = lowerSet.has(preset.toLowerCase());
          const testSlug = preset.toLowerCase().replace(/[^a-z0-9]+/g, '-');
          return (
            <label
              key={preset}
              data-testid={`plan-feature-preset-${testSlug}`}
              className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs cursor-pointer transition-colors ${
                checked
                  ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300'
                  : 'bg-[#0B0D0F] border-[#22272B] text-[#9AA3AC] hover:text-[#E5EAE8]'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => togglePreset(preset)}
                className="accent-emerald-500 shrink-0"
              />
              <span className="truncate">{preset}</span>
            </label>
          );
        })}
      </div>

      {/* Custom Feature Input */}
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={customInput}
          onChange={(e) => setCustomInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addCustomFeature();
            }
          }}
          data-testid="plan-custom-feature-input"
          placeholder="Add custom access (e.g., Sauna & Steam)"
          className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs text-[#F5F7F6] placeholder:text-[#636C75]"
        />
        <button
          type="button"
          data-testid="plan-add-custom-feature-btn"
          onClick={addCustomFeature}
          className="min-h-[38px] px-3 rounded-xl bg-[#1A2026] hover:bg-[#242C34] border border-[#2B333B] text-xs font-semibold text-emerald-400 cursor-pointer shrink-0"
        >
          Add
        </button>
      </div>

      {customFeatures.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {customFeatures.map((feat) => (
            <span
              key={feat}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#161B20] border border-[#262D34] text-xs text-[#D6DCE2]"
            >
              <span>{feat}</span>
              <button
                type="button"
                aria-label={`Remove ${feat}`}
                onClick={() => removeFeature(feat)}
                className="text-[#8C949C] hover:text-rose-400 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function GymPlansSection({
  gymId,
  currency,
  permissions,
  onSync,
  syncing = false,
}: {
  gymId: string;
  currency: string;
  permissions: StaffPermission[];
  onSync?: () => Promise<void> | void;
  syncing?: boolean;
}) {
  const canCreate = permissions.includes('membership.create');
  const canEdit = permissions.includes('membership.edit');
  const [plans, setPlans] = useState<MembershipPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [durationType, setDurationType] = useState<PlanDurationType>('MONTHLY');
  const [durationValue, setDurationValue] = useState('1');
  const [priceInr, setPriceInr] = useState('3000');
  const [freezeAllowed, setFreezeAllowed] = useState(true);
  const [maxFreezeDays, setMaxFreezeDays] = useState('15');
  const [features, setFeatures] = useState<string[]>([
    'Weight training area',
    'Cardio equipment',
    'Locker access',
  ]);

  // Edit plan modal state
  const [editingPlan, setEditingPlan] = useState<MembershipPlan | null>(null);
  const [editName, setEditName] = useState('');
  const [editPriceInr, setEditPriceInr] = useState('');
  const [editFreezeAllowed, setEditFreezeAllowed] = useState(false);
  const [editMaxFreezeDays, setEditMaxFreezeDays] = useState('0');
  const [editFeatures, setEditFeatures] = useState<string[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ plans: MembershipPlan[] }>(
        `/api/gym/${gymId}/plans`
      );
      setPlans(res.plans);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load plans.');
    } finally {
      setLoading(false);
    }
  }, [gymId]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/gym/${gymId}/plans`, {
        method: 'POST',
        body: {
          name,
          durationType,
          durationValue: Number(durationValue) || 1,
          priceMinor: Math.round(Number(priceInr) * 100),
          freezeAllowed,
          freezeLimitCount: freezeAllowed ? 2 : 0,
          maxFreezeDays: freezeAllowed ? Number(maxFreezeDays) || 15 : 0,
          features: normalizePlanFeatures(features),
        },
      });
      setShowAdd(false);
      setName('');
      setFeatures(['Weight training area', 'Cardio equipment', 'Locker access']);
      setNotice('Membership plan created.');
      await loadPlans();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create plan.');
    }
  };

  const openEditModal = (plan: MembershipPlan) => {
    setError(null);
    setNotice(null);
    setEditingPlan(plan);
    setEditName(plan.name);
    setEditPriceInr(String(Number((plan.priceMinor / 100).toFixed(2))));
    setEditFreezeAllowed(plan.freezeAllowed);
    setEditMaxFreezeDays(String(plan.maxFreezeDays));
    setEditFeatures([...(plan.features ?? [])]);
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingPlan) return;
    setSavingEdit(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/gym/${gymId}/plans/${editingPlan.id}`, {
        method: 'PATCH',
        body: {
          name: editName,
          priceMinor: Math.round(Number(editPriceInr) * 100),
          freezeAllowed: editFreezeAllowed,
          freezeLimitCount: editFreezeAllowed
            ? Math.max(1, editingPlan.freezeLimitCount || 2)
            : 0,
          maxFreezeDays: editFreezeAllowed ? Number(editMaxFreezeDays) || 0 : 0,
          features: normalizePlanFeatures(editFeatures),
        },
      });
      setEditingPlan(null);
      setNotice(`Updated "${editName}" included access settings.`);
      await loadPlans();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update plan.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSyncPlans = async () => {
    await Promise.all([loadPlans(), onSync?.()]);
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {canCreate && (
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            data-testid="create-plan-btn"
            onClick={() => setShowAdd(true)}
            className="min-h-[42px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Create Plan</span>
          </button>
        </div>
      )}

      {error && (
        <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-4 py-3">
          {error}
        </p>
      )}
      {notice && (
        <p
          data-testid="plan-updated-notice"
          className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-4 py-3"
        >
          {notice}
        </p>
      )}

      {loading && plans.length === 0 ? (
        <p className="py-10 text-center text-sm text-[#848D95]">
          Loading membership plans...
        </p>
      ) : plans.length === 0 ? (
        <p className="py-10 text-center text-sm text-[#848D95] rounded-3xl bg-[#111315] border border-[#22272B]">
          No membership plans configured yet.
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
          {plans.map((plan) => (
            <article
              key={plan.id}
              data-testid={`plan-card-${plan.id}`}
              className="rounded-3xl bg-[#111315] border border-[#22272B] p-5 sm:p-6 flex flex-col justify-between gap-4 min-w-0"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs text-[#7E8790]">
                  <span className="font-mono">{plan.durationType}</span>
                  <div className="flex items-center gap-2">
                    <span className="text-emerald-400 font-semibold">{plan.status}</span>
                    {canEdit && (
                      <button
                        type="button"
                        data-testid={`edit-plan-btn-${plan.id}`}
                        onClick={() => openEditModal(plan)}
                        className="min-h-[30px] px-2.5 rounded-lg bg-[#181C20] hover:bg-[#22282E] border border-[#282F36] text-[11px] font-semibold text-[#E5EAE8] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <h3 className="text-lg font-bold text-[#F5F7F6] break-words">
                    {plan.name}
                  </h3>
                  <p className="text-2xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-2">
                    {formatCurrencyMinor(plan.priceMinor, currency)}
                  </p>
                  <p className="text-xs text-[#848D95] mt-1.5">
                    {plan.taxable ? 'Plus GST' : 'Tax exempt'} · Max discount{' '}
                    {plan.maxDiscountPercent}%
                  </p>
                </div>

                {/* Configured Included Access Preview */}
                <div className="pt-3 border-t border-[#1E2226] space-y-2">
                  <p className="text-[11px] uppercase tracking-wider text-[#7E8790] font-semibold">
                    Included Access ({plan.features?.length ?? 0})
                  </p>
                  {!plan.features || plan.features.length === 0 ? (
                    <p className="text-xs text-[#6E7780]">
                      No access features selected.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {plan.features.map((feat) => (
                        <li
                          key={feat}
                          className="flex items-start gap-2 text-xs text-[#C9D1D7]"
                        >
                          <Check
                            className="w-3.5 h-3.5 text-emerald-400 mt-0.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-[#1E2226] text-xs text-[#9AA3AC] space-y-1">
                <p>
                  Freeze:{' '}
                  {plan.freezeAllowed
                    ? `Up to ${plan.maxFreezeDays}d (${plan.freezeLimitCount}x)`
                    : 'Not permitted'}
                </p>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Create Plan Modal */}
      {showAdd && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create plan"
          data-testid="create-plan-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#F5F7F6]">Create Plan</h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="p-2 text-[#8C949C] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3.5">
              <div>
                <label className="text-xs text-[#A9B2BA]">Plan Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Half-Yearly Performance"
                  className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-[#A9B2BA]">Duration Type</label>
                  <select
                    value={durationType}
                    onChange={(e) =>
                      setDurationType(e.target.value as PlanDurationType)
                    }
                    className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                  >
                    <option value="MONTHLY">Monthly</option>
                    <option value="QUARTERLY">Quarterly</option>
                    <option value="HALF_YEARLY">Half-Yearly</option>
                    <option value="YEARLY">Yearly</option>
                    <option value="CUSTOM_DAYS">Custom Days</option>
                    <option value="TRIAL">Trial</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-[#A9B2BA]">Duration Value</label>
                  <input
                    type="number"
                    min={1}
                    value={durationValue}
                    onChange={(e) => setDurationValue(e.target.value)}
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-[#A9B2BA]">Price ({currency})</label>
                  <input
                    type="number"
                    min={100}
                    required
                    value={priceInr}
                    onChange={(e) => setPriceInr(e.target.value)}
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                  />
                </div>
                <div>
                  <label className="text-xs text-[#A9B2BA]">Max Freeze Days</label>
                  <input
                    type="number"
                    min={0}
                    disabled={!freezeAllowed}
                    value={maxFreezeDays}
                    onChange={(e) => setMaxFreezeDays(e.target.value)}
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-[#CFD5DB] cursor-pointer">
                <input
                  type="checkbox"
                  checked={freezeAllowed}
                  onChange={(e) => setFreezeAllowed(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>Allow membership freeze</span>
              </label>

              <PlanFeaturesEditor features={features} onChange={setFeatures} />

              <button
                type="submit"
                className="w-full min-h-[46px] rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-sm font-bold cursor-pointer"
              >
                Save Plan
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Edit Plan & Included Access Modal */}
      {editingPlan && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit plan"
          data-testid="edit-plan-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-[#F5F7F6]">
                  Edit Plan & Access
                </h2>
                <p className="text-xs text-[#848D95] mt-0.5">
                  Updates apply to member access views without altering historical payment records.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPlan(null)}
                className="p-2 text-[#8C949C] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              <div>
                <label className="text-xs text-[#A9B2BA]">Plan Name</label>
                <input
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-[#A9B2BA]">Price ({currency})</label>
                  <input
                    type="number"
                    min={100}
                    step="0.01"
                    required
                    value={editPriceInr}
                    onChange={(e) => setEditPriceInr(e.target.value)}
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                  />
                </div>
                <div>
                  <label className="text-xs text-[#A9B2BA]">Max Freeze Days</label>
                  <input
                    type="number"
                    min={0}
                    disabled={!editFreezeAllowed}
                    value={editMaxFreezeDays}
                    onChange={(e) => setEditMaxFreezeDays(e.target.value)}
                    className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-[#CFD5DB] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editFreezeAllowed}
                  onChange={(e) => setEditFreezeAllowed(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>Allow membership freeze</span>
              </label>

              <PlanFeaturesEditor
                features={editFeatures}
                onChange={setEditFeatures}
              />

              <button
                type="submit"
                disabled={savingEdit}
                data-testid="save-plan-edit-btn"
                className="w-full min-h-[46px] rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-sm font-bold cursor-pointer"
              >
                {savingEdit ? 'Saving...' : 'Save Plan Changes'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function formatMethodLabel(method: PaymentMethod): string {
  switch (method) {
    case 'BANK_TRANSFER':
      return 'Bank Transfer';
    case 'CASH':
      return 'Cash';
    case 'CARD':
      return 'Card';
    case 'ONLINE':
      return 'Online';
    default:
      return 'UPI';
  }
}

function statusPillClass(status: OwnerPaymentDisplayStatus): string {
  switch (status) {
    case 'PAID':
      return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
    case 'PARTIAL':
    case 'PENDING':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'FAILED':
      return 'bg-rose-500/15 text-rose-400 border-rose-500/30';
  }
}

function statusLabel(status: OwnerPaymentDisplayStatus): string {
  switch (status) {
    case 'PAID':
      return 'Paid';
    case 'PARTIAL':
      return 'Partial';
    case 'PENDING':
      return 'Pending';
    case 'FAILED':
      return 'Failed';
  }
}

export function GymFinancialsSection({
  gymId,
  permissions,
  todayIso: propTodayIso,
  onSync,
  syncing = false,
}: {
  gymId: string;
  permissions: StaffPermission[];
  todayIso?: string;
  onSync?: () => Promise<void> | void;
  syncing?: boolean;
}) {
  const canViewFinancials = permissions.includes('payments.view');
  const canPay = permissions.includes('payments.create');

  const [data, setData] = useState<FinancialsPayload | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Search, Filters & Sort
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<PaymentStatusFilter>('ALL');
  const [dateFilter, setDateFilter] = useState<PaymentDateFilter>('ALL');
  const [customStartIso, setCustomStartIso] = useState('');
  const [customEndIso, setCustomEndIso] = useState('');
  const [sortBy, setSortBy] = useState<PaymentSortOption>('NEWEST');
  const [showDatePopover, setShowDatePopover] = useState(false);
  const [showSortPopover, setShowSortPopover] = useState(false);
  const datePopoverRef = useRef<HTMLDivElement | null>(null);
  const sortPopoverRef = useRef<HTMLDivElement | null>(null);

  // Copy feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Payment Details Modal
  const [selectedPayment, setSelectedPayment] =
    useState<OwnerPaymentViewItem | null>(null);

  // Record Payment Modal
  const [showRecordModal, setShowRecordModal] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');
  const [payAmountInr, setPayAmountInr] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('UPI');
  const [payDate, setPayDate] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payIdempotencyKey, setPayIdempotencyKey] = useState('');
  const [submittingPay, setSubmittingPay] = useState(false);

  const loadData = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      if (canViewFinancials) {
        const payload = await apiFetch<FinancialsPayload>(
          `/api/gym/${gymId}/financials`
        );
        setData(payload);
      } else if (canPay) {
        const scoped = await apiFetch<{
          currency: string;
          timezone: string;
          todayIso: string;
          recordableMembers: RecordableMemberOption[];
        }>(`/api/gym/${gymId}/payments/recordable`);
        setData({
          currency: scoped.currency,
          timezone: scoped.timezone,
          todayIso: scoped.todayIso,
          gym: null,
          summary: {
            collectedThisMonthMinor: 0,
            totalCollectedMinor: 0,
            outstandingDuesMinor: 0,
            paymentsTodayMinor: 0,
            paymentsTodayCount: 0,
          },
          invoices: [],
          payments: [],
          recordableMembers: scoped.recordableMembers,
        });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load payments.');
    } finally {
      setRefreshing(false);
    }
  }, [canPay, canViewFinancials, gymId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!showDatePopover && !showSortPopover) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        showDatePopover &&
        datePopoverRef.current &&
        !datePopoverRef.current.contains(target)
      ) {
        setShowDatePopover(false);
      }
      if (
        showSortPopover &&
        sortPopoverRef.current &&
        !sortPopoverRef.current.contains(target)
      ) {
        setShowSortPopover(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowDatePopover(false);
        setShowSortPopover(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showDatePopover, showSortPopover]);

  const effectiveTodayIso = data?.todayIso ?? propTodayIso ?? '';

  const normalizedPayments = useMemo<OwnerPaymentViewItem[]>(() => {
    if (!data) return [];
    return data.payments.map((p) => ({
      id: p.id,
      receiptNumber: p.receiptNumber,
      invoiceId: p.invoiceId,
      invoiceNumber: p.invoiceNumber,
      memberId: p.memberId,
      memberName: p.memberName,
      memberCode: p.memberCode,
      memberPhone: p.memberPhone,
      amountMinor: p.amountMinor,
      paymentMethod: p.paymentMethod,
      paymentDate: p.paymentDate,
      createdAt: p.createdAt,
      transactionReference: p.transactionReference,
      notes: p.notes ?? '',
      rawStatus: p.status,
      displayStatus: p.displayStatus,
      planName: p.planName,
      membershipStartDate: p.membershipStartDate,
      membershipEndDate: p.membershipEndDate,
      invoiceTotalMinor: p.invoiceTotalMinor,
      previousBalanceMinor: p.previousBalanceMinor,
      remainingBalanceMinor: p.remainingBalanceMinor,
    }));
  }, [data]);

  const visiblePayments = useMemo(
    () =>
      filterAndSortOwnerPayments({
        payments: normalizedPayments,
        search,
        statusFilter,
        dateFilter,
        customStartIso,
        customEndIso,
        sortBy,
        todayIso: effectiveTodayIso,
      }),
    [
      normalizedPayments,
      search,
      statusFilter,
      dateFilter,
      customStartIso,
      customEndIso,
      sortBy,
      effectiveTodayIso,
    ]
  );

  const handleCopy = (value: string, key: string) => {
    if (!value) return;
    void navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1500);
  };

  const openRecordPaymentModal = () => {
    const members = data?.recordableMembers ?? [];
    const defaultMember =
      members.find((m) => m.outstandingMinor > 0) ?? members[0] ?? null;
    const defaultInvoice = defaultMember?.openInvoices[0] ?? null;

    setMemberSearch('');
    setSelectedMemberId(defaultMember?.id ?? '');
    setSelectedInvoiceId(defaultInvoice?.id ?? '');
    setPayAmountInr(
      defaultInvoice
        ? String(Number((defaultInvoice.balanceDueMinor / 100).toFixed(2)))
        : ''
    );
    setPayMethod('UPI');
    setPayDate(effectiveTodayIso);
    setPayRef('');
    setPayNotes('');
    setPayIdempotencyKey(`owner-pay-${gymId}-${Date.now()}`);
    setError(null);
    setShowRecordModal(true);
  };

  const filteredModalMembers = useMemo(() => {
    const members = data?.recordableMembers ?? [];
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members;
    const qDigits = q.replace(/\D/g, '');
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.memberCode.toLowerCase().includes(q) ||
        m.phone.toLowerCase().includes(q) ||
        (qDigits.length >= 3 && m.phone.replace(/\D/g, '').includes(qDigits))
    );
  }, [data?.recordableMembers, memberSearch]);

  const activeModalMember = useMemo(
    () =>
      (data?.recordableMembers ?? []).find((m) => m.id === selectedMemberId) ??
      null,
    [data?.recordableMembers, selectedMemberId]
  );

  const activeModalInvoice = useMemo(() => {
    if (!activeModalMember) return null;
    return (
      activeModalMember.openInvoices.find((inv) => inv.id === selectedInvoiceId) ??
      activeModalMember.openInvoices[0] ??
      null
    );
  }, [activeModalMember, selectedInvoiceId]);

  const handleSelectMemberInModal = (memberId: string) => {
    setSelectedMemberId(memberId);
    const member = (data?.recordableMembers ?? []).find((m) => m.id === memberId);
    const firstInv = member?.openInvoices[0] ?? null;
    setSelectedInvoiceId(firstInv?.id ?? '');
    setPayAmountInr(
      firstInv ? String(Number((firstInv.balanceDueMinor / 100).toFixed(2))) : ''
    );
  };

  const handleRecordPayment = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeModalMember || !activeModalInvoice || submittingPay) return;
    const amountMinor = Math.round(Number(payAmountInr) * 100);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      setError('Enter a valid amount received greater than 0.');
      return;
    }

    setError(null);
    setNotice(null);
    setSubmittingPay(true);
    try {
      await apiFetch(`/api/gym/${gymId}/payments`, {
        method: 'POST',
        body: {
          invoiceId: activeModalInvoice.id,
          memberId: activeModalMember.id,
          amountMinor,
          paymentMethod: payMethod,
          paymentDate: payDate || effectiveTodayIso,
          transactionReference:
            payRef.trim() || `TXN-${Date.now().toString().slice(-5)}`,
          notes: payNotes.trim() || undefined,
          idempotencyKey: payIdempotencyKey,
        },
      });
      setNotice(
        `Recorded ${formatCurrencyMinor(amountMinor, data?.currency ?? 'INR')} payment for ${activeModalMember.name}.`
      );
      setShowRecordModal(false);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Payment failed.');
    } finally {
      setSubmittingPay(false);
    }
  };

  if (!data) {
    return (
      <p className="py-12 text-center text-sm text-[#848D95]">
        {error ?? 'Loading payments...'}
      </p>
    );
  }

  const modalDueMinor = activeModalInvoice?.balanceDueMinor ?? 0;
  const modalReceivedMinor = Math.max(
    0,
    Math.round((Number(payAmountInr) || 0) * 100)
  );
  const modalRemainingMinor = Math.max(0, modalDueMinor - modalReceivedMinor);
  const membersWithDuesCount = data.recordableMembers.filter(
    (m) => m.outstandingMinor > 0
  ).length;

  const handleSyncPayments = async () => {
    await Promise.all([loadData(), onSync?.()]);
  };

  const sortOptions: Array<{ value: PaymentSortOption; label: string }> = [
    { value: 'NEWEST', label: 'Newest first' },
    { value: 'OLDEST', label: 'Oldest first' },
    { value: 'HIGHEST', label: 'Highest amount' },
    { value: 'LOWEST', label: 'Lowest amount' },
  ];

  const activeDateLabel = (() => {
    if (dateFilter === 'TODAY') return 'Today';
    if (dateFilter === 'THIS_WEEK') return 'This Week';
    if (dateFilter === 'THIS_MONTH') return 'This Month';
    if (dateFilter === 'CUSTOM') {
      if (customStartIso && customEndIso && customStartIso === customEndIso) {
        return formatDisplayDate(customStartIso);
      }
      if (customStartIso && customEndIso) {
        return `${formatDisplayDate(customStartIso)} – ${formatDisplayDate(customEndIso)}`;
      }
      if (customStartIso) return `From ${formatDisplayDate(customStartIso)}`;
      if (customEndIso) return `Until ${formatDisplayDate(customEndIso)}`;
    }
    return null;
  })();

  const activeSortLabel =
    sortOptions.find((opt) => opt.value === sortBy)?.label ?? 'Newest first';

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Top Action Row: Record Payment */}
      {canPay && (
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={openRecordPaymentModal}
            data-testid="open-record-payment-btn"
            className="min-h-[42px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <CreditCard className="w-4 h-4" aria-hidden="true" />
            <span>Record Payment</span>
          </button>
        </div>
      )}

      {error && (
        <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-4 py-3">
          {error}
        </p>
      )}
      {notice && (
        <p
          data-testid="payment-recorded-notice"
          className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-4 py-3"
        >
          {notice}
        </p>
      )}

      {/* Simplified 4-Card Financial Summary (Only shown when full payments.view is granted) */}
      {!canViewFinancials && canPay ? (
        <section className="rounded-2xl bg-[#111315] border border-[#22272B] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#F5F7F6]">
                Record Member Payments
              </h2>
              <p className="text-xs text-[#8C949C] mt-0.5">
                Select a member with open dues to record a payment. Full financial reports and refunds remain restricted to the Gym Owner.
              </p>
            </div>
          </div>
          {data.recordableMembers.length === 0 ? (
            <p className="text-xs text-[#7E8790]">
              No active members available for payment recording.
            </p>
          ) : (
            <div className="divide-y divide-[#1A1F24] border border-[#1E2328] rounded-xl overflow-hidden">
              {data.recordableMembers.slice(0, 20).map((m) => (
                <div
                  key={m.id}
                  className="px-4 py-3 flex items-center justify-between gap-3 bg-[#0E1012]"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#F5F7F6] truncate">
                      {m.name}
                    </p>
                    <p className="text-xs font-mono text-[#7E8790] truncate">
                      {m.memberCode} · {m.currentPlanName ?? 'No plan'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`text-xs font-mono font-semibold ${
                        m.outstandingMinor > 0
                          ? 'text-amber-300'
                          : 'text-emerald-400'
                      }`}
                    >
                      {m.outstandingMinor > 0
                        ? `Due ${formatCurrencyMinor(m.outstandingMinor, data.currency)}`
                        : 'Clear'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMemberId(m.id);
                        const firstInv = m.openInvoices[0];
                        setSelectedInvoiceId(firstInv?.id ?? '');
                        setPayAmountInr(
                          firstInv
                            ? (firstInv.balanceDueMinor / 100).toFixed(2)
                            : ''
                        );
                        setPayDate(effectiveTodayIso);
                        setPayIdempotencyKey(`pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
                        setShowRecordModal(true);
                      }}
                      className="min-h-[34px] px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-semibold text-emerald-300 cursor-pointer"
                    >
                      Record
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
      <>
      <section
        aria-label="Payment summary"
        className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3"
      >
        <div className="rounded-2xl bg-[#111315] border border-emerald-500/25 p-3.5 sm:p-4 min-w-0">
          <p className="text-[11px] sm:text-xs font-medium text-[#8C949C]">
            Collected This Month
          </p>
          <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1.5 break-words">
            {formatCurrencyMinor(
              data.summary.collectedThisMonthMinor,
              data.currency
            )}
          </p>
        </div>
        <div className="rounded-2xl bg-[#111315] border border-[#22272B] p-3.5 sm:p-4 min-w-0">
          <p className="text-[11px] sm:text-xs font-medium text-[#8C949C]">
            Total Collected
          </p>
          <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1.5 break-words">
            {formatCurrencyMinor(data.summary.totalCollectedMinor, data.currency)}
          </p>
        </div>
        <div className="rounded-2xl bg-[#111315] border border-[#22272B] p-3.5 sm:p-4 min-w-0">
          <p className="text-[11px] sm:text-xs font-medium text-[#8C949C]">
            Outstanding Dues
          </p>
          <p
            className={`text-lg sm:text-xl font-bold font-mono tabular-nums mt-1.5 break-words ${
              data.summary.outstandingDuesMinor > 0
                ? 'text-rose-400'
                : 'text-[#848D95]'
            }`}
          >
            {formatCurrencyMinor(data.summary.outstandingDuesMinor, data.currency)}
          </p>
          <p className="text-[11px] text-[#7E8790] mt-0.5">
            {membersWithDuesCount === 0
              ? 'All accounts clear'
              : `${membersWithDuesCount} member${
                  membersWithDuesCount === 1 ? '' : 's'
                } with dues`}
          </p>
        </div>
        <div className="rounded-2xl bg-[#111315] border border-[#22272B] p-3.5 sm:p-4 min-w-0">
          <p className="text-[11px] sm:text-xs font-medium text-[#8C949C]">
            Payments Today
          </p>
          <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1.5 break-words">
            {formatCurrencyMinor(data.summary.paymentsTodayMinor, data.currency)}
          </p>
          <p className="text-[11px] text-[#7E8790] mt-0.5">
            {data.summary.paymentsTodayCount} transaction
            {data.summary.paymentsTodayCount === 1 ? '' : 's'} today
          </p>
        </div>
      </section>

      {/* Search + Compact Calendar Icon + Compact Sort Icon */}
      <section className="space-y-3">
        <div className="flex flex-row items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-[#737C85] absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="payments-search-input"
              placeholder="Search member, ID, receipt..."
              className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl bg-[#111315] border border-[#22272B] text-sm text-[#F5F7F6] placeholder:text-[#636C75] focus:outline-none focus:border-emerald-500"
            />
          </div>

          {/* Compact Calendar Date Filter Popover */}
          <div ref={datePopoverRef} className="relative shrink-0">
            <button
              type="button"
              data-testid="payments-calendar-btn"
              aria-label={
                activeDateLabel
                  ? `Filter payments by date (${activeDateLabel})`
                  : 'Filter payments by date'
              }
              aria-expanded={showDatePopover}
              title={activeDateLabel ? `Date: ${activeDateLabel}` : 'Filter by date'}
              onClick={() => {
                setShowSortPopover(false);
                setShowDatePopover((prev) => !prev);
              }}
              className={`relative min-h-[42px] w-[42px] rounded-xl border inline-flex items-center justify-center cursor-pointer transition-colors ${
                dateFilter !== 'ALL' || showDatePopover
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                  : 'bg-[#111315] hover:bg-[#181C20] border-[#22272B] text-[#D6DCE2]'
              }`}
            >
              <Calendar className="w-4 h-4" aria-hidden="true" />
              {dateFilter !== 'ALL' && (
                <span
                  aria-hidden="true"
                  className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-emerald-400"
                />
              )}
            </button>

            {showDatePopover && (
              <div
                data-testid="payments-date-popover"
                className="absolute right-0 mt-2 w-72 sm:w-80 rounded-2xl bg-[#13171B] border border-[#262D34] shadow-xl p-3.5 z-30 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#F5F7F6]">
                    Filter by Date
                  </p>
                  {dateFilter !== 'ALL' && (
                    <button
                      type="button"
                      data-testid="payments-date-clear-btn"
                      onClick={() => {
                        setDateFilter('ALL');
                        setCustomStartIso('');
                        setCustomEndIso('');
                      }}
                      className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['ALL', 'All Dates'],
                      ['TODAY', 'Today'],
                      ['THIS_WEEK', 'This Week'],
                      ['THIS_MONTH', 'This Month'],
                    ] as Array<[PaymentDateFilter, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      data-testid={`payments-date-preset-${val.toLowerCase()}`}
                      onClick={() => {
                        setDateFilter(val);
                        if (val !== 'CUSTOM') {
                          setCustomStartIso('');
                          setCustomEndIso('');
                          setShowDatePopover(false);
                        }
                      }}
                      className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        dateFilter === val
                          ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                          : 'bg-[#0C0F12] border-[#222830] text-[#CFD5DB] hover:bg-[#191F26]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="pt-2 border-t border-[#222830] space-y-2.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="payments-specific-date"
                      className="text-[11px] font-medium text-[#8C949C]"
                    >
                      Specific Date
                    </label>
                    <input
                      id="payments-specific-date"
                      type="date"
                      data-testid="payments-specific-date-input"
                      value={
                        dateFilter === 'CUSTOM' &&
                        customStartIso &&
                        customStartIso === customEndIso
                          ? customStartIso
                          : ''
                      }
                      max={effectiveTodayIso || undefined}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val) {
                          setDateFilter('CUSTOM');
                          setCustomStartIso(val);
                          setCustomEndIso(val);
                          setShowDatePopover(false);
                        }
                      }}
                      className="w-full min-h-[36px] px-2.5 rounded-lg bg-[#0B0D0F] border border-[#242A2F] font-mono text-xs text-[#F5F7F6] [color-scheme:dark]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 text-[11px] text-[#8C949C]">
                      <span>From</span>
                      <input
                        type="date"
                        data-testid="payments-range-from-input"
                        value={customStartIso}
                        max={effectiveTodayIso || undefined}
                        onChange={(e) => {
                          setDateFilter('CUSTOM');
                          setCustomStartIso(e.target.value);
                        }}
                        className="w-full min-h-[36px] px-2 rounded-lg bg-[#0B0D0F] border border-[#242A2F] font-mono text-[11px] text-[#F5F7F6] [color-scheme:dark]"
                      />
                    </label>
                    <label className="space-y-1 text-[11px] text-[#8C949C]">
                      <span>To</span>
                      <input
                        type="date"
                        data-testid="payments-range-to-input"
                        value={customEndIso}
                        max={effectiveTodayIso || undefined}
                        onChange={(e) => {
                          setDateFilter('CUSTOM');
                          setCustomEndIso(e.target.value);
                        }}
                        className="w-full min-h-[36px] px-2 rounded-lg bg-[#0B0D0F] border border-[#242A2F] font-mono text-[11px] text-[#F5F7F6] [color-scheme:dark]"
                      />
                    </label>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Compact Sort Icon Popover */}
          <div ref={sortPopoverRef} className="relative shrink-0">
            <button
              type="button"
              data-testid="payments-sort-btn"
              aria-label={`Sort payments (${activeSortLabel})`}
              aria-haspopup="menu"
              aria-expanded={showSortPopover}
              title={`Sort: ${activeSortLabel}`}
              onClick={() => {
                setShowDatePopover(false);
                setShowSortPopover((prev) => !prev);
              }}
              className={`relative min-h-[42px] w-[42px] rounded-xl border inline-flex items-center justify-center cursor-pointer transition-colors ${
                sortBy !== 'NEWEST' || showSortPopover
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                  : 'bg-[#111315] hover:bg-[#181C20] border-[#22272B] text-[#D6DCE2]'
              }`}
            >
              <ArrowUpDown className="w-4 h-4" aria-hidden="true" />
              {sortBy !== 'NEWEST' && (
                <span
                  aria-hidden="true"
                  className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-emerald-400"
                />
              )}
            </button>

            {showSortPopover && (
              <div
                role="menu"
                aria-label="Sort payments"
                data-testid="payments-sort-popover"
                className="absolute right-0 mt-2 w-44 rounded-2xl bg-[#13171B] border border-[#262D34] shadow-xl p-1.5 z-30"
              >
                {sortOptions.map((opt) => {
                  const selected = sortBy === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      data-testid={`payments-sort-option-${opt.value.toLowerCase()}`}
                      onClick={() => {
                        setSortBy(opt.value);
                        setShowSortPopover(false);
                      }}
                      className={`w-full min-h-[38px] px-3 rounded-xl text-left text-xs font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        selected
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'text-[#D6DCE2] hover:bg-[#1B2127]'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {selected && (
                        <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Payment Status Filters + Active Date/Sort Chips */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['ALL', 'All Payments'],
                ['PAID', 'Paid'],
                ['PENDING', 'Pending'],
                ['FAILED', 'Failed'],
              ] as Array<[PaymentStatusFilter, string]>
            ).map(([value, label]) => {
              const active = statusFilter === value;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setStatusFilter(value)}
                  data-testid={`payment-status-filter-${value.toLowerCase()}`}
                  className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35'
                      : 'bg-[#111315] text-[#9AA3AC] border-[#22272B] hover:text-[#E5EAE8]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {(activeDateLabel || sortBy !== 'NEWEST') && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {activeDateLabel && (
                <span
                  data-testid="payments-active-date-chip"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 font-medium"
                >
                  <Calendar className="w-3 h-3" aria-hidden="true" />
                  <span>{activeDateLabel}</span>
                  <button
                    type="button"
                    aria-label="Clear payment date filter"
                    onClick={() => {
                      setDateFilter('ALL');
                      setCustomStartIso('');
                      setCustomEndIso('');
                    }}
                    className="hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
              {sortBy !== 'NEWEST' && (
                <span
                  data-testid="payments-active-sort-chip"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#161B20] border border-[#262D34] text-[#CFD5DB] font-medium"
                >
                  <span>{activeSortLabel}</span>
                  <button
                    type="button"
                    aria-label="Reset payment sort order"
                    onClick={() => setSortBy('NEWEST')}
                    className="hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Simplified Payment List (Mobile Cards + Desktop Table) */}
      <section className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-[#1E2226] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            <h2 className="text-base font-semibold text-[#F5F7F6]">Payments</h2>
          </div>
          <span className="text-xs font-mono text-[#7E8790]">
            {visiblePayments.length} of {normalizedPayments.length}
          </span>
        </div>

        {/* Mobile Cards (< md) */}
        <div className="md:hidden divide-y divide-[#1A1E22]">
          {visiblePayments.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-[#848D95]">
              No payments match your search or filters.
            </p>
          ) : (
            visiblePayments.map((pay) => {
              const refValue = pay.receiptNumber || pay.transactionReference;
              return (
                <div
                  key={pay.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedPayment(pay)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedPayment(pay);
                    }
                  }}
                  data-testid={`payment-row-${pay.id}`}
                  className="p-4 space-y-2.5 hover:bg-[#15191D] cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#F5F7F6] truncate">
                        {pay.memberName}
                      </p>
                      <p className="text-xs font-mono text-[#7E8790] truncate">
                        {pay.memberCode}
                        {pay.memberPhone ? ` · ${pay.memberPhone}` : ''}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-base font-bold font-mono tabular-nums text-[#F5F7F6]">
                        {formatCurrencyMinor(pay.amountMinor, data.currency)}
                      </p>
                      <span
                        className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${statusPillClass(
                          pay.displayStatus
                        )}`}
                      >
                        {statusLabel(pay.displayStatus)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-[#8C949C]">
                    <span className="font-mono">
                      {formatDisplayDate(pay.paymentDate)} ·{' '}
                      {formatMethodLabel(pay.paymentMethod)}
                    </span>
                    {refValue && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopy(refValue, `mob-${pay.id}`);
                        }}
                        className="inline-flex items-center gap-1 font-mono text-[11px] text-[#9AA3AC] hover:text-emerald-400 cursor-pointer"
                      >
                        <span>{refValue}</span>
                        {copiedKey === `mob-${pay.id}` ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Compact Table (md+) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#1E2226] text-[11px] uppercase tracking-wider text-[#7E8790]">
                <th className="py-3 px-5 font-medium">Member</th>
                <th className="py-3 px-4 font-medium">Amount</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Date & Method</th>
                <th className="py-3 px-5 font-medium">Receipt / Ref ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A1E22]">
              {visiblePayments.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-[#848D95]">
                    No payments match your search or filters.
                  </td>
                </tr>
              ) : (
                visiblePayments.map((pay) => {
                  const refValue = pay.receiptNumber || pay.transactionReference;
                  return (
                    <tr
                      key={pay.id}
                      onClick={() => setSelectedPayment(pay)}
                      data-testid={`payment-table-row-${pay.id}`}
                      className="hover:bg-[#15191D] cursor-pointer"
                    >
                      <td className="py-3.5 px-5">
                        <p className="font-semibold text-[#F5F7F6]">
                          {pay.memberName}
                        </p>
                        <p className="text-xs font-mono text-[#7E8790]">
                          {pay.memberCode}
                          {pay.memberPhone ? ` · ${pay.memberPhone}` : ''}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 font-mono font-bold tabular-nums text-[#F5F7F6]">
                        {formatCurrencyMinor(pay.amountMinor, data.currency)}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusPillClass(
                            pay.displayStatus
                          )}`}
                        >
                          {statusLabel(pay.displayStatus)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="text-xs font-mono text-[#E5EAE8]">
                          {formatDisplayDate(pay.paymentDate)}
                        </p>
                        <p className="text-[11px] text-[#7E8790]">
                          {formatMethodLabel(pay.paymentMethod)}
                        </p>
                      </td>
                      <td className="py-3.5 px-5">
                        <div className="inline-flex items-center gap-2">
                          <span className="text-xs font-mono text-[#CFD5DB]">
                            {refValue || '—'}
                          </span>
                          {refValue && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCopy(refValue, `desk-${pay.id}`);
                              }}
                              aria-label={`Copy ${refValue}`}
                              className="p-1 rounded-md text-[#7E8790] hover:text-emerald-400 hover:bg-[#1C2228] cursor-pointer"
                            >
                              {copiedKey === `desk-${pay.id}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Payment Details Modal */}
      {selectedPayment && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Payment details"
          data-testid="payment-details-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-[#F5F7F6]">
                    Payment Details
                  </h2>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusPillClass(
                      selectedPayment.displayStatus
                    )}`}
                  >
                    {statusLabel(selectedPayment.displayStatus)}
                  </span>
                </div>
                <p className="text-2xl font-bold font-mono tabular-nums text-emerald-400 mt-1.5">
                  {formatCurrencyMinor(selectedPayment.amountMinor, data.currency)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPayment(null)}
                aria-label="Close payment details"
                className="p-2 text-[#8C949C] hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-[#0D1013] border border-[#22272B] divide-y divide-[#1A1E22] text-xs">
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="text-[#7E8790]">Member</span>
                <span className="font-semibold text-[#F5F7F6] text-right">
                  {selectedPayment.memberName}{' '}
                  <span className="font-mono text-[#8C949C]">
                    ({selectedPayment.memberCode})
                  </span>
                </span>
              </div>
              {selectedPayment.memberPhone && (
                <div className="px-4 py-3 flex items-center justify-between gap-3">
                  <span className="text-[#7E8790]">Phone</span>
                  <span className="font-mono text-[#E5EAE8]">
                    {selectedPayment.memberPhone}
                  </span>
                </div>
              )}
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="text-[#7E8790]">Payment Date & Time</span>
                <span className="font-mono text-[#E5EAE8] text-right">
                  {formatDisplayDateTime(
                    selectedPayment.createdAt || selectedPayment.paymentDate,
                    data.timezone
                  )}
                </span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="text-[#7E8790]">Payment Method</span>
                <span className="text-[#E5EAE8] font-medium">
                  {formatMethodLabel(selectedPayment.paymentMethod)}
                </span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="text-[#7E8790]">Receipt Number</span>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(selectedPayment.receiptNumber, 'detail-receipt')
                  }
                  className="inline-flex items-center gap-1.5 font-mono text-[#F5F7F6] hover:text-emerald-400 cursor-pointer"
                >
                  <span>{selectedPayment.receiptNumber || '—'}</span>
                  {selectedPayment.receiptNumber &&
                    (copiedKey === 'detail-receipt' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[#7E8790]" />
                    ))}
                </button>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="text-[#7E8790]">Transaction / Ref ID</span>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(selectedPayment.transactionReference, 'detail-ref')
                  }
                  className="inline-flex items-center gap-1.5 font-mono text-[#E5EAE8] hover:text-emerald-400 cursor-pointer"
                >
                  <span>{selectedPayment.transactionReference || '—'}</span>
                  {selectedPayment.transactionReference &&
                    (copiedKey === 'detail-ref' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[#7E8790]" />
                    ))}
                </button>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="text-[#7E8790]">Related Plan</span>
                <span className="text-[#E5EAE8] text-right">
                  {selectedPayment.planName ?? 'Membership'}
                </span>
              </div>
              {selectedPayment.membershipStartDate &&
                selectedPayment.membershipEndDate && (
                  <div className="px-4 py-3 flex items-center justify-between gap-3">
                    <span className="text-[#7E8790]">Membership Period</span>
                    <span className="font-mono text-[#E5EAE8] text-right">
                      {formatDisplayDate(selectedPayment.membershipStartDate)} →{' '}
                      {formatDisplayDate(selectedPayment.membershipEndDate)}
                    </span>
                  </div>
                )}
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="text-[#7E8790]">Previous Balance</span>
                <span className="font-mono text-[#E5EAE8]">
                  {formatCurrencyMinor(
                    selectedPayment.previousBalanceMinor,
                    data.currency
                  )}
                </span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="text-[#7E8790]">Remaining Balance</span>
                <span
                  className={`font-mono font-semibold ${
                    selectedPayment.remainingBalanceMinor > 0
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                  }`}
                >
                  {formatCurrencyMinor(
                    selectedPayment.remainingBalanceMinor,
                    data.currency
                  )}
                </span>
              </div>
              {selectedPayment.notes && (
                <div className="px-4 py-3 space-y-1">
                  <p className="text-[#7E8790]">Notes</p>
                  <p className="text-[#E5EAE8]">{selectedPayment.notes}</p>
                </div>
              )}
            </div>

            {/* Download & Share Invoice PDF Actions (Strictly Read-Only) */}
            {(() => {
              const linkedInvoice = (data.invoices ?? []).find(
                (i) => i.invoiceNumber === selectedPayment.invoiceNumber
              );
              const buildPayload = (): InvoicePdfPayload => {
                if (linkedInvoice) {
                  return {
                    gymName: data.gym?.name ?? 'GymFlow Club',
                    gymAddress: data.gym?.address,
                    gymPhone: data.gym?.phone,
                    gymEmail: data.gym?.email,
                    invoiceNumber: linkedInvoice.invoiceNumber,
                    invoiceDate: linkedInvoice.invoiceDate,
                    dueDate: linkedInvoice.dueDate,
                    paidDate: linkedInvoice.paidDate ?? selectedPayment.paymentDate,
                    status: linkedInvoice.status,
                    memberName: linkedInvoice.memberName,
                    memberCode: linkedInvoice.memberCode,
                    memberPhone: linkedInvoice.memberPhone,
                    memberEmail: linkedInvoice.memberEmail,
                    planName: linkedInvoice.planName ?? selectedPayment.planName,
                    currency: data.currency,
                    items: linkedInvoice.items,
                    subtotalMinor: linkedInvoice.subtotalMinor,
                    discountMinor: linkedInvoice.discountMinor,
                    taxRatePercent: linkedInvoice.taxRatePercent,
                    taxMinor: linkedInvoice.taxMinor,
                    totalMinor: linkedInvoice.totalMinor,
                    amountPaidMinor: linkedInvoice.amountPaidMinor,
                    balanceDueMinor: linkedInvoice.balanceDueMinor,
                    payments: linkedInvoice.linkedPayments,
                  };
                }
                return {
                  gymName: data.gym?.name ?? 'GymFlow Club',
                  gymAddress: data.gym?.address,
                  gymPhone: data.gym?.phone,
                  gymEmail: data.gym?.email,
                  invoiceNumber:
                    selectedPayment.invoiceNumber || selectedPayment.receiptNumber,
                  invoiceDate: selectedPayment.paymentDate,
                  dueDate: selectedPayment.paymentDate,
                  paidDate: selectedPayment.paymentDate,
                  status: selectedPayment.displayStatus,
                  memberName: selectedPayment.memberName,
                  memberCode: selectedPayment.memberCode,
                  memberPhone: selectedPayment.memberPhone,
                  planName: selectedPayment.planName,
                  currency: data.currency,
                  items: [
                    {
                      description: selectedPayment.planName ?? 'Membership Payment',
                      quantity: 1,
                      unitPriceMinor: selectedPayment.amountMinor,
                      totalMinor: selectedPayment.amountMinor,
                    },
                  ],
                  subtotalMinor: selectedPayment.amountMinor,
                  discountMinor: 0,
                  taxMinor: 0,
                  totalMinor: selectedPayment.amountMinor,
                  amountPaidMinor: selectedPayment.amountMinor,
                  balanceDueMinor: selectedPayment.remainingBalanceMinor,
                  payments: [
                    {
                      receiptNumber: selectedPayment.receiptNumber,
                      paymentDate: selectedPayment.paymentDate,
                      paymentMethod: selectedPayment.paymentMethod,
                      amountMinor: selectedPayment.amountMinor,
                      transactionReference: selectedPayment.transactionReference,
                      status: selectedPayment.displayStatus,
                    },
                  ],
                };
              };
              return (
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    data-testid="owner-download-invoice-pdf-btn"
                    onClick={() => {
                      const { filename } = downloadInvoicePdf(buildPayload());
                      setNotice(`Downloaded ${filename}`);
                    }}
                    className="min-h-[42px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Download Invoice</span>
                  </button>
                  <button
                    type="button"
                    data-testid="owner-share-invoice-pdf-btn"
                    onClick={() => {
                      void shareInvoicePdf(buildPayload()).then((res) => {
                        if (res.method === 'shared') {
                          setNotice(`Shared ${res.filename}`);
                        } else if (res.method === 'downloaded') {
                          setNotice(`Saved ${res.filename} to share`);
                        }
                      });
                    }}
                    className="min-h-[42px] px-3.5 rounded-xl bg-[#181C20] hover:bg-[#22282E] border border-[#282F36] text-xs font-semibold text-[#E5EAE8] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5 text-[#9AA3AC]" aria-hidden="true" />
                    <span>Share Invoice</span>
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      )}
      </>
      )}

      {/* Clear Record Payment Modal */}
      {showRecordModal && canPay && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Record payment"
          data-testid="record-payment-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-[#F5F7F6]">Record Payment</h2>
              <button
                type="button"
                onClick={() => setShowRecordModal(false)}
                disabled={submittingPay}
                aria-label="Close record payment modal"
                className="p-2 text-[#8C949C] hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleRecordPayment} className="space-y-3.5">
              <div>
                <label className="text-xs text-[#A9B2BA]">Find Member</label>
                <input
                  type="search"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Filter by member name, ID, or phone..."
                  className="w-full min-h-[40px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs text-[#F5F7F6] placeholder:text-[#636C75]"
                />
              </div>

              <div>
                <label className="text-xs text-[#A9B2BA]">Select Member</label>
                <select
                  required
                  value={selectedMemberId}
                  onChange={(e) => handleSelectMemberInModal(e.target.value)}
                  data-testid="record-payment-member-select"
                  className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                >
                  <option value="">Choose a member...</option>
                  {filteredModalMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.memberCode}) —{' '}
                      {m.outstandingMinor > 0
                        ? `Due ${formatCurrencyMinor(m.outstandingMinor, data.currency)}`
                        : 'No balance due'}
                    </option>
                  ))}
                </select>
              </div>

              {activeModalMember && (
                <div className="rounded-2xl bg-[#0D1013] border border-[#22272B] p-3.5 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#7E8790]">Current Plan</span>
                    <span className="text-[#E5EAE8] font-medium">
                      {activeModalMember.currentPlanName ?? 'No active plan'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#7E8790]">Outstanding Balance</span>
                    <span
                      className={`font-mono font-semibold ${
                        activeModalMember.outstandingMinor > 0
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {formatCurrencyMinor(
                        activeModalMember.outstandingMinor,
                        data.currency
                      )}
                    </span>
                  </div>
                </div>
              )}

              {activeModalMember && activeModalMember.openInvoices.length === 0 ? (
                <p className="text-xs text-[#9AA3AC] bg-[#161A1E] border border-[#242A30] rounded-xl px-3.5 py-3">
                  This member has no open balance due. To charge a new membership
                  period, renew their plan from the Members tab.
                </p>
              ) : (
                <>
                  {activeModalMember && activeModalMember.openInvoices.length > 1 && (
                    <div>
                      <label className="text-xs text-[#A9B2BA]">Open Invoice</label>
                      <select
                        value={activeModalInvoice?.id ?? ''}
                        onChange={(e) => {
                          const invId = e.target.value;
                          setSelectedInvoiceId(invId);
                          const inv = activeModalMember.openInvoices.find(
                            (i) => i.id === invId
                          );
                          if (inv) {
                            setPayAmountInr(
                              String(Number((inv.balanceDueMinor / 100).toFixed(2)))
                            );
                          }
                        }}
                        className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                      >
                        {activeModalMember.openInvoices.map((inv) => (
                          <option key={inv.id} value={inv.id}>
                            {inv.invoiceNumber} — Due{' '}
                            {formatCurrencyMinor(inv.balanceDueMinor, data.currency)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-[#A9B2BA]">
                        Amount Received ({data.currency})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        max={Number((modalDueMinor / 100).toFixed(2))}
                        required
                        value={payAmountInr}
                        onChange={(e) => setPayAmountInr(e.target.value)}
                        data-testid="record-payment-amount-input"
                        className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-[#A9B2BA]">Payment Method</label>
                      <select
                        value={payMethod}
                        onChange={(e) =>
                          setPayMethod(e.target.value as PaymentMethod)
                        }
                        data-testid="record-payment-method-select"
                        className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                      >
                        <option value="UPI">UPI</option>
                        <option value="CASH">Cash</option>
                        <option value="CARD">Card</option>
                        <option value="BANK_TRANSFER">Bank Transfer</option>
                        <option value="ONLINE">Online</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-[#A9B2BA]">Payment Date</label>
                      <input
                        type="date"
                        required
                        max={effectiveTodayIso}
                        value={payDate}
                        onChange={(e) => setPayDate(e.target.value)}
                        data-testid="record-payment-date-input"
                        className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6] [color-scheme:dark]"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-[#A9B2BA]">
                        Transaction / Ref ID (Optional)
                      </label>
                      <input
                        value={payRef}
                        onChange={(e) => setPayRef(e.target.value)}
                        placeholder="UPI-8821"
                        data-testid="record-payment-ref-input"
                        className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs text-[#A9B2BA]">
                      Notes (Optional)
                    </label>
                    <input
                      value={payNotes}
                      onChange={(e) => setPayNotes(e.target.value)}
                      placeholder="Front desk cash / UPI collection"
                      data-testid="record-payment-notes-input"
                      className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                    />
                  </div>

                  {/* Live Amount Due vs Amount Received vs Remaining Balance */}
                  <div className="rounded-2xl bg-[#0D1013] border border-[#22272B] p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[#7E8790]">Amount Due</span>
                      <span className="font-mono font-semibold text-[#F5F7F6]">
                        {formatCurrencyMinor(modalDueMinor, data.currency)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#7E8790]">Amount Received</span>
                      <span className="font-mono font-semibold text-emerald-400">
                        {formatCurrencyMinor(modalReceivedMinor, data.currency)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-1.5 border-t border-[#1A1E22]">
                      <span className="text-[#A9B2BA] font-medium">
                        Remaining Balance
                      </span>
                      <span
                        className={`font-mono font-semibold ${
                          modalRemainingMinor > 0
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                        }`}
                      >
                        {formatCurrencyMinor(modalRemainingMinor, data.currency)}
                      </span>
                    </div>
                  </div>

                  {modalReceivedMinor > 0 && modalReceivedMinor < modalDueMinor && (
                    <p
                      data-testid="partial-payment-notice"
                      className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-2"
                    >
                      Partial payment: status will be marked Partial until the remaining{' '}
                      {formatCurrencyMinor(modalRemainingMinor, data.currency)} is paid.
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={
                      submittingPay ||
                      !activeModalInvoice ||
                      modalReceivedMinor <= 0 ||
                      modalReceivedMinor > modalDueMinor
                    }
                    data-testid="submit-record-payment-btn"
                    className="w-full min-h-[46px] rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04140A] text-sm font-bold cursor-pointer"
                  >
                    {submittingPay ? 'Recording...' : 'Confirm Payment'}
                  </button>
                </>
              )}
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
