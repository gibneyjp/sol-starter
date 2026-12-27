// The preview's Gym fake against the real Gym API.
//
// tests/sol-app/gym-contract.json is recorded from the real Habit API by
// apps/habit-tracker/tests/test_gym_contract.py: the shape (keys and value kinds) of every answer
// the app gets. This runs the same session through tests/sol-app/preview/gym-fake.js and checks:
//   1. every answer has the same keys as the real one, and only value kinds the real one sends;
//   2. every field the app reads (APP_READS) is one the real API sends;
//   3. the fake accepts exactly the keys the integration's WebSocket schemas accept (websocket.py);
//   4. the fake's catalog entries match the real catalog (name, muscles, equipment);
//   5. the app's typed-set aliases (logic.js GYM_ALIASES) name real catalog exercises;
//   6. the fake's gym_set_log: the frozen contract's rules (finished workouts only, newest
//      first, drops carried with `drop_of`, records equal to gym_workout's, bests).
// Object keys shaped like ids (gym_set_log's `exercises` and `bests`) fold into one "<id>" key
// holding every value's shape merged, as test_gym_contract.py records them.
// Until the backend branch (gym_set_log in the API, the integration and gym-contract.json) is
// merged with the app's, the contract has no gym_set_log: the checks that need it say so and are
// skipped, and the fake may announce "set_log" and accept gym_set_log beyond the integration's
// schemas. Once gym-contract.json records gym_set_log every check is strict again by itself.
// Usage: node tests/sol-app/gym-contract.test.mjs [path/to/sol-app.js]

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const { createGymFake, GYM_COMMAND_KEYS, CATALOG } = await import(
  pathToFileURL(resolve(here, "preview/gym-fake.js"))
);

// ---- The same shape function as test_gym_contract.py ------------------------------------------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const kind = (v) => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean") return "bool";
  if (typeof v === "number") return "number";
  if (typeof v === "string")
    return UUID.test(v) ? "uuid" : DATE.test(v) ? "date" : DATETIME.test(v) ? "datetime" : "str";
  return Array.isArray(v) ? "list" : "obj";
};
const merge = (a, b) => {
  if (!a) return b || { t: [] };
  if (!b) return a;
  const out = { t: [...new Set([...a.t, ...b.t])].sort() };
  if (a.k || b.k) {
    out.k = {};
    for (const name of new Set([...Object.keys(a.k || {}), ...Object.keys(b.k || {})])) {
      const x = a.k ? (name in a.k ? a.k[name] : { t: ["absent"] }) : null;
      const y = b.k ? (name in b.k ? b.k[name] : { t: ["absent"] }) : null;
      out.k[name] = merge(x, y);
    }
  }
  if (a.e || b.e) out.e = merge(a.e, b.e);
  return out;
};
const contract = JSON.parse(readFileSync(resolve(here, "gym-contract.json"), "utf8"));
// Before the backend branch is merged (see the top of this file).
const LOG_RECORDED = "gym_set_log" in contract;
if (!LOG_RECORDED)
  console.log(
    "gym contract: gym-contract.json has no gym_set_log yet (backend branch not merged): its shape checks are skipped",
  );
const shape = (v) => {
  const t = kind(v);
  const out = { t: [t] };
  if (t === "obj") {
    out.k = {};
    for (const [k, x] of Object.entries(v)) {
      if (UUID.test(k)) out.k["<id>"] = merge(out.k["<id>"], shape(x));
      else out.k[k] = shape(x);
    }
  } else if (t === "list") {
    let e = null;
    for (const x of v) e = merge(e, shape(x));
    if (e) out.e = e;
  }
  return out;
};

// ---- 1. The fake through the same session ----------------------------------------------------
const today = "2026-11-18";
const fake = createGymFake({ today });
const got = {};
const call = (name, msg) => {
  const res = fake.handle({ type: `sol_habits/${name}`, ...msg });
  got[name] = merge(got[name], shape(res));
  return res;
};
const fail = (name, msg) => {
  try {
    fake.handle({ type: `sol_habits/${name}`, ...msg });
  } catch (error) {
    return error;
  }
  assert.fail(`${name} should have failed`);
};
let n = 0;
const key = () => `app-gym-test-${++n}-xxxxxxxx`;

