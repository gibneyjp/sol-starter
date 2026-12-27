// An in-memory stand-in for the Gym commands of the Sol Habits integration, for the preview only.
// Invented history: 8 weeks of a six-day rotation (Push, Pull, Legs, Shoulders, Chest and back,
// Arms) on about 4 days a week, from a trimmed catalog of common lifts with their
// muscles. Deterministic (a seeded random), so the same URL always draws the same screen.
//
//   createGymFake({ today, empty, active, stale, old, nolog, history })
//     today   the Sol day (YYYY-MM-DD) the dashboard reports
//     empty   no history (the page's "No workouts yet")
//     active  start with a workout in progress (Push, two exercises logged)
//     stale   the workout in progress had its last set 3.5 hours ago ("Still going?"),
//             and one recent workout was finished automatically
//     old     answer like an early backend: no archived, last_sets, best,
//             auto_finished, no gym_exercise_archive and no include_archived (the app must cope);
//             and no drop sets: no `features`, `drop_of`, `drop_count`, `drop` or
//             `drop_points`, and `drop_of_key` / `drop_of` are refused as unknown keys; and
//             no set log
//     nolog   a backend with drop sets but no `set_log` feature, and
//             gym_set_log is an unknown command (Progress → Gym says Sol needs an update).
//             Without it the page's URL decides: ?gymnolog.
//     history which invented history: "default" (the 8 weeks above), "long" (16 weeks) or
//             "early" (3 weeks), both from gym-history.js. Without it the page's URL decides:
//             ?gymlong, ?gymearly. Those two use a longer catalog (13 more lifts) and their own
//             day types, and records by the backend's full rule (weight, e1rm and reps, against
//             every earlier workout).
//
// Drop sets: a set may be a drop of a main
// set (`drop_of`). A main set and its drops count as one set (set_count, muscle_load, weekly sets,
// balance, the heat map); volume counts every rep; last, best, records and the lift points come
// from main sets only. The history has a drop on every lateral raise and pushdown day.
// Set log: gym_set_log { from?, to? } answers the frozen contract: every finished
// workout in range, newest first, with its sets in the API's with_drops order (each main set by
// position, then its drops, `drop_of` set; `position` counts within the workout, as the
// backend's does), its records as gym_workout sends them, every exercise those sets use, and per
// exercise the bests over main sets of every finished workout (`best` by e1rm, then weight, then
// reps; `heaviest` by weight, then reps; the earlier one on a tie). `set_log` is announced in the
// gym read's `features` (not with `old` or `nolog`).
//   .handle(msg) answers one sol_habits/gym* message like the integration, or throws
//   { code, message } as Home Assistant's websocket does.
//   .summary() the dashboard payload's `gym` (null with `old`).

import { inventGymHistory } from "./gym-history.js";

const AREAS = {
  chest: ["chest"],
  shoulders: ["front_delts", "side_delts", "rear_delts"],
  rear_delts: ["rear_delts"],
  back: ["lats", "upper_back", "lower_back"],
  traps: ["traps"],
  biceps: ["biceps"],
  triceps: ["triceps"],
  forearms: ["forearms"],
  core: ["abs", "obliques"],
  quads: ["quads"],
  hamstrings: ["hamstrings"],
  glutes: ["glutes"],
  calves: ["calves"],
  adductors: ["adductors"],
  abductors: ["abductors"],
};

