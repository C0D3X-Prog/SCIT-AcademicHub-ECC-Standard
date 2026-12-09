import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import {
  ClassSuggestionInput,
  filterAndRankClasses,
  findExactClassMatch,
  formatClassOptionLabel,
  getClassInlineCompletion,
} from '../lib/classCombobox';

function HighlightedMatchText({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-blue-100 text-blue-950 dark:bg-sky-900/80 dark:text-sky-100 font-semibold">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}

interface SearchableClassComboboxProps<T extends ClassSuggestionInput> {
  id: string;
  label: string;
  classes: readonly T[];
  value: string;
  onChange: (classId: string) => void;
  className?: string;
  placeholder?: string;
}

export function SearchableClassCombobox<T extends ClassSuggestionInput>({
  id,
  label,
  classes,
  value,
  onChange,
  className = '',
  placeholder = 'Type subject code, section, room, or schedule...',
}: SearchableClassComboboxProps<T>) {
  const selected = useMemo(
    () => classes.find((classItem) => classItem.id === value) ?? classes[0],
    [classes, value]
  );

  const selectedLabel = selected ? formatClassOptionLabel(selected) : '';

  const [query, setQuery] = useState(selectedLabel);
  const [filterQuery, setFilterQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const skipInlineRef = useRef(false);

  const filteredClasses = useMemo(
    () => filterAndRankClasses(classes, filterQuery),
    [classes, filterQuery]
  );

  useEffect(() => {
    setQuery(selectedLabel);
    setFilterQuery('');
  }, [selectedLabel]);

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

  const selectClass = (classItem: T) => {
    const labelText = formatClassOptionLabel(classItem);
    pendingSelectionRef.current = null;
    setQuery(labelText);
    setFilterQuery('');
    setOpen(false);
    if (classItem.id !== value) {
      onChange(classItem.id);
    }
  };

  const clearInput = () => {
    pendingSelectionRef.current = null;
    setQuery('');
    setFilterQuery('');
    setHighlightedIndex(0);
    setOpen(true);
    inputRef.current?.focus();
  };

  return (
    <div className={`relative ${className}`.trim()}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="both"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        aria-activedescendant={
          open && filteredClasses[highlightedIndex]
            ? `${id}-option-${filteredClasses[highlightedIndex].id}`
            : undefined
        }
        autoComplete="off"
        placeholder={placeholder}
        value={query}
        className={`h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-800/15 ${
          query ? 'pr-14' : 'pr-9'
        }`}
        onFocus={() => {
          setFilterQuery('');
          const activeIndex = classes.findIndex((item) => item.id === value);
          setHighlightedIndex(activeIndex >= 0 ? activeIndex : 0);
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          const exact = findExactClassMatch(classes, query);
          if (exact) {
            setQuery(formatClassOptionLabel(exact));
            setFilterQuery('');
            if (exact.id !== value) {
              onChange(exact.id);
            }
            return;
          }
          setQuery(selectedLabel);
          setFilterQuery('');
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
            } else if (filteredClasses.length > 0) {
              setHighlightedIndex((prev) => (prev + 1) % filteredClasses.length);
            }
            return;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) {
              setOpen(true);
              setHighlightedIndex(Math.max(0, filteredClasses.length - 1));
            } else if (filteredClasses.length > 0) {
              setHighlightedIndex((prev) =>
                prev <= 0 ? filteredClasses.length - 1 : prev - 1
              );
            }
            return;
          }
          if (event.key === 'Escape') {
            pendingSelectionRef.current = null;
            setOpen(false);
            setQuery(selectedLabel);
            setFilterQuery('');
            return;
          }
          if (event.key === 'Enter' && open && filteredClasses.length > 0) {
            event.preventDefault();
            const chosen = filteredClasses[highlightedIndex] ?? filteredClasses[0];
            if (chosen) selectClass(chosen);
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
            return;
          }

          if (!isDeleting && caretAtEnd) {
            const completion = getClassInlineCompletion(classes, typed);
            if (completion) {
              pendingSelectionRef.current = {
                start: completion.selectionStart,
                end: completion.selectionEnd,
              };
              setQuery(completion.completedText);
              return;
            }
          }

          pendingSelectionRef.current = null;
          setQuery(typed);
        }}
      />
      {query && (
        <button
          type="button"
          aria-label="Clear assigned class"
          onMouseDown={(event) => event.preventDefault()}
          onClick={clearInput}
          className="absolute right-7 top-2 flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        type="button"
        aria-label="Toggle assigned class suggestions"
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (open) {
            setOpen(false);
          } else {
            setFilterQuery('');
            setHighlightedIndex(0);
            setOpen(true);
            inputRef.current?.focus();
          }
        }}
        className="absolute right-1.5 top-2 flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
      >
        <ChevronDown
          className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && filteredClasses.length > 0 && (
        <div
          id={`${id}-options`}
          role="listbox"
          className="absolute z-30 mt-1 max-h-64 w-full sm:min-w-[320px] overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          {filteredClasses.map((classItem, index) => {
            const active = index === highlightedIndex;
            const selectedItem = classItem.id === value;
            const subjectCode = classItem.subject?.code ?? 'Subject';
            const sectionName = classItem.section?.name ?? 'Section';
            const roomName = classItem.room?.name ?? 'Room';
            return (
              <button
                key={classItem.id}
                ref={(el) => {
                  optionRefs.current[index] = el;
                }}
                id={`${id}-option-${classItem.id}`}
                type="button"
                role="option"
                aria-selected={selectedItem}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlightedIndex(index)}
                onClick={() => selectClass(classItem)}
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
                    <span className="font-mono tabular-nums text-slate-900">
                      <HighlightedMatchText text={subjectCode} query={filterQuery} />
                    </span>
                    <span className="mx-1 text-slate-400">-</span>
                    <HighlightedMatchText text={sectionName} query={filterQuery} />
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {classItem.subject?.title && (
                      <>
                        <HighlightedMatchText
                          text={classItem.subject.title}
                          query={filterQuery}
                        />
                        <span className="mx-1">·</span>
                      </>
                    )}
                    <HighlightedMatchText text={roomName} query={filterQuery} />
                    <span className="mx-1">·</span>
                    <HighlightedMatchText
                      text={classItem.scheduleSlot}
                      query={filterQuery}
                    />
                  </div>
                </div>
                {typeof classItem.rosterCount === 'number' && (
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-500">
                    {classItem.rosterCount} std
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {open && filterQuery.trim() && filteredClasses.length === 0 && (
        <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
          No matching assigned class. Try a subject code, section, room, or schedule.
        </div>
      )}
    </div>
  );
}
