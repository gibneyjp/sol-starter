// The preview's deep work range fake against the real API, modelled on
// finance-analytics-contract.test.mjs.
//
// tests/sol-app/deep-work-contract.json is recorded from the real Habit API by
// apps/habit-tracker/tests/test_deep_work_contract.py. This runs tests/sol-app/preview/dw-fake.js
// and checks:
//   1. every answer has the same keys as the real one, and only value kinds the real one sends
//      (a time is "str" in the recording, which runs on SQLite and drops the zone, and "datetime"
//      from the fake; the two are the same kind here);
//   2. every field the app reads (APP_READS: life-stats.js deep*, week-review.js) is one the API
//      sends;
//   3. the fake accepts exactly the keys the integration's WebSocket schema accepts.
// Usage: node tests/sol-app/deep-work-contract.test.mjs

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const { createDwFake, DW_RANGE_KEYS } = await import(pathToFileURL(resolve(here, "preview/dw-fake.js")));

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
const shape = (v) => {
  const t = kind(v);
  const out = { t: [t] };
  if (t === "obj") {
    out.k = {};
    for (const [k, x] of Object.entries(v)) out.k[k] = shape(x);
  } else if (t === "list") {
    let e = null;
    for (const x of v) e = merge(e, shape(x));
    if (e) out.e = e;
  }
  return out;
};
const contract = JSON.parse(readFileSync(resolve(here, "deep-work-contract.json"), "utf8"));
const same = (t) => (t === "datetime" ? "str" : t);

// ---- 1. The fake against the recorded shape --------------------------------------------------
let got = null;
for (const mode of ["", "running", "reflect", "endtime", "short", "list"]) {
  const fake = createDwFake({ mode, history: true, weeks: 2 });
  got = merge(got, shape(fake.handle({ type: "sol_habits/deep_work_range" })));
}
const problems = [];
const compare = (real, fake, path) => {
  const kinds = real.t.map(same);
  for (const t of fake.t)
    if (!kinds.includes(same(t))) problems.push(`${path}: the fake sends ${t}, the API ${real.t.join("/")}`);
  if (fake.k || real.k) {
    for (const name of new Set([...Object.keys(real.k || {}), ...Object.keys(fake.k || {})])) {
      if (!real.k?.[name]) problems.push(`${path}.${name}: only the fake sends it`);
      else if (!fake.k?.[name]) problems.push(`${path}.${name}: the fake never sends it`);
      else compare(real.k[name], fake.k[name], `${path}.${name}`);
    }
  }
  if (fake.e && real.e) compare(real.e, fake.e, `${path}[]`);
};
compare(contract.deep_work_range, got, "deep_work_range");
assert.deepEqual(problems, [], `dw-fake.js and the API differ:\n${problems.join("\n")}`);

// ---- 2. What the app reads is what the API sends ---------------------------------------------
const APP_READS = [
  "start",
  "end",
  "current_day",
  "graded_from",
  "days[]day",
  "days[]graded",
  "days[]target_minutes",
  "days[]minutes",
  "days[]counted_minutes",
  "days[]quality",
  "days[]sessions",
  "sessions[]local_date",
  "sessions[]started_at",
  "sessions[]minutes",
  "sessions[]counted_minutes",
  "sessions[]reflected",
  "sessions[]focus_rating",
  "sessions[]productivity_rating",
  "sessions[]intention_met",
  "sessions[]needs_end_time",
  "sessions[]running",
  "sessions[]intention",
  // The checklist and the grade's intention credit (life-stats.js deepTrends).
  "sessions[]items",
  "sessions[]intention_credit",
];
const at = (s, path) => {
  let cur = s;
  for (const part of path.split(/\.|(?=\[\])/).filter(Boolean)) {
    if (part.startsWith("[]")) {
      cur = cur?.e;
      const rest = part.slice(2);
      if (rest) cur = cur?.k?.[rest];
    } else cur = cur?.k?.[part];
  }
  return cur;
};
const unread = APP_READS.filter((p) => !at(contract.deep_work_range, p));
assert.deepEqual(unread, [], `the app reads fields the API doesn't send: ${unread.join(", ")}`);

// ---- 3. The fake's keys are the integration's schema -----------------------------------------
const ws = readFileSync(resolve(root, "homeassistant/custom_components/sol_habits/websocket.py"), "utf8");
const m = ws.match(/vol\.Required\("type"\): f"\{DOMAIN\}\/deep_work_range",([\s\S]*?)\n\s*\}\n\s*\)/);
assert.ok(m, "the deep_work_range command's schema was not found in websocket.py");
const keys = [...m[1].matchAll(/vol\.(?:Required|Optional)\("([a-z_]+)"/g)].map((x) => x[1]);
assert.deepEqual(keys.sort(), [...DW_RANGE_KEYS].sort());
assert.throws(
  () => createDwFake().handle({ type: "sol_habits/deep_work_range", nope: 1 }),
  (e) => e.code === "invalid_format",
);
// The app's own message sends only those keys.
const life =
  readFileSync(resolve(root, "apps/sol-app/src/panel/life.js"), "utf8") +
  readFileSync(resolve(root, "apps/sol-app/src/panel/week-review.js"), "utf8");
for (const msg of life.matchAll(/\{ type: "sol_habits\/deep_work_range"([^}]*)\}/g)) {
  const sent = [...msg[1].matchAll(/([a-z_]+):/g)].map((x) => x[1]);
  for (const k of sent) assert.ok(DW_RANGE_KEYS.includes(k), `the app sends ${k} with deep_work_range`);
}

console.log("Deep work range contract: the preview fake matches the API's recorded answer.");
