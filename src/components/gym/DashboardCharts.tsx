import { useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  PieChart,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  AnalyticsGranularity,
  AttendancePerformanceAnalytics,
  AttendanceTrendAnalytics,
  MembershipDetailedCategory,
  MembershipDistributionAnalytics,
  MembershipGrowthAnalytics,
  PaymentOverviewAnalytics,
  PaymentOverviewCategory,
  RevenueTrendAnalytics,
} from '../../services/calculations/dashboardAnalyticsCalculations';
import { formatCurrencyMinor } from '../../services/calculations/paymentCalculations';
import { formatDisplayDate } from '../../services/calculations/dateCalculations';

function formatCompactMinor(minor: number, currency = 'INR'): string {
  const absMajor = Math.abs(minor) / 100;
  const sign = minor < 0 ? '-' : '';
  const sym = currency === 'INR' ? '₹' : '$';
  if (absMajor >= 100000) {
    return `${sign}${sym}${(absMajor / 100000).toFixed(absMajor >= 1000000 ? 0 : 1)}L`;
  }
  if (absMajor >= 1000) {
    return `${sign}${sym}${(absMajor / 1000).toFixed(absMajor >= 10000 ? 0 : 1)}k`;
  }
  return `${sign}${sym}${Math.round(absMajor)}`;
}

function getTickIndices(length: number, maxTicks = 6): Set<number> {
  const indices = new Set<number>();
  if (length <= 0) return indices;
  if (length <= maxTicks) {
    for (let i = 0; i < length; i += 1) indices.add(i);
    return indices;
  }
  const step = Math.ceil((length - 1) / (maxTicks - 1));
  for (let i = 0; i < length; i += step) indices.add(i);
  indices.add(length - 1);
  return indices;
}

const GRANULARITY_OPTIONS: Array<{
  value: AnalyticsGranularity;
  label: string;
}> = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
];

