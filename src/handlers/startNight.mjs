// 16:00 IST, from EventBridge Scheduler: fetch tonight's forecast once per
// grid cell, save the raw response to S3 before anything is decided, and start
// one Step Functions execution per farmer, named <farmerId>-<date>. A name can
// be used only once, so a retried trigger can never send a farmer two alerts.
//
// Other inputs (run by hand with `aws lambda invoke`, see the README):
//   { "mode": "prefetch" }                              15:00: fetch and cache only
//   { "mode": "test", "minutesToMorning": 5 }           alert now, morning question 5 minutes later
//   { "mode": "replay", "replayDate": "2023-01-14" }    a past night from the archive, labelled REPLAY
//   { ..., "farmerIds": ["f1a2b3c4"] }                  only these farmers

import { makeDeps, logger } from '../lib/deps.mjs';
import { fetchForecast, fetchHistorical, cellKey } from '../lib/forecast.mjs';
import { summariseNight } from '../lib/rule.mjs';
import { istDate, addDays, nightWindow, liveSchedule, testSchedule } from '../lib/time.mjs';

export const handler = async (event, context) => {
  logger.addContext(context);
  return startNight(event ?? {}, await makeDeps({ messenger: false }));
};

export async function startNight(event, deps, { fetchImpl = fetch } = {}) {
  const now = deps.now();
  const mode = event.mode ?? 'live';
  if (!['live', 'test', 'replay', 'prefetch'].includes(mode)) throw new Error(`unknown mode ${mode}`);
  if (mode === 'replay' && !/^\d{4}-\d{2}-\d{2}$/.test(event.replayDate ?? '')) throw new Error('replay needs replayDate (YYYY-MM-DD)');
  const date = mode === 'replay' ? event.replayDate : istDate(now);

  let farmers = await deps.store.listActiveFarmers();
  if (Array.isArray(event.farmerIds)) farmers = farmers.filter((f) => event.farmerIds.includes(f.id));

  // One forecast per grid cell, fetched at the cell's rounded point (about 1 km), so every
  // farmer in a cell gets the same forecast and no exact field location leaves AWS.
  const cells = new Map();
  for (const f of farmers) {
    const key = cellKey(f.lat, f.lon);
    const [lat, lon] = key.split(',').map(Number);
    if (!cells.has(key)) cells.set(key, { lat, lon, farmers: [] });
    cells.get(key).farmers.push(f);
  }

  const result = { date, mode, started: [], skipped: [], errors: [] };
  const stamp = new Date(now).toISOString().replace(/[-:]/g, '').slice(0, 15); // 20261217T103000

  for (const [key, cell] of cells) {
    let forecast;
    try {
      forecast = await getForecast({ deps, mode, date, cell, key, stamp, fetchImpl });
    } catch (err) {
      deps.logger.error('no forecast for cell', { cell: key, error: err.message });
      result.errors.push({ cell: key, error: err.message });
      continue;
    }
    if (mode === 'prefetch') continue;

    for (const f of cell.farmers) {
      const runId = stamp.slice(9, 15);
      const name = mode === 'live' ? `${f.id}-${date}` : `${f.id}-${date}-${mode}-${runId}`;
      const nightKey = mode === 'live' ? `NIGHT#${date}` : `RUN#${mode}#${date}#${runId}`;
      const schedule = mode === 'live' ? liveSchedule(date) : testSchedule(now, Number(event.minutesToMorning ?? 5));
      const input = { farmerId: f.id, date, mode, nightKey, ...schedule, forecast };
      try {
        await deps.sfn.startExecution(name, input);
        result.started.push(name);
      } catch (err) {
        if (err.name === 'ExecutionAlreadyExists') result.skipped.push(name);
        else {
          deps.logger.error('could not start night', { farmerId: f.id, error: err.message });
          result.errors.push({ farmerId: f.id, error: err.message });
        }
      }
    }
  }
  deps.logger.info('start night done', { ...result, started: result.started.length, skipped: result.skipped.length });
  return result;
}

/**
 * Fetch (live/test/prefetch: Open-Meteo, then MET Norway; replay: the archive),
 * store the raw response, and summarise the night. If both live sources fail,
 * fall back to the forecast cached earlier today (marked stale).
 */
async function getForecast({ deps, mode, date, cell, key, stamp, fetchImpl }) {
  const window = nightWindow(date);
  const latestKey = `forecasts/${date}/${key}/latest.json`;
  let f;
  try {
    f =
      mode === 'replay'
        ? await fetchHistorical({ lat: cell.lat, lon: cell.lon, date, nextDate: addDays(date, 1), fetchImpl })
        : await fetchForecast({ lat: cell.lat, lon: cell.lon, fetchImpl });
  } catch (err) {
    if (mode === 'replay') throw err;
    const cached = await deps.blobs.getText(latestKey);
    if (!cached) throw err;
    deps.logger.warn('using cached forecast', { cell: key, error: err.message });
    return { ...JSON.parse(cached), stale: true };
  }
  const prefix = mode === 'replay' ? 'replays' : 'forecasts';
  const s3Key = `${prefix}/${date}/${key}/${f.source}-${stamp}.json`;
  // The raw response is stored before anything is decided: it proves what Pala knew at 4 PM.
  await deps.blobs.put(s3Key, f.raw);
  const forecast = {
    source: f.source,
    s3Key,
    fetchedAt: f.fetchedAt,
    stale: false,
    summary: summariseNight(f.hourly, window),
  };
  if (mode !== 'replay') await deps.blobs.put(latestKey, JSON.stringify(forecast));
  return forecast;
}
