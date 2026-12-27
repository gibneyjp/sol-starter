// Progress tab (formerly Insights). Built like Plan, it opens on a dashboard (the glance
// row and one row per page) and the sub-bar (panel/nav.js) picks its pages: Grades (the month
// calendar and report), Food (food today, meals, foods to check), Week (the week review) and Gym
// (panel/gym-explorer.js _renderGymExplorer). Also the collapsible-
// section helpers (_foldBody, _foldTo) that Home's rooms and the meals use.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { MEALS, PROGRESS_PAGES, TABS, esc, num, pct } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { solMascot } from "../art.js";

// The most one Foods to check amount may log, by unit: a typed digit added to the number
// already there (28 then "30" read as 2830 g) must not log 2.8 kg of almonds. Units the backend
// passes through as said ("serving", "piece", "slice") get one ceiling for all.
const FOOD_MAX = {
  g: 2000,
  gram: 2000,
  grams: 2000,
  ml: 3000,
  kg: 2,
  l: 3,
  oz: 70,
  "fl oz": 100,
  lb: 4,
  cup: 10,
  cups: 10,
  tbsp: 20,
  tsp: 30,
};
const FOOD_MAX_OTHER = 50;
// A grade tone (solAppLogic.gradeTone) as a sticker colour; "muted" (no grade) has none.
const TONE_COLOUR = { good: "mint", warn: "sun", bad: "tomato" };

export class InsightsMethods {
  async _loadWeek() {
    const seq = (this._weekSeq = (this._weekSeq || 0) + 1);
    try {
      // The current week (the Progress row and glance tiles); other weeks are Week in review's.
      const week = await this._send({ type: "sol_habits/weekly_review" });
      if (seq !== this._weekSeq) return; // a newer request is on its way
      this._week = week;
    } catch (error) {
      if (seq !== this._weekSeq) return;
      this._week = { error: this._errorMessage(error) };
    }
    this._queueRender();
  }

  async _shiftMonth(dir) {
    const base = this._grades?.month_start || solAppLogic.localIso();
    const d = new Date(`${base}T12:00:00`);
    d.setDate(1);
    d.setMonth(d.getMonth() + dir);
    const target = solAppLogic.localIso(d);
    const current = this._data?.habit_day?.current_day || solAppLogic.localIso();
    if (target > current) return;
    this._gradesDay = target.slice(0, 7) === current.slice(0, 7) ? null : target;
    const picked = this._gradesDay;
    try {
      const grades = await this._send({
        type: "sol_habits/month_grades",
        ...(picked ? { day: picked } : {}),
      });
      if (this._gradesDay === picked) this._grades = grades;
    } catch (error) {
      this._showToast(this._errorMessage(error));
    }
    this._queueRender(true);
  }

  // Foods to check: one collapsed row each ("a handful of almonds" · Matched Almonds · needs
  // grams). Tapping a row opens its form in place; only one is open at a time.
  _renderFoodReview() {
    const items = this._data?.food_review || [];
    if (!items.length) return "";
    const today = this._data?.habit_day?.current_day || solAppLogic.localIso();
    const rows = items
      .map((it) => {
        const key = `${it.entry_id}:${it.index}`;
        const id = this._foldId(`rv-${key}`);
        // Open only while the same food sits under that key: if proposals are renumbered, the
        // one that moves into the key stays closed.
        const open = this._reviewOpen === key && this._reviewSig === this._reviewSigOf(it);
        const busy = this._busy.has(`voice:${it.entry_id}`);
        const head = `<button class="row rvhead" data-act="review-open" data-key="${esc(key)}" aria-expanded="${open}"${open ? ` aria-controls="${id}"` : ""}><ha-icon class="rvic" icon="mdi:food-apple-outline" aria-hidden="true"></ha-icon><div class="main"><div class="title">“${esc(it.spoken || "")}”</div><div class="sub">${esc(solAppLogic.foodReviewLine(it, today))}</div></div><ha-icon class="chev" icon="mdi:chevron-down" aria-hidden="true"></ha-icon></button>`;
        return `<div class="rv ${open ? "open" : ""} ${busy ? "busy" : ""}">${head}${open ? `<div class="fold" id="${id}"><div class="rvbody">${this._reviewForm(it, key)}</div></div>` : ""}</div>`;
      })
      .join("");
    // Same heading style as the foldable sections; focusable so _jumpTo("review") can land on it.
    return `<h2 class="foldhead pfhead strip" tabindex="-1"><span class="ft">Foods to check</span><span class="count-pill">${items.length}</span></h2><div class="card list review">${rows}</div>`;
  }

  // The full form behind one Foods to check row: the amount and "Log it" first (the usual fix),
  // then close matches, then the label paste behind "No match? Paste a label", and a quiet
  // Dismiss. With no match to log, the label field is the main path and shows straight away.
  _reviewForm(it, key) {
    const reading = it.state === "parsing" || it.state === "label_leased";
    const meal = it.meal_type ? `${it.meal_type.charAt(0).toUpperCase()}${it.meal_type.slice(1)}` : "Food";
    let inner = `<div class="sub">${esc(meal)}${it.state_reason ? ` · ${esc(it.state_reason)}` : ""}</div>`;
    if (reading) return inner + `<div class="sub">Reading your pasted values on the PC…</div>`;
    const canLog = Boolean(it.match && it.quantity);
    if (canLog) {
      // The row already says what it matched; the brand is the only new detail here.
      inner += `${it.match.brand ? `<div class="sub">${esc(it.match.name)} (${esc(it.match.brand)})</div>` : ""}
        <form class="amount" data-form="food-amount" novalidate data-entry="${esc(it.entry_id)}" data-index="${it.index}" data-unit="${esc(it.unit || "")}"><input type="number" inputmode="decimal" min="0.01" max="${this._foodMax(it.unit)}" step="any" name="draft:${esc(key)}:amount" value="${esc(num(it.quantity))}" aria-label="How much"><span>${esc(it.unit || "")}</span><button class="minibtn primary" type="submit">Log it</button></form>`;
    }
    const cands = (it.candidates || []).slice(0, 3);
    if (cands.length) {
      inner += `<div class="rvcands"><div class="sub">Close matches</div>${cands
        .map((c) => {
          const v = (c.variants || [])[0] || {};
          return `<div class="sub">· ${esc(c.name)}${c.brand ? ` (${esc(c.brand)})` : ""}${v.serving_description ? ` · ${esc(v.serving_description)}` : ""}${v.calories != null ? ` · ${Math.round(v.calories)} kcal` : ""}</div>`;
        })
        .join("")}</div>`;
    }
    const field = `draft:${key}:label`;
    // A label that was being typed stays open, so _syncDrafts can write it back after a refresh.
    const labelOpen = !canLog || this._reviewLabel === key || Boolean(this._drafts?.[field]);
    const dismiss = `<button class="rvdismiss" type="button" data-act="proposal" data-entry="${esc(it.entry_id)}" data-index="${it.index}" data-action="dismiss">Dismiss</button>`;
    if (!labelOpen) {
      return (
        inner +
        `<div class="rvacts"><button class="rvlabel" type="button" data-act="review-label" data-key="${esc(key)}" aria-expanded="false">No match? Paste a label</button>${dismiss}</div>`
      );
    }
    inner += `<form class="rvform" data-form="food-label" data-entry="${esc(it.entry_id)}" data-index="${it.index}"><textarea name="${esc(field)}" rows="2" maxlength="4000" placeholder="Paste the label or macros, e.g. Calories 320, Protein 18 g per tray" aria-label="Label or macros"></textarea>
      <div class="rvacts"><button class="minibtn ${canLog ? "" : "primary"}" type="submit">Send label</button>${dismiss}</div></form>`;
    return inner;
  }

