// Rows shared by several tabs: habits, routines and tasks.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { CLOSED_STATUSES, esc, num, pct } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { solMs } from "../motion.js";
import { solMascot } from "../art.js";

// A filled check whose tick draws itself (styles: .check.drawn).
const CHECK_DRAWN = `<span class="check on drawn"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4L18.5 8" pathLength="1"/></svg></span>`;

// A row's meta line: each part in its own span; styles.js (.metaline) draws the dots between
// them so that no line of a wrapped meta ever starts or ends with a lone dot.
const metaLine = (parts) =>
  parts.length
    ? `<div class="sub metaline"><span class="meta">${parts.map((part) => `<span class="mp">${part}</span>`).join("")}</span></div>`
    : "";

// The colour layer under a swipe row: Done (right) and the left action, each an icon and a word.
const swipeBg = (left, leftIcon) =>
  `<div class="sw-bg" aria-hidden="true"><span class="l"><ha-icon icon="mdi:check-bold"></ha-icon>Done</span><span class="r">${left}<ha-icon icon="${leftIcon}"></ha-icon></span></div>`;

export class RowsMethods {
  // A row swiped to complete (events.js adds it to this._swipedOut when the finger lets go) stays off to
  // the right instead of jumping back to x = 0:
  //   "swiped fresh"  the first moment: carried from where the finger let go (--from) to 105%
  //   "swiped"        still in flight (completing), or the leaving ghost on Today: parked at 105%
  //   "back"          the row is back (Plan keeps done habits; or the command failed): it springs
  //                   in from the right once, then the entry is dropped
  // Returns { cls, style } or null. Tied to the _completing lifetime (8 s cap).
  // A real completion ("No open tasks. Nice.", every habit done, nothing left on Today): the small
  // mascot beside a tilted mint bubble. Neutral empties (no events, no food yet) keep the
  // plain dashed .card.empty, so this stays special.
  _doneSticker(text) {
    return `<div class="donesticker" role="status">${solMascot(this.hasAttribute("dark"), "small")}<span class="bubble c-mint sticker">${esc(text)}</span></div>`;
  }

  // Each swiped row has its own entry (this._swipedOut is a Map keyed "habit:<occ>" / "task:<id>"),
  // so a second swipe while the first row's command is still out never brings the first back.
  _swipeState(key, completing, leaving = false) {
    const map = this._swipedOut;
    const s = map?.get(key);
    if (!s) return null;
    const t = Date.now();
    if (t - s.at > 8_000 || (!leaving && s.leftAt)) {
      map.delete(key);
      return null;
    }
    if (leaving) {
      s.leftAt ||= t;
      return { cls: "swiped", style: "" };
    }
    if (completing && !s.backAt) {
      const fresh = t - s.at < solMs(400);
      // The markup stays identical while fresh, so a redraw meanwhile doesn't restart the move.
      return fresh
        ? { cls: "swiped fresh", style: `--from:${s.from}px;--sw-ms:${s.ms}ms` }
        : { cls: "swiped", style: "" };
    }
    s.backAt ||= t;
    if (t - s.backAt < solMs(420)) {
      if (!s.backTimer) {
        s.backTimer = setTimeout(() => {
          if (map.get(key) === s) map.delete(key);
          this._queueRender();
        }, solMs(440));
      }
      return { cls: "back", style: "" };
    }
    map.delete(key);
    return null;
  }

