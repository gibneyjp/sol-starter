// Gym: the workout on the phone as two kinds of page:
//   - the overview (the sheet's view "log"): the page header, the counts and the tally, then one
//     compact row per lift (its muscle icon, its name and one line: done in mint with its summary,
//     the lift the user is on in pink with Continue, the others plain with what there is to beat), Add a
//     lift, Finish, and below them the quick line, the body picture, the note and Discard. Edit
//     turns the rows' trailing side into up, down and Remove.
//   - the lift page (view "lift"): a header (back to the lifts, "2 of 5", the workout's time and a
//     dot per lift), the lift's name with a muscle tile for each main muscle and smaller ones for
//     the helping muscles, To beat, today's sets large, and the logger laid out in the page: the
//     set line, the rest timer, weight and reps, Log set and Same, then Done and Next lift at the
//     bottom. The logger is the page's own bottom band (sticky, flush with the page, no rounded
//     top or shadow), so a new set row never moves Log set.
// Done marks the lift done and goes straight on to the next lift that is not done (forward page
// motion); with none left it returns to the overview, where Finish and Add a lift are. Next lift
// moves on to the next lift after this one that is not done, without marking it (a machine is
// taken; the user comes back to it from the overview); after the last it is All lifts.
// Desktop keeps two panes (gym-workout.js). Methods are mixed into SolAppPanel; `this` is
// the panel. Taps are data-act="gym" actions starting "l-", sent here by _gymWorkoutAct.

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { solGymStats } from "../gym-stats.js";
import { bodyMap, bodyIcon } from "../body.js";
import { GY } from "./gym.js";

// A logged set's mark in words, beside its icon on the lift page's set rows.
const GYL_MARK_WORD = { trophy: "Best", up: "Beat", same: "Same", down: "Below" };
const GYL_MARK_SAY = {
  trophy: "new best",
  up: "beat last time",
  same: "same as last time",
  down: "below last time",
};
// A set row's spoken mark with the set it was compared with (as the set chips say it).
const GYL_MARK_VS = {
  trophy: "new best, beat last time's",
  up: "beat last time's",
  same: "same as last time's",
  down: "below last time's",
};

export class GymLiftMethods {
  // The lifts in the order they are drawn (filled slots, then the extras), as entries.
  _gymLiftList(w) {
    const entries = this._gymEntries(w);
    const byId = new Map(entries.map((e) => [e.exercise.id, e]));
    return this._gymDrawnOrder(w)
      .map((id) => byId.get(id))
      .filter(Boolean);
  }

  // The lift the overview marks as the one the user is on: the logger's lift when it is not done, else
  // the next one after it that is not done.
  _gymNowId(s, w, done) {
    if (s.cur && !done.has(s.cur) && this._gymEntries(w).some((e) => e.exercise.id === s.cur)) return s.cur;
    if (s.cur) return this._gymNextOpen(w, s.cur, done);
    return this._gymLiftList(w).find((e) => !done.has(e.exercise.id))?.exercise.id || null;
  }

  // A page change's motion: "fwd" (a lift opens, or the next one) or "back" (to the overview). Kept
  // with its start time; every draw within the motion carries it with a negative delay, so a redraw
  // in the middle (a reply from Sol) continues the motion instead of restarting or cutting it.
  _gymLiftAnim(s, dir) {
    s.anim = { dir, at: performance.now() };
  }

  _gymLiftAnimCls(s) {
    const a = s.anim;
    if (!a) return { cls: "", style: "" };
    const t = performance.now() - a.at;
    if (t > 280) {
      s.anim = null;
      return { cls: "", style: "" };
    }
    return { cls: ` gy-in-${a.dir}`, style: ` style="animation-delay:-${Math.round(t)}ms"` };
  }

  // ---- The overview ----------------------------------------------------------------------------

