import { useEffect, useState, type FormEvent } from 'react';
import {
  Building2,
  CheckCircle2,
  MapPin,
  Plus,
  X,
} from 'lucide-react';
import type {
  AuthSessionUser,
  BillingInterval,
  OwnedGymSummary,
  SaaSPlanDefinition,
} from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import {
  formatGymCityState,
  formatGymHeaderAddress,
} from '../../utils/gymOwnerWorkspace';

interface OwnerAddGymCardProps {
  activeGymId: string;
  ownedGyms: OwnedGymSummary[];
  onSessionUpdated?: (user: AuthSessionUser) => void;
}

export function OwnerAddGymCard({
  activeGymId,
  ownedGyms,
  onSessionUpdated,
}: OwnerAddGymCardProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [plans, setPlans] = useState<SaaSPlanDefinition[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(false);

  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [country, setCountry] = useState('India');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [planId, setPlanId] = useState('plan-growth');
  const [billingInterval, setBillingInterval] =
    useState<BillingInterval>('MONTHLY');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createdNotice, setCreatedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!modalOpen || plans.length > 0) return;
    let cancelled = false;
    setLoadingPlans(true);
    void apiFetch<{ availablePlans?: SaaSPlanDefinition[] }>(
      `/api/gym/${activeGymId}/subscription`
    )
      .then((res) => {
        if (cancelled) return;
        const selectable = (res.availablePlans ?? []).filter(
          (p) => p.isActive && !p.isCustomEnterprise
        );
        setPlans(selectable);
        if (
          selectable.length > 0 &&
          !selectable.some((p) => p.id === planId)
        ) {
          setPlanId(selectable[0].id);
        }
      })
      .catch(() => {
        // Fallback handled gracefully on submit via server authoritative plan lookup
      })
      .finally(() => {
        if (!cancelled) setLoadingPlans(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeGymId, modalOpen, planId, plans.length]);

  const resetForm = () => {
    setName('');
    setCity('');
    setStateName('');
    setCountry('India');
    setAddress('');
    setPhone('');
    setBillingInterval('MONTHLY');
    setFieldErrors({});
    setSubmitError(null);
  };

  const handleCreateGym = async (e: FormEvent) => {
    e.preventDefault();
    if (creating) return;

    const errs: Record<string, string> = {};
    if (name.trim().length < 2) {
      errs.name = 'Gym name must be at least 2 characters.';
    }
    if (!city.trim()) {
      errs.city = 'City is required.';
    }
    if (!stateName.trim()) {
      errs.state = 'State is required.';
    }
    if (!address.trim()) {
      errs.address = 'Street address or locality is required.';
    }
    if (phone.trim()) {
      const digits = phone.replace(/[\s()-]/g, '').replace(/^\+?91/, '');
      if (!/^[6-9]\d{9}$/.test(digits)) {
        errs.phone = 'Enter a valid 10-digit Indian mobile number.';
      }
    }

    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    setCreating(true);
    setFieldErrors({});
    setSubmitError(null);
    setCreatedNotice(null);
    try {
      const res = await apiFetch<{
        gym: { id: string; name: string };
        user: AuthSessionUser;
      }>('/api/owner/gyms', {
        method: 'POST',
        body: {
          name: name.trim(),
          city: city.trim(),
          state: stateName.trim(),
          country: country.trim() || 'India',
          address: address.trim(),
          phone: phone.trim() || undefined,
          planId,
          billingInterval,
          switchToNew: false,
        },
      });
      if (res.user) {
        onSessionUpdated?.(res.user);
      }
      setCreatedNotice(
        `Added "${res.gym.name}" (${res.gym.id}) to your account. Your current active gym was not changed — switch anytime from the gym selector at the top.`
      );
      resetForm();
      setModalOpen(false);
    } catch (err) {
      setSubmitError(
        err instanceof ApiError ? err.message : 'Unable to create gym.'
      );
    } finally {
      setCreating(false);
    }
  };

  const selectedPlan = plans.find((p) => p.id === planId) ?? null;

  return (
    <section
      data-testid="settings-gyms-section"
      className="rounded-3xl bg-[#111315] border border-[#22272B] p-4 sm:p-6 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#F5F7F6]">
              Your Gyms ({ownedGyms.length})
            </h2>
            <p className="text-xs text-[#848D95] mt-0.5">
              Create additional independent gyms under your owner login. Multiple
              gyms may share the same name and maintain separate members,
              subscriptions, and billing.
            </p>
          </div>
        </div>

        <button
          type="button"
          data-testid="settings-add-gym-btn"
          onClick={() => {
            setCreatedNotice(null);
            setSubmitError(null);
            setFieldErrors({});
            setModalOpen(true);
          }}
          className="self-start sm:self-auto min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Add New Gym</span>
        </button>
      </div>

      {createdNotice && (
        <div
          data-testid="settings-gym-created-notice"
          className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 text-xs text-emerald-300 flex items-start gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{createdNotice}</span>
        </div>
      )}

      {ownedGyms.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {ownedGyms.map((g) => {
            const isActive = g.id === activeGymId;
            const cityState = formatGymCityState(g);
            const displayLoc = formatGymHeaderAddress(g);
            return (
              <div
                key={g.id}
                className={`rounded-2xl p-3.5 border flex items-start justify-between gap-3 ${
                  isActive
                    ? 'bg-emerald-500/8 border-emerald-500/35'
                    : 'bg-[#0C0F12] border-[#1E2328]'
                }`}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="text-sm font-semibold text-[#F5F7F6] truncate">
                      {g.name}
                    </p>
                    {isActive && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-[10px] font-mono font-bold text-emerald-400">
                        ACTIVE
                      </span>
                    )}
                    {g.status === 'TRIAL' && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-[10px] font-mono font-bold text-amber-300">
                        TRIAL
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#9AA4AE] flex items-center gap-1 truncate">
                    <MapPin className="w-3 h-3 shrink-0 text-[#6D7680]" />
                    <span className="truncate">{displayLoc}</span>
                  </p>
                  {cityState && (
                    <p className="text-[11px] text-[#727C86] truncate">
                      {cityState}
                    </p>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <p className="text-[11px] font-medium text-[#CFD5DB]">
                    {g.planName}
                  </p>
                  <p className="text-[10px] font-mono text-[#6E7781]">
                    {g.id}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-add-gym-title"
          data-testid="settings-add-gym-modal"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="w-full max-w-lg rounded-2xl bg-[#111315] border border-[#242B33] p-5 space-y-4 my-auto">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3
                  id="settings-add-gym-title"
                  className="text-base font-bold text-[#F5F7F6]"
                >
                  Add New Gym
                </h3>
                <p className="text-xs text-[#8C949C] mt-0.5">
                  Starts an independent 7-day trial under your existing owner
                  account. Your current active gym stays unchanged.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-[#8C949C] hover:text-[#F5F7F6] hover:bg-[#1C2127] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {submitError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
                {submitError}
              </div>
            )}

            <form onSubmit={handleCreateGym} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#CFD5DB] mb-1">
                  Gym Name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Meridian Fitness"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
                {fieldErrors.name && (
                  <p className="mt-1 text-[11px] text-rose-300">
                    {fieldErrors.name}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#CFD5DB] mb-1">
                    City *
                  </label>
                  <input
                    type="text"
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="e.g. Bengaluru"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                  />
                  {fieldErrors.city && (
                    <p className="mt-1 text-[11px] text-rose-300">
                      {fieldErrors.city}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#CFD5DB] mb-1">
                    State *
                  </label>
                  <input
                    type="text"
                    required
                    value={stateName}
                    onChange={(e) => setStateName(e.target.value)}
                    placeholder="e.g. Karnataka"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                  />
                  {fieldErrors.state && (
                    <p className="mt-1 text-[11px] text-rose-300">
                      {fieldErrors.state}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#CFD5DB] mb-1">
                    Street Address / Locality *
                  </label>
                  <input
                    type="text"
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="e.g. Indiranagar 100ft Rd"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                  />
                  {fieldErrors.address && (
                    <p className="mt-1 text-[11px] text-rose-300">
                      {fieldErrors.address}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#CFD5DB] mb-1">
                    Country
                  </label>
                  <input
                    type="text"
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CFD5DB] mb-1">
                  Front Desk Mobile (optional)
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="10-digit mobile number"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
                {fieldErrors.phone && (
                  <p className="mt-1 text-[11px] text-rose-300">
                    {fieldErrors.phone}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-medium text-[#CFD5DB] mb-1">
                    Subscription Plan
                  </label>
                  <select
                    value={planId}
                    disabled={loadingPlans}
                    onChange={(e) => setPlanId(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                  >
                    {plans.length > 0 ? (
                      plans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (
                          {formatCurrencyMinor(
                            billingInterval === 'YEARLY'
                              ? p.annualPriceMinor
                              : p.monthlyPriceMinor
                          )}
                          /{billingInterval === 'YEARLY' ? 'yr' : 'mo'})
                        </option>
                      ))
                    ) : (
                      <>
                        <option value="plan-starter">Starter</option>
                        <option value="plan-growth">Growth</option>
                        <option value="plan-pro">Pro</option>
                      </>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#CFD5DB] mb-1">
                    Billing Tenure
                  </label>
                  <select
                    value={billingInterval}
                    onChange={(e) =>
                      setBillingInterval(
                        e.target.value === 'YEARLY' ? 'YEARLY' : 'MONTHLY'
                      )
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                  >
                    <option value="MONTHLY">Monthly</option>
                    <option value="YEARLY">Annual (365 days)</option>
                  </select>
                </div>
              </div>

              {selectedPlan && (
                <div className="rounded-xl bg-[#0C0F12] border border-[#1E2328] px-3.5 py-2.5 text-[11px] text-[#9AA4AE] flex items-center justify-between gap-2">
                  <span>
                    {selectedPlan.name} ·{' '}
                    {selectedPlan.maxActiveMembers === null
                      ? 'Unlimited active members'
                      : `Up to ${selectedPlan.maxActiveMembers.toLocaleString('en-IN')} active members`}
                  </span>
                  <span className="font-mono font-semibold text-[#F5F7F6]">
                    {formatCurrencyMinor(
                      billingInterval === 'YEARLY'
                        ? selectedPlan.annualPriceMinor
                        : selectedPlan.monthlyPriceMinor
                    )}
                    /{billingInterval === 'YEARLY' ? 'yr' : 'mo'}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[40px] px-4 rounded-xl bg-[#181C21] hover:bg-[#222830] border border-[#2A3139] text-xs font-semibold text-[#CFD5DB] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="settings-submit-new-gym-btn"
                  disabled={creating}
                  className="min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04140A] text-xs font-bold cursor-pointer"
                >
                  {creating ? 'Creating...' : 'Create Gym'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
