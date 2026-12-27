// The gym set queue's sends (panel/gym.js _gymFlush, _gymQueueEdit, _gymQueueAfter) driven with a
// stand-in panel and a scripted Sol: what goes out, in what order, and what happens to a change
// the user saves while a set is on its way.
// Usage: node tests/sol-app/gym-queue.test.mjs
// GYM_SRC: another copy of panel/gym.js (beside it, for its imports), to show a check fails
// without its fix.
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
globalThis.HTMLElement ||= class {};
globalThis.customElements ||= { get: () => undefined, define: () => {} };
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const { GymMethods } = await import(
  pathToFileURL(resolve(root, process.env.GYM_SRC || "apps/sol-app/src/panel/gym.js")).href
);

let failed = 0;
let passed = 0;
const test = async (name, fn) => {
  store.clear();
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}\n  ${error.message.split("\n").join("\n  ")}`);
  }
};

// Sol as the queue sees it: one workout in progress; gym_set_add adds a set once per key (the
// real service's idempotency) and answers the workout. `script` decides each send: "ok", or
// "lost" (the request never reached Sol: a timeout), or "landed-lost" (Sol saved it, the answer
// was lost). A hook runs while a send is in flight, where a test saves the user's change.
function sol() {
  const w = { id: "w1", exercises: [] };
  let n = 0;
  const sets = () => w.exercises.flatMap((e) => e.sets);
  const add = (m) => {
    if (sets().some((s) => s.key === m.idempotency_key)) return;
    let ex = w.exercises.find((e) => e.exercise.id === m.exercise_id);
    if (!ex) w.exercises.push((ex = { exercise: { id: m.exercise_id }, sets: [] }));
    ex.sets.push({
      id: `s${++n}`,
      key: m.idempotency_key,
      exercise_id: m.exercise_id,
      weight: m.weight,
      reps: m.reps,
      reps_left: m.reps_left ?? null,
      reps_right: m.reps_right ?? null,
    });
  };
  const view = () =>
    JSON.parse(
      JSON.stringify({
        ...w,
        exercises: w.exercises.map((e) => ({ ...e, sets: e.sets.map(({ key, ...s }) => s) })),
      }),
    );
  return { w, sets, add, view };
}

// `features`: the Gym read's (set_time: the integration forwards performed_at). `timeSchema`
// false: the integration's strict schema refuses performed_at with invalid_format, as an
// older one does.
function panel(
  server,
  script,
  during = {},
  { features = ["drop_sets", "set_log", "set_time"], timeSchema = true } = {},
) {
  const p = Object.create(GymMethods.prototype);
  const log = { sent: [], updates: [], toasts: [] };
  let call = 0;
  Object.assign(p, {
    _busy: new Set(),
    _gymS: { data: { active: server.view(), features } },
    _connGen: 1,
    _gymQueueTimer: 1, // no 5 s timer in a test: _gymQueueWait only marks the entries
    _offline: () => false,
    _queueRender() {},
    _haptic() {},
    _gymFinishCancel() {},
    _gymOrphanDone() {},
    _runFailed() {},
    _errorMessage: (e) => e?.message || String(e),
    _showToast(t) {
      log.toasts.push(t);
    },
    _gymUpdateSet(id, weight, reps, sides) {
      log.updates.push({ id, weight, reps, sides });
    },
    _gymTake(res) {
      this._gymS.data.active = res;
    },
    async _send(msg) {
      const i = call++;
      log.sent.push({
        weight: msg.weight,
        reps: msg.reps,
        key: msg.idempotency_key,
        at: "performed_at" in msg,
      });
      if (!timeSchema && "performed_at" in msg)
        throw Object.assign(new Error("extra keys not allowed @ data['performed_at']"), {
          code: "invalid_format",
        });
      if (during[i]) await during[i](p);
      const how = script[i] || "ok";
      if (how === "lost") throw Object.assign(new Error("Request timed out"), { code: "timeout" });
      server.add(msg);
      if (how === "landed-lost") throw Object.assign(new Error("Request timed out"), { code: "timeout" });
      return server.view();
    },
  });
  return { p, log };
}

const SET = {
  key: "k1",
  workout: "w1",
  exercise_id: "bench",
  weight: 185,
  reps: 5,
  reps_left: null,
  reps_right: null,
  exercise: { name: "Bench press" },
};
const resend = async (p) => {
  p._gymQueueNext = 0;
  await p._gymFlush();
};

await test("a set sends once and is dropped from the queue", async () => {
  const s = sol();
  const { p, log } = panel(s, []);
  await p._gymEnqueue({ ...SET });
  assert.equal(log.sent.length, 1);
  assert.deepEqual(p._gymQueue(), []);
  assert.equal(s.sets().length, 1);
});

await test("a change saved while the set is sending goes out as an update of the proven set", async () => {
  const s = sol();
  const { p, log } = panel(s, ["ok"], { 0: (q) => q._gymQueueEdit("k1", 190, 5) });
  await p._gymEnqueue({ ...SET });
  assert.deepEqual(log.updates, [{ id: "s1", weight: 190, reps: 5, sides: null }]);
  assert.deepEqual(log.toasts, []);
});

// The send in flight never reached Sol and failed; the user's correction was
// kept as `after`, the retry (not a first try, so no proven id) sent the old numbers, and the
// "saved before your change" toast dropped the correction although Sol never had the first version.
await test("a change saved while the send fails is carried by the retry", async () => {
  const s = sol();
  const { p, log } = panel(s, ["lost", "ok"], { 0: (q) => q._gymQueueEdit("k1", 190, 6) });
  await p._gymEnqueue({ ...SET });
  assert.equal(s.sets().length, 0, "the first send never reached Sol");
  assert.equal(p._gymQueue()[0]?.state, "waiting");
  await resend(p);
  assert.deepEqual(
    log.sent.map((x) => [x.weight, x.reps, x.key]),
    [
      [185, 5, "k1"],
      [190, 6, "k1"],
    ],
    "the retry carries the change, same key",
  );
  assert.deepEqual(
    s.sets().map((x) => [x.weight, x.reps]),
    [[190, 6]],
    "Sol holds the corrected set, once",
  );
  assert.deepEqual(log.updates, [], "no update needed");
  assert.deepEqual(log.toasts, [], "no 'saved before your change'");
  assert.deepEqual(p._gymQueue(), []);
});

// If the failed send did reach Sol (only its answer was lost), the retry's same key adds nothing
// and Sol keeps the old numbers: the app cannot prove which set it is, so it says so.
await test("a change saved while a send lands but its answer is lost: the user is told, nothing guessed", async () => {
  const s = sol();
  const { p, log } = panel(s, ["landed-lost", "ok"], { 0: (q) => q._gymQueueEdit("k1", 190, 6) });
  await p._gymEnqueue({ ...SET });
  await resend(p);
  assert.deepEqual(
    s.sets().map((x) => [x.weight, x.reps]),
    [[185, 5]],
    "one set, never a second",
  );
  assert.deepEqual(log.updates, [], "no update of a guessed id");
  assert.equal(log.toasts.length, 1);
  assert.match(log.toasts[0], /saved before your change/);
});

await test("the folded change survives a reload of the queue (it is in the saved numbers)", async () => {
  const s = sol();
  const { p } = panel(s, ["lost"], { 0: (q) => q._gymQueueEdit("k1", 190, 6) });
  await p._gymEnqueue({ ...SET });
  const saved = JSON.parse(store.get("sol-app:gym-queue"));
  assert.deepEqual([saved[0].weight, saved[0].reps], [190, 6]);
});

// Performed_at went on every set, and an integration without it refused them
// all (invalid_format counts as refused), Retry too. It goes only where the Gym read announces
// set_time; if a strict schema still refuses it, the set goes again at once without it, with the
// same key, and the rest of the connection's sets leave it off.
await test("no set_time in the Gym read: no performed_at, the set lands", async () => {
  const s = sol();
  const { p, log } = panel(s, [], {}, { features: ["drop_sets", "set_log"], timeSchema: false });
  await p._gymEnqueue({ ...SET, at: Date.now() });
  assert.deepEqual(
    log.sent.map((x) => x.at),
    [false],
  );
  assert.equal(s.sets().length, 1);
  assert.deepEqual(p._gymQueue(), []);
});

await test("set_time announced: performed_at is sent", async () => {
  const s = sol();
  const { p, log } = panel(s, []);
  await p._gymEnqueue({ ...SET, at: Date.now() });
  assert.deepEqual(
    log.sent.map((x) => x.at),
    [true],
  );
});

await test("performed_at refused anyway: the same key goes again without it, and the next set too", async () => {
  const s = sol();
  const { p, log } = panel(s, [], {}, { timeSchema: false });
  await p._gymEnqueue({ ...SET, at: Date.now() });
  assert.deepEqual(
    log.sent.map((x) => [x.key, x.at]),
    [
      ["k1", true],
      ["k1", false],
    ],
  );
  assert.equal(s.sets().length, 1, "the set landed once");
  assert.deepEqual(p._gymQueue(), [], "not left as Couldn't send");
  assert.deepEqual(log.updates, []);
  assert.deepEqual(log.toasts, [], "no 'saved before your change': the refused try never reached Sol");
  await p._gymEnqueue({ ...SET, key: "k2", at: Date.now() });
  assert.deepEqual(log.sent.at(-1), { weight: 185, reps: 5, key: "k2", at: false });
  assert.equal(s.sets().length, 2);
  // A new connection (an integration restarted) asks again.
  p._connGen = 2;
  await p._gymEnqueue({ ...SET, key: "k3", at: Date.now() });
  assert.deepEqual(
    log.sent.slice(-2).map((x) => [x.key, x.at]),
    [
      ["k3", true],
      ["k3", false],
    ],
  );
});

await test("any other invalid_format is still a refusal of the set: not resent", async () => {
  const s = sol();
  const { p, log } = panel(s, []);
  p._send = async (msg) => {
    log.sent.push({ key: msg.idempotency_key, at: "performed_at" in msg });
    throw Object.assign(new Error("Invalid weight for the set"), { code: "invalid_format" });
  };
  await p._gymEnqueue({ ...SET, at: Date.now() });
  assert.equal(log.sent.length, 1);
  assert.equal(p._gymQueue()[0]?.state, "failed");
  assert.notEqual(p._gymNoTimeGen, p._connGen, "set_time still on for the connection");
});

console.log(`gym-queue: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
