// The preview's two longer invented Gym histories, for gym-fake.js: ?gymlong and ?gymearly. Both
// are deterministic (a seeded random), so the same URL always draws the same screen, and made up
// to show what the analytics can say, from catalog lift names only:
//   "full"   (?gymlong) 16 Monday weeks ending this week: 63 workouts in the six-day rotation, a
//            deload week (week 9), a missed week (week 12), the rotation skipped past Legs at the
//            end (Legs last done 16 days before the anchor Wednesday), bench press improving fast,
//            triceps pushdown improving, lat pulldown creeping up, seated dumbbell shoulder press
//            stalled at 30 x 10, leg press slipping over its last sessions, ramping sets,
//            one-side sets (cable lateral raise with a persistent left deficit), core never
//            trained, a quiet month without records, a backfilled workout, an 85-minute one, an
//            auto-finished one.
//   "early"  (?gymearly) someone's first weeks: 10 workouts over the last 3 Monday weeks (4, 4,
//            2), rotation from Push.
// Drop sets are added by gym-fake.js (a drop after the last set of every Dumbbell lateral raise
// and Triceps pushdown); a "drop" scheme here is only a lighter last
// set, saved as an ordinary set. Pure module (no DOM), also imported by gym-stats.test.mjs.

const GD_ORDER = ["Push", "Pull", "Legs", "Shoulders", "Chest and back", "Arms"];

// Which lifts each day type uses, by the day type's occurrence index k (0-based) in the history.
const GD_SLOTS = {
  Push: [
    () => "Barbell bench press",
    (k) => (k % 2 === 0 ? "Incline dumbbell press" : "Cable crossover"),
    (k) => (k % 2 === 0 ? "Dumbbell lateral raise" : null),
    () => "Triceps pushdown",
    (k) => (k % 4 === 2 ? "Rope pushdown" : "Overhead cable triceps extension"),
  ],
  Pull: [
    () => "Lat pulldown",
    () => "Machine row",
    (k) => (k % 3 === 2 ? "T-bar row" : "Seated cable row"),
    (k) => (k % 2 === 0 ? "Cable rear delt fly" : "Face pull"),
    (k) => (k % 3 === 0 ? "Dumbbell curl" : k === 4 ? "Hammer curl" : null),
  ],
  Legs: [
    () => "Leg press",
    () => "Leg extension",
    (k) => (k === 2 || k === 6 ? "Romanian deadlift" : k === 4 ? "Lying leg curl" : "Seated leg curl"),
    (k) => (k % 2 === 0 ? "Standing calf raise" : "Hip adduction machine"),
    (k) => (k === 1 || k === 5 ? "Hip abduction machine" : k === 3 ? "Back squat" : null),
  ],
  Shoulders: [
    () => "Seated dumbbell shoulder press",
    () => "Dumbbell lateral raise",
    () => "Cable rear delt fly",
    (k) => (k % 2 === 1 ? "Cable lateral raise" : k === 4 ? "Machine shoulder press" : "Face pull"),
  ],
  "Chest and back": [
    () => "Pec deck",
    (k) => (k % 2 === 0 ? "Smith machine incline press" : "Incline dumbbell press"),
    (k) => (k % 3 !== 2 ? "Lat pulldown" : "T-bar row"),
    (k) => (k % 2 === 1 ? "Seated cable row" : "Cable crossover"),
  ],
  Arms: [
    () => "Dumbbell curl",
    (k) => (k % 2 === 0 ? "Cable curl" : "Hammer curl"),
    (k) => (k % 3 !== 2 ? "Triceps pushdown" : "Rope pushdown"),
    (k) => (k % 2 === 1 ? "Overhead cable triceps extension" : null),
    (k) => (k % 2 === 0 ? "Wrist curl" : k === 3 ? "Preacher curl" : null),
  ],
};

