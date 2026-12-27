// Year in grades: the pure arithmetic behind panel/year-grades.js.
// No DOM, no panel, no imports, so tests/sol-app/year-grades.test.mjs loads this file directly.
//
// Input is what sol_habits/month_grades answers, one month at a time: { month_start, days: [{ day,
// status, final, score, letter, categories }] }, status one of "graded", "in_progress", "rest",
// "not_measured", "future". Nothing here invents a grade: a day the backend sent no letter for, a
// month never read, a day before the first month read and a future day are all "none".

// Deep work is part of the grade from the backend's SOL_HABITS_DEEP_WORK_GRADES_FROM on; its
// default is this same day, so every day counts. If that is set later, days before it are graded
// on habits alone, which is easier: they stay in the calendar and the letter counts, but records
// and the year average leave them out. A day's own `formula` decides when the backend sends it.
const YG_HARDER_FROM = "2000-01-01";
// The backend's letter lines (apps/habit-tracker grades.py LETTERS).
const YG_LETTERS = [
  [90, "A"],
  [80, "B"],
  [70, "C"],
  [60, "D"],
];
const YG_BUCKETS = ["A", "B", "C", "D", "F"];
const YG_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const YG_MONTH = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const YG_WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const ygPad = (n) => String(n).padStart(2, "0");

