// Guided routine mode: one step at a time in a full page with large buttons, for using a
// routine half-awake. Methods here are mixed into SolAppPanel (see panel/index.js).
//
// A page like the Gym workout ("‹ Routines", the routine's name, "1 of 3 done"
// under it), Done in the thumb zone, no Close (Back, a right swipe or Escape leave it). The card's
// own sideways drag is not the page's back swipe: the card carries data-hswipe, which the page
// swipe skips (nav.js PAGE_SWIPE_SKIP), and the "Then:" chips scroll sideways (also skipped).
//
// Done is optimistic: the step is marked on screen before the command goes
// (this._player.marks, also patched into the data with _applyPatch), the card is thrown off to the
// right (a ghost copy, _playerThrow) and the next step comes in at once (_playerAfterPatch). Each
// step has its own busy key (routine-step:<id>), so quick Done taps finish one step each, in
// order, and the same step can't be sent twice. "Stretch done · Undo" stays for 8 s and sends the
// same undo the Plan row sends; a failed Done puts the step back (it springs in from the right)
// with "Couldn't check off Stretch." and Retry. The card follows the finger: right is Done, left is
// Later (only when another step is left, else it stretches); past 96 px or a flick it goes.
// Finishing the last step celebrates once: the tick pops, the mascot hops, a sticker burst.
// Reduced motion: no throw, entry, tilt spring or burst; the step swaps in place (the finger
// still moves the card while dragging, and the haptics stay).

import { esc, pct } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { solMascot } from "../art.js";
import {
  SolDrag,
  solBurst,
  solCardTilt,
  solMs,
  solNow,
  solProgress,
  solReduced,
  solRowCommit,
  solRubber,
  solSlowAnim,
  SOL_EASE,
} from "../motion.js";

const PLAYER_SWIPE_PX = 96;
const PLAYER_UNDO_MS = 8000;

export class PlayerMethods {
  // Opening a routine that hasn't started starts it, the same as the Start button.
  _openPlayer(routineId, { skipName = null } = {}) {
    clearTimeout(this._playerUndoTimer);
    // marks: steps marked done here whose answer may not be in the data yet (stepId -> completion).
    // shown: the step on the card; nextFrom: how the next card comes in ("left" after a Done,
    // "right" after Later, "back" when a step returns); enter: the entry playing now.
    this._player = {
      routineId,
      later: [],
      skipName,
      marks: {},
      inflight: {},
      shown: null,
      nextFrom: null,
      enter: null,
      lastDone: null,
      celebrate: false,
    };
    this._openSheet({
      kind: "player",
      page: { back: this._planBackLabel(), title: this._findRoutine(routineId)?.name || "Routine" },
    });
    // It shows running at once and the key is free as soon as Sol accepts the start, so the
    // first Done isn't refused; Done taps queue behind the start (actions.js _routine).
    if (this._findRoutine(routineId)?.status === "pending") {
      this._applyPatch((src) => solAppLogic.patchRoutineStart(src, routineId));
      this._routine(
        routineId,
        "start",
        {},
        {
          early: true,
          onFail: () => {
            const r = (this._habitSource()?.routines || []).find((x) => x.routine_id === routineId);
            if (r && r.status === "in_progress" && !(r.completed_steps || 0)) {
              r.status = "pending";
              this._markPatched();
            }
          },
        },
      );
    }
  }

  // With the step taps still on their way drawn on top (rows.js _routineShown), so a refresh
  // after the first of several quick taps doesn't bring the later ones back for a moment.
  _findRoutine(routineId) {
    return this._routineShown(
      (this._habitSource()?.routines || []).find((r) => r.routine_id === routineId) || null,
    );
  }

  // Done on screen: done in the data, or marked here and still on its way.
  _playerDoneStep(s) {
    return Boolean(s.done || this._player?.marks?.[s.step_id]);
  }

