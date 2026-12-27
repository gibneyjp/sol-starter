// Actions that change data or devices, and the task composer.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { solAppLogic } from "../logic.js";

export class ActionsMethods {
  _entityConfig(entityId) {
    for (const room of this._config.rooms || []) {
      const found = (room.entities || []).find((e) => e.entity === entityId);
      if (found) return found;
    }
    return (this._config.quick_actions || []).find((e) => e.entity === entityId) || { entity: entityId };
  }

  _toggle(entityId) {
    const conf = this._entityConfig(entityId);
    const state = this._hass?.states[entityId];
    if (!state || state.state === "unavailable") {
      this._showToast("That device is unavailable right now.");
      return;
    }
    if (conf.confirm) {
      const turningOn = state.state !== "on";
      this._openSheet({
        kind: "confirm",
        title: `${turningOn ? "Turn on" : "Turn off"} ${conf.name || state.attributes.friendly_name}?`,
        body: turningOn ? "Make sure it is safe to start." : "This stops it now.",
        confirm: turningOn ? "Turn on" : "Turn off",
        onConfirm: () => this._callEntity(entityId),
      });
      return;
    }
    this._callEntity(entityId);
  }

  // `retryOf` is set only by a failure toast's Retry: the state the device was in when the user
  // tapped. A toggle or cover call is worked out from the state at the moment it is sent, so a
  // Retry after the device changed anyway (a timed-out call that landed, someone at the switch)
  // would reverse it; then nothing is sent and the toast says where it is (logic.js entityRetry).
  async _callEntity(entityId, { retryOf } = {}) {
    const state = this._hass?.states[entityId];
    const service = solAppLogic.serviceFor(entityId, state?.state);
    if (!service) return this._moreInfo(entityId);
    const conf = this._entityConfig(entityId);
    const name = solAppLogic.shortName(conf.name || state?.attributes?.friendly_name || "that device");
    if (retryOf !== undefined && solAppLogic.entityRetry(service, retryOf, state?.state) === "changed") {
      this._showToast(`${name} is already ${solAppLogic.stateWord(state?.state)}.`);
      return false;
    }
    // A second tap while the first is still in flight would toggle the device straight back.
    // A `button` (a remote key) is a press, not a toggle: repeated presses are meant
    // (volume up x4), so it has no busy guard and no "sent" toast; the haptic confirms each one.
    const press = service[0] === "button";
    const key = `entity:${entityId}`;
    if (!press) {
      if (this._busy.has(key)) return;
      this._busy.add(key);
      this._queueRender(); // tiles and scene chips show the tap registered
    }
    this._haptic("light");
    // True when Home Assistant accepted the call (scene chips show a check mark for it).
    let ok = false;
    try {
      await this._service(service[0], service[1], { entity_id: entityId });
      ok = true;
      if (["script", "scene"].includes(service[0])) {
        this._showToast(`${conf.name || state?.attributes?.friendly_name || "Done"} sent`);
      }
    } catch (error) {
      // Names the device and the change. Retry only where repeating it is safe: never for a `no_undo` device,
      // a `confirm` or a `no_undo` entry (the user taps the tile again and sees its real state),
      // and for the others only while the device is still as it was when tapped (see above).
      const verb =
        service[1] === "toggle"
          ? state?.state === "on"
            ? "turn off"
            : "turn on"
          : { close_cover: "close", open_cover: "open" }[service[1]] || "run";
      const before = state?.state ?? null;
      this._haptic("failure");
      const retry = solAppLogic.entityRetryAllowed(conf, entityId)
        ? { label: "Retry", run: () => this._callEntity(entityId, { retryOf: before }) }
        : null;
      this._showToast(`Couldn't ${verb} ${name}. ${solAppLogic.sentence(this._errorMessage(error))}`, retry);
    } finally {
      if (!press) {
        setTimeout(() => {
          this._busy.delete(key);
          this._queueRender();
        }, 300);
      }
    }
    return ok;
  }

