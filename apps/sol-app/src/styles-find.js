// Find: the page (panel/find.js) and the header's Find button. The
// panel adds this sheet itself (panel/find.js _findWatch), through scaleFonts like every area
// stylesheet, after the main styles. No backticks in here: this is a template string.
export const STYLES_FIND = `
/* The header's magnifier sits with the bell on Today's header row, as the bell does. */
.today-head .topbar > [data-act="find"] { order: 1; }
/* A narrow touch screen (under 360 px) has no room for a fifth header button: Find takes
   Refresh's place there, and pulling the page down refreshes as before (panel/nav.js). */
@media (hover: none) and (pointer: coarse) and (max-width: 359px) {
  .topbar > [data-act="refresh"] { display: none; }
}

/* The field, pinned under the page header while the results scroll under it. Its band covers the
   gutters, so a row passing under it never shows at its sides. */
.fd-bar { position: sticky; top: calc(max(56px, calc(56px * var(--u, 1))) + env(safe-area-inset-top, 0px) + 2px); z-index: 4; margin: -12px calc(-1 * var(--pg-pr, 16px)) 0 calc(-1 * var(--pg-pl, 16px)); padding: 12px var(--pg-pr, 16px) 10px var(--pg-pl, 16px); background: var(--sol-bg); }
:host([layout="desktop"]) .fd-bar { top: -1px; margin: 0; padding: 0 0 10px; }
.fd-field { display: flex; align-items: center; gap: 8px; min-height: 54px; box-sizing: border-box; padding: 0 4px 0 16px; border: var(--sol-border); border-radius: var(--sol-radius-pill); background: var(--sol-surface); color: var(--sol-muted); box-shadow: var(--sol-shadow-hard); }
.fd-field:focus-within { outline: 3px solid var(--sol-focus); outline-offset: 2px; }
.fd-field > ha-icon { flex: none; --mdc-icon-size: 22px; }
.fd-field input { flex: 1; min-width: 0; height: 48px; margin: 0; padding: 0; border: 0; outline: 0; background: transparent; color: var(--sol-text); font-family: var(--sol-font-body); font-weight: 700; font-size: max(16px, calc(17px * var(--u, 1))); }
.fd-field input::placeholder { color: var(--sol-muted); opacity: 1; }
.fd-clear { flex: none; width: 44px; height: 44px; display: inline-flex; align-items: center; justify-content: center; border-radius: 22px; color: var(--sol-muted); }
.fd-clear ha-icon { --mdc-icon-size: 20px; }
/* No text, no clear button: its box stays, so the field never changes width. */
.fd-clear.off { visibility: hidden; }

/* Group headings: the section's name and how many it found. */
.fd-gh { display: flex; align-items: center; gap: 8px; margin: 18px 4px 8px; font-size: 12px; line-height: 1.2; }
.fd-res > .fd-g:first-child > .fd-gh:first-child { margin-top: 8px; }
.fd-res > .fd-g:first-child > .fd-none:first-child { margin-top: 6px; }
.fd-gh .eyebrow { margin: 0; }

/* Jump to: sticker tiles, three a row on a phone, fewer when the text is large. */
.fd-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, max(96px, calc(80px * var(--u, 1)))), 1fr)); gap: 10px; }
/* A tile's name grows with large text up to 18 px, so a long name stays one word at 320 px. */
.fd-tile { min-height: 58px; box-sizing: border-box; padding: 8px 10px; border-radius: 16px; text-align: left; font-family: var(--sol-font-display); font-size: min(calc(15px * var(--u, 1)), 18px); font-weight: 600; line-height: 1.15; overflow-wrap: break-word; hyphens: auto; transition: transform 180ms var(--sol-ease-pop), box-shadow 180ms var(--sol-ease-pop); }
/* The app's sticker press (styles.js STYLES_PRESS). */
.fd-tile:active { transform: translate(1px, 2px); box-shadow: 1px 1px 0 var(--sol-shadow-c); transition-duration: 40ms; }
@media (prefers-reduced-motion: reduce) { .fd-tile { transition: none; } .fd-tile:active { transform: none; } }

/* Result rows: the app's list rows, the name (two lines at most) over one line of detail. */
.fd-list .row { min-height: 60px; }
.fd-row .main { display: block; min-width: 0; }
.fd-row .title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
.fd-row .sub { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fd-dot { flex: none; width: 30px; height: 30px; box-sizing: border-box; border: 2px solid var(--sol-outline); border-radius: 10px; background: var(--stk, var(--sol-sun)); display: inline-flex; align-items: center; justify-content: center; color: var(--sol-ink); }
.fd-dot.round { border-radius: 15px; }
.fd-dot ha-icon { --mdc-icon-size: 18px; }
.fd-hit { font-weight: 900; color: inherit; background: var(--sol-accent-soft); border-radius: 4px; padding: 0 1px; }
:host([dark]) .fd-hit { background: var(--sol-sun); color: var(--sol-ink); }
.fd-end { flex: none; display: flex; align-items: center; color: var(--sol-muted); }
.fd-end ha-icon { --mdc-icon-size: 20px; }
.fd-pill { flex: none; display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border: 2px solid var(--sol-outline); border-radius: var(--sol-radius-pill); font-family: var(--sol-font-display); font-size: 13px; font-weight: 600; color: var(--sol-text); white-space: nowrap; }
.fd-pill ha-icon { --mdc-icon-size: 16px; }
/* Narrow or large text: the pill keeps its house and lets the name have the room. */
.fd-pill .fd-pt { display: none; }
@media (min-width: 360px) { :host(:not([bigtext])) .fd-pill .fd-pt { display: inline; } }
.fd-more { justify-content: center; font-family: var(--sol-font-display); font-weight: 600; color: var(--sol-accent-ink); }

/* A group still loading, or one that could not be read: one quiet line in a row's box. */
.fd-quiet { display: flex; align-items: center; min-height: 60px; box-sizing: border-box; padding: 10px 16px; border-style: dashed; box-shadow: none; color: var(--sol-muted); font-weight: 700; }
.fd-none { margin: 14px 4px 0; font-weight: 700; color: var(--sol-muted); }
.fd-none b { color: var(--sol-text); }
`;
