// The frost rule. Code decides frost risk; no AI is involved.
//
// Weather models forecast air temperature at 2 m over a ~10 km grid cell. On a
// clear, calm night the leaf in a field gets much colder than that number, so
// the rule subtracts a "gap" that depends on the sky, and calls the result the
// leaf temperature. Cloud is the lid that stops the field radiating heat away,
// so a clear sky widens the gap more than calm air does.
//
// v1 was frozen on 16 Dec 2026 after v0 missed the -0.4 °C frost of 15 Dec at
// Fatehpur. v0 is kept so every replay can show both. See docs/research.md.

export const RULE_VERSION = 'v1';

export const GAPS = Object.freeze({
  v0: Object.freeze({ clearCalm: 5, clearOnly: 3, calmOnly: 3, neither: 1 }),
  v1: Object.freeze({ clearCalm: 8, clearOnly: 6.5, calmOnly: 3, neither: 1 }),
});

export const CLEAR_MAX_CLOUD_PCT = 20;
export const CALM_MAX_WIND_KMH = 10;
export const HIGH_MAX_LEAF_C = 0;
export const MEDIUM_MAX_LEAF_C = 2;
/** The plain reading Pala is compared with: "the 2 m forecast low is 2 °C or less". */
export const BASELINE_MAX_LOW2M_C = 2;

/** At least this many hourly points must fall inside the 18:00-08:00 window. */
export const MIN_HOURS = 10;

const EPS = 1e-9;

/**
 * Summarise the hourly forecast over a night window.
 * @param {{t:number,temp:number,cloud:number,windKmh:number,dewPoint?:number,soil0?:number}[]} hourly
 * @param {{start:number,end:number}} window UTC ms, both ends included
 */
export function summariseNight(hourly, window) {
  const pts = hourly
    .filter((h) => h.t >= window.start && h.t <= window.end)
    .filter((h) => isNum(h.temp) && isNum(h.cloud) && isNum(h.windKmh));
  if (pts.length < MIN_HOURS) {
    throw new Error(`incomplete forecast: ${pts.length} usable hours in the night window, need ${MIN_HOURS}`);
  }
  let low = pts[0];
  for (const p of pts) if (p.temp < low.temp) low = p;
  const dew = pts.map((p) => p.dewPoint).filter(isNum);
  const soil = pts.map((p) => p.soil0).filter(isNum);
  return {
    low2m: round1(low.temp),
    lowAt: new Date(low.t).toISOString(),
    meanCloud: round1(mean(pts.map((p) => p.cloud))),
    meanWindKmh: round1(mean(pts.map((p) => p.windKmh))),
    minDewPoint: dew.length ? round1(Math.min(...dew)) : null,
    minSoil0: soil.length ? round1(Math.min(...soil)) : null,
    hours: pts.length,
  };
}

export function classifySky({ meanCloud, meanWindKmh }) {
  return {
    clear: meanCloud <= CLEAR_MAX_CLOUD_PCT + EPS,
    calm: meanWindKmh <= CALM_MAX_WIND_KMH + EPS,
  };
}

export function gapFor({ clear, calm }, version = RULE_VERSION) {
  const g = GAPS[version];
  if (!g) throw new Error(`unknown rule version ${version}`);
  if (clear && calm) return g.clearCalm;
  if (clear) return g.clearOnly;
  if (calm) return g.calmOnly;
  return g.neither;
}

export function levelFor(leaf) {
  if (leaf <= HIGH_MAX_LEAF_C + EPS) return 'HIGH';
  if (leaf <= MEDIUM_MAX_LEAF_C + EPS) return 'MEDIUM';
  return 'LOW';
}

/** Assess one night summary with one rule version. */
export function assess(summary, version = RULE_VERSION) {
  const sky = classifySky(summary);
  const gap = gapFor(sky, version);
  const leaf = summary.low2m - gap;
  return { version, level: levelFor(leaf), leaf: round1(leaf), gap, ...sky };
}

/** What the plain 2 m reading would say on the same night. */
export function baseline(summary) {
  return { flagged: summary.low2m <= BASELINE_MAX_LOW2M_C + EPS };
}

export function isAlert(level) {
  return level === 'HIGH' || level === 'MEDIUM';
}

function mean(xs) {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}
function round1(x) {
  return Math.round(x * 10) / 10;
}
function isNum(x) {
  return typeof x === 'number' && Number.isFinite(x);
}
