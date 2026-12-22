import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  Lock,
  Megaphone,
  MessageSquare,
  Monitor,
  Moon,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  Search,
  Shield,
  SlidersHorizontal,
  Sun,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  AnnouncementItem,
  AuthSessionUser,
  GymAttendanceRecord,
  GymSettings,
  OwnedGymSummary,
  StaffAccountRecord,
  StaffPermission,
  ThemePreference,
  UserRole,
} from '../../types/saas';
import { OwnerAddGymCard } from './OwnerAddGymCard';
import { GymWhatsAppAutomationSettings } from './GymWhatsAppAutomationSettings';
import { useThemePreference } from '../../utils/themeManager';
import type {
  GymAttendanceAnalytics,
  MemberInactivityReportItem,
} from '../../services/calculations/attendanceCalculations';
import {
  formatDisplayDate,
} from '../../services/calculations/dateCalculations';
import type { GymRevenueSummary } from '../../services/calculations/revenueCalculations';
import type { RetentionMetrics } from '../../services/calculations/retentionCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { apiDownloadCsv, apiFetch, ApiError } from '../../utils/apiClient';
import { validateHelpDeskPhone } from '../../utils/tenantValidation';

interface EnrichedAttendanceRecord extends GymAttendanceRecord {
  memberPhone?: string;
}

interface AttendanceDayResponse {
  gymName: string;
  timezone: string;
  todayIso: string;
  selectedDateIso: string;
  isToday: boolean;
  isFutureDate: boolean;
  selectedDateVisits: number;
  selectedDateUniqueMembers: number;
  analytics: GymAttendanceAnalytics;
  inactivity: MemberInactivityReportItem[];
  records: EnrichedAttendanceRecord[];
}

