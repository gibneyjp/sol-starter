// Week in review, one answer per page: a
// full page (sheet kind "week-review" with `page`) that walks through one week an area at a time:
// Grades, Habits, Deep work, Gym, Food, then Next week, whose primary action hands
// over to the existing Plan the week sheet (today.js _renderWeekResetSheet, kind "week-reset",
// opened over this page with `prev`, so closing it comes back here).
//
// Opened from a row on Progress's dashboard (insights.js _progressDashRows, _wrDashRow) and, in
// the Plan the week window (Sunday afternoon to Monday noon), from a pill beside Plan the week on
// Plan's Today page (today.js _renderNeeds, _wrPill). Back names where it was opened from on the
// first area and the area before on the others; Back, a right swipe and Escape go one area back
// (page.onBack), then leave. A left swipe on the page goes one area on. The bottom bar (Previous,
// Next) is the same two boxes on every area; on the last one Next is "Plan the week".
//
// Data: only reads the app already sends, never seven `dashboard day=` reads. Own reads
// (weekly_review and month_grades with `day`, deep_work by day) are kept on the page object for
// the visit (one opening) and go out one at a time: the area on screen first, then the others in
// the background. The gym set log is the app's shared copy (_gymLogHeld), asked only when stale by
// its own rules. Each area
// draws its full card at once with reserved space; late data fills it and never moves a control.
// A failed area says so with Try again. The week maths is week-review.js
// (solWeekReview), tested in tests/sol-app/week-review.test.mjs.
//
// This file adds itself to SolAppPanel (mix at the end) and its styles to the shadow root
// (_wrStyle), so panel/index.js and styles.js are unchanged. Taps are data-act="wr" (events.js).

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { solWeekReview } from "../week-review.js";
import { solLifeStats } from "../life-stats.js";
import { STYLES_WEEK_REVIEW } from "../styles-week-review.js";
import { scaleFonts } from "../styles.js";
import { SolDrag, solReduced } from "../motion.js";
import { SolAppPanel, mix } from "./index.js";

const WR = solWeekReview;
// How far back the week stepper goes.
const WR_BACK_WEEKS = 52;
// Where a left swipe for the next area never starts (the shell's page swipe skips the same).
const WR_SWIPE_SKIP =
  ".swipe, input, textarea, select, [contenteditable], [data-hswipe], [data-nodrag], [data-noswipe]";

export class WeekReviewMethods {
  // ---- Opening ----------------------------------------------------------------------------------

  _wrToday() {
    return this._data?.habit_day?.current_day || solAppLogic.localIso();
  }

  // `from`: the name Back shows on the first area ("Progress", "Today").
  _wrOpen(from = "Progress") {
    const today = this._wrToday();
    const s = {
      kind: "week-review",
      from,
      // One week page, always opening on the current week; on a Monday
      // morning a banner offers last week's review.
      week: WR.weekStart(today),
      lastReady: WR.lastWeekReady(today, new Date()),
      i: 0,
      c: {},
      page: { back: from, title: "Week in review", sub: "", action: null, onBack: null, view: "wk" },
    };
    this._openSheet(s);
  }

