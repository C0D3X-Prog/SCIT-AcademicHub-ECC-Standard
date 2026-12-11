import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Check,
  ChevronDown,
  Clock,
  Eye,
  Palette,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { api, EnrichedClass, EnrichedRoomScheduleRequest } from '../lib/api';
import { useIsMobile } from '../lib/useMediaQuery';
import {
  ALL_SCHEDULE_DAYS,
  buildTimeOptions,
  DAY_SHORT_LABEL,
  filterAndRankInstructors,
  filterAndRankRooms,
  filterAndRankSections,
  findExactInstructorMatch,
  findExactRoomMatch,
  findExactSectionMatch,
  formatInstructorLabel,
  formatRoomLabel,
  formatScheduleSlot,
  formatSectionLabel,
  getInstructorDepartmentInfo,
  getInstructorInlineCompletion,
  getRoomInlineCompletion,
  getScheduleColor,
  getSectionInlineCompletion,
  isRoomOwnedByActor,
  isScheduleSubsetOf,
  normalizeHexColor,
  parseScheduleSlot,
  requiresRoomApproval,
  resolveScheduleDayRemoval,
  SCHEDULE_COLOR_PALETTE,
  SCHEDULE_COLOR_PALETTE_SETS,
  ScheduleDay,
  TimetableCellSelection,
} from '../lib/schedule';
import {
  Department,
  Room,
  Section,
  Subject,
  SystemSettings,
  UserAccount,
} from '../types/academic';
import { ScheduleTimetable } from './ScheduleTimetable';
import { AppNotification, Button, Dialog, Input, Label, Select, StatusTag, Surface } from './ui/primitives';

interface ProgramHeadScheduleSectionProps {
  user: UserAccount;
  department?: Department;
  settings: SystemSettings;
  subjects: Subject[];
  sections: Section[];
  scheduleSections: Section[];
  departments: Department[];
  rooms: Room[];
  campusRooms?: Room[];
  teachers: UserAccount[];
  classes: EnrichedClass[];
  campusClasses?: EnrichedClass[];
  incomingRoomRequests?: EnrichedRoomScheduleRequest[];
  outgoingRoomRequests?: EnrichedRoomScheduleRequest[];
  selectedScheduleView: string;
  onSelectScheduleView: (view: string) => void;
  onRefresh: () => Promise<void>;
  onBanner: (banner: AppNotification | null) => void;
}

const TIME_OPTIONS = buildTimeOptions();

function SearchableSectionCombobox({
  id,
  label,
  sections,
  departments,
  value,
  onChange,
  editableCaretSuggest = false,
}: {
  id: string;
  label: string;
  sections: Section[];
  departments: Department[];
  value: string;
  onChange: (sectionId: string) => void;
  editableCaretSuggest?: boolean;
}) {
  const getOptionLabel = (section: Section) => formatSectionLabel(section, departments);
  const selected = sections.find((section) => section.id === value);
  const [query, setQuery] = useState(selected ? getOptionLabel(selected) : '');
  const [filterQuery, setFilterQuery] = useState(selected ? getOptionLabel(selected) : '');
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const skipInlineRef = useRef(false);
  const internalChangeRef = useRef(false);

  const filteredSections = useMemo(
    () =>
      editableCaretSuggest
        ? filterAndRankSections(sections, departments, filterQuery)
        : sections,
    [editableCaretSuggest, sections, departments, filterQuery]
  );

  useEffect(() => {
    if (!editableCaretSuggest) {
      if (selected) setQuery(getOptionLabel(selected));
      return;
    }
    if (internalChangeRef.current) {
      internalChangeRef.current = false;
      return;
    }
    if (selected) {
      const nextLabel = getOptionLabel(selected);
      setQuery(nextLabel);
      setFilterQuery(nextLabel);
    } else if (value === '') {
      setQuery('');
      setFilterQuery('');
    }
  }, [value, sections, departments, editableCaretSuggest]);

  useLayoutEffect(() => {
    if (!editableCaretSuggest || !pendingSelectionRef.current || !inputRef.current) return;
    const { start, end } = pendingSelectionRef.current;
    pendingSelectionRef.current = null;
    if (document.activeElement === inputRef.current) {
      inputRef.current.setSelectionRange(start, end);
    }
  }, [query, filterQuery, editableCaretSuggest]);

  const emitChange = (sectionId: string) => {
    internalChangeRef.current = true;
    onChange(sectionId);
  };

  const selectSection = (section: Section) => {
    const labelText = getOptionLabel(section);
    pendingSelectionRef.current = null;
    setQuery(labelText);
    setFilterQuery(labelText);
    emitChange(section.id);
    setOpen(false);
  };

  const clearSection = () => {
    pendingSelectionRef.current = null;
    setQuery('');
    setFilterQuery('');
    setHighlightedIndex(0);
    emitChange('');
    setOpen(true);
    inputRef.current?.focus();
  };

  if (!editableCaretSuggest) {
    return (
      <div>
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          type="text"
          list={`${id}-options`}
          autoComplete="off"
          placeholder="Search program or section..."
          value={query}
          onChange={(e) => {
            const nextQuery = e.target.value;
            setQuery(nextQuery);
            const match = sections.find(
              (section) => getOptionLabel(section).toLowerCase() === nextQuery.trim().toLowerCase()
            );
            onChange(match?.id ?? '');
          }}
          aria-describedby={`${id}-help`}
        />
        <datalist id={`${id}-options`}>
          {sections.map((section) => (
            <option key={section.id} value={getOptionLabel(section)} />
          ))}
        </datalist>
        <p id={`${id}-help`} className="mt-1 text-[11px] text-slate-500">
          Search by program code or section name, then select a match.
        </p>
      </div>
    );
  }

  return (
    <div className="relative">
      <Label htmlFor={id}>{label}</Label>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="both"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        aria-activedescendant={
          open && filteredSections[highlightedIndex]
            ? `${id}-option-${filteredSections[highlightedIndex].id}`
            : undefined
        }
        autoComplete="off"
        placeholder="Type or select course & section..."
        value={query}
        className={`h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-800/15 disabled:bg-slate-100 disabled:text-slate-500 ${
          query ? 'pr-14' : 'pr-9'
        }`}
        onFocus={() => {
          setFilterQuery(value ? '' : query);
          setHighlightedIndex(0);
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          const exact = findExactSectionMatch(sections, departments, query);
          if (exact) {
            const nextLabel = getOptionLabel(exact);
            setQuery(nextLabel);
            setFilterQuery(nextLabel);
            if (exact.id !== value) emitChange(exact.id);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Backspace' || event.key === 'Delete') {
            skipInlineRef.current = true;
            return;
          }
          skipInlineRef.current = false;

          if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (!open) {
              setOpen(true);
              setHighlightedIndex(0);
            } else if (filteredSections.length > 0) {
              setHighlightedIndex((prev) => (prev + 1) % filteredSections.length);
            }
            return;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) {
              setOpen(true);
              setHighlightedIndex(Math.max(0, filteredSections.length - 1));
            } else if (filteredSections.length > 0) {
              setHighlightedIndex((prev) =>
                prev <= 0 ? filteredSections.length - 1 : prev - 1
              );
            }
            return;
          }
          if (event.key === 'Escape') {
            setOpen(false);
            return;
          }
          if (event.key === 'Enter' && open && filteredSections.length > 0) {
            event.preventDefault();
            const chosen = filteredSections[highlightedIndex] ?? filteredSections[0];
            if (chosen) selectSection(chosen);
          }
        }}
        onChange={(event) => {
          const typed = event.target.value;
          const nativeEvent = event.nativeEvent as InputEvent | undefined;
          const isDeleting =
            skipInlineRef.current ||
            Boolean(nativeEvent?.inputType && nativeEvent.inputType.startsWith('delete'));
          skipInlineRef.current = false;

          const caretAtEnd =
            event.target.selectionStart !== null &&
            event.target.selectionStart === typed.length &&
            event.target.selectionEnd === typed.length;

          setFilterQuery(typed);
          setHighlightedIndex(0);
          setOpen(true);

          if (!typed.trim()) {
            pendingSelectionRef.current = null;
            setQuery(typed);
            emitChange('');
            return;
          }

          if (!isDeleting && caretAtEnd) {
            const completion = getSectionInlineCompletion(sections, departments, typed);
            if (completion) {
              pendingSelectionRef.current = {
                start: completion.selectionStart,
                end: completion.selectionEnd,
              };
              setQuery(completion.completedText);
              emitChange(completion.section.id);
              return;
            }
          }

          pendingSelectionRef.current = null;
          setQuery(typed);
          const exact = findExactSectionMatch(sections, departments, typed);
          emitChange(exact?.id ?? '');
        }}
      />
      {query && (
        <button
          type="button"
          aria-label="Clear section"
          onMouseDown={(event) => event.preventDefault()}
          onClick={clearSection}
          className="absolute right-7 top-[31px] flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        type="button"
        aria-label="Toggle section suggestions"
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (open) {
            setOpen(false);
          } else {
            setFilterQuery(value ? '' : query);
            setHighlightedIndex(0);
            setOpen(true);
            inputRef.current?.focus();
          }
        }}
        className="absolute right-1.5 top-[31px] flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
      >
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && filteredSections.length > 0 && (
        <div
          id={`${id}-options`}
          role="listbox"
          className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          {filteredSections.map((section, index) => {
            const active = index === highlightedIndex;
            const selectedItem = section.id === value;
            const dept = departments.find((d) => d.id === section.departmentId);
            const deptCode = dept?.code ?? 'Program';
            return (
              <button
                key={section.id}
                id={`${id}-option-${section.id}`}
                type="button"
                role="option"
                aria-selected={selectedItem}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlightedIndex(index)}
                onClick={() => selectSection(section)}
                className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors focus:outline-none cursor-pointer ${
                  active
                    ? 'bg-blue-50 text-blue-950 dark:bg-blue-950/75 dark:text-sky-100'
                    : selectedItem
                      ? 'bg-slate-50 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-800 hover:bg-blue-50 dark:text-slate-200 dark:hover:bg-slate-800/80'
                }`}
              >
                <span className="font-medium truncate">
                  <HighlightedRoomText text={`${deptCode} - ${section.name}`} query={filterQuery} />
                </span>
                <span className="truncate text-slate-500 shrink-0">
                  Year {section.yearLevel}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {open && filterQuery.trim() && filteredSections.length === 0 && (
        <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
          No matching course or section. Try another course code or section name.
        </div>
      )}
    </div>
  );
}

function HighlightedRoomText({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-blue-100 px-0.5 text-blue-950 dark:bg-sky-900/80 dark:text-sky-100 font-semibold">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}

function SearchableRoomCombobox({
  id,
  label,
  rooms,
  departments = [],
  currentUser,
  value,
  onChange,
  editableCaretSuggest = false,
}: {
  id: string;
  label: string;
  rooms: Room[];
  departments?: Department[];
  currentUser?: UserAccount;
  value: string;
  onChange: (roomId: string) => void;
  editableCaretSuggest?: boolean;
}) {
  const getOptionLabel = (room: Room) => formatRoomLabel(room);
  const selected = rooms.find((room) => room.id === value);
  const [query, setQuery] = useState(selected ? getOptionLabel(selected) : '');
  const [filterQuery, setFilterQuery] = useState(selected ? getOptionLabel(selected) : '');
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const skipInlineRef = useRef(false);
  const internalChangeRef = useRef(false);

  const filteredRooms = useMemo(() => {
    if (!editableCaretSuggest) {
      return rooms
        .filter((room) => getOptionLabel(room).toLowerCase().includes(query.trim().toLowerCase()))
        .slice(0, 8);
    }
    return filterAndRankRooms(rooms, filterQuery);
  }, [editableCaretSuggest, rooms, query, filterQuery]);

  useEffect(() => {
    if (internalChangeRef.current) {
      internalChangeRef.current = false;
      return;
    }
    if (selected) {
      const nextLabel = getOptionLabel(selected);
      setQuery(nextLabel);
      setFilterQuery(nextLabel);
    } else if (editableCaretSuggest && value === '') {
      setQuery('');
      setFilterQuery('');
    }
  }, [value, rooms, editableCaretSuggest]);

  useLayoutEffect(() => {
    if (!editableCaretSuggest || !pendingSelectionRef.current || !inputRef.current) return;
    const { start, end } = pendingSelectionRef.current;
    pendingSelectionRef.current = null;
    if (document.activeElement === inputRef.current) {
      inputRef.current.setSelectionRange(start, end);
    }
  }, [query, filterQuery, editableCaretSuggest]);

  const emitChange = (roomId: string) => {
    internalChangeRef.current = true;
    onChange(roomId);
  };

  const selectRoom = (room: Room) => {
    const labelText = getOptionLabel(room);
    pendingSelectionRef.current = null;
    setQuery(labelText);
    setFilterQuery(labelText);
    emitChange(room.id);
    setOpen(false);
  };

  const clearRoom = () => {
    pendingSelectionRef.current = null;
    setQuery('');
    setFilterQuery('');
    setHighlightedIndex(0);
    emitChange('');
    setOpen(true);
    inputRef.current?.focus();
  };

  if (!editableCaretSuggest) {
    return (
      <div className="relative">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={`${id}-options`}
          autoComplete="off"
          placeholder="Search room name or building..."
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(event) => {
            setQuery(event.target.value);
            onChange('');
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false);
            if (event.key === 'Enter' && filteredRooms.length === 1) {
              event.preventDefault();
              selectRoom(filteredRooms[0]);
            }
          }}
        />
        {open && filteredRooms.length > 0 && (
          <div
            id={`${id}-options`}
            role="listbox"
            className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
          >
            {filteredRooms.map((room) => {
              const ownerDeptCode = room.departmentId
                ? departments.find((d) => d.id === room.departmentId)?.code
                : undefined;
              const needsApproval = currentUser
                ? requiresRoomApproval(room, currentUser)
                : false;
              return (
                <button
                  key={room.id}
                  type="button"
                  role="option"
                  aria-selected={room.id === value}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => selectRoom(room)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs text-slate-800 hover:bg-blue-50 focus:bg-blue-50 focus:outline-none"
                >
                  <span className="font-medium truncate">
                    {room.name}
                    {ownerDeptCode ? (
                      <span
                        className={`ml-1.5 text-[10px] font-normal ${
                          needsApproval ? 'text-amber-700' : 'text-slate-500'
                        }`}
                      >
                        ({needsApproval ? `${ownerDeptCode} · Approval required` : ownerDeptCode})
                      </span>
                    ) : null}
                  </span>
                  <span className="text-slate-500 shrink-0">{room.building}</span>
                </button>
              );
            })}
          </div>
        )}
        {open && query.trim() && filteredRooms.length === 0 && (
          <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
            No matching room. Try another room name or building.
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative">
      <Label htmlFor={id}>{label}</Label>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="both"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        aria-activedescendant={
          open && filteredRooms[highlightedIndex]
            ? `${id}-option-${filteredRooms[highlightedIndex].id}`
            : undefined
        }
        autoComplete="off"
        placeholder="Type or select a room..."
        value={query}
        className={`h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-800/15 disabled:bg-slate-100 disabled:text-slate-500 ${
          query ? 'pr-14' : 'pr-9'
        }`}
        onFocus={() => {
          setFilterQuery(value ? '' : query);
          setHighlightedIndex(0);
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          const exact = findExactRoomMatch(rooms, query);
          if (exact) {
            setQuery(getOptionLabel(exact));
            setFilterQuery(getOptionLabel(exact));
            if (exact.id !== value) emitChange(exact.id);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Backspace' || event.key === 'Delete') {
            skipInlineRef.current = true;
            return;
          }
          skipInlineRef.current = false;

          if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (!open) {
              setOpen(true);
              setHighlightedIndex(0);
            } else if (filteredRooms.length > 0) {
              setHighlightedIndex((prev) => (prev + 1) % filteredRooms.length);
            }
            return;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) {
              setOpen(true);
              setHighlightedIndex(Math.max(0, filteredRooms.length - 1));
            } else if (filteredRooms.length > 0) {
              setHighlightedIndex((prev) =>
                prev <= 0 ? filteredRooms.length - 1 : prev - 1
              );
            }
            return;
          }
          if (event.key === 'Escape') {
            setOpen(false);
            return;
          }
          if (event.key === 'Enter' && open && filteredRooms.length > 0) {
            event.preventDefault();
            const chosen = filteredRooms[highlightedIndex] ?? filteredRooms[0];
            if (chosen) selectRoom(chosen);
          }
        }}
        onChange={(event) => {
          const typed = event.target.value;
          const nativeEvent = event.nativeEvent as InputEvent | undefined;
          const isDeleting =
            skipInlineRef.current ||
            Boolean(nativeEvent?.inputType && nativeEvent.inputType.startsWith('delete'));
          skipInlineRef.current = false;

          const caretAtEnd =
            event.target.selectionStart !== null &&
            event.target.selectionStart === typed.length &&
            event.target.selectionEnd === typed.length;

          setFilterQuery(typed);
          setHighlightedIndex(0);
          setOpen(true);

          if (!typed.trim()) {
            pendingSelectionRef.current = null;
            setQuery(typed);
            emitChange('');
            return;
          }

          if (!isDeleting && caretAtEnd) {
            const completion = getRoomInlineCompletion(rooms, typed);
            if (completion) {
              pendingSelectionRef.current = {
                start: completion.selectionStart,
                end: completion.selectionEnd,
              };
              setQuery(completion.completedText);
              emitChange(completion.room.id);
              return;
            }
          }

          pendingSelectionRef.current = null;
          setQuery(typed);
          const exact = findExactRoomMatch(rooms, typed);
          emitChange(exact?.id ?? '');
        }}
      />
      {query && (
        <button
          type="button"
          aria-label="Clear room"
          onMouseDown={(event) => event.preventDefault()}
          onClick={clearRoom}
          className="absolute right-7 top-[31px] flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        type="button"
        aria-label="Toggle room suggestions"
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (open) {
            setOpen(false);
          } else {
            setFilterQuery(value ? '' : query);
            setHighlightedIndex(0);
            setOpen(true);
            inputRef.current?.focus();
          }
        }}
        className="absolute right-1.5 top-[31px] flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
      >
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && filteredRooms.length > 0 && (
        <div
          id={`${id}-options`}
          role="listbox"
          className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          {filteredRooms.map((room, index) => {
            const active = index === highlightedIndex;
            const selectedItem = room.id === value;
            const ownerDeptCode = room.departmentId
              ? departments.find((d) => d.id === room.departmentId)?.code
              : undefined;
            const needsApproval = currentUser
              ? requiresRoomApproval(room, currentUser)
              : false;
            return (
              <button
                key={room.id}
                id={`${id}-option-${room.id}`}
                type="button"
                role="option"
                aria-selected={selectedItem}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlightedIndex(index)}
                onClick={() => selectRoom(room)}
                className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors focus:outline-none cursor-pointer ${
                  active
                    ? 'bg-blue-50 text-blue-950 dark:bg-blue-950/75 dark:text-sky-100'
                    : selectedItem
                      ? 'bg-slate-50 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-800 hover:bg-blue-50 dark:text-slate-200 dark:hover:bg-slate-800/80'
                }`}
              >
                <span className="font-medium truncate">
                  <HighlightedRoomText text={room.name} query={filterQuery} />
                  {ownerDeptCode ? (
                    <span
                      className={`ml-1.5 text-[10px] font-normal ${
                        needsApproval ? 'text-amber-700' : 'text-slate-500'
                      }`}
                    >
                      ({needsApproval ? `${ownerDeptCode} · Approval required` : ownerDeptCode})
                    </span>
                  ) : null}
                </span>
                <span className="truncate text-slate-500 shrink-0">
                  <HighlightedRoomText text={room.building} query={filterQuery} />
                </span>
              </button>
            );
          })}
        </div>
      )}
      {open && filterQuery.trim() && filteredRooms.length === 0 && (
        <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
          No matching room. Try another room name or building.
        </div>
      )}
    </div>
  );
}

