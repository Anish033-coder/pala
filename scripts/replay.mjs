#!/usr/bin/env node
// Replay B: grade rules v1 and v0 and the plain 2 m forecast over last winter (2 Dec 2025 - 1 Mar 2026)
// against reported lows at Fatehpur. The rules are frozen; this only measures them.
//   node scripts/replay.mjs            -> prints the result and writes data/replay-b/results.json
// To show it on the scoreboard (your AWS credentials):
//   aws s3 cp data/replay-b/results.json s3://<BucketName>/replays/replay-b.json

import { readFileSync, writeFileSync } from 'node:fs';
import { parseCsv, runReplay } from '../src/lib/replay.mjs';
import { isAlert } from '../src/lib/rule.mjs';

const dir = new URL('../data/replay-b/', import.meta.url);
const forecasts = parseCsv(readFileSync(new URL('forecasts.csv', dir), 'utf8')).map((r) => ({
  morning: r.morning,
  low2m: Number(r.low2m),
  meanCloud: Number(r.meanCloud),
  meanWindKmh: Number(r.meanWindKmh),
}));
const reports = parseCsv(readFileSync(new URL('ground-truth.csv', dir), 'utf8'));
const result = runReplay(forecasts, reports);

/** The best evidence for one morning: frost (reading <= 2 °C or ice seen), no frost (reading >= 4 °C),
 * no frost by an IMD floor only (weaker), between, or none. */
function evidence(n) {
  if (n.training) return 'setV1';
  if (n.frostSeen || n.truth.groundFrost === 'yes') return 'frost';
  if (n.truth.groundFrost === 'no') return 'noFrost';
  if (n.truthWithFloors.groundFrost === 'no') return 'floor';
  if (n.observed !== null && n.observedKind === 'reading') return 'between';
  return 'noReport';
}

/** What became of one rule's alerts. */
function alertFate(alerted) {
  const fate = { alerts: 0, frost: 0, noFrost: 0, floor: 0, between: 0, setV1: 0, noReport: 0 };
  for (const n of result.nights.filter(alerted)) {
    fate.alerts += 1;
    fate[evidence(n)] += 1;
  }
  return fate;
}

const fates = {
  v1: alertFate((n) => isAlert(n.v1)),
  v0: alertFate((n) => isAlert(n.v0)),
  baseline2m: alertFate((n) => n.baseline2m),
};
const g = result.scores.groundFrost;
const s = result.scores.strict;
const gf = result.scoresWithFloors.groundFrost;
const a = result.alertCounts;
const rep = result.reported;
const line = (t) => `${t.hit} caught, ${t.miss} missed, ${t.false_alarm} false alarms`;

const summary =
  `${a.nights} nights at the Fatehpur cell with day-ahead forecasts. Alerts: v1 ${a.v1}, v0 ${a.v0}, the 2 m forecast ${a.baseline2m}. ` +
  `${rep.readings} mornings have a sourced reading at Fatehpur; ${rep.training} more helped set v1 and are scored apart. ` +
  `Frost = reading <= 2 °C (${g.v1.hit + g.v1.miss} mornings), no frost = >= 4 °C (${g.v1.false_alarm + g.v1.correct_all_clear} mornings): ` +
  `v1 ${line(g.v1)}; v0 ${line(g.v0)}; 2 m forecast ${line(g.baseline2m)}. ` +
  `Strictly (frost = <= 0 °C, ${s.v1.hit + s.v1.miss} morning): v1 ${line(s.v1)}; v0 ${line(s.v0)}; 2 m ${line(s.baseline2m)}. ` +
  `Adding ${rep.floors} frost-free mornings from IMD's national floors (weaker evidence): v1 ${gf.v1.false_alarm} false alarms on ${gf.v1.false_alarm + gf.v1.correct_all_clear}, v0 ${gf.v0.false_alarm}.`;

const limitations = [
  `Few mornings: ${g.v1.hit + g.v1.miss} frost mornings (reading at or below 2 °C) and ${g.v1.false_alarm + g.v1.correct_all_clear} frost-free mornings (reading of 4 °C or more) outside the mornings used to set v1. Catching 3 of 3 is consistent with a true catch rate anywhere from about 30% to 100%.`,
  'A thermometer at 2 m is not a leaf. On clear, calm nights the ground can freeze while the station reads 4 °C, so some "false alarms" may have been real frost, and readings between 2 and 4 °C stay unknown.',
  'News covers Fatehpur mostly on cold days, so frost-free mornings with a reading are rare.',
  `IMD's daily and weekly bulletins give the lowest minimum over the plains of India. Fatehpur is not always in that list: its sub-zero readings of 11 and 12 Jan 2026 are missing from it. So these floors are weaker evidence, scored separately, and they cluster in February.`,
  `${a.nights - rep.readings - rep.training} of ${a.nights} nights have no reading at Fatehpur, including ${fates.v1.noReport + fates.v1.floor} of v1's ${fates.v1.alerts} alerts.`,
  "One place: the Fatehpur research station, a known cold spot, against a forecast grid cell about 10 km wide. A farmer's field may differ.",
  'Some reports disagree on which morning a reading belongs to; those mornings are noted and left out unless both readings say the same thing.',
  'Rule v1 was set on 16 Dec 2026 from nine frost mornings, three of them in this season (10-12 Jan 2026). Those three are scored apart.',
  'Several readings were read only in search results, not on the source page; the CSV says which.',
];

const out = {
  title: 'Replay B: last winter (2025-26) at Fatehpur',
  summary,
  generatedAt: new Date().toISOString(),
  rulesFrozen: { v0: 'before 15 Dec 2026', v1: '16 Dec 2026' },
  forecastSource: 'Open-Meteo Previous Runs API, _previous_day1 (what the model said 24 h earlier), grid 28.01406 N 74.96614 E, 327 m',
  truthDefinitions: {
    groundFrost: 'frost if the reported low is <= 2 °C, no frost if >= 4 °C, otherwise unknown',
    strict: 'frost if the reported low is <= 0 °C, no frost if >= 4 °C, otherwise unknown',
    frostSeen: 'frost if the source saw ice or frozen dew on the fields (counts catches and misses only)',
    floor: "IMD's lowest minimum over the plains of India that day (or week). It can only say 'no frost' (>= 4 °C) and is weaker evidence, because Fatehpur is not always in IMD's list; scored separately",
  },
  alertCounts: a,
  reported: rep,
  scores: result.scores,
  scoresWithFloors: result.scoresWithFloors,
  scoresWithTraining: result.scoresWithTraining,
  alertFates: fates,
  limitations,
  nights: result.nights,
};
writeFileSync(new URL('results.json', dir), `${JSON.stringify(out, null, 2)}\n`);
console.log(summary);
console.log('\nWhat became of each rule\'s alerts:');
for (const [k, f] of Object.entries(fates)) console.log(`  ${k.padEnd(10)} ${JSON.stringify(f)}`);
