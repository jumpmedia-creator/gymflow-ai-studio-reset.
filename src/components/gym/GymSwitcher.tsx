import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  ChevronDown,
  Loader2,
  MapPin,
  Search,
} from 'lucide-react';
import type { AuthSessionUser, OwnedGymSummary } from '../../types/saas';
import { apiFetch, ApiError } from '../../utils/apiClient';
import {
  formatGymCityState,
  formatGymHeaderAddress,
  shouldShowGymSwitcher,
} from '../../utils/gymOwnerWorkspace';

interface GymSwitcherProps {
  user: AuthSessionUser;
  activeGymId: string;
  fallbackGymName?: string;
  fallbackGymCode?: string;
  fallbackAddress?: string;
  fallbackCity?: string;
  fallbackState?: string;
  onSessionUpdated?: (user: AuthSessionUser) => void;
  onGymSwitched?: (gymId: string) => void;
  disabled?: boolean;
}

export function GymSwitcher({
  user,
  activeGymId,
  fallbackGymName,
  fallbackGymCode,
  fallbackAddress,
  fallbackCity,
  fallbackState,
  onSessionUpdated,
  onGymSwitched,
  disabled = false,
}: GymSwitcherProps) {
  const ownedGyms: OwnedGymSummary[] = useMemo(
    () => user.ownedGyms ?? [],
    [user.ownedGyms]
  );
  const canSwitch = !disabled && shouldShowGymSwitcher(user.role, ownedGyms);

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [switchingGymId, setSwitchingGymId] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const activeGym = useMemo(
    () => ownedGyms.find((g) => g.id === activeGymId) ?? ownedGyms[0] ?? null,
    [ownedGyms, activeGymId]
  );

  const displayName = (activeGym?.name || fallbackGymName || 'Gym Workspace').trim();
  const displayCode = (activeGym?.gymCode || fallbackGymCode || '').trim();
  const displayAddress = formatGymHeaderAddress({
    address: activeGym?.address || fallbackAddress,
    city: activeGym?.city || fallbackCity,
    state: activeGym?.state || fallbackState,
    country: activeGym?.country,
  });

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const filteredGyms = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return ownedGyms;
    return ownedGyms.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        (g.gymCode || '').toLowerCase().includes(q) ||
        (g.address || '').toLowerCase().includes(q) ||
        (g.city || '').toLowerCase().includes(q) ||
        (g.state || '').toLowerCase().includes(q) ||
        g.id.toLowerCase().includes(q)
    );
  }, [ownedGyms, search]);

  const handleSelectGym = async (targetGym: OwnedGymSummary) => {
    if (targetGym.id === activeGymId) {
      setOpen(false);
      return;
    }
    setSwitchingGymId(targetGym.id);
    setSwitchError(null);
    try {
      const res = await apiFetch<{ user: AuthSessionUser }>(
        '/api/owner/active-gym',
        {
          method: 'POST',
          body: JSON.stringify({ gymId: targetGym.id }),
        }
      );
      if (res.user) {
        onSessionUpdated?.(res.user);
      }
      setOpen(false);
      setSearch('');
      onGymSwitched?.(targetGym.id);
    } catch (err) {
      setSwitchError(
        err instanceof ApiError
          ? err.message
          : 'Unable to switch to the selected gym right now.'
      );
    } finally {
      setSwitchingGymId(null);
    }
  };

  // Single-gym owner, staff, or inspection mode: compact static gym identity (no dropdown)
  if (!canSwitch) {
    return (
      <div
        data-testid="gym-identity-header"
        className="w-full px-3 py-2.5 rounded-xl bg-[#12161A] border border-[#1E2329] flex items-start gap-2.5 min-w-0"
      >
        <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center shrink-0 mt-0.5">
          <Building2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p
            data-testid="gym-header-name"
            className="text-sm font-bold text-[#F5F7F6] leading-tight truncate"
            title={displayName}
          >
            {displayName}
          </p>
          <p
            data-testid="gym-header-address"
            className="mt-0.5 text-[11px] text-[#8C949C] leading-snug line-clamp-2 flex items-start gap-1"
            title={displayAddress}
          >
            <MapPin
              className="w-3 h-3 shrink-0 mt-0.5 text-[#6D7680]"
              aria-hidden="true"
            />
            <span className="truncate">{displayAddress}</span>
          </p>
          {displayCode && (
            <p className="mt-0.5 text-[10px] font-mono text-emerald-400/80 truncate">
              {displayCode}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div ref={dropdownRef} className="relative w-full">
      <button
        type="button"
        data-testid="gym-switcher-trigger"
        onClick={() => {
          setSwitchError(null);
          setOpen((prev) => !prev);
        }}
        disabled={Boolean(switchingGymId)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="w-full px-3 py-2.5 rounded-xl bg-[#12161A] hover:bg-[#171C21] border border-[#222830] flex items-start justify-between gap-2 text-left transition-colors cursor-pointer disabled:opacity-70"
      >
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center shrink-0 mt-0.5">
            {switchingGymId ? (
              <Loader2 className="w-4 h-4 text-emerald-400 animate-spin" />
            ) : (
              <Building2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p
              data-testid="gym-header-name"
              className="text-sm font-bold text-[#F5F7F6] leading-tight truncate"
              title={displayName}
            >
              {displayName}
            </p>
            <p
              data-testid="gym-header-address"
              className="mt-0.5 text-[11px] text-[#8C949C] leading-snug flex items-center gap-1 truncate"
              title={displayAddress}
            >
              <MapPin
                className="w-3 h-3 shrink-0 text-[#6D7680]"
                aria-hidden="true"
              />
              <span className="truncate">{displayAddress}</span>
            </p>
            {displayCode && (
              <p className="mt-0.5 text-[10px] font-mono text-emerald-400/80 truncate">
                {displayCode}
              </p>
            )}
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[#8C949C] shrink-0 mt-1 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          data-testid="gym-switcher-menu"
          role="listbox"
          aria-label="Switch active gym"
          className="absolute left-0 right-0 mt-2 z-50 rounded-2xl bg-[#111519] border border-[#242B33] shadow-2xl overflow-hidden"
        >
          <div className="px-3 py-2 border-b border-[#1E242B] flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#7A848E]">
              Your Gyms ({ownedGyms.length})
            </span>
          </div>

          {ownedGyms.length > 4 && (
            <div className="p-2 border-b border-[#1E242B]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6D7680] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by name, city, or address..."
                  className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-[#0B0E11] border border-[#222830] text-xs text-[#F5F7F6] placeholder-[#6D7680] focus:outline-none focus:border-emerald-500/60"
                />
              </div>
            </div>
          )}

          {switchError && (
            <div className="px-3 py-2 bg-rose-500/10 border-b border-rose-500/20 text-[11px] text-rose-300 flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{switchError}</span>
            </div>
          )}

          <div className="max-h-72 overflow-y-auto p-1.5 space-y-1">
            {filteredGyms.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs text-[#7A848E]">
                No gyms match your filter.
              </p>
            ) : (
              filteredGyms.map((g) => {
                const isActive = g.id === activeGymId;
                const isSwitching = switchingGymId === g.id;
                const street = (g.address || '').trim();
                const cityState = formatGymCityState(g);
                return (
                  <button
                    key={g.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    data-testid={`gym-option-${g.id}`}
                    disabled={Boolean(switchingGymId)}
                    onClick={() => void handleSelectGym(g)}
                    className={`w-full px-2.5 py-2 rounded-xl text-left transition-colors flex items-start gap-2.5 cursor-pointer disabled:opacity-60 ${
                      isActive
                        ? 'bg-emerald-500/12 border border-emerald-500/30'
                        : 'hover:bg-[#181D23] border border-transparent'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="text-xs font-semibold text-[#F5F7F6] truncate">
                          {g.name}
                        </p>
                        {g.status === 'SUSPENDED' && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-[9px] font-bold uppercase text-rose-300 shrink-0">
                            Suspended
                          </span>
                        )}
                        {g.status === 'TRIAL' && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-[9px] font-bold uppercase text-amber-300 shrink-0">
                            Trial
                          </span>
                        )}
                      </div>
                      {street && (
                        <p className="mt-0.5 text-[11px] text-[#9AA4AE] truncate">
                          {street}
                        </p>
                      )}
                      {cityState && (
                        <p className="text-[10px] text-[#727C86] truncate">
                          {cityState}
                          {g.gymCode ? ` · ${g.gymCode}` : ''}
                        </p>
                      )}
                      {!cityState && g.gymCode && (
                        <p className="text-[10px] font-mono text-emerald-400/80 truncate">
                          {g.gymCode}
                        </p>
                      )}
                      {!street && !cityState && (
                        <p className="mt-0.5 text-[10px] text-[#6D7680] truncate">
                          Address not set
                        </p>
                      )}
                    </div>
                    <div className="shrink-0 mt-0.5">
                      {isSwitching ? (
                        <Loader2 className="w-3.5 h-3.5 text-emerald-400 animate-spin" />
                      ) : isActive ? (
                        <Check className="w-4 h-4 text-emerald-400" />
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