  _habitRow(item, opts = {}) {
    const h = item.habit;
    const o = item.occurrence;
    if (!o) return "";
    const busy = this._busy.has(`habit:${o.id}`);
    // Just checked off: the check draws while the request runs (see _markCompleting).
    const completing = !CLOSED_STATUSES.has(o.status) && this._isCompleting(`habit:${o.id}`);
    const status = o.status;
    const checkClass =
      status === "completed"
        ? "on"
        : status === "minimum_completed"
          ? "min"
          : status === "skipped"
            ? "skip"
            : "";
    const icon =
      status === "completed" || status === "minimum_completed" ? `<ha-icon icon="mdi:check"></ha-icon>` : "";
    const closed = CLOSED_STATUSES.has(status);
    const sub = [];
    if (h.preferred_time) {
      const clock = esc(solAppLogic.formatClock(h.preferred_time));
      const timing = !closed && opts.timing ? solAppLogic.habitTiming(h) : null;
      // Plan → Habits (opts.min) also draws the clock and the cue as two parts, shown instead at
      // large text, so beside Min the sticker drops to its own line whole rather than breaking
      // inside itself (styles-plan.js).
      const word = timing === "overdue" || timing === "now" ? timing : null;
      if (word)
        sub.push(`<span class="when ${word}${opts.min ? " cue-whole" : ""}">${clock} · ${word}</span>`);
      else sub.push(clock);
      if (word && opts.min)
        sub.push(
          `<span class="cue-clock">${clock}</span>`,
          `<span class="when ${word} cue-split">${word}</span>`,
        );
    }
    if (h.target_value && h.habit_type !== "boolean")
      sub.push(esc(`${num(h.target_value)} ${h.target_unit || ""}`.trim()));
    if (status === "minimum_completed") sub.push("minimum");
    if (status === "skipped") sub.push("skipped");
    if (status === "missed") sub.push("missed, still counts");
    // Streaks (Streaks, Fabulous): a quiet count, and in the evening a nudge to keep a long one.
    const streak = this._streakFor(item);
    if (!closed && !streak && o?.status !== "missed" && this._missedOnce(item))
      sub.push(`<span class="when">missed last time · today gets it going again</span>`);
    else if (
      streak != null &&
      !closed &&
      streak >= 3 &&
      (new Date().getHours() >= 18 || new Date().getHours() < 4)
    )
      sub.push(`<span class="when now">keep your ${streak}-day streak</span>`);
    else if (streak != null && streak >= 2)
      sub.push(
        `<span class="streak"><ha-icon icon="mdi:fire" aria-hidden="true"></ha-icon>${streak}<span class="sr"> day streak</span></span>`,
      );
    // The service flags habits that slipped recently; nudge toward the smallest version.
    if (!closed && item.recovery_suggested && h.allow_minimum_consistency && h.minimum_value != null)
      sub.push(`<span class="when now">start small today</span>`);
    if (opts.showCategory && h.category) sub.push(esc(h.category));
    const stateText = {
      completed: "completed",
      minimum_completed: "minimum done",
      skipped: "skipped",
      canceled: "canceled",
    }[status];
    const checkBtn = closed
      ? `<span class="check ${checkClass}" aria-hidden="true">${icon}</span>`
      : `<button class="hit" data-act="habit-done" data-habit="${esc(h.id)}" data-occ="${esc(o.id)}" aria-label="Complete ${esc(h.name)}">${completing ? CHECK_DRAWN : `<span class="check">${icon}</span>`}</button>`;
    // `minH`: Plan → Habits keeps a row ticked during this visit as tall as it was while open
    // (habits.js _habitVisit), so the rows under it never move.
    const keep = closed && opts.minH ? ` style="min-height:${opts.minH}px"` : "";
    const row = `<div class="row ${closed ? "done" : ""} ${busy ? "busy" : ""} ${completing ? "completing" : ""}"${keep} ${busy ? 'aria-busy="true"' : ""}>
      ${checkBtn}
      <button class="main" style="text-align:left" data-act="habit-menu" data-habit="${esc(h.id)}"><div class="title">${esc(h.name)}${stateText ? `<span class="sr">, ${stateText}</span>` : ""}<span class="sr">, options</span></div>${metaLine(sub)}</button>
      ${!closed && opts.min && h.allow_minimum_consistency && h.minimum_value != null ? `<button class="short hmin" data-act="habit-action" data-action="minimum" data-stay="1" data-habit="${esc(h.id)}" data-occ="${esc(o.id)}" aria-label="Did the minimum of ${esc(h.name)}">Min</button>` : ""}
      ${keep && opts.min && h.allow_minimum_consistency && h.minimum_value != null ? `<span class="short hmin" aria-hidden="true" style="visibility:hidden">Min</span>` : ""}
      ${closed && !keep ? "" : `<button class="hit trail" data-act="habit-menu" data-habit="${esc(h.id)}" aria-label="More options for ${esc(h.name)}"><ha-icon icon="mdi:dots-horizontal"></ha-icon></button>`}
    </div>`;
    const key = `habit:${o.id}`;
    const sws = this._swipeState(key, completing, opts.leaving);
    // Swipe right to complete, left for the options sheet, like Things and Todoist; hold for the
    // options too. data-flip keeps the row in place across redraws (index.js _patchSections).
    const attrs = `data-swr="habit-done" data-swl="habit-menu" data-hold="habit-menu" data-habit="${esc(h.id)}" data-occ="${esc(o.id)}"`;
    const bg = swipeBg("Options", "mdi:dots-horizontal");
    if (sws)
      return `<div class="swipe ${sws.cls}" data-dir="right" style="--p:1;${sws.style}" data-flip="${esc(key)}" ${closed ? "" : attrs}>${bg}${row}</div>`;
    if (closed) return row.replace('<div class="row ', `<div data-flip="${esc(key)}" class="row `);
    return `<div class="swipe" ${attrs} data-flip="${esc(key)}">${bg}${row}</div>`;
  }

