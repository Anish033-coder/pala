# Pala (पाला) — a frost alert for mustard farmers that keeps score

**Pala** sends a mustard farmer in Rajasthan one WhatsApp message at 5 PM, in Hindi, when tonight's frost risk is worth a light evening irrigation. At 8 AM it asks: **“आज सुबह खेत में पाला दिखा?”** (Did you see frost in the field this morning?) and grades itself on a public scoreboard.

Built for **Winter Hacks** (WeMakeDevs × AWS Builder Center), 17–20 Dec 2026.

> Status: built during the event. This README grows with the code; sections marked *(in progress)* are not finished yet.

## Why

Weather apps forecast the air two metres up. Frost forms on the leaf. On clear, calm winter nights the field gets much colder than the forecast says:

| Morning | 2 m forecast, morning low | Reported low at Fatehpur (Sikar) |
| --- | --- | --- |
| 15 Jan 2023 | 4.5 °C | −4.7 °C |
| 15 Dec 2026 | 7.7 °C (issued the evening before) | −0.4 °C, dew froze in the fields |

District Agromet Units, which used to turn forecasts into farm advice, were closed on 1 Mar 2024. Pala turns tonight's forecast into one yes-or-no for each field, at the hour a farmer can still act, and then checks itself the next morning.

## How it works

1. **4:00 PM — assess.** EventBridge Scheduler starts one Step Functions execution per farmer-night. Pala fetches tonight's hourly forecast (18:00–08:00 IST) for the field and saves the raw response to S3 before deciding.
2. **Decide, in code.** The frost rule (below) returns LOW, MEDIUM or HIGH. No AI decides frost risk.
3. **5:00 PM — alert.** MEDIUM or HIGH: a Hindi message with two buttons, “सिंचाई करूँगा” (I'll irrigate) and “नहीं कर पाऊँगा” (I can't). After the tap, a short Hindi voice note (Amazon Polly) repeats IMD's advice and the Kisan Call Centre number. LOW nights get a short status message during the pilot.
4. **8:00 AM — the morning question.** Every day, alert or not: “आज सुबह खेत में पाला दिखा?” with “हाँ, दिखा” / “नहीं दिखा” / “पता नहीं”.
5. **Grade.** Each night is a hit, a miss, a false alarm or a correct all-clear. The scoreboard shows every number with its sample size.
6. **Stop any time.** Sending “बंद” deletes the farmer and their data.

## The frost rule (v1, frozen on 16 Dec 2026)

Over the night window of the 4 PM forecast (18:00–08:00 IST):

- `low2m` = the lowest 2 m temperature; the night is *clear* if mean cloud ≤ 20 %, *calm* if mean 10 m wind ≤ 10 km/h.
- `gap` = 8 °C if clear and calm, 6.5 °C if clear but breezy, 3 °C if calm but cloudy, 1 °C otherwise.
- `leaf = low2m − gap` → **HIGH** if leaf ≤ 0 °C, **MEDIUM** if leaf ≤ 2 °C, else **LOW**.

Rule v0 (gaps 5 / 3 / 3 / 1) failed on the real frost of 15 Dec 2026, two days before the event. v1 was fitted on the nine frost mornings we had, so those nights prove nothing; its first predictions were written down before the readings existed, and every replay shows v0 and the plain “2 m low ≤ 2 °C” reading beside it. Details: [docs/research.md](docs/research.md).

## Architecture *(in progress)*

| AWS service | Its one job |
| --- | --- |
| EventBridge Scheduler | Fires at 16:00 Asia/Kolkata every day |
| Step Functions (Standard) | One visible workflow per farmer-night; waits hours for a human tap with task tokens |
| Lambda (Node.js 22) | Assess, send, inbound webhook, grade, scoreboard |
| DynamoDB | Farmers, nights, task tokens (TTL), answers |
| S3 | Raw 4 PM forecasts (proof of no hindsight), voice notes |
| Amazon Polly | The Hindi voice note (Kajal) |
| API Gateway (HTTP API) | WhatsApp webhook and the public scoreboard |
| Secrets Manager | WhatsApp token and app secret |
| CloudWatch | Logs, alarms |

## Run it *(in progress)*

## Limits

- One cold-spot station (ARS Fatehpur) and a handful of frost mornings; the scoreboard prints n beside every number.
- The pilot runs on Meta's WhatsApp test number, which can message five verified phones.
- News reports of minimum temperatures are patchy; a night without a reliable reading is marked unknown, never guessed.

## AI tools used

Built with **Claude** (Anthropic), which researched the frost data, wrote most of the code and tests, and drafted the docs, working with Anish, who decided, reviewed, deployed and ran the pilot with farmers. In the running system, **Amazon Nova** on Bedrock (optional) only reads free-text replies as yes / no / unsure; code decides frost risk.

## Credits

Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0) and [MET Norway](https://api.met.no/) (CC BY 4.0). Frost advice is IMD's. Crop questions go to the Kisan Call Centre, 1800-180-1551.

## Licence

MIT — see [LICENSE](LICENSE).
