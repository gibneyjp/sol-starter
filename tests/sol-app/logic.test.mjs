// Unit tests for the pure helpers in homeassistant/www/sol-app.js. Fixtures are invented.
// The samples below carry a UTC-5 offset, so the run's own zone is fixed to match.
process.env.TZ = "Etc/GMT+5";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// The module defines a custom element at load time; give it the minimum browser surface.
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => undefined, define: () => {} };

// The built app (homeassistant/www/sol-app.js) unless another file is named, so
// `node --test tests/sol-app/logic.test.mjs` works on its own too.
const file =
  process.argv[2] && !process.argv[2].startsWith("-")
    ? process.argv[2]
    : resolve(dirname(fileURLToPath(import.meta.url)), "../../homeassistant/www/sol-app.js");
const { solAppLogic: L } = await import(pathToFileURL(file).href);

const habit = (id, status, time) => ({
  habit: { id, name: id, preferred_time: time },
  occurrence: status ? { id: `o-${id}`, status } : null,
});

// Habit counts ignore canceled and unscheduled items; minimum counts as done.
assert.deepEqual(
  L.habitCounts([
    habit("a", "completed"),
    habit("b", "minimum_completed"),
    habit("c", "pending"),
    habit("d", "canceled"),
    habit("e", null),
  ]),
  { done: 2, total: 3 },
);

// The Plan Habits tile leaves a skipped habit out of the count (7 done and 1 skipped
// read "7/8 · all done").
assert.deepEqual(
  L.planHabitTile([
    ...Array.from({ length: 7 }, (_, i) => habit(`d${i}`, "completed")),
    habit("s", "skipped"),
  ]),
  { done: 7, total: 7, skipped: 1, left: 0, scheduled: 8 },
);
assert.deepEqual(
  L.planHabitTile([habit("a", "minimum_completed"), habit("b", "pending"), habit("c", "canceled")]),
  { done: 1, total: 2, skipped: 0, left: 1, scheduled: 2 },
);

// Open habits exclude closed statuses and sort by preferred time, untimed last. A missed habit
// stays open because Sol Habits still counts it if it is done later that day.
assert.deepEqual(
  L.openHabits([
    habit("late", "pending", "21:00:00"),
    habit("none", "pending", null),
    habit("done", "completed", "07:00:00"),
    habit("early", "in_progress", "08:00:00"),
    habit("skip", "skipped"),
    habit("miss", "missed", "09:00:00"),
  ]).map((h) => h.habit.id),
  ["early", "miss", "late", "none"],
);

const routines = [
  { routine_id: "r1", status: "completed", completed_steps: 3, total_steps: 3 },
  { routine_id: "r2", status: "pending", completed_steps: 0, total_steps: 4 },
];
assert.deepEqual(L.routineCounts(routines), { done: 3, total: 7 });
assert.equal(L.activeRoutine(routines).routine_id, "r2");
assert.equal(L.activeRoutine([...routines, { routine_id: "r3", status: "in_progress" }]).routine_id, "r3");
assert.equal(L.activeRoutine([]), null);

// Due tasks merge overdue and today, de-duplicate, and float focused tasks first.
const tasks = {
  groups: {
    overdue: [{ id: 1, title: "old" }],
    today: [
      { id: 2, title: "now" },
      { id: 1, title: "old" },
    ],
    upcoming: [{ id: 3 }],
  },
  focus: [{ task_id: 2 }],
};
assert.deepEqual(
  L.dueTasks(tasks).map((t) => [t.id, t.focused]),
  [
    [2, true],
    [1, false],
  ],
);
assert.deepEqual(L.dueTasks(null), []);

assert.equal(L.formatClock("07:05:00"), "7:05 AM");
assert.equal(L.formatClock("00:30"), "12:30 AM");
assert.equal(L.formatClock("12:00"), "12:00 PM");
assert.equal(L.formatClock("23:59"), "11:59 PM");
assert.equal(L.formatClock(null), "");

assert.equal(L.relativeDay("2026-03-08", "2026-03-08"), "Today");
assert.equal(L.relativeDay("2026-03-09", "2026-03-08"), "Tomorrow");
assert.equal(L.relativeDay("2026-03-07", "2026-03-08"), "Yesterday");

assert.equal(L.greeting(new Date(2026, 0, 1, 2)), "Good night");
assert.equal(L.greeting(new Date(2026, 0, 1, 9)), "Good morning");
assert.equal(L.greeting(new Date(2026, 0, 1, 14)), "Good afternoon");
assert.equal(L.greeting(new Date(2026, 0, 1, 20)), "Good evening");

assert.equal(L.gradeTone("A"), "good");
assert.equal(L.gradeTone("C"), "warn");
assert.equal(L.gradeTone("F"), "bad");
assert.equal(L.gradeTone(null), "muted");

// Entity taps map to the right Home Assistant service.
assert.deepEqual(L.serviceFor("light.lamp", "off"), ["light", "toggle"]);
assert.deepEqual(L.serviceFor("switch.heater", "on"), ["switch", "toggle"]);
assert.deepEqual(L.serviceFor("cover.curtain", "open"), ["cover", "close_cover"]);
assert.deepEqual(L.serviceFor("cover.curtain", "closed"), ["cover", "open_cover"]);
assert.deepEqual(L.serviceFor("script.go", "off"), ["script", "turn_on"]);
assert.deepEqual(L.serviceFor("button.ok", "unknown"), ["button", "press"]);
assert.equal(L.serviceFor("sensor.temp", "20"), null);

// Local dates never go through UTC, so late evenings don't jump a day.
assert.equal(L.localIso(new Date(2026, 10, 11, 23, 59)), "2026-11-11");
assert.equal(L.localIso(new Date(2026, 0, 5, 0, 1)), "2026-01-05");
assert.equal(L.addDays("2026-11-30", 1), "2026-12-01");
assert.equal(L.addDays("2026-12-31", 1), "2027-01-01");
assert.equal(L.addDays("2026-03-08", 1), "2026-03-09"); // US daylight-saving change day

// Tasks are only trusted when Vikunja answered; a runtime error is not "no tasks".
assert.equal(L.tasksProblem(null), "Tasks didn't load.");
assert.equal(L.tasksProblem({ connected: false, groups: {} }), "Tasks aren't connected to Vikunja.");
assert.equal(L.tasksProblem({ connected: true, error: "timeout", groups: {} }), "Tasks are offline: timeout");
assert.equal(L.tasksProblem({ connected: true, error: null }), "Tasks didn't load.");
assert.equal(L.tasksProblem({ connected: true, error: null, groups: { today: [] } }), null);

// Up next timing: overdue after 30 minutes past, "now" within 30 minutes either side.
const at = (h, m) => new Date(2026, 10, 12, h, m);
assert.equal(L.habitTiming({ preferred_time: "08:00:00" }, at(8, 45)), "overdue");
assert.equal(L.habitTiming({ preferred_time: "08:00:00" }, at(8, 30)), "now");
assert.equal(L.habitTiming({ preferred_time: "08:00:00" }, at(7, 35)), "now");
assert.equal(L.habitTiming({ preferred_time: "08:00:00" }, at(7, 0)), "later");
assert.equal(L.habitTiming({ preferred_time: null }, at(12, 0)), "later");
// Before 4 AM it's still the previous habit day: a 9 PM habit is overdue, a 1 AM one is now.
assert.equal(L.habitTiming({ preferred_time: "21:00:00" }, at(1, 0)), "overdue");
assert.equal(L.habitTiming({ preferred_time: "01:00:00" }, at(1, 10)), "now");
assert.equal(L.habitTiming({ preferred_time: "01:00:00" }, at(22, 0)), "later");

// Attention: the count only ever shows on the bell; only a critical problem gets a banner.
assert.equal(L.attentionLevel(0, null, false), "none");
assert.equal(L.attentionLevel(29, null, false), "dot"); // never looked at yet: still the bell
assert.equal(L.attentionLevel(29, 29, false), "dot");
assert.equal(L.attentionLevel(31, 29, false), "dot"); // a rise stays on the bell
assert.equal(L.attentionLevel(0, 29, true), "banner");
assert.equal(L.attentionLevel(19, null, true), "banner");

// Up next merges routine, habits, tasks, events and school work due today, overdue first.
{
  const now = new Date(2026, 10, 14, 12, 0); // Saturday noon
  const iso = L.localIso(now);
  const dt = (h, m = 0) => new Date(2026, 10, 14, h, m).toISOString();
  const up = L.upNext({
    now,
    routine: { routine_id: "r", status: "pending", name: "Wake up" },
    today: [
      habit("late", "pending", "18:00:00"),
      habit("anytime", "pending", null),
      habit("over", "pending", "09:00:00"),
      habit("nowish", "pending", "12:10:00"),
      habit("miss", "missed", "11:45:00"),
      habit("done", "completed", "08:00:00"),
    ],
    tasks: {
      today: iso,
      focus: [{ task_id: 9, title: "Starred, no date" }],
      groups: {
        overdue: [
          { id: 1, title: "old", due_date: "2026-11-12", priority: 0 },
          { id: 2, title: "old urgent", due_date: "2026-11-13", priority: 3 },
        ],
        today: [
          { id: 3, title: "plain", due_date: iso, priority: 0 },
          { id: 4, title: "high", due_date: iso, priority: 3 },
        ],
        upcoming: [],
        no_date: [{ id: 9, title: "Starred, no date", due_date: null, priority: 0 }],
      },
    },
    events: [
      { calendar: "c", summary: "past", start: { dateTime: dt(9) }, end: { dateTime: dt(10) } },
      { calendar: "c", summary: "soon", start: { dateTime: dt(12, 20) }, end: { dateTime: dt(13) } },
      { calendar: "c", summary: "later", start: { dateTime: dt(16) }, end: { dateTime: dt(17) } },
      { calendar: "c", summary: "all day", start: { date: iso }, end: { date: L.addDays(iso, 1) } },
      {
        calendar: "c",
        summary: "tomorrow",
        start: { dateTime: new Date(2026, 10, 15, 9).toISOString() },
        end: { dateTime: new Date(2026, 10, 15, 10).toISOString() },
      },
    ],
    school: {
      configured: true,
      upcoming: [
        { title: "Quiz", due_at: dt(17), task_id: 50, done: false },
        { title: "Also a task", due_at: dt(15), task_id: 3, done: false },
        { title: "Done one", due_at: dt(14), task_id: 51, done: true },
        { title: "Next week", due_at: new Date(2026, 10, 20, 9).toISOString(), task_id: 52, done: false },
      ],
    },
  });
  const label = (e) =>
    `${e.type}:${e.type === "habit" ? e.item.habit.id : e.type === "task" ? e.item.title : e.type === "event" ? e.item.summary : e.type === "school" ? e.item.title : e.item.name}`;
  assert.deepEqual(up.map(label), [
    "habit:over",
    "habit:miss",
    "task:old urgent",
    "task:old", // overdue: timed by time, then tasks by priority
    "routine:Wake up",
    "habit:nowish",
    "event:soon", // now: routine first, then by time
    "task:Starred, no date",
    "task:high",
    "task:plain", // tasks: focus first, then priority
    "event:later",
    "school:Quiz",
    "habit:late", // later, by time
    "habit:anytime", // no time
  ]);
  assert.deepEqual([...new Set(up.map((e) => e.rank))], [0, 1, 2, 3, 4]);
  assert.equal(up.find((e) => e.type === "task" && e.item.id === 9).item.focused, true);
  assert.equal(new Set(up.map((e) => e.key)).size, up.length);
  // A task list that can't be trusted adds no tasks; an empty day is an empty list.
  assert.deepEqual(L.upNext({ now, tasks: { connected: false } }), []);
  assert.deepEqual(L.upNext({ now, routine: { routine_id: "r", status: "completed" } }), []);
  // Before noon an in-progress routine leads the "now" group; a focus task missing from the
  // groups still shows.
  const morning = new Date(2026, 10, 14, 11, 59);
  const r2 = L.upNext({
    now: morning,
    routine: { routine_id: "r", status: "in_progress", name: "Wake up" },
    today: [habit("nowish", "pending", "11:50:00")],
    tasks: { today: iso, focus: [{ task_id: 7, title: "Loose" }], groups: { overdue: [], today: [] } },
  });
  assert.deepEqual(r2.map(label), ["routine:Wake up", "habit:nowish", "task:Loose"]);
  // Before noon a routine under way leads everything, even overdue items; one not started stays in "now".
  const over = [habit("over", "pending", "09:00:00"), habit("nowish", "pending", "11:50:00")];
  const r3 = L.upNext({
    now: morning,
    routine: { routine_id: "r", status: "in_progress", name: "Wake up" },
    today: over,
  });
  assert.deepEqual(r3.map(label), ["routine:Wake up", "habit:over", "habit:nowish"]);
  assert.equal(r3[0].rank, -1);
  // From noon a half-done routine waits behind what is overdue or due now, ahead of tasks.
  const r2n = L.upNext({
    now,
    routine: { routine_id: "r", status: "in_progress", name: "Wake up" },
    today: [habit("nowish", "pending", "11:50:00")],
    tasks: { today: iso, focus: [{ task_id: 7, title: "Loose" }], groups: { overdue: [], today: [] } },
  });
  assert.deepEqual(r2n.map(label), ["habit:nowish", "routine:Wake up", "task:Loose"]);
  const r3n = L.upNext({
    now,
    routine: { routine_id: "r", status: "in_progress", name: "Wake up" },
    today: over,
  });
  assert.deepEqual(r3n.map(label), ["habit:over", "habit:nowish", "routine:Wake up"]);
  assert.equal(r3n[2].rank, 1.5);
  // Alone it is still the first thing (the hero) in the afternoon.
  assert.equal(
    L.upNext({ now, routine: { routine_id: "r", status: "in_progress", name: "Wake up" } })[0].rank,
    1.5,
  );
  // Past midnight is still the afternoon's habit day: the routine still waits; 4 AM starts a morning.
  const late = new Date(2026, 10, 15, 1, 30);
  assert.equal(
    L.upNext({
      now: late,
      routine: { routine_id: "r", status: "in_progress", name: "Wake up" },
      today: [habit("over", "pending", "09:00:00")],
    })
      .map((e) => e.type)
      .join(),
    "habit,routine",
  );
  assert.deepEqual(
    [3, 4, 11, 12, 16, 23].map((h) => L.routineLeads(new Date(2026, 10, 14, h, 30))),
    [false, true, true, false, false, false],
  );
  const r4 = L.upNext({ now, routine: { routine_id: "r", status: "pending", name: "Wake up" }, today: over });
  assert.deepEqual(r4.map(label), ["habit:over", "routine:Wake up", "habit:nowish"]);
  // A routine with a time of day (none has one yet) ranks by it like a timed habit.
  const r5 = L.upNext({
    now,
    routine: { routine_id: "r", status: "pending", name: "Evening", preferred_time: "19:00:00" },
    today: [...over, habit("late", "pending", "18:00:00")],
  });
  assert.deepEqual(r5.map(label), ["habit:over", "habit:nowish", "habit:late", "routine:Evening"]);
  // A focus task missing from the groups keeps its due date, in local time, as Plan shows it.
  const due = new Date(2026, 10, 13, 21, 30); // last night 9:30 PM local: overdue today
  const r6 = L.upNext({
    now,
    tasks: {
      today: iso,
      focus: [{ task_id: 8, title: "Late one", due_at: due.toISOString() }],
      groups: { overdue: [], today: [] },
    },
  });
  assert.equal(r6[0].item.due_date, "2026-11-13");
  assert.equal(r6[0].rank, 0);
  assert.equal(
    L.planTaskGroups({
      connected: true,
      focus: [{ task_id: 8, title: "Late one", due_at: due.toISOString() }],
      groups: {},
    })[0].list[0].due_date,
    "2026-11-13",
  );
  assert.equal(L.focusDueDate({ due_at: null }), null);
  assert.equal(L.focusDueDate({ due_at: "not a date" }), null);
}

// The review line: one count, the kinds behind it, and where a single kind goes.
assert.equal(L.reviewSummary(0, 0), null);
assert.deepEqual(L.reviewSummary(3, 2), {
  total: 5,
  title: "5 to review",
  detail: "3 foods · 2 voice notes",
  only: null,
});
assert.deepEqual(L.reviewSummary(1, 0), { total: 1, title: "1 to review", detail: "1 food", only: "food" });
assert.equal(L.reviewSummary(0, 1).only, "voice");

// Streaks: done or minimum extends, skipped is neutral, missed breaks, today's open day ignored.
const occ = (local_date, status) => ({ local_date, status });
assert.deepEqual(
  L.streaks(
    [
      occ("2026-11-08", "completed"),
      occ("2026-11-09", "skipped"),
      occ("2026-11-10", "minimum_completed"),
      occ("2026-11-11", "completed"),
      occ("2026-11-12", "pending"),
    ],
    "2026-11-12",
  ),
  { current: 3, best: 3, missedOnce: false },
);
assert.deepEqual(
  L.streaks(
    [
      occ("2026-11-05", "completed"),
      occ("2026-11-06", "completed"),
      occ("2026-11-07", "completed"),
      occ("2026-11-08", "missed"),
      occ("2026-11-09", "completed"),
    ],
    "2026-11-09",
  ),
  { current: 1, best: 3, missedOnce: false },
);
assert.deepEqual(
  (({ current, best }) => ({ current, best }))(L.streaks([occ("2026-11-12", "missed")], "2026-11-12")),
  { current: 0, best: 0 },
);
assert.deepEqual(
  (({ current, best }) => ({ current, best }))(L.streaks([occ("2026-11-13", "completed")], "2026-11-12")),
  { current: 0, best: 0 },
); // future ignored
assert.deepEqual((({ current, best }) => ({ current, best }))(L.streaks([], "2026-11-12")), {
  current: 0,
  best: 0,
});

// Calendar: all-day vs timed, ordering, and the create_event payload.
const allDay = { summary: "Holiday", start: { date: "2026-11-27" }, end: { date: "2026-11-28" } };
const timed = {
  summary: "Dentist",
  start: { dateTime: "2026-11-27T15:00:00-05:00" },
  end: { dateTime: "2026-11-27T16:00:00-05:00" },
};
assert.equal(L.isAllDay(allDay), true);
assert.equal(L.isAllDay(timed), false);
assert.deepEqual(
  L.sortEvents([timed, allDay]).map((e) => e.summary),
  ["Holiday", "Dentist"],
);
assert.equal(L.eventStart({}), null);
assert.deepEqual(
  L.eventPayload({ title: "Dentist", date: "2026-11-27", start: "15:00", end: "16:00", location: "Main St" }),
  {
    data: {
      summary: "Dentist",
      start_date_time: "2026-11-27 15:00:00",
      end_date_time: "2026-11-27 16:00:00",
      location: "Main St",
    },
  },
);
assert.deepEqual(L.eventPayload({ title: "Trip", date: "2026-12-31", allDay: true }), {
  data: { summary: "Trip", start_date: "2026-12-31", end_date: "2027-01-01" },
});
assert.equal(L.eventPayload({ title: "", date: "2026-11-27" }).error, "Give the event a title.");
// An end earlier than the start runs past midnight; an equal end is refused.
assert.equal(
  L.eventPayload({ title: "X", date: "2026-11-27", start: "23:00", end: "00:30" }).data.end_date_time,
  "2026-11-28 00:30:00",
);
assert.equal(
  L.eventPayload({ title: "X", date: "2026-11-27", start: "15:00", end: "15:00" }).error,
  "Give the event an end time after it starts.",
);

// Habit day rolls over at 4 AM; events show on every day they touch.
assert.equal(L.habitDay(new Date(2026, 10, 13, 2, 0)), "2026-11-12");
assert.equal(L.habitDay(new Date(2026, 10, 13, 9, 0)), "2026-11-13");
const multi = { start: { date: "2026-11-12" }, end: { date: "2026-11-15" } };
assert.equal(L.eventOnDay(multi, "2026-11-14"), true);
assert.equal(L.eventOnDay(multi, "2026-11-15"), false); // all-day end date is exclusive
const lateNight = {
  start: { dateTime: new Date(2026, 10, 12, 23, 0).toISOString() },
  end: { dateTime: new Date(2026, 10, 13, 1, 0).toISOString() },
};
assert.equal(L.eventOnDay(lateNight, "2026-11-13"), true);
assert.equal(L.eventOnDay(lateNight, "2026-11-14"), false);
assert.equal(
  L.eventKey({ calendar: "calendar.a", uid: "1", start: { date: "2026-11-12" }, summary: "X" }),
  "calendar.a|1|2026-11-12|X",
);
const late = L.eventDefaults(new Date(2026, 10, 12, 23, 10));
assert.deepEqual(late, { date: "2026-11-13", start: "00:00", end: "01:00" });
assert.deepEqual(L.eventDefaults(new Date(2026, 10, 12, 22, 10)), {
  date: "2026-11-12",
  start: "23:00",
  end: "00:00",
});
assert.equal(L.calendarColor("calendar.a"), L.calendarColor("calendar.a"));

// Tomorrow card: the morning ahead, and when it shows.
assert.equal(L.tomorrowTarget(new Date(2026, 10, 12, 20, 0)), "2026-11-13");
assert.equal(L.tomorrowTarget(new Date(2026, 10, 13, 1, 30)), "2026-11-13"); // before 4 AM: this morning
assert.equal(L.tomorrowTarget(new Date(2026, 11, 31, 18, 0)), "2027-01-01");
assert.equal(L.showTomorrow(new Date(2026, 10, 12, 12, 0)), false);
assert.equal(L.showTomorrow(new Date(2026, 10, 12, 12, 0), true), true);
assert.equal(L.showTomorrow(new Date(2026, 10, 12, 17, 0)), true);
assert.equal(L.showTomorrow(new Date(2026, 10, 13, 2, 0)), true);

// Habit parts of the day and quick-add dates (2026-11-13 is a Friday).
assert.equal(L.dayPart("07:30:00"), "Morning");
assert.equal(L.dayPart("13:00:00"), "Afternoon");
assert.equal(L.dayPart("21:30:00"), "Evening");
assert.equal(L.dayPart(null), "Anytime");
// Plan → Habits order within a part: by time; in the evening the open ones first.
{
  const hi = (id, time, status) => ({
    habit: { id, preferred_time: time },
    occurrence: { id: `o${id}`, status },
  });
  const part = [
    hi("c", "21:30:00", "pending"),
    hi("a", "18:00:00", "completed"),
    hi("d", null, "missed"),
    hi("b", "19:00:00", "skipped"),
    hi("e", "20:00:00", "minimum_completed"),
  ];
  const ids = (list) => list.map((i) => i.habit.id).join("");
  assert.equal(ids(L.planHabitOrder(part)), "abecd", "by time; no time last");
  assert.equal(ids(L.planHabitOrder(part, { late: false })), "abecd");
  assert.equal(
    ids(L.planHabitOrder(part, { late: true })),
    "cdabe",
    "open (missed counts as open) first, each half by time",
  );
  assert.equal(
    ids(L.planHabitOrder(part, { late: true, held: new Set(["oe"]) })),
    "ecdab",
    "a row being checked off keeps its open place",
  );
  assert.equal(ids(part), "cadbe", "the input is not reordered");
  assert.deepEqual(L.planHabitOrder(null, { late: true }), []);
}
const qd = (t) => L.parseQuickDate(t, "2026-11-13");
assert.deepEqual(qd("Call mom tomorrow"), { title: "Call mom", due: "2026-11-14", matched: "tomorrow" });
assert.equal(qd("Pay rent fri").due, "2026-11-20"); // Friday today means next Friday
assert.equal(qd("Pay rent on monday").due, "2026-11-16");
assert.equal(qd("Pay rent on monday").title, "Pay rent");
assert.equal(qd("Book flights in 3 days").due, "2026-11-16");
assert.equal(qd("Plan trip next week").due, "2026-11-16");
assert.equal(qd("Water plants today").due, "2026-11-13");
assert.equal(qd("Friday's report").due, null); // only a trailing date counts
assert.equal(qd("tomorrow").due, null); // a date alone is not a task
assert.equal(qd("Fix the sun").due, null); // short forms that are words need on/due/by
assert.equal(qd("Read about the sat").due, null);
assert.equal(qd("Dentist on wed").due, "2026-11-18");
assert.equal(qd("Dentist on wed").title, "Dentist");
assert.equal(qd("Buy milk").due, null);

