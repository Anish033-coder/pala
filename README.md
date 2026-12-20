# Pala (पाला) — Hindi frost alerts for mustard farmers

[Watch the 2:26 demo](https://youtu.be/UnRRSqAi3SE) · [Open the public scoreboard](https://zadz2nn4jk.execute-api.ap-south-1.amazonaws.com/) · [Explore the weather data](data/replay-b/README.md)

My family grows mustard in Rajasthan. On a cold afternoon, the question I want a forecast to answer is simple. **Should we irrigate the field this evening because frost might form overnight?**

On 15 December 2026, the morning low at Fatehpur was −0.4°C. The previous evening’s forecast had put it at 7.7°C. My first rule missed the frost too. I kept that rule in Pala so I could see what I gained, and what I gave up, when I changed it.

I built Pala for Winter Hacks 2026. It sends a Hindi message while there is still time to act, then asks the farmer what actually happened. I publish the results so anyone can check which warnings matched field reports and which ones did not.

## One night with Pala

I ran the pilot on Telegram. A farmer opens the bot, taps **हाँ, जुड़ना है** to opt in and shares the field’s location. I use the same conversation for the warning, voice note and next morning’s reply.

| Time in India | What happens |
| --- | --- |
| 3 PM | I cache a forecast in case the next request fails. |
| 4 PM | Pala gets the hourly forecast for each area, saves the raw response and estimates overnight risk. |
| 5 PM | On medium- and high-risk nights, the farmer can tap **सिंचाई करूँगा** (I’ll irrigate) or **नहीं कर पाऊँगा** (I can’t). Pala follows up with a Hindi voice note. During the pilot, low-risk nights also get a short update. |
| 8 AM | Pala asks **आज सुबह खेत में पाला दिखा?** (Did you see frost in the field this morning?) The farmer can answer yes, no or unsure. |

I ask even on mornings after a low-risk forecast. Otherwise I would never hear about the nights I missed. I leave a prediction ungraded if the farmer is unsure or there is no usable observation.

## How I estimate frost risk

A weather forecast usually gives the air temperature two metres above the ground. On a clear, still night a leaf can cool below that temperature. I use the forecast low, cloud cover and wind between 6 PM and 8 AM to estimate how much colder the leaf might get.

I subtract the gap below from the forecast low. I classify a night as clear when average cloud cover is at most 20% and calm when average wind speed at 10 metres is at most 10 km/h.

| Overnight conditions | Original rule (v0) | Pilot rule (v1) |
| --- | ---: | ---: |
| Clear and calm | 5°C | 8°C |
| Clear and breezy | 3°C | 6.5°C |
| Cloudy and calm | 3°C | 3°C |
| Cloudy and breezy | 1°C | 1°C |

An estimated leaf temperature of **0°C or below** means high risk. Above 0°C through 2°C means medium risk. Anything warmer means low risk. For comparison, I also flag nights when the unadjusted air forecast is 2°C or below.

These gaps are estimates. I used nine frost mornings to choose v1 and froze it on 16 December 2026. I keep the mornings that informed the rule separate from the evaluation. The [rule implementation](src/lib/rule.mjs) and [research notes](docs/research.md) explain the choices.

## What I found

I keep three kinds of evidence separate on the scoreboard. The figures here reflect what I had collected by 20 December 2026.

### One live night with my family

I started the first run at **11:42 PM on 19 December**, much later than the scheduled 5 PM message. A family member and I received low-risk forecasts. At 8 AM the bot asked about frost. Around noon we both reported seeing none. That gave me two replies from one morning and a working test of the full workflow.

### Four mornings recalled by one farmer

On 20 December, I called a farmer near Fatehpur and asked about 17–20 December without telling him the predictions. He remembered frost on all four mornings. I had saved predictions for his area in advance for only **17 and 18 December**, so I scored just those two.

| Morning | Farmer’s report | Station low | v1 | v0 | Air forecast alone |
| --- | --- | ---: | --- | --- | --- |
| 17 Dec | Light frost | 3.3°C | Alert | No alert | No alert |
| 18 Dec | Heavy frost | 1.5°C | Alert | No alert | No alert |

The two catches rely on one person’s recollection. The 17 December station reading also illustrates why I keep field reports separate from station data. My family’s pilot covered a different location. [View the recorded forecasts and reports](data/evidence/).

### A replay of 90 nights at Fatehpur

I replayed day-ahead forecasts from 2 December 2025 through 1 March 2026. I found 15 station readings for the comparison. Only eight fell within the two temperature ranges I used for grading. I treated lows of 2°C or below as cold and lows of 4°C or above as warm. These are proxies for conditions in a field.

| Method | Cold mornings flagged | Alerts on warm mornings |
| --- | ---: | ---: |
| Air forecast alone | 0 of 3 | 0 of 5 |
| Original rule (v0) | 3 of 3 | 0 of 5 |
| Pilot rule (v1) | 3 of 3 | 3 of 5 |

**The extra warnings had a cost.** Both rules flagged the same three cold mornings, but v1 also raised three false alarms by the station test. Across the full replay, v1 issued 40 alerts. That count tells me how often a farmer would hear from Pala. I have too few observations to estimate accuracy.

I scored national temperature summaries separately because they sometimes omit Fatehpur. Including those weaker observations brings v1 to 6 alerts across 30 warm mornings and v0 to zero. The [source log](data/replay-b/ground-truth.csv) and [replay notes](data/replay-b/README.md) document the exclusions.

My next test would be a full season across several villages, with reports from quiet nights as well as frosty ones. I want to know whether the extra warnings catch enough frost to justify asking farmers to act more often.

## How I built it on AWS

![Pala workflow from the afternoon forecast to the next morning’s field report](docs/video/architecture.png)

I run one [Step Functions Standard workflow](statemachine/night.asl.json) per farmer per night. EventBridge Scheduler starts the afternoon jobs. A Node.js Lambda function groups nearby locations into cells and saves each raw forecast in a private, versioned S3 bucket before applying the rule.

The farmer might reply hours later. I store a task token in DynamoDB before sending the alert. When a tap reaches API Gateway, the [webhook handler](src/handlers/inbound.mjs) checks the message and resumes the waiting workflow. This lets Lambda finish while Step Functions waits. Amazon Polly produces the Hindi audio.

An old test button once exposed a problem in this design. A reply could reach a newer question. I now check the night and the age of the message, and use [conditional DynamoDB writes](src/lib/store.mjs) to keep duplicate taps from replacing the first answer. I also keep test and replay runs from taking over a live question.

I use Secrets Manager for credentials, Powertools for AWS Lambda for logging and parameters, and CloudWatch alarms with SNS for failures. My Lambda functions use the AWS SDK for JavaScript v3. I deployed the [AWS SAM template](template.yaml) manually in Mumbai. The optional [GitHub deployment role](infra/github-deploy-role.yaml) uses OIDC and requires the repository variable `AWS_DEPLOY_ROLE_ARN`.

## Run the tests and replay locally

For the quickest way to inspect my results, open the scoreboard above. To reproduce the historical comparison, use Node.js 22 and npm. These commands need no AWS account or messaging credentials.

```sh
git clone https://github.com/Anish033-coder/pala.git
cd pala
npm ci
npm test
node scripts/replay.mjs
```

I ran 98 automated tests for the submission. The [replay script](scripts/replay.mjs) reads the checked-in CSV files and regenerates [results.json](data/replay-b/results.json).

## Deploy a test instance

I used the AWS CLI and AWS SAM CLI with an IAM user in `ap-south-1`. Deployment creates billable resources. The example below keeps the daily schedules off for testing.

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

I also built a WhatsApp adapter. To connect it, use `WebhookUrl` and your verify token in Meta’s configuration and subscribe to `messages`. Meta placed my account under review during the event, so I used Telegram for the pilot.

## Privacy and sources

I keep phone numbers, chat IDs and precise field locations off the public scoreboard. A participant can send **बंद** to leave and request deletion. See the [privacy policy](PRIVACY.md) and [terms](TERMS.md).

I use [Open-Meteo](https://open-meteo.com/) with [MET Norway](https://api.met.no/) as a fallback. Both provide weather data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). I based the Hindi guidance on India Meteorological Department advisories. The messages include the Kisan Call Centre number, 1800-180-1551.

## About this project

I’m Anish Kumawat. I entered Winter Hacks 2026 as a solo participant. I chose the problem from my family’s experience, deployed Pala, tested the bot on my phone, ran the pilot and interviewed the farmer.

I used Claude Code and Codex as AI development assistants. Amazon Polly was used for narration and Hindi voice guidance.

[MIT license](LICENSE)