  // The row on Progress's dashboard (insights.js _progressDashRows).
  _wrDashRow() {
    const today = this._wrToday();
    // The one week row (Progress → Week was merged in): this week's habits against
    // last week's, or the week's range while the review is loading.
    const w = this._week;
    const label = WR.rangeLabel(WR.weekStart(today), today);
    let sub = `${label} · every area, one at a time`;
    const rate = w && !w.error && w.is_current_week ? w.habits_summary?.consistency_rate : null;
    if (rate != null) {
      sub = `${Math.round(rate * 100)}% of habits kept`;
      if (w.previous_summary?.eligible || w.previous_summary?.scheduled) {
        const d = Math.round(rate * 100) - Math.round((w.previous_summary.consistency_rate || 0) * 100);
        sub += ` · ${d >= 0 ? "+" : "−"}${Math.abs(d)} vs last week`;
      }
    }
    if (WR.lastWeekReady(today, new Date())) sub = "Last week's review is ready";
    return `<button class="row pdrow" data-act="wr" data-action="open" data-from="Progress" aria-label="${esc(`Week in review, ${sub}. Open it`)}"><span class="pbadge c-mint" aria-hidden="true"><ha-icon icon="mdi:calendar-week"></ha-icon></span><span class="main"><span class="title">Week in review</span><span class="sub">${esc(sub)}</span></span><ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
  }

  // The pill beside Plan the week (today.js _renderNeeds), in the same window as that pill.
  _wrPill() {
    return `<button class="npill" data-act="wr" data-action="open" data-from="Today" aria-label="Week in review"><span class="np-in c-grape">Week in review</span></button>`;
  }

  // ---- Data -------------------------------------------------------------------------------------

  // What each area reads: own keys ("rv:<monday>", "gm:<month first day>", "dw:<day>") and the
  // app's shared copies ("gym").
  _wrKeys(s, id) {
    const today = this._wrToday();
    if (id === "grades") return WR.gradeMonths(s.week).map((m) => `gm:${m}`);
    if (id === "habits" || id === "next") return [`rv:${s.week}`];
    // One deep_work_range read for both weeks; per-day reads only from an integration
    // without it.
    if (id === "deep")
      return this._dwRangeMissing ? WR.deepDays(s.week, today).map((d) => `dw:${d}`) : [`dr:${s.week}`];
    if (id === "gym") return ["gym"];
    if (id === "food") return [`fw:${s.week}`];
    return [];
  }

  // "loading" | "ready" | "error" | "missing" for one key.
  _wrState(s, k) {
    if (k === "gym") {
      const g = this._gymS;
      if (!g?.data) return g?.missing ? "missing" : g?.error ? "error" : "loading";
      if (!this._gymHasLog()) return "missing";
      const held = this._gymLogHeld();
      return held.log ? "ready" : held.error && !held.loading ? "error" : "loading";
    }
    return s.c[k]?.st || "loading";
  }

  _wrError(s, k) {
    if (k === "gym") return this._gymLogError() || this._gymS?.error || "";
    return s.c[k]?.err || "";
  }

  // One area's state from its keys: any loading wins, then error, then all missing.
  _wrAreaState(s, id) {
    const st = this._wrKeys(s, id).map((k) => this._wrState(s, k));
    if (st.includes("loading")) return "loading";
    if (st.includes("error")) return "error";
    if (st.length && st.every((x) => x === "missing")) return "missing";
    return "ready";
  }

  // One read at a time: the area on screen first, then the others in walking order.
  _wrPump(s) {
    if (s.busy || this._sheet !== s || !this._hass) return;
    const n = WR.AREAS.length;
    const order = [s.i, ...Array.from({ length: n }, (_, i) => i).filter((i) => i !== s.i)];
    for (const i of order) {
      for (const k of this._wrKeys(s, WR.AREAS[i].id)) {
        const p = this._wrFetch(s, k);
        if (!p) continue;
        s.busy = true;
        Promise.resolve(p)
          .catch(() => {})
          .finally(() => {
            s.busy = false;
            if (this._sheet === s) {
              this._queueRender(true);
              this._wrPump(s);
            }
          });
        return;
      }
    }
  }

  // Starts the read behind a key when one is due; answers its promise, or null when nothing is
  // to be read (held, failed, or a shared read already on its way by its own rules).
  _wrFetch(s, k) {
    if (k === "gym") {
      if (this._wrState(s, k) !== "loading") return null;
      if (!this._gymS?.data) {
        this._gymEnsure?.();
        return this._gymS?.loading ? this._gymS.promise : null;
      }
      return this._gymLogEnsure?.() || null;
    }
    if (s.c[k]) return null;
    if (this._wrHeldTake(s, k)) return Promise.resolve();
    const [kind, day] = [k.slice(0, 2), k.slice(3)];
    const entry = (s.c[k] = { st: "loading" });
    const take = (data) => Object.assign(entry, { st: "ready", data });
    if (kind === "dr") {
      const today = this._wrToday();
      const end = WR.deepDays(day, today).pop() || today;
      return this._send({
        type: "sol_habits/deep_work_range",
        start: solAppLogic.addDays(day, -7),
        end,
      }).then(take, (error) => {
        if (this._chatUnknown(error)) {
          // An integration from before the range read: fall back to one read a day.
          this._dwRangeMissing = true;
          delete s.c[k];
        } else Object.assign(entry, { st: "error", err: this._errorMessage(error) });
      });
    }
    const type = {
      rv: "sol_habits/weekly_review",
      gm: "sol_habits/month_grades",
      dw: "sol_habits/deep_work",
      fw: "sol_habits/food_week",
    }[kind];
    return this._send({ type, day }).then(take, (error) => {
      if (this._chatUnknown(error)) Object.assign(entry, { st: "missing" });
      else Object.assign(entry, { st: "error", err: this._errorMessage(error) });
    });
  }

  // A day's deep work or this month's grades the app already holds: taken as the key's answer,
  // with no read. True when taken.
  _wrHeldTake(s, k) {
    const [kind, day] = [k.slice(0, 2), k.slice(3)];
    let held = null;
    if (kind === "dw") {
      const d = day === this._wrToday() ? this._dwDay() : this._dwDays?.[day]?.data;
      if (d && d.day === day) held = d;
    }
    if (kind === "gm" && this._grades?.month_start === day && !this._gradesDay) held = this._grades;
    if (!held) return false;
    s.c[k] = { st: "ready", data: held };
    return true;
  }

  // Try again on one area: its failed own reads are forgotten, its shared ones read now.
  _wrRetry(s) {
    const id = WR.AREAS[s.i].id;
    for (const k of this._wrKeys(s, id)) {
      if (this._wrState(s, k) !== "error") continue;
      if (k === "gym") this._gymLogRetry?.();
      else delete s.c[k];
    }
    this._queueRender(true);
    this._wrPump(s);
  }

  // ---- Drawing ----------------------------------------------------------------------------------

  // Its styles join the shadow root once (and again if the root was rebuilt), with the swipe.
  _wrStyle() {
    const root = this.shadowRoot;
    if (!root) return;
    if (!root.getElementById("wr-style")) {
      const el = document.createElement("style");
      el.id = "wr-style";
      el.textContent = scaleFonts(STYLES_WEEK_REVIEW);
      root.appendChild(el);
    }
    const host = root.querySelector("#sheet");
    if (host && host !== this._wrSwipeHost) {
      this._wrSwipeHost = host;
      this._wrWatchSwipe(host);
    }
  }

  _renderWeekReview() {
    const s = this._sheet;
    this._wrStyle();
    const today = this._wrToday();
    const current = WR.weekStart(today);
    const n = WR.AREAS.length;
    s.i = Math.max(0, Math.min(n - 1, s.i || 0));
    const area = WR.AREAS[s.i];
    const p = s.page;
    p.back = s.i ? WR.AREAS[s.i - 1].name : s.from;
    p.title = "Week in review";
    p.sub = WR.rangeLabel(s.week, today);
    p.action = null;
    p.view = "wk";
    p.onBack = s.i ? () => this._wrStep(s, -1, { fromBack: true }) : null;
    // Numbers already held are taken before the area is drawn: the reads start a moment later
    // (below), and the area would show its loading line for a frame first.
    for (const k of this._wrKeys(s, area.id)) if (!s.c[k] && /^(gm|dw):/.test(k)) this._wrHeldTake(s, k);
    queueMicrotask(() => this._wrPump(s));
    // A new area opens at its top (the view name stays, so the bar under the finger has no guard).
    const at = `${s.week}|${s.i}`;
    if (s.drawn && s.drawn !== at)
      requestAnimationFrame(() => {
        const sc = this.shadowRoot?.querySelector("#sheet .sheet");
        if (sc && this._sheet === s) sc.scrollTop = 0;
      });
    s.drawn = at;

    const isCurrent = s.week >= current;
    const oldest = WR.addDays(current, -7 * WR_BACK_WEEKS);
    const dots = WR.AREAS.map((a, i) => `<i class="${i === s.i ? "on" : i < s.i ? "past" : ""}"></i>`).join(
      "",
    );
    const top = `<div class="wr-top">
      <button class="iconbtn wr-wk" data-act="wr" data-action="week" data-d="-1" aria-label="Earlier week"${s.week <= oldest ? " disabled" : ""}><ha-icon icon="mdi:chevron-left"></ha-icon></button>
      <div class="wr-mid"><div class="wr-wkname">${esc(WR.weekName(s.week, current))}</div><div class="wr-dots" aria-hidden="true">${dots}</div></div>
      <button class="iconbtn wr-wk" data-act="wr" data-action="week" data-d="1" aria-label="Later week"${isCurrent ? " disabled" : ""}><ha-icon icon="mdi:chevron-right"></ha-icon></button>
    </div>`;
    // Monday morning: last week is the one to review; one tap steps back to it.
    const banner =
      s.lastReady && s.week === current
        ? `<button class="row wr-ready" data-act="wr" data-action="week" data-d="-1"><ha-icon icon="mdi:book-open-page-variant-outline" aria-hidden="true"></ha-icon><div class="main"><div class="title">Last week's review is ready</div><div class="sub">${esc(WR.rangeLabel(WR.addDays(current, -7), today))}</div></div><ha-icon class="trail" icon="mdi:chevron-left" aria-hidden="true"></ha-icon></button>`
        : "";
    const card = `<section class="card wr-card" aria-label="${esc(`${area.name}, ${s.i + 1} of ${n}`)}"><div class="strip c-${area.c} wr-strip"><h2>${esc(area.name)}</h2><span class="wr-pos">${s.i + 1} of ${n}</span></div><div class="wr-in">${this._wrArea(s, area, { today, isCurrent })}</div></section>`;
    const last = s.i === n - 1;
    const nextName = last ? "" : WR.AREAS[s.i + 1].id === "next" ? "the week ahead" : WR.AREAS[s.i + 1].name;
    const next = last
      ? `<button class="btn primary wr-next" data-act="wr" data-action="plan"><span>Plan the week</span></button>`
      : `<button class="btn primary wr-next" data-act="wr" data-action="step" data-d="1" aria-label="${esc(`Next: ${nextName}`)}"><span>Next: ${esc(nextName)}</span><ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
    // Back is the header's (it names the area before) and a right swipe; the
    // bar holds only the way on.
    return `<div class="wr-body">${top}${banner}${card}</div><div class="actions wr-bar">${next}</div>`;
  }

  // One area's card body: a big line, one lead sentence and the area's figures, or the loading,
  // failure or "nothing here" line in the same place.
  _wrArea(s, area, { today, isCurrent }) {
    const st = this._wrAreaState(s, area.id);
    // Food on an older Habit API (no food_week): today's protein, as before.
    const foodToday = area.id === "food" && st === "missing";
    if (area.id !== "next" && !foodToday) {
      if (st === "loading")
        return `<div class="wr-big wr-ph" aria-hidden="true"></div><p class="wr-lead" role="status">Loading ${esc(area.name.toLowerCase())}…</p><div class="wr-ph wr-phbody" aria-hidden="true"></div>`;
      if (st === "error") {
        const why =
          this._wrKeys(s, area.id)
            .map((k) => this._wrError(s, k))
            .find(Boolean) || "Something went wrong.";
        return `<p class="wr-lead wr-none">${esc(area.name)} didn't load: ${esc(solAppLogic.sentence(why))}</p><div class="wr-retry"><button class="btn" data-act="wr" data-action="retry">Try again</button></div>`;
      }
      if (st === "missing")
        return this._wrNone(
          area.id === "gym"
            ? "Gym history needs a Sol update, so the week's workouts can't be read."
            : `${area.name} isn't set up on this Sol yet.`,
        );
    }
    const get = (k) => s.c[k]?.data || null;
    const big = (t) => `<div class="wr-big">${esc(t)}</div>`;
    const lead = (t) => `<p class="wr-lead">${esc(t)}</p>`;
    if (area.id === "grades") {
      const g = WR.grades(
        WR.gradeMonths(s.week).map((m) => get(`gm:${m}`)),
        s.week,
        today,
      );
      if (g.none) return this._wrNone(g.none) + this._wrGradeRow(g);
      const heading = g.letter ? `${g.letter} average` : "Grades so far";
      const tiles = g.best
        ? `<div class="wr-tiles two"><div class="wr-tile c-mint"><span>Best day</span><b>${esc(`${g.best.wd} · ${g.best.letter}`)}</b></div><div class="wr-tile c-sun"><span>Weakest day</span><b>${esc(`${g.worst.wd} · ${g.worst.letter}`)}</b></div></div>`
        : "";
      return big(heading) + lead(WR.gradesLead(g)) + this._wrGradeRow(g) + tiles + this._wrMoved(s);
    }
    if (area.id === "habits") {
      const h = WR.habits(get(`rv:${s.week}`));
      if (h.none) return this._wrNone(h.none);
      const bars = h.habits
        .map(
          (x) =>
            `<div class="hbar c-mint" role="listitem"><div>${esc(x.name)}</div><div class="bar"><i style="width:${Math.round(x.rate * 100)}%"></i></div><div class="n">${x.kept} of ${x.eligible}</div></div>`,
        )
        .join("");
      const routines = h.routines
        .map(
          (r) =>
            `<div class="hbar c-sky" role="listitem"><div>${esc(r.name)}</div><div class="bar"><i style="width:${Math.round((r.completed / r.days) * 100)}%"></i></div><div class="n">${r.completed} of ${r.days}</div></div>`,
        )
        .join("");
      return (
        (h.rate != null ? big(`${h.rate}% kept`) : big("Routines")) +
        lead(WR.habitsLead(h)) +
        (bars
          ? `<div class="wr-label">Habits</div><div class="list wr-bars" role="list">${bars}</div>`
          : "") +
        (routines
          ? `<div class="wr-label">Routines, days done</div><div class="list wr-bars" role="list">${routines}</div>`
          : "") +
        this._wrSteps(get(`rv:${s.week}`)) +
        this._wrWake(get(`rv:${s.week}`))
      );
    }
    if (area.id === "deep") {
      const by = {};
      const range = get(`dr:${s.week}`);
      if (range) for (const d of range.days || []) by[d.day] = d;
      else for (const d of WR.deepDays(s.week, today)) if (get(`dw:${d}`)) by[d] = get(`dw:${d}`);
      const d = WR.deep(by, s.week, today);
      if (d.none) return this._wrNone(d.none) + this._wrDeepChart(d);
      // The 8-week trends page opens over this one.
      const more = `<button class="row gopen wr-more" data-act="ls" data-action="open" data-from="Week in review"><ha-icon icon="mdi:chart-bar" aria-hidden="true"></ha-icon><div class="main"><div class="title">Deep work trends</div><div class="sub">8 weeks: hours, quality, start times</div></div><ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
      return big(WR.minutes(d.total)) + lead(WR.deepLead(d)) + this._wrDeepChart(d) + more;
    }
    if (area.id === "gym") {
      const g = WR.gym(this._gymLogHeld().log, s.week);
      if (g.none) return this._wrNone(g.none);
      const rows = g.records
        .map(
          (r) =>
            `<div class="wr-row"><span class="wr-rn">${esc(r.name)}</span><span class="wr-chip c-mint">${esc(r.set)}</span></div>`,
        )
        .join("");
      return (
        big(g.workouts === 1 ? "1 workout" : `${g.workouts} workouts`) +
        lead(WR.gymLead(g)) +
        `<div class="wr-tiles"><div class="wr-tile c-pink"><span>Workouts</span><b>${g.workouts}</b></div><div class="wr-tile c-sky"><span>Sets</span><b>${g.sets}</b></div><div class="wr-tile c-mint"><span>Records</span><b>${g.records.length}</b></div></div>` +
        (rows ? `<div class="wr-label">New records</div><div class="wr-list">${rows}</div>` : "")
      );
    }
    if (area.id === "food" && !foodToday) {
      const f = WR.foodWeek(get(`fw:${s.week}`), isCurrent);
      if (f.none) return this._wrNone(f.none);
      const tiles = f.tiles
        .map((t) => `<div class="wr-tile c-${t.c}"><span>${esc(t.label)}</span><b>${esc(t.value)}</b></div>`)
        .join("");
      const goal = f.goals?.protein || 0;
      const bars = f.per
        .map((d) => {
          const pct = goal && d.logged ? Math.min(100, Math.round((d.protein / goal) * 100)) : 0;
          const n = !d.logged
            ? d.complete
              ? "not logged"
              : ""
            : `${d.protein}${goal ? ` of ${goal}` : ""} g${d.complete ? "" : ", today"}`;
          return `<div class="hbar c-sky${d.logged ? "" : " wr-gap"}" role="listitem"><div>${esc(d.wd)}</div><div class="bar"><i style="width:${pct}%"></i></div><div class="n">${esc(n)}</div></div>`;
        })
        .join("");
      return (
        big(f.big) +
        lead(f.lead) +
        `<div class="wr-tiles wr-wrap">${tiles}</div><div class="wr-label">Protein by day</div><div class="list wr-bars" role="list">${bars}</div><p class="wr-note">${esc(f.note)}</p>`
      );
    }
    if (area.id === "food") {
      const f = WR.food(this._data?.nutrition, isCurrent);
      if (f.none) return this._wrNone(f.none);
      const pct = f.goal ? Math.min(100, Math.round((f.protein / f.goal) * 100)) : 0;
      return (
        big(`${f.protein} g protein`) +
        lead(
          `Today so far${f.goal ? `, of a ${f.goal} g goal` : ""}, from ${f.items === 1 ? "1 food" : `${f.items} foods`} logged.`,
        ) +
        (f.goal
          ? `<div class="hbar c-sky wr-food"><div>Protein today</div><div class="bar"><i style="width:${pct}%"></i></div><div class="n">${f.protein} of ${f.goal} g</div></div>`
          : "") +
        `<p class="wr-note">${esc(f.gap)}</p>`
      );
    }
    // Next week: open tasks from the dashboard and the habit that slipped (this week's review).
    const nx = WR.next(this._data?.tasks, get(`rv:${s.week}`));
    const rows = nx.rows
      .map(
        (r) =>
          `<div class="wr-row"><span class="wr-dot c-${r.kind === "habit" ? "mint" : "sun"}" aria-hidden="true"></span><span class="wr-rn">${esc(r.name)}</span><span class="wr-where">${esc(r.where)}</span></div>`,
      )
      .join("");
    const more = nx.more ? `<p class="wr-note">And ${nx.more} more in Tasks.</p>` : "";
    return (
      big(WR.nextBig(nx)) +
      lead(WR.nextLead(nx)) +
      (rows ? `<div class="wr-label">Carries over</div><div class="wr-list">${rows}</div>` : "") +
      more
    );
  }

  _wrNone(text) {
    return `<p class="wr-lead wr-none">${esc(text)}</p>`;
  }

  // Seven day stamps: the letter, "–" for a day without one, an empty ring for a day to come.
  // What moved the grade, points lost per category a graded day, this week against
  // last (life-stats.js pointsLost), from the month_grades answers the area already read.
  // Each
  // routine's steps, least done first, then Getting up with only measured mornings averaged.
  _wrSteps(review) {
    return WR.routineSteps(review)
      .map(
        (r) =>
          `<div class="wr-label">${esc(r.name)} steps · ${r.completed} done, ${r.partial} partly</div><div class="list wr-bars" role="list">${r.steps.map((st) => `<div class="hbar c-sky" role="listitem"><div>${esc(st.name)}</div><div class="bar"><i style="width:${st.days ? Math.round((st.done / st.days) * 100) : 0}%"></i></div><div class="n">${st.done} of ${st.days}</div></div>`).join("")}</div>`,
      )
      .join("");
  }

  _wrWake(review) {
    const wk = solLifeStats.wakeWeek(review?.wake, review?.current_day);
    if (!wk.rows.length) return "";
    const avg = wk.average ? `avg. ${solAppLogic.formatClock(wk.average)} · ` : "";
    const clock = (iso) =>
      iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "–";
    const colour = {
      on: "var(--sol-good)",
      late: "var(--sol-warn)",
      later: "var(--sol-muted)",
      none: "var(--sol-muted)",
    };
    const rows = wk.rows
      .map((r) => {
        const up =
          r.kind === "later"
            ? ` · checked off ${clock(r.at)}`
            : r.kind === "none"
              ? ""
              : ` · up ${clock(r.at)}`;
        return `<div class="row wr-wake"><div class="main"><div class="title">${esc(new Date(`${r.day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }))}</div><div class="sub">${r.planned ? `Alarm ${esc(solAppLogic.formatClock(r.planned))}` : "No alarm"}${esc(up)}</div></div><div class="trail" style="color:${colour[r.kind]}">${esc(r.label)}</div></div>`;
      })
      .join("");
    return `<div class="wr-label">Getting up · ${esc(avg)}${esc(wk.coverage)}</div><div class="list">${rows}</div><p class="wr-note">On time means up within ${wk.grace} min of the alarm, as the grade counts it. A Get out of bed checked off more than two hours after the alarm is logged later, so it is not a wake time.</p>`;
  }

  _wrMoved(s) {
    const days = WR.gradeMonths(s.week).flatMap((m) => s.c[`gm:${m}`]?.data?.days || []);
    const p = solLifeStats.pointsLost(days, s.week);
    if (p.thin) return "";
    const top = Math.max(10, ...p.rows.map((r) => Math.max(r.lost, r.prev || 0)));
    const rows = p.rows
      .map((r) => {
        const ch =
          r.change == null
            ? ""
            : Math.abs(r.change) < 1
              ? "same as last week"
              : `${Math.abs(r.change)} ${r.change < 0 ? "fewer" : "more"} than last week`;
        const tone = r.change == null || Math.abs(r.change) < 1 ? "" : r.change < 0 ? " good" : " bad";
        return `<div class="hbar c-${r.key === p.top ? "tomato" : "sun"} wr-mv" role="listitem" aria-label="${esc(`${r.label}: ${r.lost} points lost a day${ch ? `, ${ch}` : ""}`)}"><div aria-hidden="true">${esc(r.label)}${ch ? `<small class="${tone}">${esc(ch)}</small>` : ""}</div><div class="bar" aria-hidden="true"><i style="width:${Math.round((r.lost / top) * 100)}%"></i></div><div class="n" aria-hidden="true">${r.lost ? `−${esc(r.lost)}` : "0"}</div></div>`;
      })
      .join("");
    return `<div class="wr-label">What moved the grade</div><div class="list wr-bars" role="list">${rows}</div><p class="wr-note">${esc(solLifeStats.pointsLine(p))} Points lost per graded day: each part's share of the grade times what it missed of 100.</p>`;
  }

  _wrGradeRow(g) {
    return `<div class="wr-days" role="list">${g.days
      .map((d) => {
        const tone = d.letter
          ? { good: "mint", warn: "sun", bad: "tomato" }[solAppLogic.gradeTone(d.letter)]
          : "";
        const word = d.future
          ? "to come"
          : d.rest
            ? "rest day"
            : d.letter
              ? `${d.letter}${d.final ? "" : " so far"}`
              : "no grade";
        const mark = d.future ? "" : d.rest ? "R" : d.letter || "–";
        return `<div class="wr-day" role="listitem" aria-label="${esc(`${d.wd} ${d.n}: ${word}`)}"><span class="wr-dk" aria-hidden="true">${esc(d.wd)}</span><span class="gstamp wr-stamp ${tone ? `c-${tone}` : "none"}${d.future ? " future" : ""}${d.final || !d.letter ? "" : " sofar"}" aria-hidden="true"><span>${esc(mark)}</span></span><span class="wr-dk" aria-hidden="true">${d.n}</span></div>`;
      })
      .join("")}</div>`;
  }

  // Minutes a day as bars, filled when the day reached its target.
  _wrDeepChart(d) {
    return `<div class="wr-chart" role="list">${d.bars
      .map((b) => {
        const h = b.future ? 0 : Math.round((b.minutes / d.top) * 100);
        const wh = b.future ? 0 : Math.round((b.waiting / d.top) * 100);
        const word = b.future
          ? "to come"
          : `${WR.minutes(b.minutes)} counted${b.waiting ? `, ${WR.minutes(b.waiting)} more after a reflection` : ""}${b.reached ? ", target reached" : ""}`;
        return `<div class="wr-col" role="listitem" aria-label="${esc(`${b.wd}: ${word}`)}"><span class="wr-cm" aria-hidden="true">${b.future ? "" : b.minutes}</span><span class="wr-cw" aria-hidden="true"><span class="wr-cb${b.reached ? " hit" : ""}${b.minutes ? "" : " zero"}" style="height:${h}%"></span>${wh ? `<span class="wr-cb wait" style="bottom:${h}%;height:${wh}%"></span>` : ""}</span></div>`;
      })
      .join(
        "",
      )}</div><div class="wr-chartdays" aria-hidden="true">${d.bars.map((b) => `<span class="wr-dk">${esc(b.wd.charAt(0))}</span>`).join("")}</div><p class="wr-note">Counted minutes a day, as the grade counts them. Filled: the day's target reached.${d.waiting ? " Dashed: the other half of a session not reflected on yet." : ""}</p>`;
  }

  // ---- Taps and moves ---------------------------------------------------------------------------

  _wrAct(d, el) {
    const s = this._sheet?.kind === "week-review" ? this._sheet : null;
    if (d.action === "open") return this._wrOpen(d.from || "Progress");
    if (!s) return undefined;
    if (d.action === "step") return this._wrStep(s, Number(d.d) || 0);
    if (d.action === "week") return this._wrWeek(s, Number(d.d) || 0);
    if (d.action === "retry") return this._wrRetry(s);
    if (d.action === "plan") {
      // Plan the week over this page: its Close brings the review back where it was.
      this._haptic("selection");
      return this._openSheet({ kind: "week-reset", prev: s });
    }
    return undefined;
  }

  // One area on or back. `fromBack`: the page's own Back (onBack) re-renders by itself.
  _wrStep(s, dir, { fromBack = false } = {}) {
    const i = s.i + dir;
    if (i < 0 || i >= WR.AREAS.length) return;
    s.i = i;
    this._announce(`${WR.AREAS[i].name}, ${i + 1} of ${WR.AREAS.length}`);
    if (fromBack) return;
    this._haptic("selection");
    this._queueRender(true);
    this._wrPump(s);
  }

  // The week before or after, on the same area.
  _wrWeek(s, dir) {
    const today = this._wrToday();
    const current = WR.weekStart(today);
    const to = WR.addDays(s.week, 7 * dir);
    if (to > current || to < WR.addDays(current, -7 * WR_BACK_WEEKS)) return;
    s.week = to;
    this._announce(`${WR.weekName(to, current)}, ${WR.rangeLabel(to, today)}`);
    this._haptic("selection");
    this._queueRender(true);
    this._wrPump(s);
  }

  // A left swipe on the page: the next area (the shell's page swipe takes the right one, which
  // is Back: the area before). The card follows the finger a little; past a third of the screen
  // or on a flick it commits. Render lock kind "wr-swipe".
  _wrWatchSwipe(host) {
    let g = null;
    const card = () => host.querySelector(".sheet[data-kind='week-review'] .wr-card");
    const home = () => {
      const c = card();
      if (c) c.style.transform = "";
    };
    host.addEventListener(
      "pointerdown",
      (event) => {
        g = null;
        const s = this._sheet;
        if (
          s?.kind !== "week-review" ||
          event.button > 0 ||
          event.isPrimary === false ||
          event.pointerType === "mouse" ||
          this._gesture
        )
          return;
        const sheet = host.querySelector(".sheet[data-kind='week-review']");
        const t = event.target;
        if (!sheet || !sheet.contains(t) || !t.closest?.(".wr-body") || t.closest(WR_SWIPE_SKIP)) return;
        const box = sheet.getBoundingClientRect();
        if (event.clientX < box.left + 24 || event.clientX > box.right - 24) return;
        g = {
          s,
          pid: event.pointerId,
          drag: new SolDrag(event.clientX, event.clientY, { slop: 12, ratio: 1.6 }),
          live: false,
          w: box.width || innerWidth,
        };
      },
      { passive: true },
    );
    host.addEventListener(
      "pointermove",
      (event) => {
        if (!g || (event.pointerId != null && event.pointerId !== g.pid)) return;
        const axis = g.drag.move(event.clientX, event.clientY);
        if (!axis) return;
        if (axis !== "x") return void (g = null);
        if (!g.live) {
          if (g.drag.dx > 0 || this._gesture || this._sheet !== g.s || g.s.i >= WR.AREAS.length - 1)
            return void (g = null);
          g.live = true;
          const mine = g;
          this._gestureStart("wr-swipe", {
            el: card(),
            pid: g.pid,
            reset: () => {
              if (g === mine) g = null;
              home();
            },
          });
        }
        this._gestureAlive();
        const x = Math.min(0, g.drag.tx);
        const c = card();
        if (c && !solReduced()) c.style.transform = `translate3d(${(x * 0.35).toFixed(1)}px, 0, 0)`;
        g.x = x;
      },
      { passive: true },
    );
    const up = (cancel) => (event) => {
      const m = g;
      if (!m || (event?.pointerId != null && event.pointerId !== m.pid)) return;
      g = null;
      if (!m.live) return;
      this._gestureEnd("wr-swipe");
      this._swallowClick = true;
      setTimeout(() => (this._swallowClick = false), 400);
      home();
      const v = m.drag.vx();
      const go =
        !cancel &&
        this._sheet === m.s &&
        (Math.abs(m.x || 0) >= m.w / 3 || (Math.abs(m.x || 0) >= 48 && v <= -0.45));
      if (go) this._wrStep(m.s, 1);
    };
    host.addEventListener("pointerup", up(false), { passive: true });
    host.addEventListener("pointercancel", up(true), { passive: true });
  }
}

mix(SolAppPanel, WeekReviewMethods);
