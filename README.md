# Sol

[![Tests](https://github.com/gibneyjp/sol-starter/actions/workflows/tests.yml/badge.svg)](https://github.com/gibneyjp/sol-starter/actions/workflows/tests.yml)

A self-hosted phone app for running a day: habits, routines, tasks, gym, deep work, grades, money and the lights. It is a Python API on PostgreSQL, a Home Assistant integration, and a web app with no framework.

**[Open the live demo](https://gibneyjp.github.io/sol-starter/)**. It is the real app with a fake server, running in your browser on invented data.

<p>
  <img src="docs/images/plan.png" width="24%" alt="Plan: today's grade, the next thing to do, and tiles for routines, habits, tasks and gym">
  <img src="docs/images/gym.png" width="24%" alt="Gym: the workout rotation and recent sessions">
  <img src="docs/images/money.png" width="24%" alt="Money: net worth, accounts and spending">
  <img src="docs/images/progress.png" width="24%" alt="Progress: grades and trends">
</p>

This is the public version of a private system I use every day. It has the same core code, with my devices, accounts and history replaced by samples.

## What it does

| Area | What you get |
| --- | --- |
| **Plan** | Habits with minimum versions, routines with steps, tasks, and one "do next" card |
| **Gym** | A workout rotation, set logging, drop sets, records, and weekly sets per muscle |
| **Deep work** | Timed sessions with a checklist and a short reflection afterwards |
| **Grades** | One grade a day from habits, routines, deep work and getting up on time |
| **Progress** | Week in review, year in grades, trends |
| **School** | Canvas assignments turned into tasks, with reminders |
| **Money** | Net worth, balances and spending, read from a self-hosted [Sure](https://github.com/we-promise/sure) |
| **Home** | Your rooms, scenes and climate, plus a sunrise alarm on one light |

Tasks, food, school and money each need one more service or a link. Sol runs without them. [docs/features.md](docs/features.md) says what each one needs.

## How it fits together

```mermaid
flowchart LR
    Phone["Phone or browser"] --> HA["Home Assistant<br>Sol panel + sol_habits integration"]
    HA --> Devices["Lights, sensors, blinds"]
    HA -->|"token, loopback only"| API["Habit API<br>FastAPI"]
    API --> DB[("PostgreSQL")]
    Worker["Scheduler worker"] --> DB
    API -.->|optional| Vikunja["Vikunja<br>tasks"]
    API -.->|optional| Sparky["SparkyFitness<br>food"]
    API -.->|optional| Sure["Sure<br>money, read only"]
    Canvas["Canvas calendar feed"] -.->|optional| API
```

The phone never holds a token for any of these. Home Assistant signs you in and passes a fixed list of commands to the API. [docs/architecture.md](docs/architecture.md) has the details, and [docs/decisions](docs/decisions) has the reasons behind the bigger choices.

## Where to look in the code

**Requests that are safe to repeat.** A phone on bad Wi-Fi sends things twice. Writes carry an idempotency key, so a repeat returns the first result ([actions.py](apps/habit-tracker/app/services/actions.py)). Two requests creating the same row at once both get the winner's row, which is tested with real PostgreSQL locks ([test_concurrent_creates.py](apps/habit-tracker/tests/test_concurrent_creates.py)).

**Contracts shared by both languages.** The API is Python and the app is JavaScript. The shape of each main response is one JSON file, [checked against the API](apps/habit-tracker/tests/test_dashboard_contract.py) on one side and [against the app](tests/sol-app/dashboard-contract.test.mjs) on the other, so neither can drift alone.

**A layout that holds still.** Rows that move while you reach for them cause wrong taps. A screen fixes its order when it opens and keeps it for the visit ([the decision](docs/decisions/0005-nothing-moves-under-a-finger.md)). [Scripted runs in Chrome](tests/sol-app/run-demos.mjs) tap through the app and measure that nothing shifted.

**Less data on each refresh.** The app sends the version of the day it already has. If nothing changed, the answer is a few bytes, and a running timer sends only the timer ([websocket.py](homeassistant/custom_components/sol_habits/websocket.py)).

**Tokens stay on the server.** The browser uses the Home Assistant session it is signed in with and can only send a fixed list of commands. The API listens on `127.0.0.1`, its database role cannot change the schema, and its containers run read-only without extra privileges ([compose.yaml](apps/habit-tracker/compose.yaml)).

## Run it

**The demo.** You need Python and nothing else.

```sh
git clone https://github.com/gibneyjp/sol-starter.git
cd sol-starter
python3 -m http.server 8000
```

Then open <http://localhost:8000/demo/>.

**The real thing.** You need a computer that stays on (a Raspberry Pi 5 is plenty), Docker, and Home Assistant. Follow [docs/setup.md](docs/setup.md). [AGENTS.md](AGENTS.md) has the rules for a coding agent, if you use one.

**The tests.** You need Node 22 or newer and Python 3.12 or newer.

```sh
npm ci
python3 -m venv apps/habit-tracker/.venv
apps/habit-tracker/.venv/bin/pip install -e 'apps/habit-tracker[dev]'
sh tests/run-all.sh
```

| What | How | In CI |
| --- | --- | --- |
| Habit API | About 490 pytest tests | On SQLite and PostgreSQL |
| Home Assistant integration and automations | About 155 pytest tests | Yes |
| App logic | 22 test files on Node's own runner | Yes |
| The app in Chrome | 103 scripted runs, `npm run test:demos` | A short set |
| Installing it | The steps in the setup guide, up to a healthy API | Yes |

## Layout

```
apps/habit-tracker    The API, scheduler and database schema (Python, FastAPI, PostgreSQL)
apps/sol-app          The phone app's source (JavaScript, bundled with esbuild)
apps/vikunja          Optional: task store
apps/sparkyfitness    Optional: food and nutrition
apps/sure             Optional: accounts and spending
homeassistant         The integration, the built app, and example automations
demo                  The demo's front page
tests                 App tests and the fake server behind the demo
```

## Limits

- It is built for one person. There are no separate users.
- The integration's tests replace the parts of Home Assistant it uses with stand-ins. This public version has not been run inside a real Home Assistant yet.
- Turning voice recordings into text needs a program that is not included ([docs/features.md](docs/features.md)).

## License

[MIT](LICENSE). The fonts in `homeassistant/www/fonts` are under the SIL Open Font License, included next to them. The optional services are separate projects with their own licenses; this repository only has settings for running them.
