// Tests for apps/sol-app/src/life-stats.js (solLifeStats: life analytics on Progress and in Week
// in review). Usage: node tests/sol-app/life-stats.test.mjs [path/to/sol-app.js]
// (the rules run on the source module; the built file is only checked to carry it).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const { solLifeStats: S } = await import(pathToFileURL(resolve(root, "apps/sol-app/src/life-stats.js")).href);
const built = process.argv[2] || resolve(root, "homeassistant/www/sol-app.js");
assert.ok(/^var solLifeStats = \{/m.test(readFileSync(built, "utf8")), "the built app carries solLifeStats");

let n = 0;
const test = (name, fn) => {
  try {
    fn();
    n += 1;
  } catch (e) {
    console.error(`FAIL ${name}`);
    throw e;
  }
};

// ---- wake ----
test("wake: evening check-offs are 'logged later' and give no average", () => {
  const w = S.wakeWeek({
    average_got_up: null,
    measured_mornings: 0,
    planned_mornings: 2,
    on_time_grace_minutes: 10,
    days: [
      {
        wake_date: "2026-12-07",
        planned_time: "07:00:00",
        got_up_at: "2026-12-08T04:30:00Z",
        got_up_source: "dashboard",
        minutes_after_planned: 990,
        measured: false,
      },
      {
        wake_date: "2026-12-08",
        planned_time: "07:00:00",
        got_up_at: "2026-12-09T05:30:00Z",
        got_up_source: "dashboard",
        minutes_after_planned: 1050,
        measured: false,
      },
    ],
  });
  assert.equal(w.average, null);
  assert.deepEqual(
    w.rows.map((r) => r.label),
    ["logged later", "logged later"],
  );
  assert.equal(w.coverage, "0 of 2 mornings measured");
});

test("wake: on time uses the grade's 10-minute grace, labelled the same everywhere", () => {
  const day = (after, source = "button") => ({
    wake_date: "2026-12-07",
    planned_time: "07:00:00",
    got_up_at: "x",
    got_up_source: source,
    minutes_after_planned: after,
    measured: true,
  });
  const w = S.wakeWeek({
    average_got_up: "07:05:00",
    measured_mornings: 4,
    planned_mornings: 7,
    days: [day(8), day(15), day(-20), day(75)],
  });
  assert.deepEqual(
    w.rows.map((r) => r.label),
    ["on time", "15 min late", "20 min early", "1 h 15 min late"],
  );
  assert.deepEqual(
    w.rows.map((r) => r.kind),
    ["on", "late", "on", "late"],
  );
  assert.equal(w.average, "07:05:00");
  assert.equal(w.coverage, "4 of 7 mornings measured");
  assert.equal(w.grace, 10);
});

test("wake: an older backend's average is never shown, its rows use the same rule", () => {
  const w = S.wakeWeek({
    average_got_up: "12:00:00",
    days: [
      {
        wake_date: "2026-12-07",
        planned_time: "07:00:00",
        got_up_at: "x",
        got_up_source: "dashboard",
        minutes_after_planned: 990,
      },
      {
        wake_date: "2026-12-08",
        planned_time: "07:00:00",
        got_up_at: "x",
        got_up_source: "dashboard",
        minutes_after_planned: 30,
      },
      { wake_date: "2026-12-09", planned_time: null, got_up_at: null, minutes_after_planned: null },
    ],
  });
  assert.equal(w.average, null);
  assert.deepEqual(
    w.rows.map((r) => r.label),
    ["logged later", "30 min late", "no alarm"],
  );
  assert.equal(w.measured, 1);
  assert.equal(w.planned, 2);
});

test("wake: today's open morning says 'not yet', a past one 'not recorded'", () => {
  const w = S.wakeWeek(
    {
      measured_mornings: 0,
      planned_mornings: 1,
      days: [
        { wake_date: "2026-12-13", planned_time: "07:00:00", got_up_at: null, minutes_after_planned: null },
        { wake_date: "2026-12-14", planned_time: "07:00:00", got_up_at: null, minutes_after_planned: null },
      ],
    },
    "2026-12-14",
  );
  assert.deepEqual(
    w.rows.map((r) => r.label),
    ["not recorded", "not yet"],
  );
});

// ---- what moved the grade ----
const gday = (day, cats, extra = {}) => ({
  day,
  status: "graded",
  final: true,
  score: 80,
  letter: "B",
  categories: Object.entries(cats).map(([key, [weight, score]]) => ({ key, weight, score })),
  ...extra,
});
test("points lost: share of the grade times what each part missed, per graded day", () => {
  assert.deepEqual(
    S.dayPointsLost(
      gday("2026-12-07", {
        deep_work: [0.35, 60],
        habits: [0.35, 80],
        routines: [0.2, 100],
        wake: [0, null],
      }),
    ),
    { deep_work: 14, habits: 7, routines: 0 },
  );
});

test("points lost: this week against last, rest days and today's provisional grade left out", () => {
  const days = [
    // Last week (Nov 30 - Dec 6): deep work cost 20 a day on two days.
    gday("2026-11-30", {
      deep_work: [0.35, 40],
      habits: [0.35, 100],
      routines: [0.2, 100],
      wake: [0.1, 100],
    }),
    gday("2026-12-01", { deep_work: [0.35, 45], habits: [0.35, 90], routines: [0.2, 100], wake: [0.1, 100] }),
    // This week: deep work 14, habits 7 on Monday; Tuesday a rest day; Wednesday so far.
    gday("2026-12-07", { deep_work: [0.35, 60], habits: [0.35, 80], routines: [0.2, 100], wake: [0.1, 100] }),
    { day: "2026-12-08", status: "rest", final: true, score: null, categories: [] },
    gday("2026-12-09", { deep_work: [0.35, 0], habits: [0.35, 0] }, { final: false, status: "in_progress" }),
  ];
  const p = S.pointsLost(days, "2026-12-07");
  assert.equal(p.graded, 1);
  assert.equal(p.top, "deep_work");
  assert.deepEqual(
    p.rows.map((r) => [r.key, r.lost, r.prev, r.change]),
    [
      ["deep_work", 14, 20.1, -6.1],
      ["habits", 7, 1.8, 5.2],
      ["routines", 0, 0, 0],
      ["wake", 0, 0, 0],
    ],
  );
  assert.equal(S.pointsLine(p), "Deep work cost the most: 14 points a day, 6.1 points fewer than last week.");
});

test("points lost: thin states say so instead of inventing a figure", () => {
  assert.equal(S.pointsLost([], "2026-12-07").thin, "No graded day this week yet.");
  const one = S.pointsLost(
    [gday("2026-12-07", { habits: [1, 90] }), gday("2026-12-01", { habits: [1, 50] })],
    "2026-12-07",
  );
  assert.equal(one.rows[0].prev, null, "one graded day last week is not enough to compare");
  assert.match(
    S.pointsLine(one),
    /Habits cost the most: 10 points a day, over 1 graded day\. Last week had too few graded days to compare\./,
  );
});

const addD = (iso, n) => {
  const [y, mo, d] = iso.split("-").map(Number);
  const x = new Date(y, mo - 1, d + n, 12);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};
// ---- weekday pattern ----
test("weekday pattern: weekday means with their counts, highs and lows, 3 days a weekday", () => {
  // Today Wednesday 2026-12-09; 8 weeks back from Monday 2026-12-07 is 2026-10-12.
  const days = [];
  for (let w = 0; w < 8; w++) {
    const mon = addD("2026-10-12", 7 * w);
    days.push({
      day: mon,
      final: true,
      status: "graded",
      score: 60,
      categories: [
        { key: "deep_work", score: 40 },
        { key: "habits", score: 90 },
      ],
    });
    days.push({
      day: addD(mon, 1),
      final: true,
      status: "graded",
      score: 80,
      categories: [
        { key: "deep_work", score: 70 },
        { key: "habits", score: 90 },
      ],
    });
    if (w < 2) days.push({ day: addD(mon, 5), final: true, status: "graded", score: 99, categories: [] }); // only 2 Saturdays
  }
  days.push({ day: "2026-12-09", final: false, status: "in_progress", score: 10, categories: [] }); // today: left out
  days.push({
    day: "2026-11-17",
    final: true,
    status: "graded",
    score: 80,
    categories: [{ key: "deep_work", score: 70 }],
  }); // the same Tuesday read twice
  const p = S.weekdayPattern(days, "2026-12-09");
  assert.equal(p.from, "2026-10-12");
  assert.deepEqual(p.rows.map((r) => [r.mean, r.n]).slice(0, 2), [
    [60, 8],
    [80, 8],
  ]);
  assert.equal(p.rows[5].mean, null, "2 Saturdays are not enough");
  assert.equal(p.rows[5].n, 2);
  assert.deepEqual([p.grade.high.wd, p.grade.low.wd, p.grade.spread], ["Tuesday", "Monday", 20]);
  const dw = p.cats.find((c) => c.key === "deep_work");
  assert.equal(
    S.weekdayLine(dw.label, dw),
    "Deep work runs highest on Tuesday (70, 8 days) and lowest on Monday (40, 8 days).",
  );
  const hb = p.cats.find((c) => c.key === "habits");
  assert.equal(
    S.weekdayLine(hb.label, hb),
    "Habits: not enough graded days yet.",
    "flat: no high or low to name",
  );
  assert.equal(p.thin, null);
  assert.match(S.weekdayPattern([], "2026-12-09").thin, /Needs 3 graded days/);
});

// ---- habit strips ----
test("habit strip: cells, weekly kept share, current and best streak with skips neutral", () => {
  // Today Wednesday 2026-12-09; the strip starts Monday 2026-10-19.
  const occ = [
    { local_date: "2026-10-01", status: "completed" }, // before the strip: counts for best only
    { local_date: "2026-10-02", status: "completed" },
    { local_date: "2026-10-03", status: "completed" },
    { local_date: "2026-10-04", status: "completed" },
    { local_date: "2026-10-05", status: "missed" },
    { local_date: "2026-12-01", status: "completed" },
    { local_date: "2026-12-02", status: "skipped" },
    { local_date: "2026-12-03", status: "minimum_completed" },
    { local_date: "2026-12-07", status: "missed" },
    { local_date: "2026-12-08", status: "completed" },
    { local_date: "2026-12-09", status: "pending" },
    { local_date: "2026-12-10", status: "pending" }, // the future
  ];
  const st = S.habitStrip(occ, "2026-12-09");
  assert.equal(st.cells.length, 56);
  const at = (d) => st.cells.find((c) => c.day === d).c;
  assert.deepEqual(
    ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-09", "2026-12-10"].map(
      at,
    ),
    ["done", "skip", "min", "off", "missed", "open", "future"],
  );
  assert.deepEqual(
    st.weeks.slice(-2).map((w) => [w.kept, w.due]),
    [
      [2, 2],
      [1, 2],
    ],
  );
  assert.equal(st.rate, 75);
  assert.equal(st.current, 1, "today still open does not break it");
  assert.equal(st.best, 4);
  assert.equal(st.since, "2026-10-01");
  const empty = S.habitStrip([], "2026-12-09");
  assert.deepEqual([empty.rate, empty.current, empty.best, empty.since], [null, 0, 0, null]);
  const order = S.habitOrder([
    { name: "B", strip: { due: 4, rate: 90 } },
    { name: "A", strip: { due: 0, rate: null } },
    { name: "C", strip: { due: 3, rate: 40 } },
  ]);
  assert.deepEqual(
    order.map((x) => x.name),
    ["C", "B", "A"],
  );
});

