// Travel mode: one switch, owned by the backend, for a long time away from home. While it
// is on only the kept habits count, days are graded on them alone, no alarm is planned and the
// home stays quiet; the app shows fewer screens. This file holds the state, the one flag
// every screen asks (_tvOn), Home while away, and the page with the switch.
//
// Gate. The controls exist only when the dashboard's `habit_day.features` lists "travel"
// (_tvFeature). With an older backend nothing here is asked, drawn or hidden.
//
// Nothing moves under a finger. Whether travel mode is on, and with which habits, is
// fixed when a visit begins (_visitSeq, today.js _lateReset, which calls _tvVisit): a late answer
// shows from the next visit. The last answer is remembered (localStorage "sol-app:travel"), so a
// cold start draws the right screens at once. Saving on the travel page starts a new visit itself.
//
// What is hidden: the pages in constants.js TRAVEL_HIDDEN (sub-bars, tiles, Find, old links), and
// routines, alarms, school and the other habits, which logic.js travelView takes out of the
// dashboard's data in one place, so every list and count follows.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";

const TV = solAppLogic;
const TV_OFF = { active: false, start_day: null, habit_ids: [], periods: [] };
const TV_READ_EVERY_MS = 5 * 60_000;

export class TravelMethods {
  // ---- State ------------------------------------------------------------------------------

  // Does this Sol have travel mode?
  _tvFeature() {
    return (this._data?.habit_day?.features || []).includes("travel");
  }

  // The last answer known: this page's, else the remembered one. Off when Sol itself has answered
  // without the feature.
  _tvState() {
    if (this._data && !this._tvFeature()) return TV_OFF;
    const s = (this._tvS ||= {});
    if (!s.data) {
      try {
        s.data = TV.travelState(JSON.parse(this._readPref("travel", "") || "null"));
      } catch (_) {
        /* a corrupt entry: as if nothing was remembered */
      }
    }
    return s.data || TV_OFF;
  }

  // The state this visit is drawn with (fixed until the next visit).
  _tvNow() {
    const seq = this._visitSeq || 0;
    if (this._tvV?.seq !== seq) this._tvV = { seq, state: this._tvState() };
    return this._tvV.state;
  }

  _tvOn() {
    return this._tvNow().active;
  }

  // A visit begins (today.js _lateReset; also once after the saved day is restored): the data on
  // screen is cut to the visit's state, and a page travel mode hides gives way to its dashboard.
  _tvVisit() {
    const state = this._tvNow();
    const key = JSON.stringify([state.active, state.start_day, state.habit_ids]);
    if (this._tvKey === key) return;
    this._tvKey = key;
    this._data = TV.travelView(this._data, state);
    this._pastData = TV.travelView(this._pastData, state);
    this._planView = TV.subView("plan", this._planView, state.active) || "dash";
  }

  // Called after a dashboard load (index.js _fetchAll), at most every five minutes, and when the
  // travel page opens (`force`). A failure keeps the last state.
  _tvRead(force = false) {
    const s = (this._tvS ||= {});
    if (!this._hass || !this._tvFeature()) return null;
    if (s.reading) return s.reading;
    if (!force && s.at && Date.now() - s.at < TV_READ_EVERY_MS) return null;
    const seq = s.seq || 0;
    s.reading = this._send({ type: "sol_habits/travel" })
      .then(
        (answer) => {
          s.error = null;
          // A save left after this read: what it answered with is the newer state.
          if ((s.seq || 0) === seq && !this._tvTake(answer)) s.error = "Sol's answer wasn't understood.";
        },
        (error) => {
          s.error = this._errorMessage(error);
        },
      )
      .finally(() => {
        s.reading = null;
        this._queueRender(this._sheet?.kind === "travel");
      });
    return s.reading;
  }

  _tvTake(answer) {
    const state = TV.travelState(answer);
    if (!state) return false;
    Object.assign((this._tvS ||= {}), { data: state, at: Date.now() });
    this._writePref("travel", JSON.stringify(state));
    return true;
  }

  // ---- The control and Home while away --------------------------------------------------------

  // "Since Dec 24".
  _tvSinceText() {
    const since = TV.travelSince(this._tvNow());
    return since ? `Since ${since}` : "On";
  }

