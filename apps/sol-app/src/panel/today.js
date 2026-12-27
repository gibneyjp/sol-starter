// Today: a one-screen dashboard (hero, tiles, waiting-on-you pills, a short Up next) and live cards.
// It is a page of Plan (this._planView "today", _onTodayPage), opened from
// the Today card on Plan's dashboard (_todayCard, below), and drawn exactly as the Today tab was.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { DONE_STATUSES, SOL_APP_VERSION, SUB_PAGES, esc, num, pct } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { solMascot } from "../art.js";
import { bodyMap } from "../body.js";
import { solBurst, solMs, solReduced, solSlowAnim, SOL_EASE } from "../motion.js";

// The hero's check once tapped: filled, with a tick that draws itself (styles: .check.drawn).
const HERO_CHECK_DRAWN = `<span class="check on drawn"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4L18.5 8" pathLength="1"/></svg></span>`;
// The hero's check before it is tapped: an ink tick in the round button.
const HERO_CHECK = `<span class="check"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>`;

export class TodayMethods {
  // Attention count, the critical problems behind it, and whether it deserves a banner.
  _attention() {
    const id = this._config.attention_entity;
    const s = id && this._hass?.states[id];
    const count = s ? num(s.state) || 0 : 0;
    const critical = (this._config.critical || [])
      .filter((c) => this._hass?.states[c.entity]?.state === c.bad)
      .map((c) => c.label);
    // When problems clear, lower the remembered count so the next rise is noticed again.
    if (this._attentionSeen != null && count < this._attentionSeen) {
      this._attentionSeen = count;
      this._writePref("attention-seen", String(count));
    }
    return {
      count,
      critical,
      level: solAppLogic.attentionLevel(count, this._attentionSeen, critical.length > 0),
    };
  }

  // The count lives on the bell in the top bar. Only a critical problem gets a banner, and a slim
  // one: a single line that opens the same sheet as the bell.
  _attentionBanner() {
    const a = this._attention();
    if (a.level !== "banner" || !a.critical.length) return "";
    const title = a.critical.join(" · ");
    return `<button class="banner slim error" data-act="attention" aria-label="${esc(`${title}. Open details`)}"><ha-icon icon="mdi:alert-circle"></ha-icon><b>${esc(title)}</b><ha-icon class="chev" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
  }

  _openAttentionSheet() {
    const a = this._attention();
    this._attentionSeen = a.count;
    this._writePref("attention-seen", String(a.count));
    // A page with the standard header: Back names the tab it was opened from.
    this._openSheet({ kind: "attention", page: { back: this._tabName(), title: "Needs attention" } });
  }

  _attentionItems(source) {
    let list = this._hass?.states[source.entity]?.attributes?.entities;
    if (typeof list === "string")
      list = list
        .replace(/[[\]'"]/g, "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
    return Array.isArray(list) ? list : [];
  }

  _todayGrade() {
    const day = this._data?.habit_day?.current_day;
    const entry = (this._grades?.days || []).find((d) => d.day === day);
    return entry && entry.letter ? entry : null;
  }

  // The next alarm as a small chip in the top bar: one line, opens the wake sheet.
  // `bare` (the evening): the chip shows only the time ("7:00 AM", "No alarm"), since it is
  // always the coming morning and after midnight the long "Still Monday · day ends 4 AM" date
  // leaves it little room; the spoken label keeps the day.
  _alarmChip(next, today, bare = false) {
    if (!next) return "";
    const day = solAppLogic.relativeDay(next.wake_date, today);
    const short =
      day === "Today" || day === "Tomorrow"
        ? day
        : new Date(`${next.wake_date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" });
    const text = next.wake_time
      ? `${short} ${solAppLogic.formatClock(next.wake_time)}`
      : `${short}: no alarm`;
    const shown = bare ? (next.wake_time ? solAppLogic.formatClock(next.wake_time) : "No alarm") : text;
    // The button is 44 px tall for the tap; the chip drawn inside it is smaller (.tc-in).
    return `<button class="topchip" data-act="wake-sheet" data-date="${esc(next.wake_date)}" aria-label="${esc(`Next alarm: ${text}. Change it`)}"><span class="tc-in"><ha-icon icon="${next.wake_time ? "mdi:alarm" : "mdi:alarm-off"}"></ha-icon><span>${esc(shown)}</span></span></button>`;
  }

  // Checking a row off: the check draws at once, and once the data says it's done the row fades
  // out of Up next instead of vanishing. Keyed like the busy keys (habit:<occ>, task:<id>).
  // Any path that completes a row (the check, a swipe, the habit sheet) marks it here; nothing
  // else about the action changes. An entry lives only while its request runs, plus the moment
  // the row takes to leave, and never longer than 8 seconds.
  _markCompleting(key) {
    const map = (this._completing ||= new Map());
    this._pruneCompleting();
    map.set(key, { at: Date.now() });
    this._queueRender();
    // Redraw once the moment before the busy flag is set has passed, so a failure unchecks.
    setTimeout(() => this._queueRender(), 360);
  }

  // Drops entries that are too old, and entries whose request is over while the item stayed
  // (the action failed, or the item is still open): those must never animate later.
  _pruneCompleting(present = null) {
    const map = this._completing;
    if (!map?.size) return;
    const t = Date.now();
    for (const [key, c] of map) {
      if (t - c.at > 8_000 || (c.goneAt && t - c.goneAt >= this._leaveMs(c))) map.delete(key);
      else if (!c.goneAt && !this._busy.has(key) && t - c.at >= 300 && (!present || present.has(key)))
        map.delete(key);
    }
  }

  // How long a leaving Up next row stays as a ghost (its leave animation plus a frame).
  _leaveMs(c) {
    return solMs(c?.swiped ? 180 : 320);
  }

  _isCompleting(key) {
    const c = this._completing?.get(key);
    if (!c) return false;
    const t = Date.now();
    if (c.goneAt) return t - c.goneAt < this._leaveMs(c);
    if (t - c.at > 8_000) return false;
    return this._busy.has(key) || t - c.at < 300;
  }

  // Up next for this render, with rows that were just completed kept a moment to slide away. A
  // row leaves with an animation only when the previous Today render (moments ago, same tab
  // visit) still listed it; otherwise its entry is simply dropped.
  _upNextEntries(now = new Date()) {
    const entries = this._upNextList(now);
    // _setTab clears _lastUpNext, so a list from an earlier visit to Today never counts.
    const prev = Date.now() - (this._lastUpNextAt || 0) < 10_000 ? this._lastUpNext : null;
    this._lastUpNext = entries;
    this._lastUpNextAt = Date.now();
    return this._holdLeaving(entries, prev, "upnext");
  }

  // Up next as the data has it now, without leaving ghosts (also the Today card's Do next).
  _upNextList(now = new Date()) {
    const d = this._data;
    return solAppLogic.upNext({
      today: d.today,
      routine: solAppLogic.activeRoutine(this._todayRoutines()),
      tasks: d.tasks,
      events: this._calendars().length ? this._events || [] : [],
      school: this._viewDay ? null : d.school,
      now,
    });
  }

  // `entries` ({ key, ... }) with the rows that just left kept a moment as { ...entry, leaving:
  // true } ghosts, next to the neighbours they had in `prev` (the same list's previous render).
  // `list` names the list ("upnext" on Today): a ghost belongs
  // to the list it left, so another list never draws it.
  _holdLeaving(entries, prev, list) {
    const map = this._completing;
    if (!map?.size) return entries;
    const keys = new Set(entries.map((e) => e.key));
    this._pruneCompleting(keys);
    const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const t = Date.now();
    const out = [...entries];
    for (const [key, c] of map) {
      if (c.goneAt && c.list !== list) continue;
      if (keys.has(key)) {
        if (c.goneAt) map.delete(key); // back again (Undo): start clean
        continue;
      }
      if (!c.goneAt) {
        const i = prev ? prev.findIndex((e) => e.key === key) : -1;
        if (i < 0 || reduce) {
          map.delete(key);
          continue;
        }
        // Remember where it stood: the keys before and after it in the list it left.
        c.goneAt = t;
        c.list = list;
        c.entry = prev[i];
        c.before = prev
          .slice(0, i)
          .map((e) => e.key)
          .reverse();
        c.after = prev.slice(i + 1).map((e) => e.key);
        // A swiped row is already off screen: only its colour fades (160 ms), so its gap closes
        // sooner than a tapped row's 300 ms slide.
        c.swiped = Boolean(this._swipedOut?.has(key));
        setTimeout(() => this._queueRender(), this._leaveMs(c) + solMs(20));
      }
      if (t - c.goneAt >= this._leaveMs(c)) {
        map.delete(key);
        continue;
      }
      // Next to its nearest neighbour that is still listed; with none, it goes without a ghost.
      const at = (k) => out.findIndex((e) => e.key === k);
      const b = c.before.find((k) => at(k) >= 0);
      const a = b ? null : c.after.find((k) => at(k) >= 0);
      const pos = b ? at(b) + 1 : a ? at(a) : !out.length ? 0 : -1;
      if (pos >= 0) out.splice(pos, 0, { ...c.entry, leaving: true });
    }
    return out;
  }

  // Ticking down Up next with the thumb at one spot: a row just ticked stays put while its
  // request runs, then slides out as a ghost that takes no taps, so without this every other tap would
  // land on nothing. A tap in the check column of a row that is leaving, still completing or was
  // ticked here in the last 1.5 s goes to the check of the row after it (the one about to take
  // its place), when that row is open and has a check. Two taps closer than 200 ms are a double tap, not two ticks, so the
  // second is left alone. Listens once, in the capture phase, before panel/events.js _onClick.
  // Fix 5: only checks are exempt from the general tap guard (index.js _swapClick); a tap
  // that lands on a row body, an event row, "…" or a link right after a tick is dropped there,
  // before this runs, and a tap is never sent to a row that has no check.
  _upNextRetargetOn() {
    if (this._upRetargetOn || !this.shadowRoot) return;
    this._upRetargetOn = true;
    this.shadowRoot.addEventListener("click", (event) => this._upNextRetarget(event), true);
    this.shadowRoot.addEventListener("click", (event) => this._shutdownNoteTick(event), true);
  }

  // The shutdown sheet remembers the tasks it closed itself (Done or Tomorrow tapped in the
  // sheet), so only those may later show as closed when Sol no longer lists them.
  _shutdownNoteTick(event) {
    const f = this._sheet?.kind === "shutdown" ? this._sheet.frozen : null;
    const b =
      f &&
      event.target?.closest?.(
        '#sheet [data-act="task-done"][data-done="0"], #sheet [data-act="task-move"][data-to="tomorrow"]',
      );
    if (!b || b.disabled) return;
    (f.ticked ||= {})[b.dataset.task] = b.dataset.act === "task-done" ? "Done" : "Tomorrow";
  }

  _upNextRetarget(event) {
    // Keyboard, VoiceOver and code clicks (detail 0) always act on what they name.
    if (!this._onTodayPage() || this._sheet || event.detail === 0 || this._swallowClick) return;
    const card = event.target?.closest?.("#content .upnext");
    if (!card) return;
    const t = Date.now();
    // Going: sliding out, still sending, or ticked here in the last 1.5 s (a row can stand
    // unticked for a moment between its answer and the refresh that takes it away).
    const ticked = (this._upTicked ||= new Map());
    for (const [k, at] of ticked) if (t - at > 1_500) ticked.delete(k);
    // A tick only counts while its completion is still tracked: a failed write drops the entry
    // (index.js _runFailed), so tapping the same check again retries that row.
    const gone = (u) =>
      u.classList.contains("leaving") ||
      this._isCompleting(u.dataset.flip) ||
      (ticked.has(u.dataset.flip) && Boolean(this._completing?.has(u.dataset.flip)));
    const direct = event.target.closest('.hit[data-act="habit-done"], .hit[data-act="task-done"]');
    // A check that is still open acts as usual; one whose row is already going is passed on.
    if (direct && !gone(direct.closest(".up") || card)) {
      this._upTickAt = t;
      if (direct.closest(".up")?.dataset.flip) ticked.set(direct.closest(".up").dataset.flip, t);
      return;
    }
    const y = event.clientY;
    const ups = [...card.querySelectorAll(":scope > .up")];
    const at = ups.find((u) => {
      const r = u.getBoundingClientRect();
      return y >= r.top && y < r.bottom;
    });
    let next;
    if (at) {
      if (!gone(at)) return;
      next = ups.slice(ups.indexOf(at) + 1).find((u) => !gone(u));
    } else {
      // The gap a ghost just left, while the row below glides up into it (index.js FLIP).
      const below = ups.find((u) => u.getBoundingClientRect().top > y);
      if (!below || below.getBoundingClientRect().top - y > 56) return;
      next = gone(below) ? ups.slice(ups.indexOf(below) + 1).find((u) => !gone(u)) : below;
    }
    const hit = next?.querySelector('.hit[data-act="habit-done"], .hit[data-act="task-done"][data-done="0"]');
    if (!hit) return;
    const r = hit.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right) return;
    if (t - (this._upTickAt || 0) < 200) return;
    event.preventDefault();
    event.stopPropagation();
    this._upTickAt = t;
    ticked.set(next.dataset.flip, t);
    hit.click();
    // Fix 5: remembered as a tap on that check (index.js _swapClick), so a control that
    // is not a check and slides under the next tap is dropped.
    this._lastTap = { t: performance.now(), x: event.clientX, y: event.clientY, id: this._tapIdentity(hit) };
  }

