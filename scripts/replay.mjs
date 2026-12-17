#!/usr/bin/env node
// Replay B: grade rules v1 and v0 and the plain 2 m reading over Dec 2025 - Feb 2026.
//   node scripts/replay.mjs            -> prints the result and writes data/replay-b/results.json
// To show it on the scoreboard (your AWS credentials):
//   aws s3 cp data/replay-b/results.json s3://<BucketName>/replays/replay-b.json

import { readFileSync, writeFileSync } from 'node:fs';
import { parseCsv, runReplay } from '../src/lib/replay.mjs';

const dir = new URL('../data/replay-b/', import.meta.url);
const forecasts = parseCsv(readFileSync(new URL('forecasts.csv', dir), 'utf8')).map((r) => ({
  morning: r.morning,
  low2m: Number(r.low2m),
  meanCloud: Number(r.meanCloud),
  meanWindKmh: Number(r.meanWindKmh),
}));
const reports = parseCsv(readFileSync(new URL('ground-truth.csv', dir), 'utf8'));
const result = runReplay(forecasts, reports);

const a = result.alertCounts;
const s = result.scores.strict;
const summary =
  `${a.nights} nights at the Fatehpur cell with day-ahead forecasts. Alerts: v1 ${a.v1}, v0 ${a.v0}, “2 m low ≤ 2 °C” ${a.baseline2m}. ` +
  `${result.reported} mornings have a reported low; graded strictly (frost = reported low ≤ 0 °C, clear = ≥ 4 °C): ` +
  `v1 ${s.v1.hit} hits / ${s.v1.miss} misses / ${s.v1.false_alarm} false alarms, ` +
  `v0 ${s.v0.hit} / ${s.v0.miss} / ${s.v0.false_alarm}, 2 m reading ${s.baseline2m.hit} / ${s.baseline2m.miss} / ${s.baseline2m.false_alarm}.`;

const out = {
  title: 'Replay B: winter 2025–26 at Fatehpur',
  summary,
  generatedAt: new Date().toISOString(),
  forecastSource: 'Open-Meteo Previous Runs API, _previous_day1 (what the model said 24 h earlier), grid 28.01406 N 74.96614 E, 327 m',
  truthDefinitions: {
    strict: 'frost if the reported low is <= 0 °C, no frost if >= 4 °C, otherwise unknown',
    groundFrost: 'frost if <= 2 °C, no frost if >= 4 °C, otherwise unknown',
  },
  ...result,
  scores: result.scores.strict,
  scoresGroundFrost: result.scores.groundFrost,
};
writeFileSync(new URL('results.json', dir), `${JSON.stringify(out, null, 2)}\n`);
console.log(summary);