// Per lift: starting working set (w x mid of reps), top-set rep range, plate step, trend over the
// 16 weeks ("gain": fractional change in est. 1RM), noise, one side at a time ("even": 2/3 equal,
// else right +1 or +2; "leftweak": left 2 reps short), how often a ramp (warm-up steps) is used.
const GD_LIFTS = {
  "Barbell bench press": {
    w: 135,
    reps: [4, 6],
    inc: 5,
    trend: "up",
    gain: 0.11,
    noise: 0.008,
    ramp: 0.7,
    recordRate: 1,
  },
  "Triceps pushdown": { w: 40, reps: [9, 11], inc: 5, trend: "up", gain: 0.15, noise: 0.01, ramp: 0.3 },
  "Lat pulldown": {
    w: 100,
    reps: [6, 8],
    inc: 5,
    trend: "up",
    gain: 0.09,
    noise: 0.008,
    ramp: 0.5,
    recordRate: 0.5,
  },
  "Seated dumbbell shoulder press": { w: 30, reps: [10, 10], inc: 5, trend: "stall" },
  "Leg press": { w: 170, reps: [8, 10], inc: 10, trend: "slip", ramp: 0.6 },
  "Machine row": { w: 70, reps: [8, 10], inc: 5, side: "even", sideShare: 0.5 },
  "Seated cable row": { w: 90, reps: [7, 9], inc: 5 },
  "T-bar row": { w: 70, reps: [7, 9], inc: 5, ramp: 0.5 },
  "Cable rear delt fly": { w: 10, reps: [10, 14], inc: 2.5, side: "even" },
  "Face pull": { w: 30, reps: [11, 14], inc: 5 },
  "Dumbbell curl": { w: 20, reps: [9, 11], inc: 5, side: "even" },
  "Hammer curl": { w: 25, reps: [8, 10], inc: 5 },
  "Cable curl": { w: 30, reps: [9, 11], inc: 5, side: "even" },
  "Preacher curl": { w: 40, reps: [8, 10], inc: 5 },
  "Wrist curl": { w: 20, reps: [12, 16], inc: 5 },
  "Overhead cable triceps extension": { w: 30, reps: [9, 11], inc: 5, side: "even" },
  "Rope pushdown": { w: 35, reps: [9, 11], inc: 5 },
  "Dumbbell lateral raise": { w: 15, reps: [10, 13], inc: 5, ramp: 0.2 },
  "Cable lateral raise": { w: 10, reps: [12, 14], inc: 2.5, side: "leftweak" },
  "Machine shoulder press": { w: 70, reps: [8, 10], inc: 5 },
  "Pec deck": { w: 95, reps: [8, 11], inc: 5, ramp: 0.3 },
  "Incline dumbbell press": { w: 45, reps: [7, 9], inc: 5, ramp: 0.3 },
  "Smith machine incline press": { w: 105, reps: [6, 8], inc: 5, ramp: 0.6 },
  "Cable crossover": { w: 25, reps: [9, 11], inc: 5 },
  "Leg extension": { w: 95, reps: [9, 11], inc: 5, ramp: 0.3 },
  "Seated leg curl": { w: 85, reps: [9, 11], inc: 5 },
  "Lying leg curl": { w: 65, reps: [8, 10], inc: 5 },
  "Romanian deadlift": { w: 125, reps: [7, 9], inc: 10, ramp: 0.6 },
  "Back squat": { w: 145, reps: [5, 7], inc: 10, ramp: 0.8 },
  "Standing calf raise": { w: 110, reps: [10, 16], inc: 10 },
  "Hip adduction machine": { w: 90, reps: [10, 12], inc: 5 },
  "Hip abduction machine": { w: 80, reps: [10, 12], inc: 5 },
};

