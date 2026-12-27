// An in-memory stand-in for sol_habits/finance_analytics, for the preview only. The
// real command is in the Habit API (app/services/finance_analytics.py, reading Sure) and the
// sol_habits integration; tests/sol-app/finance-contract.test.mjs keeps this fake and the real
// answers the same shape.
//
//   createFaFake({ mode, today })
//     mode   "" (about four months of invented spending), "thin" (history starts this month: no
//            full month, estimated limits), "off" (Sure not connected), "down" (Sure unreachable,
//            nothing cached), "stale" (Sure unreachable, the numbers from 20 minutes ago),
//            "empty" (connected, no spending yet)
//     today  an ISO day to pin the dates (default: today)
//   .handle(msg) answers sol_habits/finance_analytics, or throws { code, message } like Home
//   Assistant.
//
// Every amount, payee and date is invented; the aggregation mirrors the API's so the figures add up.

export const FA_COMMAND_KEYS = ["months", "refresh"];

const CATS = [
  { key: "c-groc", name: "Groceries", color: "#407706" },
  { key: "c-shop", name: "Shopping", color: "#3b82f6" },
  { key: "c-food", name: "Food & Drink", color: "#f97316", subs: ["Restaurants", "Coffee"] },
  { key: "c-tran", name: "Transportation", color: "#0ea5e9" },
  { key: "c-ent", name: "Entertainment", color: "#a855f7" },
  { key: "c-misc", name: "Miscellaneous", color: "#737373" },
  { key: "c-heal", name: "Healthcare", color: "#4da568" },
  { key: "c-trav", name: "Travel", color: "#2563eb" },
  { key: "c-serv", name: "Services", color: "#6471eb" },
];
const PAYEES = {
  "c-groc": ["Corner Market", "Green Grocer", "Value Foods"],
  "c-shop": ["Homeware Co", "Online Store", "Outlet Shop"],
  "c-food": ["Noodle Bar", "Daily Grind Coffee", "Taco Stand"],
  "c-tran": ["City Transit", "Fuel Stop", "Ride Share"],
  "c-ent": ["Cinema One", "Game Store", "Book Nook"],
  "c-misc": ["Payment app", "Post Office"],
  "c-heal": ["Main St Pharmacy", "Family Clinic"],
  "c-trav": ["Regional Rail", "Budget Air"],
  "c-serv": ["Barber Shop"],
};
// Typical dollars a month per category, the chance of a purchase on a given day.
const PLAN = {
  "c-groc": [310, 0.24],
  "c-shop": [180, 0.15],
  "c-food": [150, 0.22],
  "c-tran": [95, 0.12],
  "c-ent": [40, 0.08],
  "c-misc": [35, 0.07],
  "c-heal": [45, 0.03],
  "c-trav": [120, 0.01],
  "c-serv": [25, 0.03],
};

// A small seeded generator so the preview shows the same numbers on every load.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const day = (s) => new Date(`${s}T12:00:00`);
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
const monthKey = (d) => iso(d).slice(0, 7);
const monthStart = (d) => new Date(d.getFullYear(), d.getMonth(), 1, 12);
const nextMonth = (d) => new Date(d.getFullYear(), d.getMonth() + 1, 1, 12);
const weekStart = (d) => addDays(d, -((d.getDay() + 6) % 7));
const median = (v) => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const ceilTo = (cents, dollars) => (cents > 0 ? Math.ceil(cents / (dollars * 100)) * dollars * 100 : 0);
const pyRound = (v) => (v == null ? null : Math.round(v));

