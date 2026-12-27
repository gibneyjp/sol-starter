// Gym: Plan's Gym page on real data, its data and its writes. The
// workout screen, the finish and past-workout views are in panel/gym-workout.js, Edit days in
// panel/gym-days.js, Progress → Gym (Explorer) in panel/gym-explorer.js and the body picture in
// body.js; the arithmetic is in logic.js (gym*), tested.
//
// Data. `sol_habits/gym` is read when a Gym view is drawn and the copy is older than a minute or
// than the last dashboard load (pull to refresh, the 60 s refresh), and kept in this._gymS. An
// "unknown command" counts as a missing backend only after the dashboard has worked on this
// connection (the same rule as panel/chat.js); then every Gym view says so and offers nothing.
//
// Writes go one at a time through _gymWrite (a queue), so each answer is newer than the one
// before. A set added, changed or deleted shows at once: it is an op in this._gymOps drawn on top
// of the server's workout (logic.js gymApply) until Sol answers with the whole workout; a failure
// drops the op (the set goes back) and toasts with Retry, which resends the same idempotency key.
// A gym read that left before a write landed is dropped and read again (this._gymSeq).
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { bodyMap } from "../body.js";

// Shared by the gym*.js files (one script after the build, so one set of names).
const GL = solAppLogic;
// Sets not yet confirmed by Sol, kept across app restarts: [{ key, workout, exercise_id,
// weight, reps, exercise, at }].
const GYM_QUEUE_KEY = "sol-app:gym-queue";
// The workout this phone last reopened and when ({ workout, at }), for "Still going?".
export const GYM_REOPEN_KEY = "sol-app:gym-reopen";
export const GY = {
  fmt: (n) => Math.round(Number(n) || 0).toLocaleString("en-US"),
  kfmt: (n) => {
    const v = Math.round(Number(n) || 0);
    return v >= 10000 ? `${Math.round(v / 1000)}k` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v);
  },
  dur: (min) => {
    const m = Math.max(0, Math.round(Number(min) || 0));
    return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
  },
  icon: (name) => `<ha-icon icon="${name}" aria-hidden="true"></ha-icon>`,
  // "185 × 5", "BW × 12", "35 × L8 R10" (`sides` [left, right] for one side at a time).
  set: (w, r, sides = null) =>
    `${Number(w) > 0 ? `${GL.gymW(w)}` : "BW"} × ${sides ? `L${sides[0]} R${sides[1]}` : r}`,
  setSpoken: (w, r, sides = null) =>
    `${Number(w) > 0 ? `${GL.gymW(w)} pounds` : "bodyweight"} for ${sides ? `${sides[0]} left, ${sides[1]} right` : r}`,
  // The same from a set or queue entry ({ weight, reps, reps_left, reps_right }).
  setOf: (x) => GY.set(x?.weight, x?.reps, GL.gymSides(x)),
  setSpokenOf: (x) => GY.setSpoken(x?.weight, x?.reps, GL.gymSides(x)),
  // Drop sets. A set's place in words, from logic.js gymSetNos: "set 2", "drop after set 2".
  setNo: (no) => (no?.drop ? `drop after set ${no.n}` : `set ${no?.n}`),
  // "drop 20 × 7" for a drop (toasts and announcements), else "25 × 6".
  dropOf: (x) => `${GY.isDrop(x) ? "drop " : ""}${GY.setOf(x)}`,
  isDrop: (x) => x?.drop_of != null || Boolean(x?.drop_of_key) || Boolean(x?.drop),
  // "its drop", "its 2 drops".
  drops: (n) => (n === 1 ? "its drop" : `its ${n} drops`),
  // Minutes since a workout started (ISO), for one in progress.
  since: (iso) => {
    const t = Date.parse(iso || "");
    return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 60000)) : 0;
  },
};

export class GymMethods {
  // ---- Data -------------------------------------------------------------------------------

  _gymToday() {
    return this._data?.habit_day?.current_day || GL.habitDay?.() || GL.localIso();
  }

  // Reads `gym` when it is due (see the top of this file). Safe to call from a render.
  _gymEnsure({ force = false } = {}) {
    if (!this._hass) return;
    const s = (this._gymS ||= {});
    if (s.loading) return;
    if (s.missing && s.gen === this._connGen) return;
    // An "unknown command" while Home Assistant was still starting: ask again once it answers.
    if (s.unknownTemp && this._dashOkGen != null && this._dashOkGen === this._connGen) force = true;
    const stale = !s.at || Date.now() - s.at > 60_000 || (this._loadedAt && this._loadedAt > s.at + 1000);
    if (!force && s.data && !stale) return;
    if (!force && s.error && Date.now() - (s.failedAt || 0) < 15_000) return;
    this._gymLoad();
  }

  _gymLoad() {
    const s = (this._gymS ||= {});
    if (s.loading) return s.promise;
    s.loading = true;
    const seq = this._gymSeq || 0;
    s.promise = (async () => {
      let again = false;
      try {
        const data = await this._send({ type: "sol_habits/gym" });
        // A write landed while this read travelled: its answer is older than the screen.
        if ((this._gymSeq || 0) !== seq || this._gymOps?.length || this._gymFlushing) again = true;
        else {
          s.data = data || {};
          s.at = Date.now();
          this._gymQueueReconcile();
          // Start the set log read as soon as the backend is known to have it, so it is
          // normally ready before a workout or Progress → Gym opens (panel/gym-log.js; a no-op
          // without "set_log", and it reads again only by its own rules).
          this._gymLogEnsure?.();
          // The visit's jump to a workout in progress (panel/gym-live.js) gets its answer.
          this._gymAutoCheck?.();
        }
        s.error = null;
        s.missing = false;
        s.unknownTemp = false;
      } catch (error) {
        if (this._chatUnknown(error)) {
          if (this._dashOkGen != null && this._dashOkGen === this._connGen) {
            s.missing = true;
            s.gen = this._connGen;
            s.error = null;
          } else {
            s.unknownTemp = true;
            s.error = "Sol is still starting. Try again in a moment.";
          }
        } else s.error = this._errorMessage(error);
        s.failedAt = Date.now();
      } finally {
        s.loading = false;
        this._queueRender();
      }
      if (again && !this._gymOps?.length && !this._gymFlushing) return this._gymLoad();
      // A flush in progress: read again once it is done.
      if (again && this._gymFlushing) this._gymFlushing.then(() => this._gymLoad());
      return null;
    })();
    return s.promise;
  }

  // Drop sets: offered only when the API and the integration both take them (the `gym`
  // command's `features`). Without it nothing is recognised or sent, and no Drop pill is offered.
  _gymDrops() {
    return (this._gymS?.data?.features || []).includes("drop_sets");
  }

  // A set's own time (`performed_at`): only to an integration that forwards it (the Gym read's
  // `set_time`), and not again on a connection whose integration refused it anyway.
  _gymSetTime() {
    return (this._gymS?.data?.features || []).includes("set_time") && this._gymNoTimeGen !== this._connGen;
  }

  // The idempotency key a set on Sol was sent with, when this phone sent it and Sol's answer
  // proved which set it made (_gymSetIds); null otherwise.
  _gymKeyOf(setId) {
    for (const [key, id] of this._gymSetIds || []) if (id != null && id === setId) return key;
    return null;
  }

