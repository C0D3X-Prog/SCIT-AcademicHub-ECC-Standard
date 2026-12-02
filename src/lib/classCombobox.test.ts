import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ClassSuggestionInput,
  filterAndRankClasses,
  findExactClassMatch,
  formatClassOptionLabel,
  getClassInlineCompletion,
} from './classCombobox';

const SAMPLE_CLASSES: ClassSuggestionInput[] = [
  {
    id: 'cls-sam-4a',
    scheduleSlot: 'Mon / Wed 10:00 AM - 11:30 AM',
    subject: { code: 'IT 401', title: 'Systems Administration & Maintenance' },
    section: { name: 'BSIT 4A' },
    room: { name: 'Room 302', building: 'Main Building' },
    department: { code: 'BSIT' },
    rosterCount: 38,
  },
  {
    id: 'cls-ads-3a',
    scheduleSlot: 'Tue / Thu 1:00 PM - 2:30 PM',
    subject: { code: 'IT 305', title: 'Application Development & Emerging Tech' },
    section: { name: 'BSIT 3A' },
    room: { name: 'Computer Lab 2', building: 'IT Wing' },
    department: { code: 'BSIT' },
    rosterCount: 34,
  },
  {
    id: 'cls-net-2b',
    scheduleSlot: 'Friday 8:00 AM - 11:00 AM',
    subject: { code: 'IT 204', title: 'Networking & Data Communications' },
    section: { name: 'BSIT 2B' },
    room: { name: 'Cisco Lab', building: 'IT Wing' },
    department: { code: 'BSIT' },
    rosterCount: 40,
  },
];

test('formatClassOptionLabel preserves standard assigned class label format', () => {
  assert.equal(
    formatClassOptionLabel(SAMPLE_CLASSES[1]),
    'IT 305 - BSIT 3A (Computer Lab 2 · Tue / Thu 1:00 PM - 2:30 PM)'
  );
});

test('filterAndRankClasses ranks by subject code, section, title, room, and schedule', () => {
  const byCode = filterAndRankClasses(SAMPLE_CLASSES, 'IT 3');
  assert.deepEqual(
    byCode.map((c) => c.id),
    ['cls-ads-3a']
  );

  const byRoom = filterAndRankClasses(SAMPLE_CLASSES, 'Cisco');
  assert.deepEqual(
    byRoom.map((c) => c.id),
    ['cls-net-2b']
  );

  const bySchedule = filterAndRankClasses(SAMPLE_CLASSES, 'Tue / Thu');
  assert.deepEqual(
    bySchedule.map((c) => c.id),
    ['cls-ads-3a']
  );

  const sortedAll = filterAndRankClasses(SAMPLE_CLASSES, '');
  assert.deepEqual(
    sortedAll.map((c) => c.id),
    ['cls-net-2b', 'cls-ads-3a', 'cls-sam-4a']
  );
});

test('findExactClassMatch resolves full label, subject code, or section name', () => {
  assert.equal(
    findExactClassMatch(
      SAMPLE_CLASSES,
      'IT 305 - BSIT 3A (Computer Lab 2 · Tue / Thu 1:00 PM - 2:30 PM)'
    )?.id,
    'cls-ads-3a'
  );
  assert.equal(findExactClassMatch(SAMPLE_CLASSES, 'it 401')?.id, 'cls-sam-4a');
  assert.equal(findExactClassMatch(SAMPLE_CLASSES, 'bsit 2b')?.id, 'cls-net-2b');
  assert.equal(findExactClassMatch(SAMPLE_CLASSES, 'IT'), null);
});

test('getClassInlineCompletion performs Java-caret prefix completion with highlight bounds', () => {
  const byCodePrefix = getClassInlineCompletion(SAMPLE_CLASSES, 'it 3');
  assert.ok(byCodePrefix);
  assert.equal(byCodePrefix.classItem.id, 'cls-ads-3a');
  assert.equal(
    byCodePrefix.completedText,
    'it 305 - BSIT 3A (Computer Lab 2 · Tue / Thu 1:00 PM - 2:30 PM)'
  );
  assert.equal(byCodePrefix.selectionStart, 4);
  assert.equal(
    byCodePrefix.selectionEnd,
    'it 305 - BSIT 3A (Computer Lab 2 · Tue / Thu 1:00 PM - 2:30 PM)'.length
  );

  const bySectionPrefix = getClassInlineCompletion(SAMPLE_CLASSES, 'BSIT 4');
  assert.ok(bySectionPrefix);
  assert.equal(bySectionPrefix.classItem.id, 'cls-sam-4a');
  assert.equal(
    bySectionPrefix.completedText,
    'BSIT 4A - IT 401 (Room 302 · Mon / Wed 10:00 AM - 11:30 AM)'
  );
  assert.equal(bySectionPrefix.selectionStart, 6);

  assert.equal(getClassInlineCompletion(SAMPLE_CLASSES, 'Cisco'), null);
});
