// Gym: the workout screen (a full-height sheet, kind "gym-workout") and the finish and
// past-workout view (kind "gym-summary"). The workout lives on the server, so the sheet can be
// closed and opened again (the page's In progress card, Continue) without losing anything; the
// only thing kept on the phone is which exercises the user picked into which slot before logging a set
// (this._gymPicks, in localStorage), because the contract records an exercise only through its
// sets.
//
// The log view, top to bottom: name, time, sets, volume and Change day; "Still going?" when it
// was left behind; the body picture (what the day targets in pale pink, what has been worked in
// the heat colours on fixed steps, tap a muscle for its sets); the day's focus as slots ("Chest 1
// of 2"), each holding an exercise card or an Add button filtered to that area; Add an exercise;
// the quick line ("bench 185 for 5", several sets with a preview); a note; Finish and Discard
// (unavailable while a set is being saved). One exercise is current; it pins its logger to the
// bottom of the sheet (the dock: name, rest timer, weight and reps steppers, plates for a
// barbell, Log set and Same again), so it stays in reach while the rest scrolls above. Cards show
// last time's sets and the best set, move up or down within their area, and are removed (with
// their sets, asked first, with Undo). Tapping a set chip edits it in the dock (Save, Delete with
// Undo, Cancel). Other views of the same sheet: "pick" (the catalog, filtered to the slot's area,
// with search, the last weight × reps, and ⋯ to hide a lift), "hidden" (hidden lifts, to show
// again), "custom" (add your own: name, equipment, primary and secondary muscles picked on the
// body picture or the chips) and "day" (change the day type).
// On the phone the sheet is drawn as a page (header with Back, name and time, Finish; the
// Finish? and Discard? questions are its view "ask"), lifts can be marked done (a collapsed mint
// row, kept in localStorage sol-app:gym-done for that workout), and every view opens at its top
// (_gymViewScroll).
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { bodyMap } from "../body.js";
import { GY, GYM_REOPEN_KEY } from "./gym.js";
import { solGymStats } from "../gym-stats.js";

const GYM_PICKS_KEY = "sol-app:gym-picks";
// The lifts the user marked done in the workout in progress, { workout, ids } (view state only:
// nothing is sent to Sol). One workout at a time, like the picks; cleared when it is finished or
// discarded, and forgotten once the gym data shows another workout (or none) in progress.
const GYM_DONE_KEY = "sol-app:gym-done";
// Numbers to beat: a mark's icon, its name (the summary's spoken mark) and the words a set
// chip's spoken label adds ("Set 2: 180 pounds for 6, beat last time's 175 pounds for 6. Edit").
const GYM_BEAT_ICON = {
  trophy: "mdi:trophy",
  up: "mdi:arrow-up-bold",
  same: "mdi:equal",
  down: "mdi:arrow-down-bold",
};
const GYM_BEAT_NAME = {
  trophy: "New best",
  up: "Beat last time",
  same: "Same as last time",
  down: "Below last time",
};
// The heaviest set the logger takes (the quick line and gymStep use the same 2000 lb).
const GYM_MAX_LB = 2000;
const GYM_BEAT_SAY = {
  trophy: "new best, beat last time's",
  up: "beat last time's",
  same: "same as last time's",
  down: "below last time's",
};
// The two fixed lines while the set log is not in this visit (mode "wait"): on its way, landed
// after a finger touched the sheet (it is used from the next visit), or failed.
const GYM_BEAT_WAIT = {
  loading: { tally: "Loading last time", dock: "Last time is loading" },
  late: { tally: "Reopen to see the numbers to beat", dock: "Reopen to see the numbers to beat" },
  error: { tally: "Last time didn't load", dock: "Last time didn't load" },
};
// The rest timer: { workout, ex, start (ms), lastSetAt (ms), targets: { exerciseId: s } }.
const GYM_REST_KEY = "sol-app:gym-rest";
// The backend's equipment vocabulary (schemas.py GymEquipment); anything else is refused.
const GYM_EQUIPMENT = ["barbell", "dumbbell", "cable", "machine", "bodyweight", "other"];

export class GymWorkoutMethods {
  // ---- The phone's own part of a workout: picked exercises and their slots ---------------

  _gymPicks(wid) {
    if (!this._gymPicksMem) {
      try {
        this._gymPicksMem = JSON.parse(localStorage.getItem(GYM_PICKS_KEY) || "null") || {};
      } catch (_) {
        this._gymPicksMem = {};
      }
    }
    return this._gymPicksMem.workout === wid ? this._gymPicksMem.items || [] : [];
  }

  _gymPicksSet(wid, items) {
    const prev = this._gymPicksMem?.workout === wid ? this._gymPicksMem : null;
    this._gymPicksMem = { workout: wid, items, cur: prev?.cur || null, logged: prev?.logged || null };
    this._gymPicksSave();
  }

  _gymPicksSave() {
    try {
      localStorage.setItem(GYM_PICKS_KEY, JSON.stringify(this._gymPicksMem));
    } catch (_) {
      /* storage blocked: picks last for this session */
    }
  }

  // ---- Lifts marked done (a collapsed mint row, order unchanged) -----------------------

  // The ids marked done in workout `wid` (a new Set each call).
  _gymDoneIds(wid) {
    if (this._gymDoneMem === undefined) {
      let v;
      try {
        v = JSON.parse(localStorage.getItem(GYM_DONE_KEY) || "null");
      } catch (_) {
        v = null;
      }
      // Anything but { workout, ids: [ids] } (an older or damaged value) is empty,
      // never an error that keeps the workout from opening.
      const ok = v && typeof v === "object" && v.workout != null && Array.isArray(v.ids);
      this._gymDoneMem = ok
        ? { workout: v.workout, ids: v.ids.filter((x) => typeof x === "string" || typeof x === "number") }
        : null;
      if (v != null && !ok) this._gymDoneSave(null);
    }
    const m = this._gymDoneMem;
    // Another workout's (finished, discarded, or gone from Sol): forgotten once the gym data says so.
    if (m && this._gymS?.data && this._gymS.data.active?.id !== m.workout) {
      this._gymDoneSave(null);
      return new Set();
    }
    return new Set(m && m.workout === wid ? m.ids || [] : []);
  }

  _gymDoneSave(v) {
    this._gymDoneMem = v;
    try {
      if (v) localStorage.setItem(GYM_DONE_KEY, JSON.stringify(v));
      else localStorage.removeItem(GYM_DONE_KEY);
    } catch (_) {
      /* storage blocked: done lasts for this session */
    }
  }

  _gymDoneMark(wid, exId, on) {
    if (!wid || !exId) return;
    const ids = this._gymDoneIds(wid);
    if (ids.has(exId) === on) return;
    if (on) ids.add(exId);
    else ids.delete(exId);
    this._gymDoneSave(ids.size ? { workout: wid, ids: [...ids] } : null);
  }

  // A field on the page holding something not saved yet (a typed set, a typed
  // weight or reps, Add your own's name). The note is left out: it saves itself when it loses
  // focus, which a tap on Back does first.
  _gymPageDirty() {
    const body = this.shadowRoot?.querySelector("#sheet .sheet-body");
    if (!body) return false;
    return [...body.querySelectorAll("input[name], textarea[name], select[name]")].some((f) => {
      // The note saves itself; the search and Add your own's draft are kept in the sheet (s.q,
      // s.pick), so going back loses nothing.
      if (f.name === "gym-note" || f.name === "gym-q" || f.name === "gym-cname" || f.name === "gym-cequip")
        return false;
      if (f.tagName === "SELECT")
        return (
          f.value !== ([...f.options].find((o) => o.defaultSelected)?.value ?? f.options[0]?.value ?? "")
        );
      return f.value !== f.defaultValue;
    });
  }

  // The lifts in the order their cards are drawn: the filled slots in order, then the extras.
  _gymDrawnOrder(w) {
    const { slots, extra } = solAppLogic.gymSlots(
      this._gymDay(w.day_type_id)?.focus || [],
      this._gymEntries(w),
      this._gymAreas(),
    );
    return [
      ...slots.filter((s) => s.entry).map((s) => s.entry.exercise.id),
      ...extra.map((e) => e.exercise.id),
    ];
  }

  // The next lift after `fromId` in drawn order that is not done (then from the top), or null.
  _gymNextOpen(w, fromId, done = this._gymDoneIds(w.id)) {
    const order = this._gymDrawnOrder(w);
    const i = order.indexOf(fromId);
    return (
      [...order.slice(i + 1), ...order.slice(0, Math.max(0, i))].find(
        (id) => id !== fromId && !done.has(id),
      ) || null
    );
  }

  // The dock's lift (`cur`) and the lift a set was last logged to (`logged`), kept with the
  // picks for this workout id (memory and localStorage), so reopening the sheet, even after the
  // web view reloaded, puts the dock back on the lift the user was on, not on the last card with sets.
  _gymCurRemember(wid, exId, key = "cur") {
    if (!wid || !exId) return;
    this._gymPicks(wid);
    const m = this._gymPicksMem;
    if (m.workout !== wid) this._gymPicksMem = { workout: wid, items: [], cur: null, logged: null };
    if (this._gymPicksMem[key] === exId) return;
    this._gymPicksMem[key] = exId;
    this._gymPicksSave();
  }

  // The lift the dock opens on: the remembered one while it is still in the workout; else the
  // lift a set was last logged to on this phone (a set still on its way counts); only then the
  // last card that has sets, else the last card. Never a lift marked done (null when every
  // lift is done: the logger then offers the next lift).
  _gymOpenCur(w, entries) {
    this._gymPicks(w.id);
    const m = this._gymPicksMem?.workout === w.id ? this._gymPicksMem : {};
    const done = this._gymDoneIds(w.id);
    const open = entries.filter((e) => !done.has(e.exercise.id));
    const has = (id) => id && open.some((e) => e.exercise.id === id);
    if (has(m.cur)) return m.cur;
    const queued = solAppLogic.gymQueueFor?.(this._gymQueue?.() || [], w.id) || [];
    const newest = queued.length ? queued[queued.length - 1].exercise_id : null;
    if (has(newest)) return newest;
    if (has(m.logged)) return m.logged;
    const last = [...open].reverse().find((e) => e.sets.length);
    if (last) return last.exercise.id;
    // The phone: with no set logged yet, the first lift in the drawn order (the overview marks
    // it Now: the lift the user starts with). Desktop starts on the last card.
    if (!this._isDesktop())
      return (
        this._gymDrawnOrder(w).find((id) => open.some((e) => e.exercise.id === id)) ||
        open[0]?.exercise.id ||
        null
      );
    return open[open.length - 1]?.exercise.id || null;
  }

  _gymAddPick(wid, ex, area = null, at = -1) {
    const items = [...this._gymPicks(wid)];
    if (items.some((p) => p.id === ex.id)) return;
    const pick = {
      id: ex.id,
      area: area || null,
      ex: {
        id: ex.id,
        name: ex.name,
        primary: ex.primary || [],
        secondary: ex.secondary || [],
        equipment: ex.equipment,
      },
    };
    if (at >= 0 && at <= items.length) items.splice(at, 0, pick);
    else items.push(pick);
    this._gymPicksSet(wid, items);
  }

  // Moves an exercise one place up or down among the cards of its own group (the same slot area,
  // or the extras). Every card is written into the picks so the order is the phone's.
  _gymPicksMove(w, exId, dir) {
    const entries = this._gymEntries(w);
    const groups = this._gymCardGroups(w);
    const g = groups.find((x) => x.ids.includes(exId));
    if (!g) return;
    const i = g.ids.indexOf(exId);
    const j = i + dir;
    if (j < 0 || j >= g.ids.length) return;
    const other = g.ids[j];
    const picks = entries.map((e) => ({
      id: e.exercise.id,
      area: g.area && g.ids.includes(e.exercise.id) ? g.area : e.area || null,
      ex: {
        id: e.exercise.id,
        name: e.exercise.name,
        primary: e.exercise.primary || [],
        secondary: e.exercise.secondary || [],
        equipment: e.exercise.equipment,
      },
    }));
    const a = picks.findIndex((p) => p.id === exId);
    const b = picks.findIndex((p) => p.id === other);
    [picks[a], picks[b]] = [picks[b], picks[a]];
    this._gymPicksSet(w.id, picks);
  }

  // The cards in their groups as drawn: one group per slot area (filled slots, in order) and one
  // for the extras. { area, ids }.
  _gymCardGroups(w) {
    const L = solAppLogic;
    const day = this._gymDay(w.day_type_id);
    const { slots, extra } = L.gymSlots(day?.focus || [], this._gymEntries(w), this._gymAreas());
    const out = [];
    for (const s of slots) {
      if (!s.entry) continue;
      let g = out.find((x) => x.area === s.area);
      if (!g) out.push((g = { area: s.area, ids: [] }));
      g.ids.push(s.entry.exercise.id);
    }
    if (extra.length) out.push({ area: null, ids: extra.map((e) => e.exercise.id) });
    return out;
  }

  // The workout's exercises in the order the user picked them, with the slot each was picked for;
  // exercises logged elsewhere (another phone) come after.
  _gymEntries(w) {
    const byId = new Map((w.exercises || []).map((e) => [e.exercise?.id, e]));
    const out = [];
    for (const p of this._gymPicks(w.id)) {
      const e = byId.get(p.id);
      const ex = e?.exercise || this._gymExercise(p.id) || p.ex;
      if (!ex) continue;
      out.push({ exercise: ex, sets: e?.sets || [], area: p.area });
      byId.delete(p.id);
    }
    for (const e of byId.values()) out.push({ exercise: e.exercise, sets: e.sets || [], area: null });
    return out;
  }

  // ---- Opening -----------------------------------------------------------------------------

  _gymOpenWorkout() {
    const w = this._gymActive();
    if (!w) {
      // Today's tile knows of a workout (the dashboard's `gym`) the Gym read hasn't brought yet.
      if (this._data?.gym?.active && !this._gymS?.data?.active) {
        return this._gymLoad()?.then?.(() =>
          this._gymActive() ? this._gymOpenWorkout() : this._showToast("No workout in progress."),
        );
      }
      return this._showToast("No workout in progress.");
    }
    // Another phone may have logged sets since: read again when this copy is over 10 s old (the
    // sheet draws what it has meanwhile; nothing waits).
    if (!this._gymOps?.length && !this._gymFlushing && Date.now() - (this._gymS?.at || 0) > 10_000)
      this._gymLoad();
    this._gymCatalogEnsure();
    // Opening the workout is a new visit for the numbers to beat (their source is chosen
    // again on the first draw), and starts the set log read when it is due.
    this._gymBeatV = null;
    this._gymLogEnsure?.();
    const entries = this._gymEntries(w);
    // The cards keep the order this visit opened with. A lift on Sol that this phone never
    // picked (logged elsewhere, or picks lost) would otherwise jump ahead of the others in its
    // area once a set made it a pick, so every card is written into the picks now, as drawn (same
    // areas: unpicked ones stay null). Lifts that turn up later still come after them.
    const picked = new Set(this._gymPicks(w.id).map((p) => p.id));
    if (entries.some((e) => !picked.has(e.exercise.id)))
      this._gymPicksSet(
        w.id,
        entries.map((e) => ({
          id: e.exercise.id,
          area: e.area || null,
          ex: {
            id: e.exercise.id,
            name: e.exercise.name,
            primary: e.exercise.primary || [],
            secondary: e.exercise.secondary || [],
            equipment: e.exercise.equipment,
          },
        })),
      );
    const cur = this._gymOpenCur(w, entries);
    // `u`: one arm or one leg at a time, with `rl` and `rr` the left and right reps.
    const sheet = {
      kind: "gym-workout",
      view: "log",
      cur: null,
      edit: null,
      w: 0,
      r: 8,
      u: false,
      rl: 8,
      rr: 8,
      q: "",
      area: null,
      askRm: null,
      quick: null,
      menu: null,
    };
    if (cur) this._gymSetCur(sheet, cur, w);
    // The dock's card is brought into view once the sheet is drawn.
    this._gymScrollCur = true;
    this._gymScrollTo = null;
    if (this._sheet?.kind === "gym-workout") {
      Object.assign(this._sheet, sheet);
      return this._queueRender(true);
    }
    // A page (panel/index.js "Pages") that draws its own header
    // (Back to Gym, the name, the time, Finish), so only the page's behaviour comes from the shell.
    sheet.page = {
      head: false,
      back: "Gym",
      view: "log",
      onBack: null,
      dirty: () => this._gymWoDirty(sheet),
    };
    return this._openSheet(sheet);
  }

  // What the page's Back does (its header's Back, a right swipe, Escape; index.js _pageBack), by
  // the view on screen: exactly what that view's own back control does. Set on every draw. From
  // the workout itself Back leaves the page (the workout keeps running on Sol; Plan → Gym's In
  // progress card opens it again) and lands on Plan → Gym; when that is already the screen under
  // the page, a plain close does it (onBack null), so a back swipe shows Gym behind the page.
  _gymWoBack(s) {
    const w = this._gymActive();
    const onGym = this._tab === "plan" && this._planView === "gym";
    if (!w || (s.view === "log" && (onGym || this._isDesktop()))) return null;
    return () => {
      if (this._sheet !== s) return;
      if (s.view === "lift")
        return void this._gymLiftAct({ action: "l-back", ex: s.cur }, s, this._gymActive());
      if (s.view === "hidden" || s.view === "custom")
        return void this._gymWorkoutAct({ action: "w-pickback" }, null);
      if (s.view !== "log") return void this._gymWorkoutAct({ action: "w-back" }, null);
      this._closeSheet({ dismissed: true });
      this._planGo("gym");
    };
  }

  // When Back must ask first. On the phone: something typed and not saved on the workout or in
  // Add your own (_gymPageDirty); never on a lift's page, whose typed weight and reps are kept for
  // when the user comes back to the lift (gym-lift.js toList). Desktop keeps the sheet's own rule.
  _gymWoDirty(s) {
    if (this._isDesktop()) return this._sheetDirty();
    return s.view !== "lift" && this._gymPageDirty();
  }

  // The workout page's header for its sub-views on the phone (the picker, Hidden lifts, Add your
  // own, Change day): the same sticky box as the overview's (‹ Back, the title, one slot at the
  // right), so the way back never scrolls away. Back is the page's (page-back: _gymWoBack says
  // where it leads). Desktop keeps a plain link.
  _gymSubHead(back, title, action = "") {
    if (this._isDesktop()) return null;
    return `<div class="gy-wotop gy-pghead gy-subhead"><button class="gy-pgback" type="button" data-act="page-back" aria-label="${esc(`Back to ${back}`)}">${GY.icon("mdi:chevron-left")}<span>${esc(back)}</span></button><div class="gy-pgt"><h3 id="sheet-title">${esc(title)}</h3></div>${action || `<span class="gy-pgslot" aria-hidden="true"></span>`}</div>`;
  }

