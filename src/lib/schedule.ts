export type ScheduleDay = 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday';

export const SCHEDULE_DAYS: ScheduleDay[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
];

export const ALL_SCHEDULE_DAYS: ScheduleDay[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

export const DAY_SHORT_LABEL: Record<ScheduleDay, string> = {
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
  Saturday: 'Sat',
};

export interface ParsedScheduleSlot {
  days: ScheduleDay[];
  startMinutes: number; // minutes from midnight, e.g. 7:00 AM = 420
  endMinutes: number;   // minutes from midnight, e.g. 10:00 AM = 600
  compactTime: string;  // e.g. "7am - 10am" or "10am - 11:30am"
}

export interface ScheduleColorOption {
  id: string;
  label: string;
  bgHex: string;
  borderHex: string;
  textHex?: string;
}

export interface ScheduleColorPaletteSet {
  id: 'pastel' | 'vivid' | 'neutral';
  name: string;
  colors: ScheduleColorOption[];
}

/**
 * Accessible high-contrast fills inspired by institutional timetable sheets,
 * paired with dark #0F172A typography for crisp legibility.
 */
export const SCHEDULE_COLOR_PALETTE: ScheduleColorOption[] = [
  { id: 'cyan', label: 'Cyan', bgHex: '#67E8F9', borderHex: '#0891B2', textHex: '#0F172A' },
  { id: 'terracotta', label: 'Coral', bgHex: '#E8A598', borderHex: '#B45349', textHex: '#0F172A' },
  { id: 'sage', label: 'Sage', bgHex: '#B6D0A8', borderHex: '#4D7C3E', textHex: '#0F172A' },
  { id: 'canary', label: 'Yellow', bgHex: '#FDE047', borderHex: '#CA8A04', textHex: '#0F172A' },
  { id: 'mint', label: 'Mint', bgHex: '#86EFAC', borderHex: '#15803D', textHex: '#0F172A' },
  { id: 'periwinkle', label: 'Sky Blue', bgHex: '#A5C8F7', borderHex: '#1D4ED8', textHex: '#0F172A' },
  { id: 'lavender', label: 'Lavender', bgHex: '#DDD6FE', borderHex: '#6D28D9', textHex: '#0F172A' },
  { id: 'amber', label: 'Amber', bgHex: '#FCD34D', borderHex: '#B45309', textHex: '#0F172A' },
];

export const SCHEDULE_COLOR_PALETTE_SETS: ScheduleColorPaletteSet[] = [
  {
    id: 'pastel',
    name: 'Pastel',
    colors: SCHEDULE_COLOR_PALETTE,
  },
  {
    id: 'vivid',
    name: 'Ocean Vivid',
    colors: [
      { id: 'vivid-blue', label: 'Azure', bgHex: '#38BDF8', borderHex: '#0284C7', textHex: '#0F172A' },
      { id: 'vivid-teal', label: 'Teal', bgHex: '#2DD4BF', borderHex: '#0F766E', textHex: '#0F172A' },
      { id: 'vivid-emerald', label: 'Emerald', bgHex: '#34D399', borderHex: '#059669', textHex: '#0F172A' },
      { id: 'vivid-gold', label: 'Gold', bgHex: '#FACC15', borderHex: '#A16207', textHex: '#0F172A' },
      { id: 'vivid-orange', label: 'Tangerine', bgHex: '#FB923C', borderHex: '#C2410C', textHex: '#0F172A' },
      { id: 'vivid-rose', label: 'Rose', bgHex: '#FB7185', borderHex: '#BE123C', textHex: '#0F172A' },
      { id: 'vivid-violet', label: 'Violet', bgHex: '#C084FC', borderHex: '#7E22CE', textHex: '#0F172A' },
      { id: 'vivid-indigo', label: 'Indigo', bgHex: '#6366F1', borderHex: '#3730A3', textHex: '#FFFFFF' },
    ],
  },
  {
    id: 'neutral',
    name: 'Soft Earth',
    colors: [
      { id: 'earth-slate', label: 'Mist', bgHex: '#CBD5E1', borderHex: '#475569', textHex: '#0F172A' },
      { id: 'earth-sand', label: 'Sand', bgHex: '#E7D3B8', borderHex: '#854D0E', textHex: '#0F172A' },
      { id: 'earth-moss', label: 'Moss', bgHex: '#C5D8B6', borderHex: '#3F6212', textHex: '#0F172A' },
      { id: 'earth-clay', label: 'Clay', bgHex: '#E6B8A2', borderHex: '#9A3412', textHex: '#0F172A' },
      { id: 'earth-blush', label: 'Blush', bgHex: '#F2C6D0', borderHex: '#9D174D', textHex: '#0F172A' },
      { id: 'earth-ice', label: 'Ice Blue', bgHex: '#C7DDF2', borderHex: '#1E40AF', textHex: '#0F172A' },
      { id: 'earth-lilac', label: 'Lilac', bgHex: '#DED4EC', borderHex: '#5B21B6', textHex: '#0F172A' },
      { id: 'earth-aqua', label: 'Seafoam', bgHex: '#B8E2DC', borderHex: '#115E59', textHex: '#0F172A' },
    ],
  },
];

export function normalizeHexColor(input: string): string | null {
  const trimmed = input.trim();
  const match3 = trimmed.match(/^#([0-9a-fA-F]{3})$/);
  if (match3) {
    const [r, g, b] = match3[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const match6 = trimmed.match(/^#([0-9a-fA-F]{6})$/);
  if (match6) {
    return `#${match6[1].toUpperCase()}`;
  }
  return null;
}

export function getContrastTextHex(bgHex: string): '#0F172A' | '#FFFFFF' {
  const normalized = normalizeHexColor(bgHex);
  if (!normalized) return '#0F172A';
  const r = parseInt(normalized.slice(1, 3), 16);
  const g = parseInt(normalized.slice(3, 5), 16);
  const b = parseInt(normalized.slice(5, 7), 16);
  // Relative YIQ luminance threshold for crisp readability
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 135 ? '#0F172A' : '#FFFFFF';
}

export function getScheduleColor(colorId?: string, seedIndex = 0): ScheduleColorOption {
  if (colorId) {
    for (const set of SCHEDULE_COLOR_PALETTE_SETS) {
      const found = set.colors.find((c) => c.id === colorId);
      if (found) return found;
    }
    const hex = normalizeHexColor(colorId);
    if (hex) {
      return {
        id: hex,
        label: hex,
        bgHex: hex,
        borderHex: hex,
        textHex: getContrastTextHex(hex),
      };
    }
  }
  const idx = Math.abs(seedIndex) % SCHEDULE_COLOR_PALETTE.length;
  return SCHEDULE_COLOR_PALETTE[idx];
}

export const TIMETABLE_START_MINUTES = 7 * 60; // 7:00 AM
export const TIMETABLE_END_MINUTES = 21 * 60;  // 9:00 PM
export const SLOT_STEP_MINUTES = 30;

export interface TimeSlotRow {
  startMinutes: number;
  endMinutes: number;
  label: string; // e.g., "7:00 AM - 7:30 AM"
}

export function formatMinutes12h(minutes: number): string {
  const h24 = Math.floor(minutes / 60);
  const m = minutes % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatMinutesCompact(minutes: number): string {
  const h24 = Math.floor(minutes / 60);
  const m = minutes % 60;
  const suffix = h24 >= 12 ? 'pm' : 'am';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${String(m).padStart(2, '0')}${suffix}`;
}

export function buildTimeSlotRows(
  startMin = TIMETABLE_START_MINUTES,
  endMin = TIMETABLE_END_MINUTES
): TimeSlotRow[] {
  const rows: TimeSlotRow[] = [];
  for (let m = startMin; m < endMin; m += SLOT_STEP_MINUTES) {
    rows.push({
      startMinutes: m,
      endMinutes: m + SLOT_STEP_MINUTES,
      label: `${formatMinutes12h(m)} - ${formatMinutes12h(m + SLOT_STEP_MINUTES)}`,
    });
  }
  return rows;
}

export function buildTimeOptions(
  startMin = TIMETABLE_START_MINUTES,
  endMin = TIMETABLE_END_MINUTES
): Array<{ minutes: number; label: string }> {
  const opts: Array<{ minutes: number; label: string }> = [];
  for (let m = startMin; m <= endMin; m += SLOT_STEP_MINUTES) {
    opts.push({ minutes: m, label: formatMinutes12h(m) });
  }
  return opts;
}

export function formatScheduleSlot(
  days: ScheduleDay[],
  startMinutes: number,
  endMinutes: number
): string {
  const ordered = ALL_SCHEDULE_DAYS.filter((d) => days.includes(d));
  const dayPart =
    ordered.length === 1
      ? ordered[0]
      : ordered.map((d) => DAY_SHORT_LABEL[d]).join(' / ');
  return `${dayPart} ${formatMinutes12h(startMinutes)} - ${formatMinutes12h(endMinutes)}`;
}

function parseSingleTimeToken(token: string, fallbackMeridiem?: 'AM' | 'PM'): { minutes: number; meridiem?: 'AM' | 'PM' } | null {
  const cleaned = token.trim().toUpperCase().replace(/\s+/g, '');
  const match = cleaned.match(/^(\d{1,2})(?::(\d{2}))?(AM|PM|NN|NOON)?$/);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const rawSuffix = match[3];
  const explicitMeridiem: 'AM' | 'PM' | undefined =
    rawSuffix === 'NN' || rawSuffix === 'NOON'
      ? 'PM'
      : (rawSuffix as 'AM' | 'PM' | undefined);
  const meridiem = explicitMeridiem ?? fallbackMeridiem;

  if (minute < 0 || minute > 59 || hour < 0 || hour > 23) return null;

  if (meridiem) {
    if (hour === 12) {
      hour = meridiem === 'AM' ? 0 : 12;
    } else if (meridiem === 'PM' && hour < 12) {
      hour += 12;
    }
  } else if (hour >= 1 && hour <= 6) {
    // Academic classes from 1-6 without AM/PM are afternoon hours
    hour += 12;
  }

  return { minutes: hour * 60 + minute, meridiem: explicitMeridiem };
}

function extractDaysFromPrefix(prefix: string): ScheduleDay[] {
  const found = new Set<ScheduleDay>();
  const upper = prefix.toUpperCase();

  // Check shorthand combos first (MWF, TTH, MTWTHF)
  const tokens = upper.split(/[\s/,&+]+/).filter(Boolean);
  for (const tok of tokens) {
    if (tok === 'MWF') {
      found.add('Monday');
      found.add('Wednesday');
      found.add('Friday');
      continue;
    }
    if (tok === 'TTH' || tok === 'T-TH') {
      found.add('Tuesday');
      found.add('Thursday');
      continue;
    }
    if (tok === 'MTWTHF') {
      found.add('Monday');
      found.add('Tuesday');
      found.add('Wednesday');
      found.add('Thursday');
      found.add('Friday');
      continue;
    }

    if (tok === 'MON' || tok === 'MONDAY' || tok === 'M') found.add('Monday');
    else if (tok === 'TUE' || tok === 'TUES' || tok === 'TUESDAY' || tok === 'T') found.add('Tuesday');
    else if (tok === 'WED' || tok === 'WEDNESDAY' || tok === 'W') found.add('Wednesday');
    else if (tok === 'THU' || tok === 'THUR' || tok === 'THURS' || tok === 'THURSDAY' || tok === 'TH') found.add('Thursday');
    else if (tok === 'FRI' || tok === 'FRIDAY' || tok === 'F') found.add('Friday');
    else if (tok === 'SAT' || tok === 'SATURDAY' || tok === 'S') found.add('Saturday');
  }

  return ALL_SCHEDULE_DAYS.filter((d) => found.has(d));
}

export function parseScheduleSlot(slot: string): ParsedScheduleSlot | null {
  if (!slot || !slot.trim()) return null;
  const trimmed = slot.trim();

  // Find time range like "10:00 AM - 11:30 AM", "7-10am", "3pm - 6pm", "11:00 AM - 12:00 NN"
  const timeRangeRegex = /(\d{1,2}(?::\d{2})?\s*(?:AM|PM|NN|NOON)?)\s*[-–to]+\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM|NN|NOON)?)\s*$/i;
  const match = trimmed.match(timeRangeRegex);
  if (!match || match.index === undefined) return null;

  const dayPrefix = trimmed.slice(0, match.index).trim();
  const days = extractDaysFromPrefix(dayPrefix);
  if (days.length === 0) return null;

  const endParsed = parseSingleTimeToken(match[2]);
  if (!endParsed) return null;

  // Infer start meridiem from end meridiem if omitted (e.g. "7-10am" -> 7am to 10am)
  const inferredStartMeridiem = endParsed.meridiem;
  const startParsed = parseSingleTimeToken(match[1], inferredStartMeridiem);
  if (!startParsed) return null;

  let startMinutes = startParsed.minutes;
  let endMinutes = endParsed.minutes;

  // Handle wrap like "11 - 1pm" where start should be 11am (660) and end is 1pm (780)
  if (startMinutes >= endMinutes && !startParsed.meridiem && endParsed.meridiem === 'PM' && startMinutes >= 12 * 60) {
    startMinutes -= 12 * 60;
  }

  if (endMinutes <= startMinutes) return null;

  return {
    days,
    startMinutes,
    endMinutes,
    compactTime: `${formatMinutesCompact(startMinutes)} - ${formatMinutesCompact(endMinutes)}`,
  };
}

/**
 * Checks whether two schedule slots share at least one day and overlapping time intervals.
 * Falls back to normalized exact-string equality if either slot cannot be parsed.
 */
export function schedulesOverlap(slotA: string, slotB: string): boolean {
  const parsedA = parseScheduleSlot(slotA);
  const parsedB = parseScheduleSlot(slotB);

  if (!parsedA || !parsedB) {
    return slotA.trim().toLowerCase() === slotB.trim().toLowerCase();
  }

  const sharedDay = parsedA.days.some((d) => parsedB.days.includes(d));
  if (!sharedDay) return false;

  return parsedA.startMinutes < parsedB.endMinutes && parsedB.startMinutes < parsedA.endMinutes;
}

export interface TimetableBlock {
  classId: string;
  day: ScheduleDay;
  startRowIndex: number;
  rowSpan: number;
  subjectCode: string;
  subjectTitle: string;
  sectionName: string;
  roomName: string;
  teacherName: string;
  compactTime: string;
  color: ScheduleColorOption;
  isPendingApproval?: boolean;
  requestingDeptCode?: string;
}

export interface TimetableEntryInput {
  id: string;
  scheduleSlot: string;
  color?: string;
  subjectCode: string;
  subjectTitle: string;
  sectionName: string;
  roomName: string;
  teacherName: string;
  isPendingApproval?: boolean;
  requestingDeptCode?: string;
}

export interface TimetableGridModel {
  days: ScheduleDay[];
  dayLaneCounts: Record<ScheduleDay, number>;
  rows: TimeSlotRow[];
  /** Keyed by `${day}::${lane}::${rowIndex}` -> block starting at that row */
  startsAt: Record<string, TimetableBlock>;
  /** Keyed by `${day}::${lane}::${rowIndex}` -> true when covered by a multi-row span above */
  spannedAt: Record<string, boolean>;
  unparsedEntries: TimetableEntryInput[];
}

export function buildTimetableGrid(entries: TimetableEntryInput[]): TimetableGridModel {
  const rows = buildTimeSlotRows(TIMETABLE_START_MINUTES, TIMETABLE_END_MINUTES);
  const startsAt: Record<string, TimetableBlock> = {};
  const spannedAt: Record<string, boolean> = {};
  const unparsedEntries: TimetableEntryInput[] = [];

  const dayLaneCounts: Record<ScheduleDay, number> = {
    Monday: 1,
    Tuesday: 1,
    Wednesday: 1,
    Thursday: 1,
    Friday: 1,
    Saturday: 1,
  };

  interface PendingOccurrence {
    day: ScheduleDay;
    startRowIndex: number;
    rowSpan: number;
    block: TimetableBlock;
  }

  const byDay: Record<ScheduleDay, PendingOccurrence[]> = {
    Monday: [],
    Tuesday: [],
    Wednesday: [],
    Thursday: [],
    Friday: [],
    Saturday: [],
  };

  entries.forEach((entry, index) => {
    const parsed = parseScheduleSlot(entry.scheduleSlot);
    if (!parsed) {
      unparsedEntries.push(entry);
      return;
    }


    const clampedStart = Math.max(TIMETABLE_START_MINUTES, parsed.startMinutes);
    const clampedEnd = Math.min(TIMETABLE_END_MINUTES, parsed.endMinutes);
    const startRowIndex = Math.floor((clampedStart - TIMETABLE_START_MINUTES) / SLOT_STEP_MINUTES);
    const endRowIndex = Math.ceil((clampedEnd - TIMETABLE_START_MINUTES) / SLOT_STEP_MINUTES);
    const rowSpan = Math.max(1, endRowIndex - startRowIndex);
    const color = getScheduleColor(entry.color, index);

    for (const day of parsed.days) {
      byDay[day].push({
        day,
        startRowIndex,
        rowSpan,
        block: {
          classId: entry.id,
          day,
          startRowIndex,
          rowSpan,
          subjectCode: entry.subjectCode,
          subjectTitle: entry.subjectTitle,
          sectionName: entry.sectionName,
          roomName: entry.roomName,
          teacherName: entry.teacherName,
          compactTime: parsed.compactTime,
          color,
          isPendingApproval: entry.isPendingApproval,
          requestingDeptCode: entry.requestingDeptCode,
        },
      });
    }
  });

  for (const day of ALL_SCHEDULE_DAYS) {
    const list = byDay[day].sort((a, b) => a.startRowIndex - b.startRowIndex);
    // Greedy interval lane allocation so concurrent classes sit side-by-side in separate lanes
    const laneEndRow: number[] = [];
    for (const occ of list) {
      let assignedLane = -1;
      for (let lane = 0; lane < laneEndRow.length; lane++) {
        if (laneEndRow[lane] <= occ.startRowIndex) {
          assignedLane = lane;
          break;
        }
      }
      if (assignedLane === -1) {
        assignedLane = laneEndRow.length;
        laneEndRow.push(0);
      }
      laneEndRow[assignedLane] = occ.startRowIndex + occ.rowSpan;

      const startKey = `${day}::${assignedLane}::${occ.startRowIndex}`;
      startsAt[startKey] = occ.block;
      for (let r = occ.startRowIndex + 1; r < occ.startRowIndex + occ.rowSpan && r < rows.length; r++) {
        spannedAt[`${day}::${assignedLane}::${r}`] = true;
      }
    }
    dayLaneCounts[day] = Math.max(1, laneEndRow.length);
  }

  const days: ScheduleDay[] = [...ALL_SCHEDULE_DAYS];
  return { days, dayLaneCounts, rows, startsAt, spannedAt, unparsedEntries };
}

export interface RoomSuggestionInput {
  id: string;
  name: string;
  building: string;
  capacity?: number;
}

export function formatRoomLabel(room: Pick<RoomSuggestionInput, 'name' | 'building'>): string {
  return `${room.name} - ${room.building}`;
}

export function filterAndRankRooms<T extends RoomSuggestionInput>(
  rooms: readonly T[],
  query: string
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...rooms];

  const scored: Array<{ room: T; rank: number }> = [];
  for (const room of rooms) {
    const nameLower = room.name.toLowerCase();
    const buildingLower = room.building.toLowerCase();
    const fullLower = formatRoomLabel(room).toLowerCase();

    if (nameLower === q || fullLower === q) {
      scored.push({ room, rank: 0 });
    } else if (nameLower.startsWith(q)) {
      scored.push({ room, rank: 1 });
    } else if (fullLower.startsWith(q)) {
      scored.push({ room, rank: 2 });
    } else if (buildingLower.startsWith(q)) {
      scored.push({ room, rank: 3 });
    } else if (nameLower.includes(q) || buildingLower.includes(q) || fullLower.includes(q)) {
      scored.push({ room, rank: 4 });
    }
  }

  scored.sort((a, b) => a.rank - b.rank || a.room.name.localeCompare(b.room.name));
  return scored.map((entry) => entry.room);
}

export function findExactRoomMatch<T extends RoomSuggestionInput>(
  rooms: readonly T[],
  query: string
): T | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;

  const fullMatch = rooms.find((room) => formatRoomLabel(room).toLowerCase() === q);
  if (fullMatch) return fullMatch;

  const nameMatches = rooms.filter((room) => room.name.toLowerCase() === q);
  if (nameMatches.length === 1) return nameMatches[0];

  return null;
}

export function getRoomInlineCompletion<T extends RoomSuggestionInput>(
  rooms: readonly T[],
  typedQuery: string
): { room: T; completedText: string; selectionStart: number; selectionEnd: number } | null {
  if (!typedQuery) return null;
  const trimmedStart = typedQuery.trimStart();
  if (!trimmedStart) return null;

  const qLower = typedQuery.toLowerCase();
  const ranked = filterAndRankRooms(rooms, typedQuery);
  const prefixMatch = ranked.find((room) => formatRoomLabel(room).toLowerCase().startsWith(qLower));
  if (!prefixMatch) return null;

  const fullLabel = formatRoomLabel(prefixMatch);
  // Preserve what the user typed at the start while appending the canonical suffix
  const completedText = `${typedQuery}${fullLabel.slice(typedQuery.length)}`;
  return {
    room: prefixMatch,
    completedText,
    selectionStart: typedQuery.length,
    selectionEnd: completedText.length,
  };
}

export interface SectionSuggestionInput {
  id: string;
  name: string;
  yearLevel: number;
  departmentId: string;
}

export interface DepartmentSuggestionInput {
  id: string;
  code: string;
  name: string;
}

export function formatSectionLabel(
  section: SectionSuggestionInput,
  departments: readonly DepartmentSuggestionInput[]
): string {
  const deptCode = departments.find((d) => d.id === section.departmentId)?.code ?? 'Program';
  return `${deptCode} - ${section.name} (Year ${section.yearLevel})`;
}

export function filterAndRankSections<T extends SectionSuggestionInput>(
  sections: readonly T[],
  departments: readonly DepartmentSuggestionInput[],
  query: string
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [...sections].sort((a, b) =>
      formatSectionLabel(a, departments).localeCompare(formatSectionLabel(b, departments))
    );
  }

  const deptById = new Map(departments.map((d) => [d.id, d]));
  const scored: Array<{ section: T; rank: number; label: string }> = [];

  for (const section of sections) {
    const dept = deptById.get(section.departmentId);
    const deptCodeLower = (dept?.code ?? '').toLowerCase();
    const deptNameLower = (dept?.name ?? '').toLowerCase();
    const secNameLower = section.name.toLowerCase();
    const yearLower = `year ${section.yearLevel}`;
    const fullLabel = formatSectionLabel(section, departments);
    const fullLower = fullLabel.toLowerCase();

    if (secNameLower === q || deptCodeLower === q || fullLower === q) {
      scored.push({ section, rank: 0, label: fullLabel });
    } else if (secNameLower.startsWith(q)) {
      scored.push({ section, rank: 1, label: fullLabel });
    } else if (fullLower.startsWith(q)) {
      scored.push({ section, rank: 2, label: fullLabel });
    } else if (deptCodeLower.startsWith(q) || deptNameLower.startsWith(q)) {
      scored.push({ section, rank: 3, label: fullLabel });
    } else if (
      secNameLower.includes(q) ||
      fullLower.includes(q) ||
      deptCodeLower.includes(q) ||
      deptNameLower.includes(q) ||
      yearLower.includes(q)
    ) {
      scored.push({ section, rank: 4, label: fullLabel });
    }
  }

  scored.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
  return scored.map((entry) => entry.section);
}

export function findExactSectionMatch<T extends SectionSuggestionInput>(
  sections: readonly T[],
  departments: readonly DepartmentSuggestionInput[],
  query: string
): T | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;

  const fullMatch = sections.find(
    (section) => formatSectionLabel(section, departments).toLowerCase() === q
  );
  if (fullMatch) return fullMatch;

  const nameMatches = sections.filter((section) => section.name.toLowerCase() === q);
  if (nameMatches.length === 1) return nameMatches[0];

  return null;
}

export function getSectionInlineCompletion<T extends SectionSuggestionInput>(
  sections: readonly T[],
  departments: readonly DepartmentSuggestionInput[],
  typedQuery: string
): { section: T; completedText: string; selectionStart: number; selectionEnd: number } | null {
  if (!typedQuery) return null;
  if (!typedQuery.trimStart()) return null;

  const qLower = typedQuery.toLowerCase();
  const ranked = filterAndRankSections(sections, departments, typedQuery);
  const prefixMatch = ranked.find((section) =>
    formatSectionLabel(section, departments).toLowerCase().startsWith(qLower)
  );
  if (!prefixMatch) return null;

  const fullLabel = formatSectionLabel(prefixMatch, departments);
  const completedText = `${typedQuery}${fullLabel.slice(typedQuery.length)}`;
  return {
    section: prefixMatch,
    completedText,
    selectionStart: typedQuery.length,
    selectionEnd: completedText.length,
  };
}

export interface InstructorSuggestionInput {
  id: string;
  fullName: string;
  departmentId?: string | null;
  identifier?: string;
}

export function getInstructorDepartmentInfo(
  instructor: Pick<InstructorSuggestionInput, 'departmentId'>,
  departments: readonly DepartmentSuggestionInput[]
): { code: string; name: string | null; isAssigned: boolean } {
  if (!instructor.departmentId) {
    return { code: 'Unassigned Dept', name: null, isAssigned: false };
  }
  const dept = departments.find((d) => d.id === instructor.departmentId);
  if (!dept) {
    return { code: 'Unassigned Dept', name: null, isAssigned: false };
  }
  const code = dept.code.trim() || dept.name.trim() || 'Unassigned Dept';
  const name = dept.name.trim() || null;
  return { code, name, isAssigned: true };
}

export function formatInstructorLabel(
  instructor: Pick<InstructorSuggestionInput, 'fullName' | 'departmentId'>,
  departments: readonly DepartmentSuggestionInput[]
): string {
  const { code } = getInstructorDepartmentInfo(instructor, departments);
  return `${instructor.fullName} - ${code}`;
}

export function filterAndRankInstructors<T extends InstructorSuggestionInput>(
  instructors: readonly T[],
  departments: readonly DepartmentSuggestionInput[],
  query: string
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [...instructors].sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  const deptById = new Map(departments.map((d) => [d.id, d]));
  const scored: Array<{ instructor: T; rank: number; name: string }> = [];

  for (const instructor of instructors) {
    const dept = instructor.departmentId ? deptById.get(instructor.departmentId) : undefined;
    const deptCodeLower = (dept?.code ?? 'unassigned dept').toLowerCase();
    const deptNameLower = (dept?.name ?? 'unassigned dept').toLowerCase();
    const nameLower = instructor.fullName.toLowerCase();
    const idLower = (instructor.identifier ?? '').toLowerCase();
    const fullLabel = formatInstructorLabel(instructor, departments);
    const fullLower = fullLabel.toLowerCase();

    if (
      nameLower === q ||
      idLower === q ||
      deptCodeLower === q ||
      fullLower === q
    ) {
      scored.push({ instructor, rank: 0, name: instructor.fullName });
    } else if (nameLower.startsWith(q)) {
      scored.push({ instructor, rank: 1, name: instructor.fullName });
    } else if (fullLower.startsWith(q)) {
      scored.push({ instructor, rank: 2, name: instructor.fullName });
    } else if (deptCodeLower.startsWith(q) || deptNameLower.startsWith(q)) {
      scored.push({ instructor, rank: 3, name: instructor.fullName });
    } else if (
      nameLower.includes(q) ||
      fullLower.includes(q) ||
      deptCodeLower.includes(q) ||
      deptNameLower.includes(q) ||
      (idLower && idLower.includes(q))
    ) {
      scored.push({ instructor, rank: 4, name: instructor.fullName });
    }
  }

  scored.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return scored.map((entry) => entry.instructor);
}

export function findExactInstructorMatch<T extends InstructorSuggestionInput>(
  instructors: readonly T[],
  departments: readonly DepartmentSuggestionInput[],
  query: string
): T | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;

  const fullMatch = instructors.find(
    (instructor) => formatInstructorLabel(instructor, departments).toLowerCase() === q
  );
  if (fullMatch) return fullMatch;

  const nameMatches = instructors.filter(
    (instructor) => instructor.fullName.toLowerCase() === q
  );
  if (nameMatches.length === 1) return nameMatches[0];

  return null;
}

export function getInstructorInlineCompletion<T extends InstructorSuggestionInput>(
  instructors: readonly T[],
  departments: readonly DepartmentSuggestionInput[],
  typedQuery: string
): { instructor: T; completedText: string; selectionStart: number; selectionEnd: number } | null {
  if (!typedQuery) return null;
  if (!typedQuery.trimStart()) return null;

  const qLower = typedQuery.toLowerCase();
  const ranked = filterAndRankInstructors(instructors, departments, typedQuery);
  const prefixMatch = ranked.find((instructor) =>
    formatInstructorLabel(instructor, departments).toLowerCase().startsWith(qLower)
  );
  if (!prefixMatch) return null;

  const fullLabel = formatInstructorLabel(prefixMatch, departments);
  const completedText = `${typedQuery}${fullLabel.slice(typedQuery.length)}`;
  return {
    instructor: prefixMatch,
    completedText,
    selectionStart: typedQuery.length,
    selectionEnd: completedText.length,
  };
}

export interface RoomOwnershipActor {
  id: string;
  role: string;
  departmentId?: string | null;
}

export interface RoomOwnershipTarget {
  createdByUserId?: string | null;
  departmentId?: string | null;
}

export function isRoomOwnedByActor(
  room: RoomOwnershipTarget,
  actor: RoomOwnershipActor
): boolean {
  if (actor.role === 'super_admin') return true;
  if (room.createdByUserId) return room.createdByUserId === actor.id;
  if (room.departmentId) return room.departmentId === actor.departmentId;
  return false;
}

export function requiresRoomApproval(
  room: RoomOwnershipTarget,
  actor: RoomOwnershipActor
): boolean {
  if (actor.role !== 'program_head') return false;
  if (!room.createdByUserId && !room.departmentId) return false;
  return !isRoomOwnedByActor(room, actor);
}

export interface CellCoord {
  day: ScheduleDay;
  rowIndex: number;
}

export interface TimetableCellSelection {
  days: ScheduleDay[];
  startRowIndex: number;
  endRowIndex: number;
  startMinutes: number;
  endMinutes: number;
  formattedSlot: string;
}

const TOTAL_TIMETABLE_ROWS = Math.floor(
  (TIMETABLE_END_MINUTES - TIMETABLE_START_MINUTES) / SLOT_STEP_MINUTES
);

export function computeTimetableSelection(
  anchor: CellCoord,
  current: CellCoord
): TimetableCellSelection {
  const maxRow = TOTAL_TIMETABLE_ROWS - 1;
  const rowA = Math.max(0, Math.min(maxRow, anchor.rowIndex));
  const rowB = Math.max(0, Math.min(maxRow, current.rowIndex));
  const startRowIndex = Math.min(rowA, rowB);
  const endRowIndex = Math.max(rowA, rowB);

  const dayIdxA = Math.max(0, ALL_SCHEDULE_DAYS.indexOf(anchor.day));
  const dayIdxB = Math.max(0, ALL_SCHEDULE_DAYS.indexOf(current.day));
  const days = ALL_SCHEDULE_DAYS.slice(
    Math.min(dayIdxA, dayIdxB),
    Math.max(dayIdxA, dayIdxB) + 1
  );

  const startMinutes = TIMETABLE_START_MINUTES + startRowIndex * SLOT_STEP_MINUTES;
  const endMinutes = TIMETABLE_START_MINUTES + (endRowIndex + 1) * SLOT_STEP_MINUTES;

  return {
    days,
    startRowIndex,
    endRowIndex,
    startMinutes,
    endMinutes,
    formattedSlot: formatScheduleSlot(days, startMinutes, endMinutes),
  };
}

export function isCellInSelection(
  selection: TimetableCellSelection | null,
  day: ScheduleDay,
  rowIndex: number
): boolean {
  if (!selection) return false;
  return (
    selection.days.includes(day) &&
    rowIndex >= selection.startRowIndex &&
    rowIndex <= selection.endRowIndex
  );
}

export interface DayRemovalResolution {
  originalDays: ScheduleDay[];
  retainedDays: ScheduleDay[];
  removedDays: ScheduleDay[];
  action: 'update_days' | 'delete_class';
  nextScheduleSlot: string | null;
}

export function resolveScheduleDayRemoval(
  currentScheduleSlot: string,
  selectedDays: readonly ScheduleDay[],
  startMinutes: number,
  endMinutes: number
): DayRemovalResolution {
  const parsed = parseScheduleSlot(currentScheduleSlot);
  const originalDays = parsed?.days ?? [];
  const retainedDays = ALL_SCHEDULE_DAYS.filter((d) => selectedDays.includes(d));
  const removedDays = originalDays.filter((d) => !retainedDays.includes(d));

  if (
    originalDays.length > 1 &&
    retainedDays.length > 0 &&
    removedDays.length > 0 &&
    endMinutes > startMinutes
  ) {
    return {
      originalDays,
      retainedDays,
      removedDays,
      action: 'update_days',
      nextScheduleSlot: formatScheduleSlot(retainedDays, startMinutes, endMinutes),
    };
  }

  return {
    originalDays,
    retainedDays,
    removedDays,
    action: 'delete_class',
    nextScheduleSlot: null,
  };
}

export function isScheduleSubsetOf(candidateSlot: string, existingSlot: string): boolean {
  const parsedCandidate = parseScheduleSlot(candidateSlot);
  const parsedExisting = parseScheduleSlot(existingSlot);
  if (!parsedCandidate || !parsedExisting) {
    return candidateSlot.trim().toLowerCase() === existingSlot.trim().toLowerCase();
  }
  const daysCovered = parsedCandidate.days.every((d) => parsedExisting.days.includes(d));
  const timeCovered =
    parsedCandidate.startMinutes >= parsedExisting.startMinutes &&
    parsedCandidate.endMinutes <= parsedExisting.endMinutes;
  return daysCovered && timeCovered;
}

