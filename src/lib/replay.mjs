// Replay B: run the frozen rules over a past season of day-ahead forecasts and
// grade them against reported minimum temperatures.
//
// A screen (thermometer) minimum is not a leaf, so two readings of the truth are reported:
//   strict:       frost if the reported low is <= 0 °C, no frost if >= 4 °C, else unknown
//   groundFrost:  frost if <= 2 °C (grass runs 2-4 °C below the screen on clear nights),
//                 no frost if >= 4 °C, else unknown
// Nights with no reliable report stay unknown and are left out, never guessed.

import { assess, baseline, isAlert } from './rule.mjs';
import { tally } from './grade.mjs';

export const TRUTH = Object.freeze({
  strict: { frostMax: 0, clearMin: 4 },
  groundFrost: { frostMax: 2, clearMin: 4 },
});

/** A small CSV reader: header row, comma separated, double quotes around fields that contain commas. */
export function parseCsv(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim() && !l.startsWith('#'));
  const split = (line) => {
    const out = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quoted) {
        if (c === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (c === '"') quoted = false;
        else cur += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') {
        out.push(cur);
        cur = '';
      } else cur += c;
    }
    out.push(cur);
    return out;
  };
  const [head, ...rows] = lines.map(split);
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

export function truthOf(observed, def) {
  if (observed === null || observed === undefined || Number.isNaN(observed)) return null;
  if (observed <= def.frostMax) return 'yes';
  if (observed >= def.clearMin) return 'no';
  return null;
}

/**
 * @param {{morning:string, low2m:number, meanCloud:number, meanWindKmh:number}[]} forecasts
 * @param {{morning:string, observed_low_c:string}[]} reports one row per morning (the first wins)
 */
export function runReplay(forecasts, reports) {
  const observed = new Map();
  for (const r of reports) if (!observed.has(r.morning) && r.observed_low_c !== '') observed.set(r.morning, Number(r.observed_low_c));

  const nights = forecasts.map((f) => {
    const v1 = assess(f, 'v1');
    const v0 = assess(f, 'v0');
    const obs = observed.has(f.morning) ? observed.get(f.morning) : null;
    return {
      morning: f.morning,
      low2m: f.low2m,
      meanCloud: f.meanCloud,
      meanWindKmh: f.meanWindKmh,
      v1: v1.level,
      v1Leaf: v1.leaf,
      v0: v0.level,
      baseline2m: baseline(f).flagged,
      observed: obs,
    };
  });

  const alertCounts = {
    nights: nights.length,
    v1: nights.filter((n) => isAlert(n.v1)).length,
    v0: nights.filter((n) => isAlert(n.v0)).length,
    baseline2m: nights.filter((n) => n.baseline2m).length,
  };

  const scores = {};
  for (const [name, def] of Object.entries(TRUTH)) {
    const graded = nights.map((n) => ({ ...n, answer: truthOf(n.observed, def) }));
    scores[name] = {
      v1: tally(graded, (n) => isAlert(n.v1)),
      v0: tally(graded, (n) => isAlert(n.v0)),
      baseline2m: tally(graded, (n) => n.baseline2m),
    };
  }
  return { nights, alertCounts, scores, reported: observed.size };
}
