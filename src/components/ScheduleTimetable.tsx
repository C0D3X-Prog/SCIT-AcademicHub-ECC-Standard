import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Edit3,
  FileSpreadsheet,
  FileText,
  Plus,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react';
import { EnrichedClass, EnrichedRoomScheduleRequest } from '../lib/api';
import { useIsMobile } from '../lib/useMediaQuery';
import {
  buildTimetableGrid,
  CellCoord,
  computeTimetableSelection,
  isCellInSelection,
  requiresRoomApproval,
  ScheduleDay,
  TimetableBlock,
  TimetableCellSelection,
  TimetableEntryInput,
} from '../lib/schedule';
import {
  exportScheduleToCsv,
  exportScheduleToPdf,
  ScheduleExportContext,
} from '../lib/scheduleExport';
import { Department, Room, UserAccount } from '../types/academic';
import { AppNotification, Button, Select, StatusTag, Surface } from './ui/primitives';

interface ScheduleTimetableProps {
  classes: EnrichedClass[];
  semester: string;
  academicYear: string;
  departmentCode?: string;
  /** Enables teacher and campus-room schedule matrices for Program Heads. */
  teachers?: UserAccount[];
  rooms?: Room[];
  departments?: Department[];
  currentUser?: UserAccount;
  /** Controls which selector renders in the toolbar when multiple dimensions exist. */
  viewSelectorMode?: 'teachers' | 'rooms';
  selectedScheduleView?: string;
  onSelectScheduleView?: (view: string) => void;
  /** Optional HTML id applied to outer Surface container. */
  id?: string;
  /** Optional custom heading and badge in the toolbar. */
  title?: string;
  pendingApprovalCount?: number;
  /** Optional handler when clicking the pending approval badge in the toolbar. */
  onPendingApprovalClick?: () => void;
  /** Incoming pending room requests to display inside the schedule matrix. */
  pendingRequests?: EnrichedRoomScheduleRequest[];
  /** Currently inspected pending request ID (highlighted in matrix with action bar). */
  previewRequestId?: string | null;
  onSelectPendingRequest?: (req: EnrichedRoomScheduleRequest) => void;
  onApprovePendingRequest?: (req: EnrichedRoomScheduleRequest) => void;
  onRejectPendingRequest?: (req: EnrichedRoomScheduleRequest) => void;
  onClearPreviewRequest?: () => void;
  busyRequestId?: string | null;
  /** Render an empty timetable grid when there are no classes, useful for room availability views. */
  showEmptyGrid?: boolean;
  /** Optional handler when clicking a scheduled block (e.g. Program Head edit/delete) */
  onEditClass?: (cls: EnrichedClass, clickedDay?: ScheduleDay) => void;
  /** Optional predicate restricting which blocks can be edited interactively */
  canEditClass?: (cls: EnrichedClass) => boolean;
  /** Enables click/drag cell highlighting to directly add or configure a schedule. */
  enableSlotSelection?: boolean;
  onDirectAddSlot?: (
    selection: TimetableCellSelection,
    context: { roomId?: string; teacherId?: string }
  ) => void;
  onConfigureSlot?: (
    selection: TimetableCellSelection,
    context: { roomId?: string; teacherId?: string }
  ) => void;
  /** Increment to clear active highlighted cells after creating a class. */
  selectionResetKey?: number;
  /** Optional explicit teacher name when rendered for a single teacher */
  teacherTitle?: string;
  /** Removes outer Surface border when embedded inside a Dialog or collapsible container */
  embedded?: boolean;
  /** Enables collapsing/expanding the timetable body from the toolbar */
  collapsible?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  /** Optional notification callback after CSV/PDF export */
  onNotify?: (notice: AppNotification) => void;
}