  _gymActive() {
    const a = this._gymS?.data?.active || null;
    if (!a) return null;
    // Sets still in the queue (sending, waiting for the connection, or refused and kept until the user
    // retries or discards them) are drawn first, in order, then the other ops on top.
    // A queued drop is drawn on its main set from the first frame (logic.js gymQueueParent).
    const q = GL.gymQueueFor(this._gymQueue(), a.id);
    const drops = this._gymDrops();
    // A change saved while the set was on its way (`after`) is drawn at once.
    const shown = (e) =>
      e.after ? { weight: e.after.weight, ...GL.gymRepsFields(e.after.reps, e.after.sides) } : e;
    const queued = q.map((e) => ({
      workout: a.id,
      op: "add",
      set: {
        id: `tmp-${e.key}`,
        exercise_id: e.exercise_id,
        weight: shown(e).weight,
        reps: shown(e).reps,
        reps_left: shown(e).reps_left ?? null,
        reps_right: shown(e).reps_right ?? null,
        drop_of: drops ? GL.gymQueueParent(e, q, this._gymSetIds) : null,
        waiting: e.state === "waiting",
        failed: e.state === "failed",
        qkey: e.key,
      },
      exercise: e.exercise,
    }));
    return GL.gymApply(a, [...queued, ...(this._gymOps || []).filter((o) => o.workout === a.id)]);
  }

  // ---- The set queue. Every set add goes through it: in order, one at a time, each with
  // its own idempotency key. Only a known refusal from Sol (logic.js gymSendError: a schema
  // error, "not found", a validation message) stops a set, and even then it stays on screen as
  // "Couldn't send" with Retry and Discard. Anything else (offline, a timeout, "Habit service is
  // temporarily unavailable", an unknown error) keeps it "Waiting to send" and sends it again
  // with the SAME key, backing off from 5 s to a minute, and when the app comes back to the
  // front. The queue is kept in localStorage (GYM_QUEUE_KEY), merged by key with what another
  // open copy of the app saved (the `storage` event too), so a closed app sends it on its next
  // open. Sets for a workout that is no longer in progress are never dropped without a tap: the
  // Gym page offers to add them to that workout (it still takes sets once finished) or to
  // discard them (_gymOrphans).

  _gymQueue() {
    if (!this._gymQ8) {
      this._gymQ8 = this._gymQueueStored();
      this._gymQueueListen();
    }
    return this._gymQ8;
  }