export const solYearGrades = {
  HARDER_FROM: YG_HARDER_FROM,
  BUCKETS: YG_BUCKETS,
  MON: YG_MON,
  MONTH: YG_MONTH,

  // The first month the year page reads when the panel's config names none (`grades_from`): the
  // January of last year, so stepping back a year is always possible.
  firstMonth(currentDay) {
    const y = Number(String(currentDay || "").slice(0, 4));
    return y ? `${y - 1}-01` : "";
  },

  // "2026-11" for month index 10 of 2026.
  monthKey(year, m) {
    return `${year}-${ygPad(m + 1)}`;
  },

  // The twelve months of a year: key, first day, length and how many blank cells lead its
  // Monday-first calendar.
  months(year) {
    return YG_MON.map((short, m) => {
      const len = new Date(year, m + 1, 0).getDate();
      const lead = (new Date(year, m, 1).getDay() + 6) % 7;
      return {
        m,
        key: this.monthKey(year, m),
        start: `${this.monthKey(year, m)}-01`,
        len,
        lead,
        short,
        name: YG_MONTH[m],
      };
    });
  },

  // The months of `year` worth reading: from the first graded month to the current one, newest
  // first (the page reads them one at a time in this order).
  fetchOrder(year, currentDay, first = this.firstMonth(currentDay)) {
    const now = String(currentDay || "").slice(0, 7);
    return this.months(year)
      .map((x) => x.key)
      .filter((k) => k >= first && k <= now)
      .reverse();
  },

  // Years that have at least one month to read, oldest first. Stepping to another year is offered
  // only when this has more than one entry.
  years(currentDay, first = this.firstMonth(currentDay)) {
    const to = Number(String(currentDay || "").slice(0, 4));
    const from = Number(first.slice(0, 4));
    if (!to || !from || String(currentDay).slice(0, 7) < first) return [];
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  },

  // A grade's colour bucket: its first letter, A to F; "" for no grade.
  bucket(letter) {
    const b = String(letter || "")
      .charAt(0)
      .toUpperCase();
    return YG_BUCKETS.includes(b) ? b : "";
  },

  letterFor(score) {
    const n = Number(score);
    if (score == null || !Number.isFinite(n)) return null;
    for (const [line, letter] of YG_LETTERS) if (n >= line) return letter;
    return "F";
  },

  // One day of a month that was read: what the square shows. kind is "graded" (a final grade),
  // "today" (so far today), "rest", "future" or "none" (past, no grade).
  cell(day) {
    if (!day) return { kind: "none", bucket: "" };
    const b = this.bucket(day.letter);
    if (day.status === "future") return { kind: "future", bucket: "" };
    if (day.status === "rest") return { kind: "rest", bucket: "" };
    if (!b) return { kind: "none", bucket: "" };
    return { kind: day.final ? "graded" : "today", bucket: b };
  },

  // "Tue, Dec 8"
  dayLabel(iso) {
    const d = new Date(`${iso}T12:00:00`);
    return `${YG_WD[d.getDay()]}, ${YG_MON[d.getMonth()]} ${d.getDate()}`;
  },

  // Whether a day was graded by the harder deep work formula.
  harder(day, iso = day?.day) {
    if (day?.formula) return day.formula === "deep_work";
    return String(iso || "") >= YG_HARDER_FROM;
  },

  // The habits a day's grade counted, as "7 of 8 habits", from its habits category; "" if none.
  // As the grade counts them: a minimum version is kept, a skip is left out (and
  // named), an open habit is not counted yet.
  habitsLine(day) {
    const c = (day?.categories || []).find((x) => x.key === "habits");
    const items = c?.items || [];
    const counted = items.filter((i) => i.outcome !== "skipped" && i.outcome !== "open");
    const skipped = items.length - counted.length - items.filter((i) => i.outcome === "open").length;
    if (!counted.length) return skipped ? `${skipped} skipped` : "";
    const done = counted.filter((i) => i.outcome === "completed" || i.outcome === "minimum").length;
    const mins = counted.filter((i) => i.outcome === "minimum").length;
    const extra = [mins ? `${mins} minimum` : "", skipped ? `${skipped} skipped` : ""]
      .filter(Boolean)
      .join(", ");
    return `${done} of ${counted.length} habit${counted.length === 1 ? "" : "s"}${extra ? ` (${extra})` : ""}`;
  },

  // The whole year from the months read so far (`byMonth`: month key -> month_grades answer).
  // Only final grades count (today's grade so far is left out, as the month view's count does).
  // counts: final days per bucket, every formula; graded: their total; older: those graded the
  // easier way, before HARDER_FROM; none: past days of the months read, from the first graded day,
  // with no grade (rest days, today and months not read are not "no grade"). The
  // records count only days graded the harder way: average, the mean of their final
  // scores to one place, and its letter; best, the month with the highest such average among
  // months with 3 or more, offered only when two or more months qualify; run, the longest run of
  // final A or B days (rest days and days still to come neither break it nor count).
  summary(year, byMonth, currentDay) {
    const counts = { A: 0, B: 0, C: 0, D: 0, F: 0 };
    const scores = [];
    const perMonth = [];
    const first = this.firstGraded(byMonth);
    let graded = 0;
    let older = 0;
    let harderFrom = null;
    let none = 0;
    let run = 0;
    let runStart = null;
    let best = { len: 0, start: null, end: null };
    for (const mo of this.months(year)) {
      const data = byMonth?.[mo.key];
      if (!data) continue;
      const days = new Map((data.days || []).map((d) => [d.day, d]));
      const monthScores = [];
      for (let n = 1; n <= mo.len; n += 1) {
        const iso = `${mo.key}-${ygPad(n)}`;
        const day = days.get(iso);
        const c = this.cell(day);
        const hard = this.harder(day, iso);
        if (hard && c.bucket && !harderFrom) harderFrom = iso;
        if (c.kind === "graded") {
          counts[c.bucket] += 1;
          graded += 1;
          if (!hard) older += 1;
          const s = Number(day.score);
          if (hard && day.score != null && Number.isFinite(s)) {
            scores.push(s);
            monthScores.push(s);
          }
        } else if (c.kind === "none" && currentDay && iso < currentDay && first && iso >= first) none += 1;
        if (c.kind === "rest" || c.kind === "future" || c.kind === "today" || !hard) continue;
        if (c.kind === "graded" && (c.bucket === "A" || c.bucket === "B")) {
          if (!run) runStart = iso;
          run += 1;
          if (run > best.len) best = { len: run, start: runStart, end: iso };
        } else run = 0;
      }
      if (monthScores.length >= 3)
        perMonth.push({
          key: mo.key,
          name: mo.name,
          graded: monthScores.length,
          score: monthScores.reduce((a, b) => a + b, 0) / monthScores.length,
        });
    }
    const mean = scores.length
      ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10
      : null;
    let bestMonth = null;
    if (perMonth.length >= 2) {
      const top = perMonth.reduce((a, b) => (b.score > a.score ? b : a));
      bestMonth = {
        key: top.key,
        name: top.name,
        graded: top.graded,
        score: Math.round(top.score * 10) / 10,
        letter: this.letterFor(top.score),
      };
    }
    return {
      counts,
      graded,
      older,
      // The first day graded the harder way among the months read (the cut-over the page names).
      harderFrom: harderFrom || YG_HARDER_FROM,
      recordDays: scores.length,
      none,
      average: mean,
      averageLetter: this.letterFor(mean),
      best: bestMonth,
      run: best.len ? best : null,
    };
  },

  // "Nov 19 to Dec 2", or one day.
  rangeLabel(start, end) {
    const f = (iso) => {
      const d = new Date(`${iso}T12:00:00`);
      return `${YG_MON[d.getMonth()]} ${d.getDate()}`;
    };
    return start === end ? f(start) : `${f(start)} to ${f(end)}`;
  },

  // The first day with a grade among the months read, or null.
  firstGraded(byMonth) {
    let first = null;
    for (const data of Object.values(byMonth || {})) {
      for (const d of data?.days || []) if (this.bucket(d.letter) && (!first || d.day < first)) first = d.day;
    }
    return first;
  },
};