// ==================== ATTENDANCE & MANUAL CHECK-IN ====================
export function GymAttendanceSection({
  gymId,
  permissions,
  todayIso: initialTodayIso,
  timezone: initialTimezone = 'Asia/Kolkata',
}: {
  gymId: string;
  permissions: StaffPermission[];
  todayIso?: string;
  timezone?: string;
}) {
  const canManual = permissions.includes('attendance.manualCheckIn');
  const canOverride = permissions.includes('attendance.override');
  const canExport = permissions.includes('reports.export');

  const [todayIso, setTodayIso] = useState(
    initialTodayIso || new Date().toISOString().slice(0, 10)
  );
  const [selectedDate, setSelectedDate] = useState(
    initialTodayIso || new Date().toISOString().slice(0, 10)
  );
  const [timezone, setTimezone] = useState(initialTimezone);
  const [gymName, setGymName] = useState('');
  const [isFutureDate, setIsFutureDate] = useState(false);
  const [selectedDateVisits, setSelectedDateVisits] = useState(0);
  const [selectedDateUniqueMembers, setSelectedDateUniqueMembers] = useState(0);

  const [records, setRecords] = useState<EnrichedAttendanceRecord[]>([]);
  const [analytics, setAnalytics] = useState<GymAttendanceAnalytics | null>(null);
  const [inactivity, setInactivity] = useState<MemberInactivityReportItem[]>([]);
  const [members, setMembers] = useState<
    Array<{ id: string; name: string; memberCode: string; statusLabel?: string; effectiveMembershipStatus: string }>
  >([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [methodFilter, setMethodFilter] = useState<'ALL' | 'QR_KIOSK' | 'MANUAL'>('ALL');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showMethodMenu, setShowMethodMenu] = useState(false);
  const dateInputRef = useRef<HTMLInputElement | null>(null);
  const methodMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showMethodMenu) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        methodMenuRef.current &&
        !methodMenuRef.current.contains(event.target as Node)
      ) {
        setShowMethodMenu(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowMethodMenu(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [showMethodMenu]);

  // Manual check-in state
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [reason, setReason] = useState('');
  const [overrideInactive, setOverrideInactive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialTodayIso) {
      setTodayIso(initialTodayIso);
      setSelectedDate((prev) => prev || initialTodayIso);
    }
  }, [initialTodayIso]);

  const loadAttendance = useCallback(
    async (dateToLoad: string) => {
      setLoading(true);
      setError(null);
      try {
        const att = await apiFetch<AttendanceDayResponse>(
          `/api/gym/${gymId}/attendance?date=${encodeURIComponent(dateToLoad)}`
        );
        setTodayIso(att.todayIso);
        setTimezone(att.timezone);
        setGymName(att.gymName);
        setIsFutureDate(att.isFutureDate);
        setSelectedDateVisits(att.selectedDateVisits);
        setSelectedDateUniqueMembers(att.selectedDateUniqueMembers);
        setAnalytics(att.analytics);
        setInactivity(att.inactivity);
        setRecords(att.records);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Unable to load attendance.');
      } finally {
        setLoading(false);
      }
    },
    [gymId]
  );

  useEffect(() => {
    void loadAttendance(selectedDate);
  }, [loadAttendance, selectedDate]);

  useEffect(() => {
    if (!canManual) return;
    void apiFetch<{
      items: Array<{
        id: string;
        name: string;
        memberCode: string;
        statusLabel?: string;
        effectiveMembershipStatus: string;
      }>;
    }>(`/api/gym/${gymId}/members?limit=50`)
      .then((mems) => {
        setMembers(mems.items);
        setSelectedMemberId((prev) => prev || mems.items[0]?.id || '');
      })
      .catch(() => {});
  }, [gymId, canManual]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    return records.filter((rec) => {
      if (methodFilter === 'QR_KIOSK' && rec.method !== 'QR_KIOSK') {
        return false;
      }
      if (
        methodFilter === 'MANUAL' &&
        rec.method !== 'MANUAL_STAFF' &&
        rec.method !== 'MANUAL_OVERRIDE'
      ) {
        return false;
      }
      if (q) {
        const phoneDigits = (rec.memberPhone ?? '').replace(/\D/g, '');
        return (
          rec.memberName.toLowerCase().includes(q) ||
          rec.memberCode.toLowerCase().includes(q) ||
          (rec.memberPhone ?? '').toLowerCase().includes(q) ||
          (qDigits.length >= 3 && phoneDigits.includes(qDigits))
        );
      }
      return true;
    });
  }, [records, searchQuery, methodFilter]);

  const isSelectedToday = selectedDate === todayIso;

  const handleCalendarButtonClick = () => {
    setShowDatePicker((prev) => {
      const next = !prev;
      if (next) {
        window.setTimeout(() => {
          dateInputRef.current?.focus();
          try {
            dateInputRef.current?.showPicker?.();
          } catch {
            // showPicker may be restricted in headless browsers
          }
        }, 0);
      }
      return next;
    });
  };

  const handleManualCheckIn = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/gym/${gymId}/attendance/manual`, {
        method: 'POST',
        body: {
          memberId: selectedMemberId,
          reason,
          overrideInactive: canOverride && overrideInactive,
        },
      });
      setNotice('Check-in recorded for today.');
      setReason('');
      setOverrideInactive(false);
      if (selectedDate !== todayIso) {
        setSelectedDate(todayIso);
      } else {
        await loadAttendance(todayIso);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Manual check-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportCsv = async () => {
    if (exporting) return;
    setError(null);
    setExporting(true);
    try {
      const safeGym =
        (gymName || gymId)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || gymId;
      const qs = new URLSearchParams({ date: selectedDate });
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());
      if (methodFilter !== 'ALL') qs.set('method', methodFilter);
      await apiDownloadCsv(
        `/api/gym/${gymId}/attendance/export.csv?${qs.toString()}`,
        `attendance-${safeGym}-${selectedDate}.csv`
      );
      setNotice(`Exported attendance CSV for ${formatDisplayDate(selectedDate)}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const formatMethodLabel = (rec: EnrichedAttendanceRecord) =>
    rec.method === 'QR_KIOSK'
      ? 'Kiosk QR'
      : rec.method === 'MANUAL_OVERRIDE'
        ? 'Override'
        : rec.recordedByRole === 'GYM_STAFF'
          ? 'Staff'
          : 'Front Desk';

  return (
    <div className="space-y-4" data-testid="gym-attendance-section">
      {/* 1 & 2. Compact Attendance Header: Title + Today indicator (Left) | Calendar icon + Compact CSV (Right) */}
      <header className="flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.025em] text-[#F5F7F6]">
            Attendance
          </h1>
          {isSelectedToday ? (
            <span
              data-testid="att-today-indicator"
              className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/25 text-emerald-400 text-xs font-semibold"
            >
              Today
            </span>
          ) : (
            <div className="flex items-center gap-1.5">
              <span
                data-testid="att-selected-date-label"
                className="px-2 py-0.5 rounded-md bg-[#161B20] border border-[#262D34] text-[#D6DCE2] text-xs font-mono font-medium"
              >
                {formatDisplayDate(selectedDate)}
              </span>
              <button
                type="button"
                data-testid="att-today-btn"
                onClick={() => {
                  setSelectedDate(todayIso);
                  setShowDatePicker(false);
                }}
                className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 px-1.5 py-0.5 cursor-pointer"
              >
                Today
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canExport && (
            <button
              type="button"
              data-testid="att-export-btn"
              disabled={exporting}
              onClick={() => void handleExportCsv()}
              aria-label="Export attendance CSV"
              title="Export CSV for selected date & filter"
              className="min-h-[38px] px-2.5 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#242A30] text-xs font-semibold text-[#CFD5DB] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span>CSV</span>
            </button>
          )}

          <button
            type="button"
            data-testid="att-calendar-btn"
            onClick={handleCalendarButtonClick}
            aria-expanded={showDatePicker}
            aria-label="Select attendance date"
            title="Pick attendance date"
            className={`min-h-[38px] w-[38px] rounded-xl border inline-flex items-center justify-center cursor-pointer transition-colors ${
              showDatePicker || !isSelectedToday
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                : 'bg-[#14181C] hover:bg-[#1C2127] border-[#242A30] text-[#D6DCE2]'
            }`}
          >
            <Calendar className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Compact Date Picker Popover Row (opens when Calendar icon is clicked) */}
      {showDatePicker && (
        <div
          data-testid="att-date-picker-panel"
          className="rounded-2xl bg-[#111315] border border-[#242A30] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 flex-wrap">
            <label
              htmlFor="att-date-input"
              className="text-xs font-medium text-[#A9B2BA]"
            >
              Attendance Date
            </label>
            <input
              id="att-date-input"
              ref={dateInputRef}
              type="date"
              data-testid="att-date-picker"
              value={selectedDate}
              max={todayIso}
              onChange={(e) => {
                if (e.target.value) {
                  setSelectedDate(e.target.value);
                  setShowDatePicker(false);
                }
              }}
              className="min-h-[38px] px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-xs font-mono text-[#F5F7F6] [color-scheme:dark] focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div className="flex items-center gap-2">
            {!isSelectedToday && (
              <button
                type="button"
                onClick={() => {
                  setSelectedDate(todayIso);
                  setShowDatePicker(false);
                }}
                className="min-h-[34px] px-3 rounded-lg bg-emerald-500/15 text-emerald-400 text-xs font-semibold cursor-pointer"
              >
                Jump to Today
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowDatePicker(false)}
              aria-label="Close date picker"
              className="p-1.5 text-[#8C949C] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 2. Search Bar + Compact Filter Icon on One Row */}
      <div className="space-y-2">
        <div className="flex flex-row items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-[#737C85] absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              data-testid="att-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search member, ID, or phone..."
              className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl bg-[#111315] border border-[#22272B] text-sm text-[#F5F7F6] placeholder:text-[#636C75] focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div ref={methodMenuRef} className="relative shrink-0">
            <button
              type="button"
              data-testid="att-filter-btn"
              aria-label="Filter check-in method"
              aria-haspopup="menu"
              aria-expanded={showMethodMenu}
              title={
                methodFilter === 'ALL'
                  ? 'Filter: All Check-Ins'
                  : methodFilter === 'QR_KIOSK'
                    ? 'Filter: Kiosk QR'
                    : 'Filter: Front Desk'
              }
              onClick={() => setShowMethodMenu((prev) => !prev)}
              className={`relative min-h-[42px] w-[42px] rounded-xl border inline-flex items-center justify-center cursor-pointer transition-colors ${
                methodFilter !== 'ALL' || showMethodMenu
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                  : 'bg-[#111315] hover:bg-[#181C20] border-[#22272B] text-[#D6DCE2]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
              {methodFilter !== 'ALL' && (
                <span
                  aria-hidden="true"
                  className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-emerald-400"
                />
              )}
            </button>

            {showMethodMenu && (
              <div
                role="menu"
                aria-label="Attendance check-in filters"
                data-testid="att-filter-popover"
                className="absolute right-0 mt-2 w-44 rounded-2xl bg-[#13171B] border border-[#262D34] shadow-xl p-1.5 z-30"
              >
                {(
                  [
                    ['ALL', 'All Check-Ins'],
                    ['QR_KIOSK', 'Kiosk QR'],
                    ['MANUAL', 'Front Desk'],
                  ] as Array<['ALL' | 'QR_KIOSK' | 'MANUAL', string]>
                ).map(([val, label]) => {
                  const selected = methodFilter === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      data-testid={`att-filter-option-${val.toLowerCase()}`}
                      onClick={() => {
                        setMethodFilter(val);
                        setShowMethodMenu(false);
                      }}
                      className={`w-full min-h-[38px] px-3 rounded-xl text-left text-xs font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        selected
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'text-[#D6DCE2] hover:bg-[#1B2127]'
                      }`}
                    >
                      <span>{label}</span>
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

        {methodFilter !== 'ALL' && (
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 font-medium">
              <span>
                Filter: {methodFilter === 'QR_KIOSK' ? 'Kiosk QR' : 'Front Desk'}
              </span>
              <button
                type="button"
                aria-label="Clear attendance filter"
                onClick={() => setMethodFilter('ALL')}
                className="hover:text-white cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
            <span className="hidden sm:inline text-[11px] font-mono text-[#737C85]">
              {timezone}
            </span>
          </div>
        )}
      </div>

      {error && (
        <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-4 py-3">
          {error}
        </p>
      )}
      {notice && (
        <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-4 py-3">
          {notice}
        </p>
      )}

      {/* 3. Compact 2-Column Attendance Statistics Cards */}
      {analytics && (
        <section
          aria-label="Attendance summary"
          data-testid="att-compact-stats"
          className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3"
        >
          <div className="rounded-2xl bg-[#111315] border border-[#22272B] p-3.5 sm:p-4 min-w-0">
            <p className="text-[11px] sm:text-xs font-medium text-[#8C949C] truncate">
              {isSelectedToday
                ? "Today's Visits"
                : `Visits · ${formatDisplayDate(selectedDate)}`}
            </p>
            <p
              data-testid="att-metric-today-visits"
              className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1.5"
            >
              {isSelectedToday ? analytics.todayVisits : selectedDateVisits}
            </p>
          </div>
          <div className="rounded-2xl bg-[#111315] border border-emerald-500/25 p-3.5 sm:p-4 min-w-0">
            <p className="text-[11px] sm:text-xs font-medium text-[#8C949C] truncate">
              {isSelectedToday ? 'Unique Today' : 'Unique on Date'}
            </p>
            <p
              data-testid="att-metric-unique-today"
              className="text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1.5"
            >
              {isSelectedToday
                ? analytics.uniqueVisitorsToday
                : selectedDateUniqueMembers}
            </p>
          </div>
          <div className="rounded-2xl bg-[#111315] border border-[#22272B] p-3.5 sm:p-4 min-w-0">
            <p className="text-[11px] sm:text-xs font-medium text-[#8C949C] truncate">
              Monthly Visits
            </p>
            <p
              data-testid="att-metric-monthly-visits"
              className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1.5"
            >
              {analytics.monthlyVisits}
            </p>
          </div>
          <div className="rounded-2xl bg-[#111315] border border-[#22272B] p-3.5 sm:p-4 min-w-0">
            <p className="text-[11px] sm:text-xs font-medium text-[#8C949C] truncate">
              Avg / Active Member
            </p>
            <p
              data-testid="att-metric-avg-visits"
              className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1.5"
            >
              {analytics.averageFrequency}
            </p>
          </div>
        </section>
      )}

      {/* 4. Front-Desk Check-In (Positioned ABOVE Attendance Records) */}
      {canManual && (
        <section
          data-testid="att-front-desk-section"
          className="rounded-3xl bg-[#111315] border border-[#22272B] p-4 sm:p-5 space-y-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <UserCheck
                className="w-4 h-4 text-emerald-400 shrink-0"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-[#F5F7F6]">
                  Front-Desk Check-In
                </h2>
                <p className="text-xs text-[#7E8790]">
                  Record a walk-in check-in for today ({formatDisplayDate(todayIso)})
                </p>
              </div>
            </div>
          </div>
          <form onSubmit={handleManualCheckIn} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">Member</label>
                <select
                  value={selectedMemberId}
                  onChange={(e) => setSelectedMemberId(e.target.value)}
                  className="w-full max-w-full min-w-0 min-h-[42px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                >
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.memberCode}) — {m.statusLabel ?? m.effectiveMembershipStatus}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">Note (Optional)</label>
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Phone dead / front desk assist"
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              {canOverride ? (
                <label className="inline-flex items-start gap-2.5 text-xs text-amber-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overrideInactive}
                    onChange={(e) => setOverrideInactive(e.target.checked)}
                    className="accent-amber-400 mt-0.5 shrink-0"
                  />
                  <span>
                    Allow override for expired/frozen membership (requires note)
                  </span>
                </label>
              ) : (
                <span />
              )}
              <button
                type="submit"
                disabled={submitting || !selectedMemberId}
                className="w-full sm:w-auto min-h-[40px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04140A] text-xs font-bold shrink-0 cursor-pointer"
              >
                {submitting ? 'Checking In...' : 'Check In Member'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* 5. Clean, Scannable Attendance Records List */}
      <section
        data-testid="att-records-list"
        className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden"
      >
        <div className="px-4 sm:px-6 py-3.5 border-b border-[#1E2226] flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#F5F7F6]">
            Attendance Records
          </h2>
          <span className="text-xs font-mono text-[#7E8790]">
            {filteredRecords.length}{' '}
            {filteredRecords.length === 1 ? 'check-in' : 'check-ins'}
          </span>
        </div>

        {loading ? (
          <p className="px-4 sm:px-6 py-10 text-sm text-center text-[#848D95]">
            Loading attendance for {formatDisplayDate(selectedDate)}...
          </p>
        ) : isFutureDate ? (
          <div
            data-testid="att-future-empty"
            className="px-4 sm:px-6 py-10 text-center space-y-1"
          >
            <p className="text-sm font-medium text-[#D6DCE2]">
              No attendance records for future dates
            </p>
            <p className="text-xs text-[#7E8790]">
              Select today ({formatDisplayDate(todayIso)}) or an earlier date.
            </p>
          </div>
        ) : filteredRecords.length === 0 ? (
          <p
            data-testid="att-empty-state"
            className="px-4 sm:px-6 py-10 text-sm text-center text-[#848D95]"
          >
            {records.length === 0
              ? `No members checked in on ${formatDisplayDate(selectedDate)}.`
              : 'No attendance records match your search or filter.'}
          </p>
        ) : (
          <>
            {/* Mobile Compact Rows (< md) */}
            <div className="md:hidden divide-y divide-[#1A1E22]">
              {filteredRecords.map((rec) => (
                <div
                  key={rec.id}
                  data-testid={`att-record-${rec.id}`}
                  className="px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#F5F7F6] truncate">
                      {rec.memberName}
                    </p>
                    <p className="text-xs font-mono text-[#7E8790] truncate">
                      {rec.memberCode} · {formatMethodLabel(rec)}
                      {rec.recordedByName && rec.method !== 'QR_KIOSK'
                        ? ` (${rec.recordedByName})`
                        : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-mono tabular-nums text-[#E5EAE8]">
                      {rec.checkInTime}
                    </p>
                    <span className="inline-block text-[11px] font-medium text-emerald-400">
                      Checked In
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Clean Table (md+) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#1E2226] text-[11px] uppercase tracking-wider text-[#7E8790]">
                    <th className="py-3 px-6 font-medium">Member</th>
                    <th className="py-3 px-4 font-medium">Member ID</th>
                    <th className="py-3 px-4 font-medium">Check-In Time</th>
                    <th className="py-3 px-4 font-medium">Method</th>
                    <th className="py-3 px-6 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A1E22]">
                  {filteredRecords.map((rec) => (
                    <tr
                      key={rec.id}
                      data-testid={`att-row-${rec.id}`}
                      className="hover:bg-[#15191D]"
                    >
                      <td className="py-3 px-6">
                        <p className="font-medium text-[#F5F7F6]">{rec.memberName}</p>
                        {rec.note && (
                          <p className="text-xs text-[#7E8790]">{rec.note}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#9AA3AC]">
                        {rec.memberCode}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#E5EAE8]">
                        {rec.checkInTime}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#9AA3AC]">
                        <p className="text-[#D6DCE2] font-medium">
                          {formatMethodLabel(rec)}
                        </p>
                        {rec.recordedByName && rec.method !== 'QR_KIOSK' && (
                          <p className="text-[11px] text-[#7E8790]">
                            by {rec.recordedByName}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-6 text-right">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Checked In</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Member Activity Overview */}
      <section className="rounded-3xl bg-[#111315] border border-[#22272B] overflow-hidden min-w-0">
        <div className="px-4 sm:px-6 py-4 border-b border-[#1E2226] flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6]">
              Member Activity
            </h2>
            <p className="text-xs text-[#7E8790]">Recent visit regularity</p>
          </div>
          <span className="text-xs font-mono text-[#7E8790]">
            {inactivity.length} members
          </span>
        </div>
        <div className="divide-y divide-[#1A1E22] max-h-[320px] overflow-y-auto">
          {loading && inactivity.length === 0 ? (
            <p className="px-4 sm:px-6 py-8 text-sm text-center text-[#848D95]">
              Loading activity...
            </p>
          ) : inactivity.length === 0 ? (
            <p className="px-4 sm:px-6 py-8 text-sm text-center text-[#848D95]">
              No members to display.
            </p>
          ) : (
            inactivity.map((item) => (
              <div
                key={item.memberId}
                className="px-4 sm:px-6 py-3 flex items-center justify-between gap-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="font-medium text-[#F5F7F6] truncate">{item.memberName}</p>
                  <p className="text-xs text-[#7E8790] truncate">
                    {item.totalVisits} {item.totalVisits === 1 ? 'visit' : 'visits'} · Last:{' '}
                    {item.lastVisitDate ? formatDisplayDate(item.lastVisitDate) : 'Never'}
                  </p>
                </div>
                <span
                  className={`text-xs font-semibold shrink-0 ${
                    item.classification === 'ACTIVE'
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  }`}
                >
                  {item.classification === 'NEVER_ATTENDED'
                    ? 'Never Visited'
                    : item.classification === 'INACTIVE'
                      ? `${item.daysSinceLastVisit}d away`
                      : 'Active'}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

// ==================== STAFF & 26-PERMISSION MATRIX ====================
// Retained intact to preserve backend RBAC and staff management module integrity.
export function GymStaffSection({
  gymId,
  permissions,
}: {
  gymId: string;
  permissions: StaffPermission[];
}) {
  const canCreate = permissions.includes('staff.create');
  const canEditPerms = permissions.includes('staff.permissions');

  const [staff, setStaff] = useState<StaffAccountRecord[]>([]);
  const [allPerms, setAllPerms] = useState<StaffPermission[]>([]);
  const [selectedStaff, setSelectedStaff] = useState<StaffAccountRecord | null>(null);
  const [draftPerms, setDraftPerms] = useState<StaffPermission[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [roleTitle, setRoleTitle] = useState<'Manager' | 'Receptionist' | 'Trainer'>('Receptionist');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStaff = useCallback(async () => {
    try {
      const res = await apiFetch<{
        staff: StaffAccountRecord[];
        allPermissions: StaffPermission[];
      }>(`/api/gym/${gymId}/staff`);
      setStaff(res.staff);
      setAllPerms(res.allPermissions);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load staff.');
    }
  }, [gymId]);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff]);

  const handleSavePerms = async () => {
    if (!selectedStaff) return;
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/gym/${gymId}/staff/${selectedStaff.id}/permissions`, {
        method: 'PATCH',
        body: { permissions: draftPerms },
      });
      setNotice(`Updated permissions for ${selectedStaff.name}.`);
      setSelectedStaff(null);
      await loadStaff();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Permission update blocked.');
    }
  };

  const handleAddStaff = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/gym/${gymId}/staff`, {
        method: 'POST',
        body: { name, email, roleTitle },
      });
      setShowAdd(false);
      setName('');
      setEmail('');
      setNotice('Added new staff member.');
      await loadStaff();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to add staff.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <p className="text-sm text-[#8C949C]">
          Granular 26-permission RBAC matrix enforced server-side. Gym Owner accounts are protected against demotion.
        </p>
        {canCreate && (
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="self-start sm:self-auto min-h-[44px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-xs font-bold inline-flex items-center gap-2 shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Staff</span>
          </button>
        )}
      </div>

      {error && (
        <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-4 py-3">
          {error}
        </p>
      )}
      {notice && (
        <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-4 py-3">
          {notice}
        </p>
      )}

      <section className="rounded-3xl bg-[#111315] border border-[#22272B] divide-y divide-[#1A1E22]">
        {staff.map((stf) => (
          <div
            key={stf.id}
            className="px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#F5F7F6] truncate">
                {stf.name}{' '}
                <span className="text-xs font-normal text-emerald-400">
                  · {stf.roleTitle}
                </span>
              </p>
              <p className="text-xs text-[#7E8790] mt-0.5 break-words">
                {stf.email} · {stf.permissions.length} permissions · Max discount{' '}
                {stf.maxDiscountPercent}%
              </p>
            </div>
            <div>
              {stf.isOwner ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-[#848D95]">
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Owner Protected</span>
                </span>
              ) : (
                canEditPerms && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedStaff(stf);
                      setDraftPerms([...stf.permissions]);
                    }}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#181D22] hover:bg-[#222930] border border-[#2A3138] text-xs font-semibold text-[#E5EAE8] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Shield className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    <span>Edit Permissions</span>
                  </button>
                )
              )}
            </div>
          </div>
        ))}
      </section>

      {selectedStaff && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#F5F7F6]">
                Permissions — {selectedStaff.name}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedStaff(null)}
                className="p-2 text-[#8C949C] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {allPerms.map((perm) => {
                const checked = draftPerms.includes(perm);
                return (
                  <label
                    key={perm}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#0C0E10] border border-[#1E2328] text-xs font-mono text-[#D6DCE2] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setDraftPerms((prev) =>
                          checked
                            ? prev.filter((p) => p !== perm)
                            : [...prev, perm]
                        )
                      }
                      className="accent-emerald-500"
                    />
                    <span>{perm}</span>
                  </label>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => void handleSavePerms()}
              className="w-full min-h-[46px] rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-sm font-bold cursor-pointer"
            >
              Save Permissions
            </button>
          </div>
        </div>
      )}

      {showAdd && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl bg-[#121518] border border-[#262C32] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#F5F7F6]">Add Staff Member</h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="p-2 text-[#8C949C] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddStaff} className="space-y-3.5">
              <div>
                <label className="text-xs text-[#A9B2BA]">Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div>
                <label className="text-xs text-[#A9B2BA]">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full min-h-[44px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div>
                <label className="text-xs text-[#A9B2BA]">Role</label>
                <select
                  value={roleTitle}
                  onChange={(e) =>
                    setRoleTitle(e.target.value as 'Manager' | 'Receptionist' | 'Trainer')
                  }
                  className="w-full min-h-[44px] mt-1 px-3 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                >
                  <option value="Receptionist">Receptionist</option>
                  <option value="Manager">Manager</option>
                  <option value="Trainer">Trainer</option>
                </select>
              </div>
              <button
                type="submit"
                className="w-full min-h-[46px] rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-[#04140A] text-sm font-bold cursor-pointer"
              >
                Create Staff Account
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== REPORTS ====================
interface GymReportPayload {
  period: 'daily' | 'weekly' | 'monthly';
  startIso: string;
  endIso: string;
  currency: string;
  summary: {
    totalMembers: number;
    activeMembers: number;
    newMembers: number;
    renewals: number;
    totalVisits: number;
    uniqueVisitors: number;
  };
  revenue: GymRevenueSummary;
  attendance: GymAttendanceAnalytics;
  retention: RetentionMetrics;
}

export function GymReportsSection({ gymId }: { gymId: string }) {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [report, setReport] = useState<GymReportPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(
    async (selectedPeriod: 'daily' | 'weekly' | 'monthly') => {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch<GymReportPayload>(
          `/api/gym/${gymId}/reports?period=${selectedPeriod}`
        );
        setReport(res);
      } catch (err) {
        setError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load analytics report.'
        );
      } finally {
        setLoading(false);
      }
    },
    [gymId]
  );

  useEffect(() => {
    void loadReport(period);
  }, [loadReport, period]);

  return (
    <div className="space-y-5 sm:space-y-6" data-testid="gym-reports-section">
      {/* Period Switcher + Window */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Report time period"
          className="grid grid-cols-3 sm:inline-flex p-1 rounded-2xl bg-[#111315] border border-[#22272B]"
        >
          {(['daily', 'weekly', 'monthly'] as const).map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={period === p}
              data-testid={`report-period-${p}`}
              onClick={() => setPeriod(p)}
              className={`min-h-[44px] sm:min-h-[38px] px-4 rounded-xl text-xs font-semibold capitalize transition-colors cursor-pointer ${
                period === p
                  ? 'bg-emerald-500 text-[#04140A]'
                  : 'text-[#8C949C] hover:text-white'
              }`}
            >
              {p}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-3">
          {report && (
            <span className="text-xs font-mono tabular-nums text-[#7E8790]">
              Window: {report.startIso} → {report.endIso}
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadReport(period)}
            disabled={loading}
            className="min-h-[38px] px-3 rounded-xl bg-[#14181C] hover:bg-[#1C2127] border border-[#242A30] text-xs font-semibold text-[#D6DCE2] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-emerald-400' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-sm text-rose-300 flex items-center justify-between gap-3 flex-wrap">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadReport(period)}
            className="min-h-[38px] px-3.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs font-semibold text-rose-200 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {loading && !report ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 animate-pulse">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-52 rounded-3xl bg-[#111315] border border-[#22272B]"
            />
          ))}
        </div>
      ) : report ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {/* Revenue Report */}
          <section className="rounded-3xl bg-[#111315] border border-[#22272B] p-4 sm:p-6 space-y-3 min-w-0">
            <h3 className="text-sm font-semibold text-[#C9D1D7]">Revenue Report</h3>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-[#848D95]">Gross Cash</dt>
                <dd className="font-mono tabular-nums text-[#F5F7F6]">
                  {formatCurrencyMinor(report.revenue.grossCashCollectedMinor, report.currency)}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#848D95]">New Sales</dt>
                <dd className="font-mono tabular-nums text-[#D6DCE2]">
                  {formatCurrencyMinor(report.revenue.newMembershipSalesMinor, report.currency)}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#848D95]">Renewals Revenue</dt>
                <dd className="font-mono tabular-nums text-[#D6DCE2]">
                  {formatCurrencyMinor(report.revenue.renewalRevenueMinor, report.currency)}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#848D95]">Refunds</dt>
                <dd className="font-mono tabular-nums text-amber-400">
                  {formatCurrencyMinor(report.revenue.refundsMinor, report.currency)}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#848D95]">Outstanding Dues</dt>
                <dd className="font-mono tabular-nums text-rose-400">
                  {formatCurrencyMinor(report.revenue.outstandingBalanceMinor, report.currency)}
                </dd>
              </div>
              <div className="flex justify-between gap-3 pt-2.5 border-t border-[#1E2226] font-semibold">
                <dt className="text-[#E5EAE8]">Net Cash</dt>
                <dd className="font-mono tabular-nums text-emerald-400">
                  {formatCurrencyMinor(report.revenue.netCashCollectedMinor, report.currency)}
                </dd>
              </div>
            </dl>
          </section>

          {/* Attendance & Growth */}
          <section className="rounded-3xl bg-[#111315] border border-[#22272B] p-4 sm:p-6 space-y-3 min-w-0">
            <h3 className="text-sm font-semibold text-[#C9D1D7]">Attendance & Growth</h3>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-[#848D95]">Total Visits</dt>
                <dd className="font-mono tabular-nums text-[#F5F7F6]">
                  {report.summary.totalVisits}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#848D95]">Unique Visitors</dt>
                <dd className="font-mono tabular-nums text-[#F5F7F6]">
                  {report.summary.uniqueVisitors}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#848D95]">Active / Total Members</dt>
                <dd className="font-mono tabular-nums text-[#D6DCE2]">
                  {report.summary.activeMembers} / {report.summary.totalMembers}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#848D95]">Attendance Rate</dt>
                <dd className="font-mono tabular-nums text-[#D6DCE2]">
                  {report.attendance?.attendanceRatePercent ?? 0}%
                </dd>
              </div>
              <div className="flex justify-between gap-3 pt-2.5 border-t border-[#1E2226] font-semibold">
                <dt className="text-[#E5EAE8]">New Members / Renewals</dt>
                <dd className="font-mono tabular-nums text-emerald-400">
                  {report.summary.newMembers} / {report.summary.renewals}
                </dd>
              </div>
            </dl>
          </section>

          {/* Retention & Churn */}
          <section className="rounded-3xl bg-[#111315] border border-[#22272B] p-4 sm:p-6 space-y-3 min-w-0">
            <h3 className="text-sm font-semibold text-[#C9D1D7]">Retention & Churn</h3>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-[#848D95]">Cohort Retention</dt>
                <dd className="font-mono tabular-nums text-emerald-400">
                  {report.retention.cohortRetentionRatePercent}%
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#848D95]">Renewal Rate</dt>
                <dd className="font-mono tabular-nums text-[#F5F7F6]">
                  {report.retention.renewalRatePercent}%
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#848D95]">Member Churn</dt>
                <dd className="font-mono tabular-nums text-amber-400">
                  {report.retention.memberChurnRatePercent}%
                </dd>
              </div>
              <div className="flex justify-between gap-3 pt-2.5 border-t border-[#1E2226]">
                <dt className="text-[#848D95]">Retained / Cohort Start</dt>
                <dd className="font-mono tabular-nums text-[#D6DCE2]">
                  {report.retention.cohortRemainingCount} / {report.retention.cohortStartCount}
                </dd>
              </div>
            </dl>
          </section>
        </div>
      ) : null}
    </div>
  );
}

// ==================== SETTINGS & ANNOUNCEMENTS ====================
export function GymSettingsSection({
  gymId,
  userId,
  userRole,
  userThemePreference,
  isInspection = false,
  ownedGyms = [],
  permissions,
  whatsappEntitled = false,
  initialOpenSection = 'appearance',
  onNavigateSubscription,
  onSessionUpdated,
  onSettingsUpdated,
}: {
  gymId: string;
  userId?: string;
  userRole?: UserRole;
  userThemePreference?: ThemePreference;
  isInspection?: boolean;
  ownedGyms?: OwnedGymSummary[];
  permissions: StaffPermission[];
  whatsappEntitled?: boolean;
  initialOpenSection?:
    | 'appearance'
    | 'clubProfile'
    | 'kiosk'
    | 'announcements'
    | 'whatsappAutomation';
  onNavigateSubscription?: () => void;
  onSessionUpdated?: (user: AuthSessionUser) => void;
  onSettingsUpdated?: () => Promise<void> | void;
}) {
  const canEdit = permissions.includes('settings.edit');
  const {
    preference: themePreference,
    effectiveTheme,
    setPreference: setThemePreference,
  } = useThemePreference(userId, userThemePreference);
  const [settings, setSettings] = useState<GymSettings | null>(null);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [annSuccess, setAnnSuccess] = useState<string | null>(null);
  const [annError, setAnnError] = useState<string | null>(null);
  const [openSection, setOpenSection] = useState<
    'appearance' | 'clubProfile' | 'kiosk' | 'announcements' | 'whatsappAutomation' | null
  >(initialOpenSection);

  useEffect(() => {
    setOpenSection(initialOpenSection);
  }, [initialOpenSection]);

  const loadSettings = useCallback(async () => {
    try {
      const res = await apiFetch<{
        settings: GymSettings;
        announcements: AnnouncementItem[];
      }>(`/api/gym/${gymId}/settings`);
      setSettings(res.settings);
      setAnnouncements(res.announcements);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load settings.');
    }
  }, [gymId]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    const hdValidation = validateHelpDeskPhone(settings.helpDeskPhone ?? '');
    if (!hdValidation.valid) {
      setError(hdValidation.error ?? 'Enter a valid Help Desk contact number.');
      return;
    }
    setSaving(true);
    setSavedMsg(null);
    setError(null);
    try {
      const res = await apiFetch<{ settings: GymSettings }>(
        `/api/gym/${gymId}/settings`,
        {
          method: 'PATCH',
          body: {
            gymName: settings.gymName,
            address: settings.address,
            city: settings.city ?? '',
            state: settings.state ?? '',
            country: settings.country ?? 'India',
            phone: settings.phone,
            helpDeskPhone: hdValidation.e164,
            email: settings.email ?? '',
            timezone: settings.timezone,
            currency: settings.currency,
            taxRatePercent: settings.taxRatePercent,
            operatingHours: settings.operatingHours,
            qrMode: settings.qrMode,
            qrTokenTtlSeconds: settings.qrTokenTtlSeconds,
            allowMultipleCheckInsPerDay: settings.allowMultipleCheckInsPerDay,
            allowPartialPaymentActivation: Boolean(
              settings.allowPartialPaymentActivation
            ),
          },
        }
      );
      setSettings(res.settings);
      setSavedMsg('Gym settings saved.');
      await onSettingsUpdated?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const handlePublishAnnouncement = async (e: FormEvent) => {
    e.preventDefault();
    setPublishing(true);
    setAnnSuccess(null);
    setAnnError(null);
    try {
      await apiFetch(`/api/gym/${gymId}/announcements`, {
        method: 'POST',
        body: { title: annTitle, body: annBody },
      });
      setAnnTitle('');
      setAnnBody('');
      setAnnSuccess('Announcement published to the Member Portal.');
      await loadSettings();
    } catch (err) {
      setAnnError(err instanceof ApiError ? err.message : 'Publish failed.');
    } finally {
      setPublishing(false);
    }
  };

  if (!settings) {
    return (
      <p className="py-12 text-center text-sm text-[#848D95]">
        {error ?? 'Loading gym settings...'}
      </p>
    );
  }

  const themeOptions: Array<{
    value: ThemePreference;
    label: string;
    description: string;
    icon: typeof Sun;
  }> = [
    {
      value: 'light',
      label: 'Light Mode',
      description: 'Crisp high-contrast daytime interface',
      icon: Sun,
    },
    {
      value: 'dark',
      label: 'Dark Mode',
      description: 'Signature GymFlow dark charcoal theme',
      icon: Moon,
    },
    {
      value: 'system',
      label: 'System Default',
      description: 'Matches your device appearance automatically',
      icon: Monitor,
    },
  ];

  const toggleSection = (
    key: 'appearance' | 'clubProfile' | 'kiosk' | 'announcements' | 'whatsappAutomation'
  ) => {
    setOpenSection((prev) => (prev === key ? null : key));
  };

  const canShowWhatsApp = userRole === 'GYM_OWNER' || userRole === 'SUPER_ADMIN';

  return (
    <div className="space-y-4" data-testid="gym-settings-accordion">
      {/* Multi-Gym Management */}
      {userRole === 'GYM_OWNER' && !isInspection && (
        <OwnerAddGymCard
          activeGymId={gymId}
          ownedGyms={ownedGyms}
          onSessionUpdated={onSessionUpdated}
        />
      )}

      {/* 1. Appearance */}
      <section
        data-testid="settings-appearance-card"
        className="rounded-2xl bg-[#111315] border border-[#22272B] overflow-hidden"
      >
        <button
          type="button"
          aria-expanded={openSection === 'appearance'}
          onClick={() => toggleSection('appearance')}
          className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#15191D] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center shrink-0">
              <Sun className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#F5F7F6]">Appearance</h2>
              <p className="text-xs text-[#8C949C] truncate">
                Light, Dark, or System Default saved to your personal account
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span
              data-testid="active-theme-indicator"
              className="text-[11px] font-mono font-semibold px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-400"
            >
              {themePreference === 'system'
                ? `System (${effectiveTheme === 'light' ? 'Light' : 'Dark'})`
                : effectiveTheme === 'light'
                  ? 'Light'
                  : 'Dark'}
            </span>
            <ChevronDown
              className={`w-4 h-4 text-[#848D95] transition-transform ${
                openSection === 'appearance' ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {openSection === 'appearance' && (
          <div className="px-4 sm:px-5 pb-5 pt-2 border-t border-[#1E2328] space-y-3">
            <p className="text-xs text-[#8C949C]">
              Applies immediately across all pages and stays synced to your account across logins and gym switching.
            </p>
            <div
              role="radiogroup"
              aria-label="Appearance theme"
              className="grid grid-cols-1 sm:grid-cols-3 gap-3"
            >
              {themeOptions.map((opt) => {
                const Icon = opt.icon;
                const selected = themePreference === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-testid={`theme-option-${opt.value}`}
                    onClick={() => setThemePreference(opt.value)}
                    className={`rounded-2xl p-3.5 text-left border transition-colors flex items-start gap-3 cursor-pointer ${
                      selected
                        ? 'bg-emerald-500/12 border-emerald-500/45'
                        : 'bg-[#0B0D0F] border-[#20262C] hover:border-[#2F373F]'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                        selected
                          ? 'bg-emerald-500 text-[#04140A]'
                          : 'bg-[#15191D] text-[#9AA3AC]'
                      }`}
                    >
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#F5F7F6]">{opt.label}</p>
                      <p className="text-[11px] text-[#7E8790] mt-0.5">{opt.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 2. Club Profile */}
      <section className="rounded-2xl bg-[#111315] border border-[#22272B] overflow-hidden">
        <button
          type="button"
          aria-expanded={openSection === 'clubProfile'}
          onClick={() => toggleSection('clubProfile')}
          className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#15191D] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#F5F7F6]">Club Profile</h2>
              <p className="text-xs text-[#8C949C] truncate">
                {settings.gymName} · {[settings.city, settings.state].filter(Boolean).join(', ') || settings.address || 'Location, contact & billing settings'}
              </p>
            </div>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-[#848D95] transition-transform shrink-0 ${
              openSection === 'clubProfile' ? 'rotate-180' : ''
            }`}
          />
        </button>

        {openSection === 'clubProfile' && (
          <form
            onSubmit={handleSave}
            className="px-4 sm:px-5 pb-5 pt-3 border-t border-[#1E2328] space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">Gym Name</label>
                <input
                  disabled={!canEdit}
                  value={settings.gymName}
                  onChange={(e) => setSettings({ ...settings, gymName: e.target.value })}
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">Contact Phone</label>
                <input
                  disabled={!canEdit}
                  value={settings.phone}
                  onChange={(e) => setSettings({ ...settings, phone: e.target.value })}
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">
                  Help Desk Number{' '}
                  <span className="text-[#68717A]">(Member Front-Desk Support)</span>
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  data-testid="settings-help-desk-phone-input"
                  disabled={!canEdit}
                  value={settings.helpDeskPhone ?? ''}
                  onChange={(e) =>
                    setSettings({ ...settings, helpDeskPhone: e.target.value })
                  }
                  placeholder="Front-desk / member help desk number"
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                />
              </div>
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">Club Email</label>
                <input
                  type="email"
                  disabled={!canEdit}
                  value={settings.email ?? ''}
                  onChange={(e) => setSettings({ ...settings, email: e.target.value })}
                  placeholder="desk@yourclub.in"
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">Operating Hours</label>
                <input
                  disabled={!canEdit}
                  value={settings.operatingHours}
                  onChange={(e) => setSettings({ ...settings, operatingHours: e.target.value })}
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div className="sm:col-span-2 min-w-0">
                <label className="text-xs text-[#A9B2BA]">Street Address</label>
                <input
                  disabled={!canEdit}
                  value={settings.address}
                  onChange={(e) => setSettings({ ...settings, address: e.target.value })}
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">City</label>
                <input
                  disabled={!canEdit}
                  value={settings.city ?? ''}
                  onChange={(e) => setSettings({ ...settings, city: e.target.value })}
                  placeholder="Bengaluru"
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">State</label>
                <input
                  disabled={!canEdit}
                  value={settings.state ?? ''}
                  onChange={(e) => setSettings({ ...settings, state: e.target.value })}
                  placeholder="Karnataka"
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">Country</label>
                <input
                  disabled={!canEdit}
                  value={settings.country ?? 'India'}
                  onChange={(e) => setSettings({ ...settings, country: e.target.value })}
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
              </div>
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">Timezone</label>
                <input
                  disabled={!canEdit}
                  value={settings.timezone}
                  onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                />
              </div>
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">Currency</label>
                <input
                  disabled={!canEdit}
                  value={settings.currency}
                  onChange={(e) => setSettings({ ...settings, currency: e.target.value })}
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                />
              </div>
              <div className="min-w-0">
                <label className="text-xs text-[#A9B2BA]">Tax / GST Rate (%)</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  disabled={!canEdit}
                  value={settings.taxRatePercent}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      taxRatePercent: Number(e.target.value) || 0,
                    })
                  }
                  className="w-full min-h-[42px] mt-1 px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm font-mono text-[#F5F7F6]"
                />
              </div>
            </div>

            {savedMsg && (
              <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{savedMsg}</span>
              </p>
            )}
            {error && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5">
                {error}
              </p>
            )}
            {canEdit && (
              <button
                type="submit"
                disabled={saving}
                className="w-full sm:w-auto min-h-[42px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04140A] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{saving ? 'Saving...' : 'Save Club Profile'}</span>
              </button>
            )}
          </form>
        )}
      </section>

      {/* 3. Kiosk Settings */}
      <section
        data-testid="settings-qr-mode-card"
        className="rounded-2xl bg-[#111315] border border-[#22272B] overflow-hidden"
      >
        <button
          type="button"
          aria-expanded={openSection === 'kiosk'}
          onClick={() => toggleSection('kiosk')}
          className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#15191D] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center shrink-0">
              <QrCode className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#F5F7F6]">Kiosk Settings</h2>
              <p className="text-xs text-[#8C949C] truncate">
                {(settings.qrMode ?? 'ROTATING') === 'STATIC'
                  ? 'Static QR mode'
                  : `Rotating QR (${settings.qrTokenTtlSeconds || 60}s refresh)`}{' '}
                · {settings.allowMultipleCheckInsPerDay ? 'Multiple daily check-ins' : '1 check-in/day'}
              </p>
            </div>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-[#848D95] transition-transform shrink-0 ${
              openSection === 'kiosk' ? 'rotate-180' : ''
            }`}
          />
        </button>

        {openSection === 'kiosk' && (
          <form
            onSubmit={handleSave}
            className="px-4 sm:px-5 pb-5 pt-3 border-t border-[#1E2328] space-y-4"
          >
            <div
              role="radiogroup"
              aria-label="Entrance Kiosk QR Mode"
              className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
            >
              <button
                type="button"
                role="radio"
                aria-checked={(settings.qrMode ?? 'ROTATING') === 'STATIC'}
                disabled={!canEdit}
                data-testid="qr-mode-static"
                onClick={() => setSettings({ ...settings, qrMode: 'STATIC' })}
                className={`text-left rounded-xl p-3.5 border transition-colors cursor-pointer disabled:opacity-60 ${
                  (settings.qrMode ?? 'ROTATING') === 'STATIC'
                    ? 'bg-emerald-500/12 border-emerald-500/45 text-[#F5F7F6]'
                    : 'bg-[#0B0D0F] border-[#22272B] text-[#9AA3AC] hover:border-[#303840]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F5F7F6]">Static QR</span>
                  {(settings.qrMode ?? 'ROTATING') === 'STATIC' && (
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  )}
                </div>
                <p className="text-[11px] text-[#848D95] mt-1 leading-relaxed">
                  Unchanged code for printed stands or fixed reception screens.
                </p>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={(settings.qrMode ?? 'ROTATING') === 'ROTATING'}
                disabled={!canEdit}
                data-testid="qr-mode-rotating"
                onClick={() =>
                  setSettings({
                    ...settings,
                    qrMode: 'ROTATING',
                    qrTokenTtlSeconds: settings.qrTokenTtlSeconds === 30 ? 30 : 60,
                  })
                }
                className={`text-left rounded-xl p-3.5 border transition-colors cursor-pointer disabled:opacity-60 ${
                  (settings.qrMode ?? 'ROTATING') === 'ROTATING'
                    ? 'bg-emerald-500/12 border-emerald-500/45 text-[#F5F7F6]'
                    : 'bg-[#0B0D0F] border-[#22272B] text-[#9AA3AC] hover:border-[#303840]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F5F7F6]">Rotating QR</span>
                  {(settings.qrMode ?? 'ROTATING') === 'ROTATING' && (
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  )}
                </div>
                <p className="text-[11px] text-[#848D95] mt-1 leading-relaxed">
                  Refreshes automatically with expiring tokens to prevent sharing.
                </p>
              </button>
            </div>

            {(settings.qrMode ?? 'ROTATING') === 'ROTATING' && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <span className="text-xs text-[#A9B2BA]">Refresh Interval</span>
                <div
                  role="radiogroup"
                  aria-label="Rotating QR refresh interval"
                  className="grid grid-cols-2 gap-2 sm:w-56"
                >
                  {([30, 60] as const).map((secs) => {
                    const selected = (settings.qrTokenTtlSeconds || 60) === secs;
                    return (
                      <button
                        key={secs}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={!canEdit}
                        data-testid={`qr-ttl-${secs}`}
                        onClick={() => setSettings({ ...settings, qrTokenTtlSeconds: secs })}
                        className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold font-mono border transition-colors cursor-pointer disabled:opacity-60 ${
                          selected
                            ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                            : 'bg-[#0B0D0F] border-[#22272B] text-[#9AA3AC] hover:text-[#E5EAE8]'
                        }`}
                      >
                        {secs} seconds
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <label className="flex items-center gap-2.5 text-xs text-[#CFD5DB] cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={settings.allowMultipleCheckInsPerDay}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    allowMultipleCheckInsPerDay: e.target.checked,
                  })
                }
                className="accent-emerald-500 shrink-0"
              />
              <span>Allow multiple check-ins per member per day</span>
            </label>

            <label className="flex items-start gap-2.5 text-xs text-[#CFD5DB] cursor-pointer pt-1">
              <input
                type="checkbox"
                data-testid="settings-allow-partial-activation"
                disabled={!canEdit}
                checked={Boolean(settings.allowPartialPaymentActivation)}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    allowPartialPaymentActivation: e.target.checked,
                  })
                }
                className="accent-emerald-500 shrink-0 mt-0.5"
              />
              <span>
                <span className="font-medium text-[#E5EAE8]">
                  Allow partially paid memberships to activate before full payment
                </span>
                <span className="block text-[11px] text-[#7E8790] mt-0.5">
                  Disabled by default. When disabled, partially paid members remain Pending
                  Payment and cannot check in until full verified payment is received.
                </span>
              </span>
            </label>

            {savedMsg && (
              <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{savedMsg}</span>
              </p>
            )}
            {error && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5">
                {error}
              </p>
            )}
            {canEdit && (
              <button
                type="submit"
                disabled={saving}
                className="w-full sm:w-auto min-h-[42px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04140A] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{saving ? 'Saving...' : 'Save Kiosk Settings'}</span>
              </button>
            )}
          </form>
        )}
      </section>

      {/* 4. Member Announcements */}
      <section className="rounded-2xl bg-[#111315] border border-[#22272B] overflow-hidden">
        <button
          type="button"
          aria-expanded={openSection === 'announcements'}
          onClick={() => toggleSection('announcements')}
          className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#15191D] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center shrink-0">
              <Megaphone className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#F5F7F6]">Member Announcements</h2>
              <p className="text-xs text-[#8C949C] truncate">
                {announcements.length} published for this gym&apos;s Member Portal
              </p>
            </div>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-[#848D95] transition-transform shrink-0 ${
              openSection === 'announcements' ? 'rotate-180' : ''
            }`}
          />
        </button>

        {openSection === 'announcements' && (
          <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-[#1E2328] space-y-4">
            {canEdit && (
              <form onSubmit={handlePublishAnnouncement} className="space-y-3">
                <input
                  required
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="Announcement title"
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
                <textarea
                  required
                  rows={3}
                  value={annBody}
                  onChange={(e) => setAnnBody(e.target.value)}
                  placeholder="Broadcast a message to this gym's members..."
                  className="w-full p-3.5 rounded-xl bg-[#0B0D0F] border border-[#242A2F] text-sm text-[#F5F7F6]"
                />
                {annSuccess && (
                  <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{annSuccess}</span>
                  </p>
                )}
                {annError && (
                  <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5">
                    {annError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={publishing}
                  className="w-full sm:w-auto min-h-[42px] px-4 rounded-xl bg-[#1A2026] hover:bg-[#232B33] disabled:opacity-50 border border-[#28313A] text-xs font-semibold text-emerald-400 cursor-pointer"
                >
                  {publishing ? 'Publishing...' : 'Publish to Member Portal'}
                </button>
              </form>
            )}
            <div className="divide-y divide-[#1E2226]">
              {announcements.length === 0 ? (
                <p className="py-3 text-xs text-[#7E8790]">No announcements published yet.</p>
              ) : (
                announcements.map((a) => (
                  <div key={a.id} className="py-3">
                    <p className="text-sm font-medium text-[#F5F7F6] break-words">{a.title}</p>
                    <p className="text-xs text-[#848D95] mt-1 break-words">{a.body}</p>
                    <p className="text-[11px] font-mono text-[#68717A] mt-1">
                      {a.publishedAt} · {a.authorName}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </section>

      {/* 5. WhatsApp Automation */}
      {canShowWhatsApp && (
        <section className="rounded-2xl bg-[#111315] border border-[#22272B] overflow-hidden">
          <button
            type="button"
            aria-expanded={openSection === 'whatsappAutomation'}
            onClick={() => toggleSection('whatsappAutomation')}
            className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#15191D] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center shrink-0">
                <MessageSquare className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-[#F5F7F6]">WhatsApp Automation</h2>
                <p className="text-xs text-[#8C949C] truncate">
                  Expiry reminders, expired notices, payment due reminders &amp; birthday wishes
                </p>
              </div>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-[#848D95] transition-transform shrink-0 ${
                openSection === 'whatsappAutomation' ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openSection === 'whatsappAutomation' && (
            <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-[#1E2328]">
              <GymWhatsAppAutomationSettings
                gymId={gymId}
                canEdit={canEdit}
                entitled={whatsappEntitled}
                onNavigateSubscription={onNavigateSubscription}
              />
            </div>
          )}
        </section>
      )}
    </div>
  );
}
