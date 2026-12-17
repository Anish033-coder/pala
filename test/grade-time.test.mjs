import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outcome, tally } from '../src/lib/grade.mjs';
import { istDate, istInstant, addDays, nightWindow, liveSchedule } from '../src/lib/time.mjs';

test('outcome covers all four cells and leaves unclear answers out', () => {
  assert.equal(outcome(true, 'yes'), 'hit');
  assert.equal(outcome(true, 'no'), 'false_alarm');
  assert.equal(outcome(false, 'yes'), 'miss');
  assert.equal(outcome(false, 'no'), 'correct_all_clear');
  assert.equal(outcome(true, 'unsure'), 'unknown');
  assert.equal(outcome(false, null), 'unknown');
});

test('tally counts graded nights separately from unknowns', () => {
  const nights = [
    { level: 'HIGH', answer: 'yes' },
    { level: 'LOW', answer: 'no' },
    { level: 'LOW', answer: 'yes' },
    { level: 'MEDIUM', answer: null },
  ];
  const t = tally(nights, (n) => n.level !== 'LOW');
  assert.deepEqual(t, { hit: 1, miss: 1, false_alarm: 0, correct_all_clear: 1, unknown: 1, graded: 3 });
});

test('IST dates and instants', () => {
  assert.equal(istDate(Date.UTC(2026, 11, 16, 18, 29)), '2026-12-16'); // 23:59 IST
  assert.equal(istDate(Date.UTC(2026, 11, 16, 18, 30)), '2026-12-17'); // 00:00 IST
  assert.equal(new Date(istInstant('2026-12-17', 17)).toISOString(), '2026-12-17T11:30:00.000Z');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('the night of 17 Dec runs from 12:30Z on the 17th to 02:30Z on the 18th', () => {
  const w = nightWindow('2026-12-17');
  assert.equal(new Date(w.start).toISOString(), '2026-12-17T12:30:00.000Z');
  assert.equal(new Date(w.end).toISOString(), '2026-12-18T02:30:00.000Z');
  assert.deepEqual(liveSchedule('2026-12-17'), {
    notifyAt: '2026-12-17T11:30:00.000Z',
    morningAt: '2026-12-18T02:30:00.000Z',
  });
});
