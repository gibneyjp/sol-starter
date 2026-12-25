# Sol

A phone app for running a day: habits, routines, tasks, gym, deep work, grades, money and the lights, on a small server at home.

Sol runs inside [Home Assistant](https://www.home-assistant.io/), so there is no app store and no cloud account. The phone opens one page. Everything it shows comes from a service and a database you own.

**[Open the live demo](https://gibneyjp.github.io/sol-starter/)**. It runs in the browser on invented data, with nothing to install.

<p>
  <img src="docs/images/plan.png" width="24%" alt="Plan: today's grade, the next thing to do, and tiles for routines, habits, tasks and gym">
  <img src="docs/images/gym.png" width="24%" alt="Gym: the workout rotation and recent sessions">
  <img src="docs/images/money.png" width="24%" alt="Money: net worth, accounts and spending">
  <img src="docs/images/progress.png" width="24%" alt="Progress: grades and trends">
</p>

## About this repository

This is the public version of a private system I use every day. The private one has my own devices, accounts and history in it. This one has the same core code with those removed, sample devices in their place, and a guide for setting it up somewhere else.

It is a starting point, not a finished product. Expect to adapt it to your house, and expect that to be easier with a coding agent. [AGENTS.md](AGENTS.md) and [docs/setup.md](docs/setup.md) are written for one.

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

## Try it

**The demo, on your computer.** You need Python and nothing else.

```sh
git clone https://github.com/gibneyjp/sol-starter.git
cd sol-starter
python3 -m http.server 8000
```

Then open <http://localhost:8000/tests/sol-app/preview/index.html>.

**The real thing.** You need a computer that stays on (a Raspberry Pi 5 is plenty), Docker, and Home Assistant. Follow [docs/setup.md](docs/setup.md), or open this folder in a coding agent and say:

> Read AGENTS.md and docs/setup.md, then help me set up Sol. Ask me what you need to know first.

## Layout

```
apps/habit-tracker    The API, scheduler and database schema (Python, FastAPI, PostgreSQL)
apps/sol-app          The phone app's source (plain JavaScript, no framework)
apps/vikunja          Optional: task store
apps/sparkyfitness    Optional: food and nutrition
apps/sure             Optional: accounts and spending
homeassistant         The integration, the built app, and example automations
tests                 App tests, the demo page, and configuration checks
```

## Tests

```sh
sh tests/run-all.sh
```

This needs Node, Ruby and Python. The API tests also need the environment described in [apps/habit-tracker](apps/habit-tracker/README.md), and are skipped without it.

## License

[MIT](LICENSE). The fonts in `homeassistant/www/fonts` are under the SIL Open Font License, included next to them. The optional services are separate projects with their own licenses; this repository only has settings for running them.