// Sol chat: text vs voice, Sol's state, the thread window and the fallback task.
assert.equal(L.chatKind({ content_type: "text/plain" }), "text");
assert.equal(L.chatKind({ content_type: "audio/webm" }), "voice");
assert.equal(L.chatKind({}), "voice");
assert.deepEqual(
  ["queued", "leased", "failed", "transcribed", "review_required"].map((status) => L.chatState({ status })),
  ["queued", "thinking", "failed", "done", "done"],
);
assert.equal(
  L.chatNeedsUser({ status: "transcribed", proposals: [{ kind: "task", state: "needs_review" }] }),
  true,
);
assert.equal(
  L.chatNeedsUser({ status: "transcribed", proposals: [{ kind: "meal_item", state: "needs_review" }] }),
  false,
);
assert.equal(L.chatNeedsUser({ status: "review_required", proposals: [] }), true);
assert.equal(L.chatPending([{ status: "transcribed" }, { status: "leased" }]), true);
assert.equal(L.chatPending([{ status: "transcribed" }]), false);
const ce = (id, day, status = "transcribed", proposals = []) => ({
  id,
  habit_day: day,
  captured_at: `${day}T15:00:00Z`,
  status,
  proposals,
});
// Day threads: one Sol day at a time, open items from earlier days only counted on today.
const thread = L.chatDayThread(
  [
    ce("today", "2026-11-13"),
    ce("old", "2026-11-10"),
    ce("oldOpen", "2026-11-09", "review_required"),
    ce("oldQueued", "2026-11-11", "queued"),
    ce("todayFirst", "2026-11-13"),
  ],
  "2026-11-13",
  "2026-11-13",
);
assert.deepEqual(
  thread.shown.map((e) => e.id),
  ["today", "todayFirst"],
);
assert.deepEqual(
  thread.carried.map((e) => e.id),
  ["oldOpen", "oldQueued"],
);
const early = { ...ce("early", "2026-11-13"), captured_at: "2026-11-13T09:00:00Z" };
assert.deepEqual(
  L.chatDayThread([ce("late", "2026-11-13"), early], "2026-11-13", "2026-11-13").shown.map((e) => e.id),
  ["early", "late"],
); // oldest first
const past = L.chatDayThread(
  [ce("a", "2026-11-12"), ce("b", "2026-11-11", "review_required")],
  "2026-11-12",
  "2026-11-13",
);
assert.deepEqual([past.shown.map((e) => e.id), past.carried], [["a"], []]); // carried only on today
assert.deepEqual(L.chatDayThread(null, "2026-11-13", "2026-11-13"), { shown: [], carried: [] });
// A typed message not back from the server yet carries `day`; habit_day wins over captured_at.
assert.deepEqual(
  L.chatDayThread(
    [{ id: "l", day: "2026-11-13", captured_at: "2026-11-14T08:00:00Z" }],
    "2026-11-13",
    "2026-11-13",
  ).shown.length,
  1,
);
assert.equal(L.chatDayOf({ habit_day: "2026-11-12", captured_at: "2026-11-13T15:00:00Z" }), "2026-11-12");
assert.equal(L.chatDayOf(null), null);
assert.deepEqual(
  L.chatDays(
    [
      ce("a", "2026-11-12"),
      ce("b", "2026-11-13"),
      ce("c", "2026-11-12", "review_required"),
      ce("future", "2026-11-14"),
    ],
    "2026-11-13",
  ),
  [
    { day: "2026-11-13", count: 1, needs_review: 0 },
    { day: "2026-11-12", count: 2, needs_review: 1 },
  ],
);
assert.deepEqual(L.chatDays(null, "2026-11-13"), []);
const navDays = [{ day: "2026-11-12" }, { day: "2026-11-09" }];
assert.equal(L.chatAdjacentDay(navDays, "2026-11-13", "2026-11-13", -1), "2026-11-12");
assert.equal(L.chatAdjacentDay(navDays, "2026-11-12", "2026-11-13", -1), "2026-11-09");
assert.equal(L.chatAdjacentDay(navDays, "2026-11-09", "2026-11-13", -1), null);
assert.equal(L.chatAdjacentDay(navDays, "2026-11-09", "2026-11-13", 1), "2026-11-12");
assert.equal(L.chatAdjacentDay(navDays, "2026-11-12", "2026-11-13", 1), "2026-11-13"); // today is always there
assert.equal(L.chatAdjacentDay(navDays, "2026-11-13", "2026-11-13", 1), null);
assert.equal(L.chatAdjacentDay([], "2026-11-13", "2026-11-13", -1), null);
assert.deepEqual(L.chatMerge([{ id: 1, status: "queued" }, { id: 2 }], [{ id: 1, status: "transcribed" }]), [
  { id: 1, status: "transcribed" },
  { id: 2 },
]);
assert.deepEqual(
  [0, 1, 2, 3, 9].map((n) => L.chatPollDelay(n)),
  [5_000, 15_000, 30_000, 60_000, 60_000],
);
assert.equal(
  L.chatSignature([{ id: 1, status: "queued" }]) === L.chatSignature([{ id: 1, status: "leased" }]),
  false,
);
assert.equal(L.chatSignature([{ id: 1 }, { id: 2 }]), L.chatSignature([{ id: 2 }, { id: 1 }]));
assert.equal(L.chatSummary([]), "Nothing to change. It's saved here.");
assert.equal(L.chatSummary([{ state: "applied" }, { state: "needs_review" }]), "One thing needs your OK.");
assert.equal(L.chatSummary([{ state: "needs_review" }, {}]), "2 things need your OK.");
assert.equal(L.chatSummary([{ state: "applied" }, { state: "dismissed" }]), "Done.");
assert.deepEqual(L.chatFallbackTask("  call mom\n fri ", "2026-11-13"), {
  title: "call mom",
  due: "2026-11-20",
});
assert.deepEqual(L.chatFallbackTask("Brain dump with no date", "2026-11-13"), {
  title: "Brain dump with no date",
  due: null,
});
assert.equal(L.chatFallbackTask("x".repeat(300), "2026-11-13").title.length, 250);

console.log("sol-app logic: ok");

// Bedtime, scene order, and "never miss twice".
assert.equal(L.bedtime("06:30:00", 8), "22:30");
assert.equal(L.bedtime("07:15", 7.5), "23:45");
assert.equal(L.bedtime("01:00", 8), "17:00");
assert.equal(L.bedtime(null, 8), null);
const scenes = [{ name: "a" }, { name: "m", when: "morning" }, { name: "e", when: "evening" }];
assert.deepEqual(
  L.orderScenes(scenes, at(7, 0)).map((q) => q.name),
  ["m", "a", "e"],
);
assert.deepEqual(
  L.orderScenes(scenes, at(21, 0)).map((q) => q.name),
  ["e", "a", "m"],
);
assert.deepEqual(
  L.orderScenes(scenes, at(14, 0)).map((q) => q.name),
  ["a", "m", "e"],
);
const day = (d, status) => ({ local_date: d, status });
assert.equal(
  L.streaks(
    [day("2026-11-10", "completed"), day("2026-11-11", "completed"), day("2026-11-12", "missed")],
    "2026-11-13",
  ).missedOnce,
  true,
);
assert.equal(
  L.streaks([day("2026-11-11", "missed"), day("2026-11-12", "missed")], "2026-11-13").missedOnce,
  false,
);
assert.equal(
  L.streaks(
    [day("2026-11-11", "completed"), day("2026-11-12", "missed"), day("2026-11-12", "skipped")],
    "2026-11-13",
  ).missedOnce,
  true,
);
assert.equal(L.streaks([day("2026-11-12", "completed")], "2026-11-13").missedOnce, false);

const brief = L.morningBriefing({
  now: at(7, 5),
  outside: "55 degrees",
  habits: 4,
  event: "Dentist at 9:30 AM",
  focus: ["Pay rent"],
  firstStep: "Drink water",
});
assert.equal(
  brief,
  "Good morning. It's 7:05 AM. Outside it's 55 degrees. You have 4 habits today. First on your calendar: Dentist at 9:30 AM. Focus: Pay rent. First step: Drink water.",
);
assert.equal(L.morningBriefing({ now: at(6, 0) }), "Good morning. It's 6:00 AM.");

// 2026-11-13 is a Friday; Nov 6 and Oct 30 are earlier Fridays.
const gdays = [
  { day: "2026-10-30", score: 70 },
  { day: "2026-11-06", score: 80 },
  { day: "2026-11-12", score: 99 },
  { day: "2026-11-13", score: 84 },
];
assert.deepEqual(L.usualWeekday(gdays, "2026-11-13"), {
  score: 84,
  usual: 75,
  diff: 9,
  weekday: "Friday",
  samples: 2,
});
assert.equal(L.usualWeekday(gdays.slice(1), "2026-11-13"), null); // one earlier Friday isn't a usual
assert.equal(L.usualWeekday([{ day: "2026-11-13", score: null }], "2026-11-13"), null);
// Tuesday Dec 8 compares with November's Tuesdays once last month is passed in, only
// those graded by the same formula and within 8 weeks; a duplicate day counts once.
const tue = [
  { day: "2026-10-06", score: 40, formula: "deep_work" }, // more than 8 weeks back
  { day: "2026-11-11", score: 95, formula: "habits" }, // a Wednesday anyway
  { day: "2026-11-17", score: 99, formula: "habits" }, // the easier formula
  { day: "2026-11-24", score: 70, formula: "deep_work" },
  { day: "2026-11-24", score: 70, formula: "deep_work" },
  { day: "2026-12-01", score: 80, formula: "deep_work", final: false },
  { day: "2026-12-08", score: 84, formula: "deep_work" },
];
assert.equal(
  L.usualWeekday(tue.slice(-2), "2026-12-08"),
  null,
  "the current month alone has no final earlier Tuesday",
);
assert.equal(L.usualWeekday(tue, "2026-12-08"), null, "one same-formula Tuesday is not a usual");
const tue2 = [...tue, { day: "2026-11-10", score: 76, formula: "deep_work" }];
assert.deepEqual(L.usualWeekday(tue2, "2026-12-08"), {
  score: 84,
  usual: 73,
  diff: 11,
  weekday: "Tuesday",
  samples: 2,
});

const now0 = new Date("2026-11-13T12:00:00Z");
assert.equal(L.since("2026-11-13T11:58:00Z", now0), "");
assert.equal(L.since("2026-11-13T11:37:00Z", now0), "");
assert.equal(L.since("2026-11-13T09:00:00Z", now0), "3 h");
assert.equal(L.since("2026-11-10T12:00:00Z", now0), "3 days");
assert.equal(L.since(null, now0), "");

// Trends, door openings, month report, weakest habit.
const n12 = new Date("2026-11-13T12:00:00Z");
const hist = (pairs) => pairs.map(([iso, v]) => ({ last_changed: iso, state: String(v) }));
assert.equal(
  L.trend(
    hist([
      ["2026-11-13T08:00:00Z", 68],
      ["2026-11-13T10:30:00Z", 70],
      ["2026-11-13T11:50:00Z", 71],
    ]),
    n12,
  ),
  "up",
);
assert.equal(
  L.trend(
    hist([
      ["2026-11-13T08:00:00Z", 71],
      ["2026-11-13T11:50:00Z", 70.5],
    ]),
    n12,
  ),
  "",
);
assert.equal(
  L.trend(
    hist([
      ["2026-11-13T09:30:00Z", 72],
      ["2026-11-13T11:50:00Z", 69],
    ]),
    n12,
  ),
  "down",
);
assert.equal(L.trend(hist([["2026-11-13T11:50:00Z", 69]]), n12), "");
assert.deepEqual(
  L.openings(
    hist([
      ["a", "off"],
      ["2026-11-13T09:00:00Z", "on"],
      ["c", "off"],
      ["2026-11-13T18:02:00Z", "on"],
      ["e", "off"],
    ]),
  ),
  { count: 2, last: "2026-11-13T18:02:00Z" },
);
assert.deepEqual(
  L.openings(
    hist([
      ["2026-11-13T09:00:00Z", "on"],
      ["c", "off"],
    ]),
  ),
  { count: 0, last: null },
); // already open at the start
const mdays = [
  { day: "2026-11-02", score: 90, letter: "A-", final: true },
  { day: "2026-11-09", score: 80, letter: "B-", final: true },
  { day: "2026-11-03", score: 60, letter: "D", final: true },
  { day: "2026-11-10", score: 70, letter: "C-", final: true },
  { day: "2026-11-11", score: null, letter: null },
  { day: "2026-11-13", score: 99, letter: "A+", final: false },
];
const rep = L.monthReport(mdays, "en-US");
assert.equal(rep.graded, 4);
assert.equal(rep.average, 75);
assert.deepEqual(rep.letters, { A: 1, B: 1, D: 1, C: 1 });
assert.deepEqual(rep.bestWeekday, { day: "Monday", score: 85 });
assert.deepEqual(rep.weakWeekday, { day: "Tuesday", score: 65 });
assert.equal(rep.bestDay.day, "2026-11-02");
assert.equal(L.monthReport([]), null);
assert.equal(
  L.weakestHabit([
    { name: "a", eligible: 4, consistency_rate: 0.5 },
    { name: "b", eligible: 4, consistency_rate: 0.25 },
    { name: "c", eligible: 2, consistency_rate: 0 },
  ]).name,
  "b",
);
assert.equal(L.weakestHabit([{ name: "a", eligible: 7, consistency_rate: 0.9 }]), null);
assert.equal(
  L.monthReport([
    { day: "2026-11-02", score: 80, letter: "B", final: true },
    { day: "2026-11-09", score: 80, letter: "B", final: true },
    { day: "2026-11-03", score: 81, letter: "B", final: true },
    { day: "2026-11-10", score: 80, letter: "B", final: true },
  ]).evenWeekdays,
  true,
);
assert.equal(
  L.openings(
    hist([
      ["a", "off"],
      ["2026-11-13T09:00:00Z", "on"],
      ["b", "unavailable"],
      ["c", "on"],
      ["d", "off"],
    ]),
  ).count,
  1,
);
assert.equal(rep.evenWeekdays, false);

const nf = new Date("2026-11-13T02:00:00Z"); // 9 PM EST the evening before
const nt = new Date("2026-11-13T13:00:00Z"); // 8 AM EST
const n4 = new Date("2026-11-13T09:00:00Z"); // 4 AM EST
const nr = L.nightReport({
  temp: hist([
    ["2026-11-13T02:00:00Z", 70.04],
    ["2026-11-13T06:00:00Z", 67.53999],
    ["2026-11-13T11:00:00Z", 69],
  ]),
  // Stamped at the start (open), a dropout, then closed and one real opening.
  door: hist([
    ["2026-11-13T02:00:00Z", "off"],
    ["2026-11-13T04:00:00Z", "on"],
    ["2026-11-13T04:00:30Z", "unavailable"],
    ["2026-11-13T04:00:40Z", "on"],
    ["2026-11-13T04:01:00Z", "off"],
  ]),
  lights: {
    "light.a": hist([
      ["2026-11-13T02:00:00Z", "on"],
      ["2026-11-13T03:30:00Z", "off"],
    ]),
    "light.b": hist([
      ["2026-11-13T02:00:00Z", "on"],
      ["2026-11-13T04:52:00Z", "off"],
      ["2026-11-13T10:00:00Z", "on"],
    ]),
    "light.c": hist([["2026-11-13T02:00:00Z", "off"]]),
  },
  from: nf,
  to: nt,
  lightsTo: n4,
});
assert.deepEqual(nr, { temp: { min: 67.5, max: 70 }, doorOpenings: 1, lightsOff: "2026-11-13T04:52:00Z" });
// Nothing changed after 9 PM: no "lights off at 9 PM".
assert.equal(
  L.nightReport({
    lights: { "light.c": hist([["2026-11-13T02:00:00Z", "off"]]) },
    from: nf,
    to: nt,
    lightsTo: n4,
  }),
  null,
);
// A lamp left on all night.
assert.deepEqual(
  L.nightReport({
    lights: {
      "light.a": hist([["2026-11-13T02:00:00Z", "on"]]),
      "light.b": hist([
        ["2026-11-13T02:00:00Z", "on"],
        ["2026-11-13T04:00:00Z", "off"],
      ]),
    },
    from: nf,
    to: nt,
    lightsTo: n4,
  }),
  { lightLeftOn: true },
);
// A door already open at 9 PM is not an opening.
assert.equal(
  L.nightReport({
    door: hist([
      ["2026-11-13T02:00:00Z", "on"],
      ["2026-11-13T03:00:00Z", "off"],
    ]),
    from: nf,
    to: nt,
  }).doorOpenings,
  0,
);
assert.equal(L.nightReport({ from: nf, to: nt }), null);

// Plan: task groups in order, a focused task listed once (under Focus), far-off groups fold to 3.
const planTasks = {
  connected: true,
  error: null,
  today: "2026-11-14",
  focus_limit: 3,
  focus: [
    {
      task_id: 7,
      title: "Starred",
      project_title: "Inbox",
      due_at: "2026-11-14T23:59:00-05:00",
      done: false,
    },
  ],
  groups: {
    overdue: [{ id: 1, title: "Late", due_date: "2026-11-12" }],
    today: [
      { id: 7, title: "Starred", due_date: "2026-11-14" },
      { id: 2, title: "Now", due_date: "2026-11-14", focused: false },
    ],
    upcoming: [3, 4, 5, 6].map((id) => ({ id, title: `U${id}`, due_date: "2026-11-16" })),
    later: [],
    no_date: [{ id: 8, title: "Someday", done: true }],
  },
};
const pg = L.planTaskGroups(planTasks);
assert.deepEqual(
  pg.map((g) => g.key),
  ["focus", "overdue", "today", "upcoming", "later", "no_date"],
);
assert.deepEqual(pg[0].list, [
  { id: 7, title: "Starred", project_title: "Inbox", due_date: "2026-11-14", done: false, focused: true },
]);
assert.deepEqual(
  pg[2].list.map((t) => t.id),
  [2],
);
assert.deepEqual(L.planTaskGroups({ connected: false }), []);
assert.equal(L.planShown("upcoming", 4), 3);
assert.equal(L.planShown("upcoming", 4, true), 4);
assert.equal(L.planShown("no_date", 3), 3);
assert.equal(L.planShown("today", 9), 9);
assert.equal(L.planShown("overdue", 9), 9);
assert.deepEqual(
  L.planCounts({
    routines: [{ status: "completed" }, { status: "in_progress" }, { status: "pending" }],
    today: [habit("a", "completed"), habit("b", "pending"), habit("c", "missed"), habit("d", "skipped")],
    tasks: planTasks,
  }),
  { routines: { done: 1, total: 3 }, habits: { left: 2, done: 1, total: 4, rest: false }, tasks: 7 },
);
assert.deepEqual(L.planCounts({ routines: null, today: null, tasks: null }), {
  routines: { done: 0, total: 0 },
  habits: { left: 0, done: 0, total: 0, rest: false },
  tasks: null,
});
// A rest day: the chip and the header both say rest, not "2 left".
assert.deepEqual(L.planCounts({ today: [habit("a", "pending"), habit("b", "pending")], rest: true }).habits, {
  left: 0,
  done: 0,
  total: 2,
  rest: true,
});
// Upcoming and Later are sorted soonest first before "Show N more" cuts them; undated go last.
assert.deepEqual(
  L.planByDue([
    { id: 1, due_date: "2026-11-20" },
    { id: 2 },
    { id: 3, due_date: "2026-11-16" },
    { id: 4, due_date: "2026-11-18" },
  ]).map((t) => t.id),
  [3, 4, 1, 2],
);
assert.deepEqual(L.planByDue(null), []);

