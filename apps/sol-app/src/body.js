// The body picture for Gym: one original figure drawn as inline SVG,
// front and back side by side, in the "Aqua" line-art look: a thick
// contour round the figure (ink blue by day, cyan by night), thin lines between muscles, a
// tiled six-pack, and colour only where a muscle is worked. Darker aqua means worked more, in
// both themes. At md and lg a faint ground ring, two dashed scan lines and fine detail lines
// (fingers, quad heads, shin, shoulder blade) are added; none of them take taps. Every muscle of
// the plan's vocabulary is its own group (<g data-m="chest">), so a fill can be set per muscle;
// colours come from styles-gym.js (.bm rules and the --gy-* tokens), never from here.
//
//   bodyMap({ load, size, mode, target, label, tap, legend, sel, scale })
//     load    { muscle: number }  (pick mode: { muscle: "p" | "s" })
//     size    "xs" (day cards, the Today tile), "sm" (Edit days rows), "md" (workout), "lg" (full
//             width: reports, the pick sheet, a workout's summary)
//     mode    "focus"    muscles with load > 0 in teal (a day's focus)
//             "heat"     five aqua steps (logic.js gymHeat), with a legend unless legend: false:
//                        relative to the most-loaded muscle, or with scale "abs" fixed steps on
//                        weighted sets (1, 3, 5, 8, 12+; one workout)
//             "progress" heat for what is worked (fixed steps), plus `target` ({ muscle: 1 })
//                        not yet worked with a dashed edge (the workout screen)
//             "pick"     primary ("p", the deepest step) and secondary ("s", a light step with a
//                        dashed edge) muscles for a new exercise
//     scale   "abs" or "rel" for the heat steps (default: "abs" for progress, else "rel")
//     label   the text alternative; by default "Most used: chest, triceps, front delts" (heat),
//             "Works: chest, triceps" (focus) and so on, so colour is never the only carrier
//     tap     each muscle carries data-act="gym" data-action=<tap> data-m=<muscle>
//             (pass the action name, e.g. "muscle" or "pick-muscle")
//     tapName (muscle) -> spoken name of a tappable muscle (Explorer: "Chest. Open"); the
//             muscle groups then also carry role="button" and that aria-label
//     sel     one muscle id drawn with the thick selection edge
// Returns markup: <span class="bm bm-<size> bm-<mode>"><svg role="img">…</svg>[names][legend]</span>.
//
// Names: the build concatenates every module into one file, so this file's top-level names carry
// a BODY_ / body prefix.

import { esc } from "./constants.js";
import { solAppLogic } from "./logic.js";

// The left half of each view (the viewer's left) in a 100 x 216 box, mirrored across x = 50;
// `full` parts are drawn once. Proportions: head 17 wide (x 41.5 to 58.5), 25 tall, about 8.3
// heads tall; deltoids x 16.4 to 83.6 (3.95 heads, broad shoulders);
// waist x 35.2 to 64.8 (1.7 heads).
const BODY_MIRROR = "matrix(-1 0 0 1 100 0)";
const bodyPt = (p) => `${+p[0].toFixed(2)} ${+p[1].toFixed(2)}`;
// A polygon with rounded corners (the six-pack's tiles).
function bodyRounded(pts, r = 1.3) {
  const n = pts.length;
  let d = "";
  pts.forEach((p, i) => {
    const to = (q) => {
      const dx = q[0] - p[0],
        dy = q[1] - p[1],
        l = Math.hypot(dx, dy),
        k = Math.min(r, l / 2.2) / l;
      return [p[0] + dx * k, p[1] + dy * k];
    };
    d += `${i ? "L" : "M"}${bodyPt(to(pts[(i + n - 1) % n]))}Q${bodyPt(p)} ${bodyPt(to(pts[(i + 1) % n]))}`;
  });
  return d + "Z";
}
// Rectus abdominis: two columns of three tiles whose top follows the rib arch, then the long lower
// section narrowing to the pubis; the gap down the middle is the linea alba. The viewer's right
// column sits a little lower, as real abs are rarely level.
const BODY_ABS_L = [
  [
    [49.4, 60.2],
    [49.4, 69.6],
    [43.2, 68.8],
    [42.8, 65.8],
    [43.4, 62.6],
  ],
  [
    [49.4, 71],
    [49.4, 79],
    [42.9, 78.2],
    [42.4, 74.4],
    [42.9, 70.2],
  ],
  [
    [49.4, 80.4],
    [49.4, 88],
    [43.2, 87.4],
    [42.6, 83.6],
    [42.9, 79.6],
  ],
  [
    [49.4, 89.4],
    [49.4, 104.6],
    [46, 100.6],
    [43.7, 95],
    [43.3, 88.8],
  ],
];
const BODY_ABS_DY = [0.9, 0.9, 0.7, 0];
const BODY_ABS = BODY_ABS_L.flatMap((t, i) => [
  bodyRounded(t),
  bodyRounded(t.map(([x, y]) => [100 - x, y + BODY_ABS_DY[i]])),
]).map((d) => ({ full: d }));

