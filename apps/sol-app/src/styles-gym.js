// CSS for Gym (panel/gym*.js and body.js): the Gym page, the workout screen, the finish and
// past-workout view, Edit days and the reports. Loaded after styles-plan.js; font sizes in px are
// scaled by --u like the rest. Colours are the tokens from styles.js, plus the body picture's own
// tokens below (--gy-*, the aqua palette), the one place with literal colours in this file. Class names start "gy-" (page and sheets) and "bm" (body).

export const STYLES_GYM = `
/* Body picture tokens. edge: the contour round the figure; base: the fill under
   it; off: an unworked muscle; line: the lines between muscles; skin: head, neck, hands, knees,
   feet; det: the faint detail lines; fx: the ground ring and scan lines. The heat ramp h1..h5
   runs pale aqua to deep petrol in both themes, darker = worked more (hNs is each step's edge),
   so the order reads without colour too (the ranked list and the text alternative say it in
   words). on: a day's focus; tg/tgf: a target not yet worked (dashed edge, faint fill); sel: the
   selected muscle's edge; chip: the legend chips' default edge. Night: a cyan contour on navy,
   lit muscles carry a light rim, and the top steps glow (body.js #bmb-glow). */
:host {
  --gy-edge: #0f3a4f; --gy-base: #c9dcd6; --gy-off: #e3ece4; --gy-line: #2e6678; --gy-skin: #f3eedb;
  --gy-det: #8fb0b2; --gy-fx: #0f3a4f;
  --gy-h1: #c6ecdd; --gy-h1s: #4a9a8c;
  --gy-h2: #84d2bc; --gy-h2s: #2a8574;
  --gy-h3: #33a88f; --gy-h3s: #136b5b;
  --gy-h4: #10775f; --gy-h4s: #06473a;
  --gy-h5: #053f32; --gy-h5s: #011a14;
  --gy-on: #0f8a76; --gy-ons: #054a3f;
  --gy-tg: #0f7c69; --gy-tgf: #cde6da; --gy-sel: #0a1f33;
  --gy-chip: #2e6678; --gy-names: var(--gy-line); --gy-pri-text: #fff1c9;
}
:host([dark]) {
  --gy-edge: #6cecff; --gy-base: #0c1a33; --gy-off: #13254a; --gy-line: #2a7f9a; --gy-skin: #10203e;
  --gy-det: #22597a; --gy-fx: #4fd8f0;
  --gy-h1: #94e9d4; --gy-h1s: #c8fff1;
  --gy-h2: #4fd6bb; --gy-h2s: #a6fbe6;
  --gy-h3: #17b399; --gy-h3s: #92fae4;
  --gy-h4: #0b8a72; --gy-h4s: #8affe2;
  --gy-h5: #056450; --gy-h5s: #c2fff2;
  --gy-on: #12a88f; --gy-ons: #b4fff0;
  --gy-tg: #9ff4ff; --gy-tgf: #12304e; --gy-sel: #ffffff;
  --gy-chip: #4fb6cc; --gy-names: var(--gy-h2s);
}

/* ---- The body picture (body.js bodyMap). Strokes are in viewBox units, so lines scale with the
   figure; each size sets its own widths: --bm-ow the contour (its outer band is (ow - bw) / 2),
   --bm-bw the base under it, --bm-lw the lines between muscles, --bm-dw the detail lines,
   --bm-sw the selection edge. */
.bm { display: inline-flex; flex-direction: column; align-items: center; gap: 6px; line-height: 1; --bm-ow: 2.9; --bm-bw: 1.7; --bm-lw: .55; --bm-dw: .4; --bm-sw: 1.3; }
.bm-md { --bm-ow: 3.7; --bm-bw: 1.9; --bm-lw: .75; --bm-dw: .55; --bm-sw: 1.7; }
.bm-sm { --bm-ow: 5.6; --bm-bw: 2.2; --bm-lw: 1; --bm-sw: 2.2; }
.bm-xs { --bm-ow: 6.2; --bm-bw: 2.2; --bm-lw: 0; --bm-sw: 2.4; }
.bm-svg { display: block; overflow: visible; }
.bm-xs .bm-svg { width: 74px; height: 76px; }
.bm-sm .bm-svg { width: 84px; height: 86px; }
.bm-md .bm-svg { width: 150px; height: 153px; }
.bm-lg { width: 100%; max-width: 340px; }
.bm-lg .bm-svg { width: 100%; height: auto; }

.bm-svg path, .bm-svg ellipse { stroke-linejoin: round; stroke-linecap: round; }
/* Only the muscles take taps; every other layer lets a tap through. */
.bm-ol, .bm-base, .bm-skin, .bm-det, .bm-scan, .bm-ring { pointer-events: none; }
.bm-ol path { fill: none; stroke: var(--gy-edge); stroke-width: var(--bm-ow); }
.bm-base path { fill: var(--gy-base); stroke: var(--gy-base); stroke-width: var(--bm-bw); }
.bm-skin path { fill: var(--gy-skin); stroke: var(--gy-line); stroke-width: var(--bm-lw); }
.bm .m path { fill: var(--gy-off); stroke: var(--gy-line); stroke-width: var(--bm-lw); }
.bm .m[data-act] { cursor: pointer; }
.bm-det path { fill: none; stroke: var(--gy-det); stroke-width: var(--bm-dw); }
.bm-scan { fill: none; stroke: var(--gy-fx); stroke-width: .35; stroke-dasharray: 1 2.2; opacity: .35; }
.bm-ring { fill: none; stroke: var(--gy-fx); stroke-width: .5; opacity: .45; }
/* At xs the unlit muscles have no inner lines; lit ones keep a hairline so groups stay apart. */
.bm-xs .m path { stroke: var(--gy-off); stroke-width: .6; }
.bm-xs .bm-skin path { stroke: var(--gy-skin); stroke-width: .6; }

/* Heat steps, focus, target, pick (primary: the deepest step; secondary: a light step with a
   dashed edge), selection. */
.bm .m.h1 path { fill: var(--gy-h1); stroke: var(--gy-h1s); }
.bm .m.h2 path { fill: var(--gy-h2); stroke: var(--gy-h2s); }
.bm .m.h3 path { fill: var(--gy-h3); stroke: var(--gy-h3s); }
.bm .m.h4 path { fill: var(--gy-h4); stroke: var(--gy-h4s); }
.bm .m.on path { fill: var(--gy-on); stroke: var(--gy-ons); }
.bm .m.h5 path, .bm .m.pri path { fill: var(--gy-h5); stroke: var(--gy-h5s); }
.bm .m.sec path { fill: var(--gy-h2); stroke: var(--gy-h3s); stroke-dasharray: 1.4 1; }
.bm .m.tg path { fill: var(--gy-tgf); stroke: var(--gy-tg); stroke-width: calc(var(--bm-lw) * 1.6); stroke-dasharray: 1.6 1.2; }
.bm-xs .m:is(.h1, .h2, .h3, .h4, .h5, .on, .pri, .sec) path { stroke-width: .6; }
.bm-xs .m.tg path { stroke-width: 1; stroke-dasharray: 1.6 1.2; }
.bm .m.sel path { stroke: var(--gy-sel); stroke-width: var(--bm-sw); stroke-dasharray: none; }

/* Night: deeper means more, so lit muscles carry a light rim drawn under the fill (only its
   outer half shows), widest on the top steps, and at md and lg h4, h5, focus and primary blur
   that rim into a mint halo. */
:host([dark]) .bm .m:is(.h1, .h2, .h3, .h4, .h5, .on, .pri, .sec) path { paint-order: stroke; }
:host([dark]) .bm .m:is(.h4, .on) path { stroke-width: calc(var(--bm-lw) * 1.8 + .4); }
:host([dark]) .bm .m:is(.h5, .pri) path { stroke-width: calc(var(--bm-lw) * 2.8 + .6); }
:host([dark]) .bm-xs .m:is(.h1, .h2, .h3, .h4, .h5, .on, .pri, .sec) path { stroke-width: 1; }
:host([dark]) .bm-xs .m:is(.h5, .on, .pri) path { stroke-width: 1.5; }
:host([dark]) .bm .m.sel path { stroke: var(--gy-sel); stroke-width: var(--bm-sw); }
:host([dark]) .bm-md .m:is(.h4, .h5, .on, .pri), :host([dark]) .bm-lg .m:is(.h4, .h5, .on, .pri) { filter: url(#bmb-glow); }

/* FRONT / BACK, and the legend. */
.bm-names { display: flex; justify-content: space-around; width: 100%; font-family: var(--sol-font-body); font-size: 10px; font-weight: 600; letter-spacing: .22em; text-transform: uppercase; color: var(--gy-names); }
.bm-legend { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 4px 5px; font-size: 11px; font-weight: 500; line-height: 1.2; color: var(--sol-text); }
.bm-legend > span { opacity: .75; }
.bm-legend i { display: block; width: 16px; height: 9px; border-radius: 2px; border: 1px solid var(--gy-chip); box-sizing: border-box; }
.bm-legend i.h1 { background: var(--gy-h1); border-color: var(--gy-h1s); }
.bm-legend i.h2 { background: var(--gy-h2); border-color: var(--gy-h2s); }
.bm-legend i.h3 { background: var(--gy-h3); border-color: var(--gy-h3s); }
.bm-legend i.h4 { background: var(--gy-h4); border-color: var(--gy-h4s); }
.bm-legend i.h5 { background: var(--gy-h5); border-color: var(--gy-h5s); }
:host([dark]) .bm-legend i.h4 { box-shadow: 0 0 4px var(--gy-h4s); }
:host([dark]) .bm-legend i.h5 { box-shadow: 0 0 6px var(--gy-h5s); }
.bm-legend .bm-lnote { flex-basis: 100%; text-align: center; font-size: 10px; opacity: .6; }
/* The ranked list's bars on Gym use the same steps as the figure. */
.gy-rbar i.h1 { background: var(--gy-h1); }
.gy-rbar i.h2 { background: var(--gy-h2); }
.gy-rbar i.h3 { background: var(--gy-h3); }
.gy-rbar i.h4 { background: var(--gy-h4); }
.gy-rbar i.h5 { background: var(--gy-h5); }
.gy-cap { margin: 2px 4px 0; min-height: 22px; text-align: center; font-size: 14px; font-weight: 800; color: var(--sol-muted); }
.gy-cap.on { color: var(--sol-text); }

/* Page pieces. */
.gy-card { margin-top: 14px; }
h2.gy-h { margin: 24px 4px 0; font-weight: 600; flex-wrap: wrap; }
h2.gy-h .count { font-size: 13px; }
h2.gy-h + .card, h2.gy-h + .gy-startnote { margin-top: 10px; }
.gy-state { padding: 18px 18px 16px; }
.gy-state h3 { margin: 0 0 6px; font-size: 20px; font-weight: 600; }
.gy-state p { margin: 0 0 12px; font-size: 15px; font-weight: 700; color: var(--sol-muted); }
.gy-state p:last-child { margin-bottom: 0; }
.gy-state .btn ha-icon { margin-right: 6px; }
.gy-skel .gy-day { pointer-events: none; }
.gy-none { padding: 14px 16px; font-size: 14px; font-weight: 700; color: var(--sol-muted); }
.card.gy-none { margin-top: 10px; }

/* In progress: a pink sticker with a pulsing dot, the name, time and sets, and Continue. */
.card.gy-live { display: flex; align-items: center; gap: 12px; width: 100%; padding: 14px 16px; text-align: left; margin-top: 12px; }
.gy-livedot { flex: none; width: 14px; height: 14px; border-radius: 50%; background: var(--sol-tomato); border: 2px solid var(--sol-ink); animation: gy-pulse 1.6s ease-in-out infinite; }
.gy-livemain { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.gy-liveeb { font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: var(--sol-ink-2); }
.gy-livemain b { font-family: var(--sol-font-display); font-size: 22px; font-weight: 600; line-height: 1.15; color: var(--sol-ink); overflow-wrap: anywhere; }
.gy-livemain small { font-size: 14px; font-weight: 800; color: var(--sol-ink-2); }
.gy-livego { flex: none; display: inline-flex; align-items: center; gap: 4px; min-height: 44px; padding: 0 14px; border-radius: var(--sol-radius-pill); background: var(--sol-well); color: var(--sol-well-text); border: 2px solid var(--sol-ink); font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; }
.gy-livego ha-icon { --mdc-icon-size: 18px; }
:host([bigtext]) .card.gy-live { flex-wrap: wrap; }
@keyframes gy-pulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(0.7); } }

/* Start a workout: day cards in a row that scrolls sideways (the page's tab swipe leaves a
   scroller alone), each a sticker with its body picture; Custom and Edit days at the end. */
.gy-startnote { display: flex; align-items: center; gap: 6px; margin: 8px 4px 0; font-size: 13.5px; font-weight: 800; color: var(--sol-muted); }
.gy-startnote ha-icon { --mdc-icon-size: 18px; flex: none; }
.gy-days { display: flex; gap: 12px; overflow-x: auto; overscroll-behavior-x: contain; scroll-snap-type: x proximity; scroll-padding: 0 16px; margin: -4px -16px 0; padding: 18px 16px 10px; scrollbar-width: none; }
.gy-days::-webkit-scrollbar { display: none; }
.gy-days.off .gy-day:not(.gy-dayedit) { opacity: 0.55; }
.gy-day { position: relative; flex: none; width: 128px; min-height: 152px; display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 12px 8px 10px; scroll-snap-align: start; border-radius: var(--sol-radius); background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-hard); text-align: center; transition: transform 180ms var(--sol-ease-pop), box-shadow 180ms var(--sol-ease-pop); }
.gy-day:active { transform: translate(1px, 2px); box-shadow: 1px 1px 0 var(--sol-shadow-c); transition-duration: 40ms; }
.gy-day.next { background: var(--sol-pink); color: var(--sol-ink); --sol-muted: var(--sol-ink-2); --sol-outline: var(--sol-ink); padding-top: 22px; }
.gy-day.out { border-style: dashed; }
.gy-nextup { position: absolute; top: -11px; left: 50%; transform: translateX(-50%) rotate(-3deg); white-space: nowrap; padding: 1px 9px; border-radius: var(--sol-radius-pill); background: var(--sol-sun); color: var(--sol-ink); border: 2px solid var(--sol-ink); font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; box-shadow: var(--sol-shadow-sm); }
.gy-nextup.quiet { background: var(--sol-soft); color: var(--sol-muted); border-color: var(--sol-outline); transform: translateX(-50%); }
.gy-dayname { font-family: var(--sol-font-display); font-size: 17px; font-weight: 600; line-height: 1.15; overflow-wrap: anywhere; }
.gy-dayfocus { font-size: 12px; font-weight: 800; line-height: 1.3; color: var(--sol-muted); }
.gy-dayx { justify-content: center; background: var(--sol-soft); border-style: dashed; }
.gy-dayic { width: 48px; height: 48px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-surface); border: 2px solid var(--sol-outline); }
.gy-dayic ha-icon { --mdc-icon-size: 24px; }
:host([bigtext]) .gy-day { width: 156px; }

/* This week: three small stickers, then seven candy bars (volume by day). */
.gy-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; padding: 14px 14px 4px; }
.gy-stat { display: flex; flex-direction: column; align-items: flex-start; min-width: 0; padding: 8px 10px; border-radius: 14px; box-shadow: var(--sol-shadow-sm); }
.gy-stat b { font-family: var(--sol-font-display); font-size: 24px; font-weight: 600; line-height: 1.1; white-space: nowrap; }
.gy-stat b small { font-size: 13px; font-weight: 600; }
.gy-stat span { font-size: 12px; font-weight: 800; color: var(--sol-ink-2); }
:host([bigtext]) .gy-stats { grid-template-columns: 1fr; }
:host([bigtext]) .gy-stat { flex-direction: row; align-items: baseline; gap: 8px; }
.gy-bars { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; align-items: end; padding: 10px 14px 12px; }
.gy-col { display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 0; }
.gy-bv { font-family: var(--sol-font-display); font-size: 11.5px; font-weight: 600; color: var(--sol-muted); line-height: 14px; height: 14px; white-space: nowrap; }
.gy-track { position: relative; width: 100%; max-width: 34px; height: 92px; display: flex; align-items: flex-end; }
.gy-bar { display: block; width: 100%; border-radius: 9px 9px 5px 5px; border: 2px solid var(--sol-outline); background: repeating-linear-gradient(135deg, var(--stk) 0 6px, var(--stk-2) 6px 12px); }
.gy-bar.rest { height: 6px; border-radius: 4px; background: var(--sol-track); border-color: var(--sol-line); }
.gy-bar.plan { height: 100%; background: none; border: 2px dashed var(--sol-muted); }
.gy-bl { font-size: 12px; font-weight: 800; color: var(--sol-muted); }
.gy-col.today .gy-bl { padding: 0 6px; border-radius: 8px; background: var(--sol-sun); color: var(--sol-ink); border: 2px solid var(--sol-outline); line-height: 16px; }
.gy-bars.mini { flex: none; width: 126px; gap: 3px; padding: 0; }
.gy-bars.mini .gy-track { height: 40px; }
.gy-bars.mini .gy-bar { border-radius: 5px 5px 3px 3px; }
.gy-bars.mini .gy-bar.rest { height: 4px; }
.gy-bars.mini .gy-bl { font-size: 10.5px; line-height: 13px; }
.gy-bars.mini .gy-col.today .gy-bl { padding: 0 3px; border-width: 1.5px; border-radius: 6px; }

/* Records and recent workouts: rows with a trophy or a small calendar sticker. */
.gy-medal { flex: none; width: 36px; height: 36px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-soft); color: var(--sol-text); border: 2px solid var(--sol-outline); }
.gy-medal.new { background: var(--sol-sun); color: var(--sol-ink); }
.gy-medal ha-icon { --mdc-icon-size: 19px; }
.gy-prv { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 3px; text-align: right; }
.gy-prv b { font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; white-space: nowrap; }
.gy-prv .dchip { height: 20px; padding: 0 7px; font-size: 11px; }
.gy-cal { flex: none; width: 42px; height: 46px; display: flex; flex-direction: column; align-items: center; justify-content: center; border-radius: 10px; overflow: hidden; background: var(--sol-surface); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); }
.gy-cal small { align-self: stretch; text-align: center; background: var(--sol-pink); color: var(--sol-ink); border-bottom: 2px solid var(--sol-outline); font-size: 10.5px; font-weight: 800; line-height: 15px; text-transform: uppercase; letter-spacing: 0.5px; }
.gy-cal b { flex: 1; display: flex; align-items: center; font-family: var(--sol-font-display); font-size: 18px; font-weight: 600; line-height: 1; }
.card.gy-reps { margin-top: 24px; }
.gy-rep > ha-icon:first-child { flex: none; width: 36px; height: 36px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-pink); color: var(--sol-ink); border: 2px solid var(--sol-outline); --mdc-icon-size: 19px; }


/* ---- Sheets. The workout screen takes the whole height (like the routine player). */
.sheet:has(.gy-flow) { min-height: min(calc(100dvh - env(safe-area-inset-top, 0px) - 24px), 900px); }
.gy-eb { display: flex; align-items: baseline; gap: 8px; margin: 18px 4px 8px; }
.gy-back { display: inline-flex; align-items: center; min-height: 44px; margin: 0 0 -4px; font-size: 15px; font-weight: 800; }
.gy-back ha-icon { --mdc-icon-size: 22px; }
.gy-wohead { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin: 0 4px; }
.gy-wostat { display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: var(--sol-radius-pill); background: var(--sol-soft); border: 2px solid var(--sol-line); font-size: 14px; font-weight: 800; white-space: nowrap; }
.gy-wostat ha-icon { --mdc-icon-size: 16px; }
/* Each stat keeps room for its widest usual text ("1 h 59 min", "99 sets", "99,999 lb"), so
   the day chip's row (and every card below) never moves as the timer ticks or a set is logged. */
.gy-wov { display: inline-block; text-align: center; font-variant-numeric: tabular-nums; }
.gy-wov.t { min-width: 8.4ch; }
.gy-wov.n { min-width: 5.8ch; }
.gy-wov.v { min-width: 7.6ch; }
.chip.gy-daychip { margin-left: auto; min-height: 44px; padding: 6px 12px; font-size: 14px; gap: 4px; }
.chip.gy-daychip ha-icon { --mdc-icon-size: 18px; }
.gy-wobody { display: flex; flex-direction: column; align-items: center; margin: 12px 0 2px; }
.gy-slots { display: grid; gap: 12px; margin-top: 10px; }
.gy-slot { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; width: 100%; min-height: 64px; padding: 10px 16px; border-radius: var(--sol-radius); background: var(--sol-soft); border: 2.5px dashed var(--sol-line); color: var(--sol-text); text-align: left; }
.gy-slot:active { background: var(--sol-track); }
.gy-slot.any { align-items: center; justify-content: center; min-height: 52px; }
.gy-slotl { font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: var(--sol-muted); }
.gy-slotadd { display: inline-flex; align-items: center; gap: 6px; font-size: 16px; font-weight: 800; }
.gy-slotadd ha-icon { --mdc-icon-size: 20px; }

/* One exercise: its header is a button (makes it current), then set chips, then either the
   steppers (current) or Same again. */
.gy-exc { padding: 0 0 12px; }
.gy-exc.cur { border-color: var(--sol-outline); box-shadow: 3px 4px 0 var(--sol-shadow-c); }
.gy-exh { display: flex; flex-direction: column; align-items: flex-start; width: 100%; min-height: 56px; padding: 10px 16px 4px; text-align: left; }
.gy-exc.cur .gy-exh { background: var(--sol-pink); color: var(--sol-ink); border-bottom: var(--sol-border); padding-bottom: 8px; --sol-muted: var(--sol-ink-2); }
.gy-exh b { font-family: var(--sol-font-display); font-size: 19px; font-weight: 600; line-height: 1.2; overflow-wrap: anywhere; }
.gy-exh small { font-size: 13px; font-weight: 800; color: var(--sol-muted); }
.gy-chips { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 14px 0; }
.gy-sc { display: inline-flex; align-items: center; gap: 5px; min-height: 44px; padding: 0 12px; border-radius: 22px; background: var(--sol-soft); color: var(--sol-text); border: 2px solid var(--sol-outline); font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; white-space: nowrap; }
.gy-sc small { font-family: var(--sol-font-body); font-size: 11px; font-weight: 800; color: var(--sol-muted); }
.gy-sc.on { background: var(--sol-sun); color: var(--sol-ink); --sol-muted: var(--sol-ink-2); }
.gy-sc.pending { border-style: dashed; opacity: 0.75; animation: gy-chip-in var(--sol-dur) var(--sol-ease-pop); }
.gy-sc.static { min-height: 30px; padding: 0 10px; font-size: 14px; }
/* Drop sets: a drop's chip follows its main set's, quieter (no fill, muted), with ↘ where
   the set number is. Same 44 px height, so the row does not move when a set becomes a drop. */
.gy-sc.drop:not(.on) { background: transparent; color: var(--sol-muted); }
.gy-sc.drop small { font-size: 15px; line-height: 1; }
.gy-prev { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 4px; padding: 8px 14px 0; }
.gy-prevl { font-size: 13px; font-weight: 800; color: var(--sol-muted); margin: 0 2px; }
.gy-sc.gy-lastset { position: relative; min-height: 36px; padding: 0 6px; background: transparent; color: var(--sol-muted); box-shadow: none; }
.gy-sc.gy-lastset::after { content: ""; position: absolute; inset: -4px -2px; }
@keyframes gy-chip-in { from { transform: scale(0.8); opacity: 0; } }
.gy-exacts { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 14px 0; }
.gy-exacts .btn { display: inline-flex; align-items: center; gap: 6px; }
.gy-exacts .btn ha-icon { --mdc-icon-size: 18px; vertical-align: 0; }
.btn.gy-again { background: var(--sol-sun); color: var(--sol-ink); }
.btn.gy-rm { color: var(--sol-muted); background: var(--sol-soft); }

/* The steppers: weight and reps side by side (stacked at large text), big round buttons, the
   number typeable (number keypad, 16px or more so iOS doesn't zoom). */
.gy-logger { padding: 10px 12px 0; }
.gy-editing { margin: 0 4px 8px !important; font-family: var(--sol-font-display); font-size: 14px !important; font-weight: 600 !important; color: var(--sol-text) !important; }
.gy-steps { display: grid; gap: 8px; }
/* Finish and Discard stay at the end of the workout, not stuck over the steppers. */
.sheet .gy-flow > .actions:last-child, .sheet .gy-flow > .actions.gy-woacts { position: static; margin-bottom: 0; padding-bottom: 0; background: none; margin-top: 18px; }
:host([bigtext]) .gy-stepc .gy-sb.fine { display: none; }
:host([bigtext]) .gy-fine-w { display: flex; }
.gy-step { min-width: 0; padding: 8px 6px 8px; border-radius: var(--sol-radius); background: var(--sol-soft); border: 2px solid var(--sol-outline); }
.gy-stepl { display: block; text-align: center; font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: var(--sol-muted); }
.gy-stepc { display: flex; align-items: center; justify-content: center; gap: 6px; margin-top: 4px; }
.gy-stepc input.gy-sv { max-width: 132px; }
.gy-sb { flex: none; min-width: 44px; height: 44px; padding: 0 6px; border-radius: 22px; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-sun); color: var(--sol-ink); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; transition: transform 180ms var(--sol-ease-pop), box-shadow 180ms var(--sol-ease-pop); }
.gy-sb:active { transform: translate(1px, 2px); box-shadow: 1px 1px 0 var(--sol-shadow-c); transition-duration: 40ms; }
.gy-sb.fine { background: var(--sol-surface); color: var(--sol-text); font-size: 14px; }
.gy-sb.fine.on { background: var(--sol-sun); color: var(--sol-ink); }
.gy-sb ha-icon { --mdc-icon-size: 20px; }
.gy-stepc input.gy-sv[name] { flex: 1; min-width: 0; width: 100%; height: 48px; padding: 0 2px; text-align: center; background: var(--sol-surface); color: var(--sol-text); border: 2px solid var(--sol-outline); border-radius: var(--sol-radius-sm); font-family: var(--sol-font-display); font-size: max(16px, calc(26px * var(--u, 1))); font-weight: 600; }
.gy-fine { display: flex; justify-content: center; gap: 6px; margin-top: 6px; }
.gy-fine-r { flex-wrap: wrap; }
.gy-fine-w { display: none; }
.gy-fine-r .gy-sb { min-width: 44px; }
.btn.gy-log { margin-top: 12px; min-height: 56px; display: flex; align-items: center; justify-content: center; gap: 6px; font-size: 19px; }
.btn.gy-log ha-icon { vertical-align: 0; }
.gy-editacts .gy-editrow { display: flex; gap: 8px; margin-top: 8px; }
.gy-editacts .gy-editrow .btn { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 4px; }

/* The quick line and the note. */
.gy-quick { display: flex; gap: 8px; align-items: center; margin-top: 16px; }
.gy-quick input[name][type] { flex: 1; min-width: 0; min-height: 48px; padding: 0 12px; border: 2px solid var(--sol-outline); border-radius: var(--sol-radius-pill); background: var(--sol-surface); color: var(--sol-text); font-size: max(16px, calc(16px * var(--u, 1))); font-weight: 700; }
.gy-quick .btn { flex: none; min-height: 48px; padding: 0 18px; }
.gy-notes { margin-top: 14px; flex-direction: column; align-items: stretch; gap: 6px; padding: 0; }
.gy-notes > span { font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: var(--sol-muted); margin: 0 4px; }
.sheet .actions .btn ha-icon { margin-right: 6px; }

/* Picking an exercise: a search field, area chips, the catalog with the last weight × reps. */
.gy-search { display: flex; align-items: center; gap: 8px; min-height: 50px; padding: 0 14px; border: var(--sol-border); border-radius: var(--sol-radius-pill); background: var(--sol-surface); box-shadow: var(--sol-shadow-sm); }
.gy-search ha-icon { --mdc-icon-size: 20px; color: var(--sol-muted); }
.gy-search input[name][type] { flex: 1; min-width: 0; min-height: 46px; border: 0; background: none; color: var(--sol-text); outline: none; font-size: max(16px, calc(16px * var(--u, 1))); font-weight: 700; }
.gy-picks { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.chip.gy-pick { padding: 6px 14px; font-size: 14.5px; }
.chip.gy-pick.on { background: var(--sol-pink); color: var(--sol-ink); }
.gy-results { margin-top: 12px; }
.gy-exrow { min-height: 60px; }
.gy-exrow .dchip { height: 20px; padding: 0 7px; font-size: 11px; vertical-align: 2px; }
.gy-last { flex: none; display: flex; flex-direction: column; align-items: flex-end; text-align: right; }
.gy-last b { font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; white-space: nowrap; }
.gy-last small { font-size: 12px; font-weight: 800; color: var(--sol-muted); white-space: nowrap; }
.card.gy-addown { margin-top: 12px; }
.gy-addown > ha-icon { --mdc-icon-size: 26px; }
.gy-dayrow.on { background: var(--sol-soft); }

/* Add your own: the big body picture to tap, and the same choice as chips. */
.gy-pickhelp { margin: 14px 4px 4px !important; }
.gy-pickbody { display: flex; flex-direction: column; align-items: center; margin-top: 6px; }
.gy-mchips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.chip.gy-mchip { min-height: 44px; padding: 4px 12px; font-size: 14px; gap: 4px; }
.chip.gy-mchip small { font-size: 11px; font-weight: 800; }
.chip.gy-mchip.pri { background: var(--gy-h5); color: var(--gy-pri-text); }
.chip.gy-mchip.sec { background: var(--gy-h2); color: var(--sol-ink); border-style: dashed; }

/* Finish and past workouts. */
.gy-sumtop { margin: 2px 4px 0; }
.gy-sumtop .dchip ha-icon { --mdc-icon-size: 15px; }
.gy-wstats { padding: 4px 0 0; }
.gy-sumlen { margin: 10px 4px 0; font-size: 13.5px; font-weight: 700; line-height: 1.35; color: var(--sol-muted); }
.gy-sumbody { display: flex; flex-direction: column; align-items: center; padding: 14px 12px 6px; margin-top: 0; }
.gy-wlist { margin-top: 0; }
.gy-wex { padding: 10px 16px 12px; }
.gy-wexh { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.gy-wexh b { font-size: 15.5px; font-weight: 800; }
.gy-wexh span { flex: none; font-size: 13px; font-weight: 800; color: var(--sol-muted); }
.gy-wex .gy-chips { padding: 8px 0 0; gap: 6px; }
.gy-said { display: flex; margin: 4px 0 0; font-size: 16px; }
.gy-sumrec { margin-top: 0; }

/* The ranked muscles: number, name, bar, value. */
.gy-rank { list-style: none; margin: 10px 0 4px; padding: 0 4px; width: 100%; display: grid; gap: 6px; }
/* One grid for the whole list (each row a subgrid), so every bar's track has the same width
   whatever the numbers beside it say. */
.gy-rank { grid-template-columns: auto minmax(84px, 1fr) minmax(40px, 1.4fr) auto; column-gap: 8px; }
.gy-rank li { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; min-height: 30px; }
.gy-rn { width: 24px; height: 24px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-soft); border: 2px solid var(--sol-outline); font-family: var(--sol-font-display); font-size: 12.5px; font-weight: 600; }
.gy-rname { font-size: 14.5px; font-weight: 800; overflow-wrap: anywhere; }
.gy-rbar { height: 14px; border-radius: 7px; background: var(--sol-track); overflow: hidden; border: 2px solid var(--sol-line); }
.gy-rbar i { display: block; height: 100%; border-right: 2px solid var(--sol-outline); }
.gy-rv { font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; white-space: nowrap; text-align: right; }
.gy-rv small { font-family: var(--sol-font-body); font-size: 11.5px; font-weight: 800; color: var(--sol-muted); }
:host([bigtext]) .gy-rank { grid-template-columns: auto 1fr auto; }
:host([bigtext]) .gy-rank .gy-rbar { grid-column: 1 / -1; grid-row: 2; }

/* Edit days: one card per day. */
.gy-ddlist { display: grid; gap: 14px; }
.gy-dd { padding: 0 0 10px; }
.gy-dd.out { border-style: dashed; }
.gy-ddhead { display: flex; align-items: center; gap: 4px; padding: 8px 6px 8px 12px; background: var(--sol-soft); border-bottom: var(--sol-dash); }
.gy-ddn { flex: none; width: 30px; height: 30px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-pink); color: var(--sol-ink); border: 2px solid var(--sol-outline); font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; }
.gy-dd.out .gy-ddn { background: var(--sol-surface); color: var(--sol-muted); }
.gy-ddname { flex: 1; min-width: 0; }
.gy-ddname input[name][type] { width: 100%; min-height: 44px; padding: 0 10px; border: 2px solid var(--sol-outline); border-radius: var(--sol-radius-sm); background: var(--sol-surface); color: var(--sol-text); font-family: var(--sol-font-display); font-size: max(16px, calc(18px * var(--u, 1))); font-weight: 600; }
.gy-ddhead .iconbtn[disabled] { opacity: 0.35; }
.gy-ddbody { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px 0; }
:host([bigtext]) .gy-ddbody { flex-direction: column; align-items: stretch; }
:host([bigtext]) .gy-ddbody .bm { align-self: center; }
.gy-flist { flex: 1; min-width: 0; display: grid; gap: 6px; }
.gy-frow { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.gy-fname { font-size: 15px; font-weight: 800; overflow-wrap: anywhere; }
.gy-fstep { flex: none; display: flex; align-items: center; gap: 8px; }
.gy-fstep b { min-width: 18px; text-align: center; font-family: var(--sol-font-display); font-size: 18px; font-weight: 600; }
.gy-fadd select { width: 100%; min-height: 44px; padding: 0 10px; border: 2px dashed var(--sol-line); border-radius: var(--sol-radius-sm); background: var(--sol-soft); color: var(--sol-text); font-size: max(16px, calc(15px * var(--u, 1))); font-weight: 800; }
.gy-ddfoot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px 0; }
.chip.gy-rot { font-size: 14px; }
.chip.gy-rot.on { background: var(--sol-mint); color: var(--sol-ink); }
.chip.gy-rot ha-icon { color: inherit; --mdc-icon-size: 18px; }
.gy-ask { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 10px 12px 0; padding: 10px 12px; border-radius: var(--sol-radius-sm); background: var(--sol-soft); border: 2px solid var(--sol-bad); font-size: 14px; font-weight: 800; }
.gy-ask span { flex: 1 1 160px; }
.gy-ddadd { margin-top: 14px; }

.gy-ranges { margin-top: 0; justify-content: center; flex-wrap: nowrap; gap: 6px; width: 100%; }
.gy-ranges .chip.gy-pick { flex: 1 1 auto; justify-content: center; padding: 6px 6px; font-size: 13.5px; white-space: nowrap; }
:host([bigtext]) .gy-ranges { flex-wrap: wrap; }

/* ---- The logger, picker and history ---- */
/* The dock: the current exercise's logger pinned to the sheet's bottom edge (sticky inside the
   scrolling sheet; the negative bottom covers the sheet's own bottom padding, as the sticky
   actions do). The same height whatever happens while logging. */
.gy-dock { position: sticky; z-index: 4; bottom: calc(-20px - env(safe-area-inset-bottom, 0px)); margin: 18px -16px calc(-20px - env(safe-area-inset-bottom, 0px)); padding: 8px 14px calc(8px + env(safe-area-inset-bottom, 0px)); background: var(--sol-surface); border-top: var(--sol-border); border-radius: var(--sol-radius-lg) var(--sol-radius-lg) 0 0; box-shadow: 0 -3px 0 var(--sol-shadow-c); }
.gy-dock.editing { background: var(--sol-soft); }
/* Scrolling to a field or button (focus, the quick line's preview) keeps it above the dock. */
.sheet:has(.gy-dock) { scroll-padding-bottom: 300px; }
.gy-dockh { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; min-width: 0; margin: 0 2px 6px; }
.gy-dockh b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--sol-font-display); font-size: 18px; font-weight: 600; }
.gy-dockh span { flex: none; font-size: 13px; font-weight: 800; color: var(--sol-muted); }
.gy-dock .gy-steps { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.gy-dock .gy-step { padding: 6px 4px; }
.gy-dock .gy-stepc { gap: 4px; margin-top: 2px; }
.gy-dock .gy-stepc input.gy-sv[name] { height: 44px; font-size: max(16px, calc(24px * var(--u, 1))); }
@media (max-width: 340px) { .gy-dock .gy-stepc { gap: 2px; } .gy-dock .gy-stepc input.gy-sv[name] { font-size: max(16px, calc(19px * var(--u, 1))); } }
.gy-dock .gy-fine { margin-top: 4px; gap: 4px; flex-wrap: nowrap; }
.gy-dock .gy-sb { min-width: 44px; }
.gy-dock .gy-sb.fine { padding: 0 4px; font-size: 13.5px; }
/* One side at a time: a small L·R pill beside "Reps", quiet until on; its hit area is
   larger than it looks. On, a left and a right stepper fill the space of the reps stepper and
   its 5 / 8 / 10 row, so the dock keeps its height. */
.gy-side { position: relative; margin-left: 6px; padding: 0 7px; height: 20px; line-height: 17px; vertical-align: 1px; border-radius: 10px; border: 1.5px solid var(--sol-outline); background: transparent; color: var(--sol-muted); font-family: var(--sol-font-display); font-size: 12px; font-weight: 700; letter-spacing: 0.6px; transition: background 160ms var(--sol-ease-pop); }
.gy-side::after { content: ""; position: absolute; inset: -12px -10px; }
.gy-side.on { background: var(--sol-sun); color: var(--sol-ink); opacity: 1; }
.gy-sidec { gap: 4px; }
.gy-sidec + .gy-sidec { margin-top: 4px; }
.gy-sidek { flex: none; width: 10px; text-align: center; font-family: var(--sol-font-display); font-size: 11px; font-weight: 700; color: var(--sol-muted); }
.gy-dock .gy-sidec input.gy-sv[name] { font-size: max(16px, calc(20px * var(--u, 1))); }
.gy-platebtn ha-icon { --mdc-icon-size: 18px; }
.gy-platebtn.on { background: var(--sol-sun); color: var(--sol-ink); }
.gy-dockacts { display: flex; gap: 8px; margin-top: 8px; }
.gy-dockacts .btn.gy-log { flex: 1; min-width: 0; margin-top: 0; min-height: 52px; font-size: 17px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.btn.gy-dockx { flex: none; width: auto; min-width: 56px; min-height: 52px; padding: 0 12px; display: inline-flex; align-items: center; justify-content: center; gap: 4px; font-size: 15px; }
.btn.gy-dockx ha-icon { --mdc-icon-size: 20px; margin: 0; }
.btn.gy-dockx[disabled] { opacity: 0.45; }
/* Large text: the ±2.5 and rep chips step aside (typing still works); the plates button stays. */
:host([bigtext]) .gy-dock .gy-fine > :not(.gy-platebtn), :host([bigtext]) .gy-dock .gy-fine:not(:has(.gy-platebtn)) { display: none; }
:host([bigtext]) .gy-dockacts .gy-again span { display: none; }
:host([bigtext]) .gy-dockacts .btn.gy-log { white-space: normal; line-height: 1.1; padding: 4px 10px; }
:host([bigtext]) .gy-dock .gy-stepl { font-size: 11px; }
/* The sheet above the iOS keyboard (panel/chat.js _chatViewport sets data-kb). */
.sheet[data-kb]:has(.gy-dock) { max-height: 100%; height: 100%; border-radius: 0; }
/* Rest timer: a pill that fills toward the target and turns mint when reached. */
.gy-restrow { display: flex; align-items: center; gap: 6px; margin: 0 0 8px; }
.gy-rest { position: relative; isolation: isolate; overflow: hidden; display: inline-flex; align-items: center; gap: 5px; min-height: 32px; padding: 0 12px 0 9px; border-radius: var(--sol-radius-pill); background: var(--sol-soft); color: var(--sol-text); border: 2px solid var(--sol-outline); font-size: 14px; font-weight: 800; white-space: nowrap; }
.gy-rest::before { content: ""; position: absolute; inset: 0; z-index: -1; background: var(--sol-sky); transform-origin: left; transform: scaleX(var(--p, 0)); transition: transform 1s linear; }
.gy-rest b { font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums; }
.gy-rest small { font-size: 12px; font-weight: 800; color: var(--sol-muted); }
.gy-rest ha-icon { --mdc-icon-size: 16px; }
.gy-rest.done { background: var(--sol-mint); color: var(--sol-ink); --sol-muted: var(--sol-ink-2); }
.gy-rest.done::before { opacity: 0; }
.gy-rest.idle { color: var(--sol-muted); border-style: dashed; }
.gy-restrow .gy-rest { flex: 1; min-width: 0; min-height: 44px; }
.gy-rc { flex: none; min-width: 52px; height: 44px; padding: 0 8px; border-radius: 22px; background: var(--sol-surface); color: var(--sol-text); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); font-family: var(--sol-font-display); font-size: 14px; font-weight: 600; }
.gy-livemain .gy-rest { align-self: flex-start; margin-top: 6px; min-height: 28px; background: #ffffffb3; color: var(--sol-ink); border-color: var(--sol-ink); }
.gy-exh .gy-rest { margin-top: 6px; }
/* Plates per side under the weight (barbell lifts): one row, the bar chip at the right. */
.gy-plates { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; padding: 0 0 0 12px; border-radius: 22px; background: var(--sol-soft); border: 2px dashed var(--sol-line); }
.gy-platet { min-width: 0; font-family: var(--sol-font-display); font-size: 14.5px; font-weight: 600; line-height: 1.2; }
.gy-barb { flex: none; min-width: 72px; height: 44px; padding: 0 10px; border-radius: 22px; background: var(--sol-surface); color: var(--sol-text); border: 2px solid var(--sol-outline); font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; white-space: nowrap; }
.gy-barb small { font-family: var(--sol-font-body); font-size: 11.5px; font-weight: 800; color: var(--sol-muted); }
/* Cards: the header row with up and down, last time and best, waiting sets, the remove ask. */
.gy-exhrow { display: flex; align-items: stretch; }
.gy-exhrow .gy-exh { flex: 1; min-width: 0; }
.gy-exc.cur .gy-exhrow { background: var(--sol-pink); border-bottom: var(--sol-border); }
.gy-exc.cur .gy-exhrow .gy-exh { border-bottom: 0; }
.gy-ord { flex: none; display: flex; flex-direction: column; justify-content: center; padding: 0 4px 0 0; }
.gy-ob { width: 44px; height: 44px; display: inline-flex; align-items: center; justify-content: center; color: var(--sol-text); border-radius: 12px; }
.gy-ob[disabled] { opacity: 0.25; }
.gy-ob ha-icon { --mdc-icon-size: 22px; }
.gy-exc.cur .gy-ob { color: var(--sol-ink); }
.gy-now { text-transform: none; letter-spacing: 0; }
.gy-sc.waiting { border-style: dashed; background: var(--sol-track); }
.gy-sc.failed { border-style: dashed; border-color: var(--sol-bad); background: var(--sol-track); }
.gy-sc.failed ha-icon { color: var(--sol-bad); }
.gy-qerr { margin: 0 2px 6px !important; }
.gy-dockx span { white-space: nowrap; }
/* Large text: the rest chip keeps its time whole (the "/ 2:00" goes first). */
.gy-rest > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
:host([bigtext]) .gy-restrow .gy-rest small { display: none; }
:host([bigtext]) .gy-restrow .gy-rc { min-width: 48px; padding: 0 4px; }
:host([bigtext]) .gy-dockacts .gy-dockx span { display: none; }
.gy-sc ha-icon { --mdc-icon-size: 15px; color: var(--sol-muted); }
.gy-wait { display: flex; align-items: center; gap: 4px; margin: 6px 16px 0 !important; font-size: 13px !important; color: var(--sol-bad) !important; }
.gy-wait ha-icon { --mdc-icon-size: 16px; }
.gy-exc .gy-ask { margin: 10px 12px 0; }
.btn.small[disabled] { opacity: 0.45; }
.gy-sync { display: flex; align-items: center; gap: 6px; margin: 0 4px 2px !important; font-size: 14px !important; color: var(--sol-text) !important; }
.gy-sync.wait { color: var(--sol-bad) !important; }
.gy-sync ha-icon { --mdc-icon-size: 18px; flex: none; }
/* The quick line's preview of several sets. */
.gy-qprev { margin-top: 10px; padding: 10px 12px 12px; border-radius: var(--sol-radius); background: var(--sol-soft); border: 2px solid var(--sol-outline); }
.gy-qprev p { margin: 0 2px 6px !important; color: var(--sol-text) !important; font-size: 15px !important; }
.gy-qprev .gy-chips { padding: 0; }
.gy-qbtns { display: flex; gap: 8px; margin-top: 10px; }
/* Still going? on the In progress card and in the sheet. */
.card.gy-live.stale .gy-livedot { background: var(--sol-sun); animation: none; }
.gy-stale { margin-top: 10px; padding: 10px 12px 12px; border-radius: var(--sol-radius); background: var(--sol-soft); border: 2px solid var(--sol-outline); }
.gy-stale p { margin: 0 2px 8px !important; font-size: 14.5px !important; color: var(--sol-text) !important; }
.gy-stalebtns { display: flex; flex-wrap: wrap; gap: 8px; }
.gy-stalebtns .btn { display: inline-flex; align-items: center; gap: 4px; }
.gy-stalebtns .btn ha-icon { --mdc-icon-size: 18px; margin: 0; }
.gy-stale.in-sheet { margin: 12px 0 0; }
/* The exercise list: ⋯ beside each lift, its menu under it; hidden lifts. */
.gy-exitem { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: stretch; }
.gy-exitem + .gy-exitem { border-top: var(--sol-dash); }
.gy-exitem .gy-exrow { border-top: 0 !important; }
.gy-exmore { width: 48px; display: inline-flex; align-items: center; justify-content: center; color: var(--sol-muted); }
.gy-exmore ha-icon { --mdc-icon-size: 22px; }
.gy-exmenu { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 0 14px 12px; font-size: 14px; font-weight: 800; }
.gy-exmenu span { flex: 1 1 160px; color: var(--sol-muted); }
.gy-hiddenbtn > ha-icon:first-child { --mdc-icon-size: 24px; }
.gy-hidrow { min-height: 60px; }
/* Short keys under lists and charts. */
.gy-key { margin: 6px 6px 4px !important; font-size: 12.5px !important; font-weight: 700; line-height: 1.35; color: var(--sol-muted) !important; text-align: left; align-self: stretch; }
.gy-auto { margin-top: 4px; height: 20px; padding: 0 7px; font-size: 11px; }
.gy-autonote { display: flex; align-items: flex-start; gap: 6px; }
.gy-autonote ha-icon { flex: none; --mdc-icon-size: 18px; margin-top: 1px; }
/* All workouts. */
.gy-allrow > ha-icon:first-child, .gy-rep > ha-icon:first-child { flex: none; }
.gy-allrow > ha-icon:first-child { width: 36px; height: 36px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-soft); border: 2px solid var(--sol-outline); --mdc-icon-size: 19px; }
.gy-hist { margin-top: 0; }
.btn.gy-more { margin-top: 14px; }
.gy-end { text-align: center; }

/* ---- Desktop. Everything below is under
   :host([layout="desktop"]), so the phone is untouched. */
@media (hover: hover) {
  :host([layout="desktop"]) .gy-day:hover, :host([layout="desktop"]) .gy-slot:hover { transform: translate(-1px, -2px); }
  :host([layout="desktop"]) .gy-day:hover { box-shadow: 4px 6px 0 var(--sol-shadow-c); }
  :host([layout="desktop"]) .gy-slot:hover { background: var(--sol-track); }
  :host([layout="desktop"]) .gy-sb:hover, :host([layout="desktop"]) .gy-sc:hover { filter: brightness(1.06); }
  :host([layout="desktop"]) .gy-pickside .gy-exrow:hover, :host([layout="desktop"]) .gy-wo:hover { background: var(--sol-soft); }
}
:host([layout="desktop"]) .gy-day, :host([layout="desktop"]) .gy-slot, :host([layout="desktop"]) .gy-sb, :host([layout="desktop"]) .gy-sc, :host([layout="desktop"]) .gy-exh { cursor: pointer; }

/* Plan: Gym. The day grid at the left (four columns when the width allows), the week, recent
   workouts, records and reports in a right column. A workout in progress and its notices span
   both. Sections are #content > [data-sec]. */
:host([layout="desktop"]) #content:has(> [data-sec="gym-start"]) { display: grid; grid-template-columns: minmax(0, 1fr) clamp(320px, 32%, 380px); column-gap: 32px; align-items: start; }
:host([layout="desktop"]) #content:has(> [data-sec="gym-start"]) > [data-sec="head"], :host([layout="desktop"]) #content:has(> [data-sec="gym-start"]) > [data-sec="gym-active"], :host([layout="desktop"]) #content:has(> [data-sec="gym-start"]) > [data-sec="gym-orphans"], :host([layout="desktop"]) #content:has(> [data-sec="gym-start"]) > [data-sec="status"] { grid-column: 1 / -1; }
:host([layout="desktop"]) #content:has(> [data-sec="gym-start"]) > [data-sec="gym-start"] { grid-column: 1; grid-row-end: span 5; }
:host([layout="desktop"]) #content:has(> [data-sec="gym-start"]) > [data-sec="gym-week"], :host([layout="desktop"]) #content:has(> [data-sec="gym-start"]) > [data-sec="gym-recent"], :host([layout="desktop"]) #content:has(> [data-sec="gym-start"]) > [data-sec="gym-records"], :host([layout="desktop"]) #content:has(> [data-sec="gym-start"]) > [data-sec="gym-empty"], :host([layout="desktop"]) #content:has(> [data-sec="gym-start"]) > [data-sec="gym-reports"] { grid-column: 2; }
:host([layout="desktop"]) .gy-days { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 16px; overflow: visible; scroll-snap-type: none; margin: 10px 0 0; padding: 16px 0 10px; }
:host([layout="desktop"]) .gy-day { width: auto; min-height: 176px; padding: 14px 10px 12px; }
:host([layout="desktop"]) .gy-day.next { padding-top: 24px; }
/* Custom and Edit days as full-width bars under the day cards, so no column count leaves an empty slot. */
:host([layout="desktop"]) .gy-dayx { grid-column: 1 / -1; flex-direction: row; justify-content: flex-start; min-height: 0; gap: 14px; padding: 10px 16px; text-align: left; }
:host([layout="desktop"]) .gy-dayx .gy-dayic { width: 40px; height: 40px; }
:host([layout="desktop"]) .gy-dayx .gy-dayname { font-size: 17px; }
:host([layout="desktop"]) .gy-dayx .gy-dayfocus { margin-left: auto; }
:host([layout="desktop"]) .gy-live { max-width: 760px; }

:host([layout="desktop"]) .gy-nodock { margin-top: 14px; padding: 22px 18px; border: 2.5px dashed var(--sol-line); border-radius: var(--sol-radius-lg); background: var(--sol-soft); text-align: center; color: var(--sol-muted); }
:host([layout="desktop"]) .gy-nodock b { display: block; font-family: var(--sol-font-display); font-size: 18px; font-weight: 600; color: var(--sol-text); }
:host([layout="desktop"]) .gy-nodock span { display: block; margin-top: 4px; font-size: 14px; font-weight: 700; }

/* The workout dialog: two panes. Left scrolls with the sheet; the right pane is a sticky column
   about 380 px wide with the quick line and the dock (or the exercise picker). */
:host([layout="desktop"]) .sheet:has(.gy-flow) { min-height: 0; }
:host([layout="desktop"]) .gy-wo2 { display: grid; grid-template-columns: minmax(0, 1fr) clamp(320px, 36%, 380px); gap: 28px; align-items: start; }
:host([layout="desktop"]) .gy-wo-main { min-width: 0; }
:host([layout="desktop"]) .gy-wo-side { position: sticky; top: 52px; align-self: start; min-width: 0; max-height: calc(88vh - 104px); overflow-y: auto; overflow-x: hidden; padding: 2px 4px 10px 2px; margin: 40px -4px 0 -2px; scrollbar-width: thin; }
:host([layout="desktop"]) .gy-wo-side .gy-quick { margin-top: 6px; }
:host([layout="desktop"]) .gy-wo-side .gy-qprev { margin-top: 10px; }
:host([layout="desktop"]) .gy-wo-side .gy-dock { position: static; margin: 14px 0 0; padding: 12px 14px 14px; border: var(--sol-border); border-radius: var(--sol-radius-lg); box-shadow: var(--sol-shadow-hard); }
:host([layout="desktop"]) .sheet:has(.gy-dock) { scroll-padding-bottom: 0; }
:host([layout="desktop"]) .gy-wo-main > .actions.gy-woacts { position: static; margin: 18px 0 0; padding: 0; background: none; max-width: 420px; }
:host([layout="desktop"]) .gy-wo-main .gy-slots { grid-template-columns: 1fr; }
:host([layout="desktop"]) .gy-wo-main .gy-wobody { margin-top: 14px; }
:host([layout="desktop"]) .gy-sideh { margin: 6px 4px 10px; font-family: var(--sol-font-display); font-size: 20px; font-weight: 600; }
:host([layout="desktop"]) .gy-pickside .gy-back { margin: 0; }
:host([layout="desktop"]) .gy-pickside .gy-results { max-height: none; }
/* Change day, Hidden lifts, Add your own: single-purpose views, not stretched over the dialog. */
:host([layout="desktop"]) .gy-flow.gy-sub { max-width: 640px; margin: 0 auto; }

/* Finish and past workouts: the numbers, records and body picture left, the exercises and note
   right, the buttons across the bottom. */
:host([layout="desktop"]) .gy-sum2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 28px; align-items: start; }
:host([layout="desktop"]) .gy-sum-l, :host([layout="desktop"]) .gy-sum-r { min-width: 0; }
:host([layout="desktop"]) .gy-sum-r > .eyebrow:first-child { margin-top: 6px; }
:host([layout="desktop"]) .sheet:is([data-kind="gym-summary"], [data-kind="gym-days"], [data-kind="gym-history"]) .actions:last-child { display: flex; justify-content: flex-end; flex-wrap: wrap; }
:host([layout="desktop"]) .sheet:is([data-kind="gym-summary"], [data-kind="gym-days"], [data-kind="gym-history"]) .actions:last-child .btn { flex: 0 0 auto; width: auto; min-width: 140px; padding-left: 20px; padding-right: 20px; white-space: nowrap; }

/* Dialog widths for the Gym sheets (the shell sets the same for these kinds; stated here so the
   Gym screens hold up on their own). */
:host([layout="desktop"]) .sheet[data-kind="gym-workout"] { width: min(1180px, calc(100% - 48px)); max-width: none; }
:host([layout="desktop"]) .sheet[data-kind="gym-summary"] { width: min(1040px, calc(100% - 48px)); max-width: none; }
:host([layout="desktop"]) .sheet[data-kind="gym-days"], :host([layout="desktop"]) .sheet[data-kind="gym-history"] { width: min(640px, calc(100% - 48px)); max-width: none; }

@media (prefers-reduced-motion: reduce) {
  .gy-sb, .gy-day { transition: none; }
  .gy-sb:active, .gy-day:active { transform: none; }
  .gy-livedot, .gy-sc.pending { animation: none; }
  .gy-rest::before { transition: none; }
}

/* ---- Details ---- */
/* The workout's title with a compact Finish. The right 78 px stay empty for the sheet's
   close button (44 px at 6 px from the edge, so Finish ends 28 px from it). On the phone the row
   stays at the top of the scrolling sheet (top -8px covers the sheet's top padding), and the
   close button is drawn over it while both are in view. */
.gy-wotop { display: flex; align-items: center; gap: 8px; min-height: 48px; padding-right: 78px; }
.sheet .gy-wotop h3 { flex: 1; min-width: 0; margin: 0; padding-right: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.btn.small.gy-topfin { flex: none; width: auto; min-height: 44px; margin: 0; padding: 0 12px; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.btn.small.gy-topfin ha-icon { --mdc-icon-size: 18px; margin: 0; }
:host(:not([layout="desktop"])) .gy-wotop { position: sticky; top: -8px; z-index: 5; margin: 0 -16px 6px; padding: 2px 78px 2px 16px; background: var(--sol-bg); }
/* The sheet scrolls to the current lift on reopen, which would carry the close
   button out of view. So it stays at the top with the title row: sticky instead of absolute,
   with margins that put it where the absolute one sat (4 px down, 6 px from the edge) and take
   no room in the flow (-34 + 44 - 10 = 0). A sticky offset counts from the sheet's content
   edge, 8 px below its padding edge, hence top: -4px. Measured in the preview at 375 pt: the
   button sits 6.5 px below the sheet's top at scroll 0 and at scroll 700, 28 px right of Finish. */
:host(:not([layout="desktop"])) .sheet:has(.gy-wotop) > .sheet-x { position: sticky; top: -4px; right: auto; display: flex; flex: none; margin: -34px -10px -10px auto; z-index: 6; }
:host([layout="desktop"]) .gy-wotop { position: sticky; top: -22px; z-index: 5; padding-right: 0; background: var(--sol-bg); }
/* The dock's header is one fixed 40 px row (the same height with or without Next lift);
   the dock's top padding and the rest row's gap give the room, so the dock is not taller and
   Log set does not move. Next lift's hit area reaches 2 px up and down to 44 px. */
.gy-dock { padding-top: 0; }
.gy-dockh { align-items: center; min-height: 40px; margin-bottom: 0; }
.gy-dock .gy-restrow { margin-bottom: 5px; }
.gy-rc.gy-next { position: relative; height: 36px; display: inline-flex; align-items: center; gap: 2px; padding: 0 12px 0 8px; white-space: nowrap; }
.gy-rc.gy-next::after { content: ""; position: absolute; inset: -4px -2px; }
.gy-rc.gy-next ha-icon { --mdc-icon-size: 16px; }
/* ↘ Drop while a sent set is edited, in Next lift's place: 40 px tall, the whole of the
   fixed 40 px row (hit area 48 px), so the dock keeps its height. Pressed: the sun fill, as L·R. */
.gy-rc.gy-dropb, :host([bigtext]) .gy-rc.gy-dropb { height: 40px; padding: 0 14px; }
.gy-rc.gy-dropb.on { background: var(--sol-sun); color: var(--sol-ink); border-color: var(--sol-ink); }
:host([bigtext]) .gy-rc.gy-next { padding: 0 10px 0 6px; }
/* At 320 pt three 44 px chips (5 / 8 / 10, or −2.5 / +2.5 / plates) are wider than the
   box: they use its side padding and a 2 px gap, and stay 44 px. */
@media (max-width: 340px) { .gy-dock .gy-step .gy-fine { gap: 2px; margin-left: -4px; margin-right: -4px; } }

/* ---- Numbers to beat (panel/gym-workout.js, "Numbers to beat") ---- */
/* The two lines (the header's tally, the logger's "Set 2 · to beat 180 × 6") are one line each
   at a fixed height that follows the text size, whatever they say, so nothing below them moves
   when they change. Too long for the width: cut with an ellipsis, never wrapped. */
.gy-beatln { display: flex; align-items: center; gap: 6px; height: calc(22px * var(--u, 1)); margin: 0; overflow: hidden; font-size: 14px; line-height: 22px; font-weight: 800; color: var(--sol-muted); white-space: nowrap; }
.gy-beatln > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.gy-beatln b { color: var(--sol-text); font-variant-numeric: tabular-nums; }
.gy-beatln ha-icon { flex: none; --mdc-icon-size: 16px; color: var(--sol-text); }
.gy-tally { height: calc(24px * var(--u, 1)); margin: 8px 4px 0; line-height: 24px; }
.gy-tally ha-icon { --mdc-icon-size: 18px; }
.gy-dockline { margin: 0 2px 6px; }
.gy-dockline b { font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; }
/* "To beat": the label in the text colour; the target (the set the user is about to log or is
   editing, on the logger's lift) in the sun fill with the logger line's target icon. */
.gy-tobeat .gy-prevl { color: var(--sol-text); }
/* The target keeps every chip's padding and gap: its icon is a badge on the chip's top right
   corner, positioned absolutely, so being the target never changes a chip's width. */
.gy-sc.gy-lastset.gy-target { background: var(--sol-sun); color: var(--sol-ink); border-color: var(--sol-ink); }
.gy-tgt { position: absolute; top: -9px; right: -6px; z-index: 1; display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: var(--sol-sun); border: 1.5px solid var(--sol-ink); pointer-events: none; }
.gy-sc .gy-tgt ha-icon { --mdc-icon-size: 13px; color: var(--sol-ink); }
/* A logged set's mark, inside its chip: up (mint), same (soft), down (dashed, quiet), or the
   trophy (sun) for a new best. Round, 20 px; the icon says it without the colour. */
.gy-mk { flex: none; display: inline-grid; place-items: center; width: 20px; height: 20px; margin-right: -4px; border-radius: 50%; border: 1.5px solid var(--sol-ink); background: var(--sol-surface); color: var(--sol-ink); }
.gy-mk ha-icon, .gy-sc .gy-mk ha-icon { --mdc-icon-size: 13px; color: inherit; }
.gy-mk.up { background: var(--sol-mint); }
.gy-mk.trophy { background: var(--sol-sun); }
.gy-mk.same { background: var(--sol-soft); color: var(--sol-text); border-color: var(--sol-outline); }
.gy-mk.down { background: transparent; color: var(--sol-muted); border-color: var(--sol-outline); border-style: dashed; }
.gy-mk.none { border-color: transparent; background: transparent; }
/* The logger keeps one height whatever its lines say: with the numbers to beat
   (the dock has the .gy-beatln line) every row in it is one line at a fixed height, so no label,
   font swap or text size can make it grow under the user's thumb. Measured before this rule: a "Save
   set 2 · 55 × 10" label wrapping to two lines at text size 1.25 and up made it 16 px taller
   while a set was edited, and the step labels' height followed the font's own line metrics.
   Heights are the ones the dock already had at each text size (375 pt, measured), so it does
   not change size here; overflow stays visible where a control's hit area reaches out (Next
   lift, ↘ Drop, L·R). Without the set log none of this applies. */
.gy-dock:has(.gy-beatln) .gy-dockh { height: 40px; min-height: 0; flex-wrap: nowrap; }
.gy-dock:has(.gy-beatln) .gy-restrow { height: 44px; flex-wrap: nowrap; }
.gy-dock:has(.gy-beatln) .gy-rest { white-space: nowrap; }
.gy-dock:has(.gy-beatln) .gy-stepl { height: max(20px, calc(16.7px * var(--u, 1))); line-height: max(20px, calc(16.7px * var(--u, 1))); white-space: nowrap; }
.gy-dock:has(.gy-beatln) .gy-stepc, .gy-dock:has(.gy-beatln) .gy-fine { height: 44px; flex-wrap: nowrap; }
.gy-dock:has(.gy-beatln) .gy-dockacts { height: 52px; }
.gy-dock:has(.gy-beatln) .gy-dockacts > .btn { height: 100%; min-height: 0; overflow: hidden; }
.gy-dock:has(.gy-beatln) .gy-dockacts .btn.gy-log { white-space: nowrap; text-overflow: ellipsis; }
/* Large text: Log set / Save may take two lines, so the row is two lines tall in every state. */
:host([bigtext]) .gy-dock:has(.gy-beatln) .gy-dockacts { height: 64px; }
:host([bigtext]) .gy-dock:has(.gy-beatln) .gy-dockacts .btn.gy-log { white-space: normal; line-height: 1.1; }
.gy-dockerr { color: var(--sol-bad); }
.gy-dockerr ha-icon { color: var(--sol-bad); }
/* The finished-workout sheet's "Against last time". */
.gy-vshead { margin: 0 4px 8px; font-size: 14px; font-weight: 800; color: var(--sol-muted); }
.gy-vs .row { align-items: center; gap: 12px; }
.gy-vs .gy-mk { width: 26px; height: 26px; margin: 0; }
.gy-vs .gy-mk ha-icon { --mdc-icon-size: 16px; }
.gy-vs .sub b { color: var(--sol-text); font-weight: 800; }

/* ---- The workout as a page, and lifts marked done (panel/gym-workout.js) ---- */
/* On the phone the workout sheet (kind gym-workout) is a page (its sheet object carries a page
   object with head: false): the full-screen look, the entrance from the right, no handle, no close
   button and no drag down are the shell's (styles.js "Pages", panel/index.js). What is left here
   is the workout's own: its views (each one .gy-flow carrying the 16 px sides) and its header.
   Desktop is unchanged. */
/* --gy-pl / --gy-pr: the page's side gutters, 16 px, wider beside the notch of a phone held
   sideways (the safe-area insets are 0 in portrait, so portrait is exactly 16 px). */
:host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow { --gy-pl: max(16px, env(safe-area-inset-left, 0px)); --gy-pr: max(16px, env(safe-area-inset-right, 0px)); min-height: 100%; box-sizing: border-box; padding: 0 var(--gy-pr) calc(24px + env(safe-area-inset-bottom, 0px)) var(--gy-pl); }
:host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow:has(> .gy-dock) { padding-bottom: 0; }
/* The sub-views (the exercise list, Hidden lifts, Add your own, Change day, Finish? / Discard?)
   start below the status bar; their Back link is the first thing. */
:host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow:not(.gy-log) { padding-top: calc(8px + env(safe-area-inset-top, 0px)); }
/* The logger sits on the screen's bottom edge (its own padding keeps clear of the home bar). */
:host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-dock { bottom: 0; margin: 18px calc(-1 * var(--gy-pr)) 0 calc(-1 * var(--gy-pl)); padding-left: calc(var(--gy-pl) - 2px); padding-right: calc(var(--gy-pr) - 2px); }
/* The header: Back to Gym, the name over the time, Finish. One fixed height (it follows the text
   size, never what it says), stuck to the top, under the status bar. */
:host(:not([layout="desktop"])) .gy-wotop.gy-pghead { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: 4px; box-sizing: content-box; height: max(56px, calc(56px * var(--u, 1))); min-height: 0; margin: 0 calc(-1 * var(--gy-pr, 16px)) 8px calc(-1 * var(--gy-pl, 16px)); padding: env(safe-area-inset-top, 0px) calc(var(--gy-pr, 16px) - 4px) 0 calc(var(--gy-pl, 16px) - 12px); background: var(--sol-bg); border-bottom: 2px solid var(--sol-line); }
.gy-pgback { flex: none; display: inline-flex; align-items: center; min-width: 44px; height: 44px; padding: 0 6px 0 0; border-radius: 22px; color: var(--sol-text); font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; }
.gy-pgback ha-icon { --mdc-icon-size: 28px; }
.gy-pgt { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; padding-left: 4px; border-left: 2px solid var(--sol-line); }
.sheet .gy-pgt h3 { margin: 0; padding: 0; font-size: 20px; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gy-pgtime { display: flex; align-items: center; gap: 3px; font-size: 13px; font-weight: 800; line-height: 1.3; color: var(--sol-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.gy-pgtime ha-icon { --mdc-icon-size: 14px; }
/* Done: an action, so in the app's ordinary paper style (as Next lift beside it); mint is kept
   for the done state, the collapsed row. 40 px tall with a 44 px hit area. In a
   card's header row it sits between the header (which makes the lift current) and the move
   buttons; in the logger's header it takes the row's fixed 40 px with Next lift. */
.gy-donebtn { position: relative; flex: none; align-self: center; display: inline-flex; align-items: center; gap: 3px; height: 40px; margin: 0 6px 0 4px; padding: 0 12px 0 9px; border-radius: 20px; background: var(--sol-surface); color: var(--sol-text); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; white-space: nowrap; }
.gy-donebtn::after { content: ""; position: absolute; inset: -2px -2px; }
.gy-donebtn ha-icon { --mdc-icon-size: 17px; }
.gy-exc.cur .gy-donebtn { border-color: var(--sol-ink); }
/* "logging below" where the logger is under the card; "logging here" where it is beside it
   (desktop, and a phone held sideways below). */
.gy-now .gy-nowh, :host([layout="desktop"]) .gy-now .gy-nowb { display: none; }
:host([layout="desktop"]) .gy-now .gy-nowh { display: inline; }
.gy-dockh .gy-donebtn.gy-dockdone { height: 36px; margin: 0; padding: 0 10px 0 7px; font-size: 14px; }
.gy-dockh .gy-donebtn.gy-dockdone::after { inset: -4px -2px; }
.gy-dockh b { flex: 1 1 auto; }
/* A lift marked done: one row, the same height whatever it says (it follows the text size),
   mint with the ink text, as done things are elsewhere in the app. */
.card.gy-exc.gy-done { padding: 0; background: var(--sol-mint); color: var(--sol-ink); --sol-muted: var(--sol-ink-2); overflow: hidden; }
.gy-donerow { display: flex; align-items: center; gap: 10px; width: 100%; box-sizing: border-box; height: max(56px, calc(56px * var(--u, 1))); padding: 0 10px 0 12px; text-align: left; color: var(--sol-ink); }
.gy-donechk { flex: none; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; background: var(--sol-surface-light, #fff); color: var(--sol-ink); border: 2px solid var(--sol-ink); }
.gy-donechk ha-icon { --mdc-icon-size: 18px; }
.gy-donetx { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; }
.gy-donetx b { font-family: var(--sol-font-display); font-size: 17px; font-weight: 600; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gy-donetx small { display: flex; align-items: center; gap: 6px; min-width: 0; height: 20px; font-size: 13px; font-weight: 800; line-height: 20px; color: var(--sol-ink-2); white-space: nowrap; overflow: hidden; }
.gy-donel { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.gy-donetx .gy-mk { margin: 0; width: 18px; height: 18px; border-color: var(--sol-ink); }
/* On the mint row the marks keep the ink outline in both themes (the theme's own soft fill and
   outline are for the page's background). */
.gy-donetx .gy-mk.same { background: var(--sol-surface-light, #fff); color: var(--sol-ink); }
.gy-donetx .gy-mk.down { color: var(--sol-ink); }
.gy-donew { flex: none; display: inline-flex; align-items: center; gap: 2px; padding: 0 6px; border-radius: 10px; background: var(--sol-surface-light, #fff); color: var(--sol-ink); border: 1.5px dashed var(--sol-ink); }
.gy-donew.failed { border-style: solid; }
.gy-donew ha-icon { --mdc-icon-size: 14px; }
.gy-doneopen { flex: none; display: inline-flex; align-items: center; gap: 1px; height: 30px; padding: 0 4px 0 10px; border-radius: 15px; border: 2px solid var(--sol-ink); font-family: var(--sol-font-display); font-size: 14px; font-weight: 600; }
.gy-doneopen ha-icon { --mdc-icon-size: 18px; }
/* The logger when every lift is done: its name row, a line, Next lift and Finish. */
.gy-dockidle .gy-idlep { margin: 0 2px 4px; font-size: 14px; font-weight: 700; color: var(--sol-muted); }
.btn.gy-idlenext ha-icon { --mdc-icon-size: 22px; }
:host([layout="desktop"]) .gy-wo-side .gy-dockidle { padding-bottom: 14px; }
/* A phone held sideways (iOS rotates the Companion app; the app keeps its phone layout): under
   500 px tall the logger would cover nearly the whole screen (a 20 to 50 px sliver of the
   lifts would be left). There the page is two columns: the lifts on the left, the logger in a column on the
   right that stays in view under the header (it scrolls on its own if large text makes it taller
   than the screen). min-width keeps a portrait phone whose viewport shrinks for the keyboard
   (Android) out of it; nothing here applies at portrait heights. */
@media (max-height: 500px) and (min-width: 600px) {
  :host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow.gy-log:has(> .gy-dock) { display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, 380px); column-gap: 16px; align-items: start; padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px)); }
  :host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow.gy-log:has(> .gy-dock) > * { grid-column: 1; }
  :host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow.gy-log:has(> .gy-dock) > .gy-pghead { grid-column: 1 / -1; grid-row: 1; }
  :host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow.gy-log:has(> .gy-dock) .gy-now .gy-nowb { display: none; }
  :host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow.gy-log:has(> .gy-dock) .gy-now .gy-nowh { display: inline; }
  :host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow.gy-log > .gy-dock { --gy-top: calc(max(56px, calc(56px * var(--u, 1))) + 10px + env(safe-area-inset-top, 0px)); grid-column: 2; grid-row: 2 / span 60; position: sticky; top: var(--gy-top); bottom: auto; box-sizing: border-box; max-height: calc(100dvh - var(--gy-top) - 4px); overflow-y: auto; overscroll-behavior: contain; margin: 0; padding: 0 12px 8px; border: var(--sol-border); border-radius: var(--sol-radius-lg); box-shadow: var(--sol-shadow-hard); }
}
/* ---- The lift page (panel/gym-lift.js): on the phone the workout is a short overview
   (one row per lift) and the current lift is a page of its own with the logger laid out in it.
   Phone only; desktop keeps two panes. ---- */
/* The overview: Lifts and its Edit, a row per lift of one fixed height, Add a lift. */
.gy-lhd { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 44px; margin: 10px 4px 2px; }
.gy-lordb { position: relative; flex: none; height: 34px; padding: 0 14px; border-radius: 17px; background: var(--sol-surface); color: var(--sol-text); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); font-family: var(--sol-font-display); font-size: 14px; font-weight: 600; }
.gy-lordb::after { content: ""; position: absolute; inset: -5px -2px; }
.gy-lordb.on { background: var(--sol-sun); color: var(--sol-ink); border-color: var(--sol-ink); }
.gy-lrows { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
.gy-litem { min-width: 0; }
.gy-lrow { display: flex; align-items: center; gap: 12px; width: 100%; box-sizing: border-box; height: max(76px, calc(76px * var(--u, 1))); padding: 0 10px 0 12px; border-radius: var(--sol-radius); background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-hard); text-align: left; transition: transform 160ms var(--sol-ease-pop), box-shadow 160ms var(--sol-ease-pop); }
button.gy-lrow:active { transform: translate(1px, 2px); box-shadow: 1px 1px 0 var(--sol-shadow-c); transition-duration: 40ms; }
.gy-lrow.now { background: var(--sol-pink); color: var(--sol-ink); --sol-muted: var(--sol-ink-2); --sol-text: var(--sol-ink); }
.gy-lrow.done { background: var(--sol-mint); color: var(--sol-ink); --sol-muted: var(--sol-ink-2); --sol-text: var(--sol-ink); }
.gy-lrow.gy-lslot { height: max(64px, calc(64px * var(--u, 1))); background: var(--sol-soft); border: 2.5px dashed var(--sol-line); box-shadow: none; }
.gy-lic { position: relative; flex: none; display: inline-flex; }
.gy-licadd { width: 46px; height: 46px; box-sizing: border-box; align-items: center; justify-content: center; border-radius: 12px; border: 2px dashed var(--sol-line); color: var(--sol-muted); }
.gy-licadd ha-icon { --mdc-icon-size: 24px; }
.gy-licok { position: absolute; right: -7px; bottom: -7px; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--sol-surface-light, #fff); color: var(--sol-ink); border: 2px solid var(--sol-ink); }
.gy-licok ha-icon { --mdc-icon-size: 13px; }
.gy-ltx { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.gy-lk { height: calc(16px * var(--u, 1)); font-family: var(--sol-font-display); font-size: 11.5px; font-weight: 600; line-height: calc(16px * var(--u, 1)); letter-spacing: 1px; text-transform: uppercase; color: var(--sol-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gy-lnow { color: var(--sol-ink); }
.gy-ltx > b { font-family: var(--sol-font-display); font-size: 18px; font-weight: 600; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gy-lline { display: flex; align-items: center; gap: 6px; min-width: 0; height: calc(20px * var(--u, 1)); font-size: 13.5px; font-weight: 800; line-height: calc(20px * var(--u, 1)); color: var(--sol-muted); white-space: nowrap; overflow: hidden; }
.gy-llt { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.gy-lline b { font-family: var(--sol-font-display); font-size: 14.5px; font-weight: 600; color: var(--sol-text); }
.gy-lline .gy-mk { width: 18px; height: 18px; margin: 0; }
.gy-lrow.done .gy-mk, .gy-lrow.now .gy-mk { border-color: var(--sol-ink); }
.gy-lrow.done .gy-mk.same, .gy-lrow.now .gy-mk.same { background: var(--sol-surface-light, #fff); color: var(--sol-ink); }
.gy-lrow.done .gy-mk.down, .gy-lrow.now .gy-mk.down { color: var(--sol-ink); }
/* The lift the user is on: taller, with a full-width Continue under its text (the overview's one big
   target). */
.gy-lrow.now { height: max(128px, calc(128px * var(--u, 1))); }
/* Large text: a lift's name may take two lines, so every row is one line taller (still one fixed
   height per kind of row and text size). */
:host([bigtext]) .gy-lrow { height: calc(100px * var(--u, 1)); }
:host([bigtext]) .gy-lrow.now { height: calc(150px * var(--u, 1)); }
:host([bigtext]) .gy-lrow.gy-lslot { height: calc(64px * var(--u, 1)); }
:host([bigtext]) .gy-ltx > b { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; white-space: normal; line-height: 1.15; }
.gy-lrow.now:not(.edit) { display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto auto; column-gap: 12px; row-gap: 10px; align-content: center; padding: 0 12px; }
.gy-lrow.now > .gy-lgo { grid-column: 1 / -1; }
.gy-lgo { display: flex; align-items: center; gap: 6px; height: 42px; padding: 0 8px 0 12px; border-radius: 21px; background: var(--sol-sun); color: var(--sol-ink); border: 2px solid var(--sol-ink); box-shadow: 2px 2px 0 var(--sol-ink); font-family: var(--sol-font-display); font-size: 17px; font-weight: 600; white-space: nowrap; }
.gy-lgo ha-icon { flex: none; --mdc-icon-size: 20px; }
.gy-lgon { flex: 1; text-align: right; font-family: var(--sol-font-body); font-size: 13px; font-weight: 800; color: var(--sol-ink-2); }
.gy-lchev { flex: none; display: inline-flex; color: var(--sol-muted); }
.gy-lchev ha-icon { --mdc-icon-size: 24px; }
.gy-lrow.edit { gap: 8px; padding-right: 2px; }
.gy-lrow.edit .gy-lic { display: none; }
.gy-lrow.edit .gy-ob { width: 40px; }
.gy-lords { flex: none; display: flex; align-items: center; }
.gy-lrow.now .gy-ob, .gy-lrow.done .gy-ob { color: var(--sol-ink); }
.gy-ob.gy-lrm { color: var(--sol-bad); }
.gy-lrow.now .gy-ob.gy-lrm, .gy-lrow.done .gy-ob.gy-lrm { color: var(--sol-ink); }
.gy-ask.gy-lask { margin: 8px 0 0; }
.sheet .actions.gy-lfin { margin-top: 18px; }
.sheet .actions.gy-ldisc { margin-top: 18px; }
.eyebrow.gy-leb { margin: 22px 4px 0; }
.gy-ov .gy-quick { margin-top: 18px; }
/* The lift page: a column the height of the screen, the logger its bottom band. */
:host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .sheet-body:has(> .gy-lift) { box-sizing: border-box; min-height: 100%; display: flex; flex-direction: column; }
:host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow.gy-lift { flex: 1 0 auto; display: flex; flex-direction: column; padding-top: 0; padding-bottom: 0; }
:host(:not([layout="desktop"])) .gy-lhead { margin-bottom: 4px; }
.gy-lof { overflow: hidden; font-family: var(--sol-font-display); font-size: 17px; font-weight: 600; line-height: 1.2; white-space: nowrap; text-overflow: ellipsis; }
.gy-lhead .gy-pgtime { overflow: hidden; text-overflow: ellipsis; }
/* Large text: the dots step aside so the lift's name keeps the header ("3 of 5" says the same). */
:host([bigtext]) .gy-ldots { display: none; }
.gy-ldots { flex: none; display: flex; align-items: center; gap: 5px; padding: 0 4px 0 8px; }
.gy-ldots i { flex: none; width: 10px; height: 10px; box-sizing: border-box; border-radius: 5px; background: var(--sol-surface); border: 2px solid var(--sol-outline); }
.gy-ldots i.d { background: var(--sol-mint); }
.gy-ldots i.c { width: 22px; background: var(--sol-pink); }
.gy-ldots i.d.c { background: var(--sol-mint); }
.gy-lhero { padding: 4px 2px 0; }
.gy-lkick { display: flex; align-items: center; justify-content: space-between; gap: 8px; height: 26px; }
.gy-ldonetag { flex: none; display: inline-flex; align-items: center; gap: 3px; height: 24px; padding: 0 10px 0 7px; border-radius: 12px; background: var(--sol-mint); color: var(--sol-ink); border: 2px solid var(--sol-ink); font-family: var(--sol-font-display); font-size: 13px; font-weight: 600; }
.gy-ldonetag ha-icon { --mdc-icon-size: 14px; }
.sheet h3.gy-lname { margin: 0; padding: 0; font-size: 27px; line-height: 1.15; overflow-wrap: anywhere; }
.gy-lbest { height: calc(20px * var(--u, 1)); margin: 3px 0 0 !important; overflow: hidden; font-size: 14px !important; font-weight: 800; line-height: calc(20px * var(--u, 1)); color: var(--sol-muted) !important; white-space: nowrap; text-overflow: ellipsis; }
.gy-lname:focus { outline: none; }
.gy-lname:focus-visible { outline: 2px solid var(--sol-outline); outline-offset: 2px; border-radius: 6px; }
.gy-lmus { display: flex; align-items: flex-start; flex-wrap: wrap; gap: 12px 16px; margin-top: 12px; }
.gy-lmg { display: flex; gap: 10px; }
.gy-lmg.help { flex-direction: column; gap: 4px; min-width: 0; padding-left: 14px; border-left: 2px dashed var(--sol-line); }
.gy-lmcap { font-family: var(--sol-font-display); font-size: 11px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: var(--sol-muted); }
.gy-lmtw { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 6px 8px; }
.gy-lmt { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.gy-lmt > span:last-child { max-width: 80px; font-size: 12.5px; font-weight: 800; line-height: 1.15; text-align: center; color: var(--sol-text); }
.gy-lmt.help > span:last-child { max-width: 56px; font-size: 11px; color: var(--sol-muted); }
.gy-lmt.main .gy-mi { box-shadow: var(--sol-shadow-sm); border-width: var(--sol-ow, 2.5px); }
/* Helping muscles are filled lighter than the main ones (by day a paler green; at night a deeper,
   quieter one, as the night figure's heat runs the other way). */
.gy-lmt.help .gy-mi { --mi-tf: var(--gy-h2); --mi-tc: var(--gy-h3s); }
:host([dark]) .gy-lmt.help .gy-mi { --mi-tf: var(--gy-h4); --mi-tc: var(--gy-h3); }
.gy-lmore { align-self: center; padding: 0 4px; font-size: 13px; font-weight: 800; color: var(--sol-muted); }
.gy-lbeat .gy-prev { padding: 12px 2px 0; }
.gy-lsets { margin: 4px 0 calc(14px + var(--gy-lroom, 0px)); }
.gy-lsets .gy-lhd { margin: 6px 2px 0; min-height: 36px; }
.gy-lsetg { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
:host([bigtext]) .gy-lsetg { grid-template-columns: minmax(0, 1fr); }
.gy-lset { display: flex; align-items: center; gap: 8px; min-width: 0; height: max(56px, calc(56px * var(--u, 1))); padding: 0 8px 0 8px; border-radius: 16px; background: var(--sol-surface); color: var(--sol-text); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); text-align: left; }
.gy-lset:active { transform: translate(1px, 1px); box-shadow: none; }
.gy-lsn { flex: none; display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: var(--sol-soft); border: 1.5px solid var(--sol-outline); font-family: var(--sol-font-display); font-size: 14px; font-weight: 600; }
.gy-lsv { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--sol-font-display); font-size: 21px; font-weight: 600; font-variant-numeric: tabular-nums; }
.gy-lsv small { margin-left: 1px; font-family: var(--sol-font-body); font-size: 11.5px; font-weight: 800; color: var(--sol-muted); }
.gy-lsv i { margin: 0 3px; font-style: normal; font-size: 16px; color: var(--sol-muted); }
.gy-lsm { flex: none; display: flex; flex-direction: column; align-items: center; gap: 1px; min-width: 30px; font-size: 10.5px; font-weight: 800; line-height: 1.1; color: var(--sol-muted); }
.gy-lsm .gy-mk { width: 22px; height: 22px; margin: 0; }
.gy-lsm ha-icon { --mdc-icon-size: 18px; }
.gy-lsm.bad { color: var(--sol-bad); }
.gy-lset.on { background: var(--sol-sun); color: var(--sol-ink); border-color: var(--sol-ink); --sol-muted: var(--sol-ink-2); }
.gy-lset.drop { background: transparent; box-shadow: none; border-style: dashed; }
.gy-lset.drop .gy-lsn { background: transparent; border-color: transparent; font-size: 18px; }
.gy-lset.drop .gy-lsv { font-size: 18px; color: var(--sol-muted); }
.gy-lset.drop.on .gy-lsv { color: var(--sol-ink); }
.gy-lset.pending { border-style: dashed; opacity: 0.75; animation: gy-chip-in var(--sol-dur) var(--sol-ease-pop); }
.gy-lset.waiting, .gy-lset.failed { border-style: dashed; background: var(--sol-track); }
.gy-lset.failed { border-color: var(--sol-bad); }
.gy-lset.on.waiting, .gy-lset.on.failed { background: var(--sol-sun); }
.gy-lnone { grid-column: 1 / -1; margin: 0 !important; padding: 16px; border-radius: 16px; border: 2.5px dashed var(--sol-line); background: var(--sol-soft); text-align: center; font-size: 14.5px !important; font-weight: 800; color: var(--sol-muted) !important; }
/* The logger in the page: flush with it (the page's colour, a rule above, no rounded top or
   shadow), stuck to the bottom of the screen; below the sets when they are short. */
:host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-dock.gy-lctl { position: sticky; bottom: 0; z-index: 4; margin: auto calc(-1 * var(--gy-pr)) 0 calc(-1 * var(--gy-pl)); padding: 2px var(--gy-pr) calc(10px + env(safe-area-inset-bottom, 0px)) var(--gy-pl); background: var(--sol-bg); border: 0; border-top: 2px solid var(--sol-line); border-radius: 0; box-shadow: none; }
:host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-dock.gy-lctl.editing { background: var(--sol-soft); }
.gy-lctlh { display: flex; align-items: center; gap: 8px; height: 42px; }
.gy-lctlh .gy-dockline { flex: 1; min-width: 0; margin: 0; }
.gy-lctlh .gy-rc.gy-dropb { flex: none; }
.gy-ledit { flex: none; height: 22px; padding: 0 8px; border-radius: 11px; background: var(--sol-sun); color: var(--sol-ink); border: 1.5px solid var(--sol-ink); font-size: 12px; font-weight: 800; line-height: 19px; box-sizing: border-box; }
.gy-lctl .gy-restrow { margin-bottom: 8px; }
.gy-lfoot.gy-lfoot-side { display: none; }
.gy-lfoot { display: grid; grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.15fr); gap: 8px; margin-top: 10px; }
.btn.gy-ldone { display: flex; align-items: center; justify-content: flex-start; gap: 8px; min-width: 0; min-height: 0; height: 52px; padding: 0 10px 0 14px; text-align: left; }
.btn.gy-ldone .gy-lnt { flex: 1; }
.btn.gy-ldone ha-icon { --mdc-icon-size: 20px; }
.btn.gy-ldone[disabled] { opacity: 0.45; box-shadow: none; }
.btn.gy-ldone.is { background: var(--sol-mint); color: var(--sol-ink); }
.btn.gy-lnext { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 0; height: 52px; padding: 0 8px 0 16px; text-align: left; }
.btn.gy-lnext ha-icon { flex: none; --mdc-icon-size: 24px; }
.gy-lnt { display: flex; flex-direction: column; min-width: 0; }
.gy-lnt b { font-size: 16px; font-weight: 600; line-height: 1.15; }
.gy-lnt small { font-family: var(--sol-font-body); font-size: 12px; font-weight: 800; line-height: 1.25; color: var(--sol-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
:host([bigtext]) .gy-lnt small { display: none; }
/* Page motion: a lift slides in from the right (it opens, or the next one); the overview from the
   left. Every redraw within the motion carries a negative delay, so it continues seamlessly. */
/* The iOS keyboard up (panel/chat.js _chatViewport sets data-kb while a field has it): the band
   keeps the set line, the steppers and Log set; the rest timer and Done / Next lift step aside so
   the page keeps some of its content in view. */
/* Large text in the logger: the numbers a little smaller so 3 digits fit at 360 pt, and the L·R
   pill grows with its text. */
:host([bigtext]) .gy-lctl .gy-stepc { gap: 2px; }
:host([bigtext]) .gy-lctl .gy-stepc .gy-sb { flex: none; width: 40px; min-width: 40px; padding: 0; }
:host([bigtext]) .gy-lctl .gy-stepc input.gy-sv[name] { padding: 0; font-size: max(16px, calc(16.5px * var(--u, 1))); letter-spacing: -0.5px; }
:host([bigtext]) .gy-lctl .gy-side { width: auto; min-width: max-content; height: auto; padding: 1px 6px; line-height: 1.15; white-space: nowrap; vertical-align: 0; }
.sheet[data-kb] .gy-lctl .gy-restrow, .sheet[data-kb] .gy-lctl .gy-lfoot { display: none; }
/* A phone held sideways (under 500 px tall, at least 600 wide; the app keeps its phone layout):
   the lift page is two columns, the lift, To beat and today's sets on the left and the logger in a
   column on the right that stays in view under the header (it scrolls inside itself when large
   text makes it taller than the screen). The overview stays one column. */
@media (max-height: 500px) and (min-width: 600px) {
  /* Rows: the header; the hero, To beat and today's sets; a spacer that takes what is left; Done
     and Next lift. The page is at least the screen's height, so Done and Next lift sit on the
     screen's bottom edge from the first draw and stay there (sticky) when the sets grow. The
     logger's natural place is exactly where it sticks (the header's 56 pt, its 2 pt rule and its
     8 pt margin), so scrolling never nudges it. */
  :host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow.gy-lift { display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 380px); grid-template-rows: auto auto auto auto 1fr auto; column-gap: 16px; align-items: start; padding-bottom: 0; }
  :host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow.gy-lift > * { grid-column: 1; }
  :host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow.gy-lift > .gy-pghead { grid-column: 1 / -1; grid-row: 1; }
  :host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow.gy-lift > .gy-lfoot-side { grid-row: 6; position: sticky; bottom: 0; z-index: 3; margin: 0; padding: 8px 0 calc(8px + env(safe-area-inset-bottom, 0px)); background: var(--sol-bg); }
  :host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-dock.gy-lctl { --gy-top: calc(max(56px, calc(56px * var(--u, 1))) + 10px + env(safe-area-inset-top, 0px)); grid-column: 2; grid-row: 2 / 7; position: sticky; top: var(--gy-top); bottom: auto; box-sizing: border-box; max-height: calc(100dvh - var(--gy-top) - 6px); overflow-y: auto; overscroll-behavior: contain; margin: 0; padding: 0 12px 8px; background: var(--sol-surface); border: var(--sol-border); border-radius: var(--sol-radius-lg); box-shadow: var(--sol-shadow-hard); }
  :host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-dock.gy-lctl.editing { background: var(--sol-soft); }
  .gy-lift .gy-lctlh { height: 36px; }
  .gy-lift .gy-lctl .gy-restrow { margin-bottom: 6px; }
  /* The overview: the rows in two columns, every row one height (Continue sits at the end of the
     current lift's row instead of under it). */
  .gy-ov .gy-lrows { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gy-ov .gy-lrow.now, :host([bigtext]) .gy-ov .gy-lrow.now { display: flex; height: max(76px, calc(76px * var(--u, 1))); padding: 0 10px 0 12px; }
  :host([bigtext]) .gy-ov .gy-lrow.now { height: calc(100px * var(--u, 1)); }
  .gy-ov .gy-lrow.now > .gy-lgo { flex: none; }
  .gy-ov .gy-lgon { display: none; }
  .gy-lift .gy-lctl .gy-lfoot { display: none; }
  .gy-lift .gy-lfoot.gy-lfoot-side { display: grid; }
  .gy-lift .gy-lmt.main .gy-mi { --mi: 56px !important; border-radius: 16px; }
  .gy-lift .gy-lmus { margin-top: 8px; }
  /* With the room a short page gets under today's sets (panel/gym-lift.js _gymLiftScroll),
     without which the page could not scroll as far as it means to. */
  .gy-lift .gy-lsets { margin-bottom: calc(8px + var(--gy-lroom, 0px)); }
}
/* ---- The lift page's To beat section. One sticker card
   (surface, ink outline, hard shadow) in To beat's place: a row with a small "To beat / Nov 18"
   label and last time's sets as chips, then the user's records as two small tiles (Heaviest sun,
   Most at <weight> mint; one full-width Most reps tile for a lift never done with weight). A lift
   with no finished workout before: one dashed First time card. One fixed height for a text size in
   every state (--gy-lrec-h), so nothing under it moves.
   Rules: the chips never wrap: when last time's sets don't fit on the line they scroll sideways
   inside it (the end fades), so a long set list keeps the same height. The tiles' type follows
   --u and is capped by a share of the card's width (cqi: the card is a size container), so
   "102.5 × 12" and "Most at 102.5" fit two tiles across from 360 pt below text size 1.25 (the
   label has no "lb", as the chips have none; the spoken label says pounds). From 1.25
   (:host([bigtext])) the two tiles stack. */
.gy-lbeat:has(> .gy-lrec) { margin-top: 14px; }
.gy-lrec { --gy-lrtop: max(46px, calc(32px * var(--u, 1) + 12px)); --gy-lrtile: calc(34px * var(--u, 1) + 10px); --gy-lrec-h: calc(var(--gy-lrtop) + var(--gy-lrtile) + 18px); container-type: inline-size; box-sizing: border-box; height: var(--gy-lrec-h); display: flex; flex-direction: column; padding: 0 10px 8px; overflow: hidden; border-radius: var(--sol-radius); background: var(--sol-surface); color: var(--sol-text); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-hard); }
/* The top row: the label (two short lines) and last time's chips, room above them for the target
   badge (it sits 9 px over its chip). */
.gy-lrtop { flex: none; display: flex; align-items: flex-end; gap: 8px; height: var(--gy-lrtop); min-width: 0; }
.gy-lrlab { flex: none; display: flex; flex-direction: column; justify-content: flex-end; padding-bottom: 3px; height: 36px; box-sizing: border-box; font-family: var(--sol-font-display); line-height: 1.1; white-space: nowrap; }
.gy-lrlab b { font-size: calc(13px * var(--u, 1)); font-weight: 600; color: var(--sol-text); }
.gy-lrlab small { font-family: var(--sol-font-body); font-size: calc(11.5px * var(--u, 1)); font-weight: 800; color: var(--sol-muted); }
.gy-lrchips { flex: 1; min-width: 0; display: flex; align-items: flex-end; gap: 6px; height: 100%; box-sizing: border-box; padding: 0 8px 0 2px; overflow-x: auto; overflow-y: hidden; scrollbar-width: none; overscroll-behavior-x: contain; -webkit-mask-image: linear-gradient(90deg, #000 calc(100% - 14px), transparent); mask-image: linear-gradient(90deg, #000 calc(100% - 14px), transparent); }
.gy-lrchips::-webkit-scrollbar { display: none; }
.gy-lrchips .gy-sc.gy-lastset { flex: none; margin-bottom: 0; }
/* The records: two tiles under the chips. */
.gy-lrrow { flex: none; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; height: var(--gy-lrtile); margin-top: 6px; }
.gy-lrrow.n1 { grid-template-columns: minmax(0, 1fr); }
.gy-lrt { --k: var(--sol-sun); --k2: var(--sol-sun-2); min-width: 0; box-sizing: border-box; display: flex; flex-direction: column; justify-content: center; gap: 1px; padding: 3px 9px; overflow: hidden; border-radius: 12px; background: var(--k2); color: var(--sol-ink); border: 2px solid var(--sol-ink); --sol-text: var(--sol-ink); --sol-muted: var(--sol-ink-2); }
.gy-lrt.reps { --k: var(--sol-mint); --k2: var(--sol-mint-2); }
/* Big sky: the tiles in their full sticker colours (the night's partners are deeper and muddy
   under ink), the icon badge a white well. */
:host([dark]) .gy-lrt { background: var(--k); }
:host([dark]) .gy-lrt .gy-lri { background: var(--sol-surface-light, #fff); }
.gy-lrk { display: flex; align-items: center; gap: 4px; min-width: 0; height: calc(15px * var(--u, 1)); font-family: var(--sol-font-display); font-size: min(calc(11.5px * var(--u, 1)), 3.4cqi); font-weight: 600; line-height: calc(15px * var(--u, 1)); white-space: nowrap; }
.gy-lrkt { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.gy-lri { flex: none; display: inline-grid; place-items: center; width: calc(15px * var(--u, 1)); height: calc(15px * var(--u, 1)); box-sizing: border-box; border-radius: 50%; background: var(--k); border: 1.5px solid var(--sol-ink); }
.gy-lri ha-icon { --mdc-icon-size: calc(10px * var(--u, 1)); display: flex; color: var(--sol-ink); }
.gy-lrvl { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; height: calc(21px * var(--u, 1)); overflow: hidden; }
.gy-lrv { display: flex; align-items: baseline; min-width: 0; font-family: var(--sol-font-display); font-size: min(calc(18px * var(--u, 1)), 5.4cqi); font-weight: 600; line-height: 1.1; font-variant-numeric: tabular-nums; letter-spacing: -0.2px; white-space: nowrap; }
.gy-lrv b { font-weight: inherit; }
.gy-lrv i, .gy-lrv small { line-height: 1; }
.gy-lrv i { margin: 0 0.1em; font-style: normal; font-size: 0.78em; color: var(--sol-ink-2); }
.gy-lrv small { margin-left: 0.2em; font-family: var(--sol-font-body); font-size: 0.6em; font-weight: 800; color: var(--sol-ink-2); }
.gy-lrd { flex: none; font-size: min(calc(11px * var(--u, 1)), 3.3cqi); line-height: 1.1; font-weight: 800; color: var(--sol-ink-2); white-space: nowrap; }
/* First time: quiet and dashed, on the soft fill, the card's own height. */
.gy-lrec.first { flex-direction: row; align-items: center; gap: 12px; padding: 0 14px; background: var(--sol-soft); border: 2px dashed var(--sol-line); box-shadow: none; }
.gy-lrfirst { display: flex; align-items: center; gap: 12px; min-width: 0; }
.gy-lrfirst .gy-lri { --k: var(--sol-sun); width: calc(30px * var(--u, 1)); height: calc(30px * var(--u, 1)); }
.gy-lrfirst .gy-lri ha-icon { --mdc-icon-size: calc(18px * var(--u, 1)); }
.gy-lrft { display: flex; flex-direction: column; min-width: 0; }
.gy-lrft b { font-family: var(--sol-font-display); font-size: calc(17px * var(--u, 1)); font-weight: 600; line-height: 1.2; color: var(--sol-text); }
.gy-lrft small { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; font-size: calc(12.5px * var(--u, 1)); font-weight: 800; line-height: 1.25; color: var(--sol-muted); }
/* Large text: the two tiles stack (the card keeps one height whatever it shows). */
:host([bigtext]) .gy-lrec { --gy-lrec-h: calc(var(--gy-lrtop) + 2 * var(--gy-lrtile) + 24px); }
:host([bigtext]) .gy-lrrow { grid-template-columns: minmax(0, 1fr); grid-auto-rows: var(--gy-lrtile); height: calc(2 * var(--gy-lrtile) + 6px); gap: 6px; }
:host([bigtext]) .gy-lrrow.n1 { height: var(--gy-lrtile); }
:host([bigtext]) .gy-lrk, :host([bigtext]) .gy-lrd { font-size: calc(11.5px * var(--u, 1)); }
:host([bigtext]) .gy-lrv { font-size: calc(18px * var(--u, 1)); }
@keyframes gy-l-fwd { from { opacity: 0; transform: translateX(36px); } }
@keyframes gy-l-back { from { opacity: 0; transform: translateX(-36px); } }
.gy-flow.gy-in-fwd { animation: gy-l-fwd 260ms var(--sol-ease-out) both; }
.gy-flow.gy-in-back { animation: gy-l-back 260ms var(--sol-ease-out) both; }
@media (prefers-reduced-motion: reduce) {
  .gy-flow.gy-in-fwd, .gy-flow.gy-in-back, .gy-lset.pending { animation: none; }
  .gy-lrow { transition: none; }
}

/* ---- The sub-views' header, the past workout page, hit areas ---- */
/* The picker, Hidden lifts, Add your own and Change day carry the overview's sticky header (its
   own safe-area padding), so their view starts at the top. The empty slot keeps the title where it
   is on every view; Add your own has Save there instead. */
:host(:not([layout="desktop"])) .sheet[data-kind="gym-workout"] .gy-flow.gy-subv:has(> .gy-subhead) { padding-top: 0; }
.gy-pgslot { flex: none; width: 44px; height: 44px; }
.btn.small.gy-subsave { flex: none; width: auto; min-width: 64px; min-height: 44px; margin: 0; padding: 0 14px; display: inline-flex; align-items: center; justify-content: center; white-space: nowrap; }
.gy-subhead + p, .gy-subhead + .gy-search { margin-top: 8px; }
/* One Finish: the header's. The one under the lifts is a plain button (it still says when sets
   are waiting), and the typed set's Log is plain too, so the page has no second yellow action. */
.sheet .actions.gy-lfin .btn.gy-finq { background: var(--sol-surface); color: var(--sol-text); }
.gy-quick .btn.small.gy-qlog { background: var(--sol-surface); color: var(--sol-text); }
/* A typed weight or reps outside what a set can be: the field says so until it is fixed. */
.gy-sv[aria-invalid="true"] { border-color: var(--sol-bad) !important; color: var(--sol-bad); }
/* The past workout and the summary as pages: Reopen quiet under the numbers, Delete alone at the
   very end after a gap. */
.gy-sumre { display: flex; justify-content: center; margin: 12px 0 4px; }
.gy-sumre .btn.small { width: auto; min-height: 44px; padding: 0 16px; display: inline-flex; align-items: center; gap: 6px; }
.sheet .actions.gy-sumdel, .sheet .actions.gy-sumdel:last-child { position: static; margin: 40px 0 0; padding: 0; background: none; }
/* Hit areas of 44 px around small controls whose look stays small: the steppers at large text (40 px wide). The boxes keep their size. */
:host([bigtext]) .gy-lctl .gy-stepc .gy-sb { position: relative; }
:host([bigtext]) .gy-lctl .gy-stepc .gy-sb::after { content: ""; position: absolute; inset: 0 -2px; }
`;
