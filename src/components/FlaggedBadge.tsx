import React, { useId } from 'react';
import { AlertTriangle } from 'lucide-react';
import { RiskLevel } from '../lib/analytics';
import { cn } from '../lib/utils';

const BADGE_STYLES: Record<RiskLevel, string> = {
  critical:
    'bg-red-100 text-red-800 border border-red-200 dark:bg-red-950/80 dark:text-red-200 dark:border-red-800',
  warning:
    'bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-800',
  info:
    'bg-sky-100 text-sky-800 border border-sky-200 dark:bg-sky-950/80 dark:text-sky-200 dark:border-sky-800',
  nominal:
    'bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
};

const INLINE_REASON_STYLES: Record<RiskLevel, string> = {
  critical:
    'border-red-200/90 bg-red-50/80 text-red-900 dark:border-red-800/80 dark:bg-red-950/50 dark:text-red-200',
  warning:
    'border-amber-200/90 bg-amber-50/80 text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-200',
  info:
    'border-sky-200/90 bg-sky-50/80 text-sky-900 dark:border-sky-800/80 dark:bg-sky-950/50 dark:text-sky-200',
  nominal:
    'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300',
};

const SEVERITY_LABEL: Record<RiskLevel, string> = {
  critical: 'Critical Risk',
  warning: 'At Risk',
  info: 'Checklist Pending',
  nominal: 'On Track',
};

export function FlaggedBadge({
  riskLevel,
  reasons,
  studentName,
  label = 'Flagged',
  onClick,
  showReasonsInline = false,
  maxInlineReasons = 3,
  className,
}: {
  riskLevel: RiskLevel;
  reasons: readonly string[];
  studentName?: string;
  label?: string;
  onClick?: () => void;
  showReasonsInline?: boolean;
  maxInlineReasons?: number;
  className?: string;
}) {
  const tooltipId = useId();
  const reasonSummary = reasons.join(' - ');
  const visibleReasons = reasons.slice(0, maxInlineReasons);
  const overflowCount = Math.max(0, reasons.length - visibleReasons.length);

  const badgeClasses = cn(
    'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-700 dark:focus-visible:outline-sky-400',
    BADGE_STYLES[riskLevel],
    onClick && 'cursor-pointer hover:brightness-95 dark:hover:brightness-110',
    className
  );

  const ariaLabel = studentName
    ? `${onClick ? 'Inspect flagged details for' : 'Flagged reasons for'} ${studentName}${reasonSummary ? `: ${reasonSummary}` : ''}`
    : `${label}${reasonSummary ? `: ${reasonSummary}` : ''}`;

  return (
    <span className="inline-flex flex-col items-start gap-1 max-w-full">
      <span className="group relative inline-flex items-center">
        {onClick ? (
          <button
            type="button"
            onClick={onClick}
            aria-label={ariaLabel}
            aria-describedby={reasons.length > 0 ? tooltipId : undefined}
            title={reasonSummary || SEVERITY_LABEL[riskLevel]}
            className={badgeClasses}
          >
            <AlertTriangle className="h-3 w-3 shrink-0" />
            <span>{label}</span>
          </button>
        ) : (
          <span
            tabIndex={0}
            role="note"
            aria-label={ariaLabel}
            aria-describedby={reasons.length > 0 ? tooltipId : undefined}
            title={reasonSummary || SEVERITY_LABEL[riskLevel]}
            className={badgeClasses}
          >
            <AlertTriangle className="h-3 w-3 shrink-0" />
            <span>{label}</span>
          </span>
        )}

        {reasons.length > 0 && (
          <span
            id={tooltipId}
            role="tooltip"
            className="pointer-events-none invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 transition-opacity duration-150 absolute left-0 top-full mt-1.5 z-40 w-64 max-w-[80vw] rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-left text-[11px] font-normal leading-snug text-slate-50 shadow-xl whitespace-normal dark:border-slate-600 dark:bg-slate-950"
          >
            <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-300 mb-1">
              {SEVERITY_LABEL[riskLevel]}
            </span>
            <span className="flex flex-col gap-0.5">
              {reasons.map((r) => (
                <span key={r} className="block">
                  - {r}
                </span>
              ))}
            </span>
          </span>
        )}
      </span>

      {showReasonsInline && visibleReasons.length > 0 && (
        <span className="flex flex-wrap items-center gap-1 max-w-full">
          {visibleReasons.map((reason) => (
            <span
              key={reason}
              className={cn(
                'inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium leading-tight break-words',
                INLINE_REASON_STYLES[riskLevel]
              )}
            >
              {reason}
            </span>
          ))}
          {overflowCount > 0 && (
            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
              +{overflowCount} more
            </span>
          )}
        </span>
      )}
    </span>
  );
}
