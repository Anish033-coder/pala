# Research behind Pala

Pre-event research (13–16 Dec 2026) and what it changed. Planning and research before the start were allowed; every line of code in this repo was written during the event.

## 1. The two-metre gap

Forecasts give air temperature at 2 m, like a thermometer in a Stevenson screen. On clear, calm nights the ground and leaves get colder than that: MetService says temperature near the ground may be up to 4 °C below the overnight low ([MetService](https://about.metservice.com/our-company/learning-centre/frost)), and Alberta Agriculture puts calm-night minimums near ground level 1–6 °C below the shelter value, depending on cloud ([Alberta Agriculture](https://www1.agric.gov.ab.ca/$department/deptdocs.nsf/all/agdex9)).

On top of that, a weather model's grid cell (about 10 km) is warmer than a frost hollow inside it. At the Fatehpur (Sikar) cell, 28.01 N 74.97 E:

| Morning | 2 m forecast low | Overnight sky (cloud, wind) | Reported low at Fatehpur | Forecast too warm by |
| --- | --- | --- | --- | --- |
| 13 Jan 2023 | 10.3 °C | 23 %, 9.7 km/h | 7.5 °C | 2.8 °C |
| 14 Jan 2023 | 7.4 °C | 3 %, 12.6 km/h | −3.5 °C | 10.9 °C |
| 15 Jan 2023 | 4.5 °C | 1 %, 11.0 km/h | −4.7 °C | 9.2 °C |
| 16 Jan 2023 | 1.9 °C | 10 %, 6.0 km/h | −3.5 °C | 5.4 °C |
| 17 Jan 2023 | 4.8 °C | 0 %, 7.7 km/h | −4.5 °C | 9.3 °C |
| 18 Jan 2023 | 5.2 °C | 0 %, 7.9 km/h | −2.2 °C | 7.4 °C |
| 10 Jan 2026 | 5.3 °C (24 h ahead) | clear, calm | −3.4 °C | 8.7 °C |
| 11 Jan 2026 | 3.4 °C (24 h ahead) | clear, calm | −2.0 °C | 5.4 °C |
| 12 Jan 2026 | 2.1 °C (24 h ahead) | clear, calm | −0.4 °C | 2.5 °C |
| 15 Dec 2026 | 7.7 °C (MET Norway, issued the evening before) | clear, calm | −0.4 °C; dew froze in the fields | 8.1 °C |
| 16 Dec 2026 | 7.7 °C (MET Norway, issued the evening before) | clear, calm | 2.2 °C | 5.5 °C |

- Jan 2023 forecasts come from Open-Meteo's [Historical Forecast API](https://open-meteo.com/en/docs/historical-forecast-api), which stitches the first hours of each run: it flatters the forecast, so it shows the gap but cannot claim skill.
- Jan 2026 forecasts are `_previous_day1` values from Open-Meteo's [Previous Runs API](https://open-meteo.com/en/docs/previous-runs-api): what the model said 24 h before. The Jan 2026 news reports disagree on which morning had which low.
- Reported lows: ARS Fatehpur and IMD, via [Gulf News](https://www.pressreader.com/uae/gulf-news/20230116/282192245096282), [Udayavani/PTI](https://udayavani.com/?p=1412105), [Deccan Herald/PTI](https://www.deccanherald.com/india/severe-cold-conditions-keep-normal-life-out-of-gear-in-parts-of-rajasthan-1181503.html), [Lokmat Times/ANI](https://www.lokmattimes.com/national/rajasthan-unabated-cold-wave-in-sikar-as-mercury-drops-to-minus-45-degrees), [Zee News/ANI](https://zeenews.india.com/india/rajasthan-reels-under-severe-cold-sikar-freezes-at-2-2-degrees-celsius-2562826.html), [The Tribune](https://www.tribuneindia.com/news/rajasthan/cold-conditions-intensify-in-rajasthan-fatehpur-shivers-at-0-4c), [NPG News](https://npg.news/national/aaj-ka-mausam-16-december-2026-up-bareilly-lakhimpur-school-closed-7-rajyo-me-kadake-ki-thand-rajasthan-mp-chhattisgarh-dense-fog-alert-western-disturbance-imd-weather-forecast-1326533) and [ThePrint Hindi/PTI](https://hindi.theprint.in/india/the-minimum-temperature-in-rajasthans-shekhawati-region-was-below-five-degrees-celsius/1088226/).
- Fatehpur's research station is a known cold spot; an ordinary field may be warmer. The farmers' morning answers measure that.

## 2. Why the airport is not the field

Jaipur airport's METAR bottomed at 6.0 °C on 15 Jan 2023 and 5.0 °C on 16 Jan, 8.5–10.7 °C warmer than Fatehpur. An urban airport 100 km away cannot grade a field, so it is not used as ground truth.

## 3. Rule v0 failed before the event, so v1 replaced it

Rule v0 used gaps of 5 / 3 / 3 / 1 °C. On 15 Dec 2026 the forecast said 7.7 °C on a clear, calm night: v0 said LOW, and Fatehpur recorded −0.4 °C. Rule v1 (gaps 8 / 6.5 / 3 / 1 °C, see `src/lib/rule.mjs`) was set on 16 Dec:

| Frost mornings with a forecast (reported low ≤ 0 °C) | Flagged by “2 m low ≤ 2 °C” | Flagged by v0 | Flagged by v1 |
| --- | --- | --- | --- |
| 14–18 Jan 2023 (5) | 1 | 4 | 5 |
| 10–12 Jan 2026 (3) | 0 | 3 | 3 |
| 15 Dec 2026 (1) | 0 | 0 | 1 |

v1 was fitted on these nine mornings, so this table proves nothing about v1. The tests in `test/rule.test.mjs` reproduce it. The honest tests are:

1. **Pre-registered predictions.** Written down on 16 Dec from MET Norway's forecast issued at 16:50 IST, before the readings existed: 17 Dec morning, 2 m low 8.5 °C, clear and calm → v1 MEDIUM, v0 LOW; 18 Dec morning, 8.3 °C, clear and calm → v1 MEDIUM, v0 LOW. IMD expected minimums to rise 2–4 °C from 18 Dec, so 18 Dec may be v1's first false alarm.
   - **17 Dec, result:** Fatehpur recorded 3.3 °C, with fog across much of Rajasthan that morning ([ThePrint Hindi/PTI](https://hindi.theprint.in/india/fog-prevailed-at-many-places-in-rajasthan/1090292/)). Fog stops the ground radiating heat away, so frost was unlikely: v1's MEDIUM was probably a false alarm and v0's LOW probably right. The farmers' answers decide; the forecast was 5.2 °C too warm, less than on the frost mornings. **Farmer's answer (20 Dec):** a little frost. Graded as a catch for v1 and a miss for v0, resting on one farmer's memory against a foggy station reading.
   - **18 Dec, result: 1.5 °C, frost by our 2 °C line.** PTI reported on Friday 18 Dec that 1.5 °C was Fatehpur's low in the past 24 hours ([ThePrint/PTI](https://theprint.in/india/western-disturbance-to-bring-cloudy-skies-in-rajasthan-this-weekend/3130334/)), and PTI's next report gives 3.4 °C for the 24 hours to Saturday morning ([Hans India/PTI](https://www.thehansindia.com/news/national/western-disturbance-to-bring-brief-respite-from-cold-in-rajasthan-light-rain-likely-from-dec-23-1153413)). So the 1.5 °C that IANS reported on the 19th ([NationPress/IANS](https://www.nationpress.com/national/fatehpur-freezes-at-15c-coldest-in-rajasthan)) was the 18th. On that reading v1's MEDIUM caught it and v0's LOW missed it; a 2 m reading supports frost on the ground but cannot confirm it in any one field. The farmer, asked on 20 Dec, said there was a lot of frost that morning. The forecast was 6.8 °C too warm.
2. **Replay B.** Every night of Dec 2025–Feb 2026 with day-ahead forecasts against reported lows; only 3 of about 90 nights helped set v1. v0 and the 2 m reading are shown beside it. Run after v1 was frozen, against the 15 mornings with a sourced reading at Fatehpur: the 2 m forecast flagged none of the 3 frost mornings (low ≤ 2 °C), v1 and v0 caught all 3, and v1 raised 3 false alarms on 5 frost-free mornings where v0 raised none (6 of 30 against 0 when IMD's weaker national floors are added). Three frost mornings cannot fix a catch rate; see `data/replay-b/README.md` for the sources and limits.
3. **The live pilot.** It started late, on the night of 19 Dec, with two participants on Telegram, the developer and one member of his family (WhatsApp sending was blocked by a Meta account review). On 20 Dec both answered that they saw no frost: two right all-clears for v1, v0 and the 2 m forecast, on one morning. A farmer near Fatehpur was also asked by phone on 20 Dec about the mornings of 17–20 Dec, without being told the predictions. He saw frost on all four (a little, a lot, moderate, a little). Graded only against predictions written before each morning for the Fatehpur cell (17 and 18 Dec, written on 16 Dec), v1 caught both and v0 and the 2 m forecast missed both. The 19th and 20th had no prediction for his location, so they are not graded; Pala's live message on the 19th was for the developer's own field, not the farmer's. (An earlier version graded the 20th against that message; that was wrong and has been removed.) In one week these show the loop working; one farmer's memory of four mornings cannot measure accuracy.

## 4. The gap Pala fills

The government discontinued all 199 District Agromet Units on 1 Mar 2024 ([Ministry of Earth Sciences](https://moes.gov.in/sites/default/files/2286English.pdf)). They turned forecasts into block-level advice, often through WhatsApp groups ([Down To Earth](https://www.downtoearth.org.in/agriculture/come-march-and-199-district-agromet-units-will-wind-up-as-per-centre-s-order-94175)); a revival is being considered ([The Tribune](https://www.tribuneindia.com/news/india/shut-down-in-2024-centre-mulls-reviving-weather-advisory-units-for-farmers)). Frost damage is real: in Jan 2023 frost hit mustard in Haryana's Mahendragarh hard ([The Tribune](https://www.tribuneindia.com/news/haryana/frost-damages-90-mustard-in-mahendragarh-471990)) and ground frost damaged crops across north India ([Down To Earth](https://www.downtoearth.org.in/agriculture/ground-frost-causes-damage-to-potato-vegetable-crops-in-north-india-87298)).

IMD's advice against cold injury is light irrigation or sprinklers in the evening ([IMD cold wave dos and don'ts](https://mausam.imd.gov.in/mumbai/mcdata/eng_cwave.pdf)). Pala repeats it and credits it; it gives no agronomy of its own.

## 5. Data sources

- [Open-Meteo](https://open-meteo.com/) forecast, Historical Forecast and Previous Runs APIs (CC BY 4.0). It refused a shared cloud IP for a day on 15 Dec after a daily limit, so Pala keeps the last good forecast and falls back to MET Norway.
- [MET Norway Locationforecast](https://api.met.no/weatherapi/locationforecast/2.0/documentation) (CC BY 4.0), with an identifying User-Agent as its terms require.