  // What localStorage holds. What was "sending" when it was saved is unconfirmed: it waits.
  _gymQueueStored() {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(GYM_QUEUE_KEY) || "[]");
    } catch (_) {
      saved = [];
    }
    return GL.gymQueueRestore(saved);
  }

  // Another copy of the app (a second tab, the web view and a browser) saved the queue: take its
  // entries in (by key) and send what is ours to send.
  _gymQueueListen() {
    if (this._gymQueueHeard || typeof window === "undefined") return;
    this._gymQueueHeard = (event) => {
      if (event.key !== GYM_QUEUE_KEY || !this._gymQ8) return;
      this._gymQ8 = GL.gymQueueMerge(this._gymQ8, this._gymQueueStored(), this._gymDropped);
      this._queueRender(true);
      if (!this._gymFlushing) this._gymFlush();
    };
    window.addEventListener("storage", this._gymQueueHeard);
  }

  _gymQueueSave(list) {
    // Merge with what is saved now (another copy may have added sets), never bringing back a
    // key this copy dropped (sent, or discarded by the user).
    const merged = GL.gymQueueMerge(list, this._gymQueueStored(), this._gymDropped);
    this._gymQ8 = merged;
    try {
      if (merged.length) localStorage.setItem(GYM_QUEUE_KEY, JSON.stringify(GL.gymQueueStore(merged)));
      else localStorage.removeItem(GYM_QUEUE_KEY);
    } catch (_) {
      /* storage blocked: the queue lasts for this session */
    }
  }

  // Takes keys out of the queue for good (sent, or discarded by the user).
  _gymQueueDrop(keys) {
    const set = new Set(keys);
    this._gymDropped ||= new Set();
    for (const k of set) this._gymDropped.add(k);
    this._gymQueueSave(this._gymQueue().filter((e) => !set.has(e.key)));
  }

  // Sets of a workout not yet confirmed: { sending, waiting, failed, unsent, total }. `unsent` is
  // waiting plus failed (Finish asks before going without them).
  _gymPending(wid = this._gymS?.data?.active?.id) {
    const q = GL.gymQueueFor(this._gymQueue(), wid);
    const waiting = q.filter((e) => e.state === "waiting").length;
    const failed = q.filter((e) => e.state === "failed").length;
    const ops = (this._gymOps || []).filter((o) => o.workout === wid).length;
    return {
      sending: q.length - waiting - failed + ops,
      waiting,
      failed,
      unsent: waiting + failed,
      total: q.length + ops,
    };
  }

  _gymEnqueue(entry) {
    this._gymQueueSave(GL.gymQueueAdd(this._gymQueue(), { ...entry, state: "sending", at: Date.now() }));
    this._gymSeq = (this._gymSeq || 0) + 1;
    this._queueRender(true);
    return this._gymFlush();
  }

  // Sends the queue in order through the write chain (_gymSerial), so a finish or a set change
  // never overtakes a set. Sends the workout in progress's sets, and those of a finished workout
  // the user chose to add them to (`adopt`). Stops at the first failure that isn't a refusal.
  async _gymFlush() {
    if (this._gymFlushing) return this._gymFlushing;
    const run = async () => {
      for (;;) {
        // A finish without the unsent sets is on its way: they are not sent meanwhile.
        if (this._busy.has("gym-finish")) break;
        const active = this._gymS?.data?.active;
        const e = this._gymQueue().find(
          (x) => (x.workout === active?.id || this._gymOrphans?.[x.workout]?.adopt) && x.state !== "failed",
        );
        if (!e) break;
        if (this._offline()) {
          this._gymQueueWait();
          break;
        }
        e.state = "sending";
        this._queueRender(true);
        // One side at a time sends both sides instead of reps; Sol works out the reps.
        const reps =
          e.reps_left != null && e.reps_right != null
            ? { reps_left: e.reps_left, reps_right: e.reps_right }
            : { reps: e.reps };
        // A drop names its main set by that set's key, or by its id when this phone no longer
        // knows the key (the app was reopened): one write either way. A main set Sol refused has
        // no key to name, so its drops go as ordinary sets (one the user discarded took the key off
        // them, _gymQueueDiscard).
        const dropKey =
          this._gymDrops() &&
          e.drop_of_key &&
          !this._gymQueue().some((x) => x.key === e.drop_of_key && x.state === "failed")
            ? e.drop_of_key
            : null;
        const dropOf = dropKey
          ? { drop_of_key: dropKey }
          : this._gymDrops() && !e.drop_of_key && e.drop_of != null
            ? { drop_of: e.drop_of }
            : {};
        // When the set was logged on the phone, so a set sent late (no signal in the gym, a retry)
        // keeps its real time; Sol clamps it between the workout's start and now.
        const when =
          Number.isFinite(e.at) && this._gymSetTime() ? { performed_at: new Date(e.at).toISOString() } : {};
        const msg = {
          type: "sol_habits/gym_set_add",
          workout_id: e.workout,
          exercise_id: e.exercise_id,
          weight: e.weight,
          ...reps,
          ...dropOf,
          ...when,
          idempotency_key: e.key,
        };
        let res;
        let error = null;
        // The workout as Sol last answered, taken when this send's turn comes, so the
        // answer shows which set the key created (logic.js gymSetFor). Only a first try can tell:
        // a resend whose first try landed adds nothing new.
        let prior = null;
        const first = !(this._gymTried ||= new Set()).has(e.key);
        this._gymTried.add(e.key);
        this._gymSending = e.key;
        try {
          res = await this._gymSerial(() => {
            prior = this._gymS?.data?.active || null;
            return this._send(msg);
          });
        } catch (err) {
          error = err;
        }
        this._gymSending = null;
        this._gymSeq = (this._gymSeq || 0) + 1;
        if (!error) {
          // The set's real id, or null when the answer can't prove which one it is. A resend
          // carrying a folded change can prove it too: a set that landed with the old numbers
          // does not match the new ones (gymSetFor checks them).
          const cur = this._gymQueue().find((x) => x.key === e.key) || e;
          const setId = first || cur.folded ? GL.gymSetFor(prior, res, cur) : null;
          (this._gymSetIds ||= new Map()).set(e.key, setId);
          // A folded change Sol may not have (its first try may have landed): the user is told.
          const after = cur.after || e.after || (cur.folded && !setId ? { folded: true } : null);
          this._gymQueueDrop([e.key]);
          this._gymTries = 0;
          if (res?.id && res.id === this._gymS?.data?.active?.id) this._gymTake(res);
          else if (res?.id) (this._gymPast ||= new Map()).set(res.id, { data: res, at: Date.now() });
          this._gymOrphanDone(e.workout);
          this._gymQueueAfter(e.key, setId, after);
          continue;
        }
        // The integration's strict schema refused performed_at (it predates it; Home Assistant
        // names the key: "extra keys not allowed @ data['performed_at']"): the set never reached
        // Sol. It goes again at once without it, with the same key, as a first try. Any other
        // invalid_format is a refusal of the set itself.
        if (
          when.performed_at &&
          error?.code === "invalid_format" &&
          /performed_at/.test(String(error?.message || ""))
        ) {
          this._gymNoTimeGen = this._connGen;
          this._gymTried.delete(e.key);
          continue;
        }
        this._gymQueueFold(e.key);
        if (this._offline() || GL.gymSendError(error) !== "refused") {
          this._gymQueueWait({ backoff: true });
          break;
        }
        // Sol refused it: it stays, marked "Couldn't send", with Retry and Discard.
        e.state = "failed";
        e.error = this._errorMessage(error);
        this._gymQueueSave([...this._gymQueue()]);
        this._gymFinishCancel();
        this._runFailed(`gym-set:${e.key}`, e.error, {
          failText: `Couldn't log ${e.exercise?.name || "the set"} ${GY.dropOf(e)}.`,
          retry: () => this._gymQueueRetry(e.key),
        });
      }
    };
    this._gymFlushing = run().finally(() => {
      this._gymFlushing = null;
      this._queueRender(true);
    });
    return this._gymFlushing;
  }

  // A queued set just reached Sol: the logger open on it ("tmp-<key>") moves to its real id, so
  // Save changes that set; a change saved while it was on its way is sent now. When the answer
  // can't prove which set it made, nothing is guessed: the editor closes and the user is told.
  _gymQueueAfter(key, setId, after) {
    const s = this._sheet?.kind === "gym-workout" ? this._sheet : null;
    const editing = s && s.edit === `tmp-${key}`;
    if (setId) {
      if (editing) s.edit = setId;
      if (after) this._gymUpdateSet(setId, after.weight, after.reps, after.sides);
      return;
    }
    if (editing) {
      s.edit = null;
      this._gymSetCur(s, s.cur, this._gymActive());
    }
    if (editing || after) this._showToast("The set was saved before your change. Tap it to change it again.");
  }

  // A send failed while the user saved a change to it (`after`): the change becomes the entry's own
  // numbers, so the retry (same key) carries it. Sol may already hold the first try (only its
  // answer lost): `folded` makes the retry prove the set by the new numbers or tell the user.
  _gymQueueFold(key) {
    const e = this._gymQueue().find((x) => x.key === key);
    if (!e?.after) return;
    const { weight, reps, sides } = e.after;
    Object.assign(e, { weight }, GL.gymRepsFields(reps, sides), { after: null, folded: true });
    this._gymQueueSave([...this._gymQueue()]);
  }

  // A refused set sent again (same key), or discarded by the user.
  _gymQueueRetry(key) {
    const e = this._gymQueue().find((x) => x.key === key);
    if (!e) return;
    e.state = "waiting";
    e.error = null;
    this._gymQueueSave([...this._gymQueue()]);
    this._gymTries = 0;
    this._gymQueueNext = 0;
    this._queueRender(true);
    this._gymFlush();
  }

  _gymQueueDiscard(key) {
    const e = this._gymQueue().find((x) => x.key === key);
    if (!e) return;
    // Its queued drops have no main set any more: they go as ordinary sets.
    for (const x of this._gymQueue()) if (x.drop_of_key === key) x.drop_of_key = null;
    this._gymQueueDrop([key]);
    this._haptic("light");
    this._showToast(`Not sent: ${e.exercise?.name || "set"} ${GY.dropOf(e)}`);
    this._queueRender(true);
  }

  // A set not yet sent, changed before it goes (the same key; it is sent with the new numbers).
  // `sides` [left, right] makes it one side at a time, null an ordinary set. A drop stays
  // a drop of the same main set.
  // A set that is on its way when the user saves a change keeps the change as
  // `after`; once Sol has the set and its id is proven, the change goes out as gym_set_update for
  // that id (_gymQueueAfter). Never a write with the "tmp-" id, never a second set.
  _gymQueueEdit(key, weight, reps, sides = null) {
    const e = this._gymQueue().find((x) => x.key === key);
    if (!e) return false;
    const r = Math.round(Number(reps));
    if (!GL.gymRepsOk(r, sides)) return this._showToast("Reps go from 1 to 200.");
    if (e.state === "sending") {
      e.after = { weight: GL.gymStep(weight, 0), reps: r, sides: sides ? [...sides] : null };
      this._gymQueueSave([...this._gymQueue()]);
      this._queueRender(true);
      return true;
    }
    e.after = null;
    e.weight = GL.gymStep(weight, 0);
    Object.assign(e, GL.gymRepsFields(r, sides));
    if (e.state === "failed") e.state = "waiting";
    this._gymQueueSave([...this._gymQueue()]);
    this._queueRender(true);
    if (!this._gymFlushing) this._gymFlush();
    return true;
  }

  // Marks the queued sets "waiting" (refused ones stay refused) and checks again every 5 s:
  // when online, it sends once the backoff (5 s, doubling to a minute) has passed.
  _gymQueueWait({ backoff = false } = {}) {
    for (const e of this._gymQueue()) if (e.state !== "failed") e.state = "waiting";
    this._gymQueueSave([...this._gymQueue()]);
    if (backoff) {
      this._gymTries = (this._gymTries || 0) + 1;
      this._gymQueueNext = Date.now() + GL.gymBackoff(this._gymTries - 1);
    }
    // A finish queued behind these sets is cancelled; Finish then offers to wait or go without.
    this._gymFinishCancel();
    this._queueRender(true);
    if (this._gymQueueTimer) return;
    this._gymQueueTimer = setInterval(() => {
      if (!this.isConnected || !this._gymQueue().some((e) => e.state !== "failed")) {
        clearInterval(this._gymQueueTimer);
        this._gymQueueTimer = null;
        return;
      }
      if (
        !this._offline() &&
        !this._gymFlushing &&
        document.visibilityState !== "hidden" &&
        Date.now() >= (this._gymQueueNext || 0)
      )
        this._gymFlush();
    }, 5_000);
  }

  // After a gym read: send the workout in progress's sets; sets of any other workout are looked
  // up (_gymOrphanCheck) and wait for the user's choice on the Gym page.
  _gymQueueReconcile() {
    const q = this._gymQueue();
    if (!q.length) return;
    const { keep, dropped: others } = GL.gymQueueClean(q, this._gymS?.data?.active?.id || null);
    for (const wid of new Set(others.map((e) => e.workout))) this._gymOrphanCheck(wid);
    if ((keep.length || others.length) && !this._gymFlushing) this._gymFlush();
  }

  // ---- Unsent sets of a workout no longer in progress (finished on another phone, ended after 4
  // idle hours, or removed). { [workoutId]: { state: "checking" | "found" | "gone" | "error",
  // name, adopt } }. The Habit API takes sets on a finished workout (services/gym.py add_set has
  // no finished check), so "Add them" replays them there with their own keys.
  _gymOrphanCheck(wid) {
    const o = (this._gymOrphans ||= {});
    if (o[wid] && o[wid].state !== "error") return;
    o[wid] = { state: "checking", name: null, adopt: false };
    this._send({ type: "sol_habits/gym_workout", workout_id: wid })
      .then((w) => {
        o[wid] = { state: "found", name: w?.name || "that workout", day: w?.habit_day || null, adopt: false };
        // Once per workout: the choice is on the Gym page.
        if (this._tab !== "plan" || this._planView !== "gym")
          this._showToast(`Unsent sets for ${o[wid].name} are waiting on the Gym page.`, {
            label: "Show",
            run: () => this._setTab("plan", "gym"),
          });
        (this._gymPast ||= new Map()).set(wid, { data: w, at: Date.now() });
      })
      .catch((error) => {
        const gone = /not found|no longer exists/i.test(this._errorMessage(error));
        o[wid] = { state: gone ? "gone" : "error", name: null, adopt: false };
      })
      .finally(() => this._queueRender(true));
  }

  _gymOrphanAdopt(wid) {
    const o = this._gymOrphans?.[wid];
    if (!o) return;
    o.adopt = true;
    for (const e of this._gymQueue()) if (e.workout === wid && e.state === "failed") e.state = "waiting";
    this._gymQueueSave([...this._gymQueue()]);
    this._gymTries = 0;
    this._gymQueueNext = 0;
    this._queueRender(true);
    this._gymFlush();
  }

  _gymOrphanDiscard(wid) {
    const keys = this._gymQueue()
      .filter((e) => e.workout === wid)
      .map((e) => e.key);
    this._gymQueueDrop(keys);
    delete this._gymOrphans?.[wid];
    this._showToast(`${keys.length} unsent set${keys.length === 1 ? "" : "s"} discarded`);
    this._queueRender(true);
  }

  // All of an adopted workout's sets went: say so, and read it and the page again.
  _gymOrphanDone(wid) {
    const o = this._gymOrphans?.[wid];
    if (!o?.adopt || this._gymQueue().some((e) => e.workout === wid)) return;
    delete this._gymOrphans[wid];
    this._showToast(`Added to ${o.name || "that workout"}`);
    this._gymLoad();
    this._gymReportsEnsure(true);
  }

  // The Gym page's card for each such workout.
  _gymOrphanCards() {
    const q = this._gymQueue();
    const active = this._gymS?.data?.active?.id || null;
    const out = [];
    for (const wid of new Set(q.filter((e) => e.workout !== active).map((e) => e.workout))) {
      const n = q.filter((e) => e.workout === wid).length;
      const o = this._gymOrphans?.[wid] || { state: "checking" };
      const sets = `${n} unsent set${n === 1 ? "" : "s"}`;
      const busy = q.some((e) => e.workout === wid && e.state === "sending");
      let body;
      if (o.state === "found" && o.adopt) body = `<p>${esc(`Adding ${sets} to ${o.name}…`)}</p>`;
      else if (o.state === "found")
        body = `<p>${esc(`${sets} on this phone ${n === 1 ? "belongs" : "belong"} to ${o.name}${o.day ? ` (${this._gymWhen(o.day)})` : ""}, which isn't in progress any more.`)}</p><div class="gy-stalebtns"><button class="btn small primary" data-act="gym" data-action="orphan-add" data-id="${esc(wid)}">${esc(`Add ${n} set${n === 1 ? "" : "s"} to ${o.name}`)}</button><button class="btn small danger" data-act="gym" data-action="orphan-discard" data-id="${esc(wid)}">Discard</button></div>`;
      else if (o.state === "gone")
        body = `<p>${esc(`${sets} on this phone ${n === 1 ? "belongs" : "belong"} to a workout that was removed, so ${n === 1 ? "it" : "they"} can't be added.`)}</p><div class="gy-stalebtns"><button class="btn small" data-act="gym" data-action="orphan-discard" data-id="${esc(wid)}">Dismiss</button></div>`;
      else if (o.state === "error")
        body = `<p>${esc(`${sets} on this phone ${n === 1 ? "is" : "are"} for a workout that couldn't be looked up.`)}</p><div class="gy-stalebtns"><button class="btn small" data-act="gym" data-action="orphan-check" data-id="${esc(wid)}">Try again</button></div>`;
      else body = `<p role="status">${esc(`${sets} on this phone: checking their workout…`)}</p>`;
      out.push(
        `<div class="card gy-card gy-stale gy-orphan${busy ? " busy" : ""}" role="group" aria-label="${esc(`Unsent sets`)}">${body}</div>`,
      );
    }
    return out.join("");
  }

  // The write chain: one gym write at a time, in the order asked.
  _gymSerial(fn) {
    const p = (this._gymQ || Promise.resolve()).then(fn, fn);
    this._gymQ = p.catch(() => {});
    return p;
  }

  _gymAreas() {
    return this._gymS?.data?.areas || GL.GYM_AREAS;
  }

  _gymDay(id) {
    return (this._gymS?.data?.day_types || []).find((d) => d.id === id) || null;
  }

  // A workout Sol answered with: the active one, or a finished one (it leaves the page's card).
  _gymTake(workout) {
    if (!workout || typeof workout !== "object" || !workout.id) return;
    const s = (this._gymS ||= {});
    s.data ||= {};
    if (!workout.finished_at) s.data.active = workout;
    else if (s.data.active?.id === workout.id) s.data.active = null;
    (this._gymPast ||= new Map()).set(workout.id, { data: workout, at: Date.now() });
  }

  // One write at a time (see the top of this file). Returns true when Sol accepted it.
  //   op       an optimistic op for the active workout (logic.js gymApply), drawn until the answer
  //   onResult the answer (most gym commands answer with the whole Workout)
  //   onFail   (error) => true to handle the failure itself (no toast)
  //   guard    () => a reason not to send after all, checked when the write's turn comes (Finish:
  //            a set still unsent); the write is then dropped with that reason as a toast
  _gymWrite(
    key,
    message,
    {
      op = null,
      failText = "Nothing was changed.",
      onResult = null,
      onFail = null,
      retry = null,
      haptic = null,
      guard = null,
    } = {},
  ) {
    if (this._offline()) {
      this._runFailed(key, `You're offline. ${failText}`, { raw: true, retry });
      return Promise.resolve(false);
    }
    this._gymOps ||= [];
    if (op) {
      this._gymOps.push(op);
      this._gymSeq = (this._gymSeq || 0) + 1;
    }
    this._busy.add(key);
    this._queueRender(true);
    const run = async () => {
      try {
        const stop = guard?.();
        if (stop) {
          if (op) this._gymOps = this._gymOps.filter((o) => o !== op);
          this._showToast(stop);
          return false;
        }
        const res = await this._send(message);
        if (op) this._gymOps = this._gymOps.filter((o) => o !== op);
        this._gymSeq = (this._gymSeq || 0) + 1;
        try {
          onResult?.(res);
        } catch (error) {
          console.error("Sol app: gym onResult failed", error);
        }
        if (haptic) this._haptic(haptic);
        return true;
      } catch (error) {
        if (op) this._gymOps = this._gymOps.filter((o) => o !== op);
        this._gymSeq = (this._gymSeq || 0) + 1;
        const handled = (() => {
          try {
            return onFail?.(error) === true;
          } catch (_) {
            return false;
          }
        })();
        if (!handled) this._runFailed(key, this._errorMessage(error), { failText, retry });
        return false;
      } finally {
        this._busy.delete(key);
        this._queueRender(true);
      }
    };
    return this._gymSerial(run);
  }

  // The exercise catalog with `last` per exercise, read once per app session and after a
  // workout is finished or an exercise added (its `last` values change then).
  _gymCatalogEnsure(force = false) {
    const c = (this._gymCat ||= {});
    if (c.loading || (!force && c.items && Date.now() - c.at < 30 * 60_000)) return c.promise;
    c.loading = true;
    c.promise = this._send({ type: "sol_habits/gym_exercises" })
      .then((items) => {
        c.items = Array.isArray(items) ? items : items?.exercises || [];
        c.at = Date.now();
        c.error = null;
      })
      .catch((error) => {
        c.error = this._errorMessage(error);
      })
      .finally(() => {
        c.loading = false;
        this._queueRender(true);
      });
    return c.promise;
  }

  _gymCatalog() {
    return this._gymCat?.items || [];
  }

  _gymExercise(id) {
    return this._gymCatalog().find((e) => e.id === id) || null;
  }

  // gym_reports, cached a minute: Plan → Gym's Personal records and the finished-workout sheet's
  // records fallback (logic.js gymRecordsIn). Progress → Gym reads the set log instead.
  _gymReportsEnsure(force = false) {
    const r = (this._gymRep ||= {});
    if (this._gymS?.missing) return null;
    if (r.loading || (!force && r.data && Date.now() - r.at < 60_000 && !(this._gymS?.at > r.at)))
      return r.promise;
    if (!force && r.error && Date.now() - (r.failedAt || 0) < 15_000) return null;
    r.loading = true;
    r.promise = this._send({ type: "sol_habits/gym_reports", weeks: 12 })
      .then((data) => {
        r.data = data || {};
        r.at = Date.now();
        r.error = null;
      })
      .catch((error) => {
        r.error = this._errorMessage(error);
        r.failedAt = Date.now();
      })
      .finally(() => {
        r.loading = false;
        this._queueRender(true);
      });
    return r.promise;
  }

  // ---- The page (Plan → Gym), top to bottom. Section names start "gym-".

  _renderGym() {
    this._gymEnsure();
    const s = this._gymS || {};
    if (s.missing) return this._sec("gym-missing") + this._gymMissingCard();
    const g = s.data;
    if (!g) {
      if (s.error) {
        return `${this._sec("gym-error")}<div class="card gy-card gy-state" role="group" aria-labelledby="gy-err-t"><h3 id="gy-err-t">Gym didn't load</h3><p>${esc(GL.sentence(s.error))}</p><button class="btn primary" data-act="gym" data-action="reload">${GY.icon("mdi:refresh")}Try again</button></div>`;
      }
      const row = (w) =>
        `<div class="row skel-row"><span class="skel dot"></span><div class="main"><span class="skel line" style="width:${w}%"></span><span class="skel line half"></span></div></div>`;
      return `${this._sec("gym-loading")}<div class="gy-skel" role="status" aria-label="Loading Gym"><div class="gy-days">${[0, 1, 2].map(() => `<div class="gy-day skel-tile"><span class="skel line big"></span><span class="skel line half"></span></div>`).join("")}</div><div class="card list gy-card">${[66, 48, 58].map(row).join("")}</div></div>`;
    }
    this._gymReportsEnsure();
    let html = "";
    const active = this._gymActive();
    if (active) html += this._sec("gym-active") + this._gymActiveCard(active);
    const orphans = this._gymOrphanCards();
    if (orphans) html += this._sec("gym-orphans") + orphans;
    html += this._sec("gym-start") + this._gymStartRow(g, active);
    const recent = (g.recent || []).filter((w) => w.finished_at);
    if (!recent.length && !active) {
      html += `${this._sec("gym-empty")}<div class="card gy-card gy-state gy-empty"><h3>No workouts yet</h3><p>Pick a day above to start your first one. Sets you log show up here, with records and a heat map of what you worked.</p></div>`;
    } else {
      html += this._sec("gym-week") + this._gymWeekCard(recent);
      html += this._sec("gym-recent") + this._gymRecent(recent);
      html += this._sec("gym-records") + this._gymRecords();
    }
    html += this._sec("gym-reports") + this._gymReportRows();
    return html;
  }

  _gymMissingCard() {
    return `<div class="card gy-card gy-state" role="group" aria-labelledby="gy-miss-t"><h3 id="gy-miss-t">The gym backend isn't installed yet</h3><p>This app is newer than the Sol server. Workouts can be logged once the Gym update is installed there.</p></div>`;
  }

  // A workout in progress: its name, time running, sets so far, the rest timer, Continue. Left
  // behind (no set for 3 hours, or an earlier Sol day; logic.js gymStale) it asks "Still going?"
  // with Finish (it ends at the last set) and Discard instead.
  _gymActiveCard(w) {
    this._gymTickOn();
    const from = this._gymClockFrom(w);
    const min = GY.since(from);
    const sets = w.set_count || 0;
    const stale = this._gymStaleOf(w);
    const rest = this._gymRestChip(w, null);
    const spoken = `${w.name}, in progress, ${GY.dur(min)}, ${sets} set${sets === 1 ? "" : "s"}${stale ? ", still going?" : ""}. Continue`;
    const card = `<button class="card gy-card gy-live sticker c-pink${stale ? " stale" : ""}" data-act="gym" data-action="open" aria-label="${esc(spoken)}">
      <span class="gy-livedot" aria-hidden="true"></span>
      <span class="gy-livemain"><span class="gy-liveeb">${stale ? "Still going?" : "In progress"}</span><b>${esc(w.name || "Workout")}</b><small><span data-gy-since="${esc(from)}">${GY.dur(min)}</span> · ${sets} set${sets === 1 ? "" : "s"}${w.volume ? ` · ${GY.fmt(w.volume)}&nbsp;lb` : ""}</small>${rest}</span>
      <span class="gy-livego">Continue${GY.icon("mdi:arrow-right")}</span></button>`;
    return stale ? card + this._gymStaleActs(w, "page") : card;
  }

  // Whether the workout in progress looks left behind (see _gymActiveCard).
  _gymStaleOf(w) {
    if (!w) return false;
    const r = this._gymRestLoad();
    const lastLocal = r?.workout === w.id && r.lastSetAt ? new Date(r.lastSetAt).toISOString() : null;
    const reopened = this._gymReopenedAt(w.id);
    return GL.gymStale(w, {
      now: Date.now(),
      today: this._gymToday(),
      lastSetAt: lastLocal,
      reopenedAt: reopened,
    }).stale;
  }

  // When this phone reopened the workout (localStorage GYM_REOPEN_KEY): a reopen is activity.
  _gymReopenedAt(wid) {
    try {
      const r = JSON.parse(localStorage.getItem(GYM_REOPEN_KEY) || "null");
      return r && r.workout === wid ? Number(r.at) || null : null;
    } catch (_) {
      return null;
    }
  }

  // Where a workout's clock counts from: the moment this phone reopened it (a reopened workout
  // read "42 h" from its first start), else Sol's reopen time when it sends one, else its start.
  _gymClockFrom(w) {
    if (!w) return "";
    const at = this._gymReopenedAt(w.id);
    if (at) return new Date(at).toISOString();
    return w.reopened_at || w.started_at || "";
  }

  _gymStaleActs(w, where) {
    const busy = this._busy.has("gym-finish") || this._busy.has("gym-discard");
    const sets = w.set_count || 0;
    return `<div class="gy-stale${where === "sheet" ? " in-sheet" : ""}" role="group" aria-label="Still going?"><p>${where === "sheet" ? "<b>Still going?</b> " : ""}No set for a while${sets ? "" : ", and nothing logged"}.</p><div class="gy-stalebtns">${sets ? `<button class="btn small primary" data-act="gym" data-action="finish-stale"${busy ? " disabled" : ""}>${GY.icon("mdi:flag-checkered")}Finish (ends at your last set)</button>` : ""}<button class="btn small danger" data-act="gym" data-action="discard"${busy ? " disabled" : ""}>Discard</button></div></div>`;
  }

  // Start a workout: the rotation as day cards (the suggested next one first, "Next up"), then
  // Custom workout and Edit days. While a workout is in progress the cards are dimmed and say so.
  _gymStartRow(g, active) {
    const days = this._gymStartOrder(g);
    const areas = this._gymAreas();
    const off = Boolean(active);
    const busy = this._busy.has("gym-start");
    const cards = days
      .map((d) => {
        const next = d.id === g.next_day_type_id && d.in_rotation !== false;
        const line = GL.gymFocusLine(d.focus);
        const load = d.muscles?.length
          ? Object.fromEntries(d.muscles.map((m) => [m, 1]))
          : GL.gymFocusLoad(d.focus, areas);
        const spoken = `${d.name}${next ? ", next up" : ""}${d.in_rotation === false ? ", out of the rotation" : ""}. ${line || "No focus set"}. Start`;
        return `<button class="gy-day${next ? " next" : ""}${d.in_rotation === false ? " out" : ""}" data-act="gym" data-action="start" data-day="${esc(d.id)}" aria-label="${esc(spoken)}"${off || busy ? ' aria-disabled="true"' : ""}>
          ${next ? `<span class="gy-nextup">Next up</span>` : d.in_rotation === false ? `<span class="gy-nextup quiet">Not in rotation</span>` : ""}
          <span class="gy-dayname">${esc(d.name)}</span>${bodyMap({ load, size: "xs", mode: "focus", label: "" })}<span class="gy-dayfocus">${esc(line || "No focus set")}</span></button>`;
      })
      .join("");
    const custom = `<button class="gy-day gy-dayx" data-act="gym" data-action="start" data-day="" aria-label="Custom workout: any exercises, no day. Start"${off || busy ? ' aria-disabled="true"' : ""}><span class="gy-dayic">${GY.icon("mdi:shuffle-variant")}</span><span class="gy-dayname">Custom</span><span class="gy-dayfocus">Any exercises</span></button>`;
    const edit = `<button class="gy-day gy-dayx gy-dayedit" data-act="gym" data-action="days" aria-label="Edit days: rename, reorder, focus areas"><span class="gy-dayic">${GY.icon("mdi:pencil")}</span><span class="gy-dayname">Edit days</span><span class="gy-dayfocus">Order, focus</span></button>`;
    const note = off
      ? `<p class="gy-startnote">${GY.icon("mdi:information-outline")}Finish or discard the workout in progress to start another.</p>`
      : "";
    return `<h2 class="gy-h">Start a workout${days.length ? `<span class="count">${days.filter((d) => d.in_rotation !== false).length}-day rotation</span>` : ""}</h2>${note}<div class="gy-days${off ? " off" : ""}" role="group" aria-label="Start a workout">${cards}${custom}${edit}</div>`;
  }

  // The start cards keep the order this Gym visit opened with (the suggested day first).
  // A finish moves "Next up" to another card in its place instead of shuffling the cards under a
  // finger; the next visit (or saved Edit days, the user's own reorder) puts the new next day first.
  _gymStartOrder(g) {
    const days = GL.gymDayOrder(g.day_types || [], g.next_day_type_id);
    const key = `${this._visitSeq || 0}|${this._gymDaysRev || 0}`;
    const v = this._gymStartV;
    if (!v || v.key !== key) {
      this._gymStartV = { key, ids: days.map((d) => d.id) };
      return days;
    }
    const at = new Map(v.ids.map((id, i) => [id, i]));
    const known = days.filter((d) => at.has(d.id)).sort((a, b) => at.get(a.id) - at.get(b.id));
    return [...known, ...days.filter((d) => !at.has(d.id))];
  }

  // This week: three stickers and the seven candy bars (volume by day).
  _gymWeekCard(recent) {
    const w = GL.gymWeek(recent, this._gymToday());
    const stat = (v, unit, label, c) =>
      `<div class="gy-stat sticker c-${c}"><b>${v}<small>${unit}</small></b><span>${label}</span></div>`;
    const time = w.minutes >= 60 ? `${Math.floor(w.minutes / 60)}h ${w.minutes % 60}m` : `${w.minutes}m`;
    // "Last 7 days": the dashboards and reports count Monday weeks; this card is a rolling
    // seven days, so it says so instead of "This week".
    return `<h2 class="gy-h">Last 7 days</h2><div class="card gy-card gy-week">
      <div class="gy-stats">${stat(w.sessions, "", w.sessions === 1 ? "workout" : "workouts", "mint")}${stat(GY.kfmt(w.volume), " lb", "volume", "pink")}${stat(time, "", "lifting", "sky")}</div>
      ${this._gymBars(w.days)}</div>`;
  }

  // Seven bars, the last today; an empty today is a dashed slot.
  _gymBars(days, { mini = false } = {}) {
    const max = Math.max(...days.map((d) => d.volume), 1);
    const letter = (iso) =>
      new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: mini ? "narrow" : "short" });
    const spoken = days
      .map(
        (d) =>
          `${letter(d.iso)} ${d.volume ? `${GY.fmt(d.volume)} pounds` : d.today ? "nothing yet" : "rest"}`,
      )
      .join(", ");
    const cols = days
      .map((d) => {
        const h = d.volume ? Math.max(12, Math.round((100 * d.volume) / max)) : 0;
        const bar = d.volume
          ? `<i class="gy-bar c-pink" style="height:${h}%"></i>`
          : d.today
            ? `<i class="gy-bar plan"></i>`
            : `<i class="gy-bar rest"></i>`;
        const top = mini ? "" : `<span class="gy-bv">${d.volume ? GY.kfmt(d.volume) : ""}</span>`;
        return `<span class="gy-col${d.today ? " today" : ""}">${top}<span class="gy-track">${bar}</span><span class="gy-bl">${letter(d.iso)}</span></span>`;
      })
      .join("");
    return `<div class="gy-bars${mini ? " mini" : ""}" role="img" aria-label="Volume by day, last 7 days: ${esc(spoken)}">${cols}</div>`;
  }

  _gymWhen(iso) {
    return GL.relativeDay(iso, this._gymToday());
  }

  _gymRecent(recent) {
    const rows = recent
      .slice(0, 6)
      .map((w) => this._gymWorkoutRow(w))
      .join("");
    const all = `<button class="row gy-allrow" data-act="gym" data-action="history">${GY.icon("mdi:history")}<div class="main"><div class="title">All workouts</div><div class="sub">By month</div></div><ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
    return `<h2 class="gy-h">Recent workouts</h2><div class="card list gy-card">${rows}${all}</div>`;
  }

  // One finished workout as a row (Recent, All workouts): a calendar sticker, its name, when, time,
  // sets and volume; "Finished automatically" when the server ended it after 4 idle hours.
  _gymWorkoutRow(w) {
    const d = new Date(`${w.habit_day}T12:00:00`);
    const wd = d.toLocaleDateString("en-US", { weekday: "short" });
    const sub = `${this._gymWhen(w.habit_day)} · ${GY.dur(w.minutes)} · ${w.set_count || 0} set${w.set_count === 1 ? "" : "s"}${w.volume ? ` · ${GY.fmt(w.volume)} lb` : ""}`;
    const auto = w.auto_finished ? `<span class="dchip quiet gy-auto">Finished automatically</span>` : "";
    return `<button class="row gy-wo" data-act="gym" data-action="past" data-id="${esc(w.id)}" data-name="${esc(w.name || "")}" aria-label="${esc(`${w.name}, ${sub}${w.auto_finished ? ", finished automatically" : ""}. Open`)}"><span class="gy-cal" aria-hidden="true"><small>${esc(wd)}</small><b>${d.getDate()}</b></span><div class="main"><div class="title">${esc(w.name || "Workout")}</div><div class="sub">${esc(sub)}</div>${auto}</div><ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
  }

  // Personal records from gym_reports, newest first; the last week's are marked New.
  _gymRecords() {
    const r = this._gymRep || {};
    const head = `<h2 class="gy-h">Personal records</h2>`;
    if (!r.data) {
      if (r.error)
        return `${head}<div class="card gy-card gy-none">Records didn't load. <button class="link-inline" data-act="gym" data-action="reports-retry">Try again</button></div>`;
      return `${head}<div class="card gy-card gy-none" role="status">Loading records…</div>`;
    }
    const list = [...(r.data.records || [])].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5);
    if (!list.length)
      return `${head}<div class="card gy-card gy-none">No records yet. They appear after a few workouts.</div>`;
    const week = GL.addDays(this._gymToday(), -6);
    const rows = list
      .map((x) => {
        const name = x.exercise?.name || x.exercise || "Exercise";
        const isNew = x.date >= week;
        return `<div class="row gy-pr"><span class="gy-medal${isNew ? " new" : ""}" aria-hidden="true">${GY.icon("mdi:trophy")}</span><div class="main"><div class="title">${esc(name)}</div><div class="sub">${esc(this._gymRecordKind(x.kind))} · ${esc(this._gymWhen(x.date))}</div></div><span class="gy-prv">${isNew ? `<span class="dchip c-sun">New</span>` : ""}<b>${esc(GY.setOf(x))}</b></span></div>`;
      })
      .join("");
    return `${head}<div class="card list gy-card">${rows}</div>`;
  }

  _gymRecordKind(kind) {
    return (
      {
        weight: "Heaviest",
        heaviest: "Heaviest",
        e1rm: "Best estimated max",
        reps: "Rep record",
        volume: "Most volume",
      }[kind] || (kind ? GL.gymName(kind) : "Record")
    );
  }

  // Reports live in Progress → Gym (Explorer, gym-explorer.js): one row that opens it. Without
  // the set log that page says Sol needs an update, and so does this row.
  _gymReportRows() {
    return `<div class="card list gy-card gy-reps"><button class="row gy-rep" data-act="gym" data-action="reports">${GY.icon("mdi:chart-line")}<div class="main"><div class="title">Reports · in Progress</div><div class="sub">${this._gymHasLog() ? "Muscles, lifts and records" : "Needs a Sol update"}</div></div><ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button></div>`;
  }

  // The Reports row (and the preview's ?open=gym-reports): Progress → Gym, where it was left.
  _gymOpenReports() {
    this._setTab("progress", { sub: "gym" });
  }

  // "Nov 9" for a Sol day (the workout view's last-time dates, numbers to beat).
  _gymShort(iso) {
    if (!iso) return "";
    return new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  }

  // ---- Dashboards. _gymDash: what the dashboards show, from the dashboard payload's `gym`
  // (always loaded with the dashboard) or, with an older backend that doesn't send it, from the
  // Gym read. { active, next, week: { workouts, sets, minutes }, last } or null (no Gym).
  // `week` is the last 7 Sol days in both branches (as the backend counts `gym.week`), so the
  // number never changes just because the Gym page was opened.
  _gymDash() {
    const s = this._gymS || {};
    const g = s.data;
    const own = this._data?.gym;
    // The phone's own copy wins while it is fresher (a set just logged, a workout just finished).
    if (g && (!own || (s.at && s.at > (this._loadedAt || 0)))) {
      const active = this._gymActive();
      const nd = this._gymDay(g.next_day_type_id);
      const done = (g.recent || []).filter((x) => x.finished_at);
      return {
        active: active
          ? {
              id: active.id,
              name: active.name,
              started_at: active.started_at,
              set_count: active.set_count || 0,
              minutes: GY.since(this._gymClockFrom(active)),
            }
          : null,
        next: nd ? { id: nd.id, name: nd.name, focus: nd.focus || [], muscles: nd.muscles || [] } : null,
        week: ((x) => ({ workouts: x.sessions, sets: x.sets, minutes: x.minutes }))(
          GL.gymWeek(done, this._gymToday()),
        ),
        last: done[0] ? { id: done[0].id, name: done[0].name, habit_day: done[0].habit_day } : null,
      };
    }
    if (own && typeof own === "object") {
      return {
        active: own.active || null,
        next: own.next_day_type || null,
        week: {
          workouts: Number(own.week?.workouts) || 0,
          sets: Number(own.week?.sets) || 0,
          minutes: Number(own.week?.minutes) || 0,
        },
        last: own.last || null,
      };
    }
    return null;
  }

  // _gymGlance: Gym on the Plan dashboard's tile and the Progress dashboard's row (panel/plan.js
  // _gymGlanceLine): { text, value, sub } in plain words ("5", "last 7 days · Push next").
  _gymGlance() {
    if (!this._data?.gym || this._gymQueue().length) this._gymEnsure();
    const s = this._gymS || {};
    if (s.missing && !this._data?.gym) return { text: "Not installed yet" };
    const g = this._gymDash();
    if (!g) return { text: s.error ? "Didn't load" : "Loading…" };
    if (g.active) {
      const n = Number(g.active.set_count) || 0;
      const sets = `${n} set${n === 1 ? "" : "s"}`;
      // The tile: "3" over "sets · in progress".
      return {
        text: `${g.active.name || "Workout"} in progress · ${sets}`,
        value: String(n),
        sub: `${n === 1 ? "set" : "sets"} · in progress`,
        live: true,
      };
    }
    const n = g.week.workouts;
    const next = g.next?.name ? `${g.next.name} next` : "";
    return {
      text: `${n ? `${n} in the last 7 days` : "None in the last 7 days"}${next ? ` · ${next}` : ""}`,
      value: String(n),
      sub: ["last 7 days", next].filter(Boolean).join(" · "),
    };
  }

  // ---- Taps (data-act="gym", panel/events.js), and the fields (gym-*) and forms (gym*).
  _gymAct(d, el = null, event = null) {
    if (el?.getAttribute?.("aria-disabled") === "true") {
      if (d.action === "start" && this._gymActive()) return this._gymOpenWorkout();
      return;
    }
    // Explorer (panel/gym-explorer.js): Progress → Gym with the set log, and its sheets.
    if (String(d.action || "").startsWith("x-")) return this._gymXAct(d, el);
    switch (d.action) {
      case "reload":
        return this._gymLoad();
      case "reports-retry":
        return this._gymReportsEnsure(true);
      case "start":
        return this._gymStart(d.day || null);
      case "open":
        return this._gymOpenWorkout();
      case "past":
        return this._gymOpenPast(d.id, { name: el?.dataset?.name || "" });
      case "history":
        return this._gymOpenHistory();
      case "orphan-add":
        return this._gymOrphanAdopt(d.id);
      case "orphan-discard":
        return this._gymOrphanDiscard(d.id);
      case "orphan-check":
        if (this._gymOrphans) delete this._gymOrphans[d.id];
        return this._gymOrphanCheck(d.id);
      case "history-more":
        return this._gymHistoryMore();
      case "days":
        return this._gymOpenDays();
      case "reports":
        return this._gymOpenReports();
      case "muscle":
        return this._gymTapMuscle(d.m, el);
    }
    if (this._gymWorkoutAct(d, el, event)) return;
    if (this._gymDaysAct(d, el, event)) return;
  }

  _gymInput(t, event) {
    if (t.name === "gym-xq") return this._gymXSearch(t, event);
    if (this._gymWorkoutInput(t, event)) return;
    this._gymDaysInput(t, event);
  }

  _gymSubmit(form) {
    if (form.dataset.form === "gym-quick") return this._gymQuick(form);
    if (form.dataset.form === "gym-custom") return this._gymSaveCustom(form);
    if (form.dataset.form === "gym-days") return this._gymSaveDays();
  }

  // A muscle tapped on a large body picture: its name and number under the picture (the
  // caption is a live region, so VoiceOver reads it too). Tapping it again hides it.
  _gymTapMuscle(m, el) {
    const host = el?.closest?.("[data-bm-host]");
    const key = host?.dataset.bmHost || "page";
    this._gymTapped = this._gymTapped?.key === key && this._gymTapped.m === m ? null : { key, m };
    this._haptic("selection");
    this._queueRender(true);
  }

  // What a muscle's number says (the same words everywhere): with `split` (the sets of one
  // workout, logic.js gymLoadSplit) "4 sets +2 helping", where "sets" are sets with it as a main
  // muscle; without (a report's weighted load) a whole "load" number, never a fraction of a set.
  _gymMuscleText(m, load, split = null) {
    if (split) return GL.gymSetsText(split[m]);
    const v = Math.round(Number(load?.[m]) || 0);
    return Number(load?.[m]) > 0 ? `load ${Math.max(1, v)}` : "not worked";
  }

  // The one-line key under a ranked list, for its kind of number.
  _gymSetsKey(split) {
    return split
      ? `<p class="gy-key">“Sets” count sets where it is a main muscle; “helping” where it assists.</p>`
      : `<p class="gy-key">Load: 1 for each set where it is a main muscle, ½ where it helps.</p>`;
  }

  // The caption under a large picture for the tapped muscle, from the same load it draws.
  _gymMuscleCaption(key, load, split = null) {
    const t = this._gymTapped?.key === key ? this._gymTapped.m : null;
    const text = t
      ? `${GL.gymName(t)}: ${this._gymMuscleText(t, load, split)}`
      : "Tap a muscle for its number.";
    return `<p class="gy-cap${t ? " on" : ""}" role="status">${esc(text)}</p>`;
  }

  // A ranked list of the most-used muscles: the picture's information in words and bars. Bars
  // are coloured by the same heat steps as the picture (`scale`, logic.js gymHeat).
  _gymRankList(load, n = 6, { split = null, scale = "rel" } = {}) {
    const top = GL.gymRanked(load, n);
    if (!top.length) return `<p class="gy-none gy-rank0">Nothing logged yet.</p>`;
    const max = top[0].value || 1;
    const lv = GL.gymHeat(load, scale);
    return `<ol class="gy-rank">${top
      .map(
        (x, i) =>
          `<li><span class="gy-rn">${i + 1}</span><span class="gy-rname">${esc(GL.gymName(x.muscle))}</span><span class="gy-rbar" aria-hidden="true"><i class="h${lv[x.muscle] || 1}" style="width:${Math.max(6, Math.round((100 * x.value) / max))}%"></i></span><span class="gy-rv">${esc(this._gymMuscleText(x.muscle, load, split))}</span></li>`,
      )
      .join("")}</ol>${this._gymSetsKey(split)}`;
  }

  // ---- Sheets (panel/sheets.js routes every "gym-*" kind here).
  _renderGymSheet() {
    const s = this._sheet;
    if (s.kind === "gym-workout") return this._gymWorkoutSheet(s);
    // A workout opened from Explorer's lift page: a Back link to it on top.
    // As a page with the shell's header, Back is the header's: no link in the body.
    if (s.kind === "gym-summary")
      return (
        (s.back && !this._pageHasHead(s) ? this._gymXBackLink(s, this._gymModel()) : "") +
        this._gymSummarySheet(s)
      );
    if (s.kind === "gym-days") return this._gymDaysSheet(s);
    if (s.kind === "gym-history") return this._gymHistorySheet(s);
    if (s.kind?.startsWith("gym-x-")) return this._gymXSheet(s);
    return `<h3 id="sheet-title">Gym</h3><div class="actions"><button class="btn" data-act="close">Close</button></div>`;
  }

  // ---- All workouts (sheet kind "gym-history"): gym_history newest first, grouped by
  // month, 30 at a time; "Show earlier" reads the next page up to the oldest day shown (workouts
  // already listed from that day are skipped by id). Each row opens the past-workout view.
  _gymOpenHistory() {
    this._gymHist ||= { items: [], done: false, loading: false, error: null };
    if (!this._gymHist.items.length || Date.now() - (this._gymHist.at || 0) > 60_000) {
      this._gymHist = { items: [], done: false, loading: false, error: null };
      this._gymHistoryMore();
    }
    // A page: "‹ Gym · All workouts"; a workout opened from it comes back here.
    this._openSheet({ kind: "gym-history", page: { back: "Gym", title: "All workouts" } });
  }

  _gymHistoryMore() {
    const h = (this._gymHist ||= { items: [], done: false, loading: false, error: null });
    if (h.loading || h.done) return;
    const PAGE = 30;
    const oldest = h.items[h.items.length - 1];
    h.loading = true;
    h.error = null;
    this._queueRender(true);
    this._send({ type: "sol_habits/gym_history", limit: PAGE, ...(oldest ? { to: oldest.habit_day } : {}) })
      .then((list) => {
        const seen = new Set(h.items.map((w) => w.id));
        const fresh = (Array.isArray(list) ? list : []).filter((w) => w && w.id && !seen.has(w.id));
        h.items.push(...fresh);
        // A short page, or one with nothing new: that was the oldest.
        if (!Array.isArray(list) || list.length < PAGE || !fresh.length) h.done = true;
        h.at = Date.now();
      })
      .catch((error) => {
        h.error = this._errorMessage(error);
      })
      .finally(() => {
        h.loading = false;
        this._queueRender(true);
      });
  }

  _gymHistorySheet(s = this._sheet) {
    const h = this._gymHist || {};
    const paged = this._pageHasHead(s);
    // A workout opened from the list is a view of this page: Back returns to the list where it
    // was left (the shell keeps each view's scroll), "‹ All workouts" and the workout's name.
    if (paged && s.view === "past" && s.past) {
      s.past.page = s.page;
      s.page.back = "All workouts";
      s.page.view = `past:${s.past.id}`;
      s.page.action = null;
      s.page.title = s.past.name || "Workout";
      s.page.sub = "";
      const html = this._gymSummarySheet(s.past);
      s.page.onBack = () => {
        s.view = "list";
        s.past = null;
      };
      return html;
    }
    if (paged) {
      s.view = "list";
      s.page.back = "Gym";
      s.page.title = "All workouts";
      s.page.sub = "";
      s.page.view = "list";
      // Back lands on Plan → Gym (a plain close when that is the screen under the page).
      const onGym = this._tab === "plan" && this._planView === "gym";
      s.page.onBack = onGym
        ? null
        : () => {
            this._closeSheet({ dismissed: true });
            this._planGo("gym");
          };
    }
    const groups = GL.gymByMonth(h.items || []);
    const body = groups
      .map(
        (g) =>
          `<div class="eyebrow gy-eb">${esc(g.label)}<span class="count">${g.items.length}</span></div><div class="card list gy-card gy-hist">${g.items.map((w) => this._gymWorkoutRow(w)).join("")}</div>`,
      )
      .join("");
    let foot;
    if (h.error)
      foot = `<div class="gy-none">${esc(GL.sentence(h.error))} <button class="link-inline" data-act="gym" data-action="history-more">Try again</button></div>`;
    else if (h.loading) foot = `<div class="gy-none" role="status">Loading…</div>`;
    else if (!h.items?.length) foot = `<div class="gy-none">No finished workouts yet.</div>`;
    else if (!h.done)
      foot = `<button class="btn gy-more" data-act="gym" data-action="history-more">Show earlier</button>`;
    else foot = `<p class="gy-none gy-end">That's every workout.</p>`;
    if (paged) return `<div class="gy-hpage">${body}${foot}</div>`;
    return `<h3 id="sheet-title">All workouts</h3>${body}${foot}<div class="actions"><button class="btn" data-act="close">Close</button></div>`;
  }
}