function SearchableInstructorCombobox({
  id,
  label,
  instructors,
  departments,
  currentDepartmentId,
  value,
  onChange,
  editableCaretSuggest = true,
}: {
  id: string;
  label: string;
  instructors: UserAccount[];
  departments: Department[];
  currentDepartmentId?: string | null;
  value: string;
  onChange: (teacherId: string) => void;
  editableCaretSuggest?: boolean;
}) {
  const getOptionLabel = (instructor: UserAccount) =>
    formatInstructorLabel(instructor, departments);
  const selected = instructors.find((instructor) => instructor.id === value);
  const [query, setQuery] = useState(selected ? getOptionLabel(selected) : '');
  const [filterQuery, setFilterQuery] = useState(selected ? getOptionLabel(selected) : '');
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const skipInlineRef = useRef(false);
  const internalChangeRef = useRef(false);

  const filteredInstructors = useMemo(
    () => filterAndRankInstructors(instructors, departments, filterQuery),
    [instructors, departments, filterQuery]
  );

  useEffect(() => {
    if (internalChangeRef.current) {
      internalChangeRef.current = false;
      return;
    }
    if (selected) {
      const nextLabel = getOptionLabel(selected);
      setQuery(nextLabel);
      setFilterQuery(nextLabel);
    } else if (value === '') {
      setQuery('');
      setFilterQuery('');
    }
  }, [value, instructors, departments]);

  useLayoutEffect(() => {
    if (!editableCaretSuggest || !pendingSelectionRef.current || !inputRef.current) return;
    const { start, end } = pendingSelectionRef.current;
    pendingSelectionRef.current = null;
    if (document.activeElement === inputRef.current) {
      inputRef.current.setSelectionRange(start, end);
    }
  }, [query, filterQuery, editableCaretSuggest]);

  const emitChange = (teacherId: string) => {
    internalChangeRef.current = true;
    onChange(teacherId);
  };

  const selectInstructor = (instructor: UserAccount) => {
    const labelText = getOptionLabel(instructor);
    pendingSelectionRef.current = null;
    setQuery(labelText);
    setFilterQuery(labelText);
    emitChange(instructor.id);
    setOpen(false);
  };

  const clearInstructor = () => {
    pendingSelectionRef.current = null;
    setQuery('');
    setFilterQuery('');
    setHighlightedIndex(0);
    emitChange('');
    setOpen(true);
    inputRef.current?.focus();
  };

  return (
    <div className="relative">
      <Label htmlFor={id}>{label}</Label>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="both"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        aria-activedescendant={
          open && filteredInstructors[highlightedIndex]
            ? `${id}-option-${filteredInstructors[highlightedIndex].id}`
            : undefined
        }
        autoComplete="off"
        placeholder="Type instructor name or department..."
        value={query}
        className={`h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-800/15 disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-50 dark:placeholder:text-slate-400 dark:focus:border-sky-400 dark:focus:ring-sky-400/20 ${
          query ? 'pr-14' : 'pr-9'
        }`}
        onFocus={() => {
          setFilterQuery(value ? '' : query);
          setHighlightedIndex(0);
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          const exact = findExactInstructorMatch(instructors, departments, query);
          if (exact) {
            const nextLabel = getOptionLabel(exact);
            setQuery(nextLabel);
            setFilterQuery(nextLabel);
            if (exact.id !== value) emitChange(exact.id);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Backspace' || event.key === 'Delete') {
            skipInlineRef.current = true;
            return;
          }
          skipInlineRef.current = false;

          if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (!open) {
              setOpen(true);
              setHighlightedIndex(0);
            } else if (filteredInstructors.length > 0) {
              setHighlightedIndex((prev) => (prev + 1) % filteredInstructors.length);
            }
            return;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) {
              setOpen(true);
              setHighlightedIndex(Math.max(0, filteredInstructors.length - 1));
            } else if (filteredInstructors.length > 0) {
              setHighlightedIndex((prev) =>
                prev <= 0 ? filteredInstructors.length - 1 : prev - 1
              );
            }
            return;
          }
          if (event.key === 'Escape') {
            setOpen(false);
            return;
          }
          if (event.key === 'Enter' && open && filteredInstructors.length > 0) {
            event.preventDefault();
            const chosen = filteredInstructors[highlightedIndex] ?? filteredInstructors[0];
            if (chosen) selectInstructor(chosen);
          }
        }}
        onChange={(event) => {
          const typed = event.target.value;
          const nativeEvent = event.nativeEvent as InputEvent | undefined;
          const isDeleting =
            skipInlineRef.current ||
            Boolean(nativeEvent?.inputType && nativeEvent.inputType.startsWith('delete'));
          skipInlineRef.current = false;

          const caretAtEnd =
            event.target.selectionStart !== null &&
            event.target.selectionStart === typed.length &&
            event.target.selectionEnd === typed.length;

          setFilterQuery(typed);
          setHighlightedIndex(0);
          setOpen(true);

          if (!typed.trim()) {
            pendingSelectionRef.current = null;
            setQuery(typed);
            emitChange('');
            return;
          }

          if (editableCaretSuggest && !isDeleting && caretAtEnd) {
            const completion = getInstructorInlineCompletion(instructors, departments, typed);
            if (completion) {
              pendingSelectionRef.current = {
                start: completion.selectionStart,
                end: completion.selectionEnd,
              };
              setQuery(completion.completedText);
              emitChange(completion.instructor.id);
              return;
            }
          }

          pendingSelectionRef.current = null;
          setQuery(typed);
          const exact = findExactInstructorMatch(instructors, departments, typed);
          emitChange(exact?.id ?? '');
        }}
      />
      {query && (
        <button
          type="button"
          aria-label="Clear instructor"
          onMouseDown={(event) => event.preventDefault()}
          onClick={clearInstructor}
          className="absolute right-7 top-[31px] flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        type="button"
        aria-label="Toggle instructor suggestions"
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (open) {
            setOpen(false);
          } else {
            setFilterQuery(value ? '' : query);
            setHighlightedIndex(0);
            setOpen(true);
            inputRef.current?.focus();
          }
        }}
        className="absolute right-1.5 top-[31px] flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
      >
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && filteredInstructors.length > 0 && (
        <div
          id={`${id}-options`}
          role="listbox"
          className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          {filteredInstructors.map((instructor, index) => {
            const active = index === highlightedIndex;
            const selectedItem = instructor.id === value;
            const deptInfo = getInstructorDepartmentInfo(instructor, departments);
            const isCrossDept = Boolean(
              deptInfo.isAssigned &&
                currentDepartmentId &&
                instructor.departmentId !== currentDepartmentId
            );
            return (
              <button
                key={instructor.id}
                id={`${id}-option-${instructor.id}`}
                type="button"
                role="option"
                aria-selected={selectedItem}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlightedIndex(index)}
                onClick={() => selectInstructor(instructor)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors focus:outline-none cursor-pointer ${
                  active
                    ? 'bg-blue-50 text-blue-950 dark:bg-sky-900/60 dark:text-sky-50'
                    : selectedItem
                      ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-50'
                      : 'text-slate-800 hover:bg-blue-50 dark:text-slate-100 dark:hover:bg-slate-800/90'
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-medium truncate">
                    <HighlightedRoomText text={instructor.fullName} query={filterQuery} />
                  </span>
                  {deptInfo.name && deptInfo.name !== deptInfo.code ? (
                    <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">
                      <HighlightedRoomText text={deptInfo.name} query={filterQuery} />
                    </span>
                  ) : null}
                </span>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    isCrossDept
                      ? 'border border-amber-300 bg-amber-100 text-amber-950 dark:border-amber-700 dark:bg-amber-900/70 dark:text-amber-100'
                      : deptInfo.isAssigned
                        ? 'border border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                        : 'border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {isCrossDept ? (
                    <>
                      Cross-dept - <HighlightedRoomText text={deptInfo.code} query={filterQuery} />
                    </>
                  ) : (
                    <HighlightedRoomText text={deptInfo.code} query={filterQuery} />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {open && filterQuery.trim() && filteredInstructors.length === 0 && (
        <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
          No matching instructor. Try another name or department code.
        </div>
      )}
    </div>
  );
}
export function ProgramHeadScheduleSection({
  user,
  department,
  settings,
  subjects,
  sections,
  scheduleSections,
  departments,
  rooms,
  campusRooms: campusRoomsProp,
  teachers,
  classes,
  campusClasses: campusClassesProp,
  incomingRoomRequests = [],
  outgoingRoomRequests = [],
  selectedScheduleView,
  onSelectScheduleView,
  onRefresh,
  onBanner,
}: ProgramHeadScheduleSectionProps) {
  const isMobile = useIsMobile();
  const campusRooms = campusRoomsProp ?? rooms;
  const campusClasses = campusClassesProp ?? classes;
  const activeTeachers = useMemo(() => teachers.filter((t) => t.active), [teachers]);
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);
  const [highlightApprovalSection, setHighlightApprovalSection] = useState(false);
  const [previewRequestId, setPreviewRequestId] = useState<string | null>(null);
  const [rejectingRequest, setRejectingRequest] =
    useState<EnrichedRoomScheduleRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const incomingPendingRequests = useMemo(
    () => incomingRoomRequests.filter((r) => r.status === 'pending'),
    [incomingRoomRequests]
  );
  const [selectedCampusRoomView, setSelectedCampusRoomView] = useState('room:all');
  const [campusScheduleOpen, setCampusScheduleOpen] = useState(true);
  const [teacherScheduleCollapsibleOpen, setTeacherScheduleCollapsibleOpen] = useState(
    () => selectedScheduleView.startsWith('teacher:') && selectedScheduleView !== 'teacher:all'
  );
  const [selectionResetKey, setSelectionResetKey] = useState(0);

  useEffect(() => {
    if (selectedScheduleView.startsWith('teacher:') && selectedScheduleView !== 'teacher:all') {
      setTeacherScheduleCollapsibleOpen(true);
    }
  }, [selectedScheduleView]);

  const handleToggleCampusSchedule = () => {
    setCampusScheduleOpen((prev) => {
      const next = !prev;
      if (!next) {
        setTeacherScheduleCollapsibleOpen(true);
      }
      return next;
    });
  };

  const handleToggleTeacherSchedule = (nextOpen: boolean) => {
    setTeacherScheduleCollapsibleOpen(nextOpen);
    if (!nextOpen) {
      setCampusScheduleOpen(true);
    }
  };

  const scrollToApprovalSection = () => {
    const el = document.getElementById('ph-room-approval-requests');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setHighlightApprovalSection(true);
      window.setTimeout(() => setHighlightApprovalSection(false), 2200);
    }
  };

  const handleViewPendingRequest = (reqItem: EnrichedRoomScheduleRequest) => {
    setPreviewRequestId(reqItem.id);
    setCampusScheduleOpen(true);
    setSelectedCampusRoomView(`room:${reqItem.roomId}`);
    window.requestAnimationFrame(() => {
      document.getElementById('ph-campus-room-schedules')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });
  };

  const openRejectModal = (reqItem: EnrichedRoomScheduleRequest) => {
    setRejectingRequest(reqItem);
    setRejectReason('');
    setRejectError(null);
  };

  // Direct Add Schedule dialog state (triggered when highlighting timetable cells)
  const [directAddOpen, setDirectAddOpen] = useState(false);
  const [directSubId, setDirectSubId] = useState(subjects[0]?.id ?? '');
  const [directSecId, setDirectSecId] = useState('');
  const [directRoomId, setDirectRoomId] = useState('');
  const [directTeacherId, setDirectTeacherId] = useState(activeTeachers[0]?.id ?? '');
  const [directDays, setDirectDays] = useState<ScheduleDay[]>(['Monday']);
  const [directStartMin, setDirectStartMin] = useState(7 * 60);
  const [directEndMin, setDirectEndMin] = useState(8 * 60);
  const [directColor, setDirectColor] = useState(SCHEDULE_COLOR_PALETTE[0].id);
  const [directSubmitting, setDirectSubmitting] = useState(false);
  const [directError, setDirectError] = useState<string | null>(null);

  // Assign Class form state + Schedule Slot Builder
  const [assignSubId, setAssignSubId] = useState(subjects[0]?.id ?? '');
  const [assignSecId, setAssignSecId] = useState('');
  const [assignRoomId, setAssignRoomId] = useState('');
  const [assignTeacherId, setAssignTeacherId] = useState(activeTeachers[0]?.id ?? '');
  const [assignDays, setAssignDays] = useState<ScheduleDay[]>(['Monday']);
  const [assignStartMin, setAssignStartMin] = useState(7 * 60); // 7:00 AM
  const [assignEndMin, setAssignEndMin] = useState(10 * 60); // 10:00 AM
  const [assignColor, setAssignColor] = useState(SCHEDULE_COLOR_PALETTE[0].id);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [activePaletteId, setActivePaletteId] = useState<'pastel' | 'vivid' | 'neutral'>('pastel');
  const paletteContainerRef = useRef<HTMLDivElement | null>(null);
  const activeAssignColor = useMemo(() => getScheduleColor(assignColor), [assignColor]);
  const [customHexDraft, setCustomHexDraft] = useState(activeAssignColor.bgHex);
  const activePaletteSet = useMemo(
    () =>
      SCHEDULE_COLOR_PALETTE_SETS.find((p) => p.id === activePaletteId) ??
      SCHEDULE_COLOR_PALETTE_SETS[0],
    [activePaletteId]
  );

  useEffect(() => {
    setCustomHexDraft(activeAssignColor.bgHex);
  }, [activeAssignColor.bgHex]);

  useEffect(() => {
    if (!paletteOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        paletteContainerRef.current &&
        !paletteContainerRef.current.contains(event.target as Node)
      ) {
        setPaletteOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPaletteOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [paletteOpen]);

  // Keep selections valid when catalog items are added/deleted
  useEffect(() => {
    if (!subjects.some((s) => s.id === assignSubId)) {
      setAssignSubId(subjects[0]?.id ?? '');
    }
  }, [subjects, assignSubId]);

  useEffect(() => {
    if (assignSecId && !scheduleSections.some((s) => s.id === assignSecId)) {
      setAssignSecId('');
    }
  }, [scheduleSections, assignSecId]);

  useEffect(() => {
    if (assignRoomId && !campusRooms.some((r) => r.id === assignRoomId)) {
      setAssignRoomId('');
    }
  }, [campusRooms, assignRoomId]);

  useEffect(() => {
    if (assignTeacherId && !activeTeachers.some((t) => t.id === assignTeacherId)) {
      setAssignTeacherId('');
    }
  }, [activeTeachers, assignTeacherId]);

  // Catalog Add forms
  const [subCode, setSubCode] = useState('');
  const [subTitle, setSubTitle] = useState('');
  const [subUnits, setSubUnits] = useState(3);
  const [subAllowCrossCourse, setSubAllowCrossCourse] = useState(false);
  const [subAllowedDeptIds, setSubAllowedDeptIds] = useState<string[]>([]);

  const [secName, setSecName] = useState('');
  const [secYear, setSecYear] = useState(1);

  const [roomName, setRoomName] = useState('');
  const [roomCap, setRoomCap] = useState(40);
  const [roomBldg, setRoomBldg] = useState('');

  // Edit modals: Subject, Section, Room, Class Assignment
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const [editSubCode, setEditSubCode] = useState('');
  const [editSubTitle, setEditSubTitle] = useState('');
  const [editSubUnits, setEditSubUnits] = useState(3);
  const [editSubAllowCrossCourse, setEditSubAllowCrossCourse] = useState(false);
  const [editSubAllowedDeptIds, setEditSubAllowedDeptIds] = useState<string[]>([]);

  const [editingSection, setEditingSection] = useState<Section | null>(null);
  const [editSecName, setEditSecName] = useState('');
  const [editSecYear, setEditSecYear] = useState(1);

  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [editRoomName, setEditRoomName] = useState('');
  const [editRoomCap, setEditRoomCap] = useState(40);
  const [editRoomBldg, setEditRoomBldg] = useState('');

  const [editingClass, setEditingClass] = useState<EnrichedClass | null>(null);
  const [editingBlockDay, setEditingBlockDay] = useState<ScheduleDay | null>(null);
  const [editClsSubId, setEditClsSubId] = useState('');
  const [editClsSecId, setEditClsSecId] = useState('');
  const [editClsRoomId, setEditClsRoomId] = useState('');
  const [editClsTeacherId, setEditClsTeacherId] = useState('');
  const [editClsDays, setEditClsDays] = useState<ScheduleDay[]>(['Monday']);
  const [editClsStartMin, setEditClsStartMin] = useState(7 * 60);
  const [editClsEndMin, setEditClsEndMin] = useState(10 * 60);
  const [editClsColor, setEditClsColor] = useState(SCHEDULE_COLOR_PALETTE[0].id);

  // Confirm delete dialog
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'subject' | 'section' | 'room' | 'class';
    id: string;
    label: string;
  } | null>(null);

  const toggleDay = (
    current: ScheduleDay[],
    setter: React.Dispatch<React.SetStateAction<ScheduleDay[]>>,
    day: ScheduleDay
  ) => {
    if (current.includes(day)) {
      if (current.length === 1) return; // keep at least one day selected
      setter(current.filter((d) => d !== day));
    } else {
      setter(ALL_SCHEDULE_DAYS.filter((d) => d === day || current.includes(d)));
    }
  };

  const formattedAssignSlot = useMemo(
    () => formatScheduleSlot(assignDays, assignStartMin, assignEndMin),
    [assignDays, assignStartMin, assignEndMin]
  );

  const selectedAssignRoom = useMemo(
    () => campusRooms.find((r) => r.id === assignRoomId) ?? null,
    [campusRooms, assignRoomId]
  );
  const selectedAssignRoomDept = useMemo(
    () =>
      selectedAssignRoom?.departmentId
        ? departments.find((d) => d.id === selectedAssignRoom.departmentId) ?? null
        : null,
    [departments, selectedAssignRoom]
  );
  const assignNeedsApproval = useMemo(
    () => Boolean(selectedAssignRoom && requiresRoomApproval(selectedAssignRoom, user)),
    [selectedAssignRoom, user]
  );

  const handleDirectAddFromSelection = (
    selection: TimetableCellSelection,
    context: { roomId?: string; teacherId?: string }
  ) => {
    setDirectDays(selection.days);
    setDirectStartMin(selection.startMinutes);
    setDirectEndMin(selection.endMinutes);
    setDirectSubId(assignSubId || subjects[0]?.id || '');
    setDirectSecId(assignSecId || '');
    setDirectRoomId(context.roomId || assignRoomId || '');
    setDirectTeacherId(context.teacherId || assignTeacherId || activeTeachers[0]?.id || '');
    setDirectColor(assignColor || SCHEDULE_COLOR_PALETTE[0].id);
    setDirectError(null);
    setDirectAddOpen(true);
  };

  const handleConfigureFromSelection = (
    selection: TimetableCellSelection,
    context: { roomId?: string; teacherId?: string }
  ) => {
    setAssignDays(selection.days);
    setAssignStartMin(selection.startMinutes);
    setAssignEndMin(selection.endMinutes);
    if (context.roomId) setAssignRoomId(context.roomId);
    if (context.teacherId) setAssignTeacherId(context.teacherId);
    onBanner(null);

    const formEl = document.getElementById('ph-add-class-section');
    formEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => {
      const targetFocus =
        !assignSecId
          ? document.getElementById('ph-sec')
          : !context.roomId && !assignRoomId
            ? document.getElementById('ph-room')
            : document.getElementById('ph-sub');
      targetFocus?.focus();
    }, 250);
  };

  const handleSaveDirectAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    onBanner(null);
    setDirectError(null);
    if (!directSubId || !directSecId || !directRoomId || !directTeacherId) {
      setDirectError('Select a Subject, Year & Section, Campus Room, and Instructor before adding.');
      return;
    }
    if (directDays.length === 0 || directEndMin <= directStartMin) {
      setDirectError('End time must be later than start time and at least one day must be selected.');
      return;
    }

    const slotLabel = formatScheduleSlot(directDays, directStartMin, directEndMin);
    const chosenRoom = campusRooms.find((r) => r.id === directRoomId) ?? null;
    const chosenRoomDept = chosenRoom?.departmentId
      ? departments.find((d) => d.id === chosenRoom.departmentId) ?? null
      : null;

    setDirectSubmitting(true);
    try {
      const result = await api.createClass({
        departmentId: user.departmentId ?? undefined,
        subjectId: directSubId,
        sectionId: directSecId,
        roomId: directRoomId,
        teacherId: directTeacherId,
        scheduleSlot: slotLabel,
        color: directColor,
      });
      setDirectAddOpen(false);
      setDirectError(null);
      setSelectionResetKey((prev) => prev + 1);
      await onRefresh();
      if (result.pendingApproval) {
        const ownerDeptCode =
          result.roomRequest?.targetDepartment?.code ??
          chosenRoomDept?.code ??
          'owning department';
        onBanner({
          tone: 'info',
          title: 'Room Approval Requested',
          text: `Room approval requested from ${ownerDeptCode} Program Head for ${chosenRoom?.name ?? 'this room'} (${slotLabel}). It will appear on the official schedule once approved.`,
        });
      } else {
        onBanner({
          tone: 'success',
          text: `Added "${slotLabel}" to the schedule.`,
        });
      }
    } catch (err) {
      setDirectError(err instanceof Error ? err.message : 'Failed to add class schedule.');
    } finally {
      setDirectSubmitting(false);
    }
  };

  const handleAssignClass = async (e: React.FormEvent) => {
    e.preventDefault();
    onBanner(null);
    if (!assignSubId || !assignSecId || !assignRoomId || !assignTeacherId) {
      onBanner({
        tone: 'danger',
        text: 'Select a Subject, Year & Section, Room, and Instructor before assigning.',
      });
      return;
    }
    if (assignDays.length === 0 || assignEndMin <= assignStartMin) {
      onBanner({
        tone: 'danger',
        text: 'End time must be later than start time and at least one day must be selected.',
      });
      return;
    }
    try {
      const result = await api.createClass({
        departmentId: user.departmentId ?? undefined,
        subjectId: assignSubId,
        sectionId: assignSecId,
        roomId: assignRoomId,
        teacherId: assignTeacherId,
        scheduleSlot: formattedAssignSlot,
        color: assignColor,
      });
      await onRefresh();
      if (result.pendingApproval) {
        const ownerDeptCode =
          result.roomRequest?.targetDepartment?.code ??
          selectedAssignRoomDept?.code ??
          'owning department';
        onBanner({
          tone: 'info',
          title: 'Room Approval Requested',
          text: `Room approval requested from ${ownerDeptCode} Program Head for ${selectedAssignRoom?.name ?? 'this room'} (${formattedAssignSlot}). It will appear on the official schedule once approved.`,
        });
      } else {
        onBanner({
          tone: 'success',
          text: `Added "${formattedAssignSlot}" to the department and instructor schedule.`,
        });
      }
    } catch (err) {
      onBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to create class assignment.',
      });
    }
  };

  const openEditClass = (cls: EnrichedClass, clickedDay?: ScheduleDay) => {
    setEditingClass(cls);
    setEditingBlockDay(clickedDay ?? null);
    setEditClsSubId(cls.subjectId);
    setEditClsSecId(cls.sectionId);
    setEditClsRoomId(cls.roomId);
    setEditClsTeacherId(cls.teacherId);
    setEditClsColor(cls.color ?? SCHEDULE_COLOR_PALETTE[0].id);
    const parsed = parseScheduleSlot(cls.scheduleSlot);
    if (parsed) {
      setEditClsDays(parsed.days);
      setEditClsStartMin(parsed.startMinutes);
      setEditClsEndMin(parsed.endMinutes);
    } else {
      setEditClsDays(['Monday']);
      setEditClsStartMin(8 * 60);
      setEditClsEndMin(11 * 60);
    }
  };

  const applyEditClassUpdate = async (
    nextDays: ScheduleDay[],
    customMessage?: string
  ) => {
    if (!editingClass) return;
    if (nextDays.length === 0 || editClsEndMin <= editClsStartMin) {
      onBanner({
        tone: 'danger',
        text: 'End time must be later than start time and at least one day must be selected.',
      });
      return;
    }
    try {
      const nextSlot = formatScheduleSlot(nextDays, editClsStartMin, editClsEndMin);
      const result = await api.updateClass(editingClass.id, {
        subjectId: editClsSubId,
        sectionId: editClsSecId,
        roomId: editClsRoomId,
        teacherId: editClsTeacherId,
        scheduleSlot: nextSlot,
        color: editClsColor,
      });
      setEditingClass(null);
      setEditingBlockDay(null);
      await onRefresh();
      if (result.pendingApproval) {
        const ownerDeptCode = result.roomRequest?.targetDepartment?.code ?? 'owning department';
        onBanner({
          tone: 'info',
          title: 'Room Approval Requested',
          text: `Reschedule approval requested from ${ownerDeptCode} Program Head for ${result.roomRequest?.room?.name ?? 'the selected room'} (${nextSlot}).`,
        });
      } else {
        onBanner({
          tone: 'success',
          text: customMessage ?? `Updated class schedule (${nextSlot}).`,
        });
      }
    } catch (err) {
      onBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update class schedule.',
      });
    }
  };

  const handleSaveEditClass = async (e: React.FormEvent) => {
    e.preventDefault();
    await applyEditClassUpdate(editClsDays);
  };

  const handleApproveRoomRequest = async (reqItem: EnrichedRoomScheduleRequest) => {
    setBusyRequestId(reqItem.id);
    onBanner(null);
    try {
      await api.approveRoomRequest(reqItem.id);
      if (previewRequestId === reqItem.id) {
        setPreviewRequestId(null);
      }
      await onRefresh();
      onBanner({
        tone: 'success',
        text: `Approved ${reqItem.requestingDepartment?.code ?? 'department'} request for ${reqItem.room?.name ?? 'room'} (${reqItem.scheduleSlot}). The class is now on the official schedule.`,
      });
    } catch (err) {
      onBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to approve room schedule request.',
      });
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleConfirmRejectRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingRequest) return;
    const trimmedReason = rejectReason.trim();
    if (!trimmedReason) {
      setRejectError('Please provide a note or message explaining why this request was rejected.');
      return;
    }
    setBusyRequestId(rejectingRequest.id);
    setRejectError(null);
    onBanner(null);
    try {
      await api.rejectRoomRequest(rejectingRequest.id, trimmedReason);
      const closedRequestId = rejectingRequest.id;
      const deptCode = rejectingRequest.requestingDepartment?.code ?? 'department';
      const rmName = rejectingRequest.room?.name ?? 'room';
      const slot = rejectingRequest.scheduleSlot;
      setRejectingRequest(null);
      setRejectReason('');
      if (previewRequestId === closedRequestId) {
        setPreviewRequestId(null);
      }
      await onRefresh();
      onBanner({
        tone: 'success',
        title: 'Room Request Declined',
        text: `Declined ${deptCode} request for ${rmName} (${slot}) with note: "${trimmedReason}"`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to decline room schedule request.';
      setRejectError(msg);
      onBanner({
        tone: 'danger',
        text: msg,
      });
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleCancelRoomRequest = async (reqItem: EnrichedRoomScheduleRequest) => {
    setBusyRequestId(reqItem.id);
    onBanner(null);
    try {
      await api.cancelRoomRequest(reqItem.id);
      await onRefresh();
      onBanner({
        tone: 'success',
        text: `Cancelled pending request for ${reqItem.room?.name ?? 'room'} (${reqItem.scheduleSlot}).`,
      });
    } catch (err) {
      onBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to cancel room schedule request.',
      });
    } finally {
      setBusyRequestId(null);
    }
  };

  const otherDepartments = useMemo(
    () => departments.filter((d) => d.id !== (department?.id ?? user.departmentId)),
    [departments, department?.id, user.departmentId]
  );

  // Catalog Create handlers
  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    onBanner(null);
    if (subAllowCrossCourse && subAllowedDeptIds.length === 0) {
      onBanner({
        tone: 'danger',
        text: 'Select at least one allowed other course when cross-course enrollment is enabled.',
      });
      return;
    }
    try {
      await api.createSubject({
        code: subCode,
        title: subTitle,
        units: Number(subUnits),
        departmentId: user.departmentId ?? undefined,
        allowCrossCourse: subAllowCrossCourse,
        allowedDepartmentIds: subAllowCrossCourse ? subAllowedDeptIds : [],
      });
      setSubCode('');
      setSubTitle('');
      setSubUnits(3);
      setSubAllowCrossCourse(false);
      setSubAllowedDeptIds([]);
      await onRefresh();
      onBanner({ tone: 'success', text: 'Subject created in department catalog.' });
    } catch (err) {
      onBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to create subject.',
      });
    }
  };

  const handleCreateSection = async (e: React.FormEvent) => {
    e.preventDefault();
    onBanner(null);
    try {
      await api.createSection({
        name: secName,
        yearLevel: Number(secYear),
        departmentId: user.departmentId ?? undefined,
      });
      setSecName('');
      await onRefresh();
      onBanner({ tone: 'success', text: 'Section created in department catalog.' });
    } catch (err) {
      onBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to create section.',
      });
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    onBanner(null);
    try {
      await api.createRoom({
        name: roomName,
        capacity: Number(roomCap),
        building: roomBldg,
      });
      setRoomName('');
      setRoomBldg('');
      setRoomCap(40);
      await onRefresh();
      onBanner({ tone: 'success', text: 'Room added to campus directory.' });
    } catch (err) {
      onBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to create room.',
      });
    }
  };

  // Catalog Edit handlers
  const handleSaveSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSubject) return;
    if (editSubAllowCrossCourse && editSubAllowedDeptIds.length === 0) {
      onBanner({
        tone: 'danger',
        text: 'Select at least one allowed other course when cross-course enrollment is enabled.',
      });
      return;
    }
    try {
      await api.updateSubject(editingSubject.id, {
        code: editSubCode,
        title: editSubTitle,
        units: Number(editSubUnits),
        allowCrossCourse: editSubAllowCrossCourse,
        allowedDepartmentIds: editSubAllowCrossCourse ? editSubAllowedDeptIds : [],
      });
      setEditingSubject(null);
      await onRefresh();
      onBanner({ tone: 'success', text: `Updated subject ${editSubCode.toUpperCase()}.` });
    } catch (err) {
      onBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update subject.',
      });
    }
  };

  const handleSaveSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSection) return;
    try {
      await api.updateSection(editingSection.id, {
        name: editSecName,
        yearLevel: Number(editSecYear),
      });
      setEditingSection(null);
      await onRefresh();
      onBanner({ tone: 'success', text: `Updated section ${editSecName.toUpperCase()}.` });
    } catch (err) {
      onBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update section.',
      });
    }
  };

  const handleSaveRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoom) return;
    try {
      await api.updateRoom(editingRoom.id, {
        name: editRoomName,
        capacity: Number(editRoomCap),
        building: editRoomBldg,
      });
      setEditingRoom(null);
      await onRefresh();
      onBanner({ tone: 'success', text: `Updated room ${editRoomName}.` });
    } catch (err) {
      onBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update room.',
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    onBanner(null);
    try {
      if (target.kind === 'subject') {
        await api.deleteSubject(target.id);
      } else if (target.kind === 'section') {
        await api.deleteSection(target.id);
      } else if (target.kind === 'room') {
        await api.deleteRoom(target.id);
      } else if (target.kind === 'class') {
        await api.deleteClass(target.id);
      }
      await onRefresh();
      onBanner({ tone: 'success', text: `Deleted ${target.label}.` });
    } catch (err) {
      onBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : `Failed to delete ${target.label}.`,
      });
    }
  };

  const visibleClassList = useMemo(() => {
    if (selectedScheduleView.startsWith('teacher:') && selectedScheduleView !== 'teacher:all') {
      const teacherId = selectedScheduleView.slice('teacher:'.length);
      return classes.filter((c) => c.teacherId === teacherId);
    }
    if (selectedScheduleView.startsWith('room:') && selectedScheduleView !== 'room:all') {
      const roomId = selectedScheduleView.slice('room:'.length);
      return classes.filter((c) => c.roomId === roomId);
    }
    return classes;
  }, [classes, selectedScheduleView]);

  const selectedTeacherSummary = useMemo(() => {
    if (selectedScheduleView.startsWith('teacher:') && selectedScheduleView !== 'teacher:all') {
      const tId = selectedScheduleView.slice('teacher:'.length);
      return teachers.find((t) => t.id === tId)?.fullName ?? 'Selected Instructor';
    }
    return `All ${department?.code ?? 'Department'} Instructors`;
  }, [selectedScheduleView, teachers, department?.code]);

  return (
    <div className="space-y-6">
      {/* 1. Primary Weekly Class Schedule Matrix: Campus Room Schedules (collapsible) */}
      <ScheduleTimetable
        id="ph-campus-room-schedules"
        classes={campusClasses}
        semester={settings.semester}
        academicYear={settings.academicYear}
        departmentCode={department?.code}
        rooms={campusRooms}
        departments={departments}
        currentUser={user}
        viewSelectorMode="rooms"
        selectedScheduleView={selectedCampusRoomView}
        onSelectScheduleView={setSelectedCampusRoomView}
        title="Campus Room Schedules"
        pendingApprovalCount={incomingPendingRequests.length}
        onPendingApprovalClick={scrollToApprovalSection}
        pendingRequests={incomingPendingRequests}
        previewRequestId={previewRequestId}
        onSelectPendingRequest={handleViewPendingRequest}
        onApprovePendingRequest={handleApproveRoomRequest}
        onRejectPendingRequest={openRejectModal}
        onClearPreviewRequest={() => setPreviewRequestId(null)}
        busyRequestId={busyRequestId}
        showEmptyGrid
        onEditClass={openEditClass}
        canEditClass={(cls) =>
          user.role === 'super_admin' || cls.departmentId === user.departmentId
        }
        enableSlotSelection
        onDirectAddSlot={handleDirectAddFromSelection}
        onConfigureSlot={handleConfigureFromSelection}
        selectionResetKey={selectionResetKey}
        collapsible
        collapsed={!campusScheduleOpen}
        onToggleCollapse={handleToggleCampusSchedule}
        onNotify={onBanner}
      />

      {/* 2. Collapsible Schedule View per Department or Individual Teacher */}
      <Surface className="overflow-hidden">
        <details open={teacherScheduleCollapsibleOpen}>
          <summary
            onClick={(e) => {
              e.preventDefault();
              handleToggleTeacherSchedule(!teacherScheduleCollapsibleOpen);
            }}
            aria-expanded={teacherScheduleCollapsibleOpen}
            className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3.5 sm:py-4 text-sm hover:bg-slate-50"
          >
            <span className="min-w-0">
              <span className="block font-semibold text-slate-900">
                Department &amp; Instructor Schedule View
              </span>
              <span className="mt-0.5 block text-xs text-slate-500">
                {teacherScheduleCollapsibleOpen ? 'Viewing' : 'Expand to view or filter'} the weekly timetable matrix by department or individual instructor ({selectedTeacherSummary}).
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-2 sm:gap-3">
              <span className="text-xs font-medium text-blue-900">
                {classes.length} department {classes.length === 1 ? 'class' : 'classes'}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap">
                <span>{teacherScheduleCollapsibleOpen ? 'Collapse' : 'Expand'}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-slate-500 transition-transform ${
                    teacherScheduleCollapsibleOpen ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </span>
          </summary>
          <div className="border-t border-slate-200 p-3.5 sm:p-4">
            <ScheduleTimetable
              classes={classes}
              semester={settings.semester}
              academicYear={settings.academicYear}
              departmentCode={department?.code}
              teachers={teachers}
              viewSelectorMode="teachers"
              selectedScheduleView={selectedScheduleView}
              onSelectScheduleView={onSelectScheduleView}
              onEditClass={openEditClass}
              enableSlotSelection
              onDirectAddSlot={handleDirectAddFromSelection}
              onConfigureSlot={handleConfigureFromSelection}
              selectionResetKey={selectionResetKey}
              showEmptyGrid
              embedded
              onNotify={onBanner}
            />
          </div>
        </details>
      </Surface>

      {/* 3. Assign Subject + Section + Room + Schedule to Teacher */}
      <Surface id="ph-add-class-section" className="p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Add Class to Schedule
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Assign a Subject, Year & Section, Campus Room, and weekly time slot to one Instructor. Overlapping room or instructor slots are automatically blocked.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-700 bg-slate-100 border border-slate-200 rounded-md px-2.5 py-1">
            Slot: {formattedAssignSlot}
          </div>
        </div>

        <form onSubmit={handleAssignClass} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <Label htmlFor="ph-sub">Subject</Label>
              <Select
                id="ph-sub"
                value={assignSubId}
                onChange={(e) => setAssignSubId(e.target.value)}
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} - {s.title}
                  </option>
                ))}
              </Select>
            </div>
            <SearchableSectionCombobox
              id="ph-sec"
              label="Year & Section"
              sections={scheduleSections}
              departments={departments}
              value={assignSecId}
              onChange={setAssignSecId}
              editableCaretSuggest
            />
            <SearchableRoomCombobox
              id="ph-room"
              label="Campus Room"
              rooms={campusRooms}
              departments={departments}
              currentUser={user}
              value={assignRoomId}
              onChange={setAssignRoomId}
              editableCaretSuggest
            />
            <SearchableInstructorCombobox
              id="ph-tch"
              label="Assigned Instructor"
              instructors={activeTeachers}
              departments={departments}
              currentDepartmentId={user.departmentId}
              value={assignTeacherId}
              onChange={setAssignTeacherId}
              editableCaretSuggest
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end pt-1">
            <div className="lg:col-span-4">
              <Label>Class Days</Label>
              <div className="flex flex-wrap gap-1.5">
                {ALL_SCHEDULE_DAYS.map((day) => {
                  const selected = assignDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => toggleDay(assignDays, setAssignDays, day)}
                      aria-pressed={selected}
                      className={`h-10 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        selected
                          ? 'border-blue-900 bg-blue-900 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {DAY_SHORT_LABEL[day]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-2">
              <Label htmlFor="ph-start-time">Start Time</Label>
              <Select
                id="ph-start-time"
                value={assignStartMin}
                onChange={(e) => {
                  const nextStart = Number(e.target.value);
                  setAssignStartMin(nextStart);
                  if (assignEndMin <= nextStart) {
                    setAssignEndMin(Math.min(21 * 60, nextStart + 60));
                  }
                }}
              >
                {TIME_OPTIONS.slice(0, -1).map((opt) => (
                  <option key={opt.minutes} value={opt.minutes}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>

            <div className="lg:col-span-2">
              <Label htmlFor="ph-end-time">End Time</Label>
              <Select
                id="ph-end-time"
                value={assignEndMin}
                onChange={(e) => setAssignEndMin(Number(e.target.value))}
              >
                {TIME_OPTIONS.filter((opt) => opt.minutes > assignStartMin).map((opt) => (
                  <option key={opt.minutes} value={opt.minutes}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>

            <div className="lg:col-span-2">
              <Label>Block Color</Label>
              <div className="relative" ref={paletteContainerRef}>
                <button
                  type="button"
                  id="ph-color-palette-trigger"
                  onClick={() => setPaletteOpen((prev) => !prev)}
                  aria-haspopup="dialog"
                  aria-expanded={paletteOpen}
                  aria-label="Change block color palette"
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 flex items-center justify-between gap-2 text-xs text-slate-900 hover:border-blue-800 focus:border-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-800/15 cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-5 w-5 rounded border border-slate-400 shrink-0"
                      style={{ backgroundColor: activeAssignColor.bgHex }}
                    />
                    <span className="font-medium truncate">{activeAssignColor.label}</span>
                  </span>
                  <span className="flex items-center gap-1 text-slate-500 shrink-0">
                    <Palette className="h-3.5 w-3.5" />
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform ${
                        paletteOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </button>

                {paletteOpen && (
                  <div
                    role="dialog"
                    aria-label="Block color palette changer"
                    className="absolute left-0 sm:left-auto sm:right-0 z-30 mt-1.5 w-full min-w-[260px] max-w-[288px] sm:w-72 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xl space-y-3 dark:border-slate-700 dark:bg-slate-900"
                  >
                    <div>
                      <div className="text-[11px] font-semibold text-slate-600 mb-1.5">
                        Color Palette
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {SCHEDULE_COLOR_PALETTE_SETS.map((paletteSet) => {
                          const isCurrentSet = activePaletteId === paletteSet.id;
                          return (
                            <button
                              key={paletteSet.id}
                              type="button"
                              onClick={() => setActivePaletteId(paletteSet.id)}
                              aria-pressed={isCurrentSet}
                              className={`rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                                isCurrentSet
                                  ? 'border-blue-900 bg-blue-50 text-blue-950'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {paletteSet.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] font-semibold text-slate-600 mb-1.5">
                        Swatches ({activePaletteSet.name})
                      </div>
                      <div className="grid grid-cols-8 gap-1.5">
                        {activePaletteSet.colors.map((c) => {
                          const active = assignColor === c.id;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setAssignColor(c.id);
                                setPaletteOpen(false);
                              }}
                              aria-label={`Color ${c.label}`}
                              aria-pressed={active}
                              title={`${c.label} (${c.bgHex})`}
                              style={{ backgroundColor: c.bgHex }}
                              className={`h-6 w-6 rounded border cursor-pointer transition-transform ${
                                active
                                  ? 'border-slate-900 ring-2 ring-slate-900 dark:border-slate-100 dark:ring-slate-100 scale-110'
                                  : 'border-slate-300 dark:border-slate-600 hover:scale-105'
                              }`}
                            />
                          );
                        })}
                      </div>
                    </div>

                    <div className="border-t border-slate-200 pt-2.5 space-y-2">
                      <label
                        htmlFor="ph-custom-color"
                        className="block text-[11px] font-semibold text-slate-600"
                      >
                        Custom Color Picker
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="ph-custom-color"
                          type="color"
                          value={activeAssignColor.bgHex}
                          onChange={(e) => setAssignColor(e.target.value.toUpperCase())}
                          aria-label="Pick custom block color"
                          className="h-8 w-10 rounded border border-slate-300 bg-white p-0.5 cursor-pointer shrink-0"
                        />
                        <input
                          id="ph-custom-color-hex"
                          type="text"
                          value={customHexDraft}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCustomHexDraft(val);
                            const norm = normalizeHexColor(val);
                            if (norm) setAssignColor(norm);
                          }}
                          placeholder="#67E8F9"
                          aria-label="Custom color hex code"
                          className="h-8 flex-1 rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-blue-800 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div
                      className="rounded-md border border-slate-800 px-3 py-1.5 text-center text-[11px] font-semibold"
                      style={{
                        backgroundColor: activeAssignColor.bgHex,
                        color: activeAssignColor.textHex ?? '#0F172A',
                      }}
                    >
                      Preview: {activeAssignColor.label} ({activeAssignColor.bgHex})
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-2 flex justify-end">
              <Button type="submit" className="w-full">
                {assignNeedsApproval ? (
                  <Clock className="h-4 w-4" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                {assignNeedsApproval ? 'Request Approval' : 'Assign Class'}
              </Button>
            </div>
          </div>

          {assignNeedsApproval && selectedAssignRoom && (
            <div
              role="note"
              className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
            >
              <span className="font-semibold">{selectedAssignRoom.name}</span> was created by{' '}
              <span className="font-semibold">
                {selectedAssignRoomDept?.code ?? 'another department'}
              </span>
              . Submitting this schedule will send a room approval request to the{' '}
              {selectedAssignRoomDept?.code ?? 'owning'} Program Head before it is officially added.
            </div>
          )}
        </form>

        {/* Scheduled Classes Quick-Manage Table */}
        {visibleClassList.length > 0 && (
          <div className="mt-6 border-t border-slate-200 pt-5">
            <h3 className="text-xs font-semibold text-slate-700 mb-2.5">
              Scheduled Classes ({visibleClassList.length})
            </h3>
            {isMobile ? (
              <div className="space-y-2.5">
                {visibleClassList.map((cls) => (
                  <div
                    key={cls.id}
                    className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900">
                          {cls.subject?.code} - {cls.subject?.title}
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          {cls.section?.name} · {cls.room?.name}
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-slate-700 shrink-0">
                        {cls.scheduleSlot}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                      <span className="text-slate-700">{cls.teacher?.fullName}</span>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openEditClass(cls)}
                          aria-label={`Edit schedule ${cls.subject?.code} ${cls.section?.name}`}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setConfirmDelete({
                              kind: 'class',
                              id: cls.id,
                              label: `${cls.subject?.code ?? 'Class'} (${cls.section?.name ?? ''} · ${cls.scheduleSlot})`,
                            })
                          }
                          aria-label={`Delete schedule ${cls.subject?.code} ${cls.section?.name}`}
                          className="text-red-700 hover:bg-red-50"
                        >
                          Remove
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3.5 py-2 font-medium">Subject</th>
                      <th className="px-3.5 py-2 font-medium">Section</th>
                      <th className="px-3.5 py-2 font-medium">Room</th>
                      <th className="px-3.5 py-2 font-medium">Schedule</th>
                      <th className="px-3.5 py-2 font-medium">Instructor</th>
                      <th className="px-3.5 py-2 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleClassList.map((cls) => (
                      <tr key={cls.id} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-2 font-medium text-slate-900">
                          {cls.subject?.code} - {cls.subject?.title}
                        </td>
                        <td className="px-3.5 py-2 text-slate-800">{cls.section?.name}</td>
                        <td className="px-3.5 py-2 text-slate-700">{cls.room?.name}</td>
                        <td className="px-3.5 py-2 font-mono text-slate-700">{cls.scheduleSlot}</td>
                        <td className="px-3.5 py-2 text-slate-800">{cls.teacher?.fullName}</td>
                        <td className="px-3.5 py-2 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => openEditClass(cls)}
                            aria-label={`Edit schedule ${cls.subject?.code} ${cls.section?.name}`}
                            className="text-blue-900 hover:underline font-medium cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDelete({
                                kind: 'class',
                                id: cls.id,
                                label: `${cls.subject?.code ?? 'Class'} (${cls.section?.name ?? ''} · ${cls.scheduleSlot})`,
                              })
                            }
                            aria-label={`Delete schedule ${cls.subject?.code} ${cls.section?.name}`}
                            className="text-red-700 hover:underline font-medium cursor-pointer"
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Surface>

      {/* 3. Department Catalog Management: Subjects, Year & Sections, Campus Rooms with Edit & Delete */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        {/* Department Subjects */}
        <Surface className="p-4 sm:p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Department Subjects
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Add, update, or remove {department?.code ?? 'department'} subjects.
            </p>
          </div>
          <form onSubmit={handleCreateSubject} className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <Label htmlFor="new-sub-code">Code</Label>
                <Input
                  id="new-sub-code"
                  required
                  placeholder="IT 408"
                  value={subCode}
                  onChange={(e) => setSubCode(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="new-sub-units">Units</Label>
                <Input
                  id="new-sub-units"
                  type="number"
                  min="1"
                  max="12"
                  value={subUnits}
                  onChange={(e) => setSubUnits(Number(e.target.value) || 3)}
                />
              </div>
            </div>
            <div>
              <Label htmlFor="new-sub-title">Title</Label>
              <Input
                id="new-sub-title"
                required
                placeholder="Capstone Project 2"
                value={subTitle}
                onChange={(e) => setSubTitle(e.target.value)}
              />
            </div>
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <Label htmlFor="new-sub-scope">Student Course Eligibility</Label>
              <Select
                id="new-sub-scope"
                value={subAllowCrossCourse ? 'cross' : 'own'}
                onChange={(e) => {
                  const isCross = e.target.value === 'cross';
                  setSubAllowCrossCourse(isCross);
                  if (!isCross) setSubAllowedDeptIds([]);
                }}
              >
                <option value="own">
                  {department?.code ?? 'Department'} Course Only (Restricted)
                </option>
                <option value="cross">
                  Allow Specific Other Courses
                </option>
              </Select>
              {subAllowCrossCourse && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] font-medium text-slate-600">
                    Also allow students from:
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {otherDepartments.map((dept) => {
                      const checked = subAllowedDeptIds.includes(dept.id);
                      return (
                        <label
                          key={dept.id}
                          className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSubAllowedDeptIds((prev) =>
                                e.target.checked
                                  ? [...prev, dept.id]
                                  : prev.filter((id) => id !== dept.id)
                              );
                            }}
                            className="rounded border-slate-300 text-blue-900"
                          />
                          <span className="font-mono font-medium">{dept.code}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <Button type="submit" variant="outline" size="sm" className="w-full">
              Create Subject
            </Button>
          </form>

          <div className="border-t border-slate-200 pt-3">
            <div className="text-xs font-medium text-slate-600 mb-2">
              Added Subjects ({subjects.length})
            </div>
            {subjects.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">No subjects added yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {subjects.map((sub) => {
                  const allowedOtherCodes = (sub.allowedDepartmentIds ?? [])
                    .map((id) => departments.find((d) => d.id === id)?.code)
                    .filter((c): c is string => Boolean(c));
                  const scopeLabel =
                    sub.allowCrossCourse && allowedOtherCodes.length > 0
                      ? `Open to ${department?.code ?? 'Own'}, ${allowedOtherCodes.join(', ')}`
                      : `${department?.code ?? 'Own'} only`;
                  return (
                  <li
                    key={sub.id}
                    className="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">
                        {sub.code} · {sub.title}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
                        {sub.units} {sub.units === 1 ? 'unit' : 'units'} · {scopeLabel}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSubject(sub);
                          setEditSubCode(sub.code);
                          setEditSubTitle(sub.title);
                          setEditSubUnits(sub.units);
                          setEditSubAllowCrossCourse(Boolean(sub.allowCrossCourse));
                          setEditSubAllowedDeptIds(sub.allowedDepartmentIds ?? []);
                        }}
                        aria-label={`Edit subject ${sub.code}`}
                        className="p-1.5 rounded hover:bg-slate-100 text-slate-600 hover:text-blue-900 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({
                            kind: 'subject',
                            id: sub.id,
                            label: `subject ${sub.code} - ${sub.title}`,
                          })
                        }
                        aria-label={`Delete subject ${sub.code}`}
                        className="p-1.5 rounded hover:bg-red-50 text-slate-500 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Surface>

        {/* Year & Sections */}
        <Surface className="p-4 sm:p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Year & Sections
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Add, update, or remove {department?.code ?? 'department'} class sections.
            </p>
          </div>
          <form onSubmit={handleCreateSection} className="space-y-3">
            <div>
              <Label htmlFor="new-sec-name">Section Name</Label>
              <Input
                id="new-sec-name"
                required
                placeholder={`${department?.code ?? 'BSIT'} 2A`}
                value={secName}
                onChange={(e) => setSecName(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="new-sec-yr">Year Level</Label>
              <Select
                id="new-sec-yr"
                value={secYear}
                onChange={(e) => setSecYear(Number(e.target.value))}
              >
                {[1, 2, 3, 4, 5].map((y) => (
                  <option key={y} value={y}>
                    Year {y}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="submit" variant="outline" size="sm" className="w-full">
              Create Section
            </Button>
          </form>

          <div className="border-t border-slate-200 pt-3">
            <div className="text-xs font-medium text-slate-600 mb-2">
              Added Year & Sections ({sections.length})
            </div>
            {sections.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">No sections added yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {sections.map((sec) => (
                  <li
                    key={sec.id}
                    className="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">
                        {sec.name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Year {sec.yearLevel}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSection(sec);
                          setEditSecName(sec.name);
                          setEditSecYear(sec.yearLevel);
                        }}
                        aria-label={`Edit section ${sec.name}`}
                        className="p-1.5 rounded hover:bg-slate-100 text-slate-600 hover:text-blue-900 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({
                            kind: 'section',
                            id: sec.id,
                            label: `section ${sec.name}`,
                          })
                        }
                        aria-label={`Delete section ${sec.name}`}
                        className="p-1.5 rounded hover:bg-red-50 text-slate-500 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Surface>

        {/* Campus Rooms */}
        <Surface className="p-4 sm:p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Campus Rooms
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Create and manage rooms registered by you. Only rooms you created appear below.
            </p>
          </div>
          <form onSubmit={handleCreateRoom} className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <Label htmlFor="new-rm-name">Room Name</Label>
                <Input
                  id="new-rm-name"
                  required
                  placeholder="CL 1"
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="new-rm-cap">Capacity</Label>
                <Input
                  id="new-rm-cap"
                  type="number"
                  min="5"
                  value={roomCap}
                  onChange={(e) => setRoomCap(Number(e.target.value) || 40)}
                />
              </div>
            </div>
            <div>
              <Label htmlFor="new-rm-bldg">Building - Department</Label>
              <Input
                id="new-rm-bldg"
                required
                placeholder="Sapphire - BSIT"
                value={roomBldg}
                onChange={(e) => setRoomBldg(e.target.value)}
              />
            </div>
            <Button type="submit" variant="outline" size="sm" className="w-full">
              <Building2 className="h-3.5 w-3.5" />
              Add Room
            </Button>
          </form>

          <div className="border-t border-slate-200 pt-3">
            <div className="text-xs font-medium text-slate-600 mb-2">
              Registered Rooms ({rooms.length})
            </div>
            {rooms.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">No rooms created by you yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {rooms.map((rm) => (
                  <li
                    key={rm.id}
                    className="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">
                        {rm.name}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {rm.building} · Cap {rm.capacity}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRoom(rm);
                          setEditRoomName(rm.name);
                          setEditRoomCap(rm.capacity);
                          setEditRoomBldg(rm.building);
                        }}
                        aria-label={`Edit room ${rm.name}`}
                        className="p-1.5 rounded hover:bg-slate-100 text-slate-600 hover:text-blue-900 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({
                            kind: 'room',
                            id: rm.id,
                            label: `room ${rm.name}`,
                          })
                        }
                        aria-label={`Delete room ${rm.name}`}
                        className="p-1.5 rounded hover:bg-red-50 text-slate-500 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Surface>
      </div>

      {/* 4. Cross-Department Room Schedule Approval Requests */}
      {(incomingRoomRequests.length > 0 || outgoingRoomRequests.length > 0) && (
        <Surface
          id="ph-room-approval-requests"
          className={`p-4 sm:p-5 space-y-5 scroll-mt-24 transition-shadow ${
            highlightApprovalSection ? 'ring-2 ring-amber-500 border-amber-400' : ''
          }`}
          data-testid="room-approval-requests"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Cross-Department Room Approval Requests
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                View pending requests inside the schedule matrix before approving or rejecting with a note, or track requests you submitted for other departments&apos; rooms.
              </p>
            </div>
            {incomingPendingRequests.length > 0 && (
              <StatusTag tone="warning">
                {incomingPendingRequests.length} incoming pending
              </StatusTag>
            )}
          </div>

          {incomingRoomRequests.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-700">
                Incoming Requests for Your Rooms ({incomingRoomRequests.length})
              </div>
              {isMobile ? (
                <div className="space-y-2.5">
                  {incomingRoomRequests.map((reqItem) => (
                    <div
                      key={reqItem.id}
                      className={`rounded-lg border border-slate-200 p-3 space-y-2.5 text-xs ${
                        previewRequestId === reqItem.id ? 'bg-amber-50/70' : 'bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">
                            {reqItem.requestingDepartment?.code ?? 'Department'} · {reqItem.room?.name ?? 'Room'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {reqItem.requestedBy?.fullName ?? 'Program Head'}
                          </div>
                        </div>
                        <StatusTag
                          tone={
                            reqItem.status === 'approved'
                              ? 'success'
                              : reqItem.status === 'rejected'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {reqItem.status === 'pending'
                            ? 'Pending'
                            : reqItem.status === 'approved'
                              ? 'Approved'
                              : 'Declined'}
                        </StatusTag>
                      </div>
                      <div className="text-slate-700 space-y-0.5">
                        <div>
                          {reqItem.subject?.code} · {reqItem.section?.name}
                        </div>
                        <div className="text-[11px] text-slate-600">
                          {reqItem.teacher?.fullName ?? 'Instructor'} ·{' '}
                          <span className="font-mono">{reqItem.scheduleSlot}</span>
                        </div>
                      </div>
                      {reqItem.status === 'rejected' && reqItem.rejectionReason && (
                        <div className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-900">
                          <span className="font-semibold">Note:</span> {reqItem.rejectionReason}
                        </div>
                      )}
                      {reqItem.status === 'pending' ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyRequestId === reqItem.id}
                            onClick={() => handleViewPendingRequest(reqItem)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            View
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busyRequestId === reqItem.id}
                            onClick={() => handleApproveRoomRequest(reqItem)}
                          >
                            <Check className="h-3.5 w-3.5" />
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyRequestId === reqItem.id}
                            onClick={() => openRejectModal(reqItem)}
                          >
                            <X className="h-3.5 w-3.5" />
                            Reject
                          </Button>
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-400">Reviewed</div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-3.5 py-2 font-medium">Requesting Dept</th>
                        <th className="px-3.5 py-2 font-medium">Room</th>
                        <th className="px-3.5 py-2 font-medium">Subject & Section</th>
                        <th className="px-3.5 py-2 font-medium">Instructor</th>
                        <th className="px-3.5 py-2 font-medium">Schedule</th>
                        <th className="px-3.5 py-2 font-medium">Status</th>
                        <th className="px-3.5 py-2 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {incomingRoomRequests.map((reqItem) => (
                        <tr
                          key={reqItem.id}
                          className={`hover:bg-slate-50/70 ${
                            previewRequestId === reqItem.id ? 'bg-amber-50/70' : ''
                          }`}
                        >
                          <td className="px-3.5 py-2">
                            <div className="font-semibold text-slate-900">
                              {reqItem.requestingDepartment?.code ?? 'Department'}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {reqItem.requestedBy?.fullName ?? 'Program Head'}
                            </div>
                          </td>
                          <td className="px-3.5 py-2 font-medium text-slate-900">
                            {reqItem.room?.name ?? 'Room'}
                          </td>
                          <td className="px-3.5 py-2 text-slate-800">
                            {reqItem.subject?.code} · {reqItem.section?.name}
                          </td>
                          <td className="px-3.5 py-2 text-slate-700">
                            {reqItem.teacher?.fullName ?? 'Instructor'}
                          </td>
                          <td className="px-3.5 py-2 font-mono text-slate-700">
                            {reqItem.scheduleSlot}
                          </td>
                          <td className="px-3.5 py-2">
                            <StatusTag
                              tone={
                                reqItem.status === 'approved'
                                  ? 'success'
                                  : reqItem.status === 'rejected'
                                    ? 'danger'
                                    : 'warning'
                              }
                            >
                              {reqItem.status === 'pending'
                                ? 'Pending'
                                : reqItem.status === 'approved'
                                  ? 'Approved'
                                  : 'Declined'}
                            </StatusTag>
                            {reqItem.status === 'rejected' && reqItem.rejectionReason && (
                              <div className="mt-1.5 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-[11px] text-red-900 max-w-xs whitespace-normal">
                                <span className="font-semibold">Note:</span> {reqItem.rejectionReason}
                              </div>
                            )}
                          </td>
                          <td className="px-3.5 py-2 text-right whitespace-nowrap">
                            {reqItem.status === 'pending' ? (
                              <div className="inline-flex items-center gap-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busyRequestId === reqItem.id}
                                  onClick={() => handleViewPendingRequest(reqItem)}
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                  View
                                </Button>
                                <Button
                                  size="sm"
                                  variant="primary"
                                  disabled={busyRequestId === reqItem.id}
                                  onClick={() => handleApproveRoomRequest(reqItem)}
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  Approve
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busyRequestId === reqItem.id}
                                  onClick={() => openRejectModal(reqItem)}
                                >
                                  <X className="h-3.5 w-3.5" />
                                  Reject
                                </Button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">Reviewed</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {outgoingRoomRequests.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-700">
                Your Outgoing Room Requests ({outgoingRoomRequests.length})
              </div>
              {isMobile ? (
                <div className="space-y-2.5">
                  {outgoingRoomRequests.map((reqItem) => (
                    <div
                      key={reqItem.id}
                      className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">
                            {reqItem.room?.name ?? 'Room'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Owner: {reqItem.targetDepartment?.code ?? 'Department'}
                            {reqItem.targetOwner ? ` (${reqItem.targetOwner.fullName})` : ''}
                          </div>
                        </div>
                        <StatusTag
                          tone={
                            reqItem.status === 'approved'
                              ? 'success'
                              : reqItem.status === 'rejected'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {reqItem.status === 'pending'
                            ? 'Pending Approval'
                            : reqItem.status === 'approved'
                              ? 'Approved'
                              : 'Declined'}
                        </StatusTag>
                      </div>
                      <div className="text-slate-700 space-y-0.5">
                        <div>
                          {reqItem.subject?.code} · {reqItem.section?.name}
                        </div>
                        <div className="text-[11px] text-slate-600">
                          {reqItem.teacher?.fullName ?? 'Instructor'} ·{' '}
                          <span className="font-mono">{reqItem.scheduleSlot}</span>
                        </div>
                      </div>
                      {reqItem.status === 'rejected' && reqItem.rejectionReason && (
                        <div
                          data-testid={`outgoing-rejection-note-${reqItem.id}`}
                          className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-900"
                        >
                          <span className="font-semibold">
                            Note from {reqItem.targetDepartment?.code ?? 'Room Owner'}:
                          </span>{' '}
                          {reqItem.rejectionReason}
                        </div>
                      )}
                      <div className="flex items-center justify-end pt-1 border-t border-slate-100">
                        {reqItem.status === 'pending' ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyRequestId === reqItem.id}
                            onClick={() => handleCancelRoomRequest(reqItem)}
                            className="text-red-700 border-red-200 hover:bg-red-50"
                          >
                            Cancel Request
                          </Button>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {reqItem.status === 'approved' ? 'Added to Schedule' : 'Declined'}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-3.5 py-2 font-medium">Target Room & Owner</th>
                        <th className="px-3.5 py-2 font-medium">Subject & Section</th>
                        <th className="px-3.5 py-2 font-medium">Instructor</th>
                        <th className="px-3.5 py-2 font-medium">Schedule</th>
                        <th className="px-3.5 py-2 font-medium">Status</th>
                        <th className="px-3.5 py-2 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {outgoingRoomRequests.map((reqItem) => (
                        <tr key={reqItem.id} className="hover:bg-slate-50/70">
                          <td className="px-3.5 py-2">
                            <div className="font-semibold text-slate-900">
                              {reqItem.room?.name ?? 'Room'}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Owner: {reqItem.targetDepartment?.code ?? 'Department'}
                              {reqItem.targetOwner ? ` (${reqItem.targetOwner.fullName})` : ''}
                            </div>
                          </td>
                          <td className="px-3.5 py-2 text-slate-800">
                            {reqItem.subject?.code} · {reqItem.section?.name}
                          </td>
                          <td className="px-3.5 py-2 text-slate-700">
                            {reqItem.teacher?.fullName ?? 'Instructor'}
                          </td>
                          <td className="px-3.5 py-2 font-mono text-slate-700">
                            {reqItem.scheduleSlot}
                          </td>
                          <td className="px-3.5 py-2">
                            <StatusTag
                              tone={
                                reqItem.status === 'approved'
                                  ? 'success'
                                  : reqItem.status === 'rejected'
                                    ? 'danger'
                                    : 'warning'
                              }
                            >
                              {reqItem.status === 'pending'
                                ? 'Pending Approval'
                                : reqItem.status === 'approved'
                                  ? 'Approved'
                                  : 'Declined'}
                            </StatusTag>
                            {reqItem.status === 'rejected' && reqItem.rejectionReason && (
                              <div
                                data-testid={`outgoing-rejection-note-${reqItem.id}`}
                                className="mt-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-900 max-w-xs whitespace-normal"
                              >
                                <span className="font-semibold">
                                  Note from {reqItem.targetDepartment?.code ?? 'Room Owner'}:
                                </span>{' '}
                                {reqItem.rejectionReason}
                              </div>
                            )}
                          </td>
                          <td className="px-3.5 py-2 text-right whitespace-nowrap">
                            {reqItem.status === 'pending' ? (
                              <button
                                type="button"
                                disabled={busyRequestId === reqItem.id}
                                onClick={() => handleCancelRoomRequest(reqItem)}
                                className="text-red-700 hover:underline font-medium cursor-pointer disabled:opacity-50"
                              >
                                Cancel Request
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {reqItem.status === 'approved' ? 'Added to Schedule' : 'Declined'}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </Surface>
      )}

      {/* Modal: Edit Subject */}
      <Dialog
        open={Boolean(editingSubject)}
        onClose={() => setEditingSubject(null)}
        title={`Update Subject ${editingSubject?.code ?? ''}`}
      >
        <form onSubmit={handleSaveSubject} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <Label htmlFor="edit-sub-code">Subject Code</Label>
              <Input
                id="edit-sub-code"
                required
                value={editSubCode}
                onChange={(e) => setEditSubCode(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="edit-sub-units">Units</Label>
              <Input
                id="edit-sub-units"
                type="number"
                min="1"
                max="12"
                required
                value={editSubUnits}
                onChange={(e) => setEditSubUnits(Number(e.target.value) || 3)}
              />
            </div>
          </div>
          <div>
            <Label htmlFor="edit-sub-title">Subject Title</Label>
            <Input
              id="edit-sub-title"
              required
              value={editSubTitle}
              onChange={(e) => setEditSubTitle(e.target.value)}
            />
          </div>
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <Label htmlFor="edit-sub-scope">Student Course Eligibility</Label>
            <Select
              id="edit-sub-scope"
              value={editSubAllowCrossCourse ? 'cross' : 'own'}
              onChange={(e) => {
                const isCross = e.target.value === 'cross';
                setEditSubAllowCrossCourse(isCross);
                if (!isCross) setEditSubAllowedDeptIds([]);
              }}
            >
              <option value="own">
                {department?.code ?? 'Department'} Course Only (Restricted)
              </option>
              <option value="cross">
                Allow Specific Other Courses
              </option>
            </Select>
            {editSubAllowCrossCourse && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-medium text-slate-600">
                  Also allow students from:
                </div>
                <div className="flex flex-wrap gap-2">
                  {otherDepartments.map((dept) => {
                    const checked = editSubAllowedDeptIds.includes(dept.id);
                    return (
                      <label
                        key={dept.id}
                        className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setEditSubAllowedDeptIds((prev) =>
                              e.target.checked
                                ? [...prev, dept.id]
                                : prev.filter((id) => id !== dept.id)
                            );
                          }}
                          className="rounded border-slate-300 text-blue-900"
                        />
                        <span className="font-mono font-medium">{dept.code}</span>
                        <span className="text-slate-500">· {dept.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="outline" onClick={() => setEditingSubject(null)}>
              Cancel
            </Button>
            <Button type="submit">Save Subject</Button>
          </div>
        </form>
      </Dialog>

      {/* Modal: Edit Section */}
      <Dialog
        open={Boolean(editingSection)}
        onClose={() => setEditingSection(null)}
        title={`Update Section ${editingSection?.name ?? ''}`}
      >
        <form onSubmit={handleSaveSection} className="space-y-4">
          <div>
            <Label htmlFor="edit-sec-name">Section Name</Label>
            <Input
              id="edit-sec-name"
              required
              value={editSecName}
              onChange={(e) => setEditSecName(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="edit-sec-yr">Year Level</Label>
            <Select
              id="edit-sec-yr"
              value={editSecYear}
              onChange={(e) => setEditSecYear(Number(e.target.value))}
            >
              {[1, 2, 3, 4, 5].map((y) => (
                <option key={y} value={y}>
                  Year {y}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="outline" onClick={() => setEditingSection(null)}>
              Cancel
            </Button>
            <Button type="submit">Save Section</Button>
          </div>
        </form>
      </Dialog>

      {/* Modal: Edit Room */}
      <Dialog
        open={Boolean(editingRoom)}
        onClose={() => setEditingRoom(null)}
        title={`Update Room ${editingRoom?.name ?? ''}`}
      >
        <form onSubmit={handleSaveRoom} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <Label htmlFor="edit-rm-name">Room Name</Label>
              <Input
                id="edit-rm-name"
                required
                value={editRoomName}
                onChange={(e) => setEditRoomName(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="edit-rm-cap">Capacity</Label>
              <Input
                id="edit-rm-cap"
                type="number"
                min="5"
                max="300"
                required
                value={editRoomCap}
                onChange={(e) => setEditRoomCap(Number(e.target.value) || 40)}
              />
            </div>
          </div>
          <div>
            <Label htmlFor="edit-rm-bldg">Building - Department</Label>
            <Input
              id="edit-rm-bldg"
              required
              placeholder="Sapphire - BSIT"
              value={editRoomBldg}
              onChange={(e) => setEditRoomBldg(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="outline" onClick={() => setEditingRoom(null)}>
              Cancel
            </Button>
            <Button type="submit">Save Room</Button>
          </div>
        </form>
      </Dialog>

      {/* Modal: Edit Scheduled Class */}
      <Dialog
        open={Boolean(editingClass)}
        onClose={() => {
          setEditingClass(null);
          setEditingBlockDay(null);
        }}
        title="Update Class Schedule"
        description={
          editingClass
            ? `Currently ${editingClass.subject?.code} · ${editingClass.section?.name} · ${editingClass.scheduleSlot}`
            : undefined
        }
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveEditClass} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="edit-cls-sub">Subject</Label>
              <Select
                id="edit-cls-sub"
                value={editClsSubId}
                onChange={(e) => setEditClsSubId(e.target.value)}
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} - {s.title}
                  </option>
                ))}
              </Select>
            </div>
            <SearchableSectionCombobox
              id="edit-cls-sec"
              label="Year & Section"
              sections={scheduleSections}
              departments={departments}
              value={editClsSecId}
              onChange={setEditClsSecId}
            />
            <SearchableRoomCombobox
              id="edit-cls-room"
              label="Campus Room"
              rooms={campusRooms}
              departments={departments}
              currentUser={user}
              value={editClsRoomId}
              onChange={setEditClsRoomId}
            />
            <SearchableInstructorCombobox
              id="edit-cls-tch"
              label="Assigned Instructor"
              instructors={activeTeachers}
              departments={departments}
              currentDepartmentId={user.departmentId}
              value={editClsTeacherId}
              onChange={setEditClsTeacherId}
              editableCaretSuggest
            />
          </div>

          <div>
            <Label>Class Days</Label>
            <div className="flex flex-wrap gap-1.5">
              {ALL_SCHEDULE_DAYS.map((day) => {
                const selected = editClsDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => toggleDay(editClsDays, setEditClsDays, day)}
                    aria-pressed={selected}
                    className={`h-9 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      selected
                        ? 'border-blue-900 bg-blue-900 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {DAY_SHORT_LABEL[day]}
                  </button>
                );
              })}
            </div>
            {editingClass && (() => {
              const resolution = resolveScheduleDayRemoval(
                editingClass.scheduleSlot,
                editClsDays,
                editClsStartMin,
                editClsEndMin
              );
              if (resolution.originalDays.length <= 1) return null;
              if (resolution.action === 'update_days' && resolution.nextScheduleSlot) {
                const keptLabels = resolution.retainedDays.map((d) => DAY_SHORT_LABEL[d]).join(' / ');
                const removedLabels = resolution.removedDays.map((d) => DAY_SHORT_LABEL[d]).join(' / ');
                return (
                  <p className="mt-1.5 text-[11px] font-medium text-blue-900">
                    Removing {removedLabels} - remaining highlighted{' '}
                    {resolution.retainedDays.length === 1 ? 'day' : 'days'} ({keptLabels}) will be retained.
                  </p>
                );
              }
              return (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Click any highlighted day above to unselect it while keeping the remaining highlighted days.
                </p>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <Label htmlFor="edit-cls-start">Start Time</Label>
              <Select
                id="edit-cls-start"
                value={editClsStartMin}
                onChange={(e) => {
                  const nextStart = Number(e.target.value);
                  setEditClsStartMin(nextStart);
                  if (editClsEndMin <= nextStart) {
                    setEditClsEndMin(Math.min(21 * 60, nextStart + 60));
                  }
                }}
              >
                {TIME_OPTIONS.slice(0, -1).map((opt) => (
                  <option key={opt.minutes} value={opt.minutes}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="edit-cls-end">End Time</Label>
              <Select
                id="edit-cls-end"
                value={editClsEndMin}
                onChange={(e) => setEditClsEndMin(Number(e.target.value))}
              >
                {TIME_OPTIONS.filter((opt) => opt.minutes > editClsStartMin).map((opt) => (
                  <option key={opt.minutes} value={opt.minutes}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Block Color</Label>
              <div className="flex items-center gap-1.5 h-10">
                {SCHEDULE_COLOR_PALETTE.map((c) => {
                  const active = editClsColor === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setEditClsColor(c.id)}
                      aria-label={`Edit color ${c.label}`}
                      aria-pressed={active}
                      style={{ backgroundColor: c.bgHex }}
                      className={`h-6 w-6 rounded border cursor-pointer ${
                        active
                          ? 'border-slate-900 ring-2 ring-slate-900 scale-110'
                          : 'border-slate-400'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {(() => {
            const editRoom = campusRooms.find((r) => r.id === editClsRoomId);
            const editNextSlot = formatScheduleSlot(editClsDays, editClsStartMin, editClsEndMin);
            const roomChanged = Boolean(editingClass && editRoom && editRoom.id !== editingClass.roomId);
            const expandsSlot = Boolean(
              editingClass &&
                editNextSlot !== editingClass.scheduleSlot &&
                !isScheduleSubsetOf(editNextSlot, editingClass.scheduleSlot)
            );
            const needsEditApproval = Boolean(
              editingClass &&
                editRoom &&
                (roomChanged || expandsSlot) &&
                requiresRoomApproval(editRoom, user)
            );
            if (!needsEditApproval || !editRoom) return null;
            const editRoomDept = editRoom.departmentId
              ? departments.find((d) => d.id === editRoom.departmentId)
              : undefined;
            return (
              <div
                role="note"
                className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
              >
                <span className="font-semibold">{editRoom.name}</span> was created by{' '}
                <span className="font-semibold">
                  {editRoomDept?.code ?? 'another department'}
                </span>
                . Saving this move requires approval from its Program Head before updating the official schedule.
              </div>
            );
          })()}

          {(() => {
            const dayResolution = editingClass
              ? resolveScheduleDayRemoval(
                  editingClass.scheduleSlot,
                  editClsDays,
                  editClsStartMin,
                  editClsEndMin
                )
              : null;

            const hasUnselectedDays = Boolean(
              dayResolution &&
                dayResolution.action === 'update_days' &&
                dayResolution.removedDays.length > 0
            );

            const canRemoveClickedDayOnly = Boolean(
              !hasUnselectedDays &&
                dayResolution &&
                dayResolution.originalDays.length > 1 &&
                editingBlockDay &&
                dayResolution.originalDays.includes(editingBlockDay)
            );

            const requestDeleteEntireClass = () => {
              if (!editingClass) return;
              const target = editingClass;
              setEditingClass(null);
              setEditingBlockDay(null);
              setConfirmDelete({
                kind: 'class',
                id: target.id,
                label: `${target.subject?.code ?? 'Class'} (${target.section?.name ?? ''} · ${target.scheduleSlot})`,
              });
            };

            return (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
                <div className="flex flex-wrap items-center gap-2">
                  {hasUnselectedDays && dayResolution ? (
                    <>
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          const removedLabels = dayResolution.removedDays
                            .map((d) => DAY_SHORT_LABEL[d])
                            .join(' / ');
                          const keptLabels = dayResolution.retainedDays
                            .map((d) => DAY_SHORT_LABEL[d])
                            .join(' / ');
                          void applyEditClassUpdate(
                            dayResolution.retainedDays,
                            `Removed ${removedLabels} from schedule. Retained ${keptLabels} (${dayResolution.nextScheduleSlot}).`
                          );
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove {dayResolution.removedDays.map((d) => DAY_SHORT_LABEL[d]).join(' / ')} Only
                      </Button>
                      <button
                        type="button"
                        onClick={requestDeleteEntireClass}
                        className="text-xs font-medium text-red-700 hover:underline px-1.5 py-1 cursor-pointer"
                      >
                        Delete Entire Class
                      </button>
                    </>
                  ) : canRemoveClickedDayOnly && dayResolution && editingBlockDay ? (
                    <>
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          const remaining = dayResolution.originalDays.filter(
                            (d) => d !== editingBlockDay
                          );
                          const keptLabels = remaining
                            .map((d) => DAY_SHORT_LABEL[d])
                            .join(' / ');
                          const nextSlot = formatScheduleSlot(
                            remaining,
                            editClsStartMin,
                            editClsEndMin
                          );
                          void applyEditClassUpdate(
                            remaining,
                            `Removed ${DAY_SHORT_LABEL[editingBlockDay]} from schedule. Retained ${keptLabels} (${nextSlot}).`
                          );
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove {DAY_SHORT_LABEL[editingBlockDay]} Only
                      </Button>
                      <button
                        type="button"
                        onClick={requestDeleteEntireClass}
                        className="text-xs font-medium text-red-700 hover:underline px-1.5 py-1 cursor-pointer"
                      >
                        Delete Entire Class
                      </button>
                    </>
                  ) : (
                    <Button variant="danger" size="sm" onClick={requestDeleteEntireClass}>
                      <Trash2 className="h-3.5 w-3.5" />
                      {dayResolution && dayResolution.originalDays.length > 1
                        ? 'Delete Entire Class'
                        : 'Remove from Schedule'}
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setEditingClass(null);
                      setEditingBlockDay(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button type="submit">Save Schedule Changes</Button>
                </div>
              </div>
            );
          })()}
        </form>
      </Dialog>

      {/* Modal: Direct Add Schedule from Highlighted Cells */}
      <Dialog
        open={directAddOpen}
        onClose={() => {
          setDirectAddOpen(false);
          setDirectError(null);
        }}
        title="Add Schedule"
        description={`Highlighted slot: ${formatScheduleSlot(directDays, directStartMin, directEndMin)}`}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveDirectAdd} className="space-y-4">
          {directError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 border-l-4 border-l-red-600 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-900 shadow-sm"
            >
              {directError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="direct-cls-sub">Subject</Label>
              <Select
                id="direct-cls-sub"
                value={directSubId}
                onChange={(e) => setDirectSubId(e.target.value)}
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} - {s.title}
                  </option>
                ))}
              </Select>
            </div>
            <SearchableSectionCombobox
              id="direct-cls-sec"
              label="Year & Section"
              sections={scheduleSections}
              departments={departments}
              value={directSecId}
              onChange={setDirectSecId}
              editableCaretSuggest
            />
            <SearchableRoomCombobox
              id="direct-cls-room"
              label="Campus Room"
              rooms={campusRooms}
              departments={departments}
              currentUser={user}
              value={directRoomId}
              onChange={setDirectRoomId}
              editableCaretSuggest
            />
            <SearchableInstructorCombobox
              id="direct-cls-tch"
              label="Assigned Instructor"
              instructors={activeTeachers}
              departments={departments}
              currentDepartmentId={user.departmentId}
              value={directTeacherId}
              onChange={setDirectTeacherId}
              editableCaretSuggest
            />
          </div>

          <div>
            <Label>Class Days</Label>
            <div className="flex flex-wrap gap-1.5">
              {ALL_SCHEDULE_DAYS.map((day) => {
                const selected = directDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => toggleDay(directDays, setDirectDays, day)}
                    aria-pressed={selected}
                    className={`h-9 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      selected
                        ? 'border-blue-900 bg-blue-900 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {DAY_SHORT_LABEL[day]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <Label htmlFor="direct-cls-start">Start Time</Label>
              <Select
                id="direct-cls-start"
                value={directStartMin}
                onChange={(e) => {
                  const nextStart = Number(e.target.value);
                  setDirectStartMin(nextStart);
                  if (directEndMin <= nextStart) {
                    setDirectEndMin(Math.min(21 * 60, nextStart + 60));
                  }
                }}
              >
                {TIME_OPTIONS.slice(0, -1).map((opt) => (
                  <option key={opt.minutes} value={opt.minutes}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="direct-cls-end">End Time</Label>
              <Select
                id="direct-cls-end"
                value={directEndMin}
                onChange={(e) => setDirectEndMin(Number(e.target.value))}
              >
                {TIME_OPTIONS.filter((opt) => opt.minutes > directStartMin).map((opt) => (
                  <option key={opt.minutes} value={opt.minutes}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Block Color</Label>
              <div className="flex items-center gap-1.5 h-10">
                {activePaletteSet.colors.map((c) => {
                  const active = directColor === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setDirectColor(c.id)}
                      aria-label={`Direct add color ${c.label}`}
                      aria-pressed={active}
                      style={{ backgroundColor: c.bgHex }}
                      className={`h-6 w-6 rounded border cursor-pointer ${
                        active
                          ? 'border-slate-900 ring-2 ring-slate-900 scale-110'
                          : 'border-slate-400'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {(() => {
            const directRoom = campusRooms.find((r) => r.id === directRoomId);
            const needsDirectApproval = Boolean(directRoom && requiresRoomApproval(directRoom, user));
            if (!needsDirectApproval || !directRoom) return null;
            const directRoomDept = directRoom.departmentId
              ? departments.find((d) => d.id === directRoom.departmentId)
              : undefined;
            return (
              <div
                role="note"
                className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
              >
                <span className="font-semibold">{directRoom.name}</span> was created by{' '}
                <span className="font-semibold">
                  {directRoomDept?.code ?? 'another department'}
                </span>
                . Submitting this schedule will send a room approval request to the{' '}
                {directRoomDept?.code ?? 'owning'} Program Head before it is officially added.
              </div>
            );
          })()}

          <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
            <Button variant="outline" onClick={() => setDirectAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={directSubmitting}>
              <Plus className="h-4 w-4" />
              {directSubmitting ? 'Adding...' : 'Add Schedule'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Modal: Reject Room Request with Note */}
      <Dialog
        open={Boolean(rejectingRequest)}
        onClose={() => {
          setRejectingRequest(null);
          setRejectError(null);
        }}
        title="Reject Room Approval Request"
        description={
          rejectingRequest
            ? `Send a note to ${rejectingRequest.requestingDepartment?.code ?? 'the requesting'} Program Head explaining why ${rejectingRequest.room?.name ?? 'this room'} (${rejectingRequest.scheduleSlot}) cannot be approved.`
            : undefined
        }
      >
        <form onSubmit={handleConfirmRejectRequest} className="space-y-4">
          {rejectingRequest && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 space-y-1">
              <div className="font-semibold text-slate-900">
                {rejectingRequest.requestingDepartment?.code ?? 'Department'} ·{' '}
                {rejectingRequest.subject?.code} ({rejectingRequest.section?.name})
              </div>
              <div>
                Room: <span className="font-medium">{rejectingRequest.room?.name}</span> · Slot:{' '}
                <span className="font-mono font-medium">{rejectingRequest.scheduleSlot}</span>
              </div>
              <div>
                Instructor:{' '}
                <span className="font-medium">
                  {rejectingRequest.teacher?.fullName ?? 'Instructor'}
                </span>
              </div>
            </div>
          )}

          <div>
            <Label htmlFor="reject-reason-input">Rejection Note / Message *</Label>
            <textarea
              id="reject-reason-input"
              rows={3}
              maxLength={240}
              value={rejectReason}
              onChange={(e) => {
                setRejectReason(e.target.value);
                if (rejectError) setRejectError(null);
              }}
              placeholder="e.g., Room is reserved for BSCRIM laboratory practicum during this slot."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-800/15"
            />
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500 mr-1">Quick notes:</span>
              {[
                'Reserved for department laboratory or practicum',
                'Maintenance or campus event scheduled',
                'Room capacity does not fit section size',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setRejectReason(preset);
                    setRejectError(null);
                  }}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-100 hover:border-slate-300 cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {rejectError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
            >
              {rejectError}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
            <Button
              variant="outline"
              onClick={() => {
                setRejectingRequest(null);
                setRejectError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              disabled={Boolean(rejectingRequest && busyRequestId === rejectingRequest.id)}
            >
              Confirm Reject
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Confirm Delete Dialog */}
      <Dialog
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Confirm Removal"
        description={
          confirmDelete
            ? `Are you sure you want to delete ${confirmDelete.label}? This action cannot be undone.`
            : undefined
        }
      >
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={() => setConfirmDelete(null)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={handleConfirmDelete}>
            Delete
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
