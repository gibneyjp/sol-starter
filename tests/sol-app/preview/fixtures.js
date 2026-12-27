// Invented data for the preview: a made-up home, day, courses and people.
// Dates are built from "today" so the preview always looks current.

const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// Sol's habit day ends at 4 AM: before then the preview is still on yesterday, as Sol is, so the
// dates (habit day, wake dates, due dates) and the day's clock times follow the habit day.
const habitNow = () => {
  const d = new Date();
  if (d.getHours() < 4) d.setDate(d.getDate() - 1);
  return d;
};
const dayOffset = (n) => {
  const d = habitNow();
  d.setDate(d.getDate() + n);
  return iso(d);
};
const at = (h, m, n = 0) => {
  const d = habitNow();
  d.setDate(d.getDate() + n);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const today = dayOffset(0);

// Home Assistant's time zone in the preview: the browser's own.
export const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const habit = (n, name, category, time, extra = {}) => ({
  id: id(n),
  name,
  category,
  description: null,
  habit_type: "boolean",
  preferred_time: time,
  target_value: null,
  target_unit: null,
  minimum_value: null,
  minimum_unit: null,
  allow_minimum_consistency: false,
  active: true,
  timezone,
  schedules: [
    { schedule_type: "daily", schedule_configuration: { days_of_week: [] }, effective_until: null },
  ],
  ...extra,
});
const habits = [
  habit(1, "Morning walk", "Morning", "07:30:00", {
    habit_type: "duration",
    target_value: "20",
    target_unit: "minutes",
    minimum_value: "5",
    minimum_unit: "minutes",
    allow_minimum_consistency: true,
  }),
  habit(2, "Drink water", "Health", "09:00:00"),
  habit(3, "Read", "Learning", "20:30:00", {
    habit_type: "quantity",
    target_value: "10",
    target_unit: "pages",
  }),
  habit(4, "Plan tomorrow", "Evening", "21:30:00"),
];
const occurrence = (h, status, n) => ({
  id: id(100 + n),
  habit_id: h.id,
  local_date: today,
  status,
  scheduled_at: at(7, 0),
  due_at: at(23, 59),
});

export const dashboard = {
  // `features` as the integration sends it ("backdate": "Done earlier…"); ?nobackdate drops it.
  habit_day: { day: today, current_day: today, is_current: true, features: ["backdate"] },
  today: [
    { habit: habits[0], occurrence: occurrence(habits[0], "completed", 1), recovery_suggested: false },
    { habit: habits[1], occurrence: occurrence(habits[1], "pending", 2), recovery_suggested: true },
    { habit: habits[2], occurrence: occurrence(habits[2], "pending", 3), recovery_suggested: false },
    { habit: habits[3], occurrence: occurrence(habits[3], "pending", 4), recovery_suggested: false },
  ],
  habits,
  routines: [
    {
      routine_id: id(200),
      name: "Wake up",
      day: today,
      run_id: id(201),
      status: "in_progress",
      started_by: "alarm",
      completed_steps: 1,
      total_steps: 3,
      steps: [
        { step_id: id(210), name: "Get out of bed", minimum_name: null, done: true, completion: "full" },
        { step_id: id(211), name: "Stretch", minimum_name: "One stretch", done: false, completion: null },
        { step_id: id(212), name: "Make coffee", minimum_name: null, done: false, completion: null },
      ],
    },
  ],
  wake: {
    timezone,
    next: { wake_date: dayOffset(1), wake_time: "07:00:00", source: "schedule", note: null },
    upcoming: [0, 1, 2, 3, 4, 5, 6].map((n) => ({
      wake_date: dayOffset(n + 1),
      wake_time: n === 4 ? null : "07:00:00",
      source: n === 2 ? "override" : "schedule",
      note: null,
    })),
  },
  wake_schedule: {
    timezone,
    days: [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w, wake_time: w < 5 ? "07:00:00" : null })),
  },
  analytics: {
    daily: { scheduled: 4, completed: 1, minimum_completed: 0, eligible: 1, consistency_rate: 1 },
    weekly: { scheduled: 28, completed: 18, minimum_completed: 2, eligible: 24, consistency_rate: 0.83 },
    monthly: { scheduled: 48, completed: 30, minimum_completed: 3, eligible: 44, consistency_rate: 0.75 },
  },
  nutrition: {
    available: true,
    totals: { calories: 640, protein: 42, carbs: 70, fat: 18 },
    goals: { calories: 2000, protein: 120, carbs: 220, fat: 70 },
    items: [
      {
        name: "Oatmeal",
        meal_type: "breakfast",
        quantity: 1,
        unit: "bowl",
        calories: 300,
        protein: 10,
        carbs: 54,
        fat: 6,
        fiber: 8,
      },
      {
        name: "Chicken salad",
        meal_type: "lunch",
        quantity: 1,
        unit: "plate",
        calories: 340,
        protein: 32,
        carbs: 16,
        fat: 12,
        sodium: 480,
      },
    ],
  },
  food_review: [
    {
      entry_id: id(300),
      index: 0,
      habit_day: today,
      meal_type: "snacks",
      spoken: "a handful of almonds",
      state: "needs_review",
      state_reason: "how many grams?",
      match: { name: "Almonds", brand: null },
      quantity: 28,
      unit: "g",
      candidates: [],
    },
  ],
  inbox: [
    {
      id: id(300),
      captured_at: at(10, 5),
      status: "review_required",
      attempt_count: 1,
      transcript: "Remind me to call the plumber tomorrow and I ate a handful of almonds.",
      proposals: [
        { kind: "task", title: "Call the plumber", due_date: dayOffset(1), state: "needs_review" },
        {
          kind: "meal_item",
          meal_type: "snacks",
          spoken: "a handful of almonds",
          match: { name: "Almonds", brand: null },
          unit: "g",
          state: "needs_review",
        },
      ],
    },
  ],
  school: {
    configured: true,
    error: null,
    last_success_at: new Date().toISOString(),
    upcoming: [
      {
        title: "Reading quiz, chapter 4",
        course: "HIST 101",
        due_at: new Date(Date.now() + 8 * 36e5).toISOString(),
        url: "https://canvas.example.edu/courses/1/assignments/1002",
        task_id: 501,
        done: false,
      },
      {
        title: "Essay 2",
        course: "ENG 102",
        due_at: new Date(Date.now() + 2.2 * 864e5).toISOString(),
        url: "https://canvas.example.edu/courses/1/assignments/1001",
        task_id: 502,
        done: false,
      },
      {
        title: "Problem set 6",
        course: "MATH 110",
        due_at: new Date(Date.now() + 1.1 * 864e5).toISOString(),
        url: null,
        task_id: 503,
        done: true,
      },
    ],
  },
  tasks: {
    connected: true,
    error: null,
    today,
    projects: [
      { id: 1, title: "Inbox" },
      { id: 2, title: "Home" },
    ],
    focus_limit: 3,
    focus: [
      {
        task_id: 401,
        title: "Renew library card",
        project_title: "Inbox",
        due_at: null,
        done: false,
        url: null,
      },
    ],
    groups: {
      overdue: [
        {
          id: 400,
          title: "Return the package",
          project_title: "Inbox",
          due_date: dayOffset(-2),
          priority: 3,
          repeats: false,
          done: false,
          url: null,
        },
      ],
      today: [
        {
          id: 401,
          title: "Renew library card",
          project_title: "Inbox",
          due_date: today,
          priority: 1,
          repeats: false,
          done: false,
          url: null,
        },
      ],
      upcoming: [
        {
          id: 402,
          title: "Fix the shelf",
          project_title: "Home",
          due_date: dayOffset(3),
          priority: 0,
          repeats: false,
          done: false,
          url: null,
        },
      ],
      later: [],
      no_date: [],
    },
  },
};