function invent(todayIso, historyFrom) {
  const r = rng(20261211);
  const today = day(todayIso);
  const rows = [];
  for (let d = day(historyFrom); d <= today; d = addDays(d, 1)) {
    for (const [key, [monthly, chance]] of Object.entries(PLAN)) {
      if (r() >= chance) continue;
      const each = (monthly / (chance * 30.4)) * (0.5 + r());
      const cat = CATS.find((c) => c.key === key);
      const sub = cat.subs ? cat.subs[Math.floor(r() * cat.subs.length)] : null;
      const names = PAYEES[key];
      rows.push({
        date: iso(d),
        cents: Math.max(150, Math.round(each * 100)),
        key,
        sub,
        payee: names[Math.floor(r() * names.length)],
      });
    }
    // A friend paying back now and then lowers Miscellaneous.
    if (r() < 0.03)
      rows.push({
        date: iso(d),
        cents: -Math.round((10 + r() * 30) * 100),
        key: "c-misc",
        sub: null,
        payee: "Payment app",
      });
    // Pay twice a month, and some freelance work now and then.
    if (d.getDate() === 1 || d.getDate() === 15)
      rows.push({ date: iso(d), cents: -187500, income: "Paycheck" });
    if (d.getDay() === 5 && r() < 0.3)
      rows.push({ date: iso(d), cents: -Math.round((90 + r() * 80) * 100), income: "Freelance" });
  }
  rows.push({ date: iso(addDays(day(historyFrom), 9)), cents: -20000, unplaced: "Cash deposit" });
  // One big purchase 6 days ago at a shop used often for small ones (Unusual, by payee).
  const big = addDays(today, -6);
  if (big >= day(historyFrom))
    rows.push({ date: iso(big), cents: 32900, key: "c-shop", sub: null, payee: "Homeware Co" });
  // Subscriptions: a monthly one on the 3rd and a weekly class on Thursdays (steady amounts).
  for (let d = day(historyFrom); d <= today; d = addDays(d, 1)) {
    if (d.getDate() === 3)
      rows.push({ date: iso(d), cents: 1499, key: "c-ent", sub: null, payee: "Movie Stream" });
    if (d.getDate() === 21)
      rows.push({ date: iso(d), cents: 999, key: "c-ent", sub: null, payee: "Music Stream" });
    if (d.getDay() === 4)
      rows.push({ date: iso(d), cents: 1200, key: "c-serv", sub: null, payee: "Yoga class" });
  }
  return rows;
}

// As the API's find_unusual: in the last 30 days, over 3x the payee's median of 4+ earlier
// charges, or (a payee too new) over the 95th percentile of 20+ earlier charges in its category;
// never under $50; at most 5, the largest first.
function findUnusual(purchases, todayIso) {
  const since = iso(addDays(day(todayIso), -29));
  const median = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const p95 = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    const h = 0.95 * (s.length - 1);
    const lo = Math.floor(h);
    return s[lo] + (h - lo) * ((s[lo + 1] ?? s[lo]) - s[lo]);
  };
  const ordered = purchases.filter((p) => p.amount_cents > 0).sort((a, b) => a.date.localeCompare(b.date));
  const found = [];
  ordered.forEach((p, i) => {
    if (p.date < since || p.amount_cents < 5000) return;
    const earlier = ordered.slice(0, i).filter((q) => q.date < p.date);
    const same = earlier.filter((q) => q.name === p.name).map((q) => q.amount_cents);
    if (same.length >= 4) {
      const typical = Math.round(median(same));
      if (p.amount_cents > 3 * typical)
        found.push({ ...p, basis: "payee", typical_cents: typical, of: same.length });
      return;
    }
    const cat = earlier.filter((q) => q.category === p.category).map((q) => q.amount_cents);
    if (cat.length >= 20) {
      const bar = Math.round(p95(cat));
      if (p.amount_cents > bar) found.push({ ...p, basis: "category", typical_cents: bar, of: cat.length });
    }
  });
  return found.sort((a, b) => b.amount_cents - a.amount_cents || a.date.localeCompare(b.date)).slice(0, 5);
}

// As the API's find_recurring: same payee, amounts within 10% of its median, 3 or more, every gap
// in one cadence's band, still going.
const CADENCES = [
  ["weekly", 7, 5, 9, 52 / 12],
  ["every 2 weeks", 14, 11, 17, 26 / 12],
  ["monthly", 30, 26, 35, 1],
];
function findRecurring(purchases, todayIso) {
  const by = {};
  for (const p of purchases) if (p.amount_cents > 0) (by[p.name] ||= []).push(p);
  const out = [];
  for (const [name, rows] of Object.entries(by)) {
    if (rows.length < 3) continue;
    const typ = median(rows.map((r) => r.amount_cents));
    const kept = rows
      .filter((r) => Math.abs(r.amount_cents - typ) <= 0.1 * typ)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (kept.length < 3) continue;
    const days = kept.map((r) => day(r.date));
    const gaps = days.slice(1).map((d, i) => Math.round((d - days[i]) / 864e5));
    const c = CADENCES.find(([, , lo, hi]) => gaps.every((g) => g >= lo && g <= hi));
    if (!c) continue;
    if (Math.round((day(todayIso) - days[days.length - 1]) / 864e5) > c[3] + Math.floor(c[1] / 2)) continue;
    const amount = pyRound(median(kept.map((r) => r.amount_cents)));
    const gap = Math.round(median(gaps));
    const cats = {};
    for (const r of kept) cats[r.category] = (cats[r.category] || 0) + 1;
    out.push({
      name,
      category: Object.entries(cats).sort((a, b) => b[1] - a[1])[0][0],
      amount_cents: amount,
      cadence: c[0],
      every_days: gap,
      count: kept.length,
      first: kept[0].date,
      last: kept[kept.length - 1].date,
      next: iso(addDays(days[days.length - 1], gap)),
      monthly_cents: Math.round(amount * c[4]),
    });
  }
  return out.sort((a, b) => b.monthly_cents - a.monthly_cents || a.name.localeCompare(b.name));
}

