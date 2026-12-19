# Pala (पाला) — a frost alert for mustard farmers that keeps score

**Pala** sends a mustard farmer in Rajasthan one WhatsApp message at 5 PM, in Hindi, when tonight's frost risk is worth a light evening irrigation. At 8 AM it asks **“आज सुबह खेत में पाला दिखा?”** (Did you see frost in the field this morning?) and grades itself on a public scoreboard.

Built for **Winter Hacks** (WeMakeDevs × AWS Builder Center), 17–20 Dec 2026. The pilot runs during the event with four farmers in Rajasthan who agreed to take part.

## Why

Weather apps forecast the air two metres up. Frost forms on the leaf. On clear, calm winter nights the field gets much colder than the forecast says:

| Morning | 2 m forecast, morning low | Reported low at Fatehpur (Sikar) |
| --- | --- | --- |
| 15 Jan 2023 | 4.5 °C | −4.7 °C |
| 15 Dec 2026 | 7.7 °C (issued the evening before) | −0.4 °C, dew froze in the fields |

The 199 District Agromet Units that turned forecasts into farm advice were discontinued on 1 Mar 2024. Pala turns tonight's forecast into one yes-or-no for each field, at the hour a farmer can still act, and then checks itself the next morning. Sources: [docs/research.md](docs/research.md).

## How it works

1. **4:00 PM — assess.** EventBridge Scheduler starts one Step Functions execution per farmer-night. Pala fetches tonight's hourly forecast (18:00–08:00 IST) for the field and saves the raw response to S3 before deciding: that file proves what Pala knew at 4 PM.
2. **Decide, in code.** The frost rule below returns LOW, MEDIUM or HIGH. No AI decides frost risk.
3. **5:00 PM — alert.** MEDIUM or HIGH: a Hindi message with two buttons, “सिंचाई करूँगा” (I'll irrigate) and “नहीं कर पाऊँगा” (I can't). The workflow waits for the tap, then sends a short Hindi voice note (Amazon Polly) with IMD's advice and the Kisan Call Centre number. LOW nights get a short status message during the pilot.
4. **8:00 AM — the morning question.** Every day, alert or not: “आज सुबह खेत में पाला दिखा?” with “हाँ, दिखा” / “नहीं दिखा” / “पता नहीं”. Asking after quiet nights too is what reveals the misses.
5. **Grade.** Each night is a hit, a miss, a false alarm or a correct all-clear, for rule v1, rule v0 and the plain 2 m reading side by side.
6. **Stop any time.** Sending “बंद” deletes the farmer and all their data.

## The frost rule (v1, frozen on 16 Dec 2026)

Over the night window of the 4 PM forecast (18:00–08:00 IST), in [`src/lib/rule.mjs`](src/lib/rule.mjs):

- `low2m` = the lowest 2 m temperature; the night is *clear* if mean cloud ≤ 20 %, *calm* if mean 10 m wind ≤ 10 km/h.
- `gap` = 8 °C if clear and calm, 6.5 °C if clear but breezy, 3 °C if calm but cloudy, 1 °C otherwise.
- `leaf = low2m − gap` → **HIGH** if leaf ≤ 0 °C, **MEDIUM** if leaf ≤ 2 °C, else **LOW**.

Rule v0 (gaps 5 / 3 / 3 / 1) failed on the real frost of 15 Dec 2026, two days before the event, so v1 replaced it. v1 was fitted on the nine frost mornings we had, so those nights prove nothing about it. Its first two predictions were written down before the readings existed, and every score shows v0 and the plain “2 m low ≤ 2 °C” reading beside it.

## Architecture

```mermaid
flowchart LR
  SCH[EventBridge Scheduler<br/>16:00 IST] --> START[Lambda: startNight]
  START -- raw forecast --> S3[(S3)]
  START -- one execution per farmer --> SF
  subgraph SF[Step Functions: one farmer, one night]
    ASSESS[Assess: rule v1] --> W5[Wait 17:00]
    W5 --> RISK{Risk?}
    RISK -- MEDIUM / HIGH --> ALERT[Alert + task token]
    ALERT -. tap .-> VOICE[Thanks + Polly voice note]
    RISK -- LOW --> STATUS[Status message]
    VOICE --> W8[Wait 08:00]
    STATUS --> W8
    W8 --> ASK[Morning question + task token]
    ASK -. answer .-> GRADE[Grade]
  end
  WA[WhatsApp Cloud API] <--> API[API Gateway]
  API --> IN[Lambda: inbound]
  IN -- SendTaskSuccess --> SF
  IN --> DB[(DynamoDB)]
  GRADE --> DB
  DB --> BOARD[Lambda: scoreboard]
  BOARD --> API
```

| AWS service | Its one job |
| --- | --- |
| EventBridge Scheduler | Fires at 15:00 (cache the forecast) and 16:00 (start the night), Asia/Kolkata time |
| Step Functions (Standard) | One visible workflow per farmer-night that pauses for hours until a farmer taps, using task tokens |
| Lambda (Node.js 22, arm64) | startNight, assess, status, alert, voice note, morning question, grade, webhook, scoreboard |
| DynamoDB (on demand) | Farmers, nights, waiting task tokens (TTL), answers, webhook de-duplication |
| S3 (private, versioned) | The raw 4 PM forecast for every grid cell |
| Amazon Polly | The Hindi voice note (Kajal, neural) |
| API Gateway (HTTP API) | The WhatsApp webhook and the public scoreboard |
| Secrets Manager | The WhatsApp token and app secret, never in code |
| CloudWatch + SNS | Structured logs (Powertools for AWS Lambda) and alarms that email us |

