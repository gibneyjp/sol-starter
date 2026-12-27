// The preview's Money analytics fake against the real API, modelled on
// finance-contract.test.mjs.
//
// tests/sol-app/finance-analytics-contract.json is recorded from the real Habit API by
// apps/habit-tracker/tests/test_finance_analytics_contract.py. This runs
// tests/sol-app/preview/fa-fake.js through its modes and checks:
//   1. every answer has the same keys as the real one, and only value kinds the real one sends
//      (maps keyed by data, by_category and by_month, folded to one "*" key as the recorder does);
//   2. every field the app reads (APP_READS, panel/finance-analytics.js and logic.js fa*) is one
//      the real API sends;
//   3. the fake accepts exactly the keys the integration's WebSocket schema accepts.
// Usage: node tests/sol-app/finance-analytics-contract.test.mjs

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const { createFaFake, FA_COMMAND_KEYS } = await import(pathToFileURL(resolve(here, "preview/fa-fake.js")));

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
const KEYED = new Set(["by_category", "by_month"]);
const fold = (v) => {
  if (Array.isArray(v)) return v.map(fold);
  if (v && typeof v === "object") {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (KEYED.has(k) && x && typeof x === "object" && !Array.isArray(x)) {
        const first = Object.values(x)[0];
        out[k] = { "*": first === undefined ? 0 : first };
      } else out[k] = fold(x);
    }
    return out;
  }
  return v;
};
const contract = JSON.parse(readFileSync(resolve(here, "finance-analytics-contract.json"), "utf8"));

// ---- 1. The fake in every mode against the recorded shapes ----------------------------------
let got = null;
for (const mode of ["", "thin", "off", "down", "stale"]) {
  got = merge(
    got,
    shape(
      fold(
        createFaFake({ mode, today: "2026-12-11" }).handle({
          type: "sol_habits/finance_analytics",
          months: 6,
        }),
      ),
    ),
  );
}
const problems = [];
const compare = (real, fake, path) => {
  for (const t of fake.t)
    if (!real.t.includes(t)) problems.push(`${path}: the fake sends ${t}, the API ${real.t.join("/")}`);
  if (fake.k || real.k) {
    for (const name of new Set([...Object.keys(real.k || {}), ...Object.keys(fake.k || {})])) {
      if (!real.k?.[name]) problems.push(`${path}.${name}: only the fake sends it`);
      else if (!fake.k?.[name]) problems.push(`${path}.${name}: the fake never sends it`);
      else compare(real.k[name], fake.k[name], `${path}.${name}`);
    }
  }
  if (fake.e && real.e) compare(real.e, fake.e, `${path}[]`);
};
compare(contract.finance_analytics, got, "finance_analytics");
assert.deepEqual(problems, [], `fa-fake.js and the API differ:\n${problems.join("\n")}`);

// ---- 2. What the app reads is what the API sends ---------------------------------------------
const APP_READS = [
  "connected",
  "stale",
  "error",
  "fetched_at",
  "today",
  "covered_from",
  "full_months",
  "full_weeks",
  "months[]month",
  "months[]full",
  "months[]current",
  "months[]spending_cents",
  "months[]income_cents",
  "months[]unplaced_in_cents",
  "months[]net_cents",
  "months[]by_category",
  "months[]invested_cents",
  "weeks[]week",
  "weeks[]full",
  "weeks[]current",
  "weeks[]by_category",
  "categories[]key",
  "categories[]name",
  "categories[]this_month_cents",
  "categories[]this_week_cents",
  "categories[]median_month_cents",
  "categories[]avg_month_cents",
  "categories[]median_week_cents",
  "categories[]avg_week_cents",
  "categories[]suggested_month_cents",
  "categories[]suggested_week_cents",
  "categories[]limit_basis",
  "categories[]trend",
  "categories[]total_cents",
  "categories[]subcategories[]name",
  "categories[]subcategories[]total_cents",
  "income_sources[]name",
  "income_sources[]total_cents",
  "payees[]name",
  "payees[]total_cents",
  "payees[]count",
  "payees[]category",
  "largest[]date",
  "largest[]name",
  "largest[]amount_cents",
  "largest[]category",
  "largest[]account",
  "recurring[]name",
  "recurring[]category",
  "recurring[]amount_cents",
  "recurring[]cadence",
  "recurring[]count",
  "recurring[]first",
  "recurring[]next",
  "recurring[]monthly_cents",
  "totals.recurring_month_cents",
  "unusual[]date",
  "unusual[]name",
  "unusual[]amount_cents",
  "unusual[]category",
  "unusual[]basis",
  "unusual[]typical_cents",
  "unusual[]of",
  "categories[]typical_by_today_cents",
  "totals.typical_by_today_cents",
  "totals.forecast_month_cents",
  "totals.forecast_low_cents",
  "totals.forecast_high_cents",
  "totals.days_left",
  "categories[]typical_by_today_cents",
  "categories[]forecast_month_cents",
  "unplaced[]date",
  "unplaced[]name",
  "unplaced[]amount_cents",
  "unplaced[]account",
  "totals.this_month_cents",
  "totals.this_week_cents",
  "totals.median_month_cents",
  "totals.avg_month_cents",
  "totals.avg_week_cents",
  "totals.median_week_cents",
  "totals.suggested_month_cents",
  "totals.suggested_week_cents",
  "totals.limit_basis",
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
const unread = APP_READS.filter((p) => !at(contract.finance_analytics, p));
assert.deepEqual(unread, [], `the app reads fields the API doesn't send: ${unread.join(", ")}`);

// ---- 3. The fake's keys are the integration's schema -----------------------------------------
const ws = readFileSync(resolve(root, "homeassistant/custom_components/sol_habits/websocket.py"), "utf8");
const m = ws.match(/vol\.Required\("type"\): f"\{DOMAIN\}\/finance_analytics",([\s\S]*?)\n\s*\}\n\s*\)/);
assert.ok(m, "the finance_analytics command's schema was not found in websocket.py");
const keys = [...m[1].matchAll(/vol\.(?:Required|Optional)\("([a-z_]+)"/g)].map((x) => x[1]);
assert.deepEqual(keys.sort(), [...FA_COMMAND_KEYS].sort());
assert.throws(
  () => createFaFake().handle({ type: "sol_habits/finance_analytics", nope: 1 }),
  (e) => e.code === "invalid_format",
);

console.log("Money analytics contract: the preview fake matches the API's recorded answers.");
