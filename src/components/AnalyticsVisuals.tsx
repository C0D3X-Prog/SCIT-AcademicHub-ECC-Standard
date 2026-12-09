import React from 'react';
import { GradeBandBucket, PeriodTrendPoint } from '../lib/analytics';

export function MetricBar({
  value,
  tone = 'info',
  showLabel = true,
}: {
  value: number | null;
  tone?: 'success' | 'warning' | 'danger' | 'info';
  showLabel?: boolean;
}) {
  if (value === null) {
    return <span className="font-mono tabular-nums text-slate-400">-</span>;
  }
  const clamped = Math.max(0, Math.min(100, value));
  const fillClass =
    tone === 'success'
      ? 'bg-emerald-600'
      : tone === 'warning'
        ? 'bg-amber-500'
        : tone === 'danger'
          ? 'bg-red-600'
          : 'bg-blue-900';

  return (
    <div className="inline-flex items-center gap-2 min-w-[108px]">
      <div className="h-1.5 flex-1 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
        <div
          className={`h-full rounded-full ${fillClass}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
      {showLabel && (
        <span className="font-mono tabular-nums text-xs text-slate-800 dark:text-slate-200 w-12 text-right">
          {value.toFixed(1)}%
        </span>
      )}
    </div>
  );
}

export function GradeDistributionBars({
  bands,
  emptyMessage = 'No graded period scores recorded yet.',
}: {
  bands: GradeBandBucket[];
  emptyMessage?: string;
}) {
  const totalCount = bands.reduce((sum, b) => sum + b.count, 0);

  if (totalCount === 0) {
    return (
      <div className="py-8 text-center text-xs text-slate-500">
        {emptyMessage}
      </div>
    );
  }

  const barColors: Record<GradeBandBucket['tone'], string> = {
    success: 'bg-emerald-600 dark:bg-emerald-500',
    info: 'bg-blue-800 dark:bg-sky-500',
    warning: 'bg-amber-500',
    danger: 'bg-red-600 dark:bg-red-500',
  };

  return (
    <div className="space-y-3" data-testid="grade-distribution-bars">
      {bands.map((band) => (
        <div key={band.id} className="space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-800 dark:text-slate-200">{band.label}</span>
            <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {band.count} {band.count === 1 ? 'student' : 'students'} ({band.percent.toFixed(1)}%)
            </span>
          </div>
          <div className="h-2.5 w-full rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded ${barColors[band.tone]} transition-all`}
              style={{ width: `${Math.max(band.count > 0 ? 3 : 0, band.percent)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function PeriodPerformanceChart({
  trends,
  passingGrade,
}: {
  trends: PeriodTrendPoint[];
  passingGrade: number;
}) {
  const evaluated = trends.filter((t) => t.evaluated && t.averageGrade !== null);

  if (evaluated.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-slate-500">
        Period trend chart will appear once scores are entered in at least one grading period.
      </div>
    );
  }

  const width = 520;
  const height = 210;
  const padLeft = 40;
  const padRight = 18;
  const padTop = 22;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const minVal = 40;
  const maxVal = 100;
  const yFor = (v: number) => {
    const clamped = Math.max(minVal, Math.min(maxVal, v));
    return padTop + ((maxVal - clamped) / (maxVal - minVal)) * plotH;
  };

  const passingY = yFor(passingGrade);
  const slotW = plotW / trends.length;
  const barW = Math.min(44, slotW * 0.48);

  const linePoints = trends
    .map((t, i) => {
      if (!t.evaluated || t.averageGrade === null) return null;
      const cx = padLeft + slotW * i + slotW / 2;
      const cy = yFor(t.averageGrade);
      return { cx, cy, t };
    })
    .filter((p): p is { cx: number; cy: number; t: PeriodTrendPoint } => p !== null);

  const polylineStr = linePoints.map((p) => `${p.cx},${p.cy}`).join(' ');

  return (
    <div className="space-y-3" data-testid="period-performance-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto overflow-hidden"
        role="img"
        aria-label="Average grade across grading periods"
      >
        {/* Horizontal grid lines */}
        {[40, 60, 75, 90, 100].map((tick) => {
          const y = yFor(tick);
          const isPassing = tick === passingGrade;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                className={isPassing ? 'stroke-red-600 dark:stroke-red-400' : 'stroke-slate-200 dark:stroke-slate-700'}
                strokeWidth={isPassing ? 1.25 : 1}
                strokeDasharray={isPassing ? '4 4' : undefined}
              />
              <text
                x={padLeft - 6}
                y={y + 3.5}
                textAnchor="end"
                className={`text-[10px] font-mono ${
                  isPassing ? 'fill-red-600 font-semibold' : 'fill-slate-400'
                }`}
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Passing line if custom passingGrade wasn't in default ticks */}
        {![40, 60, 75, 90, 100].includes(passingGrade) && (
          <line
            x1={padLeft}
            y1={passingY}
            x2={width - padRight}
            y2={passingY}
            stroke="#DC2626"
            strokeWidth={1.25}
            strokeDasharray="4 4"
          />
        )}

        {/* Bars */}
        {trends.map((t, i) => {
          const cx = padLeft + slotW * i + slotW / 2;
          const x = cx - barW / 2;
          const hasVal = t.evaluated && t.averageGrade !== null;
          const topY = hasVal ? yFor(t.averageGrade!) : padTop + plotH;
          const barH = hasVal ? padTop + plotH - topY : 0;
          const belowPassing = hasVal && t.averageGrade! < passingGrade;

          return (
            <g key={t.period}>
              {/* Background slot track */}
              <rect
                x={x}
                y={padTop}
                width={barW}
                height={plotH}
                rx={4}
                className="fill-slate-50 dark:fill-slate-800/70"
              />
              {hasVal ? (
                <>
                  <rect
                    x={x}
                    y={topY}
                    width={barW}
                    height={Math.max(2, barH)}
                    rx={4}
                    className={
                      belowPassing
                        ? 'fill-red-500 dark:fill-red-500'
                        : 'fill-blue-900 dark:fill-sky-400'
                    }
                    fillOpacity={0.85}
                  />
                  <text
                    x={cx}
                    y={topY - 6}
                    textAnchor="middle"
                    className="text-[10.5px] font-mono font-semibold fill-slate-900 dark:fill-slate-100"
                  >
                    {t.averageGrade!.toFixed(1)}
                  </text>
                </>
              ) : (
                <text
                  x={cx}
                  y={padTop + plotH / 2 + 3}
                  textAnchor="middle"
                  className="text-[10px] font-mono fill-slate-400"
                >
                  -
                </text>
              )}
              <text
                x={cx}
                y={height - 10}
                textAnchor="middle"
                className="text-[11px] font-medium fill-slate-700 dark:fill-slate-300"
              >
                {t.period}
              </text>
            </g>
          );
        })}

        {/* Connecting trend line across evaluated periods */}
        {linePoints.length > 1 && (
          <polyline
            fill="none"
            className="stroke-slate-900 dark:stroke-slate-100"
            strokeWidth={1.75}
            points={polylineStr}
          />
        )}
        {linePoints.map((p) => (
          <circle
            key={`pt-${p.t.period}`}
            cx={p.cx}
            cy={p.cy}
            r={3.5}
            className="fill-white stroke-slate-900 dark:fill-slate-900 dark:stroke-slate-100"
            strokeWidth={2}
          />
        ))}
      </svg>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 border-t border-slate-100 pt-2">
        <span>Dashed red line: Passing threshold ({passingGrade})</span>
        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
          {evaluated.map((t) => (
            <span key={t.period}>
              {t.period}: {t.passRate !== null ? `${t.passRate.toFixed(0)}% pass` : '-'}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