  // The step on screen: the first one not done and not put off with Later. Once only put-off
  // steps remain, the one put off longest ago comes back, so Later keeps rotating through them
  // (logic.js playerPick, V-3).
  _playerStep(r) {
    // Right after I'm up, the dismiss step ("Get out of bed") is being checked off by the wake
    // script; skip it so the player (and read-aloud) starts on the real first step.
    const dismiss = this._player?.skipName;
    // Skipped steps (the button's double press) are passed over like done ones.
    const undone = (r.steps || []).filter(
      (s) => !this._playerDoneStep(s) && !s.skipped && s.name !== dismiss,
    );
    const id = solAppLogic.playerPick(
      undone.map((s) => s.step_id),
      this._player?.later || [],
    );
    return undone.find((s) => s.step_id === id) || null;
  }

  // done | short | later, from a button or the card's swipe (fromX: where the finger let go).
  // Returns false when nothing happened (so a swiped card springs back).
  _playerAction(kind, { fromX = 0 } = {}) {
    const r = this._findRoutine(this._player?.routineId);
    const step = r && this._playerStep(r);
    if (!step) return false;
    if (kind === "later") {
      const others = (r.steps || []).some(
        (s) => !this._playerDoneStep(s) && s.step_id !== step.step_id && s.name !== this._player.skipName,
      );
      if (!others) return false;
      this._playerThrow("left", fromX);
      this._player.nextFrom = "right";
      this._player.later = [...this._player.later.filter((id) => id !== step.step_id), step.step_id];
      this._queueRender(true);
      return true;
    }
    return this._playerMark(r.routine_id, step, kind === "short" ? "minimum" : null, { fromX });
  }

  // Marks one step done now and sends the same routine_action the Plan row sends.
  // `day`: the habit day it is for (a Retry passes the first tap's day), else the day on screen.
  _playerMark(routineId, step, completion, { fromX = 0, day = null } = {}) {
    const p = this._player;
    const id = step.step_id;
    const sendDay = day || this._habitSource()?.habit_day?.day || null;
    const sameDay = () => (this._habitSource()?.habit_day?.day || null) === sendDay;
    // Never the same step twice. A start or finish still on its way doesn't block it: the
    // write waits behind it in the routine's queue (actions.js _routine).
    if (!p || this._busy.has(`routine-step:${id}`) || p.marks[id]) return false;
    if (this.shadowRoot?.querySelector("#sheet .player[data-step]")?.dataset.step === id)
      this._playerThrow("right", fromX);
    p.marks[id] = completion || "full";
    p.nextFrom = "left";
    this._applyPatch((src) => solAppLogic.patchRoutineStep(src, routineId, id, true, completion));
    p.lastDone = { stepId: id, name: step.name, at: Date.now() };
    this._armPlayerUndo();
    const r = this._findRoutine(routineId);
    const last = Boolean(r) && !this._playerStep(r);
    // The finish celebrates at once (_playerAfterPatch) with its own success haptic.
    if (last) p.celebrate = true;
    this._queueRender(true);
    const run = this._routine(
      routineId,
      "done",
      { step_id: id, ...(completion ? { completion } : {}) },
      {
        busyKey: `routine-step:${id}`,
        day: sendDay,
        patch: null,
        haptic: last ? null : "success",
        // A Retry goes to the day of the first tap, even after the 4 AM rollover; only on
        // that same day does it mark the player again.
        retry: () => {
          const again = this._findRoutine(routineId)?.steps?.find((s) => s.step_id === id);
          if (again && this._player === p && sameDay())
            return this._playerMark(routineId, again, completion, { day: sendDay });
          return this._routine(
            routineId,
            "done",
            { step_id: id, ...(completion ? { completion } : {}) },
            { day: sendDay, ...(sameDay() ? {} : { patch: null }) },
          );
        },
        // Not saved: the step comes back (springing in from where it was thrown).
        onFail: () => {
          delete p.marks[id];
          if (sameDay()) solAppLogic.patchRoutineStep(this._habitSource(), routineId, id, false);
          if (p.lastDone?.stepId === id) p.lastDone = null;
          p.celebrate = false;
          if (this._player === p) this._playerReturn(id);
        },
      },
    );
    p.inflight[id] = run;
    run.finally(() => {
      if (p.inflight[id] === run) delete p.inflight[id];
    });
    return run;
  }