// The full history's weeks (index 0 = 15 weeks before the anchor week), weekdays 0 = Monday.
const GD_FULL_WEEKS = [
  [0, 1, 3, 5],
  [0, 2, 3, 5],
  [0, 1, 3, 4, 5],
  [0, 1, 2, 4, 5],
  [0, 1, 3, 5],
  [0, 1, 2, 4, 5],
  [0, 1, 2, 3, 5],
  [0, 1, 3, 4, 5],
  [0, 2, 4], // week 9: deload
  [0, 1, 3, 5],
  [0, 1, 2, 4, 5],
  [2], // week 12: missed (one workout)
  [0, 1, 3, 5],
  [0, 2, 4, 5],
  [0, 2, 5],
  [0, 1],
];
const GD_DELOAD = 8;
const GD_SEED_FULL = 3;
const GD_SEED_EARLY = 2;
const GD_QUIET = new Set([8, 9, 10, 11]); // a month without records: deload, two rebuilding weeks, the missed week
const GD_NOTES = [
  "Good session.",
  "Short one today.",
  "Went lighter to work on form.",
  "Machine was taken, swapped a lift.",
  "Low energy, fewer sets.",
];

const gdE1rm = (w, r) => (!(w > 0) || !(r > 0) ? 0 : r === 1 ? Math.round(w) : Math.round(w * (1 + r / 30)));
const gdAddDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("en-CA");
};
const gdWeekStart = (iso) => {
  const d = new Date(`${iso}T12:00:00`);
  return gdAddDays(iso, -((d.getDay() + 6) % 7));
};
const gdAt = (iso, minutes) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setMinutes(Math.floor(minutes), Math.round((minutes % 1) * 60), 0);
  return d.toISOString();
};
// `total` sets spread over `n` lifts, the first lifts getting the extra ones.
const gdSpread = (total, n) =>
  Array.from({ length: n }, (_, i) => Math.floor(total / n) + (i < total % n ? 1 : 0));
const gdRound = (x, inc) => Math.max(inc, Math.round(x / inc) * inc);

// The Monday the invented history ends on: the week holding two days ago, so its Monday and
// Tuesday workouts are never in the future whatever day the preview is opened.
export function gdAnchor(today) {
  return gdWeekStart(gdAddDays(today, -2));
}

