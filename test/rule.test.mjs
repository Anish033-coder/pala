import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assess, baseline, summariseNight, classifySky, levelFor, isAlert } from '../src/lib/rule.mjs';
import { nightWindow } from '../src/lib/time.mjs';

// Night summaries at the Fatehpur cell (28.01 N, 74.97 E) and the reported
// lows, from docs/research.md. `observed` is the IMD/ARS minimum; null = not known yet.
const NIGHTS = [
  { morning: '2023-01-13', low2m: 10.3, meanCloud: 22.6, meanWindKmh: 9.7, observed: 7.5, v0: 'LOW', v1: 'LOW' },
  { morning: '2023-01-14', low2m: 7.4, meanCloud: 2.8, meanWindKmh: 12.6, observed: -3.5, v0: 'LOW', v1: 'MEDIUM' },
  { morning: '2023-01-15', low2m: 4.5, meanCloud: 1.2, meanWindKmh: 11.0, observed: -4.7, v0: 'MEDIUM', v1: 'HIGH' },
  { morning: '2023-01-16', low2m: 1.9, meanCloud: 10.4, meanWindKmh: 6.0, observed: -3.5, v0: 'HIGH', v1: 'HIGH' },
  { morning: '2023-01-17', low2m: 4.8, meanCloud: 0.0, meanWindKmh: 7.7, observed: -4.5, v0: 'HIGH', v1: 'HIGH' },
  { morning: '2023-01-18', low2m: 5.2, meanCloud: 0.0, meanWindKmh: 7.9, observed: -2.2, v0: 'MEDIUM', v1: 'HIGH' },
  { morning: '2026-01-10', low2m: 5.3, meanCloud: 0.0, meanWindKmh: 5.0, observed: -3.4, v0: 'MEDIUM', v1: 'HIGH' },
  { morning: '2026-01-11', low2m: 3.4, meanCloud: 0.0, meanWindKmh: 5.0, observed: -2.0, v0: 'HIGH', v1: 'HIGH' },
  { morning: '2026-01-12', low2m: 2.1, meanCloud: 0.0, meanWindKmh: 5.0, observed: -0.4, v0: 'HIGH', v1: 'HIGH' },
  { morning: '2026-12-15', low2m: 7.7, meanCloud: 0.0, meanWindKmh: 8.3, observed: -0.4, v0: 'LOW', v1: 'HIGH' },
  { morning: '2026-12-16', low2m: 7.7, meanCloud: 0.0, meanWindKmh: 7.9, observed: 2.2, v0: 'LOW', v1: 'HIGH' },
  // Written down on 16 Dec, before the readings existed (MET Norway, issued 16 Dec 11:20 UTC).
  { morning: '2026-12-17', low2m: 8.5, meanCloud: 0.0, meanWindKmh: 7.0, observed: null, v0: 'LOW', v1: 'MEDIUM' },
  { morning: '2026-12-18', low2m: 8.3, meanCloud: 8.0, meanWindKmh: 5.0, observed: null, v0: 'LOW', v1: 'MEDIUM' },
];

for (const n of NIGHTS) {
  test(`${n.morning}: v0 ${n.v0}, v1 ${n.v1}`, () => {
    assert.equal(assess(n, 'v0').level, n.v0);
    assert.equal(assess(n, 'v1').level, n.v1);
  });
}

test('on the nine frost mornings with a forecast, v1 flags 9, v0 flags 7 and the 2 m reading flags 1', () => {
  const frost = NIGHTS.filter((n) => n.observed !== null && n.observed <= 0);
  assert.equal(frost.length, 9);
  const count = (f) => frost.filter(f).length;
  assert.equal(count((n) => isAlert(assess(n, 'v1').level)), 9);
  assert.equal(count((n) => isAlert(assess(n, 'v0').level)), 7);
  assert.equal(count((n) => baseline(n).flagged), 1);
});

test('both rules stay quiet on 13 Jan 2023, a cloudy night that did not freeze', () => {
  const n = NIGHTS[0];
  assert.equal(isAlert(assess(n, 'v0').level), false);
  assert.equal(isAlert(assess(n, 'v1').level), false);
});

test('v1 gaps: 8 clear+calm, 6.5 clear only, 3 calm only, 1 neither', () => {
  const at = (meanCloud, meanWindKmh) => assess({ low2m: 10, meanCloud, meanWindKmh }, 'v1').gap;
  assert.equal(at(0, 5), 8);
  assert.equal(at(0, 15), 6.5);
  assert.equal(at(80, 5), 3);
  assert.equal(at(80, 15), 1);
});

test('thresholds are inclusive: cloud 20 % is clear, wind 10 km/h is calm, leaf 0 is HIGH, leaf 2 is MEDIUM', () => {
  assert.deepEqual(classifySky({ meanCloud: 20, meanWindKmh: 10 }), { clear: true, calm: true });
  assert.deepEqual(classifySky({ meanCloud: 20.1, meanWindKmh: 10.1 }), { clear: false, calm: false });
  assert.equal(levelFor(0), 'HIGH');
  assert.equal(levelFor(2), 'MEDIUM');
  assert.equal(levelFor(2.05), 'LOW');
  assert.equal(assess({ low2m: 10, meanCloud: 0, meanWindKmh: 0 }, 'v1').level, 'MEDIUM');
  assert.equal(assess({ low2m: 8, meanCloud: 0, meanWindKmh: 0 }, 'v1').level, 'HIGH');
});

test('summariseNight uses only 18:00-08:00 IST and reports min and means', () => {
  const w = nightWindow('2026-12-17'); // 12:30Z on the 17th to 02:30Z on the 18th
  const hour = 3600 * 1000;
  const hourly = [];
  // Forecast APIs give on-the-hour UTC stamps, so 13:00Z to 02:00Z fall inside: 14 hours.
  for (let t = Date.UTC(2026, 11, 17, 10); t <= Date.UTC(2026, 11, 18, 5); t += hour) {
    const inside = t >= w.start && t <= w.end;
    hourly.push({ t, temp: inside ? 10 : -50, cloud: inside ? 10 : 100, windKmh: inside ? 4 : 99 });
  }
  // The coldest point inside the window.
  const mid = hourly.find((h) => h.t >= w.start + 6 * hour);
  mid.temp = 3.2;
  const s = summariseNight(hourly, w);
  assert.equal(s.low2m, 3.2);
  assert.equal(s.lowAt, new Date(mid.t).toISOString());
  assert.equal(s.meanCloud, 10);
  assert.equal(s.meanWindKmh, 4);
  assert.equal(s.hours, 14);
});

test('summariseNight refuses a forecast with a hole in the night', () => {
  const w = nightWindow('2026-12-17');
  const hourly = [{ t: w.start, temp: 5, cloud: 0, windKmh: 3 }];
  assert.throws(() => summariseNight(hourly, w), /incomplete forecast/);
});