export function build(todayIso, months, historyFrom) {
  const today = day(todayIso);
  let start = monthStart(today);
  for (let i = 1; i < months; i++) start = monthStart(addDays(start, -1));
  const from = day(historyFrom) > start ? day(historyFrom) : start;
  const rows = invent(todayIso, historyFrom).filter((x) => day(x.date) >= start);
  const monthList = [];
  for (let m = monthStart(from); m <= today; m = nextMonth(m)) {
    const end = addDays(nextMonth(m), -1);
    monthList.push({
      month: monthKey(m),
      start: iso(m),
      end: iso(end),
      full: m >= from && end < today,
      current: m <= today && today <= end,
    });
  }
  const weekList = [];
  for (let w = weekStart(from); w <= today; w = addDays(w, 7)) {
    const end = addDays(w, 6);
    weekList.push({
      week: iso(w),
      end: iso(end),
      full: w >= from && end < today,
      current: w <= today && today <= end,
    });
  }
  const sm = {};
  const sw = {};
  const bd = {};
  const inc = {};
  const unp = {};
  const src = {};
  const subs = {};
  const counts = {};
  const payees = {};
  const purchases = [];
  const unplaced = [];
  for (const x of rows) {
    const d = day(x.date);
    const mk = monthKey(d);
    const wk = iso(weekStart(d));
    if (x.income) {
      inc[mk] = (inc[mk] || 0) - x.cents;
      (src[x.income] ||= {})[mk] = (src[x.income][mk] || 0) - x.cents;
      continue;
    }
    if (x.unplaced) {
      unp[mk] = (unp[mk] || 0) - x.cents;
      unplaced.push({ date: x.date, name: x.unplaced, amount_cents: -x.cents, account: "Everyday Checking" });
      continue;
    }
    (sm[mk] ||= {})[x.key] = (sm[mk][x.key] || 0) + x.cents;
    (sw[wk] ||= {})[x.key] = (sw[wk][x.key] || 0) + x.cents;
    if (d.getDate() <= today.getDate()) (bd[mk] ||= {})[x.key] = (bd[mk][x.key] || 0) + x.cents;
    counts[x.key] = (counts[x.key] || 0) + 1;
    if (x.sub) (subs[x.key] ||= {})[x.sub] = (subs[x.key][x.sub] || 0) + x.cents;
    if (x.cents > 0) {
      const p = (payees[x.payee] ||= { name: x.payee, total_cents: 0, count: 0, by: {} });
      p.total_cents += x.cents;
      p.count += 1;
      p.by[x.key] = (p.by[x.key] || 0) + x.cents;
      purchases.push({
        date: x.date,
        name: x.payee,
        amount_cents: x.cents,
        category: x.key,
        account: "Everyday Card",
      });
    }
  }
  const thisMonth = monthKey(today);
  const thisWeek = iso(weekStart(today));
  const fullM = monthList.filter((m) => m.full).map((m) => m.month);
  const fullW = weekList.filter((w) => w.full).map((w) => w.week);
  const covered = Math.round((today - from) / 864e5) + 1;
  const monthLimit = (vals, spent) =>
    vals.length
      ? [ceilTo(median(vals), 10), "median"]
      : spent > 0
        ? [ceilTo((spent / covered) * (365.25 / 12), 10), "estimate"]
        : [0, "none"];
  const weekLimit = (ml) => (ml ? ceilTo(ml / (52 / 12), 5) : 0);
  // As the API's month_pace: the full months cut at today's day of the month.
  const pace = (spent, totals, byDay) => {
    if (!totals.length) return { typical: null, forecast: null, low: null, high: null };
    const rest = totals.map((t, i) => t - byDay[i]);
    return {
      typical: pyRound(median(byDay)),
      forecast: spent + pyRound(median(rest)),
      low: spent + Math.min(...rest),
      high: spent + Math.max(...rest),
    };
  };
  const daysLeft = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate();
  const trend = (v) => {
    if (v.length < 2) return null;
    const before = mean(v.slice(0, -1));
    const last = v[v.length - 1];
    if (before <= 0) return last > 0 ? "up" : "flat";
    const q = last / before;
    return q > 1.15 ? "up" : q < 0.85 ? "down" : "flat";
  };
  const categories = CATS.filter((c) => counts[c.key])
    .map((c) => {
      const pm = fullM.map((m) => sm[m]?.[c.key] || 0);
      const pw = fullW.map((w) => sw[w]?.[c.key] || 0);
      const total = monthList.reduce((s, m) => s + (sm[m.month]?.[c.key] || 0), 0);
      const [lim, basis] = monthLimit(pm, total);
      const p = pace(
        sm[thisMonth]?.[c.key] || 0,
        pm,
        fullM.map((m) => bd[m]?.[c.key] || 0),
      );
      return {
        key: c.key,
        name: c.name,
        sure_color: c.color,
        total_cents: total,
        count: counts[c.key],
        this_month_cents: sm[thisMonth]?.[c.key] || 0,
        this_week_cents: sw[thisWeek]?.[c.key] || 0,
        avg_month_cents: pyRound(mean(pm)),
        median_month_cents: pyRound(median(pm)),
        avg_week_cents: pyRound(mean(pw)),
        median_week_cents: pyRound(median(pw)),
        typical_by_today_cents: p.typical,
        forecast_month_cents: p.forecast,
        trend: trend(pm),
        suggested_month_cents: lim,
        suggested_week_cents: weekLimit(lim),
        limit_basis: basis,
        subcategories: Object.entries(subs[c.key] || {})
          .map(([name, total_cents]) => ({ name, total_cents }))
          .sort((a, b) => b.total_cents - a.total_cents),
      };
    })
    .sort((a, b) => b.total_cents - a.total_cents || a.name.localeCompare(b.name));
  const monthRows = monthList.map((m) => {
    const spent = Object.values(sm[m.month] || {}).reduce((a, b) => a + b, 0);
    const by = Object.fromEntries(Object.entries(sm[m.month] || {}).filter(([, v]) => v));
    return {
      ...m,
      spending_cents: spent,
      income_cents: inc[m.month] || 0,
      unplaced_in_cents: unp[m.month] || 0,
      invested_cents: 0,
      net_cents: (inc[m.month] || 0) - spent,
      by_category: by,
    };
  });
  const weekRows = weekList.map((w) => ({
    ...w,
    spending_cents: Object.values(sw[w.week] || {}).reduce((a, b) => a + b, 0),
    by_category: Object.fromEntries(Object.entries(sw[w.week] || {}).filter(([, v]) => v)),
  }));
  const mt = monthRows.filter((m) => m.full).map((m) => m.spending_cents);
  const wt = weekRows.filter((w) => w.full).map((w) => w.spending_cents);
  const spent = monthRows.reduce((s, m) => s + m.spending_cents, 0);
  const [tl, tb] = monthLimit(mt, spent);
  const recurring = findRecurring(purchases, todayIso);
  const thisSpent = monthRows.find((m) => m.month === thisMonth)?.spending_cents || 0;
  const tp = pace(
    thisSpent,
    mt,
    fullM.map((m) => Object.values(bd[m] || {}).reduce((a, b) => a + b, 0)),
  );
  return {
    currency: "USD",
    months_asked: months,
    start: iso(start),
    today: todayIso,
    covered_from: iso(from),
    full_months: fullM.length,
    full_weeks: fullW.length,
    months: monthRows,
    weeks: weekRows,
    categories,
    income_sources: Object.entries(src)
      .map(([name, by]) => ({
        name,
        total_cents: Object.values(by).reduce((a, b) => a + b, 0),
        by_month: by,
      }))
      .sort((a, b) => b.total_cents - a.total_cents),
    payees: Object.values(payees)
      .sort((a, b) => b.total_cents - a.total_cents || a.name.localeCompare(b.name))
      .slice(0, 12)
      .map((p) => ({
        name: p.name,
        total_cents: p.total_cents,
        count: p.count,
        category: Object.entries(p.by).sort((a, b) => b[1] - a[1])[0][0],
      })),
    recurring,
    unusual: findUnusual(purchases, todayIso),
    largest: purchases
      .sort((a, b) => b.amount_cents - a.amount_cents || a.date.localeCompare(b.date))
      .slice(0, 10),
    unplaced: unplaced.sort((a, b) => b.date.localeCompare(a.date)),
    totals: {
      spending_cents: spent,
      income_cents: monthRows.reduce((s, m) => s + m.income_cents, 0),
      unplaced_in_cents: monthRows.reduce((s, m) => s + m.unplaced_in_cents, 0),
      invested_cents: 0,
      this_month_cents: thisSpent,
      this_week_cents: weekRows.find((w) => w.week === thisWeek)?.spending_cents || 0,
      avg_month_cents: pyRound(mean(mt)),
      median_month_cents: pyRound(median(mt)),
      avg_week_cents: pyRound(mean(wt)),
      median_week_cents: pyRound(median(wt)),
      typical_by_today_cents: tp.typical,
      forecast_month_cents: tp.forecast,
      forecast_low_cents: tp.low,
      forecast_high_cents: tp.high,
      days_left: daysLeft,
      recurring_month_cents: recurring.reduce((s, r) => s + r.monthly_cents, 0),
      suggested_month_cents: tl,
      suggested_week_cents: weekLimit(tl),
      limit_basis: tb,
      left_out_rows: 31,
    },
  };
}

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