// ---- month so far ----
test("month to date: same day numbers of last month, finished days only, 3 days a side", () => {
  const g = (day, score, extra = {}) => ({ day, final: true, status: "graded", score, ...extra });
  const days = [
    g("2026-11-01", 70),
    g("2026-11-02", 80),
    g("2026-11-03", 90),
    g("2026-11-04", 10),
    g("2026-11-05", 99),
    g("2026-12-01", 90),
    g("2026-12-02", 92),
    g("2026-12-03", 88),
    g("2026-12-04", 50, { final: false }),
    g("2026-12-02", 92), // duplicate from another read
  ];
  const m = S.monthToDate(days, "2026-12-04");
  assert.deepEqual([m.now, m.then, m.diff, m.n, m.prevN, m.through], [90, 80, 10, 3, 3, 3]);
  assert.equal(
    S.monthToDateLine(m),
    "Dec the 1st to the 3rd: 90 average (3 graded days), 10 above Nov's same days (80, 3 days)",
  );
  assert.equal(S.monthToDate(days, "2026-12-01"), null, "nothing to compare on the 1st");
  assert.equal(S.monthToDate(days.slice(5), "2026-12-04"), null, "last month had no graded days");
});

// ---- category trends ----
test("category trends: weekly means, partial current week, median of past weeks, thin rows", () => {
  // Today Wednesday 2026-12-09; 8 weeks from Monday 2026-10-19.
  const today = "2026-12-09";
  const days = [];
  const habitsByWeek = [60, 70, null, 80, 90, 50, 70]; // past weeks; null = only 1 graded day
  habitsByWeek.forEach((v, w) => {
    const mon = addD("2026-10-19", 7 * w);
    if (v == null) {
      days.push({
        day: mon,
        final: true,
        status: "graded",
        score: 70,
        categories: [{ key: "habits", score: 99 }],
      });
      return;
    }
    for (const k of [0, 2])
      days.push({
        day: addD(mon, k),
        final: true,
        status: "graded",
        score: 70,
        categories: [
          { key: "habits", score: v + (k ? 4 : -4) },
          ...(w >= 5 ? [{ key: "deep_work", score: 40 }] : []),
        ],
      });
    days.push({ day: addD(mon, 5), final: true, status: "rest", score: null, categories: [] });
  });
  days.push({
    day: "2026-12-07",
    final: true,
    status: "graded",
    score: 80,
    categories: [
      { key: "habits", score: 88 },
      { key: "deep_work", score: 55 },
    ],
  });
  days.push({
    day: "2026-12-09",
    final: false,
    status: "in_progress",
    score: 10,
    categories: [{ key: "habits", score: 0 }],
  });
  const t = S.categoryTrends(days, today);
  assert.equal(t.start, "2026-10-19");
  const h = t.rows.find((r) => r.key === "habits");
  assert.deepEqual(
    h.weeks.map((w) => w.value),
    [60, 70, null, 80, 90, 50, 70, 88],
  );
  assert.equal(h.median, 70, "median of 60, 70, 80, 90, 50, 70");
  assert.equal(h.medianWeeks, 6);
  assert.deepEqual([h.latest.value, h.latest.n, h.latest.current, h.diff], [88, 1, true, 18]);
  assert.equal(S.categoryLine(h), "88 this week (1 day so far) · usual 70 · 18 above");
  const dw = t.rows.find((r) => r.key === "deep_work");
  assert.equal(dw.median, null);
  assert.equal(S.categoryLine(dw), "55 this week (1 day so far) · usual after 3 weeks (2 so far)");
  const wake = t.rows.find((r) => r.key === "wake");
  assert.equal(S.categoryLine(wake), "Not graded in these weeks");
});

