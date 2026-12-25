// CSS for Year in grades (panel/year-grades.js), and the Month | Year
// control on Progress → Grades. Added to the shadow root by _ygStyle through scaleFonts, so every
// font size is plain px and scales with --u. Colours: a traffic light, the same in both themes (A and
// B green, C yellow, D and F red; the user's choice), ink text on them; the letter is always
// written in the month and the picked day, so colour is never the only sign. Lines and surfaces from the theme tokens, dark touches under :host([dark]). Class names
// start "yg-"; a square is "q" with "b-A" to "b-F", "none", "rest", "fut", "ld" (being read),
// "err" (couldn't load), "now" (today so far) and "sel" (the picked day).

export const STYLES_YEAR = `
:host { --yg-edge: rgba(31, 26, 20, 0.45); --yg-go: #45c07a; --yg-slow: var(--sol-sun); --yg-stop: #f2594b; }
:host([dark]) { --yg-edge: rgba(255, 241, 201, 0.55); }
.b-A, .b-B { --yg: var(--yg-go); }
.b-C { --yg: var(--yg-slow); }
.b-D, .b-F { --yg: var(--yg-stop); }

/* Progress → Grades: Month | Year above the month's navigation. */
.gy-seg.yg-range { width: auto; max-width: 280px; margin: 12px auto 0; }
:host([layout="desktop"]) .psec .fold:has(> .cal) > .yg-top { grid-column: 1; grid-row: 1; }
:host([layout="desktop"]) .yg-top > .navrow { border-top: 0; }
.yg-wd { font-size: min(calc(13px * var(--u, 1)), 3.6vw) !important; }
.yg-mhead b { font-size: min(calc(19px * var(--u, 1)), 5.8vw) !important; }

/* The page. */
.yg-years { margin: 0 0 8px; }
.card.yg-card { overflow: hidden; }
.yg-strip { justify-content: space-between; gap: 10px; min-height: 48px; }
.yg-st { font-family: var(--sol-font-display); font-weight: 600; font-size: 19px; line-height: 1.2; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.yg-n { flex: none; font-family: var(--sol-font-display); font-weight: 700; font-size: 20px; white-space: nowrap; }
.yg-status { display: flex; align-items: center; gap: 10px; min-height: calc(32px + 22px * var(--u, 1)); padding: 4px 12px; box-sizing: border-box; border-bottom: 2px dashed var(--sol-line); }
.yg-stt { flex: 1; min-width: 0; font-size: 14px; font-weight: 700; line-height: 1.3; color: var(--sol-muted); overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.yg-stt.bad { color: var(--sol-bad); }
.yg-retry { flex: none; }
.yg-rows { padding: 6px 8px 4px; }
.yg-row { display: flex; align-items: center; gap: 4px; width: 100%; min-height: 44px; padding: 0 6px; margin: 0; box-sizing: border-box; border: 2px solid transparent; border-radius: 12px; background: none; color: var(--sol-text); cursor: pointer; text-align: left; }
.yg-row.on { background: var(--sol-soft); border-color: var(--sol-outline); }
.yg-row:focus-visible { outline: 3px solid var(--sol-focus); outline-offset: 1px; }
.yg-mon { flex: none; width: 2.6em; font-family: var(--sol-font-display); font-weight: 600; font-size: 13px; color: var(--sol-muted); }
.yg-sqs { flex: 1; min-width: 0; max-width: calc(31 * 13px); display: grid; grid-template-columns: repeat(31, minmax(0, 1fr)); gap: 1.5px; }
.q { display: block; aspect-ratio: 1; border-radius: 2px; box-sizing: border-box; border: 1.5px solid var(--sol-line); background: transparent; }
.q[class*="b-"] { background: var(--yg); border: 1px solid var(--yg-edge); }
.q.now { opacity: 0.6; }
.q.rest { border-style: dotted; }
.q.fut { opacity: 0.45; }
.q.ld { border-color: transparent; background: var(--sol-track); animation: yg-pulse 1.1s ease-in-out infinite alternate; }
.q.err { border: 1.5px solid var(--sol-bad); background: transparent; }
.q.sel { outline: 2px solid var(--sol-text); outline-offset: 1px; }
@keyframes yg-pulse { from { opacity: 0.35; } to { opacity: 0.9; } }
@media (prefers-reduced-motion: reduce) { .q.ld { animation: none; opacity: 0.6; } }

.yg-mhead { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin: 4px 12px 8px; padding-top: 12px; border-top: 2px dashed var(--sol-line); }
.yg-mhead b { font-family: var(--sol-font-display); font-weight: 600; font-size: 19px; min-width: 0; }
.yg-mhead span { flex: none; font-family: var(--sol-font-display); font-size: 13px; color: var(--sol-muted); }
.yg-cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; padding: 0 12px 12px; }
.yg-wd { text-align: center; font-family: var(--sol-font-display); font-size: 13px; color: var(--sol-muted); overflow: hidden; text-overflow: clip; white-space: nowrap; }
.yg-d { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; min-width: 0; min-height: 46px; padding: 2px 0; box-sizing: border-box; border-radius: 12px; border: 2px dashed var(--sol-line); background: transparent; color: var(--sol-muted); font-family: var(--sol-font-display); font-weight: 600; cursor: pointer; }
.yg-d span { font-size: 12px; line-height: 1; }
.yg-d b { font-size: 16px; font-weight: 700; line-height: 1; min-height: 16px; display: flex; align-items: center; }
.yg-d b ha-icon { --mdc-icon-size: 14px; }
.yg-d[class*="b-"] { background: var(--yg); color: var(--sol-ink); border: var(--sol-border); box-shadow: 1px 2px 0 var(--sol-shadow-c); }
.yg-d.now { border-style: dashed; }
.yg-d.old, .q.old { opacity: 0.75; } /* 0.5 turned the red pink */
.yg-d.fut { opacity: 0.55; }
.yg-d.ld { border-color: transparent; background: var(--sol-track); }
.yg-d.err { border: 2px solid var(--sol-bad); }
.yg-d.sel { box-shadow: 0 0 0 3px var(--sol-text); }
.yg-d:focus-visible { outline: 3px solid var(--sol-focus); outline-offset: 2px; }
.yg-blank { min-height: 46px; }

/* The picked day: two one-line texts and Open day under them, always the same height. */
.yg-detail { display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-areas: "dot text" "open open"; align-items: center; column-gap: 12px; row-gap: 8px; margin: 0 12px 12px; padding: 10px 12px; border-radius: 12px; background: var(--sol-soft); border: 2px dashed var(--sol-line); }
.yg-dot { grid-area: dot; display: flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 12px; box-sizing: border-box; border: 2px dashed var(--sol-line); color: var(--sol-muted); font-family: var(--sol-font-display); font-weight: 700; font-size: 20px; line-height: 1; }
.yg-dot[class*="b-"] { background: var(--yg); color: var(--sol-ink); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); }
.yg-dt { grid-area: text; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.yg-dt b, .yg-dt span { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.3; }
.yg-dt b { font-size: 15px; font-weight: 800; color: var(--sol-text); }
.yg-dt span { font-size: 14px; font-weight: 700; color: var(--sol-muted); }
.yg-open { grid-area: open; justify-self: end; }
.yg-open:disabled { opacity: 0.5; }

.yg-hint { margin: 16px 4px 0; font-size: 14px; font-weight: 700; line-height: 1.4; color: var(--sol-muted); }
.yg-legend { display: grid; grid-template-columns: repeat(auto-fit, minmax(calc(46px * var(--u, 1)), 1fr)); gap: 6px; margin-top: 10px; }
.yg-lg { display: flex; flex-direction: column; align-items: center; gap: 3px; min-width: 0; padding: 8px 2px; border-radius: 14px; background: var(--sol-surface); color: var(--sol-text); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); }
.yg-lg .q { width: 14px; border-radius: 3px; }
.yg-lg b { font-family: var(--sol-font-display); font-weight: 600; font-size: 15px; line-height: 1.1; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.yg-lg span { font-size: 13px; font-weight: 700; color: var(--sol-muted); }
.yg-run { margin-top: 14px; padding: 12px 16px; border-radius: var(--sol-radius); }
.yg-k { font-family: var(--sol-font-display); font-weight: 600; font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; }
.yg-v { font-family: var(--sol-font-display); font-weight: 700; font-size: 26px; margin-top: 2px; }
.yg-s { font-size: 14px; font-weight: 700; margin-top: 2px; }
.card.yg-facts { margin-top: 14px; }
.yg-facts .row { min-height: 0; }
.yg-facts .row + .row { border-top: 2px dashed var(--sol-line); }
.yg-facts .sub { margin: 0 0 2px; }
`;
