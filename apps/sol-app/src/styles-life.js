// Life analytics pages (panel/life.js): Deep work trends. Added to the shadow root by
// _lsStyle through scaleFonts, so every px font size follows --u. No backticks in here. The look
// is Gym Explorer's: the segmented control (gy-seg), sticker stats, a bar chart in the card.
export const STYLES_LIFE = `
.ls-seg { margin: 0 0 12px; }
.ls-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 0 0 12px; }
.ls-stat { display: flex; flex-direction: column; justify-content: center; min-height: 82px; padding: 8px 8px; border-radius: var(--sol-radius-sm); background: var(--stk); color: var(--sol-ink); border: 2px solid var(--sol-ink); box-shadow: var(--sol-shadow-sm); box-sizing: border-box; min-width: 0; }
.ls-stat.none { background: none; color: var(--sol-muted); border: 2px dashed var(--sol-line); box-shadow: none; }
.ls-stat .k { font-family: var(--sol-font-display); font-weight: 600; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; line-height: 1.2; }
.ls-stat .v { font-family: var(--sol-font-display); font-weight: 700; font-size: 20px; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ls-stat .s { font-size: 12px; font-weight: 700; line-height: 1.25; opacity: 0.85; }
.card.ls-card { padding: 14px 14px 12px; margin: 0 0 12px; }
.ls-h { font-family: var(--sol-font-display); font-weight: 700; font-size: 20px; line-height: 1.2; margin: 0 0 4px; }
.sheet p.ls-lead { margin: 0 0 12px; font-size: 15px; line-height: 1.4; font-weight: 600; color: var(--sol-muted); }
.sheet p.ls-note { margin: 10px 0 0; font-size: 13px; line-height: 1.4; font-weight: 600; color: var(--sol-muted); }
.ls-thin { min-height: 120px; display: flex; align-items: center; font-size: 15px; font-weight: 700; line-height: 1.4; color: var(--sol-text); }
.ls-ph { min-height: 260px; border-radius: 12px; background: var(--sol-soft); }

/* Weekly bars: counted solid, the unreflected half dashed on top, the week's target a line. */
.ls-chart { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 6px; align-items: end; height: 170px; padding: 0 2px; }
.ls-col { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; height: 100%; min-width: 0; }
.ls-cv { position: absolute; left: -4px; right: -4px; margin-bottom: 2px; text-align: center; font-family: var(--sol-font-display); font-weight: 600; font-size: 12px; line-height: 1.2; color: var(--sol-text); white-space: nowrap; z-index: 1; }
.ls-cw { position: relative; flex: 1; width: 100%; }
.ls-cb { position: absolute; left: 8%; right: 8%; bottom: 0; display: block; min-height: 2px; border-radius: 7px 7px 0 0; background: var(--sol-track); border: 2px solid var(--sol-outline); border-bottom: 0; box-sizing: border-box; }
.ls-cb.hit { background: var(--sol-grape); }
.ls-cb.cur { background: repeating-linear-gradient(135deg, var(--sol-grape) 0 6px, transparent 6px 10px); }
.ls-cb.wait { background: none; border: 2px dashed var(--sol-muted); border-bottom: 0; }
.ls-cb.zero { border: 0; }
.ls-tg { position: absolute; left: 0; right: 0; height: 0; border-top: 2px dashed var(--sol-text); }
.ls-days { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 6px; padding: 6px 2px 0; border-top: 2px solid var(--sol-outline); }
.ls-days span { text-align: center; font-family: var(--sol-font-display); font-size: 11px; line-height: 1.2; color: var(--sol-muted); white-space: nowrap; overflow: hidden; }
.ls-days b { display: block; font-size: 11px; color: var(--sol-text); }

/* Quality rows: one per week, two small bars out of 5. */
.ls-q { display: grid; grid-template-columns: 4.6em minmax(0, 1fr) minmax(0, 1fr) 3.4em; gap: 8px; align-items: center; min-height: 44px; padding: 6px 0; font-size: 14px; font-weight: 700; }
.ls-q + .ls-q { border-top: var(--sol-dash); }
.ls-q.head { min-height: 0; padding: 0 0 4px; font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--sol-muted); }
.ls-q .wk { font-family: var(--sol-font-display); font-weight: 600; white-space: nowrap; }
.ls-q .qb { display: flex; align-items: center; gap: 6px; min-width: 0; }
.ls-q .qb i { flex: 1; height: 12px; border-radius: 6px; background: var(--sol-track); border: 2px solid var(--sol-outline); overflow: hidden; position: relative; }
.ls-q .qb i::after { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: var(--w, 0%); background: var(--stk, var(--sol-sky)); }
.ls-q .qb span { flex: none; width: 2em; text-align: right; font-variant-numeric: tabular-nums; }
.ls-q .n { text-align: right; color: var(--sol-muted); font-variant-numeric: tabular-nums; }
.ls-q.none { color: var(--sol-muted); }

/* Category trends on Progress → Grades. */
.psec .strip .count { margin-left: auto; font-size: 13px; font-weight: 800; color: var(--sol-ink-2); }
.row.ls-tr { min-height: 64px; gap: 10px; }
.row.ls-tr .sub { white-space: normal; line-height: 1.3; }
.ls-spark { flex: none; width: 104px; height: 36px; overflow: visible; }
.ls-spark.ph { display: block; border-radius: 8px; background: var(--sol-soft); }
.ls-spark polyline { fill: none; stroke: var(--sol-text); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.ls-spark circle { fill: var(--sol-card, var(--sol-surface)); stroke: var(--sol-text); stroke-width: 1.6; }
.ls-spark circle.cur { fill: var(--sol-grape); }
.ls-spark .med { stroke: var(--sol-muted); stroke-width: 1.5; stroke-dasharray: 4 3; }
.sheet p.ls-trnote, p.ls-trnote { margin: 0; padding: 8px 14px 12px; font-size: 13px; line-height: 1.4; font-weight: 600; color: var(--sol-muted); }

/* By weekday on the Trends card. */
.ls-wdh { padding: 12px 14px 4px; border-top: var(--sol-dash); font-family: var(--sol-font-display); font-weight: 600; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--sol-muted); }
.ls-wd { padding: 0 14px; }
.ls-wd.ph { height: 220px; margin: 0 14px; padding: 0; border-radius: 12px; background: var(--sol-soft); }
.ls-wd .hbar { min-height: 30px; }
.ls-wd .hbar.none { opacity: 0.55; }
.ls-wd .n small { font-size: 11px; color: var(--sol-muted); font-weight: 700; }
.ls-wdl { margin: 8px 0 4px; padding: 0 14px 0 32px; font-size: 14px; font-weight: 600; line-height: 1.4; color: var(--sol-text); }
.ls-wdl li + li { margin-top: 4px; }

/* Habits, 8 weeks: a 7-row by 8-column grid per habit (a column a week, Monday on top). */
.row.ls-hab { min-height: 96px; gap: 12px; align-items: center; }
.row.ls-hab .sub { white-space: normal; line-height: 1.3; }
.ls-hgrid { flex: none; display: grid; grid-auto-flow: column; grid-template-rows: repeat(7, 10px); grid-auto-columns: 10px; gap: 2px; }
.ls-hgrid.ph { width: 94px; height: 82px; border-radius: 8px; background: var(--sol-soft); }
.ls-hgrid i, .ls-key i { display: block; width: 10px; height: 10px; border-radius: 2px; box-sizing: border-box; }
.hs-done { background: var(--sol-mint); border: 1px solid var(--sol-outline); }
.hs-min { background: linear-gradient(135deg, var(--sol-mint) 50%, transparent 50%); border: 1px solid var(--sol-outline); }
.hs-missed { background: var(--sol-tomato); border: 1px solid var(--sol-outline); }
.hs-skip { border: 1.5px dashed var(--sol-muted); }
.hs-off { background: var(--sol-track); opacity: 0.5; }
.hs-open { border: 1.5px solid var(--sol-text); }
.hs-future { visibility: hidden; }
.ls-key { display: flex; flex-wrap: wrap; gap: 6px 12px; margin: 0 0 10px; font-size: 13px; font-weight: 700; color: var(--sol-muted); }
.ls-key span { display: inline-flex; align-items: center; gap: 5px; }

/* Start hours: one bar per 2-hour slot that ever had a session. */
.ls-records .row { min-height: 52px; }
`;
