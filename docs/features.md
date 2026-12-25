# Features and what each one needs

The core needs only the Habit API and Home Assistant. Each optional part is off until you give it a key or a link, and its screen says it is not connected.

## Core

**Habits.** Daily or weekday schedules. A habit can have a target and a minimum version, so a bad day can still count. Skips are recorded on purpose and are not failures. Check-offs can be backdated.

**Routines and wake plan.** Ordered steps, played one at a time. The wake plan holds a time for each weekday with one-off changes. `homeassistant/packages/sol_wake.yaml` turns it into a sunrise on one light. `sol_wake_calendar.yaml` moves the alarm earlier when a calendar event starts before noon, and never touches a morning you set by hand.

**Deep work.** One timed session at a time, with an optional checklist. Afterwards you say how it went. If a timer is left running, `sol_deep_work.yaml` sends a notification asking about it.

**Grades.** Habits 35%, deep work 35%, routines 20%, getting up 10%. An A needs real deep work, by design. A rest day is not graded, and any day can be set by hand. The reasons are in [decision 0004](decisions/0004-deep-work-grading.md).

**Gym.** A rotation of day types instead of fixed weekdays. A day names the areas to train and how many lifts for each; you choose the lifts. Records, best estimated one-rep max, and weekly sets per muscle come from the logged sets.

**Travel mode.** One switch for a trip. Only the habits you keep still count, and the alarm and reminders stop.

**Inbox.** Typed notes and voice recordings are saved in a queue. This repository does not include a program that turns recordings into text. The API for one is there (`apps/habit-tracker/app/worker_api.py`) if you want to write it. The API also listens for Home Assistant voice satellites on port 10300, using the Wyoming protocol (the one Home Assistant uses for speech). To use it, add Sol's address as a Wyoming integration and choose it as the speech-to-text step of an assistant.

## Optional

Web lookups for foods that are in no database are also off. They need a [SearXNG](https://docs.searxng.org/) address in `SOL_HABITS_SEARXNG_URL`.

| Feature | Needs | Settings in `apps/habit-tracker/.env` |
| --- | --- | --- |
| Tasks | [Vikunja](https://vikunja.io), in `apps/vikunja` | `SOL_HABITS_VIKUNJA_TOKEN`, `SOL_HABITS_VIKUNJA_PUBLIC_URL`, `SOL_HABITS_VIKUNJA_DEFAULT_PROJECT_ID` |
| School | Tasks, plus your Canvas calendar feed | `SOL_HABITS_CANVAS_FEED_URL`, `SOL_HABITS_SCHOOL_PROJECT` |
| Food | [SparkyFitness](https://github.com/CodeWithCJ/SparkyFitness), in `apps/sparkyfitness` | `SOL_HABITS_SPARKY_API_KEY` |
| Money | [Sure](https://github.com/we-promise/sure), in `apps/sure` | `SOL_HABITS_SURE_API_KEY`, `SOL_HABITS_SURE_HOST`, `SOL_HABITS_SURE_PUBLIC_URL` |

### School

Canvas gives every student a private calendar link (Calendar > Calendar Feed). Sol reads it at most every 15 minutes and makes one task for each assignment that is still due. A changed due date moves the task. A task you delete stays deleted. Reminders go out two days ahead and on the day, never between 22:00 and 08:00.

The feed does not say whether you submitted something, so you tick assignments off yourself. Treat the link like a password: anyone who has it can read your calendar.

### Money

The Manage tab shows net worth, balances and spending by category. Sol reads them from Sure with a read-only key, so nothing in Sol can change an account or move money. Linking banks happens in Sure, with your own Plaid keys, or you can add accounts there by hand.
