// Shared constants, default configuration and small helpers.

export const SOL_APP_VERSION = "0.1.0";
// The cold open's timing marks: milliseconds since
// the page's navigation start (performance.now(), which in Home Assistant's own page includes its
// frontend's start), each written once. The loader writes `loader`, `checked` and `imported`
// into the same object; the panel adds the rest (panel/index.js). Shown on Today's last line
// while /sol?perf is on, and kept in localStorage "sol-app:perf-last".
export const SOL_PERF = (globalThis.__solPerf ||= {});
export const solPerfMark = (name, extra = null) => {
  if (SOL_PERF[name] != null || typeof performance === "undefined") return false;
  SOL_PERF[name] = performance.now();
  if (extra) Object.assign(SOL_PERF, extra);
  return true;
};
// This file is the first in the bundle: the bundle starts to run here.
solPerfMark("evaluate");
// The panel's own width (Home Assistant's sidebar excluded) from which the desktop layout is
// used (panel/index.js _watchLayout). Below it every screen is the phone layout.
export const SOL_DESKTOP_MIN = 900;
export const REFRESH_MS = 60_000;
// How long a toast's Undo stays up (7 s), and how long a task ticked on Plan → Tasks
// stays in its list, shown done, before it slides out (into Completed). The same 7 s, so the row
// goes when its Undo does.
export const UNDO_MS = 7000;
export const TASK_DONE_HIDE_MS = UNDO_MS;
export const LONG_PRESS_MS = 450;
export const SWIPE_PX = 80;
// A sideways swipe that starts this close to a page's left edge (past the 24 px
// Home Assistant keeps) is Back on any page that has a Back, never a row's or a card's own
// gesture; one starting further in keeps the row's. panel/nav.js _backEdge decides it.
export const BACK_EDGE_PX = 48;
// After a tap closes a sheet, finger clicks are dropped for this long, so the second tap of a
// quick double tap can't press what was under the sheet (panel/index.js _ghostClick). A
// deliberate tap comes later than this. 500 (a 450 ms double tap still fell through).
export const SHEET_GHOST_MS = 500;
// A finger click this soon after the last one, this close to it, that lands on a
// DIFFERENT control (one that slid or was drawn under the finger) is dropped
// (panel/index.js _swapClick). The same control tapped again always acts.
export const TAP_SWAP_MS = 500;
export const TAP_SWAP_PX = 24;
// The status dock's offline line (and "Can't reach Sol" for a lost connection)
// shows only once the connection has been down this long, so Home Assistant's reconnect each time
// the app comes to the front never flashes it (panel/index.js _staleStrip).
export const OFFLINE_LINE_MS = 2000;
// Fix 5: the status dock takes every tap that lands on it and does nothing with it. For
// this long after it disappears or shrinks, a finger tap inside the box it left is dropped, so a
// tap aimed at the line never lands on the control that was under it (panel/index.js _ghostClick).
export const DOCK_GHOST_MS = 600;
// Light from sunrise until this many minutes after sunset, dark from then until the next sunrise.
export const DARK_AFTER_SUNSET_MIN = 90;
// The Sticker Book fonts, self-hosted in homeassistant/www/fonts (Home Assistant serves that
// folder at /local/fonts/). Registered on the document once by panel/index.js (registerSolFonts).
export const FONT_FREDOKA_URL = "/local/fonts/fredoka-latin.woff2";
export const FONT_NUNITO_URL = "/local/fonts/nunito-latin.woff2";