const empty = createGymFake({ today, empty: true });
got.gym = shape(empty.handle({ type: "sol_habits/gym" }));
got.gym_set_log = shape(empty.handle({ type: "sol_habits/gym_set_log" }));
// The dashboard payload's `gym`, recorded by the backend as "gym_summary".
const summary = (f) => (got.gym_summary = merge(got.gym_summary, shape(f.summary())));
summary(empty);
const days = Object.fromEntries(call("gym", {}).day_types.map((d) => [d.name, d.id]));
const catalog = call("gym_exercises", {});
call("gym_exercises", { area: "chest", q: "press" });
// Hide a lift and bring it back; the list with hidden lifts included.
call("gym_exercise_archive", {
  exercise_id: catalog.find((e) => e.name === "Arnold press").id,
  archived: true,
});
assert.ok(call("gym_exercises", { include_archived: true }).some((e) => e.archived));
assert.ok(!call("gym_exercises", {}).some((e) => e.archived));
call("gym_exercise_archive", {
  exercise_id: catalog.find((e) => e.name === "Arnold press").id,
  archived: false,
});
const byName = Object.fromEntries(catalog.map((e) => [e.name, e.id]));
const custom = call("gym_exercise_save", {
  name: "Cable Y raise",
  primary: ["chest", "front_delts"],
  secondary: ["triceps"],
  equipment: "barbell",
});
call("gym_exercise_save", {
  exercise_id: custom.id,
  name: "Cable Y raise",
  primary: ["front_delts"],
  secondary: [],
});
let w = call("gym_workout_start", { day_type_id: days.Push, idempotency_key: key() });
summary(fake);
const setIds = [];
for (const [ex, weight, reps] of [
  [byName["Barbell bench press"], 185, 5],
  [byName["Barbell bench press"], 187.5, 4],
  [custom.id, 22.5, 10],
  [byName["Pull-up"], 0, 8],
]) {
  w = call("gym_set_add", { workout_id: w.id, exercise_id: ex, weight, reps, idempotency_key: key() });
  setIds.push(w.exercises.at(-1).sets.at(-1).id);
}
call("gym_set_update", { set_id: setIds[1], weight: 190, reps: 3 });
// Drop sets, as test_gym_contract.py: a drop names its main set by that set's key; a double
// drop is two drops of the same main set; an edit names the main set by id, or null.
{
  const bench = byName["Barbell bench press"];
  const curl = byName["Barbell curl"];
  const mainKey = key();
  const curlKey = key();
  let dropped;
  for (const [ex, weight, reps, own, dropOfKey] of [
    [bench, 195, 5, mainKey, null],
    [bench, 155, 6, key(), mainKey],
    [bench, 135, 8, key(), mainKey],
    [curl, 60, 8, curlKey, null],
    [curl, 40, 6, key(), curlKey],
  ]) {
    dropped = call("gym_set_add", {
      workout_id: w.id,
      exercise_id: ex,
      weight,
      reps,
      idempotency_key: own,
      ...(dropOfKey ? { drop_of_key: dropOfKey } : {}),
    });
  }
  const benchSets = dropped.exercises.find((g) => g.exercise.id === bench).sets;
  const [main, d1, d2] = benchSets.slice(-3);
  assert.deepEqual([main.drop_of, d1.drop_of, d2.drop_of], [null, main.id, main.id]);
  // One set wherever sets are counted; volume counts every rep.
  assert.equal(dropped.drop_count, 3);
  assert.equal(dropped.set_count, dropped.exercises.flatMap((g) => g.sets).length - 3);
  assert.equal(call("gym_set_update", { set_id: d2.id, drop_of: null }).drop_count, 2);
  assert.equal(call("gym_set_update", { set_id: d2.id, drop_of: main.id }).drop_count, 3);
  // A set is never lost over a bad parent on an add (another lift, a drop, a key nobody sent): it
  // is saved as an ordinary set. On an edit the same is refused.
  for (const bad of [curlKey, key()]) {
    const res = call("gym_set_add", {
      workout_id: w.id,
      exercise_id: bench,
      weight: 100,
      reps: 5,
      idempotency_key: key(),
      drop_of_key: bad,
    });
    const made = res.exercises.find((g) => g.exercise.id === bench).sets.at(-1);
    assert.deepEqual([made.weight, made.drop_of], [100, null]);
    call("gym_set_delete", { set_id: made.id });
  }
  // An add may name the main set by id instead (the phone no longer knows its key); the key wins
  // when both are sent; a bad id is as lenient as a bad key.
  const curlMain = dropped.exercises.find((g) => g.exercise.id === curl).sets[0];
  for (const [extra, want] of [
    [{ drop_of: main.id }, main.id],
    [{ drop_of: benchSets[0].id, drop_of_key: mainKey }, main.id],
    [{ drop_of: curlMain.id }, null],
    [{ drop_of: d1.id }, null],
  ]) {
    const res = call("gym_set_add", {
      workout_id: w.id,
      exercise_id: bench,
      weight: 100,
      reps: 5,
      idempotency_key: key(),
      ...extra,
    });
    const made = res.exercises.find((g) => g.exercise.id === bench).sets.find((x) => x.weight === 100);
    assert.equal(made.drop_of, want, JSON.stringify(extra));
    call("gym_set_delete", { set_id: made.id });
  }
  for (const [set, parent] of [
    [d2.id, curlMain.id],
    [d2.id, d1.id],
    [d2.id, d2.id],
    [main.id, benchSets[0].id],
  ])
    assert.equal(fail("gym_set_update", { set_id: set, drop_of: parent }).code, "sol_habits_api_error");
  // Deleting a main set removes its drops; deleting a drop leaves the main set.
  const afterDrop = call("gym_set_delete", { set_id: d1.id });
  assert.equal(
    afterDrop.exercises.find((g) => g.exercise.id === bench).sets.some((s) => s.id === main.id),
    true,
  );
  const afterMain = call("gym_set_delete", { set_id: main.id });
  assert.equal(
    afterMain.exercises
      .find((g) => g.exercise.id === bench)
      .sets.some((s) => [main.id, d2.id].includes(s.id)),
    false,
  );
  assert.equal(afterMain.drop_count, 1);
}
call("gym_set_delete", { set_id: setIds[0] });
call("gym", {});
call("gym_workout_update", { workout_id: w.id, note: "Felt strong" });
call("gym_workout_update", { workout_id: w.id, finish: true });
summary(fake);
const first = w.id;
w = call("gym_workout_start", { day_type_id: days.Pull, idempotency_key: key() });
for (const [ex, weight, reps] of [
  [byName["Barbell bench press"], 400, 5],
  [byName["Barbell curl"], 65, 10],
  [byName["Pull-up"], 0, 10],
]) {
  w = call("gym_set_add", { workout_id: w.id, exercise_id: ex, weight, reps, idempotency_key: key() });
}
call("gym_workout_update", { workout_id: w.id, finish: true });
call("gym_workout", { workout_id: w.id });
w = call("gym_workout_start", { day_type_id: null, name: "Custom workout", idempotency_key: key() });
call("gym_workout_update", { workout_id: w.id, day_type_id: days.Legs });
call("gym_workout_update", { workout_id: w.id, day_type_id: null });
for (const error of [
  fail("gym_workout_start", { day_type_id: null, idempotency_key: key() }),
  fail("gym_workout_update", { workout_id: first, reopen: true }),
]) {
  assert.equal(error.code, "gym_workout_active");
  assert.equal(error.message, w.id);
  got["error:gym_workout_active"] = shape({ code: error.code, message: error.message });
}
call("gym", {});
call("gym_workout_delete", { workout_id: w.id });
// The set log while a workout is in progress (it is left out) and after.
call("gym_set_log", {});
call("gym_workout_update", { workout_id: first, reopen: true });
call("gym_workout_update", { workout_id: first, finish: true });
call("gym_set_log", {});
call("gym_set_log", { from: today, to: today });
call("gym_history", { limit: 10 });
// The set log with a lift that is hidden now (archived lifts still come with their sets).
call("gym_exercise_archive", { exercise_id: byName["Barbell curl"], archived: true });
call("gym_set_log", {});
call("gym_exercise_archive", { exercise_id: byName["Barbell curl"], archived: false });
call("gym_heatmap", { from: "2026-11-12", to: "2026-11-20" });
call("gym_heatmap", {});
call("gym_reports", { weeks: 12 });
const overview = call("gym", {});
const sent = overview.day_types.slice(0, -1).map((d) => ({ ...d }));
sent[0].name = "Push day";
sent.push({ name: "Core", in_rotation: false, focus: [{ area: "core", exercises: 2 }] });
assert.equal(call("gym_day_types_save", { day_types: sent }).at(-1).name, "Core");
// An extra key fails, as Home Assistant's schema does.
assert.equal(fail("gym_set_delete", { set_id: setIds[2], workout_id: first }).code, "invalid_format");

