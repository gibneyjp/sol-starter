// CSS for the Today card on Plan's dashboard (panel/today.js _todayCard, class names "tc-") and the
// Manage tab (panel/finance.js "fn", panel/finance-analytics.js "fa", what they share "mg").
// Loaded after the other style modules; colours are the tokens and utility classes from styles.js
// (.sticker, .c-<colour>). Font sizes in px are scaled by --u like the rest. Every part of the Today
// card has a fixed height whatever its state, so nothing moves under a finger.

export const STYLES_MANAGE = `
/* ---- The Today card */
.todaycard { margin: 0 0 4px; padding: 0; overflow: hidden; }
.tc-head { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 64px; padding: 8px 14px 8px 16px; text-align: left; color: var(--sol-text); }
.tc-head .gstamp { width: 44px; height: 44px; font-size: 20px; }
.tc-head .gstamp > span { width: 35px; height: 35px; }
.tc-head .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.tc-head .k { font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: var(--sol-muted); }
.tc-head .title { font-family: var(--sol-font-display); font-size: 19px; font-weight: 700; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.todaycard .trail { flex: none; color: var(--sol-muted); --mdc-icon-size: 22px; }
.tc-next { display: flex; align-items: center; gap: 12px; min-height: 70px; padding: 8px 14px 8px 16px; border-radius: 0; border-left: 0; border-right: 0; box-shadow: none; }
.tc-next .main { flex: 1; min-width: 0; }
.tc-next .k { font-family: var(--sol-font-display); font-size: 11.5px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: var(--sol-muted); }
.tc-next .title { font-size: 16.5px; font-weight: 800; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-next .sub { font-size: 13px; font-weight: 700; color: var(--sol-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* The action's box is the same size in every state: Done, Start, a tick, an icon. */
.todaycard .tc-act { flex: none; box-sizing: border-box; width: 96px; min-width: 96px; max-width: 96px; margin: 0; min-height: 44px; display: inline-flex; align-items: center; justify-content: center; gap: 4px; padding: 0 8px; }
.btn.tc-done { background: var(--sol-mint); color: var(--sol-ink); border-color: var(--sol-ink); }
.btn.tc-done.busy { opacity: 0.7; }
.tc-ticked { border-radius: var(--sol-radius-pill); background: var(--sol-well); color: var(--sol-well-text); border: 2px solid var(--sol-ink); font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; --mdc-icon-size: 18px; }
.tc-icon { --mdc-icon-size: 24px; color: var(--sol-ink); }
.tc-lines { display: block; width: 100%; padding: 6px 14px 8px 16px; text-align: left; color: var(--sol-text); }
.tc-line { display: flex; align-items: center; gap: 10px; min-height: 36px; font-size: 14px; }
.tc-line .pbadge { width: 26px; height: 26px; --mdc-icon-size: 15px; }
.tc-line b { flex: none; width: 82px; font-weight: 800; }
.tc-line .v { flex: 1; min-width: 0; color: var(--sol-muted); font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-head:active, .tc-lines:active { background: var(--sol-soft); }
:host([bigtext]) .tc-line b { width: auto; }

/* ---- Manage: the Balances card has the same fixed height in every state: the figures show a dash
   until the read lands, and the row below keeps its height. Each account row has a fixed height
   whatever its text. */
.psec.mgst { margin-bottom: 18px; }
.mgnums { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; padding: 12px 16px 6px; }
.mgnum { display: flex; flex-direction: column; min-width: 0; }
.mgnum b { font-family: var(--sol-font-display); font-size: 24px; font-weight: 700; line-height: 1.1; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
/* Labels take up to two lines, always reserved, so a figure landing never changes the height. */
.mgnum span { font-size: 13px; font-weight: 800; line-height: 1.2; min-height: 2.4em; overflow-wrap: break-word; color: var(--sol-muted); }
.mgstopen { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 64px; padding: 8px 14px 8px 16px; border-top: var(--sol-dash); text-align: left; color: var(--sol-text); }
.mgstopen .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.mgstopen .title { font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mgstopen .sub { font-size: 13.5px; font-weight: 700; color: var(--sol-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mgstopen .trail { flex: none; color: var(--sol-muted); --mdc-icon-size: 22px; }
.mgsterr .sub { overflow: visible; }
/* "Try again": the words stay small, the hit area is at least 44 px each way, reaching 12 px below
   the words and the rest upward, inside the row (the card clips). */
.mgsterr .link-inline { min-height: 0; padding: 0; position: relative; }
.mgsterr .link-inline::after { content: ""; position: absolute; left: 50%; bottom: -12px; width: max(100% + 16px, 44px); height: 48px; transform: translateX(-50%); }
a.row.fnrow { text-decoration: none; }
a.row.fnrow:active { background: var(--sol-soft); }
/* A figure never breaks inside ("$5,2" over "51" at 320 px with large text): one line, shrinking
   with the screen. */
.fnbal .mgnum b { font-size: min(calc(24px * var(--u, 1)), 6vw); overflow-wrap: normal; white-space: nowrap; }
/* Nothing to read yet: one card saying how to connect Sure. */
.card.fnconnect { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 20px 18px; }
.fnconnect .pbadge { width: 44px; height: 44px; --mdc-icon-size: 24px; }
.fnconnect h2 { margin: 0; font-family: var(--sol-font-display); font-size: 21px; font-weight: 700; line-height: 1.2; text-wrap: balance; }
.fnconnect p { margin: 0; font-size: 15px; font-weight: 700; line-height: 1.45; color: var(--sol-muted); }
.fnconnect .btn { width: auto; min-width: 132px; min-height: 44px; margin: 4px 0 0; }
:host([layout="desktop"]) .card.fnconnect { max-width: 560px; }
.psec.fnaccts { margin-bottom: 18px; }
.fnlist { display: block; }
.row.fnacct { display: flex; align-items: center; gap: 12px; height: 64px; min-height: 64px; padding: 6px 14px 6px 16px; color: var(--sol-text); }
.row.fnacct + .row.fnacct { border-top: var(--sol-dash); }
:host([bigtext]) .row.fnacct { height: 84px; }
.fnacct .main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.fnacct .title { font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fnacct .sub { font-size: 13.5px; font-weight: 700; color: var(--sol-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fnamt { flex: none; max-width: 48%; font-family: var(--sol-font-display); font-size: 17px; font-weight: 700; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fnamt.owed { color: var(--sol-bad); }

/* ---- Money analytics (panel/finance-analytics.js, class names "fa") ----------------
   Series colours are the dataviz reference palette, validated against Sol's surfaces with
   scripts/validate_palette.js: light on #ffffff (every check passes; four slots under 3:1, so the
   legend, direct read-outs and the table carry the identity), dark on #24376f (all pass). Slot 0
   is the one grey "Other". Text never takes a series colour. */
:host { --fa-1: #257de0; --fa-2: #f47230; --fa-3: #00b894; --fa-4: #f2a600; --fa-5: #ee7fac; --fa-6: #008a17; --fa-7: #6a4ce2; --fa-0: #9a9287; --fa-in: #008a17; --fa-out: #5a4f41; }
:host([dark]) { --fa-1: #338ced; --fa-2: #e76624; --fa-3: #00a888; --fa-4: #d28e05; --fa-5: #e24d8b; --fa-6: #0aac23; --fa-7: #9887ef; --fa-0: #8f9bbd; --fa-in: #0aac23; --fa-out: #cdd6ec; }
.fa-s0 { --fa-c: var(--fa-0); } .fa-s1 { --fa-c: var(--fa-1); } .fa-s2 { --fa-c: var(--fa-2); } .fa-s3 { --fa-c: var(--fa-3); }
.fa-s4 { --fa-c: var(--fa-4); } .fa-s5 { --fa-c: var(--fa-5); } .fa-s6 { --fa-c: var(--fa-6); } .fa-s7 { --fa-c: var(--fa-7); }
.fadot { flex: none; display: inline-block; width: 12px; height: 12px; border-radius: 4px; background: var(--fa-c, var(--fa-0)); box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--sol-text) 35%, transparent); }
.fadot.fa-in-key { background: var(--fa-in); } .fadot.fa-out-key { background: var(--fa-out); }
.fadot.fa-part-key { background: repeating-linear-gradient(135deg, var(--fa-0) 0 2px, transparent 2px 5px); }

/* The phone's Spending card: three figures, three fixed rows, one closing row. */
.psec.facard { margin-bottom: 18px; }
.falist { display: block; padding: 0 0 4px; }
.row.facrow { display: flex; align-items: center; gap: 10px; height: 48px; min-height: 48px; padding: 4px 16px; color: var(--sol-text); }
:host([bigtext]) .row.facrow { height: 60px; }
.facrow .main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.facrow .title { font-weight: 800; font-size: 14.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fabar { display: block; height: 8px; border-radius: 4px; background: var(--sol-track, var(--sol-soft)); overflow: hidden; }
.fabar i { display: block; height: 100%; border-radius: 4px; background: var(--fa-c); }
.row.fapace .sub { font-size: 13px; font-weight: 700; color: var(--sol-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.faamt { flex: none; font-family: var(--sol-font-display); font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums; }

/* The desktop page. Never drawn on the phone; written plainly since only the desktop renders it. */
.fa-top { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; align-items: start; }
.fa-top > .psec { margin-bottom: 0; }
.fa.card { position: relative; margin: 24px 0 18px; padding: 20px 24px 24px; }
.fa-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; }
.fa-title { margin: 0; font-family: var(--sol-font-display); font-size: 26px; font-weight: 700; }
.fa-sub { margin: 0; font-size: 14px; font-weight: 700; color: var(--sol-muted); }
.fa-msg { margin: 16px 0 4px; font-weight: 700; color: var(--sol-muted); }
.fa-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 12px 16px; margin: 16px 0 12px; }
.fa-segs { display: inline-flex; padding: 3px; gap: 2px; border: var(--sol-border); border-radius: var(--sol-radius-pill); background: var(--sol-surface); }
.fa-seg { min-height: 36px; padding: 0 16px; border-radius: var(--sol-radius-pill); font-weight: 800; color: var(--sol-text); cursor: pointer; }
.fa-seg.on { background: var(--sol-accent); color: var(--sol-on-fill); }
.fa-chip { display: inline-flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 10px 0 12px; border: var(--sol-border); border-radius: var(--sol-radius-pill); background: var(--sol-soft); font-weight: 800; color: var(--sol-text); cursor: pointer; --mdc-icon-size: 18px; }
.fa-hint { font-size: 13.5px; font-weight: 700; color: var(--sol-muted); }
.fa-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; }
.fa-kpi { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 14px 16px; border: var(--sol-border); border-radius: var(--sol-radius); background: var(--sol-surface); }
.fa-kpi .k { font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: var(--sol-muted); }
.fa-kpi b { font-family: var(--sol-font-display); font-size: 28px; font-weight: 700; line-height: 1.1; font-variant-numeric: tabular-nums; white-space: nowrap; }
.fa-kpi .s { font-size: 13px; font-weight: 700; color: var(--sol-muted); line-height: 1.3; }
.fa-meter { display: block; height: 8px; margin-top: 4px; border-radius: 4px; background: var(--sol-track, var(--sol-soft)); overflow: hidden; }
.fa-meter i { display: block; height: 100%; border-radius: 4px; background: var(--fa-1); }
.fa-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }
.fa-box { min-width: 0; padding: 16px 18px; border: var(--sol-border); border-radius: var(--sol-radius); background: var(--sol-surface); }
.fa-wide { grid-column: 1 / -1; }
.fa-box h3 { margin: 0 0 8px; font-family: var(--sol-font-display); font-size: 18px; font-weight: 700; }
.fa-box h4 { margin: 0 0 4px; font-family: var(--sol-font-display); font-size: 16px; font-weight: 700; }
.fa-cap { margin: 0 0 10px; font-size: 13px; font-weight: 700; color: var(--sol-muted); }
.fa-legend { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 0 0 8px; }
.fa-lg { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; font-size: 13.5px; font-weight: 700; color: var(--sol-text); }
button.fa-lg { cursor: pointer; border-radius: 8px; padding: 0 4px; margin: 0 -4px; }
button.fa-lg[aria-pressed="true"] { text-decoration: underline; text-underline-offset: 3px; }
.fa-lgpart { color: var(--sol-muted); }
.fa-svg { display: block; width: 100%; height: auto; overflow: visible; font-family: var(--sol-font-body); }
.fa-gl { stroke: var(--sol-line); stroke-width: 1; }
.fa-base { stroke: color-mix(in srgb, var(--sol-text) 55%, transparent); stroke-width: 1.5; }
.fa-ax { fill: var(--sol-muted); font-size: 13px; font-weight: 700; }
.fa-ax.now { fill: var(--sol-text); font-weight: 800; }
.fa-seg-m { fill: var(--fa-c); cursor: pointer; }
.fa-col .fa-hit { fill: transparent; }
.fa-col:hover .fa-hit, .fa-col:focus-visible .fa-hit { fill: color-mix(in srgb, var(--sol-text) 6%, transparent); }
.fa-col:focus-visible { outline: none; }
.fa-col:focus-visible .fa-hit { stroke: var(--sol-text); stroke-width: 2; }
/* A month or week that is not over, or began before the bank history: faded, so it never reads
   like a whole one (the legend says so). */
.fa-part .fa-seg-m, .fa-part .fa-in, .fa-part .fa-out { fill-opacity: 0.45; }
.fa-lim { stroke: var(--sol-text); stroke-width: 2; stroke-dasharray: 6 5; }
.fa-limt { fill: var(--sol-text); font-size: 13px; font-weight: 800; paint-order: stroke; stroke: var(--sol-surface); stroke-width: 4px; }
.fa-in { fill: var(--fa-in); } .fa-out { fill: var(--fa-out); }
.fa-net { fill: var(--sol-text); font-size: 13px; font-weight: 800; }
.fa-net.neg { fill: var(--sol-bad); }
.fa-blist { display: flex; flex-direction: column; gap: 2px; }
.fa-brow { display: grid; grid-template-columns: minmax(120px, 34%) minmax(0, 1fr) 76px; align-items: center; gap: 12px; min-height: 34px; padding: 2px 6px; border-radius: 8px; text-align: left; color: var(--sol-text); cursor: pointer; }
.fa-brow:hover, .fa-brow.on { background: var(--sol-soft); }
.fa-bname { display: inline-flex; align-items: center; gap: 8px; min-width: 0; font-size: 14px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fa-btrack { position: relative; display: block; height: 12px; border-radius: 4px; background: var(--sol-track, var(--sol-soft)); }
.fa-btrack i { display: block; height: 100%; border-radius: 4px; background: var(--fa-c); }
.fa-tick { position: absolute; top: -4px; width: 3px; height: 20px; margin-left: -1.5px; border-radius: 2px; background: var(--sol-text); }
.fa-tick-key { display: inline-block; width: 3px; height: 12px; margin: 0 2px -1px 4px; border-radius: 2px; background: var(--sol-text); }
.fa-bval { font-size: 14px; font-weight: 800; text-align: right; font-variant-numeric: tabular-nums; }
.fa-tablewrap { overflow-x: auto; }
.fa-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.fa-table th, .fa-table td { padding: 8px 10px; border-bottom: 1px solid var(--sol-line); text-align: right; font-size: 14px; font-weight: 700; white-space: nowrap; }
.fa-table thead th { font-size: 12px; letter-spacing: 0.6px; text-transform: uppercase; color: var(--sol-muted); font-weight: 800; }
.fa-table th[scope="row"], .fa-table thead th:first-child { text-align: left; }
.fa-table tr.on { background: var(--sol-soft); }
.fa-table .fa-limc { font-weight: 800; }
.fa-tot th, .fa-tot td { border-bottom: 0; border-top: 2px solid var(--sol-text); font-weight: 800; }
.fa-tcat { display: inline-flex; align-items: center; gap: 8px; text-align: left; font-weight: 800; color: var(--sol-text); cursor: pointer; }
.fa-tcat > span:last-child { display: flex; flex-direction: column; }
.fa-subs { font-size: 12px; font-weight: 700; color: var(--sol-muted); white-space: normal; }
.fa-trend ha-icon { --mdc-icon-size: 18px; color: var(--sol-muted); }
.fa-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.fa-ol { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; }
.fa-li { display: flex; align-items: center; gap: 10px; min-height: 42px; padding: 4px 0; border-bottom: 1px solid var(--sol-line); }
.fa-li:last-child { border-bottom: 0; }
.fa-li b { flex: none; font-variant-numeric: tabular-nums; font-weight: 800; }
.fa-lname { flex: 1; min-width: 0; display: flex; flex-direction: column; font-weight: 800; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fa-lname small { font-size: 12px; font-weight: 700; color: var(--sol-muted); }
.fa-lbar { flex: 0 0 28%; height: 8px; border-radius: 4px; background: var(--sol-track, var(--sol-soft)); overflow: hidden; }
.fa-lbar i { display: block; height: 100%; border-radius: 4px; background: var(--fa-c); }
.fa-none { color: var(--sol-muted); font-weight: 700; }
.fa-incbox { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; }
.fa-sumcap { margin: 10px 0 0; }
.fa-table td.fa-drift { color: var(--sol-muted); white-space: nowrap; }
.fa-table td.fa-drift.up { color: inherit; font-weight: 800; }
.fa-note { margin: 16px 2px 0; font-size: 13px; font-weight: 700; line-height: 1.45; color: var(--sol-muted); }
.fa-note b { color: var(--sol-text); }
.fa-tip { position: absolute; z-index: 20; display: flex; flex-direction: column; gap: 2px; max-width: 260px; padding: 8px 10px; border: var(--sol-border); border-radius: 10px; background: var(--sol-surface); color: var(--sol-text); box-shadow: var(--sol-shadow-hard); font-size: 13px; font-weight: 700; pointer-events: none; }
.fa-tip[hidden] { display: none; }
.fa-tip b { font-weight: 800; }
@media (max-width: 1199px) {
  .fa-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .fa-grid, .fa-top, .fa-incbox { grid-template-columns: minmax(0, 1fr); }
}
@media (forced-colors: active) {
  .fa-seg-m, .fa-in, .fa-out, .fadot, .fa-btrack i, .fa-lbar i, .fabar i { forced-color-adjust: none; }
}
`;
