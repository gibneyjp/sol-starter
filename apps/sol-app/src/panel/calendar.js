// Home Assistant calendars: reading events and creating them.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";

// solAppLogic.calendarColor picks one of seven colours per calendar; the sticker look draws the
// same choice as the nearest of the six sticker colours. Blue and cyan both become sky, so two
// calendars can share a dot; the others keep their own.
const CAL_STICKER = {
  "#4285f4": "sky",
  "#34a853": "mint",
  "#fbbc05": "sun",
  "#ea4335": "tomato",
  "#a142f4": "grape",
  "#24c1e0": "sky",
  "#f06292": "pink",
};

export class CalendarMethods {
  _calSticker(id) {
    return CAL_STICKER[solAppLogic.calendarColor(id)] || "sky";
  }

  // Every calendar entity Home Assistant has (the Google Calendar integration makes one per
  // calendar), unless config.calendar.include names a subset.
  _calendars() {
    const include = this._config.calendar?.include;
    const ids = Object.keys(this._hass?.states || {}).filter((id) => id.startsWith("calendar."));
    return (include?.length ? ids.filter((id) => include.includes(id)) : ids).sort();
  }

  // Calendars that accept new events (CalendarEntityFeature.CREATE_EVENT = 1).
  _writableCalendars() {
    const preferred = this._config.calendar?.create_in;
    const list = this._calendars().filter(
      (id) => (this._hass.states[id]?.attributes?.supported_features || 0) & 1,
    );
    return preferred && list.includes(preferred)
      ? [preferred, ...list.filter((id) => id !== preferred)]
      : list;
  }

  _calendarName(id) {
    return this._hass.states[id]?.attributes?.friendly_name || id.replace("calendar.", "");
  }

  // Reads the next seven days from every calendar through Home Assistant's calendar API.
  async _loadCalendar(force = false) {
    // Calendars change slowly; refresh them at most every 5 minutes unless asked.
    if (!force && this._eventsAt && Date.now() - this._eventsAt < 300_000) return;
    this._eventsAt = Date.now();
    let errors = 0;
    const ids = this._calendars();
    if (!ids.length) {
      this._events = null;
      return;
    }
    const { start, end } = solAppLogic.calendarWindow();
    // Loads can overlap (a forced reload during a refresh): only the newest one's answer is kept.
    const seq = (this._calSeq = (this._calSeq || 0) + 1);
    const results = await Promise.all(
      ids.map((id) =>
        this._hass
          .callApi(
            "GET",
            `calendars/${encodeURIComponent(id)}?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`,
          )
          .then((list) => (list || []).map((e) => ({ ...e, calendar: id })))
          .catch(() => {
            errors += 1;
            return [];
          }),
      ),
    );
    if (seq !== this._calSeq) return;
    // Every calendar failing is an outage, not an empty day: say so and try again next refresh.
    this._calendarFailed = errors === ids.length;
    if (this._calendarFailed) this._eventsAt = 0;
    this._events = solAppLogic.sortEvents(results.flat());
    this._queueRender();
  }

  _eventWhen(e, todayIso) {
    const s = solAppLogic.eventStart(e);
    if (!s) return "";
    const day = solAppLogic.relativeDay(solAppLogic.eventHabitDay(e), todayIso);
    if (solAppLogic.isAllDay(e)) return `${day} · all day`;
    const fmt = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const end = solAppLogic.eventEnd(e);
    return `${day} · ${fmt(s)}${end ? `–${fmt(end)}` : ""}`;
  }

  // `lead` (Up next) puts a calendar icon in the check column instead of the colour bar; the
  // calendar's sticker colour is the row's left edge there (styles-today.js, .upnext .up::before).
  _eventRow(e, i, todayIso, { lead = false } = {}) {
    const now = Date.now();
    const s = solAppLogic.eventStart(e);
    const end = solAppLogic.eventEnd(e);
    const live = s && end && !solAppLogic.isAllDay(e) && s.getTime() <= now && end.getTime() > now;
    const mark = lead
      ? `<span class="lead"><ha-icon icon="mdi:calendar-blank-outline"></ha-icon></span>`
      : `<span class="calbar c-${this._calSticker(e.calendar)}" aria-hidden="true"></span>`;
    return `<button class="row" data-act="event-open" data-key="${esc(solAppLogic.eventKey(e))}">${mark}<div class="main"><div class="title">${esc(e.summary || "(No title)")}${lead ? `<span class="sr">, event</span>` : ""}</div><div class="sub">${live ? `<span class="when now">Now</span> · ` : ""}${esc(this._eventWhen(e, todayIso))}${e.location ? ` · ${esc(e.location)}` : ""}</div></div><ha-icon class="trail" icon="mdi:chevron-right"></ha-icon></button>`;
  }

