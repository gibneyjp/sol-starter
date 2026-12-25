// CSS for the Today tab: header with the mascot, the Do next hero, the tile
// grid, the Needs you pills, Up next, live cards and the loading placeholders. Loaded after the
// other style modules, so rules here win. Use the --sol-* variables and utility classes from
// styles.js (.sticker, .well, .stamp, .tilt, .candy, .bubble, .c-<colour>); font sizes in px are
// scaled like the rest.

export const STYLES_TODAY = `
/* Header: the shell's page header. The Back row "‹ Plan" (styles.js .tb-nav) on
   its own line, then the menu, the title "Today" with the small mascot, the bell and refresh on
   one line; the date with the alarm chip under it. The parts come from _topbar (panel/index.js);
   .topbar steps aside (display: contents) and order places them. A stale-data banner wraps onto
   its own line under them. */
.today-head { display: flex; flex-wrap: wrap; align-items: center; column-gap: 6px; }
.today-head .topbar { display: contents; }
.today-head > .tb-nav { order: -5; }
.today-head .topbar > [data-act="menu"] { order: -4; }
.today-head > h1.greet { order: -3; flex: 0 1 auto; min-width: 0; margin: 0; font-size: min(calc(30px * var(--u, 1)), 38px, 8.6vw); line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.today-head > h1.greet:focus { outline: none; }
.today-head > .mascot { order: -2; flex: 0 100 auto; min-width: 0; overflow: hidden; }
.today-head .topbar > .spacer { display: block; order: -1; flex: 1 1 0; min-width: 0; }
.today-head .topbar > [data-act="attention"] { order: 1; }
.today-head .topbar > [data-act="refresh"] { order: 2; }
.today-head > .th-line { order: 3; flex: 1 0 100%; display: flex; align-items: center; gap: 6px; min-width: 0; margin-top: 2px; }
.today-head > .banner { order: 4; flex: 1 0 100%; margin: 10px 0 0; }
.today-head .eyebrow { flex: 0 1 auto; min-width: 0; line-height: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* In the header the alarm chip's line stays 32 px; its button is 44 px tall for the tap, the extra
   6 px above and below taken back by negative margins. */
/* When the line is short (large text, "Still Monday · day ends 4 AM") the date gives way first,
   so the alarm time stays readable. */
.today-head .topchip { flex: none; max-width: 62%; min-height: 44px; margin: -6px 0; }
.today-head .tc-in { min-height: 24px; padding: 0 8px 0 6px; font-size: 12px; }
/* The next alarm: a 44 px button with a smaller chip drawn inside it. */
.topchip { display: inline-flex; align-items: center; min-height: 44px; min-width: 0; max-width: 100%; margin-top: 2px; }
.tc-in { display: inline-flex; align-items: center; gap: 6px; min-width: 0; min-height: 28px; padding: 1px 10px 1px 8px; border-radius: var(--sol-radius-pill); background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); font-size: 12.5px; font-weight: 800; }
.tc-in > span { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-in ha-icon { --mdc-icon-size: 16px; flex: none; }

/* Today's sections form a two-column grid so each tile is its own section (patched alone); every
   other section spans both columns. :has() scopes it to Today (the only tab with a hero). Grade
   stands two rows tall beside Habits and Tasks (.tall); Food and any tile alone take a row (.wide). */
#content:has(> [data-sec="hero"]) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 12px; align-content: start; }
#content:has(> [data-sec="hero"]) > [data-sec] { grid-column: 1 / -1; min-width: 0; }
#content:has(> [data-sec="hero"]) > [data-sec]:empty { display: none; }
#content:has(> [data-sec="hero"]) > [data-sec^="t-"] { grid-column: auto; margin-top: 12px; }
#content:has(> [data-sec="hero"]) > [data-sec^="t-"]:has(> .dtile.wide) { grid-column: 1 / -1; }
#content:has(> [data-sec="hero"]) > [data-sec^="t-"]:has(> .dtile.tall) { grid-row: span 2; }
#content > [data-sec="attn"] .banner { margin: 12px 0 0; }
#content > [data-sec="status"] > .banner { margin-top: 12px; }

/* Live cards (Sol Wake, focus, stretching): plain cards, the icon in a round sun sticker. */
.live { margin: 12px 0 0; }
.live > .row > ha-icon { flex: none; width: 40px; height: 40px; border-radius: 50%; background: var(--sol-sun); color: var(--sol-ink) !important; border: var(--sol-border); display: inline-flex; align-items: center; justify-content: center; --mdc-icon-size: 22px; }
.live-actions { display: flex; gap: 8px; padding: 0 16px 14px; }
.live-actions .btn { flex: 1; }

/* Do next: one big sticker (sun; mint when the day is done, grape on a rest day), bright in both
   themes. Chips and wells on it have ink outlines (.well); "Then: ..." sits under the card. */
.hero { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 12px; min-height: 104px; margin-top: 12px; padding: 11px 14px 11px 16px; border-radius: var(--sol-radius-lg); overflow: visible; }
.hero-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; min-height: 44px; text-align: left; color: inherit; text-decoration: none; }
.hero-k { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 18px; white-space: nowrap; overflow: hidden; }
/* At 320 px the late chip ("Overdue") was cut at the card's edge; the chips wrap
   onto a second line instead (decided by the width, so it never changes within a visit). */
.hero-k { flex-wrap: wrap; row-gap: 4px; }
.hero-lbl { font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase; }
.hero-kind, .hero-late { flex: none; display: inline-flex; align-items: center; min-height: 18px; padding: 0 7px; border-radius: 9px; background: var(--stk, var(--sol-mint)); color: var(--sol-ink); border: 2px solid var(--sol-ink); font-size: 11px; font-weight: 800; line-height: 1.2; }
.hero-late { background: var(--sol-tomato); }
.hero-tr { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; min-width: 0; }
.hero-t { min-width: 0; font-family: var(--sol-font-display); font-size: 36px; font-weight: 700; line-height: 1.06; overflow-wrap: break-word; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.hero-t.sm { font-size: 26px; line-height: 1.15; }
/* A habit's title row keeps the streak chip's line from the first draw. */
.hero-tr.has-sl { flex-direction: column; align-items: flex-start; }
.hero-streak.ghost { visibility: hidden; }
.hero-streak { flex: none; display: inline-flex; align-items: center; min-height: 24px; padding: 0 10px; border-radius: 12px; border-width: var(--sol-ow); box-shadow: var(--sol-shadow-sm); font-size: 12px; font-weight: 800; white-space: nowrap; }
.hero-m { font-size: 14px; font-weight: 700; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hero-m.wrap { white-space: normal; }
/* A routine's "Next: Stretch · 1 of 3 done" may take two lines beside the wider Tick steps. */
.hero[data-kind="routine"] .hero-m { white-space: normal; }
.hero-act { display: flex; align-items: center; }
.hero-check, .hero-ic { flex: none; width: 60px; height: 60px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-well); color: var(--sol-well-text); border: var(--sol-ow) solid var(--sol-ink); box-shadow: var(--sol-shadow-hard); }
.hero-ic { --mdc-icon-size: 28px; }
.hero-check .check { width: 100%; height: 100%; border: 0; border-radius: inherit; background: none; color: inherit; }
.hero-check .check svg { width: 30px; height: 30px; fill: none; stroke: currentColor; stroke-width: 3.5; stroke-linecap: round; stroke-linejoin: round; }
.hero-check .check.on { background: var(--sol-mint); color: var(--sol-ink); }
.hero-check.square { border-radius: 18px; }
.hero-check.busy:not(.completing) { opacity: 0.45; pointer-events: none; }
.hero-go { display: inline-flex; align-items: center; gap: 4px; min-height: 44px; padding: 0 16px 0 12px; border-radius: var(--sol-radius-pill); border-width: var(--sol-ow); box-shadow: var(--sol-shadow-hard); font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; }
.hero-go ha-icon { --mdc-icon-size: 20px; }
.hero-grade.stamp { margin: 0 4px 0 0; }
/* The routine's steps: a candy-stripe bar on the sticker (ink outline, well track). */
.hero-bar { width: 100%; margin-top: 6px; }
.sticker .progress { background: var(--sol-well); border-color: var(--sol-ink); }
.sticker .progress > i { border-right-color: var(--sol-ink); }
.hero-foot { grid-column: 1 / -1; min-height: 44px; margin: 8px -14px -11px -16px; padding: 0 16px; border-top: var(--sol-dash); font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; text-align: left; }
.hero-wind { grid-column: 1 / -1; display: grid; gap: 6px; padding: 8px 0 2px; margin-top: 8px; border-top: var(--sol-dash); }
.hero-wind .lbl { font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase; }
.hero-wind .chips { margin: 0 -14px 0 -16px; padding: 0 16px 6px; }
.hero-wind .chip { background: var(--sol-well); color: var(--sol-well-text); border-color: var(--sol-ink); }
.hero-wind .chip ha-icon { color: inherit; }
.hero-then { margin-top: 6px; padding-left: 8px; font-size: 13.5px; font-weight: 700; line-height: 18px; color: var(--sol-muted); overflow-wrap: break-word; }
.hero-then b { font-weight: 800; color: var(--sol-text); }
/* Large text: the button goes under the text, so the title keeps its width. */
.hero.big { grid-template-columns: minmax(0, 1fr); }
.hero.big .hero-act { padding-top: 10px; }
.hero.celebrate { animation: hero-celebrate 1.2s ease-out 1; }
@keyframes hero-celebrate { 0% { transform: none; } 30% { transform: scale(1.03) rotate(-1deg); } 100% { transform: none; } }
/* A new hero (the last one was just done) slides in once. */
.hero.swap .hero-main, .hero.swap .hero-act { animation: hero-swap var(--sol-dur-slow) var(--sol-ease-out); }
@keyframes hero-swap { from { opacity: 0; transform: translateX(16px); } to { opacity: 1; transform: none; } }

/* Tiles: white cards (grade and calendar are stickers) with a round sticker icon, a small label
   and the value in the display font; dots or candy-stripe bars where they help. */
.dtile { position: relative; display: flex; width: 100%; height: 100%; min-height: 104px; padding: 8px 10px; border-radius: var(--sol-radius); background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-hard); text-align: left; }
.dtile.sticker { background: var(--stk); color: var(--sol-ink); }
.dt-in { display: flex; flex-direction: column; justify-content: center; gap: 6px; width: 100%; min-width: 0; }
.dt-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dt-ic { flex: none; width: 34px; height: 34px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--stk, var(--sol-sun)); color: var(--sol-ink); border: var(--sol-border); --mdc-icon-size: 18px; }
.dt-kv { display: flex; flex-direction: column; min-width: 0; }
.dt-k { font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; line-height: 1.2; color: var(--sol-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dt-v { font-family: var(--sol-font-display); font-size: 24px; font-weight: 700; line-height: 1.05; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dt-v.g-good { color: var(--sol-good); }
.dt-badge { position: absolute; top: -8px; right: -8px; min-width: 20px; height: 20px; padding: 0 4px; border-radius: 10px; background: var(--sol-tomato); color: var(--sol-ink); border: 2px solid var(--sol-outline); font-family: var(--sol-font-display); font-size: 11px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; }
/* The Tasks tile carries a tag row the Habits tile does not: a slimmer tag and tighter gaps keep
   the two the same height beside the Grade tile. */
.tile-tasks .dt-in { gap: 4px; }
.dt-tag { align-self: flex-start; display: inline-flex; align-items: center; min-height: 18px; padding: 0 8px; border-radius: 10px; background: var(--sol-tomato); color: var(--sol-ink); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); font-size: 12px; font-weight: 800; white-space: nowrap; }
.dt-l { max-width: 100%; font-size: 13px; font-weight: 700; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dt-l.bad { color: var(--sol-bad); } .dt-l.good { color: var(--sol-good); } .dt-l.on { color: var(--sol-accent-ink); }
.dt-dots { display: flex; flex-wrap: wrap; gap: 5px; }
.dt-dots i { width: 14px; height: 14px; border-radius: 50%; background: var(--sol-soft); border: 2px solid var(--sol-outline); }
.dt-dots i.on { background: var(--sol-mint); }
.dtile .progress { height: 16px; background: var(--sol-soft); }
.dtile .progress > i { transform-origin: left center; }
.dt-go { display: inline-flex; align-items: center; gap: 4px; font-family: var(--sol-font-display); font-size: 14px; font-weight: 600; --mdc-icon-size: 16px; }
.tile-routine, .tile-cal { min-height: 118px; }
.tile-routine .dt-in { gap: 10px; }
.tile-slot, .tile-home { min-height: 80px; }
.dtile.tall { min-height: 220px; }
/* Grade: the round stamp on a mint sticker, the points, and yesterday's letter in a well. */
/* Only the stamp version (a letter, .sticker); with no letter it is a plain half tile. */
.tile-grade.sticker { padding: 12px 10px; }
.tile-grade.sticker .dt-in { align-items: center; text-align: center; gap: 8px; }
.tile-grade.sticker .dt-k { color: var(--sol-ink); letter-spacing: 1.5px; text-transform: uppercase; }
.dt-stamp { margin: 6px 0; }
.tile-grade.sticker .dt-l { font-size: 14px; font-weight: 800; }
.dt-pill { display: inline-flex; align-items: center; min-height: 24px; padding: 0 10px; border-radius: 12px; border-width: var(--sol-ow); box-shadow: var(--sol-shadow-sm); font-size: 12px; font-weight: 800; white-space: nowrap; }
/* Mornings: "Yesterday B+" is its own button. The tile keeps a 44 px strip free at its
   bottom and the button (a sibling in the tile's section) sits over that strip, centred. */
[data-sec="t-grade"] { position: relative; }
.dtile.has-yday { padding-bottom: 46px; }
.dt-yday { position: absolute; left: 0; right: 0; bottom: 2px; width: max-content; max-width: 100%; margin-inline: auto; min-width: 44px; min-height: 44px; display: inline-flex; align-items: center; justify-content: center; padding: 0 6px; color: var(--sol-ink); }
.dt-yday:active .dt-pill { transform: translate(2px, 2px); box-shadow: none; }
/* Calendar: the next event's time and name in a well on a sky sticker. */
.tile-cal { padding: 10px; }
.tile-cal .dt-in { gap: 5px; }
.dt-well { display: flex; flex-direction: column; min-width: 0; padding: 4px 8px; }
.dt-time { display: flex; align-items: center; gap: 5px; min-width: 0; font-family: var(--sol-font-display); font-size: 13px; font-weight: 600; line-height: 1.15; white-space: nowrap; overflow: hidden; --mdc-icon-size: 13px; }
.dt-title { font-family: var(--sol-font-display); font-size: 17px; font-weight: 700; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tile-cal .dt-l { font-size: 12.5px; font-weight: 800; }
/* School (the slot tile before 5 PM): a long assignment name may take a second line; so may the
   Gym tile's areas ("Chest · Shoulders · Triceps"). */
.tile-slot .dt-l, .tile-gym .dt-l { white-space: normal; overflow-wrap: break-word; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
/* Food: calories, protein and fiber as three labelled candy-stripe bars. */
.tile-food { min-height: 96px; padding: 8px 12px; }
.tile-food .dt-in { flex-direction: row; align-items: center; gap: 12px; }
.dt-rows { flex: 1; min-width: 0; display: grid; gap: 7px; }
.dt-row { display: grid; grid-template-columns: calc(62px * var(--u, 1)) minmax(0, 1fr) calc(96px * var(--u, 1)); align-items: center; gap: 8px; }
.dt-rk { font-family: var(--sol-font-display); font-size: 14px; font-weight: 600; line-height: 1.15; }
.dt-rn { font-size: 12.5px; font-weight: 800; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dt-v.bump, .dt-well.bump, .dt-rows.bump { animation: stat-bump 420ms var(--sol-ease-out); }
/* The grade stamp lands: dropped from above, tilted further, and settles at its -6deg tilt. */
.dt-stamp.bump { animation: stamp-land 460ms var(--sol-ease-out); }
@keyframes stat-bump { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes stamp-land { 0% { opacity: 0; transform: rotate(-18deg) scale(1.5); } 60% { opacity: 1; transform: rotate(-5deg) scale(0.94); } 100% { opacity: 1; transform: rotate(-6deg); } }
/* Tab change: the hero and tiles rise in with a short stagger and the bars fill. Only while
   #content has .tab-enter (set for one change in _playEnter), so refreshes never replay it; the
   longest delay plus duration stays inside its 400 ms. */
.tab-enter .hero, .tab-enter .dtile, .tab-enter .dt-yday { animation: tile-in 240ms var(--sol-ease-out) both; animation-delay: calc(var(--i, 0) * 18ms + 30ms); }
.tab-enter .hero { animation-delay: 0ms; }
.tab-enter .dtile .progress > i, .tab-enter .hero-bar > i { animation: bar-in 360ms var(--sol-ease-out) both; }
@keyframes tile-in { from { opacity: 0; transform: translateY(10px) scale(0.98); } to { opacity: 1; transform: none; } }
@keyframes bar-in { from { transform: scaleX(0); } to { transform: none; } }

/* Needs you: small pastel stickers in one row. Each button is 44 px; the sticker inside is 34. */
.needs { display: flex; align-items: center; gap: 8px; overflow-x: auto; margin: 12px -16px 0; padding: 0 16px 2px; scrollbar-width: none; }
.needs::-webkit-scrollbar { display: none; }
.npill { flex: none; display: inline-flex; align-items: center; min-height: 44px; }
.np-in { display: inline-flex; align-items: center; min-height: 34px; padding: 0 12px; border-radius: 17px; background: var(--stk); color: var(--sol-ink); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); font-size: 13px; font-weight: 800; white-space: nowrap; }

/* Up next: one card with dashed dividers, square checks for tasks and round ones for habits, and
   "late" as a small tomato chip. */
#content > [data-sec="upnext"] > h2 { align-items: center; margin: 14px 0 8px; }
#content > [data-sec="upnext"] > h2 .count-pill { font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; line-height: 18px; color: var(--sol-text); }
.upnext .row { min-height: 48px; padding-top: 6px; padding-bottom: 6px; }
/* The row's name (opens its menu or details) fills the row's height, so it is a 44 px target
   though the row looks the same. */
.upnext .row > button.main { align-self: stretch; display: flex; flex-direction: column; justify-content: center; margin: -6px 0; padding: 6px 0; min-height: 48px; }
/* Today's Gym tile: the next day's small body picture in place of the icon. */
.dt-pic { flex: none; line-height: 0; margin: -4px -2px -4px -4px; }
.dt-pic .bm-xs .bm-svg { width: 44px; height: 45px; }
.upnext .row .title { font-size: 15px; }
.upnext .row .sub { font-size: 12.5px; }
.upnext .check { width: 24px; height: 24px; background: var(--sol-surface); }
.upnext .check.on { background: var(--sol-mint); }
.upnext .check ha-icon { --mdc-icon-size: 16px; }
/* Each row's kind (events: its calendar) as a small sticker edge at the left, as a colour
   bar did: habits mint, routines sky, tasks sun, school grape, events their calendar's sticker. */
.upnext .up { position: relative; }
.upnext .up::before { content: ""; position: absolute; left: 0; top: 12px; bottom: 12px; width: 6px; border-radius: 0 4px 4px 0; background: var(--cue, transparent); border: 2px solid var(--sol-outline); border-left: 0; z-index: 1; pointer-events: none; }
.up[data-type="habit"] { --cue: var(--sol-mint); }
.up[data-type="routine"] { --cue: var(--sol-sky); }
.up[data-type="task"] { --cue: var(--sol-sun); }
.up[data-type="school"] { --cue: var(--sol-grape); }
.up[data-type="event"] { --cue: var(--stk, var(--sol-sky)); }
.up[data-type="task"] .check { border-radius: 7px; }
.upnext .up .lead { color: var(--sol-text); }
.upnext .when.overdue, .upnext .sub span[style*="sol-bad"]:not(.prio) { display: inline-flex; align-items: center; min-height: 17px; padding: 0 7px; border-radius: 9px; background: var(--sol-tomato); color: var(--sol-ink) !important; border: 2px solid var(--sol-outline); font-size: 11px; font-weight: 800; line-height: 1.2; vertical-align: 1px; }
.morerow { display: flex; align-items: center; justify-content: center; gap: 4px; width: 100%; min-height: 44px; padding: 0 16px; font-family: var(--sol-font-display); font-size: 14px; font-weight: 600; color: var(--sol-text); background: var(--sol-soft); }
.morerow ha-icon { --mdc-icon-size: 18px; }
.up.leaving { animation: row-leave 300ms var(--sol-ease-out) forwards; pointer-events: none; }
.up.leaving .check.drawn, .up.leaving .check.drawn path { animation: none; stroke-dashoffset: 0; }
@keyframes row-leave { to { opacity: 0; transform: translateX(24px); } }
/* A row that was swiped off is already out of sight: only its Done layer fades. */
.up.leaving.swiped { animation: row-fade 160ms var(--sol-ease-out) forwards; }
@keyframes row-fade { to { opacity: 0; } }

/* Loading: placeholders shaped like the hero and the first tiles. */
/* Same room as the real hero with its "Then" line (129 + 24 px at the default size) and the alarm
   chip's row, so nothing below moves when the data lands; the grid's own 12 px margin
   collapses into the 36 px below. */
.skel-hero { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 12px; min-height: calc(129px * var(--u, 1)); margin: 12px 0 36px; padding: 11px 14px 11px 16px; border-radius: var(--sol-radius-lg); }
.skel-chip .skel { width: 150px; height: 36px; border-radius: 18px; }
.skel-hero .hero-main { gap: 10px; }
.skel.dot.big { width: 60px; height: 60px; }
.dskel-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 12px; }
.skel-tile { flex-direction: column; align-items: flex-start; justify-content: center; gap: 10px; }
.skel-tile.tall { grid-row: span 2; min-height: 220px; align-items: center; }
.skel-tile .skel.dot { width: 34px; height: 34px; }
.skel.line.big { height: 22px; width: 50%; }
.skel-tile .skel.line + .skel.line { margin-top: 0; }

@media (prefers-reduced-motion: reduce) {
  .hero.celebrate, .hero.swap .hero-main, .hero.swap .hero-act, .tab-enter .hero, .tab-enter .dtile, .tab-enter .dtile .progress > i, .tab-enter .hero-bar > i, .dt-v.bump, .dt-well.bump, .dt-rows.bump, .dt-stamp.bump, .up.leaving { animation: none !important; }
}
/* A tile line given in parts (today.js _tileLine): each part stays on one line. */
.dt-l .nw { display: inline-block; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; }

/* ---- Desktop: Today in two columns. Left: live card, Do
   next, deep work, Up next. Right: ONE "side" section (panel/today.js builds it on desktop only)
   holding the glance tiles in a two-column grid, then the attention banner and the Needs you
   pills. Being one grid item that spans the left rows, its height never stretches them. The
   container is .app, so the two columns start when the content column is 700px wide, not at a
   window width; narrower, the side section just stacks under the left cards. */
/* Shut down sheet: the open routine's steps ticked in place, and a closed row's one quiet
   button, the same size as Done so nothing below it moves. */
.sd-routine + .card { margin-top: 10px; }
.sd-rhead .link-inline { flex: none; min-width: 44px; margin-right: -4px; }
.sd-step { min-height: 48px; padding-top: 6px; padding-bottom: 6px; }
.sd-step .title { font-size: 15px; }
.sheet .card .btn.small.sd-closed { opacity: 1; background: none; color: var(--sol-muted); border-color: transparent; box-shadow: none; padding: 0 8px; }
.sd-closed ha-icon { --mdc-icon-size: 18px; color: var(--sol-good); margin-right: 4px; }
:host([layout="desktop"]) .app { container: solapp / inline-size; }
:host([layout="desktop"]) .today-side { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 12px; align-content: start; }
:host([layout="desktop"]) .today-side > .dtile.wide { grid-column: 1 / -1; }
:host([layout="desktop"]) .today-side > .dtile.tall { grid-row: span 2; }
:host([layout="desktop"]) .today-attn { grid-column: 1 / -1; }
/* Tile labels and lines may take two lines on desktop rather than end in an ellipsis. */
:host([layout="desktop"]) .today-side .dtile :is(.dt-k, .dt-l) { white-space: normal; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
:host([layout="desktop"]) .today-side .dtile .dt-l .nw { white-space: normal; }
:host([layout="desktop"]) .today-side > .needs { grid-column: 1 / -1; flex-wrap: wrap; overflow: visible; margin: 0; padding: 0; }
@container solapp (min-width: 764px) {
  :host([layout="desktop"]) #content:has(> [data-sec="side"]) { grid-template-columns: minmax(0, 1fr) clamp(300px, 40%, 520px); grid-template-rows: auto auto auto auto auto minmax(0, 1fr) auto; column-gap: 24px; }
  :host([layout="desktop"]) #content:has(> [data-sec="side"]) > [data-sec="head"] { grid-column: 1 / -1; grid-row: 1; }
  :host([layout="desktop"]) #content:has(> [data-sec="side"]) > [data-sec="live"] { grid-column: 1; grid-row: 2; }
  :host([layout="desktop"]) #content:has(> [data-sec="side"]) > [data-sec="hero"] { grid-column: 1; grid-row: 3; }
  :host([layout="desktop"]) #content:has(> [data-sec="side"]) > [data-sec="dw"] { grid-column: 1; grid-row: 4; }
  :host([layout="desktop"]) #content:has(> [data-sec="side"]) > [data-sec="upnext"] { grid-column: 1; grid-row: 5; }
  :host([layout="desktop"]) #content:has(> [data-sec="side"]) > [data-sec="side"] { grid-column: 2; grid-row: 2 / 7; }
  :host([layout="desktop"]) #content:has(> [data-sec="side"]) > [data-sec="foot"] { grid-column: 1 / -1; grid-row: 7; }
}
`;