  _gymOverview(s, w) {
    const L = solAppLogic;
    this._gymXSprite?.();
    const day = this._gymDay(w.day_type_id);
    const dayName = day ? day.name : w.day_type_id ? "Removed day" : "Custom";
    const focus = day?.focus || [];
    const areas = this._gymAreas();
    const entries = this._gymEntries(w);
    const { slots, extra } = L.gymSlots(focus, entries, areas);
    const done = this._gymDoneIds(w.id);
    if (s.cur) this._gymCurRemember(w.id, s.cur);
    const now = this._gymNowId(s, w, done);
    const min = GY.since(this._gymClockFrom(w));
    const pend = this._gymPending(w.id);
    const order = !!s.order;
    const groups = this._gymCardGroups(w);
    const list = this._gymLiftList(w);
    const pos = (id) => list.findIndex((e) => e.exercise.id === id) + 1;
    const rows = [];
    for (const slot of slots) {
      const label = `${L.gymName(slot.area)} ${slot.index} of ${slot.of}`;
      if (slot.entry)
        rows.push(
          this._gymLiftRow(s, w, slot.entry, {
            label,
            done,
            now,
            order,
            groups,
            n: pos(slot.entry.exercise.id),
          }),
        );
      else
        rows.push(
          `<button class="gy-lrow gy-lslot" type="button" data-act="gym" data-action="pick" data-area="${esc(slot.area)}"><span class="gy-lic gy-licadd" aria-hidden="true">${GY.icon("mdi:plus")}</span><span class="gy-ltx"><small class="gy-lk">${esc(label)}</small><b>Add a ${esc(L.gymName(slot.area).toLowerCase())} exercise</b></span></button>`,
        );
    }
    for (const e of extra)
      rows.push(
        this._gymLiftRow(s, w, e, {
          label: focus.length
            ? "Extra"
            : L.gymName(
                L.gymExerciseArea(e.exercise, Object.keys(areas), areas) ||
                  e.exercise.primary?.[0] ||
                  "exercise",
              ),
          done,
          now,
          order,
          groups,
          n: pos(e.exercise.id),
        }),
      );
    const nDone = list.filter((e) => done.has(e.exercise.id)).length;
    const head = `<div class="gy-wotop gy-pghead"><button class="gy-pgback" type="button" data-act="gym" data-action="w-leave" aria-label="Gym. The workout keeps going">${GY.icon("mdi:chevron-left")}<span>Gym</span></button><div class="gy-pgt"><h3 id="sheet-title">${esc(w.name || "Workout")}</h3><span class="gy-pgtime">${GY.icon("mdi:timer-outline")}<span data-gy-since="${esc(this._gymClockFrom(w))}">${GY.dur(min)}</span></span></div>${this._gymLiftFinishBtn(w, true)}</div>`;
    const stats = `<div class="gy-wohead" role="group" aria-label="${esc(`${w.set_count || 0} set${w.set_count === 1 ? "" : "s"}, ${GY.fmt(w.volume)} pounds`)}"><span class="gy-wostat"><span class="gy-wov n">${w.set_count || 0} set${w.set_count === 1 ? "" : "s"}</span></span><span class="gy-wostat"><span class="gy-wov v">${GY.fmt(w.volume)} lb</span></span><button class="chip gy-daychip" data-act="gym" data-action="w-day" aria-label="Change day, now ${esc(dayName)}">${GY.icon("mdi:swap-horizontal")}${esc(dayName)}</button></div>${this._gymBeatTally(w, entries)}`;
    const stale = this._gymStaleOf(w) ? this._gymStaleActs(w, "sheet") : "";
    const listHead = `<div class="gy-lhd"><span class="eyebrow">Lifts${list.length ? (nDone === list.length ? ` · all ${list.length} done` : ` · ${nDone} of ${list.length} done`) : ""}</span>${list.length > 1 || order ? `<button class="gy-lordb${order ? " on" : ""}" type="button" data-act="gym" data-action="l-order" aria-pressed="${order}">${order ? "Done editing" : "Edit"}</button>` : ""}</div>`;
    const add = `<button class="gy-lrow gy-lslot gy-ladd" type="button" data-act="gym" data-action="pick" data-area=""><span class="gy-lic gy-licadd" aria-hidden="true">${GY.icon("mdi:plus")}</span><span class="gy-ltx"><b>Add a lift</b><small class="gy-lline">Search every exercise</small></span></button>`;
    const quick = `<form class="gy-quick" data-form="gym-quick" autocomplete="off"><label class="sr" for="gy-quick-in">Type a set</label><input id="gy-quick-in" name="gym-quick" type="text" enterkeyhint="done" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Type a set: bench 185 for 5"><button class="btn small gy-qlog" type="submit" aria-label="Log the typed set">Log</button></form>${this._gymQuickPreview(s)}`;
    const load = w.muscle_load || {};
    const split = L.gymLoadSplit(w.exercises || []);
    const sel = this._gymTapped?.key === "wo" ? this._gymTapped.m : null;
    const pic = `<div class="eyebrow gy-leb">Worked so far</div><div class="gy-wobody" data-bm-host="wo">${bodyMap({ load, target: L.gymFocusLoad(focus, areas), mode: "progress", size: "md", tap: "muscle", sel, scale: "abs" })}${this._gymMuscleCaption("wo", load, split)}</div>`;
    const note = `<label class="field gy-notes"><span>Note</span><textarea name="gym-note" rows="2" maxlength="2000" placeholder="How it felt, form cues">${esc(w.note || "")}</textarea></label>`;
    const busy = this._busy.has("gym-finish") || this._busy.has("gym-discard");
    const saving = pend.sending > 0;
    const plural = (n) => `${n} set${n === 1 ? "" : "s"}`;
    const offlineHold = !saving && pend.unsent > 0 && this._offline();
    const sync = saving
      ? `<p class="gy-sync" role="status">${GY.icon("mdi:cloud-upload-outline")}Saving ${plural(pend.sending)}…</p>`
      : offlineHold
        ? `<p class="gy-sync wait" role="status">${GY.icon("mdi:cloud-off-outline")}Waiting for a connection: your ${plural(pend.unsent)} ${pend.unsent === 1 ? "is" : "are"} saved on this phone.</p>`
        : pend.waiting
          ? `<p class="gy-sync wait" role="status">${GY.icon("mdi:cloud-off-outline")}${plural(pend.waiting)} waiting to send.</p>`
          : pend.failed
            ? `<p class="gy-sync wait" role="status">${GY.icon("mdi:alert-circle-outline")}${plural(pend.failed)} couldn't be sent. Open the lift to retry or discard.</p>`
            : "";
    const fin = `<div class="actions gy-lfin">${sync}${this._gymLiftFinishBtn(w, false)}</div>`;
    const discard = `<div class="actions gy-ldisc"><button class="btn danger" data-act="gym" data-action="discard"${busy || saving ? " disabled" : ""}>Discard workout</button></div>`;
    const anim = this._gymLiftAnimCls(s);
    return `<div class="gy-flow gy-log gy-ov${anim.cls}"${anim.style}>${head}${stats}${stale}${listHead}<div class="gy-lrows" role="list">${rows.join("")}${add}</div>${fin}${quick}${pic}${note}${discard}</div>`;
  }

  // Finish: compact in a header, full width under the lifts.
  _gymLiftFinishBtn(w, top) {
    const pend = this._gymPending(w.id);
    const busy = this._busy.has("gym-finish") || this._busy.has("gym-discard");
    const saving = pend.sending > 0;
    const offlineHold = !saving && pend.unsent > 0 && this._offline();
    const label = saving
      ? `Saving ${pend.sending} set${pend.sending === 1 ? "" : "s"}…`
      : offlineHold
        ? "Waiting for a connection"
        : pend.unsent
          ? `Finish without the ${pend.unsent} unsent set${pend.unsent === 1 ? "" : "s"}`
          : "Finish workout";
    const off = busy || saving || offlineHold ? " disabled" : "";
    if (top)
      return `<button class="btn small gy-topfin" data-act="gym" data-action="finish" aria-label="${esc(label)}"${off}>${GY.icon("mdi:flag-checkered")}Finish</button>`;
    // One Finish on the page, the header's; this one under the lifts is plain.
    return `<button class="btn gy-finq" data-act="gym" data-action="finish"${off}>${saving || offlineHold ? "" : GY.icon("mdi:flag-checkered")}${esc(label)}</button>`;
  }