// From the 10th the days use the deep work formula (a fourth category, "deep_work"). The
// day before today (gradeNoteDay, or the 2nd when today is early in the month) scored 91 but its
// deep work was short of an A, so it is held at 89.9 with a note, as the Habit API does.
export const gradeNoteDay = Number(today.slice(8)) > 2 ? dayOffset(-1) : `${today.slice(0, 7)}-02`;
const deepCategory = (day, held) => ({
  key: "deep_work",
  label: "Deep work",
  weight: 0.35,
  score: held ? 78.5 : 92,
  items: held
    ? [
        {
          name: "Time",
          outcome: "completed",
          credit: 0.84,
          detail: "1h 40m counted (target 1h 30m, A needs 2h 30m)",
        },
        {
          name: "Outline the essay",
          outcome: "reflected",
          credit: 0.85,
          detail: "50 min, focus 4/5, productivity 4/5, intention met: yes",
        },
        {
          name: "Problem set 6",
          outcome: "unreflected",
          credit: 0.5,
          detail: "1h 40m, no reflection yet: half the time counts",
        },
        {
          name: "Deep work",
          outcome: "too_short",
          credit: null,
          detail: "9 min, under 15 min so not counted",
        },
      ]
    : [
        {
          name: "Time",
          outcome: "completed",
          credit: 1,
          detail: "2h 35m counted (target 1h 30m, A needs 2h 30m)",
        },
        {
          name: "Write the chapter 3 draft",
          outcome: "reflected",
          credit: 0.9,
          detail: "2h 35m, focus 5/5, productivity 4/5, intention met: yes",
        },
      ],
});
// The whole current month (28 to 31 days), so the calendar shows its last days too.
const monthDays = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate();
export const grades = {
  month_start: `${today.slice(0, 7)}-01`,
  month_end: `${today.slice(0, 7)}-${pad(monthDays)}`,
  current_day: today,
  graded_days: 3,
  average_score: 81,
  average_letter: "B",
  days: Array.from({ length: monthDays }, (_, i) => {
    const day = `${today.slice(0, 7)}-${pad(i + 1)}`;
    if (day > today)
      return { day, status: "future", final: false, score: null, letter: null, categories: [] };
    const letter = ["A", "B", "C", "A", "B"][i % 5];
    const habitsCat = {
      key: "habits",
      label: "Habits",
      weight: 0.6,
      score: 80,
      items: [{ name: "Read", outcome: "completed", credit: 1, detail: "Done" }],
    };
    const deep = i + 1 >= 10 || day === gradeNoteDay;
    if (!deep)
      return {
        day,
        status: day === today ? "in_progress" : "graded",
        final: day !== today,
        score: 80,
        letter,
        formula: "habits",
        note: null,
        categories: [habitsCat],
      };
    const held = day === gradeNoteDay;
    const running = day === today;
    const dw = running
      ? {
          key: "deep_work",
          label: "Deep work",
          weight: 0,
          score: null,
          items: [
            {
              name: "Time",
              outcome: "open",
              credit: null,
              detail: "50 min counted so far (target 1h 30m, A needs 2h 30m), not counted yet",
            },
            {
              name: "Write the chapter 3 draft",
              outcome: "running",
              credit: null,
              detail: "Running, 1h 40m so far",
            },
          ],
        }
      : deepCategory(day, held);
    return {
      day,
      status: running ? "in_progress" : "graded",
      final: !running,
      score: held ? 89.9 : 80,
      letter: held ? "B+" : letter,
      formula: "deep_work",
      note: held
        ? "Held under an A: an A needs a deep work score of 90, which takes 2h 30m with strong reflections"
        : null,
      categories: [
        dw,
        { ...habitsCat, weight: running ? 0.54 : 0.35 },
        {
          key: "wake",
          label: "Getting up",
          weight: running ? 0.15 : 0.1,
          score: 100,
          items: [
            { name: "Got up", outcome: "completed", credit: 1, detail: "7:04 AM, 4 min after the alarm" },
          ],
        },
      ],
    };
  }),
};

