// CSS for the Home tab: header, room headings, device tiles,
// scenes, the folded section cards (rooms, Modes, System) and the remote sheet.
// Loaded after the other style modules, so rules here win. Use the --sol-* variables and utility
// classes from styles.js (.c-<colour> sets --stk); font sizes in px are scaled like the rest.
// Device controls (brightness, colour, climate, covers, fans, media) open Home Assistant's own
// more-info dialog, not a Sol sheet, so they are not styled here.

export const STYLES_HOME = `
/* An offline tile or room uses --home-off-bg, --home-off-text and --home-off-line (the token
   blocks in styles.js). */

/* Header (the Plan and Progress pattern): "Home" with the small mascot, the date at the
   right (.hdate in styles.js), then the activity, bell and refresh buttons (and Home Assistant's
   menu at the far left on phones). The parts come from _topbar via _homeTitle;
   .topbar steps aside. */
.home-head { display: flex; align-items: center; gap: 8px; min-height: 44px; margin: 0 0 12px; }
/* The title gives way to the round buttons at large text: it stops growing at 38px and
   can shrink (ellipsis) rather than squeeze the buttons. Unscaled form (min()) on purpose. */
.home-head h1 { flex: 0 1 auto; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: min(calc(30px * var(--u, 1)), 38px); line-height: 1.25; }
/* Under 360px (320 is an iPhone in zoomed display) the menu, "Home" and three 44px buttons only
   just fit: the mascot and the date (squeezed to a sliver or nothing there anyway) leave the row
   so their gaps go too, the gaps tighten to 6px and the title stops at 34px, so "Home" stays
   whole up to the largest text size. */
@media (max-width: 359px) {
  .home-head { gap: 6px; }
  .home-head > .mascot, .home-head > .hdate { display: none; }
  .home-head h1 { font-size: min(calc(30px * var(--u, 1)), 34px); }
}
.home-head .topbar { display: contents; }
.home-head .topbar > .spacer { display: none; }
.home-head .topbar > [data-act="menu"] { order: -1; }
.home-head + .banner { margin-top: 0; }
/* Last night (mornings only). */
.night { margin-top: 12px; padding: 10px 14px 12px; }
.night .eyebrow { font-size: 12px; margin-bottom: 6px; }
.night .nl { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 14px; font-weight: 700; }
.night .nl span { display: inline-flex; align-items: center; gap: 5px; }
/* The facts sit over an invisible copy of the longest facts the card can hold, so
   the card is that tall from its first paint (placeholder) and never changes size in a visit. */
.night .nl-box { display: grid; }
.night .nl-box > .nl { grid-area: 1 / 1; align-content: flex-start; }
.night .nl-size { visibility: hidden; }
.night .nph { color: var(--sol-muted); }
.night ha-icon { --mdc-icon-size: 16px; color: var(--sol-accent-ink); }

/* An open room (or Modes): the name in the display font with its chevron, the temperature under
   it (a button: its history), and the outlined "Turn off" pill at the right. */
.roomhead { display: flex; align-items: center; gap: 12px; min-height: 44px; margin: 18px 0 0; }
.rh-main { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; }
.roomhead h2 { display: block; max-width: 100%; margin: 0; font-size: 24px; line-height: 26px; font-weight: 700; }
.roomhead .foldbtn { max-width: 100%; margin: -9px 0; gap: 4px; }
.roomhead .foldbtn .ft { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.roomhead .foldbtn .chev { color: var(--sol-text); }
.roomhead .temp { position: relative; max-width: 100%; text-align: left; font-family: var(--sol-font-body); font-size: 13px; font-weight: 800; line-height: 16px; color: var(--sol-muted); }
/* A 44px hit area for the small temperature line, mostly below it (the name sits above). The
   tiles start 12px under the heading and would cut it to about 37px, so the line keeps 8px of
   room under it. */
/* The button's own box is that area now (it was a 16 px line with the area on ::after,
   which a measure of the control could not see): the same 44 px, in the same place, and the
   heading keeps its height (8 px up, 12 px down, taken back by the margins). */
.roomhead .temp { box-sizing: border-box; min-height: 44px; padding: 8px 8px 20px; margin: -8px -8px -12px; max-width: calc(100% + 16px); }
/* One line whatever the reading says, so the heading never changes height. The text is
   clipped inside .tt, not the button, so the button's 44px hit area (::after) still works. */
.roomhead .temp { display: inline-flex; }
.roomhead .temp .tt { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.roomhead .temp.off { color: var(--home-off-text); }
/* One width for the visit. The hidden sizer (.tw: the longest reading, its arrow's place
   kept) and the reading (.tv) share one grid cell, so "–" and "71°F ↗ · 42%" make the same box. */
.roomhead .temp .tt.tsized { display: inline-grid; grid-template-columns: minmax(0, 1fr); }
.roomhead .temp .tsized > .tw, .roomhead .temp .tsized > .tv { grid-area: 1 / 1; min-width: 0; text-align: left; }
.roomhead .temp .tsized > .tw { visibility: hidden; white-space: nowrap; overflow: hidden; }
.roomhead .temp .tsized > .tv { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.roomhead .temp .tws { display: inline-grid; }
.roomhead .temp .tws > span { grid-area: 1 / 1; }
.roomhead .temp .tw-arrow { display: inline-block; width: 15px; }
.temp .trend { --mdc-icon-size: 14px; margin-left: 1px; vertical-align: -2px; color: var(--sol-muted); }
.roomhead .alloff {
  flex: none; display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 16px 0 12px;
  border-radius: 22px; background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-hard);
  font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; --mdc-icon-size: 18px;
}
/* Nothing on to turn off: the pill keeps its place in a quiet, flat look. */
.roomhead .alloff:disabled { color: var(--sol-muted); border-style: dashed; box-shadow: none; }

/* Device tiles, two to a row. On: a sun sticker with ink text and a dark round badge. Off: a
   plain card. Offline: the well colour, a dashed line, muted text, no shadow. The badge is a
   44 px button with the 34 px circle drawn behind the icon. */
/* Two tiles a row on a phone, three on a wide screen. From text scale 1.3 (the same step as
   Today's grid) home.js adds .one and every tile takes the full width. Below that a tile still
   needs 92px of icon and padding plus 63px times --u of text, measured so a nine-letter name
   ("Television") never breaks inside the word: two columns at the 1.12 step on a 375 wide phone
   and at 1.24 on a 390 wide one, one column at 1.24 on 375. */
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, max(150px, calc(92px + 63px * var(--u, 1)), calc((100% - 24px) / 3))), 1fr)); gap: 12px; margin-top: 12px; }
.tiles.one { grid-template-columns: minmax(0, 1fr); }
.tile {
  position: relative; display: flex; align-items: center; gap: 5px; min-width: 0; min-height: 92px; padding: 10px 10px 10px 5px; width: 100%;
  border-radius: var(--sol-radius); background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-hard);
  text-align: left; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
}
.tile .ic { flex: none; position: relative; isolation: isolate; width: 44px; height: 44px; display: inline-flex; align-items: center; justify-content: center; color: var(--sol-text); --mdc-icon-size: 18px; }
.tile .ic::before { content: ""; position: absolute; inset: 5px; z-index: -1; border-radius: 50%; background: var(--sol-track); border: var(--sol-border); box-sizing: border-box; }
.tile .nm { font-family: var(--sol-font-body); font-size: 15px; font-weight: 800; line-height: 18px; overflow-wrap: break-word; }
.tile .st { font-size: 13px; font-weight: 700; line-height: 16px; color: var(--sol-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tile .assumed { --mdc-icon-size: 14px; color: var(--sol-muted); margin-left: 4px; vertical-align: -1px; }
.tile.on {
  --sol-text: var(--sol-ink); --sol-muted: var(--sol-ink-2); --sol-accent-ink: var(--sol-ink);
  background: var(--sol-sun); color: var(--sol-ink);
}
.tile.on .ic { color: var(--sol-well-text); }
.tile.on .ic::before { background: var(--sol-well); border-color: var(--sol-ink); }
.tile.on .st { color: var(--sol-ink); font-weight: 800; }
.tile.unavailable {
  --sol-text: var(--home-off-text); --sol-muted: var(--home-off-text);
  background: var(--home-off-bg); color: var(--home-off-text); border-style: dashed; border-color: var(--home-off-line); box-shadow: none;
}
.tile.unavailable:active { box-shadow: none; }
.tile.unavailable .ic::before { background: var(--home-off-bg); border: var(--sol-ow) dashed var(--home-off-text); }
.tile.unavailable .st { font-weight: 800; }
/* How far a cover is open, or how bright a light is. */
.tile .pos { height: 8px; margin-top: 5px; border-radius: 4px; background: var(--sol-track); border: 1.5px solid var(--sol-outline); overflow: hidden; }
.tile .pos i { display: block; height: 100%; background: var(--sol-sun); }
.tile .pos.none { visibility: hidden; }
.tile.on .pos { background: var(--sol-sun-2); border-color: var(--sol-ink); }
.tile.on .pos i { background: var(--sol-ink); }
/* A tile that opens a sheet (the remote): a sky badge and a chevron, no on/off look. */
.tile.sheettile .ic { color: var(--sol-ink); }
.tile.sheettile .ic::before { background: var(--sol-sky); }
.tile.sheettile .nm { flex: 1; min-width: 0; }
/* The remote's tile while its device is on: the on look, a dark badge like an on tile. */
.tile.sheettile.on .ic { color: var(--sol-well-text); }
.tile.sheettile.on .ic::before { background: var(--sol-well); border-color: var(--sol-ink); }
.tile.sheettile .go { flex: none; --mdc-icon-size: 20px; color: var(--sol-text); margin-right: -2px; }
/* Pending: the badge's line turns dashed and pulses until Home Assistant answers. */
.tile.pending .ic::before { border-style: dashed; animation: solpulse 0.9s ease-in-out infinite; }
/* A state change while Home is open: a short pop on the badge. */
.tile.flip.on .ic { animation: tileon 0.42s cubic-bezier(0.2, 0.8, 0.2, 1.3); }
.tile.flip:not(.on) .ic { animation: tileoff 0.32s ease-out; }
@keyframes tileon { 0% { transform: scale(0.8); } 60% { transform: scale(1.1); } 100% { transform: none; } }
@keyframes tileoff { 0% { transform: scale(1.06); } 100% { transform: none; } }

/* A room where nothing answers: one dashed line in the offline look. */
.card.offline-card { margin-top: 12px; background: var(--home-off-bg); border-style: dashed; border-color: var(--home-off-line); box-shadow: none; }
.offline { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 10px 16px; text-align: left; color: var(--home-off-text); font-weight: 800; }
.offline .sub { font-size: 13px; font-weight: 700; color: var(--home-off-text); }
/* A line drawn over hidden copies of its other wordings (_renderRoom): as tall as the longest. */
.offline .stk { display: grid; }
.offline .stk > span { grid-area: 1 / 1; }
.offline .stk > span[aria-hidden] { visibility: hidden; }

/* Scenes: one sideways row of sticker pills, each in its own colour. The mask fades the edges to
   transparent, so the page (either theme) shows through. */
h2.hh { margin: 18px 0 8px; font-size: 20px; line-height: 24px; }
.chips.scenes {
  gap: 10px; padding-top: 2px; padding-bottom: 9px;
  -webkit-mask-image: linear-gradient(to right, transparent 0, #000 16px, #000 calc(100% - 32px), transparent 100%);
  mask-image: linear-gradient(to right, transparent 0, #000 16px, #000 calc(100% - 32px), transparent 100%);
}
.chips.scenes .chip {
  min-height: 44px; padding: 0 18px 0 14px; gap: 8px; border-radius: 22px; white-space: nowrap;
  background: var(--stk, var(--sol-surface)); color: var(--sol-ink); border: var(--sol-border); box-shadow: var(--sol-shadow-hard);
  font-family: var(--sol-font-display); font-size: 15px; font-weight: 600;
}
/* The press is STYLES_PRESS; this outranks it, so the collapsed shadow is repeated here. */
.chips.scenes .chip:active { box-shadow: 1px 1px 0 var(--sol-shadow-c); }
.chips.scenes .chip ha-icon { color: inherit; --mdc-icon-size: 18px; }
.chips.scenes .chip.pending { border-style: dashed; }
/* A scene or mode chip whose entity is offline or not loaded yet, in the offline tile look
   (same border width, so the same size). */
.chips.scenes .chip.off { background: var(--home-off-bg); color: var(--home-off-text); border-style: dashed; border-color: var(--home-off-line); box-shadow: none; }
.chips.scenes .modechip.off ha-icon { background: var(--home-off-bg); border-color: var(--home-off-text); border-style: dashed; }
.chips.scenes .chip.done ha-icon { animation: scene-done 0.38s cubic-bezier(0.2, 0.8, 0.2, 1.4); }
@keyframes scene-done { from { transform: scale(0.3); opacity: 0; } }
/* A mode as a chip (focus mode): a plain outlined pill when off, a sun sticker when on; its icon
   sits in a round badge like a tile's. */
.chips.scenes .modechip { padding-left: 6px; background: var(--sol-surface); color: var(--sol-text); }
.chips.scenes .modechip ha-icon { width: 30px; height: 30px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-track); border: 2px solid var(--sol-outline); box-sizing: border-box; --mdc-icon-size: 16px; }
.chips.scenes .modechip.on { --sol-muted: var(--sol-ink-2); background: var(--sol-sun); color: var(--sol-ink); }
.chips.scenes .modechip.on ha-icon { background: var(--sol-well); color: var(--sol-well-text); border-color: var(--sol-ink); }
.chips.scenes .modechip .left { margin-left: -2px; font-family: var(--sol-font-body); font-size: 13px; font-weight: 700; color: var(--sol-muted); font-variant-numeric: tabular-nums; }
/* The time left is drawn over a hidden sizer as wide as the longest it can say, so the chip
   is one width on, off and counting down. */
.chips.scenes .modechip .left { display: inline-grid; }
.chips.scenes .modechip .left > span { grid-area: 1 / 1; text-align: left; }
.chips.scenes .modechip .left .lw { visibility: hidden; }

/* Folded sections (rooms, Modes) and the System row: an outlined card with a round sticker
   badge, the title in the display font, one muted summary line and a chevron (right when closed,
   down when open). */
h2.fc-h { display: block; margin: 10px 0 0; font: inherit; }
.fc { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 7px 14px 7px 10px; text-align: left; color: var(--sol-text); }
.foldcard { background: var(--sol-surface); border: var(--sol-border); border-radius: var(--sol-radius); box-shadow: var(--sol-shadow-hard); }
.fc-badge { flex: none; width: 34px; height: 34px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--stk, var(--sol-sun)); color: var(--sol-ink); border: var(--sol-border); --mdc-icon-size: 18px; }
.fc-badge.off { background: var(--home-off-bg); color: var(--home-off-text); border-style: dashed; border-color: var(--home-off-text); }
.fc-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.fc .ft { font-family: var(--sol-font-display); font-size: 17px; font-weight: 600; line-height: 20px; }
.fc-sub { font-family: var(--sol-font-body); font-size: 13px; font-weight: 700; line-height: 16px; color: var(--sol-muted); overflow-wrap: break-word; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.fc .chev { flex: none; --mdc-icon-size: 22px; color: var(--sol-text); transition: transform 0.2s ease; }
.fc[aria-expanded="false"] .chev { transform: rotate(-90deg); }
.card.system { margin-top: 10px; }
/* The System card draws its own outline, so its row is 5px shorter: 56px in all, like a fold row. */
.system > .fc { min-height: 51px; }
.system > .fc:active { background: var(--sol-surface-2); }
/* One line in every state, so the card never changes height while Home is open; a
   critical problem reads in the warning colour and the rows (a tap) say it in full. */
.system .fc-sub { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.system.crit .fc-sub { color: var(--sol-bad); }

/* The remote sheet: round outlined keys, OK in sun, power in tomato. */
.remote { display: grid; grid-template-columns: repeat(3, 72px); grid-template-rows: repeat(3, 72px) 4px 72px; gap: 12px; justify-content: center; padding: 12px 0 16px; }
.remote .gap { grid-column: 1 / -1; }
.remote button {
  border-radius: 50%; background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-hard);
  display: inline-flex; align-items: center; justify-content: center; --mdc-icon-size: 28px;
}
.remote .ok { background: var(--sol-sun); color: var(--sol-ink); font-family: var(--sol-font-display); font-size: 20px; font-weight: 700; }
.remote .power { background: var(--sol-tomato); color: var(--sol-ink); }
/* Curtain presets under the room's tiles: three equal 44px chips in the scene chips' look, the
   current position as a sun sticker. Offline they keep their place in the offline look. */
.covrow { display: grid; grid-template-columns: 34px repeat(3, minmax(0, 1fr)); align-items: center; gap: 10px; margin-top: 12px; }
.covrow .cv-ic { width: 34px; height: 34px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-track); color: var(--sol-text); border: var(--sol-border); box-sizing: border-box; --mdc-icon-size: 18px; }
.covrow.off .cv-ic { background: var(--home-off-bg); color: var(--home-off-text); border-style: dashed; border-color: var(--home-off-text); }
.covrow .chip {
  justify-content: center; min-width: 0; padding: 0 6px; border-radius: 22px; color: var(--sol-text); box-shadow: var(--sol-shadow-hard);
  font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.covrow .chip:active { box-shadow: 1px 1px 0 var(--sol-shadow-c); }
/* "Closed" still fits at 320px and the largest text. */
@media (max-width: 359px) { .covrow { gap: 8px; } .covrow .chip { padding: 0 2px; } }
.covrow .chip.on { background: var(--sol-sun); color: var(--sol-ink); }
.covrow .chip.pending { border-style: dashed; }
.covrow .chip:disabled { background: var(--home-off-bg); color: var(--home-off-text); border-style: dashed; border-color: var(--home-off-line); box-shadow: none; }

/* Travel mode (panel/travel.js): the banner with its control, and one row with the door and the
   bedroom, two equal halves of one card. */
button.banner:has(> .tvmain) { width: 100%; text-align: left; background: linear-gradient(var(--sol-accent-soft), var(--sol-accent-soft)), var(--sol-surface); }
form[data-form="travel"] .field input { min-height: 24px; padding: 0; border-radius: 7px; }
.tvmain { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.tvmain .sub { font-size: 14px; font-weight: 700; color: var(--sol-muted); }
.tvstat { display: flex; margin-top: 14px; }
.tvcell { flex: 1 1 0; min-width: 0; min-height: 64px; display: flex; align-items: center; gap: 10px; padding: 10px 14px; text-align: left; color: var(--sol-text); }
.tvcell + .tvcell { border-left: 2px solid var(--sol-line); }
.tvcell ha-icon { flex: none; --mdc-icon-size: 24px; }
.tvcell b { font-size: 18px; font-weight: 800; }

/* Desktop. Rooms and Modes fill two columns of a
   three-column grid (an open one spans both, a folded one takes one), and the banner, Last night,
   Scenes, System and the hint are one side column (section "hside", panel/home.js). All under
   :host([layout="desktop"]), so the phone is untouched. */
:host([layout="desktop"]) #content:has(> [data-sec="hside"]) { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)) clamp(240px, 27%, 320px); column-gap: 12px; align-items: start; align-content: start; container-type: inline-size; }
:host([layout="desktop"]) #content:has(> [data-sec="hside"]) > [data-sec] { grid-column: span 12; min-width: 0; }
:host([layout="desktop"]) #content:has(> [data-sec="hside"]) > [data-sec]:empty { display: none; }
:host([layout="desktop"]) #content:has(> [data-sec="hside"]) > [data-sec="head"] { grid-column: 1 / -1; }
:host([layout="desktop"]) #content:has(> [data-sec="hside"]) > [data-sec="hside"] { grid-column: 13; grid-row: 2 / span 30; margin-left: 8px; }
/* The 12 tracks give the tile grid its columns: four tiles of three tracks, three of four, two of
   six. A folded room or Modes is two tiles wide at four columns, the full width at three and one
   tile wide at two, so it always lines up with the tiles above it. */
:host([layout="desktop"]) .tiles:not(.one) { grid-template-columns: repeat(4, minmax(0, 1fr)); }
:host([layout="desktop"]) #content:has(> [data-sec="hside"]) > [data-sec="modes"]:not(:has(.tiles)), :host([layout="desktop"]) #content:has(> [data-sec="hside"]) > [data-sec^="room-"]:not(:has(.tiles, .offline-card)) { grid-column: span 6; }
@container (max-width: 1099px) {
  :host([layout="desktop"]) .tiles:not(.one) { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  :host([layout="desktop"]) #content:has(> [data-sec="hside"]) > [data-sec="modes"]:not(:has(.tiles)), :host([layout="desktop"]) #content:has(> [data-sec="hside"]) > [data-sec^="room-"]:not(:has(.tiles, .offline-card)) { grid-column: span 12; }
}
@container (max-width: 839px) {
  :host([layout="desktop"]) .tiles:not(.one) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  :host([layout="desktop"]) #content:has(> [data-sec="hside"]) > [data-sec="modes"]:not(:has(.tiles)), :host([layout="desktop"]) #content:has(> [data-sec="hside"]) > [data-sec^="room-"]:not(:has(.tiles, .offline-card)) { grid-column: span 6; }
}
:host([layout="desktop"]) .tile { transition: transform var(--sol-dur-fast) ease, box-shadow var(--sol-dur-fast) ease; }
@media (hover: hover) { :host([layout="desktop"]) .tile:hover:not(.unavailable) { transform: translate(-1px, -2px); box-shadow: 4px 6px 0 var(--sol-shadow-c); } }
:host([layout="desktop"]) .tile:active { transform: translate(1px, 2px); box-shadow: 1px 1px 0 var(--sol-shadow-c); }
@media (hover: hover) { :host([layout="desktop"]) .foldcard:hover { background: var(--sol-surface-2); } }
/* The side column: Scenes wrap instead of scrolling sideways. */
:host([layout="desktop"]) [data-sec="hside"] > .banner { margin: 12px 0 0; }
:host([layout="desktop"]) [data-sec="hside"] > .night { margin-top: 18px; }
:host([layout="desktop"]) [data-sec="hside"] > h2.hh:first-child, :host([layout="desktop"]) [data-sec="hside"] > .banner + h2.hh, :host([layout="desktop"]) [data-sec="hside"] > .night + h2.hh { margin-top: 18px; }
:host([layout="desktop"]) .chips.scenes { flex-wrap: wrap; overflow: visible; margin: 0; padding: 2px 0 9px; -webkit-mask-image: none; mask-image: none; }
@media (hover: hover) { :host([layout="desktop"]) .chips.scenes .chip:hover { transform: translate(-1px, -2px); box-shadow: 4px 6px 0 var(--sol-shadow-c); } }
:host([layout="desktop"]) [data-sec="hside"] > .card.system { margin-top: 18px; }
:host([layout="desktop"]) [data-sec="hside"] > .hint { margin: 14px 2px 0; }

@media (prefers-reduced-motion: reduce) {
  .fc .chev { transition: none; }
  .tile.flip .ic, .tile.pending .ic::before, .chips.scenes .chip.done ha-icon { animation: none; }
}
`;
