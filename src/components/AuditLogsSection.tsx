import React, { useMemo, useState } from 'react';
import { Shield } from 'lucide-react';
import { useIsMobile } from '../lib/useMediaQuery';
import { formatRoleLabel } from '../lib/utils';
import { AuditLog, Department, SystemSettings } from '../types/academic';
import { Select, StatusTag, Surface } from './ui/primitives';

type AuditLogsSectionProps = {
  title: string;
  logs: AuditLog[];
  departments: Department[];
  settings: SystemSettings;
  emptyMessage?: string;
};

export function AuditLogsSection({
  title,
  logs,
  departments,
  settings,
  emptyMessage = 'No audit events are available for this selection.',
}: AuditLogsSectionProps) {
  const isMobile = useIsMobile();
  const [yearFilter, setYearFilter] = useState('all');
  const [semesterFilter, setSemesterFilter] = useState('all');

  const academicYears = useMemo(
    () =>
      Array.from(
        new Set([settings.academicYear, ...logs.map((log) => log.academicYear).filter((v): v is string => Boolean(v))])
      ).sort((a, b) => b.localeCompare(a)),
    [logs, settings.academicYear]
  );
  const semesters = useMemo(
    () =>
      Array.from(
        new Set([settings.semester, ...logs.map((log) => log.semester).filter((v): v is string => Boolean(v))])
      ).sort((a, b) => a.localeCompare(b)),
    [logs, settings.semester]
  );
  const hasUnassignedTerms = logs.some((log) => !log.academicYear || !log.semester);
  const departmentById = new Map(departments.map((department) => [department.id, department]));

  const filteredLogs = logs.filter((log) => {
    const matchesYear =
      yearFilter === 'all' ||
      (yearFilter === '__unassigned__' ? !log.academicYear : log.academicYear === yearFilter);
    const matchesSemester =
      semesterFilter === 'all' ||
      (semesterFilter === '__unassigned__' ? !log.semester : log.semester === semesterFilter);
    return matchesYear && matchesSemester;
  });

  const formatAction = (action: string) =>
    action
      .toLowerCase()
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');

  return (
    <Surface className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 sm:px-5 py-3.5">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-blue-900 shrink-0" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {filteredLogs.length} of {logs.length} audit events
            </p>
          </div>
        </div>
        <div className="grid w-full grid-cols-1 gap-2 sm:w-auto sm:grid-cols-2">
          <Select
            aria-label="Filter by academic year"
            value={yearFilter}
            onChange={(event) => setYearFilter(event.target.value)}
            className="sm:min-w-[170px]"
          >
            <option value="all">All Academic Years</option>
            {academicYears.map((year) => (
              <option key={year} value={year}>{year}</option>
            ))}
            {hasUnassignedTerms && (
              <option value="__unassigned__">Term Not Recorded</option>
            )}
          </Select>
          <Select
            aria-label="Filter by semester"
            value={semesterFilter}
            onChange={(event) => setSemesterFilter(event.target.value)}
            className="sm:min-w-[170px]"
          >
            <option value="all">All Semesters</option>
            {semesters.map((semester) => (
              <option key={semester} value={semester}>{semester}</option>
            ))}
            {hasUnassignedTerms && (
              <option value="__unassigned__">Semester Not Recorded</option>
            )}
          </Select>
        </div>
      </div>
      <p className="border-b border-slate-200 px-4 sm:px-5 py-2 text-[11px] text-slate-500">
        Audit events are retained across term changes. Entries recorded before term tracking was added may show “Not recorded”.
      </p>
      {isMobile ? (
        <div className="divide-y divide-slate-100">
          {filteredLogs.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500">
              {emptyMessage}
            </div>
          ) : (
            filteredLogs.map((log) => (
              <div key={log.id} className="p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusTag tone="neutral">{formatAction(log.action)}</StatusTag>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-slate-800 leading-relaxed">{log.details}</p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                  <span className="font-medium text-slate-800">
                    {log.actorName} ({formatRoleLabel(log.actorRole)})
                  </span>
                  <span>·</span>
                  <span>
                    {log.departmentId
                      ? departmentById.get(log.departmentId)?.code ?? 'Former dept'
                      : 'Institution'}
                  </span>
                  <span>·</span>
                  <span>
                    {log.academicYear || 'Not recorded'} · {log.semester || 'Not recorded'}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="whitespace-nowrap border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-medium">Timestamp</th>
                <th className="px-4 py-2.5 font-medium">Academic Year</th>
                <th className="px-4 py-2.5 font-medium">Semester</th>
                <th className="px-4 py-2.5 font-medium">Department</th>
                <th className="px-4 py-2.5 font-medium">Actor</th>
                <th className="px-4 py-2.5 font-medium">Action</th>
                <th className="px-4 py-2.5 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    {emptyMessage}
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono tabular-nums text-slate-500">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">
                      {log.academicYear || 'Not recorded'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">
                      {log.semester || 'Not recorded'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">
                      {log.departmentId
                        ? departmentById.get(log.departmentId)?.code ?? 'Former department'
                        : 'Institution / unassigned'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-medium text-slate-900">
                      {log.actorName} ({formatRoleLabel(log.actorRole)})
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusTag tone="neutral">{formatAction(log.action)}</StatusTag>
                    </td>
                    <td className="min-w-[240px] px-4 py-2.5 text-slate-700">{log.details}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </Surface>
  );
}