  // A step coming back onto the card (failed Done, Undo): what is on the card fades away and the
  // step springs in from the right.
  _playerReturn(stepId) {
    const p = this._player;
    if (!p) return;
    if (p.shown !== stepId) this._playerThrow("fade");
    p.nextFrom = "back";
    if (p.shown === stepId) p.shown = null; // replay the entry even if it is the card on screen
    this._queueRender(true);
  }

  // "Stretch done · Undo": the same undo the Plan row sends. A Done still on its way is waited
  // for (an undo can't overtake it); a Done that failed has already put the step back.
  async _playerUndo() {
    const p = this._player;
    const last = p?.lastDone;
    if (!last) return;
    p.lastDone = null;
    clearTimeout(this._playerUndoTimer);
    const id = last.stepId;
    const pending = p.inflight[id];
    if (pending && (await pending) === false) return;
    const routineId = p.routineId;
    delete p.marks[id];
    p.celebrate = false;
    solAppLogic.patchRoutineStep(this._habitSource(), routineId, id, false);
    this._markPatched();
    this._playerReturn(id);
    return this._routine(
      routineId,
      "undo",
      { step_id: id },
      {
        patch: null,
        // Not reopened after all: it is done again on screen.
        onFail: () => {
          solAppLogic.patchRoutineStep(this._habitSource(), routineId, id, true);
          if (this._player === p) this._queueRender(true);
        },
      },
    );
  }

  // What VoiceOver hears as the card changes: once per new step, and right after a Done it
  // leads with "Stretch done. Undo available." so the 8 s Undo is known before it goes. Said once
  // per step and per Done, so the 1 s redraws and the Undo line leaving don't repeat it.
  _playerSay(text, stepId) {
    const p = this._player;
    if (!p) return;
    const ld = p.lastDone && Date.now() - p.lastDone.at < PLAYER_UNDO_MS ? p.lastDone : null;
    const doneAt = ld ?? p.saidDone ?? null;
    if (p.saidStep === stepId && p.saidDone === doneAt && p.said) return;
    const fresh = ld && ld !== p.saidDone;
    p.said = true;
    p.saidStep = stepId;
    p.saidDone = doneAt;
    this._announce(fresh ? `${ld.name} done. Undo available. ${text}` : text);
  }

  // The Undo line waits while focus is inside it: a keyboard or VoiceOver user on the
  // button keeps it, checked when its time runs out (focus events can be missed, and a redraw
  // moves focus to the new button); leaving it starts a fresh 8 s.
  _undoFocused() {
    return Boolean(this.shadowRoot?.activeElement?.closest?.("#sheet .player-undo"));
  }

  _leftPlayerUndo() {
    const ld = this._player?.lastDone;
    if (!ld || this._undoFocused()) return;
    ld.at = Date.now();
    this._armPlayerUndo();
  }

  _armPlayerUndo() {
    clearTimeout(this._playerUndoTimer);
    this._playerUndoTimer = setTimeout(() => {
      // Focus on the Undo line when time runs out: it waits another 8 s.
      if (this._player?.lastDone && this._undoFocused()) {
        this._player.lastDone.at = Date.now();
        return this._armPlayerUndo();
      }
      if (this._player?.lastDone && Date.now() - this._player.lastDone.at >= PLAYER_UNDO_MS - 50) {
        this._player.lastDone = null;
        this._queueRender(true);
      }
    }, PLAYER_UNDO_MS);
  }

