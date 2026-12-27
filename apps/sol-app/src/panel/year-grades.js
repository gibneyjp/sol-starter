// Year in grades: a full page, opened from the Month | Year control at
// the top of Progress → Grades (panel/insights.js _gradesTop), kind "year-grades". The whole year as
// twelve rows of day squares coloured by the daily grade (the Stickers palette). Tapping a row picks the month; its days show in a calendar
// under the grid; tapping a day there picks it and the fixed line under the calendar says its
// date and grade, with "Open day" (the existing grade sheet, kind "grade", drawn over this page
// with prev, so dismissing it comes back here where the page was).
//
// Data: sol_habits/month_grades, one read per month, only from the first graded month
// (_ygFirst) to the current one, newest first, one at a time, after the page has
// drawn every month's boxes. Cached for the visit in this._yg (dropped when the page closes); the
// month the Grades page already has (this._grades) is used, not read again. A month that fails
// shows its squares in the "couldn't load" look and the status row offers one Retry for the page.
// Nothing is read at app start. The arithmetic is solYearGrades (src/year-grades.js, tested in
// tests/sol-app/year-grades.test.mjs). Taps are data-act="yg" through _ygAct (panel/events.js).
//
// This file adds its methods and its styles itself (the mix at the end, _ygStyle), because
// panel/index.js belongs to the shell builder this round; the shell may move both into index.js.

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { scaleFonts } from "../styles.js";
import { STYLES_YEAR } from "../styles-year-grades.js";
import { solYearGrades } from "../year-grades.js";
import { SolAppPanel, mix } from "./index.js";

