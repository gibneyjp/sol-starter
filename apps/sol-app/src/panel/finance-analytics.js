// Money analytics: where the spending goes,
// read from Sure through the Habit API (sol_habits/finance_analytics). On a desktop, Manage →
// Money carries the full page (_faPage): this month and this week against a typical month and
// week, spending by category over months or weeks, the categories' typical month, income against
// spending, a table with suggested limits, the top payees and the largest purchases; picking a
// category filters the lot. On the phone it is one Spending card (_faCard) with this month, the
// typical month, the suggested limit and the top three categories, and a line saying the charts
// are on a computer. This is the one desktop-only page.
//
// Data. Read when Money is opened (at most every five minutes; the API keeps its own five
// minutes) and on a pull to refresh. Kept in this._faS.data, in memory only. An "unknown command"
// after the dashboard worked on this connection means an older integration: the card and the
// page are not drawn (the next visit), and the Money page is as it was.
//
// Charts follow the dataviz method: the categorical palette in styles-manage.js (--fa-1..7, one
// grey "Other"), validated against Sol's light and dark surfaces; colour follows the category,
// never its rank in a filtered view; a legend and a table view; hover and focus read-outs.
// Pure helpers are logic.js fa*. Class names start "fa".

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";

const FAL = solAppLogic;
const FA_READ_EVERY_MS = 5 * 60_000;
// Six calendar months, this one included: enough for a typical month and week, small to read.
const FA_MONTHS = 6;
const FA_WIRED = new WeakSet();

const faCls = (slot) => `fa-s${slot}`;
const faNo = (v) => v == null;

export class FinanceAnalyticsMethods {
  _faData() {
    return this._faS?.data || null;
  }

  // "missing" (older backend), "loading", "off" (Sure not connected), "error" or "ready".
  _faState() {
    const s = this._faS;
    if (s?.missing) return "missing";
    const d = s?.data;
    if (d) {
      if (!d.connected) return "off";
      if (d.totals) return "ready";
      return "error";
    }
    return s?.error ? "error" : "loading";
  }

  // Whether the Spending card / page belongs on this visit (decided once per visit, so
  // nothing appears or goes while the page is shown). An older backend found out mid-visit keeps
  // its place with a line saying so; the next visit leaves it out.
  _faOn() {
    const seq = this._visitSeq || 0;
    if (this._faVisit?.seq !== seq) this._faVisit = { seq, on: this._faState() !== "missing" };
    return this._faVisit.on;
  }

  _faRead(force = false) {
    if (!this._hass) return null;
    const s = (this._faS ||= {});
    if (s.missing && s.gen === this._connGen) return null;
    if (s.reading) return s.reading;
    if (!force && s.data && Date.now() - (s.at || 0) < FA_READ_EVERY_MS) return null;
    s.reading = this._send({
      type: "sol_habits/finance_analytics",
      months: FA_MONTHS,
      ...(force ? { refresh: true } : {}),
    })
      .then(
        (data) => {
          s.missing = false;
          s.error = null;
          if (data && typeof data.connected === "boolean" && Array.isArray(data.categories)) {
            s.data = data;
            s.at = Date.now();
          }
        },
        (error) => {
          if (this._chatUnknown(error)) {
            if (this._dashOkGen != null && this._dashOkGen === this._connGen) {
              s.missing = true;
              s.gen = this._connGen;
            }
            s.error = null;
          } else s.error = this._errorMessage(error);
        },
      )
      .finally(() => {
        s.reading = null;
        this._queueRender(false);
      });
    return s.reading;
  }

  _faUiState() {
    return (this._faUi ||= { gran: "month", cat: null });
  }

  _faAct(d) {
    const ui = this._faUiState();
    if (d.action === "retry") {
      this._haptic?.("selection");
      this._faRead(true);
      return this._queueRender(false);
    }
    if (d.action === "gran") {
      if (d.gran !== "month" && d.gran !== "week") return;
      ui.gran = d.gran;
    } else if (d.action === "cat") {
      ui.cat = !d.cat || ui.cat === d.cat ? null : d.cat;
    } else return;
    this._haptic?.("selection");
    this._faTipHide?.();
    return this._queueRender(false);
  }

  // ---- The phone: one Spending card -------------------------------------------------------------

