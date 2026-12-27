// Gym's set log: the ONE place that reads `sol_habits/gym_set_log`, holds it and
// turns it into the model (gym-stats.js solGymStats.build) that Progress → Gym (Explorer) and the
// workout view's numbers to beat draw from. Screens never send gym_set_log themselves and never
// build a model of their own; they call the methods below. Methods here are mixed into
// SolAppPanel (panel/index.js); `this` is the panel.
//
// The read. Sent only when the `gym` read (panel/gym.js, this._gymS) announces "set_log" in its
// `features` (the integration forwards it only when both it and the Habit API have the command).
// One read of everything, no `from` / `to`. It is read:
//   - the first time a screen asks (_gymModel or _gymLogEnsure) once the feature is announced;
//   - again only when the `gym` read lists a finished workout the held log does not have (its
//     newest finished `recent` entry; asked once per such workout, so a workout the log never
//     carries cannot cause a loop), on a pull to refresh (once per pull), or on _gymLogRetry().
// A failed first read is not retried by itself: the screen shows the failure and offers Try
// again (_gymLogRetry), or the user pulls to refresh. A failed re-read keeps the log already held; one
// for a just-finished workout is asked again once on each later visit until it succeeds. A pull's
// read is shown in the visit even when it lands after the pull has ended.
//
// The model and visits (nothing moves under a finger). The model is built once per
// visit and kept until the next one, so a workout finishing in the background or a late read
// never reorders a list under a finger; a newer log is used from the next visit. A visit is what
// the rest of the app calls one: _lateReset (a tab or Plan
// page change, the app back to the front), a new habit day, a pull to refresh, plus a Progress
// page change (Progress → Gym and back). Like _homeVisit (panel/home.js), it is detected without
// a method of its own in today.js: the identity of today.js's `_lateFrozen` object (replaced on
// each of those) and the tab and page shown. During a pull every call takes the newest held log;
// the model left when the pull ends is the one the visit keeps. Building is cached on the log and
// the day, so calling _gymModel() many times in one render costs nothing.
//
// Contracts (other modules code against these; keep them stable):
//
//   _gymHasLog() -> boolean
//     True when the `gym` read has answered and its `features` include "set_log". Pure (no read).
//     False while the `gym` read has not answered, with ?gymold, and with no Gym backend.
//
//   _gymLogStatus() -> "off" | "loading" | "error" | "ready"
//     Which screen Progress → Gym should draw. Starts the reads it needs (safe from a render).
//       "off"     no set log on this backend (the `gym` read answered without "set_log", Gym is
//                 missing, or the `gym` read itself failed): Explorer draws one card saying
//                 which (gym-explorer.js _gymXOff).
//       "loading" the `gym` read or the set log is on its way, or the log is being read again
//                 because it lacks a workout that just finished and this visit has no model yet:
//                 draw a quiet loading card. A render follows when it lands.
//       "error"   the set log failed and none is held, or the model could not be built:
//                 _gymLogError() says why; offer Try again (_gymLogRetry()).
//       "ready"   _gymModel() returns a model.
//
//   _gymModel() -> model | null
//     The model frozen for this visit (gym-stats.js documents its shape), or null whenever
//     _gymLogStatus() is not "ready". Read-only: never change it. The same object is returned
//     for the whole visit; a new visit returns the same object too when the log and the Sol day
//     have not changed (it is not built again), so identity says "same data", not "same
//     visit". Also starts the read when needed (it calls _gymLogEnsure).
//
//   _gymLogData() -> set log | null
//     The gym_set_log answer the visit's model was built from (the newest held one when no model
//     is frozen yet). For the workout view's solGymStats.lastTime(log, exerciseId, { before }).
//     Read-only. Like the model it does not change within a visit.
//
//   _gymLogHeld() -> { log, loading, error }
//     For the workout view, which is its own visit (one opening of the workout sheet) and so
//     cannot use the tab visit's frozen log. `log`: the newest held set log, or null while none
//     is held or while it is being read again because it lacks a just-finished workout (it may
//     miss last time then). `loading`: a read is on its way. `error`: the last read's failure, or
//     null. Read-only; no side effect beyond _gymLogEnsure().
//
//   _gymLogError() -> string | null
//     The last read's or build's failure, in the app's words, or null. Can be set while a log is
//     still held (a failed re-read): screens may ignore it then.
//
//   _gymLogRetry() -> Promise
//     Reads the set log again now (Try again). The user's own action: the model this visit froze is
//     dropped, so the next render draws the new log once it lands. Wire a tap to it through
//     _gymAct, e.g. data-act="gym" data-action="log-retry".
//
//   _gymLogEnsure({ force = false } = {}) -> Promise | undefined
//     Starts the read when one is due (rules above); `force` reads now. Safe from a render.
//     _gymModel and _gymLogStatus call it, so screens rarely need it.
//
// State: this._gymLogS = { data, at, loading, error, failedAt, promise, askedFor, pullSeen,
// waiting, missedVisit } (the read) and this._gymLogV = { late, view, at, today, model, log, error } (the
// visit's model). Nothing is kept across app launches.

import { solGymStats } from "../gym-stats.js";