  _foodMax(unit) {
    return (
      FOOD_MAX[
        String(unit || "")
          .trim()
          .toLowerCase()
      ] ?? FOOD_MAX_OTHER
    );
  }

  // Log it on a Foods to check row (panel/events.js _onSubmit). An amount that can't be right
  // (voice.js _foodAmountProblem: over the unit's ceiling, or ten times Sol's guess) is held with
  // its reason and the field keeps it; "Log anyway" still sends a real big amount.
  _submitFoodAmount(form) {
    const field = form.querySelector("input");
    const q = Number(field?.value);
    const unit = form.dataset.unit || "";
    const send = () =>
      this._proposal(form.dataset.entry, Number(form.dataset.index), "apply", {
        quantity: q,
        ...(unit ? { unit } : {}),
      });
    const problem = this._foodAmountProblem(q, unit, field?.defaultValue);
    if (!problem) {
      field?.removeAttribute("aria-invalid");
      return send();
    }
    field?.setAttribute("aria-invalid", "true");
    field?.focus({ preventScroll: true });
    field?.select?.();
    return this._showToast(problem, Number.isFinite(q) && q > 0 ? { label: "Log anyway", run: send } : null);
  }

  // "No match? Paste a label": shows the label field for that row and puts the cursor in it.
  _openReviewLabel(key) {
    if (!key) return;
    this._reviewLabel = key;
    if (!this._render()) return;
    this.shadowRoot
      .querySelector(`textarea[name="${CSS.escape(`draft:${key}:label`)}"]`)
      ?.focus({ preventScroll: true });
  }

  // After Log it, Send label or Dismiss succeeds, the row closes: the backend may renumber the
  // remaining proposals, and the next one must not open by itself under the same key.
  _closeReview(entryId) {
    if (!this._reviewOpen || !String(this._reviewOpen).startsWith(`${entryId}:`)) return;
    this._reviewOpen = null;
    this._reviewLabel = null;
    this._queueRender(true);
  }

  _reviewSigOf(it) {
    return `${it.entry_id}|${it.spoken || ""}|${it.meal_type || ""}`;
  }

  _toggleReview(key) {
    if (!key) return;
    const item = (this._data?.food_review || []).find((it) => `${it.entry_id}:${it.index}` === key);
    const open = !(this._reviewOpen === key && item && this._reviewSig === this._reviewSigOf(item));
    this._reviewSig = open && item ? this._reviewSigOf(item) : null;
    // Opening another row closes the open one without animating it.
    const id = this._foldId(`rv-${open ? key : this._reviewOpen}`);
    this._foldTo(
      id,
      open,
      () => {
        this._reviewOpen = open ? key : null;
        this._reviewLabel = null;
      },
      `[data-act="review-open"][data-key="${CSS.escape(key)}"]`,
    );
  }

  _renderInsights() {
    // The habit day, like Today: between midnight and 4 AM it's still yesterday's food and grade.
    const day = this._data?.habit_day?.current_day;
    const shown = day ? new Date(`${day}T12:00:00`) : new Date();
    const view = this._progressView || "dash";
    const page = PROGRESS_PAGES.find((p) => p.id === view);
    const html = this._progressTitle(
      shown.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      page?.label || "Progress",
    );
    const status = this._statusBanner();
    if (status) return html + this._sec("status") + status;
    // Bars and the calorie ring grow in when a page opens (and for data that lands in the next
    // moment), never on later refreshes.
    if (!String(this._secKeys || "").startsWith(`progress|head,p-${view}`))
      this._growUntil = Date.now() + 1500;
    if (Date.now() < (this._growUntil || 0)) queueMicrotask(() => this._growIn());
    // Every page's first section is named p-<page>, so a page change redraws the whole page.
    if (view === "grades")
      return (
        html +
        this._sec("p-grades") +
        this._sec("grades") +
        this._psec("grape", this._renderGrades()) +
        this._sec("cat-trends") +
        this._psec("sky", this._lsCatTrends())
      );
    // Today's meals sit under Foods to check, on the phone too (on desktop, on the right); the
    // Meals pill that opens the same list as a sheet is hidden (styles-views.js).
    if (view === "food")
      return (
        html +
        this._sec("p-food") +
        this._sec("food") +
        this._psec("sun", this._renderFood()) +
        this._sec("review") +
        this._psec("tomato", this._renderFoodReview()) +
        this._sec("meals") +
        this._psec("sky", this._renderMealsCard())
      );
    if (view === "gym") return html + this._sec("p-gym") + this._renderGymPage();
    return (
      html +
      this._sec("p-dash") +
      this._sec("glance") +
      this._renderGlance() +
      this._sec("p-dash-rows") +
      this._progressDashRows()
    );
  }

  // Progress → Gym: Explorer (panel/gym-explorer.js), which draws every state itself: one
  // neutral loading card (no controls) until the `gym` read and the set log have answered, then
  // Explorer; without the set log a card saying Sol needs an update. A failure leaves a quiet line.
  _renderGymPage() {
    try {
      return this._renderGymExplorer();
    } catch (error) {
      console.error("Sol app: gym reports failed", error);
      return `<div class="card pgymnone"><ha-icon icon="mdi:dumbbell" aria-hidden="true"></ha-icon><span>Gym reports didn't draw. Pull to refresh.</span></div>`;
    }
  }