  // The same height in every state at the default text size: three figures (a dash until numbers
  // arrive), the month's pace, three category rows (blank ones keep their place) and one closing
  // row. Each figure says what it covers: the days spent so far, the full months by the same day.
  _faCard() {
    if (!this._faOn()) return "";
    const st = this._faState();
    const d = this._faData();
    const sum = st === "ready" ? FAL.faSummary(d) : null;
    const pace = sum ? FAL.faPace(d, d.totals) : null;
    const fig = (cents, label) =>
      `<div class="mgnum"><b>${esc(sum && !faNo(cents) ? FAL.fnDollars(cents) : "–")}</b><span>${esc(label)}</span></div>`;
    const nums = `<div class="mgnums">${fig(sum?.month, pace ? `spent ${pace.span}` : "spent this month")}${fig(pace?.typical, pace ? `typical ${pace.byDay}` : "typical by today")}${fig(sum?.limit, "suggested limit")}</div>`;
    // The limit is the figure beside it, so the line names only the gap and what a day can take.
    const gap = pace && pace.limit && !faNo(pace.forecast) ? pace.limit - pace.forecast : null;
    const gapText =
      gap == null
        ? null
        : gap >= 0
          ? `${FAL.fnDollars(gap)} under the limit`
          : `${FAL.fnDollars(-gap)} over the limit`;
    const dayText =
      pace?.perDay != null
        ? `${FAL.fnDollars(pace.perDay)} a day for ${pace.daysLeft} day${pace.daysLeft === 1 ? "" : "s"} left`
        : pace?.left != null && pace.left <= 0
          ? "past the limit already"
          : null;
    const paceSub = !pace
      ? st === "loading"
        ? "Loading…"
        : "–"
      : pace.need || [gapText, dayText].filter(Boolean).join(" · ") || `from your ${pace.basis}`;
    const paceRow = `<div class="row facrow fapace" role="status"><span class="main"><span class="title">${esc(pace?.title || "Month-end forecast")}</span><span class="sub">${esc(paceSub)}</span></span></div>`;
    const slots = FAL.faSlots(d?.categories);
    const top = sum?.top || [];
    const most = Math.max(1, ...top.map((c) => Math.max(c.cents, c.typical || 0)));
    const rows = [0, 1, 2]
      .map((i) => {
        const c = top[i];
        if (!c) return `<div class="row facrow empty" aria-hidden="true"></div>`;
        const w = Math.round((c.cents / most) * 100);
        const typ = c.typical ? ` · typical ${FAL.fnDollars(c.typical)}` : "";
        return `<div class="row facrow" role="listitem" aria-label="${esc(`${c.name}, ${FAL.fnDollars(c.cents)} this month${typ}`)}"><span class="fadot ${faCls(slots[c.key] ?? 0)}" aria-hidden="true"></span><span class="main"><span class="title">${esc(c.name)}</span><span class="fabar" aria-hidden="true"><i class="${faCls(slots[c.key] ?? 0)}" style="width:${w}%"></i></span></span><span class="faamt" aria-hidden="true">${esc(FAL.fnDollars(c.cents))}</span></div>`;
      })
      .join("");
    const line = (title, sub) =>
      `<div class="row mgstopen fnrow" role="status"><span class="main"><span class="title">${esc(title)}</span><span class="sub">${sub}</span></span></div>`;
    let foot;
    if (st === "loading") foot = line("Spending", "Loading…");
    else if (st === "missing") foot = line("Spending", "Needs a newer Habit API");
    else if (st === "off") foot = line("Spending", "Sure isn't connected yet");
    else if (st === "error")
      foot = `<div class="row mgstopen mgsterr" role="status"><span class="main"><span class="title">Couldn't load your spending.</span><span class="sub"><button class="link-inline" data-act="fa" data-action="retry">Try again</button></span></span></div>`;
    else if (d.recurring?.length) {
      // Recurring charges (finance_analytics.py find_recurring) take the closing row's title.
      const n = d.recurring.length;
      const title = `Recurring: ${FAL.fnDollars(d.totals.recurring_month_cents)} a month, ${n} charge${n === 1 ? "" : "s"}`;
      foot = line(
        title,
        esc(
          d.stale
            ? `Sure didn't answer · numbers from ${FAL.fnAgo(d.fetched_at, Date.now()) || "earlier"}`
            : "Which ones, and every chart, on a computer",
        ),
      );
    } else if (d.stale)
      foot = line(
        "Every chart is on a computer",
        esc(`Sure didn't answer · numbers from ${FAL.fnAgo(d.fetched_at, Date.now()) || "earlier"}`),
      );
    else foot = line("Every chart is on a computer", esc("Open Sol in a browser for the full breakdown"));
    return `<section class="psec card c-sky mgst facard">${this._pageHead("Spending")}${nums}${paceRow}<div class="falist" role="list">${rows}</div>${foot}</section>`;
  }

  // ---- The desktop page ---------------------------------------------------------------------

