# Replay B data

**`forecasts.csv`** — one row per morning, 2 Dec 2025 to 1 Mar 2026 (90 nights), for the Open-Meteo grid point nearest Fatehpur (28.01406 N, 74.96614 E, 327 m). Each value is what the model predicted 24 hours earlier (`_previous_day1`), summarised over the night window 18:00–08:00 IST exactly as `summariseNight` does: the lowest 2 m temperature, mean total cloud and mean 10 m wind. Fetched on 17 Dec 2026 from:

```
https://previous-runs-api.open-meteo.com/v1/forecast?latitude=28.01&longitude=74.97&hourly=temperature_2m_previous_day1,cloud_cover_previous_day1,wind_speed_10m_previous_day1&wind_speed_unit=kmh&timezone=GMT&start_date=2025-12-01&end_date=2026-03-01
```

Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0).

**`ground-truth.csv`** — what was reported about each morning at Fatehpur (Sikar), one row per morning, each with its source and link. Columns:

- `observed_low_c`, `kind`: a `reading` is Fatehpur's minimum as reported by IMD, the Agricultural Research Station or a news agency. A `bound` (a floor) is IMD's lowest minimum over the plains of India that day (or that week, from IMD's weekly extended-range forecast). A floor can only say "no frost", and only floors of 4 °C or more are kept. Floors are weaker evidence, scored separately from readings: Fatehpur is not always in IMD's national list (its sub-zero readings of 11 and 12 Jan 2026 are missing from it), so on some days it may have been colder than the floor.
- `use`: `yes` is graded; `train` marks 10-12 Jan 2026, which helped set rule v1, so they are scored apart; `no` is kept for the record but not graded (the reports disagree on the date).
- `frost_seen`: `yes` when the source saw ice or frozen dew on the fields that morning.
- `checked`: `page` if the number was read on the source page, `snippet` if only in a search result.

Newspapers carry Fatehpur when it is the coldest place in Rajasthan, which is often but not every day, so cold mornings are over-represented in the readings. IMD's national bulletins add frost-free floors on any day, but the ones found cluster in February. Reports that disagree on the date are noted and the morning is left out unless both readings fall on the same side of the frost line.

**`results.json`** — written by `node scripts/replay.mjs`.

The rules were frozen before this replay ran (rule v1 on 16 Dec 2026; see `docs/research.md`) and were not changed after it. Of these 90 nights, only 10–12 Jan 2026 helped set v1. The ground truth was expanded on 19–20 Dec 2026, after v1 was frozen.
