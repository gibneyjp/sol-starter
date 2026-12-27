// Tests for Find's matching (apps/sol-app/src/find-match.js) and every page's address
// (apps/sol-app/src/find-links.js): the tiers, accents and case, the stable order, the highlight's
// place, the ?go= parser (taken off the address, decoded, unknown -> Plan) and the registry
// (every tab page exists, no address twice).
// Usage: node tests/sol-app/find.test.mjs
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const src = (f) => pathToFileURL(resolve(root, "apps/sol-app/src", f)).href;
const { solFindMatch: M } = await import(src("find-match.js"));
const { solFindLinks: F } = await import(src("find-links.js"));
const { solAppLogic: L } = await import(src("logic.js"));
const { TABS } = await import(src("constants.js"));

let n = 0;
const test = (name, fn) => {
  fn();
  n += 1;
};

// ---- Matching ----------------------------------------------------------------------------------

test("fold: lower case, accents off, a map back to the original", () => {
  const f = M.fold("Café Crème");
  assert.equal(f.text, "cafe creme");
  assert.equal(f.map.length, f.text.length);
  assert.equal(f.map[3], 3);
  // Characters outside the BMP stay one place in the original.
  const e = M.fold("🏋️ Bench");
  assert.ok(e.text.endsWith(" bench"));
  assert.equal("🏋️ Bench".slice(e.map[e.text.indexOf("b")]), "Bench");
});

test("norm: trims and collapses spaces", () => {
  assert.equal(M.norm("  Bench   PRESS "), "bench press");
  assert.equal(M.norm(""), "");
  assert.equal(M.norm(null), "");
});

test("tiers: exact, prefix, word prefix, substring, all words, extra words", () => {
  assert.equal(M.match("Habits", "habits").tier, 0);
  assert.equal(M.match("Habits", "  HABITS ").tier, 0);
  assert.equal(M.match("Progress", "pro").tier, 1);
  assert.equal(M.match("Hit the protein goal", "pro").tier, 2);
  assert.equal(M.match("Hit the protein goal", "otei").tier, 3);
  assert.equal(M.match("Hit the protein goal", "goal pro").tier, 4);
  assert.equal(M.match("Wake", "alarm", "alarm wake light").tier, 5);
  assert.equal(
    M.match("Wake", "alarm sun", "alarm wake sunrise").tier,
    5,
    "every word among the extra words",
  );
});

test("no match, and an empty query matches nothing", () => {
  assert.equal(M.match("Wake", "alarm"), null);
  assert.equal(M.match("Barbell row", "zzz"), null);
  assert.equal(M.match("Barbell row", ""), null);
  assert.equal(M.match("Barbell row", "   "), null);
});

test("case and accent insensitive both ways", () => {
  assert.equal(M.match("Café run", "cafe").tier, 1);
  assert.equal(M.match("Cafe run", "CAFÉ").tier, 1);
  assert.equal(M.match("Smith-machine squat", "MACHINE").tier, 2);
  assert.equal(M.match("T-bar row", "bar").tier, 2, "after a hyphen is a word start");
  assert.equal(M.match("Arnold press (seated)", "seat").tier, 2, "after a bracket is a word start");
});

test("the highlight lands on the original characters", () => {
  const label = "Crème brûlée";
  const hit = M.match(label, "brulee");
  assert.deepEqual(M.parts(label, hit), ["Crème ", "brûlée", ""]);
  const h2 = M.match("Hit the protein goal", "pro");
  assert.deepEqual(M.parts("Hit the protein goal", h2), ["Hit the ", "pro", "tein goal"]);
  assert.deepEqual(
    M.parts("Wake", M.match("Wake", "alarm", "alarm")),
    ["Wake", "", ""],
    "an extra word is never highlighted",
  );
  // Word prefix beats the first plain occurrence: "re" in "Stretch reps" highlights "reps".
  assert.deepEqual(M.parts("Stretch reps", M.match("Stretch reps", "re")), ["Stretch ", "re", "ps"]);
});

test("search: fixed group order, ties in the section's own order, empty groups out", () => {
  const items = [
    { group: "tasks", label: "Read the lease" },
    { group: "habits", label: "Read" },
    { group: "tasks", label: "Bread" },
    { group: "tasks", label: "Ready the bike" },
    { group: "pages", label: "Grades" },
    { group: "home", label: "Lamp" },
    { group: "nowhere", label: "Read" },
  ];
  const out = M.search(items, "read", ["tasks", "habits", "home", "pages"]);
  assert.deepEqual(
    out.map((g) => g.group),
    ["tasks", "habits"],
  );
  assert.deepEqual(
    out[0].items.map((x) => x.item.label),
    ["Read the lease", "Ready the bike", "Bread"],
  );
  assert.equal(out[0].total, 3);
  assert.equal(out[1].items[0].hit.tier, 0);
  assert.deepEqual(M.search(items, "", ["tasks"]), []);
  // The same input always gives the same output.
  assert.deepEqual(
    M.search(items, "rea", ["tasks", "habits"]),
    M.search([...items], "rea", ["tasks", "habits"]),
  );
});

test("search: equal tiers keep the given order however many there are", () => {
  const items = Array.from({ length: 40 }, (_, i) => ({ group: "g", label: `Lift ${i}` }));
  const out = M.search(items, "lift", ["g"]);
  assert.deepEqual(
    out[0].items.map((x) => x.item.label),
    items.map((x) => x.label),
  );
});

