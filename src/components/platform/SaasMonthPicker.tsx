import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  formatBillingMonthLabel,
  formatBillingMonthShortLabel,
  normalizeSelectedBillingMonth,
} from '../../services/calculations/saasBillingCalculations';

interface SaasMonthPickerProps {
  /** Selected month in `YYYY-MM` format, or `null` for All Time. */
  value: string | null;
  /** Default anchor year when opening picker from All Time (derived from platform date). */
  defaultYear: number;
  /** Optional set of `YYYY-MM` strings that contain recorded transactions (subtle dot cue). */
  activeMonths?: ReadonlySet<string>;
  onChange: (nextMonthYm: string | null) => void;
}

const MONTH_OPTIONS = [
  { num: '01', short: 'Jan', full: 'January' },
  { num: '02', short: 'Feb', full: 'February' },
  { num: '03', short: 'Mar', full: 'March' },
  { num: '04', short: 'Apr', full: 'April' },
  { num: '05', short: 'May', full: 'May' },
  { num: '06', short: 'Jun', full: 'June' },
  { num: '07', short: 'Jul', full: 'July' },
  { num: '08', short: 'Aug', full: 'August' },
  { num: '09', short: 'Sep', full: 'September' },
  { num: '10', short: 'Oct', full: 'October' },
  { num: '11', short: 'Nov', full: 'November' },
  { num: '12', short: 'Dec', full: 'December' },
] as const;

export function SaasMonthPicker({
  value,
  defaultYear,
  activeMonths,
  onChange,
}: SaasMonthPickerProps) {
  const normalizedValue = normalizeSelectedBillingMonth(value);
  const [open, setOpen] = useState(false);
  const [displayYear, setDisplayYear] = useState<number>(() =>
    normalizedValue ? Number(normalizedValue.slice(0, 4)) : defaultYear
  );
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (normalizedValue) {
      setDisplayYear(Number(normalizedValue.slice(0, 4)));
    }
  }, [normalizedValue]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const activeLabelShort = useMemo(
    () => formatBillingMonthShortLabel(normalizedValue),
    [normalizedValue]
  );

  const activeLabelLong = useMemo(
    () => formatBillingMonthLabel(normalizedValue),
    [normalizedValue]
  );

  const handleSelectMonth = (monthNum: string) => {
    onChange(`${displayYear}-${monthNum}`);
    setOpen(false);
  };

  const handleSelectAllTime = () => {
    onChange(null);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative inline-flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        data-testid="billing-month-picker-btn"
        aria-label={`Filter payments by month (currently ${activeLabelLong})`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (!open) {
            setDisplayYear(
              normalizedValue ? Number(normalizedValue.slice(0, 4)) : defaultYear
            );
          }
          setOpen((prev) => !prev);
        }}
        className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
          normalizedValue
            ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20'
            : 'bg-[#0B0D0F] border-[#242A2F] text-[#D6DCE2] hover:border-[#343C44] hover:text-[#F5F7F6]'
        }`}
      >
        <Calendar
          className={`w-4 h-4 shrink-0 ${
            normalizedValue ? 'text-emerald-400' : 'text-[#7E8790]'
          }`}
          aria-hidden="true"
        />
        <span data-testid="billing-month-active-label">{activeLabelShort}</span>
      </button>

      {normalizedValue && (
        <button
          type="button"
          data-testid="billing-month-clear-btn"
          aria-label="Reset month filter to All Time"
          title="Return to All Time"
          onClick={handleSelectAllTime}
          className="min-h-[44px] min-w-[38px] px-2 rounded-xl bg-[#0B0D0F] hover:bg-[#1A2026] border border-[#242A2F] text-[#9AA3AC] hover:text-[#F5F7F6] inline-flex items-center justify-center transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}

      {open && (
        <div
          role="dialog"
          aria-label="Select billing month"
          data-testid="billing-month-popover"
          className="absolute left-0 sm:left-auto sm:right-0 top-[calc(100%+8px)] z-40 w-[272px] max-w-[calc(100vw-2rem)] rounded-2xl bg-[#121518] border border-[#262C32] p-3.5 shadow-[0_18px_48px_rgba(0,0,0,0.6)] space-y-3"
        >
          {/* Top row: All Time + Year Switcher */}
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#1E242A]">
            <button
              type="button"
              data-testid="billing-month-all-time-btn"
              onClick={handleSelectAllTime}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                normalizedValue === null
                  ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                  : 'bg-[#0B0D0F] border border-[#242A2F] text-[#CFD5DB] hover:border-[#343C44] hover:text-[#F5F7F6]'
              }`}
            >
              All Time
            </button>

            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                aria-label="Previous year"
                data-testid="billing-month-prev-year"
                onClick={() => setDisplayYear((y) => Math.max(2020, y - 1))}
                className="w-8 h-8 rounded-lg bg-[#0B0D0F] hover:bg-[#1A2026] border border-[#242A2F] text-[#CFD5DB] inline-flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <span
                data-testid="billing-month-display-year"
                className="w-12 text-center text-xs font-mono font-semibold text-[#F5F7F6] tabular-nums"
              >
                {displayYear}
              </span>
              <button
                type="button"
                aria-label="Next year"
                data-testid="billing-month-next-year"
                onClick={() => setDisplayYear((y) => Math.min(2035, y + 1))}
                className="w-8 h-8 rounded-lg bg-[#0B0D0F] hover:bg-[#1A2026] border border-[#242A2F] text-[#CFD5DB] inline-flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* 4x3 Month Grid */}
          <div className="grid grid-cols-3 gap-1.5">
            {MONTH_OPTIONS.map((m) => {
              const ym = `${displayYear}-${m.num}`;
              const isSelected = normalizedValue === ym;
              const hasActivity = Boolean(activeMonths?.has(ym));
              return (
                <button
                  key={ym}
                  type="button"
                  data-testid={`billing-month-option-${ym}`}
                  aria-label={`${m.full} ${displayYear}`}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectMonth(m.num)}
                  className={`relative min-h-[38px] rounded-xl text-xs font-semibold transition-colors cursor-pointer inline-flex items-center justify-center gap-1 ${
                    isSelected
                      ? 'bg-emerald-500 text-[#04140A]'
                      : 'bg-[#0B0D0F] border border-[#1E242A] text-[#CFD5DB] hover:bg-[#181E24] hover:text-[#F5F7F6]'
                  }`}
                >
                  <span>{m.short}</span>
                  {hasActivity && !isSelected && (
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-emerald-400"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