// A category with three earlier weeks of values and none this week or last.
test("category trends: a usual with no score this week or last says so", () => {
  const days = ["2026-11-02", "2026-11-03", "2026-11-09", "2026-11-10", "2026-11-16", "2026-11-17"].map(
    (day) => ({ day, final: true, status: "graded", score: 80, categories: [{ key: "wake", score: 80 }] }),
  );
  const t = S.categoryTrends(days, "2026-12-09");
  const wake = t.rows.find((r) => r.key === "wake");
  assert.equal(wake.median, 80);
  assert.equal(wake.latest, null);
  assert.equal(S.categoryLine(wake), "No scores this week or last · usual 80");
  for (const r of t.rows) assert.equal(typeof S.categoryLine(r), "string");
});

// ---- deep work trends ----
// A hand-made deep_work_range answer: today is Wednesday 2026-12-09.
const local = (iso, h, m = 0) => {
  const [y, mo, d] = iso.split("-").map(Number);
  return new Date(y, mo - 1, d, h, m).toISOString();
};
const rangeOf = (start, end, sess) => {
  const days = [];
  for (let d = start; d <= end; d = addD(d, 1)) {
    const mine = sess.filter((x) => x.local_date === d && !x.running && !x.needs_end_time && x.minutes >= 15);
    const counted = mine.reduce((t, x) => t + (x.reflected ? x.minutes : x.minutes / 2), 0);
    const wd = new Date(`${d}T12:00:00`).getDay();
    days.push({
      day: d,
      graded: true,
      target_minutes: wd === 0 || wd === 6 ? 120 : 90,
      stretch_minutes: 150,
      minutes: mine.reduce((t, x) => t + x.minutes, 0),
      counted_minutes: counted,
      score: null,
      quality: null,
      sessions: mine.length,
    });
  }
  return {
    start,
    end,
    current_day: end,
    graded_from: "2026-11-19",
    minimum_session_minutes: 15,
    days,
    sessions: sess,
  };
};
const sess = (day, h, minutes, extra = {}) => ({
  local_date: day,
  started_at: local(day, h),
  minutes,
  counted_minutes: minutes,
  reflected: true,
  focus_rating: 4,
  productivity_rating: 4,
  intention_met: "yes",
  running: false,
  needs_end_time: false,
  intention: null,
  ...extra,
});