export function ScheduleTimetable({
  classes,
  semester,
  academicYear,
  departmentCode,
  teachers,
  rooms,
  departments = [],
  currentUser,
  viewSelectorMode,
  selectedScheduleView = 'teacher:all',
  onSelectScheduleView,
  id,
  title = 'Weekly Class Schedule Matrix',
  pendingApprovalCount = 0,
  onPendingApprovalClick,
  pendingRequests = [],
  previewRequestId = null,
  onSelectPendingRequest,
  onApprovePendingRequest,
  onRejectPendingRequest,
  onClearPreviewRequest,
  busyRequestId = null,
  showEmptyGrid = false,
  onEditClass,
  canEditClass,
  enableSlotSelection = false,
  onDirectAddSlot,
  onConfigureSlot,
  selectionResetKey = 0,
  teacherTitle,
  embedded = false,
  collapsible = false,
  collapsed = false,
  onToggleCollapse,
  onNotify,
}: ScheduleTimetableProps) {
  const isMobile = useIsMobile();
  const [mobileDisplayMode, setMobileDisplayMode] = useState<'agenda' | 'grid'>('agenda');
  const effectiveSelectorMode =
    viewSelectorMode ?? (rooms && !teachers ? 'rooms' : teachers ? 'teachers' : undefined);

  const selectedTeacherId =
    selectedScheduleView.startsWith('teacher:') && selectedScheduleView !== 'teacher:all'
      ? selectedScheduleView.slice('teacher:'.length)
      : '';
  const selectedRoomId =
    selectedScheduleView.startsWith('room:') && selectedScheduleView !== 'room:all'
      ? selectedScheduleView.slice('room:'.length)
      : '';
  const isAllRoomsView = selectedScheduleView === 'room:all';

  const filteredClasses = useMemo(() => {
    if (selectedTeacherId) return classes.filter((c) => c.teacherId === selectedTeacherId);
    if (selectedRoomId) return classes.filter((c) => c.roomId === selectedRoomId);
    return classes;
  }, [classes, selectedRoomId, selectedTeacherId]);

  const filteredPendingRequests = useMemo(() => {
    const activePending = pendingRequests.filter((r) => r.status === 'pending');
    if (selectedTeacherId) return activePending.filter((r) => r.teacherId === selectedTeacherId);
    if (selectedRoomId) return activePending.filter((r) => r.roomId === selectedRoomId);
    return activePending;
  }, [pendingRequests, selectedRoomId, selectedTeacherId]);

  const classById = useMemo(
    () => new Map(filteredClasses.map((c) => [c.id, c])),
    [filteredClasses]
  );

  const pendingRequestById = useMemo(
    () => new Map(filteredPendingRequests.map((r) => [r.id, r])),
    [filteredPendingRequests]
  );

  const previewRequest = useMemo(
    () =>
      previewRequestId
        ? pendingRequests.find((r) => r.id === previewRequestId && r.status === 'pending')
        : undefined,
    [pendingRequests, previewRequestId]
  );

  const entries: TimetableEntryInput[] = useMemo(
    () => [
      ...filteredClasses.map((c) => ({
        id: c.id,
        scheduleSlot: c.scheduleSlot,
        color: c.color,
        subjectCode: c.subject?.code ?? 'SUBJ',
        subjectTitle: c.subject?.title ?? c.subject?.code ?? 'Subject',
        sectionName: c.section?.name ?? 'Section',
        roomName: c.room?.name ?? 'TBA',
        teacherName: c.teacher?.fullName ?? 'Unassigned',
      })),
      ...filteredPendingRequests.map((req) => ({
        id: req.id,
        scheduleSlot: req.scheduleSlot,
        color: req.color,
        subjectCode: req.subject?.code ?? 'SUBJ',
        subjectTitle: req.subject?.title ?? req.subject?.code ?? 'Subject',
        sectionName: req.section?.name ?? 'Section',
        roomName: req.room?.name ?? 'TBA',
        teacherName: req.teacher?.fullName ?? 'Unassigned',
        isPendingApproval: true,
        requestingDeptCode: req.requestingDepartment?.code ?? 'EXT',
      })),
    ],
    [filteredClasses, filteredPendingRequests]
  );

  const grid = useMemo(() => buildTimetableGrid(entries), [entries]);

  const agendaByDay = useMemo(() => {
    const map = new Map<ScheduleDay, TimetableBlock[]>();
    for (const day of grid.days) {
      map.set(day, []);
    }
    const seen = new Set<string>();
    for (const block of Object.values(grid.startsAt)) {
      const dedupeKey = `${block.day}::${block.classId}::${block.compactTime}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      map.get(block.day)?.push(block);
    }
    for (const day of grid.days) {
      map.get(day)?.sort((a, b) => a.startRowIndex - b.startRowIndex);
    }
    return map;
  }, [grid]);

  const selectedTeacher = teachers?.find((t) => t.id === selectedTeacherId);
  const selectedRoom = rooms?.find((room) => room.id === selectedRoomId);
  const selectedRoomOwnerDept = selectedRoom?.departmentId
    ? departments.find((d) => d.id === selectedRoom.departmentId)
    : undefined;
  const selectedRoomNeedsApproval = Boolean(
    selectedRoom && currentUser && requiresRoomApproval(selectedRoom, currentUser)
  );

  const bannerSubtitle = selectedTeacher
    ? selectedTeacher.fullName
    : selectedRoom
      ? `${selectedRoom.building} - ${selectedRoom.name} Room Schedule`
      : isAllRoomsView
        ? 'All Campus Rooms Across Departments'
        : teacherTitle
          ? teacherTitle
          : departmentCode
            ? `${departmentCode} Department Master Schedule`
            : 'Master Schedule';

  const totalLaneCount = grid.days.reduce((sum, d) => sum + grid.dayLaneCounts[d], 0);
  const totalColCount = 1 + totalLaneCount * 2;
  const minTableWidthPx =
    totalColCount <= 13 ? 1040 : Math.max(1060, 150 + totalLaneCount * 194);

  const handleExport = (format: 'csv' | 'pdf') => {
    try {
      const exportCtx: ScheduleExportContext = {
        title,
        bannerSubtitle,
        semester,
        academicYear,
        departmentCode,
        secondaryColumnLabel: selectedRoomId ? 'INSTRUCTOR' : 'ROOM',
        entries,
        grid,
        scheduledCount: filteredClasses.length,
        pendingCount: filteredPendingRequests.length,
      };
      const filename =
        format === 'csv' ? exportScheduleToCsv(exportCtx) : exportScheduleToPdf(exportCtx);
      onNotify?.({
        tone: 'success',
        title: format === 'csv' ? 'CSV Export Ready' : 'PDF Export Ready',
        text: `Downloaded ${filename} for ${bannerSubtitle}.`,
      });
    } catch (err) {
      onNotify?.({
        tone: 'danger',
        text: err instanceof Error ? err.message : `Failed to export ${format.toUpperCase()}.`,
      });
    }
  };

  // Cell range highlight state (click/drag empty timetable slots)
  const [anchorCell, setAnchorCell] = useState<CellCoord | null>(null);
  const [hoverCell, setHoverCell] = useState<CellCoord | null>(null);
  const [activeLane, setActiveLane] = useState<{ day: ScheduleDay; laneIdx: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const clearSelection = () => {
    setAnchorCell(null);
    setHoverCell(null);
    setActiveLane(null);
    setIsDragging(false);
  };

  useEffect(() => {
    clearSelection();
  }, [selectedScheduleView, selectionResetKey]);

  useEffect(() => {
    if (!isDragging) return;
    const handleMouseUp = () => setIsDragging(false);
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, [isDragging]);

  const selection = useMemo(() => {
    if (!enableSlotSelection || !anchorCell || !hoverCell) return null;
    return computeTimetableSelection(anchorCell, hoverCell);
  }, [enableSlotSelection, anchorCell, hoverCell]);

  useEffect(() => {
    if (!selection) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        clearSelection();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selection]);

  const handleEmptyCellMouseDown = (
    event: React.MouseEvent<HTMLTableCellElement>,
    day: ScheduleDay,
    laneIdx: number,
    rowIndex: number
  ) => {
    if (!enableSlotSelection || event.button !== 0) return;
    event.preventDefault();
    if (event.shiftKey && anchorCell) {
      setHoverCell({ day, rowIndex });
      setIsDragging(false);
      return;
    }
    setAnchorCell({ day, rowIndex });
    setHoverCell({ day, rowIndex });
    setActiveLane({ day, laneIdx });
    setIsDragging(true);
  };

  const handleEmptyCellMouseEnter = (day: ScheduleDay, rowIndex: number) => {
    if (!enableSlotSelection || !isDragging) return;
    setHoverCell({ day, rowIndex });
  };

  const renderBlockContent = (block: TimetableBlock) => {
    const pendingReq = block.isPendingApproval ? pendingRequestById.get(block.classId) : undefined;
    const tooltipSummary = `${block.subjectCode} - ${block.subjectTitle} (${block.sectionName}) · ${block.compactTime} · ${block.roomName} · ${block.teacherName}`;
    if (pendingReq) {
      const isPreviewed = pendingReq.id === previewRequestId;
      const pendingContent = (
        <div
          title={tooltipSummary}
          className="flex w-full min-w-0 flex-col items-center justify-center text-center leading-tight px-1.5 py-1 gap-0.5 text-amber-950 dark:text-amber-100 overflow-hidden"
        >
          <span className="inline-flex items-center gap-1 rounded bg-amber-600 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white">
            <Clock className="h-2.5 w-2.5" />
            PENDING · {block.requestingDeptCode ?? 'REQ'}
          </span>
          <span className="font-bold text-[11px] tracking-tight">{block.subjectCode}</span>
          {block.rowSpan >= 2 && (
            <span
              className={`text-[10px] leading-tight opacity-95 ${
                block.rowSpan >= 3 ? 'line-clamp-2' : 'line-clamp-1'
              }`}
            >
              {block.subjectTitle}
            </span>
          )}
          <span className="font-semibold text-[10.5px] opacity-95">{block.sectionName}</span>
          <span className="text-[9.5px] font-medium font-mono tabular-nums opacity-95">
            {block.compactTime}
          </span>
          {block.rowSpan >= 2 && (
            <span className="text-[9.5px] opacity-95 truncate max-w-full">
              {block.teacherName}
            </span>
          )}
        </div>
      );

      if (onSelectPendingRequest) {
        return (
          <button
            type="button"
            onClick={() => onSelectPendingRequest(pendingReq)}
            title={`Pending approval from ${block.requestingDeptCode ?? 'another department'} - ${tooltipSummary}`}
            data-testid={`pending-matrix-block-${pendingReq.id}`}
            className={`w-full h-full flex items-center justify-center transition cursor-pointer ${
              isPreviewed
                ? 'bg-amber-100/80 dark:bg-amber-900/70'
                : 'hover:bg-amber-100/70 dark:hover:bg-amber-900/50'
            }`}
          >
            {pendingContent}
          </button>
        );
      }

      return pendingContent;
    }

    const cls = classById.get(block.classId);
    const showTeacherInCell = !selectedTeacherId && !selectedRoomId && !teacherTitle;
    const textColor = block.color.textHex ?? '#0F172A';
    const content = (
      <div
        title={tooltipSummary}
        className="flex w-full min-w-0 flex-col items-center justify-center text-center leading-tight px-1.5 py-1 gap-0.5 overflow-hidden"
        style={{ color: textColor }}
      >
        <div className="flex flex-wrap items-center justify-center gap-x-1">
          <span className="font-bold text-[11px] tracking-tight">{block.subjectCode}</span>
          {block.rowSpan === 1 && (
            <span className="font-semibold text-[10px] opacity-95">· {block.sectionName}</span>
          )}
        </div>
        {block.rowSpan >= 2 && (
          <span
            className={`text-[10px] leading-tight opacity-95 ${
              block.rowSpan >= 3 ? 'line-clamp-2' : 'line-clamp-1'
            }`}
          >
            {block.subjectTitle}
          </span>
        )}
        {block.rowSpan >= 2 && (
          <span className="font-semibold text-[10.5px] opacity-95">{block.sectionName}</span>
        )}
        <span className="text-[9.5px] font-medium font-mono tabular-nums opacity-95">
          {block.compactTime}
        </span>
        {showTeacherInCell && block.rowSpan >= 2 && (
          <span className="text-[9.5px] opacity-95 truncate max-w-full">
            {block.teacherName}
          </span>
        )}
      </div>
    );

    const editable = Boolean(onEditClass && cls && (!canEditClass || canEditClass(cls)));

    if (editable && onEditClass && cls) {
      return (
        <button
          type="button"
          onClick={() => onEditClass(cls, block.day)}
          title={`Edit or remove ${tooltipSummary}`}
          className="w-full h-full flex items-center justify-center hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-slate-900 transition cursor-pointer group relative"
        >
          {content}
          <Edit3
            className="h-3 w-3 opacity-0 group-hover:opacity-100 absolute top-1 right-1 transition-opacity"
            style={{ color: textColor }}
          />
        </button>
      );
    }

    return content;
  };

  const innerContent = (
    <>
      {/* Toolbar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 ${
          collapsed ? '' : 'border-b border-slate-200 dark:border-slate-800 '
        }${embedded ? 'pb-3 mb-4' : 'px-4 sm:px-5 py-3.5 bg-white dark:bg-slate-900'}`}
      >
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          {effectiveSelectorMode === 'rooms' ? (
            <Building2 className="h-4 w-4 text-blue-900 dark:text-sky-400 shrink-0 mt-0.5 sm:mt-0" />
          ) : (
            <Calendar className="h-4 w-4 text-blue-900 dark:text-sky-400 shrink-0 mt-0.5 sm:mt-0" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">{title}</h2>
              {pendingApprovalCount > 0 &&
                (onPendingApprovalClick ? (
                  <button
                    type="button"
                    onClick={onPendingApprovalClick}
                    data-testid="pending-approval-jump"
                    title="Jump to Cross-Department Room Approval Requests"
                    className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 hover:bg-amber-100 hover:border-amber-400 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200 dark:hover:bg-amber-900/70 transition-colors cursor-pointer"
                  >
                    <Clock className="h-3 w-3 text-amber-700 dark:text-amber-300" />
                    <span>{pendingApprovalCount} pending approval</span>
                  </button>
                ) : (
                  <StatusTag tone="warning">{pendingApprovalCount} pending approval</StatusTag>
                ))}
              {selectedRoom && selectedRoomNeedsApproval && (
                <StatusTag tone="warning">
                  Owned by {selectedRoomOwnerDept?.code ?? 'Other Dept'} · Approval required
                </StatusTag>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {bannerSubtitle} · {filteredClasses.length} scheduled{' '}
              {filteredClasses.length === 1 ? 'class' : 'classes'}
              {filteredPendingRequests.length > 0
                ? ` · ${filteredPendingRequests.length} pending approval`
                : ''}
              {onEditClass && (!canEditClass || filteredClasses.some((c) => canEditClass(c)))
                ? canEditClass
                  ? ' · Tap your department blocks to update or remove'
                  : ' · Tap any colored block to update or remove'
                : ''}
              {enableSlotSelection && (!isMobile || mobileDisplayMode === 'grid')
                ? ' · Drag empty cells to highlight and add or configure a schedule'
                : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-2.5 w-full lg:w-auto">
          {!collapsed && effectiveSelectorMode === 'rooms' && rooms && onSelectScheduleView && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 w-full sm:w-auto">
              <label
                htmlFor="timetable-campus-room-view"
                className="text-xs font-medium text-slate-600 flex items-center gap-1 whitespace-nowrap"
              >
                <Building2 className="h-3.5 w-3.5 text-slate-400" />
                Campus Room:
              </label>
              <Select
                id="timetable-campus-room-view"
                value={selectedScheduleView}
                onChange={(e) => onSelectScheduleView(e.target.value)}
                className="h-9 w-full sm:w-auto sm:min-w-[240px] text-xs"
              >
                <option value="room:all">All Campus Rooms ({classes.length})</option>
                {rooms.map((room) => {
                  const count = classes.filter((c) => c.roomId === room.id).length;
                  const ownerDeptCode = room.departmentId
                    ? departments.find((d) => d.id === room.departmentId)?.code
                    : undefined;
                  const needsApproval = currentUser
                    ? requiresRoomApproval(room, currentUser)
                    : false;
                  const ownerNote = ownerDeptCode
                    ? needsApproval
                      ? `${ownerDeptCode} · Approval required`
                      : `${ownerDeptCode} · Owner`
                    : '';
                  return (
                    <option key={room.id} value={'room:' + room.id}>
                      {room.name} ({room.building})
                      {ownerNote ? ` - ${ownerNote}` : ''} ({count})
                    </option>
                  );
                })}
              </Select>
            </div>
          )}

          {!collapsed && effectiveSelectorMode === 'teachers' && teachers && onSelectScheduleView && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 w-full sm:w-auto">
              <label
                htmlFor="timetable-schedule-view"
                className="text-xs font-medium text-slate-600 flex items-center gap-1 whitespace-nowrap"
              >
                <User className="h-3.5 w-3.5 text-slate-400" />
                Schedule View:
              </label>
              <Select
                id="timetable-schedule-view"
                value={selectedScheduleView}
                onChange={(e) => onSelectScheduleView(e.target.value)}
                className="h-9 w-full sm:w-auto sm:min-w-[220px] text-xs"
              >
                <optgroup label="Instructor Schedules">
                  <option value="teacher:all">All Department Instructors ({classes.length})</option>
                  {teachers.map((teacher) => {
                    const count = classes.filter((c) => c.teacherId === teacher.id).length;
                    return (
                      <option key={teacher.id} value={'teacher:' + teacher.id}>
                        {teacher.fullName} ({count} {count === 1 ? 'class' : 'classes'})
                      </option>
                    );
                  })}
                </optgroup>
              </Select>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            {!collapsed && isMobile && (
              <div className="inline-flex items-center rounded-lg bg-slate-100 p-0.5 border border-slate-200 dark:bg-slate-800 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setMobileDisplayMode('agenda')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    mobileDisplayMode === 'agenda'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-50'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Agenda
                </button>
                <button
                  type="button"
                  onClick={() => setMobileDisplayMode('grid')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    mobileDisplayMode === 'grid'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-50'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Grid
                </button>
              </div>
            )}

            {!collapsed && (
              <>
                <button
                  type="button"
                  onClick={() => handleExport('csv')}
                  aria-label={`Export ${title} (${bannerSubtitle}) as CSV`}
                  title="Export current schedule view as CSV spreadsheet"
                  className="inline-flex items-center gap-1.5 h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('pdf')}
                  aria-label={`Export ${title} (${bannerSubtitle}) as PDF`}
                  title="Export current schedule view as PDF document"
                  className="inline-flex items-center gap-1.5 h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FileText className="h-3.5 w-3.5 text-red-700 dark:text-red-400" />
                  <span>Export PDF</span>
                </button>
              </>
            )}

            {collapsible && onToggleCollapse && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-expanded={!collapsed}
                aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
                className="inline-flex items-center gap-1.5 h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>{collapsed ? 'Expand' : 'Collapse'}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-slate-500 dark:text-slate-400 transition-transform ${
                    collapsed ? '' : 'rotate-180'
                  }`}
                />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Timetable Grid matching the institutional PDF format */}
      {collapsed ? null : filteredClasses.length === 0 && filteredPendingRequests.length === 0 && !showEmptyGrid ? (
        <div className="px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-900">
            No classes scheduled
            {selectedTeacher
              ? ` for ${selectedTeacher.fullName}`
              : selectedRoom
                ? ` in ${selectedRoom.name}`
                : ''}{' '}
            yet.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Use the class assignment form below to add a Subject, Section, Room, and time slot to
            the schedule.
          </p>
        </div>
      ) : (
        <div
          className={`overflow-x-auto bg-white dark:bg-slate-900 ${
            embedded ? 'rounded-lg border border-slate-300 dark:border-slate-700 p-3' : 'p-4'
          }`}
        >
          {previewRequest && (
            <div
              data-testid="pending-request-preview-bar"
              className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-amber-400 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-600 dark:bg-amber-950/70 dark:text-amber-100"
            >
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 font-semibold">
                  <span className="inline-flex items-center gap-1 rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                    Inspecting Pending Request
                  </span>
                  <span>
                    {previewRequest.requestingDepartment?.code ?? 'Department'} ·{' '}
                    {previewRequest.subject?.code} ({previewRequest.section?.name})
                  </span>
                </div>
                <div className="text-amber-900 dark:text-amber-200">
                  Room: <span className="font-semibold">{previewRequest.room?.name}</span> · Slot:{' '}
                  <span className="font-mono font-semibold">{previewRequest.scheduleSlot}</span> ·
                  Instructor:{' '}
                  <span className="font-semibold">
                    {previewRequest.teacher?.fullName ?? 'Instructor'}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onApprovePendingRequest && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busyRequestId === previewRequest.id}
                    onClick={() => onApprovePendingRequest(previewRequest)}
                  >
                    <Check className="h-3.5 w-3.5" />
                    Approve
                  </Button>
                )}
                {onRejectPendingRequest && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyRequestId === previewRequest.id}
                    onClick={() => onRejectPendingRequest(previewRequest)}
                  >
                    <X className="h-3.5 w-3.5" />
                    Reject
                  </Button>
                )}
                {onClearPreviewRequest && (
                  <button
                    type="button"
                    onClick={onClearPreviewRequest}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-900/60 cursor-pointer"
                  >
                    Done Inspecting
                  </button>
                )}
              </div>
            </div>
          )}
          {enableSlotSelection && (
            <div
              data-testid={selection ? 'timetable-selection-bar' : 'timetable-selection-hint'}
              className={`mb-3 flex min-h-[46px] flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-xs transition-colors ${
                selection
                  ? 'border-blue-200 bg-blue-50 text-blue-950 dark:border-blue-700/80 dark:bg-blue-950/60 dark:text-blue-100'
                  : 'border-slate-200 bg-slate-50/70 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300'
              }`}
            >
              {selection ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-blue-950 dark:text-blue-100">
                    <span className="font-semibold">Highlighted Slot:</span>
                    <span className="rounded border border-blue-200 bg-white px-2 py-0.5 font-mono font-semibold text-blue-900 dark:border-blue-700 dark:bg-slate-900 dark:text-sky-200">
                      {selection.formattedSlot}
                    </span>
                    {selectedRoom && (
                      <span className="text-blue-900 dark:text-blue-200">
                        · Room: <span className="font-semibold">{selectedRoom.name}</span>
                      </span>
                    )}
                    {selectedTeacher && (
                      <span className="text-blue-900 dark:text-blue-200">
                        · Instructor: <span className="font-semibold">{selectedTeacher.fullName}</span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onDirectAddSlot && (
                      <Button
                        size="sm"
                        onClick={() =>
                          onDirectAddSlot(selection, {
                            roomId: selectedRoomId || undefined,
                            teacherId: selectedTeacherId || undefined,
                          })
                        }
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Schedule
                      </Button>
                    )}
                    {onConfigureSlot && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          onConfigureSlot(selection, {
                            roomId: selectedRoomId || undefined,
                            teacherId: selectedTeacherId || undefined,
                          });
                          clearSelection();
                        }}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        Configure Schedule
                      </Button>
                    )}
                    <button
                      type="button"
                      onClick={clearSelection}
                      aria-label="Clear highlighted cells"
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-slate-600 hover:bg-blue-100 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-blue-900/60 dark:hover:text-white font-medium cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                      Clear
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 w-full text-slate-700 dark:text-slate-300">
                  <span>
                    Click or drag across empty cells (for example{' '}
                    <kbd className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-sky-200">
                      Monday 7:00 AM - 8:00 AM
                    </kbd>
                    ) to highlight a time slot, then directly add or configure a schedule.
                  </span>
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Shift+click extends a selection
                  </span>
                </div>
              )}
            </div>
          )}

          {filteredClasses.length === 0 && filteredPendingRequests.length === 0 && (
            <div className="mb-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
              No classes are currently assigned to {selectedRoom?.name ?? selectedTeacher?.fullName ?? 'this view'}.
              {enableSlotSelection ? ' Switch to Grid view or use the Assign Class form below to add a schedule.' : ''}
            </div>
          )}

          {isMobile && mobileDisplayMode === 'agenda' ? (
            <div className="space-y-4" data-testid="schedule-mobile-agenda">
              {grid.days.map((day) => {
                const dayBlocks = agendaByDay.get(day) ?? [];
                return (
                  <div key={day} className="rounded-lg border border-slate-200 overflow-hidden">
                    <div className="flex items-center justify-between bg-slate-50 border-b border-slate-200 px-3.5 py-2">
                      <span className="text-xs font-bold uppercase tracking-wide text-slate-800">
                        {day}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-slate-500">
                        {dayBlocks.length} {dayBlocks.length === 1 ? 'class' : 'classes'}
                      </span>
                    </div>
                    {dayBlocks.length === 0 ? (
                      <div className="px-3.5 py-3 text-xs text-slate-400">
                        No scheduled classes
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {dayBlocks.map((block) => {
                          const isPending = Boolean(block.isPendingApproval);
                          const pendingReq = isPending
                            ? pendingRequestById.get(block.classId)
                            : undefined;
                          const cls = classById.get(block.classId);
                          const editable = Boolean(
                            onEditClass && cls && (!canEditClass || canEditClass(cls))
                          );
                          return (
                            <div
                              key={`${day}-${block.classId}-${block.compactTime}`}
                              style={
                                isPending
                                  ? undefined
                                  : {
                                      backgroundColor: block.color.bgHex,
                                      color: block.color.textHex ?? '#0F172A',
                                    }
                              }
                              className={`px-3.5 py-3 flex items-start justify-between gap-3 text-xs ${
                                isPending
                                  ? 'border-l-4 border-l-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950/75 dark:text-amber-100'
                                  : 'dark:brightness-[0.94]'
                              }`}
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5 font-bold">
                                  <span>{block.subjectCode}</span>
                                  <span>·</span>
                                  <span>{block.sectionName}</span>
                                  {isPending && (
                                    <span className="rounded bg-amber-600 px-1.5 py-0.5 text-[9px] uppercase text-white">
                                      Pending ({block.requestingDeptCode ?? 'Ext'})
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] opacity-90 truncate">
                                  {block.subjectTitle}
                                </div>
                                <div className="font-mono text-[11px] tabular-nums opacity-90">
                                  {block.compactTime} · {selectedRoomId ? block.teacherName : block.roomName}
                                  {!selectedRoomId && !selectedTeacherId && !teacherTitle
                                    ? ` · ${block.teacherName}`
                                    : ''}
                                </div>
                              </div>
                              {pendingReq && onSelectPendingRequest ? (
                                <button
                                  type="button"
                                  onClick={() => onSelectPendingRequest(pendingReq)}
                                  className="shrink-0 rounded-md border border-amber-400 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 cursor-pointer"
                                >
                                  Inspect
                                </button>
                              ) : editable && onEditClass && cls ? (
                                <button
                                  type="button"
                                  onClick={() => onEditClass(cls, block.day)}
                                  aria-label={`Edit ${block.subjectCode} ${block.sectionName}`}
                                  className="shrink-0 inline-flex items-center gap-1 rounded-md border border-black/15 bg-white/85 px-2.5 py-1.5 text-[11px] font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-900/90 dark:text-slate-100 cursor-pointer"
                                >
                                  <Edit3 className="h-3 w-3" />
                                  Edit
                                </button>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table
                data-testid="schedule-timetable-grid"
                style={{ minWidth: `${minTableWidthPx}px` }}
                className={`w-full table-fixed border-collapse border border-slate-400 dark:border-slate-700 text-xs ${
                  isDragging ? 'select-none' : ''
                }`}
              >
                <colgroup>
                  <col className="w-[150px]" />
                  {grid.days.map((day) => {
                    const laneCount = grid.dayLaneCounts[day];
                    return Array.from({ length: laneCount }, (_, laneIdx) => (
                      <React.Fragment key={`${day}-col-${laneIdx}`}>
                        <col />
                        <col className="w-[74px]" />
                      </React.Fragment>
                    ));
                  })}
                </colgroup>
                <thead>
                  <tr>
                    <th
                      colSpan={totalColCount}
                      className="border-b border-slate-400 bg-slate-50/70 py-2 px-4 text-center text-sm font-bold tracking-tight text-slate-950 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      {semester} Schedule A.Y {academicYear}
                      {selectedTeacher ? ` - ${selectedTeacher.fullName}` : ''}
                      {selectedRoom ? ` - ${selectedRoom.name} (${selectedRoom.building})` : ''}
                      {isAllRoomsView ? ' - Campus Room Schedules' : ''}
                      {teacherTitle ? ` - ${teacherTitle}` : ''}
                    </th>
                  </tr>
                  <tr className="bg-slate-100/80 text-slate-800 dark:bg-slate-800 dark:text-slate-100">
                    <th className="box-border w-[150px] min-w-[150px] border border-slate-300 px-2.5 py-2 text-center text-[10.5px] font-bold tracking-wide uppercase whitespace-nowrap overflow-hidden sticky left-0 bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 z-10">
                      TIME
                    </th>
                    {grid.days.map((day) => {
                      const laneCount = grid.dayLaneCounts[day];
                      return Array.from({ length: laneCount }, (_, laneIdx) => (
                        <React.Fragment key={`${day}-hdr-${laneIdx}`}>
                          <th className="box-border border border-slate-300 px-1.5 py-2 text-center text-[10.5px] font-bold tracking-wide uppercase overflow-hidden dark:border-slate-700 dark:text-slate-100">
                            {day}
                          </th>
                          <th className="box-border border border-slate-300 px-1 py-2 text-center text-[10px] font-bold tracking-wide uppercase text-slate-700 overflow-hidden dark:border-slate-700 dark:text-sky-200">
                            {selectedRoomId ? 'INSTRUCTOR' : 'ROOM'}
                          </th>
                        </React.Fragment>
                      ));
                    })}
                  </tr>
                </thead>
                <tbody>
                  {grid.rows.map((row, rowIndex) => (
                    <tr key={row.startMinutes} className="h-6">
                      <td
                        className={`box-border w-[150px] min-w-[150px] border border-slate-300 px-2.5 py-0.5 text-center font-semibold text-[10px] font-mono tabular-nums text-slate-700 whitespace-nowrap overflow-hidden sticky left-0 z-10 dark:border-slate-700 dark:text-slate-300 ${
                          rowIndex % 2 === 0
                            ? 'bg-white dark:bg-slate-900'
                            : 'bg-slate-50 dark:bg-slate-950'
                        }`}
                      >
                        {row.label}
                      </td>
                  {grid.days.map((day) => {
                    const laneCount = grid.dayLaneCounts[day];
                    return Array.from({ length: laneCount }, (_, laneIdx) => {
                      const key = `${day}::${laneIdx}::${rowIndex}`;
                      if (grid.spannedAt[key]) {
                        return null;
                      }
                      const block = grid.startsAt[key];
                      if (block) {
                        const isPending = Boolean(block.isPendingApproval);
                        const isPreviewed = isPending && block.classId === previewRequestId;
                        const cellBgStyle = isPending
                          ? undefined
                          : { backgroundColor: block.color.bgHex };
                        const cellRoomStyle = isPending
                          ? undefined
                          : {
                              backgroundColor: block.color.bgHex,
                              color: block.color.textHex ?? '#0F172A',
                            };
                        const cellBorderClass = isPending
                          ? isPreviewed
                            ? 'border-2 border-dashed border-amber-700 ring-2 ring-inset ring-amber-600 bg-amber-100 text-amber-950 dark:border-amber-400 dark:ring-amber-400 dark:bg-amber-900/80 dark:text-amber-100'
                            : 'border-2 border-dashed border-amber-500 bg-amber-50 text-amber-950 dark:border-amber-500/80 dark:bg-amber-950/75 dark:text-amber-100'
                          : 'border border-slate-700/80 dark:border-slate-950/80 dark:brightness-[0.94]';
                        return (
                          <React.Fragment key={key}>
                            <td
                              rowSpan={block.rowSpan}
                              style={cellBgStyle}
                              className={`${cellBorderClass} box-border p-0 align-middle overflow-hidden`}
                            >
                              {renderBlockContent(block)}
                            </td>
                            <td
                              rowSpan={block.rowSpan}
                              style={cellRoomStyle}
                              className={`${cellBorderClass} box-border px-1 py-1 text-center align-middle font-bold text-[10px] leading-tight break-words overflow-hidden`}
                            >
                              <div>{selectedRoomId ? block.teacherName : block.roomName}</div>
                              {isPending && (
                                <div className="mt-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-900 dark:text-amber-200">
                                  Pending ({block.requestingDeptCode ?? 'Ext'})
                                </div>
                              )}
                            </td>
                          </React.Fragment>
                        );
                      }

                      const targetLaneForDay =
                        activeLane && activeLane.day === day ? activeLane.laneIdx : 0;
                      const isHighlighted = Boolean(
                        enableSlotSelection &&
                          selection &&
                          isCellInSelection(selection, day, rowIndex) &&
                          laneIdx === targetLaneForDay
                      );
                      const isSelectionStartRow = Boolean(
                        isHighlighted && selection && rowIndex === selection.startRowIndex
                      );

                      const rowStripeBg =
                        rowIndex % 2 === 0
                          ? 'bg-white dark:bg-slate-900/80'
                          : 'bg-slate-50/50 dark:bg-slate-900/45';
                      const emptyCellClass = isHighlighted
                        ? 'box-border border border-blue-700 bg-blue-100/90 text-blue-950 dark:border-sky-400 dark:bg-sky-900/60 dark:text-sky-100 select-none cursor-pointer overflow-hidden'
                        : enableSlotSelection
                          ? `box-border border border-slate-200 dark:border-slate-800 ${rowStripeBg} hover:bg-blue-50/60 dark:hover:bg-sky-950/50 select-none cursor-crosshair transition-colors overflow-hidden`
                          : `box-border border border-slate-200 dark:border-slate-800 ${rowStripeBg} overflow-hidden`;

                      return (
                        <React.Fragment key={key}>
                          <td
                            data-slot-cell={enableSlotSelection ? 'true' : undefined}
                            data-day={day}
                            data-row-index={rowIndex}
                            data-lane-index={laneIdx}
                            data-highlighted={isHighlighted ? 'true' : undefined}
                            onMouseDown={
                              enableSlotSelection
                                ? (e) => handleEmptyCellMouseDown(e, day, laneIdx, rowIndex)
                                : undefined
                            }
                            onMouseEnter={
                              enableSlotSelection
                                ? () => handleEmptyCellMouseEnter(day, rowIndex)
                                : undefined
                            }
                            className={emptyCellClass}
                          >
                            {isSelectionStartRow && selection ? (
                              <div className="px-1.5 py-0.5 text-center font-mono text-[10px] font-semibold text-blue-900 dark:text-sky-100 truncate">
                                {selection.formattedSlot}
                              </div>
                            ) : null}
                          </td>
                          <td
                            data-day={day}
                            data-row-index={rowIndex}
                            data-lane-index={laneIdx}
                            data-highlighted={isHighlighted ? 'true' : undefined}
                            onMouseDown={
                              enableSlotSelection
                                ? (e) => handleEmptyCellMouseDown(e, day, laneIdx, rowIndex)
                                : undefined
                            }
                            onMouseEnter={
                              enableSlotSelection
                                ? () => handleEmptyCellMouseEnter(day, rowIndex)
                                : undefined
                            }
                            className={emptyCellClass}
                          >
                            {isSelectionStartRow && selectedRoom ? (
                              <div className="px-1 text-center text-[10px] font-semibold text-blue-900 dark:text-sky-100 truncate">
                                {selectedRoom.name}
                              </div>
                            ) : null}
                          </td>
                        </React.Fragment>
                      );
                    });
                  })}
                </tr>
              ))}
            </tbody>
          </table>
            </div>
          )}
        </div>
      )}

      {!collapsed && grid.unparsedEntries.length > 0 && (
        <div className="border-t border-slate-200 bg-amber-50/70 px-5 py-3 text-xs text-amber-900">
          <span className="font-semibold">Unparsed Schedule Slots:</span>{' '}
          {grid.unparsedEntries
            .map((e) => `${e.subjectCode} (${e.sectionName} - ${e.roomName}: ${e.scheduleSlot})`)
            .join(', ')}
        </div>
      )}
    </>
  );

  if (embedded) {
    return <div>{innerContent}</div>;
  }

  return (
    <Surface id={id} className="overflow-hidden scroll-mt-24">
      {innerContent}
    </Surface>
  );
}
