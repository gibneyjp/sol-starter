const STYLES_RAW = `
/* Sticker Book look. Light by day, "Starry night" dark at night (panel/index.js sets the
   dark attribute from the sun, logic.js themeFromSun). Every colour lives in the two token blocks
   below; rules use the variables only.

   TOKENS for screen styles
   Page and surfaces
     --sol-page-base      solid page colour (host, overscroll)
     --sol-page-bg        the page background layers (dark: gradient, stars, sparkles, shooting
                          star), painted on .scroller only, never on cards, sheets or the tab bar
     --sol-bg             sheets, the chat composer, anything that sits on the page as its "floor"
     --sol-surface        cards and outlined buttons (white / midnight blue)
     --sol-surface-2      soft fill: inset rows, tracks, inputs, unselected chips (= --sol-soft)
     --sol-soft, --sol-track   soft fill and bar tracks (#fff8e6 / #efe6d2 light, #354c8e dark)
     --sol-well, --sol-well-text   a chip or well sitting ON a bright sticker (white / #0a1228)
     --sol-stamp          the grade stamp's paper (white / cream), ink text in both themes
   Lines and depth
     --sol-outline        ink (light) / cream (dark); --sol-ow outline width 2.5px
     --sol-border         shorthand: 2.5px solid outline. Use it on every card, button, chip.
     --sol-line           dashed dividers inside cards (use with --sol-dash: 2px dashed line)
     --sol-shadow-hard    2px 3px 0, no blur (cards, buttons); --sol-shadow-sm 1px 2px 0 (chips)
     --sol-shadow         drop-in for old rules that have no border: draws the outline AND the
                          hard shadow outside the box. New rules: border + --sol-shadow-hard.
   Text
     --sol-text, --sol-muted   body and secondary text on page and surfaces
     --sol-muted-on-soft secondary text on a --sol-soft band (Plan's group labels): the muted
                          colour by day, a brighter blue-grey at night so small text passes AA
     --sol-ink, --sol-ink-2    text on a bright sticker, same in both themes
   Stickers (same in both themes): --sol-sun --sol-tomato --sol-sky --sol-mint --sol-grape
     --sol-pink, each with a candy-stripe partner --sol-sun-2 ... --sol-pink-2 (lighter by day,
     deeper by night)
   Type: --sol-font-display (Fredoka stack: headings, numbers, labels), --sol-font-body (Nunito)
   Radii: --sol-radius 18px (cards, tiles), --sol-radius-lg 24px (hero, sheets),
     --sol-radius-sm 10px (wells, inputs), --sol-radius-pill 999px (buttons, chips)
   Focus ring: --sol-focus (amber by day, sun at night; ink inside a sticker)
   Home offline tile or room: --home-off-bg, --home-off-text, --home-off-line
   Scrim: --sol-scrim

   OLD SEMANTIC NAMES, remapped (kept so nothing breaks)
     name                 light                    dark            meant for
     --sol-accent         sun                      sun             fills (primary button, +)
     --sol-accent-soft    pale sun #ffe9a3         sun 20%         tinted backgrounds
     --sol-accent-ink     amber #8a5300            sun             accent as TEXT or icon
     --sol-on-fill        ink                      ink             text on --sol-accent
     --sol-good           green #1f7a4a            mint            text (fills: use --sol-mint)
     --sol-warn           amber #8a5300            sun             text (fills: --sol-sun)
     --sol-bad            brick #b83a1e            tomato          text (fills: --sol-tomato)
     --sol-blue           blue #1e5fa8             sky             text (fills: --sol-sky)
     --sol-on-status      white                    ink             text on good/bad/blue fills
     --sol-ring-habits    mint     --sol-ring-routine  sky     --sol-ring-food  sun
     --sol-macro-protein  sky      --sol-macro-carbs   grape   --sol-macro-fiber mint
     --sol-on             sun (a light or switch that is on)
   By day the text colours (good, warn, bad, blue, accent-ink) are dark versions so they pass 4.5:1
   on white and butter; at night they are the stickers themselves. For a FILL use the sticker.

   UTILITY CLASSES (shared, defined below in this file)
     .c-sun .c-tomato .c-sky .c-mint .c-grape .c-pink   pick a sticker colour (sets --stk, --stk-2);
                          default is sun. Combine with one of:
     .sticker             bright fill, ink text, outline, hard shadow. Inside it the text tokens
                          (--sol-text, --sol-muted, --sol-line, --sol-accent-ink) switch to ink,
                          so nested rows and muted text stay readable.
     .well                a chip or box sitting on a sticker (white / navy, ink outline)
     .strip               a section header strip at the top of a .card (bright fill, outline
                          under it, Fredoka 20px title)
     .stamp               a tilted round stamp (grade); put the text in a child span for the
                          dashed inner ring: <span class="stamp"><span>B+</span></span>
     .tilt                tilt any chip -4deg (streak stamps)
     .candy               on a .progress / bar track: the fill gets the candy stripes of --stk
     .bubble              the mascot's speech bubble (surface, outline, tail at top left)
     .mascot              wrapper for solMascot() (art.js)
     .count-pill          small round count badge next to a heading
*/
:host {
  /* The Plan sub-bar's height above the main bar (styles below): page and toast clearance. */
  --subbar-h: 82px;
  --sol-ink: #1f1a14;
  --sol-ink-2: #3d3529;
  --sol-ink-line: rgba(31, 26, 20, 0.3);
  --sol-sun: #ffc93c;
  --sol-tomato: #ff8a6b;
  --sol-sky: #8fd0ff;
  --sol-mint: #7fe0b0;
  --sol-grape: #c4b0ff;
  --sol-pink: #ffb3d1;
  --sol-sun-2: #ffdb7a;
  --sol-tomato-2: #ffb39f;
  --sol-sky-2: #b8e2ff;
  --sol-mint-2: #aaeccb;
  --sol-grape-2: #dccfff;
  --sol-pink-2: #ffd3e4;
  --sol-page-base: #fff1c9;
  --sol-page-bg: #fff1c9;
  --sol-page-attach: scroll;
  --sol-bg: #fff1c9;
  --sol-surface: #ffffff;
  --sol-soft: #fff8e6;
  --sol-track: #efe6d2;
  --sol-surface-2: var(--sol-soft);
  --sol-well: #ffffff;
  --sol-well-text: #1f1a14;
  --sol-stamp: #ffffff;
  --sol-outline: #1f1a14;
  --sol-ow: 2.5px;
  --sol-shadow-c: #1f1a14;
  --sol-line: rgba(31, 26, 20, 0.25);
  --sol-text: #1f1a14;
  --sol-muted: #5a4f41;
  --sol-muted-on-soft: var(--sol-muted);
  --sol-accent: var(--sol-sun);
  --sol-accent-soft: #ffe9a3;
  --sol-accent-ink: #8a5300;
  --sol-focus: #8a5300;
  --sol-good: #1f7a4a;
  --sol-warn: #8a5300;
  --sol-bad: #b83a1e;
  --sol-blue: #1e5fa8;
  --sol-on-status: #ffffff;
  --sol-scrim: rgba(31, 26, 20, 0.45);
  --sol-ring-habits: var(--sol-mint);
  --sol-ring-routine: var(--sol-sky);
  --sol-ring-food: var(--sol-sun);
  --sol-on: var(--sol-sun);
  --sol-macro-protein: var(--sol-sky);
  --sol-macro-carbs: var(--sol-grape);
  --sol-macro-fiber: var(--sol-mint);
  --sol-on-fill: var(--sol-ink);
  --home-off-bg: var(--sol-track);
  --home-off-text: var(--sol-muted);
  --home-off-line: var(--sol-outline);
  --sol-border: var(--sol-ow) solid var(--sol-outline);
  --sol-dash: 2px dashed var(--sol-line);
  --sol-shadow-hard: 2px 3px 0 var(--sol-shadow-c);
  --sol-shadow-sm: 1px 2px 0 var(--sol-shadow-c);
  --sol-shadow: 0 0 0 var(--sol-ow) var(--sol-outline), 2px 3px 0 var(--sol-ow) var(--sol-shadow-c);
  --sol-font-display: "Fredoka", ui-rounded, "SF Pro Rounded", system-ui, -apple-system, sans-serif;
  --sol-font-body: "Nunito", ui-rounded, "SF Pro Rounded", system-ui, -apple-system, sans-serif;
  --sol-radius: 18px;
  --sol-radius-lg: 24px;
  --sol-radius-sm: 10px;
  --sol-radius-pill: 999px;
  /* Motion: one set of curves and lengths for the whole app (transform and opacity only). */
  --sol-ease-out: cubic-bezier(0.2, 0.8, 0.2, 1);
  --sol-ease-spring: cubic-bezier(0.32, 0.72, 0, 1);
  --sol-ease-pop: cubic-bezier(0.34, 1.56, 0.64, 1);
  --sol-dur-fast: 150ms;
  --sol-dur: 240ms;
  --sol-dur-slow: 340ms;
  display: block;
  height: 100%;
  background: var(--sol-page-base);
  color: var(--sol-text);
  font-family: var(--sol-font-body);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  -webkit-font-smoothing: antialiased;
  -webkit-tap-highlight-color: transparent;
  color-scheme: light;
}
/* Starry night. The page layers are stars, two sparkles, one shooting star at the top right in the open
   strip above the header, and the sky gradient. They scroll with the content; the sky
   gradient (last layer) stays put so a long page never stretches it. */
:host([dark]) {
  --sol-sun-2: #d9a01a;
  --sol-tomato-2: #e0664a;
  --sol-sky-2: #4fa8e0;
  --sol-mint-2: #3fb880;
  --sol-grape-2: #9f86e8;
  --sol-pink-2: #e889ad;
  --sol-page-base: #070b1e;
  --sol-page-bg: url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2264%22 height=%2230%22 viewBox=%220 0 64 30%22%3E%3Cdefs%3E%3ClinearGradient id=%22t%22 x1=%220%22 y1=%220%22 x2=%221%22 y2=%220%22%3E%3Cstop offset=%220%22 stop-color=%22%23fff1c9%22 stop-opacity=%220%22/%3E%3Cstop offset=%221%22 stop-color=%22%23fff1c9%22 stop-opacity=%220.85%22/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d=%22M2 2L56 25%22 stroke=%22url(%23t)%22 stroke-width=%222%22 stroke-linecap=%22round%22/%3E%3Ccircle cx=%2257%22 cy=%2225.5%22 r=%222.4%22 fill=%22%23ffc93c%22/%3E%3C/svg%3E') right 14px top calc(env(safe-area-inset-top, 0px) + 8px) / 64px 30px no-repeat, url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22181%22 height=%22193%22 viewBox=%220 0 181 193%22%3E%3Cpath d=%22M104 122Q104.96 127.04 110 128Q104.96 128.96 104 134Q103.04 128.96 98 128Q103.04 127.04 104 122Z%22 fill=%22%23ffc93c%22 opacity=%221%22/%3E%3C/svg%3E') 0 0 / 181px 193px, url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22223%22 height=%22167%22 viewBox=%220 0 223 167%22%3E%3Cpath d=%22M151 94.5Q151.72 98.28 155.5 99Q151.72 99.72 151 103.5Q150.28 99.72 146.5 99Q150.28 98.28 151 94.5Z%22 fill=%22%23fff1c9%22 opacity=%220.9%22/%3E%3C/svg%3E') 0 0 / 223px 167px, url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22390%22 height=%22330%22 viewBox=%220 0 390 330%22%3E%3Ccircle cx=%2223%22 cy=%2262%22 r=%221%22 fill=%22%23ffc93c%22 opacity=%220.85%22/%3E%3Ccircle cx=%2271%22 cy=%22140%22 r=%220.8%22 fill=%22%23fff1c9%22 opacity=%220.6%22/%3E%3Ccircle cx=%22118%22 cy=%2284%22 r=%221%22 fill=%22%23fff1c9%22 opacity=%220.85%22/%3E%3Ccircle cx=%22164%22 cy=%22196%22 r=%220.8%22 fill=%22%23ffc93c%22 opacity=%220.6%22/%3E%3Ccircle cx=%22209%22 cy=%2222%22 r=%220.9%22 fill=%22%23fff1c9%22 opacity=%220.85%22/%3E%3Ccircle cx=%22251%22 cy=%22120%22 r=%221%22 fill=%22%23fff1c9%22 opacity=%220.85%22/%3E%3Ccircle cx=%22297%22 cy=%22233%22 r=%220.8%22 fill=%22%23ffc93c%22 opacity=%220.6%22/%3E%3Ccircle cx=%22338%22 cy=%2274%22 r=%221%22 fill=%22%23fff1c9%22 opacity=%220.85%22/%3E%3Ccircle cx=%22372%22 cy=%22168%22 r=%220.9%22 fill=%22%23fff1c9%22 opacity=%220.85%22/%3E%3Ccircle cx=%2247%22 cy=%22262%22 r=%220.8%22 fill=%22%23ffc93c%22 opacity=%220.6%22/%3E%3Ccircle cx=%22190%22 cy=%22306%22 r=%220.8%22 fill=%22%23fff1c9%22 opacity=%220.6%22/%3E%3Ccircle cx=%22318%22 cy=%22310%22 r=%220.7%22 fill=%22%23fff1c9%22 opacity=%220.6%22/%3E%3Ccircle cx=%2296%22 cy=%22222%22 r=%220.7%22 fill=%22%23ffc93c%22 opacity=%220.6%22/%3E%3Ccircle cx=%22300%22 cy=%2258%22 r=%220.7%22 fill=%22%23fff1c9%22 opacity=%220.6%22/%3E%3C/svg%3E') 0 0 / 390px 330px no-repeat, radial-gradient(circle at 64px 58px, #fff1c9 0 1.4px, transparent 2.0px) 0 0 / 239px 211px, radial-gradient(circle at 12px 140px, rgba(255,201,60,0.9) 0 1.3px, transparent 1.9px) 0 0 / 271px 229px, radial-gradient(circle at 130px 80px, rgba(255,241,201,0.8) 0 1.25px, transparent 1.9px) 0 0 / 197px 251px, radial-gradient(circle at 37px 52px, #fff1c9 0 1px, transparent 1.6px) 0 0 / 157px 131px, radial-gradient(circle at 98px 17px, #ffc93c 0 1px, transparent 1.6px) 0 0 / 131px 173px, radial-gradient(circle at 141px 96px, rgba(255,241,201,0.55) 0 0.8px, transparent 1.4px) 0 0 / 191px 149px, radial-gradient(circle at 21px 120px, rgba(255,241,201,0.45) 0 0.7px, transparent 1.3px) 0 0 / 113px 167px, radial-gradient(circle at 170px 60px, rgba(255,201,60,0.6) 0 0.8px, transparent 1.4px) 0 0 / 211px 197px, linear-gradient(180deg, #070b1e 0%, #080e22 18%, #0a1228 42%, #0f1a3a 68%, #14224f 100%);
  --sol-page-attach: local, local, local, local, local, local, local, local, local, local, local, local, scroll;
  --sol-bg: #0a1228;
  --sol-surface: #24376f;
  --sol-soft: #354c8e;
  --sol-track: #354c8e;
  --sol-well: #0a1228;
  --sol-well-text: #fff1c9;
  --sol-stamp: #fff1c9;
  --sol-outline: #fff1c9;
  --sol-shadow-c: #050914;
  --sol-line: rgba(255, 241, 201, 0.25);
  --sol-text: #fff1c9;
  --sol-muted: #b3bfdc;
  --sol-muted-on-soft: #cdd6ec;
  --sol-accent-soft: rgba(255, 201, 60, 0.2);
  --sol-accent-ink: var(--sol-sun);
  --sol-focus: var(--sol-sun);
  --sol-good: var(--sol-mint);
  --sol-warn: var(--sol-sun);
  --sol-bad: var(--sol-tomato);
  --sol-blue: var(--sol-sky);
  --sol-on-status: var(--sol-ink);
  --sol-scrim: rgba(3, 6, 16, 0.62);
  --home-off-bg: var(--sol-well);
  --home-off-text: #7a8bb3;
  --home-off-line: rgba(255, 241, 201, 0.4);
  color-scheme: dark;
}
* { box-sizing: border-box; }
/* Layout rules like .field { display: flex } would otherwise override the hidden attribute. */
[hidden] { display: none !important; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
input, select { font: inherit; color: inherit; }
/* iOS zooms the whole app when a field under 16px takes focus (and inside the Home Assistant
   app the zoom sticks). Every field is at least 16px at every text size: max(...) values are
   left alone by scaleFonts, so they hold at --u 0.85 too. Area rules set their own max(). */
input:not([type="checkbox"]):not([type="radio"]):not([type="range"]), select, textarea { font-size: max(16px, 1em); }
ha-icon { --mdc-icon-size: 22px; display: inline-flex; }
.app { display: flex; flex-direction: column; height: 100%; height: 100dvh; }
.scroller {
  background: var(--sol-page-bg); background-attachment: var(--sol-page-attach);
  flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch;
  /* A drag that reaches the page's end must not carry on into Home Assistant's
     own document (scroll chaining): once that outer page has moved, later drags scroll it instead
     of this one until the app is reopened. contain keeps the bounce (pull to refresh reads it). */
  overscroll-behavior-y: contain;
  /* --ptr-gap: the pull-to-refresh hold moves the page down 46px (.ptr-hold below); the bottom
     padding grows by as much so the last row still clears the bars meanwhile. */
  --ptr-gap: 0px;
  padding: calc(env(safe-area-inset-top, 0px) + 8px) 16px calc(96px + var(--ptr-gap) + var(--toast-pad, 0px) + var(--dock-pad, 0px) + env(safe-area-inset-bottom, 0px));
}
/* Night: a strip of open sky above every header holds the shooting star (the first --sol-page-bg
   layer, top right). No header has a 64 x 30 gap of its own on a phone (Plan and Progress fill
   their row; Today's and Home's gaps depend on the text), so the headers start 34px lower. */
:host([dark]) .scroller { padding-top: calc(env(safe-area-inset-top, 0px) + 42px); }
/* Sideways drags on the page are the tab swipe's (panel/nav.js); scrollers inside keep their own
   panning. The page is always at least 1 px taller than the screen, so even a short tab
   rubber-bands at the top on iOS, which is what pull to refresh reads. */
.wrap { max-width: 720px; margin: 0 auto; touch-action: pan-y; min-height: calc(100% + 1px); }
[data-hswipe] { touch-action: pan-y; }
/* Status-bar shield: the strip under the clock and Dynamic Island is always solid page
   colour, so nothing scrolls under them before the compact title bar appears (it sits above). */
.app::before { content: ""; position: fixed; top: 0; left: 0; right: 0; height: env(safe-area-inset-top, 0px); background: var(--sol-page-base); z-index: 4; pointer-events: none; }
.topbar { display: flex; align-items: center; gap: 8px; min-height: 44px; }
.topbar .spacer { flex: 1; }
/* Tab pages (panel/nav.js _tabNav, drawn by _topbar): on every page under a
   dashboard (Plan's, Manage's and Progress's pages) one Back row above the title row: Back at the
   left, naming where it goes, the page's one action at the right. Always 44 px tall, whatever the
   page is, so the title row under it is in the same place on every page. In the one-row screen
   headers (.plan-head, .progress-head) it is taken out of the row and placed above it. 10 px
   under it: the bell's count badge rises 8 px above the bell, under the action's corner. */
.tb-nav { display: flex; align-items: center; justify-content: space-between; gap: 8px; height: 44px; margin: 0 0 10px -8px; }
.tb-nav .tb-back { padding-right: 10px; }
.tb-nav .tb-back span { max-width: 44vw; }
.tb-nav .tb-back:active { opacity: 0.55; }
:is(.plan-head, .progress-head, .home-head):has(> .tb-nav) { position: relative; margin-top: 54px; }
:is(.plan-head, .progress-head, .home-head) > .tb-nav { position: absolute; left: -8px; right: 0; bottom: 100%; margin: 0 0 10px; }
/* Plan's Today page: its header wraps (styles-today.js .today-head), so the row is its first line. */
.today-head > .tb-nav { order: -4; flex: 0 0 calc(100% + 8px); }
/* flex: none: in the flex screen headers (.home-head, .plan-head, .progress-head) a round button
   never squeezes into an oval at large text; the date and title give way instead. */
.iconbtn { flex: none; width: 44px; height: 44px; border-radius: 22px; display: inline-flex; align-items: center; justify-content: center; color: var(--sol-muted); }
/* Header buttons are round stickers (surface, outline, hard shadow). */
.topbar .iconbtn { background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-hard); }
.topbar .iconbtn:active { background: var(--sol-surface); } /* the press itself: STYLES_PRESS */
.iconbtn:active { background: var(--sol-line); }
.eyebrow { font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase; color: var(--sol-muted); }
h1 { font-family: var(--sol-font-display); font-size: 30px; line-height: 1.15; font-weight: 700; letter-spacing: 0; margin: 2px 0 12px; }
h2, h3, .sheet h3, .countdown, .big, .stat3 .v { font-family: var(--sol-font-display); }
h2 { font-size: 20px; font-weight: 700; letter-spacing: 0; margin: 22px 4px 8px; display: flex; align-items: baseline; gap: 8px; }
h2 .count { font-family: var(--sol-font-body); font-size: 14px; font-weight: 700; color: var(--sol-muted); }
h2 .link { margin: -12px -8px -12px auto; padding: 0 8px; min-width: 44px; min-height: 44px; display: inline-flex; align-items: center; justify-content: flex-end; font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; color: var(--sol-text); }
.card { background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); border-radius: var(--sol-radius); box-shadow: var(--sol-shadow-hard); overflow: hidden; }
.pad { padding: 16px; }
.list > * + * { border-top: var(--sol-dash); }
.row { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 10px 16px; width: 100%; text-align: left; }
.row .main { flex: 1; min-width: 0; }
.row .title { font-size: 16px; font-weight: 800; line-height: 1.25; }
.row .sub { font-size: 13px; font-weight: 700; color: var(--sol-muted); margin-top: 2px; }
/* A row's meta line (rows.js metaLine): the parts wrap as units and each draws its dot in its
   own left padding. The line box starts that padding's width left of the visible edge and is
   clipped there, so the dot of a part that starts a line is hidden: no dot ever starts or ends
   a line. */
.row .sub.metaline { overflow-x: clip; }
.metaline > .meta { display: flex; flex-wrap: wrap; align-items: baseline; margin-left: -0.85em; }
.metaline .mp { position: relative; min-width: 0; padding-left: 0.85em; }
.metaline .mp::before { content: "·"; position: absolute; left: 0.27em; }
.row .trail { color: var(--sol-muted); font-size: 15px; display: flex; align-items: center; gap: 4px; }
.done .title { color: var(--sol-muted); text-decoration: line-through; }
.check {
  flex: none; width: 28px; height: 28px; border-radius: 50%; border: var(--sol-border); background: var(--sol-soft);
  display: inline-flex; align-items: center; justify-content: center; color: var(--sol-ink);
}
.check.on { background: var(--sol-mint); border-color: var(--sol-outline); }
.check.min { background: var(--sol-sky); border-color: var(--sol-outline); }
.check.skip { border-style: dashed; }
.check ha-icon { --mdc-icon-size: 18px; }
.hit { min-width: 44px; min-height: 44px; display: inline-flex; align-items: center; justify-content: center; margin: -8px; }
.pill { display: inline-flex; align-items: center; gap: 6px; padding: 6px 14px; border-radius: var(--sol-radius-pill); background: var(--sol-surface); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); font-size: 15px; font-weight: 800; min-height: 44px; }
.pill.accent { background: var(--sol-sun); color: var(--sol-ink); }
.pill.bad { background: var(--sol-tomato); color: var(--sol-ink); }
.pills { display: flex; gap: 8px; overflow-x: auto; margin-left: -16px; margin-right: -16px; padding: 2px 16px 6px; scrollbar-width: none; }
.pills::-webkit-scrollbar { display: none; }
.pills .pill { flex: none; white-space: nowrap; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 4px; margin-right: 6px; }
.tone-good { background: var(--sol-mint); color: var(--sol-ink); }
.tone-warn { background: var(--sol-sun); color: var(--sol-ink); }
.tone-bad { background: var(--sol-tomato); color: var(--sol-ink); }
.tone-muted { background: var(--sol-soft); color: var(--sol-muted); }
.progress { --stk: var(--sol-sky); --stk-2: var(--sol-sky-2); height: 16px; border-radius: 8px; background: var(--sol-track); border: var(--sol-border); overflow: hidden; }
.progress > i { display: block; height: 100%; background: repeating-linear-gradient(135deg, var(--stk) 0 8px, var(--stk-2) 8px 16px); border-right: var(--sol-border); }
.progress > i[style*="width:0%"] { border-right: 0; }
.banner { display: flex; gap: 12px; align-items: center; padding: 12px 16px; border-radius: var(--sol-radius); background: var(--sol-accent-soft); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-hard); margin-bottom: 12px; width: 100%; text-align: left; font-weight: 700; }
.banner ha-icon { color: var(--sol-accent-ink); }
.banner.error { background: var(--sol-tomato); color: var(--sol-ink); --sol-muted: var(--sol-ink-2); }
.banner.error ha-icon { color: var(--sol-ink); }
.empty { padding: 16px; color: var(--sol-muted); font-size: 15px; font-weight: 700; text-align: left; }
.card.empty { margin-top: 12px; border-style: dashed; box-shadow: none; }
/* A page's whole-screen state (empty, failed): an icon, one bold line, one plain line and, when
   failed, Try again. Needs attention and Today's activity. */
.card.empty.pgstate { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 28px 16px; text-align: center; }
.pgstate ha-icon { --mdc-icon-size: 40px; color: var(--sol-muted); }
.pgstate b { font-family: var(--sol-font-display); font-size: 18px; font-weight: 600; color: var(--sol-text); }
.pgstate .btn.small { margin-top: 10px; }
/* A real completion ("No open tasks. Nice."): the mascot beside a tilted mint bubble (rows.js
   _doneSticker). Neutral empties keep the dashed .card.empty. */
.donesticker { display: flex; align-items: center; gap: 10px; padding: 14px 16px; }
.donesticker .bubble { transform: rotate(-3deg); }
.donesticker .bubble::before { left: -7px; top: 50%; margin-top: -6px; border-top: 0; border-right: 0; border-bottom: var(--sol-border); transform: rotate(45deg); }
h2 + .card.empty { margin-top: 0; }
.link-inline { color: var(--sol-accent-ink); font-weight: 800; min-height: 44px; padding: 0 4px; }
h2.sub { font-size: 17px; margin: 18px 4px 8px; }
.hint { color: var(--sol-muted); font-size: 13px; margin: 8px 4px 0; }
.chips { display: flex; gap: 10px; overflow-x: auto; margin: 0 -16px; padding: 2px 16px 7px; scrollbar-width: none; }
.chips::-webkit-scrollbar { display: none; }
.chip { flex: none; display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 8px 14px; border-radius: var(--sol-radius-pill); background: var(--sol-surface); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); font-size: 15px; font-weight: 800; }
.chip ha-icon { color: var(--sol-text); --mdc-icon-size: 20px; }
.addbar { display: flex; gap: 8px; padding: 8px 8px 8px 16px; align-items: center; }
.addbar input { flex: 1; min-width: 0; border: 0; background: transparent; font-size: max(16px, calc(17px * var(--u, 1))); min-height: 44px; outline: none; }
.addbar .go { min-width: 44px; min-height: 44px; border-radius: 22px; background: var(--sol-accent); color: var(--sol-on-fill); border: var(--sol-border); display: inline-flex; align-items: center; justify-content: center; }
/* Disabled primary buttons: no faded sun (it turns brown over the dark composer); the surface
   with a muted icon and a dashed outline, in both themes. */
.addbar .go[disabled], .chat-send[disabled], .btn.primary[disabled], .minibtn.primary[disabled] { opacity: 1; background: var(--sol-surface); color: var(--sol-muted); border-style: dashed; border-color: var(--sol-muted); box-shadow: none; }
.duechips { display: flex; gap: 8px; padding: 2px 16px 14px; overflow-x: auto; scrollbar-width: none; }
.duechips::-webkit-scrollbar { display: none; }
.duechips button { flex: none; white-space: nowrap; padding: 6px 14px; min-height: 44px; border-radius: var(--sol-radius-pill); background: var(--sol-surface); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); font-size: 15px; font-weight: 800; }
.duechips button.sel { background: var(--sol-accent); color: var(--sol-on-fill); }
.star { color: var(--sol-muted); }
.star.on { color: var(--sol-accent-ink); }
.stat3 { display: grid; grid-template-columns: repeat(3, 1fr); text-align: center; padding: 16px 8px; }
.stat3 .v { font-size: 24px; font-weight: 700; font-variant-numeric: tabular-nums; }
.stat3 .k { font-size: 12px; color: var(--sol-muted); }
.tabbar {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 5; display: flex; justify-content: center;
  padding: 6px 8px calc(6px + env(safe-area-inset-bottom, 0px));
  background: var(--sol-surface); color: var(--sol-text);
  border-top: var(--sol-border);
}
/* #tabs holds the tab list (four tabs; the only tabs VoiceOver hears) and the raised + button,
   which is not a tab: it sits in the 76px slot left open after the second tab (between
   Manage and Progress). */
.tabbar .inner { display: flex; width: 100%; max-width: 560px; }
.tabbar .tablist { display: flex; flex: 1; min-width: 0; }
.tabbar .tablist .tab:nth-child(2) { margin-right: 76px; }
.tab { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 2px; min-height: 58px; justify-content: center; font-family: var(--sol-font-display); font-size: 12px; font-weight: 500; color: var(--sol-muted); position: relative; z-index: 1; transition: none; }
/* On the phone the labels stop growing where four of them still fit side by side (at 320 px
   with the largest text "Progress" and "Home" ran together): never over 3.75% of the width. The
   buttons keep their boxes. */
:host(:not([layout="desktop"])) .tab { font-size: min(calc(12px * var(--u, 1)), 16px, 3.75vw); }
/* The tab the pill is moving to takes its colours as the pill arrives: a switch held back
   130 ms, not a colour fade. */
.tab.sel { color: var(--sol-text); transition: color 0s linear 130ms; }
.tab .tabicon { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 50%; color: var(--sol-text); transition: transform var(--sol-dur-fast) ease; }
.tab:not(.sel) .tabicon ha-icon { opacity: 0.7; }
.tab.sel .tabicon ha-icon { transition: opacity 0s linear 130ms; }
.tab.sel .tabicon { color: var(--sol-ink); transition: color 0s linear 130ms, transform var(--sol-dur-fast) ease; }
.tab:active .tabicon { transform: scale(0.92); }
/* The selected tab's pill: one sun sticker behind the icons that slides from tab to tab
   (panel/nav.js _placeTabPill sets its transform to the selected icon's centre; .still places it
   without motion, .dragging follows a tab swipe). Hidden until first placed. */
.tabpill {
  position: absolute; left: 0; top: 0; z-index: 0; width: 56px; height: 36px; margin: -18px 0 0 -28px;
  border-radius: var(--sol-radius-pill); background: var(--sol-sun); border: var(--sol-border); box-sizing: border-box;
  opacity: 0; pointer-events: none; will-change: transform;
  transition: transform 260ms var(--sol-ease-spring);
}
.tabpill.on { opacity: 1; }
.tabpill.still, .tabpill.dragging { transition: none; }
.tab ha-icon { --mdc-icon-size: 24px; }
.tab.sel ha-icon { --mdc-icon-size: 22px; }
/* Sub-bar (Plan and Progress): the tab's pages (Routines, Habits, Tasks, Gym;
   Grades, Food, Week, Gym) on a smaller, lighter bar sitting right on top of the main bar (it
   lives inside .tabbar, so it moves with it and the bottom safe area is the main bar's). It slides
   up out from behind the main bar while Plan or Progress is the tab (:host([sub-bar])) and back
   down when another tab is; .subclip hides it behind the bar's top
   edge. Its own pill (.subpill) marks the open page and is hidden on the dashboard. The clip ends
   above the main bar's ink top border (bottom: 100% is measured from the padding box, so the
   margin lifts it by the border's width) and the two bars keep the Sticker Book outline between
   them. The 23px under the tabs is where the main bar's raised + button rises into the sub-bar,
   about 5px clear of the tabs' well. */
.subclip { position: absolute; left: 0; right: 0; bottom: 100%; margin-bottom: var(--sol-ow); overflow: hidden; pointer-events: none; padding-top: 8px; }
.subbar {
  display: flex; justify-content: center; padding: 6px 12px 23px; pointer-events: auto;
  background: var(--sol-bg); border-top: 2px solid var(--sol-line);
  transform: translate3d(0, 100%, 0); opacity: 0; visibility: hidden;
  transition: transform 260ms var(--sol-ease-spring), opacity 180ms ease, visibility 0s linear 260ms;
}
:host([sub-bar]) .subbar { transform: none; opacity: 1; visibility: visible; transition: transform 260ms var(--sol-ease-spring), opacity 180ms ease, visibility 0s; }
.subbar .seg {
  position: relative; display: flex; width: 100%; max-width: 480px;
  border-radius: var(--sol-radius-pill); background: var(--sol-soft); border: 2px solid var(--sol-outline);
}
.subtab {
  position: relative; z-index: 1; flex: 1 1 0; min-width: 0; min-height: 44px; padding: 0 4px;
  display: inline-flex; align-items: center; justify-content: center;
  font-family: var(--sol-font-display); font-weight: 600; color: var(--sol-muted-on-soft);
  font-size: min(calc(14px * var(--u, 1)), 18px, 4.4vw); line-height: 1.1;
}
.subtab .sl { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.subtab.sel { color: var(--sol-ink); transition: color 0s linear 120ms; }
.subtab:focus-visible { outline-offset: -4px; }
.subpill {
  position: absolute; left: 0; top: 0; bottom: 0; z-index: 0; border-radius: var(--sol-radius-pill);
  background: var(--sol-sun); border: 2px solid var(--sol-ink); box-shadow: var(--sol-shadow-sm); box-sizing: border-box;
  opacity: 0; scale: 0.85; pointer-events: none;
  transition: transform 260ms var(--sol-ease-spring), opacity 160ms ease, scale 200ms var(--sol-ease-pop);
}
.subpill.on { opacity: 1; scale: 1; }
.subpill.still { transition: opacity 160ms ease, scale 200ms var(--sol-ease-pop); }
/* With the sub-bar up, the page scrolls clear of both bars and toasts sit above both. */
:host([sub-bar]) .scroller { padding-bottom: calc(96px + var(--subbar-h) + var(--ptr-gap) + var(--toast-pad, 0px) + var(--dock-pad, 0px) + env(safe-area-inset-bottom, 0px)); }
:host([sub-bar]) .toast { bottom: calc(150px + var(--subbar-h) + env(safe-area-inset-bottom, 0px)); }
.tabbadge { position: absolute; top: -2px; right: -8px; min-width: 20px; height: 20px; padding: 0 4px; border-radius: 10px; background: var(--sol-tomato); color: var(--sol-ink); border: 2px solid var(--sol-outline); font-family: var(--sol-font-display); font-size: 11px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; }
/* The + button rises well above the bar: top-aligned, pulled up 26px. */
.tab.capture { position: absolute; left: 50%; top: 6px; width: 76px; margin-left: -38px; justify-content: flex-start; }
.capture-btn { width: 62px; height: 62px; margin-top: -26px; border-radius: 50%; background: var(--sol-accent); color: var(--sol-on-fill); display: inline-flex; align-items: center; justify-content: center; border: var(--sol-border); box-shadow: var(--sol-shadow-hard); }
.capture-btn ha-icon { --mdc-icon-size: 32px; }
.scrim { position: fixed; inset: 0; z-index: 20; display: flex; align-items: flex-end; justify-content: center; animation: fade var(--sol-dur) ease; }
/* The dim layer is its own box so a sheet drag can lighten it: --drag (0 to 1, the share of the
   sheet's height dragged down) is written on .scrim while the finger moves (panel/index.js
   _watchSheetDrag); released, it springs back; a fling (.flinging) fades it with the sheet. */
.scrim::before { content: ""; position: absolute; inset: 0; background: var(--sol-scrim); opacity: calc(1 - var(--drag, 0)); transition: opacity 380ms var(--sol-ease-out); }
.scrim.dragging::before { transition: none; }
.scrim.flinging { pointer-events: none; }
.scrim.flinging::before { opacity: 0; transition: opacity var(--fling-ms, 240ms) linear; }
.scrim.closing { pointer-events: none; animation: fade-out 200ms ease forwards; }
.scrim.closing .sheet { animation: sheet-out 200ms cubic-bezier(0.4, 0, 1, 1) forwards; }
.sheet {
  width: 100%; max-width: 560px; background: var(--sol-bg); color: var(--sol-text); border: var(--sol-border); border-bottom: 0; border-radius: var(--sol-radius-lg) var(--sol-radius-lg) 0 0;
  padding: 8px 16px calc(20px + env(safe-area-inset-bottom, 0px)); animation: sheet-in var(--sol-dur-slow) var(--sol-ease-spring);
  max-height: calc(100dvh - env(safe-area-inset-top, 0px) - 12px); overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain;
  /* A sheet lifted by a drag (rubber band) never shows a gap under it. */
  box-shadow: 0 48px 0 0 var(--sol-bg);
}
/* The grab handle is a 120 x 44 px drag area (drag down to dismiss); the bar is drawn inside.
   The content drags the sheet too when it is scrolled to the top (touch, _watchSheetDrag).
   flex: none: in the full-height (flex column) player sheet an overflowing body would shrink it
   to nothing, taking the handle away and pulling the title under the close button. */
.sheet .grab { position: relative; flex: none; width: 120px; height: 44px; margin: -14px auto -11px; touch-action: none; cursor: grab; }
.sheet .grab::before { content: ""; position: absolute; left: 40px; right: 40px; top: 14px; height: 6px; border-radius: 3px; background: var(--sol-outline); opacity: 0.35; }
.sheet { transition: transform 380ms var(--sol-ease-spring); }
.sheet.dragging { transition: none; }
.sheet p { color: var(--sol-muted); margin: 0 4px 14px; font-size: 15px; font-weight: 700; }
.sheet .actions { display: grid; gap: 8px; margin-top: 12px; }
.btn { min-height: 50px; border-radius: var(--sol-radius-pill); background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-hard); font-family: var(--sol-font-display); font-size: 17px; font-weight: 600; width: 100%; }
.btn.primary { background: var(--sol-accent); color: var(--sol-on-fill); }
.btn.danger { color: var(--sol-bad); }
.btn.small { width: auto; min-height: 44px; padding: 0 16px; font-size: 15px; box-shadow: var(--sol-shadow-sm); }
.sheet .card .btn.small:not(.primary) { background: var(--sol-soft); }
.rowbtns { display: flex; gap: 6px; flex-shrink: 0; }
/* Shutdown rows: the name gets the full width, the buttons sit on their own line under it. */
.row.stack { flex-wrap: wrap; row-gap: 6px; }
.row.stack .main { flex-basis: 100%; }
.row.stack .rowbtns { flex-wrap: wrap; }
.shutdown { text-align: left; margin-top: 16px; width: 100%; }
.field { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; min-height: 52px; }
.field input { border: 2px solid var(--sol-outline); background: var(--sol-soft); border-radius: var(--sol-radius-sm); padding: 6px 10px; font-size: max(16px, calc(17px * var(--u, 1))); font-weight: 700; min-height: 44px; }
.toast {
  /* As wide as the text needs, up to the screen less 16px a side: left and right pin the
     box, fit-content sizes it and the auto margins centre it, so no translateX(-50%) (which
     capped the shrink-to-fit width at half the screen). */
  position: fixed; left: 16px; right: 16px; margin: 0 auto; width: fit-content; max-width: 560px; bottom: calc(150px + env(safe-area-inset-bottom, 0px)); z-index: 30;
  background: var(--sol-text); color: var(--sol-bg); padding: 10px 16px; border-radius: 16px; font-size: 15px; font-weight: 800; box-sizing: border-box;
  border: var(--sol-border); box-shadow: var(--sol-shadow-hard);
  animation: toast-in var(--sol-dur-slow) var(--sol-ease-spring);
  /* Taps on its text go through to the row beneath; its button still takes them. */
  pointer-events: none;
  /* The text and its button side by side, the button always at the right edge (the text
     wraps beside it, never the button under the text), so Undo never sits over a list's check
     column at the left while the user ticks down the list. */
  display: flex; align-items: center;
}
.toast[hidden] { display: none; }
/* A5 (panel/index.js _toastSolid): on Home the toast takes every tap on its box and sits in the
   status dock's place (--toast-bottom, from _placeToast), above the dock when that is up. */
.toast.solid { pointer-events: auto; }
:host(:not([sheet-open]):not([layout="desktop"])) .toast.solid { bottom: var(--toast-bottom, calc(98px + env(safe-area-inset-bottom, 0px))); }
:host([status-dock]:not([sheet-open]):not([layout="desktop"])) .toast.solid { bottom: calc(var(--toast-bottom, 98px) + var(--dock-h, 0px)); }
/* A retired Undo keeps its box and does nothing (panel/index.js _wrote). */
.toast-act[aria-disabled="true"] { opacity: 0.45; text-decoration: none; }
.toast > .toast-t { flex: 0 1 auto; min-width: 0; }
/* The status dock (panel/index.js _syncStatusDock): the offline and "Can't reach
   Sol" lines float above the tab bar (and the Plan / Progress sub-bar), drawn over the page, so
   their coming and going moves nothing. Fix 5: it takes every tap that lands on it and does
   nothing with it (panel/index.js _dockSwallow), so a tap never acts on what it hides. It sits 8 px clear of the raised + button and the sub-bar (--dock-bottom, measured
   by _dockPad; the fallbacks are for the first frame). The page gets more bottom padding
   (--dock-pad) and a toast rises above it (--dock-h). Under any sheet (the scrim is z-index 20). */
.statusdock { position: fixed; left: 16px; right: 16px; margin: 0 auto; max-width: 560px; bottom: var(--dock-bottom, calc(98px + env(safe-area-inset-bottom, 0px))); z-index: 6; display: flex; flex-direction: column; gap: 6px; pointer-events: auto; }
.statusdock:empty { display: none; }
.statusdock > .banner { margin: 0; }
.statusdock > .banner.slim.stale b { white-space: normal; font-size: 14px; }
.statusdock > .banner.slim.offline { background: var(--sol-surface); box-shadow: var(--sol-shadow-sm); }
:host([sub-bar]) .statusdock { bottom: var(--dock-bottom, calc(90px + var(--subbar-h) + env(safe-area-inset-bottom, 0px))); }
:host([status-dock]:not([sheet-open]):not([layout="desktop"])) .toast { bottom: calc(150px + var(--dock-h, 0px) + env(safe-area-inset-bottom, 0px)); }
:host([status-dock][sub-bar]:not([sheet-open]):not([layout="desktop"])) .toast { bottom: calc(150px + var(--subbar-h) + var(--dock-h, 0px) + env(safe-area-inset-bottom, 0px)); }
:host([sheet-open]) .toast { animation-name: toast-in-top; }
/* Leaving: drops (rises at the top) and fades, then panel/index.js sets hidden. */
.toast.out, :host([sheet-open]) .toast.out { pointer-events: none; animation: toast-out 180ms cubic-bezier(0.4, 0, 1, 1) forwards; }
:host([sheet-open]) .toast.out { animation-name: toast-out-top; }
@keyframes toast-out { to { opacity: 0; transform: translateY(10px); } }
@keyframes toast-out-top { to { opacity: 0; transform: translateY(-10px); } }
@keyframes toast-in { from { opacity: 0; transform: translateY(16px) scale(0.96); } to { opacity: 1; transform: none; } }
@keyframes toast-in-top { from { opacity: 0; transform: translateY(-16px) scale(0.96); } to { opacity: 1; transform: none; } }
.busy { opacity: 0.45; pointer-events: none; }
.foot { text-align: center; color: var(--sol-muted); font-size: 12px; margin-top: 24px; }
@keyframes fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes up { from { transform: translateY(40px); opacity: 0.6; } to { transform: none; opacity: 1; } }
@keyframes fade-out { to { opacity: 0; } }
@keyframes sheet-in { from { transform: translateY(100%); } to { transform: none; } }
@keyframes sheet-out { to { transform: translateY(100%); } }
/* Phase 2: compact title bar, Up next, attention, swipe rows, rooms, pull to refresh */
.navbar {
  position: fixed; top: 0; left: 0; right: 0; z-index: 5; display: flex; align-items: center; justify-content: center;
  padding: calc(env(safe-area-inset-top, 0px) + 10px) 56px 10px; font-size: 17px; font-weight: 600;
  background: var(--sol-bg);
  border-bottom: var(--sol-border); font-family: var(--sol-font-display); opacity: 0; transform: translateY(-6px); pointer-events: none;
  transition: opacity 0.18s ease, transform 0.18s ease;
}
:host([scrolled]) .navbar { opacity: 1; transform: none; }
/* The compact bar's back button (panel/nav.js _syncNavBack): in the bar's left padding, so
   the centred title never moves; shown and tappable only while the bar is shown on a page that
   has a back button. */
.navbar .nb-back {
  position: absolute; left: 4px; top: env(safe-area-inset-top, 0px); bottom: 0; width: 48px; min-height: 44px;
  display: flex; align-items: center; justify-content: center; color: var(--sol-text); --mdc-icon-size: 30px;
  visibility: hidden; pointer-events: none; transition: visibility 0s linear 0.18s;
}
:host([scrolled][back-page]) .navbar .nb-back { visibility: visible; pointer-events: auto; transition: none; }
.navbar .nb-back:active { opacity: 0.55; }
.attn-dot { position: relative; }
.attn-dot b { position: absolute; top: -8px; right: -4px; min-width: 20px; height: 20px; padding: 0 5px; border-radius: 10px; background: var(--sol-tomato); color: var(--sol-ink); border: 2px solid var(--sol-outline); font-family: var(--sol-font-display); font-size: 11px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; }
.attn-dot.crit b { background: var(--sol-tomato); color: var(--sol-ink); }
.when { font-size: 13px; font-weight: 800; color: var(--sol-muted); white-space: nowrap; }
.when.overdue { color: var(--sol-bad); }
.when.now { color: var(--sol-accent-ink); }
.toast-act { pointer-events: auto; color: inherit; text-decoration: underline; font-weight: 700; min-height: 44px; padding: 0 12px; margin: -10px -8px -10px 8px; flex: none; margin-left: auto; white-space: nowrap; }
.field select { border: 2px solid var(--sol-outline); background: var(--sol-soft); border-radius: var(--sol-radius-sm); padding: 6px 10px; font-size: max(16px, calc(17px * var(--u, 1))); font-weight: 700; min-height: 44px; max-width: 60%; }
.minibtn { min-height: 44px; padding: 0 14px; border-radius: var(--sol-radius-pill); background: var(--sol-surface); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); font-size: 14px; font-weight: 800; }
.minibtn.primary { background: var(--sol-accent); color: var(--sol-on-fill); }
.badge { font-size: 12px; font-weight: 800; padding: 1px 8px; border-radius: var(--sol-radius-pill); background: var(--sol-sun); color: var(--sol-ink); border: 2px solid var(--sol-outline); }
.amount { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.amount input { width: 96px; border: 2px solid var(--sol-outline); background: var(--sol-soft); border-radius: var(--sol-radius-sm); padding: 6px 10px; font-size: max(16px, calc(17px * var(--u, 1))); font-weight: 700; min-height: 44px; }
.field textarea { width: 100%; border: 2px solid var(--sol-outline); background: var(--sol-soft); border-radius: var(--sol-radius-sm); padding: 8px 10px; font: inherit; font-size: max(16px, calc(16px * var(--u, 1))); resize: vertical; }
.pair { display: flex; gap: 8px; }
.pair input { width: 96px; }
.daypick { flex-wrap: wrap; justify-content: flex-start; gap: 6px 14px; }
.daypick label { display: flex; align-items: center; gap: 4px; min-height: 44px; min-width: 44px; font-size: 15px; }
.btn.rec { background: var(--sol-tomato); color: var(--sol-ink); }
.btn ha-icon { vertical-align: -4px; }
.steped { display: flex; align-items: flex-start; gap: 10px; padding: 10px 8px 10px 16px; }
.steped .num { width: 22px; padding-top: 8px; font-weight: 700; color: var(--sol-muted); }
.steped .main { flex: 1; min-width: 0; display: grid; gap: 6px; }
.steped input { width: 100%; border: 2px solid var(--sol-outline); background: var(--sol-soft); border-radius: var(--sol-radius-sm); padding: 8px 10px; font-size: max(16px, calc(16px * var(--u, 1))); font-weight: 700; min-height: 44px; }
.steped .sub { font-size: 12px; color: var(--sol-muted); }
.stepbtns { display: flex; flex-direction: column; }
/* Drag to reorder (panel/habits.js _watchStepDrag): the grip, the lifted step, the others sliding. */
.steped .drag { flex: none; width: 44px; height: 44px; margin: 0 -10px 0 -14px; display: inline-flex; align-items: center; justify-content: center; color: var(--sol-muted); touch-action: none; cursor: grab; }
.steped .drag ha-icon { --mdc-icon-size: 22px; }
.reordering > .steped { transition: transform 180ms var(--sol-ease-out); }
.reordering > .steped.lifted { position: relative; z-index: 2; transition: none; scale: 1.03; background: var(--sol-surface); box-shadow: var(--sol-shadow-hard); }
.stepbtns .iconbtn { width: 44px; height: 44px; }
.stepbtns .iconbtn[disabled] { opacity: 0.25; }
.field.slider { flex-direction: column; align-items: stretch; gap: 6px; }
.field.slider > span:first-child { display: flex; justify-content: space-between; }
.field.slider input[type="range"] { width: 100%; accent-color: var(--sol-accent); min-height: 44px; }
.field.slider .sub { font-size: 13px; color: var(--sol-muted); }
.iconbtn.spinning ha-icon { animation: spin 0.9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.sheet { position: relative; }
.sheet-x { position: absolute; top: 4px; right: 6px; width: 44px; height: 44px; border-radius: 22px; background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); display: inline-flex; align-items: center; justify-content: center; z-index: 1; }
.sheet-x ha-icon { --mdc-icon-size: 20px; }
.sheet h3 { padding-right: 44px; }
/* z-index 3: above a lifted routine step (z-index 2), which also stops at its top edge. */
.sheet .actions:last-child { position: sticky; z-index: 3; bottom: calc(-20px - env(safe-area-inset-bottom, 0px)); background: var(--sol-bg); padding: 8px 0 calc(20px + env(safe-area-inset-bottom, 0px)); margin-bottom: calc(-20px - env(safe-area-inset-bottom, 0px)); }
/* With a sheet open the toast sits at the top; when the sheet reaches that high, panel/index.js
   _placeToast sets --toast-top so it starts under the sheet's title and close button. */
:host([sheet-open]) .toast { bottom: auto; top: var(--toast-top, calc(env(safe-area-inset-top, 0px) + 12px)); }
/* ---- Pages (panel/index.js "Pages"). A sheet whose object carries a page object is
   drawn on the phone as a full screen of its own: the whole screen over the tab bars, no dim
   layer, no rounded top, no handle and no close button (Back in its header leaves it). It arrives
   as the app's pages do (a short fade in from the right) and leaves the same way. --pg-pl / --pg-pr
   are its side gutters: 16 px, wider beside the notch of a phone held sideways (the safe-area
   insets are 0 in portrait). touch-action pan-y: a sideways drag is the page's back swipe
   (panel/nav.js _watchPageSwipe), never the browser's. Desktop keeps the centred dialog. The
   rules are written from the scrim (.scrim[data-page] > .sheet) so they outrank a kind's own
   sheet rules (.sheet[data-kind="x"]) wherever those are. */
:host(:not([layout="desktop"])) .scrim[data-page] { animation: none; }
:host(:not([layout="desktop"])) .scrim[data-page]::before { display: none; }
/* Dragged back inside a view stack: the screen under the page is not where Back leads. */
:host(:not([layout="desktop"])) .scrim[data-page].pg-solid { background: var(--sol-bg); }
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet { --pg-pl: max(16px, env(safe-area-inset-left, 0px)); --pg-pr: max(16px, env(safe-area-inset-right, 0px)); box-sizing: border-box; height: 100%; max-height: none; max-width: none; padding: 0; border: 0; border-radius: 0; box-shadow: none; transform: none; animation: pg-in var(--sol-dur) var(--sol-ease-out); scroll-padding-top: calc(72px + env(safe-area-inset-top, 0px)); touch-action: pan-y; }
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet.dragging { box-shadow: -10px 0 24px rgba(0, 0, 0, 0.14); }
:host(:not([layout="desktop"])) .scrim[data-page] > .sheet > .grab, :host(:not([layout="desktop"])) .scrim[data-page] > .sheet > .sheet-x { display: none; }
:host(:not([layout="desktop"])) .scrim[data-page].closing > .sheet { animation: pg-out 200ms cubic-bezier(0.4, 0, 1, 1) forwards; }
/* A page under a sheet, or back from under one (_pageUnderTake): no second entrance. */
:host(:not([layout="desktop"])) .scrim[data-page].pg-still:not(.closing) > .sheet { animation: none; }
@keyframes pg-in { from { opacity: 0; transform: translateX(24px); } to { opacity: 1; transform: none; } }
@keyframes pg-out { to { opacity: 0; transform: translateX(24px); } }
/* The page header (data-page="head"; with head: false the feature draws its own): Back, which
   names where it goes; the title over one muted line; and the action's slot, 44 px wide when
   empty so the title's box is the same with and without an action. One fixed height that follows
   the text size, never what it says; stuck to the top, under the status bar. Its text sizes stop
   growing sooner than the page's (as a navigation bar's do, and at a share of the screen's width),
   so "Workout done" beside Back and Done still fits at 320 px with the largest text. */
.pg-head { display: flex; align-items: center; gap: 4px; }
:host(:not([layout="desktop"])) .pg-head { position: sticky; top: 0; z-index: 5; box-sizing: content-box; height: max(56px, calc(56px * var(--u, 1))); padding: env(safe-area-inset-top, 0px) calc(var(--pg-pr) - 4px) 0 calc(var(--pg-pl) - 12px); background: var(--sol-bg); border-bottom: 2px solid var(--sol-line); }
.pg-back { flex: none; display: inline-flex; align-items: center; min-width: 44px; height: 44px; padding: 0 6px 0 0; border-radius: 22px; color: var(--sol-text); font-family: var(--sol-font-display); font-size: min(calc(16px * var(--u, 1)), 20px, 5.2vw); font-weight: 600; }
.pg-back ha-icon { flex: none; --mdc-icon-size: 28px; }
.pg-back span { max-width: 26vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pg-t { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; padding-left: 4px; border-left: 2px solid var(--sol-line); }
.sheet .pg-t h3 { margin: 0; padding: 0 0 0 4px; font-size: min(calc(20px * var(--u, 1)), 26px, 6.8vw); line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; outline: none; }
.pg-sub { padding-left: 4px; font-size: min(calc(13px * var(--u, 1)), 17px); font-weight: 800; line-height: 1.3; color: var(--sol-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pg-sub:empty { display: none; }
.pg-slot { flex: none; display: flex; align-items: center; justify-content: flex-end; min-width: 44px; min-height: 44px; }
.btn.small.pg-act { display: inline-flex; align-items: center; gap: 4px; min-width: 44px; padding: 0 14px; font-size: min(calc(15px * var(--u, 1)), 19px, 5vw); white-space: nowrap; }
.pg-act ha-icon { --mdc-icon-size: 20px; }
.pg-act span:empty { display: none; }
/* Under the shell's header the body carries the gutters; its bottom padding is the sheet's, so a
   form's last .actions row pins to the bottom exactly as it does in a sheet. */
:host(:not([layout="desktop"])) .sheet[data-page="head"] > .sheet-body { padding: 12px var(--pg-pr) calc(20px + env(safe-area-inset-bottom, 0px)) var(--pg-pl); }
/* A view change inside a page with the shell's header: the new view comes in from the right, the
   one gone back to from the left (panel/index.js _patchSheet). */
.sheet[data-page="head"] > .sheet-body.pg-in-fwd { animation: pg-view-fwd 260ms var(--sol-ease-out) both; }
.sheet[data-page="head"] > .sheet-body.pg-in-back { animation: pg-view-back 260ms var(--sol-ease-out) both; }
@keyframes pg-view-fwd { from { opacity: 0; transform: translateX(36px); } to { opacity: 1; transform: none; } }
@keyframes pg-view-back { from { opacity: 0; transform: translateX(-36px); } to { opacity: 1; transform: none; } }
/* Desktop: the header is the dialog's title row, beside the X. Back shows only inside a view
   stack (data-stack); the X closes the dialog. */
:host([layout="desktop"]) .pg-head { gap: 8px; margin: 0 52px 12px 4px; min-height: 44px; }
:host([layout="desktop"]) .pg-head:not([data-stack]) .pg-back { display: none; }
:host([layout="desktop"]) .pg-head:not([data-stack]) .pg-t { padding-left: 0; border-left: 0; }
:host([layout="desktop"]) .pg-head:not([data-stack]) .pg-t h3, :host([layout="desktop"]) .pg-head:not([data-stack]) .pg-sub { padding-left: 0; }
:host([layout="desktop"]) .sheet .pg-t h3 { font-size: 24px; white-space: normal; }
:host([layout="desktop"]) .pg-back { font-size: 16px; }
:host([layout="desktop"]) .btn.small.pg-act { font-size: 15px; }
.row:active, button.main:active { background: var(--sol-surface-2); }



.chip.pending ha-icon { animation: solpulse 0.9s ease-in-out infinite; }
@keyframes solpulse { 50% { opacity: 0.45; } }
.row .trail small { font-size: 12px; color: var(--sol-muted); }
.quickdate { padding: 0 16px 10px; font-size: 13px; color: var(--sol-accent-ink); font-weight: 600; }
.quickdate.added { font-size: 15px; font-weight: 800; color: var(--sol-good); }
.streak { display: inline-flex; align-items: center; gap: 2px; color: var(--sol-accent-ink); font-weight: 600; }
.streak ha-icon { --mdc-icon-size: 14px; }
.countdown { font-size: 28px; font-weight: 700; font-variant-numeric: tabular-nums; }
/* Swipe rows (panel/events.js). The row follows the finger; --p (0 to 1, written while dragging)
   reveals the colour layer and grows its label; .armed (past the threshold) pops the label; a
   released row springs home on the .row transition. .swiped parks a completed row off to the
   right (.fresh carries it there from --from), .back springs it in again (panel/rows.js
   _swipeState). .holding / .lift: long-press. .nudge: the one-time hint on Up next.
   No text selection or callout on a row: a slow swipe after a hold must not select text. */
.swipe { position: relative; overflow: hidden; touch-action: pan-y; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
.swipe > .sw-bg { position: absolute; inset: 0; display: flex; align-items: center; justify-content: space-between; padding: 0 20px; font-size: 15px; font-weight: 600; color: var(--sol-on-status); opacity: 0; transition: opacity 200ms var(--sol-ease-out); }
.swipe > .sw-bg > span { display: inline-flex; align-items: center; gap: 6px; visibility: hidden; transform: scale(calc(0.7 + 0.3 * var(--p, 0))); transform-origin: left center; }
.swipe > .sw-bg > .r { transform-origin: right center; }
.swipe > .sw-bg ha-icon { --mdc-icon-size: 20px; }
.swipe[data-dir="right"] > .sw-bg { background: var(--sol-good); opacity: calc(0.35 + 0.65 * var(--p, 0)); } .swipe[data-dir="right"] > .sw-bg .l { visibility: visible; }
.swipe[data-dir="left"] > .sw-bg { background: var(--sol-blue); opacity: calc(0.35 + 0.65 * var(--p, 0)); justify-content: flex-end; } .swipe[data-dir="left"] > .sw-bg .r { visibility: visible; }
.swipe > .row { position: relative; background: var(--sol-surface); transition: transform 360ms var(--sol-ease-spring); }
.swipe.dragging > .row { transition: none; will-change: transform; }
.swipe.dragging > .sw-bg { transition: none; }
.swipe.armed > .sw-bg > span { animation: sw-pop 220ms var(--sol-ease-pop); }
@keyframes sw-pop { from { transform: scale(1.25); } to { transform: scale(1); } }
.swipe.swiped > .row { transform: translateX(105%); transition: none; }
.swipe.swiped.fresh > .row { animation: swipe-out var(--sw-ms, 200ms) var(--sol-ease-out) both; }
@keyframes swipe-out { from { transform: translateX(var(--from, 0px)); } to { transform: translateX(105%); } }
.swipe.back > .row { animation: swipe-back 360ms var(--sol-ease-spring) both; }
@keyframes swipe-back { from { transform: translateX(105%); } to { transform: none; } }
.swipe.holding > .row { transform: scale(0.985); transition: transform 330ms linear; }
.swipe.lift { overflow: visible; z-index: 2; }
.swipe.lift > .sw-bg { opacity: 0; }
.swipe.lift > .row { transform: scale(1.02); box-shadow: var(--sol-shadow-hard); transition: transform 160ms var(--sol-ease-pop), box-shadow 160ms var(--sol-ease-pop); }
.swipe.nudge > .sw-bg { background: var(--sol-good); opacity: 1; } .swipe.nudge > .sw-bg .l { visibility: visible; transform: scale(0.85); }
.swipe.nudge > .row { animation: sw-nudge 700ms var(--sol-ease-out); }
@keyframes sw-nudge { 0%, 100% { transform: none; } 40% { transform: translateX(28px); } }
/* Pull to refresh (panel/nav.js _pullTrack). The mascot and its line sit in the gap the pull
   opens (transform and opacity written while pulling; the mascot turns and grows); .armed pops it
   at the threshold; .loading turns it into a sticker that spins until the data is in, and .done
   pops that away. While it shows, the page holds the gap open (.scroller.ptr-hold moves #content
   down 46px with the translate property, which adds to the tab swipe's inline transform), so the
   sticker sits above the header and never covers its buttons, as iOS's own refresh control
   does. Reduced motion: the page steps down and back without the glide. */
.scroller > .wrap { transition: translate 260ms var(--sol-ease-spring); }
.scroller.ptr-hold { --ptr-gap: 46px; }
.scroller.ptr-hold > .wrap { translate: 0 46px; }
.ptr { height: 0; position: relative; z-index: 1; }
.ptr-in { position: absolute; left: 0; right: 0; top: 0; height: 32px; display: flex; align-items: center; justify-content: center; gap: 8px; opacity: 0; pointer-events: none; }
.ptr-label { font-family: var(--sol-font-display); font-size: 14px; font-weight: 600; color: var(--sol-muted); white-space: nowrap; }
.ptr.armed .ptr-label { color: var(--sol-text); }
.ptr.armed .mascot svg { animation: ptr-pop 220ms var(--sol-ease-pop); }
@keyframes ptr-pop { from { transform: scale(1.4); } to { transform: none; } }
.ptr.loading .ptr-in { position: absolute; z-index: 6; top: 2px; left: 50%; right: auto; height: auto; padding: 4px 14px 4px 6px; opacity: 1; transform: translateX(-50%); border-radius: var(--sol-radius-pill); background: var(--sol-surface); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); animation: ptr-in 240ms var(--sol-ease-pop); }
.ptr.loading .ptr-label { color: var(--sol-text); }
.ptr.loading .mascot svg { animation: spin 1s linear infinite; }
.ptr.loading.done .ptr-in { animation: ptr-out 180ms ease-in forwards; }
@keyframes ptr-in { from { opacity: 0; transform: translateX(-50%) scale(0.6); } to { opacity: 1; transform: translateX(-50%); } }
@keyframes ptr-out { to { opacity: 0; transform: translateX(-50%) scale(0); } }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
/* Motion: a tab change slides the content in (set for one change in _playEnter, never on refresh). */
.tab-enter { animation: tab-in var(--sol-dur) var(--sol-ease-out); }
@keyframes tab-in { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
/* ...from the side the change went (panel/index.js _playEnter): .from-r for a tab to the right,
   .from-l to the left; .far after a swipe, which has already carried the old page off. */
.tab-enter.from-r { animation-name: tab-in-r; }
.tab-enter.from-l { animation-name: tab-in-l; }
.tab-enter.far { --enter-x: 64px; }
@keyframes tab-in-r { from { opacity: 0; transform: translateX(var(--enter-x, 24px)); } to { opacity: 1; transform: none; } }
@keyframes tab-in-l { from { opacity: 0; transform: translateX(calc(-1 * var(--enter-x, 24px))); } to { opacity: 1; transform: none; } }
/* Tab swipe (panel/nav.js): the tab the drag leads to brightens its icon as the page moves
   (--peek); the pill itself follows the finger (_tabPillDrag). */
.tab.peek .tabicon ha-icon { opacity: calc(0.7 + 0.3 * var(--peek, 0)); }
/* Pressed state for a tappable card with no hard-shadow press (stickers: STYLES_PRESS). */
button.card { transition: transform var(--sol-dur-fast) ease, filter var(--sol-dur-fast) ease; }
button.card:active { transform: scale(0.97); }
/* Sticker burst (motion.js solBurst): a fixed layer of small outlined stickers, never tappable. */
.fx { position: fixed; inset: 0; z-index: 40; pointer-events: none; overflow: hidden; }
.fx > i { position: absolute; display: block; border-radius: 50%; background: var(--stk, var(--sol-sun)); border: 2px solid var(--sol-outline); will-change: transform, opacity; }
.fx > i.sq { border-radius: 3px; }
/* Critical problems only: a single slim line. */
.banner.slim { min-height: 44px; padding: 8px 12px 8px 14px; gap: 10px; }
.banner.slim b { flex: 1; min-width: 0; font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.banner.slim ha-icon { --mdc-icon-size: 20px; }
/* Offline: quieter than a failure, no shadow, and the sentence wraps instead of being cut. */
.banner.slim.offline { box-shadow: none; }
.banner.slim.offline b { white-space: normal; font-size: 14px; color: var(--sol-text); }
.banner.slim .chev { flex: none; color: var(--sol-muted); }
.lead { flex: none; width: 28px; display: inline-flex; align-items: center; justify-content: center; }
.lead ha-icon { --mdc-icon-size: 22px; }
/* Checking off: the tick draws, then the row slides away once the data agrees. */
.check.drawn { animation: check-pop 260ms var(--sol-ease-pop); }
.check.drawn svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
.check.drawn path { stroke-dasharray: 1; stroke-dashoffset: 1; animation: check-draw 280ms 60ms var(--sol-ease-out) forwards; }
.row.completing.busy { opacity: 1; }
.row.completing .title { color: var(--sol-muted); transition: color var(--sol-dur) ease; }
@keyframes check-pop { 0% { transform: scale(0.6); } 100% { transform: none; } }
@keyframes check-draw { to { stroke-dashoffset: 0; } }
/* Loading: placeholders shaped like the screen, with a soft shimmer. */
.skel { position: relative; overflow: hidden; display: block; background: var(--sol-soft); border-radius: 8px; }
.skel::after { content: ""; position: absolute; inset: 0; transform: translateX(-100%); background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--sol-surface) 55%, transparent), transparent); animation: shimmer 1.4s ease-in-out infinite; }
@keyframes shimmer { to { transform: translateX(100%); } }
.skel.dot { flex: none; width: 28px; height: 28px; border-radius: 50%; }
.skel.line { height: 12px; width: 70%; }
.skel.line + .skel.line { margin-top: 8px; }
.skel.line.half { width: 40%; }
.skel.h { height: 18px; width: 96px; margin: 26px 4px 12px; }
.skel-row { min-height: 60px; }
/* Data landing on the placeholders: the content fades in once (panel/index.js _render). */
.content-in { animation: fade 200ms var(--sol-ease-out); }
button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, [tabindex]:focus-visible { outline: 3px solid var(--sol-focus); outline-offset: 3px; }
/* Focus targets that are not controls (a sheet's title, the chat's day, the next section after a
   card goes): the app moves focus there for VoiceOver, which draws its own ring. No box on them;
   real controls keep theirs. */
[tabindex="-1"]:focus, [tabindex="-1"]:focus-visible { outline: none; }
/* The focus ring is drawn on what is around the element: the page for a sticker itself, the
   sticker's bright fill for anything inside it, the well for anything in a well (drawn inside). */
.sticker *, .strip * { --sol-focus: var(--sol-ink); }
.well * { --sol-focus: var(--sol-well-text); }
.well :focus-visible { outline-offset: -3px; }
/* Header date (_headDate): one line at the right of a screen header. It takes only the room the
   title, mascot and buttons leave. The long form shows when the box is wide enough for the
   longest weekday, else the short form; if even that does not fit, it wraps onto a second line
   that the fixed height hides (the zero-width ::before keeps line one occupied). */
.eyebrow.hdate { flex: 1 1 0; min-width: 0; container-type: inline-size; display: flex; flex-wrap: wrap; justify-content: flex-end; align-content: flex-start; height: calc(16px * var(--u, 1)); overflow: hidden; white-space: nowrap; font-family: var(--sol-font-body); font-size: 13px; font-weight: 700; letter-spacing: 0; text-transform: none; line-height: 16px; }
.hdate::before { content: ""; width: 0; height: 100%; }
.hdate .ds { display: none; }
@container (max-width: 9.4em) { .hdate .dl:has(+ .ds) { display: none; } .hdate .ds { display: inline; } }
/* At accessibility text sizes the screen headers (Plan, Progress, Home) drop the date: the title,
   mascot and buttons need the row. An empty flexible box keeps the buttons at the right. */
:host([bigtext]) .eyebrow.hdate:not(.hdw) > * { display: none; }
/* The deep work chip in the date's box (panel/index.js _headDate): the same
   flexible box, 44px tall (the header row already is), the chip at its right. It shows what the
   box has room for: "2:10 deep work", "2:10", the icon alone, or nothing under 44px. The mascot
   beside it steps aside to give it room; the title and buttons stay where they are. */
.eyebrow.hdate.hdw { height: 44px; flex-wrap: nowrap; align-items: center; align-content: center; overflow: visible; font-family: var(--sol-font-display); }
.hdw::before { display: none; }
.hdw .topchip { margin: 0; min-width: 44px; justify-content: flex-end; flex: none; }
.hdw .tc-in { gap: 4px; padding: 1px 8px 1px 6px; background: var(--sol-grape); color: var(--sol-ink); }
.hdw .dwt { font-variant-numeric: tabular-nums; }
.hdw .dwl { font-weight: 700; }
@container (max-width: 150px) { .hdw .dwl { display: none; } }
@container (max-width: 80px) { .hdw .dwt { display: none; } .hdw .tc-in { padding: 1px 5px; } }
@container (max-width: 43.9px) { .hdw .topchip { display: none; } }
:is(.plan-head, .progress-head, .home-head):has(> .hdw) > .mascot { display: none; }
/* A failed first load (B9; panel/index.js _statusBanner): a centred card under the header with
   the mascot, what went wrong, when it was last tried, Try again, and the way to Home. Today has
   the mascot in its header already, so its card starts at the title. */
.card.errstate { display: grid; justify-items: center; gap: 10px; margin-top: 24px; padding: 28px 20px 24px; text-align: center; }
.errstate .mascot svg { width: 72px; height: 72px; }
.errstate h3 { margin: 4px 0 0; font-family: var(--sol-font-display); font-size: 22px; font-weight: 700; line-height: 1.2; }
.errstate p { margin: 0; }
.errstate .why { color: var(--sol-muted); font-size: 15px; font-weight: 700; }
.errstate .tried { font-size: 13px; font-weight: 800; color: var(--sol-muted); }
.errstate .nw { white-space: nowrap; }
.errstate .btn { width: 100%; max-width: 320px; margin: 0; display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
.errstate .btn.primary { min-height: 50px; margin-top: 4px; }
.errstate .btn.trying ha-icon { animation: spin 0.9s linear infinite; }
.errstate .homeline { margin-top: 8px; padding-top: 14px; border-top: var(--sol-dash); width: 100%; font-size: 14px; font-weight: 700; color: var(--sol-muted); }
.errstate.inhead { margin-top: 16px; }
/* Night: the star field scrolls under the page, so text that sits straight on the sky (not
   on a card) gets a halo of the sky's own colour, stacked so it covers a star or sparkle that
   touches a letter; the stars stay, the letters read clean. */
:host([dark]) :is(#content h1, .today-head .eyebrow, .eyebrow.hdate, #content > [data-sec] > :is(.hint, .sub.hint, .foot, h2, .eyebrow, .plansub), #content > [data-sec] > h2:not(.fc-h) > :is(button, span), .roomhead :is(h2, .ft, .temp), h2.hh, .hero-then, .ptr-label) { text-shadow: 1px 1px 0 var(--sol-page-base), -1px 1px 0 var(--sol-page-base), 1px -1px 0 var(--sol-page-base), -1px -1px 0 var(--sol-page-base), 0 0 3px var(--sol-page-base), 0 0 3px var(--sol-page-base), 0 0 5px var(--sol-page-base), 0 0 5px var(--sol-page-base), 0 0 8px var(--sol-page-base); }
/* Night, the lines of text that sit on the open sky (V-4): the halo alone left 12px
   sparkles across letters on iOS. A backing in the page colour sits behind each such line, sized
   to its words (block lines and headings shrink to their text; a heading with a link at the right,
   Up next, backs its title run .ht and the link separately, not the sky between them), at 92% so
   no star or sparkle shows through, with edges that fade out past the text so it never reads as a
   band. No backdrop-filter (no blur layers inside the scrolling content). Dark only. Not on
   anything with its own opaque face: Home's folded room cards (h2.fc-h) and Plan's banded labels. */
:host([dark]) :is(.today-head .eyebrow, #content > [data-sec] > :is(.hint, .sub.hint, .foot, .eyebrow, h2:not(.fc-h):not(:has(> .link))), #content > [data-sec] > h2:not(.fc-h) > :is(.ht, .link)) { position: relative; isolation: isolate; }
:host([dark]) #content > [data-sec] > :is(.hint, .sub.hint, .foot, .eyebrow, h2:not(.fc-h):not(:has(> .link))) { width: fit-content; max-width: 100%; box-sizing: border-box; }
:host([dark]) #content > [data-sec] > .foot { margin-inline: auto; }
:host([dark]) :is(.today-head .eyebrow, #content > [data-sec] > :is(.hint, .sub.hint, .foot, .eyebrow, h2:not(.fc-h):not(:has(> .link))), #content > [data-sec] > h2:not(.fc-h) > :is(.ht, .link))::before {
  content: ""; position: absolute; inset: -6px -14px; z-index: -1; pointer-events: none; border-radius: 14px;
  background: color-mix(in srgb, var(--sol-page-base) 92%, transparent);
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 14px, #000 calc(100% - 14px), transparent), linear-gradient(180deg, transparent, #000 6px, #000 calc(100% - 6px), transparent);
  -webkit-mask-composite: source-in;
  mask-image: linear-gradient(90deg, transparent, #000 14px, #000 calc(100% - 14px), transparent), linear-gradient(180deg, transparent, #000 6px, #000 calc(100% - 6px), transparent);
  mask-composite: intersect;
}
/* The link is a 44 px tap target around a 20 px line: its backing hugs the words. */
:host([dark]) #content > [data-sec] > h2:not(.fc-h) > .link::before { inset: 6px -6px; }
h2 > .ht { display: inline-flex; align-items: baseline; gap: 8px; min-width: 0; }
/* Sticker Book utilities (documented at the top of this file). */
.c-sun { --stk: var(--sol-sun); --stk-2: var(--sol-sun-2); }
.c-tomato { --stk: var(--sol-tomato); --stk-2: var(--sol-tomato-2); }
.c-sky { --stk: var(--sol-sky); --stk-2: var(--sol-sky-2); }
.c-mint { --stk: var(--sol-mint); --stk-2: var(--sol-mint-2); }
.c-grape { --stk: var(--sol-grape); --stk-2: var(--sol-grape-2); }
.c-pink { --stk: var(--sol-pink); --stk-2: var(--sol-pink-2); }
.sticker, .strip {
  --sol-text: var(--sol-ink); --sol-muted: var(--sol-ink-2); --sol-accent-ink: var(--sol-ink);
  --sol-line: var(--sol-ink-line); --sol-dash: 2px dashed var(--sol-line);
  background: var(--stk, var(--sol-sun)); color: var(--sol-ink);
}
.sticker { border: var(--sol-border); box-shadow: var(--sol-shadow-hard); }
.sticker.card { background: var(--stk, var(--sol-sun)); }
.well { background: var(--sol-well); color: var(--sol-well-text); border: 2px solid var(--sol-ink); border-radius: var(--sol-radius-sm); --sol-text: var(--sol-well-text); --sol-muted: var(--sol-well-text); }
.strip { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 14px; border-bottom: var(--sol-border); }
.strip h2, .strip h3 { margin: 0; font-family: var(--sol-font-display); font-size: 20px; font-weight: 600; line-height: 1.2; }
.stamp { flex: none; width: 76px; height: 76px; border-radius: 50%; background: var(--sol-stamp); color: var(--sol-ink); border: var(--sol-ow) solid var(--sol-ink); box-shadow: var(--sol-shadow-sm); display: inline-flex; align-items: center; justify-content: center; transform: rotate(-6deg); font-family: var(--sol-font-display); font-weight: 700; font-size: 34px; line-height: 1; }
.stamp > span { width: 62px; height: 62px; border-radius: 50%; border: 2px dashed currentColor; display: inline-flex; align-items: center; justify-content: center; }
.tilt { transform: rotate(-4deg); }
.candy > i, .candy > span { background: repeating-linear-gradient(135deg, var(--stk, var(--sol-sun)) 0 8px, var(--stk-2, var(--sol-sun-2)) 8px 16px); }
.count-pill { position: relative; display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px; background: var(--sol-surface); color: var(--sol-text); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; line-height: 1; }
.strip .count-pill, .sticker .count-pill { background: var(--sol-well); color: var(--sol-well-text); border-color: var(--sol-ink); }
/* The mascot's speech bubble: tail at the top left, pointing up at the mascot. */
.bubble { position: relative; display: inline-flex; align-items: center; min-height: 38px; padding: 6px 14px; border-radius: 19px; background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); box-shadow: var(--sol-shadow-hard); font-size: 14px; font-weight: 800; }
.bubble::before { content: ""; position: absolute; left: 16px; top: -8px; width: 12px; height: 12px; background: inherit; border-left: var(--sol-border); border-top: var(--sol-border); border-top-left-radius: 3px; transform: rotate(45deg); }
.mascot { flex: none; display: inline-flex; line-height: 0; }
.mascot svg { display: block; }
/* A page title is never cut ("Routi…" at large text). In the screen headers the small
   mascot gives way first (it narrows, and from the first accessibility size it is not drawn),
   then the title wraps between words ("Wake / schedule"). */
:is(.plan-head, .home-head, .progress-head) > .mascot { flex-shrink: 100; min-width: 0; overflow: hidden; }
:host([bigtext]) :is(.plan-head, .home-head, .progress-head) > .mascot { display: none; }
:is(.plan-head, .home-head, .progress-head) h1:not(.x) { white-space: normal; text-wrap: balance; text-overflow: clip; }
/* Today's greeting (one line) wraps too from the first accessibility size, with its
   mascot stepping aside, so "Good afternoon" is never "Good aft…". */
:host([bigtext]) .today-head > .mascot { display: none; }
:host([bigtext]) .today-head > h1.greet:not(.x) { white-space: normal; text-wrap: balance; line-height: 1.15; text-overflow: clip; }
/* Checkboxes and sliders in the sticker look. */
input[type="checkbox"] { -webkit-appearance: none; appearance: none; flex: none; width: 24px; height: 24px; margin: 0; border-radius: 7px; border: var(--sol-border); background: var(--sol-soft) center / 16px 16px no-repeat; cursor: pointer; }
input[type="checkbox"]:checked { background-color: var(--sol-mint); background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%231f1a14' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12.5l4.5 4.5L19 7.5'/%3E%3C/svg%3E"); }
input[type="range"] { accent-color: var(--sol-sun); }
/* ---- Desktop layout. Everything here sits under
   :host([layout="desktop"]) (set by panel/index.js _watchLayout at 900px and wider), so the phone
   is untouched. The host contains layout: position:fixed boxes (rail, compact title, dialogs,
   toast) are then placed in the panel's own box, never over Home Assistant's sidebar. */
:host([layout="desktop"]) { --rail-w: calc(232px + env(safe-area-inset-left, 0px)); contain: layout; }
:host([layout="desktop"]) .app { box-sizing: border-box; padding-left: var(--rail-w); }
:host([layout="desktop"]) .scroller { padding: 20px 32px calc(48px + var(--ptr-gap) + var(--dock-pad, 0px)); }
:host([layout="desktop"][sub-bar]) .scroller { padding-bottom: calc(48px + var(--ptr-gap) + var(--dock-pad, 0px)); }
:host([layout="desktop"]) .card.errstate { max-width: 560px; margin-inline: auto; }
:host([layout="desktop"]) .wrap { max-width: 1280px; touch-action: auto; }
:host([layout="desktop"]) .navbar { left: var(--rail-w); }
/* The rail: + chat button on top, the four tabs as rows, Plan's or Progress's pages under their
   tab while it is open. .inner and .tablist stay in the markup (roles and labels are unchanged)
   but take no box, so the tabs, the + button and the page list are one column ordered below. */
:host([layout="desktop"]) .tabbar {
  left: 0; right: auto; top: 0; bottom: 0; width: var(--rail-w); box-sizing: border-box;
  flex-direction: column; justify-content: flex-start; align-items: stretch; gap: 4px;
  padding: calc(20px + env(safe-area-inset-top, 0px)) 14px calc(20px + env(safe-area-inset-bottom, 0px)) calc(14px + env(safe-area-inset-left, 0px)); overflow-x: hidden; overflow-y: auto;
  border-top: 0; border-right: var(--sol-border);
}
:host([layout="desktop"]) .tabbar .inner, :host([layout="desktop"]) .tabbar .tablist { display: contents; }
:host([layout="desktop"]) .tabpill, :host([layout="desktop"]) .subpill { display: none; }
:host([layout="desktop"]) .tab { order: 10; flex: none; width: 100%; box-sizing: border-box; flex-direction: row; justify-content: flex-start; gap: 12px; min-height: 48px; padding: 0 14px 0 10px; border: var(--sol-ow) solid transparent; border-radius: var(--sol-radius-pill); font-size: 16px; font-weight: 600; color: var(--sol-text); text-align: left; transition: background-color var(--sol-dur-fast) ease; }
/* Plan 10 (the default above), its pages 15, Manage 20, Progress 30, its pages
   35, Home 40. */
:host([layout="desktop"]) .tab[data-tab="manage"] { order: 20; }
:host([layout="desktop"]) .tab[data-tab="progress"] { order: 30; }
:host([layout="desktop"]) .tab[data-tab="home"] { order: 40; }
:host([layout="desktop"]) .tab.sel { background: var(--sol-sun); border-color: var(--sol-outline); box-shadow: var(--sol-shadow-sm); color: var(--sol-ink); transition: none; }
:host([layout="desktop"]) .tab .tabicon, :host([layout="desktop"]) .tab.sel .tabicon { position: static; flex: none; width: 28px; height: 28px; transition: none; transform: none; }
:host([layout="desktop"]) .tab.sel .tabicon ha-icon { transition: none; }
:host([layout="desktop"]) .tab.sel ha-icon, :host([layout="desktop"]) .tab ha-icon { --mdc-icon-size: 24px; }
:host([layout="desktop"]) .tab .tabbadge { right: 14px; top: 50%; margin-top: -10px; }
:host([layout="desktop"]) .tabbar .tablist .tab:nth-child(2) { margin-right: 0; }
:host([layout="desktop"]) .tab.capture { position: static; order: -1; width: 100%; margin: 0 0 16px; min-height: 52px; justify-content: center; gap: 8px; padding: 0 16px; background: var(--sol-accent); color: var(--sol-on-fill); border: var(--sol-border); box-shadow: var(--sol-shadow-hard); font-size: 17px; transition: transform 180ms var(--sol-ease-pop), box-shadow 180ms var(--sol-ease-pop); }
:host([layout="desktop"]) .tab.capture::after { content: "Talk to Sol"; }
:host([layout="desktop"]) .capture-btn { width: auto; height: auto; margin: 0; border: 0; border-radius: 0; background: none; box-shadow: none; color: inherit; transform: none; transition: none; }
:host([layout="desktop"]) .capture-btn ha-icon { --mdc-icon-size: 24px; }
:host([layout="desktop"]) .tab.capture:active { transform: translate(1px, 2px); box-shadow: 1px 1px 0 var(--sol-shadow-c); transition-duration: 40ms; }
:host([layout="desktop"]) .subclip { position: static; order: 15; margin: 0; padding: 0; overflow: visible; pointer-events: auto; }
:host([layout="desktop"]) .subclip:has(.seg[data-for="progress"]) { order: 35; }
:host([layout="desktop"]:not([sub-bar])) .subclip { display: none; }
:host([layout="desktop"]) .subbar { display: block; padding: 2px 0 6px 24px; background: none; border-top: 0; transform: none; opacity: 1; visibility: visible; transition: none; }
:host([layout="desktop"]) .subbar .seg { flex-direction: column; gap: 2px; max-width: none; padding-left: 8px; background: none; border: 0; border-left: 2px solid var(--sol-line); border-radius: 0; }
:host([layout="desktop"]) .subtab { flex: none; justify-content: flex-start; min-height: 40px; padding: 0 14px; border-radius: var(--sol-radius-pill); font-size: 15px; color: var(--sol-text); text-align: left; transition: background-color var(--sol-dur-fast) ease; }
:host([layout="desktop"]) .subtab.sel { background: var(--sol-soft); box-shadow: inset 0 0 0 2px var(--sol-outline); color: var(--sol-text); transition: none; }
:host([layout="desktop"]) .subtab:focus-visible { outline-offset: -2px; }
/* Toasts: bottom centre of the content column, with or without a dialog open; beside the chat
   drawer when it is open. */
:host([layout="desktop"]) .toast { left: calc(var(--rail-w) + 32px); right: 32px; top: auto; bottom: 28px; }
/* With a dialog open the toast goes to the top of the column, as on the phone, clear of the dialog's buttons. */
:host([layout="desktop"][sheet-open]) .toast { left: calc(var(--rail-w) + 32px); right: 32px; top: 12px; bottom: auto; }
:host([layout="desktop"][chat-open]) .toast { right: calc(480px + 32px); }
/* The status dock at the bottom of the content column; a toast rises above it. */
:host([layout="desktop"]) .statusdock { left: calc(var(--rail-w) + 32px); right: 32px; bottom: 28px; }
:host([layout="desktop"][status-dock]:not([sheet-open])) .toast { bottom: calc(28px + var(--dock-h, 0px)); }
/* Pointer cursor and hover (mouse only; focus rings are unchanged). */
:host([layout="desktop"]) :is(button, [role="button"], [role="tab"], [data-act], summary, label:has(> input[type="checkbox"]), select) { cursor: pointer; }
:host([layout="desktop"]) :is(button, [data-act]):disabled, :host([layout="desktop"]) [aria-disabled="true"] { cursor: default; }
@media (hover: hover) {
  :host([layout="desktop"]) :is(.btn, .chip, .pill, .short, .minibtn, .tile, .dtile, .gl, .foldcard, .planadd, button.card, .topbar .iconbtn):hover:not(:active):not(:disabled) { transform: translate(-1px, -1px); box-shadow: 3px 4px 0 var(--sol-shadow-c); }
  :host([layout="desktop"]) .row:is(button, [data-act]):hover:not(:active), :host([layout="desktop"]) button.main:hover:not(:active) { background: var(--sol-surface-2); }
  :host([layout="desktop"]) .iconbtn:hover:not(:active):not(:disabled), :host([layout="desktop"]) .sheet-x:hover { background: var(--sol-soft); }
  :host([layout="desktop"]) .tab:not(.sel):not(.capture):hover, :host([layout="desktop"]) .subtab:not(.sel):hover { background: var(--sol-soft); }
  :host([layout="desktop"]) .link-inline:hover, :host([layout="desktop"]) .toast-act:hover { text-decoration: underline; }
}
/* Reduced motion: last in this file, so it overrides every motion rule above. */
@media (prefers-reduced-motion: reduce) {
  .scrim, .sheet, .toast, .iconbtn.spinning ha-icon, .chip.pending ha-icon, .tab-enter, .check.drawn, .check.drawn path, .skel::after, .scrim.closing, .scrim.closing .sheet { animation: none !important; }
  .check.drawn path { stroke-dashoffset: 0; }
  button.card, .tab .tabicon, .row.completing .title, .sheet { transition: none; }
  .tab:active .tabicon, button.card:active { transform: none; }
  .navbar, .swipe > .row, .swipe > .sw-bg, .swipe.holding > .row, .swipe.lift > .row { transition: none; }
  .swipe.armed > .sw-bg > span, .swipe.swiped.fresh > .row, .swipe.back > .row, .swipe.nudge > .row { animation: none !important; }
  .swipe.holding > .row, .swipe.lift > .row { transform: none; }
  .swipe > .sw-bg > span { transform: none; }
  .fx { display: none; }
  .reordering > .steped { transition: none; }
  .reordering > .steped.lifted { scale: none; }
  .toast.out, :host([sheet-open]) .toast.out, .content-in, .scrim::before { animation: none !important; transition: none !important; }
  .sheet[data-page="head"] > .sheet-body.pg-in-fwd, .sheet[data-page="head"] > .sheet-body.pg-in-back { animation: none !important; }
  .ptr.armed .mascot svg, .ptr.loading .mascot svg, .ptr.loading .ptr-in, .ptr.loading.done .ptr-in { animation: none !important; }
  .errstate .btn.trying ha-icon { animation: none; }
  .scroller > .wrap { transition: none; }
  .ptr.loading.done .ptr-in { opacity: 0; }
  .tabpill, .tab, .tab.sel, .tab .tabicon, .tab.sel .tabicon, .tab.sel .tabicon ha-icon, .subbar, :host([sub-bar]) .subbar, .subtab, .subtab.sel, .subpill { transition: none !important; }
  .subpill { scale: 1; }
}
`;

