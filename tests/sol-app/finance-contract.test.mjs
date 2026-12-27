// The preview's Finance fake against the real Finance API.
//
// tests/sol-app/finance-contract.json is recorded from the real Habit API by
// apps/habit-tracker/tests/test_finance_contract.py: the shape (keys and value kinds) of every
// answer the app gets. This runs tests/sol-app/preview/fn-fake.js through its modes and checks:
//   1. every answer has the same keys as the real one, and only value kinds the real one sends;
//   2. every field the app reads (APP_READS, panel/finance.js and logic.js fn*) is one the real
//      API sends;
//   3. the fake accepts exactly the keys the integration's WebSocket schema accepts.
// Usage: node tests/sol-app/finance-contract.test.mjs

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const { createFnFake, FN_COMMAND_KEYS } = await import(pathToFileURL(resolve(here, "preview/fn-fake.js")));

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
const contract = JSON.parse(readFileSync(resolve(here, "finance-contract.json"), "utf8"));

// ---- 1. The fake in every mode against the recorded shapes ----------------------------------
let got = null;
for (const mode of ["", "syncing", "off", "down", "stale"]) {
  got = merge(got, shape(createFnFake({ mode }).handle({ type: "sol_habits/finance" })));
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
compare(contract.finance, got, "finance");
assert.deepEqual(problems, [], `fn-fake.js and the API differ:\n${problems.join("\n")}`);

// ---- 2. What the app reads is what the API sends ---------------------------------------------
const APP_READS = [
  "connected",
  "stale",
  "error",
  "net_worth_cents",
  "assets_cents",
  "liabilities_cents",
  "synced_at",
  "sync_state",
  "fetched_at",
  "open_url",
  "accounts[]name",
  "accounts[]classification",
  "accounts[]institution",
  "accounts[]balance_cents",
  "accounts[]account_type",
  "accounts[]subtype",
];
const at = (s, path) => {
  let cur = s;
  for (const part of path.split(/\.|(?=\[\])/).filter(Boolean)) {
    if (part.startsWith("[]")) cur = cur?.e?.k?.[part.slice(2)];
    else cur = cur?.k?.[part];
  }
  return cur;
};
const unread = APP_READS.filter((p) => !at(contract.finance, p));
assert.deepEqual(unread, [], `the app reads fields the API doesn't send: ${unread.join(", ")}`);

// ---- 3. The fake's keys are the integration's schema -----------------------------------------
const ws = readFileSync(resolve(root, "homeassistant/custom_components/sol_habits/websocket.py"), "utf8");
const m = ws.match(/websocket_command\(\s*\{vol\.Required\("type"\): f"\{DOMAIN\}\/finance",([^}]*)\}/);
assert.ok(m, "the finance command's schema was not found in websocket.py");
const keys = [...m[1].matchAll(/vol\.(?:Required|Optional)\("([a-z_]+)"/g)].map((x) => x[1]);
assert.deepEqual(keys.sort(), [...FN_COMMAND_KEYS].sort());
assert.throws(
  () => createFnFake().handle({ type: "sol_habits/finance", nope: 1 }),
  (e) => e.code === "invalid_format",
);

console.log("Finance contract: the preview fake matches the API's recorded answers.");