  // A step row tapped on Plan → Routines: it shows done (or reopened) at once, and its write
  // joins the routine's queue (actions.js _routine), so quick taps down the list each go out, one
  // at a time in tap order. A step whose write is still queued or out ignores a second tap. The
  // tap is kept in this._routinePend until Sol's data agrees (logic.js routinePendingView), so a
  // refresh after the first write can't untick the ones still queued behind it. A failed write
  // puts that step back with the usual "Couldn't check off …" and Retry; the rest still go out.
  // `fixedDay`: a Retry sends to the habit day of the first tap, even when the data on
  // screen has moved on past 4 AM; then nothing on the new day's list is changed.
  _routineStepTap(routineId, stepId, action, completion = null, fixedDay = null) {
    const src = this._habitSource();
    const shownDay = src?.habit_day?.day || null;
    const day = fixedDay || shownDay;
    const sameDay = day === shownDay;
    // A "Then:" chip in the routine player: marked like the player's own Done, with its Undo.
    if (
      sameDay &&
      this._sheet?.kind === "player" &&
      this._player?.routineId === routineId &&
      action === "done" &&
      !completion
    ) {
      const s = this._findRoutine(routineId)?.steps?.find((x) => x.step_id === stepId);
      return s ? this._playerMark(routineId, s, null) : false;
    }
    const r = (src?.routines || []).find((x) => x.routine_id === routineId);
    const step = r?.steps?.find((x) => x.step_id === stepId);
    const pend = (this._routinePend ||= new Map());
    const key = `routine-step:${stepId}`;
    const held = pend.get(stepId);
    if (!sameDay) {
      // Another day's step: sent as it was, without touching today's list.
      if (this._busy.has(key)) return false;
      return this._routine(
        routineId,
        action,
        { step_id: stepId, ...(completion ? { completion } : {}) },
        {
          busyKey: key,
          day,
          patch: null,
          early: true,
          retry: () => this._routineStepTap(routineId, stepId, action, completion, day),
        },
      );
    }
    if (!step || (held && !held.acceptedAt) || this._busy.has(key)) return false;
    const done = action === "done";
    const before = {
      done: Boolean(step.done),
      completion: step.completion || null,
      skipped: Boolean(step.skipped),
    };
    const entry = { routineId, day, done, completion: done ? completion || "full" : null, acceptedAt: 0 };
    pend.set(stepId, entry);
    this._applyPatch((s) => solAppLogic.patchRoutineStep(s, routineId, stepId, done, completion));
    return this._routine(
      routineId,
      action,
      { step_id: stepId, ...(completion ? { completion } : {}) },
      {
        busyKey: key,
        day,
        patch: null,
        early: true,
        onResult: () => {
          entry.acceptedAt = Date.now();
        },
        onFail: () => {
          if (pend.get(stepId) === entry) pend.delete(stepId);
          const data = this._habitSource();
          if (data?.habit_day?.day !== day) return;
          solAppLogic.patchRoutineStep(data, routineId, stepId, before.done, before.completion);
          const back = data.routines
            ?.find((x) => x.routine_id === routineId)
            ?.steps?.find((x) => x.step_id === stepId);
          if (back && before.skipped && !before.done) back.skipped = true;
          this._markPatched();
        },
        retry: () => this._routineStepTap(routineId, stepId, action, completion, day),
      },
    );
  }