const BODY_HEAD =
  "M50 3C55.6 3 58.5 7 58.5 12.8C58.5 16.6 58 19.4 57 21.6Q55 26.2 52.4 27.6Q51.2 28.2 50 28.2Q48.8 28.2 47.6 27.6Q45 26.2 43 21.6C42 19.4 41.5 16.6 41.5 12.8C41.5 7 44.4 3 50 3Z";
const BODY_EAR = "M42 12.4Q39.6 12 39.6 15Q39.8 18.8 42.3 19.8Z";
const BODY_PALM =
  "M9.6 114.6L14.8 115.2Q15.8 119 15.4 122.6Q15 127 13.2 129.8Q11.2 131.6 9.4 130.4Q7.8 128.8 7.8 124.4Q7.8 118.4 9.6 114.6Z";
const BODY_THUMB = "M14.8 117Q17.4 118 17.6 121.2Q17.6 123.8 15.8 124.2Q15 122 15.2 119Z";
const BODY_SIDE_DELT =
  "M25.2 36.8Q18.6 37.6 16.8 44.4Q15.6 50 16.4 55.6Q17.6 61 20.8 64.6L22.6 61.4Q21.2 55 21.6 49Q22.4 41.6 25.2 36.8Z";
const BODY_FOREARM =
  "M13.2 88.6Q15.8 90.2 18.4 92.2Q19.8 91.4 21.8 88.4C22.8 94 21.8 99 19.8 104C17.8 109 16 112 14.8 115.2L9.6 114.6C9 108 9.2 101 10.6 96C11.2 92.6 12 90.2 13.2 88.6Z";