// What the app shows of your home. Every key can be replaced in the panel's `config:`
// (homeassistant/packages/sol_app.yaml); a key given there replaces the whole default below it.
// Lists that are empty and parts that are null are simply not drawn.
export const DEFAULT_CONFIG = {
  // Grams a day, used when the food app sets no fiber goal.
  fiber_goal: 30,
  // Thermometers. `name` matches a room's name to show it in that room's header. One named "Bed…"
  // is the one on Today and in Last night; one named "Outside" is read out in the morning.
  climate: [
    { name: "Bedroom", temperature: "sensor.bedroom_temperature", humidity: "sensor.bedroom_humidity" },
  ],
  // Home's row of scene chips: { name, entity, icon, when } with a script or scene. `when` ("morning"
  // or "evening") moves it to the front at that time of day. { mode: "<entity>" } shows an entry of
  // `modes` as a chip.
  quick_actions: [],
  // Rooms and their tiles. `pin: true` lists a room above Scenes; `collapsed: true` starts it folded
  // on every app open (unfolding lasts for the session). On an entity: `confirm: true` asks before
  // switching it, and `no_undo: true` lets the room's "All off" turn it off but never lets Undo or a
  // Retry turn it back on (a pump or a pet feeder must not restart on its own). An entry with
  // `sheet: "remote"` instead of `entity` is a tile that opens the remote below.
  rooms: [
    {
      name: "Living room",
      pin: true,
      entities: [
        { entity: "light.living_room", name: "Lights" },
        { entity: "switch.fan", name: "Fan" },
      ],
    },
    {
      name: "Bedroom",
      entities: [
        { entity: "light.bedroom", name: "Lamp" },
        { entity: "cover.bedroom_blinds", name: "Blinds" },
      ],
    },
  ],
  // An on-screen remote made of `button` entities (a TV on an infrared blaster, say):
  // { name, state, power, up, down, left, right, ok }. `state` is the device's power entity: while it
  // is on, the remote's tile is drawn in its "on" look.
  remote: null,
  // Home's System card: { entity, name } rows, for a server's sensors.
  system: [],
  // A sensor whose state is the number on the bell, and entities whose `entities` attribute lists
  // what it is made of: { entity, label }.
  attention_entity: null,
  attention_sources: [],
  // { entity, bad, label }: while the entity's state is `bad`, a banner shows `label`.
  critical: [],
  // The wake alarm (packages/sol_wake.yaml). While any of these scripts runs, Today shows I'm up and
  // Snooze. `on_stop` is an optional script both of them run, for anything else an alarm of yours
  // switches on. I'm up also ticks this step of this routine.
  wake: {
    running: ["script.sol_wake_up", "script.sol_wake_snooze"],
    snoozing: "script.sol_wake_snooze",
    snooze_minutes: "input_number.sol_wake_snooze_minutes",
    on_stop: null,
    dismiss_routine: "Wake up",
    dismiss_step: "Get out of bed",
    // The sliders on the Wake page.
    settings: [
      {
        entity: "input_number.sol_wake_sunrise_minutes",
        name: "Sunrise length",
        note: "How long the light takes to rise before the wake time.",
      },
      { entity: "input_number.sol_wake_sunrise_brightness", name: "Brightness at wake time" },
      {
        entity: "input_number.sol_wake_color_temp_kelvin",
        name: "Light warmth",
        note: "Lower is warmer and more orange.",
      },
      { entity: "input_number.sol_wake_snooze_minutes", name: "Snooze length" },
    ],
  },
  // Calendars come from Home Assistant's calendar entities (for example the Google Calendar
  // integration). Leave include empty for all of them; create_in picks where new events go.
  calendar: { include: [], create_in: null },
  // A guided stretch routine run by Home Assistant, shown on Today while it runs:
  // { active, step, hint, next, progress, timer, stop }, all entity ids.
  stretch: null,
  // Switches for how the house behaves, shown as tiles on Home: { entity, name, icon, note, action,
  // readonly }. `action` is a script to run instead of switching the entity. A binary_sensor with
  // "door" in its id also counts its openings in Last night.
  modes: [
    {
      entity: "input_boolean.sol_focus",
      name: "Focus mode",
      icon: "mdi:target",
      action: "script.sol_focus_toggle",
      sheet: "focus",
    },
  ],
  // Focus sessions (packages/sol_app.yaml): the timer that ends them and the script that starts one.
  // Without `start`, focus mode is a plain switch.
  focus: {
    mode: "input_boolean.sol_focus",
    timer: "timer.sol_focus",
    start: "script.sol_focus_session",
    minutes: [25, 50, 90],
  },
  // Set by Done for tonight; the morning's Last night card starts from it.
  bedtime: "input_datetime.sol_bedtime",
  // Hours of sleep to aim for; Today's evening card shows the bedtime this gives before the alarm.
  sleep_hours: 8,
  // Scripts offered at the end of Shut down the day: { name, entity, icon }.
  wind_down: [],
  // The first month with grades ("YYYY-MM"), where Year in grades starts. Without it: last January.
  grades_from: null,
};

// Four tabs around a raised centre Capture button (rendered between Manage and Progress). Plan opens
// on a dashboard with the Today card and has four sub-pages on its own bar (PLAN_PAGES), plus two
// pages reached from the dashboard: "today" and "wake". Manage is one page, Money (panel/manage.js).
// Progress opens on its own dashboard with Grades, Food and Gym pages (PROGRESS_PAGES).
export const TABS = [
  { id: "plan", label: "Plan", icon: "mdi:format-list-checks" },
  { id: "manage", label: "Manage", icon: "mdi:wallet-outline" },
  { id: "progress", label: "Progress", icon: "mdi:chart-donut" },
  { id: "home", label: "Home", icon: "mdi:home-variant" },
];