// Fake ⊆ real: the same keys everywhere, and no value kind the real API never sends.
const problems = [];
const compare = (real, mine, path) => {
  for (const t of mine.t)
    if (!real.t.includes(t)) problems.push(`${path}: the fake sends ${t}, the API sends ${real.t.join("|")}`);
  if (real.k && mine.k) {
    for (const k of Object.keys(real.k))
      if (!(k in mine.k)) problems.push(`${path}.${k}: the API sends it, the fake doesn't`);
    for (const k of Object.keys(mine.k)) {
      if (!(k in real.k)) problems.push(`${path}.${k}: the fake sends it, the API doesn't`);
      else compare(real.k[k], mine.k[k], `${path}.${k}`);
    }
  }
  if (real.e && mine.e) compare(real.e, mine.e, `${path}[]`);
};
for (const name of Object.keys(contract)) {
  // gym_set_log is exercised whether or not it is recorded yet.
  if (!got[name]) problems.push(`${name}: not exercised against the fake`);
  else compare(contract[name], got[name], name);
}
assert.deepEqual(problems, [], `gym-fake.js differs from the real API:\n${problems.join("\n")}`);

// ---- 2. Every field the app reads exists in the real answers (panel/gym*.js) -----------------
const WORKOUT = [
  "id",
  "name",
  "auto_finished",
  "exercises[].exercise.equipment",
  "day_type_id",
  "habit_day",
  "started_at",
  "finished_at",
  "note",
  "minutes",
  "volume",
  "set_count",
  "muscle_load",
  "exercises[].exercise.id",
  "exercises[].exercise.name",
  "exercises[].exercise.primary",
  "exercises[].exercise.secondary",
  "exercises[].sets[].id",
  "exercises[].sets[].weight",
  "exercises[].sets[].reps",
  "exercises[].sets[].drop_of",
  "records[].exercise_id",
  "records[].kind",
  "records[].weight",
  "records[].reps",
];
const APP_READS = {
  gym: [
    "features",
    "day_types[].id",
    "day_types[].name",
    "day_types[].position",
    "day_types[].in_rotation",
    "day_types[].focus[].area",
    "day_types[].focus[].exercises",
    "day_types[].muscles",
    "next_day_type_id",
    "areas",
    "recent[].id",
    "recent[].name",
    "recent[].habit_day",
    "recent[].finished_at",
    "recent[].minutes",
    "recent[].volume",
    "recent[].set_count",
    "recent[].auto_finished",
    ...WORKOUT.filter((p) => !p.startsWith("records")).map((p) => `active.${p}`),
  ],
  gym_workout: WORKOUT,
  gym_workout_start: WORKOUT.filter((p) => !p.includes("[]")),
  gym_set_add: WORKOUT,
  gym_workout_update: WORKOUT,
  gym_exercises: [
    "[].id",
    "[].name",
    "[].primary",
    "[].secondary",
    "[].equipment",
    "[].custom",
    "[].last.weight",
    "[].last.reps",
    "[].last.date",
    "[].archived",
    "[].last_sets[].weight",
    "[].last_sets[].reps",
    "[].last_sets[].drop",
    "[].best.weight",
    "[].best.reps",
  ],
  gym_exercise_archive: ["id", "name", "archived", "custom"],
  gym_summary: [
    "active.id",
    "active.name",
    "active.set_count",
    "next_day_type.id",
    "next_day_type.name",
    "next_day_type.focus[].area",
    "next_day_type.focus[].exercises",
    "next_day_type.muscles",
    "week.workouts",
    "last.id",
    "last.name",
    "last.habit_day",
  ],
  gym_history: [
    "[].id",
    "[].name",
    "[].habit_day",
    "[].minutes",
    "[].volume",
    "[].set_count",
    "[].auto_finished",
  ],
  gym_exercise_save: ["id", "name", "primary", "secondary"],
  gym_day_types_save: [
    "[].id",
    "[].name",
    "[].position",
    "[].in_rotation",
    "[].focus[].area",
    "[].focus[].exercises",
    "[].muscles",
  ],
  // gym_heatmap is not read by the app; gym_reports only
  // for Plan → Gym's Personal records and the finished-workout sheet's records fallback.
  gym_reports: [
    "records[].exercise.id",
    "records[].exercise.name",
    "records[].kind",
    "records[].weight",
    "records[].reps",
    "records[].date",
  ],
  "error:gym_workout_active": ["code", "message"],
  // What panel/gym-log.js and gym-stats.js read.
  gym_set_log: [
    ...[
      "id",
      "day_type_id",
      "name",
      "habit_day",
      "started_at",
      "finished_at",
      "minutes",
      "auto_finished",
      "note",
    ].map((k) => `workouts[].${k}`),
    ...["id", "exercise_id", "position", "weight", "reps", "reps_left", "reps_right", "drop_of"].map(
      (k) => `workouts[].sets[].${k}`,
    ),
    ...["exercise_id", "set_id", "kind", "weight", "reps", "reps_left", "reps_right", "e1rm"].map(
      (k) => `workouts[].records[].${k}`,
    ),
    ...["name", "primary", "secondary", "equipment", "custom", "archived"].map((k) => `exercises.<id>.${k}`),
    ...["best", "heaviest"].flatMap((b) =>
      ["weight", "reps", "reps_left", "reps_right", "e1rm", "date"].map((k) => `bests.<id>.${b}.${k}`),
    ),
  ],
};
const at = (s, path) => {
  let cur = s;
  for (const part of path.split(/\.|(?=\[\])/).filter(Boolean)) {
    if (part === "[]") cur = cur?.e;
    else if (part.startsWith("[]")) cur = cur?.e?.k?.[part.slice(2)];
    else cur = cur?.k?.[part];
    if (!cur) return null;
  }
  return cur;
};
const unread = [];
for (const [name, paths] of Object.entries(APP_READS)) {
  if (name === "gym_set_log" && !LOG_RECORDED) continue;
  for (const p of paths) if (!at(contract[name], p)) unread.push(`${name}: ${p}`);
}
assert.deepEqual(unread, [], `the app reads fields the API doesn't send:\n${unread.join("\n")}`);

