// Deep work: Today's Deep work card, the start, reflection,
// day and session sheets, the reminder's deep link, and Plan's small summary. The arithmetic and
// the time handling are pure helpers in logic.js (dw*), tested in tests/sol-app/logic.test.mjs.
//
// Data. `sol_habits/deep_work` (today's habit day) is read beside every dashboard load
// (_fetchAll: app open, coming back to the app, pull to refresh, the 60 s refresh), never waited
// for, so a session started from Home Assistant (focus mode) shows as running the next time the app
// is looked at. It is kept in this._dwS.data and in the saved copy (_writeCache). Yesterday is
// read once per habit day too (this._dwS.prev), only to find a session Sol had to stop at the
// 4 AM rollover (needs_end_time), which today's answer can't carry. Other days are read when the
// day sheet steps to them. An "unknown command" after the dashboard worked on this connection
// means an older integration: the card stays away.
//
// The page: the day's sessions, a reflection, a session's end time, its edit
// form and Log a past session are views of ONE full page (a sheet object with `page` and
// `dwPage`), not five sheets replacing each other. Its `kind` is the view's old sheet kind
// (dw-day, dw-reflect, dw-edit), so every `kind === "dw-reflect"` check still holds; a view
// opened from another pushes the view it came from on `stack`, and Back (the header, a right
// swipe, Escape) pops it. Back from the first view closes the page, or returns to the grade it was
// opened from (`ret`). Only the start (intention + Start) stays a sheet.
//
// Writes go through _run (offline refusal, the 20 s timeout, the failure toast with Retry, the
// background refresh of the dashboard and grades). Start and Stop change the card at once (an
// optimistic copy, put back if Sol refuses). Every write bumps this._dwSeq first, so a read that
// left before it and lands after it is dropped rather than drawn over the newer state.

import { esc, DW_FOCUS, DW_PRODUCTIVITY, DW_MET } from "../constants.js";
import { solAppLogic } from "../logic.js";

const DL = solAppLogic;
// How far back the day sheet steps (the Habit API keeps every day; two weeks is plenty here).
const DW_BACK_DAYS = 13;
// What one view of the deep work page is made of (_dwPush keeps a copy per level).
// `items` (a list being edited: { key, id, text, source_task_id, done }), `items0` (what it
// started as) and `checked` (the reflection's ticked item ids) too, so they survive Change and Back.
const DW_VIEW_KEYS = [
  "kind",
  "day",
  "id",
  "mode",
  "session",
  "focus",
  "prod",
  "met",
  "note",
  "earlier",
  "endPick",
  "items",
  "items0",
  "checked",
];
// The fields that take typed items (Enter adds what was typed; commas make several).
const DW_NEW_FIELDS = new Set(["dw-intention", "dw-int"]);
// Sessions Home Assistant started with focus mode (script.sol_focus_toggle, or a button that runs it).
const DW_FOCUS_START = new Set(["home_assistant", "knob"]);
let dwKey = 0;
const dwRowKey = () => `k${++dwKey}`;
const dwWithout = (msg, key) => {
  const { [key]: _drop, ...rest } = msg;
  return rest;
};
// The word a view's Back shows when another view was opened from it.
const DW_VIEW_BACK = { "dw-day": "Deep work", "dw-reflect": "Reflection", "dw-edit": "Session" };

export class DeepWorkMethods {
  // ---- Data -------------------------------------------------------------------------------

  // Today's DeepWorkDay as the screen should show it, or null.
  _dwDay() {
    return this._dwS?.data || null;
  }

  // Called by _fetchAll beside the dashboard; never awaited there.
  _dwRead() {
    if (!this._hass) return null;
    const s = (this._dwS ||= {});
    if (s.missing && s.gen === this._connGen) return null;
    const seq = this._dwSeq || 0;
    if (s.reading) {
      // A read already travelling that left before the latest write: one more after it.
      if (s.readSeq !== seq) s.again = true;
      return s.reading;
    }
    s.readSeq = seq;
    s.reading = this._send({ type: "sol_habits/deep_work" })
      .then(
        (data) => {
          s.error = null;
          s.missing = false;
          // A write left after this read: its answer is newer than this one.
          if ((this._dwSeq || 0) !== seq || this._busy.has("dw")) return;
          this._dwTake(data);
        },
        (error) => {
          if (this._chatUnknown(error)) {
            // Unknown while Home Assistant restarts is not "missing"; it is asked again next load.
            if (this._dashOkGen != null && this._dashOkGen === this._connGen) {
              s.missing = true;
              s.gen = this._connGen;
            }
            s.error = null;
          } else s.error = this._errorMessage(error);
        },
      )
      .finally(() => {
        s.reading = null;
        if (s.again) {
          s.again = false;
          this._dwRead();
        }
        this._queueRender();
      });
    return s.reading;
  }

  // A DeepWorkDay from Sol (a read or a start/stop answer) becomes the screen's copy.
  _dwTake(data) {
    if (!data || !Array.isArray(data.sessions)) return;
    const s = (this._dwS ||= {});
    const { changed, session, ...day } = data;
    s.data = day;
    s.at = Date.now();
    s.cached = false;
    // The day sheet showing today follows it.
    if (this._dwDays?.[day.day]) this._dwDays[day.day] = { data: day, at: s.at };
    this._dwPrevEnsure();
    this._dwLinkRun();
    this._queueRender();
  }

  // Yesterday, once per habit day (and again after a change to one of its sessions): only for a
  // session Sol stopped at the rollover, which needs its real end time.
  // Answers the read's promise (or the one already travelling), so a caller can wait for it.
  _dwPrevEnsure(force = false) {
    const s = this._dwS;
    const today = s?.data?.current_day;
    if (!today) return Promise.resolve();
    if (s.prevLoading) return s.prevReading || Promise.resolve();
    if (!force && s.prevFor === today) return Promise.resolve();
    const day = DL.addDays(today, -1);
    s.prevLoading = true;
    return (s.prevReading = this._send({ type: "sol_habits/deep_work", day })
      .then(
        (data) => {
          if (Array.isArray(data?.sessions)) {
            s.prev = data;
            s.prevFor = today;
            (this._dwDays ||= {})[day] = { data, at: Date.now() };
          }
        },
        () => {
          // Tried again with the next load.
        },
      )
      .finally(() => {
        s.prevLoading = false;
        s.prevReading = null;
        this._queueRender();
      }));
  }

  // Sessions Sol stopped at a rollover that still need their end time (yesterday's).
  _dwEndTimeOwed() {
    const prev = this._dwS?.prev;
    if (!prev || this._dwS.prevFor !== this._dwDay()?.current_day) return [];
    return (prev.sessions || []).filter((x) => x.needs_end_time);
  }

  // One day for the day sheet: today's copy, a day read earlier, or null while it loads.
  _dwDayFor(day) {
    const today = this._dwDay();
    if (today && day === today.day) return today;
    return this._dwDays?.[day]?.data || null;
  }

  _dwLoadDay(day, force = false) {
    const have = this._dwDays?.[day];
    if (!force && have && Date.now() - have.at < 60_000) return;
    this._dwDayErr ||= {};
    if (this._dwDayLoading?.has(day)) return;
    (this._dwDayLoading ||= new Set()).add(day);
    this._send({ type: "sol_habits/deep_work", day })
      .then(
        (data) => {
          (this._dwDays ||= {})[day] = { data, at: Date.now() };
          delete this._dwDayErr[day];
          if (this._dwS?.prevFor && day === DL.addDays(this._dwS.prevFor, -1)) this._dwS.prev = data;
        },
        (error) => {
          this._dwDayErr[day] = this._errorMessage(error);
        },
      )
      .finally(() => {
        this._dwDayLoading.delete(day);
        this._queueRender(true);
      });
  }

  // Finds a session by id in every day on hand.
  _dwFind(id) {
    const days = [this._dwDay(), this._dwS?.prev, ...Object.values(this._dwDays || {}).map((x) => x.data)];
    for (const d of days) {
      const hit = [d?.active, ...(d?.sessions || []), ...(d?.needs_reflection || [])].find(
        (x) => x && x.id === id,
      );
      if (hit) return hit;
    }
    return null;
  }

  // Applies a session answer to every copy that holds that session's day (or today's list of
  // reflections owed).
  _dwPatch(session, { drop = false } = {}) {
    const fix = (d) => (drop ? DL.dwDropSession(d, session.id) : DL.dwPatchSession(d, session));
    const s = this._dwS;
    if (s?.data) s.data = fix(s.data);
    if (s?.prev) s.prev = fix(s.prev);
    for (const v of Object.values(this._dwDays || {})) v.data = fix(v.data);
    this._queueRender(true);
  }

  // ---- Today's card -----------------------------------------------------------------------