// Year in grades: month_grades for any month (`day` is any day in it). This month is
// `grades` above; last month is graded from its 19th (as after a first install partway through a month) with a
// rest day on the 23rd; earlier months have nothing measured; a future month is refused as the
// Habit API refuses it. Invented letters, a fixed pattern.
export function gradesFor(day) {
  const key = String(day || today).slice(0, 7);
  if (key === today.slice(0, 7)) return grades;
  if (key > today.slice(0, 7)) throw new Error("future months cannot be graded");
  const [y, m] = key.split("-").map(Number);
  const len = new Date(y, m, 0).getDate();
  const prev = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1);
  const prevKey = `${prev.getFullYear()}-${pad(prev.getMonth() + 1)}`;
  const LET = ["B", "A", "C", "B", "A", "D", "B", "A", "B", "C", "F", "A"];
  const SCORE = { A: 93, B: 84, C: 75, D: 65, F: 52 };
  const days = Array.from({ length: len }, (_, i) => {
    const d = `${key}-${pad(i + 1)}`;
    if (key !== prevKey || i + 1 < 19)
      return { day: d, status: "not_measured", final: true, score: null, letter: null, categories: [] };
    if (i + 1 === 23)
      return { day: d, status: "rest", final: true, score: null, letter: null, categories: [] };
    const letter = LET[(i + 1 - 19) % LET.length];
    const done = { A: 9, B: 7, C: 5, D: 4, F: 2 }[letter];
    const items = Array.from({ length: 9 }, (_, j) => ({
      name: [
        "Read",
        "Stretch",
        "Water",
        "Walk",
        "Journal",
        "Vitamins",
        "Floss",
        "Plan tomorrow",
        "Lights out",
      ][j],
      outcome: j < done ? "completed" : "missed",
      credit: j < done ? 1 : 0,
      detail: j < done ? "Done" : "Missed",
    }));
    return {
      day: d,
      status: "graded",
      final: true,
      score: SCORE[letter],
      letter,
      formula: "habits",
      note: null,
      categories: [{ key: "habits", label: "Habits", weight: 1, score: Math.round((done / 9) * 100), items }],
    };
  });
  const finals = days.filter((x) => x.final && x.score != null).map((x) => x.score);
  const average = finals.length
    ? Math.round((finals.reduce((a, b) => a + b, 0) / finals.length) * 10) / 10
    : null;
  const letterFor = (n) =>
    n == null ? null : n >= 90 ? "A" : n >= 80 ? "B" : n >= 70 ? "C" : n >= 60 ? "D" : "F";
  return {
    month_start: `${key}-01`,
    month_end: `${key}-${pad(len)}`,
    current_day: today,
    days,
    graded_days: finals.length,
    average_score: average,
    average_letter: letterFor(average),
  };
}