  // The current lift's card scrolled just into view (nearest), clear of the dock pinned at
  // the bottom, so its set chips are not under it. Nothing moves when it is already in view.
  _gymCurIntoView() {
    const root = this.shadowRoot;
    const card = root?.querySelector("#sheet .gy-exc.cur");
    if (!card || this._sheet?.kind !== "gym-workout") return;
    // The sheet is the scroller (the dock is sticky inside it); on desktop the cards' pane is.
    let sc = card.parentElement;
    while (sc && sc !== root && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
    if (!sc || sc === root) return;
    const box = sc.getBoundingClientRect();
    // The logger as the bottom bound only when it is under the cards (a phone held sideways
    // has it in a column beside them).
    let dock = !this._isDesktop() ? root.querySelector("#sheet .gy-dock") : null;
    if (dock && dock.getBoundingClientRect().left >= card.getBoundingClientRect().right - 1) dock = null;
    // Below the title row that stays at the top, above the dock.
    const head = root.querySelector("#sheet .gy-wotop");
    const top =
      Math.max(
        box.top,
        head && getComputedStyle(head).position === "sticky" ? head.getBoundingClientRect().bottom : box.top,
      ) + 8;
    const bottom = (dock ? Math.min(box.bottom, dock.getBoundingClientRect().top) : box.bottom) - 8;
    const r = card.getBoundingClientRect();
    // What must clear the dock: the whole card when it fits between the title and the dock
    // (the page's goal, the lift and its logger both in full), else its set chips, else Last time,
    // else the card's header.
    const end =
      dock && r.height <= bottom - top
        ? r.bottom
        : (
            card.querySelector(".gy-chips") ||
            card.querySelector(".gy-prev") ||
            card.querySelector(".gy-exhrow") ||
            card
          ).getBoundingClientRect().bottom;
    // "nearest": down just enough to clear the dock, never so far that the card's top goes
    // under the title; up when its top is above it.
    let dy = 0;
    if (r.top < top) dy = r.top - top;
    else if (end > bottom) dy = Math.min(end - bottom, r.top - top);
    if (Math.abs(dy) < 2) return;
    sc.scrollBy({
      top: dy,
      behavior: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth",
    });
  }

  // A lift's card brought to the top of the page, just under the header (the logger moved
  // on to it because the user marked the lift before it done). As far as the page can scroll.
  _gymCardToTop(exId) {
    const root = this.shadowRoot;
    const card = root?.querySelector(`#sheet .gy-exc[data-flip="gyex:${CSS.escape(exId)}"]`);
    if (!card || this._sheet?.kind !== "gym-workout") return;
    let sc = card.parentElement;
    while (sc && sc !== root && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
    if (!sc || sc === root) return;
    const head = root.querySelector("#sheet .gy-wotop");
    const top =
      Math.max(
        sc.getBoundingClientRect().top,
        head && getComputedStyle(head).position === "sticky" ? head.getBoundingClientRect().bottom : 0,
      ) + 8;
    const dy = card.getBoundingClientRect().top - top;
    if (Math.abs(dy) < 2) return;
    sc.scrollBy({
      top: dy,
      behavior: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth",
    });
  }

  // Makes an exercise the current one; the steppers start at its last MAIN set in this workout
  // (never at a drop, so after a drop the weight is back where the next real set needs it),
  // else at the last time the user did it, else 0 lb × 8. A lift last done one side at a time starts
  // that way again, so the L·R switch is set once per lift.
  _gymSetCur(s, exId, w = this._gymActive()) {
    s.cur = exId;
    s.edit = null;
    const sets = (w?.exercises || []).find((e) => e.exercise?.id === exId)?.sets || [];
    const last = solAppLogic.gymLastMain(sets) || this._gymExercise(exId)?.last || null;
    s.w = last ? Number(last.weight) || 0 : 0;
    s.r = last ? Number(last.reps) || 8 : 8;
    this._gymSidesFrom(s, last);
  }

  // The dock's one-side-at-a-time state from a set: on with its sides, else off with both
  // sides at its reps (what turning the switch on starts from).
  _gymSidesFrom(s, set) {
    const sides = solAppLogic.gymSides(set);
    s.u = !!sides;
    s.rl = sides ? sides[0] : s.r;
    s.rr = sides ? sides[1] : s.r;
  }

  // The dock's sides as typed now ([left, right]), or null when the switch is off.
  _gymDockSides(s) {
    if (!s.u) return null;
    s.rl = Math.round(Number(this._gymField("gym-rl", s.rl)) || 0);
    s.rr = Math.round(Number(this._gymField("gym-rr", s.rr)) || 0);
    return [s.rl, s.rr];
  }

  async _gymStart(dayId) {
    if (this._gymActive()) return this._gymOpenWorkout();
    if (this._busy.has("gym-start")) return;
    const day = dayId ? this._gymDay(dayId) : null;
    const key = this._key("gym-start", dayId || "custom");
    this._haptic("light");
    const ok = await this._gymWrite(
      "gym-start",
      {
        type: "sol_habits/gym_workout_start",
        day_type_id: dayId || null,
        ...(dayId ? {} : { name: "Custom workout" }),
        idempotency_key: key,
      },
      {
        failText: `Couldn't start ${day ? day.name : "the workout"}.`,
        onResult: (w) => {
          this._gymTake(w);
          this._gymPicksSet(w?.id, []);
        },
        // 409: one is already in progress (on another phone, say): error code gym_workout_active,
        // its id as the message. Read it and open that one.
        onFail: (error) => {
          if (!this._gymActiveError(error)) return false;
          this._showToast("A workout is already in progress.");
          this._gymLoad()?.then?.(() => this._gymActive() && this._gymOpenWorkout());
          return true;
        },
        retry: () => this._gymStart(dayId),
      },
    );
    if (ok) this._gymOpenWorkout();
  }

  // The backend's "a workout is already in progress" (start, reopen): code gym_workout_active.
  _gymActiveError(error) {
    return error?.code === "gym_workout_active" || /gym_workout_active/.test(`${error?.message || ""}`);
  }

  // Ticks the time on the workout screen and the In progress card, and the rest timer, while
  // either is in view (every second). Only their own text and classes change (data-gy-since,
  // data-gy-rest): a whole redraw would rebuild the sheet under a finger typing a weight.
  _gymTickOn() {
    if (this._gymTick) return;
    this._gymTick = setInterval(() => {
      const root = this.shadowRoot;
      const els = root?.querySelectorAll("[data-gy-since]") || [];
      const rests = root?.querySelectorAll("[data-gy-rest]") || [];
      if ((!els.length && !rests.length) || !this.isConnected) {
        clearInterval(this._gymTick);
        this._gymTick = null;
        return;
      }
      for (const el of els) {
        const text = GY.dur(GY.since(el.dataset.gySince));
        if (el.textContent !== text) el.textContent = text;
      }
      const r = this._gymRestLoad();
      for (const el of rests) {
        if (!r?.start) continue;
        const v = solAppLogic.gymRest(r.start, this._gymRestTargetFor(r.ex), Date.now());
        const t = el.querySelector(".gy-restt");
        if (t && t.textContent !== v.text) t.textContent = v.text;
        el.classList.toggle("done", v.done);
        el.style.setProperty("--p", v.p.toFixed(3));
      }
    }, 1000);
  }

  // ---- The rest timer. Starts when a set is logged (Log set, Same again, the quick line);
  // purely on the phone. Stored as its start time (localStorage GYM_REST_KEY), never a
  // countdown, so it survives closing the sheet or the app. The target is 2:00 unless changed
  // with −30 s / +30 s, remembered per exercise for this workout. At the target: one haptic (a
  // timer, even with the sheet closed) and the chip turns mint. It never blocks the next set.

  _gymRestLoad() {
    if (this._gymRestMem === undefined) {
      try {
        this._gymRestMem = JSON.parse(localStorage.getItem(GYM_REST_KEY) || "null");
      } catch (_) {
        this._gymRestMem = null;
      }
      // Reopened mid-rest: the haptic at the target still plays.
      if (this._gymRestMem?.start) setTimeout(() => this._gymRestArm(), 0);
    }
    const a = this._gymS?.data?.active;
    // Another workout's timer (finished, discarded) is forgotten once the gym data says so.
    if (this._gymRestMem && this._gymS?.data && (!a || a.id !== this._gymRestMem.workout))
      this._gymRestSave(null);
    return this._gymRestMem;
  }

  _gymRestSave(v) {
    this._gymRestMem = v;
    try {
      if (v) localStorage.setItem(GYM_REST_KEY, JSON.stringify(v));
      else localStorage.removeItem(GYM_REST_KEY);
    } catch (_) {
      /* storage blocked: the timer lasts for this session */
    }
  }

  _gymRestTargetFor(exId) {
    const r = this._gymRestMem;
    return Number(r?.targets?.[exId]) || 120;
  }

  _gymRestStart(wid, exId) {
    const prev = this._gymRestLoad();
    const targets = prev?.workout === wid ? prev.targets || {} : {};
    const now = Date.now();
    this._gymRestSave({ workout: wid, ex: exId, start: now, lastSetAt: now, targets });
    this._gymRestArm();
  }

  // One haptic at the target, also when the sheet is closed (while the app is on screen).
  _gymRestArm() {
    clearTimeout(this._gymRestTimer);
    const r = this._gymRestMem;
    if (!r?.start) return;
    const left = r.start + this._gymRestTargetFor(r.ex) * 1000 - Date.now();
    if (left <= 0) return;
    this._gymRestTimer = setTimeout(() => {
      const cur = this._gymRestMem;
      if (!cur || cur.start !== r.start || !this.isConnected) return;
      // Timers are held while the app is in the background: a buzz long after the target is skipped.
      if (
        document.visibilityState !== "hidden" &&
        solAppLogic.gymRestBuzz(cur.start, this._gymRestTargetFor(cur.ex), Date.now())
      )
        this._haptic("success");
      this._announce("Rest done");
    }, left);
  }

  // −30 s / +30 s: the target for that exercise in this workout (before its first set too).
  _gymRestNudge(delta, exId = null) {
    const a = this._gymS?.data?.active;
    if (!a) return;
    const r = this._gymRestLoad();
    const ex = exId || r?.ex;
    if (!ex) return;
    const base = r?.workout === a.id ? r : { workout: a.id, ex: null, start: null, targets: {} };
    const next = solAppLogic.gymRestTarget(this._gymRestTargetFor(ex), delta);
    this._gymRestSave({ ...base, targets: { ...(base.targets || {}), [ex]: next } });
    this._gymRestArm();
    // Home Assistant's rest timer and the Live Activity follow (panel/gym-live.js).
    this._gymLiveRest(ex);
    this._haptic("selection");
    this._announce(`Rest target ${solAppLogic.gymClock(next)}`);
    this._queueRender(true);
  }

  // The rest chip: "Rest 1:24 / 2:00" with a fill toward the target. `exId` null: any exercise
  // (the In progress card); else only that exercise's timer. Hidden 15 minutes past the target.
  _gymRestChip(w, exId) {
    const r = this._gymRestLoad();
    if (!w || !r?.start || r.workout !== w.id || (exId && r.ex !== exId)) return "";
    const v = solAppLogic.gymRest(r.start, this._gymRestTargetFor(r.ex), Date.now());
    if (v.sec > v.target + 15 * 60) return "";
    this._gymTickOn();
    return `<span class="gy-rest${v.done ? " done" : ""}" data-gy-rest style="--p:${v.p.toFixed(3)}" role="timer" aria-label="${esc(`Rest timer, target ${v.targetText}`)}">${GY.icon("mdi:timer-sand")}<span>Rest <b class="gy-restt">${v.text}</b><small> / ${v.targetText}</small></span></span>`;
  }

  // ---- The workout sheet ---------------------------------------------------------------------

  // On the phone the workout is a page of its own, not a sheet: full height, no backdrop, no
  // handle, no drag down; a back control leaves it running. All of that is the shell's now (its
  // sheet object carries `page`, panel/index.js "Pages"): no view needs data-nodrag, a right swipe
  // and Escape go back one view (_gymWoBack), and each view opens at its top while the workout
  // comes back where the user left it (the shell keeps the scroll position per `page.view`). The sheet's
  // machinery (focus, the tap guard, the kinds and every data-act) is the same.
  _gymWorkoutSheet(s) {
    const html = this._gymWorkoutView(s);
    // After the draw: a view can send itself back to the overview (a lift that is gone).
    // (Desktop draws the exercise list beside the workout: one view there, as before.)
    if (s.page) {
      s.page.view = this._isDesktop() ? "" : s.view;
      s.page.onBack = this._gymWoBack(s);
    }
    return html;
  }

  _gymWorkoutView(s) {
    const w = this._gymActive();
    if (!w) {
      const back = this._isDesktop()
        ? ""
        : `<button class="link-inline gy-back" type="button" data-act="close">${GY.icon("mdi:chevron-left")}Gym</button>`;
      if (this._gymS?.loading)
        return `<div class="gy-flow gy-sub">${back}<h3 id="sheet-title">Workout</h3><p role="status">Loading…</p></div>`;
      return `<div class="gy-flow gy-sub">${back}<h3 id="sheet-title">No workout in progress</h3><p>It was finished or discarded.</p><div class="actions"><button class="btn" data-act="close">Close</button></div></div>`;
    }
    this._gymTickOn();
    // Desktop: the picker opens beside the workout, in the right pane, not instead of it.
    if (s.view === "pick")
      return this._isDesktop() ? this._gymLogView(s, w, { pick: true }) : this._gymPickView(s, w);
    if (s.view === "hidden") return this._gymHiddenView(s, w);
    if (s.view === "custom") return this._gymCustomView(s, w);
    if (s.view === "day") return this._gymDayView(s, w);
    if (s.view === "ask" && s.ask) return this._gymAskView(s, w);
    // On the phone the current lift is a page of its own.
    if (s.view === "lift" && !this._isDesktop()) return this._gymLiftView(s, w);
    return this._gymLogView(s, w);
  }

  // Finish without the unsent sets? and Discard this workout? on the phone are a view of the
  // page (desktop keeps its confirm dialog). The same words and the same writes as the dialog.
  _gymAskView(s, w) {
    const a = s.ask;
    const n = a.n || 0;
    const text =
      a.kind === "early"
        ? {
            title: "Finish already?",
            body: `${w.name || "The workout"} started a moment ago. Finishing ends it now.`,
            yes: "Finish workout",
            no: "Keep the workout open",
            cls: "primary",
          }
        : a.kind === "finish"
          ? {
              title: `Finish without the ${n} unsent set${n === 1 ? "" : "s"}?`,
              body: `${n === 1 ? "It hasn't" : "They haven't"} reached Sol and will be dropped. To keep ${n === 1 ? "it" : "them"}, leave the workout open: ${n === 1 ? "it sends" : "they send"} when the connection is back.`,
              yes: `Finish without ${n === 1 ? "it" : "them"}`,
              no: "Keep the workout open",
              cls: "primary",
            }
          : {
              title: "Discard this workout?",
              body: w.set_count
                ? `Its ${w.set_count} set${w.set_count === 1 ? " is" : "s are"} deleted. This can't be undone.`
                : "Nothing was logged yet.",
              yes: "Discard workout",
              no: "Keep the workout",
              cls: "danger",
            };
    return `<div class="gy-flow gy-sub gy-ask-page"><button class="link-inline gy-back" type="button" data-act="gym" data-action="w-back">${GY.icon("mdi:chevron-left")}${esc(w.name || "Workout")}</button><h3 id="sheet-title">${esc(text.title)}</h3><p>${esc(text.body)}</p>
      <div class="actions"><button class="btn ${text.cls}" type="button" data-act="gym" data-action="ask-yes">${esc(text.yes)}</button><button class="btn" type="button" data-act="gym" data-action="w-back">${esc(text.no)}</button></div></div>`;
  }

  _gymLogView(s, w, { pick = false } = {}) {
    // On the phone the workout page is a short overview of the lifts.
    if (!pick && !this._isDesktop()) return this._gymOverview(s, w);
    const L = solAppLogic;
    const day = this._gymDay(w.day_type_id);
    // A day removed in Edit days while this workout ran: no slots, but not called Custom either.
    const dayName = day ? day.name : w.day_type_id ? "Removed day" : "Custom";
    const focus = day?.focus || [];
    const areas = this._gymAreas();
    const entries = this._gymEntries(w);
    const { slots, extra } = L.gymSlots(focus, entries, areas);
    const target = L.gymFocusLoad(focus, areas);
    const load = w.muscle_load || {};
    const split = L.gymLoadSplit(w.exercises || []);
    const min = GY.since(this._gymClockFrom(w));
    const sel = this._gymTapped?.key === "wo" ? this._gymTapped.m : null;
    const pend = this._gymPending(w.id);
    const phone = !this._isDesktop();
    // Lifts marked done. A done lift becomes not done only by the user's choice (Open on its row,
    // the quick line naming it, picking it in the list), never as a side effect of drawing.
    const done = this._gymDoneIds(w.id);
    // The dock's lift is remembered whenever it changes (pick, card, Same again, a typed
    // set, a chip), which brings its card into view.
    if (s.cur) {
      this._gymCurRemember(w.id, s.cur);
      if (this._gymCurShown !== s.cur) this._gymScrollCur = true;
    }
    this._gymCurShown = s.cur;
    if (this._gymScrollTo && !pick) {
      // The logger moved on because the user marked a lift done: its card comes to the top.
      const id = this._gymScrollTo;
      this._gymScrollTo = null;
      this._gymScrollCur = false;
      requestAnimationFrame(() => this._gymCardToTop(id));
    } else if (this._gymScrollCur && s.cur && !pick) {
      // Until the catalog is in, the card grows (Last time, Best): check again on that redraw.
      if (this._gymCat?.items) this._gymScrollCur = false;
      requestAnimationFrame(() => this._gymCurIntoView());
    }
    // On the phone the time is in the page's header, so this row has the sets, the volume
    // and Change day.
    const timeStat = phone
      ? ""
      : `<span class="gy-wostat">${GY.icon("mdi:timer-outline")}<span class="gy-wov t" data-gy-since="${esc(this._gymClockFrom(w))}">${GY.dur(min)}</span></span>`;
    const head = `<div class="gy-wohead" aria-label="${esc(`${phone ? "" : `${GY.dur(min)}, `}${w.set_count || 0} set${w.set_count === 1 ? "" : "s"}, ${GY.fmt(w.volume)} pounds`)}" role="group">
      ${timeStat}<span class="gy-wostat"><span class="gy-wov n">${w.set_count || 0} set${w.set_count === 1 ? "" : "s"}</span></span><span class="gy-wostat"><span class="gy-wov v">${GY.fmt(w.volume)} lb</span></span>
      <button class="chip gy-daychip" data-act="gym" data-action="w-day" aria-label="Change day, now ${esc(dayName)}">${GY.icon("mdi:swap-horizontal")}${esc(dayName)}</button></div>${this._gymBeatTally(w, entries)}`;
    const stale = this._gymStaleOf(w) ? this._gymStaleActs(w, "sheet") : "";
    const pic = `<div class="gy-wobody" data-bm-host="wo">${bodyMap({ load, target, mode: "progress", size: "md", tap: "muscle", sel, scale: "abs" })}${this._gymMuscleCaption("wo", load, split)}</div>`;
    const groups = this._gymCardGroups(w);
    // The rest timer shows on the current card only when the dock (which has it) is not.
    const dockOn = !pick && !!s.cur && entries.some((e) => e.exercise.id === s.cur);
    // The dock's Next lift opens the picker for the first empty slot.
    const nextArea = slots.find((x) => !x.entry)?.area || null;
    const cards = [];
    const card = (e, label) =>
      done.has(e.exercise.id) ? this._gymDoneRow(w, e) : this._gymExCard(s, w, e, label, groups, dockOn);
    for (const slot of slots) {
      const label = `${L.gymName(slot.area)} ${slot.index} of ${slot.of}`;
      if (slot.entry) cards.push(card(slot.entry, label));
      else
        cards.push(
          `<button class="gy-slot" data-act="gym" data-action="pick" data-area="${esc(slot.area)}"><span class="gy-slotl">${esc(label)}</span><span class="gy-slotadd">${GY.icon("mdi:plus")}Add ${esc(L.gymName(slot.area).toLowerCase())} exercise</span></button>`,
        );
    }
    for (const e of extra)
      cards.push(
        card(
          e,
          focus.length
            ? "Extra"
            : L.gymName(
                L.gymExerciseArea(e.exercise, Object.keys(areas), areas) ||
                  e.exercise.primary?.[0] ||
                  "exercise",
              ),
        ),
      );
    // Every lift done: the logger offers the next lift (and Finish) instead.
    const allDone = !s.cur && entries.length > 0 && entries.every((e) => done.has(e.exercise.id));
    const dock = () =>
      this._gymDock(s, w, entries, nextArea) || (allDone && !pick ? this._gymDockIdle(w, nextArea) : "");
    const any = `<button class="gy-slot any" data-act="gym" data-action="pick" data-area=""><span class="gy-slotadd">${GY.icon("mdi:plus")}${focus.length ? "Add another exercise" : "Add an exercise"}</span></button>`;
    const quick = `<form class="gy-quick" data-form="gym-quick" autocomplete="off"><label class="sr" for="gy-quick-in">Type a set</label><input id="gy-quick-in" name="gym-quick" type="text" enterkeyhint="done" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="${s.cur ? "Type a set: 185x5" : "Type a set: bench 185 for 5"}"><button class="btn small primary" type="submit" aria-label="Log the typed set">Log</button></form>${this._gymQuickPreview(s)}`;
    const note = `<label class="field gy-notes"><span>Note</span><textarea name="gym-note" rows="2" maxlength="2000" placeholder="How it felt, form cues">${esc(w.note || "")}</textarea></label>`;
    // Finish waits for every set to reach Sol: while one is being sent, Finish and Discard
    // say so and do nothing; with sets waiting for the connection, Finish asks first.
    const busy = this._busy.has("gym-finish") || this._busy.has("gym-discard");
    const saving = pend.sending > 0;
    // Offline with sets not sent: no finish is offered; they are safe on this phone.
    const offlineHold = !saving && pend.unsent > 0 && this._offline();
    const plural = (n) => `${n} set${n === 1 ? "" : "s"}`;
    const sync = saving
      ? `<p class="gy-sync" role="status">${GY.icon("mdi:cloud-upload-outline")}Saving ${plural(pend.sending)}…</p>`
      : offlineHold
        ? `<p class="gy-sync wait" role="status">${GY.icon("mdi:cloud-off-outline")}Waiting for a connection: your ${plural(pend.unsent)} ${pend.unsent === 1 ? "is" : "are"} saved on this phone.</p>`
        : pend.waiting
          ? `<p class="gy-sync wait" role="status">${GY.icon("mdi:cloud-off-outline")}${plural(pend.waiting)} waiting to send. ${pend.waiting === 1 ? "It goes" : "They go"} as soon as Sol answers.</p>`
          : pend.failed
            ? `<p class="gy-sync wait" role="status">${GY.icon("mdi:alert-circle-outline")}${plural(pend.failed)} couldn't be sent. Tap ${pend.failed === 1 ? "it" : "one"} to retry or discard.</p>`
            : "";
    const finishLabel = saving
      ? `Saving ${plural(pend.sending)}…`
      : offlineHold
        ? "Waiting for a connection"
        : pend.unsent
          ? `Finish without the ${pend.unsent} unsent set${pend.unsent === 1 ? "" : "s"}`
          : "Finish workout";
    // A compact Finish beside the title, the same action (and the same question about unsent
    // sets) as the button at the bottom; on the phone the title row stays at the top of the sheet.
    const topFin = `<button class="btn small gy-topfin" data-act="gym" data-action="finish" aria-label="${esc(finishLabel)}"${busy || saving || offlineHold ? " disabled" : ""}>${GY.icon("mdi:flag-checkered")}Finish</button>`;
    // On the phone the title row is the page's header, one fixed height: Back to Gym (the
    // workout keeps running; Plan → Gym's In progress card opens it again), the name over the
    // time, and Finish.
    const title = phone
      ? `<div class="gy-wotop gy-pghead"><button class="gy-pgback" type="button" data-act="gym" data-action="w-leave" aria-label="Gym. The workout keeps going">${GY.icon("mdi:chevron-left")}<span>Gym</span></button><div class="gy-pgt"><h3 id="sheet-title">${esc(w.name || "Workout")}</h3><span class="gy-pgtime">${GY.icon("mdi:timer-outline")}<span data-gy-since="${esc(this._gymClockFrom(w))}">${GY.dur(min)}</span></span></div>${topFin}</div>`
      : `<div class="gy-wotop"><h3 id="sheet-title">${esc(w.name || "Workout")}</h3>${topFin}</div>`;
    const acts = `<div class="actions gy-woacts">${sync}<button class="btn primary" data-act="gym" data-action="finish"${busy || saving || offlineHold ? " disabled" : ""}>${saving || offlineHold ? "" : GY.icon("mdi:flag-checkered")}${esc(finishLabel)}</button><button class="btn danger" data-act="gym" data-action="discard"${busy || saving ? " disabled" : ""}>Discard</button></div>`;
    // Desktop: two panes in the wide dialog. Left, scrolling: the title, summary chips, body
    // picture, exercise cards, note and Finish. Right (sticky, about 380 px): the quick line and
    // the dock, or the exercise picker while it is open. Same controls, same data-act hooks.
    if (this._isDesktop()) {
      const side = pick
        ? `${quick}<section class="gy-pickside" aria-label="Add an exercise">${this._gymPickView(s, w, { side: true })}</section>`
        : `${quick}${dock() || `<div class="gy-nodock" role="note"><b>Pick an exercise to log sets</b><span>Tap an exercise card on the left and its logger opens here.</span></div>`}`;
      return `<div class="gy-flow gy-wo2"><div class="gy-wo-main">${title}${head}${stale}${pic}
      <div class="gy-slots">${cards.join("")}${any}</div>${note}${acts}</div><aside class="gy-wo-side" aria-label="Log a set">${side}</aside></div>`;
    }
    // Phone: the lifts and their "Last time" first, so they are on screen between sets; the body
    // picture comes after them.
    return `<div class="gy-flow gy-log">${title}${head}${stale}
      <div class="gy-slots">${cards.join("")}${any}</div>${quick}${pic}${note}${acts}${dock()}</div>`;
  }

  // A lift marked done, collapsed in its place to one row of a fixed height in the mint
  // "done" look: a check, its name, and one line with its sets (main sets, as the card counts
  // them), its best set and that set's mark when the numbers to beat are drawn; a set still
  // waiting to send or refused is said first, so it is never hidden. The whole row opens it again
  // (not done).
  _gymDoneRow(w, e) {
    const ex = e.exercise;
    const mains = solAppLogic.gymMainSets(e.sets);
    const best = solGymStats.best(mains.filter((x) => !x.failed)) || solGymStats.best(mains);
    const beat = this._gymBeatLift(w, e);
    const mark = best && beat ? beat.info.marks.get(String(best.id)) || null : null;
    const waiting = e.sets.filter((x) => x.waiting).length;
    const failed = e.sets.filter((x) => x.failed).length;
    const n = mains.length;
    const sets = `${n} set${n === 1 ? "" : "s"}`;
    const state = failed ? `${failed} not sent` : waiting ? `${waiting} waiting` : "";
    const said = `${ex.name}, done, ${sets}${best ? `, best ${GY.setSpokenOf(best)}` : ""}${mark ? `, ${GYM_BEAT_NAME[mark.kind].toLowerCase()}` : ""}${failed ? `, ${failed} couldn't be sent` : waiting ? `, ${waiting} waiting to send` : ""}. Open`;
    const warn = state
      ? `<span class="gy-donew${failed ? " failed" : ""}">${GY.icon(failed ? "mdi:alert-circle-outline" : "mdi:cloud-off-outline")}${esc(state)}</span>`
      : "";
    return `<div class="card gy-exc gy-done" data-flip="gyex:${esc(ex.id)}"><button class="gy-donerow" type="button" data-act="gym" data-action="undone" data-ex="${esc(ex.id)}" aria-label="${esc(said)}"><span class="gy-donechk" aria-hidden="true">${GY.icon("mdi:check-bold")}</span><span class="gy-donetx"><b>${esc(ex.name)}</b><small>${warn}<span class="gy-donel">${esc(sets)}${best ? ` · best ${esc(GY.setOf(best))}` : ""}</span>${mark ? this._gymBeatMark(mark.kind) : ""}</small></span><span class="gy-doneopen" aria-hidden="true">Open${GY.icon("mdi:chevron-down")}</span></button></div>`;
  }

  // The logger when every lift is done: the next lift (the first empty slot's area, else
  // any) and Finish, where the thumb already is.
  _gymDockIdle(w, nextArea = null) {
    const busy = this._busy.has("gym-finish") || this._busy.has("gym-discard");
    const p = this._gymPending(w.id);
    const hold = p.sending > 0 || (p.unsent > 0 && this._offline());
    const what = nextArea
      ? `Next lift: add a ${solAppLogic.gymName(nextArea).toLowerCase()} exercise`
      : "Next lift: add an exercise";
    return `<div class="gy-dock gy-dockidle" role="group" aria-label="Every lift is done"><div class="gy-dockh"><b>Every lift is done</b></div><p class="gy-idlep">Add the next lift, or finish the workout.</p><div class="gy-dockacts"><button class="btn primary gy-log gy-idlenext" type="button" data-act="gym" data-action="pick" data-area="${esc(nextArea || "")}" aria-label="${esc(what)}">${GY.icon("mdi:plus")}Next lift</button><button class="btn gy-dockx" type="button" data-act="gym" data-action="finish"${busy || hold ? " disabled" : ""}>${GY.icon("mdi:flag-checkered")}<span>Finish</span></button></div></div>`;
  }

  // One exercise in the workout: slot label, name, last time and best, its sets as chips, Same
  // again or Log a set, up and down within its group, and Remove (asked first when it has sets).
  _gymExCard(s, w, e, label, groups = [], dockOn = false) {
    const ex = e.exercise;
    const cur = s.cur === ex.id;
    const confirmed = e.sets.filter((x) => !(x.pending || String(x.id).startsWith("tmp-")));
    // Sets are numbered and counted by main set; a drop sits after its main set with ↘.
    const mains = solAppLogic.gymMainSets(e.sets).length;
    const mainsOnSol = solAppLogic.gymMainSets(confirmed).length;
    const nos = solAppLogic.gymSetNos(e.sets);
    const last = solAppLogic.gymLastMain(e.sets);
    const waiting = e.sets.filter((x) => x.waiting).length;
    const failed = e.sets.filter((x) => x.failed).length;
    // The numbers to beat (null unless this visit draws them from the set log). Each main set
    // carries its mark from the frame it is drawn in; a drop never has one.
    const beat = this._gymBeatLift(w, e);
    const chips = e.sets
      .map((x, i) => {
        const on = s.edit === x.id;
        const no = nos[i];
        const where = GY.setNo(no);
        const pend = x.pending || String(x.id).startsWith("tmp-");
        // A set still on its way can't be touched; one waiting or refused can (it isn't on Sol).
        const held = x.waiting || x.failed;
        const state = x.failed
          ? ", couldn't be sent"
          : x.waiting
            ? ", waiting to send"
            : pend
              ? ", saving"
              : "";
        const mark = beat?.info.marks.get(String(x.id)) || null;
        const said = mark ? `, ${GYM_BEAT_SAY[mark.kind]} ${GY.setSpokenOf(mark.target)}` : "";
        return `<button class="gy-sc${no.drop ? " drop" : ""}${on ? " on" : ""}${pend ? " pending" : ""}${x.waiting ? " waiting" : ""}${x.failed ? " failed" : ""}" data-act="gym" data-action="set-edit" data-ex="${esc(ex.id)}" data-set="${esc(x.id)}" aria-pressed="${on}" aria-label="${esc(`${where[0].toUpperCase()}${where.slice(1)}: ${GY.setSpokenOf(x)}${said}${state}. ${held ? "Change or don't send" : "Edit"}`)}"${pend && !held ? " disabled" : ""}><small>${no.drop ? "↘" : no.n}</small>${esc(GY.setOf(x))}${x.failed ? GY.icon("mdi:alert-circle-outline") : x.waiting ? GY.icon("mdi:cloud-off-outline") : ""}${mark ? this._gymBeatMark(mark.kind) : ""}</button>`;
      })
      .join("");
    const g = groups.find((x) => x.ids.includes(ex.id));
    const at = g ? g.ids.indexOf(ex.id) : -1;
    const order =
      g && g.ids.length > 1
        ? `<span class="gy-ord" role="group" aria-label="${esc(`Move ${ex.name}`)}"><button class="gy-ob" data-act="gym" data-action="ex-move" data-ex="${esc(ex.id)}" data-d="-1" aria-label="${esc(`Move ${ex.name} up`)}"${at === 0 ? " disabled" : ""}>${GY.icon("mdi:chevron-up")}</button><button class="gy-ob" data-act="gym" data-action="ex-move" data-ex="${esc(ex.id)}" data-d="1" aria-label="${esc(`Move ${ex.name} down`)}"${at === g.ids.length - 1 ? " disabled" : ""}>${GY.icon("mdi:chevron-down")}</button></span>`
        : "";
    const lines = this._gymPrevLines(ex, beat);
    const prev = this._gymPrevRow(
      ex,
      beat && { ...beat, targetNo: cur && s.view === "log" ? this._gymBeatTargetNo(s, e, beat) : 0 },
    );
    const rest = cur && !dockOn ? this._gymRestChip(w, ex.id) : "";
    // Done, on a lift with a set. In the card's header row, away from its set chips, Same
    // again and Remove; for the lift the logger is on it is in the logger's header instead
    // (_gymDock), under the thumb and away from Log set and Same.
    const doneBtn = e.sets.length && !(cur && dockOn) ? this._gymDoneBtn(ex) : "";
    const head = `<div class="gy-exhrow"><button class="gy-exh" data-act="gym" data-action="cur" data-ex="${esc(ex.id)}" aria-expanded="${cur}" aria-label="${esc(`${label}: ${ex.name}, ${mains} set${mains === 1 ? "" : "s"}. ${cur ? "In the logger" : "Log sets"}`)}"><span class="gy-slotl">${esc(label)}${cur ? ` · <span class="gy-now"><span class="gy-nowb">logging below</span><span class="gy-nowh">logging here</span></span>` : ""}</span><b>${esc(ex.name)}</b>${lines.map((l) => `<small>${esc(l)}</small>`).join("")}${rest}</button>${doneBtn}${order}</div>`;
    let body;
    if (s.askRm === ex.id) {
      body = `<div class="gy-ask" role="group" aria-label="${esc(`Remove ${ex.name}?`)}"><span>Remove ${esc(ex.name)}${mainsOnSol ? ` and its ${mainsOnSol} set${mainsOnSol === 1 ? "" : "s"}` : ""}?</span><button type="button" class="btn small danger" data-act="gym" data-action="rm-yes" data-ex="${esc(ex.id)}">Remove</button><button type="button" class="btn small" data-act="gym" data-action="rm-no">Keep</button></div>`;
    } else {
      const rm = `<button class="btn small quiet gy-rm" data-act="gym" data-action="remove-ex" data-ex="${esc(ex.id)}" aria-label="${esc(`Remove ${ex.name}`)}"${confirmed.length < e.sets.length ? " disabled" : ""}>Remove</button>`;
      if (cur) body = `<div class="gy-exacts">${rm}</div>`;
      else if (last)
        body = `<div class="gy-exacts"><button class="btn small gy-again" data-act="gym" data-action="again" data-ex="${esc(ex.id)}" aria-label="${esc(`Same again: ${ex.name}, ${GY.setSpokenOf(last)}`)}">${GY.icon("mdi:repeat")}Same again · ${esc(GY.setOf(last))}</button>${rm}</div>`;
      else
        body = `<div class="gy-exacts"><button class="btn small" data-act="gym" data-action="cur" data-ex="${esc(ex.id)}">${GY.icon("mdi:plus")}Log a set</button>${rm}</div>`;
    }
    const wait =
      (failed
        ? `<p class="gy-wait">${GY.icon("mdi:alert-circle-outline")}${failed} couldn't be sent: tap it to retry or discard</p>`
        : "") +
      (waiting ? `<p class="gy-wait">${GY.icon("mdi:cloud-off-outline")}${waiting} waiting to send</p>` : "");
    return `<div class="card gy-exc${cur ? " cur" : ""}" data-flip="gyex:${esc(ex.id)}">${head}${prev}${chips ? `<div class="gy-chips" role="group" aria-label="${esc(`${ex.name} sets`)}">${chips}</div>` : ""}${wait}${body}</div>`;
  }

  // The Done control (a card's header, the logger's header).
  _gymDoneBtn(ex, cls = "") {
    return `<button class="gy-donebtn${cls}" type="button" data-act="gym" data-action="done" data-ex="${esc(ex.id)}" aria-label="${esc(`Mark ${ex.name} done`)}">${GY.icon("mdi:check-bold")}Done</button>`;
  }

  // Best for an exercise, "Best: 185×6" from `best`, or "First time". Last time is its own
  // row under the card's header (_gymPrevRow), because its sets are buttons.
  // `beat` (_gymBeatLift): from the set log instead, kept for the visit: "First time" when
  // the lift has no finished workout before this one, and the best of finished workouts.
  _gymPrevLines(ex, beat = null) {
    if (beat) {
      const out = [];
      if (!beat.info.has) out.push("First time");
      if (beat.best && (Number(beat.best.weight) > 0 || Number(beat.best.reps) > 0))
        out.push(`Best: ${solAppLogic.gymSetsLine([beat.best])}`);
      return out;
    }
    const c = this._gymExercise(ex.id) || ex;
    const out = [];
    if (!this._gymPrevSets(c).length) out.push("First time");
    if (c.best && (Number(c.best.weight) > 0 || Number(c.best.reps) > 0))
      out.push(`Best: ${solAppLogic.gymSetsLine([c.best])}`);
    return out;
  }

  // Last time's sets: `last_sets`, or an older backend's single `last`.
  _gymPrevSets(c) {
    if (Array.isArray(c?.last_sets) && c.last_sets.length) return c.last_sets;
    return c?.last ? [c.last] : [];
  }

  // "Last time (Nov 11): 180×6 180×6 175×8", each set a button that fills the dock's weight and
  // reps (both sides for a one-side set) and opens the dock on this lift. It logs nothing.
  //
  // `beat` (_gymBeatLift plus `targetNo`): "To beat (Nov 28)" with last time's sets from the
  // set log (its date is that workout's own day, never the workout in progress), and on the lift
  // the logger is open on, the set the user is about to log (or is editing) marked as the target: the
  // sun fill and a small badge with the logger line's target icon, which takes no room.
  // A chip's width never depends on being the target, so the row never re-wraps when
  // the target moves or goes). A drop is never the target; it still fills the logger.
  _gymPrevRow(ex, beat = null) {
    if (beat) {
      const last = beat.last;
      if (!last?.sets.length) return "";
      const when = last.date ? this._gymShort(last.date) : "";
      const chips = this._gymBeatChips(ex, beat);
      return `<div class="gy-prev gy-tobeat" role="group" aria-label="${esc(`To beat, last time${when ? ` on ${when}` : ""}`)}"><span class="gy-prevl">To beat${when ? ` (${esc(when)})` : ""}</span>${chips}</div>`;
    }
    const c = this._gymExercise(ex.id) || ex;
    const sets = this._gymPrevSets(c);
    if (!sets.length) return "";
    const when = c.last?.date ? this._gymShort(c.last.date) : "";
    // A drop is marked ↘ (gymSetsLine) and fills the logger like any other set.
    const chips = sets
      .map(
        (x, i) =>
          `<button class="gy-sc static gy-lastset${x.drop ? " drop" : ""}" type="button" data-act="gym" data-action="last-fill" data-ex="${esc(ex.id)}" data-i="${i}" aria-label="${esc(`Put ${x.drop ? "the drop, " : ""}${GY.setSpokenOf(x)}${x.drop ? "," : ""} in the logger`)}">${esc(solAppLogic.gymSetsLine([x]))}</button>`,
      )
      .join("");
    return `<div class="gy-prev" role="group" aria-label="${esc(`Last time${when ? `, ${when}` : ""}`)}"><span class="gy-prevl">Last time${when ? ` (${esc(when)})` : ""}</span>${chips}</div>`;
  }

  // Last time's sets as chips, each a button that fills the logger; the target set carries
  // the badge. Shared by the To beat row and the lift page's To beat section.
  _gymBeatChips(ex, beat) {
    let n = 0;
    return (beat.last?.sets || [])
      .map((x, i) => {
        if (!x.drop) n += 1;
        const target = !x.drop && n === beat.targetNo;
        const label = x.drop
          ? `Last time's drop, ${GY.setSpokenOf(x)}. Put it in the logger`
          : `${target ? `To beat now, last time's set ${n}` : `Last time's set ${n}`}: ${GY.setSpokenOf(x)}. Put it in the logger`;
        return `<button class="gy-sc static gy-lastset${x.drop ? " drop" : ""}${target ? " gy-target" : ""}" type="button" data-act="gym" data-action="last-fill" data-ex="${esc(ex.id)}" data-i="${i}" aria-label="${esc(label)}">${esc(solAppLogic.gymSetsLine([x]))}${target ? `<span class="gy-tgt" aria-hidden="true">${GY.icon("mdi:target")}</span>` : ""}</button>`;
      })
      .join("");
  }

  // The dock: the current exercise's logger, pinned to the bottom of the sheet (sticky) so
  // it stays under the thumb while the picture and cards scroll above. Always the same height
  // for one exercise (the rest row is there before the first set too), so logging never moves
  // anything. Name and set number; the rest timer with −30 s / +30 s; weight ±5 (±2.5 under it)
  // and reps ±1 (5, 8, 10 under it), both typeable on the number keypad; plates for a barbell;
  // Log set and Same again, or Save, Delete and Cancel while a set is being edited.
  _gymDock(s, w, entries, nextArea = null) {
    if (s.view !== "log" || !s.cur) return "";
    const e = entries.find((x) => x.exercise.id === s.cur);
    if (!e) return "";
    const p = this._gymDockParts(s, w, e, nextArea);
    return `<div class="gy-dock${p.editing ? " editing" : ""}" role="group" aria-label="${esc(`Log ${p.ex.name}`)}"><div class="gy-dockh"><b>${esc(p.ex.name)}</b>${p.state ? `<span>${p.state}</span>` : ""}${p.doneB}${p.pill || p.next}</div>${p.qerr && !p.beatLine ? `<p class="gy-wait gy-qerr">${esc(p.qerr)}</p>` : ""}${p.rest}${p.beatLine}<div class="gy-steps">${p.weight}${p.reps}</div>${p.plates}${p.acts}</div>`;
  }

  // The logger's pieces, assembled by the dock above (desktop) or laid out in
  // the lift page itself (gym-lift.js _gymLiftControls).
  _gymDockParts(s, w, e, nextArea = null) {
    const ex = e.exercise;
    const editing = s.edit ? e.sets.find((x) => x.id === s.edit) : null;
    // Numbers count main sets; a drop being edited carries its main set's number.
    const at = editing ? e.sets.indexOf(editing) : -1;
    const no = editing ? solAppLogic.gymSetNos(e.sets)[at] : null;
    const n = no ? no.n : solAppLogic.gymMainSets(e.sets).length + 1;
    const isDrop = Boolean(no?.drop);
    const itsDrops = editing && !isDrop ? e.sets.filter((x) => x.drop_of === editing.id).length : 0;
    const last = solAppLogic.gymLastMain(e.sets);
    const btn = (k, d, label, icon, cls = "") =>
      `<button class="gy-sb${cls}" type="button" data-act="gym" data-action="${k}" data-d="${d}" aria-label="${label}">${icon}</button>`;
    const equip = ex.equipment || this._gymExercise(ex.id)?.equipment;
    const barbell = equip === "barbell";
    const platesOpen = barbell && this._readPref("gym-plates", "") === "1";
    const weight = `<div class="gy-step" role="group" aria-label="Weight in pounds"><span class="gy-stepl">Weight · lb</span>
      <div class="gy-stepc">${btn("w", -5, "Weight minus 5", GY.icon("mdi:minus"))}<input class="gy-sv" name="gym-w" type="text" inputmode="decimal" data-carry="${esc(ex.id)}" enterkeyhint="done" autocomplete="off" value="${esc(solAppLogic.gymW(s.w))}" aria-label="Weight in pounds">${btn("w", 5, "Weight plus 5", GY.icon("mdi:plus"))}</div>
      <div class="gy-fine">${btn("w", -2.5, "Weight minus 2.5", "−2.5", " fine")}${btn("w", 2.5, "Weight plus 2.5", "+2.5", " fine")}${barbell ? `<button class="gy-sb fine gy-platebtn${platesOpen ? " on" : ""}" type="button" data-act="gym" data-action="plates" aria-expanded="${platesOpen}" aria-label="Plates per side">${GY.icon("mdi:weight")}</button>` : ""}</div></div>`;
    // The small L·R switch beside "Reps": one arm or one leg at a time. On, the reps
    // stepper becomes a left and a right one in the same space; it is still one set.
    const sideBtn = `<button class="gy-side${s.u ? " on" : ""}" type="button" data-act="gym" data-action="sides" aria-pressed="${s.u}" aria-label="L R: one side at a time, reps for each arm or leg">L·R</button>`;
    const sideRow = (k, name, v, word) =>
      `<div class="gy-stepc gy-sidec"><span class="gy-sidek" aria-hidden="true">${k}</span><button class="gy-sb" type="button" data-act="gym" data-action="rs" data-side="${k}" data-d="-1" aria-label="${word} reps minus 1">${GY.icon("mdi:minus")}</button><input class="gy-sv" name="${name}" type="text" inputmode="numeric" data-carry="${esc(ex.id)}" enterkeyhint="done" autocomplete="off" value="${esc(String(v))}" aria-label="${word} reps"><button class="gy-sb" type="button" data-act="gym" data-action="rs" data-side="${k}" data-d="1" aria-label="${word} reps plus 1">${GY.icon("mdi:plus")}</button></div>`;
    const reps = s.u
      ? `<div class="gy-step gy-sides" role="group" aria-label="Reps for each side"><span class="gy-stepl">Reps${sideBtn}</span>
      ${sideRow("L", "gym-rl", s.rl, "Left")}${sideRow("R", "gym-rr", s.rr, "Right")}</div>`
      : `<div class="gy-step" role="group" aria-label="Reps"><span class="gy-stepl">Reps${sideBtn}</span>
      <div class="gy-stepc">${btn("r", -1, "Reps minus 1", GY.icon("mdi:minus"))}<input class="gy-sv" name="gym-r" type="text" inputmode="numeric" data-carry="${esc(ex.id)}" enterkeyhint="done" autocomplete="off" value="${esc(String(s.r))}" aria-label="Reps">${btn("r", 1, "Reps plus 1", GY.icon("mdi:plus"))}</div>
      <div class="gy-fine">${[5, 8, 10].map((v) => `<button class="gy-sb fine${Number(s.r) === v ? " on" : ""}" type="button" data-act="gym" data-action="r-set" data-v="${v}" aria-label="${v} reps">${v}</button>`).join("")}</div></div>`;
    const label = esc(GY.set(s.w, s.r, s.u ? [s.rl, s.rr] : null));
    const plates = platesOpen ? this._gymPlatesRow(s.w) : "";
    const busy = this._busy.has("gym-finish");
    // A set still in the queue (waiting, refused, or on its way: P1) is changed through the queue
    // (q-save), never by its "tmp-" id. "Don't send" can't stop one already on its way.
    const queued = editing && editing.qkey ? editing : null;
    const qSending = Boolean(queued && !queued.waiting && !queued.failed);
    const acts = queued
      ? `<div class="gy-dockacts"><button class="btn primary gy-log" data-act="gym" data-action="q-save" data-key="${esc(queued.qkey)}">${queued.failed ? "Retry" : "Save"} · <span class="gy-loglbl">${label}</span></button><button class="btn gy-dockx danger" data-act="gym" data-action="q-discard" data-key="${esc(queued.qkey)}" aria-label="${esc(`Don't send ${GY.setNo(no)}`)}"${qSending ? " disabled" : ""}>${GY.icon("mdi:cloud-remove-outline")}<span>Don't send</span></button><button class="btn gy-dockx" data-act="gym" data-action="set-cancel" aria-label="Cancel">${GY.icon("mdi:close")}</button></div>`
      : editing
        ? `<div class="gy-dockacts"><button class="btn primary gy-log" data-act="gym" data-action="set-save" data-set="${esc(editing.id)}">Save ${isDrop ? "drop" : `set ${n}`} · <span class="gy-loglbl">${label}</span></button><button class="btn gy-dockx danger" data-act="gym" data-action="set-del" data-set="${esc(editing.id)}" aria-label="${esc(`Delete ${GY.setNo(no)}${itsDrops ? ` and ${GY.drops(itsDrops)}` : ""}`)}">${GY.icon("mdi:delete-outline")}</button><button class="btn gy-dockx" data-act="gym" data-action="set-cancel" aria-label="Cancel editing">${GY.icon("mdi:close")}</button></div>`
        : `<div class="gy-dockacts"><button class="btn primary gy-log" data-act="gym" data-action="log" data-ex="${esc(ex.id)}"${busy ? " disabled" : ""}>${GY.icon("mdi:check-bold")}Log set ${n} · <span class="gy-loglbl">${label}</span></button><button class="btn gy-dockx gy-again" data-act="gym" data-action="again" data-ex="${esc(ex.id)}" aria-label="${esc(last ? `Same again: ${GY.setSpokenOf(last)}` : "Same again: no set yet")}"${last && !busy ? "" : " disabled"}>${GY.icon("mdi:repeat")}<span>Same</span></button></div>`;
    const rest = this._gymRestRow(w, ex.id);
    // Next lift, while a slot is empty, in the header's fixed 40 px row (it never moves
    // anything); plain "Set n" gives way to it, since Log set says the number too.
    const next = nextArea
      ? `<button class="gy-rc gy-next" type="button" data-act="gym" data-action="pick" data-area="${esc(nextArea)}" aria-label="${esc(`Next lift: add a ${solAppLogic.gymName(nextArea).toLowerCase()} exercise`)}">${GY.icon("mdi:plus")}Next lift</button>`
      : "";
    // Fix it afterwards: ↘ Drop in the same fixed row, in Next lift's place, while a set
    // that is on Sol is edited. Pressed for a drop (tap: an ordinary set again); else it attaches
    // the set to the nearest main set before it. Not offered on a set with drops of its own, or
    // when no main set comes before it.
    const what = isDrop ? "Drop" : `Set ${n}`;
    const before = editing && !isDrop ? solAppLogic.gymMainSets(e.sets.slice(0, at)).length : 0;
    const pill =
      editing && !queued && this._gymDrops() && !itsDrops && (isDrop || before)
        ? `<button class="gy-rc gy-next gy-dropb${isDrop ? " on" : ""}" type="button" data-act="gym" data-action="set-drop" data-set="${esc(editing.id)}" aria-pressed="${isDrop}" aria-label="${esc(`Drop after set ${isDrop ? n : before}`)}">↘ Drop</button>`
        : "";
    // A refused set's reason. With the numbers to beat it takes the logger line's place (one
    // fixed height); without them it is an extra line.
    const qerr = queued?.failed
      ? this._gymQueue().find((q) => q.key === queued.qkey)?.error || "Sol refused it."
      : null;
    const beatLine = this._gymBeatDockLine(s, w, e, qerr);
    const state = queued
      ? queued.failed
        ? `${what} couldn't be sent`
        : qSending
          ? `${what} sending`
          : `${what} not sent yet`
      : editing
        ? `Editing ${what.toLowerCase()}`
        : next
          ? ""
          : `Set ${n}`;
    // Done for this lift once it has a set (not while a set is open for editing), in the
    // header's fixed 40 px row: the row keeps its height with or without it.
    const doneB = !editing && e.sets.length ? this._gymDoneBtn(ex, " gy-dockdone") : "";
    return {
      ex,
      editing,
      queued,
      isDrop,
      n,
      what,
      state,
      doneB,
      pill,
      next,
      qerr,
      rest,
      beatLine,
      weight,
      reps,
      plates,
      acts,
    };
  }

  // The dock's rest row: the timer (or its target before the first set) and −30 s / +30 s.
  _gymRestRow(w, exId) {
    const r = this._gymRestLoad();
    const running = r?.start && r.workout === w.id && r.ex === exId;
    const target = r?.workout === w.id ? this._gymRestTargetFor(exId) : 120;
    let chip;
    if (running) {
      const v = solAppLogic.gymRest(r.start, target, Date.now());
      this._gymTickOn();
      chip = `<span class="gy-rest${v.done ? " done" : ""}" data-gy-rest style="--p:${v.p.toFixed(3)}" role="timer" aria-label="${esc(`Rest timer, target ${v.targetText}`)}">${GY.icon("mdi:timer-sand")}<span>Rest <b class="gy-restt">${v.text}</b><small> / ${v.targetText}</small></span></span>`;
    } else
      chip = `<span class="gy-rest idle" aria-label="${esc(`Rest timer, ${solAppLogic.gymClock(target)} after each set`)}">${GY.icon("mdi:timer-sand")}<span>Rest <b>${solAppLogic.gymClock(target)}</b></span></span>`;
    return `<div class="gy-restrow">${chip}<button class="gy-rc" type="button" data-act="gym" data-action="rest" data-ex="${esc(exId)}" data-d="-30" aria-label="Rest target 30 seconds shorter">−30s</button><button class="gy-rc" type="button" data-act="gym" data-action="rest" data-ex="${esc(exId)}" data-d="30" aria-label="Rest target 30 seconds longer">+30s</button></div>`;
  }

  // Plates per side for the weight in the dock (barbell lifts): "185 = 45 + 25 per side", and
  // the bar (45, 35 or 15 lb, remembered): one row, the bar chip steps to the next bar.
  _gymPlatesRow(weight) {
    const bar = Number(this._readPref("gym-bar", "45")) || 45;
    const bars = solAppLogic.GYM_BARS;
    const next = bars[(bars.indexOf(bar) + 1) % bars.length] || 45;
    const text = solAppLogic.gymPlatesText(weight, bar) || "Set a weight";
    // No data-v (it changed with every tap, so the tap guard took a quick second tap for
    // another control); the handler steps from the remembered bar.
    return `<div class="gy-plates"><span class="gy-platet" aria-live="polite">${esc(text)}</span><button class="gy-barb" type="button" data-act="gym" data-action="bar" aria-label="${esc(`Bar ${bar} pounds. Change to ${next}`)}"><small>Bar</small> ${bar}</button></div>`;
  }

  // The quick line's preview when it found more than one set: what will be logged, then
  // Log them or Cancel.
  _gymQuickPreview(s) {
    const q = s.quick;
    if (!q) return "";
    // One set ("5x5" may mean five sets of five) reads "1 set · 5 lb × 5", so the weight is
    // plain to see before it is saved.
    const n = q.list.length;
    const set = (x) => GY.set(x.w, x.r, q.lr ? [x.r, x.r] : null);
    // The lighter sets that will be logged as drops are shown as drops, numbered by main set.
    const plan = solAppLogic.gymLineDrops(
      q.list,
      Boolean(this._gymDropFor(q.exId, q.list[0].w)),
      this._gymDrops(),
    );
    const nd = plan.filter((p) => p != null).length;
    const nm = n - nd;
    const count = [nm ? `${nm} set${nm === 1 ? "" : "s"}` : "", nd ? `${nd} drop${nd === 1 ? "" : "s"}` : ""]
      .filter(Boolean)
      .join(" and ");
    const head =
      n === 1
        ? `${q.name}: ${count} · ${Number(q.list[0].w) > 0 ? `${solAppLogic.gymW(q.list[0].w)} lb × ${q.lr ? `L${q.list[0].r} R${q.list[0].r}` : q.list[0].r}` : set(q.list[0])}`
        : `${q.name}: ${count}`;
    let k = 0;
    return `<div class="gy-qprev" role="group" aria-label="Check before logging"><p>${esc(head)}</p><div class="gy-chips">${q.list.map((x, i) => `<span class="gy-sc static${plan[i] != null ? " drop" : ""}"><small>${plan[i] != null ? "↘" : ++k}</small>${esc(set(x))}</span>`).join("")}</div><div class="gy-qbtns"><button class="btn small primary" type="button" data-act="gym" data-action="quick-yes">${nd ? (n === 1 ? "Log 1 drop" : "Log them") : n === 1 ? "Log 1 set" : `Log ${n} sets`}</button><button class="btn small" type="button" data-act="gym" data-action="quick-no">Cancel</button></div></div>`;
  }

  // The catalog, filtered to the tapped slot's area (or every area), with search. Each lift has
  // ⋯: Hide this lift (Delete for one of the user's own), through gym_exercise_archive; Hidden
  // lifts at the end lists them to show again.
  _gymPickView(s, w, { side = false } = {}) {
    const L = solAppLogic;
    const c = this._gymCat || {};
    const title = s.area ? `Add ${L.gymName(s.area).toLowerCase()} exercise` : "Add an exercise";
    const chips = s.area
      ? `<div class="gy-picks" role="group" aria-label="Which exercises"><button class="chip gy-pick${s.allAreas ? "" : " on"}" data-act="gym" data-action="all-areas" data-v="0" aria-pressed="${!s.allAreas}">${esc(L.gymName(s.area))}</button><button class="chip gy-pick${s.allAreas ? " on" : ""}" data-act="gym" data-action="all-areas" data-v="1" aria-pressed="${Boolean(s.allAreas)}">All areas</button></div>`
      : "";
    const list = c.items
      ? this._gymPickList(s, w)
      : c.error
        ? `<div class="gy-none">Exercises didn't load. <button class="link-inline" data-act="gym" data-action="cat-retry">Try again</button></div>`
        : `<div class="gy-none" role="status">Loading exercises…</div>`;
    // Beside the workout on desktop: no second sheet title (the workout's name is it), and Back
    // reads as closing the list.
    // Back leads to the lift the list was opened from, else to the workout (w-back).
    const backTo =
      (s.pickFrom && this._gymEntries(w).find((e) => e.exercise.id === s.pickFrom)?.exercise.name) ||
      w.name ||
      "Workout";
    const top = side
      ? `<button class="link-inline gy-back" data-act="gym" data-action="w-back">${GY.icon("mdi:close")}Close the list</button><h4 class="gy-sideh">${esc(title)}</h4>`
      : this._gymSubHead(backTo, title) ||
        `<button class="link-inline gy-back" data-act="gym" data-action="w-back">${GY.icon("mdi:chevron-left")}${esc(w.name || "Workout")}</button><h3 id="sheet-title">${esc(title)}</h3>`;
    const html = `${top}
      <label class="gy-search"><span class="sr">Search exercises</span>${GY.icon("mdi:magnify")}<input name="gym-q" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Search exercises" value="${esc(s.q || "")}"></label>
      ${chips}<div class="card list gy-results" aria-live="polite">${list}</div>
      <button class="card row gy-addown" data-act="gym" data-action="custom">${GY.icon("mdi:plus-circle-outline")}<div class="main"><div class="title">Add your own</div><div class="sub">Name it and pick its muscles</div></div></button>
      <button class="card row gy-addown gy-hiddenbtn" data-act="gym" data-action="hidden">${GY.icon("mdi:eye-off-outline")}<div class="main"><div class="title">Hidden lifts</div><div class="sub">Lifts you hid from this list</div></div><ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
    return side ? html : `<div class="gy-flow gy-subv">${html}</div>`;
  }

  _gymPickList(s, w) {
    const L = solAppLogic;
    const areas = this._gymAreas();
    const q = String(s.q || "")
      .toLowerCase()
      .replace(/-/g, " ")
      .trim();
    const words = q.split(/\s+/).filter(Boolean);
    const want = s.area && !s.allAreas ? new Set(L.gymAreaMuscles(s.area, areas)) : null;
    const inWo = new Set(
      (w.exercises || []).map((e) => e.exercise?.id).concat(this._gymPicks(w.id).map((p) => p.id)),
    );
    const list = this._gymCatalog()
      .filter((e) => !e.archived)
      .filter((e) => !want || (e.primary || []).some((m) => want.has(m)))
      .filter((e) => words.every((x) => e.name.toLowerCase().replace(/-/g, " ").includes(x)))
      // Lifts already in this workout go last (they stay listed, marked Added).
      .sort(
        (a, b) =>
          Number(inWo.has(a.id)) - Number(inWo.has(b.id)) ||
          Number(Boolean(b.last)) - Number(Boolean(a.last)) ||
          String(b.last?.date || "").localeCompare(String(a.last?.date || "")) ||
          a.name.localeCompare(b.name),
      )
      .slice(0, 80);
    if (!list.length)
      return `<div class="gy-none">${q ? `Nothing matches “${esc(s.q)}”.` : "No exercises for this area yet."} Add your own below.</div>`;
    return list
      .map((e) => {
        const muscles = [...(e.primary || []), ...(e.secondary || [])]
          .slice(0, 3)
          .map((m) => L.gymName(m))
          .join(", ");
        const meta = [muscles, e.equipment ? L.gymName(e.equipment) : "", e.custom ? "yours" : ""]
          .filter(Boolean)
          .join(" · ");
        const last = e.last
          ? `<span class="gy-last"><b>${esc(GY.setOf(e.last))}</b>${e.last.date ? `<small>${esc(this._gymWhen(e.last.date))}</small>` : ""}</span>`
          : "";
        const added = inWo.has(e.id);
        const spoken = `${e.name}. ${meta}${e.last ? `. Last time ${GY.setSpokenOf(e.last)}` : ""}${added ? ". In this workout" : ""}`;
        const open = s.menu === e.id;
        const menu = open
          ? `<div class="gy-exmenu" role="group" aria-label="${esc(e.name)}"><span>${e.custom ? "Delete this lift? Past sets keep it." : "Hide this lift from the list? Past sets keep it."}</span><button class="btn small danger" data-act="gym" data-action="ex-hide" data-ex="${esc(e.id)}">${e.custom ? "Delete" : "Hide this lift"}</button><button class="btn small" data-act="gym" data-action="ex-menu" data-ex="">Cancel</button></div>`
          : "";
        return `<div class="gy-exitem${open ? " open" : ""}"><button class="row gy-exrow" data-act="gym" data-action="pick-ex" data-ex="${esc(e.id)}" aria-label="${esc(spoken)}"><div class="main"><div class="title">${esc(e.name)}${added ? ` <span class="dchip quiet">Added</span>` : ""}</div><div class="sub">${esc(meta)}</div></div>${last}</button><button class="gy-exmore" data-act="gym" data-action="ex-menu" data-ex="${esc(open ? "" : e.id)}" aria-expanded="${open}" aria-label="${esc(`More for ${e.name}`)}">${GY.icon("mdi:dots-horizontal")}</button>${menu}</div>`;
      })
      .join("");
  }

  // Hidden lifts: read with include_archived (an older backend refuses the key: then this
  // says the update is needed), each with Show again.
  _gymHiddenView(s, w) {
    const h = this._gymHiddenS || {};
    let body;
    if (h.error) body = `<div class="gy-none">${esc(h.error)}</div>`;
    else if (!h.items) body = `<div class="gy-none" role="status">Loading…</div>`;
    else if (!h.items.length)
      body = `<div class="gy-none">No hidden lifts. Hide one with ⋯ in the exercise list.</div>`;
    else {
      body = h.items
        .map(
          (e) =>
            `<div class="row gy-hidrow"><div class="main"><div class="title">${esc(e.name)}</div><div class="sub">${esc([e.equipment ? solAppLogic.gymName(e.equipment) : "", e.custom ? "yours" : ""].filter(Boolean).join(" · "))}</div></div><button class="btn small" data-act="gym" data-action="ex-unhide" data-ex="${esc(e.id)}"${this._busy.has(`gym-arch:${e.id}`) ? " disabled" : ""}>Show again</button></div>`,
        )
        .join("");
    }
    const top =
      this._gymSubHead("Exercises", "Hidden lifts") ||
      `<button class="link-inline gy-back" type="button" data-act="gym" data-action="w-pickback">${GY.icon("mdi:chevron-left")}Exercises</button><h3 id="sheet-title">Hidden lifts</h3>`;
    return `<div class="gy-flow gy-sub gy-subv">${top}<p>Hidden lifts stay in past workouts and records; they just leave the list.</p><div class="card list gy-results">${body}</div></div>`;
  }

  _gymHiddenLoad() {
    const h = (this._gymHiddenS = { items: null, error: null });
    this._send({ type: "sol_habits/gym_exercises", include_archived: true })
      .then((list) => {
        h.items = (Array.isArray(list) ? list : []).filter((e) => e && e.archived);
      })
      .catch((error) => {
        h.error = this._gymNewerError(error)
          ? "Hidden lifts need a newer Sol server."
          : `Hidden lifts didn't load. ${solAppLogic.sentence(this._errorMessage(error))}`;
      })
      .finally(() => this._queueRender(true));
  }