const BODY_ARM_OUT = "M16.4 55.6Q17.6 61 20.8 64.6";
const BODY_FINGERS = "M11 123Q10.6 126.4 10.8 129.4M13 122.8Q13 126 12.8 128.8";
const BODY_FRONT = {
  skin: [
    { d: BODY_EAR },
    {
      full: true,
      d: "M44.2 20L55.8 20Q56.2 26.5 56.4 30Q56.6 34 54.6 37.8Q52.2 37.8 50 39.4Q47.8 37.8 45.4 37.8Q43.39 34 43.6 30Q43.8 26.5 44.2 20Z",
    },
    { full: true, d: BODY_HEAD },
    { d: BODY_PALM },
    { d: BODY_THUMB },
    { d: "M38.6 151C39 146.8 44.4 146.8 44.8 151C44.4 155.4 39 155.4 38.6 151Z" },
    {
      d: "M40 198L44.8 198Q46.4 202 46 206Q45.6 210.8 42.6 211.6L35.6 211.6Q33 211.2 33.6 208.8Q36.8 205 40 198Z",
    },
  ],
  muscles: {
    traps: [
      "M43.7 26.6Q40.03 31.8 32.18 33.8Q27.7 35 25.2 36.8Q27.25 37.4 29.27 38.8C33.3 37.2 40.25 36.8 45.4 37.8Q43.39 34 43.6 30Z",
    ],
    chest: [
      "M50 40.2Q47.6 38.6 45.4 37.8C40.25 36.8 33.3 37.2 29.27 38.8Q26.4 44 26.2 52Q26.6 56 28.91 58.6C32.1 62.4 38.01 63.4 42.52 62.2Q47 61 50 58.4Z",
    ],
    front_delts: [
      "M29.27 38.8Q27.25 37.4 25.2 36.8Q22.4 41.6 21.6 49Q21.2 55 22.6 61.4Q24.8 57.4 26.2 52Q26.4 44 29.27 38.8Z",
    ],
    side_delts: [BODY_SIDE_DELT],
    triceps: [BODY_ARM_OUT + "Q16.8 68.4 15.6 76Q14.8 82 13.2 88.6Q11.4 82 12 73Q12.8 61.4 16.4 55.6Z"],
    biceps: [
      "M20.8 64.6L22.6 61.4Q24.8 57.4 26.2 52Q26.4 62 24.8 71Q23.6 80 21.8 88.4Q19.8 91.4 18.4 92.2Q15.8 90.2 13.2 88.6Q14.8 82 15.6 76Q16.8 68.4 20.8 64.6Z",
    ],
    forearms: [BODY_FOREARM],
    abs: BODY_ABS,
    obliques: [
      "M28.91 58.6C32.1 62.4 38.01 63.4 42.52 62.2L41.88 70Q41.4 78 41.8 86Q42.2 94 45 101.8Q40 97.6 34.6 95.4Q35.2 92 35.2 88Q34.6 81 32.4 73.6Q29.95 66 28.91 58.6Z",
    ],
    adductors: [
      "M45 101.8Q47.6 104.6 50 107.2L50 109C49.6 115 48.9 121 48.4 127.2Q44.2 118.6 42.8 110.4Q43.6 105.6 45 101.8Z",
    ],
    quads: [
      "M34.6 95.4Q40 97.6 45 101.8Q43.6 105.6 42.8 110.4Q44.2 118.6 48.4 127.2C47.8 134 50.4 141 47.6 151L44.8 151C44.4 146.8 39 146.8 38.6 151L35.6 151C33.6 142 29.2 130 28.9 120C28.5 111 30.6 101 34.6 95.4Z",
    ],
    calves: [
      "M35.6 151L38.6 151C39 155.4 44.4 155.4 44.8 151L47.6 151C50 159 50 170 48.2 178C46.8 186 45.2 192 44.8 198L40 198C39 192 35.4 186 33.8 176C32 167 32.6 158 35.6 151Z",
    ],
  },
  // Faint lines (md and lg only): neck tendon, pec fold, serratus, quad heads, shin, fingers.
  detail:
    "M45.6 29.4Q47.4 34 49.2 38M30.83 64.6L34.17 63.8M32.35 69L35.16 68.2M37.4 100Q32.8 122 37.6 146M44.6 132Q43 141 44.2 148M42 158Q41.4 176 42.4 194" +
    BODY_FINGERS,
};
const BODY_BACK = {
  skin: [
    { d: BODY_EAR },
    { full: true, d: "M44.2 20L55.8 20L56.8 30L43.16 30Z" },
    { full: true, d: BODY_HEAD },
    { d: BODY_PALM },
    { d: BODY_THUMB },
    { d: "M39.8 151L41.6 148.4L43.4 151L41.6 153.6Z" },
    {
      d: "M40.4 198L44.8 198Q47 202 46.6 207.2Q46 211.6 42.6 211.8Q39.2 211.8 38.6 207.4Q38.4 202 40.4 198Z",
    },
  ],
  muscles: {
    traps: [
      "M50 20.6Q47.4 21 45.6 22.6Q45 28 43.39 30.6Q39.58 33.4 32.18 34.2Q27.7 35 25.2 36.8Q29.49 41.4 35.09 43.6Q40.7 46.6 42.94 52Q44.4 57 45.6 62Q47 70 50 79Z",
    ],
    rear_delts: [
      "M25.2 36.8Q22.4 41.6 21.6 49Q21.2 55 22.6 61.4Q24.8 58 27.02 55.4Q28.37 53.8 29.04 52.8Q32.85 48.6 35.09 43.6Q29.49 41.4 25.2 36.8Z",
    ],
    side_delts: [BODY_SIDE_DELT],
    upper_back: [
      "M35.09 43.6Q40.7 46.6 42.94 52Q44.4 57 45.6 62Q37.37 58.4 29.04 52.8Q32.85 48.6 35.09 43.6Z",
    ],
    lats: [
      "M29.04 52.8Q37.37 58.4 45.6 62Q47 70 50 79L50 81.6Q42.6 84.6 35.4 90.4Q35 84 33 75Q29.87 67 28.32 59.6Q28.14 55.6 29.04 52.8Z",
    ],
    lower_back: ["M50 81.6Q42.6 84.6 35.4 90.4Q35.2 93 34.8 96.6Q42.6 98.6 50 104.6Z"],
    triceps: [
      BODY_ARM_OUT +
        "L22.6 61.4Q24.8 58 27.02 55.4Q26.4 62 24.8 71Q23.6 80 21.8 88.4Q19.8 91.4 18.4 92.2Q15.8 90.2 13.2 88.6Q11.4 82 12 73Q12.8 61.4 16.4 55.6Z",
    ],
    forearms: [BODY_FOREARM],
    glutes: [
      "M42.5 99.6Q46.3 101.6 50 104.6L50 119C47 125 37 125.4 31 116.4C30.7 112.7 30.95 109 31.63 105.6Q39.4 105.4 42.5 99.6Z",
    ],
    // Hip abductors (gluteus medius, with TFL beside it): the upper outer corner of the hip,
    // cut from the glutes along the same top and outer edges.
    abductors: ["M34.8 96.6Q38.7 97.6 42.5 99.6Q39.4 105.4 31.63 105.6C32.3 102.2 33.4 99.1 34.8 96.6Z"],
    hamstrings: [
      "M31 116.4C37 125.4 47 125 50 119L49.4 124C48.8 132 48 142 47.6 151L43.4 151L41.6 148.4L39.8 151L35.6 151C33.8 143 29.4 132 28.9 124C28.7 120.4 29.6 118 31 116.4Z",
    ],
    calves: [
      "M35.6 151L39.8 151L41.6 153.6L43.4 151L47.6 151C50.2 159 50 170 48 179C46.6 186 45.2 192 44.8 198L40.4 198C39.4 192 35.8 184 34.2 175C32.4 167 32.6 158 35.6 151Z",
    ],
  },
  // Faint lines: shoulder blade, triceps horseshoe, erectors, hamstring split, calf heads, Achilles.
  detail:
    "M33.3 48.6Q38.01 53.2 43.6 55.6M14.8 81Q16.6 72.4 20 71.8Q23.2 72.4 23.6 81M45.6 84Q44.8 91 46.2 99M40.6 125.6Q41.4 138 41.6 148.4M41.6 153.6Q41.8 164 41.6 173M34.6 170Q37 178 41.2 181M48.4 172Q46.8 181 42.2 185M41.8 186Q42.2 192 42.6 197" +
    BODY_FINGERS,
};
export const BODY_VIEWS = { front: BODY_FRONT, back: BODY_BACK };

