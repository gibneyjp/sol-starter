// Pointer, swipe, form and click handling; _perform runs one named action.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { solAppLogic } from "../logic.js";
import { LONG_PRESS_MS, SWIPE_PX } from "../constants.js";
import {
  SolDrag,
  solMs,
  solProgress,
  solReduced,
  solRowCommit,
  solRowOffset,
  solSettleMs,
} from "../motion.js";

export class EventsMethods {
  // Row gestures. A `.swipe` row follows the finger from the first pixel past a 10 px slop
  // at 1.5:1 (motion.js SolDrag; a vertical or diagonal first move is a scroll and gives up; rows
  // still lock before the tab swipe's 12 px at 1.6:1), reveals its action as it goes (--p, 0 to
  // 1), pops its label and ticks at SWIPE_PX (.armed), and acts past SWIPE_PX or on a flick
  // (solRowCommit: at least 48 px in all and at least 2:1 sideways). Released early it springs
  // home. The row owns its element until it ends (panel/index.js _gestureStart with a reset). One row moves at a time: a new
  // touch settles any row still springing back, and a second finger never starts another drag.
  // A completing swipe (Done) leaves the row where the finger let go (this._swipedOut, a Map keyed
  // by row, drawn by panel/rows.js _swipeState) instead of jumping back to 0.
  // Holding a row (or a Home tile, scene or mode chip) for LONG_PRESS_MS shrinks it slightly from
  // 120 ms (.holding), then lifts it (.lift) and runs its data-hold action, or opens the entity.
  // Nothing starts within 20 px of the left edge, where Home Assistant's sidebar swipe begins.
  _onPointerDown(event) {
    // A new touch always starts clean, so a long-press that produced no click can't eat this tap,
    // and a drag whose click never came (chat header) can't eat it either.
    this._pressFired = false;
    this._swallowClick = false;
    // A second finger while a finger is on a row: ignore it entirely. (A row left behind by a lost
    // pointerup was already reset by the capture-phase check, index.js _gestureCheckStale.)
    if (this._swipe && this._gesture?.kind === "row") return;
    if (this._swipe?.active) this._resetRow(this._swipe);
    this._cancelPress();
    if (event.button > 0 || event.clientX < 20) return void (this._swipe = null);
    const swipe = event.target.closest?.(".swipe");
    this._settleRow(swipe);
    // In the Back edge zone of a page with a Back, a sideways drag is Back (nav.js _backEdge):
    // the row does not take it (a long-press still works).
    const free =
      swipe &&
      !this._backEdge(event) &&
      !this._busyRow(swipe) &&
      !swipe.classList.contains("swiped") &&
      !swipe.classList.contains("back");
    const sw = free
      ? {
          el: swipe,
          pid: event.pointerId,
          drag: new SolDrag(event.clientX, event.clientY, { slop: 10, ratio: 1.5 }),
          active: false,
          x: 0,
          shown: 0,
          dir: "",
          allowed: null,
          armed: false,
        }
      : null;
    this._swipe = sw;
    // The row is the finger's from the moment it lands: no render replaces it before the
    // drag is decided either, or the moves that follow would go to a detached copy. A scroll gives
    // it up at once (_onPointerMove), a long-press at LONG_PRESS_MS, a lift at pointerup.
    if (sw)
      this._gestureStart("row", { reset: () => this._resetRow(sw), el: swipe, pid: sw.pid, held: true });
    const el = event.target.closest?.("[data-entity][data-press], .swipe[data-hold]");
    if (!el || (el.classList.contains("swipe") && !free)) return;
    const row = el.classList.contains("swipe");
    this._pressStart = { x: event.clientX, y: event.clientY };
    this._pressEl = el;
    // The hold shows from 120 ms (a quick tap never shrinks), and holds renders meanwhile so the
    // element under the finger survives until the press fires.
    this._holdTimer = setTimeout(() => {
      this._holdTimer = null;
      if (solReduced() || !el.isConnected) return;
      el.classList.add("holding");
      // A row already holds the lock (kind "row"); a Home tile or chip takes it now.
      if (!this._gesture) this._gestureStart("hold", { reset: () => this._cancelPress(), el });
    }, solMs(120));
    this._pressTimer = setTimeout(() => {
      this._pressTimer = null;
      this._pressFired = true;
      this._swipe = null;
      clearTimeout(this._holdTimer);
      el.classList.remove("holding");
      this._gestureEnd("hold");
      this._gestureEnd("row");
      // Rows lift (medium); Home's tiles keep the light tick they had.
      if (row && !solReduced()) {
        el.classList.add("lift");
        setTimeout(() => el.classList.remove("lift"), solMs(320));
      }
      this._haptic(row ? "medium" : "light");
      // data-hold names an action to run instead (a mode chip's focus sheet, a row's options);
      // data-info the entity whose controls open, when data-entity is the script the tap runs.
      if (el.dataset.hold)
        this._perform(el.dataset.hold, el.dataset, el, null).catch((e) =>
          console.error("Sol app: action failed", e),
        );
      else this._moreInfo(el.dataset.info || el.dataset.entity);
    }, solMs(LONG_PRESS_MS));
  }

