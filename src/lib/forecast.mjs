// Forecast fetchers. Open-Meteo first (it has soil temperature and the
// archives the replays use), MET Norway as the live fallback. Both return the
// same normalised hourly series:
//   { t: UTC ms, temp: °C at 2 m, cloud: % total cloud, windKmh: 10 m wind km/h,
//     dewPoint?: °C, soil0?: °C at the surface }

export const USER_AGENT = 'pala-frost-alert/1.0 (+https://github.com/Anish033-coder/pala)';

const OPEN_METEO_VARS = 'temperature_2m,cloud_cover,wind_speed_10m,dew_point_2m,soil_temperature_0cm';

export function openMeteoUrl({ lat, lon, forecastDays = 3 }) {
  const q = new URLSearchParams({
    latitude: fix(lat),
    longitude: fix(lon),
    hourly: OPEN_METEO_VARS,
    wind_speed_unit: 'kmh',
    timezone: 'GMT',
    forecast_days: String(forecastDays),
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

/** Short-range archive for a past night (Replay A and replay mode). Labelled short-range wherever it is shown. */
export function openMeteoHistoricalUrl({ lat, lon, startDate, endDate }) {
  const q = new URLSearchParams({
    latitude: fix(lat),
    longitude: fix(lon),
    hourly: OPEN_METEO_VARS,
    wind_speed_unit: 'kmh',
    timezone: 'GMT',
    start_date: startDate,
    end_date: endDate,
  });
  return `https://historical-forecast-api.open-meteo.com/v1/forecast?${q}`;
}

/** What the model predicted 24 h before each hour (Replay B). */
export function openMeteoPreviousDayUrl({ lat, lon, startDate, endDate }) {
  const vars = ['temperature_2m', 'cloud_cover', 'wind_speed_10m'].map((v) => `${v}_previous_day1`).join(',');
  const q = new URLSearchParams({
    latitude: fix(lat),
    longitude: fix(lon),
    hourly: vars,
    wind_speed_unit: 'kmh',
    timezone: 'GMT',
    start_date: startDate,
    end_date: endDate,
  });
  return `https://previous-runs-api.open-meteo.com/v1/forecast?${q}`;
}

export function metNorwayUrl({ lat, lon, altitude }) {
  const q = new URLSearchParams({ lat: fix(lat), lon: fix(lon) });
  if (Number.isFinite(altitude)) q.set('altitude', String(Math.round(altitude)));
  return `https://api.met.no/weatherapi/locationforecast/2.0/compact?${q}`;
}

/** Parse an Open-Meteo hourly response (timezone=GMT). Accepts the `_previous_day1` variables too. */
export function parseOpenMeteo(json) {
  const h = json?.hourly;
  if (!h || !Array.isArray(h.time)) throw new Error('Open-Meteo: no hourly block');
  const pick = (name) => h[name] ?? h[`${name}_previous_day1`] ?? [];
  const temp = pick('temperature_2m');
  const cloud = pick('cloud_cover');
  const wind = pick('wind_speed_10m');
  const dew = pick('dew_point_2m');
  const soil = pick('soil_temperature_0cm');
  return h.time.map((time, i) => ({
    t: Date.parse(`${time}Z`),
    temp: temp[i],
    cloud: cloud[i],
    windKmh: wind[i],
    dewPoint: dew[i] ?? undefined,
    soil0: soil[i] ?? undefined,
  }));
}

/** Parse a MET Norway Locationforecast compact response (times in UTC, wind in m/s). */
export function parseMetNorway(json) {
  const series = json?.properties?.timeseries;
  if (!Array.isArray(series)) throw new Error('MET Norway: no timeseries');
  return series.map((s) => {
    const d = s?.data?.instant?.details ?? {};
    return {
      t: Date.parse(s.time),
      temp: d.air_temperature,
      cloud: d.cloud_area_fraction,
      windKmh: typeof d.wind_speed === 'number' ? Math.round(d.wind_speed * 3.6 * 10) / 10 : undefined,
    };
  });
}

/**
 * Fetch tonight's forecast for a point, Open-Meteo first, MET Norway second.
 * Returns the raw text too, so the caller can store exactly what Pala saw.
 */
export async function fetchForecast({ lat, lon, altitude, fetchImpl = fetch, timeoutMs = 8000 }) {
  const errors = [];
  const sources = [
    { source: 'open-meteo', url: openMeteoUrl({ lat, lon }), parse: parseOpenMeteo, headers: {} },
    {
      source: 'met-norway',
      url: metNorwayUrl({ lat, lon, altitude }),
      parse: parseMetNorway,
      headers: { 'User-Agent': USER_AGENT },
    },
  ];
  for (const s of sources) {
    try {
      const res = await fetchImpl(s.url, {
        headers: { Accept: 'application/json', ...s.headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const raw = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${raw.slice(0, 200)}`);
      const hourly = s.parse(JSON.parse(raw));
      return { source: s.source, url: s.url, fetchedAt: new Date().toISOString(), raw, hourly };
    } catch (err) {
      errors.push(`${s.source}: ${err.message}`);
    }
  }
  throw new Error(`no forecast available (${errors.join('; ')})`);
}

/** Fetch an archived night for replay mode from Open-Meteo's short-range archive. */
export async function fetchHistorical({ lat, lon, date, nextDate, fetchImpl = fetch, timeoutMs = 10000 }) {
  const url = openMeteoHistoricalUrl({ lat, lon, startDate: date, endDate: nextDate });
  const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  const raw = await res.text();
  if (!res.ok) throw new Error(`Open-Meteo archive HTTP ${res.status}: ${raw.slice(0, 200)}`);
  return { source: 'open-meteo-archive', url, fetchedAt: new Date().toISOString(), raw, hourly: parseOpenMeteo(JSON.parse(raw)) };
}

/** Grid cells are keyed at two decimals (~1 km), so farmers in one cell share one fetch. */
export function cellKey(lat, lon) {
  return `${fix(lat)},${fix(lon)}`;
}

function fix(x) {
  if (!Number.isFinite(x)) throw new Error(`bad coordinate ${x}`);
  return x.toFixed(2);
}
