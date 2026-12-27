// Tests for apps/sol-app/src/year-grades.js (solYearGrades: Year in grades' arithmetic): the grid's
// months, which months are read and in what order, which years can be stepped to, grade buckets,
// what a square shows, and the year's summary (counts, average, best month, longest A or B run),
// on hand-made month_grades answers and on the preview's invented months (fixtures.gradesFor).
// Usage: node tests/sol-app/year-grades.test.mjs
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const { solYearGrades: Y } = await import(
  pathToFileURL(resolve(root, "apps/sol-app/src/year-grades.js")).href
);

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

const pad = (n) => String(n).padStart(2, "0");
// A month_grades answer: `grades` maps day number to a letter, "rest", or [letter, score, final].
const month = (key, grades = {}, today = "2026-12-10") => {
  const [y, m] = key.split("-").map(Number);
  const len = new Date(y, m, 0).getDate();
  const SC = { A: 93, B: 84, C: 75, D: 65, F: 50 };
  return {
    month_start: `${key}-01`,
    days: Array.from({ length: len }, (_, i) => {
      const day = `${key}-${pad(i + 1)}`;
      const g = grades[i + 1];
      if (day > today)
        return { day, status: "future", final: false, score: null, letter: null, categories: [] };
      if (g === "rest")
        return { day, status: "rest", final: day < today, score: null, letter: null, categories: [] };
      if (!g)
        return { day, status: "not_measured", final: day < today, score: null, letter: null, categories: [] };
      const [letter, score, final] = Array.isArray(g) ? g : [g, SC[g[0]], day < today];
      return {
        day,
        status: final ? "graded" : "in_progress",
        final,
        score,
        letter,
        categories: [{ key: "habits", items: [{ outcome: "completed" }, { outcome: "missed" }] }],
      };
    }),
  };
};

await test("months: twelve, lengths, Monday-first lead", () => {
  const ms = Y.months(2026);
  assert.equal(ms.length, 12);
  assert.deepEqual(
    ms.map((x) => x.len),
    [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31],
  );
  assert.equal(Y.months(2028)[1].len, 29, "leap year");
  // 2026-11-01 is a Sunday: six blanks before it in a Monday-first week; 2026-12-01 a Tuesday.
  assert.equal(ms[10].lead, 6);
  assert.equal(ms[11].lead, 1);
  assert.equal(ms[10].key, "2026-11");
  assert.equal(ms[10].start, "2026-11-01");
});

await test("fetchOrder: first graded month to now, newest first, nothing future or before", () => {
  const from = "2026-11";
  assert.deepEqual(Y.fetchOrder(2026, "2026-12-10", from), ["2026-12", "2026-11"]);
  assert.deepEqual(Y.fetchOrder(2026, "2026-11-19", from), ["2026-11"]);
  assert.deepEqual(Y.fetchOrder(2025, "2026-12-10", from), []);
  assert.deepEqual(Y.fetchOrder(2026, "2027-03-02", from), ["2026-12", "2026-11"]);
  assert.deepEqual(Y.fetchOrder(2027, "2027-03-02", from), ["2027-03", "2027-02", "2027-01"]);
  // Without a first month in the config: from the January of last year.
  assert.equal(Y.firstMonth("2026-12-10"), "2025-01");
  assert.deepEqual(Y.fetchOrder(2026, "2026-03-02"), ["2026-03", "2026-02", "2026-01"]);
  assert.equal(Y.fetchOrder(2025, "2026-03-02").length, 12);
  assert.deepEqual(Y.fetchOrder(2024, "2026-03-02"), []);
});

await test("years: another year only once there is one", () => {
  assert.deepEqual(Y.years("2026-12-10", "2026-11"), [2026]);
  assert.deepEqual(Y.years("2027-01-01", "2026-11"), [2026, 2027]);
  assert.deepEqual(Y.years("2026-10-01", "2026-11"), []);
  assert.deepEqual(Y.years("2026-12-10"), [2025, 2026]);
  assert.deepEqual(Y.years(""), []);
});

await test("bucket and letterFor follow the backend's lines", () => {
  assert.equal(Y.bucket("B+"), "B");
  assert.equal(Y.bucket("a"), "A");
  assert.equal(Y.bucket(null), "");
  assert.equal(Y.bucket("X"), "");
  assert.deepEqual(
    [90, 89.9, 80, 79.9, 70, 60, 59.9].map((s) => Y.letterFor(s)),
    ["A", "B", "B", "C", "C", "D", "F"],
  );
  assert.equal(Y.letterFor(null), null);
});

await test("cell: what a square shows, never a grade the backend didn't send", () => {
  const m = month("2026-12", { 1: "A", 2: "rest", 10: ["B", 81, false] });
  const d = (n) => m.days[n - 1];
  assert.deepEqual(Y.cell(d(1)), { kind: "graded", bucket: "A" });
  assert.deepEqual(Y.cell(d(2)), { kind: "rest", bucket: "" });
  assert.deepEqual(Y.cell(d(3)), { kind: "none", bucket: "" });
  assert.deepEqual(Y.cell(d(10)), { kind: "today", bucket: "B" });
  assert.deepEqual(Y.cell(d(11)), { kind: "future", bucket: "" });
  assert.deepEqual(Y.cell(undefined), { kind: "none", bucket: "" });
});