test("deep trends: weeks of counted hours against target, the usual week, days on target", () => {
  const r = rangeOf("2026-11-16", "2026-12-09", [
    sess("2026-11-16", 9, 100),
    sess("2026-11-18", 14, 60), // week of 11-16: 160
    sess("2026-11-23", 10, 120),
    sess("2026-11-24", 10, 30, {
      reflected: false,
      focus_rating: null,
      productivity_rating: null,
      intention_met: null,
    }), // 120 + 15 counted
    sess("2026-11-30", 20, 200, { intention: "Thesis" }), // 200
    sess("2026-12-08", 9, 95),
    sess("2026-12-09", 9, 40, { running: true }), // this week so far: 95
    sess("2026-12-07", 22, 10), // too short
  ]);
  const t = S.deepTrends(r);
  assert.equal(t.thin, undefined);
  assert.deepEqual(
    t.weeks.map((w) => [w.start, w.counted, w.target, w.onTarget, w.current]),
    [
      ["2026-11-16", 160, 690, 1, false],
      ["2026-11-23", 135, 690, 1, false],
      ["2026-11-30", 200, 690, 1, false],
      ["2026-12-07", 95, 270, 1, true], // Mon-Wed: 90 x 3 so far
    ],
  );
  assert.equal(t.weeks[1].waiting, 15, "the unreflected half is waiting");
  assert.equal(t.usual, 160, "the median of the three full weeks before");
  assert.equal(t.sessions, 6, "running and too-short sessions are left out");
  assert.deepEqual(t.longest, { minutes: 200, day: "2026-11-30", intention: "Thesis" });
  assert.deepEqual(t.best, { start: "2026-11-30", counted: 200, current: false });
  assert.equal(t.peak.from, 8, "two at 9 and two at 10: the earlier bin wins a tie");
  assert.equal(t.bins[10].n, 1, "the 20:00 session");
  assert.equal(t.totalCounted, 590);
});