  // ---- The Calendar page: "‹ Today · Calendar · New event". The week and the
  // New event form are two views of one page (its `kind` is the view's old sheet kind); a tapped
  // event opens its short sheet over the page, and closing it returns to the page.
  _openCalendar() {
    const back = this._backLabel();
    return this._openSheet({
      kind: "calendar-week",
      calPage: true,
      home: back,
      page: { back, title: "Calendar" },
    });
  }

  // New event: the page's second view ("‹ Calendar · New event · Add"); a sheet anywhere else.
  _openEventNew() {
    const s = this._sheet;
    if (s?.calPage) {
      s.kind = "event-new";
      s.defaults = solAppLogic.eventDefaults();
      return this._queueRender(true);
    }
    return this._openSheet({ kind: "event-new", defaults: solAppLogic.eventDefaults() });
  }

  // The page's header for the view on screen (called on every draw).
  _calPageHead(s) {
    const p = s.page;
    if (!p) return;
    if (s.kind === "event-new") {
      const can = this._writableCalendars().length > 0;
      Object.assign(p, {
        view: "new",
        back: "Calendar",
        title: "New event",
        sub: "",
        onBack: () => {
          s.kind = "calendar-week";
        },
        action: can
          ? {
              label: this._busy.has("event-new") ? "Adding…" : "Add",
              submit: "ev-form",
              disabled: this._busy.has("event-new"),
              aria: "Add event",
            }
          : null,
      });
    } else {
      // Whether there is a New event is decided by the calendars Home Assistant has, not by data
      // arriving, so the header keeps its action for the visit.
      const can = this._writableCalendars().length > 0;
      Object.assign(p, {
        view: "week",
        back: s.home || "Today",
        title: "Calendar",
        sub: "Next 7 days",
        onBack: null,
        action: can ? { label: "New event", act: "event-new", icon: "mdi:plus" } : null,
      });
    }
  }

  _renderCalendarWeekSheet() {
    const paged = this._pageHasHead();
    if (paged) this._calPageHead(this._sheet);
    // Habit days (4 AM rollover): between midnight and 4 AM, last evening is still today.
    const todayIso = solAppLogic.habitDay();
    const days = new Map();
    // An event already running is listed under today, not the day it began.
    (this._events || []).forEach((e, i) => {
      const s = solAppLogic.eventStart(e);
      if (!s) return;
      const own = solAppLogic.eventHabitDay(e);
      const key = own < todayIso && solAppLogic.eventOnDay(e, todayIso) ? todayIso : own;
      if (!days.has(key)) days.set(key, []);
      days.get(key).push([e, i]);
    });
    let body = paged ? "" : `<h3 id="sheet-title">Next 7 days</h3>`;
    if (!days.size) body += `<div class="card empty">Nothing on your calendar this week.</div>`;
    // One card per day under a header strip: today in sun, the days after in sky.
    for (const [day, list] of days) {
      body += `<div class="card calday"><div class="strip c-${day === todayIso ? "sun" : "sky"}"><h3>${esc(solAppLogic.relativeDay(day, todayIso))}</h3><span class="count-pill">${list.length}</span></div><div class="list">${list.map(([e, i]) => this._eventRow(e, i, todayIso)).join("")}</div></div>`;
    }
    const canAdd = this._writableCalendars().length;
    if (paged) return body;
    return (
      body +
      `<div class="actions">${canAdd ? `<button class="btn primary" data-act="event-new">New event</button>` : ""}<button class="btn" data-act="close">Close</button></div>`
    );
  }