export const week = {
  week_start: dayOffset(-3),
  week_end: dayOffset(3),
  current_day: today,
  is_current_week: true,
  habits_summary: { consistency_rate: 0.83 },
  previous_summary: { consistency_rate: 0.7 },
  habits: habits.map((h) => ({
    habit_id: h.id,
    name: h.name,
    eligible: 4,
    completed: 3,
    minimum_completed: 0,
    consistency_rate: 0.75,
  })),
  routines: [
    {
      name: "Wake up",
      days: 4,
      completed: 2,
      partial: 1,
      steps: [
        { name: "Stretch", done_days: 2, days: 4 },
        { name: "Make coffee", done_days: 4, days: 4 },
      ],
    },
  ],
  // A measured morning, one logged that evening, one with nothing, and today open.
  wake: {
    average_got_up: "07:09:00",
    average_minutes_after_planned: 9,
    measured_mornings: 1,
    planned_mornings: 3,
    on_time_grace_minutes: 10,
    days: [
      {
        wake_date: dayOffset(-3),
        planned_time: "07:00:00",
        got_up_at: at(23, 40, -3),
        got_up_source: "dashboard",
        minutes_after_planned: 1000,
        measured: false,
      },
      {
        wake_date: dayOffset(-2),
        planned_time: "07:00:00",
        got_up_at: null,
        minutes_after_planned: null,
        measured: false,
      },
      {
        wake_date: dayOffset(-1),
        planned_time: "07:00:00",
        got_up_at: at(7, 9, -1),
        got_up_source: "button",
        minutes_after_planned: 9,
        measured: true,
      },
      {
        wake_date: dayOffset(0),
        planned_time: "07:30:00",
        got_up_at: null,
        minutes_after_planned: null,
        measured: false,
      },
    ],
  },
};

export const events = [
  {
    calendar: "calendar.personal",
    summary: "Coffee with Sam",
    start: { dateTime: at(16, 0) },
    end: { dateTime: at(17, 0) },
    location: "Corner cafe",
  },
  {
    calendar: "calendar.personal",
    summary: "Dentist",
    start: { dateTime: at(9, 30, 2) },
    end: { dateTime: at(10, 30, 2) },
  },
  {
    calendar: "calendar.holidays",
    summary: "Public holiday",
    start: { date: dayOffset(4) },
    end: { date: dayOffset(5) },
  },
];

