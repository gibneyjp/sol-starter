// Every page's address and Find's list of destinations: one registry,
// read by Find (panel/find.js: its Pages group, its "Jump to" tiles and its verbs) and by the link
// /sol?go=<address> (the same file's parser). Pure: no DOM, no panel. Tested in
// tests/sol-app/find.test.mjs. The addresses work from iOS Shortcuts and notifications too.
//
// The parameter is `go`, not `open`: the preview harness already uses ?open= (and ?tab=) as its
// own test flags (tests/sol-app/preview/index.html), and the app reading them would act twice.
//
// A destination: { id, label, path, colour, tab?, view?, open?, alias?, words?, tile?, find? }
//   id      its address ("plan:habits"); alias: other spellings that land there too
//   tab/view a tab and page to go to (panel/index.js _setTab), or
//   open    the name of an overlay opener that panel/find.js knows ("calendar", "chat", ...)
//   under   for an overlay: the address of its parent page. An address (?go=) opens that page
//           first and the overlay over it, so Back names and reaches the parent.
//           Find opens overlays over itself instead (Back leads to Find).
//   tile    its place among Find's "Jump to" tiles (thirteen), or none
//   find    false: not a result in Find's Pages group (Find itself, the live workout)
//   gate    "travel": there only when this Sol has travel mode
// While travel mode is on, the pages it hides (constants.js TRAVEL_HIDDEN) and the overlays under
// them are not offered, and their addresses land on their tab's dashboard (away() below).
// A verb (Find's "Do" list): { id, label, path, words, open } opens an existing flow; never a write.

import { TRAVEL_HIDDEN } from "./constants.js";

export const SOL_DESTS = [
  {
    id: "plan",
    label: "Plan",
    path: "Tab",
    colour: "sun",
    tab: "plan",
    view: "dash",
    alias: ["plan:dash", "dash", "dashboard"],
    words: "dashboard",
  },
  {
    id: "plan:today",
    label: "Today",
    path: "Plan › Today",
    colour: "sun",
    tab: "plan",
    view: "today",
    alias: ["today"],
    tile: 0,
  },
  {
    id: "plan:routines",
    label: "Routines",
    path: "Plan › Routines",
    colour: "sky",
    tab: "plan",
    view: "routines",
    alias: ["routines"],
    tile: 1,
  },
  {
    id: "plan:habits",
    label: "Habits",
    path: "Plan › Habits",
    colour: "mint",
    tab: "plan",
    view: "habits",
    alias: ["habits"],
    tile: 2,
  },
  {
    id: "plan:tasks",
    label: "Tasks",
    path: "Plan › Tasks",
    colour: "sun",
    tab: "plan",
    view: "tasks",
    alias: ["tasks"],
    words: "to do todo",
    tile: 3,
  },
  {
    id: "plan:gym",
    label: "Gym",
    path: "Plan › Gym",
    colour: "pink",
    tab: "plan",
    view: "gym",
    alias: ["gym"],
    words: "workout lifts",
    tile: 4,
  },
  {
    id: "plan:wake",
    label: "Wake",
    path: "Plan › Wake",
    colour: "grape",
    tab: "plan",
    view: "wake",
    alias: ["wake", "alarm"],
    words: "alarm wake light sunrise",
    tile: 5,
  },
  {
    id: "plan:deep-work",
    label: "Deep work",
    path: "Plan › Today › Deep work",
    colour: "grape",
    under: "plan:today",
    open: "deep-work",
    alias: ["deep-work", "deepwork", "plan:dw", "dw"],
    words: "focus sessions",
    tile: 6,
  },
  {
    id: "plan:calendar",
    label: "Calendar",
    path: "Plan › Today › Calendar",
    colour: "sky",
    under: "plan:today",
    open: "calendar",
    alias: ["calendar"],
    words: "events week",
  },
  {
    id: "plan:shutdown",
    label: "Shut down the day",
    path: "Plan › Today",
    colour: "grape",
    under: "plan:today",
    open: "shutdown",
    alias: ["shutdown", "shut-down"],
    find: false,
  },
  {
    id: "plan:your-habits",
    label: "Your habits",
    path: "Plan › Habits",
    colour: "mint",
    under: "plan:habits",
    open: "your-habits",
    words: "habit list edit",
  },
  {
    id: "plan:your-routines",
    label: "Your routines",
    path: "Plan › Routines",
    colour: "sky",
    under: "plan:routines",
    open: "your-routines",
    words: "routine list edit",
  },
  {
    id: "plan:wake-times",
    label: "Usual wake times",
    path: "Plan › Wake",
    colour: "grape",
    under: "plan:wake",
    open: "wake-week",
    words: "alarm schedule",
  },
  {
    id: "plan:workouts",
    label: "All workouts",
    path: "Plan › Gym",
    colour: "pink",
    under: "plan:gym",
    open: "workouts",
    words: "gym history past workouts",
  },
  // The Manage tab is one page, Money: every spelling of its address lands there.
  {
    id: "manage:money",
    label: "Money",
    path: "Manage",
    colour: "mint",
    tab: "manage",
    alias: ["manage", "manage:dash", "money", "balances", "net-worth"],
    words: "manage net worth balances accounts bank sure finance spending",
    tile: 7,
  },
  {
    id: "progress",
    label: "Progress",
    path: "Tab",
    colour: "sky",
    tab: "progress",
    view: "dash",
    alias: ["progress:dash", "insights"],
  },
  {
    id: "progress:grades",
    label: "Grades",
    path: "Progress › Grades",
    colour: "mint",
    tab: "progress",
    view: "grades",
    alias: ["grades"],
    words: "grade month calendar",
    tile: 8,
  },
  // Week was merged into Week in review; the address and tile open that page.
  {
    id: "progress:week",
    label: "Week",
    path: "Progress › Week in review",
    colour: "sky",
    under: "progress",
    open: "week-review",
    words: "weekly",
    tile: 9,
  },
  {
    id: "progress:food",
    label: "Food",
    path: "Progress › Food",
    colour: "sun",
    tab: "progress",
    view: "food",
    alias: ["food", "progress:review"],
    words: "calories protein meals nutrition",
    tile: 10,
  },
  {
    id: "progress:gym",
    label: "Gym history",
    path: "Progress › Gym",
    colour: "pink",
    tab: "progress",
    view: "gym",
    alias: ["gym-history"],
    words: "explorer muscles records",
    tile: 11,
  },
  // Opened when their builders' openers exist (panel/find.js _findOpeners), else Progress.
  {
    id: "progress:week-review",
    label: "Week in review",
    path: "Progress",
    colour: "mint",
    under: "progress",
    open: "week-review",
    alias: ["week-review", "review"],
    words: "sunday weekly recap",
  },
  {
    id: "progress:year",
    label: "Year in grades",
    path: "Progress",
    colour: "grape",
    under: "progress:grades",
    open: "year-grades",
    alias: ["year", "year-grades", "progress:year-grades"],
    words: "pixels",
  },
  {
    id: "home",
    label: "Home",
    path: "Tab",
    colour: "tomato",
    tab: "home",
    alias: ["home:dash"],
    words: "devices lights rooms scenes",
    tile: 12,
  },
  {
    id: "home:travel",
    label: "Travel mode",
    path: "Home",
    colour: "sky",
    under: "home",
    open: "travel",
    alias: ["travel"],
    words: "trip away vacation",
    gate: "travel",
  },
  {
    id: "chat",
    label: "Sol chat",
    path: "Capture",
    colour: "sky",
    open: "chat",
    alias: ["sol-chat", "capture"],
    words: "voice inbox message",
  },
  { id: "find", label: "Find", path: "Find", colour: "sun", open: "find", alias: ["search"], find: false },
  {
    id: "workout",
    label: "Workout",
    path: "Plan › Gym",
    colour: "pink",
    under: "plan:gym",
    open: "workout",
    alias: ["plan:workout", "gym:workout"],
    find: false,
  },
];