  // Toasts name the item ("Drink water done · Undo"), so after a swipe on a list of similar rows
  // it is clear what Undo reopens. The row shows its new state as soon as Sol accepts the tap
  // (an optimistic patch, see _run); Undo is offered at the same moment.
  // `earlier` ({ occurredAt, clock }) is a backdated done from "Done earlier…" (sheets.js).
  // `idem`: a Retry sends the first try's idempotency key again, so a try that reached Sol but
  // whose answer was lost is not recorded twice.
  async _habitAction(habitId, occurrenceId, action, earlier = null, idem = null) {
    // Which day this habit belongs to is fixed before the call, for Undo.
    const pastDay = this._habitSource()?.habit_day?.is_current === false;
    const tapDay = solAppLogic.habitDay();
    const idemKey = idem || this._key(action, occurrenceId);
    const item = (this._habitSource()?.today || []).find((x) => x.occurrence?.id === occurrenceId);
    const before = item?.occurrence?.status;
    const name = solAppLogic.shortName(item?.habit?.name || "the habit");
    const labels = {
      complete: earlier ? `${name} done at ${solAppLogic.formatClock(earlier.clock)}` : `${name} done`,
      minimum: `${name}: minimum`,
      skip: `Skipped ${name}`,
      snooze: `${name} snoozed 30 minutes`,
    };
    const fails = {
      complete: `Couldn't check off ${name}.`,
      minimum: `Couldn't check off ${name}.`,
      skip: `Couldn't skip ${name}.`,
      snooze: `Couldn't snooze ${name}.`,
    };
    const status = { complete: "completed", minimum: "minimum_completed", skip: "skipped" }[action];
    const key = `habit:${occurrenceId}`;
    const ok = await this._run(
      key,
      solAppLogic.habitActionMessage(habitId, occurrenceId, action, idemKey, earlier?.occurredAt),
      action === "snooze" ? labels[action] : null,
      {
        patch: status ? (src) => solAppLogic.patchHabitStatus(src, occurrenceId, status) : null,
        // A list drawn before 4 AM: nothing is sent for the old day's occurrence (index.js _run).
        sameDay: !pastDay,
        pastDay,
        failText: fails[action],
        retry: () => {
          if ((action === "complete" || action === "minimum") && !this._busy.has(key))
            this._markCompleting(key);
          return this._habitAction(habitId, occurrenceId, action, earlier, idemKey);
        },
      },
    );
    // A swipe can complete the wrong row, so completing or skipping offers Undo for a moment.
    // The status to return to is fixed now, from the day this habit belongs to.
    if (ok && action !== "snooze")
      this._showToast(
        labels[action],
        this._undoAction(() =>
          this._undoHabit(occurrenceId, item?.habit?.name || null, pastDay, before, tapDay),
        ),
      );
    if (ok && (action === "complete" || action === "minimum")) this._mascotHop();
    return ok;
  }

  // Steps done or undone show at once (patch); starting and finishing wait for the refresh.
  // `opts` is merged into _run's options (the routine player passes its own patch: null, onFail,
  // retry and haptic), plus `busyKey`: the player uses one per step (routine-step:<id>) so quick
  // Done taps on different steps each go out, while the same step can't be sent twice.
  // Every write for one routine joins that routine's queue (_routineQueue), so they go out
  // one at a time in tap order: two first ticks of a day sent at once collide on the server's
  // one-run-per-day row. The habit day is fixed at the tap (`day`, or the day the data on
  // screen was drawn from) and always sent, so a tick on a list loaded before 4 AM stays on that
  // day even if the data is refreshed before the write goes out.
  _routine(routineId, action, extra = {}, { busyKey = null, day = null, ...opts } = {}) {
    const src = this._habitSource();
    const sendDay = day || src?.habit_day?.day || null;
    const r = (src?.routines || []).find((x) => x.routine_id === routineId);
    const step = extra.step_id ? r?.steps?.find((x) => x.step_id === extra.step_id) : null;
    const what = solAppLogic.shortName(step?.name || r?.name || "the routine");
    const stepPatch =
      step && (action === "done" || action === "undo")
        ? (s) =>
            solAppLogic.patchRoutineStep(
              s,
              routineId,
              extra.step_id,
              action === "done",
              extra.completion || null,
            )
        : null;
    this._routineQueue ||= solAppLogic.serialQueue();
    return this._routineQueue(routineId, () =>
      this._run(
        busyKey || `routine:${routineId}`,
        {
          type: "sol_habits/routine_action",
          routine_id: routineId,
          action,
          idempotency_key: this._key(`routine-${action}`, extra.step_id || routineId),
          ...(sendDay ? { day: sendDay } : {}),
          ...extra,
        },
        action === "complete" ? "Routine finished" : null,
        {
          patch: stepPatch,
          failText:
            action === "start"
              ? `Couldn't start ${what}.`
              : action === "undo"
                ? `Couldn't reopen ${what}.`
                : action === "done"
                  ? `Couldn't check off ${what}.`
                  : `Couldn't save ${what}.`,
          retry: () => this._routine(routineId, action, extra, { busyKey, day: sendDay, ...opts }),
          ...opts,
        },
      ),
    );
  }