// Every pixel font size follows --u (the iPhone text-size setting). Area style modules
// (styles-plan.js, styles-views.js) go through the same function in panel/index.js.
// Pixel line-heights scale the same way, so a line box always grows with its text (unitless
// line-heights already do).
export const scaleFonts = (css) =>
  css
    .replace(/font-size: (\d+(?:\.\d+)?)px/g, "font-size: calc($1px * var(--u, 1))")
    .replace(/line-height: (\d+(?:\.\d+)?)px/g, "line-height: calc($1px * var(--u, 1))");
export const STYLES = scaleFonts(STYLES_RAW);

// One sticker press for every outlined sticker control: it presses down into its shadow at
// once (40 ms) and pops back with a slight overshoot (180 ms, --sol-ease-pop), shadow included.
// panel/index.js appends this after every area stylesheet, so it wins over their base rules at the
// same specificity; area files keep only what differs (a background, a disabled look).
// To make a new control a sticker, add its rest selector to the first list and its pressed
// selector to the second. Plain rows keep the background press (.row:active).
// Reduced motion: the shadow still collapses (a shape change, not motion); no move, no transition.
const PRESS_REST =
  ".btn, .chip, .pill, .short, .minibtn, .duechips button, .tile, .dtile, .gl, .foldcard, .planadd, .roomhead .alloff, .topbar .iconbtn, .hero-check, .hero-go, .capture-btn, .np-in, .tc-in, .remote button, .chat-mic, .chat-send, .chat-reccancel";