// The calendar list's window starts with the habit day: at 01:30 last evening is still in it.
{
  const at = (h) => new Date(2026, 11, 15, h, 30);
  const w1 = L.calendarWindow(at(1));
  assert.deepEqual(
    [w1.start.getDate(), w1.start.getHours(), w1.end.getDate(), w1.end.getHours()],
    [14, 0, 22, 0],
  );
  const w2 = L.calendarWindow(at(9));
  assert.deepEqual([w2.start.getDate(), w2.start.getHours(), w2.end.getDate()], [15, 0, 22]);
}
// Calendar day labels follow the habit day: at 01:30 last evening's 9 PM event is "Today",
// a 1 AM event belongs to that evening, an all-day event keeps its date, and 9 AM is tomorrow.
{
  const ev = (y, mo, d, h, m = 0) => ({ start: { dateTime: new Date(y, mo, d, h, m).toISOString() } });
  const today = L.habitDay(new Date(2026, 11, 15, 1, 30));
  assert.equal(today, "2026-12-14");
  assert.equal(L.relativeDay(L.eventHabitDay(ev(2026, 11, 14, 21)), today), "Today");
  assert.equal(L.relativeDay(L.eventHabitDay(ev(2026, 11, 15, 1)), today), "Today");
  assert.equal(L.relativeDay(L.eventHabitDay(ev(2026, 11, 15, 9)), today), "Tomorrow");
  assert.equal(L.eventHabitDay({ start: { date: "2026-12-15" } }), "2026-12-15");
  assert.equal(L.eventHabitDay({}), null);
}
// Completed history: grouped by the day each task was finished, undated ones last.
{
  const days = L.taskHistoryDays(
    [
      { id: 1, title: "A", done_at: "2026-12-11T16:55:49-05:00" },
      { id: 2, title: "B", done_at: null },
      { id: 3, title: "C", done_at: "2026-12-11T09:05:00-05:00" },
      { id: 4, title: "D", done_at: "2026-12-10T20:30:16-05:00" },
    ],
    "2026-12-11",
  );
  assert.deepEqual(
    days.map((d) => [d.label, d.list.map((t) => t.id)]),
    [
      ["Today", [1, 3]],
      ["Yesterday", [4]],
      ["Earlier", [2]],
    ],
  );
  assert.equal(days[0].list[0].time, "4:55 PM");
  assert.equal(days[0].list[1].time, "9:05 AM");
  assert.deepEqual(L.taskHistoryDays(null), []);
  // Done after midnight but before the 4 AM rollover: still the habit day, not "Tomorrow".
  const late = L.taskHistoryDays(
    [
      { id: 5, title: "E", done_at: "2026-12-15T00:30:00-05:00" },
      { id: 6, title: "F", done_at: "2026-12-14T22:10:00-05:00" },
      { id: 7, title: "G", done_at: "2026-12-14T03:59:00-05:00" },
      { id: 8, title: "H", done_at: "2026-12-14T04:00:00-05:00" },
    ],
    "2026-12-14",
  );
  assert.deepEqual(
    late.map((d) => [d.label, d.day, d.list.map((t) => t.id)]),
    [
      ["Today", "2026-12-14", [5, 6, 8]],
      ["Yesterday", "2026-12-13", [7]],
    ],
  );
  assert.equal(late[0].list[0].time, "12:30 AM");
}
// Plan pages: link names, old names and the dashboard.
// "today" is the Today page and the deep work chip's "dw" lands there.
assert.equal(L.planView("today"), "today");
assert.equal(L.planView("dw"), "today");
assert.equal(L.planView("habits"), "habits");
assert.equal(L.planView("tasks"), "tasks");
assert.equal(L.planView("routines"), "routines");
assert.equal(L.planView("gym"), "gym");
assert.equal(L.planView("wake"), "wake");
assert.equal(L.planView("dash"), "dash");
assert.equal(L.planView("bogus"), null);
assert.equal(L.planView(null), null);
// Page slides follow the sub-bar's order; the wake page is always deeper; the same page is 0.
assert.equal(L.planPageDir("dash", "routines"), 1);
assert.equal(L.planPageDir("tasks", "routines"), -1);
assert.equal(L.planPageDir("routines", "dash"), -1);
assert.equal(L.planPageDir("habits", "gym"), 1);
assert.equal(L.planPageDir("routines", "wake"), 1);
assert.equal(L.planPageDir("wake", "routines"), -1);
assert.equal(L.planPageDir("wake", "gym"), -1);
assert.equal(L.planPageDir("today", "habits"), 1);
assert.equal(L.planPageDir("dash", "today"), 1);
assert.equal(L.planPageDir("today", "dash"), -1);
assert.equal(L.planPageDir("today", "wake"), 1);
// Manage is one page (Money), so it has no sub-pages to name.
assert.equal(L.subView("manage", "money"), null);
assert.equal(L.subView("manage", "dash"), null);
// Whole dollars without cents, a thousands comma, and a minus sign before the dollar sign.
assert.equal(L.fnMoney(1000), "$10");
assert.equal(L.fnMoney(1605), "$16.05");
assert.equal(L.fnMoney(120405), "$1,204.05");
assert.equal(L.fnMoney(5), "$0.05");
assert.equal(L.fnMoney(null), "$0");
// Reads never retire an Undo; anything else is a write (panel/index.js _wrote).
assert.equal(L.isRead("sol_habits/dashboard"), true);
assert.equal(L.isRead("sol_habits/gym_workout"), true);
assert.equal(L.isRead("sol_habits/gym_workout_update"), false);
assert.equal(L.isRead("sol_habits/task_action"), false);
assert.equal(L.isRead("sol_habits/action"), false);
// The Today card: every line is always there, whatever is missing.
{
  const r = [{ routine_id: "a", name: "Morning", status: "in_progress", completed_steps: 3, total_steps: 7 }];
  const c = L.todayCard({
    grade: { letter: "B+", final: false },
    routines: r,
    dw: { counted_minutes: 52, target_minutes: 90 },
    food: { cal: 1640, goal: 2300 },
  });
  assert.equal(c.title, "Grade so far B+");
  assert.equal(c.letter, "B+");
  assert.equal(c.routine, "Morning · 3 of 7 steps");
  assert.equal(c.deep, L.dwOfLine(52, 90));
  assert.equal(c.food, `${(1640).toLocaleString()} of ${(2300).toLocaleString()} kcal`);
  assert.equal(L.todayCard({ grade: { letter: "A", final: true } }).title, "Grade A");
  const empty = L.todayCard();
  assert.deepEqual(empty, {
    title: "No grade yet",
    letter: null,
    routine: "None today",
    deep: "–",
    food: "Not available",
  });
  assert.equal(L.todayCard({ rest: true, grade: { letter: "A" } }).title, "Rest day");
  assert.equal(L.todayCard({ rest: true, grade: { letter: "A" } }).letter, null);
  assert.equal(
    L.todayCard({ routines: [{ routine_id: "a", name: "M", status: "completed" }] }).routine,
    "All done",
  );
  assert.equal(
    L.todayCard({
      dw: { counted_minutes: 10, target_minutes: 90, active: { started_at: "x" } },
      dwElapsed: 25,
    }).deep,
    `Running · ${L.dwFmt(25)}`,
  );
  assert.equal(L.todayCard({ food: { cal: 500, goal: 0 } }).food, "500 kcal");
}
// Dashboard cards.
{
  const rs = [
    { routine_id: "a", status: "completed" },
    { routine_id: "b", status: "pending" },
    { routine_id: "c", status: "in_progress" },
  ];
  assert.deepEqual(L.planDashRoutines(rs), { done: 1, total: 3, next: rs[2] });
  assert.equal(L.planDashRoutines([rs[0], rs[1]]).next, rs[1]);
  assert.equal(L.planDashRoutines([rs[0]]).next, null);
  assert.equal(L.planDashRoutines([{ routine_id: "m", status: "missed" }]).next.routine_id, "m");
  assert.deepEqual(L.planDashRoutines(null), { done: 0, total: 0, next: null });
  const hs = [
    habit("late", "pending", "21:00:00"),
    habit("done", "completed", "07:00:00"),
    habit("min", "minimum_completed", "08:00:00"),
    habit("skip", "skipped", "09:00:00"),
    habit("none", null),
    habit("gone", "canceled", "10:00:00"),
    habit("a", "pending", "12:00:00"),
    habit("b", "missed", "13:00:00"),
  ];
  const dh = L.planDashHabits(hs);
  assert.deepEqual(dh.dots, ["done", "min", "skip", "open", "open", "open"]);
  assert.deepEqual(
    dh.next.map((h) => h.habit.id),
    ["a", "b", "late"],
  );
  assert.deepEqual(
    L.planDashHabits(hs, 1).next.map((h) => h.habit.id),
    ["a"],
  );
  assert.deepEqual(L.planDashHabits(null), { dots: [], left: 0, next: [] });
  // "N to go" counts what is still open, the same number as the sub-bar's "N left": the
  // skipped one is not left, so a day with every habit done or skipped reaches "All done".
  assert.equal(dh.left, 3);
  assert.equal(dh.left, L.planCounts({ today: hs }).habits.left);
  assert.equal(L.planDashHabits([habit("x", "completed"), habit("y", "skipped")]).left, 0);
  const tk = {
    today: "2026-11-17",
    focus: [{ task_id: 5, title: "F", done: false }],
    groups: {
      overdue: [
        { id: 1, title: "O1" },
        { id: 5, title: "F" },
      ],
      today: [
        { id: 2, title: "T1" },
        { id: 3, title: "T2", done: true },
      ],
      upcoming: [{ id: 4, title: "U" }],
      later: [],
      no_date: [],
    },
  };
  const dt = L.planDashTasks(tk);
  assert.equal(dt.overdue, 1);
  assert.equal(dt.today, 1);
  assert.equal(dt.open, 4);
  assert.deepEqual(
    dt.top.map((t) => t.id),
    [1, 5, 2],
  );
  assert.equal(L.planDashTasks(null), null);
  assert.equal(L.planDashTasks({ connected: false }), null);
}
// Progress glance: the longest streak, counting today once it's done; under 2 days is no streak.
const sItem = (id, status) => ({
  habit: { id, name: id.toUpperCase() },
  occurrence: status ? { status } : null,
});
assert.deepEqual(
  L.bestStreak([sItem("a", "completed"), sItem("b", "pending"), sItem("c", "minimum_completed")], {
    a: 3,
    b: 5,
    c: 4,
  }),
  { name: "B", days: 5 },
);
assert.deepEqual(L.bestStreak([sItem("a", "completed"), sItem("b", "pending")], { a: 5, b: 5 }), {
  name: "A",
  days: 6,
});
assert.equal(L.bestStreak([sItem("a", "pending")], { a: 1 }), null);
assert.equal(L.bestStreak([sItem("a", "completed")], {}), null);
assert.equal(L.bestStreak(), null);

// Foods to check: one line per collapsed row.
assert.equal(
  L.foodReviewLine(
    { match: { name: "Almonds" }, quantity: 28, unit: "g", state: "needs_review" },
    "2026-03-08",
  ),
  "Matched Almonds · needs grams",
);
// An amount in a unit that can't be converted says what is missing.
assert.equal(
  L.foodReviewLine({ match: { name: "Rice" }, quantity: 1, unit: "cup" }),
  "Matched Rice · 1 cup · how many grams?",
);
assert.equal(
  L.foodReviewLine({ match: { name: "White rice" }, quantity: 1.5, unit: "bowl" }),
  "Matched White rice · 1.5 bowl · how many grams?",
);
assert.equal(
  L.foodReviewLine({ match: { name: "Eggs" }, quantity: 0.3333, unit: "Serving" }),
  "Matched Eggs · 0.33 Serving · how many grams?",
);
assert.equal(L.foodReviewLine({ match: { name: "Rice" }, quantity: 2 }), "Matched Rice · needs an amount");
assert.equal(
  L.foodReviewLine({ candidates: [{}, {}], habit_day: "2026-03-07" }, "2026-03-08"),
  "Yesterday · 2 close matches · needs a label",
);
assert.equal(L.foodReviewLine({ state: "parsing" }, "2026-03-08"), "Reading the label on the PC");
assert.equal(L.foodReviewLine({}), "No match yet · needs a label");
// The chat's meal card uses this line too, on the proposal itself (no day).
assert.equal(
  L.foodReviewLine({ kind: "meal_item", match: { name: "Almonds" }, unit: "g", state: "needs_review" }),
  "Matched Almonds · needs a label",
);
assert.equal(
  L.foodReviewLine({ kind: "meal_item", candidates: [{}], state: "needs_review" }),
  "1 close match · needs a label",
);

// Today's hero: the first live entry; the wrap-up (null) once no to-do is left, unless something
// is due now; rows sliding away before the hero, or that were the hero, stay out of the list.
const ue = (type, key, rank = 2, leaving = false) => ({ type, key, rank, leaving });
{
  const h = L.todayHero([ue("habit", "h1", 0), ue("task", "t1"), ue("event", "e1", 3), ue("habit", "h2", 3)]);
  assert.equal(h.hero.key, "h1");
  assert.deepEqual(
    h.rest.map((e) => e.key),
    ["t1", "e1", "h2"],
  );
  assert.deepEqual(
    h.then.map((e) => e.key),
    ["t1", "e1"],
  );
  assert.equal(h.todo, 3);
  // The hero just done is sliding away in front of the new hero: it is not drawn in the list.
  const g = L.todayHero(
    [ue("habit", "h1", 0, true), ue("task", "t1"), ue("habit", "h2", 3, true), ue("event", "e1", 3)],
    "h1",
  );
  assert.equal(g.hero.key, "t1");
  assert.deepEqual(
    g.rest.map((e) => e.key),
    ["h2", "e1"],
  );
  assert.deepEqual(
    g.then.map((e) => e.key),
    ["e1"],
  );
  // Only an event left: the wrap-up, with the event in the list.
  assert.equal(L.todayHero([ue("event", "e1", 3)]).hero, null);
  // Plan's Today card: Do next is the first live habit or task, never a routine, event or school.
  assert.equal(
    L.cardNext([ue("routine", "r1", 0), ue("event", "e1", 0), ue("habit", "h1", 3), ue("task", "t1")]).key,
    "h1",
  );
  assert.equal(L.cardNext([ue("habit", "h1", 0, true), ue("routine", "r1"), ue("task", "t1")]).key, "t1");
  assert.equal(L.cardNext([ue("routine", "r1", 0), ue("event", "e1", 3)]), null);
  assert.equal(L.cardNext([]), null);
  assert.deepEqual(
    L.todayHero([ue("event", "e1", 3)]).rest.map((e) => e.key),
    ["e1"],
  );
  // Only a habit or a task is the hero. A soon event, a routine or school work never is;
  // they stay in the list, and the first habit or task behind them leads.
  assert.equal(L.todayHero([ue("event", "e1", 1), ue("event", "e2", 3)]).hero, null);
  {
    const r = L.todayHero([
      ue("routine", "r1", 0),
      ue("event", "e1", 1),
      ue("task", "t1"),
      ue("habit", "h1", 3),
    ]);
    assert.equal(r.hero.key, "t1");
    assert.deepEqual(
      r.rest.map((e) => e.key),
      ["r1", "e1", "h1"],
    );
    assert.equal(r.todo, 3);
    const only = L.todayHero([ue("routine", "r1", 0)]);
    assert.equal(only.hero, null);
    assert.equal(only.todo, 1);
  }
  // The last to-do was the hero and is sliding away under the wrap-up: no ghost in the list.
  assert.deepEqual(
    L.todayHero([ue("habit", "h1", 0, true), ue("event", "e1", 3)], "h1").rest.map((e) => e.key),
    ["e1"],
  );
  assert.deepEqual(L.todayHero([]), { hero: null, rest: [], then: [], todo: 0 });
  assert.equal(L.todayHero(null).hero, null);
}

// The mascot's bubble on Today: one short line from the Do next entry or the day's state.
{
  const noon = new Date(2026, 10, 12, 12, 0);
  const read = {
    type: "habit",
    item: {
      habit: {
        name: "Read",
        preferred_time: "12:10:00",
        habit_type: "duration",
        target_value: "20.0",
        target_unit: "minutes",
      },
      occurrence: { status: "pending" },
    },
  };
  assert.equal(L.mascotLine({ hero: read, now: noon }), "Read is up. 20 minutes!");
  assert.equal(
    L.mascotLine({
      hero: {
        type: "habit",
        item: {
          habit: { name: "Stretch", habit_type: "boolean", target_value: 1 },
          occurrence: { status: "pending" },
        },
      },
      now: noon,
    }),
    "Stretch is up!",
  );
  assert.equal(
    L.mascotLine({
      hero: {
        type: "habit",
        item: { habit: { name: "Walk", preferred_time: "08:00:00" }, occurrence: { status: "pending" } },
      },
      now: noon,
    }),
    "Walk is waiting!",
  );
  assert.equal(
    L.mascotLine({
      hero: { type: "task", item: { title: "Return the library books", due_date: "2026-11-10" } },
      now: noon,
    }),
    "Return the librar… is overdue!",
  );
  assert.equal(
    L.mascotLine({ hero: { type: "task", item: { title: "Call mom", due_date: "2026-11-12" } }, now: noon }),
    "Call mom is next!",
  );
  assert.equal(
    L.mascotLine({ hero: { type: "routine", item: { name: "Morning", status: "in_progress" } }, now: noon }),
    "Keep going: Morning!",
  );
  assert.equal(
    L.mascotLine({ hero: { type: "school", rank: 0, item: { title: "Quiz" } }, now: noon }),
    "Quiz is late!",
  );
  assert.equal(L.mascotLine({ rest: true, hero: read }), "Rest day. Take it easy!");
  assert.equal(L.mascotLine({ habitsTotal: 4 }), "All done. Nice work!");
  assert.equal(L.mascotLine({}), "A clear day. Enjoy it!");
  assert.equal(L.mascotLine({ loaded: false }), "Getting your day ready.");
  assert.equal(L.mascotLine({ loaded: false, error: true }), "Hang on, I'll keep trying.");
  // A missed occurrence waits even before its time; a habit not yet due is up.
  assert.equal(
    L.mascotLine({
      hero: {
        type: "habit",
        item: { habit: { name: "Read", preferred_time: "20:00:00" }, occurrence: { status: "missed" } },
      },
      now: noon,
    }),
    "Read is waiting!",
  );
  // Events: on now once started (or with no start), else the start time with ":00" dropped.
  const ev = (start) => ({
    type: "event",
    item: { summary: "Dentist", start: start ? { dateTime: start.toISOString() } : undefined },
  });
  assert.equal(L.mascotLine({ hero: ev(new Date(2026, 10, 12, 11, 30)), now: noon }), "Dentist is on now.");
  assert.equal(L.mascotLine({ hero: ev(null), now: noon }), "Dentist is on now.");
  assert.equal(
    L.mascotLine({ hero: ev(new Date(2026, 10, 12, 13, 30)), now: noon }),
    `Dentist at ${new Date(2026, 10, 12, 13, 30).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`,
  );
  assert.equal(
    L.mascotLine({ hero: ev(new Date(2026, 10, 12, 14, 0)), now: noon }),
    `Dentist at ${new Date(2026, 10, 12, 14, 0).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(":00 ", " ")}.`,
  );
  assert.equal(L.mascotLine({ hero: { type: "event", item: {} }, now: noon }), "Your event is on now.");
  // A routine not started yet; a school item that is not the late one.
  assert.equal(
    L.mascotLine({ hero: { type: "routine", item: { name: "Evening", status: "pending" } }, now: noon }),
    "Time for Evening!",
  );
  assert.equal(
    L.mascotLine({ hero: { type: "school", rank: 1, item: { title: "Essay" } }, now: noon }),
    "Essay is due soon.",
  );
  // Names are cut at 18 characters: exactly 18 stays whole, 19 becomes 17 plus an ellipsis.
  assert.equal(
    L.mascotLine({ hero: { type: "task", item: { title: "x".repeat(18) } }, now: noon }),
    `${"x".repeat(18)} is next!`,
  );
  assert.equal(
    L.mascotLine({ hero: { type: "task", item: { title: "x".repeat(19) } }, now: noon }),
    `${"x".repeat(17)}… is next!`,
  );
}

// An error message ends as a sentence before "Tap to retry."
assert.equal(L.sentence("Connection lost"), "Connection lost.");
assert.equal(L.sentence("Timed out."), "Timed out.");
assert.equal(L.sentence(" Is it on? "), "Is it on?");
assert.equal(L.sentence(""), "");
assert.equal(L.sentence(null), "");

// Tasks tile: due today or earlier (open), how many overdue, the first title (focused first).
assert.deepEqual(
  L.taskGlance({
    today: "2026-03-08",
    focus: [{ task_id: 2 }],
    groups: {
      overdue: [
        { id: 1, title: "old" },
        { id: 4, title: "gone", done: true },
      ],
      today: [
        { id: 2, title: "now" },
        { id: 3, title: "also" },
      ],
    },
  }),
  { due: 3, overdue: 1, first: "now" },
);
assert.deepEqual(
  L.taskGlance({
    focus: [{ task_id: 9, title: "starred", done: false }],
    groups: { overdue: [], today: [] },
  }),
  { due: 0, overdue: 0, first: "starred" },
);
assert.equal(L.taskGlance({ connected: false }), null);
assert.equal(L.taskGlance(null), null);

// Food tile: calories and protein against goals; null when food isn't reachable.
assert.deepEqual(
  L.foodGlance({
    available: true,
    totals: { calories: 2200.4, protein: 60 },
    goals: { calories: 2000, protein: 120 },
  }),
  { cal: 2200, goal: 2000, calPct: 1, over: true, protein: 60, proteinGoal: 120, proteinPct: 0.5 },
);
assert.deepEqual(L.foodGlance({ available: true, totals: { calories: 500 }, goals: {} }), {
  cal: 500,
  goal: 0,
  calPct: 0,
  over: false,
  protein: null,
  proteinGoal: 0,
  proteinPct: null,
});
assert.equal(L.foodGlance({ available: false }), null);
assert.equal(L.foodGlance(null), null);

// Home tile: lights on among reporting room lights, and the bedroom temperature (else the first
// climate entry with a number); null when neither is known.
{
  const config = {
    rooms: [
      {
        entities: [
          { entity: "light.a" },
          { entity: "light.b" },
          { entity: "light.gone" },
          { entity: "switch.x" },
          { entity: "light.missing" },
        ],
      },
    ],
    climate: [
      { name: "Outside", temperature: "sensor.out" },
      { name: "Bedroom", temperature: "sensor.bed" },
    ],
  };
  const st = (state, attributes = {}) => ({ state, attributes });
  const states = {
    "light.a": st("on"),
    "light.b": st("off"),
    "light.gone": st("unavailable"),
    "switch.x": st("on"),
    "sensor.out": st("50"),
    "sensor.bed": st("70.6", { unit_of_measurement: "°F" }),
  };
  assert.deepEqual(L.homeGlance(config, states), {
    lightsOn: 1,
    lights: 2,
    temp: { name: "Bedroom", value: 71, unit: "°F" },
  });
  assert.deepEqual(L.homeGlance(config, { ...states, "sensor.bed": st("unavailable") }).temp, {
    name: "Outside",
    value: 50,
    unit: "",
  });
  assert.equal(L.homeGlance(config, {}), null);
  assert.equal(L.homeGlance(), null);
}

// Calendar tile: the next timed event today not yet over, else an all-day one, else the next day's.
{
  const now = new Date(2026, 2, 8, 12, 0);
  const ev = (summary, start, end) => ({ summary, start, end });
  const dt = (d, h) => ({ dateTime: new Date(2026, 2, d, h, 0).toISOString() });
  const past = ev("past", dt(8, 9), dt(8, 10));
  const live = ev("live", dt(8, 11), dt(8, 13));
  const later = ev("later", dt(8, 16), dt(8, 17));
  const allDay = ev("holiday", { date: "2026-03-08" }, { date: "2026-03-09" });
  const tomorrow = ev("tomorrow", dt(9, 9), dt(9, 10));
  assert.deepEqual(L.nextEvent([past, live, later], now), { event: live, today: true, now: true });
  assert.deepEqual(L.nextEvent([past, later, tomorrow], now), { event: later, today: true, now: false });
  assert.deepEqual(L.nextEvent([allDay, past, tomorrow], now), { event: allDay, today: true, now: false });
  assert.deepEqual(L.nextEvent([past, tomorrow], now), { event: tomorrow, today: false, now: false });
  assert.equal(L.nextEvent([past], now), null);
  assert.equal(L.nextEvent(null, now), null);
}

// School tile: unfinished work due in the next 7 days, soonest first, late work today included.
{
  const now = new Date(2026, 2, 8, 12, 0);
  const due = (d, h) => new Date(2026, 2, d, h, 0).toISOString();
  const school = {
    configured: true,
    upcoming: [
      { title: "far", due_at: due(20, 9) },
      { title: "b", due_at: due(10, 9) },
      { title: "late today", due_at: due(8, 9) },
      { title: "done", due_at: due(9, 9), done: true },
      { title: "yesterday", due_at: due(7, 9) },
      { title: "a", due_at: due(9, 9) },
    ],
  };
  assert.deepEqual(
    L.schoolWeek(school, now).map((a) => a.title),
    ["late today", "a", "b"],
  );
  assert.deepEqual(L.schoolWeek({ configured: false, upcoming: school.upcoming }, now), []);
  assert.deepEqual(L.schoolWeek(null, now), []);
}

// Bedtime against now: minutes left, negative once passed; past midnight counts as the same night.
assert.deepEqual(L.bedtimeStatus("07:00:00", 8, new Date(2026, 2, 8, 21, 0)), {
  clock: "11:00 PM",
  left: 120,
});
assert.deepEqual(L.bedtimeStatus("07:00:00", 8, new Date(2026, 2, 8, 1, 0)), {
  clock: "11:00 PM",
  left: -120,
});
assert.deepEqual(L.bedtimeStatus("08:30", 7, new Date(2026, 2, 8, 23, 0)), { clock: "1:30 AM", left: 150 });
assert.equal(L.bedtimeStatus(null, 8), null);
assert.equal(L.bedtimeStatus("07:00", 0), null);