  // The routine as Plan draws it: Sol's copy plus the step taps still on their way.
  // An accepted tap is dropped once a read of its own day that left after the acceptance has
  // landed (today's dashboard, or the past day's: habits.js _loadPast sets _pastSentAt), or when
  // its day is no longer on screen; never on a timer, so a failed refresh doesn't untick it.
  _routineShown(r) {
    const pend = this._routinePend;
    if (!r || !pend?.size) return r;
    const now = Date.now();
    const today = this._data?.habit_day?.day || null;
    const past = this._viewDay && this._pastData ? this._pastData.habit_day?.day || null : null;
    const sentFor = (day) =>
      day && day === today ? this._dashSentAt : day && day === past ? this._pastSentAt : 0;
    const liveDays = [today, past].filter(Boolean);
    for (const [id, e] of pend)
      if (
        e.acceptedAt &&
        !solAppLogic.routinePendingLive(e, sentFor(e.day), now, liveDays.length ? liveDays : null)
      )
        pend.delete(id);
    const day = this._habitSource()?.habit_day?.day || null;
    return solAppLogic.routinePendingView(r, pend, { day, sentAt: sentFor(day), now });
  }

  // A routine on Plan (only Plan uses it): the name with a status chip and "4 of 6 steps", a
  // candy-stripe bar, the steps, then the buttons side by side. `name` is the routine's name as
  // markup (Plan passes a fold button). Step rows never wait for each other: only Start /
  // Continue / "Mark the rest done" wait while the routine's own start or finish is out.
  // `opts.minH(key)` (Plan → Routines, habits.js): the height a step row (key: its step id) or
  // the footer ("foot:<routine id>") had while open in this visit; a step ticked meanwhile keeps
  // it, and a footer with nothing left to offer keeps its room, so nothing below moves.
  _routineCard(r, name = esc(r.name), opts = {}) {
    r = this._routineShown(r);
    const keep = (k) => {
      const h = opts.minH?.(k);
      return h ? ` style="min-height:${h}px"` : "";
    };
    const busy = this._busy.has(`routine:${r.routine_id}`);
    const p = pct(r.completed_steps, r.total_steps);
    const steps = (r.steps || [])
      .map(
        // A skipped step shows a skip mark and "Skipped"; tapping it marks it done instead.
        (
          s,
        ) => `<div class="steprow"${s.done || s.skipped ? keep(s.step_id) : ""}><button class="row ${s.done ? "done" : ""}${s.skipped ? " skipped" : ""}" data-act="routine-step" data-routine="${esc(r.routine_id)}" data-step="${esc(s.step_id)}" data-done="${s.done ? 1 : 0}" aria-pressed="${s.done ? "true" : "false"}">
          <span class="check ${s.done ? (s.completion === "minimum" ? "min" : "on") : s.skipped ? "skip" : ""}">${s.done ? `<ha-icon icon="mdi:check"></ha-icon>` : s.skipped ? `<ha-icon icon="mdi:skip-next"></ha-icon>` : ""}</span>
          <div class="main"><div class="title">${esc(s.name)}${s.done && s.completion === "minimum" ? `<span class="sub" style="margin-left:6px">short version</span>` : ""}${s.skipped ? `<span class="sub" style="margin-left:6px">skipped</span>` : ""}</div>${s.minimum_name && !s.done && !s.skipped ? `<div class="sub">Short version: ${esc(s.minimum_name)}</div>` : ""}</div>
        </button>${s.minimum_name && s.done && keep(s.step_id) ? `<span class="short" aria-hidden="true" style="visibility:hidden">Short</span>` : ""}${s.minimum_name && !s.done ? `<button class="short" data-act="routine-short" data-routine="${esc(r.routine_id)}" data-step="${esc(s.step_id)}" aria-label="Did the short version of ${esc(s.name)}: ${esc(s.minimum_name)}">Short</button>` : ""}</div>`,
      )
      .join("");
    let footer;
    // Start opens guided mode, which starts the routine; a running one can be resumed there.
    if (r.status === "pending")
      footer = `<div class="pad rfoot"><button class="btn rstart" data-act="player" ${busy ? "disabled" : ""} data-routine="${esc(r.routine_id)}"><ha-icon icon="mdi:play" aria-hidden="true"></ha-icon>Start ${esc(r.name)}</button></div>`;
    else if (r.status === "in_progress" && (r.completed_steps || 0) + (r.skipped_steps || 0) < r.total_steps)
      footer = `<div class="pad rfoot"><button class="btn primary" data-act="player" data-routine="${esc(r.routine_id)}" aria-label="Continue ${esc(r.name)} step by step">Continue<ha-icon icon="mdi:arrow-right" aria-hidden="true"></ha-icon></button><button class="btn" data-act="routine-finish" data-routine="${esc(r.routine_id)}" ${busy ? "disabled" : ""}>Mark the rest done</button></div>`;
    else footer = `<div class="pad rfoot" aria-hidden="true"></div>`;
    // The footer keeps the room it had in this visit; an empty one that never had any is dropped.
    const footKeep = keep(`foot:${r.routine_id}`);
    if (footKeep) footer = footer.replace('<div class="pad rfoot"', `<div class="pad rfoot"${footKeep}`);
    else if (footer.endsWith('aria-hidden="true"></div>')) footer = "";
    // The status as a small sticker chip: [label, colour].
    const [statusText, colour] = {
      pending: ["Not started", "sun"],
      in_progress: ["In progress", "sky"],
      completed: ["Done", "mint"],
      partial: ["Partly done", "sun"],
      missed: ["Missed", "tomato"],
    }[r.status] || ["", ""];
    return `<div class="card routine" ${busy ? 'aria-busy="true"' : ""}>
      <div class="rhead"${keep(`head:${r.routine_id}`)}><span class="rname">${name}</span>${statusText ? `<span class="rchip c-${colour}">${statusText}</span>` : ""}<span class="rcount">${r.completed_steps || 0} of ${r.total_steps || 0} steps</span></div>
      <div class="progress candy c-sky" aria-hidden="true"><i style="width:${p * 100}%"></i></div>
      <div class="list">${steps}</div>${footer}</div>`;
  }

