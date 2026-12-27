# Architecture

Sol is three pieces on one computer, plus optional services beside them.

| Piece | Where | Job |
| --- | --- | --- |
| Sol app | `apps/sol-app`, built to `homeassistant/www/sol-app.js` | The page on the phone. Plain JavaScript, no framework, no token of its own. |
| Integration | `homeassistant/custom_components/sol_habits` | Runs inside Home Assistant. Passes a fixed list of commands from the page to the API, and exposes sensors that automations can use. |
| Habit API | `apps/habit-tracker` | FastAPI service, scheduler worker and PostgreSQL. Owns everything about you: habits, routines, workouts, sessions, grades. |

Home Assistant owns devices. The Habit API owns personal data. Neither reads the other's database.

## A tap, end to end

1. You tick a habit. The app sends `sol_habits/action` over Home Assistant's WebSocket, using the session you are signed in with.
2. The integration checks you are an administrator, checks the fields, and calls the API on `127.0.0.1` with a token from `secrets.yaml`.
3. The API appends an event, updates the occurrence, and answers.
4. The app redraws from that answer. If the connection was down, it says so instead of pretending.

Every write carries an idempotency key, so a repeated request does nothing the second time.

## Data rules

- **Events are append-only.** A correction adds an event. It does not edit the old one.
- **The day ends at 4:00 AM,** not midnight, because that is when a late night ends. `SOL_HABITS_HABIT_DAY_ROLLOVER_TIME` changes it. "Today" always means the open habit day.
- **Times are stored in UTC** with a named time zone, so daylight saving changes do not move a habit.
- **Grades and statistics are computed when read.** Only hand-set grades are stored.
- **Two database roles.** Migrations run as the owner. The app's role can read and write rows but cannot change the schema.

## Network

- The API and each optional service publish their ports on `127.0.0.1` only. PostgreSQL publishes none.
- The API reaches Vikunja, SparkyFitness and Sure over private Docker networks created once during setup. Each service joins only its own.
- Tokens for those services live in the API's `.env`. Home Assistant and the phone never see them.

## The app

Source is split by screen under `apps/sol-app/src/panel`. Pure logic (sorting, dates, figures) is in `logic.js` and the `*-stats.js` files, which run under Node for tests. `build.mjs` bundles everything into one file with esbuild. That file is committed, so installing Sol needs no Node.

`sol-app-loader.js` imports the app under its current fingerprint. Home Assistant caches files for 31 days, so without it a phone would keep an old version. With it, copying a new `sol-app.js` to the server is a deployment.

Contracts in `tests/sol-app/*-contract.json` hold the exact shape of each response. The Python tests check that the API produces it, and the JavaScript tests check that the app can read it.