// Theme from the sun: light while the sun is up and for 90 minutes after sunset, dark from then
// until sunrise; Home Assistant's dark-mode setting when sun.sun is missing or unusable.
{
  const at = (h, m = 0, d = 8) => new Date(2026, 2, d, h, m);
  const sunset = at(18, 0);
  const sunrise = at(6, 30, 9);
  const up = {
    state: "above_horizon",
    attributes: { next_setting: sunset.toISOString(), next_rising: sunrise.toISOString() },
  };
  // After sunset Home Assistant already points next_setting at tomorrow's sunset.
  const down = {
    state: "below_horizon",
    attributes: { next_setting: at(18, 1, 9).toISOString(), next_rising: sunrise.toISOString() },
  };
  const theme = (now, sun, fb) => L.themeFromSun(now, sun, fb);
  // Midday: light; the next change is the 90-minute mark after the coming sunset.
  assert.deepEqual(theme(at(12, 0), up, true), { dark: false, nextChange: at(19, 30) });
  // 10 and 89 minutes after sunset: still light, until the 90-minute mark.
  assert.deepEqual(theme(at(18, 10), down, true), { dark: false, nextChange: at(19, 31) });
  assert.equal(theme(at(19, 29), down).dark, false);
  // 91 minutes after sunset: dark until the next sunrise.
  assert.deepEqual(theme(at(19, 32), down, false), { dark: true, nextChange: sunrise });
  // 3 AM: dark, next change at sunrise. Before dawn next_setting is today's sunset.
  const night = {
    state: "below_horizon",
    attributes: { next_setting: at(18, 0, 9).toISOString(), next_rising: sunrise.toISOString() },
  };
  assert.deepEqual(theme(at(3, 0, 9), night, false), { dark: true, nextChange: sunrise });
  // One minute before sunrise dark; one minute after (sun.sun flipped) light.
  assert.equal(theme(at(6, 29, 9), night).dark, true);
  const morning = {
    state: "above_horizon",
    attributes: { next_setting: at(18, 0, 9).toISOString(), next_rising: at(6, 31, 10).toISOString() },
  };
  assert.deepEqual(theme(at(6, 31, 9), morning), { dark: false, nextChange: at(19, 30, 9) });
  // Missing entity, unavailable or unknown state, garbage attributes: Home Assistant's setting.
  for (const sun of [
    undefined,
    null,
    { state: "unavailable", attributes: {} },
    { state: "unknown" },
    { state: "below_horizon", attributes: { next_setting: "soon", next_rising: 7 } },
    { state: "above_horizon" },
    { state: "below_horizon", attributes: { next_setting: sunset.toISOString() } },
  ]) {
    assert.deepEqual(theme(at(3, 0), sun, true), { dark: true, nextChange: null });
    assert.deepEqual(theme(at(3, 0), sun, false), { dark: false, nextChange: null });
  }
  assert.deepEqual(theme(at(3, 0), undefined), { dark: false, nextChange: null });
  // Stale above_horizon (the phone slept from the afternoon to 11 PM): dark from sunset plus 90
  // minutes, until the sunrise it last reported. Once that sunrise has passed too (it slept
  // through the night), light with no timer until sun.sun catches up.
  assert.deepEqual(theme(at(23, 0), up), { dark: true, nextChange: sunrise });
  assert.deepEqual(theme(at(7, 0, 9), up), { dark: false, nextChange: null });
  assert.deepEqual(theme(new Date(sunrise.getTime() - 1), up), { dark: true, nextChange: sunrise });
  assert.deepEqual(theme(sunrise, up), { dark: false, nextChange: null });
  assert.deepEqual(theme(new Date(sunrise.getTime() + 1), up), { dark: false, nextChange: null });
  // Stale above_horizon with no sunrise reported: dark from the mark, no timer.
  assert.deepEqual(
    theme(at(7, 0, 9), { state: "above_horizon", attributes: { next_setting: sunset.toISOString() } }),
    { dark: true, nextChange: null },
  );
  // Exact boundaries: at sunset plus 90 minutes it is dark (both directions of staleness).
  assert.deepEqual(theme(at(19, 29), up), { dark: false, nextChange: at(19, 30) });
  assert.deepEqual(theme(at(19, 30), up), { dark: true, nextChange: sunrise });
  const downExact = {
    state: "below_horizon",
    attributes: { next_setting: at(18, 0, 9).toISOString(), next_rising: sunrise.toISOString() },
  };
  assert.deepEqual(theme(at(19, 30), downExact), { dark: true, nextChange: sunrise });
  assert.deepEqual(theme(at(19, 29), downExact), { dark: false, nextChange: at(19, 30) });
  // Stale below_horizon (slept through the night): light once its sunrise has passed.
  assert.deepEqual(theme(at(9, 0, 9), night), { dark: false, nextChange: null });
  assert.deepEqual(theme(sunrise, night), { dark: false, nextChange: null });
  // A numeric now (milliseconds) works like a Date.
  assert.deepEqual(theme(at(12, 0).getTime(), up), { dark: false, nextChange: at(19, 30) });
  assert.deepEqual(theme(at(23, 0).getTime(), up), { dark: true, nextChange: sunrise });
  // Home Assistant's "+00:00" timestamps.
  const ha = (d) => d.toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const upHa = { state: "above_horizon", attributes: { next_setting: ha(sunset), next_rising: ha(sunrise) } };
  assert.deepEqual(theme(at(12, 0), upHa), { dark: false, nextChange: at(19, 30) });
  assert.deepEqual(theme(at(23, 0), upHa), { dark: true, nextChange: sunrise });
  assert.deepEqual(
    theme(at(3, 0, 9), {
      state: "below_horizon",
      attributes: { next_setting: ha(at(18, 0, 9)), next_rising: ha(sunrise) },
    }),
    { dark: true, nextChange: sunrise },
  );
}

// Toast names, room Undo, optimistic patches, proposal toasts.
{
  assert.equal(L.shortName("Drink water"), "Drink water");
  assert.equal(L.shortName("Renew the library card at the main branch"), "Renew the library card at t…");
  assert.equal(L.shortName("Renew the library card at the main branch").length, 28);
  assert.equal(L.shortName("  a   b "), "a b");

  // A no_undo device and anything named like a motor never come back on with Undo.
  const room = [
    { entity: "light.lamp", name: "Lamp" },
    { entity: "switch.humidifier_pump", name: "Humidifier pump", no_undo: true },
    { entity: "switch.heater", name: "Heater" },
  ];
  assert.deepEqual(L.undoTargets(["light.lamp", "switch.humidifier_pump", "switch.heater"], room), {
    undo: ["light.lamp", "switch.heater"],
    held: ["Humidifier pump"],
  });
  assert.deepEqual(L.undoTargets(["switch.desk_motor"], []), { undo: [], held: ["switch.desk_motor"] });
  assert.deepEqual(L.undoTargets(["light.lamp"], room), { undo: ["light.lamp"], held: [] });

  const data = {
    today: [{ habit: { id: "h1" }, occurrence: { id: "o1", status: "pending" } }],
    tasks: { groups: { overdue: [{ id: 1 }], today: [{ id: 2 }] }, focus: [{ task_id: 2, done: false }] },
    routines: [
      {
        routine_id: "r1",
        status: "pending",
        total_steps: 2,
        completed_steps: 0,
        steps: [
          { step_id: "s1", done: false },
          { step_id: "s2", done: false },
        ],
      },
    ],
  };
  assert.equal(L.patchHabitStatus(data, "o1", "completed"), true);
  assert.equal(data.today[0].occurrence.status, "completed");
  assert.equal(L.patchHabitStatus(data, "nope", "completed"), false);
  assert.equal(L.patchTaskDone(data, 2), true);
  assert.deepEqual(data.tasks.groups, { overdue: [{ id: 1 }], today: [] });
  assert.equal(data.tasks.focus[0].done, true);
  assert.equal(L.patchTaskDone(data, 99), false);
  assert.equal(L.patchRoutineStep(data, "r1", "s1", true), true);
  assert.equal(data.routines[0].completed_steps, 1);
  assert.equal(data.routines[0].status, "in_progress");
  assert.equal(data.routines[0].steps[0].completion, "full");
  assert.equal(L.patchRoutineStep(data, "r1", "s1", true), false, "already done: nothing changes");
  assert.equal(L.patchRoutineStep(data, "r1", "s2", true, "minimum"), true);
  assert.equal(data.routines[0].status, "completed");
  assert.equal(L.patchRoutineStep(data, "r1", "s2", false), true);
  assert.equal(data.routines[0].status, "in_progress");
  assert.equal(data.routines[0].completed_steps, 1);
  // Marking a skipped step done replaces the skip.
  data.routines[0].steps[1].skipped = true;
  assert.equal(L.patchRoutineStep(data, "r1", "s2", true), true);
  assert.equal(data.routines[0].steps[1].skipped, false);
  assert.equal(data.routines[0].steps[1].done, true);

  // Opening the player starts a pending routine on screen at once, and only a pending one.
  const startData = { routines: [{ routine_id: "r9", status: "pending", steps: [] }] };
  assert.equal(L.patchRoutineStart(startData, "r9"), true);
  assert.equal(startData.routines[0].status, "in_progress");
  assert.ok(startData.routines[0].started_at);
  assert.equal(L.patchRoutineStart(startData, "r9"), false, "already running");
  assert.equal(L.patchRoutineStart(startData, "nope"), false);

  // Queued step taps stay drawn until Sol's data agrees.
  const pendRoutine = {
    routine_id: "r1",
    status: "pending",
    total_steps: 3,
    completed_steps: 0,
    steps: [
      { step_id: "a", done: false },
      { step_id: "b", done: false },
      { step_id: "c", done: false },
    ],
  };
  const pend = new Map([
    ["a", { routineId: "r1", day: "2026-11-30", done: true, completion: null, acceptedAt: 1000 }],
    ["b", { routineId: "r1", day: "2026-11-30", done: true, completion: "minimum", acceptedAt: 0 }],
    ["c", { routineId: "r1", day: "2026-11-29", done: true, completion: null, acceptedAt: 0 }],
  ]);
  const shown = L.routinePendingView(pendRoutine, pend, { day: "2026-11-30", sentAt: 900, now: 1500 });
  assert.notEqual(shown, pendRoutine, "a copy");
  assert.deepEqual(
    shown.steps.map((s) => [s.done, s.completion]),
    [
      [true, "full"],
      [true, "minimum"],
      [false, undefined],
    ],
    "another day's tap does not apply",
  );
  assert.equal(shown.completed_steps, 2);
  assert.equal(shown.status, "in_progress");
  assert.equal(pendRoutine.steps[0].done, false, "Sol's copy is untouched");
  // Accepted and a dashboard that left after it has landed: Sol's copy decides again.
  assert.equal(
    L.routinePendingView(pendRoutine, new Map([["a", pend.get("a")]]), {
      day: "2026-11-30",
      sentAt: 1200,
      now: 1500,
    }),
    pendRoutine,
  );
  // Accepted with no newer dashboard (its refresh failed) stays, however long ago.
  assert.equal(L.routinePendingLive(pend.get("a"), 0, 7000), true);
  assert.equal(L.routinePendingLive(pend.get("a"), 0, 10 * 60_000), true);
  assert.equal(
    L.routinePendingLive(pend.get("a"), 999, 2000),
    true,
    "a dashboard that left before the acceptance",
  );
  assert.equal(
    L.routinePendingLive(pend.get("a"), 1000, 2000),
    false,
    "one that left at the acceptance or after",
  );
  // ...until its habit day is no longer on screen (the 4 AM rollover, a past day left).
  assert.equal(L.routinePendingLive(pend.get("a"), 0, 2000, ["2026-11-30"]), true);
  assert.equal(L.routinePendingLive(pend.get("a"), 0, 2000, ["2026-12-01"]), false);
  assert.equal(
    L.routinePendingLive(pend.get("b"), 0, 2000, ["2026-12-01"]),
    true,
    "a write still out is never dropped",
  );
  assert.equal(L.routinePendingLive(pend.get("b"), 99999, 99999), true, "not accepted yet");
  assert.equal(L.routinePendingLive(null, 0), false);
  assert.equal(L.routinePendingView(pendRoutine, new Map(), { day: "2026-11-30" }), pendRoutine);

  // One write at a time per routine, in call order, and a failure or throw doesn't stop the rest.
  {
    const run = L.serialQueue();
    const log = [];
    const job = (name, ms, result) => () =>
      new Promise((res, rej) => {
        log.push(`start ${name}`);
        setTimeout(() => {
          log.push(`end ${name}`);
          if (result === "throw") rej(new Error("boom"));
          else res(result);
        }, ms);
      });
    const origError = console.error;
    console.error = () => {};
    const results = await Promise.all([
      run("r1", job("a", 30, true)),
      run("r1", job("b", 5, false)),
      run("r1", job("c", 1, "throw")),
      run("r1", job("d", 1, true)),
      run("r2", job("x", 1, true)),
    ]);
    console.error = origError;
    assert.deepEqual(results, [true, false, false, true, true]);
    assert.deepEqual(
      log.filter((l) => !/x/.test(l)),
      ["start a", "end a", "start b", "end b", "start c", "end c", "start d", "end d"],
    );
    assert.ok(log.indexOf("start x") < log.indexOf("end a"), "another routine's queue runs alongside");
  }

  assert.equal(
    L.proposalToast({ kind: "task", title: "email the professor" }, "apply"),
    "Task added: email the professor",
  );
  assert.equal(
    L.proposalToast({ kind: "habit_completion", habit_name: "Morning walk" }, "apply"),
    "Checked off Morning walk",
  );
  assert.equal(L.proposalToast({ kind: "meal_item", spoken: "oatmeal" }, "apply"), "Logged oatmeal");
  assert.equal(
    L.proposalToast({ kind: "task", title: "call the plumber" }, "dismiss"),
    "Dismissed: call the plumber",
  );
  assert.equal(L.proposalToast({ kind: "task", title: "x" }, "undo"), "Put back");
  assert.equal(L.proposalToast(undefined, "apply"), "Done");
}

// Tab scroll memory.
{
  const now = 1_000_000;
  assert.equal(L.scrollRestore(null), null);
  assert.equal(L.scrollRestore({ top: 0, pad: 67, at: now }), null);
  assert.equal(L.scrollRestore({ top: 600, pad: 67, at: now }, { pad: 67, now }), 600);
  // The night sky strip arrived (34 px more padding) since it was saved: the same content stays.
  assert.equal(L.scrollRestore({ top: 600, pad: 67, at: now }, { pad: 101, now }), 634);
  assert.equal(L.scrollRestore({ top: 600, pad: 101, at: now }, { pad: 67, now }), 566);
  // A page that shrank clamps; an old entry (after a reload) is ignored.
  assert.equal(L.scrollRestore({ top: 600, pad: 67, at: now }, { pad: 67, now, max: 420.4 }), 420);
  assert.equal(L.scrollRestore({ top: 600, pad: 67, at: now - 700_000 }, { now, maxAge: 600_000 }), null);
  assert.equal(L.scrollRestore({ top: 600, pad: 67, at: now - 700_000 }, { now }), 600);
  assert.equal(L.scrollRestore({ top: "x" }), null);
  assert.equal(L.scrollKey("plan", "wake"), "plan:wake");
  assert.equal(L.scrollKey("plan", "dash"), "plan");
  assert.equal(L.scrollKey("plan", null), "plan");
  assert.equal(L.scrollKey("plan", "routines"), "plan:routines");
  assert.equal(L.scrollKey("plan", "today"), "plan:today");
  assert.equal(L.scrollKey("manage", "money"), "manage"); // one page
  assert.equal(L.scrollKey("manage", null), "manage");
  assert.equal(L.scrollKey("plan", "gym"), "plan:gym");
  assert.equal(L.scrollKey("home", "wake"), "home");
  // Progress pages have their own places too; its dashboard is "progress".
  assert.equal(L.scrollKey("progress", "grades"), "progress:grades");
  assert.equal(L.scrollKey("progress", "review"), "progress:food");
  assert.equal(L.scrollKey("progress", "dash"), "progress");
  assert.equal(L.scrollKey("progress", null), "progress");
  assert.equal(L.scrollKey("today", "grades"), "today");
}

// Progress pages and the shell's helpers.
assert.equal(L.progressView("grades"), "grades");
assert.equal(L.progressView("food"), "food");
assert.equal(L.progressView("review"), "food");
assert.equal(L.progressView("week"), null, "Week was merged into Week in review");
assert.ok(L.isWeekLink("week") && L.isWeekLink("progress:week") && !L.isWeekLink("grades"));
assert.equal(L.progressView("gym"), "gym");
assert.equal(L.progressView("progress"), "dash");
assert.equal(L.progressView("dash"), "dash");
assert.equal(L.progressView("routines"), null);
assert.equal(L.progressView(undefined), null);
assert.equal(L.subView("plan", "today"), "today");
assert.equal(L.subView("progress", "gym"), "gym");
assert.equal(L.subView("home", "gym"), null);
assert.equal(L.progressPageDir("dash", "grades"), 1);
assert.equal(L.progressPageDir("gym", "food"), -1);
assert.equal(L.progressPageDir("gym", "dash"), -1);
assert.equal(L.progressPageDir("food", "review"), 0);
assert.equal(L.progressView("nowhere"), null);
// _setTab's second argument: a page name, { sub }, or nothing.
assert.deepEqual(L.tabArgs("tasks"), { view: "tasks", opts: {} });
assert.deepEqual(L.tabArgs({ sub: "gym" }), { view: "gym", opts: { sub: "gym" } });
assert.deepEqual(L.tabArgs(null), { view: null, opts: {} });
assert.deepEqual(L.tabArgs(undefined), { view: null, opts: {} });
assert.equal(L.tabArgs({}).view, null);
// The day is all done (the celebration): every habit and every routine step; never with no habits.
assert.equal(L.dayAllDone({ done: 3, total: 3 }, { done: 5, total: 5 }), true);
assert.equal(L.dayAllDone({ done: 3, total: 3 }, { done: 0, total: 0 }), true);
assert.equal(L.dayAllDone({ done: 3, total: 3 }, { done: 4, total: 5 }), false);
assert.equal(L.dayAllDone({ done: 2, total: 3 }, { done: 5, total: 5 }), false);
assert.equal(L.dayAllDone({ done: 0, total: 0 }, { done: 5, total: 5 }), false);
assert.equal(L.dayAllDone(null, null), false);

// The Today card's task once it left Up next: done only when the list says so.
{
  const tk = {
    groups: { today: [{ id: 1 }], upcoming: [{ id: 2 }] },
    focus: [
      { task_id: 3, done: true },
      { task_id: 4, done: false },
    ],
  };
  assert.equal(L.cardTaskState(tk, 9), "done"); // gone from every list: Vikunja drops a finished task
  assert.equal(L.cardTaskState(tk, 2), "open"); // moved to tomorrow
  assert.equal(L.cardTaskState(tk, 1), "open");
  assert.equal(L.cardTaskState(tk, 3), "done");
  assert.equal(L.cardTaskState(tk, 4), "open");
  assert.equal(L.cardTaskState({ ...tk, error: "timeout" }, 9), "unknown");
  assert.equal(L.cardTaskState(null, 9), "unknown");
}

// Automatic retries of a failed first load: 5 s, 15 s, 30 s, then none.
assert.deepEqual(
  [0, 1, 2, 3, 9].map((n) => L.noDataRetryDelay(n)),
  [5000, 15000, 30000, null, null],
);
// Readable entity names.
assert.equal(L.entityName("light.bathroom_light_1"), "Bathroom light 1");
assert.equal(L.entityName("sensor.invented_device_3", ""), "Invented device 3");
assert.equal(L.entityName("switch.x", "  Desk lamp "), "Desk lamp");
assert.equal(L.entityName("weird"), "Weird");
assert.equal(L.entityName(""), "");

// A Home tile's Retry never reverses a change and never repeats a no_undo or confirm entity.
assert.equal(
  L.entityRetryAllowed({ entity: "switch.humidifier_pump", no_undo: true }, "switch.humidifier_pump"),
  false,
);
assert.equal(L.entityRetryAllowed({ entity: "switch.desk_motor" }, "switch.desk_motor"), false);
assert.equal(L.entityRetryAllowed({ entity: "switch.fan", confirm: true }, "switch.fan"), false);
assert.equal(L.entityRetryAllowed({ entity: "light.lamp" }, "light.lamp"), true);
assert.equal(L.entityRetry(["light", "toggle"], "on", "on"), "send");
assert.equal(L.entityRetry(["light", "toggle"], "on", "off"), "changed");
assert.equal(L.entityRetry(["cover", "close_cover"], "open", "closed"), "changed");
assert.equal(L.entityRetry(["script", "turn_on"], "off", "on"), "send");
assert.equal(L.stateWord("off"), "off");
assert.equal(L.stateWord("closed"), "closed");

// Stale answers are judged by a patch sequence number, not the clock.
assert.equal(L.answerIsStale(3, 3), false);
assert.equal(L.answerIsStale(3, 4), true);
assert.equal(L.answerIsStale(undefined, 0), false);

// A toast with a sheet open keeps its top place when it fits above the sheet, otherwise it
// starts under the sheet's title and close button, never above its usual place.
assert.equal(L.toastTopInSheet({ defTop: 12, toastH: 60, sheetTop: 400, headBottom: 480 }), null);
assert.equal(L.toastTopInSheet({ defTop: 12, toastH: 110, sheetTop: 64, headBottom: 143 }), 151);
assert.equal(L.toastTopInSheet({ defTop: 12, toastH: 110, sheetTop: 64, headBottom: -40 }), 12);
assert.equal(L.toastTopInSheet({ defTop: 12, toastH: 110, sheetTop: 64 }), 72);
assert.equal(L.toastTopInSheet({ defTop: NaN, toastH: 110, sheetTop: 64 }), null);

// Task reopen puts a finished task back where it was and reopens its Focus entry.
{
  const d = {
    tasks: { groups: { today: [{ id: 1 }, { id: 2 }, { id: 3 }] }, focus: [{ task_id: 2, done: false }] },
  };
  const snap = L.taskSnapshot(d, 2);
  assert.deepEqual(snap, { group: "today", index: 1, task: { id: 2 } });
  L.patchTaskDone(d, 2);
  assert.equal(L.patchTaskReopen(d, 2, snap), true);
  assert.deepEqual(
    d.tasks.groups.today.map((x) => x.id),
    [1, 2, 3],
  );
  assert.equal(d.tasks.focus[0].done, false);
  // Already back (the refresh landed first): nothing doubles.
  assert.equal(L.patchTaskReopen(d, 2, snap), false);
  assert.equal(d.tasks.groups.today.length, 3);
  assert.equal(L.taskSnapshot(d, 99), null);
}

// V-3: Later rotates through the steps put off once only those remain.
{
  const later = [];
  const tap = (undone) => {
    const cur = L.playerPick(undone, later);
    const i = later.indexOf(cur);
    if (i >= 0) later.splice(i, 1);
    later.push(cur);
    return L.playerPick(undone, later);
  };
  assert.equal(L.playerPick(["a", "b"], later), "a");
  assert.equal(tap(["a", "b"]), "b");
  assert.equal(tap(["a", "b"]), "a", "both put off: the oldest comes back");
  assert.equal(tap(["a", "b"]), "b", "and Later keeps rotating");
  assert.equal(tap(["a", "b"]), "a");
  // Three steps, the middle one done meanwhile.
  later.length = 0;
  assert.equal(tap(["a", "b", "c"]), "b");
  assert.equal(L.playerPick(["a", "c"], later), "c", "b done: the next step not put off");
  assert.equal(tap(["a", "c"]), "a");
  assert.equal(tap(["a", "c"]), "c");
  assert.equal(L.playerPick(["a"], ["a"]), "a");
  assert.equal(L.playerPick([], ["a"]), null);
  assert.equal(L.playerPick(["x", "y"], ["gone"]), "x");
}