const YG_WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export class YearGradesMethods {
  // The page's rules, added once to the shadow root (scaled with --u like every style string).
  _ygStyle() {
    const root = this.shadowRoot;
    if (!root || root.querySelector("style[data-yg]")) return;
    const st = document.createElement("style");
    st.dataset.yg = "1";
    st.textContent = scaleFonts(STYLES_YEAR);
    root.appendChild(st);
  }

  _ygToday() {
    return this._data?.habit_day?.current_day || this._grades?.current_day || solAppLogic.localIso();
  }

  // The first month with grades to read: the config's `grades_from` ("YYYY-MM"), else the start of
  // last year.
  _ygFirst() {
    const from = String(this._config.grades_from || "").slice(0, 7);
    return /^\d{4}-\d{2}$/.test(from) ? from : solYearGrades.firstMonth(this._ygToday());
  }

  // Open the page on `year` (the year of the month the Grades page shows), or this year.
  _ygOpen(year) {
    this._ygStyle();
    const Y = solYearGrades;
    const today = this._ygToday();
    const years = Y.years(today, this._ygFirst());
    const y = years.includes(Number(year)) ? Number(year) : Number(today.slice(0, 4));
    this._yg = { data: {}, state: {}, run: null };
    this._ygSeed();
    const sheet = {
      kind: "year-grades",
      year: y,
      onClose: () => {
        if (this._sheet?.kind !== "year-grades") this._yg = null;
      },
      page: { back: "Grades", title: String(y), view: String(y) },
    };
    this._ygPick(sheet);
    this._openSheet(sheet);
    this._ygLoad();
  }

  // The month the Grades page has already read, if it is one this page shows.
  _ygSeed() {
    const g = this._grades;
    const key = String(g?.month_start || "").slice(0, 7);
    if (!this._yg || !key || !Array.isArray(g?.days) || this._yg.state[key] === "ok") return;
    this._yg.data[key] = g;
    this._yg.state[key] = "ok";
  }

  // The month and day picked when a year opens: today in the current year, otherwise the newest
  // month that has grades to read (December when there is none).
  _ygPick(s) {
    const today = this._ygToday();
    const order = solYearGrades.fetchOrder(s.year, today, this._ygFirst());
    s.month = order.length ? Number(order[0].slice(5, 7)) - 1 : 11;
    s.day = today.slice(0, 4) === String(s.year) ? today : null;
  }

  // Read the months still missing, newest first, one at a time. One loop per visit; a Retry or
  // another year starts it again if it has stopped.
  async _ygLoad() {
    const yg = this._yg;
    if (!yg || yg.run) return;
    const token = (yg.run = {});
    try {
      for (;;) {
        const s =
          this._sheet?.kind === "year-grades"
            ? this._sheet
            : this._pageUnder()?.kind === "year-grades"
              ? this._pageUnder()
              : null;
        if (!s || this._yg !== yg) return;
        const today = this._ygToday();
        const key = solYearGrades.fetchOrder(s.year, today, this._ygFirst()).find((k) => !yg.state[k]);
        if (!key) return;
        yg.state[key] = "loading";
        this._queueRender(true);
        const current = key === today.slice(0, 7);
        try {
          const g = await this._send({
            type: "sol_habits/month_grades",
            ...(current ? {} : { day: `${key}-01` }),
          });
          if (this._yg !== yg) return;
          if (!g || !Array.isArray(g.days)) throw new Error("no days");
          yg.data[key] = g;
          yg.state[key] = "ok";
        } catch (_) {
          if (this._yg !== yg) return;
          yg.state[key] = "failed";
        }
        this._queueRender(true);
      }
    } finally {
      if (yg.run === token) yg.run = null;
    }
  }

  _ygAct(d) {
    const s = this._sheet;
    const action = d.action || "";
    if (action === "open") return this._ygOpen(Number(d.y));
    if (s?.kind !== "year-grades") return;
    if (action === "month") {
      const m = Number(d.m);
      if (!Number.isInteger(m) || m < 0 || m > 11 || m === s.month) return;
      s.month = m;
      // A day picked in another month stays picked (its line stays) until a day of this month is.
      return this._queueRender(true);
    }
    if (action === "day") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.day || "") || d.day === s.day) return;
      s.day = d.day;
      return this._queueRender(true);
    }
    if (action === "openday") {
      if (!s.day || !this._ygDayOpenable(s.day)) return;
      // As a page over the year ("‹ Year · Wed, Dec 9"), the same as a deep work day's grade from
      // Grades (today.js _openGrade): Back returns to the year at the same scroll.
      const sc = this.shadowRoot?.querySelector("#sheet .sheet");
      const y = sc?.scrollTop || 0;
      const seen = this._pageSeen;
      const back = () => {
        if (seen?.sheet === s) this._pageSeen = seen;
        this._openSheet(s, { sync: true });
        const el = this.shadowRoot?.querySelector("#sheet .sheet");
        if (el && this._sheet === s) el.scrollTop = y;
      };
      return this._openSheet({
        kind: "grade",
        day: s.day,
        prev: s,
        page: { back: "Year", title: this._gradeShortDay(s.day), sub: "Grade", onBack: back },
      });
    }
    if (action === "retry") {
      const yg = this._yg;
      if (!yg) return;
      for (const [k, v] of Object.entries(yg.state)) if (v === "failed") delete yg.state[k];
      this._queueRender(true);
      return this._ygLoad();
    }
    if (action === "year") {
      const years = solYearGrades.years(this._ygToday(), this._ygFirst());
      const y = s.year + Number(d.dir);
      if (!years.includes(y)) return;
      s.year = y;
      this._ygPick(s);
      this._queueRender(true);
      return this._ygLoad();
    }
  }

  // A day from the months this page has read (panel/insights.js _renderGradeSheet falls back to
  // it for a day outside the month the Grades page has).
  _ygDay(iso) {
    const data = this._yg?.data?.[String(iso || "").slice(0, 7)];
    return (data?.days || []).find((x) => x.day === iso) || null;
  }

  // The grade sheet has something to show for this day (the month calendar's rule).
  _ygDayOpenable(iso) {
    const day = this._ygDay(iso);
    return Boolean(day && day.status !== "future" && (day.categories || []).length);
  }

  // The fixed box under the calendar: the picked day's grade letter (or "–") on its colour, then
  // three short one-line texts (date, grade in words, habits or why there is none), so the box
  // is the same height for every day and the grade is never told by colour alone.
  _ygDetail(s) {
    const Y = solYearGrades;
    const yg = this._yg || { data: {}, state: {} };
    const none = (date, what, why = "") => ({ bucket: "", mark: "–", lines: [date, what, why], open: false });
    if (!s.day) return none("Tap a day", "Its grade shows here", "");
    const key = s.day.slice(0, 7);
    const label = Y.dayLabel(s.day);
    const st = yg.state[key];
    if (s.day > this._ygToday()) return none(label, "Still to come");
    if (key < this._ygFirst()) return none(label, "No grade", "Before grading began");
    if (st === "failed") return none(label, "Couldn't load", "Retry is at the top");
    if (st !== "ok") return none(label, "Loading…");
    const day = this._ygDay(s.day);
    const c = Y.cell(day);
    if (c.kind === "rest") return none(label, "Rest day", "Not graded");
    if (c.kind === "none") {
      const first = Y.firstGraded(yg.data);
      return {
        ...none(label, "No grade", first && s.day < first ? "Before grading began" : "Nothing measured"),
        open: this._ygDayOpenable(s.day),
      };
    }
    const pts = solAppLogic.gradePoints(day.score);
    return {
      bucket: c.bucket,
      mark: day.letter,
      lines: [
        label,
        `${day.letter}${pts ? ` · ${pts} points` : ""}`,
        c.kind === "today" ? "So far today" : Y.habitsLine(day),
      ],
      open: this._ygDayOpenable(s.day),
    };
  }

  _renderYearGrades() {
    this._ygStyle();
    const Y = solYearGrades;
    const s = this._sheet;
    const yg = this._yg || { data: {}, state: {} };
    const today = this._ygToday();
    const years = Y.years(today, this._ygFirst());
    // The header: "‹ Grades", the year. No action: Open day below is the page's one action.
    Object.assign(s.page, {
      back: "Grades",
      title: String(s.year),
      sub: "",
      view: String(s.year),
      action: null,
      onBack: null,
    });
    const order = Y.fetchOrder(s.year, today, this._ygFirst());
    const months = Y.months(s.year);
    const sum = Y.summary(s.year, yg.data, today);
    const first = Y.firstGraded(yg.data);
    const monthState = (key) =>
      key < this._ygFirst() || !order.includes(key) ? "none" : yg.state[key] || "wait";

    // Another year, only when there is one with grades (decided by the date, so for the visit).
    const yearNav =
      years.length > 1
        ? `<div class="navrow yg-years"><button class="iconbtn" data-act="yg" data-action="year" data-dir="-1" aria-label="Previous year" ${years.includes(s.year - 1) ? "" : "disabled"}><ha-icon icon="mdi:chevron-left"></ha-icon></button><b>${s.year}</b><button class="iconbtn" data-act="yg" data-action="year" data-dir="1" aria-label="Next year" ${years.includes(s.year + 1) ? "" : "disabled"}><ha-icon icon="mdi:chevron-right"></ha-icon></button></div>`
        : "";

    // The status row: always there, one line, so nothing under it moves when it changes.
    const loading = order.find((k) => yg.state[k] === "loading" || !yg.state[k]);
    const failed = order.filter((k) => yg.state[k] === "failed");
    const monthName = (k) => Y.MONTH[Number(k.slice(5, 7)) - 1];
    let status;
    if (loading) status = `<span class="yg-stt">Loading ${esc(monthName(loading))}…</span>`;
    else if (failed.length)
      status = `<span class="yg-stt bad">Couldn't load ${esc(failed.length === 1 ? monthName(failed[0]) : `${failed.length} months`)}</span><button class="btn small yg-retry" data-act="yg" data-action="retry">Retry</button>`;
    else
      status = `<span class="yg-stt">${order.length ? "Tap a month to see its days" : "No graded months this year"}</span>`;

    // Twelve rows: the month's short name and one square per day.
    const rows = months
      .map((mo) => {
        const ms = monthState(mo.key);
        const data = yg.data[mo.key];
        const byDay = new Map((data?.days || []).map((x) => [x.day, x]));
        let graded = 0;
        const sq = [];
        for (let n = 1; n <= mo.len; n += 1) {
          const iso = `${mo.key}-${String(n).padStart(2, "0")}`;
          const sel = iso === s.day ? " sel" : "";
          let cls = "none";
          if (iso > today) cls = "fut";
          else if (ms === "wait" || ms === "loading") cls = "ld";
          else if (ms === "failed") cls = "err";
          else if (ms === "ok") {
            const c = Y.cell(byDay.get(iso));
            if (c.bucket) {
              // A day graded the easier way (before deep work joined) is faded.
              cls = `b-${c.bucket}${c.kind === "today" ? " now" : ""}${Y.harder(byDay.get(iso), iso) ? "" : " old"}`;
              if (c.kind === "graded") graded += 1;
            } else cls = c.kind === "rest" ? "rest" : "none";
          }
          sq.push(`<i class="q ${cls}${sel}"></i>`);
        }
        const what =
          ms === "failed"
            ? "couldn't load"
            : ms === "ok"
              ? `${graded} graded day${graded === 1 ? "" : "s"}`
              : ms === "none"
                ? "no grades"
                : "loading";
        const on = mo.m === s.month;
        return `<button class="yg-row${on ? " on" : ""}" data-act="yg" data-action="month" data-m="${mo.m}" aria-pressed="${on}" aria-label="${esc(`${mo.name} ${s.year}, ${what}. Show its days`)}"><span class="yg-mon" aria-hidden="true">${mo.short}</span><span class="yg-sqs" aria-hidden="true">${sq.join("")}</span></button>`;
      })
      .join("");

    // The picked month's days, a Monday-first calendar like the Grades page's, every day a button
    // that picks it.
    const mo = months[s.month];
    const ms = monthState(mo.key);
    const mdata = yg.data[mo.key];
    const mDays = new Map((mdata?.days || []).map((x) => [x.day, x]));
    const cells = [];
    for (let i = 0; i < mo.lead; i += 1) cells.push(`<span class="yg-blank" aria-hidden="true"></span>`);
    for (let n = 1; n <= mo.len; n += 1) {
      const iso = `${mo.key}-${String(n).padStart(2, "0")}`;
      const day = ms === "ok" ? mDays.get(iso) : null;
      const c = Y.cell(day);
      let cls = "none";
      let letter = "";
      let spoken = "no grade";
      if (iso > today) {
        cls = "fut";
        spoken = "still to come";
      } else if (ms === "failed") {
        cls = "err";
        spoken = "couldn't load";
      } else if (ms === "wait" || ms === "loading") {
        cls = "ld";
        spoken = "loading";
      } else if (c.bucket) {
        const old = !Y.harder(day, iso);
        cls = `b-${c.bucket}${c.kind === "today" ? " now" : ""}${old ? " old" : ""}`;
        letter = day.letter;
        spoken = `grade ${day.letter}${c.kind === "today" ? " so far" : ""}${old ? ", graded the easier way" : ""}`;
      } else if (c.kind === "rest") {
        cls = "rest";
        spoken = "rest day";
      } else if (ms === "none" || (first && iso < first)) spoken = "before grading began";
      const inner =
        c.kind === "rest"
          ? `<span>${n}</span><b><ha-icon icon="mdi:sleep" aria-hidden="true"></ha-icon></b>`
          : `<span>${n}</span><b>${esc(letter)}</b>`;
      const sel = iso === s.day;
      cells.push(
        `<button class="yg-d ${cls}${sel ? " sel" : ""}" data-act="yg" data-action="day" data-day="${iso}" aria-pressed="${sel}" aria-label="${esc(`${Y.dayLabel(iso)}: ${spoken}`)}">${inner}</button>`,
      );
    }

    const det = this._ygDetail(s);
    const detail = `<div class="yg-detail" aria-live="polite"><span class="yg-dot ${det.bucket ? `b-${det.bucket}` : "none"}" aria-hidden="true">${esc(det.mark)}</span><div class="yg-dt"><b>${esc(det.lines[0])}</b><span>${esc(det.lines[1])}</span><span>${esc(det.lines[2] || "")}&nbsp;</span></div><button class="btn small yg-open" data-act="yg" data-action="openday" ${det.open ? "" : "disabled"}>Open day</button></div>`;

    // The legend names every bucket and its count; "None" is a day with no grade.
    const legend = [...Y.BUCKETS, ""]
      .map((b) => {
        const n = b ? sum.counts[b] : sum.none;
        const name = b || "None";
        return `<div class="yg-lg" role="listitem" aria-label="${esc(`${b ? `Grade ${b}` : "No grade"}: ${n} day${n === 1 ? "" : "s"}`)}"><i class="q ${b ? `b-${b}` : "none"}" aria-hidden="true"></i><b aria-hidden="true">${name}</b><span aria-hidden="true">${n}</span></div>`;
      })
      .join("");

    // Fixed text (no figures that arrive later), so the legend under it never moves.
    const hint =
      "Each row is one month: tap a row to see its days below. An empty square has no grade: before grading began, a rest day, or still to come.";
    const run = sum.run;
    const avg =
      sum.average != null
        ? `${sum.averageLetter} · ${solAppLogic.gradePoints(sum.average)} points`
        : "No graded days yet";
    const best = sum.best
      ? `${sum.best.name} · ${sum.best.letter}, ${solAppLogic.gradePoints(sum.best.score)} points`
      : "Needs two months with 3 graded days";

    return `${yearNav}<section class="card yg-card">
        <div class="strip c-grape yg-strip"><span class="yg-st">Graded days</span><span class="yg-n">${sum.graded}</span></div>
        <div class="yg-status" role="status">${status}</div>
        <div class="yg-rows">${rows}</div>
        <div class="yg-mhead"><b>${esc(`${mo.name} ${s.year}`)}</b><span>tap a day</span></div>
        <div class="yg-cal">${YG_WEEK.map((w) => `<span class="yg-wd" aria-hidden="true">${w}</span>`).join("")}${cells.join("")}</div>
        ${detail}
      </section>
      <p class="yg-hint">${hint}</p>
      <div class="yg-legend" role="list" aria-label="Legend">${legend}</div>
      ${sum.older ? `<p class="yg-hint yg-cut">Records and the average count from ${esc(Y.rangeLabel(sum.harderFrom, sum.harderFrom))}, when deep work joined the grade and an A got harder. ${sum.older} earlier day${sum.older === 1 ? " was" : "s were"} graded the easier way (faded above).</p>` : ""}
      <div class="sticker c-mint yg-run"><div class="yg-k">Longest run of A or B${sum.older ? `, from ${esc(Y.rangeLabel(sum.harderFrom, sum.harderFrom))}` : ""}</div><div class="yg-v">${run ? `${run.len} day${run.len === 1 ? "" : "s"}` : "None yet"}</div><div class="yg-s">${run ? esc(Y.rangeLabel(run.start, run.end)) : "No final A or B days yet"}</div></div>
      <div class="card list yg-facts"><div class="row"><div class="main"><div class="sub">Year average${sum.recordDays ? ` · ${sum.recordDays} graded day${sum.recordDays === 1 ? "" : "s"}` : ""}</div><div class="title">${esc(avg)}</div></div></div><div class="row"><div class="main"><div class="sub">Best month</div><div class="title">${esc(best)}</div></div></div></div>`;
  }
}

mix(SolAppPanel, YearGradesMethods);