  // An older integration: an unknown command, or a key its schema doesn't know.
  _gymNewerError(error) {
    return (
      error?.code === "unknown_command" ||
      error?.code === "invalid_format" ||
      /unknown command|extra keys not allowed/i.test(`${error?.message || ""}`)
    );
  }

  // Hides (archived true) or shows again (false) a lift. Hiding offers Undo.
  _gymArchive(id, archived) {
    const ex = this._gymExercise(id) ||
      this._gymHiddenS?.items?.find((e) => e.id === id) || { id, name: "The lift" };
    return this._gymWrite(
      `gym-arch:${id}`,
      { type: "sol_habits/gym_exercise_archive", exercise_id: id, archived },
      {
        failText: archived ? `Couldn't hide ${ex.name}.` : `Couldn't show ${ex.name} again.`,
        onFail: (error) => {
          if (!this._gymNewerError(error)) return false;
          this._showToast("Hiding lifts needs a newer Sol server.");
          return true;
        },
        onResult: (res) => {
          const c = (this._gymCat ||= {});
          const next = { ...ex, ...(res && typeof res === "object" ? res : {}), archived };
          c.items = [...(c.items || []).filter((x) => x.id !== id), next];
          if (this._gymHiddenS?.items)
            this._gymHiddenS.items = archived
              ? [...this._gymHiddenS.items.filter((x) => x.id !== id), next]
              : this._gymHiddenS.items.filter((x) => x.id !== id);
          if (archived)
            this._showToast(`${ex.name} ${ex.custom ? "deleted" : "hidden"}`, {
              label: "Undo",
              run: () => this._gymArchive(id, false),
            });
          else this._showToast(`${ex.name} is back in the list`);
        },
      },
    );
  }