// ---- Addresses ---------------------------------------------------------------------------------

test("link: takes every go= off, keeps the rest as written", () => {
  assert.deepEqual(F.link("?go=manage:money"), { go: "manage:money", search: "" });
  assert.deepEqual(F.link("?light&go=plan:habits&busy"), { go: "plan:habits", search: "?light&busy" });
  assert.deepEqual(F.link("?go=find:bench%20press"), { go: "find:bench press", search: "" });
  assert.deepEqual(F.link("?go=find:caf%C3%A9+run"), { go: "find:café run", search: "" });
  assert.deepEqual(F.link("?go=home&go=manage"), { go: "manage", search: "" }, "the last one wins");
  assert.deepEqual(F.link("?go"), { go: "", search: "" });
  assert.deepEqual(F.link("?go=%E0%A4"), { go: "%E0%A4", search: "" }, "a broken escape is kept as written");
  assert.deepEqual(F.link("?capture=voice"), { go: null, search: "?capture=voice" });
  assert.deepEqual(F.link("?gone=1&ago=2"), { go: null, search: "?gone=1&ago=2" }, "only go itself");
  assert.deepEqual(F.link(""), { go: null, search: "" });
});

test("target: known addresses, aliases, Find with a query, unknown -> Plan", () => {
  assert.deepEqual(F.target("today"), { id: "plan:today", query: "", known: true });
  assert.deepEqual(F.target("deep work"), { id: "plan:deep-work", query: "", known: true });
  assert.deepEqual(F.target("find"), { id: "find", query: "", known: true });
  assert.deepEqual(F.target("find:Bench Press"), { id: "find", query: "Bench Press", known: true });
  assert.deepEqual(F.target("search:lamp"), { id: "find", query: "lamp", known: true });
  assert.deepEqual(F.target("year"), { id: "progress:year", query: "", known: true });
  assert.deepEqual(F.target("week-review"), { id: "progress:week-review", query: "", known: true });
  assert.deepEqual(F.target("workout"), { id: "workout", query: "", known: true });
  // Manage is one page, Money: every spelling lands there.
  for (const v of ["manage:money", "manage", "money", "net worth"])
    assert.deepEqual(F.target(v), { id: "manage:money", query: "", known: true }, v);
  for (const bad of ["", "nonsense", "manage:nope", "javascript:alert(1)", null, undefined]) {
    assert.deepEqual(F.target(bad), { id: "plan", query: "", known: false }, String(bad));
  }
});

test("travel mode: the hidden pages and the overlays under them go to their dashboard", () => {
  const away = F.dests.filter((d) => F.away(d)).map((d) => `${d.id}>${F.away(d)}`);
  assert.deepEqual(away, [
    "plan:routines>plan",
    "plan:wake>plan",
    "plan:your-routines>plan",
    "plan:wake-times>plan",
  ]);
  assert.equal(F.dest("travel").gate, "travel");
});

test("registry: unique addresses, real tab pages, every opener named", () => {
  const seen = new Set();
  for (const d of F.dests) {
    for (const key of [d.id, ...(d.alias || [])]) {
      assert.ok(!seen.has(key), `address twice: ${key}`);
      seen.add(key);
      assert.equal(F.dest(key), d);
    }
    assert.ok(d.label && d.path && d.colour, d.id);
    assert.ok(Boolean(d.tab) !== Boolean(d.open), `${d.id}: a tab or an opener, not both`);
    if (d.tab) {
      assert.ok(
        TABS.some((t) => t.id === d.tab),
        `${d.id}: tab ${d.tab}`,
      );
      if (d.view && d.view !== "dash")
        assert.equal(L.subView(d.tab, d.view), d.view, `${d.id}: page ${d.view}`);
    }
  }
  const opens = new Set([
    "deep-work",
    "calendar",
    "shutdown",
    "your-habits",
    "your-routines",
    "wake-week",
    "workouts",
    "chat",
    "find",
    "workout",
    "week-review",
    "year-grades",
    "travel",
  ]);
  for (const d of F.dests)
    if (d.open) assert.ok(opens.has(d.open), `${d.id}: opener ${d.open} is handled in panel/find.js`);
  const verbs = new Set([
    "new-task",
    "start-deep-work",
    "chat",
    "start-workout",
    "shutdown",
    "plan-week",
    "new-habit",
  ]);
  for (const v of F.verbs) assert.ok(verbs.has(v.open), v.id);
  // Every tab, and every Plan, Manage and Progress page, has an address.
  for (const t of TABS) assert.ok(F.dest(t.id), t.id);
  for (const id of [
    "plan:today",
    "plan:routines",
    "plan:habits",
    "plan:tasks",
    "plan:gym",
    "plan:wake",
    "manage:money",
    "progress:grades",
    "progress:food",
    "progress:week",
    "progress:gym",
  ])
    assert.ok(F.dest(id), id);
});

test("tiles: thirteen, in order", () => {
  assert.deepEqual(
    F.tiles().map((d) => d.label),
    [
      "Today",
      "Routines",
      "Habits",
      "Tasks",
      "Gym",
      "Wake",
      "Deep work",
      "Money",
      "Grades",
      "Week",
      "Food",
      "Gym history",
      "Home",
    ],
  );
});

console.log(`find tests passed (${n})`);