  _faPage() {
    if (!this._faOn()) return "";
    this._faWire();
    const st = this._faState();
    const d = this._faData();
    const head = (sub = "") =>
      `<div class="fa-head"><h2 class="fa-title" tabindex="-1">Where your money goes</h2>${sub ? `<p class="fa-sub">${sub}</p>` : ""}</div>`;
    if (st !== "ready") {
      let body;
      if (st === "loading") body = `<p class="fa-msg" role="status">Loading your spending…</p>`;
      else if (st === "missing")
        body = `<p class="fa-msg" role="status">Spending needs a newer Habit API.</p>`;
      else if (st === "off") body = `<p class="fa-msg" role="status">Sure isn't connected yet.</p>`;
      else
        body = `<p class="fa-msg" role="status">Couldn't load your spending. <button class="link-inline" data-act="fa" data-action="retry">Try again</button></p>`;
      return `<section class="fa card fa-wait">${head()}${body}</section>`;
    }
    const ui = this._faUiState();
    if (ui.cat && !d.categories.some((c) => c.key === ui.cat)) ui.cat = null;
    const cat = ui.cat ? d.categories.find((c) => c.key === ui.cat) : null;
    const span = `${FAL.faWeek(d.covered_from)} – ${FAL.faWeek(d.today)}`;
    const based = d.full_months
      ? `typical figures from ${d.full_months} full month${d.full_months === 1 ? "" : "s"} and ${d.full_weeks} full week${d.full_weeks === 1 ? "" : "s"}`
      : "no full month yet, so the limits are estimates";
    const stale = d.stale
      ? ` · <b>Sure didn't answer; these are from ${esc(FAL.fnAgo(d.fetched_at, Date.now()))}</b>`
      : "";
    const sub = `${esc(span)} · ${esc(based)}${stale}`;
    const empty = !d.categories.length;
    const body = empty
      ? `<p class="fa-msg" role="status">No spending in these months yet.</p>`
      : `${this._faControls(d, ui, cat)}${this._faKpis(d, cat)}<div class="fa-grid">${this._faOverTime(d, ui, cat)}${this._faBreakdown(d, ui)}${this._faFlow(d)}${this._faTable(d, ui)}${this._faPayees(d, ui, cat)}${this._faLargest(d, ui, cat)}${this._faRecurring(d, ui, cat)}${this._faUnusual(d, ui, cat)}${this._faUnplaced(d)}</div>${this._faNote(d)}`;
    return `<section class="fa card">${head(sub)}${body}<div class="fa-tip" role="tooltip" hidden></div></section>`;
  }

  _faControls(d, ui, cat) {
    const seg = (g, label) =>
      `<button class="fa-seg${ui.gran === g ? " on" : ""}" data-act="fa" data-action="gran" data-gran="${g}" aria-pressed="${ui.gran === g}">${label}</button>`;
    const slots = FAL.faSlots(d.categories);
    const filter = cat
      ? `<button class="fa-chip on" data-act="fa" data-action="cat" data-cat="" aria-label="${esc(`Showing ${cat.name} only. Show every category`)}"><span class="fadot ${faCls(slots[cat.key])}" aria-hidden="true"></span>${esc(cat.name)}<ha-icon icon="mdi:close" aria-hidden="true"></ha-icon></button>`
      : `<span class="fa-hint">Pick a category in any chart to see it alone</span>`;
    return `<div class="fa-controls"><div class="fa-segs" role="group" aria-label="Group spending by">${seg("month", "Months")}${seg("week", "Weeks")}</div>${filter}</div>`;
  }

  // Four tiles: this month (against the full months by the same day), the month-end forecast
  // (against the limit), this week (against the typical week), the suggested limit (with what a
  // day can take for the rest of the month). The pace follows how past months actually ran from
  // this day on (finance_analytics.py month_pace), never a straight line.
  _faKpis(d, cat) {
    const src = cat || d.totals;
    const pace = FAL.faPace(d, src);
    const typical = cat ? cat.median_month_cents : d.totals.median_month_cents;
    // "Typical" is the median full period everywhere, the week as well as the month.
    const weekTyp = cat ? cat.median_week_cents : d.totals.median_week_cents;
    const weekAvg = cat ? cat.avg_week_cents : d.totals.avg_week_cents;
    const tile = (k, v, s, extra = "") =>
      `<div class="fa-kpi"><span class="k">${esc(k)}</span><b>${esc(v)}</b><span class="s">${s}</span>${extra}</div>`;
    const bar = (part, whole) => {
      if (!whole) return "";
      const w = Math.min(100, Math.round((part / whole) * 100));
      return `<span class="fa-meter" aria-hidden="true"><i style="width:${w}%"></i></span>`;
    };
    const monthLine = !faNo(pace.typical)
      ? `Typical ${esc(pace.byDay)}: ${esc(FAL.fnDollars(pace.typical))} (${esc(pace.basis)}) · a typical full month ${esc(FAL.fnDollars(typical))}`
      : esc(pace.need || "No full month yet to compare");
    const range =
      !faNo(pace.low) && !faNo(pace.high) && pace.low !== pace.high
        ? `Between ${esc(FAL.fnDollars(pace.low))} and ${esc(FAL.fnDollars(pace.high))} if this month runs like one of your ${d.full_months} full months from here`
        : !faNo(pace.forecast) && pace.daysLeft > 0
          ? `So far plus how your full months ran from the ${esc(FAL.faOrdinal(Number(d.today.slice(8, 10)) + 1))} on (median)`
          : "";
    const fcLine = faNo(pace.forecast)
      ? esc(pace.need)
      : [pace.vsLimit ? esc(pace.vsLimit) : "", range].filter(Boolean).join(" · ");
    const weekLine =
      !faNo(weekTyp) && d.full_weeks
        ? `typical week ${esc(FAL.fnDollars(weekTyp))} · average ${esc(FAL.fnDollars(weekAvg))}`
        : "No full week yet to compare";
    const limit = src.suggested_month_cents;
    const basis =
      src.limit_basis === "estimate"
        ? "estimated from the days so far"
        : "your median full month, rounded up";
    const limitLine = limit
      ? `${pace.room ? `${esc(pace.room)} · ` : ""}${esc(FAL.fnDollars(src.suggested_week_cents))} a week · ${esc(basis)}`
      : "Not enough spending yet";
    return `<div class="fa-kpis">${tile(`This month, ${pace.span}`, FAL.fnDollars(src.this_month_cents), monthLine, bar(src.this_month_cents, pace.typical))}${tile(`Forecast for ${pace.end}`, faNo(pace.forecast) ? "–" : FAL.fnDollars(pace.forecast), fcLine, limit && !faNo(pace.forecast) ? bar(pace.forecast, limit) : "")}${tile("This week", FAL.fnDollars(src.this_week_cents), weekLine, bar(src.this_week_cents, weekTyp))}${tile("Suggested limit", limit ? `${FAL.fnDollars(limit)}/mo` : "–", limitLine, limit ? bar(src.this_month_cents, limit) : "")}</div>`;
  }

