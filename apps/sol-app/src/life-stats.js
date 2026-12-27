// Life analytics: the pure maths behind the habits, grades, wake and deep work
// numbers on Progress and in Week in review. No DOM, no panel, no network. Tested in
// tests/sol-app/life-stats.test.mjs. The pattern is Gym Explorer's: reads the app
// already sends go in, plain numbers come out, and a summary with too little data says so
// ({ thin: "<one line>" }) instead of showing a misleading figure.
//
// Names start ls / LS_ (the build puts every file in one scope).

const lsPad = (n) => String(n).padStart(2, "0");
const lsIso = (d) => `${d.getFullYear()}-${lsPad(d.getMonth() + 1)}-${lsPad(d.getDate())}`;
const lsDate = (iso) => new Date(`${iso}T12:00:00`);
const lsAdd = (iso, n) => {
  const d = lsDate(iso);
  d.setDate(d.getDate() + n);
  return lsIso(d);
};

// The grade's categories in the order every view lists them (app/services/grades.py LABELS).
const LS_CATS = [
  { key: "deep_work", label: "Deep work" },
  { key: "habits", label: "Habits" },
  { key: "routines", label: "Routines" },
  { key: "wake", label: "Getting up" },
];
const lsNum = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const lsMean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
// A final, graded day: the only kind any summary here counts.
const lsFinal = (d) => Boolean(d && d.final && d.status !== "rest" && lsNum(d.score) != null);

