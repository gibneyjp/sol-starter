// CSS for the Sol chat (the + sheet, panel/chat.js): the user's messages are
// sun stickers (sky for a voice note), Sol's replies outlined cards with the small mascot beside
// them. Loaded after styles.js, so rules here win.
// Use the --sol-* variables from styles.js; font sizes in px are scaled like the rest. Every class
// starts with chat- so no rule meant for another screen (.needs, .busy, .prop, .new) applies here.

export const STYLES_CAPTURE = `
/* A tall sheet: the thread scrolls inside it and the composer stays at the bottom. The height is a
   share of the scrim, which follows the visible area while the iOS keyboard is up. */
.sheet.chat-sheet { display: flex; flex-direction: column; height: min(calc(100% - 36px - env(safe-area-inset-top, 0px)), 920px); max-height: none; overflow: hidden; padding: 8px 12px calc(8px + env(safe-area-inset-bottom, 0px)); }
.sheet.chat-sheet .sheet-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
/* The close button shares the day line's centre and the composer's 12px gutter. */
.sheet.chat-sheet .sheet-x { top: 27px; right: 12px; }
/* Keyboard up: every visible pixel goes to the thread and the composer. */
.sheet.chat-sheet[data-kb] { height: 100%; border-radius: 0; padding-top: 4px; padding-bottom: 6px; }
.sheet.chat-sheet[data-kb] .grab, .sheet.chat-sheet[data-kb] .chat-carry, .sheet.chat-sheet[data-kb] .chat-backbar-text { display: none; }
.sheet.chat-sheet[data-kb] .sheet-x { top: 4px; }
.chat { flex: 1; min-height: 0; display: flex; flex-direction: column; }

/* One line: earlier day, the day (opens the list of days), later day. Drag it down to close.
   The arrows are round outlined buttons; the day is the display font. */
/* The arrows have fixed slots and the day's title is centred between them, so a
   longer title ("Wednesday, Nov 26") never moves an arrow under a quick third tap. */
.chat-head { flex: none; height: 48px; display: grid; grid-template-columns: 44px minmax(0, 1fr) 44px; align-items: center; justify-items: center; gap: 4px; padding: 0 48px; touch-action: none; }
.chat-head .chat-title { max-width: 100%; }
.chat-nav { flex: none; position: relative; isolation: isolate; width: 44px; height: 44px; border-radius: 22px; display: inline-flex; align-items: center; justify-content: center; color: var(--sol-text); transition: transform var(--sol-dur-fast) var(--sol-ease-out), opacity var(--sol-dur-fast) ease; }
.chat-nav::before { content: ""; position: absolute; inset: 5px; z-index: -1; border-radius: 50%; background: var(--sol-surface); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); }
.chat-nav ha-icon { --mdc-icon-size: 22px; }
.chat-nav[disabled] { opacity: 0.3; }
.chat-title { min-width: 0; min-height: 44px; padding: 0 8px; border-radius: 12px; display: inline-flex; align-items: center; gap: 2px; font-family: var(--sol-font-display); font-size: 20px; font-weight: 600; color: var(--sol-text); }
.chat-title-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; outline: none; }
.chat-title ha-icon { flex: none; --mdc-icon-size: 22px; color: var(--sol-text); transition: transform var(--sol-dur-fast) var(--sol-ease-out); }
.chat-title[aria-expanded="true"] ha-icon { transform: rotate(180deg); }
.chat-nav:active:not([disabled]), .chat-title:active { transform: scale(0.94); }

.chat-body { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
/* position: relative makes the thread the containing block of its absolutely placed pieces (the
   screen-reader "Sol:" label in each reply): without it they escaped the scroller, overflowed the
   whole chat by 74 px after a send, and any scroll-into-view slid the header off the top. */
.chat-thread { position: relative; flex: 1; min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 14px 6px 12px 2px; display: flex; flex-direction: column; outline: none; }
/* Messages fade out over 14px as they scroll under the day bar, like iMessage under its
   header. Static, so no reduced-motion version; the top padding keeps a first message clear. */
.chat-thread { -webkit-mask-image: linear-gradient(to bottom, transparent 0, var(--sol-ink) 14px); mask-image: linear-gradient(to bottom, transparent 0, var(--sol-ink) 14px); }
/* Short threads sit at the bottom, by the composer, like a messaging app. */
.chat-thread > :first-child { margin-top: auto; }
.chat-thread > * { flex-shrink: 0; }

/* A time line between groups: small display type between two dashed rules. */
.chat-time { align-self: stretch; display: flex; align-items: center; gap: 10px; margin: 14px 4px 2px; font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.5px; color: var(--sol-muted); }
.chat-time::before, .chat-time::after { content: ""; flex: 1; border-top: var(--sol-dash); }
/* "N from earlier days need you": a sun sticker pill (ink text in both themes). */
.chat-carry { align-self: center; display: inline-flex; align-items: center; gap: 6px; min-height: 44px; margin: 6px 0; padding: 0 10px 0 12px; border-radius: var(--sol-radius-pill); background: var(--sol-sun); color: var(--sol-ink); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); font-size: 14px; font-weight: 800; text-align: left; }
.chat-carry ha-icon { flex: none; --mdc-icon-size: 18px; }
.chat-carry:active { transform: translate(1px, 2px); box-shadow: none; }
/* The chip is pinned over the top of the thread (under the day bar), so it is
   seen on open. It overlays the thread; the thread keeps the same room as top padding inside its
   scroll, so nothing is pushed when the chip appears or goes. */
.chat-pin { position: absolute; top: 0; left: 0; right: 0; z-index: 1; display: flex; justify-content: center; padding: 4px 0 8px; background: var(--sol-bg); pointer-events: none; }
.chat-pin[hidden] { display: none; }
.chat-pin .chat-carry { pointer-events: auto; max-width: 100%; margin: 0; }
.chat-carry-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chat-thread.chat-pinned { padding-top: calc(18px + max(44px, calc(20px * var(--u, 1)))); }
.sheet.chat-sheet[data-kb] .chat-pin { display: none; }
.sheet.chat-sheet[data-kb] .chat-thread.chat-pinned { padding-top: 14px; }

/* One message: the user's words across the top right, Sol's card under them with the mascot. */
.chat-item { position: relative; display: grid; grid-template-columns: 30px minmax(0, 1fr); column-gap: 6px; row-gap: 6px; margin-top: 10px; min-width: 0; }
.chat-time + .chat-item { margin-top: 6px; }
.chat-item > .mascot { grid-column: 1; align-self: end; margin-bottom: 2px; }
.chat-item > .mascot svg { width: 30px; height: 30px; }
.chat-me {
  grid-column: 1 / -1; justify-self: end; max-width: 82%; min-width: 0; padding: 8px 13px; border-radius: 18px 18px 6px 18px;
  background: var(--sol-sun); color: var(--sol-ink); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm);
  font-size: 16px; font-weight: 700; line-height: 1.3; white-space: pre-wrap; overflow-wrap: anywhere;
}
.chat-me.voice { background: var(--sol-sky); }
.chat-me .chat-glyph { --mdc-icon-size: 15px; margin-right: 4px; vertical-align: -2px; }
.chat-me-text.clamp { display: -webkit-box; -webkit-line-clamp: 6; -webkit-box-orient: vertical; overflow: hidden; }
.chat-more { display: block; min-height: 32px; margin: 0 -4px -4px; padding: 0 4px; color: inherit; font-size: 14px; font-weight: 800; text-decoration: underline; }

.chat-sol {
  grid-column: 2; justify-self: start; max-width: 94%; min-width: 0; padding: 9px 13px; border-radius: 18px 18px 18px 6px;
  background: var(--sol-surface); color: var(--sol-text); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm);
  display: grid; gap: 8px; font-size: 15px; font-weight: 700; line-height: 1.3; overflow-wrap: anywhere;
}
.chat-sol.sum { padding: 0; }
/* Something waits for the user: the card gets the full outline and hard shadow, and its first
   line becomes a sun sticker label. */
.chat-item.chat-needs .chat-sol { border-width: var(--sol-ow); box-shadow: var(--sol-shadow-hard); }
.chat-item.chat-needs .chat-says { justify-self: start; padding: 3px 10px; border-radius: var(--sol-radius-pill); background: var(--sol-sun); color: var(--sol-ink); border: 2px solid var(--sol-ink); font-family: var(--sol-font-display); font-weight: 600; }
.chat-busy { opacity: 0.5; pointer-events: none; }
.chat-sum { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 4px 10px 4px 8px; border-radius: inherit; text-align: left; color: var(--sol-text); font-size: 15px; font-weight: 700; line-height: 1.3; }
.chat-sum-icon { flex: none; width: 24px; height: 24px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-mint); color: var(--sol-ink); border: 2px solid var(--sol-outline); --mdc-icon-size: 16px; }
.chat-sum-icon.plain { background: var(--sol-soft); color: var(--sol-text); }
.chat-sum-text { min-width: 0; }
.chat-sum-more { flex: none; --mdc-icon-size: 18px; color: var(--sol-muted); }
.chat-says { font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; }
.chat-bad { color: var(--sol-bad); font-weight: 800; }
.chat-note { font-size: 13px; font-weight: 700; color: var(--sol-muted); }
/* Proposal buttons go under the proposal's words, never beside them, so text keeps its width. */
.chat-prop { display: grid; gap: 6px; padding-top: 8px; border-top: var(--sol-dash); min-width: 0; }
.chat-prop-sub { font-size: 13px; font-weight: 700; color: var(--sol-muted); }
.chat-acts { display: flex; flex-wrap: wrap; gap: 8px; padding-bottom: 2px; }
.chat-acts .minibtn { min-height: 44px; padding: 0 14px; font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; }
.chat-foot { justify-content: flex-end; }
.chat-foot .minibtn:not(.primary) { background: transparent; border-color: transparent; box-shadow: none; color: var(--sol-muted); text-decoration: underline; text-underline-offset: 3px; }

/* Sol is working on it: three sun dots that hop, beside a plain status line. */
.chat-thinking { display: flex; align-items: center; gap: 10px; color: var(--sol-muted); }
.chat-dots { flex: none; display: inline-flex; gap: 4px; }
.chat-dots i { width: 9px; height: 9px; border-radius: 50%; background: var(--sol-sun); border: 1.5px solid var(--sol-outline); opacity: 0.45; animation: chat-dot 1.2s var(--sol-ease-out) infinite; }
.chat-dots i:nth-child(2) { animation-delay: 0.16s; }
.chat-dots i:nth-child(3) { animation-delay: 0.32s; }
@keyframes chat-dot { 0%, 60%, 100% { opacity: 0.45; transform: none; } 30% { opacity: 1; transform: translateY(-3px); } }

/* Loading, couldn't load, nothing yet. */
.chat-state { margin: auto 12px; padding: 24px 0; display: grid; justify-items: center; gap: 8px; text-align: center; color: var(--sol-muted); font-size: 15px; font-weight: 700; }
.chat-state ha-icon { width: 56px; height: 56px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-sun); color: var(--sol-ink); border: var(--sol-border); box-shadow: var(--sol-shadow-hard); --mdc-icon-size: 28px; }
.chat-state[role="alert"] ha-icon { background: var(--sol-tomato); }
.chat-state b { color: var(--sol-text); font-family: var(--sol-font-display); font-size: 20px; font-weight: 600; }
.chat-state .minibtn { margin-top: 6px; }
.chat-skel { margin-top: auto; display: flex; flex-direction: column; gap: 10px; padding: 8px 2px; }
.chat-skel .skel { height: 36px; border-radius: 18px; border: 2px solid var(--sol-line); }
.chat-skel-me { align-self: flex-end; }
.chat-skel-sol { align-self: flex-start; margin-left: 36px; }

/* The list of days covers the thread; picking one closes it. Each day is an outlined card; the
   day shown is the sun sticker. */
.chat-daylist { position: absolute; inset: 0; z-index: 2; overflow-y: auto; overscroll-behavior: contain; background: var(--sol-bg); padding: 4px 6px 12px 2px; animation: chat-list-in var(--sol-dur) var(--sol-ease-out); }
.chat-daylist[hidden] { display: none; }
.chat-daylist-head { font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase; color: var(--sol-muted); margin: 8px 6px 10px; }
.chat-dayrow { width: 100%; display: flex; flex-wrap: wrap; align-items: center; column-gap: 10px; row-gap: 2px; min-height: 52px; margin-bottom: 8px; padding: 6px 14px; border-radius: var(--sol-radius); background: var(--sol-surface); color: var(--sol-text); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); text-align: left; font-size: 16px; }
.chat-dayrow.sel { background: var(--sol-sun); color: var(--sol-ink); --sol-muted: var(--sol-ink-2); }
.chat-dayrow:active { transform: translate(1px, 2px); box-shadow: none; }
.chat-dayrow-name { font-family: var(--sol-font-display); font-weight: 600; }
.chat-dayrow-n { color: var(--sol-muted); font-size: 14px; font-weight: 700; }
.chat-dayrow-need { margin-left: auto; padding: 2px 10px; border-radius: var(--sol-radius-pill); background: var(--sol-tomato); color: var(--sol-ink); border: 2px solid var(--sol-ink); font-size: 13px; font-weight: 800; }
.chat-daylist-note { font-size: 13px; font-weight: 700; color: var(--sol-muted); margin: 8px 6px; }
@keyframes chat-list-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }

/* Reading an earlier day: say so, and one tap back (a sun sticker pill). */
.chat-backbar { flex: none; display: flex; align-items: center; gap: 8px; padding: 8px 2px 0; font-size: 13px; font-weight: 700; color: var(--sol-muted); }
.chat-backbar[hidden] { display: none; }
.chat-backbar-text { min-width: 0; }
.chat-backbar button { flex: none; margin-left: auto; min-height: 44px; padding: 0 14px; border-radius: var(--sol-radius-pill); background: var(--sol-sun); color: var(--sol-ink); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; white-space: nowrap; }
.chat-backbar button:active { transform: translate(1px, 2px); box-shadow: none; }

/* Recent meals above the empty field: one sideways row of plain chips (a tap fills the field).
   A long message is clipped in its chip; the field gets the whole text. */
.chips.chat-recent { flex: none; margin: 0 -12px; padding: 10px 12px 2px; gap: 8px; }
.chips.chat-recent[hidden] { display: none; }
.chat-recent .chip { max-width: min(72%, 260px); font-family: var(--sol-font-body); font-size: 15px; font-weight: 700; color: var(--sol-text); }
.chat-recent-text { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.sheet.chat-sheet[data-kb] .chips.chat-recent { padding-top: 6px; }

/* The composer: a field that grows to about four lines, then the microphone (sky) and Send
   (sun), round stickers of equal size. The field never drops under 16 px, or iOS zooms the page
   when it gets focus. */
.chat-composer { flex: none; display: flex; align-items: flex-end; gap: 8px; padding: 10px 0 0; background: var(--sol-bg); }
.chat-composer textarea { flex: 1; min-width: 0; min-height: 46px; max-height: calc(4 * 1.3em + 24px); resize: none; border: var(--sol-border); border-radius: 23px; padding: 9px 16px; background: var(--sol-surface); color: var(--sol-text); font: inherit; font-weight: 700; font-size: max(16px, calc(17px * var(--u, 1))); line-height: 1.3; overflow-y: auto; box-shadow: var(--sol-shadow-sm); }
/* The placeholder stays on one line (it would wrap half out of the one-row field at large text);
   typed text still wraps and grows the field. */
.chat-composer textarea::placeholder { color: var(--sol-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.chat-composer textarea:focus { outline: none; box-shadow: var(--sol-shadow-hard); }
.chat-recbar, .chat-reccancel { display: none; }
/* Discard: a quiet round key left of the bar, a 44 px target that reads smaller than Stop. */
.chat-composer.rec .chat-reccancel { flex: none; width: 44px; height: 44px; margin-bottom: 1px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-surface); color: var(--sol-muted); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); }
.chat-reccancel ha-icon { --mdc-icon-size: 20px; }
/* Recording: the field gives way to a tomato sticker with the time, so it can't be missed. */
.chat-composer.rec textarea { display: none; }
.chat-composer.rec .chat-recbar { flex: 1; min-width: 0; min-height: 46px; display: flex; align-items: center; gap: 8px; padding: 0 16px; border-radius: 23px; background: var(--sol-tomato); color: var(--sol-ink); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); font-family: var(--sol-font-display); font-size: 17px; font-weight: 600; font-variant-numeric: tabular-nums; }
.chat-recpulse { flex: none; width: 12px; height: 12px; border-radius: 50%; background: var(--sol-ink); animation: solpulse 1.2s ease-in-out infinite; }
/* The bar is a second Stop (a button): it presses like the stop key beside it. */
.chat-composer.rec .chat-recbar { text-align: left; }
.chat-composer.rec .chat-recbar:active { box-shadow: none; transform: translate(1px, 1px); }
.chat-composer.rec .chat-send { display: none; }
.chat-mic-slot { display: contents; }
.chat-mic, .chat-send { flex: none; min-width: 46px; height: 46px; border-radius: 23px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; color: var(--sol-ink); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); }
.chat-mic { background: var(--sol-sky); }
.chat-mic.off { background: var(--sol-soft); color: var(--sol-muted); border-style: dashed; box-shadow: none; }
.chat-mic.off:active { box-shadow: none; }
.chat-mic.rec { padding: 0; background: var(--sol-tomato); color: var(--sol-ink); font-family: var(--sol-font-display); font-weight: 600; font-size: 16px; font-variant-numeric: tabular-nums; }
.chat-recdot { width: 11px; height: 11px; border-radius: 2px; background: currentColor; }
/* Send is the screen's one primary: a labelled pill in the primary colour. Empty,
   it is a plain grey pill, clearly off (not the dashed outline used for disabled buttons elsewhere). */
.chat-send { padding: 0 16px 0 18px; background: var(--sol-accent); color: var(--sol-on-fill); font-family: var(--sol-font-display); font-size: min(calc(17px * var(--u, 1)), 21px); font-weight: 600; white-space: nowrap; }
.chat-send[disabled] { background: var(--sol-soft); color: var(--sol-muted); border-style: solid; border-color: var(--sol-line); box-shadow: none; }
.chat-send ha-icon { margin-right: -4px; }
/* Narrow phones or large text: the word alone, so the field keeps its room. */
@media (max-width: 359px) { .chat-send { padding: 0 14px; } .chat-send ha-icon { display: none; } }
.chat-mic ha-icon, .chat-send ha-icon { --mdc-icon-size: 22px; }
.chat-spin { animation: spin 0.9s linear infinite; }

/* New messages and new answers come in; a refresh, the first load and a day change never replay
   them (panel/chat.js adds these classes only to items that are really new). */
.chat-item.chat-new .chat-me { animation: chat-in-me var(--sol-dur-slow) var(--sol-ease-spring) both; transform-origin: bottom right; }
.chat-item.chat-new .chat-sol, .chat-sol.chat-new { animation: chat-in-sol var(--sol-dur-slow) var(--sol-ease-spring) both; transform-origin: bottom left; }
.chat-item.chat-new .chat-sol { animation-delay: 90ms; }
.chat-thread.chat-swap-l { animation: chat-swap-l var(--sol-dur) var(--sol-ease-out); }
.chat-thread.chat-swap-r { animation: chat-swap-r var(--sol-dur) var(--sol-ease-out); }
@keyframes chat-in-me { from { opacity: 0; transform: translateY(10px) scale(0.96); } to { opacity: 1; transform: none; } }
@keyframes chat-in-sol { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes chat-swap-l { from { opacity: 0; transform: translateX(-18px); } to { opacity: 1; transform: none; } }
@keyframes chat-swap-r { from { opacity: 0; transform: translateX(18px); } to { opacity: 1; transform: none; } }

/* With the chat open the toast sits below its header, not over it. */
:host([chat-open]) .toast { top: max(calc(env(safe-area-inset-top, 0px) + 112px), calc(100dvh - 920px + 80px)); }

@media (prefers-reduced-motion: reduce) {
  .chat-item.chat-new .chat-me, .chat-item.chat-new .chat-sol, .chat-sol.chat-new, .chat-thread.chat-swap-l, .chat-thread.chat-swap-r, .chat-daylist, .chat-spin, .chat-recpulse { animation: none !important; }
  .chat-dots i { animation: none; opacity: 0.6; }
  .chat-nav, .chat-title ha-icon { transition: none; }
  .chat-nav:active, .chat-title:active, .chat-carry:active, .chat-dayrow:active, .chat-backbar button:active { transform: none; }
}
/* ---- The chat as a page. The shell draws the header (Back, "Sol chat"); the
   page itself never scrolls (overflow clip: a scroll-into-view can not move it either). The day bar,
   thread and composer fill it; the composer sits above the bottom safe area. With the keyboard up
   the scrim follows the visible area (_chatViewport) and the page with it. */
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet.chat-sheet { display: flex; flex-direction: column; overflow: clip; }
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet.chat-sheet > .pg-head { flex: none; position: relative; }
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet.chat-sheet > .sheet-body { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 0 calc(var(--pg-pr) - 4px) calc(8px + env(safe-area-inset-bottom, 0px)) calc(var(--pg-pl) - 4px); }
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet.chat-sheet[data-kb] > .sheet-body { padding-bottom: 6px; }
.chat-paged .chat-head { padding: 0; height: max(48px, calc(44px * var(--u, 1))); }
.chat-paged .chat-title { font-size: min(calc(18px * var(--u, 1)), 24px, 6vw); }
.chat-paged .chips.chat-recent { margin: 0 calc(4px - var(--pg-pr, 16px)) 0 calc(4px - var(--pg-pl, 16px)); padding-left: var(--pg-pl, 16px); padding-right: var(--pg-pr, 16px); }

/* ---- Desktop: the chat is a right-hand drawer, 480px wide and the panel's full height. */
:host([layout="desktop"]) .scrim:has(> .sheet:is(.chat-sheet, [data-kind="capture"], [data-kind="inbox"])) { align-items: stretch; justify-content: flex-end; padding: 0; }
:host([layout="desktop"]) .sheet:is(.chat-sheet, [data-kind="capture"], [data-kind="inbox"]) { max-width: 480px; height: 100%; max-height: none; border-right: 0; border-radius: var(--sol-radius-lg) 0 0 var(--sol-radius-lg); box-shadow: none; animation: drawer-in 260ms var(--sol-ease-spring); }
:host([layout="desktop"]) .scrim.closing .sheet:is(.chat-sheet, [data-kind="capture"], [data-kind="inbox"]) { animation: drawer-out 180ms ease forwards; }
:host([layout="desktop"]) .sheet.chat-sheet { padding: 12px 12px calc(8px) 12px; }
:host([layout="desktop"]) .sheet.chat-sheet .sheet-x { top: 15px; right: 12px; }
`;
