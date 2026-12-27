// Every Sol Habits command the app sends is classed on purpose as a read or a write. A read never
// retires the 7 s Undo (panel/index.js _wrote, logic.js isRead); a command left out of isRead
// counts as a write, so a new read forgotten there would quietly take Undo away whenever it ran
// in the background. This test
// fails when a command is in neither list, or in both.
// Usage: node tests/sol-app/command-classes.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

globalThis.HTMLElement ||= class {};
globalThis.customElements ||= { get: () => undefined, define: () => {} };
globalThis.performance ||= { now: () => Date.now() };

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(here, "../../apps/sol-app/src");
const { solAppLogic: L } = await import(pathToFileURL(join(srcDir, "logic.js")).href);
const { SolAppPanel } = await import(pathToFileURL(join(srcDir, "panel/index.js")).href);

// The commands that change something (or after which an Undo could no longer mean what it said).
// A new command goes here only if it writes; a read goes in logic.js isRead.
const WRITES = new Set([
  "action",
  "capture_text",
  "capture_voice",
  "correct",
  "create",
  "delete",
  "deep_work_action",
  "deep_work_items",
  "deep_work_reflect",
  "deep_work_session",
  "deep_work_tasks_retry",
  "food_label",
  "gym_day_types_save",
  "gym_exercise_archive",
  "gym_exercise_save",
  "gym_set_add",
  "gym_set_delete",
  "gym_set_update",
  "gym_workout_delete",
  "gym_workout_start",
  "gym_workout_update",
  "rest_day",
  "routine_action",
  "routine_create",
  "routine_steps",
  "routine_update",
  "task_action",
  "task_create",
  "task_reschedule",
  "travel_clear",
  "travel_set",
  "update",
  "voice_proposal",
  "voice_retry",
  "wake_override",
  "wake_schedule",
]);

const files = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(dir, e.name));
    else if (e.name.endsWith(".js")) files.push(join(dir, e.name));
  }
};
walk(srcDir);
const used = new Set();
for (const f of files)
  for (const m of readFileSync(f, "utf8").matchAll(/sol_habits\/([a-z_]+)/g)) used.add(m[1]);
assert.ok(used.size > 40, `expected the app's commands, found ${used.size}`);

const unclassed = [];
const both = [];
for (const c of [...used].sort()) {
  const read = L.isRead(`sol_habits/${c}`);
  if (read && WRITES.has(c)) both.push(c);
  if (!read && !WRITES.has(c)) unclassed.push(c);
}
assert.deepEqual(
  unclassed,
  [],
  `classify these as a read (logic.js isRead) or a write (WRITES in this test): ${unclassed.join(", ")}`,
);
assert.deepEqual(both, [], `in both isRead and WRITES: ${both.join(", ")}`);
// A write named here that the app no longer sends is stale.
const stale = [...WRITES].filter((c) => !used.has(c));
assert.deepEqual(stale, [], `no longer sent, remove from WRITES: ${stale.join(", ")}`);

// The behaviour itself: through the real _send, a read leaves an Undo alone and a write retires it.
const P = SolAppPanel.prototype;
const undoAfter = async (type) => {
  const self = {
    _toast: "Pay rent done",
    _toastAction: { label: "Undo", run() {} },
    _toastAt: 1000,
    _userAt: 2000,
    _armToast() {},
    _renderToast() {},
    _hass: { callWS: async () => ({}) },
  };
  Object.setPrototypeOf(self, P);
  await P._send.call(self, { type });
  return !self._toastAction?.retired;
};
for (const c of used) {
  const read = L.isRead(`sol_habits/${c}`);
  assert.equal(
    await undoAfter(`sol_habits/${c}`),
    read,
    `${c}: a ${read ? "read must keep" : "write must retire"} the Undo`,
  );
}
for (const c of ["finance", "finance_analytics"]) assert.ok(L.isRead(`sol_habits/${c}`), `${c} is a read`);

console.log(`command-classes: ok (${used.size} commands, ${used.size - WRITES.size} reads)`);
