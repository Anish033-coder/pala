import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchForecast,
  parseOpenMeteo,
  parseMetNorway,
  openMeteoUrl,
  metNorwayUrl,
  openMeteoPreviousDayUrl,
  cellKey,
  USER_AGENT,
} from '../src/lib/forecast.mjs';

const OPEN_METEO = {
  hourly: {
    time: ['2026-12-17T12:00', '2026-12-17T13:00'],
    temperature_2m: [12.1, 11.4],
    cloud_cover: [0, 5],
    wind_speed_10m: [6.5, 5.9],
    dew_point_2m: [1.2, 1.0],
    soil_temperature_0cm: [9.8, 8.7],
  },
};

const MET_NORWAY = {
  properties: {
    timeseries: [
      { time: '2026-12-17T12:00:00Z', data: { instant: { details: { air_temperature: 17.7, cloud_area_fraction: 11.7, wind_speed: 1.9 } } } },
      { time: '2026-12-17T13:00:00Z', data: { instant: { details: { air_temperature: 15.9, cloud_area_fraction: 26.6, wind_speed: 2.3 } } } },
    ],
  },
};

test('parseOpenMeteo reads GMT times as UTC', () => {
  const h = parseOpenMeteo(OPEN_METEO);
  assert.equal(h.length, 2);
  assert.equal(h[0].t, Date.UTC(2026, 11, 17, 12));
  assert.deepEqual(
    { temp: h[1].temp, cloud: h[1].cloud, windKmh: h[1].windKmh, dewPoint: h[1].dewPoint, soil0: h[1].soil0 },
    { temp: 11.4, cloud: 5, windKmh: 5.9, dewPoint: 1.0, soil0: 8.7 },
  );
});

test('parseOpenMeteo accepts _previous_day1 variables (Replay B)', () => {
  const h = parseOpenMeteo({
    hourly: {
      time: ['2026-01-11T00:00'],
      temperature_2m_previous_day1: [3.4],
      cloud_cover_previous_day1: [0],
      wind_speed_10m_previous_day1: [4.1],
    },
  });
  assert.equal(h[0].temp, 3.4);
  assert.equal(h[0].windKmh, 4.1);
});

test('parseMetNorway converts wind from m/s to km/h', () => {
  const h = parseMetNorway(MET_NORWAY);
  assert.equal(h[0].t, Date.UTC(2026, 11, 17, 12));
  assert.equal(h[0].windKmh, 6.8);
  assert.equal(h[1].cloud, 26.6);
});

test('URLs pin coordinates to two decimals and ask Open-Meteo for GMT and km/h', () => {
  const u = new URL(openMeteoUrl({ lat: 28.0123, lon: 74.9678 }));
  assert.equal(u.searchParams.get('latitude'), '28.01');
  assert.equal(u.searchParams.get('longitude'), '74.97');
  assert.equal(u.searchParams.get('timezone'), 'GMT');
  assert.equal(u.searchParams.get('wind_speed_unit'), 'kmh');
  assert.match(metNorwayUrl({ lat: 28.01, lon: 74.97, altitude: 331 }), /altitude=331/);
  assert.match(openMeteoPreviousDayUrl({ lat: 28.01, lon: 74.97, startDate: '2025-12-01', endDate: '2026-02-28' }), /temperature_2m_previous_day1/);
  assert.equal(cellKey(28.0123, 74.9678), '28.01,74.97');
});

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    const host = new URL(url).host;
    const r = routes[host];
    if (!r) throw new Error(`unexpected host ${host}`);
    if (r instanceof Error) throw r;
    return { ok: r.status === 200, status: r.status, text: async () => JSON.stringify(r.body) };
  };
  return { impl, calls };
}

test('fetchForecast uses Open-Meteo when it answers', async () => {
  const { impl, calls } = fakeFetch({ 'api.open-meteo.com': { status: 200, body: OPEN_METEO } });
  const f = await fetchForecast({ lat: 28.01, lon: 74.97, fetchImpl: impl });
  assert.equal(f.source, 'open-meteo');
  assert.equal(f.hourly.length, 2);
  assert.equal(JSON.parse(f.raw).hourly.time.length, 2);
  assert.equal(calls.length, 1);
});

test('fetchForecast falls back to MET Norway with an identifying User-Agent', async () => {
  const { impl, calls } = fakeFetch({
    'api.open-meteo.com': { status: 429, body: { reason: 'Daily API request limit exceeded' } },
    'api.met.no': { status: 200, body: MET_NORWAY },
  });
  const f = await fetchForecast({ lat: 28.01, lon: 74.97, altitude: 331, fetchImpl: impl });
  assert.equal(f.source, 'met-norway');
  assert.equal(calls[1].init.headers['User-Agent'], USER_AGENT);
});

test('fetchForecast reports both failures when neither source answers', async () => {
  const { impl } = fakeFetch({ 'api.open-meteo.com': new Error('timeout'), 'api.met.no': { status: 503, body: {} } });
  await assert.rejects(fetchForecast({ lat: 28.01, lon: 74.97, fetchImpl: impl }), /open-meteo: timeout; met-norway: HTTP 503/);
});
