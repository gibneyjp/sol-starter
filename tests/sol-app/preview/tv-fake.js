// The preview's travel mode (sol_habits/travel, travel_set, travel_clear). `dashboard` is the
// fixture, changed as the backend changes it: while travel mode is on, habits that are not kept
// come as skipped, no routine applies and no alarm is planned.
export function createTvFake({ dashboard, on = false }) {
  const today = dashboard.habit_day.current_day;
  const before = {
    routines: dashboard.routines,
    wake: dashboard.wake,
    status: new Map(dashboard.today.map((x) => [x.habit.id, x.occurrence.status])),
  };
  let state = { active: false, start_day: null, end_day: null, habit_ids: [], periods: [] };
  dashboard.habit_day = {
    ...dashboard.habit_day,
    features: [...(dashboard.habit_day.features || []), "travel"],
  };
  const apply = () => {
    const kept = new Set(state.habit_ids);
    for (const x of dashboard.today)
      x.occurrence = {
        ...x.occurrence,
        status:
          state.active && !kept.has(x.habit.id) ? "skipped" : before.status.get(x.habit.id) || "pending",
      };
    dashboard.routines = state.active ? [] : before.routines;
    dashboard.wake = state.active ? { ...before.wake, next: null, upcoming: [] } : before.wake;
  };
  const set = (ids, start) => {
    const period = { start_day: start || state.start_day || today, end_day: null, habit_ids: [...ids] };
    state = { active: true, ...period, periods: [period, ...state.periods.filter((p) => p.end_day)] };
    apply();
  };
  if (on) set(dashboard.habits.slice(0, 2).map((h) => h.id));
  return {
    handle(msg) {
      if (msg.type === "sol_habits/travel_set") set(msg.habit_ids, msg.start_day);
      if (msg.type === "sol_habits/travel_clear") {
        state = {
          active: false,
          start_day: null,
          end_day: null,
          habit_ids: [],
          periods: state.periods.map((p) => (p.end_day ? p : { ...p, end_day: today })),
        };
        apply();
      }
      return structuredClone(state);
    },
  };
}
