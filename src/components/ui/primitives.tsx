import React, { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '../../lib/utils';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
  size?: 'sm' | 'md';
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 dark:focus-visible:outline-sky-400 disabled:opacity-50 disabled:pointer-events-none cursor-pointer';
  const sizes = {
    sm: 'h-9 px-3 text-xs',
    md: 'h-10 px-4 text-sm',
  };
  const variants = {
    primary: 'bg-blue-900 text-white hover:bg-blue-800 dark:bg-blue-700 dark:hover:bg-blue-600',
    secondary: 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600',
    outline:
      'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700',
    ghost:
      'text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white',
    danger: 'bg-red-600 text-white hover:bg-red-700 dark:bg-red-700 dark:hover:bg-red-600',
  };

  return (
    <button
      type={type}
      className={cn(base, sizes[size], variants[variant], className)}
      {...props}
    />
  );
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(function Input({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-800/15 disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-400 dark:focus:border-sky-400 dark:focus:ring-sky-400/20 dark:disabled:bg-slate-800 dark:disabled:text-slate-400',
        className
      )}
      {...props}
    />
  );
});

export function Select({
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-800/15 disabled:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-sky-400 dark:focus:ring-sky-400/20 dark:disabled:bg-slate-800',
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
}

export function Label({
  className,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn('block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5', className)}
      {...props}
    />
  );
}

export function Surface({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'bg-white border border-slate-200 rounded-xl dark:bg-slate-900 dark:border-slate-800',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

/**
 * Square-edged status/metadata indicator (zero-pill compliance: never rounded-full).
 */
export function StatusTag({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
  children: React.ReactNode;
  className?: string;
}) {
  const styles = {
    neutral: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
    success: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-800',
    warning: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-800',
    danger: 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/70 dark:text-red-200 dark:border-red-800',
    info: 'bg-blue-50 text-blue-900 border-blue-200 dark:bg-blue-950/70 dark:text-sky-200 dark:border-blue-800',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap shrink-0',
        styles[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 dark:bg-slate-950/75 p-2.5 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dialog-title"
    >
      <div
        className={cn(
          'w-full rounded-xl bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-700 shadow-lg max-h-[92vh] sm:max-h-[90vh] flex flex-col',
          maxWidth
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3.5 sm:py-4">
          <div className="min-w-0">
            <h2
              id="dialog-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-50 break-words"
            >
              {title}
            </h2>
            {description && (
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-4 sm:px-6 py-4 sm:py-5">{children}</div>
      </div>
    </div>
  );
}

export interface AppNotification {
  tone: 'success' | 'danger' | 'warning' | 'info';
  text: string;
  title?: string;
}

export function NotificationBanner({
  notification,
  onDismiss,
  autoDismissMs = 8500,
}: {
  notification: AppNotification | null;
  onDismiss: () => void;
  autoDismissMs?: number;
}) {
  const [hovered, setHovered] = useState(false);
  const [animKey, setAnimKey] = useState(0);

  useEffect(() => {
    if (notification) {
      setAnimKey((k) => k + 1);
    }
  }, [notification]);

  useEffect(() => {
    if (!notification) return;
    if (notification.tone === 'danger' || notification.tone === 'warning' || autoDismissMs <= 0) {
      return;
    }
    if (hovered) return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [notification, hovered, autoDismissMs, onDismiss]);

  if (!notification) return null;

  const toneConfig = {
    success: {
      container: 'border-emerald-200 border-l-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:border-l-emerald-500 dark:bg-emerald-950/95 dark:text-emerald-100',
      icon: CheckCircle2,
      iconClass: 'text-emerald-600 dark:text-emerald-400',
      defaultTitle: 'Notification',
    },
    danger: {
      container: 'border-red-200 border-l-red-600 bg-red-50 text-red-900 dark:border-red-800 dark:border-l-red-500 dark:bg-red-950/95 dark:text-red-100',
      icon: AlertCircle,
      iconClass: 'text-red-600 dark:text-red-400',
      defaultTitle: 'Action Required',
    },
    warning: {
      container: 'border-amber-200 border-l-amber-600 bg-amber-50 text-amber-900 dark:border-amber-800 dark:border-l-amber-500 dark:bg-amber-950/95 dark:text-amber-100',
      icon: AlertTriangle,
      iconClass: 'text-amber-600 dark:text-amber-400',
      defaultTitle: 'Notice',
    },
    info: {
      container: 'border-blue-200 border-l-blue-700 bg-blue-50 text-blue-900 dark:border-blue-800 dark:border-l-sky-400 dark:bg-blue-950/95 dark:text-blue-100',
      icon: Info,
      iconClass: 'text-blue-700 dark:text-sky-400',
      defaultTitle: 'Update',
    },
  }[notification.tone];

  const Icon = toneConfig.icon;
  const isAssertive = notification.tone === 'danger' || notification.tone === 'warning';

  return (
    <div
      key={animKey}
      role={isAssertive ? 'alert' : 'status'}
      aria-live={isAssertive ? 'assertive' : 'polite'}
      data-testid="app-notification"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={cn(
        'fixed top-16 sm:top-20 left-3 right-3 sm:left-auto sm:right-6 z-[60] w-auto sm:w-[calc(100%-2rem)] sm:max-w-md rounded-xl border border-l-4 p-3.5 sm:p-4 shadow-xl shadow-slate-900/15 animate-notification-in',
        toneConfig.container
      )}
    >
      <div className="flex items-start gap-3">
        <Icon className={cn('h-5 w-5 shrink-0 mt-0.5', toneConfig.iconClass)} />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold uppercase tracking-wide opacity-90">
            {notification.title ?? toneConfig.defaultTitle}
          </div>
          <p className="mt-1 text-sm font-medium leading-snug break-words [overflow-wrap:anywhere]">
            {notification.text}
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md opacity-70 hover:bg-black/5 hover:opacity-100 cursor-pointer transition-opacity"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