  _renderDeepWorkCard() {
    const s = this._dwS || {};
    const d = this._dwDay();
    if (!d) {
      // Nothing yet: a quiet line while the first read fails (not for an older integration).
      if (s.error && !s.missing)
        return `<div class="card dwc dwc-off"><ha-icon icon="mdi:head-lightbulb-outline" aria-hidden="true"></ha-icon><span>Deep work didn't load.</span><button class="link-inline" data-act="refresh">Try again</button></div>`;
      return "";
    }
    const a = d.active;
    const running = Boolean(a);
    const bar = DL.dwBar(d);
    const counted = Number(d.counted_minutes) || 0;
    const owed = d.needs_reflection || [];
    const ends = this._dwEndTimeOwed();
    const busy = this._busy.has("dw");
    const n = (d.sessions || []).length;
    // In the evening layout (Today's _todayLate: 20:00 to the 4 AM rollover) an idle card
    // with nothing owed is one quiet line: the day's minutes (a tap opens Sessions) and Start.
    if (!running && !owed.length && !ends.length && this._dwLate()) {
      const sum = `${DL.dwFmt(counted)} of ${DL.dwFmt(d.target_minutes)}`;
      return `<section class="card dwc dwc-off dwc-line" aria-labelledby="dw-h"><button class="dwc-lt" data-act="dw" data-action="day" aria-label="Deep work, ${esc(DL.dwSpoken(counted))} of ${esc(DL.dwSpoken(d.target_minutes))}. Show sessions${n ? `, ${n}` : ""}"><ha-icon icon="mdi:head-lightbulb-outline" aria-hidden="true"></ha-icon><span class="main"><b id="dw-h">Deep work</b><span class="dwc-lv">${esc(sum)}</span></span></button><button class="btn small primary dwc-start" data-act="dw" data-action="start" aria-label="Start deep work" ${busy ? "disabled" : ""}><ha-icon icon="mdi:play" aria-hidden="true"></ha-icon>Start</button></section>`;
    }
    // Travel days are graded on habits alone (panel/travel.js), so the time is only counted.
    const away = Boolean(this._tvOn?.());
    const grade = away ? "Not graded while away" : d.graded ? "35% of today's grade" : "Not in the grade yet";
    let score;
    if (away) score = "";
    else if (d.score != null)
      score = `<span class="dwc-score well" aria-hidden="true">Score ${Math.round(d.score)}</span>`;
    else if (d.graded)
      score = `<span class="dwc-score well quiet" aria-hidden="true">Counts at ${esc(DL.dwFmt(d.target_minutes))}</span>`;
    else score = "";
    const head = `<div class="dwc-head"><span class="dwc-ic" aria-hidden="true"><ha-icon icon="mdi:head-lightbulb-outline"></ha-icon></span><span class="dwc-kv"><h2 class="dwc-k" id="dw-h">Deep work</h2><span class="dwc-w">${esc(grade)}</span></span><button class="dwc-more" data-act="dw" data-action="day" aria-label="Today's deep work sessions${n ? `, ${n}` : ""}">Sessions${n ? `<span class="count-pill">${n}</span>` : ""}<ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button></div>`;
    // While a session runs or one of today's waits for its reflection, the big number
    // holds it at half; a small line under it says so (no number changes).
    const minLen = Number(d.minimum_session_minutes) || 15;
    const half =
      running ||
      (d.sessions || []).some(
        (x) => !x.running && !x.reflected && !x.needs_end_time && (Number(x.minutes) || 0) >= minLen,
      );
    const spokenBar = `${DL.dwSpoken(counted)} counted of a ${DL.dwSpoken(d.target_minutes)} target. An A needs ${DL.dwSpoken(d.stretch_minutes)}${d.score != null ? `. Deep work score ${Math.round(d.score)}` : ""}.${half ? " A session counts in full after you reflect." : ""}`;
    const nums = `<div class="dwc-nums"><span class="dwc-v">${esc(DL.dwFmt(counted))}</span><span class="dwc-of">of ${esc(DL.dwFmt(d.target_minutes))}</span>${score}<span class="dwc-half${half ? "" : " off"}" aria-hidden="true">Counts in full after you reflect</span></div>`;
    const track = `<div class="dwbar" role="img" aria-label="${esc(spokenBar)}"><span class="progress candy ${running ? "c-sun" : "c-grape"}"><i style="width:${Math.round(bar.p * 100)}%"></i></span><span class="dwmark" style="left:${(bar.target * 100).toFixed(1)}%"></span></div>
      <div class="dwlegend" aria-hidden="true"><span><i class="dwkey t"></i>Target ${esc(DL.dwFmt(d.target_minutes))}</span><span class="${bar.reached === "stretch" ? "hit" : ""}">A needs ${esc(DL.dwFmt(d.stretch_minutes))}<i class="dwkey s"></i></span></div>`;
    let notes = "";
    for (const x of ends.slice(0, 1)) {
      notes += `<button class="dwc-note bad" data-act="dw" data-action="end" data-id="${esc(x.id)}" aria-label="Yesterday's session${DL.dwWhat(x) ? `, ${esc(DL.dwWhat(x))},` : ""} was never stopped. Set when it ended"><ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon><span class="main"><b>Yesterday's session wasn't stopped</b><span>Set when it ended so it counts</span></span><ha-icon class="chev" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
    }
    if (owed.length && !running) {
      const x = owed[0];
      const more = owed.length > 1 ? ` (+${owed.length - 1} more)` : "";
      notes += `<button class="dwc-note" data-act="dw" data-action="reflect" data-id="${esc(x.id)}" aria-label="Reflect on your ${esc(DL.dwSpoken(x.minutes))} session${DL.dwWhat(x) ? `, ${esc(DL.dwWhat(x))}` : ""}${more}. Until you do it counts half"><ha-icon icon="mdi:comment-edit-outline" aria-hidden="true"></ha-icon><span class="main"><b>Reflect on your ${esc(DL.dwFmt(x.minutes))} session${esc(more)}</b><span>${x.local_date !== d.day ? `${esc(DL.relativeDay(x.local_date, d.day))} · ` : ""}Counts half until you do</span></span><ha-icon class="chev" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
    }
    let body;
    if (running) {
      const stopping = this._dwStopping;
      const clock = stopping ? "Stopping…" : DL.dwClock(a.started_at);
      // When it started, not "Running" (a forgotten timer shows itself by its start).
      const since = `since ${DL.dwAt(a.started_at)}${DW_FOCUS_START.has(a.start_source) ? " · focus mode" : ""}`;
      // With a checklist the well says how far it got; the list itself is under Stop (so
      // Stop keeps Start's place in the card).
      const items = DL.dwItems(a);
      const what = items.length ? `${DL.dwDoneCount(items)} of ${items.length} done` : a.intention || "";
      body = `<div class="dwc-run well" role="timer" aria-live="off" aria-label="Running since ${esc(DL.dwAt(a.started_at))}${DW_FOCUS_START.has(a.start_source) ? ", started by focus mode" : ""}${DL.dwWhat(a) ? `: ${esc(DL.dwWhat(a))}` : ""}"><span class="dwc-dot" aria-hidden="true"></span><span class="dwc-clock" ${stopping ? "" : `data-dw-since="${esc(a.started_at)}"`} aria-hidden="true">${esc(clock)}</span><span class="dwc-int" aria-hidden="true"><span class="dwc-since">${esc(since)}</span>${what ? `<span class="dwc-what">${esc(what)}</span>` : `<span class="dwc-what dwc-keep">&nbsp;</span>`}</span></div>
        <div class="dwc-acts"><button class="btn primary dwc-stop" data-act="dw" data-action="stop" ${busy || stopping ? "disabled" : ""}><ha-icon icon="mdi:stop" aria-hidden="true"></ha-icon>Stop</button></div>`;
      body += this._dwRunList(a);
      // A long session may be a timer left running: asked once past 2.5 hours, again an hour
      // after each "Yes".
      if (!stopping && this._dwStillAsk(a)) {
        body += `<div class="dwc-still" role="group" aria-labelledby="dw-still-q"><p class="dwc-stillq" id="dw-still-q" role="status">Still working?</p>
          <div class="dwc-stilla"><button class="btn" data-act="dw" data-action="still-yes" ${busy ? "disabled" : ""}>Yes</button><button class="btn" data-act="dw" data-action="still-earlier" ${busy ? "disabled" : ""}>Stopped earlier…</button></div></div>`;
      }
      this._dwTickOn();
    } else {
      // The running row's room is kept while idle, as a quiet "Not
      // running" line in the same box, so Start and Stop never change the card's height and
      // nothing under it moves (its "Counts in full" line keeps its room the same way).
      body = `<div class="dwc-run well dwc-idle" aria-hidden="true"><span class="dwc-dot"></span><span class="dwc-clock">0:00</span><span class="dwc-int"><span class="dwc-since">Not running</span><span class="dwc-what dwc-keep">&nbsp;</span></span></div><div class="dwc-acts"><button class="btn primary dwc-start" data-act="dw" data-action="start" ${busy ? "disabled" : ""}><ha-icon icon="mdi:play" aria-hidden="true"></ha-icon>Start deep work</button></div>`;
    }
    return `<section class="card dwc${running ? " sticker c-grape running" : ""}" aria-labelledby="dw-h">${head}${nums}${track}${notes}${body}</section>`;
  }

  // The running session's checklist on the card: a real checkbox per item (a tick saves at once),
  // then Add item. Not while the start is still on its way (no ids yet), nor for an integration
  // without lists.
  _dwRunList(a) {
    const items = DL.dwItems(a);
    if (this._dwS?.noItemsCmdGen === this._connGen) return "";
    if (this._dwItemsOff() && !items.length) return "";
    const pending = a.id === "pending";
    const rows = items
      .map((it) => {
        const id = String(it.id || "");
        return `<li><label class="dwck${it.done ? " done" : ""}"><input type="checkbox" data-act="dw" data-action="tick" data-id="${esc(id)}" ${it.done ? "checked" : ""} ${pending ? "disabled" : ""}><span>${esc(it.text)}</span></label></li>`;
      })
      .join("");
    const list = items.length ? `<ul class="dwchecks" aria-label="This session's list">${rows}</ul>` : "";
    const full = items.length >= DL.DW_MAX_ITEMS;
    const add =
      full || this._dwItemsOff()
        ? ""
        : `<button class="btn small dwc-additem" data-act="dw" data-action="add-item" ${pending ? "disabled" : ""}><ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>${items.length ? "Add item" : "Add what you're working on"}</button>`;
    return `<div class="dwc-list">${list}${add}</div>`;
  }

  // Today's evening layout, as Today froze it for this visit (panel/today.js), else the clock.
  _dwLate() {
    if (typeof this._todayLate === "function") return Boolean(this._todayLate());
    return DL.dwLateHour(new Date());
  }

  // Ticks the running clock every second while it is on screen. Only its own text changes, so a
  // finger on the card or VoiceOver's place is never disturbed.
  _dwTickOn() {
    if (this._dwTick) return;
    this._dwTick = setInterval(() => {
      const els = this.shadowRoot?.querySelectorAll("[data-dw-since]") || [];
      if (!els.length || !this.isConnected) {
        clearInterval(this._dwTick);
        this._dwTick = null;
        return;
      }
      if (document.visibilityState !== "visible") return;
      for (const el of els) {
        const text = DL.dwClock(el.dataset.dwSince);
        if (el.textContent !== text) el.textContent = text;
      }
    }, 1000);
  }

  // Whether the running card asks "Still working?" (the "Yes" is kept on this phone only).
  _dwStillAsk(active) {
    let snooze;
    try {
      snooze = JSON.parse(this._readPref("dw-still", "null"));
    } catch (_) {
      snooze = null;
    }
    return DL.dwStillAsk(active, { snooze });
  }

  // ---- Taps -------------------------------------------------------------------------------

