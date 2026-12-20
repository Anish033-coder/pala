# Submission draft: Pala (पाला)

Copy these into the Winter Hacks form. Check every number against the scoreboard before submitting. Numbers below are as of 20 Dec, 13:00 IST; a second live night starts this evening.

## Name and one line

**Pala (पाला): a frost alert for mustard farmers that grades itself every morning.**

## Links

- Repo: https://github.com/Anish033-coder/pala
- Scoreboard (public, no sign-in): https://zadz2nn4jk.execute-api.ap-south-1.amazonaws.com/
- Video: https://youtu.be/UnRRSqAi3SE

## Write-up

**The problem, and why it's mine.** My family grows mustard, and a few frost nights each winter decide how much of the crop survives. Pala's evidence comes from Fatehpur, in Rajasthan's Shekhawati, often the coldest place in the state. A light evening irrigation protects it, but only if the farmer knows that night. Weather apps forecast the air two metres above the ground; frost forms on the leaf, which on a clear, calm night gets several degrees colder. On 15 Dec 2026 the evening forecast for Fatehpur said 7.7 °C and the morning reading was −0.4 °C, with dew frozen in the fields. The district units that used to turn forecasts into farm advice were shut down in March 2024.

**What Pala does.** At 5 PM it sends each farmer one message in Hindi, on Telegram or WhatsApp: tonight's frost risk for their field and IMD's advice. On a risky night the farmer taps "I'll irrigate" or "I can't", and gets a Hindi voice note. At 8 AM, every day, Pala asks "Did you see frost this morning?" and grades its own prediction on a public scoreboard: caught, missed, false alarm or right all-clear, side by side with the plain 2 m forecast. The frost rule is a few lines of code, not a model: leaf estimate = 2 m forecast low − a gap that depends on cloud and wind. Rule v1 was frozen on 16 Dec and has not changed since.

**How it is built on AWS.** EventBridge Scheduler starts one Step Functions workflow per farmer each afternoon. A Lambda function saves the raw forecast to S3 before deciding, so there is a record of what Pala knew and when. The workflow sends the message and then pauses, for hours if needed, holding a task token in DynamoDB until the farmer taps; the tap arrives through API Gateway and resumes it. Amazon Polly speaks the advice in Hindi. At 8 AM the workflow asks the morning question and grades the night. Secrets Manager holds the bot tokens, a CloudWatch alarm fires if a night's workflow fails, and the whole stack is one SAM template in ap-south-1. Executions are named per farmer and night, so a retried trigger cannot message anyone twice; an old button can never close a newer question; webhooks are verified and de-duplicated.

**Tech stack.** Node.js 22 on AWS Lambda (arm64), AWS SDK v3 and Powertools for AWS Lambda, deployed with AWS SAM; 98 automated tests with Node's built-in test runner. Messaging: Telegram Bot API and WhatsApp Cloud API, behind one interface. Forecasts: Open-Meteo, with MET Norway as fallback. The scoreboard is plain HTML and JSON served by a Lambda function.

**What the evidence shows, honestly.**
- *Live pilot:* it started late, on the night of 19 Dec, with two participants on Telegram, me and one member of my family, because Meta put our new WhatsApp business account under review (error 131031). On the first night Pala told both Low risk; asked at 8 AM, both answered around noon that they saw no frost: two right all-clears on one morning. It shows the loop working end to end; it cannot measure accuracy.
- *A farmer asked by phone:* on 20 Dec, a farmer near Fatehpur was asked about the mornings of 17 to 20 Dec, without being told the predictions. He saw frost on all four. Graded only against predictions written down before each morning for the Fatehpur cell (2 of the 4 mornings had one), v1 caught both, 17 and 18 Dec; v0 and the plain 2 m forecast missed both. The station's 1.5 °C on the 18th supports his report, though a 2 m reading cannot confirm frost in a field. Pala's live message that night was for my own field, not his, so it does not grade his reports. 4 reports, 1 farmer, 2 graded mornings, recalled up to three days later.
- *Last winter, replayed:* 90 nights of day-ahead forecasts against the 15 mornings with a sourced reading at Fatehpur (news agencies and IMD bulletins, each linked). The plain 2 m forecast flagged none of the 3 frost mornings; both leaf rules caught all 3. Our live rule, v1, also raised 3 false alarms on the 5 frost-free mornings, where the earlier v0 raised none (6 of 30 against 0 when IMD's weaker national floors are added), so on last winter's readings v1's extra caution cost false alarms and caught nothing extra. This week's phone reports point the other way: v1 caught two frost mornings that v0 missed, one of them supported by the station's reading. Both rest on a handful of mornings; neither establishes accuracy, and the scoreboard says so.

**What was hard.** Meta locked the WhatsApp account mid-event, so I added a Telegram channel behind the same messaging interface; the workflow did not change. Ground truth is patchy: newspapers report Fatehpur mostly on cold days. I added frost-free mornings from IMD's national bulletins, then found that Fatehpur is sometimes missing from IMD's list, so those are scored separately; every source is in a CSV. An independent review caught a real bug: buttons from old test runs could have answered a live question. Fixed and tested before the pilot started.

**What's next.** Learn each field's own gap from its morning answers (rule v2), move farmers to WhatsApp once Meta's review clears, and run a full season with farmers outside my family.

## Who did what (solo entry; the rules require listing every AI tool)

- **Me:** I chose the problem and the place, and made the scope calls: software only, Telegram when Meta locked WhatsApp, rule v1 frozen before any evaluation. I set up the AWS account and IAM user and ran every deploy, set up the Telegram bot and the WhatsApp attempt, tested each flow on my own phone, ran the pilot, called the farmer and made the video.
- **Claude** (Anthropic): research, the replay's ground truth, most of the code and tests, drafts of the docs, and the first cuts of the demo video.
- **Amazon Polly** (AWS): the demo video's English narration (voice Kajal), the same voice as Pala's Hindi voice notes.
- **ChatGPT and Codex** (OpenAI): independent read-only review of the plan, code and claims; caught the stale-token bug and a wrong replay date; help with the final video edit.

## Public APIs and data (credited)

Open-Meteo and MET Norway (weather, CC BY 4.0); Telegram Bot API; WhatsApp Cloud API (Meta); IMD bulletins and news agency reports for last winter's readings; IMD's advice and the Kisan Call Centre number in the messages.
