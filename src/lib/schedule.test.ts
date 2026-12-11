import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTimetableGrid,
  buildTimeSlotRows,
  computeTimetableSelection,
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
  getContrastTextHex,
  getInstructorDepartmentInfo,
  getInstructorInlineCompletion,
  getRoomInlineCompletion,
  getScheduleColor,
  getSectionInlineCompletion,
  isCellInSelection,
  isRoomOwnedByActor,
  isScheduleSubsetOf,
  normalizeHexColor,
  parseScheduleSlot,
  requiresRoomApproval,
  resolveScheduleDayRemoval,
  SCHEDULE_COLOR_PALETTE_SETS,
  schedulesOverlap,
} from './schedule';

test('parseScheduleSlot handles full day names, multi-day slashes, and shorthand times', () => {
  const a = parseScheduleSlot('Mon / Wed 10:00 AM - 11:30 AM');
  assert.ok(a);
  assert.deepEqual(a.days, ['Monday', 'Wednesday']);
  assert.equal(a.startMinutes, 10 * 60);
  assert.equal(a.endMinutes, 11 * 60 + 30);
  assert.equal(a.compactTime, '10am - 11:30am');

  const b = parseScheduleSlot('Monday 7-10am');
  assert.ok(b);
  assert.deepEqual(b.days, ['Monday']);
  assert.equal(b.startMinutes, 7 * 60);
  assert.equal(b.endMinutes, 10 * 60);
  assert.equal(b.compactTime, '7am - 10am');

  const c = parseScheduleSlot('Friday 3pm - 6pm');
  assert.ok(c);
  assert.deepEqual(c.days, ['Friday']);
  assert.equal(c.startMinutes, 15 * 60);
  assert.equal(c.endMinutes, 18 * 60);
  assert.equal(c.compactTime, '3pm - 6pm');

  const d = parseScheduleSlot('Monday 11:00 AM - 12:00 NN');
  assert.ok(d);
  assert.deepEqual(d.days, ['Monday']);
  assert.equal(d.startMinutes, 11 * 60);
  assert.equal(d.endMinutes, 12 * 60);
  assert.equal(d.compactTime, '11am - 12pm');
});

test('schedulesOverlap detects overlapping times on shared days and ignores non-overlapping slots', () => {
  assert.equal(
    schedulesOverlap('Mon / Wed 10:00 AM - 11:30 AM', 'Monday 11:00 AM - 12:30 PM'),
    true
  );
  assert.equal(
    schedulesOverlap('Mon / Wed 10:00 AM - 11:30 AM', 'Monday 11:30 AM - 1:00 PM'),
    false
  );
  assert.equal(
    schedulesOverlap('Mon / Wed 10:00 AM - 11:30 AM', 'Tuesday 10:00 AM - 11:30 AM'),
    false
  );
  assert.equal(
    schedulesOverlap('Tue / Thu 1:00 PM - 2:30 PM', 'Thursday 1:30 PM - 3:00 PM'),
    true
  );
});

test('formatScheduleSlot formats canonical string cleanly', () => {
  assert.equal(
    formatScheduleSlot(['Wednesday', 'Monday'], 10 * 60, 11 * 60 + 30),
    'Mon / Wed 10:00 AM - 11:30 AM'
  );
  assert.equal(
    formatScheduleSlot(['Friday'], 13 * 60, 16 * 60),
    'Friday 1:00 PM - 4:00 PM'
  );
});

