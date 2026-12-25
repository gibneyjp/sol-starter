// Builds homeassistant/www/sol-app.js from the ES modules in apps/sol-app/src.
//
// Phones get one file because Home Assistant caches /local/ for 31 days and the loader
// (sol-app-loader.js) fingerprints only sol-app.js; separate modules would go stale. This is a
// plain concatenation with import lines removed, so it needs no packages.
//
//   node apps/sol-app/build.mjs           write the file
//   node apps/sol-app/build.mjs --check   exit 1 if the committed file is out of date

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "src");
const out = join(here, "..", "..", "homeassistant", "www", "sol-app.js");

// Dependency order: each file only uses names defined above it.
const ORDER = [
  "constants.js",
  "logic.js",
  "year-grades.js", // solYearGrades: Year in grades' pure arithmetic
  "gym-stats.js", // solGymStats: the Gym analytics model and the numbers to beat (uses logic.js)
  "art.js",
  "body.js", // Gym's body picture and muscle icons (uses logic.js)
  "gym-charts.js", // Explorer's chart markup (uses logic.js)
  "week-review.js", // solWeekReview: Week in review's pure week maths
  "life-stats.js", // solLifeStats: life analytics (wake, grades, deep work, habits)
  "motion.js",
  "styles.js",
  "styles-plan.js",
  "styles-views.js",
  "styles-capture.js",
  "styles-today.js",
  "styles-home.js",
  "styles-sheets.js",
  "styles-gym.js",
  "styles-gym-explorer.js",
  "styles-deep.js",
  "styles-manage.js", // the Today card and the Manage tab
  "styles-year-grades.js", // Year in grades and the Month | Year control
  "styles-life.js", // life analytics pages (added to the shadow root by panel/life.js)
  "styles-week-review.js", // Week in review (added to the shadow root by panel/week-review.js)
  "panel/events.js",
  "panel/actions.js",
  "panel/today.js",
  "panel/rows.js",
  "panel/habits.js",
  "panel/voice.js",
  "panel/chat.js",
  "panel/calendar.js",
  "panel/tasks.js",
  "panel/plan.js",
  "panel/gym.js",
  // Gym's other parts use GY from panel/gym.js.
  "panel/gym-workout.js",
  "panel/gym-days.js",
  "panel/gym-log.js", // the set log read and the per-visit model (uses gym-stats.js)
  "panel/gym-explorer.js", // Progress → Gym with the set log (uses gym-log.js, gym-charts.js)
  "panel/gym-lift.js", // the workout overview and the lift page on the phone
  "panel/deep-work.js",
  "panel/home.js",
  "panel/insights.js",
  "panel/finance.js", // Money's balances from Sure
  "panel/finance-analytics.js", // Money analytics (the desktop page, the phone's Spending card)
  "panel/travel.js", // travel mode: the flag every screen asks, Home while away, its page
  "panel/manage.js", // the Manage tab: Money (uses finance.js, finance-analytics.js)
  "panel/sheets.js",
  "panel/player.js",
  "panel/nav.js",
  "panel/index.js",
  "panel/year-grades.js", // the Year in grades page; mixes itself into SolAppPanel (uses index.js)
  "panel/life.js", // life analytics' month reads: mixes itself into SolAppPanel
  "panel/week-review.js", // Week in review: mixes itself into SolAppPanel, so it comes after index.js
  // Find and every page's address: its pure parts, its styles, then its
  // panel methods, which add themselves to SolAppPanel (mix) after panel/index.js.
  "find-match.js",
  "find-links.js",
  "styles-find.js",
  "panel/find.js",
  "panel/gym-live.js", // a visit's jump to the workout and the Home Assistant hooks; mixes itself into SolAppPanel
];

function strip(text, file) {
  return text
    .split("\n")
    .filter((line) => !/^import\s.*from\s+".*";$/.test(line))
    .map((line) => {
      // The tests import solAppLogic and solGymStats from the built file, so those exports stay.
      if (line.startsWith("export const solAppLogic") || line.startsWith("export const solGymStats")) return line;
      if (/^export (const|class|function) /.test(line)) return line.replace(/^export /, "");
      if (/^export\s*\{/.test(line)) throw new Error(`${file}: re-exports are not supported in modules`);
      return line;
    })
    .join("\n")
    .trim();
}

export function build() {
  const main = readFileSync(join(src, "main.js"), "utf8");
  const banner = main.slice(0, main.indexOf("\n\nexport")).trim();
  const parts = ORDER.map((file) => `// ---- ${file} ----\n${strip(readFileSync(join(src, file), "utf8"), file)}`);
  return [
    banner,
    "// GENERATED FILE. Edit apps/sol-app/src, then run: node apps/sol-app/build.mjs",
    ...parts,
    // The whole bundle has run (the cold open's "bundle evaluated" mark, constants.js).
    'solPerfMark("evaluated");',
    'if (!customElements.get("sol-app-panel")) customElements.define("sol-app-panel", SolAppPanel);',
  ].join("\n\n") + "\n";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = build();
  if (process.argv.includes("--check")) {
    const current = readFileSync(out, "utf8");
    if (current !== text) {
      console.error("homeassistant/www/sol-app.js is out of date. Run: node apps/sol-app/build.mjs");
      process.exit(1);
    }
    console.log("sol-app.js is up to date");
  } else {
    writeFileSync(out, text);
    console.log(`wrote ${out} (${text.length} bytes)`);
  }
}