export function createFaFake({ mode = "", today = null } = {}) {
  const todayIso = today || iso(new Date());
  const empty = (connected, error, months) => ({
    connected,
    stale: false,
    error,
    fetched_at: null,
    open_url: "https://sure.example.com/",
    currency: null,
    months_asked: months,
    start: null,
    today: null,
    covered_from: null,
    full_months: 0,
    full_weeks: 0,
    months: [],
    weeks: [],
    categories: [],
    income_sources: [],
    payees: [],
    recurring: [],
    unusual: [],
    largest: [],
    unplaced: [],
    totals: null,
  });
  return {
    calls: [],
    mode,
    handle(msg) {
      if (msg.type !== "sol_habits/finance_analytics")
        throw { code: "unknown_command", message: "Unknown command." };
      for (const key of Object.keys(msg)) {
        if (!["type", "id", ...FA_COMMAND_KEYS].includes(key))
          throw { code: "invalid_format", message: `extra keys not allowed @ data['${key}']` };
      }
      this.calls.push(msg);
      const months = msg.months ?? 6;
      if (this.mode === "off") return empty(false, "Sure is not connected yet", months);
      if (this.mode === "down") return empty(true, "Sure is unreachable: timed out", months);
      const t = day(todayIso);
      const history =
        this.mode === "thin"
          ? iso(new Date(t.getFullYear(), t.getMonth(), 2, 12))
          : iso(new Date(t.getFullYear(), t.getMonth() - 3, 12, 12));
      const data = build(todayIso, months, history);
      if (this.mode === "empty") {
        Object.assign(data, {
          categories: [],
          payees: [],
          recurring: [],
          unusual: [],
          largest: [],
          unplaced: [],
          income_sources: [],
        });
        data.months = data.months.map((m) => ({
          ...m,
          spending_cents: 0,
          income_cents: 0,
          unplaced_in_cents: 0,
          net_cents: 0,
          by_category: {},
        }));
        data.weeks = data.weeks.map((w) => ({ ...w, spending_cents: 0, by_category: {} }));
        Object.assign(data.totals, {
          spending_cents: 0,
          income_cents: 0,
          unplaced_in_cents: 0,
          this_month_cents: 0,
          this_week_cents: 0,
          recurring_month_cents: 0,
          avg_month_cents: 0,
          median_month_cents: 0,
          avg_week_cents: 0,
          median_week_cents: 0,
          typical_by_today_cents: 0,
          forecast_month_cents: 0,
          forecast_low_cents: 0,
          forecast_high_cents: 0,
          suggested_month_cents: 0,
          suggested_week_cents: 0,
          limit_basis: "none",
        });
      }
      const answer = {
        connected: true,
        stale: false,
        error: null,
        fetched_at: ago(0),
        open_url: "https://sure.example.com/",
        ...data,
      };
      if (this.mode === "stale")
        return { ...answer, stale: true, error: "Sure is unreachable: timed out", fetched_at: ago(20) };
      return answer;
    },
  };
}