  // Spending by category over months or weeks: stacked columns, the suggested limit dashed.
  _faOverTime(d, ui, cat) {
    const cols = FAL.faColumns(d, ui.gran, cat?.key || null);
    const limit = FAL.faLimit(d, ui.gran, cat?.key || null);
    const W = 1000;
    const H = 300;
    const L = 64;
    const R = 16;
    const T = 16;
    const B = 34;
    const pw = W - L - R;
    const ph = H - T - B;
    const top = Math.max(...cols.map((c) => c.total), limit || 0, 1);
    const scale = FAL.faNice(top * 1.05);
    const y = (v) => T + ph - (v / scale.max) * ph;
    const band = pw / Math.max(1, cols.length);
    const bw = Math.max(6, Math.min(56, band * 0.62));
    const grid = scale.ticks
      .map(
        (v) =>
          `<line class="fa-gl" x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="fa-ax" x="${L - 10}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(FAL.faShort(v))}</text>`,
      )
      .join("");
    const names = Object.fromEntries(d.categories.map((c) => [c.key, c.name]));
    const every = cols.length > 14 ? Math.ceil(cols.length / 14) : 1;
    const bars = cols
      .map((c, i) => {
        const x = L + band * i + (band - bw) / 2;
        let base = T + ph;
        const segs = c.segs
          .map((s, j) => {
            const h = (s.cents / scale.max) * ph;
            const last = j === c.segs.length - 1;
            const gap = last ? 0 : Math.min(2, h / 2);
            const yy = base - h;
            base = yy;
            const name = s.key === "other" ? "Other" : names[s.key] || "Other";
            const tip = `${c.label}${c.current ? " (so far)" : c.full ? "" : " (part)"}\n${name}: ${FAL.fnDollars(s.cents)}`;
            const r = last ? Math.min(4, h, bw / 2) : 0;
            const hh = Math.max(0.5, h - gap);
            // A segment picks its category; Other has no one category to pick.
            const pick = s.key === "other" ? "" : ` data-act="fa" data-action="cat" data-cat="${esc(s.key)}"`;
            const shape = r
              ? `<path class="fa-seg-m ${faCls(s.slot)}" d="M${x.toFixed(1)} ${(yy + hh).toFixed(1)}V${(yy + r).toFixed(1)}Q${x.toFixed(1)} ${yy.toFixed(1)} ${(x + r).toFixed(1)} ${yy.toFixed(1)}H${(x + bw - r).toFixed(1)}Q${(x + bw).toFixed(1)} ${yy.toFixed(1)} ${(x + bw).toFixed(1)} ${(yy + r).toFixed(1)}V${(yy + hh).toFixed(1)}Z" data-tip="${esc(tip)}"${pick}/>`
              : `<rect class="fa-seg-m ${faCls(s.slot)}" x="${x.toFixed(1)}" y="${yy.toFixed(1)}" width="${bw.toFixed(1)}" height="${hh.toFixed(1)}" data-tip="${esc(tip)}"${pick}/>`;
            return shape;
          })
          .join("");
        const label =
          i % every === 0 || i === cols.length - 1
            ? `<text class="fa-ax${c.current ? " now" : ""}" x="${(x + bw / 2).toFixed(1)}" y="${H - 12}" text-anchor="middle">${esc(c.label)}</text>`
            : "";
        const colTip = `${c.label}${c.current ? " so far" : c.full ? "" : " (part of the period)"}\nSpent ${FAL.fnDollars(c.total)}`;
        const part = c.full ? "" : " fa-part";
        return `<g class="fa-col${part}" tabindex="0" role="img" aria-label="${esc(colTip.replace("\n", ": "))}" data-tip="${esc(colTip)}"><rect class="fa-hit" x="${(L + band * i).toFixed(1)}" y="${T}" width="${band.toFixed(1)}" height="${ph}"/>${segs}</g>${label}`;
      })
      .join("");
    const lim = limit
      ? `<line class="fa-lim" x1="${L}" x2="${W - R}" y1="${y(limit).toFixed(1)}" y2="${y(limit).toFixed(1)}"/><text class="fa-limt" x="${W - R}" y="${(y(limit) - 6).toFixed(1)}" text-anchor="end">Suggested ${esc(FAL.fnDollars(limit))} a ${ui.gran === "week" ? "week" : "month"}</text>`
      : "";
    const slots = FAL.faSlots(d.categories);
    const legendCats = cat ? [cat] : d.categories.filter((c) => slots[c.key] > 0);
    const hasOther = !cat && d.categories.some((c) => slots[c.key] === 0);
    const legend = `<div class="fa-legend" role="list">${legendCats.map((c) => `<button class="fa-lg" role="listitem" data-act="fa" data-action="cat" data-cat="${esc(c.key)}" aria-pressed="${cat?.key === c.key}"><span class="fadot ${faCls(slots[c.key])}" aria-hidden="true"></span>${esc(c.name)}</button>`).join("")}${hasOther ? `<span class="fa-lg" role="listitem"><span class="fadot fa-s0" aria-hidden="true"></span>Other</span>` : ""}<span class="fa-lg fa-lgpart" role="listitem"><span class="fadot fa-part-key" aria-hidden="true"></span>Faded: ${ui.gran === "week" ? "a week" : "a month"} not over yet, or only partly in your bank history</span></div>`;
    const title = `${cat ? esc(cat.name) : "Spending"} by ${ui.gran === "week" ? "week" : "month"}`;
    const spoken = `${title}. ${cols.map((c) => `${c.label} ${FAL.fnDollars(c.total)}`).join(", ")}${limit ? `. Suggested limit ${FAL.fnDollars(limit)}` : ""}`;
    return `<div class="fa-box fa-wide"><h3>${title}</h3>${legend}<svg class="fa-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(spoken)}">${grid}${bars}${lim}<line class="fa-base" x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}"/></svg></div>`;
  }