// A string is a left-half path drawn twice (itself and mirrored); { full } is drawn once.
const bodyOne = (p) =>
  typeof p === "string"
    ? `<path d="${p}"/><path d="${p}" transform="${BODY_MIRROR}"/>`
    : `<path d="${p.full || p.d}"/>`;
const part = (p) => (p.full ? `<path d="${p.d}"/>` : bodyOne(p.d));

// The class a muscle's group gets in each mode.
function muscleClass(m, mode, load, levels, target) {
  if (mode === "pick") return load[m] === "p" ? "pri" : load[m] === "s" ? "sec" : "";
  if (mode === "focus") return load[m] > 0 ? "on" : "";
  if (levels[m]) return `h${levels[m]}`;
  if (mode === "progress" && target?.[m]) return "tg";
  return "";
}

// The default text alternative: what the picture shows, in words.
export function bodyLabel({ load = {}, mode = "heat", target = null } = {}) {
  const L = solAppLogic;
  const names = (list) => list.map((m) => L.gymName(m).toLowerCase()).join(", ");
  if (mode === "pick") {
    const p = Object.keys(load).filter((m) => load[m] === "p");
    const s = Object.keys(load).filter((m) => load[m] === "s");
    if (!p.length && !s.length) return "Body picture, no muscles picked";
    return `Body picture. Primary: ${p.length ? names(p) : "none"}. Secondary: ${s.length ? names(s) : "none"}`;
  }
  if (mode === "focus") {
    const on = L.GYM_MUSCLES.filter((m) => load[m] > 0);
    return on.length ? `Body picture. Works: ${names(on)}` : "Body picture";
  }
  const top = L.gymRanked(load, 3).map((x) => x.muscle);
  const rest = mode === "progress" && target ? L.GYM_MUSCLES.filter((m) => target[m] && !(load[m] > 0)) : [];
  const parts = [top.length ? `Most used: ${names(top)}` : "Nothing logged yet"];
  if (rest.length) parts.push(`still to work: ${names(rest)}`);
  return `Body picture. ${parts.join("; ")}`;
}

