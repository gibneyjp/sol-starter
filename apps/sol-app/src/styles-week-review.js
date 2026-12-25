// Week in review (panel/week-review.js). Added to the shadow root by
// _wrStyle through scaleFonts, so every px font size follows --u. No backticks in here.
export const STYLES_WEEK_REVIEW = `
/* The page: the body fills the screen under the header, so the Previous / Next bar sits at the
   bottom on every area, short or long (as Gym Explorer's step bar). */
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet[data-kind="week-review"] { display: flex; flex-direction: column; }
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet[data-kind="week-review"] > .sheet-body { flex: 1 0 auto; display: flex; flex-direction: column; margin-bottom: calc(-20px - env(safe-area-inset-bottom, 0px)); }
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet[data-kind="week-review"] > .sheet-body > .wr-bar { margin-top: auto; }
:host(:not([layout="desktop"])) .scrim[data-page] .sheet-body > .wr-bar { margin-left: calc(-1 * var(--pg-pl, 16px)); margin-right: calc(-1 * var(--pg-pr, 16px)); padding-left: var(--pg-pl, 16px); padding-right: var(--pg-pr, 16px); }
:host([layout="desktop"]) .sheet[data-kind="week-review"] { height: 88vh; }
.wr-body { padding-bottom: 16px; }
.row.wr-ready { width: 100%; margin: 0 0 12px; border-radius: 14px; border: var(--sol-border); background: var(--sol-sun); color: var(--sol-ink); box-shadow: var(--sol-shadow-sm); }
.row.wr-ready .sub { color: var(--sol-ink-2); }
.row.wr-ready .trail, .row.wr-ready ha-icon { color: var(--sol-ink); }
.row.wr-wake { min-height: 52px; padding-left: 0; padding-right: 0; }
.row.wr-wake .trail { font-weight: 800; font-size: 14px; }
.sheet p.wr-note { margin: 8px 0 0; font-size: 13px; line-height: 1.4; font-weight: 600; color: var(--sol-muted); }

/* Week stepper and the area dots (decorative: the strip says "3 of 8"). */
.wr-top { display: grid; grid-template-columns: 44px minmax(0, 1fr) 44px; align-items: center; gap: 8px; margin: 0 0 12px; }
.wr-top .iconbtn.wr-wk { width: 44px; height: 44px; margin: 0; }
.wr-top .iconbtn.wr-wk:disabled { opacity: 0.35; box-shadow: none; }
.wr-mid { display: flex; flex-direction: column; align-items: center; gap: 6px; min-width: 0; }
.wr-wkname { font-family: var(--sol-font-display); font-weight: 600; font-size: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.wr-dots { display: flex; gap: 6px; align-items: center; }
.wr-dots i { display: block; width: 10px; height: 10px; border-radius: 999px; border: 2px solid var(--sol-outline); box-sizing: border-box; }
.wr-dots i.past { background: var(--sol-outline); }
.wr-dots i.on { width: 22px; background: var(--sol-sun); }

/* The area card: a coloured strip, then a big line, one sentence and the figures. */
.card.wr-card { overflow: hidden; padding: 0; margin: 0; }
.wr-strip { justify-content: space-between; }
.wr-strip h2 { color: var(--sol-ink); }
.wr-pos { font-family: var(--sol-font-display); font-weight: 600; font-size: 14px; color: var(--sol-ink); white-space: nowrap; }
.wr-in { padding: 14px 16px 18px; min-height: 160px; box-sizing: border-box; }
.wr-big { font-family: var(--sol-font-display); font-weight: 700; font-size: 34px; line-height: 1.1; overflow-wrap: anywhere; }
.sheet p.wr-lead { margin: 8px 0 0; font-size: 16px; line-height: 1.45; color: var(--sol-muted); font-weight: 600; }
.sheet p.wr-lead.wr-none { margin: 0; color: var(--sol-text); font-weight: 700; }
.wr-ph { background: var(--sol-soft); border-radius: 12px; }
.wr-big.wr-ph { height: 38px; width: 60%; }
.wr-phbody { height: 150px; margin-top: 16px; }
.wr-retry { margin-top: 14px; }
.wr-retry .btn { width: 100%; min-height: 48px; }
.sheet p.wr-note { margin: 10px 0 0; font-weight: 600; font-size: 14px; line-height: 1.4; color: var(--sol-muted); }
.wr-label { margin: 18px 0 4px; font-family: var(--sol-font-display); font-weight: 600; font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--sol-muted); }

/* Grades: seven day stamps. */
.wr-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; margin-top: 16px; }
.wr-day { display: flex; flex-direction: column; align-items: center; gap: 6px; min-width: 0; }
.wr-dk { font-family: var(--sol-font-display); font-size: 13px; color: var(--sol-muted); }
/* The stamps shrink with the screen (320 px, large text) so seven always fit side by side. */
.gstamp.wr-stamp { width: min(38px, 10vw); height: min(38px, 10vw); font-size: min(calc(16px * var(--u, 1)), 4.4vw); }
.gstamp.wr-stamp > span { width: 76%; height: 76%; }
.wr-days .wr-dk { font-size: min(calc(13px * var(--u, 1)), 3.6vw); }
.gstamp.wr-stamp.future { background: transparent; border-style: dashed; border-color: var(--sol-line); box-shadow: none; }
.gstamp.wr-stamp.future > span { border: 0; }
.gstamp.wr-stamp.sofar > span { border-style: dotted; }

/* Tiles: two or three bright figures in a row. */
.wr-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-top: 16px; }
.wr-tiles.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.wr-tile { min-width: 0; padding: 10px 12px; border-radius: 16px; border: var(--sol-border); box-shadow: var(--sol-shadow-hard); background: var(--stk); color: var(--sol-ink); }
.wr-tile span { display: block; font-family: var(--sol-font-display); font-weight: 600; font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wr-tile b { display: block; margin-top: 2px; font-family: var(--sol-font-display); font-weight: 700; font-size: 22px; overflow-wrap: anywhere; }

/* Habit and routine bars (the Progress week's .hbar) inside the card's own padding. */
.wr-bars .hbar, .hbar.wr-food { padding: 6px 0; }
.hbar.wr-food { margin-top: 14px; }
.hbar.wr-mv { grid-template-columns: minmax(0, 1fr) minmax(64px, 110px) 3.2em; }
.hbar.wr-mv > div:first-child small { display: block; margin-top: 2px; font-family: var(--sol-font-body, inherit); font-size: 12px; font-weight: 700; color: var(--sol-muted); }
.hbar.wr-mv > div:first-child small.good { color: var(--sol-good); }
.hbar.wr-mv > div:first-child small.bad { color: var(--sol-warn); }
.hbar.wr-mv .n { color: inherit; font-weight: 800; }
.wr-tiles.wr-wrap .wr-tile span { white-space: normal; line-height: 1.25; min-height: 2.5em; }
.wr-tiles.wr-wrap .wr-tile b { font-size: 20px; }
.wr-bars .hbar.wr-gap .n { color: var(--sol-muted); font-weight: 600; }

/* Rows: a name and a value, dashed lines between. */
.wr-list { display: flex; flex-direction: column; }
.wr-row { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 6px 0; font-size: 15px; font-weight: 700; box-sizing: border-box; }
.wr-row + .wr-row { border-top: var(--sol-dash); }
.wr-rn { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.wr-chip { flex: none; font-family: var(--sol-font-display); font-size: 14px; padding: 3px 10px; border-radius: 999px; background: var(--stk); color: var(--sol-ink); border: 2px solid var(--sol-outline); white-space: nowrap; }
.wr-amt { flex: none; font-family: var(--sol-font-display); font-weight: 600; font-size: 18px; white-space: nowrap; }
.wr-amt.good { color: var(--sol-good); }
.wr-dot { flex: none; width: 20px; height: 20px; border-radius: 7px; background: var(--stk); border: 2px solid var(--sol-outline); box-sizing: border-box; }
.wr-where { flex: none; font-size: 13px; color: var(--sol-muted); max-width: 45%; text-align: right; }

/* Deep work: minutes a day as bars. */
.wr-chart { display: flex; gap: 6px; height: 160px; margin-top: 18px; border-bottom: 2px solid var(--sol-outline); }
.wr-col { flex: 1; min-width: 0; display: grid; grid-template-rows: auto minmax(0, 1fr); justify-items: center; gap: 4px; }
.wr-cm { font-family: var(--sol-font-display); font-size: 13px; color: var(--sol-muted); min-height: 1.2em; }
.wr-cw { position: relative; width: 100%; }
.wr-cb { position: absolute; left: 0; right: 0; bottom: 0; display: block; min-height: 2px; border-radius: 8px 8px 0 0; background: var(--sol-track); border: 2px solid var(--sol-outline); border-bottom: 0; box-sizing: border-box; }
.wr-cb.hit { background: var(--sol-grape); }
.wr-cb.zero { border: 0; }
.row.wr-more { margin-top: 12px; width: 100%; border-top: var(--sol-dash); padding-left: 0; padding-right: 0; background: none; }
.wr-cb.wait { background: none; border: 2px dashed var(--sol-muted); border-bottom: 0; border-radius: 8px 8px 0 0; }
.wr-chartdays { display: flex; gap: 6px; margin-top: 4px; }
.wr-chartdays .wr-dk { flex: 1; text-align: center; }

/* The bar: Previous and Next, the same two boxes on every area. */
.sheet .actions.wr-bar { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; align-items: center; }
.wr-bar .btn { display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-height: 52px; margin: 0; padding: 0 16px; min-width: 0; white-space: nowrap; }
.wr-bar .btn span { overflow: hidden; text-overflow: ellipsis; }
.wr-bar .btn ha-icon { flex: none; --mdc-icon-size: 22px; margin: 0; }
.wr-bar .btn:disabled { opacity: 0.4; box-shadow: none; }
/* Large text: the tiles one under another, so a label and its figure are never cut. */
:host([bigtext]) .wr-tiles, :host([bigtext]) .wr-tiles.two { grid-template-columns: minmax(0, 1fr); }
`;
