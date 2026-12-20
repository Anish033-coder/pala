# Pala (पाला) — a frost alert for mustard farmers that keeps score

**Pala** sends a mustard farmer in Rajasthan one message at 5 PM, in Hindi, on Telegram or WhatsApp, when tonight's frost risk is worth a light evening irrigation. At 8 AM it asks **“आज सुबह खेत में पाला दिखा?”** (Did you see frost in the field this morning?) and grades itself on a public scoreboard.

Built for **Winter Hacks** (WeMakeDevs × AWS Builder Center), 17–20 Dec 2026. A late pilot started on the night of 19 Dec with two participants, the developer and one member of his family; it shows the whole loop running, not how accurate the rule is. Public scoreboard: https://zadz2nn4jk.execute-api.ap-south-1.amazonaws.com/

## Two minutes for judges

- **Watch it:** the [2:26 demo video](https://youtu.be/UnRRSqAi3SE).
- **See it run:** the [public scoreboard](https://zadz2nn4jk.execute-api.ap-south-1.amazonaws.com/): tonight's risk, every live night, last winter's replay.
- **The workflow:** [`statemachine/night.asl.json`](statemachine/night.asl.json), one Standard execution per farmer-night that pauses on a task token until the farmer taps.
- **The rule:** [`src/lib/rule.mjs`](src/lib/rule.mjs), frozen as v1 on 16 Dec.
- **No stale answers:** `takeTokenFor` and `putToken` in [`src/lib/store.mjs`](src/lib/store.mjs) and the answer guard in [`src/handlers/inbound.mjs`](src/handlers/inbound.mjs).
- **The evidence:** [`data/replay-b/ground-truth.csv`](data/replay-b/ground-truth.csv), every reading with its source, graded by [`scripts/replay.mjs`](scripts/replay.mjs); this week's predictions and phone answers in [`data/evidence`](data/evidence).
- **Tests:** `npm test` runs 98 tests with no AWS account; CI also runs cfn-lint and `sam build` on every push.

## Why

My family grows mustard, and a few frost nights each winter decide how much of it survives. Weather apps forecast the air two metres up. Frost forms on the leaf. On clear, calm winter nights the field gets much colder than the forecast says:

| Morning | 2 m forecast, morning low | Reported low at Fatehpur (Sikar) |
| --- | --- | --- |
| 15 Jan 2023 | 4.5 °C | −4.7 °C |
| 15 Dec 2026 | 7.7 °C (issued the evening before) | −0.4 °C, dew froze in the fields |

The 199 District Agromet Units that turned forecasts into farm advice were discontinued on 1 Mar 2024. Pala turns tonight's forecast into one yes-or-no for each field, at the hour a farmer can still act, and then checks itself the next morning. Sources: [docs/research.md](docs/research.md).

## What the evidence says so far

Three kinds of evidence, kept apart because they are worth different amounts. Every number here is on the [scoreboard](https://zadz2nn4jk.execute-api.ap-south-1.amazonaws.com/) or in [`data/`](data).

**The live pilot (asked before the morning).** One night so far, 19 to 20 Dec, with two participants on Telegram: the developer and one member of his family. Pala's prediction went out at 23:42 IST, about seven hours before the coldest hour instead of the planned thirteen, because the pilot started late. Pala told both Low risk. It asked at 8 AM, and both answered around noon that they saw no frost: two right all-clears for every rule, on a single morning. This demonstrates the system end to end; it cannot measure accuracy. Pala runs again every evening and the scoreboard updates itself.

**Farmers asked by phone (asked afterwards).** On 20 Dec a farmer near Fatehpur was asked about each morning from 17 to 20 Dec, without being told what Pala had predicted. He saw frost on all four: a little on the 17th and the 20th, a lot on the 18th, a moderate amount on the 19th. His answers are graded only against predictions written down before that morning for the Fatehpur cell: those for 17 and 18 Dec, written on 16 Dec. Nothing was written down for his location on the 19th or 20th, so those two are not graded. (Pala's live message on the 19th was for the developer's own field, not the farmer's, so it cannot grade his report.)

| Rule | Frost mornings caught (of 2) | Missed |
| --- | --- | --- |
| Pala v1 (the live rule) | 2 (17 and 18 Dec) | 0 |
| Pala v0 (the first rule) | 0 | 2 |
| The plain 2 m forecast, ≤ 2 °C | 0 | 2 |

For the 18th the station supports him: Fatehpur read 1.5 °C ([PTI](https://theprint.in/india/western-disturbance-to-bring-cloudy-skies-in-rajasthan-this-weekend/3130334/)), frost by our 2 °C line, though a thermometer at 2 m cannot confirm frost in a particular field. It read 3.3 °C with fog on the 17th, which makes frost less likely; that catch rests on the farmer alone. One farmer recalling two graded mornings, up to three days later, is weak evidence: it cannot set rates, and with no frost-free mornings in it, it says nothing about false alarms.

**Last winter, replayed.** 90 nights (2 Dec 2025 to 1 Mar 2026) of day-ahead forecasts for the Fatehpur cell, graded against the 15 mornings with a sourced reading at Fatehpur. Frost means a reading of 2 °C or less; no frost means 4 °C or more.

| Rule | Frost mornings caught (of 3) | False alarms (of 5 frost-free mornings) |
| --- | --- | --- |
| Pala v1 (the live rule) | 3 | 3 |
| Pala v0 (the first rule) | 3 | 0 |
| The plain 2 m forecast, ≤ 2 °C | 0 | 0 |

The plain 2 m forecast flagged none of the frost mornings; both leaf rules caught all three, and also 28 Dec 2025, when dew froze on the fields although Fatehpur's official low was 2.1 °C. On these mornings v0 did better than v1: the same catches and no false alarms, where v1 raised three. Adding 25 frost-free mornings from IMD's national bulletins, which are weaker evidence (below), v1 raised 6 false alarms on 30 and v0 none. v1's extra caution rests on a single miss by v0 (15 Dec 2026). v1 stays frozen for the event and both are reported.

Read the replay with its limits. v1 alerted on 40 of 90 nights, but 26 of those nights have no reading at Fatehpur, so 40 alerts says nothing about accuracy. Three frost mornings and five frost-free ones are far too few to estimate rates: 3 of 3 is consistent with anything from about 30 % to 100 %. A thermometer at 2 m is not a leaf, so some "false alarms" may have been real ground frost. News covers Fatehpur mostly on cold days. IMD's national bulletins add frost-free mornings, but Fatehpur is not always in IMD's list (its sub-zero readings of 11 and 12 Jan are missing from it), so those floors are scored separately. Every reading, its source and these limits: [`data/replay-b`](data/replay-b/README.md).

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

Rule v0 (gaps 5 / 3 / 3 / 1) failed on the real frost of 15 Dec 2026, two days before the event, so v1 replaced it. v1 was fitted on the nine frost mornings we had, so those nights prove nothing about it. Its first two predictions were written down before the readings existed, and every score shows v0 and the plain “2 m low ≤ 2 °C” reading beside it. Last winter's replay, run after v1 was frozen, favours v0 on false alarms (above).

## Tech stack

- **Code:** Node.js 22 on AWS Lambda (arm64), AWS SDK v3, Powertools for AWS Lambda; 98 tests with Node's built-in test runner (`npm test`).
- **Infrastructure:** one AWS SAM template, deployed to ap-south-1 (Mumbai).
- **Messaging:** Telegram Bot API and WhatsApp Cloud API, behind one interface.
- **Weather:** Open-Meteo, with MET Norway as fallback.
- **Scoreboard:** plain HTML and JSON served by a Lambda function, no sign-in.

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
  MSG[Telegram Bot API<br/>WhatsApp Cloud API] <--> API[API Gateway]
  API --> IN[Lambda: inbound]
  IN -- SendTaskSuccess --> SF
  IN --> DB[(DynamoDB)]
  GRADE --> DB
  DB --> BOARD[Lambda: scoreboard]
  BOARD --> API
```

The same flow drawn for the video: [`docs/video/architecture.png`](docs/video/architecture.png).

| AWS service | Its one job |
| --- | --- |
| EventBridge Scheduler | Fires at 15:00 (cache the forecast) and 16:00 (start the night), Asia/Kolkata time |
| Step Functions (Standard) | One visible workflow per farmer-night that pauses for hours until a farmer taps, using task tokens |
| Lambda (Node.js 22, arm64) | startNight, assess, status, alert, voice note, morning question, grade, webhook, scoreboard |
| DynamoDB (on demand) | Farmers, nights, waiting task tokens (TTL), answers, webhook de-duplication |
| S3 (private, versioned) | The raw 4 PM forecast for every grid cell |
| Amazon Polly | The Hindi voice note (Kajal, neural) |
| API Gateway (HTTP API) | The Telegram and WhatsApp webhooks and the public scoreboard |
| Secrets Manager | The Telegram and WhatsApp tokens and secrets, never in code |
| CloudWatch + SNS | Structured logs (Powertools for AWS Lambda) and an alarm when a night's workflow fails |

### Engineering decisions

- **No double alerts.** Executions are named `<farmerId>-<date>`; Step Functions refuses a second start with the same name, so a retried trigger cannot message a farmer twice.
- **No lost taps.** The task token is stored before the alert is sent. Webhooks can arrive twice, so each message id is claimed with a conditional put and duplicates are dropped. A reply that arrives after the wait has timed out is still stored and graded, once, and only on a night that actually sent that question.
- **No stale answers.** A button on an old message can never close a newer question: an answer is taken only for the same night, and for a pressed button only if the question was asked no later than that message was sent. The token is removed with a conditional delete, so two taps cannot both win. A test or replay run never takes over an open live question: its token write is conditional, and if a live question is open it sends nothing.
- **Proof of no hindsight.** The raw forecast is written to a versioned S3 bucket before the rule runs.
- **Webhook security.** Every WhatsApp POST is checked against Meta's `X-Hub-Signature-256` HMAC, and every Telegram POST against its secret-token header, both with constant-time compares.
- **Privacy.** Phone numbers and chat ids live only in DynamoDB; they never reach logs or the public page. The page shows “Participant A” unless the person agreed to be named, and a village, never coordinates.
- **Messaging behind an interface.** The workflow calls `sendButtons / sendText / sendTemplate / sendAudio`; the Meta adapter can be swapped for AWS End User Messaging Social.
- **Deploys.** Anish deploys with `sam deploy` from his Mac, as an IAM user. A GitHub Actions workflow can deploy through OIDC instead, with no stored keys and limited to `main` (`infra/github-deploy-role.yaml`); it stays off until the repository variable `AWS_DEPLOY_ROLE_ARN` is set, so its runs show as skipped.

## Run it

You need an AWS account (we use Mumbai, `ap-south-1`), Node.js 22, the AWS SAM CLI and a Meta developer app with WhatsApp's free test number.

1. **Store the WhatsApp secret.** In Secrets Manager, create a secret named `pala/whatsapp` (type “Other”) with four keys: `accessToken` (a System User token), `appSecret` (App settings → Basic), `verifyToken` (any random string you choose) and `phoneNumberId` (WhatsApp → API Setup).
2. **Deploy.** Locally: `npm ci && sam build && sam deploy`. Or from GitHub: create the deploy role once with `aws cloudformation deploy --template-file infra/github-deploy-role.yaml --stack-name github-deploy-pala --capabilities CAPABILITY_NAMED_IAM --region ap-south-1`, then set the repository variable `AWS_DEPLOY_ROLE_ARN` to its `RoleArn` output; every push to `main` then deploys.
3. **Connect WhatsApp.** In the Meta app: WhatsApp → Configuration (in apps made with the WhatsApp use case: Use cases → Customize → Configuration) → Callback URL = the stack's `WebhookUrl` output, Verify token = your `verifyToken`; subscribe to `messages`. Meta warns that some webhooks are not sent while an app is in Development mode. If farmers' replies don't arrive, switch the app to Live; App settings → Basic then needs the privacy and terms URLs ([PRIVACY.md](PRIVACY.md), [TERMS.md](TERMS.md)), the icon `docs/pala-icon-1024.png` and a category.
3b. **Or connect Telegram.** Add `telegramToken` (from @BotFather) and `telegramWebhookSecret` (letters, digits, `_` or `-`) to the same secret, deploy, then run `node scripts/telegram-setup.mjs --url <TelegramWebhookUrl output>`; it prints the bot's link for farmers. Same flow, buttons, voice note and scoreboard; a Telegram farmer's address is `tg:<chat id>`. During the event Meta locked the new WhatsApp business account (error 131031, pending review), so the pilot also runs on Telegram.
4. **Farmers join.** On WhatsApp or Telegram, a farmer sends any message, taps “हाँ, जुड़ना है” and shares the field's location pin. `node scripts/farmer.mjs list` shows who has joined, without phone numbers. Before a live night, `node scripts/cleanup-stale.mjs --state-machine <StateMachineArn>` lists the participants and stops leftover test runs (a dry run unless you add `--apply`).
5. **Run a night now** instead of waiting for 4 PM: the alert or status goes out at once and the morning question 3 minutes later.
   ```sh
   aws lambda invoke --function-name <StartNightFunctionName> --cli-binary-format raw-in-base64-out \
     --payload '{"mode":"test","minutesToMorning":3}' /dev/stdout
   ```
   A past night from Open-Meteo's historical-forecast archive, labelled REPLAY on every message: `--payload '{"mode":"replay","replayDate":"2023-01-14"}'`. The archive is not the forecast that was available at 5 PM that day, so a replay shows the workflow, not what Pala would have said then.
6. **Open the scoreboard** at the stack's `ScoreboardUrl` output. To show last winter's replay, this week's predictions and the phone reports on it: `node scripts/replay.mjs`, then `node scripts/publish-evidence.mjs --bucket <BucketName>`.

`npm test` runs the 98 tests with no AWS account needed.

## Limits

- The live pilot started late, on 19 Dec, with two participants: the developer and one member of his family. It shows the loop working; it does not measure accuracy.
- Sending on WhatsApp is blocked while Meta reviews the new business account (error 131031). The pilot runs on Telegram, which far fewer farmers use.
- One cold-spot station (ARS Fatehpur) and a handful of frost mornings; the scoreboard prints n beside every number.
- News reports of minimum temperatures are patchy and favour cold days; a night without a reliable reading is marked unknown, never guessed.
- Typed replies are matched against a few Hindi and Hinglish words; voice replies get the buttons again.

## Privacy

What Pala keeps about farmers, where, and how they delete it: [PRIVACY.md](PRIVACY.md). Terms of use: [TERMS.md](TERMS.md).

## Who did what

A solo entry. Every AI tool used is listed, as the rules require.

- **Anish Kumawat** chose the problem and the place, and made the scope calls: software only, Telegram when Meta locked WhatsApp, rule v1 frozen before any evaluation. He set up the AWS account and IAM user and ran every deploy, set up the Telegram bot and the WhatsApp attempt, tested each flow on his own phone, ran the pilot, called the farmer and made the video.
- **Claude** (Anthropic) researched the frost data and the replay's ground truth, wrote most of the code and tests, drafted the docs, and made the first cuts of the demo video.
- **Amazon Polly** (AWS) reads the demo video's English narration, in the same voice (Kajal) that reads Pala's Hindi voice notes.
- **ChatGPT and Codex** (OpenAI) reviewed the plan, code and claims independently, read-only. They caught two real bugs: leftover test runs whose old buttons could have answered a live question, and a replay started for the wrong date. They also helped make the final edit of the demo video.

## Credits

Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0) and [MET Norway](https://api.met.no/) (CC BY 4.0). Frost advice is IMD's. Crop questions go to the Kisan Call Centre, 1800-180-1551.

## Licence

MIT — see [LICENSE](LICENSE).