// ---- 3. The fake's accepted keys are the integration's schemas --------------------------------
const ws = readFileSync(resolve(root, "homeassistant/custom_components/sol_habits/websocket.py"), "utf8");
const schemas = {};
for (const m of ws.matchAll(/websocket_command\(\s*\{([\s\S]*?)\}\s*\)\s*\n/g)) {
  const type = m[1].match(/f"\{DOMAIN\}\/(gym[a-z_]*)"/)?.[1];
  if (!type) continue;
  schemas[type] = [...m[1].matchAll(/vol\.(?:Required|Optional)\("([a-z_]+)"/g)]
    .map((x) => x[1])
    .filter((k) => k !== "type")
    .sort();
}
const single = ws.match(/websocket_command\(\{vol\.Required\("type"\): f"\{DOMAIN\}\/gym"\}\)/);
if (single) schemas.gym = [];
const fakeKeys = Object.fromEntries(
  Object.entries(GYM_COMMAND_KEYS).filter(
    ([type]) => LOG_RECORDED || type !== "gym_set_log" || type in schemas,
  ),
);
assert.deepEqual(Object.keys(schemas).sort(), Object.keys(fakeKeys).sort());
for (const [type, keys] of Object.entries(fakeKeys))
  assert.deepEqual([...keys].sort(), schemas[type], `schema keys for ${type}`);

// ---- 4 and 5. The catalog -------------------------------------------------------------------
const real = JSON.parse(readFileSync(resolve(root, "apps/habit-tracker/app/gym_catalog.json"), "utf8"));
const realBy = new Map(real.map((e) => [e.name.toLowerCase(), e]));
// The long and early histories' catalog too (13 more lifts).
const longCatalog = createGymFake({ today, history: "long" }).handle({ type: "sol_habits/gym_exercises" });
assert.equal(longCatalog.length, CATALOG.length);
for (const e of [...catalog, ...longCatalog].filter((x) => !x.custom)) {
  const r = realBy.get(e.name.toLowerCase());
  assert.ok(r, `fake catalog: ${e.name} is not in gym_catalog.json`);
  assert.deepEqual(
    [e.primary, e.secondary, e.equipment],
    [r.primary, r.secondary, r.equipment],
    `fake catalog: ${e.name}`,
  );
}
// The module defines a custom element at load time; give it the minimum browser surface.
globalThis.HTMLElement ||= class {};
globalThis.customElements ||= { get: () => undefined, define: () => {} };
const app = process.argv[2] || resolve(root, "homeassistant/www/sol-app.js");
const { solAppLogic: L } = await import(pathToFileURL(app).href);
for (const target of new Set(Object.values(L.GYM_ALIASES)))
  assert.ok(realBy.has(target), `GYM_ALIASES names "${target}", which is not in the catalog`);
const realList = real.map((e, i) => ({
  id: `x${i}`,
  name: e.name,
  primary: e.primary,
  secondary: e.secondary,
}));
for (const [line, name] of [
  ["bench 185 for 5", "Barbell bench press"],
  ["ohp 95x8", "Barbell overhead press"],
  ["squat 225 x 5 x 3", "Back squat"],
  ["rdl 185 for 8", "Romanian deadlift"],
  ["pull ups for 10", "Pull-up"],
  ["dips x 12", "Chest dip"],
  ["curls 65 for 10", "Barbell curl"],
  ["incline db press 55 for 10", "Incline dumbbell press"],
  ["lateral raise 20 for 15", "Dumbbell lateral raise"],
  // Lines that the longer catalog would otherwise have moved to a shorter new name.
  ["pushdown 45 for 12", "Triceps pushdown"],
  ["deads 315 for 5", "Deadlift"],
  ["lat 130 for 10", "Lat pulldown"],
  ["lunges 40 for 10", "Reverse lunge"],
  ["sumo 315 for 3", "Sumo deadlift"],
  ["calf 90 for 15", "Seated calf raise"],
  ["front raise 20 for 12", "Dumbbell front raise"],
  ["hip adduction 100 for 12", "Hip adduction machine"],
  ["triceps extension 40 for 12", "Overhead cable triceps extension"],
  ["db triceps extension 40 for 12", "Overhead dumbbell triceps extension"],
  ["skull crushers 60 for 10", "Skull crusher"],
  // The new lifts.
  ["rope pushdown 40 for 12", "Rope pushdown"],
  ["rope 40 for 12", "Rope pushdown"],
  ["trap bar 315 for 5", "Trap bar deadlift"],
  ["spider curls 25 for 10", "Spider curl"],
  ["tricep dips x 10", "Parallel-bar triceps dip"],
]) {
  assert.equal(L.gymMatch(line, realList)?.exercise.name, name, line);
}

const older = createGymFake({ today, old: true });
assert.equal(older.summary(), null);
assert.ok(!("last_sets" in older.handle({ type: "sol_habits/gym_exercises" })[0]));
assert.throws(
  () => older.handle({ type: "sol_habits/gym_exercise_archive", exercise_id: catalog[0].id, archived: true }),
  (e) => e.code === "unknown_command",
);

// ---- Drop sets: what the fake announces, and the fake before them ------------------------
// `features` is what the integration can forward (websocket.py GYM_FEATURES) of the API's
// `api_features`; the app reads only `features`.
const announced = createGymFake({ today }).handle({ type: "sol_habits/gym" });
const forwards = [...(ws.match(/^GYM_FEATURES = \(([^)]*)\)/m)?.[1] || "").matchAll(/"([a-z_]+)"/g)].map(
  (m) => m[1],
);
assert.deepEqual(
  announced.features.filter((f) => LOG_RECORDED || f !== "set_log" || forwards.includes(f)),
  forwards,
  "the fake's features are the integration's GYM_FEATURES",
);
assert.ok(announced.features.every((f) => announced.api_features.includes(f)));
// The invented history has drops, so Last time and Progress → Gym have something to show: a drop
// follows its main set, `last` is a main set, and a drop point names the set it came from.
const lateral = createGymFake({ today })
  .handle({ type: "sol_habits/gym_exercises" })
  .find((e) => e.name === "Dumbbell lateral raise");
