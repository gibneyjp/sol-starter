// Bottom sheet contents by kind.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { CLOSED_STATUSES, DOMAIN_ICONS, DOMAIN_ICON_DEFAULT, esc, num } from "../constants.js";
import { solAppLogic } from "../logic.js";

export class SheetsMethods {
  // Needs attention: critical problems first as one tomato sticker card, then each source
  // (Not responding, Updates available) as rows with a round domain icon, a readable name
  // (logic.js entityName, since unavailable entities often have no friendly name), and a line
  // with the source and since when. Every row opens Home Assistant's details (data-act="more").
  _renderAttentionSheet() {
    const a = this._attention();
    const when = (iso) => {
      const t = iso ? new Date(iso) : null;
      if (!t || Number.isNaN(t.getTime())) return "";
      const today = solAppLogic.localIso();
      return solAppLogic.localIso(t) === today
        ? t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
        : t.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    };
    const lead = (id, cls = "") =>
      `<span class="lead${cls}" aria-hidden="true"><ha-icon icon="${DOMAIN_ICONS[String(id).split(".")[0]] || DOMAIN_ICON_DEFAULT}"></ha-icon></span>`;
    const meta = (list) => {
      const parts = list.filter(Boolean);
      if (!parts.length) return "";
      parts[0] = parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
      return `<div class="sub metaline"><span class="meta">${parts.map((p) => `<span class="mp">${esc(p)}</span>`).join("")}</span></div>`;
    };
    // A page: the shell draws the title; the count is the header's muted line.
    const said = a.count ? `${a.count} item${a.count === 1 ? "" : "s"}. Tap one for its details.` : "";
    const paged = this._pageHasHead();
    if (paged) this._sheet.page.sub = said;
    let body = paged ? "" : `<h3 id="sheet-title">Needs attention</h3>${said ? `<p>${said}</p>` : ""}`;
    if (!a.count && !a.critical.length)
      body += `<div class="card empty pgstate"><ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon><b>All clear</b><span>Nothing needs attention right now.</span></div>`;
    const crit = (this._config.critical || []).filter((c) => this._hass?.states[c.entity]?.state === c.bad);
    if (crit.length) {
      body += `<div class="card sticker c-tomato list attn-crit">${crit
        .map((c) => {
          const since = when(this._hass.states[c.entity]?.last_changed);
          return `<button class="row" data-act="more" data-entity="${esc(c.entity)}"><span class="lead" aria-hidden="true"><ha-icon icon="mdi:alert-circle"></ha-icon></span><div class="main"><div class="title">${esc(c.label)}</div>${meta([since ? `since ${since}` : ""])}</div><ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
        })
        .join("")}</div>`;
    }
    for (const src of this._config.attention_sources || []) {
      const ids = this._attentionItems(src);
      if (!ids.length) continue;
      body += `<div class="eyebrow attn-src">${esc(src.label)} · ${ids.length}</div><div class="card list attn-list">${ids
        .map((id) => {
          const st = this._hass.states[id];
          const friendly = st?.attributes?.friendly_name;
          const name = solAppLogic.entityName(id, friendly);
          const since = when(st?.last_changed);
          const down =
            st?.state === "unavailable" || st?.state === "unknown" || /not responding/i.test(src.label || "");
          return `<button class="row" data-act="more" data-entity="${esc(id)}">${lead(id, down ? " off" : "")}<div class="main"><div class="title">${esc(name)}</div>${meta([down ? "Not responding" : st?.state === "on" && id.startsWith("update.") ? "Update available" : "", since ? `since ${since}` : "", friendly ? id : ""])}</div><ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
        })
        .join("")}</div>`;
    }
    return body;
  }

  // "Done earlier…": when it was really done, in the habit day the sheet was opened on (fixed in
  // `s.day`). Laid out like the alarm sheet. A time before 4 AM is after midnight, in the same
  // habit day (logic.js backdateTime); a time that hasn't come yet is refused on Mark done.
  _renderHabitEarlierSheet(s) {
    const item = (this._habitSource()?.today || []).find((x) => x.habit.id === s.habitId);
    const o = item?.occurrence;
    if (!item || !o || o.id !== s.occurrenceId)
      return `<h3 id="sheet-title">Habit not found</h3><p>It may have changed. Close and try again.</p><div class="actions"><button class="btn" data-act="close">Close</button></div>`;
    const lead = s.pastDay
      ? "Any time that day, from 4 AM until 4 AM the next morning."
      : "Any time since 4 AM today.";
    return `<h3 id="sheet-title">When did you do ${esc(solAppLogic.shortName(item.habit.name))}?</h3><p>${lead}</p>
      <form data-form="habit-earlier"><div class="card"><label class="field"><span>Done at</span><input type="time" name="earlier-time" value="${esc(s.clock)}" required></label></div>
      <div class="actions"><button class="btn primary" type="submit">Mark done</button><button class="btn" type="button" data-act="close">Cancel</button></div></form>`;
  }

  _renderSheet() {
    const s = this._sheet;
    {
      let body = "";
      if (s.kind === "confirm") {
        body = `<h3 id="sheet-title">${esc(s.title)}</h3><p>${esc(s.body)}</p><div class="actions"><button class="btn primary" data-act="confirm-yes">${esc(s.confirm)}</button><button class="btn" data-act="confirm-no">${esc(s.cancel || "Cancel")}</button></div>`;
      } else if (s.kind === "habit") {
        // Looked up fresh on every render, so the sheet never acts on a stale occurrence.
        const item = (this._habitSource()?.today || []).find((x) => x.habit.id === s.habitId);
        if (!item || !item.occurrence)
          return `<h3 id="sheet-title">Habit not found</h3><p>It may have changed. Close and try again.</p><div class="actions"><button class="btn" data-act="close">Close</button></div>`;
        const h = item.habit;
        const o = item.occurrence;
        const closed = CLOSED_STATUSES.has(o.status);
        const btn = (action, label, cls = "") =>
          `<button class="btn ${cls}" data-act="habit-action" data-action="${action}" data-habit="${esc(h.id)}" data-occ="${esc(o.id)}">${label}</button>`;
        const target =
          h.habit_type !== "boolean" && h.target_value ? `${num(h.target_value)} ${h.target_unit || ""}` : "";
        const minimum = h.minimum_value ? `${num(h.minimum_value)} ${h.minimum_unit || ""}` : "";
        body = `<h3 id="sheet-title">${esc(h.name)}</h3><p>${esc(h.description || target || "")}</p>`;
        if (o.status === "missed") body += `<p>Marked missed, but it still counts if you do it now.</p>`;
        const history = `<button class="btn" data-act="history" data-habit="${esc(h.id)}">History and streak</button>`;
        // "Done earlier…" only from a backend that takes a time (habit_day.features), decided when
        // the sheet opens so a refresh mid-visit can't add a button above the ones below.
        s.backdate ??= (this._habitSource()?.habit_day?.features || []).includes("backdate");
        const earlier = s.backdate
          ? `<button class="btn" data-act="habit-earlier" data-habit="${esc(h.id)}" data-occ="${esc(o.id)}">Done earlier…</button>`
          : "";
        // The X is the only way out (no bottom Close or Cancel), and Skip sits apart
        // at the end, after a gap and a line, never next to Done.
        body += closed
          ? `<p>Marked ${esc(o.status.replace("_", " "))}${this._habitSource()?.habit_day?.is_current === false ? " for that day" : " today"}.</p><div class="actions"><button class="btn primary" data-act="habit-undo" data-occ="${esc(o.id)}" data-name="${esc(h.name)}">Undo</button>${history}</div>`
          : `<div class="actions">${btn("complete", target ? `Done (${esc(target)})` : "Done", "primary")}${h.allow_minimum_consistency && h.minimum_value != null ? btn("minimum", minimum ? `Did the minimum (${esc(minimum)})` : "Did the minimum") : ""}${earlier}${o.status === "missed" || this._habitSource()?.habit_day?.is_current === false ? "" : btn("snooze", "Remind me in 30 minutes")}${history}</div><div class="actions apart">${btn("skip", this._habitSource()?.habit_day?.is_current === false ? "Skip that day" : "Skip today", "danger")}</div>`;
      } else if (s.kind === "habit-earlier") {
        body = this._renderHabitEarlierSheet(s);
      } else if (s.kind === "wake") {
        const e = s.entry;
        const value = e.wake_time ? e.wake_time.slice(0, 5) : "07:00";
        const label = solAppLogic.relativeDay(e.wake_date, solAppLogic.localIso());
        const lc = label.toLowerCase();
        // The morning being edited, in words: "this morning", "tomorrow", "on Tue, Dec 3".
        const morning = lc === "today" ? "this morning" : lc === "tomorrow" ? "tomorrow" : `on ${label}`;
        body = `<h3 id="sheet-title">Alarm ${esc(lc === "today" || lc === "tomorrow" ? lc : `for ${label}`)}</h3>
          <p>${e.source === "override" ? `The alarm ${esc(morning)} is changed from your usual time.` : "Following your usual schedule."}</p>
          <form data-form="wake" data-date="${esc(e.wake_date)}"><div class="card"><label class="field"><span>Alarm</span><input type="time" name="wake-time" value="${esc(value)}" required></label></div>
          <div class="actions"><button class="btn primary" type="submit">Set alarm for ${esc(lc === "today" || lc === "tomorrow" ? lc : label)}</button>${e.wake_time ? `<button class="btn" type="button" data-act="wake-off" data-date="${esc(e.wake_date)}">No alarm ${esc(morning)}</button>` : ""}${e.source === "override" ? `<button class="btn" type="button" data-act="wake-clear" data-date="${esc(e.wake_date)}">Use usual time</button>` : ""}<button class="btn" type="button" data-act="close">Cancel</button></div></form>`;
      } else if (s.kind === "attention") {
        body = this._renderAttentionSheet();
      } else if (s.kind === "review") {
        body = this._renderReviewSheet();
      } else if (s.kind === "player") {
        body = this._renderPlayerSheet();
      } else if (s.kind === "wake-settings") {
        body = this._renderWakeSettingsSheet();
      } else if (s.kind === "calendar-week") {
        body = this._renderCalendarWeekSheet();
      } else if (s.kind === "event") {
        body = this._renderEventSheet(s.key);
      } else if (s.kind === "event-new") {
        body = this._renderEventForm();
      } else if (s.kind === "history") {
        body = this._renderHistorySheet(s.habitId);
      } else if (s.kind === "routines") {
        body = this._renderRoutinesSheet();
      } else if (s.kind === "routine-edit") {
        body = this._renderRoutineForm();
      } else if (s.kind === "wake-week") {
        body = this._renderWakeWeekSheet();
      } else if (s.kind === "inbox" || s.kind === "capture") {
        // One place for voice notes and typed messages: the Sol chat (panel/voice.js). "inbox"
        // opens it at the first item needing a decision, "capture" (the + button) at the newest.
        body = this._renderChatSheet();
      } else if (s.kind === "task-new") {
        // A wide labelled Add (the composer's own round button is hidden in the
        // sheet) and Cancel the lesser one beside it; the Add keeps data-task-go (_syncComposer).
        body = `<h3 id="sheet-title">New task</h3>${this._taskComposer(true)}<div class="actions taskacts"><button class="btn primary" type="submit" form="task-new-form" data-task-go ${this._busy.has("task-add") || !this._taskDraft.trim() ? "disabled" : ""}>Add</button><button class="btn" data-act="close" data-task-close>${this._taskAdded ? "Done" : "Cancel"}</button></div>`;
      } else if (s.kind === "library") {
        body = this._renderLibrarySheet();
      } else if (s.kind === "habit-edit") {
        body = this._renderHabitForm(s.habitId);
      } else if (s.kind === "task") {
        body = this._renderTaskSheet(s.taskId);
      } else if (s.kind === "focus") {
        body = this._renderFocusSheet();
      } else if (s.kind === "month-report") {
        body = this._renderMonthReport();
      } else if (s.kind === "meals") {
        body = this._renderMealsSheet();
      } else if (s.kind === "activity") {
        body = this._renderActivity();
      } else if (s.kind === "week-reset") {
        body = this._renderWeekResetSheet();
      } else if (s.kind === "week-review") {
        // Week in review: a page walking the week one area at a time (panel/week-review.js).
        body = this._renderWeekReview();
      } else if (s.kind === "shutdown") {
        body = this._renderShutdown();
      } else if (s.kind === "grade") {
        body = this._gradeView(s);
      } else if (s.kind === "life-hab") {
        // Habits, 8 weeks (panel/life.js).
        body = this._renderLifeHabits();
      } else if (s.kind === "life-dw") {
        // Deep work trends: the 8-week page (panel/life.js).
        body = this._renderLifeDeep();
      } else if (s.kind === "year-grades") {
        // Year in grades: the year page (panel/year-grades.js).
        body = this._renderYearGrades();
      } else if (s.kind === "travel") {
        // Travel mode's switch and the habits it keeps (panel/travel.js).
        body = this._renderTravel(s);
      } else if (s.kind.startsWith("dw-")) {
        // Deep work: start, reflect, a day's sessions, log or edit one (panel/deep-work.js).
        body = this._renderDwSheet();
      } else if (s.kind.startsWith("gym-")) {
        // Gym: workout, finish or past workout, Edit days, reports (panel/gym*.js).
        body = this._renderGymSheet();
      } else if (s.kind === "find") {
        body = this._renderFind(s);
      } else if (s.kind === "remote") {
        body = `<h3 id="sheet-title">${esc(this._config.remote?.name || "Remote")}</h3>${this._renderRemotePad()}`;
      }
      return body;
    }
  }
}