  // The card leaves: a copy of it (a ghost in the sheet, outside the body that re-renders) flies
  // off right (Done) or left (Later) from where the finger let go, or fades ("fade").
  _playerThrow(dir, fromX = 0) {
    if (solReduced()) return;
    const card = this.shadowRoot?.querySelector("#sheet .player[data-step]");
    const sheet = card?.closest(".sheet");
    if (!card || !sheet || card.offsetParent !== sheet) return;
    const ghost = card.cloneNode(true);
    ghost.classList.add("ghost");
    ghost.classList.remove("dragging");
    ghost.removeAttribute("data-step");
    ghost.removeAttribute("data-hswipe");
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    Object.assign(ghost.style, {
      left: `${card.offsetLeft}px`,
      top: `${card.offsetTop}px`,
      width: `${card.offsetWidth}px`,
      height: `${card.offsetHeight}px`,
      transform: "",
    });
    sheet.appendChild(ghost);
    // The live card is replaced by the next render; hide it so it never shows under the ghost.
    card.style.visibility = "hidden";
    const from = `translateX(${fromX}px) rotate(${solCardTilt(fromX)}deg)`;
    const frames =
      dir === "fade"
        ? [
            { transform: from, opacity: 1 },
            { transform: "translateY(16px) scale(0.94)", opacity: 0 },
          ]
        : [
            { transform: from },
            {
              transform: `translateX(${dir === "left" ? -120 : 120}%) rotate(${dir === "left" ? -12 : 12}deg)`,
            },
          ];
    const anim = solSlowAnim(
      ghost.animate?.(frames, {
        duration: dir === "fade" ? 200 : 220,
        easing: "cubic-bezier(0.4, 0, 0.2, 1)",
        fill: "forwards",
      }),
    );
    const gone = () => ghost.remove();
    if (anim?.finished) anim.finished.then(gone, gone);
    setTimeout(gone, solMs(400));
  }

  // After the player's body is drawn: the entry of a new step (once per step, resumed at the right
  // point if the body is redrawn mid-entry), and the finish celebration.
  _playerAfterPatch(body) {
    const p = this._player;
    if (!p) return;
    const card = body.querySelector(".player[data-step]");
    if (card) {
      const id = card.dataset.step;
      if (p.shown !== id) {
        // A new step starts at its top (a long step left the next one scrolled down).
        if (p.shown != null) {
          const sc = body.closest(".sheet");
          if (sc) sc.scrollTop = 0;
        }
        if (p.shown !== null || p.nextFrom === "back")
          p.enter = { stepId: id, from: p.nextFrom || "left", at: solNow() };
        p.shown = id;
        p.nextFrom = null;
      }
      const e = p.enter;
      if (e && e.stepId === id && !solReduced()) {
        const ms = e.from === "back" ? 360 : 320;
        const elapsed = (solNow() - e.at) / (globalThis.SOL_SLOWMO || 1);
        if (elapsed >= ms) p.enter = null;
        else {
          const frames =
            e.from === "back"
              ? [{ transform: "translateX(120%) rotate(12deg)" }, { transform: "none" }]
              : [
                  { transform: `translateX(${e.from === "right" ? 30 : -30}px) scale(0.94)`, opacity: 0 },
                  { transform: "none", opacity: 1 },
                ];
          const anim = solSlowAnim(card.animate?.(frames, { duration: ms, easing: SOL_EASE.spring }));
          if (anim) anim.currentTime = elapsed;
        }
      }
      return;
    }
    p.shown = "done";
    const tick = body.querySelector(".player-done .player-tick");
    if (!tick || !p.celebrate) return;
    p.celebrate = false;
    this._haptic("success");
    if (solReduced()) return;
    solSlowAnim(
      tick.animate?.(
        [
          { transform: "rotate(-6deg) scale(0.4)" },
          { transform: "rotate(-6deg) scale(1.15)", offset: 0.6 },
          { transform: "rotate(-6deg) scale(1)" },
        ],
        { duration: 460, easing: SOL_EASE.out },
      ),
    );
    this._mascotHop(body.querySelector(".player-done > .mascot"), 700);
    const r = tick.getBoundingClientRect();
    solBurst(this.shadowRoot, r.left + r.width / 2, r.top + r.height / 2, { count: 12 });
  }

