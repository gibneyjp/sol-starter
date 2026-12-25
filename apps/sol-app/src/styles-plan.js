// CSS for the Plan tab: the header with the small mascot, the
// dashboard's cards, each sub-page's card (Routines, Habits, Tasks) under a coloured header
// strip, the rows inside, Manage, the wake page and the sheets opened from Plan. Loaded after styles.js, so rules
// here win. Use the --sol-* variables and utility classes from styles.js; font sizes in px are
// scaled like the rest.
//
// Plan's markup is split into many sections (see _sec in panel/habits.js and tasks.js), each a
// sibling <div data-sec="plan-..."> of #content, so a check-off redraws one group, not the page.
// A section "card" is therefore drawn from several of those siblings: the header piece (the strip)
// has the top outline and corners, every body piece has the side outlines, and the last piece
// before the next header has the bottom outline and corners. Each piece draws the hard shadow;
// the next piece's background covers the part that would fall inside the card.

const HEAD = `:is([data-sec="plan-routines"], [data-sec="plan-habits"], [data-sec="plan-tasks"])`;
const BODY = `:is([data-sec="plan-routines-body"], [data-sec^="plan-routine-"], [data-sec="plan-habits-body"], [data-sec^="plan-part-"], [data-sec^="plan-tasks-"], [data-sec^="plan-group-"])`;
// What follows the last piece of a section card.
const NEXT = `:is([data-sec="plan-habits"], [data-sec="plan-tasks"], [data-sec="plan-manage"], [data-sec="plan-habits-done"])`;
const PIECE = `#content > :is(${HEAD}, ${BODY})`;
const LAST = `${PIECE}:is(:has(+ ${NEXT}), :last-child)`;
const B = `#content > ${BODY}`;
const TASKS = `#content > [data-sec^="plan-group-"]`;
const SUBPAGE = `#content:has(> :is([data-sec="plan-routines"], [data-sec="plan-habits"], [data-sec="plan-tasks"]))`;
const DASH = `#content:has(> [data-sec="plan-dash-tiles"])`;