const s = (entity_id, state, attributes = {}) => [entity_id, { entity_id, state, attributes }];
// last_changed for entities that stopped answering, so the attention sheet shows "since <time>".
const agoIso = (min) => new Date(Date.now() - min * 60_000).toISOString();
const down = (entity_id, min) => [
  entity_id,
  { entity_id, state: "unavailable", attributes: {}, last_changed: agoIso(min) },
];
export const states = Object.fromEntries([
  s("sensor.bedroom_temperature", "70.5", { unit_of_measurement: "°F" }),
  s("sensor.bedroom_humidity", "42", { unit_of_measurement: "%" }),
  s("sensor.outside_temperature", "55", { unit_of_measurement: "°F" }),
  s("light.living_room", "on", { brightness: 180 }),
  s("light.floor_lamp", "off"),
  s("switch.fan", "off"),
  s("switch.tv", "off"),
  s("light.bedroom", "on", { brightness: 120 }),
  s("light.reading_lamp", "off"),
  s("cover.bedroom_blinds", "open", { current_position: 100 }),
  s("switch.space_heater", "off", { assumed_state: true }),
  s("switch.humidifier_pump", "off"),
  down("light.porch", 95),
  down("light.hallway", 40),
  s("scene.movie_night", "unknown"),
  s("scene.good_night", "unknown"),
  s("script.all_lights_off", "off"),
  ...["power", "up", "down", "left", "right", "ok"].map((k) => s(`button.tv_${k}`, "unknown")),
  s("sensor.server_status", "healthy"),
  s("binary_sensor.backup_current", "on"),
  s("sensor.attention_items", "2"),
  s("sensor.unavailable_devices", "2", { entities: ["light.porch", "light.hallway"] }),
  s("input_boolean.sol_focus", "off"),
  s("script.sol_focus_toggle", "off"),
  s("script.sol_focus_session", "off"),
  s("timer.sol_focus", "idle"),
  s("input_datetime.sol_bedtime", "unknown"),
  s("script.sol_wake_up", "off"),
  s("script.sol_wake_snooze", "off"),
  s("input_number.sol_wake_snooze_minutes", "9", { min: 1, max: 30, step: 1, unit_of_measurement: "min" }),
  s("input_number.sol_wake_sunrise_minutes", "10", { min: 0, max: 15, step: 1, unit_of_measurement: "min" }),
  s("input_number.sol_wake_sunrise_brightness", "80", {
    min: 1,
    max: 100,
    step: 1,
    unit_of_measurement: "%",
  }),
  s("input_number.sol_wake_color_temp_kelvin", "3000", {
    min: 2700,
    max: 6500,
    step: 100,
    unit_of_measurement: "K",
  }),
  s("calendar.personal", "off", { friendly_name: "Personal", supported_features: 1 }),
  s("calendar.holidays", "off", { friendly_name: "Holidays", supported_features: 0 }),
]);

// The panel's `config:` in the preview: the example home above, with the optional parts (scenes, a
// TV remote, a System card, needs-attention sensors) that the app's defaults leave out.
export const config = {
  climate: [
    { name: "Bedroom", temperature: "sensor.bedroom_temperature", humidity: "sensor.bedroom_humidity" },
    { name: "Outside", temperature: "sensor.outside_temperature" },
  ],
  quick_actions: [
    { name: "Movie night", entity: "scene.movie_night", icon: "mdi:movie-open", when: "evening" },
    { name: "Good night", entity: "scene.good_night", icon: "mdi:weather-night", when: "evening" },
    { mode: "input_boolean.sol_focus" },
    { name: "All lights off", entity: "script.all_lights_off", icon: "mdi:lightbulb-group-off" },
  ],
  rooms: [
    {
      name: "Living room",
      pin: true,
      entities: [
        { entity: "light.living_room", name: "Lights" },
        { entity: "light.floor_lamp", name: "Floor lamp" },
        { entity: "switch.fan", name: "Fan" },
        { entity: "switch.tv", name: "TV" },
        { sheet: "remote", name: "TV remote", icon: "mdi:remote-tv" },
      ],
    },
    {
      name: "Bedroom",
      entities: [
        { entity: "light.bedroom", name: "Lamp" },
        { entity: "light.reading_lamp", name: "Reading lamp" },
        { entity: "cover.bedroom_blinds", name: "Blinds" },
        { entity: "switch.space_heater", name: "Space heater", confirm: true },
        { entity: "switch.humidifier_pump", name: "Humidifier pump", confirm: true, no_undo: true },
      ],
    },
    {
      name: "Outside",
      collapsed: true,
      entities: [
        { entity: "light.porch", name: "Porch" },
        { entity: "light.hallway", name: "Hallway" },
      ],
    },
  ],
  remote: {
    name: "TV remote",
    state: "switch.tv",
    power: "button.tv_power",
    up: "button.tv_up",
    down: "button.tv_down",
    left: "button.tv_left",
    right: "button.tv_right",
    ok: "button.tv_ok",
  },
  system: [
    { entity: "sensor.server_status", name: "Server" },
    { entity: "binary_sensor.backup_current", name: "Backup" },
  ],
  attention_entity: "sensor.attention_items",
  attention_sources: [
    { entity: "sensor.unavailable_devices", label: "Not responding" },
    { entity: "sensor.available_updates", label: "Updates available" },
  ],
  critical: [{ entity: "binary_sensor.backup_current", bad: "off", label: "The backup is overdue" }],
  // Year in grades starts last month.
  grades_from: new Date(new Date().getFullYear(), new Date().getMonth() - 1, 15)
    .toLocaleDateString("en-CA")
    .slice(0, 7),
};