const PRESS_DOWN =
  ".btn:active, .chip:active, .pill:active, .short:active, .minibtn:active, .duechips button:active, .tile:active, .dtile:active, .gl:active, .foldcard:active, .planadd:active, .roomhead .alloff:active, .topbar .iconbtn:active, .hero-check:active, .hero-go:active, .tab.capture:active .capture-btn, .npill:active .np-in, .topchip:active .tc-in, .remote button:active, .chat-mic:active:not([disabled]), .chat-send:active:not([disabled]), .chat-reccancel:active";
// .holding (a long-press on a Home tile, scene or mode chip, panel/events.js) shrinks the pressed
// sticker a little more while the hold runs.
export const STYLES_PRESS = `
${PRESS_REST} { transition: transform 180ms var(--sol-ease-pop), box-shadow 180ms var(--sol-ease-pop); }
${PRESS_DOWN} { transform: translate(1px, 2px); box-shadow: 1px 1px 0 var(--sol-shadow-c); transition-duration: 40ms; }
.tile.holding, .chip.holding { transform: translate(1px, 2px) scale(0.97); box-shadow: 1px 1px 0 var(--sol-shadow-c); transition: transform 330ms linear, box-shadow 40ms linear; }
@media (prefers-reduced-motion: reduce) {
  ${PRESS_REST} { transition: none; }
  ${PRESS_DOWN}, .tile.holding, .chip.holding { transform: none; }
}
`;