  // One lift on the overview: one row of a fixed height. Done: mint, a check on its icon, its sets
  // and best set with that set's mark. The lift the user is on: pink, "Now", its sets and the next
  // set's number to beat, and Continue. The others: what there is to beat (or its sets so far).
  // In Edit: up, down and Remove (asked first when it has sets) instead of opening.
  _gymLiftRow(s, w, e, { label, done, now, order, groups, n }) {
    const ex = e.exercise;
    const isDone = done.has(ex.id);
    const isNow = !isDone && now === ex.id;
    const mains = solAppLogic.gymMainSets(e.sets);
    const beat = this._gymBeatLift(w, e);
    const waiting = e.sets.filter((x) => x.waiting).length;
    const failed = e.sets.filter((x) => x.failed).length;
    const best = solGymStats.best(mains.filter((x) => !x.failed)) || solGymStats.best(mains);
    const mark = best && beat ? beat.info.marks.get(String(best.id)) || null : null;
    const sets = `${mains.length} set${mains.length === 1 ? "" : "s"}`;
    let line;
    let said;
    if (isDone || (mains.length && !isNow)) {
      line = `${esc(sets)}${best ? ` · best ${esc(GY.setOf(best))}` : ""}`;
      said = `${sets}${best ? `, best ${GY.setSpokenOf(best)}` : ""}`;
    } else if (isNow && beat?.info.has) {
      const t = solGymStats.targetSet(beat.last.mains, beat.info.next).set;
      line = `${mains.length ? `${esc(sets)} · ` : ""}set ${beat.info.next} to beat <b>${esc(GY.setOf(t))}</b>`;
      said = `${mains.length ? `${sets}, ` : ""}set ${beat.info.next} to beat ${GY.setSpokenOf(t)}`;
    } else if (beat?.info.has) {
      const t = solGymStats.targetSet(beat.last.mains, 1).set;
      line = `To beat <b>${esc(GY.setOf(t))}</b> · ${beat.last.mains.length} set${beat.last.mains.length === 1 ? "" : "s"} last time`;
      said = `to beat ${GY.setSpokenOf(t)}, ${beat.last.mains.length} sets last time`;
    } else if (beat) {
      line = mains.length ? esc(sets) : "First time";
      said = mains.length ? sets : "first time";
    } else {
      const prev = this._gymPrevSets(this._gymExercise(ex.id) || ex);
      line = mains.length
        ? esc(sets)
        : prev.length
          ? `Last time <b>${esc(GY.setOf(prev[0]))}</b>`
          : "First time";
      said = mains.length ? sets : prev.length ? `last time ${GY.setSpokenOf(prev[0])}` : "first time";
    }
    const warn = failed
      ? `<span class="gy-donew failed">${GY.icon("mdi:alert-circle-outline")}${failed} not sent</span>`
      : waiting
        ? `<span class="gy-donew">${GY.icon("mdi:cloud-off-outline")}${waiting} waiting</span>`
        : "";
    const kind = isDone ? " done" : isNow ? " now" : "";
    const key = `${esc(label)}${isNow ? ` · <span class="gy-lnow">Now</span>` : isDone ? " · Done" : ""}`;
    const icon = `<span class="gy-lic" aria-hidden="true">${bodyIcon(ex.primary?.[0] || null, { size: 46 })}${isDone ? `<span class="gy-licok">${GY.icon("mdi:check-bold")}</span>` : ""}</span>`;
    const text = `<span class="gy-ltx"><small class="gy-lk">${key}</small><b>${esc(ex.name)}</b><span class="gy-lline">${warn}<span class="gy-llt">${line}</span>${mark ? this._gymBeatMark(mark.kind) : ""}</span></span>`;
    if (order) {
      const g = groups.find((x) => x.ids.includes(ex.id));
      const at = g ? g.ids.indexOf(ex.id) : -1;
      const confirmed = e.sets.filter((x) => !(x.pending || String(x.id).startsWith("tmp-")));
      const mv =
        g && g.ids.length > 1
          ? `<button class="gy-ob" type="button" data-act="gym" data-action="ex-move" data-ex="${esc(ex.id)}" data-d="-1" aria-label="${esc(`Move ${ex.name} up`)}"${at === 0 ? " disabled" : ""}>${GY.icon("mdi:chevron-up")}</button><button class="gy-ob" type="button" data-act="gym" data-action="ex-move" data-ex="${esc(ex.id)}" data-d="1" aria-label="${esc(`Move ${ex.name} down`)}"${at === g.ids.length - 1 ? " disabled" : ""}>${GY.icon("mdi:chevron-down")}</button>`
          : "";
      const rm = `<button class="gy-ob gy-lrm" type="button" data-act="gym" data-action="remove-ex" data-ex="${esc(ex.id)}" aria-label="${esc(`Remove ${ex.name}`)}"${confirmed.length < e.sets.length ? " disabled" : ""}>${GY.icon("mdi:trash-can-outline")}</button>`;
      const ask =
        s.askRm === ex.id
          ? `<div class="gy-ask gy-lask" role="group" aria-label="${esc(`Remove ${ex.name}?`)}"><span>Remove ${esc(ex.name)}${confirmed.length ? ` and its ${solAppLogic.gymMainSets(confirmed).length} set${solAppLogic.gymMainSets(confirmed).length === 1 ? "" : "s"}` : ""}?</span><button type="button" class="btn small danger" data-act="gym" data-action="rm-yes" data-ex="${esc(ex.id)}">Remove</button><button type="button" class="btn small" data-act="gym" data-action="rm-no">Keep</button></div>`
          : "";
      return `<div class="gy-litem" role="listitem"><div class="gy-lrow edit${kind}">${icon}${text}<span class="gy-lords">${mv}${rm}</span></div>${ask}</div>`;
    }
    const go = isNow
      ? `<span class="gy-lgo" aria-hidden="true">${GY.icon("mdi:play")}Continue<span class="gy-lgon">set ${mains.length + 1}</span>${GY.icon("mdi:chevron-right")}</span>`
      : `<span class="gy-lchev" aria-hidden="true">${GY.icon("mdi:chevron-right")}</span>`;
    const spoken = `${n} of ${this._gymLiftList(w).length}, ${label}: ${ex.name}${isDone ? ", done" : isNow ? ", now" : ""}. ${said}${mark ? `, ${GYL_MARK_SAY[mark.kind]}` : ""}${failed ? `, ${failed} couldn't be sent` : waiting ? `, ${waiting} waiting to send` : ""}. ${isNow ? "Continue" : "Open"}`;
    return `<div class="gy-litem" role="listitem"><button class="gy-lrow${kind}" type="button" data-act="gym" data-action="l-open" data-ex="${esc(ex.id)}" aria-label="${esc(spoken)}">${icon}${text}${go}</button></div>`;
  }

