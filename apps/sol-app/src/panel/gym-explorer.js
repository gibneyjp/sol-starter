// Gym Explorer: the body of Progress → Gym
// (panel/insights.js _renderGymPage). Until the `gym` read and the set log have answered it is
// one loading card with no controls; on a backend without `set_log` one card saying Sol
// needs an update, also without controls; with no Gym backend Plan's own "isn't installed" card;
// if the `gym` read failed, "Gym didn't load" with Try again. A strip of three plain figures for
// this week, then a segmented control (Muscles · Lifts · Records) that stays where it is; each segment
// keeps its own state (range, search, area, sort, view) while the user moves between them and while
// pages and sheets open and close (this._gyx, for as long as the app runs).
// The muscle page (kind gym-x-muscle) and the lift page (gym-x-lift) are one full-screen page with
// the shell's header and a view stack ("‹ Gym · Chest", then "‹ Chest · Cable crossover"; Back,
// a right swipe and Escape go lift → muscle → Explorer; "Pages" below), with previous / next in a
// bar pinned to the bottom. How to read this (gym-x-help) and Sort (gym-x-sort) stay short sheets.
// All routed by panel/gym.js _renderGymSheet. A history row on the lift page opens the app's own
// workout summary (gym-summary) as a page over it, whose Back returns to the lift page.
//
// Data: the model frozen for this visit, from panel/gym-log.js _gymModel() only. This
// file never reads the set log and never builds a model.
//
// Nothing moves under a finger. Everything is decided when the screen or a sheet is
// drawn; a segment, chip, sort or step is the user's own action and redraws. The model does not change
// within a visit, so a workout finishing meanwhile never reorders a list. Typing in the search
// patches only the list (the field is never redrawn, so focus and the keyboard stay), as the
// workout's exercise search does. A page opened from a list keeps the list it was opened from
// (ids frozen on the sheet), and previous / next sit in a fixed place and carry a direction
// (data-d), never an id, so the tap guard sees one control.
// At a list's end the button is disabled, never removed.
//
// Taps are data-act="gym" with actions starting "x-" (panel/gym.js _gymAct sends them here); the
// search field is gym-xq (_gymInput). The line chart's drag is _gymXWire below: a recogniser under
// the render lock like every other.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { solGymStats } from "../gym-stats.js";
import { bodyMap, bodyIcon, bodyIconSprite } from "../body.js";
import { SolDrag } from "../motion.js";
import { gycLineChart, gycMiniTrend, gycWeekBars, gycChip, gycShortDate } from "../gym-charts.js";
import { GY } from "./gym.js";

const GYX_S = solGymStats;
// The trend groups on Lifts, in order, with their one-line definitions.
const GYX_STATUS = [
  ["up", "Improving", "Up 3% or more against 3 to 8 weeks ago."],
  ["flat", "Holding", "Within 3% of 3 to 8 weeks ago."],
  ["down", "Slipping", "Down 3% or more against 3 to 8 weeks ago."],
  ["new", "New", "Fewer than 3 sessions, so no trend yet."],
];
const GYX_STATUS_CHIP = {
  up: ["Improving", "c-mint"],
  flat: ["Holding", "quiet"],
  down: ["Slipping", "c-sun"],
  new: ["New", "quiet"],
};
const GYX_RANGES = [
  ["thisWeek", "This week"],
  ["avg4", "Last 4 weeks"],
  ["avg12", "Last 12 weeks"],
];
const GYX_SORTS = [
  ["logged", "Most logged", "The lifts you have done most often first."],
  ["gain", "Biggest gain", "The biggest recent rise in est. 1RM first."],
  ["recent", "Most recent", "The lifts you did last first."],
];
// The body's key: the app's fixed heat steps on weekly sets (logic.js GYM_HEAT_STEPS).
const GYX_LEGEND = [
  [5, "12 or more"],
  [4, "8 to 11"],
  [3, "5 to 7"],
  [2, "3 to 4"],
  [1, "under 3"],
  [0, "none"],
];
const GYX_MONTHS_PER_PAGE = 3;
// The lift page's chart: what it shows and over which span.
const GYX_METRICS = [
  ["e1rm", "Est. 1RM"],
  ["top", "Top set"],
  ["volume", "Volume"],
];
const GYX_LIFT_RANGES = [
  ["4w", "4 weeks"],
  ["12w", "12 weeks"],
  ["all", "All"],
];
const GYX_RECORD_KIND = { weight: "Heaviest", e1rm: "Best est. 1RM", reps: "Rep record" };
// The muscle bar's fixed scale: 0 to 24 sets a week on every row.
const GYX_BAR_MAX = 24;
const GYX_CHEV = `<ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>`;

const gyxNum = (x) => (x < 10 ? Math.round(x * 10) / 10 : Math.round(x));
const gyxPlural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const gyxShort = gycShortDate;
// "Mon Nov 30".
const gyxDay = (iso) =>
  `${new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" })} ${gyxShort(iso)}`;
const gyxSet = (s) => GYX_S.setText(s);
const gyxW = (v) => solAppLogic.gymW(v);
const gyxCap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : "");

// The How to read this sheets, one per segment.
const GYX_HELP = {
  muscles: [
    "Reading Muscles",
    [
      [
        "Sets a week",
        "Each set counts 1 for every main muscle of the lift and ½ for every helping muscle. A bench press set gives 1 to chest and ½ each to front delts and triceps. A drop set counts with the set before it, not on its own.",
      ],
      [
        "The ranges",
        "This week counts from Monday. Last 4 weeks and Last 12 weeks are averages over full weeks, this week left out, or over the full weeks you have so far.",
      ],
      [
        "The bar",
        "Runs from 0 to 24 sets a week, the same scale on every row. Shaded: 10 to 20, a range often suggested for growth. It is a guide, not a target.",
      ],
      ["The body", "Darker aqua means more sets: under 3, 3 to 4, 5 to 7, 8 to 11, 12 or more."],
      [
        "Tapping",
        "The body or a row opens that muscle: its weekly sets, the lifts that work it and your records on them. The arrows at the top of that page walk through every muscle in this list's order.",
      ],
    ],
  ],
  lifts: [
    "Reading Lifts",
    [
      [
        "Est. 1RM",
        "Estimated one-rep max: the most you could lift once, worked out from your best set of a session as weight × (1 + reps ÷ 30). 185 × 5 gives 216 lb. A lift whose latest best set is over 10 reps shows that set instead, since the estimate is rough there. A bodyweight lift is followed by the reps of its best set. Drop sets are left out.",
      ],
      [
        "The groups",
        "Your last 2 sessions of a lift are compared with its usual level 3 to 8 weeks ago (the middle value, so one light day doesn't count). Improving: up 3% or more and at or above the 4 sessions before. Slipping: down 3% or more with both sessions below. Holding: anything between. Stalled: holding within 3% for 4 or more sessions over 3 weeks or more, with no record among them. New: under 3 sessions.",
      ],
      [
        "The row",
        "The small line is the last 10 sessions. The chip is the change behind the group, in pounds of est. 1RM (in reps for a bodyweight lift), the same figure the lift's page shows at the top.",
      ],
      [
        "Stalled and rate",
        "Stalled counts the lifts with a trend that are Stalled; Only stalled lists just those. A lift's page shows its rate: the straight-line change of est. 1RM (reps for a bodyweight lift) over its last 6 sessions, per week, once those span 14 days or more, how long since its last record, and the median rest between its sets (by when each set was logged; gaps over 15 minutes left out).",
      ],
      ["Sort", "Changes the order inside each group: most logged, biggest gain or most recent."],
      [
        "Tapping",
        "A lift opens its page: what to beat next time, the chart, records and every session. The arrows at the top walk through this list as it is filtered and sorted.",
      ],
    ],
  ],
  records: [
    "Reading Records",
    [
      ["Heaviest", "The most weight you have lifted in one set of that lift, any reps."],
      ["Best est. 1RM", "The set with the highest estimated one-rep max: weight × (1 + reps ÷ 30)."],
      [
        "Rep record",
        "More reps at a weight than you had ever done at that weight or heavier. Recent leaves these out unless Rep records too is on.",
      ],
      [
        "When a record counts",
        "A lift's first session sets the starting point, not a record. Drop sets never set a record. New marks a best set in the last 7 days.",
      ],
    ],
  ],
};

// Pointers the chart drag listens to, per shadow root (wired once).
const GYX_WIRED = new WeakSet();

export class GymExplorerMethods {
  // The user's choices on this screen, kept while the app runs.
  _gymX() {
    return (this._gyx ||= {
      seg: "muscles",
      range: "avg4",
      q: "",
      sort: "logged",
      area: "all",
      stall: false,
      rec: "bests",
      reps: false,
      pages: 1,
      sel: new Map(),
    });
  }

