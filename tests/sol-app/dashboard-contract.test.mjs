// The dashboard read (lean, "unchanged") and the many-habit history read against the shared
// contract, tests/sol-app/dashboard-contract.json, which
// apps/habit-tracker/tests/test_dashboard_contract.py also reads (the integration's client
// against the real Habit API, batched and one by one). This checks:
//   1. the app's messages have exactly the contract's keys, and an older app (type only)
//      is still a message the integration's schema takes;
//   2. the app takes a full, a lean and an "unchanged" answer apart as the contract describes;
//   3. the integration's schemas accept exactly the contract's keys;
//   4. the preview's fake answers lean and known the way the integration does.
// Usage: node tests/sol-app/dashboard-contract.test.mjs [path/to/sol-app.js]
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
const C = JSON.parse(readFileSync(resolve(here, "dashboard-contract.json"), "utf8"));
const keys = (o) => Object.keys(o).sort();

// ---- 1. The app's messages -----------------------------------------------------------------
assert.equal(L.dashMessage(true).type, C.command);
assert.deepEqual(keys(L.dashMessage(false)), C.old_app_sends);
assert.deepEqual(keys(L.dashMessage(true)), C.app_sends);
assert.deepEqual(keys(L.dashMessage(true, "abc.def")), C.app_sends_with_a_copy);
// A version is only ever sent with lean.
assert.deepEqual(keys(L.dashMessage(false, "abc.def")), C.old_app_sends);
for (const k of C.app_sends_with_a_copy) assert.ok(C.keys.includes(k), `app sends ${k}, not in the contract`);
assert.equal(L.isRead(C.command), true);
assert.equal(L.isRead(C.history_command), true);
const bundle = readFileSync(file, "utf8");
const many = bundle.match(/\{\s*type: "sol_habits\/habit_history",\s*habit_ids: [^}]*\}/)?.[0] || "";
assert.deepEqual(
  [...many.matchAll(/(\w+):/g)].map((m) => m[1]).sort(),
  C.history_many_sends,
  "the app's many-habit history message",
);
assert.ok(bundle.includes(`?.${C.history_many_answer}`), "the app reads the histories from the answer");

// ---- 2. The app's reading of an answer -----------------------------------------------------
const full = Object.fromEntries(
  C.answer_keys.map((k) => [
    k,
    k === "habit_day" ? { day: "2026-12-14", current_day: "2026-12-14", is_current: true, features: [] } : [],
  ]),
);
let got = L.dashAnswer(full);
assert.deepEqual([got.unchanged, got.version, got.hasDeepWork], [false, null, false]);
assert.deepEqual(keys(got.data), C.answer_keys);
const lean = {
  ...full,
  inbox: { lean: true, items: [] },
  deep_work: { day: "2026-12-14", sessions: [] },
  version: "aa.bb",
};
assert.deepEqual(keys(lean), [...C.answer_keys, ...C.lean_adds].sort());
got = L.dashAnswer(lean);
assert.deepEqual([got.unchanged, got.version, got.hasDeepWork], [false, "aa.bb", true]);
// The data kept on screen and on the phone is the dashboard alone: no version, no deep work.
assert.deepEqual(keys(got.data), C.answer_keys);
assert.deepEqual(keys(got.data.inbox), C.lean_inbox_keys);
got = L.dashAnswer({ unchanged: true, version: "aa.bb" });
assert.deepEqual(keys({ unchanged: true, version: "aa.bb" }), C.unchanged_keys);
assert.deepEqual([got.unchanged, got.version, got.hasDeepWork, got.data], [true, "aa.bb", false, null]);
got = L.dashAnswer({
  unchanged: true,
  version: "aa.cc",
  [C.unchanged_may_add]: { day: "2026-12-14", sessions: [{}] },
});
assert.deepEqual([got.unchanged, got.hasDeepWork, got.deepWork.sessions.length], [true, true, 1]);
// Deep work that could not be read comes as null: the app then reads it by itself.
got = L.dashAnswer({ ...lean, deep_work: null });
assert.deepEqual([got.hasDeepWork, got.deepWork], [true, null]);

// ---- 3. The integration --------------------------------------------------------------------
const ws = readFileSync(resolve(root, "homeassistant/custom_components/sol_habits/websocket.py"), "utf8");
const schemaOf = (command) => {
  const schema = [...ws.matchAll(/websocket_command\(\s*\{([\s\S]*?)\}\s*\)\s*\n/g)]
    .map((m) => m[1])
    .find((s) => s.includes(`f"{DOMAIN}/${command.replace("sol_habits/", "")}"`));
  assert.ok(schema, `websocket.py has the ${command} schema`);
  return schema;
};
const schemaKeys = (schema) =>
  [...schema.matchAll(/vol\.(?:Required|Optional|Exclusive)\("([a-z_]+)"/g)].map((x) => x[1]).sort();
const dash = schemaOf(C.command);
assert.deepEqual(schemaKeys(dash), C.keys);
// Only `type` is required, so an older Sol app (a cached bundle) still loads.
assert.deepEqual(
  [...dash.matchAll(/vol\.Required\("([a-z_]+)"/g)].map((x) => x[1]),
  C.old_app_sends,
);
assert.deepEqual(schemaKeys(schemaOf(C.history_command)), C.history_keys);
assert.ok(
  ws.includes(`{"${C.history_many_answer}": histories}`),
  "the integration answers histories under the contract's key",
);
assert.ok(ws.includes('{"unchanged": True, "version": version}'), "the integration's unchanged answer");
const client = readFileSync(
  resolve(root, "homeassistant/custom_components/sol_habits/api_client.py"),
  "utf8",
);
const reads = client.slice(client.indexOf("reads = ["), client.indexOf("(\n            habit_day,"));
assert.equal(
  (reads.match(/, (True|False)\)/g) || []).length,
  C.batch_reads,
  "the dashboard's reads, deep work included",
);

// ---- 4. The preview's fake -----------------------------------------------------------------
const preview = readFileSync(resolve(here, "preview/index.html"), "utf8");
for (const piece of [
  "if (msg.lean || msg.known)",
  "{ unchanged: true, version }",
  "{ unchanged: true, version, deep_work }",
  "inbox = { lean: true, items:",
  "if (msg.habit_ids)",
]) {
  assert.ok(preview.includes(piece), `the preview's fake has: ${piece}`);
}

console.log("dashboard contract: ok");