  // The tile among Home's Modes while travel mode is off.
  _tvTile() {
    return `<button class="tile sheettile" data-act="travel" aria-label="Travel mode, off, opens its page"><span class="ic" aria-hidden="true"><ha-icon icon="mdi:airplane"></ha-icon></span><span class="nm">Travel mode</span><ha-icon class="go" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
  }

  // Home while away: the banner with the control, then one row with the door and the bedroom, where the config has them.
  _tvHome() {
    const since = TV.travelSince(this._tvNow());
    const title = `Travel mode is on${since ? ` since ${since}` : ""}`;
    const banner = `<button class="banner" data-act="travel" aria-label="${esc(`${title}. Change it or turn it off`)}"><ha-icon icon="mdi:airplane" aria-hidden="true"></ha-icon><span class="tvmain"><b>${esc(title)}</b><span class="sub">Change it or turn it off</span></span><ha-icon class="chev" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
    const st = (id) => (id && this._hass.states[id]) || null;
    const cell = (id, icon, name, value) =>
      `<button class="tvcell" data-act="more" data-entity="${esc(id || "")}" aria-label="${esc(`${name}, ${value === "–" ? "not available" : value}. Show history`)}"><ha-icon icon="${icon}" aria-hidden="true"></ha-icon><span class="tvmain"><span class="sub">${name}</span><b>${esc(value)}</b></span></button>`;
    const door = this._doorConf()?.entity;
    const d = st(door)?.state;
    const temp = this._bedroomTemp();
    // Only what the config names (a door in `modes`, a bedroom in `climate`).
    const cells = [
      door
        ? cell(
            door,
            d === "on" ? "mdi:door-open" : "mdi:door-closed",
            "Door",
            d === "on" ? "Open" : d === "off" ? "Closed" : "–",
          )
        : "",
      temp ? cell(temp, "mdi:thermometer", "Bedroom", this._fmtState(st(temp))) : "",
    ].join("");
    return `${this._sec("travel")}${banner}${this._sec("travel-status")}${cells ? `<div class="card tvstat">${cells}</div>` : ""}`;
  }

  // ---- The page -------------------------------------------------------------------------------

  _tvOpen() {
    if (!this._tvFeature()) return null;
    this._openSheet({ kind: "travel", page: { back: this._backLabel(), title: "Travel mode" } });
    // Always asked afresh: the switches must start from what Sol has, not from what is remembered.
    if (this._tvS) this._tvS.error = null;
    return this._tvRead(true);
  }

  // The switches are decided once, when Sol's answer for this opening is in (`s.state`), and then
  // left alone: only a finger changes them.
  _renderTravel(s) {
    const t = (this._tvS ||= {});
    const habits = this._habitLibrary().filter((h) => h?.id && h.active !== false && !h.archived);
    if (!s.state) {
      if (t.reading) return `<div class="card empty" role="status">Loading…</div>`;
      if (t.error || !t.data)
        return `<div class="card empty" role="alert">Couldn't load travel mode. ${esc(TV.sentence(t.error || ""))} <button class="link-inline" data-act="travel" data-do="retry">Try again</button></div>`;
      s.state = t.data;
      s.picks = new Set(TV.travelPicks(habits, t.data));
    }
    const on = s.state.active;
    const off = this._busy.has("travel") ? " disabled" : "";
    const since = TV.travelSince(s.state);
    const rows = habits
      .map(
        (h) =>
          `<label class="field"><span>${esc(h.name)}</span><input type="checkbox" name="tv-${esc(h.id)}"${s.picks.has(String(h.id)) ? " checked" : ""}></label>`,
      )
      .join("");
    return `<p>${on ? `On${since ? ` since ${esc(since)}` : ""}. ` : ""}For when you're away for a while. Only the habits you bring count, and each day is graded on them alone. There's no wake alarm, and the house stays quiet.</p>
      <form data-form="travel" novalidate><h2>Habits you bring</h2><div class="card list">${rows || `<p class="planempty">No active habits.</p>`}</div>
      <div class="actions"><button class="btn primary" type="submit"${off}>${on ? "Save" : "Turn on travel mode"}</button>${on ? `<button class="btn" type="button" data-act="travel" data-do="off"${off}>Turn off travel mode</button>` : ""}</div></form>`;
  }

  _tvAct(d) {
    if (d.do === "retry") {
      this._tvS.error = null;
      this._tvRead(true);
      return this._queueRender(true);
    }
    if (d.do === "off")
      return this._tvWrite(
        { type: "sol_habits/travel_clear" },
        { fail: "Couldn't turn travel mode off.", done: "Travel mode is off" },
      );
    return this._tvOpen();
  }

  _tvSubmit(form) {
    const s = this._sheet;
    if (s?.kind !== "travel" || !s.state) return null;
    const picked = [...form.querySelectorAll('input[name^="tv-"]:checked')].map((f) => f.name.slice(3));
    const on = s.state.active;
    return this._tvWrite(
      { type: "sol_habits/travel_set", habit_ids: TV.travelSaveIds(picked, this._habitLibrary(), s.state) },
      {
        fail: on ? "Couldn't save travel mode." : "Couldn't turn travel mode on.",
        done: on ? "Travel mode saved" : "Travel mode is on",
      },
    );
  }

  // Every write: the page stays open with its switches until Sol confirms, then closes onto a
  // screen drawn afresh (a new visit) with the new state.
  async _tvWrite(message, { fail, done }) {
    const sheet = this._sheet;
    let taken = false;
    const ok = await this._run("travel", message, null, {
      failText: fail,
      retry: () => this._tvWrite(message, { fail, done }),
      wait: true,
      onResult: (answer) => {
        this._tvS.seq = (this._tvS.seq || 0) + 1;
        taken = this._tvTake(answer);
        if (taken) this._lateReset();
      },
    });
    if (!ok) return false;
    if (!taken) {
      this._showToast(`${fail} Sol's answer wasn't understood.`);
      return false;
    }
    this._showToast(done);
    if (sheet?.kind === "travel" && this._sheet === sheet) this._closeSheet();
    this.shadowRoot?.querySelector(".scroller")?.scrollTo?.({ top: 0 });
    this._queueRender(true);
    return true;
  }
}