  _dwAct(d, el = null) {
    switch (d.action) {
      case "start": {
        // The list starts empty; "Left from last time" is what was on hand as it opened
        // (null: not read yet, filled once when it lands).
        const sg = this._dwS?.sugg;
        this._dwLoadSugg();
        return this._openSheet({ kind: "dw-start", items: [], sugg: sg ? sg.items : null });
      }
      // The list editor (start sheet, a session's form): add what was typed, move, remove.
      case "item-add":
        return this._dwAddTyped(this._sheet);
      case "item-move":
      case "item-remove": {
        const s = this._sheet;
        if (!Array.isArray(s?.items)) return;
        this._dwSyncItems(s);
        const i = s.items.findIndex((x) => x.key === d.id);
        if (i < 0) return;
        if (d.action === "item-remove") s.items.splice(i, 1);
        else {
          const j = i + (Number(d.value) || 0);
          if (j < 0 || j >= s.items.length) return;
          [s.items[i], s.items[j]] = [s.items[j], s.items[i]];
        }
        this._haptic("selection");
        this._queueRender(true);
        // A removed row's buttons are gone: focus goes to the field that adds items.
        if (d.action === "item-remove")
          requestAnimationFrame(() =>
            this.shadowRoot?.querySelector("#sheet [data-dw-new]")?.focus({ preventScroll: true }),
          );
        return;
      }
      // "Left from last time": a tap adds that item, linked to its Vikunja task.
      case "suggest": {
        const s = this._sheet;
        if (!Array.isArray(s?.items)) return;
        this._dwSyncItems(s);
        if (s.items.length >= DL.DW_MAX_ITEMS)
          return this._showToast(`${DL.DW_MAX_ITEMS} items is the most a session holds.`);
        const text = DL.dwItemClean(d.text);
        if (!text) return;
        s.items.push({ key: dwRowKey(), text, source_task_id: Number(d.task) || null });
        this._haptic("selection");
        return this._queueRender(true);
      }
      // The reflection's checklist: ticks are kept on the view until Save.
      case "check": {
        const s = this._sheet;
        if (s?.kind !== "dw-reflect" || !d.id) return;
        const on = el ? Boolean(el.checked) : !(s.checked || []).includes(d.id);
        s.checked = on
          ? [...new Set([...(s.checked || []), d.id])]
          : (s.checked || []).filter((x) => x !== d.id);
        this._haptic("selection");
        return this._queueRender(true);
      }
      // The running card's checklist: a tick is saved at once.
      case "tick":
        return this._dwTickItem(d.id, el ? Boolean(el.checked) : null);
      case "tasks-retry":
        return d.id ? this._dwRetryTasks(d.id) : null;
      case "add-item": {
        const a = this._dwDay()?.active;
        if (!a || a.id === "pending") return;
        return this._openSheet({ kind: "dw-add", id: a.id });
      }
      case "stop":
        return this._dwStop();
      case "reflect": {
        const x = this._dwFind(d.id);
        return x
          ? this._dwOpenReflect(x)
          : this._showToast("That session isn't here any more. Pull to refresh.");
      }
      case "rate": {
        const s = this._sheet;
        if (s?.kind !== "dw-reflect") return;
        s[d.scale] = d.scale === "met" ? d.value : Number(d.value);
        this._haptic("selection");
        return this._queueRender(true);
      }
      case "day": {
        const day = d.day || this._dwDay()?.day || this._data?.habit_day?.current_day;
        if (!day) return;
        if (!this._dwDayFor(day)) this._dwLoadDay(day);
        // From a day's grade ("Sessions that day"): Back returns to that grade rather than
        // closing everything.
        const g = this._sheet?.kind === "grade" ? this._sheet : null;
        if (g)
          return this._dwOpenPage(
            { kind: "dw-day", day },
            { back: g.page?.title || this._gradeShortDay(g.day), ret: g },
          );
        return this._dwShow({ kind: "dw-day", day });
      }
      case "day-nav": {
        const s = this._sheet;
        if (s?.kind !== "dw-day") return;
        const today = this._dwDay()?.current_day || this._data?.habit_day?.current_day;
        const next = DL.addDays(s.day, Number(d.dir) || 0);
        if (!today || next > today || next < DL.addDays(today, -DW_BACK_DAYS)) return;
        s.day = next;
        if (!this._dwDayFor(next)) this._dwLoadDay(next);
        // Another day opens at its top (the view name stays dw-day, so the page kept the
        // last day's scroll and the new day opened part way down).
        const sc = this.shadowRoot?.querySelector("#sheet .sheet");
        if (sc) sc.scrollTop = 0;
        return this._queueRender(true);
      }
      case "day-retry":
        return this._dwLoadDay(d.day, true);
      case "log":
        return this._dwShow({ kind: "dw-edit", mode: "log", day: d.day || this._dwDay()?.day });
      case "edit": {
        const x = this._dwFind(d.id);
        if (!x) return;
        return this._dwShow({
          kind: "dw-edit",
          mode: x.needs_end_time ? "end" : "edit",
          id: x.id,
          day: x.local_date,
        });
      }
      case "end": {
        const x = this._dwFind(d.id);
        if (!x) return;
        return this._dwShow({ kind: "dw-edit", mode: "end", id: x.id, day: x.local_date });
      }
      case "delete": {
        const x = this._dwFind(d.id);
        if (!x) return;
        const pg = this._sheet?.dwPage ? this._sheet : null;
        // A confirm over the page (it gets `prev` by itself): Cancel returns to the session. Yes
        // closes it; the page comes back on that day's list, where the session is gone.
        return this._openSheet({
          kind: "confirm",
          title: "Delete this session?",
          body: `${DL.dwRange(x)}, ${DL.dwFmt(x.minutes)}${DL.dwWhat(x) ? `: ${DL.dwWhat(x)}` : ""}. It comes off the day and its grade. This can't be undone.`,
          confirm: "Delete session",
          onConfirm: () => {
            if (pg) {
              this._dwToDay(pg, x.local_date);
              this._openSheet(pg);
            }
            return this._dwDelete(x);
          },
        });
      }
      case "show":
        return this._dwShowCard();
      // "Still working?" on a long session: Yes asks again in an hour (this phone only).
      case "still-yes": {
        const a = this._dwDay()?.active;
        if (!a) return;
        this._writePref("dw-still", JSON.stringify({ id: a.id, until: Date.now() + 60 * 60000 }));
        this._haptic("selection");
        return this._queueRender(true);
      }
      case "still-earlier":
        return this._dwStop({ earlier: true });
      // The reflection's "5:40 – 10:00 PM · 4h 20m · Change": the end-time sheet, then back here.
      case "change-end": {
        const s = this._sheet;
        if (s?.kind !== "dw-reflect") return;
        const x = this._dwFind(s.id) || s.session;
        if (!x?.ended_at) return;
        // What was typed in the note comes back with the reflection.
        const note = this.shadowRoot?.querySelector('#sheet [name="dw-accomplished"]');
        if (note) s.note = note.value;
        return this._dwOpenEnd(x);
      }
      case "back":
        // Kept for any old markup: the page's Back, one level.
        return this._sheet?.page ? this._pageBack() : this._closeSheet();
      // A quick end ("At target", "1 h ago", "30 min ago") sets the clock; Set saves. A
      // turn of the clock afterwards is kept the same way and un-picks the chip.
      case "end-at": {
        const s = this._sheet;
        const input = this.shadowRoot?.querySelector('#sheet [name="dw-end"]');
        if (s?.kind !== "dw-edit" || s.mode !== "end" || !input || !/^\d\d:\d\d$/.test(d.hhmm || "")) return;
        const mark = () => {
          for (const b of this.shadowRoot.querySelectorAll('#sheet [data-action="end-at"]')) {
            const on = b.dataset.hhmm === s.endPick;
            b.classList.toggle("on", on);
            b.setAttribute("aria-pressed", String(on));
          }
        };
        input.value = s.endPick = d.hhmm;
        input.onchange = () => {
          s.endPick = input.value;
          mark();
        };
        mark();
        this._haptic("selection");
        return;
      }
      // A recent intention chip adds its items (a saved "a, b" is two rows; never starts the
      // session). Items already in the list are not added twice.
      case "intent": {
        const s = this._sheet;
        if (!Array.isArray(s?.items)) return;
        this._dwSyncItems(s);
        const have = new Set(s.items.map((x) => DL.dwItemClean(x.text).toLowerCase()));
        const parts = DL.dwSplitItems(d.text || "").filter((t) => !have.has(t.toLowerCase()));
        const room = DL.DW_MAX_ITEMS - s.items.length;
        for (const text of parts.slice(0, Math.max(0, room)))
          s.items.push({ key: dwRowKey(), text, source_task_id: null });
        if (parts.length > room) this._showToast(`${DL.DW_MAX_ITEMS} items is the most a session holds.`);
        this._haptic("selection");
        this._queueRender(true);
        requestAnimationFrame(() =>
          this.shadowRoot?.querySelector("#sheet [data-dw-new]")?.focus({ preventScroll: true }),
        );
        return;
      }
      default:
        return el;
    }
  }

  // ---- The page and its views ------------------------------------------------------------

  // A new deep work page on `fields` (a view: { kind, day, id, mode, ... }). `back`: the word on
  // its Back (where it was opened from); `ret`: a sheet to return to instead of closing (a grade).
  _dwOpenPage(fields, { back = this._backLabel(), ret = null } = {}) {
    const s = { ...fields, dwPage: true, stack: [], home: back, ret, page: { back, title: "" } };
    this._openSheet(s);
    return s;
  }

  // Shows a view: on the deep work page when it is open (the view it leaves stays one Back away),
  // else on a new page.
  _dwShow(fields) {
    const s = this._sheet;
    if (!s?.dwPage) return this._dwOpenPage(fields);
    // What was typed in the view being left comes back with it (a list's rows, the note).
    this._dwSyncItems(s);
    // Only from the reflection drawn for this page (a page just opened has no fields on screen
    // yet; an earlier sheet's may still be there).
    if (s.kind === "dw-reflect" && this._lastSheetRef === s && s.page?.view === "dw-reflect:") {
      const note = this.shadowRoot?.querySelector('#sheet [name="dw-accomplished"]');
      if (note) s.note = note.value;
    }
    const keep = {};
    for (const k of DW_VIEW_KEYS) if (k in s) keep[k] = s[k];
    s.stack.push(keep);
    this._dwSet(s, fields);
    this._queueRender(true);
    return s;
  }

  _dwSet(s, fields) {
    for (const k of DW_VIEW_KEYS) delete s[k];
    Object.assign(s, fields);
  }

  // Back one view (no render: the caller or the shell draws).
  _dwPop(s) {
    const prev = s.stack.pop();
    if (prev) this._dwSet(s, prev);
    return Boolean(prev);
  }

  // The page back on a day's list: the list it came from if there is one, else this view becomes
  // that list (a session's form opened straight from Today, once it is saved or deleted).
  _dwToDay(s, day) {
    while (s.kind !== "dw-day" && this._dwPop(s));
    if (s.kind !== "dw-day") this._dwSet(s, { kind: "dw-day", day: day || this._dwDay()?.day });
    if (s.day && !this._dwDayFor(s.day)) this._dwLoadDay(s.day);
  }

  // The header of the view on screen (called on every draw).
  _dwPageHead(s, title, action = null) {
    const p = s.page;
    if (!p) return;
    p.view = `${s.kind}:${s.mode || ""}`;
    p.title = title;
    p.sub = "";
    p.action = action;
    const top = s.stack[s.stack.length - 1];
    if (top) {
      p.back = DW_VIEW_BACK[top.kind] || "Back";
      p.onBack = () => this._dwPop(s);
    } else {
      p.back = s.home || "Today";
      p.onBack = s.ret ? () => this._openSheet(s.ret) : null;
    }
  }

  _dwSubmit(form) {
    const kind = form.dataset.form;
    if (kind === "dw-start") {
      const s = this._sheet;
      if (s?.kind !== "dw-start") return;
      // Text still in the field is split on commas and joins the list (Go with "a, b" typed).
      return this._dwStart(this._dwCollect(s));
    }
    if (kind === "dw-reflect") return this._dwReflect(form);
    if (kind === "dw-edit") return this._dwSaveEdit(form);
    if (kind === "dw-add") return this._dwQuickAdd(form);
  }

  // ---- Lists --------------------------------------------------------------------------

  // Whether this connection's integration refused `items` (an older one), or doesn't know
  // deep_work_items: lists are then kept as the intention line, as before.
  _dwItemsOff() {
    const s = this._dwS;
    return Boolean(s && (s.noItemsGen === this._connGen || s.noItemsCmdGen === this._connGen));
  }

  // A session's items as rows of the list editor.
  _dwRows(session) {
    return DL.dwItems(session).map((x) => ({
      key: dwRowKey(),
      id: x.id,
      text: x.text,
      source_task_id: x.source_task_id ?? null,
      done: Boolean(x.done),
    }));
  }

  // The rows' fields into the view's list (what was typed in a row since it was drawn).
  _dwSyncItems(s) {
    if (!Array.isArray(s?.items)) return;
    const root = this.shadowRoot;
    for (const it of s.items) {
      const f = root?.querySelector(`#sheet [name="dw-item-${it.key}"]`);
      if (f) it.text = f.value;
    }
  }

  // The list to send: rows cleaned (an emptied row is dropped), then what is still typed in the
  // add field, split on commas, as far as there is room. Clears the add field.
  _dwCollect(s) {
    this._dwSyncItems(s);
    const rows = (s.items || []).map((x) => ({ ...x, text: DL.dwItemClean(x.text) })).filter((x) => x.text);
    const f = this.shadowRoot?.querySelector("#sheet [data-dw-new]");
    const typed = f ? DL.dwSplitItems(f.value, Number.MAX_SAFE_INTEGER) : [];
    const room = DL.DW_MAX_ITEMS - rows.length;
    for (const text of typed.slice(0, Math.max(0, room)))
      rows.push({ key: dwRowKey(), text, source_task_id: null });
    if (typed.length > room)
      this._showToast(`Only ${DL.DW_MAX_ITEMS} items fit. ${typed.length - Math.max(0, room)} left out.`);
    return rows;
  }