export function bodyMap({
  load = {},
  size = "md",
  mode = "heat",
  target = null,
  label = null,
  tap = null,
  tapName = null,
  legend = true,
  sel = null,
  scale = null,
} = {}) {
  const L = solAppLogic;
  // One workout (progress, and its summary with scale "abs") on fixed steps; reports relative.
  const sc = scale || (mode === "progress" ? "abs" : "rel");
  const levels = mode === "heat" || mode === "progress" ? L.gymHeat(load, sc) : {};
  const big = size === "md" || size === "lg";
  const view = (key, dx) => {
    const v = BODY_VIEWS[key];
    // Unlit muscles first, then lit ones, then the selected one, so the edges of what is lit
    // (and the selection's thicker edge) are drawn on top of their neighbours.
    const muscles = Object.entries(v.muscles)
      .map(([m, ds]) => {
        const cls = muscleClass(m, mode, load, levels, target);
        const named = tap && tapName ? ` role="button" aria-label="${esc(tapName(m))}"` : "";
        const hit = tap ? ` data-act="gym" data-action="${esc(tap)}" data-m="${m}"${named}` : "";
        const rank = (sel === m ? 2 : 0) + (cls ? 1 : 0);
        return {
          rank,
          html: `<g class="m${cls ? ` ${cls}` : ""}${sel === m ? " sel" : ""}" data-m="${m}"${hit}>${ds.map(bodyOne).join("")}</g>`,
        };
      })
      .sort((a, b) => a.rank - b.rank)
      .map((x) => x.html)
      .join("");
    // The contour (bm-ol) and a base fill (bm-base) are every shape at once, wider than the
    // muscles' own lines, so the outer edge reads as one band round the figure.
    const sil = v.skin.map(part).join("") + Object.values(v.muscles).flat().map(bodyOne).join("");
    const ring = big ? `<ellipse class="bm-ring" cx="50" cy="211.8" rx="21" ry="2.6"/>` : "";
    const det = big ? `<g class="bm-det">${bodyOne(v.detail)}</g>` : "";
    return `<g transform="translate(${dx} 0)">${ring}<g class="bm-ol">${sil}</g><g class="bm-base">${sil}</g><g class="bm-skin">${v.skin.map(part).join("")}</g>${muscles}${det}</g>`;
  };
  const text = label || bodyLabel({ load, mode, target });
  // md and lg: the night glow filter and two faint scan lines. Several figures on one page share
  // the id; the filter has no colour of its own (it blurs the muscle it is applied to), so
  // whichever copy the url() finds draws the same glow.
  const defs = big
    ? `<defs><filter id="bmb-glow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="1.7" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><path class="bm-scan" d="M0 46.5H212M0 140.5H212"/>`
    : "";
  const svg = `<svg class="bm-svg" viewBox="0 0 212 216" role="img" aria-label="${esc(text)}" focusable="false">${defs}${view("front", 2)}${view("back", 110)}</svg>`;
  const names = big
    ? `<span class="bm-names" aria-hidden="true"><span>Front</span><span>Back</span></span>`
    : "";
  const key =
    (mode === "heat" || mode === "progress") && legend && big
      ? sc === "abs"
        ? `<span class="bm-legend abs" aria-hidden="true"><span>1 set</span>${[1, 2, 3, 4, 5].map((n) => `<i class="h${n}" title="${L.GYM_HEAT_STEPS[n - 1]}+"></i>`).join("")}<span>${L.GYM_HEAT_STEPS[4]}+ sets</span></span>`
        : `<span class="bm-legend" aria-hidden="true"><span>Less</span>${[1, 2, 3, 4, 5].map((n) => `<i class="h${n}"></i>`).join("")}<span>More</span><span class="bm-lnote">vs. the most worked</span></span>`
      : "";
  return `<span class="bm bm-${size} bm-${mode}">${svg}${names}${key}</span>`;
}