  // Each category's typical month as a bar, this month's spending as a tick on it.
  _faBreakdown(d, ui) {
    const slots = FAL.faSlots(d.categories);
    const val = (c) => c.median_month_cents ?? c.suggested_month_cents ?? c.total_cents;
    const most = Math.max(1, ...d.categories.map((c) => Math.max(val(c) || 0, c.this_month_cents)));
    const rows = d.categories
      .map((c) => {
        const typ = Math.max(0, val(c) || 0);
        const now = Math.max(0, c.this_month_cents);
        const on = ui.cat === c.key;
        const label = `${c.name}: typical month ${FAL.fnDollars(typ)}, this month ${FAL.fnDollars(c.this_month_cents)}`;
        return `<button class="fa-brow${on ? " on" : ""}" data-act="fa" data-action="cat" data-cat="${esc(c.key)}" aria-pressed="${on}" aria-label="${esc(label)}" data-tip="${esc(`${c.name}\nTypical month ${FAL.fnDollars(typ)}\nThis month ${FAL.fnDollars(c.this_month_cents)}`)}"><span class="fa-bname"><span class="fadot ${faCls(slots[c.key])}" aria-hidden="true"></span>${esc(c.name)}</span><span class="fa-btrack" aria-hidden="true"><i class="${faCls(slots[c.key])}" style="width:${((typ / most) * 100).toFixed(1)}%"></i><b class="fa-tick" style="left:${((now / most) * 100).toFixed(1)}%"></b></span><span class="fa-bval" aria-hidden="true">${esc(FAL.fnDollars(typ))}</span></button>`;
      })
      .join("");
    return `<div class="fa-box"><h3>A typical month, by category</h3><p class="fa-cap">Bar: the median full month. <span class="fa-tick-key" aria-hidden="true"></span> This month so far.</p><div class="fa-blist">${rows}</div></div>`;
  }

