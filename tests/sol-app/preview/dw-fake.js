// An in-memory stand-in for the Deep work commands of the Sol Habits integration (the
// API in apps/habit-tracker/app/services/deep_work.py), for the preview only. Times are
// built from the phone's clock, so the preview always looks current. The rules follow the Habit
// API: a session under 15 minutes counts nothing, an unreflected one counts half, a session left
// running past the 4 AM rollover is stopped there and counts nothing until its end is set, and
// the score is half time (80% at the target, 100% at the stretch) and half quality.
//
//   createDwFake({ mode })
//     mode  "" (one reflected morning session), "empty" (nothing yet), "running" (a session
//           started 1 h 40 min ago from the app), "short" (one started 6 minutes ago), "reflect"
//           (a 1 h 40 min session waiting for its reflection), "endtime" (yesterday's session
//           never stopped)
//   .handle(msg) answers one sol_habits/deep_work* message like the integration, or throws
//   { code, message } as Home Assistant's websocket does.
//   .age(minutes) moves the running session's start that much earlier (the deep-work demo).
//
// Checklists: every session has `items` (empty
// for older ones) and `intention_credit` (null until reflected; a checklist earns 0.3 + 0.7 x the
// share ticked, otherwise yes 1, partly 0.7, no 0.3). Unticked items of a reflection become
// Vikunja tasks (a counter here) and come back from deep_work_suggestions. Every command refuses
// keys its WebSocket schema doesn't know with invalid_format, as Home Assistant does.
//   createDwFake({ legacy: true }) answers as an older integration: no `items` or
//   `checked` keys (invalid_format), no deep_work_items or deep_work_suggestions (unknown).

const MIN = 15;
const RATING = { 5: 1, 4: 0.85, 3: 0.7, 2: 0.5, 1: 0.25 };
const MET = { yes: 1, partly: 0.7, no: 0.3 };
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// The habit day of an instant: it rolls over at 4 AM local time.
const habitDay = (t) => iso(new Date(new Date(t).getTime() - 4 * 3_600_000));
const addDays = (day, n) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d);
};
const err = (code, message) => ({ code, message });
// Python's round(x, n), which the Habit API uses for counted_minutes, the score and the credits:
// it rounds the float's exact decimal value, and an exact half goes to the even digit (89.25 ->
// 89.2 and 0.15 -> 0.1, where Math.round(x * 10) / 10 gives 89.3 and 0.2). Session and day
// `minutes` are int(), floored, as below.
const pyRound = (x, n) => {
  const [whole, frac] = Math.abs(x).toFixed(60).split(".");
  const rest = frac.slice(n);
  const half = "5".padEnd(rest.length, "0");
  let v = BigInt(whole + frac.slice(0, n));
  if (rest > half || (rest === half && v % 2n === 1n)) v += 1n;
  return (Math.sign(x) || 1) * (Number(v) / 10 ** n);
};
// The keys the integration's deep_work_range schema accepts besides type (websocket.py).
export const DW_RANGE_KEYS = ["start", "end"];
// The keys each command's schema accepts besides type (`legacy`: before checklists).
export const DW_KEYS = {
  deep_work: ["day"],
  deep_work_range: DW_RANGE_KEYS,
  deep_work_action: ["action", "intention", "items"],
  deep_work_session: ["session_id", "started_at", "ended_at", "intention", "items", "delete"],
  deep_work_reflect: [
    "session_id",
    "focus_rating",
    "productivity_rating",
    "intention_met",
    "checked",
    "accomplished",
  ],
  deep_work_items: ["session_id", "items"],
  deep_work_suggestions: [],
  deep_work_tasks_retry: ["session_id"],
};
const DW_LEGACY = new Set(["items", "checked"]);
const ITEM_MAX = 10;
const ITEM_LEN = 120;
const clean = (t) =>
  String(t ?? "")
    .replace(/\s+/g, " ")
    .trim();
let seq = 0;
const newId = () => `00000000-0000-4000-9000-${String(++seq).padStart(12, "0")}`;