  // ---- The lift page ---------------------------------------------------------------------------

  _gymLiftView(s, w) {
    this._gymXSprite?.();
    const list = this._gymLiftList(w);
    const e =
      list.find((x) => x.exercise.id === s.cur) || this._gymEntries(w).find((x) => x.exercise.id === s.cur);
    if (!e) {
      // The lift went (removed on another phone): back to the overview.
      s.view = "log";
      return this._gymOverview(s, w);
    }
    this._gymCurRemember(w.id, e.exercise.id);
    const ex = e.exercise;
    const done = this._gymDoneIds(w.id);
    const isDone = done.has(ex.id);
    const at = list.findIndex((x) => x.exercise.id === ex.id) + 1;
    const min = GY.since(this._gymClockFrom(w));
    this._gymLiftScroll(s, e);
    // The header: back to the lifts, the lift's name (always in view while the band is, so it is
    // never unclear which lift Log set is for) over "3 of 5", the workout and its time; a dot per
    // lift.
    const nDone = list.filter((x) => done.has(x.exercise.id)).length;
    const dots =
      list.length <= 12
        ? `<span class="gy-ldots" role="img" aria-label="${esc(`${nDone} of ${list.length} lifts done`)}">${list.map((x) => `<i class="${done.has(x.exercise.id) ? "d" : ""}${x.exercise.id === ex.id ? " c" : ""}"></i>`).join("")}</span>`
        : "";
    const head = `<div class="gy-wotop gy-pghead gy-lhead"><button class="gy-pgback" type="button" data-act="gym" data-action="l-back" data-ex="${esc(ex.id)}" aria-label="All lifts">${GY.icon("mdi:chevron-left")}<span>Lifts</span></button><div class="gy-pgt"><span class="gy-lof" aria-hidden="true">${esc(ex.name)}</span><span class="gy-pgtime"><span class="gy-lpos" aria-label="${esc(at ? `Lift ${at} of ${list.length}` : "Lift")}">${at ? `${at} of ${list.length}` : "Lift"}</span> · ${esc(w.name || "Workout")} · <span data-gy-since="${esc(this._gymClockFrom(w))}">${GY.dur(min)}</span></span></div>${dots}</div>`;
    // The lift: where it sits in the day, its name, its best, and its muscles.
    const L = solAppLogic;
    const day = this._gymDay(w.day_type_id);
    const { slots } = L.gymSlots(day?.focus || [], this._gymEntries(w), this._gymAreas());
    const slot = slots.find((x) => x.entry?.exercise.id === ex.id);
    const where = slot ? `${L.gymName(slot.area)} ${slot.index} of ${slot.of}` : "Extra";
    const equip = ex.equipment || this._gymExercise(ex.id)?.equipment;
    const beat = this._gymBeatLift(w, e);
    // Without the numbers to beat, last time and best come from the catalog. Decided when the page
    // opens: if the catalog is still on its way it takes their places when it lands before the user's
    // first touch, else they wait for the next visit (nothing late moves the page).
    const cat = this._gymLiftCatVisit(s, ex.id, beat);
    const lines = cat ? this._gymPrevLines(ex, beat) : [];
    const eyebrow = `<div class="gy-lkick"><span class="eyebrow">${esc(where)}${equip ? ` · ${esc(L.gymName(equip))}` : ""}</span>${isDone ? `<span class="gy-ldonetag">${GY.icon("mdi:check-bold")}Done</span>` : ""}</div>`;
    const best = cat
      ? lines.map((x) => esc(x)).join(" · ")
      : esc(cat === false ? "Last time is loading" : "Open the lift again to see last time");
    // With the numbers to beat, the name stands alone (its best now lives in the To beat
    // section below); without them, a line under it.
    const name = `<div class="gy-lnameb" data-toast-under><h3 id="sheet-title" class="gy-lname" tabindex="-1">${esc(ex.name)}</h3>${beat ? "" : `<p class="gy-lbest">${best || "&nbsp;"}</p>`}</div>`;
    const prim = (ex.primary || []).slice(0, 3);
    const sec = (ex.secondary || []).filter((m) => !prim.includes(m));
    const secShown = sec.slice(0, prim.length > 1 ? 3 : 4);
    const tile = (m, size, cls) =>
      `<span class="gy-lmt ${cls}">${bodyIcon(m, { size })}<span>${esc(L.gymName(m))}</span></span>`;
    const more =
      sec.length > secShown.length ? `<span class="gy-lmore">+${sec.length - secShown.length}</span>` : "";
    const musSaid = `Works ${prim.map((m) => L.gymName(m).toLowerCase()).join(", ") || "no muscle set"}${sec.length ? `; helped by ${sec.map((m) => L.gymName(m).toLowerCase()).join(", ")}` : ""}`;
    const mus =
      prim.length || sec.length
        ? `<div class="gy-lmus" role="img" aria-label="${esc(musSaid)}"><div class="gy-lmg main">${prim.map((m) => tile(m, prim.length > 2 ? 60 : 72, "main")).join("")}</div>${secShown.length ? `<div class="gy-lmg help"><span class="gy-lmcap">Helping</span><div class="gy-lmtw">${secShown.map((m) => tile(m, 40, "help")).join("")}${more}</div></div>` : ""}</div>`
        : "";
    // To beat, with the target on the set the user is about to log (or is editing). With the numbers
    // to beat, one section with last time's chips and the user's two records (_gymLiftRecords).
    const prev = beat ? this._gymLiftRecords(s, w, e, beat) : cat ? this._gymPrevRow(ex, null) : "";
    const sets = this._gymLiftSets(s, w, e, beat);
    const ctl = this._gymLiftControls(s, w, e, isDone);
    this._gymLiftWatchBand();
    const anim = this._gymLiftAnimCls(s);
    const room = s.liftRoom?.id === ex.id ? `--gy-lroom:${s.liftRoom.px}px;` : "";
    const style = room || anim.style ? ` style="${room}${anim.style ? anim.style.slice(8, -1) : ""}"` : "";
    return `<div class="gy-flow gy-lift${anim.cls}"${style}>${head}<div class="gy-lhero">${eyebrow}${name}${mus}</div>${prev ? `<div class="gy-lbeat">${prev}</div>` : ""}${sets}${ctl}</div>`;
  }