test("deep trends: quality is minute-weighted over reflected sessions; thin spans say so", () => {
  const r = rangeOf("2026-12-07", "2026-12-09", [
    sess("2026-12-07", 9, 30, { focus_rating: 5, productivity_rating: 3, intention_met: "partly" }),
    sess("2026-12-08", 9, 90, { focus_rating: 3, productivity_rating: 5, intention_met: "yes" }),
  ]);
  const t = S.deepTrends(r);
  const w = t.weeks[0];
  assert.deepEqual([w.focus, w.prod, w.met, w.reflected], [3.5, 4.5, 88, 2]);
  assert.match(t.thin, /Trends need 3 sessions of 15 minutes or more in these weeks; there are 2 so far\./);
  assert.match(S.deepTrends(rangeOf("2026-12-07", "2026-12-09", [])).thin, /there are none yet/);
  assert.equal(S.deepTrends(r).usual, null, "no usual week without two full weeks");
  assert.equal(t.metRule, "old", "an API without intention_credit: the earlier rule, and it says so");
});

test("deep trends: intention met uses the API's intention_credit, the grade's credit", () => {
  // Partly (0.7 in the grade) for 30 min, a checklist with 2 of 3 ticked (0.3 + 0.7 x 2/3) for 90.
  const r = rangeOf("2026-12-07", "2026-12-09", [
    sess("2026-12-07", 9, 30, { intention_met: "partly", intention_credit: 0.7 }),
    sess("2026-12-08", 9, 90, {
      intention_met: "partly",
      intention_credit: 0.3 + (0.7 * 2) / 3,
      items: [
        { text: "a", done: true },
        { text: "b", done: true },
        { text: "c", done: false },
      ],
    }),
  ]);
  const t = S.deepTrends(r);
  // (30 x 0.7 + 90 x 0.7667) / 120 = 0.75
  assert.equal(t.weeks[0].met, 75);
  assert.equal(t.metRule, "grade");
  // One session without the credit (an unreflected one never counts in quality, so it is ignored).
  const mixed = S.deepTrends(
    rangeOf("2026-12-07", "2026-12-09", [
      sess("2026-12-07", 9, 60, { intention_met: "no", intention_credit: 0.3 }),
      sess("2026-12-08", 9, 60, {
        reflected: false,
        focus_rating: null,
        productivity_rating: null,
        intention_met: null,
        intention_credit: null,
      }),
    ]),
  );
  assert.equal(mixed.weeks[0].met, 30);
  assert.equal(mixed.metRule, "grade");
});