  _taskRow(t, today, opts = {}) {
    const busy = this._busy.has(`task:${t.id}`);
    const completing = !t.done && this._isCompleting(`task:${t.id}`);
    const sub = [];
    if (t.due_date) {
      const label = solAppLogic.relativeDay(t.due_date, today);
      sub.push(
        t.due_date < today && !t.done
          ? `<span class="late" style="color:var(--sol-bad)">${esc(label)} · overdue</span>`
          : esc(label),
      );
    }
    if (t.priority >= 3 && !t.done)
      sub.push(`<span class="prio" style="color:var(--sol-bad)">high priority</span>`);
    if (t.project_title && t.project_title !== "Inbox") sub.push(esc(t.project_title));
    if (t.repeats) sub.push("repeats");
    // `minH`: Plan → Tasks keeps a row ticked during this visit as tall as it was while open.
    const keep = t.done && opts.minH ? ` style="min-height:${opts.minH}px"` : "";
    const row = `<div class="row ${t.done ? "done" : ""} ${busy ? "busy" : ""} ${completing ? "completing" : ""}"${keep} ${busy ? 'aria-busy="true"' : ""}>
      <button class="hit" data-act="task-done" data-task="${t.id}" data-done="${t.done ? 1 : 0}" aria-label="${t.done ? "Reopen" : "Complete"} ${esc(t.title)}">${completing ? CHECK_DRAWN : `<span class="check ${t.done ? "on" : ""}${t.priority >= 3 && !t.done ? " prio" : ""}" style="${t.priority >= 3 && !t.done ? "border-color:var(--sol-bad)" : ""}">${t.done ? `<ha-icon icon="mdi:check"></ha-icon>` : ""}</span>`}</button>
      <button class="main" style="text-align:left" data-act="task-open" data-task="${t.id}"><div class="title">${esc(t.title)}${t.done ? `<span class="sr">, done</span>` : ""}</div>${metaLine(sub)}</button>
      <button class="hit star ${t.focused ? "on" : ""}" data-act="task-focus" data-task="${t.id}" data-focused="${t.focused ? 1 : 0}" aria-pressed="${t.focused ? "true" : "false"}" aria-label="Focus ${esc(t.title)}"><ha-icon icon="${t.focused ? "mdi:star" : "mdi:star-outline"}"></ha-icon></button>
    </div>`;
    const key = `task:${t.id}`;
    const sws = this._swipeState(key, completing, opts.leaving);
    const attrs = `data-swr="task-done" data-swl="task-focus" data-hold="task-open" data-task="${t.id}" data-done="0" data-focused="${t.focused ? 1 : 0}"`;
    const bg = swipeBg(
      t.focused ? "Unfocus" : "Focus",
      t.focused ? "mdi:star-off-outline" : "mdi:star-outline",
    );
    if (sws)
      return `<div class="swipe ${sws.cls}" data-dir="right" style="--p:1;${sws.style}" data-flip="${key}" ${t.done ? "" : attrs}>${bg}${row}</div>`;
    if (t.done) return row.replace('<div class="row ', `<div data-flip="${key}" class="row `);
    return `<div class="swipe" ${attrs} data-flip="${key}">${bg}${row}</div>`;
  }
}