  // ---- The screen ------------------------------------------------------------------------------
  // Progress → Gym with the set log: sections p-gym (the strip and the control), gx-body (the
  // segment's controls and content) and gx-list (the Lifts list, patched alone while typing).
  // The section names never change, so a segment change replaces only what changed.
  _renderGymExplorer() {
    const status = this._gymLogStatus();
    const wrap = (html) => `<div class="gy-x">${html}</div>`;
    if (status === "off") return wrap(this._gymXOff()) + this._sec("gx-body") + this._sec("gx-list");
    this._gymXWire();
    this._gymXSprite();
    if (status === "error") {
      const why = this._gymLogError();
      return (
        wrap(
          `<div class="card gy-card gy-xstate" role="alert"><span class="gy-xstate-i" aria-hidden="true">${GY.icon("mdi:cloud-alert-outline")}</span><div><b>Your gym history didn't load</b><p>${esc(solAppLogic.sentence(why || "Something went wrong."))}</p><button class="btn small" data-act="gym" data-action="x-retry">Try again</button></div></div>`,
        ) +
        this._sec("gx-body") +
        this._sec("gx-list")
      );
    }
    const model = status === "ready" ? this._gymModel() : null;
    if (!model) {
      return (
        wrap(
          `<div class="card gy-card gy-xstate gy-xload" role="status"><span class="gy-xstate-i" aria-hidden="true">${GY.icon("mdi:dumbbell")}</span><div><b>Loading your gym history…</b></div></div>`,
        ) +
        this._sec("gx-body") +
        this._sec("gx-list")
      );
    }
    const x = this._gymX();
    if (!model.sessions.length) {
      return (
        wrap(
          `${this._gymXWeek(model)}${this._gymXThin({ title: "No finished workouts yet", body: "Muscles, lifts and records start with your first finished workout.", icon: "mdi:dumbbell" })}`,
        ) +
        this._sec("gx-body") +
        this._sec("gx-list")
      );
    }
    const seg = `<div class="gy-seg" role="group" aria-label="Look up">${[
      ["muscles", "Muscles"],
      ["lifts", "Lifts"],
      ["records", "Records"],
    ]
      .map(
        ([v, l]) =>
          `<button class="gy-segb${v === x.seg ? " on" : ""}" data-act="gym" data-action="x-seg" data-v="${v}" aria-pressed="${v === x.seg}">${l}</button>`,
      )
      .join("")}</div>`;
    let body;
    let list = "";
    if (x.seg === "lifts") {
      body = this._gymXLiftsTop(model);
      list = this._gymXLiftList(model);
    } else if (x.seg === "records") body = this._gymXRecords(model);
    else body = this._gymXMuscles(model);
    return `${wrap(`${this._gymXWeek(model)}${seg}`)}${this._sec("gx-body")}<div class="gy-x gy-xbody" data-gx-seg="${x.seg}">${body}</div>${this._sec("gx-list")}${list ? `<div class="gy-x gy-xlist">${list}</div>` : ""}`;
  }

  // No set log here (_gymLogStatus "off"): no Gym backend, the `gym` read failed, or a backend
  // without `set_log` (the preview's ?gymold and ?gymnolog). Each is one card in the place of the
  // loading card; only the failed read offers a control (Try again, as on Plan → Gym).
  _gymXOff() {
    const s = this._gymS || {};
    if (s.missing) return this._gymMissingCard();
    if (!s.data) {
      return `<div class="card gy-card gy-xstate" role="alert"><span class="gy-xstate-i" aria-hidden="true">${GY.icon("mdi:cloud-alert-outline")}</span><div><b>Gym didn't load</b><p>${esc(solAppLogic.sentence(s.error || "Something went wrong."))}</p><button class="btn small" data-act="gym" data-action="reload">Try again</button></div></div>`;
    }
    return `<div class="card gy-card gy-xstate gy-xold" role="group" aria-labelledby="gy-xold-t"><span class="gy-xstate-i" aria-hidden="true">${GY.icon("mdi:update")}</span><div><b id="gy-xold-t">Gym history needs a Sol update</b><p>Muscles, lifts and records come with a newer Sol server. Workouts log as usual until then.</p></div></div>`;
  }

  // This week: workouts, sets and records (weight and est. 1RM only, so the figure equals
  // Records → Recent for this week as it opens).
  _gymXWeek(model) {
    const w = model.week;
    const fig = (n, one, many, colour) =>
      `<div class="gy-xfig sticker c-${colour}"><b>${n}</b><span>${esc(n === 1 ? one : many)}</span></div>`;
    const spoken = `This week: ${gyxPlural(w.workouts.now, "workout")}, ${gyxPlural(w.sets.now, "set")}, ${gyxPlural(w.records.now, "record")}`;
    // The same point in the last 4 full weeks, and the typical true length. Both
    // lines always show (what they need while short), so the strip keeps its height.
    const n1 = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
    const wd = w.today
      ? new Date(`${w.today}T12:00:00`).toLocaleDateString("en-US", { weekday: "long" })
      : "today";
    const many = (x, one) => `${n1(x)} ${one}${x === 1 ? "" : "s"}`;
    const byNow = w.byNow
      ? `Last ${w.avgWeeks} weeks by ${wd}: ${many(w.byNow.workouts, "workout")}, ${many(w.byNow.sets, "set")} on average`
      : `Same point in past weeks: needs 2 full weeks, has ${w.avgWeeks}`;
    const len =
      w.length?.median != null
        ? `Typical workout, first set to last: ${w.length.median} min (last ${w.length.n})`
        : `Typical workout length: needs 3 timed workouts, has ${w.length?.n || 0}`;
    return `<div class="gy-xweek" role="group" aria-label="${esc(`${spoken}. ${byNow}. ${len}`)}"><div class="gy-xweek-h" aria-hidden="true"><b>This week</b><span>since ${esc(gyxDay(w.week_start))}</span></div><div class="gy-xfigs" aria-hidden="true">${fig(w.workouts.now, "workout", "workouts", "sky")}${fig(w.sets.now, "set", "sets", "mint")}${fig(w.records.now, "record", "records", "sun")}</div><p class="gy-xweek-sub" aria-hidden="true">${esc(byNow)}</p><p class="gy-xweek-sub" aria-hidden="true">${esc(len)}</p></div>`;
  }

  _gymXHelpPill(tab) {
    return `<button class="gy-xhelp" data-act="gym" data-action="x-help" data-v="${tab}">${GY.icon("mdi:information-outline")}<span>How to read this</span></button>`;
  }

  // The one line under a segment's controls, with How to read this beside it.
  _gymXLead(text, tab) {
    return `<div class="gy-xlead"><p>${esc(text)}</p>${this._gymXHelpPill(tab)}</div>`;
  }

  // A row of choice chips: [[value, label]], the current value, the action.
  _gymXChips(items, value, action, label, { fill = true } = {}) {
    return `<div class="gy-picks${fill ? " gy-ranges" : ""} gy-xchips" role="group" aria-label="${esc(label)}">${items.map(([v, l]) => `<button class="chip gy-pick${v === value ? " on" : ""}" data-act="gym" data-action="${action}" data-v="${esc(v)}" aria-pressed="${v === value}">${esc(l)}</button>`).join("")}</div>`;
  }

  // "Not enough yet": a quiet card that says what is missing and when it comes.
  _gymXThin({ title, body = "", icon = "mdi:sprout-outline" }) {
    return `<div class="card gy-card gy-xthin" role="note"><span class="gy-xthin-i" aria-hidden="true">${GY.icon(icon)}</span><div><b>${esc(title)}</b>${body ? `<p>${esc(body)}</p>` : ""}</div></div>`;
  }

  // ---- Muscles ---------------------------------------------------------------------------------
  // What the figures cover: [headline, span].
  _gymXWhen(model, key) {
    if (key === "thisWeek") return ["This week so far", `Since ${gyxDay(model.weekStart)}`];
    const want = key === "avg12" ? 12 : 4;
    const done = model.weeks.filter((w) => !w.current);
    const n = model.muscles[0]?.[key]?.weeks ?? Math.min(want, done.length);
    if (!n) return ["No full week yet", "Averages start after your first full week"];
    const span = done.slice(-n);
    const range = `${gyxShort(span[0].week_start)} to ${gyxShort(solAppLogic.addDays(span[span.length - 1].week_start, 6))}`;
    if (n < want) return [`Average of ${n} full week${n === 1 ? "" : "s"}`, `All you have so far: ${range}`];
    return [`Average of ${want} full weeks`, range];
  }

  _gymXMuscles(model) {
    const key = this._gymX().range;
    const val = (m) => Number(m[key]?.total) || 0;
    const load = Object.fromEntries(model.muscles.map((m) => [m.id, val(m)]));
    const [when, span] = this._gymXWhen(model, key);
    const worked = model.muscles.filter((m) => val(m) > 0).sort((a, b) => val(b) - val(a));
    const spoken = `Body, ${when.toLowerCase()}, sets a week: ${worked.map((m) => `${m.name.toLowerCase()} ${gyxNum(val(m))}`).join(", ") || "nothing yet"}. Tap a muscle to open it.`;
    const body = bodyMap({
      load,
      mode: "heat",
      size: "md",
      scale: "abs",
      legend: false,
      tap: "x-muscle",
      tapName: (m) => `${model.muscleById[m]?.name || m}. Open`,
      label: spoken,
    });
    const legend = GYX_LEGEND.map(([h, t]) => `<li><i class="h${h}"></i>${esc(t)}</li>`).join("");
    const groups = model.groups
      .map(([, label, ids]) => {
        const rows = ids.map((id) => model.muscleById[id]).filter(Boolean);
        return `<div class="eyebrow gy-eb">${esc(label)}</div><div class="card list gy-card gy-xlistcard">${rows.map((m) => this._gymXMuscleRow(m, key)).join("")}</div>`;
      })
      .join("");
    return `${this._gymXChips(GYX_RANGES, key, "x-range", "Range")}
      ${this._gymXLead(key === "thisWeek" ? "Sets this week per muscle. Tap one to open it." : "Sets a week per muscle. Tap one to open it.", "muscles")}
      <div class="card gy-card gy-xbodycard"><div class="gy-xbodyfig">${body}</div><div class="gy-xside"><p class="gy-xwhen"><b>${esc(when)}</b><span>${esc(span)}</span></p><div class="gy-xlegh" aria-hidden="true">${key === "thisWeek" ? "Sets this week" : "Sets a week"}</div><ul class="gy-xleg" aria-hidden="true">${legend}</ul></div></div>
      ${this._gymXBalance(model)}
      ${groups}`;
  }