// Gym: volume, estimated one-rep max, change, the last seven days, spoken lines.
{
  assert.equal(
    L.gymVolume([
      { w: 185, r: 6 },
      { w: 185, r: 5 },
      { w: 0, r: 10 },
    ]),
    2035,
  );
  assert.equal(L.gymVolume(), 0);
  assert.equal(L.gymE1rm(185, 6), 222);
  assert.equal(L.gymE1rm(335, 1), 335);
  assert.equal(L.gymE1rm(0, 5), 0);
  const days = L.gymDays(
    [
      { date: "2026-11-16", volume: 100 },
      { date: "2026-11-16", volume: 50 },
      { date: "2026-11-09", volume: 999 },
    ],
    "2026-11-17",
  );
  assert.equal(days.length, 7);
  assert.equal(days[0].iso, "2026-11-11");
  assert.deepEqual(days[5], { iso: "2026-11-16", volume: 150, sessions: 2, today: false });
  assert.equal(days[6].today, true);
  const names = { bench: "Bench press", squat: "Back squat", deadlift: "Deadlift" };
  assert.deepEqual(L.gymParse("bench 185 for 5, 3 sets", names), {
    name: "Bench press",
    w: 185,
    r: 5,
    sets: 3,
  });
  assert.deepEqual(L.gymParse("Squat 225 x 5 x 3", names), { name: "Back squat", w: 225, r: 5, sets: 3 });
  assert.deepEqual(L.gymParse("deadlift 315 for 3", names), { name: "Deadlift", w: 315, r: 3, sets: 1 });
  assert.deepEqual(L.gymParse("incline press 60 lbs for 10 reps 3 sets", names), {
    name: "Incline Press",
    w: 60,
    r: 10,
    sets: 3,
  });
  assert.equal(L.gymParse("went for a run", names), null);
}

// Gym on real data: names, focus, load, heat, ranking, slots, matching, day order,
// optimistic ops, ranges, the week, records of a workout.
{
  assert.equal(L.gymName("front_delts"), "Front delts");
  assert.deepEqual(L.gymAreaMuscles("shoulders"), ["front_delts", "side_delts", "rear_delts"]);
  assert.deepEqual(L.gymAreaMuscles("back", { back: ["lats"] }), ["lats"]);
  assert.equal(
    L.gymFocusLine([
      { area: "chest", exercises: 2 },
      { area: "shoulders", exercises: 2 },
      { area: "triceps", exercises: 0 },
    ]),
    "Chest 2 · Shoulders 2",
  );
  assert.deepEqual(L.gymFocusLoad([{ area: "core", exercises: 1 }]), { abs: 1, obliques: 1 });
  const bench = { id: "b", name: "Bench press", primary: ["chest"], secondary: ["triceps", "front_delts"] };
  const fly = { id: "f", name: "Cable fly", primary: ["chest"], secondary: [] };
  const ohp = {
    id: "o",
    name: "Overhead press",
    primary: ["front_delts", "side_delts"],
    secondary: ["triceps"],
  };
  const set = (id, weight, reps) => ({ id, weight, reps });
  assert.deepEqual(
    L.gymLoad([
      { exercise: bench, sets: [set(1, 185, 5), set(2, 185, 5)] },
      { exercise: fly, sets: [] },
    ]),
    { chest: 2, triceps: 1, front_delts: 1 },
  );
  // Heat is relative to the most-loaded muscle; zeros (the backend sends all 18) get no level.
  assert.deepEqual(L.gymHeat({ chest: 10, triceps: 5, quads: 1, calves: 0 }), {
    chest: 5,
    triceps: 3,
    quads: 1,
  });
  assert.deepEqual(L.gymHeat({ chest: 0 }), {});
  assert.deepEqual(L.gymRanked({ triceps: 2, chest: 6, front_delts: 2, abs: 0 }, 2), [
    { muscle: "chest", value: 6 },
    { muscle: "front_delts", value: 2 },
  ]);
  // Slots: the tapped slot wins, then the first area whose muscles match; the rest are extra.
  const focus = [
    { area: "chest", exercises: 2 },
    { area: "shoulders", exercises: 1 },
  ];
  const sl = L.gymSlots(focus, [
    { exercise: ohp, sets: [] },
    { exercise: bench, sets: [] },
    { exercise: fly, sets: [] },
    { exercise: { id: "c", primary: ["biceps"] }, sets: [] },
  ]);
  assert.deepEqual(
    sl.slots.map((s) => [s.area, s.index, s.of, s.entry?.exercise.id ?? null]),
    [
      ["chest", 1, 2, "b"],
      ["chest", 2, 2, "f"],
      ["shoulders", 1, 1, "o"],
    ],
  );
  assert.deepEqual(
    sl.extra.map((e) => e.exercise.id),
    ["c"],
  );
  assert.equal(
    L.gymSlots(focus, [{ exercise: ohp, sets: [], area: "chest" }]).slots[0].entry.exercise.id,
    "o",
  );
  assert.equal(L.gymStep(185, 2.5), 187.5);
  assert.equal(L.gymStep(2.5, -5), 0);
  assert.equal(L.gymW(92.5), "92.5");
  // The quick line against a catalog: aliases, all words, the shorter name, bodyweight lines.
  const cat = [
    bench,
    { id: "ib", name: "Incline bench press", primary: ["chest"] },
    { id: "sq", name: "Back squat", primary: ["quads"] },
    { id: "pu", name: "Pull-up", primary: ["lats"] },
    { id: "hc", name: "Hammer curl", primary: ["biceps"] },
  ];
  assert.deepEqual(L.gymMatch("bench 185 for 5", cat), {
    exercise: bench,
    w: 185,
    r: 5,
    sets: 1,
    list: [{ w: 185, r: 5 }],
  });
  assert.equal(L.gymMatch("incline bench 135 x 8", cat).exercise.id, "ib");
  assert.deepEqual(L.gymMatch("squat 225 x 5 x 3", cat), {
    exercise: cat[2],
    w: 225,
    r: 5,
    sets: 3,
    list: [
      { w: 225, r: 5 },
      { w: 225, r: 5 },
      { w: 225, r: 5 },
    ],
  });
  assert.deepEqual(L.gymMatch("pull ups for 10", cat), {
    exercise: cat[3],
    w: 0,
    r: 10,
    sets: 1,
    list: [{ w: 0, r: 10 }],
  });
  assert.equal(L.gymMatch("hammer curls 35 for 12", cat).exercise.id, "hc");
  const dbs = [
    ...cat,
    { id: "idc", name: "Incline dumbbell curl", primary: ["biceps"] },
    { id: "idb", name: "Incline dumbbell press", primary: ["chest"] },
  ];
  assert.equal(L.gymMatch("incline db 60 x 10 x 2", dbs).exercise.id, "idc");
  assert.equal(L.gymMatch("incline db 60 x 10 x 2", dbs, ["idb"]).exercise.id, "idb");
  assert.equal(L.gymMatch("leg press 300 for 10", cat), null);
  assert.equal(L.gymMatch("went for a run", cat), null);
  // No lift named: the sets go to the lift open in the dock, and only when one is open.
  const hc = cat[4];
  assert.deepEqual(L.gymMatch("185x5", cat, [], { open: hc }), {
    exercise: hc,
    w: 185,
    r: 5,
    sets: 1,
    list: [{ w: 185, r: 5 }],
  });
  assert.deepEqual(L.gymMatch("185 x 5", cat, [], { open: hc }).list, [{ w: 185, r: 5 }]);
  assert.deepEqual(L.gymMatch("185 5", cat, [], { open: hc }).list, [{ w: 185, r: 5 }]);
  assert.deepEqual(L.gymMatch("185 for 5", cat, [], { open: hc }).list, [{ w: 185, r: 5 }]);
  assert.deepEqual(L.gymMatch("185x5 175x8", cat, [], { open: hc }).list, [
    { w: 185, r: 5 },
    { w: 175, r: 8 },
  ]);
  assert.deepEqual(L.gymMatch("135 x 5 x 3", cat, [], { open: hc }).list.length, 3);
  assert.deepEqual(L.gymMatch("bw 12", cat, [], { open: hc }).list, [{ w: 0, r: 12 }]);
  // The open lift takes only a line that is nothing but sets. A word sends it the named
  // way (an unknown or digits-first name is refused), and a bare number is refused.
  const one = (t, o = { open: hc, reps: 8 }) => L.gymMatch(t, cat, [], o);
  assert.deepEqual(one("185x5"), { exercise: hc, w: 185, r: 5, sets: 1, list: [{ w: 185, r: 5 }] });
  for (const t of ["185 x 5", "185 5", "185 for 5", "185 lb x 5", "185 lbs x 5 reps", "185 × 5"])
    assert.deepEqual([one(t).exercise.id, one(t).list], ["hc", [{ w: 185, r: 5 }]], t);
  for (const t of ["bw 12", "bw x 12", "bodyweight for 12"])
    assert.deepEqual([one(t).exercise.id, one(t).list], ["hc", [{ w: 0, r: 12 }]], t);
  assert.deepEqual(one("135 x 5 x 3").list, [
    { w: 135, r: 5 },
    { w: 135, r: 5 },
    { w: 135, r: 5 },
  ]);
  assert.deepEqual(one("135x5 3 sets").list, [
    { w: 135, r: 5 },
    { w: 135, r: 5 },
    { w: 135, r: 5 },
  ]);
  assert.deepEqual(
    [one("185x5 175x8").exercise.id, one("185 5 175 8").list],
    [
      "hc",
      [
        { w: 185, r: 5 },
        { w: 175, r: 8 },
      ],
    ],
  );
  // "5x5 squat", "3x10 curls": never the open lift (no weight and the name comes last: refused).
  for (const t of ["5x5 squat", "3x10 curls", "185x5 bench", "3 sets of 10 curls"])
    assert.equal(one(t), null, t);
  // "squat 5x5": the named lift, as before (read as 5 lb x 5, like on main).
  assert.equal(one("squat 5x5").exercise.id, "sq");
  assert.equal(one("hammer curls 35 x 10").exercise.id, "hc");
  assert.equal(one("bench 185x5").exercise.id, "b");
  // "2 x 185 x 5" is sets x weight x reps in some notations; 2 lb for 185 reps is never meant.
  assert.equal(one("2 x 185 x 5"), null);
  for (const t of ["10", "185", "bw", "185 x", "185x5 175x8 x 2"]) assert.equal(one(t), null, t);
  for (const t of ["185x5", "bw 12", "135 x 5 x 3", "10"]) assert.equal(one(t, { reps: 8 }), null, t);
  assert.equal(L.gymMatch("185x5", cat), null);
  assert.equal(L.gymMatch("185x5", cat, [], { open: null }), null);
  assert.equal(L.gymMatch("squat 225 x 5", cat, [], { open: hc }).exercise.id, "sq");
  assert.equal(L.gymMatch("185x500", cat, [], { open: hc }), null);
  // Day cards: next first, the rotation onward, then the days out of it.
  const days = [
    { id: "a", position: 1 },
    { id: "b", position: 2 },
    { id: "x", position: 3, in_rotation: false },
    { id: "c", position: 4 },
  ];
  assert.deepEqual(
    L.gymDayOrder(days, "b").map((d) => d.id),
    ["b", "c", "a", "x"],
  );
  assert.deepEqual(
    L.gymDayOrder(days, null).map((d) => d.id),
    ["a", "b", "c", "x"],
  );
  // Optimistic ops on a workout, totals worked out again; the server's copy is untouched.
  const wk = {
    id: "w",
    exercises: [{ exercise: bench, sets: [set("s1", 185, 5)] }],
    set_count: 1,
    volume: 925,
    muscle_load: {},
  };
  const added = L.gymApply(wk, [
    { op: "add", set: { id: "tmp-1", exercise_id: "f", weight: 30, reps: 12 }, exercise: fly },
    { op: "update", id: "s1", weight: 190, reps: 5 },
  ]);
  assert.equal(added.set_count, 2);
  assert.equal(added.volume, 190 * 5 + 30 * 12);
  assert.equal(added.exercises[1].sets[0].pending, true);
  assert.deepEqual(added.muscle_load, { chest: 2, triceps: 0.5, front_delts: 0.5 });
  assert.equal(wk.exercises[0].sets[0].weight, 185);
  assert.equal(L.gymApply(wk, [{ op: "delete", id: "s1" }]).exercises.length, 0);
  assert.equal(L.gymApply(wk, []), wk);
  // The set a gym_set_add created, only when Sol's answer proves it.
  {
    const ws = (...sets) => ({ id: "w", exercises: [{ exercise: bench, sets }] });
    const s = (id, weight, reps, extra = {}) => ({ id, exercise_id: "b", weight, reps, ...extra });
    const entry = { exercise_id: "b", weight: 185, reps: 5, reps_left: null, reps_right: null };
    const before = ws(s("s1", 185, 5));
    assert.equal(L.gymSetFor(before, ws(s("s1", 185, 5), s("s2", 185, 5)), entry), "s2");
    // Nothing new (a resend whose first try had landed): unknown, never the newest set.
    assert.equal(L.gymSetFor(before, before, entry), null);
    // Two new sets (someone else's meanwhile): unknown, even if both match.
    assert.equal(L.gymSetFor(before, ws(s("s1", 185, 5), s("s2", 185, 5), s("s3", 185, 5)), entry), null);
    // The one new set isn't this entry's lift, weight or reps: unknown.
    assert.equal(L.gymSetFor(before, ws(s("s1", 185, 5), s("s2", 185, 6)), entry), null);
    assert.equal(L.gymSetFor(before, ws(s("s1", 185, 5), s("s2", 190, 5)), entry), null);
    assert.equal(
      L.gymSetFor(
        before,
        {
          id: "w",
          exercises: [
            { exercise: bench, sets: [s("s1", 185, 5)] },
            { exercise: fly, sets: [{ id: "s2", exercise_id: "f", weight: 185, reps: 5 }] },
          ],
        },
        entry,
      ),
      null,
    );
    // The exercise id may come from the card when a set doesn't carry it.
    assert.equal(L.gymSetFor(before, ws(s("s1", 185, 5), { id: "s2", weight: 185, reps: 5 }), entry), "s2");
    // One side at a time: both sides must match; an ordinary set doesn't match a sided entry.
    const sided = { exercise_id: "b", weight: 50, reps: 9, reps_left: 9, reps_right: 10 };
    assert.equal(
      L.gymSetFor(before, ws(s("s1", 185, 5), s("s2", 50, 9, { reps_left: 9, reps_right: 10 })), sided),
      "s2",
    );
    assert.equal(
      L.gymSetFor(before, ws(s("s1", 185, 5), s("s2", 50, 9, { reps_left: 10, reps_right: 9 })), sided),
      null,
    );
    assert.equal(L.gymSetFor(before, ws(s("s1", 185, 5), s("s2", 50, 9)), sided), null);
    assert.equal(
      L.gymSetFor(before, ws(s("s1", 185, 5), s("s2", 185, 5, { reps_left: 5, reps_right: 6 })), entry),
      null,
    );
    // Another workout, or nothing to compare with: unknown.
    assert.equal(L.gymSetFor({ ...before, id: "v" }, ws(s("s1", 185, 5), s("s2", 185, 5)), entry), null);
    assert.equal(L.gymSetFor(null, ws(s("s2", 185, 5)), entry), null);
  }
  // The dock's lift after its card is removed.
  {
    const card = (id, ...pos) => ({
      exercise: { id },
      sets: pos.map((p, i) => ({ id: `${id}${i}`, position: p })),
    });
    const cards = [card("a", 1, 2), card("b", 3), card("c"), card("d", 5)];
    assert.equal(L.gymCurAfter(cards, "d", ["c", "b", "d"]), "b"); // newest queued, not the removed one
    assert.equal(L.gymCurAfter(cards, "d", [], "c"), "c"); // last logged on this phone
    assert.equal(L.gymCurAfter(cards, "d", [], "d"), "b"); // highest position left
    assert.equal(L.gymCurAfter(cards, "b", [], null), "d"); // d (5) over a (2), not the first card
    assert.equal(L.gymCurAfter(cards.slice(0, 3), "b", [], null), "a"); // a (2) over c (no sets)
    assert.equal(L.gymCurAfter([card("x"), card("y")], "x"), "y"); // no sets: the first card left
    assert.equal(L.gymCurAfter([card("x", 1)], "x"), null);
    assert.equal(L.gymCurAfter([{ exercise: { id: "t" }, sets: [{ id: "tmp-1" }] }, card("u")], "z"), "t"); // only queued sets: the first card
  }
  const week = L.gymWeek(
    [
      { habit_day: "2026-11-17", finished_at: "x", volume: 1000, minutes: 50, set_count: 10 },
      { habit_day: "2026-11-10", finished_at: "x", volume: 999, minutes: 60 },
      { habit_day: "2026-11-15", finished_at: null, volume: 5 },
    ],
    "2026-11-17",
  );
  assert.deepEqual(
    [week.sessions, week.volume, week.minutes, week.sets, week.days.length, week.days[6].volume],
    [1, 1000, 50, 10, 7, 1000],
  );
  assert.equal(
    L.gymRecordsIn(
      [
        { exercise: bench, date: "2026-11-17" },
        { exercise: bench, date: "2026-11-10" },
        { exercise: ohp, date: "2026-11-17" },
      ],
      { habit_day: "2026-11-17", exercises: [{ exercise: bench }] },
    ).length,
    1,
  );
}

// The old Progress → Gym screen's helpers are gone with it (Explorer replaced it).
for (const name of ["gymRange", "gymWeeksShown", "gymPinDefaults", "gymLiftView", "GYM_COMPOUND"])
  assert.equal(name in L, false, `${name} should be removed`);

