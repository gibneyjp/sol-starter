// Life analytics: the reads behind the grade comparisons and trends on Progress,
// and the Deep work trends page. The maths is life-stats.js (solLifeStats, tested in
// tests/sol-app/life-stats.test.mjs); this file holds the reads and draws the page.
//
// Months of grades beyond the one on screen are read once per habit day and kept for the visit.
//
// Past months change only through a late correction, so a copy read today is good until the
// habit day rolls over; the current month is always the panel's own `_grades` when it shows the
// current month. Reads go out one at a time and a failed month is not asked again for 10 minutes.
//
// This file adds itself to SolAppPanel (mix at the end).

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { solLifeStats } from "../life-stats.js";
import { STYLES_LIFE } from "../styles-life.js";
import { scaleFonts } from "../styles.js";
import { SolAppPanel, mix } from "./index.js";

const LS_RETRY_MS = 600_000;
// Deep work trends: eight Monday-to-Sunday weeks, the current one included.
const LS_DW_WEEKS = 8;
const LS = solLifeStats;
const lsShort = (iso) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export class LifeMethods {
  _lsToday() {
    return this._data?.habit_day?.current_day || this._grades?.current_day || solAppLogic.localIso();
  }

  // The month keys ("2026-11") from `weeks` weeks back to today, oldest first.
  _lsMonthKeys(weeks) {
    const today = this._lsToday();
    const from = solAppLogic.addDays(today, -7 * weeks);
    const keys = [];
    for (let d = new Date(`${from.slice(0, 7)}-01T12:00:00`); ; d.setMonth(d.getMonth() + 1)) {
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      if (key > today.slice(0, 7)) break;
      keys.push(key);
    }
    return keys;
  }

  // month_grades for `key`, or null while it loads (a read is started) or after a failure.
  _lsMonth(key) {
    const today = this._lsToday();
    if (this._grades?.month_start?.slice(0, 7) === key && this._grades.current_day === today)
      return this._grades;
    if (!this._ls || this._ls.day !== today)
      this._ls = { day: today, months: {}, failed: {}, queue: Promise.resolve() };
    const ls = this._ls;
    if (ls.months[key]) return ls.months[key];
    if (ls.months[key] === undefined && !(ls.failed[key] && Date.now() - ls.failed[key] < LS_RETRY_MS)) {
      ls.months[key] = null;
      ls.queue = ls.queue.then(async () => {
        try {
          const g = await this._send({ type: "sol_habits/month_grades", day: `${key}-01` });
          if (this._ls === ls) ls.months[key] = g;
        } catch (_) {
          if (this._ls === ls) {
            delete ls.months[key];
            ls.failed[key] = Date.now();
          }
        }
        this._queueRender();
      });
    }
    return null;
  }

  // Progress → Grades: each category's last 8 weeks against the user's median week. Rows
  // keep one height loaded or not: a placeholder line until the months are read.
  _lsCatTrends() {
    this._lsStyle();
    const today = this._lsToday();
    const { days, complete } = this._lsGradeDays(8);
    const t = complete ? LS.categoryTrends(days, today) : null;
    const rows = LS.CATS.map((c) => {
      const r = t?.rows.find((x) => x.key === c.key);
      if (!r)
        return `<div class="row ls-tr"><div class="main"><div class="title">${esc(c.label)}</div><div class="sub">${complete ? "Not available" : "Reading 8 weeks…"}</div></div><span class="ls-spark ph" aria-hidden="true"></span></div>`;
      const line = LS.categoryLine(r);
      return `<div class="row ls-tr" role="img" aria-label="${esc(`${c.label}: ${line}. Weekly scores, oldest first: ${r.weeks.map((w) => (w.value == null ? "none" : w.value)).join(", ")}`)}"><div class="main" aria-hidden="true"><div class="title">${esc(c.label)}</div><div class="sub">${esc(line)}</div></div>${this._lsSpark(r)}</div>`;
    });
    const from = t
      ? new Date(`${t.start}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })
      : "";
    // The month so far against the same days of last month, above the categories.
    const m = complete ? LS.monthToDate(days, today) : null;
    const mSub = !complete
      ? "Reading last month…"
      : m
        ? LS.monthToDateLine(m)
        : Number(today.slice(8, 10)) > 1
          ? "Needs 3 graded days in both months so far"
          : "Compares from the 2nd of the month";
    rows.unshift(
      `<div class="row ls-tr ls-mtd"><span class="pbadge c-${m && m.diff >= 2 ? "mint" : m && m.diff <= -2 ? "pink" : "sky"}" aria-hidden="true"><ha-icon icon="mdi:calendar-month-outline"></ha-icon></span><div class="main"><div class="title">Month so far</div><div class="sub">${esc(mSub)}</div></div></div>`,
    );
    return `<div class="strip"><h2>Trends</h2><span class="count">${t ? `8 weeks from ${esc(from)}` : "8 weeks"}</span></div><div class="list">${rows.join("")}</div>${this._lsWeekdays(complete ? days : null, today)}<p class="ls-trnote">Month so far: finished days only. By weekday: the mean score of each weekday, with its graded days (d); a weekday needs 3. Categories: each week's average category score out of 100 (a week needs 2 graded days; this week counts its days so far). The dashed line is your usual: the median of the past weeks, once there are 3.</p>`;
  }

  // By weekday: the mean day score per weekday over the last 8 weeks with the days
  // behind it, then which weekday each category runs highest and lowest. A placeholder of the same
  // height while the months load.
  _lsWeekdays(days, today) {
    const head = `<div class="ls-wdh">By weekday · 8 weeks before today</div>`;
    if (!days) return `${head}<div class="ls-wd ph" aria-hidden="true"></div>`;
    const p = LS.weekdayPattern(days, today);
    if (p.thin) return `${head}<p class="ls-trnote">${esc(p.thin)}</p>`;
    const bars = p.rows
      .map(
        (r) =>
          `<div class="hbar c-grape${r.mean == null ? " none" : ""}" role="listitem" aria-label="${esc(`${r.wd}: ${r.mean == null ? `${r.n} graded days, too few` : `${r.mean} points on average, ${r.n} graded days`}`)}"><div aria-hidden="true">${r.wd.slice(0, 3)}</div><div class="bar" aria-hidden="true"><i style="width:${r.mean ?? 0}%"></i></div><div class="n" aria-hidden="true">${r.mean ?? "–"} <small>${r.n}d</small></div></div>`,
      )
      .join("");
    const lines = [
      LS.weekdayLine("Your grade", p.grade || { thin: true }),
      ...p.cats.map((c) => LS.weekdayLine(c.label, c)),
    ];
    return `${head}<div class="list ls-wd" role="list">${bars}</div><ul class="ls-wdl">${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;
  }

  // An 8-point sparkline, 0-100 on a fixed scale, the median dashed, this week's dot filled.
  _lsSpark(r) {
    const W = 104;
    const H = 36;
    const n = r.weeks.length;
    const x = (i) => 4 + (i * (W - 8)) / (n - 1);
    const y = (v) => H - 3 - ((H - 6) * v) / 100;
    const segs = [];
    let cur = [];
    r.weeks.forEach((w, i) => {
      if (w.value == null) {
        if (cur.length) segs.push(cur);
        cur = [];
      } else cur.push(`${x(i).toFixed(1)},${y(w.value).toFixed(1)}`);
    });
    if (cur.length) segs.push(cur);
    const lines = segs
      .map((pts) => (pts.length > 1 ? `<polyline points="${pts.join(" ")}" />` : ""))
      .join("");
    const dots = r.weeks
      .map((w, i) =>
        w.value == null
          ? ""
          : `<circle cx="${x(i).toFixed(1)}" cy="${y(w.value).toFixed(1)}" r="${w.current ? 3.4 : 2.2}" class="${w.current ? "cur" : ""}" />`,
      )
      .join("");
    const med =
      r.median != null
        ? `<line class="med" x1="2" x2="${W - 2}" y1="${y(r.median).toFixed(1)}" y2="${y(r.median).toFixed(1)}" />`
        : "";
    return `<svg class="ls-spark" viewBox="0 0 ${W} ${H}" aria-hidden="true">${med}${lines}${dots}</svg>`;
  }

  // Every day of the months covering the last `weeks` weeks, and whether all of them are read.
  _lsGradeDays(weeks) {
    const months = this._lsMonthKeys(weeks).map((k) => this._lsMonth(k));
    return { days: months.flatMap((m) => m?.days || []), complete: months.every(Boolean) };
  }
}

// Deep work trends: a full page opened from Progress's dashboard row (and from Week
// in review's Deep work area, over it). Data: one sol_habits/deep_work_range read for eight weeks,
// kept for the habit day and read again each time the page opens (the old copy stays on screen
// meanwhile). Three views on one segmented control, as Gym Explorer: Time, Quality, When; the
// records under them on every view. Taps are data-act="ls" (_lsAct, panel/events.js).
export class LifeDeepMethods {
  _lsStyle() {
    const root = this.shadowRoot;
    if (!root || root.querySelector("style[data-ls]")) return;
    const st = document.createElement("style");
    st.dataset.ls = "1";
    st.textContent = scaleFonts(STYLES_LIFE);
    root.appendChild(st);
  }

  // The span the page reads: the Monday seven weeks before this week's, to today.
  _lsDwSpan() {
    const today = this._lsToday();
    return { start: solAppLogic.addDays(LS.weekStart(today), -7 * (LS_DW_WEEKS - 1)), end: today };
  }

  // { st: "loading" | "ready" | "error" | "missing", data, err }, read when stale or `force`.
  _lsDwRead(force = false) {
    const span = this._lsDwSpan();
    const held = this._lsDw;
    const fresh = held?.end === span.end && held.st !== "error";
    if (held?.busy || (fresh && !force) || held?.st === "missing") return held?.busy || null;
    const next = {
      ...(held?.end === span.end ? held : {}),
      end: span.end,
      st: held?.data && held.end === span.end ? "ready" : "loading",
      err: "",
    };
    this._lsDw = next;
    next.busy = this._send({ type: "sol_habits/deep_work_range", start: span.start, end: span.end })
      .then(
        (data) => Object.assign(next, { st: "ready", data, err: "" }),
        (error) => {
          if (this._chatUnknown(error)) Object.assign(next, { st: "missing" });
          else Object.assign(next, { st: next.data ? "ready" : "error", err: this._errorMessage(error) });
        },
      )
      .finally(() => {
        next.busy = null;
        this._queueRender();
      });
    return next.busy;
  }

  _lsOpenDeep(from = "Progress") {
    this._lsStyle();
    const prev = this._sheet?.kind === "week-review" ? this._sheet : null;
    this._openSheet({
      kind: "life-dw",
      view: "time",
      ...(prev ? { prev } : {}),
      page: { back: prev ? "Week in review" : from, title: "Deep work", view: "trends" },
    });
    this._lsDwRead(true);
  }

  // Progress's dashboard row: this week against the usual week once the read is held.
  _lsDeepRow() {
    const d = this._lsDw?.data ? LS.deepTrends(this._lsDw.data) : null;
    const sub =
      d && !d.thin && d.current
        ? `${LS.hm(d.current.counted)} this week${d.usual != null ? ` · usual ${LS.hm(d.usual)}` : ""}`
        : "8 weeks of hours, quality and start times";
    return `<button class="row pdrow" data-act="ls" data-action="open" aria-label="${esc(`Deep work trends, ${sub}. Open them`)}"><span class="pbadge c-grape" aria-hidden="true"><ha-icon icon="mdi:head-lightbulb-outline"></ha-icon></span><span class="main"><span class="title">Deep work</span><span class="sub">${esc(sub)}</span></span><ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
  }

  _lsAct(d) {
    if (d.action === "open") return this._lsOpenDeep(d.from || "Progress");
    if (d.action === "habits") return this._lsOpenHabits();
    const s = this._sheet?.kind === "life-dw" ? this._sheet : null;
    if (!s) return undefined;
    if (d.action === "view" && ["time", "quality", "when"].includes(d.view) && s.view !== d.view) {
      s.view = d.view;
      this._haptic("selection");
      this._queueRender(true);
    }
    if (d.action === "retry") {
      this._lsDwRead(true);
      this._queueRender(true);
    }
    return undefined;
  }

  _renderLifeDeep() {
    this._lsStyle();
    const s = this._sheet;
    const held = this._lsDw || { st: "loading" };
    const seg = `<div class="gy-seg ls-seg" role="group" aria-label="View">${[
      ["time", "Time"],
      ["quality", "Quality"],
      ["when", "When"],
    ]
      .map(
        ([id, name]) =>
          `<button class="gy-segb${s.view === id ? " on" : ""}" type="button" aria-pressed="${s.view === id}" data-act="ls" data-action="view" data-view="${id}">${name}</button>`,
      )
      .join("")}</div>`;
    if (held.st === "missing")
      return `${seg}<div class="card ls-card"><div class="ls-thin">Deep work trends need a Sol update (the range read), so they can't be drawn yet.</div></div>`;
    if (!held.data) {
      if (held.st === "error")
        return `${seg}<div class="card ls-card"><div class="ls-thin">Deep work history isn't available right now.</div><div class="wr-retry"><button class="btn" data-act="ls" data-action="retry">Try again</button></div></div>`;
      return `${seg}<div class="ls-stats" aria-hidden="true"><div class="ls-stat none"></div><div class="ls-stat none"></div><div class="ls-stat none"></div></div><div class="card ls-card"><div class="ls-ph" role="status" aria-label="Loading deep work"></div></div>`;
    }
    const t = LS.deepTrends(held.data);
    const cur = t.current;
    const stat = (k, v, sub, c) =>
      `<div class="ls-stat ${c}"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span><span class="s">${esc(sub)}</span></div>`;
    const stats = `<div class="ls-stats">${[
      cur
        ? stat(
            "This week",
            LS.hm(cur.counted, true),
            `of ${LS.hm(cur.target, true)} target so far`,
            "c-grape",
          )
        : stat("This week", "–", "nothing yet", "none"),
      t.usual != null
        ? stat("Usual week", LS.hm(t.usual, true), `median of ${t.usualWeeks} full weeks`, "c-sky")
        : stat("Usual week", "–", "needs 2 full weeks", "none"),
      stat(
        `Since ${lsShort(t.start || t.end)}`,
        LS.hm(t.totalCounted, true),
        `on ${t.daysWorked} of ${t.daysTotal} days`,
        t.totalCounted ? "c-mint" : "none",
      ),
    ].join("")}</div>`;
    const stale = held.err ? `<p class="ls-note">Showing the last copy: ${esc(held.err)}</p>` : "";
    let body;
    if (t.thin) body = `<div class="card ls-card"><div class="ls-thin">${esc(t.thin)}</div></div>`;
    else if (s.view === "quality") body = this._lsDeepQuality(t);
    else if (s.view === "when") body = this._lsDeepWhen(t);
    else body = this._lsDeepTime(t);
    return seg + stats + body + this._lsDeepRecords(t) + stale;
  }

  _lsDeepTime(t) {
    // Headroom over the tallest bar or target, so the labels never sit on a target line.
    const top = Math.max(60, ...t.weeks.map((w) => Math.max(w.counted + w.waiting, w.target))) * 1.15;
    const cols = t.weeks
      .map((w) => {
        const h = Math.round((w.counted / top) * 100);
        const wh = Math.round((w.waiting / top) * 100);
        const tg = Math.round((w.target / top) * 100);
        const hit = w.target > 0 && w.counted >= w.target;
        const spoken = `Week of ${lsShort(w.start)}${w.current ? ", so far" : ""}: ${LS.hm(w.counted)} counted of a ${LS.hm(w.target)} target, ${w.onTarget} of ${w.days} days on target${w.waiting ? `, ${LS.hm(w.waiting)} more after reflections` : ""}`;
        return `<div class="ls-col" role="listitem" aria-label="${esc(spoken)}"><span class="ls-cw" aria-hidden="true"><span class="ls-cv" style="bottom:${Math.max(h + wh, tg)}%">${(w.counted / 60).toFixed(1)}</span><span class="ls-cb${hit ? " hit" : w.current ? " cur" : ""}${w.counted ? "" : " zero"}" style="height:${h}%"></span>${wh ? `<span class="ls-cb wait" style="bottom:${h}%;height:${wh}%"></span>` : ""}<span class="ls-tg" style="bottom:${tg}%"></span></span></div>`;
      })
      .join("");
    const days = t.weeks
      .map((w) => `<span>${esc(lsShort(w.start))}<b>${w.onTarget}/${w.days}</b></span>`)
      .join("");
    const cur = t.current;
    let lead = "";
    if (cur && t.usual != null) {
      const diff = cur.counted - t.usual;
      lead =
        cur.days < 7
          ? `${LS.hm(cur.counted)} so far this week (${cur.days} of 7 days); your usual full week is ${LS.hm(t.usual)}.`
          : `${LS.hm(cur.counted)} this week, ${LS.hm(Math.abs(diff))} ${diff >= 0 ? "above" : "below"} your usual ${LS.hm(t.usual)}.`;
    } else if (cur)
      lead = `${LS.hm(cur.counted)} so far this week. A usual week shows once there are two full weeks.`;
    return `<div class="card ls-card"><div class="ls-h">Hours a week</div><p class="ls-lead">${esc(lead)}</p><div class="ls-chart" role="list" aria-label="Counted hours each week">${cols}</div><div class="ls-days" aria-hidden="true">${days}</div><p class="ls-note">Counted hours a week (the number over each bar), as the grade counts them; the dashed line is the week's target (this week: its days so far). Filled: target reached. Under each week: days on target.</p></div>`;
  }

  _lsDeepQuality(t) {
    const ch = LS.deepQualityChange(t);
    const lead = ch
      ? `Focus ${ch.focus} and productivity ${ch.prod} out of 5 in the last 4 weeks (${ch.n} reflection${ch.n === 1 ? "" : "s"}), against ${ch.focusBefore} and ${ch.prodBefore} in the 4 before (${ch.nBefore}).`
      : "A comparison with the 4 weeks before shows once both halves have a reflection.";
    const rows = t.weeks
      .map((w) => {
        const wk = `${lsShort(w.start)}`;
        if (w.focus == null)
          return `<div class="ls-q none" role="listitem" aria-label="${esc(`Week of ${wk}: no reflections`)}"><span class="wk" aria-hidden="true">${esc(wk)}</span><span aria-hidden="true">No reflections</span><span></span><span class="n" aria-hidden="true">${w.sessions ? `0/${w.sessions}` : ""}</span></div>`;
        const bar = (v, c) =>
          `<span class="qb c-${c}"><i style="--w:${Math.round((v / 5) * 100)}%"></i><span>${v.toFixed(1)}</span></span>`;
        return `<div class="ls-q" role="listitem" aria-label="${esc(`Week of ${wk}: focus ${w.focus}, productivity ${w.prod} out of 5, intention met ${w.met}%, ${w.reflected} of ${w.sessions} sessions reflected`)}"><span class="wk" aria-hidden="true">${esc(wk)}</span>${bar(w.focus, "sky")}${bar(w.prod, "mint")}<span class="n" aria-hidden="true">${w.reflected}/${w.sessions}</span></div>`;
      })
      .join("");
    const met = t.weeks.filter((w) => w.met != null);
    // The same intention credit as the grade (the API's intention_credit); an older API
    // without it keeps the earlier rule, and the line says which one it shows.
    const rule =
      t.metRule === "old"
        ? "yes counts 1, partly a half"
        : "the same credit as the grade: yes 100%, partly 70%, no 30%, and for a checklist 30% plus 70% of the share ticked";
    const metLine = met.length
      ? ` Intention met (${rule}): ${met[met.length - 1].met}% in the week of ${lsShort(met[met.length - 1].start)}.`
      : "";
    return `<div class="card ls-card"><div class="ls-h">Session quality</div><p class="ls-lead">${esc(lead)}</p><div class="ls-q head" aria-hidden="true"><span>Week</span><span>Focus</span><span>Productivity</span><span class="n">Refl.</span></div><div role="list">${rows}</div><p class="ls-note">Your own ratings after each session, out of 5, weighted by its minutes. Refl.: sessions reflected on of sessions that count (${t.reflectedShare}% over 8 weeks).${esc(metLine)}</p></div>`;
  }

  _lsDeepWhen(t) {
    const used = t.bins.filter((b) => b.n);
    const first = used.length ? used[0].from : 8;
    const last = used.length ? used[used.length - 1].from : 20;
    const slots = t.bins.filter((b) => b.from >= first && b.from <= last);
    const max = Math.max(1, ...slots.map((b) => b.n));
    const clock = (h) => solAppLogic.formatClock(`${h % 24}:00`).replace(":00", "");
    const rows = slots
      .map(
        (b) =>
          `<div class="hbar c-grape" role="listitem" aria-label="${esc(`${clock(b.from)} to ${clock(b.from + 2)}: ${b.n} session${b.n === 1 ? "" : "s"}`)}"><div aria-hidden="true">${esc(`${clock(b.from)}–${clock(b.from + 2)}`)}</div><div class="bar" aria-hidden="true"><i style="width:${Math.round((b.n / max) * 100)}%"></i></div><div class="n" aria-hidden="true">${b.n}</div></div>`,
      )
      .join("");
    const p = t.peak;
    const lead = p
      ? `Most sessions start between ${clock(p.from)} and ${clock(p.from + 2)}: ${p.n} of ${t.sessions} in 8 weeks. A typical session runs ${LS.hm(t.medianSession)}.`
      : "";
    return `<div class="card ls-card"><div class="ls-h">When you start</div><p class="ls-lead">${esc(lead)}</p><div class="list" role="list">${rows}</div><p class="ls-note">Sessions of 15 minutes or more by the hour they started, over the last 8 weeks. A typical session is the middle one by length.</p></div>`;
  }

  _lsDeepRecords(t) {
    const rows = [];
    if (t.longest)
      rows.push([
        "mdi:timer-sand",
        "Longest session, 8 weeks",
        `${LS.hm(t.longest.minutes)} on ${lsShort(t.longest.day)}${t.longest.intention ? ` · ${t.longest.intention}` : ""}`,
      ]);
    if (t.best)
      rows.push([
        "mdi:trophy-outline",
        "Best week, 8 weeks",
        `${LS.hm(t.best.counted)} counted, week of ${lsShort(t.best.start)}${t.best.current ? " (this week)" : ""}`,
      ]);
    if (!rows.length) return "";
    return `<div class="card list ls-records">${rows.map(([icon, k, v], i) => `<div class="row"><span class="pbadge c-${["sun", "mint"][i]}" aria-hidden="true"><ha-icon icon="${icon}"></ha-icon></span><div class="main"><div class="sub">${esc(k)}</div><div class="title">${esc(v)}</div></div></div>`).join("")}</div>`;
  }
}

// Habits, 8 weeks: a page from Progress's dashboard with one strip per active habit
// (8 Monday weeks as a 7-by-8 grid, GitHub style), its kept share and its current and best
// streak. Data: each habit's habit_history (the streak loader's read, panel/habits.js _history),
// one at a time, kept for the habit day. Rows keep their height while their read is out.
export class LifeHabitMethods {
  _lsHabits() {
    return this._habitLibrary().filter((h) => h && h.id && h.active !== false && !h.archived);
  }

  _lsHabRead() {
    const today = this._lsToday();
    if (!this._lsHab || this._lsHab.day !== today)
      this._lsHab = { day: today, by: {}, failed: {}, busy: false };
    const st = this._lsHab;
    if (st.busy) return;
    const next = this._lsHabits().find((h) => !(h.id in st.by) && !st.failed[h.id]);
    if (!next) return;
    st.busy = true;
    this._history(next.id, today)
      .then(
        (hist) => {
          if (this._lsHab === st) st.by[next.id] = hist?.occurrences || [];
        },
        () => {
          if (this._lsHab === st) st.failed[next.id] = true;
        },
      )
      .finally(() => {
        st.busy = false;
        this._queueRender();
        if (this._sheet?.kind === "life-hab") this._lsHabRead();
      });
  }

  _lsOpenHabits() {
    this._lsStyle();
    if (this._lsHab?.failed) this._lsHab.failed = {};
    this._openSheet({ kind: "life-hab", page: { back: "Progress", title: "Habits", view: "weeks" } });
    this._lsHabRead();
  }

  _lsHabRow() {
    const n = this._lsHabits().length;
    const sub = n
      ? `${n} habit${n === 1 ? "" : "s"} · 8 weeks each, with streaks`
      : "8 weeks of each habit, with streaks";
    return `<button class="row pdrow" data-act="ls" data-action="habits" aria-label="${esc(`Habits, ${sub}. Open them`)}"><span class="pbadge c-mint" aria-hidden="true"><ha-icon icon="mdi:check-all"></ha-icon></span><span class="main"><span class="title">Habits</span><span class="sub">${esc(sub)}</span></span><ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
  }

  _renderLifeHabits() {
    this._lsStyle();
    queueMicrotask(() => this._lsHabRead());
    const today = this._lsToday();
    const st = this._lsHab || { by: {}, failed: {} };
    const habits = this._lsHabits();
    if (!habits.length)
      return `<div class="card ls-card"><div class="ls-thin">No active habits yet.</div></div>`;
    const read = habits.map((h) => ({ id: h.id, name: h.name, occ: st.by[h.id], failed: st.failed[h.id] }));
    const done = read.filter((x) => x.occ);
    const list = LS.habitOrder(done.map((x) => ({ ...x, strip: LS.habitStrip(x.occ, today) })));
    const waiting = read.filter((x) => !x.occ);
    const first = LS.weekStart(today);
    const from = lsShort(solAppLogic.addDays(first, -7 * 7));
    const rows = list.map(({ name, strip: x }) => {
      const grid = x.cells.map((c) => `<i class="hs-${c.c}"></i>`).join("");
      const kept = x.rate == null ? "Nothing due in 8 weeks" : `${x.rate}% kept (${x.kept} of ${x.due})`;
      const streak = `${x.current} day streak · best ${x.best}${x.since ? ` since ${lsShort(x.since)}` : ""}`;
      const spoken = `${name}: ${kept}. ${streak}. Weeks oldest first: ${x.weeks.map((w) => (w.due ? `${w.kept} of ${w.due}` : "none due")).join(", ")}`;
      return `<div class="row ls-hab" role="listitem" aria-label="${esc(spoken)}"><div class="main" aria-hidden="true"><div class="title">${esc(name)}</div><div class="sub">${esc(kept)}</div><div class="sub">${esc(streak)}</div></div><div class="ls-hgrid" aria-hidden="true">${grid}</div></div>`;
    });
    for (const x of waiting)
      rows.push(
        `<div class="row ls-hab"><div class="main"><div class="title">${esc(x.name)}</div><div class="sub">${x.failed ? "History didn't load" : "Reading its history…"}</div><div class="sub">&nbsp;</div></div><div class="ls-hgrid ph" aria-hidden="true"></div></div>`,
      );
    const key = [
      ["done", "done"],
      ["min", "minimum"],
      ["missed", "missed"],
      ["skip", "skipped"],
      ["off", "not due"],
    ]
      .map(([c, t]) => `<span><i class="hs-${c}"></i>${t}</span>`)
      .join("");
    return `<p class="ls-lead">Each habit from ${esc(from)} to today, a column a week (Monday at the top). Least kept first.</p><div class="ls-key" aria-hidden="true">${key}</div><div class="card list" role="list">${rows.join("")}</div><p class="ls-note">Kept counts done and minimum versions of the days it was due; skips are left out, as in the grade. A streak counts days it was due in a row; a skip neither breaks nor adds. Best is over the history read (about 120 due days).</p>`;
  }
}

mix(SolAppPanel, LifeMethods);
mix(SolAppPanel, LifeHabitMethods);
mix(SolAppPanel, LifeDeepMethods);