  // The step card follows the finger sideways (pointer events; .player has touch-action pan-y,
  // so a vertical drag still scrolls or pulls the sheet down). Holds the render lock (kind
  // "player") while live; gives up if the sheet's own drag is live.
  _watchPlayerSwipe() {
    const root = this.shadowRoot;
    root.addEventListener("focusout", (event) => {
      if (!event.target.closest?.("#sheet .player-undo")) return;
      // After the focus has settled (a redraw puts it back on the new Undo button).
      setTimeout(() => this._leftPlayerUndo(), 0);
    });
    let g = null;
    const reset = (card) => {
      card.classList.remove("dragging", "armed");
      card.style.transform = "";
      card.style.setProperty("--p", "0");
      setTimeout(() => {
        if (!card.classList.contains("dragging")) {
          card.dataset.dir = "";
          card.style.removeProperty("--p");
        }
      }, solMs(360));
    };
    root.addEventListener("pointerdown", (event) => {
      g = null;
      const card = event.target.closest?.('#sheet .player[data-hswipe="player"]');
      // The Back edge zone is Back's (nav.js _backEdge), not the card's.
      if (!card || event.button > 0 || event.clientX < 20 || this._gesture || this._backEdge(event)) return;
      const s = (g = {
        card,
        pid: event.pointerId,
        drag: new SolDrag(event.clientX, event.clientY, { slop: 10, ratio: 1.2 }),
        live: false,
        x: 0,
        shown: 0,
        dir: "",
        allowed: false,
        armed: false,
      });
      // The card is the finger's from the moment it lands (V-2): a render in the first 10 px
      // can't replace it. A tap or a vertical drag (the sheet's own pull down) gives the lock back.
      // Ended from outside (cancel, hidden page, watchdog): the card goes back, nothing is sent.
      this._gestureStart("player", {
        el: card,
        pid: s.pid,
        held: true,
        reset: () => {
          if (g === s) g = null;
          reset(card);
        },
      });
    });
    root.addEventListener("pointermove", (event) => {
      if (!g || (g.pid != null && event.pointerId != null && event.pointerId !== g.pid)) return;
      const axis = g.drag.move(event.clientX, event.clientY);
      if (!axis) return;
      if (axis !== "x") {
        g = null;
        return void this._gestureEnd("player");
      }
      const { card } = g;
      if (!g.live) {
        g.live = true;
        card.classList.add("dragging");
        this._gestureLive("player");
      }
      this._gestureAlive();
      const x = g.drag.tx;
      if (x) g.dir = x > 0 ? "right" : "left";
      g.allowed = g.dir === "right" || (g.dir === "left" && card.dataset.later === "1");
      g.x = x;
      g.shown = g.allowed ? x : solRubber(x, 40);
      card.dataset.dir = g.allowed ? g.dir : "";
      card.style.setProperty(
        "--p",
        g.allowed ? solProgress(Math.abs(g.shown), PLAYER_SWIPE_PX).toFixed(3) : "0",
      );
      card.style.transform = `translateX(${g.shown.toFixed(1)}px) rotate(${solCardTilt(g.shown).toFixed(2)}deg)`;
      const armed = g.allowed && Math.abs(x) >= PLAYER_SWIPE_PX;
      if (armed !== g.armed) {
        g.armed = armed;
        card.classList.toggle("armed", armed);
        this._haptic("selection");
      }
    });
    const up = (cancel) => (event) => {
      const s = g;
      if (!s || (s.pid != null && event?.pointerId != null && event.pointerId !== s.pid)) return;
      g = null;
      this._gestureEnd("player");
      if (!s.live) return;
      // The click that follows a drag must not press what is under the finger.
      this._swallowClick = true;
      setTimeout(() => (this._swallowClick = false), 400);
      const go =
        !cancel &&
        solRowCommit(s.x, s.drag.vx(), s.allowed, { threshold: PLAYER_SWIPE_PX, flickV: 0.5, flickMin: 40 });
      if (go) {
        this._haptic("light");
        s.card.classList.remove("dragging", "armed");
        if (this._playerAction(s.dir === "right" ? "done" : "later", { fromX: s.shown }) !== false) return;
      }
      reset(s.card);
    };
    root.addEventListener("pointerup", up(false));
    root.addEventListener("pointercancel", up(true));
  }

