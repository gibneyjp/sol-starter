# Setting up Sol

This guide is for a person working with a coding agent, but every step can be done by hand. Allow an evening for the core. Each step ends with a check; do not go on until it passes.

## Ask first

An agent should get answers to these before running anything:

1. What will Sol run on? It needs a computer that stays on, with a 64-bit ARM or x86 processor, about 2 GB of free memory, and Docker with the Compose plugin.
2. Is Home Assistant already running? If so, how was it installed, and where is its configuration folder?
3. What time zone are you in? Use the full name, such as `Europe/Madrid`.
4. How will you reach Home Assistant from your phone? Voice recording works only over HTTPS.
5. Which rooms and devices should appear on the Home tab? The entity names are in Home Assistant under Settings > Devices & services > Entities.
6. Which optional parts do you want later: tasks, school, food, money?

The commands below run on the server, from the folder you cloned.

## 1. The Habit API

Create its folders and private networks. The networks must exist even if you never add the optional services.

```sh
sudo mkdir -p /opt/sol /srv/sol/habit-tracker/postgresql /srv/sol/habit-tracker/inbox /srv/sol/habit-tracker/backups
sudo cp -R apps/habit-tracker /opt/sol/habit-tracker
sudo chown -R "$USER" /opt/sol /srv/sol/habit-tracker
# The two containers write as fixed users: PostgreSQL as 70, the API as 10001.
sudo chown 70:70 /srv/sol/habit-tracker/postgresql
sudo chown 10001:10001 /srv/sol/habit-tracker/inbox
for n in sol-sparky-bridge sol-finance; do docker network create --internal "$n"; done
docker network create sol-vikunja-bridge
```

Create the settings file, with your own time zone. The secrets are generated and never shown.

```sh
cd /opt/sol/habit-tracker
scripts/generate-env.sh --output "$PWD/.env" --timezone Europe/Madrid
scripts/preflight.sh --project-dir "$PWD" --env-file "$PWD/.env"
docker compose --env-file .env up --build -d
```

**Check:**

```sh
scripts/healthcheck.sh --project-dir "$PWD" --env-file "$PWD/.env"
```

It should print `Database, API, worker, and HTTP health checks passed.`

If something is not healthy, `docker compose --env-file .env logs --tail 50` says why. A permission error means one of the two `chown` lines above was missed.

Optional: import a few example habits. They arrive switched off.

```sh
docker compose --env-file .env exec habit-api python -m app.cli seed-examples --file config/templates/habits.yaml
```

## 2. Home Assistant