  _onPointerMove(event) {
    if (
      this._pressTimer &&
      this._pressStart &&
      Math.hypot(event.clientX - this._pressStart.x, event.clientY - this._pressStart.y) > 10
    )
      this._cancelPress();
    const sw = this._swipe;
    if (!sw || (sw.pid != null && event.pointerId != null && event.pointerId !== sw.pid)) return;
    const axis = sw.drag.move(event.clientX, event.clientY);
    if (!axis) return;
    // A vertical-first drag is a scroll: give up and leave the row alone.
    if (axis !== "x") {
      this._swipe = null;
      return void this._gestureEnd("row");
    }
    if (!sw.active) {
      sw.active = true;
      this._cancelPress();
      sw.el.classList.add("dragging");
      // The lock taken at pointerdown holds renders while the row is under the finger (panel/
      // index.js _gestureStart); ended from outside (cancel, hidden page, watchdog), it springs home.
      if (this._gesture?.kind !== "row")
        this._gestureStart("row", { reset: () => this._resetRow(sw), el: sw.el, pid: sw.pid });
      else this._gestureLive("row");
    }
    this._gestureAlive();
    const x = sw.drag.tx;
    if (x) sw.dir = x > 0 ? "right" : "left";
    sw.allowed =
      (sw.dir === "right" ? sw.el.dataset.swr : sw.dir === "left" ? sw.el.dataset.swl : null) || null;
    sw.x = x;
    sw.shown = solRowOffset(x, Boolean(sw.allowed));
    sw.el.dataset.dir = sw.allowed ? sw.dir : "";
    sw.el.style.setProperty("--p", sw.allowed ? solProgress(sw.shown, SWIPE_PX).toFixed(3) : "0");
    const armed = Boolean(sw.allowed) && Math.abs(x) >= SWIPE_PX;
    if (armed !== sw.armed) {
      sw.armed = armed;
      sw.el.classList.toggle("armed", armed);
      this._haptic("selection");
    }
    const row = sw.el.querySelector(":scope > .row");
    if (row) row.style.transform = `translateX(${sw.shown}px)`;
  }

  // cancel: the system took the gesture over (scroll, alert); never act on it.
  _onPointerUp(cancel = false, event = null) {
    const sw = this._swipe;
    if (sw && event?.pointerId != null && sw.pid != null && event.pointerId !== sw.pid) return;
    this._swipe = null;
    // Released before acting, so the action's own renders draw at once (a tap's too).
    if (sw) this._gestureEnd("row");
    if (sw?.active) {
      sw.el.classList.remove("dragging", "armed");
      const v = sw.drag.vx();
      const act =
        !cancel &&
        solRowCommit(sw.x, v, Boolean(sw.allowed), {
          flickMin: 48,
          dx: sw.drag.dx,
          dy: sw.drag.dy,
          flickRatio: 2,
        })
          ? sw.allowed
          : null;
      // The click that follows a drag must not also tap whatever was under the finger.
      this._swallowClick = true;
      setTimeout(() => (this._swallowClick = false), 400);
      const done = act && sw.dir === "right" && (act === "habit-done" || act === "task-done");
      if (done && !solReduced()) {
        // Stays where the finger let go; the next render (rows.js) carries it off from there.
        const key = act === "habit-done" ? `habit:${sw.el.dataset.occ}` : `task:${sw.el.dataset.task}`;
        const width = sw.el.getBoundingClientRect().width || 360;
        (this._swipedOut ||= new Map()).set(key, {
          from: Math.round(sw.shown),
          at: Date.now(),
          ms: Math.round(solSettleMs(width - sw.shown, v, 160, 260)),
        });
      } else this._springRow(sw.el);
      if (act) {
        this._haptic("light");
        this._writePref("swipe-hint-seen", "1");
        this._perform(act, sw.el.dataset, sw.el, null).catch((e) =>
          console.error("Sol app: action failed", e),
        );
      }
    }
    this._cancelPress();
    // The click that follows a long-press is swallowed in _onClick; if iOS sends none, forget it.
    if (this._pressFired) setTimeout(() => (this._pressFired = false), 400);
  }

  // A row whose gesture ended without a release (pointercancel handled elsewhere, the page hiding,
  // the watchdog, a stale pointer): no action, back home.
  _resetRow(sw) {
    if (this._swipe === sw) this._swipe = null;
    if (!sw?.el) return;
    sw.el.classList.remove("dragging", "armed");
    this._springRow(sw.el);
  }