// Find's "Do" list, in the order drawn. Each opens a flow that already exists; none writes.
export const SOL_VERBS = [
  { id: "new-task", label: "New task", path: "Plan › Tasks", words: "add a task todo", open: "new-task" },
  {
    id: "start-deep-work",
    label: "Start deep work",
    path: "Plan › Today › Deep work",
    words: "focus session",
    open: "start-deep-work",
  },
  { id: "log-food", label: "Log food", path: "Sol chat", words: "meal eat sol chat", open: "chat" },
  {
    id: "start-workout",
    label: "Start a workout",
    path: "Plan › Gym",
    words: "gym lift",
    open: "start-workout",
  },
  {
    id: "shut-down",
    label: "Shut down the day",
    path: "Plan › Today",
    words: "shutdown evening end",
    open: "shutdown",
  },
  {
    id: "plan-week",
    label: "Plan the week",
    path: "Plan › Today",
    words: "weekly reset sunday",
    open: "plan-week",
  },
  { id: "new-habit", label: "New habit", path: "Plan › Habits", words: "add a habit", open: "new-habit" },
];

const BY_ID = new Map();
for (const d of SOL_DESTS) {
  BY_ID.set(d.id, d);
  for (const a of d.alias || []) BY_ID.set(a, d);
}

export const solFindLinks = {
  dests: SOL_DESTS,
  verbs: SOL_VERBS,
  // The default destination for an unknown address: the default tab, Plan.
  fallback: "plan",

  dest(id) {
    return BY_ID.get(String(id || "")) || null;
  },

  // The tab whose dashboard stands in for a destination travel mode hides, or null.
  away(dest) {
    const page = dest?.under ? BY_ID.get(dest.under) : dest;
    return page?.tab && (TRAVEL_HIDDEN[page.tab] || []).includes(page.view) ? page.tab : null;
  },

  // The Jump to tiles, in the order drawn.
  tiles() {
    return SOL_DESTS.filter((d) => d.tile != null).sort((a, b) => a.tile - b.tile);
  },

  // /sol?go=<address>: { go, search } with every go= parameter taken out of `search` (the others
  // kept exactly as written), so a reload or Back never acts again. `go` is the decoded value of
  // the last one, or null when there is none. Same shape as logic.js captureLink / dwLink.
  link(search = "") {
    const parts = String(search || "")
      .replace(/^\?/, "")
      .split("&")
      .filter(Boolean);
    const hit = (p) => p === "go" || p.startsWith("go=");
    if (!parts.some(hit)) return { go: null, search: search || "" };
    let raw = "";
    for (const p of parts) if (hit(p)) raw = p.slice(3);
    let go = raw;
    try {
      go = decodeURIComponent(raw.replace(/\+/g, " "));
    } catch (_) {
      /* a broken escape: the text as written */
    }
    const rest = parts.filter((p) => !hit(p)).join("&");
    return { go, search: rest ? `?${rest}` : "" };
  },

  // An address to { id, query, known }: `id` a destination's id (the fallback when the address is
  // unknown, known false), `query` the text after "find:" (Find opened with it typed).
  target(value) {
    const v = String(value ?? "").trim();
    const low = v.toLowerCase();
    for (const key of ["find:", "search:"]) {
      if (low.startsWith(key)) return { id: "find", query: v.slice(key.length).trim(), known: true };
    }
    const d = solFindLinks.dest(low.replace(/\s+/g, "-"));
    if (d) return { id: d.id, query: "", known: true };
    return { id: solFindLinks.fallback, query: "", known: false };
  },
};