If you do not have it yet, follow [Home Assistant's own installation guide](https://www.home-assistant.io/installation/). Sol needs one where you can add files to the configuration folder and reach `127.0.0.1` on the host. The Container method with host networking works. If Home Assistant runs in its own virtual machine, it cannot reach the API on `127.0.0.1`, and you will need a private network between them.

Back up the configuration folder first. Then, with `HA` set to that folder:

```sh
HA=/path/to/homeassistant
mkdir -p "$HA/custom_components" "$HA/packages" "$HA/www"
cp -R homeassistant/custom_components/sol_habits "$HA/custom_components/"
cp homeassistant/packages/*.yaml "$HA/packages/"
cp -R homeassistant/www/fonts homeassistant/www/sol-app.js homeassistant/www/sol-app-loader.js "$HA/www/"
```

Merge the keys in `homeassistant/configuration/sol-habits.yaml` into `configuration.yaml`. If a `homeassistant:` or `packages:` key is already there, add to it. A second one would replace the first.

Add the token to `secrets.yaml` without showing it:

```sh
printf 'sol_habits_api_token: %s\n' "$(grep '^SOL_HABITS_API_TOKEN=' /opt/sol/habit-tracker/.env | cut -d= -f2-)" >> "$HA/secrets.yaml"
```

## 3. Make it yours

Go through these files in `$HA/packages`:

| File | Change |
| --- | --- |
| `sol_notify.yaml` | `mobile_app_your_phone` becomes your phone's action. Install the Home Assistant app on the phone first. |
| `sol_app.yaml` | The rooms and climate sensors under `config:` become yours. |
| `sol_wake.yaml` | `light.bedroom` becomes your bedside light, in two places. Delete the file if you do not want the alarm. |
| `sol_wake_calendar.yaml` | Nothing to change. Delete it if you do not want calendar events to move the alarm. |
| `sol_school.yaml` | Delete it if you will not use Canvas. |

**Check:** in Home Assistant, go to Developer tools > YAML and choose **Check configuration**. When it passes, restart Home Assistant.

Then open **Sol** in the sidebar, signed in as an administrator. The Plan tab should load with no error line at the bottom. Add a habit, tick it, close the app and open it again. The tick should still be there.

## 4. Before you rely on it

- **Back up.** `scripts/backup.sh` writes a database dump and `scripts/verify-backup.sh` proves it can be restored. Run the backup daily with cron or a systemd timer, and copy the result to another machine. Keep a protected copy of `.env` as well.
- **Stay private.** The API listens on `127.0.0.1` only. Leave it that way.
- **Set the alarm's numbers.** In the app, open the wake settings and set the sunrise length, brightness and snooze. A new install starts them at their lowest values.

## 5. Optional services

Each one follows the same pattern: copy its folder to `/opt/sol`, generate its `.env`, run its preflight and start it. Then create an account, turn sign-up off, make an API key, put the key in the Habit API's `.env`, and recreate the API with `docker compose --env-file .env up -d`.

The three scripts expect a private HTTPS address from [Tailscale Serve](https://tailscale.com/kb/1312/serve). If you use something else, change the address check in that service's scripts.

### Tasks (Vikunja)

```sh
sudo mkdir -p /srv/sol/vikunja/postgresql /srv/sol/vikunja/files /srv/sol/vikunja/backups
sudo cp -R apps/vikunja /opt/sol/vikunja && sudo chown -R "$USER" /opt/sol/vikunja
sudo chown 1000 /srv/sol/vikunja/files
cd /opt/sol/vikunja
scripts/generate-env.sh --output "$PWD/.env" --url https://server.example.ts.net:3006/
scripts/preflight.sh --project-dir "$PWD"
docker compose --project-directory "$PWD" --env-file .env -f compose/docker-compose.yml up -d
```

Create your account, then set `VIKUNJA_ENABLE_REGISTRATION=false` and start it again. In Vikunja's settings make an API token that can read projects and read and write tasks. Set `SOL_HABITS_VIKUNJA_TOKEN`, `SOL_HABITS_VIKUNJA_PUBLIC_URL` and `SOL_HABITS_VIKUNJA_DEFAULT_PROJECT_ID`.

### School (Canvas)

This needs tasks. Make a project in Vikunja called `School`, or set `SOL_HABITS_SCHOOL_PROJECT` to another name. In Canvas open Calendar > Calendar Feed, copy the link, and set `SOL_HABITS_CANVAS_FEED_URL`. Assignments appear within 15 minutes.

### Food (SparkyFitness)

Its scripts work the same way, in `apps/sparkyfitness`. For the first start, use `scripts/deploy.sh --project-dir "$PWD" --initial`. Then set `SOL_HABITS_SPARKY_API_KEY`.

### Money (Sure)

Its scripts work the same way, in `apps/sure`. Start it with `scripts/up.sh --project-dir "$PWD"`. Keep a copy of its `.env` somewhere safe, because without its encryption keys the database cannot be read. In Sure, make an API key with the **read** scope only. Set `SOL_HABITS_SURE_API_KEY`, `SOL_HABITS_SURE_HOST` (the name you open Sure by) and `SOL_HABITS_SURE_PUBLIC_URL`. Add `sure-web` to `SURE_ALLOWED_HOSTS` in Sure's own `.env` if it refuses the connection.

## Updating

Back up first. Copy the new `apps/habit-tracker` over the old one, leaving `.env` alone, and run `docker compose --env-file .env up --build -d`. Database changes apply on start. For the app alone, copy `sol-app.js` to `$HA/www`; the phone picks it up the next time it opens Sol.
