// Replay B: run the frozen rules over a past season of day-ahead forecasts and
// grade them against reported minimum temperatures.
//
// A screen (thermometer) minimum is not a leaf, so three readings of the truth are reported:
//   strict:       frost if the reported low is <= 0 °C, no frost if >= 4 °C, else unknown
//   groundFrost:  frost if <= 2 °C (grass runs 2-4 °C below the screen on clear nights),
//                 no frost if >= 4 °C, else unknown
//   frostSeen:    frost if the source saw ice or frozen dew on the fields; silence proves nothing,
//                 so this one can only count hits and misses
// A report is a reading at Fatehpur, or a floor: IMD's lowest minimum over the plains of India that
// day (or week). A floor can only say "no frost", and it is weaker evidence: Fatehpur is not always in
// IMD's national list (its sub-zero readings of 11-12 Jan 2026 are missing from it). So the main score
// uses readings only, and floors are added in a separate score. Mornings used to set v1 are scored
// apart. Nights with no reliable report stay unknown, never guessed.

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

export function truthOf(observed, def, kind = 'reading') {
  if (observed === null || observed === undefined || Number.isNaN(observed)) return null;
  if (kind === 'bound') return observed >= def.clearMin ? 'no' : null;
  if (observed <= def.frostMax) return 'yes';
  if (observed >= def.clearMin) return 'no';
  return null;
}

/** The truth for one night under a named definition: from readings only, or with IMD floors too. */
export function truthFor(n, name, { withFloors = false } = {}) {
  if (name === 'frostSeen') return n.frostSeen ? 'yes' : null;
  if (n.observedKind === 'bound' && !withFloors) return null;
  return truthOf(n.observed, TRUTH[name], n.observedKind);
}

export const DEFINITIONS = Object.freeze(['strict', 'groundFrost', 'frostSeen']);

/**
 * @param {{morning:string, low2m:number, meanCloud:number, meanWindKmh:number}[]} forecasts
 * @param {{morning:string, observed_low_c:string, kind?:string, use?:string, frost_seen?:string}[]} reports
 *   one row per morning (the first usable one wins); use = yes | train | no
 */
export function runReplay(forecasts, reports) {
  const report = new Map();
  for (const r of reports) {
    const use = r.use || 'yes';
    if (use === 'no' || r.observed_low_c === '' || r.observed_low_c === undefined || report.has(r.morning)) continue;
    report.set(r.morning, {
      value: Number(r.observed_low_c),
      kind: r.kind || 'reading',
      training: use === 'train',
      frostSeen: r.frost_seen === 'yes',
    });
  }

  const nights = forecasts.map((f) => {
    const v1 = assess(f, 'v1');
    const v0 = assess(f, 'v0');
    const rep = report.get(f.morning);
    const n = {
      morning: f.morning,
      low2m: f.low2m,
      meanCloud: f.meanCloud,
      meanWindKmh: f.meanWindKmh,
      v1: v1.level,
      v1Leaf: v1.leaf,
      v0: v0.level,
      baseline2m: baseline(f).flagged,
      observed: rep ? rep.value : null,
      observedKind: rep ? rep.kind : null,
      training: rep ? rep.training : false,
      frostSeen: rep ? rep.frostSeen : false,
    };
    n.truth = Object.fromEntries(DEFINITIONS.map((d) => [d, truthFor(n, d)]));
    n.truthWithFloors = Object.fromEntries(DEFINITIONS.map((d) => [d, truthFor(n, d, { withFloors: true })]));
    return n;
  });

  const alertCounts = {
    nights: nights.length,
    v1: nights.filter((n) => isAlert(n.v1)).length,
    v0: nights.filter((n) => isAlert(n.v0)).length,
    baseline2m: nights.filter((n) => n.baseline2m).length,
  };

  const score = (set, key = 'truth') =>
    Object.fromEntries(
      DEFINITIONS.map((d) => {
        const graded = set.map((n) => ({ ...n, answer: n[key][d] }));
        return [d, { v1: tally(graded, (n) => isAlert(n.v1)), v0: tally(graded, (n) => isAlert(n.v0)), baseline2m: tally(graded, (n) => n.baseline2m) }];
      }),
    );

  const reported = {
    mornings: [...report.values()].filter((r) => !r.training).length,
    readings: [...report.values()].filter((r) => !r.training && r.kind === 'reading').length,
    floors: [...report.values()].filter((r) => !r.training && r.kind === 'bound').length,
    frostSeen: [...report.values()].filter((r) => !r.training && r.frostSeen).length,
    training: [...report.values()].filter((r) => r.training).length,
  };
  const honest = nights.filter((n) => !n.training);
  return {
    nights,
    alertCounts,
    scores: score(honest),
    scoresWithFloors: score(honest, 'truthWithFloors'),
    scoresWithTraining: score(nights),
    reported,
  };
}