  // Push against pull main sets over the last 4 full weeks, and the muscles with no
  // main set in 14 days. Numbers and names only; the same two lines in every state.
  _gymXBalance(model) {
    const b = GYX_S.balance(model);
    const pp = b.weeks
      ? `Main sets, last ${b.weeks === 1 ? "full week" : `${b.weeks} full weeks`}: push ${gyxNum(b.push)} · pull ${gyxNum(b.pull)}`
      : "Push and pull: needs a full week";
    const idle = b.idle.length
      ? `No main set in ${b.idleDays}+ days: ${b.idle.join(", ")}`
      : `Every muscle had a main set in the last ${b.idleDays} days`;
    return `<div class="card gy-card gy-xbal"><p><b>${esc(pp)}</b></p><p>${esc(idle)}</p><p class="gy-key">Push: chest, front delts, triceps. Pull: lats, upper back, rear delts, biceps.</p></div>`;
  }

  // A muscle as a row: icon, name, one quiet line ("11 sets a week · 4 lifts"), one bar on the
  // fixed 0 to 24 scale with the 10 to 20 band shaded, chevron.
  _gymXMuscleRow(m, key) {
    const total = Number(m[key]?.total) || 0;
    const n = gyxNum(total);
    const unit =
      key === "thisWeek" ? `${n === 1 ? "set" : "sets"} this week` : `${n === 1 ? "set" : "sets"} a week`;
    const lifts = m.lifts.length ? ` · ${gyxPlural(m.lifts.length, "lift")}` : "";
    const line = total
      ? `${n} ${unit}${lifts}`
      : !m.trained
        ? "No sets yet"
        : key === "thisWeek"
          ? `No sets yet this week${lifts}`
          : `No sets in these weeks${lifts}`;
    const spoken = `${m.name}: ${line}. Shaded range ${GYX_S.BAND[0]} to ${GYX_S.BAND[1]} a week. Open`;
    return `<button class="row gy-xrow gy-xmrow" data-act="gym" data-action="x-muscle" data-m="${esc(m.id)}" aria-label="${esc(spoken)}">${bodyIcon(m.id, { size: 52 })}<div class="main"><div class="title">${esc(m.name)}</div><div class="sub">${esc(line)}</div>${this._gymXBar(total)}</div>${GYX_CHEV}</button>`;
  }

  _gymXBar(total) {
    const pct = (x) => Math.min(100, Math.round((1000 * x) / GYX_BAR_MAX) / 10);
    const [lo, hi] = GYX_S.BAND;
    return `<span class="gy-xbar" aria-hidden="true"><span class="band" style="left:${pct(lo)}%;width:${pct(hi) - pct(lo)}%"></span>${total > 0 ? `<i class="m" style="width:${Math.max(3, pct(total))}%"></i>` : ""}</span>`;
  }

  // ---- Lifts -----------------------------------------------------------------------------------
  _gymXLiftsTop(model) {
    const x = this._gymX();
    // An area filter with no lift in it (the history changed) falls back to All.
    if (x.area !== "all" && !model.lifts.some((l) => l.group === x.area)) x.area = "all";
    const sortName = GYX_SORTS.find(([k]) => k === x.sort)?.[1] || "Most logged";
    const have = new Set(model.lifts.map((l) => l.group));
    const areas = [["all", "All"], ...model.groups.filter(([g]) => have.has(g)).map(([g, n]) => [g, n])];
    return `<label class="gy-search gy-xsearch"><span class="sr">Search your lifts</span>${GY.icon("mdi:magnify")}<input name="gym-xq" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Search your lifts" value="${esc(x.q)}"><button class="gy-xclear${x.q ? " on" : ""}" data-act="gym" data-action="x-clear" aria-label="Clear search">${GY.icon("mdi:close-circle")}</button></label>
      <div class="gy-xareas" data-nodrag role="group" aria-label="Area">${areas.map(([v, l]) => `<button class="chip gy-pick${v === x.area ? " on" : ""}" data-act="gym" data-action="x-area" data-v="${v}" aria-pressed="${v === x.area}">${esc(l)}</button>`).join("")}</div>
      <div class="gy-xtools"><button class="gy-xsort" data-act="gym" data-action="x-sort-open" aria-label="${esc(`Sort: ${sortName}. Change`)}">${GY.icon("mdi:sort")}<span>Sort: <b>${esc(sortName)}</b></span><ha-icon class="gy-xdd" icon="mdi:chevron-down" aria-hidden="true"></ha-icon></button>${this._gymXHelpPill("lifts")}</div>
      ${this._gymXStallStrip(model)}`;
  }

  // The stalled count at the top of Lifts: how many lifts with a trend
  // are Stalled, and a toggle to list only those. Always one line, the toggle kept (disabled at
  // none) so the list never moves when the count changes.
  _gymXStallStrip(model) {
    const x = this._gymX();
    const c = GYX_S.liftCounts(model.lifts);
    if (!c.stalled && x.stall) x.stall = false;
    const what = c.trend
      ? `${c.stalled ? c.stalled : "None"} of ${gyxPlural(c.trend, "lift")} with a trend`
      : "No lift has a trend yet";
    return `<div class="gy-xstall"><span class="gy-xstall-t"><b>Stalled:</b> ${esc(what)}</span><button class="chip gy-pick${x.stall ? " on" : ""}" data-act="gym" data-action="x-stall" aria-pressed="${x.stall}"${c.stalled ? "" : " disabled"}>Only stalled</button></div>`;
  }

  // The lifts the Lifts tab shows, in its order: [{ status, items }] (searched, filtered, sorted).
  _gymXLiftGroups(model) {
    const x = this._gymX();
    const words = x.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const shown = model.lifts.filter(
      (l) =>
        (x.area === "all" || l.group === x.area) &&
        (!x.stall || l.stalled) &&
        words.every((t) => l.name.toLowerCase().includes(t)),
    );
    const by =
      {
        logged: (a, b) => b.sessions - a.sessions || String(b.lastDate).localeCompare(String(a.lastDate)),
        gain: (a, b) => (b.trendPct ?? -1e9) - (a.trendPct ?? -1e9) || b.sessions - a.sessions,
        recent: (a, b) => String(b.lastDate).localeCompare(String(a.lastDate)) || b.sessions - a.sessions,
      }[x.sort] || (() => 0);
    return {
      shown,
      groups: GYX_STATUS.map(([st, label, def]) => ({
        st,
        label,
        def,
        items: shown.filter((l) => l.status === st).sort(by),
      })).filter((g) => g.items.length),
    };
  }

  _gymXLiftList(model) {
    const x = this._gymX();
    const { shown, groups } = this._gymXLiftGroups(model);
    const total = model.lifts.length;
    if (!shown.length) {
      const area = model.groups.find(([g]) => g === x.area)?.[1];
      const what = `${x.stall ? "stalled " : ""}${area ? `${area.toLowerCase()} ` : ""}lift`;
      const msg = x.q.trim() ? `No ${what} matches “${x.q.trim()}”.` : `No ${what} here.`;
      return `<div class="card gy-card gy-xempty" role="status"><p>${esc(msg)}</p><div class="gy-xemptyb">${x.q.trim() ? `<button class="link-inline" data-act="gym" data-action="x-clear">Clear search</button>` : ""}${x.area !== "all" ? `<button class="link-inline" data-act="gym" data-action="x-area" data-v="all">Search all areas</button>` : ""}${x.stall ? `<button class="link-inline" data-act="gym" data-action="x-stall">Show every lift</button>` : ""}</div></div>`;
    }
    const body = groups
      .map(({ st, label, def, items }) => {
        const colour = st === "up" ? "mint" : st === "down" ? "sun" : "sky";
        const stall =
          st === "flat" && items.some((l) => l.stalled)
            ? " Stalled: no real change for 4 or more sessions."
            : "";
        return `<div class="eyebrow gy-eb">${esc(label)}<span class="count">${items.length}</span></div><p class="gy-xgdef">${esc(def + stall)}</p><div class="card list gy-card gy-xlistcard">${items.map((l) => this._gymXLiftRow(l, { colour, list: "lifts", second: this._gymXLiftSecond(l) })).join("")}</div>`;
      })
      .join("");
    const count = shown.length === total ? gyxPlural(total, "lift") : `${shown.length} of ${total} lifts`;
    return `<p class="gy-xcount">${esc(count)}, grouped by trend. Tap one for its chart and records.</p>${body}`;
  }

  // The second meta line on the Lifts tab: sessions, the stall, or when (sorted by most recent).
  _gymXLiftSecond(l) {
    if (this._gymX().sort === "recent")
      return l.daysSince === 0 ? "Today" : l.daysSince === 1 ? "Yesterday" : gyxShort(l.lastDate);
    if (l.stalled) return `Flat for ${l.flatRun} sessions`;
    return this._gymXLiftCount(l);
  }

  // "Est. 1RM 162 lb" or "Best set 20 × 12".
  _gymXLiftValue(l) {
    return l.metric === "best" ? `Best set ${gyxSet(l.last)}` : `Est. 1RM ${gyxW(l.value)} lb`;
  }