// [key, name, primary, secondary, equipment, starting weight (lb), reps]. Names, muscles and
// equipment are copied from the app's own catalog (apps/habit-tracker/app/gym_catalog.json; the
// contract test checks they still match).
const CATALOG_BASE = [
  ["bench", "Barbell bench press", ["chest"], ["front_delts", "triceps"], "barbell", 165, 6],
  ["incline-db", "Incline dumbbell press", ["chest"], ["front_delts", "triceps"], "dumbbell", 55, 10],
  ["cable-fly", "Cable crossover", ["chest"], ["front_delts"], "cable", 30, 12],
  ["dip", "Chest dip", ["chest", "triceps"], ["front_delts"], "bodyweight", 0, 12],
  ["ohp", "Barbell overhead press", ["front_delts"], ["side_delts", "triceps", "traps"], "barbell", 95, 8],
  ["lateral", "Dumbbell lateral raise", ["side_delts"], ["traps"], "dumbbell", 20, 15],
  ["arnold", "Arnold press", ["front_delts", "side_delts"], ["triceps"], "dumbbell", 40, 10],
  ["rear-fly", "Bent-over dumbbell rear delt fly", ["rear_delts"], ["upper_back"], "dumbbell", 15, 15],
  ["face-pull", "Face pull", ["rear_delts"], ["upper_back", "traps"], "cable", 40, 15],
  ["shrug", "Dumbbell shrug", ["traps"], ["forearms"], "dumbbell", 70, 12],
  ["pushdown", "Triceps pushdown", ["triceps"], [], "cable", 45, 12],
  ["skull", "Skull crusher", ["triceps"], [], "barbell", 60, 10],
  ["oh-ext", "Overhead cable triceps extension", ["triceps"], [], "cable", 35, 12],
  ["cg-bench", "Close-grip bench press", ["triceps", "chest"], ["front_delts"], "barbell", 135, 8],
  ["curl", "Barbell curl", ["biceps"], ["forearms"], "barbell", 65, 10],
  ["hammer", "Hammer curl", ["biceps", "forearms"], [], "dumbbell", 30, 10],
  ["incline-curl", "Incline dumbbell curl", ["biceps"], ["forearms"], "dumbbell", 25, 10],
  ["preacher", "Preacher curl", ["biceps"], ["forearms"], "barbell", 50, 10],
  ["wrist-curl", "Wrist curl", ["forearms"], [], "dumbbell", 25, 15],
  [
    "deadlift",
    "Deadlift",
    ["hamstrings", "glutes", "lower_back"],
    ["quads", "traps", "upper_back", "lats", "forearms"],
    "barbell",
    285,
    5,
  ],
  ["row", "Barbell row", ["lats", "upper_back"], ["biceps", "rear_delts", "lower_back"], "barbell", 145, 8],
  ["pullup", "Pull-up", ["lats"], ["biceps", "upper_back", "rear_delts", "forearms"], "bodyweight", 0, 8],
  ["chinup", "Chin-up", ["lats", "biceps"], ["upper_back", "forearms"], "bodyweight", 0, 8],
  ["pulldown", "Lat pulldown", ["lats"], ["biceps", "upper_back", "rear_delts"], "cable", 130, 10],
  ["cable-row", "Seated cable row", ["upper_back", "lats"], ["biceps", "rear_delts"], "cable", 120, 10],
  ["back-ext", "Back extension", ["lower_back"], ["glutes", "hamstrings"], "bodyweight", 25, 12],
  ["squat", "Back squat", ["quads", "glutes"], ["adductors", "lower_back"], "barbell", 225, 5],
  ["leg-press", "Leg press", ["quads", "glutes"], ["adductors"], "machine", 340, 10],
  ["leg-ext", "Leg extension", ["quads"], [], "machine", 110, 12],
  ["rdl", "Romanian deadlift", ["hamstrings", "glutes"], ["lower_back", "adductors"], "barbell", 185, 8],
  ["leg-curl", "Lying leg curl", ["hamstrings"], ["calves"], "machine", 80, 12],
  ["hip-thrust", "Barbell hip thrust", ["glutes"], ["hamstrings", "adductors"], "barbell", 205, 10],
  [
    "split-squat",
    "Bulgarian split squat",
    ["quads", "glutes"],
    ["adductors", "hamstrings"],
    "dumbbell",
    40,
    10,
  ],
  ["calf", "Standing calf raise", ["calves"], [], "machine", 135, 12],
  ["seated-calf", "Seated calf raise", ["calves"], [], "machine", 90, 15],
  ["adductor", "Hip adduction machine", ["adductors"], [], "machine", 100, 12],
  ["plank", "Plank", ["abs"], ["obliques"], "bodyweight", 0, 1],
  ["cable-crunch", "Cable crunch", ["abs"], ["obliques"], "cable", 70, 15],
];
// More lifts (names and muscles from gym_catalog.json), for the long and
// early histories only; listed after the others, so every id above stays the same.
const CATALOG_MORE = [
  ["cable-rear-fly", "Cable rear delt fly", ["rear_delts"], ["upper_back"], "cable", 10, 15],
  ["db-curl", "Dumbbell curl", ["biceps"], ["forearms"], "dumbbell", 20, 10],
  [
    "db-press",
    "Seated dumbbell shoulder press",
    ["front_delts"],
    ["side_delts", "triceps"],
    "dumbbell",
    30,
    8,
  ],
  ["cable-curl", "Cable curl", ["biceps"], ["forearms"], "cable", 30, 10],
  ["seated-curl", "Seated leg curl", ["hamstrings"], ["calves"], "machine", 85, 10],
  ["machine-row", "Machine row", ["upper_back", "lats"], ["biceps", "rear_delts"], "machine", 70, 10],
  ["pec-deck", "Pec deck", ["chest"], ["front_delts"], "machine", 95, 10],
  ["t-bar", "T-bar row", ["upper_back", "lats"], ["biceps", "rear_delts", "lower_back"], "barbell", 70, 8],
  ["abductor", "Hip abduction machine", ["abductors"], ["glutes"], "machine", 80, 12],
  ["cable-lateral", "Cable lateral raise", ["side_delts"], ["traps"], "cable", 10, 12],
  ["smith-incline", "Smith machine incline press", ["chest"], ["front_delts", "triceps"], "machine", 105, 8],
  ["rope-pushdown", "Rope pushdown", ["triceps"], [], "cable", 35, 12],
  ["machine-press", "Machine shoulder press", ["front_delts"], ["side_delts", "triceps"], "machine", 70, 10],
];
export const CATALOG = [...CATALOG_BASE, ...CATALOG_MORE];

const SEED_DAYS_DEFAULT = [
  [
    "push",
    "Push",
    [
      ["chest", 2],
      ["shoulders", 2],
      ["triceps", 2],
    ],
  ],
  [
    "pull",
    "Pull",
    [
      ["back", 3],
      ["biceps", 2],
      ["rear_delts", 1],
    ],
  ],
  [
    "legs",
    "Legs",
    [
      ["quads", 2],
      ["hamstrings", 2],
      ["glutes", 1],
      ["calves", 1],
    ],
  ],
  [
    "shoulders",
    "Shoulders",
    [
      ["shoulders", 4],
      ["traps", 1],
    ],
  ],
  [
    "cb",
    "Chest and back",
    [
      ["chest", 3],
      ["back", 3],
    ],
  ],
  [
    "arms",
    "Arms",
    [
      ["biceps", 3],
      ["triceps", 3],
      ["forearms", 1],
    ],
  ],
];
// The long and early histories' day types.
const SEED_DAYS_LONG = [
  [
    "push",
    "Push",
    [
      ["chest", 2],
      ["shoulders", 1],
      ["triceps", 2],
    ],
  ],
  [
    "pull",
    "Pull",
    [
      ["back", 3],
      ["rear_delts", 1],
      ["biceps", 1],
    ],
  ],
  [
    "legs",
    "Legs",
    [
      ["quads", 2],
      ["hamstrings", 1],
      ["calves", 1],
      ["adductors", 1],
    ],
  ],
  ["shoulders", "Shoulders", [["shoulders", 4]]],
  [
    "cb",
    "Chest and back",
    [
      ["chest", 2],
      ["back", 2],
    ],
  ],
  [
    "arms",
    "Arms",
    [
      ["biceps", 2],
      ["triceps", 2],
      ["forearms", 1],
    ],
  ],
];