  // Income against spending by month, the net under each.
  _faFlow(d) {
    const rows = d.months;
    const W = 520;
    const H = 260;
    const L = 56;
    const R = 8;
    const T = 12;
    const B = 50;
    const pw = W - L - R;
    const ph = H - T - B;
    const scale = FAL.faNice(
      Math.max(1, ...rows.map((m) => Math.max(m.income_cents, m.spending_cents))) * 1.05,
    );
    const y = (v) => T + ph - (Math.max(0, v) / scale.max) * ph;
    const band = pw / Math.max(1, rows.length);
    const bw = Math.max(5, Math.min(26, band * 0.3));
    const grid = scale.ticks
      .map(
        (v) =>
          `<line class="fa-gl" x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="fa-ax" x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(FAL.faShort(v))}</text>`,
      )
      .join("");
    const bar = (x, v, cls) => {
      const yy = y(v);
      const h = T + ph - yy;
      const r = Math.min(4, h, bw / 2);
      return h <= 0
        ? ""
        : `<path class="${cls}" d="M${x.toFixed(1)} ${(T + ph).toFixed(1)}V${(yy + r).toFixed(1)}Q${x.toFixed(1)} ${yy.toFixed(1)} ${(x + r).toFixed(1)} ${yy.toFixed(1)}H${(x + bw - r).toFixed(1)}Q${(x + bw).toFixed(1)} ${yy.toFixed(1)} ${(x + bw).toFixed(1)} ${(yy + r).toFixed(1)}V${(T + ph).toFixed(1)}Z"/>`;
    };
    const cols = rows
      .map((m, i) => {
        const cx = L + band * i + band / 2;
        const net = m.net_cents;
        const keptPct =
          m.income_cents > 0
            ? Math.round(((m.income_cents - m.spending_cents) / m.income_cents) * 100)
            : null;
        const tip = `${FAL.faMonth(m.month, true)}${m.current ? " so far" : ""}\nIncome ${FAL.fnDollars(m.income_cents)}\nSpent ${FAL.fnDollars(m.spending_cents)}\nNet ${net >= 0 ? "+" : ""}${FAL.fnDollars(net)}${keptPct != null ? `\nKept ${keptPct}% of income` : ""}${m.unplaced_in_cents ? `\nNot placed ${FAL.fnDollars(m.unplaced_in_cents)}` : ""}`;
        return `<g class="fa-col${m.full ? "" : " fa-part"}" tabindex="0" role="img" aria-label="${esc(tip.replace(/\n/g, ", "))}" data-tip="${esc(tip)}"><rect class="fa-hit" x="${(L + band * i).toFixed(1)}" y="${T}" width="${band.toFixed(1)}" height="${ph}"/>${bar(cx - bw - 1, m.income_cents, "fa-in")}${bar(cx + 1, m.spending_cents, "fa-out")}</g><text class="fa-ax${m.current ? " now" : ""}" x="${cx.toFixed(1)}" y="${H - 30}" text-anchor="middle">${esc(FAL.faMonth(m.month))}</text><text class="fa-net${net < 0 ? " neg" : ""}" x="${cx.toFixed(1)}" y="${H - 12}" text-anchor="middle">${esc(`${net >= 0 ? "+" : ""}${FAL.faShort(net)}`)}</text>`;
      })
      .join("");
    const legend = `<div class="fa-legend" role="list"><span class="fa-lg" role="listitem"><span class="fadot fa-in-key" aria-hidden="true"></span>Income</span><span class="fa-lg" role="listitem"><span class="fadot fa-out-key" aria-hidden="true"></span>Spending</span><span class="fa-lg" role="listitem">Net under each month</span></div>`;
    const spoken = `Income and spending by month. ${rows.map((m) => `${FAL.faMonth(m.month)}: income ${FAL.fnDollars(m.income_cents)}, spent ${FAL.fnDollars(m.spending_cents)}`).join("; ")}`;
    const kept = FAL.faKept(rows);
    const keptCap = `<p class="fa-cap">${esc(kept.line)}${kept.invested ? esc(`. Invested ${FAL.fnDollars(kept.invested)} in those months, counted apart from spending.`) : ""}</p>`;
    return `<div class="fa-box"><h3>Income and spending</h3>${legend}<svg class="fa-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(spoken)}">${grid}${cols}<line class="fa-base" x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}"/></svg>${keptCap}</div>`;
  }

  // The table view: every category's figures and suggested limits (also the chart's text form).
  _faTable(d, ui) {
    const slots = FAL.faSlots(d.categories);
    const m = (v) => (faNo(v) ? "–" : FAL.fnDollars(v));
    const arrow = { up: "mdi:arrow-top-right", down: "mdi:arrow-bottom-right", flat: "mdi:arrow-right" };
    const rows = d.categories
      .map((c) => {
        const subs = c.subcategories?.length
          ? `<span class="fa-subs">${esc(c.subcategories.map((s) => `${s.name} ${FAL.fnDollars(s.total_cents)}`).join(" · "))}</span>`
          : "";
        const trend = c.trend ? `<ha-icon icon="${arrow[c.trend]}" aria-hidden="true"></ha-icon>` : "";
        const dr = FAL.faDrift(c.this_month_cents, c.typical_by_today_cents);
        return `<tr class="${ui.cat === c.key ? "on" : ""}"><th scope="row"><button class="fa-tcat" data-act="fa" data-action="cat" data-cat="${esc(c.key)}" aria-pressed="${ui.cat === c.key}"><span class="fadot ${faCls(slots[c.key])}" aria-hidden="true"></span><span>${esc(c.name)}${subs}</span></button></th><td>${m(c.this_month_cents)}</td><td class="fa-drift${dr?.drift ? " up" : ""}">${dr ? esc(dr.text) : "–"}</td><td>${m(c.this_week_cents)}</td><td>${m(c.median_month_cents)}</td><td>${m(c.avg_month_cents)}</td><td class="fa-limc">${c.suggested_month_cents ? m(c.suggested_month_cents) : "–"}</td><td class="fa-limc">${c.suggested_week_cents ? m(c.suggested_week_cents) : "–"}</td><td class="fa-trend ${c.trend || ""}"><span class="fa-sr">${esc(FAL.faTrend(c.trend))}</span>${trend}</td></tr>`;
      })
      .join("");
    const t = d.totals;
    const tdr = FAL.faDrift(t.this_month_cents, t.typical_by_today_cents);
    const foot = `<tr class="fa-tot"><th scope="row">All spending</th><td>${m(t.this_month_cents)}</td><td class="fa-drift${tdr?.drift ? " up" : ""}">${tdr ? esc(tdr.text) : "–"}</td><td>${m(t.this_week_cents)}</td><td>${m(t.median_month_cents)}</td><td>${m(t.avg_month_cents)}</td><td class="fa-limc">${t.suggested_month_cents ? m(t.suggested_month_cents) : "–"}</td><td class="fa-limc">${t.suggested_week_cents ? m(t.suggested_week_cents) : "–"}</td><td></td></tr>`;
    // Each category's limit is its own median, and medians don't add up, so say what the
    // category limits come to beside the overall one instead of letting the table imply a sum.
    const catSum = d.categories.reduce((s, c) => s + Math.max(0, c.suggested_month_cents || 0), 0);
    const sumLine =
      catSum && t.suggested_month_cents && catSum !== t.suggested_month_cents
        ? `<p class="fa-cap fa-sumcap">Category limits come to ${esc(FAL.fnDollars(catSum))} a month together, not the overall ${esc(FAL.fnDollars(t.suggested_month_cents))}: each is that category's own median month, and medians don't add up.</p>`
        : "";
    return `<div class="fa-box fa-wide"><h3>Categories and suggested limits</h3><div class="fa-tablewrap"><table class="fa-table"><thead><tr><th scope="col">Category</th><th scope="col">This month</th><th scope="col">${esc(`vs usual by the ${FAL.faOrdinal(Number(String(d.today || "").slice(8, 10)))}`)}</th><th scope="col">This week</th><th scope="col">Typical month</th><th scope="col">Average month</th><th scope="col">Suggested a month</th><th scope="col">Suggested a week</th><th scope="col">Trend</th></tr></thead><tbody>${rows}</tbody><tfoot>${foot}</tfoot></table></div><p class="fa-cap">"vs usual" compares this month so far with your median full month by the same day; bold when 25% and $50 over or more.</p>${sumLine}</div>`;
  }

