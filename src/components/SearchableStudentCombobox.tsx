import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import {
  filterAndRankStudents,
  findExactStudentMatch,
  formatStudentLabel,
  getStudentInlineCompletion,
  StudentSuggestionInput,
} from '../lib/roster';
import { Label } from './ui/primitives';

function HighlightedMatchText({ text, query }: { text: string; query: string }) {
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

interface SearchableStudentComboboxProps<T extends StudentSuggestionInput> {
  id: string;
  label: string;
  students: readonly T[];
  value: string;
  onChange: (studentId: string) => void;
  className?: string;
  placeholder?: string;
}

export function SearchableStudentCombobox<T extends StudentSuggestionInput>({
  id,
  label,
  students,
  value,
  onChange,
  className = '',
  placeholder = 'Type student ID or name...',
}: SearchableStudentComboboxProps<T>) {
  const selected = useMemo(
    () => students.find((student) => student.id === value),
    [students, value]
  );

  const [query, setQuery] = useState(selected ? formatStudentLabel(selected) : '');
  const [filterQuery, setFilterQuery] = useState(
    selected ? formatStudentLabel(selected) : ''
  );
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const skipInlineRef = useRef(false);
  const internalChangeRef = useRef(false);

  const filteredStudents = useMemo(
    () => filterAndRankStudents(students, filterQuery),
    [students, filterQuery]
  );

  useEffect(() => {
    if (internalChangeRef.current) {
      internalChangeRef.current = false;
      return;
    }
    if (selected) {
      const nextLabel = formatStudentLabel(selected);
      setQuery(nextLabel);
      setFilterQuery(nextLabel);
    } else if (value === '') {
      setQuery('');
      setFilterQuery('');
    }
  }, [value, selected]);

  useLayoutEffect(() => {
    if (!pendingSelectionRef.current || !inputRef.current) return;
    const { start, end } = pendingSelectionRef.current;
    pendingSelectionRef.current = null;
    if (document.activeElement === inputRef.current) {
      inputRef.current.setSelectionRange(start, end);
    }
  }, [query, filterQuery]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[highlightedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, highlightedIndex]);

  const emitChange = (studentId: string) => {
    internalChangeRef.current = true;
    onChange(studentId);
  };

  const selectStudent = (student: T) => {
    const labelText = formatStudentLabel(student);
    pendingSelectionRef.current = null;
    setQuery(labelText);
    setFilterQuery(labelText);
    emitChange(student.id);
    setOpen(false);
  };

  const clearStudent = () => {
    pendingSelectionRef.current = null;
    setQuery('');
    setFilterQuery('');
    setHighlightedIndex(0);
    emitChange('');
    setOpen(true);
    inputRef.current?.focus();
  };

  return (
    <div className={`relative ${className}`.trim()}>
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
          open && filteredStudents[highlightedIndex]
            ? `${id}-option-${filteredStudents[highlightedIndex].id}`
            : undefined
        }
        autoComplete="off"
        placeholder={
          students.length === 0
            ? 'No eligible students available to enroll'
            : placeholder
        }
        disabled={students.length === 0}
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
          const exact = findExactStudentMatch(students, query);
          if (exact) {
            const nextLabel = formatStudentLabel(exact);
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
            } else if (filteredStudents.length > 0) {
              setHighlightedIndex((prev) => (prev + 1) % filteredStudents.length);
            }
            return;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) {
              setOpen(true);
              setHighlightedIndex(Math.max(0, filteredStudents.length - 1));
            } else if (filteredStudents.length > 0) {
              setHighlightedIndex((prev) =>
                prev <= 0 ? filteredStudents.length - 1 : prev - 1
              );
            }
            return;
          }
          if (event.key === 'Escape') {
            setOpen(false);
            return;
          }
          if (event.key === 'Enter' && open && filteredStudents.length > 0) {
            event.preventDefault();
            const chosen =
              filteredStudents[highlightedIndex] ?? filteredStudents[0];
            if (chosen) selectStudent(chosen);
          }
        }}
        onChange={(event) => {
          const typed = event.target.value;
          const nativeEvent = event.nativeEvent as InputEvent | undefined;
          const isDeleting =
            skipInlineRef.current ||
            Boolean(
              nativeEvent?.inputType &&
                nativeEvent.inputType.startsWith('delete')
            );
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
            const completion = getStudentInlineCompletion(students, typed);
            if (completion) {
              pendingSelectionRef.current = {
                start: completion.selectionStart,
                end: completion.selectionEnd,
              };
              setQuery(completion.completedText);
              emitChange(completion.student.id);
              return;
            }
          }

          pendingSelectionRef.current = null;
          setQuery(typed);
          const exact = findExactStudentMatch(students, typed);
          emitChange(exact?.id ?? '');
        }}
      />
      {query && (
        <button
          type="button"
          aria-label="Clear student"
          onMouseDown={(event) => event.preventDefault()}
          onClick={clearStudent}
          className="absolute right-7 top-[31px] flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        type="button"
        aria-label="Toggle student suggestions"
        aria-expanded={open}
        disabled={students.length === 0}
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
        className="absolute right-1.5 top-[31px] flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
      >
        <ChevronDown
          className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && filteredStudents.length > 0 && (
        <div
          id={`${id}-options`}
          role="listbox"
          className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          {filteredStudents.map((student, index) => {
            const active = index === highlightedIndex;
            const selectedItem = student.id === value;
            return (
              <button
                key={student.id}
                ref={(el) => {
                  optionRefs.current[index] = el;
                }}
                id={`${id}-option-${student.id}`}
                type="button"
                role="option"
                aria-selected={selectedItem}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlightedIndex(index)}
                onClick={() => selectStudent(student)}
                className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors focus:outline-none cursor-pointer ${
                  active
                    ? 'bg-blue-50 text-blue-950 dark:bg-blue-950/75 dark:text-sky-100'
                    : selectedItem
                      ? 'bg-slate-50 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-800 hover:bg-blue-50 dark:text-slate-200 dark:hover:bg-slate-800/80'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium truncate">
                    <span className="font-mono tabular-nums text-slate-600 mr-1.5">
                      <HighlightedMatchText
                        text={student.identifier}
                        query={filterQuery}
                      />
                    </span>
                    <HighlightedMatchText
                      text={student.fullName}
                      query={filterQuery}
                    />
                  </div>
                  {student.email && (
                    <div className="text-[11px] text-slate-500 truncate">
                      <HighlightedMatchText
                        text={student.email}
                        query={filterQuery}
                      />
                    </div>
                  )}
                </div>
                {(student.courseCode || student.yearLevel) && (
                  <span className="shrink-0 font-mono text-[11px] text-slate-500">
                    {[
                      student.courseCode,
                      student.yearLevel ? `Y${student.yearLevel}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {open && filterQuery.trim() && filteredStudents.length === 0 && (
        <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
          No matching available student. Try another student ID, name, or email.
        </div>
      )}
    </div>
  );
}
