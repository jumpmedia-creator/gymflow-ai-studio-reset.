import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Loader2,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  findIndianStateByExactName,
  getIndianLocationCatalog,
  validateCatalogCityName,
  type IndianStateLocation,
} from '../../data/indianLocations';
import { apiFetch, ApiError } from '../../utils/apiClient';

export interface IndianStateCityFieldsProps {
  stateValue: string;
  cityValue: string;
  onStateChange: (nextCanonicalState: string) => void;
  onCityChange: (nextCanonicalCity: string) => void;
  catalog?: IndianStateLocation[];
  onCatalogUpdated?: (nextCatalog: IndianStateLocation[]) => void;
  stateError?: string;
  cityError?: string;
  required?: boolean;
  allowAddCity?: boolean;
  stateInputId?: string;
  cityInputId?: string;
  stateTestId?: string;
  cityTestId?: string;
  legacyHint?: boolean;
}

export function IndianStateCityFields({
  stateValue,
  cityValue,
  onStateChange,
  onCityChange,
  catalog,
  onCatalogUpdated,
  stateError,
  cityError,
  required = true,
  allowAddCity = true,
  stateInputId = 'tenant-state',
  cityInputId = 'tenant-city',
  stateTestId = 'tenant-input-state',
  cityTestId = 'tenant-input-city',
  legacyHint = false,
}: IndianStateCityFieldsProps) {
  const effectiveCatalog = useMemo(
    () => (catalog && catalog.length > 0 ? catalog : getIndianLocationCatalog()),
    [catalog]
  );

  const selectedStateRecord = useMemo(
    () =>
      effectiveCatalog.find(
        (s) => s.name.toLowerCase() === stateValue.trim().toLowerCase()
      ) ?? null,
    [effectiveCatalog, stateValue]
  );

  const hasLegacyState = Boolean(stateValue.trim()) && !selectedStateRecord;
  const availableCities = useMemo(
    () => selectedStateRecord?.cities ?? [],
    [selectedStateRecord]
  );
  const hasLegacyCity =
    Boolean(cityValue.trim()) &&
    Boolean(selectedStateRecord) &&
    !availableCities.some((c) => c.toLowerCase() === cityValue.trim().toLowerCase());

  // State combobox local state
  const [stateOpen, setStateOpen] = useState(false);
  const [stateQuery, setStateQuery] = useState(stateValue);
  const [stateActiveIdx, setStateActiveIdx] = useState(0);
  const stateContainerRef = useRef<HTMLDivElement | null>(null);

  // City combobox local state
  const [cityOpen, setCityOpen] = useState(false);
  const [cityQuery, setCityQuery] = useState(cityValue);
  const [cityActiveIdx, setCityActiveIdx] = useState(0);
  const cityContainerRef = useRef<HTMLDivElement | null>(null);

  // Controlled Super Admin "Add missing city" state
  const [showAddCityForm, setShowAddCityForm] = useState(false);
  const [newCityName, setNewCityName] = useState('');
  const [addingCity, setAddingCity] = useState(false);
  const [addCityError, setAddCityError] = useState<string | null>(null);

  // Keep input text synced whenever parent state/city changes externally
  useEffect(() => {
    setStateQuery(stateValue);
  }, [stateValue]);

  useEffect(() => {
    setCityQuery(cityValue);
  }, [cityValue]);

  // Close add-city panel whenever state changes
  useEffect(() => {
    setShowAddCityForm(false);
    setNewCityName('');
    setAddCityError(null);
  }, [stateValue]);

  // Close popovers on outside click
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        stateOpen &&
        stateContainerRef.current &&
        target &&
        !stateContainerRef.current.contains(target)
      ) {
        setStateOpen(false);
        setStateQuery(stateValue);
      }
      if (
        cityOpen &&
        cityContainerRef.current &&
        target &&
        !cityContainerRef.current.contains(target)
      ) {
        setCityOpen(false);
        setCityQuery(cityValue);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [stateOpen, cityOpen, stateValue, cityValue]);

  const filteredStates = useMemo(() => {
    const q = stateQuery.trim().toLowerCase();
    // When dropdown is opened and query equals the already-selected state, show full list so Admin can switch easily
    if (!q || (selectedStateRecord && q === selectedStateRecord.name.toLowerCase())) {
      return effectiveCatalog;
    }
    return effectiveCatalog.filter((entry) => {
      if (entry.name.toLowerCase().includes(q)) return true;
      if (entry.code.toLowerCase().includes(q)) return true;
      return (entry.aliases ?? []).some((alias) => alias.toLowerCase().includes(q));
    });
  }, [effectiveCatalog, stateQuery, selectedStateRecord]);

  const filteredCities = useMemo(() => {
    const q = cityQuery.trim().toLowerCase();
    if (!q || (cityValue && q === cityValue.trim().toLowerCase())) {
      return availableCities;
    }
    return availableCities.filter((city) => city.toLowerCase().includes(q));
  }, [availableCities, cityQuery, cityValue]);

  const selectState = (entry: Pick<IndianStateLocation, 'name'>) => {
    const changed = entry.name !== stateValue;
    setStateQuery(entry.name);
    setStateOpen(false);
    onStateChange(entry.name);
    if (changed) {
      setCityQuery('');
      onCityChange('');
    }
  };

  const selectCity = (city: string) => {
    setCityQuery(city);
    setCityOpen(false);
    onCityChange(city);
  };

  const handleAddMissingCity = async () => {
    if (!selectedStateRecord || addingCity) return;
    setAddCityError(null);

    const localCheck = validateCatalogCityName(newCityName);
    if (!localCheck.valid) {
      setAddCityError(localCheck.error ?? 'Enter a valid city name.');
      return;
    }

    setAddingCity(true);
    try {
      const response = await apiFetch<{
        state: string;
        stateCode: string;
        city: string;
        cities: string[];
        states: IndianStateLocation[];
      }>('/api/platform/locations/india/cities', {
        method: 'POST',
        body: {
          state: selectedStateRecord.name,
          city: localCheck.normalized,
        },
      });
      if (Array.isArray(response.states) && onCatalogUpdated) {
        onCatalogUpdated(response.states);
      }
      setShowAddCityForm(false);
      setNewCityName('');
      setCityOpen(false);
      setCityQuery(response.city);
      onCityChange(response.city);
    } catch (err) {
      setAddCityError(
        err instanceof ApiError
          ? err.message
          : 'Unable to add city to the catalog. Please try again.'
      );
    } finally {
      setAddingCity(false);
    }
  };

  const fieldInputClass = (hasError: boolean, disabled = false) =>
    `w-full px-3 pr-9 py-2.5 rounded-xl bg-[#0D1013] border text-sm text-[#F5F7F6] placeholder:text-[#555E67] focus:outline-none transition-colors ${
      disabled
        ? 'opacity-55 cursor-not-allowed border-[#1B2025]'
        : hasError
          ? 'border-rose-500/80 focus:border-rose-400'
          : 'border-[#242A30] focus:border-emerald-500'
    }`;

  return (
    <div
      className="grid grid-cols-1 sm:grid-cols-2 gap-3"
      data-testid="indian-state-city-fields"
      data-state-count={effectiveCatalog.length}
    >
      {/* 1. Searchable Indian State / Union Territory Dropdown */}
      <div ref={stateContainerRef} className="relative">
        <div className="flex items-center justify-between gap-2 mb-1">
          <label
            htmlFor={stateInputId}
            className="block text-[11px] font-medium text-[#9BA3AB]"
          >
            State / Union Territory{' '}
            {required && <span className="text-rose-400">*</span>}
          </label>
          {selectedStateRecord && (
            <span
              className="text-[10px] font-mono text-emerald-400/90"
              data-testid={`${stateTestId}-code`}
            >
              {selectedStateRecord.code}
            </span>
          )}
        </div>

        <div className="relative">
          <input
            id={stateInputId}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={stateOpen}
            aria-controls={`${stateInputId}-listbox`}
            autoComplete="off"
            value={stateQuery}
            placeholder="Search State or Union Territory..."
            onFocus={() => {
              setStateOpen(true);
              setStateActiveIdx(0);
            }}
            onChange={(e) => {
              const nextText = e.target.value;
              setStateQuery(nextText);
              setStateOpen(true);
              setStateActiveIdx(0);
              // Clear selection only if user completely empties the input
              if (!nextText.trim() && stateValue) {
                onStateChange('');
                onCityChange('');
                setCityQuery('');
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setStateOpen(true);
                setStateActiveIdx((prev) =>
                  filteredStates.length > 0 ? (prev + 1) % filteredStates.length : 0
                );
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setStateOpen(true);
                setStateActiveIdx((prev) =>
                  filteredStates.length > 0
                    ? (prev - 1 + filteredStates.length) % filteredStates.length
                    : 0
                );
              } else if (e.key === 'Enter' && stateOpen) {
                e.preventDefault();
                const picked = filteredStates[stateActiveIdx] ?? filteredStates[0];
                if (picked) {
                  selectState(picked);
                }
              } else if (e.key === 'Escape') {
                setStateOpen(false);
                setStateQuery(stateValue);
              }
            }}
            onBlur={() => {
              // Prevent arbitrary free-text state entry: only exact catalog matches stick
              const exact = findIndianStateByExactName(stateQuery);
              if (exact) {
                if (exact.name !== stateValue) {
                  selectState(exact);
                } else {
                  setStateQuery(exact.name);
                }
              } else if (!stateQuery.trim()) {
                setStateQuery('');
              } else {
                setStateQuery(stateValue);
              }
            }}
            className={fieldInputClass(Boolean(stateError))}
            data-testid={stateTestId}
          />
          <button
            type="button"
            tabIndex={-1}
            aria-label="Toggle State dropdown"
            onMouseDown={(e) => {
              e.preventDefault();
              setStateOpen((prev) => !prev);
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#68717A] hover:text-[#CBD3DA] cursor-pointer"
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform ${stateOpen ? 'rotate-180' : ''}`}
            />
          </button>
        </div>

        {stateOpen && (
          <div
            id={`${stateInputId}-listbox`}
            role="listbox"
            aria-label="Indian States and Union Territories"
            data-testid={`${stateTestId}-listbox`}
            className="absolute z-40 mt-1.5 w-full rounded-xl bg-[#101418] border border-[#262E36] shadow-2xl overflow-hidden"
          >
            <div className="px-2.5 py-1.5 border-b border-[#1D2329] flex items-center justify-between text-[10px] text-[#7A848E]">
              <span className="inline-flex items-center gap-1">
                <Search className="w-3 h-3" />
                {filteredStates.length} of {effectiveCatalog.length} States & UTs
              </span>
              <span>Select from list</span>
            </div>
            <div className="max-h-56 overflow-y-auto py-1">
              {filteredStates.length === 0 ? (
                <div className="px-3 py-3 text-xs text-[#7A848E] text-center">
                  No matching Indian State or Union Territory found.
                </div>
              ) : (
                filteredStates.map((entry, idx) => {
                  const isSelected = selectedStateRecord?.code === entry.code;
                  const isHighlighted = idx === stateActiveIdx;
                  return (
                    <button
                      key={entry.code}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        selectState(entry);
                      }}
                      onMouseEnter={() => setStateActiveIdx(idx)}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-emerald-500/15 text-emerald-300 font-semibold'
                          : isHighlighted
                            ? 'bg-[#192027] text-[#F5F7F6]'
                            : 'text-[#C8D0D8] hover:bg-[#161B21]'
                      }`}
                    >
                      <span className="truncate flex items-center gap-1.5">
                        {isSelected && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                        <span className="truncate">{entry.name}</span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] text-[#6E7882]">
                          {entry.type === 'UT' ? 'UT' : 'State'}
                        </span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#0B0E11] border border-[#242B32] text-[#9BA3AB]">
                          {entry.code}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {stateError ? (
          <p className="text-[11px] text-rose-400 mt-1" data-testid="error-state">
            {stateError}
          </p>
        ) : legacyHint && hasLegacyState ? (
          <p className="text-[10px] text-amber-400/90 mt-1">
            Legacy state &ldquo;{stateValue}&rdquo; — select a verified State/UT if updating location.
          </p>
        ) : null}
      </div>

      {/* 2. Dependent Searchable City Dropdown */}
      <div ref={cityContainerRef} className="relative">
        <div className="flex items-center justify-between gap-2 mb-1">
          <label
            htmlFor={cityInputId}
            className="block text-[11px] font-medium text-[#9BA3AB]"
          >
            City {required && <span className="text-rose-400">*</span>}
          </label>
          {selectedStateRecord && (
            <span className="text-[10px] text-[#6E7882]">
              {availableCities.length} cities
            </span>
          )}
        </div>

        <div className="relative">
          <input
            id={cityInputId}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={cityOpen}
            aria-controls={`${cityInputId}-listbox`}
            autoComplete="off"
            disabled={!selectedStateRecord}
            value={cityQuery}
            placeholder={
              selectedStateRecord
                ? `Search city in ${selectedStateRecord.name}...`
                : 'Select a State / UT first'
            }
            onFocus={() => {
              if (selectedStateRecord) {
                setCityOpen(true);
                setCityActiveIdx(0);
              }
            }}
            onChange={(e) => {
              const nextText = e.target.value;
              setCityQuery(nextText);
              setCityOpen(true);
              setCityActiveIdx(0);
              if (!nextText.trim() && cityValue) {
                onCityChange('');
              }
            }}
            onKeyDown={(e) => {
              if (!selectedStateRecord) return;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCityOpen(true);
                setCityActiveIdx((prev) =>
                  filteredCities.length > 0 ? (prev + 1) % filteredCities.length : 0
                );
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCityOpen(true);
                setCityActiveIdx((prev) =>
                  filteredCities.length > 0
                    ? (prev - 1 + filteredCities.length) % filteredCities.length
                    : 0
                );
              } else if (e.key === 'Enter' && cityOpen) {
                e.preventDefault();
                const picked = filteredCities[cityActiveIdx] ?? filteredCities[0];
                if (picked) {
                  selectCity(picked);
                }
              } else if (e.key === 'Escape') {
                setCityOpen(false);
                setCityQuery(cityValue);
              }
            }}
            onBlur={() => {
              if (!selectedStateRecord) return;
              // Prevent arbitrary free-text city entry: only valid cities for the selected state stick
              const exactCity = availableCities.find(
                (c) => c.toLowerCase() === cityQuery.trim().toLowerCase()
              );
              if (exactCity) {
                if (exactCity !== cityValue) {
                  onCityChange(exactCity);
                }
                setCityQuery(exactCity);
              } else if (!cityQuery.trim()) {
                setCityQuery('');
              } else {
                setCityQuery(cityValue);
              }
            }}
            className={fieldInputClass(Boolean(cityError), !selectedStateRecord)}
            data-testid={cityTestId}
          />
          <button
            type="button"
            tabIndex={-1}
            disabled={!selectedStateRecord}
            aria-label="Toggle City dropdown"
            onMouseDown={(e) => {
              e.preventDefault();
              if (selectedStateRecord) {
                setCityOpen((prev) => !prev);
              }
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#68717A] hover:text-[#CBD3DA] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform ${cityOpen ? 'rotate-180' : ''}`}
            />
          </button>
        </div>

        {cityOpen && selectedStateRecord && (
          <div
            id={`${cityInputId}-listbox`}
            role="listbox"
            aria-label={`Cities in ${selectedStateRecord.name}`}
            data-testid={`${cityTestId}-listbox`}
            className="absolute z-40 mt-1.5 w-full rounded-xl bg-[#101418] border border-[#262E36] shadow-2xl overflow-hidden"
          >
            <div className="px-2.5 py-1.5 border-b border-[#1D2329] flex items-center justify-between text-[10px] text-[#7A848E]">
              <span className="truncate">
                Cities in {selectedStateRecord.name}
              </span>
              <span>{filteredCities.length}</span>
            </div>
            <div className="max-h-52 overflow-y-auto py-1">
              {filteredCities.length === 0 ? (
                <div className="px-3 py-3 text-xs text-[#7A848E] text-center">
                  No matching city found in {selectedStateRecord.name}.
                </div>
              ) : (
                filteredCities.map((city, idx) => {
                  const isSelected =
                    cityValue.trim().toLowerCase() === city.toLowerCase();
                  const isHighlighted = idx === cityActiveIdx;
                  return (
                    <button
                      key={city}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        selectCity(city);
                      }}
                      onMouseEnter={() => setCityActiveIdx(idx)}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center gap-2 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-emerald-500/15 text-emerald-300 font-semibold'
                          : isHighlighted
                            ? 'bg-[#192027] text-[#F5F7F6]'
                            : 'text-[#C8D0D8] hover:bg-[#161B21]'
                      }`}
                    >
                      {isSelected ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <span className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">{city}</span>
                    </button>
                  );
                })
              )}
            </div>

            {allowAddCity && (
              <div className="border-t border-[#1D2329] p-2 bg-[#0C0F12]">
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setCityOpen(false);
                    setShowAddCityForm(true);
                    setNewCityName(
                      cityQuery.trim() &&
                        cityQuery.trim().toLowerCase() !== cityValue.trim().toLowerCase()
                        ? cityQuery.trim()
                        : ''
                    );
                    setAddCityError(null);
                  }}
                  data-testid={`${cityTestId}-add-missing-trigger`}
                  className="w-full px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-emerald-400 hover:bg-emerald-500/10 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add missing city to {selectedStateRecord.name}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Controlled Super Admin-only Add Missing City drawer */}
        {allowAddCity && showAddCityForm && selectedStateRecord && (
          <div
            className="mt-2 p-2.5 rounded-xl bg-[#0D1115] border border-emerald-500/30 space-y-2"
            data-testid={`${cityTestId}-add-missing-panel`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-emerald-300">
                Add City to {selectedStateRecord.name} (Super Admin)
              </span>
              <button
                type="button"
                aria-label="Cancel adding city"
                onClick={() => {
                  setShowAddCityForm(false);
                  setNewCityName('');
                  setAddCityError(null);
                }}
                className="text-[#7A848E] hover:text-[#F5F7F6] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newCityName}
                onChange={(e) => {
                  setNewCityName(e.target.value);
                  if (addCityError) setAddCityError(null);
                }}
                placeholder={`Official city name in ${selectedStateRecord.name}`}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0A0D10] border border-[#242B32] text-xs text-[#F5F7F6] placeholder:text-[#5C6670] focus:outline-none focus:border-emerald-500"
                data-testid={`${cityTestId}-add-missing-input`}
              />
              <button
                type="button"
                disabled={addingCity}
                onClick={handleAddMissingCity}
                data-testid={`${cityTestId}-add-missing-submit`}
                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07110B] text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
              >
                {addingCity ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>Add</span>
              </button>
            </div>
            {addCityError && (
              <p className="text-[11px] text-rose-400 flex items-center gap-1">
                <AlertCircle className="w-3 h-3 shrink-0" />
                <span>{addCityError}</span>
              </p>
            )}
          </div>
        )}

        {cityError ? (
          <p className="text-[11px] text-rose-400 mt-1" data-testid="error-city">
            {cityError}
          </p>
        ) : legacyHint && hasLegacyCity ? (
          <p className="text-[10px] text-amber-400/90 mt-1">
            Legacy city &ldquo;{cityValue}&rdquo; — select a verified city in{' '}
            {selectedStateRecord?.name} if updating location.
          </p>
        ) : null}
      </div>
    </div>
  );
}