  // "18 sessions", or "2 sessions so far" while a lift has no trend yet.
  _gymXLiftCount(l) {
    return l.status === "new"
      ? `${gyxPlural(l.sessions, "session")} so far`
      : gyxPlural(l.sessions, "session");
  }

  _gymXStatusChip(l) {
    if (l.stalled) return `<span class="dchip c-sun gy-xchip">Stalled</span>`;
    const [t, c] = GYX_STATUS_CHIP[l.status] || GYX_STATUS_CHIP.flat;
    return `<span class="dchip ${c} gy-xchip">${t}</span>`;
  }

  // A lift as a row: the icon of its main muscle, the name (two lines at most), its number and a
  // second line, each on one line of its own so neither wraps; the change chip over a mini trend
  // (neither under 3 sessions), chevron. `list` names the list a lift page opened from it steps
  // through (_gymXList).
  _gymXLiftRow(l, { colour = "sky", list = "lifts", second = null, icon = true } = {}) {
    const ch = l.change;
    const fresh = l.status === "new";
    const value = this._gymXLiftValue(l);
    const two = second ?? this._gymXLiftCount(l);
    // A bodyweight lift (basis "reps") is followed by the reps of its best set.
    const series = l.points
      .map((p) => (l.basis === "reps" ? p.best.reps : l.metric === "best" ? p.best.weight : p.e1rm))
      .slice(-10);
    // The chip's own figure, spoken with its span ("+4 lb", "+2 reps", "holding"), never re-worded.
    const spoken = `${l.name}: ${value}, ${two}${ch.line ? `, ${ch.line.replace(/^\+/, "plus ").replace(/^−/, "minus ")}` : ""}. Open`;
    const side = fresh
      ? ""
      : `<span class="gy-xrside"><span class="gy-xrchip">${gycChip(ch.status, ch.figure)}</span>${gycMiniTrend(series, { colour })}</span>`;
    return `<button class="row gy-xrow gy-xliftrow" data-act="gym" data-action="x-lift" data-ex="${esc(l.id)}" data-list="${esc(list)}" aria-label="${esc(spoken)}">${icon ? bodyIcon(l.main, { size: 40 }) : ""}<div class="main"><div class="title">${esc(l.name)}</div><div class="sub">${esc(value)}</div><div class="sub">${esc(two)}</div></div>${side}${GYX_CHEV}</button>`;
  }

  // ---- Records ---------------------------------------------------------------------------------
  _gymXRecords(model) {
    const x = this._gymX();
    const bests = x.rec === "bests";
    const chips = this._gymXChips(
      [
        ["bests", "Bests"],
        ["recent", "Recent"],
      ],
      x.rec,
      "x-rec",
      "Records view",
    );
    if (bests)
      return `${chips}${this._gymXLead("Your heaviest set and best est. 1RM on each lift. Tap one to open it.", "records")}${this._gymXBests(model)}`;
    const repsN = model.records.filter((r) => r.kind === "reps").length;
    const toggle = `<div class="gy-xtools"><button class="chip gy-pick gy-xtoggle${x.reps ? " on" : ""}" data-act="gym" data-action="x-reps" aria-pressed="${x.reps}">${GY.icon(x.reps ? "mdi:check-circle" : "mdi:circle-outline")}Rep records too<small>${repsN}</small></button>${this._gymXHelpPill("records")}</div>`;
    const line = `Weight and est. 1RM records as you set them, newest first${x.reps ? ", with rep records" : ""}.`;
    return `${chips}${toggle}<p class="gy-xcount">${esc(line)}</p>${this._gymXRecent(model)}`;
  }

  // The lifts Bests lists, by area in body order.
  _gymXBestIds(model) {
    return model.groups.flatMap(([g]) => model.lifts.filter((l) => l.group === g).map((l) => l.id));
  }

  _gymXBests(model) {
    const body = model.groups
      .map(([g, label]) => {
        const items = model.lifts.filter((l) => l.group === g);
        if (!items.length) return "";
        return `<div class="eyebrow gy-eb">${esc(label)}<span class="count">${items.length}</span></div><div class="card list gy-card gy-xlistcard">${items.map((l) => this._gymXBestRow(l, { list: "bests" })).join("")}</div>`;
      })
      .join("");
    return body || `<div class="card gy-card gy-none">No lifts logged yet.</div>`;
  }

  // A lift's bests as a row: heaviest set and best est. 1RM with their dates, "New" when either
  // was set in the last 7 days. Before a second session: "First session logged".
  _gymXBestRow(l, { list = "bests", icon = true } = {}) {
    const R = l.records;
    // A bodyweight lift: its best set (the most reps) and, if the user ever added weight, the heaviest.
    const bw = l.basis === "reps";
    const lines = l.bests.ready
      ? bw
        ? [
            `Best set ${gyxSet(R.bestE1rm)} · ${gyxShort(R.bestE1rm.date)}`,
            R.heaviest.weight > 0
              ? `Heaviest ${gyxSet(R.heaviest)} · ${gyxShort(R.heaviest.date)}`
              : "Bodyweight, judged by reps",
          ]
        : [
            `Heaviest ${gyxSet(R.heaviest)} · ${gyxShort(R.heaviest.date)}`,
            `Best est. 1RM ${gyxW(R.bestE1rm.e1rm)} lb · ${gyxShort(R.bestE1rm.date)}`,
          ]
      : [`First session logged · ${gyxShort(l.firstDate)}`, "Records start with the second"];
    const isNew = l.bests.isNew;
    return `<button class="row gy-xrow gy-xbestrow" data-act="gym" data-action="x-lift" data-ex="${esc(l.id)}" data-list="${esc(list)}" aria-label="${esc(`${l.name}${isNew ? ", new record" : ""}. ${lines.join(". ")}. Open`)}">${icon ? bodyIcon(l.main, { size: 40 }) : ""}<div class="main"><div class="title">${esc(l.name)}${isNew ? ` <span class="gy-xnew sticker c-sun">New</span>` : ""}</div>${lines.map((t) => `<div class="sub">${esc(t)}</div>`).join("")}</div>${GYX_CHEV}</button>`;
  }

  // Records by month, newest first; weight and est. 1RM, rep records too when asked. Three months
  // at a time.
  _gymXRecentMonths(model) {
    const x = this._gymX();
    const recs = x.reps ? model.records : model.records.filter((r) => r.kind !== "reps");
    const months = [];
    for (const r of recs) {
      const ym = r.date.slice(0, 7);
      if (months[months.length - 1]?.ym !== ym) months.push({ ym, items: [] });
      months[months.length - 1].items.push(r);
    }
    const show = months.slice(0, x.pages * GYX_MONTHS_PER_PAGE);
    return { show, rest: months.slice(show.length) };
  }