  // `snap` (Undo of a Done): where the task stood before it was finished, so reopening shows at
  // once (logic.js patchTaskReopen), as habit Undo does.
  // `title`: the task's name when it may have left the lists already (the Undo of a Done; the
  // toast said "the task reopened" before).
  async _task(taskId, action, snap = null, title = null) {
    const before = action === "complete" ? solAppLogic.taskSnapshot(this._data, taskId) : null;
    const name = solAppLogic.shortName(this._findTask(taskId)?.title || title || "the task");
    const labels = {
      complete: `${name} done`,
      reopen: `${name} reopened`,
      focus: `${name} added to focus`,
      unfocus: `${name} removed from focus`,
    };
    const fails = {
      complete: `Couldn't finish ${name}.`,
      reopen: `Couldn't reopen ${name}.`,
      focus: `Couldn't focus ${name}.`,
      unfocus: `Couldn't unfocus ${name}.`,
    };
    const key = `task:${taskId}`;
    const ok = await this._run(
      key,
      { type: "sol_habits/task_action", task_id: taskId, action },
      action === "complete" ? null : labels[action],
      {
        // Tasks are always today's list (_data), even while a past day's habits are shown.
        patch:
          action === "complete"
            ? () => solAppLogic.patchTaskDone(this._data, taskId)
            : action === "reopen"
              ? () => solAppLogic.patchTaskReopen(this._data, taskId, snap)
              : null,
        failText: fails[action],
        retry: () => {
          if (action === "complete" && !this._busy.has(key)) this._markCompleting(key);
          return this._task(taskId, action, snap, name);
        },
      },
    );
    // Completing is the one task action easy to do by accident (a swipe), so offer Undo.
    if (ok && action === "complete") {
      this._showToast(
        labels.complete,
        this._undoAction(() => this._task(taskId, "reopen", before, name)),
      );
      this._mascotHop();
    }
    return ok;
  }

  // Move a task to another day (an ISO date) or take its date away (null), with Undo back to
  // where it was. Several tasks at once (Overdue → Today) send one call each, then reload once.
  // `label(n)` (or a plain string) words the toast for the n tasks that moved; `dest` ("to
  // today") words a partial move: one toast says "Moved 1 of 2 to today. <why>", and its Undo
  // moves back exactly the ones that moved.
  async _moveTasks(moves, label, dest = "") {
    const ids = moves.map((m) => m.id);
    const key = `task-move:${ids.join(",")}`;
    if (this._busy.has(key) || !moves.length) return false;
    const words = typeof label === "function" ? label : () => label;
    this._busy.add(key);
    this._queueRender();
    const moved = [];
    let msg = null;
    // A newer gesture's write sent while these were on the way: this toast then has no Undo
    // (index.js _wrote; _run does the same for its callers, _undoAction).
    let seq = null;
    try {
      for (const m of moves) {
        const sent = this._send({ type: "sol_habits/task_reschedule", task_id: m.id, due_date: m.to });
        seq ??= this._writeSeq;
        await sent;
        moved.push(m);
      }
    } catch (err) {
      msg = this._errorMessage(err);
    } finally {
      this._busy.delete(key);
    }
    const back = () =>
      this._moveTasks(
        moved.map((m) => ({ id: m.id, to: m.from, from: m.to })),
        "Moved back",
      );
    const undo = seq !== null && seq !== this._writeSeq ? null : { label: "Undo", run: back };
    if (msg && /not loaded|unknown command/i.test(msg)) {
      this._haptic("failure");
      this._showToast("Moving tasks needs Home Assistant restarted once to finish setting up.");
    } else if (msg && !moved.length) {
      this._haptic("failure");
      const what = moves.length > 1 ? `${moves.length} tasks` : "the task";
      this._showToast(`Couldn't move ${what}. ${solAppLogic.sentence(msg)}`, {
        label: "Retry",
        run: () => this._moveTasks(moves, label, dest),
      });
    } else if (msg) {
      this._haptic("warning");
      this._showToast(
        `Moved ${moved.length} of ${moves.length}${dest ? ` ${dest}` : ""}. ${solAppLogic.sentence(msg)}`,
        undo,
      );
    } else {
      this._haptic("success");
      this._showToast(words(moved.length), undo);
    }
    if (moved.length) await this._load({ grades: false });
    this._queueRender();
    return moved.length === moves.length;
  }

