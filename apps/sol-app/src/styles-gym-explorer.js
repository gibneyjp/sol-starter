// CSS for Gym Explorer (panel/gym-explorer.js, gym-charts.js and body.js bodyIcon): Progress →
// Gym with the set log, its muscle and lift pages, the charts and the muscle icons. Loaded after
// styles-gym.js through scaleFonts, so every font size is written as plain px ("font-size: 13px")
// and scales with --u. Colours are the theme tokens from styles.js and the body picture's --gy-*
// tokens from styles-gym.js; light and dark from the same rules, dark-only touches under
// :host([dark]). Class names start "gy-" (Explorer's own: "gy-x", the charts "gy-lc", "gy-wb",
// "gy-mini", the muscle icon "gy-mi", the segmented control "gy-seg").

export const STYLES_GYM_X = `
/* ---- Rows ---- */
.row.gy-xrow { gap: 10px; }
.row.gy-xrow .title { overflow-wrap: anywhere; }
.gy-xrchip { flex: none; display: inline-flex; }
.gy-xrside { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 5px; }
.gy-xrside .gy-mini { width: 64px; height: 22px; }
.gy-xchip { gap: 2px; height: 24px; padding: 0 8px; font-size: 12px; }
.gy-xchip ha-icon { --mdc-icon-size: 14px; margin-left: -2px; }

/* ---- Mini trend (row) ---- */
.gy-mini { position: relative; flex: none; display: block; width: 56px; height: 26px; }
.gy-mini.none { width: 56px; }
.gy-mini svg { display: block; width: 100%; height: 100%; overflow: visible; }
.gy-mini polyline { fill: none; stroke: var(--sol-outline); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.gy-mini i { position: absolute; width: 9px; height: 9px; margin: -4.5px 0 0 -4.5px; border-radius: 50%; background: var(--stk); border: 2px solid var(--sol-outline); box-sizing: border-box; }

/* ---- Muscle icon: the Aqua figure cropped round one muscle ---- */
.gy-mi { flex: none; display: inline-flex; width: var(--mi, 52px); height: var(--mi, 52px); border-radius: calc(var(--mi, 52px) * 0.26); overflow: hidden; background: var(--sol-surface); border: 2px solid var(--sol-outline); box-sizing: border-box; --mi-o: 3; --mi-x: 0.9; --mi-t: 1.6; }
.gy-mi.lg { border-width: var(--sol-ow, 2.5px); box-shadow: var(--sol-shadow-sm); border-radius: 22px; --mi-o: 4; --mi-x: 1.1; --mi-t: 2; }
.gy-mi svg { display: block; width: 100%; height: 100%; }
/* The shapes live once in the sprite (body.js bodyIconSprite) and every tile is a <use> of one.
   A <use> instance takes no rule from this stylesheet, so the symbol's groups paint themselves
   with inline styles that read these properties, inherited from the tile: line weights by size
   (--mi-o contour, --mi-x other muscles, --mi-t this muscle) and colours by theme. */
.gy-sprite { position: absolute; width: 0; height: 0; overflow: hidden; pointer-events: none; }
.gy-mi { --mi-oc: color-mix(in srgb, var(--gy-edge) 55%, transparent); --mi-kc: color-mix(in srgb, var(--gy-line) 30%, transparent); --mi-xf: color-mix(in srgb, var(--gy-off) 70%, var(--gy-skin)); --mi-xc: color-mix(in srgb, var(--gy-line) 38%, transparent); --mi-tf: var(--gy-h4); --mi-tc: var(--gy-h5s); }
:host([dark]) .gy-mi { background: var(--gy-base); --mi-oc: color-mix(in srgb, var(--gy-edge) 45%, transparent); --mi-xf: var(--gy-off); --mi-xc: color-mix(in srgb, var(--gy-line) 70%, transparent); --mi-tf: var(--gy-h2); --mi-tc: var(--gy-h4s); }

/* ---- Muscle row: icon, name, quiet line, one bar ---- */
.gy-xmrow { min-height: 76px; padding-top: 10px; padding-bottom: 10px; }
.gy-xmrow .main { display: flex; flex-direction: column; }
.gy-xmrow .sub { margin-top: 1px; }
.gy-xbar { position: relative; display: block; height: 10px; margin-top: 7px; border-radius: 5px; background: var(--sol-track); border: 2px solid var(--sol-line); overflow: hidden; }
.gy-xbar .band { position: absolute; top: 0; bottom: 0; background: repeating-linear-gradient(135deg, transparent 0 4px, color-mix(in srgb, var(--sol-muted) 30%, transparent) 4px 6px); border-left: 2px solid color-mix(in srgb, var(--sol-muted) 45%, transparent); border-right: 2px solid color-mix(in srgb, var(--sol-muted) 45%, transparent); box-sizing: border-box; }
.gy-xbar i { position: absolute; top: 0; bottom: 0; left: 0; }
.gy-xbar i.m { background: var(--gy-h4); border-right: 2px solid var(--sol-outline); }
:host([dark]) .gy-xbar i.m { background: var(--gy-h3); }

/* ---- Lift and record rows with an icon ---- */
.gy-xliftrow, .gy-xbestrow, .gy-xrecrow { padding-left: 12px; }
.gy-xbestrow .sub + .sub { margin-top: 0; }
.gy-xnew { display: inline-flex; align-items: center; height: 20px; margin-left: 4px; padding: 0 7px; border-radius: 10px; font-size: 11.5px; font-weight: 800; vertical-align: 2px; box-shadow: none; color: var(--sol-ink); }

/* ---- How to read this ---- */
.gy-xhelp { display: inline-flex; align-items: center; gap: 5px; flex: none; min-height: 44px; padding: 0 12px 0 9px; border-radius: var(--sol-radius-pill); border: 2px solid var(--sol-line); background: var(--sol-surface); color: var(--sol-text); font-family: var(--sol-font-body); font-weight: 800; font-size: 13px; white-space: nowrap; cursor: pointer; }
.gy-xhelp ha-icon { --mdc-icon-size: 18px; color: var(--sol-blue); }

/* ---- Segmented control ---- */
.gy-seg { display: flex; width: 100%; padding: 3px; gap: 3px; border-radius: var(--sol-radius-pill); background: var(--sol-soft); border: 2px solid var(--sol-outline); box-sizing: border-box; }
.gy-segb { flex: 1 1 0; min-width: 0; min-height: 44px; padding: 0 6px; border: 2px solid transparent; border-radius: var(--sol-radius-pill); background: none; color: var(--sol-muted-on-soft, var(--sol-muted)); font-family: var(--sol-font-display); font-weight: 600; font-size: 14.5px; line-height: 1.1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
.gy-segb.on { background: var(--sol-sun); color: var(--sol-ink); border-color: var(--sol-outline); box-shadow: var(--sol-shadow-sm); }
.gy-segb:focus-visible { outline: 3px solid var(--sol-blue); outline-offset: 1px; }

/* ---- Not enough yet ---- */
.card.gy-xthin { display: flex; gap: 12px; align-items: flex-start; margin-top: 12px; padding: 12px 14px; border-style: dashed; box-shadow: none; background: var(--sol-soft); }
.gy-xthin-i { flex: none; display: inline-flex; width: 34px; height: 34px; align-items: center; justify-content: center; border-radius: 50%; background: var(--sol-mint); color: var(--sol-ink); border: 2px solid var(--sol-outline); }
.gy-xthin-i ha-icon { --mdc-icon-size: 19px; }
.card.gy-xthin b { font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; }
.card.gy-xthin p { margin: 2px 0 0; font-size: 13.5px; font-weight: 700; color: var(--sol-muted); line-height: 1.35; }

/* ---- Line chart ---- */
.gy-lc { position: relative; margin-top: 12px; }
.gy-ro { display: flex; align-items: baseline; gap: 8px; height: calc(30px * var(--u, 1)); padding: 0 4px; overflow: hidden; white-space: nowrap; }
.gy-ro-v { flex: none; font-family: var(--sol-font-display); font-size: 22px; font-weight: 600; line-height: 30px; }
.gy-ro-d { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 13.5px; font-weight: 800; color: var(--sol-muted); }
.gy-lc-body { display: grid; grid-template-columns: 38px minmax(0, 1fr); grid-template-rows: var(--gyh, 176px) auto; column-gap: 6px; margin-top: 4px; }
.gy-lc-y { position: relative; }
.gy-lc-y span { position: absolute; right: 0; font-size: 11.5px; font-weight: 800; color: var(--sol-muted); line-height: 1; white-space: nowrap; }
.gy-lc-y .t { top: 0; transform: translateY(-50%); }
.gy-lc-y .b { bottom: 0; transform: translateY(50%); }
.gy-lc-y .u { top: 50%; transform: translateY(-50%); font-size: 10.5px; opacity: 0.8; }
.gy-lc-plot { position: relative; border-left: 2px solid var(--sol-line); border-bottom: 2px solid var(--sol-line); touch-action: pan-y; cursor: crosshair; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
.gy-lc-plot::before { content: ""; position: absolute; top: 0; left: 0; right: 0; height: 0; border-top: 2px dashed var(--sol-line); }
.gy-lc-plot svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.gy-lc-plot line { stroke: var(--sol-line); stroke-width: 1.5; stroke-dasharray: 3 4; vector-effect: non-scaling-stroke; }
.gy-lc-plot polyline { fill: none; stroke: var(--sol-outline); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.gy-dot { position: absolute; width: 10px; height: 10px; margin: -5px 0 0 -5px; border-radius: 50%; background: var(--sol-surface); border: 2px solid var(--sol-outline); box-sizing: border-box; pointer-events: none; }
.gy-dot.now { width: 16px; height: 16px; margin: -8px 0 0 -8px; background: var(--stk); border-width: 2.5px; }
.gy-dot.sel { background: var(--sol-sun); box-shadow: 0 0 0 3px color-mix(in srgb, var(--sol-sun) 45%, transparent); }
.gy-dot.now.sel { background: var(--sol-sun); }
.gy-cross { position: absolute; top: -4px; bottom: 0; width: 0; border-left: 2px solid var(--sol-muted); opacity: 0.55; pointer-events: none; }
.gy-lc-x { grid-column: 2; position: relative; height: 22px; }
.gy-xl { position: absolute; top: 6px; font-size: 11.5px; font-weight: 800; color: var(--sol-muted); white-space: nowrap; }
.gy-xl.m { transform: translateX(-50%); }
.gy-xl.e { transform: translateX(-100%); }
.gy-lc-empty { display: flex; align-items: center; justify-content: center; height: calc(var(--gyh, 176px) + 56px); }

/* ---- Weekly bars ---- */
.gy-wb { margin-top: 10px; }
.gy-wb-grid { position: relative; display: grid; grid-template-columns: repeat(var(--n, 12), minmax(0, 1fr)); gap: 4px; align-items: end; padding: 0 2px; }
.gy-wb-band { position: absolute; left: -2px; right: -2px; z-index: 0; background: color-mix(in srgb, var(--sol-muted) 16%, transparent); border-top: 2px dashed var(--sol-line); border-bottom: 2px dashed var(--sol-line); pointer-events: none; }
.gy-wb-col { position: relative; display: flex; flex-direction: column; align-items: center; gap: 3px; min-width: 0; }
.gy-wb-v { height: 13px; font-family: var(--sol-font-display); font-size: 10px; font-weight: 600; line-height: 13px; color: var(--sol-muted); }
.gy-wb-track { position: relative; width: 100%; height: var(--gyh, 120px); }
.gy-wb-track i { margin: 0 auto; max-width: 24px; position: absolute; left: 0; right: 0; bottom: 0; box-sizing: border-box; border: 2px solid var(--sol-outline); }
.gy-wb-track i.m { background: var(--gy-h4); border-radius: 0 0 4px 4px; }
.gy-wb-track i.h { background: var(--gy-h2); border-style: dashed; border-bottom: 0; border-radius: 6px 6px 0 0; }
.gy-wb-track i.m:last-child { border-radius: 6px 6px 4px 4px; }
.gy-wb-col.now .gy-wb-track i { opacity: 0.6; }
.gy-wb-l { display: flex; flex-direction: column; align-items: center; line-height: 1.05; font-size: 10.5px; font-weight: 800; color: var(--sol-muted); }
.gy-wb-l small { font-size: 8.5px; text-transform: uppercase; letter-spacing: 0.3px; }
.gy-wb-col.now .gy-wb-l { color: var(--sol-text); }

/* ---- Sheets: shared ---- */
.gy-xback { display: inline-flex; align-items: center; gap: 2px; min-height: 44px; margin: -6px 0 2px -6px; padding: 0 8px 0 2px; font-family: var(--sol-font-body); font-weight: 800; font-size: 14.5px; color: var(--sol-blue); background: none; border: 0; max-width: calc(100% - 56px); }
.gy-xback span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gy-xback ha-icon { --mdc-icon-size: 22px; flex: none; }
.gy-xmusc { margin: 2px 0 0 !important; font-size: 14px !important; font-weight: 800; color: var(--sol-muted); }
.gy-xhead { display: flex; align-items: center; gap: 10px; margin-top: 10px; min-height: 30px; }
.gy-xheadline { flex: 1; min-width: 0; margin: 0 !important; font-family: var(--sol-font-display); font-size: 21px !important; font-weight: 600; line-height: 1.2; color: var(--sol-text) !important; }
.gy-xheadline b { font-weight: 600; }
.gy-xheadline b.sm { font-size: 17px; }
.gy-xheadline span { font-family: var(--sol-font-body); font-size: 15px; font-weight: 800; color: var(--sol-muted); white-space: nowrap; }
.card.gy-xchartcard { margin-top: 12px; padding: 12px 12px 8px; }
.gy-xchartcard .gy-picks { margin-top: 10px; }
.gy-xchartcard .gy-key { margin: 8px 2px 2px !important; }
.gy-xkeys { display: grid; }
.gy-xkeys > .gy-key { grid-area: 1 / 1; visibility: hidden; }
.gy-xkeys > .gy-key.on { visibility: visible; }

/* Lift page: records */
.gy-xreps { margin: 4px 14px 12px; display: grid; gap: 2px; }
.gy-xreps > div { display: grid; grid-template-columns: 52px repeat(auto-fit, minmax(0, 1fr)); grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); align-items: center; min-height: 26px; }
.gy-xreps span { text-align: center; font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; }
.gy-xreps .gy-xreps-h span, .gy-xreps [role="rowheader"] { font-family: var(--sol-font-body); font-size: 12px; font-weight: 800; color: var(--sol-muted); }
.gy-xreps [role="rowheader"], .gy-xreps .gy-xreps-h span:first-child { text-align: left; }
.gy-xreps .gy-xreps-h { border-bottom: 2px solid var(--sol-line); }
.gy-xsides { display: flex; gap: 8px; align-items: flex-start; margin: 10px 4px 0 !important; font-size: 14px !important; font-weight: 800; color: var(--sol-text); }
.gy-xsides ha-icon { flex: none; --mdc-icon-size: 20px; color: var(--sol-muted); }

/* Lift page: history */
.gy-xhrow { align-items: flex-start; padding-top: 10px; padding-bottom: 10px; }
.gy-xhrow .gy-cal { margin-top: 2px; }
.gy-xhrow .trail { align-self: center; }
.gy-xhdate { font-family: var(--sol-font-body); font-size: 12.5px; font-weight: 800; color: var(--sol-muted); margin-left: 4px; }
.gy-xhsets { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
.gy-xhsets .gy-sc.static { min-height: 26px; padding: 0 8px; font-size: 13px; box-shadow: none; }

/* Muscle page */
.gy-xmfigs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-top: 12px; }
.gy-xmfig { display: flex; flex-direction: column; align-items: flex-start; padding: 6px 7px; border-radius: 12px; background: var(--sol-soft); border: 2px solid var(--sol-outline); min-width: 0; }
.gy-xmfig b { font-family: var(--sol-font-display); font-size: 20px; font-weight: 600; line-height: 1.1; }
.gy-xmfig span { font-size: 11px; font-weight: 800; color: var(--sol-muted); line-height: 1.15; }



/* ---- Previous / next: the muscle and lift pages' last child, pinned to the bottom of the
   screen by the shared .actions rule (styles.js). Three fixed cells, so the buttons keep their
   boxes whatever the names and the count. ---- */
.sheet .actions.gy-xstepbar { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: 8px; }
/* On the phone the page's body fills the screen under the header, so on a short page (Abs) the bar
   still sits at the bottom, where it is on a long one: the buttons never move between steps. The
   body reaches past the screen by the bar's own bottom padding, as the shared sticky rule's
   negative bottom offset puts it on a long page. */
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet:is([data-kind="gym-x-muscle"], [data-kind="gym-x-lift"]) { display: flex; flex-direction: column; }
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet:is([data-kind="gym-x-muscle"], [data-kind="gym-x-lift"]) > .sheet-body { flex: 1 0 auto; display: flex; flex-direction: column; margin-bottom: calc(-20px - env(safe-area-inset-bottom, 0px)); }
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet:is([data-kind="gym-x-muscle"], [data-kind="gym-x-lift"]) > .sheet-body > .gy-xstepbar { margin-top: auto; }
/* The bar spans the gutters too, so a card's edge or shadow never shows beside it. */
:host(:not([layout="desktop"])) .scrim[data-page] .sheet-body > .gy-xstepbar { margin-left: calc(-1 * var(--pg-pl, 16px)); margin-right: calc(-1 * var(--pg-pr, 16px)); padding-left: var(--pg-pl, 16px); padding-right: var(--pg-pr, 16px); }
/* Large text: the arrows alone (each button still says Previous / Next with the name to VoiceOver). */
:host([bigtext]) .gy-xstepbar .gy-xstepb span { display: none; }
.gy-xstepbar .btn.gy-xstepb { display: inline-flex; align-items: center; justify-content: center; gap: 2px; width: 100%; min-width: 0; min-height: 48px; margin: 0; padding: 0 10px; white-space: nowrap; }
.gy-xstepbar .gy-xstepb span { overflow: hidden; text-overflow: ellipsis; }
.gy-xstepb ha-icon { flex: none; --mdc-icon-size: 22px; }
.gy-xstepb:disabled { opacity: 0.35; box-shadow: none; cursor: default; }
.gy-xstepn { min-width: 58px; text-align: center; font-family: var(--sol-font-body); font-weight: 800; font-size: 13px; color: var(--sol-muted); white-space: nowrap; }

/* ---- Lift page: header, to beat ---- */
.gy-xlhead { display: flex; align-items: center; gap: 12px; margin: 4px 0 0; }
.gy-xlhead .gy-xmusc { flex: 1; min-width: 0; margin: 0 !important; }
.card.gy-xbeat { margin-top: 12px; padding: 10px 14px 12px; }
.gy-xbeat-h { display: flex; align-items: center; gap: 6px; font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; }
.gy-xbeat-h ha-icon { --mdc-icon-size: 19px; color: var(--sol-good); }
.gy-xbeat-r { display: flex; flex-direction: column; gap: 5px; margin-top: 9px; }
.gy-xbeat-r + .gy-xbeat-r { padding-top: 9px; border-top: var(--sol-dash, 2px dashed var(--sol-line)); }
.gy-xbeat-r.best { flex-direction: row; align-items: baseline; justify-content: space-between; gap: 8px; }
.gy-xbeat-l { font-size: 12.5px; font-weight: 800; color: var(--sol-muted); }
.gy-xbeat-sets { display: flex; flex-wrap: wrap; gap: 6px; }
.gy-xbeat-b { display: inline-flex; align-items: baseline; gap: 8px; }
.gy-xbeat-b b { font-family: var(--sol-font-display); font-size: 19px; font-weight: 600; }
.gy-xbeat-b span { font-size: 13px; font-weight: 800; color: var(--sol-muted); }
.gy-sc.static.gy-xdropc { background: transparent; color: var(--sol-muted); border-style: dashed; gap: 2px; }

/* ---- Muscle page: header ---- */
.gy-xmhead { display: flex; align-items: center; gap: 14px; margin-top: 4px; }
.gy-xmhead-t { flex: 1; min-width: 0; }
.gy-xmhead h3 { margin: 0 0 2px !important; padding-right: 0 !important; }
.gy-xmhead .gy-xmusc { margin: 0 !important; }
.gy-xmfig b small { font-family: var(--sol-font-body); font-size: 12px; font-weight: 800; color: var(--sol-muted); }
.gy-xsubh { margin: 14px 6px 8px; font-size: 13px; font-weight: 800; color: var(--sol-muted); line-height: 1.3; }

/* ---- The screen (panel/gym-explorer.js _renderGymExplorer) ---- */

.gy-xbody { min-height: 780px; padding-bottom: 8px; }
/* Lifts: the controls above, the list in its own section (patched while typing); the floor that
   keeps a short segment from pulling the control up sits on the list. */
.gy-xbody[data-gx-seg="lifts"] { min-height: 0; padding-bottom: 0; }
.gy-xlist { min-height: 560px; padding-bottom: 8px; }
.gy-xbody > .gy-picks { margin-top: 12px; }
.gy-xbody .gy-eb { margin-top: 18px; }
.gy-xbody .gy-xlistcard { margin-top: 0; }

/* This week */
.gy-xweek { margin-bottom: 12px; }
.gy-xweek-h { display: flex; align-items: baseline; gap: 8px; margin: 0 4px 6px; }
.gy-xweek-h b { font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; }
.gy-xweek-h span { font-size: 12.5px; font-weight: 800; color: var(--sol-muted); }
.gy-xbal { padding: 12px 16px; margin-bottom: 12px; }
.gy-xbal p { margin: 0 0 4px; font-size: 13.5px; font-weight: 700; line-height: 1.4; }
.gy-xbal p b { font-weight: 800; }
.gy-xbal .gy-key { margin: 6px 0 0; }
.gy-xweek-sub { margin: 6px 4px 0; font-size: 12.5px; font-weight: 800; line-height: 1.35; color: var(--sol-muted); }
.gy-xweek-sub + .gy-xweek-sub { margin-top: 2px; }
.gy-xfigs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.gy-xfig { display: flex; align-items: baseline; gap: 6px; min-width: 0; padding: 6px 10px; border-radius: 14px; box-shadow: var(--sol-shadow-sm); color: var(--sol-ink); }
.gy-xfig b { font-family: var(--sol-font-display); font-size: 22px; font-weight: 600; line-height: 1.15; }
.gy-xfig span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; font-weight: 800; color: var(--sol-ink-2); }

/* The line under the controls, with How to read this */
.gy-xlead { display: flex; align-items: center; gap: 10px; margin: 10px 2px 0 6px; }
.gy-xlead p { flex: 1; min-width: 0; margin: 0; font-size: 13.5px; font-weight: 700; line-height: 1.35; color: var(--sol-muted); }
.gy-xtools { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 6px; margin-top: 10px; }
.gy-xstall { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 10px 2px 0; min-height: 40px; }
.gy-xstall-t { min-width: 0; font-size: 13.5px; font-weight: 700; color: var(--sol-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gy-xstall-t b { color: var(--sol-text); font-weight: 800; }
.gy-xstall .chip { flex: none; }
.gy-xstall .chip[disabled] { opacity: 0.45; }
.gy-xrate { margin: 2px 0 0 !important; font-size: 13.5px !important; font-weight: 700; color: var(--sol-muted); line-height: 1.35; }
.gy-xcount { margin: 10px 6px 0; font-size: 13.5px; font-weight: 700; line-height: 1.35; color: var(--sol-muted); }
.gy-xgdef { margin: -4px 6px 8px; font-size: 12.5px; font-weight: 700; line-height: 1.3; color: var(--sol-muted); }

/* Muscles: the body beside its key */
.card.gy-xbodycard { display: flex; align-items: center; gap: 8px; margin-top: 12px; padding: 10px 12px 8px 6px; }
.gy-xbodyfig { flex: none; display: flex; }
.gy-xbodyfig .bm-md { gap: 2px; }
.gy-xbodyfig .bm-md .bm-svg { width: 178px; height: 181px; }
.gy-xside { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.gy-xwhen { margin: 0; display: flex; flex-direction: column; gap: 1px; }
.gy-xwhen b { font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; line-height: 1.15; }
.gy-xwhen span { font-size: 12px; font-weight: 800; color: var(--sol-muted); line-height: 1.25; }
.gy-xlegh { margin-top: 4px; font-size: 11.5px; font-weight: 800; color: var(--sol-text); }
.gy-xleg { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
.gy-xleg li { display: flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 800; color: var(--sol-muted); line-height: 1.2; }
.gy-xleg i { flex: none; width: 20px; height: 12px; border-radius: 3px; border: 1.5px solid var(--gy-line); box-sizing: border-box; background: var(--gy-off); }
.gy-xleg i.h1 { background: var(--gy-h1); border-color: var(--gy-h1s); }
.gy-xleg i.h2 { background: var(--gy-h2); border-color: var(--gy-h2s); }
.gy-xleg i.h3 { background: var(--gy-h3); border-color: var(--gy-h3s); }
.gy-xleg i.h4 { background: var(--gy-h4); border-color: var(--gy-h4s); }
.gy-xleg i.h5 { background: var(--gy-h5); border-color: var(--gy-h5s); }
:host([dark]) .gy-xleg i.h4 { box-shadow: 0 0 4px var(--gy-h4s); }
:host([dark]) .gy-xleg i.h5 { box-shadow: 0 0 6px var(--gy-h5s); }

/* Lifts: search, area chips, sort */
.gy-search.gy-xsearch { margin-top: 12px; padding-right: 3px; }
.gy-xsearch input::-webkit-search-cancel-button { -webkit-appearance: none; appearance: none; }
.gy-xclear { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; border: 0; border-radius: 50%; background: none; color: var(--sol-muted); visibility: hidden; }
.gy-xclear.on { visibility: visible; }
.gy-xclear ha-icon { --mdc-icon-size: 20px; }
.gy-xareas { display: flex; gap: 8px; overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: none; margin: 10px -16px 0; padding: 2px 16px 6px; }
.gy-xareas::-webkit-scrollbar { display: none; }
.gy-xareas .chip { flex: none; }
.gy-xsort { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 10px 0 12px; border-radius: var(--sol-radius-pill); border: var(--sol-border); background: var(--sol-surface); box-shadow: var(--sol-shadow-sm); color: var(--sol-text); font-family: var(--sol-font-body); font-weight: 700; font-size: 14px; white-space: nowrap; min-width: 0; }
.gy-xsort b { font-weight: 800; }
.gy-xsort ha-icon { --mdc-icon-size: 19px; color: var(--sol-muted); flex: none; }
.gy-xsort span { overflow: hidden; text-overflow: ellipsis; }
.gy-xsort .gy-xdd { --mdc-icon-size: 20px; }
.card.gy-xempty { margin-top: 12px; padding: 14px 16px 6px; }
.gy-xempty p { margin: 0; font-size: 14.5px; font-weight: 800; }
.gy-xemptyb { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-left: -4px; }
.gy-xsortrow .gy-xcheck { flex: none; --mdc-icon-size: 24px; color: var(--sol-muted); }
.gy-xsortrow.on .gy-xcheck { color: var(--sol-good); }
.gy-xsortrow.on .title { color: var(--sol-text); }

/* Records */
.chip.gy-xtoggle { display: inline-flex; align-items: center; gap: 5px; padding-left: 10px; padding-right: 10px; }
.chip.gy-xtoggle ha-icon { --mdc-icon-size: 17px; color: var(--sol-muted); }
.chip.gy-xtoggle.on ha-icon { color: var(--sol-ink); }
.chip.gy-xtoggle small { margin-left: 2px; padding: 0 6px; border-radius: 9px; background: var(--sol-soft); border: 1.5px solid var(--sol-line); font-size: 11.5px; font-weight: 800; line-height: 16px; color: var(--sol-muted); }
.chip.gy-xtoggle.on small { background: var(--sol-surface); }
.btn.gy-xmore { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; margin-top: 16px; padding: 6px 16px; line-height: 1.15; }
.btn.gy-xmore small { font-family: var(--sol-font-body); font-size: 12.5px; font-weight: 800; color: var(--sol-muted); }

/* How to read this */
.gy-xhelpb { display: flex; flex-direction: column; gap: 12px; margin: 4px 4px 0; }
.gy-xhp b { display: block; font-family: var(--sol-font-display); font-size: 16.5px; font-weight: 600; }
.gy-xhp p { margin: 2px 0 0; font-size: 14.5px; font-weight: 700; line-height: 1.4; color: var(--sol-text); }

/* ---- States and extras ---- */
/* One centred column on desktop (no two-column layout). */
.gy-x { display: block; }
:host([layout="desktop"]) .gy-x { max-width: 560px; margin-left: auto; margin-right: auto; }
/* Lift rows: the name clamps to two lines; the number and the second line each keep one line of
   their own, so the meta never wraps at 360 px. */
.gy-xliftrow .title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
.gy-xliftrow .sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gy-xliftrow .sub + .sub { margin-top: 0; }
.gy-xbestrow .sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* The loading and error states: one quiet card in the place the strip takes. */
.card.gy-xstate { display: flex; gap: 12px; align-items: flex-start; margin-top: 4px; padding: 14px 16px; min-height: 64px; box-sizing: border-box; }
.gy-xstate-i { flex: none; display: inline-flex; width: 36px; height: 36px; align-items: center; justify-content: center; border-radius: 50%; background: var(--sol-soft); color: var(--sol-text); border: 2px solid var(--sol-outline); }
.gy-xstate-i ha-icon { --mdc-icon-size: 20px; }
.card.gy-xstate b { display: block; font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; line-height: 36px; }
.card.gy-xstate p { margin: 0 0 8px; font-size: 14px; font-weight: 700; color: var(--sol-muted); line-height: 1.35; }
.card.gy-xstate[role="alert"] b { line-height: 1.3; margin-top: 6px; }
/* No set log on this backend; a title that may wrap, and no button under the text. */
.card.gy-xold b { line-height: 1.3; margin-top: 6px; }
.card.gy-xold p { margin: 4px 0 0; }
/* The lift page: the header figure's all-time fact, and the drop line under last time's sets. */
.gy-xsince { margin: 2px 0 0 !important; font-size: 13.5px !important; font-weight: 800; color: var(--sol-muted); }
.gy-xdrop { font-size: 13px; font-weight: 800; color: var(--sol-muted); line-height: 1.3; }
.gy-xlhead-t { flex: 1; min-width: 0; }
.gy-xlhead-t .gy-xmusc { margin: 2px 0 0 !important; }
.gy-xtrophy { flex: none; display: inline-flex; vertical-align: -2px; margin-left: 4px; }
.gy-xtrophy ha-icon { --mdc-icon-size: 15px; color: var(--sol-warn); }
/* Pressed: the help pill, the sort button and the step buttons darken like a soft chip. */
.gy-xhelp:active, .gy-xsort:active, .gy-xstepb:not(:disabled):active { background: var(--sol-soft); }
/* Desktop: the muscle and lift pages are the centred dialog, always the same height, so a shorter
   page never moves previous / next. (On the phone a page is the whole screen.) */
:host([layout="desktop"]) .sheet:is([data-kind="gym-x-muscle"], [data-kind="gym-x-lift"]) { height: 88vh; }
/* Large text (--u 1.25 and up, :host([bigtext])): the same parts, laid out so nothing is cut. The
   strip's figures put the word under the number, the line under the controls lets How to read
   this go under it, the body's key goes under the figure, and row lines may wrap. */
:host([bigtext]) .gy-xfig { flex-direction: column; align-items: flex-start; gap: 0; }
:host([bigtext]) .gy-xlead { flex-wrap: wrap; }
:host([bigtext]) .gy-xlead p { flex: 1 1 100%; }
:host([bigtext]) .card.gy-xbodycard { flex-wrap: wrap; justify-content: center; }
:host([bigtext]) .gy-xside { flex: 1 1 100%; }
:host([bigtext]) .gy-xliftrow .sub, :host([bigtext]) .gy-xbestrow .sub { white-space: normal; }
:host([bigtext]) .gy-segb { white-space: normal; line-height: 1.1; }
:host([bigtext]) .gy-xhead { flex-wrap: wrap; }
`;