// Home Assistant's sun.sun, built around "now" so each preview flag shows its theme whatever the
// clock says: "day" (midday, light), "dusk" (30 minutes after sunset, still light) or "night"
// (3 AM style, dark). The app is light from sunrise until 90 minutes after sunset.
export const sunState = (mode) => {
  const t = (min) => new Date(Date.now() + min * 60_000).toISOString();
  const attrs = {
    day: { next_setting: t(6 * 60), next_rising: t(18 * 60) },
    dusk: { next_setting: t(24 * 60 - 30), next_rising: t(11 * 60) },
    night: { next_setting: t(15 * 60), next_rising: t(3 * 60 + 30) },
  }[mode];
  return {
    entity_id: "sun.sun",
    state: mode === "day" ? "above_horizon" : "below_horizon",
    attributes: { ...attrs, friendly_name: "Sun" },
  };
};

// ?busy: a full day. 19 attention items, 3 foods and 2 voice notes to
// review, 9 habits (some overdue, some later), 6 tasks (2 focus, one of them due tomorrow at 9 PM,
// 2 overdue, 2 today, one high priority), 2 events later today and 1 assignment due today. Times follow the clock, so some
// habits are overdue and some later whenever the preview is opened (late at night, the later
// ones bunch up at 11:50 PM).
const clock = (mins) => {
  const d = new Date(Date.now() + mins * 60_000);
  const base = new Date();
  // Keep every time on today's habit day (4 AM to 11:50 PM).
  if (d.getDate() !== base.getDate() || d.getHours() < 4) return mins < 0 ? "04:05:00" : "23:50:00";
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
};
const later = (mins) => {
  const d = new Date(Date.now() + mins * 60_000);
  const end = new Date();
  end.setHours(23, 50, 0, 0);
  return (d > end ? end : d).toISOString();
};
const busyHabits = [
  habit(11, "Take vitamins", "Health", clock(-180)),
  habit(12, "Morning walk", "Morning", clock(-150), {
    habit_type: "duration",
    target_value: "20",
    target_unit: "minutes",
    minimum_value: "5",
    minimum_unit: "minutes",
    allow_minimum_consistency: true,
  }),
  habit(13, "Drink water", "Health", clock(-90)),
  habit(14, "Stretch break", "Health", clock(-5)),
  habit(15, "Inbox zero", "Work", clock(120)),
  habit(16, "Read", "Learning", clock(240), {
    habit_type: "quantity",
    target_value: "10",
    target_unit: "pages",
  }),
  habit(17, "Plan tomorrow", "Evening", clock(300)),
  habit(18, "Journal", "Evening", null),
  habit(19, "Make the bed", "Morning", clock(-240)),
];
const busyStatus = [
  "pending",
  "pending",
  "missed",
  "pending",
  "pending",
  "pending",
  "pending",
  "pending",
  "completed",
];
const busyTasks = {
  focusA: {
    id: 601,
    title: "Finish the budget sheet",
    project_title: "Inbox",
    due_date: null,
    priority: 2,
    repeats: false,
    done: false,
    url: null,
  },
  // Due tomorrow and focused: in Up next (focus) and never again on the evening Tomorrow card.
  focusB: {
    id: 602,
    title: "Book the car service",
    project_title: "Home",
    due_date: dayOffset(1),
    priority: 0,
    repeats: false,
    done: false,
    url: null,
  },
  over1: {
    id: 603,
    title: "Return the package",
    project_title: "Inbox",
    due_date: dayOffset(-2),
    priority: 3,
    repeats: false,
    done: false,
    url: null,
  },
  over2: {
    id: 604,
    title: "Reply to the landlord",
    project_title: "Home",
    due_date: dayOffset(-1),
    priority: 0,
    repeats: false,
    done: false,
    url: null,
  },
  today1: {
    id: 605,
    title: "Pick up prescriptions",
    project_title: "Inbox",
    due_date: today,
    priority: 0,
    repeats: false,
    done: false,
    url: null,
  },
  today2: {
    id: 606,
    title: "Water the plants",
    project_title: "Home",
    due_date: today,
    priority: 0,
    repeats: true,
    done: false,
    url: null,
  },
};
const voiceNote = (n, text, mins) => ({
  id: id(700 + n),
  captured_at: at(9, mins),
  status: "review_required",
  attempt_count: 1,
  transcript: text,
  proposals: [
    {
      kind: "task",
      title: text.replace(/^Remind me to /, ""),
      due_date: dayOffset(1),
      state: "needs_review",
    },
  ],
});
const foodCheck = (n, spoken, name, quantity, unit) => ({
  entry_id: id(800 + n),
  index: 0,
  habit_day: today,
  meal_type: "lunch",
  spoken,
  state: "needs_review",
  state_reason: "how much?",
  match: { name, brand: null },
  quantity,
  unit,
  candidates: [],
});