  // Add your own: name, equipment, and its muscles on the body picture (tap once for primary,
  // twice for secondary, again to clear) or on the chips under it.
  _gymCustomView(s, w) {
    const L = solAppLogic;
    const p = (s.pick ||= { name: s.q || "", equipment: "barbell", load: {} });
    const sel = Object.keys(p.load);
    const chips = L.GYM_MUSCLES.map((m) => {
      const v = p.load[m];
      return `<button type="button" class="chip gy-mchip${v === "p" ? " pri" : v === "s" ? " sec" : ""}" data-act="gym" data-action="pick-muscle" data-m="${m}" aria-label="${esc(`${L.gymName(m)}: ${v === "p" ? "primary" : v === "s" ? "secondary" : "not used"}`)}">${esc(L.gymName(m))}${v ? `<small>${v === "p" ? "1st" : "2nd"}</small>` : ""}</button>`;
    }).join("");
    const busy = this._busy.has("gym-exercise");
    // On the phone Save is the header's one action (the form's submit), and Back is Cancel.
    const save = `<button class="btn small primary gy-subsave" type="submit" form="gy-custom-form"${busy ? " disabled" : ""}>Save</button>`;
    const head = this._gymSubHead("Exercises", "Add your own", save);
    const top =
      head ||
      `<button class="link-inline gy-back" type="button" data-act="page-back">${GY.icon("mdi:chevron-left")}Exercises</button><h3 id="sheet-title">Add your own exercise</h3>`;
    const foot = head
      ? ""
      : `<div class="actions"><button class="btn primary" type="submit"${busy ? " disabled" : ""}>Save and add</button><button class="btn" type="button" data-act="gym" data-action="w-pickback">Cancel</button></div>`;
    return `<div class="gy-flow gy-sub gy-subv">${top}
      <form id="gy-custom-form" data-form="gym-custom" autocomplete="off"><div class="card list"><label class="field"><span>Name</span><input name="gym-cname" type="text" maxlength="80" enterkeyhint="done" value="${esc(p.name)}" placeholder="e.g. Landmine press" required></label>
      <label class="field"><span>Equipment</span><select name="gym-cequip">${GYM_EQUIPMENT.map((x) => `<option value="${x}"${x === p.equipment ? " selected" : ""}>${esc(L.gymName(x))}</option>`).join("")}</select></label></div>
      <p class="gy-pickhelp">Tap a muscle once for <b>primary</b>, twice for <b>secondary</b>, a third time to clear.</p>
      <div class="gy-pickbody" data-bm-host="pick">${bodyMap({ load: p.load, mode: "pick", size: "lg", tap: "pick-muscle" })}<p class="gy-cap on" role="status">${
        sel.length
          ? esc(
              `Primary: ${
                sel
                  .filter((m) => p.load[m] === "p")
                  .map((m) => L.gymName(m))
                  .join(", ") || "none"
              }. Secondary: ${
                sel
                  .filter((m) => p.load[m] === "s")
                  .map((m) => L.gymName(m))
                  .join(", ") || "none"
              }.`,
            )
          : "No muscles picked yet."
      }</p></div>
      <div class="gy-mchips" role="group" aria-label="Muscles">${chips}</div>
      ${foot}</form></div>`;
  }

