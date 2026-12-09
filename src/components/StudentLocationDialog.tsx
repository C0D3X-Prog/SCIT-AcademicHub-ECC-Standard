import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  Clock,
  DoorOpen,
  RefreshCw,
} from 'lucide-react';
import { api, isAbortError, StudentLocationDetailResponse } from '../lib/api';
import { buildStudentWeeklySchedule } from '../lib/studentLookup';
import { Department, SystemSettings, UserAccount } from '../types/academic';
import { SearchableStudentCombobox } from './SearchableStudentCombobox';
import {
  Button,
  Dialog,
  StatusTag,
} from './ui/primitives';

export interface StudentLocatorOption extends UserAccount {
  courseCode?: string;
}

export function StudentLocationDialog({
  open,
  onClose,
  initialStudentId,
  students = [],
  departments = [],
  settings,
}: {
  open: boolean;
  onClose: () => void;
  initialStudentId: string | null;
  students?: readonly StudentLocatorOption[];
  departments?: readonly Department[];
  settings?: Pick<SystemSettings, 'academicYear' | 'semester'>;
}) {
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    initialStudentId ?? ''
  );
  const [detail, setDetail] = useState<StudentLocationDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedStudentId(initialStudentId ?? students[0]?.id ?? '');
      setError(null);
    }
  }, [open, initialStudentId]);

  const fetchStudentSchedule = useCallback(async (studentId: string) => {
    fetchAbortRef.current?.abort();
    if (!studentId) {
      fetchAbortRef.current = null;
      setDetail(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getStudentLocation(studentId, undefined, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setDetail(res);
    } catch (err) {
      if (isAbortError(err)) return;
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load student schedule and enrolled subjects.'
      );
      setDetail(null);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open || !selectedStudentId) {
      fetchAbortRef.current?.abort();
      fetchAbortRef.current = null;
      if (!selectedStudentId) setDetail(null);
      return;
    }
    fetchStudentSchedule(selectedStudentId);
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [open, selectedStudentId, fetchStudentSchedule]);

  const studentOptions = useMemo(() => {
    const deptById = new Map(departments.map((d) => [d.id, d.code]));
    return students
      .filter((s) => s.active)
      .map((s) => ({
        ...s,
        courseCode:
          s.courseCode ?? (s.departmentId ? deptById.get(s.departmentId) ?? '' : ''),
      }));
  }, [students, departments]);

  const weeklySchedule = useMemo(
    () => buildStudentWeeklySchedule(detail?.subjects ?? []),
    [detail]
  );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Student Schedule & Enrolled Subjects"
      description={
        settings
          ? `Class schedule and subject enrollments for ${settings.semester} · A.Y ${settings.academicYear}`
          : 'View enrolled subjects, class schedules, room assignments, and instructors.'
      }
      maxWidth="max-w-3xl"
    >
      <div className="space-y-4 sm:space-y-5" data-testid="student-schedule-dialog">
        {/* Student Search Picker */}
        {studentOptions.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
            <SearchableStudentCombobox
              id="student-schedule-select"
              label="Select Student"
              students={studentOptions}
              value={selectedStudentId}
              onChange={setSelectedStudentId}
              className="flex-1"
              placeholder="Search by Student ID, name, or email..."
            />
            <Button
              size="sm"
              variant="outline"
              disabled={!selectedStudentId || loading}
              onClick={() => selectedStudentId && fetchStudentSchedule(selectedStudentId)}
              className="h-10"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-900"
          >
            {error}
          </div>
        )}

        {!selectedStudentId ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/60 p-8 text-center text-xs text-slate-600 dark:text-slate-300">
            Select a student above to view their enrolled subjects and class schedule.
          </div>
        ) : loading && !detail ? (
          <div className="space-y-3">
            <div className="h-20 rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-800/70 animate-pulse" />
            <div className="h-44 rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-800/70 animate-pulse" />
          </div>
        ) : detail ? (
          <>
            {/* Student Header Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 dark:border-slate-700 dark:bg-slate-800/70 px-4 py-3 text-xs">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-900">
                    {detail.student.fullName}
                  </span>
                  <StatusTag tone="neutral">
                    <span className="font-mono tabular-nums">{detail.student.identifier}</span>
                  </StatusTag>
                  <StatusTag tone="info">
                    {detail.department?.code ?? 'Student'} · Year {detail.student.yearLevel ?? 1}
                  </StatusTag>
                </div>
                <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  <span>{detail.student.email}</span>
                  <span className="font-mono tabular-nums">
                    RFID: {detail.student.rfid ?? 'Unassigned'}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <StatusTag tone="success">
                  {weeklySchedule.activeSubjectCount} Subject{weeklySchedule.activeSubjectCount === 1 ? '' : 's'}
                </StatusTag>
                <StatusTag tone="neutral">
                  {weeklySchedule.totalActiveUnits} Unit{weeklySchedule.totalActiveUnits === 1 ? '' : 's'}
                </StatusTag>
                {weeklySchedule.droppedSubjectCount > 0 && (
                  <StatusTag tone="danger">
                    {weeklySchedule.droppedSubjectCount} Dropped
                  </StatusTag>
                )}
              </div>
            </div>

            {/* Weekly Class Schedule */}
            <div className="space-y-2.5" data-testid="student-weekly-schedule">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <CalendarDays className="h-4 w-4 text-blue-900" />
                  <span>Weekly Class Schedule</span>
                </div>
                <span className="text-[11px] text-slate-500">
                  Active subjects by day and time
                </span>
              </div>

              {weeklySchedule.days.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60 px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                  No active scheduled classes for this student in {detail.semester} · A.Y {detail.academicYear}.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {weeklySchedule.days.map((group) => (
                    <div
                      key={group.day}
                      className="rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 overflow-hidden"
                    >
                      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/90 dark:border-slate-800 dark:bg-slate-800/80 px-3 py-1.5">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                          {group.day}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500">
                          {group.sessions.length} {group.sessions.length === 1 ? 'class' : 'classes'}
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {group.sessions.map((ses) => (
                          <div key={`${group.day}-${ses.classId}`} className="px-3 py-2 text-xs space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 truncate">
                                {ses.subjectCode} · {ses.sectionName}
                              </span>
                              <span className="font-mono tabular-nums text-[11px] font-medium text-blue-900 shrink-0">
                                {ses.timeRange}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-x-2 text-[11px] text-slate-600">
                              <span className="inline-flex items-center gap-1">
                                <DoorOpen className="h-3 w-3 text-slate-400" />
                                {ses.roomName}
                                {ses.building ? ` (${ses.building})` : ''}
                              </span>
                              <span className="truncate">{ses.teacherName}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Enrolled Subjects List */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <BookOpen className="h-4 w-4 text-blue-900" />
                  <span>
                    Enrolled Subjects ({detail.semester} · A.Y {detail.academicYear})
                  </span>
                </div>
                <span className="text-[11px] text-slate-500">
                  Subject load, schedule &amp; assigned rooms
                </span>
              </div>

              {detail.subjects.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
                  No enrolled subjects recorded for this student in {detail.semester} · A.Y {detail.academicYear}.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
                  {detail.subjects.map((sub) => {
                    const isDropped = sub.enrollmentStatus === 'dropped';

                    return (
                      <div
                        key={sub.classId}
                        data-testid={`student-subject-${sub.subjectCode}`}
                        className={`p-3.5 sm:p-4 text-xs transition-colors ${
                          isDropped ? 'bg-slate-50/75 opacity-85' : 'hover:bg-slate-50/60'
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`font-semibold text-sm ${
                                  isDropped ? 'line-through text-slate-500' : 'text-slate-900'
                                }`}
                              >
                                {sub.subjectCode} - {sub.subjectTitle}
                              </span>
                              <StatusTag tone="neutral">{sub.sectionName}</StatusTag>
                              {isDropped ? (
                                <StatusTag tone="danger">Dropped</StatusTag>
                              ) : (
                                <StatusTag tone="success">Enrolled</StatusTag>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
                              <span className="inline-flex items-center gap-1 font-mono text-slate-800 font-medium">
                                <Clock className="h-3 w-3 text-slate-500" />
                                {sub.scheduleSlot}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <DoorOpen className="h-3 w-3 text-slate-500" />
                                {sub.roomName}
                                {sub.building ? ` (${sub.building})` : ''}
                              </span>
                              <span>Instructor: {sub.teacherName}</span>
                              <span className="font-mono tabular-nums text-slate-500">
                                ML #{sub.masterlistNo}
                              </span>
                            </div>

                            {isDropped && (sub.dropReason || sub.droppedAt) && (
                              <div className="text-[11px] text-red-700">
                                Dropped
                                {sub.droppedAt
                                  ? ` on ${new Date(sub.droppedAt).toLocaleDateString()}`
                                  : ''}
                                {sub.dropReason ? ` · ${sub.dropReason}` : ''}
                              </div>
                            )}
                          </div>

                          <div className="shrink-0 font-mono tabular-nums text-[11px] font-medium text-slate-600">
                            {sub.units} {sub.units === 1 ? 'unit' : 'units'}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        ) : null}

        <div className="flex justify-end pt-1">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