  // True when `day` is a rest day, from today's data or the past day being viewed.
  _isRest(day) {
    if (!day) return false;
    return [this._data?.rest_days, this._pastData?.rest_days].some((list) => (list || []).includes(day));
  }

  // Take a day off (or back on). Tomorrow's rest day also turns that morning's alarm off, and
  // remembers what was set, so undoing it puts back exactly that (a sleep-in time, or the usual).
  // If the alarm was changed again by hand after resting, undo leaves it alone.
  async _setRest(day, rest) {
    const tomorrow = solAppLogic.addDays(this._data?.habit_day?.current_day || solAppLogic.localIso(), 1);
    // Read tomorrow's alarm before anything changes it.
    const entry = [this._data?.wake?.next, ...(this._data?.wake?.upcoming || [])].find(
      (w) => w && w.wake_date === day,
    );
    const ok = await this._run(`rest:${day}`, { type: "sol_habits/rest_day", day, rest }, null, {
      failText: rest ? "Couldn't make it a rest day." : "Couldn't end the rest day.",
      retry: () => this._setRest(day, rest),
    });
    if (!ok) {
      if (/not loaded|unknown command/i.test(this._lastRunError || ""))
        this._showToast("Rest days need Home Assistant restarted once to finish setting up.");
      return false;
    }
    let alarmNote = "";
    // Travel mode plans no alarm, so there is none to turn off.
    const alarm = day === tomorrow && !this._tvOn();
    if (alarm) {
      const key = `rest-alarm-${day}`;
      let msg = null;
      if (rest) {
        // Remember an earlier override (sleep-in time) so undo can restore it.
        this._writePref(key, entry?.source === "override" ? entry.wake_time || "off" : "usual");
        msg = { type: "sol_habits/wake_override", wake_date: day, wake_time: null };
      } else if (entry?.source === "override" && !entry.wake_time) {
        // Still the rest day's "no alarm": put back what was there before.
        const before = this._readPref(key, "usual");
        msg =
          before === "usual"
            ? { type: "sol_habits/wake_override", wake_date: day, clear: true }
            : {
                type: "sol_habits/wake_override",
                wake_date: day,
                wake_time: before === "off" ? null : before,
              };
      }
      if (msg) {
        const alarmOk = await this._run(`wake:${day}`, msg, null, {
          needsFresh: false,
          grades: false,
          haptic: null,
        });
        if (!alarmOk)
          alarmNote = rest
            ? " The alarm is still on; change it in Wake."
            : " The alarm stayed off; change it in Wake.";
      }
    }
    this._showToast(
      (rest
        ? day === tomorrow
          ? alarmNote
            ? "Tomorrow is a rest day."
            : alarm
              ? "Tomorrow is a rest day, alarm off"
              : "Tomorrow is a rest day."
          : "Rest day. Streaks hold."
        : "Back to a normal day") + alarmNote,
      this._undoAction(() => this._setRest(day, !rest)),
    );
    return true;
  }