  _gymDayView(s, w) {
    const days = solAppLogic.gymDayOrder(
      this._gymS?.data?.day_types || [],
      this._gymS?.data?.next_day_type_id,
    );
    const row = (id, name, sub) => {
      const on = (w.day_type_id || "") === id;
      return `<button class="row gy-dayrow${on ? " on" : ""}" data-act="gym" data-action="w-day-set" data-day="${esc(id)}" aria-pressed="${on}"><div class="main"><div class="title">${esc(name)}</div><div class="sub">${esc(sub)}</div></div>${on ? `<ha-icon class="trail" icon="mdi:check" aria-hidden="true"></ha-icon>` : ""}</button>`;
    };
    const top =
      this._gymSubHead(w.name || "Workout", "Change day") ||
      `<button class="link-inline gy-back" data-act="gym" data-action="w-back">${GY.icon("mdi:chevron-left")}${esc(w.name || "Workout")}</button><h3 id="sheet-title">Change day</h3>`;
    return `<div class="gy-flow gy-sub gy-subv">${top}<p>Sets you logged stay. The slots follow the new day's focus.</p>
      <div class="card list">${days.map((d) => row(d.id, d.name, solAppLogic.gymFocusLine(d.focus) || "No focus set")).join("")}${row("", "Custom", "Any exercises, no slots")}</div></div>`;
  }

  // ---- Logging ------------------------------------------------------------------------------

  // A set goes into the queue (panel/gym.js _gymEnqueue): it shows at once, is sent in order with
  // its own key, and waits for the connection when the network is down. `rest: false` for
  // an Undo, which shouldn't restart the rest timer. `sides` [left, right] is one set done
  // one arm or one leg at a time; `reps` is then ignored. `drop` makes it a drop of a main
  // set, named by that set's key ({ key }) or, when this phone doesn't know the key, its id
  // ({ id }); either goes out with the add itself (panel/gym.js _gymFlush).
  _gymAddSet(
    exId,
    weight,
    reps,
    key = null,
    { rest = true, area = undefined, at = -1, sides = null, drop = null } = {},
  ) {
    const a = this._gymS?.data?.active;
    if (!a) return this._showToast("No workout in progress.");
    if (this._busy.has("gym-finish")) return this._showToast("Finishing the workout…");
    const w = solAppLogic.gymStep(weight, 0);
    const r = Math.round(Number(reps));
    if (!solAppLogic.gymRepsOk(r, sides)) return this._showToast("Reps go from 1 to 200.");
    const fields = solAppLogic.gymRepsFields(r, sides);
    const entry = this._gymEntries(this._gymActive()).find((e) => e.exercise.id === exId);
    const ex = entry?.exercise ||
      this._gymExercise(exId) || { id: exId, name: "Exercise", primary: [], secondary: [] };
    this._gymAddPick(a.id, ex, area !== undefined ? area : entry?.area || null, at);
    this._gymCurRemember(a.id, exId, "logged");
    const k = key || this._key("gym-set", exId);
    this._haptic("light");
    if (!this._gymDrops()) drop = null;
    this._announce(`${ex.name}: ${drop ? "drop" : "set"} logged, ${GY.setSpoken(w, fields.reps, sides)}`);
    if (rest) this._gymRestStart(a.id, exId);
    const sent = this._gymEnqueue({
      key: k,
      workout: a.id,
      exercise_id: exId,
      weight: w,
      ...fields,
      drop_of_key: drop?.key || null,
      drop_of: drop?.key ? null : (drop?.id ?? null),
      exercise: {
        id: ex.id,
        name: ex.name,
        primary: ex.primary || [],
        secondary: ex.secondary || [],
        equipment: ex.equipment,
      },
    });
    // The Live Activity and Home Assistant's rest timer (panel/gym-live.js), once the set is
    // in the queue so its count includes it.
    if (rest) this._gymLiveSet(exId, { weight: w, reps: fields.reps, sides, drop: Boolean(drop) });
    return sent;
  }

  // `sides` [left, right] makes the set one side at a time; without it, reps alone make it
  // an ordinary set again.
  _gymUpdateSet(setId, weight, reps, sides = null) {
    const a = this._gymS?.data?.active;
    if (!a) return;
    // A set not on Sol yet has no id there: the change goes through the queue.
    if (String(setId).startsWith("tmp-"))
      return this._gymQueueEdit(String(setId).slice(4), weight, reps, sides);
    const r = Math.round(Number(reps));
    if (!solAppLogic.gymRepsOk(r, sides)) return this._showToast("Reps go from 1 to 200.");
    const w = solAppLogic.gymStep(weight, 0);
    const fields = solAppLogic.gymRepsFields(r, sides);
    // Back to an ordinary set says so with null sides (an older app's reps alone keep them).
    const sent = sides
      ? { reps_left: sides[0], reps_right: sides[1] }
      : { reps: r, reps_left: null, reps_right: null };
    return this._gymWrite(
      `gym-setx:${setId}`,
      { type: "sol_habits/gym_set_update", set_id: setId, weight: w, ...sent },
      {
        op: { workout: a.id, op: "update", id: setId, weight: w, ...fields },
        failText: "Couldn't change the set.",
        onResult: (wk) => this._gymTake(wk),
        retry: () => this._gymUpdateSet(setId, w, r, sides),
      },
    );
  }

  // ---- Drop sets. No button: a lighter set logged
  // within 90 seconds of the lift's previous set is a drop of the lift's last main set.

  // The main set a set of `weight` logged now would be a drop of (logic.js gymDropParent), or
  // null. "Previous set" is the phone's own last-set time (the rest timer keeps it, and the lift).
  _gymDropFor(exId, weight) {
    const a = this._gymS?.data?.active;
    if (!a || !this._gymDrops()) return null;
    const r = this._gymRestLoad();
    const since = r?.workout === a.id && r.ex === exId && r.lastSetAt ? Date.now() - r.lastSetAt : null;
    const sets = (this._gymActive()?.exercises || []).find((e) => e.exercise?.id === exId)?.sets || [];
    return solAppLogic.gymDropParent(sets, weight, since, true);
  }

  // The logger back on the lift's last main set after a drop. What the user typed in the dock is put
  // back first: a redraw carries a typed value over while its field starts from the same value
  // (index.js _typedFields), and after a drop the fields start from the main set's again.
  _gymAfterDrop(s, exId) {
    for (const f of this.shadowRoot?.querySelectorAll("#sheet .gy-dock input[name]") || [])
      f.value = f.defaultValue;
    this._gymSetCur(s, exId, this._gymActive());
  }

  // How a new set names that main set: by its key (still queued, or sent by this phone), else by
  // its id.
  _gymDropRef(main) {
    if (!main) return null;
    const key = main.qkey || this._gymKeyOf(main.id);
    return key ? { key } : { id: main.id };
  }

  // Attaches a set on Sol to a main set (its id), or makes it an ordinary set again (null).
  _gymSetDrop(setId, mainId) {
    const a = this._gymS?.data?.active;
    if (!a) return null;
    return this._gymWrite(
      `gym-setd:${setId}`,
      { type: "sol_habits/gym_set_update", set_id: setId, drop_of: mainId },
      {
        op: { workout: a.id, op: "update", id: setId, drop_of: mainId },
        failText: mainId ? "Couldn't make it a drop." : "Couldn't make it an ordinary set.",
        onResult: (wk) => this._gymTake(wk),
        retry: () => this._gymSetDrop(setId, mainId),
      },
    );
  }

  // "Not a drop" on the toast: the set logged with `key` becomes an ordinary set. Still queued,
  // it loses its link; on its way, Sol's answer is waited for; on Sol, it is changed there.
  async _gymNotDrop(key, exId) {
    const find = () => this._gymQueue().find((x) => x.key === key);
    const until = Date.now() + 20_000;
    while (Date.now() < until && find() && this._gymSending === key)
      await new Promise((r) => setTimeout(r, 100));
    const e = find();
    if (e) {
      e.drop_of_key = null;
      e.drop_of = null;
      this._gymQueueSave([...this._gymQueue()]);
    } else {
      const id = this._gymSetIds?.get(key);
      if (id == null) return this._showToast("Couldn't tell which set that was. Tap it and turn Drop off.");
      this._gymSetDrop(id, null);
    }
    this._haptic("selection");
    this._announce("Now an ordinary set");
    // It is the lift's last main set now: the logger follows it.
    const s = this._sheet?.kind === "gym-workout" ? this._sheet : null;
    if (s && (s.view === "log" || s.view === "lift") && s.cur === exId && !s.edit)
      this._gymSetCur(s, exId, this._gymActive());
    this._queueRender(true);
  }

  // Undo of a deleted set: the same set again with a new key, then its drops naming that key. A
  // deleted drop names its original main set while that is still in the workout.
  _gymReAdd(exId, set, drops = [], opts = {}) {
    const key = this._key("gym-set", exId);
    const main =
      set.drop_of != null
        ? (this._gymActive()?.exercises || [])
            .flatMap((e) => e.sets)
            .find((x) => x.id === set.drop_of && x.drop_of == null)
        : null;
    this._gymAddSet(exId, set.weight, set.reps, key, {
      rest: false,
      sides: solAppLogic.gymSides(set),
      drop: this._gymDropRef(main),
      ...opts,
    });
    for (const d of drops)
      this._gymAddSet(exId, d.weight, d.reps, null, {
        rest: false,
        sides: solAppLogic.gymSides(d),
        drop: { key },
        ...opts,
      });
    // The logger follows the lift's last main set, which may be the one just brought back.
    const s = this._sheet?.kind === "gym-workout" ? this._sheet : null;
    if (s && (s.view === "log" || s.view === "lift") && s.cur === exId && !s.edit)
      this._gymSetCur(s, exId, this._gymActive());
  }

  // Deletes a set; `undo` (default) offers Undo, which logs the same weight and reps again with a
  // new key (it lands at the end of that exercise's sets). A main set's drops go with it
  // (they are one set), and Undo brings them back attached (_gymReAdd).
  // `onFail`: the caller reports the failure itself (a typed line's Undo).
  _gymDeleteSet(setId, { undo = true, onFail = null } = {}) {
    const a = this._gymS?.data?.active;
    if (!a) return;
    const act = this._gymActive();
    const owner = (act?.exercises || []).find((e) => e.sets.some((x) => x.id === setId));
    const set = owner?.sets.find((x) => x.id === setId);
    const drops = set && set.drop_of == null ? owner.sets.filter((x) => x.drop_of === setId) : [];
    this._haptic("light");
    return this._gymWrite(
      `gym-setx:${setId}`,
      { type: "sol_habits/gym_set_delete", set_id: setId },
      {
        op: { workout: a.id, op: "delete", id: setId },
        failText: "Couldn't delete the set.",
        onFail,
        onResult: (wk) => {
          this._gymTake(wk);
          if (undo && set && owner)
            this._showToast(
              `${owner.exercise?.name || "Set"}: ${GY.dropOf(set)}${drops.length ? ` and ${GY.drops(drops.length)}` : ""} deleted`,
              { label: "Undo", run: () => this._gymReAdd(owner.exercise.id, set, drops) },
            );
        },
        retry: () => this._gymDeleteSet(setId, { undo }),
      },
    );
  }

  // The dock's lift after its card was removed: the lift whose set is newest (a set still
  // on its way, else the lift this phone last logged to, else Sol's highest set position), else
  // the first card. Null when no card is left.
  _gymCurAfterRemove(w, exId) {
    const queued = (solAppLogic.gymQueueFor?.(this._gymQueue?.() || [], w.id) || []).map(
      (q) => q.exercise_id,
    );
    const m = this._gymPicksMem?.workout === w.id ? this._gymPicksMem : {};
    return solAppLogic.gymCurAfter(this._gymEntries(w), exId, queued, m.logged);
  }

  // Removes an exercise from the workout: its sets are deleted one by one (in the write chain)
  // and its card goes; Undo logs the same sets again in the same slot (new keys).
  async _gymRemoveExercise(exId) {
    const w = this._gymActive();
    if (!w) return;
    const entries = this._gymEntries(w);
    const at = entries.findIndex((e) => e.exercise.id === exId);
    const e = entries[at];
    if (!e) return;
    // Only main sets are deleted (their drops go with them); Undo brings each back with its drops.
    const all = e.sets.filter((x) => !(x.pending || String(x.id).startsWith("tmp-")));
    const sets = solAppLogic.gymMainSets(all);
    const pickAt = this._gymPicks(w.id).findIndex((p) => p.id === exId);
    // The logger never moves onto a lift the user marked done. The next lift that is not
    // done is worked out while the removed one is still in the order.
    const done = this._gymDoneIds(w.id);
    const nextOpen = this._gymNextOpen(w, exId, done);
    this._gymPicksSet(
      w.id,
      this._gymPicks(w.id).filter((p) => p.id !== exId),
    );
    this._gymDoneMark(w.id, exId, false);
    const s = this._sheet?.kind === "gym-workout" ? this._sheet : null;
    if (s) {
      s.askRm = null;
      if (s.cur === exId) {
        // The dock moves to another lift rather than going away (one not done; none left:
        // "Every lift is done").
        let next = this._gymCurAfterRemove(w, exId);
        if (!next || done.has(next)) next = nextOpen;
        if (next) {
          this._gymSetCur(s, next, w);
          this._gymCurRemember(w.id, next);
        } else s.cur = null;
      }
    }
    this._queueRender(true);
    if (!sets.length) return;
    const results = await Promise.all(sets.map((x) => this._gymDeleteSet(x.id, { undo: false })));
    if (results.every(Boolean)) {
      this._showToast(`${e.exercise.name} removed`, {
        label: "Undo",
        run: () => {
          for (const x of sets)
            this._gymReAdd(
              exId,
              x,
              all.filter((d) => d.drop_of === x.id),
              { area: e.area, at: pickAt },
            );
        },
      });
    }
  }

  // The quick line: "bench 185 for 5", "squat 225 x 5 x 3", "pull ups for 10", and
  // "ohp 95 5", "bench 185" (reps from the steppers), "bench 185x5 185x5 175x8", "dips bw 12".
  // More than one set is shown first (_gymQuickPreview) and logged on Log n sets.
  _gymQuick(form) {
    const input = form.querySelector('[name="gym-quick"]');
    const text = input?.value || "";
    if (!text.trim()) return;
    const w = this._gymActive();
    if (!w) return;
    const s = this._sheet?.kind === "gym-workout" ? this._sheet : null;
    const known = [
      ...this._gymCatalog().filter((e) => !e.archived),
      ...(w.exercises || []).map((e) => e.exercise),
    ];
    // Ties go to the workout's own exercises, then to the ones that fit the day's areas.
    const focusLoad = solAppLogic.gymFocusLoad(this._gymDay(w.day_type_id)?.focus || [], this._gymAreas());
    const prefer = [
      ...(w.exercises || []).map((e) => e.exercise?.id),
      ...this._gymPicks(w.id).map((p) => p.id),
      ...this._gymCatalog()
        .filter((e) => (e.primary || []).some((x) => focusLoad[x]))
        .map((e) => e.id),
    ];
    // A line with no lift name ("185x5") goes to the lift open in the dock. The phone's
    // overview: to the lift marked Now (the row the user sees), with that lift's own last reps when the
    // line has none (never a stepper value from a lift not on screen); with no lift Now (every lift
    // done) a line without a name is not guessed.
    const overview = s && !this._isDesktop() && s.view === "log";
    const openId = overview ? this._gymNowId(s, w, this._gymDoneIds(w.id)) : s?.cur || null;
    const open = openId ? known.find((e) => e?.id === openId) || null : null;
    const ownReps = (ex) => {
      const last =
        solAppLogic.gymLastMain((w.exercises || []).find((e) => e.exercise?.id === ex?.id)?.sets || []) ||
        this._gymExercise(ex?.id)?.last;
      return last ? Number(last.reps) || null : null;
    };
    if (overview && !open && /^\d|^(?:bw|body ?weight)\b/i.test(text.trim()))
      return this._showToast("Every lift is done. Name the lift: “bench 185 for 5”.");
    const m = solAppLogic.gymMatch(
      text,
      known,
      prefer,
      overview ? { repsFor: ownReps, open } : { reps: s ? this._gymField("gym-r", s.r) : null, open },
    );
    if (!m)
      return this._showToast(
        this._gymCat?.loading
          ? "Still loading exercises. Try again in a moment."
          : open
            ? `Didn't catch that. Try “185x5” for ${open.name}, or “bench 185 for 5”.`
            : "Didn't catch that. Try “bench 185 for 5” or “bench 185x5 185x5”.",
      );
    // The open lift with L·R on takes the typed reps on both sides.
    const lr = Boolean(s?.u && (s.view === "log" || s.view === "lift") && s.cur === m.exercise.id);
    // Several sets, or one that may be sets × reps ("5x5", "12 12"), are shown first.
    if ((m.list.length > 1 || m.ask) && s) {
      s.quick = { exId: m.exercise.id, name: m.exercise.name, list: m.list, lr };
      return this._queueRender(true);
    }
    input.value = "";
    this._gymQuickLog(m.exercise, m.list, lr);
  }