  // ---- To beat and records --------------------------------------------------------------
  //
  // With the numbers to beat, the lift page's To beat row becomes one sticker card:
  // first last time's sets as chips, under a small
  // "To beat / Nov 18" label (each chip still fills the logger, the target keeps its badge, drops
  // stay as they are), then the user's two records as small tiles: Heaviest (the server's heaviest set,
  // any reps; "Most reps" for a lift never done with weight, which then has only that tile, as a
  // second would repeat it) and Most at <weight> (the most reps in one main set at the weight of
  // the set the user is about to beat, solGymStats.mostRepsAt). Last time and the records come from the
  // workout visit's set log (_gymBeatLast), the chips' own source, so they agree with To beat and the
  // trophy, and a set logged today changes nothing in them (finished workouts only). The weight is
  // chosen when the lift's page opens (this._sheet.liftRec) and kept for the visit: the weight
  // stepper never moves it. No finished workout before: one quiet "First time" card. One
  // fixed height for a text size in every state; the chips stay on one line and scroll sideways
  // when they don't fit (styles-gym.js; the position is kept for the visit, _gymLiftChipsX).
  _gymLiftRecords(s, w, e, beat) {
    const ex = e.exercise;
    const v = this._gymBeatVisit(w);
    const x = this._gymBeatLast(v, ex.id);
    const say = (iso) =>
      iso
        ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", {
            month: "long",
            day: "numeric",
          })
        : "";
    const setVal = (t) =>
      `<b>${Number(t.weight) > 0 ? esc(solAppLogic.gymW(t.weight)) : "BW"}</b><i>×</i><b>${esc(String(Number(t.reps) || 0))}</b>`;
    const tile = (kind, icon, lab, val, iso, spoken) =>
      `<div class="gy-lrt ${kind}" role="img" aria-label="${esc(spoken)}"><span class="gy-lrk"><span class="gy-lri">${GY.icon(icon)}</span><span class="gy-lrkt">${lab}</span></span><span class="gy-lrvl"><span class="gy-lrv">${val}</span><span class="gy-lrd">${esc(iso ? this._gymShort(iso) : "")}</span></span></div>`;
    if (!beat.info.has || !x.last?.sets?.length) {
      s.liftRec = { id: ex.id, weight: null };
      return `<div class="gy-lrec first" role="group" aria-label="${esc(`${ex.name}: first time, nothing to beat yet`)}"><div class="gy-lrfirst" role="img" aria-label="First time. Today's sets become the numbers to beat"><span class="gy-lri">${GY.icon("mdi:star-four-points-outline")}</span><span class="gy-lrft"><b>First time</b><small>Today's sets become the numbers to beat</small></span></div></div>`;
    }
    // The weight to beat, chosen once for this visit of the lift's page.
    if (s.liftRec?.id !== ex.id || s.liftRec.weight == null) {
      const t = beat.info.target?.set || x.last.best;
      s.liftRec = { id: ex.id, weight: Number(t?.weight) || 0 };
    }
    const wt = s.liftRec.weight;
    const when = x.last.date ? this._gymShort(x.last.date) : "";
    const chips = this._gymBeatChips(ex, { ...beat, targetNo: this._gymBeatTargetNo(s, e, beat) });
    const head = `<div class="gy-lrtop"><span class="gy-lrlab" aria-hidden="true"><b>To beat</b><small>${esc(when)}</small></span><div class="gy-lrchips" data-chips="${esc(ex.id)}">${chips}</div></div>`;
    const tiles = [];
    const h = x.heaviest;
    const bw = h ? !(Number(h.weight) > 0) : !(Number(x.last.best?.weight) > 0) && !(wt > 0);
    const hLab = bw ? "Most reps" : "Heaviest";
    tiles.push(
      h
        ? tile(
            "heavy",
            bw ? "mdi:arm-flex-outline" : "mdi:weight",
            hLab,
            setVal(h),
            h.date,
            `${hLab}, ${GY.setSpokenOf(h)}${h.date ? `, ${say(h.date)}` : ""}`,
          )
        : tile("heavy", "mdi:weight", hLab, "<b>–</b>", null, `${hLab}: not known yet`),
    );
    if (!bw) {
      if (!x.repsAt.has(wt))
        x.repsAt.set(wt, solGymStats.mostRepsAt(v.log, ex.id, wt, { before: v.started, exclude: v.wid }));
      const m = x.repsAt.get(wt);
      const at = wt > 0 ? esc(solAppLogic.gymW(wt)) : "BW";
      const atSaid = wt > 0 ? `${solAppLogic.gymW(wt)} pounds` : "bodyweight";
      tiles.push(
        m
          ? tile(
              "reps",
              "mdi:repeat",
              `Most at ${at}`,
              `<b>${esc(String(m.reps))}</b><small>${m.reps === 1 ? "rep" : "reps"}</small>`,
              m.date,
              `Most reps at ${atSaid}, ${m.reps}${m.reps_left != null && m.reps_right != null ? ` (${m.reps_left} left, ${m.reps_right} right)` : ""}, ${say(m.date)}`,
            )
          : tile("reps", "mdi:repeat", `Most at ${at}`, "<b>–</b>", null, `Most reps at ${atSaid}: none yet`),
      );
    }
    this._gymLiftChipsX(s, ex.id);
    return `<div class="gy-lrec gy-tobeat" role="group" aria-label="${esc(`To beat, last time${x.last.date ? ` on ${say(x.last.date)}` : ""}, and your records`)}">${head}<div class="gy-lrrow n${tiles.length}">${tiles.join("")}</div></div>`;
  }

  // The chips row's sideways scroll, kept for the visit of the lift's page: restored after every
  // draw (in the drawing task, so no frame shows it moved), remembered as the user scrolls. On the
  // visit's first draw, when the target chip is out of view the row starts with it in view.
  _gymLiftChipsX(s, id) {
    queueMicrotask(() => {
      const row = this.shadowRoot?.querySelector(`#sheet .gy-lrchips[data-chips="${CSS.escape(id)}"]`);
      if (!row || this._sheet !== s) return;
      if (s.chipsX?.id !== id) {
        const t = row.querySelector(".gy-target");
        let x0 = 0;
        if (t) {
          const over = t.offsetLeft + t.offsetWidth + 12 - row.clientWidth;
          if (over > 0) x0 = over;
        }
        s.chipsX = { id, x: x0 };
      }
      row.scrollLeft = s.chipsX.x;
      row.onscroll = () => {
        if (s.chipsX?.id === id) s.chipsX.x = row.scrollLeft;
      };
    });
  }

  // Today's sets, large: a row each in two columns (number, weight × reps, and its mark with a
  // word); a drop follows its set with ↘. Tapping one edits it in the logger below.
  _gymLiftSets(s, w, e, beat) {
    const ex = e.exercise;
    const nos = solAppLogic.gymSetNos(e.sets);
    const mains = solAppLogic.gymMainSets(e.sets).length;
    const rows = e.sets
      .map((x, i) => {
        const no = nos[i];
        const on = s.edit === x.id;
        const pend = x.pending || String(x.id).startsWith("tmp-");
        const held = x.waiting || x.failed;
        const mark = beat?.info.marks.get(String(x.id)) || null;
        const state = x.failed
          ? ", couldn't be sent"
          : x.waiting
            ? ", waiting to send"
            : pend
              ? ", saving"
              : "";
        const where = GY.setNo(no);
        const vs = mark
          ? mark.target
            ? `, ${GYL_MARK_VS[mark.kind]} ${GY.setSpokenOf(mark.target)}`
            : `, ${GYL_MARK_SAY[mark.kind]}`
          : "";
        const said = `${where[0].toUpperCase()}${where.slice(1)}: ${GY.setSpokenOf(x)}${vs}${state}. ${held ? "Change or don't send" : on ? "Editing" : "Edit"}`;
        const wt = Number(x.weight) > 0 ? `${esc(solAppLogic.gymW(x.weight))}<small>lb</small>` : "BW";
        const sides = solAppLogic.gymSides(x);
        const reps = sides ? `L${sides[0]} R${sides[1]}` : esc(String(x.reps));
        // The mark and its word; a set not on Sol yet says so instead of the word ("Waiting", "Not
        // sent"), so its state is never hidden behind the mark.
        const icon = mark
          ? this._gymBeatMark(mark.kind)
          : x.failed
            ? GY.icon("mdi:alert-circle-outline")
            : x.waiting
              ? GY.icon("mdi:cloud-off-outline")
              : "";
        const word = x.failed ? "Not sent" : x.waiting ? "Waiting" : mark ? GYL_MARK_WORD[mark.kind] : "";
        const tail =
          icon || word
            ? `<span class="gy-lsm${mark ? ` ${mark.kind}` : ""}${x.failed ? " bad" : ""}">${icon}<span>${word}</span></span>`
            : "";
        return `<button class="gy-lset${no.drop ? " drop" : ""}${on ? " on" : ""}${pend ? " pending" : ""}${x.waiting ? " waiting" : ""}${x.failed ? " failed" : ""}" type="button" data-act="gym" data-action="set-edit" data-ex="${esc(ex.id)}" data-set="${esc(x.id)}" aria-pressed="${on}" aria-label="${esc(said)}"${pend && !held ? " disabled" : ""}><span class="gy-lsn">${no.drop ? "↘" : no.n}</span><span class="gy-lsv">${wt}<i>×</i>${reps}</span>${tail}</button>`;
      })
      .join("");
    const body = rows || `<p class="gy-lnone">No sets yet. Log the first one below.</p>`;
    return `<div class="gy-lsets"><div class="gy-lhd"><span class="eyebrow">Today${mains ? ` · ${mains} set${mains === 1 ? "" : "s"}` : ""}</span></div><div class="gy-lsetg" role="group" aria-label="${esc(`${ex.name}, today's sets`)}">${body}</div></div>`;
  }

  // The logger, laid out in the page: the set line (with Editing and ↘ Drop while a set is open),
  // the rest timer, weight and reps, Log set and Same (or Save, Delete and Cancel), then Done and
  // Next lift. One fixed height for a lift whatever it says (the rows keep fixed heights; a
  // refused set's reason takes the set line's place in every mode).
  _gymLiftControls(s, w, e, isDone) {
    const p = this._gymDockParts(s, w, e, null);
    const ex = p.ex;
    const line =
      p.beatLine ||
      (p.qerr
        ? `<div class="gy-beatln gy-dockline gy-dockerr" role="status">${GY.icon("mdi:alert-circle-outline")}<span>${esc(p.qerr)}</span></div>`
        : `<div class="gy-beatln gy-dockline">${GY.icon("mdi:weight-lifter")}<span>${esc(p.state || `Set ${p.n}`)}</span></div>`);
    const tag = p.editing
      ? `<span class="gy-ledit">${esc(p.queued ? (p.queued.failed ? "Not sent" : "Waiting") : "Editing")}</span>`
      : "";
    const head = `<div class="gy-lctlh">${tag}${line}${p.pill}</div>`;
    const done = this._gymDoneIds(w.id);
    const L = solAppLogic;
    // Next lift: the next one after this in order that is not done (never back round to the top);
    // after the last, the day's first empty slot; else All lifts (the overview).
    const nextE = this._gymLiftNextAfter(w, ex.id, done);
    const empty = nextE ? null : this._gymLiftEmptyArea(w);
    const nextSub = nextE
      ? nextE.exercise.name
      : empty
        ? `Add a ${L.gymName(empty).toLowerCase()} exercise`
        : "Back to the overview";
    const nextSaid = nextE
      ? `Next lift: ${nextE.exercise.name}`
      : empty
        ? `Next lift: add a ${L.gymName(empty).toLowerCase()} exercise`
        : "All lifts: back to the overview";
    const nextBtn = `<button class="btn gy-lnext" type="button" data-act="gym" data-action="l-next" data-ex="${esc(ex.id)}" aria-label="${esc(nextSaid)}"><span class="gy-lnt"><b>${nextE || empty ? "Next lift" : "All lifts"}</b><small>${esc(nextSub)}</small></span>${GY.icon(nextE || empty ? "mdi:chevron-right" : "mdi:format-list-bulleted")}</button>`;
    // Done goes on to the next lift not done, from the top again when it is the last; it says
    // where it goes.
    const then = this._gymNextOpen(w, ex.id, done);
    const thenE = then ? this._gymEntries(w).find((x) => x.exercise.id === then) : null;
    const has = e.sets.length > 0;
    const doneBtn = isDone
      ? `<button class="btn gy-ldone is" type="button" data-act="gym" data-action="l-undone" data-ex="${esc(ex.id)}" aria-label="${esc(`${ex.name} is done. Mark it not done`)}">${GY.icon("mdi:undo-variant")}<span class="gy-lnt"><b>Not done</b><small>Open it again</small></span></button>`
      : `<button class="btn gy-ldone" type="button" data-act="gym" data-action="l-done" data-ex="${esc(ex.id)}" aria-label="${esc(has ? `Done with ${ex.name}, then ${thenE ? thenE.exercise.name : "all lifts"}` : `Done: log a set of ${ex.name} first`)}"${has && !p.editing ? "" : " disabled"}>${GY.icon("mdi:check-bold")}<span class="gy-lnt"><b>Done</b><small>${esc(!has ? "Log a set first" : thenE && thenE.exercise.id === nextE?.exercise.id ? "and next lift" : thenE ? `then ${thenE.exercise.name}` : "then all lifts")}</small></span></button>`;
    // Done and Next lift close the band; a phone held sideways (styles-gym.js) has no room for them
    // in the band's column, and shows the same two at the end of the lift's column instead (only
    // one of the two rows is ever displayed).
    const foot = `${doneBtn}${nextBtn}`;
    return `<div class="gy-dock gy-lctl${p.editing ? " editing" : ""}" role="group" aria-label="${esc(`Log ${ex.name}`)}">${head}${p.rest}<div class="gy-steps">${p.weight}${p.reps}</div>${p.plates}${p.acts}<div class="gy-lfoot">${foot}</div></div><div class="gy-lfoot gy-lfoot-side">${foot}</div>`;
  }

  // The next lift after `id` in the drawn order that is not done, or null (no wrapping).
  _gymLiftNextAfter(w, id, done = this._gymDoneIds(w.id)) {
    const list = this._gymLiftList(w);
    const i = list.findIndex((x) => x.exercise.id === id);
    return list.slice(i + 1).find((x) => !done.has(x.exercise.id)) || null;
  }

  // The day's first empty slot's area, or null.
  _gymLiftEmptyArea(w) {
    const day = this._gymDay(w.day_type_id);
    return (
      solAppLogic
        .gymSlots(day?.focus || [], this._gymEntries(w), this._gymAreas())
        .slots.find((x) => !x.entry)?.area || null
    );
  }

  // Without the numbers to beat (an older Sol, or the set log not in yet), the lift page's last
  // time and best come from the catalog. true: draw them; false: still loading (its place says
  // so); null: it landed after the user's first touch, so it waits for the next visit of this lift.
  _gymLiftCatVisit(s, exId, beat) {
    if (beat) return true;
    const ready = Boolean(this._gymCat?.items || this._gymCat?.error);
    let v = s.liftCat;
    if (!v || v.id !== exId) v = s.liftCat = { id: exId, at: performance.now(), ready, late: false };
    else if (!v.ready && !v.late && ready) {
      if (this._tapAt > v.at) v.late = true;
      else v.ready = true;
    }
    return v.ready ? true : v.late ? null : false;
  }

  // After a page change, focus goes to the new page's heading (VoiceOver reads where the user is; a
  // keyboard starts from the top of the page), without scrolling.
  _gymLiftFocus(s) {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (this._sheet !== s) return;
        const t = this.shadowRoot?.querySelector("#sheet #sheet-title");
        if (!t) return;
        t.setAttribute("tabindex", "-1");
        t.focus({ preventScroll: true });
      }),
    );
  }

  // Where the lift page is scrolled. A new lift opens at its top (in the same task as the draw, so
  // no frame shows it at the old offset); a set just logged is brought into view above the logger
  // (the page scrolls; the logger, and Log set in it, stays where it is).
  _gymLiftScroll(s, e) {
    const prev = this._gymLiftSeen;
    const id = e.exercise.id;
    const n = e.sets.length;
    this._gymLiftSeen = { s, id, n, view: s.view };
    const sc = this.shadowRoot?.querySelector("#sheet .sheet");
    if (!sc) return;
    if (!prev || prev.s !== s || prev.id !== id || prev.view !== "lift") {
      s.liftRoom = null;
      // A new lift opens at its top; when the logger band (or, sideways, Done and Next lift at the
      // bottom of the lift's column) would cover today's sets there (large text, a short screen)
      // it opens just far enough down that they clear it. All in the task that draws the page.
      queueMicrotask(() => {
        if (this._sheet !== s || s.view !== "lift" || !sc.isConnected) return;
        sc.querySelector(".gy-lift")?.style.removeProperty("--gy-lroom");
        sc.scrollTop = 0;
        const sets = sc.querySelector(".gy-lsets");
        const edge = this._gymLiftEdge(sets);
        if (!sets || edge == null) return;
        let dy = sets.getBoundingClientRect().bottom - (edge - 8);
        if (dy <= 1) return;
        // The hero's name and best are never left cut under the header: past them entirely (the
        // header names the lift), or not at all.
        const nb = sc.querySelector(".gy-lnameb")?.getBoundingClientRect();
        const hb = sc.querySelector(".gy-pghead")?.getBoundingClientRect().bottom || 0;
        if (nb && nb.top - dy < hb && nb.bottom - dy > hb) dy = nb.bottom - hb;
        // The same for the To beat card (its hard shadow reaches 3 px below).
        const rb = sc.querySelector(".gy-lrec")?.getBoundingClientRect();
        if (rb && rb.top - dy < hb && rb.bottom + 3 - dy > hb) dy = rb.bottom + 3 - hb;
        // A page too short to scroll that far gets the room under today's sets (kept for this
        // lift's visit, so every redraw draws the same page).
        const room = Math.ceil(dy - (sc.scrollHeight - sc.clientHeight));
        if (room > 0) {
          s.liftRoom = { id, px: room };
          sc.querySelector(".gy-lift")?.style.setProperty("--gy-lroom", `${room}px`);
        }
        sc.scrollTop = dy;
      });
      return;
    }
    if (n > prev.n) {
      requestAnimationFrame(() => {
        const last = [...this.shadowRoot.querySelectorAll("#sheet .gy-lset")].pop();
        const edge = this._gymLiftEdge(last);
        if (!last || edge == null) return;
        const dy = last.getBoundingClientRect().bottom - (edge - 10);
        if (dy > 1)
          sc.scrollBy({
            top: dy,
            behavior: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
              ? "auto"
              : "smooth",
          });
      });
    }
  }

  // The screen y today's sets must stay above: the band's top when it is under them (portrait), or
  // the top of Done and Next lift when the band is beside them (a phone held sideways). Null when
  // neither covers the page (the band not stuck).
  _gymLiftEdge(el) {
    const root = this.shadowRoot;
    const ctl = root?.querySelector("#sheet .gy-lift .gy-lctl");
    if (!el || !ctl || getComputedStyle(ctl).position !== "sticky") return null;
    if (ctl.getBoundingClientRect().left < el.getBoundingClientRect().right)
      return ctl.getBoundingClientRect().top;
    const foot = root.querySelector("#sheet .gy-lfoot-side");
    return foot && getComputedStyle(foot).display !== "none" ? foot.getBoundingClientRect().top : null;
  }

  // The band changes height without a redraw of the page when the keyboard comes or goes (the rest
  // timer and Done / Next lift step aside under data-kb). When it grows back over today's sets,
  // the page scrolls just far enough that the newest set clears it again, so a tap aimed at a
  // set never lands on the band. Watched with one ResizeObserver, moved to each drawn band.
  _gymLiftWatchBand() {
    requestAnimationFrame(() => {
      const band = this.shadowRoot?.querySelector("#sheet .gy-lift .gy-lctl");
      if (!band || band === this._gymBandSeen?.el || typeof ResizeObserver !== "function") return;
      this._gymBandObs ||= new ResizeObserver((entries) => {
        const e = entries[entries.length - 1];
        const seen = this._gymBandSeen;
        const h = e.contentRect.height;
        if (!seen || seen.el !== e.target) return;
        const was = seen.h;
        seen.h = h;
        if (was == null || h <= was + 0.5) return;
        const sc = this.shadowRoot?.querySelector("#sheet .sheet");
        const last = [
          ...(this.shadowRoot?.querySelectorAll("#sheet .gy-lset, #sheet .gy-lnone") || []),
        ].pop();
        if (!sc || !last || getComputedStyle(e.target).position !== "sticky") return;
        const dy = last.getBoundingClientRect().bottom - (e.target.getBoundingClientRect().top - 8);
        if (dy > 1 && e.target.getBoundingClientRect().left <= last.getBoundingClientRect().left)
          sc.scrollTop += dy;
      });
      this._gymBandObs.disconnect();
      this._gymBandSeen = { el: band, h: null };
      this._gymBandObs.observe(band);
    });
  }

  // ---- Taps ------------------------------------------------------------------------------------

  _gymLiftAct(d, wo, w) {
    const redraw = () => this._queueRender(true);
    if (!w) return true;
    const entries = this._gymEntries(w);
    const named = (id) => entries.find((x) => x.exercise.id === id)?.exercise.name || "";
    const go = (id, dir) => {
      if (wo.cur !== id || wo.edit) this._gymSetCur(wo, id, w);
      this._gymCurRemember(w.id, id);
      wo.askRm = null;
      wo.order = false;
      wo.liftCat = null;
      // A new visit of a lift's page: the To beat card chooses its weight again and its chips start over.
      wo.liftRec = null;
      wo.chipsX = null;
      wo.view = "lift";
      this._gymLiftAnim(wo, dir);
      this._gymLiftFocus(wo);
    };
    const toList = () => {
      // A weight or reps typed but not logged stays for when the user comes back to this lift.
      if (wo.edit) this._gymSetCur(wo, wo.cur, w);
      else {
        wo.w = solAppLogic.gymStep(this._gymField("gym-w", wo.w), 0);
        const sides = this._gymDockSides(wo);
        if (!sides)
          wo.r = Math.max(1, Math.min(200, Math.round(Number(this._gymField("gym-r", wo.r)) || wo.r)));
      }
      wo.view = "log";
      this._gymLiftAnim(wo, "back");
      this._gymLiftFocus(wo);
    };
    switch (d.action) {
      case "l-open": {
        if (!entries.some((x) => x.exercise.id === d.ex)) return true;
        go(d.ex, "fwd");
        this._haptic("selection");
        redraw();
        return true;
      }
      case "l-back":
        toList();
        this._haptic("selection");
        redraw();
        return true;
      case "l-order":
        wo.order = !wo.order;
        wo.askRm = null;
        this._haptic("selection");
        redraw();
        return true;
      case "l-done": {
        const e = entries.find((x) => x.exercise.id === d.ex);
        if (!e || !e.sets.length || wo.edit) return true;
        this._gymDoneMark(w.id, d.ex, true);
        const next = this._gymNextOpen(w, d.ex);
        this._haptic("success");
        if (next) {
          go(next, "fwd");
          this._announce(`${e.exercise.name} done. Next: ${named(next)}`);
        } else {
          toList();
          this._announce(`${e.exercise.name} done. Every lift is done`);
        }
        redraw();
        return true;
      }
      case "l-undone":
        this._gymDoneMark(w.id, d.ex, false);
        this._haptic("selection");
        this._announce(`${named(d.ex)}: not done`);
        redraw();
        return true;
      case "l-next": {
        const next = this._gymLiftNextAfter(w, d.ex);
        this._haptic("selection");
        if (next) go(next.exercise.id, "fwd");
        else {
          const empty = this._gymLiftEmptyArea(w);
          if (empty) return this._gymWorkoutAct({ action: "pick", area: empty }, null);
          toList();
        }
        redraw();
        return true;
      }
    }
    return false;
  }
}
