// Week in review in the preview: answers `sol_habits/weekly_review` and
// `sol_habits/month_grades` when the app sends a `day`, the way the Habit API does (weeks Monday
// to Sunday in habit days, app/services/review.py; a month's days, app/services/grades.py), with
// invented numbers. Without a `day`, and for the current month, the preview's own fixtures answer
// as before, so every older screen and demo sees the same data.
//
//   createWrFake({ week, grades, today })
//     week, grades  the fixtures' weekly_review and month_grades answers (the habit list and the
//                   current month come from them)
//     today         the habit day, "YYYY-MM-DD"
//   .weekly(day)    a weekly_review answer for the week holding `day`
//   .grades(day)    a month_grades answer for the month holding `day`
//   .foodWeek(day)  a food_week answer for the week holding `day` (app/services/meals.py
//                   food_week): food logged on most days, about 4 in 5, with invented totals

const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const add = (day, n) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d);
};
const monday = (day) => add(day, -((new Date(`${day}T12:00:00`).getDay() + 6) % 7));
const LETTER = (s) => (s >= 90 ? "A" : s >= 80 ? "B" : s >= 70 ? "C" : s >= 60 ? "D" : "F");
// A steady invented score per day (the same day always scores the same).
const scoreOf = (day) => {
  const n = Number(day.slice(8)) + Number(day.slice(5, 7)) * 7;
  return [92, 84, 71, 88, 79, 95, 82, 66, 90, 86][n % 10];
};

export function createWrFake({ week, grades, today }) {
  const habits = week.habits || [];
  const summary = (start, factor) => {
    const days = [...Array(7).keys()].map((i) => add(start, i)).filter((d) => d <= today).length;
    const eligible = habits.length * days;
    const kept = Math.round(eligible * factor);
    return {
      start_date: start,
      end_date: add(start, 6),
      scheduled: habits.length * 7,
      eligible,
      completed: kept,
      minimum_completed: 0,
      missed: eligible - kept,
      skipped: 0,
      completion_rate: eligible ? kept / eligible : 0,
      consistency_rate: eligible ? kept / eligible : 0,
    };
  };
  return {
    weekly(day) {
      const start = monday(day);
      const shift = Math.round(
        (new Date(`${monday(today)}T12:00:00`) - new Date(`${start}T12:00:00`)) / (7 * 864e5),
      );
      const factor = [0.78, 0.66, 0.84, 0.59][shift % 4];
      const days = [...Array(7).keys()].map((i) => add(start, i)).filter((d) => d <= today).length;
      return {
        week_start: start,
        week_end: add(start, 6),
        current_day: today,
        is_current_week: start <= today && today <= add(start, 6),
        habits_summary: summary(start, factor),
        previous_summary: summary(add(start, -7), [0.78, 0.66, 0.84, 0.59][(shift + 1) % 4]),
        habits: habits.map((h, i) => {
          const rate = Math.max(0, Math.min(1, factor + [0.2, 0.1, -0.05, -0.3, 0.15][i % 5]));
          const kept = Math.round(rate * days);
          return {
            ...h,
            category: "health",
            scheduled: 7,
            eligible: days,
            completed: kept,
            minimum_completed: 0,
            skipped: 0,
            missed: days - kept,
            consistency_rate: days ? kept / days : 0,
          };
        }),
        routines: (week.routines || []).map((r) => ({
          ...r,
          routine_id: "00000000-0000-4000-8000-000000000777",
          days,
          completed: Math.max(0, days - 2),
          partial: Math.min(1, days),
          not_recorded: days > 3 ? 1 : 0,
          today_open: false,
        })),
        wake: week.wake,
      };
    },
    grades(day) {
      const first = `${day.slice(0, 7)}-01`;
      if (first === grades.month_start) return grades;
      const [y, m] = [Number(day.slice(0, 4)), Number(day.slice(5, 7))];
      const length = new Date(y, m, 0).getDate();
      const days = [...Array(length).keys()].map((i) => {
        const d = `${day.slice(0, 7)}-${pad(i + 1)}`;
        if (d >= today)
          return {
            day: d,
            status: d === today ? "in_progress" : "future",
            final: false,
            score: null,
            letter: null,
            categories: [],
          };
        const score = scoreOf(d);
        // Invented category scores around the day's score, so What moved the grade
        // has a week before to compare with.
        const cap = (x) => Math.max(0, Math.min(100, Math.round(x)));
        const cat = (key, label, weight, sc) => ({ key, label, weight, score: cap(sc), items: [] });
        const categories = [
          cat("deep_work", "Deep work", 0.35, score - 15),
          cat("habits", "Habits", 0.35, score + 8),
          cat("routines", "Routines", 0.2, score + 7),
          cat("wake", "Getting up", 0.1, score + 6),
        ];
        return {
          day: d,
          status: "graded",
          final: true,
          score,
          letter: LETTER(score),
          formula: "deep_work",
          note: null,
          categories,
        };
      });
      const graded = days.filter((d) => d.final);
      const avg = graded.length ? graded.reduce((t, d) => t + d.score, 0) / graded.length : null;
      return {
        month_start: first,
        month_end: `${day.slice(0, 7)}-${pad(length)}`,
        current_day: today,
        days,
        graded_days: graded.length,
        average_score: avg,
        average_letter: avg == null ? null : LETTER(avg),
      };
    },
    foodWeek(day) {
      const goals = { calories: 2200, protein: 160 };
      const week = (start) =>
        [...Array(7).keys()].map((i) => {
          const d = add(start, i);
          const s = scoreOf(d);
          const logged = d <= today && s !== 71 && s !== 66;
          return {
            day: d,
            logged,
            complete: d < today,
            calories: logged ? 1500 + s * 8 : 0,
            protein: logged ? Math.round(s * 1.8) : 0,
          };
        });
      const sum = (days) => {
        const c = days.filter((x) => x.logged && x.complete);
        const n = c.length;
        return {
          days: days.filter((x) => x.complete).length,
          logged_days: n,
          protein_met_days: c.filter((x) => x.protein >= goals.protein).length,
          calories_in_band_days: c.filter(
            (x) => Math.abs(x.calories - goals.calories) <= goals.calories * 0.1,
          ).length,
          average_protein: n ? Math.round((c.reduce((t, x) => t + x.protein, 0) / n) * 10) / 10 : null,
          average_calories: n ? Math.round(c.reduce((t, x) => t + x.calories, 0) / n) : null,
        };
      };
      const start = monday(day);
      const days = week(start);
      return {
        start,
        end: add(start, 6),
        available: true,
        reason: null,
        goals,
        calorie_band: 0.1,
        days,
        summary: sum(days),
        previous: { start: add(start, -7), summary: sum(week(add(start, -7))) },
      };
    },
  };
}