function GranularityToggle({
  value,
  onChange,
  disabled,
  ariaLabel,
  testIdPrefix,
}: {
  value: AnalyticsGranularity;
  onChange: (next: AnalyticsGranularity) => void;
  disabled?: boolean;
  ariaLabel: string;
  testIdPrefix: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex items-center rounded-lg bg-[#0D1013] border border-[#1E2328] p-0.5 shrink-0"
    >
      {GRANULARITY_OPTIONS.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            data-testid={`${testIdPrefix}-${opt.value}`}
            onClick={() => onChange(opt.value)}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
              active
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'text-[#848D95] hover:text-[#E5EAE8]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/* ============================================================================
 * A. REVENUE TREND CHART (Interactive Area / Line Chart)
 * ========================================================================== */

interface RevenueTrendChartProps {
  data: RevenueTrendAnalytics;
  currency: string;
  outstandingDuesMinor?: number;
  loading?: boolean;
  onGranularityChange: (granularity: AnalyticsGranularity) => void;
}

export function RevenueTrendChart({
  data,
  currency,
  outstandingDuesMinor,
  loading,
  onGranularityChange,
}: RevenueTrendChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const points = data.points;
  const hasActivity =
    data.totalPaymentCount > 0 || data.totalRefundCount > 0;

  const width = 560;
  const height = 215;
  const padLeft = 56;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const { minVal, maxVal, yTicks } = useMemo(() => {
    let min = 0;
    let max = 0;
    for (const p of points) {
      if (p.netMinor < min) min = p.netMinor;
      if (p.grossMinor > max) max = p.grossMinor;
      if (p.netMinor > max) max = p.netMinor;
    }
    const safeMax = max <= 0 ? 100000 : Math.ceil((max * 1.15) / 10000) * 10000;
    const safeMin = min < 0 ? Math.floor((min * 1.15) / 10000) * 10000 : 0;
    const steps = 4;
    const ticks: number[] = [];
    for (let i = 0; i <= steps; i += 1) {
      ticks.push(safeMin + ((safeMax - safeMin) * i) / steps);
    }
    return { minVal: safeMin, maxVal: safeMax, yTicks: ticks };
  }, [points]);

  const toX = (idx: number) =>
    points.length <= 1
      ? padLeft + plotW / 2
      : padLeft + (idx / (points.length - 1)) * plotW;

  const toY = (val: number) => {
    const ratio = (val - minVal) / Math.max(1, maxVal - minVal);
    return padTop + plotH - ratio * plotH;
  };

  const zeroY = toY(0);

  const netLinePath = useMemo(() => {
    if (points.length === 0) return '';
    return points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)} ${toY(p.netMinor).toFixed(1)}`)
      .join(' ');
  }, [points, minVal, maxVal]);

  const grossLinePath = useMemo(() => {
    if (points.length === 0 || data.totalRefundsMinor <= 0) return '';
    return points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)} ${toY(p.grossMinor).toFixed(1)}`)
      .join(' ');
  }, [points, minVal, maxVal, data.totalRefundsMinor]);

  const netAreaPath = useMemo(() => {
    if (points.length === 0) return '';
    const firstX = toX(0).toFixed(1);
    const lastX = toX(points.length - 1).toFixed(1);
    return `${netLinePath} L ${lastX} ${zeroY.toFixed(1)} L ${firstX} ${zeroY.toFixed(1)} Z`;
  }, [netLinePath, points.length, zeroY]);

  const xTickSet = useMemo(() => getTickIndices(points.length, 6), [points.length]);
  const activePoint =
    hoveredIdx !== null && points[hoveredIdx] ? points[hoveredIdx] : null;
  const activeXPercent =
    hoveredIdx !== null && points.length > 0
      ? (toX(hoveredIdx) / width) * 100
      : 50;

  return (
    <section
      data-testid="chart-revenue-trend"
      aria-label="Revenue trend chart"
      className="h-full rounded-2xl bg-[#111315] border border-[#1E2328] p-4 sm:p-5 flex flex-col gap-3.5 min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <TrendingUp
            className="w-4 h-4 text-emerald-400 shrink-0"
            aria-hidden="true"
          />
          <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6] truncate">
            Revenue Trend
          </h2>
        </div>
        <GranularityToggle
          value={data.granularity}
          onChange={onGranularityChange}
          disabled={loading}
          ariaLabel="Revenue chart granularity"
          testIdPrefix="revenue-granularity"
        />
      </div>

      {/* Compact Metric Reconciliation Strip */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs border-b border-[#1A1F24] pb-3">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[#7E8790]">Net</span>
          <span
            data-testid="revenue-trend-net-total"
            className="font-mono tabular-nums font-semibold text-emerald-400"
          >
            {formatCurrencyMinor(data.totalNetMinor, currency)}
          </span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[#7E8790]">Gross</span>
          <span
            data-testid="revenue-trend-gross-total"
            className="font-mono tabular-nums font-medium text-[#E5EAE8]"
          >
            {formatCurrencyMinor(data.totalGrossMinor, currency)}
          </span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[#7E8790]">Refunds</span>
          <span
            data-testid="revenue-trend-refunds-total"
            className={`font-mono tabular-nums font-medium ${
              data.totalRefundsMinor > 0 ? 'text-amber-400' : 'text-[#848D95]'
            }`}
          >
            {formatCurrencyMinor(data.totalRefundsMinor, currency)}
          </span>
        </div>
        {typeof outstandingDuesMinor === 'number' && (
          <div className="flex items-baseline gap-1.5">
            <span className="text-[#7E8790]">Dues</span>
            <span
              data-testid="revenue-trend-dues-total"
              className={`font-mono tabular-nums font-medium ${
                outstandingDuesMinor > 0 ? 'text-amber-300' : 'text-[#848D95]'
              }`}
            >
              {formatCurrencyMinor(outstandingDuesMinor, currency)}
            </span>
          </div>
        )}
        <span className="text-[#6E7780] font-mono tabular-nums ml-auto">
          {data.totalPaymentCount} {data.totalPaymentCount === 1 ? 'payment' : 'payments'}
        </span>
      </div>

      {!hasActivity ? (
        <div
          data-testid="revenue-trend-empty"
          className="h-48 flex flex-col items-center justify-center text-center rounded-xl bg-[#0D1013] border border-[#1A1F24] px-4"
        >
          <TrendingUp className="w-5 h-5 text-[#4E565E] mb-2" aria-hidden="true" />
          <p className="text-xs font-medium text-[#9AA3AC]">
            No completed payments in this date range
          </p>
          <p className="text-[11px] text-[#6E7780] mt-0.5">
            Try expanding the date range or record a member payment.
          </p>
        </div>
      ) : (
        <div
          className="relative w-full select-none"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-48 sm:h-52 overflow-visible"
            role="img"
            aria-label={`Revenue trend showing net ${formatCurrencyMinor(data.totalNetMinor, currency)} across ${points.length} ${data.granularity} periods`}
          >
            <defs>
              <linearGradient id="gymflow-rev-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#10B981" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Horizontal Gridlines + Y-axis labels */}
            {yTicks.map((tick, i) => {
              const y = toY(tick);
              return (
                <g key={i}>
                  <line
                    x1={padLeft}
                    x2={width - padRight}
                    y1={y}
                    y2={y}
                    stroke={tick === 0 ? '#2A3138' : '#1A1F24'}
                    strokeWidth={tick === 0 ? 1 : 0.75}
                    strokeDasharray={tick === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-[#7E8790] text-[12px] font-mono"
                  >
                    {formatCompactMinor(tick, currency)}
                  </text>
                </g>
              );
            })}

            {/* Area Fill */}
            <path d={netAreaPath} fill="url(#gymflow-rev-area)" />

            {/* Optional Gross Dashed Line when refunds exist */}
            {grossLinePath && (
              <path
                d={grossLinePath}
                fill="none"
                stroke="#94A3B8"
                strokeWidth="1.25"
                strokeDasharray="4 3"
                strokeOpacity="0.6"
              />
            )}

            {/* Net Collections Line */}
            <path
              d={netLinePath}
              fill="none"
              stroke="#10B981"
              strokeWidth="2.4"
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* Crisp markers on non-zero collection points */}
            {points.map((p, idx) =>
              p.netMinor !== 0 ? (
                <circle
                  key={`pt-${p.key}`}
                  cx={toX(idx)}
                  cy={toY(p.netMinor)}
                  r={hoveredIdx === idx ? 4.5 : 2.5}
                  fill="#10B981"
                  stroke="#111315"
                  strokeWidth="1.2"
                />
              ) : null
            )}

            {/* Refund markers on buckets with refunds */}
            {points.map((p, idx) =>
              p.refundsMinor > 0 ? (
                <circle
                  key={`ref-${p.key}`}
                  cx={toX(idx)}
                  cy={zeroY}
                  r={3}
                  fill="#F59E0B"
                  stroke="#111315"
                  strokeWidth="1.2"
                />
              ) : null
            )}

            {/* Vertical Crosshair on Hover */}
            {hoveredIdx !== null && points[hoveredIdx] && (
              <g>
                <line
                  x1={toX(hoveredIdx)}
                  x2={toX(hoveredIdx)}
                  y1={padTop}
                  y2={padTop + plotH}
                  stroke="#3A434C"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={toX(hoveredIdx)}
                  cy={toY(points[hoveredIdx].netMinor)}
                  r={4.5}
                  fill="#10B981"
                  stroke="#0B0D0F"
                  strokeWidth="2"
                />
              </g>
            )}

            {/* Interactive Hit Columns */}
            {points.map((p, idx) => {
              const x = toX(idx);
              const colW =
                points.length <= 1 ? plotW : plotW / Math.max(1, points.length - 1);
              return (
                <rect
                  key={p.key}
                  x={Math.max(padLeft, x - colW / 2)}
                  y={padTop}
                  width={Math.max(8, colW)}
                  height={plotH}
                  fill="transparent"
                  className="cursor-pointer"
                  tabIndex={0}
                  aria-label={`${p.label}: Net ${formatCurrencyMinor(p.netMinor, currency)}, Gross ${formatCurrencyMinor(p.grossMinor, currency)}, Refunds ${formatCurrencyMinor(p.refundsMinor, currency)}`}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onFocus={() => setHoveredIdx(idx)}
                  onClick={() => setHoveredIdx(idx)}
                />
              );
            })}

            {/* X-axis Labels */}
            {points.map((p, idx) =>
              xTickSet.has(idx) ? (
                <text
                  key={`x-${p.key}`}
                  x={toX(idx)}
                  y={height - 6}
                  textAnchor={
                    idx === 0
                      ? 'start'
                      : idx === points.length - 1
                        ? 'end'
                        : 'middle'
                  }
                  className="fill-[#7E8790] text-[12px] font-mono"
                >
                  {p.label}
                </text>
              ) : null
            )}
          </svg>

          {/* Interactive Tooltip */}
          {activePoint && (
            <div
              data-testid="revenue-trend-tooltip"
              style={{
                left: `${Math.min(78, Math.max(22, activeXPercent))}%`,
              }}
              className="pointer-events-none absolute top-1 -translate-x-1/2 z-10 rounded-xl bg-[#0B0D0F]/95 border border-[#2B333B] px-3 py-2 shadow-lg min-w-[168px]"
            >
              <p className="text-[11px] font-semibold text-[#F5F7F6] font-mono">
                {activePoint.startDate === activePoint.endDate
                  ? formatDisplayDate(activePoint.startDate)
                  : `${formatDisplayDate(activePoint.startDate)} – ${formatDisplayDate(activePoint.endDate)}`}
              </p>
              <div className="mt-1 space-y-0.5 text-[11px] font-mono tabular-nums">
                <div className="flex justify-between gap-3">
                  <span className="text-[#848D95]">Gross</span>
                  <span className="text-[#E5EAE8]">
                    {formatCurrencyMinor(activePoint.grossMinor, currency)}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[#848D95]">Refunds</span>
                  <span
                    className={
                      activePoint.refundsMinor > 0
                        ? 'text-amber-400'
                        : 'text-[#6E7780]'
                    }
                  >
                    {formatCurrencyMinor(activePoint.refundsMinor, currency)}
                  </span>
                </div>
                <div className="flex justify-between gap-3 pt-0.5 border-t border-[#1E2328]">
                  <span className="text-emerald-300 font-semibold">Net</span>
                  <span className="text-emerald-400 font-semibold">
                    {formatCurrencyMinor(activePoint.netMinor, currency)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/* ============================================================================
 * B. ATTENDANCE ANALYTICS (Interactive Bar Chart + Trend)
 * ========================================================================== */

interface AttendanceAnalyticsChartProps {
  data: AttendanceTrendAnalytics;
  peakHoursLabel: string;
  loading?: boolean;
  onGranularityChange: (granularity: AnalyticsGranularity) => void;
}

export function AttendanceAnalyticsChart({
  data,
  peakHoursLabel,
  loading,
  onGranularityChange,
}: AttendanceAnalyticsChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const points = data.points;
  const width = 560;
  const height = 215;
  const padLeft = 36;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxCount = useMemo(() => {
    const raw = Math.max(0, ...points.map((p) => p.checkIns));
    if (raw <= 4) return 4;
    return Math.ceil(raw / 4) * 4;
  }, [points]);

  const yTicks = [0, maxCount / 2, maxCount];
  const slotW = plotW / Math.max(1, points.length);
  const barW = Math.max(3, Math.min(26, slotW * 0.68));
  const xTickSet = useMemo(() => getTickIndices(points.length, 6), [points.length]);

  const toBarX = (idx: number) => padLeft + idx * slotW + (slotW - barW) / 2;
  const toCenterX = (idx: number) => padLeft + idx * slotW + slotW / 2;
  const toY = (val: number) => padTop + plotH - (val / Math.max(1, maxCount)) * plotH;

  const activePoint =
    hoveredIdx !== null && points[hoveredIdx] ? points[hoveredIdx] : null;
  const activeXPercent =
    hoveredIdx !== null && points.length > 0
      ? (toCenterX(hoveredIdx) / width) * 100
      : 50;

  return (
    <section
      data-testid="chart-attendance-analytics"
      aria-label="Attendance analytics chart"
      className="h-full rounded-2xl bg-[#111315] border border-[#1E2328] p-4 sm:p-5 flex flex-col gap-3.5 min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <BarChart3
            className="w-4 h-4 text-emerald-400 shrink-0"
            aria-hidden="true"
          />
          <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6] truncate">
            Attendance Analytics
          </h2>
        </div>
        <GranularityToggle
          value={data.granularity}
          onChange={onGranularityChange}
          disabled={loading}
          ariaLabel="Attendance chart granularity"
          testIdPrefix="attendance-granularity"
        />
      </div>

      {/* Compact Summary Strip */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs border-b border-[#1A1F24] pb-3">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[#7E8790]">Check-ins</span>
          <span
            data-testid="attendance-trend-total"
            className="font-mono tabular-nums font-semibold text-[#F5F7F6]"
          >
            {data.totalCheckIns}
          </span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[#7E8790]">Unique</span>
          <span className="font-mono tabular-nums font-medium text-emerald-400">
            {data.uniqueMembers}
          </span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[#7E8790]">Avg</span>
          <span className="font-mono tabular-nums text-[#CFD5DB]">
            {data.averagePerBucket}
          </span>
        </div>
        <div className="flex items-baseline gap-1.5 ml-auto">
          <span className="text-[#7E8790]">Peak Hour</span>
          <span className="font-mono text-[#CFD5DB]">{peakHoursLabel}</span>
        </div>
      </div>

      {data.totalCheckIns === 0 ? (
        <div
          data-testid="attendance-trend-empty"
          className="h-48 flex flex-col items-center justify-center text-center rounded-xl bg-[#0D1013] border border-[#1A1F24] px-4"
        >
          <BarChart3 className="w-5 h-5 text-[#4E565E] mb-2" aria-hidden="true" />
          <p className="text-xs font-medium text-[#9AA3AC]">
            No member check-ins in this date range
          </p>
          <p className="text-[11px] text-[#6E7780] mt-0.5">
            Verified QR kiosk and staff desk check-ins will appear here.
          </p>
        </div>
      ) : (
        <div
          className="relative w-full select-none"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-48 sm:h-52 overflow-visible"
            role="img"
            aria-label={`Attendance bar chart showing ${data.totalCheckIns} check-ins across ${points.length} ${data.granularity} buckets`}
          >
            {yTicks.map((tick, i) => {
              const y = toY(tick);
              return (
                <g key={i}>
                  <line
                    x1={padLeft}
                    x2={width - padRight}
                    y1={y}
                    y2={y}
                    stroke={tick === 0 ? '#2A3138' : '#1A1F24'}
                    strokeWidth={tick === 0 ? 1 : 0.75}
                    strokeDasharray={tick === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    className="fill-[#7E8790] text-[12px] font-mono"
                  >
                    {Math.round(tick)}
                  </text>
                </g>
              );
            })}

            {points.map((p, idx) => {
              const isPeak =
                data.peakBucketCount > 0 && p.checkIns === data.peakBucketCount;
              const isHovered = hoveredIdx === idx;
              const y = toY(p.checkIns);
              const h = Math.max(p.checkIns > 0 ? 4 : 1.5, padTop + plotH - y);
              const fill = isHovered
                ? '#34D399'
                : isPeak
                  ? '#10B981'
                  : p.checkIns > 0
                    ? '#2A343E'
                    : '#181C21';

              return (
                <g key={p.key}>
                  <rect
                    x={toBarX(idx)}
                    y={padTop + plotH - h}
                    width={barW}
                    height={h}
                    rx={Math.min(4, barW / 2)}
                    fill={fill}
                    className="transition-colors"
                  />
                  {/* Generous invisible hit area */}
                  <rect
                    x={padLeft + idx * slotW}
                    y={padTop}
                    width={slotW}
                    height={plotH}
                    fill="transparent"
                    className="cursor-pointer"
                    tabIndex={0}
                    aria-label={`${p.label}: ${p.checkIns} check-ins, ${p.uniqueMembers} unique members`}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onFocus={() => setHoveredIdx(idx)}
                    onClick={() => setHoveredIdx(idx)}
                  />
                </g>
              );
            })}

            {points.map((p, idx) =>
              xTickSet.has(idx) ? (
                <text
                  key={`ax-${p.key}`}
                  x={toCenterX(idx)}
                  y={height - 6}
                  textAnchor={
                    idx === 0
                      ? 'start'
                      : idx === points.length - 1
                        ? 'end'
                        : 'middle'
                  }
                  className="fill-[#7E8790] text-[12px] font-mono"
                >
                  {p.label}
                </text>
              ) : null
            )}
          </svg>

          {activePoint && (
            <div
              data-testid="attendance-trend-tooltip"
              style={{
                left: `${Math.min(78, Math.max(22, activeXPercent))}%`,
              }}
              className="pointer-events-none absolute top-1 -translate-x-1/2 z-10 rounded-xl bg-[#0B0D0F]/95 border border-[#2B333B] px-3 py-2 shadow-lg min-w-[152px]"
            >
              <p className="text-[11px] font-semibold text-[#F5F7F6] font-mono">
                {activePoint.startDate === activePoint.endDate
                  ? formatDisplayDate(activePoint.startDate)
                  : `${formatDisplayDate(activePoint.startDate)} – ${formatDisplayDate(activePoint.endDate)}`}
              </p>
              <div className="mt-1 space-y-0.5 text-[11px] font-mono tabular-nums">
                <div className="flex justify-between gap-3">
                  <span className="text-[#848D95]">Check-ins</span>
                  <span className="text-emerald-400 font-semibold">
                    {activePoint.checkIns}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[#848D95]">Unique</span>
                  <span className="text-[#E5EAE8]">
                    {activePoint.uniqueMembers}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/* ============================================================================
 * C. MEMBERSHIP GROWTH CHART (Multi-series Line Chart: New vs Expired)
 * ========================================================================== */

interface MembershipGrowthChartProps {
  data: MembershipGrowthAnalytics;
}

export function MembershipGrowthChart({ data }: MembershipGrowthChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const points = data.points;
  const hasData =
    data.totalNewRegistrations > 0 || data.totalExpiredMemberships > 0;

  const width = 560;
  const height = 200;
  const padLeft = 36;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxVal = useMemo(() => {
    const raw = Math.max(
      0,
      ...points.map((p) => Math.max(p.newRegistrations, p.expiredMemberships))
    );
    return raw <= 4 ? 4 : Math.ceil(raw / 2) * 2;
  }, [points]);

  const toX = (idx: number) =>
    points.length <= 1
      ? padLeft + plotW / 2
      : padLeft + (idx / (points.length - 1)) * plotW;
  const toY = (val: number) =>
    padTop + plotH - (val / Math.max(1, maxVal)) * plotH;

  const newPath = useMemo(
    () =>
      points
        .map(
          (p, idx) =>
            `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)} ${toY(p.newRegistrations).toFixed(1)}`
        )
        .join(' '),
    [points, maxVal]
  );

  const expiredPath = useMemo(
    () =>
      points
        .map(
          (p, idx) =>
            `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)} ${toY(p.expiredMemberships).toFixed(1)}`
        )
        .join(' '),
    [points, maxVal]
  );

  const xTickSet = useMemo(() => getTickIndices(points.length, 6), [points.length]);
  const activePoint =
    hoveredIdx !== null && points[hoveredIdx] ? points[hoveredIdx] : null;
  const activeXPercent =
    hoveredIdx !== null && points.length > 0
      ? (toX(hoveredIdx) / width) * 100
      : 50;

  return (
    <section
      data-testid="chart-membership-growth"
      aria-label="Membership growth chart"
      className="h-full rounded-2xl bg-[#111315] border border-[#1E2328] p-4 sm:p-5 flex flex-col gap-3.5 min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Activity
            className="w-4 h-4 text-emerald-400 shrink-0"
            aria-hidden="true"
          />
          <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6] truncate">
            Membership Growth
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[#CFD5DB]">
            <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
            New ({data.totalNewRegistrations})
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#CFD5DB]">
            <span className="w-2 h-2 rounded-full bg-rose-400 shrink-0" />
            Expired ({data.totalExpiredMemberships})
          </span>
          <span
            className={`font-mono tabular-nums font-semibold ${
              data.netGrowth > 0
                ? 'text-emerald-400'
                : data.netGrowth < 0
                  ? 'text-rose-400'
                  : 'text-[#848D95]'
            }`}
          >
            Net {data.netGrowth >= 0 ? `+${data.netGrowth}` : data.netGrowth}
          </span>
        </div>
      </div>

      {!hasData ? (
        <div
          data-testid="membership-growth-empty"
          className="h-44 flex flex-col items-center justify-center text-center rounded-xl bg-[#0D1013] border border-[#1A1F24] px-4"
        >
          <Activity className="w-5 h-5 text-[#4E565E] mb-2" aria-hidden="true" />
          <p className="text-xs font-medium text-[#9AA3AC]">
            No registrations or expirations in this period
          </p>
        </div>
      ) : (
        <div
          className="relative w-full select-none"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-44 sm:h-48 overflow-visible"
            role="img"
            aria-label={`Membership growth comparing ${data.totalNewRegistrations} new registrations and ${data.totalExpiredMemberships} expired memberships`}
          >
            {[0, maxVal / 2, maxVal].map((tick, i) => {
              const y = toY(tick);
              return (
                <g key={i}>
                  <line
                    x1={padLeft}
                    x2={width - padRight}
                    y1={y}
                    y2={y}
                    stroke={tick === 0 ? '#2A3138' : '#1A1F24'}
                    strokeWidth={tick === 0 ? 1 : 0.75}
                    strokeDasharray={tick === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    className="fill-[#7E8790] text-[12px] font-mono"
                  >
                    {Math.round(tick)}
                  </text>
                </g>
              );
            })}

            <path
              d={expiredPath}
              fill="none"
              stroke="#F43F5E"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <path
              d={newPath}
              fill="none"
              stroke="#10B981"
              strokeWidth="2.25"
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {hoveredIdx !== null && points[hoveredIdx] && (
              <g>
                <line
                  x1={toX(hoveredIdx)}
                  x2={toX(hoveredIdx)}
                  y1={padTop}
                  y2={padTop + plotH}
                  stroke="#3A434C"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={toX(hoveredIdx)}
                  cy={toY(points[hoveredIdx].newRegistrations)}
                  r={4}
                  fill="#10B981"
                  stroke="#0B0D0F"
                  strokeWidth="1.8"
                />
                <circle
                  cx={toX(hoveredIdx)}
                  cy={toY(points[hoveredIdx].expiredMemberships)}
                  r={4}
                  fill="#F43F5E"
                  stroke="#0B0D0F"
                  strokeWidth="1.8"
                />
              </g>
            )}

            {points.map((p, idx) => {
              const x = toX(idx);
              const colW =
                points.length <= 1
                  ? plotW
                  : plotW / Math.max(1, points.length - 1);
              return (
                <rect
                  key={p.key}
                  x={Math.max(padLeft, x - colW / 2)}
                  y={padTop}
                  width={Math.max(8, colW)}
                  height={plotH}
                  fill="transparent"
                  className="cursor-pointer"
                  tabIndex={0}
                  aria-label={`${p.label}: ${p.newRegistrations} new registrations, ${p.expiredMemberships} expired`}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onFocus={() => setHoveredIdx(idx)}
                  onClick={() => setHoveredIdx(idx)}
                />
              );
            })}

            {points.map((p, idx) =>
              xTickSet.has(idx) ? (
                <text
                  key={`gx-${p.key}`}
                  x={toX(idx)}
                  y={height - 6}
                  textAnchor={
                    idx === 0
                      ? 'start'
                      : idx === points.length - 1
                        ? 'end'
                        : 'middle'
                  }
                  className="fill-[#7E8790] text-[12px] font-mono"
                >
                  {p.label}
                </text>
              ) : null
            )}
          </svg>

          {activePoint && (
            <div
              data-testid="membership-growth-tooltip"
              style={{
                left: `${Math.min(78, Math.max(22, activeXPercent))}%`,
              }}
              className="pointer-events-none absolute top-1 -translate-x-1/2 z-10 rounded-xl bg-[#0B0D0F]/95 border border-[#2B333B] px-3 py-2 shadow-lg min-w-[155px]"
            >
              <p className="text-[11px] font-semibold text-[#F5F7F6] font-mono">
                {activePoint.startDate === activePoint.endDate
                  ? formatDisplayDate(activePoint.startDate)
                  : `${formatDisplayDate(activePoint.startDate)} – ${formatDisplayDate(activePoint.endDate)}`}
              </p>
              <div className="mt-1 space-y-0.5 text-[11px] font-mono tabular-nums">
                <div className="flex justify-between gap-3">
                  <span className="text-emerald-300">New</span>
                  <span className="text-[#F5F7F6]">
                    {activePoint.newRegistrations}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-rose-300">Expired</span>
                  <span className="text-[#F5F7F6]">
                    {activePoint.expiredMemberships}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/* ============================================================================
 * D. MEMBERSHIP DISTRIBUTION (Interactive Donut Chart)
 * ========================================================================== */

const DISTRIBUTION_COLORS: Record<
  MembershipDetailedCategory,
  { stroke: string; dot: string; text: string }
> = {
  ACTIVE: {
    stroke: '#10B981',
    dot: 'bg-emerald-500',
    text: 'text-emerald-400',
  },
  TRIAL: {
    stroke: '#818CF8',
    dot: 'bg-indigo-400',
    text: 'text-indigo-300',
  },
  PENDING_PAYMENT: {
    stroke: '#FBBF24',
    dot: 'bg-amber-400',
    text: 'text-amber-300',
  },
  EXPIRING_SOON: {
    stroke: '#F59E0B',
    dot: 'bg-amber-500',
    text: 'text-amber-400',
  },
  EXPIRED: {
    stroke: '#F43F5E',
    dot: 'bg-rose-500',
    text: 'text-rose-400',
  },
  SUSPENDED: {
    stroke: '#FB923C',
    dot: 'bg-orange-400',
    text: 'text-orange-400',
  },
  FROZEN: {
    stroke: '#38BDF8',
    dot: 'bg-sky-400',
    text: 'text-sky-400',
  },
};

interface MembershipDistributionDonutProps {
  data: MembershipDistributionAnalytics;
}

export function MembershipDistributionDonut({
  data,
}: MembershipDistributionDonutProps) {
  const displaySegments = useMemo(() => {
    if (data.detailedSegments && data.detailedSegments.length > 0) {
      // Show core 4 + include Trial / Pending Payment / Suspended whenever present
      return data.detailedSegments.filter(
        (seg) =>
          seg.category === 'ACTIVE' ||
          seg.category === 'TRIAL' ||
          (seg.category === 'PENDING_PAYMENT' && seg.count > 0) ||
          seg.category === 'EXPIRING_SOON' ||
          seg.category === 'EXPIRED' ||
          seg.category === 'FROZEN' ||
          (seg.category === 'SUSPENDED' && seg.count > 0)
      );
    }
    return data.segments;
  }, [data]);

  const [hoveredCat, setHoveredCat] =
    useState<MembershipDetailedCategory | null>(null);
  const [pinnedCat, setPinnedCat] =
    useState<MembershipDetailedCategory | null>(null);

  const activeCat = hoveredCat ?? pinnedCat;

  const radius = 56;
  const strokeWidth = 14;
  const circumference = 2 * Math.PI * radius;

  const arcs = useMemo(() => {
    let offset = 0;
    return displaySegments.map((seg) => {
      const ratio = data.totalMembers > 0 ? seg.count / data.totalMembers : 0;
      const length = ratio * circumference;
      const arc = {
        ...seg,
        length,
        offset,
      };
      offset += length;
      return arc;
    });
  }, [displaySegments, data.totalMembers, circumference]);

  const activeSeg = activeCat
    ? displaySegments.find((s) => s.category === activeCat) ?? null
    : null;

  const togglePinned = (category: MembershipDetailedCategory) => {
    setPinnedCat((prev) => (prev === category ? null : category));
  };

  return (
    <section
      data-testid="chart-membership-distribution"
      aria-label="Membership distribution chart"
      className="h-full rounded-2xl bg-[#111315] border border-[#1E2328] p-4 sm:p-5 flex flex-col gap-3.5 min-w-0"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <PieChart
            className="w-4 h-4 text-emerald-400 shrink-0"
            aria-hidden="true"
          />
          <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6] truncate">
            Membership Distribution
          </h2>
        </div>
        <span className="text-xs font-mono tabular-nums text-[#7E8790]">
          {data.totalMembers} total
        </span>
      </div>

      {data.totalMembers === 0 ? (
        <div
          data-testid="membership-distribution-empty"
          className="h-48 flex flex-col items-center justify-center text-center rounded-xl bg-[#0D1013] border border-[#1A1F24] px-4"
        >
          <PieChart className="w-5 h-5 text-[#4E565E] mb-2" aria-hidden="true" />
          <p className="text-xs font-medium text-[#9AA3AC]">
            No members registered yet
          </p>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-5 pt-1 flex-1">
          {/* SVG Donut */}
          <div
            className="relative w-36 h-36 shrink-0"
            onMouseLeave={() => setHoveredCat(null)}
          >
            <svg
              viewBox="0 0 144 144"
              className="w-full h-full -rotate-90"
              role="img"
              aria-label={`Membership distribution across ${data.totalMembers} members`}
            >
              <circle
                cx="72"
                cy="72"
                r={radius}
                fill="none"
                stroke="#1A1F24"
                strokeWidth={strokeWidth}
              />
              {arcs.map((arc) => {
                if (arc.count <= 0) return null;
                const colors = DISTRIBUTION_COLORS[arc.category];
                const isSelected = activeCat === arc.category;
                const isDimmed = activeCat !== null && !isSelected;
                return (
                  <circle
                    key={arc.category}
                    cx="72"
                    cy="72"
                    r={radius}
                    fill="none"
                    stroke={colors.stroke}
                    strokeWidth={isSelected ? strokeWidth + 2.5 : strokeWidth}
                    strokeDasharray={`${Math.max(0, arc.length - 1.5)} ${circumference}`}
                    strokeDashoffset={-arc.offset}
                    strokeOpacity={isDimmed ? 0.35 : 1}
                    className="transition-all cursor-pointer"
                    onMouseEnter={() => setHoveredCat(arc.category)}
                    onClick={() => togglePinned(arc.category)}
                  />
                );
              })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
              <span
                data-testid="distribution-center-value"
                className="text-xl font-bold font-mono tabular-nums text-[#F5F7F6] leading-none"
              >
                {activeSeg ? activeSeg.count : data.totalMembers}
              </span>
              <span className="text-[10px] text-[#848D95] mt-1 truncate max-w-[92px]">
                {activeSeg ? `${activeSeg.label} · ${activeSeg.sharePercent}%` : 'Members'}
              </span>
            </div>
          </div>

          {/* Interactive Legend */}
          <div className="w-full flex-1 space-y-1.5">
            {displaySegments.map((seg) => {
              const colors = DISTRIBUTION_COLORS[seg.category];
              const isSelected = activeCat === seg.category;
              return (
                <button
                  key={seg.category}
                  type="button"
                  aria-pressed={pinnedCat === seg.category}
                  data-testid={`distribution-segment-${seg.category.toLowerCase()}`}
                  onMouseEnter={() => setHoveredCat(seg.category)}
                  onMouseLeave={() => setHoveredCat(null)}
                  onClick={() => togglePinned(seg.category)}
                  className={`w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#181D22] ring-1 ring-[#2B333B]'
                      : 'hover:bg-[#15191D]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${colors.dot}`}
                      aria-hidden="true"
                    />
                    <span className="text-[#D6DCE2] font-medium truncate">
                      {seg.label}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums shrink-0 flex items-center gap-2">
                    <span className="font-semibold text-[#F5F7F6]">
                      {seg.count}
                    </span>
                    <span className="text-[#7E8790] w-11 text-right">
                      {seg.sharePercent}%
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

/* ============================================================================
 * E. PAYMENT OVERVIEW (Collected vs Outstanding + Paid/Partial/Pending/Overdue)
 * ========================================================================== */

const PAYMENT_BUCKET_STYLES: Record<
  PaymentOverviewCategory,
  { bar: string; text: string; dot: string }
> = {
  PAID: { bar: 'bg-emerald-500', text: 'text-emerald-400', dot: 'bg-emerald-500' },
  PARTIAL: { bar: 'bg-sky-400', text: 'text-sky-400', dot: 'bg-sky-400' },
  PENDING: { bar: 'bg-amber-400', text: 'text-amber-400', dot: 'bg-amber-400' },
  OVERDUE: { bar: 'bg-rose-500', text: 'text-rose-400', dot: 'bg-rose-500' },
};

interface PaymentOverviewChartProps {
  data: PaymentOverviewAnalytics;
  currency: string;
}

export function PaymentOverviewChart({
  data,
  currency,
}: PaymentOverviewChartProps) {
  const collectedPct =
    data.totalBilledMinor > 0
      ? Math.min(100, Math.round((data.totalCollectedMinor / data.totalBilledMinor) * 100))
      : 0;

  return (
    <section
      data-testid="chart-payment-overview"
      aria-label="Payment overview chart"
      className="h-full rounded-2xl bg-[#111315] border border-[#1E2328] p-4 sm:p-5 flex flex-col gap-3.5 min-w-0"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Wallet
            className="w-4 h-4 text-emerald-400 shrink-0"
            aria-hidden="true"
          />
          <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6] truncate">
            Payment Overview
          </h2>
        </div>
        <span className="text-xs font-mono tabular-nums text-[#7E8790]">
          {data.collectionRatePercent}% collected
        </span>
      </div>

      {data.totalInvoices === 0 ? (
        <div
          data-testid="payment-overview-empty"
          className="h-48 flex flex-col items-center justify-center text-center rounded-xl bg-[#0D1013] border border-[#1A1F24] px-4"
        >
          <Wallet className="w-5 h-5 text-[#4E565E] mb-2" aria-hidden="true" />
          <p className="text-xs font-medium text-[#9AA3AC]">
            No invoices recorded in this date range
          </p>
        </div>
      ) : (
        <div className="space-y-4 flex-1 flex flex-col justify-between">
          {/* Collected vs Outstanding Split */}
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-[11px] text-[#7E8790]">Collected Money</p>
                <p
                  data-testid="payment-overview-collected"
                  className="text-base font-bold font-mono tabular-nums text-emerald-400 mt-0.5"
                >
                  {formatCurrencyMinor(data.totalCollectedMinor, currency)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-[#7E8790]">Outstanding Balance</p>
                <p
                  data-testid="payment-overview-outstanding"
                  className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
                    data.totalOutstandingMinor > 0
                      ? 'text-amber-400'
                      : 'text-[#848D95]'
                  }`}
                >
                  {formatCurrencyMinor(data.totalOutstandingMinor, currency)}
                </p>
              </div>
            </div>

            <div
              className="h-2 w-full rounded-full bg-[#1C2127] overflow-hidden flex"
              aria-label={`${collectedPct}% of billed invoices collected`}
            >
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${collectedPct}%` }}
              />
              {data.totalOutstandingMinor > 0 && (
                <div
                  className="h-full bg-amber-500/75 transition-all"
                  style={{ width: `${Math.max(0, 100 - collectedPct)}%` }}
                />
              )}
            </div>
          </div>

          {/* 4-Status Invoice Breakdown */}
          <div className="space-y-2.5">
            {data.buckets.map((bucket) => {
              const style = PAYMENT_BUCKET_STYLES[bucket.category];
              const pct =
                data.totalBilledMinor > 0
                  ? Math.round((bucket.totalBilledMinor / data.totalBilledMinor) * 100)
                  : 0;
              const primaryMinor =
                bucket.category === 'PAID'
                  ? bucket.collectedMinor
                  : bucket.outstandingMinor;

              return (
                <div
                  key={bucket.category}
                  data-testid={`payment-bucket-${bucket.category.toLowerCase()}`}
                  className="space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`}
                        aria-hidden="true"
                      />
                      <span className="font-medium text-[#D6DCE2]">
                        {bucket.label}
                      </span>
                      <span className="text-[#7E8790] font-mono tabular-nums">
                        {bucket.count}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums text-right shrink-0">
                      <span className={`font-semibold ${style.text}`}>
                        {formatCurrencyMinor(primaryMinor, currency)}
                      </span>
                      {bucket.category === 'PARTIAL' && bucket.collectedMinor > 0 && (
                        <span className="text-[11px] text-[#7E8790] ml-1.5">
                          ({formatCurrencyMinor(bucket.collectedMinor, currency)} paid)
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#181C21] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${style.bar} transition-all`}
                      style={{
                        width: `${bucket.count > 0 ? Math.max(4, pct) : 0}%`,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {(data.failedPaymentCount > 0 || data.pendingPaymentCount > 0) && (
            <p className="text-[11px] text-[#7E8790] pt-2 border-t border-[#1A1F24] font-mono tabular-nums">
              Excluded from revenue: {data.failedPaymentCount} failed ·{' '}
              {data.pendingPaymentCount} pending
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/* ============================================================================
 * F. ATTENDANCE PERFORMANCE (Weekday Pattern, Peak Days & Active vs Inactive)
 * ========================================================================== */

interface AttendancePerformanceChartProps {
  data: AttendancePerformanceAnalytics;
}

export function AttendancePerformanceChart({
  data,
}: AttendancePerformanceChartProps) {
  const [hoveredDay, setHoveredDay] = useState<number | null>(null);
  const maxDayCount = Math.max(1, ...data.dayOfWeek.map((d) => d.checkIns));
  const engagedPct =
    data.totalActivePool > 0
      ? Math.round((data.activeEngagedMembers / data.totalActivePool) * 100)
      : 0;
  const activeDay =
    hoveredDay !== null ? data.dayOfWeek[hoveredDay] ?? null : null;

  return (
    <section
      data-testid="chart-attendance-performance"
      aria-label="Attendance performance chart"
      className="h-full rounded-2xl bg-[#111315] border border-[#1E2328] p-4 sm:p-5 flex flex-col gap-3.5 min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Users
            className="w-4 h-4 text-emerald-400 shrink-0"
            aria-hidden="true"
          />
          <h2 className="text-sm sm:text-base font-semibold text-[#F5F7F6] truncate">
            Attendance Performance
          </h2>
        </div>
        <span className="text-xs font-mono tabular-nums text-[#7E8790]">
          Avg {data.averageDailyCheckIns}/day
        </span>
      </div>

      {/* Compact Summary Strip */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs border-b border-[#1A1F24] pb-3">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[#7E8790]">Peak Day</span>
          <span
            data-testid="attendance-performance-peak-days"
            className="font-mono font-semibold text-emerald-400"
          >
            {data.peakDays.length > 0 ? data.peakDays.join(', ') : 'No check-ins'}
          </span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[#7E8790]">Engaged</span>
          <span
            data-testid="attendance-performance-engaged"
            className="font-mono tabular-nums font-semibold text-[#F5F7F6]"
          >
            {data.activeEngagedMembers}
          </span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[#7E8790]">Inactive 7d+</span>
          <span
            data-testid="attendance-performance-inactive"
            className={`font-mono tabular-nums font-medium ${
              data.inactiveMembersCount > 0 ? 'text-amber-400' : 'text-[#848D95]'
            }`}
          >
            {data.inactiveMembersCount}
          </span>
        </div>
      </div>

      {data.totalCheckIns === 0 && data.totalActivePool === 0 ? (
        <div
          data-testid="attendance-performance-empty"
          className="h-44 flex flex-col items-center justify-center text-center rounded-xl bg-[#0D1013] border border-[#1A1F24] px-4"
        >
          <Users className="w-5 h-5 text-[#4E565E] mb-2" aria-hidden="true" />
          <p className="text-xs font-medium text-[#9AA3AC]">
            No attendance performance data in this period
          </p>
        </div>
      ) : (
        <div className="flex-1 flex flex-col justify-between gap-4">
          {/* Day-of-Week Check-in Bars */}
          <div
            className="relative"
            onMouseLeave={() => setHoveredDay(null)}
          >
            <div className="h-32 flex items-end gap-2 border-b border-[#1E2328] pb-2 pt-2">
              {data.dayOfWeek.map((bucket) => {
                const heightPct =
                  bucket.checkIns > 0
                    ? Math.max(12, Math.round((bucket.checkIns / maxDayCount) * 100))
                    : 4;
                const isPeak =
                  data.peakDayCount > 0 && bucket.checkIns === data.peakDayCount;
                const isHovered = hoveredDay === bucket.dayIndex;
                return (
                  <button
                    key={bucket.label}
                    type="button"
                    onMouseEnter={() => setHoveredDay(bucket.dayIndex)}
                    onFocus={() => setHoveredDay(bucket.dayIndex)}
                    onClick={() => setHoveredDay(bucket.dayIndex)}
                    data-testid={`attendance-perf-day-${bucket.label.toLowerCase()}`}
                    aria-label={`${bucket.fullLabel}: ${bucket.checkIns} check-ins, ${bucket.uniqueMembers} unique members`}
                    className="flex-1 h-full flex flex-col items-center justify-end gap-1 group cursor-pointer focus:outline-none"
                  >
                    <span
                      className={`text-[10px] font-mono tabular-nums ${
                        bucket.checkIns > 0
                          ? isPeak || isHovered
                            ? 'text-emerald-300 font-semibold'
                            : 'text-[#848D95]'
                          : 'text-[#525B63]'
                      }`}
                    >
                      {bucket.checkIns}
                    </span>
                    <div className="w-full flex-1 flex items-end">
                      <div
                        style={{ height: `${heightPct}%` }}
                        className={`w-full rounded-t-md transition-all ${
                          bucket.checkIns === 0
                            ? 'bg-[#1A1F24]'
                            : isPeak
                              ? 'bg-emerald-400'
                              : isHovered
                                ? 'bg-emerald-400/90'
                                : 'bg-emerald-500/60 group-hover:bg-emerald-400/80'
                        }`}
                      />
                    </div>
                    <span
                      className={`text-[10px] font-mono ${
                        isPeak ? 'text-emerald-400 font-semibold' : 'text-[#7E8790]'
                      }`}
                    >
                      {bucket.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeDay && (
              <p className="text-[11px] font-mono text-[#A3ACB5] mt-1.5">
                {activeDay.fullLabel}: {activeDay.checkIns} check-in
                {activeDay.checkIns === 1 ? '' : 's'} · {activeDay.uniqueMembers} unique
                · avg {activeDay.averagePerOccurrence}/day
              </p>
            )}
          </div>

          {/* Active vs Inactive Members Engagement Bar */}
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#A3ACB5]">Active vs Inactive Members</span>
              <span className="font-mono tabular-nums text-[#CFD5DB]">
                <span className="text-emerald-400 font-semibold">
                  {data.activeEngagedMembers} active
                </span>{' '}
                ·{' '}
                <span className="text-amber-400 font-semibold">
                  {data.inactiveMembersCount} inactive
                </span>
                {data.neverAttendedCount > 0 && (
                  <span className="text-[#7E8790]">
                    {' '}
                    ({data.neverAttendedCount} never visited)
                  </span>
                )}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#1C2127] overflow-hidden flex">
              {data.totalActivePool > 0 && (
                <>
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{ width: `${engagedPct}%` }}
                  />
                  {data.inactiveMembersCount > 0 && (
                    <div
                      className="h-full bg-amber-500/75 transition-all"
                      style={{ width: `${Math.max(0, 100 - engagedPct)}%` }}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