// ---- Gym helpers: heat steps, sets split, weeks, quick-line forms, rest timer, plates, the
// set queue, network errors, stale workouts, picks after Reopen, months.
{
  const bench = {
    id: "b",
    name: "Barbell bench press",
    primary: ["chest"],
    secondary: ["triceps", "front_delts"],
    equipment: "barbell",
  };
  const fly = { id: "f", name: "Cable crossover", primary: ["chest"], secondary: ["front_delts"] };
  const set = (id, weight, reps) => ({ id, weight, reps });

  // Heat on fixed steps for one workout: one set is pale (level 1), not the darkest colour.
  assert.deepEqual(L.gymHeat({ chest: 1 }, "abs"), { chest: 1 });
  assert.deepEqual(
    L.gymHeat({ chest: 0.5, triceps: 3, quads: 5, lats: 8, abs: 12, calves: 30, glutes: 0 }, "abs"),
    { chest: 1, triceps: 2, quads: 3, lats: 4, abs: 5, calves: 5 },
  );
  assert.deepEqual(L.gymHeat({ chest: 2.5, triceps: 4.5, quads: 11.5 }, "abs"), {
    chest: 1,
    triceps: 2,
    quads: 4,
  });
  // Relative stays the default (reports over weeks).
  assert.deepEqual(L.gymHeat({ chest: 1 }), { chest: 5 });

  // Sets split by role, whole numbers; the words used everywhere.
  const split = L.gymLoadSplit([
    { exercise: bench, sets: [set(1, 185, 5), set(2, 185, 5), set(3, 175, 8)] },
    { exercise: fly, sets: [set(4, 30, 12)] },
    { exercise: { id: "x", primary: ["lats"] }, sets: [] },
  ]);
  assert.deepEqual(split, {
    chest: { main: 4, help: 0 },
    triceps: { main: 0, help: 3 },
    front_delts: { main: 0, help: 4 },
  });
  assert.equal(L.gymSetsText(split.chest), "4 sets");
  assert.equal(L.gymSetsText(split.triceps), "3 helping");
  assert.equal(L.gymSetsText({ main: 1, help: 2 }), "1 set +2 helping");
  assert.equal(L.gymSetsText(null), "not worked");

  // Monday weeks.
  assert.equal(L.gymWeekStart("2026-11-18"), "2026-11-16");
  assert.equal(L.gymWeekStart("2026-11-22"), "2026-11-16");
  assert.equal(L.gymWeekStart("2026-11-16"), "2026-11-16");

  // Quick-line forms. Every older form keeps working (above, and the alias test in
  // gym-contract.test.mjs against the real catalog).
  const cat = [
    bench,
    { id: "ohp", name: "Barbell overhead press", primary: ["front_delts"] },
    { id: "dip", name: "Chest dip", primary: ["chest", "triceps"] },
    { id: "pu", name: "Pull-up", primary: ["lats"] },
    { id: "sq", name: "Back squat", primary: ["quads"] },
  ];
  const m = (line, opts) => {
    const r = L.gymMatch(line, cat, [], opts);
    return r && [r.exercise.id, r.list.map((x) => `${x.w}x${x.r}`).join(" "), r.sets];
  };
  assert.deepEqual(m("ohp 95 5"), ["ohp", "95x5", 1]);
  assert.deepEqual(m("bench 185", { reps: 6 }), ["b", "185x6", 1]);
  assert.equal(m("bench 185"), null); // no steppers to take the reps from
  assert.deepEqual(m("bench 185x5 185x5 175x8"), ["b", "185x5 185x5 175x8", 3]);
  assert.deepEqual(m("bench 185 x 5 175 x 8"), ["b", "185x5 175x8", 2]);
  assert.deepEqual(m("bench 185×5 185×5"), ["b", "185x5 185x5", 2]);
  assert.deepEqual(m("dips bw 12"), ["dip", "0x12", 1]);
  assert.deepEqual(m("pull ups bodyweight for 8"), ["pu", "0x8", 1]);
  assert.deepEqual(m("dips bw x 10"), ["dip", "0x10", 1]);
  assert.deepEqual(m("squat 225 x 5 x 3"), ["sq", "225x5 225x5 225x5", 3]);
  assert.deepEqual(m("bench 185 for 5, 3 sets"), ["b", "185x5 185x5 185x5", 3]);
  assert.equal(m("bench 185x5 185x0"), null);
  assert.equal(m("bench 185x5 185x250"), null);
  // A named lift with compact sets, "W x R x N", is N sets, never "W x 1, 0 x N".
  {
    const c3 = [
      ...cat,
      { id: "tp", name: "Triceps pushdown", primary: ["triceps"] },
      { id: "idp", name: "Incline dumbbell press", primary: ["chest"] },
    ];
    const m3 = (line, opts) => {
      const r = L.gymMatch(line, c3, [], opts);
      return r && [r.exercise.id, r.list.map((x) => `${x.w}x${x.r}`).join(" "), r.sets];
    };
    assert.deepEqual(m3("tricep pushdown 50x12x3"), ["tp", "50x12 50x12 50x12", 3]);
    assert.deepEqual(m3("incline db press 60x10x3"), ["idp", "60x10 60x10 60x10", 3]);
    assert.deepEqual(m3("bench 60x10x3"), ["b", "60x10 60x10 60x10", 3]);
    assert.deepEqual(m3("bench 185x5 185x5 175x8"), ["b", "185x5 185x5 175x8", 3]);
    assert.deepEqual(m3("bench 185x5x3"), ["b", "185x5 185x5 185x5", 3]);
    // A trailing count after a set count is refused, not dropped; the named way has the
    // open way's limits (100 reps).
    for (const t of [
      "bench 185x5x3x2",
      "bench 185 x 5 x 3 x 2",
      "bench 185x5 175x8 x2",
      "bench 185 x 101",
      "bench 185 for 150",
      "bench 185 x 5 trailing",
    ])
      assert.equal(m3(t), null, t);
    assert.deepEqual(m3("bench 185 x 100"), ["b", "185x100", 1]);
    // One set that may be sets × reps or a slip is shown first (`ask`), but only on a line
    // with no lift name that goes to the open lift: a named line logs at once.
    const open = c3[0];
    const ask = (t, o = { open, reps: 8 }) => Boolean(L.gymMatch(t, c3, [], o)?.ask);
    for (const t of [
      "5x5",
      "3x10",
      "4x8",
      "3 x 10",
      "12 12",
      "45 45",
      "1 1",
      "100 x 100",
      "7.5 x 12",
      "0 x 10",
    ])
      assert.equal(ask(t), true, t);
    for (const t of [
      "185x5",
      "185 5",
      "11x12",
      "12.5 x 12",
      "bw 12",
      "bw x 10",
      "bodyweight for 10",
      "10 lb x 10",
      "10 lbs x 12",
      "5 pounds 5",
      "bench 185 for 5",
      "dips bw 12",
      "pull ups for 10",
      "squat 225x5",
    ])
      assert.equal(ask(t), false, t);
    const c4 = [
      ...c3,
      { id: "bc", name: "Barbell curl", primary: ["biceps"] },
      { id: "lr", name: "Dumbbell lateral raise", primary: ["side_delts"] },
    ];
    for (const t of [
      "bench 5x5",
      "squat 5x5",
      "bench 12 12",
      "bench 2.5x10",
      "dips 0 x 12",
      "squat 20x20",
      "lateral raise 10 x 15",
      "curls 8x12",
    ]) {
      for (const o of [{ open, reps: 8 }, {}]) {
        const r = L.gymMatch(t, c4, [], o);
        assert.ok(r && r.list.length === 1, t);
        assert.equal(r.ask, undefined, t);
      }
    }
    // Several sets are previewed anyway: no `ask` needed.
    assert.equal(ask("5 x 5 x 5"), false);
    assert.equal(L.gymMatch("5 x 5 x 5", c3, [], { open }).list.length, 5);
  }

  // Rest timer from a stored start time: elapsed, target, done.
  const t0 = Date.parse("2026-11-18T18:00:00Z");
  assert.deepEqual(L.gymRest(t0, 120, t0 + 84_000), {
    sec: 84,
    text: "1:24",
    target: 120,
    targetText: "2:00",
    left: 36,
    done: false,
    p: 0.7,
  });
  assert.equal(L.gymRest(t0, 120, t0 + 120_000).done, true);
  assert.equal(L.gymRest(t0, 90, t0 - 5000).sec, 0);
  // The "Rest done" haptic: on time or up to 5 s late, never later (back from the background).
  assert.equal(L.gymRestBuzz(t0, 120, t0 + 120_000), true);
  assert.equal(L.gymRestBuzz(t0, 120, t0 + 125_000), true);
  assert.equal(L.gymRestBuzz(t0, 120, t0 + 125_001), false);
  assert.equal(L.gymRestBuzz(t0, 90, t0 + 600_000), false);
  assert.equal(L.gymClock(725), "12:05");
  assert.equal(L.gymRestTarget(120, 30), 150);
  assert.equal(L.gymRestTarget(30, -30), 30);
  assert.equal(L.gymRestTarget(600, 30), 600);
  assert.equal(L.gymRestTarget(undefined, -30), 90);

  // Plates per side (45 lb bar by default; 45/35/25/10/5/2.5 plates).
  assert.deepEqual(L.gymPlates(185).plates, [45, 25]);
  assert.equal(L.gymPlatesText(185), "185 = 45 + 25 per side");
  assert.equal(L.gymPlatesText(45), "45 = just the bar");
  assert.equal(L.gymPlatesText(225), "225 = 45 + 45 per side");
  assert.equal(L.gymPlatesText(135, 35), "135 = 45 + 5 per side");
  assert.equal(L.gymPlatesText(100, 15), "100 = 35 + 5 + 2.5 per side");
  assert.equal(L.gymPlatesText(187), "187 = 45 + 25 per side, 2 lb short");
  assert.equal(L.gymPlatesText(30), "30 is less than the 45 lb bar");
  assert.equal(L.gymPlates(0), null);

  // The set queue: order kept, a key never twice, one workout's entries, cleaning on open.
  let q = [];
  q = L.gymQueueAdd(q, { key: "k1", workout: "w1", weight: 185, reps: 5 });
  q = L.gymQueueAdd(q, { key: "k2", workout: "w1", weight: 185, reps: 5 });
  q = L.gymQueueAdd(q, { key: "k3", workout: "w2", weight: 95, reps: 8 });
  q = L.gymQueueAdd(q, { key: "k1", workout: "w1", weight: 185, reps: 5, state: "waiting" });
  assert.deepEqual(
    q.map((e) => e.key),
    ["k1", "k2", "k3"],
  );
  assert.equal(q[0].state, "waiting");
  assert.deepEqual(
    L.gymQueueFor(q, "w1").map((e) => e.key),
    ["k1", "k2"],
  );
  assert.deepEqual(
    L.gymQueueDrop(q, "k2").map((e) => e.key),
    ["k1", "k3"],
  );
  const clean = L.gymQueueClean(q, "w1");
  assert.deepEqual([clean.keep.map((e) => e.key), clean.dropped.map((e) => e.key)], [["k1", "k2"], ["k3"]]);
  assert.deepEqual(L.gymQueueClean(q, null).keep, []);
  assert.deepEqual(L.gymQueueAdd(q, null).length, 3);

  // Which failures keep a set waiting (retried with its key) and which are a refusal: only KNOWN
  // refusals stop a set; the integration's 503 ("temporarily unavailable"), timeouts, Connection
  // lost and anything unknown are retried.
  const why = (code, message) => L.gymSendError({ code, message });
  assert.equal(why("sol_habits_api_error", "Habit service is temporarily unavailable"), "retry");
  assert.equal(why("sol_habits_api_error", "Habit service request failed"), "retry");
  assert.equal(L.gymSendError(new Error("Sol didn't answer. Check your connection.")), "retry");
  assert.equal(L.gymSendError(new Error("Connection lost")), "retry");
  assert.equal(why(3, "Connection lost"), "retry");
  assert.equal(why("home_assistant_error", "Something odd"), "retry");
  assert.equal(why("sol_habits_api_error", "Internal Server Error"), "retry");
  assert.equal(L.gymSendError(null), "retry");
  assert.equal(why("invalid_format", "expected float for dictionary value @ data['weight']"), "refused");
  assert.equal(why("gym_workout_active", "a0000000-0000-4000-8000-000000000001"), "refused");
  assert.equal(why("sol_habits_api_error", "workout not found"), "refused");
  assert.equal(why("sol_habits_api_error", "exercise not found"), "refused");
  assert.equal(why("sol_habits_api_error", "an exercise with that name already exists"), "refused");
  assert.equal(why("sol_habits_api_error", "weight: Input should be less than or equal to 2000"), "refused");
  assert.equal(why("sol_habits_api_error", "finish and reopen can't be sent together"), "refused");
  // Backoff: 5 s doubling to a minute.
  assert.deepEqual(
    [0, 1, 2, 3, 4, 9].map((n) => L.gymBackoff(n)),
    [5000, 10000, 20000, 40000, 60000, 60000],
  );
  // Two open copies' queues merged by key, oldest first; a key dropped here never comes back.
  const mine = [
    { key: "a", at: 1 },
    { key: "c", at: 3 },
  ];
  const theirs = [
    { key: "a", at: 1 },
    { key: "b", at: 2 },
    { key: "d", at: 4 },
  ];
  assert.deepEqual(
    L.gymQueueMerge(mine, theirs).map((e) => e.key),
    ["a", "b", "c", "d"],
  );
  assert.deepEqual(
    L.gymQueueMerge(mine, theirs, new Set(["b", "c"])).map((e) => e.key),
    ["a", "d"],
  );
  assert.deepEqual(L.gymQueueMerge([], [], null), []);
  // Saved and reloaded (localStorage): a one-side set keeps both sides, an ordinary set stays
  // ordinary, only a refusal is remembered, the rest comes back waiting.
  const toSave = [
    {
      key: "s1",
      workout: "w1",
      exercise_id: "e1",
      weight: 35,
      reps: 8,
      reps_left: 8,
      reps_right: 10,
      exercise: { id: "e1", name: "Dumbbell curl" },
      at: 1,
      state: "sending",
    },
    {
      key: "s2",
      workout: "w1",
      exercise_id: "e2",
      weight: 185,
      reps: 5,
      reps_left: null,
      reps_right: null,
      exercise: { id: "e2", name: "Bench" },
      at: 2,
      state: "failed",
    },
  ];
  const back = L.gymQueueRestore(JSON.parse(JSON.stringify(L.gymQueueStore(toSave))));
  assert.deepEqual(
    back.map((e) => [e.key, e.reps, e.reps_left, e.reps_right, e.state]),
    [
      ["s1", 8, 8, 10, "waiting"],
      ["s2", 5, null, null, "failed"],
    ],
  );
  assert.equal("reps_left" in L.gymQueueStore(toSave)[1], false);
  assert.deepEqual(L.gymQueueRestore(null), []);
  assert.deepEqual(L.gymQueueRestore([{ key: "x" }, null]), []);

  // A workout left behind: no set for 3 hours, or an earlier Sol day.
  const now = Date.parse("2026-11-18T22:00:00Z");
  const act = { id: "w", habit_day: "2026-11-18", started_at: "2026-11-18T17:00:00Z", finished_at: null };
  assert.deepEqual(L.gymStale(act, { now, today: "2026-11-18" }), { stale: true, reason: "idle" });
  assert.equal(L.gymStale(act, { now, today: "2026-11-18", lastSetAt: "2026-11-18T20:30:00Z" }).stale, false);
  assert.deepEqual(
    L.gymStale(
      { ...act, started_at: "2026-11-18T21:00:00Z", habit_day: "2026-11-17" },
      { now, today: "2026-11-18" },
    ),
    { stale: true, reason: "day" },
  );
  assert.equal(L.gymStale({ ...act, finished_at: "x" }, { now }).stale, false);
  // The server's last_set_at counts; a reopen is activity and never stale for the day.
  assert.equal(
    L.gymStale({ ...act, last_set_at: "2026-11-18T21:00:00Z" }, { now, today: "2026-11-18" }).stale,
    false,
  );
  assert.equal(
    L.gymStale({ ...act, habit_day: "2026-11-16" }, { now, today: "2026-11-18", reopenedAt: now - 60_000 })
      .stale,
    false,
  );
  assert.deepEqual(
    L.gymStale(
      { ...act, habit_day: "2026-11-16" },
      { now, today: "2026-11-18", reopenedAt: now - 4 * 3600_000 },
    ),
    { stale: true, reason: "idle" },
  );

  // Picks after Reopen: each exercise in the slot it fills, in the workout's order.
  const ohp = { id: "o", name: "Overhead press", primary: ["front_delts"], secondary: [] };
  const picks = L.gymPicksFrom(
    {
      exercises: [
        { exercise: ohp, sets: [set(1, 95, 8)] },
        { exercise: bench, sets: [set(2, 185, 5)] },
        { exercise: { id: "c", name: "Curl", primary: ["biceps"] }, sets: [set(3, 65, 10)] },
      ],
    },
    [
      { area: "chest", exercises: 2 },
      { area: "shoulders", exercises: 1 },
    ],
  );
  assert.deepEqual(
    picks.map((p) => [p.id, p.area]),
    [
      ["o", "shoulders"],
      ["b", "chest"],
      ["c", null],
    ],
  );

  // All workouts by month, newest first.
  const months = L.gymByMonth([
    { id: 1, habit_day: "2026-11-17" },
    { id: 2, habit_day: "2026-11-02" },
    { id: 3, habit_day: "2026-10-30" },
  ]);
  assert.deepEqual(
    months.map((g) => [g.key, g.label, g.items.length]),
    [
      ["2026-11", "November 2026", 2],
      ["2026-10", "October 2026", 1],
    ],
  );
  assert.equal(
    L.gymSetsLine([
      { weight: 180, reps: 6 },
      { weight: 0, reps: 12 },
      { weight: 92.5, reps: 8 },
    ]),
    "180×6, BW×12, 92.5×8",
  );
}
console.log("sol-app gym helpers: ok");