  // A released row springs home (styles.js: the .row transition), then its colour layer goes.
  _springRow(el) {
    const row = el.querySelector(":scope > .row");
    el.style.setProperty("--p", "0");
    if (row) row.style.transform = "";
    clearTimeout(this._rowSettle?.timer);
    const st = { el, timer: null };
    st.timer = setTimeout(() => {
      if (this._rowSettle === st) this._rowSettle = null;
      if (!el.classList.contains("dragging")) {
        el.dataset.dir = "";
        el.style.removeProperty("--p");
      }
    }, solMs(360));
    this._rowSettle = st;
  }

  // Only one row moves at a time: a touch anywhere finishes a row still springing home at once.
  _settleRow(next = null) {
    const st = this._rowSettle;
    if (!st) return;
    clearTimeout(st.timer);
    this._rowSettle = null;
    const row = st.el.querySelector(":scope > .row");
    if (row && st.el !== next) {
      row.style.transition = "none";
      row.style.transform = "";
      void row.offsetWidth;
      row.style.transition = "";
    }
    st.el.dataset.dir = "";
    st.el.style.removeProperty("--p");
  }

  _cancelPress() {
    clearTimeout(this._pressTimer);
    clearTimeout(this._holdTimer);
    this._pressTimer = null;
    this._holdTimer = null;
    this._pressEl?.classList.remove("holding");
    this._pressEl = null;
    this._gestureEnd("hold");
  }

  _onInput(event) {
    const t = event.target;
    if (t.name === "task-title") {
      this._taskDraft = t.value;
      this._saveTaskDraft();
      this._syncComposer();
    }
    if (t.name === "task-date") {
      this._taskDate = t.value;
      this._saveTaskDraft();
    }
    // The task sheet's "Date…" chip moves the task once a day is picked.
    if (t.name === "task-move-date" && event.type === "change" && t.value)
      this._perform("task-move-date", t.dataset, t, event).catch((e) =>
        console.error("Sol app: action failed", e),
      );
    if (t.name === "chat-text") this._chatInput(t);
    if (t.name === "find-q" && event.type === "input") this._findInput(t);
    if (t.name?.startsWith("draft:")) (this._drafts ||= {})[t.name] = t.value;
    if (t.name?.startsWith("setting:")) {
      const id = t.name.slice(8);
      const label = this.shadowRoot.querySelector(`[data-value-for="${id}"]`);
      if (label) label.textContent = `${t.value} ${t.dataset.unit || ""}`;
      if (event.type === "change") this._saveSetting(id, t.value);
    }
    if (t.name === "e-allday")
      for (const f of t.form?.querySelectorAll("[data-timed]") || []) f.hidden = t.checked;
    // Habit form: days only for "Some days", amounts only for kinds that measure something.
    if (t.name === "h-sched")
      for (const f of t.form?.querySelectorAll("[data-days]") || []) f.hidden = t.value !== "weekly";
    if (t.name === "h-type")
      for (const f of t.form?.querySelectorAll("[data-amounts]") || []) f.hidden = t.value === "boolean";
    if (/^off-\d$/.test(t.name || "")) {
      const time = t.form?.querySelector(`[name="time-${t.name.slice(4)}"]`);
      if (time) time.disabled = t.checked;
    }
    if (t.name === "task-project") this._taskProject = Number(t.value) || null;
    // Plan's page forms (habit, routine, usual wake times): the header's Save follows the changes.
    if (["habit", "routine", "wake-week"].includes(t.form?.dataset.form)) this._planFormSync();
    // Gym's fields (gym-*, gymday-*): steppers, search, note, custom exercise, Edit days.
    if (t.name?.startsWith("gym")) this._gymInput(t, event);
  }

  _onSubmit(event) {
    event.preventDefault();
    const form = event.target;
    if (form.dataset.form === "task") this._addTask();
    if (form.dataset.form === "chat") return this._sendChat();
    if (form.dataset.form === "wake-week") return this._saveWakeWeek(form);
    if (form.dataset.form === "habit") return this._saveHabit(form);
    if (form.dataset.form === "travel") return this._tvSubmit(form);
    if (form.dataset.form === "routine") return this._saveRoutine();
    if (form.dataset.form === "event") return this._saveEvent(form);
    // Gym: the quick line, a custom exercise, Edit days (panel/gym.js _gymSubmit).
    if (form.dataset.form?.startsWith("gym")) return this._gymSubmit(form);
    // Deep work: start, reflect, log or edit a session (panel/deep-work.js).
    if (form.dataset.form?.startsWith("dw-")) return this._dwSubmit(form);
    // Foods to check: Log it, held when the amount can't be right (panel/insights.js _submitFoodAmount).
    if (form.dataset.form === "food-amount") return this._submitFoodAmount(form);
    if (form.dataset.form === "food-label") {
      const field = form.querySelector("textarea");
      const text = field?.value.trim() || "";
      if (text.length < 3) return this._showToast("Paste the label or macros first.");
      return this._run(
        `voice:${form.dataset.entry}`,
        {
          type: "sol_habits/food_label",
          entry_id: form.dataset.entry,
          index: Number(form.dataset.index),
          text,
        },
        "Sent to the PC to read",
        { grades: false, failText: "Couldn't send the label." },
      ).then((ok) => {
        if (ok && this._drafts) delete this._drafts[field.name];
        if (ok) this._closeReview(form.dataset.entry);
      });
    }
    if (form.dataset.form === "habit-earlier") return this._submitHabitEarlier(form);
    // The one-morning alarm: nothing sent for an unchanged time (panel/habits.js _submitWake).
    if (form.dataset.form === "wake") return this._submitWake(form);
  }

