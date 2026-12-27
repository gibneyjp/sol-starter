// Week in review draws an area from numbers the app already holds without a loading frame first:
// this month's grades (read with every dashboard) are taken before the first area is drawn, so
// Grades never flashes "Loading grades…" (panel/week-review.js _wrHeldTake).
// Usage: node tests/sol-app/week-review-held.test.mjs
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
globalThis.HTMLElement ||= class {};
globalThis.customElements ||= { get: () => undefined, define: () => {} };
const { WeekReviewMethods } = await import(
  pathToFileURL(resolve(here, "../../apps/sol-app/src/panel/week-review.js")).href
);

const today = "2026-12-15";
const panel = (grades) => {
  const p = Object.create(WeekReviewMethods.prototype);
  p.sent = [];
  p._data = { habit_day: { current_day: today } };
  p._grades = grades;
  p._hass = {};
  p._send = function (msg) {
    this.sent.push(msg.type);
    return new Promise(() => {});
  };
  p._queueRender = () => {};
  p._openSheet = function (s) {
    this._sheet = s;
  };
  return p;
};
const days = [
  { date: "2026-12-14", letter: "B", final: true, score: 84 },
  { date: "2026-12-15", letter: null, final: false, score: null },
];

{
  const p = panel({ month_start: "2026-12-01", current_day: today, days });
  p._wrOpen("Progress");
  const html = p._renderWeekReview();
  assert.doesNotMatch(html, /Loading grades/, "Grades is drawn from the held month at once");
  assert.ok(!p.sent.includes("sol_habits/month_grades"), "and the held month is not read again");
}
{
  const p = panel(null);
  p._wrOpen("Progress");
  assert.match(
    p._renderWeekReview(),
    /Loading grades/,
    "without the month in memory Grades shows its loading line",
  );
}
console.log("week-review held: ok");