await test("summary: counts, none, average, run across months, best month", () => {
  const nov = month("2026-11", {
    19: "A",
    20: "B",
    21: "C",
    22: "A",
    23: "rest",
    24: "B",
    25: "A",
    26: "D",
    27: "F",
    28: "B",
    29: "B",
    30: "B",
  });
  const dec = month("2026-12", { 1: "A", 2: "A", 3: "C", 10: ["A", 95, false] });
  const s = Y.summary(2026, { "2026-11": nov, "2026-12": dec }, "2026-12-10");
  assert.deepEqual(s.counts, { A: 5, B: 5, C: 2, D: 1, F: 1 });
  assert.equal(s.graded, 14);
  // Only past days of the months read, from the first graded day (Nov 19),
  // without a grade: not the rest day (Nov 23), not today (Dec 10), not January to October.
  // Dec 4 to Dec 9 are the six.
  assert.equal(s.none, 6);
  assert.equal(s.older, 0);
  // A rest day neither breaks nor counts: Nov 22, 24, 25 is a run of 3; Nov 28 to Dec 2 is 5.
  assert.deepEqual(s.run, { len: 5, start: "2026-11-28", end: "2026-12-02" });
  const all = [93, 84, 75, 93, 84, 93, 65, 50, 84, 84, 84, 93, 93, 75];
  assert.equal(s.average, Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 10) / 10);
  assert.equal(s.averageLetter, Y.letterFor(s.average));
  // December has 3 final days (A, A, C = 87): it beats November (about 81.6).
  assert.equal(s.best.key, "2026-12");
  assert.equal(s.best.letter, "B");
  assert.equal(s.best.score, 87);
});

await test("summary: days graded the easier way stay counted but out of the records", () => {
  // A run of nine A days from Nov 10 to Nov 18 (the old formula), then B, C, A, A from Nov 19.
  const g = {};
  for (let d = 10; d <= 18; d += 1) g[d] = "A";
  Object.assign(g, { 19: "B", 20: "C", 21: "A", 22: "A" });
  const nov = month("2026-11", g, "2026-11-23");
  for (const d of nov.days) d.formula = d.day < "2026-11-19" ? "habits" : "deep_work";
  const s = Y.summary(2026, { "2026-11": nov }, "2026-11-23");
  assert.equal(s.graded, 13);
  assert.equal(s.counts.A, 11, "the letter counts keep every day");
  assert.equal(s.older, 9);
  assert.equal(s.recordDays, 4);
  assert.equal(s.harderFrom, "2026-11-19");
  assert.deepEqual(s.run, { len: 2, start: "2026-11-21", end: "2026-11-22" }, "not the nine easy days");
  assert.equal(s.average, Math.round(((84 + 75 + 93 + 93) / 4) * 10) / 10);
  // A day's own formula wins over the date.
  assert.equal(Y.harder({ day: "2026-11-25", formula: "habits" }), false);
  assert.equal(Y.harder({ day: "2026-11-12", formula: "deep_work" }), true);
  assert.equal(Y.harder(null, "2026-11-19"), true);
});

await test("summary: best month needs two months with 3 graded days; empty year", () => {
  const dec = month("2026-12", { 1: "A", 2: "B", 3: "C", 4: "A" });
  const s = Y.summary(2026, { "2026-12": dec }, "2026-12-10");
  assert.equal(s.best, null);
  const e = Y.summary(2026, {}, "2026-12-10");
  assert.equal(e.graded, 0);
  assert.equal(e.average, null);
  assert.equal(e.averageLetter, null);
  assert.equal(e.run, null);
  assert.equal(e.none, 0, "months never read are not 'no grade'");
  assert.deepEqual(e.counts, { A: 0, B: 0, C: 0, D: 0, F: 0 });
});

await test("labels, habits line, first graded day", () => {
  assert.equal(Y.dayLabel("2026-12-08"), "Tue, Dec 8");
  assert.equal(Y.rangeLabel("2026-11-28", "2026-12-02"), "Nov 28 to Dec 2");
  assert.equal(Y.rangeLabel("2026-11-28", "2026-11-28"), "Nov 28");
  assert.equal(
    Y.habitsLine({
      categories: [
        { key: "habits", items: [{ outcome: "completed" }, { outcome: "missed" }, { outcome: "completed" }] },
      ],
    }),
    "2 of 3 habits",
  );
  assert.equal(
    Y.habitsLine({ categories: [{ key: "habits", items: [{ outcome: "completed" }] }] }),
    "1 of 1 habit",
  );
  assert.equal(Y.habitsLine({ categories: [] }), "");
  // 7 done, 1 minimum, 1 skipped is 8 of 8 counted, as the grade counts them.
  const items = [...Array(7).fill({ outcome: "completed" }), { outcome: "minimum" }, { outcome: "skipped" }];
  assert.equal(
    Y.habitsLine({ categories: [{ key: "habits", items }] }),
    "8 of 8 habits (1 minimum, 1 skipped)",
  );
  assert.equal(
    Y.habitsLine({ categories: [{ key: "habits", items: [{ outcome: "skipped" }] }] }),
    "1 skipped",
  );
  const nov = month("2026-11", { 19: "B", 20: "A" });
  const dec = month("2026-12", { 1: "A" });
  assert.equal(Y.firstGraded({ "2026-12": dec, "2026-11": nov }), "2026-11-19");
  assert.equal(Y.firstGraded({}), null);
});

await test("the preview's invented months (fixtures.gradesFor) read as the page expects", async () => {
  const fx = await import(pathToFileURL(resolve(here, "preview/fixtures.js")).href);
  const today = fx.grades.current_day;
  const cur = today.slice(0, 7);
  const d = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1);
  const prev = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  assert.equal(fx.gradesFor(`${cur}-01`), fx.grades);
  const p = fx.gradesFor(`${prev}-05`);
  assert.equal(p.month_start, `${prev}-01`);
  assert.equal(Y.firstGraded({ [prev]: p }), `${prev}-19`);
  assert.equal(Y.cell(p.days[22]).kind, "rest");
  assert.throws(() => fx.gradesFor("2999-01-01"));
});

console.log(`year-grades: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