  _busyRow(swipe) {
    return Boolean(swipe.querySelector(":scope > .row.busy"));
  }

  _onClick(event) {
    const el = event.target.closest?.("[data-act]");
    if (!el) return;
    if (this._pressFired) {
      this._pressFired = false;
      return;
    }
    // Only the click a finger's drag produces is swallowed. A click with detail 0 came from the
    // keyboard, VoiceOver or code, never from that finger, so it always acts (a VoiceOver double
    // tap within 400 ms of a drag was dropped before).
    if (this._swallowClick && event.detail !== 0) {
      this._swallowClick = false;
      return;
    }
    this._perform(el.dataset.act, el.dataset, el, event).catch((e) =>
      console.error("Sol app: action failed", e),
    );
  }

  // Runs one named action. Taps call it with the tapped element; swipes call it with the row.
  async _perform(act, d, el, event) {
    switch (act) {
      case "tab":
        return this._setTab(d.tab, d.view || null);
      case "menu":
        return this.dispatchEvent(new Event("hass-toggle-menu", { bubbles: true, composed: true }));
      case "refresh":
        return this._refreshNow();
      // Find (panel/find.js): open, clear, show more, open a result. Never a write.
      case "find":
        return this._findAct(d);
      case "more":
        // Home Assistant's own dialog opens above the app, so close any sheet it came from.
        // Not the Needs attention page: its list is still there when the dialog is closed.
        if (el?.closest?.("#sheet") && this._sheet?.kind !== "attention") this._closeSheet();
        return this._moreInfo(d.entity);
      case "toggle":
        return this._toggle(d.entity);
      case "retry":
        // A load already running is the retry (the button reads "Trying again…" meanwhile).
        if (this._loading) return;
        return this._load();
      case "press":
        return this._callEntity(d.entity);
      case "habit-done":
        if (!this._busy.has(`habit:${d.occ}`)) this._markCompleting(`habit:${d.occ}`);
        return this._habitAction(d.habit, d.occ, "complete");
      case "habit-menu":
        return this._openHabitSheet(d.habit);
      case "habit-earlier":
        return this._openHabitEarlier(d.habit, d.occ);
      case "habit-action":
        if (d.stay !== "1") this._closeSheet();
        // Done or minimum from the sheet draws the same check and slide as tapping the row.
        if ((d.action === "complete" || d.action === "minimum") && !this._busy.has(`habit:${d.occ}`))
          this._markCompleting(`habit:${d.occ}`);
        return this._habitAction(d.habit, d.occ, d.action);
      case "routine-step":
        // One write per step, queued per routine in tap order (rows.js _routineStepTap).
        return this._routineStepTap(d.routine, d.step, d.done === "1" ? "undo" : "done");
      case "player":
        return this._openPlayer(d.routine);
      case "player-done":
        return this._playerAction("done");
      case "player-short":
        return this._playerAction("short");
      case "player-speak": {
        const on = this._readPref("player-speak", "") !== "1";
        this._writePref("player-speak", on ? "1" : "");
        this._spokenStep = null;
        if (!on) globalThis.speechSynthesis?.cancel?.();
        // iOS WebKit lets speech start only inside a tap: say the current step now, in this one.
        // Later steps then speak after their own Done taps (player.js _speakStep).
        else {
          const r = this._findRoutine(this._player?.routineId);
          const step = r && this._playerStep(r);
          if (step) this._speakStep(step);
        }
        return this._queueRender(true);
      }
      case "player-later":
        return this._playerAction("later");
      case "player-undo":
        return this._playerUndo();
      case "routine-short":
        return this._routineStepTap(d.routine, d.step, "done", "minimum");
      case "routine-finish":
        return this._finishRoutine(d.routine);
      case "day-today":
        this._viewDay = null;
        this._pastData = null;
        return this._queueRender(true);
      case "task-done":
        // Finished tasks leave the list, so a task sheet closes rather than showing "not found".
        if (el?.closest?.("#sheet") && d.stay !== "1") this._closeSheet();
        if (d.done !== "1" && !this._busy.has(`task:${d.task}`)) this._markCompleting(`task:${d.task}`);
        return this._task(Number(d.task), d.done === "1" ? "reopen" : "complete");
      case "task-move": {
        if (!(await this._ensureFresh(`task-move:${d.task}`))) return;
        const today = this._data?.tasks?.today || solAppLogic.localIso();
        const to = {
          today,
          tomorrow: solAppLogic.addDays(today, 1),
          week: solAppLogic.addDays(today, 7),
          none: null,
        }[d.to];
        if (to === undefined) return;
        if (this._sheet?.kind === "task" && d.stay !== "1") this._closeSheet();
        const label = {
          today: "Moved to today",
          tomorrow: "Moved to tomorrow",
          week: "Moved to next week",
          none: "Date removed",
        }[d.to];
        return this._moveTasks([{ id: Number(d.task), to, from: d.from || null }], label);
      }
      case "task-move-date": {
        // The task sheet's "Date…" chip: its date field (panel/tasks.js) picked a day.
        const to = el?.value;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(to || "")) return;
        if (!(await this._ensureFresh(`task-move:${d.task}`))) return;
        const today = this._data?.tasks?.today || solAppLogic.localIso();
        if (this._sheet?.kind === "task") this._closeSheet();
        const when = solAppLogic.relativeDay(to, today);
        const words = /^(Today|Tomorrow|Yesterday)$/.test(when) ? when.toLowerCase() : when;
        return this._moveTasks([{ id: Number(d.task), to, from: d.from || null }], `Moved to ${words}`);
      }
      case "overdue-today": {
        if (!(await this._ensureFresh("overdue-today"))) return;
        const tasks = this._data?.tasks;
        const today = tasks?.today || solAppLogic.localIso();
        // Repeating tasks keep their own schedule; moving one would break its rhythm.
        // Exactly the rows listed under Overdue: focused ones sit under Focus instead.
        const focusIds = new Set((tasks?.focus || []).map((f) => f.task_id));
        const list = (tasks?.groups?.overdue || []).filter(
          (t) => !t.repeats && !t.focused && !focusIds.has(t.id),
        );
        if (!list.length) return this._showToast("Repeating tasks keep their own dates.");
        return this._moveTasks(
          list.map((t) => ({ id: t.id, to: today, from: t.due_date || null })),
          (n) => `${n} task${n === 1 ? "" : "s"} moved to today`,
          "to today",
        );
      }
      // The same move, one day on, for a late-night catch-up when today is nearly over.
      case "overdue-tomorrow": {
        if (!(await this._ensureFresh("overdue-tomorrow"))) return;
        const tasks = this._data?.tasks;
        const to = solAppLogic.addDays(tasks?.today || solAppLogic.localIso(), 1);
        const focusIds = new Set((tasks?.focus || []).map((f) => f.task_id));
        const list = (tasks?.groups?.overdue || []).filter(
          (t) => !t.repeats && !t.focused && !focusIds.has(t.id),
        );
        if (!list.length) return this._showToast("Repeating tasks keep their own dates.");
        return this._moveTasks(
          list.map((t) => ({ id: t.id, to, from: t.due_date || null })),
          (n) => `${n} task${n === 1 ? "" : "s"} moved to tomorrow`,
          "to tomorrow",
        );
      }
      case "task-focus": {
        const tasks = this._data?.tasks;
        const limit = tasks?.focus_limit;
        if (d.focused !== "1" && limit && (tasks.focus || []).length >= limit) {
          return this._showToast(`Focus holds ${limit} task${limit === 1 ? "" : "s"}. Unstar one first.`);
        }
        return this._task(Number(d.task), d.focused === "1" ? "unfocus" : "focus");
      }
      case "task-due":
        // Updated in place so the task field keeps focus and the keyboard stays open.
        this._taskDue = d.due;
        this._saveTaskDraft();
        return this._syncComposer();
      case "plan-back":
      case "tab-back":
        // A tab page's Back (nav.js _tabNav): the page it came from slides back in where it was left.
        return this._swipeBack({ focus: true });
      case "rest-ask": {
        const tomorrow = solAppLogic.addDays(this._data?.habit_day?.current_day || solAppLogic.localIso(), 1);
        const label =
          d.day === tomorrow
            ? "tomorrow"
            : d.day === this._data?.habit_day?.current_day
              ? "today"
              : solAppLogic.relativeDay(d.day, this._data?.habit_day?.current_day || solAppLogic.localIso());
        return this._openSheet({
          kind: "confirm",
          title: `Take ${label} off?`,
          body: `Its open habits are skipped, so streaks hold, and the day isn't graded.${d.day === tomorrow && !this._tvOn() ? " Tomorrow's alarm is turned off." : ""} You can undo it.`,
          confirm: "Make it a rest day",
          onConfirm: () => this._setRest(d.day, true),
        });
      }
      case "rest-off":
        return this._setRest(d.day, false);
      case "focus-sheet":
        return this._openSheet({ kind: "focus" });
      case "focus-start":
        return this._focusStart(Number(d.minutes) || 25);
      case "focus-stop":
      case "focus-open": {
        this._closeSheet();
        // A toggle: only call it when focus is in the state the button expects, so a stale
        // screen can't turn focus back on (or off).
        const on = this._hass.states[this._config.focus?.mode]?.state === "on";
        if ((act === "focus-stop") !== on) return;
        // The same toggle as the tile's icon (script.sol_focus_toggle).
        return this._callEntity(
          (this._config.modes || []).find((m) => m.sheet === "focus")?.action || "script.sol_focus_toggle",
        );
      }
      case "month-report":
        return this._openSheet({ kind: "month-report" });
      case "meals":
        return this._openSheet({ kind: "meals" });
      case "week-reset-go":
        // Plan the week's Wake and Tasks rows: the Plan page, the sheet closed.
        // Over Week in review its Back says "Week in review" and goes back there (nav.js
        // _tabReturn), as the weak habit's editor does.
        return this._goFromSheet(d.tab, d.view || null);
      case "week-reset-done":
        this._writePref("week-reset", d.week || "");
        // Over Week in review, back to the review (index.js _finishSheet), else closed.
        if (el?.closest?.("#sheet")) this._finishSheet();
        return this._queueRender(true);
      case "activity":
        if (this._sheet?.kind !== "activity")
          this._openSheet({
            kind: "activity",
            page: {
              back: "Home",
              title: "Today's activity",
              action: { label: "", icon: "mdi:refresh", aria: "Refresh today's activity", act: "activity" },
            },
          });
        return this._loadActivity();
      case "shutdown":
        // A page (today.js _openShutdown).
        return this._openShutdown();
      case "shutdown-wake":
        // Tomorrow's alarm from the shutdown page: the alarm sheet over it (today.js _sdWake).
        return this._sdWake(d.date);
      case "shutdown-done":
        // For the day the sheet was opened for (today.js _shutdownFrozen keeps frozen.day
        // past the 4 AM rollover), so a sheet left open overnight never marks the new day done.
        this._writePref(
          "shutdown",
          (this._sheet?.kind === "shutdown" && this._sheet.frozen?.day) ||
            this._data?.habit_day?.current_day ||
            "",
        );
        // Bedtime for the morning's Last night card and the habit lamp (quietly skipped if the
        // helper doesn't exist yet).
        if (this._hass.states[this._config.bedtime]) {
          this._service("input_datetime", "set_datetime", {
            entity_id: this._config.bedtime,
            timestamp: Math.floor(Date.now() / 1000),
          }).catch(() => {});
        }
        // The card that opened the sheet goes away, so focus lands on the next section instead.
        this._sheetFocusReturn = null;
        this._closeSheet();
        this._showToast("Good night");
        return requestAnimationFrame(() => {
          const next = this.shadowRoot.querySelector(
            '[data-sec="t-slot"] button, [data-sec="hero"] button, [data-sec="side"] button, #content button',
          );
          if (!next) return;
          next.setAttribute("tabindex", "-1");
          next.focus({ preventScroll: true });
        });
      case "past-retry":
        this._pastError = null;
        this._queueRender(true);
        return this._loadPast();
      case "wake-sheet":
        return this._openWakeSheet(d.date);
      case "wake-clear":
        this._finishSheet();
        return this._run(
          `wake:${d.date}`,
          { type: "sol_habits/wake_override", wake_date: d.date, clear: true },
          "Back to your usual time",
          { needsFresh: false, grades: false, failText: "Couldn't change the alarm." },
        );
      case "capture":
        return this._openCaptureSheet();
      case "confirm-no": {
        const prev = this._sheet?.prev;
        if (!prev) return this._closeSheet();
        // Back to the editor in place: closing first would send focus to the inert page behind.
        // The sheet keeps its original opener for focus return; focus lands on the editor title.
        this._sheet = prev;
        return this._queueRender(true);
      }
      case "confirm-yes": {
        const pending = this._sheet?.onConfirm;
        this._closeSheet();
        if (pending) pending();
        return;
      }
      case "page-back":
        // A page's Back (panel/index.js "Pages"): one level, the same as its right swipe and Escape.
        return this._pageBack();
      case "close":
        if (d.scrim && event && event.target !== el) return;
        // A page has no backdrop to tap: only its Back (and buttons of its own) leave it.
        if (d.scrim && this._isPage()) return;
        // A tap beside the sheet or on its X shouldn't throw away typing (a drag down and Escape
        // ask too, index.js); a Cancel button still closes.
        if ((d.scrim || el?.classList?.contains("sheet-x")) && this._leaveDirty()) return this._askDiscard();
        // Edit days asks before its draft goes, from the X and Cancel too.
        if (this._sheet?.kind === "gym-days" && this._sheet.dirty) return this._askDiscard();
        return this._closeSheet({ dismissed: true });
      case "attention":
        return this._openAttentionSheet();
      case "review-go":
        return this._openReview(d.to || null);
      case "upnext-more":
        // Kept for this session only: the next app open starts compact again.
        this._upNextOpen = !this._upNextOpen;
        this._queueRender(true);
        // The list is redrawn; keep focus on the toggle so VoiceOver doesn't jump to the top.
        return requestAnimationFrame(() =>
          this.shadowRoot.querySelector('[data-act="upnext-more"]')?.focus({ preventScroll: true }),
        );
      case "remote":
        return this._openSheet({ kind: "remote" });
      case "room-expand":
        if (this._expandedRooms.has(d.room)) this._expandedRooms.delete(d.room);
        else this._expandedRooms.add(d.room);
        return this._queueRender(true);
      case "room-off":
        return this._roomOff(Number(d.room));
      case "plan-sub": {
        // A Plan sub-tab, a dashboard card's header or a Wake schedule row (panel/plan.js).
        // From inside the page (not the sub-bar), focus moves to the new page's title.
        const focus = !el?.closest?.("#subbar");
        // A link inside a page opens the next page at its top, as links from another tab
        // do; only the sub-bar goes back to where a page was left.
        const top = focus ? 0 : null;
        return d.plan === "wake"
          ? this._planGo("wake", { focus, top })
          : this._planSubTap(d.plan, { focus, top });
      }
      case "progress-sub": {
        // A Progress sub-tab or a dashboard row (panel/insights.js); from the page, focus
        // moves to the new page's title, as Plan's.
        const focus = !el?.closest?.("#subbar");
        return this._progressSubTap(d.progress, { focus, top: focus ? 0 : null });
      }
      case "gym":
        // Gym (panel/gym*.js): every tap on the Gym page, its sheets and the reports.
        return this._gymAct(d, el, event);
      case "travel":
        // Travel mode (panel/travel.js): its control on Home and Plan, and its page.
        return this._tvAct(d);
      case "dw":
        // Deep work (panel/deep-work.js): the Today card, its sheets, Plan's and Grades' links.
        return this._dwAct(d, el);
      case "fn":
        // Finance (panel/finance.js): Try again on Manage → Money's Balances card.
        return this._fnAct(d);
      case "fa":
        // Money analytics (panel/finance-analytics.js): Months/Weeks, a category, Try again.
        return this._faAct(d);
      case "ls":
        // Life analytics (panel/life.js): Deep work trends, its views and Try again.
        return this._lsAct(d);
      case "wr":
        // Week in review (panel/week-review.js): its entry row and pill, and the page.
        return this._wrAct(d, el);
      case "routine-fold":
        return this._planRoutineFold(d.routine);
      case "task-more":
        return this._planMore(d.group);
      case "task-history":
        return this._taskHistToggle();
      case "task-history-more":
        return this._taskHistLoad(
          this._taskHist?.error ? Math.max(1, this._taskHist.page || 1) : (this._taskHist?.page || 0) + 1,
        );
      case "task-hist-reopen":
        return this._taskHistReopen(Number(d.task));
      case "task-compose":
        return this._openTaskComposer();
      case "part-toggle":
        return this._planPartToggle(d.part);
      case "cover-stop":
        return this._service("cover", "stop_cover", { entity_id: d.entity }).catch((error) =>
          this._showToast(this._errorMessage(error)),
        );
      case "cover-preset":
        // Home's blinds presets (panel/home.js _coverPreset).
        return this._coverPreset(d.entity, d.preset);
      case "wake-stop":
        return this._wakeStop();
      case "wake-snooze":
        return this._wakeSnooze();
      case "grade-day":
        // A sheet, or a page when the day has deep work sessions (today.js _openGrade).
        return this._openGrade(d.day);
      case "month-nav":
        return this._shiftMonth(Number(d.dir));
      case "yg":
        // Year in grades: open the page, and its rows, days, Open day and Retry (panel/year-grades.js).
        return this._ygAct(d);
      case "wake-settings":
        return this._openSheet({ kind: "wake-settings" });
      case "calendar-week":
        // The Calendar page (calendar.js _openCalendar); an event opens over it and returns to it.
        return this._openCalendar();
      case "event-open":
        return this._openSheet({
          kind: "event",
          key: d.key,
          ...(this._sheet?.calPage ? { prev: this._sheet } : {}),
        });
      case "event-new":
        return this._openEventNew();
      case "habit-undo":
        this._closeSheet();
        return this._undoHabit(d.occ, d.name);
      case "history":
        return this._openHistory(d.habit);
      case "routines":
        return this._openRoutines();
      case "routine-edit":
        return this._startRoutineDraft(d.routine || null);
      case "routine-pause": {
        const x = (this._routineList?.items || []).find((r) => r.id === d.routine);
        if (!x) return;
        return this._run(
          `routine-edit:${x.id}`,
          { type: "sol_habits/routine_update", routine_id: x.id, changes: { active: !x.active } },
          x.active ? `${x.name} paused` : `${x.name} resumed`,
          { grades: false, failText: `Couldn't ${x.active ? "pause" : "resume"} ${x.name}.` },
        ).then((ok) => ok && this._loadRoutines());
      }
      case "step-edit":
        return this._editRoutineSteps(d.op, Number(d.index));
      case "day-nav":
        return this._shiftDay(Number(d.dir));
      case "wake-off":
        this._finishSheet();
        return this._run(
          `wake:${d.date}`,
          { type: "sol_habits/wake_override", wake_date: d.date, wake_time: null },
          "No alarm that morning",
          { needsFresh: false, grades: false, failText: "Couldn't turn the alarm off." },
        );
      case "wake-week":
        return this._openWakeWeek();
      case "voice-start":
        return this._startRecording();
      case "voice-stop":
        return this._stopRecording();
      case "voice-cancel":
        return this._cancelRecording();
      case "inbox":
        return this._openCaptureSheet("inbox");
      case "proposal":
        return this._proposal(d.entry, Number(d.index), d.action);
      case "chat-resend":
        return this._chatResend(d.local);
      case "chat-dismiss":
        return this._chatDismiss(d.local);
      case "chat-day":
        return this._chatStep(Number(d.dir));
      case "chat-days":
        return this._chatToggleList();
      case "chat-goto":
        return this._chatGo(d.day);
      case "chat-today":
        return this._chatGo(this._chatToday());
      case "chat-toggle":
        return this._chatToggle(d.item);
      case "chat-retry":
        return this._chatRetryLoad();
      case "chat-task":
        return this._chatEntryAsTask(d.entry);
      case "voice-retry":
        return this._run(
          `voice:${d.entry}`,
          { type: "sol_habits/voice_retry", entry_id: d.entry },
          "Sent back to the PC",
          {
            grades: false,
            failText: "Couldn't send it back to the PC.",
            onResult: (entry) => this._chatPut(entry),
            after: this._isChatSheet() ? () => this._chatRefresh() : null,
          },
        );
      case "habit-library":
        // Your habits, the editor and a habit's history are one page (panel/habits.js _openHabitPage).
        return this._openHabitPage("list");
      case "habit-edit":
        return this._openHabitPage("edit", { habitId: d.habit || null });
      case "habit-pause": {
        const h = this._habitLibrary().find((x) => x.id === d.habit);
        if (!h) return;
        return this._run(
          `habit-edit:${h.id}`,
          { type: "sol_habits/update", habit_id: h.id, changes: { active: !h.active } },
          h.active ? `${h.name} paused` : `${h.name} resumed`,
          { failText: `Couldn't ${h.active ? "pause" : "resume"} ${h.name}.` },
        );
      }
      case "habit-delete": {
        const h = this._habitLibrary().find((x) => x.id === d.habit);
        if (!h) return;
        const page = this._sheet;
        return this._openSheet({
          kind: "confirm",
          title: `Delete ${h.name}?`,
          body: "Its history goes with it. Pausing keeps the history.",
          confirm: "Delete",
          onConfirm: async () => {
            // The habits page goes back to its list at once (the row shows busy until it goes),
            // or closes when the editor was opened on its own.
            this._habitDeletePage(page);
            await this._run(
              `habit-edit:${h.id}`,
              { type: "sol_habits/delete", habit_id: h.id },
              `${h.name} deleted`,
              { wait: true, failText: `Couldn't delete ${h.name}.` },
            );
          },
        });
      }
      case "toast-action": {
        this._toastHeld = false;
        const action = this._toastAction;
        this._toast = null;
        this._toastAction = null;
        this._renderToast();
        // A retired Undo (index.js _wrote) has nothing to run.
        return action?.run?.();
      }
      case "task-open":
        return this._openSheet({ kind: "task", taskId: Number(d.task) });
      case "system-toggle":
        return this._toggleSystem();
      // Progress and Home: collapsible sections and rooms, glance tiles, review rows, scenes.
      case "fold":
        return this._toggleFold(d.fold, d.def !== "0");
      case "jump":
        return this._jumpTo(d.target);
      case "dash":
        return this._dashGo(d.to);
      case "review-open":
        return this._toggleReview(d.key);
      case "review-label":
        return this._openReviewLabel(d.key);
      case "grades-retry":
        return this._retryGrades();
      case "scene":
        return this._pressScene(d.entity);
      default:
    }
  }
}
