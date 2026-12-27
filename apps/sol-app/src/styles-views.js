// CSS for the Progress tab: the header, the glance stickers, one card per
// section (Foods to check, Grades, Food today, Week) under a coloured header strip, the month
// grades calendar, the bars, and the Progress sheets (a day's grade, the month report, meals).
// Loaded after styles.js, so rules here win. Use the --sol-* variables and utility classes from
// styles.js (.c-<colour> sets --stk); font sizes in px are scaled like the rest.
// Also holds the shared .foldbtn / .foldhead rules, which Home's open room headings use.

export const STYLES_VIEWS = `
/* Collapsible headings: Progress sections, Home rooms and modes, meals. Chevrons point right
   when closed. */
h2.foldhead { align-items: center; }
.foldbtn { flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 6px; min-height: 44px; margin: -10px 0; text-align: left; font: inherit; color: inherit; }
.foldbtn .ft { flex: none; }
.foldbtn .count { min-width: 0; margin-left: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.foldbtn .chev, .rvhead .chev, .mealhead .chev { flex: none; --mdc-icon-size: 20px; color: var(--sol-muted); transition: transform 0.2s ease; }
.foldbtn[aria-expanded="false"] .chev, .rvhead[aria-expanded="false"] .chev, .mealhead[aria-expanded="false"] .chev { transform: rotate(-90deg); }
/* Set only while a fold animates (see _foldAnimate). */
#content .folding { overflow: hidden; }

/* Header: "Progress" with the small mascot, the date at the right, then the bell and refresh
   buttons (Home Assistant's menu at the far left on phones). Same pattern as Plan and Home. */
.progress-head { display: flex; align-items: center; gap: 8px; min-height: 44px; margin: 0 0 12px; }
/* The title gives way to the round buttons at large text: it stops growing at 38px and
   can shrink (ellipsis) rather than squeeze the buttons. Unscaled form (min()) on purpose. */
.progress-head h1 { flex: 0 1 auto; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: min(calc(30px * var(--u, 1)), 38px); line-height: 1.25; }
.progress-head .topbar { display: contents; }
.progress-head .topbar > .spacer { display: none; }
.progress-head .topbar > [data-act="menu"] { order: -1; }
.progress-head + .banner { margin-top: 0; }

/* Glance: three or four stickers, each jumping to its section. Values never clip: four-digit
   ones are smaller. A grade is a small tilted stamp. The label sits at the top and the bottom
   line at the bottom of every tile, so they line up across the row whatever the value's height. */
.glance { display: grid; grid-template-columns: repeat(var(--cols, 4), minmax(0, 1fr)); gap: 8px; margin: 0 0 4px; padding-bottom: 3px; }
.glance[style*="--cols:2"] .gl:last-child:nth-child(odd) { grid-column: span 2; }
/* Under 360px four tiles leave about 50px each and every short label clips: two rows of two. */
@media (max-width: 359px) {
  .glance { grid-template-columns: repeat(min(2, var(--cols, 4)), minmax(0, 1fr)); }
  .glance .gl:last-child:nth-child(odd) { grid-column: span 2; }
}
.gl {
  position: relative; display: flex; flex-direction: column; align-items: flex-start; justify-content: space-between; gap: 2px;
  min-height: 92px; padding: 9px 9px 16px; border-radius: var(--sol-radius); text-align: left; overflow: hidden;
}
.gl.plain { background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-hard); }
.gl.plain .v ha-icon { color: var(--sol-text); }
.gl .k { max-width: 100%; font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: var(--sol-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gl .v { display: inline-flex; align-items: baseline; gap: 2px; max-width: 100%; overflow: hidden; white-space: nowrap; font-family: var(--sol-font-display); font-size: 26px; font-weight: 700; line-height: 1.1; font-variant-numeric: tabular-nums; }
.gl .v.long { font-size: 21px; }
.gl .v small { font-size: 14px; font-weight: 600; margin-left: 1px; }
.gl .v ha-icon { --mdc-icon-size: 18px; color: var(--sol-ink); align-self: center; }
.gl .gl-stamp { width: 40px; height: 40px; margin: 1px 0 1px 2px; justify-content: center; align-items: center; border-radius: 50%; background: var(--sol-stamp); color: var(--sol-ink); border: 2px solid var(--sol-ink); transform: rotate(-6deg); font-size: 22px; line-height: 1; }
.gl .gl-stamp > span { width: 32px; height: 32px; border-radius: 50%; border: 1.5px dashed currentColor; display: inline-flex; align-items: center; justify-content: center; }
.gl .s { max-width: 100%; font-size: 12px; font-weight: 800; color: var(--sol-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.glbar { position: absolute; left: 9px; right: 9px; bottom: 7px; height: 7px; border-radius: 4px; background: var(--sol-well); border: 1.5px solid var(--sol-ink); overflow: hidden; }
.glbar i { display: block; height: 100%; background: var(--sol-well-text); }
.glbar.over i { background: var(--sol-tomato); }

/* Sections: one outlined card each, its fold heading the coloured strip at the top. Cards drawn
   inside a section are just its contents, divided by the dashed line. */
.psec { margin-top: 16px; }
h2.foldhead.strip { margin: 0; min-height: 48px; padding: 0 8px 0 14px; font-family: var(--sol-font-display); font-size: 20px; font-weight: 600; letter-spacing: 0; }
.psec > h2.strip:last-child { border-bottom: 0; }
.psec h2.strip .foldbtn { margin: 0; min-height: 48px; }
.psec h2.strip .foldbtn .chev { color: var(--sol-ink); }
.psec h2.strip .count { font-family: var(--sol-font-body); font-size: 13px; font-weight: 800; color: var(--sol-ink-2); }
.psec h2.strip .count-pill { margin-left: 2px; }
/* Meals and Report: a well pill on the strip, inside a 44 px tap area. Report sits at the end of
   the month average's row on Grades (the strip that repeated the page title is gone). */
.row.pavg:has(> .pavg-report) { flex-wrap: wrap; }
.row.pavg:has(> .pavg-report) > .main { flex: 1 1 150px; }
.pavg .link.pavg-report { flex: none; margin: 0 0 0 auto; min-width: 44px; min-height: 44px; padding: 0 14px; position: relative; isolation: isolate; justify-content: center; font-size: 14px; color: var(--sol-well-text); }
.pavg .link.pavg-report::before { content: ""; position: absolute; left: 0; right: 0; top: 6px; bottom: 6px; z-index: -1; border-radius: var(--sol-radius-pill); background: var(--sol-well); border: 2px solid var(--sol-ink); box-shadow: var(--sol-shadow-sm); }
.psec h2.strip .link { flex: none; margin: 0 0 0 auto; min-width: 44px; min-height: 44px; padding: 0; position: relative; isolation: isolate; justify-content: center; font-size: 14px; color: var(--sol-well-text); }
.psec h2.strip .link { padding: 0 14px; }
.psec h2.strip .link::before { content: ""; position: absolute; left: 0; right: 0; top: 6px; bottom: 6px; z-index: -1; border-radius: var(--sol-radius-pill); background: var(--sol-well); border: 2px solid var(--sol-ink); box-shadow: var(--sol-shadow-sm); }
h2.pfhead:focus, h2.phead:focus { outline: none; }
h2.pfhead:focus-visible, h2.phead:focus-visible { outline: 3px solid var(--sol-accent-ink); outline-offset: 2px; }
/* Progress pages: the page's one section starts right under the header; Foods to check
   follows Food today on the Food page. */
.progress-head + [data-sec] > .psec, [data-sec^="p-"] + [data-sec] > .psec { margin-top: 4px; }
/* The Progress dashboard's rows (one per page, panel/insights.js _progressDashRows). */
.pdash { margin-top: 14px; }
.pdrow .main { display: flex; flex-direction: column; min-width: 0; }
.pdrow .title { font-size: 16px; font-weight: 800; line-height: 1.25; }
.pdrow .sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pdrow .trail { flex: none; color: var(--sol-muted); --mdc-icon-size: 22px; }
.pdrow .count-pill { flex: none; }
/* Progress → Gym when the reports failed to draw (panel/insights.js _renderGymPage). */
.pgymnone { display: flex; align-items: center; gap: 12px; margin-top: 4px; padding: 16px; font-size: 15px; font-weight: 700; color: var(--sol-muted); }
.pgymnone ha-icon { flex: none; width: 40px; height: 40px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-soft); border: 2px solid var(--sol-outline); color: var(--sol-text); --mdc-icon-size: 22px; }
.psec .card { background: transparent; border: 0; border-radius: 0; box-shadow: none; overflow: visible; margin: 0; }
.psec .fold > * + * { border-top: var(--sol-dash); }
.psec .card.empty, .pempty { margin: 0; }
.pempty .sub { margin-top: 4px; font-size: 13px; font-weight: 700; color: var(--sol-muted); }
.pempty .link-inline { font-size: 15px; }
/* A round sticker badge in front of a row's text. */
.pbadge { flex: none; width: 34px; height: 34px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--stk, var(--sol-sun)); color: var(--sol-ink); border: 2px solid var(--sol-outline); --mdc-icon-size: 18px; }

/* Foods to check: one row each until tapped. In the form, Log it is the one filled button, the
   label paste is a quiet link until tapped, and Dismiss is plain text. */
.review .rvhead { min-height: 60px; }
.review .rvhead .title { font-size: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rvic { flex: none; width: 34px; height: 34px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-tomato); color: var(--sol-ink); border: 2px solid var(--sol-outline); --mdc-icon-size: 18px; }
.rvbody { display: grid; gap: 8px; padding: 0 16px 14px 62px; }
.rvbody .sub { font-size: 13px; font-weight: 700; color: var(--sol-muted); }
.rvbody .amount { margin-top: 0; }
.rvbody .amount .minibtn.primary { padding: 0 18px; font-size: 15px; }
.rvcands { display: grid; gap: 2px; }
.rvcands > .sub:first-child { font-family: var(--sol-font-display); font-weight: 600; }
.rvform { display: grid; gap: 8px; }
.rvbody textarea { width: 100%; border: 2px solid var(--sol-outline); background: var(--sol-soft); color: var(--sol-text); border-radius: var(--sol-radius-sm); padding: 8px 10px; font: inherit; font-size: max(16px, calc(16px * var(--u, 1))); resize: vertical; }
.rvacts { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0 -8px -6px 0; }
.rvlabel { min-height: 44px; padding: 0; font-size: 15px; font-weight: 800; color: var(--sol-accent-ink); text-align: left; text-decoration: underline; text-underline-offset: 3px; }
.rvdismiss { min-height: 44px; margin-left: auto; padding: 0 8px; font-size: 15px; font-weight: 700; color: var(--sol-muted); }
.rv.open .rvhead { padding-bottom: 6px; }

/* Food today: the calories in big numbers over a thick candy bar, then protein and fiber as
   labelled candy bars. Meals live in a sheet (the strip's Meals pill). */
.pfood { padding: 12px 16px 16px; }
.pfcal { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.pfnum { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.pfnum b { font-family: var(--sol-font-display); font-size: 28px; font-weight: 700; }
.pfnum small { font-size: 14px; font-weight: 700; color: var(--sol-muted); }
.pfleft { flex: none; font-size: 14px; font-weight: 800; color: var(--sol-muted); font-variant-numeric: tabular-nums; }
.pfleft.over { color: var(--sol-bad); }
.pfbar { height: 20px; border-radius: 10px; margin-top: 6px; }
.pfmac { display: grid; gap: 10px; margin-top: 14px; }
.pm { display: grid; grid-template-columns: calc(62px * var(--u, 1)) minmax(0, 1fr) calc(78px * var(--u, 1)); align-items: center; gap: 10px; }
.pm .k { font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; }
.pm .bar { height: 16px; }
.pm .n { text-align: right; font-size: 14px; font-weight: 800; white-space: nowrap; font-variant-numeric: tabular-nums; }
.pm .n small { font-size: 13px; font-weight: 700; color: var(--sol-muted); }
.pfnone { margin-top: 12px; font-size: 14px; font-weight: 700; color: var(--sol-muted); }
/* Bars grow in only when Progress opens (see _growIn), not on every redraw. */
.bar i.anim-in { transform-origin: left center; animation: barin 0.8s var(--sol-ease-out) both; }
@keyframes barin { from { transform: scaleX(0); } }

/* Month and week steppers: the label in the display font between two round outlined buttons. */
.navrow { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; }
.navrow b { font-family: var(--sol-font-display); font-size: 18px; font-weight: 600; text-align: center; }
.navrow .iconbtn { width: 44px; height: 44px; color: var(--sol-text); position: relative; isolation: isolate; }
.navrow .iconbtn::before { content: ""; position: absolute; inset: 5px; z-index: -1; border-radius: 50%; background: var(--sol-surface); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); }
.navrow .iconbtn:active { background: none; transform: translate(1px, 2px); }
.navrow .iconbtn[disabled] { opacity: 0.3; }

/* Grades. The month average is a big stamp on a band in its grade's colour. */
.gstamp { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 48px; height: 48px; border-radius: 50%; background: var(--stk, var(--sol-soft)); color: var(--sol-ink); border: var(--sol-ow) solid var(--sol-ink); box-shadow: var(--sol-shadow-sm); transform: rotate(-6deg); font-family: var(--sol-font-display); font-size: 22px; font-weight: 700; line-height: 1; }
.gstamp > span { width: 38px; height: 38px; border-radius: 50%; border: 2px dashed currentColor; display: inline-flex; align-items: center; justify-content: center; }
.gstamp.none { background: var(--sol-soft); color: var(--sol-muted); border-color: var(--sol-outline); }
.gstamp.big { width: 62px; height: 62px; font-size: 28px; background: var(--sol-stamp); }
.gstamp.big > span { width: 50px; height: 50px; }
.gstamp.big.none { background: var(--sol-soft); }
.sheetgrade .gstamp.big { background: var(--stk, var(--sol-soft)); }
.row.pavg { min-height: 84px; gap: 14px; padding: 10px 16px; border-bottom: 0; }
.row.pavg:not(.strip) { background: var(--sol-soft); }
.row.pavg .title { font-family: var(--sol-font-display); font-size: 18px; font-weight: 600; }
.row.pusual { min-height: 56px; }
.row.sheetgrade { min-height: 80px; gap: 14px; padding: 6px 4px 10px; }
.row.sheetgrade .title { font-family: var(--sol-font-display); font-size: 19px; font-weight: 600; }
/* The month grid: weekday headers, then one square per day. A graded day is a sticker in its
   grade's colour (A and B mint, C sun, D and F tomato); today is ringed and lifted; days to come
   are dashed outlines. Fits 375 px at every text size: the numbers follow the text size only up
   to a share of the screen width. A day is as wide as its column (no wider, so neighbours
   never overlap at 320 px) and at least 44 px tall, so each keeps a 44 px tall tap area; where
   the column is wider than 44 px it stays square. */
.cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 5px; padding: 12px 10px 14px; }
.cal .wd { padding-bottom: 2px; text-align: center; font-family: var(--sol-font-display); font-weight: 600; color: var(--sol-muted); font-size: min(calc(12px * var(--u, 1)), 3.4vw); }
.cal .d {
  box-sizing: border-box; width: 100%; min-width: 0; min-height: 44px; aspect-ratio: 1; overflow: hidden; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0;
  border-radius: var(--sol-radius-sm); background: var(--sol-soft); color: var(--sol-muted); border: 2px solid transparent;
  font-size: min(calc(11px * var(--u, 1)), 3.2vw); font-weight: 800; line-height: 1.1;
}
.cal .d b { font-family: var(--sol-font-display); font-weight: 700; font-size: min(calc(17px * var(--u, 1)), 4.8vw); line-height: 1.05; }
.cal .d.tone-good, .cal .d.tone-warn, .cal .d.tone-bad { color: var(--sol-ink); border-color: var(--sol-ink); box-shadow: 1px 2px 0 var(--sol-shadow-c); }
.cal .d.tone-good { background: var(--sol-mint); }
.cal .d.tone-warn { background: var(--sol-sun); }
.cal .d.tone-bad { background: var(--sol-tomato); }
.cal .d.tone-good > span, .cal .d.tone-warn > span, .cal .d.tone-bad > span { color: var(--sol-ink-2); }
.cal .d.today { border: var(--sol-ow) solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); transform: rotate(-4deg); }
.cal .d.today.tone-good, .cal .d.today.tone-warn, .cal .d.today.tone-bad { border-color: var(--sol-ink); }
.cal .d.future { background: none; border: 2px dashed var(--sol-line); color: var(--sol-muted); opacity: 0.8; }
.cal button.d { padding: 0; transition: transform var(--sol-dur-fast) ease; }
.cal button.d:active { transform: translate(1px, 2px); box-shadow: none; }
.cal button.d.today:active { transform: rotate(-4deg) translate(1px, 2px); }

/* Week: three small stickers, then candy bars per habit and per routine step. */
.wkstats { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; padding: 6px 12px 16px; align-items: stretch; }
.wkstats > div { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 74px; padding: 8px 4px; border-radius: var(--sol-radius-sm); background: var(--stk); color: var(--sol-ink); border: 2px solid var(--sol-ink); box-shadow: var(--sol-shadow-sm); }
.wkstats > .none { background: none; color: var(--sol-muted); border: 2px dashed var(--sol-line); box-shadow: none; }
.wkstats .v { line-height: 1.1; white-space: nowrap; font-size: min(calc(24px * var(--u, 1)), 6.2vw); }
.wkstats .v small { font-size: 14px; font-weight: 600; }
.wkstats .k { margin-top: 2px; line-height: 1.2; font-size: 12px; font-weight: 800; color: var(--sol-ink-2); text-wrap: balance; }
.wkstats > .none .k { color: var(--sol-muted); }
.psec h2.sub {
  margin: 0; min-height: 40px; padding: 0 14px; display: flex; align-items: center; gap: 8px; background: var(--sol-soft); color: var(--sol-muted-on-soft);
  font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase;
}
.psec h2.sub .count { font-family: var(--sol-font-body); font-size: 12px; font-weight: 700; letter-spacing: 0; text-transform: none; color: var(--sol-muted-on-soft); }
.hbar { display: grid; grid-template-columns: minmax(0, 1fr) minmax(64px, 124px) auto; gap: 10px; align-items: center; min-height: 44px; padding: 8px 16px; font-size: 15px; font-weight: 800; }
.hbar > div:first-child { min-width: 0; overflow-wrap: break-word; }
.hbar .bar { height: 16px; border-radius: 8px; background: var(--sol-track); border: 2px solid var(--sol-outline); overflow: hidden; }
.hbar .bar i { display: block; height: 100%; background: repeating-linear-gradient(135deg, var(--stk, var(--sol-mint)) 0 8px, var(--stk-2, var(--sol-mint-2)) 8px 16px); border-right: 2px solid var(--sol-outline); }
.hbar .bar i[style*="width:0%"] { border-right: 0; }
.hbar .n { text-align: right; color: var(--sol-muted); font-size: 14px; font-variant-numeric: tabular-nums; }
/* The month report: each letter in the display font beside its bar. */
.hbar[role="listitem"] > div:first-child { font-family: var(--sol-font-display); font-size: 18px; font-weight: 700; }

/* The Meals sheet reuses the meal rows. Its "Meals" pill on Food today is hidden: the Meals today
   card under Foods to check is the same list, on the phone as on desktop. */
.mealsheet .meals, .mealsheet .card.empty { margin-top: 4px; }
.psec h2.strip .link[data-act="meals"] { display: none; }
.mealhead { min-height: 52px; }
.mealhead .title { font-family: var(--sol-font-display); font-weight: 600; }
.mealhead .sub.one { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mealhead .trail { color: var(--sol-text); font-weight: 800; font-variant-numeric: tabular-nums; }
.meal .mealitems { background: var(--sol-soft); border-top: var(--sol-dash); }
.mealitems .row { min-height: 48px; padding-left: 28px; }
.mealitems .title { font-size: 15px; }

/* Desktop: Progress arranged in columns. Everything is
   under :host([layout="desktop"]), so the phone is untouched. */
:host([layout="desktop"]) .glance { gap: 16px; margin-bottom: 8px; }
:host([layout="desktop"]) .gl { min-height: 108px; padding: 12px 14px 20px; }
:host([layout="desktop"]) .glbar { left: 14px; right: 14px; }
/* The dashboard's pages: a three-column grid of cards (two where the column is narrower), the
   last row stretching to fill. */
:host([layout="desktop"]) [data-sec="p-dash-rows"] { container-type: inline-size; }
:host([layout="desktop"]) .pdash { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 16px; margin-top: 16px; background: none; border: 0; border-radius: 0; box-shadow: none; overflow: visible; }
:host([layout="desktop"]) .pdash > * + * { border-top: 0; }
:host([layout="desktop"]) .pdash > .pdrow { grid-column: span 3; width: auto; min-width: 0; min-height: 84px; padding: 12px 16px; background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); border-radius: var(--sol-radius); box-shadow: var(--sol-shadow-hard); transition: transform var(--sol-dur-fast) ease, box-shadow var(--sol-dur-fast) ease; }
:host([layout="desktop"]) .pdash > .pdrow:last-child:nth-child(odd) { grid-column: span 6; }
@media (hover: hover) { :host([layout="desktop"]) .pdash > .pdrow:hover { transform: translate(-1px, -2px); box-shadow: 4px 6px 0 var(--sol-shadow-c); } }
:host([layout="desktop"]) .pdash > .pdrow:active { transform: translate(1px, 2px); box-shadow: 1px 1px 0 var(--sol-shadow-c); }
/* Three cards a row from 680px of column: a short last row splits the six tracks evenly. */
@container (min-width: 680px) {
  :host([layout="desktop"]) .pdash > .pdrow { grid-column: span 2; }
  :host([layout="desktop"]) .pdash > .pdrow:last-child:nth-child(3n + 1) { grid-column: span 6; }
  :host([layout="desktop"]) .pdash > .pdrow:last-child:nth-child(3n + 2), :host([layout="desktop"]) .pdash > .pdrow:nth-last-child(2):nth-child(3n + 1) { grid-column: span 3; }
}

/* Food and Week: the page is a two-column grid; its empty marker sections take no cell. */
:host([layout="desktop"]) #content:has(> [data-sec="p-food"]) { display: grid; grid-template-columns: minmax(0, 1.22fr) minmax(0, 1fr); column-gap: 24px; row-gap: 12px; align-items: start; align-content: start; }
:host([layout="desktop"]) #content:has(> [data-sec="p-food"]) > [data-sec]:empty { display: none; }
:host([layout="desktop"]) #content:has(> [data-sec="p-food"]) > [data-sec="head"], :host([layout="desktop"]) #content:has(> [data-sec="p-food"]) > [data-sec="status"] { grid-column: 1 / -1; }
:host([layout="desktop"]) #content:has(> [data-sec="p-food"]) > [data-sec] > .psec { margin-top: 4px; }
:host([layout="desktop"]) #content:has(> [data-sec="p-food"]) > [data-sec="food"] { grid-column: 1; grid-row: 2 / span 3; align-self: stretch; display: flex; flex-direction: column; }
:host([layout="desktop"]) #content:has(> [data-sec="p-food"]) > [data-sec="food"] > .psec { flex: 1; display: flex; flex-direction: column; }
:host([layout="desktop"]) #content:has(> [data-sec="p-food"]) > [data-sec="food"] > .psec > .fold { flex: 1; display: flex; }
:host([layout="desktop"]) #content:has(> [data-sec="p-food"]) > [data-sec="food"] .pfood { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 28px; }
:host([layout="desktop"]) #content:has(> [data-sec="p-food"]) > :is([data-sec="review"], [data-sec="meals"]) { grid-column: 2; }
/* The Meals pill is the same list as the Meals today card (on the phone too of the
   flow work), so it is hidden everywhere: see the rule outside this block. */
:host([layout="desktop"]) .pfood { padding: 16px 20px 20px; }
:host([layout="desktop"]) .pfnum b { font-size: 34px; }
:host([layout="desktop"]) .pfbar { height: 22px; margin-top: 8px; }
:host([layout="desktop"]) .pfmac { gap: 14px; margin-top: 0; }
:host([layout="desktop"]) .pm { grid-template-columns: calc(72px * var(--u, 1)) minmax(0, 1fr) calc(96px * var(--u, 1)); }
:host([layout="desktop"]) .psec h2.strip .count { margin-left: auto; padding-right: 6px; }
:host([layout="desktop"]) .rvbody { padding-right: 20px; }
:host([layout="desktop"]) .rvhead .sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@media (hover: hover) { :host([layout="desktop"]) .mealhead:hover, :host([layout="desktop"]) .rvhead:hover { background: var(--sol-soft); } }

/* Grades: the month grid on the left, the month's average, today so far and the report (letters
   and highlights, the Report pill's content) in a column on the right. */
:host([layout="desktop"]) .psec .fold:has(> .cal) { display: grid; grid-template-columns: minmax(0, 1fr) clamp(260px, 30%, 360px); align-items: start; }
:host([layout="desktop"]) .psec .fold:has(> .cal) > * { min-width: 0; }
:host([layout="desktop"]) .psec .fold:has(> .cal) > .navrow { grid-column: 1; grid-row: 1; border-top: 0; }
:host([layout="desktop"]) .psec .fold:has(> .cal) > .cal { grid-column: 1; grid-row: 2 / span 4; border-top: 0; padding: 4px 16px 20px; gap: 8px; }
:host([layout="desktop"]) .psec .fold:has(> .cal) > .pavg { grid-column: 2; grid-row: 1; border-top: 0; border-left: var(--sol-dash); min-height: 60px; align-self: stretch; }
:host([layout="desktop"]) .psec .fold:has(> .cal) > .pusual { grid-column: 2; grid-row: 2; border-left: var(--sol-dash); }
:host([layout="desktop"]) .psec .fold:has(> .cal) > .gmonth { grid-column: 2; grid-row: 3; border-left: var(--sol-dash); padding: 0 16px 16px; }
:host([layout="desktop"]) .psec .fold:has(> .cal) > .gmonth > .eyebrow:first-child { margin-top: 16px !important; }
:host([layout="desktop"]) .gmonth .card { background: var(--sol-surface); border: var(--sol-border); border-radius: var(--sol-radius); box-shadow: var(--sol-shadow-sm); overflow: hidden; }
:host([layout="desktop"]) .cal .d { aspect-ratio: 6 / 5; }
:host([layout="desktop"]) .cal .wd { font-size: calc(13px * var(--u, 1)); }
:host([layout="desktop"]) .cal .d { font-size: calc(12px * var(--u, 1)); }
:host([layout="desktop"]) .cal .d b { font-size: calc(20px * var(--u, 1)); }
@media (hover: hover) { :host([layout="desktop"]) .cal button.d:hover { transform: translate(-1px, -2px); box-shadow: 3px 4px 0 var(--sol-shadow-c); } }
@media (hover: hover) { :host([layout="desktop"]) .cal button.d.today:hover { transform: rotate(-4deg) translate(-1px, -2px); } }
:host([layout="desktop"]) .navrow { padding: 10px 14px; }


@media (prefers-reduced-motion: reduce) {
  .foldbtn .chev, .rvhead .chev, .mealhead .chev, .cal button.d { transition: none; }
  .cal button.d:active, .navrow .iconbtn:active { transform: none; }
  .cal button.d.today:active { transform: rotate(-4deg); }
  .bar i.anim-in { animation: none; }
}
`;