  _faPayees(d, ui, cat) {
    const slots = FAL.faSlots(d.categories);
    const list = d.payees.filter((p) => !cat || p.category === cat.key).slice(0, 8);
    const most = Math.max(1, ...list.map((p) => p.total_cents));
    const rows = list.length
      ? list
          .map(
            (p) =>
              `<li class="fa-li"><span class="fadot ${faCls(slots[p.category] ?? 0)}" aria-hidden="true"></span><span class="fa-lname">${esc(p.name)}<small>${p.count} purchase${p.count === 1 ? "" : "s"}</small></span><span class="fa-lbar" aria-hidden="true"><i class="${faCls(slots[p.category] ?? 0)}" style="width:${((p.total_cents / most) * 100).toFixed(1)}%"></i></span><b>${esc(FAL.fnDollars(p.total_cents))}</b></li>`,
          )
          .join("")
      : `<li class="fa-li fa-none">No payees in this category among the top ones.</li>`;
    return `<div class="fa-box"><h3>Where it goes most${cat ? `: ${esc(cat.name)}` : ""}</h3><ol class="fa-ol">${rows}</ol></div>`;
  }

  _faLargest(d, ui, cat) {
    const slots = FAL.faSlots(d.categories);
    const names = Object.fromEntries(d.categories.map((c) => [c.key, c.name]));
    const list = d.largest.filter((p) => !cat || p.category === cat.key);
    const rows = list.length
      ? list
          .map(
            (p) =>
              `<li class="fa-li"><span class="fadot ${faCls(slots[p.category] ?? 0)}" aria-hidden="true"></span><span class="fa-lname">${esc(p.name)}<small>${esc(`${FAL.faWeek(p.date)} · ${names[p.category] || "Other"}${p.account ? ` · ${p.account}` : ""}`)}</small></span><b>${esc(FAL.fnDollars(p.amount_cents))}</b></li>`,
          )
          .join("")
      : `<li class="fa-li fa-none">None of the largest purchases are in this category.</li>`;
    return `<div class="fa-box"><h3>Largest purchases${cat ? `: ${esc(cat.name)}` : ""}</h3><ol class="fa-ol">${rows}</ol></div>`;
  }

  // Recurring charges: the same payee at a steady amount on a steady schedule, still going (the
  // API's strict rule, so a missed one is likelier than a false one). Follows the filter.
  _faRecurring(d, ui, cat) {
    const slots = FAL.faSlots(d.categories);
    const all = d.recurring || [];
    const list = all.filter((r) => !cat || r.category === cat.key);
    const total = list.reduce((s, r) => s + r.monthly_cents, 0);
    const rows = list.length
      ? list
          .map(
            (r) =>
              `<li class="fa-li"><span class="fadot ${faCls(slots[r.category] ?? 0)}" aria-hidden="true"></span><span class="fa-lname">${esc(r.name)}<small>${esc(`${FAL.fnMoney(r.amount_cents)} ${r.cadence} · ${r.count} charges since ${FAL.faWeek(r.first)} · next about ${FAL.faWeek(r.next)}`)}</small></span><b>${esc(`${FAL.fnDollars(r.monthly_cents)}/mo`)}</b></li>`,
          )
          .join("")
      : `<li class="fa-li fa-none">${all.length ? "None in this category." : "None found yet. A charge counts after 3 at a steady amount on a steady schedule."}</li>`;
    const cap = list.length
      ? `${FAL.fnDollars(total)} a month in all, in an average month. Same payee, amount within 10%, weekly, every 2 weeks or monthly, and still going.`
      : "Same payee, amount within 10%, weekly, every 2 weeks or monthly, and still going.";
    return `<div class="fa-box"><h3>Recurring charges${cat ? `: ${esc(cat.name)}` : ""}</h3><p class="fa-cap">${esc(cap)}</p><ol class="fa-ol">${rows}</ol></div>`;
  }