test('buildTimetableGrid builds 30-minute rows 7:00 AM to 9:00 PM with exact rowSpans and parallel day lanes', () => {
  const rows = buildTimeSlotRows();
  assert.equal(rows[0].label, '7:00 AM - 7:30 AM');
  assert.equal(rows[rows.length - 1].label, '8:30 PM - 9:00 PM');
  assert.equal(rows.length, 28);

  const grid = buildTimetableGrid([
    {
      id: 'c1',
      scheduleSlot: 'Mon / Wed 10:00 AM - 11:30 AM',
      color: 'cyan',
      subjectCode: 'IT 401',
      subjectTitle: 'Systems Administration & Maintenance',
      sectionName: 'BSIT 4A',
      roomName: 'Room 302',
      teacherName: 'Prof. Adrian Ramos',
    },
    {
      id: 'c2',
      scheduleSlot: 'Monday 8:00 AM - 11:00 AM',
      color: 'sage',
      subjectCode: 'GE 104',
      subjectTitle: 'Living in the IT Era',
      sectionName: 'BSIT 1A',
      roomName: 'CL 2',
      teacherName: 'Prof. Lorna Santos',
    },
  ]);

  assert.deepEqual(grid.days, ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
  assert.equal(grid.dayLaneCounts.Saturday, 1);
  assert.equal(grid.dayLaneCounts.Monday, 2);
  assert.equal(grid.dayLaneCounts.Wednesday, 1);

  const monLane0 = grid.startsAt['Monday::0::2']; // 8:00 AM - 11:00 AM
  const monLane1 = grid.startsAt['Monday::1::6']; // 10:00 AM - 11:30 AM
  const wedBlock = grid.startsAt['Wednesday::0::6'];
  assert.ok(monLane0);
  assert.ok(monLane1);
  assert.ok(wedBlock);
  assert.equal(monLane0.rowSpan, 6);
  assert.equal(monLane1.rowSpan, 3);
  assert.equal(wedBlock.rowSpan, 3);
  assert.equal(grid.spannedAt['Wednesday::0::7'], true);
  assert.equal(grid.spannedAt['Wednesday::0::8'], true);
  assert.equal(grid.spannedAt['Wednesday::0::9'], undefined);
});

test('room combobox helpers filter, rank, exact-match, and inline-complete like a Java editable combobox', () => {
  const sampleRooms = [
    { id: 'r1', name: 'Room 302', building: 'Emerald - BSIT' },
    { id: 'r2', name: 'CL 2', building: 'Sapphire - BSIT' },
    { id: 'r3', name: 'CL 1', building: 'Sapphire - BSIT' },
    { id: 'r4', name: 'SCL 1', building: 'Annex - BSHM' },
  ];

  // Empty query returns all rooms
  assert.equal(filterAndRankRooms(sampleRooms, '').length, 4);

  // Prefix matches rank ahead of substring matches ("CL" -> CL 1, CL 2 before SCL 1)
  const clMatches = filterAndRankRooms(sampleRooms, 'CL');
  assert.deepEqual(
    clMatches.map((r) => r.name),
    ['CL 1', 'CL 2', 'SCL 1']
  );

  // Building query matches rooms in that building
  const sapphireMatches = filterAndRankRooms(sampleRooms, 'Sapphire');
  assert.deepEqual(
    sapphireMatches.map((r) => r.name),
    ['CL 1', 'CL 2']
  );

  // Inline caret completion picks prefix match and sets selection bounds after typed query
  const completion = getRoomInlineCompletion(sampleRooms, 'cl');
  assert.ok(completion);
  assert.equal(completion.room.id, 'r3');
  assert.equal(completion.completedText, 'cl 1 - Sapphire - BSIT');
  assert.equal(completion.selectionStart, 2);
  assert.equal(completion.selectionEnd, formatRoomLabel(sampleRooms[2]).length);

  // Non-prefix building search still suggests in dropdown without corrupting input text
  assert.equal(getRoomInlineCompletion(sampleRooms, 'Sapphire'), null);

  // Exact match resolves either full label or unique room name
  assert.equal(findExactRoomMatch(sampleRooms, 'CL 2')?.id, 'r2');
  assert.equal(findExactRoomMatch(sampleRooms, 'CL 1 - Sapphire - BSIT')?.id, 'r3');
  assert.equal(findExactRoomMatch(sampleRooms, 'CL'), null);
});

test('room ownership and cross-department approval checks enforce creator visibility and approval', () => {
  const itHead = { id: 'usr-head-it', role: 'program_head', departmentId: 'dept-it' };
  const crimHead = { id: 'usr-head-crim', role: 'program_head', departmentId: 'dept-crim' };
  const superAdmin = { id: 'usr-super-1', role: 'super_admin', departmentId: null };

  const itRoom = { departmentId: 'dept-it', createdByUserId: 'usr-head-it' };
  const crimRoom = { departmentId: 'dept-crim', createdByUserId: 'usr-head-crim' };

  assert.equal(isRoomOwnedByActor(itRoom, itHead), true);
  assert.equal(isRoomOwnedByActor(crimRoom, itHead), false);
  assert.equal(isRoomOwnedByActor(crimRoom, crimHead), true);
  assert.equal(isRoomOwnedByActor(crimRoom, superAdmin), true);

  assert.equal(requiresRoomApproval(itRoom, itHead), false);
  assert.equal(requiresRoomApproval(crimRoom, itHead), true);
  assert.equal(requiresRoomApproval(crimRoom, crimHead), false);
  assert.equal(requiresRoomApproval(crimRoom, superAdmin), false);
});

test('section combobox helpers search across all courses and support caret inline completion', () => {
  const sampleDepts = [
    { id: 'dept-it', code: 'BSIT', name: 'Bachelor of Science in Information Technology' },
    { id: 'dept-crim', code: 'BSCRIM', name: 'Bachelor of Science in Criminology' },
    { id: 'dept-rt', code: 'BSRT', name: 'Bachelor of Science in Radiologic Technology' },
  ];
  const sampleSections = [
    { id: 'sec-it1a', name: 'BSIT 1A', yearLevel: 1, departmentId: 'dept-it' },
    { id: 'sec-crim1b', name: 'BSCRIM 1B', yearLevel: 1, departmentId: 'dept-crim' },
    { id: 'sec-rt1a', name: 'BSRT 1A', yearLevel: 1, departmentId: 'dept-rt' },
    { id: 'sec-rt2a', name: 'BSRT 2A', yearLevel: 2, departmentId: 'dept-rt' },
  ];

  // Empty query returns all sections across every department sorted alphabetically
  assert.equal(filterAndRankSections(sampleSections, sampleDepts, '').length, 4);

  // Prefix search by another course code filters BSRT sections
  const rtMatches = filterAndRankSections(sampleSections, sampleDepts, 'bsrt');
  assert.deepEqual(
    rtMatches.map((s) => s.name),
    ['BSRT 1A', 'BSRT 2A']
  );

  // Full department name search still finds BSCRIM section
  const crimMatches = filterAndRankSections(sampleSections, sampleDepts, 'Criminology');
  assert.deepEqual(
    crimMatches.map((s) => s.id),
    ['sec-crim1b']
  );

  // Inline caret completion fills canonical label while keeping typed prefix selected to end
  const completion = getSectionInlineCompletion(sampleSections, sampleDepts, 'bsrt');
  assert.ok(completion);
  assert.equal(completion.section.id, 'sec-rt1a');
  assert.equal(completion.completedText, 'bsrt - BSRT 1A (Year 1)');
  assert.equal(completion.selectionStart, 4);
  assert.equal(
    completion.selectionEnd,
    formatSectionLabel(sampleSections[2], sampleDepts).length
  );

  // Substring department name query doesn't corrupt typed input via inline completion
  assert.equal(getSectionInlineCompletion(sampleSections, sampleDepts, 'Radiologic'), null);

  // Exact match works for canonical label or unique section name
  assert.equal(findExactSectionMatch(sampleSections, sampleDepts, 'BSCRIM 1B')?.id, 'sec-crim1b');
  assert.equal(
    findExactSectionMatch(sampleSections, sampleDepts, 'BSRT - BSRT 2A (Year 2)')?.id,
    'sec-rt2a'
  );
  assert.equal(findExactSectionMatch(sampleSections, sampleDepts, 'BSRT'), null);
});

test('schedule color palette sets and custom hex colors resolve with accessible contrast', () => {
  assert.equal(SCHEDULE_COLOR_PALETTE_SETS.length, 3);
  assert.equal(getScheduleColor('cyan').bgHex, '#67E8F9');
  assert.equal(getScheduleColor('vivid-indigo').bgHex, '#6366F1');
  assert.equal(getScheduleColor('vivid-indigo').textHex, '#FFFFFF');
  assert.equal(getScheduleColor('earth-sand').bgHex, '#E7D3B8');

  assert.equal(normalizeHexColor(' #abc '), '#AABBCC');
  assert.equal(normalizeHexColor('#1e3a8a'), '#1E3A8A');
  assert.equal(normalizeHexColor('not-a-color'), null);

  const darkCustom = getScheduleColor('#1e293b');
  assert.equal(darkCustom.bgHex, '#1E293B');
  assert.equal(darkCustom.textHex, '#FFFFFF');
  assert.equal(getContrastTextHex('#FDE047'), '#0F172A');
});

test('computeTimetableSelection resolves cell highlight ranges cleanly for 7am-8am, reverse drag, and multi-day spans', () => {
  // Dragging row 0 (7:00-7:30) to row 1 (7:30-8:00) on Monday -> Monday 7:00 AM - 8:00 AM
  const mon7to8 = computeTimetableSelection(
    { day: 'Monday', rowIndex: 0 },
    { day: 'Monday', rowIndex: 1 }
  );
  assert.deepEqual(mon7to8.days, ['Monday']);
  assert.equal(mon7to8.startMinutes, 7 * 60);
  assert.equal(mon7to8.endMinutes, 8 * 60);
  assert.equal(mon7to8.formattedSlot, 'Monday 7:00 AM - 8:00 AM');
  assert.equal(isCellInSelection(mon7to8, 'Monday', 0), true);
  assert.equal(isCellInSelection(mon7to8, 'Monday', 1), true);
  assert.equal(isCellInSelection(mon7to8, 'Monday', 2), false);
  assert.equal(isCellInSelection(mon7to8, 'Tuesday', 0), false);

  // Reverse drag from 8:00 AM up to 7:00 AM produces identical slot
  const reverse = computeTimetableSelection(
    { day: 'Monday', rowIndex: 1 },
    { day: 'Monday', rowIndex: 0 }
  );
  assert.equal(reverse.formattedSlot, 'Monday 7:00 AM - 8:00 AM');

  // Single cell click produces 30-minute slot
  const single = computeTimetableSelection(
    { day: 'Wednesday', rowIndex: 2 },
    { day: 'Wednesday', rowIndex: 2 }
  );
  assert.equal(single.formattedSlot, 'Wednesday 8:00 AM - 8:30 AM');

  // Multi-day drag Mon -> Wed across 9:00 AM - 10:00 AM
  const multiDay = computeTimetableSelection(
    { day: 'Wednesday', rowIndex: 5 },
    { day: 'Monday', rowIndex: 4 }
  );
  assert.deepEqual(multiDay.days, ['Monday', 'Tuesday', 'Wednesday']);
  assert.equal(multiDay.formattedSlot, 'Mon / Tue / Wed 9:00 AM - 10:00 AM');
});

test('resolveScheduleDayRemoval retains remaining highlighted days when removing a day from Mon / Wed', () => {
  const res = resolveScheduleDayRemoval(
    'Mon / Wed 10:00 AM - 11:30 AM',
    ['Monday'],
    10 * 60,
    11 * 60 + 30
  );
  assert.equal(res.action, 'update_days');
  assert.deepEqual(res.originalDays, ['Monday', 'Wednesday']);
  assert.deepEqual(res.retainedDays, ['Monday']);
  assert.deepEqual(res.removedDays, ['Wednesday']);
  assert.equal(res.nextScheduleSlot, 'Monday 10:00 AM - 11:30 AM');

  // 3-day schedule removing Wednesday keeps Mon / Fri
  const mwfRes = resolveScheduleDayRemoval(
    'Mon / Wed / Fri 7:00 AM - 8:00 AM',
    ['Monday', 'Friday'],
    7 * 60,
    8 * 60
  );
  assert.equal(mwfRes.action, 'update_days');
  assert.deepEqual(mwfRes.retainedDays, ['Monday', 'Friday']);
  assert.deepEqual(mwfRes.removedDays, ['Wednesday']);
  assert.equal(mwfRes.nextScheduleSlot, 'Mon / Fri 7:00 AM - 8:00 AM');

  // Single-day schedule or unchanged days falls back to delete_class
  const singleRes = resolveScheduleDayRemoval(
    'Monday 7:00 AM - 8:00 AM',
    ['Monday'],
    7 * 60,
    8 * 60
  );
  assert.equal(singleRes.action, 'delete_class');
  assert.equal(singleRes.nextScheduleSlot, null);
});

test('isScheduleSubsetOf detects day removal within same approved slot without requiring new approval', () => {
  assert.equal(
    isScheduleSubsetOf('Monday 10:00 AM - 11:30 AM', 'Mon / Wed 10:00 AM - 11:30 AM'),
    true
  );
  assert.equal(
    isScheduleSubsetOf('Mon / Fri 10:00 AM - 11:30 AM', 'Mon / Wed 10:00 AM - 11:30 AM'),
    false
  );
  assert.equal(
    isScheduleSubsetOf('Monday 10:00 AM - 12:00 PM', 'Mon / Wed 10:00 AM - 11:30 AM'),
    false
  );
});

test('buildTimetableGrid renders pending approval schedule blocks alongside approved classes', () => {
  const grid = buildTimetableGrid([
    {
      id: 'cls-existing',
      scheduleSlot: 'Monday 8:00 AM - 11:00 AM',
      color: 'terracotta',
      subjectCode: 'IT 101',
      subjectTitle: 'Living in the IT Era',
      sectionName: 'BSCRIM 1B',
      roomName: 'Room 5',
      teacherName: 'Prof. Lorna Santos',
    },
    {
      id: 'rreq-pending',
      scheduleSlot: 'Monday 9:00 AM - 11:00 AM',
      color: '#FEF3C7',
      subjectCode: 'IT 401',
      subjectTitle: 'Systems Administration & Maintenance',
      sectionName: 'BSIT 3A',
      roomName: 'Room 5',
      teacherName: 'Prof. Adrian Ramos',
      isPendingApproval: true,
      requestingDeptCode: 'BSIT',
    },
  ]);

  assert.equal(grid.dayLaneCounts.Monday, 2);
  const existingBlock = grid.startsAt['Monday::0::2'];
  const pendingBlock = grid.startsAt['Monday::1::4'];
  assert.ok(existingBlock);
  assert.ok(pendingBlock);
  assert.equal(existingBlock.isPendingApproval, undefined);
  assert.equal(pendingBlock.isPendingApproval, true);
  assert.equal(pendingBlock.requestingDeptCode, 'BSIT');
  assert.equal(pendingBlock.rowSpan, 4);
});

test('instructor combobox helpers format department labels cleanly, fall back for unassigned/unmapped depts, and filter by name or department', () => {
  const sampleDepts = [
    { id: 'dept-it', code: 'BSIT', name: 'Bachelor of Science in Information Technology' },
    { id: 'dept-crim', code: 'BSCRIM', name: 'Bachelor of Science in Criminology' },
  ];
  const sampleInstructors = [
    { id: 't1', fullName: 'Prof. Adrian Ramos', departmentId: 'dept-it', identifier: 'TCH-01' },
    { id: 't2', fullName: 'Prof. Lorna Santos', departmentId: 'dept-crim', identifier: 'TCH-02' },
    { id: 't3', fullName: 'Prof. Elena Cruz', departmentId: null, identifier: 'TCH-03' },
    { id: 't4', fullName: 'Prof. Marco Diaz', departmentId: 'dept-missing', identifier: 'TCH-04' },
  ];

  // Mapped department formatting uses standard hyphen
  assert.equal(formatInstructorLabel(sampleInstructors[0], sampleDepts), 'Prof. Adrian Ramos - BSIT');
  assert.equal(formatInstructorLabel(sampleInstructors[1], sampleDepts), 'Prof. Lorna Santos - BSCRIM');

  // Null or unmapped departmentId falls back cleanly without null/undefined
  assert.equal(
    formatInstructorLabel(sampleInstructors[2], sampleDepts),
    'Prof. Elena Cruz - Unassigned Dept'
  );
  assert.equal(
    formatInstructorLabel(sampleInstructors[3], sampleDepts),
    'Prof. Marco Diaz - Unassigned Dept'
  );
  assert.deepEqual(getInstructorDepartmentInfo(sampleInstructors[2], sampleDepts), {
    code: 'Unassigned Dept',
    name: null,
    isAssigned: false,
  });

  // Empty query returns all instructors sorted alphabetically
  assert.deepEqual(
    filterAndRankInstructors(sampleInstructors, sampleDepts, '').map((i) => i.id),
    ['t1', 't3', 't2', 't4']
  );

  // Filter by instructor name
  assert.deepEqual(
    filterAndRankInstructors(sampleInstructors, sampleDepts, 'Adrian').map((i) => i.id),
    ['t1']
  );

  // Filter by department code
  assert.deepEqual(
    filterAndRankInstructors(sampleInstructors, sampleDepts, 'bscrim').map((i) => i.id),
    ['t2']
  );

  // Filter by full department name
  assert.deepEqual(
    filterAndRankInstructors(sampleInstructors, sampleDepts, 'Information Technology').map(
      (i) => i.id
    ),
    ['t1']
  );

  // Exact match resolves canonical formatted label or unique full name
  assert.equal(
    findExactInstructorMatch(sampleInstructors, sampleDepts, 'Prof. Adrian Ramos - BSIT')?.id,
    't1'
  );
  assert.equal(
    findExactInstructorMatch(sampleInstructors, sampleDepts, 'Prof. Elena Cruz')?.id,
    't3'
  );
  assert.equal(findExactInstructorMatch(sampleInstructors, sampleDepts, 'Prof.'), null);

  // Inline completion matches name prefix and completes full label
  const completion = getInstructorInlineCompletion(sampleInstructors, sampleDepts, 'Prof. Ad');
  assert.ok(completion);
  assert.equal(completion.instructor.id, 't1');
  assert.equal(completion.completedText, 'Prof. Adrian Ramos - BSIT');
  assert.equal(completion.selectionStart, 8);
  assert.equal(completion.selectionEnd, 'Prof. Adrian Ramos - BSIT'.length);
});