export class GymLogMethods {
  _gymHasLog() {
    return (this._gymS?.data?.features || []).includes("set_log");
  }

  _gymLogStatus() {
    this._gymLogEnsure();
    const g = this._gymS || {};
    if (!g.data) return g.missing || g.error ? "off" : "loading";
    if (!this._gymHasLog()) return "off";
    if (this._gymModel()) return "ready";
    const s = this._gymLogS || {};
    if (s.loading || (!s.data && !s.error)) return "loading";
    return "error";
  }

  _gymLogEnsure({ force = false } = {}) {
    if (!this._hass) return undefined;
    this._gymEnsure?.();
    if (!this._gymHasLog()) return undefined;
    const s = (this._gymLogS ||= {});
    if (s.loading) return s.promise;
    if (force) return this._gymLogRead();
    // A pull to refresh: read once per pull.
    if (this._pullLoading) {
      if (!s.pullSeen) {
        s.pullSeen = true;
        return this._gymLogRead("pull");
      }
    } else s.pullSeen = false;
    if (!s.data) return s.error ? undefined : this._gymLogRead();
    // A finished workout the log does not hold yet: asked once per workout, and after a failed
    // read once more per later visit (never again in the visit it failed in, so a server that
    // is down is not asked on every render).
    const newest = (this._gymS?.data?.recent || []).find((w) => w && w.finished_at);
    if (newest && newest.id !== s.askedFor && !(s.data.workouts || []).some((w) => w.id === newest.id)) {
      if (s.missedVisit && this._gymLogSameVisit(s.missedVisit)) return undefined;
      s.askedFor = newest.id;
      s.waiting = true;
      return this._gymLogRead("missing");
    }
    return undefined;
  }

  // The visit as gym-log.js tells visits apart (see the top of this file): today.js's frozen
  // evening object and the page shown. Read only; _gymModel calls _todayLate first.
  _gymLogVisit() {
    return {
      late: this._lateFrozen || null,
      view: `${this._tab || ""}|${typeof this._subView === "function" ? this._subView() || "" : ""}`,
    };
  }

  _gymLogSameVisit(v) {
    const now = this._gymLogVisit();
    return Boolean(v) && v.late === now.late && v.view === now.view;
  }

  // `why`: "first" | "pull" | "missing" | "retry". A pull's read is shown when it lands, even
  // after the pull has ended (the visit's frozen model is dropped, as Try again does); a failed
  // "missing" read may be asked again on a later visit.
  _gymLogRead(why = "first") {
    const s = (this._gymLogS ||= {});
    if (s.loading) return s.promise;
    s.loading = true;
    s.promise = this._send({ type: "sol_habits/gym_set_log" })
      .then((data) => {
        s.data = data && typeof data === "object" ? data : { workouts: [], exercises: {}, bests: {} };
        s.at = Date.now();
        s.error = null;
        s.missedVisit = null;
        if (why === "pull") this._gymLogV = null;
      })
      .catch((error) => {
        s.error = this._errorMessage(error);
        s.failedAt = Date.now();
        if (why === "missing") {
          s.askedFor = null;
          s.missedVisit = this._gymLogVisit();
        }
      })
      .finally(() => {
        s.loading = false;
        s.waiting = false;
        this._queueRender(true);
      });
    return s.promise;
  }

  _gymLogRetry() {
    const s = (this._gymLogS ||= {});
    s.error = null;
    this._gymLogV = null;
    const p = s.loading ? s.promise : this._gymLogRead("retry");
    // Until it lands the screen shows loading rather than freezing the old log again.
    if (s.loading) s.waiting = true;
    return p || Promise.resolve();
  }

  _gymLogHeld() {
    this._gymLogEnsure();
    const s = this._gymLogS || {};
    const log = this._gymHasLog() && s.data && !(s.loading && s.waiting) ? s.data : null;
    return { log, loading: Boolean(s.loading), error: s.error || null };
  }

  _gymLogError() {
    return this._gymLogV?.error || this._gymLogS?.error || null;
  }

  _gymLogData() {
    this._gymModel();
    return this._gymLogV?.log || this._gymLogS?.data || null;
  }

  _gymModel() {
    this._gymLogEnsure();
    const s = this._gymLogS;
    if (!this._gymHasLog() || !s?.data) return null;
    // The visit: today.js's frozen evening object (replaced on every new visit and during a
    // pull) and the page shown.
    this._todayLate?.();
    const { late, view } = this._gymLogVisit();
    const v = this._gymLogV;
    if (v && v.late === late && v.view === view && !this._pullLoading) return v.model;
    // A new visit while the log is read again for a workout it lacks: wait for it (no model is
    // frozen yet, so the visit gets the complete one).
    if (s.loading && s.waiting) return null;
    const today = this._gymToday();
    if (v && v.at === s.at && v.today === today && v.log === s.data) {
      this._gymLogV = { ...v, late, view };
      return v.model;
    }
    let model = null;
    let error = null;
    try {
      model = solGymStats.build({ log: s.data, today });
    } catch (e) {
      console.error("Sol app: gym model failed", e);
      error = "Gym history didn't draw.";
    }
    this._gymLogV = { late, view, at: s.at, today, model, log: s.data, error };
    return model;
  }
}