export function createDwFake({ mode = "", history = false, weeks = 0, legacy = false } = {}) {
  const now = () => Date.now();
  const today = () => habitDay(now());
  const ago = (min) => new Date(now() - min * 60_000).toISOString();
  const rows = [];
  const add = (row) => {
    const r = {
      id: newId(),
      intention: null,
      items: [],
      start_source: "app",
      end_source: "app",
      focus_rating: null,
      productivity_rating: null,
      intention_met: null,
      accomplished: null,
      reflected_at: null,
      ...row,
    };
    r.local_date = habitDay(r.started_at);
    rows.push(r);
    return r;
  };
  // Vikunja, as far as Sol sees it: task ids handed out, and the ones marked done.
  let taskSeq = 100;
  const doneTasks = new Set();
  // Replaces a session's list (deep_work_items, a start or log with items), as the Habit API does:
  // texts cleaned and checked, ids kept for items that name one, the intention rewritten.
  function setItems(r, list) {
    if (!Array.isArray(list)) throw err("invalid_format", "expected a list of items");
    if (list.length > ITEM_MAX)
      throw err("sol_habits_api_error", `a session holds at most ${ITEM_MAX} items`);
    const old = new Map(r.items.map((x) => [x.id, x]));
    r.items = list.map((x, i) => {
      const text = clean(typeof x === "string" ? x : x?.text);
      if (!text || text.length > ITEM_LEN)
        throw err("sol_habits_api_error", `an item is 1 to ${ITEM_LEN} characters`);
      const was = x?.id ? old.get(x.id) : null;
      if (x?.id && !was) throw err("sol_habits_api_error", "that item is not in this session");
      const done = typeof x?.done === "boolean" ? x.done : Boolean(was?.done);
      return {
        id: was?.id || newId(),
        position: i,
        text,
        done,
        done_at: done ? was?.done_at || new Date(now()).toISOString() : null,
        source_task_id: x?.source_task_id ?? was?.source_task_id ?? null,
        task_id: was?.task_id ?? null,
        task_state: was?.task_state ?? null,
      };
    });
    if (r.items.length || list.length === 0) {
      let line = "";
      for (const it of r.items) {
        const next = line ? `${line}, ${it.text}` : it.text;
        if (next.length > 300) break;
        line = next;
      }
      r.intention = line || (r.items.length ? r.items[0].text.slice(0, 300) : null);
    }
    if (r.reflected_at && r.items.length) r.intention_met = metOf(r);
  }
  function metOf(r) {
    const n = r.items.filter((x) => x.done).length;
    return n >= r.items.length ? "yes" : n ? "partly" : "no";
  }
  function credit(r) {
    if (!r.reflected_at) return null;
    if (r.items.length)
      return pyRound(0.3 + (0.7 * r.items.filter((x) => x.done).length) / r.items.length, 4);
    return MET[r.intention_met] ?? null;
  }
  // After a reflection: an unticked item gets a Vikunja task (its carried one, or a new one); a
  // ticked carried item marks its task done.
  function sendTasks(r) {
    for (const it of r.items) {
      if (it.done) {
        if (it.source_task_id != null && it.task_state !== "done_sent") {
          doneTasks.add(it.source_task_id);
          it.task_state = "done_sent";
        }
      } else if (it.task_id == null) {
        it.task_id = it.source_task_id ?? ++taskSeq;
        it.task_state = "created";
      }
    }
  }
  if (mode !== "empty") {
    // A reflected session earlier today (only when "today" has had room for one).
    const hoursIn = (now() - new Date(`${today()}T04:00:00`).getTime()) / 3_600_000;
    if (hoursIn > 5)
      add({
        started_at: ago(260),
        ended_at: ago(210),
        intention: "Outline the essay",
        focus_rating: 4,
        productivity_rating: 3,
        intention_met: "partly",
        accomplished: "Outline done, intro half written.",
        reflected_at: ago(205),
      });
  }
  // ?weekhist (Week in review): reflected sessions on most of the 13 days before today, so two
  // weeks of deep work have something to show.
  if (history) {
    const lengths = [95, 0, 50, 120, 60, 100, 30, 80, 0, 140, 45, 90, 70];
    lengths.forEach((len, i) => {
      if (!len) return;
      const day = addDays(today(), -(i + 1));
      const start = new Date(`${day}T09:30:00`);
      add({
        started_at: start.toISOString(),
        ended_at: new Date(start.getTime() + len * 60_000).toISOString(),
        intention: ["Problem set", "Write the report", "Read chapter 4"][i % 3],
        focus_rating: 4,
        productivity_rating: 4,
        intention_met: "yes",
        reflected_at: new Date(start.getTime() + (len + 5) * 60_000).toISOString(),
      });
    });
  }
  // ?dwhist (Deep work trends): eight more weeks before those, with varied start hours, ratings
  // and a few unreflected sessions, so every chart of the trends page has something to show.
  if (weeks) {
    for (let i = 14; i < 14 + weeks * 7; i += 1) {
      const day = addDays(today(), -i);
      const k = (i * 7919) % 23;
      if (k % 4 === 1) continue;
      const len = 40 + ((k * 13) % 110);
      const hour = 8 + ((k * 5) % 12);
      const start = new Date(`${day}T${pad(hour)}:${k % 2 ? "15" : "40"}:00`);
      const reflected = k % 6 !== 0;
      const f = 2 + (k % 4);
      add({
        started_at: start.toISOString(),
        ended_at: new Date(start.getTime() + len * 60_000).toISOString(),
        intention: ["Problem set", "Write the report", "Read chapter 4", "Study for the midterm"][k % 4],
        focus_rating: reflected ? f : null,
        productivity_rating: reflected ? Math.max(1, f - (k % 2)) : null,
        intention_met: reflected ? ["yes", "partly", "no"][k % 3] : null,
        reflected_at: reflected ? new Date(start.getTime() + (len + 5) * 60_000).toISOString() : null,
        start_source: k % 3 ? "home_assistant" : "app",
      });
    }
  }
  if (mode === "running")
    add({ started_at: ago(100), ended_at: null, end_source: null, intention: "Write the chapter 3 draft" });
  // A running session with a checklist (one item ticked from the card).
  if (mode === "list") {
    const r = add({ started_at: ago(70), ended_at: null, end_source: null });
    setItems(r, [
      { text: "Problem set 6", done: true },
      { text: "Email the professor" },
      { text: "Read chapter 4" },
    ]);
  }
  if (mode === "short")
    add({
      started_at: ago(6),
      ended_at: null,
      end_source: null,
      intention: null,
      start_source: "home_assistant",
    });
  if (mode === "reflect")
    add({
      started_at: ago(120),
      ended_at: ago(20),
      intention: "Problem set 6",
      start_source: "home_assistant",
      end_source: "home_assistant",
    });
  if (mode === "endtime") {
    const y = addDays(today(), -1);
    add({
      started_at: new Date(`${y}T21:40:00`).toISOString(),
      ended_at: new Date(`${today()}T04:00:00`).toISOString(),
      intention: "Study for the midterm",
      start_source: "home_assistant",
      end_source: "not_stopped",
    });
  }

  const minutes = (r) =>
    Math.max(0, ((r.ended_at ? Date.parse(r.ended_at) : now()) - Date.parse(r.started_at)) / 60_000);
  const needsEnd = (r) => r.end_source === "not_stopped";
  const counted = (r) => (needsEnd(r) || minutes(r) < MIN ? 0 : r.reflected_at ? minutes(r) : minutes(r) / 2);
  const quality = (r) =>
    r.reflected_at ? (RATING[r.focus_rating] + RATING[r.productivity_rating] + credit(r)) / 3 : 0.5;
  const view = (r) => ({
    id: r.id,
    local_date: r.local_date,
    started_at: r.started_at,
    ended_at: r.ended_at,
    running: !r.ended_at,
    minutes: Math.floor(minutes(r)),
    counted_minutes: pyRound(counted(r), 1),
    intention: r.intention,
    start_source: r.start_source,
    end_source: r.end_source,
    focus_rating: r.focus_rating,
    productivity_rating: r.productivity_rating,
    intention_met: r.intention_met,
    accomplished: r.accomplished,
    reflected: Boolean(r.reflected_at),
    needs_end_time: needsEnd(r),
    items: r.items.map((x) => ({ ...x })),
    intention_credit: credit(r),
  });
  const targets = (day) => {
    const wd = new Date(`${day}T12:00:00`).getDay();
    const target = wd === 0 || wd === 6 ? 120 : 90;
    return { target, stretch: target + 60 };
  };
  const dayView = (day) => {
    const cur = today();
    const list = rows
      .filter((r) => r.local_date === day)
      .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
    const t = targets(day);
    const c = list.reduce((s, r) => s + counted(r), 0);
    const credit =
      c <= 0
        ? 0
        : c >= t.stretch
          ? 1
          : c <= t.target
            ? (0.8 * c) / t.target
            : 0.8 + (0.2 * (c - t.target)) / (t.stretch - t.target);
    const w = list.map((r) => [counted(r), quality(r)]);
    const ws = w.reduce((s, [x]) => s + x, 0);
    const q = ws ? w.reduce((s, [x, v]) => s + x * v, 0) / ws : null;
    const score = day === cur && c < t.target ? null : pyRound(50 * credit + 50 * (q || 0), 1);
    const owed = rows
      .filter(
        (r) =>
          r.local_date >= addDays(cur, -3) &&
          r.ended_at &&
          !r.reflected_at &&
          !needsEnd(r) &&
          minutes(r) >= MIN,
      )
      .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
    const active = rows.find((r) => !r.ended_at);
    return {
      day,
      current_day: cur,
      graded: true,
      target_minutes: t.target,
      stretch_minutes: t.stretch,
      minimum_session_minutes: MIN,
      minutes: Math.floor(list.reduce((s, r) => s + (needsEnd(r) ? 0 : minutes(r)), 0)),
      counted_minutes: pyRound(c, 1),
      score,
      time_credit: pyRound(credit, 4),
      quality: q == null ? null : pyRound(q, 4),
      sessions: list.map(view),
      active: active ? view(active) : null,
      needs_reflection: owed.map(view),
    };
  };
  const find = (id) => {
    const r = rows.find((x) => x.id === id);
    if (!r) throw err("sol_habits_api_error", "deep work session not found");
    return r;
  };
  const checkWindow = (start, end, ignore = null) => {
    const s = Date.parse(start);
    const e = end ? Date.parse(end) : null;
    if (!Number.isFinite(s) || (end && !Number.isFinite(e)))
      throw err("invalid_format", "expected an ISO time");
    if (s > now() + 60_000) throw err("sol_habits_api_error", "a session cannot start in the future");
    if (e != null) {
      if (e <= s) throw err("sol_habits_api_error", "a session must end after it starts");
      if (e > now() + 60_000) throw err("sol_habits_api_error", "a session cannot end in the future");
      if (e - s > 12 * 3_600_000) throw err("sol_habits_api_error", "a session can be at most 12 hours");
    }
    const fin = e ?? now();
    for (const o of rows) {
      if (o.id === ignore) continue;
      const oe = o.ended_at ? Date.parse(o.ended_at) : now();
      if (Date.parse(o.started_at) < fin && oe > s)
        throw err("sol_habits_api_error", "that time overlaps another deep work session");
    }
  };

  return {
    age(min) {
      const open = rows.find((r) => !r.ended_at);
      if (open) open.started_at = new Date(Date.parse(open.started_at) - min * 60_000).toISOString();
    },
    handle(msg) {
      const type = String(msg.type).replace(/^sol_habits\//, "");
      if (
        !(type in DW_KEYS) ||
        (legacy &&
          (type === "deep_work_items" ||
            type === "deep_work_suggestions" ||
            type === "deep_work_tasks_retry"))
      )
        throw err("unknown_command", "Unknown command.");
      for (const k of Object.keys(msg)) {
        if (k === "type" || k === "id") continue;
        if (!DW_KEYS[type].includes(k) || (legacy && DW_LEGACY.has(k)))
          throw err("invalid_format", `extra keys not allowed @ data['${k}']`);
      }
      if (type === "deep_work") return structuredClone(dayView(msg.day || today()));
      // One read for a span (app/deep_work_api.py read_range), as the integration
      // checks it: only start and end, each a habit day or null.
      if (type === "deep_work_range") {
        const cur = today();
        const end = msg.end || cur;
        const start = msg.start || addDays(end, -55);
        if (end > cur) throw err("sol_habits_api_error", "future days have no deep work");
        if (start > end) throw err("sol_habits_api_error", "start must be on or before end");
        const days = [];
        for (let d = start; d <= end; d = addDays(d, 1)) {
          const v = dayView(d);
          days.push({
            day: d,
            graded: v.graded,
            target_minutes: v.target_minutes,
            stretch_minutes: v.stretch_minutes,
            minutes: v.minutes,
            counted_minutes: v.counted_minutes,
            score: v.score,
            quality: v.quality,
            sessions: v.sessions.length,
          });
        }
        const sessions = rows
          .filter((r) => r.local_date >= start && r.local_date <= end)
          .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at))
          .map(view);
        return structuredClone({
          start,
          end,
          current_day: cur,
          graded_from: "2000-01-01",
          minimum_session_minutes: MIN,
          days,
          sessions,
        });
      }
      if (type === "deep_work_action") {
        const open = rows.find((r) => !r.ended_at);
        if (msg.action === "start") {
          if (open) return { ...dayView(today()), changed: false, session: view(open) };
          const r = add({
            started_at: new Date(now()).toISOString(),
            ended_at: null,
            end_source: null,
            intention: msg.intention || null,
          });
          if (msg.items?.length)
            setItems(
              r,
              msg.items.map((x) => ({ text: x.text, source_task_id: x.source_task_id ?? null })),
            );
          return structuredClone({ ...dayView(today()), changed: true, session: view(r) });
        }
        if (!open) return { ...dayView(today()), changed: false, session: null };
        open.ended_at = new Date(Math.max(now(), Date.parse(open.started_at) + 1000)).toISOString();
        open.end_source = "app";
        return structuredClone({ ...dayView(today()), changed: true, session: view(open) });
      }
      if (type === "deep_work_reflect") {
        const r = find(msg.session_id);
        if (!r.ended_at) throw err("sol_habits_api_error", "stop the session before reflecting on it");
        // A checklist session is reflected with its ticks; intention_met is worked out.
        if (r.items.length && msg.checked) {
          const ids = new Set(msg.checked);
          for (const id of ids)
            if (!r.items.some((x) => x.id === id))
              throw err("sol_habits_api_error", "that item is not in this session");
          for (const it of r.items) {
            const on = ids.has(it.id);
            if (on && !it.done) it.done_at = new Date(now()).toISOString();
            if (!on) it.done_at = null;
            it.done = on;
          }
        } else if (!["yes", "partly", "no"].includes(msg.intention_met)) {
          throw err(
            r.items.length ? "sol_habits_api_error" : "invalid_format",
            "intention_met is required for a session without items",
          );
        }
        Object.assign(r, {
          focus_rating: msg.focus_rating,
          productivity_rating: msg.productivity_rating,
          intention_met: r.items.length && msg.checked ? metOf(r) : msg.intention_met,
          accomplished: msg.accomplished || null,
          reflected_at: new Date(now()).toISOString(),
        });
        if (r.items.length) sendTasks(r);
        return structuredClone(view(r));
      }
      // Items whose task failed are tried again (here Vikunja always takes them).
      if (type === "deep_work_tasks_retry") {
        const r = find(msg.session_id);
        for (const it of r.items) if (it.task_state === "failed") it.task_state = "created";
        return structuredClone(view(r));
      }
      if (type === "deep_work_items") {
        const r = find(msg.session_id);
        setItems(r, msg.items);
        if (r.reflected_at) sendTasks(r);
        return structuredClone(view(r));
      }
      // Unticked items whose task is still open, newest first, at most 6, one per text.
      if (type === "deep_work_suggestions") {
        const out = [];
        const seen = new Set();
        for (const r of [...rows].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))) {
          if (!r.reflected_at) continue;
          for (const it of r.items) {
            if (it.done || it.task_id == null || doneTasks.has(it.task_id) || seen.has(it.text.toLowerCase()))
              continue;
            seen.add(it.text.toLowerCase());
            out.push({ text: it.text, task_id: it.task_id, from_day: r.local_date });
          }
        }
        return structuredClone({ items: out.slice(0, 6), stale: false });
      }
      if (type === "deep_work_session") {
        if (!msg.session_id) {
          if (!msg.started_at || !msg.ended_at)
            throw err("invalid_format", "a logged session needs a start and an end");
          checkWindow(msg.started_at, msg.ended_at);
          const r = add({
            started_at: new Date(msg.started_at).toISOString(),
            ended_at: new Date(msg.ended_at).toISOString(),
            intention: msg.intention || null,
            start_source: "manual",
            end_source: "manual",
          });
          if (msg.items?.length)
            setItems(
              r,
              msg.items.map((x) => ({ text: x.text, source_task_id: x.source_task_id ?? null })),
            );
          return structuredClone(view(r));
        }
        const r = find(msg.session_id);
        if (msg.delete) {
          rows.splice(rows.indexOf(r), 1);
          return { deleted: r.id };
        }
        const start = msg.started_at ?? r.started_at;
        const end = "ended_at" in msg ? msg.ended_at : r.ended_at;
        if ("started_at" in msg || "ended_at" in msg) {
          checkWindow(start, end, r.id);
          r.started_at = new Date(start).toISOString();
          r.local_date = habitDay(r.started_at);
          if (msg.ended_at) {
            if (!r.ended_at || needsEnd(r)) r.end_source = "edited";
            r.ended_at = new Date(msg.ended_at).toISOString();
          }
        }
        if (msg.items)
          setItems(
            r,
            msg.items.map((x) => ({ text: x.text, source_task_id: x.source_task_id ?? null })),
          );
        else if ("intention" in msg) r.intention = msg.intention || null;
        return structuredClone(view(r));
      }
      throw err("unknown_command", "Unknown command.");
    },
  };
}
