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

test('grading joins reports by morning and leaves the rest unknown', () => {
  const r = runReplay(forecasts, [
    { morning: '2026-01-12', observed_low_c: '-0.4' },
    { morning: '2025-12-02', observed_low_c: '9.0' },
  ]);
  assert.equal(r.reported, 2);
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
