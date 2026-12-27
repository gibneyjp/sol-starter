// Plan (dashboard condensed; Today card and Today page): the page
// router for Plan's dashboard and sub-pages, and the dashboard itself.
// Plan opens on the dashboard (no sub-tab selected). The Plan sub-bar above the main tab bar
// (panel/nav.js _syncBars) picks Routines, Habits, Tasks or Gym; tapping the selected one again,
// or Plan again, comes back to the dashboard. The pages' bodies are in panel/habits.js
// (Routines, Habits, wake), panel/tasks.js (Tasks) and panel/gym.js (Gym). The Today page (the
// old Today tab, panel/today.js _renderToday) and the wake page are reached from the dashboard and
// have a back button instead of a sub-tab.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { PLAN_PAGES, TABS, esc } from "../constants.js";
import { solAppLogic } from "../logic.js";

export class PlanMethods {
  // The Plan tab: the page in this._planView ("dash", a PLAN_PAGES id, "today" or "wake").
  _renderPlan() {
    const view = this._planView || "dash";
    // The Today page: the Today screen as the Today tab drew it. Its own header carries
    // "‹ Plan" (panel/today.js), so nothing is added above it.
    if (view === "today") return this._renderToday();
    const page = PLAN_PAGES.find((p) => p.id === view);
    const today = this._data?.habit_day?.current_day;
    const shownDay = today ? new Date(`${today}T12:00:00`) : null;
    const eyebrow = shownDay
      ? shownDay.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })
      : "";
    // "Wake", not "Wake schedule", so the page title stays on one line.
    const title = view === "wake" ? "Wake" : page?.label || "Plan";
    // Every page's Back, and the one action of Routines, Habits and Tasks, are the shell's header
    // row (panel/nav.js _tabNav, through _planTitle's _topbar; _planPageHead below).
    const html = this._planTitle(
      eyebrow,
      shownDay ? shownDay.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "",
      title,
    );
    const status = this._statusBanner();
    if (status) return html + this._sec("status") + status;
    if (view === "wake") return `${html}${this._sec("plan-wake")}${this._renderWake()}`;
    if (view === "gym") return html + this._renderGym();
    if (view === "dash") return html + this._renderPlanDash();
    const src = this._habitSource();
    const waiting = Boolean(this._viewDay && !this._pastData);
    const day = this._viewDay || today;
    const counts = solAppLogic.planCounts({
      routines: waiting ? [] : src?.routines,
      today: waiting ? [] : src?.today,
      tasks: this._data.tasks,
      rest: this._isRest(day),
    });
    if (view === "routines") return html + this._renderPlanRoutines(src, counts, waiting);
    if (view === "habits") return html + this._renderPlanHabits(src, counts, waiting);
    return html + this._renderTasksBody(counts);
  }

  // Moves to a Plan page from inside Plan (a sub-tab, the dashboard's cards, Wake schedule, the
  // wake page's back button): the page slides in from the side it lies on (sub-bar order; the
  // wake page is deeper) and lands where it was left (scroll memory, panel/nav.js). From another
  // tab this is a tab change (_setTab). The dashboard always shows today, so it leaves a past day.
  // `focus`: a move from inside the page content (a dashboard card's header, the wake page's back
  // button) puts focus on the new page's title once it is drawn (_render).
  _planGo(id, { top = null, focus = false } = {}) {
    const to = solAppLogic.subView("plan", id, this._tvOn());
    if (!to) return;
    if (this._tab !== "plan") return this._setTab("plan", to);
    const from = this._planView || "dash";
    if (to === from) return;
    if (to === "wake") this._wakeFrom = from;
    // The dashboard and the Today page always show today (the Today page too).
    if ((to === "dash" || to === "today") && this._viewDay) {
      this._viewDay = null;
      this._pastData = null;
      this._pastError = null;
    }
    this._resetTouchState();
    this._planView = to;
    // Up next's last list belongs to the Today page's visit (as _setTab does for a tab change).
    this._lastUpNext = null;
    // A new Plan page is a new visit: Habits works out its order again.
    this._lateReset?.();
    // The Today page was a tab of its own: going into or out of it starts a new visit of
    // the critical banner's place and the bell, as a tab change does (index.js _setTab).
    if (to === "today" || from === "today") {
      this._attnVisit = null;
      this._bellVisit = null;
    }
    if (focus) this._focusTitle = true;
    this._tabEnter = true;
    this._enterDir = solAppLogic.planPageDir(from, to);
    this._enterFar = false;
    this._restoreScroll = { key: solAppLogic.scrollKey("plan", to), top };
    this._queueRender(true);
  }

  // The one header action of a Plan page (nav.js _tabPage calls this with the view): New on
  // Routines and Habits, Add on Tasks, at the right of the Back row; the same on every state of
  // the page. Today, Wake and Gym have none.
  _planPageHead(view) {
    const a = {
      routines: { act: "routine-edit", aria: "New routine", label: "New" },
      habits: { act: "habit-edit", aria: "New habit", label: "New" },
      tasks: { act: "task-compose", aria: "Add a task", label: "Add" },
    }[view];
    return a ? { action: { ...a, icon: "mdi:plus" } } : null;
  }

  // Where Back on a page opened from here leads, as a word ("Habits", "Today", "Plan"): the
  // Plan page on screen, or the tab's name elsewhere.
  _planBackLabel() {
    if (this._tab !== "plan") return TABS.find((t) => t.id === this._tab)?.label || "Back";
    const v = this._planView || "dash";
    if (v === "dash") return "Plan";
    if (v === "today") return "Today";
    if (v === "wake") return "Wake";
    return PLAN_PAGES.find((p) => p.id === v)?.label || "Plan";
  }

  // A sub-tab: opens that page, or back to the dashboard when it is already open.
  _planSubTap(id, opts = {}) {
    if (this._tab === "plan" && this._planView === id) return this._planGo("dash", opts);
    return this._planGo(id, opts);
  }

  // The wake page back to where it was opened from (its back button, a right swipe); the Today
  // page back to the dashboard the same way.
  _leaveWake(opts = {}) {
    if (this._tab !== "plan" || (this._planView !== "wake" && this._planView !== "today")) return false;
    this._planGo(this._planView === "today" ? "dash" : this._wakeFrom || "dash", opts);
    return true;
  }

  // ---- The dashboard (condensed to one phone screen): the Today card (the old Today
  // tab in brief, panel/today.js _todayCard), then a 2 x 2 grid of sticker tiles (Routines,
  // Habits, Tasks, Gym), each opening its page; then Wake and, when something needs you, the Sol
  // chat, side by side. Always today's data. The next thing to do and deep work are
  // on the Today card (its Do next sends the hero's commands).
  _renderPlanDash() {
    const raw = this._data || {};
    // Routines as Routines draws them, with step taps still on their way (rows.js _routineShown),
    // so the tile never counts "2 of 5" while later ticks are queued.
    const d = raw.routines?.length
      ? { ...raw, routines: raw.routines.map((r) => this._routineShown(r)) }
      : raw;
    const rest = this._isRest(d.habit_day?.current_day);
    let card = "";
    try {
      card = this._todayCard();
      // The day's last item finished from the card's Do next celebrates here, where the tap was
      // (panel/today.js _celebrateDay), and not again when the Today page opens.
      if (card) this._celebrateDay("card");
    } catch (error) {
      console.error("Sol app: Today card failed", error);
    }
    return (
      this._sec("plan-dash-today") +
      card +
      this._sec("plan-dash-tiles") +
      this._planDashTiles(d, rest) +
      this._sec("plan-dash-more") +
      this._planDashMore()
    );
  }

  // The four tiles, in the Progress glance's sticker style (panel/insights.js _glanceTile).
  _planDashTiles(d, rest) {
    const r = solAppLogic.planDashRoutines(d.routines);
    const c = solAppLogic.planHabitTile(d.today);
    const problem = solAppLogic.tasksProblem(d.tasks);
    const t = problem ? null : this._planDashTaskCounts(d.tasks);
    const gym = this._gymGlanceLine();
    const open = (id) => `data-act="plan-sub" data-plan="${id}"`;
    const tiles = [
      {
        attrs: open("routines"),
        k: "Routines",
        c: "sky",
        v: r.total ? `${r.done}/${r.total}` : "–",
        s: !r.total ? "none today" : r.next ? r.next.name : "all done",
        bar: r.total ? r.done / r.total : null,
        spoken: r.total
          ? `Routines, ${r.done} of ${r.total} done${r.next ? `, next ${r.next.name}` : ""}`
          : "Routines, none today",
      },
      {
        attrs: open("habits"),
        k: "Habits",
        c: "mint",
        v: c.total ? `${c.done}/${c.total}` : "–",
        s: !c.scheduled
          ? "none today"
          : rest
            ? "rest day"
            : c.left
              ? `${c.left} left`
              : c.skipped
                ? `all done · ${c.skipped} skipped`
                : !c.total
                  ? "skipped"
                  : "all done",
        bar: c.total ? c.done / c.total : null,
        spoken: !c.scheduled
          ? "Habits, none today"
          : rest
            ? "Habits, rest day"
            : `Habits, ${c.done} of ${c.total} done${c.skipped ? `, ${c.skipped} skipped` : ""}`,
      },
      {
        attrs: open("tasks"),
        k: "Tasks",
        c: "sun",
        v: t ? String(t.open) : "–",
        s: !t
          ? problem
          : t.overdue
            ? `${t.overdue} overdue`
            : t.today
              ? `${t.today} due today`
              : t.open
                ? "none due today"
                : "none open",
        spoken: !t
          ? `Tasks, ${problem}`
          : `Tasks, ${t.open} open${t.overdue ? `, ${t.overdue} overdue` : ""}${t.today ? `, ${t.today} due today` : ""}`,
        over: Boolean(t?.overdue),
      },
      // A big number like its siblings: workouts in the last 7 Sol days ("5", "last 7 days · Push next"),
      // or the sets of the workout in progress ("3", "sets · in progress").
      gym.value != null
        ? { attrs: open("gym"), k: "Gym", c: "pink", v: gym.value, s: gym.sub, spoken: `Gym, ${gym.text}` }
        : {
            attrs: open("gym"),
            k: "Gym",
            c: "pink",
            icon: "mdi:dumbbell",
            s: gym.text,
            html: gym.html,
            spoken: `Gym, ${gym.text}`,
          },
    ];
    // Without the tiles of pages travel mode hides (Routines).
    const shown = tiles.filter((x) => !solAppLogic.travelHides("plan", x.k.toLowerCase(), this._tvOn()));
    return `<div class="glance dtiles" style="--cols:2">${shown.map((x) => this._glanceTile({ ...x, spoken: `${x.spoken}. Open ${x.k}` })).join("")}</div>`;
  }

  // logic.js planDashTasks counts Overdue and Today after Focus took its tasks out of them, so a
  // starred task due today read "none due today". Open Focus tasks are counted
  // by their own due date here.
  _planDashTaskCounts(tasks) {
    const t = solAppLogic.planDashTasks(tasks);
    if (!t) return t;
    const today = tasks?.today || this._data?.habit_day?.current_day || solAppLogic.localIso();
    const focus = (solAppLogic.planTaskGroups(tasks).find((g) => g.key === "focus")?.list || []).filter(
      (x) => !x.done && x.due_date,
    );
    return {
      ...t,
      overdue: t.overdue + focus.filter((x) => x.due_date < today).length,
      today: t.today + focus.filter((x) => x.due_date === today).length,
    };
  }

  // Gym for a dashboard (this tile and Progress's Gym row): panel/gym.js _gymGlance() answers
  // { text, value?, sub? }; a failure there never breaks the dashboard. { text, html, value, sub }.
  _gymGlanceLine() {
    let g = {};
    try {
      g = this._gymGlance() || {};
    } catch (error) {
      console.error("Sol app: gym glance failed", error);
    }
    const text = String(g.text || "").trim() || "Log a workout";
    return { text, html: esc(text), value: g.value ?? null, sub: g.sub || text };
  }

  // Wake schedule (the next alarm) and, when something needs you, the Sol chat: two small
  // stickers side by side (one full width when it is alone).
  _planDashMore() {
    const needs = this._inboxNeedsYou();
    const chip = (attrs, icon, title, sub) =>
      `<button class="dmini" ${attrs}><ha-icon icon="${icon}" aria-hidden="true"></ha-icon><span class="main"><span class="title">${title}</span><span class="sub">${sub}</span></span></button>`;
    // Travel mode has no wake page; its own quiet marker takes the place, so it is plain why
    // screens are missing.
    const out = [
      this._tvOn()
        ? chip('data-act="travel"', "mdi:airplane", "Travel mode", esc(this._tvSinceText()))
        : chip('data-act="plan-sub" data-plan="wake"', "mdi:alarm", "Wake", esc(this._planWakeLine())),
    ];
    if (needs)
      out.push(
        chip(
          'data-act="inbox"',
          "mdi:message-text-outline",
          "Sol chat",
          `${needs} need${needs === 1 ? "s" : ""} you`,
        ),
      );
    return `<div class="dminis">${out.join("")}</div>`;
  }

  // "Tomorrow 7 AM" (":00" dropped, as Today's wake line does, so the small sticker doesn't wrap
  // mid-time; "7:30 AM" keeps its minutes) for the dashboard's Wake row, or a plain description.
  _planWakeLine() {
    const now = new Date();
    const today = solAppLogic.localIso(now);
    const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const next =
      (this._data?.wake?.upcoming || []).find(
        (w) =>
          w.wake_time && (w.wake_date > today || (w.wake_date === today && w.wake_time.slice(0, 5) > clock)),
      ) || null;
    if (!next) return "Next mornings, usual times, wake light";
    return `${solAppLogic.relativeDay(next.wake_date, today)} ${solAppLogic.formatClock(next.wake_time).replace(":00", "")}`;
  }
}
