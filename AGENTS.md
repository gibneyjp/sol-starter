# Instructions for coding agents

Sol is a self-hosted life app that runs inside Home Assistant. If someone asks you to set it up, follow `docs/setup.md` from the top. If they ask you to change it, read `docs/architecture.md` first.

## Setting it up for someone

- Ask the questions at the top of `docs/setup.md` before you run anything. Do not guess their devices, time zone or server address.
- Look at what already runs on their server before you add to it. Never overwrite an existing Home Assistant configuration; merge into it, and back it up first.
- Create secrets with the `generate-env.sh` scripts. Never print a token, paste one into chat, or commit one. The user types their own passwords.
- Run each step's check before moving on. If a check fails, stop and say what failed.
- Leave the optional services off until the core works.

## Rules that keep it safe

- The Habit API listens on `127.0.0.1` only. Do not publish it to the network or the internet. For access away from home use a private network such as Tailscale, or Home Assistant's own remote access.
- Back up the database before a migration or an upgrade (`apps/habit-tracker/scripts/backup.sh`).
- Ask before restarting Home Assistant, changing a firewall or deleting data.
- Keep these out of Git: `.env`, `secrets.yaml`, Home Assistant's `.storage`, databases, backups and recordings.

## Changing the code

- The phone app is built. Edit `apps/sol-app/src`, then run `npm run build` (after `npm ci`). Never edit `homeassistant/www/sol-app.js` by hand.
- The app talks to the backend only through the `sol_habits/*` WebSocket commands. A new one needs the API route, the integration command, and a contract in `tests/sol-app/*-contract.json` that both sides test against.
- Schema changes need an Alembic migration in `apps/habit-tracker/migrations/versions`.
- Nothing on screen may move while someone is using it. Read `docs/decisions/0005-nothing-moves-under-a-finger.md` before changing a screen's layout.
- Notifications go to `notify.sol_phone`, defined once in `homeassistant/packages/sol_notify.yaml`.
- Run `sh tests/run-all.sh` before you call a change done, and report what it printed. For a change to a screen, also run `npm run test:demos`.
