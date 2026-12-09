import React, { useEffect, useState } from 'react';
import { GraduationCap, LogOut, Settings2, Sun, Moon } from 'lucide-react';
import { api, LoginResponse, setAuthToken } from './lib/api';
import { Department, DisplayPreferences, SystemSettings, UserAccount } from './types/academic';
import { LoginView } from './components/LoginView';
import { ProgramHeadTab, ProgramHeadView } from './components/ProgramHeadView';
import { StudentView } from './components/StudentView';
import { SuperAdminTab, SuperAdminView } from './components/SuperAdminView';
import { TeacherTab, TeacherView } from './components/TeacherView';
import { Button, Dialog, Label, Select } from './components/ui/primitives';

const DEFAULT_DISPLAY_PREFERENCES: DisplayPreferences = {
  theme: 'light',
  fontScale: 'normal',
};

export default function App() {
  const [user, setUser] = useState<UserAccount | null>(null);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);

  // Individual account appearance preferences
  const [displayPreferences, setDisplayPreferences] =
    useState<DisplayPreferences>(DEFAULT_DISPLAY_PREFERENCES);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [preferencesSaving, setPreferencesSaving] = useState(false);
  const [preferencesError, setPreferencesError] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', displayPreferences.theme === 'dark');
    root.dataset.fontScale = displayPreferences.fontScale;
  }, [displayPreferences]);

  // Role-specific navigation state driven by top bar links
  const [superTab, setSuperTab] = useState<SuperAdminTab>('overview');
  const [headTab, setHeadTab] = useState<ProgramHeadTab>('overview');
  const [teacherTab, setTeacherTab] = useState<TeacherTab>('gradebook');
  const [studentTab, setStudentTab] = useState<'grades' | 'attendance'>('grades');

  const scrollToTopOnNav = () => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleDisplayPreferencesChange = async (
    changes: Partial<DisplayPreferences>
  ) => {
    if (!user || preferencesSaving) return;

    const previous = displayPreferences;
    const updated: DisplayPreferences = { ...previous, ...changes };

    setDisplayPreferences(updated);
    setPreferencesError(null);
    setPreferencesSaving(true);

    try {
      const result = await api.updateDisplayPreferences(updated);
      setDisplayPreferences(result.displayPreferences);
    } catch (error) {
      setDisplayPreferences(previous);
      setPreferencesError(
        error instanceof Error
          ? error.message
          : 'Unable to save display preferences.'
      );
    } finally {
      setPreferencesSaving(false);
    }
  };

  const handleAuthenticated = (data: LoginResponse) => {
    setAuthToken(data.token);
    setDisplayPreferences(
      data.user.displayPreferences ?? DEFAULT_DISPLAY_PREFERENCES
    );
    setUser(data.user);
    setSettings(data.settings);
    setDepartments(data.departments);
    setSuperTab('overview');
    setHeadTab('overview');
    setTeacherTab('gradebook');
    setStudentTab('grades');
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setDisplayPreferences(DEFAULT_DISPLAY_PREFERENCES);
    setAppearanceOpen(false);
    setPreferencesError(null);
    setUser(null);
  };

  if (!user || !settings) {
    return <LoginView onAuthenticated={handleAuthenticated} />;
  }

  const navItems: Array<{ label: string; active: boolean; onClick: () => void }> =
    user.role === 'super_admin'
      ? [
          { label: 'Overview', active: superTab === 'overview', onClick: () => { setSuperTab('overview'); scrollToTopOnNav(); } },
          { label: 'Departments', active: superTab === 'departments', onClick: () => { setSuperTab('departments'); scrollToTopOnNav(); } },
          { label: 'Accounts', active: superTab === 'accounts', onClick: () => { setSuperTab('accounts'); scrollToTopOnNav(); } },
          { label: 'Settings', active: superTab === 'settings', onClick: () => { setSuperTab('settings'); scrollToTopOnNav(); } },
          { label: 'History Logs', active: superTab === 'history', onClick: () => { setSuperTab('history'); scrollToTopOnNav(); } },
          { label: 'Audit Logs', active: superTab === 'audit', onClick: () => { setSuperTab('audit'); scrollToTopOnNav(); } },
        ]
      : user.role === 'program_head'
        ? [
            { label: 'Overview', active: headTab === 'overview', onClick: () => { setHeadTab('overview'); scrollToTopOnNav(); } },
            { label: 'Teachers', active: headTab === 'teachers', onClick: () => { setHeadTab('teachers'); scrollToTopOnNav(); } },
            { label: 'Students', active: headTab === 'students', onClick: () => { setHeadTab('students'); scrollToTopOnNav(); } },
            { label: 'Schedules', active: headTab === 'assignments', onClick: () => { setHeadTab('assignments'); scrollToTopOnNav(); } },
            { label: 'Weights', active: headTab === 'weights', onClick: () => { setHeadTab('weights'); scrollToTopOnNav(); } },
            { label: 'Releases', active: headTab === 'records', onClick: () => { setHeadTab('records'); scrollToTopOnNav(); } },
            { label: 'History Logs', active: headTab === 'history', onClick: () => { setHeadTab('history'); scrollToTopOnNav(); } },
            { label: 'Audit Logs', active: headTab === 'audit', onClick: () => { setHeadTab('audit'); scrollToTopOnNav(); } },
          ]
        : user.role === 'teacher'
          ? [
              { label: 'Gradebook', active: teacherTab === 'gradebook', onClick: () => { setTeacherTab('gradebook'); scrollToTopOnNav(); } },
              { label: 'Analytics', active: teacherTab === 'analytics', onClick: () => { setTeacherTab('analytics'); scrollToTopOnNav(); } },
              { label: 'Activities', active: teacherTab === 'activities', onClick: () => { setTeacherTab('activities'); scrollToTopOnNav(); } },
              { label: 'Attendance', active: teacherTab === 'attendance', onClick: () => { setTeacherTab('attendance'); scrollToTopOnNav(); } },
              { label: 'Roster', active: teacherTab === 'roster', onClick: () => { setTeacherTab('roster'); scrollToTopOnNav(); } },
              { label: 'Checklist', active: teacherTab === 'checklist', onClick: () => { setTeacherTab('checklist'); scrollToTopOnNav(); } },
              { label: 'Weights', active: teacherTab === 'config', onClick: () => { setTeacherTab('config'); scrollToTopOnNav(); } },
              { label: 'History Logs', active: teacherTab === 'history', onClick: () => { setTeacherTab('history'); scrollToTopOnNav(); } },
            ]
          : [
              { label: 'My Grades', active: studentTab === 'grades', onClick: () => { setStudentTab('grades'); scrollToTopOnNav(); } },
              { label: 'Attendance', active: studentTab === 'attendance', onClick: () => { setStudentTab('attendance'); scrollToTopOnNav(); } },
            ];

  const roleDisplay =
    user.role === 'super_admin'
      ? 'Super Admin'
      : user.role === 'program_head'
        ? 'Program Head'
        : user.role === 'teacher'
          ? 'Teacher'
          : 'Student';

  const deptName = user.departmentId
    ? departments.find((d) => d.id === user.departmentId)?.code ?? ''
    : 'Institution';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#0b1220] dark:text-slate-100 flex flex-col">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="md:sticky md:top-0 z-30 border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 sm:gap-4 md:gap-8 px-3.5 sm:px-6 py-3 sm:py-3.5">
          {/* Zone 1: Brand Wordmark */}
          <div className="flex min-w-0 items-center gap-2 text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-50">
            <GraduationCap className="h-5 w-5 text-blue-900 dark:text-sky-400 shrink-0" />
            <span className="truncate">SCIT Academic SYS</span>
          </div>

          {/* Zone 2: Single-line Nav Links */}
          <nav
            aria-label="Primary Navigation"
            className="hidden md:flex items-center gap-5 lg:gap-6 text-sm font-medium overflow-x-auto no-scrollbar"
          >
            {navItems.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                  item.active
                    ? 'border-blue-900 text-slate-900 font-semibold dark:border-sky-400 dark:text-white'
                    : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Primary Header Actions */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              aria-label="Display settings"
              className="px-2.5 sm:px-3"
              onClick={() => {
                setPreferencesError(null);
                setAppearanceOpen(true);
              }}
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span className="hidden min-[400px]:inline">Display</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="px-2.5 sm:px-3"
              onClick={handleSignOut}
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Contextual sub-toolbar for mobile nav + signed-in identity */}
      <div className="border-b border-slate-200 bg-white/80 dark:border-slate-800 dark:bg-slate-900/90">
        <div className="mx-auto flex max-w-[1440px] flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 sm:px-6 py-2.5 text-xs text-slate-600 dark:text-slate-300">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
              <span className="font-semibold text-slate-900 dark:text-slate-50 truncate max-w-[180px] sm:max-w-none">{user.fullName}</span>
              <span aria-hidden="true">·</span>
              <span>{roleDisplay}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{deptName}</span>
            </div>
            <span className="hidden sm:inline text-slate-500 dark:text-slate-400">
              <span className="mr-2" aria-hidden="true">·</span>
              {settings.academicYear} ({settings.semester})
            </span>
          </div>

          <nav
            aria-label="Mobile Navigation"
            className="flex md:hidden items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 -mx-0.5 px-0.5"
          >
            {navItems.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                aria-current={item.active ? 'page' : undefined}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  item.active
                    ? 'bg-blue-900 text-white shadow-xs dark:bg-sky-600'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>
      </div>

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-3.5 sm:px-6 pt-5 sm:pt-7 pb-6">
        {user.role === 'super_admin' && (
          <SuperAdminView
            user={user}
            departments={departments}
            settings={settings}
            onSettingsUpdated={setSettings}
            onDepartmentsUpdated={setDepartments}
            activeTab={superTab}
            onTabChange={setSuperTab}
          />
        )}
        {user.role === 'program_head' && (
          <ProgramHeadView
            user={user}
            departments={departments}
            settings={settings}
            activeTab={headTab}
            onTabChange={setHeadTab}
            onDepartmentsUpdated={setDepartments}
          />
        )}
        {user.role === 'teacher' && (
          <TeacherView
            user={user}
            settings={settings}
            activeTab={teacherTab}
            onTabChange={setTeacherTab}
          />
        )}
        {user.role === 'student' && (
          <StudentView user={user} activeSection={studentTab} />
        )}
      </main>

      <Dialog
        open={appearanceOpen}
        onClose={() => setAppearanceOpen(false)}
        title="Display Settings"
        description="Customize the appearance of your account."
      >
        <div className="space-y-6">
          <div>
            <Label htmlFor="display-font-size">Font Size</Label>
            <Select
              id="display-font-size"
              value={displayPreferences.fontScale}
              disabled={preferencesSaving}
              onChange={(e) =>
                handleDisplayPreferencesChange({
                  fontScale: e.target.value as DisplayPreferences['fontScale'],
                })
              }
            >
              <option value="normal">Default - 100%</option>
              <option value="large">Large - 112.5%</option>
              <option value="larger">Extra Large - 125%</option>
            </Select>
            <p className="mt-1 text-xs text-slate-500">
              Adjust the overall interface scale for easier reading.
            </p>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-700 dark:bg-slate-800/60 p-4">
            <div className="flex items-center gap-3">
              {displayPreferences.theme === 'dark' ? (
                <Moon className="h-5 w-5 text-blue-400" />
              ) : (
                <Sun className="h-5 w-5 text-amber-500" />
              )}
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Dark Mode</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">Use a darker interface.</p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={displayPreferences.theme === 'dark'}
              disabled={preferencesSaving}
              onChange={(e) =>
                handleDisplayPreferencesChange({
                  theme: e.target.checked ? 'dark' : 'light',
                })
              }
              className="h-5 w-5 cursor-pointer accent-blue-900"
              aria-label="Enable dark mode"
            />
          </div>

          <div className="text-xs" aria-live="polite">
            {preferencesSaving && (
              <p className="text-blue-700">Saving preferences...</p>
            )}
            {!preferencesSaving && !preferencesError && (
              <p className="text-emerald-700">
                Your preferences are saved to your account.
              </p>
            )}
            {preferencesError && (
              <p className="text-red-600" role="alert">
                {preferencesError}
              </p>
            )}
          </div>

          <div className="flex justify-end">
            <Button variant="outline" onClick={() => setAppearanceOpen(false)}>
              Close
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
