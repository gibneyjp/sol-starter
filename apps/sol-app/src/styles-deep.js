// CSS for Deep work (panel/deep-work.js): Today's card, the reflection, start, day and
// session sheets, Plan's small sticker and the grade sheet's note. Loaded after the other style
// modules; colours are the tokens and utility classes from styles.js (.sticker, .well, .candy,
// .c-<colour>), font sizes in px are scaled by --u like the rest. Class names start "dw".

export const STYLES_DEEP = `
/* Today's card: a white card with a grape sticker icon; a grape sticker while a session runs. */
.dwc { margin-top: 12px; padding: 10px 14px 14px; overflow: visible; }
.dwc-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
.dwc-ic { flex: none; width: 36px; height: 36px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-grape); color: var(--sol-ink); border: var(--sol-border); --mdc-icon-size: 20px; }
.dwc.running .dwc-ic { background: var(--sol-well); color: var(--sol-well-text); border-color: var(--sol-ink); }
.dwc-kv { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
h2.dwc-k { margin: 0; font-size: 19px; font-weight: 700; line-height: 1.15; display: block; }
.dwc-w { font-size: 12.5px; font-weight: 800; color: var(--sol-muted); line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dwc-more { flex: none; display: inline-flex; align-items: center; gap: 4px; min-height: 44px; margin-right: -8px; padding: 0 4px 0 8px; font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; color: var(--sol-text); }
.dwc-more ha-icon { --mdc-icon-size: 18px; }
.dwc-nums { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; margin-top: 8px; }
.dwc-v { font-family: var(--sol-font-display); font-size: 32px; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; }
.dwc-of { font-size: 15px; font-weight: 800; color: var(--sol-muted); }
/* Under the number while part of it counts half (a running or unreflected session). */
.dwc-half { flex: 1 0 100%; margin-top: 2px; font-size: 12.5px; font-weight: 800; line-height: 1.25; color: var(--sol-muted); }
.dwc-score { margin-left: auto; align-self: center; display: inline-flex; align-items: center; min-height: 26px; padding: 0 10px; border-radius: 13px; box-shadow: var(--sol-shadow-sm); font-size: 13px; font-weight: 800; white-space: nowrap; }
.dwc:not(.sticker) .dwc-score { border-color: var(--sol-outline); }
.dwc-score.quiet { box-shadow: none; border-style: dashed; }
/* The bar runs to the stretch (an A); the ink tick is the target. */
.dwbar { position: relative; margin-top: 10px; }
.dwbar .progress { display: block; height: 18px; border-radius: 9px; }
.dwmark { position: absolute; top: -5px; bottom: -5px; width: 4px; margin-left: -2px; border-radius: 2px; background: var(--sol-outline); pointer-events: none; }
.sticker .dwmark { background: var(--sol-ink); }
.dwlegend { display: flex; justify-content: space-between; gap: 8px; margin-top: 6px; font-size: 12.5px; font-weight: 800; color: var(--sol-muted); }
.dwlegend > span { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
.dwlegend .hit { color: var(--sol-good); }
.sticker .dwlegend .hit { color: var(--sol-ink); }
.dwkey.t { width: 4px; height: 12px; border-radius: 2px; background: var(--sol-outline); }
.dwkey.s { width: 12px; height: 12px; border-radius: 50%; background: var(--sol-grape); border: 2px solid var(--sol-outline); }
.sticker .dwkey { background: var(--sol-ink); }
.sticker .dwkey.s { background: var(--sol-sun); border-color: var(--sol-ink); }
/* What the day still needs: a reflection, or yesterday's end time. */
.dwc-note { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 52px; margin-top: 12px; padding: 6px 10px 6px 12px; text-align: left; border-radius: var(--sol-radius-sm); background: var(--sol-sun); color: var(--sol-ink); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); --sol-focus: var(--sol-ink); }
.dwc-note.bad { background: var(--sol-tomato); }
.dwc-note > ha-icon { flex: none; --mdc-icon-size: 22px; }
.dwc-note .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.dwc-note b { font-size: 15px; font-weight: 800; line-height: 1.2; }
.dwc-note .main > span { font-size: 12.5px; font-weight: 700; line-height: 1.25; color: var(--sol-ink-2); }
.dwc-note .chev { --mdc-icon-size: 20px; }
/* Running: the clock in a well, ticking each second (panel/deep-work.js _dwTickOn). */
.dwc-run { display: flex; align-items: center; gap: 10px; min-height: 48px; margin-top: 12px; padding: 6px 12px; }
.dwc-dot { flex: none; width: 12px; height: 12px; border-radius: 50%; background: var(--sol-tomato); border: 2px solid var(--sol-ink); animation: dw-pulse 1.6s ease-in-out infinite; }
@keyframes dw-pulse { 50% { opacity: 0.35; } }
.dwc-clock { flex: none; font-family: var(--sol-font-display); font-size: 26px; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; }
/* "since 1:00 PM" first (it tells a forgotten timer), the intention under it. */
.dwc-int { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 1px; font-size: 14px; font-weight: 800; line-height: 1.25; overflow-wrap: break-word; }
.dwc-what { font-size: 13px; font-weight: 700; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.dwc-acts { display: flex; gap: 10px; margin-top: 12px; }
.dwc-acts .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.dwc-acts .btn ha-icon { --mdc-icon-size: 22px; vertical-align: 0; }
.btn.dwc-stop { background: var(--sol-tomato); color: var(--sol-ink); border-color: var(--sol-ink); }
.dwc-acts .btn[disabled] { opacity: 0.6; }
/* "Still working?" under a long running session: a question and two answers. */
.dwc-still { margin-top: 12px; padding-top: 10px; border-top: var(--sol-dash); }
.dwc-stillq { margin: 0; font-size: 15px; font-weight: 800; line-height: 1.3; }
.dwc-stilla { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; }
.dwc-stilla .btn { flex: 1 1 0; width: auto; min-height: 44px; font-size: 15px; }
/* On the grape sticker the answers sit in wells (as the clock does), readable by day and night. */
.sticker .dwc-stilla .btn { background: var(--sol-well); color: var(--sol-well-text); border-color: var(--sol-ink); }
.dwc-off { display: flex; align-items: center; gap: 10px; margin-top: 12px; padding: 4px 8px 4px 14px; border-style: dashed; box-shadow: none; font-weight: 700; color: var(--sol-muted); }
.dwc-off > span { flex: 1; }
/* The evening line (idle, nothing owed): the day's minutes open Sessions, then Start. */
.dwc-line { padding: 4px 8px 4px 12px; }
.dwc-lt { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 10px; min-height: 44px; text-align: left; color: var(--sol-muted); font-weight: 700; line-height: 1.25; }
.dwc-lt > ha-icon { flex: none; --mdc-icon-size: 20px; }
.dwc-lt > .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.dwc-lt b { color: var(--sol-text); font-size: 15px; font-weight: 800; line-height: 1.2; }
.dwc-lv { font-size: 13px; font-weight: 800; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dwc-line .btn.dwc-start { flex: none; display: inline-flex; align-items: center; gap: 4px; padding: 0 14px; }
.dwc-line .btn.dwc-start ha-icon { --mdc-icon-size: 18px; vertical-align: 0; }
.dwc-line .btn[disabled] { opacity: 0.6; }
:host([bigtext]) .dwc-nums .dwc-score { margin-left: 0; }
:host([bigtext]) .dwc-w { white-space: normal; }

/* Plan's dashboard: a third small sticker wraps under Wake and Sol chat. */
.dminis { flex-wrap: wrap; }
.dminis > .dmini { flex: 1 1 calc(50% - 5px); }

/* The start sheet and the session form. */
.field.dwfield input[type="text"] { flex: 1 1 auto; min-width: 0; border: 2px solid var(--sol-outline); background: var(--sol-soft); border-radius: var(--sol-radius-sm); padding: 6px 10px; font-weight: 700; min-height: 44px; }
.field.dwfield > span { flex: none; font-weight: 800; }
.field.dwfield.stack { flex-direction: column; align-items: stretch; gap: 6px; }
.field.dwfield small { font-weight: 700; color: var(--sol-muted); }
.sheet .dwhint { margin: 10px 4px 0; font-size: 13px; }
.sheet .actions .btn ha-icon { margin-right: 6px; }
.sheet form[data-form^="dw-"] .card + .card { margin-top: 12px; }
/* Recent intentions under the field: a tap fills it. Long ones are clipped in the chip. */
.dwrecent { display: flex; flex-wrap: wrap; gap: 8px; margin: 0; padding: 0 16px 14px; }
.chip.dwchip { max-width: 100%; min-height: 44px; padding: 6px 12px; font-size: 14px; }
.chip.dwchip > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* Quick end times above the clock: the label, then the time it sets. */
.dwrecent.dwends { padding: 12px 16px 2px; }
.dwends .chip.dwchip { gap: 6px; }
.dwends .chip small { font-size: 13px; font-weight: 700; color: var(--sol-muted); font-variant-numeric: tabular-nums; }
.dwends .chip.on { background: var(--sol-grape); color: var(--sol-ink); box-shadow: none; transform: translate(1px, 2px); }
.dwends .chip.on small { color: var(--sol-ink); }

/* The reflection sheet: two 1-to-5 scales, Yes / Partly / No, and an optional note. */
.sheet p.dwmeta { margin-bottom: 8px; }
/* A long session's range ends in "Change" (its end time); the link keeps a 44 px tap area. */
.sheet p.dwmeta.dwch { display: flex; align-items: center; flex-wrap: wrap; gap: 0 4px; }
.sheet .dwmeta .dwchange { margin: -10px 0; }
.sheet .dwhalf { display: flex; align-items: center; gap: 8px; margin: 0 0 6px; padding: 8px 12px; border-radius: var(--sol-radius-sm); background: var(--sol-accent-soft); color: var(--sol-text); border: 2px solid var(--sol-outline); font-size: 14px; }
.dwhalf ha-icon { flex: none; --mdc-icon-size: 20px; color: var(--sol-accent-ink); }
.dwscale { margin: 14px 4px 0; }
.dwq { font-family: var(--sol-font-display); font-size: 17px; font-weight: 600; margin-bottom: 8px; }
.dwpicks { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; }
.dwmets { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.dwpick, .dwmet { min-height: 48px; border-radius: 14px; background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); font-family: var(--sol-font-display); font-size: 20px; font-weight: 600; transition: transform var(--sol-dur-fast, 120ms) var(--sol-ease-out); }
.dwmet { font-size: 17px; }
.dwpick.on { background: var(--sol-grape); color: var(--sol-ink); box-shadow: none; transform: translate(1px, 2px); }
.dwmet.on { background: var(--sol-mint); color: var(--sol-ink); box-shadow: none; transform: translate(1px, 2px); }
.dwanchor { display: block; min-height: 22px; margin-top: 8px; font-size: 13px; font-weight: 700; color: var(--sol-muted); }
.dwanchor.on { font-size: 15px; font-weight: 800; color: var(--sol-text); }
.dwanchor b { display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px; margin-right: 4px; border-radius: 11px; background: var(--sol-grape); color: var(--sol-ink); border: 2px solid var(--sol-outline); font-family: var(--sol-font-display); font-size: 13px; font-weight: 600; }
.dwintent { display: flex; flex-direction: column; gap: 2px; margin: 0 0 10px; padding: 8px 12px; border-color: var(--sol-outline); font-size: 15px; font-weight: 800; }
.dwintent .eyebrow { color: var(--sol-muted); font-size: 11px; }
.dwreflect > .card { margin-top: 16px; }

/* The day sheet: the day's sum, then each session. */
.dwnav { padding: 0 0 8px; }
.dwnav .iconbtn[disabled] { opacity: 0.35; }
.dwsum { padding: 12px 14px; }
.dwsum .dwc-nums { margin-top: 0; }
.dwsum .dwc-v { font-size: 26px; }
.dwsum > .sub { margin-top: 8px; font-size: 13px; font-weight: 700; color: var(--sol-muted); }
.dwlist { margin-top: 12px; }
.dwrow .title { font-size: 15.5px; }
.dwlen { font-weight: 700; color: var(--sol-muted); }
.dwrow .sub { white-space: normal; }
.dwrow .rowbtns { margin-left: auto; }
.dwrow.running { background: var(--sol-soft); }
.dwtag { display: inline-flex; align-items: center; min-height: 20px; padding: 0 8px; border-radius: 10px; background: var(--sol-soft); color: var(--sol-text); border: 2px solid var(--sol-outline); font-size: 12px; font-weight: 800; line-height: 1.2; }
.dwtag.warn { background: var(--sol-sun); color: var(--sol-ink); }
.dwtag.bad { background: var(--sol-tomato); color: var(--sol-ink); }
.dwtag.run { background: var(--sol-sky); color: var(--sol-ink); }
.dwsrc { margin-left: 4px; }
.dwrefl { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; margin: -10px 0; padding: 0; text-align: left; font-size: 13px; font-weight: 800; color: var(--sol-text); }
.dwrefl ha-icon { flex: none; --mdc-icon-size: 16px; color: var(--sol-muted); }
.dwdone { font-style: italic; }
/* Today's card while idle: the running row's box, quiet, and the half line's room kept. */
.dwc-half.off { visibility: hidden; }
.dwc-run.dwc-idle { color: var(--sol-muted); }
/* The well keeps the intention's line while idle or running without one, so Start and Stop share
   one box. */
.dwc-what.dwc-keep { visibility: hidden; }
.dwc-idle .dwc-dot { background: var(--sol-soft); animation: none; }
.dwc-idle .dwc-clock { color: var(--sol-muted); }

/* The deep work page: Log a past session and Edit reflection as plain full
   width buttons under the content (no sticky bar over the fields), what Save still needs as the
   reflection's last line, and Delete session at the very end, apart, in the danger style. */
.dwlogrow { display: flex; flex-direction: column; gap: 8px; margin: 14px 0 0; }
.dwlogrow .btn { width: 100%; }
.dwlogrow .btn ha-icon { margin-right: 6px; }
.dwneed { min-height: 36px; margin: 12px 4px 0; font-size: 14px; font-weight: 700; color: var(--sol-muted); white-space: normal; }
.dwdanger { margin: 32px 0 0; padding-top: 16px; border-top: var(--sol-dash); }
.dwdanger .btn { width: 100%; }

/* Checklists. The list editor (start sheet, a session's form): a row per item (its text,
   up, down, remove; 44 px targets), then the field that adds items. */
.dwlist-ed { padding: 12px 16px 14px; }
.dwlist-ed .dwlabel { margin-bottom: 8px; }
.dwlist-ed .dwlabel small { font-size: 13px; font-weight: 700; color: var(--sol-muted); }
.dwitems { list-style: none; margin: 0 0 8px; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.dwitem { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
.dwitem input[type="text"], .dwadd input[type="text"] { flex: 1 1 140px; min-width: 0; min-height: 44px; padding: 6px 10px; border: 2px solid var(--sol-outline); background: var(--sol-soft); color: var(--sol-text); border-radius: var(--sol-radius-sm); font: inherit; font-weight: 700; }
.dwitem.done input[type="text"] { text-decoration: line-through; color: var(--sol-muted); }
.dwibs { flex: none; display: inline-flex; gap: 4px; margin-left: auto; }
.iconbtn.dwib { width: 44px; height: 44px; min-width: 44px; --mdc-icon-size: 20px; }
.iconbtn.dwib[disabled] { opacity: 0.35; }
.dwadd { display: flex; align-items: center; gap: 8px; }
.btn.small.dwaddb { flex: none; display: inline-flex; align-items: center; gap: 4px; min-height: 44px; padding: 0 12px; }
.dwaddb ha-icon { --mdc-icon-size: 18px; vertical-align: 0; }
.dwadd input[disabled], .dwaddb[disabled] { opacity: 0.5; }
.sheet .dwitemhint { margin: 6px 2px 0; font-size: 13px; font-weight: 700; color: var(--sol-muted); }
.dwedlist .dwlist-ed { padding: 12px 0 4px; }
/* "Left from last time" above the recent intentions. */
.dwsugl { flex: 1 0 100%; font-size: 13px; font-weight: 800; color: var(--sol-muted); }
.dwleft .chip.dwchip { gap: 4px; }
.dwleft .chip.dwchip ha-icon { flex: none; --mdc-icon-size: 16px; }
/* A real checkbox per item (the running card, the reflection): the whole row is its label. */
.dwchecks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.dwck { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 2px 4px; border-radius: var(--sol-radius-sm); font-size: 15px; font-weight: 700; line-height: 1.25; overflow-wrap: anywhere; cursor: pointer; }
.dwck input[type="checkbox"] { flex: none; width: 24px; height: 24px; margin: 0; accent-color: var(--sol-grape); }
.dwck.done > span { text-decoration: line-through; color: var(--sol-muted); }
.dwck input[disabled] + span { color: var(--sol-muted); }
.dwchk .dwchk-n { margin: -4px 0 6px; font-size: 13px; font-weight: 700; color: var(--sol-muted); white-space: normal; }
/* The running card's list, under Stop. */
.dwc-list { margin-top: 10px; }
.sticker .dwc-list .dwck.done > span { color: var(--sol-ink-2); }
.btn.small.dwc-additem { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; margin-top: 6px; padding: 0 14px; }
.dwc-additem ha-icon { --mdc-icon-size: 18px; vertical-align: 0; }
.sticker .btn.dwc-additem { background: var(--sol-well); color: var(--sol-well-text); border-color: var(--sol-ink); }
/* The day sheet: each item ticked or not. */
.dwrowitems { list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; font-size: 14px; font-weight: 700; line-height: 1.3; }
.dwrowitems li { display: flex; align-items: flex-start; gap: 6px; }
.dwrowitems ha-icon { flex: none; --mdc-icon-size: 18px; color: var(--sol-muted); }
.dwrowitems li.done ha-icon { color: var(--sol-good); }
.dwrowitems li.done > span { color: var(--sol-muted); }
.dwrow .sub.dwfail { margin-top: 4px; font-weight: 800; color: var(--sol-text); }
.dwfail .link-inline { min-height: 44px; margin: -12px 0; }
.dwsr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

/* The grade sheet (panel/insights.js): why a high score was held under an A, and the link from
   the deep work category to that day's sessions. */
.gnote { display: flex; align-items: flex-start; gap: 10px; margin: 10px 0 0; padding: 10px 12px; border-radius: var(--sol-radius-sm); background: var(--sol-accent-soft); color: var(--sol-text); border: 2px solid var(--sol-outline); font-size: 14px; font-weight: 700; line-height: 1.3; }
.gnote ha-icon { flex: none; --mdc-icon-size: 20px; color: var(--sol-accent-ink); }
.gdeep .row.gopen { border-top: var(--sol-dash); }
.gdeep .row.gopen > ha-icon:first-child { color: var(--sol-text); }

@media (prefers-reduced-motion: reduce) {
  .dwc-dot { animation: none; }
  .dwpick, .dwmet { transition: none; }
  .dwpick.on, .dwmet.on { transform: none; }
}
`;