  _renderEventSheet(key) {
    const e = (this._events || []).find((x) => solAppLogic.eventKey(x) === key);
    // The X closes it (no second Close at the bottom doing the same).
    if (!e) return `<h3 id="sheet-title">Event not found</h3><p>It may have moved or been deleted.</p>`;
    const todayIso = solAppLogic.habitDay();
    return `<h3 id="sheet-title">${esc(e.summary || "(No title)")}</h3><p>${esc(this._eventWhen(e, todayIso))}</p>
      <div class="card list">
        <div class="row"><span class="calbar c-${this._calSticker(e.calendar)}" aria-hidden="true"></span><div class="main"><div class="sub">Calendar</div><div class="title">${esc(this._calendarName(e.calendar))}</div></div></div>
        ${e.location ? `<div class="row"><ha-icon icon="mdi:map-marker-outline"></ha-icon><div class="main"><div class="title">${esc(e.location)}</div></div></div>` : ""}
        ${e.description ? `<div class="row"><ha-icon icon="mdi:text"></ha-icon><div class="main"><div class="sub" style="white-space:pre-wrap">${esc(String(e.description).slice(0, 1200))}</div></div></div>` : ""}
      </div>`;
  }

  _renderEventForm() {
    const paged = this._pageHasHead();
    if (paged) this._calPageHead(this._sheet);
    const cals = this._writableCalendars();
    if (!cals.length)
      return `${paged ? "" : `<h3 id="sheet-title">New event</h3>`}<p>None of your calendars accept new events from Home Assistant.</p>${paged ? "" : `<div class="actions"><button class="btn" data-act="close">Close</button></div>`}`;
    const def = this._sheet?.defaults || solAppLogic.eventDefaults();
    // As a page: Add in the header, Back (asks first when something was typed) instead of Cancel.
    const foot = paged
      ? ""
      : `<div class="actions"><button class="btn primary" type="submit">Add event</button><button class="btn" type="button" data-act="close">Cancel</button></div>`;
    return `${paged ? "" : `<h3 id="sheet-title">New event</h3>`}
      <form id="ev-form" data-form="event"><div class="card list">
        <label class="field"><span>Title</span><input name="e-title" required maxlength="250" placeholder="Dentist"></label>
        <label class="field"><span>Date</span><input type="date" name="e-date" required value="${esc(def.date)}"></label>
        <label class="field"><span>All day</span><input type="checkbox" name="e-allday"></label>
        <label class="field" data-timed><span>Starts</span><input type="time" name="e-start" value="${esc(def.start)}"></label>
        <label class="field" data-timed><span>Ends</span><input type="time" name="e-end" value="${esc(def.end)}"></label>
        <label class="field"><span>Where</span><input name="e-where" maxlength="250" placeholder="Optional"></label>
        ${cals.length > 1 ? `<label class="field"><span>Calendar</span><select name="e-cal">${cals.map((id) => `<option value="${esc(id)}">${esc(this._calendarName(id))}</option>`).join("")}</select></label>` : ""}
        <label class="field" style="align-items:flex-start"><span>Notes</span><textarea name="e-notes" rows="2" maxlength="2000"></textarea></label>
      </div>
      ${foot}</form>`;
  }

  async _saveEvent(form) {
    const v = (n) => form.querySelector(`[name="${n}"]`)?.value?.trim() || "";
    const read = solAppLogic.eventPayload({
      title: v("e-title"),
      date: v("e-date"),
      allDay: Boolean(form.querySelector('[name="e-allday"]')?.checked),
      start: v("e-start"),
      end: v("e-end"),
      location: v("e-where"),
      notes: v("e-notes"),
    });
    if (read.error) return this._showToast(read.error);
    const entity = v("e-cal") || this._writableCalendars()[0];
    if (this._busy.has("event-new")) return;
    this._busy.add("event-new");
    const s = this._sheet;
    this._queueRender(true);
    try {
      await this._service("calendar", "create_event", { entity_id: entity, ...read.data });
      this._showToast(`Added to ${this._calendarName(entity)}`);
      // On the Calendar page: back to the week, where the new event shows once it is read again.
      if (s?.calPage && this._sheet === s) s.kind = "calendar-week";
      else if (this._sheet === s) this._closeSheet();
      this._busy.delete("event-new");
      await this._loadCalendar(true);
    } catch (error) {
      this._showToast(this._errorMessage(error));
    } finally {
      this._busy.delete("event-new");
      this._queueRender(true);
    }
  }
}