  // "Mark the rest done" in one tap, with Undo that reopens exactly the steps it closed.
  async _finishRoutine(routineId, fixedDay = null) {
    const src = this._habitSource();
    const r = (src?.routines || []).find((x) => x.routine_id === routineId);
    // The steps it closes are the ones open as drawn (rows.js _routineShown): a step the user
    // ticked whose write is still queued counts as done, so the toast's count and its Undo never
    // include the user's own ticks. Skipped steps stay skipped, like the Habit API does.
    const openSteps = (x) => (x?.steps || []).filter((s) => !s.done && !s.skipped).map((s) => s.step_id);
    let closing = openSteps(this._routineShown(r));
    // The day is fixed now and always sent, so the finish and its Undo land on the day that
    // was on screen even if the data is refreshed across 4 AM before they go out.
    const day = fixedDay || src?.habit_day?.day || null;
    // Sent directly so only the Undo toast below shows, not "Routine finished" first. It waits
    // behind this routine's queued step taps (actions.js _routine); once they have settled the
    // open steps are read again, so a tick whose write failed meanwhile is closed (and reopened by
    // Undo) like any other open step.
    this._routineQueue ||= solAppLogic.serialQueue();
    const ok = await this._routineQueue(routineId, () => {
      const now = this._habitSource();
      if (now?.habit_day?.day === day)
        closing = openSteps(
          this._routineShown((now?.routines || []).find((x) => x.routine_id === routineId)),
        );
      return this._run(
        `routine:${routineId}`,
        {
          type: "sol_habits/routine_action",
          routine_id: routineId,
          action: "complete",
          idempotency_key: this._key("routine-complete", routineId),
          ...(day ? { day } : {}),
        },
        null,
        {
          patch: (src) =>
            closing.map((stepId) => solAppLogic.patchRoutineStep(src, routineId, stepId, true)).some(Boolean),
          failText: `Couldn't finish ${solAppLogic.shortName(r?.name || "the routine")}.`,
          retry: () => this._finishRoutine(routineId, day),
        },
      );
    });
    if (ok && closing.length) {
      this._showToast(`${closing.length} step${closing.length === 1 ? "" : "s"} marked done`, {
        label: "Undo",
        // All steps are reopened first and the screen reloads once, instead of once per step.
        run: async () => {
          const key = `routine:${routineId}`;
          if (this._busy.has(key)) return;
          this._busy.add(key);
          this._queueRender();
          let reopened = 0;
          try {
            for (const stepId of closing) {
              await this._send({
                type: "sol_habits/routine_action",
                routine_id: routineId,
                action: "undo",
                step_id: stepId,
                idempotency_key: this._key("routine-undo", stepId),
                ...(day ? { day } : {}),
              });
              reopened += 1;
            }
            this._showToast(`${reopened} step${reopened === 1 ? "" : "s"} reopened`);
          } catch (error) {
            this._showToast(`Reopened ${reopened} of ${closing.length}: ${this._errorMessage(error)}`);
          } finally {
            this._busy.delete(key);
          }
          await this._load({ grades: true });
          if (this._viewDay) await this._loadPast();
          this._queueRender();
        },
      });
    }
    return ok;
  }

