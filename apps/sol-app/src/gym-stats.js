// Gym statistics: the model behind Progress → Gym (Explorer) and the numbers to beat in the
// workout view. Pure: no DOM, no panel, no
// network. Tested in tests/sol-app/gym-stats.test.mjs.
//
// Built from ONE read, `sol_habits/gym_set_log` (every finished workout with its sets, the
// server's records for each workout, the exercises those sets use and each exercise's bests).
// Records and bests come from the server and are never worked out here, so Explorer, the
// finished-workout sheet and the workout view always agree with Sol. Everything else (trends,
// statuses, weekly sets per muscle, the drop line, the comparisons while logging) is a view rule
// and lives here, with every threshold in GST_RULES.
//
// Drop sets: a set with `drop_of` is a drop of its main set. A main set and its drops are
// ONE set wherever sets are counted; a drop is never a record, a best, an est. 1RM, a chart point
// or a number to beat; it counts only in volume and in the drop line (services/gym.py main_sets,
// the rule the server's records and muscle load use). Unlike the app's own gymGroup, a drop whose
// main set is missing still counts as a drop, as on the server (it never sends one).
//
// Use (panel/gym-log.js builds and holds the model; screens read it):
//   solGymStats.build({ log, today }) -> model (the shape is documented above build())
//   solGymStats.lastTime / mostRepsAt / top / targetSet / setCmp / setTrophy / setMark / liftBeaten / liftLog /
//   tally: the workout comparison helpers (documented at "Numbers to beat").
// Names here start gst / GST_ (the build puts every file in one scope; GY, GL and GYM_ are taken).

import { solAppLogic } from "./logic.js";

const GST_L = solAppLogic;

