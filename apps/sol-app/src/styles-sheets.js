// CSS for the sheets that belong to no single tab: the routine player, the
// calendar sheets opened from Today (the week, one event, the new-event form), and small shared
// sheet touches. Loaded last, so rules here win. Use the --sol-* variables and utility classes
// from styles.js (.c-<colour> sets --stk); font sizes in px are scaled like the rest.

export const STYLES_SHEETS = `
/* Every sheet: the title in the display font, a little larger. */
.sheet h3 { font-size: 24px; font-weight: 600; line-height: 1.2; margin: 6px 4px 10px; }
.sheet .eyebrow { color: var(--sol-muted); }

/* The routine player: a focused flow that takes the whole sheet. The routine's name, a thick
   candy-stripe bar with "2/5", the step on a big sun sticker (mascot in its corner), then large
   sticker buttons: Done in sun, the short version in sky, Later plain, read-aloud mint when on. */
.sheet:has(.playerflow) { min-height: min(calc(100dvh - env(safe-area-inset-top, 0px) - 24px), 780px); display: flex; flex-direction: column; }
.sheet:has(.playerflow) .sheet-body { flex: 1; display: flex; flex-direction: column; }
.playerflow { flex: 1; display: flex; flex-direction: column; }
.player-bar { display: flex; align-items: center; gap: 10px; margin: 0 4px; }
.player-bar .progress { flex: 1; height: 24px; border-radius: 12px; }
.player-bar > span { flex: none; font-family: var(--sol-font-display); font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
.player {
  position: relative; flex: 1 0 auto; min-height: 230px; display: grid; justify-items: center; align-content: center; gap: 12px; margin: 26px 2px 18px; padding: 26px 18px 28px;
  border-radius: var(--sol-radius-lg); text-align: center;
}
.player > .mascot { position: absolute; top: -18px; right: 16px; transform: rotate(10deg); }
/* The card follows a sideways drag (panel/player.js _watchPlayerSwipe): translateX plus a lean,
   springing home when let go short. A DONE stamp (mint, left) or LATER stamp (sky, right) fades
   in with --p (0 to 1 at the 96 px threshold). A thrown card is a .ghost copy laid over it in the
   sheet; the next step comes in with el.animate (player.js _playerAfterPatch). */
.player { touch-action: pan-y; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; transition: transform 360ms var(--sol-ease-spring); }
.player.dragging { transition: none; will-change: transform; }
.player.ghost { position: absolute; z-index: 3; margin: 0; box-sizing: border-box; min-height: 0; pointer-events: none; transition: none; }
.pstamp { position: absolute; top: 16px; padding: 3px 12px; border-radius: var(--sol-radius-sm); border: var(--sol-border); color: var(--sol-ink); font-family: var(--sol-font-display); font-size: 18px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; opacity: 0; pointer-events: none; }
.pstamp.pdone { left: 16px; background: var(--sol-mint); transform: rotate(-10deg); }
.pstamp.plater { right: 16px; top: 34px; background: var(--sol-sky); transform: rotate(10deg); }
.player[data-dir="right"] .pstamp.pdone, .player[data-dir="left"] .pstamp.plater { opacity: var(--p, 0); }
.player.armed .pstamp { animation: sw-pop 220ms var(--sol-ease-pop); }
/* "Stretch done · Undo" for 8 s after a Done, in a slot that always takes the card's top margin. */
.player-undo { display: flex; align-items: center; justify-content: center; gap: 2px; min-height: 26px; margin: 0 4px; font-size: 15px; font-weight: 800; color: var(--sol-muted); }
.player-undo .link-inline { min-height: 44px; margin: -9px 0; text-decoration: underline; }
.player-undo + .player { margin-top: 0; }
.player .eyebrow { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px 10px; color: var(--sol-ink-2); letter-spacing: 1px; }
.player .eyebrow .well { padding: 4px 12px; border-radius: var(--sol-radius-pill); font-size: 13px; letter-spacing: 1px; }
.player-step { font-family: var(--sol-font-display); font-size:min(calc(44px*var(--u,1)),13vw); font-weight: 700; line-height: 1.08; margin: 2px 0; overflow-wrap: break-word; }
.player p, .sheet .player p { margin: 0; color: var(--sol-ink-2); font-size: 16px; font-weight: 800; }
.playerflow > .actions { gap: 10px; }
.player-btn { min-height: 76px; font-size: 26px; font-weight: 700; box-shadow: var(--sol-shadow-hard); }
.player-pair { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 10px; }
.player-pair .btn { min-height: 58px; font-size: 16px; line-height: 1.15; padding: 4px 10px; }
.btn.player-short { background: var(--sol-sky); color: var(--sol-ink); }
/* Read aloud is a 44 pt icon button beside the routine's name; mint while on. */
.player-head { display: flex; align-items: center; gap: 8px; padding-right: 50px; } /* clear of the sheet's close button */
.sheet .player-head h3 { flex: 1; min-width: 0; padding-right: 0; }
.iconbtn.player-speak { background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); }
.iconbtn.player-speak[aria-pressed="true"] { background: var(--sol-mint); color: var(--sol-ink); }
/* The pair row keeps its height on the last step, so Done never moves. */
.player-pair { min-height: 58px; }
/* "Then:" and the steps after this one as chips, one row that scrolls sideways (a fixed
   height, so Done never moves); a chip marks that step done. */
.sheet .player-next { display: flex; align-items: center; gap: 8px; min-height: 50px; margin: 0 -16px; padding: 2px 16px 4px; overflow-x: auto; scrollbar-width: none; font-size: 15px; font-weight: 700; color: var(--sol-muted); }
.player-next::-webkit-scrollbar { display: none; }
.player-next b { flex: none; font-family: var(--sol-font-display); font-weight: 600; color: var(--sol-text); }
/* While more chips lie past the right edge (player.js _playerChipsFade sets .more), that
   edge fades, so the row reads as one that scrolls. */
.sheet .player-next.more { -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 44px), transparent); mask-image: linear-gradient(to right, #000 calc(100% - 44px), transparent); }
/* The task sheet's "Add to focus": a quiet link under the buttons, 44 pt tall. */
.sheet .taskfocus { margin: 0; text-align: center; }
.taskfocus .link-inline { min-height: 44px; padding: 0 12px; font-size: 15px; font-weight: 800; color: var(--sol-muted); text-decoration: underline; }
.chip.player-chip { white-space: nowrap; font-size: 14px; padding: 6px 12px; color: var(--sol-text); }
/* Finished: the mascot, a big mint tick and the routine's name. */
.player-done { flex: 1; display: grid; justify-items: center; align-content: center; gap: 8px; padding: 24px 8px 12px; text-align: center; }
.player-tick { width: 76px; height: 76px; margin-top: -8px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-mint); color: var(--sol-ink); border: var(--sol-border); box-shadow: var(--sol-shadow-hard); transform: rotate(-6deg); --mdc-icon-size: 44px; }
.player-done .big { font-family: var(--sol-font-display); font-size: 30px; font-weight: 700; line-height: 1.15; }
.sheet .player-done p { margin: 0; }
/* Accessibility text sizes (:host([bigtext]) is set from a scale of 1.25, panel/index.js
   _setTextScale): a tighter card and shorter buttons, so the whole step, Done and the button pair
   fit; the player is a full sheet, so its actions don't need to stick to the bottom. */
.playerflow > .actions:last-child { position: static; margin-bottom: 0; padding-bottom: 0; }
:host([bigtext]) .player { min-height: 0; margin: 20px 2px 14px; padding: 20px 16px 22px; }
:host([bigtext]) .player-undo + .player { margin-top: 0; }
:host([bigtext]) .player-btn { min-height: 64px; }
@media (prefers-reduced-motion: reduce) {
  .player { transition: none; }
  .player.armed .pstamp { animation: none; }
}

/* ---- The player as a page: the read-aloud button at the bar's end; the "Then:"
   row runs to the screen's edges with the page's gutters. */
.player-bar .player-speak { margin-left: 2px; }
:host(:not([layout="desktop"])) .sheet[data-page] .player-next { margin: 0 calc(-1 * var(--pg-pr, 16px)) 0 calc(-1 * var(--pg-pl, 16px)); padding-left: var(--pg-pl, 16px); padding-right: var(--pg-pr, 16px); }
/* The habit sheet's Skip: apart from Done, after a gap and a dashed line. */
.sheet .actions.apart { margin-top: 20px; padding-top: 16px; border-top: var(--sol-dash); }
/* New task: a wide Add and a lesser Cancel side by side. */
.sheet .actions.taskacts { grid-template-columns: 2fr 1fr; }

/* Calendar sheets: one card per day under a strip, each calendar a small round sticker dot. */
.calday { margin-top: 12px; }
.sheet .calday .strip h3 { flex: 1; min-width: 0; margin: 0; padding: 0; font-family: var(--sol-font-display); font-size: 18px; font-weight: 600; }
.calbar { flex: none; width: 16px; height: 16px; align-self: center; border-radius: 50%; background: var(--stk, var(--sol-sky)); border: 2px solid var(--sol-outline); }
.row > .calbar { margin: 0 6px; }

/* Needs attention (panel/sheets.js _renderAttentionSheet): a round sticker icon by domain
   (dashed when the device isn't answering), a readable name, "Not responding · since 2:14 PM".
   Critical problems are one tomato sticker card above (ink text, the .sticker tokens). */
.attn-src { margin: 14px 4px 8px; }
.attn-list .lead, .attn-crit .lead { width: 36px; height: 36px; border-radius: 50%; background: var(--sol-soft); color: var(--sol-text); border: 2px solid var(--sol-outline); }
.attn-list .lead ha-icon, .attn-crit .lead ha-icon { --mdc-icon-size: 20px; }
.attn-list .lead.off { border-style: dashed; color: var(--sol-muted); }
.attn-crit { margin-bottom: 12px; }
.attn-crit .lead { background: var(--sol-well); color: var(--sol-well-text); border-color: var(--sol-ink); }
.attn-crit .row .title { color: var(--sol-ink); }
.attn-crit .trail { color: var(--sol-ink); }
/* ---- Desktop: sheets are centred dialogs. All four corners round, no grab handle, no drag
   to dismiss (panel/index.js _watchSheetDrag); the scrim, the close button and Escape close them.
   Width by kind: 560 default, 640 forms and pickers, 720 the player, the Gym workout wide. They
   are placed in the panel's own box (the host contains layout). */
:host([layout="desktop"]) .scrim { align-items: center; padding: 24px; box-sizing: border-box; animation: fade 160ms ease; }
:host([layout="desktop"]) .sheet { width: 100%; max-width: 560px; max-height: 88vh; padding: 22px 16px 20px; border: var(--sol-border); border-radius: var(--sol-radius-lg); box-shadow: var(--sol-shadow-hard); animation: dlg-in 200ms var(--sol-ease-out); }
:host([layout="desktop"]) .sheet .grab { display: none; }
:host([layout="desktop"]) .sheet-x { top: 12px; right: 12px; }
:host([layout="desktop"]) .scrim.closing { animation: fade-out 160ms ease forwards; }
:host([layout="desktop"]) .scrim.closing .sheet { animation: dlg-out 160ms ease forwards; }
:host([layout="desktop"]) .sheet:is([data-kind="habit-edit"], [data-kind="routine-edit"], [data-kind="task-new"], [data-kind="task"], [data-kind="event-new"], [data-kind="event"], [data-kind="wake"], [data-kind="wake-settings"], [data-kind="wake-week"], [data-kind="routines"], [data-kind="library"], [data-kind="focus"], [data-kind="week-reset"], [data-kind="shutdown"], [data-kind="grade"], [data-kind^="dw-"]) { max-width: 640px; }
:host([layout="desktop"]) .sheet[data-kind="player"] { max-width: 720px; }
/* styles-gym.js sizes the Gym dialogs (gym-workout, gym-days, gym-history). */
:host([layout="desktop"]) .sheet:has(.playerflow) { min-height: 0; }
:host([layout="desktop"]) .sheet:has(.playerflow) .player { min-height: 170px; margin: 18px 2px 10px; padding: 20px 18px 22px; }
/* Room under the last control so it is fully reachable when the dialog scrolls. */
:host([layout="desktop"]) .sheet { padding-bottom: 32px; }
:host([layout="desktop"]) .sheet .actions:last-child { bottom: -32px; padding-bottom: 32px; margin-bottom: -32px; }
@keyframes dlg-in { from { opacity: 0; transform: scale(0.96); } to { opacity: 1; transform: none; } }
@keyframes dlg-out { to { opacity: 0; transform: scale(0.97); } }
@keyframes drawer-in { from { opacity: 0.6; transform: translateX(48px); } to { opacity: 1; transform: none; } }
@keyframes drawer-out { to { opacity: 0; transform: translateX(48px); } }
`;