// Workouts in the fake's internal shape: { id, day_type_id, name, habit_day, started_at,
// finished_at, note, auto, sets: [{ id, exercise_id, weight, reps, reps_left, reps_right, created_at }] }.
//   key     "full" | "early"
//   exId    (name) -> exercise id;  dayId (name) -> day type id;  uid (prefix, n) -> UUID
export function inventGymHistory(key, { today, exId, dayId, uid, seed: seedIn = null }) {
  const early = key === "early";
  // Seeds picked so the random parts tell the designed story.
  let seed = seedIn ?? (early ? GD_SEED_EARLY : GD_SEED_FULL);
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const anchor = gdAnchor(today);

  // 1. The schedule: dates and day types.
  let plan = [];
  if (early) {
    const offs = [-14, -12, -11, -9, -7, -5, -3, -2, 0, 1];
    plan = offs.map((o, i) => ({ date: gdAddDays(anchor, o), type: GD_ORDER[i % 6] }));
  } else {
    GD_FULL_WEEKS.forEach((days, w) =>
      days.forEach((d) => plan.push({ date: gdAddDays(anchor, -(15 - w) * 7 + d), type: null })),
    );
    // Day types (below): backwards from the last workout (Arms), skipping Legs once between
    // the second-to-last week's Pull and Shoulders.
  }

  // Week index: 15 is the anchor week.
  for (const p of plan)
    p.week = 15 - Math.round((Date.parse(anchor) - Date.parse(gdWeekStart(p.date))) / (7 * 864e5));
  if (!early) {
    const skipAt = plan.findIndex((p) => p.week === 14 && p.date === gdAddDays(anchor, -7 + 5));
    plan[plan.length - 1].type = "Arms";
    const prev = (t) => GD_ORDER[(GD_ORDER.indexOf(t) + 5) % 6];
    for (let i = plan.length - 2; i >= 0; i--)
      plan[i].type = i + 1 === skipAt ? prev(prev(plan[i + 1].type)) : prev(plan[i + 1].type);
  }
  // The outliers: a workout logged after the fact (18 sets in 4 minutes), a long one (11 sets,
  // 85 minutes, a 26-minute gap), one the server finished automatically.
  const firstOf = (week, type) => {
    const i = plan.findIndex((p) => p.week === week && p.type === type);
    return i >= 0 ? i : plan.findIndex((p) => p.week === week);
  };
  const OUT = early
    ? { backfilled: 0, auto: 6, long: 8 }
    : { backfilled: firstOf(5, "Legs"), auto: firstOf(7, "Pull"), long: firstOf(12, "Chest and back") };

  // 2. Lifts per workout, and each lift's exposures (for the slipping lift's shape).
  const occ = {};
  const exposures = {};
  for (const p of plan) {
    const k = (occ[p.type] = (occ[p.type] ?? -1) + 1);
    p.lifts = [...new Set(GD_SLOTS[p.type].map((f) => f(k)).filter(Boolean))];
    for (const n of p.lifts) exposures[n] = (exposures[n] || 0) + 1;
  }

  // 3. Sets, in date order, against each exercise's history so far (backend record rules).
  const hist = {}; // name -> [{ w, r }]
  const seen = {}; // name -> exposures so far
  const prevTop = {}; // name -> last top weight
  const first = plan[0].date;
  const span = Math.max(1, (Date.parse(plan[plan.length - 1].date) - Date.parse(first)) / 864e5);
  let nW = 1,
    nS = 1;
  const pfx = early ? ["ae000000", "5e7e0000"] : ["a0000000", "5e700000"];

  // The best top set (W x r) for an est. 1RM target, sticking near last time's weight.
  // Wide (flat lifts): two reps either side of the usual range, at a small cost, so a light lift
  // can move a plate up or down instead of sitting on one weight.
  const topFor = (name, L, target, wide = false) => {
    let best = null;
    const last = prevTop[name];
    const lo = Math.max(1, L.reps[0] - (wide ? 3 : 0)),
      hi = L.reps[1] + (wide ? 3 : 0);
    for (let r = lo; r <= hi; r++) {
      const w0 = gdRound(target / (1 + r / 30), L.inc);
      for (const W of [w0 - L.inc, w0, w0 + L.inc]) {
        if (W < L.inc) continue;
        const out = Math.max(0, L.reps[0] - r, r - L.reps[1]);
        const cost =
          Math.abs(gdE1rm(W, r) - target) / target +
          0.008 * out +
          (last && !wide ? (0.004 * Math.abs(W - last)) / L.inc : 0) +
          rnd() * (wide ? 0.02 : 0.004);
        if (!best || cost < best.cost) best = { W, r, cost };
      }
    }
    return best;
  };

  // Record rules (services/gym.py workout_records): weight, e1rm, reps at that weight or heavier.
  const wouldRecord = (name, sets) => {
    const h = hist[name];
    if (!h?.length) return false;
    const bw = Math.max(...h.map((x) => x.w));
    const be = Math.max(...h.map((x) => gdE1rm(x.w, x.r)));
    return sets.some((s) => {
      if (s.weight > bw || gdE1rm(s.weight, s.reps) > be) return true;
      const at = h.filter((x) => x.w >= s.weight).map((x) => x.r);
      return at.length > 0 && s.reps > Math.max(...at);
    });
  };
  // Lower reps (then weight) until nothing would be a record.
  const clamp = (name, sets) => {
    for (let guard = 0; guard < 60 && wouldRecord(name, sets); guard++) {
      const h = hist[name];
      const bw = Math.max(...h.map((x) => x.w));
      const be = Math.max(...h.map((x) => gdE1rm(x.w, x.r)));
      for (const s of sets) {
        if (s.weight > bw) s.weight = bw;
        const atOrAbove = h.filter((x) => x.w >= s.weight).map((x) => x.r);
        const cap = atOrAbove.length ? Math.max(...atOrAbove) : Infinity;
        let r = Math.min(s.reps, cap);
        while (r > 1 && gdE1rm(s.weight, r) > be) r -= 1;
        if (r !== s.reps) setReps(s, r);
      }
    }
  };
  const setReps = (s, r) => {
    if (s.reps_left != null) {
      const d = r - s.reps;
      s.reps_left = Math.max(1, s.reps_left + d);
      s.reps_right = Math.max(1, s.reps_right + d);
      s.reps = Math.min(s.reps_left, s.reps_right);
    } else s.reps = r;
  };

  const workouts = [];
  plan.forEach((p, pi) => {
    const t = (Date.parse(p.date) - Date.parse(first)) / 864e5 / span;
    const deload = !early && p.week === GD_DELOAD;
    const quiet = !early && GD_QUIET.has(p.week);
    const backfilled = pi === OUT.backfilled;
    const long = pi === OUT.long;
    const auto = pi === OUT.auto;
    const sets = [];
    // Forced set counts for the two outliers: 18 sets (backfilled) and 11 sets (long).
    const forced = backfilled ? gdSpread(18, p.lifts.length) : long ? gdSpread(11, p.lifts.length) : null;
    p.lifts.forEach((name, li) => {
      const L = GD_LIFTS[name];
      const x = (seen[name] = (seen[name] ?? -1) + 1);
      let W, r;
      let allow;
      if (L.trend === "stall") {
        const seq = [
          [25, 11],
          [25, 12],
          [30, 8],
        ];
        [W, r] = x < seq.length ? seq[x] : [30, 10];
        allow = x <= seq.length; // the first 30 x 10 is a record; every one after it only matches it
      } else if (L.trend === "slip" && !early) {
        // Rises to 190 x 9, holds it, then slips over the last 3 sessions.
        const N = exposures[name];
        const rise = [
          [160, 8],
          [160, 10],
          [170, 9],
          [180, 9],
          [190, 8],
          [190, 9],
        ];
        const fall = [
          [180, 9],
          [170, 10],
          [170, 9],
        ];
        [W, r] = x >= N - 3 ? fall[x - (N - 3)] : rise[Math.min(x, rise.length - 1)];
        allow = x < rise.length;
      } else {
        const e0 = gdE1rm(L.w, Math.round((L.reps[0] + L.reps[1]) / 2));
        // Flat lifts creep up about 3% over the 16 weeks and wander ±5% around that.
        const gain = early ? 0 : (L.gain ?? 0.03);
        const noise = L.noise ?? 0.06;
        // Improving lifts climb by exposure (each session a little more); others wander ±4.5%.
        const prog = L.trend === "up" ? x / Math.max(1, exposures[name] - 1) : t;
        let tgt = e0 * (1 + gain * prog) * (1 + (rnd() * 2 - 1) * noise);
        // Records: an improving lift often, a flat one now and then (the first weeks of a new
        // routine, the early state, break plenty). A session that may not break one aims 1 to 6%
        // under the best so far, so a flat lift wanders below its record instead of sitting on it.
        allow = early || L.trend === "up" || rnd() < (x < 3 ? 0.2 : 0.06);
        const h = hist[name];
        if ((!allow || quiet) && h?.length) {
          const bestE = Math.max(...h.map((z) => gdE1rm(z.w, z.r)));
          tgt = L.trend === "up" ? Math.min(tgt, bestE) : Math.min(tgt, bestE * (0.985 - rnd() * 0.07));
        }
        ({ W, r } = topFor(name, L, tgt, true));
      }
      // Deload: lighter (the stalled press keeps its 30, only fewer sets) and fewer sets.
      if (deload && L.trend !== "stall") W = gdRound(W * 0.85, L.inc);
      const n = forced
        ? (forced[li] ?? 3)
        : deload
          ? 2 + (rnd() < 0.4 ? 1 : 0)
          : rnd() < 0.04
            ? 2
            : rnd() < 0.07
              ? 5
              : rnd() < 0.35
                ? 3
                : 4;
      const scheme =
        L.trend === "stall" || (L.trend === "slip" && !early)
          ? "straight"
          : rnd() < (L.ramp ?? 0.25)
            ? "ramp"
            : rnd() < 0.2
              ? "drop"
              : "straight";
      const mine = [];
      for (let k = 0; k < n; k++) {
        let w = W,
          reps = r;
        if (scheme === "ramp" && k < n - 1) {
          const back = n - 1 - k;
          w = Math.max(L.inc, W - back * L.inc * (L.inc <= 5 && W > 60 ? 2 : 1));
          reps = r + Math.min(back, 3);
        } else if (scheme === "drop" && k === n - 1 && n >= 3) {
          w = Math.max(L.inc, W - L.inc);
          reps = r + 2;
        } else if (k >= 2 && rnd() < 0.45) reps = Math.max(1, r - 1);
        if (scheme === "ramp" && k === n - 1) reps = r;
        if (L.trend === "stall" && x >= 4) reps = k < 3 ? 10 : 9;
        mine.push({ weight: w, reps, reps_left: null, reps_right: null });
      }
      // One side at a time: reps is the weaker side; volume counts both.
      const sideOn = L.side && (L.side !== "even" || rnd() < (L.sideShare ?? 1));
      if (sideOn) {
        const weakSession = L.side === "leftweak" && rnd() < 0.85;
        for (const s of mine) {
          let l = s.reps,
            rr = s.reps;
          if (L.side === "leftweak") rr = weakSession ? s.reps + 2 : s.reps;
          else {
            const u = rnd();
            if (u < 0.22) rr = s.reps + 1;
            else if (u < 0.3) rr = s.reps + 2;
            else if (u < 0.35) l = s.reps + 1;
          }
          Object.assign(s, { reps_left: l, reps_right: rr, reps: Math.min(l, rr) });
        }
      }
      if (quiet || !allow) clamp(name, mine);
      for (const s of mine) (hist[name] ||= []).push({ w: s.weight, r: s.reps });
      prevTop[name] = Math.max(...mine.map((s) => s.weight));
      for (const s of mine) sets.push({ name, ...s });
    });

    // Times: an evening start most days, some mornings; sets 1.5 to 3 minutes apart, 3 to 6
    // minutes between lifts; the backfilled one logged in 3 minutes; the long one with a 26-minute gap.
    const startMin =
      pick([17 * 60, 17 * 60 + 30, 18 * 60, 18 * 60 + 30, 19 * 60, 7 * 60 + 15, 12 * 60 + 10, 17 * 60 + 45]) +
      Math.floor(rnd() * 20);
    let m = startMin + 3 + rnd() * 5;
    let lastName = null;
    const out = sets.map((s, i) => {
      if (backfilled) m = startMin + 0.5 + (i * 2.6) / sets.length;
      else if (i) m += s.name === lastName ? 1.5 + rnd() * 1.5 : 3 + rnd() * 3;
      if (long && i === 6) m += 24;
      lastName = s.name;
      return {
        id: uid(pfx[1], nS++),
        exercise_id: exId(s.name),
        weight: s.weight,
        reps: s.reps,
        reps_left: s.reps_left,
        reps_right: s.reps_right,
        created_at: gdAt(p.date, m),
      };
    });
    const endMin = backfilled
      ? startMin + 4
      : auto
        ? m
        : long
          ? Math.max(m + 2, startMin + 85)
          : m + 1 + rnd() * 3;
    const finishedAt = long ? gdAt(p.date, startMin + 85) : gdAt(p.date, endMin);
    workouts.push({
      id: uid(pfx[0], nW++),
      day_type_id: dayId(p.type),
      name: p.type,
      habit_day: p.date,
      started_at: gdAt(p.date, startMin),
      finished_at: finishedAt,
      note: (early ? pi === 4 : pi % 11 === 7) ? GD_NOTES[pi % GD_NOTES.length] : "",
      auto,
      sets: out,
    });
  });
  return workouts;
}

export const GA_DATA_LIFTS = Object.keys(GD_LIFTS);
export const GA_DATA_ORDER = GD_ORDER;
