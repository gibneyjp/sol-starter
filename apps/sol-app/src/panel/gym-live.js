// Gym live.
//
// Two small things around a workout in progress:
//
// 1. A visit's start jumps to the workout (_gymAutoStart, _gymAutoCheck). When the app opens or
//    comes back to the front with a workout in progress that is not left behind (logic.js
//    gymStale, the Gym page's "Still going?"), the workout page opens. Once per visit and only
//    before the user does anything (logic.js gymAutoOpen): a touch, a gesture, a focused field, a sheet
//    or page already on screen, a link that opens something, or 10 seconds without the data all
//    end the chance. So backing out of the workout keeps the user out until the next visit, and
//    nothing moves under a finger. Phone only.
//
// 2. Hooks to Home Assistant (_gymLive): an optional script.sol_gym_live of yours can keep a Live
//    Activity on an iPhone and a rest timer on Home Assistant, which can alert when the rest is over while this web view is in the background (it can't
//    run a timer then). Sent: "set" (a set logged, rest started), "rest" (the target changed),
//    "end" (finished or discarded), "front" / "back" (the app shown or hidden). Fields come from
//    logic.js gymLiveFields. Best effort and silent: never a toast, nothing waits for it, and
//    nothing is sent while the script isn't in Home Assistant.
//    The call goes straight over the connection (call_service) rather than through _service, so
//    it neither retires an Undo (_wrote) nor gets Home Assistant's own "failed" toast.

import { solAppLogic } from "../logic.js";
import { SolAppPanel, mix } from "./index.js";

const GYM_LIVE_SCRIPT = "sol_gym_live";

class GymLiveMethods {
  // ---- The visit's jump to the workout ------------------------------------------------------

  // A visit starts (the panel's first load, or the app back to the front).
  _gymAutoStart() {
    this._gymAutoVisit = { at: performance.now(), wall: Date.now(), gymAsked: false };
    this._gymAutoCheck();
  }

  // Asked at the visit's start and again when the dashboard or the Gym data arrives.
  _gymAutoCheck() {
    const v = this._gymAutoVisit;
    if (!v || !this._hass) return;
    const root = this.shadowRoot;
    const focus = root?.activeElement;
    const s = this._gymS;
    // The Gym copy counts only when read during this visit's minute: the one held while the app was
    // in the background may name a workout finished elsewhere since.
    const fresh = Boolean(s?.data && s.at && s.at >= v.wall - 60_000);
    const dashKnows = Boolean(this._data && this._loadedAt >= v.wall - 60_000 && !this._fromCache);
    const dashActive = Boolean(this._data?.gym?.active);
    const w = fresh ? this._gymActive() : null;
    const decision = solAppLogic.gymAutoOpen({
      known: fresh || (dashKnows && !dashActive),
      active: Boolean(w),
      stale: w ? this._gymStaleOf(w) : false,
      sheet: this._sheet ? this._sheet.kind || "sheet" : null,
      typing: Boolean(
        focus && (focus.matches?.("input, textarea, select, [contenteditable]") || focus.isContentEditable),
      ),
      gesture: Boolean(this._gesture),
      touched: (this._userAt || 0) > v.at,
      ageMs: Date.now() - v.wall,
      desktop: this._isDesktop(),
      link: /[?&](go|reflect|capture|open)=/.test(globalThis.location?.search || ""),
    });
    if (decision === "wait") {
      // The dashboard says a workout is on (or hasn't answered yet): read the Gym data once.
      if (!v.gymAsked && dashKnows && dashActive) {
        v.gymAsked = true;
        this._gymLoad();
      }
      return;
    }
    this._gymAutoVisit = null;
    if (decision === "open") this._gymOpenWorkout();
  }

  // ---- Home Assistant hooks ----------------------------------------------------------------

  _gymLiveReady() {
    return Boolean(this._hass?.states?.[`script.${GYM_LIVE_SCRIPT}`] && this._hass.callWS);
  }

  _gymLive(kind, opts = {}) {
    if (!this._gymLiveReady()) return;
    const fields = solAppLogic.gymLiveFields(kind, opts);
    if (!fields) return;
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), 20_000);
    });
    Promise.race([
      this._hass.callWS({
        type: "call_service",
        domain: "script",
        service: GYM_LIVE_SCRIPT,
        service_data: fields,
      }),
      timeout,
    ])
      .catch(() => {
        /* best effort: the package may not be installed, or the connection is down */
      })
      .finally(() => clearTimeout(timer));
  }

  // A set was logged and its rest started (gym-workout.js _gymAddSet).
  _gymLiveSet(exId, { weight, reps, sides = null, drop = false } = {}) {
    const w = this._gymActive();
    const r = this._gymRestMem;
    if (!w || !r?.start || r.ex !== exId) return;
    const entry = (w.exercises || []).find((e) => e.exercise?.id === exId);
    const setNo = solAppLogic.gymMainSets(entry?.sets || []).length;
    this._gymLiveLast = {
      ex: exId,
      exercise: entry?.exercise?.name || this._gymExercise?.(exId)?.name || "Exercise",
      detail: solAppLogic.gymLiveDetail({ setNo, weight, reps, sides, drop }),
    };
    this._gymLive("set", {
      rest: { start: r.start, target: this._gymRestTargetFor(exId) },
      exercise: this._gymLiveLast.exercise,
      detail: this._gymLiveLast.detail,
      setsDone: w.set_count,
      workoutId: w.id,
    });
  }

  // The rest target changed (−30 s / +30 s) while that lift's rest is running.
  _gymLiveRest(exId) {
    const w = this._gymActive();
    const r = this._gymRestMem;
    const last = this._gymLiveLast;
    if (!w || !r?.start || r.workout !== w.id || r.ex !== exId) return;
    const target = this._gymRestTargetFor(exId);
    // Long over (the chip is gone too, _gymRestChip): nothing to move. A rest that the new target
    // puts in the past is Home Assistant's to end now (the script finishes its timer).
    if (Date.now() - r.start > (target + 15 * 60) * 1000) return;
    const entry = (w.exercises || []).find((e) => e.exercise?.id === exId);
    const exercise = last?.ex === exId ? last.exercise : entry?.exercise?.name || "Exercise";
    const detail = last?.ex === exId ? last.detail : "";
    this._gymLive("rest", {
      rest: { start: r.start, target },
      exercise,
      detail,
      setsDone: w.set_count,
      workoutId: w.id,
    });
  }
}

mix(SolAppPanel, GymLiveMethods);
