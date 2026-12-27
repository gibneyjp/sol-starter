// Habits tab: past days, wake schedule and settings, habit library, history and routines.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { CLOSED_STATUSES, DONE_STATUSES, PLAN_PAGES, esc, num } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { solMascot } from "../art.js";
import { solFlipCapture, solFlipPlay, solMove, solReorderTo, solRubber } from "../motion.js";

export class HabitsMethods {
  // Habits shown on the Habits tab: today's, or a past day's while fixing yesterday. Only
  // habits, routines and food change with the day; wake, tasks and the inbox are always today.
  _habitSource() {
    return this._viewDay && this._pastData ? this._pastData : this._data;
  }

  async _loadPast() {
    const day = this._viewDay;
    if (!day) return;
    // A check-off patched since this request left makes its answer older than the screen;
    // that check-off's own refresh brings the newer one.
    const sentSeq = this._patchSeq || 0;
    // When the request left: a routine step tap accepted before this is in its answer (rows.js
    // _routineShown).
    const sentAt = Date.now();
    try {
      const data = await this._send({ type: "sol_habits/dashboard", day });
      // A faster tap may have moved to another day meanwhile; drop this answer if so.
      if (this._viewDay !== day) return;
      if (solAppLogic.answerIsStale(sentSeq, this._patchSeq)) return;
      this._pastData = solAppLogic.travelView(data, this._tvNow());
      this._pastSentAt = sentAt;
      this._pastError = null;
    } catch (error) {
      if (this._viewDay === day) {
        this._pastError = this._errorMessage(error);
        if (!this._pastData) this._showToast(this._pastError);
      }
    }
    this._queueRender(true);
  }

  _pastPlaceholder() {
    return this._pastError
      ? `<p class="planempty">Couldn't load that day. <button class="link-inline" data-act="past-retry">Try again</button></p>`
      : `<p class="planempty" role="status">Loading that day…</p>`;
  }

  async _shiftDay(dir) {
    const current = this._data?.habit_day?.current_day || solAppLogic.localIso();
    const base = this._viewDay || current;
    const target = solAppLogic.addDays(base, dir);
    if (target > current) return;
    // Two weeks back is as far as fixing a missed day makes sense; grades settle after that.
    if (solAppLogic.addDays(current, -14) > target)
      return this._showToast("You can fix up to two weeks back.");
    this._viewDay = target === current ? null : target;
    this._pastData = null;
    this._pastError = null;
    this._queueRender(true);
    if (this._viewDay) await this._loadPast();
  }

  // Forget every cached streak (a past day changed), so the next load reads them again. A load
  // already under way was started from the old history: its answer is thrown away.
  _dropStreaks() {
    this._streaksGen = (this._streaksGen || 0) + 1;
    this._streaks = { day: this._data?.habit_day?.current_day, map: {}, missed: {} };
    try {
      localStorage.removeItem("sol-app:streaks");
    } catch (_) {
      /* storage blocked */
    }
  }

  // Each habit's streak before today, read once per habit day and kept on the phone, so rows can
  // show it without a history request per render. Today's own check-off is added live.
  async _loadStreaks() {
    const day = this._data?.habit_day?.current_day;
    if (!day || this._streaksLoading) return;
    if (!this._streaks) {
      try {
        this._streaks = JSON.parse(localStorage.getItem("sol-app:streaks") || "null");
      } catch (_) {
        this._streaks = null;
      }
    }
    const ids = [...new Set((this._data.today || []).map((x) => x.habit?.id).filter(Boolean))];
    const known = this._streaks?.day === day ? this._streaks.map || {} : {};
    const missing = ids.filter((id) => !(id in known));
    if (!missing.length) return;
    // After a failed read, wait 10 minutes before asking again rather than every refresh.
    if (this._streaksFailedAt && Date.now() - this._streaksFailedAt < 600_000) return;
    this._streaksLoading = true;
    const gen = this._streaksGen || 0;
    let stale = false;
    try {
      const map = { ...known };
      const missed = { ...(this._streaks?.day === day ? this._streaks.missed || {} : {}) };
      let failed = false;
      // One command for every habit (a current integration); an older one refuses
      // `habit_ids`, and then each habit is asked for in turn as before.
      let many = null;
      if (!this._noHistoryMany && missing.length > 1) {
        try {
          many =
            (
              await this._send({
                type: "sol_habits/habit_history",
                habit_ids: missing,
                limit: 120,
                until: day,
              })
            )?.histories || null;
          if (!many) this._noHistoryMany = true;
        } catch (error) {
          if (solAppLogic.refusedKeys(error)) this._noHistoryMany = true;
          else many = {};
        }
      }
      for (const id of missing) {
        // until: today, so the scheduler's future days don't crowd out the past (long streaks).
        const hist = many ? many[id] || null : await this._history(id, day).catch(() => null);
        if (!hist) {
          failed = true;
          continue;
        }
        // Before today only: today's status changes during the day and is added at render time.
        const st = solAppLogic.streaks(
          (hist.occurrences || []).filter((o) => o.local_date < day),
          day,
        );
        map[id] = st.current;
        missed[id] = st.missedOnce;
      }
      this._streaksFailedAt = failed ? Date.now() : 0;
      if ((this._streaksGen || 0) !== gen) {
        stale = true;
        return;
      }
      this._streaks = { day, map, missed };
      try {
        localStorage.setItem("sol-app:streaks", JSON.stringify(this._streaks));
      } catch (_) {
        /* storage blocked: streaks reload next time */
      }
      this._queueRender();
    } finally {
      this._streaksLoading = false;
      if (stale) this._loadStreaks();
    }
  }

  // One habit's past occurrences up to `day`. An older integration rejects
  // `until`; then it asks without it, and a larger limit leaves room for the future days.
  async _history(habitId, day) {
    if (!this._noHistoryUntil) {
      try {
        return await this._send({
          type: "sol_habits/habit_history",
          habit_id: habitId,
          limit: 120,
          until: day,
        });
      } catch (error) {
        if (!/extra keys|until/i.test(this._errorMessage(error))) throw error;
        this._noHistoryUntil = true;
      }
    }
    return this._send({ type: "sol_habits/habit_history", habit_id: habitId, limit: 200 });
  }

  // The streak to show for one habit today: the run before today, plus today once it's done.
  // True when this habit was missed last time after being done the time before (never miss twice).
  _missedOnce(item) {
    const s = this._streaks;
    return Boolean(
      s && !this._viewDay && s.day === this._data?.habit_day?.current_day && s.missed?.[item.habit.id],
    );
  }

  _streakFor(item) {
    const s = this._streaks;
    const day = this._data?.habit_day?.current_day;
    if (!s || s.day !== day || !(item.habit.id in (s.map || {})) || this._viewDay) return null;
    return (s.map[item.habit.id] || 0) + (DONE_STATUSES.has(item.occurrence?.status) ? 1 : 0);
  }