// Ids are UUIDs, as the backend's are (the integration's schemas accept only 36-character ids).
const uid = (prefix, n) => `${prefix}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
// The keys each command accepts (websocket.py's schemas; Home Assistant refuses any other key with
// invalid_format, so an extra key in an app message fails live). Checked by gym-contract.test.mjs.
export const GYM_COMMAND_KEYS = {
  gym: [],
  gym_day_types_save: ["day_types"],
  gym_exercises: ["q", "area", "include_archived"],
  gym_exercise_save: ["exercise_id", "name", "primary", "secondary", "equipment"],
  gym_exercise_archive: ["exercise_id", "archived"],
  gym_workout_start: ["day_type_id", "name", "idempotency_key"],
  gym_workout: ["workout_id"],
  gym_workout_update: ["workout_id", "name", "note", "day_type_id", "finish", "reopen"],
  gym_workout_delete: ["workout_id"],
  gym_set_add: [
    "workout_id",
    "exercise_id",
    "weight",
    "reps",
    "reps_left",
    "reps_right",
    "idempotency_key",
    "drop_of_key",
    "drop_of",
    "performed_at",
  ],
  gym_set_update: ["set_id", "weight", "reps", "reps_left", "reps_right", "drop_of"],
  gym_set_delete: ["set_id"],
  gym_history: ["from", "to", "limit"],
  gym_heatmap: ["from", "to"],
  gym_reports: ["weeks"],
  gym_set_log: ["from", "to"],
};
// What the integration forwards beyond the first contract (websocket.py GYM_FEATURES).
const FEATURES = ["drop_sets", "set_log", "set_time"];
// Lifts whose last set gets a drop in the invented history (the user drops on these).
const DROP_LIFTS = ["Dumbbell lateral raise", "Triceps pushdown"];
const EQUIPMENT = ["barbell", "dumbbell", "cable", "machine", "bodyweight", "other"];
const MUSCLE_IDS = [
  "chest",
  "front_delts",
  "side_delts",
  "rear_delts",
  "biceps",
  "triceps",
  "forearms",
  "abs",
  "obliques",
  "traps",
  "lats",
  "upper_back",
  "lower_back",
  "glutes",
  "quads",
  "hamstrings",
  "adductors",
  "abductors",
  "calves",
];
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const err = (code, message) => ({ code, message });
const addDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("en-CA");
};
// Monday of the week holding `iso`.
const weekStart = (iso) => {
  const d = new Date(`${iso}T12:00:00`);
  return addDays(iso, -((d.getDay() + 6) % 7));
};
const e1rm = (w, r) => (!(w > 0) || !(r > 0) ? 0 : r === 1 ? Math.round(w) : Math.round(w * (1 + r / 30)));
const at = (iso, h, m) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};

// The preview page's own flags for the history options (index.html passes the others itself):
// ?gymlong, ?gymearly, ?gymnolog. Nothing in node.
const urlFlag = (name) => new URLSearchParams(globalThis.location?.search || "").has(name);
const historyFromUrl = () => (urlFlag("gymlong") ? "long" : urlFlag("gymearly") ? "early" : "default");

export function createGymFake({
  today,
  empty = false,
  active = false,
  stale = false,
  old = false,
  nolog = urlFlag("gymnolog"),
  history = historyFromUrl(),
} = {}) {
  const invented = history === "long" || history === "early";
  const catalog = invented ? CATALOG : CATALOG_BASE;
  let seed = 7;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const exercises = catalog.map(([, name, primary, secondary, equipment, base, reps], i) => ({
    id: uid("e0000000", i + 1),
    name,
    primary,
    secondary,
    equipment,
    custom: false,
    base,
    reps,
    archived: false,
  }));
  const exById = (id) => exercises.find((e) => e.id === id);
  const pubEx = (e) =>
    e
      ? {
          id: e.id,
          name: e.name,
          primary: [...e.primary],
          secondary: [...e.secondary],
          equipment: e.equipment,
          custom: Boolean(e.custom),
          ...(old ? {} : { archived: Boolean(e.archived) }),
        }
      : null;
  const days = (invented ? SEED_DAYS_LONG : SEED_DAYS_DEFAULT).map(([, name, focus], i) => ({
    id: uid("d0000000", i + 1),
    name,
    position: i + 1,
    in_rotation: true,
    focus: focus.map(([area, n]) => ({ area, exercises: n })),
    archived: false,
  }));
  const dayOut = (d) => ({
    id: d.id,
    name: d.name,
    position: d.position,
    in_rotation: d.in_rotation,
    focus: clone(d.focus),
    muscles: [...new Set(d.focus.flatMap((f) => AREAS[f.area] || []))],
  });
  const liveDays = () => days.filter((d) => !d.archived).sort((a, b) => a.position - b.position);
  let workouts = [];
  // The long and early histories' own ids start at 1 (gym-history.js), so the fake's start high
  // there.
  let nWork = invented ? 9000 : 1,
    nSet = invented ? 900000 : 1,
    nEx = 1,
    nDay = 100;
  const keys = new Map();
  // Drop sets: the set each idempotency key made (a new set names its main set by that key).
  const setKeys = new Map();
  const mains = (sets) => sets.filter((s) => !s.drop_of);
  // A lift's sets as the API orders them: each main set, then its drops.
  const grouped = (sets) => mains(sets).flatMap((m) => [m, ...sets.filter((d) => d.drop_of === m.id)]);

  // An exercise for an area, rotating through the ones whose primary muscles fit it.
  const forArea = (area, used, turn) => {
    const want = new Set(AREAS[area] || []);
    const fits = exercises.filter((e) => !e.custom && e.primary.some((m) => want.has(m)) && !used.has(e.id));
    return fits.length ? fits[(turn + Math.floor(rnd() * 2)) % fits.length] : null;
  };
  const plan = (day, iso, weekIdx, turn, finished = true) => {
    const id = uid("a0000000", nWork++);
    const used = new Set();
    const sets = [];
    for (const f of day.focus) {
      for (let i = 0; i < f.exercises; i++) {
        const e = forArea(f.area, used, turn + i);
        if (!e) continue;
        used.add(e.id);
        const n = 3 + Math.floor(rnd() * 2);
        const w = e.base ? Math.round((e.base * (1 + 0.012 * weekIdx)) / 5) * 5 : 0;
        for (let k = 0; k < n; k++) {
          const short = k === n - 1 && rnd() < 0.3 ? 1 : 0;
          sets.push({
            id: uid("5e700000", nSet++),
            exercise_id: e.id,
            weight: w,
            reps: Math.max(1, e.reps - short),
            created_at: at(iso, 17, 40 + sets.length * 3),
          });
        }
        // A drop straight after the last set (no random number is used, so the rest of the
        // history is the same with or without it).
        if (!old && !invented && DROP_LIFTS.includes(e.name)) {
          const main = sets[sets.length - 1];
          sets.push({
            id: uid("5e700000", nSet++),
            exercise_id: e.id,
            weight: Math.round((w * 0.75) / 2.5) * 2.5,
            reps: Math.max(1, main.reps - 3 + (weekIdx % 3)),
            drop_of: main.id,
            created_at: main.created_at,
          });
        }
      }
    }
    const minutes = 45 + Math.floor(rnd() * 25);
    const started = at(iso, 17, 30);
    return {
      id,
      day_type_id: day.id,
      name: day.name,
      habit_day: iso,
      started_at: started,
      finished_at: finished ? new Date(Date.parse(started) + minutes * 60_000).toISOString() : null,
      note:
        rnd() < 0.2
          ? ["Felt strong today.", "Short on time, kept it tight.", "Left shoulder a bit tight."][
              Math.floor(rnd() * 3)
            ]
          : "",
      sets,
    };
  };
  // The long and early histories, plus a drop straight after the last set of each DROP_LIFTS lift
  // in every workout (no random number is used).
  const exIdByName = (name) => {
    const e = exercises.find((x) => x.name === name);
    if (!e) throw new Error(`gym-fake: no catalog lift named ${name}`);
    return e.id;
  };
  if (!empty && invented) {
    workouts = inventGymHistory(history === "early" ? "early" : "full", {
      today,
      exId: exIdByName,
      dayId: (name) => days.find((d) => d.name === name)?.id || null,
      uid,
    });
    if (!old) {
      const dropIds = DROP_LIFTS.map(exIdByName);
      let nDrop = 1;
      workouts.forEach((w, wi) => {
        for (const id of dropIds) {
          const main = mains(w.sets)
            .filter((s) => s.exercise_id === id)
            .pop();
          if (!main || !(main.weight > 0)) continue;
          const drop = {
            id: uid("5e7d0000", nDrop++),
            exercise_id: id,
            weight: Math.max(2.5, Math.round((main.weight * 0.75) / 2.5) * 2.5),
            reps: Math.max(1, main.reps - 3 + (wi % 3)),
            drop_of: main.id,
            created_at: new Date(Date.parse(main.created_at) + 30_000).toISOString(),
          };
          w.sets.splice(w.sets.indexOf(main) + 1, 0, drop);
        }
      });
    }
  }
  if (!empty && !invented) {
    let rot = 0;
    for (let n = 56; n >= 1; n--) {
      if (rnd() > 0.58) continue;
      const iso = addDays(today, -n);
      const day = liveDays()[rot % 6];
      workouts.push(plan(day, iso, Math.floor((56 - n) / 7), rot));
      rot += 1;
    }
  }
  if (active) {
    const day = nextDay() || liveDays()[0];
    const w = plan(day, today, 8, 3, false);
    w.started_at = new Date(Date.now() - 23 * 60_000).toISOString();
    const first = [...new Set(w.sets.map((s) => s.exercise_id))].slice(0, 2);
    w.sets = w.sets.filter((s) => first.includes(s.exercise_id)).slice(0, 5);
    w.note = "";
    // Its sets were done in the last 20 minutes (plan() dates them 17:40 on the habit day, which
    // before 4 AM is about 8 hours ago: the 4-hour rule then ended the workout at night).
    w.sets.forEach((s, i) => (s.created_at = new Date(Date.now() - (20 - i * 3) * 60_000).toISOString()));
    if (stale) {
      // Started 4 hours ago, last set 3.5 hours ago: "Still going?" in the app (not yet 4 h idle).
      w.started_at = new Date(Date.now() - 240 * 60_000).toISOString();
      w.sets.forEach((s, i) => (s.created_at = new Date(Date.now() - (230 - i * 4) * 60_000).toISOString()));
    }
    workouts.push(w);
  }
  if (stale && !empty) {
    const last = workouts
      .filter((w) => w.finished_at)
      .sort((a, b) => (a.started_at < b.started_at ? 1 : -1))[0];
    if (last) last.auto = true;
  }

  function nextDay() {
    const rot = liveDays().filter((d) => d.in_rotation);
    if (!rot.length) return null;
    const last = workouts
      .filter((w) => w.finished_at && rot.some((d) => d.id === w.day_type_id))
      .sort((a, b) => (a.finished_at < b.finished_at ? 1 : -1))[0];
    if (!last) return rot[0];
    const i = rot.findIndex((d) => d.id === last.day_type_id);
    return rot[(i + 1) % rot.length];
  }

  // All 19 muscles, 0 when untouched, in vocabulary order (as the backend sends).
  const MUSCLES = [
    "chest",
    "front_delts",
    "side_delts",
    "rear_delts",
    "biceps",
    "triceps",
    "forearms",
    "abs",
    "obliques",
    "traps",
    "lats",
    "upper_back",
    "lower_back",
    "glutes",
    "quads",
    "hamstrings",
    "adductors",
    "abductors",
    "calves",
  ];
  const loadOf = (sets) => {
    const out = Object.fromEntries(MUSCLES.map((m) => [m, 0]));
    for (const s of sets) {
      const e = exById(s.exercise_id);
      if (!e) continue;
      for (const m of e.primary) out[m] = (out[m] || 0) + 1;
      for (const m of e.secondary) out[m] = (out[m] || 0) + 0.5;
    }
    return out;
  };
  const lastSetAt = (w) => Math.max(0, ...w.sets.map((s) => Date.parse(s.created_at) || 0));
  // As the backend does: after 4 hours without a set the workout leaves `active`,
  // finished at its last set (auto_finished), or removed when it had no sets.
  const autoFinish = () => {
    if (old) return;
    for (const w of [...workouts]) {
      if (w.finished_at) continue;
      // A reopen counts as activity, as on the backend.
      const last = Math.max(lastSetAt(w), w.reopenedAt || 0) || Date.parse(w.started_at);
      if (Date.now() - last < 4 * 3600_000) continue;
      if (!w.sets.length) workouts = workouts.filter((x) => x !== w);
      else {
        w.finished_at = new Date(last).toISOString();
        w.auto = true;
      }
    }
  };
  const summary = (w) => {
    let end = w.finished_at ? Date.parse(w.finished_at) : Date.now();
    // The clock stops 15 minutes after the last set (finished or not), and at 6 hours.
    if (!old && lastSetAt(w))
      end = Math.min(end, Math.max(lastSetAt(w) + 15 * 60_000, Date.parse(w.started_at)));
    return {
      id: w.id,
      day_type_id: w.day_type_id,
      name: w.name,
      habit_day: w.habit_day,
      started_at: w.started_at,
      finished_at: w.finished_at,
      note: w.note || null,
      minutes: Math.min(
        old ? Infinity : 360,
        Math.max(0, Math.round((end - Date.parse(w.started_at)) / 60_000)),
      ),
      volume: w.sets.reduce((n, s) => n + s.weight * done(s), 0),
      set_count: mains(w.sets).length,
      ...(old ? {} : { drop_count: w.sets.length - mains(w.sets).length }),
      muscle_load: loadOf(mains(w.sets)),
      exercise_count: new Set(w.sets.map((s) => s.exercise_id)).size,
      // The newest set's time (null without sets), as the backend sends it.
      ...(old
        ? {}
        : {
            auto_finished: Boolean(w.auto),
            last_set_at: w.sets.length ? new Date(lastSetAt(w)).toISOString() : null,
          }),
    };
  };
  const full = (w) => {
    const order = [];
    for (const s of w.sets) if (!order.includes(s.exercise_id)) order.push(s.exercise_id);
    const out = summary(w);
    delete out.exercise_count;
    // Records this workout broke against every earlier finished one (heaviest weight, e1rm).
    const before = workouts
      .filter((x) => x.finished_at && x.id !== w.id && x.started_at < w.started_at)
      .flatMap((x) => mains(x.sets));
    out.records = [];
    if (invented) out.records = recordsOf(w, order);
    else
      for (const id of order) {
        const prev = before.filter((s) => s.exercise_id === id);
        if (!prev.length) continue;
        const mine = mains(w.sets).filter((s) => s.exercise_id === id);
        const top = mine.reduce((a, b) => (b.weight > a.weight ? b : a));
        if (top.weight > Math.max(...prev.map((s) => s.weight)))
          out.records.push({
            exercise_id: id,
            set_id: top.id,
            kind: "weight",
            weight: top.weight,
            reps: top.reps,
            ...sd(top),
            e1rm: e1rm(top.weight, top.reps),
          });
        const best = mine.reduce((a, b) => (e1rm(b.weight, b.reps) > e1rm(a.weight, a.reps) ? b : a));
        if (e1rm(best.weight, best.reps) > Math.max(...prev.map((s) => e1rm(s.weight, s.reps))))
          out.records.push({
            exercise_id: id,
            set_id: best.id,
            kind: "e1rm",
            weight: best.weight,
            reps: best.reps,
            ...sd(best),
            e1rm: e1rm(best.weight, best.reps),
          });
      }
    out.exercises = order.map((id) => ({
      exercise: pubEx(exById(id)),
      sets: grouped(w.sets.filter((s) => s.exercise_id === id)).map((s, i) => ({
        id: s.id,
        exercise_id: id,
        position: i + 1,
        weight: s.weight,
        reps: s.reps,
        ...sd(s),
        ...(old ? {} : { drop_of: s.drop_of || null }),
      })),
    }));
    return out;
  };
  // Records by the backend's full rule (services/gym.py workout_records), for the long and early
  // histories: weight (heaviest, by weight then reps), e1rm, and reps (more reps at a weight than
  // ever done at that weight or heavier; the heaviest such set), against every workout that
  // started before, finished or not. A lift done for the first time sets none.
  function recordsOf(w, order) {
    const before = workouts
      .filter((x) => x.id !== w.id && x.started_at < w.started_at)
      .flatMap((x) => mains(x.sets));
    const out = [];
    const rec = (s, kind) => ({
      exercise_id: s.exercise_id,
      set_id: s.id,
      kind,
      weight: s.weight,
      reps: s.reps,
      ...sd(s),
      e1rm: e1rm(s.weight, s.reps),
    });
    for (const id of order) {
      const prev = before.filter((s) => s.exercise_id === id);
      if (!prev.length) continue;
      const mine = mains(w.sets).filter((s) => s.exercise_id === id);
      if (!mine.length) continue;
      const heaviest = mine.reduce((a, b) =>
        b.weight > a.weight || (b.weight === a.weight && b.reps > a.reps) ? b : a,
      );
      if (heaviest.weight > Math.max(...prev.map((s) => s.weight))) out.push(rec(heaviest, "weight"));
      const strongest = mine.reduce((a, b) => (e1rm(b.weight, b.reps) > e1rm(a.weight, a.reps) ? b : a));
      if (e1rm(strongest.weight, strongest.reps) > Math.max(...prev.map((s) => e1rm(s.weight, s.reps))))
        out.push(rec(strongest, "e1rm"));
      const reps = mine.filter((s) => {
        const at = prev.filter((x) => x.weight >= s.weight).map((x) => x.reps);
        return at.length > 0 && s.reps > Math.max(...at);
      });
      if (reps.length)
        out.push(
          rec(
            reps.reduce((a, b) =>
              b.weight > a.weight || (b.weight === a.weight && b.reps > a.reps) ? b : a,
            ),
            "reps",
          ),
        );
    }
    return out;
  }
  // A set's tuple for the bests, compared like Python tuples (the first difference decides; a
  // tie keeps the earlier set).
  const greater = (a, b) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return false;
  };
  // gym_set_log's bests for one exercise: over main sets of every finished workout, oldest first.
  const bestsOf = (exId) => {
    let best = null,
      heavy = null;
    for (const w of [...finished()].reverse()) {
      for (const x of mains(w.sets)) {
        if (x.exercise_id !== exId) continue;
        const item = {
          weight: x.weight,
          reps: x.reps,
          ...sd(x),
          e1rm: e1rm(x.weight, x.reps),
          date: w.habit_day,
        };
        const bk = [e1rm(x.weight, x.reps), x.weight, x.reps];
        const hk = [x.weight, x.reps];
        if (!best || greater(bk, best.k)) best = { k: bk, item };
        if (!heavy || greater(hk, heavy.k)) heavy = { k: hk, item };
      }
    }
    return best ? { best: best.item, heavy: heavy.item } : null;
  };
  // One finished workout as the set log sends it: sets in with_drops order (main sets by
  // position, each followed by its drops), `position` the set's place in the workout.
  const logView = (w) => {
    const pos = new Map(w.sets.map((x, i) => [x.id, i]));
    const byPos = [...w.sets].sort((a, b) => pos.get(a.id) - pos.get(b.id));
    const ordered = mains(byPos).flatMap((m) => [m, ...byPos.filter((d) => d.drop_of === m.id)]);
    const s = summary(w);
    return {
      id: w.id,
      day_type_id: w.day_type_id,
      name: w.name,
      habit_day: w.habit_day,
      started_at: w.started_at,
      finished_at: w.finished_at,
      minutes: s.minutes,
      auto_finished: Boolean(w.auto),
      note: w.note || null,
      sets: ordered.map((x) => ({
        id: x.id,
        exercise_id: x.exercise_id,
        position: pos.get(x.id),
        weight: x.weight,
        reps: x.reps,
        ...sd(x),
        drop_of: x.drop_of || null,
        created_at: x.created_at || null,
      })),
      records: full(w).records,
    };
  };
  const find = (id) => {
    const w = workouts.find((x) => x.id === id);
    if (!w) throw err("sol_habits_api_error", "workout not found");
    return w;
  };
  const activeW = () => workouts.find((w) => !w.finished_at) || null;
  const finished = () =>
    workouts.filter((w) => w.finished_at).sort((a, b) => (a.started_at < b.started_at ? 1 : -1));
  const inRange = (w, from, to) => (!from || w.habit_day >= from) && (!to || w.habit_day <= to);
  // One side at a time : both null for an ordinary set; reps is then the weaker side and
  // volume counts both sides, as in services/gym.py.
  const sd = (s) => ({ reps_left: s.reps_left ?? null, reps_right: s.reps_right ?? null });
  const done = (s) => (s.reps_left != null && s.reps_right != null ? s.reps_left + s.reps_right : s.reps);
  const lastOf = (exId) => {
    for (const w of finished()) {
      const s = mains(w.sets).filter((x) => x.exercise_id === exId);
      if (s.length)
        return {
          weight: s[s.length - 1].weight,
          reps: s[s.length - 1].reps,
          ...sd(s[s.length - 1]),
          date: w.habit_day,
        };
    }
    return null;
  };
  // Every set of the lift in the most recent finished workout that has it: at most 12 main
  // sets, each drop directly after its main set and marked `drop`.
  const lastSetsOf = (exId) => {
    for (const w of finished()) {
      const s = w.sets.filter((x) => x.exercise_id === exId);
      if (s.length)
        return grouped(
          s.filter((x) =>
            mains(s)
              .slice(0, 12)
              .some((m) => m.id === x.id || m.id === x.drop_of),
          ),
        ).map((x) => ({ weight: x.weight, reps: x.reps, ...sd(x), drop: Boolean(x.drop_of) }));
    }
    return [];
  };
  // The best set ever by e1rm, then weight, then reps, the earlier one on a tie (as the backend).
  const bestOf = (exId) => {
    let best = null;
    for (const w of [...finished()].reverse()) {
      for (const x of mains(w.sets)) {
        if (x.exercise_id !== exId) continue;
        const score = [e1rm(x.weight, x.reps), x.weight, x.reps];
        if (!best || greater(score, best.score))
          best = {
            score,
            weight: x.weight,
            reps: x.reps,
            ...sd(x),
            e1rm: e1rm(x.weight, x.reps),
            date: w.habit_day,
          };
      }
    }
    if (!best) return null;
    const { score, ...rest } = best;
    return rest;
  };
  // The dashboard payload's `gym`.
  const dash = () => {
    autoFinish();
    const a = activeW();
    const nd = nextDay();
    // The last 7 Sol days, today included, as the Habit API counts `gym.week`
    // (apps/habit-tracker/app/services/gym.py dashboard_gym); it was a Monday week here, so the
    // Plan tile's number changed after a visit to Gym in the preview only.
    const ws = addDays(today, -6);
    const week = finished()
      .filter((w) => w.habit_day >= ws && w.habit_day <= today)
      .map(summary);
    const last = finished()[0];
    return {
      active: a
        ? (({ id, name, day_type_id, started_at, minutes, set_count, last_set_at }) => ({
            id,
            name,
            day_type_id,
            started_at,
            minutes,
            set_count,
            last_set_at,
          }))(summary(a))
        : null,
      next_day_type: nd
        ? (({ id, name, focus, muscles }) => ({ id, name, focus, muscles }))(dayOut(nd))
        : null,
      week: {
        workouts: week.length,
        sets: week.reduce((n, w) => n + w.set_count, 0),
        minutes: week.reduce((n, w) => n + w.minutes, 0),
      },
      last: last ? { id: last.id, name: last.name, habit_day: last.habit_day } : null,
    };
  };
  const features = () => FEATURES.filter((f) => !(nolog && f === "set_log"));
  const areaOf = (e) =>
    Object.keys(AREAS).find((a) => a !== "rear_delts" && AREAS[a].some((m) => e.primary.includes(m))) ||
    "core";

  return {
    summary() {
      return old ? null : clone(dash());
    },
    handle(msg) {
      const type = String(msg.type).replace(/^sol_habits\//, "");
      let allowed = GYM_COMMAND_KEYS[type];
      if (old && type === "gym_exercise_archive") allowed = null;
      if (old && type === "gym_exercises") allowed = ["q", "area"];
      // Before drop sets the strict schemas refuse the new keys.
      if (old && allowed)
        allowed = allowed.filter((k) => k !== "drop_of_key" && k !== "drop_of" && k !== "performed_at");
      // Before the set log the command does not exist.
      if ((old || nolog) && type === "gym_set_log") allowed = null;
      if (!allowed) throw err("unknown_command", "Unknown command.");
      autoFinish();
      const extra = Object.keys(msg).filter((k) => k !== "type" && k !== "id" && !allowed.includes(k));
      if (extra.length) throw err("invalid_format", `extra keys not allowed @ data['${extra[0]}']`);
      switch (type) {
        case "gym": {
          const nd = nextDay();
          const a = activeW();
          // `api_features` is the Habit API's; `features` is what the integration adds (the app reads only that).
          return clone({
            day_types: liveDays().map(dayOut),
            next_day_type_id: nd?.id || null,
            active: a ? full(a) : null,
            recent: finished().slice(0, 10).map(summary),
            areas: AREAS,
            ...(old ? {} : { api_features: features(), features: features() }),
          });
        }
        case "gym_day_types_save": {
          const list = msg.day_types || [];
          const keep = new Set(list.filter((d) => d.id).map((d) => d.id));
          for (const d of days) if (!keep.has(d.id)) d.archived = true;
          list.forEach((d, i) => {
            let x = d.id ? days.find((y) => y.id === d.id) : null;
            if (!x) {
              x = { id: uid("d0000000", nDay++), archived: false };
              days.push(x);
            }
            Object.assign(x, {
              name: d.name,
              position: i + 1,
              in_rotation: d.in_rotation !== false,
              focus: clone(d.focus || []),
              archived: false,
            });
          });
          return clone(liveDays().map(dayOut));
        }
        case "gym_exercises": {
          const q = String(msg.q || "").toLowerCase();
          const want = msg.area ? new Set(AREAS[msg.area] || []) : null;
          return clone(
            exercises
              .filter((e) => msg.include_archived || !e.archived)
              .filter((e) => !q || e.name.toLowerCase().includes(q))
              .filter((e) => !want || e.primary.some((m) => want.has(m)))
              .map((e) => ({
                ...pubEx(e),
                last: lastOf(e.id),
                ...(old ? {} : { last_sets: lastSetsOf(e.id), best: bestOf(e.id) }),
              })),
          );
        }
        case "gym_exercise_archive": {
          const e = exById(msg.exercise_id);
          if (!e) throw err("sol_habits_api_error", "exercise not found");
          if (
            !msg.archived &&
            exercises.some((x) => x !== e && !x.archived && x.name.toLowerCase() === e.name.toLowerCase())
          )
            throw err("sol_habits_api_error", "an exercise with that name already exists");
          e.archived = Boolean(msg.archived);
          return clone(pubEx(e));
        }
        case "gym_exercise_save": {
          if (!msg.name || !(msg.primary || []).length)
            throw err("invalid_format", "An exercise needs a name and a primary muscle.");
          if (msg.primary.length > 6 || (msg.secondary || []).length > 8)
            throw err(
              "invalid_format",
              "length of value must be at most 6 for dictionary value @ data['primary']",
            );
          if (
            [...msg.primary, ...(msg.secondary || [])].some((m) => !MUSCLE_IDS.includes(m)) ||
            (msg.equipment && !EQUIPMENT.includes(msg.equipment))
          )
            throw err("sol_habits_api_error", "Unknown muscle or equipment.");
          if (
            exercises.some(
              (x) =>
                x.id !== msg.exercise_id && x.name.toLowerCase() === String(msg.name).trim().toLowerCase(),
            )
          )
            throw err("sol_habits_api_error", "an exercise with that name already exists");
          let e = msg.exercise_id ? exById(msg.exercise_id) : null;
          if (msg.exercise_id && !e?.custom)
            throw err("sol_habits_api_error", "Only your own exercises can be edited.");
          if ((msg.primary || []).some((m) => (msg.secondary || []).includes(m)))
            throw err("sol_habits_api_error", "A muscle can't be both primary and secondary.");
          if (!e) {
            e = { id: uid("c0000000", nEx++), custom: true, base: 0, reps: 10 };
            exercises.push(e);
          }
          Object.assign(e, {
            name: msg.name,
            primary: [...msg.primary],
            secondary: [...(msg.secondary || [])],
            equipment: msg.equipment || "other",
          });
          return clone(pubEx(e));
        }
        case "gym_workout_start": {
          if (keys.has(msg.idempotency_key)) return clone(full(find(keys.get(msg.idempotency_key))));
          if (activeW()) throw err("gym_workout_active", activeW().id);
          const day = msg.day_type_id ? days.find((d) => d.id === msg.day_type_id) : null;
          const w = {
            id: uid("a0000000", nWork++),
            day_type_id: day?.id || null,
            name: msg.name || day?.name || "Custom workout",
            habit_day: today,
            started_at: new Date().toISOString(),
            finished_at: null,
            note: "",
            sets: [],
          };
          workouts.push(w);
          keys.set(msg.idempotency_key, w.id);
          return clone(full(w));
        }
        case "gym_workout":
          return clone(full(find(msg.workout_id)));
        case "gym_workout_update": {
          const w = find(msg.workout_id);
          if (msg.reopen) {
            const a = activeW();
            if (a && a.id !== w.id) throw err("gym_workout_active", a.id);
            w.finished_at = null;
            w.reopenedAt = Date.now();
          }
          if ("name" in msg && msg.name) w.name = msg.name;
          if ("note" in msg) w.note = String(msg.note || "").trim() || null;
          if ("day_type_id" in msg) {
            const day = msg.day_type_id ? days.find((d) => d.id === msg.day_type_id) : null;
            // Renamed only while the name is still the old day's default (as the backend does).
            const old = w.day_type_id ? days.find((d) => d.id === w.day_type_id) : null;
            if (w.name === (old?.name || "Custom workout")) w.name = day?.name || "Custom workout";
            w.day_type_id = day?.id || null;
          }
          if (msg.finish && !w.finished_at) {
            // As the backend does: a finish after more than 15 idle minutes ends at the
            // last set + 2 minutes (at the start when there is no set).
            const activity = Math.max(lastSetAt(w), w.reopenedAt || 0) || Date.parse(w.started_at);
            const now = Date.now();
            const last = lastSetAt(w);
            w.finished_at = new Date(
              old || now - activity <= 15 * 60_000
                ? now
                : last
                  ? Math.min(last + 2 * 60_000, now)
                  : Date.parse(w.started_at),
            ).toISOString();
          }
          if (msg.reopen) w.auto = false;
          return clone(full(w));
        }
        case "gym_workout_delete": {
          find(msg.workout_id);
          workouts = workouts.filter((w) => w.id !== msg.workout_id);
          return { deleted: true };
        }
        case "gym_set_add": {
          if (keys.has(msg.idempotency_key)) return clone(full(find(keys.get(msg.idempotency_key))));
          const w = find(msg.workout_id);
          if (!exById(msg.exercise_id)) throw err("sol_habits_api_error", "exercise not found");
          const sides =
            msg.reps_left != null && msg.reps_right != null
              ? { reps_left: Number(msg.reps_left), reps_right: Number(msg.reps_right) }
              : null;
          if (!sides && msg.reps == null)
            throw err("sol_habits_api_error", "give the reps, or the reps for each side");
          // A drop names its main set by that set's key, or by its id (the key wins when both are
          // sent). A set is never lost over a bad parent: one that is missing, of another lift or
          // itself a drop makes this an ordinary set.
          const parentId = msg.drop_of_key ? setKeys.get(msg.drop_of_key) : msg.drop_of;
          const parent = parentId ? w.sets.find((s) => s.id === parentId) : null;
          const dropOf =
            parent && parent.exercise_id === msg.exercise_id && !parent.drop_of ? { drop_of: parent.id } : {};
          const made = {
            id: uid("5e700000", nSet++),
            exercise_id: msg.exercise_id,
            weight: Number(msg.weight) || 0,
            reps: sides ? Math.min(sides.reps_left, sides.reps_right) : Number(msg.reps) || 1,
            ...(sides || {}),
            ...dropOf,
            created_at: new Date().toISOString(),
          };
          w.sets.push(made);
          setKeys.set(msg.idempotency_key, made.id);
          keys.set(msg.idempotency_key, w.id);
          return clone(full(w));
        }
        case "gym_set_update":
        case "gym_set_delete": {
          const w = workouts.find((x) => x.sets.some((s) => s.id === msg.set_id));
          if (!w) throw err("sol_habits_api_error", "set not found");
          // Deleting a main set removes its drops (they are one set).
          if (type === "gym_set_delete")
            w.sets = w.sets.filter((s) => s.id !== msg.set_id && s.drop_of !== msg.set_id);
          else {
            const s = w.sets.find((x) => x.id === msg.set_id);
            // `drop_of`: a main set of the same workout and lift (not a drop, not this set, and
            // this set has no drops of its own; else a 422), or null for an ordinary set.
            if ("drop_of" in msg && msg.drop_of == null) delete s.drop_of;
            else if ("drop_of" in msg) {
              const parent = w.sets.find((x) => x.id === msg.drop_of);
              if (!parent || parent === s || parent.exercise_id !== s.exercise_id)
                throw err(
                  "sol_habits_api_error",
                  "drop_of must be another set of the same lift in this workout",
                );
              if (parent.drop_of) throw err("sol_habits_api_error", "a drop set can't have drops of its own");
              if (w.sets.some((x) => x.drop_of === s.id))
                throw err("sol_habits_api_error", "a set with drops can't be a drop itself");
              s.drop_of = parent.id;
            }
            if (msg.weight != null) s.weight = Number(msg.weight);
            if (msg.reps_left != null && msg.reps_right != null)
              Object.assign(s, {
                reps: Math.min(msg.reps_left, msg.reps_right),
                reps_left: Number(msg.reps_left),
                reps_right: Number(msg.reps_right),
              });
            else if ("reps_left" in msg || (msg.reps != null && Number(msg.reps) !== s.reps))
              Object.assign(s, {
                reps: msg.reps != null ? Number(msg.reps) : s.reps,
                reps_left: null,
                reps_right: null,
              });
          }
          return clone(full(w));
        }
        case "gym_history":
          return clone(
            finished()
              .filter((w) => inRange(w, msg.from, msg.to))
              .slice(0, msg.limit || 50)
              .map(summary),
          );
        case "gym_heatmap": {
          const list = finished().filter((w) => inRange(w, msg.from, msg.to));
          const load = loadOf(list.flatMap((w) => mains(w.sets)));
          const first = msg.from || (list.length ? list[list.length - 1].habit_day : today);
          const by = [];
          for (let ws = weekStart(first); ws <= (msg.to || today); ws = addDays(ws, 7)) {
            const wk = list.filter((w) => weekStart(w.habit_day) === ws);
            by.push({
              week_start: ws,
              workouts: wk.length,
              muscle_load: loadOf(wk.flatMap((w) => mains(w.sets))),
            });
          }
          return clone({
            from: msg.from || first,
            to: msg.to || today,
            workouts: list.length,
            muscle_load: load,
            by_week: by,
          });
        }
        case "gym_reports": {
          const n = msg.weeks || 8;
          const first = addDays(weekStart(today), -7 * (n - 1));
          const list = finished().filter((w) => w.habit_day >= first);
          const weeks = Array.from({ length: n }, (_, i) => {
            const ws = addDays(first, 7 * i);
            const wk = list.filter((w) => weekStart(w.habit_day) === ws).map(summary);
            return {
              week_start: ws,
              workouts: wk.length,
              volume: wk.reduce((a, w) => a + w.volume, 0),
              minutes: wk.reduce((a, w) => a + w.minutes, 0),
              sets: wk.reduce((a, w) => a + w.set_count, 0),
            };
          });
          const counts = new Map();
          for (const w of list)
            for (const s of mains(w.sets))
              if (s.weight > 0) counts.set(s.exercise_id, (counts.get(s.exercise_id) || 0) + 1);
          const top = [...counts.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 6)
            .map(([id]) => id);
          const chrono = [...list].reverse();
          // Main sets only. `drop_points`: for each day with a drop of the lift, the best FIRST drop
          // of the day (the first drop of each main set; by e1rm, then weight, then the earlier
          // one), with the main set it came from.
          const bestIn = (w, id) =>
            mains(w.sets)
              .filter((s) => s.exercise_id === id)
              .sort((a, b) => e1rm(b.weight, b.reps) - e1rm(a.weight, a.reps))[0];
          const lifts = top.map((id) => ({
            exercise: pubEx(exById(id)),
            points: chrono
              .filter((w) => bestIn(w, id))
              .map((w) => {
                const best = bestIn(w, id);
                return {
                  date: w.habit_day,
                  weight: best.weight,
                  reps: best.reps,
                  ...sd(best),
                  e1rm: e1rm(best.weight, best.reps),
                };
              }),
            ...(old
              ? {}
              : {
                  drop_points: chrono.flatMap((w) => {
                    const firsts = mains(w.sets)
                      .filter((m) => m.exercise_id === id)
                      .map((m) => [m, w.sets.find((s) => s.drop_of === m.id)])
                      .filter(([, d]) => d);
                    // A stable sort, so of two equal drops the earlier one stays first.
                    const [from, drop] =
                      [...firsts].sort(
                        ([, a], [, b]) =>
                          e1rm(b.weight, b.reps) - e1rm(a.weight, a.reps) || b.weight - a.weight,
                      )[0] || [];
                    return drop
                      ? [
                          {
                            date: w.habit_day,
                            weight: drop.weight,
                            reps: drop.reps,
                            ...sd(drop),
                            from_weight: from.weight,
                            from_reps: from.reps,
                          },
                        ]
                      : [];
                  }),
                }),
          }));
          const records = [];
          for (const id of top) {
            let best = null;
            for (const w of [...finished()].reverse())
              for (const s of mains(w.sets))
                if (s.exercise_id === id && (!best || s.weight > best.weight))
                  best = {
                    exercise: pubEx(exById(id)),
                    weight: s.weight,
                    reps: s.reps,
                    ...sd(s),
                    e1rm: e1rm(s.weight, s.reps),
                    date: w.habit_day,
                    kind: "weight",
                  };
            if (best) records.push(best);
          }
          records.sort((a, b) => (a.date < b.date ? 1 : -1));
          const balance = Object.fromEntries(Object.keys(AREAS).map((a) => [a, 0]));
          for (const w of list)
            for (const s of mains(w.sets)) {
              const a = areaOf(exById(s.exercise_id));
              balance[a] = (balance[a] || 0) + 1;
            }
          const rotation = liveDays().map((d) => {
            const mine = list.filter((w) => w.day_type_id === d.id);
            return {
              day_type_id: d.id,
              name: d.name,
              count: mine.length,
              last_date: mine[0]?.habit_day || null,
            };
          });
          const custom = list.filter((w) => !w.day_type_id);
          rotation.push({
            day_type_id: null,
            name: "Custom workout",
            count: custom.length,
            last_date: custom[0]?.habit_day || null,
          });
          return clone({ weeks, lifts, records, balance, rotation });
        }
        case "gym_set_log": {
          if (
            (msg.from && !/^\d{4}-\d{2}-\d{2}$/.test(msg.from)) ||
            (msg.to && !/^\d{4}-\d{2}-\d{2}$/.test(msg.to))
          )
            throw err("invalid_format", "expected a date");
          const list = finished().filter((w) => inRange(w, msg.from, msg.to));
          const used = [...new Set(list.flatMap((w) => w.sets.map((x) => x.exercise_id)))];
          const exOut = {};
          const bests = {};
          for (const id of used) {
            const e = exById(id);
            if (!e) continue;
            exOut[id] = pubEx(e);
            const b = bestsOf(id);
            if (b) bests[id] = { best: b.best, heaviest: b.heavy };
          }
          return clone({ workouts: list.map(logView), exercises: exOut, bests });
        }
        default:
          throw err("unknown_command", "Unknown command.");
      }
    },
  };
}