// The 19 muscles in the API's vocabulary order.
const GST_MUSCLES = [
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
// Areas in the order a lift's area is chosen (the first one any of its main muscles is in; Core
// when none is). rear_delts is an area of its own for weekly sets but never a lift's area.
const GST_AREAS = {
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
};
// The six groups Explorer lists muscles and lifts under, in body order, each with its muscles in
// list order (the muscle page's previous / next walks GST_MUSCLE_ORDER). Traps list under Back,
// forearms under Arms, adductors and abductors under Legs.
const GST_GROUPS = [
  ["chest", "Chest", ["chest"]],
  ["back", "Back", ["traps", "lats", "upper_back", "lower_back"]],
  ["shoulders", "Shoulders", ["front_delts", "side_delts", "rear_delts"]],
  ["arms", "Arms", ["biceps", "triceps", "forearms"]],
  ["legs", "Legs", ["quads", "hamstrings", "glutes", "adductors", "abductors", "calves"]],
  ["core", "Core", ["abs", "obliques"]],
];
const GST_MUSCLE_ORDER = GST_GROUPS.flatMap((g) => g[2]);
// The common range for weekly sets per muscle: drawn as a quiet band ("Shaded"), never pass or fail.
const GST_BAND = [10, 20];
// Every threshold.
//   trendMin     sessions before a lift has a status other than "new"
//   upPct        Improving: the last 2 sessions at least this much over the baseline (%)
//   upPct3       the same with exactly 3 sessions
//   downPct      Slipping: at most this much against the baseline (4 or more sessions)
//   nearBestPct  Improving also needs the last 2 within this much of the best before them (%)
//   upLookback   Improving also needs the last 2 at or above each of this many sessions before
//   baseFromDays / baseToDays  the baseline window: sessions 21 to 56 days before the newest
//   flatPct      Stalled: every session of the run within ± this much (a 3% spread)
//   stallSessions / stallDays  Stalled: a run of at least 4 sessions over at least 21 days
//   bestReps     a lift whose newest best set is over this many reps is shown by its best set
//   newDays      the "New" sticker on Bests: set in the last 7 days (today and the 6 before,
//                as Plan → Gym's Personal records, panel/gym.js _gymRecords)
//   sameMinLb / samePct  a set within max(1 lb, 0.5%) of est. 1RM is "same"
//   early        weeks of history under which the model says `early`
//   maxWeeks     the most Monday weeks the model lists (20 years), so a wrong date can never
//                make it loop
const GST_RULES = {
  maxWeeks: 1040,
  trendMin: 3,
  upPct: 3,
  upPct3: 4,
  downPct: -3,
  nearBestPct: 2,
  upLookback: 4,
  baseFromDays: 21,
  baseToDays: 56,
  flatPct: 1.5,
  stallSessions: 4,
  stallDays: 21,
  rateSessions: 6,
  rateDays: 14,
  restMaxSec: 900,
  restMin: 5,
  lengthLookback: 10,
  lengthMin: 3,
  byNowMin: 2,
  freqSets: 2,
  idleDays: 14,
  bestReps: 10,
  newDays: 7,
  sameMinLb: 1,
  samePct: 0.5,
  early: 4,
  sideRep: 1,
  sideSessions: 3,
  sideShare: 0.6,
  sideMean: 1.5,
};
// Record kinds the this-week strip, the week averages and Records → Recent count by default.
const GST_MAIN_KINDS = ["weight", "e1rm"];
// Record kinds that earn a trophy on a set in the workout view (the server's est. 1RM record).
const GST_TROPHY_KINDS = ["e1rm"];
// Floating point slack for the percentage edges ("exactly +3%" is Improving).
const GST_EPS = 1e-9;
const GST_DAY = 864e5;

const gstNum = (v) => Number(v) || 0;
// A drop set: from the set log or a workout (`drop_of`), a queued set (`drop_of_key`) or the
// catalog's `last_sets` (`drop: true`).
const gstIsDrop = (s) => Boolean(s) && (s.drop_of != null || s.drop_of_key != null || s.drop === true);
const gstE1rm = (s) => GST_L.gymE1rm(gstNum(s?.weight), gstNum(s?.reps));
const gstSides = (s) => s?.reps_left != null && s?.reps_right != null;
const gstSet = (s) => ({
  weight: gstNum(s.weight),
  reps: gstNum(s.reps),
  reps_left: s.reps_left ?? null,
  reps_right: s.reps_right ?? null,
  e1rm: gstE1rm(s),
});
// Volume of one set: weight times reps, both sides for one side at a time (services/gym.py).
const gstVol = (s) =>
  gstNum(s.weight) * (gstSides(s) ? gstNum(s.reps_left) + gstNum(s.reps_right) : gstNum(s.reps));
// The better of two sets: est. 1RM, then weight, then reps (services/gym.py's best); a tie keeps
// the earlier one.
const gstBetter = (a, b) => {
  const x = [gstE1rm(b), gstNum(b.weight), gstNum(b.reps)];
  const y = [gstE1rm(a), gstNum(a.weight), gstNum(a.reps)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? b : a;
  return a;
};
const gstBest = (sets) => ((sets || []).length ? sets.reduce(gstBetter) : null);
// The heaviest set: by weight, then reps.
const gstTop = (sets) =>
  sets.reduce((a, b) =>
    gstNum(b.weight) > gstNum(a.weight) ||
    (gstNum(b.weight) === gstNum(a.weight) && gstNum(b.reps) > gstNum(a.reps))
      ? b
      : a,
  );
const gstDays = (a, b) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / GST_DAY);
const gstMedian = (xs) => {
  const v = [...xs].sort((a, b) => a - b);
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
};
const gstMean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const gstR1 = (x) => Math.round(x * 10) / 10;
const gstName = (id) => {
  const s = String(id || "").replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const gstPlural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const gstGroupOf = (muscle) => GST_GROUPS.find((g) => g[2].includes(muscle))?.[0] || "core";
const gstAreaOfLift = (primary) =>
  Object.keys(GST_AREAS).find((a) => a !== "rear_delts" && GST_AREAS[a].some((m) => primary.includes(m))) ||
  "core";
const gstAreaOfMuscle = (m) =>
  Object.keys(GST_AREAS).find((a) => a !== "rear_delts" && GST_AREAS[a].includes(m));
// "180 × 6", "BW × 12", "15 × L12 R14"; no-break spaces round the ×, so a set never wraps.
const gstSetText = (s) =>
  s
    ? `${gstNum(s.weight) > 0 ? GST_L.gymW(s.weight) : "BW"}\u00a0×\u00a0${gstSides(s) ? `L${s.reps_left}\u00a0R${s.reps_right}` : s.reps}`
    : "";
// "+4 lb", "−3 lb" (a minus sign), "0 lb"; "+3 reps", "−1 rep".
const gstSigned = (n, unit = "lb") =>
  `${n > 0 ? "+" : n < 0 ? "−" : ""}${GST_L.gymW(Math.abs(n))}${unit ? ` ${unit === "reps" && Math.abs(n) === 1 ? "rep" : unit}` : ""}`;
const GST_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const gstIsDay = (iso) =>
  typeof iso === "string" && GST_DAY_RE.test(iso) && GST_L.localIso(new Date(`${iso}T12:00:00`)) === iso;
// A workout's sets in place order (position), main sets apart from drops.
const gstByPosition = (sets) => [...(sets || [])].sort((a, b) => gstNum(a.position) - gstNum(b.position));
// A start time as milliseconds (ISO strings from the server may differ in their offset form).
const gstTime = (iso) => Date.parse(iso || "") || 0;

// The drop line's points for one lift (services/gym.py reports() `drop_points`, all time): for
// each Sol day that has a drop of the lift, the best FIRST drop of a main set that day (by est.
// 1RM, then weight; a tie keeps the earlier one, oldest workout first, sets by position), with
// the main set it came from. Oldest first. logic.js gymDropTrend words the line.
function gstDropPoints(chrono, exerciseId) {
  const byDay = new Map();
  for (const w of chrono) {
    const list = gstByPosition(w.sets);
    const byId = new Map(list.map((s) => [s.id, s]));
    const seen = new Set();
    for (const s of list) {
      if (s.drop_of == null) continue;
      const parent = byId.get(s.drop_of);
      if (!parent || seen.has(parent.id)) continue;
      seen.add(parent.id);
      if (s.exercise_id !== exerciseId) continue;
      const score = [gstE1rm(s), gstNum(s.weight)];
      const cur = byDay.get(w.habit_day);
      if (!cur || score[0] > cur.score[0] || (score[0] === cur.score[0] && score[1] > cur.score[1]))
        byDay.set(w.habit_day, { score, drop: s, from: parent });
    }
  }
  return [...byDay.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([date, { drop, from }]) => ({
      date,
      weight: gstNum(drop.weight),
      reps: gstNum(drop.reps),
      reps_left: drop.reps_left ?? null,
      reps_right: drop.reps_right ?? null,
      from_weight: gstNum(from.weight),
      from_reps: gstNum(from.reps),
    }));
}

// One lift's status from its points, oldest first (the plan's rules table):
//   new       under 3 sessions
//   up        the mean est. 1RM of the last 2 sessions at least +3% over the baseline (+4% with
//             exactly 3 sessions), at or above each of the 4 sessions before them, and within 2%
//             of the best session before them
//   down      at most −3%, 4 or more sessions, and both of the last 2 under the baseline
//   flat      everything else ("Holding")
//   stalled   flat, and the run of sessions back from the newest all within a 3% spread is 4 or
//             more sessions over at least 21 days with no weight or est. 1RM record in it after
//             its first session (the session that reached the level may be the record; a record
//             later in the run is progress, so not a stall)
// Baseline: the median of the sessions 21 to 56 days before the newest (the last 2 left out)
// when there are 2 or more ("3 to 8 weeks ago"); else the mean of the 2 sessions before the last
// 2 ("the 2 sessions before"), or the first session when there are only 3 ("your first session").
//
// Basis: est. 1RM is 0 at bodyweight, so a lift is judged on one of two series,
// chosen by its NEWEST session's best set:
//   "e1rm"  weighted: each session's est. 1RM, over its weighted sessions only;
//   "reps"  bodyweight (weight 0): each session's best-set reps, over its bodyweight sessions
//           only; the server's rep records count as records for the stall rule.
// A lift that mixes the two is judged on the newest session's kind and the other kind's sessions
// are left out (reps at bodyweight and a weighted est. 1RM don't compare), so it can read New
// again for a while after switching; it never reads a false Holding or a false jump.
// `pts` are the basis's points; the thresholds are the same for both.
function gstStatus(pts, basis = "e1rm") {
  const R = GST_RULES;
  const n = pts.length;
  const out = { status: "new", stalled: false, run: 0, pct: null, abs: null, baseline: null };
  if (n < R.trendMin) return out;
  const series = pts.map((p) => (basis === "reps" ? p.best.reps : p.e1rm));
  const last2 = series.slice(-2);
  const recent = gstMean(last2);
  const newest = pts[n - 1].date;
  // The window reads the basis series too: at bodyweight est. 1RM is 0, so a window of e1rm
  // values made the baseline 0 and every bodyweight lift read Holding.
  const win = series
    .slice(0, n - 2)
    .filter(
      (_, i) =>
        gstDays(pts[i].date, newest) >= R.baseFromDays && gstDays(pts[i].date, newest) <= R.baseToDays,
    );
  let prior, kind;
  if (win.length >= 2) [prior, kind] = [gstMedian(win), "weeks"];
  else if (n >= 4) [prior, kind] = [gstMean(series.slice(-4, -2)), "before"];
  else [prior, kind] = [series[0], "first"];
  const pct = prior ? (100 * (recent - prior)) / prior : 0;
  const prev = series.slice(Math.max(0, n - 2 - R.upLookback), n - 2);
  const bestBefore = Math.max(...series.slice(0, n - 2));
  let status = "flat";
  if (
    prior &&
    pct >= (n >= 4 ? R.upPct : R.upPct3) - GST_EPS &&
    recent >= Math.max(...prev) &&
    recent >= (1 - R.nearBestPct / 100) * bestBefore - GST_EPS
  )
    status = "up";
  else if (prior && n >= 4 && pct <= R.downPct + GST_EPS && Math.max(...last2) < prior) status = "down";
  // The run back from the newest session, all within ±1.5% (hi - lo at most 3% of hi).
  let run = 1;
  for (let i = n - 2; i >= 0; i--) {
    const seg = series.slice(i);
    const hi = Math.max(...seg),
      lo = Math.min(...seg);
    if (hi > 0 && (hi - lo) / hi <= (2 * R.flatPct) / 100 + GST_EPS) run = n - i;
    else break;
  }
  const runPts = pts.slice(n - run);
  const runDays = gstDays(runPts[0].date, newest);
  const kinds = basis === "reps" ? ["e1rm", "weight", "reps"] : ["e1rm", "weight"];
  const runRecord = runPts.slice(1).some((p) => p.records.some((k) => kinds.includes(k)));
  const stalled = status === "flat" && run >= R.stallSessions && runDays >= R.stallDays && !runRecord;
  const text = { weeks: "3 to 8 weeks ago", before: "the 2 sessions before", first: "your first session" }[
    kind
  ];
  return {
    status,
    stalled,
    run,
    pct: gstR1(pct),
    abs: Math.round(recent - prior),
    baseline: { value: gstR1(prior), kind, text, unit: basis === "reps" ? "reps" : "lb" },
  };
}

// Progress rate: the least-squares slope of the basis series (est. 1RM in
// lb, or best-set reps at bodyweight) over the last GST_RULES.rateSessions sessions, per 7 days.
// It needs that many sessions spanning at least rateDays days; otherwise `need` says what is
// missing ("Needs 6 sessions, has 3"), so a figure from two close sessions is never shown.
// Numbers and neutral words only: no verdict.
function gstRate(pts, basis = "e1rm") {
  const R = GST_RULES;
  const unit = basis === "reps" ? "reps" : "lb";
  const has = pts.length;
  if (has < R.rateSessions)
    return { ready: false, unit, sessions: has, need: `Needs ${R.rateSessions} sessions, has ${has}` };
  const use = pts.slice(-R.rateSessions);
  const from = use[0].date,
    to = use[use.length - 1].date;
  const days = gstDays(from, to);
  if (days < R.rateDays)
    return {
      ready: false,
      unit,
      sessions: use.length,
      from,
      to,
      days,
      need: `Needs ${R.rateSessions} sessions over ${R.rateDays} days, has ${days} days`,
    };
  const xs = use.map((p) => gstDays(from, p.date));
  const ys = use.map((p) => (basis === "reps" ? p.best.reps : p.e1rm));
  const mx = gstMean(xs),
    my = gstMean(ys);
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  const slope = sxx ? xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx : 0;
  const perWeek = gstR1(slope * 7);
  const abs = Math.abs(perWeek);
  const figure = `${perWeek > 0 ? "+" : perWeek < 0 ? "−" : ""}${abs < 10 ? abs.toFixed(1).replace(/\.0$/, "") : Math.round(abs)} ${unit === "reps" && abs === 1 ? "rep" : unit} a week`;
  return { ready: true, unit, perWeek, figure, sessions: use.length, from, to, days, need: null };
}

// Sessions and days since the lift's last record (weight or est. 1RM; rep records too for a lift
// judged by reps), from the newest session; `date` null when none of its sessions holds one.
function gstSinceRecord(pts, basis = "e1rm", today = null) {
  const kinds = basis === "reps" ? ["e1rm", "weight", "reps"] : ["e1rm", "weight"];
  let i = pts.length - 1;
  while (i >= 0 && !pts[i].records.some((k) => kinds.includes(k))) i--;
  const end = today || pts[pts.length - 1]?.date;
  if (i < 0) return { date: null, sessions: pts.length, days: pts.length ? gstDays(pts[0].date, end) : 0 };
  return { date: pts[i].date, sessions: pts.length - 1 - i, days: gstDays(pts[i].date, end) };
}

// Rest between sets: the seconds between one main set of a lift and its next main
// set in the same workout, by when each was logged (`created_at` in the set log). Gaps of 0 or
// less, or over restMaxSec (a break, a lift done in two parts), are left out. Drops never count.
function gstRests(mains) {
  const R = GST_RULES;
  const t = mains
    .map((s) => gstTime(s.created_at))
    .filter((x) => x > 0)
    .sort((a, b) => a - b);
  const out = [];
  for (let i = 1; i < t.length; i++) {
    const sec = Math.round((t[i] - t[i - 1]) / 1000);
    if (sec > 0 && sec <= R.restMaxSec) out.push(sec);
  }
  return out;
}

// A lift's rest over its last rateSessions sessions: the median gap, with how many gaps and
// sessions it comes from; `need` until there are restMin gaps.
function gstRestOf(pts) {
  const R = GST_RULES;
  const use = pts.slice(-R.rateSessions);
  const gaps = use.flatMap((p) => p.rests || []);
  if (gaps.length < R.restMin)
    return {
      ready: false,
      gaps: gaps.length,
      sessions: use.length,
      need: `Needs ${R.restMin} timed rests, has ${gaps.length}`,
    };
  return {
    ready: true,
    median: Math.round(gstMedian(gaps)),
    gaps: gaps.length,
    sessions: use.length,
    from: use[0].date,
    to: use[use.length - 1].date,
    need: null,
  };
}

// A workout's true length: first logged set to last, in whole minutes, so a finish
// tapped late or an idle start never counts; null with fewer than 2 timed sets.
function gstActiveMin(sets) {
  const t = (sets || []).map((s) => gstTime(s.created_at)).filter((x) => x > 0);
  if (t.length < 2) return null;
  return Math.round((Math.max(...t) - Math.min(...t)) / 60000);
}

// One workout's length against the user's usual: the median true length of up to lengthLookback
// finished workouts that started before it (timed ones only). `need` until lengthMin of them.
function gstSessionLength(model, workoutId, startedAt = null) {
  const R = GST_RULES;
  const list = model?.sessions || [];
  const me = list.find((s) => s.id === workoutId) || null;
  const at = gstTime(me?.started_at || startedAt) || Infinity;
  const before = list
    .filter((s) => s.id !== workoutId && s.activeMin != null && gstTime(s.started_at) < at)
    .sort((a, b) => gstTime(b.started_at) - gstTime(a.started_at))
    .slice(0, R.lengthLookback);
  const minutes = me?.activeMin ?? null;
  if (before.length < R.lengthMin)
    return {
      minutes,
      usual: null,
      n: before.length,
      diff: null,
      need: `Needs ${R.lengthMin} earlier timed workouts, has ${before.length}`,
    };
  const usual = Math.round(gstMedian(before.map((s) => s.activeMin)));
  return { minutes, usual, n: before.length, diff: minutes == null ? null : minutes - usual, need: null };
}

// Muscle balance: main sets on the pushing muscles against the pulling ones over the
// last 4 full weeks, and the muscles with no main set in idleDays or more (never trained too).
const GST_PUSH = ["chest", "front_delts", "triceps"];
const GST_PULL = ["lats", "upper_back", "rear_delts", "biceps"];
function gstBalance(model) {
  const R = GST_RULES;
  const ms = model?.muscles || [];
  const sum4 = (ids) => {
    let n = 0;
    for (const m of ms)
      if (ids.includes(m.id))
        n += m.weeks
          .filter((w) => w.week_start !== model.week?.week_start)
          .slice(-4)
          .reduce((t, w) => t + w.main, 0);
    return n;
  };
  const weeks = (model?.weeks || []).filter((w) => !w.current).slice(-4).length;
  const idle = ms.filter((m) => m.daysSince == null || m.daysSince >= R.idleDays).map((m) => m.name);
  return {
    weeks,
    push: weeks ? sum4(GST_PUSH) : null,
    pull: weeks ? sum4(GST_PULL) : null,
    idle,
    idleDays: R.idleDays,
  };
}

// "2:54" for 174 seconds.
const gstClock = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;

// The Lifts tab's summary: how many lifts are stalled, of how many with a trend.
function gstLiftCounts(lifts) {
  const list = lifts || [];
  return {
    total: list.length,
    trend: list.filter((l) => l.status !== "new").length,
    stalled: list.filter((l) => l.stalled).length,
  };
}

// One side at a time: a session "trails" when the mean right − left over its one-side sets is 1
// rep or more (either way); notable when one side trails in 3 or more sessions, 60% or more of
// them, by 1.5 reps on average.
function gstSidesOf(pts) {
  const R = GST_RULES;
  const sp = pts.filter((p) => p.sides);
  if (!sp.length) return null;
  const leftLow = sp.filter((p) => p.sides.diff >= R.sideRep);
  const rightLow = sp.filter((p) => p.sides.diff <= -R.sideRep);
  const trail = leftLow.length >= rightLow.length ? "left" : "right";
  const tr = trail === "left" ? leftLow : rightLow;
  const diffs = tr.map((p) => Math.round(Math.abs(p.sides.diff)));
  const lo = diffs.length ? Math.min(...diffs) : 0,
    hi = diffs.length ? Math.max(...diffs) : 0;
  const other = trail === "left" ? "right" : "left";
  return {
    sessions: sp.length,
    trailing: tr.length ? trail : null,
    trailSessions: tr.length,
    diffMin: lo,
    diffMax: hi,
    notable:
      tr.length >= R.sideSessions &&
      tr.length / sp.length >= R.sideShare &&
      gstMean(tr.map((p) => Math.abs(p.sides.diff))) >= R.sideMean,
    text: tr.length
      ? `${gstName(trail)} trails ${other} by ${lo === hi ? gstPlural(lo, "rep") : `${lo} to ${hi} reps`} in ${tr.length} of ${gstPlural(sp.length, "session")}.`
      : `Left and right even in ${gstPlural(sp.length, "session")} done one side at a time.`,
  };
}

// ---- The model ---------------------------------------------------------------------------------
//
// build({ log, today }) -> model. `log` is the gym_set_log answer; `today` the Sol day
// ("YYYY-MM-DD"; anything else throws at once). Workouts dated after `today` are left out. Dates are Sol days, weights pounds.
//
// model = {
//   today, weekStart (this week's Monday), early (under 4 weeks of history), weeksOfData,
//   band: [10, 20], rules: GST_RULES,
//   totals: { sessions, lifts, sets, records (weight and est. 1RM), liftsWithTrend },
//   sessions: [Session] newest first, sessionById,
//   lifts: [Lift] most sessions first (then newest, then name), liftById,
//   muscles: [Unit] (19, vocabulary order), muscleById, areas: [Unit] (15), areaById,
//   muscleOrder (the 19 ids in list order), groups (GST_GROUPS),
//   weeks: [Week] Monday weeks from the first workout's week to this one,
//   records: [Record] every record the server gave, newest workout first,
//   week: { week_start, workouts: { now, avg }, sets: { now, avg }, records: { now, avg },
//           avgWeeks, byNow: { workouts, sets } | null (the last 4 full weeks cut at today's
//           weekday; null under 2 of them), length: { median | null, n } (true length of the
//           latest 10 timed workouts; null under 3) }
//                        the strip above the tabs; records count weight and est. 1RM only, so
//                        `records.now` equals Records → Recent for this week as it opens
// }
// Session = { id, day_type_id, name, date, week, started_at, finished_at, minutes, auto_finished,
//   note, sets (main sets), drops, volume (every rep, drops too), lifts: [SessionLift],
//   records: [Record] }
// SessionLift = { exercise_id, name, sets: [Set] (main, place order), drops: [Set], best, top,
//   e1rm, volume }
// Set = { weight, reps, reps_left, reps_right, e1rm } (+ id, position on lift points' sets);
//   `reps` is the weaker side for one side at a time.
// Lift = { id, name, primary, secondary, equipment, custom, archived,
//   area (GST_AREAS key), group (GST_GROUPS id), main (the muscle its icon shows),
//   sessions, sets, points: [Point] oldest first, firstDate, lastDate, daysSince,
//   metric: "e1rm" | "best" (best set when the newest best set is over 10 reps or bodyweight),
//   basis: "e1rm" | "reps" (what the status is judged on: reps when the newest session's best
//     set is at bodyweight; see gstStatus), added,
//   value (est. 1RM lb, or the best set's weight), last (newest session's best set),
//   status: "new" | "up" | "flat" | "down", stalled, flatRun, statusText,
//   trendPct, trendAbs (est. 1RM lb, last 2 sessions against the baseline; null when basis is
//     "reps"),
//   baseline: { value, kind: "weeks" | "before" | "first", text, unit: "lb" | "reps" } | null,
//   change: { status: "new" | "up" | "same" | "down", abs (in `unit`, or null), unit ("lb", or
//     "reps" when basis is "reps"), figure, against, line }
//     The ONE figure the lift row's chip and the lift page's header both show: `figure` is the
//     chip's text ("+4 lb", "−3 lb", "+3 reps", "up", "down", "holding", "stalled"; null for
//     new), `line`
//     spells its span ("+4 lb against 3 to 8 weeks ago").
//   changeAll: { fromDate, from, to, abs (in the lift's metric), e1rmAbs, pct, fromSet, toSet,
//     repsAbs (best-set reps, newest against first) }
//     | null, the small all-time fact ("Since Aug 22: +10 lb"),
//   records: { heaviest, bestE1rm, byReps, byRepsShown }: heaviest and bestE1rm are the server's
//     bests ({ weight, reps, reps_left, reps_right, e1rm, date }, null if it sent none); byReps
//     the best weight at each rep count of the user's main sets ({ reps, weight, date, workout_id }),
//     byRepsShown 5, 8, 10, 12 where the user has 2 or more of them, else the first 4,
//   bests: { ready (2+ sessions and the server's bests), isNew, heaviestNew, bestNew }: New when
//     set in the last 7 days and not in the lift's first session,
//   sides (one side at a time, gstSidesOf) | null,
//   toBeat: { date, workout_id, sets (last time's main sets), best (the server's best) },
//   dropPoints: [{ date, weight, reps, reps_left, reps_right, from_weight, from_reps }] oldest
//     first, dropTrend: logic.js gymDropTrend(dropPoints) | null }
// Point = { date, workout_id, day_type_id, day (workout name), sets (main, with id and position),
//   drops, best, top, e1rm, topWeight, volume, sides: { sets, left, right, diff } | null,
//   records: ["weight" | "e1rm" | "reps"] (the server's, this lift, this workout) }
// Unit (a muscle or an area) = { id, name, area (muscles), group (muscles), muscles (areas),
//   weeks: [{ week_start, main, help, total }], thisWeek: { main, help, total },
//   avg4: { total, main, help, weeks }, avg12: { ...same }, lastDate (last main set), lastAny,
//   daysSince, lifts: [{ id, role: "main" | "help", sets }], band: "below" | "in" | "above" |
//   null (avg4 against 10 to 20), trained }
//   A muscle's sets: 1 per main set whose lift lists it as primary, 0.5 per one that lists it as
//   secondary (both when a lift lists it twice), so a week's total equals gym_heatmap's
//   by_week muscle_load. An area: 1 when any of the lift's primary muscles is in the area, else
//   0.5 when any secondary is (a set counts once for the area). Averages are over complete
//   Monday weeks before this one, at most 4 or 12, fewer while history is shorter (`weeks`).
// Week = { week_start, current, workouts, sets, records (weight and est. 1RM), repRecords,
//   sessionIds }
// Record = { exercise_id, set_id, name, kind, weight, reps, reps_left, reps_right, e1rm, date,
//   workout_id, day }
function gstBuild({ log, today } = {}) {
  const R = GST_RULES;
  if (!gstIsDay(today))
    throw new Error(`gym stats: today must be a Sol day (YYYY-MM-DD), not ${JSON.stringify(today)}`);
  const ex = log?.exercises || {};
  const bests = log?.bests || {};
  const exName = (id) => ex[id]?.name || "Exercise";
  const thisWeek = GST_L.gymWeekStart(today);
  // Oldest first by start time.
  const chrono = (log?.workouts || [])
    .filter((w) => w && w.habit_day && w.habit_day <= today)
    .sort((a, b) => gstTime(a.started_at) - gstTime(b.started_at));

  // ---- Sessions
  const sessions = chrono.map((w) => {
    const order = [];
    const by = new Map();
    for (const s of gstByPosition(w.sets)) {
      if (!by.has(s.exercise_id)) {
        by.set(s.exercise_id, []);
        order.push(s.exercise_id);
      }
      by.get(s.exercise_id).push(s);
    }
    const lifts = [];
    for (const id of order) {
      const all = by.get(id);
      const mains = all.filter((s) => !gstIsDrop(s));
      if (!mains.length) continue;
      const best = gstBest(mains);
      lifts.push({
        exercise_id: id,
        name: exName(id),
        sets: mains.map((s) => ({ ...gstSet(s), id: s.id, position: s.position })),
        drops: all
          .filter(gstIsDrop)
          .map((s) => ({ ...gstSet(s), id: s.id, position: s.position, drop_of: s.drop_of })),
        best: gstSet(best),
        top: gstSet(gstTop(mains)),
        e1rm: gstE1rm(best),
        volume: all.reduce((n, s) => n + gstVol(s), 0),
        rests: gstRests(mains),
      });
    }
    const records = (w.records || []).map((r) => ({
      exercise_id: r.exercise_id,
      set_id: r.set_id ?? null,
      name: exName(r.exercise_id),
      kind: r.kind,
      weight: gstNum(r.weight),
      reps: gstNum(r.reps),
      reps_left: r.reps_left ?? null,
      reps_right: r.reps_right ?? null,
      e1rm: r.e1rm ?? gstE1rm(r),
      date: w.habit_day,
      workout_id: w.id,
      day: w.name || "Workout",
    }));
    const sets = (w.sets || []).filter((s) => !gstIsDrop(s)).length;
    return {
      id: w.id,
      day_type_id: w.day_type_id || null,
      name: w.name || "Workout",
      date: w.habit_day,
      week: GST_L.gymWeekStart(w.habit_day),
      started_at: w.started_at,
      finished_at: w.finished_at || null,
      minutes: gstNum(w.minutes),
      activeMin: gstActiveMin(w.sets),
      auto_finished: Boolean(w.auto_finished),
      note: w.note || null,
      sets,
      drops: (w.sets || []).length - sets,
      volume: (w.sets || []).reduce((n, s) => n + gstVol(s), 0),
      lifts,
      records,
    };
  });
  // The earliest Sol day (a workout's day can be earlier than one that started before it).
  const firstDate = sessions.reduce((d, s) => (!d || s.date < d ? s.date : d), null);
  const firstWeek = firstDate ? GST_L.gymWeekStart(firstDate) : thisWeek;

  // ---- Lifts
  const liftMap = new Map();
  for (const s of sessions) {
    for (const l of s.lifts) {
      let x = liftMap.get(l.exercise_id);
      if (!x) {
        const e = ex[l.exercise_id] || {};
        x = {
          id: l.exercise_id,
          name: l.name,
          primary: [...(e.primary || [])],
          secondary: [...(e.secondary || [])],
          equipment: e.equipment || null,
          custom: Boolean(e.custom),
          archived: Boolean(e.archived),
          points: [],
        };
        liftMap.set(l.exercise_id, x);
      }
      const one = l.sets.filter(gstSides);
      x.points.push({
        date: s.date,
        workout_id: s.id,
        day_type_id: s.day_type_id,
        day: s.name,
        sets: l.sets,
        drops: l.drops,
        best: l.best,
        e1rm: l.e1rm,
        top: l.top,
        topWeight: l.top.weight,
        volume: l.volume,
        sides: one.length
          ? {
              sets: one.length,
              left: one.reduce((n, z) => n + z.reps_left, 0),
              right: one.reduce((n, z) => n + z.reps_right, 0),
              diff: gstMean(one.map((z) => z.reps_right - z.reps_left)),
            }
          : null,
        records: s.records.filter((r) => r.exercise_id === l.exercise_id).map((r) => r.kind),
        rests: l.rests,
      });
    }
  }
  const newFrom = GST_L.addDays(today, -(R.newDays - 1));
  const lifts = [...liftMap.values()].map((x) => {
    const pts = x.points;
    const n = pts.length;
    const last = pts[n - 1];
    const first = pts[0];
    const metric = last.best.reps > R.bestReps || !(last.best.weight > 0) ? "best" : "e1rm";
    const basis = last.best.weight > 0 ? "e1rm" : "reps";
    const basisPts = pts.filter((p) => (basis === "reps" ? !(p.best.weight > 0) : p.best.weight > 0));
    const st = gstStatus(basisPts, basis);
    const metricOf = (p) => (metric === "best" ? p.best.weight : p.e1rm);
    const changeAll =
      n >= 2
        ? {
            fromDate: first.date,
            from: metricOf(first),
            to: metricOf(last),
            abs: Math.round((metricOf(last) - metricOf(first)) * 100) / 100,
            e1rmAbs: last.e1rm - first.e1rm,
            pct: first.e1rm ? gstR1((100 * (last.e1rm - first.e1rm)) / first.e1rm) : 0,
            fromSet: first.best,
            toSet: last.best,
            repsAbs: last.best.reps - first.best.reps,
          }
        : null;
    // The chip and the header: one figure.
    let change;
    const unit = basis === "reps" ? "reps" : "lb";
    if (st.status === "new")
      change = { status: "new", abs: null, unit, figure: null, against: null, line: null };
    else {
      const status = st.status === "up" ? "up" : st.status === "down" ? "down" : "same";
      // In pounds of est. 1RM, or in reps for a lift judged by reps; none for a weighted lift
      // shown by its best set (over 10 reps).
      const abs = status === "same" ? 0 : (metric === "best" && basis === "e1rm") || !st.abs ? null : st.abs;
      const figure =
        status === "same"
          ? st.stalled
            ? "stalled"
            : "holding"
          : abs != null
            ? gstSigned(abs, unit)
            : status;
      change = {
        status,
        abs,
        unit,
        figure,
        against: st.baseline.text,
        line: `${figure} against ${st.baseline.text}`,
      };
    }
    // Records: the server's bests; the best weight at each rep count from the user's main sets.
    const b = bests[x.id] || {};
    const best = b.best
      ? {
          weight: gstNum(b.best.weight),
          reps: gstNum(b.best.reps),
          reps_left: b.best.reps_left ?? null,
          reps_right: b.best.reps_right ?? null,
          e1rm: gstNum(b.best.e1rm),
          date: b.best.date || null,
        }
      : null;
    const heaviest = b.heaviest
      ? {
          weight: gstNum(b.heaviest.weight),
          reps: gstNum(b.heaviest.reps),
          reps_left: b.heaviest.reps_left ?? null,
          reps_right: b.heaviest.reps_right ?? null,
          e1rm: gstNum(b.heaviest.e1rm),
          date: b.heaviest.date || null,
        }
      : null;
    const byRepsMap = new Map();
    for (const p of pts) {
      for (const s of p.sets) {
        const cur = byRepsMap.get(s.reps);
        if (!cur || s.weight > cur.weight)
          byRepsMap.set(s.reps, { reps: s.reps, weight: s.weight, date: p.date, workout_id: p.workout_id });
      }
    }
    const byReps = [...byRepsMap.values()].sort((a, c) => a.reps - c.reps);
    const wanted = [5, 8, 10, 12].map((r) => byRepsMap.get(r)).filter(Boolean);
    const isNew = (d) => Boolean(d) && d !== first.date && d >= newFrom && d <= today;
    const ready = n >= 2 && Boolean(best && heaviest);
    const main = x.primary[0] || x.secondary[0] || null;
    const statusText =
      st.status === "new"
        ? R.trendMin - basisPts.length === 1
          ? "1 more session for a trend"
          : `${R.trendMin - basisPts.length} more sessions for a trend`
        : { up: "Improving", flat: st.stalled ? "Stalled" : "Holding", down: "Slipping" }[st.status];
    const dropPoints = gstDropPoints(chrono, x.id);
    return {
      id: x.id,
      name: x.name,
      primary: x.primary,
      secondary: x.secondary,
      equipment: x.equipment,
      custom: x.custom,
      archived: x.archived,
      area: gstAreaOfLift(x.primary),
      group: gstGroupOf(main),
      main,
      sessions: n,
      sets: pts.reduce((a, p) => a + p.sets.length, 0),
      points: pts,
      firstDate: first.date,
      lastDate: last.date,
      daysSince: gstDays(last.date, today),
      metric,
      basis,
      value: metric === "best" ? last.best.weight : last.e1rm,
      last: last.best,
      status: st.status,
      stalled: st.stalled,
      flatRun: st.status === "new" ? 0 : st.run,
      statusText,
      trendPct: st.pct,
      // est. 1RM lb for a lift judged by est. 1RM; null for one judged by reps (change.abs).
      trendAbs: basis === "reps" ? null : st.abs,
      baseline: st.baseline,
      change,
      changeAll,
      records: {
        heaviest,
        bestE1rm: best,
        byReps,
        byRepsShown: wanted.length >= 2 ? wanted : byReps.slice(0, 4),
      },
      bests: {
        ready,
        isNew: ready && (isNew(heaviest.date) || isNew(best.date)),
        heaviestNew: ready && isNew(heaviest.date),
        bestNew: ready && isNew(best.date),
      },
      sides: gstSidesOf(pts),
      toBeat: { date: last.date, workout_id: last.workout_id, sets: last.sets, best },
      dropPoints,
      dropTrend: GST_L.gymDropTrend(dropPoints),
      rate: gstRate(basisPts, basis),
      rest: gstRestOf(pts),
      sinceRecord: gstSinceRecord(basisPts, basis, today),
    };
  });
  lifts.sort(
    (a, b) =>
      b.sessions - a.sessions ||
      (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : 0) ||
      a.name.localeCompare(b.name),
  );

  // ---- Records, newest workout first (the server's order within a workout)
  const records = [...sessions].reverse().flatMap((s) => s.records);
  const isMain = (r) => GST_MAIN_KINDS.includes(r.kind);

  // ---- Weeks
  const weekKeys = [];
  // Capped, so a far-off date can never make this loop for long.
  const startWeek =
    gstDays(firstWeek, thisWeek) / 7 >= R.maxWeeks
      ? GST_L.addDays(thisWeek, -7 * (R.maxWeeks - 1))
      : firstWeek;
  for (let w = startWeek; w <= thisWeek && weekKeys.length < R.maxWeeks; w = GST_L.addDays(w, 7))
    weekKeys.push(w);
  const weeks = weekKeys.map((w) => {
    const list = sessions.filter((s) => s.week === w);
    const recs = list.flatMap((s) => s.records);
    return {
      week_start: w,
      current: w === thisWeek,
      workouts: list.length,
      sets: list.reduce((n, s) => n + s.sets, 0),
      records: recs.filter(isMain).length,
      repRecords: recs.filter((r) => r.kind === "reps").length,
      sessionIds: list.map((s) => s.id),
    };
  });
  const done = weeks.filter((w) => !w.current);
  const avgOf = (list, f) => (list.length ? gstR1(gstMean(list.map(f))) : null);

  // ---- Muscles and areas
  const rowsFor = () => weekKeys.map((w) => ({ week_start: w, main: 0, help: 0, total: 0 }));
  // Workouts a week with 2+ main sets for the unit, over the last 4 full weeks.
  const fullWeeks4 = done.slice(-4).map((w) => w.week_start);
  const finish = (rows, liftsHit, lastMain, lastAny, hits = new Map()) => {
    for (const r of rows) r.total = r.main + 0.5 * r.help;
    const complete = rows.filter((r) => r.week_start !== thisWeek);
    const avg = (k) => {
      const list = complete.slice(-k);
      return {
        total: avgOf(list, (r) => r.total) ?? 0,
        main: avgOf(list, (r) => r.main) ?? 0,
        help: avgOf(list, (r) => r.help) ?? 0,
        weeks: list.length,
      };
    };
    const now = rows.find((r) => r.week_start === thisWeek) || { main: 0, help: 0, total: 0 };
    const a4 = avg(4);
    return {
      weeks: rows,
      thisWeek: { main: now.main, help: now.help, total: now.total },
      avg4: a4,
      avg12: avg(12),
      lastDate: lastMain,
      lastAny,
      daysSince: lastMain ? gstDays(lastMain, today) : null,
      lifts: [...liftsHit.values()].sort((a, b) =>
        a.role === b.role ? b.sets - a.sets : a.role === "main" ? -1 : 1,
      ),
      band: a4.weeks ? (a4.total < GST_BAND[0] ? "below" : a4.total > GST_BAND[1] ? "above" : "in") : null,
      trained: Boolean(lastAny),
      freq4: {
        perWeek: fullWeeks4.length
          ? gstR1(fullWeeks4.reduce((n, w) => n + (hits.get(w) || 0), 0) / fullWeeks4.length)
          : null,
        weeks: fullWeeks4.length,
      },
    };
  };
  // `roles(e)` -> { main, help } set counts one set of exercise e adds to this unit.
  const unitOf = (roles) => {
    const rows = rowsFor();
    const idx = new Map(weekKeys.map((w, i) => [w, i]));
    let lastMain = null,
      lastAny = null;
    const liftsHit = new Map();
    const hits = new Map();
    for (const s of sessions) {
      const row = rows[idx.get(s.week)];
      if (!row) continue;
      let sessionMain = 0;
      for (const l of s.lifts) {
        const { main, help } = roles(ex[l.exercise_id] || {});
        if (!main && !help) continue;
        const k = l.sets.length;
        sessionMain += main * k;
        row.main += main * k;
        row.help += help * k;
        if (main) lastMain = s.date;
        lastAny = s.date;
        const h = liftsHit.get(l.exercise_id) || { id: l.exercise_id, role: main ? "main" : "help", sets: 0 };
        h.sets += k;
        if (main) h.role = "main";
        liftsHit.set(l.exercise_id, h);
      }
      if (sessionMain >= R.freqSets) hits.set(s.week, (hits.get(s.week) || 0) + 1);
    }
    return finish(rows, liftsHit, lastMain, lastAny, hits);
  };
  const muscles = GST_MUSCLES.map((m) => ({
    id: m,
    name: gstName(m),
    area: gstAreaOfMuscle(m),
    group: gstGroupOf(m),
    ...unitOf((e) => ({
      main: (e.primary || []).filter((x) => x === m).length,
      help: (e.secondary || []).filter((x) => x === m).length,
    })),
  }));
  const areas = Object.entries(GST_AREAS).map(([a, ms]) => ({
    id: a,
    name: gstName(a),
    muscles: ms,
    ...unitOf((e) => {
      const main = (e.primary || []).some((x) => ms.includes(x)) ? 1 : 0;
      return { main, help: !main && (e.secondary || []).some((x) => ms.includes(x)) ? 1 : 0 };
    }),
  }));

  // ---- This week's strip
  const cur = weeks[weeks.length - 1] || { workouts: 0, sets: 0, records: 0 };
  const last4 = done.slice(-4);
  // The same weeks cut at today's weekday ("this week by this point"), and the
  // median true length (first set to last) of the latest timed workouts.
  const dayOfWeek = gstDays(thisWeek, today);
  const upTo = (w) =>
    sessions.filter((s) => s.week === w.week_start && gstDays(w.week_start, s.date) <= dayOfWeek);
  const timed = sessions
    .filter((s) => s.activeMin != null)
    .sort((a, b) => gstTime(b.started_at) - gstTime(a.started_at))
    .slice(0, R.lengthLookback);
  const weeksOfData = firstDate ? gstDays(firstDate, today) / 7 : 0;
  return {
    today,
    weekStart: thisWeek,
    early: weeksOfData < R.early,
    weeksOfData: gstR1(weeksOfData),
    band: GST_BAND,
    rules: GST_RULES,
    totals: {
      sessions: sessions.length,
      lifts: lifts.length,
      sets: sessions.reduce((n, s) => n + s.sets, 0),
      records: records.filter(isMain).length,
      liftsWithTrend: lifts.filter((l) => l.status !== "new").length,
    },
    sessions: [...sessions].reverse(),
    sessionById: Object.fromEntries(sessions.map((s) => [s.id, s])),
    lifts,
    liftById: Object.fromEntries(lifts.map((l) => [l.id, l])),
    muscles,
    muscleById: Object.fromEntries(muscles.map((m) => [m.id, m])),
    areas,
    areaById: Object.fromEntries(areas.map((a) => [a.id, a])),
    muscleOrder: GST_MUSCLE_ORDER,
    groups: GST_GROUPS,
    weeks,
    records,
    week: {
      week_start: thisWeek,
      workouts: { now: cur.workouts, avg: avgOf(last4, (w) => w.workouts) },
      sets: { now: cur.sets, avg: avgOf(last4, (w) => w.sets) },
      records: { now: cur.records, avg: avgOf(last4, (w) => w.records) },
      avgWeeks: last4.length,
      today,
      byNow:
        last4.length >= R.byNowMin
          ? {
              workouts: avgOf(last4, (w) => upTo(w).length),
              sets: avgOf(last4, (w) => upTo(w).reduce((n, s) => n + s.sets, 0)),
            }
          : null,
      length: {
        median: timed.length >= R.lengthMin ? Math.round(gstMedian(timed.map((s) => s.activeMin))) : null,
        n: timed.length,
      },
    },
  };
}

// ---- Numbers to beat (the workout view, panel/gym-workout.js) ----------------------------------
//
// "Last time" for a lift is the newest finished workout with a main set of that lift that
// started before the workout being logged (any day type). Sets are numbered within the lift's
// own main sets (logic.js gymSetNos); drops are never compared, never targets and never marked.

// Last time for one lift from the set log: { workout_id, date, started_at, sets (every set in
// the API's order, each drop marked `drop: true`), mains (main sets), best (best main set) } or
// null. `before`: the started_at of the workout being logged (null: the newest finished one);
// `exclude`: a workout id never taken (the workout itself, when it was reopened).
function gstLastTime(log, exerciseId, { before = null, exclude = null } = {}) {
  let found = null;
  for (const w of log?.workouts || []) {
    if (!w || w.id === exclude || (before && !(gstTime(w.started_at) < gstTime(before)))) continue;
    if (found && !(gstTime(w.started_at) > gstTime(found.w.started_at))) continue;
    const mine = (w.sets || []).filter((s) => s.exercise_id === exerciseId);
    if (!mine.some((s) => !gstIsDrop(s))) continue;
    found = { w, mine };
  }
  if (!found) return null;
  const sets = found.mine.map((s) => ({ ...gstSet(s), id: s.id, drop: gstIsDrop(s) }));
  const mains = sets.filter((s) => !s.drop);
  return {
    workout_id: found.w.id,
    date: found.w.habit_day,
    started_at: found.w.started_at,
    sets,
    mains,
    best: gstBest(mains),
  };
}

// The most reps the user has done in one main set at exactly `weight` (the lift page's To beat card,
// styles-gym.js), from the set log: { weight, reps, reps_left, reps_right, date, workout_id } or null when the user
// has no main set at that weight. Finished workouts only (a workout with `finished_at: null` is
// skipped), started before `before` and never `exclude` (the same rule as lastTime, so it agrees
// with To beat). Drops never count; a set at a heavier weight never counts for a lighter one; one
// side at a time counts its weaker side; bodyweight is weight 0. A tie keeps the earlier set
// (oldest workout, then position), as the server's records do.
function gstMostRepsAt(log, exerciseId, weight, { before = null, exclude = null } = {}) {
  const want = gstNum(weight);
  const reps = (s) => (gstSides(s) ? Math.min(gstNum(s.reps_left), gstNum(s.reps_right)) : gstNum(s.reps));
  const list = (log?.workouts || [])
    .filter(
      (w) =>
        w &&
        w.id !== exclude &&
        w.finished_at !== null &&
        !(before && !(gstTime(w.started_at) < gstTime(before))),
    )
    .sort((a, b) => gstTime(a.started_at) - gstTime(b.started_at));
  let found = null;
  for (const w of list) {
    for (const s of gstByPosition(w.sets)) {
      if (s.exercise_id !== exerciseId || gstIsDrop(s) || Math.abs(gstNum(s.weight) - want) > 1e-9) continue;
      const r = reps(s);
      if (!(r > 0) || (found && !(r > found.reps))) continue;
      found = {
        weight: gstNum(s.weight),
        reps: r,
        reps_left: s.reps_left ?? null,
        reps_right: s.reps_right ?? null,
        date: w.habit_day || null,
        workout_id: w.id,
      };
    }
  }
  return found;
}

// The set to beat for main set number `n` (1-based): last time's set n, or its last main set once
// the user has logged more sets than last time. { set, n } (n: the number of that set last time), or
// null without a last time.
function gstTargetSet(mains, n) {
  const list = (mains || []).filter((s) => !gstIsDrop(s));
  if (!list.length || !(n >= 1)) return null;
  const k = Math.min(Math.floor(n), list.length);
  return { set: list[k - 1], n: k };
}

// `now` against `then` (both main sets): "up" | "same" | "down". At the same weight the reps
// decide (one side at a time: the weaker side, which `reps` is), so one more rep is always "up"
// even where the rounded est. 1RM would not move. At different weights the est. 1RM decides, and
// within max(1 lb, 0.5%) of last time is "same". A bodyweight set against a weighted one: the
// heavier wins.
function gstSetCmp(now, then) {
  const wn = gstNum(now?.weight),
    wt = gstNum(then?.weight);
  const rn = gstNum(now?.reps),
    rt = gstNum(then?.reps);
  if (wn === wt) return rn > rt ? "up" : rn < rt ? "down" : "same";
  if (!(wn > 0) || !(wt > 0)) return wn > wt ? "up" : "down";
  const a = gstE1rm(now),
    b = gstE1rm(then);
  const tol = Math.max(GST_RULES.sameMinLb, (b * GST_RULES.samePct) / 100);
  return a - b > tol ? "up" : b - a > tol ? "down" : "same";
}

// Whether a logged set earns a trophy (a new best est. 1RM):
//   confirmed  the set is on Sol (not `pending`, no "tmp-" id): only when the server's records
//              for this workout (`records`, the `gym` read's active.records or the workout's own)
//              name this set with an est. 1RM record. The server names one per lift per workout
//              (its best set), so an earlier trophy can move to a better set logged later.
//   on its way est. 1RM above `best` (the lift's best before this workout: the set log's bests,
//              or the catalog's `best` as a fallback) and weighted; a `best` dated `day` (the
//              workout's own Sol day, which the catalog's best may include) is ignored.
// Never for a drop, and never on a lift's first session (no `best`, `first` true).
function gstSetTrophy(set, { records = [], best = null, day = null, first = false } = {}) {
  if (!set || gstIsDrop(set) || first) return false;
  const pending = Boolean(set.pending) || String(set.id ?? "").startsWith("tmp-");
  if (!pending)
    return (records || []).some(
      (r) => r && r.set_id != null && r.set_id === set.id && GST_TROPHY_KINDS.includes(r.kind),
    );
  if (!best || (day && best.date === day) || !(gstNum(set.weight) > 0)) return false;
  const bar = best.e1rm != null ? gstNum(best.e1rm) : gstE1rm(best);
  return gstE1rm(set) > bar;
}

// A logged set's mark: "trophy" | "up" | "same" | "down", or null (a drop, or nothing to compare
// with). `target` is the set it is compared with (gstTargetSet(...).set).
function gstSetMark(set, target, trophy = false) {
  if (!set || gstIsDrop(set)) return null;
  if (trophy) return "trophy";
  return target ? gstSetCmp(set, target) : null;
}

// Whether a lift beat last time: today's best main set against last time's best main set (by
// est. 1RM, gstSetCmp), or a trophy on any set today (a new best always beats last time). null
// when there is no main set today or no last time (such a lift is not counted).
function gstLiftBeaten(todayMains, lastMains, { trophy = false } = {}) {
  const now = gstBest((todayMains || []).filter((s) => !gstIsDrop(s)));
  const then = gstBest((lastMains || []).filter((s) => !gstIsDrop(s)));
  if (!now || !then) return null;
  return trophy || gstSetCmp(now, then) === "up";
}

// Everything the workout view draws for one lift: `sets` are today's sets of the lift in the
// app's order (drops after their main set, as gymApply leaves them), `last` gstLastTime(...) or
// null (or the catalog fallback in the same shape), `best` the best before this workout,
// `records` the workout's server records, `day` its Sol day. Returns
//   { has (a last time with main sets), logged (main sets today), next (the next set's number),
//     target ({ set, n } for the next set, or null), marks: Map(set id -> { kind, n, target }),
//     beaten (gstLiftBeaten) }
function gstLiftLog(sets, last, { best = null, records = [], day = null } = {}) {
  const list = (sets || []).filter(Boolean);
  const nos = GST_L.gymSetNos(list);
  const mains = list.filter((s) => !gstIsDrop(s));
  const lastMains = (last?.mains || last?.sets || []).filter((s) => !gstIsDrop(s));
  const has = lastMains.length > 0;
  const marks = new Map();
  let trophy = false;
  list.forEach((s, i) => {
    if (gstIsDrop(s)) return;
    const t = has ? gstTargetSet(lastMains, nos[i].n) : null;
    const won = has && gstSetTrophy(s, { records, best, day, first: !has });
    if (won) trophy = true;
    const kind = gstSetMark(s, t?.set || null, won);
    if (kind) marks.set(String(s.id), { kind, n: nos[i].n, target: t?.set || null });
  });
  return {
    has,
    logged: mains.length,
    next: mains.length + 1,
    target: has ? gstTargetSet(lastMains, mains.length + 1) : null,
    marks,
    beaten: has ? gstLiftBeaten(mains, lastMains, { trophy }) : null,
  };
}

// The header's tally and the summary's count, from each lift's gstLiftLog (or { has, logged,
// beaten }): a lift is counted once it has a main set today AND a last time. Before any counted
// lift: "4 lifts with numbers to beat" (the lifts with a last time). The finished-workout summary
// uses the same count, so the two never disagree.
//   { lifts, withLast, counted, beaten, started, text }
function gstTally(lifts) {
  const list = (lifts || []).filter(Boolean);
  const withLast = list.filter((x) => x.has).length;
  const counted = list.filter((x) => x.has && x.logged > 0);
  const beaten = counted.filter((x) => x.beaten === true).length;
  const word = (k) => (k === 1 ? "lift" : "lifts");
  let text;
  if (!list.length) text = "Add a lift to see the numbers to beat";
  else if (!withLast) text = "First time for these lifts: nothing to beat yet";
  else if (!counted.length) text = `${withLast} ${word(withLast)} with numbers to beat`;
  else text = `Beat last time on ${beaten} of ${counted.length} ${word(counted.length)} so far`;
  return { lifts: list.length, withLast, counted: counted.length, beaten, started: counted.length > 0, text };
}

export const solGymStats = {
  RULES: GST_RULES,
  BAND: GST_BAND,
  MUSCLES: GST_MUSCLES,
  AREAS: GST_AREAS,
  GROUPS: GST_GROUPS,
  MUSCLE_ORDER: GST_MUSCLE_ORDER,
  MAIN_KINDS: GST_MAIN_KINDS,
  TROPHY_KINDS: GST_TROPHY_KINDS,
  isDrop: gstIsDrop,
  e1rm: gstE1rm,
  best: gstBest,
  setText: gstSetText,
  signed: gstSigned,
  groupOf: gstGroupOf,
  muscleName: gstName,
  dropPoints: gstDropPoints,
  rate: gstRate,
  rests: gstRests,
  restOf: gstRestOf,
  clock: gstClock,
  activeMin: gstActiveMin,
  sessionLength: gstSessionLength,
  balance: gstBalance,
  sinceRecord: gstSinceRecord,
  liftCounts: gstLiftCounts,
  build: gstBuild,
  lastTime: gstLastTime,
  mostRepsAt: gstMostRepsAt,
  top: (sets) => ((sets || []).length ? gstTop(sets) : null),
  targetSet: gstTargetSet,
  setCmp: gstSetCmp,
  setTrophy: gstSetTrophy,
  setMark: gstSetMark,
  liftBeaten: gstLiftBeaten,
  liftLog: gstLiftLog,
  tally: gstTally,
};