  _saveWakeWeek(form) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((weekday) => {
      const off = form.querySelector(`[name="off-${weekday}"]`)?.checked;
      const value = form.querySelector(`[name="time-${weekday}"]`)?.value;
      return { weekday, wake_time: off || !value ? null : value };
    });
    const sheet = this._sheet;
    return this._run("wake-week", { type: "sol_habits/wake_schedule", days }, "Usual wake times saved", {
      needsFresh: false,
      grades: false,
      failText: "Couldn't save the wake times.",
    }).then((ok) => {
      // Seven edited times are kept on screen if saving fails.
      if (ok && this._sheet === sheet) this._closeSheet();
      return ok;
    });
  }

  // Usual wake times: a page "‹ Wake · Usual wake times · Save", Save in the
  // header (disabled until a time or an Off changes, _planFormSync).
  _openWakeWeek() {
    this._openSheet({
      kind: "wake-week",
      page: {
        back: this._planBackLabel(),
        title: "Usual wake times",
        action: { label: "Save", submit: "wake-week-form", disabled: true },
      },
    });
  }

  _renderWakeWeekSheet() {
    const s = this._sheet;
    const paged = this._pageHasHead(s);
    if (paged)
      s.page.action = {
        label: "Save",
        submit: "wake-week-form",
        disabled: this._busy.has("wake-week") || !this._planFormDirty(),
      };
    const names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const days = this._data?.wake_schedule?.days || [];
    const rows = names
      .map((name, i) => {
        const d = days.find((x) => x.weekday === i);
        const time = d?.wake_time ? d.wake_time.slice(0, 5) : "";
        const off = !time;
        // Off is a 44 pt chip: the checkbox covers the whole chip (styles-plan.js .wkoff).
        return `<div class="field wkrow"><span>${name}</span><span class="wkctl"><input type="time" name="time-${i}" value="${esc(time || "07:00")}" ${off ? "disabled" : ""} aria-label="${name} wake time"><label class="wkoff"><input type="checkbox" name="off-${i}" ${off ? "checked" : ""} aria-label="${name}: no alarm"><span aria-hidden="true">Off</span></label></span></div>`;
      })
      .join("");
    return `${paged ? "" : `<h3 id="sheet-title">Usual wake times</h3>`}<p>Used every week unless a morning is changed on its own.</p>
      <form data-form="wake-week" id="wake-week-form"><div class="card list">${rows}</div>
      ${paged ? "" : `<div class="actions"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-act="close">Cancel</button></div>`}</form>`;
  }

  // ---- Page forms: the header's Save is disabled until something changed.
  // Typing calls _planFormSync (events.js _onInput), which patches the button in place.
  _planFormDirty({ capture = false } = {}) {
    const k = this._sheet?.kind;
    if (k === "routine-edit") return this._routineDirty({ capture });
    if (k === "habit-edit" || k === "wake-week") return this._sheetDirty();
    return false;
  }

  _planFormSync() {
    const s = this._sheet;
    const a = s?.page?.action;
    if (!a || !["routine-edit", "habit-edit", "wake-week"].includes(s.kind)) return;
    const busy =
      s.kind === "wake-week"
        ? this._busy.has("wake-week")
        : this._busy.has(
            s.kind === "habit-edit"
              ? `habit-edit:${s.habitId || "new"}`
              : `routine-edit:${this._routineDraft?.id || "new"}`,
          );
    a.disabled = busy || !this._planFormDirty({ capture: true });
    const btn = this.shadowRoot?.querySelector("#sheet .pg-act");
    if (btn && btn.disabled !== a.disabled) btn.disabled = a.disabled;
  }

  // ---- Your habits, the habit editor and a habit's history: one page with a
  // view stack ("list", "edit", "history"), so the editor opened from the list goes back to it and
  // no sheet replaces a sheet. The sheet object keeps `kind` in step with the view (the renderer
  // dispatches on it), `trail` (the views to go back to) and `seq` (bumped on every move, so a
  // slow save never moves a view the person has already left).
  _openHabitPage(view, { habitId = null } = {}) {
    const kind = { list: "library", edit: "habit-edit", history: "history" }[view];
    const s = this._sheet;
    if (s?.stack === "habits" && s.page) {
      if (s.view === view && (s.habitId || null) === habitId) return s;
      s.trail.push({ view: s.view, habitId: s.habitId || null });
      Object.assign(s, { view, kind, habitId });
      s.seq += 1;
      this._queueRender(true);
      return s;
    }
    // Opened from a sheet over a page (Plan the week over Week in review): Back returns to that page.
    const under = this._pageUnder();
    const from = under ? under.page.title || this._planBackLabel() : this._planBackLabel();
    const sheet = {
      kind,
      view,
      habitId,
      stack: "habits",
      trail: [],
      seq: 0,
      from,
      page: { back: from, title: "" },
      ...(under ? { prev: under } : {}),
    };
    this._openSheet(sheet);
    return sheet;
  }

  _habitPageBack(s) {
    const p = s.trail.pop();
    if (!p) return;
    Object.assign(s, {
      view: p.view,
      habitId: p.habitId,
      kind: { list: "library", edit: "habit-edit", history: "history" }[p.view],
    });
    s.seq += 1;
  }

  // The header of a view of the habits page; false when the shell draws no header (a plain sheet).
  _habitPageHead(s, { title, sub = "", action = null }) {
    if (!s?.page || !this._pageHasHead(s)) return false;
    const prev = s.trail?.[s.trail.length - 1];
    const label = (p) =>
      p.view === "list"
        ? "Your habits"
        : p.view === "edit"
          ? p.habitId
            ? "Edit habit"
            : "New habit"
          : this._habitLibrary().find((x) => x.id === p.habitId)?.name || "History";
    Object.assign(s.page, {
      title,
      sub,
      action,
      view: `${s.view || s.kind}:${s.habitId || ""}`,
      back: prev ? label(prev) : s.from || s.page.back,
      onBack: prev ? () => this._habitPageBack(s) : s.prev?.page ? () => this._openSheet(s.prev) : null,
    });
    return true;
  }

  // "Delete X?" said yes: the page under the question goes back to its list (the confirm's Yes
  // closed both). Returns that page, or null when the editor had no list to go back to.
  _habitDeletePage(pg) {
    if (this._sheet || pg?.stack !== "habits" || !pg.trail?.length || pg.view !== "edit") return null;
    this._habitPageBack(pg);
    this._openSheet(pg);
    return pg;
  }

  // Back from the editor after a save (or nothing to save): to the list when it came from there,
  // else the page closes. Not when the person has moved on meanwhile (seq).
  _habitFormBack(sheet, seq = sheet?.seq) {
    if (!sheet || this._sheet !== sheet || sheet.seq !== seq) return;
    if (sheet.stack === "habits" && sheet.trail?.length) {
      this._habitPageBack(sheet);
      this._queueRender(true);
      return;
    }
    this._closeSheet();
    if (sheet.prev) this._openSheet(sheet.prev);
  }

  _habitLibrary() {
    const h = this._data?.habits;
    return Array.isArray(h) ? h : h?.items || h?.habits || [];
  }

  _renderLibrarySheet() {
    const all = this._habitLibrary();
    const row = (h) => {
      const busy = this._busy.has(`habit-edit:${h.id}`);
      return `<div class="row ${busy ? "busy" : ""}"><div class="main"><div class="title">${esc(h.name)}</div><div class="sub">${esc([h.category, h.preferred_time ? solAppLogic.formatClock(h.preferred_time) : ""].filter(Boolean).join(" · "))}</div></div>
        <button class="minibtn" data-act="habit-pause" data-habit="${esc(h.id)}">${h.active ? "Pause" : "Resume"}</button><button class="minibtn" data-act="habit-edit" data-habit="${esc(h.id)}">Edit</button></div>`;
    };
    const active = all.filter((h) => h.active);
    const paused = all.filter((h) => !h.active);
    // A page "‹ Habits · Your habits · New"; New opens the editor in the page.
    const paged = this._habitPageHead(this._sheet, {
      title: "Your habits",
      action: { label: "New", icon: "mdi:plus", act: "habit-edit", aria: "New habit" },
    });
    return `${paged ? "" : `<h3 id="sheet-title">Your habits</h3>`}<p>${active.length} active${paused.length ? `, ${paused.length} paused` : ""}.</p>
      ${paged ? "" : `<div class="actions" style="margin:0 0 12px"><button class="btn primary" data-act="habit-edit">New habit</button></div>`}
      ${active.length ? `<div class="card list">${active.map(row).join("")}</div>` : ""}
      ${paused.length ? `<div class="eyebrow" style="margin:14px 4px 8px">Paused</div><div class="card list">${paused.map(row).join("")}</div>` : ""}
      ${paged ? "" : `<div class="actions"><button class="btn" data-act="close">Close</button></div>`}`;
  }

  _currentSchedule(h) {
    const s = (h?.schedules || []).find((x) => x.effective_until == null) || (h?.schedules || [])[0];
    return { type: s?.schedule_type || "daily", days: s?.schedule_configuration?.days_of_week || [] };
  }

  _renderHabitForm(habitId) {
    const h = habitId ? this._habitLibrary().find((x) => x.id === habitId) : null;
    const s = this._sheet;
    if (habitId && !h)
      return this._habitPageHead(s, { title: "Habit not found" })
        ? `<p>It may have been deleted.</p>`
        : `<h3 id="sheet-title">Habit not found</h3><div class="actions"><button class="btn" data-act="close">Close</button></div>`;
    // A page "‹ Your habits · Edit habit · Save": Save (Add for a new one) in the
    // header, disabled until something changed or while saving; Delete at the very end, apart.
    const busy = this._busy.has(`habit-edit:${h?.id || "new"}`);
    const paged = this._habitPageHead(s, {
      title: h ? "Edit habit" : "New habit",
      sub: h ? h.name : "",
      action: { label: h ? "Save" : "Add", submit: "habit-form", disabled: busy || !this._planFormDirty() },
    });
    const sched = this._currentSchedule(h);
    const cats = [
      ...new Set(
        this._habitLibrary()
          .map((x) => x.category)
          .filter(Boolean),
      ),
    ];
    const types = [
      ["boolean", "Yes or no"],
      ["duration", "Time spent"],
      ["quantity", "Amount"],
      ["numeric", "Number"],
      ["reduction", "Cut down"],
    ];
    const v = (x) => (x == null ? "" : esc(num(x) ?? x));
    const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    return `${paged ? "" : `<h3 id="sheet-title">${h ? "Edit habit" : "New habit"}</h3>`}
      <form data-form="habit" id="habit-form" data-habit="${esc(h?.id || "")}"><div class="card list">
        <label class="field"><span>Name</span><input name="h-name" required maxlength="160" value="${esc(h?.name || "")}"></label>
        <label class="field"><span>Category</span><input name="h-category" required maxlength="80" list="sol-cats" value="${esc(h?.category || "Morning")}"><datalist id="sol-cats">${cats.map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label>
        <label class="field"><span>Kind</span><select name="h-type">${types.map(([id, label]) => `<option value="${id}" ${((h?.habit_type || "boolean") === id && "selected") || ""}>${label}</option>`).join("")}</select></label>
        <label class="field" data-amounts ${(h?.habit_type || "boolean") === "boolean" && h?.target_value == null ? "hidden" : ""}><span>Goal</span><span class="pair"><input name="h-target" type="number" min="0" step="any" inputmode="decimal" placeholder="e.g. 10" value="${v(h?.target_value)}"><input name="h-target-unit" maxlength="40" placeholder="minutes" value="${esc(h?.target_unit || "")}"></span></label>
        <label class="field" data-amounts ${(h?.habit_type || "boolean") === "boolean" && h?.minimum_value == null ? "hidden" : ""}><span>Minimum</span><span class="pair"><input name="h-min" type="number" min="0" step="any" inputmode="decimal" placeholder="e.g. 2" value="${v(h?.minimum_value)}"><input name="h-min-unit" maxlength="40" placeholder="minutes" value="${esc(h?.minimum_unit || "")}"></span></label>
        <label class="field"><span>Minimum counts toward consistency</span><input type="checkbox" name="h-allowmin" ${h?.allow_minimum_consistency ? "checked" : ""}></label>
        <label class="field"><span>Time</span><input type="time" name="h-time" required value="${esc((h?.preferred_time || "08:00").slice(0, 5))}"></label>
        <label class="field"><span>Repeats</span><select name="h-sched"><option value="daily" ${sched.type === "daily" ? "selected" : ""}>Every day</option><option value="weekly" ${sched.type === "weekly" ? "selected" : ""}>Some days</option></select></label>
        <div class="field daypick" data-days ${sched.type === "weekly" ? "" : "hidden"}>${dayNames.map((n, i) => `<label><input type="checkbox" name="h-day-${i}" ${sched.days.includes(i) ? "checked" : ""}>${n}</label>`).join("")}</div>
        <label class="field" style="align-items:flex-start"><span>Note</span><textarea name="h-desc" rows="2" maxlength="2000">${esc(h?.description || "")}</textarea></label>
      </div>
      ${paged ? "" : `<div class="actions"><button class="btn primary" type="submit">${h ? "Save" : "Add habit"}</button>${h ? `<button class="btn danger" type="button" data-act="habit-delete" data-habit="${esc(h.id)}">Delete habit</button>` : ""}<button class="btn" type="button" data-act="confirm-no">Cancel</button></div>`}</form>
      ${paged && h ? `<div class="pg-danger"><button class="btn danger" type="button" data-act="habit-delete" data-habit="${esc(h.id)}">Delete habit</button></div>` : ""}`;
  }

  // Builds the create payload from the form, or returns an error message for the person.
  _readHabitForm(form) {
    const val = (n) => form.querySelector(`[name="${n}"]`)?.value?.trim() ?? "";
    const numOrNull = (n) => (val(n) === "" ? null : Number(val(n)));
    const name = val("h-name");
    const category = val("h-category");
    if (!name) return { error: "Give the habit a name." };
    if (!category) return { error: "Give the habit a category." };
    const target = numOrNull("h-target");
    const targetUnit = val("h-target-unit") || null;
    const min = numOrNull("h-min");
    const minUnit = val("h-min-unit") || null;
    if ((target == null) !== (targetUnit == null))
      return { error: "Fill in both the goal amount and its unit, or neither." };
    if ((min == null) !== (minUnit == null))
      return { error: "Fill in both the minimum amount and its unit, or neither." };
    if (min != null && target == null) return { error: "A minimum needs a goal too." };
    if ([target, min].some((x) => x != null && (!Number.isFinite(x) || x < 0)))
      return { error: "Amounts must be zero or more." };
    const type = val("h-sched");
    const days = [0, 1, 2, 3, 4, 5, 6].filter((i) => form.querySelector(`[name="h-day-${i}"]`)?.checked);
    if (type === "weekly" && !days.length) return { error: "Pick at least one day." };
    const time = val("h-time");
    return {
      habit: {
        name,
        description: val("h-desc") || null,
        category,
        habit_type: val("h-type") || "boolean",
        target_value: target,
        target_unit: targetUnit,
        minimum_value: min,
        minimum_unit: minUnit,
        allow_minimum_consistency: Boolean(form.querySelector('[name="h-allowmin"]')?.checked),
        preferred_time: time ? `${time}:00` : null,
        schedule: {
          schedule_type: type === "weekly" ? "weekly" : "daily",
          days_of_week: type === "weekly" ? days : [],
        },
      },
    };
  }

  // The home's time zone (Home Assistant's), else the browser's.
  _timeZone() {
    return this._hass?.config?.time_zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  }

  async _saveHabit(form) {
    const read = this._readHabitForm(form);
    if (read.error) return this._showToast(read.error);
    const next = read.habit;
    const id = form.dataset.habit;
    const sheet = this._sheet;
    const seq = sheet?.seq;
    const tz = this._timeZone();
    let ok;
    if (!id) {
      ok = await this._run(
        "habit-edit:new",
        { type: "sol_habits/create", habit: { ...next, timezone: tz, active: true } },
        "Habit added",
        { wait: true, failText: "Couldn't add the habit." },
      );
    } else {
      const h = this._habitLibrary().find((x) => x.id === id) || {};
      const changes = {};
      for (const k of [
        "name",
        "description",
        "category",
        "habit_type",
        "target_unit",
        "minimum_unit",
        "allow_minimum_consistency",
      ]) {
        if ((h[k] ?? null) !== (next[k] ?? null)) changes[k] = next[k];
      }
      for (const k of ["target_value", "minimum_value"]) {
        if ((h[k] == null ? null : num(h[k])) !== next[k]) changes[k] = next[k];
      }
      // The service needs time, timezone and schedule together whenever any of them changes.
      const sched = this._currentSchedule(h);
      const schedChanged =
        sched.type !== next.schedule.schedule_type ||
        JSON.stringify([...sched.days].sort()) !== JSON.stringify(next.schedule.days_of_week) ||
        (h.preferred_time || null) !== next.preferred_time;
      if (schedChanged)
        Object.assign(changes, {
          preferred_time: next.preferred_time,
          timezone: h.timezone || tz,
          schedule: next.schedule,
        });
      if (!Object.keys(changes).length) return this._habitFormBack(sheet, seq);
      ok = await this._run(
        `habit-edit:${id}`,
        { type: "sol_habits/update", habit_id: id, changes },
        "Habit saved",
        { wait: true, failText: "Couldn't save the habit." },
      );
    }
    // Back to the list (or closed); not when the person has left the editor meanwhile.
    if (ok) this._habitFormBack(sheet, seq);
  }

  async _openHistory(habitId) {
    this._historySheet = { habitId, loading: true };
    // A page "‹ Habits · Take vitamins"; opened from the habit sheet it replaces
    // that sheet, from the habits page it is a view of it.
    this._openHabitPage("history", { habitId });
    try {
      const result = await this._send({ type: "sol_habits/habit_history", habit_id: habitId, limit: 120 });
      if (this._historySheet?.habitId === habitId)
        this._historySheet = { habitId, occurrences: result?.occurrences || [] };
    } catch (error) {
      if (this._historySheet?.habitId === habitId)
        this._historySheet = { habitId, error: this._errorMessage(error) };
    }
    this._queueRender(true);
  }

  _renderHistorySheet(habitId) {
    const h =
      this._habitLibrary().find((x) => x.id === habitId) ||
      (this._habitSource()?.today || []).find((x) => x.habit.id === habitId)?.habit;
    const title = h?.name || "History";
    const hist = this._historySheet?.habitId === habitId ? this._historySheet : null;
    const paged = this._habitPageHead(this._sheet, { title });
    let body = paged ? "" : `<h3 id="sheet-title">${esc(title)}</h3>`;
    // Loading takes the room of the streaks card, so the card doesn't push anything when it lands.
    if (!hist || hist.loading)
      return body + `<div class="card empty hist-wait" role="status">Loading history…</div>`;
    if (hist.error)
      return (
        body +
        `<div class="card empty">${esc(hist.error)} <button class="link-inline" data-act="history" data-habit="${esc(habitId)}">Try again</button></div>${paged ? "" : `<div class="actions"><button class="btn" data-act="close">Close</button></div>`}`
      );
    const today = this._data?.habit_day?.current_day || solAppLogic.localIso();
    const { current, best } = solAppLogic.streaks(hist.occurrences, today);
    const byDay = new Map();
    for (const o of hist.occurrences) if (!byDay.has(o.local_date)) byDay.set(o.local_date, o.status);
    // Six weeks, Monday first, oldest at the top, like a calendar.
    const end = new Date(`${today}T12:00:00`);
    const start = new Date(end);
    start.setDate(start.getDate() - 41 - ((end.getDay() + 6) % 7) + 6);
    const cells = [];
    for (let i = 0; i < 42; i += 1) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const iso = solAppLogic.localIso(d);
      const s = iso > today ? "future" : byDay.get(iso) || "none";
      const tone =
        {
          completed: "good",
          minimum_completed: "min",
          skipped: "skip",
          missed: "bad",
          pending: "open",
          in_progress: "open",
        }[s] || s;
      cells.push(
        `<i class="hd ${tone} ${iso === today ? "today" : ""}" title="${esc(iso)}: ${esc(s.replace("_", " "))}"></i>`,
      );
    }
    const counts = { done: 0, minimum: 0, missed: 0, skipped: 0 };
    for (const s of byDay.values()) {
      if (s === "completed") counts.done += 1;
      else if (s === "minimum_completed") counts.minimum += 1;
      else if (s === "missed") counts.missed += 1;
      else if (s === "skipped") counts.skipped += 1;
    }
    body += `<div class="card"><div class="stat3"><div><div class="v">${current}</div><div class="k">current streak</div></div><div><div class="v">${best}</div><div class="k">best streak</div></div><div><div class="v">${counts.done + counts.minimum}</div><div class="k">done (${byDay.size} days)</div></div></div></div>
      <div class="eyebrow" style="margin:14px 4px 8px">Last six weeks</div>
      <div class="card"><div class="heat" role="img" aria-label="${counts.done} done, ${counts.minimum} minimum, ${counts.missed} missed, ${counts.skipped} skipped">${["M", "T", "W", "T", "F", "S", "S"].map((x) => `<b>${x}</b>`).join("")}${cells.join("")}</div>
      <div class="heat-key"><span><i class="hd good"></i>Done</span><span><i class="hd min"></i>Minimum</span><span><i class="hd skip"></i>Skipped</span><span><i class="hd bad"></i>Missed</span></div></div>
      <p style="margin-top:10px">Skipped days don't break a streak. Missed days do.</p>
      ${paged ? "" : `<div class="actions"><button class="btn" data-act="close">Close</button></div>`}`;
    return body;
  }

  async _openRoutines() {
    this._routineList = { loading: true };
    this._openRoutinePage("list");
    await this._loadRoutines();
  }

  // Your routines and the routine editor: one page with a view stack, like the
  // habits page ("list", "edit"; kind follows the view; seq is bumped on every move). The editor
  // keeps its own draft (ownDraft), so the shell never restores typed text by field name.
  _openRoutinePage(view) {
    const kind = view === "list" ? "routines" : "routine-edit";
    const s = this._sheet;
    if (s?.stack === "routines" && s.page) {
      if (s.view === view && view === "list") return s;
      s.trail.push({ view: s.view });
      Object.assign(s, { view, kind });
      s.seq += 1;
      this._queueRender(true);
      return s;
    }
    const sheet = {
      kind,
      view,
      stack: "routines",
      trail: [],
      seq: 0,
      ownDraft: true,
      from: this._planBackLabel(),
      page: { back: this._planBackLabel(), title: "" },
    };
    this._openSheet(sheet);
    return sheet;
  }

  _routinePageBack(s) {
    const p = s.trail.pop();
    if (!p) return;
    Object.assign(s, { view: p.view, kind: p.view === "list" ? "routines" : "routine-edit" });
    s.seq += 1;
  }

  _routinePageHead(s, { title, sub = "", action = null, dirty = null }) {
    if (!s?.page || !this._pageHasHead(s)) return false;
    const prev = s.trail?.[s.trail.length - 1];
    Object.assign(s.page, {
      title,
      sub,
      action,
      dirty,
      view: s.view,
      back: prev ? "Your routines" : s.from || s.page.back,
      onBack: prev ? () => this._routinePageBack(s) : null,
    });
    return true;
  }

  // The editor's draft differs from the routine it started from (a new one: anything typed).
  // `capture` reads the fields first; never while drawing (the fields on screen may be the last
  // draw's, before a step was added, removed or moved).
  _routineDirty({ capture = false } = {}) {
    const d = this._routineDraft;
    if (!d) return false;
    if (capture) this._captureRoutineDraft();
    const o = d.original;
    const t = (x) => String(x || "").trim();
    const steps = (list) =>
      JSON.stringify(
        (list || [])
          .map((x) => [x.id || null, t(x.name), t(x.minimum_name)])
          .filter((x) => x[0] || x[1] || x[2]),
      );
    if (!o)
      return Boolean(
        t(d.name) || t(d.description) || d.days.length || d.steps.some((x) => t(x.name) || t(x.minimum_name)),
      );
    return (
      d.name !== (o.name || "") ||
      t(d.description) !== t(o.description) ||
      JSON.stringify(d.days) !== JSON.stringify(o.days_of_week || []) ||
      steps(d.steps) !== steps(o.steps)
    );
  }

  async _loadRoutines() {
    try {
      const list = await this._send({ type: "sol_habits/routines", include_inactive: true });
      this._routineList = { items: Array.isArray(list) ? list : [] };
    } catch (error) {
      this._routineList = { error: this._errorMessage(error) };
    }
    this._queueRender(true);
  }

  _renderRoutinesSheet() {
    const r = this._routineList || {};
    // A page "‹ Routines · Your routines · New".
    const paged = this._routinePageHead(this._sheet, {
      title: "Your routines",
      action: { label: "New", icon: "mdi:plus", act: "routine-edit", aria: "New routine" },
    });
    const body = paged ? "" : `<h3 id="sheet-title">Your routines</h3>`;
    if (r.loading) return body + `<div class="card empty" role="status">Loading routines…</div>`;
    if (r.error)
      return (
        body +
        `<div class="card empty">${esc(r.error)} <button class="link-inline" data-act="routines">Try again</button></div>${paged ? "" : `<div class="actions"><button class="btn" data-act="close">Close</button></div>`}`
      );
    const days = (list) =>
      list?.length
        ? list.length === 7
          ? "Every day"
          : list.map((d) => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][d]).join(", ")
        : "Every day";
    const row = (
      x,
    ) => `<div class="row ${this._busy.has(`routine-edit:${x.id}`) ? "busy" : ""}"><div class="main"><div class="title">${esc(x.name)}</div><div class="sub">${x.steps.length} step${x.steps.length === 1 ? "" : "s"} · ${esc(days(x.days_of_week))}</div></div>
      <button class="minibtn" data-act="routine-pause" data-routine="${esc(x.id)}">${x.active ? "Pause" : "Resume"}</button><button class="minibtn" data-act="routine-edit" data-routine="${esc(x.id)}">Edit</button></div>`;
    const items = r.items || [];
    const active = items.filter((x) => x.active);
    const paused = items.filter((x) => !x.active);
    return `${body}<p>${active.length} active${paused.length ? `, ${paused.length} paused` : ""}.</p>
      ${paged ? "" : `<div class="actions" style="margin:0 0 12px"><button class="btn primary" data-act="routine-edit">New routine</button></div>`}
      ${active.length ? `<div class="card list">${active.map(row).join("")}</div>` : ""}
      ${paused.length ? `<div class="eyebrow" style="margin:14px 4px 8px">Paused</div><div class="card list">${paused.map(row).join("")}</div>` : ""}
      ${paged ? "" : `<div class="actions"><button class="btn" data-act="close">Close</button></div>`}`;
  }

  // The editor works on a draft so adding, removing and reordering steps can re-render the
  // form without losing typed text. Existing step ids are kept so history stays attached, and
  // habit links are left out of the payload, which tells the service to keep them.
  _startRoutineDraft(routineId) {
    const x = routineId ? (this._routineList?.items || []).find((r) => r.id === routineId) : null;
    this._routineDraft = {
      id: x?.id || null,
      name: x?.name || "",
      description: x?.description || "",
      days: [...(x?.days_of_week || [])],
      steps: (x?.steps || []).map((s) => ({
        id: s.id,
        name: s.name,
        minimum_name: s.minimum_name || "",
        linked: Boolean(s.habit_id),
        // Stopping the alarm checks this step off by name (today.js _wakeStop).
        byName: x?.name === this._config.wake?.dismiss_routine && s.name === this._config.wake?.dismiss_step,
      })),
      original: x,
    };
    if (!this._routineDraft.steps.length) this._routineDraft.steps.push({ name: "", minimum_name: "" });
    this._openRoutinePage("edit").draft = this._routineDraft;
  }

  _captureRoutineDraft() {
    const form = this.shadowRoot.querySelector('[data-form="routine"]');
    const d = this._routineDraft;
    if (!form || !d) return;
    d.name = form.querySelector('[name="r-name"]').value;
    d.description = form.querySelector('[name="r-desc"]').value;
    d.days = [0, 1, 2, 3, 4, 5, 6].filter((i) => form.querySelector(`[name="r-day-${i}"]`)?.checked);
    d.steps.forEach((s, i) => {
      s.name = form.querySelector(`[name="s-name-${i}"]`)?.value ?? s.name;
      s.minimum_name = form.querySelector(`[name="s-min-${i}"]`)?.value ?? s.minimum_name;
    });
  }

  // Drag a step by its grip to reorder. Holding the grip lifts the step; it follows the
  // finger while the others slide out of its way (a selection haptic per slot); near the sheet's
  // top or bottom edge the sheet scrolls. Letting go moves the step in the draft and redraws, the
  // rows gliding to their slots; Save sends routine_steps exactly as after the up and down
  // buttons. Typed text is captured first. Holds the render lock (kind "reorder").
  // Reduced motion: no slide or glide; rows jump to their slots.
  _watchStepDrag() {
    const root = this.shadowRoot;
    let st = null;
    const place = () => {
      // Kept inside the list (a little stretch past its ends), which clips what leaves it.
      const raw = st.y - st.y0 + (st.sheet.scrollTop - st.scroll0);
      let dy =
        raw < st.lo
          ? st.lo + solRubber(raw - st.lo, 16)
          : raw > st.hi
            ? st.hi + solRubber(raw - st.hi, 16)
            : raw;
      // Never under the sticky Add a step / Save / Cancel bar: the step stops at the bar's
      // top edge while edge() scrolls the sheet, so it stays in sight and the slots below come up.
      const floor = barTop();
      // A step picked up partly under the bar doesn't jump up: it just goes no further down.
      if (floor !== null) {
        const lim = floor - 3 - st.rects[st.from].bottom + (st.sheet.scrollTop - st.scroll0);
        if (dy > lim) dy = Math.max(lim, Math.min(dy, 0));
      }
      st.rows[st.from].style.transform = `translateY(${dy}px)`;
      const to = solReorderTo(st.rects, st.from, dy);
      if (to === st.to) return;
      st.to = to;
      this._haptic("selection");
      st.rows.forEach((row, i) => {
        if (i === st.from) return;
        const shift = st.from < i && i <= to ? -st.down : to <= i && i < st.from ? st.up : 0;
        row.style.transform = shift ? `translateY(${shift}px)` : "";
      });
    };
    // When the lifted step nears an edge of what is visible, scroll the sheet (up to 12 px a frame,
    // more the closer it gets). Measured from the step's own edges, not the finger (a step is tall
    // and the grip is at its top), and the bottom edge is the top of the sticky "Add a step" bar
    // when it is on screen, so a step dragged down scrolls the sheet before it reaches the bar
    // instead of passing under it.
    // The top of the sticky bar when it is on screen, else null.
    const barTop = () => {
      const r = st.sheet.getBoundingClientRect();
      const bar = st.list
        .closest("form")
        ?.querySelector(":scope > .actions:last-child")
        ?.getBoundingClientRect();
      return bar && bar.top > r.top && bar.top < r.bottom ? bar.top : null;
    };
    const edge = () => {
      if (!st) return;
      const r = st.sheet.getBoundingClientRect();
      const floor = barTop() ?? r.bottom;
      const lr = st.rows[st.from].getBoundingClientRect();
      // On a page the sticky header covers the top of the scroller: its bottom is the top edge.
      const head = st.sheet.querySelector(":scope > .pg-head")?.getBoundingClientRect();
      const top = Math.min(st.y, lr.top) - (head && head.bottom > r.top ? head.bottom : r.top);
      const bottom = floor - Math.max(st.y, lr.bottom);
      // Only in the direction the finger has moved, so picking up a step that already sits partly
      // under the bar doesn't scroll by itself.
      const moved = st.y - st.y0;
      const speed =
        top < 48 && moved < -4 ? -12 * (1 - top / 48) : bottom < 48 && moved > 4 ? 12 * (1 - bottom / 48) : 0;
      if (speed) {
        const before = st.sheet.scrollTop;
        st.sheet.scrollTop += Math.max(-12, Math.min(12, speed));
        if (st.sheet.scrollTop !== before) place();
      }
      st.frame = requestAnimationFrame(edge);
    };
    const finish = (cancel) => {
      const s = st;
      st = null;
      if (!s) return;
      cancelAnimationFrame(s.frame);
      this._gestureEnd("reorder");
      const body = s.list.closest(".sheet-body");
      const moved = !cancel && s.to !== s.from && this._routineDraft && this._sheet?.kind === "routine-edit";
      if (!moved) {
        // Back to where it was, on the rows' own slide.
        s.rows[s.from].classList.remove("lifted");
        for (const row of s.rows) row.style.transform = "";
        setTimeout(() => s.list.classList.remove("reordering"), 200);
        return;
      }
      const prev = solFlipCapture(body, ".steped[data-flip]");
      this._routineDraft.steps = solMove(this._routineDraft.steps, s.from, s.to);
      if (this._render()) solFlipPlay(prev, body, ".steped[data-flip]", { duration: 220 });
    };
    root.addEventListener("pointerdown", (event) => {
      const grip = event.target.closest?.('#sheet [data-form="routine"] .steped > .drag');
      if (!grip || event.button > 0 || this._gesture || !this._routineDraft) return;
      this._captureRoutineDraft();
      const row = grip.parentElement;
      const list = row.parentElement;
      const rows = [...list.querySelectorAll(":scope > .steped")];
      const rects = rows.map((x) => x.getBoundingClientRect());
      const sheet = row.closest(".sheet");
      const box = list.getBoundingClientRect();
      const r0 = rects[rows.indexOf(row)];
      const from = rows.indexOf(row);
      // How far a neighbour moves to fill the lifted step's place: the distance between its slot
      // and the next one, which includes any gap.
      const down = rects[from + 1] ? rects[from + 1].top - rects[from].top : r0.height;
      const up = rects[from - 1] ? rects[from].bottom - rects[from - 1].bottom : r0.height;
      st = {
        list,
        rows,
        sheet,
        lo: box.top - r0.top,
        hi: box.bottom - r0.bottom,
        from,
        to: from,
        y0: event.clientY,
        y: event.clientY,
        scroll0: sheet.scrollTop,
        down,
        up,
        rects: rects.map((r) => ({ top: r.top, bottom: r.bottom })),
        frame: 0,
      };
      try {
        grip.setPointerCapture?.(event.pointerId);
      } catch (_) {
        /* synthetic or gone */
      }
      // Ended from outside (cancel, hidden page, watchdog): the step drops back where it was.
      this._gestureStart("reorder", { el: row, pid: event.pointerId, reset: () => finish(true) });
      list.classList.add("reordering");
      row.classList.add("lifted");
      this._haptic("medium");
      st.frame = requestAnimationFrame(edge);
    });
    root.addEventListener("pointermove", (event) => {
      if (!st) return;
      st.y = event.clientY;
      this._gestureAlive();
      place();
    });
    root.addEventListener("pointerup", () => finish(false));
    root.addEventListener("pointercancel", () => finish(true));
  }

  _editRoutineSteps(op, index) {
    this._captureRoutineDraft();
    const steps = this._routineDraft.steps;
    if (op === "add") steps.push({ name: "", minimum_name: "" });
    if (op === "remove" && steps.length > 1) steps.splice(index, 1);
    if (op === "up" && index > 0) [steps[index - 1], steps[index]] = [steps[index], steps[index - 1]];
    if (op === "down" && index < steps.length - 1)
      [steps[index + 1], steps[index]] = [steps[index], steps[index + 1]];
    this._queueRender(true);
  }

  _renderRoutineForm() {
    const d = this._routineDraft;
    const s = this._sheet;
    if (!d)
      return this._routinePageHead(s, { title: "Routine" })
        ? `<p>Nothing to edit.</p>`
        : `<h3 id="sheet-title">Routine</h3><div class="actions"><button class="btn" data-act="close">Close</button></div>`;
    // A page "‹ Your routines · Edit routine · Save": Save (Add for a new one)
    // in the header, disabled until the draft differs or while saving; Back asks before a changed
    // draft goes (dirty).
    const busy = this._busy.has(`routine-edit:${d.id || "new"}`);
    const paged = this._routinePageHead(s, {
      title: d.id ? "Edit routine" : "New routine",
      sub: d.original?.name || "",
      action: {
        label: d.id ? "Save" : "Add",
        submit: "routine-form",
        disabled: busy || !this._routineDirty(),
      },
      dirty: () => this._routineDirty({ capture: true }),
    });
    const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    // Each step keeps a key across reorders, so the drop can glide rows to their slots (FLIP).
    for (const s of d.steps) s.key ||= `k${(this._stepKeys = (this._stepKeys || 0) + 1)}`;
    // The grip (drag to reorder, _watchStepDrag) is for the finger; the up and down buttons stay
    // for VoiceOver and keyboards, so the grip is hidden from both.
    const grip =
      d.steps.length > 1
        ? `<button type="button" class="iconbtn drag" data-nodrag aria-hidden="true" tabindex="-1"><ha-icon icon="mdi:drag-horizontal-variant"></ha-icon></button>`
        : "";
    const steps = d.steps
      .map(
        (
          s,
          i,
        ) => `<div class="steped" data-flip="step:${s.key}" data-index="${i}">${grip}<span class="num">${i + 1}</span><div class="main"><input name="s-name-${i}" maxlength="160" placeholder="Step" value="${esc(s.name)}" aria-label="Step ${i + 1}"><input name="s-min-${i}" maxlength="160" placeholder="Short version (optional)" value="${esc(s.minimum_name)}" aria-label="Step ${i + 1} short version">${s.linked ? `<div class="sub">Linked to a habit; checking it off checks the habit too.</div>` : ""}${s.byName ? `<div class="sub" style="color:var(--sol-warn)">The alarm and the blue button check this step off by name. Renaming it stops that until sol_wake.yaml is updated.</div>` : ""}</div>
        <div class="stepbtns"><button type="button" class="iconbtn" data-act="step-edit" data-op="up" data-index="${i}" aria-label="Move step ${i + 1} up" ${i ? "" : "disabled"}><ha-icon icon="mdi:chevron-up"></ha-icon></button><button type="button" class="iconbtn" data-act="step-edit" data-op="down" data-index="${i}" aria-label="Move step ${i + 1} down" ${i < d.steps.length - 1 ? "" : "disabled"}><ha-icon icon="mdi:chevron-down"></ha-icon></button><button type="button" class="iconbtn" data-act="step-edit" data-op="remove" data-index="${i}" aria-label="Remove step ${i + 1}" ${d.steps.length > 1 ? "" : "disabled"}><ha-icon icon="mdi:close"></ha-icon></button></div></div>`,
      )
      .join("");
    return `${paged ? "" : `<h3 id="sheet-title">${d.id ? "Edit routine" : "New routine"}</h3>`}
      <form data-form="routine" id="routine-form"><div class="card list">
        <label class="field"><span>Name</span><input name="r-name" required maxlength="160" value="${esc(d.name)}"></label>
        ${d.original?.name && d.original.name === this._config.wake?.dismiss_routine ? `<div class="field"><span class="sub" style="color:var(--sol-warn)">The alarm finds this routine by name. Renaming it stops the automatic check-off.</span></div>` : ""}
        <div class="field daypick"><span class="sub" style="width:100%">Days (leave all unticked for every day)</span>${names.map((n, i) => `<label><input type="checkbox" name="r-day-${i}" ${d.days.includes(i) ? "checked" : ""}>${n}</label>`).join("")}</div>
        <label class="field" style="align-items:flex-start"><span>Note</span><textarea name="r-desc" rows="2" maxlength="2000">${esc(d.description)}</textarea></label>
      </div>
      <div class="eyebrow" style="margin:14px 4px 8px">Steps, in order</div>
      <div class="card list">${steps}</div>
      ${
        paged
          ? `<button class="btn stepadd" type="button" data-act="step-edit" data-op="add" ${d.steps.length >= 30 ? "disabled" : ""}><ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>Add a step</button>`
          : `<div class="actions"><button class="btn" type="button" data-act="step-edit" data-op="add" ${d.steps.length >= 30 ? "disabled" : ""}>Add a step</button>
      <button class="btn primary" type="submit">${d.id ? "Save" : "Add routine"}</button><button class="btn" type="button" data-act="routines">Cancel</button></div>`
      }</form>`;
  }

  async _saveRoutine() {
    this._captureRoutineDraft();
    const d = this._routineDraft;
    if (!d) return;
    // What this save may touch afterwards is fixed now. A slow save of routine A
    // never clears routine B's draft or moves the page off B's editor.
    const sheet = this._sheet;
    const seq = sheet?.seq;
    const name = d.name.trim();
    if (!name) return this._showToast("Give the routine a name.");
    const steps = d.steps
      .map((s) => ({
        ...(s.id ? { id: s.id } : {}),
        name: s.name.trim(),
        minimum_name: s.minimum_name.trim() || null,
      }))
      .filter((s) => s.name);
    if (!steps.length) return this._showToast("Add at least one step.");
    const key = `routine-edit:${d.id || "new"}`;
    let ok;
    if (!d.id) {
      ok = await this._run(
        key,
        {
          type: "sol_habits/routine_create",
          routine: {
            name,
            description: d.description.trim() || null,
            days_of_week: d.days,
            timezone: this._timeZone(),
            steps,
          },
        },
        "Routine added",
        { grades: false, failText: "Couldn't add the routine." },
      );
    } else {
      const o = d.original || {};
      const changes = {};
      if (name !== o.name) changes.name = name;
      if ((d.description.trim() || null) !== (o.description || null))
        changes.description = d.description.trim() || null;
      if (JSON.stringify(d.days) !== JSON.stringify(o.days_of_week || [])) changes.days_of_week = d.days;
      const before = JSON.stringify(
        (o.steps || []).map((s) => ({ id: s.id, name: s.name, minimum_name: s.minimum_name || null })),
      );
      const stepsChanged =
        before !==
        JSON.stringify(steps.map((s) => ({ id: s.id, name: s.name, minimum_name: s.minimum_name })));
      ok = true;
      if (Object.keys(changes).length)
        ok = await this._run(
          key,
          { type: "sol_habits/routine_update", routine_id: d.id, changes },
          stepsChanged ? null : "Routine saved",
          { grades: false, failText: "Couldn't save the routine." },
        );
      if (ok && stepsChanged)
        ok = await this._run(
          key,
          { type: "sol_habits/routine_steps", routine_id: d.id, steps },
          "Routine saved",
          { grades: false, failText: "Couldn't save the steps." },
        );
    }
    if (ok) {
      if (this._routineDraft === d) this._routineDraft = null;
      const here = this._sheet && this._sheet === sheet && sheet.seq === seq && sheet.kind === "routine-edit";
      if (here && sheet.stack === "routines") {
        if (sheet.trail.length) this._routinePageBack(sheet);
        else this._closeSheet();
      } else if (here) this._openSheet({ kind: "routines" });
      // The list shows "Loading" only if it is on screen without its items; otherwise it keeps
      // its rows until the fresh list lands.
      if (!this._routineList?.items) this._routineList = { loading: true };
      this._queueRender(true);
      await this._loadRoutines();
    }
  }

  // The wake light's sliders (sunrise, snooze...): each saves as it is let go (_onInput, change).
  _wakeLightRows() {
    return (this._config.wake?.settings || [])
      .map((c) => {
        const st = this._hass.states[c.entity];
        if (!st) return "";
        const a = st.attributes;
        const unit = a.unit_of_measurement || "";
        const value = num(st.state);
        return `<label class="field slider"><span><span>${esc(c.name)}</span><b data-value-for="${esc(c.entity)}">${value ?? "–"} ${esc(unit)}</b></span>
          <input type="range" name="setting:${esc(c.entity)}" min="${num(a.min) ?? 0}" max="${num(a.max) ?? 100}" step="${num(a.step) ?? 1}" value="${value ?? 0}" data-unit="${esc(unit)}" aria-label="${esc(c.name)}">
          ${c.note ? `<span class="sub">${esc(c.note)}</span>` : ""}</label>`;
      })
      .join("");
  }

  // Kept for any link that still opens it; the Wake page shows the same sliders in a section.
  _renderWakeSettingsSheet() {
    const rows = this._wakeLightRows();
    return `<h3 id="sheet-title">Wake light settings</h3><p>Changes save as you let go and stay after restarts.</p>
      ${rows ? `<div class="card list">${rows}</div>` : `<div class="card empty">These settings aren't available in Home Assistant.</div>`}
      <div class="actions"><button class="btn" data-act="close">Done</button></div>`;
  }

  // The one-morning alarm sheet's Set: the
  // time it already rings at sends nothing (a usual day would become an override that a later
  // change of the usual times no longer moves); an override set back to the usual time for that
  // weekday clears the override, as "Use usual time" does; any other time is set as before.
  _submitWake(form) {
    const value = form.querySelector('[name="wake-time"]')?.value;
    const date = form.dataset.date;
    if (!value || !date) return;
    const e = this._sheet?.kind === "wake" ? this._sheet.entry : null;
    const now = e?.wake_date === date && e.wake_time ? e.wake_time.slice(0, 5) : null;
    if (now === value) {
      this._finishSheet();
      return this._showToast(`The alarm stays at ${solAppLogic.formatClock(value)}`);
    }
    const weekday = (new Date(`${date}T12:00:00`).getDay() + 6) % 7;
    const usual =
      (this._data?.wake_schedule?.days || []).find((x) => x.weekday === weekday)?.wake_time?.slice(0, 5) ||
      null;
    if (e?.source === "override" && usual && usual === value) {
      this._finishSheet();
      return this._run(
        `wake:${date}`,
        { type: "sol_habits/wake_override", wake_date: date, clear: true },
        "Back to your usual time",
        { needsFresh: false, grades: false, failText: "Couldn't change the alarm." },
      );
    }
    return this._setWake(date, value);
  }

  async _saveSetting(entityId, value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return;
    try {
      await this._service("input_number", "set_value", { entity_id: entityId, value: n });
      const conf = (this._config.wake?.settings || []).find((c) => c.entity === entityId);
      this._showToast(`${conf?.name || "Setting"} saved`);
    } catch (error) {
      this._showToast(this._errorMessage(error));
    }
  }

  // Plan's sub-pages: Routines, Habits and Tasks each hold what their section of the old
  // single Plan page held. The dashboard, the Gym page and the routing between the pages are in
  // panel/plan.js (_renderPlan); the wake page is _renderWake below.
  _renderPlanRoutines(src, counts, waiting) {
    let html = this._planPastPill();
    html += this._planRoutines(src, counts, waiting);
    return html + this._planManage(["routines", "wake"]);
  }

  _renderPlanHabits(src, counts, waiting) {
    let html = this._planPastPill();
    html += this._planHabits(src, counts, waiting);
    return html + this._planManage(["habits", "rest"]);
  }

  // Fixing a past day: a pill under the title on Routines and Habits (both show that day).
  _planPastPill() {
    if (!this._viewDay) return "";
    const label = new Date(`${this._viewDay}T12:00:00`).toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    return `${this._sec("plan-past")}<div class="planpast" role="status"><ha-icon icon="mdi:history" aria-hidden="true"></ha-icon><span>Fixing <b>${esc(label)}</b></span><button class="link-inline" data-act="day-today">Back to today</button></div>`;
  }

  // The header: the page's name ("Plan" on the dashboard) with the small mascot beside it, the
  // date at the right, then the bell and refresh buttons. _topbar's parts are laid out in one row
  // by .plan-head (styles-plan.js).
  _planTitle(date, short = "", title = "Plan") {
    const bar = this._topbar(date, title);
    const top = bar.slice(0, bar.indexOf('<div class="eyebrow">')).trim();
    const stale = bar.slice(bar.indexOf("</h1>") + 5);
    return `<div class="plan-head"><h1>${esc(title)}</h1>${solMascot(this.hasAttribute("dark"), "small")}${this._headDate(date, short)}${top}</div>${stale}`;
  }

  // Day picker for fixing a past day, in the Routines and Habits headers; today is the newest.
  _dayNav() {
    const current = this._data?.habit_day?.current_day || solAppLogic.localIso();
    const day = this._viewDay || current;
    const label = day === current ? "Today" : solAppLogic.relativeDay(day, current);
    return `<div class="daynav well" role="group" aria-label="Day shown"><button class="iconbtn" data-act="day-nav" data-dir="-1" aria-label="Previous day"><ha-icon icon="mdi:chevron-left"></ha-icon></button><span>${esc(label)}</span><button class="iconbtn" data-act="day-nav" data-dir="1" aria-label="Next day" ${this._viewDay ? "" : "disabled"}><ha-icon icon="mdi:chevron-right"></ha-icon></button></div>`;
  }

  // A finished routine is one line; tapping it shows its steps again (until the app reloads).
  _planRoutineFold(routineId) {
    this._routinesOpen ||= new Set();
    const sel = `[data-act="routine-fold"][data-routine="${CSS.escape(routineId)}"]`;
    const sec = this.shadowRoot.querySelector(sel)?.closest("[data-sec]")?.dataset.sec;
    const set = () =>
      this._routinesOpen.has(routineId)
        ? this._routinesOpen.delete(routineId)
        : this._routinesOpen.add(routineId);
    if (sec) this._planResize(sec, set, sel);
    else {
      set();
      this._queueRender(true);
    }
  }

  // A finished part of the day (Morning...) folds to one line until tapped.
  _planPartToggle(part) {
    this._openParts ||= new Set();
    const set = () => (this._openParts.has(part) ? this._openParts.delete(part) : this._openParts.add(part));
    this._planResize(
      `plan-part-${String(part).toLowerCase()}`,
      set,
      `[data-act="part-toggle"][data-part="${CSS.escape(part)}"]`,
    );
  }

  // ---- Folding with motion ----
  // State always changes first, so a refresh that lands mid-animation simply draws the new state;
  // the animations run on whatever elements are live and clean up after themselves (no inline
  // styles are left behind). Focus returns to the control that was tapped, so VoiceOver stays put.

  // One section whose height changes in place (a routine, a part of the day, a task group): draw
  // the new state, then animate the section from its old height to its new one.
  _planResize(secName, set, sel) {
    const root = this.shadowRoot;
    const had = Boolean(root.activeElement?.matches?.(sel));
    const sec = root.querySelector(`#content > [data-sec="${secName}"]`);
    const before = sec?.getBoundingClientRect().height;
    const chev = this._planChevAngle(sel);
    set();
    // Held by a live gesture (index.js _render): it draws when that ends, without the tween.
    if (!this._renderNoFlip()) return;
    this._planAfterFold(sel, had, chev);
    const now = root.querySelector(`#content > [data-sec="${secName}"]`);
    if (!now || before == null || this._planStill()) return;
    const after = now.getBoundingClientRect().height;
    if (Math.abs(after - before) < 1) return;
    this._planAnimate(now, [{ height: `${before}px` }, { height: `${after}px` }], {
      duration: after > before ? 260 : 200,
      easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
    });
  }

  // Height animations clip their content with a class, removed when they end or are cancelled.
  _planAnimate(el, frames, opts) {
    if (!el?.animate) return null;
    el.classList.add("planfolding");
    const a = el.animate(frames, opts);
    const done = () => el.classList.remove("planfolding");
    a.onfinish = () => {
      done();
      if (opts.fill === "forwards") a.cancel();
    };
    a.oncancel = done;
    // Finish events wait for a frame, which a hidden page never draws; don't leave the clip on.
    setTimeout(done, opts.duration + 100);
    return a;
  }

  _planChevAngle(sel) {
    const btn = this.shadowRoot.querySelector(sel);
    return btn ? (btn.getAttribute("aria-expanded") === "true" ? 180 : 0) : null;
  }

  // After a fold redraw: the chevron turns from where it was, and focus goes back to the toggle.
  _planAfterFold(sel, had, from) {
    const btn = this.shadowRoot.querySelector(sel);
    if (!btn) return;
    if (had) btn.focus({ preventScroll: true });
    const to = btn.getAttribute("aria-expanded") === "true" ? 180 : 0;
    const chev = btn.querySelector(".chev");
    if (chev?.animate && from != null && from !== to && !this._planStill()) {
      chev.animate([{ transform: `rotate(${from}deg)` }, { transform: `rotate(${to}deg)` }], {
        duration: 220,
        easing: "ease-out",
      });
    }
  }

  // A sub-page's header strip in its sticker colour: a slim strip with the count in words ("2 of
  // 4 done") and the day stepper at the right on Routines and Habits. The page's name is the big
  // title above it only, so VoiceOver reads it once. One section per page, so nothing
  // folds here.
  // The page's one action (New on Routines and Habits, Add on Tasks) is the
  // shell's header action (plan.js _planPageHead), the same place as on every tab page.
  _planHead(id, count, extra = "") {
    const colour = PLAN_PAGES.find((p) => p.id === id)?.colour || "sun";
    return `${this._sec(`plan-${id}`)}<div class="planhead strip slim c-${colour}"><p class="plancount">${esc(count)}</p>${extra}</div>`;
  }

  _planRoutines(src, counts, waiting) {
    const c = counts.routines;
    const html = this._planHead(
      "routines",
      !waiting && c.total ? `${c.done} of ${c.total} done` : "",
      this._dayNav(),
    );
    if (waiting) return html + this._sec("plan-routines-body") + this._pastPlaceholder();
    const routines = src?.routines || [];
    if (!routines.length) {
      return (
        html +
        `${this._sec("plan-routines-body")}<p class="planempty">No routines ${this._viewDay ? "that day" : "today"}. <button class="link-inline" data-act="routine-edit">Set one up</button></p>`
      );
    }
    // Nothing moves under a finger: a routine folds to one line only if it was already
    // done when the page opened, and a step ticked during the visit keeps its height (_planVisit).
    const keep = this._planVisit("routines", (v) => {
      v.folded = new Set(routines.filter((r) => r.status === "completed").map((r) => r.routine_id));
      v.h = new Map();
    });
    for (const el of (!keep.fresh &&
      this.shadowRoot?.querySelectorAll('#content [data-sec^="plan-routine-"] .card.routine')) ||
      []) {
      const id = el.querySelector("[data-routine]")?.dataset.routine;
      const foot = el.querySelector(".rfoot");
      if (id && foot) keep.h.set(`foot:${id}`, foot.getBoundingClientRect().height);
      const head = el.querySelector(".rhead");
      if (id && head)
        keep.h.set(
          `head:${id}`,
          Math.max(keep.h.get(`head:${id}`) || 0, head.getBoundingClientRect().height),
        );
      for (const s of el.querySelectorAll('.steprow:has(> [data-act="routine-step"][data-done="0"])'))
        keep.h.set(s.querySelector("[data-step]").dataset.step, s.getBoundingClientRect().height);
    }
    return (
      html +
      routines
        .map((r, i) => {
          const sec = this._sec(`plan-routine-${i}`);
          const done = r.status === "completed";
          const folds = done && keep.folded.has(r.routine_id);
          if (folds && !this._routinesOpen?.has(r.routine_id)) {
            return `${sec}<div class="card list plangap"><button class="row" data-act="routine-fold" data-routine="${esc(r.routine_id)}" aria-expanded="false"><span class="check on" aria-hidden="true"><ha-icon icon="mdi:check"></ha-icon></span><div class="main"><div class="title">${esc(r.name)}</div><div class="sub">Done · ${r.completed_steps} of ${r.total_steps} steps</div></div><ha-icon class="trail chev" icon="mdi:chevron-down" aria-hidden="true"></ha-icon></button></div>`;
          }
          const name = folds
            ? `<button class="parthead" data-act="routine-fold" data-routine="${esc(r.routine_id)}" aria-expanded="true">${esc(r.name)}<ha-icon class="chev" icon="mdi:chevron-down" aria-hidden="true"></ha-icon></button>`
            : esc(r.name);
          return `${sec}${this._routineCard(r, name, { minH: (k) => keep.h.get(k) || 0 })}`;
        })
        .join("")
    );
  }

  _planHabits(src, counts, waiting) {
    const c = counts.habits;
    const count = waiting
      ? ""
      : c.rest
        ? "rest day"
        : c.total
          ? c.left
            ? `${c.left} left`
            : "all done"
          : "";
    let html = this._planHead("habits", count, this._dayNav());
    if (waiting) return html + this._sec("plan-habits-body") + this._pastPlaceholder();
    const groups = new Map();
    for (const item of src?.today || []) {
      if (!item.occurrence) continue;
      const key = solAppLogic.dayPart(item.habit.preferred_time);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    if (!groups.size) {
      return (
        html +
        `${this._sec("plan-habits-body")}<p class="planempty">No habits ${this._viewDay ? "that day" : "today"}. <button class="link-inline" data-act="habit-edit">Add a habit</button></p>`
      );
    }
    // Today's open habits get Today's quiet clock cue (overdue, now); a past or rest day doesn't.
    const timing = !this._viewDay && !c.rest;
    // Morning, Afternoon, Evening, then Anytime; a finished part folds to one line until tapped.
    const order = ["Morning", "Afternoon", "Evening", "Anytime"];
    // From 20:00 to 4 AM (Today's per-visit _todayLate) each part lists its open habits first.
    // Nothing moves under a finger: the order and which parts are folded are
    // decided once per visit (_habitVisit) and kept until the next one, so a ticked row shows
    // done where it is and the 60 s refresh never reorders.
    const late =
      typeof this._todayLate === "function"
        ? Boolean(this._todayLate())
        : ((h) => h >= 20 || h < 4)(new Date().getHours());
    const held = new Set(
      (src?.today || [])
        .filter((i) => i.occurrence && this._isCompleting(`habit:${i.occurrence.id}`))
        .map((i) => i.occurrence.id),
    );
    const visit = this._habitVisit(src, groups, { late, held });
    for (const part of order.filter((p) => groups.has(p))) {
      const items = visit.sort(solAppLogic.planHabitOrder(groups.get(part), { late, held }));
      const done = items.filter((i) => DONE_STATUSES.has(i.occurrence.status)).length;
      const folded = visit.folded.has(part) && done === items.length && !this._openParts?.has(part);
      // Open: a small caps label; folded (all done): a row with a filled check and "3 of 3 done".
      const tally = folded
        ? `<span class="count">${done} of ${items.length} done</span>`
        : `<span class="count">${done}/${items.length}</span>`;
      html += `${this._sec(`plan-part-${part.toLowerCase()}`)}<h3 class="plansub partlabel${folded ? " folded" : ""}"><button class="parthead" data-act="part-toggle" data-part="${part}" aria-expanded="${!folded}">${folded ? `<span class="check on" aria-hidden="true"><ha-icon icon="mdi:check"></ha-icon></span>` : ""}<span class="pn">${part}</span>${tally}<ha-icon class="chev" icon="mdi:chevron-down" aria-hidden="true"></ha-icon></button></h3>${folded ? "" : `<div class="card list">${items.map((i) => this._habitRow(i, { timing, min: true, minH: visit.minH(i) })).join("")}</div>`}`;
    }
    // Every habit of the day done (a real completion, not a rest day): the done sticker.
    if (!c.rest && c.total && !c.left)
      html += `${this._sec("plan-habits-done")}${this._doneSticker("All habits done. Nice.")}`;
    return html;
  }

  // Plan → Habits' order for this visit. A visit is what Today's _todayLate freezes: its
  // frozen object is replaced on a new visit (_lateReset from a tab or Plan page change and the
  // app back to the front, a pull to refresh, a new habit day), so a new object here means a new
  // visit; so does another day shown. Within a visit each row keeps the rank it had when the page
  // opened (a habit that appears meanwhile goes last in its part), and a part folds only if it
  // was already all done when the page opened. A done row is shorter than an open one (no Min,
  // no cue sticker), so a row ticked during the visit keeps the height it had while open
  // (`minH`, measured from the rows on screen at each render), and the rows below stay put.
  _habitVisit(src, groups, opts) {
    const token = this._lateFrozen || `${this._tab}:${this._planView || ""}`;
    const day = src?.habit_day?.day || this._viewDay || "";
    let v = this._habitOrder;
    if (!v || v.token !== token || v.day !== day) {
      v = this._habitOrder = {
        token,
        day,
        rank: new Map(),
        folded: new Set(),
        open: new Set(),
        h: new Map(),
      };
      for (const [part, list] of groups) {
        const items = solAppLogic.planHabitOrder(list, opts);
        items.forEach((i, n) => v.rank.set(i.occurrence.id, n));
        for (const i of items) if (!CLOSED_STATUSES.has(i.occurrence.status)) v.open.add(i.occurrence.id);
        if (items.every((i) => DONE_STATUSES.has(i.occurrence.status))) v.folded.add(part);
      }
    }
    for (const el of this.shadowRoot?.querySelectorAll(
      '#content [data-sec^="plan-part-"] [data-flip^="habit:"]',
    ) || []) {
      const h =
        el.querySelector('.hit[data-act="habit-done"]') &&
        !el.querySelector(".row.completing, .row.busy") &&
        el.getBoundingClientRect().height;
      if (h) v.h.set(el.dataset.flip.slice(6), h);
    }
    const rank = (i) => v.rank.get(i.occurrence.id) ?? Infinity;
    return {
      folded: v.folded,
      sort: (items) => [...items].sort((a, b) => rank(a) - rank(b)),
      minH: (i) =>
        v.open.has(i.occurrence.id) && CLOSED_STATUSES.has(i.occurrence.status)
          ? v.h.get(String(i.occurrence.id)) || 0
          : 0,
    };
  }

  // A small memo kept for one visit of a Plan page (the same visit as _habitVisit: Today's frozen
  // _todayLate object, replaced by _lateReset on a new visit, or another day shown). `init` fills
  // a new one; `fresh` is true on the visit's first draw, when the screen still shows the last
  // visit, so nothing should be measured from it.
  _planVisit(name, init) {
    if (typeof this._todayLate === "function") this._todayLate();
    const token = this._lateFrozen || `${this._tab}:${this._planView || ""}`;
    const day = this._habitSource?.()?.habit_day?.day || this._viewDay || "";
    const memo = (this._planVisits ||= {});
    let v = memo[name];
    if (!v || v.token !== token || v.day !== day) {
      v = memo[name] = { token, day, fresh: true };
      init(v);
    } else v.fresh = false;
    return v;
  }

  // One row of a Plan link list (Manage, the dashboard's extras).
  _planLinkRow(attrs, icon, title, sub, trail = true) {
    return `<button class="row" ${attrs}><ha-icon icon="${icon}" aria-hidden="true"></ha-icon><div class="main"><div class="title">${title}</div><div class="sub">${sub}</div></div>${trail ? `<ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>` : ""}</button>`;
  }

  // The Manage group at the bottom of a sub-page: the rows that belong to it ("habits" Your
  // habits, "routines" Your routines, "wake" Wake schedule, "rest" the rest-day row).
  _planManage(which) {
    const row = (...a) => this._planLinkRow(...a);
    const rows = {
      habits: () =>
        row('data-act="habit-library"', "mdi:pencil", "Your habits", "Add, edit, pause or delete"),
      routines: () =>
        row('data-act="routines"', "mdi:playlist-edit", "Your routines", "Add, edit, pause or reorder steps"),
      wake: () =>
        row(
          'data-act="plan-sub" data-plan="wake"',
          "mdi:alarm",
          "Wake schedule",
          "Next mornings, usual times, wake light",
        ),
      rest: () => this._planRestRow(),
    };
    return `${this._sec("plan-manage")}<h2>Manage</h2><div class="card list">${which.map((k) => rows[k]()).join("")}</div>`;
  }

  // Take the shown day off, or make a rest day a normal day again.
  _planRestRow() {
    const current = this._data?.habit_day?.current_day || solAppLogic.localIso();
    const day = this._viewDay || current;
    const rest = this._isRest(day);
    const rel = solAppLogic.relativeDay(day, current);
    const dayName = day === current ? "today" : rel === "Yesterday" ? "yesterday" : rel;
    return this._planLinkRow(
      `data-act="${rest ? "rest-off" : "rest-ask"}" data-day="${esc(day)}"`,
      "mdi:sleep",
      rest ? `${esc(dayName[0].toUpperCase() + dayName.slice(1))} is a rest day` : `Take ${esc(dayName)} off`,
      rest ? "Tap to make it a normal day again" : "Habits skipped, streaks kept, no grade",
      !rest,
    );
  }

  _planStill() {
    return Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  }

  // The Wake page: the next seven mornings, then Settings: the usual wake
  // times (a row to their page) and the wake light's sliders in a section of their own (they were
  // a sheet), so nothing here is two stacked buttons.
  _renderWake() {
    const wake = this._data?.wake;
    if (!wake)
      return `<p class="planempty">No wake schedule yet. <button class="link-inline" data-act="wake-week">Set usual wake times</button></p>`;
    const today = solAppLogic.localIso();
    const rows = (wake.upcoming || [])
      .map((w) => {
        const busy = this._busy.has(`wake:${w.wake_date}`);
        const label = solAppLogic.relativeDay(w.wake_date, today);
        return `<button class="row ${busy ? "busy" : ""}" data-act="wake-sheet" data-date="${esc(w.wake_date)}">
          <ha-icon icon="${w.wake_time ? "mdi:alarm" : "mdi:alarm-off"}" style="color:${w.source === "override" ? "var(--sol-accent)" : "var(--sol-muted)"}"></ha-icon>
          <div class="main"><div class="title">${esc(label)}</div><div class="sub">${w.source === "override" ? "Changed for this day" : "Usual schedule"}</div></div>
          <div class="trail" style="font-size:17px;color:var(--sol-text)">${w.wake_time ? esc(solAppLogic.formatClock(w.wake_time)) : "Off"}</div>
        </button>`;
      })
      .join("");
    const light = this._config.wake?.settings?.length ? this._wakeLightRows() : null;
    return `<h3 class="plansub">Next 7 days</h3><div class="card list">${rows}</div>
      <p class="hint">Tap a day to change just that morning.</p>
      <h3 class="plansub">Settings</h3><div class="card list">${this._planLinkRow('data-act="wake-week"', "mdi:calendar-clock", "Usual wake times", esc(this._wakeWeekLine()))}</div>
      ${light === null ? "" : `${this._sec("plan-wake-light")}<h3 class="plansub" id="wake-light">Wake light</h3>${light ? `<div class="card list wakelight">${light}</div><p class="hint">Changes save as you let go and stay after restarts.</p>` : `<div class="card empty">These settings aren't available in Home Assistant.</div>`}`}`;
  }

  // "7:00 AM on 5 days · 2 off" for the Usual wake times row.
  _wakeWeekLine() {
    const days = this._data?.wake_schedule?.days || [];
    if (!days.length) return "Set the time for each day of the week";
    const on = days.filter((d) => d.wake_time);
    const count = new Map();
    for (const d of on) count.set(d.wake_time.slice(0, 5), (count.get(d.wake_time.slice(0, 5)) || 0) + 1);
    const [top, n] = [...count.entries()].sort((a, b) => b[1] - a[1])[0] || [];
    const off = 7 - on.length;
    if (!top) return "No alarm on any day";
    const rest = on.length - n;
    return [
      `${solAppLogic.formatClock(top)} ${n === 7 ? "every day" : `on ${n} day${n === 1 ? "" : "s"}`}`,
      rest ? `${rest} other${rest === 1 ? "" : "s"}` : "",
      off ? `${off} off` : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }
}