  // Unusual purchases (find_unusual): the last 30 days, each with what it was
  // measured against.
  _faUnusual(d, ui, cat) {
    const slots = FAL.faSlots(d.categories);
    const names = Object.fromEntries(d.categories.map((c) => [c.key, c.name]));
    const all = d.unusual || [];
    const list = all.filter((u) => !cat || u.category === cat.key);
    const rows = list.length
      ? list
          .map(
            (u) =>
              `<li class="fa-li"><span class="fadot ${faCls(slots[u.category] ?? 0)}" aria-hidden="true"></span><span class="fa-lname">${esc(u.name)}<small>${esc(`${FAL.faWeek(u.date)} · ${FAL.faUnusualWhy(u, names[u.category])}`)}</small></span><b>${esc(FAL.fnDollars(u.amount_cents))}</b></li>`,
          )
          .join("")
      : `<li class="fa-li fa-none">${all.length ? "None in this category." : "None in the last 30 days."}</li>`;
    return `<div class="fa-box"><h3>Unusual purchases, last 30 days${cat ? `: ${esc(cat.name)}` : ""}</h3><p class="fa-cap">Over 3x what that payee usually costs (once it has 4 earlier charges), or over the top 5% of its category (once that has 20); $50 and up.</p><ol class="fa-ol">${rows}</ol></div>`;
  }

  _faUnplaced(d) {
    if (!d.unplaced.length && !d.income_sources.length) return "";
    const inc = d.income_sources
      .map(
        (s) =>
          `<li class="fa-li"><span class="fadot fa-in-key" aria-hidden="true"></span><span class="fa-lname">${esc(s.name)}</span><b>${esc(FAL.fnDollars(s.total_cents))}</b></li>`,
      )
      .join("");
    const un = d.unplaced
      .map(
        (u) =>
          `<li class="fa-li"><span class="fadot fa-s0" aria-hidden="true"></span><span class="fa-lname">${esc(u.name)}<small>${esc(`${FAL.faWeek(u.date)}${u.account ? ` · ${u.account}` : ""}`)}</small></span><b>${esc(FAL.fnDollars(u.amount_cents))}</b></li>`,
      )
      .join("");
    const unBlock = un
      ? `<h4>Deposits Sol can't place</h4><p class="fa-cap">Not counted as income. Give them a category in Sure and they move.</p><ol class="fa-ol">${un}</ol>`
      : "";
    return `<div class="fa-box fa-wide fa-incbox"><div><h3>Income by source</h3><ol class="fa-ol">${inc || '<li class="fa-li fa-none">No income in these months.</li>'}</ol></div><div>${unBlock}</div></div>`;
  }

  _faNote(d) {
    const n = d.full_months;
    const how = n
      ? `the median of your ${n} full month${n === 1 ? "" : "s"}, rounded up to the next $10`
      : "an estimate from your spending so far per day, until there is a full month";
    const week =
      "A week's is the month's spread over its weeks (12 months over 52 weeks), rounded up to the next $5";
    return `<p class="fa-note"><b>Suggested limits</b> are ${esc(how)}. ${esc(week)}. They describe what you have spent, as a starting point for a limit you choose. They are not financial advice. Transfers between your own accounts and card payments are left out; refunds and paybacks lower their category.</p>`;
  }

  // ---- Hover and focus read-outs ----------------------------------------------------------------

  _faTipHide() {
    const tip = this.shadowRoot?.querySelector(".fa .fa-tip");
    if (tip) tip.hidden = true;
  }

  _faWire() {
    const root = this.shadowRoot;
    if (!root || FA_WIRED.has(root)) return;
    FA_WIRED.add(root);
    const show = (el, x, y) => {
      const box = el.closest(".fa");
      const tip = box?.querySelector(".fa-tip");
      if (!tip) return;
      const lines = String(el.getAttribute("data-tip") || "").split("\n");
      tip.innerHTML = `<b>${esc(lines[0])}</b>${lines
        .slice(1)
        .map((l) => `<span>${esc(l)}</span>`)
        .join("")}`;
      tip.hidden = false;
      const b = box.getBoundingClientRect();
      const w = tip.offsetWidth;
      const h = tip.offsetHeight;
      let left = x - b.left + 14;
      if (left + w > b.width - 8) left = x - b.left - w - 14;
      let top = y - b.top - h - 12;
      if (top < 8) top = y - b.top + 16;
      tip.style.left = `${Math.max(8, left)}px`;
      tip.style.top = `${top}px`;
    };
    const target = (event) => {
      const el = event.target?.closest?.("[data-tip]");
      return el && el.closest(".fa") ? el : null;
    };
    root.addEventListener(
      "pointermove",
      (event) => {
        if (event.pointerType === "touch") return;
        const el = target(event);
        if (el) show(el, event.clientX, event.clientY);
        else this._faTipHide();
      },
      { passive: true },
    );
    root.addEventListener("pointerleave", () => this._faTipHide(), { passive: true });
    root.addEventListener("focusin", (event) => {
      const el = target(event);
      if (!el) return this._faTipHide();
      const r = el.getBoundingClientRect();
      show(el, r.left + r.width / 2, r.top);
    });
    root.addEventListener("focusout", () => this._faTipHide());
  }
}
