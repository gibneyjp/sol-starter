// The loading and refresh helpers in logic.js : what an older integration's
// refusal looks like, and the cold open's timing line.
//   node tests/sol-app/loading.test.mjs [path/to/sol-app.js]
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => undefined, define: () => {} };

const here = dirname(fileURLToPath(import.meta.url));
const file =
  process.argv[2] && !process.argv[2].startsWith("-")
    ? process.argv[2]
    : resolve(here, "../../homeassistant/www/sol-app.js");
const { solAppLogic: L } = await import(pathToFileURL(file).href);

// ---- An integration older than the app refuses a new key as Home Assistant's schema does.
assert.equal(
  L.refusedKeys({ code: "invalid_format", message: "extra keys not allowed @ data['habit_ids']" }),
  true,
);
assert.equal(L.refusedKeys(new Error("required key not provided @ data['habit_id']. Got None")), true);
assert.equal(L.refusedKeys(new Error("Sol didn't answer. Check your connection.")), false);
assert.equal(L.refusedKeys({ code: "unknown_command", message: "Unknown command." }), false);
assert.equal(L.refusedKeys(null), false);

// ---- Cold open timing: the flag in the address, and the line.
assert.equal(L.perfFlag("?perf"), true);
assert.equal(L.perfFlag("?go=plan:today&perf=1"), true);
assert.equal(L.perfFlag("?perf=0"), false);
assert.equal(L.perfFlag("?performance=1"), null);
assert.equal(L.perfFlag(""), null);
const marks = {
  loader: 812.4,
  evaluated: 1040.2,
  paint: 1101.6,
  paintFrom: "saved day",
  answer: 1490,
  ready: 1560.3,
};
assert.equal(
  L.perfLine(marks, { start: 820, duration: 180.4, transfer: 318_900, encoded: 318_645, decoded: 1_602_623 }),
  "Open, ms: loader 812 · bundle 1040 (311 KB compressed, 180 ms to fetch) · first paint 1102 saved day · answer 1490 · ready 1560",
);
// From the phone's cache; an "unchanged" first answer; no record of the download at all.
assert.match(
  L.perfLine(
    { ...marks, answerUnchanged: true },
    { start: 820, duration: 3, transfer: 0, encoded: 0, decoded: 0 },
  ),
  /bundle 1040 \(cached\) · .* answer 1490 unchanged · /,
);
assert.match(L.perfLine(marks, null), /bundle 1040 · first paint/);
// Served uncompressed, and a loader from before the marks: its start is the download's start.
assert.match(
  L.perfLine(
    { evaluated: 2000 },
    { start: 700, duration: 900, transfer: 2_197_603, encoded: 2_197_303, decoded: 2_197_303 },
  ),
  /^Open, ms: loader 700 · bundle 2000 \(2146 KB, 900 ms to fetch\) · first paint – · answer – · ready –$/,
);

console.log("loading: ok");
