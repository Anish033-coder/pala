import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, runReplay, truthOf, TRUTH } from '../src/lib/replay.mjs';

const forecasts = parseCsv(readFileSync(new URL('../data/replay-b/forecasts.csv', import.meta.url), 'utf8')).map((r) => ({
  morning: r.morning,
  low2m: Number(r.low2m),
  meanCloud: Number(r.meanCloud),
  meanWindKmh: Number(r.meanWindKmh),
}));

test('the season file has 90 complete nights', () => {
  assert.equal(forecasts.length, 90);
  assert.ok(forecasts.every((f) => Number.isFinite(f.low2m) && Number.isFinite(f.meanCloud) && Number.isFinite(f.meanWindKmh)));
});

test('how often each rule alerts over the season: v1 40, v0 19, the 2 m reading 1 (of 90)', () => {
  const r = runReplay(forecasts, []);
  assert.deepEqual(r.alertCounts, { nights: 90, v1: 40, v0: 19, baseline2m: 1 });
});

test('truth from a reported low: strict and ground-frost readings', () => {
  assert.equal(truthOf(-0.4, TRUTH.strict), 'yes');
  assert.equal(truthOf(1.9, TRUTH.strict), null);
  assert.equal(truthOf(1.9, TRUTH.groundFrost), 'yes');
  assert.equal(truthOf(4.0, TRUTH.strict), 'no');
  assert.equal(truthOf(null, TRUTH.strict), null);
});

test('a lower bound from IMD can only say "no frost"', () => {
  assert.equal(truthOf(4.5, TRUTH.strict, 'bound'), 'no');
  assert.equal(truthOf(3.0, TRUTH.groundFrost, 'bound'), null);
  assert.equal(truthOf(-1.0, TRUTH.strict, 'bound'), null);
});

test('mornings used to set v1 are scored apart; left-out rows are never graded; ice seen counts as frost', () => {
  const r = runReplay(forecasts, [
    { morning: '2026-01-12', observed_low_c: '-0.4', use: 'train' },
    { morning: '2025-12-14', observed_low_c: '5.3', use: 'no' },
    { morning: '2025-12-28', observed_low_c: '2.1', frost_seen: 'yes' },
    { morning: '2026-02-20', observed_low_c: '8.0', kind: 'bound' },
  ]);
  assert.deepEqual(r.reported, { mornings: 2, readings: 1, floors: 1, frostSeen: 1, training: 1 });
  assert.equal(r.scores.strict.v1.hit, 0); // 12 Jan is not in the honest score
  assert.equal(r.scoresWithTraining.strict.v1.hit, 1);
  assert.equal(r.nights.find((n) => n.morning === '2025-12-14').observed, null);
  assert.equal(r.scores.frostSeen.v1.hit, 1); // 28 Dec: v1 HIGH, ice on the fields at 2.1 °C
  assert.equal(r.scores.frostSeen.baseline2m.miss, 1);
  assert.equal(r.scores.strict.v1.correct_all_clear, 0); // a floor is not in the main score...
  assert.equal(r.scoresWithFloors.strict.v1.correct_all_clear, 1); // ...only in the one with floors
});

test('the sourced season file: every row has a source and a valid use', () => {
  const rows = parseCsv(readFileSync(new URL('../data/replay-b/ground-truth.csv', import.meta.url), 'utf8'));
  assert.ok(rows.length >= 40);
  for (const row of rows) {
    assert.match(row.morning, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(['yes', 'train', 'no'].includes(row.use), row.morning);
    assert.ok(['reading', 'bound'].includes(row.kind), row.morning);
    assert.ok(row.source && row.checked, row.morning);
    if (row.kind === 'bound') assert.ok(Number(row.observed_low_c) >= 4, `${row.morning}: a bound below 4 °C says nothing`);
  }
});

test('grading joins reports by morning and leaves the rest unknown', () => {
  const r = runReplay(forecasts, [
    { morning: '2026-01-12', observed_low_c: '-0.4' },
    { morning: '2025-12-02', observed_low_c: '9.0' },
  ]);
  assert.equal(r.reported.mornings, 2);
  // 12 Jan 2026: 2 m low 2.0 °C, clear and calm: every rule alerts, and it froze.
  assert.equal(r.scores.strict.v1.hit, 1);
  assert.equal(r.scores.strict.baseline2m.hit, 1);
  // 2 Dec 2025: 10.6 °C, clear, breezy: nobody alerts, and it did not freeze.
  assert.equal(r.scores.strict.v1.correct_all_clear, 1);
  assert.equal(r.scores.strict.v1.unknown, 88);
});

test('parseCsv keeps quoted commas inside a field', () => {
  const rows = parseCsv('a,b\n1,"x, ""y"""\n');
  assert.deepEqual(rows, [{ a: '1', b: 'x, "y"' }]);
});

test('phone reports: labels only, Hindi answers accepted, words only with permission, phone numbers refused', async () => {
  const { reportsFromCsv } = await import('../src/lib/evidence.mjs');
  const rows = reportsFromCsv(
    'farmer,morning,answer,words,words_ok,asked_at\nFarmer 1,2026-12-17,नहीं,कोहरा था,yes,2026-12-20T10:05+05:30\nFarmer 2,2026-12-18,हाँ,private,no,\n',
  );
  assert.deepEqual(rows[0], { farmer: 'Farmer 1', morning: '2026-12-17', answer: 'no', amount: null, words: 'कोहरा था', wordsOk: true, askedAt: '2026-12-20T10:05+05:30' });
  assert.equal(rows[1].answer, 'yes');
  assert.equal(rows[1].words, null);
  assert.throws(() => reportsFromCsv('farmer,morning,answer,words,words_ok,asked_at\nFarmer 3,2026-12-17,yes,call 98290 12345,yes,\n'), /phone number/);
  assert.throws(() => reportsFromCsv('farmer,morning,answer,words,words_ok,asked_at\nFarmer 3,17 Dec,yes,,,\n'), /YYYY-MM-DD/);
});

test('phone reports: the amount of frost is a fixed label and goes only with a yes', async () => {
  const { reportsFromCsv } = await import('../src/lib/evidence.mjs');
  const head = 'farmer,morning,answer,amount,words,words_ok,asked_at\n';
  const [a, b] = reportsFromCsv(`${head}Farmer 1,2026-12-18,yes,a lot,,no,2026-12-20\nFarmer 1,2026-12-17,no,,,no,2026-12-20\n`);
  assert.equal(a.amount, 'a lot');
  assert.equal(b.amount, null);
  assert.throws(() => reportsFromCsv(`${head}Farmer 1,2026-12-18,no,a lot,,no,\n`), /only with a "yes"/);
  assert.throws(() => reportsFromCsv(`${head}Farmer 1,2026-12-18,yes,he said it was bad,,no,\n`), /amount must be/);
});