### Engineering decisions

- **No double alerts.** Executions are named `<farmerId>-<date>`; Step Functions refuses a second start with the same name, so a retried trigger cannot message a farmer twice.
- **No lost taps.** The task token is stored before the alert is sent. Webhooks can arrive twice, so each WhatsApp message id is claimed with a conditional put and duplicates are dropped. A reply that arrives after the wait has timed out is still stored and graded.
- **Proof of no hindsight.** The raw forecast is written to a versioned S3 bucket before the rule runs.
- **Webhook security.** Every POST is checked against Meta's `X-Hub-Signature-256` HMAC with a constant-time compare.
- **Privacy.** Phone numbers live only in two DynamoDB items; they never reach logs or the public page. The page shows “Farmer A” unless the farmer agreed to be named, and a village, never coordinates.
- **Messaging behind an interface.** The workflow calls `sendButtons / sendText / sendTemplate / sendAudio`; the Meta adapter can be swapped for AWS End User Messaging Social.
- **Deploys without keys.** GitHub Actions assumes a role through OIDC, limited to the `main` branch of this repo.

## Run it

You need an AWS account (we use Mumbai, `ap-south-1`), Node.js 22, the AWS SAM CLI and a Meta developer app with WhatsApp's free test number.

1. **Store the WhatsApp secret.** In Secrets Manager, create a secret named `pala/whatsapp` (type “Other”) with four keys: `accessToken` (a System User token), `appSecret` (App settings → Basic), `verifyToken` (any random string you choose) and `phoneNumberId` (WhatsApp → API Setup).
2. **Deploy.** Locally: `npm ci && sam build && sam deploy`. Or from GitHub: create the deploy role once with `aws cloudformation deploy --template-file infra/github-deploy-role.yaml --stack-name github-deploy-pala --capabilities CAPABILITY_NAMED_IAM --region ap-south-1`, then set the repository variable `AWS_DEPLOY_ROLE_ARN` to its `RoleArn` output; every push to `main` then deploys.
3. **Connect WhatsApp.** In the Meta app: WhatsApp → Configuration (in apps made with the WhatsApp use case: Use cases → Customize → Configuration) → Callback URL = the stack's `WebhookUrl` output, Verify token = your `verifyToken`; subscribe to `messages`. Meta warns that some webhooks are not sent while an app is in Development mode. If farmers' replies don't arrive, switch the app to Live; App settings → Basic then needs the privacy and terms URLs ([PRIVACY.md](PRIVACY.md), [TERMS.md](TERMS.md)), the icon `docs/pala-icon-1024.png` and a category.
3b. **Or connect Telegram.** Add `telegramToken` (from @BotFather) and `telegramWebhookSecret` (letters, digits, `_` or `-`) to the same secret, deploy, then run `node scripts/telegram-setup.mjs --url <TelegramWebhookUrl output>`; it prints the bot's link for farmers. Same flow, buttons, voice note and scoreboard; a Telegram farmer's address is `tg:<chat id>`. During the event Meta locked the new WhatsApp business account (error 131031, pending review), so the pilot also runs on Telegram.
4. **Farmers join on WhatsApp.** A verified number sends any message to the test number, taps “हाँ, जुड़ना है” and shares the field's location pin. `node scripts/farmer.mjs list` shows who has joined, without phone numbers.
5. **Run a night now** instead of waiting for 4 PM: the alert or status goes out at once and the morning question 3 minutes later.
   ```sh
   aws lambda invoke --function-name <StartNightFunctionName> --cli-binary-format raw-in-base64-out \
     --payload '{"mode":"test","minutesToMorning":3}' /dev/stdout
   ```
   A past night from the archive, labelled REPLAY on every message: `--payload '{"mode":"replay","replayDate":"2023-01-14"}'`.
6. **Open the scoreboard** at the stack's `ScoreboardUrl` output.

`npm test` runs the 77 tests with no AWS account needed.

## Limits

- One cold-spot station (ARS Fatehpur) and a handful of frost mornings; the scoreboard prints n beside every number.
- The pilot runs on Meta's WhatsApp test number, which can message five verified phones.
- News reports of minimum temperatures are patchy; a night without a reliable reading is marked unknown, never guessed.
- Typed replies are matched against a few Hindi and Hinglish words; voice replies get the buttons again.

## Privacy

What Pala keeps about farmers, where, and how they delete it: [PRIVACY.md](PRIVACY.md). Terms of use: [TERMS.md](TERMS.md).

## AI tools used

Built with **Claude** (Anthropic), which researched the frost data, wrote most of the code and tests, and drafted the docs, working with Anish, who decided, reviewed, deployed and ran the pilot with the farmers.

## Credits

Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0) and [MET Norway](https://api.met.no/) (CC BY 4.0). Frost advice is IMD's. Crop questions go to the Kisan Call Centre, 1800-180-1551.

## Licence

MIT — see [LICENSE](LICENSE).