// Plan's sub-pages in the order of the Plan sub-bar, each with its sticker colour. The
// dashboard ("dash") is Plan with none of them selected; "wake" is the wake schedule page, reached
// from the dashboard and from Routines.
export const PLAN_PAGES = [
  { id: "routines", label: "Routines", colour: "sky" },
  { id: "habits", label: "Habits", colour: "mint" },
  { id: "tasks", label: "Tasks", colour: "sun" },
  { id: "gym", label: "Gym", colour: "pink" },
];

// Progress's sub-pages (sub-bar order), built like Plan's. Progress opens on a dashboard ("dash")
// with none selected. Week in review is a page of its own that opens over Progress
// (panel/insights.js _progressGo, _jumpTo). The Gym page is Gym Explorer (panel/gym-explorer.js
// _renderGymExplorer).
export const PROGRESS_PAGES = [
  { id: "grades", label: "Grades", colour: "grape" },
  { id: "food", label: "Food", colour: "sun" },
  { id: "gym", label: "Gym", colour: "pink" },
];

// The main tabs that have a dashboard and sub-pages on the second bar (panel/nav.js _syncBars).
export const SUB_PAGES = { plan: PLAN_PAGES, progress: PROGRESS_PAGES };

// Travel mode (panel/travel.js): the pages that do not exist while it is on. The sub-bars, the
// dashboards' tiles, Find and old links all read this one list (logic.js travelHides, subView).
export const TRAVEL_HIDDEN = { plan: ["routines", "wake"] };

// Short names for pages under a tab (links inside the app, saved preferences) and where they live. A
// link to "today" opens Plan's Today page; a saved "today" tab opens Plan's dashboard (the
// constructor uses only the alias's tab).
export const TAB_ALIASES = {
  today: { tab: "plan", view: "today" },
  habits: { tab: "plan", view: "habits" },
  routines: { tab: "plan", view: "routines" },
  tasks: { tab: "plan", view: "tasks" },
  gym: { tab: "plan", view: "gym" },
  wake: { tab: "plan", view: "wake" },
  insights: { tab: "progress" },
};

// The small round icon on a "Needs attention" row, by the entity's domain.
export const DOMAIN_ICONS = {
  light: "mdi:lightbulb-outline",
  switch: "mdi:toggle-switch-outline",
  sensor: "mdi:gauge",
  binary_sensor: "mdi:checkbox-blank-circle-outline",
  fan: "mdi:fan",
  cover: "mdi:window-shutter",
  climate: "mdi:thermostat",
  media_player: "mdi:speaker",
  update: "mdi:package-up",
  button: "mdi:gesture-tap-button",
  script: "mdi:script-text-outline",
  automation: "mdi:robot-outline",
  camera: "mdi:cctv",
  device_tracker: "mdi:cellphone",
  input_boolean: "mdi:toggle-switch-outline",
};
export const DOMAIN_ICON_DEFAULT = "mdi:help-circle-outline";

export const TOGGLE_DOMAINS = new Set([
  "light",
  "switch",
  "fan",
  "input_boolean",
  "cover",
  "media_player",
  "climate",
]);
export const DONE_STATUSES = new Set(["completed", "minimum_completed"]);
// "missed" stays open: Sol Habits still counts a missed habit if it is done later the same day.
export const CLOSED_STATUSES = new Set(["completed", "minimum_completed", "skipped", "canceled"]);
export const MEALS = ["breakfast", "lunch", "dinner", "snacks"];
// Deep work: the reflection scales' anchors, kept word for word.
// Index 0 is the rating 1.
export const DW_FOCUS = [
  "Distracted most of the time",
  "Often pulled away",
  "Solid, normal focus",
  "Locked in, a few slips",
  "Best focus this month",
];
export const DW_PRODUCTIVITY = [
  "Got almost nothing done",
  "Less than planned",
  "A normal session's output",
  "More than usual",
  "One of my most productive sessions",
];
export const DW_MET = [
  ["yes", "Yes"],
  ["partly", "Partly"],
  ["no", "No"],
];

export const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

export const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export const pct = (part, whole) => (whole > 0 ? Math.max(0, Math.min(1, part / whole)) : 0);
