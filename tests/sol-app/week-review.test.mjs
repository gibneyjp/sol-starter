// Tests for apps/sol-app/src/week-review.js (solWeekReview: Week in review's week maths).
// Usage: node tests/sol-app/week-review.test.mjs [path/to/sol-app.js]
// (the rules run on the source module; the built file is only checked to carry it).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const { solWeekReview: W } = await import(
  pathToFileURL(resolve(root, "apps/sol-app/src/week-review.js")).href
);
const built = process.argv[2] || resolve(root, "homeassistant/www/sol-app.js");
assert.ok(
  /^var solWeekReview = \{/m.test(readFileSync(built, "utf8")),
  "the built app carries solWeekReview",
);

let n = 0;
const test = (name, fn) => {
  fn();
  n += 1;
};

test("weeks run Monday to Sunday, as weekly_review's week_bounds", () => {
  assert.equal(W.weekStart("2026-12-10"), "2026-12-07"); // Thursday
  assert.equal(W.weekStart("2026-12-07"), "2026-12-07"); // Monday
  assert.equal(W.weekStart("2026-12-13"), "2026-12-07"); // Sunday
  assert.equal(W.weekStart("2027-01-01"), "2026-12-28"); // across the year
  assert.deepEqual(W.days("2026-12-28"), [
    "2026-12-28",
    "2026-12-29",
    "2026-12-30",
    "2026-12-31",
    "2027-01-01",
    "2027-01-02",
    "2027-01-03",
  ]);
});

test("the default week: this week, or last week on a Monday morning", () => {
  const at = (h) => new Date(2026, 11, 7, h, 0);
  assert.equal(W.defaultWeek("2026-12-10", new Date(2026, 11, 10, 9)), "2026-12-07");
  assert.equal(W.defaultWeek("2026-12-13", new Date(2026, 11, 13, 18)), "2026-12-07"); // Sunday evening
  assert.equal(W.defaultWeek("2026-12-07", at(9)), "2026-11-30"); // Monday before noon
  assert.equal(W.defaultWeek("2026-12-07", at(12)), "2026-12-07"); // Monday from noon
  // One week page: the banner shows only on a Monday morning.
  assert.equal(W.lastWeekReady("2026-12-07", at(9)), true);
  assert.equal(W.lastWeekReady("2026-12-07", at(12)), false);
  assert.equal(W.lastWeekReady("2026-12-10", new Date(2026, 11, 10, 9)), false);
  // Routine steps, least done first.
  const rs = W.routineSteps({
    routines: [
      {
        name: "Wake up",
        completed: 3,
        partial: 2,
        steps: [
          { name: "Shower", done_days: 6, days: 7 },
          { name: "Stretch", done_days: 2, days: 7 },
        ],
      },
      { name: "Empty", steps: [] },
    ],
  });
  assert.deepEqual(
    rs.map((r) => [r.name, r.steps.map((x) => x.name)]),
    [["Wake up", ["Stretch", "Shower"]]],
  );
});

test("labels: the range, the week's name, the months and days to read", () => {
  assert.equal(W.rangeLabel("2026-12-07", "2026-12-10"), "Dec 7 to Dec 13");
  assert.equal(W.rangeLabel("2025-12-29", "2026-03-01"), "Dec 29, 2025 to Jan 4, 2026");
  assert.equal(W.weekName("2026-12-07", "2026-12-07"), "This week");
  assert.equal(W.weekName("2026-11-30", "2026-12-07"), "Last week");
  assert.equal(W.weekName("2026-11-16", "2026-12-07"), "3 weeks ago");
  assert.deepEqual(W.gradeMonths("2026-12-07"), ["2026-11-01", "2026-12-01"]);
  assert.deepEqual(W.gradeMonths("2026-12-21"), ["2026-12-01"]);
  assert.deepEqual(W.gradeMonths("2027-01-04"), ["2026-12-01", "2027-01-01"]);
  const days = W.deepDays("2026-12-07", "2026-12-09");
  assert.equal(days.length, 10, "last week's 7 and this week's 3 up to today");
  assert.equal(days[0], "2026-11-30");
  assert.equal(days.at(-1), "2026-12-09");
});

test("formatting: letters, minutes", () => {
  assert.equal(W.letterFor(90), "A");
  assert.equal(W.letterFor(89.9), "B");
  assert.equal(W.letterFor(59), "F");
  assert.equal(W.letterFor(null), null);
  assert.equal(W.minutes(445), "7 h 25 min");
  assert.equal(W.minutes(120), "2 h");
  assert.equal(W.minutes(45), "45 min");
});

const day = (d, score, extra = {}) => ({
  day: d,
  status: "graded",
  final: true,
  score,
  letter: W.letterFor(score),
  ...extra,
});

test("grades: the week's average, best and weakest, last week's average", () => {
  const nov = { days: [day("2026-11-30", 70)] };
  const dec = {
    days: [
      day("2026-12-01", 72),
      day("2026-12-07", 95),
      day("2026-12-08", 72),
      day("2026-12-09", 85),
      { day: "2026-12-10", status: "in_progress", final: false, score: 60, letter: "D" },
    ],
  };
  const g = W.grades([nov, dec], "2026-12-07", "2026-12-10");
  assert.equal(g.graded, 3, "today's moving grade is not counted");
  assert.equal(g.average, 84);
  assert.equal(g.letter, "B");
  assert.equal(g.best.wd, "Mon");
  assert.equal(g.worst.wd, "Tue");
  assert.equal(g.prev.average, 71);
  assert.equal(g.prev.letter, "C");
  assert.equal(g.days[3].soFar, true);
  assert.equal(g.days[4].future, true);
  assert.equal(g.none, undefined);
  assert.match(
    W.gradesLead(g),
    /3 days graded\. Mon was your best day, Tue your weakest\. Last week: C average\./,
  );
});

test("grades: nothing graded says so in one line; one graded day has no best or weakest", () => {
  const g = W.grades([{ days: [] }], "2026-12-07", "2026-12-07");
  assert.match(g.none, /No day this week has a final grade yet/);
  const past = W.grades([{ days: [] }], "2026-11-23", "2026-12-07");
  assert.match(past.none, /No day this week was graded/);
  const one = W.grades([{ days: [day("2026-12-07", 88)] }], "2026-12-07", "2026-12-09");
  assert.equal(one.best, null);
  assert.equal(one.none, undefined);
});

const review = {
  habits_summary: { eligible: 20, completed: 13, minimum_completed: 2, consistency_rate: 0.75 },
  previous_summary: { eligible: 21, completed: 12, minimum_completed: 0, consistency_rate: 0.571 },
  habits: [
    { habit_id: "a", name: "Read", eligible: 4, completed: 4, minimum_completed: 0, consistency_rate: 1 },
    {
      habit_id: "b",
      name: "Protein",
      eligible: 4,
      completed: 1,
      minimum_completed: 0,
      consistency_rate: 0.25,
    },
    { habit_id: "c", name: "Walk", eligible: 0, completed: 0, minimum_completed: 0, consistency_rate: 0 },
  ],
  routines: [{ name: "Wake up", days: 4, completed: 3, partial: 1 }],
};

test("habits: kept, the change on last week, best first, the one that slipped", () => {
  const h = W.habits(review);
  assert.equal(h.rate, 75);
  assert.equal(h.kept, 15);
  assert.equal(h.prevRate, 57);
  assert.deepEqual(
    h.habits.map((x) => x.name),
    ["Read", "Protein"],
    "a habit not due is left out",
  );
  assert.equal(h.weakest.name, "Protein");
  assert.match(
    W.habitsLead(h),
    /15 of 20 check-offs kept\. Read held best; Protein slipped most\. Up 18 points on last week \(57%\)\./,
  );
  assert.equal(
    W.habits({ habits_summary: { eligible: 0 }, previous_summary: {}, habits: [], routines: [] }).none,
    "No habit or routine was due this week yet.",
  );
  const noPrev = W.habits({ ...review, previous_summary: { eligible: 0 } });
  assert.equal(noPrev.prevRate, null);
  assert.match(W.habitsLead(noPrev), /Nothing to compare/);
});

const dw = (d, minutes, counted = minutes, target = 90) => [
  d,
  { day: d, minutes, counted_minutes: counted, target_minutes: target },
];

test("deep work: minutes a day, targets reached, last week's total once every day is read", () => {
  const by = Object.fromEntries([
    ...["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"].map(
      (d) => dw(d, 60),
    ),
    dw("2026-12-07", 95),
    dw("2026-12-08", 100, 50), // unreflected: half counts, short of the target
    dw("2026-12-09", 0),
  ]);
  const d = W.deep(by, "2026-12-07", "2026-12-09");
  // The bars and the total are counted minutes, so the 100-minute
  // unreflected day draws 50 (under the 90 target, matching "not reached") plus 50 waiting.
  assert.equal(d.total, 145);
  assert.equal(d.waiting, 50);
  assert.deepEqual([d.bars[1].minutes, d.bars[1].waiting, d.bars[1].reached], [50, 50, false]);
  assert.ok(d.bars[1].minutes < d.bars[1].target);
  assert.equal(d.days, 3);
  assert.equal(d.reached, 1);
  assert.equal(d.prevTotal, 420);
  assert.equal(d.bars[3].future, true);
  assert.equal(d.top, 100);
  assert.match(
    W.deepLead(d),
    /Target reached on 1 of 3 days\. 50 min more once you reflect\. Last week: 7 h\./,
  );
  delete by["2026-12-01"];
  assert.equal(W.deep(by, "2026-12-07", "2026-12-09").prevTotal, null, "no total for a week not fully read");
  assert.match(W.deep({}, "2026-12-07", "2026-12-09").none, /No deep work logged this week yet/);
});

const log = {
  exercises: { e1: { name: "Bench press" }, e2: { name: "Chin-up" } },
  workouts: [
    {
      id: "w1",
      habit_day: "2026-12-08",
      started_at: "2026-12-08T17:00:00Z",
      name: "Push",
      sets: [{ id: 1 }, { id: 2 }, { id: 3, drop_of: 2 }],
      records: [
        { exercise_id: "e1", kind: "weight", weight: 185, reps: 5 },
        { exercise_id: "e1", kind: "e1rm", weight: 175, reps: 8 },
        { exercise_id: "e1", kind: "reps", weight: 100, reps: 20 },
      ],
    },
    {
      id: "w2",
      habit_day: "2026-12-10",
      started_at: "2026-12-10T17:00:00Z",
      name: "Pull",
      sets: [{ id: 4 }],
      records: [{ exercise_id: "e2", kind: "e1rm", weight: 0, reps: 12 }],
    },
    { id: "w0", habit_day: "2026-12-02", name: "Legs", sets: [{ id: 5 }, { id: 6 }], records: [] },
  ],
};

test("gym: workouts, main sets (a drop is not a set), one record per lift, last week", () => {
  const g = W.gym(log, "2026-12-07");
  assert.equal(g.workouts, 2);
  assert.equal(g.sets, 3);
  assert.deepEqual(g.names, ["Push", "Pull"]);
  assert.deepEqual(
    g.records.map((r) => `${r.name} ${r.set}`),
    ["Bench press 185 × 5", "Chin-up BW × 12"],
  );
  assert.deepEqual(g.prev, { workouts: 1, sets: 2 });
  assert.match(W.gymLead(g), /Push, Pull\. New records on 2 lifts\. Last week: 1 workout, 2 sets\./);
  assert.match(W.gym(log, "2026-11-23").none, /No workout this week\./);
  assert.match(W.gym(log, "2026-12-14").none, /Last week: 2 workouts/);
});

test("food week: logged days only, every figure out of the logged days", () => {
  const day = (d, logged, protein, calories, complete = true) => ({
    day: d,
    logged,
    complete,
    protein,
    calories,
  });
  const data = {
    available: true,
    goals: { protein: 150, calories: 2000 },
    calorie_band: 0.1,
    days: [
      day("2026-12-07", true, 160, 2000),
      day("2026-12-08", true, 75, 1150),
      day("2026-12-09", false, 0, 0),
      day("2026-12-10", true, 151, 2150),
      day("2026-12-11", true, 30, 400, false),
    ],
    summary: {
      days: 4,
      logged_days: 3,
      protein_met_days: 2,
      calories_in_band_days: 2,
      average_protein: 128.7,
      average_calories: 1767,
    },
    previous: {
      start: "2026-11-30",
      summary: {
        days: 7,
        logged_days: 2,
        protein_met_days: 1,
        calories_in_band_days: 1,
        average_protein: 125,
        average_calories: 1750,
      },
    },
  };
  const f = W.foodWeek(data, true);
  assert.equal(f.big, "Protein met 2 of 3 days");
  assert.equal(
    f.lead,
    "Food logged on 3 of 4 days so far. Days not logged are left out, not counted as misses. Last week: protein met on 1 of 2 logged days.",
  );
  assert.deepEqual(
    f.tiles.map((t) => `${t.label}: ${t.value}`),
    ["Protein goal met: 2 of 3 days", "Calories within 10%: 2 of 3 days", "Avg protein, 3 days: 129 g"],
  );
  assert.equal(f.per[2].logged, false);
  assert.match(f.note, /150 g protein, 2,000 cal/);
  // No goals: averages only, said so.
  const bare = W.foodWeek(
    {
      ...data,
      goals: null,
      summary: { ...data.summary, protein_met_days: null, calories_in_band_days: null },
    },
    false,
  );
  assert.equal(bare.big, "129 g protein a day");
  assert.equal(bare.tiles[0].value, "No goal");
  // Thin and empty weeks.
  assert.match(
    W.foodWeek({ ...data, summary: { days: 0, logged_days: 0 } }, true).none,
    /No full day yet this week/,
  );
  assert.equal(
    W.foodWeek({ ...data, summary: { days: 7, logged_days: 0 }, previous: null }, false).none,
    "No food logged on the 7 days of the week. Nothing logged the week before.",
  );
  assert.match(
    W.foodWeek({ available: false, reason: "SparkyFitness is unavailable" }, true).none,
    /SparkyFitness is unavailable/,
  );
});

test("food: today's protein only, and the gap said plainly", () => {
  const nut = { available: true, totals: { protein: 96.4 }, goals: { protein: 150 }, items: [{}, {}] };
  const f = W.food(nut, true);
  assert.equal(f.protein, 96);
  assert.equal(f.goal, 150);
  assert.match(f.gap, /one day at a time/);
  assert.match(W.food(nut, false).none, /one day at a time/);
  assert.match(W.food({ available: false }, true).none, /isn't available/);
  assert.match(W.food({ available: true, items: [] }, true).none, /Nothing logged today/);
});

test("next week: open tasks overdue and today, the habit that slipped", () => {
  const tasks = {
    focus: [{ task_id: 1, done: false }],
    groups: {
      overdue: [{ id: 1, title: "Return the package" }],
      today: [
        { id: 2, title: "Renew card" },
        { id: 1, title: "Return the package" },
        { id: 3, title: "Done one", done: true },
      ],
    },
  };
  const nx = W.next(tasks, review);
  assert.equal(nx.tasks, 2);
  assert.equal(nx.habit, true);
  assert.deepEqual(
    nx.rows.map((r) => `${r.name}|${r.where}`),
    ["Return the package|Overdue", "Renew card|Due today", "Protein|Habit, 1 of 4"],
  );
  assert.equal(W.nextBig(nx), "3 carry over");
  const none = W.next({ groups: {} }, { habits: [] });
  assert.equal(W.nextBig(none), "A clean slate");
  assert.match(W.nextLead(W.next(null, null)), /Tasks didn't load/);
});

test("areas in their order", () => {
  assert.deepEqual(
    W.AREAS.map((a) => a.id),
    ["grades", "habits", "deep", "gym", "food", "next"],
  );
});

console.log(`week-review tests passed (${n})`);
