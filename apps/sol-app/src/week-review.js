// Week in review: the pure week maths behind the page in
// panel/week-review.js. No DOM, no panel, no network. Tested in tests/sol-app/week-review.test.mjs.
//
// Weeks run Monday to Sunday in habit days, the convention of `sol_habits/weekly_review`
// (app/services/review.py week_bounds). Every summary takes the answers of reads the app already
// sends (weekly_review, month_grades, deep_work by day, gym_set_log, and the
// dashboard's tasks and nutrition) and returns plain numbers for the week
// and the week before it. A summary with nothing to say returns { none: "<one line>" } instead of
// zeros, so the page never shows invented or empty figures.
//
// Names start wr / WR_ (the build puts every file in one scope).

const WR_DAY = 864e5;
// The server's letters (app/services/grades.py LETTERS).
const WR_LETTERS = [
  [90, "A"],
  [80, "B"],
  [70, "C"],
  [60, "D"],
];
// The areas in the order the page walks them, with the sticker colour of each strip.
const WR_AREAS = [
  { id: "grades", name: "Grades", c: "grape" },
  { id: "habits", name: "Habits", c: "mint" },
  { id: "deep", name: "Deep work", c: "grape" },
  { id: "gym", name: "Gym", c: "pink" },
  { id: "food", name: "Food", c: "sun" },
  { id: "next", name: "Next week", c: "sun" },
];
// Gym record kinds counted as a record here (gym-stats.js GST_MAIN_KINDS).
const WR_RECORD_KINDS = ["weight", "e1rm"];