export const busy = {
  dashboard: {
    ...dashboard,
    today: busyHabits.map((h, i) => ({
      habit: h,
      occurrence: occurrence(h, busyStatus[i], 20 + i),
      recovery_suggested: i === 2,
    })),
    habits: busyHabits,
    food_review: [
      foodCheck(1, "a bowl of rice", "White rice", 1, "bowl"),
      foodCheck(2, "some chicken", "Chicken breast", 150, "g"),
      foodCheck(3, "a latte", "Latte", 1, "cup"),
    ],
    inbox: [
      voiceNote(1, "Remind me to call the plumber", 5),
      voiceNote(2, "Remind me to email the professor", 40),
    ],
    school: {
      configured: true,
      error: null,
      last_success_at: new Date().toISOString(),
      upcoming: [
        {
          title: "Lab report 3",
          course: "BIO 101",
          due_at: later(330),
          url: "https://canvas.example.edu/courses/2/assignments/2001",
          task_id: 701,
          done: false,
        },
        {
          title: "Essay 2",
          course: "ENG 102",
          due_at: new Date(Date.now() + 2.2 * 864e5).toISOString(),
          url: "https://canvas.example.edu/courses/1/assignments/1001",
          task_id: 502,
          done: false,
        },
      ],
    },
    tasks: {
      connected: true,
      error: null,
      today,
      projects: [
        { id: 1, title: "Inbox" },
        { id: 2, title: "Home" },
      ],
      focus_limit: 3,
      focus: [
        {
          task_id: 601,
          title: busyTasks.focusA.title,
          project_title: "Inbox",
          due_at: null,
          done: false,
          url: null,
        },
        {
          task_id: 602,
          title: busyTasks.focusB.title,
          project_title: "Home",
          due_at: at(21, 0, 1),
          done: false,
          url: null,
        },
      ],
      groups: {
        overdue: [busyTasks.over1, busyTasks.over2],
        today: [busyTasks.today1, busyTasks.today2],
        upcoming: [busyTasks.focusB],
        later: [],
        no_date: [busyTasks.focusA],
      },
    },
  },
  events: [
    {
      calendar: "calendar.personal",
      summary: "Team call",
      start: { dateTime: later(150) },
      end: { dateTime: later(180) },
    },
    {
      calendar: "calendar.personal",
      summary: "Dinner with Alex",
      start: { dateTime: later(270) },
      end: { dateTime: later(360) },
      location: "Luigi's",
    },
    {
      calendar: "calendar.holidays",
      summary: "Public holiday",
      start: { date: dayOffset(4) },
      end: { date: dayOffset(5) },
    },
  ],
  states: {
    ...states,
    ...Object.fromEntries([
      s("sensor.attention_items", "19"),
      s("sensor.unavailable_devices", "13", {
        entities: Array.from({ length: 13 }, (_, i) => `sensor.example_device_${i + 1}`),
      }),
      ...Array.from({ length: 13 }, (_, i) => down(`sensor.example_device_${i + 1}`, 20 + i * 7)),
      s("sensor.available_updates", "6", {
        entities: Array.from({ length: 6 }, (_, i) => `update.example_addon_${i + 1}`),
      }),
    ]),
  },
};
