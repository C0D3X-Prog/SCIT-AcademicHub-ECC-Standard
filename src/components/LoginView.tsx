import React, { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, ArrowRight, GraduationCap, Lock, ShieldCheck } from 'lucide-react';
import { api, DemoAccountInfo, isAbortError, LoginResponse } from '../lib/api';
import { Button, Input, Label, StatusTag, Surface } from './ui/primitives';

const loginSchema = z.object({
  email: z.string().email('Enter a valid institutional email address'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  program_head: 'Program Head',
  teacher: 'Teacher',
  student: 'Student',
};

export function LoginView({
  onAuthenticated,
}: {
  onAuthenticated: (data: LoginResponse) => void;
}) {
  const [demoAccounts, setDemoAccounts] = useState<DemoAccountInfo[]>([]);
  const [demoEnabled, setDemoEnabled] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loadingDemo, setLoadingDemo] = useState(true);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  useEffect(() => {
    const controller = new AbortController();
    api
      .getDemoAccounts({ signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        const enabled = res.enabled !== false && res.accounts.length > 0;
        setDemoEnabled(enabled);
        setDemoAccounts(enabled ? res.accounts : []);
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        setDemoEnabled(false);
        setDemoAccounts([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingDemo(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, []);

  const submitCredentials = async (values: LoginFormValues) => {
    setAuthError(null);
    try {
      const res = await api.login(values.email, values.password);
      onAuthenticated(res);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to sign in. Please try again.'
      );
    }
  };

  const handleQuickSelect = async (email: string) => {
    setValue('email', email, { shouldValidate: true });
    setValue('password', 'Veritas2026!', { shouldValidate: true });
    await submitCredentials({ email, password: 'Veritas2026!' });
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 sm:gap-8 px-4 sm:px-6 py-3.5 sm:py-4">
          <div className="flex min-w-0 items-center gap-2 text-base sm:text-lg font-bold tracking-tight text-slate-900">
            <GraduationCap className="h-5 w-5 text-blue-900 shrink-0" />
            <span className="truncate">SCIT Academic SYS</span>
          </div>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <span className="whitespace-nowrap shrink-0">Class Records</span>
            <span className="whitespace-nowrap shrink-0">Attendance</span>
            <span className="whitespace-nowrap shrink-0">Grade Release</span>
            <span className="whitespace-nowrap shrink-0">Excel Export</span>
          </nav>
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 text-right shrink-0">
            AY 2026-2027 · 1st Sem
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center px-3.5 sm:px-6 py-6 sm:py-12">
        <div
          className={
            demoEnabled
              ? 'grid w-full grid-cols-1 gap-6 sm:gap-10 lg:grid-cols-12 items-start'
              : 'mx-auto w-full max-w-md space-y-6'
          }
        >
          <div className={demoEnabled ? 'lg:col-span-5' : undefined}>
            <Surface className="p-5 sm:p-8">
              <div className="mb-5 sm:mb-6">
                <p className="text-xs font-semibold text-blue-900">
                  Institutional Portal
                </p>
                <h1 className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                  Sign in to Academic Records
                </h1>
                <p className="mt-1.5 sm:mt-2 text-sm text-slate-600">
                  Access role-scoped class records, attendance logs, and period grade releases.
                </p>
              </div>

              {authError && (
                <div
                  role="alert"
                  className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-200 border-l-4 border-l-red-600 bg-red-50 px-4 py-3 text-sm font-medium text-red-900 shadow-sm"
                >
                  <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              <form onSubmit={handleSubmit(submitCredentials)} className="space-y-4">
                <div>
                  <Label htmlFor="login-email">Institutional Email</Label>
                  <Input
                    id="login-email"
                    type="email"
                    autoComplete="email"
                    placeholder="name@veritas.edu"
                    {...register('email')}
                  />
                  {errors.email && (
                    <p className="mt-1 text-xs text-red-600">{errors.email.message}</p>
                  )}
                </div>

                <div>
                  <Label htmlFor="login-password">Password</Label>
                  <Input
                    id="login-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    {...register('password')}
                  />
                  {errors.password && (
                    <p className="mt-1 text-xs text-red-600">{errors.password.message}</p>
                  )}
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={isSubmitting}
                >
                  <Lock className="h-4 w-4" />
                  {isSubmitting ? 'Signing in...' : 'Sign In'}
                </Button>
              </form>

              <div className="mt-6 border-t border-slate-200 pt-4 text-xs text-slate-500 flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-slate-400 shrink-0" />
                <span>
                  Role-based access enforced server-side. Unreleased grades remain hidden from students.
                </span>
              </div>
            </Surface>
          </div>

          {demoEnabled ? (
            <div className="lg:col-span-7 space-y-6">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Role Evaluation Directory
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  Select any seeded academic role below to sign in immediately with demo credentials (<span className="font-mono text-slate-800">Veritas2026!</span>).
                </p>
              </div>

              {loadingDemo ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[1, 2, 3, 4].map((n) => (
                    <div
                      key={n}
                      className="h-24 rounded-xl border border-slate-200 bg-white animate-pulse"
                    />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {demoAccounts.map((acc) => (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => handleQuickSelect(acc.email)}
                      className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-blue-800 hover:bg-blue-50/20 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 w-full">
                        <StatusTag tone="info">
                          {ROLE_LABELS[acc.role] ?? acc.role}
                        </StatusTag>
                        <span className="text-xs font-mono text-slate-500">
                          {acc.departmentCode}
                        </span>
                      </div>
                      <div className="mt-3 flex items-end justify-between gap-2 w-full">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {acc.fullName}
                          </div>
                          <div className="text-xs text-slate-500 truncate">
                            {acc.email}
                          </div>
                        </div>
                        <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-blue-900 shrink-0" />
                      </div>
                    </button>
                  ))}
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Institutional Grading Structure
                </h3>
                <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                  Five grading periods (Prelim, Premid, Midterm, Prefinal, Final) with 60/40 transmutation, configurable component weights (default 30% Quiz/Assignments/Prof, 20% Attendance/Attitude, 50% Examination), and multi-sheet Excel class record export.
                </p>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-semibold text-slate-900">
                Institutional Grading Structure
              </h2>
              <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                Five grading periods (Prelim, Premid, Midterm, Prefinal, Final) with 60/40 transmutation, configurable component weights (default 30% Quiz/Assignments/Prof, 20% Attendance/Attitude, 50% Examination), and multi-sheet Excel class record export.
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