assert.deepEqual(lateral.last_sets.map((s) => s.drop).slice(-2), [false, true]);
assert.equal(lateral.last.weight, lateral.last_sets.filter((s) => !s.drop).at(-1).weight);
assert.ok(L.gymSetsLine(lateral.last_sets).includes(" ↘ "));
{
  const f = createGymFake({ today, empty: true });
  const send = (name, msg) => f.handle({ type: `sol_habits/${name}`, ...msg });
  const wk = send("gym_workout_start", { day_type_id: null, name: "Custom workout", idempotency_key: key() });
  const mainKey = key();
  send("gym_set_add", {
    workout_id: wk.id,
    exercise_id: lateral.id,
    weight: 25,
    reps: 6,
    idempotency_key: mainKey,
  });
  send("gym_set_add", {
    workout_id: wk.id,
    exercise_id: lateral.id,
    weight: 20,
    reps: 7,
    idempotency_key: key(),
    drop_of_key: mainKey,
  });
  send("gym_set_add", {
    workout_id: wk.id,
    exercise_id: lateral.id,
    weight: 15,
    reps: 9,
    idempotency_key: key(),
    drop_of_key: mainKey,
  });
  const done = send("gym_workout_update", { workout_id: wk.id, finish: true });
  assert.deepEqual(
    [done.set_count, done.drop_count, done.volume, done.muscle_load.side_delts],
    [1, 2, 25 * 6 + 20 * 7 + 15 * 9, 1],
  );
  const lift = send("gym_reports", { weeks: 12 }).lifts[0];
  // Main-lift progress ignores drops; the drop's own point is the first drop of the day's best set.
  assert.deepEqual(
    lift.points.map((p) => [p.weight, p.reps]),
    [[25, 6]],
  );
  assert.deepEqual(
    lift.drop_points.map((p) => [p.weight, p.reps, p.from_weight, p.from_reps]),
    [[20, 7, 25, 6]],
  );
  assert.equal(L.gymDropTrend(lift.drop_points).last.weight, 20);
  const again = send("gym_exercises", {}).find((e) => e.id === lateral.id);
  assert.deepEqual(
    [again.last.weight, again.best.weight, again.last_sets.map((s) => s.drop)],
    [25, 25, [false, true, true]],
  );
  assert.equal(f.summary().week.sets, 1);
}
// Before drop sets: nothing announced, no drop fields, and the new keys are refused as the old
// strict schemas refuse them (the app must never send them there).
const olderGym = older.handle({ type: "sol_habits/gym" });
assert.ok(!("features" in olderGym) && !("api_features" in olderGym));
assert.ok(!older.handle({ type: "sol_habits/gym_exercises" }).some((e) => "last_sets" in e));
const oldW = older.handle({
  type: "sol_habits/gym_workout_start",
  day_type_id: null,
  name: "Custom workout",
  idempotency_key: key(),
});
assert.ok(!("drop_count" in oldW));
assert.throws(
  () =>
    older.handle({
      type: "sol_habits/gym_set_add",
      workout_id: oldW.id,
      exercise_id: byName["Barbell curl"],
      weight: 60,
      reps: 8,
      idempotency_key: key(),
      drop_of_key: key(),
    }),
  (e) => e.code === "invalid_format",
);
const oldSet = older.handle({
  type: "sol_habits/gym_set_add",
  workout_id: oldW.id,
  exercise_id: byName["Barbell curl"],
  weight: 60,
  reps: 8,
  idempotency_key: key(),
}).exercises[0].sets[0];
assert.ok(!("drop_of" in oldSet));
assert.throws(
  () => older.handle({ type: "sol_habits/gym_set_update", set_id: oldSet.id, drop_of: null }),
  (e) => e.code === "invalid_format",
);
assert.throws(
  () =>
    older.handle({
      type: "sol_habits/gym_set_add",
      workout_id: oldW.id,
      exercise_id: byName["Barbell curl"],
      weight: 40,
      reps: 6,
      idempotency_key: key(),
      drop_of: oldSet.id,
    }),
  (e) => e.code === "invalid_format",
);
assert.ok(!older.handle({ type: "sol_habits/gym_reports", weeks: 12 }).lifts.some((l) => "drop_points" in l));