  _renderPlayerSheet() {
    const r = this._findRoutine(this._player?.routineId);
    const sh = this._sheet;
    const paged = this._pageHasHead(sh);
    if (!r) {
      if (paged) Object.assign(sh.page, { title: "Routine", sub: "" });
      return `${paged ? "" : `<h3 id="sheet-title">Routine</h3>`}<p>This routine isn't scheduled today.</p>${paged ? "" : `<div class="actions"><button class="btn" data-act="close">Close</button></div>`}`;
    }
    const steps = r.steps || [];
    const done = steps.filter((s) => this._playerDoneStep(s)).length;
    // The header: the routine's name, its progress under it (patched in place).
    if (paged) Object.assign(sh.page, { title: r.name, sub: `${done} of ${steps.length} done` });
    // A thick candy-stripe bar with "2 of 5" beside it; the whole flow sits in .playerflow so the
    // sheet can take the full height (styles-sheets.js).
    // On a page read aloud sits at the bar's end (the header's title is the name); in a sheet it is
    // beside the title, as before.
    const speaking = this._readPref("player-speak", "") === "1";
    const speak = `<button class="iconbtn player-speak" data-act="player-speak" aria-pressed="${speaking}" aria-label="Read steps aloud"><ha-icon icon="${speaking ? "mdi:volume-high" : "mdi:volume-off"}"></ha-icon></button>`;
    const bar = `<div class="player-bar"><div class="progress candy c-sky" role="img" aria-label="${done} of ${steps.length} steps done"><i style="width:${pct(done, steps.length) * 100}%"></i></div><span aria-hidden="true">${done}/${steps.length}</span>${paged ? speak : ""}</div>`;
    // "Stretch done · Undo" for 8 s after a Done, in a slot that always takes the same room.
    const ld = this._player?.lastDone;
    const undo = `<div class="player-undo">${ld && (Date.now() - ld.at < PLAYER_UNDO_MS || this._undoFocused()) ? `<span>${esc(solAppLogic.shortName(ld.name))} done ·</span><button class="link-inline" data-act="player-undo" aria-label="Undo ${esc(ld.name)}">Undo</button>` : ""}</div>`;
    const dark = this.hasAttribute("dark");
    const step = this._playerStep(r);
    if (!step) {
      queueMicrotask(() => this._playerSay(`${r.name} done.`, null));
      // The finish: one big button back where the user came from (Back on a page), Close in a sheet.
      return `<div class="playerflow">${paged ? "" : `<h3 id="sheet-title">${esc(r.name)}</h3>`}${bar}${undo}
        <div class="player-done">${solMascot(dark)}<span class="player-tick"><ha-icon icon="mdi:check-bold"></ha-icon></span><div class="big">${esc(r.name)} done</div><p>${r.skipped_steps || 0 ? `${done} of ${steps.length} done, ${r.skipped_steps} skipped.` : `All ${steps.length} steps checked off.`}</p></div>
        <div class="actions">${paged ? `<button class="btn primary player-btn" data-act="page-back">Done</button>` : `<button class="btn primary player-btn" data-act="close">Close</button>`}</div></div>`;
    }
    const position = steps.findIndex((s) => s.step_id === step.step_id) + 1;
    queueMicrotask(() => {
      this._playerSay(`Step ${position} of ${steps.length}: ${step.name}`, step.step_id);
      this._speakStep(step);
    });
    // Elapsed time on this step (since the last check-off or the routine's start), Routinery-style.
    const lastDone =
      steps
        .map((s) => s.done_at)
        .filter(Boolean)
        .sort()
        .pop() || r.started_at;
    const since = lastDone ? Math.max(0, Math.floor((Date.now() - Date.parse(lastDone)) / 60_000)) : null;
    const after = steps.filter(
      (s) => !this._playerDoneStep(s) && s.step_id !== step.step_id && s.name !== this._player?.skipName,
    );
    const canLater = after.length > 0;
    // The card is a sticker you can flick: right is Done, left is Later (the stamps fade in with
    // the drag, styles-sheets.js).
    // Done stays at one height on every step. The card takes the room the actions leave, so
    // the pair row and the "Then" row are always drawn (empty on the last step) and the chips
    // scroll sideways in one row instead of wrapping. A chip marks that step done with the
    // same command as its row on Plan (routine-step → rows.js _routineStepTap → _playerMark).
    const pair = `<div class="player-pair"${step.minimum_name || canLater ? "" : ' aria-hidden="true"'}>${step.minimum_name ? `<button class="btn player-short" data-act="player-short">Did the short version</button>` : ""}${canLater ? `<button class="btn player-later" data-act="player-later">Later</button>` : ""}</div>`;
    const chips = after
      .map(
        (s) =>
          `<button class="chip player-chip" data-act="routine-step" data-routine="${esc(r.routine_id)}" data-step="${esc(s.step_id)}" data-done="0" aria-label="Mark ${esc(s.name)} done">${esc(s.name)}</button>`,
      )
      .join("");
    const next = `<div class="player-next"${after.length ? "" : ' aria-hidden="true"'}>${after.length ? `<b>Then:</b>${chips}` : ""}</div>`;
    // Drawn this frame: the right edge fades while chips run past it.
    requestAnimationFrame(() => this._playerChipsFade());
    // Read aloud is a 44 pt icon button, the same toggle as before.
    return `<div class="playerflow">${paged ? "" : `<div class="player-head"><h3 id="sheet-title">${esc(r.name)}</h3>${speak}</div>`}${bar}${undo}
      <div class="player sticker c-sun" data-hswipe="player" data-step="${esc(step.step_id)}" data-later="${canLater ? "1" : ""}">
        ${solMascot(dark, "small")}
        <span class="pstamp pdone" aria-hidden="true">Done</span>${canLater ? `<span class="pstamp plater" aria-hidden="true">Later</span>` : ""}
        <div class="eyebrow"><span class="well">Step ${position} of ${steps.length}</span>${since != null && since < 180 ? `<span>${since < 1 ? "just now" : `${since} min on this step`}</span>` : ""}</div>
        <div class="player-step">${esc(step.name)}</div>
        ${step.minimum_name ? `<p>Short version: ${esc(step.minimum_name)}</p>` : ""}
      </div>
      <div class="actions">
        <button class="btn primary player-btn" data-act="player-done">Done</button>
        ${pair}
        ${next}
        ${paged ? "" : `<button class="btn" data-act="close">Close</button>`}
      </div></div>`;
  }

  // The "Then:" row's right edge fades (.more) while chips lie past it, and stops fading once
  // it is scrolled to its end. Read again after each draw and on the row's own scroll.
  _playerChipsFade() {
    const row = this.shadowRoot?.querySelector("#sheet .player-next");
    if (!row) return;
    const set = () => row.classList.toggle("more", row.scrollLeft + row.clientWidth < row.scrollWidth - 2);
    if (!row._fadeOn) {
      row._fadeOn = true;
      row.addEventListener("scroll", set, { passive: true });
    }
    set();
  }

  // Optional: each new step is spoken, so the routine can be followed with the phone set down.
  _speakStep(step) {
    if (this._readPref("player-speak", "") !== "1" || !globalThis.speechSynthesis) return;
    if (this._spokenStep === step.step_id) return;
    this._spokenStep = step.step_id;
    try {
      speechSynthesis.cancel();
      speechSynthesis.speak(
        new SpeechSynthesisUtterance(
          step.minimum_name ? `${step.name}. Short version: ${step.minimum_name}.` : step.name,
        ),
      );
    } catch (_) {
      /* speech not available */
    }
  }
}