test("deep trends: quality change compares the last 4 weeks with the 4 before", () => {
  const t = {
    weeks: [
      ...Array.from({ length: 4 }, (_, i) => ({ focus: 3, prod: 3, reflected: 2, qMin: 60, start: `w${i}` })),
      ...Array.from({ length: 4 }, (_, i) => ({
        focus: i < 2 ? 4 : null,
        prod: i < 2 ? 5 : null,
        reflected: i < 2 ? 1 : 0,
        qMin: i < 2 ? 45 : 0,
        start: `v${i}`,
      })),
    ],
  };
  assert.deepEqual(S.deepQualityChange(t), {
    focus: 4,
    focusBefore: 3,
    prod: 5,
    prodBefore: 3,
    n: 2,
    nBefore: 8,
  });
  assert.equal(S.deepQualityChange({ weeks: t.weeks.slice(4) }), null);
  // Weighted by minutes, as the weekly figures are: three short well-rated sessions (30 min in
  // all, focus 5) and one long poor one (90 min, focus 1) give 2, not the 4 a count would give.
  const m = {
    weeks: [
      { focus: 3, prod: 3, reflected: 1, qMin: 60, start: "a" },
      { focus: null, prod: null, reflected: 0, qMin: 0, start: "b" },
      { focus: null, prod: null, reflected: 0, qMin: 0, start: "c" },
      { focus: null, prod: null, reflected: 0, qMin: 0, start: "d" },
      { focus: 5, prod: 5, reflected: 3, qMin: 30, start: "e" },
      { focus: 1, prod: 2, reflected: 1, qMin: 90, start: "f" },
    ],
  };
  assert.deepEqual(S.deepQualityChange(m), {
    focus: 2,
    focusBefore: 3,
    prod: 2.8,
    prodBefore: 3,
    n: 4,
    nBefore: 1,
  });
  // And deepTrends hands each week's minutes on.
  const r2 = rangeOf("2026-12-07", "2026-12-09", [
    sess("2026-12-07", 9, 40, { focus_rating: 4, productivity_rating: 4, intention_met: "yes" }),
  ]);
  assert.equal(S.deepTrends(r2).weeks[0].qMin, 40);
  assert.equal(S.hm(100), "1 h 40 min");
  assert.equal(S.hm(45), "45 min");
  assert.equal(S.hm(120), "2 h");
  assert.equal(S.median([3, 1, 2, 10]), 2.5);
});

// ---- streak cache ----
// A backdated check-off for yesterday must not leave the cached streak stale, even when a streak
// read was already under way with the old history.
{
  globalThis.HTMLElement ||= class {};
  globalThis.customElements ||= { get: () => undefined, define: () => {} };
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  const { HabitsMethods } = await import(
    pathToFileURL(resolve(root, "apps/sol-app/src/panel/habits.js")).href
  );
  const panel = Object.create(HabitsMethods.prototype);
  panel._data = { habit_day: { current_day: "2026-12-14" }, today: [{ habit: { id: "h1" } }] };
  panel._queueRender = () => {};
  // 12-12 done, 12-13 missed: streak 0. After the backdate, 12-13 done: streak 2.
  let history = [
    { local_date: "2026-12-12", status: "completed" },
    { local_date: "2026-12-13", status: "missed" },
  ];
  let release;
  panel._history = () => {
    const snap = history.map((o) => ({ ...o }));
    return new Promise((ok) => (release = () => ok({ occurrences: snap })));
  };
  const first = panel._loadStreaks();
  // The backdate lands while the first read is still out.
  history = [
    { local_date: "2026-12-12", status: "completed" },
    { local_date: "2026-12-13", status: "completed" },
  ];
  panel._dropStreaks();
  release();
  await first;
  await new Promise((ok) => setTimeout(ok, 0));
  release();
  await new Promise((ok) => setTimeout(ok, 0));
  assert.equal(panel._streaks.map.h1, 2, "the streak is read again from the new history");
  n += 1;
}

console.log(`life-stats: ${n} tests passed`);