// ---- Muscle icon (Explorer) -----------------------------------------------------------------
// bodyIcon(muscle, { size }): the same Aqua figure cropped to a square round one muscle, that
// muscle filled, the rest of the figure a pale outline for context. Used wherever Explorer names a
// muscle or a lift's main muscle (rows 52 px, lift and record rows 40, the lift page 48, the muscle
// page 88). Decorative: the name always sits beside it, so it is aria-hidden.
// Each crop is [view, centre x, centre y, side] in the figure's 100 x 216 box. A symmetric muscle
// shows both sides where both fit (chest, back, legs, core) and one side where a whole figure
// would make it too small (arms, front delts). The three delts are told apart by view and crop:
// front delts close round one shoulder from the front, with the chest beside it; side delts the
// whole chest and both shoulders from the front, the caps at the outside edges; rear delts from
// the back with both shoulder blades.
// Strokes do not scale (styles-gym-explorer.js), so every crop draws with the same line weight;
// only the shapes that reach into the crop are drawn.
// Drawn once: each crop is a <symbol id="gyi-<muscle>"> in one hidden sprite (bodyIconSprite),
// which the panel adds to its shadow root once (gym-explorer.js _gymXSprite), and every icon is a
// <use> of it, so a list of 32 lifts carries 32 short references instead of 32 copies of the
// figure. Colours and line weights are inline styles on the symbol's own groups that read the
// tile's --mi-* properties through inheritance from the <use>, so both themes and every size look
// as before.
const BODY_ICON_CROPS = {
  chest: ["front", 50, 46, 60],
  front_delts: ["front", 31, 49, 34],
  side_delts: ["front", 50, 50, 86],
  rear_delts: ["back", 50, 44, 72],
  biceps: ["front", 23, 70, 58],
  triceps: ["back", 23, 70, 58],
  forearms: ["front", 22, 100, 60],
  abs: ["front", 50, 78, 64],
  obliques: ["front", 50, 78, 64],
  traps: ["back", 50, 40, 64],
  lats: ["back", 50, 64, 72],
  upper_back: ["back", 50, 52, 64],
  lower_back: ["back", 50, 86, 64],
  glutes: ["back", 50, 108, 64],
  hamstrings: ["back", 50, 132, 72],
  quads: ["front", 50, 126, 76],
  adductors: ["front", 50, 118, 64],
  abductors: ["back", 50, 103, 46],
  calves: ["back", 50, 168, 76],
};
const bodyIconMemo = new Map();
// The box a path's numbers span (control points included: a little generous, which is fine).
function bodyIconBox(d, mirror) {
  const n =
    String(d)
      .match(/-?\d*\.?\d+/g)
      ?.map(Number) || [];
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (let i = 0; i + 1 < n.length; i += 2) {
    const x = mirror ? 100 - n[i] : n[i];
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, n[i + 1]);
    y1 = Math.max(y1, n[i + 1]);
  }
  return [x0, y0, x1, y1];
}
// Every path of one part as [d, mirrored] pairs, as bodyOne and part draw them.
const bodyIconPaths = (p) =>
  typeof p === "string"
    ? [
        [p, false],
        [p, true],
      ]
    : p.full === true
      ? [[p.d, false]]
      : p.full
        ? [[p.full, false]]
        : [
            [p.d, false],
            [p.d, true],
          ];