  // `lr`: one side at a time, both sides at the typed reps, and L·R stays on.
  _gymQuickLog(exercise, list, lr = false) {
    const s = this._sheet?.kind === "gym-workout" ? this._sheet : null;
    const sidesOf = (x) => (lr ? [x.r, x.r] : null);
    if (s) {
      s.quick = null;
      // A set typed for a lift the user marked done: the user is doing it again, so it is not done.
      const wid = this._gymActive()?.id;
      if (wid) this._gymDoneMark(wid, exercise.id, false);
      s.cur = exercise.id;
      s.edit = null;
      const lastSet = list[list.length - 1];
      s.w = lastSet.w;
      s.r = lastSet.r;
      if (lr) {
        s.u = true;
        s.rl = s.rr = lastSet.r;
      } else this._gymSidesFrom(s, null);
      const f = this.shadowRoot?.querySelector('#sheet [name="gym-quick"]');
      if (f) f.value = "";
    }
    // Undo knows the line's sets by their keys only (never "the newest sets of that lift").
    const keys = list.map(() => this._key("gym-set", exercise.id));
    // The same rule as Log set for the first one (read before the rest timer restarts);
    // after it, each lighter set directly after a heavier one is a drop (logic.js gymLineDrops).
    const first = this._gymDropFor(exercise.id, list[0].w);
    const plan = solAppLogic.gymLineDrops(list, Boolean(first), this._gymDrops());
    const drops = plan.some((p) => p != null);
    list.forEach((x, i) =>
      this._gymAddSet(exercise.id, x.w, x.r, keys[i], {
        sides: sidesOf(x),
        drop: plan[i] == null ? null : plan[i] < 0 ? this._gymDropRef(first) : { key: keys[plan[i]] },
      }),
    );
    // After a drop the logger is back on the lift's last main set.
    if (s && drops) this._gymAfterDrop(s, exercise.id);
    const same = !drops && list.every((x) => x.w === list[0].w && x.r === list[0].r);
    const one = (x) => GY.set(x.w, x.r, sidesOf(x));
    const text =
      list.length > 1
        ? same
          ? `${list.length} sets of ${one(list[0])}`
          : list.map((x, i) => `${plan[i] != null ? (i ? " ↘ " : "drop ") : i ? ", " : ""}${one(x)}`).join("")
        : `${drops ? "drop " : ""}${one(list[0])}`;
    const line = {
      keys,
      done: false,
      workout: this._gymActive()?.id ?? null,
      drops: plan.filter((p) => p != null).length,
    };
    this._showToast(`${exercise.name}: ${text}`, {
      label: "Undo",
      run: () => this._gymQuickUndo(exercise, line),
    });
  }

  // Undo for a typed line. It deletes exactly the sets this line created and
  // nothing else: a set not sent yet is dropped from the queue; the one on its way is waited for;
  // a confirmed set is deleted by the id Sol gave it, which _gymFlush learned from Sol's answer to
  // that key (logic.js gymSetFor). A confirmed set whose id the answer couldn't prove is left
  // alone and the toast says so (delete it from the list). A second tap does nothing.
  // The toast says what really happened. A delete refused (offline) or failed shows that
  // failure with Retry, never "undone"; sets of a workout that is no longer the open one (it was
  // finished) are not removed, and the toast says so.
  async _gymQuickUndo(exercise, line) {
    if (!line || line.done) return;
    line.done = true;
    const { keys } = line;
    const wid = line.workout ?? this._gymS?.data?.active?.id;
    const inQ = () => this._gymQueue().filter((e) => keys.includes(e.key));
    const held = inQ()
      .filter((e) => e.key !== this._gymSending)
      .map((e) => e.key);
    if (held.length) this._gymQueueDrop(held);
    const until = Date.now() + 20_000;
    while (Date.now() < until && inQ().length && this._gymFlushing)
      await Promise.race([this._gymFlushing, new Promise((r) => setTimeout(r, 500))]);
    // Still not confirmed (the connection went): dropped, so it isn't sent again. If its answer
    // was lost after Sol had it, it stays on Sol (counted below as not undone).
    const late = inQ().map((e) => e.key);
    if (late.length) this._gymQueueDrop(late);
    const ids = this._gymSetIds || new Map();
    // Undone: dropped before Sol had it, or deleted by its own id. Anything else is not touched.
    const unsure = keys.filter((k) => !held.includes(k) && ids.get(k) == null).length;
    const known = keys.map((k) => ids.get(k)).filter((id) => id != null);
    const sets = (n) => (n === 1 ? "1 set" : `${n} sets`);
    const name = exercise.name;
    // Deletes `todo` (ids Sol gave this line's sets) in the line's own workout; Retry runs it again
    // with the ones that failed. `gone` counts sets already removed by an earlier attempt.
    const attempt = async (todo, gone) => {
      const w = this._gymS?.data?.active;
      if (w?.id !== wid) {
        // The workout was finished (or another one is open): its sets stay where they are.
        this._queueRender(true);
        const kept = todo.length;
        if (kept)
          return this._showToast(
            `${name}: ${kept === 1 ? "set" : `${kept} sets`} not removed. That workout is already finished.`,
          );
      } else {
        // A drop goes with its main set, so only the line's other sets are deleted.
        const onSol = new Map(
          (w.exercises || []).flatMap((e) => (e.sets || []).map((x) => [x.id, x.drop_of ?? null])),
        );
        const live = todo.filter((id) => onSol.has(id) && !todo.includes(onSol.get(id)));
        let failed = [];
        let why = null;
        if (live.length && this._offline()) {
          failed = live;
          why = "You're offline.";
        } else if (live.length) {
          const res = await Promise.all(
            live.map((id) =>
              this._gymDeleteSet(id, {
                undo: false,
                onFail: (error) => {
                  why ||= solAppLogic.sentence(this._errorMessage(error));
                  return true;
                },
              }),
            ),
          );
          failed = live.filter((_, i) => res[i] !== true);
        }
        this._queueRender(true);
        if (failed.length) {
          const did = gone + todo.length - failed.length;
          const what =
            failed.length === 1 && !did
              ? "the set"
              : `${failed.length === 1 ? "1 set" : `${failed.length} sets`}`;
          return this._runFailed(
            `gym-undo:${keys[0]}`,
            `${name}: ${did ? `${did} undone; ` : ""}couldn't undo ${what}. ${why || "Nothing was changed."}`,
            {
              raw: true,
              retry: () => attempt(failed, did),
            },
          );
        }
      }
      const n = keys.length - unsure;
      // Counted as it was logged, "1 set and 2 drops undone".
      const nd = line.drops || 0;
      const all = nd
        ? [keys.length > nd ? sets(keys.length - nd) : "", `${nd} drop${nd === 1 ? "" : "s"}`]
            .filter(Boolean)
            .join(" and ")
        : keys.length === 1
          ? "set"
          : `${keys.length} sets`;
      if (!unsure) this._showToast(`${name}: ${all} undone`);
      else
        this._showToast(`${name}: ${n ? `${n} undone; ` : ""}${sets(unsure)} may be logged. Check the list.`);
    };
    return attempt(known, keys.length - unsure - known.length);
  }

  // Finish: never while a set is still being sent. With sets not yet sent it asks "Finish
  // without the n unsent sets?", but only while Sol can be reached: offline it says the sets are
  // safe on this phone and finishes nothing. The unsent sets are dropped only once Sol has
  // finished the workout (onResult), never before, so a finish that fails loses nothing. The
  // write is guarded again when its turn comes, so a set that went out meanwhile cancels it.
  _gymFinish({ dropUnsent = false, early = false } = {}) {
    const w = this._gymActive();
    if (!w) return;
    const p = this._gymPending(w.id);
    if (p.sending)
      return this._showToast(
        `Saving ${p.sending} set${p.sending === 1 ? "" : "s"}… Finish once ${p.sending === 1 ? "it's" : "they're"} saved.`,
      );
    if (p.unsent && this._offline())
      return this._showToast("Waiting for a connection: your sets are saved on this phone.");
    // Sets Sol has: the server's copy, without anything the phone still holds.
    const saved = Number(this._gymS?.data?.active?.set_count) || 0;
    if (!saved)
      return this._showToast(
        p.unsent
          ? "None of the sets has reached Sol yet. Wait for them to send, or Discard the workout."
          : "Log a set first, or Discard the workout.",
      );
    // Finish a moment after starting (a tap meant for something else): asked first. A reopened
    // workout and an ordinary finish with sets logged over time go straight through.
    if (!early && !dropUnsent && this._gymJustStarted(w)) return this._gymAskFinishEarly(w);
    if (p.unsent && !dropUnsent) return this._gymAskFinishUnsent(w, p.unsent);
    const unsentKeys = dropUnsent ? solAppLogic.gymQueueFor(this._gymQueue(), w.id).map((e) => e.key) : [];
    this._gymFinishToken = {};
    const token = this._gymFinishToken;
    return this._gymWrite(
      "gym-finish",
      { type: "sol_habits/gym_workout_update", workout_id: w.id, finish: true },
      {
        failText: "Couldn't finish the workout.",
        haptic: "success",
        guard: () => {
          if (this._gymFinishToken !== token)
            return "Finish cancelled: a set didn't save. Retry it, then finish.";
          const q = this._gymPending(w.id);
          // Without the unsent sets: only a set or change on its way stops it.
          if (dropUnsent ? q.sending : q.total) return "Finish cancelled: a set is still being saved.";
          // Sets logged after the user chose to go without them are not dropped silently.
          if (
            dropUnsent &&
            solAppLogic.gymQueueFor(this._gymQueue(), w.id).some((e) => !unsentKeys.includes(e.key))
          )
            return "Finish cancelled: a new set is waiting to send.";
          return null;
        },
        onResult: (done) => {
          if (unsentKeys.length) this._gymQueueDrop(unsentKeys);
          this._gymTake(done);
          if (this._gymS?.data) this._gymS.data.active = null;
          this._gymPicksSet(null, []);
          this._gymRestSave(null);
          this._gymDoneSave(null);
          clearTimeout(this._gymRestTimer);
          // The Live Activity ends and Home Assistant's rest timer stops (panel/gym-live.js).
          this._gymLive("end", { workoutId: w.id });
          this._gymCatalogEnsure(true);
          this._gymReportsEnsure(true);
          this._gymLoad();
          // The server checks off the gym habit: Today and Plan follow.
          this._load();
          this._sheet = null;
          // The summary is a page too, with the shell's standard header: "‹ Gym", "Workout done"
          // over the workout's name (_gymSummarySheet fills `sub`), and Done.
          this._openSheet({
            kind: "gym-summary",
            id: done?.id || w.id,
            fresh: true,
            page: { back: "Gym", title: "Workout done", action: { label: "Done", act: "page-back" } },
          });
        },
        retry: () => this._gymFinish({ dropUnsent }),
      },
    );
  }

  // Started under two minutes ago on Sol, and not reopened by this phone.
  _gymJustStarted(w) {
    if (!w || this._gymReopenedAt(w.id)) return false;
    const t = Date.parse(w.started_at || "");
    return Number.isFinite(t) && Date.now() - t < 120_000;
  }

  _gymAskFinishEarly(w) {
    const prev = this._sheet?.kind === "gym-workout" ? this._sheet : null;
    if (prev && !this._isDesktop()) {
      prev.view = "ask";
      prev.ask = { kind: "early" };
      return this._queueRender(true);
    }
    this._openSheet({
      kind: "confirm",
      prev,
      title: "Finish already?",
      body: `${w.name || "The workout"} started a moment ago. Finishing ends it now.`,
      confirm: "Finish workout",
      onConfirm: () => this._gymFinish({ early: true }),
    });
  }

  // A set failed or went to waiting: a finish queued behind it must not run.
  _gymFinishCancel() {
    if (this._busy.has("gym-finish")) this._gymFinishToken = null;
  }

  _gymAskFinishUnsent(w, n) {
    const prev = this._sheet?.kind === "gym-workout" ? this._sheet : null;
    // On the phone the question is a view of the workout page (_gymAskView).
    if (prev && !this._isDesktop()) {
      prev.view = "ask";
      prev.ask = { kind: "finish", n };
      return this._queueRender(true);
    }
    this._openSheet({
      kind: "confirm",
      prev,
      title: `Finish without the ${n} unsent set${n === 1 ? "" : "s"}?`,
      body: `${n === 1 ? "It hasn't" : "They haven't"} reached Sol and will be dropped. To keep ${n === 1 ? "it" : "them"}, leave the workout open: ${n === 1 ? "it sends" : "they send"} when the connection is back.`,
      confirm: `Finish without ${n === 1 ? "it" : "them"}`,
      onConfirm: () => this._gymFinish({ dropUnsent: true }),
    });
  }

  _gymDiscard() {
    const w = this._gymActive();
    if (!w) return;
    if (this._gymPending(w.id).sending)
      return this._showToast("A set is still being saved. Try again in a moment.");
    // On the phone the question is a view of the workout page (_gymAskView).
    const page = this._sheet?.kind === "gym-workout" && !this._isDesktop() ? this._sheet : null;
    if (page) {
      page.view = "ask";
      page.ask = { kind: "discard" };
      return this._queueRender(true);
    }
    this._openSheet({
      kind: "confirm",
      title: "Discard this workout?",
      body: w.set_count
        ? `Its ${w.set_count} set${w.set_count === 1 ? " is" : "s are"} deleted. This can't be undone.`
        : "Nothing was logged yet.",
      confirm: "Discard workout",
      onConfirm: () => this._gymDiscardNow(w),
    });
  }

  _gymDiscardNow(w) {
    // A set may have started sending while the question was on screen.
    if (this._gymPending(w.id).sending)
      return this._showToast("A set is still being saved. Try again in a moment.");
    return this._gymWrite(
      "gym-discard",
      { type: "sol_habits/gym_workout_delete", workout_id: w.id },
      {
        failText: "Couldn't discard the workout.",
        onResult: () => {
          if (this._gymS?.data?.active?.id === w.id) this._gymS.data.active = null;
          this._gymPicksSet(null, []);
          this._gymQueueDrop(solAppLogic.gymQueueFor(this._gymQueue(), w.id).map((e) => e.key));
          this._gymRestSave(null);
          this._gymDoneSave(null);
          this._gymLive("end", { workoutId: w.id });
          // The page asked on itself (phone): it closes, back to the screen it was opened from.
          if (this._sheet?.kind === "gym-workout") this._closeSheet();
          this._showToast("Workout discarded");
          this._gymLoad();
          this._load();
        },
      },
    );
  }

  // ---- Taps and fields for these views; true when handled ------------------------------------