export const STYLES_PLAN = `
/* Header: "Plan" in the display font with the small mascot beside it, the date at the right,
   then the bell and refresh buttons (and Home Assistant's menu at the far left on phones). The
   parts come from _topbar (panel/index.js via _planTitle); .topbar steps aside. */
.plan-head { display: flex; align-items: center; gap: 8px; min-height: 44px; margin: 0 0 4px; }
/* The title gives way to the round buttons at large text: it stops growing at 38px and
   can shrink (ellipsis) rather than squeeze the buttons. Unscaled form (min()) on purpose. */
.plan-head h1 { flex: 0 1 auto; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: min(calc(30px * var(--u, 1)), 38px); line-height: 1.25; }
.plan-head .topbar { display: contents; }
/* Focus lands on the title after an in-page move (panel/index.js _focusTitle); no ring for it. */
.plan-head h1:focus { outline: none; }
.plan-head .topbar > .spacer { display: none; }
.plan-head .topbar > [data-act="menu"] { order: -1; }
.plan-head + .banner { margin-top: 8px; }

/* Fixing a past day: a pill under the title on Routines and Habits. */
.planpast { display: flex; align-items: center; gap: 8px; margin: 6px 0 2px; padding: 0 4px 0 12px; min-height: 44px; border-radius: var(--sol-radius-pill); background: var(--sol-sun); color: var(--sol-ink); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); font-size: 15px; font-weight: 700; --sol-accent-ink: var(--sol-ink); }
.planpast ha-icon { --mdc-icon-size: 18px; }
.planpast span { flex: 1; min-width: 0; }
.planpast .link-inline { color: var(--sol-ink); text-decoration: underline; }

/* Section cards, built from the pieces (see the note at the top of this file). */
${PIECE} { display: flow-root; background: var(--sol-surface); color: var(--sol-text); border-left: var(--sol-border); border-right: var(--sol-border); box-shadow: var(--sol-shadow-hard); }
#content > ${HEAD} { margin-top: 14px; border-top: var(--sol-border); border-radius: var(--sol-radius) var(--sol-radius) 0 0; overflow: hidden; }
${LAST} { border-bottom: var(--sol-border); border-bottom-left-radius: var(--sol-radius); border-bottom-right-radius: var(--sol-radius); overflow: hidden; }
/* A folded section is its strip alone. */
#content > ${HEAD}:is(:has(+ ${NEXT}), :last-child) .planhead { border-bottom: 0; }
/* Pieces after the first are divided by the dashed line, drawn on their first child. */
${B} + ${B} > :first-child { border-top: var(--sol-dash); }
/* Cards inside a piece are just its contents. */
${B} .card { background: transparent; border: 0; border-radius: 0; box-shadow: none; overflow: visible; margin: 0; }

/* The header strip: slim, without the page's name (the big title above says it): the count in
   words at the left and the day stepper as a well at the right on Routines and Habits. */
.planhead { justify-content: space-between; flex-wrap: wrap; gap: 0 8px; }
.planhead.slim { min-height: 40px; padding: 4px 6px 4px 14px; }
.plancount { margin: 0; flex: 1 1 auto; min-width: 0; font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; line-height: 1.2; }
/* One chevron icon everywhere; open turns it up. _planAfterFold animates the turn. */
[data-sec^="plan-"] [aria-expanded="true"] .chev { transform: rotate(180deg); }
.planfolding { overflow: hidden; }
.daynav { display: flex; align-items: center; height: 36px; margin: 0; border: var(--sol-ow) solid var(--sol-ink); border-radius: var(--sol-radius-pill); box-shadow: var(--sol-shadow-sm); font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; }
.daynav span { min-width: 48px; text-align: center; white-space: nowrap; }
.daynav .iconbtn { width: 44px; height: 44px; margin: -4px 0; border-radius: 22px; color: var(--sol-well-text); --mdc-icon-size: 20px; }
.daynav .iconbtn[disabled] { opacity: 0.3; }

/* Small caps labels inside a card: a part of the day (Morning...) or a task group (Overdue...).
   The whole bar is the 44 px tap target where it folds. */
.plansub { display: flex; align-items: center; gap: 8px; min-height: 36px; margin: 10px 4px 6px; font-family: var(--sol-font-display); font-size: 15px; font-weight: 600; color: var(--sol-muted); }
${B} > .plansub {
  margin: 0; min-height: 44px; padding: 0 14px; background: var(--sol-soft); color: var(--sol-muted-on-soft);
  font-size: 12px; font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase;
}
.plansub .count { font-family: var(--sol-font-body); font-weight: 700; letter-spacing: 0; font-variant-numeric: tabular-nums; }
.plansub.bad { color: var(--sol-bad); }
.plansub .parthead { flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 8px; min-height: 44px; font: inherit; color: inherit; letter-spacing: inherit; text-transform: inherit; text-align: left; }
.plansub .parthead .chev { --mdc-icon-size: 20px; margin-left: auto; color: var(--sol-muted); }
/* On the soft band the labels, counts and chevrons use --sol-muted-on-soft (AA at night). */
${B} > .plansub:not(.folded) :is(.count, .chev) { color: var(--sol-muted-on-soft); }
.plansub .link { margin: 0 -8px 0 auto; padding: 0 8px; min-height: 44px; display: inline-flex; align-items: center; font-family: var(--sol-font-body); font-size: 13px; font-weight: 800; letter-spacing: 0; text-transform: none; color: var(--sol-accent-ink); }
/* A finished part of the day, folded: a row with a filled check, "Morning" and "3 of 3 done". */
${B} > .plansub.folded { min-height: 52px; padding: 0 14px 0 16px; background: none; color: var(--sol-text); font-size: 16px; letter-spacing: 0; text-transform: none; }
.plansub.folded .count { font-size: 13.5px; color: var(--sol-muted); }
.plansub.folded .check { margin-right: 4px; }
.plansub.folded .chev { color: var(--sol-text); }
.plangap { margin-top: 12px; }
/* A ticked task's row closing after its 7 s (panel/tasks.js _taskHideDue). */
.task-gone { overflow: hidden; pointer-events: none; }
/* Completed at the bottom of Tasks: finished rows are quieter than open ones. */
.taskhist .row.done .title { color: var(--sol-muted); }
/* Empty states: one short line with an action. */
.planempty { margin: 0 4px; font-size: 15px; font-weight: 700; color: var(--sol-muted); display: flex; flex-wrap: wrap; align-items: center; column-gap: 4px; min-height: 44px; }
${B} > .planempty { margin: 0; padding: 6px 16px; min-height: 56px; }
.planempty .link-inline { padding: 0 4px; margin-left: -4px; }

/* Rows: one rhythm for habits, routine steps and tasks. */
[data-sec^="plan-"] .row { min-height: 56px; padding: 8px 14px 8px 16px; }
/* The title button fills the row's height, so the whole row is a 44px+ target. */
[data-sec^="plan-"] .row > button.main { align-self: stretch; display: flex; flex-direction: column; justify-content: center; margin: -8px 0; padding: 8px 0; }
[data-sec^="plan-"] .row .title { font-size: 15.5px; }
/* Status lines wrap to a second line at large text rather than being cut off, never a third. */
[data-sec^="plan-"] .row .sub { font-size: 12.5px; white-space: normal; }
[data-sec^="plan-"] .row .title .sub { display: inline; }
[data-sec^="plan-"] .streak { color: var(--sol-muted); font-weight: 700; }
/* Habit time cues as small stickers: due now in sun, overdue in tomato. */
${B} .row .sub .when.now, ${B} .row .sub .when.overdue {
  display: inline-block; padding: 0 7px; border-radius: 9px; border: 2px solid var(--sol-outline); color: var(--sol-ink);
  background: var(--sol-sun); font-size: 11px; font-weight: 800; line-height: 15px; white-space: nowrap; vertical-align: 1px;
}
${B} .row .sub .when.overdue { background: var(--sol-tomato); }
/* At large text beside a habit's Min button a cue that doesn't fit ("keep your 3-day
   streak") wraps inside its sticker instead of being cut off. */
${B} .row .sub .mp:has(> .when.now, > .when.overdue) { max-width: 100%; }
${B} .row .sub .when.now, ${B} .row .sub .when.overdue { white-space: normal; max-width: 100%; box-sizing: border-box; }
/* At large text a habit's time cue is the clock, then the cue alone as its sticker
   (rows.js draws both forms), so "7:00 PM · overdue" never breaks inside its sticker beside Min:
   the sticker goes to its own line whole. */
${B} .row .sub .mp:is(:has(> .cue-clock), :has(> .cue-split)), :host([bigtext]) ${B} .row .sub .mp:has(> .cue-whole) { display: none; }
:host([bigtext]) ${B} .row .sub .mp:is(:has(> .cue-clock), :has(> .cue-split)) { display: block; }

/* Routines: the name with a status chip and "4 of 6 steps", a candy-stripe bar, the steps, then
   Continue (sun) or Start (outlined) and Mark the rest done side by side. */
/* At large text the step count drops under the name rather than squeeze it; a name that still
   does not fit ends in an ellipsis. */
.card.routine .rhead { display: flex; flex-wrap: wrap; align-items: center; gap: 0 8px; min-height: 44px; padding: 6px 14px 0 16px; }
.card.routine .rname { flex: 0 1 auto; min-width: 0; font-size: 16px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.card.routine .rname .parthead { max-width: 100%; }
.card.routine .rname .parthead { display: inline-flex; align-items: center; gap: 4px; min-height: 44px; font: inherit; color: inherit; text-align: left; }
.card.routine .rname .parthead ha-icon { --mdc-icon-size: 18px; color: var(--sol-muted); }
.rchip { flex: none; display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 10px; background: var(--stk, var(--sol-sky)); color: var(--sol-ink); border: 2px solid var(--sol-outline); font-size: 11.5px; font-weight: 800; white-space: nowrap; }
/* The chip is as wide for "Done" as for "In progress", so a routine that starts or
   finishes never moves its step count onto another line (and every step under it) at large text. */
.card.routine .rchip { min-width: calc(5.6em + 18px); justify-content: center; }
.card.routine .rcount { flex: none; margin-left: auto; font-size: 13px; font-weight: 800; white-space: nowrap; font-variant-numeric: tabular-nums; }
.card.routine > .progress { margin: 4px 14px 10px 16px; background: var(--sol-soft); }
.card.routine > .list { border-top: var(--sol-dash); }
.steprow { display: flex; align-items: center; gap: 8px; }
.steprow > .row { flex: 1; min-width: 0; }
.short { flex: none; min-width: 72px; min-height: 44px; padding: 0 14px; margin-right: 14px; border: var(--sol-border); border-radius: var(--sol-radius-pill); background: var(--sol-surface); box-shadow: var(--sol-shadow-sm); font-family: var(--sol-font-display); font-size: 14px; font-weight: 600; color: var(--sol-text); }
/* A habit's inline "Min" on Plan → Habits, the routine step's Short button in a habit row. */
.row > .short.hmin { min-width: 56px; padding: 0 12px; margin-right: 0; }
.card.routine .rfoot { display: flex; flex-wrap: wrap; gap: 10px; padding: 10px 14px 14px 16px; border-top: var(--sol-dash); }
/* The room a finished routine's buttons leave until the next visit (rows.js): blank, no rule. */
.card.routine .rfoot:empty { border-top-color: transparent; }
/* Each label stays on one line; when both do not fit side by side the second button takes its
   own row. */
.card.routine .rfoot .btn { flex: 1 1 auto; width: auto; min-height: 44px; padding: 0 12px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: 16px; line-height: 1.2; white-space: nowrap; }
.card.routine .rfoot .btn ha-icon { --mdc-icon-size: 18px; flex: none; }
.card.routine .rfoot .btn.rstart { white-space: normal; }

/* Tasks: "Add a task" is a pill with a sun plus; the groups are small caps labels; checkboxes
   are square; overdue dates are tomato "late" chips and a focused task's star is a grape chip. */
${B} .planadd { min-height: 44px; width: calc(100% - 28px); margin: 10px 14px 12px; padding: 0 16px 0 10px; gap: 8px; border-radius: var(--sol-radius-pill); background: var(--sol-surface); border: var(--sol-border); box-shadow: var(--sol-shadow-hard); }
/* The press is STYLES_PRESS; this rule outranks it, so it repeats the shadow (keep the two equal). */
${B} .planadd:active { box-shadow: 1px 1px 0 var(--sol-shadow-c); background: var(--sol-surface); }
.planadd .check { width: 26px; height: 26px; background: var(--sol-sun); color: var(--sol-ink); border: 2px solid var(--sol-outline); }
.planadd .check ha-icon { --mdc-icon-size: 18px; }
.planadd .title { font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; }
${TASKS} .check { border-radius: 8px; }
${TASKS} .row .sub .late { display: inline-block; padding: 0 7px; border-radius: 9px; background: var(--sol-tomato); color: var(--sol-ink) !important; border: 2px solid var(--sol-outline); font-size: 11px; font-weight: 800; line-height: 15px; white-space: nowrap; vertical-align: 1px; }
${TASKS} .star.on { position: relative; isolation: isolate; gap: 4px; margin: -8px -4px -8px 0; padding: 0 10px 0 8px; color: var(--sol-ink); font-size: 12px; font-weight: 800; }
${TASKS} .star.on::before { content: ""; position: absolute; left: 0; right: 0; top: 50%; height: 24px; transform: translateY(-50%); z-index: -1; border-radius: 12px; background: var(--sol-grape); border: 2px solid var(--sol-outline); box-shadow: var(--sol-shadow-sm); }
${TASKS} .star.on::after { content: "Focus"; }
${TASKS} .star.on ha-icon { --mdc-icon-size: 14px; }
/* Overdue is the only red on Plan: high priority uses the accent instead. */
[data-sec^="plan-"] .prio { color: var(--sol-accent-ink) !important; }
[data-sec^="plan-"] .check.prio { border-color: var(--sol-accent-ink) !important; }
.planmore { min-height: 44px; font-family: var(--sol-font-display); font-size: 16px; font-weight: 600; color: var(--sol-text); }
[data-sec^="plan-"] .row.planmore { min-height: 52px; }

/* Manage and the wake page keep ordinary cards; the heading matches the strips' type. */
[data-sec="plan-manage"] > h2 { margin: 24px 0 8px; font-weight: 600; }

/* Habit history sheet: a calendar grid of the last six weeks, each day a small sticker square
   (done mint, minimum sky, missed tomato, skipped soft and dashed), today ringed in ink. */
.heat { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; padding: 12px 16px; }
.heat b { font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; text-align: center; color: var(--sol-muted); }
.hd { display: block; aspect-ratio: 1; border-radius: 8px; background: var(--sol-soft); border: 2px solid transparent; }
.heat-key .hd { width: 14px; height: 14px; display: inline-block; vertical-align: -2px; margin-right: 4px; border-radius: 4px; }
.hd.good { background: var(--sol-mint); border-color: var(--sol-outline); }
.hd.min { background: var(--sol-sky); border-color: var(--sol-outline); }
.hd.bad { background: var(--sol-tomato); border-color: var(--sol-outline); }
.hd.skip { border: 2px dashed var(--sol-muted); }
.hd.open { background: none; border: 2px dashed var(--sol-line); }
.hd.future { opacity: 0.35; }
.hd.today { outline: var(--sol-ow) solid var(--sol-outline); outline-offset: 1px; }
.heat-key { display: flex; flex-wrap: wrap; gap: 6px 14px; padding: 0 16px 14px; font-size: 13px; font-weight: 700; color: var(--sol-muted); }

/* Sheets opened from Plan. Day pickers: seven even columns, the box above its day, so the week
   never wraps to a ragged second row. */
[data-form="habit"] .daypick, [data-form="routine"] .daypick { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 0 2px; }
[data-form="routine"] .daypick > .sub { grid-column: 1 / -1; padding-top: 4px; }
[data-form="habit"] .daypick label, [data-form="routine"] .daypick label { flex-direction: column; justify-content: center; gap: 2px; min-width: 0; padding: 4px 0; font-size: 13px; }
/* A day that's off shows its time faded, not as if it would ring. */
[data-form="wake-week"] input[type="time"]:disabled { opacity: 0.35; }
/* Task sheet: "Move to" on its own line and every choice visible, rather than one scrolled away. */
#sheet .duechips[aria-label="Move to"] { flex-wrap: wrap; overflow: visible; padding: 0 0 4px; }
/* "Date…": a chip with the native date field laid over it, so one tap opens iOS's date picker. */
#sheet .duechips .datechip { position: relative; flex: none; display: inline-flex; align-items: center; white-space: nowrap; padding: 6px 14px; min-height: 44px; border-radius: var(--sol-radius-pill); background: var(--sol-surface); border: var(--sol-border); box-shadow: var(--sol-shadow-sm); font-size: 15px; font-weight: 800; }
#sheet .duechips .datechip input { position: absolute; inset: -3px; width: calc(100% + 6px); height: calc(100% + 6px); margin: 0; padding: 0; border: 0; opacity: 0; font-size: max(16px, 1em); -webkit-appearance: none; appearance: none; }
#sheet .duechips .datechip:focus-within { outline: 3px solid var(--sol-focus); outline-offset: 3px; }
/* The composer's due chips wrap to a second line rather than clip "No date" at 390 pt. */
[data-form="task"] .duechips { flex-wrap: wrap; overflow: visible; }
#sheet .duechips[aria-label="Move to"] > .sub { flex-basis: 100%; margin: 0 4px; font-size: 13px; color: var(--sol-muted); }

/* The Plan dashboard (panel/plan.js; condensed to fit one phone screen at default text
   size under both bars): a 2 x 2 grid of the Progress glance's stickers (styles-views.js .gl),
   one card with the next routine and up to three rows, then Wake and the Sol chat side by side. */
/* .glance.dtiles: .glance (styles-views.js, later in the bundle) sets margin 0 0 4px. */
.glance.dtiles { margin: 8px 0 0; gap: 10px; }
.dtiles .gl { min-height: 84px; }
.dtiles .gl .s { white-space: nowrap; }
.dtiles .gl .v.icon ha-icon { --mdc-icon-size: 26px; }
.dline { display: flex; align-items: center; gap: 10px; margin: 0; padding: 12px 16px; min-height: 52px; font-size: 15px; font-weight: 700; color: var(--sol-muted); }
.dlabel { display: flex; align-items: center; gap: 6px; font-family: var(--sol-font-display); font-size: 12px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: var(--sol-muted); margin-bottom: 2px; }
.dchip { display: inline-flex; align-items: center; height: 24px; padding: 0 9px; border-radius: 12px; background: var(--stk, var(--sol-sun)); color: var(--sol-ink); border: 2px solid var(--sol-outline); font-size: 12.5px; font-weight: 800; white-space: nowrap; letter-spacing: 0; text-transform: none; }
.dchip.quiet { background: var(--sol-soft); color: var(--sol-muted-on-soft); }
.dminis { display: flex; gap: 10px; margin-top: 12px; }
.dmini {
  flex: 1 1 0; min-width: 0; min-height: 52px; display: flex; align-items: center; gap: 10px; padding: 6px 12px; text-align: left;
  background: var(--sol-surface); color: var(--sol-text); border: var(--sol-border); border-radius: var(--sol-radius); box-shadow: var(--sol-shadow-hard);
}
.dmini > ha-icon { flex: none; width: 34px; height: 34px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-soft); border: 2px solid var(--sol-outline); --mdc-icon-size: 19px; }
.dmini .main { min-width: 0; display: flex; flex-direction: column; }
.dmini .title { font-size: 15px; font-weight: 800; line-height: 1.2; }
.dmini .sub { font-size: 13px; font-weight: 700; line-height: 1.25; color: var(--sol-muted); overflow-wrap: break-word; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
:host([bigtext]) .dminis { flex-direction: column; }
#content > [data-sec="plan-manage"] .row > ha-icon:first-child { flex: none; width: 36px; height: 36px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--sol-soft); border: 2px solid var(--sol-outline); --mdc-icon-size: 20px; }

/* ---- Desktop. The columns start when the content column
   is 700px wide (container .app, named in styles-today.js); narrower, the phone layout stands
   (full width). Routines, Habits and Tasks flow their cards in two balanced columns (multi-column,
   so cards of different heights pack without gaps): the page's header strip spans both, and each
   body piece, drawn on the phone as part of one joined card, becomes a card of its own. The
   dashboard is a grid of its cards, three columns from 1000px. */
@container solapp (min-width: 764px) {
  :host([layout="desktop"]) ${SUBPAGE} { columns: 2; column-gap: 24px; }
  :host([layout="desktop"]) ${SUBPAGE} > :is([data-sec="head"], ${HEAD}, [data-sec="plan-past"], [data-sec="status"]) { column-span: all; }
  :host([layout="desktop"]) ${SUBPAGE} > :is(${BODY}, [data-sec="plan-habits-done"], [data-sec="plan-manage"]) { break-inside: avoid; }
  :host([layout="desktop"]) ${SUBPAGE} > ${HEAD} { margin: 14px 0 16px; border: var(--sol-border); border-radius: var(--sol-radius); }
  :host([layout="desktop"]) ${SUBPAGE} > ${HEAD} .planhead { border-bottom: 0; }
  :host([layout="desktop"]) ${SUBPAGE} > ${BODY} { margin: 0 0 16px; border: var(--sol-border); border-radius: var(--sol-radius); overflow: hidden; }
  :host([layout="desktop"]) ${SUBPAGE} > ${BODY} > :first-child { border-top: 0; }
  :host([layout="desktop"]) ${SUBPAGE} > ${BODY} .plangap { margin: 0; }
  :host([layout="desktop"]) ${SUBPAGE} > [data-sec="plan-habits-done"] { margin: 0 0 16px; }
  :host([layout="desktop"]) ${SUBPAGE} > [data-sec="plan-manage"] > h2 { margin: 0 0 8px; }

  :host([layout="desktop"]) ${DASH} { display: flex; flex-direction: column; }
  :host([layout="desktop"]) ${DASH} > [data-sec="plan-dash-today"] { order: 1; }
  :host([layout="desktop"]) ${DASH} > [data-sec="plan-dash-tiles"] { order: 2; }
  :host([layout="desktop"]) ${DASH} > [data-sec="plan-dash-more"] { order: 3; }
  :host([layout="desktop"]:not([bigtext])) ${DASH} .dminis { flex-wrap: nowrap; }
  :host([layout="desktop"]:not([bigtext])) ${DASH} .dminis > .dmini { flex: 1 1 0; min-height: 64px; }
}
@container solapp (min-width: 968px) {
  :host([layout="desktop"]) ${DASH} .dtiles { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
/* Night: a backing sits behind the Manage heading (styles.js); in two columns its pseudo-element
   was painted at the bottom of the first column, so the heading gets a plain one instead. */
@container solapp (min-width: 764px) {
  :host([layout="desktop"][dark]) ${SUBPAGE} > [data-sec="plan-manage"] > h2::before { display: none; }
  :host([layout="desktop"][dark]) ${SUBPAGE} > [data-sec="plan-manage"] > h2 { width: fit-content; padding: 0 10px; margin-left: -10px; border-radius: 12px; background: color-mix(in srgb, var(--sol-page-base) 92%, transparent); }
}
/* Wake schedule: the next seven days beside the two buttons. The section's own children are
   placed (no wrapper, so the night-sky text halos, which match #content > [data-sec] > child,
   still apply). */
@container solapp (min-width: 764px) {
  :host([layout="desktop"]) #content > [data-sec="plan-wake"] { display: grid; grid-template-columns: minmax(0, 1fr) minmax(260px, 340px); column-gap: 24px; align-items: start; }
  :host([layout="desktop"]) #content > [data-sec="plan-wake"] > :is(.plansub, .card, .hint) { grid-column: 1; }
  :host([layout="desktop"]) #content > [data-sec="plan-wake"] > .actions { grid-column: 2; grid-row: 3; display: flex; flex-direction: column; gap: 12px; margin-top: 0 !important; }
}

/* Usual wake times: a day's row wraps under its name at large text or 320 px; Off is a 44 pt
   chip whose checkbox covers it (filled while on). */
.field.wkrow { flex-wrap: wrap; row-gap: 6px; }
.field.wkrow > span:first-child { flex: 1 1 auto; min-width: 0; }
.wkctl { display: flex; align-items: center; gap: 10px; margin-left: auto; }
.wkoff { position: relative; display: inline-flex; align-items: center; justify-content: center; min-width: 64px; min-height: 44px; padding: 0 12px; box-sizing: border-box; border-radius: var(--sol-radius-pill); border: var(--sol-border); background: var(--sol-surface); color: var(--sol-text); font-size: 15px; font-weight: 800; }
.wkoff input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.wkoff:has(input:checked) { background: var(--sol-ink); color: var(--sol-bg); }
.wkoff:has(input:focus-visible) { outline: 3px solid var(--sol-accent); outline-offset: 2px; }
/* A page's destructive action (Delete habit): the very end of the content, after a gap and a
   dashed line, never next to Save. */
.pg-danger { margin: 32px 0 8px; padding-top: 16px; border-top: var(--sol-dash); display: grid; }
/* The routine editor's Add a step on a page: a wide quiet button under the steps (Save is in the
   header). */
.btn.stepadd { display: flex; align-items: center; justify-content: center; gap: 6px; width: 100%; margin-top: 12px; }
.stepadd ha-icon { --mdc-icon-size: 20px; }
/* The Wake page's wake light section: the sliders as on their old sheet. */
#content .wakelight { margin-top: 0; }
#content > [data-sec="plan-wake-light"] > .plansub { margin-top: 18px; }
/* Overdue's "All to today" and "Tomorrow" stay whole at 320 px and large text: the label row
   wraps under the group's name instead of breaking a link over three lines. */
${B} > .plansub.bad { flex-wrap: wrap; column-gap: 8px; }
.plansub .link { white-space: nowrap; }
/* Overdue's two links: 8 px or more between their tap areas. */
.plansub .link + .link { margin-left: 16px; }
.plansub .link + .link { margin-left: 0; }
`;
