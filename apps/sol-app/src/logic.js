import {
  TOGGLE_DOMAINS,
  DONE_STATUSES,
  CLOSED_STATUSES,
  DARK_AFTER_SUNSET_MIN,
  TRAVEL_HIDDEN,
} from "./constants.js";

// Exported for tests: pure helpers that turn Sol data into what the screens show.
export const solAppLogic = {
  habitCounts(today = []) {
    today = today || [];
    const scheduled = today.filter((h) => h.occurrence && h.occurrence.status !== "canceled");
    const done = scheduled.filter((h) => DONE_STATUSES.has(h.occurrence.status)).length;
    return { done, total: scheduled.length };
  },
  openHabits(today = []) {
    today = today || [];
    return today
      .filter((h) => h.occurrence && !CLOSED_STATUSES.has(h.occurrence.status))
      .sort((a, b) =>
        String(a.habit.preferred_time || "99").localeCompare(String(b.habit.preferred_time || "99")),
      );
  },
  routineCounts(routines = []) {
    routines = routines || [];
    return routines.reduce(
      (acc, r) => ({ done: acc.done + (r.completed_steps || 0), total: acc.total + (r.total_steps || 0) }),
      { done: 0, total: 0 },
    );
  },
  // Whether the day is finished for the celebration (panel/today.js _celebrateDay): every
  // scheduled habit done and every step of the day's routines ticked. `habits` is habitCounts,
  // `routine` routineCounts. A day with no habits is never "all done".
  dayAllDone(habits, routine) {
    return Boolean(
      habits?.total > 0 && habits.done >= habits.total && (!routine?.total || routine.done >= routine.total),
    );
  },
  activeRoutine(routines = []) {
    routines = routines || [];
    return (
      routines.find((r) => r.status === "in_progress") || routines.find((r) => r.status === "pending") || null
    );
  },
  dueTasks(tasks) {
    if (!tasks || !tasks.groups) return [];
    const focusIds = new Set((tasks.focus || []).map((f) => f.task_id));
    const seen = new Set();
    const out = [];
    for (const t of [...(tasks.groups.overdue || []), ...(tasks.groups.today || [])]) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      out.push({ ...t, focused: t.focused || focusIds.has(t.id) });
    }
    return out.sort((a, b) => Number(b.focused) - Number(a.focused));
  },
  formatClock(value) {
    if (!value) return "";
    const [h, m] = String(value).split(":").map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return "";
    const suffix = h >= 12 ? "PM" : "AM";
    const hour = h % 12 === 0 ? 12 : h % 12;
    return `${hour}:${String(m).padStart(2, "0")} ${suffix}`;
  },
  relativeDay(isoDate, todayIso) {
    if (!isoDate) return "";
    if (isoDate === todayIso) return "Today";
    const a = new Date(`${isoDate}T12:00:00`);
    const b = new Date(`${todayIso}T12:00:00`);
    const diff = Math.round((a - b) / 86_400_000);
    if (diff === 1) return "Tomorrow";
    if (diff === -1) return "Yesterday";
    return a.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  },
  greeting(date = new Date()) {
    const h = date.getHours();
    if (h < 4) return "Good night";
    if (h < 12) return "Good morning";
    if (h < 17) return "Good afternoon";
    return "Good evening";
  },
  // The mascot's speech bubble on Today: one short, friendly line from what the screen already
  // shows (the Do next entry from todayHero, a rest day, the day done, or nothing loaded yet).
  mascotLine({
    loaded = true,
    error = false,
    rest = false,
    hero = null,
    habitsTotal = 0,
    now = new Date(),
  } = {}) {
    if (!loaded) return error ? "Hang on, I'll keep trying." : "Getting your day ready.";
    if (rest) return "Rest day. Take it easy!";
    if (!hero) return habitsTotal ? "All done. Nice work!" : "A clear day. Enjoy it!";
    const cut = (s) => {
      const t = String(s || "").trim();
      return t.length > 18 ? `${t.slice(0, 17).trimEnd()}…` : t;
    };
    const item = hero.item || {};
    if (hero.type === "habit") {
      const h = item.habit || {};
      const late = item.occurrence?.status === "missed" || solAppLogic.habitTiming(h, now) === "overdue";
      if (late) return `${cut(h.name)} is waiting!`;
      const amount =
        h.target_value && h.habit_type !== "boolean"
          ? `${Number(h.target_value)} ${h.target_unit || ""}`.trim()
          : "";
      return amount ? `${cut(h.name)} is up. ${amount}!` : `${cut(h.name)} is up!`;
    }
    if (hero.type === "task") {
      const late = Boolean(item.due_date && item.due_date < solAppLogic.localIso(now));
      return late ? `${cut(item.title)} is overdue!` : `${cut(item.title)} is next!`;
    }
    if (hero.type === "routine")
      return item.status === "in_progress" ? `Keep going: ${cut(item.name)}!` : `Time for ${cut(item.name)}!`;
    if (hero.type === "event") {
      const s = solAppLogic.eventStart(item);
      const name = cut(item.summary || "Your event");
      if (!s || s.getTime() <= now.getTime()) return `${name} is on now.`;
      return `${name} at ${s.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(":00 ", " ")}.`;
    }
    return hero.rank === 0 ? `${cut(item.title)} is late!` : `${cut(item.title)} is due soon.`;
  },
  // A message as a sentence, so another can follow it: "Connection lost" gets its full stop.
  // How long a failed load with nothing on screen waits before trying again by itself, for
  // the n-th automatic retry (0-based): 5 s, 15 s, 30 s, then none (the 60 s refresh remains).
  noDataRetryDelay(n) {
    return [5_000, 15_000, 30_000][n] ?? null;
  },
  // A readable name for an entity: its friendly name, else the object id spelled out
  // ("light.hallway_light_1" -> "Hallway light 1"). Unavailable entities often have no name.
  entityName(id, friendly) {
    const f = String(friendly ?? "").trim();
    if (f) return f;
    const raw = String(id ?? "");
    const obj = (raw.includes(".") ? raw.slice(raw.indexOf(".") + 1) : raw).replace(/_+/g, " ").trim();
    return obj ? obj.charAt(0).toUpperCase() + obj.slice(1) : raw;
  },
  sentence(text) {
    const t = String(text ?? "").trim();
    return !t || /[.!?…]$/.test(t) ? t : `${t}.`;
  },
  gradeTone(letter) {
    return { A: "good", B: "good", C: "warn", D: "bad", F: "bad" }[String(letter || "").charAt(0)] || "muted";
  },
  // Where an open habit sits against the clock: "overdue" more than 30 minutes past its time,
  // "now" within 30 minutes either side, "later" otherwise (including untimed habits).
  habitTiming(habit, now = new Date()) {
    const value = habit?.preferred_time;
    if (!value) return "later";
    const [h, m] = String(value).split(":").map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return "later";
    // Before the 4 AM rollover it's still the previous habit day, so 1 AM is "25:00".
    const nowMin = now.getHours() * 60 + now.getMinutes() + (now.getHours() < 4 ? 24 * 60 : 0);
    const diff = nowMin - (h * 60 + m + (h < 4 ? 24 * 60 : 0));
    if (diff > 30) return "overdue";
    if (diff >= -30) return "now";
    return "later";
  },
  // The attention count is chronic (unavailable devices, pending updates), so it lives on the
  // bell in the top bar. Only a critical problem (backup overdue, Home Assistant unhealthy) gets
  // a banner. `seen` is kept for callers that still pass it; it no longer raises a banner.
  attentionLevel(count, seen, critical) {
    if (critical) return "banner";
    return count ? "dot" : "none";
  },
  // How long a device has been in its state, coarse on purpose so tiles redraw at most hourly
  // (VoiceOver keeps its place): "3 h", "2 days". Under an hour says nothing.
  since(lastChanged, now = new Date()) {
    const t = Date.parse(lastChanged || "");
    if (!Number.isFinite(t)) return "";
    const mins = Math.floor((now.getTime() - t) / 60_000);
    if (mins < 60) return "";
    const hours = Math.floor(mins / 60);
    if (hours < 48) return `${hours} h`;
    return `${Math.floor(hours / 24)} days`;
  },
  // Today's score against the average of earlier same weekdays (Apple Fitness Trends): no red
  // misses, just "above/below your usual Friday". Needs two earlier days to say anything.
  // `days` may span several months (the panel adds last month, so the
  // second Tuesday of a month has a usual too); only the last 8 weeks count, only days graded by
  // the same formula as today, and days without a final score are left out.
  usualWeekday(days = [], todayIso) {
    const weekday = (iso) => new Date(`${iso}T12:00:00`).getDay();
    const today = days.find((d) => d.day === todayIso);
    if (!today || today.score == null) return null;
    const from = solAppLogic.addDays(todayIso, -56);
    const seen = new Set();
    const same = days.filter((d) => {
      if (seen.has(d.day) || !(d.day < todayIso && d.day >= from) || d.score == null || d.final === false)
        return false;
      if (today.formula && d.formula && d.formula !== today.formula) return false;
      seen.add(d.day);
      return weekday(d.day) === weekday(todayIso);
    });
    if (same.length < 2) return null;
    const usual = same.reduce((sum, d) => sum + Number(d.score), 0) / same.length;
    const name = new Date(`${todayIso}T12:00:00`).toLocaleDateString("en-US", { weekday: "long" });
    return {
      score: Math.round(today.score),
      usual: Math.round(usual),
      diff: Math.round(today.score - usual),
      weekday: name,
      samples: same.length,
    };
  },
  // One spoken sentence block for the morning (Google Home's "Good morning"), from plain facts.
  morningBriefing({
    now = new Date(),
    outside = null,
    habits = 0,
    event = null,
    focus = [],
    firstStep = null,
  } = {}) {
    const parts = [
      `Good morning. It's ${now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.`,
    ];
    if (outside) parts.push(`Outside it's ${outside}.`);
    if (habits) parts.push(`You have ${habits} habit${habits === 1 ? "" : "s"} today.`);
    if (event) parts.push(`First on your calendar: ${event}.`);
    if (focus.length) parts.push(`Focus: ${focus.slice(0, 3).join(", ")}.`);
    if (firstStep) parts.push(`First step: ${firstStep}.`);
    return parts.join(" ");
  },
  // Temperature trend from a history list ([{state, last_changed}], oldest first) over the last
  // `hours`: "up", "down" or "" when it moved less than `min` degrees.
  trend(history = [], now = new Date(), hours = 3, min = 1) {
    const since = now.getTime() - hours * 3600_000;
    const pts = history
      .map((h) => ({ t: Date.parse(h.last_changed || h.lu * 1000 || ""), v: Number(h.state ?? h.s) }))
      .filter((p) => Number.isFinite(p.v) && Number.isFinite(p.t));
    if (pts.length < 2) return "";
    // The value in force at the window's start is the last one before it (or the first after).
    const before = pts.filter((p) => p.t <= since).pop() || pts[0];
    const last = pts[pts.length - 1];
    const d = last.v - before.v;
    return Math.abs(d) < min ? "" : d > 0 ? "up" : "down";
  },
  // Door openings in a history list: each change to "on".
  openings(history = []) {
    let n = 0;
    let prev = null;
    let last = null;
    for (const h of history) {
      const s = h.state ?? h.s;
      // A dropout ("on, unavailable, on") is not a new opening; skip unknown states entirely.
      if (s === "unavailable" || s === "unknown") continue;
      if (s === "on" && prev !== "on" && prev !== null) {
        n += 1;
        last = h.last_changed || null;
      }
      prev = s;
    }
    return { count: n, last };
  },
  // A month of grades in a few facts (Gyroscope's monthly report): letters, average, and the
  // best and weakest weekday once each has two graded days.
  monthReport(days = [], locale = undefined) {
    // Final days only, like the server's own graded count and average (today is still moving).
    const graded = days.filter((d) => d.final && d.score != null && d.letter);
    if (!graded.length) return null;
    const letters = {};
    for (const d of graded) letters[d.letter[0]] = (letters[d.letter[0]] || 0) + 1;
    const byDay = {};
    for (const d of graded) {
      const wd = new Date(`${d.day}T12:00:00`).toLocaleDateString(locale, { weekday: "long" });
      (byDay[wd] = byDay[wd] || []).push(Number(d.score));
    }
    const avgs = Object.entries(byDay)
      .filter(([, v]) => v.length >= 2)
      .map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length]);
    avgs.sort((a, b) => b[1] - a[1]);
    const best = graded.reduce((a, b) => (Number(b.score) > Number(a.score) ? b : a));
    // Weekdays within 3 points of each other are "about the same", not best and worst.
    const spread = avgs.length >= 2 && avgs[0][1] - avgs[avgs.length - 1][1] >= 3;
    return {
      graded: graded.length,
      average: Math.round(graded.reduce((a, d) => a + Number(d.score), 0) / graded.length),
      letters,
      evenWeekdays: avgs.length >= 2 && !spread,
      bestWeekday: spread ? { day: avgs[0][0], score: Math.round(avgs[0][1]) } : null,
      weakWeekday: spread
        ? { day: avgs[avgs.length - 1][0], score: Math.round(avgs[avgs.length - 1][1]) }
        : null,
      bestDay: { day: best.day, score: Math.round(best.score), letter: best.letter },
    };
  },
  // Last night in a few facts (Oura's sleep summary, Google Home's recap), from history lists.
  // Temperature and door use [from, to]; lights use [from, lightsTo]. Home Assistant stamps each
  // list's starting state at `from`, so that row is the state in force, not a change.
  nightReport({ temp = [], door = [], lights = {}, from, to, lightsTo = to }) {
    const a = from.getTime();
    const at = (h) => Date.parse(h.last_changed || "");
    const upTo = (list, b) => list.filter((h) => Number.isFinite(at(h)) && at(h) <= b);
    const startOf = (list) => upTo(list, a).pop();
    const after = (list, b) => list.filter((h) => at(h) > a && at(h) <= b);
    const out = {};
    const b = to.getTime();
    const tlist = [startOf(temp), ...after(temp, b)]
      .filter(Boolean)
      .map((h) => Number(h.state))
      .filter(Number.isFinite);
    if (tlist.length) {
      const r1 = (v) => Math.round(v * 10) / 10;
      out.temp = { min: r1(Math.min(...tlist)), max: r1(Math.max(...tlist)) };
    }
    if (door.length)
      out.doorOpenings = solAppLogic.openings([startOf(door) || { state: "off" }, ...after(door, b)]).count;
    // "Lights off" only when every light ended the night off: the time the last one went off.
    const lb = lightsTo.getTime();
    let lastOff = null;
    let leftOn = false;
    let any = false;
    for (const list of Object.values(lights)) {
      if (!list || !list.length) continue;
      any = true;
      const seq = [startOf(list), ...after(list, lb)]
        .filter(Boolean)
        .filter((h) => h.state === "on" || h.state === "off");
      if (!seq.length) continue;
      if (seq[seq.length - 1].state === "on") leftOn = true;
      for (let i = 1; i < seq.length; i += 1) {
        if (
          seq[i].state === "off" &&
          seq[i - 1].state === "on" &&
          (!lastOff || seq[i].last_changed > lastOff)
        )
          lastOff = seq[i].last_changed;
      }
    }
    if (any && leftOn) out.lightLeftOn = true;
    else if (lastOff) out.lightsOff = lastOff;
    return Object.keys(out).length ? out : null;
  },
  // The week's weakest habit worth a second look (Sunday reset): lowest consistency with at least
  // 3 chances, under 60%.
  weakestHabit(habits = []) {
    const pool = habits.filter((h) => (h.eligible || 0) >= 3 && (h.consistency_rate ?? 1) < 0.6);
    pool.sort((a, b) => a.consistency_rate - b.consistency_rate);
    return pool[0] || null;
  },
  // Bedtime for `hours` of sleep before a "HH:MM" wake time, as "HH:MM" (24-hour).
  bedtime(wakeTime, hours = 8) {
    const [h, m] = String(wakeTime || "")
      .split(":")
      .map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m) || !(hours > 0)) return null;
    const mins = (((h * 60 + m - Math.round(hours * 60)) % 1440) + 1440) % 1440;
    return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
  },
  // Scenes tagged for this part of the day come first; the rest keep their order.
  orderScenes(list = [], now = new Date()) {
    const h = now.getHours();
    const part = h >= 4 && h < 11 ? "morning" : h >= 19 || h < 4 ? "evening" : null;
    if (!part) return list;
    return [...list.filter((q) => q.when === part), ...list.filter((q) => q.when !== part)];
  },
  // Current and best streaks from a habit's occurrences. Done or minimum extends a streak,
  // skipped and canceled neither extend nor break it, missed breaks it, and today's still-open
  // occurrence is ignored so the morning doesn't show a broken streak.
  streaks(occurrences = [], today) {
    const done = (s) => s === "completed" || s === "minimum_completed";
    const neutral = (s) => s === "skipped" || s === "canceled";
    const rows = occurrences
      .filter((o) => o.local_date && o.local_date <= today)
      .filter(
        (o) => !(o.local_date === today && !done(o.status) && !neutral(o.status) && o.status !== "missed"),
      )
      .sort((a, b) => (a.local_date < b.local_date ? -1 : a.local_date > b.local_date ? 1 : 0));
    let best = 0;
    let run = 0;
    for (const o of rows) {
      if (done(o.status)) best = Math.max(best, ++run);
      else if (!neutral(o.status)) run = 0;
    }
    let current = 0;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const s = rows[i].status;
      if (done(s)) current += 1;
      else if (neutral(s)) continue;
      else break;
    }
    // "Never miss twice": the last counted day was missed but the one before was done.
    const counted = rows.filter((o) => !neutral(o.status));
    const last = counted[counted.length - 1];
    const prev = counted[counted.length - 2];
    const missedOnce = Boolean(last && last.status === "missed" && prev && done(prev.status));
    return { current, best, missedOnce };
  },
  // Calendar events from Home Assistant's calendar API: start/end are {dateTime} or {date}.
  isAllDay(e) {
    return Boolean(e?.start?.date && !e?.start?.dateTime);
  },
  eventStart(e) {
    const v = e?.start?.dateTime || (e?.start?.date ? `${e.start.date}T00:00:00` : null);
    const d = v ? new Date(v) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  },
  eventEnd(e) {
    const v = e?.end?.dateTime || (e?.end?.date ? `${e.end.date}T00:00:00` : null);
    const d = v ? new Date(v) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  },
  sortEvents(list = []) {
    list = list || [];
    return [...list].sort((a, b) => {
      const d = (solAppLogic.eventStart(a)?.getTime() || 0) - (solAppLogic.eventStart(b)?.getTime() || 0);
      return d || Number(solAppLogic.isAllDay(b)) - Number(solAppLogic.isAllDay(a));
    });
  },
  // A stable color per calendar so events from the same calendar match.
  calendarColor(id = "") {
    const colors = ["#4285f4", "#34a853", "#fbbc05", "#ea4335", "#a142f4", "#24c1e0", "#f06292"];
    let h = 0;
    for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return colors[h % colors.length];
  },
  // Turns the new-event form into calendar.create_event data, or an error for the person.
  // All-day events end the next day because the end date is exclusive.
  eventPayload({ title, date, allDay, start, end, location, notes }) {
    if (!title) return { error: "Give the event a title." };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return { error: "Pick a date." };
    const extra = { ...(location ? { location } : {}), ...(notes ? { description: notes } : {}) };
    if (allDay)
      return { data: { summary: title, start_date: date, end_date: solAppLogic.addDays(date, 1), ...extra } };
    if (!/^\d{2}:\d{2}$/.test(start || "") || !/^\d{2}:\d{2}$/.test(end || ""))
      return { error: "Pick a start and end time." };
    if (end === start) return { error: "Give the event an end time after it starts." };
    // An end earlier than the start means the event runs past midnight.
    const endDate = end < start ? solAppLogic.addDays(date, 1) : date;
    return {
      data: {
        summary: title,
        start_date_time: `${date} ${start}:00`,
        end_date_time: `${endDate} ${end}:00`,
        ...extra,
      },
    };
  },
  // Morning / Afternoon / Evening / Anytime from a habit's preferred time (Habitify-style).
  dayPart(preferredTime) {
    if (!preferredTime) return "Anytime";
    const h = Number(String(preferredTime).slice(0, 2));
    if (!Number.isFinite(h)) return "Anytime";
    if (h < 12) return "Morning";
    if (h < 17) return "Afternoon";
    return "Evening";
  },
  // One part of the day on Plan → Habits, in the order drawn: by preferred time; and in the
  // evening (`late`, 20:00 to the 4 AM rollover) the still-open ones first, so what is left
  // to log sits together at the top. `held` (a Set of occurrence ids) still counts as open, so a
  // row being checked off stays where it was tapped until its write is done. Returns a new array.
  planHabitOrder(items, { late = false, held = null } = {}) {
    const byTime = [...(items || [])].sort((a, b) =>
      String(a.habit?.preferred_time || "99").localeCompare(String(b.habit?.preferred_time || "99")),
    );
    if (!late) return byTime;
    const closed = (i) => CLOSED_STATUSES.has(i.occurrence?.status) && !held?.has(i.occurrence?.id);
    return [...byTime.filter((i) => !closed(i)), ...byTime.filter(closed)];
  },
  // Todoist-style quick add: finds a due date written in the task text ("call mom tomorrow",
  // "pay rent fri", "in 3 days", "next week") and returns it with the text minus those words.
  // Only whole words at the end or start count, so "Friday's report" stays untouched.
  parseQuickDate(text, todayIso) {
    const raw = String(text || "");
    const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    const short = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
    const base = new Date(`${todayIso}T12:00:00`);
    const weekday = (name) => {
      const n = name.toLowerCase();
      const idx = days.indexOf(n) >= 0 ? days.indexOf(n) : short[n];
      if (idx == null) return null;
      const diff = (idx - base.getDay() + 7) % 7 || 7;
      return solAppLogic.addDays(todayIso, diff);
    };
    const rules = [
      [/\b(?:due\s+)?(today|tonight)$/i, () => todayIso],
      [/\b(?:due\s+)?(tomorrow|tmrw|tmr)$/i, () => solAppLogic.addDays(todayIso, 1)],
      [/\bin\s+(\d{1,2})\s+days?$/i, (m) => solAppLogic.addDays(todayIso, Number(m[1]))],
      [/\bnext\s+week$/i, () => solAppLogic.addDays(todayIso, (8 - base.getDay()) % 7 || 7)],
      // Short forms that are also words ("sun", "sat", "wed", "mon") count only after on/due/by,
      // so "fix the sun" stays a title while "call mom fri" still gets a date.
      [
        /\b(?:on\s+|due\s+|by\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|tues?|thu(?:rs?)?|fri)$/i,
        (m) => weekday(m[1]),
      ],
      [/\b(?:on|due|by)\s+(sun|mon|wed|sat)$/i, (m) => weekday(m[1])],
    ];
    const trimmed = raw.trim();
    for (const [re, fn] of rules) {
      const m = trimmed.match(re);
      if (!m) continue;
      const due = fn(m);
      const rest = trimmed.slice(0, m.index).trim();
      if (due && rest) return { title: rest, due, matched: m[0] };
    }
    return { title: trimmed, due: null, matched: null };
  },
  // The Sol chat (the + sheet) shows Voice Inbox entries as a conversation. A typed message is an
  // entry whose content type is text/plain; everything else is a voice note.
  chatKind(entry) {
    return /^text\//i.test(String(entry?.content_type || "")) ? "text" : "voice";
  },
  // What Sol's side of the conversation shows: queued (the PC hasn't picked it up), thinking (the
  // PC has it), failed, or done (transcribed or waiting for review).
  chatState(entry) {
    const s = entry?.status;
    if (s === "queued") return "queued";
    if (s === "leased") return "thinking";
    if (s === "failed") return "failed";
    return "done";
  },
  // Same rule as the "needs you" counts on Today and Plan (meal items are checked in Progress).
  chatNeedsUser(entry) {
    return (
      entry?.status === "review_required" ||
      (entry?.proposals || []).some((p) => p.state === "needs_review" && p.kind !== "meal_item")
    );
  },
  chatPending(entries) {
    return (entries || []).some((e) => e && (e.status === "queued" || e.status === "leased"));
  },
  // The Sol day an entry belongs to: the server's habit_day (4 AM rollover in the home timezone);
  // a message typed here that hasn't come back yet carries `day`.
  chatDayOf(entry) {
    if (!entry) return null;
    if (entry.habit_day || entry.day) return entry.habit_day || entry.day;
    const at = Date.parse(entry.captured_at || "");
    return Number.isFinite(at) ? solAppLogic.habitDay(new Date(at)) : null;
  },
  // Still open: waiting for the PC, failed, or waiting for the user's decision.
  chatOpen(entry) {
    return ["queued", "leased", "failed"].includes(entry?.status) || solAppLogic.chatNeedsUser(entry);
  },
  // One Sol day of the chat. `shown`: that day's entries, oldest first. `carried`: open entries
  // from earlier days (only when the day shown is today), which today points to but never shows.
  chatDayThread(entries, day, currentDay) {
    const when = (e) => Date.parse(e.captured_at || e.created_at || "") || 0;
    const list = (entries || []).filter(Boolean);
    const shown = list.filter((e) => solAppLogic.chatDayOf(e) === day).sort((a, b) => when(a) - when(b));
    const carried =
      day && day === currentDay
        ? list
            .filter((e) => {
              const d = solAppLogic.chatDayOf(e);
              return d && d < currentDay && solAppLogic.chatOpen(e);
            })
            .sort((a, b) => when(a) - when(b))
        : [];
    return { shown, carried };
  },
  // The days list from whatever entries are loaded, newest first, in the Habit API's shape
  // ({ day, count, needs_review }). Used when the integration can't list days itself.
  chatDays(entries, currentDay) {
    const byDay = new Map();
    for (const e of entries || []) {
      const day = solAppLogic.chatDayOf(e);
      if (!day || (currentDay && day > currentDay)) continue;
      const row = byDay.get(day) || { day, count: 0, needs_review: 0 };
      row.count += 1;
      if (solAppLogic.chatNeedsUser(e)) row.needs_review += 1;
      byDay.set(day, row);
    }
    return [...byDay.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
  },
  // The neighbouring day with messages (dir -1 older, +1 newer); today is always reachable going
  // newer. Null at either end.
  chatAdjacentDay(days, day, currentDay, dir) {
    const all = [...new Set([currentDay, ...(days || []).map((d) => d.day || d)])]
      .filter((d) => d && d <= currentDay)
      .sort();
    if (dir < 0) return all.filter((d) => d < day).pop() || null;
    return all.find((d) => d > day) || null;
  },
  // Entries from several reads of the same data, by id; a later list wins.
  chatMerge(...lists) {
    const byId = new Map();
    for (const list of lists) for (const e of list || []) if (e?.id != null) byId.set(String(e.id), e);
    return [...byId.values()];
  },
  // How long the open chat waits before checking again on something the PC hasn't answered:
  // 5 s, then slower while nothing changes (15 s, 30 s, then every minute).
  chatPollDelay(unchanged) {
    return [5_000, 15_000, 30_000][unchanged] || 60_000;
  },
  // What changes a conversation on screen: status, transcript and each proposal's state.
  chatSignature(entries) {
    return (entries || [])
      .map(
        (e) =>
          `${e.id}:${e.status}:${(e.transcript || "").length}:${(e.proposals || []).map((p) => p.state || "").join(",")}`,
      )
      .sort()
      .join("|");
  },
  // Sol's one-line answer above its proposals.
  chatSummary(proposals) {
    const list = proposals || [];
    if (!list.length) return "Nothing to change. It's saved here.";
    const review = list.filter((p) => !p.state || p.state === "needs_review").length;
    const applied = list.filter((p) => p.state === "applied").length;
    if (review) return `${review === 1 ? "One thing needs" : `${review} things need`} your OK.`;
    if (applied) return "Done.";
    return "Here's what I made of it.";
  },
  // Before Sol's text channel is installed, a typed message becomes a task: one line, a date
  // written at the end ("call mom fri") becomes the due date, and the title fits Vikunja's 250.
  chatFallbackTask(text, todayIso) {
    const line = String(text || "")
      .replace(/\s+/g, " ")
      .trim();
    const parsed = solAppLogic.parseQuickDate(line, todayIso);
    const title = parsed.title.length > 250 ? `${parsed.title.slice(0, 249)}…` : parsed.title;
    return { title, due: parsed.due };
  },
  // Today's habit day, which rolls over at 4 AM like the Habit API's.
  habitDay(now = new Date()) {
    const base = solAppLogic.localIso(now);
    return now.getHours() < 4 ? solAppLogic.addDays(base, -1) : base;
  },
  // The Sol day an event is listed and labelled under: a timed event by the habit day of its start
  // (1 AM belongs to the evening before, as the rest of the app counts it), an all-day event by
  // its date. Paired with habitDay() as "today", so between midnight and 4 AM last evening's
  // events read "Today", not "Yesterday".
  eventHabitDay(e) {
    const s = solAppLogic.eventStart(e);
    if (!s) return null;
    return solAppLogic.isAllDay(e) ? solAppLogic.localIso(s) : solAppLogic.habitDay(s);
  },
  // The calendar list's read window: from the start of the habit day (so between midnight and
  // 4 AM last evening's events are still listed) to the end of the seventh calendar day.
  calendarWindow(now = new Date()) {
    const [y, m, d] = solAppLogic.habitDay(now).split("-").map(Number);
    const start = new Date(y, m - 1, d, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7, 0, 0, 0, 0);
    return { start, end };
  },
  // Whether an event touches a calendar day (all-day end dates are exclusive), so events
  // running across midnight or spanning several days show on every day they cover.
  eventOnDay(e, dayIso) {
    const s = solAppLogic.eventStart(e);
    if (!s) return false;
    const end = solAppLogic.eventEnd(e) || s;
    const dayStart = new Date(`${dayIso}T00:00:00`);
    const dayEnd = new Date(`${solAppLogic.addDays(dayIso, 1)}T00:00:00`);
    return s < dayEnd && (end > dayStart || (end.getTime() === s.getTime() && s >= dayStart));
  },
  // Starting values for a new event: the next whole hour, one hour long, computed once when the
  // form opens so later re-renders never reset what was typed.
  eventDefaults(now = new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    const startH = (now.getHours() + 1) % 24;
    const date =
      now.getHours() === 23 ? solAppLogic.addDays(solAppLogic.localIso(now), 1) : solAppLogic.localIso(now);
    return { date, start: `${pad(startH)}:00`, end: `${pad((startH + 1) % 24)}:00` };
  },
  // A stable key for one event, so an open event sheet survives calendar refreshes.
  eventKey(e) {
    return `${e?.calendar || ""}|${e?.uid || ""}|${e?.start?.dateTime || e?.start?.date || ""}|${e?.summary || ""}`;
  },
  // The morning a "Tomorrow" preview is about: the next calendar day, except between midnight
  // and 4 AM, when the morning ahead is today's date.
  tomorrowTarget(now = new Date()) {
    const base = solAppLogic.localIso(now);
    return now.getHours() < 4 ? base : solAppLogic.addDays(base, 1);
  },
  // The Tomorrow card shows from 5 PM, or earlier once the day is wrapped up.
  showTomorrow(now = new Date(), dayDone = false) {
    return dayDone || now.getHours() >= 17 || now.getHours() < 4;
  },
  // Today's Up next: one list of what to do, merged from the open routine, open habits, tasks
  // (focus, overdue, due today), today's remaining timed events and school work due today.
  // Order: a routine already under way first, then overdue, then what is due now (a routine not
  // started leads unless it has a time of day), then tasks without a time, then later timed items
  // by time, then habits with no time. Entries are { type, key, rank, at, item }; rank -1 routine
  // in progress (before noon), 0 overdue, 1 now, 1.5 routine in progress (after noon), 2 tasks,
  // 3 later, 4 anytime.
  upNext({ today = [], routine = null, tasks = null, events = [], school = null, now = new Date() } = {}) {
    const out = [];
    const nowMs = now.getTime();
    const habitDay = solAppLogic.habitDay(now);
    const calDay = solAppLogic.localIso(now);
    const timeOn = (iso, hhmm) => {
      const [h, m] = String(hhmm || "")
        .split(":")
        .map(Number);
      if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
      const d = new Date(
        `${h < 4 ? solAppLogic.addDays(iso, 1) : iso}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`,
      );
      return d.getTime();
    };
    if (routine && routine.status !== "completed") {
      // Routines carry no time of day today; one that does is ranked like a timed habit.
      const time = routine.preferred_time || null;
      const timing = time ? solAppLogic.habitTiming({ preferred_time: time }, now) : null;
      // One under way leads only in the morning (routineLeads); after noon a half-done morning
      // routine waits behind what is overdue or due now (1.5: before the tasks).
      const going = routine.status === "in_progress";
      const rank = going
        ? solAppLogic.routineLeads(now)
          ? -1
          : 1.5
        : timing === "overdue"
          ? 0
          : timing === "later"
            ? 3
            : 1;
      out.push({
        type: "routine",
        key: `routine:${routine.routine_id}`,
        rank,
        at: time && timing !== "now" ? timeOn(habitDay, time) : -1,
        item: routine,
      });
    }
    for (const h of solAppLogic.openHabits(today)) {
      const at = timeOn(habitDay, h.habit.preferred_time);
      const timing = solAppLogic.habitTiming(h.habit, now);
      const rank =
        h.occurrence.status === "missed" || timing === "overdue"
          ? 0
          : at == null
            ? 4
            : timing === "now"
              ? 1
              : 3;
      out.push({ type: "habit", key: `habit:${h.occurrence.id}`, rank, at, item: h });
    }
    const taskIds = new Set();
    if (!solAppLogic.tasksProblem(tasks)) {
      const list = solAppLogic.dueTasks(tasks);
      // Focus tasks belong in Up next whatever their date; find their full row in any group.
      const all = Object.values(tasks.groups).flat();
      for (const f of tasks.focus || []) {
        if (f.done || list.some((t) => t.id === f.task_id)) continue;
        const full = all.find((t) => t.id === f.task_id);
        list.push({
          ...(full || {
            id: f.task_id,
            title: f.title,
            project_title: f.project_title,
            due_date: solAppLogic.focusDueDate(f),
            priority: 0,
            repeats: false,
            done: false,
            url: f.url,
          }),
          focused: true,
        });
      }
      for (const t of list) {
        if (t.done) continue;
        taskIds.add(t.id);
        const overdue = Boolean(t.due_date && t.due_date < (tasks.today || calDay));
        out.push({ type: "task", key: `task:${t.id}`, rank: overdue ? 0 : 2, at: null, item: t });
      }
    }
    for (const e of events || []) {
      if (solAppLogic.isAllDay(e) || !solAppLogic.eventOnDay(e, calDay)) continue;
      const s = solAppLogic.eventStart(e);
      const end = solAppLogic.eventEnd(e) || s;
      if (!s || end.getTime() <= nowMs) continue;
      const soon = s.getTime() - nowMs <= 30 * 60_000;
      out.push({
        type: "event",
        key: `event:${solAppLogic.eventKey(e)}`,
        rank: soon ? 1 : 3,
        at: s.getTime(),
        item: e,
      });
    }
    if (school?.configured) {
      for (const a of school.upcoming || []) {
        const due = new Date(a.due_at);
        if (a.done || Number.isNaN(due.getTime()) || solAppLogic.localIso(due) !== calDay) continue;
        // An assignment that is also a task already in the list shows once, as the task.
        if (a.task_id != null && taskIds.has(a.task_id)) continue;
        const left = due.getTime() - nowMs;
        out.push({
          type: "school",
          key: `school:${a.task_id ?? a.title}`,
          rank: left < 0 ? 0 : left <= 60 * 60_000 ? 1 : 3,
          at: due.getTime(),
          item: a,
        });
      }
    }
    const pos = new Map(out.map((e, i) => [e, i]));
    const val = (e) => (e.at == null ? Infinity : e.at);
    return out.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (val(a) !== val(b)) return val(a) < val(b) ? -1 : 1;
      const fa = a.type === "task" ? Number(Boolean(a.item.focused)) : 0;
      const fb = b.type === "task" ? Number(Boolean(b.item.focused)) : 0;
      if (fa !== fb) return fb - fa;
      const pa = a.type === "task" ? Number(a.item.priority) || 0 : 0;
      const pb = b.type === "task" ? Number(b.item.priority) || 0 : 0;
      if (pa !== pb) return pb - pa;
      return pos.get(a) - pos.get(b);
    });
  },
  // Today's dashboard: the hero (the one thing that matters now) and the short list under it, from
  // upNext's entries (which may carry rows sliding away, `leaving`). The hero is the first live
  // habit or task; once none is left it is the day's wrap-up (null) instead. `todo` still counts
  // habits, tasks and routines, so the wrap-up can say a routine is open.
  // A row sliding away that stood before the hero, or was the hero last time (`prevHeroKey`),
  // belonged to the hero's place, so the list leaves it out. `then` is the next two after it.
  todayHero(entries = [], prevHeroKey = null) {
    entries = entries || [];
    const live = entries.filter((e) => !e.leaving);
    const isTodo = (e) => e.type === "habit" || e.type === "task" || e.type === "routine";
    const todo = live.filter(isTodo).length;
    // Only a habit or a task leads (they can be done on the spot): a routine, an event or school
    // work stays in the list under the hero, and the Routine tile carries the routine.
    const hero = live.find((e) => e.type === "habit" || e.type === "task") || null;
    const at = hero ? entries.indexOf(hero) : -1;
    const rest = entries.filter((e, i) => e !== hero && !(e.leaving && (i < at || e.key === prevHeroKey)));
    return { hero, rest, then: rest.filter((e) => !e.leaving).slice(0, 2), todo };
  },
  // Do next on Plan's Today card: the first live habit or task of Up next, or null. Routines,
  // events and school work never lead the card (the Today page's hero still shows them).
  cardNext(entries = []) {
    return (entries || []).find((e) => !e.leaving && (e.type === "habit" || e.type === "task")) || null;
  },
  // The Tasks tile: open tasks due today or earlier, how many of them are overdue, and the title
  // of the first (focused first). Null when the task list can't be trusted.
  taskGlance(tasks) {
    if (solAppLogic.tasksProblem(tasks)) return null;
    const due = solAppLogic.dueTasks(tasks).filter((t) => !t.done);
    const late = new Set((tasks.groups.overdue || []).filter((t) => !t.done).map((t) => t.id));
    const focus = (tasks.focus || []).find((f) => !f.done);
    return {
      due: due.length,
      overdue: due.filter((t) => late.has(t.id)).length,
      first: due[0]?.title || focus?.title || null,
    };
  },
  // The Food tile: calories and protein against their goals, or null when food isn't reachable.
  foodGlance(nutrition) {
    if (!nutrition || !nutrition.available) return null;
    const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const cal = n(nutrition.totals?.calories);
    const goal = n(nutrition.goals?.calories);
    const protein = nutrition.totals?.protein != null ? n(nutrition.totals.protein) : null;
    const proteinGoal = n(nutrition.goals?.protein);
    const part = (v, g) => (g > 0 ? Math.max(0, Math.min(1, v / g)) : 0);
    return {
      cal: Math.round(cal),
      goal: Math.round(goal),
      calPct: part(cal, goal),
      over: goal > 0 && cal > goal,
      protein: protein == null ? null : Math.round(protein),
      proteinGoal: Math.round(proteinGoal),
      proteinPct: protein == null ? null : part(protein, proteinGoal),
    };
  },
  // The Home tile: lights on among the rooms' lights, and the bedroom temperature (the climate
  // entry named like "Bedroom", else the first that reports a number). Null when neither is known.
  homeGlance(config = {}, states = {}) {
    const lights = (config.rooms || [])
      .flatMap((r) => r.entities || [])
      .map((e) => e.entity)
      .filter((id) => id && id.startsWith("light.") && states[id]);
    const reporting = lights.filter((id) => !["unavailable", "unknown"].includes(states[id].state));
    const lightsOn = reporting.filter((id) => states[id].state === "on").length;
    const climate = config.climate || [];
    const reads = (c) => c && Number.isFinite(parseFloat(states[c.temperature]?.state));
    const room = [climate.find((c) => /bed/i.test(c.name || "")), ...climate].find(reads) || null;
    const s = room && states[room.temperature];
    const temp = s
      ? {
          name: room.name || "",
          value: Math.round(parseFloat(s.state)),
          unit: s.attributes?.unit_of_measurement || "",
        }
      : null;
    if (!reporting.length && !temp) return null;
    return { lightsOn, lights: reporting.length, temp };
  },
  // The Calendar tile: what's next today (a timed event not yet over, else an all-day one), or the
  // next event on a later day. Events are sorted (sortEvents).
  nextEvent(events = [], now = new Date()) {
    const day = solAppLogic.localIso(now);
    const t = now.getTime();
    const list = (events || []).filter((e) => solAppLogic.eventStart(e));
    const left = list.filter(
      (e) =>
        solAppLogic.eventOnDay(e, day) &&
        (solAppLogic.isAllDay(e) || (solAppLogic.eventEnd(e) || solAppLogic.eventStart(e)).getTime() > t),
    );
    const timed = left.find((e) => !solAppLogic.isAllDay(e));
    if (timed) return { event: timed, today: true, now: solAppLogic.eventStart(timed).getTime() <= t };
    if (left.length) return { event: left[0], today: true, now: false };
    const later = list.find(
      (e) => solAppLogic.eventStart(e).getTime() > t && !solAppLogic.eventOnDay(e, day),
    );
    return later ? { event: later, today: false, now: false } : null;
  },
  // Canvas assignments not done and due within the next 7 days (late ones today included).
  schoolWeek(school, now = new Date()) {
    if (!school?.configured) return [];
    const end = now.getTime() + 7 * 864e5;
    const day = solAppLogic.localIso(now);
    return (school.upcoming || [])
      .filter((a) => {
        const due = new Date(a.due_at);
        return (
          !a.done &&
          !Number.isNaN(due.getTime()) &&
          due.getTime() <= end &&
          (due.getTime() >= now.getTime() || solAppLogic.localIso(due) === day)
        );
      })
      .sort((a, b) => new Date(a.due_at) - new Date(b.due_at));
  },
  // Bedtime for `hours` of sleep before a "HH:MM" wake time, measured against now: { clock, left }
  // where `left` is minutes until it (negative once passed). Null without a wake time or hours.
  bedtimeStatus(wakeTime, hours, now = new Date()) {
    const bed = solAppLogic.bedtime(wakeTime, hours);
    if (!bed) return null;
    const [h, m] = bed.split(":").map(Number);
    const nowMin = now.getHours() * 60 + now.getMinutes() + (now.getHours() < 4 ? 1440 : 0);
    // A bedtime before noon belongs to the night ahead (after midnight), not this morning.
    const bedMin = h * 60 + m + (h < 12 ? 1440 : 0);
    return { clock: solAppLogic.formatClock(bed), left: bedMin - nowMin };
  },
  // What the one "to review" line on Today says: foods to check and voice notes to review.
  reviewSummary(foods = 0, voice = 0) {
    const total = foods + voice;
    if (!total) return null;
    const parts = [];
    if (foods) parts.push(`${foods} food${foods === 1 ? "" : "s"}`);
    if (voice) parts.push(`${voice} voice note${voice === 1 ? "" : "s"}`);
    return {
      total,
      title: `${total} to review`,
      detail: parts.join(" · "),
      only: foods && voice ? null : foods ? "food" : "voice",
    };
  },
  // YYYY-MM-DD in the phone's own time zone (toISOString would use UTC).
  localIso(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  },
  addDays(isoDate, days) {
    const d = new Date(`${isoDate}T12:00:00`);
    d.setDate(d.getDate() + days);
    return solAppLogic.localIso(d);
  },
  // Why the task list can't be trusted right now, or null when it can.
  // A task's state for the Today card once it has left Up next (panel/today.js _todayCardNext):
  // "done" when the list says so (a focus entry marked done, or gone from every group and not an
  // open focus entry: Vikunja's lists drop a finished task), "open" when it is still listed (moved
  // to another day), "unknown" when the task list is unavailable (tasksProblem).
  cardTaskState(tasks, id) {
    if (solAppLogic.tasksProblem(tasks)) return "unknown";
    const f = (tasks.focus || []).find((x) => x.task_id === id);
    if (f?.done) return "done";
    if (f) return "open";
    const listed = Object.values(tasks.groups || {}).some((l) =>
      (l || []).some((x) => x.id === id && !x.done),
    );
    return listed ? "open" : "done";
  },
  tasksProblem(tasks) {
    if (!tasks) return "Tasks didn't load.";
    if (tasks.connected === false) return "Tasks aren't connected to Vikunja.";
    if (tasks.error) return `Tasks are offline: ${tasks.error}`;
    if (!tasks.groups) return "Tasks didn't load.";
    return null;
  },
  // A focus entry's due date as a local YYYY-MM-DD (due_at is a timestamp; slicing it would give
  // the UTC date, a day late for an evening deadline). Null when it has none or it doesn't parse.
  focusDueDate(f) {
    const d = f?.due_at ? new Date(f.due_at) : null;
    return d && !Number.isNaN(d.getTime()) ? solAppLogic.localIso(d) : null;
  },
  // Plan's task groups in order. A focused task is listed once, under Focus, not again under its date.
  planTaskGroups(tasks) {
    if (solAppLogic.tasksProblem(tasks)) return [];
    const focus = (tasks.focus || []).map((f) => ({
      id: f.task_id,
      title: f.title,
      project_title: f.project_title,
      due_date: solAppLogic.focusDueDate(f),
      done: f.done,
      focused: true,
    }));
    const focusIds = new Set(focus.map((f) => f.id));
    const rest = (list) => (list || []).filter((t) => !t.focused && !focusIds.has(t.id));
    const g = tasks.groups;
    return [
      { key: "focus", name: "Focus", list: focus },
      { key: "overdue", name: "Overdue", list: rest(g.overdue) },
      { key: "today", name: "Today", list: rest(g.today) },
      { key: "upcoming", name: "Upcoming", list: rest(g.upcoming) },
      { key: "later", name: "Later", list: rest(g.later) },
      { key: "no_date", name: "No date", list: rest(g.no_date) },
    ];
  },
  // How many rows of a task group Plan shows: the far-off groups fold to 3 until opened.
  planShown(key, count, opened = false) {
    return ["upcoming", "later", "no_date"].includes(key) && count > 3 && !opened ? 3 : count;
  },
  // Plan → Tasks' Completed history (sol_habits/tasks_completed items, newest first) by the day
  // each was finished, in the user's zone as the service sent it: [{ day, label, list }], each
  // item with `time` ("4:55 PM"). A task without a finish time goes under "Earlier", last.
  // Days are habit days like `today` (habitDay: before 4 AM still counts as the day before), so
  // a task done at 00:30 is not filed under "Tomorrow".
  taskHistoryDays(items = [], today = "") {
    const out = [];
    const byDay = new Map();
    for (const t of items || []) {
      const at = String(t?.done_at || "");
      const dated = /^\d{4}-\d{2}-\d{2}T\d{2}/.test(at);
      const day = dated
        ? Number(at.slice(11, 13)) < 4
          ? solAppLogic.addDays(at.slice(0, 10), -1)
          : at.slice(0, 10)
        : "";
      if (!byDay.has(day)) {
        const g = { day, label: day ? solAppLogic.relativeDay(day, today) : "Earlier", list: [] };
        byDay.set(day, g);
        out.push(g);
      }
      byDay.get(day).list.push({ ...t, time: day ? solAppLogic.formatClock(at.slice(11, 16)) : "" });
    }
    const undated = byDay.get("");
    return undated ? [...out.filter((g) => g !== undated), undated] : out;
  },
  // A task group sorted by due date, soonest first; tasks without a date go last, in their order.
  planByDue(list = []) {
    return [...(list || [])].sort(
      (a, b) =>
        (a.due_date ? 0 : 1) - (b.due_date ? 0 : 1) ||
        String(a.due_date || "").localeCompare(String(b.due_date || "")),
    );
  },
  // The counts on Plan's jump chips and section headers. On a rest day nothing is left to do.
  planCounts({ routines = [], today = [], tasks = null, rest = false } = {}) {
    const r = routines || [];
    return {
      routines: { done: r.filter((x) => x.status === "completed").length, total: r.length },
      habits: {
        left: rest ? 0 : solAppLogic.openHabits(today).length,
        ...solAppLogic.habitCounts(today),
        rest: Boolean(rest),
      },
      tasks: solAppLogic.tasksProblem(tasks)
        ? null
        : solAppLogic.planTaskGroups(tasks).reduce((n, g) => n + g.list.filter((t) => !t.done).length, 0),
    };
  },
  // The Plan page a link, an older segment name or a preview flag points at: "dash" is
  // the dashboard, "today" is the Today page and "dw" lands there too (the deep work chip). Null for anything else.
  planView(view) {
    return (
      {
        dash: "dash",
        plan: "dash",
        today: "today",
        dw: "today",
        habits: "habits",
        routines: "routines",
        tasks: "tasks",
        gym: "gym",
        wake: "wake",
      }[view] || null
    );
  },
  // Which way a Plan page change slides: +1 (in from the right) going right along the sub-bar
  // (dashboard, Routines, Habits, Tasks, Gym) or into the Today or wake page, -1 going back; 0 for
  // none. The Today page sits just right of the dashboard (it is opened from its top card).
  planPageDir(from, to) {
    const order = ["dash", "today", "routines", "habits", "tasks", "gym", "wake"];
    const a = order.indexOf(solAppLogic.planView(from) || "dash");
    const b = order.indexOf(solAppLogic.planView(to) || "dash");
    return a === b ? 0 : b > a ? 1 : -1;
  },
  // The Plan dashboard's Routines card: the routine to show (the first one in progress, else the
  // first not started, else the first not done) and how many are done.
  planDashRoutines(routines = []) {
    const r = routines || [];
    const open = r.filter((x) => x.status !== "completed");
    const next =
      open.find((x) => x.status === "in_progress") ||
      open.find((x) => x.status === "pending") ||
      open[0] ||
      null;
    return { done: r.length - open.length, total: r.length, next };
  },
  // Whether a routine already under way still leads the day's lists: from the 4 AM rollover until
  // noon. After that a half-finished morning routine waits behind what is overdue or due now.
  routineLeads(now = new Date()) {
    const h = now.getHours();
    return h >= 4 && h < 12;
  },
  // The dashboard's Habits card: one dot per scheduled habit of the day in time order
  // ("done", "min", "skip" or "open"), and the next `n` still open (overdue first, then by time).
  planDashHabits(today = [], n = 3) {
    const items = (today || []).filter((h) => h.occurrence && h.occurrence.status !== "canceled");
    const byTime = [...items].sort((a, b) =>
      String(a.habit.preferred_time || "99").localeCompare(String(b.habit.preferred_time || "99")),
    );
    const dots = byTime.map(
      (h) =>
        ({ completed: "done", minimum_completed: "min", skipped: "skip" })[h.occurrence.status] || "open",
    );
    // `left` is the open count the Plan sub-bar and the Habits page use (planCounts): a skipped
    // habit is not left to do.
    const open = solAppLogic.openHabits(items);
    return { dots, left: open.length, next: open.slice(0, n) };
  },
  // The Plan dashboard's Habits tile: a skipped habit is neither done nor
  // left, so it leaves the count ("7/7 · 1 skipped", not "7/8 · all done").
  planHabitTile(today = []) {
    const items = (today || []).filter((h) => h.occurrence && h.occurrence.status !== "canceled");
    const skipped = items.filter((h) => h.occurrence.status === "skipped").length;
    const done = items.filter((h) => DONE_STATUSES.has(h.occurrence.status)).length;
    const total = items.length - skipped;
    return { done, total, skipped, left: solAppLogic.openHabits(items).length, scheduled: items.length };
  },
  // The dashboard's Tasks card: open overdue and due-today counts (as listed on the Tasks page,
  // so a focused task counts under Focus, not again under its date) and the first `n` open tasks
  // in the page's order. Null when tasks didn't load.
  planDashTasks(tasks, n = 3) {
    if (solAppLogic.tasksProblem(tasks)) return null;
    const groups = solAppLogic.planTaskGroups(tasks);
    const open = (key) => (groups.find((g) => g.key === key)?.list || []).filter((t) => !t.done);
    const top = [];
    for (const key of ["overdue", "focus", "today", "upcoming", "later", "no_date"]) {
      for (const t of open(key)) if (top.length < n) top.push(t);
    }
    return {
      overdue: open("overdue").length,
      today: open("today").length,
      open: groups.reduce((k, g) => k + g.list.filter((t) => !t.done).length, 0),
      top,
    };
  },
  // The longest running habit streak for Progress's glance row: the run before today (from the
  // phone's streak cache) plus today once it's done. Null when nothing has a streak of 2 or more.
  bestStreak(today = [], map = {}) {
    let best = null;
    for (const item of today) {
      const id = item?.habit?.id;
      if (!id || !(id in (map || {}))) continue;
      const days = (Number(map[id]) || 0) + (DONE_STATUSES.has(item.occurrence?.status) ? 1 : 0);
      if (days >= 2 && (!best || days > best.days)) best = { name: item.habit.name || "", days };
    }
    return best;
  },
  // One line for a collapsed "Foods to check" row: what it matched and what it still needs.
  foodReviewLine(item = {}, todayIso = null) {
    const parts = [];
    if (item.habit_day && todayIso && item.habit_day !== todayIso)
      parts.push(solAppLogic.relativeDay(item.habit_day, todayIso));
    if (item.state === "parsing" || item.state === "label_leased")
      return [...parts, "Reading the label on the PC"].join(" · ");
    if (item.match?.name) parts.push(`Matched ${item.match.name}`);
    else if ((item.candidates || []).length)
      parts.push(`${item.candidates.length} close match${item.candidates.length === 1 ? "" : "es"}`);
    else parts.push("No match yet");
    const unit = String(item.unit || "").toLowerCase();
    // An amount that is there but can't be turned into grams says what is missing
    // ("1 bowl · how many grams?"), instead of "needs an amount" above a field that shows one.
    const q = Number(item.quantity);
    if (item.match && item.quantity && unit && unit !== "g" && Number.isFinite(q))
      parts.push(`${Math.round(q * 100) / 100} ${item.unit}`, "how many grams?");
    else
      parts.push(
        item.match && item.quantity ? (unit === "g" ? "needs grams" : "needs an amount") : "needs a label",
      );
    return parts.join(" · ");
  },
  // Light by day, dark at night, from Home Assistant's sun.sun entity: light while the sun is up
  // and for DARK_AFTER_SUNSET_MIN minutes after sunset, dark from then until the next sunrise.
  // The last sunset is next_setting minus 24 hours (close enough). nextChange is when the answer
  // flips next: the 90-minute mark after the coming sunset while the sun is up (the sunset itself
  // changes nothing), the 90-minute mark while in that window, the next sunrise once dark. A state
  // left over from before a sleep is read from the clock: above_horizon past its sunset plus the
  // grace is dark, below_horizon past its sunrise is light. With no
  // usable sun entity, Home Assistant's own dark-mode setting decides and nextChange is null.
  themeFromSun(now, sun, fallbackDark = false) {
    const fallback = { dark: Boolean(fallbackDark), nextChange: null };
    const state = sun?.state;
    if (state !== "above_horizon" && state !== "below_horizon") return fallback;
    const parse = (v) => {
      if (typeof v !== "string" || !v) return null;
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? null : d;
    };
    const t = (now instanceof Date ? now : new Date(now)).getTime();
    const setting = parse(sun.attributes?.next_setting);
    const rising = parse(sun.attributes?.next_rising);
    if (Number.isNaN(t) || !setting) return fallback;
    const grace = DARK_AFTER_SUNSET_MIN * 60_000;
    if (state === "above_horizon") {
      const change = new Date(setting.getTime() + grace);
      if (change.getTime() > t) return { dark: false, nextChange: change };
      // Sunset plus the grace already passed means the state is stale (the phone slept through
      // the evening): dark until the sunrise sun.sun last reported. If that sunrise has passed
      // too (it slept through the night), the sun is up again: light until sun.sun catches up.
      if (rising && rising.getTime() <= t) return { dark: false, nextChange: null };
      return { dark: true, nextChange: rising && rising.getTime() > t ? rising : null };
    }
    if (!rising) return fallback;
    // A sunrise already passed means the state is stale; light until sun.sun catches up.
    if (rising.getTime() <= t) return { dark: false, nextChange: null };
    const lightUntil = setting.getTime() - 864e5 + grace;
    if (t < lightUntil) return { dark: false, nextChange: new Date(lightUntil) };
    return { dark: true, nextChange: rising };
  },
  // An item's name for a toast: "Renew the library card at the…" past `max` characters.
  shortName(name, max = 28) {
    const t = String(name ?? "")
      .trim()
      .replace(/\s+/g, " ");
    return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
  },
  // Room "All off" Undo: what it may turn back on. Entries marked `no_undo`, and
  // anything named like a motor as a safety net for a config without the flag, stay off; their
  // names are returned so the toast can say so.
  undoTargets(targets = [], entries = []) {
    const byId = new Map((entries || []).filter((e) => e?.entity).map((e) => [e.entity, e]));
    const undo = [];
    const held = [];
    for (const id of targets || []) {
      const e = byId.get(id);
      if (e?.no_undo || /motor/i.test(id)) held.push(e?.name || id);
      else undo.push(id);
    }
    return { undo, held };
  },
  // A Home tile's failed call: may its toast offer Retry? Never for an entry with `no_undo` or
  // `confirm`, or anything named like a motor (a motor must never restart without someone
  // seeing it and, where configured, confirming).
  entityRetryAllowed(entry, entityId) {
    return !(entry?.no_undo || entry?.confirm || /motor/i.test(String(entityId || "")));
  },
  // What a Retry does: "send" the call again, or "changed" (send nothing) when the call is worked
  // out from the state (toggle, open/close a cover) and the state is no longer what it was when
  // the user tapped, so sending it again would reverse what happened meanwhile.
  entityRetry(service, before, now) {
    if (!["toggle", "open_cover", "close_cover"].includes(service?.[1])) return "send";
    return before === now ? "send" : "changed";
  },
  // A device state for a sentence: "Lamp is already off."
  stateWord(state) {
    return (
      { on: "on", off: "off", open: "open", closed: "closed", opening: "opening", closing: "closing" }[
        state
      ] || String(state || "changed").replace(/_/g, " ")
    );
  },
  // Stale answers: every optimistic patch bumps a sequence number; an answer whose
  // request left at an older number than the current one is older than what the screen shows.
  answerIsStale(sentSeq, seq) {
    return Number(seq || 0) !== Number(sentSeq || 0);
  },
  // Undo of a finished task: where it stood before it was finished, so it can go back.
  taskSnapshot(data, taskId) {
    for (const [group, list] of Object.entries(data?.tasks?.groups || {})) {
      const index = (list || []).findIndex((x) => x.id === taskId);
      if (index >= 0) return { group, index, task: { ...list[index] } };
    }
    return null;
  },
  // Reopened: its Focus entry shows open again, and with a snapshot it returns to its group at its
  // old place (unless the refresh already put it back).
  patchTaskReopen(data, taskId, snap = null) {
    const t = data?.tasks;
    if (!t) return false;
    let found = false;
    for (const f of t.focus || []) {
      if (f.task_id === taskId && f.done) {
        f.done = false;
        found = true;
      }
    }
    if (snap?.group && snap.task) {
      const groups = (t.groups ||= {});
      const list = (groups[snap.group] ||= []);
      if (!Object.values(groups).some((l) => (l || []).some((x) => x.id === taskId))) {
        list.splice(Math.min(Math.max(0, snap.index || 0), list.length), 0, { ...snap.task, done: false });
        found = true;
      }
    }
    return found;
  },
  // Optimistic patches (panel _run's `patch`): the change a confirmed command made, applied to the
  // dashboard in memory until the refresh brings Sol's own copy. Each returns true when it found
  // the item and changed it, false otherwise (nothing is touched then).
  // "Done earlier…" (backdate): the clock time picked ("08:00") as
  // a moment in habit day `day` (YYYY-MM-DD), which runs from `rollover` that date to `rollover`
  // the next. A time before the rollover is after midnight, so it is on the next calendar date
  // (01:30 in the habit day of the 9th is 01:30 on the 10th). The phone's own offset for that
  // moment is used. Refuses a time that hasn't come yet (`now`).
  // Returns { occurredAt: "2026-12-10T08:00:00-05:00", at: Date } or { error }.
  backdateTime(day, clock, now = new Date(), rollover = "04:00") {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(clock || ""));
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ""));
    if (!m || !d) return { error: "Pick a time." };
    const [h, min] = [Number(m[1]), Number(m[2])];
    if (h > 23 || min > 59) return { error: "Pick a time." };
    const [rh, rm] = String(rollover).split(":").map(Number);
    const nextDay = h * 60 + min < rh * 60 + rm;
    const at = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]) + (nextDay ? 1 : 0), h, min, 0, 0);
    if (at.getTime() > now.getTime()) return { error: "That time hasn't come yet." };
    const p2 = (n) => String(n).padStart(2, "0");
    const off = -at.getTimezoneOffset();
    const zone = `${off < 0 ? "-" : "+"}${p2(Math.floor(Math.abs(off) / 60))}:${p2(Math.abs(off) % 60)}`;
    return {
      occurredAt: `${solAppLogic.localIso(at)}T${p2(at.getHours())}:${p2(at.getMinutes())}:00${zone}`,
      at,
    };
  },
  // The dashboard read (tests/sol-app/dashboard-contract.json). `lean` asks for the smaller answer
  // (the chat's entries left out but the ones that need the user, today's deep work included) with a
  // `version`; `known` is the version of the copy the app holds, sent so that an answer that
  // would be the same comes back as "unchanged". An older integration refuses
  // both keys (refusedKeys) and is then asked the plain way.
  dashMessage(lean, known = null) {
    return { type: "sol_habits/dashboard", ...(lean ? { lean: true, ...(known ? { known } : {}) } : {}) };
  },
  // A dashboard answer taken apart: the data to show (null when Sol says the copy held is still
  // right), its version, and today's deep work when the answer carries it.
  dashAnswer(answer) {
    if (!answer || typeof answer !== "object")
      return { unchanged: false, version: null, hasDeepWork: false, deepWork: null, data: answer };
    const { version = null, deep_work: deepWork = null, unchanged, ...data } = answer;
    const same = unchanged === true;
    return {
      unchanged: same,
      version: typeof version === "string" ? version : null,
      hasDeepWork: "deep_work" in answer,
      deepWork,
      data: same ? null : data,
    };
  },
  // True when Home Assistant refused a message for its shape (a key the installed integration
  // does not know, or one it requires that a newer message leaves out): the sign of an
  // integration older than the app, answered by sending the older message instead.
  refusedKeys(error) {
    const text = `${error?.message || error || ""}`;
    return error?.code === "invalid_format" || /extra keys not allowed|required key not provided/i.test(text);
  },
  // True for a command that only reads (panel/index.js _wrote: a read never retires an Undo).
  // Every command the app sends must be named here or in tests/sol-app/command-classes.test.mjs's writes.
  isRead(type) {
    return /^sol_habits\/(dashboard|month_grades|weekly_review|habit_history|routines|gym|gym_exercises|gym_workout|gym_history|gym_reports|gym_set_log|deep_work|deep_work_range|deep_work_suggestions|inbox_day|tasks_completed|finance|finance_analytics|food_week|travel)$/.test(
      String(type || ""),
    );
  },
  // The `sol_habits/action` message (tests/sol-app/habit-action-contract.json): `occurred_at` only
  // for a backdated done, so an integration without the backdate feature never gets it.
  habitActionMessage(habitId, occurrenceId, action, idempotencyKey, occurredAt = null) {
    return {
      type: "sol_habits/action",
      action,
      habit_id: habitId,
      occurrence_id: occurrenceId,
      minutes: 30,
      idempotency_key: idempotencyKey,
      ...(occurredAt ? { occurred_at: occurredAt } : {}),
    };
  },
  patchHabitStatus(data, occurrenceId, status) {
    const item = (data?.today || []).find((x) => x.occurrence?.id === occurrenceId);
    if (!item || !status) return false;
    item.occurrence = { ...item.occurrence, status };
    return true;
  },
  // A finished task leaves its group (as Sol's own dashboard does) and its Focus entry shows done.
  patchTaskDone(data, taskId) {
    const t = data?.tasks;
    if (!t) return false;
    let found = false;
    for (const k of Object.keys(t.groups || {})) {
      const list = t.groups[k] || [];
      const next = list.filter((x) => x.id !== taskId);
      if (next.length !== list.length) found = true;
      t.groups[k] = next;
    }
    for (const f of t.focus || []) {
      if (f.task_id === taskId) {
        f.done = true;
        found = true;
      }
    }
    return found;
  },
  // The routine player's step (V-3). `undone`: ids of steps still to do, in routine order;
  // `later`: ids put off with Later, oldest first (Later moves the current step to the end). The
  // first step not put off; once only put-off steps remain, the one put off longest ago, so Later
  // rotates through them instead of showing the same step again. null when nothing is left.
  playerPick(undone = [], later = []) {
    const list = undone || [];
    const off = later || [];
    const free = list.find((id) => !off.includes(id));
    if (free !== undefined) return free;
    const back = off.find((id) => list.includes(id));
    return back !== undefined ? back : list.length ? list[0] : null;
  },
  patchRoutineStep(data, routineId, stepId, done, completion = null) {
    const r = (data?.routines || []).find((x) => x.routine_id === routineId);
    const step = r?.steps?.find((x) => x.step_id === stepId);
    if (!step || Boolean(step.done) === Boolean(done)) return false;
    step.done = Boolean(done);
    // Marking a skipped step done replaces the skip, as the Habit API does.
    if (done) step.skipped = false;
    step.completion = done ? completion || "full" : null;
    if (done) step.done_at = new Date().toISOString();
    r.completed_steps = r.steps.filter((x) => x.done).length;
    if (done && r.status === "pending") r.status = "in_progress";
    if (r.total_steps && r.completed_steps >= r.total_steps) r.status = "completed";
    else if (!done && r.status === "completed") r.status = "in_progress";
    return true;
  },
  // Opening the player on a routine not started yet: it shows running at once.
  patchRoutineStart(data, routineId) {
    const r = (data?.routines || []).find((x) => x.routine_id === routineId);
    if (!r || r.status !== "pending") return false;
    r.status = "in_progress";
    r.started_at ||= new Date().toISOString();
    return true;
  },
  // One queue per key (per routine): each `fn` starts only after the one before it has
  // settled, in call order, whether that one succeeded, failed or threw. Returns `run(key, fn)`,
  // which resolves to fn's result (false when fn threw).
  serialQueue() {
    const tails = new Map();
    return (key, fn) => {
      const prev = tails.get(key) || Promise.resolve();
      const next = prev
        .then(() => fn())
        .catch((error) => {
          console.error("Sol app: queued write failed", error);
          return false;
        });
      tails.set(key, next);
      next.then(() => {
        if (tails.get(key) === next) tails.delete(key);
      });
      return next;
    };
  },
  // A step tapped on Plan shows as tapped until Sol's own data agrees: while its write is
  // queued or out, and after it was accepted until a dashboard for its day that left after that
  // moment has landed (`sentAt`). No time limit: if that refresh failed, Sol still has the
  // tap, so the step stays drawn as tapped. `liveDays` (optional): the habit days still on
  // screen; an accepted tap for any other day (the 4 AM rollover, a past day left) is dropped.
  // `entry`: { day, done, acceptedAt }. `now` is unused, kept for callers.
  routinePendingLive(entry, sentAt, now = Date.now(), liveDays = null) {
    if (!entry) return false;
    if (!entry.acceptedAt) return true;
    if (liveDays && !liveDays.includes(entry.day)) return false;
    return Number(sentAt || 0) < entry.acceptedAt;
  },
  // The routine as drawn: Sol's copy with the still-live taps of `pend` (a Map of step id ->
  // { routineId, day, done, completion, acceptedAt }) on top, for the habit day `day`. Returns
  // the routine itself when nothing applies, else a copy (the data is never changed here).
  routinePendingView(r, pend, { day = null, sentAt = 0, now = Date.now() } = {}) {
    if (!r || !pend?.size) return r;
    const live = [...pend].filter(
      ([id, e]) =>
        e.routineId === r.routine_id &&
        e.day === day &&
        this.routinePendingLive(e, sentAt, now) &&
        (r.steps || []).some((s) => s.step_id === id),
    );
    if (!live.length) return r;
    const copy = { ...r, steps: (r.steps || []).map((s) => ({ ...s })) };
    for (const [id, e] of live)
      this.patchRoutineStep({ routines: [copy] }, r.routine_id, id, e.done, e.completion);
    return copy;
  },
  // What a chat proposal's toast says once Sol accepted the tap: the effect, by kind.
  proposalToast(p, action) {
    if (action === "undo") return "Put back";
    const what = this.shortName(
      p?.title ||
        p?.task_title ||
        p?.habit_name ||
        p?.step_name ||
        p?.match?.name ||
        p?.spoken ||
        p?.text ||
        "",
      40,
    );
    if (action === "dismiss") return what ? `Dismissed: ${what}` : "Dismissed";
    switch (p?.kind) {
      case "task":
        return what ? `Task added: ${what}` : "Task added";
      case "habit_completion":
      case "routine_step_completion":
        return what ? `Checked off ${what}` : "Checked off";
      case "task_completion":
        return what ? `Finished ${what}` : "Task finished";
      case "meal_item":
        return what ? `Logged ${what}` : "Logged";
      default:
        return "Done";
    }
  },
  serviceFor(entityId, state) {
    const domain = entityId.split(".")[0];
    if (domain === "script") return ["script", "turn_on"];
    if (domain === "scene") return ["scene", "turn_on"];
    if (domain === "button") return ["button", "press"];
    if (domain === "cover")
      return ["cover", state === "open" || state === "opening" ? "close_cover" : "open_cover"];
    if (TOGGLE_DOMAINS.has(domain)) return [domain, "toggle"];
    return null;
  },
  // Tab scroll memory. A saved entry is { top, pad, at }: the scroller's scrollTop, its
  // top padding then (the night sky strip adds 34 px) and when it was saved. Returns the scrollTop
  // to restore now, or null for none (no entry, too old, or at the top). A theme flip since then
  // moves it by the padding's change, as _applyTheme does for the page on screen. The browser
  // clamps an offset beyond a page that has since shrunk; `max` (scrollHeight - clientHeight)
  // clamps it here too when given.
  scrollRestore(entry, { pad = null, now = Date.now(), maxAge = Infinity, max = Infinity } = {}) {
    const top = Number(entry?.top);
    if (!Number.isFinite(top) || top <= 0) return null;
    if (Number.isFinite(entry.at) && now - entry.at > maxAge) return null;
    const shift = Number.isFinite(pad) && Number.isFinite(entry.pad) ? pad - entry.pad : 0;
    return Math.max(0, Math.round(Math.min(top + shift, max)));
  },
  // Where a toast goes with a sheet open. `defTop` is its usual top (just under the status
  // bar). When the toast fits between there and the sheet's top edge it stays put (null: no
  // override); otherwise it starts `gap` under the sheet's title and close button (`headBottom`),
  // so it never covers them. Never above the usual top.
  toastTopInSheet({ defTop, toastH, sheetTop, headBottom, gap = 8 }) {
    if (![defTop, toastH, sheetTop].every(Number.isFinite)) return null;
    if (defTop + toastH + gap <= sheetTop) return null;
    const below = Number.isFinite(headBottom) ? headBottom + gap : sheetTop + gap;
    return Math.round(Math.max(defTop, below));
  },
  // Scroll memory's key: each Plan page (the wake page too) has its own place; the dashboard is
  // "plan".
  // Progress pages have their own too ("progress:grades"); its dashboard is "progress".
  scrollKey(tab, view) {
    const page = solAppLogic.subView(tab, view);
    return page && page !== "dash" ? `${tab}:${page}` : tab;
  },
  // Progress's page for a link: a PROGRESS_PAGES id, "dash"/"progress" for its dashboard,
  // or null. "review" (Foods to check) lives on Food. "week" is not a page any more: it opens
  // Week in review (isWeekLink).
  // The old Progress → Week page's ids, which now open Week in review.
  isWeekLink(view) {
    return view === "week" || view === "progress:week";
  },
  progressView(view) {
    return (
      { dash: "dash", progress: "dash", grades: "grades", food: "food", review: "food", gym: "gym" }[view] ||
      null
    );
  },
  // A page name for a tab with pages (Plan, Progress), or null (another tab, unknown name).
  // With travel mode on, a page it hides (an old link, a page left open) is the tab's dashboard.
  subView(tab, view, travel = false) {
    const id = tab === "plan" ? solAppLogic.planView(view) : null;
    if (id) return solAppLogic.travelHides(tab, id, travel) ? "dash" : id;
    if (tab === "progress") return solAppLogic.progressView(view);
    return null;
  },
  // ---- Travel mode (panel/travel.js) ------------------------------------------------------------
  // Whether travel mode hides a tab's page (constants.js TRAVEL_HIDDEN).
  travelHides(tab, view, on = true) {
    return Boolean(on) && (TRAVEL_HIDDEN[tab] || []).includes(view);
  },
  // An answer of sol_habits/travel* in the app's shape, or null when it is not one.
  travelState(answer) {
    if (!answer || typeof answer.active !== "boolean") return null;
    return {
      active: answer.active,
      start_day: answer.start_day || null,
      habit_ids: (answer.habit_ids || []).map(String),
      periods: Array.isArray(answer.periods) ? answer.periods : [],
    };
  },
  // The dashboard's data as the screens draw it. While travel mode is on: only the kept habits, no
  // routines, no alarms, no school. A day before the trip is whole. What was taken out is kept in
  // `travel_full`, so turning travel mode off (or changing the habits) needs no new read. The rows
  // are the same objects, so a tap's patch reaches both. Unchanged data is the same object.
  travelView(data, state) {
    if (!data) return data;
    const { travel_full: full, ...rest } = data;
    const whole = full ? { ...rest, ...full } : data;
    if (!state?.active) return whole;
    const { day, current_day: current } = whole.habit_day || {};
    if (state.start_day && day && day < state.start_day && day !== current) return whole;
    const keep = new Set(state.habit_ids);
    const taken = {};
    for (const k of ["today", "routines", "wake", "school"]) if (k in whole) taken[k] = whole[k];
    return {
      ...whole,
      today: (whole.today || []).filter((x) => keep.has(String(x.habit?.id))),
      routines: [],
      wake: null,
      school: null,
      travel_full: taken,
    };
  },
  // The habits ticked when the travel page opens: the saved ones while it is on, the last trip's
  // when there was one, else every active one.
  travelPicks(habits, state) {
    const last = state?.active ? state.habit_ids : state?.periods?.[0]?.habit_ids;
    const ids = new Set((last || []).map(String));
    return (habits || [])
      .filter((h) => (last ? ids.has(String(h.id)) : h.active !== false))
      .map((h) => String(h.id));
  },
  // What Save sends: the ticked habits, plus a saved one that is paused now (it has no switch on
  // the page, so leaving it out would drop it without a word).
  travelSaveIds(picked, habits, state) {
    const paused = new Set((habits || []).filter((h) => h.active === false).map((h) => String(h.id)));
    const held = state?.active ? state.habit_ids.filter((id) => paused.has(id)) : [];
    return [...new Set([...picked, ...held])];
  },
  // "Dec 24", for "Travel mode is on since Dec 24"; "" without a start.
  travelSince(state) {
    return state?.start_day
      ? new Date(`${state.start_day}T12:00:00`).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
        })
      : "";
  },
  // The Today card on Plan's dashboard: its grade line and the three short lines under Do
  // next, from data the app already has. `grade` is today's grade entry ({ letter, score, final })
  // or null; `routines` today's routines as drawn; `dw` the deep work day (counted_minutes,
  // target_minutes, active) or null; `food` solAppLogic.foodGlance(...) or null. Every line is
  // always there (a dash when its data is missing), so the card never changes height.
  todayCard({ grade = null, rest = false, routines = [], dw = null, food = null, dwElapsed = null } = {}) {
    const title = rest
      ? "Rest day"
      : grade?.letter
        ? `Grade${grade.final ? "" : " so far"} ${grade.letter}`
        : "No grade yet";
    const r = solAppLogic.planDashRoutines(routines);
    const x = r.next;
    const routine = !r.total
      ? "None today"
      : x && x.status !== "completed"
        ? `${x.name} · ${x.completed_steps || 0} of ${x.total_steps || 0} steps`
        : r.done >= r.total
          ? "All done"
          : `${r.done} of ${r.total} done`;
    let deep = "–";
    if (dw) {
      const counted = Number(dw.counted_minutes) || 0;
      deep =
        dw.active && dwElapsed != null
          ? `Running · ${solAppLogic.dwFmt(dwElapsed)}`
          : solAppLogic.dwOfLine(counted, dw.target_minutes);
    }
    const kcal = !food
      ? "Not available"
      : food.goal
        ? `${food.cal.toLocaleString()} of ${food.goal.toLocaleString()} kcal`
        : `${food.cal.toLocaleString()} kcal`;
    return { title, letter: rest ? null : grade?.letter || null, routine, deep, food: kcal };
  },
  // Which way a Progress page change slides (sub-bar order, dashboard first), as planPageDir.
  progressPageDir(from, to) {
    const order = ["dash", "grades", "food", "week", "gym"];
    const a = order.indexOf(solAppLogic.progressView(from) || "dash");
    const b = order.indexOf(solAppLogic.progressView(to) || "dash");
    return a === b ? 0 : b > a ? 1 : -1;
  },
  // The second argument of _setTab (panel/index.js): a page name ("tasks"), an options object
  // ({ sub: "gym" }) or nothing. Returns { view, opts }.
  tabArgs(view) {
    if (view && typeof view === "object") return { view: view.sub ?? view.view ?? null, opts: view };
    return { view: view ?? null, opts: {} };
  },
  // ---- Gym arithmetic (panel/gym*.js). Weights are pounds; bodyweight sets (weight 0) add no
  // volume.
  // Volume: the sum of weight x reps over every set ({ w, r, l, rr }); a set done one arm or
  // one leg at a time (l and rr, its left and right reps) counts both sides.
  gymVolume(sets = []) {
    return (sets || []).reduce((n, s) => n + (Number(s.w) || 0) * solAppLogic.gymRepsDone(s), 0);
  },
  gymRepsDone(s) {
    return s?.l != null && s?.rr != null ? (Number(s.l) || 0) + (Number(s.rr) || 0) : Number(s?.r) || 0;
  },
  // One side at a time: a set from Sol carries reps_left and reps_right (both null for an
  // ordinary set; an older backend has neither). [left, right], or null for an ordinary set.
  // Its `reps` is then the weaker side, which records and estimated maxes use.
  gymSides(set) {
    const l = Number(set?.reps_left);
    const r = Number(set?.reps_right);
    return set?.reps_left != null && set?.reps_right != null && l >= 1 && r >= 1 ? [l, r] : null;
  },
  // Reps a set can be logged with: 1 to 200, each side too when there are sides.
  gymRepsOk(reps, sides = null) {
    const ok = (n) => Number.isInteger(n) && n >= 1 && n <= 200;
    return sides ? ok(sides[0]) && ok(sides[1]) : ok(reps);
  },
  // "8", or "L8 R10" for one side at a time.
  gymRepsText(set) {
    const sides = solAppLogic.gymSides(set);
    return sides ? `L${sides[0]} R${sides[1]}` : String(set?.reps ?? "");
  },
  // A set's reps fields for the phone's own copy and the queue: { reps, reps_left, reps_right };
  // with sides [left, right], `reps` is the weaker side, as Sol stores it.
  gymRepsFields(reps, sides) {
    if (sides) return { reps: Math.min(sides[0], sides[1]), reps_left: sides[0], reps_right: sides[1] };
    return { reps, reps_left: null, reps_right: null };
  },
  // Estimated one-rep max (Epley: w x (1 + reps / 30)), rounded; a single is itself.
  gymE1rm(w, r) {
    if (!(w > 0) || !(r > 0)) return 0;
    return r === 1 ? Math.round(w) : Math.round(w * (1 + r / 30));
  },
  // The last seven days ending today, oldest first: { iso, volume, sessions, today }. Workouts
  // are { date: "YYYY-MM-DD", volume }.
  gymDays(workouts = [], todayIso) {
    return Array.from({ length: 7 }, (_, i) => {
      const iso = solAppLogic.addDays(todayIso, i - 6);
      const on = (workouts || []).filter((w) => w.date === iso);
      return {
        iso,
        volume: on.reduce((n, w) => n + (w.volume || 0), 0),
        sessions: on.length,
        today: iso === todayIso,
      };
    });
  },
  // A spoken set line ("bench 185 for 5, 3 sets", "squat 225 x 5 x 3", "deadlift 315 for 3")
  // as { name, w, r, sets }, or null when no weight and reps are found. `names` maps a word to
  // an exercise name; an unknown word is kept as said.
  gymParse(line, names = {}) {
    const text = String(line || "")
      .toLowerCase()
      .replace(/,/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const m = text.match(
      /^([a-z][a-z ]*?)\s+(\d+(?:\.\d+)?)\s*(?:lbs?|pounds?)?\s*(?:for|x|times|by)\s*(\d+)(?:\s*(?:reps?))?(?:\s*(?:x|for|by)?\s*(\d+)\s*sets?|\s*x\s*(\d+))?/,
    );
    if (!m) return null;
    const word = m[1].trim();
    const key = Object.keys(names).find(
      (k) => word === k || word.startsWith(`${k} `) || word.endsWith(` ${k}`),
    );
    const name = key ? names[key] : word.replace(/\b\w/g, (c) => c.toUpperCase());
    return { name, w: Number(m[2]), r: Number(m[3]), sets: Number(m[4] || m[5] || 1) };
  },

  // ---- Gym (real data). The vocabulary is fixed by the plan; the
  // server's `areas` map wins when it sends one (gymAreaMuscles). Workouts are the contract's
  // Workout: { exercises: [{ exercise: { id, name, primary, secondary }, sets: [{ id, weight,
  // reps }] }], muscle_load, volume, set_count }.
  GYM_MUSCLES: [
    "chest",
    "front_delts",
    "side_delts",
    "rear_delts",
    "biceps",
    "triceps",
    "forearms",
    "abs",
    "obliques",
    "traps",
    "lats",
    "upper_back",
    "lower_back",
    "glutes",
    "quads",
    "hamstrings",
    "adductors",
    "abductors",
    "calves",
  ],
  GYM_AREAS: {
    chest: ["chest"],
    shoulders: ["front_delts", "side_delts", "rear_delts"],
    rear_delts: ["rear_delts"],
    back: ["lats", "upper_back", "lower_back"],
    traps: ["traps"],
    biceps: ["biceps"],
    triceps: ["triceps"],
    forearms: ["forearms"],
    core: ["abs", "obliques"],
    quads: ["quads"],
    hamstrings: ["hamstrings"],
    glutes: ["glutes"],
    calves: ["calves"],
    adductors: ["adductors"],
    abductors: ["abductors"],
  },
  // "front_delts" -> "Front delts", "rear_delts" -> "Rear delts", "upper_back" -> "Upper back".
  gymName(id) {
    const s = String(id || "").replace(/_/g, " ");
    return s.charAt(0).toUpperCase() + s.slice(1);
  },
  gymAreaMuscles(area, areas = null) {
    return (
      (areas && areas[area]) ||
      solAppLogic.GYM_AREAS[area] ||
      (solAppLogic.GYM_MUSCLES.includes(area) ? [area] : [])
    );
  },
  // A day type's focus as one line: "Chest 2 · Shoulders 2 · Triceps 2".
  gymFocusLine(focus = []) {
    return (focus || [])
      .filter((f) => f && f.exercises > 0)
      .map((f) => `${solAppLogic.gymName(f.area)} ${f.exercises}`)
      .join(" · ");
  },
  // Every muscle a focus list targets, as a load map ({ muscle: 1 }) for the body picture.
  gymFocusLoad(focus = [], areas = null) {
    const out = {};
    for (const f of focus || [])
      if (f?.exercises > 0) for (const m of solAppLogic.gymAreaMuscles(f.area, areas)) out[m] = 1;
    return out;
  },
  // ---- Drop sets. A drop is a set with `drop_of`, the
  // id of its main set (a set not yet on Sol is "tmp-<its queue key>"). A main set and its drops
  // are ONE set wherever sets are counted or numbered; volume counts every rep.
  GYM_DROP_WINDOW_MS: 90_000,
  gymMainSets(sets = []) {
    return (sets || []).filter((s) => s && s.drop_of == null);
  },
  gymLastMain(sets = []) {
    const main = solAppLogic.gymMainSets(sets);
    return main[main.length - 1] || null;
  },
  // A lift's sets as Sol orders them: each main set, then its drops. A drop whose main set is not
  // in the list (refused, discarded) or is itself a drop is an ordinary set, as Sol would save it.
  gymGroup(sets = []) {
    const list = (sets || []).filter(Boolean);
    const main = new Set(list.filter((s) => s.drop_of == null).map((s) => s.id));
    const out = [];
    for (const s of list) {
      if (s.drop_of != null && main.has(s.drop_of)) continue;
      out.push(
        s.drop_of != null ? { ...s, drop_of: null } : s,
        ...list.filter((d) => d.drop_of != null && d.drop_of === s.id && main.has(s.id)),
      );
    }
    return out;
  },
  // A lift's sets as [[main, ...its drops], ...], for the places that print a set with its drops
  // as one ("25 × 6 ↘ 20 × 7"). A drop with no main set before it stands alone.
  gymSetGroups(sets = []) {
    const out = [];
    for (const s of solAppLogic.gymGroup(sets)) {
      if (s.drop_of != null && out.length) out[out.length - 1].push(s);
      else out.push([s]);
    }
    return out;
  },
  // The number each set is shown with, in order: [{ n, drop }]. Main sets count 1, 2, 3; a drop
  // carries its main set's number ("drop after set 2").
  gymSetNos(sets = []) {
    const no = new Map();
    let n = 0;
    return (sets || []).map((s) => {
      if (s.drop_of != null) return { n: no.get(s.drop_of) ?? n, drop: true };
      n += 1;
      no.set(s.id, n);
      return { n, drop: false };
    });
  },
  // The set a new one of `weight` would be a drop of, or null: the lift's last main set in this
  // workout, when the backend takes drops (`on`), the weight is lower than that set's, and the
  // lift's previous set was logged at most 90 seconds ago (`sinceMs`; null when not known). A
  // main set Sol refused has no drops.
  gymDropParent(sets = [], weight, sinceMs, on = true) {
    if (!on || sinceMs == null || !(sinceMs >= 0) || sinceMs > solAppLogic.GYM_DROP_WINDOW_MS) return null;
    const main = solAppLogic.gymLastMain(sets);
    return main && !main.failed && Number(weight) < Number(main.weight) ? main : null;
  },
  // Several sets typed on one line ([{ w, r }]): each lighter one directly after a heavier one is
  // a drop of the main set before it (25, 20, 15: two drops of the 25). One entry per set: null
  // for a main set, the index of its main set in the list, or -1 for the first set when it is a
  // drop of the lift's last main set already in the workout (`first`, by gymDropParent).
  gymLineDrops(list = [], first = false, on = true) {
    let main = -1;
    return (list || []).map((x, i) => {
      const drop = on && (i ? Number(x.w) < Number(list[i - 1].w) : Boolean(first));
      if (!drop) main = i;
      return drop ? main : null;
    });
  },
  // The id a queued set's main set has on screen: "tmp-<key>" while that set is queued too, the
  // id Sol gave it once sent (`ids`: key -> id, panel/gym.js _gymSetIds), else the id it named.
  // Null for an ordinary set, and when the main set was refused (the drop goes as an ordinary set).
  gymQueueParent(entry, queue = [], ids = null) {
    if (entry?.drop_of_key) {
      const p = (queue || []).find((x) => x && x.key === entry.drop_of_key);
      if (p) return p.state === "failed" ? null : `tmp-${p.key}`;
      return ids?.get?.(entry.drop_of_key) ?? null;
    }
    return entry?.drop_of ?? null;
  },
  // A lift's drop line (Explorer's lift page, through gym-stats.js dropTrend), from its drop
  // points (oldest first): the newest drop, and against the latest earlier one with the same two
  // weights the change in reps.
  // { last, prev, change } (prev and change null without one), or null without drop points.
  gymDropTrend(points = []) {
    const pts = (points || []).filter((p) => p && p.weight != null);
    if (!pts.length) return null;
    const last = pts[pts.length - 1];
    const prev =
      [...pts.slice(0, -1)]
        .reverse()
        .find(
          (p) =>
            Number(p.weight) === Number(last.weight) && Number(p.from_weight) === Number(last.from_weight),
        ) || null;
    return { last, prev, change: prev ? (Number(last.reps) || 0) - (Number(prev.reps) || 0) : null };
  },
  // Muscle load from sets: each set gives 1 to every primary muscle and 0.5 to every secondary
  // one (the plan's rule; the server sends the same as muscle_load). A drop is part of its main
  // set, so main sets are counted.
  gymLoad(exercises = []) {
    const out = {};
    for (const e of exercises || []) {
      const n = solAppLogic.gymMainSets(e.sets).length;
      if (!n) continue;
      for (const m of e.exercise?.primary || []) out[m] = (out[m] || 0) + n;
      for (const m of e.exercise?.secondary || []) out[m] = (out[m] || 0) + n * 0.5;
    }
    return out;
  },
  // Heat level 1 to 5 per muscle; 0 or missing is no level. scale "rel" (reports over weeks):
  // relative to the most-loaded muscle. scale "abs" (one workout and its summary): fixed
  // steps on weighted sets (GYM_HEAT_STEPS: 1, 3, 5, 8, 12; a helper muscle's set counts half),
  // so one set is pale, not the darkest colour. Anything worked at all is at least level 1.
  GYM_HEAT_STEPS: [1, 3, 5, 8, 12],
  gymHeat(load = {}, scale = "rel") {
    const out = {};
    if (scale === "abs") {
      const steps = solAppLogic.GYM_HEAT_STEPS;
      for (const [m, v] of Object.entries(load || {})) {
        const n = Number(v) || 0;
        if (n > 0) out[m] = Math.max(1, steps.filter((s) => n >= s).length);
      }
      return out;
    }
    const max = Math.max(
      0,
      ...Object.values(load || {})
        .map(Number)
        .filter(Number.isFinite),
    );
    if (!max) return out;
    for (const [m, v] of Object.entries(load))
      if (v > 0) out[m] = Math.max(1, Math.min(5, Math.ceil((5 * v) / max)));
    return out;
  },
  // Sets per muscle split by role: `main` counts sets where it is a primary muscle,
  // `help` sets where it is a secondary one. Whole numbers, never the ½-weighted load.
  gymLoadSplit(exercises = []) {
    const out = {};
    for (const e of exercises || []) {
      const n = solAppLogic.gymMainSets(e.sets).length;
      if (!n) continue;
      for (const m of e.exercise?.primary || []) (out[m] ||= { main: 0, help: 0 }).main += n;
      for (const m of e.exercise?.secondary || []) (out[m] ||= { main: 0, help: 0 }).help += n;
    }
    return out;
  },
  // "4 sets", "1 set", "4 sets +2 helping", "2 helping" for a { main, help } split.
  gymSetsText(x) {
    const main = Math.round(Number(x?.main) || 0);
    const help = Math.round(Number(x?.help) || 0);
    const a = main ? `${main} set${main === 1 ? "" : "s"}` : "";
    const b = help ? `${a ? "+" : ""}${help} helping` : "";
    return [a, b].filter(Boolean).join(" ") || "not worked";
  },
  // Muscles by load, most first (ties by the vocabulary's order), without zeros.
  gymRanked(load = {}, n = Infinity) {
    const order = solAppLogic.GYM_MUSCLES;
    return Object.entries(load || {})
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]))
      .slice(0, n)
      .map(([muscle, value]) => ({ muscle, value }));
  },
  // The area an exercise belongs to among `areas` (a list of area ids): the first whose muscles
  // include one of its primary muscles; null when none does.
  gymExerciseArea(exercise, areaIds = [], areas = null) {
    const prim = new Set(exercise?.primary || []);
    return areaIds.find((a) => solAppLogic.gymAreaMuscles(a, areas).some((m) => prim.has(m))) || null;
  },
  // The workout screen's slots: one per exercise the focus asks for ("Chest 1 of 2"), filled in
  // order by the workout's exercises. `entries` are { exercise, sets, area? } (area: the slot the
  // user tapped when it was added, kept on the phone); an entry that fits no open slot is extra.
  gymSlots(focus = [], entries = [], areas = null) {
    const slots = [];
    for (const f of focus || [])
      for (let i = 0; i < (f?.exercises || 0); i++)
        slots.push({ area: f.area, index: i + 1, of: f.exercises, entry: null });
    const ids = [...new Set(slots.map((s) => s.area))];
    const extra = [];
    for (const e of entries || []) {
      const want =
        e.area && ids.includes(e.area) ? e.area : solAppLogic.gymExerciseArea(e.exercise, ids, areas);
      const slot = slots.find((s) => !s.entry && s.area === want) || null;
      if (slot) slot.entry = e;
      else extra.push(e);
    }
    return { slots, extra };
  },
  // A weight after a step, never below 0, kept to quarter pounds.
  gymStep(value, delta, { min = 0, max = 2000 } = {}) {
    const v = (Number(value) || 0) + delta;
    return Math.round(Math.max(min, Math.min(max, v)) * 4) / 4;
  },
  // "185", "92.5": a weight without trailing zeros.
  gymW(value) {
    const n = Number(value) || 0;
    return String(Math.round(n * 100) / 100);
  },
  // A typed or spoken set line matched against the exercise catalog: { exercise, w, r, sets } or
  // null. Accepts gymParse's forms ("bench 185 for 5", "squat 225 x 5 x 3") and bodyweight lines
  // without a weight ("pull ups for 10", "dips x 12"). The words are matched to the catalog by
  // short names (GYM_ALIASES), then by every word of the line appearing in a name; ties go to the
  // shorter name, so "bench" is Bench press rather than Incline bench press. Short lines that a
  // newer catalog lift would win on length (dead, lat, lunge, sumo, calf, front raise, ...) are
  // pinned to the lift they meant before, so adding lifts never changes what a typed line logs.
  GYM_ALIASES: {
    bench: "barbell bench press",
    "bench press": "barbell bench press",
    "incline bench": "incline barbell bench press",
    ohp: "barbell overhead press",
    "overhead press": "barbell overhead press",
    "military press": "barbell overhead press",
    rdl: "romanian deadlift",
    squat: "back squat",
    squats: "back squat",
    deadlift: "deadlift",
    deadlifts: "deadlift",
    row: "barbell row",
    rows: "barbell row",
    pullups: "pull-up",
    "pull ups": "pull-up",
    "pull up": "pull-up",
    chinups: "chin-up",
    "chin ups": "chin-up",
    "chin up": "chin-up",
    dips: "chest dip",
    dip: "chest dip",
    curl: "barbell curl",
    curls: "barbell curl",
    pushdown: "triceps pushdown",
    pushdowns: "triceps pushdown",
    "lat pulldown": "lat pulldown",
    pulldown: "lat pulldown",
    "leg press": "leg press",
    "calf raise": "standing calf raise",
    "calf raises": "standing calf raise",
    "lateral raise": "dumbbell lateral raise",
    "lateral raises": "dumbbell lateral raise",
    laterals: "dumbbell lateral raise",
    "hip thrust": "barbell hip thrust",
    "hip thrusts": "barbell hip thrust",
    shrugs: "barbell shrug",
    shrug: "barbell shrug",
    dead: "deadlift",
    lat: "lat pulldown",
    lunge: "reverse lunge",
    sumo: "sumo deadlift",
    calf: "seated calf raise",
    "front raise": "dumbbell front raise",
    adduction: "hip adduction machine",
    "hip adduction": "hip adduction machine",
    "triceps extension": "overhead cable triceps extension",
    "tricep extension": "overhead cable triceps extension",
    "tri ext": "overhead cable triceps extension",
    "dumbbell triceps extension": "overhead dumbbell triceps extension",
    rope: "rope pushdown",
    "trap bar": "trap bar deadlift",
    "hex bar": "trap bar deadlift",
    spider: "spider curl",
  },
  // `prefer`: exercise ids that win a tie (the workout's own, then the day's areas).
  // More forms, besides the ones above: "ohp 95 5" (weight then reps), "bench 185" (the reps come
  // from `opts.reps`, the steppers; null without them), "bench 185x5 185x5 175x8" (several sets,
  // each its own weight and reps) and "bw" / "bodyweight" for weight 0 ("dips bw 12",
  // "pull ups bodyweight for 8"). The answer keeps { exercise, w, r, sets } (the first set and how
  // many) and adds `list`, every set to log in order ([{ w, r }]).
  gymMatch(line, catalog = [], prefer = [], opts = {}) {
    let text = String(line || "")
      .toLowerCase()
      .replace(/,/g, " ")
      .replace(/×/g, "x")
      .replace(/\s+/g, " ")
      .trim();
    // "bw" said is a weight of 0 on purpose; a unit says the number is a weight.
    const bw = /\b(?:body ?weight|bw)\b/.test(text);
    text = text
      .replace(/\b(?:body ?weight|bw)\b/g, "0")
      .replace(/\s+/g, " ")
      .trim();
    const unit = /\d\s*(?:lbs?|pounds?)\b/.test(text);
    const num = "(\\d+(?:\\.\\d+)?)";
    // One set that may be sets × reps or a slip ("5x5", "3x10", "12 12"): a weight of 10 or
    // less with no unit (not "bw"), or a weight equal to the reps. It is shown before it is
    // logged (`ask`), like a line of several sets. Only for a line with no lift name.
    const ask = (list) =>
      list.length === 1 &&
      !unit &&
      ((list[0].w <= 10 && !(bw && list[0].w === 0)) || list[0].w === list[0].r);
    // No lift named: the sets go to `opts.open`, the lift open in the logging dock, but only when
    // the line is nothing but sets ("185x5", "185 lb x 5", "185 5", "185 for 5", "bw 12",
    // "185x5 175x8", "135 x 5 x 3" = three sets). A line that starts with a number and has any
    // other word ("5x5 squat", "3x10 curls") is refused, never read as a lift's name, and so is a
    // bare number ("185", "10"). A set over 100 reps is refused too: "2 x 185 x 5" is another
    // notation, not 2 lb for 185 reps.
    if (/^\d/.test(text)) {
      if (!opts?.open?.id) return null;
      const one = `${num}\\s*(?:lbs?|pounds?)?\\s*(?:x|for|\\s)\\s*(\\d+)(?:\\s*reps?)?`;
      const many = `${one}(?:\\s+${one})*`;
      const whole = text.match(new RegExp(`^(${many})(?:\\s*x\\s*(\\d+)|\\s+(\\d+)\\s*sets?)?$`));
      if (!whole) return null;
      const sets = [...whole[1].matchAll(new RegExp(one, "g"))].map((x) => ({
        w: Number(x[1]),
        r: Number(x[2]),
      }));
      const times = Number(whole[whole.length - 2] || whole[whole.length - 1] || 1);
      if (!sets.length || (times > 1 && sets.length > 1) || times > 20) return null;
      const list = times > 1 ? Array.from({ length: times }, () => ({ ...sets[0] })) : sets;
      if (list.length > 20 || list.some((x) => !(x.r > 0) || x.r > 100 || x.w > 2000)) return null;
      return {
        exercise: opts.open,
        w: list[0].w,
        r: list[0].r,
        sets: list.length,
        list,
        ...(ask(list) ? { ask: true } : {}),
      };
    }
    let p = null;
    // Several sets: two or more "W x R" after the name, apart from each other ("60x10x3" is
    // one set of 60 × 10, three times, never "60x1" and "0x3").
    const wr = `\\d+(?:\\.\\d+)?\\s*(?:lbs?)?\\s*x\\s*\\d+`;
    const multi = text.match(new RegExp(`^([a-z][a-z -]*?)\\s+(${wr}(?:\\s+${wr})+)$`));
    if (multi) {
      const list = [...multi[2].matchAll(/(\d+(?:\.\d+)?)\s*(?:lbs?)?\s*x\s*(\d+)/g)].map((x) => ({
        w: Number(x[1]),
        r: Number(x[2]),
      }));
      p = { name: multi[1], w: list[0].w, r: list[0].r, sets: list.length, list };
    }
    // gymParse reads the start of a line; here the whole line must be read, so "bench 185x5x3x2"
    // is refused rather than logged as three sets with the "x2" dropped.
    if (!p) {
      const q = solAppLogic.gymParse(text);
      const tail =
        /^[a-z][a-z ]*?\s+\d+(?:\.\d+)?\s*(?:lbs?|pounds?)?\s*(?:for|x|times|by)\s*\d+(?:\s*(?:reps?))?(?:\s*(?:x|for|by)?\s*\d+\s*sets?|\s*x\s*\d+)?$/;
      if (q && tail.test(text)) p = q;
    }
    if (!p) {
      const m = text.match(
        /^([a-z][a-z -]*?)\s*(?:for|x|times)\s*(\d+)(?:\s*reps?)?(?:\s*(?:x|for|by)?\s*(\d+)\s*sets?|\s*x\s*(\d+))?$/,
      );
      // No weight typed ("pull ups for 10"): bodyweight, nothing to ask about.
      if (m) p = { name: m[1], w: 0, r: Number(m[2]), sets: Number(m[3] || m[4] || 1), noWeight: true };
    }
    if (!p) {
      // "ohp 95 5": weight, then reps.
      const m = text.match(
        new RegExp(`^([a-z][a-z -]*?)\\s+${num}\\s*(?:lbs?|pounds?)?\\s+(\\d+)(?:\\s*reps?)?$`),
      );
      if (m) p = { name: m[1], w: Number(m[2]), r: Number(m[3]), sets: 1 };
    }
    if (!p) {
      // "bench 185": the reps from the steppers.
      const m = text.match(new RegExp(`^([a-z][a-z -]*?)\\s+${num}\\s*(?:lbs?|pounds?)?$`));
      const r = Math.round(Number(opts?.reps));
      // `opts.repsFor(exercise)` instead: the named lift's own reps (decided once it is
      // matched), for the workout's overview, where no stepper is on screen.
      if (m && r > 0) p = { name: m[1], w: Number(m[2]), r, sets: 1 };
      else if (m && typeof opts?.repsFor === "function")
        p = { name: m[1], w: Number(m[2]), r: null, sets: 1, repsFor: true };
    }
    if (!p) return null;
    p.list ||= Array.from({ length: Math.min(20, Math.max(1, p.sets || 1)) }, () => ({ w: p.w, r: p.r }));
    const said = p.name.toLowerCase().replace(/-/g, " ").trim();
    const norm = (s) =>
      String(s || "")
        .toLowerCase()
        .replace(/-/g, " ");
    const list = (catalog || []).filter((e) => e && e.name);
    const alias = solAppLogic.GYM_ALIASES[said] || solAppLogic.GYM_ALIASES[said.replace(/s$/, "")];
    const short = {
      db: "dumbbell",
      dbs: "dumbbell",
      bb: "barbell",
      kb: "kettlebell",
      ext: "extension",
      tri: "tricep",
      bi: "bicep",
    };
    const rank = (e) => {
      const i = (prefer || []).indexOf(e.id);
      return i < 0 ? Infinity : i;
    };
    // Every word in a name (short forms spelled out), ties to the preferred, then the shortest.
    const fuzzy = (phrase) => {
      const words = phrase
        .split(" ")
        .filter(Boolean)
        .map((w) => (short[w] || w).replace(/s$/, ""));
      const fits = list.filter((e) => words.every((w) => norm(e.name).includes(w)));
      fits.sort(
        (a, b) => (rank(a) === rank(b) ? 0 : rank(a) < rank(b) ? -1 : 1) || a.name.length - b.name.length,
      );
      return fits[0] || null;
    };
    const best =
      (alias && list.find((e) => norm(e.name) === norm(alias))) ||
      list.find((e) => norm(e.name) === said) ||
      (alias && fuzzy(norm(alias))) ||
      fuzzy(said);
    if (best && p.repsFor) {
      const r = Math.round(Number(opts.repsFor(best)));
      if (!(r > 0)) return null;
      p.r = r;
      p.list = [{ w: p.w, r }];
    }
    // The same limits as a line for the open lift: at most 20 sets, 100 reps, 2000 lb.
    if (!best || p.sets > 20 || p.list.some((x) => !(x.r > 0) || x.r > 100 || x.w > 2000)) return null;
    // A named line logs at once, without the extra step (`ask` is for the open lift only).
    return { exercise: best, w: p.w, r: p.r, sets: p.list.length, list: p.list };
  },
  // The day cards' order: the suggested next day first, then the rotation onward from it, then
  // the days that are out of the rotation.
  gymDayOrder(dayTypes = [], nextId = null) {
    const days = [...(dayTypes || [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    const rot = days.filter((d) => d.in_rotation !== false);
    const at = Math.max(
      0,
      rot.findIndex((d) => d.id === nextId),
    );
    return [...rot.slice(at), ...rot.slice(0, at), ...days.filter((d) => d.in_rotation === false)];
  },
  // The id of the set a gym_set_add created, from the workout as Sol last answered before
  // it was sent (`before`) and its answer (`after`, the whole workout). Sol's answer doesn't name
  // the key, so the id is given only when it is certain: the same workout, exactly ONE set in the
  // answer that wasn't there before, and it has the entry's lift, weight and reps (each side for
  // one side at a time). Anything else (a resend whose first try had landed, someone else's set
  // meanwhile) is null: the caller then never deletes by guesswork.
  gymSetFor(before, after, entry) {
    if (!before?.id || !after?.id || before.id !== after.id || !entry) return null;
    const flat = (w) =>
      (w.exercises || []).flatMap((e) =>
        (e.sets || []).map((s) => ({ ...s, exercise_id: s.exercise_id ?? e.exercise?.id })),
      );
    const had = new Set(flat(before).map((s) => s.id));
    const fresh = flat(after).filter((s) => s.id != null && !had.has(s.id));
    if (fresh.length !== 1) return null;
    const s = fresh[0];
    const got = solAppLogic.gymSides(s);
    const want = solAppLogic.gymSides(entry);
    const reps = want
      ? Boolean(got) && got[0] === want[0] && got[1] === want[1]
      : !got && Number(s.reps) === Number(entry.reps);
    return s.exercise_id === entry.exercise_id && Number(s.weight) === Number(entry.weight) && reps
      ? s.id
      : null;
  },
  // The dock's lift once the card of `removed` is gone, from the cards (`entries`, in
  // order), the exercise ids of the sets still queued (oldest first) and the lift this phone last
  // logged to: the newest queued set's lift, else `logged`, else the lift with Sol's highest set
  // position, else the first card left. Null when no card is left.
  gymCurAfter(entries = [], removed = null, queued = [], logged = null) {
    const left = (entries || []).filter((e) => e?.exercise?.id && e.exercise.id !== removed);
    const has = (id) => id != null && id !== removed && left.some((e) => e.exercise.id === id);
    const q = (queued || []).filter(has);
    if (q.length) return q[q.length - 1];
    if (has(logged)) return logged;
    let best = null;
    for (const e of left)
      for (const x of e.sets || [])
        if (!String(x.id).startsWith("tmp-") && (best == null || (Number(x.position) || 0) > best.pos))
          best = { id: e.exercise.id, pos: Number(x.position) || 0 };
    return best?.id ?? left[0]?.exercise.id ?? null;
  },
  // A workout with the phone's not-yet-confirmed changes on top (the workout screen draws this):
  // ops are { op: "add", set: { id, exercise_id, weight, reps, reps_left, reps_right }, exercise }
  // | { op: "update", id, weight, reps, reps_left?, reps_right? } | { op: "delete", id }. An
  // update that has reps_left replaces both sides (null makes it an ordinary set). Drop sets
  // An added set may carry `drop_of`, an update that has `drop_of` attaches the set to
  // that main set (null: an ordinary set again), and deleting a main set removes its drops. Each
  // lift's sets are grouped as Sol orders them (gymGroup). Totals are worked out again from the
  // sets; set_count counts main sets, as Sol does.
  gymApply(workout, ops = []) {
    if (!workout) return workout;
    if (!ops?.length) return workout;
    const w = {
      ...workout,
      exercises: (workout.exercises || []).map((e) => ({ ...e, sets: [...(e.sets || [])] })),
    };
    for (const o of ops) {
      if (o.op === "add") {
        let e = w.exercises.find((x) => x.exercise?.id === o.set.exercise_id);
        if (!e) {
          e = {
            exercise: o.exercise || { id: o.set.exercise_id, name: "Exercise", primary: [], secondary: [] },
            sets: [],
          };
          w.exercises.push(e);
        }
        e.sets.push({ ...o.set, position: e.sets.length + 1, pending: true });
      } else {
        for (const e of w.exercises) {
          const i = e.sets.findIndex((s) => s.id === o.id);
          if (i < 0) continue;
          if (o.op === "delete") e.sets = e.sets.filter((s) => s.id !== o.id && s.drop_of !== o.id);
          else {
            const sides =
              "reps_left" in o ? { reps_left: o.reps_left ?? null, reps_right: o.reps_right ?? null } : {};
            const drop = "drop_of" in o ? { drop_of: o.drop_of ?? null } : {};
            e.sets[i] = {
              ...e.sets[i],
              weight: o.weight ?? e.sets[i].weight,
              reps: o.reps ?? e.sets[i].reps,
              ...sides,
              ...drop,
              pending: true,
            };
          }
        }
      }
    }
    w.exercises = w.exercises.filter((e) => e.sets.length);
    for (const e of w.exercises) e.sets = solAppLogic.gymGroup(e.sets);
    const sets = w.exercises.flatMap((e) => e.sets);
    w.set_count = solAppLogic.gymMainSets(sets).length;
    w.drop_count = sets.length - w.set_count;
    w.volume = solAppLogic.gymVolume(
      sets.map((s) => ({ w: s.weight, r: s.reps, l: s.reps_left, rr: s.reps_right })),
    );
    w.muscle_load = solAppLogic.gymLoad(w.exercises);
    return w;
  },
  // The Monday that starts the week holding `iso` (a Sol day from the server, so the weekday is
  // the home timezone's, whatever the phone's timezone).
  gymWeekStart(iso) {
    const d = new Date(`${iso}T12:00:00`);
    return solAppLogic.addDays(iso, -((d.getDay() + 6) % 7));
  },
  // This week on the Gym page from the recent workouts (finished ones): the last 7 days.
  gymWeek(recent = [], today) {
    const done = (recent || []).filter((w) => w && w.finished_at && w.habit_day);
    const from = solAppLogic.addDays(today, -6);
    const week = done.filter((w) => w.habit_day >= from && w.habit_day <= today);
    return {
      sessions: week.length,
      volume: week.reduce((n, w) => n + (Number(w.volume) || 0), 0),
      minutes: week.reduce((n, w) => n + (Number(w.minutes) || 0), 0),
      sets: week.reduce((n, w) => n + (Number(w.set_count) || 0), 0),
      days: solAppLogic.gymDays(
        done.map((w) => ({ date: w.habit_day, volume: Number(w.volume) || 0 })),
        today,
      ),
    };
  },
  // Records set on a workout's day for exercises in it (gym_reports records carry a date).
  gymRecordsIn(records = [], workout) {
    if (!workout) return [];
    // `exercise` is an Exercise in the contract; a bare name or exercise_id is accepted too.
    const ids = new Set((workout.exercises || []).flatMap((e) => [e.exercise?.id, e.exercise?.name]));
    return (records || []).filter(
      (r) =>
        r &&
        r.date === workout.habit_day &&
        (ids.has(r.exercise?.id ?? r.exercise_id) ||
          ids.has(typeof r.exercise === "string" ? r.exercise : null)),
    );
  },

  // ---- Gym: rest timer, plates, the offline set queue, stale workouts. -------------------
  // "1:24", "12:05" for a number of seconds.
  gymClock(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  },
  // The rest timer from its start time (ms) and target (s) at `now` (ms): how long so far, the
  // share of the target, and whether the target is reached. The start time is stored, never a
  // countdown, so closing and reopening the sheet (or the app) loses nothing.
  gymRest(startMs, targetSec, nowMs) {
    const target = Math.max(1, Math.round(Number(targetSec) || 120));
    const sec = Math.max(0, Math.floor((Number(nowMs) - Number(startMs)) / 1000));
    return {
      sec,
      text: solAppLogic.gymClock(sec),
      target,
      targetText: solAppLogic.gymClock(target),
      left: target - sec,
      done: sec >= target,
      p: Math.min(1, sec / target),
    };
  },
  // Whether the "Rest done" haptic may still play at `now`: not when the timer fired more than
  // 5 s after its target (the app was in the background; a late buzz means nothing).
  gymRestBuzz(startMs, targetSec, nowMs) {
    const due = Number(startMs) + Math.max(1, Math.round(Number(targetSec) || 120)) * 1000;
    return Number(nowMs) - due <= 5000;
  },
  // A rest target after a −30 s / +30 s chip: 30 s to 10 minutes.
  gymRestTarget(sec, delta = 0) {
    return Math.max(30, Math.min(600, Math.round(((Number(sec) || 120) + delta) / 30) * 30));
  },

  // ---- Gym live. ------------
  // The short line under the lift's name: "Set 3 · 185 × 8", "Drop · 165 × 6", "Set 1 · BW × 12",
  // "Set 2 · 35 × L8 R10". `setNo` is the lift's main-set count including this one.
  gymLiveDetail({ setNo = 0, weight = 0, reps = null, sides = null, drop = false } = {}) {
    const w = Number(weight) > 0 ? solAppLogic.gymW(weight) : "BW";
    const r = sides ? `L${sides[0]} R${sides[1]}` : String(reps ?? "");
    const head = drop ? "Drop" : `Set ${Math.max(1, Number(setNo) || 1)}`;
    return `${head} · ${w} × ${r}`;
  },
  // The fields for the optional script.sol_gym_live (panel/gym-live.js), or null when
  // there is nothing to send. kind "set" (a set logged, rest started) and "rest" (the target
  // changed) need a running rest: { start (ms), target (s) }, and send when rest ends as ISO 8601
  // UTC; "end", "front" and "back" send their kind (and the workout for "end").
  gymLiveFields(kind, { rest = null, exercise = "", detail = "", setsDone = 0, workoutId = null } = {}) {
    if (kind === "front" || kind === "back") return { kind };
    if (kind === "end") return workoutId ? { kind, workout_id: String(workoutId) } : { kind };
    if (kind !== "set" && kind !== "rest") return null;
    const start = Number(rest?.start);
    const target = Math.round(Number(rest?.target));
    if (!Number.isFinite(start) || !(target > 0) || !workoutId) return null;
    return {
      kind,
      rest_end: new Date(start + target * 1000).toISOString(),
      rest_seconds: target,
      exercise: String(exercise || "Exercise").slice(0, 60),
      detail: String(detail || "").slice(0, 60),
      sets_done: Math.max(0, Number(setsDone) || 0),
      workout_id: String(workoutId),
    };
  },
  // Whether a visit's start should jump to the workout in progress. "open", "wait" (the
  // workout isn't known yet: ask again once the data arrives) or "skip" (not this visit).
  // A visit gets one jump, only before the user does anything: a touch, a gesture, typing, a sheet or
  // page on screen, or 10 seconds passing all end the chance (nothing moves under a
  // finger). A workout left behind (gymStale) is the Gym page's "Still going?", not a jump.
  gymAutoOpen({
    known = false,
    active = false,
    stale = false,
    sheet = null,
    typing = false,
    gesture = false,
    touched = false,
    ageMs = 0,
    desktop = false,
    link = false,
  } = {}) {
    if (desktop || link || sheet || typing || gesture || touched || ageMs > 10_000) return "skip";
    if (!known) return "wait";
    if (!active || stale) return "skip";
    return "open";
  },
  // Plates per side for a barbell weight: the heaviest plates first from GYM_PLATES.
  // { bar, side, plates: [45, 25], rest, exact, under } or null for no weight. `rest` is what the
  // plates can't make (2.5 lb steps); `under` means the weight is less than the bar.
  GYM_PLATES: [45, 35, 25, 10, 5, 2.5],
  GYM_BARS: [45, 35, 15],
  gymPlates(total, bar = 45, plates = solAppLogic.GYM_PLATES) {
    const t = Number(total) || 0;
    const b = Number(bar) || 45;
    if (!(t > 0)) return null;
    if (t < b) return { bar: b, side: 0, plates: [], rest: 0, exact: false, under: true };
    let left = Math.round(((t - b) / 2) * 100) / 100;
    const side = left;
    const out = [];
    for (const p of plates) {
      while (left >= p - 1e-9) {
        out.push(p);
        left = Math.round((left - p) * 100) / 100;
      }
    }
    return { bar: b, side, plates: out, rest: left, exact: left < 1e-9, under: false };
  },
  // "185 = 45 + 25 per side", "45 = just the bar", "190 = 45 + 25 per side, +2.5 short".
  gymPlatesText(total, bar = 45) {
    const r = solAppLogic.gymPlates(total, bar);
    if (!r) return "";
    const w = solAppLogic.gymW(total);
    if (r.under) return `${w} is less than the ${solAppLogic.gymW(r.bar)} lb bar`;
    if (!r.plates.length && r.exact) return `${w} = just the bar`;
    const per = r.plates.length
      ? `${r.plates.map((p) => solAppLogic.gymW(p)).join(" + ")} per side`
      : "no plates";
    return `${w} = ${per}${r.exact ? "" : `, ${solAppLogic.gymW(r.rest * 2)} lb short`}`;
  },
  // What a failed set add means for the queued set: "refused" only for a KNOWN refusal by
  // Sol (the set would fail again): Home Assistant's schema error (invalid_format), "a workout is
  // already in progress" (gym_workout_active), or the integration's sol_habits_api_error carrying
  // a 4xx-type message from the Habit API (api_client.py passes FastAPI's detail on: "workout
  // not found", "exercise not found", "an exercise with that name already exists", "... can't be
  // ...", "only your own ...", a validation list "weight: Input should be ..."). Everything else,
  // above all "Habit service is temporarily unavailable" (the integration's 503 for timeouts and
  // connection errors), Home Assistant's "Connection lost", the app's own timeout and anything
  // unknown, is "retry": the set waits and is sent again with the same key.
  gymSendError(error) {
    if (!error) return "retry";
    const code = error.code;
    if (code === "invalid_format" || code === "gym_workout_active") return "refused";
    const text = `${error.message || error.error || (typeof error === "string" ? error : "")}`;
    if (
      code === "sol_habits_api_error" &&
      !/temporarily unavailable|request failed|timed? ?out|unavailable/i.test(text)
    ) {
      if (
        /\bnot found\b|no longer exists|already exists|already in progress|can't be|cannot be|only your own|must (?:be|not)|^[a-z_.]+(?:\.[a-z_0-9]+)*: |input should|field required|give the reps/i.test(
          text,
        )
      )
        return "refused";
    }
    return "retry";
  },
  // Backoff between automatic resends: 5 s, 10 s, 20 s, 40 s, then a minute.
  gymBackoff(tries = 0) {
    return Math.min(60_000, 5_000 * 2 ** Math.max(0, tries));
  },
  // Two copies of the queue (this app's and what another open copy saved) as one, by key: this
  // copy's entries first in their order, then the other's new ones by time; a key in `dropped`
  // (sent or discarded here) never comes back.
  gymQueueMerge(mine = [], stored = [], dropped = null) {
    const gone = dropped instanceof Set ? dropped : new Set(dropped || []);
    const out = (mine || []).filter((e) => e && e.key && !gone.has(e.key));
    const have = new Set(out.map((e) => e.key));
    const extra = (stored || []).filter((e) => e && e.key && !have.has(e.key) && !gone.has(e.key));
    return [...out, ...extra].sort((x, y) => (Number(x.at) || 0) - (Number(y.at) || 0));
  },
  // The set queue: entries { key, workout, exercise_id, weight, reps, reps_left,
  // reps_right (null unless one side at a time), drop_of_key, drop_of (a drop names its
  // main set by that set's key, or by its id when this phone no longer knows the key; either is
  // sent with the add), state }. Adding keeps
  // the order and never holds a key twice; `gymQueueFor` is one workout's entries in order.
  gymQueueAdd(queue = [], entry) {
    if (!entry?.key) return [...(queue || [])];
    const list = (queue || []).filter((e) => e && e.key !== entry.key);
    const at = (queue || []).findIndex((e) => e && e.key === entry.key);
    if (at >= 0) list.splice(at, 0, { ...queue[at], ...entry });
    else list.push(entry);
    return list;
  },
  gymQueueDrop(queue = [], key) {
    return (queue || []).filter((e) => e && e.key !== key);
  },
  gymQueueFor(queue = [], workoutId) {
    return (queue || []).filter((e) => e && e.workout === workoutId);
  },
  // On app open: entries for the workout still in progress stay (they are sent again with their
  // own keys, which the server answers idempotently); the rest belong to a workout that is gone
  // or finished. { keep, dropped }.
  gymQueueClean(queue = [], activeId = null) {
    const keep = [];
    const dropped = [];
    for (const e of queue || []) {
      if (!e || !e.key) continue;
      (activeId && e.workout === activeId ? keep : dropped).push(e);
    }
    return { keep, dropped };
  },
  // The queue as kept in localStorage, and back. Only a refusal is remembered as a state; the
  // rest comes back "waiting" (what was sending is unconfirmed). One-side sets keep both sides,
  // so a set that waits through a reload is still sent as L and R, never as a plain set.
  gymQueueStore(queue = []) {
    return (queue || [])
      .filter((e) => e && e.key && e.workout)
      .map(
        ({
          key,
          workout,
          exercise_id,
          weight,
          reps,
          reps_left,
          reps_right,
          drop_of_key,
          drop_of,
          exercise,
          at,
          state,
          folded,
        }) => ({
          key,
          workout,
          exercise_id,
          weight,
          reps,
          ...(reps_left != null && reps_right != null ? { reps_left, reps_right } : {}),
          ...(drop_of_key ? { drop_of_key } : drop_of != null ? { drop_of } : {}),
          exercise,
          at,
          ...(state === "failed" ? { state } : {}),
          ...(folded ? { folded: true } : {}),
        }),
      );
  },
  gymQueueRestore(saved) {
    return (Array.isArray(saved) ? saved : [])
      .filter((e) => e && e.key && e.workout)
      .map((e) => ({
        ...e,
        reps_left: e.reps_left ?? null,
        reps_right: e.reps_right ?? null,
        drop_of_key: e.drop_of_key || null,
        drop_of: e.drop_of ?? null,
        state: e.state === "failed" ? "failed" : "waiting",
      }));
  },
  // A workout in progress that looks left behind: nothing done for 3 hours, or started on
  // an earlier Sol day. "Done" is the newest of the server's `last_set_at`, the phone's own last
  // set (`lastSetAt`), a Reopen (`reopenedAt`: a reopen is activity) and the start. A reopened
  // workout is never stale for the day (the user reopened an old one on purpose).
  // { stale, reason: "idle" | "day" }.
  gymStale(workout, { now = Date.now(), today = null, lastSetAt = null, reopenedAt = null } = {}) {
    if (!workout || workout.finished_at) return { stale: false, reason: null };
    const times = [workout.last_set_at, lastSetAt, reopenedAt, workout.started_at]
      .map((x) => (typeof x === "number" ? x : Date.parse(x || "")))
      .filter(Number.isFinite);
    if (!reopenedAt && today && workout.habit_day && workout.habit_day < today)
      return { stale: true, reason: "day" };
    const last = times.length ? Math.max(...times) : NaN;
    if (Number.isFinite(last) && now - last >= 3 * 3600_000) return { stale: true, reason: "idle" };
    return { stale: false, reason: null };
  },
  // The phone's slot picks rebuilt from a workout's exercise order (after Reopen): each
  // exercise in the slot it fills for the day's focus ({ id, area, ex }), extras with no area.
  gymPicksFrom(workout, focus = [], areas = null) {
    const entries = (workout?.exercises || [])
      .filter((e) => e?.exercise?.id)
      .map((e) => ({ exercise: e.exercise, sets: e.sets || [], area: null }));
    const { slots } = solAppLogic.gymSlots(focus, entries, areas);
    const areaOf = new Map(slots.filter((s) => s.entry).map((s) => [s.entry.exercise.id, s.area]));
    return entries.map((e) => ({
      id: e.exercise.id,
      area: areaOf.get(e.exercise.id) || null,
      ex: {
        id: e.exercise.id,
        name: e.exercise.name,
        primary: e.exercise.primary || [],
        secondary: e.exercise.secondary || [],
        equipment: e.exercise.equipment,
      },
    }));
  },
  // Workouts (WorkoutSummary, newest first) grouped by month: [{ key: "2026-11", label, items }].
  gymByMonth(list = []) {
    const out = [];
    for (const w of list || []) {
      if (!w?.habit_day) continue;
      const key = w.habit_day.slice(0, 7);
      let g = out[out.length - 1];
      if (!g || g.key !== key) {
        g = {
          key,
          label: new Date(`${key}-15T12:00:00`).toLocaleDateString("en-US", {
            month: "long",
            year: "numeric",
          }),
          items: [],
        };
        out.push(g);
      }
      g.items.push(w);
    }
    return out;
  },
  // A list of sets as one line: "180×6, 180×6, 175×8" (weight 0 is "BW"; "35×L8 R10" for one
  // side at a time). A drop (`drop` in last_sets, `drop_of` on a workout's set) follows its
  // main set with ↘: "25×6 ↘ 20×7, 25×6"; on its own it is "↘ 20×7".
  gymSetsLine(sets = []) {
    return (sets || [])
      .map(
        (s, i) =>
          `${s.drop || s.drop_of != null ? `${i ? " " : ""}↘ ` : i ? ", " : ""}${Number(s.weight) > 0 ? solAppLogic.gymW(s.weight) : "BW"}×${solAppLogic.gymRepsText(s)}`,
      )
      .join("");
  },

  // ---- Deep work. Pure helpers for panel/deep-work.js.

  // Whole minutes as the Habit API counts a session (`minutes` is floored): 89.6 is 89,
  // so a length, the day's counted time and the bar never disagree. The tiny epsilon keeps a
  // float such as 89.99999999 at 90.
  dwWhole(minutes) {
    return Math.max(0, Math.floor((Number(minutes) || 0) + 1e-6));
  },
  // Minutes in words: "25 min", "1h", "1h 05m" (whole minutes, floored as above).
  dwFmt(minutes) {
    const whole = solAppLogic.dwWhole(minutes);
    const h = Math.floor(whole / 60);
    const m = whole % 60;
    if (h && m) return `${h}h ${String(m).padStart(2, "0")}m`;
    if (h) return `${h}h`;
    return `${m} min`;
  },
  // The same for VoiceOver: "1 hour 5 minutes".
  dwSpoken(minutes) {
    const whole = solAppLogic.dwWhole(minutes);
    const h = Math.floor(whole / 60);
    const m = whole % 60;
    const part = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    return [h ? part(h, "hour") : "", m || !h ? part(m, "minute") : ""].filter(Boolean).join(" ");
  },
  // A running session's clock from its start: "4:09", "42:13", "1:02:13".
  dwClock(startedAt, now = Date.now()) {
    const t = Date.parse(startedAt || "");
    const secs = Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 1000)) : 0;
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const sec = String(secs % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  },
  // Whole minutes since a start (a running session's length on this phone's clock).
  dwElapsed(startedAt, now = Date.now()) {
    const t = Date.parse(startedAt || "");
    return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 60000)) : 0;
  },
  // The day's bar: counted time on a track that ends at the stretch (the A), with the target's
  // place on it. { p, target } as 0 to 1; `reached` "stretch", "target" or "".
  dwBar(day) {
    const counted = solAppLogic.dwWhole(day?.counted_minutes);
    const target = Number(day?.target_minutes) || 0;
    const stretch = Math.max(Number(day?.stretch_minutes) || 0, target, 1);
    return {
      p: Math.max(0, Math.min(1, counted / stretch)),
      target: Math.max(0, Math.min(1, target / stretch)),
      reached: counted >= stretch ? "stretch" : target && counted >= target ? "target" : "",
    };
  },
  // A grade's points as text. Whole points, except when rounding would carry a score over a
  // letter's line (89.9 held under an A reads "89.9", not "90" beside a B+).
  gradePoints(score) {
    const n = Number(score);
    if (score == null || !Number.isFinite(n)) return "";
    const r = Math.round(n);
    return r > n && r % 10 === 0 ? (Math.floor(n * 10) / 10).toFixed(1) : String(r);
  },
  // `local` (a Date) as ISO 8601 with this phone's UTC offset: "2026-11-18T09:10:00-05:00".
  dwIso(local) {
    const d = local instanceof Date ? local : new Date(local);
    const pad = (n) => String(n).padStart(2, "0");
    const off = -d.getTimezoneOffset();
    const sign = off >= 0 ? "+" : "-";
    const a = Math.abs(off);
    return `${solAppLogic.localIso(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
  },
  // "HH:MM" on a habit day, which runs from 4 AM to 4 AM: 01:30 on Nov 18's habit day is Nov 19.
  dwOnDay(day, hhmm) {
    const [h, m] = String(hhmm || "")
      .split(":")
      .map(Number);
    if (!day || !Number.isFinite(h) || !Number.isFinite(m)) return null;
    const date = h < 4 ? solAppLogic.addDays(day, 1) : day;
    const d = new Date(`${date}T12:00:00`);
    d.setHours(h, m, 0, 0);
    return d;
  },
  // The first "HH:MM" after `start` (a Date): an end time picked on a clock face.
  dwAfter(start, hhmm) {
    const [h, m] = String(hhmm || "")
      .split(":")
      .map(Number);
    if (!(start instanceof Date) || !Number.isFinite(h) || !Number.isFinite(m)) return null;
    const d = new Date(start);
    d.setHours(h, m, 0, 0);
    if (d <= start) d.setDate(d.getDate() + 1);
    return d;
  },
  // "HH:MM" of a time for <input type="time">.
  dwHhmm(value) {
    const d = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(d.getTime())) return "";
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  },
  // A start and end picked as clock times, checked as the Habit API checks them. `start` is a
  // Date (or "HH:MM" on `day`), `end` "HH:MM" (the first such time after the start). Answers
  // { started_at, ended_at } as ISO with offset, or { error } in words.
  dwWindow({ day = null, start, end, now = new Date() }) {
    const s = start instanceof Date ? start : solAppLogic.dwOnDay(day, start);
    if (!s) return { error: "Pick when it started." };
    const e = solAppLogic.dwAfter(s, end);
    if (!e) return { error: "Pick when it ended." };
    const limit = now.getTime() + 60_000;
    if (s.getTime() > limit) return { error: "That start is still to come." };
    if (e.getTime() > limit) return { error: "That end is still to come." };
    if (e - s > 12 * 3_600_000) return { error: "A session can be at most 12 hours." };
    return {
      started_at: solAppLogic.dwIso(s),
      ended_at: solAppLogic.dwIso(e),
      minutes: Math.round((e - s) / 60000),
    };
  },
  // "9:10 – 10:50 AM" (one AM/PM when both share it), or "9:10 AM – now" while running.
  dwRange(session) {
    // ICU puts a narrow no-break space before AM; a plain space keeps the split simple.
    const fmt = (iso) =>
      new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
    const a = fmt(session.started_at);
    if (!session.ended_at) return `${a} – now`;
    const b = fmt(session.ended_at);
    const [at, ap] = a.split(" ");
    const [, bp] = b.split(" ");
    return ap === bp ? `${at} – ${b}` : `${a} – ${b}`;
  },
  // One line for a reflected session: "Focus 4/5 · Output 3/5 · Partly finished", or with a
  // checklist "Focus 4/5 · Output 3/5 · 2 of 3 done".
  dwReflectLine(session) {
    if (!session?.reflected) return "";
    const items = solAppLogic.dwItems(session);
    const met = items.length
      ? `${solAppLogic.dwDoneCount(items)} of ${items.length} done`
      : { yes: "Finished it", partly: "Partly finished", no: "Didn't finish" }[session.intention_met] || "";
    return [`Focus ${session.focus_rating}/5`, `Output ${session.productivity_rating}/5`, met]
      .filter(Boolean)
      .join(" · ");
  },
  // ---- Deep work checklists ----------------
  // The most items a session holds and the longest an item may be (the Habit API's limits).
  DW_MAX_ITEMS: 10,
  DW_ITEM_LEN: 120,
  // One item's text as the Habit API stores it: trimmed, runs of spaces made one, cut to 120.
  dwItemClean(text) {
    return String(text ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, solAppLogic.DW_ITEM_LEN)
      .trim();
  },
  // Typed text as items: split on commas (and new lines), each cleaned, empties dropped, at most
  // `room` of them (the list's free places). "problem set 6, email the professor" -> two items.
  dwSplitItems(text, room = solAppLogic.DW_MAX_ITEMS) {
    const out = String(text ?? "")
      .split(/[,\n]/)
      .map((x) => solAppLogic.dwItemClean(x))
      .filter(Boolean);
    return out.slice(0, Math.max(0, room));
  },
  // The items as one intention line, as the Habit API writes it: joined with ", ", cut at an item
  // boundary to 300 characters (the first item alone when even it is too long). Strings or items.
  dwJoinItems(items = [], max = 300) {
    const texts = (items || [])
      .map((x) => solAppLogic.dwItemClean(typeof x === "string" ? x : x?.text))
      .filter(Boolean);
    let out = "";
    for (const t of texts) {
      const next = out ? `${out}, ${t}` : t;
      if (next.length > max) return out || t.slice(0, max);
      out = next;
    }
    return out;
  },
  // A session's items in their order (always a list; older answers have none).
  dwItems(session) {
    const list = Array.isArray(session?.items)
      ? session.items.filter((x) => x && typeof x.text === "string")
      : [];
    return [...list].sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
  },
  dwDoneCount(items = []) {
    return (items || []).filter((x) => x?.done).length;
  },
  // Items still to do.
  dwLeftCount(items = []) {
    return (items || []).filter((x) => x && !x.done).length;
  },
  // What a label says a session was for: the first item "and 2 more", else the intention, else "".
  dwWhat(session) {
    const items = solAppLogic.dwItems(session);
    if (items.length) return `${items[0].text}${items.length > 1 ? ` and ${items.length - 1} more` : ""}`;
    return String(session?.intention || "").trim();
  },
  // The same from a list of texts (a start's items, a recent intention's parts).
  dwFirstMore(texts = []) {
    const list = (texts || []).map((x) => (typeof x === "string" ? x : x?.text)).filter(Boolean);
    if (!list.length) return "";
    return `${list[0]}${list.length > 1 ? ` and ${list.length - 1} more` : ""}`;
  },
  // Yes / partly / no from the ticks (what the Habit API stores beside them): for an older
  // integration that still needs intention_met.
  dwMetFromChecks(checked, total) {
    if (!total) return null;
    if (checked >= total) return "yes";
    return checked > 0 ? "partly" : "no";
  },
  // After a reflection: what happened to the items left unticked. "" when none were left.
  dwLeftLine(items = []) {
    const left = (items || []).filter((x) => x && !x.done);
    if (!left.length) return "";
    const waiting = left.some((x) => x.task_state === "pending" || x.task_state === "failed");
    const n = left.length;
    return waiting
      ? `${n} left, will be added to Vikunja when it's reachable.`
      : `${n} left, added to your Vikunja Inbox.`;
  },
  // "Left from last time" suggestions not already in the list (by their task, or the same words).
  dwFreshSuggestions(suggestions = [], items = []) {
    const tasks = new Set((items || []).map((x) => x?.source_task_id).filter((x) => x != null));
    const words = new Set((items || []).map((x) => solAppLogic.dwItemClean(x?.text).toLowerCase()));
    return (Array.isArray(suggestions) ? suggestions : []).filter(
      (x) =>
        x &&
        solAppLogic.dwItemClean(x.text) &&
        !tasks.has(x.task_id) &&
        !words.has(solAppLogic.dwItemClean(x.text).toLowerCase()),
    );
  },
  // Whether the panel was opened by the reminder's link (?reflect=deep-work), and the query
  // without it, so a reload doesn't open the sheet again.
  // ?list=deep-work is for a notification sent when a session starts: it opens the running session's
  // "add items" sheet. `list` is only set when that link is there.
  dwLink(search = "") {
    const parts = String(search || "")
      .replace(/^\?/, "")
      .split("&")
      .filter(Boolean);
    const reflect = parts.includes("reflect=deep-work");
    const list = parts.includes("list=deep-work");
    const hit = (p) => p === "reflect=deep-work" || p === "list=deep-work";
    if (!reflect && !list) return { reflect: false, search: search || "" };
    // The other parameters are kept exactly as they were written.
    const rest = parts.filter((p) => !hit(p)).join("&");
    const out = { reflect: reflect || list, search: rest ? `?${rest}` : "" };
    if (list && !reflect) out.list = true;
    return out;
  },
  // /sol?perf turns the cold open's timing line on (kept on this phone), /sol?perf=0 off. Null
  // when the address says nothing about it.
  perfFlag(search = "") {
    const hit = String(search || "")
      .replace(/^\?/, "")
      .split("&")
      .find((p) => p === "perf" || /^perf=/.test(p));
    if (hit == null) return null;
    return hit !== "perf=0";
  },
  // The cold open as one line of milliseconds since the page began to load (constants.js
  // SOL_PERF): the loader started, the bundle had run (and how it arrived: bytes on the wire, or
  // from the phone's cache), something was drawn (the saved day, or placeholders), Sol's first
  // answer came back, and the app had drawn it and was free to take a tap. `res` is the browser's
  // own record of the bundle's download, when it has one. A dash for a mark that never came.
  perfLine(m = {}, res = null) {
    const ms = (v) => (Number.isFinite(v) ? String(Math.round(v)) : "–");
    const loader = Number.isFinite(m.loader) ? m.loader : res?.start;
    let how = "";
    if (res) {
      if (!(res.transfer > 0)) how = " (cached)";
      else {
        const kb = `${Math.round(res.transfer / 1024)} KB`;
        const packed = res.encoded > 0 && res.decoded > res.encoded ? " compressed" : "";
        how = ` (${kb}${packed}, ${ms(res.duration)} ms to fetch)`;
      }
    }
    const from = m.paintFrom ? ` ${m.paintFrom}` : "";
    const same = m.answerUnchanged ? " unchanged" : "";
    return `Open, ms: loader ${ms(loader)} · bundle ${ms(m.evaluated)}${how} · first paint ${ms(m.paint)}${from} · answer ${ms(m.answer)}${same} · ready ${ms(m.ready)}`;
  },
  // The Back Tap link, /sol?capture=voice: { voice, search } with the parameter taken out
  // of search so a reload or Back doesn't start another recording. Other capture values are left.
  captureLink(search = "") {
    const parts = String(search || "")
      .replace(/^\?/, "")
      .split("&")
      .filter(Boolean);
    const hit = (p) => p === "capture=voice";
    if (!parts.some(hit)) return { voice: false, search: search || "" };
    const rest = parts.filter((p) => !hit(p)).join("&");
    return { voice: true, search: rest ? `?${rest}` : "" };
  },
  // A session answer (start, reflect, edit, log) put into the day on screen: replaced by id, or
  // added when it belongs to that day; reflections owed follow. Returns a new day object.
  dwPatchSession(day, session) {
    if (!day || !session?.id) return day;
    const min = Number(day.minimum_session_minutes) || 15;
    const mine = session.local_date === day.day;
    let sessions = (day.sessions || []).filter((x) => x.id !== session.id);
    if (mine)
      sessions = [...sessions, session].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
    const owes =
      !session.running &&
      !session.reflected &&
      !session.needs_end_time &&
      (Number(session.minutes) || 0) >= min;
    let needs = (day.needs_reflection || []).filter((x) => x.id !== session.id);
    if (owes) needs = [session, ...needs].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
    const active = session.running
      ? mine || day.active?.id === session.id
        ? session
        : day.active
      : day.active?.id === session.id
        ? null
        : day.active;
    return { ...day, sessions, needs_reflection: needs, active };
  },
  // A deleted session taken off the day on screen.
  dwDropSession(day, id) {
    if (!day) return day;
    return {
      ...day,
      sessions: (day.sessions || []).filter((x) => x.id !== id),
      needs_reflection: (day.needs_reflection || []).filter((x) => x.id !== id),
      active: day.active?.id === id ? null : day.active,
    };
  },
  // "Still working?": a running session older than `after` minutes asks, unless "Yes"
  // was answered for this session less than an hour ago (`snooze`: { id, until } kept on the phone).
  dwStillAsk(active, { now = Date.now(), snooze = null, after = 150 } = {}) {
    if (!active || !active.started_at || active.id === "pending") return false;
    if (solAppLogic.dwElapsed(active.started_at, now) <= after) return false;
    return !(snooze && snooze.id === active.id && Number(snooze.until) > now);
  },
  // Today's evening layout by the clock (20:00 until the 4 AM rollover), used by the
  // deep work card when Today has no frozen answer (_todayLate).
  dwLateHour(now = new Date()) {
    const h = new Date(now).getHours();
    return h >= 20 || h < 4;
  },
  // Plan's small sticker: "50 of 90 min", one short line at any text size.
  dwOfLine(counted, target) {
    const c = solAppLogic.dwWhole(counted);
    const t = solAppLogic.dwWhole(target);
    return `${c} of ${t} min`;
  },
  // Up to `limit` distinct intentions, newest first: the sessions on hand, then the phone's own
  // list (`saved`, newest first). Same words in another case count once.
  dwRecentIntentions(sessions = [], saved = [], limit = 4) {
    const fromSessions = [...sessions]
      .filter((x) => x && typeof x.intention === "string")
      .sort((a, b) => Date.parse(b.started_at || 0) - Date.parse(a.started_at || 0))
      .map((x) => x.intention);
    const out = [];
    const seen = new Set();
    for (const raw of [...fromSessions, ...(Array.isArray(saved) ? saved : [])]) {
      const text = String(raw ?? "").trim();
      const key = text.toLowerCase();
      if (!text || seen.has(key)) continue;
      seen.add(key);
      out.push(text);
      if (out.length >= limit) break;
    }
    return out;
  },
  // The phone's list of intentions with `text` put first (kept to `keep`).
  dwRememberIntention(saved = [], text = "", keep = 8) {
    const t = String(text ?? "").trim();
    const list = (Array.isArray(saved) ? saved : []).map((x) => String(x ?? "").trim()).filter(Boolean);
    if (!t) return list.slice(0, keep);
    return [t, ...list.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, keep);
  },
  // "Log a past session" defaults on today's habit day: an hour ending now (on a 5-minute mark), or
  // where a running session began, never starting before the day's 4 AM (Sol refuses that).
  dwLogDefaults({ day, now = new Date(), runningFrom = Infinity }) {
    const dayStart = solAppLogic.dwOnDay(day, "04:00");
    const cap = Math.min(now.getTime(), runningFrom);
    let end = Math.floor(cap / 300000) * 300000;
    if (dayStart && end <= dayStart.getTime()) end = Math.floor(cap / 60000) * 60000;
    let start = end - 60 * 60000;
    if (dayStart) start = Math.max(start, dayStart.getTime());
    return { start: new Date(start), end: new Date(end) };
  },
  // A clock time as the card says it: "1:00 PM" (a plain space before AM / PM).
  dwAt(value) {
    const d = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(d.getTime())) return "";
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  },
  // Quick ends for the end-time sheet: "At target" (start + target, rounded up to the
  // minute so the session really reaches it), "1 h ago" and "30 min ago" from `upTo` (now, or
  // the end Sol already has, whichever is earlier; "earlier" instead of "ago" when that end is
  // more than two minutes back). Each is on a whole minute, strictly after the start, never after
  // `upTo` or now, and at most 12 hours after the start (Sol's limit, and a clock face can't
  // say more than a day). Answers [{ key, label, hhmm, at }] in the order given, no time twice.
  // `cutoff`: the time Sol stopped a session that was left running (the 4 AM stop). That
  // is no real end, so nothing is measured back from it or from now: only "At target", and only
  // when it falls after the start and no later than the cut-off.
  dwEndChips({ start, now = new Date(), upTo = null, target = 0, cutoff = null }) {
    const s = start instanceof Date ? start : new Date(start);
    const t = now instanceof Date ? now.getTime() : Number(now);
    if (!Number.isFinite(s.getTime()) || !Number.isFinite(t)) return [];
    const cut = cutoff == null ? NaN : new Date(cutoff).getTime();
    if (cutoff != null && !Number.isFinite(cut)) return [];
    const cap = Math.min(t, upTo == null ? t : new Date(upTo).getTime(), cutoff == null ? t : cut);
    const word = t - cap > 2 * 60000 ? "earlier" : "ago";
    const floorMin = (ms) => Math.floor(ms / 60000) * 60000;
    const wanted = [];
    if (Number(target) > 0)
      wanted.push(["target", "At target", Math.ceil((s.getTime() + Number(target) * 60000) / 60000) * 60000]);
    if (cutoff == null)
      wanted.push(
        ["60", `1 h ${word}`, floorMin(cap - 60 * 60000)],
        ["30", `30 min ${word}`, floorMin(cap - 30 * 60000)],
      );
    const out = [];
    for (const [key, label, at] of wanted) {
      if (!(at > s.getTime()) || at > cap || at - s.getTime() > 12 * 3_600_000) continue;
      const hhmm = solAppLogic.dwHhmm(new Date(at));
      if (out.some((c) => c.hhmm === hhmm)) continue;
      out.push({ key, label, hhmm, at: new Date(at) });
    }
    return out;
  },
  // Icon and colour for a grade item. Deep work's outcomes first (running, too_short,
  // unreflected, reflected, not_stopped, none; "open" is any category's time still to come), then
  // the credit as before. Colours are token names.
  gradeItemIcon(item = {}) {
    const by = {
      running: ["mdi:play-circle-outline", "--sol-blue"],
      too_short: ["mdi:timer-sand-empty", "--sol-muted"],
      unreflected: ["mdi:comment-question-outline", "--sol-warn"],
      not_stopped: ["mdi:alert-circle-outline", "--sol-bad"],
      open: ["mdi:progress-clock", "--sol-muted"],
    }[item.outcome];
    if (by) return { icon: by[0], color: by[1] };
    const c = item.credit;
    if (c == null) return { icon: "mdi:minus-circle-outline", color: "--sol-muted" };
    if (c >= 1) return { icon: "mdi:check-circle", color: "--sol-good" };
    if (c > 0) return { icon: "mdi:circle-half-full", color: "--sol-warn" };
    return { icon: "mdi:close-circle", color: "--sol-bad" };
  },
  // ---- Finance (panel/finance.js) ----
  // Only an https:// link is drawn as a link (a stored javascript: or http: one is not).
  httpsLink(link) {
    return typeof link === "string" && /^https:\/\/\S+$/.test(link);
  },
  // Cents as dollars: "$12", "$12.50", "$1,204.05". Whole dollars drop the ".00".
  fnMoney(cents) {
    const n = Math.round(Number(cents) || 0);
    const whole = Math.floor(Math.abs(n) / 100).toLocaleString("en-US");
    const rest = Math.abs(n) % 100;
    return `${n < 0 ? "−" : ""}$${whole}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
  },
  // Whole dollars for a summary figure: "$5,251",
  // "−$12" (rounded half away from zero, so a figure never shows cents it hides).
  fnDollars(cents) {
    const n = Math.round(Number(cents) || 0);
    const whole = Math.round(Math.abs(n) / 100);
    return `${n < 0 && whole ? "−" : ""}$${whole.toLocaleString("en-US")}`;
  },
  // An account's kind for its row: "Checking", "Savings", "Credit card", or Sure's type in words.
  fnKind(account) {
    const sub = String(account?.subtype || "").toLowerCase();
    const known = {
      checking: "Checking",
      savings: "Savings",
      hsa: "HSA",
      cd: "CD",
      money_market: "Money market",
    };
    if (known[sub]) return known[sub];
    const type = String(account?.account_type || "").toLowerCase();
    const kinds = {
      credit_card: "Credit card",
      depository: "Bank account",
      loan: "Loan",
      investment: "Investments",
      crypto: "Crypto",
      property: "Property",
      vehicle: "Vehicle",
      other_asset: "Other",
      other_liability: "Other",
    };
    return kinds[type] || "";
  },
  // How long ago, for "Updated …": "just now", "12 min ago", "3 h ago", "yesterday", "Dec 8".
  fnAgo(iso, nowMs) {
    const at = Date.parse(iso || "");
    if (!Number.isFinite(at)) return "";
    const mins = Math.max(0, Math.floor((nowMs - at) / 60_000));
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours} h ago`;
    if (hours < 48) return "yesterday";
    return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  },
  // The Balances card's second line: when Sure last synced the banks, or why the numbers are old.
  fnUpdated(data, nowMs) {
    if (!data) return "";
    if (data.stale) {
      const ago = solAppLogic.fnAgo(data.fetched_at, nowMs);
      return ago ? `Sure didn't answer · numbers from ${ago}` : "Sure didn't answer";
    }
    if (data.sync_state === "running") return "Syncing your banks now";
    const ago = solAppLogic.fnAgo(data.synced_at, nowMs);
    if (data.sync_state === "failed") return ago ? `Last bank sync failed ${ago}` : "Last bank sync failed";
    return ago ? `Banks synced ${ago}` : "Not synced yet";
  },
  // ---- Money analytics (panel/finance-analytics.js) ----------------------------------
  // Categories past the seventh share one "Other" colour: a chart never gets a generated hue.
  FA_SLOTS: 7,
  // Each category's colour slot (1..7, or 0 for Other) from the answer's order (largest total
  // first), so a filter never repaints the rest.
  faSlots(categories) {
    const out = {};
    (categories || []).forEach((c, i) => {
      out[c.key] = i < solAppLogic.FA_SLOTS ? i + 1 : 0;
    });
    return out;
  },
  // "$1,234" for a figure; "$1.2k" on an axis.
  faShort(cents) {
    const d = Math.round((Number(cents) || 0) / 100);
    const a = Math.abs(d);
    const sign = d < 0 ? "−" : "";
    if (a >= 10_000) return `${sign}$${Math.round(a / 1000)}k`;
    if (a >= 1000) return `${sign}$${(Math.round(a / 100) / 10).toString().replace(/\.0$/, "")}k`;
    return `${sign}$${a}`;
  },
  // An axis top on a nice step with `n` gridlines: { max, ticks: [0, step, ..., max] }.
  faNice(maxCents, n = 4) {
    const top = Math.max(1000, Number(maxCents) || 0);
    // The smallest nice step that needs no more than n + 1 intervals: the least empty headroom.
    const p = 10 ** Math.floor(Math.log10(top / (n + 1)));
    const step = [1, 2, 2.5, 5, 10, 20].map((m) => m * p).find((s) => Math.ceil(top / s) <= n + 1) || 20 * p;
    const max = Math.ceil(top / step) * step;
    const ticks = [];
    for (let v = 0; v <= max + step / 2; v += step) ticks.push(Math.round(v));
    return { max, ticks };
  },
  // "Oct" for "2026-10"; with the year when asked ("Oct 2026").
  // Savings rate: per full month, the share of income not spent; "–" for a month
  // with no income. Invested money is spending's neighbour, not part of it, so it is said apart.
  faKept(months = []) {
    const full = months.filter((m) => m.full);
    const list = full.map((m) => ({
      month: m.month,
      pct:
        m.income_cents > 0 ? Math.round(((m.income_cents - m.spending_cents) / m.income_cents) * 100) : null,
      invested: m.invested_cents || 0,
    }));
    const pcts = list
      .map((x) => x.pct)
      .filter((x) => x != null)
      .sort((a, b) => a - b);
    const mid = pcts.length >> 1;
    const median = !pcts.length
      ? null
      : pcts.length % 2
        ? pcts[mid]
        : Math.round((pcts[mid - 1] + pcts[mid]) / 2);
    const parts = list.map((x) => `${solAppLogic.faMonth(x.month)} ${x.pct == null ? "–" : `${x.pct}%`}`);
    const line = !list.length
      ? "Kept of income: needs a full month"
      : `Kept of income, full months: ${parts.join(" · ")}${median != null && pcts.length > 1 ? ` · median ${median}%` : ""}`;
    const invested = list.reduce((s, x) => s + x.invested, 0);
    return { list, median, line, invested };
  },
  faMonth(key, year = false) {
    const d = new Date(`${key}-15T12:00:00`);
    return d.toLocaleDateString("en-US", year ? { month: "long", year: "numeric" } : { month: "short" });
  },
  // "Oct 5" for a week starting 2026-10-05.
  faWeek(iso) {
    return new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  },
  // The columns of the spending chart: one per month or week, each with its segments in the
  // categories' order (Other last, merged), or only the chosen category's.
  faColumns(data, gran = "month", only = null) {
    const slots = solAppLogic.faSlots(data?.categories);
    const order = (data?.categories || []).map((c) => c.key);
    const rows = gran === "week" ? data?.weeks || [] : data?.months || [];
    return rows.map((r) => {
      const by = r.by_category || {};
      const segs = [];
      let other = 0;
      for (const key of order) {
        const cents = by[key] || 0;
        if (only && key !== only) continue;
        if (!only && slots[key] === 0) other += cents;
        else if (cents > 0) segs.push({ key, slot: slots[key], cents });
      }
      if (other > 0) segs.push({ key: "other", slot: 0, cents: other });
      const total = segs.reduce((s, x) => s + x.cents, 0);
      const key = gran === "week" ? r.week : r.month;
      return {
        key,
        label: gran === "week" ? solAppLogic.faWeek(r.week) : solAppLogic.faMonth(r.month),
        full: Boolean(r.full),
        current: Boolean(r.current),
        total,
        segs,
      };
    });
  },
  // The suggested limit drawn over the chart: the chosen category's, else the overall one.
  faLimit(data, gran = "month", only = null) {
    const field = gran === "week" ? "suggested_week_cents" : "suggested_month_cents";
    const src = only ? (data?.categories || []).find((c) => c.key === only) : data?.totals;
    const v = src?.[field];
    return v > 0 ? v : null;
  },
  // "up 30%" style words for a trend arrow's label.
  faTrend(trend) {
    return { up: "Rising", down: "Falling", flat: "Steady" }[trend] || "Too soon to tell";
  },
  // The phone's summary: this month, the typical month, the suggested limit and the top three
  // categories this month (by this month's spending, the typical month when nothing is spent yet).
  faSummary(data) {
    const t = data?.totals;
    if (!t) return null;
    const cats = (data.categories || []).filter((c) => c.this_month_cents > 0);
    const top = (
      cats.length
        ? cats.sort((a, b) => b.this_month_cents - a.this_month_cents)
        : [...(data.categories || [])]
    )
      .slice(0, 3)
      .map((c) => ({
        key: c.key,
        name: c.name,
        cents: cats.length ? c.this_month_cents : c.avg_month_cents || 0,
        typical: c.median_month_cents,
      }));
    return {
      month: t.this_month_cents,
      typical: t.median_month_cents,
      limit: t.suggested_month_cents || null,
      basis: t.limit_basis,
      top,
    };
  },
  // Money's "vs usual by today": this month so far against the median full month at
  // the same day. `drift` when 25% and $50 over or more. Null without a full month to compare.
  faDrift(thisMonth, typicalByToday) {
    if (typicalByToday == null || thisMonth == null) return null;
    const diff = thisMonth - typicalByToday;
    const money = (c) => `$${Math.round(Math.abs(c) / 100).toLocaleString("en-US")}`;
    const text = Math.abs(diff) < 500 ? "about usual" : `${money(diff)} ${diff > 0 ? "more" : "less"}`;
    const drift = diff >= 5000 && diff >= 0.25 * typicalByToday;
    return { diff, text, drift };
  },
  // One unusual purchase's reason, against what it was measured by (find_unusual).
  faUnusualWhy(u, categoryName = "") {
    const money = (c) =>
      `$${(Math.round(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
    if (u.basis === "payee") {
      const times = u.typical_cents > 0 ? Math.round((u.amount_cents / u.typical_cents) * 10) / 10 : null;
      return `${times != null ? `${times}x` : "far over"} your usual ${money(u.typical_cents)} there (median of ${u.of} earlier)`;
    }
    return `over the top 5% of ${u.of} earlier ${categoryName || "category"} purchases (${money(u.typical_cents)} and up)`;
  },
  // "1st", "2nd", "3rd", "11th", "22nd".
  faOrdinal(n) {
    const v = Math.abs(Math.trunc(Number(n) || 0));
    const t = v % 100;
    return `${v}${t >= 11 && t <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[v % 10] || "th"}`;
  },
  // This month's pace (app/services/finance_analytics.py month_pace), worded. `src` is the totals
  // or one category; `data` the answer (today, full_months, days_left). Every figure carries what
  // it is measured against: the forecast against the limit, today's spending against what the
  // full months had spent by the same day. With no full month nothing is guessed: `need` says so.
  faPace(data, src) {
    if (!data?.today || !src) return null;
    const d = new Date(`${String(data.today).slice(0, 10)}T12:00:00`);
    const dom = d.getDate();
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const daysLeft = Number.isFinite(data.totals?.days_left) ? data.totals.days_left : last.getDate() - dom;
    const month = d.toLocaleDateString("en-US", { month: "short" });
    const n = data.full_months || 0;
    const $ = solAppLogic.fnDollars;
    const spent = src.this_month_cents || 0;
    const limit = src.suggested_month_cents > 0 ? src.suggested_month_cents : null;
    const out = {
      spent,
      span: dom === 1 ? `${month} 1` : `${month} 1–${dom}`,
      byDay: `by the ${solAppLogic.faOrdinal(dom)}`,
      end: `${month} ${last.getDate()}`,
      daysLeft,
      limit,
      typical: src.typical_by_today_cents ?? null,
      forecast: src.forecast_month_cents ?? null,
      low: src.forecast_low_cents ?? null,
      high: src.forecast_high_cents ?? null,
      need: null,
    };
    out.basis = `median of ${n} full month${n === 1 ? "" : "s"}`;
    if (out.forecast == null) {
      out.need = `Needs 1 full month of history, has ${n}`;
      out.title = "Month-end forecast";
    } else out.title = `On track for ${$(out.forecast)} by ${out.end}`;
    // Against the limit: the forecast's gap, then what a day can take for the rest of the month.
    if (limit) {
      const left = limit - spent;
      out.left = left;
      out.perDay = left > 0 && daysLeft > 0 ? Math.floor(left / daysLeft) : null;
      if (out.forecast != null) {
        const gap = limit - out.forecast;
        out.vsLimit =
          gap >= 0 ? `${$(gap)} under the ${$(limit)} limit` : `${$(-gap)} over the ${$(limit)} limit`;
      }
      out.room =
        left <= 0
          ? `${$(-left)} past the ${$(limit)} limit already`
          : daysLeft > 0
            ? `${$(out.perDay)} a day for the ${daysLeft} day${daysLeft === 1 ? "" : "s"} left stays within ${$(limit)}`
            : `${$(left)} under the ${$(limit)} limit`;
    }
    return out;
  },
  // How far through the month today is (0..1), for "on pace" against the typical month.
  faMonthDone(todayIso) {
    const d = new Date(`${String(todayIso).slice(0, 10)}T12:00:00`);
    if (Number.isNaN(d.getTime())) return null;
    const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return d.getDate() / days;
  },
};