const wrPad = (n) => String(n).padStart(2, "0");
const wrIso = (d) => `${d.getFullYear()}-${wrPad(d.getMonth() + 1)}-${wrPad(d.getDate())}`;
const wrDate = (iso) => new Date(`${iso}T12:00:00`);
const wrAdd = (iso, n) => {
  const d = wrDate(iso);
  d.setDate(d.getDate() + n);
  return wrIso(d);
};
const wrIn = (iso, start) => Boolean(iso) && iso >= start && iso <= wrAdd(start, 6);
const wrPlural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const wrNum = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export const solWeekReview = {
  AREAS: WR_AREAS,

  // ---- Dates ----------------------------------------------------------------------------------
  addDays: wrAdd,
  // The Monday of the week holding `iso`.
  weekStart(iso) {
    const dow = (wrDate(iso).getDay() + 6) % 7;
    return wrAdd(iso, -dow);
  },
  // The week the page opens on: the week holding today, except on a Monday morning (before noon),
  // when the week that has just ended is the one to look back on.
  // The page always opens on the current week; this is the
  // week the old Monday-morning rule pointed at, which now only raises a banner ("Last week's
  // review is ready") on the current week.
  defaultWeek(today, now = new Date()) {
    const start = solWeekReview.weekStart(today);
    return start === today && now.getHours() < 12 ? wrAdd(start, -7) : start;
  },
  // True when the page opens on a Monday morning, when last week's review is the one to read.
  lastWeekReady(today, now = new Date()) {
    return solWeekReview.defaultWeek(today, now) !== solWeekReview.weekStart(today);
  },
  days(start) {
    return Array.from({ length: 7 }, (_, i) => wrAdd(start, i));
  },
  // "Dec 7 to Dec 13", with the year when the week is not in `today`'s year.
  rangeLabel(start, today = "") {
    const end = wrAdd(start, 6);
    const year = today && start.slice(0, 4) !== today.slice(0, 4);
    const f = (iso) =>
      wrDate(iso).toLocaleDateString(
        "en-US",
        year ? { month: "short", day: "numeric", year: "numeric" } : { month: "short", day: "numeric" },
      );
    return `${f(start)} to ${f(end)}`;
  },
  // "This week", "Last week", "2 weeks ago".
  weekName(start, current) {
    const n = Math.round((wrDate(current) - wrDate(start)) / (7 * WR_DAY));
    if (n <= 0) return "This week";
    if (n === 1) return "Last week";
    return `${n} weeks ago`;
  },
  // The first day of each month a grades read is needed for: the week and the week before it.
  gradeMonths(start) {
    const out = [];
    for (let i = -7; i < 7; i++) {
      const m = `${wrAdd(start, i).slice(0, 7)}-01`;
      if (!out.includes(m)) out.push(m);
    }
    return out;
  },
  // The days a deep work read is needed for: the week and the week before, never after today.
  deepDays(start, today) {
    return [...solWeekReview.days(wrAdd(start, -7)), ...solWeekReview.days(start)].filter((d) => d <= today);
  },

  // ---- Formatting ---------------------------------------------------------------------------
  letterFor(score) {
    if (score == null || !Number.isFinite(Number(score))) return null;
    for (const [at, letter] of WR_LETTERS) if (Number(score) >= at) return letter;
    return "F";
  },
  // "7 h 25 min", "2 h", "45 min", "0 min".
  minutes(m) {
    const whole = Math.max(0, Math.round(wrNum(m)));
    const h = Math.floor(whole / 60);
    const r = whole % 60;
    if (h && r) return `${h} h ${r} min`;
    if (h) return `${h} h`;
    return `${r} min`;
  },
  // "Mon".
  weekday(iso) {
    return wrDate(iso).toLocaleDateString("en-US", { weekday: "short" });
  },
  // Names for a sentence: "Push", "Push, Pull, Legs" (a name may hold "and" itself).
  joinNames(names) {
    return names.filter(Boolean).join(", ");
  },

  // ---- Grades (month_grades answers) ----------------------------------------------------------
  grades(answers, start, today) {
    const byDay = new Map();
    for (const a of answers || []) for (const d of a?.days || []) if (d?.day) byDay.set(d.day, d);
    const graded = (d) => Boolean(d && d.final && d.score != null && d.letter);
    const avg = (list) => (list.length ? list.reduce((t, d) => t + wrNum(d.score), 0) / list.length : null);
    const days = solWeekReview.days(start).map((day) => {
      const d = byDay.get(day) || null;
      return {
        day,
        wd: solWeekReview.weekday(day),
        n: Number(day.slice(8)),
        letter: d?.letter || null,
        score: d?.score ?? null,
        final: Boolean(d?.final),
        rest: d?.status === "rest",
        future: day > today,
        soFar: Boolean(d && !d.final && d.letter),
      };
    });
    const mine = solWeekReview
      .days(start)
      .map((d) => byDay.get(d))
      .filter(graded);
    const prev = solWeekReview
      .days(wrAdd(start, -7))
      .map((d) => byDay.get(d))
      .filter(graded);
    const a = avg(mine);
    const p = avg(prev);
    let best = null;
    let worst = null;
    if (mine.length >= 2) {
      const hi = mine.reduce((x, y) => (wrNum(y.score) > wrNum(x.score) ? y : x));
      const lo = mine.reduce((x, y) => (wrNum(y.score) < wrNum(x.score) ? y : x));
      if (wrNum(hi.score) > wrNum(lo.score)) {
        best = { day: hi.day, wd: solWeekReview.weekday(hi.day), letter: hi.letter };
        worst = { day: lo.day, wd: solWeekReview.weekday(lo.day), letter: lo.letter };
      }
    }
    const out = {
      days,
      graded: mine.length,
      average: a == null ? null : Math.round(a),
      letter: solWeekReview.letterFor(a),
      prev: {
        graded: prev.length,
        average: p == null ? null : Math.round(p),
        letter: solWeekReview.letterFor(p),
      },
      best,
      worst,
    };
    if (!mine.length && !days.some((d) => d.soFar))
      out.none =
        start > today
          ? "This week hasn't started."
          : wrAdd(start, 6) >= today
            ? "No day this week has a final grade yet."
            : "No day this week was graded.";
    return out;
  },
  gradesLead(g) {
    const parts = [];
    if (g.graded) parts.push(`${wrPlural(g.graded, "day")} graded.`);
    else parts.push("Today's grade is still moving.");
    if (g.best) parts.push(`${g.best.wd} was your best day, ${g.worst.wd} your weakest.`);
    parts.push(g.prev.letter ? `Last week: ${g.prev.letter} average.` : "No graded days the week before.");
    return parts.join(" ");
  },

  // ---- Habits and routines (weekly_review answer) ---------------------------------------------
  habits(review) {
    const s = review?.habits_summary || {};
    const p = review?.previous_summary || {};
    const eligible = wrNum(s.eligible);
    const kept = wrNum(s.completed) + wrNum(s.minimum_completed);
    const list = (review?.habits || [])
      .filter((h) => wrNum(h.eligible) > 0)
      .map((h) => ({
        id: h.habit_id || h.name,
        name: h.name,
        kept: wrNum(h.completed) + wrNum(h.minimum_completed),
        eligible: wrNum(h.eligible),
        rate: wrNum(h.consistency_rate),
      }))
      .sort((a, b) => b.rate - a.rate || a.name.localeCompare(b.name));
    const routines = (review?.routines || [])
      .filter((r) => wrNum(r.days) > 0)
      .map((r) => ({
        name: r.name,
        completed: wrNum(r.completed),
        partial: wrNum(r.partial),
        days: wrNum(r.days),
      }));
    const hasPrev = wrNum(p.eligible) > 0;
    const out = {
      rate: eligible ? Math.round(wrNum(s.consistency_rate) * 100) : null,
      kept,
      eligible,
      prevRate: hasPrev ? Math.round(wrNum(p.consistency_rate) * 100) : null,
      habits: list,
      routines,
      weakest: solWeekReview.weakest(review?.habits || []),
    };
    if (!eligible && !routines.length) out.none = "No habit or routine was due this week yet.";
    return out;
  },
  // Each routine's steps, least done first (the step that keeps slipping on top), from the
  // weekly_review answer that was Progress → Week's (one week page).
  routineSteps(review) {
    return (review?.routines || [])
      .filter((r) => (r.steps || []).length)
      .map((r) => ({
        name: r.name,
        completed: wrNum(r.completed),
        partial: wrNum(r.partial),
        steps: [...r.steps]
          .map((st) => ({ name: st.name, done: wrNum(st.done_days), days: wrNum(st.days) }))
          .sort((a, b) => a.done / (a.days || 1) - b.done / (b.days || 1) || a.name.localeCompare(b.name)),
      }));
  },
  habitsLead(h) {
    const parts = [];
    if (h.eligible) parts.push(`${h.kept} of ${h.eligible} check-offs kept.`);
    if (h.habits.length >= 2) {
      const top = h.habits[0];
      const low = h.habits[h.habits.length - 1];
      if (top.rate > low.rate) parts.push(`${top.name} held best; ${low.name} slipped most.`);
    }
    if (h.prevRate != null && h.rate != null) {
      const d = h.rate - h.prevRate;
      parts.push(
        d === 0
          ? `Same as last week (${h.prevRate}%).`
          : `${d > 0 ? "Up" : "Down"} ${Math.abs(d)} points on last week (${h.prevRate}%).`,
      );
    } else if (h.eligible) parts.push("Nothing to compare with the week before.");
    return parts.join(" ");
  },
  // The habit that slipped most (logic.js weakestHabit's rule): due 3 times or more, under 60%.
  weakest(habits = []) {
    const pool = habits.filter((h) => wrNum(h.eligible) >= 3 && (h.consistency_rate ?? 1) < 0.6);
    pool.sort((a, b) => a.consistency_rate - b.consistency_rate);
    return pool[0] || null;
  },

  // ---- Deep work (deep_work answers by day) ---------------------------------------------------
  // `byDay`: { "YYYY-MM-DD": DeepWorkDay } for the days read; a day missing is "not read".
  // Bars draw counted minutes, the ones the grade and "reached" use; an
  // unreflected session's other half is `waiting`, drawn dashed on top.
  deep(byDay, start, today) {
    const counted = (d) => Math.max(0, Math.round(wrNum(d.counted_minutes ?? d.minutes)));
    const bars = solWeekReview.days(start).map((day) => {
      const d = byDay?.[day] || null;
      const future = day > today;
      const raw = d ? Math.max(0, Math.round(wrNum(d.minutes))) : 0;
      const minutes = d ? Math.min(raw, counted(d)) : 0;
      const target = d ? wrNum(d.target_minutes) : 0;
      return {
        day,
        wd: solWeekReview.weekday(day),
        future,
        minutes,
        waiting: Math.max(0, raw - minutes),
        target,
        reached: Boolean(d && target > 0 && wrNum(d.counted_minutes) >= target),
      };
    });
    const total = bars.reduce((t, b) => t + b.minutes, 0);
    const waiting = bars.reduce((t, b) => t + b.waiting, 0);
    const past = bars.filter((b) => !b.future);
    const prevDays = solWeekReview.days(wrAdd(start, -7)).filter((d) => d <= today);
    const prevRead = prevDays.every((d) => byDay?.[d]);
    const prevTotal =
      prevRead && prevDays.length ? prevDays.reduce((t, d) => t + counted(byDay[d]), 0) : null;
    const out = {
      bars,
      total,
      waiting,
      days: past.length,
      reached: past.filter((b) => b.reached).length,
      worked: past.filter((b) => b.minutes + b.waiting > 0).length,
      prevTotal,
      top: Math.max(60, ...bars.map((b) => Math.max(b.minutes + b.waiting, b.target))),
    };
    if (start > today) out.none = "This week hasn't started.";
    else if (!total && !waiting)
      out.none =
        wrAdd(start, 6) >= today
          ? "No deep work logged this week yet."
          : "No deep work was logged this week.";
    return out;
  },
  deepLead(d) {
    const parts = [`Target reached on ${d.reached} of ${wrPlural(d.days, "day")}.`];
    if (d.waiting) parts.push(`${solWeekReview.minutes(d.waiting)} more once you reflect.`);
    if (d.prevTotal != null)
      parts.push(d.prevTotal ? `Last week: ${solWeekReview.minutes(d.prevTotal)}.` : "None the week before.");
    return parts.join(" ");
  },

  // ---- Gym (gym_set_log answer) ---------------------------------------------------------------
  gym(log, start) {
    const inWeek = (s) => (log?.workouts || []).filter((w) => wrIn(w.habit_day, s));
    const sets = (ws) => ws.reduce((t, w) => t + (w.sets || []).filter((x) => x.drop_of == null).length, 0);
    const mine = inWeek(start);
    const prev = inWeek(wrAdd(start, -7));
    const names = [];
    for (const w of [...mine].sort((a, b) =>
      String(a.started_at || a.habit_day).localeCompare(String(b.started_at || b.habit_day)),
    ))
      if (w.name && !names.includes(w.name)) names.push(w.name);
    // One record per lift: the heaviest of its main-kind records this week.
    const best = new Map();
    for (const w of mine) {
      for (const r of w.records || []) {
        if (!WR_RECORD_KINDS.includes(r.kind) || !r.exercise_id) continue;
        const had = best.get(r.exercise_id);
        if (
          !had ||
          wrNum(r.weight) > wrNum(had.weight) ||
          (wrNum(r.weight) === wrNum(had.weight) && wrNum(r.reps) > wrNum(had.reps))
        )
          best.set(r.exercise_id, r);
      }
    }
    const records = [...best.values()].map((r) => {
      const name = log?.exercises?.[r.exercise_id]?.name || "A lift";
      const reps =
        r.reps_left != null && r.reps_right != null
          ? `${r.reps_left}/${r.reps_right}`
          : String(wrNum(r.reps));
      return { id: r.exercise_id, name, set: `${wrNum(r.weight) > 0 ? wrNum(r.weight) : "BW"} × ${reps}` };
    });
    records.sort((a, b) => a.name.localeCompare(b.name));
    const out = {
      workouts: mine.length,
      sets: sets(mine),
      names,
      records,
      prev: { workouts: prev.length, sets: sets(prev) },
    };
    if (!mine.length)
      out.none = prev.length
        ? `No workout this week. Last week: ${wrPlural(prev.length, "workout")}.`
        : "No workout this week.";
    return out;
  },
  gymLead(g) {
    const parts = [];
    if (g.names.length) parts.push(`${solWeekReview.joinNames(g.names)}.`);
    parts.push(
      g.records.length ? `New records on ${wrPlural(g.records.length, "lift")}.` : "No new records.",
    );
    parts.push(
      g.prev.workouts
        ? `Last week: ${wrPlural(g.prev.workouts, "workout")}, ${wrPlural(g.prev.sets, "set")}.`
        : "No workout the week before.",
    );
    return parts.join(" ");
  },

  // ---- Food (the food_week answer, app/services/meals.py food_week) ---------------------------
  // Counts only days that are logged and over: an unlogged day is a gap, never a miss. Every
  // figure carries the logged-day count it is out of.
  foodWeek(data, isCurrent) {
    if (!data?.available)
      return {
        none: data?.reason ? `${data.reason}, so food can't be read.` : "Food isn't available right now.",
      };
    const s = data.summary || {};
    const p = data.previous?.summary || null;
    const days = wrNum(s.days);
    const logged = wrNum(s.logged_days);
    const goals = data.goals || null;
    const band = Math.round(wrNum(data.calorie_band || 0.1) * 100);
    const of = (n) => `${n} of ${wrPlural(logged, "day")}`;
    const prev =
      p && wrNum(p.logged_days)
        ? p.protein_met_days != null
          ? `Last week: protein met on ${p.protein_met_days} of ${wrPlural(wrNum(p.logged_days), "logged day")}.`
          : `Last week: food logged on ${wrPlural(wrNum(p.logged_days), "day")}.`
        : "Nothing logged the week before.";
    if (!days) return { none: `No full day yet this week; a day counts once it ends. ${prev}` };
    if (!logged)
      return {
        none: `No food logged on the ${wrPlural(days, "day")} ${isCurrent ? "so far" : "of the week"}. ${prev}`,
      };
    const per = (data.days || []).map((d) => ({
      day: d.day,
      wd: solWeekReview.weekday(d.day),
      logged: Boolean(d.logged),
      complete: Boolean(d.complete),
      protein: Math.round(wrNum(d.protein)),
      calories: Math.round(wrNum(d.calories)),
    }));
    const lead = `Food logged on ${logged} of ${wrPlural(days, "day")}${isCurrent ? " so far" : ""}. Days not logged are left out, not counted as misses. ${prev}`;
    return {
      logged,
      days,
      goals: goals
        ? { protein: Math.round(wrNum(goals.protein)), calories: Math.round(wrNum(goals.calories)) }
        : null,
      big:
        s.protein_met_days != null
          ? `Protein met ${of(s.protein_met_days)}`
          : `${Math.round(wrNum(s.average_protein))} g protein a day`,
      lead,
      tiles: [
        {
          label: "Protein goal met",
          value: s.protein_met_days != null ? of(s.protein_met_days) : "No goal",
          c: "sky",
        },
        {
          label: `Calories within ${band}%`,
          value: s.calories_in_band_days != null ? of(s.calories_in_band_days) : "No goal",
          c: "sun",
        },
        {
          label: `Avg protein, ${wrPlural(logged, "day")}`,
          value: `${Math.round(wrNum(s.average_protein))} g`,
          c: "mint",
        },
      ],
      per,
      note: goals
        ? `Goals from SparkyFitness: ${Math.round(wrNum(goals.protein))} g protein, ${Math.round(wrNum(goals.calories)).toLocaleString("en-US")} cal; calories count within ${band}% either way. Today counts once it ends.`
        : "No goals are set in SparkyFitness, so only the averages show.",
    };
  },

  // ---- Food today only (an older Habit API without food_week) ---------------------------------
  food(nutrition, isCurrent) {
    const gap = "Sol reads food one day at a time, so a week of protein isn't available yet.";
    if (!isCurrent) return { none: gap };
    if (!nutrition?.available) return { none: "Food isn't available right now." };
    const protein = Math.round(wrNum(nutrition.totals?.protein));
    const goal = Math.round(wrNum(nutrition.goals?.protein));
    const items = (nutrition.items || []).length;
    if (!items) return { none: `Nothing logged today. ${gap}` };
    return { protein, goal, items, gap };
  },

  // ---- Next week (the dashboard's tasks and the week's habits) --------------------------------
  next(tasks, review) {
    const open = (t) => t && !t.done;
    const groups = tasks?.groups || null;
    const carry = [];
    const seen = new Set();
    for (const [k, where] of [
      ["overdue", "Overdue"],
      ["today", "Due today"],
    ]) {
      for (const t of groups?.[k] || []) {
        if (!open(t) || seen.has(t.id)) continue;
        seen.add(t.id);
        carry.push({ kind: "task", name: t.title, where });
      }
    }
    const weak = solWeekReview.weakest(review?.habits || []);
    const shown = carry.slice(0, 4);
    if (weak)
      shown.push({
        kind: "habit",
        name: weak.name,
        where: `Habit, ${wrNum(weak.completed) + wrNum(weak.minimum_completed)} of ${wrNum(weak.eligible)}`,
      });
    const focus = (tasks?.focus || []).filter((f) => !f.done).length;
    return {
      tasks: carry.length,
      habit: Boolean(weak),
      rows: shown,
      more: Math.max(0, carry.length - 4),
      focus,
      tasksOk: Boolean(groups),
    };
  },
  nextBig(n) {
    const count = n.tasks + (n.habit ? 1 : 0);
    return count ? `${count} carry over` : "A clean slate";
  },
  nextLead(n) {
    const parts = [];
    if (!n.tasksOk) parts.push("Tasks didn't load, so they aren't counted.");
    else if (n.tasks)
      parts.push(`${wrPlural(n.tasks, "open task")} ${n.tasks === 1 ? "rolls" : "roll"} into next week.`);
    else parts.push("No open task rolls over.");
    if (n.habit) parts.push("One habit needs a smaller version.");
    parts.push("Plan the week picks its focus.");
    return parts.join(" ");
  },
};