export const solLifeStats = {
  CATS: LS_CATS,

  // ---- What moved the grade (Week in review → Grades) ----

  // Points each category cost a day: its share of that day's grade times what it missed of 100
  // (weight × (100 − score)). A category that measured nothing that day has weight 0 and costs
  // nothing; its share went to the others. The A gate's hold (89.9) is not a category and is left
  // out, so the parts can add up to a little less than 100 − the day's score.
  dayPointsLost(day) {
    const out = {};
    for (const c of day?.categories || []) {
      const w = lsNum(c.weight);
      const sc = lsNum(c.score);
      if (!w || sc == null) continue;
      out[c.key] = w * (100 - sc);
    }
    return out;
  },

  // Points lost per category, averaged over the final graded days of the week starting `start`,
  // against the week before. `days`: month_grades days (any months, duplicates fine). Each row:
  // { key, label, lost, prev, change } with lost and prev in points per graded day, rounded to
  // one place; prev and change are null when last week had fewer than 2 graded days. `top` is the
  // key that cost the most this week. Thin: no graded day this week yet.
  pointsLost(days, start) {
    const byDay = new Map((days || []).map((d) => [d.day, d]));
    const week = (from) => Array.from({ length: 7 }, (_, i) => byDay.get(lsAdd(from, i))).filter(lsFinal);
    const mine = week(start);
    const prev = week(lsAdd(start, -7));
    if (!mine.length) return { thin: "No graded day this week yet.", graded: 0 };
    const avg = (list) => {
      const sums = {};
      for (const d of list)
        for (const [k, v] of Object.entries(this.dayPointsLost(d))) sums[k] = (sums[k] || 0) + v;
      return Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, v / list.length]));
    };
    const a = avg(mine);
    const b = prev.length >= 2 ? avg(prev) : null;
    const r1 = (x) => Math.round(x * 10) / 10;
    const rows = LS_CATS.filter((c) => c.key in a || (b && c.key in b)).map((c) => {
      const lost = r1(a[c.key] || 0);
      const was = b ? r1(b[c.key] || 0) : null;
      return { key: c.key, label: c.label, lost, prev: was, change: was == null ? null : r1(lost - was) };
    });
    const top = rows.reduce((x, y) => (y.lost > (x?.lost ?? -1) ? y : x), null);
    return {
      rows,
      graded: mine.length,
      prevGraded: prev.length,
      total: r1(rows.reduce((t, r) => t + r.lost, 0)),
      top: top && top.lost > 0 ? top.key : null,
    };
  },

  // One plain line under the bars: "Deep work cost the most: 14 points a day, 6 fewer than last week."
  pointsLine(p) {
    if (!p || p.thin) return p?.thin || "";
    const top = p.rows.find((r) => r.key === p.top);
    if (!top)
      return `Nothing cost points on the ${p.graded === 1 ? "graded day" : `${p.graded} graded days`}.`;
    const pts = (x) => `${x} point${x === 1 ? "" : "s"}`;
    let line = `${top.label} cost the most: ${pts(top.lost)} a day`;
    if (top.change == null)
      line += `, over ${p.graded === 1 ? "1 graded day" : `${p.graded} graded days`}. Last week had too few graded days to compare.`;
    else if (Math.abs(top.change) < 1) line += ", about the same as last week.";
    else line += `, ${pts(Math.abs(top.change))} ${top.change < 0 ? "fewer" : "more"} than last week.`;
    return line;
  },

  // ---- Weekday pattern (Progress → Grades) ----

  // Which days of the week run high or low over the last `weeks` weeks (before today): for each
  // weekday (Monday first) the mean day score and how many graded days (one a week at most) are
  // behind it; per category the weekday it runs highest and lowest. A weekday needs 3 graded days
  // to count; a category needs 2 such weekdays to name a high and a low.
  weekdayPattern(days, today, weeks = 8) {
    const from = lsAdd(this.weekStart(today), -7 * weeks);
    const seen = new Map();
    for (const d of days || []) if (lsFinal(d) && d.day >= from && d.day < today) seen.set(d.day, d);
    const NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const wd = (iso) => (lsDate(iso).getDay() + 6) % 7;
    const acc = () => Array.from({ length: 7 }, () => []);
    const grade = acc();
    const cats = Object.fromEntries(LS_CATS.map((c) => [c.key, acc()]));
    for (const d of seen.values()) {
      const i = wd(d.day);
      grade[i].push(Number(d.score));
      for (const c of d.categories || []) {
        const sc = lsNum(c.score);
        if (sc != null && cats[c.key]) cats[c.key][i].push(sc);
      }
    }
    const MIN = 3;
    const r0 = (x) => Math.round(x);
    const rows = grade.map((xs, i) => ({
      wd: NAMES[i],
      mean: xs.length >= MIN ? r0(lsMean(xs)) : null,
      n: xs.length,
    }));
    const counted = rows.filter((r) => r.mean != null);
    const ends = (list) => {
      if (list.length < 2) return null;
      const hi = list.reduce((a, b) => (b.mean > a.mean ? b : a));
      const lo = list.reduce((a, b) => (b.mean < a.mean ? b : a));
      return hi.mean === lo.mean ? null : { high: hi, low: lo, spread: hi.mean - lo.mean };
    };
    const catRows = LS_CATS.map((c) => {
      const list = cats[c.key]
        .map((xs, i) => ({ wd: NAMES[i], mean: xs.length >= MIN ? r0(lsMean(xs)) : null, n: xs.length }))
        .filter((x) => x.mean != null);
      return { key: c.key, label: c.label, ...(ends(list) || { thin: true }) };
    });
    return {
      from,
      rows,
      grade: ends(counted),
      cats: catRows,
      thin:
        counted.length < 2
          ? `Needs ${MIN} graded days on at least two weekdays in these ${weeks} weeks.`
          : null,
    };
  },

  // "Deep work runs highest on Tuesday (78, 5 days) and lowest on Saturday (41, 6 days)."
  weekdayLine(label, e) {
    if (!e || e.thin) return `${label}: not enough graded days yet.`;
    return `${label} runs highest on ${e.high.wd} (${e.high.mean}, ${e.high.n} days) and lowest on ${e.low.wd} (${e.low.mean}, ${e.low.n} days).`;
  },

  // ---- Habit strips (Progress → Habits) ----

  // One habit's last `weeks` Monday weeks as a strip of days, from its habit_history occurrences.
  // Each cell: done | min | missed | skip | off (not scheduled) | open (today, not done yet) |
  // future. Per week the share kept (done or minimum of due days, skips left out, as the grade);
  // `rate` is the strip's. Streaks use the app's rule (logic.js streaks: skips neither break nor
  // add, today counts once done): `current` now, `best` over every occurrence read, with `since`
  // the first date read, because history further back was not asked for.
  habitStrip(occurrences, today, weeks = 8) {
    const DONE = { completed: "done", minimum_completed: "min" };
    const byDay = new Map();
    for (const o of occurrences || [])
      if (o?.local_date && o.status !== "canceled") byDay.set(o.local_date, o.status);
    const first = lsAdd(this.weekStart(today), -7 * (weeks - 1));
    const cells = [];
    const wk = [];
    for (let w = 0; w < weeks; w++) {
      let kept = 0;
      let due = 0;
      for (let k = 0; k < 7; k++) {
        const iso = lsAdd(first, 7 * w + k);
        const st = byDay.get(iso);
        let c;
        if (iso > today) c = "future";
        else if (st == null) c = "off";
        else if (DONE[st]) c = DONE[st];
        else if (st === "skipped") c = "skip";
        else if (iso === today && st !== "missed") c = "open";
        else c = "missed";
        if (c === "done" || c === "min") ((kept += 1), (due += 1));
        else if (c === "missed") due += 1;
        cells.push({ day: iso, c });
      }
      wk.push({ start: lsAdd(first, 7 * w), kept, due, rate: due ? kept / due : null });
    }
    const kept = wk.reduce((t, w) => t + w.kept, 0);
    const due = wk.reduce((t, w) => t + w.due, 0);
    const rows = [...byDay.entries()].filter(([d]) => d <= today).sort(([a], [b]) => a.localeCompare(b));
    const done = (st) => Boolean(DONE[st]);
    let best = 0;
    let run = 0;
    for (const [d, st] of rows) {
      if (done(st)) best = Math.max(best, ++run);
      else if (st !== "skipped" && !(d === today && st !== "missed")) run = 0;
    }
    let current = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      const [d, st] = rows[i];
      if (done(st)) current += 1;
      else if (st === "skipped" || (d === today && st !== "missed")) continue;
      else break;
    }
    return {
      cells,
      weeks: wk,
      kept,
      due,
      rate: due ? Math.round((kept / due) * 100) : null,
      current,
      best,
      since: rows.length ? rows[0][0] : null,
    };
  },

  // Habits sorted for the page: the most due first, ties by name; habits with nothing due in the
  // strip last. `list`: [{ id, name, strip }].
  habitOrder(list) {
    return [...list].sort(
      (a, b) =>
        (b.strip.due > 0) - (a.strip.due > 0) ||
        (a.strip.rate ?? 101) - (b.strip.rate ?? 101) ||
        a.name.localeCompare(b.name),
    );
  },

  // ---- Month so far against the same days of last month (Progress → Grades) ----

  // The mean score of final graded days from the 1st to yesterday this month, against the 1st to
  // the same day number last month (today is unfinished, so neither side counts its number). Each side needs 3 graded days;
  // null otherwise, or when `today` is the 1st. `days`: month_grades days of both months.
  monthToDate(days, today) {
    const dayNo = Number(String(today).slice(8, 10));
    if (!(dayNo > 1)) return null;
    const curKey = today.slice(0, 7);
    const d = new Date(`${curKey}-01T12:00:00`);
    d.setMonth(d.getMonth() - 1);
    const prevKey = lsIso(d).slice(0, 7);
    const pick = (key) => {
      const seen = new Set();
      return (days || []).filter((x) => {
        if (
          !lsFinal(x) ||
          x.day.slice(0, 7) !== key ||
          Number(x.day.slice(8, 10)) >= dayNo ||
          seen.has(x.day)
        )
          return false;
        seen.add(x.day);
        return true;
      });
    };
    const a = pick(curKey);
    const b = pick(prevKey);
    if (a.length < 3 || b.length < 3) return null;
    const mean = (xs) => Math.round(lsMean(xs.map((x) => Number(x.score))));
    const now = mean(a);
    const then = mean(b);
    return {
      now,
      then,
      diff: now - then,
      n: a.length,
      prevN: b.length,
      through: dayNo - 1,
      prevMonth: d.toLocaleDateString("en-US", { month: "short" }),
      month: new Date(`${curKey}-01T12:00:00`).toLocaleDateString("en-US", { month: "short" }),
    };
  },

  monthToDateLine(m) {
    if (!m) return "";
    const span =
      m.through === 1
        ? "the 1st"
        : `the 1st to the ${m.through}${["th", "st", "nd", "rd"][(m.through % 100 >= 11 && m.through % 100 <= 13) || m.through % 10 > 3 ? 0 : m.through % 10]}`;
    const vs =
      Math.abs(m.diff) < 2 ? "about the same as" : `${Math.abs(m.diff)} ${m.diff > 0 ? "above" : "below"}`;
    return `${m.month} ${span}: ${m.now} average (${m.n} graded days), ${vs} ${m.prevMonth}'s same days (${m.then}, ${m.prevN} days)`;
  },

  // ---- Category trends (Progress → Grades) ----

  // Each grade category's weekly score over `weeks` Monday weeks ending with today's, against the user's
  // own median week. A week's value is the mean category score (0-100) of its final graded days
  // that carry the category; a past week needs 2 such days, the current week 1 (marked partial).
  // The baseline is the median of the past weeks that have a value, once there are 3; `latest` is
  // the current week if it has a value, else last week. Category scores mean the same under both
  // grade formulas (only the weights and deep work's presence differ), so older
  // weeks count; deep work simply has no value before it was graded.
  categoryTrends(days, today, weeks = 8) {
    const byDay = new Map();
    for (const d of days || []) if (lsFinal(d)) byDay.set(d.day, d);
    const first = lsAdd(this.weekStart(today), -7 * (weeks - 1));
    const starts = Array.from({ length: weeks }, (_, i) => lsAdd(first, 7 * i));
    const r0 = (x) => Math.round(x);
    const rows = LS_CATS.map((c) => {
      const ws = starts.map((start, i) => {
        const current = i === weeks - 1;
        const scores = [];
        for (let k = 0; k < 7; k++) {
          const iso = lsAdd(start, k);
          if (iso > today) break;
          const cat = (byDay.get(iso)?.categories || []).find((x) => x.key === c.key);
          const sc = lsNum(cat?.score);
          if (sc != null) scores.push(sc);
        }
        const enough = scores.length >= (current ? 1 : 2);
        return { start, current, n: scores.length, value: enough ? r0(lsMean(scores)) : null };
      });
      const past = ws.filter((w) => !w.current && w.value != null);
      const median = past.length >= 3 ? r0(this.median(past.map((w) => w.value))) : null;
      const cur = ws[weeks - 1];
      const latest = cur.value != null ? cur : ws[weeks - 2]?.value != null ? ws[weeks - 2] : null;
      const row = { key: c.key, label: c.label, weeks: ws, median, medianWeeks: past.length, latest };
      if (median == null)
        row.thin = past.length ? `usual after 3 weeks (${past.length} so far)` : "Not graded in these weeks";
      else if (latest) row.diff = latest.value - median;
      return row;
    });
    return { start: first, rows, any: rows.some((r) => r.weeks.some((w) => w.value != null)) };
  },

  // One plain line for a trend row: "84 this week (3 days so far) · usual 78 · 6 above", or "No
  // scores this week or last · usual 78".
  categoryLine(row) {
    const l = row.latest;
    // No value this week or last, even with a usual (two weeks without a graded wake time): say so
    // plainly.
    if (!l) return row.thin || `No scores this week or last · usual ${row.median}`;
    const when = l.current ? `this week (${l.n} day${l.n === 1 ? "" : "s"} so far)` : "last week";
    if (row.median == null) return `${l.value} ${when} · ${row.thin}`;
    const d = row.diff;
    const vs = Math.abs(d) < 3 ? "about usual" : `${Math.abs(d)} ${d > 0 ? "above" : "below"}`;
    return `${l.value} ${when} · usual ${row.median} · ${vs}`;
  },

  // ---- Deep work trends (deep_work_range answer) ----

  // The Monday of a habit day's week.
  weekStart(iso) {
    const d = lsDate(iso);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return lsIso(d);
  },

  // "1 h 40 min", "45 min", "3 h"; short: "1h 40m", "45m", "3h" (the stickers).
  hm(min, short = false) {
    const m = Math.round(Number(min) || 0);
    const h = Math.floor(m / 60);
    const r = m % 60;
    if (short) return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`;
    return h ? (r ? `${h} h ${r} min` : `${h} h`) : `${r} min`;
  },

  // The middle value (the mean of the two middle ones for an even count); null for none.
  median(xs) {
    const v = (xs || [])
      .filter((x) => x != null && Number.isFinite(Number(x)))
      .map(Number)
      .sort((a, b) => a - b);
    if (!v.length) return null;
    const mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  },

  // Everything the Deep work trends page draws, from one deep_work_range answer. Weeks run Monday
  // to Sunday; the current week counts only its days so far (its target too), and is marked.
  // Per week: counted minutes (what the grade counts) against the sum of the days' targets, days
  // on target of days so far, sessions; quality from reflected sessions only, weighted by their
  // minutes: focus and productivity (1-5) and the intention credit (the grade's, from the API's
  // intention_credit). `usual`: the median of the full weeks before the current one (null under 2). Start
  // hours in 2-hour bins of the sessions that count (15 minutes or more, stopped). Records over
  // the whole span. Thin: fewer than 3 counted sessions in the span.
  deepTrends(range) {
    const today = range?.current_day || range?.end || "";
    const days = (range?.days || []).filter((d) => d.day <= today);
    const minLen = Number(range?.minimum_session_minutes) || 15;
    const sessions = (range?.sessions || []).filter(
      (x) => !x.running && !x.needs_end_time && Number(x.minutes) >= minLen,
    );
    const weeks = new Map();
    const wk = (iso) => {
      const k = this.weekStart(iso);
      if (!weeks.has(k))
        weeks.set(k, {
          start: k,
          counted: 0,
          raw: 0,
          target: 0,
          days: 0,
          onTarget: 0,
          sessions: 0,
          qMin: 0,
          focus: 0,
          prod: 0,
          met: 0,
          reflected: 0,
          current: k === this.weekStart(today),
        });
      return weeks.get(k);
    };
    for (const d of days) {
      const w = wk(d.day);
      w.counted += Number(d.counted_minutes) || 0;
      w.raw += Number(d.minutes) || 0;
      w.target += Number(d.target_minutes) || 0;
      w.days += 1;
      if (Number(d.target_minutes) > 0 && Number(d.counted_minutes) >= Number(d.target_minutes))
        w.onTarget += 1;
    }
    // The Habit API's own intention credit for each session (the grade's: yes 1, partly
    // 0.7, no 0.3, a checklist 0.3 + 0.7 x the share ticked). An older API without it: the
    // trends page's earlier rule (yes 1, partly 0.5, no 0), and `metRule` says which was used.
    const MET = { yes: 1, partly: 0.5, no: 0 };
    let oldRule = false;
    const credit = (x) => {
      const c = x.intention_credit;
      if (c != null && Number.isFinite(Number(c))) return Math.min(1, Math.max(0, Number(c)));
      oldRule = true;
      return MET[x.intention_met] ?? 0;
    };
    for (const x of sessions) {
      const w = wk(x.local_date);
      w.sessions += 1;
      if (x.reflected && x.focus_rating != null && x.productivity_rating != null) {
        const m = Number(x.minutes);
        w.qMin += m;
        w.focus += m * x.focus_rating;
        w.prod += m * x.productivity_rating;
        w.met += m * credit(x);
        w.reflected += 1;
      }
    }
    const list = [...weeks.values()]
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((w) => ({
        start: w.start,
        current: w.current,
        days: w.days,
        counted: Math.round(w.counted),
        waiting: Math.max(0, Math.round(w.raw - w.counted)),
        target: Math.round(w.target),
        onTarget: w.onTarget,
        sessions: w.sessions,
        reflected: w.reflected,
        qMin: w.qMin,
        focus: w.qMin ? Math.round((w.focus / w.qMin) * 10) / 10 : null,
        prod: w.qMin ? Math.round((w.prod / w.qMin) * 10) / 10 : null,
        met: w.qMin ? Math.round((w.met / w.qMin) * 100) : null,
      }));
    const past = list.filter((w) => !w.current && w.days === 7);
    const usual = past.length >= 2 ? Math.round(this.median(past.map((w) => w.counted))) : null;
    const bins = Array.from({ length: 12 }, (_, i) => ({ from: i * 2, n: 0, minutes: 0 }));
    for (const x of sessions) {
      const h = new Date(x.started_at).getHours();
      bins[Math.floor(h / 2)].n += 1;
      bins[Math.floor(h / 2)].minutes += Number(x.minutes);
    }
    const peak = bins.reduce((a, b) => (b.n > a.n ? b : a), bins[0]);
    const longest = sessions.reduce((a, b) => (!a || Number(b.minutes) > Number(a.minutes) ? b : a), null);
    const best = list.reduce((a, b) => (!a || b.counted > a.counted ? b : a), null);
    const totalCounted = Math.round(days.reduce((t, d) => t + (Number(d.counted_minutes) || 0), 0));
    const out = {
      start: range?.start || null,
      end: today,
      weeks: list,
      current: list.find((w) => w.current) || null,
      usual,
      usualWeeks: past.length,
      bins,
      peak: peak && peak.n ? peak : null,
      medianSession: this.median(sessions.map((x) => Number(x.minutes))),
      sessions: sessions.length,
      reflectedShare: sessions.length
        ? Math.round((sessions.filter((x) => x.reflected).length / sessions.length) * 100)
        : null,
      totalCounted,
      daysWorked: days.filter((d) => Number(d.minutes) > 0).length,
      daysTotal: days.length,
      metRule: oldRule ? "old" : "grade",
      longest: longest
        ? { minutes: Number(longest.minutes), day: longest.local_date, intention: longest.intention || null }
        : null,
      best:
        best && best.counted > 0 ? { start: best.start, counted: best.counted, current: best.current } : null,
    };
    if (sessions.length < 3)
      out.thin = `Trends need 3 sessions of ${minLen} minutes or more in these weeks; ${sessions.length === 0 ? "there are none yet" : `there ${sessions.length === 1 ? "is 1" : `are ${sessions.length}`} so far`}.`;
    return out;
  },

  // Quality over the last 4 full or partial weeks against the 4 before, minute-weighted means of
  // the weeks' own means (each week by its reflected minutes, `qMin`; weeks without a reflection
  // are left out). `n`: reflections on each side. Null when either side is empty.
  deepQualityChange(t) {
    const ws = (t?.weeks || []).filter((w) => w.focus != null);
    const all = t?.weeks || [];
    const recent = all.slice(-4).filter((w) => w.focus != null);
    const before = all.slice(-8, -4).filter((w) => w.focus != null);
    if (!ws.length || !recent.length || !before.length) return null;
    const avg = (xs, k) =>
      Math.round((xs.reduce((s, w) => s + w[k] * w.qMin, 0) / xs.reduce((s, w) => s + w.qMin, 0)) * 10) / 10;
    return {
      focus: avg(recent, "focus"),
      focusBefore: avg(before, "focus"),
      prod: avg(recent, "prod"),
      prodBefore: avg(before, "prod"),
      n: recent.reduce((s, w) => s + w.reflected, 0),
      nBefore: before.reduce((s, w) => s + w.reflected, 0),
    };
  },

  // ---- Getting up (Progress → Week) ----

  // The Week page's wake numbers from weekly_review's `wake`. Only measured mornings (the grade's
  // rule: a live press, or a hand entry within two hours of the alarm) give a wake time; the rest
  // say "logged later" or "not recorded". On time uses the grade's grace (10 min), labelled.
  wakeWeek(wake, today = null) {
    const days = Array.isArray(wake?.days) ? wake.days : [];
    const grace = Number.isFinite(Number(wake?.on_time_grace_minutes))
      ? Number(wake.on_time_grace_minutes)
      : 10;
    // An older backend has no `measured`: fall back to the same rule on the client.
    const live = new Set(["button", "home_assistant", "automation"]);
    const isMeasured = (x) =>
      x.measured != null
        ? Boolean(x.measured)
        : x.got_up_at != null &&
          x.minutes_after_planned != null &&
          (live.has(x.got_up_source) || x.minutes_after_planned <= 120);
    const rows = days.map((x) => {
      const after = x.minutes_after_planned;
      if (x.got_up_at == null || after == null)
        return {
          day: x.wake_date,
          planned: x.planned_time,
          kind: "none",
          label: !x.planned_time ? "no alarm" : x.wake_date === today ? "not yet" : "not recorded",
        };
      if (!isMeasured(x))
        return {
          day: x.wake_date,
          planned: x.planned_time,
          kind: "later",
          label: "logged later",
          at: x.got_up_at,
        };
      const label =
        after < -grace
          ? `${-after} min early`
          : after <= grace
            ? "on time"
            : after >= 60
              ? `${Math.floor(after / 60)} h ${after % 60} min late`
              : `${after} min late`;
      return {
        day: x.wake_date,
        planned: x.planned_time,
        kind: after <= grace ? "on" : "late",
        label,
        at: x.got_up_at,
        after,
      };
    });
    const measured =
      wake?.measured_mornings != null
        ? Number(wake.measured_mornings)
        : rows.filter((r) => r.kind === "on" || r.kind === "late").length;
    const planned =
      wake?.planned_mornings != null
        ? Number(wake.planned_mornings)
        : days.filter((x) => x.planned_time).length;
    // Never an average from an older backend that averaged every check-off.
    const average = measured > 0 && wake?.measured_mornings != null ? wake.average_got_up || null : null;
    return {
      rows,
      measured,
      planned,
      average,
      grace,
      coverage: planned
        ? `${measured} of ${planned} morning${planned === 1 ? "" : "s"} measured`
        : "no alarm mornings yet",
    };
  },
};