function bodyIconDraw(list, box) {
  const [bx0, by0, bx1, by1] = box;
  return list
    .filter(([d, m]) => {
      const [x0, y0, x1, y1] = bodyIconBox(d, m);
      return x1 >= bx0 && x0 <= bx1 && y1 >= by0 && y0 <= by1;
    })
    .map(
      ([d, m]) =>
        `<path d="${d}"${m ? ` transform="${BODY_MIRROR}"` : ""} vector-effect="non-scaling-stroke"/>`,
    )
    .join("");
}
function bodyIconSymbol(id) {
  if (bodyIconMemo.has(id)) return bodyIconMemo.get(id);
  const crop = BODY_ICON_CROPS[id];
  const v = crop && BODY_VIEWS[crop[0]];
  if (!v) return "";
  const [, cx, cy, s] = crop;
  const box = [cx - s / 2, cy - s / 2, cx + s / 2, cy + s / 2];
  const skin = v.skin.flatMap(bodyIconPaths);
  const others = Object.entries(v.muscles)
    .filter(([m]) => m !== id)
    .flatMap(([, ds]) => ds.flatMap(bodyIconPaths));
  const target = (v.muscles[id] || []).flatMap(bodyIconPaths);
  const sil = bodyIconDraw([...skin, ...others, ...target], box);
  // o: the contour band, b: a base under everything, k: skin, x: the other muscles, t: this one.
  // A <use> instance takes no rule from the page's stylesheet, only what the symbol itself
  // carries and what it inherits from the <use>: so each group's paint is an inline style
  // reading the tile's --mi-* properties (styles-gym-explorer.js), which differ by size and theme.
  const g = (cls, style, paths) => `<g class="${cls}" style="${style}">${paths}</g>`;
  const sym = `<symbol id="gyi-${id}" viewBox="${box[0]} ${box[1]} ${s} ${s}" preserveAspectRatio="xMidYMid slice" style="stroke-linejoin:round;stroke-linecap:round">${g("o", "fill:none;stroke:var(--mi-oc);stroke-width:var(--mi-o)", sil)}${g("b", "fill:var(--gy-skin);stroke:var(--gy-skin);stroke-width:1", sil)}${g("k", "fill:var(--gy-skin);stroke:var(--mi-kc);stroke-width:0.8", bodyIconDraw(skin, box))}${g("x", "fill:var(--mi-xf);stroke:var(--mi-xc);stroke-width:var(--mi-x)", bodyIconDraw(others, box))}${g("t", "fill:var(--mi-tf);stroke:var(--mi-tc);stroke-width:var(--mi-t)", bodyIconDraw(target, box))}</symbol>`;
  bodyIconMemo.set(id, sym);
  return sym;
}
// The sprite: every crop as a symbol, in an SVG that takes no space and is never seen.
let bodyIconSpriteMemo = null;
export function bodyIconSprite() {
  bodyIconSpriteMemo ||= `<svg class="gy-sprite" aria-hidden="true" focusable="false"><defs>${Object.keys(BODY_ICON_CROPS).map(bodyIconSymbol).join("")}</defs></svg>`;
  return bodyIconSpriteMemo;
}
// One icon: a tile with a <use> of its symbol (the sprite must be in the same shadow root).
export function bodyIcon(id, { size = 52 } = {}) {
  const px = Number(size) || 52;
  const known = Boolean(BODY_ICON_CROPS[id] && BODY_VIEWS[BODY_ICON_CROPS[id][0]]);
  const cls = px >= 72 ? " lg" : px < 48 ? " sm" : "";
  return `<span class="gy-mi${known ? cls : " none"}" style="--mi:${px}px" aria-hidden="true">${known ? `<svg focusable="false"><use href="#gyi-${id}"></use></svg>` : ""}</span>`;
}
