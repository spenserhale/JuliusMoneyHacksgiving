---
title: Outreach
description: What wakes Julius, when he speaks first, and how he stays polite about it.
---

## Behavior

**The clock.** A Sprite sleeps until a request arrives and has no scheduler. Each has a `julius-heartbeat-…` Cloudflare Worker with a cron trigger. Once an hour, 8 a.m. to 10 p.m. Pacific, it sends `POST /wake` with the wake token. An outage gets two more tries. A wrong token or address fails at once, and Cloudflare shows the failure. It has no web address. It logs Julius's counts and nothing else.

The Worker does not decide anything. Julius does, from `TIME_ZONE` and what he has already said.

**When Julius speaks first.** Each needs a phone subscribed to Web Push.

| Moment | When | Opens |
| --- | --- | --- |
| New check-ins | The next wake after Julius finds them. Saved batches go out as one alert. | Chat |
| Last call | The day before an unanswered renewal, or before its cancellation cutoff | Inbox |
| Month start | The 1st, or the next chance through the 3rd | A chat asking what is coming |
| Month end | The last three days, once | A chat with what is over, or that nothing is |
| Weekend | Friday from 3 p.m., once | A chat with the three categories the household spends most in |
| Still waiting | Unanswered check-ins, after 1 day, then 3, then every 7. An answer starts over. | Inbox |
| Catch-up | One question a day, by its own rules | Catch-up |

The month and weekend moments need a budget for the current month.

**Manners.** Nothing goes out before 8 a.m. or after 10 p.m. local time. Alerts are at least three hours apart, with at most two a day, or three when one is a month or weekend moment. A last call may pass the gap and the limit, but not the night. Each occasion is announced once. A wake that finds something at a bad time answers `"reachout": "held"` and keeps it. The limits apply to Web Push. Telegram and Slack still send check-ins as they are found.

**The lock screen** shows one line with no payee, category, or amount. The figures are in the chat message, which code writes from the budget. Opening the alert starts a chat with that message, so the owner can answer it. Each browser gets its own copy, once.

**Visibility.** A scheduled wake's reply names the moment as `outreach`. The inbox shows when Julius last looked, and warns after two days without a wake. `bun run rhythm 30` prints what he would send over 30 days. It sends nothing.

**A pinned date.** `AS_OF` holds the date still, so gaps and daily limits would never pass. With it set, alerts go out at once and the inbox says the date is a demo.

## What Julius says

| Moment | Lock screen | Chat |
| --- | --- | --- |
| Last call | Julius here. Something renews tomorrow, and you haven't said a word. | |
| Last day to cancel | Julius here. Tomorrow is the last day to cancel something, and you haven't said a word. | |
| Month start | Julius here. New month. What's coming that I don't know about? | December is here. What's coming this month that is not a regular bill? A birthday, new tires, a school trip. Tell me now, while there is still money to move. |
| Month end, over | Julius here. 3 days left in the month. Come see how it ends. | 3 days left in November. Groceries is over by USD 23.45. We got one plan. Where's that coming from? |
| Month end, good | same | 3 days left in November, and nothing is over. That's how you finish a month. Don't go celebrating with it. |
| Weekend | Julius here. The weekend is coming. Come see what's left before it goes. | The weekend is coming. Groceries is over by USD 23.45. What you trying to do with it? |
| Still waiting | Julius here. I'm still waiting on 4 answers, and none of this gets cheaper sitting here. | |

## Not built

- A setting for how often Julius reaches out, or which moments he uses.
- Outreach that learns when the owner answers.
- A chat answer to "what's coming" is kept in the chat and does not change the plan.

## Acceptance

`tests/heartbeat.test.ts` covers the Worker against fakes and a running Julius. `tests/outreach.test.ts` covers the moments, manners, held batches, the chat an alert opens, and four days of hourly wakes. The Worker also ran in Wrangler's local runtime against a local Julius on 2026-11-30. It has not been deployed, and no phone has received these alerts.