  _gymWorkoutAct(d, el) {
    const s = this._sheet;
    const L = solAppLogic;
    const wo = s?.kind === "gym-workout" ? s : null;
    const sum = this._gymSumOf(s);
    const redraw = () => this._queueRender(true);
    switch (d.action) {
      case "finish":
        this._gymFinish();
        return true;
      case "finish-stale":
        // Left behind: finish now (the server ends it at the last set).
        this._gymFinish();
        return true;
      case "discard":
        this._gymDiscard();
        return true;
      case "sum-reopen":
        this._gymReopen(sum?.id);
        return true;
      case "sum-delete":
        this._gymDeletePast(sum?.id);
        return true;
      case "sum-retry":
        if (sum) this._gymLoadPast(sum.id, true);
        return true;
      case "cat-retry":
        this._gymCatalogEnsure(true);
        return true;
      case "rest":
        this._gymRestNudge(Number(d.d) || 0, d.ex || null);
        return true;
    }
    if (!wo) return false;
    const w = this._gymActive();
    if (String(d.action || "").startsWith("l-")) return this._gymLiftAct(d, wo, w);
    switch (d.action) {
      case "w-leave":
        // Back. The workout keeps running on Sol; Plan → Gym's In progress card opens it.
        // The same as a right swipe and Escape (index.js _pageBack): a typed set or weight not
        // logged yet is asked about first (_gymWoDirty), then _gymWoBack leaves the page.
        this._pageBack();
        return true;
      case "done": {
        // The lift collapses in its place. When the logger was on it, the logger moves to the
        // next lift that is not done and that card comes to the top (both the user's tap's result).
        if (!w) return true;
        const e = this._gymEntries(w).find((x) => x.exercise.id === d.ex);
        if (!e) return true;
        this._gymDoneMark(w.id, d.ex, true);
        if (wo.askRm === d.ex) wo.askRm = null;
        let next = null;
        if (wo.cur === d.ex) {
          next = this._gymNextOpen(w, d.ex);
          if (next) {
            this._gymSetCur(wo, next, w);
            this._gymCurRemember(w.id, next);
            this._gymCurShown = next;
            this._gymScrollTo = next;
          } else {
            wo.cur = null;
            wo.edit = null;
            this._gymCurShown = null;
          }
        }
        this._haptic("light");
        const nextName = next ? this._gymEntries(w).find((x) => x.exercise.id === next)?.exercise.name : null;
        this._announce(
          `${e.exercise.name} done${nextName ? `. Logging ${nextName}` : wo.cur ? "" : ". Every lift is done"}`,
        );
        redraw();
        // Focus stays on this lift (its row), not on the first button of the page.
        requestAnimationFrame(() =>
          this.shadowRoot
            .querySelector(`#sheet [data-action="undone"][data-ex="${CSS.escape(d.ex)}"]`)
            ?.focus({ preventScroll: true }),
        );
        return true;
      }
      case "undone": {
        // Opened again in its place, not done; the logger stays where it is.
        if (!w) return true;
        this._gymDoneMark(w.id, d.ex, false);
        // With no lift in the logger (every lift was done), the lift opened again
        // takes it, so the logger is never missing. It is drawn in its place; nothing scrolls.
        if (!wo.cur) {
          this._gymSetCur(wo, d.ex, w);
          this._gymCurRemember(w.id, d.ex);
          this._gymCurShown = d.ex;
          this._gymScrollCur = false;
        }
        this._haptic("selection");
        redraw();
        requestAnimationFrame(() =>
          this.shadowRoot
            .querySelector(`#sheet .gy-exh[data-ex="${CSS.escape(d.ex)}"]`)
            ?.focus({ preventScroll: true }),
        );
        return true;
      }
      case "ask-yes": {
        const a = wo.ask;
        wo.view = "log";
        wo.ask = null;
        redraw();
        if (a?.kind === "early") this._gymFinish({ early: true });
        else if (a?.kind === "finish") this._gymFinish({ dropUnsent: true });
        else if (a?.kind === "discard" && w) this._gymDiscardNow(w);
        return true;
      }
      case "w-day":
        wo.view = "day";
        redraw();
        return true;
      case "w-back":
        wo.view =
          wo.view === "pick" &&
          wo.pickFrom &&
          w &&
          this._gymEntries(w).some((e) => e.exercise.id === wo.pickFrom)
            ? "lift"
            : "log";
        if (wo.view === "lift") {
          if (wo.cur !== wo.pickFrom) this._gymSetCur(wo, wo.pickFrom, w);
          this._gymLiftAnim(wo, "back");
          this._gymLiftFocus(wo);
        }
        wo.pickFrom = null;
        wo.q = "";
        wo.menu = null;
        wo.ask = null;
        redraw();
        return true;
      case "w-pickback":
        wo.view = "pick";
        redraw();
        return true;
      case "w-day-set": {
        wo.view = "log";
        const id = d.day || null;
        if (w && (w.day_type_id || null) !== id) {
          this._gymWrite(
            "gym-day",
            { type: "sol_habits/gym_workout_update", workout_id: w.id, day_type_id: id },
            { failText: "Couldn't change the day.", onResult: (x) => this._gymTake(x) },
          );
        }
        redraw();
        return true;
      }
      case "pick":
        // The list opened from a lift's page (Next lift after the last) goes back to it.
        wo.pickFrom = wo.view === "lift" && !this._isDesktop() ? wo.cur : null;
        if (wo.view === "lift" && wo.edit) this._gymSetCur(wo, wo.cur, w);
        wo.view = "pick";
        wo.area = d.area || null;
        wo.allAreas = false;
        wo.q = "";
        wo.menu = null;
        this._gymCatalogEnsure();
        redraw();
        return true;
      case "all-areas":
        wo.allAreas = d.v === "1";
        redraw();
        return true;
      case "pick-ex": {
        const ex = this._gymExercise(d.ex);
        if (!ex || !w) return true;
        this._gymAddPick(w.id, ex, wo.area || null);
        // A lift picked from the list is one the user is doing now: not done.
        this._gymDoneMark(w.id, ex.id, false);
        wo.pickFrom = null;
        // On the phone the lift the user picked opens as its own page.
        wo.view = this._isDesktop() ? "log" : "lift";
        if (wo.view === "lift") this._gymLiftAnim(wo, "fwd");
        wo.q = "";
        wo.menu = null;
        this._gymSetCur(wo, ex.id, w);
        this._haptic("selection");
        redraw();
        return true;
      }
      case "ex-menu":
        wo.menu = d.ex || null;
        redraw();
        return true;
      case "ex-hide":
        wo.menu = null;
        this._gymArchive(d.ex, true);
        redraw();
        return true;
      case "ex-unhide":
        this._gymArchive(d.ex, false);
        return true;
      case "hidden":
        wo.view = "hidden";
        this._gymHiddenLoad();
        redraw();
        return true;
      case "custom":
        wo.view = "custom";
        // A draft started earlier in this workout (a name typed, muscles picked) is kept when the user
        // went back to Exercises; a new one starts from the search words.
        if (!(wo.pick && (String(wo.pick.name || "").trim() || Object.keys(wo.pick.load || {}).length)))
          wo.pick = { name: wo.q || "", equipment: "barbell", load: {} };
        redraw();
        return true;
      case "pick-muscle": {
        const p = (wo.pick ||= { name: "", equipment: "barbell", load: {} });
        const v = p.load[d.m];
        if (!v) p.load[d.m] = "p";
        else if (v === "p") p.load[d.m] = "s";
        else delete p.load[d.m];
        this._haptic("selection");
        redraw();
        return true;
      }
      case "cur":
        if (wo.cur === d.ex && !wo.edit) return true;
        this._gymSetCur(wo, d.ex, w);
        redraw();
        return true;
      case "last-fill": {
        // A set from Last time into the dock (it logs nothing; Log set does).
        // The sets the row drew: the set log's when the last frame drew the numbers to beat.
        // The visit is read as drawn, never moved on here (a tap without a pointerdown, from
        // VoiceOver or a keyboard, must not switch "wait" to "log" before it is handled).
        const drawn = w ? this._gymBeatDrawn(w) : null;
        const beatLast = drawn ? this._gymBeatLast(drawn, d.ex).last : null;
        const set = (
          beatLast
            ? beatLast.sets
            : this._gymPrevSets(
                this._gymExercise(d.ex) ||
                  (w?.exercises || []).find((e) => e.exercise?.id === d.ex)?.exercise,
              )
        )[Number(d.i) || 0];
        if (!set) return true;
        if (wo.cur !== d.ex || wo.edit) this._gymSetCur(wo, d.ex, w);
        wo.w = L.gymStep(Number(set.weight) || 0, 0);
        wo.r = Math.max(1, Math.min(200, Math.round(Number(set.reps)) || 1));
        this._gymSidesFrom(wo, set);
        this._haptic("selection");
        redraw();
        return true;
      }
      case "ex-move":
        if (w) this._gymPicksMove(w, d.ex, Number(d.d) || 0);
        this._haptic("selection");
        redraw();
        // Focus follows the moved card's button, so VoiceOver keeps its place.
        requestAnimationFrame(() =>
          this.shadowRoot
            .querySelector(
              `#sheet [data-action="ex-move"][data-ex="${CSS.escape(d.ex)}"][data-d="${d.d}"]:not([disabled])`,
            )
            ?.focus({ preventScroll: true }),
        );
        return true;
      case "remove-ex": {
        const e = w && this._gymEntries(w).find((x) => x.exercise.id === d.ex);
        if (e?.sets.length) {
          // Asked first, on the card: its sets go with it.
          wo.askRm = d.ex;
          redraw();
          return true;
        }
        if (w)
          this._gymPicksSet(
            w.id,
            this._gymPicks(w.id).filter((p) => p.id !== d.ex),
          );
        if (w) this._gymDoneMark(w.id, d.ex, false);
        if (wo.cur === d.ex) wo.cur = null;
        redraw();
        return true;
      }
      case "rm-yes":
        this._gymRemoveExercise(d.ex);
        return true;
      case "rm-no":
        wo.askRm = null;
        redraw();
        return true;
      case "again": {
        // The last main set: Same again never repeats a drop.
        const last = L.gymLastMain((w?.exercises || []).find((e) => e.exercise?.id === d.ex)?.sets || []);
        if (!last) return true;
        wo.cur = d.ex;
        wo.edit = null;
        wo.w = Number(last.weight) || 0;
        wo.r = Number(last.reps) || 1;
        this._gymSidesFrom(wo, last);
        this._gymAddSet(d.ex, wo.w, wo.r, null, { sides: solAppLogic.gymSides(last) });
        return true;
      }
      case "w":
        wo.w = L.gymStep(this._gymField("gym-w", wo.w), Number(d.d) || 0);
        this._haptic("selection");
        redraw();
        return true;
      case "r":
        wo.r = Math.max(
          1,
          Math.min(200, Math.round(Number(this._gymField("gym-r", wo.r)) || 0) + (Number(d.d) || 0)),
        );
        this._haptic("selection");
        redraw();
        return true;
      case "r-set":
        wo.r = Number(d.v) || wo.r;
        this._haptic("selection");
        redraw();
        return true;
      case "sides": {
        // L·R: on starts both sides at the reps shown; off keeps the weaker side.
        wo.w = L.gymStep(this._gymField("gym-w", wo.w), 0);
        if (wo.u) {
          const [l, r] = this._gymDockSides(wo);
          wo.r = Math.max(1, Math.min(200, Math.min(l, r) || 1));
          wo.u = false;
        } else {
          wo.r = Math.max(1, Math.min(200, Math.round(Number(this._gymField("gym-r", wo.r)) || 0) || 1));
          wo.rl = wo.rr = wo.r;
          wo.u = true;
        }
        this._haptic("selection");
        redraw();
        return true;
      }
      case "rs": {
        const k = d.side === "L" ? "rl" : "rr";
        const now = Math.round(Number(this._gymField(k === "rl" ? "gym-rl" : "gym-rr", wo[k])) || 0);
        wo[k] = Math.max(1, Math.min(200, now + (Number(d.d) || 0)));
        this._haptic("selection");
        redraw();
        return true;
      }
      case "plates":
        wo.w = L.gymStep(this._gymField("gym-w", wo.w), 0);
        this._writePref("gym-plates", this._readPref("gym-plates", "") === "1" ? "0" : "1");
        redraw();
        return true;
      case "bar": {
        wo.w = L.gymStep(this._gymField("gym-w", wo.w), 0);
        const bars = L.GYM_BARS;
        const bar = Number(this._readPref("gym-bar", "45")) || 45;
        this._writePref("gym-bar", String(bars[(bars.indexOf(bar) + 1) % bars.length] || 45));
        this._haptic("selection");
        redraw();
        return true;
      }
      case "log": {
        if (this._gymDockRefused()) return true;
        wo.w = L.gymStep(this._gymField("gym-w", wo.w), 0);
        const sides = this._gymDockSides(wo);
        if (!sides) wo.r = Math.round(Number(this._gymField("gym-r", wo.r)) || 0);
        // Lighter than the lift's last main set, within 90 s of its previous set: a drop.
        const main = this._gymDropFor(d.ex, wo.w);
        const key = this._key("gym-set", d.ex);
        if (this._gymAddSet(d.ex, wo.w, wo.r, key, { sides, drop: this._gymDropRef(main) }) && main) {
          // The logger goes back to the main set's weight and reps; the toast can take it back.
          this._gymAfterDrop(wo, d.ex);
          this._showToast("Logged as a drop", {
            label: "Not a drop",
            run: () => this._gymNotDrop(key, d.ex),
          });
        }
        return true;
      }
      case "set-drop": {
        const sets = (w?.exercises || []).find((e) => e.sets.some((x) => x.id === d.set))?.sets || [];
        const at = sets.findIndex((x) => x.id === d.set);
        if (at < 0 || !this._gymDrops()) return true;
        const main = sets[at].drop_of != null ? null : L.gymLastMain(sets.slice(0, at));
        if (sets[at].drop_of == null && !main) return true;
        this._gymSetDrop(d.set, main ? main.id : null);
        this._haptic("selection");
        this._announce(main ? `Drop after set ${L.gymMainSets(sets.slice(0, at)).length}` : "Ordinary set");
        redraw();
        return true;
      }
      case "quick-yes": {
        const q = wo.quick;
        const ex =
          q &&
          (this._gymExercise(q.exId) ||
            (w?.exercises || []).find((e) => e.exercise?.id === q.exId)?.exercise);
        if (q && ex) this._gymQuickLog(ex, q.list, q.lr);
        else wo.quick = null;
        redraw();
        return true;
      }
      case "quick-no":
        wo.quick = null;
        redraw();
        return true;
      case "set-edit": {
        if (wo.edit === d.set) {
          wo.edit = null;
          this._gymSetCur(wo, wo.cur, w);
          redraw();
          return true;
        }
        const set = (w?.exercises || []).flatMap((e) => e.sets).find((x) => x.id === d.set);
        if (!set) return true;
        wo.cur = d.ex;
        wo.edit = d.set;
        wo.w = Number(set.weight) || 0;
        wo.r = Number(set.reps) || 1;
        this._gymSidesFrom(wo, set);
        redraw();
        return true;
      }
      case "set-save": {
        if (this._gymDockRefused()) return true;
        const nw = L.gymStep(this._gymField("gym-w", wo.w), 0);
        const sides = this._gymDockSides(wo);
        const nr = sides ? Math.min(...sides) : Math.round(Number(this._gymField("gym-r", wo.r)) || 0);
        this._gymUpdateSet(d.set, nw, nr, sides);
        // The next Log set starts from the exercise's last set again, not the edited one.
        this._gymSetCur(wo, wo.cur, this._gymActive());
        redraw();
        return true;
      }
      case "set-del":
        this._gymDeleteSet(d.set);
        this._gymSetCur(wo, wo.cur, this._gymActive());
        redraw();
        return true;
      case "q-save": {
        if (this._gymDockRefused()) return true;
        const nw = L.gymStep(this._gymField("gym-w", wo.w), 0);
        const sides = this._gymDockSides(wo);
        const nr = sides ? Math.min(...sides) : Math.round(Number(this._gymField("gym-r", wo.r)) || 0);
        const q = this._gymQueue().find((x) => x.key === d.key);
        const qs = L.gymSides(q);
        const same =
          q &&
          q.weight === nw &&
          q.reps === nr &&
          (qs ? !!sides && qs[0] === sides[0] && qs[1] === sides[1] : !sides);
        if (q?.state === "failed" && same) this._gymQueueRetry(d.key);
        else if (!q) {
          // Sent and gone from the queue while the editor was open: the set itself is changed.
          const id = this._gymSetIds?.get(d.key);
          if (id) this._gymUpdateSet(id, nw, nr, sides);
          else this._showToast("The set was saved before your change. Tap it to change it again.");
        } else this._gymQueueEdit(d.key, nw, nr, sides);
        wo.edit = null;
        this._gymSetCur(wo, wo.cur, this._gymActive());
        redraw();
        return true;
      }
      case "q-discard":
        this._gymQueueDiscard(d.key);
        wo.edit = null;
        this._gymSetCur(wo, wo.cur, this._gymActive());
        redraw();
        return true;
      case "set-cancel":
        wo.edit = null;
        this._gymSetCur(wo, wo.cur, w);
        redraw();
        return true;
    }
    return false;
  }

  // A typed weight or reps that no set can be ("181850", from a prefilled
  // 180 with 185 typed after it) is refused with its reason, never capped to 2000 and saved as a
  // record. The limits are the quick line's (logic.js gymParse): 0 to 2000 lb, 1 to 200 reps.
  // Returns null, or { name, text } for the first field that is out of range.
  _gymDockBad() {
    const root = this.shadowRoot;
    const check = (name, ok, text) => {
      const f = root?.querySelector(`#sheet [name="${name}"]`);
      if (!f || f.value.trim() === "") return null;
      const v = Number(String(f.value).replace(",", "."));
      return Number.isFinite(v) && ok(v) ? null : { name, text: text(f.value.trim()) };
    };
    const reps = (v) => v >= 1 && v <= 200;
    return (
      check(
        "gym-w",
        (v) => v >= 0 && v <= GYM_MAX_LB,
        (t) => `${t} lb can't be right: a set is 0 to ${GYM_MAX_LB} lb. Nothing was logged.`,
      ) ||
      check("gym-r", reps, (t) => `${t} reps can't be right: a set is 1 to 200 reps. Nothing was logged.`) ||
      check("gym-rl", reps, (t) => `${t} reps can't be right: a set is 1 to 200 reps. Nothing was logged.`) ||
      check("gym-rr", reps, (t) => `${t} reps can't be right: a set is 1 to 200 reps. Nothing was logged.`)
    );
  }

  // Refuses the logger's action when a field is out of range: says why, marks and focuses it.
  _gymDockRefused() {
    const bad = this._gymDockBad();
    if (!bad) return false;
    const f = this.shadowRoot?.querySelector(`#sheet [name="${bad.name}"]`);
    f?.setAttribute("aria-invalid", "true");
    this._haptic("warning");
    this._showToast(bad.text);
    f?.focus({ preventScroll: true });
    return true;
  }

  // A stepper's typed value (what is in the field now), else the sheet's.
  _gymField(name, fallback) {
    const f = this.shadowRoot?.querySelector(`#sheet [name="${name}"]`);
    const v = f ? Number(String(f.value).replace(",", ".")) : NaN;
    return Number.isFinite(v) && f.value.trim() !== "" ? v : fallback;
  }

  _gymWorkoutInput(t, event) {
    const s = this._sheet;
    const name = t.name || "";
    if (name === "gym-note" && event.type === "change") {
      const w = this._gymActive();
      if (w && (w.note || "") !== t.value)
        this._gymWrite(
          "gym-note",
          { type: "sol_habits/gym_workout_update", workout_id: w.id, note: t.value },
          { failText: "Couldn't save the note.", onResult: (x) => this._gymTake(x) },
        );
      return true;
    }
    if (s?.kind !== "gym-workout") return name.startsWith("gym-") && !name.startsWith("gym-day");
    if (name === "gym-w" || name === "gym-r" || name === "gym-rl" || name === "gym-rr") {
      // Only the Log button's numbers follow the typing; no redraw, so the caret stays put. A value
      // out of range is marked on the field and not taken (Log refuses it with the reason).
      const v = Number(String(t.value).replace(",", "."));
      const ok = Number.isFinite(v) && (name === "gym-w" ? v >= 0 && v <= GYM_MAX_LB : v >= 1 && v <= 200);
      if (t.value.trim() === "" || ok) t.removeAttribute("aria-invalid");
      else t.setAttribute("aria-invalid", "true");
      if (ok && t.value.trim() !== "") {
        if (name === "gym-w") s.w = solAppLogic.gymStep(v, 0);
        else if (name === "gym-rl") s.rl = Math.round(v);
        else if (name === "gym-rr") s.rr = Math.round(v);
        else s.r = Math.round(v);
      }
      const lbl = this.shadowRoot.querySelector("#sheet .gy-loglbl");
      if (lbl) lbl.textContent = GY.set(s.w, s.r, s.u ? [s.rl, s.rr] : null);
      // The plates line follows the typed weight too.
      const pl = this.shadowRoot.querySelector("#sheet .gy-platet");
      if (pl)
        pl.textContent =
          solAppLogic.gymPlatesText(s.w, Number(this._readPref("gym-bar", "45")) || 45) || "Set a weight";
      return true;
    }
    if (name === "gym-q") {
      s.q = t.value;
      const list = this.shadowRoot.querySelector("#sheet .gy-results");
      const w = this._gymActive();
      if (list && w && this._gymCat?.items) list.innerHTML = this._gymPickList(s, w);
      return true;
    }
    if (name === "gym-cname" || name === "gym-cequip") {
      s.pick ||= { name: "", equipment: "barbell", load: {} };
      if (name === "gym-cname") s.pick.name = t.value;
      else s.pick.equipment = t.value;
      return true;
    }
    return name === "gym-quick";
  }

  _gymSaveCustom() {
    const s = this._sheet;
    if (s?.kind !== "gym-workout" || !s.pick) return;
    const p = s.pick;
    const name = String(p.name || "").trim();
    const primary = Object.keys(p.load).filter((m) => p.load[m] === "p");
    const secondary = Object.keys(p.load).filter((m) => p.load[m] === "s");
    if (!name) return this._showToast("Give the exercise a name.");
    if (!primary.length) return this._showToast("Pick at least one primary muscle.");
    // The integration's limits (websocket.py gym_exercise_save): more is refused outright.
    if (primary.length > 6) return this._showToast("Pick at most 6 primary muscles.");
    if (secondary.length > 8) return this._showToast("Pick at most 8 secondary muscles.");
    return this._gymWrite(
      "gym-exercise",
      { type: "sol_habits/gym_exercise_save", name, primary, secondary, equipment: p.equipment || "other" },
      {
        failText: `Couldn't add ${name}.`,
        haptic: "success",
        onResult: (ex) => {
          if (!ex?.id) return;
          const c = (this._gymCat ||= {});
          c.items = [...(c.items || []).filter((x) => x.id !== ex.id), ex];
          const w = this._gymActive();
          if (w) this._gymAddPick(w.id, ex, s.area || null);
          if (this._sheet === s) {
            // On the phone the new lift opens on its own page, as a lift picked from the list
            // does (and is not done).
            if (w) this._gymDoneMark(w.id, ex.id, false);
            s.view = this._isDesktop() ? "log" : "lift";
            if (s.view === "lift") {
              this._gymLiftAnim(s, "fwd");
              this._gymLiftFocus(s);
            }
            s.pick = null;
            s.q = "";
            this._gymSetCur(s, ex.id, w);
          }
          this._showToast(`${ex.name} added`);
        },
      },
    );
  }

  // ---- Numbers to beat ---------------------
  //
  // The rules (last time, the target set, a set's mark, the trophy, the tally) are gym-stats.js's
  // (solGymStats.lastTime, targetSet, liftLog, tally, tested in tests/sol-app/gym-stats.test.mjs);
  // these methods only choose the data and draw. A visit is one opening of the workout sheet
  // (_gymOpenWorkout, until it closes or is opened again; a confirm sheet in between and back is
  // the same visit). ONE source is chosen on the visit's first draw and kept:
  //   "log"  the set log was held (panel/gym-log.js): last time and best per lift come from that
  //          log object, worked out once per lift and kept for the visit, so a later read of the
  //          log or of the catalog never changes a chip under the user's finger. Last time is the newest
  //          finished workout with the lift that started before this one (never the workout in
  //          progress, never itself when reopened); best is the log's `bests` (finished workouts
  //          only), or for a reopened workout the best of the workouts that started before it. The trophy on a set Sol has comes from the workout's own `records` (status:
  //          a better set later can take it, in the same place).
  //   "wait" the backend has the set log but it was on its way, or had failed (opening the
  //          workout asks again). Drawn without them, plus the two fixed-height lines saying so. If the
  //          log lands before any finger touched the app since the visit began, nothing was under
  //          a finger and the visit becomes "log"; otherwise the lines say to reopen.
  //   "off"  no set log on this backend (an older Habit API): none are drawn.
  //          The catalog's `last` and `best` can include the workout in progress, so they are not
  //          used for numbers to beat at all (no number rather than a wrong one).
  // Uses the newest held log (gym-log.js _gymLogHeld), not _gymLogData(): that one is frozen per
  // tab visit, and a workout finished earlier in the same tab visit must count as last time. A
  // log being read again because it lacks a just-finished workout counts as on its way.

  _gymBeatLogNow() {
    if (!this._gymHasLog?.()) return { state: "off" };
    const held = this._gymLogHeld();
    if (held.log) return { state: "ready", log: held.log };
    return { state: held.loading || !held.error ? "loading" : "error" };
  }

  _gymBeatVisit(w) {
    const sheet = this._sheet?.kind === "gym-workout" ? this._sheet : null;
    let v = this._gymBeatV;
    if (!v || v.sheet !== sheet || v.wid !== w.id) {
      const now = this._gymBeatLogNow();
      if (now.state === "error") this._gymLogEnsure({ force: true });
      const mode = now.state === "off" ? "off" : now.state === "ready" ? "log" : "wait";
      v = this._gymBeatV = {
        sheet,
        wid: w.id,
        started: w.started_at || null,
        at: performance.now(),
        mode,
        note: "loading",
        log: now.log || null,
        lifts: new Map(),
      };
    } else if (v.mode === "wait" && v.note === "loading") {
      const now = this._gymBeatLogNow();
      if (now.state === "ready") {
        if (this._tapAt > v.at) v.note = "late";
        else Object.assign(v, { mode: "log", log: now.log });
      } else if (now.state !== "loading") v.note = "error";
    }
    return v;
  }

  // The visit as the last frame drew it, when that drew the numbers to beat: never starts a visit
  // or moves "wait" on (for tap handlers, so a chip fills exactly what it showed). Else null.
  _gymBeatDrawn(w) {
    const v = this._gymBeatV;
    return v &&
      v.sheet === (this._sheet?.kind === "gym-workout" ? this._sheet : null) &&
      v.wid === w.id &&
      v.mode === "log"
      ? v
      : null;
  }

  // Last time and best for one lift, from the visit's log, worked out once and kept.
  _gymBeatLast(v, exId) {
    let x = v.lifts.get(exId);
    if (!x) {
      const last = v.log ? solGymStats.lastTime(v.log, exId, { before: v.started, exclude: v.wid }) : null;
      let best = v.log?.bests?.[exId]?.best || null;
      // The server's heaviest set too (the lift page's To beat card).
      let heaviest = v.log?.bests?.[exId]?.heaviest || null;
      // A reopened workout is in the log, so `bests` may hold its own sets (or later ones): the
      // best (and heaviest) before it is then worked out from the workouts that started before it.
      if ((v.log?.workouts || []).some((o) => o.id === v.wid)) {
        const at = Date.parse(v.started || "");
        const before = v.log.workouts
          .filter((o) => o.id !== v.wid && Date.parse(o.started_at) < at)
          .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
        const dated = before.flatMap((o) =>
          (o.sets || [])
            .filter((t) => t.exercise_id === exId && !solGymStats.isDrop(t))
            .map((t) => ({ ...t, date: o.habit_day })),
        );
        best = solGymStats.best(dated);
        heaviest = solGymStats.top(dated);
      }
      // Most reps at a weight (solGymStats.mostRepsAt), worked out once per weight and kept.
      x = { last, best, heaviest, repsAt: new Map() };
      v.lifts.set(exId, x);
    }
    return x;
  }

