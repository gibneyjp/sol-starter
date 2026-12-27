// Gym charts (Explorer): markup only, no state and no listeners. The line chart on the lift
// page with its read-out, the mini trend on a lift row, the weekly bars on the muscle page, and
// the change chip. Each returns markup styled by styles-gym-explorer.js with the app's tokens,
// right in both themes, and carries a spoken text alternative (role="img" with the numbers).
// The line chart's drag (tap or drag along the plot to read one session) is a recogniser in
// panel/gym-explorer.js (_gymXWire) under the app's render lock; it moves the read-out in
// the DOM from the data-* values each dot carries, so nothing is drawn again under the finger.
//
// Names here start gyc / GYC_ (the build puts every file in one scope).

import { esc } from "./constants.js";
import { solAppLogic } from "./logic.js";

const GYC_L = solAppLogic;
// "Dec 1".
const gycShort = (iso) =>
  iso
    ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      })
    : "";
const gycPct = (v) => Math.round(v * 1000) / 10;
const gycDays = (a, b) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 864e5);
const gycIcon = (name) => `<ha-icon icon="${name}" aria-hidden="true"></ha-icon>`;

// A "nice" step for about `n` intervals over `span`.
function gycStep(span, n = 3) {
  const raw = span / n;
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

// An honest value scale: the data's range padded 15% each way and never narrower than
// max(minSpan, minSpanPct of the middle), so a flat series draws flat in the middle instead of
// stretched into a cliff; on nice steps, never below 0.
export function gycScale(values, { minSpanPct = 0.08, minSpan = 4 } = {}) {
  const v = values.filter(Number.isFinite);
  let lo = v.length ? Math.min(...v) : 0;
  let hi = v.length ? Math.max(...v) : 1;
  const mid = (lo + hi) / 2;
  const want = Math.max(minSpan, Math.abs(mid) * minSpanPct);
  if (hi - lo < want) [lo, hi] = [mid - want / 2, mid + want / 2];
  const pad = (hi - lo) * 0.15;
  lo = Math.max(0, lo - pad);
  hi += pad;
  const step = gycStep(hi - lo, 3);
  return { min: Math.floor(lo / step) * step, max: Math.ceil(hi / step) * step, step };
}

// The large line chart.
//   id        stable id (the panel keeps the picked point per id; put the lift, metric and range
//             in it, so another metric or range starts on the newest)
//   points    [{ date: "YYYY-MM-DD", value, label: "227 lb", detail: "from 205 × 3" }], oldest first
//   sel       the index picked, or null for the newest
//   from, to  the date domain (default: first and last point; `to` usually today, so the time
//             since the last session shows as space)
//   name      what the values are, spoken; fmt (v) -> y label; unit beside the y axis
//   height    the plot's height in px
export function gycLineChart({
  id,
  points = [],
  sel = null,
  from = null,
  to = null,
  name = "",
  unit = "lb",
  fmt = (v) => GYC_L.gymW(v),
  height = 176,
} = {}) {
  const pts = points.filter((p) => p && p.date && Number.isFinite(p.value));
  if (!pts.length)
    return `<div class="gy-lc gy-lc-empty" style="--gyh:${height}px"><p class="gy-none">Nothing in this range.</p></div>`;
  const d0 = from || pts[0].date;
  const d1 = to || pts[pts.length - 1].date;
  const span = Math.max(1, gycDays(d0, d1));
  const sc = gycScale(pts.map((p) => p.value));
  const xOf = (d) => Math.min(1, Math.max(0, gycDays(d0, d) / span));
  const yOf = (v) => 1 - (v - sc.min) / (sc.max - sc.min || 1);
  const at = sel != null && sel >= 0 && sel < pts.length ? sel : pts.length - 1;
  const line = pts.map((p) => `${gycPct(xOf(p.date))},${gycPct(yOf(p.value))}`).join(" ");
  const readOut = (p) => `${gycShort(p.date)}${p.detail ? ` · ${p.detail}` : ""}`;
  const dots = pts
    .map(
      (p, i) =>
        `<i class="gy-dot${i === pts.length - 1 ? " now" : ""}${i === at ? " sel" : ""}" style="left:${gycPct(xOf(p.date))}%;top:${gycPct(yOf(p.value))}%" data-i="${i}" data-v="${esc(p.label)}" data-d="${esc(readOut(p))}"></i>`,
    )
    .join("");
  // Date labels: the domain's two ends, and the middle once the span is long enough to need it.
  const xl = [
    [d0, 0, "s"],
    ...(span >= 42 ? [[GYC_L.addDays(d0, Math.round(span / 2)), 0.5, "m"]] : []),
    [d1, 1, "e"],
  ];
  const xlab = xl
    .map(([d, x, k]) => `<span class="gy-xl ${k}" style="left:${x * 100}%">${esc(gycShort(d))}</span>`)
    .join("");
  const sp = pts[at];
  const first = pts[0];
  const last = pts[pts.length - 1];
  const lo = pts.reduce((a, b) => (b.value < a.value ? b : a));
  const hi = pts.reduce((a, b) => (b.value > a.value ? b : a));
  const n = pts.length;
  const spoken = `${name}, ${n} session${n === 1 ? "" : "s"} from ${gycShort(first.date)} to ${gycShort(last.date)}: ${n > 1 ? `from ${first.label} to ${last.label}, lowest ${lo.label}, highest ${hi.label}` : first.label}.`;
  return `<div class="gy-lc" data-gy-chart="${esc(id)}" data-noswipe style="--gyh:${height}px">
    <div class="gy-ro" aria-hidden="true"><b class="gy-ro-v">${esc(sp.label)}</b><span class="gy-ro-d">${esc(readOut(sp))}</span></div>
    <div class="gy-lc-body" role="img" aria-label="${esc(spoken)}">
      <div class="gy-lc-y" aria-hidden="true"><span class="t">${esc(fmt(sc.max))}</span><span class="b">${esc(fmt(sc.min))}</span>${unit ? `<span class="u">${esc(unit)}</span>` : ""}</div>
      <div class="gy-lc-plot" data-nodrag aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><line x1="0" x2="100" y1="50" y2="50"></line>${n > 1 ? `<polyline points="${line}"></polyline>` : ""}</svg><i class="gy-cross" style="left:${gycPct(xOf(sp.date))}%"></i>${dots}</div>
      <div class="gy-lc-x" aria-hidden="true">${xlab}</div>
    </div>
  </div>`;
}

// A mini trend for a lift row: an honest scale (at least ±4% round the middle, so a flat series
// is a flat line), the newest point a dot.
export function gycMiniTrend(values = [], { colour = "sky", label = null } = {}) {
  const v = values.filter(Number.isFinite);
  if (v.length < 2) return `<span class="gy-mini none" aria-hidden="true"></span>`;
  const sc = gycScale(v, { minSpanPct: 0.08, minSpan: 2 });
  const x = (i) => gycPct(i / (v.length - 1));
  const y = (val) => gycPct(1 - (val - sc.min) / (sc.max - sc.min || 1));
  const line = v.map((val, i) => `${x(i)},${y(val)}`).join(" ");
  const spoken =
    label || `Trend over ${v.length} sessions: ${GYC_L.gymW(v[0])} to ${GYC_L.gymW(v[v.length - 1])}`;
  return `<span class="gy-mini c-${esc(colour)}" role="img" aria-label="${esc(spoken)}"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><polyline points="${line}"></polyline></svg><i style="left:${x(v.length - 1)}%;top:${y(v[v.length - 1])}%"></i></span>`;
}

// Weekly bars: sets where it is a main muscle solid, helping sets (each counting half) lighter on
// top, the 10 to 20 band shaded behind, each week labelled by its Monday (the month where it
// changes). weeks: [{ week_start, main, help }] oldest first; the week holding `today` is drawn
// as in progress.
export function gycWeekBars({ weeks = [], band = null, height = 120, label = "", today = null } = {}) {
  if (!weeks.length) return `<p class="gy-none">No weeks yet.</p>`;
  const tot = (w) => (Number(w.main) || 0) + 0.5 * (Number(w.help) || 0);
  const max = Math.max(band ? band[1] * 1.15 : 1, ...weeks.map(tot), 1);
  const thisWeek = today ? GYC_L.gymWeekStart(today) : null;
  let lastMonth = null;
  // The band is drawn inside each column's track (so it lines up with the bars exactly) and
  // reaches into the gaps, reading as one shaded strip across the chart.
  const bandEl = band
    ? `<span class="gy-wb-band" style="bottom:${gycPct(band[0] / max)}%;height:${gycPct((band[1] - band[0]) / max)}%"></span>`
    : "";
  const cols = weeks
    .map((w, i) => {
      const main = Number(w.main) || 0;
      const help = 0.5 * (Number(w.help) || 0);
      const t = main + help;
      const d = new Date(`${w.week_start}T12:00:00`);
      const mon = d.toLocaleDateString("en-US", { month: "short" });
      const showMon = mon !== lastMonth;
      lastMonth = mon;
      const cur = w.week_start === thisWeek;
      return `<span class="gy-wb-col${cur ? " now" : ""}"><span class="gy-wb-v">${t ? Math.round(t) : ""}</span><span class="gy-wb-track">${bandEl}${help ? `<i class="h" style="height:${gycPct(help / max)}%;bottom:${gycPct(main / max)}%"></i>` : ""}${main ? `<i class="m" style="height:${gycPct(main / max)}%"></i>` : ""}</span><span class="gy-wb-l">${showMon || i === 0 ? `<small>${esc(mon)}</small>` : "<small>&nbsp;</small>"}${d.getDate()}</span></span>`;
    })
    .join("");
  const spoken = `${label ? `${label}, ` : ""}sets a week, oldest first: ${weeks.map((w) => `week of ${gycShort(w.week_start)} ${Math.round(tot(w) * 10) / 10}`).join("; ")}${band ? `. Shaded: ${band[0]} to ${band[1]}.` : ""}`;
  return `<div class="gy-wb" style="--n:${weeks.length};--gyh:${height}px" role="img" aria-label="${esc(spoken)}"><div class="gy-wb-grid">${cols}</div></div>`;
}

// A change chip: up (mint), same and down (quiet), with an arrow and its text ("+4 lb", "holding").
export function gycChip(status, text) {
  if (!text) return "";
  if (status === "up")
    return `<span class="dchip c-mint gy-xchip">${gycIcon("mdi:arrow-up")}${esc(text)}</span>`;
  if (status === "down")
    return `<span class="dchip quiet gy-xchip">${gycIcon("mdi:arrow-down")}${esc(text)}</span>`;
  if (status === "same")
    return `<span class="dchip quiet gy-xchip">${gycIcon("mdi:equal")}${esc(text)}</span>`;
  return `<span class="dchip quiet gy-xchip">${esc(text)}</span>`;
}

export const gycShortDate = gycShort;