// ---- Deep work: words, the bar, times picked on a clock, patches, the deep link, grade
// items. Local dates are built with the Date constructor so the checks hold in any time zone.
{
  assert.equal(L.dwFmt(0), "0 min");
  assert.equal(L.dwFmt(25), "25 min");
  assert.equal(L.dwFmt(60), "1h");
  assert.equal(L.dwFmt(65), "1h 05m");
  assert.equal(L.dwFmt(150), "2h 30m");
  assert.equal(L.dwSpoken(61), "1 hour 1 minute");
  assert.equal(L.dwSpoken(0), "0 minutes");
  const t0 = Date.parse("2026-11-18T14:00:00Z");
  assert.equal(L.dwClock("2026-11-18T14:00:00Z", t0 + 249_000), "4:09");
  assert.equal(L.dwClock("2026-11-18T14:00:00Z", t0 + 3_733_000), "1:02:13");
  assert.equal(L.dwElapsed("2026-11-18T14:00:00Z", t0 + 100 * 60_000), 100);

  // The bar ends at the stretch; the target sits on it.
  assert.deepEqual(L.dwBar({ counted_minutes: 45, target_minutes: 90, stretch_minutes: 150 }), {
    p: 0.3,
    target: 0.6,
    reached: "",
  });
  assert.equal(L.dwBar({ counted_minutes: 100, target_minutes: 90, stretch_minutes: 150 }).reached, "target");
  assert.deepEqual(L.dwBar({ counted_minutes: 200, target_minutes: 90, stretch_minutes: 150 }), {
    p: 1,
    target: 0.6,
    reached: "stretch",
  });

  // Points: whole, except a score held just under a letter's line.
  assert.equal(L.gradePoints(81.4), "81");
  assert.equal(L.gradePoints(89.9), "89.9");
  assert.equal(L.gradePoints(79.5), "79.5");
  assert.equal(L.gradePoints(90), "90");
  assert.equal(L.gradePoints(null), "");

  // ISO with the phone's offset, and clock times on a 4 AM habit day.
  const nine = new Date(2026, 10, 18, 9, 10);
  assert.match(L.dwIso(nine), /^2026-11-18T09:10:00[+-]\d\d:\d\d$/);
  assert.equal(Date.parse(L.dwIso(nine)), nine.getTime());
  const late = L.dwOnDay("2026-11-18", "01:30");
  assert.deepEqual(
    [late.getFullYear(), late.getMonth(), late.getDate(), late.getHours(), late.getMinutes()],
    [2026, 10, 19, 1, 30],
  );
  assert.equal(L.dwOnDay("2026-11-18", "09:10").getTime(), nine.getTime());
  assert.equal(L.dwOnDay("2026-11-18", ""), null);
  // An end picked on a clock is the first such time after the start (over midnight too).
  assert.equal(
    L.dwAfter(new Date(2026, 10, 18, 23, 0), "01:00").getTime(),
    new Date(2026, 10, 19, 1, 0).getTime(),
  );
  assert.equal(L.dwAfter(nine, "10:50").getTime(), new Date(2026, 10, 18, 10, 50).getTime());
  assert.equal(L.dwHhmm(new Date(2026, 10, 18, 7, 5)), "07:05");

  // A logged window: checked like the Habit API (not in the future, at most 12 hours).
  const now = new Date(2026, 10, 18, 15, 0);
  const ok = L.dwWindow({ day: "2026-11-18", start: "09:10", end: "10:50", now });
  assert.equal(ok.minutes, 100);
  assert.equal(Date.parse(ok.started_at), nine.getTime());
  assert.equal(Date.parse(ok.ended_at), new Date(2026, 10, 18, 10, 50).getTime());
  assert.match(L.dwWindow({ day: "2026-11-18", start: "14:00", end: "16:00", now }).error, /still to come/);
  assert.match(L.dwWindow({ day: "2026-11-17", start: "15:00", end: "14:00", now }).error, /12 hours/);
  assert.match(L.dwWindow({ day: "2026-11-18", start: "", end: "10:00", now }).error, /started/);
  // Setting the real end of a session Sol stopped at 4 AM: the end follows its start.
  const night = L.dwWindow({ start: new Date(2026, 10, 17, 22, 0), end: "00:30", now });
  assert.equal(night.minutes, 150);

  // Time ranges share one AM/PM when they can.
  const range = L.dwRange({
    started_at: nine.toISOString(),
    ended_at: new Date(2026, 10, 18, 10, 50).toISOString(),
  });
  assert.equal(range, "9:10 – 10:50 AM");
  assert.equal(
    L.dwRange({
      started_at: new Date(2026, 10, 18, 11, 30).toISOString(),
      ended_at: new Date(2026, 10, 18, 13, 0).toISOString(),
    }),
    "11:30 AM – 1:00 PM",
  );
  assert.equal(L.dwRange({ started_at: nine.toISOString(), ended_at: null }), "9:10 AM – now");
  assert.equal(
    L.dwReflectLine({ reflected: true, focus_rating: 4, productivity_rating: 3, intention_met: "partly" }),
    "Focus 4/5 · Output 3/5 · Partly finished",
  );
  assert.equal(L.dwReflectLine({ reflected: false }), "");

  // The reminder's link: noticed, and taken off the address (other parameters kept).
  assert.deepEqual(L.dwLink("?reflect=deep-work"), { reflect: true, search: "" });
  assert.deepEqual(L.dwLink("?edit=1&reflect=deep-work"), { reflect: true, search: "?edit=1" });
  assert.equal(L.dwLink("?reflect=other").reflect, false);
  assert.equal(L.dwLink("").reflect, false);
  // ?list=deep-work: the add-items sheet.
  assert.deepEqual(L.dwLink("?list=deep-work"), { reflect: true, search: "", list: true });
  assert.deepEqual(L.dwLink("?a=1&list=deep-work"), { reflect: true, search: "?a=1", list: true });
  assert.equal(L.dwLink("?list=other").reflect, false);

  // The Back Tap link, /sol?capture=voice: noticed, and taken off the address (others kept).
  assert.deepEqual(L.captureLink("?capture=voice"), { voice: true, search: "" });
  assert.deepEqual(L.captureLink("capture=voice"), { voice: true, search: "" });
  assert.deepEqual(L.captureLink("?edit=1&capture=voice&x=2"), { voice: true, search: "?edit=1&x=2" });
  assert.deepEqual(L.captureLink("?capture=voice&reflect=deep-work"), {
    voice: true,
    search: "?reflect=deep-work",
  });
  assert.deepEqual(L.captureLink(""), { voice: false, search: "" });
  assert.deepEqual(L.captureLink(undefined), { voice: false, search: "" });
  assert.deepEqual(L.captureLink("?edit=1"), { voice: false, search: "?edit=1" });
  assert.equal(L.captureLink("?capture=text").voice, false);
  assert.equal(L.captureLink("?capture=voicex").voice, false);
  assert.equal(L.captureLink("?xcapture=voice").voice, false);

  // Session answers patched into the day on screen.
  const s1 = {
    id: "a",
    local_date: "2026-11-18",
    started_at: "2026-11-18T14:00:00Z",
    ended_at: "2026-11-18T15:40:00Z",
    running: false,
    minutes: 100,
    reflected: false,
    needs_end_time: false,
  };
  const day = {
    day: "2026-11-18",
    minimum_session_minutes: 15,
    sessions: [s1],
    needs_reflection: [s1],
    active: null,
  };
  const reflected = L.dwPatchSession(day, { ...s1, reflected: true, focus_rating: 4 });
  assert.equal(reflected.sessions[0].focus_rating, 4);
  assert.deepEqual(reflected.needs_reflection, []);
  assert.equal(day.needs_reflection.length, 1, "the patch copies, never changes the day it was given");
  const logged = L.dwPatchSession(reflected, {
    id: "b",
    local_date: "2026-11-18",
    started_at: "2026-11-18T12:00:00Z",
    ended_at: "2026-11-18T12:30:00Z",
    running: false,
    minutes: 30,
    reflected: false,
  });
  assert.deepEqual(
    logged.sessions.map((x) => x.id),
    ["b", "a"],
  );
  assert.deepEqual(
    logged.needs_reflection.map((x) => x.id),
    ["b"],
  );
  const short = L.dwPatchSession(day, {
    id: "c",
    local_date: "2026-11-18",
    started_at: "2026-11-18T16:00:00Z",
    ended_at: "2026-11-18T16:05:00Z",
    running: false,
    minutes: 5,
    reflected: false,
  });
  assert.deepEqual(
    short.needs_reflection.map((x) => x.id),
    ["a"],
    "under 15 minutes owes no reflection",
  );
  const other = L.dwPatchSession(day, { ...s1, id: "y", local_date: "2026-11-17", reflected: true });
  assert.deepEqual(
    other.sessions.map((x) => x.id),
    ["a"],
    "another day's session stays off this day",
  );
  const dropped = L.dwDropSession(day, "a");
  assert.deepEqual([dropped.sessions.length, dropped.needs_reflection.length], [0, 0]);

  // Grade items: deep work's outcomes get their own icons; the rest follow the credit.
  assert.equal(L.gradeItemIcon({ outcome: "running", credit: null }).icon, "mdi:play-circle-outline");
  assert.equal(L.gradeItemIcon({ outcome: "not_stopped", credit: null }).color, "--sol-bad");
  assert.equal(L.gradeItemIcon({ outcome: "unreflected", credit: 0.5 }).icon, "mdi:comment-question-outline");
  assert.equal(L.gradeItemIcon({ outcome: "too_short", credit: null }).color, "--sol-muted");
  assert.equal(L.gradeItemIcon({ outcome: "reflected", credit: 0.85 }).icon, "mdi:circle-half-full");
  assert.equal(L.gradeItemIcon({ outcome: "none", credit: 0 }).icon, "mdi:close-circle");
  assert.equal(L.gradeItemIcon({ outcome: "completed", credit: 1 }).icon, "mdi:check-circle");
  assert.equal(L.gradeItemIcon({ outcome: "whatever_new", credit: null }).icon, "mdi:minus-circle-outline");

  // "Still working?": past 150 minutes, unless "Yes" was said for this session within the hour.
  const runAt = (min) => ({ id: "r1", started_at: new Date(t0 - min * 60_000).toISOString() });
  assert.equal(L.dwStillAsk(runAt(149), { now: t0 }), false);
  assert.equal(L.dwStillAsk(runAt(150), { now: t0 }), false);
  assert.equal(L.dwStillAsk(runAt(160), { now: t0 }), true);
  assert.equal(L.dwStillAsk(runAt(420), { now: t0 }), true);
  assert.equal(L.dwStillAsk(runAt(160), { now: t0, snooze: { id: "r1", until: t0 + 1000 } }), false);
  assert.equal(
    L.dwStillAsk(runAt(160), { now: t0, snooze: { id: "r1", until: t0 - 1 } }),
    true,
    "the hour is over",
  );
  assert.equal(
    L.dwStillAsk(runAt(160), { now: t0, snooze: { id: "other", until: t0 + 1000 } }),
    true,
    "another session's yes",
  );
  assert.equal(L.dwStillAsk({ ...runAt(300), id: "pending" }, { now: t0 }), false);
  assert.equal(L.dwStillAsk(null, { now: t0 }), false);

  // The evening one-line card's hours, and Plan's short "50 of 90 min".
  assert.equal(L.dwLateHour(new Date(2026, 10, 30, 19, 59)), false);
  assert.equal(L.dwLateHour(new Date(2026, 10, 30, 20, 0)), true);
  assert.equal(L.dwLateHour(new Date(2026, 10, 30, 23, 30)), true);
  assert.equal(L.dwLateHour(new Date(2026, 11, 1, 1, 30)), true);
  assert.equal(L.dwLateHour(new Date(2026, 11, 1, 3, 59)), true);
  assert.equal(L.dwLateHour(new Date(2026, 11, 1, 4, 0)), false);
  assert.equal(L.dwOfLine(50, 90), "50 of 90 min");
  assert.equal(L.dwOfLine(185.4, 90), "185 of 90 min");
  assert.equal(L.dwOfLine(null, 90), "0 of 90 min");

  // Recent intentions: newest sessions first, then the phone's list, distinct, at most four.
  const ses = [
    { started_at: "2026-11-17T14:00:00Z", intention: "Problem set 6" },
    { started_at: "2026-11-18T14:00:00Z", intention: "Essay outline" },
    { started_at: "2026-11-18T16:00:00Z", intention: null },
    { started_at: "2026-11-18T18:00:00Z", intention: " problem set 6 " },
  ];
  assert.deepEqual(L.dwRecentIntentions(ses, ["Reading", "essay outline", "Lab report", "Flashcards"]), [
    "problem set 6",
    "Essay outline",
    "Reading",
    "Lab report",
  ]);
  assert.deepEqual(L.dwRecentIntentions([], []), []);
  assert.deepEqual(L.dwRememberIntention(["A", "b", "C"], "B", 3), ["B", "A", "C"]);
  assert.deepEqual(L.dwRememberIntention(["A"], "  "), ["A"]);
  assert.deepEqual(L.dwRememberIntention(null, "X"), ["X"]);

  // Checklists: typed text split on commas into items, cleaned, capped at 10 and 120 chars.
  assert.deepEqual(L.dwSplitItems("problem set 6, email the professor,read ch 4"), [
    "problem set 6",
    "email the professor",
    "read ch 4",
  ]);
  assert.deepEqual(L.dwSplitItems("  one   two  ,, ,\n three "), ["one two", "three"]);
  assert.deepEqual(L.dwSplitItems(""), []);
  assert.deepEqual(L.dwSplitItems(null), []);
  assert.equal(L.dwSplitItems(Array.from({ length: 14 }, (_, i) => `t${i}`).join(",")).length, 10);
  assert.deepEqual(L.dwSplitItems("a, b, c", 2), ["a", "b"], "only the list's free places");
  assert.deepEqual(L.dwSplitItems("a, b", 0), []);
  assert.equal(L.dwSplitItems("x".repeat(130))[0].length, 120);
  assert.equal(L.dwItemClean(`${"y".repeat(119)}   z`), "y".repeat(119), "cut at 120, no trailing space");
  // Joined as the Habit API writes the intention: ", " between, cut at an item boundary to 300.
  assert.equal(L.dwJoinItems(["a", { text: " b  c " }, ""]), "a, b c");
  assert.equal(L.dwJoinItems([]), "");
  const long = Array.from({ length: 5 }, (_, i) => `${i}`.repeat(100));
  assert.equal(L.dwJoinItems(long), `${long[0]}, ${long[1]}`, "a third item would pass 300");
  assert.equal(L.dwJoinItems(["z".repeat(120)], 50), "z".repeat(50));
  // "First and N more" for labels; the intention when there are no items.
  const items3 = [
    { text: "Read ch 4", position: 2, done: false },
    { text: "Problem set 6", position: 0, done: true },
    { text: "Email the professor", position: 1, done: true },
  ];
  assert.deepEqual(
    L.dwItems({ items: items3 }).map((x) => x.text),
    ["Problem set 6", "Email the professor", "Read ch 4"],
    "by position",
  );
  assert.deepEqual(L.dwItems({ intention: "x" }), []);
  assert.equal(L.dwWhat({ items: items3, intention: "ignored" }), "Problem set 6 and 2 more");
  assert.equal(L.dwWhat({ items: [items3[0]] }), "Read ch 4");
  assert.equal(L.dwWhat({ items: [], intention: " Essay " }), "Essay");
  assert.equal(L.dwWhat({}), "");
  assert.equal(L.dwFirstMore(["a", "b"]), "a and 1 more");
  assert.equal(L.dwFirstMore([]), "");
  // The reflect line with a checklist, and what was left.
  assert.equal(
    L.dwReflectLine({
      reflected: true,
      focus_rating: 4,
      productivity_rating: 3,
      intention_met: "partly",
      items: items3,
    }),
    "Focus 4/5 · Output 3/5 · 2 of 3 done",
  );
  assert.equal(L.dwDoneCount(items3), 2);
  assert.equal(L.dwLeftCount(items3), 1);
  assert.equal(L.dwLeftCount([]), 0);
  assert.equal(L.dwMetFromChecks(3, 3), "yes");
  assert.equal(L.dwMetFromChecks(1, 3), "partly");
  assert.equal(L.dwMetFromChecks(0, 3), "no");
  assert.equal(L.dwMetFromChecks(0, 0), null);
  assert.equal(
    L.dwLeftLine([
      { text: "a", done: false, task_state: "created" },
      { text: "b", done: false, task_state: "created" },
      { text: "c", done: true },
    ]),
    "2 left, added to your Vikunja Inbox.",
  );
  assert.equal(
    L.dwLeftLine([
      { text: "a", done: false, task_state: "created" },
      { text: "b", done: false, task_state: "failed" },
    ]),
    "2 left, will be added to Vikunja when it's reachable.",
  );
  assert.equal(
    L.dwLeftLine([{ text: "a", done: false, task_state: "pending" }]),
    "1 left, will be added to Vikunja when it's reachable.",
  );
  assert.equal(L.dwLeftLine([{ text: "a", done: true }]), "");
  // Suggestions already in the list (by their task or the same words) are not offered again.
  const sug = [
    { text: "Email the professor", task_id: 7 },
    { text: "Lab report", task_id: 8 },
    { text: "read CH 4", task_id: 9 },
  ];
  assert.deepEqual(
    L.dwFreshSuggestions(sug, [{ text: "x", source_task_id: 7 }, { text: "Read ch 4" }]).map(
      (x) => x.task_id,
    ),
    [8],
  );
  assert.deepEqual(L.dwFreshSuggestions(null, []), []);

  // Log a past session: an hour ending on a 5-minute mark, never before the day's 4 AM.
  const at = (h, m) => new Date(2026, 10, 18, h, m);
  const lg = (now, runningFrom) => {
    const r = L.dwLogDefaults({ day: "2026-11-18", now, runningFrom });
    return [L.dwHhmm(r.start), L.dwHhmm(r.end)];
  };
  assert.deepEqual(lg(at(15, 7)), ["14:05", "15:05"]);
  assert.deepEqual(lg(at(4, 40)), ["04:00", "04:40"]);
  assert.deepEqual(lg(at(4, 2)), ["04:00", "04:02"], "no 4:00 to 4:00 window right after the rollover");
  assert.deepEqual(lg(at(15, 7), at(14, 32).getTime()), ["13:30", "14:30"]);
  assert.equal(
    L.dwWindow({ day: "2026-11-18", start: "04:00", end: "04:40", now: at(4, 41) }).minutes,
    40,
    "the defaults pass Sol's check",
  );
  // Late at night (01:30 belongs to the 18th) nothing is clamped.
  const n2 = L.dwLogDefaults({ day: "2026-11-18", now: new Date(2026, 10, 19, 1, 32) });
  assert.deepEqual([L.dwHhmm(n2.start), L.dwHhmm(n2.end)], ["00:30", "01:30"]);

  // One rounding for a session's length, the Habit API's (`minutes` is floored). A
  // session of 89.6 minutes is "1h 29m" in its reflection, on the card and in the bar, which
  // hasn't reached the 1h 30m target (Sol agrees: 89.6 < 90).
  assert.equal(L.dwFmt(89.6), "1h 29m");
  assert.equal(
    L.dwFmt(89.6),
    L.dwFmt(Math.floor(89.6)),
    "the card's counted time words a session as its floored minutes",
  );
  assert.equal(L.dwSpoken(89.9), "1 hour 29 minutes");
  assert.equal(L.dwFmt(89.99999999), "1h 30m", "float noise doesn't cost a minute");
  assert.equal(L.dwOfLine(89.6, 90), "89 of 90 min");
  assert.equal(L.dwBar({ counted_minutes: 89.6, target_minutes: 90, stretch_minutes: 150 }).reached, "");
  assert.equal(L.dwBar({ counted_minutes: 89.6, target_minutes: 90, stretch_minutes: 150 }).p, 89 / 150);
  assert.equal(L.dwBar({ counted_minutes: 90, target_minutes: 90, stretch_minutes: 150 }).reached, "target");
  assert.equal(L.dwWhole(-3), 0);
  assert.equal(L.dwAt(new Date(2026, 10, 18, 13, 0)), "1:00 PM");

  // Quick end times. A timer started 13:00:27 and forgotten until 15:10.
  const st = new Date(2026, 10, 18, 13, 0, 27);
  const now3 = new Date(2026, 10, 18, 15, 10, 40);
  const ch = L.dwEndChips({ start: st, now: now3, target: 90 });
  assert.deepEqual(
    ch.map((c) => [c.key, c.label, c.hhmm]),
    [
      ["target", "At target", "14:31"],
      ["60", "1 h ago", "14:10"],
      ["30", "30 min ago", "14:40"],
    ],
  );
  // "At target" really reaches it, as Set would send it (the first 14:31 after the start).
  const atT = L.dwWindow({ start: st, end: "14:31", now: now3 });
  assert.ok((Date.parse(atT.ended_at) - st.getTime()) / 60000 >= 90);
  // Never before the start, never after now (nor after the end Sol has), at most 12 hours.
  assert.deepEqual(
    L.dwEndChips({ start: new Date(2026, 10, 18, 14, 50), now: now3, target: 90 }).map((c) => c.key),
    [],
    "40 minutes in: nothing fits",
  );
  assert.deepEqual(
    L.dwEndChips({ start: new Date(2026, 10, 18, 14, 25), now: now3, target: 90 }).map((c) => c.key),
    ["30"],
  );
  assert.deepEqual(
    L.dwEndChips({ start: st, now: now3, target: 0 }).map((c) => c.key),
    ["60", "30"],
    "a rest day has no target chip",
  );
  for (const c of L.dwEndChips({ start: st, now: now3, target: 90 })) assert.ok(c.at > st && c.at <= now3);
  // The reflection's Change, opened at 18:00 for a session Sol ended at 15:10: bounded by that end.
  const laterChange = L.dwEndChips({
    start: st,
    now: new Date(2026, 10, 18, 18, 0),
    upTo: new Date(2026, 10, 18, 15, 10),
    target: 90,
  });
  assert.deepEqual(
    laterChange.map((c) => [c.label, c.hhmm]),
    [
      ["At target", "14:31"],
      ["1 h earlier", "14:10"],
      ["30 min earlier", "14:40"],
    ],
  );
  // A session cut at 4 AM, its end set the next afternoon: only "At target" (an hour ago is past 12 h).
  const cut = L.dwEndChips({
    start: new Date(2026, 10, 17, 21, 40),
    now: new Date(2026, 10, 18, 15, 0),
    target: 90,
  });
  assert.deepEqual(
    cut.map((c) => [c.key, c.hhmm]),
    [["target", "23:10"]],
  );
  // A target in the future is left out; the same minute twice shows once.
  assert.deepEqual(
    L.dwEndChips({
      start: new Date(2026, 10, 18, 14, 0),
      now: new Date(2026, 10, 18, 15, 0),
      target: 90,
    }).map((c) => c.key),
    ["30"],
  );
  assert.deepEqual(
    L.dwEndChips({
      start: new Date(2026, 10, 18, 13, 40),
      now: new Date(2026, 10, 18, 15, 10),
      target: 30,
    }).map((c) => c.hhmm),
    ["14:10", "14:40"],
  );
  // A session left running from 20:03 and cut off by Sol at 4 AM, its end set at 04:30,
  // 05:10 or 10:00: no chip after the cut-off, none before the start, nothing measured from now.
  const cutStart = new Date(2026, 10, 17, 20, 3, 12);
  const cutAt = new Date(2026, 10, 18, 4, 0);
  for (const [h, m] of [
    [4, 30],
    [5, 10],
    [10, 0],
  ]) {
    const at = new Date(2026, 10, 18, h, m);
    for (const target of [90, 0, 600]) {
      const chips = L.dwEndChips({ start: cutStart, now: at, target, cutoff: cutAt });
      for (const c of chips)
        assert.ok(
          c.at > cutStart && c.at <= cutAt,
          `${h}:${m} target ${target}: ${c.hhmm} inside the session`,
        );
      assert.ok(
        chips.every((c) => c.key === "target"),
        `${h}:${m}: only At target`,
      );
    }
    assert.deepEqual(
      L.dwEndChips({ start: cutStart, now: at, target: 90, cutoff: cutAt }).map((c) => [c.key, c.hhmm]),
      [["target", "21:34"]],
    );
    assert.deepEqual(
      L.dwEndChips({ start: cutStart, now: at, target: 0, cutoff: cutAt }),
      [],
      "a rest day: no chip at all",
    );
    // A target past the cut-off (started 03:00, 90 minutes) offers nothing.
    assert.deepEqual(
      L.dwEndChips({ start: new Date(2026, 10, 18, 3, 0), now: at, target: 90, cutoff: cutAt }),
      [],
    );
    assert.deepEqual(L.dwEndChips({ start: cutStart, now: at, target: 90, cutoff: "not a time" }), []);
  }
  // A cut-off passed as the ISO string Sol sends; the same answer.
  assert.deepEqual(
    L.dwEndChips({
      start: cutStart,
      now: new Date(2026, 10, 18, 10, 0),
      target: 90,
      cutoff: cutAt.toISOString(),
    }).map((c) => c.hhmm),
    ["21:34"],
  );
}
console.log("sol-app deep work helpers: ok");

// ---- One arm or one leg at a time: per-side reps on one set.
{
  // Sides only when both are there; an ordinary set (nulls, or an older backend's no keys) has none.
  assert.deepEqual(L.gymSides({ reps: 8, reps_left: 8, reps_right: 10 }), [8, 10]);
  assert.equal(L.gymSides({ reps: 8, reps_left: null, reps_right: null }), null);
  assert.equal(L.gymSides({ reps: 8 }), null);
  assert.equal(L.gymSides({ reps: 8, reps_left: 8 }), null);
  assert.equal(L.gymSides(null), null);
  assert.equal(L.gymRepsText({ reps: 8, reps_left: 8, reps_right: 10 }), "L8 R10");
  assert.equal(L.gymRepsText({ reps: 8 }), "8");
  assert.equal(
    L.gymSetsLine([
      { weight: 35, reps: 8, reps_left: 8, reps_right: 10 },
      { weight: 0, reps: 12, reps_left: null, reps_right: null },
    ]),
    "35×L8 R10, BW×12",
  );

  // Volume counts both sides of a one-side set; an ordinary set is weight x reps as before.
  assert.equal(
    L.gymVolume([
      { w: 35, r: 8, l: 8, rr: 10 },
      { w: 100, r: 5, l: null, rr: null },
    ]),
    35 * 18 + 500,
  );
  assert.equal(L.gymRepsDone({ r: 6 }), 6);
  assert.equal(L.gymRepsDone({ r: 6, l: 6, rr: 7 }), 13);

  // Fields a write keeps: reps is the weaker side; without sides both are null.
  assert.deepEqual(L.gymRepsFields(9, [12, 11]), { reps: 11, reps_left: 12, reps_right: 11 });
  assert.deepEqual(L.gymRepsFields(9, null), { reps: 9, reps_left: null, reps_right: null });
  assert.equal(L.gymRepsOk(8), true);
  assert.equal(L.gymRepsOk(0), false);
  assert.equal(L.gymRepsOk(NaN, [8, 10]), true);
  assert.equal(L.gymRepsOk(8, [0, 10]), false);
  assert.equal(L.gymRepsOk(8, [8, 201]), false);

  // The phone's copy: an added one-side set is one set and counts both sides; an update with
  // sides replaces them, one with reps_left: null makes it ordinary, one without leaves them.
  const row = { id: "r", name: "One-arm dumbbell row", primary: ["lats"], secondary: [] };
  const wk = {
    id: "w",
    exercises: [
      {
        exercise: row,
        sets: [{ id: "s1", exercise_id: "r", weight: 50, reps: 8, reps_left: 8, reps_right: 10 }],
      },
    ],
    volume: 900,
    set_count: 1,
  };
  const added = L.gymApply(wk, [
    {
      op: "add",
      set: { id: "tmp-1", exercise_id: "r", weight: 50, reps: 9, reps_left: 9, reps_right: 9 },
      exercise: row,
    },
  ]);
  assert.equal(added.set_count, 2);
  assert.equal(added.volume, 50 * 18 + 50 * 18);
  const weightOnly = L.gymApply(wk, [{ op: "update", id: "s1", weight: 55 }]).exercises[0].sets[0];
  assert.deepEqual([weightOnly.weight, weightOnly.reps_left, weightOnly.reps_right], [55, 8, 10]);
  const plain = L.gymApply(wk, [
    { op: "update", id: "s1", weight: 50, reps: 9, reps_left: null, reps_right: null },
  ]);
  assert.deepEqual([plain.exercises[0].sets[0].reps_left, plain.volume], [null, 450]);
  const resided = L.gymApply(wk, [{ op: "update", id: "s1", weight: 50, ...L.gymRepsFields(0, [12, 11]) }]);
  assert.deepEqual([resided.exercises[0].sets[0].reps, resided.volume], [11, 50 * 23]);
}
console.log("sol-app gym one-side helpers: ok");

// ---- Drop sets.
{
  const raise = { id: "l", name: "Dumbbell lateral raise", primary: ["side_delts"], secondary: ["traps"] };
  const s = (id, weight, reps, drop_of = null, extra = {}) => ({
    id,
    exercise_id: "l",
    weight,
    reps,
    drop_of,
    ...extra,
  });
  const main = [s("m1", 25, 6)];

  // Recognising a drop at Log: lighter than the lift's last main set, at most 90 s after the
  // lift's previous set, on a backend that takes drops.
  assert.equal(L.gymDropParent(main, 20, 6_000)?.id, "m1");
  assert.equal(L.gymDropParent(main, 20, 90_000)?.id, "m1");
  assert.equal(L.gymDropParent(main, 20, 128_000), null, "a back-off set after a rest stays ordinary");
  assert.equal(L.gymDropParent(main, 25, 6_000), null, "equal weight");
  assert.equal(L.gymDropParent(main, 27.5, 6_000), null, "heavier");
  assert.equal(L.gymDropParent([], 20, 6_000), null, "no main set in this workout");
  assert.equal(L.gymDropParent(main, 20, null), null, "no time known for the lift's previous set");
  assert.equal(L.gymDropParent(main, 20, 6_000, false), null, "a backend without drop_sets");
  // A double drop belongs to the same main set, never to the drop before it.
  assert.equal(L.gymDropParent([...main, s("d1", 20, 7, "m1")], 15, 5_000)?.id, "m1");
  // Lighter than the last MAIN set is what counts (22.5 after a 20 drop of 25 is still a drop).
  assert.equal(L.gymDropParent([...main, s("d1", 20, 7, "m1")], 22.5, 5_000)?.id, "m1");
  // A main set Sol refused has no drops.
  assert.equal(L.gymDropParent([s("tmp-k", 25, 6, null, { failed: true })], 20, 5_000), null);

  // The quick line: each lighter set directly after a heavier one is a drop of the main set before it.
  const line = L.gymMatch("25x6 20x7 25x6 20x5", [raise], [], { open: raise }).list;
  assert.deepEqual(line, [
    { w: 25, r: 6 },
    { w: 20, r: 7 },
    { w: 25, r: 6 },
    { w: 20, r: 5 },
  ]);
  assert.deepEqual(L.gymLineDrops(line), [null, 0, null, 2], "two main sets, each with a drop");
  assert.deepEqual(
    L.gymLineDrops([
      { w: 25, r: 6 },
      { w: 20, r: 7 },
      { w: 15, r: 8 },
    ]),
    [null, 0, 0],
    "a double drop",
  );
  assert.deepEqual(
    L.gymLineDrops(
      [
        { w: 20, r: 7 },
        { w: 15, r: 8 },
        { w: 25, r: 6 },
      ],
      true,
    ),
    [-1, -1, null],
    "the first set by the Log rule",
  );
  assert.deepEqual(
    L.gymLineDrops([
      { w: 25, r: 6 },
      { w: 25, r: 6 },
      { w: 30, r: 4 },
    ]),
    [null, null, null],
  );
  assert.deepEqual(
    L.gymLineDrops(line, true, false),
    [null, null, null, null],
    "a backend without drop_sets",
  );

  // Counting: a main set and its drops are one set; volume counts every rep.
  const wk = { id: "w", exercises: [{ exercise: raise, sets: [s("m1", 25, 6)] }], set_count: 1, volume: 150 };
  const add = (id, weight, reps, drop_of) => ({
    op: "add",
    set: s(id, weight, reps, drop_of),
    exercise: raise,
  });
  const one = L.gymApply(wk, [add("tmp-a", 20, 7, "m1")]);
  assert.deepEqual(
    [one.set_count, one.drop_count, one.volume],
    [1, 1, 150 + 140],
    "1 set while the drop is pending",
  );
  assert.deepEqual(one.muscle_load, { side_delts: 1, traps: 0.5 });
  assert.deepEqual(L.gymLoad(one.exercises), { side_delts: 1, traps: 0.5 });
  assert.deepEqual(L.gymLoadSplit(one.exercises), {
    side_delts: { main: 1, help: 0 },
    traps: { main: 0, help: 1 },
  });
  // A drop is drawn directly after its main set, whatever was logged between.
  const two = L.gymApply(wk, [
    add("tmp-b", 25, 6, null),
    add("tmp-a", 20, 7, "m1"),
    add("tmp-c", 20, 5, "tmp-b"),
  ]);
  assert.deepEqual(
    two.exercises[0].sets.map((x) => x.id),
    ["m1", "tmp-a", "tmp-b", "tmp-c"],
  );
  assert.equal(two.set_count, 2);
  // A drop whose main set is not there (refused, discarded) is an ordinary set, as Sol saves it.
  const orphan = L.gymApply(wk, [add("tmp-a", 20, 7, "tmp-gone")]);
  assert.deepEqual([orphan.set_count, orphan.exercises[0].sets[1].drop_of], [2, null]);
  // "Not a drop" and the Drop pill: an update with drop_of.
  const sent = {
    id: "w",
    exercises: [{ exercise: raise, sets: [s("m1", 25, 6), s("d1", 20, 7, "m1"), s("m2", 25, 6)] }],
  };
  const undropped = L.gymApply(sent, [{ op: "update", id: "d1", drop_of: null }]);
  assert.deepEqual(
    [undropped.set_count, undropped.exercises[0].sets[1].weight, undropped.exercises[0].sets[1].drop_of],
    [3, 20, null],
  );
  const redropped = L.gymApply(undropped, [{ op: "update", id: "d1", drop_of: "m1" }]);
  assert.deepEqual([redropped.set_count, redropped.exercises[0].sets[1].drop_of], [2, "m1"]);
  // Deleting a main set removes its drops; deleting a drop leaves the main set.
  const gone = L.gymApply(sent, [{ op: "delete", id: "m1" }]);
  assert.deepEqual(
    gone.exercises[0].sets.map((x) => x.id),
    ["m2"],
  );
  assert.equal(gone.set_count, 1);
  assert.deepEqual(
    L.gymApply(sent, [{ op: "delete", id: "d1" }]).exercises[0].sets.map((x) => x.id),
    ["m1", "m2"],
  );
  assert.equal(
    L.gymApply({ id: "w", exercises: [{ exercise: raise, sets: [s("m1", 25, 6), s("d1", 20, 7, "m1")] }] }, [
      { op: "delete", id: "m1" },
    ]).exercises.length,
    0,
  );

  // Numbering by main set: "set 2", "drop after set 2".
  const sets = sent.exercises[0].sets;
  assert.deepEqual(L.gymSetNos(sets), [
    { n: 1, drop: false },
    { n: 1, drop: true },
    { n: 2, drop: false },
  ]);
  assert.deepEqual(L.gymSetNos([...sets, s("d2", 20, 5, "m2"), s("d3", 15, 6, "m2")]).slice(3), [
    { n: 2, drop: true },
    { n: 2, drop: true },
  ]);
  assert.equal(L.gymMainSets(sets).length, 2);
  assert.equal(
    L.gymLastMain([...sets, s("d2", 20, 5, "m2")]).id,
    "m2",
    "the logger, Same again and the card read the last main set",
  );
  assert.equal(L.gymLastMain([]), null);
  assert.deepEqual(
    L.gymSetGroups(sets).map((g) => g.map((x) => x.id)),
    [["m1", "d1"], ["m2"]],
  );

  // Lines of sets: a drop follows its main set with ↘.
  assert.equal(
    L.gymSetsLine([
      { weight: 25, reps: 6 },
      { weight: 20, reps: 7, drop: true },
      { weight: 25, reps: 6 },
    ]),
    "25×6 ↘ 20×7, 25×6",
  );
  assert.equal(L.gymSetsLine([{ weight: 20, reps: 7, drop: true }]), "↘ 20×7");
  assert.equal(
    L.gymSetsLine([
      { weight: 180, reps: 6, drop: false },
      { weight: 175, reps: 8 },
    ]),
    "180×6, 175×8",
  );

  // The queue keeps a drop's link through a reload, and names the main set on screen.
  const q = [
    { key: "k1", workout: "w", exercise_id: "l", weight: 25, reps: 6, state: "waiting" },
    { key: "k2", workout: "w", exercise_id: "l", weight: 20, reps: 7, drop_of_key: "k1", state: "waiting" },
    { key: "k3", workout: "w", exercise_id: "l", weight: 20, reps: 7, drop_of: "m1", state: "waiting" },
  ];
  const back = L.gymQueueRestore(JSON.parse(JSON.stringify(L.gymQueueStore(q))));
  assert.deepEqual(
    back.map((e) => [e.drop_of_key, e.drop_of]),
    [
      [null, null],
      ["k1", null],
      [null, "m1"],
    ],
  );
  assert.equal("drop_of_key" in L.gymQueueStore(q)[0], false);
  assert.equal(L.gymQueueParent(q[1], q), "tmp-k1", "its main set is still queued");
  assert.equal(
    L.gymQueueParent(q[1], [q[1]], new Map([["k1", "m9"]])),
    "m9",
    "its main set was sent: the id Sol gave it",
  );
  assert.equal(L.gymQueueParent(q[1], [q[1]], new Map()), null, "sent, but its id is not known");
  assert.equal(
    L.gymQueueParent(q[1], [{ ...q[0], state: "failed" }, q[1]]),
    null,
    "a refused main set: its drop is an ordinary set",
  );
  assert.equal(L.gymQueueParent(q[2], q), "m1");
  assert.equal(L.gymQueueParent(q[0], q), null);

  // Progress → Gym: the newest drop, and the change in reps against the latest earlier drop with
  // the same two weights.
  const pts = [
    { date: "2026-11-14", weight: 20, reps: 5, from_weight: 25, from_reps: 6 },
    { date: "2026-11-21", weight: 20, reps: 6, from_weight: 25, from_reps: 6 },
    { date: "2026-11-25", weight: 17.5, reps: 8, from_weight: 25, from_reps: 7 },
    { date: "2026-11-28", weight: 20, reps: 7, from_weight: 25, from_reps: 6 },
  ];
  const t = L.gymDropTrend(pts);
  assert.deepEqual([t.last.date, t.prev.date, t.change], ["2026-11-28", "2026-11-21", 1]);
  assert.deepEqual(
    [L.gymDropTrend(pts.slice(0, 3)).prev, L.gymDropTrend(pts.slice(0, 3)).change],
    [null, null],
    "no earlier drop at these weights",
  );
  assert.equal(L.gymDropTrend([]), null);
  assert.equal(L.gymDropTrend(undefined), null);
}
console.log("sol-app gym drop sets: ok");