  // One lift of the workout in progress: { last, best, info (solGymStats.liftLog) }, or null when
  // this visit does not draw numbers to beat.
  _gymBeatLift(w, e) {
    const v = this._gymBeatVisit(w);
    if (v.mode !== "log") return null;
    const { last, best } = this._gymBeatLast(v, e.exercise.id);
    return { last, best, info: solGymStats.liftLog(e.sets, last, { best, records: w.records || [] }) };
  }

  // The number of last time's set marked as the target on the card: the set being edited (none
  // for a drop), else the next set's (the last one once the user is past last time's count).
  _gymBeatTargetNo(s, e, beat) {
    if (!beat.info.has) return 0;
    const i = s.edit ? e.sets.findIndex((x) => x.id === s.edit) : -1;
    if (i < 0) return beat.info.target?.n || 0;
    const no = solAppLogic.gymSetNos(e.sets)[i];
    return no.drop ? 0 : solGymStats.targetSet(beat.last.mains, no.n)?.n || 0;
  }

  // A mark: a small round sticker with its icon. In a set chip it is decoration (the chip's label
  // says it); in the summary it is the row's only statement of it, so it is spoken.
  _gymBeatMark(kind, { spoken = false } = {}) {
    return `<span class="gy-mk ${kind}"${spoken ? ` role="img" aria-label="${esc(GYM_BEAT_NAME[kind])}"` : ' aria-hidden="true"'}>${GY.icon(GYM_BEAT_ICON[kind])}</span>`;
  }

  // The workout header's tally line, one fixed height in every state. A set Sol refused is left
  // out (it is not on Sol and may be discarded), so the tally agrees with the summary.
  _gymBeatTally(w, entries) {
    const v = this._gymBeatVisit(w);
    if (v.mode === "off") return "";
    const text =
      v.mode === "wait"
        ? esc(GYM_BEAT_WAIT[v.note].tally)
        : esc(
            solGymStats.tally(
              entries.map((e) => this._gymBeatLift(w, { ...e, sets: e.sets.filter((x) => !x.failed) }).info),
            ).text,
          ).replace(/\d+/g, "<b>$&</b>");
    return `<div class="gy-beatln gy-tally">${GY.icon("mdi:target")}<span>${text}</span></div>`;
  }

  // The logger's line above its fields, one fixed height in every state: "Set 2 · to beat
  // 180 × 6" for the set about to be logged or being edited; a refused set's reason (`refused`)
  // while that set is open in the logger.
  _gymBeatDockLine(s, w, e, refused = null) {
    const v = this._gymBeatVisit(w);
    if (v.mode === "off") return "";
    // A refused set being looked at: Sol's reason, in the line's own place.
    if (refused)
      return `<div class="gy-beatln gy-dockline gy-dockerr" role="status">${GY.icon("mdi:alert-circle-outline")}<span>${esc(refused)}</span></div>`;
    let text;
    let said = null;
    if (v.mode === "wait") text = esc(GYM_BEAT_WAIT[v.note].dock);
    else {
      const beat = this._gymBeatLift(w, e);
      const i = s.edit ? e.sets.findIndex((x) => x.id === s.edit) : -1;
      const no = i >= 0 ? solAppLogic.gymSetNos(e.sets)[i] : null;
      if (!beat.info.has) text = "First time: no number to beat";
      else if (no?.drop) text = "A drop is not compared with last time";
      else {
        const n = no ? no.n : beat.info.next;
        const t = solGymStats.targetSet(beat.last.mains, n).set;
        text = `Set ${n} · to beat <b>${esc(GY.setOf(t))}</b>`;
        said = `Set ${n}: to beat ${GY.setSpokenOf(t)}`;
      }
    }
    const body = said
      ? `<span aria-hidden="true">${text}</span><span class="sr">${esc(said)}</span>`
      : `<span>${text}</span>`;
    return `<div class="gy-beatln gy-dockline">${GY.icon("mdi:target")}${body}</div>`;
  }

  // The finished-workout sheet's "Against last time": each lift's best set against the best set
  // of its last time (the newest finished workout with it that started before this one), with a
  // mark; the count is the tally's. From the set log only. Decided on the sheet's first draw and
  // kept: the workout visit's own log when this is the workout just finished, else the newest
  // held log. Returns "" without one, or null while the set log is still on its way (the sheet
  // waits for it, so the block never drops in above the records afterwards).
  _gymBeatVs(s, w) {
    if (s.vsLog === undefined) {
      const v = this._gymBeatV;
      const now = this._gymBeatLogNow();
      if (v && v.wid === w.id && v.mode === "log") s.vsLog = v.log;
      else if (now.state === "ready") s.vsLog = now.log;
      else if (now.state === "loading") return null;
      else s.vsLog = false;
    }
    const log = s.vsLog;
    if (!log) return "";
    const records = Array.isArray(w.records) ? w.records : [];
    const rows = [];
    const infos = [];
    // A past workout's best sets are "This time", never "Today" (only today's workout is today).
    const now = w.habit_day && w.habit_day !== this._gymToday() ? "This time" : "Today";
    for (const x of w.exercises || []) {
      const id = x.exercise?.id;
      const mains = solAppLogic.gymMainSets(x.sets || []);
      if (!id || !mains.length) continue;
      const last = solGymStats.lastTime(log, id, { before: w.started_at || null, exclude: w.id });
      const info = solGymStats.liftLog(x.sets || [], last, { records });
      infos.push(info);
      const today = solGymStats.best(mains);
      const name = esc(x.exercise?.name || "Exercise");
      if (!info.has) {
        rows.push(
          `<div class="row"><span class="gy-mk none" aria-hidden="true"></span><div class="main"><div class="title">${name}</div><div class="sub">${now} <b>${esc(GY.setOf(today))}</b> · first time</div></div></div>`,
        );
        continue;
      }
      const kind = [...info.marks.values()].some((m) => m.kind === "trophy")
        ? "trophy"
        : solGymStats.setCmp(today, last.best);
      rows.push(
        `<div class="row">${this._gymBeatMark(kind, { spoken: true })}<div class="main"><div class="title">${name}</div><div class="sub">${now} <b>${esc(GY.setOf(today))}</b> · last time <b>${esc(GY.setOf(last.best))}</b>${last.date ? ` on ${esc(this._gymShort(last.date))}` : ""}</div></div></div>`,
      );
    }
    if (!rows.length) return "";
    const t = solGymStats.tally(infos);
    const head = t.counted
      ? `<div class="gy-vshead">Best set of each lift. Beat last time on ${t.beaten} of ${t.counted} ${t.counted === 1 ? "lift" : "lifts"}.</div>`
      : "";
    return `<div class="eyebrow gy-eb">Against last time</div>${head}<div class="card list gy-card gy-vs">${rows.join("")}</div>`;
  }

  // ---- Finish and past workouts (kind "gym-summary") ------------------------------------------

  // A past workout: a page, "‹ Gym" and its name, Reopen as a quiet button and
  // Delete at the very end. From All workouts it is a view of that page ("‹ All workouts"), so
  // Back returns to the list where it was left (gym.js _gymHistorySheet).
  _gymOpenPast(id, { name = "" } = {}) {
    if (!id) return;
    this._gymLoadPast(id);
    this._gymReportsEnsure();
    this._gymLogEnsure?.();
    const h = this._sheet?.kind === "gym-history" ? this._sheet : null;
    if (h) {
      h.view = "past";
      h.past = { kind: "gym-summary", id, name, page: h.page };
      return this._queueRender(true);
    }
    this._openSheet({
      kind: "gym-summary",
      id,
      gymOwn: true,
      page: { back: "Gym", title: name || "Workout" },
    });
  }

  // The summary the open sheet shows: the gym-summary page itself, or All workouts' past view.
  _gymSumOf(s = this._sheet) {
    if (s?.kind === "gym-summary") return s;
    if (s?.kind === "gym-history" && s.view === "past") return s.past || null;
    return null;
  }

  _gymLoadPast(id, force = false) {
    const m = (this._gymPast ||= new Map());
    const e = m.get(id) || {};
    if (e.loading || (!force && e.data?.exercises && Date.now() - (e.at || 0) < 60_000)) return;
    m.set(id, { ...e, loading: true, error: null });
    this._send({ type: "sol_habits/gym_workout", workout_id: id })
      .then((data) => m.set(id, { data, at: Date.now() }))
      .catch((error) => m.set(id, { ...e, loading: false, error: this._errorMessage(error) }))
      .finally(() => this._queueRender(true));
  }

  // The true length (first set to last) against the user's usual (solGymStats.sessionLength). One line
  // in every state, so the page never shifts when the set log arrives.
  _gymSumLength(w) {
    const sl = solGymStats.sessionLength(this._gymModel?.() || null, w.id, w.started_at);
    const workouts = (n) => `last ${n} workout${n === 1 ? "" : "s"}`;
    let text;
    if (sl.minutes != null && sl.usual != null) {
      const d = sl.diff;
      const vs =
        d === 0
          ? `same as your usual ${sl.usual} min`
          : `${Math.abs(d)} min ${d < 0 ? "shorter" : "longer"} than your usual ${sl.usual}`;
      text = `First set to last: ${sl.minutes} min · ${vs} (${workouts(sl.n)})`;
    } else if (sl.minutes != null)
      text = `First set to last: ${sl.minutes} min · usual: ${sl.need.charAt(0).toLowerCase()}${sl.need.slice(1)}`;
    else if (sl.usual != null) text = `Your usual, first set to last: ${sl.usual} min (${workouts(sl.n)})`;
    else text = "First set to last: needs logged set times";
    return `<p class="gy-sumlen">${esc(text)}</p>`;
  }

  _gymSummarySheet(s) {
    const L = solAppLogic;
    const e = this._gymPast?.get(s.id) || {};
    const w = e.data;
    // As a page (after Finish; index.js "Pages") the shell's header carries the title, Back and
    // Done: the body has no title of its own and no Done or Close row. Back and Done land on
    // Plan → Gym, as the workout's own Back does; when that is the screen under the page a plain
    // close does it.
    // Opened from somewhere else as a page (Explorer's lift history sets `page` and `prev` itself):
    // its own Back is kept; without one, Back returns to the page it came from.
    const paged = this._pageHasHead(s);
    if (paged && (s.fresh || s.gymOwn)) {
      const onGym = this._tab === "plan" && this._planView === "gym";
      s.page.onBack = onGym
        ? null
        : () => {
            this._closeSheet({ dismissed: true });
            this._planGo("gym");
          };
    } else if (paged && s.kind === "gym-summary" && s.prev?.page && typeof s.page.onBack !== "function") {
      const prev = s.prev;
      s.page.onBack = () => this._openSheet(prev);
    }
    const h3 = paged ? "" : `<h3 id="sheet-title">Workout</h3>`;
    if (!w) {
      if (e.error)
        return `${h3}<p>${esc(L.sentence(e.error))}</p><div class="actions"><button class="btn primary" data-act="gym" data-action="sum-retry">Try again</button>${paged ? "" : `<button class="btn" data-act="close">Close</button>`}</div>`;
      return `${h3}<div class="gy-none" role="status">Loading…</div>`;
    }
    // "Against last time", decided on this first draw and kept (null: still waiting for the
    // first set log read, so the block can never drop in above the records later).
    const vs = this._gymBeatVs(s, w);
    if (vs === null) return `${h3}<div class="gy-none" role="status">Loading…</div>`;
    const load = w.muscle_load || L.gymLoad(w.exercises || []);
    const split = L.gymLoadSplit(w.exercises || []);
    // Records this workout broke: the Workout's own `records` (backend), else the reports' list
    // filtered to its day (an older backend).
    const names = new Map((w.exercises || []).map((x) => [x.exercise?.id, x.exercise?.name]));
    const records = Array.isArray(w.records)
      ? w.records.map((r) => ({
          ...r,
          exercise: { id: r.exercise_id, name: names.get(r.exercise_id) || "Exercise" },
        }))
      : L.gymRecordsIn(this._gymRep?.data?.records || [], w);
    const sel = this._gymTapped?.key === "sum" ? this._gymTapped.m : null;
    const started = Date.parse(w.started_at || "");
    const at = Number.isFinite(started)
      ? new Date(started).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
      : "";
    const stat = (v, unit, label, c) =>
      `<div class="gy-stat sticker c-${c}"><b>${v}<small>${unit}</small></b><span>${label}</span></div>`;
    const recs = records.length
      ? `<div class="eyebrow gy-eb">New records</div><div class="card list gy-card gy-sumrec">${records.map((r) => `<div class="row gy-pr"><span class="gy-medal new" aria-hidden="true">${GY.icon("mdi:trophy")}</span><div class="main"><div class="title">${esc(r.exercise?.name || r.exercise || "Exercise")}</div><div class="sub">${esc(this._gymRecordKind(r.kind))}</div></div><span class="gy-prv"><b>${esc(GY.setOf(r))}</b></span></div>`).join("")}</div>`
      : !Array.isArray(w.records) && this._gymRep?.loading && s.fresh
        ? `<p class="gy-none" role="status">Checking for records…</p>`
        : "";
    const blocks = (w.exercises || [])
      .map((x) => {
        // A bodyweight lift has no volume in pounds: its total reps instead.
        const vol = L.gymVolume(
          (x.sets || []).map((y) => ({ w: y.weight, r: y.reps, l: y.reps_left, rr: y.reps_right })),
        );
        const reps = (x.sets || []).reduce(
          (n, y) => n + L.gymRepsDone({ r: y.reps, l: y.reps_left, rr: y.reps_right }),
          0,
        );
        const total = vol > 0 ? `${GY.fmt(vol)} lb` : `${reps} rep${reps === 1 ? "" : "s"}`;
        return `<div class="gy-wex"><div class="gy-wexh"><b>${esc(x.exercise?.name || "Exercise")}</b><span>${total}</span></div><div class="gy-chips">${L.gymSetGroups(
          x.sets || [],
        )
          .map((g) => `<span class="gy-sc static">${esc(g.map(GY.setOf).join(" ↘ "))}</span>`)
          .join("")}</div></div>`;
      })
      .join("");
    const busy = this._busy.has("gym-reopen") || this._busy.has(`gym-del:${w.id}`);
    const acts = s.fresh
      ? `<button class="btn primary" data-act="close">Done</button>`
      : `<button class="btn" data-act="gym" data-action="sum-reopen"${busy ? " disabled" : ""}>${GY.icon("mdi:restore")}Reopen workout</button><button class="btn danger" data-act="gym" data-action="sum-delete"${busy ? " disabled" : ""}>${GY.icon("mdi:delete-outline")}Delete workout</button><button class="btn" data-act="close">Close</button>`;
    // As a page: Reopen is a quiet button under the numbers (a mistaken Finish is undone from the
    // fresh summary too), and Delete sits alone at the very end, after a gap, behind its confirm.
    const reopenBtn = `<div class="gy-sumre"><button class="btn small quiet" type="button" data-act="gym" data-action="sum-reopen"${busy || this._gymActive() ? " disabled" : ""}>${GY.icon("mdi:restore")}Reopen workout</button></div>`;
    const deleteBtn = s.fresh
      ? ""
      : `<div class="actions gy-sumdel"><button class="btn danger" type="button" data-act="gym" data-action="sum-delete"${busy ? " disabled" : ""}>${GY.icon("mdi:delete-outline")}Delete workout</button></div>`;
    // Ended by the server after 4 hours without a set: said, with Reopen to carry on.
    const auto = w.auto_finished
      ? `<p class="gy-autonote">${GY.icon("mdi:timer-off-outline")}Finished automatically after 4 hours without a set. It ends at your last set; Reopen to carry on.</p>`
      : "";
    const when = `${this._gymWhen(w.habit_day)}${at ? ` · started ${at}` : ""}`;
    // The header's second line is the workout's name alone (it must fit beside Back and Done at
    // 320 px with large text); the day and the start time stay the body's first line.
    if (paged && s.fresh) s.page.sub = w.name || "Workout";
    else if (paged) {
      s.page.title = w.name || "Workout";
      s.page.sub = when;
    }
    const topHtml = paged
      ? `${s.fresh ? `<p>${esc(when)}</p>` : ""}${auto}`
      : `${s.fresh ? `<div class="gy-sumtop"><span class="dchip c-mint">${GY.icon("mdi:check")}Workout done</span></div>` : ""}<h3 id="sheet-title">${esc(w.name || "Workout")}</h3><p>${esc(when)}</p>${auto}`;
    const statsHtml = `<div class="gy-stats gy-wstats">${stat(GY.dur(w.minutes), "", "time", "sky")}${stat(w.set_count || 0, "", w.set_count === 1 ? "set" : "sets", "mint")}${stat(GY.kfmt(w.volume), " lb", "volume", "pink")}</div>${this._gymSumLength(w)}`;
    const workedHtml = `${vs}${recs}
      <div class="eyebrow gy-eb">What you worked</div><div class="card gy-card gy-sumbody" data-bm-host="sum">${L.gymRanked(load).length ? bodyMap({ load, mode: "heat", size: "lg", tap: "muscle", sel, scale: "abs" }) : ""}${this._gymMuscleCaption("sum", load, split)}${this._gymRankList(load, 6, { split, scale: "abs" })}</div>`;
    const listHtml = `${blocks ? `<div class="eyebrow gy-eb">Exercises</div><div class="card list gy-card gy-wlist">${blocks}</div>` : ""}
      ${w.note ? `<div class="eyebrow gy-eb">Note</div><div class="bubble gy-said">${esc(w.note)}</div>` : ""}`;
    // Desktop: the full width of the wide dialog in two columns, the numbers, records and
    // body picture on the left, the exercises and note on the right; the buttons stay last.
    const actsHtml = paged ? deleteBtn : `<div class="actions">${acts}</div>`;
    const statsHtml2 = paged ? statsHtml + reopenBtn : statsHtml;
    if (this._isDesktop())
      return `${topHtml}<div class="gy-sum2"><div class="gy-sum-l">${statsHtml2}${workedHtml}</div><div class="gy-sum-r">${listHtml}</div></div>${actsHtml}`;
    return `${topHtml}
      ${statsHtml2}
      ${workedHtml}
      ${listHtml}
      ${actsHtml}`;
  }

  _gymReopen(id) {
    if (!id) return;
    const act = this._gymActive();
    if (act && act.id !== id) return this._showToast("Finish the workout in progress first.");
    return this._gymWrite(
      "gym-reopen",
      { type: "sol_habits/gym_workout_update", workout_id: id, reopen: true },
      {
        failText: "Couldn't reopen the workout.",
        onFail: (error) => {
          if (!this._gymActiveError(error)) return false;
          this._showToast("Another workout is in progress. Finish it first.");
          this._gymLoad();
          return true;
        },
        onResult: (w) => {
          this._gymTake(w);
          if (w && !w.finished_at && this._gymS?.data) this._gymS.data.active = w;
          // Each exercise back in its slot: the picks rebuilt from the workout's order.
          this._gymPicksSet(
            id,
            solAppLogic.gymPicksFrom(w, this._gymDay(w?.day_type_id)?.focus || [], this._gymAreas()),
          );
          try {
            localStorage.setItem(GYM_REOPEN_KEY, JSON.stringify({ workout: id, at: Date.now() }));
          } catch (_) {
            /* storage blocked: only the server's last set counts */
          }
          this._sheet = null;
          this._gymOpenWorkout();
          this._gymLoad();
        },
      },
    );
  }

  _gymDeletePast(id) {
    if (!id) return;
    const w = this._gymPast?.get(id)?.data;
    // From All workouts: after Delete the list comes back (without the workout once Sol agrees).
    const from = this._sheet?.kind === "gym-history" ? this._sheet : null;
    this._openSheet({
      kind: "confirm",
      title: `Delete ${w?.name || "this workout"}?`,
      body: `${w?.set_count ? `Its ${w.set_count} set${w.set_count === 1 ? " goes" : "s go"} with it. ` : ""}This can't be undone.`,
      confirm: "Delete workout",
      onConfirm: () => {
        if (from && !this._sheet) {
          from.view = "list";
          from.past = null;
          this._openSheet(from);
        }
        return this._gymWrite(
          `gym-del:${id}`,
          { type: "sol_habits/gym_workout_delete", workout_id: id },
          {
            failText: "Couldn't delete the workout.",
            onResult: () => {
              if (this._gymHist?.items) this._gymHist.items = this._gymHist.items.filter((x) => x.id !== id);
              this._gymPast?.delete(id);
              const g = this._gymS?.data;
              if (g?.recent) g.recent = g.recent.filter((x) => x.id !== id);
              if (g?.active?.id === id) {
                g.active = null;
                this._gymLive("end", { workoutId: id });
              }
              this._showToast("Workout deleted");
              this._gymLoad();
              this._gymReportsEnsure(true);
            },
          },
        );
      },
    });
  }
}
