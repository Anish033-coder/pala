# Replay B data

**`forecasts.csv`** — one row per morning, 2 Dec 2025 to 1 Mar 2026 (90 nights), for the Open-Meteo grid point nearest Fatehpur (28.01406 N, 74.96614 E, 327 m). Each value is what the model predicted 24 hours earlier (`_previous_day1`), summarised over the night window 18:00–08:00 IST exactly as `summariseNight` does: the lowest 2 m temperature, mean total cloud and mean 10 m wind. Fetched on 17 Dec 2026 from:

```
https://previous-runs-api.open-meteo.com/v1/forecast?latitude=28.01&longitude=74.97&hourly=temperature_2m_previous_day1,cloud_cover_previous_day1,wind_speed_10m_previous_day1&wind_speed_unit=kmh&timezone=GMT&start_date=2025-12-01&end_date=2026-03-01
```

Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0).

**`ground-truth.csv`** — reported minimum temperatures at Fatehpur (Sikar), one row per morning, each with its source. IMD and the Agricultural Research Station publish these daily; newspapers carry them when Fatehpur is the coldest place in Rajasthan, which is often but not every day. `checked` says whether the number was read on the source page (`page`) or only in a search result (`snippet`). Reports that disagree on the date are noted and the night is left out unless both readings fall on the same side of the frost line.

**`results.json`** — written by `node scripts/replay.mjs`.

The rules were frozen before this replay ran (rule v1 on 16 Dec 2026; see `docs/research.md`). Of these 90 nights, only 10–12 Jan 2026 helped set v1.