  // Enter in the add field (or its Add button): what was typed becomes rows, the field empties
  // and keeps the keyboard, ready for the next item.
  _dwAddTyped(s) {
    if (!Array.isArray(s?.items)) return false;
    const f = this.shadowRoot?.querySelector("#sheet [data-dw-new]");
    if (!f || !f.value.trim()) return false;
    this._dwSyncItems(s);
    const parts = DL.dwSplitItems(f.value, Number.MAX_SAFE_INTEGER);
    const room = DL.DW_MAX_ITEMS - s.items.length;
    for (const text of parts.slice(0, Math.max(0, room)))
      s.items.push({ key: dwRowKey(), text, source_task_id: null });
    if (parts.length > room)
      this._showToast(`Only ${DL.DW_MAX_ITEMS} items fit. ${parts.length - Math.max(0, room)} left out.`);
    f.value = "";
    this._haptic("selection");
    this._queueRender(true);
    return true;
  }

  // Enter in a list's fields (panel/index.js keydown): in the add field with text it adds the
  // item instead of sending the form; in a row it moves on to the add field. True when handled.
  _dwEnter(event) {
    const t = event.target;
    const s = this._sheet;
    if (!t?.closest?.("#sheet") || !Array.isArray(s?.items)) return false;
    if (t.hasAttribute?.("data-dw-new") && DW_NEW_FIELDS.has(t.name) && !t.hasAttribute("data-dw-legacy")) {
      if (!t.value.trim()) return false;
      event.preventDefault();
      this._dwAddTyped(s);
      return true;
    }
    if (/^dw-item-/.test(t.name || "")) {
      event.preventDefault();
      this.shadowRoot?.querySelector("#sheet [data-dw-new]")?.focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  // The list editor: one row per item (its text, up, down, remove; real buttons with the item in
  // their names), then the field that adds items. `input`: that field's name.
  _dwListEditor(s, { input, label, placeholder }) {
    const items = s.items || [];
    const n = items.length;
    const full = n >= DL.DW_MAX_ITEMS;
    const rows = items
      .map((it, i) => {
        const name = DL.dwItemClean(it.text) || `item ${i + 1}`;
        const btn = (action, dir, icon, aria, off) =>
          `<button type="button" class="iconbtn dwib" data-act="dw" data-action="${action}" data-id="${esc(it.key)}"${dir ? ` data-value="${dir}"` : ""} aria-label="${esc(aria)}" ${off ? "disabled" : ""}><ha-icon icon="${icon}" aria-hidden="true"></ha-icon></button>`;
        return `<li class="dwitem${it.done ? " done" : ""}"><input type="text" name="dw-item-${esc(it.key)}" value="${esc(it.text)}" maxlength="${DL.DW_ITEM_LEN}" autocomplete="off" enterkeyhint="next" aria-label="Item ${i + 1} of ${n}${it.done ? ", done" : ""}"><span class="dwibs">${btn("item-move", "-1", "mdi:arrow-up", `Move ${name} up`, i === 0)}${btn("item-move", "1", "mdi:arrow-down", `Move ${name} down`, i === n - 1)}${btn("item-remove", "", "mdi:close", `Remove ${name}`, false)}</span></li>`;
      })
      .join("");
    const list = n ? `<ol class="dwitems" aria-label="${esc(label)}">${rows}</ol>` : "";
    const add = `<div class="dwadd"><input type="text" name="${esc(input)}" data-dw-new maxlength="1400" placeholder="${esc(full ? `${DL.DW_MAX_ITEMS} items is the most` : n ? "Add another" : placeholder)}" autocomplete="off" enterkeyhint="${n ? "enter" : "go"}" aria-label="${esc(n ? "Add another item" : "Add an item")}" ${full ? "disabled" : ""}><button type="button" class="btn small dwaddb" data-act="dw" data-action="item-add" ${full ? "disabled" : ""}><ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>Add</button></div>`;
    const hint = `<p class="sub dwitemhint">${n ? `${n} of ${DL.DW_MAX_ITEMS} · ` : ""}Enter adds it; commas make several.</p>`;
    return `<div class="dwlist-ed"><div class="dwq dwlabel">${esc(label)} <small>Optional</small></div>${list}${add}${hint}</div>`;
  }

  // "Left from last time" (deep_work_suggestions): read beside today's deep work while nothing
  // runs, at most every 5 minutes, and again after a reflection. Unknown to an older integration:
  // the row stays away.
  _dwLoadSugg(force = false) {
    const s = (this._dwS ||= {});
    if (!this._hass || s.suggReading || s.suggOffGen === this._connGen) return null;
    if (!force && s.sugg && Date.now() - s.sugg.at < 5 * 60_000) return null;
    s.suggReading = this._send({ type: "sol_habits/deep_work_suggestions" })
      .then(
        (r) => {
          const items = (Array.isArray(r?.items) ? r.items : [])
            .filter((x) => x && DL.dwItemClean(x.text))
            .slice(0, 6);
          s.sugg = { items, at: Date.now() };
          // The start sheet opened before the first answer: filled once, then kept for the visit.
          const sh = this._sheet;
          if (sh?.kind === "dw-start" && sh.sugg == null) {
            sh.sugg = items;
            this._queueRender(true);
          }
        },
        (error) => {
          if (this._chatUnknown(error) && this._dashOkGen != null && this._dashOkGen === this._connGen)
            s.suggOffGen = this._connGen;
        },
      )
      .finally(() => {
        s.suggReading = null;
      });
    return s.suggReading;
  }

  // A write that may carry checklist keys: when the integration refuses it as Home Assistant does for
  // keys it doesn't know (`fallback(error)` answers the message to send instead, or null), the
  // same change goes once more without them. The toast and haptic follow the write that counted.
  async _dwRunCompat(key, msg, fallback, successText, opts = {}) {
    const { onResult = null, haptic = "success", okError = null } = opts;
    let alt = null;
    const finish = (r) => {
      onResult?.(r);
      const t = typeof successText === "function" ? successText(r) : successText;
      // A string, or { text, action } for a toast with a button (Retry).
      if (t && typeof t === "object") this._showToast(t.text, t.action || null);
      else if (t) this._showToast(t);
      if (haptic) this._haptic(haptic);
    };
    const ok = await this._run(key, msg, null, {
      ...opts,
      haptic: null,
      okError: (e) => {
        alt = fallback ? fallback(e) : null;
        return alt ? true : Boolean(okError?.(e));
      },
      onResult: (r) => {
        if (!alt) finish(r);
      },
    });
    if (!ok || !alt) return ok;
    return this._run(key, alt, null, { ...opts, haptic: null, onResult: finish });
  }

  // The fallback for `items` (or `checked`) an older integration refuses: remembered for this
  // connection, so the next write leaves them out from the start.
  _dwRefused(e) {
    if (e?.code !== "invalid_format") return false;
    (this._dwS ||= {}).noItemsGen = this._connGen;
    return true;
  }

  // Items whose Vikunja task couldn't be made (task_state "failed"): Sol tries them again
  // (deep_work_tasks_retry) and answers the session.
  _dwRetryTasks(id) {
    this._dwSeq = (this._dwSeq || 0) + 1;
    return this._run("dw-items", { type: "sol_habits/deep_work_tasks_retry", session_id: id }, null, {
      needsFresh: false,
      early: true,
      failText: "Couldn't try Vikunja again.",
      retry: () => this._dwRetryTasks(id),
      onResult: (session) => {
        if (session?.id) this._dwPatch(session);
        const line = DL.dwLeftLine(DL.dwItems(session));
        this._showToast(
          DL.dwItems(session).some((it) => !it.done && it.task_state === "failed")
            ? "Vikunja still couldn't take them."
            : line || "Added to Vikunja.",
        );
      },
    });
  }

  // Replaces a session's list (deep_work_items): the running card's ticks, Add item, a session's
  // form. An integration without the command: the list is kept as the intention line instead.
  _dwSaveItems(
    x,
    rows,
    { words = null, failText = "Couldn't save the list.", onFail = null, haptic = "success" } = {},
  ) {
    const items = rows
      .map((it) => ({
        ...(it.id && !String(it.id).startsWith("pending") ? { id: it.id } : {}),
        text: DL.dwItemClean(it.text),
        ...(it.source_task_id != null ? { source_task_id: it.source_task_id } : {}),
        done: Boolean(it.done),
      }))
      .filter((it) => it.text);
    this._dwSeq = (this._dwSeq || 0) + 1;
    const msg = { type: "sol_habits/deep_work_items", session_id: x.id, items };
    const fallback = (e) => {
      if (!this._chatUnknown(e)) return null;
      (this._dwS ||= {}).noItemsCmdGen = this._connGen;
      return {
        type: "sol_habits/deep_work_session",
        session_id: x.id,
        intention: DL.dwJoinItems(items) || null,
      };
    };
    return this._dwRunCompat("dw-items", msg, fallback, words, {
      needsFresh: false,
      early: true,
      haptic,
      failText,
      onFail,
      onResult: (session) => {
        if (session?.id) this._dwPatch(session);
      },
    });
  }

  // A tick on the running card: drawn at once, sent in tap order (one at a time, each with the
  // whole list as it stands then), put back if Sol refuses.
  _dwTickItem(id, done) {
    const a = this._dwDay()?.active;
    if (!a || a.id === "pending" || !id) return;
    const it = (a.items || []).find((x) => x.id === id);
    if (!it) return;
    const want = done == null ? !it.done : done;
    const was = it.done;
    this._dwSeq = (this._dwSeq || 0) + 1;
    const patch = (v) => {
      const cur = this._dwDay()?.active;
      if (!cur || cur.id !== a.id) return;
      this._dwPatch({ ...cur, items: (cur.items || []).map((x) => (x.id === id ? { ...x, done: v } : x)) });
    };
    patch(want);
    this._haptic("selection");
    const n = (this._dwTickN = (this._dwTickN || 0) + 1);
    this._dwTickQ = (this._dwTickQ || Promise.resolve()).then(async () => {
      const cur = this._dwDay()?.active;
      if (!cur || cur.id !== a.id) return;
      const rows = DL.dwItems(cur);
      const ok = await this._dwSaveItems(cur, rows, {
        haptic: null,
        failText: "Couldn't save that tick.",
        onFail: () => patch(was),
      });
      // A newer tick is on its way: its answer is the one to show.
      if (ok && n !== this._dwTickN) this._dwSeq = (this._dwSeq || 0) + 1;
    });
    return this._dwTickQ;
  }

  // Add item on the running card (a one-field sheet): what was typed joins the list at its end.
  async _dwQuickAdd(form) {
    const s = this._sheet;
    if (s?.kind !== "dw-add") return;
    const x = this._dwFind(s.id);
    if (!x || !x.running) {
      this._closeSheet();
      return this._showToast("That session has stopped. Add items from its reflection or Sessions.");
    }
    const have = DL.dwItems(x);
    const parts = DL.dwSplitItems(
      form.querySelector('[name="dw-add-text"]')?.value || "",
      Number.MAX_SAFE_INTEGER,
    );
    if (!parts.length) return this._showToast("Type an item first.");
    const room = DL.DW_MAX_ITEMS - have.length;
    if (room <= 0) return this._showToast(`${DL.DW_MAX_ITEMS} items is the most a session holds.`);
    const rows = [
      ...have,
      ...parts.slice(0, room).map((text) => ({ text, source_task_id: null, done: false })),
    ];
    const ok = await this._dwSaveItems(x, rows, {
      words:
        parts.length > room
          ? `Added ${room}. ${DL.DW_MAX_ITEMS} items is the most.`
          : parts.length > 1
            ? `${parts.length} items added`
            : "Item added",
      failText: "Couldn't add that.",
    });
    if (ok && this._sheet === s) this._closeSheet();
    return ok;
  }

  // ---- Writes -----------------------------------------------------------------------------

  // Start: the card shows the session running at once (its clock from this tap), and Sol's own
  // copy replaces it when the answer lands. A session already running (focus mode) is answered
  // unchanged, and the card simply shows that one.
  async _dwStart(list = null) {
    if (this._busy.has("dw")) return;
    // A list of items ({ text, source_task_id }); a string (older callers) is split on commas.
    const items = (Array.isArray(list) ? list : DL.dwSplitItems(list || "").map((text) => ({ text })))
      .map((x) => ({ text: DL.dwItemClean(x.text), source_task_id: x.source_task_id ?? null }))
      .filter((x) => x.text)
      .slice(0, DL.DW_MAX_ITEMS);
    const intention = DL.dwJoinItems(items) || null;
    // Only the start sheet: Retry on a failed start (a toast over whatever is open by then) must
    // never close another sheet or page, nor what was typed in it.
    if (this._sheet?.kind === "dw-start") this._closeSheet();
    if (intention)
      this._writePref(
        "dw-intents",
        JSON.stringify(DL.dwRememberIntention(this._dwSavedIntentions(), intention)),
      );
    const s = (this._dwS ||= {});
    const before = s.data;
    this._dwSeq = (this._dwSeq || 0) + 1;
    if (before && !before.active) {
      const now = new Date().toISOString();
      const rows = items.map((x, i) => ({
        id: `pending-${i}`,
        position: i,
        text: x.text,
        done: false,
        done_at: null,
        source_task_id: x.source_task_id,
        task_id: null,
        task_state: null,
      }));
      s.data = {
        ...before,
        active: {
          id: "pending",
          local_date: before.day,
          started_at: now,
          ended_at: null,
          running: true,
          minutes: 0,
          counted_minutes: 0,
          intention,
          items: rows,
          intention_credit: null,
          start_source: "app",
          reflected: false,
          needs_end_time: false,
        },
      };
      this._queueRender(true);
    }
    const wire = items.map((x) => ({
      text: x.text,
      ...(x.source_task_id != null ? { source_task_id: x.source_task_id } : {}),
    }));
    const base = {
      type: "sol_habits/deep_work_action",
      action: "start",
      ...(intention ? { intention } : {}),
    };
    // An older integration refuses `items`: the same start again with the intention only.
    const msg = wire.length && !this._dwItemsOff() ? { ...base, items: wire } : base;
    const what = DL.dwFirstMore(items);
    const ok = await this._dwRunCompat(
      "dw",
      msg,
      (e) => (msg.items && this._dwRefused(e) ? base : null),
      null,
      {
        needsFresh: false,
        early: true,
        haptic: "medium",
        failText: "Couldn't start deep work.",
        retry: () => this._dwStart(items),
        onFail: () => {
          if (s.data?.active?.id === "pending") s.data = before;
        },
        onResult: (result) => {
          this._dwSeq = (this._dwSeq || 0) + 1;
          this._dwTake(result);
          if (result && result.changed === false)
            this._showToast("A session was already running. It carries on.");
          else this._showToast(what ? `Deep work started: ${what}` : "Deep work started");
        },
      },
    );
    return ok;
  }

  // Stop: the clock freezes at once ("Stopping…"); then a session of 15 minutes or more opens
  // its reflection, and a shorter one says it won't count and offers to delete it. `earlier`
  // ("Stopped earlier…" on a long session): the end-time sheet first, then the reflection.
  async _dwStop({ earlier = false } = {}) {
    if (this._busy.has("dw") || this._dwStopping) return;
    // What the card showed: a session from an earlier habit day was stopped by Sol at 4 AM.
    const shown = this._dwDay()?.active || null;
    this._dwStopping = true;
    this._dwSeq = (this._dwSeq || 0) + 1;
    this._queueRender(true);
    const ok = await this._run("dw", { type: "sol_habits/deep_work_action", action: "stop" }, null, {
      needsFresh: false,
      early: true,
      failText: "Couldn't stop deep work.",
      retry: () => this._dwStop({ earlier }),
      onFail: () => {
        this._dwStopping = false;
      },
      onResult: (result) => {
        this._dwStopping = false;
        this._dwSeq = (this._dwSeq || 0) + 1;
        this._dwTake(result);
        const x = result?.session;
        const min = Number(result?.minimum_session_minutes) || 15;
        const today = result?.current_day || result?.day;
        if (!x && shown && shown.id !== "pending" && today && shown.local_date && shown.local_date < today)
          return this._dwStoppedAtRollover(shown);
        if (!x) return this._showToast("Nothing was running. It may have been stopped with focus mode.");
        if (result.changed === false && x.reflected)
          return this._showToast("That session was already stopped.");
        if (earlier && result.changed !== false && !x.needs_end_time) {
          // The reflection, with its end time over it: Back from the end time lands on it.
          this._dwOpenReflect(x);
          return this._dwOpenEnd(x, { earlier: true });
        }
        if ((Number(x.minutes) || 0) >= min) return this._dwOpenReflect(x);
        this._showToast(`${DL.dwFmt(x.minutes)} is too short to count (${min} min minimum).`, {
          label: "Delete it",
          run: () => this._dwDelete(x),
        });
      },
    });
    if (!ok) this._dwStopping = false;
    this._queueRender(true);
    return ok;
  }

  // The card still showed a session from before the 4 AM rollover, which Sol had already stopped
  // there: yesterday is read again and that session's "when did it end" sheet opens.
  async _dwStoppedAtRollover(shown) {
    this._showToast("It ran past 4 AM, so Sol stopped it. Set when it ended.");
    await this._dwPrevEnsure(true);
    if (this._sheet) return;
    const x = this._dwFind(shown.id);
    if (x) return this._dwShow({ kind: "dw-edit", mode: "end", id: x.id, day: x.local_date });
    // Not found there (deleted, or the read failed): that day's list, where it can be fixed.
    if (shown.local_date) {
      this._dwLoadDay(shown.local_date, true);
      this._dwShow({ kind: "dw-day", day: shown.local_date });
    }
  }

  _dwReflectSheetFor(session) {
    return {
      kind: "dw-reflect",
      id: session.id,
      session,
      focus: session.focus_rating || null,
      prod: session.productivity_rating || null,
      met: session.intention_met || null,
      note: null,
      // The ticks as Sol has them (an item ticked on the card arrives ticked).
      checked: DL.dwItems(session)
        .filter((x) => x.done && x.id)
        .map((x) => String(x.id)),
    };
  }

  _dwOpenReflect(session) {
    return this._dwShow(this._dwReflectSheetFor(session));
  }

  // A stopped session's end time, as a view over the reflection it came from ("Stopped
  // earlier…", the reflection's "Change"): Back and Save both return to the reflection, so neither
  // leaves a dead end.
  _dwOpenEnd(session, { earlier = false } = {}) {
    return this._dwShow({ kind: "dw-edit", mode: "end", id: session.id, day: session.local_date, earlier });
  }

  // A session with a checklist is reflected with its ticks (`checked`), not Yes / Partly /
  // No (Sol works that out). Without one, or with an integration that has no lists, as before.
  _dwReflectItems(x) {
    if (this._dwS?.noItemsCmdGen === this._connGen) return [];
    return DL.dwItems(x).filter((it) => it.id);
  }

  async _dwReflect(form) {
    const s = this._sheet;
    if (s?.kind !== "dw-reflect") return;
    const x = this._dwFind(s.id) || s.session || {};
    const items = this._dwReflectItems(x);
    if (!s.focus || !s.prod || (!items.length && !s.met))
      return this._showToast(
        items.length ? "Pick focus and productivity." : "Pick focus, productivity and whether you finished.",
      );
    const text = String(form.querySelector('[name="dw-accomplished"]')?.value || "")
      .trim()
      .slice(0, 2000);
    const ids = new Set(items.map((it) => String(it.id)));
    const checked = (s.checked || []).filter((id) => ids.has(id));
    const base = {
      type: "sol_habits/deep_work_reflect",
      session_id: s.id,
      focus_rating: s.focus,
      productivity_rating: s.prod,
      ...(text ? { accomplished: text } : {}),
    };
    const msg = items.length ? { ...base, checked } : { ...base, intention_met: s.met };
    // An older integration refuses `checked`: Yes / Partly / No from the ticks instead.
    const fallback = (e) =>
      items.length && this._dwRefused(e)
        ? { ...base, intention_met: DL.dwMetFromChecks(checked.length, items.length) }
        : null;
    this._dwSeq = (this._dwSeq || 0) + 1;
    const edit = Boolean(s.session?.reflected);
    const said = edit ? "Reflection updated" : "Reflection saved. It counts in full now.";
    const ok = await this._dwRunCompat(
      "dw-reflect",
      msg,
      fallback,
      (session) => {
        // What became of the items left unticked (Vikunja tasks, made by Sol).
        const after = DL.dwItems(
          session?.items
            ? session
            : {
                items: items.map((it) => ({
                  ...it,
                  done: checked.includes(String(it.id)),
                  task_state: "created",
                })),
              },
        );
        const line = items.length ? DL.dwLeftLine(after) : "";
        // Sol gave up on a task (Vikunja refused it): Retry asks it to try again.
        const failed = after.some((it) => !it.done && it.task_state === "failed");
        return {
          text: line ? `${said} ${line}` : said,
          action:
            failed && session?.id ? { label: "Retry", run: () => this._dwRetryTasks(session.id) } : null,
        };
      },
      {
        needsFresh: false,
        early: true,
        failText: "Couldn't save the reflection.",
        onResult: (session) => {
          if (session?.id) this._dwPatch(session);
          // The items left over are next time's suggestions.
          if (items.length && this._dwS) {
            this._dwS.sugg = null;
            this._dwLoadSugg(true);
          }
        },
      },
    );
    // The view goes only once Sol has it, so nothing typed is lost on a failure: back to the
    // list it was opened from, else the page closes.
    if (ok && this._sheet === s && s.kind === "dw-reflect") {
      if (s.stack?.length) {
        this._dwPop(s);
        this._queueRender(true);
      } else this._closeSheet();
    }
    return ok;
  }

  async _dwSaveEdit(form) {
    const s = this._sheet;
    if (s?.kind !== "dw-edit") return;
    const val = (name) => String(form.querySelector(`[name="${name}"]`)?.value || "").trim();
    const x = s.id ? this._dwFind(s.id) : null;
    if (s.id && !x) return this._showToast("That session isn't here any more. Pull to refresh.");
    // The list (rows and what is still typed), unless this session keeps its single line.
    const listed = s.mode !== "end" && Array.isArray(s.items) && !this._dwEditLegacy(s, x);
    const rows = listed ? this._dwCollect(s) : null;
    const changed =
      listed && rows.map((it) => `${it.id || ""}:${it.text}`).join("\n") !== (s.items0 || []).join("\n");
    // The intention line: typed in the single field, or the list joined (old integrations keep it).
    const line = listed ? DL.dwJoinItems(rows) || null : val("dw-int") || null;
    let msg;
    if (s.mode === "end") {
      const w = DL.dwWindow({ start: new Date(x.started_at), end: val("dw-end") });
      if (w.error) return this._showToast(w.error);
      msg = { type: "sol_habits/deep_work_session", session_id: x.id, ended_at: w.ended_at };
    } else if (s.mode === "edit" && x.running) {
      const st = DL.dwOnDay(x.local_date, val("dw-start"));
      if (!st || st.getTime() > Date.now() + 60_000) return this._showToast("That start is still to come.");
      msg = {
        type: "sol_habits/deep_work_session",
        session_id: x.id,
        started_at: DL.dwIso(st),
        ...(listed ? {} : { intention: line }),
      };
    } else {
      const w = DL.dwWindow({
        day: s.mode === "log" ? s.day : x.local_date,
        start: val("dw-start"),
        end: val("dw-end"),
      });
      if (w.error) return this._showToast(w.error);
      msg = {
        type: "sol_habits/deep_work_session",
        started_at: w.started_at,
        ended_at: w.ended_at,
        ...(x ? { session_id: x.id } : {}),
      };
      // A logged session carries its list; an edited one sends its list on its own below.
      if (s.mode === "log") {
        if (line) msg.intention = line;
        if (listed && rows.length)
          msg.items = rows.map((it) => ({
            text: it.text,
            ...(it.source_task_id != null ? { source_task_id: it.source_task_id } : {}),
          }));
      } else if (!listed) msg.intention = line;
    }
    if (msg.intention === null && s.mode === "log") delete msg.intention;
    this._dwSeq = (this._dwSeq || 0) + 1;
    const words =
      s.mode === "log"
        ? "Session logged"
        : s.mode === "end"
          ? x.needs_end_time
            ? "End time set. It counts now."
            : "End time set"
          : "Session updated";
    // The list of an existing session goes after its times (deep_work_items keeps each item's
    // link to its Vikunja task); the toast waits for it.
    const more = Boolean(x && changed && s.mode !== "log");
    const ok = await this._dwRunCompat(
      "dw-edit",
      msg.items && !this._dwItemsOff() ? msg : dwWithout(msg, "items"),
      (e) => (msg.items && this._dwRefused(e) ? dwWithout(msg, "items") : null),
      more ? null : words,
      {
        needsFresh: false,
        early: true,
        failText: s.mode === "log" ? "Couldn't log the session." : "Couldn't save the session.",
        onResult: (session) => {
          if (session?.id) this._dwPatch(session);
        },
      },
    );
    if (!ok) return false;
    if (more) {
      const fresh = this._dwFind(x.id) || x;
      const done = await this._dwSaveItems(fresh, rows, {
        words,
        failText: "The times were saved, but the list wasn't.",
      });
      if (!done) return false;
    }
    const day = s.day;
    // Yesterday's copy (the never-stopped note) is read again, as is the day the view showed.
    if (s.mode === "end" || (x && x.local_date !== this._dwDay()?.day)) this._dwPrevEnsure(true);
    if (day && day !== this._dwDay()?.day) this._dwLoadDay(day, true);
    if (this._sheet !== s || s.kind !== "dw-edit") return true;
    // Opened from a reflection (Stopped earlier…, Change): back to it, with the new end.
    if (s.stack?.[s.stack.length - 1]?.kind === "dw-reflect") this._dwPop(s);
    // Otherwise back to that day's list, where the change shows.
    else if (s.dwPage) this._dwToDay(s, day);
    else this._closeSheet();
    this._queueRender(true);
    return true;
  }

  async _dwDelete(x, { back = null } = {}) {
    this._dwSeq = (this._dwSeq || 0) + 1;
    const ok = await this._run(
      "dw-edit",
      { type: "sol_habits/deep_work_session", session_id: x.id, delete: true },
      "Session deleted",
      {
        needsFresh: false,
        early: true,
        failText: "Couldn't delete the session.",
        onResult: () => this._dwPatch(x, { drop: true }),
      },
    );
    if (ok && x.local_date !== this._dwDay()?.day) this._dwLoadDay(x.local_date, true);
    if (ok && back && !this._sheet) this._openSheet(back);
    this._queueRender(true);
    return ok;
  }

  // ---- The reminders' links (/sol?reflect=deep-work, and /sol?list=deep-work for one that just started)

  // Listens for Home Assistant's own navigation (location-changed) and the browser's (popstate)
  // while the panel is on the page.
  _dwWatchLink(on) {
    if (on) {
      if (!this._dwOnLocation) this._dwOnLocation = () => this._dwCheckLink();
      window.addEventListener("location-changed", this._dwOnLocation);
      window.addEventListener("popstate", this._dwOnLocation);
      this._dwCheckLink();
    } else if (this._dwOnLocation) {
      window.removeEventListener("location-changed", this._dwOnLocation);
      window.removeEventListener("popstate", this._dwOnLocation);
    }
  }

  // Takes ?reflect=deep-work off the address (a reload must not open it again) and acts on it
  // once fresh deep work data is in.
  _dwCheckLink() {
    let link;
    try {
      link = DL.dwLink(location.search);
    } catch (_) {
      return;
    }
    if (!link.reflect) return;
    this._dwLinkList = Boolean(link.list);
    try {
      history.replaceState(history.state, "", `${location.pathname}${link.search}${location.hash}`);
    } catch (_) {
      /* a sandboxed frame; the flag below still runs once */
    }
    this._dwLinkPending = true;
    this._dwLinkRun();
  }

  _dwLinkRun() {
    if (!this._dwLinkPending) return;
    const s = this._dwS;
    if (s?.missing) {
      this._dwLinkPending = false;
      return;
    }
    // Only Sol's fresh answer: a saved copy may list a reflection already given elsewhere.
    if (!s?.data || s.cached) {
      if (this._hass && !s?.reading) this._dwRead();
      return;
    }
    this._dwLinkPending = false;
    const list = this._dwLinkList;
    this._dwLinkList = false;
    // Today is Plan's Today page; _planGo opens it from another tab or another Plan page.
    if (!this._onTodayPage()) this._planGo("today");
    // ?list=deep-work: the running session's add-items sheet.
    // With nothing running any more, or an integration too old for lists, just the card.
    if (list) {
      const active = s.data.active;
      if (active && active.id !== "pending" && !this._dwItemsOff())
        return this._openSheet({ kind: "dw-add", id: active.id });
      return this._dwShowCard();
    }
    const x = (s.data.needs_reflection || [])[0];
    if (x) return this._dwOpenReflect(x);
    this._dwShowCard();
  }

  // Brings Today's Deep work card into view (a link with nothing to reflect on).
  _dwShowCard() {
    if (!this._onTodayPage()) this._planGo("today");
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const root = this.shadowRoot;
        const card = root?.querySelector('#content > [data-sec="dw"] .dwc');
        const scroller = root?.querySelector(".scroller");
        if (!card || !scroller) return;
        const bar = root.querySelector("#navbar")?.offsetHeight || 0;
        const top =
          scroller.scrollTop +
          card.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top -
          bar -
          12;
        scroller.scrollTo({ top: Math.max(0, top), behavior: this._reduceMotion() ? "auto" : "smooth" });
        card.querySelector("#dw-h")?.setAttribute("tabindex", "-1");
        card.querySelector("#dw-h")?.focus({ preventScroll: true });
      }),
    );
  }

  // ---- Sheets -----------------------------------------------------------------------------

  _renderDwSheet() {
    const s = this._sheet;
    if (s.kind === "dw-start") return this._dwStartSheet();
    if (s.kind === "dw-reflect") return this._dwReflectSheet(s);
    if (s.kind === "dw-day") return this._dwDaySheet(s);
    if (s.kind === "dw-edit") return this._dwEditSheet(s);
    if (s.kind === "dw-add") return this._dwAddSheet(s);
    return "";
  }

  // The phone's own list of intentions (newest first), kept beside the sessions Sol has loaded.
  _dwSavedIntentions() {
    try {
      const list = JSON.parse(this._readPref("dw-intents", "[]"));
      return Array.isArray(list) ? list : [];
    } catch (_) {
      return [];
    }
  }

  _dwRecentIntentions() {
    const s = this._dwS || {};
    const days = [s.data, s.prev, ...Object.values(this._dwDays || {}).map((x) => x.data)];
    const sessions = days.flatMap((d) => [d?.active, ...(d?.sessions || [])]).filter(Boolean);
    return DL.dwRecentIntentions(sessions, this._dwSavedIntentions(), 4);
  }

  _dwStartSheet() {
    const s = this._sheet;
    s.items ||= [];
    const d = this._dwDay();
    // Whole minutes as the card shows them, so 89.6 of 90 leaves "1 min", not "0 min".
    const left = d ? Math.max(0, (Number(d.target_minutes) || 0) - DL.dwWhole(d.counted_minutes)) : 0;
    const line = d
      ? left
        ? `${DL.dwFmt(left)} to today's target · an A needs ${DL.dwFmt(d.stretch_minutes)}`
        : `Target reached · an A needs ${DL.dwFmt(d.stretch_minutes)}`
      : "";
    // "Left from last time" (unticked items whose Vikunja task is still open): a tap adds
    // one, linked to its task. Then recent intentions: a tap adds their items. Start still starts.
    const sugg = this._dwItemsOff() ? [] : DL.dwFreshSuggestions(s.sugg || [], s.items);
    const left2 = sugg.length
      ? `<div class="dwrecent dwleft" role="group" aria-labelledby="dw-left-l"><div class="dwsugl" id="dw-left-l">Left from last time</div>${sugg.map((x) => `<button type="button" class="chip dwchip" data-act="dw" data-action="suggest" data-text="${esc(x.text)}" data-task="${esc(x.task_id ?? "")}" aria-label="Add ${esc(x.text)}"><ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon><span>${esc(x.text)}</span></button>`).join("")}</div>`
      : "";
    const recent = this._dwRecentIntentions();
    const chips = recent.length
      ? `<div class="dwrecent" role="group" aria-label="Recent intentions">${recent.map((t) => `<button type="button" class="chip dwchip" data-act="dw" data-action="intent" data-text="${esc(t)}" aria-label="Use ${esc(DL.dwFirstMore(DL.dwSplitItems(t)) || t)}"><span>${esc(t)}</span></button>`).join("")}</div>`
      : "";
    const editor = this._dwItemsOff()
      ? `<label class="field dwfield stack"><span>Your intention <small>Optional</small></span><input type="text" name="dw-intention" data-dw-new data-dw-legacy maxlength="300" placeholder="One line, like Problem set 6" autocomplete="off" enterkeyhint="go"></label>`
      : this._dwListEditor(s, {
          input: "dw-intention",
          label: "What you'll get done",
          placeholder: "Problem set 6, email the professor",
        });
    return `<h3 id="sheet-title">What will you work on?</h3>${line ? `<p>${esc(line)}</p>` : ""}
      <form data-form="dw-start"><div class="card">${editor}${left2}${chips}</div>
      <p class="sub dwhint">Sessions under 15 minutes don't count. Stop it here, or by ending focus mode if that started it.</p>
      <div class="actions"><button class="btn primary" type="submit"><ha-icon icon="mdi:play" aria-hidden="true"></ha-icon>Start</button><button class="btn" type="button" data-act="close">Cancel</button></div></form>`;
  }

  // Add item while a session runs: one field (commas make several), Add saves.
  _dwAddSheet(s) {
    const x = this._dwFind(s.id);
    const n = DL.dwItems(x).length;
    return `<h3 id="sheet-title">Add to this session</h3><p>${n ? `${n} item${n === 1 ? "" : "s"} so far. ` : ""}Commas make several items.</p>
      <form data-form="dw-add"><div class="card"><label class="field dwfield stack"><span>Item</span><input type="text" name="dw-add-text" maxlength="1400" placeholder="Like email the professor" autocomplete="off" enterkeyhint="done" required></label></div>
      <div class="actions"><button class="btn primary" type="submit" ${this._busy.has("dw-items") ? "disabled" : ""}><ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>Add</button><button class="btn" type="button" data-act="close">Cancel</button></div></form>`;
  }

  // One 1-to-5 scale: five 44 px buttons as a radio group; the picked one's anchor shows under it.
  _dwScale(key, label, anchors, value) {
    const id = `dw-${key}-l`;
    const buttons = anchors
      .map((a, i) => {
        const n = i + 1;
        const on = value === n;
        return `<button type="button" class="dwpick${on ? " on" : ""}" role="radio" aria-checked="${on}" data-act="dw" data-action="rate" data-scale="${key}" data-value="${n}" aria-label="${n}, ${esc(a)}">${n}</button>`;
      })
      .join("");
    const anchor = value
      ? `<span class="dwanchor on"><b>${value}</b> ${esc(anchors[value - 1])}</span>`
      : `<span class="dwanchor">1 ${esc(anchors[0].toLowerCase())} · 5 ${esc(anchors[4].toLowerCase())}</span>`;
    return `<div class="dwscale"><div class="dwq" id="${id}">${esc(label)}</div><div class="dwpicks" role="radiogroup" aria-labelledby="${id}">${buttons}</div>${anchor}</div>`;
  }

  _dwReflectSheet(s) {
    const x = this._dwFind(s.id) || s.session;
    const when =
      x.local_date && x.local_date !== this._dwDay()?.day
        ? `${DL.relativeDay(x.local_date, this._dwDay()?.day || DL.habitDay())} · `
        : "";
    // A session may have run on after the work stopped: "Change" at the end of its time range
    // (the range already says when it ended), one tap from fixing. Every finished
    // session has it.
    const change =
      x.ended_at && !x.running
        ? ` · <button type="button" class="link-inline dwchange" data-act="dw" data-action="change-end" aria-label="Change when it ended">Change</button>`
        : "";
    const paged = this._pageHasHead(s);
    // A checklist replaces Yes / Partly / No (Sol works it out from the ticks).
    const items = this._dwReflectItems(x);
    const ready = s.focus && s.prod && (items.length || s.met);
    const busy = this._busy.has("dw-reflect");
    // The page: Save in the header (disabled until the three answers are in), Back is Later.
    if (paged)
      this._dwPageHead(s, "How did it go?", {
        label: busy ? "Saving…" : "Save",
        submit: "dw-reflect-form",
        disabled: !ready || busy,
        aria: x.reflected ? "Save changes" : "Save reflection",
      });
    const head = `${paged ? "" : `<h3 id="sheet-title">How did it go?</h3>`}<p class="dwmeta${change ? " dwch" : ""}"><span>${esc(when)}${esc(DL.dwRange(x))} · ${esc(DL.dwFmt(x.minutes))}</span>${change}</p>`;
    const half = x.reflected
      ? ""
      : `<p class="dwhalf"><ha-icon icon="mdi:scale-balance" aria-hidden="true"></ha-icon><span>Until you reflect, this session counts half its time.</span></p>`;
    const met = DW_MET.map(([v, label]) => {
      const on = s.met === v;
      return `<button type="button" class="dwmet${on ? " on" : ""}" role="radio" aria-checked="${on}" data-act="dw" data-action="rate" data-scale="met" data-value="${v}">${label}</button>`;
    }).join("");
    const intention = x.intention
      ? `<div class="dwintent well"><span class="eyebrow">You set out to</span><span>${esc(x.intention)}</span></div>`
      : "";
    const ticked = new Set(s.checked || []);
    const checklist = items.length
      ? `<div class="dwscale dwchk"><div class="dwq" id="dw-chk-l">What did you finish?</div><p class="sub dwchk-n" id="dw-chk-n">Anything left unticked goes to your Vikunja Inbox.</p><ul class="dwchecks" aria-labelledby="dw-chk-l" aria-describedby="dw-chk-n">${items
          .map((it) => {
            const id = String(it.id);
            const on = ticked.has(id);
            return `<li><label class="dwck${on ? " done" : ""}"><input type="checkbox" name="dw-chk-${esc(id)}" data-act="dw" data-action="check" data-id="${esc(id)}" ${on ? "checked" : ""}><span>${esc(it.text)}</span></label></li>`;
          })
          .join("")}</ul></div>`
      : "";
    // While Save can't be pressed, a line under the note says what it still needs (the last thing
    // on the page, so its length never moves a control).
    const need = [
      !s.focus && "focus",
      !s.prod && "productivity",
      !items.length && !s.met && "whether you finished",
    ].filter(Boolean);
    const needLine = `<p class="sub dwneed" role="status">${need.length ? `Still needed to save: ${esc(need.length > 1 ? `${need.slice(0, -1).join(", ")} and ${need[need.length - 1]}` : need[0])}.` : busy ? "Saving…" : "Ready to save."}</p>`;
    const note = s.note != null ? s.note : x.accomplished || "";
    const foot = paged
      ? needLine
      : `<div class="actions"><button class="btn primary" type="submit" ${ready && !busy ? "" : "disabled"}>${busy ? "Saving…" : x.reflected ? "Save changes" : "Save reflection"}</button><button class="btn" type="button" data-act="close">Later</button></div>`;
    const metQ = items.length
      ? ""
      : `<div class="dwscale"><div class="dwq" id="dw-met-l">Did you finish what you set out to do?</div>${intention}<div class="dwmets" role="radiogroup" aria-labelledby="dw-met-l">${met}</div></div>`;
    return `${head}${half}<form id="dw-reflect-form" data-form="dw-reflect" class="dwreflect">
      ${checklist}
      ${this._dwScale("focus", "Focus", DW_FOCUS, s.focus)}
      ${this._dwScale("prod", "Productivity", DW_PRODUCTIVITY, s.prod)}
      ${metQ}
      <div class="card"><label class="field dwfield stack"><span>What did you get done? <small>Optional</small></span><textarea name="dw-accomplished" rows="3" maxlength="2000" placeholder="A line or two">${esc(note)}</textarea></label></div>
      ${foot}</form>`;
  }

  _dwDaySheet(s) {
    const today = this._dwDay()?.current_day || this._data?.habit_day?.current_day || DL.habitDay();
    const d = this._dwDayFor(s.day);
    const label = s.day === today ? "Today" : DL.relativeDay(s.day, today);
    const paged = this._pageHasHead(s);
    if (paged) this._dwPageHead(s, "Deep work");
    const closeRow = paged
      ? ""
      : `<div class="actions"><button class="btn" data-act="close">Close</button></div>`;
    const nav = `<div class="navrow dwnav"><button class="iconbtn" data-act="dw" data-action="day-nav" data-dir="-1" aria-label="Earlier day" ${s.day <= DL.addDays(today, -DW_BACK_DAYS) ? "disabled" : ""}><ha-icon icon="mdi:chevron-left"></ha-icon></button><b>${esc(label)}</b><button class="iconbtn" data-act="dw" data-action="day-nav" data-dir="1" aria-label="Later day" ${s.day >= today ? "disabled" : ""}><ha-icon icon="mdi:chevron-right"></ha-icon></button></div>`;
    let body = `${paged ? "" : `<h3 id="sheet-title">Deep work</h3>`}${nav}`;
    if (!d) {
      const err = this._dwDayErr?.[s.day];
      body += err
        ? `<div class="card empty">Couldn't load that day. <button class="link-inline" data-act="dw" data-action="day-retry" data-day="${esc(s.day)}">Try again</button></div>`
        : `<div class="card empty" role="status">Loading…</div>`;
      return body + closeRow;
    }
    const counted = Number(d.counted_minutes) || 0;
    const q = d.quality != null ? ` · quality ${Math.round(d.quality * 100)}%` : "";
    const trip = this._tvOn?.() ? this._tvNow().start_day : null;
    const scoreLine =
      trip && s.day >= trip
        ? "Not graded while away"
        : d.score != null
          ? `Score ${Math.round(d.score)}${q}`
          : d.graded
            ? `Counts in the grade at ${DL.dwFmt(d.target_minutes)}${q}`
            : `Not in that day's grade${q}`;
    const bar = DL.dwBar(d);
    body += `<div class="card dwsum"><div class="dwc-nums"><span class="dwc-v">${esc(DL.dwFmt(counted))}</span><span class="dwc-of">counted of ${esc(DL.dwFmt(d.target_minutes))}</span></div>
      <div class="dwbar" aria-hidden="true"><span class="progress candy c-grape"><i style="width:${Math.round(bar.p * 100)}%"></i></span><span class="dwmark" style="left:${(bar.target * 100).toFixed(1)}%"></span></div>
      <div class="sub">${esc(scoreLine)} · an A needs ${esc(DL.dwFmt(d.stretch_minutes))}</div></div>`;
    const list = [...(d.sessions || [])];
    if (d.active && !list.some((x) => x.id === d.active.id)) list.push(d.active);
    if (!list.length)
      body += `<div class="card empty">${s.day === today ? "No sessions yet today." : "No sessions that day."}</div>`;
    else body += `<div class="card list dwlist">${list.map((x) => this._dwRow(x, d)).join("")}</div>`;
    const hint = `<p class="sub dwhint">A session counts once it reaches ${Number(d.minimum_session_minutes) || 15} minutes; one you haven't reflected on counts half.</p>`;
    const log = `<button class="btn" data-act="dw" data-action="log" data-day="${esc(s.day)}"><ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>Log a past session</button>`;
    // The page: Log a past session under the list (not a sticky bar), then the hint.
    if (paged) return body + `<div class="dwlogrow">${log}</div>` + hint;
    return (
      body + hint + `<div class="actions">${log}<button class="btn" data-act="close">Close</button></div>`
    );
  }

  // One session in the day sheet: its time, length and intention; what it still needs (reflect,
  // an end time) as the button at the right; Edit opens the session's own sheet.
  _dwRow(x, d) {
    const min = Number(d.minimum_session_minutes) || 15;
    const len = x.running ? DL.dwFmt(DL.dwElapsed(x.started_at)) : DL.dwFmt(x.minutes);
    let state;
    let btn = "";
    if (x.running) {
      state = `<span class="dwtag run">Running</span>`;
    } else if (x.needs_end_time) {
      state = `<span class="dwtag bad">Never stopped · counts nothing yet</span>`;
      btn = `<button class="btn small primary" data-act="dw" data-action="end" data-id="${esc(x.id)}">Set end time</button>`;
    } else if ((Number(x.minutes) || 0) < min) {
      state = `<span class="dwtag">Under ${min} min · not counted</span>`;
    } else if (!x.reflected) {
      state = `<span class="dwtag warn">Counts half until you reflect</span>`;
      btn = `<button class="btn small primary" data-act="dw" data-action="reflect" data-id="${esc(x.id)}">Reflect</button>`;
    } else {
      state = `<button class="dwrefl" data-act="dw" data-action="reflect" data-id="${esc(x.id)}" aria-label="Reflection: ${esc(DL.dwReflectLine(x))}. Edit it">${esc(DL.dwReflectLine(x))}<ha-icon icon="mdi:pencil" aria-hidden="true"></ha-icon></button>`;
    }
    const src = DW_FOCUS_START.has(x.start_source)
      ? " · focus mode"
      : x.start_source === "manual"
        ? " · logged"
        : "";
    const done = x.accomplished ? `<div class="sub dwdone">${esc(x.accomplished)}</div>` : "";
    // Items Sol couldn't add to Vikunja, with Retry.
    const nFailed = DL.dwItems(x).filter((it) => !it.done && it.task_state === "failed").length;
    const failedLine = nFailed
      ? `<div class="sub dwfail">${nFailed} ${nFailed === 1 ? "item" : "items"} couldn't be added to Vikunja. <button class="link-inline" data-act="dw" data-action="tasks-retry" data-id="${esc(x.id)}">Retry</button></div>`
      : "";
    // The session's list, each item ticked or not (read as "done" / "not done").
    const items = DL.dwItems(x);
    const what = items.length
      ? `<ul class="dwrowitems">${items.map((it) => `<li class="${it.done ? "done" : ""}"><ha-icon icon="${it.done ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline"}" aria-hidden="true"></ha-icon><span><span class="dwsr">${it.done ? "Done: " : "Not done: "}</span>${esc(it.text)}</span></li>`).join("")}</ul>`
      : x.intention
        ? `<div class="sub">${esc(x.intention)}</div>`
        : "";
    return `<div class="row stack dwrow${x.running ? " running" : ""}"><div class="main"><div class="title">${esc(DL.dwRange(x))} <span class="dwlen">${esc(len)}</span></div>${what}<div class="sub">${state}<span class="dwsrc">${esc(src)}</span></div>${done}${failedLine}</div>
      <div class="rowbtns">${btn}<button class="btn small" data-act="dw" data-action="edit" data-id="${esc(x.id)}" aria-label="Edit the ${esc(DL.dwRange(x))} session">Edit</button></div></div>`;
  }

  // A session keeps its single "What it was for" line (no list) when the integration has no lists,
  // or when it was reflected without one: giving it a list would change how its reflection counts
  // (ticks instead of Yes / Partly / No).
  _dwEditLegacy(s, x) {
    if (this._dwItemsOff()) return true;
    return Boolean(x && !DL.dwItems(x).length && x.reflected);
  }

  // The form's list, once per view: the session's items, or its intention split into items (an
  // unreflected session from before lists), or nothing for a new one. `items0`: what it started
  // as, so Save and Back know whether the list changed.
  _dwEditInit(s, x) {
    if (Array.isArray(s.items)) return;
    const own = x ? this._dwRows(x) : [];
    s.items =
      own.length || !x
        ? own
        : DL.dwSplitItems(x.intention || "").map((text) => ({
            key: dwRowKey(),
            text,
            source_task_id: null,
            done: false,
          }));
    s.items0 = s.items.map((it) => `${it.id || ""}:${DL.dwItemClean(it.text)}`);
  }

  _dwEditSheet(s) {
    const x = s.id ? this._dwFind(s.id) : null;
    const paged = this._pageHasHead(s);
    if (s.id && !x) {
      if (paged) this._dwPageHead(s, "Session");
      return `${paged ? "" : `<h3 id="sheet-title">Session not found</h3>`}<p>That session isn't here any more. It may have been deleted. Go back and pull to refresh.</p>${paged ? "" : `<div class="actions"><button class="btn" data-act="close">Close</button></div>`}`;
    }
    const busy = this._busy.has("dw-edit");
    const cancelBtn = paged ? "" : `<button class="btn" type="button" data-act="close">Cancel</button>`;
    // The page: the title and Save in the header; Delete at the very end, apart, in the danger
    // style (never in a sticky bar beside Save).
    const save = (label, title, aria) => {
      if (paged)
        this._dwPageHead(s, title, {
          label: busy ? "Saving…" : label,
          submit: "dw-edit-form",
          disabled: busy,
          aria,
        });
      return paged ? "" : null;
    };
    const delFoot = (id) =>
      `<div class="dwdanger"><button class="btn danger" type="button" data-act="dw" data-action="delete" data-id="${esc(id)}">Delete session</button></div>`;
    const field = (name, label, value, extra = "") =>
      `<label class="field"><span>${label}</span><input type="time" name="${name}" value="${esc(value)}" required ${extra}></label>`;
    const intent = (value) =>
      `<label class="field dwfield stack"><span>What it was for <small>Optional</small></span><input type="text" name="dw-int" maxlength="300" value="${esc(value || "")}" placeholder="One line" autocomplete="off"></label>`;
    // The list editor, or the single line for a session that stays without a list.
    const listOrLine = (session) => {
      if (this._dwEditLegacy(s, session)) return intent(session?.intention);
      this._dwEditInit(s, session);
      return `<div class="dwedlist">${this._dwListEditor(s, { input: "dw-int", label: "What it was for", placeholder: "Problem set 6, email the professor" })}</div>`;
    };
    if (s.mode === "end") {
      const start = new Date(x.started_at);
      const startWords = `${esc(DL.relativeDay(x.local_date, this._dwDay()?.current_day || DL.habitDay()).toLowerCase())} at ${esc(DL.dwAt(start))}${DL.dwWhat(x) ? `: ${esc(DL.dwWhat(x))}` : ""}`;
      // Quick ends above the clock (a tap sets it; Set still saves). Sol's own end bounds
      // them, except the 4 AM stop, which isn't a real end.
      const target =
        Number(this._dwDayFor(x.local_date)?.target_minutes ?? this._dwDay()?.target_minutes) || 0;
      // A session Sol cut off at 4 AM gets no chip later than that cut-off (and none measured
      // from now: the next morning "1 h ago" would be hours after it).
      const now = new Date();
      const cutoff = x.needs_end_time ? x.ended_at || now : null;
      const quick = DL.dwEndChips({ start, now, upTo: x.needs_end_time ? null : x.ended_at, target, cutoff });
      // A chip's clock keeps its AM / PM when it and now are on different halves of the day or
      // different dates ("11:10 PM" seen at 10 AM the next day); otherwise the bare time.
      const half = (d) => `${DL.localIso(d)}:${d.getHours() < 12}`;
      const chipAt = (c) => (half(c.at) === half(now) ? DL.dwAt(c.at).replace(/ [AP]M$/, "") : DL.dwAt(c.at));
      // Change on a reflection: its end as Sol has it. Sol's 4 AM stop and "Stopped earlier…": the
      // target's end when it has passed (the 90 minutes it was would land at 1h 29m on a
      // start with seconds), else 90 minutes in (or now), as a guess. A chip picked earlier in this
      // sheet stays picked across a re-render.
      const atTarget = quick.find((c) => c.key === "target")?.hhmm;
      const guess =
        s.endPick ||
        (x.needs_end_time || s.earlier || !x.ended_at
          ? atTarget ||
            DL.dwHhmm(
              new Date(
                Math.min(
                  now.getTime(),
                  cutoff ? Date.parse(cutoff) || Infinity : Infinity,
                  start.getTime() + 90 * 60000,
                ),
              ),
            )
          : DL.dwHhmm(new Date(x.ended_at)));
      const chips = quick.length
        ? `<div class="dwrecent dwends" role="group" aria-label="Quick end times">${quick.map((c) => `<button type="button" class="chip dwchip${s.endPick === c.hhmm ? " on" : ""}" aria-pressed="${s.endPick === c.hhmm}" data-act="dw" data-action="end-at" data-hhmm="${c.hhmm}" aria-label="${esc(c.label)}, ${esc(DL.dwAt(c.at))}"><span>${esc(c.label)}</span><small>${esc(chipAt(c))}</small></button>`).join("")}</div>`
        : "";
      const text = x.needs_end_time
        ? `Started ${startWords}. It was left running, so Sol stopped it at 4 AM and it counts nothing until you set the real end.`
        : `Started ${startWords}. Set when you really stopped${s.stack?.[s.stack.length - 1]?.kind === "dw-reflect" && !x.reflected ? "; the reflection comes next" : ""}.`;
      // Opened from the reflection: Back is "keep the time", Save returns to it; no Delete there.
      const fromReflect = s.stack?.[s.stack.length - 1]?.kind === "dw-reflect";
      if (paged) {
        save("Save", "End time", fromReflect && !x.reflected ? "Set end time, then reflect" : "Set end time");
        return `<p>${text}</p><form id="dw-edit-form" data-form="dw-edit"><div class="card">${chips}${field("dw-end", "Ended at", guess)}</div></form>${fromReflect ? "" : delFoot(x.id)}`;
      }
      const del = `<button class="btn danger" type="button" data-act="dw" data-action="delete" data-id="${esc(x.id)}">Delete session</button>`;
      return `<h3 id="sheet-title">When did it end?</h3><p>${text}</p>
        <form id="dw-edit-form" data-form="dw-edit"><div class="card">${chips}${field("dw-end", "Ended at", guess)}</div>
        <div class="actions"><button class="btn primary" type="submit" ${busy ? "disabled" : ""}>Set end time</button>${del}${cancelBtn}</div></form>`;
    }
    if (s.mode === "log") {
      const today = this._dwDay()?.current_day || DL.habitDay();
      const isToday = s.day === today;
      // Ends now (or where a running session began, so the two don't overlap), an hour long, never
      // before the day's 4 AM (between 4 and 5 AM an hour back is the night before, which Sol refuses).
      const runningFrom =
        isToday && this._dwDay()?.active ? Date.parse(this._dwDay().active.started_at) : Infinity;
      const { start, end } = isToday
        ? DL.dwLogDefaults({ day: s.day, now: new Date(), runningFrom })
        : {
            start: new Date(DL.dwOnDay(s.day, "11:00").getTime() - 60 * 60000),
            end: DL.dwOnDay(s.day, "11:00"),
          };
      const when = `<p>${isToday ? "Today" : esc(DL.relativeDay(s.day, today))}. Times before 4 AM belong to the night after.</p>`;
      const fields = `<div class="card">${field("dw-start", "Started", DL.dwHhmm(start))}${field("dw-end", "Ended", DL.dwHhmm(end))}${listOrLine(null)}</div>`;
      if (paged) {
        save("Add", "Log session", "Log session");
        return `${when}<form id="dw-edit-form" data-form="dw-edit">${fields}</form>`;
      }
      return `<h3 id="sheet-title">Log a past session</h3>${when}
        <form id="dw-edit-form" data-form="dw-edit">${fields}
        <div class="actions"><button class="btn primary" type="submit" ${busy ? "disabled" : ""}>Log session</button>${cancelBtn}</div></form>`;
    }
    const reflect =
      !x.running && x.reflected
        ? `<button class="btn" type="button" data-act="dw" data-action="reflect" data-id="${esc(x.id)}">Edit reflection</button>`
        : "";
    const fieldsE = `<div class="card">${field("dw-start", "Started", DL.dwHhmm(x.started_at))}${x.running ? "" : field("dw-end", "Ended", DL.dwHhmm(x.ended_at))}${listOrLine(x)}</div>`;
    const meta = `<p>${esc(DL.dwRange(x))} · ${esc(DL.dwFmt(x.running ? DL.dwElapsed(x.started_at) : x.minutes))}${x.running ? " so far" : ""}</p>`;
    if (paged) {
      save("Save", "Edit session", "Save session");
      return `${meta}<form id="dw-edit-form" data-form="dw-edit">${fieldsE}</form>${reflect ? `<div class="dwlogrow">${reflect}</div>` : ""}${delFoot(x.id)}`;
    }
    return `<h3 id="sheet-title">Edit session</h3><p>${esc(DL.dwRange(x))} · ${esc(DL.dwFmt(x.running ? DL.dwElapsed(x.started_at) : x.minutes))}${x.running ? " so far" : ""}</p>
      <form id="dw-edit-form" data-form="dw-edit">${fieldsE}
      <div class="actions"><button class="btn primary" type="submit" ${busy ? "disabled" : ""}>Save</button>${reflect}<button class="btn danger" type="button" data-act="dw" data-action="delete" data-id="${esc(x.id)}">Delete session</button>${cancelBtn}</div></form>`;
  }

  // The reflection sheet has unsaved choices once a rating is picked that differs from what was
  // saved (panel/index.js _sheetDirty asks before a tap beside it throws them away).
  _dwSheetDirty() {
    const s = this._sheet;
    // A list being built or changed (typed text in a field is compared by _sheetDirty).
    if (s?.kind === "dw-start") return Boolean(s.items?.length);
    if (s?.kind === "dw-edit" && Array.isArray(s.items) && Array.isArray(s.items0)) {
      const now = s.items.map((x) => `${x.id || ""}:${DL.dwItemClean(x.text)}`).join("\n");
      return now !== s.items0.join("\n");
    }
    if (s?.kind !== "dw-reflect") return false;
    const x = s.session || {};
    // A note kept from before the end-time view (the field itself is compared by _sheetDirty).
    if (s.note != null && s.note !== (x.accomplished || "")) return true;
    const was = DL.dwItems(this._dwFind(s.id) || x)
      .filter((it) => it.done && it.id)
      .map((it) => String(it.id))
      .sort()
      .join(",");
    if (Array.isArray(s.checked) && [...s.checked].sort().join(",") !== was) return true;
    return (
      (s.focus || null) !== (x.focus_rating || null) ||
      (s.prod || null) !== (x.productivity_rating || null) ||
      (s.met || null) !== (x.intention_met || null)
    );
  }
}
