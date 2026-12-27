// The habit check-off message and backdating ("Done earlier…") against the shared contract.
//
// tests/sol-app/habit-action-contract.json is read here and by
// apps/habit-tracker/tests/test_habit_action_contract.py, which sends the same times to the real
// Habit API. This checks:
//   1. the app turns each picked clock time into the contract's occurred_at, across the 04:00
//      boundary (01:30 in the habit day of the 9th is the 10th), and refuses a future time;
//   2. the app's message has exactly the contract's keys (occurred_at only when backdated);
//   3. the integration's sol_habits/action schema accepts exactly the contract's keys, announces
//      the feature, and sends a backdated check-off as source "dashboard".
// Usage: node tests/sol-app/habit-action-contract.test.mjs [path/to/sol-app.js]

// The contract's times are UTC-5 in winter and UTC-4 in summer; set before any Date is made.
process.env.TZ = "EST5EDT";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => undefined, define: () => {} };

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const file =
  process.argv[2] && !process.argv[2].startsWith("-")
    ? process.argv[2]
    : resolve(root, "homeassistant/www/sol-app.js");
const { solAppLogic: L } = await import(pathToFileURL(file).href);
const contract = JSON.parse(readFileSync(resolve(here, "habit-action-contract.json"), "utf8"));
const now = new Date(contract.now);

// ---- 1. Picked times ---------------------------------------------------------------------------
for (const c of contract.accepted) {
  const got = L.backdateTime(c.day, c.clock, now);
  assert.equal(got.error, undefined, `${c.day} ${c.clock}: ${got.error}`);
  assert.equal(got.occurredAt, c.occurred_at, `${c.day} ${c.clock}`);
  assert.equal(got.at.getTime(), Date.parse(c.occurred_at));
}
for (const c of contract.refused) {
  assert.equal(
    L.backdateTime(c.day, c.clock, now).error,
    "That time hasn't come yet.",
    `${c.day} ${c.clock}`,
  );
}
assert.ok(L.backdateTime("2026-12-10", "", now).error);
assert.ok(L.backdateTime("2026-12-10", "25:00", now).error);
assert.ok(L.backdateTime(null, "08:00", now).error);
// Summer time: the offset is the one in force at that moment.
assert.equal(L.backdateTime("2026-07-01", "08:00", now).occurredAt, "2026-07-01T08:00:00-04:00");

// ---- 2. The app's message ----------------------------------------------------------------------
const plain = L.habitActionMessage("h", "o", "complete", "key-12345678");
assert.equal(plain.type, contract.command);
assert.deepEqual(Object.keys(plain).sort(), contract.app_sends);
const late = L.habitActionMessage("h", "o", "complete", "key-12345678", contract.accepted[0].occurred_at);
assert.deepEqual(Object.keys(late).sort(), [...contract.app_sends, contract.backdate_adds].sort());
assert.equal(late.occurred_at, contract.accepted[0].occurred_at);
for (const k of Object.keys(late))
  assert.ok(contract.keys.includes(k), `app sends ${k}, not in the contract`);
// The option is offered only when the feature is announced.
const bundle = readFileSync(file, "utf8");
assert.ok(
  bundle.includes(`.includes("${contract.feature}")`),
  "the app checks habit_day.features for the feature",
);

// ---- 3. The integration ------------------------------------------------------------------------
const ws = readFileSync(resolve(root, "homeassistant/custom_components/sol_habits/websocket.py"), "utf8");
const schema = [...ws.matchAll(/websocket_command\(\s*\{([\s\S]*?)\}\s*\)\s*\n/g)]
  .map((m) => m[1])
  .find((s) => s.includes('f"{DOMAIN}/action"'));
assert.ok(schema, "websocket.py has the sol_habits/action schema");
const wsKeys = [...schema.matchAll(/vol\.(?:Required|Optional)\("([a-z_]+)"/g)].map((x) => x[1]).sort();
assert.deepEqual(wsKeys, contract.keys);
assert.match(ws, new RegExp(`HABIT_FEATURES = \\(([^)]*"${contract.feature}"[^)]*)\\)`));
const client = readFileSync(
  resolve(root, "homeassistant/custom_components/sol_habits/api_client.py"),
  "utf8",
);
assert.ok(
  client.includes(`"source": "${contract.backdated_source}" if occurred_at else "home_assistant"`),
  "a backdated check-off is sent as dashboard",
);

console.log("habit action contract: ok");