  _gymXRecent(model) {
    const { show, rest } = this._gymXRecentMonths(model);
    const label = (ym) =>
      new Date(`${ym}-15T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
    const month = (ym) => label(ym).split(" ")[0];
    const body = show.length
      ? show
          .map(
            (m) =>
              `<div class="eyebrow gy-eb">${esc(label(m.ym))}<span class="count">${m.items.length}</span></div><div class="card list gy-card gy-xlistcard">${m.items.map((r) => this._gymXRecordRow(r, model)).join("")}</div>`,
          )
          .join("")
      : this._gymXThin({
          title: "No records yet",
          body: "A lift's first session sets the starting point. Records start from the second.",
        });
    const restN = rest.reduce((s, m) => s + m.items.length, 0);
    const span =
      rest.length === 1
        ? month(rest[0].ym)
        : rest.length
          ? `${month(rest[rest.length - 1].ym)} to ${month(rest[0].ym)}`
          : "";
    const more = rest.length
      ? `<button class="btn gy-xmore" data-act="gym" data-action="x-more">Show earlier <small>${esc(`${gyxPlural(restN, "record")}, ${span}`)}</small></button>`
      : "";
    return body + more;
  }

  // A record as a row: the icon of the lift's main muscle, the lift, kind and date, the set.
  _gymXRecordRow(r, model) {
    const v = r.kind === "e1rm" ? `${gyxW(r.e1rm)} lb` : gyxSet(r);
    const sub = `${GYX_RECORD_KIND[r.kind] || "Record"}${r.kind === "e1rm" ? ` · ${gyxSet(r)}` : ""} · ${gyxShort(r.date)}`;
    return `<button class="row gy-xrow gy-pr gy-xrecrow" data-act="gym" data-action="x-lift" data-ex="${esc(r.exercise_id)}" data-list="recent" aria-label="${esc(`${r.name}, ${sub}: ${v}. Open`)}">${bodyIcon(model.liftById[r.exercise_id]?.main || null, { size: 40 })}<div class="main"><div class="title">${esc(r.name)}</div><div class="sub">${esc(sub)}</div></div><span class="gy-prv"><b>${esc(v)}</b></span>${GYX_CHEV}</button>`;
  }

  // ---- Lists a page steps through ---------------------------------------------------------------
  // The ids a lift page opened from `name` steps through, as that list shows them now (frozen on
  // the sheet when it opens): "lifts" (the Lifts tab, searched, filtered, sorted), "bests",
  // "recent" (the lifts Recent shows, first appearance), "muscle" (the open muscle page's lifts:
  // main, then helping).
  _gymXList(name, model) {
    if (name === "lifts") return this._gymXLiftGroups(model).groups.flatMap((g) => g.items.map((l) => l.id));
    if (name === "bests") return this._gymXBestIds(model);
    if (name === "recent")
      return [
        ...new Set(this._gymXRecentMonths(model).show.flatMap((m) => m.items.map((r) => r.exercise_id))),
      ];
    if (name === "muscle" && this._sheet?.kind === "gym-x-muscle")
      return this._gymXMuscleLifts(model, this._sheet.id).map((x) => x.l.id);
    return null;
  }

  // A muscle's lifts: main lifts first, then helping ones, each { h, l }.
  _gymXMuscleLifts(model, id) {
    const m = model.muscleById[id];
    if (!m) return [];
    const all = m.lifts.map((h) => ({ h, l: model.liftById[h.id] })).filter((x) => x.l);
    return [...all.filter((x) => x.h.role === "main"), ...all.filter((x) => x.h.role !== "main")];
  }

  // ---- Pages ---------------------------------------------------------------------------------------
  // The muscle page and the lift page are one page (panel/index.js "Pages") with a view stack: the
  // sheet object on screen holds the current entry (kind, id, list, metric, range) and `stack`, the
  // entries Back returns to. Opened from Explorer (a body muscle, a row) it starts a new page whose
  // Back leads to Progress → Gym under it; opened from inside the page (a lift on a muscle page) it
  // pushes, so Back goes lift → muscle → Explorer. `from` names where the first entry was opened
  // ("muscles", "lifts", "bests", "recent"), for the Back label. The page's view is its depth, so
  // previous / next (the same depth) redraw in place and only a push or Back slides.
  _gymXIsPage(s = this._sheet) {
    return Boolean(
      s?.page && Array.isArray(s.stack) && (s.kind === "gym-x-muscle" || s.kind === "gym-x-lift"),
    );
  }

  _gymXEntry(s) {
    return {
      kind: s.kind,
      id: s.id,
      list: s.list ?? null,
      metric: s.metric ?? null,
      range: s.range ?? null,
      from: s.from ?? null,
    };
  }

  _gymXOpen(entry) {
    const cur = this._sheet;
    if (this._gymXIsPage(cur)) {
      if (cur.kind === entry.kind && cur.id === entry.id) return;
      cur.stack.push(this._gymXEntry(cur));
      Object.assign(cur, { list: null, metric: null, range: null, from: null }, entry);
      return this._queueRender(true);
    }
    this._openSheet({
      list: null,
      metric: null,
      range: null,
      from: null,
      ...entry,
      stack: [],
      page: { back: "Gym", title: "" },
    });
  }

  // Back inside the page: the entry it was opened from, as it was left (the shell puts its scroll
  // back, panel/index.js _patchSheet).
  _gymXPop(s) {
    const e = s.stack.pop();
    if (e) Object.assign(s, e);
  }

  // What the header says, set on every draw: Back names the entry under this one
  // ("Chest"), or for the first entry the part of Progress → Gym it came from.
  _gymXPageHead(s, model) {
    const p = s.page;
    const depth = s.stack.length;
    const nameOf = (e) =>
      e.kind === "gym-x-muscle"
        ? model?.muscleById[e.id]?.name || "Muscle"
        : model?.liftById[e.id]?.name || "Lift";
    p.view = String(depth);
    p.back = depth
      ? nameOf(s.stack[depth - 1])
      : { lifts: "Lifts", bests: "Records", recent: "Records" }[s.from] || "Gym";
    p.title = nameOf(s);
    p.sub = "";
    p.action = null;
    p.onBack = depth ? () => this._gymXPop(s) : null;
  }

  // A past workout from a lift's history: a page over the lift page, whose Back returns to the lift
  // page where it was left. The summary itself is panel/gym-workout.js _gymSummarySheet.
  _gymXOpenWorkout(s, id, model) {
    const sc = this.shadowRoot?.querySelector("#sheet .sheet");
    s.xScroll = sc?.scrollTop || 0;
    const seen = this._pageSeen;
    this._gymLoadPast(id);
    this._gymReportsEnsure();
    this._gymLogEnsure?.();
    const back = () => this._gymXReturn(s, seen);
    const page = { back: model?.liftById[s.id]?.name || "Lift", title: "Workout" };
    // The summary's renderer may set onBack on every draw (it sends Back to Plan → Gym when it is
    // a page of its own); opened from here, Back always comes back to the lift page.
    Object.defineProperty(page, "onBack", {
      get: () => back,
      set: () => {},
      enumerable: true,
      configurable: true,
    });
    this._openSheet({ kind: "gym-summary", id, prev: s, page });
  }

  // Back from that workout: the same page object, its view stack and scroll as they were.
  _gymXReturn(s, seen) {
    if (seen?.sheet === s) this._pageSeen = seen;
    this._openSheet(s, { sync: true });
    // Drawn now (no gesture held the render): put the scroll back in the same task, else later.
    const sc = this.shadowRoot?.querySelector("#sheet .sheet");
    if (sc && this._sheet === s && sc.dataset.kind === s.kind) sc.scrollTop = s.xScroll || 0;
    else this._gymXScrollSheet(s.xScroll || 0);
  }

  _gymXScrollSheet(y) {
    const set = () => {
      const el = this.shadowRoot?.querySelector("#sheet .sheet");
      if (el) el.scrollTop = y;
    };
    requestAnimationFrame(() => requestAnimationFrame(set));
  }

  // Kept for panel/gym.js (a workout sheet carrying `back`): Explorer no longer sets it.
  _gymXBackLink(s) {
    if (!s?.back) return "";
    return `<button class="link gy-xback" data-act="gym" data-action="x-back">${GY.icon("mdi:chevron-left")}<span>Back</span></button>`;
  }

  _gymXBack() {
    const b = this._sheet?.back;
    if (!b) return this._closeSheet();
    this._openSheet(b);
  }

  // Previous / next, the page's last child: a bar pinned to the bottom of the screen (the thumb's
  // reach), its buttons in fixed cells whatever the names, so they never move between steps. At a
  // list's end a button is disabled, never removed. Drawn when the page steps through 2 or more.
  _gymXStepBar(s, ids, noun, nameOf) {
    if (!ids) return "";
    const i = ids.indexOf(s.id);
    const prev = i > 0 ? ids[i - 1] : null;
    const next = i < ids.length - 1 ? ids[i + 1] : null;
    const btn = (id, dir, icon, word) =>
      `<button class="btn gy-xstepb" data-act="gym" data-action="x-step" data-d="${dir}"${id ? ` aria-label="${esc(`${word} ${noun}: ${nameOf(id)}`)}"` : ` disabled aria-label="${esc(`No ${word.toLowerCase()} ${noun}`)}"`}>${dir < 0 ? GY.icon(icon) : ""}<span>${word}</span>${dir > 0 ? GY.icon(icon) : ""}</button>`;
    return `<div class="actions gy-xstepbar" role="group" aria-label="${esc(`${gyxCap(noun)} ${i + 1} of ${ids.length}`)}">${btn(prev, -1, "mdi:chevron-left", "Previous")}<span class="gy-xstepn" aria-hidden="true">${i + 1} of ${ids.length}</span>${btn(next, 1, "mdi:chevron-right", "Next")}</div>`;
  }

  // The ids a page steps through: the muscle page every muscle in the Muscles tab's order, the
  // lift page the list it was opened from (when it holds 2 or more and this lift).
  _gymXSteps(s, model) {
    if (s.kind === "gym-x-muscle") return model.muscleOrder;
    return Array.isArray(s.list) && s.list.length > 1 && s.list.includes(s.id) ? s.list : null;
  }

  // The muscle icons' sprite (body.js bodyIconSprite): added to the shadow root once, outside
  // #content and #sheet, so no render ever replaces it and every icon's <use> finds its symbol.
  _gymXSprite() {
    const root = this.shadowRoot;
    if (!root || [...root.children].some((el) => el.classList?.contains("gy-sprite"))) return;
    const t = document.createElement("template");
    t.innerHTML = bodyIconSprite();
    root.appendChild(t.content);
  }

  // The short sheets (How to read this, Sort) keep their title and the X; the muscle and lift
  // pages have the shell's header (_gymXPageHead), so their bodies carry no title.
  _gymXSheet(s) {
    this._gymXSprite();
    if (s.kind === "gym-x-help") {
      const [title, parts] = GYX_HELP[s.tab] || GYX_HELP.muscles;
      return `<h3 id="sheet-title">${esc(title)}</h3><div class="gy-xhelpb">${parts.map(([h, t]) => `<div class="gy-xhp"><b>${esc(h)}</b><p>${esc(t)}</p></div>`).join("")}</div>`;
    }
    if (s.kind === "gym-x-sort") {
      const cur = this._gymX().sort;
      return `<h3 id="sheet-title">Sort lifts</h3>
        <div class="card list gy-card gy-xsortlist" role="radiogroup" aria-label="Sort lifts">${GYX_SORTS.map(([k, t, d]) => `<button class="row gy-xrow gy-xsortrow${k === cur ? " on" : ""}" role="radio" aria-checked="${k === cur}" data-act="gym" data-action="x-sort" data-v="${k}"><div class="main"><div class="title">${esc(t)}</div><div class="sub">${esc(d)}</div></div><ha-icon class="gy-xcheck" icon="${k === cur ? "mdi:check-circle" : "mdi:circle-outline"}" aria-hidden="true"></ha-icon></button>`).join("")}</div>
        <p class="gy-key">Groups stay: Improving, Holding, Slipping, New. Sort changes the order inside each.</p>`;
    }
    const model = this._gymModel();
    const paged = this._gymXIsPage(s);
    if (paged) this._gymXPageHead(s, model);
    const h3 = paged ? "" : `<h3 id="sheet-title">Gym history</h3>`;
    if (!model) {
      if (this._gymLogStatus() === "error")
        return `${h3}<p>${esc(solAppLogic.sentence(this._gymLogError() || "Something went wrong."))}</p><div class="actions"><button class="btn primary" data-act="gym" data-action="x-retry">Try again</button></div>`;
      return `${h3}<div class="gy-none" role="status">Loading your gym history…</div>`;
    }
    if (s.kind === "gym-x-muscle") return this._gymXMuscleSheet(s, model);
    return this._gymXLiftSheet(s, model);
  }

  // ---- Muscle page -------------------------------------------------------------------------------
  _gymXMuscleSheet(s, model) {
    const m = model.muscleById[s.id];
    if (!m) return `<p class="gy-none">No muscle by that name.</p>`;
    const range = s.range || "12w";
    const weeks = range === "12w" ? m.weeks.slice(-12) : m.weeks;
    const group = model.groups.find((g) => g[0] === m.group)?.[1];
    const since = m.daysSince;
    const last = !m.trained
      ? "No sets yet"
      : since == null
        ? `Only as a helping muscle so far, last on ${gyxShort(m.lastAny)}`
        : since === 0
          ? "Last trained today"
          : since === 1
            ? "Last trained yesterday"
            : `Last trained ${since} days ago`;
    const fig = (v, unit, label) =>
      `<div class="gy-xmfig"><b>${v == null ? "–" : gyxW(gyxNum(v))}<small>${esc(unit)}</small></b><span>${esc(label)}</span></div>`;
    const a4 = m.avg4.weeks ? m.avg4.total : null;
    const chart = gycWeekBars({ weeks, band: GYX_S.BAND, height: 128, today: model.today, label: m.name });
    const all = this._gymXMuscleLifts(model, m.id);
    const mains = all.filter((x) => x.h.role === "main");
    const helps = all.filter((x) => x.h.role !== "main");
    const second = (l) => (l.status === "new" ? `${gyxPlural(l.sessions, "session")} so far` : l.statusText);
    // Main lifts all share this muscle's icon, so they go without; a helping lift shows its own.
    const rows = (list, icon) =>
      `<div class="card list gy-card gy-xlistcard">${list.map((x) => this._gymXLiftRow(x.l, { list: "muscle", second: second(x.l), icon })).join("")}</div>`;
    const lifts = all.length
      ? `${mains.length ? rows(mains, false) : `<div class="card gy-card gy-none">No lift you have logged works it as a main muscle.</div>`}${helps.length ? `<div class="gy-xsubh">Helping: works ${esc(m.name.toLowerCase())} as a second muscle, counted as half a set</div>${rows(helps, true)}` : ""}`
      : `<div class="card gy-card gy-none">No lift you have logged works it yet.</div>`;
    const records = mains.length
      ? `<div class="eyebrow gy-eb">Records on these lifts</div><div class="card list gy-card gy-xlistcard">${mains.map((x) => this._gymXBestRow(x.l, { list: "muscle", icon: false })).join("")}</div>`
      : "";
    const thin =
      model.weeks.filter((w) => !w.current).length < 2
        ? this._gymXThin({
            title: "A few weeks in",
            body: "Averages settle after about 4 weeks. The bars show every week so far.",
          })
        : "";
    // The name is the page's title (its header); the body opens on the icon and when it was last trained.
    return `<div class="gy-xmhead">${bodyIcon(m.id, { size: 88 })}<div class="gy-xmhead-t"><p class="gy-xmusc">${esc(group && group !== m.name ? `${group} · ${last}` : last)}</p></div></div>
      <div class="gy-xmfigs">${fig(m.thisWeek.total, m.thisWeek.total === 1 ? " set" : " sets", "this week so far")}${fig(a4, " a week", m.avg4.weeks >= 4 ? "4-week average" : m.avg4.weeks ? `${m.avg4.weeks}-week average` : "average after a full week")}</div>
      <p class="gy-xrate">${esc(m.freq4?.weeks ? `Workouts with 2+ main sets for it: ${gyxNum(m.freq4.perWeek)} a week, last ${m.freq4.weeks === 1 ? "full week" : `${m.freq4.weeks} full weeks`}` : "Workouts with 2+ main sets: needs a full week")}</p>
      <div class="card gy-card gy-xchartcard">
        ${this._gymXChips(
          [
            ["12w", "12 weeks"],
            ["all", "All"],
          ],
          range,
          "x-mrange",
          "Range",
          { fill: false },
        )}
        ${chart}
        <p class="gy-key">Sets a week. Solid: ${esc(m.name.toLowerCase())} is a main muscle of the lift. Lighter: helping, counted as half. Shaded: ${GYX_S.BAND[0]} to ${GYX_S.BAND[1]}, a common range, not a rule.</p>
      </div>
      ${thin}
      <div class="eyebrow gy-eb">Lifts for ${esc(m.name.toLowerCase())}<span class="count">${all.length}</span></div>
      ${lifts}
      ${records}
      ${this._gymXStepBar(s, this._gymXSteps(s, model), "muscle", (id) => model.muscleById[id]?.name || "muscle")}`;
  }

  // ---- Lift page ---------------------------------------------------------------------------------
  _gymXLiftSheet(s, model) {
    const l = model.liftById[s.id];
    if (!l) return `<p class="gy-none">No sessions of this lift yet.</p>`;
    // A bodyweight lift (basis "reps": est. 1RM, top set weight and volume are all 0 there) has
    // one chart, the reps of each session's best bodyweight set, the series its status is judged on.
    const bw = l.basis === "reps";
    const metric = bw ? "reps" : s.metric || (l.metric === "best" ? "top" : "e1rm");
    const range = s.range || "all";
    const from =
      range === "4w"
        ? solAppLogic.addDays(model.today, -28)
        : range === "12w"
          ? solAppLogic.addDays(model.today, -84)
          : l.firstDate;
    const pts = l.points.filter((p) => p.date >= from && (!bw || !(p.best.weight > 0)));
    const val = (p) =>
      metric === "reps"
        ? p.best.reps
        : metric === "e1rm"
          ? p.e1rm
          : metric === "top"
            ? p.top.weight
            : p.volume;
    const label = (p) =>
      metric === "reps"
        ? gyxPlural(p.best.reps, "rep")
        : metric === "e1rm"
          ? `${gyxW(p.e1rm)} lb`
          : metric === "top"
            ? gyxSet(p.top)
            : `${GY.fmt(p.volume)} lb`;
    const detail = (p) =>
      metric === "reps"
        ? `best set ${gyxSet(p.best)}`
        : metric === "e1rm"
          ? `from ${gyxSet(p.best)}`
          : gyxPlural(p.sets.length, "set");
    const mName = { reps: "Reps of the best set", e1rm: "Est. 1RM", top: "Top set weight", volume: "Volume" }[
      metric
    ];
    const chartId = `${l.id}:${metric}:${range}`;
    const chart = gycLineChart({
      id: chartId,
      points: pts.map((p) => ({ date: p.date, value: val(p), label: label(p), detail: detail(p) })),
      sel: this._gymX().sel.get(chartId) ?? null,
      from,
      to: model.today,
      name: `${l.name}, ${mName}`,
      unit: metric === "reps" ? "reps" : "lb",
      fmt: (v) => (metric === "volume" ? GY.kfmt(v) : gyxW(v)),
    });
    const names = (list) => list.map((m) => GYX_S.muscleName(m).toLowerCase()).join(", ");
    const muscles = gyxCap(
      `${names(l.primary)}${l.secondary.length ? ` · helps ${names(l.secondary)}` : ""}`,
    );
    // The key under the chart: all three in one grid cell, only the current one shown, so the
    // card keeps one height whichever metric is picked.
    const keys = {
      e1rm:
        l.metric === "best"
          ? "Est. 1RM: the one-rep max estimated from your best set. Your sets here are over 10 reps, where the estimate is rough, so Top set is the default."
          : "Est. 1RM: the one-rep max estimated from your best set.",
      top: `Top set: the heaviest set of each session.${l.metric === "best" ? " Shown first because your sets here are over 10 reps, where an est. 1RM is rough." : ""}`,
      volume:
        "Volume: weight times reps, every set of the session, drops too (both sides for one side at a time).",
      reps: "Reps: the most reps in one bodyweight set each session. A bodyweight lift is followed by its reps.",
    };
    const key = `<div class="gy-xkeys">${Object.entries(keys)
      .filter(([k]) => (bw ? k === "reps" : k !== "reps"))
      .map(
        ([k, t]) =>
          `<p class="gy-key${k === metric ? " on" : ""}"${k === metric ? "" : ' aria-hidden="true"'}>${esc(t)}</p>`,
      )
      .join("")}</div>`;

    // Header: the row chip's figure with its span, the status chip, and the all-time fact.
    const fresh = l.status === "new";
    // The figure large and its span beside it in smaller type ("+4 lb against 3 to 8 weeks ago").
    const head = fresh
      ? `<b class="sm">${esc(`${gyxPlural(l.sessions, "session")} so far. A trend shows after 3.`)}</b>`
      : `<b>${esc(gyxCap(l.change.figure))}</b> <span>against ${esc(l.change.against)}</span>`;
    const since = bw ? GYX_S.signed(l.changeAll?.repsAbs ?? 0, "reps") : GYX_S.signed(l.changeAll?.abs ?? 0);
    const all =
      !fresh && l.changeAll
        ? `<p class="gy-xsince">Since ${esc(gyxShort(l.changeAll.fromDate))}: ${esc(since)}${l.metric === "best" ? " on the best set" : ""}</p>`
        : "";
    // Rate and the last record: numbers with their span, neutral words, always two
    // lines so the page keeps its layout whatever the history.
    const rt = l.rate;
    const of = bw ? "best set" : "est. 1RM";
    const rateLine = rt.ready
      ? `Rate: ${rt.figure}, last ${rt.sessions} sessions (${of})`
      : `Rate: ${rt.need.charAt(0).toLowerCase()}${rt.need.slice(1)}`;
    const sr = l.sinceRecord;
    const recLine = sr.date
      ? sr.sessions === 0
        ? `Last record: ${gyxShort(sr.date)}, the latest session`
        : `Last record: ${gyxShort(sr.date)}, ${gyxPlural(sr.sessions, "session")} and ${gyxPlural(sr.days, "day")} ago`
      : `Last record: none since the first session, ${gyxShort(l.firstDate)}`;
    const rs = l.rest;
    const restLine = rs.ready
      ? `Rest: median ${GYX_S.clock(rs.median)} between sets, last ${gyxPlural(rs.sessions, "session")}`
      : `Rest: ${rs.need.charAt(0).toLowerCase()}${rs.need.slice(1)}`;
    const pace = `<p class="gy-xrate">${esc(rateLine)}</p><p class="gy-xrate">${esc(recLine)}</p><p class="gy-xrate">${esc(restLine)}</p>`;

    // To beat next time: last time's main sets and the best set; the drop line under them.
    const tb = l.toBeat;
    const dt = l.dropTrend;
    const reps = dt?.prev
      ? dt.change
        ? `${dt.change > 0 ? "+" : "−"}${gyxPlural(Math.abs(dt.change), "rep")}`
        : "same reps"
      : "";
    const drop = dt
      ? `Drop: ${gyxSet(dt.last)} after ${gyxSet({ weight: dt.last.from_weight, reps: dt.last.from_reps })}${dt.prev ? `, ${reps} since ${gyxShort(dt.prev.date)}` : ""}`
      : "";
    const beatSpoken = `To beat next time. Last time, ${gyxShort(tb.date)}: ${tb.sets.map(gyxSet).join(", ")}.${tb.best ? ` Best: ${gyxSet(tb.best)}, ${gyxShort(tb.best.date)}.` : ""}${drop ? ` ${drop}.` : ""}`;
    const beat = `<div class="card gy-card gy-xbeat" role="group" aria-label="${esc(beatSpoken)}">
      <div class="gy-xbeat-h" aria-hidden="true">${GY.icon("mdi:flag-checkered")}<b>To beat next time</b></div>
      <div class="gy-xbeat-r" aria-hidden="true"><span class="gy-xbeat-l">Last time, ${esc(gyxShort(tb.date))}</span><span class="gy-xbeat-sets">${tb.sets.map((x) => `<span class="gy-sc static">${esc(gyxSet(x))}</span>`).join("")}</span>${drop ? `<span class="gy-xdrop">${esc(drop)}</span>` : ""}</div>
      ${tb.best ? `<div class="gy-xbeat-r best" aria-hidden="true"><span class="gy-xbeat-l">Best</span><span class="gy-xbeat-b"><b>${esc(gyxSet(tb.best))}</b><span>${esc(gyxShort(tb.best.date))}</span></span></div>` : ""}
    </div>`;

    // Records.
    const R = l.records;
    const repsTable = R.byRepsShown.length
      ? `<div class="gy-xreps" role="table" aria-label="Best weight by reps"><div role="row" class="gy-xreps-h"><span role="columnheader">Reps</span>${R.byRepsShown.map((x) => `<span role="columnheader">${x.reps}</span>`).join("")}</div><div role="row"><span role="rowheader">Best</span>${R.byRepsShown.map((x) => `<span role="cell">${gyxW(x.weight)}</span>`).join("")}</div></div>`
      : "";
    const records =
      l.bests.ready && bw
        ? `<div class="card list gy-card gy-xrecs">
        <div class="row gy-pr"><span class="gy-medal" aria-hidden="true">${GY.icon("mdi:trophy")}</span><div class="main"><div class="title">Best set</div><div class="sub">${esc(gyxShort(R.bestE1rm.date))}</div></div><span class="gy-prv"><b>${esc(gyxSet(R.bestE1rm))}</b></span></div>
        ${R.heaviest.weight > 0 ? `<div class="row gy-pr"><span class="gy-medal" aria-hidden="true">${GY.icon("mdi:weight-lifter")}</span><div class="main"><div class="title">Heaviest</div><div class="sub">${esc(gyxShort(R.heaviest.date))}</div></div><span class="gy-prv"><b>${esc(gyxSet(R.heaviest))}</b></span></div>` : ""}</div>`
        : l.bests.ready
          ? `<div class="card list gy-card gy-xrecs">
        <div class="row gy-pr"><span class="gy-medal" aria-hidden="true">${GY.icon("mdi:weight-lifter")}</span><div class="main"><div class="title">Heaviest</div><div class="sub">${esc(gyxShort(R.heaviest.date))}</div></div><span class="gy-prv"><b>${esc(gyxSet(R.heaviest))}</b></span></div>
        <div class="row gy-pr"><span class="gy-medal" aria-hidden="true">${GY.icon("mdi:trophy")}</span><div class="main"><div class="title">Best est. 1RM</div><div class="sub">${esc(`${gyxSet(R.bestE1rm)} · ${gyxShort(R.bestE1rm.date)}`)}</div></div><span class="gy-prv"><b>${gyxW(R.bestE1rm.e1rm)} lb</b></span></div>
        ${repsTable}</div>`
          : this._gymXThin({
              title: "First session logged",
              body: "Records start with your second session of this lift.",
            });
    const sides = l.sides?.text
      ? `<p class="gy-xsides">${GY.icon("mdi:arm-flex-outline")}<span>${esc(l.sides.text)} Reps count the weaker side.</span></p>`
      : "";

    // History: every session, newest first; each opens that workout. Drops follow the main sets.
    const hist = [...l.points]
      .reverse()
      .map((p) => {
        const d = new Date(`${p.date}T12:00:00`);
        const drops = (p.drops || [])
          .map(
            (x) =>
              `<span class="gy-sc static gy-xdropc">${GY.icon("mdi:arrow-bottom-right")}${esc(gyxSet(x))}</span>`,
          )
          .join("");
        const spoken = `${p.day}, ${gyxDay(p.date)}: ${p.sets.map(gyxSet).join(", ")}${p.drops?.length ? `, drops ${p.drops.map(gyxSet).join(", ")}` : ""}${p.records.length ? `, ${gyxPlural(p.records.length, "record")}` : ""}. Open the workout`;
        return `<button class="row gy-xrow gy-xhrow" data-act="gym" data-action="x-workout" data-id="${esc(p.workout_id)}" aria-label="${esc(spoken)}"><span class="gy-cal" aria-hidden="true"><small>${esc(d.toLocaleDateString("en-US", { weekday: "short" }))}</small><b>${d.getDate()}</b></span><div class="main"><div class="title">${esc(p.day)} <span class="gy-xhdate">${esc(gyxShort(p.date))}</span>${p.records.length ? `<span class="gy-xtrophy" aria-hidden="true">${GY.icon("mdi:trophy")}</span>` : ""}</div><div class="gy-xhsets">${p.sets.map((x) => `<span class="gy-sc static">${esc(gyxSet(x))}</span>`).join("")}${drops}</div></div>${GYX_CHEV}</button>`;
      })
      .join("");

    const chartCard =
      (bw ? l.points.filter((p) => !(p.best.weight > 0)).length : l.points.length) < 2
        ? this._gymXThin({
            title: "1 session so far",
            body: "The chart starts with your second session of this lift.",
          })
        : `<div class="card gy-card gy-xchartcard">
        ${bw ? "" : `<div class="gy-seg gy-xmetric" role="group" aria-label="Show">`}${(bw ? [] : GYX_METRICS).map(([v, t]) => `<button class="gy-segb${v === metric ? " on" : ""}" data-act="gym" data-action="x-metric" data-v="${v}" aria-pressed="${v === metric}">${t}</button>`).join("")}${bw ? "" : "</div>"}
        ${chart}
        ${this._gymXChips(GYX_LIFT_RANGES, range, "x-lrange", "Range")}
        ${key}
      </div>`;
    // The name is the page's title (its header); the body opens on the icon and the muscles it works.
    return `<div class="gy-xlhead">${bodyIcon(l.main, { size: 48 })}<p class="gy-xmusc">${esc(muscles)}</p></div>
      <div class="gy-xhead"><p class="gy-xheadline">${head}</p>${this._gymXStatusChip(l)}</div>${all}${pace}
      ${beat}
      ${chartCard}
      <div class="eyebrow gy-eb">Records</div>${records}${sides}
      <div class="eyebrow gy-eb">History<span class="count">${gyxPlural(l.sessions, "session")}</span></div><div class="card list gy-card gy-xhist">${hist}</div>
      ${this._gymXStepBar(s, this._gymXSteps(s, model), "lift", (id) => model.liftById[id]?.name || "lift")}`;
  }

  // ---- Taps (data-act="gym", actions "x-…", from panel/gym.js _gymAct) ----------------------------
  _gymXAct(d, el) {
    const x = this._gymX();
    const s = this._sheet;
    const set = (field, v) => {
      if (x[field] === v) return;
      x[field] = v;
      this._haptic("selection");
      this._queueRender(true);
    };
    // A sheet's own field (the chart's metric and range, the muscle page's range): the sheet body
    // redraws in place, no slide.
    const sheetSet = (field, v) => {
      if (!s || s[field] === v) return;
      s[field] = v;
      this._haptic("selection");
      this._queueRender(true);
    };
    switch (d.action) {
      case "x-seg":
        return set("seg", d.v);
      case "x-range":
        return set("range", d.v);
      case "x-area":
        return set("area", d.v);
      case "x-stall":
        return set("stall", !x.stall);
      case "x-rec":
        return set("rec", d.v);
      case "x-reps":
        x.pages = 1;
        return set("reps", !x.reps);
      case "x-more":
        x.pages += 1;
        this._haptic("light");
        return this._queueRender(true);
      case "x-help":
        return this._openSheet({ kind: "gym-x-help", tab: d.v });
      case "x-sort-open":
        return this._openSheet({ kind: "gym-x-sort" });
      case "x-sort":
        if (x.sort !== d.v) {
          x.sort = d.v;
          this._haptic("selection");
        }
        this._closeSheet();
        return this._queueRender(true);
      case "x-clear": {
        x.q = "";
        const f = this.shadowRoot?.querySelector('#content input[name="gym-xq"]');
        if (f) f.value = "";
        this._haptic("selection");
        return this._gymXPatchList();
      }
      case "x-retry":
        this._queueRender(true);
        return this._gymLogRetry();
      case "x-muscle":
        if (!d.m) return undefined;
        return this._gymXOpen({ kind: "gym-x-muscle", id: d.m, from: "muscles" });
      case "x-lift": {
        const model = this._gymModel();
        if (!model || !d.ex) return undefined;
        const list = this._gymXList(d.list, model);
        return this._gymXOpen({
          kind: "gym-x-lift",
          id: d.ex,
          list: list && list.includes(d.ex) ? list : null,
          from: d.list || "lifts",
        });
      }
      case "x-workout": {
        if (!d.id) return undefined;
        if (!this._gymXIsPage(s)) return this._gymOpenPast(d.id);
        return this._gymXOpenWorkout(s, d.id, this._gymModel());
      }
      case "x-back":
        return this._gymXBack();
      // Previous / next: the page shows the next one in place, at its top (the same view, so no
      // slide and no tap guard: the buttons, pinned to the bottom, stay under the finger).
      case "x-step": {
        const model = this._gymModel();
        const ids = s && model ? this._gymXSteps(s, model) : null;
        if (!ids) return undefined;
        const i = ids.indexOf(s.id) + Number(d.d || 0);
        if (i < 0 || i >= ids.length || ids[i] === s.id) return undefined;
        s.id = ids[i];
        if (s.kind === "gym-x-lift") s.metric = null;
        this._haptic("selection");
        this._render();
        const sc = this.shadowRoot?.querySelector("#sheet .sheet");
        if (sc && this._sheet === s) sc.scrollTop = 0;
        return this._queueRender(true);
      }
      case "x-metric":
        return sheetSet("metric", d.v);
      case "x-lrange":
        return sheetSet("range", d.v);
      case "x-mrange":
        return sheetSet("range", d.v);
      default:
        return undefined;
    }
  }

  // ---- Search: only the list follows the typing --------------------------------------------------
  _gymXSearch(t, event) {
    if (event?.type !== "input") return;
    this._gymX().q = t.value;
    this._gymXPatchList();
  }

  // Draws the list again in place, and records the field's and the list's new markup as their
  // sections' drawn state (panel/index.js _patchSections), so a later render finds nothing to
  // replace and the field keeps focus and the keyboard.
  _gymXPatchList() {
    const model = this._gymModel();
    const root = this.shadowRoot;
    if (!model || !root) return;
    const listSec = root.querySelector('#content > [data-sec="gx-list"]');
    const bodySec = root.querySelector('#content > [data-sec="gx-body"]');
    if (!listSec || !bodySec || this._gymX().seg !== "lifts") return void this._queueRender(true);
    const list = `<div class="gy-x gy-xlist">${this._gymXLiftList(model)}</div>`;
    const body = `<div class="gy-x gy-xbody" data-gx-seg="lifts">${this._gymXLiftsTop(model)}</div>`;
    listSec.innerHTML = list;
    if (this._secCache) {
      this._secCache["gx-list"] = list;
      this._secCache["gx-body"] = body;
    }
    bodySec.querySelector(".gy-xclear")?.classList.toggle("on", Boolean(this._gymX().q));
  }

  // ---- The chart drag ----------------------------------------------------------------------------
  // Tap or drag along a lift chart to read one session: the read-out, the cross line and the
  // picked dot follow the finger, in the DOM only (no render), with a selection haptic per new
  // point; the pick is kept per chart (this._gyx.sel) for later draws. A recogniser under the
  // app's gesture rules: it takes the render lock at pointerdown (held), so a
  // render can't replace the chart under the finger; it skips the left 20 px (the edge swipe);
  // a vertical-first move gives the lock back and leaves the page to scroll (the plot has
  // touch-action: pan-y); it ends on its own pointer's pointercancel, and `reset` (pointercancel,
  // a hidden page, the watchdog) puts the pick back where it was. The plot carries data-nodrag and
  // the chart data-noswipe, so neither the tab swipe nor the page's back swipe starts there.
  _gymXWire() {
    const root = this.shadowRoot;
    if (!root || GYX_WIRED.has(root)) return;
    GYX_WIRED.add(root);
    let g = null;
    const KIND = "gym-chart";
    const dotsOf = (plot) => [...plot.querySelectorAll(".gy-dot")];
    // Shows dot i as picked (DOM only); returns whether it changed.
    const show = (plot, i) => {
      const chart = plot.closest(".gy-lc");
      const dots = dotsOf(plot);
      const dot = dots[i];
      if (!chart || !dot || dot.classList.contains("sel")) return false;
      for (const x of dots) x.classList.toggle("sel", x === dot);
      const cross = plot.querySelector(".gy-cross");
      if (cross) cross.style.left = dot.style.left;
      const v = chart.querySelector(".gy-ro-v");
      const dd = chart.querySelector(".gy-ro-d");
      if (v) v.textContent = dot.dataset.v || "";
      if (dd) dd.textContent = dot.dataset.d || "";
      this._gymX().sel.set(chart.dataset.gyChart, i);
      return true;
    };
    const nearest = (plot, clientX) => {
      const box = plot.getBoundingClientRect();
      const x = ((clientX - box.left) / (box.width || 1)) * 100;
      let best = 0;
      let bd = Infinity;
      dotsOf(plot).forEach((d, i) => {
        const dx = Math.abs(parseFloat(d.style.left) - x);
        if (dx < bd) [best, bd] = [i, dx];
      });
      return best;
    };
    const pick = (s, clientX) => {
      if (show(s.plot, nearest(s.plot, clientX))) this._haptic("selection");
    };
    root.addEventListener(
      "pointerdown",
      (event) => {
        // A second finger (not primary), another button, or any press while a drag runs leaves the
        // running drag alone: `g` is only replaced by a new primary press, and a primary press
        // whose old pointer is provably gone has already ended the old drag (_gestureCheckStale,
        // capture phase), whose reset cleared `g`.
        if (event.isPrimary === false || event.button > 0 || g) return;
        const plot = event.target.closest?.(".gy-lc-plot");
        if (!plot || this._gesture) return;
        // The Back edge zone is Back's (nav.js _backEdge), not the chart's.
        if (event.clientX < 20 || this._backEdge(event) || !dotsOf(plot).length) return;
        const was = dotsOf(plot).findIndex((d) => d.classList.contains("sel"));
        const s = (g = {
          plot,
          was,
          pid: event.pointerId,
          drag: new SolDrag(event.clientX, event.clientY, { slop: 6, ratio: 1.2 }),
          live: false,
          x: event.clientX,
        });
        this._gestureStart(KIND, {
          el: plot,
          pid: s.pid,
          held: true,
          reset: () => {
            if (g === s) g = null;
            if (s.plot.isConnected && s.was >= 0) show(s.plot, s.was);
          },
        });
      },
      { passive: true },
    );
    root.addEventListener(
      "pointermove",
      (event) => {
        if (!g || (g.pid != null && event.pointerId != null && event.pointerId !== g.pid)) return;
        const axis = g.drag.move(event.clientX, event.clientY);
        if (!axis) return;
        if (axis !== "x") {
          // Vertical first: a scroll. Give the lock back and leave the pick alone.
          g = null;
          return void this._gestureEnd(KIND);
        }
        if (!g.live) {
          g.live = true;
          this._gestureLive(KIND);
        }
        this._gestureAlive();
        pick(g, event.clientX);
      },
      { passive: true },
    );
    root.addEventListener(
      "pointerup",
      (event) => {
        const s = g;
        if (!s || (s.pid != null && event.pointerId != null && event.pointerId !== s.pid)) return;
        g = null;
        // A tap picks the session under it; a drag has already.
        if (!s.live) pick(s, event.clientX);
        else {
          this._swallowClick = true;
          setTimeout(() => (this._swallowClick = false), 400);
        }
        this._gestureEnd(KIND);
      },
      { passive: true },
    );
    root.addEventListener(
      "pointercancel",
      (event) => {
        const s = g;
        if (!s || (s.pid != null && event.pointerId != null && event.pointerId !== s.pid)) return;
        g = null;
        // Cancelled (the browser took the touch for a scroll, or the system did): as if the
        // finger lifted without acting.
        if (s.live && s.plot.isConnected && s.was >= 0) show(s.plot, s.was);
        this._gestureEnd(KIND);
      },
      { passive: true },
    );
  }
}