  // One Up next row with a small leading cue so habits, tasks and events read apart at a glance.
  // data-flip (the entry's key): the rows below a leaving one glide up (index.js _patchSections).
  // A row that was swiped off leaves from where it is (off to the right): only its colour layer
  // fades (.up.leaving.swiped), instead of the 24 px slide a tapped row makes.
  _upNextRow(e, todayIso) {
    const d = this._data;
    const swiped = e.leaving && Boolean(this._swipedOut?.has(e.key));
    const cls = `up${e.leaving ? " leaving" : ""}${swiped ? " swiped" : ""}`;
    const hidden = `${e.leaving ? ' aria-hidden="true" inert' : ""} data-flip="${esc(e.key)}"`;
    if (e.type === "habit")
      return `<div class="${cls}" data-type="habit"${hidden}>${this._habitRow(e.item, { timing: true, leaving: e.leaving })}</div>`;
    if (e.type === "task")
      return `<div class="${cls}" data-type="task"${hidden}>${this._taskRow(e.item, d.tasks?.today || todayIso, { leaving: e.leaving })}</div>`;
    if (e.type === "event")
      return `<div class="${cls} c-${this._calSticker(e.item.calendar)}" data-type="event"${hidden}>${this._eventRow(e.item, 0, todayIso, { lead: true })}</div>`;
    if (e.type === "routine") {
      const r = e.item;
      const started = r.status === "in_progress";
      return `<div class="${cls}" data-type="routine"${hidden}><div class="row"><span class="lead"><ha-icon icon="mdi:playlist-play"></ha-icon></span><button class="main" style="text-align:left" data-act="tab" data-tab="plan" data-view="routines"><div class="title">${esc(r.name)}<span class="sr">, routine</span></div><div class="sub">Routine · ${r.completed_steps || 0}/${r.total_steps || 0} steps</div></button>
        <button class="minibtn primary" data-act="player" data-routine="${esc(r.routine_id)}" aria-label="${esc(`${started ? "Continue" : "Start"} ${r.name}`)}">${started ? "Continue" : "Start"}</button></div></div>`;
    }
    if (e.type === "school") {
      const a = e.item;
      const due = new Date(a.due_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      const late = e.rank === 0;
      const body = `<span class="lead"><ha-icon icon="mdi:school-outline"></ha-icon></span><div class="main"><div class="title">${esc(a.title)}</div><div class="sub">${late ? `<span class="when overdue">Due ${esc(due)} · late</span>` : `Due ${esc(due)}`}${a.course ? ` · ${esc(a.course)}` : ""}</div></div>`;
      return `<div class="${cls}" data-type="school"${hidden}>${a.url ? `<a class="row" href="${esc(a.url)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit">${body}<ha-icon class="trail" icon="mdi:open-in-new"></ha-icon></a>` : `<div class="row">${body}</div>`}</div>`;
    }
    return "";
  }

  // Foods to check and voice notes to review, as one line under Up next. A single kind opens
  // straight where it's handled; both open a small sheet that lists them.
  _reviewSummary() {
    return solAppLogic.reviewSummary((this._data?.food_review || []).length, this._inboxNeedsYou());
  }

  _openReview(to = null) {
    const r = this._reviewSummary();
    const target = to || r?.only;
    if (target === "food") {
      // The button that opened the sheet goes away with the tab switch: focus goes to the foods.
      this._sheetFocusReturn = null;
      if (this._sheet) this._closeSheet();
      // Progress → Food, scrolled to Foods to check, focus on its heading (panel/insights.js).
      this._jumpTo("review");
      return;
    }
    if (target === "voice") return this._openCaptureSheet("inbox");
    if (r) this._openSheet({ kind: "review" });
  }

  _renderReviewSheet() {
    const foods = (this._data?.food_review || []).length;
    const voice = this._inboxNeedsYou();
    const rows = [];
    if (foods)
      rows.push(
        `<button class="row" data-act="review-go" data-to="food"><span class="lead"><ha-icon icon="mdi:food-apple" style="color:var(--sol-ring-food)"></ha-icon></span><div class="main"><div class="title">${foods} food${foods === 1 ? "" : "s"} to check</div><div class="sub">Amounts Sol wasn't sure about, in Progress</div></div><ha-icon class="trail" icon="mdi:chevron-right"></ha-icon></button>`,
      );
    if (voice)
      rows.push(
        `<button class="row" data-act="review-go" data-to="voice"><span class="lead"><ha-icon icon="mdi:microphone-message" style="color:var(--sol-accent-ink)"></ha-icon></span><div class="main"><div class="title">${voice} voice note${voice === 1 ? "" : "s"} to review</div><div class="sub">Open the Sol chat</div></div><ha-icon class="trail" icon="mdi:chevron-right"></ha-icon></button>`,
      );
    return `<h3 id="sheet-title">To review</h3>${rows.length ? `<div class="card list">${rows.join("")}</div>` : `<p>Nothing left to review.</p>`}<div class="actions"><button class="btn" data-act="close">Close</button></div>`;
  }

  // Today is a dashboard that fits one screen: a compact header, the hero card (the one thing
  // that matters now), a grid of tiles (habits, tasks, routine, food, calendar, grade, home, and
  // tomorrow or school), a strip of things waiting on you, then a short Up next list. Every part
  // is its own section, so a state change redraws only its tile. `now` is a parameter so edge
  // states (morning, evening, past midnight) can be drawn on demand.
  _renderToday(now = new Date()) {
    // Between midnight and 4 AM Sol is still on yesterday's habit day; say so instead of
    // showing a date that disagrees with the data underneath.
    const habitDay = this._data?.habit_day?.current_day;
    const shown = habitDay ? new Date(`${habitDay}T12:00:00`) : now;
    let dateLabel = shown.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
    // After midnight the rule is spelled out: "Still Monday · day ends 4 AM".
    if (habitDay && habitDay !== solAppLogic.localIso(now))
      dateLabel = `Still ${shown.toLocaleDateString(undefined, { weekday: "long" })} · day ends 4 AM`;
    const d = this._data;
    const today = solAppLogic.localIso(now);
    const open = d ? solAppLogic.openHabits(d.today) : [];
    const active = d ? solAppLogic.activeRoutine(this._todayRoutines()) : null;
    // A routine not finished yet (started or not) keeps the day from being "done".
    const routineOpen = Boolean(active && active.status !== "completed");
    const evening = solAppLogic.showTomorrow(now, Boolean(d) && !open.length && !routineOpen);
    const wake = d ? this._wakeFor(solAppLogic.tomorrowTarget(now)) : null;
    // The alarm chip stays in the evening too: that is when the user changes tomorrow's alarm
    // (22:00, 23:40, 02:44), and it opens the same alarm sheet as the Tomorrow tile's alarm.
    // In the evening it names the morning the Tomorrow tile is about.
    // While the first data loads, a placeholder holds the alarm chip's row, so the page doesn't
    // shift down when the chip arrives.
    const chip = d
      ? evening && wake
        ? this._alarmChip(wake, today, true)
        : this._alarmChip(d.wake?.next, today)
      : this._error
        ? ""
        : `<span class="topchip skel-chip" aria-hidden="true"><span class="skel"></span></span>`;
    // The header is the shell's page header, as on every tab page: the Back row
    // "‹ Plan" (panel/nav.js _tabNav, drawn by _topbar), then the menu, the title "Today" and the
    // small mascot (sun by day, moon at night), the bell and refresh; under it the date with the
    // next-alarm chip. The greeting is the title's spoken label (as the title it was cut to
    // "Good mo…" at 320 px). _topbar's parts are placed by the .today-head flex layout
    // (styles-today.js).
    const head = () => {
      const bar = this._topbar(dateLabel, "Today")
        .replace('<div class="eyebrow">', '<div class="th-line"><div class="eyebrow">')
        .replace(
          "</div><h1>",
          `</div>${chip}</div><h1 class="greet" aria-label="${esc(`Today. ${solAppLogic.greeting(now)}`)}">`,
        );
      return `<div class="today-head">${solMascot(this.hasAttribute("dark"), "small")}${bar}</div>`;
    };
    // What's happening right now comes first; while the alarm runs, a critical banner waits
    // (the bell in the top bar still shows it).
    let html = this._sec("live") + this._renderLive();
    const alarmRunning =
      !this._tvOn() && (this._config.wake?.running || []).some((id) => this._hass.states[id]?.state === "on");
    const attention = alarmRunning ? "" : this._attentionBanner();
    // Desktop: the tiles, the attention banner and the Needs you pills are one right-hand
    // section (see the tile loop below); the phone keeps them as separate sections.
    const desk = this._isDesktop();
    const status = this._statusBanner("today");
    if (!desk || status) html += this._sec("attn") + attention;
    if (status) return head() + html + this._sec("status") + status;

    // Read before _upNextEntries resets it: null right after a tab change.
    const sameVisit = this._lastUpNext != null;
    const habits = solAppLogic.habitCounts(d.today);
    const routine = solAppLogic.routineCounts(this._todayRoutines());
    const grade = this._todayGrade();
    const food = solAppLogic.foodGlance(d.nutrition);
    const rest = this._isRest(d.habit_day?.current_day);
    const allDone = solAppLogic.dayAllDone(habits, routine);
    // Once a day, when everything is done: the celebration (_celebrateDay, shared with the card).
    const celebrate = this._celebrateDay("today");
    const entries = this._upNextEntries(now);
    const pick = solAppLogic.todayHero(entries, this._heroKey);
    this._heroKey = rest ? null : pick.hero?.key || null;
    // A new hero within the same visit (the last one was just done) slides in once.
    const heroId = rest ? "rest" : pick.hero?.key || "done";
    if (this._heroSeen?.key !== heroId)
      this._heroSeen = { key: heroId, at: this._heroSeen && sameVisit ? Date.now() : 0 };
    const swap = Date.now() - this._heroSeen.at < 600 ? " swap" : "";

    // Late evening: the Tomorrow tile becomes Shut down the day until it's done. The evening
    // order is worked out once per visit (_todayLate), so it never rebuilds under the user's eyes at
    // 20:00 or 21:00.
    if (!sameVisit) this._lateFrozen = null;
    const late = this._todayLate(now);
    const catchUp = this._lateFrozen.catchUp;
    const shutPending = late && this._readPref("shutdown", "") !== d.habit_day?.current_day;
    let tiles = this._dashTiles({
      now,
      today,
      habits,
      grade,
      food,
      rest,
      evening,
      wake,
      shutPending,
      sameVisit,
      heroKey: rest ? null : pick.hero?.key,
    });
    // From 8 PM the Shut down tile comes first, right under the deep work card.
    const shutFirst = shutPending && Boolean(evening && wake);
    if (shutFirst) tiles = [...tiles.filter(([k]) => k === "slot"), ...tiles.filter(([k]) => k !== "slot")];
    // At large text sizes every tile takes the full width; otherwise an odd one out does.
    const oneCol = (Number(this.style.getPropertyValue("--u")) || 1) >= 1.3;
    // The hero puts its button under the text from the first accessibility size (bigtext, 1.25:
    // beside it, Continue covered the end of "Next: Stretch · 1 of 3 done"), so the title
    // and its line keep their width.
    const bigHero = oneCol || this.hasAttribute("bigtext");
    const heroHtml =
      this._sec("hero") +
      this._renderHero(pick, {
        rest,
        swap: `${swap}${bigHero ? " big" : ""}`,
        celebrate,
        allDone,
        habits,
        grade,
        food,
        now,
      });
    // Deep work: the biggest part of the grade, right under the hero (panel/deep-work.js).
    // A failure there leaves the rest of Today drawn. While a session runs it goes above the hero
    // The timer is what the user came for.
    let dw = "";
    try {
      dw = this._renderDeepWorkCard();
    } catch (error) {
      console.error("Sol app: deep work card failed", error);
    }
    let dwRunning = false;
    try {
      dwRunning = Boolean(this._dwDay?.()?.active);
    } catch (_) {
      /* deep work state unavailable: keep the usual order */
    }
    // The order is decided once per visit. Otherwise Start or Stop on
    // the card would swap it with the hero in plain view and scroll the page. A session started
    // here stays under the hero until the next visit, and one running at the visit's start stays
    // on top after Stop.
    if (this._lateFrozen.dwFirst == null) this._lateFrozen.dwFirst = dwRunning;
    html += this._lateFrozen.dwFirst ? this._sec("dw") + dw + heroHtml : heroHtml + this._sec("dw") + dw;
    const shape = this._tileShape(tiles, oneCol);
    let i = 0;
    // Desktop: one "side" section holds the tiles (a two-column grid of their own), the attention
    // banner and the Needs you pills, so the right column lays out apart from the left one. The
    // phone's markup is the per-tile sections below it, unchanged.
    if (desk) {
      html += this._sec("side") + `<div class="today-side">`;
      // The side section is patched as one unit, so a focused tile would lose focus; note which
      // control it was and give it focus back once the patch is in (a microtask runs after it).
      const f = this.shadowRoot.activeElement;
      if (f?.closest?.(".today-side")) {
        const sel =
          f.tagName.toLowerCase() +
          [...f.attributes]
            .filter((x) => x.name.startsWith("data-"))
            .map((x) => `[${x.name}="${CSS.escape(x.value)}"]`)
            .join("");
        queueMicrotask(() => {
          const root = this.shadowRoot;
          if (!root.activeElement) root.querySelector(`.today-side ${sel}`)?.focus({ preventScroll: true });
        });
      }
    }
    // The phone: the Shut down tile (when it leads) apart from the other tiles, so the evening
    // order below can put it first.
    let lead = "";
    let tileHtml = "";
    for (const [key, t] of tiles) {
      let part = desk ? "" : this._sec(`t-${key}`);
      if (t) part += this._dashTile(key, t, i++, shape[key], sameVisit);
      if (!desk && shutFirst && key === "slot") lead += part;
      else tileHtml += part;
    }

    // Things waiting on you, as small pills; nothing at all when nothing is.
    const needs = this._renderNeeds(now, { shutdown: shutPending && !shutFirst });
    let needsHtml = "";
    if (desk) tileHtml += `${attention ? `<div class="today-attn">${attention}</div>` : ""}${needs}</div>`;
    else needsHtml = this._sec("needs") + needs;

    // Up next after the hero: three rows, then all of them on tap. From 9 PM to the 4 AM rollover
    // (the late catch-up sitting) every open item shows, with no "Show all".
    let up = this._sec("upnext");
    const list = rest ? entries : pick.rest;
    const live = list.filter((e) => !e.leaving);
    if (list.length) {
      const limit = 3;
      // "Show 1 more" would take the same room as the row itself.
      const all = catchUp || this._upNextOpen || live.length <= limit + 1;
      let shownRows = list;
      if (!all) {
        let n = 0;
        shownRows = list.filter((e) => (e.leaving ? n < limit : ++n <= limit));
      }
      const extra = live.length - shownRows.filter((e) => !e.leaving).length;
      const toggle =
        extra > 0
          ? `<button class="morerow" data-act="upnext-more" aria-expanded="false">Show all ${live.length}<ha-icon icon="mdi:chevron-down" aria-hidden="true"></ha-icon></button>`
          : !catchUp && this._upNextOpen && live.length > limit + 1
            ? `<button class="morerow" data-act="upnext-more" aria-expanded="true">Show fewer<ha-icon icon="mdi:chevron-up" aria-hidden="true"></ha-icon></button>`
            : "";
      // "Left" counts the to-dos only (the hero's included): events and school work happen, they aren't done.
      const todo = rest
        ? live.filter((e) => e.type === "habit" || e.type === "task" || e.type === "routine").length
        : pick.todo;
      // Nothing left to do after doing things: the done sticker instead of a grey count.
      const cleared = !todo && !rest && habits.done > 0;
      // The title and its count are one run (.ht), so the night backing (styles.js) sits behind the
      // words and the Plan link, not across the empty sky between them.
      up += `<h2><span class="ht">Up next${todo ? `<span class="count count-pill">${todo}<span class="sr"> left</span></span>` : cleared ? "" : `<span class="count">Nothing left to do</span>`}</span><button class="link" data-act="tab" data-tab="plan" data-view="habits">Plan</button></h2>
        ${cleared ? this._doneSticker("All done. Nice.") : ""}<div class="card list upnext">${shownRows.map((e) => this._upNextRow(e, today)).join("")}${toggle}</div>`;
      if (
        this._readPref("swipe-hint-seen", "") !== "1" &&
        live.some((e) => e.type === "habit" || e.type === "task")
      )
        up += `<p class="sub hint">Swipe right to complete, left for options.</p>`;
    }
    this._upNextRetargetOn();
    // From 8 PM to the 4 AM rollover: the Shut down tile, the pills (where Shut down waits
    // when no tile offers it) and Up next come before the other tiles. Otherwise the day order.
    html += late && !desk ? lead + needsHtml + up + tileHtml : lead + tileHtml + needsHtml + up;
    html += `${this._sec("foot")}<div class="foot">Sol ${SOL_APP_VERSION}${this._loadedAt ? ` · updated ${new Date(this._loadedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}${this._perfOn ? `<br>${esc(this._perfText())}` : ""}</div>`;
    return head() + html;
  }

  // Is it the evening layout (20:00 to the 4 AM rollover)? Worked out once per visit and kept
  // while the same screen stays open, so nothing reorders under the user's eyes at 20:00 or 21:00.
  // A new visit works it out again: another tab or Plan page, the app back to the front,
  // pull to refresh, a new habit day. Before anything froze it, the clock decides. Also holds
  // `catchUp` (21:00 to 4 AM: Up next shows every row) for _renderToday. Deep work and
  // Plan → Habits read this too. A new visit is announced by _lateReset.
  _todayLate(now = new Date()) {
    const key = `${this._tab}:${this._tab === "plan" ? this._planView || "" : ""}:${this._data?.habit_day?.current_day || ""}`;
    const f = this._lateFrozen;
    if (!f || f.key !== key || this._pullLoading) {
      const h = now.getHours();
      this._lateFrozen = { key, late: h >= 20 || h < 4, catchUp: h >= 21 || h < 4 };
    }
    return this._lateFrozen.late;
  }

  // A new visit starts: forget the frozen evening answer, so the next render of whatever
  // screen is shown works it out from the clock again. index.js calls it from _onVisible (the app
  // hidden or back), _setTab and _planGo; the render that follows those draws the new order.
  _lateReset() {
    this._lateFrozen = null;
    // A visit counter for screens that never call _todayLate (Manage, panel/manage.js).
    this._visitSeq = (this._visitSeq || 0) + 1;
    // Travel mode is on or off for the whole visit (panel/travel.js).
    this._tvVisit?.();
  }

  // Once a day, when every habit and the routine are done, a short celebration (Apple Fitness): a
  // toast (keeping the Undo of the tap that finished the day: the one most likely to need it), the
  // success haptic, a sticker burst and the mascot's hop. Checked by every draw of the two
  // screens where the last item is ticked from the day's summary: the Today page (`where`
  // "today": its hero, Up next, a sheet) and the Today card on Plan's dashboard ("card": its Do
  // next). The `celebrated` pref holds the day, so it plays once, on the screen that drew the
  // finishing tick, and the other never repeats it later. Nothing here takes layout space or
  // moves a control: the burst is a fixed layer over the page and the hop a transform
  // on the mascot's drawing. Returns true when it plays (the Today page's hero then pops once).
  _celebrateDay(where) {
    const d = this._data;
    if (!d || this._fromCache) return false;
    const day = d.habit_day?.current_day || "";
    if (this._isRest(d.habit_day?.current_day)) return false;
    const done = solAppLogic.dayAllDone(
      solAppLogic.habitCounts(d.today),
      solAppLogic.routineCounts(this._todayRoutines()),
    );
    if (!done || this._readPref("celebrated", "") === day) return false;
    this._writePref("celebrated", day);
    queueMicrotask(() => {
      this._showToast("Everything done today. That's a full day.", this._toastAction);
      this._haptic("success");
      const card = where === "card";
      const shown = card
        ? this._tab === "plan" && (this._planView || "dash") === "dash"
        : this._onTodayPage();
      const from =
        shown &&
        this.shadowRoot.querySelector(
          card ? "#content .todaycard .tc-next" : '#content [data-sec="hero"] .hero',
        );
      const r = from?.getBoundingClientRect();
      if (r?.width) solBurst(this.shadowRoot, r.left + r.width / 2, r.top + r.height / 2, { count: 12 });
      // The hop: the dashboard header's mascot from the card; Today's own (the default) otherwise.
      if (!card) this._mascotHop();
      else if (shown && !this._sheet)
        this._mascotHop(this.shadowRoot.querySelector("#content .plan-head > .mascot"));
    });
    return true;
  }

  // ---- The Today card: the old Today tab in brief, at the top of Plan's
  // dashboard. Three parts: a header (today's grade as a stamp) and three short lines (routine,
  // deep work, food), both of which open the Today page, and between them Do next, the first
  // habit or task of Up next (never a routine, an event or school work;
  // routines have their own line and tile) with the hero's
  // own Done (the same data-act="habit-done" / "task-done" markup, so it sends exactly the
  // hero's commands). Nothing on it moves under a finger
  // Do next is picked once per visit (keyed to the visit's _todayLate object, as Plan
  // → Habits does) and kept; once it is done its button turns into a tick in the same box, and
  // an Undo brings the button back. Every part has a fixed height whatever its state.
  _todayCard(now = new Date()) {
    const d = this._data;
    if (!d) return "";
    const day = d.habit_day?.current_day;
    const rest = this._isRest(day);
    this._todayLate(now);
    const live = rest ? [] : this._upNextList(now).filter((e) => !e.leaving);
    if (!this._cardVisit || this._cardVisit.of !== this._lateFrozen) {
      this._cardVisit = { of: this._lateFrozen, entry: solAppLogic.cardNext(live) };
    }
    const routines = this._todayRoutines();
    let dw;
    try {
      dw = this._dwDay?.() || null;
    } catch (_) {
      dw = null;
    }
    const c = solAppLogic.todayCard({
      grade: this._todayGrade(),
      rest,
      routines,
      dw,
      food: solAppLogic.foodGlance(d.nutrition),
      dwElapsed: dw?.active ? solAppLogic.dwElapsed(dw.active.started_at) : null,
    });
    // Travel mode has no routines, so no line for them.
    const away = this._tvOn();
    const chev = `<ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>`;
    const head = `<button class="tc-head" data-act="plan-sub" data-plan="today" aria-label="${esc(`Today, ${c.title}. Open Today`)}">${this._gradeStamp(c.letter)}<span class="main"><span class="k">Today</span><span class="title">${esc(c.title)}</span></span>${chev}</button>`;
    const line = (colour, icon, k, v) =>
      `<span class="tc-line"><span class="pbadge c-${colour}" aria-hidden="true"><ha-icon icon="${icon}"></ha-icon></span><b>${k}</b><span class="v">${esc(v)}</span></span>`;
    const lines = `<button class="tc-lines" data-act="plan-sub" data-plan="today" aria-label="${esc(`${away ? "" : `Routine ${c.routine}. `}Deep work ${c.deep}. Food ${c.food}. Open Today`)}">${away ? "" : line("sky", "mdi:playlist-play", "Routine", c.routine)}${line("grape", "mdi:head-lightbulb-outline", "Deep work", c.deep)}${line("sun", "mdi:silverware-fork-knife", "Food", c.food)}</button>`;
    return `<div class="card todaycard">${head}${this._todayCardNext(this._cardVisit.entry, live, { rest, now })}${lines}</div>`;
  }

  // The card's Do next strip for the visit's entry `e` (null: nothing to do), looked up again in
  // `live` (Up next now) so its status is the server's: still listed is open, gone is done (the
  // occurrence's own status says Done or Skipped).
  _todayCardNext(e, live, { rest, now }) {
    const d = this._data;
    const strip = (title, sub, act, kind = "") =>
      `<div class="tc-next sticker c-sun"><div class="main"><div class="k">Do next${kind ? ` · ${esc(kind)}` : ""}</div><div class="title">${esc(title)}</div><div class="sub">${esc(sub)}</div></div>${act}</div>`;
    const slot = (icon) =>
      `<span class="tc-act tc-icon" aria-hidden="true"><ha-icon icon="${icon}"></ha-icon></span>`;
    const tick = (word) =>
      `<span class="tc-act tc-ticked" role="img" aria-label="${esc(word)}"><ha-icon icon="mdi:check" aria-hidden="true"></ha-icon>${esc(word)}</span>`;
    if (rest) return strip("Taking today off", "Habits are skipped, so streaks hold", slot("mdi:sleep"));
    if (!e) return strip("Nothing left to do", "Open Today for the rest of the day", slot("mdi:check-all"));
    const cur = live.find((x) => x.key === e.key) || null;
    const todayIso = d.tasks?.today || solAppLogic.localIso(now);
    const doneBtn = (attrs, spoken, key) => {
      const busy = this._busy.has(key);
      return this._isCompleting(key)
        ? tick("Done")
        : `<button class="btn small tc-act tc-done${busy ? " busy" : ""}" ${attrs} aria-label="${esc(spoken)}"${busy ? ' aria-busy="true"' : ""}>Done</button>`;
    };
    if (e.type === "habit") {
      const h = (cur || e).item.habit;
      const o = (cur || e).item.occurrence;
      const key = `habit:${o.id}`;
      const timing = o.status === "missed" ? "overdue" : solAppLogic.habitTiming(h, now);
      const clock = h.preferred_time ? solAppLogic.formatClock(h.preferred_time) : "";
      const sub =
        timing === "overdue"
          ? `Overdue${clock ? ` · ${clock}` : ""}`
          : timing === "now"
            ? `Now${clock ? ` · ${clock}` : ""}`
            : clock || "Anytime";
      if (cur)
        return strip(
          h.name,
          sub,
          doneBtn(
            `data-act="habit-done" data-habit="${esc(h.id)}" data-occ="${esc(o.id)}"`,
            `Complete ${h.name}`,
            key,
          ),
          "Habit",
        );
      // Gone from Up next: a tick only for what the server says is done or skipped; otherwise
      // (canceled, or not in today's list any more) the slot's plain icon, never a false Done.
      const now2 = (d.today || []).find((x) => x.occurrence?.id === o.id)?.occurrence?.status;
      if (DONE_STATUSES.has(now2)) return strip(h.name, sub, tick("Done"), "Habit");
      if (now2 === "skipped") return strip(h.name, sub, tick("Skipped"), "Habit");
      return strip(h.name, sub, slot("mdi:repeat"), "Habit");
    }
    if (e.type === "task") {
      const t = (cur || e).item;
      const key = `task:${t.id}`;
      const overdue = Boolean(t.due_date && t.due_date < todayIso);
      const sub =
        [
          overdue
            ? `Overdue · ${solAppLogic.relativeDay(t.due_date, todayIso)}`
            : t.focused
              ? "Focus"
              : t.due_date
                ? solAppLogic.relativeDay(t.due_date, todayIso)
                : "",
          t.project_title && t.project_title !== "Inbox" ? t.project_title : "",
        ]
          .filter(Boolean)
          .join(" · ") || "Task";
      if (cur)
        return strip(
          t.title,
          sub,
          doneBtn(`data-act="task-done" data-task="${t.id}" data-done="0"`, `Complete ${t.title}`, key),
          "Task",
        );
      // Gone from Up next: a tick only when the task list says it is done (solAppLogic
      // cardTaskState). Moved to another day, or the list unavailable, shows the slot's icon.
      const state = solAppLogic.cardTaskState(d.tasks, t.id);
      if (state === "done") return strip(t.title, sub, tick("Done"), "Task");
      return strip(
        t.title,
        sub,
        slot(state === "unknown" ? "mdi:cloud-off-outline" : "mdi:calendar-arrow-right"),
        "Task",
      );
    }
    // cardNext only ever picks a habit or a task, so nothing else reaches here.
    return strip("Nothing left to do", "Open Today for the rest of the day", slot("mdi:check-all"));
  }

  // Today's routines as Plan → Routines draws them: step taps still on their way count as done
  // (rows.js _routineShown), so the hero, the tile and Up next never fall back to "2 of 5" while
  // writes are queued.
  _todayRoutines() {
    const list = this._data?.routines || [];
    return typeof this._routineShown === "function" ? list.map((r) => this._routineShown(r)) : list;
  }

  // The wake schedule's entry for one morning, or null when the schedule doesn't know it.
  _wakeFor(date) {
    const w = this._data?.wake;
    return [w?.next, ...(w?.upcoming || [])].find((x) => x && x.wake_date === date) || null;
  }

  // A short name for an Up next entry ("then: …" under the hero).
  _entryTitle(e) {
    if (e.type === "habit") return e.item.habit.name;
    if (e.type === "task") return e.item.title;
    if (e.type === "routine") return e.item.name;
    if (e.type === "event") return e.item.summary || "Event";
    return e.item.title || "";
  }

  // A number that changed since the last Today render moments ago cross-fades in once. Visiting
  // the tab again (sameVisit false) never animates, and unchanged numbers keep identical markup.
  // The mascot hops once: Today's header mascot when a habit or task is done while Today is
  // on screen (actions.js), or the given one (the routine player's finish). Played on the live node
  // with el.animate, never put in the markup, so a redraw can't replay it. Off under reduced motion.
  _mascotHop(el = null, ms = 600) {
    const node =
      el ||
      (this._onTodayPage() && !this._sheet
        ? this.shadowRoot?.querySelector("#content .today-head > .mascot")
        : null);
    const svg = node?.querySelector("svg");
    if (!svg || solReduced()) return;
    solSlowAnim(
      svg.animate?.(
        [
          { transform: "translateY(0) rotate(-6deg)" },
          { transform: "translateY(-10px) rotate(-3deg)", offset: 0.3 },
          { transform: "translateY(0) rotate(0)", offset: 0.6 },
          { transform: "translateY(-4px)", offset: 0.8 },
          { transform: "none" },
        ],
        { duration: ms, easing: SOL_EASE.out },
      ),
    );
  }

  _bump(key, v, sameVisit, onChange = null) {
    const seen = (this._sumSeen ||= {});
    const s = seen[key];
    if (!s || s.v !== v) {
      seen[key] = { v, at: s && sameVisit ? Date.now() : 0 };
      if (seen[key].at) onChange?.();
    }
    return Date.now() - seen[key].at < solMs(600) ? " bump" : "";
  }

  // The hero card ("Do next"): the first entry of Up next as one big sun sticker, with its own
  // action (the check runs the same habit-done / task-done / player actions as the rows, so the
  // tick, busy state and Undo behave the same). "Then: ..." sits under the card. Only a habit or
  // a task is ever the hero. With none left it is the day's wrap-up (a mint sticker; it
  // says "Habits and tasks done" while a routine is still open); on a rest day, the rest card.
  _renderHero({ hero, then, todo = 0 }, { rest, swap, celebrate, allDone, habits, grade, food, now }) {
    const d = this._data;
    const thenLine = then.length
      ? `<div class="hero-then"><b>Then:</b> ${then.map((e) => esc(this._entryTitle(e))).join(", ")}</div>`
      : "";
    if (rest) {
      return `<div class="card hero sticker c-grape${swap}" data-kind="rest">
        <div class="hero-main"><span class="hero-k"><span class="hero-lbl">Rest day</span></span><span class="hero-tr"><span class="hero-t sm">Taking today off</span></span><span class="hero-m wrap">Habits are skipped, so streaks hold. Today isn't graded.</span></div>
        <div class="hero-act"><span class="hero-ic" aria-hidden="true"><ha-icon icon="mdi:sleep"></ha-icon></span></div>
        <button class="hero-foot" data-act="rest-off" data-day="${esc(d.habit_day?.current_day || "")}">Not resting after all</button></div>`;
    }
    if (!hero) {
      const facts = [];
      if (habits.total) facts.push(`All ${habits.total} habit${habits.total === 1 ? "" : "s"} handled`);
      if (food && food.goal) facts.push(`${food.cal.toLocaleString()} of ${food.goal.toLocaleString()} kcal`);
      const wind = (this._config.wind_down || [])
        .filter((w) => this._hass.states[w.entity])
        .map(
          (w) =>
            `<button class="chip" data-act="press" data-entity="${esc(w.entity)}"><ha-icon icon="${esc(w.icon || "mdi:play")}"></ha-icon>${esc(w.name)}</button>`,
        )
        .join("");
      const side = grade
        ? `<button class="hero-grade stamp" data-act="dash" data-to="grades" aria-label="${esc(`Today's grade ${grade.letter}. Show grades`)}"><span>${esc(grade.letter)}</span></button>`
        : `<span class="hero-ic" aria-hidden="true"><ha-icon icon="mdi:check-all"></ha-icon></span>`;
      return `<div class="card hero sticker c-mint${swap}${allDone ? " all-done" : ""}${celebrate ? " celebrate" : ""}" data-kind="done">
        <div class="hero-main"><span class="hero-k"><span class="hero-lbl">${habits.total && !todo ? "Day done" : "Today"}</span></span><span class="hero-tr"><span class="hero-t sm">${!habits.total ? "No habits yet" : todo ? "Habits and tasks done" : "Nothing left to do"}</span></span>${facts.length ? `<span class="hero-m">${esc(facts.join(" · "))}</span>` : ""}</div>
        <div class="hero-act">${side}</div>
        ${habits.total ? "" : `<button class="hero-foot" data-act="habit-edit">Add your first habit</button>`}
        ${wind ? `<div class="hero-wind"><span class="lbl">Wind down</span><div class="chips">${wind}</div></div>` : ""}
      </div>${wind ? "" : thenLine}`;
    }
    const e = hero;
    // "DO NEXT", the kind as a small chip, and a tomato chip when it is late.
    const label = (kind, c, late = "") =>
      `<span class="hero-k"><span class="hero-lbl">Do next</span><span class="hero-kind c-${c}">${esc(kind)}</span>${late ? `<span class="hero-late">${esc(late)}</span>` : ""}</span>`;
    const detail = (parts) =>
      parts.filter(Boolean).length ? `<span class="hero-m">${parts.filter(Boolean).join(" · ")}</span>` : "";
    const card = (body, act) =>
      `<div class="card hero sticker c-sun${swap}" data-kind="${e.type}">${body}${act ? `<div class="hero-act">${act}</div>` : ""}</div>${thenLine}`;
    const done = (cls, attrs, spoken, busy, completing) =>
      `<button class="hero-check${cls}${busy ? " busy" : ""}${completing ? " completing" : ""}" ${attrs} aria-label="${esc(spoken)}" ${busy ? 'aria-busy="true"' : ""}>${completing ? HERO_CHECK_DRAWN : HERO_CHECK}</button>`;
    if (e.type === "habit") {
      const h = e.item.habit;
      const o = e.item.occurrence;
      const key = `habit:${o.id}`;
      const timing = o.status === "missed" ? "overdue" : solAppLogic.habitTiming(h, now);
      const clock = h.preferred_time ? solAppLogic.formatClock(h.preferred_time) : "";
      const when =
        timing === "overdue"
          ? `Overdue${clock ? ` · ${clock}` : ""}`
          : timing === "now"
            ? `Now${clock ? ` · ${clock}` : ""}`
            : clock || "Anytime";
      const meta = [
        esc(
          timing === "overdue"
            ? clock
            : timing === "now"
              ? `Now${clock ? ` · ${clock}` : ""}`
              : clock || "Anytime",
        ),
      ];
      if (h.target_value && h.habit_type !== "boolean")
        meta.push(esc(`${num(h.target_value)} ${h.target_unit || ""}`.trim()));
      if (o.status === "missed") meta.push("missed, still counts");
      else if (e.item.recovery_suggested && h.allow_minimum_consistency && h.minimum_value != null)
        meta.push("start small today");
      const streak = this._streakFor(e.item);
      const shown = streak != null && streak >= 2;
      // The streak chip's line is kept from the first draw, under the
      // name, so the card never grows when the habit's history arrives (the chip shows in it then)
      // and Start deep work below never moves. With no streak the line stays, empty.
      const streakHtml = shown
        ? `<span class="hero-streak well tilt">${streak} day streak</span>`
        : `<span class="hero-streak well tilt ghost" aria-hidden="true">0 day streak</span>`;
      const body = `<button class="hero-main" data-act="habit-menu" data-habit="${esc(h.id)}" aria-label="${esc(`${h.name}, habit, ${when}${shown ? `, ${streak} day streak` : ""}. Options`)}">${label("Habit", "mint", timing === "overdue" ? "Overdue" : "")}<span class="hero-tr has-sl"><span class="hero-t">${esc(h.name)}</span>${streakHtml}</span>${detail(meta)}</button>`;
      return card(
        body,
        done(
          "",
          `data-act="habit-done" data-habit="${esc(h.id)}" data-occ="${esc(o.id)}"`,
          `Complete ${h.name}`,
          this._busy.has(key),
          this._isCompleting(key),
        ),
      );
    }
    if (e.type === "task") {
      const t = e.item;
      const key = `task:${t.id}`;
      const todayIso = d.tasks?.today || solAppLogic.localIso(now);
      const overdue = Boolean(t.due_date && t.due_date < todayIso);
      const when = overdue
        ? `Overdue · ${solAppLogic.relativeDay(t.due_date, todayIso)}`
        : t.focused
          ? "Focus"
          : t.due_date
            ? solAppLogic.relativeDay(t.due_date, todayIso)
            : "";
      const meta = [
        overdue ? solAppLogic.relativeDay(t.due_date, todayIso) : when,
        t.priority >= 3 ? "high priority" : "",
        t.project_title && t.project_title !== "Inbox" ? t.project_title : "",
        t.repeats ? "repeats" : "",
      ].map(esc);
      const body = `<button class="hero-main" data-act="task-open" data-task="${t.id}" aria-label="${esc(`${t.title}, task${when ? `, ${when}` : ""}. Details`)}">${label("Task", "pink", overdue ? "Overdue" : "")}<span class="hero-tr"><span class="hero-t">${esc(t.title)}</span></span>${detail(meta)}</button>`;
      return card(
        body,
        done(
          " square",
          `data-act="task-done" data-task="${t.id}" data-done="0"`,
          `Complete ${t.title}`,
          this._busy.has(key),
          this._isCompleting(key),
        ),
      );
    }
    // todayHero only ever picks a habit or a task.
    return "";
  }

  // "in 1 h 20 min" for the calendar tile.
  _inLabel(start, now) {
    const mins = Math.max(1, Math.round((start.getTime() - now.getTime()) / 60_000));
    if (mins < 60) return `in ${mins} min`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `in ${h} h${m ? ` ${m} min` : ""}`;
  }

  // Today's fiber, like the Progress food card: summed from today's foods when the total is not
  // reported, against the goal from the payload or the panel config (fiber_goal).
  _fiberGlance() {
    const n = this._data?.nutrition;
    if (!n || !n.available) return null;
    const value =
      n.totals?.fiber != null
        ? num(n.totals.fiber) || 0
        : (n.items || []).reduce((s, i) => s + (num(i.fiber) || 0), 0);
    const goal = num(n.goals?.fiber) || num(this._config.fiber_goal) || 0;
    return { value: Math.round(value), goal: Math.round(goal), p: pct(value, goal) };
  }

  // The tiles in their fixed order, as [key, tile or null]. A null tile is left out and the grid
  // closes up; the keys stay, so every tile keeps its own section. Each tile names its sticker
  // colour (c); grade, calendar and food have their own layouts (kind).
  _dashTiles({ now, today, habits, grade, food, rest, evening, wake, shutPending, heroKey = null }) {
    const d = this._data;
    const out = [];
    // Grade: today's letter as a round stamp on a mint sticker, and yesterday's beside it. With no
    // letter yet (or a rest day) it is a plain half tile beside Habits, not the tall stamp.
    const day = d.habit_day?.current_day;
    const prev = day ? (this._grades?.days || []).find((g) => g.day === solAppLogic.addDays(day, -1)) : null;
    // In the morning (4 AM to noon) "Yesterday B+" is its own 44 pt target that opens yesterday's
    // grade sheet, the one Progress → Grades opens for that day. On the phone only: the
    // desktop side grid has no per-tile section to hold the second button.
    const yday = prev?.letter && solAppLogic.routineLeads(now) && !this._isDesktop() ? prev : null;
    const spokenGrade = `${rest ? "Grade: today isn't graded" : grade ? `Today's grade ${grade.letter}${grade.score != null ? `, ${solAppLogic.gradePoints(grade.score)} points` : ""}` : "No grade yet today"}${prev?.letter && !yday ? `, yesterday ${prev.letter}` : ""}. Show grades`;
    out.push([
      "grade",
      grade && !rest
        ? {
            kind: "grade",
            k: "Today's grade",
            c: "mint",
            value: grade.letter,
            sub:
              grade.score != null
                ? `${solAppLogic.gradePoints(grade.score)} points${grade.final ? "" : " so far"}`
                : "Today",
            pill: prev?.letter && !yday ? `Yesterday ${prev.letter}` : "",
            act: { act: "dash", to: "grades" },
            spoken: spokenGrade,
            yday,
          }
        : {
            k: "Today's grade",
            icon: "mdi:trophy-outline",
            c: "mint",
            value: "–",
            line: rest
              ? "Not graded today"
              : yday
                ? ""
                : prev?.letter
                  ? `Yesterday ${prev.letter}`
                  : "No grade yet",
            act: { act: "dash", to: "grades" },
            spoken: spokenGrade,
            yday: rest ? null : yday,
          },
    ]);
    // Habits: done of total, a dot per habit, and what is next or overdue.
    const open = rest ? [] : solAppLogic.openHabits(d.today);
    const overdue = open.filter(
      (h) => h.occurrence.status === "missed" || solAppLogic.habitTiming(h.habit, now) === "overdue",
    ).length;
    const plan = { act: "tab", tab: "plan", view: "habits" };
    out.push([
      "habits",
      rest
        ? {
            k: "Habits",
            icon: "mdi:sleep",
            c: "mint",
            value: "Rest",
            line: "Streaks hold",
            act: plan,
            spoken: "Habits, rest day, streaks hold. Open Habits",
          }
        : habits.total
          ? {
              // "5 left", as Plan counts them; the dots show what is done.
              k: "Habits",
              icon: "mdi:check-circle-outline",
              c: "mint",
              value: open.length ? open.length : "Done",
              unit: open.length ? "left" : "",
              valueTone: open.length ? "" : "good",
              // A dot per habit while they fit on one line; past that a bar.
              dots: habits.total <= 8 ? habits : null,
              bars: habits.total > 8 ? [{ p: habits.done / habits.total, c: "mint" }] : null,
              line: overdue
                ? `${overdue} overdue`
                : open.length
                  ? `Next: ${open[0].habit.name}`
                  : `${habits.done} of ${habits.total}`,
              lineTone: overdue ? "bad" : open.length ? "" : "good",
              act: plan,
              spoken: `Habits, ${habits.done} of ${habits.total} done${overdue ? `, ${overdue} overdue` : ""}. Open Habits`,
            }
          : {
              k: "Habits",
              icon: "mdi:check-circle-outline",
              c: "mint",
              value: "–",
              line: "None yet",
              act: plan,
              spoken: "Habits, none yet. Open Habits",
            },
    ]);
    // Tasks: due today and overdue, and the first one by name.
    const tg = solAppLogic.taskGlance(d.tasks);
    out.push([
      "tasks",
      tg
        ? {
            k: "Tasks",
            icon: "mdi:checkbox-marked-outline",
            c: "sun",
            value: tg.due,
            unit: "due",
            tag: tg.overdue ? `${tg.overdue} overdue` : "",
            line: tg.first || "Nothing due",
            act: { act: "tab", tab: "plan", view: "tasks" },
            spoken: `Tasks, ${tg.due} due today${tg.overdue ? `, ${tg.overdue} overdue` : ""}${tg.first ? `. First: ${tg.first}` : ""}. Open Tasks`,
          }
        : {
            k: "Tasks",
            icon: "mdi:checkbox-marked-outline",
            c: "sun",
            value: "–",
            line: "Tasks unavailable",
            act: { act: "tab", tab: "plan", view: "tasks" },
            spoken: `Tasks unavailable. ${solAppLogic.tasksProblem(d.tasks)} Open Tasks`,
          },
    ]);
    // Routine: the open one (or the last finished), its steps as a candy-stripe bar.
    const routines = this._todayRoutines();
    const r = solAppLogic.activeRoutine(routines) || routines[routines.length - 1] || null;
    // Not when the hero already is this routine: the tile would repeat it.
    if (r && heroKey !== `routine:${r.routine_id}`) {
      const done = r.status === "completed" || (r.total_steps && r.completed_steps >= r.total_steps);
      // Same rule as the hero: before noon the one-step player, after noon the checklist on
      // Plan → Routines, where the user ticks several steps at once.
      const leads = solAppLogic.routineLeads(now);
      const verb = r.status === "in_progress" ? "Continue" : "Start";
      out.push([
        "routine",
        {
          k: r.name,
          icon: "mdi:playlist-play",
          c: "sky",
          value: done ? "Done" : `${r.completed_steps || 0}`,
          unit: done ? "" : `of ${r.total_steps || 0}`,
          valueTone: done ? "good" : "",
          bars: [{ p: pct(r.completed_steps, r.total_steps), c: "sky" }],
          go: done ? "" : leads ? verb : "Tick steps",
          act:
            done || !leads
              ? { act: "tab", tab: "plan", view: "routines" }
              : { act: "player", routine: r.routine_id },
          spoken: done
            ? `Routine ${r.name}, done. Show routines`
            : `Routine ${r.name}, ${r.completed_steps || 0} of ${r.total_steps || 0} steps. ${leads ? verb : "Tick steps"}`,
        },
      ]);
    } else out.push(["routine", null]);
    out.push(["gym", this._gymTile(day)]);
    // Calendar: the next event today, or the next one on a later day, in a well on a sky sticker.
    if (this._calendars().length) {
      const cal = { kind: "cal", k: "Calendar", c: "sky", act: { act: "calendar-week" } };
      if (this._calendarFailed)
        Object.assign(cal, {
          title: "Didn't load",
          line: "Tap for the week",
          spoken: "Calendar didn't load. Show the week",
        });
      else if (!this._events)
        Object.assign(cal, { title: "Loading", spoken: "Calendar loading. Show the week" });
      else {
        const nx = solAppLogic.nextEvent(this._events, now);
        const ev = nx?.event;
        const s = ev && solAppLogic.eventStart(ev);
        const clockFull =
          s && !solAppLogic.isAllDay(ev)
            ? s.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
            : "";
        const [clock, ampm] = clockFull ? clockFull.split(" ") : ["", ""];
        if (!ev)
          Object.assign(cal, {
            title: "Free",
            line: "Nothing this week",
            spoken: "Calendar, nothing this week. Show the week",
          });
        else if (nx.today) {
          Object.assign(
            cal,
            nx.now
              ? { time: "Now", title: ev.summary || "(No title)", line: "Happening now" }
              : clockFull
                ? { time: clockFull, title: ev.summary || "(No title)", line: this._inLabel(s, now) }
                : { time: "All day", title: ev.summary || "(No title)", line: "Today" },
          );
          cal.spoken = `Calendar, ${nx.now ? "now" : clock ? `next at ${clock} ${ampm || ""}` : "all day today"}: ${ev.summary || "an event"}. Show the week`;
        } else {
          const rel = solAppLogic.relativeDay(solAppLogic.localIso(s), today);
          const short =
            rel === "Tomorrow" ? "Tomorrow" : s.toLocaleDateString(undefined, { weekday: "short" });
          Object.assign(cal, {
            time: `${short}${clockFull ? ` ${clockFull}` : ""}`,
            title: ev.summary || "(No title)",
            line: "Nothing more today",
            spoken: `Calendar, nothing more today. Next: ${ev.summary || "an event"}, ${rel}${clock ? ` at ${clock} ${ampm || ""}` : ""}. Show the week`,
          });
        }
      }
      out.push(["cal", cal]);
    } else out.push(["cal", null]);
    // Food: calories, protein and fiber as candy-stripe bars against their goals.
    const fiber = food ? this._fiberGlance() : null;
    const of = (v, g, unit = "") =>
      g ? `${v.toLocaleString()} of ${g.toLocaleString()}${unit}` : `${v.toLocaleString()}${unit || " kcal"}`;
    out.push([
      "food",
      food
        ? {
            kind: "food",
            k: "Food",
            icon: "mdi:food-apple",
            c: "pink",
            rows: [
              {
                label: "Calories",
                p: food.calPct,
                c: food.over ? "tomato" : "sun",
                text: of(food.cal, food.goal),
              },
              ...(food.protein != null
                ? [
                    {
                      label: "Protein",
                      p: food.proteinPct || 0,
                      c: "sky",
                      text: of(food.protein, food.proteinGoal, " g"),
                    },
                  ]
                : []),
              ...(fiber
                ? [{ label: "Fiber", p: fiber.p, c: "mint", text: of(fiber.value, fiber.goal, " g") }]
                : []),
            ],
            act: { act: "dash", to: "food" },
            spoken: `Food, ${food.cal}${food.goal ? ` of ${food.goal}` : ""} kilocalories${food.protein != null ? `, ${food.protein}${food.proteinGoal ? ` of ${food.proteinGoal}` : ""} grams protein` : ""}${fiber ? `, ${fiber.value}${fiber.goal ? ` of ${fiber.goal}` : ""} grams fiber` : ""}. Show food`,
          }
        : null,
    ]);
    // Tomorrow (from 5 PM or once the day is done; Shut down the day from 8 PM), else School.
    const target = solAppLogic.tomorrowTarget(now);
    if (evening && wake) {
      const bed = wake.wake_time
        ? solAppLogic.bedtimeStatus(wake.wake_time, Number(this._config.sleep_hours) || 0, now)
        : null;
      const bedText =
        bed && bed.left >= -60
          ? `${bed.left <= 0 ? "Bedtime was" : "Bed by"} ${bed.clock.replace(":00 ", " ")}`
          : wake.source === "override"
            ? "Changed for that morning"
            : wake.wake_time
              ? "Usual time"
              : "Tap to set one";
      const [clock, ampm] = wake.wake_time ? solAppLogic.formatClock(wake.wake_time).split(" ") : ["", ""];
      const {
        habits: openH,
        tasks: openT,
        routine: openR,
      } = shutPending ? this._shutdownItems() : { habits: [], tasks: [], routine: null };
      const loose = [
        openH.length ? `${openH.length} habit${openH.length === 1 ? "" : "s"}` : "",
        openT.length ? `${openT.length} task${openT.length === 1 ? "" : "s"}` : "",
        openR ? "a routine" : "",
      ]
        .filter(Boolean)
        .join(", ");
      const left = openH.length + openT.length + (openR ? 1 : 0);
      const morning = target === today ? "Alarm" : "Tomorrow";
      // Shut down: what is left is the big number; the alarm moves to the small line.
      const alarmText = wake.wake_time ? `Alarm ${clock} ${ampm || ""}`.trim() : "No alarm";
      out.push([
        "slot",
        {
          k: shutPending ? "Shut down the day" : morning,
          icon: shutPending ? "mdi:weather-night" : wake.wake_time ? "mdi:alarm" : "mdi:alarm-off",
          c: shutPending ? "grape" : "sun",
          value: shutPending ? left : wake.wake_time ? clock : "No alarm",
          unit: shutPending ? "left" : ampm || "",
          valueTone: shutPending && !left ? "good" : "",
          line: shutPending ? [alarmText, bed && bed.left >= -60 ? bedText : ""].filter(Boolean) : bedText,
          act: shutPending ? { act: "shutdown" } : { act: "wake-sheet", date: target },
          spoken: `${shutPending ? "Shut down the day. " : ""}${morning === "Alarm" ? "This morning's" : "Tomorrow's"} alarm ${wake.wake_time ? `${clock} ${ampm}` : "is off"}${bed && bed.left >= -60 ? `, ${bedText.toLowerCase()}` : ""}${shutPending && loose ? `, ${loose} left` : ""}. ${shutPending ? "Open shut down" : "Change it"}`,
        },
      ]);
    } else {
      const school = evening ? [] : solAppLogic.schoolWeek(d.school, now);
      if (school.length) {
        const a = school[0];
        const due = new Date(a.due_at);
        const rel = solAppLogic.relativeDay(solAppLogic.localIso(due), today);
        const dayName =
          rel === "Today" || rel === "Tomorrow"
            ? rel
            : due.toLocaleDateString(undefined, { weekday: "short" });
        const when = `${dayName} ${due.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
        // The tile is narrow: the day only; the spoken label keeps the time.
        out.push([
          "slot",
          {
            k: "School, this week",
            icon: "mdi:school-outline",
            c: "grape",
            value: school.length,
            unit: "due",
            line: `${a.title} · ${dayName}`,
            act: { act: "tab", tab: "plan", view: "tasks" },
            spoken: `School, ${school.length} due this week. Next: ${a.title}, ${when}. Open tasks`,
          },
        ]);
      } else out.push(["slot", null]);
    }
    // Home: the bedroom temperature and how many lights are on.
    const hg = solAppLogic.homeGlance(this._config, this._hass.states);
    const crit = this._attention().critical.length;
    out.push([
      "home",
      hg
        ? {
            k: hg.temp ? hg.temp.name || "Home" : "Home",
            icon: "mdi:home-outline",
            c: "sun",
            value: hg.temp
              ? `${hg.temp.value}${String(hg.temp.unit || "").startsWith("°") ? hg.temp.unit : "°"}`
              : `${hg.lightsOn}`,
            unit: hg.temp ? "" : hg.lightsOn === 1 ? "light on" : "lights on",
            line:
              hg.temp && hg.lights
                ? hg.lightsOn
                  ? `${hg.lightsOn} light${hg.lightsOn === 1 ? "" : "s"} on`
                  : "Lights off"
                : null,
            lineTone: hg.lightsOn ? "on" : "",
            badge: crit,
            act: { act: "tab", tab: "home" },
            spoken: `Home${hg.temp ? `, ${hg.temp.name} ${hg.temp.value} degrees` : ""}${hg.lights ? `, ${hg.lightsOn} light${hg.lightsOn === 1 ? "" : "s"} on` : ""}${crit ? `, ${crit} problem${crit === 1 ? "" : "s"}` : ""}. Open Home`,
          }
        : null,
    ]);
    return out;
  }

  // Gym, from the dashboard's `gym` (hidden when the backend doesn't send it): the workout
  // in progress with Continue, else today's finished workout, else the next day of the rotation
  // with its small body picture.
  _gymTile(today) {
    if (!this._data?.gym) return null;
    let g = null;
    try {
      // Sets still waiting to send are sent when the Gym data comes (panel/gym.js).
      if (this._gymQueue?.().length) this._gymEnsure?.();
      g = this._gymDash?.() || null;
    } catch (error) {
      console.error("Sol app: gym tile failed", error);
    }
    if (!g) return null;
    const L = solAppLogic;
    if (g.active) {
      const n = Number(g.active.set_count) || 0;
      // Its last set over an hour ago: probably done and not finished; the same tap opens
      // the workout, where Finish is.
      const idle = this._gymIdleMin(g.active);
      if (idle != null && idle > 60) {
        const ago =
          idle >= 120 ? `${Math.floor(idle / 60)} h ago` : `${Math.floor(idle / 60)} h ${idle % 60} min ago`;
        return {
          k: "Gym",
          icon: "mdi:dumbbell",
          c: "pink",
          value: n,
          unit: n === 1 ? "set" : "sets",
          line: [g.active.name || "Workout", `last set ${ago}`],
          go: "Finish workout?",
          act: { act: "gym", action: "open" },
          spoken: `Gym, ${g.active.name || "workout"} still open, last set ${ago}. Finish workout?`,
        };
      }
      return {
        k: "Gym",
        icon: "mdi:dumbbell",
        c: "pink",
        value: n,
        unit: n === 1 ? "set" : "sets",
        line: [g.active.name || "Workout", "in progress"],
        go: "Continue",
        act: { act: "gym", action: "open" },
        spoken: `Gym, ${g.active.name || "workout"} in progress, ${n} set${n === 1 ? "" : "s"}. Continue`,
      };
    }
    if (g.last && g.last.habit_day === today) {
      return {
        k: "Gym",
        icon: "mdi:dumbbell",
        c: "pink",
        value: "Done",
        valueTone: "good",
        line: g.last.name || "Workout",
        act: { act: "gym", action: "past", id: g.last.id },
        spoken: `Gym, ${g.last.name || "workout"} done today. Show it`,
      };
    }
    const next = g.next;
    const load = next
      ? next.muscles?.length
        ? Object.fromEntries(next.muscles.map((m) => [m, 1]))
        : L.gymFocusLoad(next.focus || [], this._gymAreas?.())
      : null;
    const wk = Number(g.week?.workouts) || 0;
    return {
      k: next ? "Gym · next" : "Gym",
      icon: "mdi:dumbbell",
      c: "pink",
      value: next ? next.name : `${wk}`,
      unit: next ? "" : "in 7 days",
      // The areas only: with their counts the half tile cut the line off.
      line: next
        ? (next.focus || [])
            .filter((f) => f && f.exercises > 0)
            .map((f) => L.gymName(f.area))
            .join(" · ") || `${wk} in the last 7 days`
        : "Log a workout",
      pic: load ? bodyMap({ load, size: "xs", mode: "focus", label: "" }) : "",
      act: { act: "tab", tab: "plan", view: "gym" },
      spoken: next
        ? `Gym, next up ${next.name}${next.focus?.length ? `: ${L.gymFocusLine(next.focus)}` : ""}. ${wk} workout${wk === 1 ? "" : "s"} in the last 7 days. Open Gym`
        : `Gym, ${wk} workout${wk === 1 ? "" : "s"} in the last 7 days. Open Gym`,
    };
  }

  // Minutes since the open workout's last set, or null with no set yet. The newest of the
  // server's last_set_at (dashboard or Gym data), the phone's own last set (rest timer) and a
  // Reopen, as Gym's "Still going?" reads them (panel/gym.js _gymStaleOf). Read-only.
  _gymIdleMin(active) {
    if (!active || !(Number(active.set_count) > 0)) return null;
    const same = (w) => (w && (!w.id || !active.id || w.id === active.id) ? w : null);
    let rest = null;
    let reopened = null;
    try {
      rest = this._gymRestLoad?.() || null;
      reopened = this._gymReopenedAt?.(active.id) || null;
    } catch (_) {
      /* gym state unavailable */
    }
    const times = [
      active.last_set_at,
      same(this._data?.gym?.active)?.last_set_at,
      same(this._gymS?.data?.active)?.last_set_at,
      rest?.workout === active.id ? rest.lastSetAt : null,
      reopened,
    ]
      .map((x) => (typeof x === "number" ? x : Date.parse(x || "")))
      .filter(Number.isFinite);
    if (!times.length) return null;
    return Math.max(0, Math.floor((Date.now() - Math.max(...times)) / 60_000));
  }

  // Where each tile sits in the two-column grid: "tall" (Grade, two rows beside Habits and
  // Tasks), "wide" (Food always; any tile left without a partner) or "" (half). At large text
  // sizes every tile is wide.
  _tileShape(tiles, oneCol) {
    const shape = {};
    const shown = tiles.filter(([, t]) => t).map(([k]) => k);
    if (oneCol) {
      for (const k of shown) shape[k] = "wide";
      return shape;
    }
    let rest = shown;
    // The Shut down tile leading the grid in the evening takes its own row.
    if (rest[0] === "slot") {
      shape.slot = "wide";
      rest = rest.slice(1);
    }
    // Grade stands tall only with a letter on its stamp; "No grade yet" is a half tile.
    const gradeTile = tiles.find(([k]) => k === "grade")?.[1];
    if (gradeTile?.kind === "grade" && rest[0] === "grade" && rest[1] === "habits" && rest[2] === "tasks") {
      shape.grade = "tall";
      rest = rest.slice(3);
    }
    let alone = null;
    for (const k of rest) {
      if (k === "food") {
        if (alone) shape[alone] = "wide";
        shape.food = "wide";
        alone = null;
      } else alone = alone ? null : k;
    }
    if (alone) shape[alone] = "wide";
    return shape;
  }

  // A tile's small line. Given as parts (["Bedtime was 11 PM", "5 left"]), each part keeps its
  // words together and the line breaks only between parts, so no word is left alone.
  _tileLine(line) {
    if (!Array.isArray(line)) return esc(line);
    return line.map((part) => `<span class="nw">${esc(part)}</span>`).join(" · ");
  }

  // One tile: a button whose aria-label says it all in one sentence; the parts inside are hidden.
  _dashTile(key, t, i, shape = "", sameVisit) {
    const data = Object.entries(t.act)
      .map(([k, v]) => `data-${k}="${esc(String(v))}"`)
      .join(" ");
    const bar = (b) =>
      `<span class="progress candy c-${b.c}"><i style="width:${Math.round(Math.max(0, Math.min(1, b.p)) * 100)}%"></i></span>`;
    const sticker = t.kind === "grade" || t.kind === "cal";
    const cls = `dtile tile-${key}${sticker ? ` sticker c-${t.c}` : ""}${shape ? ` ${shape}` : ""}`;
    let body;
    if (t.kind === "grade") {
      // The stamp lands (styles-today.js stamp-land) with a light tap when the grade itself changes.
      const bump = this._bump(`tile-${key}`, String(t.value), sameVisit, () => this._haptic("light"));
      body = `<span class="dt-k">${esc(t.k)}</span><span class="stamp dt-stamp${bump}"><span>${esc(String(t.value))}</span></span><span class="dt-l">${esc(t.sub)}</span>${t.pill ? `<span class="well dt-pill">${esc(t.pill)}</span>` : ""}`;
    } else if (t.kind === "cal") {
      const bump = this._bump(`tile-${key}`, `${t.time}|${t.title}`, sameVisit);
      body = `<span class="well dt-well${bump}"><span class="dt-time"><ha-icon icon="mdi:calendar-blank-outline"></ha-icon>${esc(t.time || t.k)}</span><span class="dt-title">${esc(t.title)}</span></span>${t.line ? `<span class="dt-l">${esc(t.line)}</span>` : ""}`;
    } else if (t.kind === "food") {
      const bump = this._bump(`tile-${key}`, t.rows.map((r) => r.text).join("|"), sameVisit);
      body = `<span class="dt-ic c-${t.c}"><ha-icon icon="${t.icon}"></ha-icon></span><span class="dt-rows${bump}">${t.rows.map((r) => `<span class="dt-row"><span class="dt-rk">${esc(r.label)}</span>${bar(r)}<span class="dt-rn">${esc(r.text)}</span></span>`).join("")}</span>`;
    } else {
      const value = `${t.value}${t.unit ? ` ${t.unit}` : ""}`;
      const bump = this._bump(`tile-${key}`, value, sameVisit);
      const dots = t.dots
        ? `<span class="dt-dots">${Array.from({ length: t.dots.total }, (_, n) => `<i${n < t.dots.done ? ' class="on"' : ""}></i>`).join("")}</span>`
        : "";
      body = `<span class="dt-head">${t.pic ? `<span class="dt-pic">${t.pic}</span>` : `<span class="dt-ic${t.c ? ` c-${t.c}` : ""}"><ha-icon icon="${t.icon}"></ha-icon></span>`}<span class="dt-kv"><span class="dt-k">${esc(t.k)}</span><span class="dt-v${t.valueTone ? ` g-${t.valueTone}` : ""}${bump}">${esc(value)}</span></span>${t.badge ? `<b class="dt-badge">${t.badge}</b>` : ""}</span>
      ${t.tag ? `<span class="dt-tag">${esc(t.tag)}</span>` : ""}${dots}${(t.bars || []).map(bar).join("")}
      ${t.line ? `<span class="dt-l${t.lineTone ? ` ${t.lineTone}` : ""}">${this._tileLine(t.line)}</span>` : ""}
      ${t.go ? `<span class="dt-go">${esc(t.go)}<ha-icon icon="mdi:arrow-right"></ha-icon></span>` : ""}`;
    }
    // Yesterday's letter as its own button, a sibling over the tile's reserved bottom strip
    // (styles-today.js .has-yday), since a button can't sit inside the tile's button.
    const yday = t.yday
      ? `<button class="dt-yday" data-act="grade-day" data-day="${esc(t.yday.day)}" style="--i:${i}" aria-label="${esc(`Yesterday's grade ${t.yday.letter}. Show yesterday`)}"><span class="well dt-pill">${esc(`Yesterday ${t.yday.letter}`)}</span></button>`
      : "";
    return `<button class="${cls}${yday ? " has-yday" : ""}" ${data} style="--i:${i}" aria-label="${esc(t.spoken)}"><span class="dt-in" aria-hidden="true">${body}</span></button>${yday}`;
  }

  // Things waiting on you, one small pastel sticker each: foods to check, voice notes, Plan the
  // week (its window) and Shut down the day (from 8 PM, when no tile offers it). Each button is
  // 44 px tall; the sticker drawn inside it is smaller.
  _renderNeeds(now, { shutdown }) {
    const pills = [];
    const foods = (this._data?.food_review || []).length;
    const voice = this._inboxNeedsYou();
    const pill = (attrs, c, text, spoken) =>
      `<button class="npill" ${attrs} aria-label="${esc(spoken)}"><span class="np-in c-${c}">${esc(text)}</span></button>`;
    // Shut down first: late at night the row scrolls sideways and it was off screen.
    if (shutdown) pills.push(pill(`data-act="shutdown"`, "sun", "Shut down the day", "Shut down the day"));
    if (foods)
      pills.push(
        pill(
          `data-act="review-go" data-to="food"`,
          "pink",
          `${foods} food${foods === 1 ? "" : "s"} to check`,
          `${foods} food${foods === 1 ? "" : "s"} to check`,
        ),
      );
    if (voice)
      pills.push(
        pill(
          `data-act="review-go" data-to="voice"`,
          "grape",
          `${voice} voice note${voice === 1 ? "" : "s"}`,
          `${voice} voice note${voice === 1 ? "" : "s"} to review`,
        ),
      );
    if (this._weekResetWeek(now))
      pills.push(pill(`data-act="dash" data-to="week-reset"`, "sky", "Plan the week", "Plan the week"));
    if (this._weekResetWeek(now)) pills.push(this._wrPill()); // Week in review beside it (panel/week-review.js)
    if (!pills.length) return "";
    return `<div class="needs" role="group" aria-label="Waiting on you">${pills.join("")}</div>`;
  }

  // Where a tile goes when its target isn't a plain tab: Progress sections and the week reset.
  _dashGo(to) {
    if (to === "week-reset") return this._openSheet({ kind: "week-reset" });
    // The routine checklist on Plan → Routines, from the Shut down sheet: the sheet closes.
    if (to === "routines") {
      this._sheetFocusReturn = null;
      if (this._sheet) this._closeSheet();
      return this._setTab("plan", "routines");
    }
    // Progress's Food or Grades page.
    if (to === "food" || to === "grades") this._jumpTo(to);
  }

  // Loading placeholders shaped like the dashboard: the hero and the first tiles in their places.
  _todaySkeleton() {
    const tile = (cls = "") =>
      `<div class="dtile skel-tile${cls}"><span class="skel dot"></span><span class="skel line big"></span><span class="skel line half"></span></div>`;
    return `<div class="skeleton" role="status" aria-label="Loading your day"><div class="card skel-hero"><div class="hero-main"><span class="skel line half"></span><span class="skel line"></span><span class="skel line half"></span></div><span class="skel dot big"></span></div><div class="dskel-grid">${tile(" tall")}${tile()}${tile()}${tile()}${tile()}</div></div>`;
  }

  // Things happening right now: a running Sol Wake alarm and the stretch routine.
  _renderLive() {
    let html = "";
    const w = this._config.wake;
    const st = (id) => this._hass.states[id]?.state;
    if (w && !this._tvOn() && (w.running || []).some((id) => st(id) === "on")) {
      const snoozing = st(w.snoozing) === "on";
      const label = snoozing ? "Snoozed. The light comes back on soon." : "The sunrise light is on.";
      html += `<div class="card live" role="status"><div class="row"><ha-icon icon="mdi:alarm-light" style="color:var(--sol-accent-ink)"></ha-icon><div class="main"><div class="title">Sol Wake is running</div><div class="sub">${esc(label)}</div></div></div>
        <div class="live-actions"><button class="btn primary" data-act="wake-stop" ${this._busy.has("wake-stop") ? "disabled" : ""}>I'm up</button>${snoozing ? "" : `<button class="btn" data-act="wake-snooze">Snooze</button>`}</div></div>`;
    }
    // A running focus session, with the time left and a way out.
    const focusLeft = this._focusLeft();
    if (focusLeft && st(this._config.focus?.mode) === "on") {
      html += `<div class="card live" role="status"><div class="row"><ha-icon icon="mdi:target" style="color:var(--sol-accent-ink)"></ha-icon><div class="main"><div class="title">Focus session</div><div class="sub">${esc(focusLeft)} left. It ends on its own.</div></div></div>
        <div class="live-actions"><button class="btn" data-act="focus-stop">End focus now</button></div></div>`;
    }
    const s = this._config.stretch;
    if (s && st(s.active) === "on") {
      const timer = this._hass.states[s.timer];
      let left = "";
      if (timer?.state === "active" && timer.attributes.finishes_at) {
        const secs = Math.max(0, Math.round((Date.parse(timer.attributes.finishes_at) - Date.now()) / 1000));
        left = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
      }
      const next = st(s.next);
      html += `<div class="card live"><div class="row"><ha-icon icon="mdi:human-handsup" style="color:var(--sol-ring-habits)"></ha-icon><div class="main"><div class="eyebrow">Stretching · ${esc(st(s.progress) || "")}</div><div class="title" style="font-size:22px;font-weight:700">${esc(st(s.step) || "")}</div><div class="sub">${esc(st(s.hint) || "")}</div>${next ? `<div class="sub">Next: ${esc(next)}</div>` : ""}</div>${left ? `<div class="countdown" aria-label="${esc(left)} left">${esc(left)}</div>` : ""}</div>
        <div class="live-actions"><button class="btn" data-act="press" data-entity="${esc(s.stop)}">Stop stretching</button></div></div>`;
    }
    return html;
  }

  // I'm up: stop the alarm, run the config's `on_stop` script if there is one, and check off the
  // routine step.
  async _wakeStop() {
    const w = this._config.wake;
    if (this._busy.has("wake-stop")) return;
    this._busy.add("wake-stop");
    this._queueRender();
    try {
      await this._service("script", "turn_off", { entity_id: w.running });
      if (w.on_stop) await this._service("script", "turn_on", { entity_id: w.on_stop });
      const routine = (this._data?.routines || []).find((r) => r.name === w.dismiss_routine);
      // Straight into the morning routine (Alarmy/Fabulous): the gap between awake and started
      // is where mornings slip. Closing the routine sheet is one tap if it isn't wanted.
      this._showToast("Good morning");
      // With read-aloud on, the morning starts with a short spoken briefing, then the first step.
      if (routine && routine.status !== "completed")
        this._openPlayer(routine.routine_id, { skipName: w.dismiss_step });
      this._speakBriefing(routine);
      this._service("sol_habits", "mark_routine_step", { routine: w.dismiss_routine, step: w.dismiss_step })
        .then(() => this._load({ grades: true }))
        .catch(() => {});
    } catch (error) {
      this._showToast(this._errorMessage(error));
    } finally {
      this._busy.delete("wake-stop");
      this._queueRender();
    }
  }

  _speakBriefing(routine) {
    if (this._readPref("player-speak", "") !== "1" || !globalThis.speechSynthesis) return;
    const d = this._data || {};
    const outsideConf = (this._config.climate || []).find((c) => /outside/i.test(c.name || ""));
    const t = outsideConf && this._hass.states[outsideConf.temperature];
    const todayIso = solAppLogic.localIso();
    const ev = (this._events || []).find(
      (e) =>
        solAppLogic.eventOnDay(e, todayIso) &&
        !solAppLogic.isAllDay(e) &&
        solAppLogic.eventStart(e) > new Date(),
    );
    const evText = ev
      ? `${ev.summary || "an event"} at ${solAppLogic.eventStart(ev).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`
      : null;
    // Exactly the step the player shows first, so it isn't read twice or cut short.
    const open =
      routine && routine.status !== "completed" && this._player?.routineId === routine.routine_id
        ? this._playerStep(routine)
        : null;
    const text = solAppLogic.morningBriefing({
      outside: t ? this._fmtState(t).replace("°F", " degrees").replace("°C", " degrees") : null,
      habits: (d.today || []).filter(
        (x) => x.occurrence && !["completed", "minimum_completed", "skipped"].includes(x.occurrence.status),
      ).length,
      event: evText,
      focus: (d.tasks?.focus || []).filter((f) => !f.done).map((f) => f.title),
      firstStep: open?.name || null,
    });
    // The player won't repeat the first step it would otherwise read.
    if (open) this._spokenStep = open.step_id;
    try {
      speechSynthesis.cancel();
      speechSynthesis.speak(new SpeechSynthesisUtterance(text));
    } catch (_) {
      /* speech not available */
    }
  }

  // Snooze: stop the alarm for the snooze length, then it comes back.
  async _wakeSnooze() {
    const w = this._config.wake;
    try {
      await this._service("script", "turn_off", { entity_id: w.running.filter((id) => id !== w.snoozing) });
      if (w.on_stop) await this._service("script", "turn_on", { entity_id: w.on_stop });
      await this._service("script", "turn_on", { entity_id: w.snoozing });
      const mins = num(this._hass.states[w.snooze_minutes]?.state);
      this._showToast(mins ? `Snoozed ${mins} minutes` : "Snoozed");
    } catch (error) {
      this._showToast(this._errorMessage(error));
    }
  }

  // "In bed by 10:30 PM for 8 hours. " for the shutdown sheet; empty once that time has passed by
  // more than an hour.
  _bedtimeLine(wakeTime, now = new Date()) {
    const hours = Number(this._config.sleep_hours) || 0;
    const bed = solAppLogic.bedtimeStatus(wakeTime, hours, now);
    if (!bed || bed.left < -60) return "";
    if (bed.left <= 0) return `Bedtime was ${bed.clock} for ${hours} hours. `;
    if (bed.left <= 90) return `Bed by ${bed.clock}, ${bed.left} min from now. `;
    return `Bed by ${bed.clock} for ${hours} hours. `;
  }

  // Weekly reset (Things' weekly review, Sunsama's weekly ritual): Sunday afternoon to Monday
  // noon, three quick looks at the week ahead, dismissed once per week. Returns the Monday that
  // identifies this week's reset while it is due, else null.
  _weekResetWeek(now = new Date()) {
    const day = now.getDay();
    const inWindow = (day === 0 && now.getHours() >= 12) || (day === 1 && now.getHours() < 12);
    if (!inWindow || this._viewDay) return null;
    // The week starting the coming (or current) Monday identifies this reset.
    const monday = solAppLogic.addDays(solAppLogic.localIso(now), day === 0 ? 1 : 0);
    return this._readPref("week-reset", "") === monday ? null : monday;
  }

  // The Plan the week sheet, opened from Today's pill.
  _renderWeekResetSheet(now = new Date()) {
    const monday = this._weekResetWeek(now);
    const day = now.getDay();
    // Its own copy of this week's review (Progress can be showing another week), at most hourly.
    if ((!this._resetWeek || Date.now() - this._resetWeek.at > 3_600_000) && !this._resetWeekLoading) {
      this._resetWeekLoading = true;
      queueMicrotask(async () => {
        try {
          this._resetWeek = { at: Date.now(), week: await this._send({ type: "sol_habits/weekly_review" }) };
        } catch (_) {
          this._resetWeek = { at: Date.now() - 3_000_000, week: null };
        } finally {
          this._resetWeekLoading = false;
          this._queueRender();
        }
      });
    }
    const wk = this._resetWeek?.week;
    const weak = solAppLogic.weakestHabit(wk?.habits || []);
    const seen = new Set();
    const wake = [this._data?.wake?.next, ...(this._data?.wake?.upcoming || [])]
      .filter((w) => w && !seen.has(w.wake_date) && seen.add(w.wake_date))
      .slice(0, 7);
    const wakeLine = wake.length
      ? wake
          .map(
            (w) =>
              `${new Date(`${w.wake_date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" })} ${w.wake_time ? solAppLogic.formatClock(w.wake_time).replace(":00", "") : "off"}`,
          )
          .join(" · ")
      : "No wake schedule yet";
    const focus = (this._data?.tasks?.focus || []).filter((f) => !f.done).length;
    // The week's numbers are only meaningful on Sunday (Monday's "this week" has barely begun).
    const weekReady = day === 0 && wk && wk.is_current_week !== false;
    const rows = [
      !weekReady
        ? ""
        : weak
          ? `<button class="row" data-act="habit-edit" data-habit="${esc(weak.habit_id)}"><ha-icon icon="mdi:tune-variant" style="color:var(--sol-accent-ink)"></ha-icon><div class="main"><div class="title">${esc(weak.name)}: ${weak.completed + weak.minimum_completed} of ${weak.eligible} this week</div><div class="sub">Make it smaller, move its time, or pause it</div></div><ha-icon class="trail" icon="mdi:chevron-right"></ha-icon></button>`
          : `<div class="row"><ha-icon icon="mdi:check-decagram" style="color:var(--sol-good)"></ha-icon><div class="main"><div class="title">Every habit held up this week</div></div></div>`,
      this._tvOn()
        ? ""
        : `<button class="row" data-act="week-reset-go" data-tab="plan" data-view="wake"><ha-icon icon="mdi:alarm"></ha-icon><div class="main"><div class="title">Wake times this week</div><div class="sub">${esc(wakeLine)}</div></div><ha-icon class="trail" icon="mdi:chevron-right"></ha-icon></button>`,
      `<button class="row" data-act="week-reset-go" data-tab="plan" data-view="tasks"><ha-icon icon="mdi:star-outline"></ha-icon><div class="main"><div class="title">${focus ? `${focus} focus task${focus === 1 ? "" : "s"} set` : "Pick up to 3 focus tasks"}</div><div class="sub">Star them in Tasks to keep them on top of Today</div></div><ha-icon class="trail" icon="mdi:chevron-right"></ha-icon></button>`,
    ];
    return `<h3 id="sheet-title">Plan the week</h3><p>${this._tvOn() ? "A quick look" : "Three quick looks"} at the week ahead.</p><div class="card list">${rows.filter(Boolean).join("")}</div>
      <div class="actions">${monday ? `<button class="btn primary" data-act="week-reset-done" data-week="${esc(monday)}">Done, hide until next Sunday</button>` : ""}<button class="btn" data-act="close">Close</button></div>`;
  }

  // Evening shutdown (Sunsama): every loose end of today in one sheet, each closed with one tap,
  // then tomorrow's alarm and the wind-down scenes. Which rows it lists is fixed when it opens
  // (_shutdownFrozen); each row then shows its live state, done in place once closed.
  _shutdownItems() {
    const d = this._data;
    const habits = (d?.today || []).filter(
      (x) =>
        x.occurrence &&
        !["completed", "minimum_completed", "skipped", "canceled"].includes(x.occurrence.status),
    );
    const tasks = solAppLogic.tasksProblem(d?.tasks)
      ? []
      : solAppLogic.dueTasks(d.tasks).filter((t) => !t.done);
    // The routine not finished yet: ticked on its checklist, never all at once from here.
    const r = solAppLogic.activeRoutine(this._todayRoutines());
    const routine = r && r.status !== "completed" ? r : null;
    return { habits, tasks, routine };
  }

  // The sheet's rows for this visit (nothing moves under a finger): which routine steps,
  // habits and tasks it lists is decided when the sheet opens, kept on the sheet object, and every
  // row then stays in its place; a closed one shows done. It stays the sheet of the day it
  // was opened for, even past the 4 AM rollover (`frozen.day` is that day; "Done for tonight"
  // writes it). Names are kept too, so a row whose day has gone can still be drawn.
  // Fix 5: the task list is frozen at the first render in which tasks have loaded. Until
  // then `tasks` is null and the sheet says why tasks are missing ("Tasks are offline"), never
  // "Nothing left for today." (a sheet opened while tasks were failing froze an empty list and
  // said that with four tasks due). Not past the 4 AM rollover: the new day's tasks are not this
  // sheet's.
  _shutdownFrozen() {
    const s = this._sheet;
    const taskList = (tasks) => tasks.map((t) => ({ id: t.id, title: t.title, due: t.due_date || null }));
    const tasksIn = () => Boolean(this._data) && !solAppLogic.tasksProblem(this._data.tasks);
    if (s?.kind === "shutdown" && s.frozen) {
      const f = s.frozen;
      if (!f.tasks && tasksIn() && (!f.day || f.day === (this._data.habit_day?.current_day || "")))
        f.tasks = taskList(this._shutdownItems().tasks);
      return f;
    }
    const day = this._data?.habit_day?.current_day || "";
    const { habits, tasks, routine } = this._shutdownItems();
    const open = routine ? (routine.steps || []).filter((x) => !x.done && !x.skipped) : [];
    const f = {
      day,
      habits: habits.map((x) => x.occurrence.id),
      names: Object.fromEntries(habits.map((x) => [x.occurrence.id, x.habit?.name || ""])),
      tasks: tasksIn() ? taskList(tasks) : null,
      routine: routine
        ? {
            id: routine.routine_id,
            name: routine.name,
            steps: open.map((x) => x.step_id),
            stepNames: Object.fromEntries(open.map((x) => [x.step_id, x.name])),
          }
        : null,
    };
    if (s?.kind === "shutdown" && this._data) s.frozen = f;
    return f;
  }

  _renderShutdown() {
    const { habits: openHabits, tasks: openTasks } = this._shutdownItems();
    const f = this._shutdownFrozen();
    const d = this._data;
    const now = new Date();
    const tomorrow = solAppLogic.tomorrowTarget(now);
    const closedHabit = ["completed", "minimum_completed", "skipped", "canceled"];
    // A closed row keeps its place and its height: the buttons give way to one quiet, disabled
    // button of the same size saying how it was closed.
    const closed = (label, name) =>
      `<div class="rowbtns"><button class="btn small sd-closed" disabled aria-label="${esc(`${name}: ${label}`)}"><ha-icon icon="mdi:check" aria-hidden="true"></ha-icon>${esc(label)}</button></div>`;
    // A page: the shell draws "‹ Today · Shut down the day"; its one primary is
    // "Done for tonight" in the bottom bar. A sheet opened the old way keeps its title.
    let html = this._pageHasHead() ? "" : `<h3 id="sheet-title">Shut down the day</h3>`;
    // Left open past the 4 AM rollover, the sheet stays the one of the day it opened for.
    // That day's habits and routine steps can no longer be ticked from here (their buttons would
    // act on the new day), so their rows keep the last state this sheet saw (`seen`), read-only.
    const liveDay = d?.habit_day?.current_day || "";
    const past = Boolean(f.day && liveDay && f.day !== liveDay);
    const seen = (f.seen ||= {});
    if (past)
      html += `<p class="sub sd-past">Sol started a new day at 4 AM. This is ${esc(solAppLogic.relativeDay(f.day, liveDay).toLowerCase())}'s list; its habits can still be changed on Plan → Habits.</p>`;
    // An open routine: "Wake up · 2 of 5" with a small Open link to its checklist on
    // Plan, then the steps that were left when the sheet opened, each ticked here with the same
    // routine-step tap as Plan → Routines (rows.js _routineStepTap: one write per step through the
    // routine's queue, shown done at once). No "all done" button: each step is its own tap.
    let routineRows = "";
    const routine =
      f.routine && !past ? this._todayRoutines().find((x) => x.routine_id === f.routine.id) : null;
    if (f.routine && past) {
      routineRows = `<div class="row sd-rhead"><div class="main"><div class="title">${esc(f.routine.name || "Routine")}</div><div class="sub">Routine</div></div></div>`;
      for (const id of f.routine.steps) {
        const mark = seen[`step:${id}`] || "";
        const name = f.routine.stepNames?.[id] || "";
        routineRows += `<div class="row sd-step${mark && mark !== "skip" ? " done" : ""}" aria-disabled="true"><span class="check ${mark}" aria-hidden="true">${mark && mark !== "skip" ? `<ha-icon icon="mdi:check"></ha-icon>` : ""}</span><div class="main"><div class="title">${esc(name)}</div></div></div>`;
      }
    } else if (routine) {
      routineRows = `<div class="row sd-rhead"><div class="main"><div class="title">${esc(`${routine.name} · ${routine.completed_steps || 0} of ${routine.total_steps || 0}`)}</div><div class="sub">Routine</div></div><button class="link-inline" data-act="dash" data-to="routines" aria-label="${esc(`Open ${routine.name} on Plan`)}">Open</button></div>`;
      for (const id of f.routine.steps) {
        const s = (routine.steps || []).find((x) => x.step_id === id);
        if (!s) continue;
        const mark = s.done ? (s.completion === "minimum" ? "min" : "on") : s.skipped ? "skip" : "";
        seen[`step:${id}`] = mark;
        routineRows += `<button class="row sd-step${s.done ? " done" : ""}" data-act="routine-step" data-routine="${esc(routine.routine_id)}" data-step="${esc(s.step_id)}" data-done="${s.done ? 1 : 0}" aria-pressed="${s.done ? "true" : "false"}" aria-label="${esc(`${s.name}, ${routine.name} step${s.done ? ", done" : ""}`)}"><span class="check ${mark}" aria-hidden="true">${s.done ? `<ha-icon icon="mdi:check"></ha-icon>` : ""}</span><div class="main"><div class="title">${esc(s.name)}</div></div></button>`;
      }
    }
    const habitRows = f.habits
      .map((occ) => {
        if (past) {
          const name = f.names?.[occ] || "";
          if (seen[`habit:${occ}`])
            return `<div class="row stack done"><div class="main"><div class="title">${esc(name)}</div></div>${closed(seen[`habit:${occ}`], name)}</div>`;
          return `<div class="row stack sd-gone"><div class="main"><div class="title">${esc(name)}</div><div class="sub">Still open when the day ended</div></div></div>`;
        }
        const x = (d?.today || []).find((y) => y.occurrence?.id === occ);
        if (!x) return "";
        const h = x.habit;
        const o = x.occurrence;
        if (closedHabit.includes(o.status)) {
          const how =
            o.status === "minimum_completed"
              ? "Minimum"
              : o.status === "completed"
                ? "Done"
                : o.status === "skipped"
                  ? "Skipped"
                  : "Closed";
          seen[`habit:${occ}`] = how;
          return `<div class="row stack done"><div class="main"><div class="title">${esc(h.name)}</div></div>${closed(how, h.name)}</div>`;
        }
        // Done and Minimum only: Skip stays in the habit's options on Plan → Habits.
        const b = (action, label, cls = "") =>
          `<button class="btn small ${cls}" data-act="habit-action" data-stay="1" data-action="${action}" data-habit="${esc(h.id)}" data-occ="${esc(o.id)}" aria-label="${esc(`${label}: ${h.name}`)}" ${this._busy.has(`habit:${o.id}`) ? "disabled" : ""}>${label}</button>`;
        // Quiet buttons: "Done for tonight" is the page's one primary.
        return `<div class="row stack"><div class="main"><div class="title">${esc(h.name)}</div></div><div class="rowbtns">${b("complete", "Done")}${h.allow_minimum_consistency && h.minimum_value != null ? b("minimum", "Minimum") : ""}</div></div>`;
      })
      .join("");
    html += `<div class="eyebrow" style="margin:14px 0 6px">1 · Habits still open</div>`;
    html +=
      habitRows || routineRows
        ? `${routineRows ? `<div class="card list sd-routine">${routineRows}</div>` : ""}${habitRows ? `<div class="card list sd-habits">${habitRows}</div>` : ""}`
        : `<p class="sub">All handled.</p>`;
    // When the task list can't load, the offline line stands in for the rows; only a task
    // this sheet closed itself keeps its row, as closed. A task that is simply gone from Sol's
    // lists keeps its saved title, with no button and a quiet "No longer listed".
    const taskProblem = solAppLogic.tasksProblem(d?.tasks);
    const ticked = f.ticked || {};
    const taskRows = (f.tasks || [])
      .map(({ id, title, due }) => {
        const t = taskProblem ? null : this._findTask(id);
        if (!t) {
          if (ticked[id])
            return `<div class="row stack done"><div class="main"><div class="title">${esc(title)}</div></div>${closed(ticked[id], title)}</div>`;
          return taskProblem
            ? ""
            : `<div class="row stack sd-gone"><div class="main"><div class="title">${esc(title)}</div><div class="sub">No longer listed</div></div></div>`;
        }
        // Moved on: due later than today, or later than when the sheet opened (still true after
        // the 4 AM rollover has made "tomorrow" today).
        const moved =
          !t.done &&
          t.due_date &&
          (t.due_date > (d?.tasks?.today || solAppLogic.localIso(now)) || Boolean(due && t.due_date > due));
        if (t.done || moved)
          return `<div class="row stack done"><div class="main"><div class="title">${esc(t.title)}</div></div>${closed(t.done ? "Done" : "Tomorrow", t.title)}</div>`;
        return `<div class="row stack"><div class="main"><div class="title">${esc(t.title)}</div></div><div class="rowbtns"><button class="btn small" data-act="task-done" data-stay="1" data-task="${t.id}" data-done="0" aria-label="${esc(`Done: ${t.title}`)}">Done</button>${t.repeats ? "" : `<button class="btn small" data-act="task-move" data-stay="1" data-task="${t.id}" data-to="tomorrow" data-from="${esc(t.due_date || "")}" aria-label="${esc(`Move ${t.title} to tomorrow`)}">Tomorrow</button>`}</div></div>`;
      })
      .join("");
    html += `<div class="eyebrow" style="margin:14px 0 6px">2 · Tasks due</div>`;
    if (taskRows) html += `<div class="card list sd-tasks">${taskRows}</div>`;
    // Never "Nothing left" for a list that was never seen: tasks not loaded yet, or not
    // loaded for this sheet's day before it ended.
    if (taskProblem || !taskRows)
      html += `<p class="sub sd-tasknote">${esc(taskProblem || (f.tasks ? "Nothing left for today." : "Tasks are offline"))}</p>`;
    const habits = openHabits;
    const tasks = openTasks;
    // Travel mode: no alarm to look at and nothing at home to wind down.
    const away = this._tvOn();
    if (!away) html += `<div class="eyebrow" style="margin:14px 0 6px">3 · Tomorrow</div>`;
    const wake = [d?.wake?.next, ...(d?.wake?.upcoming || [])].find((w) => w && w.wake_date === tomorrow);
    // Only a morning the wake schedule knows can be opened; otherwise say so plainly.
    html += away
      ? ""
      : !wake
        ? `<p class="sub">Tomorrow's alarm isn't available right now.</p>`
        : `<div class="card list">${
            wake.wake_time
              ? `<button class="row" data-act="shutdown-wake" data-date="${esc(tomorrow)}"><ha-icon icon="mdi:alarm" style="color:var(--sol-accent-ink)"></ha-icon><div class="main"><div class="title">Alarm ${esc(solAppLogic.formatClock(wake.wake_time))}</div><div class="sub">${esc(this._bedtimeLine(wake.wake_time, now))}Tap to change</div></div></button>`
              : `<button class="row" data-act="shutdown-wake" data-date="${esc(tomorrow)}"><ha-icon icon="mdi:alarm-off"></ha-icon><div class="main"><div class="title">No alarm set</div><div class="sub">Tap to set one</div></div></button>`
          }</div>`;
    const wind = (away ? [] : this._config.wind_down || []).filter((w) => this._hass.states[w.entity]);
    if (wind.length) {
      html += `<div class="eyebrow" style="margin:14px 0 6px">4 · Wind down</div><div class="chips" style="margin:0;padding:0">${wind
        .map(
          (w) =>
            `<button class="chip ${this._busy.has(`entity:${w.entity}`) ? "pending" : ""}" data-act="press" data-entity="${esc(w.entity)}"><ha-icon icon="${esc(w.icon || "mdi:play")}"></ha-icon>${esc(w.name)}</button>`,
        )
        .join("")}</div>`;
    }
    html += `<div class="actions" style="margin-top:16px"><button class="btn primary" data-act="shutdown-done">${habits.length || tasks.length ? "Done for tonight" : "Day is shut down"}</button></div>`;
    return html;
  }

  // ---- Pages opened from Today ------------------------------------------

  // Where a page opened from here goes back to, as its Back's word: "Today", "Plan", "Grades"...
  _backLabel() {
    if (this._onTodayPage()) return "Today";
    if (this._tab === "plan" && this._planView === "wake") return "Wake";
    const sub = SUB_PAGES[this._tab]?.find((p) => p.id === this._subView?.())?.label;
    return sub || { plan: "Plan", manage: "Manage", progress: "Progress", home: "Home" }[this._tab] || "Back";
  }

  // Shut down the day: a full page with the four parts and "Done for tonight" at the bottom.
  _openShutdown() {
    return this._openSheet({
      kind: "shutdown",
      page: { back: this._backLabel(), title: "Shut down the day" },
    });
  }

  // Tomorrow's alarm from the shutdown page: the alarm sheet over the page (its X, Cancel or a
  // drag down come back to the page where it was).
  _sdWake(date) {
    const wake = this._data?.wake;
    const entry = [wake?.next, ...(wake?.upcoming || [])].find((w) => w && w.wake_date === date);
    if (!entry) return;
    this._openSheet({ kind: "wake", entry, ...(this._sheet?.page ? { prev: this._sheet } : {}) });
  }

  // "Wed, Dec 9": a grade page's title and the word on Back from its deep work day.
  _gradeShortDay(day) {
    return day
      ? new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
        })
      : "Grade";
  }

  // A day's grade (Today's "Yesterday B+", Progress → Grades): a sheet for a plain day; a page
  // "‹ <where from> · Wed, Dec 9" when the day has deep work sessions (its breakdown scrolls and
  // "Sessions that day" opens that day's deep work, whose Back returns here).
  _openGrade(day) {
    const g = (this._grades?.days || []).find((x) => x.day === day);
    const deep = (g?.categories || []).find((c) => c.key === "deep_work");
    const page =
      deep && (deep.items || []).length
        ? { back: this._backLabel(), title: this._gradeShortDay(day), sub: "Grade" }
        : null;
    return this._openSheet({ kind: "grade", day, ...(page ? { page } : {}) });
  }

  // The grade's body (insights.js _renderGradeSheet). As a page the shell draws the title and
  // Back, so the body's own title and Close row are left out.
  _gradeView(s) {
    const html = this._renderGradeSheet(s.day);
    if (!this._pageHasHead(s)) return html;
    return html
      .replace(/<h3 id="sheet-title">[\s\S]*?<\/h3>/, "")
      .replace(/<div class="actions"><button class="btn" data-act="close">Close<\/button><\/div>\s*$/, "");
  }
}