// Only https links are drawn (Money's link to Sure).
{
  assert.equal(L.httpsLink("https://sure.example.com/1"), true);
  for (const bad of [
    "javascript:alert(1)",
    "http://x.example",
    "JAVASCRIPT:https://x",
    " https://x",
    "https://",
    "",
    null,
    undefined,
    5,
  ])
    assert.equal(L.httpsLink(bad), false, String(bad));
}
console.log("sol-app links: ok");

// "Done earlier…" (backdateTime): the picked clock time placed in the habit day, in the phone's
// own zone (the offset is checked in habit-action-contract.test.mjs, which fixes the zone).
{
  const now = new Date(2026, 11, 10, 14, 0);
  const wall = (r) => r.occurredAt?.slice(0, 19);
  assert.equal(wall(L.backdateTime("2026-12-10", "08:00", now)), "2026-12-10T08:00:00");
  assert.equal(wall(L.backdateTime("2026-12-10", "04:00", now)), "2026-12-10T04:00:00");
  // Before 4 AM is after midnight: the next calendar date, still the same habit day.
  assert.equal(wall(L.backdateTime("2026-12-09", "01:30", now)), "2026-12-10T01:30:00");
  assert.equal(wall(L.backdateTime("2026-12-09", "03:59", now)), "2026-12-10T03:59:00");
  // Today's 01:30 is tonight, which hasn't come yet; nor has 14:01.
  assert.equal(L.backdateTime("2026-12-10", "01:30", now).error, "That time hasn't come yet.");
  assert.equal(L.backdateTime("2026-12-10", "14:01", now).error, "That time hasn't come yet.");
  assert.equal(wall(L.backdateTime("2026-12-10", "14:00", now)), "2026-12-10T14:00:00");
  assert.match(L.backdateTime("2026-12-10", "08:00", now).occurredAt, /[+-]\d{2}:\d{2}$/);
  // occurred_at only when backdated.
  assert.equal("occurred_at" in L.habitActionMessage("h", "o", "complete", "k-12345678"), false);
  assert.equal(
    L.habitActionMessage("h", "o", "complete", "k-12345678", "2026-12-10T08:00:00-05:00").occurred_at,
    "2026-12-10T08:00:00-05:00",
  );
}
console.log("sol-app backdate: ok");

// Finance: whole-dollar figures, account kinds, and the Balances card's line.
{
  assert.equal(L.fnDollars(525075), "$5,251");
  assert.equal(L.fnDollars(-1250), "−$13");
  assert.equal(L.fnDollars(-40), "$0");
  assert.equal(L.fnDollars(null), "$0");
  assert.equal(L.fnKind({ subtype: "checking", account_type: "depository" }), "Checking");
  assert.equal(L.fnKind({ subtype: null, account_type: "credit_card" }), "Credit card");
  assert.equal(L.fnKind({ account_type: "something_new" }), "");
  const now = Date.parse("2026-12-10T20:00:00Z");
  assert.equal(L.fnAgo("2026-12-10T19:59:40Z", now), "just now");
  assert.equal(L.fnAgo("2026-12-10T19:48:00Z", now), "12 min ago");
  assert.equal(L.fnAgo("2026-12-10T17:00:00Z", now), "3 h ago");
  assert.equal(L.fnAgo("2026-12-09T12:00:00Z", now), "yesterday");
  assert.equal(L.fnAgo("2026-12-01T12:00:00Z", now), "Dec 1");
  assert.equal(L.fnAgo(null, now), "");
  assert.equal(
    L.fnUpdated({ synced_at: "2026-12-10T19:48:00Z", sync_state: "ok" }, now),
    "Banks synced 12 min ago",
  );
  assert.equal(L.fnUpdated({ sync_state: "running" }, now), "Syncing your banks now");
  assert.equal(
    L.fnUpdated({ failed: 1, sync_state: "failed", synced_at: "2026-12-10T17:00:00Z" }, now),
    "Last bank sync failed 3 h ago",
  );
  assert.equal(
    L.fnUpdated({ stale: true, fetched_at: "2026-12-10T19:40:00Z" }, now),
    "Sure didn't answer · numbers from 20 min ago",
  );
  assert.equal(L.fnUpdated({ synced_at: null, sync_state: null }, now), "Not synced yet");
}
console.log("sol-app finance: ok");

// Gym live: the Live Activity's line, the script's fields and a visit's jump to the workout.
{
  assert.equal(L.gymLiveDetail({ setNo: 3, weight: 185, reps: 8 }), "Set 3 · 185 × 8");
  assert.equal(L.gymLiveDetail({ setNo: 1, weight: 0, reps: 12 }), "Set 1 · BW × 12");
  assert.equal(L.gymLiveDetail({ setNo: 2, weight: 92.5, reps: 8, sides: [8, 10] }), "Set 2 · 92.5 × L8 R10");
  assert.equal(L.gymLiveDetail({ setNo: 4, weight: 165, reps: 6, drop: true }), "Drop · 165 × 6");
  assert.equal(L.gymLiveDetail({ setNo: 0, weight: 50, reps: 5 }), "Set 1 · 50 × 5");

  const start = Date.parse("2026-12-10T22:00:00Z");
  const set = L.gymLiveFields("set", {
    rest: { start, target: 120 },
    exercise: "Bench press",
    detail: "Set 3 · 185 × 8",
    setsDone: 7,
    workoutId: 42,
  });
  assert.deepEqual(set, {
    kind: "set",
    rest_end: "2026-12-10T22:02:00.000Z",
    rest_seconds: 120,
    exercise: "Bench press",
    detail: "Set 3 · 185 × 8",
    sets_done: 7,
    workout_id: "42",
  });
  const rest = L.gymLiveFields("rest", {
    rest: { start, target: 150 },
    exercise: "Bench press",
    detail: "Set 3 · 185 × 8",
    setsDone: 7,
    workoutId: "w1",
  });
  assert.equal(rest.kind, "rest");
  assert.equal(rest.rest_end, "2026-12-10T22:02:30.000Z");
  assert.equal(rest.rest_seconds, 150);
  // No running rest, no workout or an unknown kind: nothing to send.
  assert.equal(L.gymLiveFields("set", { rest: null, workoutId: "w1" }), null);
  assert.equal(L.gymLiveFields("set", { rest: { start, target: 0 }, workoutId: "w1" }), null);
  assert.equal(L.gymLiveFields("set", { rest: { start, target: 120 } }), null);
  assert.equal(L.gymLiveFields("nap"), null);
  assert.deepEqual(L.gymLiveFields("end", { workoutId: 9 }), { kind: "end", workout_id: "9" });
  assert.deepEqual(L.gymLiveFields("end"), { kind: "end" });
  assert.deepEqual(L.gymLiveFields("front"), { kind: "front" });
  assert.deepEqual(L.gymLiveFields("back", { workoutId: "x" }), { kind: "back" });
  // Long names are cut for the lock screen.
  assert.equal(
    L.gymLiveFields("set", { rest: { start, target: 90 }, exercise: "x".repeat(80), workoutId: "w" }).exercise
      .length,
    60,
  );
  assert.equal(
    L.gymLiveFields("set", { rest: { start, target: 90 }, exercise: "", workoutId: "w" }).exercise,
    "Exercise",
  );

  const A = (o) => L.gymAutoOpen({ known: true, active: true, ...o });
  assert.equal(A({}), "open");
  assert.equal(A({ known: false }), "wait");
  assert.equal(A({ active: false }), "skip");
  // Left behind: the Gym page's "Still going?", not a jump.
  assert.equal(A({ stale: true }), "skip");
  // Anything the user is doing, or already looking at, wins.
  assert.equal(A({ sheet: "gym-workout" }), "skip");
  assert.equal(A({ sheet: "chat" }), "skip");
  assert.equal(A({ typing: true }), "skip");
  assert.equal(A({ gesture: true }), "skip");
  assert.equal(A({ touched: true }), "skip");
  assert.equal(A({ known: false, touched: true }), "skip");
  assert.equal(A({ desktop: true }), "skip");
  assert.equal(A({ link: true }), "skip");
  // Only at the visit's start: data that comes late doesn't move the screen.
  assert.equal(A({ ageMs: 9_000 }), "open");
  assert.equal(A({ ageMs: 10_001 }), "skip");
  assert.equal(A({ known: false, ageMs: 10_001 }), "skip");
}
console.log("sol-app gym live: ok");
// Money analytics: colour slots follow the category, axis steps, columns, limits.
{
  const cats = Array.from({ length: 9 }, (_, i) => ({
    key: `k${i}`,
    name: `C${i}`,
    suggested_month_cents: 1000 * (i + 1),
    suggested_week_cents: 500,
    this_month_cents: 9 - i,
    median_month_cents: 100 * i,
  }));
  const slots = L.faSlots(cats);
  assert.equal(slots.k0, 1);
  assert.equal(slots.k6, 7);
  assert.equal(slots.k7, 0); // the eighth and later share Other
  assert.equal(slots.k8, 0);
  assert.equal(L.faShort(123456), "$1.2k");
  assert.equal(L.faShort(1500000), "$15k");
  assert.equal(L.faShort(99900), "$999");
  assert.equal(L.faShort(-50000), "−$500");
  assert.deepEqual(L.faNice(41000), { max: 50000, ticks: [0, 10000, 20000, 30000, 40000, 50000] });
  assert.equal(L.faNice(5).max, 1000); // never under $10
  assert.equal(L.faMonth("2026-10"), "Oct");
  assert.equal(L.faWeek("2026-10-05"), "Oct 5");
  const data = {
    categories: cats,
    totals: {
      suggested_month_cents: 40000,
      suggested_week_cents: 9500,
      this_month_cents: 10000,
      median_month_cents: 39250,
      limit_basis: "median",
    },
    months: [
      { month: "2026-11", full: true, current: false, by_category: { k0: 500, k1: 300, k7: 200, k8: 100 } },
    ],
    weeks: [{ week: "2026-11-30", full: true, current: false, by_category: { k1: 50 } }],
  };
  const [nov] = L.faColumns(data, "month");
  assert.equal(nov.label, "Nov");
  assert.equal(nov.total, 1100);
  assert.deepEqual(
    nov.segs.map((s) => [s.key, s.slot, s.cents]),
    [
      ["k0", 1, 500],
      ["k1", 2, 300],
      ["other", 0, 300],
    ],
  );
  // A chosen category keeps its own slot, even one folded into Other in the full view.
  assert.deepEqual(L.faColumns(data, "month", "k7")[0].segs, [{ key: "k7", slot: 0, cents: 200 }]);
  assert.equal(L.faColumns(data, "week")[0].label, "Nov 30");
  assert.equal(L.faLimit(data, "month"), 40000);
  assert.equal(L.faLimit(data, "week", "k2"), 500);
  assert.equal(L.faLimit({ totals: { suggested_month_cents: 0 } }, "month"), null);
  assert.equal(L.faTrend("up"), "Rising");
  assert.equal(L.faTrend(null), "Too soon to tell");
  const sum = L.faSummary(data);
  assert.equal(sum.month, 10000);
  assert.equal(sum.limit, 40000);
  assert.deepEqual(
    sum.top.map((c) => c.key),
    ["k0", "k1", "k2"],
  );
  assert.equal(L.faSummary({ totals: null }), null);
  assert.equal(Math.round(L.faMonthDone("2026-12-11") * 1000), 355);
  // The month's pace: worded against the limit and the full months cut at the same day.
  // vs usual by today and unusual purchases.
  assert.equal(L.faDrift(10000, null), null);
  assert.deepEqual(L.faDrift(16000, 10000), { diff: 6000, text: "$60 more", drift: true });
  assert.deepEqual(L.faDrift(14000, 10000), { diff: 4000, text: "$40 more", drift: false }, "under $50 over");
  assert.deepEqual(L.faDrift(40000, 34000), { diff: 6000, text: "$60 more", drift: false }, "under 25% over");
  assert.equal(L.faDrift(10300, 10000).text, "about usual");
  assert.equal(L.faDrift(7000, 10000).text, "$30 less");
  assert.equal(
    L.faUnusualWhy({ basis: "payee", amount_cents: 38900, typical_cents: 4820, of: 4 }),
    "8.1x your usual $48 there (median of 4 earlier)",
  );
  assert.equal(
    L.faUnusualWhy({ basis: "category", amount_cents: 20000, typical_cents: 2805, of: 20 }, "Shopping"),
    "over the top 5% of 20 earlier Shopping purchases ($28 and up)",
  );
  // Savings rate.
  const kept = L.faKept([
    { month: "2026-10", full: true, income_cents: 200000, spending_cents: 150000, invested_cents: 10000 },
    { month: "2026-11", full: true, income_cents: 0, spending_cents: 90000 },
    { month: "2026-12", full: false, income_cents: 150000, spending_cents: 50000 },
  ]);
  assert.deepEqual(
    kept.list.map((x) => x.pct),
    [25, null],
  );
  assert.equal(kept.line, "Kept of income, full months: Oct 25% · Nov –");
  assert.equal(kept.invested, 10000);
  assert.equal(
    L.faKept([
      { month: "2026-09", full: true, income_cents: 100000, spending_cents: 120000 },
      { month: "2026-10", full: true, income_cents: 100000, spending_cents: 70000 },
    ]).line,
    "Kept of income, full months: Sep -20% · Oct 30% · median 5%",
  );
  assert.equal(L.faKept([]).line, "Kept of income: needs a full month");
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(L.faOrdinal), [
    "1st",
    "2nd",
    "3rd",
    "4th",
    "11th",
    "12th",
    "13th",
    "21st",
    "22nd",
    "23rd",
    "31st",
  ]);
  const paceData = {
    today: "2026-12-11",
    full_months: 2,
    totals: {
      this_month_cents: 10000,
      typical_by_today_cents: 32000,
      forecast_month_cents: 17250,
      forecast_low_cents: 14500,
      forecast_high_cents: 20000,
      days_left: 20,
      suggested_month_cents: 40000,
    },
  };
  let p = L.faPace(paceData, paceData.totals);
  assert.deepEqual(
    [p.title, p.span, p.byDay, p.end, p.basis, p.need],
    ["On track for $173 by Dec 31", "Dec 1–11", "by the 11th", "Dec 31", "median of 2 full months", null],
  );
  assert.equal(p.vsLimit, "$228 under the $400 limit");
  assert.equal(p.room, "$15 a day for the 20 days left stays within $400");
  p = L.faPace(paceData, { ...paceData.totals, this_month_cents: 45000, forecast_month_cents: 52250 });
  assert.equal(p.vsLimit, "$123 over the $400 limit");
  assert.equal(p.room, "$50 past the $400 limit already");
  // No full month: nothing guessed, and it says what it needs.
  p = L.faPace(
    { today: "2026-12-01", full_months: 0, totals: { days_left: 30 } },
    {
      this_month_cents: 500,
      forecast_month_cents: null,
      typical_by_today_cents: null,
      suggested_month_cents: 46000,
    },
  );
  assert.deepEqual(
    [p.title, p.need, p.span, p.vsLimit],
    ["Month-end forecast", "Needs 1 full month of history, has 0", "Dec 1", undefined],
  );
  assert.equal(L.faPace(null, {}), null);
}
console.log("sol-app money analytics: ok");

// ---- Travel mode (panel/travel.js) ---------------------------------------------------------------
{
  // Which pages it hides; nothing while it is off.
  const hidden = (on) =>
    [
      ["plan", ["dash", "today", "routines", "habits", "tasks", "gym", "wake"]],
      ["manage", ["dash", "money"]],
      ["progress", ["dash", "grades", "food", "gym"]],
    ].flatMap(([tab, views]) => views.filter((v) => L.travelHides(tab, v, on)).map((v) => `${tab}:${v}`));
  assert.deepEqual(hidden(true), ["plan:routines", "plan:wake"]);
  assert.deepEqual(hidden(false), []);
  // Old links and saved pages land on the tab's dashboard; the rest, and everything while off, as before.
  assert.deepEqual(
    ["routines", "wake", "habits", "today", "dw"].map((v) => L.subView("plan", v, true)),
    ["dash", "dash", "habits", "today", "today"],
  );
  assert.deepEqual(
    ["routines", "wake"].map((v) => L.subView("plan", v)),
    ["routines", "wake"],
  );
  assert.equal(L.subView("progress", "grades", true), "grades");
  assert.equal(L.subView("plan", "nowhere", true), null);
  assert.equal(L.subView("home", "x", true), null);

  // The answer: only one with a boolean `active` counts.
  assert.equal(L.travelState(null), null);
  assert.equal(L.travelState({ habit_ids: ["a"] }), null);
  assert.deepEqual(
    L.travelState({ active: false, start_day: null, end_day: null, habit_ids: [], periods: [] }),
    { active: false, start_day: null, habit_ids: [], periods: [] },
  );

  // The dashboard's data: the kept habits alone, no routines, alarms or school; whole again after.
  const row = (id) => ({ habit: { id }, occurrence: { id: `o${id}`, status: "pending" } });
  const data = {
    habit_day: { day: "2026-12-24", current_day: "2026-12-24" },
    today: [row("a"), row("b")],
    routines: [{ routine_id: "r" }],
    wake: { next: {} },
    school: { items: [] },
    tasks: { groups: {} },
  };
  const on = { active: true, start_day: "2026-12-20", habit_ids: ["a"], periods: [] };
  const off = { active: false, start_day: null, habit_ids: [], periods: [] };
  assert.equal(L.travelView(data, off), data, "off: the same object");
  assert.equal(L.travelView(null, on), null);
  const cut = L.travelView(data, on);
  assert.deepEqual(
    cut.today.map((x) => x.habit.id),
    ["a"],
  );
  assert.deepEqual([cut.routines, cut.wake, cut.school], [[], null, null]);
  assert.equal(cut.tasks, data.tasks);
  assert.equal(cut.today[0], data.today[0], "the same row, so a tap's patch reaches both copies");
  assert.deepEqual(L.travelView(cut, off), data);
  assert.deepEqual(
    L.travelView(cut, { ...on, habit_ids: ["b"] }).today.map((x) => x.habit.id),
    ["b"],
  );
  assert.deepEqual(L.travelView(cut, on), cut, "cutting twice changes nothing");
  // A day before the trip is whole; a day of it is cut.
  const past = (day) =>
    L.travelView({ ...data, habit_day: { day, current_day: "2026-12-24" } }, on).today.length;
  assert.deepEqual([past("2026-12-19"), past("2026-12-20")], [2, 1]);

  // The habits ticked at first: every active one, the saved ones while on, else the last trip's.
  const habits = ["Read", "Walk", "Stretch"].map((name, i) => ({ id: `h${i}`, name, active: i !== 1 }));
  assert.deepEqual(L.travelPicks(habits, off), ["h0", "h2"]);
  assert.deepEqual(L.travelPicks([], null), []);
  assert.deepEqual(L.travelPicks(habits, { ...on, habit_ids: ["h2", "gone"] }), ["h2"]);
  assert.deepEqual(L.travelPicks(habits, { ...off, periods: [{ habit_ids: ["h1"] }] }), ["h1"]);
  // Saving keeps a kept habit that is paused now, and nothing else unticked.
  const mixed = [
    { id: "a", active: true },
    { id: "p", active: false },
    { id: "q", active: false },
  ];
  assert.deepEqual(L.travelSaveIds(["a"], mixed, { ...on, habit_ids: ["a", "p", "z"] }), ["a", "p"]);
  assert.deepEqual(L.travelSaveIds([], mixed, off), []);
  assert.equal(L.travelSince(off), "");
  assert.match(L.travelSince(on), /20/);
}
console.log("sol-app travel mode: ok");