// ---- 6. The set log ---------------------------------------------------------------------
{
  // Announced, except by the backends before it; there it is an unknown command.
  assert.ok(announced.features.includes("set_log"));
  for (const opts of [{ old: true }, { nolog: true }]) {
    const f = createGymFake({ today, ...opts });
    assert.ok(
      !(f.handle({ type: "sol_habits/gym" }).features || []).includes("set_log"),
      JSON.stringify(opts),
    );
    assert.throws(
      () => f.handle({ type: "sol_habits/gym_set_log" }),
      (e) => e.code === "unknown_command",
      JSON.stringify(opts),
    );
  }
  assert.ok(
    createGymFake({ today, nolog: true }).handle({ type: "sol_habits/gym" }).features.includes("drop_sets"),
  );
  for (const history of ["default", "long", "early"]) {
    const f = createGymFake({ today, history, active: true });
    const send = (name, msg = {}) => f.handle({ type: `sol_habits/${name}`, ...msg });
    const log = send("gym_set_log");
    const finished = send("gym_history", { limit: 500 });
    // Finished workouts only (the one in progress is left out), newest first.
    assert.deepEqual(
      log.workouts.map((w) => w.id),
      finished.map((w) => w.id),
      history,
    );
    assert.ok(
      log.workouts.every((w) => w.finished_at),
      history,
    );
    assert.ok(
      log.workouts.every((w, i) => !i || log.workouts[i - 1].started_at >= w.started_at),
      history,
    );
    const drops = log.workouts.flatMap((w) => w.sets.filter((s) => s.drop_of));
    assert.ok(drops.length > 0, `${history}: the history has drops`);
    for (const w of log.workouts) {
      const full = send("gym_workout", { workout_id: w.id });
      // The same sets as gym_workout (every one, drops with their main set's id), in with_drops
      // order: each main set by position, then its drops; positions count within the workout.
      const flat = full.exercises.flatMap((g) => g.sets);
      assert.deepEqual(
        new Set(w.sets.map((s) => s.id)),
        new Set(flat.map((s) => s.id)),
        `${history} ${w.id}`,
      );
      for (const s of w.sets) {
        const g = flat.find((x) => x.id === s.id);
        assert.deepEqual(
          [s.exercise_id, s.weight, s.reps, s.reps_left, s.reps_right, s.drop_of],
          [g.exercise_id, g.weight, g.reps, g.reps_left, g.reps_right, g.drop_of],
        );
      }
      let lastMain = -1;
      for (const s of w.sets) {
        if (s.drop_of == null) {
          assert.ok(s.position > lastMain, "main sets by position");
          lastMain = s.position;
        } else
          assert.equal(
            w.sets
              .slice(0, w.sets.indexOf(s))
              .filter((x) => x.drop_of == null)
              .at(-1).id,
            s.drop_of,
            "a drop follows its main set",
          );
      }
      assert.equal(new Set(w.sets.map((s) => s.position)).size, w.sets.length);
      // Records: gym_workout's own.
      assert.deepEqual(w.records, full.records, `${history} ${w.id} records`);
      assert.deepEqual(
        [w.minutes, w.auto_finished, w.note, w.habit_day, w.day_type_id, w.name],
        [full.minutes, full.auto_finished, full.note, full.habit_day, full.day_type_id, full.name],
      );
    }
    // Every exercise the sets use, and its bests over main sets of every finished workout.
    const used = new Set(log.workouts.flatMap((w) => w.sets.map((s) => s.exercise_id)));
    assert.deepEqual(new Set(Object.keys(log.exercises)), used);
    assert.deepEqual(new Set(Object.keys(log.bests)), used);
    const catalogNow = send("gym_exercises");
    const e1 = (x) => L.gymE1rm(x.weight, x.reps);
    for (const id of used) {
      const mains = log.workouts.flatMap((w) =>
        w.sets
          .filter((s) => s.exercise_id === id && s.drop_of == null)
          .map((s) => ({ ...s, date: w.habit_day })),
      );
      const b = log.bests[id];
      assert.equal(b.best.e1rm, Math.max(...mains.map(e1)), `${history} best e1rm`);
      assert.equal(b.heaviest.weight, Math.max(...mains.map((s) => s.weight)), `${history} heaviest`);
      assert.equal(
        b.heaviest.reps,
        Math.max(...mains.filter((s) => s.weight === b.heaviest.weight).map((s) => s.reps)),
      );
      assert.ok(
        mains.some((s) => s.date === b.best.date && s.weight === b.best.weight && s.reps === b.best.reps),
      );
      // The best is a main set (never a drop), and bests.best equals gym_exercises' best when no workout is in progress for the lift.
      const c = catalogNow.find((e) => e.id === id);
      if (c?.best && !send("gym").active?.exercises.some((g) => g.exercise.id === id))
        assert.deepEqual(
          [c.best.weight, c.best.reps, c.best.date],
          [b.best.weight, b.best.reps, b.best.date],
          `${history} catalog best`,
        );
    }
    // from / to are inclusive Sol days.
    const mid = log.workouts[Math.floor(log.workouts.length / 2)].habit_day;
    assert.ok(send("gym_set_log", { from: mid }).workouts.every((w) => w.habit_day >= mid));
    assert.ok(send("gym_set_log", { to: mid }).workouts.every((w) => w.habit_day <= mid));
    assert.ok(send("gym_set_log", { from: mid, to: mid }).workouts.some((w) => w.habit_day === mid));
    assert.throws(
      () => send("gym_set_log", { since: mid }),
      (e) => e.code === "invalid_format",
    );
  }
}

console.log("gym contract: ok");
