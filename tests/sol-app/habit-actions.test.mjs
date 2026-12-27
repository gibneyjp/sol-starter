// A habit check-off's Retry and Undo (panel/actions.js _habitAction, _undoHabit) with a stand-in
// panel whose _run records what would be sent: a Retry reuses its try's idempotency key, Undo
// puts back the status the habit had, and an Undo after the 4 AM rollover never makes
// yesterday's occurrence pending again.
// Usage: node tests/sol-app/habit-actions.test.mjs
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
globalThis.HTMLElement ||= class {};
globalThis.customElements ||= { get: () => undefined, define: () => {} };
const { ActionsMethods } = await import(
  pathToFileURL(resolve(root, "apps/sol-app/src/panel/actions.js")).href
);
const { solAppLogic: L } = await import(pathToFileURL(resolve(root, "apps/sol-app/src/logic.js")).href);

let failed = 0;
let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}\n  ${error.message.split("\n").join("\n  ")}`);
  }
};

function panel(status = "pending", { ok = true, isCurrent = true } = {}) {
  const p = Object.create(ActionsMethods.prototype);
  const runs = [];
  let n = 0;
  Object.assign(p, {
    _busy: new Set(),
    _data: {
      habit_day: { is_current: isCurrent },
      today: [{ habit: { id: "h1", name: "Drink water" }, occurrence: { id: "o1", status } }],
    },
    _habitSource() {
      return this._data;
    },
    _key: (prefix, id) => `app-${prefix}-${id}-${++n}`,
    async _run(key, message, text, opts) {
      runs.push({ key, message, text, opts });
      return ok;
    },
    _showToast(text, action) {
      this.toast = { text, action };
    },
    _undoAction: (run) => ({ label: "Undo", run }),
    _mascotHop() {},
    _markCompleting() {},
  });
  return { p, runs };
}

await test("a Retry of a check-off sends the first try's idempotency key again", async () => {
  const { p, runs } = panel("pending", { ok: false });
  await p._habitAction("h1", "o1", "complete");
  await runs[0].opts.retry();
  await runs[1].opts.retry();
  assert.equal(runs.length, 3);
  assert.ok(runs[0].message.idempotency_key);
  assert.equal(runs[1].message.idempotency_key, runs[0].message.idempotency_key);
  assert.equal(runs[2].message.idempotency_key, runs[0].message.idempotency_key);
});

await test("a new tap (not a Retry) gets its own key", async () => {
  const { p, runs } = panel("pending", { ok: false });
  await p._habitAction("h1", "o1", "complete");
  await p._habitAction("h1", "o1", "complete");
  assert.notEqual(runs[1].message.idempotency_key, runs[0].message.idempotency_key);
});

await test("a Retry of an Undo reuses its key too", async () => {
  const { p, runs } = panel("completed", { ok: false });
  await p._undoHabit("o1", "Drink water", false, "pending", L.habitDay());
  await runs[0].opts.retry();
  assert.equal(runs[1].message.idempotency_key, runs[0].message.idempotency_key);
});

for (const [before, want] of [
  ["pending", "pending"],
  ["missed", "missed"],
  ["skipped", "skipped"],
  ["minimum_completed", "minimum_completed"],
  ["in_progress", "pending"],
  ["snoozed", "pending"],
  [undefined, "pending"],
]) {
  await test(`Undo of a done that replaced ${before} goes back to ${want}`, async () => {
    const { p, runs } = panel(before);
    await p._habitAction("h1", "o1", "complete");
    await p.toast.action.run();
    const undo = runs.at(-1).message;
    assert.equal(undo.type, "sol_habits/correct");
    assert.equal(undo.status, want);
  });
}

await test("Undo on a past day's list goes back to missed", async () => {
  const { p, runs } = panel("in_progress", { isCurrent: false });
  await p._habitAction("h1", "o1", "complete");
  await p.toast.action.run();
  assert.equal(runs.at(-1).message.status, "missed");
});

await test("Undo after the 4 AM rollover: yesterday's occurrence goes to missed, never pending", async () => {
  const { p, runs } = panel("completed");
  await p._undoHabit("o1", "Drink water", false, "pending", L.addDays(L.habitDay(), -1));
  assert.equal(runs.at(-1).message.status, "missed");
  await p._undoHabit("o1", "Drink water", false, "skipped", L.addDays(L.habitDay(), -1));
  assert.equal(runs.at(-1).message.status, "skipped", "a closed status is still put back");
});

await test("the Undo toast says reopened only for an open status", async () => {
  const { p, runs } = panel("completed");
  await p._undoHabit("o1", "Drink water", false, "pending", L.habitDay());
  assert.match(runs.at(-1).text, /reopened/);
  await p._undoHabit("o1", "Drink water", false, "skipped", L.habitDay());
  assert.match(runs.at(-1).text, /put back/);
});

console.log(`habit-actions: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