  async _addTask() {
    let title = this._taskDraft.trim();
    if (!title || this._busy.has("task-add")) return;
    const today = this._data?.tasks?.today || solAppLogic.localIso();
    let due = null;
    if (today && this._taskDue === "today") due = today;
    if (today && this._taskDue === "tomorrow") due = solAppLogic.addDays(today, 1);
    // A date written in the text ("call mom fri") wins over the default chip, Todoist-style.
    const parsed = solAppLogic.parseQuickDate(title, today);
    if (parsed.due && (this._taskDue === "today" || this._taskDue === "tomorrow")) {
      title = parsed.title;
      due = parsed.due;
    }
    if (this._taskDue === "date") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(this._taskDate || "")) return this._showToast("Pick a date first.");
      due = this._taskDate;
    }
    this._busy.add("task-add");
    this._syncComposer();
    try {
      const project =
        this._taskProject && (this._data?.tasks?.projects || []).some((p) => p.id === this._taskProject)
          ? this._taskProject
          : null;
      // One key per task as typed: tapping Add again after a slow answer can't create a copy,
      // while editing the text makes it a different task.
      const draftId = `${title}|${due || ""}|${project || ""}`;
      if (this._taskKeyFor !== draftId) {
        this._taskKeyFor = draftId;
        this._taskKey = this._key("task", Date.now());
      }
      await this._send({
        type: "sol_habits/task_create",
        title,
        ...(due ? { due_date: due } : {}),
        ...(project ? { project_id: project } : {}),
        idempotency_key: this._taskKey,
      });
      this._taskKeyFor = null;
      // Clear only after the task exists, so a failure keeps what was typed.
      this._taskDraft = "";
      this._saveTaskDraft();
      for (const input of this.shadowRoot.querySelectorAll('[name="task-title"]')) input.value = "";
      this._haptic("success");
      // The New task sheet stays open for the next one: the field keeps focus (and the keyboard),
      // a line under it says what was added, and Cancel becomes Done. No toast on top of that.
      if (this._sheet?.kind === "task-new") {
        const when = due ? solAppLogic.relativeDay(due, today) : "";
        this._taskAdded = `Added: ${solAppLogic.shortName(title, 40)}${when ? ` (${/^(Today|Tomorrow|Yesterday)$/.test(when) ? when.toLowerCase() : when})` : ""}`;
      } else this._showToast(`Task added: ${solAppLogic.shortName(title)}`);
      this._load();
    } catch (error) {
      const msg = this._errorMessage(error);
      this._haptic("failure");
      this._showToast(
        /didn't answer/i.test(msg)
          ? "Sol is slow to answer. Tap Add again; it won't make a copy."
          : `Couldn't add the task. ${solAppLogic.sentence(msg)}`,
      );
    } finally {
      this._busy.delete("task-add");
      this._syncComposer();
    }
  }

  // The New task draft (text, due chip, picked date) survives a reload of the web view, like the
  // chat's draft: sessionStorage, so it lasts for the app session only.
  _saveTaskDraft() {
    try {
      if (this._taskDraft || this._taskDue !== "today" || this._taskDate)
        sessionStorage.setItem(
          "sol-app:task-draft",
          JSON.stringify({ text: this._taskDraft, due: this._taskDue, date: this._taskDate || "" }),
        );
      else sessionStorage.removeItem("sol-app:task-draft");
    } catch (_) {
      /* private mode: the draft lives in memory only */
    }
  }

  _restoreTaskDraft() {
    try {
      const saved = JSON.parse(sessionStorage.getItem("sol-app:task-draft") || "null");
      if (!saved) return;
      if (typeof saved.text === "string") this._taskDraft = saved.text;
      if (["today", "tomorrow", "date", "none"].includes(saved.due)) this._taskDue = saved.due;
      if (/^\d{4}-\d{2}-\d{2}$/.test(saved.date || "")) this._taskDate = saved.date;
    } catch (_) {
      /* nothing saved, or storage blocked */
    }
  }

  // Keeps the task field, its add button and the due chips current without re-rendering them.
  _syncComposer() {
    const root = this.shadowRoot;
    if (!root) return;
    const busy = this._busy.has("task-add");
    for (const input of root.querySelectorAll('[name="task-title"]')) {
      if (input.value !== this._taskDraft && root.activeElement !== input) input.value = this._taskDraft;
    }
    for (const go of root.querySelectorAll("[data-task-go]")) go.disabled = busy || !this._taskDraft.trim();
    for (const chip of root.querySelectorAll('[data-act="task-due"]')) {
      const sel = chip.dataset.due === this._taskDue;
      chip.classList.toggle("sel", sel);
      chip.setAttribute("aria-pressed", String(sel));
    }
    for (const field of root.querySelectorAll("[data-due-date]")) field.hidden = this._taskDue !== "date";
    for (const line of root.querySelectorAll("[data-task-added]")) {
      if (line.textContent !== (this._taskAdded || "")) line.textContent = this._taskAdded || "";
      line.hidden = !this._taskAdded;
    }
    for (const close of root.querySelectorAll("[data-task-close]")) {
      const text = this._taskAdded ? "Done" : "Cancel";
      if (close.textContent !== text) close.textContent = text;
    }
    const today = this._data?.tasks?.today || solAppLogic.localIso();
    const parsed = solAppLogic.parseQuickDate(this._taskDraft, today);
    for (const hint of root.querySelectorAll("[data-quick-date]")) {
      const show = Boolean(parsed.due) && this._taskDue !== "date" && this._taskDue !== "none";
      hint.hidden = !show;
      if (show)
        hint.textContent = `Due ${solAppLogic.relativeDay(parsed.due, today)}, from “${parsed.matched.trim()}”`;
    }
    for (const input of root.querySelectorAll('[name="task-date"]')) {
      if (!input.value && this._taskDate) input.value = this._taskDate;
      if (!input.min) input.min = this._data?.tasks?.today || solAppLogic.localIso();
    }
    for (const select of root.querySelectorAll('[name="task-project"]')) {
      if (this._taskProject && select.value !== String(this._taskProject))
        select.value = String(this._taskProject);
    }
  }

  async _setWake(date, time) {
    const sheet = this._sheet;
    const ok = await this._run(
      `wake:${date}`,
      { type: "sol_habits/wake_override", wake_date: date, wake_time: time },
      `Alarm set for ${solAppLogic.formatClock(time)}`,
      // Wake changes name their own date, so they never wait for today's data to load, and they
      // don't change grades. The sheet stays open on failure, with Retry.
      {
        needsFresh: false,
        grades: false,
        failText: "Couldn't set the alarm.",
        retry: () => this._setWake(date, time),
      },
    );
    // The sheet stays open on failure, so the time picked isn't lost.
    if (ok && this._sheet === sheet) this._finishSheet();
    return ok;
  }

  _openHabitSheet(habitId) {
    const item = (this._habitSource()?.today || []).find((h) => h.habit.id === habitId);
    if (!item) return;
    this._openSheet({ kind: "habit", habitId });
  }

  // "Done earlier…" from the habit sheet: the time sheet, defaulting to now, on the habit day the
  // habit sheet showed (a past day while fixing one).
  _openHabitEarlier(habitId, occurrenceId) {
    const src = this._habitSource();
    const day = src?.habit_day?.day;
    if (!day) return;
    const now = new Date();
    const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    this._openSheet({
      kind: "habit-earlier",
      habitId,
      occurrenceId,
      day,
      pastDay: src.habit_day.is_current === false,
      clock,
    });
  }

  _submitHabitEarlier(form) {
    const s = this._sheet;
    if (s?.kind !== "habit-earlier") return;
    const clock = form.querySelector('[name="earlier-time"]')?.value || "";
    const when = solAppLogic.backdateTime(s.day, clock);
    // Refused here, in a toast over the page, so nothing in the sheet moves.
    if (when.error) return this._showToast(when.error);
    // The habit day it was opened on must still be the one on screen.
    if (this._habitSource()?.habit_day?.day !== s.day)
      return this._showToast("The day changed. Close and try again.");
    this._closeSheet();
    const key = `habit:${s.occurrenceId}`;
    if (!this._busy.has(key)) this._markCompleting(key);
    return this._habitAction(s.habitId, s.occurrenceId, "complete", { occurredAt: when.occurredAt, clock });
  }

  _openWakeSheet(date) {
    const wake = this._data?.wake;
    // Never fall back to a different day: opening the wrong morning would be worse than nothing.
    const entry = [wake?.next, ...(wake?.upcoming || [])].find((w) => w && w.wake_date === date);
    if (!entry) return;
    // Over a page (the Wake usual times page, Shut down the day), the sheet comes back to it.
    this._openSheet({ kind: "wake", entry, ...(this._sheet?.page ? { prev: this._sheet } : {}) });
  }

  _openCaptureSheet(kind = "capture") {
    // The Sol chat, a popup sheet (panel/chat.js _openChat). Its field is not focused here: the keyboard
    // opens only when the field is tapped, so the thread isn't half covered the moment it opens.
    this._openChat(kind);
  }

  _proposal(entryId, index, action, extra = {}) {
    // The toast names the effect ("Task added: email the professor", "Dismissed: …", "Put back").
    const entry =
      (this._isChatSheet() ? this._chatEntriesAll() : this._inboxEntries()).find(
        (e) => String(e.id) === String(entryId),
      ) || this._inboxEntries().find((e) => String(e.id) === String(entryId));
    const p = entry?.proposals?.[index];
    let label = solAppLogic.proposalToast(p, action);
    // Progress → Food's rows are food_review items, whose entry is often not in
    // the chat's data (it only said "Done"). The row's own item names it, with the amount sent:
    // "Logged White rice · 1.5 bowl", "Dismissed: White rice".
    const review = (this._data?.food_review || []).find(
      (it) => String(it.entry_id) === String(entryId) && Number(it.index) === Number(index),
    );
    const reviewName = review && solAppLogic.shortName(review.match?.name || review.spoken || "", 40);
    if (reviewName && action === "dismiss") label = `Dismissed: ${reviewName}`;
    if (reviewName && action === "apply") {
      const q = Number(extra.quantity ?? review.quantity);
      const unit = extra.unit ?? review.unit ?? "";
      label = `Logged ${reviewName}${Number.isFinite(q) && q > 0 ? ` · ${q}${unit ? ` ${unit}` : ""}` : ""}`;
    }
    const fail = {
      apply: "Couldn't apply that.",
      undo: "Couldn't put that back.",
      dismiss: "Couldn't dismiss that.",
    }[action];
    // The updated entry is written into the chat's data at once, and an entry from an older day
    // (not in the dashboard's newest 20) has its day read again before the row can be tapped.
    const chat = this._isChatSheet();
    // The key is free once Sol answers (early): the answer carries the entry with its proposals
    // renumbered, written in by _chatPut, so the next tap on the same entry (Dismiss right after
    // Log it) sends at once with the right index instead of being dropped while the refresh runs.
    return this._run(
      `voice:${entryId}`,
      { type: "sol_habits/voice_proposal", entry_id: entryId, index, action, ...extra },
      label,
      {
        onResult: (entry) => this._chatPut(entry),
        after: chat ? () => this._chatRefresh() : null,
        early: true,
        failText: fail,
        retry: () => this._proposal(entryId, index, action, extra),
      },
    ).then((ok) => {
      // Progress's Foods to check: close the row that was just handled (see _closeReview).
      if (ok && action !== "undo") this._closeReview(entryId);
      return ok;
    });
  }

  // Typed amounts and labels survive refreshes: kept here, written back into fresh fields.
  _syncDrafts() {
    const root = this.shadowRoot;
    for (const field of root.querySelectorAll('[name^="draft:"]')) {
      const saved = this._drafts?.[field.name];
      if (saved != null && field.value !== saved && root.activeElement !== field) field.value = saved;
    }
  }

  // Undo goes through the Habit API's correction route: back to open today, or to missed on a
  // past day (a past occurrence can't be pending again).
  // `tapDay`: the habit day when the action was tapped. An Undo after the 4 AM rollover undoes
  // yesterday's occurrence, which can't be pending again: it goes back to missed.
  _undoHabit(
    occurrenceId,
    name,
    pastDay = this._habitSource()?.habit_day?.is_current === false,
    before = null,
    tapDay = null,
    idem = null,
  ) {
    // Back to what it was (skipped, "missed, still counts", a done replaced by another) when the
    // correction route takes that status; else open today, or missed on a past day.
    const rolled = Boolean(tapDay && tapDay !== solAppLogic.habitDay());
    let status = ["pending", "missed", "skipped", "completed", "minimum_completed"].includes(before)
      ? before
      : pastDay || rolled
        ? "missed"
        : "pending";
    if (rolled && status === "pending") status = "missed";
    const short = name ? solAppLogic.shortName(name) : null;
    const idemKey = idem || this._key("undo", occurrenceId);
    return this._run(
      `habit:${occurrenceId}`,
      {
        type: "sol_habits/correct",
        occurrence_id: occurrenceId,
        status,
        reason: "Undone in the Sol app",
        idempotency_key: idemKey,
      },
      ["pending", "missed"].includes(status)
        ? short
          ? `${short} reopened`
          : "Reopened"
        : short
          ? `${short} put back`
          : "Put back",
      {
        patch: (src) => solAppLogic.patchHabitStatus(src, occurrenceId, status),
        pastDay,
        failText: `Couldn't reopen ${short || "it"}.`,
        retry: () => this._undoHabit(occurrenceId, name, pastDay, before, tapDay, idemKey),
      },
    );
  }
}
