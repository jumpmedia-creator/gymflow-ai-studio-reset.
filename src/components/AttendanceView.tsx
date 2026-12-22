import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flame,
} from 'lucide-react';
import type { AttendanceMetrics, AttendanceRecord } from '../types/gymflow';
import {
  buildMonthCalendar,
  buildStreakBreakdown,
  formatDisplayDate,
  shiftDateIso,
} from '../utils/checkinService';

interface AttendanceViewProps {
  records: AttendanceRecord[];
  metrics: AttendanceMetrics;
  todayIso: string;
}

type HistoryFilter = 'all' | 'month' | 'week';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function AttendanceView({
  records,
  metrics,
  todayIso,
}: AttendanceViewProps) {
  const [todayYear, todayMonth] = todayIso.split('-').map(Number);
  const [viewYear, setViewYear] = useState(todayYear);
  const [viewMonthIndex, setViewMonthIndex] = useState(todayMonth - 1);
  const [selectedDateIso, setSelectedDateIso] = useState<string>(
    metrics.todayRecord?.dateIso ??
      metrics.lastCheckInRecord?.dateIso ??
      todayIso
  );
  const [filter, setFilter] = useState<HistoryFilter>('all');

  const calendarCells = useMemo(
    () => buildMonthCalendar(viewYear, viewMonthIndex, records, todayIso),
    [viewYear, viewMonthIndex, records, todayIso]
  );

  const streakBreakdown = useMemo(
    () => buildStreakBreakdown(records, todayIso),
    [records, todayIso]
  );

  const monthLabel = useMemo(() => {
    const dt = new Date(viewYear, viewMonthIndex, 1);
    return dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }, [viewYear, viewMonthIndex]);

  const selectedCell = useMemo(
    () => calendarCells.find((c) => c.dateIso === selectedDateIso) ?? null,
    [calendarCells, selectedDateIso]
  );

  const filteredRecords = useMemo(() => {
    const sorted = [...records].sort((a, b) => b.timestampMs - a.timestampMs);
    if (filter === 'month') {
      const monthPrefix = todayIso.slice(0, 7);
      return sorted.filter((r) => r.dateIso.startsWith(monthPrefix));
    }
    if (filter === 'week') {
      const weekStart = shiftDateIso(todayIso, -6);
      return sorted.filter((r) => r.dateIso >= weekStart && r.dateIso <= todayIso);
    }
    return sorted;
  }, [records, filter, todayIso]);

  const handleSelectDate = (dateIso: string) => {
    setSelectedDateIso(dateIso);
    const [y, m] = dateIso.split('-').map(Number);
    if (y !== viewYear || m - 1 !== viewMonthIndex) {
      setViewYear(y);
      setViewMonthIndex(m - 1);
    }
  };

  const handlePrevMonth = () => {
    if (viewMonthIndex === 0) {
      setViewYear((y) => y - 1);
      setViewMonthIndex(11);
    } else {
      setViewMonthIndex((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonthIndex === 11) {
      setViewYear((y) => y + 1);
      setViewMonthIndex(0);
    } else {
      setViewMonthIndex((m) => m + 1);
    }
  };

  const streakSummaryRange = useMemo(() => {
    if (
      streakBreakdown.streakCount === 0 ||
      !streakBreakdown.streakStartDateIso ||
      !streakBreakdown.streakEndDateIso
    ) {
      return 'Check in today to start a new streak';
    }
    const startLabel = formatDisplayDate(
      streakBreakdown.streakStartDateIso,
      todayIso
    );
    const endLabel = formatDisplayDate(
      streakBreakdown.streakEndDateIso,
      todayIso
    );
    if (streakBreakdown.streakCount === 1) {
      return `Started ${endLabel}`;
    }
    return `${startLabel} – ${endLabel}`;
  }, [streakBreakdown, todayIso]);

  return (
    <div className="space-y-6 md:space-y-8">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-[-0.025em] text-[#F5F7F6]">
          Attendance
        </h1>
        <p className="text-sm text-[#8C949C] mt-1">
          Track your monthly visits, weekly consistency, and verified club check-ins.
        </p>
      </div>

      {/* 3 Core Metrics Strip */}
      <section
        aria-label="Attendance metrics"
        className="rounded-3xl bg-[#111315] border border-[#22272B] grid grid-cols-3 divide-x divide-[#1E2226]"
      >
        <div className="p-4 sm:p-6">
          <p className="text-xs text-[#848D95]">Monthly</p>
          <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1.5 leading-none">
            {metrics.monthlyCount}
          </p>
          <p className="text-xs text-[#737C84] mt-1.5">This month</p>
        </div>

        <div className="p-4 sm:p-6">
          <p className="text-xs text-[#848D95]">Weekly</p>
          <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#F5F7F6] mt-1.5 leading-none">
            {metrics.weeklyCount}
          </p>
          <p className="text-xs text-[#737C84] mt-1.5">Last 7 days</p>
        </div>

        <div className="p-4 sm:p-6">
          <div className="flex items-center justify-between gap-1">
            <p className="text-xs text-[#848D95]">Streak</p>
            <Flame className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
          </div>
          <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-emerald-400 mt-1.5 leading-none">
            {metrics.currentStreak}
          </p>
          <p className="text-xs text-[#737C84] mt-1.5">
            {metrics.currentStreak === 1 ? 'Day row' : 'Days in a row'}
          </p>
        </div>
      </section>

      {/* Active Streak Visual Breakdown */}
      <section
        aria-labelledby="streak-breakdown-heading"
        className="rounded-3xl bg-[#111315] border border-[#22272B] p-5 sm:p-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5 pb-5 border-b border-[#1E2226]">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <h2
              id="streak-breakdown-heading"
              className="text-base font-semibold text-[#F5F7F6]"
            >
              Current Streak Breakdown
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8C949C]">
            <span className="font-mono tabular-nums font-medium text-emerald-400">
              {streakBreakdown.streakCount}{' '}
              {streakBreakdown.streakCount === 1 ? 'day' : 'days'} active
            </span>
            <span aria-hidden="true" className="text-[#4B535B]">
              ·
            </span>
            <span>{streakSummaryRange}</span>
            {streakBreakdown.earlierStreakDays > 0 && (
              <>
                <span aria-hidden="true" className="text-[#4B535B]">
                  ·
                </span>
                <span className="font-mono tabular-nums text-[#C9D1D7]">
                  +{streakBreakdown.earlierStreakDays} earlier
                </span>
              </>
            )}
          </div>
        </div>

        {/* 7-Day Rolling Streak Strip */}
        <div
          role="group"
          aria-label="Days contributing to current streak"
          className="mt-5 grid grid-cols-7 gap-1.5 sm:gap-3"
        >
          {streakBreakdown.days.map((day, index) => {
            const prevDay = index > 0 ? streakBreakdown.days[index - 1] : null;
            const nextDay =
              index < streakBreakdown.days.length - 1
                ? streakBreakdown.days[index + 1]
                : null;
            const connectLeft = Boolean(day.inStreak && prevDay?.inStreak);
            const connectRight = Boolean(day.inStreak && nextDay?.inStreak);
            const isSelected = day.dateIso === selectedDateIso;

            const statusDescriptor = day.inStreak
              ? `part of active streak, checked in at ${day.record?.checkInTime ?? ''}`
              : day.isPendingToday
                ? 'today, scan to extend streak'
                : day.visited
                  ? `visited at ${day.record?.checkInTime ?? ''}, outside current streak`
                  : 'rest day';

            return (
              <button
                key={day.dateIso}
                type="button"
                onClick={() => handleSelectDate(day.dateIso)}
                aria-label={`${day.weekdayShort} ${day.dayNumber}, ${statusDescriptor}`}
                aria-pressed={isSelected}
                className={`group relative flex flex-col items-center py-2.5 px-1 rounded-2xl transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                  isSelected
                    ? 'bg-[#181D21]'
                    : 'hover:bg-[#15191C]'
                }`}
              >
                {/* Weekday label */}
                <span
                  className={`text-[11px] font-medium tracking-tight ${
                    day.inStreak
                      ? 'text-emerald-400'
                      : day.isToday
                        ? 'text-[#E5EAE8]'
                        : 'text-[#737C84]'
                  }`}
                >
                  {day.weekdayShort}
                </span>

                {/* Node + horizontal consecutive streak connector rail */}
                <div className="relative w-full flex items-center justify-center my-2.5">
                  {connectLeft && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 right-1/2 top-1/2 -translate-y-1/2 h-[2px] bg-emerald-500/45 -ml-1 sm:-ml-2"
                    />
                  )}
                  {connectRight && (
                    <span
                      aria-hidden="true"
                      className="absolute left-1/2 right-0 top-1/2 -translate-y-1/2 h-[2px] bg-emerald-500/45 -mr-1 sm:-mr-2"
                    />
                  )}

                  <span
                    aria-hidden="true"
                    className={`relative z-10 w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition-colors ${
                      day.inStreak
                        ? 'bg-emerald-500 text-[#05140B]'
                        : day.isPendingToday
                          ? 'bg-[#121619] border border-dashed border-emerald-500/60 text-emerald-400'
                          : day.visited
                            ? 'bg-[#1D2328] border border-[#2F373E] text-[#9AA3AC]'
                            : 'bg-[#15181B] border border-[#23282D] text-[#4C545C]'
                    }`}
                  >
                    {day.inStreak ? (
                      <Check className="w-4 h-4" strokeWidth={2.75} />
                    ) : day.isPendingToday ? (
                      <span className="font-mono text-[11px] font-semibold tabular-nums">
                        +{streakBreakdown.streakCount + 1}
                      </span>
                    ) : day.visited ? (
                      <Check className="w-3.5 h-3.5" strokeWidth={2.2} />
                    ) : (
                      <span className="w-2 h-[1.5px] rounded-full bg-[#3A4148]" />
                    )}
                  </span>
                </div>

                {/* Day number */}
                <span
                  className={`font-mono text-xs tabular-nums ${
                    day.inStreak
                      ? 'text-[#F5F7F6] font-semibold'
                      : day.isToday
                        ? 'text-emerald-400 font-semibold'
                        : 'text-[#6E7780]'
                  }`}
                >
                  {day.dayNumber}
                </span>

                {/* Compact secondary cue */}
                <span className="text-[10px] text-[#737C84] mt-0.5 truncate max-w-full">
                  {day.isToday
                    ? 'Today'
                    : day.inStreak
                      ? 'Streak'
                      : day.visited
                        ? 'Visited'
                        : 'Rest'}
                </span>
              </button>
            );
          })}
        </div>

        {/* Clean Unboxed Status Footer */}
        <div className="mt-4 pt-3.5 border-t border-[#1E2226] flex flex-wrap items-center justify-between gap-2 text-xs text-[#848D95]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-full bg-emerald-500"
              />
              <span>Active streak day</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-full bg-[#1D2328] border border-[#2F373E]"
              />
              <span>Earlier visit</span>
            </span>
            {!streakBreakdown.checkedInToday && (
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-full border border-dashed border-emerald-500/70"
                />
                <span>Scan today to reach day {streakBreakdown.streakCount + 1}</span>
              </span>
            )}
          </div>

          {streakBreakdown.checkedInToday && (
            <span className="text-emerald-400 font-medium">
              Today’s streak day locked in
            </span>
          )}
        </div>
      </section>

      {/* Main Split: Calendar + History Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Monthly Attendance Calendar */}
        <section
          aria-labelledby="calendar-heading"
          className="lg:col-span-5 rounded-3xl bg-[#111315] border border-[#22272B] p-5 sm:p-6"
        >
          <div className="flex items-center justify-between gap-2 mb-5">
            <h2
              id="calendar-heading"
              className="text-base font-semibold text-[#F5F7F6]"
            >
              {monthLabel}
            </h2>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handlePrevMonth}
                aria-label="Previous month"
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-[#1B1F23] text-[#9AA3AC] hover:text-[#F5F7F6] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleNextMonth}
                aria-label="Next month"
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-[#1B1F23] text-[#9AA3AC] hover:text-[#F5F7F6] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center mb-2">
            {WEEKDAY_LABELS.map((day) => (
              <span
                key={day}
                className="text-[11px] font-medium text-[#6F7880] py-1"
              >
                {day}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {calendarCells.map((cell) => {
              const hasVisit = Boolean(cell.record);
              const isSelected = cell.dateIso === selectedDateIso;

              return (
                <button
                  key={cell.dateIso}
                  type="button"
                  onClick={() => setSelectedDateIso(cell.dateIso)}
                  aria-label={`${cell.dateIso}${
                    hasVisit ? `, checked in at ${cell.record?.checkInTime}` : ', no check-in'
                  }`}
                  aria-pressed={isSelected}
                  className={`aspect-square min-h-[38px] rounded-xl font-mono text-xs tabular-nums flex flex-col items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    !cell.inCurrentMonth
                      ? 'text-[#3F464D]'
                      : hasVisit
                        ? isSelected
                          ? 'bg-emerald-500 text-[#05140B] font-bold'
                          : 'bg-emerald-500/18 text-emerald-300 font-semibold hover:bg-emerald-500/28'
                        : isSelected
                          ? 'bg-[#22282E] text-[#F5F7F6] font-semibold'
                          : cell.isToday
                            ? 'border border-[#47515A] text-[#F5F7F6] font-semibold hover:bg-[#1A1F24]'
                            : 'text-[#9AA3AC] hover:bg-[#181C20]'
                  }`}
                >
                  <span>{cell.dayNumber}</span>
                </button>
              );
            })}
          </div>

          {/* Subtle Calendar Key */}
          <div className="mt-4 flex items-center gap-4 text-[11px] text-[#7E8790]">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-[4px] bg-emerald-500/35 border border-emerald-500/50"
              />
              <span>Checked in</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-[4px] border border-[#47515A]"
              />
              <span>Today</span>
            </span>
          </div>

          {/* Selected Day Detail */}
          <div className="mt-4 pt-4 border-t border-[#1E2226]">
            {selectedCell?.record ? (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-[#848D95]">
                    {formatDisplayDate(selectedCell.dateIso, todayIso)}
                  </p>
                  <p className="text-sm font-semibold text-[#F5F7F6] truncate mt-0.5">
                    {selectedCell.record.gymName}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-mono tabular-nums font-semibold text-emerald-400">
                    {selectedCell.record.checkInTime}
                  </p>
                  <p className="text-[11px] text-[#7E8790]">Verified</p>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 text-xs text-[#7E8790]">
                <span>{formatDisplayDate(selectedDateIso, todayIso)}</span>
                <span>No check-in recorded</span>
              </div>
            )}
          </div>
        </section>

        {/* Attendance History Timeline */}
        <section
          aria-labelledby="history-heading"
          className="lg:col-span-7 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              id="history-heading"
              className="text-base font-semibold text-[#F5F7F6]"
            >
              Attendance History
            </h2>

            <div
              role="group"
              aria-label="Filter attendance history"
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#131618] border border-[#22272B]"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'month', label: 'This Month' },
                  { id: 'week', label: 'This Week' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilter(opt.id)}
                  aria-pressed={filter === opt.id}
                  className={`px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    filter === opt.id
                      ? 'bg-[#22282E] text-[#F5F7F6]'
                      : 'text-[#848D95] hover:text-[#D5DBE0]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-3xl bg-[#111315] border border-[#22272B] divide-y divide-[#1D2125]">
            {filteredRecords.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-[#848D95]">
                No check-ins recorded for this period.
              </div>
            ) : (
              filteredRecords.map((rec) => (
                <div
                  key={rec.id}
                  className="px-5 py-4 flex items-center justify-between gap-4 hover:bg-[#15181B] transition-colors first:rounded-t-3xl last:rounded-b-3xl"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-sm font-semibold text-[#F5F7F6]">
                        {formatDisplayDate(rec.dateIso, todayIso)}
                      </span>
                      <span aria-hidden="true" className="text-[#4B535B]">
                        ·
                      </span>
                      <span className="text-sm font-mono tabular-nums text-[#C9D1D7]">
                        {rec.checkInTime}
                      </span>
                    </div>
                    <p className="text-xs text-[#848D95] mt-1 truncate">
                      {rec.gymName}
                    </p>
                  </div>

                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{rec.status}</span>
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
