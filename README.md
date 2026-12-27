# Pala (पाला) — Hindi frost alerts for mustard farmers

Pala estimates overnight frost risk from hourly weather forecasts and sends Hindi alerts to mustard farmers. The next morning, it asks whether frost appeared in the field. A public scoreboard compares the forecasts with those observations, including mornings when Pala sent no warning.

[Watch the demo](https://youtu.be/UnRRSqAi3SE) · [View the scoreboard](https://zadz2nn4jk.execute-api.ap-south-1.amazonaws.com/) · [Explore the replay data](data/replay-b/README.md)

## How it works

Farmers opt in on Telegram by tapping **हाँ, जुड़ना है** and sharing a field location. Alerts, Hindi voice notes and morning questions arrive in the same conversation. The project also includes a WhatsApp adapter.

| Time (IST) | Scheduled activity |
| --- | --- |
| 3 PM | Cache a backup forecast in case the next request fails. |
| 4 PM | Fetch hourly forecasts, save the raw responses and estimate risk for each area. |
| 5 PM | Send alerts for medium or high risk. Farmers can indicate whether they plan to irrigate and receive a Hindi voice note. The pilot also sent a short update on low-risk nights. |
| 8 AM the next day | Ask **आज सुबह खेत में पाला दिखा?** (Did you see frost in the field this morning?) |

Asking after low-risk nights makes it possible to identify missed frost. Missing or uncertain observations leave the prediction ungraded.

## AWS architecture

![Pala workflow from the afternoon forecast to the next morning’s field report](docs/video/architecture.png)

Each participant has one [AWS Step Functions Standard workflow](statemachine/night.asl.json) per night. The workflow can wait hours for a reply without keeping a Lambda function running.

1. **Forecast collection.** EventBridge Scheduler triggers Node.js Lambda functions that group nearby fields into grid cells. Pala stores each raw forecast in a private, versioned S3 bucket before calculating risk.
2. **Messaging.** The workflow stores a task token in DynamoDB before sending a question. Amazon Polly generates the Hindi audio.
3. **Reply handling.** API Gateway routes incoming messages to the [webhook handler](src/handlers/inbound.mjs). The handler checks the night and message timing before resuming the waiting workflow. [Conditional writes in DynamoDB](src/lib/store.mjs) preserve the first answer and keep stale test or replay replies from closing a live question.

Secrets Manager stores credentials. The Lambda functions use the AWS SDK for JavaScript v3 and Powertools for logging and parameter retrieval. CloudWatch alarms send failure notifications through SNS. The [AWS SAM template](template.yaml) defines the infrastructure.

## Run locally

The tests and historical replay require Node.js 22 and npm. Both run without AWS credentials or a messaging account.

```sh
git clone https://github.com/Anish033-coder/pala.git
cd pala
npm ci
npm test
node scripts/replay.mjs
```

The [replay script](scripts/replay.mjs) reads the checked-in CSV files and regenerates [results.json](data/replay-b/results.json).

## Frost risk model

Weather forecasts usually report air temperature two metres above the ground. On clear, calm nights, leaves can cool below that temperature. Pala estimates the overnight leaf minimum by subtracting a fixed adjustment from the forecast air minimum.

The [rule](src/lib/rule.mjs) uses hourly data from 6 PM to 8 AM IST. It requires at least 10 valid readings. A night counts as clear when mean cloud cover is at most 20% and calm when mean wind speed at 10 metres is at most 10 km/h.

| Overnight conditions | Original rule (v0) | Pilot rule (v1) |
| --- | ---: | ---: |
| Clear and calm | 5°C | 8°C |
| Clear and breezy | 3°C | 6.5°C |
| Cloudy and calm | 3°C | 3°C |
| Cloudy and breezy | 1°C | 1°C |

Pala classifies estimated leaf temperatures of **0°C or below as high risk**, above 0°C through 2°C as medium risk, and above 2°C as low risk. The comparison baseline flags an unadjusted air forecast of 2°C or below.

For example, on a clear, calm night with a forecast low of 8°C, v0 estimates a leaf temperature of 3°C (low risk). The larger adjustment in v1 gives 0°C (high risk) and triggers a warning.

These adjustments are estimates. Nine frost mornings informed v1 before the rule was fixed on 16 December 2026. The evaluation excludes mornings used to set the rule. See the [research notes](docs/research.md) for the assumptions.

## Evaluation

The scoreboard separates live responses, retrospective field reports and historical weather station data. The following results cover observations available through 20 December 2026.

### Live pilot

Two participants received a low-risk forecast on Telegram at 11:42 PM IST on 19 December, later than the scheduled 5 PM alert. Both reported no frost the next day. The pilot tested the messaging and feedback workflow across **one distinct morning**.

### Field reports near Fatehpur, Rajasthan

On 20 December, one farmer described frost on four mornings without seeing Pala’s predictions. Only 17 and 18 December had forecasts saved in advance for that area. Those two mornings qualified for comparison.

| Morning | Farmer’s report | Station low | v1 | v0 | Air forecast alone |
| --- | --- | ---: | --- | --- | --- |
| 17 Dec | Light frost | 3.3°C | Alert | No alert | No alert |
| 18 Dec | Heavy frost | 1.5°C | Alert | No alert | No alert |

These observations come from one retrospective interview at a different location from the live pilot. [View the saved predictions and reports](data/evidence/).

### Historical replay

The replay covers 90 day-ahead forecasts for Fatehpur from 2 December 2025 through 1 March 2026. Of 15 station readings available for evaluation, eight met the comparison thresholds. A low of 2°C or below counted as cold and a low of 4°C or above counted as warm. Station temperatures serve as a proxy for field conditions.

| Method | Alerts across 90 nights | Cold mornings flagged | Alerts on warm mornings |
| --- | ---: | ---: | ---: |
| Air forecast alone | 1 | 0 of 3 | 0 of 5 |
| Original rule (v0) | 19 | 3 of 3 | 0 of 5 |
| Pilot rule (v1) | 40 | 3 of 3 | 3 of 5 |

Both rules flagged all three cold mornings. The pilot rule also flagged three of the five warm mornings. The 90-night totals measure alert frequency. Eight graded mornings are too few to estimate season-wide accuracy.

A separate comparison includes national temperature summaries that can omit Fatehpur. With those weaker observations included, v1 flagged 6 of 30 warm mornings and v0 flagged none. The [source log](data/replay-b/ground-truth.csv) and [replay notes](data/replay-b/README.md) document the exclusions.

## Deploy a test instance

Deployment requires the AWS CLI, AWS SAM CLI and AWS credentials. The default region is `ap-south-1` (Mumbai). Deployment creates billable resources. The example keeps the daily schedules off for testing.

1. In Secrets Manager, create a JSON secret named `pala/whatsapp`. The current [credential loader](src/lib/deps.mjs) checks for `accessToken`, `appSecret`, `verifyToken` and `phoneNumberId` even when using Telegram. For Telegram, also add `telegramToken` from BotFather and a random `telegramWebhookSecret` made of letters, digits, underscores or hyphens. Keep credentials out of Git.
2. Run the following commands from the project root after installing dependencies.

```sh
export AWS_REGION=ap-south-1
sam validate --lint
sam build
sam deploy --parameter-overrides ScheduleState=DISABLED
```

3. Use the stack outputs to connect your own test bot. This replaces that bot’s webhook.

```sh
output() {
  aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name pala \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
export PALA_TABLE="$(output TableName)"
node scripts/telegram-setup.mjs --url "$(output TelegramWebhookUrl)"
```

4. Open the printed bot link, send a message, consent and share a test location. Check the participants before sending anything. The cleanup command below only previews changes.

```sh
node scripts/farmer.mjs list
node scripts/cleanup-stale.mjs --state-machine "$(output StateMachineArn)"
```

5. Replace `YOUR_TEST_ID` with your own participant ID. This sends a real test message to that account and schedules the morning question three minutes later.

```sh
aws lambda invoke --region "$AWS_REGION" \
  --function-name "$(output StartNightFunctionName)" \
  --cli-binary-format raw-in-base64-out \
  --payload '{"mode":"test","minutesToMorning":3,"farmerIds":["YOUR_TEST_ID"]}' /dev/stdout
output ScoreboardUrl
```

For a messaging replay, change the mode to `replay` and add `"replayDate":"2026-12-14"`. The date is the evening the night begins, so this shows the morning of 15 December. The archive used for this demo can differ from what was available that evening. The 90-night evaluation above uses stored day-ahead forecasts.

To publish the checked-in evidence to your own stack, run `node scripts/publish-evidence.mjs --bucket "$(output BucketName)"` after the local replay. To start regular daily runs, redeploy with `ScheduleState=ENABLED`. The template defaults to enabled.

For WhatsApp, configure the `WebhookUrl` and verify token in Meta’s dashboard and subscribe to `messages`. The live pilot used Telegram.

The optional [GitHub deployment role](infra/github-deploy-role.yaml) uses OIDC and requires the repository variable `AWS_DEPLOY_ROLE_ARN`.

## Privacy and sources

The public scoreboard excludes phone numbers, chat IDs and precise field locations. Participants can send **बंद** to leave and request deletion. See the [privacy policy](PRIVACY.md) and [terms](TERMS.md).

Weather data comes from [Open-Meteo](https://open-meteo.com/) with [MET Norway](https://api.met.no/) as a fallback, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Hindi guidance draws on India Meteorological Department advisories. Messages include the Kisan Call Centre number, 1800-180-1551.

## Credits and license

Amazon Polly provided the demo narration and Hindi voice guidance.

[MIT license](LICENSE)

**Built by [Anish Kumawat](https://github.com/Anish033-coder)**