  // The dashboard under the glance row: one row per page with its summary in a line (and Foods to
  // check when something is waiting), each opening its page.
  _progressDashRows() {
    const d = this._data || {};
    const row = (id, colour, icon, title, sub, spoken, pill = "") =>
      `<button class="row pdrow" data-act="${id === "review" ? "jump" : "progress-sub"}" ${id === "review" ? 'data-target="review"' : `data-progress="${id}"`} aria-label="${esc(spoken)}"><span class="pbadge c-${colour}" aria-hidden="true"><ha-icon icon="${icon}"></ha-icon></span><span class="main"><span class="title">${esc(title)}</span><span class="sub">${esc(sub)}</span></span>${pill}<ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
    const out = [];
    const foods = (d.food_review || []).length;
    if (foods)
      out.push(
        row(
          "review",
          "tomato",
          "mdi:food-apple-outline",
          "Foods to check",
          foods === 1 ? "One needs an amount or a match" : `${foods} need an amount or a match`,
          `${foods} food${foods === 1 ? "" : "s"} to check. Show them`,
          `<span class="count-pill">${foods}</span>`,
        ),
      );
    // Grades: this month's average (kept while another month is shown, as the glance does).
    const m = this._glanceMonth?.day === d.habit_day?.current_day ? this._glanceMonth : null;
    const g = this._grades;
    const graded =
      g && Array.isArray(g.days) && !this._gradesDay
        ? g.days.filter((x) => x.letter && x.final).length
        : null;
    const gradeSub = m?.letter
      ? `${m.letter} average this month${graded ? ` · ${graded} graded` : ""}`
      : g
        ? "No graded days yet this month"
        : "Not available right now";
    out.push(
      row(
        "grades",
        "grape",
        "mdi:calendar-month-outline",
        "Grades",
        gradeSub,
        `Grades, ${gradeSub}. Open Grades`,
      ),
    );
    const n = d.nutrition;
    const cal = Math.round(num(n?.totals?.calories) || 0);
    const goal = Math.round(num(n?.goals?.calories) || 0);
    const items = (n?.available && n.items) || [];
    const foodSub = !n?.available
      ? "Not available right now"
      : `${cal}${goal ? ` of ${goal}` : ""} kcal · ${items.length ? `${items.length} food${items.length === 1 ? "" : "s"} logged` : "nothing logged yet"}`;
    out.push(
      row(
        "food",
        "sun",
        "mdi:silverware-fork-knife",
        "Food today",
        foodSub,
        `Food today, ${foodSub}. Open Food`,
      ),
    );
    out.push(this._wrDashRow()); // Week in review, the one week page (panel/week-review.js)
    out.push(this._lsHabRow()); // Habits, 8 weeks (panel/life.js)
    out.push(this._lsDeepRow()); // Deep work trends (panel/life.js)
    const gym = this._gymGlanceLine();
    out.push(row("gym", "pink", "mdi:dumbbell", "Gym", gym.text, `Gym, ${gym.text}. Open Gym`));
    return `<div class="card list pdash">${out.join("")}</div>`;
  }

  // Moves to a Progress page from inside Progress (a sub-tab, a dashboard row, a glance tile): the
  // page slides in from the side it lies on (sub-bar order, dashboard first) and lands where it
  // was left (scroll memory, panel/nav.js) or at `top`. From another tab this is a tab change
  // (_setTab with { sub }). `focus`: a move from inside the page content puts focus on the new
  // page's title once it is drawn (_render).
  _progressGo(id, { top = null, focus = false } = {}) {
    // The Week page was merged into Week in review, which opens over Progress.
    if (solAppLogic.isWeekLink(id)) return this._wrOpen("Progress");
    const to = solAppLogic.progressView(id);
    if (!to) return;
    if (this._tab !== "progress") return this._setTab("progress", { sub: to });
    const from = this._progressView || "dash";
    if (to === from) return;
    this._resetTouchState();
    this._progressView = to;
    if (focus) this._focusTitle = true;
    this._tabEnter = true;
    this._enterDir = solAppLogic.progressPageDir(from, to);
    this._enterFar = false;
    this._restoreScroll = { key: solAppLogic.scrollKey("progress", to), top };
    this._queueRender(true);
  }

  // A Progress sub-tab: opens that page, or back to the dashboard when it is already open.
  _progressSubTap(id, opts = {}) {
    if (this._tab === "progress" && this._progressView === id) return this._progressGo("dash", opts);
    return this._progressGo(id, opts);
  }

  // Header in the Plan and Home pattern: the page's name ("Progress" on the dashboard) in the
  // display font with the small mascot, the date at the right, then the bell and refresh buttons
  // from _topbar (.topbar steps aside).
  _progressTitle(date, title = "Progress") {
    const bar = this._topbar(date, title);
    const top = bar.slice(0, bar.indexOf('<div class="eyebrow">')).trim();
    const stale = bar.slice(bar.indexOf("</h1>") + 5);
    return `<div class="progress-head"><h1>${esc(title)}</h1>${solMascot(this.hasAttribute("dark"), "small")}${this._headDate(date)}${top}</div>${stale}`;
  }

  // A section's coloured heading strip on a Progress page (one topic per page, so it no
  // longer folds); focusable so _jumpTo can land on it. `extra` sits at its right (a link).
  _pageHead(title, extra = "") {
    return `<h2 class="foldhead strip phead" tabindex="-1"><span class="ft">${esc(title)}</span>${extra}</h2>`;
  }

  // One Progress section as one outlined card under a coloured header strip (the fold heading).
  _psec(colour, inner) {
    return inner ? `<section class="psec card c-${colour}">${inner}</section>` : "";
  }

  // A grade as a small tilted stamp in its tone's sticker colour ("–" on a plain stamp).
  _gradeStamp(letter, extra = "") {
    const c = TONE_COLOUR[solAppLogic.gradeTone(letter)];
    return `<span class="gstamp ${c ? `c-${c}` : "none"} ${extra}" aria-hidden="true"><span>${esc(letter || "–")}</span></span>`;
  }

  // Starts the grow-in on bars and rings drawn since the tab opened. The class goes on the live
  // elements, never into the markup, so a section redrawn later doesn't replay it.
  _growIn() {
    if (this._reduceMotion()) return;
    this._grown ||= new WeakSet();
    for (const el of this.shadowRoot?.querySelectorAll("#content .bar i") || []) {
      if (this._grown.has(el)) continue;
      this._grown.add(el);
      el.classList.add("anim-in");
      el.addEventListener("animationend", () => el.classList.remove("anim-in"), { once: true });
    }
  }

  // Three or four numbers at the top of Progress; each one scrolls to its section.
  _renderGlance() {
    const d = this._data || {};
    const day = d.habit_day?.current_day;
    const g = this._grades;
    const isCurrentMonth =
      g && String(g.month_start || "").slice(0, 7) === String(day || g.current_day || "").slice(0, 7);
    // Stepping to another month replaces this._grades; the glance keeps this month's figures.
    if (isCurrentMonth)
      this._glanceMonth = {
        day,
        entry: (g.days || []).find((x) => x.day === day) || null,
        letter: g.average_letter,
        score: g.average_score,
      };
    const m = this._glanceMonth?.day === day ? this._glanceMonth : null;
    const tiles = [];
    const grade = m?.entry?.letter ? m.entry : null;
    tiles.push({
      to: "grades",
      k: "Today",
      v: grade?.letter || "–",
      s: grade?.score != null ? `${solAppLogic.gradePoints(grade.score)} points` : "no grade",
      tone: grade ? solAppLogic.gradeTone(grade.letter) : "",
      stamp: Boolean(grade),
      spoken: grade
        ? `Today's grade ${grade.letter}${grade.score != null ? `, ${solAppLogic.gradePoints(grade.score)} points` : ""}`
        : "No grade yet today",
    });
    const rate = this._weekRate();
    tiles.push({
      to: "week",
      k: "Week",
      c: "sky",
      v: rate != null ? `${Math.round(rate * 100)}` : "–",
      unit: rate != null ? "%" : "",
      s: "habits",
      bar: rate,
      spoken: rate != null ? `${Math.round(rate * 100)}% consistent this week` : "This week isn't loaded",
    });
    const n = d.nutrition;
    if (n?.available) {
      const cal = num(n.totals?.calories) || 0;
      const goal = num(n.goals?.calories) || 0;
      tiles.push({
        to: "food",
        k: "Food",
        c: "sun",
        v: `${Math.round(cal)}`,
        s: goal ? `/ ${Math.round(goal)}` : "kcal",
        bar: goal ? pct(cal, goal) : null,
        over: goal > 0 && cal > goal,
        spoken: `${Math.round(cal)}${goal ? ` of ${Math.round(goal)}` : ""} calories eaten`,
      });
    } else {
      tiles.push({
        to: "food",
        k: "Food",
        c: "sun",
        v: "–",
        s: "not reachable",
        spoken: "Food logging isn't reachable",
      });
    }
    const streak = solAppLogic.bestStreak(d.today || [], this._streaks?.day === day ? this._streaks.map : {});
    if (streak)
      tiles.push({
        to: "week",
        k: "Streak",
        c: "pink",
        v: `${streak.days}`,
        s: streak.days === 1 ? "day" : "days",
        icon: "mdi:fire",
        spoken: `Longest streak: ${streak.name}, ${streak.days} days`,
      });
    else if (m?.letter)
      tiles.push({
        to: "grades",
        k: "Month",
        v: m.letter,
        s: m.score != null ? `${Math.round(m.score)} average` : "average",
        tone: solAppLogic.gradeTone(m.letter),
        stamp: true,
        spoken: `Month average ${m.letter}`,
      });
    const where = { grades: "grades", week: "Week in review", food: "food" };
    // One row at the default text size (four tiles leave about 60 px each at 375 px); two rows
    // of two as soon as the iPhone's text size is larger. Four-digit values use a smaller size.
    const big = (Number(this.style.getPropertyValue("--u")) || 1) > 1.05;
    return `<div class="glance" style="--cols:${big ? Math.min(2, tiles.length) : tiles.length}">${tiles
      .map((t) =>
        this._glanceTile({
          ...t,
          attrs: `data-act="jump" data-target="${t.to}"`,
          spoken: `${t.spoken}. Show ${where[t.to]}`,
        }),
      )
      .join("")}</div>`;
  }

  // One glance sticker (also the Plan dashboard's tiles, panel/plan.js): `attrs` what a tap does,
  // k the label, v the value (a stamp when `stamp`; an icon alone when only `icon`), s the line
  // under it (`html` instead when it is markup), `bar` 0 to 1 for the strip at the bottom.
  _glanceTile(t) {
    const colour = t.c || TONE_COLOUR[t.tone];
    const v = t.v == null ? "" : String(t.v);
    const value = t.stamp
      ? `<span class="v gl-stamp"><span>${esc(v)}</span></span>`
      : `<span class="v ${`${v}${t.unit || ""}`.length > 3 ? "long" : ""}${v ? "" : " icon"}">${t.icon ? `<ha-icon icon="${t.icon}"></ha-icon>` : ""}${esc(v)}${t.unit ? `<small>${esc(t.unit)}</small>` : ""}</span>`;
    return `<button class="gl ${colour ? `sticker c-${colour}` : "plain"}" ${t.attrs || ""} aria-label="${esc(t.spoken)}"><span class="k">${esc(t.k)}</span>${value}<span class="s">${t.html ?? esc(t.s)}</span>${t.bar != null ? `<span class="glbar bar ${t.over ? "over" : ""}"><i style="width:${Math.round(t.bar * 100)}%"></i></span>` : ""}</button>`;
  }

  // This week's consistency from one source for the glance tile and the Week card: the week
  // review when it shows the current week, otherwise the dashboard's analytics.
  _weekRate() {
    const w = this._week;
    if (w && !w.error && w.is_current_week && w.habits_summary?.consistency_rate != null)
      return w.habits_summary.consistency_rate;
    return this._data?.analytics?.weekly?.consistency_rate ?? null;
  }

  // Opens the Progress page for `target`: "grades", "food", "week", "gym", or "review"
  // (Foods to check, on Food: scrolled to below the compact title bar). From any tab. Returns
  // false when there is nothing to land on (an unknown target, no foods to check), so callers can
  // fall back.
  _jumpTo(target) {
    const root = this.shadowRoot;
    if (solAppLogic.isWeekLink(target)) {
      this._wrOpen(TABS.find((t) => t.id === this._tab)?.label || "Progress");
      return true;
    }
    const page = solAppLogic.progressView(target);
    if (!page || page === "dash") return false;
    if (this._tab !== "progress" || this._progressView !== page) this._setTab("progress", { sub: page });
    if (target !== "review") {
      // VoiceOver starts from the new page's title (_render).
      this._focusTitle = true;
      return true;
    }
    // Draw now so there's a target (the page change is only queued).
    if (!this._render()) return false;
    const sec = root.querySelector('#content > [data-sec="review"]');
    const scroller = root.querySelector(".scroller");
    if (!sec?.firstElementChild || !scroller) return false;
    // The compact title bar shows once the page has scrolled, so leave room for it.
    const bar = root.querySelector("#navbar")?.offsetHeight || 0;
    const top =
      scroller.scrollTop + sec.getBoundingClientRect().top - scroller.getBoundingClientRect().top - bar - 8;
    scroller.scrollTo({ top: Math.max(0, top), behavior: this._reduceMotion() ? "auto" : "smooth" });
    // VoiceOver follows to the section's heading.
    sec.querySelector("h2[tabindex]")?.focus({ preventScroll: true });
    return true;
  }

  // Collapsible sections (Progress), rooms and modes (Home), and meals. Open or closed is kept on
  // the phone as { key: 1 | 0 }; a key that was never toggled uses its default.
  _folds() {
    if (!this._foldMap) {
      try {
        this._foldMap = JSON.parse(this._readPref("folds", "{}")) || {};
      } catch (_) {
        this._foldMap = {};
      }
    }
    return this._foldMap;
  }

  // Keys starting "s:" (rooms set to `collapsed`) are kept for this session only, never saved,
  // so the next app open starts from their default again.
  _foldOpen(key, def = true) {
    const v = String(key).startsWith("s:") ? this._sessionFolds?.[key] : this._folds()[key];
    return v == null ? def : Boolean(v);
  }

  _setFold(key, open) {
    if (String(key).startsWith("s:")) {
      (this._sessionFolds ||= {})[key] = open ? 1 : 0;
      return;
    }
    this._folds()[key] = open ? 1 : 0;
    this._writePref("folds", JSON.stringify(this._foldMap));
  }

  // An element id per fold key, one-to-one: every character other than a letter or digit is
  // spelled out (" " -> "_20_"), so "Living Room" and "Living-Room" never share an id.
  _foldId(key) {
    return `fold-${String(key).replace(/[^a-z0-9]/gi, (c) => `_${c.codePointAt(0).toString(16)}_`)}`;
  }

  _reduceMotion() {
    return Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  }

  _foldBody(key, html) {
    return `<div class="fold" id="${this._foldId(key)}">${html}</div>`;
  }

  _toggleFold(key, def = true) {
    if (!key) return;
    const open = !this._foldOpen(key, def);
    this._foldTo(
      this._foldId(key),
      open,
      () => this._setFold(key, open),
      `[data-act="fold"][data-fold="${CSS.escape(key)}"]`,
    );
  }

  // Opens or closes one collapsible body. The new state is stored and drawn at once, so a refresh
  // during the animation draws the same thing. Opening animates the new body from zero height;
  // closing keeps the old body as a detached, inert copy under the heading and shrinks it away.
  // Either one follows the body if a refresh replaces it meanwhile (see _foldAnimate). Focus goes
  // back to the toggle that was tapped (iOS Safari doesn't focus buttons on tap).
  _foldTo(id, open, set, buttonSel) {
    const root = this.shadowRoot;
    const still = this._reduceMotion();
    this._foldAnims?.[id]?.end();
    const old = root.getElementById(id);
    const fromH = old ? old.getBoundingClientRect().height : 0;
    set();
    // Held by a live gesture (index.js _render): it draws when that ends, without the tween.
    if (!this._renderNoFlip()) return;
    const btn = buttonSel ? root.querySelector(buttonSel) : null;
    btn?.focus({ preventScroll: true });
    if (still || !btn) return;
    btn
      .querySelector(".chev")
      ?.animate?.(
        [{ transform: `rotate(${open ? -90 : 0}deg)` }, { transform: `rotate(${open ? 0 : -90}deg)` }],
        { duration: 220, easing: "ease-out" },
      );
    // A refresh during the animation redraws the toggle too; keep focus on it unless the
    // person has moved on to something else.
    const refocus = () =>
      queueMicrotask(
        () => !root.activeElement && root.querySelector(buttonSel)?.focus({ preventScroll: true }),
      );
    if (open) {
      this._foldAnimate(
        id,
        () => root.getElementById(id),
        (el) => [
          { height: "0px", opacity: 0 },
          { height: `${el.scrollHeight}px`, opacity: 1 },
        ],
        260,
        "cubic-bezier(0.2, 0.8, 0.2, 1)",
        null,
        refocus,
      );
      return;
    }
    if (!old || old.isConnected || !fromH) return;
    // The copy carries no id (the heading no longer points at it) and can't be focused or read.
    old.removeAttribute("id");
    old.setAttribute("aria-hidden", "true");
    old.inert = true;
    const place = () => {
      if (old.isConnected) return old;
      const b = root.querySelector(buttonSel);
      const anchor = b?.closest("h2") || b;
      if (!anchor) return null;
      anchor.after(old);
      refocus();
      return old;
    };
    this._foldAnimate(
      id,
      place,
      () => [
        { height: `${fromH}px`, opacity: 1 },
        { height: "0px", opacity: 0 },
      ],
      190,
      "cubic-bezier(0.4, 0, 1, 1)",
      () => old.remove(),
    );
  }

  // Runs one fold animation on whatever element `find` returns. A refresh can replace that element
  // mid-way (Home redraws a room on every state change); a watcher on #content then picks up the
  // new one and continues at the same point. The `folding` class (overflow: hidden) and the
  // animation are removed at the end, so nothing is left on the element.
  _foldAnimate(id, find, frames, duration, easing, after = null, swapped = null) {
    const start = performance.now();
    const st = { el: null, anim: null };
    const drop = () => {
      st.anim?.cancel();
      st.el?.classList.remove("folding");
    };
    st.end = () => {
      if (st.done) return;
      st.done = true;
      st.obs?.disconnect();
      clearTimeout(st.timer);
      drop();
      after?.();
      if (this._foldAnims?.[id] === st) delete this._foldAnims[id];
    };
    const attach = () => {
      if (st.done) return;
      const el = find();
      if (!el?.animate) return;
      if (el === st.el && st.anim?.playState === "running") {
        // The same element, put back after a redraw: keep it on the clock.
        st.anim.currentTime = Math.min(duration, performance.now() - start);
        return;
      }
      if (st.el) swapped?.();
      drop();
      st.el = el;
      el.classList.add("folding");
      st.anim = el.animate(frames(el), { duration, easing, fill: "forwards" });
      st.anim.currentTime = Math.min(duration, performance.now() - start);
      st.anim.onfinish = st.end;
    };
    (this._foldAnims ||= {})[id] = st;
    attach();
    if (!st.el) return st.end();
    const content = this.shadowRoot.querySelector("#content");
    if (content && globalThis.MutationObserver) {
      st.obs = new MutationObserver(attach);
      st.obs.observe(content, { childList: true, subtree: true });
    }
    st.timer = setTimeout(st.end, duration + 120);
  }

  // One macro on the Food card: label, a candy-stripe bar against the goal, and "42 / 120 g".
  _macroBar(label, value, goal, colour) {
    const spoken = `${label}: ${Math.round(value)}${goal ? ` of ${Math.round(goal)}` : ""} grams`;
    return `<div class="pm c-${colour}" role="img" aria-label="${esc(spoken)}"><div class="k" aria-hidden="true">${label}</div><div class="bar progress" aria-hidden="true"><i style="width:${pct(value, goal) * 100}%"></i></div><div class="n" aria-hidden="true">${Math.round(value)}${goal ? `<small> / ${Math.round(goal)}</small>` : ""}<small> g</small></div></div>`;
  }

  // Food today as one compact card: calories against the goal on one bar, then protein, carbs
  // and fiber as labelled candy-stripe bars. No heading strip (it repeated the page's title,
  // and its Meals link was hidden: Meals today is its own card below on every layout).
  _renderFood() {
    const n = this._data.nutrition;
    const key = "p:food";
    if (!n || !n.available)
      return this._foldBody(
        key,
        this._emptyLine("Food logging isn't available right now.", "retry", n?.reason),
      );
    const cal = num(n.totals?.calories) || 0;
    const goal = num(n.goals?.calories) || 0;
    const left = Math.round(goal - cal);
    const items = n.items || [];
    const macro = (k, label, colour) =>
      this._macroBar(label, num(n.totals?.[k]) || 0, num(n.goals?.[k]) || 0, colour);
    // Fiber instead of fat. SparkyFitness reports fiber per food only and
    // sets no fiber goal, so the total is summed from today's foods and the goal comes from the
    // panel config (fiber_goal, 30 g by default).
    const fiber =
      n.totals?.fiber != null ? num(n.totals.fiber) || 0 : items.reduce((s, i) => s + (num(i.fiber) || 0), 0);
    const fiberBar = this._macroBar(
      "Fiber",
      fiber,
      num(n.goals?.fiber) || num(this._config.fiber_goal) || 0,
      "mint",
    );
    const over = goal > 0 && left < 0;
    const spoken = `${Math.round(cal)}${goal ? ` of ${Math.round(goal)}` : ""} calories eaten${goal ? `, ${Math.abs(left)} ${over ? "over goal" : "left"}` : ", no goal set"}`;
    const body = `<div class="card pfood">
        <div class="pfcal" role="img" aria-label="${esc(spoken)}"><div class="pfnum" aria-hidden="true"><b>${Math.round(cal)}</b><small>${goal ? ` / ${Math.round(goal)} kcal` : " kcal"}</small></div><div class="pfleft ${over ? "over" : ""}" aria-hidden="true">${goal ? `${Math.abs(left)} ${over ? "over" : "left"}` : "no goal set"}</div></div>
        <div class="bar progress pfbar ${over ? "c-tomato" : "c-sun"}" aria-hidden="true"><i style="width:${pct(cal, goal) * 100}%"></i></div>
        <div class="pfmac">${macro("protein", "Protein", "sky")}${macro("carbs", "Carbs", "grape")}${fiberBar}</div>
        ${items.length ? "" : `<div class="pfnone">Nothing logged yet today. Tap + and say what you ate.</div>`}
      </div>`;
    return this._foldBody(key, body);
  }

  // Desktop: the Meals sheet's list as a card on the Food page (one heading strip, the meal rows).
  _renderMealsCard() {
    const n = this._data?.nutrition;
    const items = (n?.available && n.items) || [];
    if (!items.length) return "";
    const kcal = Math.round(items.reduce((s, i) => s + (num(i.calories) || 0), 0));
    const head = `<h2 class="foldhead strip phead" tabindex="-1"><span class="ft">Meals today</span><span class="count">${items.length} food${items.length === 1 ? "" : "s"} · ${kcal} kcal</span></h2>`;
    return head + this._foldBody("p:meals", this._renderMeals(items));
  }

  // The Meals sheet: today's meals with their foods, each meal opening to its items.
  _renderMealsSheet() {
    const n = this._data?.nutrition;
    const items = (n?.available && n.items) || [];
    const kcal = Math.round(items.reduce((s, i) => s + (num(i.calories) || 0), 0));
    let body = `<h3 id="sheet-title">Meals today</h3>`;
    if (items.length)
      body += `<p>${items.length} food${items.length === 1 ? "" : "s"} logged, ${kcal} kcal. Tap a meal for its foods.</p>`;
    return (
      body +
      `<div class="mealsheet">${this._renderMeals(items)}</div><div class="actions"><button class="btn" data-act="close">Close</button></div>`
    );
  }

  // The one-line empty state Progress uses for food, grades and the week: what's missing, an
  // optional "Try again", and the backend's reason (if any) in small print.
  _emptyLine(text, act = "", reason = "") {
    return `<div class="card empty pempty"><div>${esc(text)}${act ? ` <button class="link-inline" data-act="${esc(act)}">Try again</button>` : ""}</div>${reason ? `<div class="sub">${esc(reason)}</div>` : ""}</div>`;
  }

  // Grades failed or never arrived: ask for them again (the same read the dashboard load makes).
  async _retryGrades() {
    if (this._busy.has("grades")) return;
    this._busy.add("grades");
    this._gradesFailed = false;
    this._queueRender(true);
    try {
      const picked = this._gradesDay;
      const grades = await this._send({
        type: "sol_habits/month_grades",
        ...(picked ? { day: picked } : {}),
      });
      if (this._gradesDay === picked) this._grades = grades;
    } catch (error) {
      this._gradesFailed = true;
      this._showToast(this._errorMessage(error));
    } finally {
      this._busy.delete("grades");
      this._queueRender(true);
    }
  }

  // One row per meal with its calories; tapping a meal lists what was in it.
  _renderMeals(items) {
    if (!items.length)
      return `<div class="card empty">Nothing logged yet today. Tap + and say what you ate.</div>`;
    const byMeal = MEALS.map((m) => [m, items.filter((i) => i.meal_type === m)]).filter(
      ([, list]) => list.length,
    );
    return `<div class="card list meals">${byMeal
      .map(([meal, list]) => {
        const key = `meal:${meal}`;
        const open = this._foldOpen(key, false);
        const kcal = Math.round(list.reduce((s, i) => s + (num(i.calories) || 0), 0));
        const name = meal.charAt(0).toUpperCase() + meal.slice(1);
        const head = `<button class="row mealhead" data-act="fold" data-fold="${key}" data-def="0" aria-expanded="${open}"${open ? ` aria-controls="${this._foldId(key)}"` : ""}><div class="main"><div class="title">${name}</div><div class="sub one">${esc(list.map((i) => i.name).join(", "))}</div></div><div class="trail">${kcal}<small>&nbsp;kcal</small><ha-icon class="chev" icon="mdi:chevron-down" aria-hidden="true"></ha-icon></div></button>`;
        if (!open) return `<div class="meal">${head}</div>`;
        const rows = list
          .map((i) => {
            const macros = [
              ["protein", "P"],
              ["carbs", "C"],
              ["fiber", "Fiber"],
            ]
              .map(([k, l]) => (i[k] != null && num(i[k]) != null ? `${l} ${Math.round(num(i[k]))} g` : ""))
              .filter(Boolean)
              .join(" · ");
            return `<div class="row"><div class="main"><div class="title">${esc(i.name)}</div><div class="sub">${esc(`${num(i.quantity) ?? ""} ${i.unit || ""}`.trim())}${i.brand ? ` · ${esc(i.brand)}` : ""}${macros ? ` · ${esc(macros)}` : ""}</div></div><div class="trail">${Math.round(num(i.calories) || 0)}<small>&nbsp;kcal</small></div></div>`;
          })
          .join("");
        return `<div class="meal open">${head}<div class="fold mealitems list" id="${this._foldId(key)}">${rows}</div></div>`;
      })
      .join("")}</div>`;
  }

  // This month's consistency, shown beside the grade average (today's and this week's figures
  // already appear on Today and in the Week card).
  _monthConsistency() {
    const rate = this._data?.analytics?.monthly?.consistency_rate;
    return rate != null ? ` · ${Math.round(rate * 100)}% consistent` : "";
  }

  _renderGrades() {
    const g = this._grades;
    const key = "p:grades";
    if (!g || !Array.isArray(g.days)) {
      // Not loaded or failed: one line, so the glance tile always lands somewhere.
      const line = this._busy.has("grades")
        ? this._emptyLine("Loading grades…")
        : this._emptyLine("Grades aren't available right now.", "grades-retry");
      return this._foldBody(key, line);
    }
    const month = new Date(`${g.month_start}T12:00:00`).toLocaleDateString(undefined, {
      month: "long",
      year: "numeric",
    });
    const first = new Date(`${g.month_start}T12:00:00`).getDay();
    const lead = (first + 6) % 7; // weeks start Monday
    const current = this._data?.habit_day?.current_day || g.current_day;
    const isCurrentMonth = String(current).slice(0, 7) === String(g.month_start).slice(0, 7);
    const cells = [];
    for (let i = 0; i < lead; i += 1) cells.push(`<span></span>`);
    for (const day of g.days) {
      const n = Number(String(day.day || "").slice(8));
      const isToday = day.day === g.current_day;
      const tone = day.letter ? solAppLogic.gradeTone(day.letter) : "muted";
      const tappable = day.status !== "future" && (day.categories || []).length;
      const inner =
        day.status === "rest"
          ? `<span>${n}</span><b><ha-icon icon="mdi:sleep" style="--mdc-icon-size:14px" aria-hidden="true"></ha-icon></b>`
          : `<span>${n}</span><b>${esc(day.letter || "")}</b>`;
      const spokenDay = new Date(`${day.day}T12:00:00`).toLocaleDateString(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
      });
      cells.push(
        tappable
          ? `<button class="d tone-${tone} ${isToday ? "today" : ""}" data-act="grade-day" data-day="${esc(day.day)}" aria-label="${esc(spokenDay)}: ${esc(day.status === "rest" ? "rest day" : day.letter || "no grade")}">${inner}</button>`
          : `<div class="d tone-${tone} ${isToday ? "today" : ""} ${day.status === "future" ? "future" : ""}" role="img" aria-label="${esc(spokenDay)}: ${day.status === "future" ? "not yet" : day.status === "rest" ? "rest day" : esc(day.letter || "no grade")}">${inner}</div>`,
      );
    }
    const avg = g.average_letter;
    // graded_days can be missing from older backends; count final graded days instead.
    const graded =
      Number.isFinite(Number(g.graded_days)) && g.graded_days != null
        ? Number(g.graded_days)
        : g.days.filter((x) => x.letter && x.final).length;
    // No heading strip (it repeated the page's title). The month report opens from the month
    // average's row, the month it summarises. The month average as a big stamp on a band in its
    // tone's colour, then the month grid.
    const report = graded
      ? `<button class="link pavg-report" data-act="month-report" aria-haspopup="dialog" aria-label="${esc(month)} report">Report</button>`
      : "";
    const avgC = TONE_COLOUR[solAppLogic.gradeTone(avg)];
    return `<div class="fold" id="${this._foldId(key)}">
        ${this._gradesTop(month, isCurrentMonth)}
        <div class="row pavg ${avgC ? `strip c-${avgC}` : ""}">${this._gradeStamp(avg, "big")}<div class="main"><div class="title">Month average</div><div class="sub">${g.average_score != null ? `${Math.round(g.average_score)} points${isCurrentMonth ? this._monthConsistency() : ""} · tap a day for details` : "No graded days yet"}</div></div>${report}</div>
        ${this._usualLine(g, isCurrentMonth)}
        <div class="cal" data-hswipe="month">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((x) => `<div class="wd" aria-hidden="true">${x}</div>`).join("")}${cells.join("")}</div>
        ${this._isDesktop() ? this._monthSide(g) : ""}
      </div>`;
  }

  // The Grades page's top row: the month and its previous / next. One method so another view of
  // the grades (a year) can add its switch here without touching the calendar below.
  _gradesTop(month, isCurrentMonth) {
    // Month | Year; Year opens the Year in grades page on the year of the month shown
    // (panel/year-grades.js, which also adds the control's style).
    this._ygStyle();
    const year = String(this._grades?.month_start || "").slice(0, 4);
    const range = `<div class="gy-seg yg-range" role="group" aria-label="Range"><button class="gy-segb on" type="button" aria-pressed="true">Month</button><button class="gy-segb" type="button" aria-pressed="false" data-act="yg" data-action="open" data-y="${esc(year)}">Year</button></div>`;
    return `<div class="yg-top">${range}<div class="navrow"><button class="iconbtn" data-act="month-nav" data-dir="-1" aria-label="Previous month"><ha-icon icon="mdi:chevron-left"></ha-icon></button><b>${esc(month)}</b><button class="iconbtn" data-act="month-nav" data-dir="1" aria-label="Next month" ${isCurrentMonth ? "disabled" : ""}><ha-icon icon="mdi:chevron-right"></ha-icon></button></div></div>`;
  }

  _usualLine(g, isCurrentMonth) {
    if (!isCurrentMonth) return "";
    // A morning score against whole past days would always read "below"; wait for the evening.
    const todayGrade = (g.days || []).find((x) => x.day === g.current_day);
    // Evening runs to the 4 AM rollover (the same rule as the other evening code).
    const h = new Date().getHours();
    if (!(h >= 18 || h < 4) && !todayGrade?.final) return "";
    // Last month too, so early in a month there is still a usual.
    const u = solAppLogic.usualWeekday([...this._lsGradeDays(8).days, ...(g.days || [])], g.current_day);
    if (!u) return "";
    const how =
      Math.abs(u.diff) < 3
        ? `right on your usual ${u.weekday}`
        : `${Math.abs(u.diff)} ${u.diff > 0 ? "above" : "below"} your usual ${u.weekday}`;
    return `<div class="row pusual"><span class="pbadge c-sky" aria-hidden="true"><ha-icon icon="mdi:chart-timeline-variant"></ha-icon></span><div class="main"><div class="title">Today so far: ${u.score} points</div><div class="sub">${esc(how)} (${u.usual}, from ${u.samples} ${esc(u.weekday)}s in the last 8 weeks)</div></div></div>`;
  }

  // The month in a few facts (Gyroscope, Exist): letters, average, best and weakest weekday.
  _renderMonthReport() {
    const g = this._grades;
    const month = g
      ? new Date(`${g.month_start}T12:00:00`).toLocaleDateString(undefined, {
          month: "long",
          year: "numeric",
        })
      : "";
    const r = g && solAppLogic.monthReport(g.days || []);
    // Same count as the Grades header: final days only.
    let body = `<h3 id="sheet-title">${esc(month)} report</h3>`;
    if (!r)
      return (
        body +
        `<p>No graded days yet this month.</p><div class="actions"><button class="btn" data-act="close">Close</button></div>`
      );
    body += `<div class="row sheetgrade">${this._gradeStamp(g.average_letter, "big")}<div class="main"><div class="title">${r.average} points on average</div><div class="sub">${r.graded} graded day${r.graded === 1 ? "" : "s"}</div></div></div>`;
    body += this._monthFacts(r);
    return body + `<div class="actions"><button class="btn" data-act="close">Close</button></div>`;
  }

  // The letter bars and the highlights of the month report: the sheet's body and, on desktop, the
  // right-hand column of the Grades page.
  _monthFacts(r) {
    const fmtDay = (iso) =>
      new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
      });
    const order = ["A", "B", "C", "D", "F"];
    const max = Math.max(...Object.values(r.letters));
    let body = "";
    body += `<div class="eyebrow" style="margin:14px 4px 8px">Grades</div><div class="card list" role="list">${order
      .filter((l) => r.letters[l])
      .map(
        (l) =>
          `<div class="hbar c-${TONE_COLOUR[solAppLogic.gradeTone(l)]}" role="listitem" aria-label="${l}: ${r.letters[l]} day${r.letters[l] === 1 ? "" : "s"}"><div aria-hidden="true">${l}</div><div class="bar" aria-hidden="true"><i style="width:${(r.letters[l] / max) * 100}%"></i></div><div class="n" aria-hidden="true">${r.letters[l]}</div></div>`,
      )
      .join("")}</div>`;
    const facts = [
      ["mdi:trophy-outline", `Best day: ${fmtDay(r.bestDay.day)}, ${r.bestDay.letter} (${r.bestDay.score})`],
      r.bestWeekday
        ? ["mdi:calendar-star", `Strongest weekday: ${r.bestWeekday.day}s, ${r.bestWeekday.score} on average`]
        : null,
      r.weakWeekday
        ? ["mdi:calendar-alert", `Hardest weekday: ${r.weakWeekday.day}s, ${r.weakWeekday.score} on average`]
        : null,
      r.evenWeekdays ? ["mdi:calendar-check", "Every weekday about the same, within 3 points"] : null,
    ].filter(Boolean);
    body += `<div class="eyebrow" style="margin:14px 4px 8px">Highlights</div><div class="card list">${facts.map(([icon, text], i) => `<div class="row"><span class="pbadge c-${["sun", "mint", "tomato", "sky"][i % 4]}" aria-hidden="true"><ha-icon icon="${icon}"></ha-icon></span><div class="main"><div class="title">${esc(text)}</div></div></div>`).join("")}</div>`;
    if (!r.bestWeekday && !r.evenWeekdays)
      body += `<p class="sub" style="margin:8px 4px">Weekday patterns show once each weekday has two graded days.</p>`;
    return body;
  }

  _monthSide(g) {
    const r = solAppLogic.monthReport(g.days || []);
    return r ? `<div class="gmonth">${this._monthFacts(r)}</div>` : "";
  }

  _renderGradeSheet(dayIso) {
    // A day of another month comes from the Year in grades page's months (panel/year-grades.js).
    const day = (this._grades?.days || []).find((x) => x.day === dayIso) || this._ygDay(dayIso);
    const title = new Date(`${dayIso}T12:00:00`).toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
    });
    if (!day)
      return `<h3 id="sheet-title">${esc(title)}</h3><p>No grade for this day.</p><div class="actions"><button class="btn" data-act="close">Close</button></div>`;
    // From the deep work formula on (formula "deep_work") the day has a fourth category, and
    // `note` says why a high score was held under an A.
    // Travel mode: graded on the kept habits alone, so the other categories are not listed.
    const parts = day.travel
      ? "habits only"
      : day.formula === "deep_work"
        ? "deep work, habits, routines and wake time"
        : "habits, routines and wake time";
    const status = `${day.status === "in_progress" ? "So far today" : day.final ? "Final" : "Not final yet"} · ${parts}${day.travel ? "" : ", weighted as shown"}`;
    let body = `<h3 id="sheet-title">${esc(title)}</h3><div class="row sheetgrade">${this._gradeStamp(day.letter, "big")}<div class="main"><div class="title">${day.score != null ? `${solAppLogic.gradePoints(day.score)} points` : "Not graded"}</div><div class="sub">${esc(status)}</div></div></div>`;
    const note = (icon, text) =>
      `<div class="gnote" role="note"><ha-icon icon="${icon}" aria-hidden="true"></ha-icon><span>${esc(text)}</span></div>`;
    if (day.travel) body += note("mdi:airplane", "A travel day, graded on your habits only.");
    if (day.note) body += note("mdi:information-outline", day.note);
    for (const c of (day.categories || []).filter((x) => !day.travel || x.key === "habits")) {
      const weight = c.weight ? `${Math.round(c.weight * 100)}% of the grade` : "not counted";
      const deep = c.key === "deep_work";
      // Deep work's items name sessions, so its list links to that day's sessions (reflect, fix).
      const open = deep
        ? `<button class="row gopen" data-act="dw" data-action="day" data-day="${esc(day.day)}"><ha-icon icon="mdi:head-lightbulb-outline" aria-hidden="true"></ha-icon><div class="main"><div class="title">Sessions that day</div><div class="sub">Reflect, set an end time or fix a session</div></div><ha-icon class="trail" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`
        : "";
      body += `<div class="eyebrow" style="margin:14px 4px 8px">${esc(c.label)} · ${c.score != null ? `${Math.round(c.score)}/100` : "–"} · ${esc(weight)}</div><div class="card list${deep ? " gdeep" : ""}">${(
        c.items || []
      )
        .map((i) => {
          const { icon, color } = solAppLogic.gradeItemIcon(i);
          return `<div class="row"><ha-icon icon="${icon}" style="color:var(${color})" aria-hidden="true"></ha-icon><div class="main"><div class="title">${esc(i.name)}</div>${i.detail ? `<div class="sub">${esc(i.detail)}</div>` : ""}</div>${i.credit != null ? `<div class="trail">${Math.round(i.credit * 100)}%</div>` : ""}</div>`;
        })
        .join("")}${open}</div>`;
    }
    return body + `<div class="actions"><button class="btn" data-act="close">Close</button></div>`;
  }
}
