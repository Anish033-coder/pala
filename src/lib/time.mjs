// India Standard Time is UTC+05:30 all year (no daylight saving).
// Schedules run in IST; everything stored is UTC.

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The IST calendar date (YYYY-MM-DD) at a given instant. */
export function istDate(ms = Date.now()) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The UTC instant (ms) of hh:mm IST on an IST calendar date. */
export function istInstant(date, hh, mm = 0) {
  const [y, m, d] = parseDate(date);
  return Date.UTC(y, m - 1, d, hh, mm) - IST_OFFSET_MS;
}

export function addDays(date, n) {
  const [y, m, d] = parseDate(date);
  return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Tonight's frost window for a night that starts on `date`: 18:00 IST to 08:00 IST next day. */
export function nightWindow(date) {
  return { start: istInstant(date, 18), end: istInstant(addDays(date, 1), 8) };
}

/** When the alert and the morning question go out for a night starting on `date`. */
export function liveSchedule(date) {
  return {
    notifyAt: new Date(istInstant(date, 17)).toISOString(),
    morningAt: new Date(istInstant(addDays(date, 1), 8)).toISOString(),
  };
}

/** A compressed schedule for test and replay runs: alert now, morning question after `minutes`. */
export function testSchedule(nowMs, minutes) {
  return {
    notifyAt: new Date(nowMs).toISOString(),
    morningAt: new Date(nowMs + minutes * 60 * 1000).toISOString(),
  };
}

function parseDate(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '');
  if (!m) throw new Error(`expected a YYYY-MM-DD date, got ${JSON.stringify(date)}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}
