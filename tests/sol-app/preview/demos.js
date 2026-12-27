// The preview's self-checks: index.html loads this file only for ?demo=<name>. Each check plays a
// scripted finger on the app's real handlers and looks at what the screen and the sent commands
// show. tests/sol-app/run-demos.mjs runs them in headless Chrome. The outcome is on <html data-demo>:
// "running", "released" (finger lifted), then "done", or "error:<what failed>".
//
// To add one: Object.assign(DEMOS, { "my-check": async () => { ... } }) below, and its address in
// run-demos.mjs.
export function playDemo(demoName, ctx) {
  const { SLOW, dashboard, fixtures, frames, goTab, hass, onlyRead, panel, params, root, until } = ctx;
  const html = document.documentElement;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const h = {
    wait: (ms) => sleep(ms * SLOW),
    pid: 41,
    target: null,
    fire(type, x, y, el) {
      const t = el || h.target || root().elementFromPoint?.(x, y) || document.elementFromPoint(x, y);
      t.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          composed: true,
          cancelable: true,
          pointerId: h.pid,
          pointerType: "touch",
          isPrimary: true,
          clientX: x,
          clientY: y,
          button: 0,
          buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
        }),
      );
    },
    down: (x, y, el) => h.fire("pointerdown", x, y, el),
    move: (x, y, el) => h.fire("pointermove", x, y, el),
    up: (x, y, el) => h.fire("pointerup", x, y, el),
    cancel: (x, y, el) => h.fire("pointercancel", x, y, el),
    at(el, fx = 0.5, fy = 0.5) {
      const r = el.getBoundingClientRect();
      return [r.left + r.width * fx, r.top + r.height * fy];
    },
    async row() {
      const pick = params.get("demorow") || "0";
      const n = Number(pick);
      const rows = [
        ...root().querySelectorAll("#content .upnext .swipe"),
        ...root().querySelectorAll("#content .swipe"),
      ];
      // A number picks the Nth swipe row; anything else is a selector inside #content.
      const el = Number.isInteger(n) ? [...new Set(rows)][n] : root().querySelector(`#content ${pick}`);
      if (!el) throw new Error("no swipe row");
      const sc = root().querySelector(".scroller");
      const r = el.getBoundingClientRect();
      if (r.top < 140 || r.bottom > innerHeight - 220) {
        sc.scrollTop += r.top - innerHeight * 0.35;
        await sleep(400);
      }
      return el;
    },
    // A finger drag from 30% across the row: `steps` moves of dx/steps each (ease-out, as a
    // real swipe slows near its end), 16 ms apart (x slowmo unless fast), then `hold` still steps.
    async drag(el, dx, steps = 14, { dy = 0, hold = 0, fast = false } = {}) {
      const target = el.querySelector(":scope > .row .main") || el;
      h.target = target;
      const [x0, y0] = h.at(el, 0.3, 0.5);
      const step = () => sleep(fast ? 16 : 16 * SLOW);
      h.down(x0, y0);
      await step();
      let x = x0,
        y = y0;
      for (let i = 1; i <= steps; i++) {
        const k = 1 - (1 - i / steps) ** 2;
        x = x0 + dx * k;
        y = y0 + dy * k;
        h.move(x, y);
        await step();
      }
      for (let i = 0; i < hold; i++) {
        h.move(x, y);
        await step();
      }
      return [x, y];
    },
    async settle(extra = 1200) {
      await sleep((extra + (window.previewNet?.lag || 0) / SLOW) * SLOW);
    },
  };
  const DEMOS = {
    "swipe-commit": async () => {
      const el = await h.row();
      const [x, y] = await h.drag(el, 140, 16, { hold: 2 });
      h.up(x, y);
    },
    // The same gesture; pair with ?failcmd=action so the command fails and the row comes back.
    "swipe-fail": async () => {
      const el = await h.row();
      const [x, y] = await h.drag(el, 140, 16, { hold: 2 });
      h.up(x, y);
    },
    // Out to 60 px (short of the 80 px threshold), a pause (no flick), and let go.
    "swipe-cancel": async () => {
      const el = await h.row();
      const [x, y] = await h.drag(el, 70, 12, { hold: 6 });
      h.up(x, y);
    },
    // 55 px in 4 real-time frames: commits as a flick although it is short of 80 px.
    "swipe-flick": async () => {
      const el = await h.row();
      const [x, y] = await h.drag(el, 65, 4, { fast: true });
      h.up(x, y);
    },
    // Two rows swiped to Done 150 ms apart (use ?lag=400 so both are in flight): each stays off
    // to the right until its own command settles.
    "swipe-double": async () => {
      const el = await h.row();
      const key = el.dataset.flip;
      const [x, y] = await h.drag(el, 140, 16, { hold: 2 });
      h.up(x, y);
      await h.wait(150);
      const next = [...root().querySelectorAll("#content .upnext .swipe, #content .swipe")].find(
        (r) => r.dataset.flip !== key && !r.closest(".leaving") && r.dataset.swr,
      );
      const [x2, y2] = await h.drag(next, 140, 16, { hold: 2 });
      h.up(x2, y2);
    },
    "swipe-left": async () => {
      const el = await h.row();
      const [x, y] = await h.drag(el, -140, 16, { hold: 2 });
      h.up(x, y);
    },
    // Hold still on the row's title past the long-press time, then lift the finger.
    longpress: async () => {
      const el = await h.row();
      h.target = el.querySelector(":scope > .row .main") || el;
      const [x, y] = h.at(el, 0.4, 0.5);
      h.down(x, y);
      await h.wait(700);
      h.up(x, y);
    },
    // Sheets (step 4). With ?open=task (or any open= of a sheet), or the habit sheet opened here.
    // Grab handle down 260 px, letting go while still moving: carried off, the dim layer fading.
    "sheet-dismiss": async () => {
      await h.sheet();
      await h.vdrag(h.grab(), [-30, -50, -20, 40, 100, 170, 230, 260], { fast: true });
    },
    // Up first (rubber band), then 70 px down and a rest: springs back.
    "sheet-cancel": async () => {
      await h.sheet();
      await h.vdrag(h.grab(), [-20, -45, -60, -30, 0, 30, 60, 70], { hold: 8 });
    },
    // A finger on the content (touch events, as on the phone) at the top: the sheet follows.
    "sheet-content": async () => {
      await h.sheet();
      await h.touchDrag(h.inSheet(".row, .player, .card, .actions"), [2, 8, 30, 80, 150, 220, 280]);
    },
    // The long habit library scrolled to 200 px: the same pull scrolls the list (mimicked: a
    // synthetic touch can't scroll, so the script scrolls by the finger's distance) and the sheet stays put.
    "sheet-scrolled": async () => {
      await h.sheet("long");
      const sh = root().querySelector("#sheet .sheet");
      sh.scrollTop = 200;
      await h.wait(400);
      const top = sh.scrollTop;
      await h.touchDrag(h.inSheet(".row"), [2, 8, 30, 80, 150], {
        onMove: (dy) => {
          sh.scrollTop = Math.max(0, top - dy);
        },
      });
    },
    // The routine player (?tab=plan&open=player; ?longroutine for five steps to go).
    "player-done": async () => {
      await h.tap('[data-act="player-done"]');
    },
    "player-swipe": async () => {
      await h.hdrag(h.inSheet(".player[data-step] .player-step"), 150, 14, { hold: 2 });
    },
    "player-swipe-cancel": async () => {
      await h.hdrag(h.inSheet(".player[data-step] .player-step"), 70, 10, { hold: 6 });
    },
    "player-later": async () => {
      await h.hdrag(h.inSheet(".player[data-step] .player-step"), -150, 14, { hold: 2 });
    },
    "player-triple": async () => {
      for (let i = 0; i < 3; i++) {
        await h.tap('[data-act="player-done"]');
        await h.wait(150);
      }
    },
    // Pair with ?failcmd=routine_action: the step comes back, "Couldn't check off Stretch." + Retry.
    "player-fail": async () => {
      await h.tap('[data-act="player-done"]');
    },
    // Two Dones on the plain fixture finish the routine: tick, mascot hop, sticker burst.
    "player-finish": async () => {
      await h.tap('[data-act="player-done"]');
      await h.wait(500);
      await h.tap('[data-act="player-done"]');
    },
    // Routine editor: the first step's grip dragged below the third; Save is not pressed.
    "step-reorder": async () => {
      await panel._openRoutines();
      await sleep(300);
      root().querySelector('#sheet [data-act="routine-edit"][data-routine]').click();
      await h.wait(900);
      const rows = [...root().querySelectorAll("#sheet .steped")];
      const grip = rows[0].querySelector(".drag");
      const dist = rows[1].offsetHeight + rows[2].offsetHeight + 16;
      await h.vdrag(
        grip,
        Array.from({ length: 24 }, (_, i) => Math.round(dist * (1 - (1 - (i + 1) / 24) ** 2))),
        { hold: 30 },
      );
    },
  };
  // Gesture ownership. Each recognizer is started without lifting
  // the finger, then ended from outside: pointercancel, the page hiding, the 4 s watchdog; and a
  // forced render is asked for mid-drag (the dragged element must survive it and the render must
  // run once the finger lifts). Every case then checks the recognizer was reset (no lock, no
  // inline transform, no helper class) and that the next touch starts a new drag. Results in
  // window.__gestureChecks ([{ kind, cause, ok, why }]); data-demo ends "done" or "error:<n> failed".
  // Use ?light&tab=today&longroutine. Takes about 90 s (the watchdog cases wait 4.3 s each).
  Object.assign(DEMOS, {
    "gesture-resets": async () => {
      const results = (window.__gestureChecks = []);
      const hide = () => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
        delete document.visibilityState;
        document.dispatchEvent(new Event("visibilitychange"));
      };
      let pid = 200;
      const begin = async (el, dx, dy = 0) => {
        h.pid = ++pid;
        h.target = el;
        const [x0, y0] = h.at(el, 0.4, 0.5);
        // Slow (40 ms a step), so letting go is never a flick that acts.
        h.down(x0, y0);
        await sleep(40);
        for (let i = 1; i <= 8; i++) {
          h.move(x0 + (dx * i) / 8, y0 + (dy * i) / 8);
          await sleep(40);
        }
        return { x: x0 + dx, y: y0 + dy, el };
      };
      const lift = (d, type = "pointerup") => h.fire(type, d.x, d.y, d.el);
      // Chat-day swipes share month's recognizer (nav.js _watchHSwipe).
      const kinds = {
        row: {
          open: async () => {
            await goTab("today");
            await sleep(400);
          },
          el: async () => (await h.row()).querySelector(":scope > .row .main"),
          dx: 50,
          clean: (el) => {
            const sw = el.closest(".swipe");
            return (
              !panel._swipe &&
              !sw.classList.contains("dragging") &&
              !sw.querySelector(":scope > .row").style.transform
            );
          },
        },
        tab: {
          open: async () => {
            await goTab("today");
            await sleep(400);
            root().querySelector(".scroller").scrollTop = 0;
            await sleep(200);
          },
          el: async () => h.title(),
          dx: -100,
          clean: () => {
            const c = root().querySelector("#content");
            return !c.style.transform && !c.style.opacity && !root().querySelector("#tabs .tab.peek");
          },
        },
        sheet: {
          open: async () => {
            await h.sheet();
          },
          el: async () => h.grab(),
          dx: 0,
          dy: 60,
          clean: () => {
            const sh = root().querySelector("#sheet .sheet");
            return !sh || (!sh.style.transform && !sh.classList.contains("dragging"));
          },
        },
        player: {
          open: async () => {
            panel._closeSheet();
            await sleep(400);
            const r = (panel._habitSource()?.routines || []).find((x) => x.completed_steps < x.total_steps);
            panel._openPlayer(r.routine_id);
            await sleep(900);
          },
          el: async () =>
            root().querySelector("#sheet .player[data-step] .player-step") ||
            root().querySelector("#sheet .player[data-step]"),
          dx: 50,
          clean: (el) => {
            const c = el.closest(".player");
            return !c.style.transform && !c.classList.contains("dragging");
          },
        },
        month: {
          open: async () => {
            panel._closeSheet();
            await sleep(300);
            await goTab("progress:grades");
            await sleep(600);
          },
          el: async () => h.find('[data-hswipe="month"]'),
          dx: 50,
          clean: (el) => !el.style.transform,
        },
        reorder: {
          open: async () => {
            panel._closeSheet();
            await sleep(300);
            await panel._openRoutines();
            await sleep(400);
            root().querySelector('#sheet [data-act="routine-edit"][data-routine]').click();
            await sleep(900);
          },
          el: async () => root().querySelectorAll("#sheet .steped")[1].querySelector(".drag"),
          dx: 0,
          dy: 120,
          clean: () =>
            !root().querySelector("#sheet .steped.lifted") &&
            ![...root().querySelectorAll("#sheet .steped")].some((r) => r.style.transform),
        },
      };
      for (const [kind, k] of Object.entries(kinds)) {
        await k.open();
        for (const cause of ["pointercancel", "hidden", "watchdog", "forced-render", "lost-pointerup"]) {
          const el = await k.el();
          const d = await begin(el, k.dx, k.dy || 0);
          let ok = panel._gesture?.kind === kind;
          let why = ok ? "" : `not live (${panel._gesture?.kind || "none"})`;
          if (ok) {
            if (cause === "pointercancel") lift(d, "pointercancel");
            if (cause === "hidden") hide();
            if (cause === "watchdog") await sleep(4300);
            if (cause === "forced-render") {
              panel._queueRender(true);
              await sleep(300);
              if (!el.isConnected) {
                ok = false;
                why = "replaced under the finger";
              }
              if (panel._gesture?.kind !== kind) {
                ok = false;
                why ||= "lock lost";
              }
              lift(d);
              await sleep(300);
              if (panel._pendingRender) {
                ok = false;
                why ||= "render never ran";
              }
            }
            // No pointerup at all: the next touch (a new pointer) must start clean.
            if (cause === "lost-pointerup") {
              const bar = root().querySelector("#tabs");
              h.pid = ++pid;
              h.down(d.x, d.y, bar);
              h.up(d.x, d.y, bar);
            }
            await sleep(450);
            if (ok && panel._gesture) {
              ok = false;
              why = `lock still ${panel._gesture.kind}`;
            }
            if (ok && el.isConnected && !k.clean(el)) {
              ok = false;
              why = "not reset";
            }
            // The next drag goes live again.
            if (ok && (kind !== "sheet" || panel._sheet)) {
              const el2 = await k.el();
              const d2 = await begin(el2, k.dx, k.dy || 0);
              if (panel._gesture?.kind !== kind) {
                ok = false;
                why = "next drag blocked";
              }
              lift(d2, "pointercancel");
              await sleep(450);
            }
          }
          results.push({ kind, cause, ok, why });
          if (kind === "sheet" && !panel._sheet) await k.open();
        }
      }
      h.pid = 41;
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // V-1: no synchronous render replaces what a touch holds. Results in window.__renderChecks.
  // Use ?light&tab=plan (it opens Plan → Habits: the dashboard has no rows, and
  // Plan is the first tab, so the swipe goes left to Manage). (1) A direct _render() while a row is held is refused, then drawn at
  // the lift. (2) A tab swipe commits, and 20 ms later a finger takes a row on the old page and
  // drags 30 px: the row stays connected through the commit, the lift releases the lock, and
  // the next tab draws after. (3) A plain tap on the calendar gives the lock back at once.
  Object.assign(DEMOS, {
    "render-deferred": async () => {
      const results = (window.__renderChecks = []);
      const check = (name, ok, extra = "") => results.push({ name, ok: Boolean(ok), extra });
      await goTab("plan:habits");
      await sleep(700);
      let row = await h.row();
      h.target = row;
      h.pid = 301;
      let [x, y] = h.at(row, 0.4, 0.5);
      h.down(x, y);
      await sleep(40);
      const drew = panel._render();
      check(
        "direct render refused while a row is held",
        drew === false && row.isConnected && panel._pendingRender,
      );
      h.up(x, y);
      h.target = null;
      await sleep(300);
      check("held render drawn at the lift", !panel._pendingRender && !panel._gesture);
      root().querySelector(".scroller").scrollTop = 0;
      await sleep(300);
      const from = panel._tab;
      // The events go to the row itself, so it may sit below the fold. Its point is taken before the
      // swipe: the page leaving to the left would carry it into the left 20 px, where rows never start.
      row = root().querySelector("#content .swipe");
      if (!row) throw new Error("no swipe row");
      [x, y] = h.at(row, 0.4, 0.5);
      h.pid = 302;
      await h.page(-230, { fast: true });
      await sleep(20);
      h.target = row;
      h.pid = 303;
      h.down(x, y);
      for (let i = 1; i <= 6; i++) {
        h.move(x + i * 5, y);
        await sleep(10);
      }
      let lost = false;
      for (let t = 0; t < 10; t++) {
        await sleep(40);
        if (!row.isConnected) lost = true;
      }
      check(
        "row kept under the finger through the tab commit",
        !lost && panel._gesture?.kind === "row",
        `lost ${lost}, gesture ${panel._gesture?.kind || "none"}`,
      );
      h.up(x + 30, y);
      h.target = null;
      await sleep(60);
      check("lift releases the lock", !panel._gesture);
      await sleep(600);
      check(
        "next tab drawn after the lift",
        panel._tab !== from && panel._secKeys.startsWith(`${panel._tab}|`),
        panel._tab,
      );
      check(
        "no command sent",
        !(window.CALLS || []).some((c) => /task_action|habit_action|routine_action/.test(c.type || "")),
      );
      await goTab("progress:grades");
      await sleep(700);
      const cal = await h.find('[data-hswipe="month"]');
      h.target = cal;
      h.pid = 304;
      [x, y] = h.at(cal, 0.5, 0.5);
      h.down(x, y);
      check("calendar held at pointerdown", panel._gesture?.kind === "month" && panel._gesture.held);
      h.up(x, y);
      h.target = null;
      check("a tap gives it back", !panel._gesture);
      h.pid = 41;
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // Deep work. Use ?light&dw=empty&tab=today. Start with an intention (the card runs at
  // once), Stop after 20 minutes (the reflection opens), rate and save, the reminder's link
  // (?reflect=deep-work) opening the newest owed reflection and leaving the address, and a past
  // session logged from the day sheet; each command's shape is checked. Results in
  // window.__dwChecks.
  Object.assign(DEMOS, {
    "deep-work": async () => {
      const results = (window.__dwChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 200) });
      const q = (sel) => root().querySelector(sel);
      const last = (type) => [...window.CALLS].reverse().find((c) => c.type === `sol_habits/${type}`);
      const isoOff = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/;
      await until(() => q('[data-act="dw"][data-action="start"]'), 4000);
      check("idle card with Start", q(".dwc:not(.running)") && q('[data-act="dw"][data-action="start"]'));
      // From 20:00 to 4 AM the idle card is one line (Start still opens the sheet).
      check(
        "evening one-line card only in the evening",
        Boolean(q(".dwc-line")) === Boolean(panel._dwLate()),
        `line=${Boolean(q(".dwc-line"))} late=${panel._dwLate()}`,
      );
      // Stop takes Start's box, the card its height (not in the evening's one line).
      const dwBox = (sel) => {
        const b = q(sel)?.getBoundingClientRect();
        const c = q(".dwc")?.getBoundingClientRect();
        return b && c ? [b.top - c.top, b.height, c.height].map(Math.round).join(",") : "none";
      };
      const idleBox = dwBox('[data-act="dw"][data-action="start"]');
      q('[data-act="dw"][data-action="start"]').click();
      await until(() => q('#sheet [name="dw-intention"]'), 2000);
      check(
        "start sheet asks what you'll work on",
        /What will you work on/.test(q("#sheet h3")?.textContent || ""),
      );
      // The intention is a list. Typed with commas, Enter makes two rows; text still in the
      // field when Start is pressed becomes the third.
      const dwIn = () => q('#sheet [name="dw-intention"]');
      dwIn().value = "Demo essay, Email the professor";
      dwIn().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true, cancelable: true }),
      );
      await until(() => root().querySelectorAll("#sheet .dwitem").length === 2, 1000);
      check(
        "Enter splits typed commas into rows",
        root().querySelectorAll("#sheet .dwitem").length === 2 &&
          dwIn().value === "" &&
          /Move Email the professor up/.test(
            q('#sheet .dwitem:nth-child(2) [data-action="item-move"]')?.getAttribute("aria-label") || "",
          ),
        root().querySelectorAll("#sheet .dwitem").length,
      );
      dwIn().value = "Read ch 4";
      q('#sheet form[data-form="dw-start"]').requestSubmit();
      // Waits for the card rather than a fixed 30 ms (a busy render missed it).
      const runList = () => [...root().querySelectorAll(".dwc-list .dwck")].map((e) => e.textContent.trim());
      await until(() => q(".dwc.running") && runList().length === 3, 500);
      check(
        "running at once (optimistic), with its list",
        q(".dwc.running") && runList().join("|") === "Demo essay|Email the professor|Read ch 4",
        runList().join("|"),
      );
      if (!panel._dwLate())
        check(
          "Stop sits where Start was",
          dwBox('[data-act="dw"][data-action="stop"]').split(",").slice(0, 2).join() ===
            idleBox.split(",").slice(0, 2).join(),
          `${idleBox} -> ${dwBox('[data-act="dw"][data-action="stop"]')}`,
        );
      await until(() => last("deep_work_action"), 2000);
      const start = last("deep_work_action");
      check(
        "start command: the items, and the intention joined",
        start.action === "start" &&
          start.intention === "Demo essay, Email the professor, Read ch 4" &&
          start.items?.map((x) => x.text).join("|") === "Demo essay|Email the professor|Read ch 4" &&
          Object.keys(start).sort().join() === "action,intention,items,type",
        JSON.stringify(start),
      );
      await until(() => /Deep work started/.test(panel._toast || ""), 2000);
      check(
        "start toast names the first item and the rest",
        /Deep work started: Demo essay and 2 more/.test(panel._toast || ""),
        panel._toast,
      );
      // A tick on the card is saved at once with the whole list (ids kept).
      await until(() => q('.dwc-list input[type="checkbox"]:not([disabled])'), 2000);
      q('.dwc-list input[type="checkbox"]').click();
      await until(() => last("deep_work_items"), 2000);
      const tick = last("deep_work_items");
      check(
        "a tick on the card sends the list",
        tick &&
          tick.items.length === 3 &&
          tick.items[0].done === true &&
          tick.items[1].done === false &&
          tick.items.every((x) => x.id) &&
          tick.session_id === panel._dwDay()?.active?.id,
        JSON.stringify(tick),
      );
      check(
        "checkboxes are real, named by their item",
        q('.dwc-list input[type="checkbox"]')?.closest("label")?.textContent.trim() === "Demo essay" &&
          q('.dwc-list input[type="checkbox"]').checked,
      );
      await sleep(500);
      const t1 = q(".dwc-clock")?.textContent;
      await until(() => q(".dwc-clock")?.textContent !== t1, 3500);
      check(
        "clock ticks on its own",
        q(".dwc-clock")?.textContent !== t1,
        `${t1} -> ${q(".dwc-clock")?.textContent} vis=${document.visibilityState} tick=${Boolean(panel._dwTick)}`,
      );
      window.previewDw.age(20);
      await panel._dwRead();
      await sleep(200);
      q('[data-act="dw"][data-action="stop"]').click();
      await until(() => /How did it go/.test(q("#sheet h3")?.textContent || ""), 3000);
      check("stop command", last("deep_work_action")?.action === "stop");
      check("reflection opens after Stop", /How did it go/.test(q("#sheet h3")?.textContent || ""));
      check(
        "a line says an unreflected session counts half",
        /counts half/.test(q("#sheet .dwhalf")?.textContent || ""),
      );
      check("save waits for the answers", q('#sheet button[type="submit"]')?.disabled);
      // The reflection is a page with Save in the header, and a line says what
      // Save still needs (no sticky bar over the note).
      check(
        "reflection: a page, Save in the header",
        q("#sheet .sheet")?.dataset.page === "head" &&
          q("#sheet .pg-act")?.getAttribute("form") === "dw-reflect-form" &&
          !q("#sheet .sheet-body .actions"),
        q("#sheet .pg-act")?.outerHTML?.slice(0, 120),
      );
      // A session with a list is reflected with ticks; Yes / Partly / No is not asked.
      check(
        "reflection: says what Save still needs (no Yes / Partly / No with a list)",
        /Still needed to save: focus and productivity\./.test(q("#sheet .dwneed")?.textContent || "") &&
          !q("#sheet .dwmet"),
        q("#sheet .dwneed")?.textContent,
      );
      const boxes = () => [...root().querySelectorAll('#sheet .dwchecks input[type="checkbox"]')];
      check(
        "reflection: the checklist, ticked as the card left it",
        boxes().length === 3 && boxes()[0].checked && !boxes()[1].checked,
        boxes()
          .map((b) => b.checked)
          .join(),
      );
      boxes()[1].click();
      await sleep(150);
      // The ticks survive the end time's view and Back.
      q('#sheet [data-action="change-end"]')?.click();
      await until(() => panel._sheet?.kind === "dw-edit" && q('#sheet [name="dw-end"]'), 2000);
      q("#sheet .pg-back").click();
      await until(() => panel._sheet?.kind === "dw-reflect" && boxes().length === 3, 2000);
      check(
        "ticks survive Change and Back",
        boxes()[0].checked && boxes()[1].checked && !boxes()[2].checked && panel._sheet.checked?.length === 2,
        `${boxes()
          .map((b) => b.checked)
          .join()} ${JSON.stringify(panel._sheet?.checked)}`,
      );
      for (const [k, v] of [
        ["focus", "4"],
        ["prod", "3"],
      ]) {
        q(`#sheet [data-scale="${k}"][data-value="${v}"]`).click();
        await sleep(120);
      }
      check(
        "picked anchor shows",
        /Locked in, a few slips/.test(q("#sheet .dwanchor.on")?.textContent || "") &&
          q('#sheet [data-scale="focus"][data-value="4"]')?.getAttribute("aria-checked") === "true",
      );
      check(
        "ready once focus and productivity are in",
        !q("#sheet .pg-act")?.disabled && /Ready to save/.test(q("#sheet .dwneed")?.textContent || ""),
        q("#sheet .dwneed")?.textContent,
      );
      q('#sheet [name="dw-accomplished"]').value = "Wrote the intro";
      q('#sheet form[data-form="dw-reflect"]').requestSubmit();
      await until(() => !panel._sheet, 3000);
      const r = last("deep_work_reflect");
      const ids =
        window.previewDw
          .handle({ type: "sol_habits/deep_work_range" })
          .sessions.find((x) => x.id === r?.session_id)?.items || [];
      check(
        "reflect command: the ticked ids, no intention_met",
        r &&
          r.focus_rating === 4 &&
          r.productivity_rating === 3 &&
          !("intention_met" in r) &&
          r.checked?.length === 2 &&
          r.checked.includes(ids[0]?.id) &&
          r.checked.includes(ids[1]?.id) &&
          r.accomplished === "Wrote the intro" &&
          r.session_id,
        JSON.stringify(r),
      );
      check(
        "after saving: what was left goes to Vikunja",
        /1 left, added to your Vikunja Inbox/.test(panel._toast || ""),
        panel._toast,
      );
      check("sheet closes on save", !panel._sheet);
      // The next start offers what was left ("Left from last time"); a tap adds it with its task.
      q('[data-act="dw"][data-action="start"]').click();
      await until(() => q('#sheet [data-action="suggest"]'), 3000);
      const sug = q('#sheet [data-action="suggest"]');
      check(
        "Left from last time: the unticked item",
        sug && /Read ch 4/.test(sug.textContent) && last("deep_work_suggestions"),
        sug?.textContent,
      );
      sug?.click();
      await until(() => panel._sheet?.items?.length === 1 && !q('#sheet [data-action="suggest"]'), 1000);
      check(
        "a suggestion adds a row linked to its task",
        panel._sheet?.items?.[0]?.text === "Read ch 4" &&
          Number(panel._sheet.items[0].source_task_id) > 0 &&
          !q('#sheet [data-action="suggest"]'),
        JSON.stringify(panel._sheet?.items),
      );
      panel._closeSheet();
      await sleep(400);
      // The reminder's link: an owed reflection, then /sol?reflect=deep-work.
      const ago = (m) => new Date(Date.now() - m * 60_000).toISOString();
      const owed = window.previewDw.handle({
        type: "sol_habits/deep_work_session",
        started_at: ago(330),
        ended_at: ago(290),
      });
      await panel._dwRead();
      await sleep(200);
      check(
        "banner for the owed reflection",
        /Reflect on your 40 min session/.test(q(".dwc-note")?.textContent || ""),
        q(".dwc-note")?.textContent,
      );
      const before = location.search;
      history.replaceState(history.state, "", `${location.pathname}${before}&reflect=deep-work`);
      window.dispatchEvent(new Event("location-changed"));
      await until(() => panel._sheet?.kind === "dw-reflect", 2000);
      check("link opens that reflection", panel._sheet?.kind === "dw-reflect" && panel._sheet.id === owed.id);
      check("link leaves the address", location.search === before, location.search);
      panel._closeSheet();
      await sleep(400);
      // A past session from the day sheet (skipped in the first hours of a habit day, where an
      // hour back is still the night before).
      if (new Date().getHours() >= 9) {
        q('[data-act="dw"][data-action="day"]').click();
        await until(() => q('#sheet [data-action="log"]'), 2000);
        q('#sheet [data-action="log"]').click();
        await until(() => q('#sheet [name="dw-start"]'), 2000);
        const hm = (m) => {
          const d = new Date(Date.now() - m * 60_000);
          return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        };
        q('#sheet [name="dw-start"]').value = hm(240);
        q('#sheet [name="dw-end"]').value = hm(200);
        q('#sheet [name="dw-int"]').value = "Reading";
        q('#sheet form[data-form="dw-edit"]').requestSubmit();
        await until(() => panel._sheet?.kind === "dw-day", 3000);
        const log = last("deep_work_session");
        check(
          "log command",
          log &&
            !log.session_id &&
            isoOff.test(log.started_at) &&
            isoOff.test(log.ended_at) &&
            log.intention === "Reading" &&
            log.items?.[0]?.text === "Reading",
          JSON.stringify(log),
        );
        const listed = () =>
          [...root().querySelectorAll("#sheet .dwrow .main")].some((e) => /Reading/.test(e.textContent));
        await until(listed, 3000);
        check("back on the day's list with it", listed());
        panel._closeSheet();
      }
      // A session running 2h 40m asks "Still working?"; "Stopped earlier…" stops it,
      // opens its end time, and backing out of that lands on the reflection.
      const nActs = window.CALLS.filter((c) => c.type === "sol_habits/deep_work_action").length;
      window.previewDw.handle({ type: "sol_habits/deep_work_action", action: "start" });
      window.previewDw.age(160);
      await panel._dwRead();
      await until(() => q(".dwc-still"), 2000);
      check(
        "still working? past 150 min",
        /^\s*Still working\?\s*$/.test(q(".dwc-stillq")?.textContent || "") &&
          q(".dwc-stillq")?.getAttribute("role") === "status",
        q(".dwc-stillq")?.textContent,
      );
      q('[data-act="dw"][data-action="still-earlier"]').click();
      await until(() => panel._sheet?.kind === "dw-edit", 3000);
      const acts = window.CALLS.filter((c) => c.type === "sol_habits/deep_work_action").slice(nActs);
      // The end time is a view over the reflection on one page (its stack).
      check(
        "stopped earlier: stop, then the end time",
        acts.length === 1 &&
          acts[0].action === "stop" &&
          panel._sheet?.mode === "end" &&
          panel._sheet?.stack?.[panel._sheet.stack.length - 1]?.kind === "dw-reflect",
        JSON.stringify(acts),
      );
      // Drawn, not only switched (the view is set before the frame that draws it).
      await until(() => q("#sheet .pg-back span")?.textContent === "Reflection", 1000);
      check(
        "end time: a page view, Back names the reflection",
        q("#sheet .sheet")?.dataset.page === "head" &&
          q("#sheet .pg-back span")?.textContent === "Reflection",
        q("#sheet .pg-back span")?.textContent,
      );
      // Quick ends above the clock (160 minutes in: all three); "1 h ago" sets it.
      await until(() => q('#sheet [data-action="end-at"]'), 1000);
      const ends = [...root().querySelectorAll('#sheet [data-action="end-at"]')].map((b) => b.dataset.hhmm);
      const hourAgo = root().querySelector('#sheet [data-action="end-at"]:nth-child(2)');
      hourAgo?.click();
      check(
        "quick end times set the clock",
        ends.length === 3 &&
          q('#sheet [name="dw-end"]')?.value === hourAgo?.dataset.hhmm &&
          hourAgo?.getAttribute("aria-pressed") === "true",
        JSON.stringify(ends),
      );
      // Leaving the end time lands on the reflection (the page's
      // Back, a view stack, where the X and its onClose were); then Change and Back; closing the
      // reflection itself closes.
      // The quick end changed the clock, so Back asks first; Discard then goes back.
      q("#sheet .pg-back").click();
      await until(() => q("#toast .toast-act"), 2000);
      check(
        "leaving a changed end time asks first",
        panel._sheet?.kind === "dw-edit" && /unsaved/i.test(panel._toast || ""),
        panel._toast,
      );
      q("#toast .toast-act")?.click();
      // Drawn, not only switched: the next step reads the page on screen.
      await until(
        () =>
          panel._sheet?.kind === "dw-reflect" &&
          /How did it go/.test(q("#sheet-title")?.textContent || "") &&
          q('#sheet [name="dw-accomplished"]'),
        2000,
      );
      check(
        "closing the end time lands on the reflection",
        panel._sheet?.kind === "dw-reflect",
        panel._sheet?.kind,
      );
      // The same end-time sheet again (Change shows only past 2 hours, which a start just before
      // the 4 AM rollover doesn't reach), this time left with its Back button.
      if (panel._sheet?.kind === "dw-reflect") {
        panel._dwOpenEnd(panel._dwFind(panel._sheet.id) || panel._sheet.session, { earlier: true });
        await until(() => panel._sheet?.kind === "dw-edit" && q('#sheet [name="dw-end"]'), 2000);
      }
      q("#sheet .pg-back").click();
      await until(() => panel._sheet?.kind === "dw-reflect", 2000);
      check(
        "backing out of the end time lands on the reflection",
        panel._sheet?.kind === "dw-reflect",
        `${panel._sheet?.kind} ${panel._sheet?.stack?.length} ${panel._toast}`,
      );
      panel._closeSheet();
      await sleep(400);
      check("closing the reflection closes", !panel._sheet, panel._sheet?.kind);
      // The card still shows yesterday's session that Sol stopped at 4 AM; Stop
      // answers session: null, and its end-time sheet opens instead of "Nothing was running".
      const yday = panel._dwDay() && new Date(`${panel._dwDay().current_day}T12:00:00`);
      yday.setDate(yday.getDate() - 1);
      const at = (h) => {
        const d = new Date(yday);
        d.setHours(h, 0, 0, 0);
        return d.toISOString();
      };
      const old = window.previewDw.handle({
        type: "sol_habits/deep_work_session",
        started_at: at(21),
        ended_at: at(22),
      });
      panel._dwSeq = (panel._dwSeq || 0) + 1;
      panel._dwS.data = { ...panel._dwS.data, active: { ...old, running: true, ended_at: null } };
      panel._queueRender(true);
      await until(() => q('[data-act="dw"][data-action="stop"]'), 2000);
      q('[data-act="dw"][data-action="stop"]').click();
      await until(() => panel._sheet?.kind === "dw-edit", 3000);
      check(
        "stop on a session Sol closed at 4 AM opens its end time",
        panel._sheet?.mode === "end" && panel._sheet?.id === old.id && /past 4 AM/.test(panel._toast || ""),
        `${panel._sheet?.kind} ${panel._toast}`,
      );
      panel._closeSheet();
      const failed = results.filter((x) => !x.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // A running session's checklist (?light&dw=list&tab=plan:today): the card's checkboxes,
  // Add item (two at once, with a comma), the day's row with each item ticked or not, and the
  // session's form: move one up, remove one, Save sends the times and then the list with its
  // ids. Results in window.__dwListChecks.
  Object.assign(DEMOS, {
    "deep-work-list": async () => {
      const results = (window.__dwListChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const q = (sel) => root().querySelector(sel);
      const last = (type) => [...window.CALLS].reverse().find((c) => c.type === `sol_habits/${type}`);
      const card = () =>
        [...root().querySelectorAll(".dwc-list .dwck")].map(
          (e) => `${e.querySelector("input").checked ? "x" : "-"}${e.textContent.trim()}`,
        );
      await until(() => card().length === 3, 4000);
      check(
        "the card's checklist, as Sol has it",
        card().join("|") === "xProblem set 6|-Email the professor|-Read chapter 4",
        card().join("|"),
      );
      check(
        "a real checkbox per item",
        root().querySelectorAll('.dwc-list label > input[type="checkbox"]').length === 3,
      );
      // /sol?list=deep-work opens the running session's add sheet.
      const plain = location.search;
      history.replaceState(history.state, "", `${location.pathname}${plain}&list=deep-work`);
      window.dispatchEvent(new Event("location-changed"));
      await until(() => panel._sheet?.kind === "dw-add", 2000);
      check(
        "the list link opens Add for the running session",
        panel._sheet?.kind === "dw-add" && panel._sheet.id === panel._dwDay()?.active?.id,
        JSON.stringify(panel._sheet),
      );
      check("the list link leaves the address", location.search === plain, location.search);
      panel._closeSheet();
      await until(() => !panel._sheet, 2000);
      q('[data-act="dw"][data-action="add-item"]').click();
      await until(() => q('#sheet [name="dw-add-text"]'), 2000);
      q('#sheet [name="dw-add-text"]').value = "Lab report, Flashcards";
      q('#sheet form[data-form="dw-add"]').requestSubmit();
      await until(() => !panel._sheet && card().length === 5, 3000);
      const add = last("deep_work_items");
      check(
        "Add item sends the whole list, ids kept",
        add &&
          add.items.length === 5 &&
          add.items.slice(0, 3).every((x) => x.id) &&
          !add.items[3].id &&
          add.items[4].text === "Flashcards" &&
          add.items[0].done === true,
        JSON.stringify(add),
      );
      check("the card shows them", card().slice(3).join("|") === "-Lab report|-Flashcards", card().join("|"));
      q('[data-act="dw"][data-action="day"]').click();
      await until(() => q("#sheet .dwrowitems"), 2000);
      const rowText = [...root().querySelectorAll("#sheet .dwrowitems li")].map((li) =>
        li.textContent.trim(),
      );
      check(
        "the day's row lists the items, done or not",
        rowText[0] === "Done: Problem set 6" &&
          rowText[1] === "Not done: Email the professor" &&
          rowText.length === 5,
        rowText.join("|"),
      );
      q('#sheet .dwrow.running [data-act="dw"][data-action="edit"]').click();
      await until(() => root().querySelectorAll("#sheet .dwitem").length === 5, 2000);
      check(
        "the session's form lists its items",
        root().querySelectorAll("#sheet .dwitem").length === 5,
        `${panel._sheet?.kind} ${panel._sheet?.mode} ${JSON.stringify(panel._sheet?.items)} ${q("#sheet .sheet-body")?.textContent.slice(0, 200)}`,
      );
      q('#sheet .dwitem:nth-child(2) [data-action="item-move"][data-value="-1"]').click();
      await sleep(150);
      q('#sheet .dwitem:nth-child(5) [data-action="item-remove"]').click();
      await sleep(150);
      const rows = () => [...root().querySelectorAll("#sheet .dwitem input")].map((i) => i.value);
      check(
        "move up and remove in the form",
        rows().join("|") === "Email the professor|Problem set 6|Read chapter 4|Lab report",
        rows().join("|"),
      );
      const n0 = window.CALLS.length;
      q("#sheet .pg-act").click();
      await until(() => panel._sheet?.kind === "dw-day", 3000);
      const sent = window.CALLS.slice(n0)
        .filter((c) => /deep_work_(session|items)$/.test(c.type))
        .map((c) => c.type.replace("sol_habits/", ""));
      const items = last("deep_work_items");
      check(
        "Save: the times, then the list",
        sent.join() === "deep_work_session,deep_work_items" && !("intention" in last("deep_work_session")),
        sent.join(),
      );
      check(
        "the list in its new order, ids and ticks kept",
        items.items.map((x) => x.text).join("|") ===
          "Email the professor|Problem set 6|Read chapter 4|Lab report" &&
          items.items.every((x) => x.id) &&
          items.items[1].done === true,
        JSON.stringify(items),
      );
      panel._closeSheet();
      await sleep(300);
      check(
        "the card follows",
        card().join("|") === "-Email the professor|xProblem set 6|-Read chapter 4|-Lab report",
        card().join("|"),
      );
      const failed = results.filter((x) => !x.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // Checklists against an older integration (?dwold): a start with a list is refused for its
  // `items` (invalid_format) and sent again with the intention only; the card then has no
  // checklist, "Left from last time" stays away (deep_work_suggestions unknown) and the
  // reflection asks Yes / Partly / No. Use ?light&dw=empty&dwold&tab=plan:today. Results in
  // window.__dwOldChecks.
  Object.assign(DEMOS, {
    "deep-work-old": async () => {
      const results = (window.__dwOldChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const q = (sel) => root().querySelector(sel);
      const calls = (type) => window.CALLS.filter((c) => c.type === `sol_habits/${type}`);
      await until(() => q('[data-act="dw"][data-action="start"]'), 4000);
      q('[data-act="dw"][data-action="start"]').click();
      await until(() => q('#sheet [name="dw-intention"]'), 2000);
      await sleep(300);
      check(
        "no Left from last time",
        !q('#sheet [data-action="suggest"]') && calls("deep_work_suggestions").length >= 1,
      );
      q('#sheet [name="dw-intention"]').value = "Old essay, Old email";
      q('#sheet form[data-form="dw-start"]').requestSubmit();
      await until(() => calls("deep_work_action").length >= 2, 3000);
      const [first, second] = calls("deep_work_action");
      check(
        "start sent with items, then again without them",
        first?.items?.length === 2 &&
          second &&
          !("items" in second) &&
          second.intention === "Old essay, Old email",
        JSON.stringify(calls("deep_work_action")),
      );
      await until(() => q(".dwc.running") && panel._dwDay()?.active?.id !== "pending", 3000);
      await sleep(300);
      check(
        "running, without a checklist or Add item",
        q(".dwc.running") && !q(".dwc-list") && /Old essay, Old email/.test(q(".dwc-int")?.textContent || ""),
        q(".dwc")?.textContent.slice(0, 200),
      );
      check(
        "one toast, the start's",
        /Deep work started: Old essay and 1 more/.test(panel._toast || ""),
        panel._toast,
      );
      window.previewDw.age(20);
      await panel._dwRead();
      await sleep(200);
      q('[data-act="dw"][data-action="stop"]').click();
      await until(() => panel._sheet?.kind === "dw-reflect" && q("#sheet .dwmet"), 3000);
      check(
        "reflection asks Yes / Partly / No",
        root().querySelectorAll("#sheet .dwmet").length === 3 && !q("#sheet .dwchecks"),
      );
      for (const [k, v] of [
        ["focus", "3"],
        ["prod", "3"],
        ["met", "yes"],
      ]) {
        q(`#sheet [data-scale="${k}"][data-value="${v}"]`).click();
        await sleep(120);
      }
      q('#sheet form[data-form="dw-reflect"]').requestSubmit();
      await until(() => !panel._sheet, 3000);
      const r = calls("deep_work_reflect").pop();
      check("reflect as before", r && r.intention_met === "yes" && !("checked" in r), JSON.stringify(r));
      const failed = results.filter((x) => !x.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // Ghost taps: a quick double tap on a sheet button that closes the sheet must not
  // also press what was under it: deep work's Start (over the tab bar), a habit's Done (over
  // the row beneath, whose menu opened a second sheet) and the remote's Done (over the tab
  // bar). Each at 80, 120 and 200 ms between taps, as a finger: pointerdown, 40 ms, pointerup
  // and a click (detail 1), each on whatever is under the point at that moment. Then a tap
  // 600 ms after a sheet closed must still act. Results in window.__ghostChecks.
  // The remote's Done at 450 ms too; a control replaced under the finger (a habit
  // row's Min, the player's "Then:" chips), a sheet replaced in place (the habit editor's
  // Delete habit, then "Delete X?"'s Delete at the same spot), and five quick taps on a gym
  // stepper that must all count.
  // Use ?light&busy&dw=empty&longroutine&tab=today (busy: rows under every sheet button;
  // longroutine: enough "Then:" chips).
  Object.assign(DEMOS, {
    "sheet-ghost-tap": async () => {
      const results = (window.__ghostChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 200) });
      const q = (sel) => root().querySelector(sel);
      // `lift`: hold the finger down (up to 150 ms more) until it returns true.
      const tapAt = async (x, y, lift = null) => {
        h.target = root().elementFromPoint(x, y);
        h.down(x, y);
        await sleep(40);
        for (let k = 0; lift && k < 30 && !lift(); k++) await sleep(5);
        const t = (h.target = root().elementFromPoint(x, y));
        h.up(x, y);
        h.target = null;
        t?.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            composed: true,
            cancelable: true,
            detail: 1,
            clientX: x,
            clientY: y,
            view: window,
          }),
        );
        return t;
      };
      const what = (el) => {
        const a = el?.closest?.("[data-act], button");
        return a
          ? `${a.dataset.act || "button"}${a.dataset.tab ? `:${a.dataset.tab}` : ""}${a.closest("#sheet") ? " (sheet)" : ""}`
          : `nothing (${el?.className || el?.tagName || "-"})`;
      };
      const name = (c) =>
        c.type || (c.domain ? `${c.domain}.${c.service}` : c.moreInfo ? "more-info" : c.api || "?");
      const reads = { test: (n) => onlyRead(n) || /^GET /.test(n) };
      const double = async (label, open, button, type, gap, aim = null) => {
        await open();
        await until(() => panel._sheet && q(`#sheet ${button}`), 3000);
        await sleep(700); // the sheet's entrance
        // The spot on the button with a control right under the sheet (the first thing
        // below #sheet there), as a finger would find it; the middle when there is none.
        const btn = q(`#sheet ${button}`);
        // (Not the row the sheet acts on: it moves once done.)
        const own = panel._sheet?.habitId ? `[data-habit="${panel._sheet.habitId}"]` : null;
        // (The page doesn't take pointer events under an open sheet, so by geometry.)
        const below = (px, py) =>
          [...root().querySelectorAll("#content [data-act], #tabs [data-act], .tabbar [data-act]")].find(
            (e) => {
              const r = e.getBoundingClientRect();
              return (
                px >= r.left &&
                px <= r.right &&
                py >= r.top &&
                py <= r.bottom &&
                !(own && (e.matches(own) || e.closest(".swipe")?.querySelector(own)))
              );
            },
          );
        const spots = [];
        for (const fy of [0.5, 0.25, 0.75])
          for (const fx of [0.5, 0.3, 0.7, 0.15, 0.85]) spots.push(h.at(btn, fx, fy));
        // When only the sheet's own row lies under the button (Plan → Habits in the
        // evening order puts the first open habit there), the page under the sheet is scrolled a
        // row at a time until another control is under it, so the second tap has something to
        // press, at any hour.
        const sc = root().querySelector(".scroller");
        for (let k = 0; !aim && k < 4 && !spots.some(([px, py]) => below(px, py)); k++) {
          const room = sc.scrollHeight - sc.clientHeight - sc.scrollTop;
          sc.scrollTop += room >= 90 ? 90 : -90;
          await sleep(300);
        }
        const [x, y] = aim ? h.at(btn, ...aim) : spots.find(([px, py]) => below(px, py)) || spots[0];
        const tab = `${panel._tab}:${panel._planView}`;
        const n0 = window.CALLS.length;
        await tapAt(x, y);
        const t1 = performance.now(); // the first click: the guard's window runs from it
        await sleep(gap - 40);
        // After Start the page under the sheet glides for about 250 ms (the running card grows and
        // the rows below slide down to their new place), so at a fixed spot the finger passes over
        // rows and the gaps between them, and which one a lift at a fixed moment lands on varied
        // with the machine's frame timing. The finger is held (at most 150 ms more) until a control
        // outside the sheet is under it, so the second tap always tests the guard, never past 470
        // ms from the first click (the guard's window, TAP_SWAP_MS, is 500 ms).
        const second = await tapAt(
          x,
          y,
          () =>
            performance.now() - t1 > 470 ||
            (() => {
              const e = root().elementFromPoint(x, y);
              return e?.closest?.("[data-act], button") && !e.closest("#sheet");
            })(),
        );
        const secondAt = Math.round(performance.now() - t1);
        await sleep(900);
        const writes = window.CALLS.slice(n0)
          .map(name)
          .filter((n) => !reads.test(n));
        const tag = `${label} @${gap} ms`;
        const aimed = below(x, y);
        check(
          `${tag}: second tap was over a control outside the sheet`,
          second?.closest?.("[data-act], button") && !second.closest("#sheet"),
          `${what(second)} at ${Math.round(x)},${Math.round(y)}, ${secondAt} ms after the first; aimed over ${aimed ? `${aimed.dataset.act} ${aimed.className} ${aimed.getBoundingClientRect().top | 0}-${aimed.getBoundingClientRect().bottom | 0}` : "-"}; ${second?.closest?.(".swipe")?.dataset.flip || ""}`,
        );
        check(
          `${tag}: the second tap came inside the guard's window (click to click)`,
          secondAt < 500,
          secondAt,
        );
        check(
          `${tag}: only the first tap acted`,
          writes.length === (type ? 1 : 0) && (!type || writes[0] === type),
          writes.join(","),
        );
        check(`${tag}: no second sheet`, !panel._sheet, panel._sheet?.kind);
        check(
          `${tag}: tab unchanged`,
          `${panel._tab}:${panel._planView}` === tab,
          `${tab} -> ${panel._tab}:${panel._planView}`,
        );
        if (panel._sheet) panel._closeSheet();
        await sleep(500);
      };
      const toTab = async (spec) => {
        await goTab(spec);
        await sleep(700);
      };
      // Ticking down Plan → Habits, the user's late-night catch-up. Four finger taps on
      // the checks of four open habits in a row, 300, 400 and 450 ms apart, must all land (one
      // "complete" each), and no habit row may move while ticking within the visit.
      // run-demos.mjs also runs this case alone at 23:00 (`&only=ticks`, habit-ticks-late).
      const ticks = async () => {
        const rowTops = () =>
          Object.fromEntries(
            [...root().querySelectorAll('#content [data-flip^="habit:"]')].map((e) => [
              e.dataset.flip,
              Math.round(e.getBoundingClientRect().top),
            ]),
          );
        for (const gap of [300, 400, 450]) {
          await toTab("plan:habits");
          await until(
            () => root().querySelectorAll('#content .hit[data-act="habit-done"]').length >= 4,
            3000,
          );
          await sleep(400);
          // Four checks a finger can reach: late at night the open rows sort first and the fourth can
          // sit under Plan's sub-tab bar, which rightly takes that tap, so the list is scrolled until
          // the fourth clears it, and only checks under the finger count.
          const fourth = root().querySelectorAll('#content .hit[data-act="habit-done"]')[3];
          const scroller = fourth?.closest(".scroller");
          if (scroller) scroller.scrollTop += Math.max(0, fourth.getBoundingClientRect().top - 480);
          await sleep(400);
          const btns = [...root().querySelectorAll('#content .hit[data-act="habit-done"]')]
            .filter((b) => b.contains(root().elementFromPoint(...h.at(b))))
            .slice(0, 4);
          if (btns.length < 4) {
            check(`habit ticks @${gap} ms: four open habits`, false, `${btns.length} (use ?busy)`);
            continue;
          }
          const pts = btns.map((b) => h.at(b));
          const occs = btns.map((b) => b.dataset.occ);
          const before = rowTops();
          const n0 = window.CALLS.length;
          for (let i = 0; i < 4; i++) {
            const t0 = performance.now();
            await tapAt(...pts[i]);
            if (i < 3) await sleep(Math.max(0, gap - (performance.now() - t0)));
          }
          await sleep(1500);
          const done = window.CALLS.slice(n0)
            .filter((c) => c.type === "sol_habits/action" && c.action === "complete")
            .map((c) => c.occurrence_id);
          check(
            `habit ticks @${gap} ms: all four landed, one each`,
            done.length === 4 && occs.every((o) => done.includes(o)),
            `${done.length} of 4 at ${new Date().toTimeString().slice(0, 5)}`,
          );
          const after = rowTops();
          const moved = Object.keys(before).filter((k) => k in after && after[k] !== before[k]);
          check(
            `habit ticks @${gap} ms: no habit row moved within the visit`,
            !moved.length,
            moved.map((k) => `${k} ${before[k]}->${after[k]}`).join(", "),
          );
          for (const o of occs) await panel._undoHabit(o, "habit");
          await sleep(900);
        }
      };
      if (params.get("only") === "ticks") {
        await ticks();
        const failedT = results.filter((x) => !x.ok);
        if (failedT.length) throw new Error(`${failedT.length} failed`);
        return;
      }
      // Deep work's Start: the page under the sheet changes once the first tap starts a session
      // (the running card moves up; in the evening order, Up next and a one-line card
      // move too), so the aim comes from a rehearsal at whatever hour the demo runs: start a
      // session once, then pick the spot on Start that has a control under it now (left of the
      // middle first, where the Tasks tile is by day).
      const dwOpen = async () => {
        await toTab("today");
        await until(() => q('[data-act="dw"][data-action="start"]'), 3000);
        q('[data-act="dw"][data-action="start"]').click();
      };
      const dwClear = async () => {
        const open = window.previewDw.handle({ type: "sol_habits/deep_work" }).active;
        if (open) {
          window.previewDw.handle({ type: "sol_habits/deep_work_action", action: "stop" });
          window.previewDw.handle({
            type: "sol_habits/deep_work_session",
            session_id: open.id,
            delete: true,
          });
        }
        await panel._dwRead();
      };
      let dwAim = [0.3, 0.5];
      {
        await dwOpen();
        await until(() => q('#sheet button[type="submit"]'), 3000);
        await sleep(700);
        const start = q('#sheet button[type="submit"]');
        const r = start.getBoundingClientRect();
        // A control there that a finger would press (no sheet over the page by then, so a hit
        // test can tell). Sampled from the first moments after the tap (the cards move
        // into the running session's layout meanwhile; at 22:30 a spot over the shutdown tile
        // was over nothing 120 ms in) to 900 ms, and a spot is kept only if every sample has one.
        const under = (fx, fy) => {
          const px = r.left + r.width * fx,
            py = r.top + r.height * fy;
          const hit = root().elementFromPoint(px, py);
          return [
            ...root().querySelectorAll("#content [data-act], #tabs [data-act], .tabbar [data-act]"),
          ].some((e) => {
            const b = e.getBoundingClientRect();
            return px >= b.left && px <= b.right && py >= b.top && py <= b.bottom && e.contains(hit);
          });
        };
        const grid = [[0.3, 0.5]];
        for (const fy of [0.5, 0.25, 0.75, 0.1, 0.9])
          for (let fx = 0.05; fx < 1; fx += 0.05) grid.push([fx, fy]);
        start.click();
        const samples = [];
        const t0 = performance.now();
        for (const t of [60, 90, 120, 150, 200, 300]) {
          await sleep(Math.max(0, t - (performance.now() - t0)));
          if (!panel._sheet)
            samples.push(new Set(grid.map((g, i) => (under(...g) ? i : -1)).filter((i) => i >= 0)));
        }
        await until(() => !panel._sheet, 3000);
        await sleep(900);
        samples.push(new Set(grid.map((g, i) => (under(...g) ? i : -1)).filter((i) => i >= 0)));
        dwAim =
          grid.find((g, i) => samples.every((set) => set.has(i))) ||
          grid.find(([fx, fy]) => under(fx, fy)) ||
          dwAim;
        await dwClear();
        await sleep(500);
      }
      for (const gap of [80, 120, 200]) {
        await double(
          "deep work Start",
          dwOpen,
          'button[type="submit"]',
          "sol_habits/deep_work_action",
          gap,
          dwAim,
        );
        // Back to no session for the next round.
        await dwClear();
      }
      // The control under the finger changed. Two finger taps at one spot, the
      // second on whatever is there by then; it must not act when it is a different control.
      const writesFrom = (n0) =>
        window.CALLS.slice(n0)
          .map(name)
          .filter((n) => !reads.test(n));
      const twice = async (x, y, gap) => {
        await tapAt(x, y);
        await sleep(gap - 40);
        return tapAt(x, y);
      };
      // A habit row's Min goes once tapped; the row's main button (its options) slides under.
      for (const gap of [80, 150, 250]) {
        await toTab("plan:habits");
        await until(() => q("#content .hmin"), 3000);
        const min = q("#content .hmin");
        if (!min) {
          check(`habit Min @${gap} ms: a Min button to tap`, false, "none on Plan -> Habits");
          continue;
        }
        const [x, y] = h.at(min);
        const occ = min.dataset.occ;
        const n0 = window.CALLS.length;
        const second = await twice(x, y, gap);
        await sleep(900);
        const w = writesFrom(n0);
        check(
          `habit Min @${gap} ms: only the minimum went out`,
          w.length === 1 &&
            w[0] === "sol_habits/action" &&
            window.CALLS.slice(n0).some((c) => c.action === "minimum"),
          `${w.join(",")}; second over ${what(second)}`,
        );
        check(`habit Min @${gap} ms: no options sheet`, !panel._sheet, panel._sheet?.kind);
        if (panel._sheet) panel._closeSheet();
        // Open again for the next round (the preview has one habit with a minimum).
        await panel._undoHabit(occ, "habit");
        await sleep(700);
      }
      for (const gap of [80, 120, 200]) {
        await double(
          "habit menu Done",
          async () => {
            await toTab("plan:habits");
            // An open habit's "…" (a habit done in the round before stays in its place,
            // so the first row may be done).
            const open = q('#content .hit[data-act="habit-done"]')?.dataset.habit;
            q(`#content [data-act="habit-menu"].trail[data-habit="${open}"]`).click();
          },
          '[data-act="habit-action"][data-action="complete"]',
          "sol_habits/action",
          gap,
        );
      }
      // 450 ms too (SHEET_GHOST_MS is 500).
      for (const gap of [80, 120, 200, 450]) {
        await double(
          "remote Done",
          async () => {
            await toTab("home");
            q('#content [data-act="remote"]').click();
            // The remote's one close control is its X (no bottom Done).
          },
          ".sheet-x",
          null,
          gap,
        );
      }
      // The routine player's "Then:" chips: once one is marked, the next slides under the finger
      // (needs ?longroutine for enough chips).
      for (const gap of [80, 150, 250]) {
        const r = (panel._habitSource()?.routines || []).find((x) => x.completed_steps < x.total_steps);
        if (r) panel._openPlayer(r.routine_id);
        await until(() => root().querySelectorAll("#sheet .player-chip").length >= 2, 3000);
        await sleep(700);
        const chips = root().querySelectorAll("#sheet .player-chip");
        if (chips.length < 2) {
          check(
            `player Then chip @${gap} ms: two chips to tap`,
            false,
            `${chips.length} chips (use ?longroutine)`,
          );
          panel._closeSheet();
          continue;
        }
        const first = chips[0].dataset.step;
        const [x, y] = h.at(chips[0]);
        const n0 = window.CALLS.length;
        const second = await twice(x, y, gap);
        await sleep(1200);
        const steps = window.CALLS.slice(n0)
          .filter((c) => /routine/.test(c.type || ""))
          .map((c) => c.step_id);
        check(
          `player Then chip @${gap} ms: one step marked, the one tapped`,
          steps.length === 1 && steps[0] === first,
          `${steps.join(",")}; second over ${what(second)}`,
        );
        panel._closeSheet();
        await sleep(500);
      }
      // A sheet replaced in place. The habit editor's "Delete habit" opens "Delete X?",
      // whose Delete is exactly where "Delete habit" was: a double tap must not delete.
      for (const gap of [80, 150, 250]) {
        const lib = panel._habitLibrary();
        panel._openSheet({ kind: "habit-edit", habitId: lib[lib.length - 1].id, prev: null });
        await until(() => q('#sheet [data-act="habit-delete"]'), 3000);
        await sleep(700);
        const sh = q("#sheet .sheet");
        sh.scrollTop = sh.scrollHeight;
        await sleep(300);
        const [x, y] = h.at(q('#sheet [data-act="habit-delete"]'));
        const n0 = window.CALLS.length;
        const second = await twice(x, y, gap);
        await sleep(900);
        const w = writesFrom(n0);
        check(
          `habit Delete @${gap} ms: second tap was over the question's Delete`,
          second?.closest?.('#sheet [data-act="confirm-yes"]'),
          what(second),
        );
        check(
          `habit Delete @${gap} ms: nothing deleted, the question still asks`,
          !w.length && panel._sheet?.kind === "confirm",
          `${w.join(",")}; ${panel._sheet?.kind || "no sheet"}`,
        );
        panel._closeSheet();
        await sleep(600);
      }
      // A sheet replaced by one whose button at that spot is the SAME control
      // (confirm-yes, same words), so the identity guard can't tell them apart: only the
      // _sheetSwap arming stops the second tap.
      for (const gap of [80, 150, 250]) {
        let confirmed = 0;
        const ask = (title, next) =>
          panel._openSheet({
            kind: "confirm",
            title,
            body: "Same question twice.",
            confirm: "Go on",
            onConfirm: next,
          });
        ask("Step one", () => ask("Step two", () => (confirmed += 1)));
        await until(() => q('#sheet [data-act="confirm-yes"]'), 3000);
        await sleep(700);
        const [x, y] = h.at(q('#sheet [data-act="confirm-yes"]'));
        await tapAt(x, y);
        const armed = panel._sheetSwap === true && panel._sheet?.title === "Step two";
        await sleep(gap - 40);
        const over = await tapAt(x, y);
        await sleep(700);
        check(
          `same-control sheet swap @${gap} ms: second tap was over the new sheet's same button`,
          over?.closest?.('#sheet [data-act="confirm-yes"]'),
          what(over),
        );
        check(
          `same-control sheet swap @${gap} ms: guard armed, the second question still asks`,
          armed && confirmed === 0 && panel._sheet?.title === "Step two",
          `armed ${armed}, confirmed ${confirmed}, ${panel._sheet?.title || "no sheet"}`,
        );
        panel._closeSheet();
        await sleep(600);
      }
      // Ticking down Plan → Habits (above).
      await ticks();
      // Five quick taps on a gym stepper all count (the same control again always acts).
      await toTab("plan:gym");
      await until(
        () => q('[data-act="gym"][data-action="start"]') || q('[data-act="gym"][data-action="open"]'),
        4000,
      );
      (q('[data-act="gym"][data-action="open"]') || q('[data-act="gym"][data-action="start"]'))?.click();
      // A new workout has no lift picked yet: pick the first slot's lift so the steppers show.
      await until(
        () =>
          q('#sheet [data-act="gym"][data-action="w"]') || q('#sheet [data-act="gym"][data-action="pick"]'),
        4000,
      );
      if (!q('#sheet [data-act="gym"][data-action="w"]')) {
        q('#sheet [data-act="gym"][data-action="pick"]')?.click();
        await until(() => q('#sheet [data-act="gym"][data-action="pick-ex"]'), 3000);
        q('#sheet [data-act="gym"][data-action="pick-ex"]')?.click();
      }
      await until(() => q('#sheet [data-act="gym"][data-action="w"]'), 4000);
      await sleep(700);
      const plus = [...root().querySelectorAll('#sheet [data-act="gym"][data-action="w"]')]
        .filter((e) => Number(e.dataset.d) > 0)
        .sort((a, b) => b.dataset.d - a.dataset.d)[0];
      if (!plus) check("gym stepper: a weight + to tap", false, panel._sheet?.kind);
      else {
        const w0 = panel._sheet.w;
        const [px, py] = h.at(plus);
        for (let i = 0; i < 5; i++) {
          await tapAt(px, py);
          await sleep(40);
        }
        await sleep(500);
        const steps = Math.round((panel._sheet.w - w0) / Number(plus.dataset.d));
        check(
          "gym stepper: five taps 80 ms apart all count",
          steps === 5,
          `${steps} of 5 (${w0} -> ${panel._sheet.w})`,
        );
      }
      panel._closeSheet();
      await sleep(600);
      // A deliberate tap 600 ms after a sheet closed still acts.
      await toTab("home");
      q('#content [data-act="remote"]').click();
      await until(() => q("#sheet .sheet-x"), 3000);
      await sleep(700);
      const [dx, dy] = h.at(q("#sheet .sheet-x"));
      await tapAt(dx, dy);
      await sleep(600);
      const [tx, ty] = h.at(q('#tabs [data-act="tab"][data-tab="plan"]'));
      await tapAt(tx, ty);
      await sleep(700);
      check(
        "a tap 600 ms after the sheet closed still acts",
        !panel._sheet && panel._tab === "plan",
        `${panel._sheet?.kind || "no sheet"}, tab ${panel._tab}`,
      );
      const failed = results.filter((x) => !x.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // Navigation (step 5). Tab swipes start on the page's big title (h.title()), 60% across.
  Object.assign(DEMOS, {
    // Finger left 230 px: Plan -> Manage (or the tab right of ?tab=).
    "tab-swipe-left": async () => {
      await h.page(-230, { hold: 2 });
    },
    // Finger right 230 px: back one tab (use with ?tab=plan or later).
    "tab-swipe-right": async () => {
      await h.page(230, { hold: 2 });
    },
    // 90 px and a rest: springs back, the tab stays.
    "tab-swipe-cancel": async () => {
      await h.page(-90, { hold: 8 });
    },
    // A quick 70 px flick: switches although short of a third of the width.
    "tab-swipe-flick": async () => {
      await h.page(-70, { steps: 4, fast: true });
    },
    // At the end of the bar (Plan going right, Home going left): only a rubber band.
    "tab-swipe-end": async () => {
      await h.page(panel._tab === "home" ? -230 : 230, { hold: 6 });
    },
    // Started on a swipe row: the row swipes (left: its own action), the tab must not change.
    "tab-swipe-row": async () => {
      const el = await h.row();
      const [x, y] = await h.drag(el, -150, 14, { hold: 6 });
      h.cancel(x, y);
    },
    // Started in Home's scenes row, which scrolls sideways: nothing switches (?tab=home).
    "tab-swipe-scroller": async () => {
      await h.page(-230, { from: root().querySelector("#content .chips.scenes .chip") });
    },
    // Diagonal (as much down as across): a scroll, never a tab switch.
    "tab-swipe-diagonal": async () => {
      await h.page(-160, { dy: 160 });
    },
    // Wake page: a right swipe goes back to Plan (?tab=plan:wake; the same on plan:today and a
    // Manage section page).
    "wake-back": async () => {
      await h.page(230, { hold: 2 });
    },
    // Taps on the tab bar: Progress (from the right), then Plan (from the left).
    "tab-tap": async () => {
      await h.tabTap("progress");
      await h.wait(900);
      await h.tabTap("plan");
    },
    // The tab bar's pill (use ?tab=plan): Manage (the pill slides one tab right and the
    // Plan sub-bar slides down), Home (two tabs right, past the + button), then Plan (all the
    // way back left, the sub-bar slides up).
    "tab-pill": async () => {
      await h.tabTap("manage");
      await h.wait(900);
      await h.tabTap("home");
      await h.wait(900);
      await h.tabTap("plan");
    },
    // Plan's sub-bar (use ?tab=plan): Routines (its pill appears), Tasks (slides right, the
    // page in from the right), Habits (back left), Habits again (the dashboard, pill hidden).
    "plan-sub": async () => {
      for (const id of ["routines", "tasks", "habits", "habits"]) {
        await h.subTap(id);
        await h.wait(900);
      }
    },
    // Pull to refresh. A synthetic touch can't rubber-band the page, so the script moves the
    // page itself (a transform on the scroller's content, mimicking iOS overscroll) and feeds the
    // app the matching negative scrollTop, between a real touchstart and touchend.
    "pull-release": async () => {
      await h.pull([10, 25, 45, 65, 80, 92, 98], { hold: 6 });
    },
    "pull-cancel": async () => {
      await h.pull([10, 25, 45, 65, 80, 92, 80, 60, 45], { hold: 6 });
    },
    // Progress's grade calendar: right (the month before), then left (back to this month).
    "month-swipe": async () => {
      const cal = await h.find('[data-hswipe="month"]');
      await h.hdrag(cal, 150, 12, { hold: 2 });
      await h.wait(1400);
      await h.hdrag(await h.find('[data-hswipe="month"]'), -150, 12, { hold: 2 });
    },
    // The chat (?open=chat): right goes to the day before.
    "chat-day-swipe": async () => {
      await h.hdrag(h.inSheet(".chat-thread"), 150, 12, { hold: 2 });
    },
    // Progress's sub-bar (use ?tab=progress): Grades, Food, Gym, Gym again (dashboard).
    "progress-sub": async () => {
      for (const id of ["grades", "food", "gym", "gym"]) {
        await h.subTap(id);
        await h.wait(900);
      }
    },
  });
  // Quick routine ticks on Plan → Routines. Use
  // ?light&tab=plan:routines&longroutine&lag=400, and again with &failcmd=routine_action@2.
  // Four step rows of the Wake up routine are tapped 150 ms apart, each where a finger would land
  // (the element at that point gets the pointer events and a click with detail 1, so a row under
  // pointer-events: none loses the tap as on the phone). Checks: every tap shows done at once;
  // one routine_action per tap, in tap order, never two out at the same time, each with the day
  // the list was drawn from; in the end every step is done, or with the failcmd the second one
  // is back with "Couldn't check off …" and Retry while the other three still went out and stay
  // done. Results in window.__routineChecks; data-demo ends "done" or "error:<n> failed".
  Object.assign(DEMOS, {
    "routine-ticks": async () => {
      const results = (window.__routineChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const failing = /routine_action@2/.test(params.get("failcmd") || "");
      // ?finish: the third tick's write fails while the finish waits behind it, so the
      // finish must read the open steps again once the queue reaches it (actions.js
      // _finishRoutine) and close that step too. ?finish=day: the Sol day moves on (4 AM) while
      // the finish waits, so it keeps the steps it read at the tap, from the routine as drawn,
      // and never counts the user's own queued ticks.
      const finishMode = params.has("finish") ? params.get("finish") || "fail" : "";
      if (finishMode === "fail")
        window.previewNet.fail.push(`routine_action@${(window.previewNet.seen.routine_action || 0) + 3}`);
      let tapFinish = () => {};
      const finishTapped = new Promise((r) => (tapFinish = r));
      const sent = [];
      let out = 0,
        maxOut = 0;
      const send = panel._send.bind(panel);
      panel._send = async (msg, ...rest) => {
        if (msg?.type !== "sol_habits/routine_action") return send(msg, ...rest);
        sent.push({ ...msg, at: Date.now(), shownDay: panel._habitSource()?.habit_day?.day });
        maxOut = Math.max(maxOut, ++out);
        // ?finish: the third tick's write (the one that fails) waits until the finish is tapped.
        if (
          finishMode === "fail" &&
          msg.action === "done" &&
          sent.filter((m) => m.action === "done").length === 3
        )
          await finishTapped;
        try {
          return await send(msg, ...rest);
        } finally {
          out -= 1;
        }
      };
      const card = () =>
        [...root().querySelectorAll("#content .card.routine")].find(
          (c) => c.querySelectorAll('[data-act="routine-step"]').length >= 5,
        );
      await until(() => card(), 4000);
      const drawnDay = panel._habitSource()?.habit_day?.day;
      const open = [...card().querySelectorAll('[data-act="routine-step"][data-done="0"]')].map(
        (b) => b.dataset.step,
      );
      const ids = open.slice(0, 4);
      check("four open steps to tap", ids.length === 4, ids.length);
      const row = (id) => card()?.querySelector(`[data-act="routine-step"][data-step="${id}"]`);
      const sc = root().querySelector(".scroller");
      const r0 = row(ids[0]).getBoundingClientRect();
      if (r0.top < 140 || r0.bottom > innerHeight - 260) {
        sc.scrollTop += r0.top - 160;
        await sleep(400);
      }
      const shownAtOnce = [];
      // A tap the way a finger does it (pointer events, then a click with detail 1) on what is at
      // the centre of `el`. Returns what was hit.
      const fingerTap = async (el) => {
        const [x, y] = h.at(el, 0.5, 0.5);
        const hit = root().elementFromPoint(x, y);
        h.target = hit;
        h.down(x, y);
        await sleep(40);
        h.up(x, y);
        hit?.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            composed: true,
            cancelable: true,
            detail: 1,
            clientX: x,
            clientY: y,
          }),
        );
        h.target = null;
        return hit;
      };
      for (const [n, id] of ids.entries()) {
        const t0 = Date.now();
        const hit = await fingerTap(row(id));
        const target = hit?.closest?.('[data-act="routine-step"]');
        check(`tap ${n + 1} lands on its row`, target?.dataset.step === id, hit?.className || hit?.tagName);
        // "At once": drawn within 300 ms of the tap (waiting a fixed number of frames failed
        // under load when the render landed a frame later).
        shownAtOnce.push(await until(() => row(id)?.dataset.done === "1", 300));
        await sleep(Math.max(0, 150 - (Date.now() - t0)));
      }
      check("each tap shows done at once", shownAtOnce.every(Boolean), JSON.stringify(shownAtOnce));
      // ?finish: "Mark the rest done" tapped once the second tick's write has gone out (so
      // the first write and its refresh have landed: Sol's copy shows ticks 2 to 4 open again)
      // while the third and fourth are still queued. It must count and close only the step the user
      // didn't tick, and its Undo must reopen only that step (see finishMode above).
      const finishing = Boolean(finishMode);
      let finishToast = "";
      if (finishing) {
        const raw = () =>
          panel._habitSource()?.routines?.find((r) => r.steps.some((s) => s.step_id === ids[0]));
        const rawOpen = () => ids.some((id) => !raw()?.steps.find((s) => s.step_id === id)?.done);
        await until(rawOpen, 6000);
        check(
          "the race is set up (Sol's copy has ticks open again)",
          rawOpen(),
          JSON.stringify(raw()?.steps.map((s) => s.done)),
        );
        const fin = card()?.querySelector('[data-act="routine-finish"]');
        check("Mark the rest done is there", fin && !fin.disabled);
        if (fin) {
          fin.scrollIntoView({ block: "center" });
          await frames();
          // ?finish=day: the finish's turn in the routine queue waits until a read of the next
          // Sol day has landed, as when 4 AM passes while the user's ticks are still going out.
          const queue = panel._routineQueue;
          if (finishMode === "day" && queue) {
            window.previewNextDay();
            panel._routineQueue = (id, job) =>
              queue(id, async () => {
                panel._load();
                await until(() => panel._habitSource()?.habit_day?.day !== drawnDay, 6000);
                return job();
              });
          }
          await fingerTap(fin);
          tapFinish();
          if (queue) panel._routineQueue = queue;
          await until(() => sent.some((m) => m.action === "complete") && out === 0, 8000);
          await until(() => /marked done/.test(root().querySelector(".toast")?.textContent || ""), 3000);
          finishToast = root().querySelector(".toast")?.textContent || "";
        }
      }
      await until(() => sent.filter((m) => m.action === "done").length >= 4 && out === 0, 8000);
      await sleep(1500 + (window.previewNet?.lag || 0) * 2);
      const dones = sent.filter((m) => m.action === "done");
      check("one routine_action per tap", dones.length === 4, dones.length);
      check(
        "in tap order",
        JSON.stringify(dones.map((m) => m.step_id)) === JSON.stringify(ids),
        JSON.stringify(dones.map((m) => m.step_id)),
      );
      check(
        "all are done commands",
        sent.every((m) => (m.action === "done" && !m.completion) || (finishing && m.action === "complete")),
        JSON.stringify(sent.map((m) => m.action)),
      );
      check("one at a time", maxOut === 1, `max ${maxOut} at once`);
      check(
        "each sends the day on screen",
        sent.every((m) => m.day === drawnDay),
        `${drawnDay} ${JSON.stringify(sent.map((m) => m.day))}`,
      );
      check("distinct keys", new Set(sent.map((m) => m.idempotency_key)).size === sent.length);
      if (finishing) {
        const rest = open.slice(4);
        // What the finish should close: the steps the user didn't tick, plus (fail) the tick that failed.
        const closed = finishMode === "fail" ? [ids[2], ...rest] : rest;
        const mine = ids.filter((id) => !closed.includes(id));
        const complete = sent.find((m) => m.action === "complete");
        check(
          "finish goes out after the ticks",
          sent.at(-1)?.action === "complete",
          JSON.stringify(sent.map((m) => m.action)),
        );
        if (finishMode === "day")
          check(
            "the day moved on before the finish went out",
            complete && complete.shownDay !== drawnDay,
            `${drawnDay} -> ${complete?.shownDay}`,
          );
        check(
          "toast counts only the steps it closed",
          finishToast.startsWith(`${closed.length} step${closed.length === 1 ? "" : "s"} marked done`),
          finishToast,
        );
        // Read from the routine as drawn (a finished routine's card can fold away on Routines).
        const shown = () =>
          panel._routineShown(
            panel._habitSource()?.routines?.find((r) => r.steps.some((s) => s.step_id === ids[0])),
          );
        const doneMap = () => (shown()?.steps || []).map((s) => (s.done ? 1 : 0)).join("");
        await until(() => doneMap() && !doneMap().includes("0"), 2000);
        if (finishMode === "fail")
          check(
            "every step done after finish (the failed tick too)",
            doneMap() && !doneMap().includes("0"),
            doneMap(),
          );
        const before = sent.length;
        const undo = root().querySelector(".toast .toast-act");
        check("finish toast has Undo", undo);
        if (undo) undo.click();
        await until(() => /reopened/.test(root().querySelector(".toast")?.textContent || ""), 6000);
        await sleep(800 + (window.previewNet?.lag || 0) * 2);
        const undos = sent.slice(before);
        check(
          "Undo reopens only what the finish closed",
          undos.every((m) => m.action === "undo") &&
            JSON.stringify(undos.map((m) => m.step_id)) === JSON.stringify(closed),
          JSON.stringify(undos.map((m) => [m.action, m.step_id])),
        );
        check(
          "Undo goes to the finish's day",
          undos.every((m) => m.day === drawnDay),
          JSON.stringify(undos.map((m) => m.day)),
        );
        if (finishMode === "fail") {
          const stepDone = (id) => shown()?.steps.find((s) => s.step_id === id)?.done;
          check(
            "your own ticks stay done",
            mine.every((id) => stepDone(id)) && closed.every((id) => !stepDone(id)),
            doneMap(),
          );
          check(
            "the card is back with its rows",
            mine.every((id) => row(id)?.dataset.done === "1") &&
              closed.every((id) => row(id)?.dataset.done === "0"),
          );
        }
      }
      const doneNow = ids.map((id) => row(id)?.dataset.done === "1");
      const toast = root().querySelector(".toast")?.textContent || "";
      if (finishing) {
        // Checked above.
      } else if (failing) {
        check(
          "the failed step is back",
          JSON.stringify(doneNow) === JSON.stringify([true, false, true, true]),
          JSON.stringify(doneNow),
        );
        check("failure toast with Retry", /Couldn't check off/.test(toast) && /Retry/.test(toast), toast);
        check("the rest went out after the failure", sent.slice(2).length === 2);
      } else {
        check("every step ends up done", doneNow.every(Boolean), JSON.stringify(doneNow));
        const data = panel._habitSource()?.routines?.find((r) => r.steps.some((s) => s.step_id === ids[0]));
        check(
          "Sol's data agrees",
          ids.every((id) => data?.steps.find((s) => s.step_id === id)?.done),
          JSON.stringify(data?.steps.map((s) => s.done)),
        );
      }
      check("no card left busy", !card()?.classList.contains("busy"));
      panel._send = send;
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // Nothing moves under a finger on Plan → Habits. Use ?light&busy&tab=plan:habits.
  // The evening order (open habits first, 20:00 to 4 AM) is forced by reading Today's
  // _todayLate at 23:00, and a new visit (Plan's dashboard and back) starts it. Up to four open
  // rows' checks down the list (not a part's last open row) are tapped as a finger does it (pointer events and a click with detail 1 on what is
  // at the point), 400 ms apart, at points measured once before the first tap. Checks: each tap
  // lands on its own row and sends one sol_habits/action for that habit; no habit row's
  // absolute box (x, y, height) moves by 0.5 px or more at any frame while ticking, after the
  // writes and after a forced refresh (the 60 s timer's _load); a part that becomes all done
  // stays open; a new visit (another Plan page, then another tab) lists open habits first in
  // each part again. Results in window.__habitChecks.
  Object.assign(DEMOS, {
    "habit-stay": async () => {
      const results = (window.__habitChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const late = panel._todayLate;
      panel._todayLate = function () {
        const d = new Date();
        d.setHours(23, 0, 0, 0);
        return late.call(this, d);
      };
      const rows = () => [...root().querySelectorAll('#content [data-flip^="habit:"]')];
      const parts = () =>
        [...root().querySelectorAll("#content .card.list")]
          .filter((c) => c.querySelector('[data-flip^="habit:"]'))
          .map((c) =>
            [...c.querySelectorAll('[data-flip^="habit:"]')]
              .map((e) => (e.querySelector('.hit[data-act="habit-done"]') ? "o" : "d"))
              .join(""),
          );
      const openFirst = () => parts().every((p) => !/d+o/.test(p));
      const visit = async (how) => {
        if (how === "tab") {
          panel._setTab("progress");
          await sleep(600);
          panel._setTab("plan", "habits");
        } else {
          panel._planGo("dash");
          await sleep(600);
          panel._planGo("habits");
        }
        await until(() => rows().length, 3000);
        await sleep(900);
      };
      await visit("page");
      const sc = root().querySelector(".scroller");
      sc.scrollTop = 0;
      await sleep(600);
      const boxes = () =>
        Object.fromEntries(
          rows().map((e) => {
            const r = e.getBoundingClientRect();
            return [e.dataset.flip, [r.x, r.y, r.height]];
          }),
        );
      const base = boxes();
      const moved = [];
      let sampling = true;
      const sample = () => {
        const now = boxes();
        for (const k of Object.keys(base)) {
          const a = base[k],
            b = now[k];
          if (!b) moved.push(`${k.slice(-3)} gone`);
          else if (a.some((v, j) => Math.abs(v - b[j]) >= 0.5))
            moved.push(`${k.slice(-3)} ${a.map(Math.round)} -> ${b.map(Math.round)}`);
        }
        if (sampling && moved.length < 20) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      // Rows down the list, leaving each part's last open row open (so a done row then sits above
      // an open one, which a new visit must sort), and only rows a finger can reach.
      const targets = [...root().querySelectorAll('#content .hit[data-act="habit-done"]')]
        .filter((e) => {
          const all = [...e.closest(".card").querySelectorAll('.hit[data-act="habit-done"]')];
          return all.at(-1) !== e;
        })
        .filter((e) => {
          const [x, y] = h.at(e);
          return root().elementFromPoint(x, y)?.closest(".hit") === e;
        })
        .slice(0, 4)
        .map((e) => ({ occ: e.dataset.occ, pt: h.at(e) }));
      check("rows to tick", targets.length >= 3, targets.length);
      const calls0 = window.CALLS.length;
      for (const [n, t] of targets.entries()) {
        const t0 = Date.now();
        const [x, y] = t.pt;
        const hit = root().elementFromPoint(x, y);
        check(
          `tap ${n + 1} lands on its row`,
          hit?.closest?.('[data-act="habit-done"]')?.dataset.occ === t.occ,
          hit?.closest?.("[data-act]")?.dataset.act || hit?.tagName,
        );
        h.target = hit;
        h.down(x, y);
        await sleep(40);
        h.up(x, y);
        hit?.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            composed: true,
            cancelable: true,
            detail: 1,
            clientX: x,
            clientY: y,
          }),
        );
        h.target = null;
        await sleep(Math.max(0, 400 - (Date.now() - t0)));
      }
      await sleep(1500 + (window.previewNet?.lag || 0) * 2);
      const acts = window.CALLS.slice(calls0).filter((c) => c.type === "sol_habits/action");
      check(
        "one habit action per tap, each for its habit",
        acts.length === targets.length &&
          targets.every((t) => acts.some((c) => String(c.occurrence_id) === String(t.occ))),
        JSON.stringify(acts.map((c) => String(c.occurrence_id).slice(-3))),
      );
      check(
        "the ticked rows show done where they were",
        targets.every(
          (t) =>
            root().querySelector(`#content [data-flip="habit:${t.occ}"]`) &&
            !root().querySelector(`#content [data-flip="habit:${t.occ}"] .hit[data-act="habit-done"]`),
        ),
      );
      panel._load();
      await sleep(1500 + (window.previewNet?.lag || 0) * 2);
      panel._queueRender(true);
      await sleep(400);
      sampling = false;
      check(
        "no row moved within the visit (ticks, writes, refresh)",
        moved.length === 0,
        JSON.stringify(moved.slice(0, 4)),
      );
      const during = parts();
      check(
        "set up: a done row now sits above an open one",
        during.some((p) => /d+o/.test(p)),
        during.join("|"),
      );
      await visit("page");
      check("a new Plan page visit lists open habits first", openFirst(), parts().join("|"));
      await visit("tab");
      check("a new tab visit lists open habits first", openFirst(), parts().join("|"));
      panel._todayLate = late;
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // The Today card on Plan's dashboard. Use ?light&busy&tab=plan&lag=400. Done
  // on its Do next is tapped as a finger (pointer events, then a click with detail 1 at that
  // point): one command, the same as the hero's for that item (compared after an Undo on the
  // Today page), the tick shows in the same box, and no control of the dashboard moves by
  // 0.5 px through the tap, the write, a second tap at the same spot and a refresh. A new visit
  // then picks the next item. Results in window.__cardChecks.
  const tapPt = async (x, y) => {
    const t0 = root().elementFromPoint(x, y);
    h.target = t0;
    h.down(x, y);
    await sleep(40);
    h.up(x, y);
    const t = root().elementFromPoint(x, y);
    t?.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        composed: true,
        cancelable: true,
        detail: 1,
        clientX: x,
        clientY: y,
        view: window,
      }),
    );
    h.target = null;
    return t;
  };
  // Plan's pages. Use ?light&busy&tab=plan:habits&demo=plan-pages. Your habits,
  // the habit editor and history, Your routines, the routine editor, the usual wake times and
  // the routine player are pages with the standard header (Back names where it goes, one title,
  // the one action); Back walks the view stack; typing asks before it goes; Save is disabled until
  // something changed and sends the same command as before; a slow save of one routine keeps the
  // next routine's draft; the one-morning alarm sends nothing for an unchanged
  // time; New task's Add is a labelled button; the dashboard's Tasks tile counts a starred task
  // due today. Results in window.__routineChecks.
  Object.assign(DEMOS, {
    "plan-pages": async () => {
      const results = (window.__routineChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const q = (sel) => root().querySelector(sel);
      const click = async (sel, ms = 700) => {
        const el = typeof sel === "string" ? q(sel) : sel;
        if (!el) throw new Error(`no ${sel}`);
        el.click();
        await sleep(ms);
      };
      const head = () => ({
        page: q("#sheet .sheet")?.dataset.page || "",
        back: q("#sheet .pg-back span")?.textContent || "",
        title: q("#sheet-title")?.textContent || "",
        titles: root().querySelectorAll("#sheet-title").length,
        act: q("#sheet .pg-act span")?.textContent || "",
        dis: Boolean(q("#sheet .pg-act")?.disabled),
        kind: panel._sheet?.kind || "",
      });
      const type = (sel, text) => {
        const f = q(sel);
        f.value = text;
        f.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      };
      const sent = (n0, type) => window.CALLS.slice(n0).filter((c) => c.type === type);
      const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? [r.x, r.y, r.width, r.height].map(Math.round).join(",") : "none";
      };
      await until(() => panel._data?.today?.length, 5000);

      // ---- Your habits, the editor, back with typing, save.
      await click('[data-act="habit-library"]', 900);
      let s = head();
      check(
        "Your habits is a page: ‹ Habits · Your habits · New",
        s.page === "head" &&
          s.back === "Habits" &&
          s.title === "Your habits" &&
          s.titles === 1 &&
          s.act === "New" &&
          !q('#sheet [data-act="close"]:not(.sheet-x):not(.scrim)'),
        JSON.stringify(s),
      );
      const edit0 = q('#sheet [data-act="habit-edit"][data-habit]');
      const before = box(edit0);
      await panel._load();
      await sleep(600);
      check(
        "the list's buttons keep their boxes when data arrives",
        box(q('#sheet [data-act="habit-edit"][data-habit]')) === before,
        `${before} -> ${box(q('#sheet [data-act="habit-edit"][data-habit]'))}`,
      );
      const hid = q('#sheet [data-act="habit-edit"][data-habit]').dataset.habit;
      const hname = panel._habitLibrary().find((x) => x.id === hid).name;
      await click(`#sheet [data-act="habit-edit"][data-habit="${hid}"]`, 900);
      s = head();
      check(
        "the editor is a view of the page: ‹ Your habits · Edit habit · Save (disabled)",
        s.kind === "habit-edit" &&
          s.back === "Your habits" &&
          s.title === "Edit habit" &&
          s.act === "Save" &&
          s.dis &&
          s.titles === 1,
        JSON.stringify(s),
      );
      const del = q('#sheet .pg-danger [data-act="habit-delete"]');
      const form = q("#sheet #habit-form");
      check(
        "Delete habit is at the very end, apart from the form",
        del &&
          form &&
          del.getBoundingClientRect().top - form.getBoundingClientRect().bottom >= 24 &&
          !form.contains(del),
        box(del),
      );
      type('#sheet [name="h-name"]', `${hname} plus`);
      await sleep(200);
      check("typing enables Save", !head().dis, JSON.stringify(head()));
      await click("#sheet .pg-back", 600);
      check(
        "Back with typing asks first and stays",
        panel._sheet?.kind === "habit-edit" && /unsaved/i.test(q("#toast")?.textContent || ""),
        q("#toast")?.textContent,
      );
      await click('#toast [data-act="toast-action"]', 900);
      s = head();
      check(
        "Discard goes back to Your habits",
        s.kind === "library" && s.title === "Your habits" && s.back === "Habits",
        JSON.stringify(s),
      );
      await click(`#sheet [data-act="habit-edit"][data-habit="${hid}"]`, 900);
      check(
        "the editor opens again with the saved name",
        q('#sheet [name="h-name"]').value === hname,
        q('#sheet [name="h-name"]').value,
      );
      type('#sheet [name="h-name"]', `${hname} plus`);
      let n0 = window.CALLS.length;
      await click("#sheet .pg-act", 1600);
      const up = sent(n0, "sol_habits/update");
      check(
        "Save sends one update with the name only",
        up.length === 1 &&
          up[0].habit_id === hid &&
          JSON.stringify(up[0].changes) === JSON.stringify({ name: `${hname} plus` }),
        JSON.stringify(up),
      );
      check("after Save the page is back on Your habits", head().kind === "library", JSON.stringify(head()));
      // Delete asks over the page; Cancel returns to the editor.
      await click(`#sheet [data-act="habit-edit"][data-habit="${hid}"]`, 900);
      await click('#sheet .pg-danger [data-act="habit-delete"]', 900);
      check(
        "Delete habit asks in a sheet over the page",
        panel._sheet?.kind === "confirm" && root().querySelector("#pageunder .sheet[data-page]"),
        panel._sheet?.kind,
      );
      await click('#sheet [data-act="confirm-no"]', 900);
      check(
        "Cancel returns to the editor",
        head().kind === "habit-edit" && head().title === "Edit habit",
        JSON.stringify(head()),
      );
      await click("#sheet .pg-back", 700);
      await click("#sheet .pg-back", 900);
      check("Back from Your habits closes the page", !panel._sheet, panel._sheet?.kind);

      // ---- History from the habit sheet; the habit sheet's Skip apart from Done.
      const item = panel
        ._habitSource()
        .today.find(
          (x) => x.occurrence && !["completed", "skipped", "minimum_completed"].includes(x.occurrence.status),
        );
      panel._openHabitSheet(item.habit.id);
      await sleep(900);
      const done = q('#sheet [data-action="complete"]');
      const skip = q('#sheet [data-action="skip"]');
      check(
        "the habit sheet: Skip apart from Done, no bottom Cancel",
        skip &&
          done &&
          skip.closest(".actions") !== done.closest(".actions") &&
          skip.closest(".actions.apart") &&
          !q('#sheet .sheet-body [data-act="close"]'),
        box(skip),
      );
      await click('#sheet [data-act="history"]', 1200);
      s = head();
      check(
        "history is a page: ‹ Habits · <habit>",
        s.page === "head" &&
          s.kind === "history" &&
          s.back === "Habits" &&
          s.title === item.habit.name &&
          s.titles === 1,
        JSON.stringify(s),
      );
      await click("#sheet .pg-back", 900);
      check("Back from history closes it", !panel._sheet, panel._sheet?.kind);

      // ---- Routines: list, editor, the slow save of one routine and the next one's draft.
      panel._planGo("routines");
      await sleep(900);
      await click('#content [data-act="routines"]', 1200);
      s = head();
      check(
        "Your routines is a page: ‹ Routines · Your routines · New",
        s.page === "head" && s.back === "Routines" && s.title === "Your routines" && s.act === "New",
        JSON.stringify(s),
      );
      await click('#sheet [data-act="routine-edit"][data-routine]', 900);
      s = head();
      check(
        "the routine editor: ‹ Your routines · Edit routine · Save (disabled)",
        s.kind === "routine-edit" &&
          s.back === "Your routines" &&
          s.title === "Edit routine" &&
          s.act === "Save" &&
          s.dis,
        JSON.stringify(s),
      );
      await click('#sheet [data-act="step-edit"][data-op="down"][data-index="0"]', 600);
      check("moving a step enables Save", !head().dis, JSON.stringify(head()));
      const rid = panel._routineDraft.id;
      window.previewNet.slow = { routine_steps: 2500 };
      n0 = window.CALLS.length;
      await click("#sheet .pg-act", 400);
      await click("#sheet .pg-back", 500);
      await click('#toast [data-act="toast-action"]', 800);
      check(
        "Back during the save (Discard) shows the list",
        head().kind === "routines",
        JSON.stringify(head()),
      );
      await click("#sheet .pg-act", 800);
      type('#sheet [name="r-name"]', "Evening wind down");
      await sleep(3000);
      window.previewNet.slow = {};
      const st = sent(n0, "sol_habits/routine_steps");
      check(
        "the save sent routine_steps for the first routine",
        st.length === 1 && st[0].routine_id === rid,
        JSON.stringify(st).slice(0, 200),
      );
      check(
        "the slow save kept the new routine's draft and page",
        head().kind === "routine-edit" &&
          head().title === "New routine" &&
          panel._routineDraft?.name === "Evening wind down" &&
          q('#sheet [name="r-name"]')?.value === "Evening wind down",
        JSON.stringify([head(), panel._routineDraft?.name]),
      );
      await click("#sheet .pg-back", 600);
      await click('#toast [data-act="toast-action"]', 800);
      await click("#sheet .pg-back", 900);
      check("Back, Back closes the routines page", !panel._sheet, panel._sheet?.kind);

      // ---- The player as a page.
      const r = panel._habitSource().routines.find((x) => x.status !== "completed");
      if (r) {
        panel._openPlayer(r.routine_id);
        await sleep(1000);
        s = head();
        check(
          "the player is a page: ‹ Routines · <routine> · n of m done, no Close",
          s.page === "head" &&
            s.back === "Routines" &&
            s.title === r.name &&
            /of \d+ done/.test(q("#sheet .pg-sub")?.textContent || "") &&
            !q('#sheet .sheet-body [data-act="close"]'),
          JSON.stringify(s),
        );
        const doneBtn = q('#sheet [data-act="player-done"]');
        check(
          "the player's Done is in the lower half",
          doneBtn && doneBtn.getBoundingClientRect().top > innerHeight / 2,
          box(doneBtn),
        );
        n0 = window.CALLS.length;
        await click(doneBtn, 1200);
        const ra = sent(n0, "sol_habits/routine_action");
        check(
          "Done sends one routine_action done",
          ra.length === 1 && ra[0].action === "done" && ra[0].routine_id === r.routine_id,
          JSON.stringify(ra).slice(0, 200),
        );
        await click("#sheet .pg-back", 900);
        check("Back leaves the player", !panel._sheet, panel._sheet?.kind);
      }

      // ---- Usual wake times; the one-morning alarm with an unchanged time.
      panel._planGo("wake");
      await sleep(900);
      check(
        "the wake page has no stacked settings buttons",
        !q('#content .actions [data-act="wake-settings"]') && q('#content [data-act="wake-week"].row'),
        "",
      );
      await click('#content [data-act="wake-week"]', 900);
      s = head();
      check(
        "Usual wake times is a page: ‹ Wake · Usual wake times · Save (disabled)",
        s.page === "head" && s.back === "Wake" && s.title === "Usual wake times" && s.act === "Save" && s.dis,
        JSON.stringify(s),
      );
      const off = q("#sheet .wkoff");
      const ob = off.getBoundingClientRect();
      check(
        "Off toggles are 44 pt",
        ob.height >= 44 && ob.width >= 44 && off.querySelector("input").getBoundingClientRect().height >= 44,
        box(off),
      );
      await click(off.querySelector("input"), 300);
      check("an Off change enables Save", !head().dis, JSON.stringify(head()));
      n0 = window.CALLS.length;
      await click("#sheet .pg-act", 1400);
      check(
        "Save sends wake_schedule and closes",
        sent(n0, "sol_habits/wake_schedule").length === 1 && !panel._sheet,
        panel._sheet?.kind,
      );
      const usual = (panel._data.wake.upcoming || []).find((w) => w.wake_time && w.source !== "override");
      await click(`#content [data-act="wake-sheet"][data-date="${usual.wake_date}"]`, 800);
      n0 = window.CALLS.length;
      await click('#sheet form[data-form="wake"] [type="submit"]', 900);
      check(
        "plan-audit: the alarm at its usual time sends nothing",
        !sent(n0, "sol_habits/wake_override").length && !panel._sheet,
        JSON.stringify(window.CALLS.slice(n0)),
      );
      await click(`#content [data-act="wake-sheet"][data-date="${usual.wake_date}"]`, 800);
      type('#sheet [name="wake-time"]', "06:30");
      n0 = window.CALLS.length;
      await click('#sheet form[data-form="wake"] [type="submit"]', 900);
      const wo = sent(n0, "sol_habits/wake_override");
      check(
        "a changed time still sends wake_override",
        wo.length === 1 && wo[0].wake_time === "06:30" && wo[0].wake_date === usual.wake_date,
        JSON.stringify(wo),
      );

      // ---- New task: a labelled wide Add.
      panel._planGo("tasks");
      await sleep(900);
      await click('#content [data-act="task-compose"]', 800);
      const add = q("#sheet [data-task-go]");
      check(
        "New task's Add is a labelled button, disabled until typed, Cancel beside it",
        add?.textContent.trim() === "Add" &&
          add.disabled &&
          q("#sheet [data-task-close]") &&
          add.getBoundingClientRect().width > q("#sheet [data-task-close]").getBoundingClientRect().width,
        box(add),
      );
      type('#sheet [name="task-title"]', "Buy stamps");
      await sleep(200);
      n0 = window.CALLS.length;
      await click(add, 1200);
      check(
        "Add sends task_create",
        sent(n0, "sol_habits/task_create").length === 1 &&
          sent(n0, "sol_habits/task_create")[0].title === "Buy stamps",
        JSON.stringify(window.CALLS.slice(n0)).slice(0, 200),
      );
      panel._closeSheet();
      await sleep(500);

      // ---- The dashboard's Tasks tile counts a starred task due today.
      const tasks = panel._data.tasks;
      const today = tasks.today;
      const f = (tasks.focus || [])[0];
      if (f) {
        const due = { ...f, due_at: new Date(`${today}T12:00:00`).toISOString(), done: false };
        panel._data.tasks = { ...tasks, focus: [due, ...(tasks.focus || []).slice(1)] };
        panel._planGo("dash");
        await sleep(900);
        const tile = q('#content [data-act="plan-sub"][data-plan="tasks"]');
        check(
          "the Tasks tile counts a starred task due today",
          tile && !/none due today/.test(tile.textContent),
          tile?.textContent,
        );
        panel._data.tasks = tasks;
      }
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // "Done earlier…" (backdate). Use ?light&tab=plan:habits&demo=habit-earlier (also ?dark, ?u=1.4,
  // ?nobackdate). On an open habit's sheet: the option sits after Done (and the minimum) and
  // before the rest, and a refresh that drops the feature mid-visit neither removes it nor moves
  // a button; it opens a time sheet set to now; a future time is refused in a toast with nothing
  // sent and nothing in the sheet moved; 08:00 sends one complete with occurred_at at 08:00 today
  // and the phone's offset, and the row shows done. With ?nobackdate the option is not there and
  // the sheet is exactly as before. Results in window.__habitChecks.
  Object.assign(DEMOS, {
    "habit-earlier": async () => {
      const results = (window.__habitChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const old = params.has("nobackdate");
      await until(() => panel._data?.today?.length, 5000);
      const item =
        panel._data.today.find(
          (x) =>
            x.occurrence &&
            ["pending", "in_progress"].includes(x.occurrence.status) &&
            x.habit.allow_minimum_consistency &&
            x.habit.minimum_value != null,
        ) ||
        panel._data.today.find(
          (x) => x.occurrence && ["pending", "in_progress"].includes(x.occurrence.status),
        );
      check("an open habit to use", item, "");
      if (!item) throw new Error("no open habit");
      const sheetBtns = () => [...root().querySelectorAll("#sheet .actions .btn")];
      const boxes = () =>
        sheetBtns()
          .map((b) => {
            const r = b.getBoundingClientRect();
            return `${b.textContent}@${Math.round(r.y)}:${Math.round(r.height)}`;
          })
          .join("|");
      panel._openHabitSheet(item.habit.id);
      await until(() => sheetBtns().length, 3000);
      await sleep(700);
      const labels = sheetBtns().map((b) => b.textContent);
      const earlierBtn = root().querySelector('#sheet [data-act="habit-earlier"]');
      if (old) {
        check(
          "an older backend: no Done earlier",
          !earlierBtn && !labels.some((l) => /earlier/i.test(l)),
          labels.join(","),
        );
        // The habit sheet has no bottom Cancel (the X closes it) and Skip sits last,
        // apart from Done.
        check(
          "an older backend: the sheet as before",
          labels[0].startsWith("Done") &&
            !labels.includes("Done earlier…") &&
            /^Skip/.test(labels[labels.length - 1]),
          labels.join(","),
        );
        const failed = results.filter((c) => !c.ok);
        if (failed.length) throw new Error(`${failed.length} failed`);
        return;
      }
      check("Done earlier is offered", earlierBtn?.textContent === "Done earlier…", labels.join(","));
      const i = labels.indexOf("Done earlier…");
      check(
        "after Done and the minimum, before the rest",
        i >= 1 &&
          labels.slice(0, i).every((l) => /^Done|^Did the minimum/.test(l)) &&
          /Remind me|Skip/.test(labels[i + 1] || ""),
        labels.join(","),
      );
      const before = boxes();
      delete panel._data.habit_day.features;
      panel._queueRender(true);
      await sleep(500);
      check(
        "a refresh without the feature mid-visit moves nothing",
        boxes() === before,
        `${before} -> ${boxes()}`,
      );
      panel._data.habit_day.features = ["backdate"];
      await tapPt(...h.at(root().querySelector('#sheet [data-act="habit-earlier"]')));
      await until(() => panel._sheet?.kind === "habit-earlier", 2000);
      await sleep(700);
      const input = root().querySelector('#sheet [name="earlier-time"]');
      const nowClock = (() => {
        const d = new Date();
        return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      })();
      check(
        "the time sheet opens set to now",
        input?.type === "time" &&
          Math.abs(
            Number(input.value.slice(0, 2)) * 60 +
              Number(input.value.slice(3)) -
              (Number(nowClock.slice(0, 2)) * 60 + Number(nowClock.slice(3))),
          ) <= 1,
        `${input?.value} vs ${nowClock}`,
      );
      check(
        "its title names the habit",
        /When did you do/.test(root().querySelector("#sheet #sheet-title")?.textContent || ""),
      );
      const calls0 = window.CALLS.length;
      const formBoxes = () =>
        [...root().querySelectorAll("#sheet .btn, #sheet input")]
          .map((b) => {
            const r = b.getBoundingClientRect();
            return `${Math.round(r.y)}:${Math.round(r.height)}`;
          })
          .join("|");
      const f0 = formBoxes();
      input.value = "23:59";
      await tapPt(...h.at(root().querySelector('#sheet button[type="submit"]')));
      await sleep(600);
      const future = new Date();
      future.setHours(23, 59, 0, 0);
      if (future > new Date()) {
        check(
          "a future time is refused in a toast",
          /hasn't come yet/.test(root().querySelector(".toast")?.textContent || panel._toast || ""),
          root().querySelector(".toast")?.textContent,
        );
        check("nothing sent for it", !window.CALLS.slice(calls0).some((c) => c.type === "sol_habits/action"));
        check(
          "the sheet stays, nothing in it moved",
          panel._sheet?.kind === "habit-earlier" && formBoxes() === f0,
          `${f0} -> ${formBoxes()}`,
        );
      }
      await sleep(1200);
      input.value = "08:00";
      await tapPt(...h.at(root().querySelector('#sheet button[type="submit"]')));
      await sleep(1500 + (window.previewNet?.lag || 0) * 2);
      const acts = window.CALLS.slice(calls0).filter((c) => c.type === "sol_habits/action");
      const today = fixtures.today || panel._data.habit_day.day;
      check(
        "one complete with occurred_at at 08:00 today",
        acts.length === 1 &&
          acts[0].action === "complete" &&
          String(acts[0].occurrence_id) === String(item.occurrence.id) &&
          new RegExp(`^${panel._data.habit_day.day}T08:00:00[+-]\\d{2}:\\d{2}$`).test(
            acts[0].occurred_at || "",
          ),
        JSON.stringify(acts),
      );
      check(
        "the sheet closed and the habit shows done",
        !panel._sheet &&
          panel._data.today.find((x) => x.habit.id === item.habit.id)?.occurrence?.status === "completed",
        `${panel._sheet?.kind} ${today}`,
      );
      check(
        "the toast names the time",
        /done at 8:00 AM/.test(root().querySelector(".toast")?.textContent || ""),
        root().querySelector(".toast")?.textContent,
      );
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // ---- The shell. Results in
  // window.__shellChecks; data-demo ends "done" or "error:<n> failed".
  //   undo-action    ?light&tab=plan:tasks&lag=1500 (at 17:30): an Undo belongs to one action
  //   sheet-leave   ?light&tab=plan: typing asks first on the X, a drag down and Escape
  //   number-fields ?light&tab=plan: a number field's content is replaced by what is typed
  //   stale-day     ?light&tab=plan:habits: a habit tapped on a list from before 4 AM
  //   home-toast    ?dark&tab=home: on Home the toast takes every tap on its box
  //   shell-pages   ?light&busy&tab=home: Needs attention and Today's activity are pages
  //   tab-pages     ?light&busy&tab=progress: one Back, in one place, on every tab page
  //   tab-memory    ?light&busy&tab=manage: Manage's sub-bar; a tab remembers its page
  const shell = () => {
    const results = (window.__shellChecks = []);
    return {
      check: (name, ok, extra = "") =>
        results.push({
          name,
          ok: Boolean(ok),
          extra: String(typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 300),
        }),
      done: () => {
        const f = results.filter((c) => !c.ok);
        if (f.length) throw new Error(`${f.length} failed`);
      },
    };
  };
  const sq = (sel) => root().querySelector(sel);
  const sqa = (sel) => [...root().querySelectorAll(sel)];
  const wrote = (n0, re) => window.CALLS.slice(n0).filter((c) => re.test(c.type || ""));
  const toastText = () => (sq("#toast")?.hidden ? "" : sq("#toast")?.textContent || "");
  const undoBtn = () => (sq("#toast")?.hidden ? null : sq("#toast .toast-act"));
  const boxOf = (el) => {
    const r = el.getBoundingClientRect();
    return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 2) / 2);
  };
  // A plain sheet (not a page) with a note and two number fields, kind "sheet-demo" (only here).
  const sheetDemo = () => {
    if (!panel.__sheetDemo) {
      panel.__sheetDemo = true;
      const draw = panel._renderSheet;
      panel._renderSheet = function () {
        if (this._sheet?.kind !== "sheet-demo") return draw.call(this);
        return `<h3 id="sheet-title">Demo sheet</h3><label class="field"><span>Note</span><input name="sd-note" value="" autocomplete="off"></label><label class="field"><span>Weight</span><input name="sd-w" type="text" inputmode="decimal" value="180"></label><label class="field"><span>Grams</span><input name="sd-g" type="number" value="28"></label><div class="actions"><button class="btn" data-act="close">Cancel</button></div>`;
      };
    }
    panel._openSheet({
      kind: "sheet-demo",
      onClose: () => {
        window.__sdClosed = (window.__sdClosed || 0) + 1;
      },
    });
  };
  Object.assign(DEMOS, {
    "undo-action": async () => {
      const { check, done } = shell();
      const lag = window.previewNet.lag;
      await until(() => sq('#content [data-act="overdue-today"]'), 6000);
      let n0 = window.CALLS.length;
      await tapPt(...h.at(sq('#content [data-act="overdue-today"]')));
      await until(() => undoBtn(), lag * 10 + 4000);
      check(
        "1: All to today offers Undo",
        undoBtn() && !undoBtn().hasAttribute("aria-disabled"),
        toastText(),
      );
      check(
        "1: it moved the overdue tasks",
        wrote(n0, /task_reschedule$/).length >= 1,
        wrote(n0, /task_reschedule$/).length,
      );
      await sleep(lag + 500);
      // A task ticked while that toast is up: its write is on the way for `lag` ms.
      const tick = sqa('#content .hit[data-act="task-done"][data-done="0"]').find((e) => {
        const r = e.getBoundingClientRect();
        return r.top > 150 && r.bottom < innerHeight - 220;
      });
      const taskId = tick?.dataset.task;
      check("2: a task to tick", tick && undoBtn(), `${taskId} ${toastText()}`);
      n0 = window.CALLS.length;
      const box0 = undoBtn() ? boxOf(undoBtn()) : null;
      await tapPt(...h.at(tick));
      await sleep(250);
      const b = undoBtn();
      check(
        "2: with the tick on its way the move's Undo is retired, in the same box",
        b && b.getAttribute("aria-disabled") === "true" && String(boxOf(b)) === String(box0),
        `${b?.outerHTML} ${box0} -> ${b && boxOf(b)}`,
      );
      if (b) await tapPt(...h.at(b));
      await sleep(400);
      check(
        "3: a tap on it moves nothing back",
        wrote(n0, /task_reschedule$/).length === 0,
        wrote(n0, /task_reschedule$/),
      );
      await until(() => undoBtn() && !undoBtn().hasAttribute("aria-disabled"), lag * 3 + 4000);
      check("4: the tick's own toast has its Undo", /done/.test(toastText()) && undoBtn(), toastText());
      if (undoBtn()) await tapPt(...h.at(undoBtn()));
      await until(() => wrote(n0, /task_action$/).some((c) => c.action === "reopen"), lag * 3 + 4000);
      const re = wrote(n0, /task_action$/).filter((c) => c.action === "reopen");
      check(
        "5: that Undo reopens the ticked task and moves nothing",
        re.length === 1 &&
          String(re[0].task_id) === String(taskId) &&
          wrote(n0, /task_reschedule$/).length === 0,
        wrote(n0, /task_/),
      );
      await sleep(lag * 2 + 1500);
      // Two ticks 300 ms apart: the first one's toast, arriving while the second is on its way,
      // has no Undo; the second one's has.
      const two = sqa('#content .hit[data-act="task-done"][data-done="0"]')
        .filter((e) => {
          const r = e.getBoundingClientRect();
          return r.top > 150 && r.bottom < innerHeight - 220;
        })
        .slice(0, 2);
      check("6: two tasks to tick", two.length === 2);
      if (two.length === 2) {
        n0 = window.CALLS.length;
        await tapPt(...h.at(two[0]));
        await sleep(300);
        await tapPt(...h.at(two[1]));
        await until(() => /done/.test(toastText()), lag * 2 + 3000);
        check(
          "6: the first tick's toast (the second still on its way) offers no Undo",
          /done/.test(toastText()) && !undoBtn(),
          `${toastText()} ${undoBtn()?.outerHTML || ""}`,
        );
        await until(() => undoBtn(), lag * 3 + 3000);
        check(
          "6: the second tick's toast has its Undo",
          undoBtn() && !undoBtn().hasAttribute("aria-disabled"),
          toastText(),
        );
      }
      // A backdated check-off's Undo is retired by the next tick like any other.
      await sleep(lag + 800);
      panel._setTab("plan", "habits");
      await until(() => sq('#content .hit[data-act="habit-done"]'), 5000);
      await sleep(900);
      panel._data.habit_day.features = ["backdate"];
      const open = panel._data.today.filter(
        (x) => x.occurrence && ["pending", "in_progress"].includes(x.occurrence.status),
      );
      check("7: two open habits", open.length >= 2, open.length);
      panel._openHabitEarlier(open[0].habit.id, open[0].occurrence.id);
      await until(() => panel._sheet?.kind === "habit-earlier" && sq('#sheet [name="earlier-time"]'), 3000);
      await sleep(600);
      sq('#sheet [name="earlier-time"]').value = "08:00";
      n0 = window.CALLS.length;
      await tapPt(...h.at(sq('#sheet button[type="submit"]')));
      await until(() => /done at 8:00 AM/.test(toastText()) && undoBtn(), lag * 3 + 4000);
      check(
        "7: the backdated check-off offers Undo",
        /done at 8:00 AM/.test(toastText()) && undoBtn() && !undoBtn().hasAttribute("aria-disabled"),
        toastText(),
      );
      await sleep(900);
      const other = sq(`#content .hit[data-act="habit-done"][data-occ="${open[1].occurrence.id}"]`);
      other?.scrollIntoView({ block: "center" });
      await sleep(400);
      const n1 = window.CALLS.length;
      if (other) await tapPt(...h.at(other));
      await sleep(250);
      check(
        "7: the next tick retires it",
        undoBtn()?.getAttribute("aria-disabled") === "true",
        undoBtn()?.outerHTML || toastText(),
      );
      if (undoBtn()) await tapPt(...h.at(undoBtn()));
      await sleep(lag + 600);
      check(
        "7: a tap on it corrects nothing",
        wrote(n1, /sol_habits\/correct$/).length === 0,
        wrote(n1, /correct$/),
      );
      done();
    },
    // The alarm sheet opened over a page (Shut down the day): Set, No alarm and an unchanged
    // time each come back to the page below, with the same command as before.
    "wake-over-page": async () => {
      const { check, done } = shell();
      await until(() => panel._data?.wake?.next, 5000);
      const page = async () => {
        if (panel._sheet?.kind !== "shutdown") {
          panel._openShutdown();
          await sleep(900);
        }
        await until(() => sq('#sheet [data-act="shutdown-wake"]'), 3000);
        await sleep(700);
        sq('#sheet [data-act="shutdown-wake"]').scrollIntoView({ block: "center" });
        await sleep(400);
        await tapPt(...h.at(sq('#sheet [data-act="shutdown-wake"]')));
        await until(() => panel._sheet?.kind === "wake" && sq('#sheet [name="wake-time"]'), 3000);
        await sleep(700);
      };
      const date = () => sq('#sheet form[data-form="wake"]')?.dataset.date;
      const onPage = () =>
        panel._sheet?.kind === "shutdown" &&
        sq("#sheet .sheet")?.dataset.page === "head" &&
        sq("#sheet-title")?.textContent === "Shut down the day";
      await page();
      check(
        "the alarm sheet is over the page",
        panel._sheet?.kind === "wake" && panel._pageUnder()?.kind === "shutdown",
        panel._sheet?.kind,
      );
      // An unchanged time: nothing sent, back on the page.
      let n0 = window.CALLS.length;
      await tapPt(...h.at(sq('#sheet form[data-form="wake"] button[type="submit"]')));
      await sleep(900);
      check(
        "unchanged: back on the page, nothing sent",
        onPage() && !wrote(n0, /wake_override$/).length,
        `${panel._sheet?.kind} ${wrote(n0, /wake_override$/).length}`,
      );
      // Set a new time.
      await page();
      const d = date();
      const f = sq('#sheet [name="wake-time"]');
      f.value = "06:10";
      f.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      n0 = window.CALLS.length;
      await tapPt(...h.at(sq('#sheet form[data-form="wake"] button[type="submit"]')));
      await until(() => panel._sheet?.kind !== "wake", 4000);
      await sleep(800);
      const set = wrote(n0, /wake_override$/);
      check(
        "Set: the same command as before",
        set.length === 1 && set[0].wake_date === d && set[0].wake_time === "06:10",
        JSON.stringify(set),
      );
      check("Set: back on the page", onPage(), panel._sheet?.kind);
      // No alarm.
      await page();
      const off = sq('#sheet [data-act="wake-off"]');
      if (off) {
        n0 = window.CALLS.length;
        await tapPt(...h.at(off));
        await sleep(900);
        const sent = wrote(n0, /wake_override$/);
        check(
          "No alarm: the same command as before",
          sent.length === 1 && sent[0].wake_time === null,
          JSON.stringify(sent),
        );
        check("No alarm: back on the page", onPage(), panel._sheet?.kind);
      } else check("No alarm is offered for a morning with an alarm", false, date());
      // From the Wake tab page (no page under it) the sheet closes as before.
      panel._closeSheet();
      await sleep(400);
      panel._setTab("plan", "wake");
      await sleep(900);
      await until(() => sq('#content [data-act="wake-sheet"]'), 3000);
      await tapPt(...h.at(sq('#content [data-act="wake-sheet"]')));
      await until(() => panel._sheet?.kind === "wake", 3000);
      await sleep(700);
      await tapPt(...h.at(sq('#sheet form[data-form="wake"] button[type="submit"]')));
      await sleep(900);
      check(
        "from the Wake tab page: the sheet closes onto it",
        !panel._sheet && panel._planView === "wake",
        panel._sheet?.kind,
      );
      done();
    },
    "sheet-leave": async () => {
      const { check, done } = shell();
      await until(() => panel._data, 5000);
      const asked = () => /unsaved changes/.test(toastText()) && undoBtn()?.textContent === "Discard";
      const clear = async () => {
        panel._toast = null;
        panel._toastAction = null;
        panel._renderToast();
        await sleep(350);
      };
      const type = () => {
        const f = sq('#sheet [name="sd-note"]');
        f.value = "typed";
        f.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      };
      sheetDemo();
      await until(() => sq('#sheet [name="sd-note"]'), 3000);
      await sleep(700);
      // Nothing typed: the X closes at once.
      await tapPt(...h.at(sq("#sheet .sheet-x")));
      await sleep(600);
      check("clean: the X closes", !panel._sheet && !asked(), panel._sheet?.kind);
      await sleep(600);
      sheetDemo();
      await until(() => sq('#sheet [name="sd-note"]'), 3000);
      await sleep(700);
      type();
      await tapPt(...h.at(sq("#sheet .sheet-x")));
      await sleep(400);
      check(
        "typed: the X asks first and the sheet stays",
        panel._sheet?.kind === "sheet-demo" && asked(),
        toastText(),
      );
      await clear();
      sq("#sheet .sheet").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
      );
      await sleep(400);
      check(
        "typed: Escape asks first and the sheet stays",
        panel._sheet?.kind === "sheet-demo" && asked(),
        toastText(),
      );
      await clear();
      const grab = h.grab();
      const [gx, gy] = h.at(grab);
      await h.vdrag(grab, [20, 60, 110, 170, 230, 280], { fast: true });
      h.up(gx, gy + 280);
      h.target = null;
      await sleep(700);
      check(
        "typed: a drag down asks first and the sheet comes back",
        panel._sheet?.kind === "sheet-demo" &&
          asked() &&
          Math.abs(sq("#sheet .sheet").getBoundingClientRect().bottom - innerHeight) < 2,
        `${toastText()} ${sq("#sheet .sheet")?.getBoundingClientRect().bottom}`,
      );
      await clear();
      const scrim = sq("#sheet .scrim");
      scrim.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          composed: true,
          cancelable: true,
          detail: 1,
          clientX: 195,
          clientY: 20,
        }),
      );
      await sleep(400);
      check(
        "typed: a tap beside the sheet asks first (as before)",
        panel._sheet?.kind === "sheet-demo" && asked(),
        toastText(),
      );
      const closed0 = window.__sdClosed || 0;
      await tapPt(...h.at(undoBtn()));
      await sleep(600);
      check(
        "Discard closes it as dismissed",
        !panel._sheet && (window.__sdClosed || 0) === closed0 + 1,
        panel._sheet?.kind,
      );
      await sleep(600);
      sheetDemo();
      await until(() => sq('#sheet [name="sd-note"]'), 3000);
      await sleep(700);
      type();
      await tapPt(...h.at(sq('#sheet .actions [data-act="close"]')));
      await sleep(500);
      check(
        "typed: Cancel still closes without asking",
        !panel._sheet && !asked(),
        `${panel._sheet?.kind} ${toastText()}`,
      );
      done();
    },
    "number-fields": async () => {
      const { check, done } = shell();
      await until(() => panel._data, 5000);
      // In a window without focus (the demo runner's) focus() moves no focus event: send the one
      // the browser would. A real tap was checked by hand (soldrive: tap, type 185 -> "185").
      const focus = (f) => {
        f.focus();
        if (!document.hasFocus())
          f.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }));
      };
      sheetDemo();
      await until(() => sq('#sheet [name="sd-w"]'), 3000);
      await sleep(700);
      for (const [name, was, typed] of [
        ["sd-w", "180", "185"],
        ["sd-g", "28", "30"],
      ]) {
        const f = sq(`#sheet [name="${name}"]`);
        focus(f);
        await sleep(60);
        document.execCommand("insertText", false, typed);
        await sleep(60);
        check(`${name}: typing ${typed} over ${was} gives ${typed}`, f.value === typed, f.value);
        f.blur();
      }
      // A second tap into the middle, on purpose: the caret stays where it was put.
      const f = sq('#sheet [name="sd-w"]');
      focus(f);
      await sleep(80);
      check(
        "on focus the whole number is selected",
        f.selectionStart === 0 && f.selectionEnd === f.value.length,
        `${f.selectionStart}-${f.selectionEnd}`,
      );
      f.setSelectionRange(1, 1);
      f.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, detail: 1 }));
      await sleep(300);
      check(
        "a caret placed afterwards stays",
        f.selectionStart === 1 && f.selectionEnd === 1,
        `${f.selectionStart}-${f.selectionEnd}`,
      );
      document.execCommand("insertText", false, "9");
      check("and typing there inserts", f.value === "1985", f.value);
      const note = sq('#sheet [name="sd-note"]');
      note.value = "abc";
      focus(note);
      await sleep(80);
      check(
        "a text field is left alone",
        !(note.selectionStart === 0 && note.selectionEnd === 3),
        `${note.selectionStart}-${note.selectionEnd}`,
      );
      check(
        "number fields are 16 px or more (no iOS zoom)",
        ["sd-w", "sd-g"].every(
          (n) => parseFloat(getComputedStyle(sq(`#sheet [name="${n}"]`)).fontSize) >= 16,
        ),
      );
      done();
    },
    "stale-day": async () => {
      const { check, done } = shell();
      await until(() => sq('#content .hit[data-act="habit-done"]'), 6000);
      await sleep(600);
      const day0 = panel._data.habit_day.day;
      // The list on screen was drawn before 4 AM: the phone's day has moved on, and so has Sol's.
      const stale = () => {
        panel._loadedPhoneDay = "2000-01-01";
        return window.previewNextDay();
      };
      const day1 = stale();
      const hit = sqa('#content .hit[data-act="habit-done"]').find((e) => {
        const r = e.getBoundingClientRect();
        return r.top > 150 && r.bottom < innerHeight - 220;
      });
      let n0 = window.CALLS.length;
      await tapPt(...h.at(hit));
      await until(() => /New day/.test(toastText()), 6000);
      await sleep(800);
      check(
        "the tap is refused: nothing sent for the old day's habit",
        wrote(n0, /sol_habits\/action$/).length === 0,
        wrote(n0, /action$/),
      );
      check("the toast says so", toastText() === "New day: list refreshed", toastText());
      check(
        "the list is the new day's",
        panel._data.habit_day.day === day1 && day1 !== day0,
        `${day0} -> ${panel._data.habit_day.day}`,
      );
      check(
        "no row is left drawn as done",
        !sq("#content .hit .check.drawn") && !panel._busy.has(`habit:${hit.dataset.occ}`),
      );
      // A tap on the fresh list goes out as usual.
      await sleep(2600);
      const hit2 = sqa('#content .hit[data-act="habit-done"]').find((e) => {
        const r = e.getBoundingClientRect();
        return r.top > 150 && r.bottom < innerHeight - 220;
      });
      n0 = window.CALLS.length;
      await tapPt(...h.at(hit2));
      await until(() => wrote(n0, /sol_habits\/action$/).length, 4000);
      check(
        "a tap on the fresh list is sent",
        wrote(n0, /sol_habits\/action$/).length === 1 &&
          String(wrote(n0, /sol_habits\/action$/)[0].occurrence_id) === String(hit2.dataset.occ),
        wrote(n0, /action$/),
      );
      // A backdated check-off drawn before 4 AM is refused the same way.
      await sleep(1500);
      const open = panel._data.today.find(
        (x) => x.occurrence && ["pending", "in_progress"].includes(x.occurrence.status),
      );
      stale();
      n0 = window.CALLS.length;
      const ok = await panel._habitAction(open.habit.id, open.occurrence.id, "complete", {
        occurredAt: `${panel._data.habit_day.day}T08:00:00+00:00`,
        clock: "08:00",
      });
      await sleep(600);
      check(
        "a backdated check-off from the old list is refused too",
        ok === false &&
          wrote(n0, /sol_habits\/action$/).length === 0 &&
          toastText() === "New day: list refreshed",
        `${ok} ${toastText()}`,
      );
      done();
    },
    "home-toast": async () => {
      const { check, done } = shell();
      await until(() => sq('#content [data-act="room-off"]:not([disabled])'), 6000);
      await sleep(600);
      const sent = () => window.CALLS.filter((c) => c.service || c.moreInfo).length;
      const n0 = sent();
      await tapPt(...h.at(sq('#content [data-act="room-off"]:not([disabled])')));
      await until(() => /turned off/.test(toastText()) && undoBtn(), 4000);
      await sleep(700);
      const n1 = sent();
      const t = sq("#toast");
      const r = t.getBoundingClientRect();
      const bar = sq(".tabbar").getBoundingClientRect();
      const plus = sq(".capture-btn").getBoundingClientRect();
      check("the toast is up with Undo", n1 > n0 && undoBtn(), toastText());
      check(
        "it sits in the status dock's place: 8 px above the + button, clear of the tab bar",
        Math.abs(Math.min(bar.top, plus.top) - 8 - r.bottom) <= 1.5,
        `toast bottom ${r.bottom}, bar ${bar.top}, + ${plus.top}`,
      );
      // Every point of its box is the toast's: nothing under it can be hit.
      const pts = [
        [r.left + 6, r.top + 6],
        [r.left + 30, r.top + r.height / 2],
        [r.left + r.width * 0.4, r.bottom - 5],
        [r.left + r.width * 0.55, r.top + 5],
      ];
      check(
        "every point of its box hits the toast",
        pts.every(([x, y]) => root().elementFromPoint(x, y)?.closest?.("#toast")),
        pts.map(([x, y]) => root().elementFromPoint(x, y)?.className).join(","),
      );
      for (const [x, y] of pts) {
        await tapPt(x, y);
        await sleep(120);
      }
      await sleep(400);
      check(
        "taps on its text do nothing: no device call, no dialog, no sheet",
        sent() === n1 && !panel._sheet && undoBtn(),
        `${sent() - n1} sent, sheet ${panel._sheet?.kind || ""}`,
      );
      const [ux, uy] = h.at(undoBtn());
      await tapPt(ux, uy);
      await until(() => sent() > n1, 3000);
      const last = window.CALLS.filter((c) => c.service).pop();
      check(
        "Undo still works: the lights go back on",
        sent() === n1 + 1 && last?.service === "turn_on",
        last,
      );
      // The rest of a double tap, where the toast was: nothing under it is pressed.
      await sleep(150);
      const n2 = sent();
      await tapPt(ux, uy);
      await sleep(400);
      check(
        "a second tap where it was presses nothing",
        sent() === n2 && !panel._sheet,
        `${sent() - n2} sent`,
      );
      done();
    },
    "shell-pages": async () => {
      const { check, done } = shell();
      await until(() => sq('#content [data-act="attention"]'), 6000);
      await sleep(600);
      const page = () => ({
        kind: panel._sheet?.kind || "",
        page: panel._isPage(),
        titles: sqa("#sheet #sheet-title").length,
        title: sq("#sheet #sheet-title")?.textContent || "",
        back: sq("#sheet .pg-back")?.textContent.trim() || "",
        x: sq("#sheet .sheet-x") ? getComputedStyle(sq("#sheet .sheet-x")).display : "",
        closes: sqa('#sheet .sheet-body [data-act="close"]').length,
      });
      const boxes = (sel) =>
        sqa(sel)
          .map((e) => boxOf(e).join(","))
          .join("|");
      await tapPt(...h.at(sq('#content [data-act="attention"]')));
      await until(() => panel._sheet?.kind === "attention" && sq("#sheet .row"), 3000);
      await sleep(700);
      let p = page();
      check(
        "attention: a page with one title, Back to Home, no X and no Close",
        p.page &&
          p.titles === 1 &&
          p.title === "Needs attention" &&
          p.back === "Home" &&
          p.x === "none" &&
          p.closes === 0,
        p,
      );
      check(
        "attention: the count is the header's line",
        /^\d+ items?\. Tap one for its details\.$/.test(sq("#sheet .pg-sub")?.textContent || ""),
        sq("#sheet .pg-sub")?.textContent,
      );
      const sh = sq("#sheet .sheet");
      check(
        "attention: the long list scrolls inside the page",
        sh.scrollHeight > sh.clientHeight && sh.clientHeight <= innerHeight,
        `${sh.scrollHeight} in ${sh.clientHeight}`,
      );
      const rows0 = boxes("#sheet .row");
      const n0 = window.CALLS.length;
      const row = sq('#sheet .row[data-act="more"]');
      await tapPt(...h.at(row));
      await sleep(500);
      const info = window.CALLS.slice(n0).filter((c) => c.moreInfo);
      check(
        "attention: a row opens that device's details, as before",
        info.length === 1 && info[0].moreInfo === row.dataset.entity,
        info,
      );
      check(
        "attention: and the page is still there under it",
        panel._sheet?.kind === "attention" && boxes("#sheet .row") === rows0,
      );
      panel.hass = panel._hass;
      await sleep(400);
      check("attention: a refresh moves no row", boxes("#sheet .row") === rows0);
      await tapPt(...h.at(sq("#sheet .pg-back")));
      await sleep(700);
      check("attention: Back returns to Home", !panel._sheet && panel._tab === "home");
      // Nothing to show: the designed empty state.
      const real = panel._attention;
      const realItems = panel._attentionItems;
      panel._attention = () => ({ count: 0, critical: [], seen: 0 });
      panel._attentionItems = () => [];
      panel._openAttentionSheet();
      await until(() => sq("#sheet .pgstate"), 3000);
      await sleep(500);
      check(
        "attention, nothing: All clear, with Back as the way out",
        /All clear/.test(sq("#sheet .pgstate")?.textContent || "") &&
          sq("#sheet .pg-back") &&
          !sq("#sheet .row"),
        sq("#sheet .sheet-body")?.textContent,
      );
      panel._pageBack();
      panel._attention = real;
      panel._attentionItems = realItems;
      await sleep(700);
      // From another tab Back names that tab.
      panel._setTab("progress");
      await sleep(900);
      panel._openAttentionSheet();
      await until(() => panel._sheet?.kind === "attention", 3000);
      await sleep(600);
      check("attention from Progress: Back says Progress", page().back === "Progress", page());
      panel._pageBack();
      await sleep(600);
      check("attention from Progress: Back returns there", !panel._sheet && panel._tab === "progress");
      panel._setTab("home");
      await sleep(900);
      // Today's activity: loading has a way out; then the list.
      const api = panel._hass.callApi;
      let release;
      panel._hass.callApi = (...a) =>
        new Promise((res) => {
          release = () => res(api.apply(panel._hass, a));
        });
      await tapPt(...h.at(sq('#content [data-act="activity"]')));
      await until(() => panel._sheet?.kind === "activity" && sq("#sheet .skel"), 3000);
      await sleep(600);
      p = page();
      check(
        "activity: a page with one title, Back to Home, no X and no Close",
        p.page &&
          p.titles === 1 &&
          p.title === "Today's activity" &&
          p.back === "Home" &&
          p.x === "none" &&
          p.closes === 0,
        p,
      );
      check(
        "activity, loading: placeholder rows and Back as the way out",
        sqa("#sheet .skel-row").length >= 3 &&
          sq("#sheet .pg-back") &&
          /Loading/.test(sq("#sheet .pg-sub")?.textContent || ""),
      );
      const head0 = boxes("#sheet .pg-back, #sheet .pg-act");
      panel._hass.callApi = api;
      release();
      await until(() => !sq("#sheet .skel"), 4000);
      await sleep(400);
      check(
        "activity: the day's changes, newest first",
        sqa("#sheet .row").length >= 1 && /since 4 AM/.test(sq("#sheet .pg-sub")?.textContent || ""),
        sq("#sheet .pg-sub")?.textContent,
      );
      check(
        "activity: the header's controls kept their boxes when the list arrived",
        boxes("#sheet .pg-back, #sheet .pg-act") === head0,
        `${head0} -> ${boxes("#sheet .pg-back, #sheet .pg-act")}`,
      );
      // Failed: what went wrong and Try again; then nothing today.
      panel._hass.callApi = () => Promise.reject(new Error("The logbook is not there."));
      await tapPt(...h.at(sq("#sheet .pg-act")));
      await until(() => sq("#sheet .pgstate"), 3000);
      check(
        "activity, failed: says why, with Try again and Back",
        /Couldn't load/.test(sq("#sheet .pgstate")?.textContent || "") &&
          sq('#sheet .pgstate [data-act="activity"]') &&
          sq("#sheet .pg-back"),
      );
      panel._hass.callApi = () => Promise.resolve([]);
      await tapPt(...h.at(sq('#sheet .pgstate [data-act="activity"]')));
      await until(() => /quiet day/.test(sq("#sheet .pgstate")?.textContent || ""), 3000);
      check(
        "activity, nothing: says so",
        /Nothing has changed on your devices since 4 AM/.test(sq("#sheet .pgstate")?.textContent || ""),
      );
      panel._hass.callApi = api;
      await sleep(600);
      await tapPt(...h.at(sq("#sheet .pg-back")));
      await sleep(700);
      check("activity: Back returns to Home", !panel._sheet && panel._tab === "home");
      check(
        "nothing was sent by any of it",
        !window.CALLS.slice(n0).some((c) => c.service || (c.type && !onlyRead(c.type))),
        window.CALLS.slice(n0)
          .map((c) => c.type || c.service || "info")
          .join(","),
      );
      // The remote: Power away from the arrows, the X the one way to close.
      const tile = sq('#content [data-act="remote"]');
      if (tile) {
        tile.scrollIntoView({ block: "center" });
        await sleep(400);
        await tapPt(...h.at(tile));
        await until(() => panel._sheet?.kind === "remote" && sq("#sheet .remote button"), 3000);
        await sleep(700);
        const key = (l) => sq(`#sheet .remote [aria-label="${l}"]`)?.getBoundingClientRect();
        const pw = key("Power");
        const gaps = ["Up", "Left", "Right", "Down", "OK"].map((l) => {
          const k = key(l);
          return k
            ? Math.max(pw.left - k.right, k.left - pw.right, pw.top - k.bottom, k.top - pw.bottom)
            : 99;
        });
        check("remote: Power is 24 px or more from every other key", pw && Math.min(...gaps) >= 24, gaps);
        check(
          "remote: one close control, the X",
          sqa('#sheet .sheet-body [data-act="close"]').length === 0 &&
            getComputedStyle(sq("#sheet .sheet-x")).display !== "none",
        );
        await tapPt(...h.at(sq("#sheet .sheet-x")));
        await sleep(600);
      }
      done();
    },
    "tab-pages": async () => {
      const { check, done } = shell();
      await until(() => sq("#subbar .subtab"), 6000);
      await sleep(700);
      const back = () => sq("#content .tb-back");
      const at = {};
      const visit = async (name, go, want) => {
        await go();
        await sleep(900);
        const b = back();
        at[name] = b ? boxOf(b) : null;
        check(
          `${name}: Back says ${want}, 44 px tall, the only one in the page`,
          b &&
            b.textContent.trim() === want &&
            at[name][3] >= 44 &&
            sqa("#content .tb-back, #content .planback").length === 1,
          `${b?.textContent} ${at[name]} ${sqa("#content .tb-back, #content .planback").length}`,
        );
        check(
          `${name}: the page is a back page`,
          panel.hasAttribute("back-page") && sq("#navback").getAttribute("aria-label") === `Back to ${want}`,
          sq("#navback").getAttribute("aria-label"),
        );
      };
      check("a dashboard has no Back", !back() && !panel.hasAttribute("back-page"));
      for (const id of ["grades", "food", "gym"]) {
        await visit(`progress:${id}`, () => panel._progressGo(id), "Progress");
        await tapPt(...h.at(back()));
        await sleep(800);
        check(
          `progress:${id}: Back goes to Progress's dashboard`,
          panel._tab === "progress" && panel._progressView === "dash",
          panel._progressView,
        );
      }
      // A right swipe is Back too; a left swipe still goes to the next tab.
      panel._progressGo("gym");
      await sleep(900);
      await h.page(230, { hold: 2 });
      await sleep(900);
      check(
        "progress:gym: a right swipe goes back to the dashboard",
        panel._tab === "progress" && panel._progressView === "dash",
        `${panel._tab}:${panel._progressView}`,
      );
      await visit("plan:today", () => panel._setTab("plan", "today"), "Plan");
      await visit("plan:habits", () => panel._planGo("habits"), "Plan");
      await visit("plan:wake", () => panel._planGo("wake"), "Habits");
      await tapPt(...h.at(back()));
      await sleep(800);
      check("plan:wake: Back goes where it was opened from", panel._planView === "habits", panel._planView);
      // The compact bar's arrow does the same thing (a page long enough to scroll its title away).
      sq(".scroller").scrollTop = 500;
      await until(() => panel.hasAttribute("scrolled"), 2000);
      await sleep(400);
      const nb = sq("#navback");
      check(
        "scrolled: the compact bar carries the same Back",
        panel.hasAttribute("scrolled") &&
          getComputedStyle(nb).visibility === "visible" &&
          nb.dataset.act === "plan-back" &&
          nb.getAttribute("aria-label") === "Back to Plan",
        `${nb.dataset.act} ${getComputedStyle(nb).visibility} ${sq(".scroller").scrollTop}`,
      );
      await tapPt(...h.at(nb));
      await sleep(800);
      check("scrolled: it goes back to the dashboard", panel._planView === "dash", panel._planView);
      await visit("progress:grades again", () => panel._setTab("progress", "grades"), "Progress");
      const places = Object.values(at)
        .filter(Boolean)
        .map((b) => `${b[0]},${b[1]},${b[3]}`);
      check(
        "Back is in one place on every page (same left, top and height)",
        new Set(places).size === 1,
        JSON.stringify(at),
      );
      check(
        "Progress's Back is the shell's own act",
        back().dataset.act === "tab-back" && sq("#navback").dataset.act === "tab-back",
      );
      // A page declares its header's one action with a hook named after its tab.
      panel._progressPageHead = (view) =>
        view === "food" ? { action: { label: "Add", icon: "mdi:plus", act: "refresh" } } : null;
      panel._progressGo("food");
      await sleep(900);
      const act = sq("#content .tb-nav .tb-act");
      const a = act ? boxOf(act) : null;
      const b = boxOf(back());
      check(
        "a declared action: one button at the right of the Back row, 44 px, Back where it always is",
        act &&
          act.textContent.trim() === "Add" &&
          a[3] >= 44 &&
          a[0] + a[2] <= innerWidth - 8 &&
          a[0] > b[0] + b[2] + 8 &&
          `${b[0]},${b[1]},${b[3]}` === places[0],
        `${a} back ${b}`,
      );
      panel._progressGo("grades");
      await sleep(900);
      check("a page that declares none has none", !sq("#content .tb-nav .tb-act") && back());
      delete panel._progressPageHead;
      done();
    },
    "tab-memory": async () => {
      const { check, done } = shell();
      await until(() => sq("#subbar .subtab"), 6000);
      await sleep(900);
      const sel = () => sq("#subbar .subtab.sel")?.dataset.sub || "";
      const n0 = window.CALLS.length;
      check(
        "a sub-bar's tabs are 44 px tall",
        sqa("#subbar .subtab").every((b) => b.getBoundingClientRect().height >= 44),
      );
      const bar0 = sqa("#subbar .subtab")
        .map((b) => boxOf(b).join(","))
        .join("|");
      await h.subTap("habits");
      await sleep(900);
      check(
        "a sub-tab opens its section",
        panel._planView === "habits" && sel() === "habits",
        `${panel._planView} ${sel()}`,
      );
      check(
        "the sub-bar's tabs did not move",
        sqa("#subbar .subtab")
          .map((b) => boxOf(b).join(","))
          .join("|") === bar0,
      );
      await h.subTap("gym");
      await sleep(900);
      check("another opens that one", panel._planView === "gym" && sel() === "gym", panel._planView);
      await h.subTap("gym");
      await sleep(900);
      check(
        "the open one again goes back to the dashboard",
        panel._planView === "dash" && sel() === "",
        panel._planView,
      );
      // Each tab remembers its own.
      await h.tabTap("progress");
      await sleep(900);
      await h.subTap("gym");
      await sleep(900);
      await h.tabTap("plan");
      await sleep(900);
      await h.subTap("tasks");
      await sleep(900);
      await h.tabTap("progress");
      await sleep(900);
      check(
        "back on Progress: Gym",
        panel._progressView === "gym" && sel() === "gym",
        `${panel._progressView} ${sel()}`,
      );
      await h.tabTap("plan");
      await sleep(900);
      check(
        "back on Plan: Tasks",
        panel._planView === "tasks" && sel() === "tasks",
        `${panel._planView} ${sel()}`,
      );
      sq(".scroller").scrollTop = 300;
      await sleep(300);
      await h.tabTap("plan");
      await sleep(1100);
      check(
        "Plan's tab again: the dashboard, at the top",
        panel._planView === "dash" && sq(".scroller").scrollTop === 0,
        `${panel._planView} ${sq(".scroller").scrollTop}`,
      );
      // A link that names a page still lands on it.
      panel._setTab("plan", "gym");
      await sleep(900);
      await h.tabTap("manage");
      await sleep(900);
      check("Manage has one page, so no sub-bar", panel._tab === "manage" && !panel.hasAttribute("sub-bar"));
      panel._setTab("plan", "gym");
      await sleep(900);
      check(
        "a link to a page opens that page",
        panel._planView === "gym" && sel() === "gym",
        panel._planView,
      );
      check(
        "navigation sent no change",
        !window.CALLS.slice(n0).some((c) => c.service || (c.type && !onlyRead(c.type))),
        window.CALLS.slice(n0)
          .map((c) => c.type || c.service)
          .join(","),
      );
      done();
    },
  });
  // Every control of #content as "key -> [x, y, w, h]" (absolute screen points).
  const ctlBoxes = () => {
    const out = {};
    const seen = {};
    for (const e of root().querySelectorAll("#content [data-act], #content button, #content .tc-act")) {
      const d = e.dataset;
      const base = e.classList.contains("tc-act")
        ? "tc-act"
        : `${d.act || e.tagName}:${d.plan || d.manage || d.tab || d.entity || d.id || ""}`;
      const n = (seen[base] = (seen[base] || 0) + 1);
      const r = e.getBoundingClientRect();
      out[`${base}#${n}`] = [r.x, r.y, r.width, r.height];
    }
    return out;
  };
  const moves = (a, b) =>
    Object.keys(a)
      .filter((k) => !b[k] || a[k].some((v, i) => Math.abs(v - b[k][i]) >= 0.5))
      .map((k) => `${k} ${a[k].map(Math.round)} -> ${b[k] ? b[k].map(Math.round) : "gone"}`);
  const sansKey = (c) => {
    const { idempotency_key, ...rest } = c || {};
    return JSON.stringify(rest);
  };
  Object.assign(DEMOS, {
    "today-card": async () => {
      const results = (window.__cardChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const q = (sel) => root().querySelector(sel);
      await goTab("plan");
      await until(() => q("#content .todaycard .tc-done"), 4000);
      await sleep(900);
      root().querySelector(".scroller").scrollTop = 0;
      await sleep(300);
      const btn = q("#content .todaycard .tc-done");
      check("the card has a Done", btn && /^(habit|task)-done$/.test(btn.dataset.act), btn?.dataset.act);
      if (!btn) throw new Error("1 failed");
      const key = panel._cardVisit?.entry?.key;
      const sent = window.CALLS.length;
      const base = ctlBoxes();
      const moved = [];
      let sampling = true;
      const sample = () => {
        const m = moves(base, ctlBoxes());
        if (m.length && moved.length < 10) moved.push(...m.slice(0, 2));
        if (sampling) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      const [x, y] = h.at(btn);
      const hit = await tapPt(x, y);
      check("the tap lands on Done", hit?.closest?.(".tc-done") === btn);
      await sleep(300);
      await tapPt(x, y); // a second tap at the same spot while the first is on its way
      await sleep(1500 + (window.previewNet?.lag || 0) * 2);
      const writes = window.CALLS.slice(sent).filter((c) =>
        /sol_habits\/(action|task_action)$/.test(c.type || ""),
      );
      check(
        "one command for one item",
        writes.length === 1 && writes[0].action === "complete",
        JSON.stringify(writes),
      );
      check(
        "the tick shows in the same box",
        !q("#content .todaycard .tc-done") &&
          /Done|Skipped/.test(q("#content .todaycard .tc-ticked")?.textContent || ""),
        q("#content .todaycard .tc-next")?.textContent,
      );
      check(
        "Do next is still the same item",
        panel._cardVisit?.entry?.key === key,
        `${key} -> ${panel._cardVisit?.entry?.key}`,
      );
      panel._load();
      await sleep(1500 + (window.previewNet?.lag || 0) * 2);
      panel._queueRender(true);
      await sleep(400);
      sampling = false;
      check("nothing moved (tap, write, second tap, refresh)", !moved.length, moved.slice(0, 4).join(" | "));
      check(
        "still the same item after the refresh",
        panel._cardVisit?.entry?.key === key && Boolean(q("#content .todaycard .tc-ticked")),
      );
      // Undo (the toast's), then the same item's hero on the Today page sends the same command.
      const undo = [...root().querySelectorAll("#toast button")].find((b) => /Undo/.test(b.textContent));
      check("an Undo is offered", undo);
      undo?.click();
      await sleep(1500 + (window.previewNet?.lag || 0) * 2);
      check(
        "after Undo the card offers Done again",
        q("#content .todaycard .tc-done")?.dataset.act === btn.dataset.act,
      );
      panel._planGo("today");
      await until(() => q('#content [data-sec="hero"] .hero-check'), 3000);
      await sleep(700);
      const hero = q('#content [data-sec="hero"] .hero-check');
      const same =
        hero && ["act", "habit", "occ", "task", "done"].every((k) => hero.dataset[k] === btn.dataset[k]);
      check("the hero shows the same item", same, JSON.stringify({ ...hero?.dataset }));
      if (same) {
        const k = window.CALLS.length;
        hero.click();
        await until(
          () => window.CALLS.slice(k).some((c) => /sol_habits\/(action|task_action)$/.test(c.type || "")),
          3000,
        );
        const hw = window.CALLS.slice(k).filter((c) =>
          /sol_habits\/(action|task_action)$/.test(c.type || ""),
        );
        check(
          "the hero's command is the card's",
          hw.length === 1 && sansKey(hw[0]) === sansKey(writes[0]),
          `${sansKey(hw[0])} vs ${sansKey(writes[0])}`,
        );
        await sleep(1500 + (window.previewNet?.lag || 0) * 2);
      }
      // A new visit picks again: the item done is no longer Do next.
      panel._planGo("dash");
      await until(() => q("#content .todaycard"), 3000);
      await sleep(900);
      check(
        "a new visit picks the next item",
        panel._cardVisit?.entry?.key !== key,
        panel._cardVisit?.entry?.key,
      );
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // Today's card and its links. Use ?light&tab=plan&lag=300. Results in window.__reviewChecks.
  // 1. The day's last item finished with the Today card's Done celebrates there, at once (toast,
  //    success haptic, sticker burst) and once: not again when the Today page opens. Nothing on
  //    the dashboard moves.
  // 2. The card never shows a Done tick for a task that is not done: moved to tomorrow, or every
  //    task during a task-list outage, shows the slot's icon in the same box.
  // 3. Scrolled down the Today page, the compact bar's back button shows at its left without
  //    moving its title or the page, takes a real tap and does what "‹ Plan" does; a second tap
  //    at the spot lands on nothing (the tap guard). The wake page and a Manage section carry
  //    their own back targets.
  // 4. The Today page has no Plan sub-bar (and the page's end clears the tab bar); the dashboard,
  //    the wake page and the sub-pages have it, with its pill on the right tab after leaving.
  Object.assign(DEMOS, {
    "today-review": async () => {
      const results = (window.__reviewChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const q = (sel) => root().querySelector(sel);
      const lag = () => 1200 + (window.previewNet?.lag || 0) * 2;
      const onDash = () => panel._tab === "plan" && (panel._planView || "dash") === "dash";
      const newVisit = async () => {
        await goTab("manage");
        await sleep(500);
        await goTab("plan");
        await until(() => onDash() && q("#content .todaycard"), 3000);
        await sleep(700);
        root().querySelector(".scroller").scrollTop = 0;
        await sleep(300);
      };
      const toasts = [];
      const showToast = panel._showToast;
      panel._showToast = function (msg, ...rest) {
        toasts.push(String(msg));
        return showToast.call(this, msg, ...rest);
      };
      const snap = {
        today: structuredClone(dashboard.today),
        routines: structuredClone(dashboard.routines),
        tasks: structuredClone(dashboard.tasks),
      };
      const restore = async () => {
        dashboard.today = structuredClone(snap.today);
        dashboard.routines = structuredClone(snap.routines);
        dashboard.tasks = structuredClone(snap.tasks);
        panel._load();
        await sleep(lag());
      };
      await until(() => panel._data, 4000);

      // ---- 1. The celebration from the card.
      const last = dashboard.today.find(
        (x) => x.occurrence && ["pending", "missed"].includes(x.occurrence.status),
      );
      for (const x of dashboard.today)
        if (x !== last && x.occurrence && x.occurrence.status !== "canceled")
          x.occurrence = { ...x.occurrence, status: "completed" };
      for (const r of dashboard.routines || []) {
        for (const st of r.steps || []) Object.assign(st, { done: true, completion: "full" });
        r.completed_steps = r.total_steps;
        r.status = "completed";
      }
      panel._writePref("celebrated", "");
      panel._heroKey = `habit:${last.occurrence.id}`;
      panel._load();
      await sleep(lag());
      await newVisit();
      const done1 = q("#content .todaycard .tc-done");
      check(
        "1: the card's Do next is the day's last habit",
        done1?.dataset.act === "habit-done" && done1.dataset.occ === last.occurrence.id,
        JSON.stringify({ ...done1?.dataset }),
      );
      if (done1?.dataset.occ === last.occurrence.id) {
        window.__haptics = [];
        toasts.length = 0;
        const base = ctlBoxes();
        const moved = [];
        let sampling = true;
        const sample = () => {
          const m = moves(base, ctlBoxes()).filter((k) => !k.startsWith("tc-act"));
          if (m.length && moved.length < 10) moved.push(...m.slice(0, 2));
          if (sampling) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
        let burst = false;
        const watch = new MutationObserver(() => {
          if ([...root().children].some((e) => e.classList?.contains("fx"))) burst = true;
        });
        watch.observe(root(), { childList: true });
        await tapPt(...h.at(done1));
        await until(() => toasts.some((t) => /Everything done today/.test(t)), 3000);
        await sleep(400);
        check(
          "1: the toast plays on the dashboard, right after the tap",
          onDash() && toasts.filter((t) => /Everything done today/.test(t)).length === 1,
          toasts.join(" | "),
        );
        check(
          "1: the success haptic plays",
          (window.__haptics || []).includes("success"),
          JSON.stringify(window.__haptics),
        );
        check(
          "1: a sticker burst over the card",
          burst || matchMedia("(prefers-reduced-motion: reduce)").matches,
        );
        check(
          "1: the day is marked celebrated",
          panel._readPref("celebrated", "") === panel._data.habit_day.current_day,
          panel._readPref("celebrated", ""),
        );
        await sleep(lag());
        sampling = false;
        watch.disconnect();
        check(
          "1: nothing on the dashboard moved (only the Do next box changed)",
          !moved.length,
          moved.slice(0, 4).join(" | "),
        );
        check(
          "1: the card shows Done in the same box",
          /Done/.test(q("#content .todaycard .tc-ticked")?.textContent || ""),
        );
        // The Today page then: no second celebration.
        window.__haptics = [];
        toasts.length = 0;
        let burst2 = false;
        const watch2 = new MutationObserver(() => {
          if ([...root().children].some((e) => e.classList?.contains("fx"))) burst2 = true;
        });
        watch2.observe(root(), { childList: true });
        panel._planGo("today");
        await until(() => q('#content [data-sec="hero"] .hero'), 3000);
        await sleep(1500);
        panel._load();
        await sleep(lag());
        panel._queueRender(true);
        await sleep(500);
        watch2.disconnect();
        check(
          "1: the Today page does not celebrate again",
          !toasts.some((t) => /Everything done today/.test(t)) &&
            !(window.__haptics || []).includes("success") &&
            !burst2 &&
            !q("#content .hero.celebrate"),
          `${toasts.join(" | ")} ${JSON.stringify(window.__haptics)} burst ${burst2}`,
        );
        panel._planGo("dash");
        await sleep(700);
      }
      await restore();
      panel._writePref("celebrated", "");

      // ---- 2. No false tick. Every habit and routine done (the day already celebrated), so a task
      // leads Up next and is the card's Do next.
      const allDone = () => {
        for (const x of dashboard.today)
          if (x.occurrence && x.occurrence.status !== "canceled")
            x.occurrence = { ...x.occurrence, status: "completed" };
        for (const r of dashboard.routines || []) {
          for (const st of r.steps || []) Object.assign(st, { done: true, completion: "full" });
          r.completed_steps = r.total_steps;
          r.status = "completed";
        }
      };
      allDone();
      panel._load();
      await sleep(lag());
      await newVisit();
      const btn = q("#content .todaycard .tc-done");
      const g = dashboard.tasks.groups;
      const key =
        btn?.dataset.act === "task-done"
          ? Object.keys(g).find((k) => (g[k] || []).some((t) => t.id === Number(btn.dataset.task)))
          : null;
      const task = key && g[key].find((t) => t.id === Number(btn.dataset.task));
      check(
        "2: the card's Do next is a listed task",
        task && !(dashboard.tasks.focus || []).some((f) => f.task_id === task.id),
        JSON.stringify({ ...btn?.dataset, key }),
      );
      if (task) {
        const box = btn?.getBoundingClientRect();
        const sameBox = () => {
          const r = q("#content .todaycard .tc-act")?.getBoundingClientRect();
          return (
            r &&
            box &&
            Math.abs(r.x - box.x) < 0.5 &&
            Math.abs(r.y - box.y) < 0.5 &&
            Math.abs(r.width - box.width) < 0.5 &&
            Math.abs(r.height - box.height) < 0.5
          );
        };
        // Moved to tomorrow (as the task sheet's due chips do).
        const tomorrow = (() => {
          const d = new Date(`${dashboard.tasks.today}T12:00:00`);
          d.setDate(d.getDate() + 1);
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        })();
        g[key] = g[key].filter((t) => t.id !== task.id);
        (g.upcoming ||= []).push({ ...task, due_date: tomorrow });
        panel._load();
        await sleep(lag());
        panel._queueRender(true);
        await sleep(500);
        check(
          "2: moved to tomorrow: no Done tick",
          !q("#content .todaycard .tc-ticked") && q("#content .todaycard .tc-icon"),
          q("#content .todaycard .tc-next")?.textContent,
        );
        check("2: moved to tomorrow: the same box", sameBox());
        // Every task during an outage.
        const keep = dashboard.tasks;
        dashboard.tasks = { ...keep, error: "Vikunja timed out", groups: undefined };
        panel._load();
        await sleep(lag());
        panel._queueRender(true);
        await sleep(500);
        check(
          "2: task list down: no Done tick",
          !q("#content .todaycard .tc-ticked") &&
            q('#content .todaycard .tc-icon ha-icon[icon="mdi:cloud-off-outline"]'),
          q("#content .todaycard .tc-next")?.innerHTML.slice(0, 200),
        );
        check("2: task list down: the same box", sameBox());
        dashboard.tasks = keep;
        await restore();
        // Really done still ticks.
        allDone();
        panel._load();
        await sleep(lag());
        await newVisit();
        const b2 = q("#content .todaycard .tc-done");
        if (b2?.dataset.act === "task-done") {
          await tapPt(...h.at(b2));
          await sleep(lag());
          panel._load();
          await sleep(lag());
          panel._queueRender(true);
          await sleep(500);
          check(
            "2: a task really done ticks",
            /Done/.test(q("#content .todaycard .tc-ticked")?.textContent || ""),
            q("#content .todaycard .tc-next")?.textContent,
          );
          await restore();
        }
      }
      await newVisit();

      // ---- 4 (first part). The sub-bar on the dashboard, gone on the Today page.
      check("4: the dashboard has the sub-bar", panel.hasAttribute("sub-bar") && !q("#subbar").inert);
      // The scroller's bottom padding without the toast's and the dock's shares (they come and go).
      const padOf = () =>
        parseFloat(getComputedStyle(q(".scroller")).paddingBottom) -
        (parseFloat(panel.style.getPropertyValue("--toast-pad")) || 0) -
        (parseFloat(panel.style.getPropertyValue("--dock-pad")) || 0);
      const padDash = padOf();
      await tapPt(...h.at(q("#content .todaycard .tc-head")));
      await until(() => panel._onTodayPage(), 3000);
      await sleep(900);
      check(
        "4: the Today page has no sub-bar",
        !panel.hasAttribute("sub-bar") && q("#subbar").inert,
        panel.hasAttribute("sub-bar"),
      );
      const padToday = padOf();
      check(
        "4: the Today page's bottom padding is the tab bar's only",
        padToday < padDash,
        `${padToday} vs ${padDash}`,
      );
      const sc = q(".scroller");
      sc.scrollTop = sc.scrollHeight;
      await sleep(500);
      const lastEl = [...root().querySelectorAll("#content > [data-sec] > *")]
        .filter((e) => e.getBoundingClientRect().height > 0)
        .pop();
      check(
        "4: the Today page's end clears the tab bar",
        lastEl && lastEl.getBoundingClientRect().bottom <= q(".tabbar").getBoundingClientRect().top + 0.5,
        `${lastEl?.getBoundingClientRect().bottom} vs ${q(".tabbar").getBoundingClientRect().top}`,
      );

      // ---- 3. The compact bar's back button.
      sc.scrollTop = Math.min(600, sc.scrollHeight - sc.clientHeight);
      await sleep(700);
      const nb = q("#navback");
      const inPage = q('#content [data-act="plan-back"]');
      check("3: the compact bar is shown", panel.hasAttribute("scrolled"));
      check(
        "3: its back button shows",
        getComputedStyle(nb).visibility === "visible" && getComputedStyle(nb).pointerEvents !== "none",
      );
      const r = nb.getBoundingClientRect();
      check(
        "3: a 44 pt tap target at the bar's left",
        r.width >= 44 && r.height >= 44 && r.left >= 0 && r.left < 12,
        [r.x, r.y, r.width, r.height].map(Math.round).join(","),
      );
      check(
        "3: the same action as the in-page button",
        nb.dataset.act === inPage?.dataset.act && nb.getAttribute("aria-label") === "Back to Plan",
        `${nb.dataset.act} / ${inPage?.dataset.act}`,
      );
      // It appears without moving the title or the page: measured with and without it.
      const title1 = q("#navbar .nb-t").getBoundingClientRect();
      const page1 = ctlBoxes();
      panel.removeAttribute("back-page");
      await frames();
      const title0 = q("#navbar .nb-t").getBoundingClientRect();
      const page0 = ctlBoxes();
      panel._syncNavBack();
      await frames();
      check(
        "3: the title does not move when it appears",
        Math.abs(title1.x - title0.x) < 0.5 &&
          Math.abs(title1.width - title0.width) < 0.5 &&
          Math.abs(title1.y - title0.y) < 0.5,
        `${title0.x},${title0.width} -> ${title1.x},${title1.width}`,
      );
      const pm = moves(page0, page1);
      check("3: nothing on the page moves when it appears", !pm.length, pm.slice(0, 3).join(" | "));
      // A real tap, then a second at the same spot as the page changes under it.
      let menu = 0;
      const onMenu = () => (menu += 1);
      panel.addEventListener("hass-toggle-menu", onMenu);
      const sent0 = window.CALLS.length;
      const [bx, by] = h.at(nb);
      const hit = await tapPt(bx, by);
      check("3: the tap lands on it", hit?.closest?.("#navback") === nb, hit?.outerHTML?.slice(0, 80));
      await sleep(250);
      await tapPt(bx, by);
      await sleep(900);
      panel.removeEventListener("hass-toggle-menu", onMenu);
      check("3: it goes back to the dashboard", onDash(), `${panel._tab}:${panel._planView}`);
      check(
        "3: the second tap acts on nothing under it",
        !menu && !panel._sheet && !window.CALLS.slice(sent0).some((c) => !onlyRead(c.type || "")),
        `menu ${menu}, sheet ${panel._sheet?.kind || ""}`,
      );
      check(
        "3: the compact back is hidden on the dashboard",
        !panel.hasAttribute("back-page") && getComputedStyle(nb).visibility === "hidden",
      );

      // ---- 4 (second part). The sub-bar back, its pill right, then a sub-page and the wake page.
      check(
        "4: back on the dashboard the sub-bar returns",
        panel.hasAttribute("sub-bar") && !q("#subbar").inert,
      );
      check("4: no sub-tab selected on the dashboard", !q("#subbar .subtab.sel"));
      await tapPt(...h.at(q('#subbar .subtab[data-sub="routines"]')));
      await until(() => panel._planView === "routines", 2000);
      await sleep(900);
      const pill = q("#subbar .subpill")?.getBoundingClientRect();
      const tab = q('#subbar .subtab[data-sub="routines"]')?.getBoundingClientRect();
      check(
        "4: the sub-bar's pill sits on Routines",
        pill && tab && Math.abs(pill.x + pill.width / 2 - (tab.x + tab.width / 2)) < 2 && pill.width > 0,
        `${pill?.x},${pill?.width} vs ${tab?.x},${tab?.width}`,
      );
      // Today again, then back by a right swipe.
      panel._planGo("dash");
      await sleep(800);
      panel._planGo("today");
      await sleep(900);
      check("4: Today again: no sub-bar", !panel.hasAttribute("sub-bar"));
      await h.page(230, { hold: 2 });
      await until(onDash, 2000);
      await sleep(700);
      check(
        "4: after a swipe back the sub-bar returns",
        onDash() && panel.hasAttribute("sub-bar") && !q("#subbar").inert,
      );
      check(
        "4: the dashboard's bottom padding is back",
        Math.abs(padOf() - padDash) < 0.5 && padDash - padToday > 40,
        `${padOf()} vs ${padDash}, Today ${padToday}`,
      );
      panel._planGo("wake");
      await sleep(900);
      check("4: the wake page keeps the sub-bar", panel.hasAttribute("sub-bar"));
      check(
        "3: the wake page's compact back names its page",
        panel.hasAttribute("back-page") &&
          nb.dataset.act === "plan-back" &&
          nb.getAttribute("aria-label") === "Back to Plan",
        nb.getAttribute("aria-label"),
      );
      panel._planGo("dash");
      await sleep(700);
      panel._syncScrolled?.();
      panel._showToast = showToast;
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // The links into Today land on Plan's Today page. Use ?light&dw=running. The reminder's
  // /sol?reflect=deep-work from Home, Manage and Plan → Routines (the deep work card in view, or
  // the owed reflection's sheet over the Today page), the header's deep work chip from Home,
  // Manage and Progress, and the Back Tap link /sol?capture=voice from every tab (the chat
  // records over that tab, which stays). Results in window.__linkChecks.
  Object.assign(DEMOS, {
    "deep-links": async () => {
      const results = (window.__linkChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const q = (sel) => root().querySelector(sel);
      const onToday = () => panel._tab === "plan" && panel._planView === "today";
      const cardInView = () => {
        const c = q('#content > [data-sec="dw"] .dwc');
        if (!c) return false;
        const r = c.getBoundingClientRect();
        const bars = Math.min(
          ...[q(".tabbar"), panel.hasAttribute("sub-bar") ? q("#subbar") : null]
            .filter(Boolean)
            .map((b) => b.getBoundingClientRect().top),
        );
        return r.top >= 0 && r.top < bars - 40;
      };
      await until(() => panel._dwS?.data, 4000);
      for (const from of ["home", "manage", "plan:routines"]) {
        if (panel._sheet) {
          panel._closeSheet();
          await sleep(500);
        }
        await goTab(from);
        await sleep(700);
        root().querySelector(".scroller").scrollTop = 0;
        const before = location.search;
        history.replaceState(history.state, "", `${location.pathname}${before}&reflect=deep-work`);
        window.dispatchEvent(new Event("location-changed"));
        await until(() => onToday() && (panel._sheet?.kind === "dw-reflect" || cardInView()), 4000);
        await sleep(900);
        check(
          `reflect link from ${from}: on Plan's Today page`,
          onToday(),
          `${panel._tab}:${panel._planView}`,
        );
        check(
          `reflect link from ${from}: at the deep work card or its reflection`,
          panel._sheet?.kind === "dw-reflect" || cardInView(),
          panel._sheet?.kind || q('#content > [data-sec="dw"] .dwc')?.getBoundingClientRect().top,
        );
        check(`reflect link from ${from}: leaves the address`, location.search === before, location.search);
      }
      if (panel._sheet) {
        panel._closeSheet();
        await sleep(500);
      }
      for (const from of ["home", "manage", "progress"]) {
        await goTab(from);
        await sleep(700);
        const chip = q("#content .dwchip");
        check(
          `deep work chip on ${from}`,
          chip && chip.dataset.tab === "plan" && chip.dataset.view === "dw",
          chip ? JSON.stringify({ ...chip.dataset }) : "none",
        );
        if (!chip) continue;
        chip.click();
        await until(() => onToday() && cardInView(), 3000);
        await sleep(600);
        check(
          `deep work chip from ${from}: Plan's Today page at the card`,
          onToday() && cardInView(),
          `${panel._tab}:${panel._planView}`,
        );
        check(`deep work chip from ${from}: no chip on the Today page`, !q("#content .dwchip"));
      }
      for (const from of ["plan", "plan:today", "manage", "progress", "home"]) {
        await goTab(from);
        await sleep(600);
        const at = `${panel._tab}:${panel._subView() || ""}`;
        const mic = window.__fakeMic(false);
        history.replaceState(history.state, "", `${location.pathname}${location.search}&capture=voice`);
        window.dispatchEvent(new Event("location-changed"));
        await until(() => panel._rec, 3000);
        check(
          `capture link on ${from}: the chat records`,
          panel._sheet?.kind === "capture" && panel._rec?.recorder?.state === "recording",
          panel._sheet?.kind,
        );
        check(
          `capture link on ${from}: the tab stays`,
          `${panel._tab}:${panel._subView() || ""}` === at,
          `${at} -> ${panel._tab}:${panel._subView() || ""}`,
        );
        panel._closeSheet();
        await until(() => !panel._rec, 2000);
        await sleep(400);
        check(`capture link on ${from}: one microphone request`, mic.calls === 1, mic.calls);
      }
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // Find and every page's address. Results in window.__linkChecks.
  // "find" (?light&busy&tab=plan&lag=300): the header's magnifier opens Find with the field
  // focused; the default shows the thirteen Jump to tiles and the verbs; groups come in the fixed
  // order; a lazy list (the lifts, held back 1.5 s) fills its reserved line without moving any
  // control above it; a task (a sheet over Find), a lift (a page) opens as
  // its section opens it, and Back (the X, the header, Escape) returns to Find with the
  // query and the scroll kept; Enter opens the first result; no result shows one line and the
  // verbs; a no_undo device is never listed; a routine opens Plan → Routines, never the player;
  // Find itself sends no write.
  // "page-links" (?light&busy&tab=home): every /sol?go= address lands where find-links.js
  // says, the parameter is taken off the address, an unknown one opens Plan, and none writes.
  const findReads = { test: onlyRead };
  const findWrites = (from) =>
    window.CALLS.slice(from).filter(
      (c) =>
        (c.domain && c.service) || (c.type && !findReads.test(c.type)) || (c.api && !/^GET /.test(c.api)),
    );
  Object.assign(DEMOS, {
    find: async () => {
      const results = (window.__linkChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const tapEl = async (el) => {
        el.scrollIntoView({ block: "center" });
        await sleep(300);
        return tapPt(...h.at(el));
      };
      const field = () => q('#sheet input[name="find-q"]');
      const type = async (text) => {
        const f = field();
        f.value = text;
        f.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        await frames();
        await sleep(150);
      };
      const heads = () => qa("#sheet .fd-gh .eyebrow").map((e) => e.textContent.trim());
      const order = ["Tasks", "Habits", "Routines", "Home", "Pages", "Actions", "Gym"];
      const inOrder = (list) =>
        list.every((x, i) => i === 0 || order.indexOf(list[i - 1]) < order.indexOf(x));
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return `${Math.round(r.left * 4) / 4},${Math.round(r.top * 4) / 4},${Math.round(r.width * 4) / 4},${Math.round(r.height * 4) / 4}`;
      };
      await until(() => panel._data, 6000);
      await sleep(600);
      // The lifts arrive late, so their group's arrival can be watched.
      window.previewNet.slow.gym_exercises = 1500;
      const sent0 = window.CALLS.length;
      const btn = q('#content .topbar [data-act="find"]');
      check(
        "header: a Find button labelled Find",
        btn && btn.getAttribute("aria-label") === "Find",
        btn?.outerHTML.slice(0, 120),
      );
      check(
        "header: Find sits before Refresh",
        btn && btn.nextElementSibling?.dataset.act === "refresh",
        btn?.nextElementSibling?.dataset.act,
      );
      await tapEl(btn);
      await until(() => panel._sheet?.kind === "find" && field(), 2000);
      await sleep(400);
      check("opens Find", panel._sheet?.kind === "find", panel._sheet?.kind);
      check("the field has focus", root().activeElement === field(), root().activeElement?.tagName);
      check(
        "default: thirteen Jump to tiles",
        qa("#sheet .fd-tile").length === 13,
        qa("#sheet .fd-tile").length,
      );
      check(
        "default: the verbs",
        qa('#sheet .fd-row[data-k^="v:"]').length === 7,
        qa('#sheet .fd-row[data-k^="v:"]').length,
      );
      check("default: never empty", heads().join() === "Jump to,Do", heads().join());
      // A lazy group: reserved, then filled below, nothing above it moves.
      await type("e");
      const gymHead = () => qa("#sheet .fd-gh").find((g) => g.textContent.includes("Gym"));
      check(
        "lifts loading: one reserved line",
        /Looking in your lifts/.test(q("#sheet .fd-quiet")?.textContent || ""),
        q("#sheet .fd-quiet")?.textContent,
      );
      const top = gymHead()?.getBoundingClientRect().top ?? 1e9;
      const above = qa("#sheet button, #sheet input").filter((el) => el.getBoundingClientRect().top < top);
      const before = above.map(box);
      check("groups in the fixed order", inOrder(heads()), heads().join());
      await until(() => !q("#sheet .fd-quiet"), 4000);
      await sleep(300);
      check(
        "lifts arrive",
        qa('#sheet .fd-row[data-k^="l:"]').length > 0,
        qa('#sheet .fd-row[data-k^="l:"]').length,
      );
      // The same control by what it is (a row's key, an act, a field's name): a group whose
      // markup changed is drawn again, so its elements may be new ones.
      const key = (el) =>
        el.dataset.k
          ? `[data-k="${CSS.escape(el.dataset.k)}"]`
          : el.name
            ? `[name="${el.name}"]`
            : el.dataset.do
              ? `[data-act="${el.dataset.act}"][data-do="${el.dataset.do}"]`
              : el.dataset.act
                ? `[data-act="${el.dataset.act}"]`
                : null;
      const again = (el) => (el.isConnected ? el : key(el) ? q(`#sheet ${key(el)}`) : null);
      const after = above.map((el) => (again(el) ? box(again(el)) : "gone"));
      const keptEls = above.filter((el) => el.isConnected && el.closest(".fd-res")).length;
      check(
        "rows above the lifts are the same elements",
        keptEls === above.filter((el) => el.closest?.(".fd-res") || !el.isConnected).length,
        `${keptEls} kept`,
      );
      const moved = before
        .map((b, i) =>
          b === after[i]
            ? null
            : `${above[i].dataset.k || above[i].dataset.act || above[i].name}: ${b} -> ${after[i]}`,
        )
        .filter(Boolean);
      check(
        "controls above the lifts keep their boxes",
        above.length > 3 && !moved.length,
        `${above.length} controls; ${moved.slice(0, 3).join(" | ")}`,
      );
      check("groups still in the fixed order", inOrder(heads()), heads().join());
      // A task: its sheet over Find; the X comes back to Find with the query.
      await type("return");
      await tapEl(q('#sheet .fd-row[data-k^="t:"]'));
      await until(() => panel._sheet?.kind === "task", 2000);
      check("task: its sheet opens", panel._sheet?.kind === "task", panel._sheet?.kind);
      // Past the tap guard that follows a sheet swap (the rest of a double tap presses nothing).
      await sleep(1100);
      await tapEl(q("#sheet .sheet-x"));
      await until(() => panel._sheet?.kind === "find", 2000);
      await sleep(400);
      check(
        "task: X returns to Find with the query",
        panel._sheet?.kind === "find" && field()?.value === "return",
        `${panel._sheet?.kind} ${field()?.value}`,
      );
      // Pages: Back says Find and returns to it, query and scroll kept.
      for (const [word, prefix, kind, how] of [
        ["bench", "l:", "gym-x-lift", "back"],
        ["squat", "l:", "gym-x-lift", "escape"],
      ]) {
        await type(word);
        await tapEl(q(`#sheet .fd-row[data-k^="${prefix}"]`));
        await until(() => panel._sheet?.kind === kind, 3000);
        await sleep(400);
        check(`${word}: opens ${kind}`, panel._sheet?.kind === kind, panel._sheet?.kind);
        await sleep(800);
        check(
          `${word}: Back says Find`,
          /Find/.test(q('#sheet [data-act="page-back"]')?.textContent || ""),
          q('#sheet [data-act="page-back"]')?.textContent,
        );
        if (how === "escape")
          root().dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
          );
        else await tapEl(q('#sheet [data-act="page-back"]'));
        await until(() => panel._sheet?.kind === "find", 2000);
        await sleep(400);
        check(
          `${word}: back in Find with the query`,
          panel._sheet?.kind === "find" && field()?.value === word,
          `${panel._sheet?.kind} ${field()?.value}`,
        );
      }
      await type("e");
      const sc = q("#sheet .sheet");
      sc.scrollTop = sc.scrollHeight - sc.clientHeight - 120;
      await sleep(300);
      const kept = sc.scrollTop;
      const pageRow = qa("#sheet .fd-row").find(
        (r) =>
          /^l:/.test(r.dataset.k) &&
          r.getBoundingClientRect().top > 200 &&
          r.getBoundingClientRect().bottom < innerHeight - 40,
      );
      if (pageRow) {
        await tapPt(...h.at(pageRow));
        await until(() => panel._sheet?.kind !== "find", 2000);
        await sleep(1200);
        await tapPt(...h.at(q('#sheet [data-act="page-back"]')));
        await until(() => panel._sheet?.kind === "find", 2000);
        await sleep(500);
        check(
          "Back keeps Find's scroll",
          Math.abs(q("#sheet .sheet").scrollTop - kept) < 3,
          `${kept} -> ${q("#sheet .sheet").scrollTop}`,
        );
      } else check("Back keeps Find's scroll: a page row in view", false, "none");
      // No result: one line and the verbs.
      await type("zzzq");
      check(
        "nothing: one line",
        /Nothing called/.test(q("#sheet .fd-none")?.textContent || ""),
        q("#sheet .fd-none")?.textContent,
      );
      check(
        "nothing: the verbs",
        qa('#sheet .fd-row[data-k^="v:"]').length >= 7,
        qa('#sheet .fd-row[data-k^="v:"]').length,
      );
      // A device marked no_undo is never listed.
      await type("pump");
      check(
        "a no_undo device: not listed",
        !qa("#sheet .fd-row").some((r) => /humidifier pump/i.test(r.textContent)),
        qa("#sheet .fd-row")
          .map((r) => r.textContent)
          .join("|")
          .slice(0, 200),
      );
      // A routine: Plan → Routines, never the player.
      await type("wake up");
      const r = q('#sheet .fd-row[data-k^="r:"]');
      if (r) {
        await tapEl(r);
        await sleep(900);
        check(
          "routine: Plan → Routines, no player",
          !panel._sheet && panel._tab === "plan" && panel._planView === "routines",
          `${panel._sheet?.kind} ${panel._tab}:${panel._planView}`,
        );
      } else check("routine: listed", false, heads().join());
      // Enter opens the first result.
      await tapEl(q('#content .topbar [data-act="find"]'));
      await until(() => field(), 2000);
      await type("money");
      field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }));
      await sleep(900);
      check(
        "Enter: the first result (Manage: Money)",
        !panel._sheet && panel._tab === "manage",
        `${panel._sheet?.kind} ${panel._tab}`,
      );
      const writes = findWrites(sent0);
      check("Find sent no write", !writes.length, JSON.stringify(writes).slice(0, 300));
      window.previewNet.slow = {};
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
    "page-links": async () => {
      const results = (window.__linkChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      await until(() => panel._data, 6000);
      await sleep(600);
      const sent0 = window.CALLS.length;
      const where = () =>
        `${panel._tab}:${panel._subView?.() || "dash"}${panel._sheet ? `+${panel._sheet.kind}` : ""}`;
      const exp = {
        plan: "plan:dash",
        "plan:today": "plan:today",
        "plan:routines": "plan:routines",
        "plan:habits": "plan:habits",
        "plan:tasks": "plan:tasks",
        "plan:gym": "plan:gym",
        "plan:wake": "plan:wake",
        "plan:deep-work": /\+dw-day$/,
        "plan:calendar": /\+calendar-week$/,
        "plan:shutdown": /\+shutdown$/,
        "plan:your-habits": /\+habit-library|\+habit|\+library/,
        "plan:your-routines": /\+routines$/,
        "plan:wake-times": /\+wake-week$/,
        "plan:workouts": /\+gym-history$|\+gym$/,
        workout: "plan:gym",
        manage: "manage:dash",
        "manage:money": "manage:dash",
        "manage:elsewhere": "plan:dash",
        progress: "progress:dash",
        "progress:grades": "progress:grades",
        "progress:week": /\+week-review$/,
        "progress:food": "progress:food",
        "progress:gym": "progress:gym",
        "progress:week-review": /\+week-review$/,
        "progress:year": /\+year-grades$/,
        home: "home:dash",
        chat: /\+capture$/,
        find: /\+find$/,
        "find:bench%20press": /\+find$/,
        nonsense: "plan:dash",
        Money: "manage:dash",
      };
      // An overlay's address opens its parent page under it, from wherever the
      // app was (here Manage), so Back names the parent and lands on it.
      const parent = {
        "plan:deep-work": ["Today", "plan:today"],
        "plan:calendar": ["Today", "plan:today"],
        "plan:shutdown": ["Today", "plan:today"],
        "plan:your-habits": ["Habits", "plan:habits"],
        "plan:your-routines": ["Routines", "plan:routines"],
        "plan:wake-times": ["Wake", "plan:wake"],
        "plan:workouts": ["Gym", "plan:gym"],
        "progress:week-review": ["Progress", "progress:dash"],
        "progress:week": ["Progress", "progress:dash"],
        "progress:year": ["Grades", "progress:grades"],
      };
      for (const [addr, want] of Object.entries(exp)) {
        if (panel._sheet) {
          panel._closeSheet();
          await sleep(400);
        }
        // Start somewhere else, so landing is a move (an overlay's: another tab's page).
        if (parent[addr]) panel._setTab("manage");
        else await goTab(addr.startsWith("home") ? "progress" : "home");
        await sleep(400);
        const before = location.search;
        history.replaceState(history.state, "", `${location.pathname}${before}&go=${addr}`);
        window.dispatchEvent(new Event("location-changed"));
        const ok = () => (typeof want === "string" ? where() === want : want.test(where()));
        await until(ok, 3000);
        await sleep(300);
        check(`go=${addr}: lands`, ok(), where());
        check(`go=${addr}: taken off the address`, location.search === before, location.search);
        if (addr.startsWith("find:"))
          check(`go=${addr}: the query typed`, panel._sheet?.q === "bench press", panel._sheet?.q);
        if (parent[addr]) {
          const [label, under] = parent[addr];
          await sleep(500);
          const b = root().querySelector("#sheet .pg-back");
          check(
            `go=${addr}: Back names ${label}`,
            b && b.textContent.trim() === label,
            b?.textContent.trim(),
          );
          if (b) {
            await tapPt(...h.at(b));
            await until(() => !panel._sheet, 2000);
            await sleep(500);
          }
          check(`go=${addr}: Back lands on ${under}`, where() === under, where());
        }
      }
      if (panel._sheet) {
        panel._closeSheet();
        await sleep(400);
      }
      const writes = findWrites(sent0);
      check("no address wrote", !writes.length, JSON.stringify(writes).slice(0, 300));
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });

  // Checks for the travel demos. Results in window.__manageChecks.
  const skKit = () => {
    const results = (window.__manageChecks = []);
    const check = (name, ok, extra = "") =>
      results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
    const q = (sel) => root().querySelector(sel);
    const qa = (sel) => [...root().querySelectorAll(sel)];
    const finish = () => {
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    };
    return { check, q, qa, finish };
  };
  // Travel mode, from Home's tile to off again: the page, a failed save, every hidden page, the
  // links to them, Home's one row, and the whole app back. Use ?light&travel&sk=clean&tab=home.
  Object.assign(DEMOS, {
    travel: async () => {
      const { check, q, qa, finish } = skKit();
      const text = (sel) => q(sel)?.textContent.replace(/\s+/g, " ").trim() || "";
      const sent = (cmd) => window.CALLS.filter((c) => c.type === `sol_habits/${cmd}`);
      const pages = () =>
        qa("#subbar .subtab")
          .map((b) => b.dataset.sub)
          .join(",");
      await until(() => panel._tvS?.at, 5000);
      await goTab("plan");
      await sleep(400);
      check("off: Plan has every page", pages() === "routines,habits,tasks,gym", pages());
      check(
        "off: the Wake chip, no marker",
        q('#content .dmini[data-plan="wake"]') && !q('#content [data-act="travel"]'),
      );
      const habitsBefore = text('#content .gl[data-plan="habits"]');
      await goTab("home");
      await sleep(400);
      if (!q('#content .tile[data-act="travel"]')) q('#content [data-act="fold"][data-fold="modes"]').click();
      await until(() => q('#content .tile[data-act="travel"]'), 2000);
      q('#content .tile[data-act="travel"]').click();
      await until(() => q("#sheet form[data-form=travel]"), 3000);
      const boxes = () => qa('#sheet input[name^="tv-"]');
      check(
        "page: a switch per active habit",
        boxes().length === dashboard.habits.filter((h) => h.active !== false).length,
        boxes().length,
      );
      check(
        "page: one primary, no turn off",
        text("#sheet .btn.primary") === "Turn on travel mode" && !q('#sheet [data-do="off"]'),
        text("#sheet .actions"),
      );
      const keep = dashboard.habits.slice(0, 2).map((h) => h.id);
      for (const b of boxes()) b.checked = keep.includes(b.name.slice(3));
      window.previewNet.fail.push("travel_set@1");
      q("#sheet form[data-form=travel]").requestSubmit();
      await until(() => /Couldn't turn travel mode on/.test(panel._toast || ""), 4000);
      check(
        "failed: says so, stays open, stays off",
        /Couldn't turn travel mode on/.test(panel._toast || "") &&
          panel._sheet?.kind === "travel" &&
          !panel._tvOn(),
        panel._toast,
      );
      check("failed: the switches stay as set", boxes().filter((b) => b.checked).length === 2);
      await until(() => !panel._busy.has("travel"), 3000);
      q("#sheet form[data-form=travel]").requestSubmit();
      await until(() => !panel._sheet, 6000);
      await sleep(700);
      check(
        "on: sent the kept habits only",
        JSON.stringify(sent("travel_set").pop()?.habit_ids) === JSON.stringify(keep),
        JSON.stringify(sent("travel_set").pop()),
      );
      check(
        "on: Home is the banner and one row",
        /^Travel mode is on since/.test(text("#content .banner")) &&
          qa("#content .tvcell").length === 1 &&
          !q("#content .tile, #content .foldcard, #content .chips"),
        text("#content"),
      );
      check("on: the bedroom temperature", /°F/.test(text("#content .tvstat")), text("#content .tvstat"));
      await goTab("plan");
      await sleep(500);
      check("on: Plan without Routines", pages() === "habits,tasks,gym", pages());
      check(
        "on: tiles without Routines",
        qa("#content .dtiles .gl")
          .map((t) => t.dataset.plan)
          .join(",") === "habits,tasks,gym",
      );
      check(
        "on: a marker, no Wake chip, no Routine line",
        /Travel mode/.test(text('#content .dmini[data-act="travel"]')) &&
          !q('#content [data-plan="wake"]') &&
          !/Routine/.test(text("#content .todaycard")),
        text("#content .todaycard"),
      );
      check(
        "on: the count is the kept habits",
        /\/2/.test(text('#content .gl[data-plan="habits"]')),
        text('#content .gl[data-plan="habits"]'),
      );
      panel._planGo("habits");
      await sleep(500);
      check(
        "on: Habits lists the kept ones",
        qa('#content [data-flip^="habit:"]').length <= 2 &&
          !/skipped/i.test(text("#content [data-sec^=plan-part]")),
        qa('#content [data-flip^="habit:"]').length,
      );
      for (const [name, go] of [
        ["routines", () => panel._planGo("routines")],
        ["wake", () => panel._setTab("plan", "wake")],
        ["wake address", () => panel._findOpenDest("plan:wake-times")],
      ]) {
        go();
        await sleep(400);
        check(
          `on: a link to ${name} lands on the dashboard`,
          panel._subView() === "dash" && !panel._sheet && q("#content").children.length > 1,
          `${panel._tab} ${panel._subView()}`,
        );
      }
      panel._setTab("plan", "today");
      await sleep(500);
      check(
        "on: Today without alarm, routine or school",
        !/Alarm|Bed by|School|Wake up/.test(text("#content")) && !q('#content [data-act="wake-sheet"]'),
        text("#content").slice(0, 300),
      );
      const graded = panel._grades.days.find((g) => g.letter && (g.categories || []).length > 1);
      const sheetOf = (g) => {
        const d = document.createElement("div");
        const i = panel._grades.days.indexOf(graded);
        panel._grades.days[i] = g;
        d.innerHTML = panel._renderGradeSheet(g.day);
        panel._grades.days[i] = graded;
        return d;
      };
      const plainDay = sheetOf(graded),
        away = sheetOf({ ...graded, travel: true });
      check(
        "a travel day's grade: one line saying so, habits alone",
        away.querySelectorAll(".gnote").length === plainDay.querySelectorAll(".gnote").length + 1 &&
          /A travel day, graded on your habits only/.test(away.textContent) &&
          away.querySelectorAll(".eyebrow").length === 1 &&
          plainDay.querySelectorAll(".eyebrow").length > 1,
        away.textContent.slice(0, 200),
      );
      panel._openFind();
      await sleep(500);
      const tiles = qa("#sheet .fd-tile").map((t) => t.textContent);
      check(
        "on: Find without Routines and Wake",
        tiles.length && !tiles.includes("Routines") && !tiles.includes("Wake"),
        tiles.join(","),
      );
      panel._closeSheet();
      await sleep(300);
      await goTab("home");
      await sleep(500);
      q('#content .banner[data-act="travel"]').click();
      await until(() => q('#sheet [data-do="off"]'), 3000);
      check(
        "on: the page has the saved habits, Save and Turn off",
        boxes()
          .filter((b) => b.checked)
          .map((b) => b.name.slice(3))
          .join() === keep.join() && text("#sheet .btn.primary") === "Save",
      );
      q('#sheet [data-do="off"]').click();
      await until(() => !panel._sheet, 6000);
      await sleep(700);
      check("off again: Home's rooms are back", q("#content .tile") && !q("#content .tvstat"));
      await goTab("plan");
      panel._planGo("dash");
      await sleep(500);
      check(
        "off again: Plan is whole",
        pages() === "routines,habits,tasks,gym" &&
          q('#content .dmini[data-plan="wake"]') &&
          text('#content .gl[data-plan="habits"]') === habitsBefore,
        text('#content .gl[data-plan="habits"]'),
      );
      finish();
    },
  });
  // A Sol from before travel mode: no control anywhere and no command. Use ?light&tab=home.
  Object.assign(DEMOS, {
    "travel-none": async () => {
      const { check, q, finish } = skKit();
      await until(() => panel._data && !panel._fromCache, 5000);
      await sleep(600);
      if (!q("#content .tiles .tile")) await sleep(600);
      q('#content [data-act="fold"][data-fold="modes"]')?.click();
      await sleep(400);
      check("no control on Home", !q('#content [data-act="travel"]'));
      await goTab("plan");
      await sleep(400);
      check(
        "no marker on Plan, the Wake chip stays",
        !q('#content [data-act="travel"]') && q('#content .dmini[data-plan="wake"]'),
      );
      check("no travel command", !window.CALLS.some((c) => /travel/.test(c.type || "")));
      finish();
    },
  });
  // The Shut down sheet ticks the open routine's steps in place. Use
  // ?light&tab=today&longroutine&lag=400. As a finger (pointer events and a click with detail 1
  // on what is under the point), 350 ms apart: three steps, then three habits' Done. Each shows
  // done within 300 ms; one routine_action per step, in tap order, one at a time, with the day;
  // one habit action per Done; no row of the sheet moves (absolute boxes before and after); no
  // tick-all and no Skip in the sheet. Then a task ticked Done in the sheet stays shown
  // done when the task list then fails to load, beside the offline line and no other task row;
  // and after window.previewNextDay() the sheet keeps the day it opened for (the same
  // frozen lists and frozen.day, the same rows, read-only). First (Fix 5): a sheet opened
  // while tasks fail says so, and lists the due tasks once they load (never "Nothing left").
  // Results in window.__shutdownChecks.
  Object.assign(DEMOS, {
    "shutdown-ticks": async () => {
      const results = (window.__shutdownChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const sent = [];
      let out = 0,
        maxOut = 0;
      const send = panel._send.bind(panel);
      panel._send = async (msg, ...rest) => {
        if (!/^sol_habits\/(routine_action|action)$/.test(msg?.type || "")) return send(msg, ...rest);
        sent.push({ ...msg });
        if (msg.type === "sol_habits/routine_action") maxOut = Math.max(maxOut, ++out);
        try {
          return await send(msg, ...rest);
        } finally {
          if (msg.type === "sol_habits/routine_action") out -= 1;
        }
      };
      // Fix 5: tasks failing as the sheet opens, back a moment later. Until then it says
      // tasks are offline; then it lists the due tasks (frozen at the first render with tasks),
      // never "Nothing left for today.".
      {
        const keep = dashboard.tasks;
        const note = () =>
          [...root().querySelectorAll("#sheet .sd-tasknote")].map((p) => p.textContent).join("|");
        dashboard.tasks = { ...keep, error: "Vikunja timed out", groups: undefined };
        await panel._load();
        await until(() => panel._data?.tasks?.error, 3000);
        panel._openShutdown();
        await until(() => note(), 3000);
        await sleep(300);
        check(
          "tasks failing at open: the sheet says tasks are offline",
          /Tasks are offline/.test(note()) && !/Nothing left/.test(note()),
          note(),
        );
        dashboard.tasks = keep;
        await panel._load();
        await until(() => root().querySelector('#sheet .sd-tasks [data-act="task-done"]'), 3000);
        await sleep(300);
        const n = root().querySelectorAll('#sheet .sd-tasks [data-act="task-done"]').length;
        check(
          'tasks back: the due tasks are listed, not "Nothing left"',
          n > 0 && !/Nothing left/.test(note()) && panel._sheet?.frozen?.tasks?.length === n,
          `${n} rows, frozen ${panel._sheet?.frozen?.tasks?.length}; ${note()}`,
        );
        panel._closeSheet();
        await sleep(700);
      }
      // Shut down the day is a page ("‹ Today", its title, Done for tonight).
      panel._openShutdown();
      const sh = (sel) => [...root().querySelectorAll(`#sheet ${sel}`)];
      await until(() => root().querySelector("#sheet .pg-back"), 3000);
      check(
        "a page: Back to Today, its title",
        root().querySelector("#sheet .sheet")?.dataset.page === "head" &&
          root().querySelector("#sheet .pg-back span")?.textContent === "Today" &&
          root().querySelector("#sheet-title")?.textContent === "Shut down the day",
      );
      await until(() => sh(".sd-step").length >= 3, 4000);
      await sleep(700);
      const day = panel._habitSource()?.habit_day?.day;
      check("no tick-all in the sheet", !sh('[data-act="routine-finish"]').length);
      check("no Skip in the sheet", !sh('[data-action="skip"]').length);
      const boxes = () =>
        sh(".card.list > *, .eyebrow").map((e) => {
          const r = e.getBoundingClientRect();
          return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(",");
        });
      const before = boxes();
      const steps = sh('.sd-step[data-done="0"]')
        .slice(0, 3)
        .map((e) => e.dataset.step);
      const occs = sh('[data-action="complete"]')
        .slice(0, 3)
        .map((e) => e.dataset.occ);
      check(
        "three steps and three habits to tap",
        steps.length === 3 && occs.length === 3,
        `${steps.length} ${occs.length}`,
      );
      const el = (k, id) =>
        k === "step"
          ? sh(`.sd-step[data-step="${id}"]`)[0]
          : sh(`[data-action="complete"][data-occ="${id}"]`)[0];
      const shown = [];
      for (const [k, id] of [...steps.map((s) => ["step", s]), ...occs.map((o) => ["habit", o])]) {
        const t0 = Date.now();
        const target = el(k, id);
        const [x, y] = h.at(target, 0.5, 0.5);
        const hit = root().elementFromPoint(x, y);
        h.target = hit;
        h.down(x, y);
        await sleep(40);
        h.up(x, y);
        hit?.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            composed: true,
            cancelable: true,
            detail: 1,
            clientX: x,
            clientY: y,
          }),
        );
        h.target = null;
        check(
          `${k} tap lands on its control`,
          hit === target || target.contains(hit),
          hit?.className || hit?.tagName,
        );
        shown.push(
          await until(
            () => (k === "step" ? el(k, id)?.dataset.done === "1" : !el(k, id) || el(k, id).disabled),
            300,
          ),
        );
        await sleep(Math.max(0, 350 - (Date.now() - t0)));
      }
      check("each tap shows done at once", shown.every(Boolean), JSON.stringify(shown));
      await until(() => sent.length >= 6 && out === 0, 8000);
      await sleep(1500 + (window.previewNet?.lag || 0) * 2);
      const ra = sent.filter((m) => m.type === "sol_habits/routine_action");
      check(
        "one routine_action per step, in tap order",
        JSON.stringify(ra.map((m) => m.step_id)) === JSON.stringify(steps),
        JSON.stringify(ra.map((m) => m.step_id)),
      );
      check(
        "all are plain done commands",
        ra.every((m) => m.action === "done" && !m.completion),
        JSON.stringify(ra.map((m) => m.action)),
      );
      check("one at a time", maxOut === 1, `max ${maxOut}`);
      check(
        "each sends the day",
        ra.every((m) => m.day === day),
        `${day} ${JSON.stringify(ra.map((m) => m.day))}`,
      );
      const ha = sent.filter((m) => m.type === "sol_habits/action");
      check(
        "one habit action per Done",
        JSON.stringify(ha.map((m) => [m.action, m.occurrence_id])) ===
          JSON.stringify(occs.map((o) => ["complete", o])),
        JSON.stringify(ha.map((m) => [m.action, m.occurrence_id])),
      );
      const after = boxes();
      check(
        "no row of the sheet moved",
        JSON.stringify(after) === JSON.stringify(before),
        `${before.length} ${JSON.stringify(after.filter((b, i) => b !== before[i]))}`,
      );
      check(
        "ticked steps stay, shown done",
        steps.every((id) => el("step", id)?.dataset.done === "1"),
      );
      panel._send = send;
      // A task ticked Done in the sheet, then the task list fails to load. The offline line
      // stands in for the task rows; the ticked task alone stays, shown done; no other "Done".
      const taskTitle = (b) => b.closest(".row")?.querySelector(".title")?.textContent || "";
      const taskBtn = sh('.sd-tasks [data-act="task-done"]')[0];
      check("a task to tick in the sheet", Boolean(taskBtn), sh(".sd-tasks .row").length);
      if (taskBtn) {
        const tickedTitle = taskTitle(taskBtn);
        taskBtn.scrollIntoView({ block: "center" });
        await sleep(300);
        const [x, y] = h.at(taskBtn, 0.5, 0.5);
        const hit = root().elementFromPoint(x, y);
        h.target = hit;
        h.down(x, y);
        await sleep(40);
        h.up(x, y);
        hit?.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            composed: true,
            cancelable: true,
            detail: 1,
            clientX: x,
            clientY: y,
          }),
        );
        h.target = null;
        check(
          "the task tap lands on its Done",
          hit === taskBtn || taskBtn.contains(hit),
          hit?.className || hit?.tagName,
        );
        await until(() => (window.CALLS || []).some((c) => c.type === "sol_habits/task_action"), 3000);
        await sleep(1500 + (window.previewNet?.lag || 0) * 2);
        const keep = dashboard.tasks;
        dashboard.tasks = { ...keep, error: "Vikunja timed out", groups: undefined };
        await panel._load();
        await until(() => panel._data?.tasks?.error, 3000);
        await sleep(300);
        const rows = sh(".sd-tasks .row");
        const closedRows = rows.filter((r) => r.querySelector(".sd-closed"));
        check(
          "tasks offline: the offline line shows",
          sh(".sd-tasknote").some((p) => /Tasks are offline/.test(p.textContent)),
          sh(".sd-tasknote")
            .map((p) => p.textContent)
            .join("|"),
        );
        check(
          "tasks offline: the ticked task stays, shown done",
          closedRows.length === 1 &&
            closedRows[0].querySelector(".title").textContent === tickedTitle &&
            /Done/.test(closedRows[0].querySelector(".sd-closed").textContent),
          rows.map((r) => r.textContent.trim()).join("|"),
        );
        check(
          "tasks offline: no other task row, no task button",
          rows.length === 1 && !sh('[data-act="task-done"], [data-act="task-move"]').length,
          rows.length,
        );
        dashboard.tasks = keep;
        await panel._load();
      }
      // The habit day rolls over (4 AM) while the sheet is open. It stays that day's sheet:
      // the same frozen object, `frozen.day` unchanged (Done for tonight writes it), the same
      // habit and step names, and that day's rows can no longer be ticked from here.
      const frozen = panel._sheet?.frozen;
      const day0 = frozen?.day;
      const names = () => sh(".sd-habits .row .title, .sd-routine .sd-step .title").map((e) => e.textContent);
      const names0 = names();
      const next = window.previewNextDay();
      await panel._load();
      await until(() => panel._data?.habit_day?.current_day === next, 3000);
      await sleep(400);
      check(
        "rollover: the new day loaded",
        next !== day0 && panel._data?.habit_day?.current_day === next,
        `${day0} -> ${next}`,
      );
      check("rollover: the sheet is still open", panel._sheet?.kind === "shutdown");
      check(
        "rollover: same frozen lists, same day",
        panel._sheet?.frozen === frozen && frozen?.day === day0,
        `${panel._sheet?.frozen?.day}`,
      );
      check(
        "rollover: the same rows by name",
        JSON.stringify(names()) === JSON.stringify(names0),
        `${JSON.stringify(names0)} -> ${JSON.stringify(names())}`,
      );
      check(
        "rollover: that day's habits and steps take no taps",
        !sh('[data-act="habit-action"], [data-act="routine-step"]').length,
      );
      check(
        "rollover: closed rows keep how they were closed",
        sh(".sd-habits .sd-closed").length >= occs.length &&
          sh(".sd-routine .sd-step.done").length >= steps.length,
        `${sh(".sd-habits .sd-closed").length} ${sh(".sd-routine .sd-step.done").length}`,
      );
      check("rollover: it says so", sh(".sd-past").length === 1);
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // ---- Today's header, and the pages opened from Today (the
  // Calendar with New event, a day's grade with its deep work day, the deep work page's views,
  // Shut down the day), each by real touches: a page (header, one title, the action), Back to
  // where it came from, the same commands as before, typing asks before it is thrown away, and
  // the header's controls keep their boxes when data arrives. Use
  // ?light&busy&tab=plan:today. Results in window.__todayPageChecks.
  Object.assign(DEMOS, {
    "today-pages": async () => {
      const results = (window.__todayPageChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const q = (sel) => root().querySelector(sel);
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const tap = async (el, wait = 650) => {
        if (!el) throw new Error("nothing to tap");
        const r0 = el.getBoundingClientRect();
        if (r0.top < 60 || r0.bottom > innerHeight - 120) {
          el.scrollIntoView({ block: "center" });
          await sleep(350);
        }
        const [x, y] = h.at(el, 0.5, 0.5);
        h.target = root().elementFromPoint(x, y);
        h.down(x, y);
        await sleep(40);
        const t = (h.target = root().elementFromPoint(x, y));
        h.up(x, y);
        h.target = null;
        t?.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            composed: true,
            cancelable: true,
            detail: 1,
            clientX: x,
            clientY: y,
            view: window,
          }),
        );
        await frames();
        await sleep(wait);
        return t;
      };
      const isPage = () => q("#sheet .sheet")?.dataset.page === "head";
      const back = () => q("#sheet .pg-back span")?.textContent || "";
      const title = () => q("#sheet-title")?.textContent || "";
      const titles = () => root().querySelectorAll("#sheet-title").length;
      const act = () => q("#sheet .pg-slot .pg-act span")?.textContent || "";
      const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? [r.left, r.top, r.width, r.height].map(Math.round).join(",") : "none";
      };
      const typeIn = (el, text) => {
        el.value = text;
        el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      };
      await until(() => q("#content .today-head h1") && panel._dwS?.data, 5000);
      // Start deep work keeps its box when the habits' history (the Do
      // next card's streak chip) arrives: drawn without it, then with it.
      {
        await until(() => panel._streaks?.map, 3000);
        const startBox = () => box(q('#content [data-act="dw"][data-action="start"]'));
        const heroBox = () => box(q("#content .hero"));
        const kept = panel._streaks;
        panel._streaks = null;
        panel._queueRender(true);
        await frames();
        await sleep(300);
        const before = [startBox(), heroBox()];
        panel._streaks = kept;
        panel._queueRender(true);
        await frames();
        await sleep(300);
        const after = [startBox(), heroBox()];
        const chip = q("#content .hero .hero-streak:not(.ghost)");
        check(
          "Today: Start deep work keeps its box when habit history arrives",
          before[0] !== "none" && before.join(" ") === after.join(" "),
          `${before.join(" ")} -> ${after.join(" ")}${chip ? ` (${chip.textContent})` : " (no streak shown)"}`,
        );
      }
      // Today's header: the shell's Back row, one Back that names Plan, the title Today.
      check(
        "Today: the title is Today",
        q("#content .today-head h1")?.textContent === "Today",
        q("#content .today-head h1")?.textContent,
      );
      check(
        "Today: one visible Back, to Plan",
        q(".today-head .tb-nav .tb-back")?.offsetWidth >= 44 &&
          root().querySelectorAll("#content .tb-back, #content .planback, #content .tdback").length === 1 &&
          q(".today-head .tb-back").textContent.trim() === "Plan",
      );
      // Calendar: a page over Today; an event opens its sheet over the page and comes back.
      await tap(q('#content [data-act="calendar-week"]'));
      check("Calendar: a page", isPage() && panel._sheet?.kind === "calendar-week", panel._sheet?.kind);
      check(
        "Calendar: Back names Today, one title, New event",
        back() === "Today" && title() === "Calendar" && titles() === 1 && act() === "New event",
        `${back()} ${title()} ${titles()} ${act()}`,
      );
      const headBox = [box(q("#sheet .pg-head")), box(q("#sheet .pg-act"))].join(" ");
      await panel._loadCalendar(true);
      await frames();
      await sleep(300);
      check(
        "Calendar: the header keeps its boxes when the calendar is read again",
        [box(q("#sheet .pg-head")), box(q("#sheet .pg-act"))].join(" ") === headBox,
        headBox,
      );
      await tap(q('#sheet [data-act="event-open"]'));
      check(
        "Calendar: an event opens as a sheet over the page",
        panel._sheet?.kind === "event" && Boolean(q("#pageunder .sheet")),
        panel._sheet?.kind,
      );
      await tap(q("#sheet .sheet-x"));
      check(
        "Calendar: closing the event returns to the page",
        panel._sheet?.kind === "calendar-week" && isPage() && title() === "Calendar",
        panel._sheet?.kind,
      );
      await tap(q("#sheet .pg-act"));
      check(
        "New event: a view of the page",
        panel._sheet?.kind === "event-new" &&
          back() === "Calendar" &&
          title() === "New event" &&
          act() === "Add" &&
          titles() === 1,
        `${back()} ${title()} ${act()}`,
      );
      typeIn(q('#sheet [name="e-title"]'), "Dentist demo");
      await tap(q("#sheet .pg-back"));
      check(
        "New event: Back with a typed title asks first",
        panel._sheet?.kind === "event-new" && /unsaved/i.test(panel._toast || ""),
        panel._toast,
      );
      const nCal = window.CALLS.length;
      await tap(q("#sheet .pg-act"), 900);
      const made = window.CALLS.slice(nCal).find((c) => c.domain === "calendar");
      check(
        "New event: Add sends calendar.create_event as before",
        made &&
          made.service === "create_event" &&
          made.data.summary === "Dentist demo" &&
          /^calendar\./.test(made.data.entity_id) &&
          made.data.start_date_time &&
          made.data.end_date_time,
        JSON.stringify(made),
      );
      check(
        "New event: back on the week after Add",
        panel._sheet?.kind === "calendar-week" && title() === "Calendar",
        panel._sheet?.kind,
      );
      // Bug hunt (code 5): a deep work start (its Retry) never closes another page.
      await panel._dwStart(null);
      check(
        "Deep work start leaves the Calendar page open",
        panel._sheet?.kind === "calendar-week",
        panel._sheet?.kind,
      );
      await tap(q("#sheet .pg-back"));
      check("Calendar: Back closes it, on Today", !panel._sheet && panel._onTodayPage());
      if (panel._dwDay()?.active) {
        await panel._dwStop();
        await sleep(400);
        if (panel._sheet) panel._closeSheet();
        await sleep(400);
      }
      // The deep work page: the day, Log a past session as a view, Back asks with typing.
      await tap(q('#content [data-act="dw"][data-action="day"]'));
      check(
        "Deep work: a page, Back to Today",
        isPage() &&
          panel._sheet?.kind === "dw-day" &&
          back() === "Today" &&
          title() === "Deep work" &&
          titles() === 1,
        `${back()} ${title()}`,
      );
      check(
        "Deep work: the day pager is there",
        root().querySelectorAll('#sheet [data-action="day-nav"]').length === 2,
      );
      await tap(q('#sheet [data-act="dw"][data-action="log"]'));
      check(
        "Log: a view with Add, Back to Deep work",
        panel._sheet?.kind === "dw-edit" &&
          panel._sheet.mode === "log" &&
          back() === "Deep work" &&
          act() === "Add",
        `${back()} ${act()}`,
      );
      typeIn(q('#sheet [name="dw-int"]'), "Typed");
      await tap(q("#sheet .pg-back"));
      check(
        "Log: Back with typing asks first",
        panel._sheet?.kind === "dw-edit" && /unsaved/i.test(panel._toast || ""),
        panel._toast,
      );
      panel._pageBack({ ask: false });
      await frames();
      await sleep(400);
      check(
        "Log: Discard goes back to the day",
        panel._sheet?.kind === "dw-day" && title() === "Deep work",
        panel._sheet?.kind,
      );
      await tap(q("#sheet .pg-back"));
      check("Deep work: Back closes the page", !panel._sheet);
      // Shut down the day: a page whose one primary is Done for tonight.
      panel._openShutdown();
      await frames();
      await sleep(700);
      const prim = [...root().querySelectorAll("#sheet .sheet-body .btn.primary")];
      check(
        "Shut down: a page, Back to Today",
        isPage() && back() === "Today" && title() === "Shut down the day" && titles() === 1,
        `${back()} ${title()}`,
      );
      check(
        "Shut down: one primary, Done for tonight",
        prim.length === 1 && prim[0].dataset.act === "shutdown-done",
        prim.map((b) => b.textContent).join("|"),
      );
      await tap(q('#sheet [data-act="shutdown-done"]'));
      check(
        "Shut down: Done for tonight closes and records the day",
        !panel._sheet &&
          panel._readPref("shutdown", "") === panel._data?.habit_day?.current_day &&
          /Good night/.test(panel._toast || ""),
        panel._toast,
      );
      // A day's grade with deep work sessions: a page; Sessions that day and Back to the grade.
      await goTab("progress:grades");
      await sleep(700);
      await tap(q(`#content [data-act="grade-day"][data-day="${fixtures.gradeNoteDay}"]`));
      const g = panel._sheet;
      check(
        "Grade: a page with Back to Grades",
        isPage() &&
          g?.kind === "grade" &&
          back() === "Grades" &&
          titles() === 1 &&
          !q('#sheet .sheet-body [data-act="close"]'),
        `${back()} ${title()}`,
      );
      const gTitle = title();
      await tap(q("#sheet .gopen"));
      check(
        "Sessions that day: the deep work day, Back names the grade's day",
        panel._sheet?.kind === "dw-day" && panel._sheet.day === fixtures.gradeNoteDay && back() === gTitle,
        `${panel._sheet?.kind} ${back()}`,
      );
      await tap(q("#sheet .pg-back"));
      check(
        "Sessions that day: Back returns to the grade",
        panel._sheet === g && title() === gTitle,
        panel._sheet?.kind,
      );
      await tap(q("#sheet .pg-back"));
      check("Grade: Back closes it", !panel._sheet);
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // Home never moves a control under a finger: ?dark&tab=home. Every tile, chip, heading, card
  // and button on Home is measured at its ABSOLUTE place (screen position plus the page's
  // scroll, and the scroll itself), and a visit passes only if nothing moved or changed size by
  // even 1 px while: the TV goes on, off and offline; each Bedroom light goes on, off and
  // offline; the space heater on and off; the blinds open, half, closed, moving and offline; the
  // humidifier pump offline and back; the whole Bedroom offline and back (the grid stays a
  // grid); the thermometer offline; focus mode on and off with its minutes changing; the
  // critical banner coming and going; the clock crossing 04:00, 11:00, noon and 19:00; and
  // "Last night" arriving late. Taps are pointer events and a click at fixed screen points, as a
  // finger: the TV's toggle, then the TV remote tile, opens the remote sheet, and a point fixed
  // on the pump's switch is still on it after every change. A new visit (Plan and back by the
  // tab bar) may lay out afresh: a Bedroom fully offline as a visit starts is the one-line card,
  // and it stays that line when the devices come back. A visit that starts before Home Assistant
  // has loaded the pump, a light and a scene draws all three offline in their configured slots,
  // their taps send nothing, and they come alive in place when they load. The blinds' presets
  // each send their one cover service, offline ones send nothing, and no call ever names
  // switch.humidifier_pump. Results in window.__homeChecks.
  Object.assign(DEMOS, {
    "home-stable": async () => {
      const results = (window.__homeChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 400) });
      const sc = root().querySelector(".scroller");
      const room = () => root().querySelector('#content [data-sec="room-1"]');
      const living = () => root().querySelector('#content [data-sec="room-0"]');
      const pumpId = "switch.humidifier_pump";
      const RealDate = window.__RealDate || (window.__RealDate = Date);
      // The page clock at hh:mm today (the app reads Date and Date.now when it draws).
      const setClock = (hh, mm, ss = 0) => {
        const t = new RealDate();
        t.setHours(hh, mm, ss, 0);
        const off = t.getTime() - RealDate.now();
        class D extends RealDate {
          constructor(...a) {
            if (!a.length) super(RealDate.now() + off);
            else super(...a);
          }
          static now() {
            return RealDate.now() + off;
          }
        }
        D.UTC = RealDate.UTC;
        D.parse = RealDate.parse;
        globalThis.Date = D;
        // The sun moves with the clock, so the theme (light or dark) stays the page's own.
        ctx.states = {
          ...ctx.states,
          "sun.sun": fixtures.sunState(params.has("light") ? "day" : params.has("dusk") ? "dusk" : "night"),
        };
        panel.hass = hass();
      };
      // A new states map with new objects for what changed, as Home Assistant sends.
      const set = (patch) => {
        ctx.states = { ...ctx.states };
        for (const [id, v] of Object.entries(patch)) {
          if (v === null) {
            delete ctx.states[id];
            continue;
          }
          const was = ctx.states[id] || { entity_id: id, state: "off", attributes: {} };
          ctx.states[id] = { ...was, ...v, attributes: { ...was.attributes, ...(v.attributes || {}) } };
        }
        panel.hass = hass();
      };
      const tap = async (x, y) => {
        const hit = root().elementFromPoint(x, y);
        h.target = hit;
        h.down(x, y);
        await sleep(40);
        h.up(x, y);
        hit?.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            composed: true,
            cancelable: true,
            detail: 1,
            clientX: x,
            clientY: y,
          }),
        );
        h.target = null;
        return hit;
      };
      const settle = async () => {
        await frames();
        await sleep(650);
        await frames();
      };
      // Every measurable thing on Home, keyed by what it is, at its absolute place.
      const SEL = [
        ".home-head",
        ".home-head button",
        "h1",
        "h2",
        ".roomhead",
        ".temp",
        ".alloff",
        ".tile",
        ".tile > button",
        ".covrow",
        ".covrow .chip",
        ".chips",
        ".chip",
        ".card",
        ".foldcard",
        ".fc",
        ".banner",
        ".hint",
        ".offline",
      ]
        .map((s) => `#content ${s}`)
        .join(",");
      const snap = () => {
        const out = { scroll: Math.round(sc.scrollTop) };
        const n = {};
        for (const e of root().querySelectorAll(SEL)) {
          if (!e.offsetParent && e.tagName !== "H1") continue;
          const id = `${e.tagName.toLowerCase()}.${(e.className || "").toString().split(" ")[0]}[${e.dataset.entity || e.dataset.preset || e.dataset.act || ""}]`;
          n[id] = (n[id] || 0) + 1;
          const r = e.getBoundingClientRect();
          // The temperature button too keeps one width for the visit ("–" or a reading).
          const w = Math.round(r.width);
          out[`${id}#${n[id]}`] =
            `${Math.round(r.left)},${Math.round(r.top + sc.scrollTop)},${w}x${Math.round(r.height)}@${Math.round(r.top)}`;
        }
        return out;
      };
      const diff = (a, b) => {
        const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
        return [...keys]
          .filter((k) => a[k] !== b[k])
          .map((k) => `${k}: ${a[k] ?? "gone"} -> ${b[k] ?? "gone"}`);
      };
      const tile = (id) => root().querySelector(`#content .tile[data-entity="${id}"]`);
      const lights = ["light.bedroom", "light.reading_lamp"];
      const old = new RealDate(RealDate.now() - 3 * 86400_000).toISOString();
      let base = null;
      let pumpPt = null;
      // A change while Home is open: drawn, then nothing moved and the pump's point is still the pump.
      const still = async (name, patch, drawn = () => true) => {
        if (patch) set(patch);
        await until(drawn, 2500);
        await settle();
        check(`${name}: drawn`, drawn());
        const d = diff(base, snap());
        check(`${name}: nothing moved`, !d.length, d.slice(0, 4).join(" | "));
        if (pumpPt) {
          const at = root()
            .elementFromPoint(...pumpPt)
            ?.closest?.("[data-act]");
          check(
            `${name}: the pump's point is still the pump`,
            at?.dataset.entity === pumpId,
            at ? `${at.dataset.act}:${at.dataset.entity || ""}` : "nothing",
          );
        }
      };
      const look = (id, st) => () => {
        const t = tile(id);
        if (!t) return false;
        const on = t.classList.contains("on"),
          off = t.classList.contains("unavailable");
        return st === "on" ? on : st === "unavailable" ? off : !on && !off;
      };
      // A new visit through the tab bar (as a finger), then the first measure.
      const tabPt = (t) => h.at(root().querySelector(`#tabs [data-act="tab"][data-tab="${t}"]`));
      const visit = async (label) => {
        const [tx, ty] = tabPt("plan");
        const [hx, hy] = tabPt("home");
        await tap(tx, ty);
        await until(() => panel._tab === "plan", 2000);
        await sleep(700);
        await tap(hx, hy);
        await until(() => panel._tab === "home" && room(), 2000);
        await sleep(900);
        sc.scrollTop = 0;
        await settle();
        base = snap();
        const m = tile(pumpId)?.querySelector('[data-act="toggle"]');
        pumpPt = m && m.getBoundingClientRect().bottom < innerHeight - 90 ? h.at(m) : null;
        check(`${label}: a new visit`, panel._tab === "home" && Boolean(room()));
      };

      // 1. At 22:00, the TV and its remote's tile, at the top of the page.
      setClock(22, 0);
      await visit("22:00");
      await until(() => tile(pumpId), 6000);
      pumpPt = null;
      const remoteTile = living().querySelector('.tiles > [data-act="remote"]');
      check("remote tile in the grid", remoteTile);
      const [rx, ry] = h.at(remoteTile, 0.17, 0.5);
      const [px, py] = h.at(tile("switch.tv").querySelector('[data-act="toggle"]'));
      await tap(px, py);
      await until(() => ctx.states["switch.tv"].state === "on", 3000);
      await still("TV on (tapped)", null, () =>
        living().querySelector('.tiles > [data-act="remote"]')?.classList.contains("on"),
      );
      check("no remote keys on the page", !root().querySelector("#content .remote"));
      const hit = await tap(rx, ry);
      await until(() => panel._sheet, 2000);
      check(
        "second tap opens the remote sheet",
        panel._sheet?.kind === "remote",
        `${panel._sheet?.kind || "no sheet"} (hit ${hit?.closest?.("[data-act]")?.dataset.act})`,
      );
      check("pump still off", ctx.states[pumpId].state === "off", ctx.states[pumpId].state);
      panel._closeSheet();
      await sleep(900);
      const remoteOn = () => living().querySelector('.tiles > [data-act="remote"]')?.classList.contains("on");
      await still("TV off", { "switch.tv": { state: "off" } }, () => !remoteOn());
      await still(
        "TV offline",
        { "switch.tv": { state: "unavailable" } },
        () => !remoteOn() && look("switch.tv", "unavailable")(),
      );
      await still("TV on", { "switch.tv": { state: "on" } }, remoteOn);
      // The rest with the pump in the middle of the screen.
      const m0 = tile(pumpId).getBoundingClientRect();
      sc.scrollTop += m0.top - innerHeight * 0.45;
      await settle();
      base = snap();
      pumpPt = h.at(tile(pumpId).querySelector('[data-act="toggle"]'));

      // 2. Every light on, off and offline, one at a time (with the TV on, then off).
      for (const proj of ["on", "off"]) {
        set({ "switch.tv": { state: proj } });
        for (const id of lights) {
          await still(
            `TV ${proj}, ${id} on`,
            { [id]: { state: "on", attributes: { brightness: 128 } } },
            look(id, "on"),
          );
          await still(
            `TV ${proj}, ${id} offline`,
            { [id]: { state: "unavailable", last_changed: old } },
            look(id, "unavailable"),
          );
          await still(
            `TV ${proj}, ${id} off`,
            { [id]: { state: "off", last_changed: old } },
            look(id, "off"),
          );
        }
        await still(
          `TV ${proj}, every light on`,
          Object.fromEntries(lights.map((id) => [id, { state: "on", attributes: { brightness: 200 } }])),
          () => lights.every((id) => look(id, "on")()),
        );
        await still(
          `TV ${proj}, every light off`,
          Object.fromEntries(lights.map((id) => [id, { state: "off" }])),
          () => lights.every((id) => look(id, "off")()),
        );
      }
      set({ "switch.tv": { state: "off" } });
      // 3. Heater, blinds, pump, thermometer.
      await still(
        "space heater on",
        { "switch.space_heater": { state: "on", last_changed: old } },
        look("switch.space_heater", "on"),
      );
      await still(
        "space heater off",
        { "switch.space_heater": { state: "off" } },
        look("switch.space_heater", "off"),
      );
      const covers = {
        open: { state: "open", attributes: { current_position: 100 } },
        half: { state: "open", attributes: { current_position: 50 } },
        closed: { state: "closed", attributes: { current_position: 0 } },
        opening: { state: "opening", attributes: { current_position: 37 } },
        closing: { state: "closing", attributes: { current_position: 60 } },
        offline: { state: "unavailable", attributes: {} },
      };
      for (const [name, cv] of Object.entries(covers)) {
        const want = { open: "Open", half: "Half", closed: "Closed" }[name] || "";
        const chips = () => [...room().querySelectorAll(".covrow .chip")];
        const drawn = () =>
          chips().length === 3 &&
          chips().every((c) => c.disabled === (name === "offline")) &&
          chips()
            .filter((c) => c.classList.contains("on"))
            .map((c) => c.textContent)
            .join() === want;
        await still(`blinds ${name}`, { "cover.bedroom_blinds": cv }, drawn);
      }
      await still("blinds back", { "cover.bedroom_blinds": covers.half }, () =>
        room().querySelector('.covrow [data-preset="half"]')?.classList.contains("on"),
      );
      await still(
        "pump offline",
        { [pumpId]: { state: "unavailable", last_changed: old } },
        look(pumpId, "unavailable"),
      );
      await still("pump back", { [pumpId]: { state: "off" } }, look(pumpId, "off"));
      const thermo = "sensor.bedroom_temperature";
      await still("thermometer offline", { [thermo]: { state: "unavailable" } }, () =>
        room().querySelector(".temp.off"),
      );
      await still(
        "thermometer back",
        { [thermo]: { state: "70.5" } },
        () => !room().querySelector(".temp.off"),
      );
      // 4. The whole Bedroom offline and back: a grid stays a grid.
      const bedroom = [...room().querySelectorAll(".tile[data-entity]")].map((t) => t.dataset.entity);
      const saved = Object.fromEntries(
        bedroom.map((id) => [
          id,
          { state: ctx.states[id].state, attributes: { ...ctx.states[id].attributes } },
        ]),
      );
      await still(
        "whole Bedroom offline",
        Object.fromEntries(bedroom.map((id) => [id, { state: "unavailable", last_changed: old }])),
        () => bedroom.every((id) => look(id, "unavailable")()),
      );
      check(
        "whole Bedroom offline: still a grid",
        !room().querySelector(".offline-card") &&
          room().querySelectorAll(".tiles > *").length === bedroom.length,
      );
      await still("whole Bedroom back", saved, () =>
        bedroom.every((id) => !tile(id)?.classList.contains("unavailable")),
      );
      // 5. Focus mode on and off, its minutes changing (the chip keeps one width).
      const focusChip = () => root().querySelector("#content .modechip");
      const left = (n) => ({
        "timer.sol_focus": {
          state: "active",
          attributes: { finishes_at: new Date(Date.now() + n * 60_000 - 1000).toISOString() },
        },
      });
      await still("focus on, 89 min", { "input_boolean.sol_focus": { state: "on" }, ...left(89) }, () =>
        /89 min/.test(focusChip()?.textContent || ""),
      );
      await still("focus on, 9 min", left(9), () =>
        /\b9 min/.test(focusChip()?.querySelector(".lv")?.textContent || ""),
      );
      await still("focus on, 1 min", left(1), () =>
        /\b1 min/.test(focusChip()?.querySelector(".lv")?.textContent || ""),
      );
      await still(
        "focus off",
        {
          "input_boolean.sol_focus": { state: "off" },
          "timer.sol_focus": { state: "idle", attributes: { finishes_at: null } },
        },
        () => !focusChip()?.classList.contains("on"),
      );
      // 6. A critical problem starting and clearing while Home is open.
      await still("critical problem starts", { "binary_sensor.backup_current": { state: "off" } }, () =>
        root().querySelector("#content .system.crit"),
      );
      await still(
        "critical problem clears",
        { "binary_sensor.backup_current": { state: "on" } },
        () => !root().querySelector("#content .system.crit"),
      );

      // 7. A new visit with the Bedroom fully offline: the one-line card, and it stays the line.
      set(Object.fromEntries(bedroom.map((id) => [id, { state: "unavailable", last_changed: old }])));
      await visit("Bedroom offline");
      check(
        "offline at the visit's start: one line",
        room().querySelector(".offline-card") && !room().querySelector(".tiles"),
      );
      pumpPt = null;
      await still("Bedroom back while it is the line", saved, () =>
        /back online/.test(room().querySelector(".offline-card")?.textContent || ""),
      );
      await visit("Bedroom back");
      check(
        "the next visit draws the grid",
        room().querySelector(".tiles") && !room().querySelector(".offline-card"),
      );

      // 8. The clock crossing 04:00, 11:00, noon and 19:00 on an open screen. Last night
      // arrives late: the read is held until the visit is measured.
      const loadNight = panel._loadNight;
      let release = () => {};
      panel._loadNight = async function (day) {
        await new Promise((r) => {
          const prev = release;
          release = () => {
            prev();
            r();
          };
        });
        return loadNight.call(this, day);
      };
      const order = () =>
        [...root().querySelectorAll("#content .chips.scenes .chip")]
          .map((c) => c.dataset.entity || "focus")
          .join(",");
      for (const [h0, m0x, h1, m1x, label] of [
        [3, 59, 4, 1, "04:00"],
        [10, 59, 11, 1, "11:00"],
        [11, 59, 12, 1, "noon"],
        [18, 59, 19, 1, "19:00"],
      ]) {
        panel._night = null;
        setClock(h0, m0x, 30);
        await visit(`${label} visit`);
        const before = order();
        const nightAt = Boolean(root().querySelector("#content .night"));
        if (label === "11:00") {
          check(
            "11:00 visit: Last night reserves its place before the data",
            root().querySelector("#content .night.ph"),
          );
          release();
          await still(
            "Last night arrives late",
            null,
            () => root().querySelector("#content .night") && !root().querySelector("#content .night.ph"),
          );
        }
        setClock(h1, m1x, 0);
        panel._queueRender();
        await still(`clock past ${label}`, { "sensor.outside_temperature": { state: String(50 + h1) } });
        check(`clock past ${label}: same scene order`, order() === before, `${before} -> ${order()}`);
        check(
          `clock past ${label}: Last night ${nightAt ? "kept" : "still absent"}`,
          Boolean(root().querySelector("#content .night")) === nightAt,
        );
      }
      release();
      panel._loadNight = loadNight;
      globalThis.Date = RealDate;

      // 8b. A visit that starts while Home Assistant hasn't loaded the pump, a light
      // and a scene (a restart: integrations arrive late). Each is drawn in its configured slot in
      // the offline look; a tap on its switch (or the chip) sends nothing; and when they load,
      // they come alive in place and nothing moves.
      const lateIds = [pumpId, "light.bedroom", "script.all_lights_off"];
      const lateKeep = Object.fromEntries(
        lateIds.map((id) => [id, { ...ctx.states[id], attributes: { ...ctx.states[id].attributes } }]),
      );
      const slots = () =>
        [...room().querySelectorAll(".tiles > *")]
          .map((t) => t.dataset.entity || t.dataset.act || "?")
          .join(",");
      const slotsBefore = slots();
      const sceneChip = () =>
        root().querySelector('#content .chips.scenes [data-entity="script.all_lights_off"]');
      set(Object.fromEntries(lateIds.map((id) => [id, null])));
      await visit("missing at the visit's start");
      check(
        "missing at start: same slots as configured",
        slots() === slotsBefore,
        `${slotsBefore} -> ${slots()}`,
      );
      check("missing at start: pump drawn offline", look(pumpId, "unavailable")());
      check("missing at start: light drawn offline", look("light.bedroom", "unavailable")());
      check(
        "missing at start: scene chip drawn offline",
        sceneChip()?.disabled && sceneChip()?.classList.contains("off"),
      );
      const switched = () => window.CALLS.filter((c) => c.domain);
      const nLate = switched().length;
      for (const id of [pumpId, "light.bedroom"]) {
        const sw = tile(id)?.querySelector('[data-act="toggle"]');
        sw?.scrollIntoView({ block: "center" });
        await settle();
        if (sw) await tap(...h.at(sw));
        await sleep(400);
        // The tap landed: the switch answered that the device isn't there.
        check(
          `missing at start: a tap on ${id}'s switch is refused`,
          /unavailable/i.test(root().querySelector(".toast")?.textContent || ""),
          root().querySelector(".toast")?.textContent || "no toast",
        );
      }
      const chipEl = sceneChip();
      chipEl?.scrollIntoView({ block: "center", inline: "nearest" });
      await settle();
      if (chipEl) await tap(...h.at(chipEl));
      await sleep(400);
      check(
        "missing at start: taps on their switches send nothing",
        switched().length === nLate,
        JSON.stringify(switched().slice(nLate)),
      );
      // Measure where the pump is now, then load all three while Home is open.
      sc.scrollTop = 0;
      const mt = tile(pumpId);
      // The refusals' toast gives the page room at its end while it is up: gone before measuring.
      await until(() => !panel.style.getPropertyValue("--toast-pad"), 12000);
      mt?.scrollIntoView({ block: "center" });
      await settle();
      base = snap();
      pumpPt = mt ? h.at(mt.querySelector('[data-act="toggle"]')) : null;
      await still(
        "pump, light and scene load late",
        lateKeep,
        () =>
          !tile(pumpId)?.classList.contains("unavailable") &&
          !tile("light.bedroom")?.classList.contains("unavailable") &&
          sceneChip() &&
          !sceneChip().disabled,
      );
      check("loaded late: same slots", slots() === slotsBefore, slots());
      check("loaded late: pump still off", ctx.states[pumpId].state === "off", ctx.states[pumpId].state);

      // 8c. The thermometer missing at the visit's start, appearing, reading (a long reading
      // with its trend arrow), going unavailable. The temperature button keeps one box, so no
      // point of the room header changes what a tap there hits ("fold the room", "show history",
      // All off, a tile).
      const thermoKeep = { ...ctx.states[thermo], attributes: { ...ctx.states[thermo].attributes } };
      set({ [thermo]: null });
      await visit("thermometer missing at the visit's start");
      sc.scrollTop = 0;
      await settle();
      const headHits = () => {
        const r = room().querySelector(".roomhead").getBoundingClientRect();
        const o = {};
        for (let y = Math.floor(r.top - 14); y <= r.bottom + 34; y += 3)
          for (let x = 2; x < innerWidth - 2; x += 5) {
            const c = root().elementFromPoint(x, y)?.closest?.("[data-act], button, [data-entity]");
            o[`${x},${y}`] = c
              ? `${c.dataset.act || c.tagName}:${c.dataset.entity || c.dataset.fold || c.dataset.room || ""}`
              : "·";
          }
        return o;
      };
      const tempBox = () => {
        const r = room().querySelector(".roomhead .temp")?.getBoundingClientRect();
        return r ? [r.left, r.top, r.width, r.height].map(Math.round).join(",") : "none";
      };
      check(
        "thermometer missing at start: its button is drawn ('–')",
        room().querySelector(".roomhead .temp.off"),
      );
      const hits0 = headHits();
      const box0 = tempBox();
      check(
        "thermometer missing at start: the button is 44 pt tall to a finger",
        room().querySelector(".roomhead .temp").getBoundingClientRect().height >= 44,
        room().querySelector(".roomhead .temp").getBoundingClientRect().height,
      );
      const headSame = (name) => {
        const now = headHits();
        const d = Object.keys(hits0).filter((k) => hits0[k] !== now[k]);
        check(
          `${name}: no header point changes what it hits`,
          !d.length,
          `${d.length} of ${Object.keys(hits0).length}: ${d
            .slice(0, 3)
            .map((k) => `${k} ${hits0[k]} -> ${now[k]}`)
            .join(" | ")}`,
        );
        check(`${name}: the temperature button keeps its box`, tempBox() === box0, `${box0} -> ${tempBox()}`);
      };
      pumpPt = null;
      await still(
        "thermometer appears",
        { [thermo]: thermoKeep },
        () => !room().querySelector(".roomhead .temp.off"),
      );
      headSame("thermometer appears");
      panel._homeHist = {
        ...(panel._homeHist || { at: Date.now() }),
        trends: { ...(panel._homeHist?.trends || {}), [thermo]: "up" },
      };
      await still("thermometer reads 101.25 and rising", { [thermo]: { state: "101.25" } }, () =>
        room().querySelector(".roomhead .temp .trend"),
      );
      headSame("thermometer reads 101.25 and rising");
      await still("thermometer unavailable", { [thermo]: { state: "unavailable" } }, () =>
        room().querySelector(".roomhead .temp.off"),
      );
      headSame("thermometer unavailable");
      set({ [thermo]: thermoKeep });
      await settle();

      // 9. The blinds presets: one cover service each; offline ones send nothing.
      await visit("presets");
      const cr = room().querySelector(".covrow").getBoundingClientRect();
      sc.scrollTop += cr.top - innerHeight * 0.4;
      set({ "cover.bedroom_blinds": covers.offline });
      await settle();
      const n0 = window.CALLS.length;
      await tap(...h.at(room().querySelector('.covrow [data-preset="closed"]')));
      await sleep(400);
      check(
        "an offline chip sends nothing",
        window.CALLS.length === n0,
        JSON.stringify(window.CALLS.slice(n0)),
      );
      set({ "cover.bedroom_blinds": covers.half });
      await settle();
      const want = {
        closed: ["close_cover", undefined],
        open: ["open_cover", undefined],
        half: ["set_cover_position", 50],
      };
      for (const preset of ["closed", "open", "half"]) {
        const k = window.CALLS.length;
        await tap(...h.at(room().querySelector(`.covrow [data-preset="${preset}"]`)));
        await until(() => window.CALLS.length > k, 2000);
        await sleep(700);
        const sent = window.CALLS.slice(k);
        const [service, position] = want[preset];
        check(
          `${preset}: one cover.${service}`,
          sent.length === 1 &&
            sent[0].domain === "cover" &&
            sent[0].service === service &&
            sent[0].data.entity_id === "cover.bedroom_blinds" &&
            sent[0].data.position === position &&
            Object.keys(sent[0].data).length === (position == null ? 1 : 2),
          JSON.stringify(sent),
        );
        check(
          `${preset}: selected after`,
          room().querySelector(`.covrow [data-preset="${preset}"]`)?.getAttribute("aria-pressed") === "true",
        );
        check(`${preset}: no Undo`, !/Undo/.test(root().querySelector(".toast")?.textContent || ""));
      }
      check(
        "nothing ever named the pump",
        !window.CALLS.some((c) => JSON.stringify(c).includes(pumpId)),
        JSON.stringify(window.CALLS.filter((c) => c.domain)),
      );
      const failed = results.filter((c) => !c.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // Scrolling: every main tab and every Plan and Progress page,
  // each reached by the real tab and sub-bar taps after one of the sequences that can leave
  // the page stuck (an interrupted sideways swipe ended by pointercancel, as iOS sends when its
  // own scrolling takes over; a sheet opened and closed; a pull to refresh; a page change in the
  // middle of a fling; the Gym workout sheet used and closed; a past day on Habits; Progress →
  // Gym reached from Gym's Reports row). On each page it scrolls to the end and checks the
  // last element is fully above the bars, that the page is at its true end and can come back to
  // the top, and that nothing is left behind (overflow switched off, an inert scroller, the
  // refresh hold, a live gesture, a transform on the page). Results in window.__scrollChecks
  // ([{ page, after, ok, why, retries }]); data-demo ends "done" or "error:<n> failed". Run it at
  // 375 x 812 and 375 x 667, light and ?dark, ?u=0.85 and ?u=1.5, with ?busy for long pages.
  Object.assign(DEMOS, {
    "scroll-reach": async () => {
      const results = (window.__scrollChecks = []);
      const sc = () => root().querySelector(".scroller");
      const settle = () => sleep(650 * SLOW);
      // A script scroll on iOS WebKit lands in the UI process a moment later, and under load the
      // UI side can write its older position back over it (seen in the simulator, with and without
      // the app's own scroll handling). This check is about layout and leftover state, so each of
      // its scrolls is tried up to three times; `retries` counts the repeats.
      let retries = 0;
      const scrollTo = async (s, top) => {
        for (let i = 0; i < 3; i++) {
          s.scrollTop = top;
          await sleep(300);
          if (Math.abs(s.scrollTop - Math.min(top, s.scrollHeight - s.clientHeight)) <= 1) return;
          retries++;
        }
      };
      const check = async (page, after) => {
        await settle();
        const s = sc();
        const why = [];
        retries = 0;
        await scrollTo(s, s.scrollHeight);
        const secs = [...root().querySelectorAll("#content > [data-sec]")].filter((e) => e.offsetHeight);
        const last = secs[secs.length - 1];
        const lastBottom = last
          ? Math.max(...[last, ...last.querySelectorAll("*")].map((e) => e.getBoundingClientRect().bottom))
          : NaN;
        const bars = [
          root().querySelector(".tabbar"),
          panel.hasAttribute("sub-bar") ? root().querySelector("#subbar") : null,
        ].filter(Boolean);
        const barsTop = Math.min(...bars.map((b) => b.getBoundingClientRect().top));
        if (!(lastBottom <= barsTop + 0.5))
          why.push(
            `last element ends at ${Math.round(lastBottom)}, the bars start at ${Math.round(barsTop)}`,
          );
        if (s.scrollTop + s.clientHeight < s.scrollHeight - 1)
          why.push(`not at the end (${Math.round(s.scrollTop)} of ${s.scrollHeight - s.clientHeight})`);
        if (getComputedStyle(s).overflowY !== "auto")
          why.push(`overflow-y is ${getComputedStyle(s).overflowY}`);
        if (s.inert || s.closest(".app")?.inert) why.push("the scroller is inert");
        if (s.classList.contains("ptr-hold") && after !== "slow refresh")
          why.push("the refresh hold is still on");
        if (panel._gesture) why.push(`gesture ${panel._gesture.kind} still live`);
        if (root().querySelector("#content").style.transform) why.push("#content keeps a transform");
        if (panel._pullTouch || panel._pullLatched) why.push("pull to refresh still thinks a finger is down");
        await scrollTo(s, 0);
        if (s.scrollTop > 1) why.push("can't get back to the top");
        results.push({ page, after, ok: !why.length, why: why.join("; "), retries });
      };
      // The sequences, one before each page in turn.
      const title = () => root().querySelector("#content h1");
      const tricks = {
        "interrupted swipe": async () => {
          const [x, y] = h.at(title(), 0.5, 0.5);
          h.target = title();
          h.down(x + 60, y);
          for (let i = 1; i <= 6; i++) {
            h.move(x + 60 - i * 12, y + i);
            await sleep(16);
          }
          h.cancel(x, y + 6);
          h.target = null;
        },
        "sheet opened and closed": async () => {
          panel._perform("habit-library", {});
          await until(() => root().querySelector("#sheet .sheet-body")?.children.length, 3000);
          await sleep(500 * SLOW);
          panel._closeSheet();
          await sleep(400 * SLOW);
        },
        "pull to refresh": async () => {
          sc().scrollTop = 0;
          await h.pull([10, 25, 45, 65, 80, 92, 98], { hold: 4 });
          await sleep(1600 * SLOW);
        },
        // A fling still running (scroll events) when the next page is tapped.
        fling: async () => {
          const s = sc();
          for (let i = 1; i <= 8; i++) {
            s.scrollTop += 40;
            panel._onScroll(s);
            await sleep(16);
          }
        },
        // The full-height Gym workout sheet (a workout is started on the fake if none is in
        // progress), its exercise list and back, a set logged, then closed.
        "gym workout sheet": async () => {
          // The dashboards read the dashboard's own `gym`; the Gym read starts here.
          panel._gymEnsure();
          await until(() => panel._gymS?.data, 3000);
          if (panel._gymActive()) panel._gymOpenWorkout();
          else await panel._gymStart(panel._gymS.data.day_types?.[0]?.id || null);
          await until(() => root().querySelector("#sheet .gy-flow"), 3000);
          await sleep(400 * SLOW);
          root().querySelector('#sheet [data-action="pick"]')?.click();
          await until(() => root().querySelector("#sheet .gy-exrow"), 3000);
          root().querySelector("#sheet .gy-exrow")?.click();
          await sleep(300 * SLOW);
          root().querySelector('#sheet [data-action="log"]')?.click();
          await sleep(600 * SLOW);
          panel._closeSheet();
          await sleep(400 * SLOW);
        },
      };
      const names = Object.keys(tricks);
      let n = 0;
      const visit = async (page, go) => {
        const after = names[n++ % names.length];
        await tricks[after]();
        await go();
        await check(page, after);
      };
      for (const tab of ["plan", "manage", "progress", "home"]) {
        await visit(tab, () => h.tabTap(tab));
        // Plan's Today page (the old Today tab) from the Today card; Manage's section pages
        // from its rows (back to the overview first by its back button).
        if (tab === "plan")
          await visit("plan:today", async () => {
            root().querySelector('#content .tc-head[data-plan="today"]')?.click() || panel._planGo("today");
            await sleep(700 * SLOW);
          });
        if (tab === "plan")
          await visit("plan (from Today)", async () => {
            root().querySelector('#content [data-act="plan-back"]')?.click() || panel._planGo("dash");
            await sleep(700 * SLOW);
          });
        for (const p of { plan: ["routines", "habits", "tasks", "gym"], progress: ["grades", "food", "gym"] }[
          tab
        ] || [])
          await visit(`${tab}:${p}`, () => h.subTap(p));
        if (tab === "plan") {
          // The wake page, then Habits on a past day (the stepper's previous day).
          await visit("plan:wake", async () => {
            await h.subTap("gym");
            await settle();
            root().querySelector('#content [data-plan="wake"]')?.click() || panel._planGo("wake");
          });
          await visit("plan:habits (past day)", async () => {
            await h.subTap("habits");
            await settle();
            root().querySelector('#content [data-act="day-nav"][data-dir="-1"]')?.click();
            await sleep(800 * SLOW);
          });
          await visit("plan (dashboard)", () => h.tabTap("plan"));
          // Gym's Reports row: Progress → Gym.
          await visit("progress:gym (Reports row)", async () => {
            await h.subTap("gym");
            await settle();
            const sel = '#content [data-act="gym"][data-action="reports"]';
            await until(() => root().querySelector(sel), 3000);
            root().querySelector(sel)?.click();
            await until(
              () => panel._tab === "progress" && root().querySelector('#content [data-gy-part="lifts"]'),
              4000,
            );
            await sleep(900 * SLOW);
          });
          await h.tabTap("plan");
          await settle();
          await h.tabTap("plan");
        }
      }
      // A refresh that takes a while (4 s): while the page is held open under the sticker, the
      // end of a long page must still clear the bars .
      await h.tabTap("plan");
      await settle();
      await h.subTap("habits");
      await settle();
      const lag = window.previewNet.lag;
      window.previewNet.lag = 4000;
      sc().scrollTop = 0;
      h.pull([10, 25, 45, 65, 80, 92, 98], { hold: 4 });
      await sleep(900 * SLOW);
      await check("plan:habits", "slow refresh");
      window.previewNet.lag = lag;
      await sleep(4500 * SLOW);
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  Object.assign(h, {
    title: () => root().querySelector("#content h1"),
    // A sideways page drag of dx (ease-out), from the big title at 60% of the width or `from`.
    async page(dx, { dy = 0, steps = 14, hold = 0, fast = false, from = null } = {}) {
      const t = h.title();
      const r = (from || t).getBoundingClientRect();
      const x0 = from ? r.left + r.width / 2 : innerWidth * 0.6;
      const y0 = r.top + r.height / 2;
      h.target = from || root().elementFromPoint(x0, y0) || t;
      const step = () => sleep(fast ? 16 : 16 * SLOW);
      h.down(x0, y0);
      await step();
      let x = x0,
        y = y0;
      for (let i = 1; i <= steps; i++) {
        const k = 1 - (1 - i / steps) ** 2;
        x = x0 + dx * k;
        y = y0 + dy * k;
        h.move(x, y);
        await step();
      }
      for (let i = 0; i < hold; i++) {
        h.move(x, y);
        await step();
      }
      h.up(x, y);
      h.target = null;
    },
    async tabTap(tab) {
      const el = root().querySelector(`#tabs [data-tab="${tab}"]`);
      const [x, y] = h.at(el);
      h.target = el;
      h.down(x, y);
      await sleep(60);
      h.up(x, y);
      el.click();
      h.target = null;
    },
    async subTap(id) {
      const el = root().querySelector(`#subbar .subtab[data-sub="${id}"]`);
      const [x, y] = h.at(el);
      h.target = el;
      h.down(x, y);
      await sleep(60);
      h.up(x, y);
      el.click();
      h.target = null;
    },
    async find(sel) {
      const el = root().querySelector(`#content ${sel}`);
      if (!el) throw new Error(`nothing for ${sel}`);
      const sc = root().querySelector(".scroller");
      const r = el.getBoundingClientRect();
      if (r.top < 120 || r.bottom > innerHeight - 160) {
        sc.scrollTop += r.top - 160;
        await sleep(400);
      }
      return el;
    },
    async pull(pxs, { hold = 0 } = {}) {
      const sc = root().querySelector(".scroller");
      const kids = [...sc.children];
      const el = h.title();
      const [x, y] = h.at(el);
      const mk = () =>
        typeof Touch === "function"
          ? new Touch({ identifier: 7, target: el, clientX: x, clientY: y })
          : document.createTouch(window, el, 7, x, y, x, y);
      const touch = (type, list) =>
        el.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            composed: true,
            cancelable: true,
            touches: list,
            targetTouches: list,
            changedTouches: [mk()],
          }),
        );
      // (Not the refresh sticker once it is fixed under the status bar: a transform would carry it.)
      const set = (px) => {
        for (const k of kids)
          k.style.transform = px && !k.matches(".ptr.loading") ? `translateY(${px}px)` : "";
        panel._onScroll(px ? { scrollTop: -px } : sc);
      };
      touch("touchstart", [mk()]);
      let px = 0;
      for (const p of pxs) {
        px = p;
        set(px);
        await sleep(32 * SLOW);
      }
      for (let i = 0; i < hold; i++) await sleep(32 * SLOW);
      touch("touchend", []);
      // The page bounces back on its own after the finger lifts (iOS: about 400 ms).
      for (let i = 1; i <= 12; i++) {
        set(Math.round(px * (1 - i / 12) ** 2));
        await sleep(32 * SLOW);
      }
      set(0);
    },
  });
  // The Back Tap link. Use ?light&tab=today. A fake microphone and MediaRecorder stand in
  // for the phone's; /sol?capture=voice opens the chat recording at once and leaves the address,
  // a second link while recording starts nothing, Stop sends the note, a hidden page waits for
  // visible, a typed draft survives, and a refused microphone ends with the mic ready and a
  // toast. Results in window.__capChecks.
  Object.assign(DEMOS, {
    "capture-link": async () => {
      const results = (window.__capChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 200) });
      const mic = window.__fakeMic(false);
      const voices = () => window.CALLS.filter((c) => c.type === "sol_habits/capture_voice").length;
      const before = location.search;
      const link = () => {
        history.replaceState(history.state, "", `${location.pathname}${location.search}&capture=voice`);
        window.dispatchEvent(new Event("location-changed"));
      };
      link();
      await until(() => panel._rec, 2000);
      check("link opens the chat", panel._sheet?.kind === "capture", panel._sheet?.kind);
      check("recording without a tap", panel._rec?.recorder.state === "recording");
      check("link leaves the address, other parameters kept", location.search === before, location.search);
      link();
      await sleep(300);
      check("a second link while recording starts nothing", mic.calls === 1 && panel._rec, mic.calls);
      const sent = voices();
      panel._stopRecording();
      await until(() => voices() > sent, 3000);
      check("Stop sends the note", voices() === sent + 1 && !panel._rec);
      // Discard: the bin beside the bar stops the microphone and sends nothing.
      link();
      await until(() => panel._rec, 2000);
      await until(() => panel.shadowRoot.querySelector(".chat-composer.rec .chat-reccancel"), 2000);
      const bin = panel.shadowRoot.querySelector(".chat-composer.rec .chat-reccancel");
      const binBox = bin?.getBoundingClientRect();
      check(
        "recording shows a discard key",
        bin && binBox.width >= 44 && binBox.height >= 44,
        `${binBox?.width}x${binBox?.height}`,
      );
      const kept = voices();
      bin?.click();
      await until(() => !panel._rec, 2000);
      await sleep(300);
      check("discard sends nothing", voices() === kept && !panel._rec, voices() - kept);
      check(
        "discard: the chat stays open, mic ready",
        panel._sheet?.kind === "capture" &&
          panel.shadowRoot.querySelector(".chat-mic[data-act='voice-start']") &&
          !panel.shadowRoot.querySelector(".chat-composer.rec"),
      );
      check(
        "discard: no local voice note",
        !(panel._chatLocal || []).some((l) => l.kind === "voice" && l.status !== "sent"),
      );
      check("discard: toast", panel._toast === "Recording discarded.", panel._toast);
      // A typed draft in an open chat stays; the recording starts beside it.
      panel._chatDraft = "half a thought";
      link();
      await until(() => panel._rec, 2000);
      check(
        "an open chat keeps its draft",
        panel._sheet?.kind === "capture" && panel._chatDraft === "half a thought",
      );
      panel._closeSheet();
      await until(() => !panel._rec, 2000);
      check("closing the sheet stops it", !panel._rec && !panel._sheet);
      panel._chatDraft = "";
      // Hidden page: waits for visible.
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      const calls = mic.calls;
      link();
      await sleep(300);
      check("hidden page waits", mic.calls === calls && !panel._rec && panel._capLinkPending);
      delete document.visibilityState;
      document.dispatchEvent(new Event("visibilitychange"));
      await until(() => panel._rec, 2000);
      check("records once visible", panel._rec && panel._sheet?.kind === "capture");
      panel._closeSheet();
      await until(() => !panel._rec, 2000);
      await sleep(400);
      // A refused microphone: the chat stays open, mic ready, a toast, nothing stuck.
      mic.refuse = true;
      link();
      await until(() => mic.calls > calls + 1 && !panel._recStarting, 2000);
      await sleep(100);
      check("refused: chat stays open", panel._sheet?.kind === "capture");
      check("refused: nothing stuck", !panel._rec && !panel._recStarting);
      check("refused: toast", panel._toast === "Tap the mic to record.", panel._toast);
      check("refused: address clean", location.search === before, location.search);
      panel._closeSheet();
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // The Sol chat is a popup sheet . Use
  // ?light&busy&tab=home&demo=chat-page. The + button opens a sheet, not a page: no page header,
  // the day ("Today") is its one title, the X shows; "1 from earlier day needs you" is pinned
  // under the day bar (seen on open, over the thread, not in it); Send is a labelled button, off
  // while empty; a send sends the same capture_text, the day bar stays put after it and after
  // scrollIntoView on the newest message and the mic, and the day bar and composer keep their
  // boxes through the send and a data load; a sideways drag on the thread changes the day and
  // leaves the chat open; typed text is a draft: closing leaves at once and the chat opened again
  // from Plan has the draft back in the field. Results in window.__capChecks.
  Object.assign(DEMOS, {
    "chat-page": async () => {
      const results = (window.__capChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 200) });
      const q = (sel) => root().querySelector(sel);
      const box = (sel) => {
        const r = q(sel)?.getBoundingClientRect();
        return r ? [r.left, r.top, r.width, r.height].map(Math.round).join(",") : "none";
      };
      const type = (text) => {
        const f = q("#sheet textarea[name='chat-text']");
        f.value = text;
        f.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      };
      q('[data-act="capture"]').click();
      await until(() => panel._sheet?.kind === "capture" && q("#sheet .chat-thread .chat-item"), 4000);
      await sleep(800);
      check(
        "it is a popup sheet, not a page",
        q("#sheet .sheet")?.dataset.page !== "head" && !q("#sheet .pg-head") && !panel._sheet?.page,
        q("#sheet .sheet")?.dataset.page,
      );
      check(
        "the day is the one title",
        q("#sheet-title")?.textContent === "Today" && root().querySelectorAll("#sheet-title").length === 1,
        q("#sheet-title")?.textContent,
      );
      const x = q("#sheet .sheet-x");
      check("the X shows", x && getComputedStyle(x).display !== "none");
      const head = q("#sheet .chat-head").getBoundingClientRect();
      const headTop = Math.round(head.top);
      const pin = q("#sheet .chat-pin .chat-carry");
      const pr = pin?.getBoundingClientRect();
      check(
        "the earlier-day chip is pinned and seen on open",
        pin && !q("#sheet .chat-pin").hidden && pr.top >= head.bottom && pr.bottom < head.bottom + 120,
        pr ? `${Math.round(pr.top)} under ${Math.round(head.bottom)}` : "none",
      );
      check("the chip is not in the thread", !q("#sheet .chat-thread .chat-carry"));
      const send = q("#sheet .chat-send");
      check(
        "Send is labelled and off while empty",
        send.textContent.trim() === "Send" && send.disabled,
        `${send.textContent.trim()} ${send.disabled}`,
      );
      const before = [
        box("#sheet .chat-head"),
        box("#sheet .chat-composer textarea"),
        box("#sheet .chat-send"),
        box("#sheet .chat-mic"),
      ].join(" | ");
      type("Had oatmeal");
      await sleep(100);
      check("Send is on with text", !q("#sheet .chat-send").disabled);
      const n0 = window.CALLS.length;
      q("#sheet .chat-send").click();
      await until(() => window.CALLS.slice(n0).some((c) => c.type === "sol_habits/capture_text"), 3000);
      const sent = window.CALLS.slice(n0).filter((c) => c.type === "sol_habits/capture_text");
      check(
        "a send sends one capture_text with the text",
        sent.length === 1 && sent[0].text === "Had oatmeal" && sent[0].idempotency_key,
        JSON.stringify(sent),
      );
      await sleep(900);
      const chat = q("#sheet .chat");
      check(
        "nothing overflows the chat after a send",
        chat.scrollHeight <= chat.clientHeight + 1,
        `${chat.scrollHeight} > ${chat.clientHeight}`,
      );
      check(
        "the day bar stays put after a send",
        Math.round(q("#sheet .chat-head").getBoundingClientRect().top) === headTop,
      );
      const items = root().querySelectorAll("#sheet .chat-item");
      items[items.length - 1].scrollIntoView();
      q("#sheet .chat-mic")?.scrollIntoView();
      await sleep(100);
      check(
        "the day bar stays put after scrollIntoView",
        Math.round(q("#sheet .chat-head").getBoundingClientRect().top) === headTop,
        `${q("#sheet .chat-head").getBoundingClientRect().top} vs ${headTop}`,
      );
      await panel._chatRefresh();
      await sleep(300);
      const after = [
        box("#sheet .chat-head"),
        box("#sheet .chat-composer textarea"),
        box("#sheet .chat-send"),
        box("#sheet .chat-mic"),
      ].join(" | ");
      check(
        "day bar and composer keep their boxes through a send and a load",
        after === before,
        `${before} -> ${after}`,
      );
      const today = panel._chatDay();
      await h.hdrag(q("#sheet .chat-thread"), 150, 12, { hold: 2 });
      await sleep(900);
      check(
        "a sideways drag on the thread changes the day, the chat stays",
        panel._sheet?.kind === "capture" && panel._chatDay() !== today,
        panel._chatDay(),
      );
      q("#sheet [data-act='chat-today']")?.click();
      await sleep(400);
      type("half a thought");
      q("#sheet .sheet-x").click();
      await sleep(600);
      check("closing with a typed draft leaves without asking", !panel._sheet, panel._sheet?.kind);
      await goTab("plan");
      await sleep(400);
      panel._openCaptureSheet("inbox");
      await until(() => panel._sheet?.kind === "inbox" && q("#sheet textarea[name='chat-text']"), 3000);
      await sleep(400);
      check("opened from Plan it is the popup too", !panel._sheet?.page && !q("#sheet .pg-head"));
      check(
        "the draft is back in the field",
        q("#sheet textarea[name='chat-text']")?.value === "half a thought",
        q("#sheet textarea[name='chat-text']")?.value,
      );
      type("");
      panel._closeSheet();
      check(
        "food amount far past a serving is held",
        panel._foodAmountProblem(2830, "g", "28") !== "" &&
          panel._foodAmountProblem(30, "g", "28") === "" &&
          panel._foodAmountProblem(300, "g", "28") !== "" &&
          panel._foodAmountProblem(2, "bowl", "1.5") === "" &&
          panel._foodAmountProblem(0, "g", "") !== "",
      );
      const failed = results.filter((r) => !r.ok);
      if (failed.length)
        throw new Error(`${failed.length} failed: ${failed.map((f) => `${f.name} (${f.extra})`).join("; ")}`);
    },
  });
  // On the phone the workout is an overview (a row per lift) and a page per lift with the
  // logger as its bottom band (panel/gym-lift.js). The workout demos reach a lift's page through
  // the overview's row (a click with detail 0, as VoiceOver's, unless the demo taps).
  const GW = {
    q: (sel) => root().querySelector(sel),
    onLift: (id = null) =>
      panel._sheet?.kind === "gym-workout" &&
      panel._sheet.view === "lift" &&
      (!id || panel._sheet.cur === id) &&
      Boolean(root().querySelector("#sheet .gy-lift .gy-lctl")),
    async toList() {
      if (panel._sheet?.view !== "lift") return;
      GW.q('#sheet .gy-lhead [data-action="l-back"]').click();
      await until(() => GW.q("#sheet .gy-ov"), 3000);
      await sleep(350 * SLOW);
    },
    async open(id) {
      if (GW.onLift(id)) return;
      await GW.toList();
      const row = GW.q(`#sheet .gy-lrow[data-action="l-open"][data-ex="${CSS.escape(id)}"]`);
      if (!row) throw new Error(`no overview row for ${id}`);
      row.click();
      await until(() => GW.onLift(id), 3000);
      await sleep(350 * SLOW);
    },
    sets: () => [...root().querySelectorAll("#sheet .gy-lift .gy-lsetg .gy-lset")],
    no: (c) => c?.querySelector(".gy-lsn")?.textContent || "",
    // Where Log set (or Save in its place), Done and Next lift are on the screen: each one's left
    // edge, top and height (Save is narrower than Log set when Delete and Cancel sit beside it).
    pos: () =>
      [
        "#sheet .gy-lctl .gy-dockacts > .btn:first-child",
        "#sheet .gy-lctl .gy-ldone",
        "#sheet .gy-lctl .gy-lnext",
      ]
        .map((sel) => {
          const r = GW.q(sel)?.getBoundingClientRect();
          return r ? [r.left, r.top, r.height].map((v) => Math.round(v * 4) / 4).join(",") : "none";
        })
        .join(" | "),
  };
  // Drop sets. Use
  // ?light&gymactive&tab=plan:gym&demo=gym-drops (and &gymold for an older backend). In the
  // workout in progress, on the lift in the dock: a set, then a lighter one seconds later is its
  // drop from the first frame (the header counts one set before Sol answers, the logger is back
  // on the main set, the rest timer runs, the add names its main set by key); "Not a drop" on
  // the toast makes it a set, the ↘ Drop pill a drop again, and the dock never changes height;
  // deleting the main set takes the drop, Undo brings both back attached; a lighter set after
  // 128 s (the phone's last-set time is moved back) stays a set; offline, a drop queued behind
  // its main set lands attached, and with the main set not sent it lands as a set. With
  // ?gymold: no `features`, so nothing is recognised, no pill, no new field in any message. With
  // ?gymnolog (drop sets, no set log) the steps run in full and Progress → Gym at the end
  // is the "needs a Sol update" card with no controls.
  // Results in window.__gymChecks.
  Object.assign(DEMOS, {
    "gym-drops": async () => {
      const results = (window.__gymChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 200) });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const old = params.has("gymold");
      const net = window.previewNet;
      panel._gymEnsure();
      await until(() => panel._gymS?.data?.active, 4000);
      panel._gymOpenWorkout();
      await until(() => q("#sheet .gy-ov"), 4000);
      await sleep(500);
      // The lift the logger is on, on its own page.
      await GW.open(panel._sheet.cur);
      const ex = panel._sheet.cur;
      const sets = () => (panel._gymActive()?.exercises || []).find((e) => e.exercise.id === ex)?.sets || [];
      const onSol = () =>
        (panel._gymS.data.active.exercises || []).find((e) => e.exercise.id === ex)?.sets || [];
      const count = () => panel._gymActive().set_count;
      // The lift page's own count of today's sets (main sets; a drop counts with its set).
      const header = () => q("#sheet .gy-lsets .eyebrow")?.textContent || "";
      const todayLine = () => {
        const m = solAppMains(sets());
        return `Today · ${m} set${m === 1 ? "" : "s"}`;
      };
      const chips = () => GW.sets();
      const idle = () => until(() => !panel._gymPending().total && !panel._gymFlushing, 6000);
      const adds = () => window.CALLS.filter((c) => c.type === "sol_habits/gym_set_add");
      const updates = () => window.CALLS.filter((c) => c.type === "sol_habits/gym_set_update");
      const dockH = () => Math.round(q("#sheet .gy-dock").getBoundingClientRect().height * 4) / 4;
      const typeW = (v) => {
        const f = q('#sheet [name="gym-w"]');
        f.value = String(v);
        f.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      };
      const log = () => q('#sheet .gy-dock [data-action="log"]').click();
      const step = (d) =>
        qa('#sheet .gy-dock [data-action="w"]')
          .find((b) => Number(b.dataset.d) === d)
          .click();
      const chipOf = (id) => chips().find((c) => c.dataset.set === id);

      check(
        "features",
        old ? !panel._gymDrops() : panel._gymDrops(),
        JSON.stringify(panel._gymS.data.features),
      );
      // ---- Acceptance 2: a set, then a lighter one within 90 seconds.
      const W = (Number(panel._sheet.w) || 100) + 5;
      typeW(W);
      await sleep(100);
      log();
      await idle();
      await sleep(300);
      let n0 = count();
      const main = sets().at(-1);
      const mainKey = adds().at(-1).idempotency_key;
      check(
        "main set logged",
        main && main.weight === W && main.drop_of == null && !String(main.id).startsWith("tmp-"),
        JSON.stringify(main),
      );
      const h0 = dockH();
      const pos0 = GW.pos();
      // Typed, not stepped: a typed value must not come back when the logger returns to the main set.
      typeW(W - 5);
      await sleep(150);
      net.lag = 1500; // Sol answers late: what the first frames show is the phone's own picture
      log();
      await frames();
      const sent = adds().at(-1);
      if (old) {
        check(
          "old backend: the lighter set is an ordinary set",
          count() === n0 + 1 && sets().at(-1).drop_of == null,
          count(),
        );
        check("old backend: no drop_of_key sent", !("drop_of_key" in sent), JSON.stringify(sent));
        check("old backend: no drop toast", panel._toast !== "Logged as a drop", panel._toast);
        net.lag = 120;
        await idle();
        await sleep(300);
        check(
          "old backend: Sol took the set",
          onSol().length === sets().length && !panel._gymPending().failed,
          onSol().length,
        );
        chips().at(-1).click();
        await sleep(300);
        check(
          "old backend: no Drop pill",
          panel._sheet.edit && !q('#sheet .gy-dock [data-action="set-drop"]'),
          panel._sheet.edit,
        );
        check(
          "old backend: no gym message carries a drop field",
          !window.CALLS.some((c) => "drop_of_key" in c || "drop_of" in c),
        );
        q('#sheet .gy-dock [data-action="set-cancel"]').click();
        const failedOld = results.filter((r) => !r.ok);
        if (failedOld.length) throw new Error(`${failedOld.length} failed`);
        return;
      }
      check(
        "the workout counts one set from the first frame, and so does the lift page",
        count() === n0 && header() === todayLine(),
        `${count()} / ${header()} / ${todayLine()}`,
      );
      check(
        "Sol had not answered yet",
        panel._gymPending().total === 1 && onSol().length === sets().length - 1,
        panel._gymPending().total,
      );
      check(
        "sent with drop_of_key naming the main set",
        sent.drop_of_key === mainKey && sent.weight === W - 5,
        JSON.stringify(sent),
      );
      const c2 = chips();
      check(
        "the lift page shows the set with its drop",
        c2.at(-2).dataset.set === main.id &&
          !c2.at(-2).classList.contains("drop") &&
          c2.at(-1).classList.contains("drop") &&
          GW.no(c2.at(-1)) === "↘",
        c2.map((c) => c.textContent).join("|"),
      );
      check(
        "the drop's label",
        /^Drop after set \d+: /.test(c2.at(-1).getAttribute("aria-label")),
        c2.at(-1).getAttribute("aria-label"),
      );
      check(
        "the logger is back on the main set",
        panel._sheet.w === W && q('#sheet [name="gym-w"]').value === String(W),
        `${panel._sheet.w} / ${q('#sheet [name="gym-w"]').value}`,
      );
      check(
        "Log set names the next main set",
        q('#sheet .gy-dock [data-action="log"]').textContent.includes(`Log set ${solAppMains(sets()) + 1}`),
        q('#sheet .gy-dock [data-action="log"]').textContent,
      );
      const rest = panel._gymRestLoad();
      check(
        "the rest timer is running, from the drop",
        q("#sheet .gy-dock [data-gy-rest]") && rest.ex === ex && Date.now() - rest.start < 3000,
        JSON.stringify(rest),
      );
      check(
        "the toast offers Not a drop",
        panel._toast === "Logged as a drop" && q("#toast .toast-act")?.textContent === "Not a drop",
        panel._toast,
      );
      check("the dock kept its height", dockH() === h0, `${h0} -> ${dockH()}`);
      check(
        "Log set, Done and Next lift did not move when the drop was added",
        GW.pos() === pos0,
        `${pos0} -> ${GW.pos()}`,
      );
      net.lag = 120;
      await idle();
      await sleep(300);
      const drop = sets().at(-1);
      check(
        "Sol has it as a drop of that set",
        drop.drop_of === main.id && onSol().at(-1).id === drop.id && panel._gymS.data.active.set_count === n0,
        JSON.stringify(drop),
      );
      // ---- Acceptance 3: Not a drop, then the pill.
      q("#toast .toast-act").click();
      await sleep(50);
      check(
        "Not a drop makes it a set at once",
        count() === n0 + 1 && !chipOf(drop.id).classList.contains("drop"),
        count(),
      );
      await idle();
      await sleep(300);
      check(
        "Sol has it as an ordinary set",
        onSol().find((x) => x.id === drop.id)?.drop_of == null &&
          updates().at(-1).drop_of === null &&
          panel._gymS.data.active.set_count === n0 + 1,
        JSON.stringify(updates().at(-1)),
      );
      check("the logger follows the new last main set", panel._sheet.w === W - 5, panel._sheet.w);
      chipOf(drop.id).click();
      await sleep(300);
      const pill = () => q('#sheet .gy-dock [data-action="set-drop"]');
      check(
        "editing it offers the Drop pill, not pressed",
        pill()?.getAttribute("aria-pressed") === "false" && pill().textContent.trim() === "↘ Drop",
        pill()?.outerHTML,
      );
      const box = pill()?.getBoundingClientRect();
      check(
        "the pill is a full-size target and the dock kept its height",
        box && box.height >= 40 && box.width >= 60 && dockH() === h0,
        `${box?.width}x${box?.height}, dock ${h0} -> ${dockH()}`,
      );
      pill().click();
      await sleep(50);
      check(
        "the pill makes it a drop again at once",
        count() === n0 &&
          chipOf(drop.id).classList.contains("drop") &&
          pill()?.getAttribute("aria-pressed") === "true",
        count(),
      );
      check("still the same dock", dockH() === h0 && panel._sheet.edit === drop.id, dockH());
      check(
        "editing it, Save sits where Log set was; Done and Next lift did not move",
        GW.pos() === pos0,
        `${pos0} -> ${GW.pos()}`,
      );
      await idle();
      await sleep(300);
      check(
        "Sol has it as a drop again",
        onSol().find((x) => x.id === drop.id)?.drop_of === main.id && updates().at(-1).drop_of === main.id,
        JSON.stringify(updates().at(-1)),
      );
      q('#sheet .gy-dock [data-action="set-cancel"]').click();
      await sleep(300);
      // The first set of a lift has no main set before it, and a set with a drop is no drop: no pill.
      chipOf(main.id).click();
      await sleep(300);
      check("no pill on a set that has a drop", panel._sheet.edit === main.id && !pill());
      // ---- Acceptance 5: delete the main set; Undo.
      const del = q('#sheet .gy-dock [data-action="set-del"]');
      check(
        "Delete says the drop goes too",
        /^Delete set \d+ and its drop$/.test(del.getAttribute("aria-label")),
        del.getAttribute("aria-label"),
      );
      const before = sets().length;
      del.click();
      await sleep(50);
      check(
        "both go at once",
        sets().length === before - 2 && count() === n0 - 1,
        `${before} -> ${sets().length}`,
      );
      await idle();
      await until(() => /deleted$/.test(panel._toast || ""), 3000);
      check(
        "Sol removed both",
        onSol().length === before - 2 && /and its drop deleted$/.test(panel._toast || ""),
        panel._toast,
      );
      q("#toast .toast-act").click();
      await sleep(50);
      check(
        "Undo shows both, attached, at once",
        sets().length === before && count() === n0 && sets().at(-1).drop_of === sets().at(-2).id,
        JSON.stringify(
          sets()
            .slice(-2)
            .map((x) => [x.id, x.drop_of]),
        ),
      );
      await idle();
      await sleep(300);
      const back = onSol().slice(-2);
      check(
        "Sol has both again, attached",
        onSol().length === before &&
          back[0].weight === W &&
          back[1].weight === W - 5 &&
          back[1].drop_of === back[0].id &&
          adds().at(-1).drop_of_key === adds().at(-2).idempotency_key,
        JSON.stringify(back),
      );
      // ---- Acceptance 4: lighter, but 128 seconds after the lift's previous set.
      panel._gymRestSave({ ...panel._gymRestLoad(), lastSetAt: Date.now() - 128_000 });
      typeW(W - 10);
      await sleep(100);
      log();
      await sleep(50);
      check(
        "after 128 s it is an ordinary set",
        count() === n0 + 1 &&
          sets().at(-1).drop_of == null &&
          !("drop_of_key" in adds().at(-1)) &&
          panel._toast !== "Logged as a drop",
        `${count()} ${panel._toast}`,
      );
      await idle();
      await sleep(300);
      // An equal or a heavier set within the 90 seconds is an ordinary set.
      log();
      await sleep(50);
      check(
        "equal to the last main set, within 90 s: an ordinary set",
        count() === n0 + 2 &&
          sets().at(-1).drop_of == null &&
          !("drop_of_key" in adds().at(-1)) &&
          !("drop_of" in adds().at(-1)) &&
          panel._toast !== "Logged as a drop",
        `${count()} ${panel._toast}`,
      );
      await idle();
      await sleep(300);
      typeW(W - 5);
      await sleep(100);
      log();
      await sleep(50);
      check(
        "heavier than the last main set, within 90 s: an ordinary set",
        count() === n0 + 3 &&
          sets().at(-1).drop_of == null &&
          !("drop_of_key" in adds().at(-1)) &&
          !("drop_of" in adds().at(-1)) &&
          panel._toast !== "Logged as a drop",
        `${count()} ${panel._toast}`,
      );
      await idle();
      await sleep(300);
      // Delete that set, then Undo: the logger follows the lift's last main set again.
      chips().at(-1).click();
      await sleep(300);
      q('#sheet .gy-dock [data-action="set-del"]').click();
      await idle();
      await until(() => /deleted$/.test(panel._toast || ""), 3000);
      const afterDelete = panel._sheet.w;
      q("#toast .toast-act").click();
      await sleep(300);
      check(
        "Undo of a deleted set: the logger is back on the last main set",
        count() === n0 + 3 &&
          afterDelete === W - 10 &&
          panel._sheet.w === W - 5 &&
          q('#sheet [name="gym-w"]').value === String(W - 5),
        `${panel._sheet.w} / ${q('#sheet [name="gym-w"]').value}`,
      );
      await idle();
      await sleep(300);
      n0 += 2;
      // The app reopened between the main set and its drop: what a reload leaves is the queue and
      // the rest timer in localStorage, and no memory of which key made which set. The drop is
      // drawn attached at once and goes out as ONE add that names the main set by id.
      const lone = sets().at(-1);
      panel._gymSetIds = undefined;
      panel._gymTried = undefined;
      panel._gymQ8 = null;
      panel._gymRestMem = undefined;
      const writes = () => window.CALLS.filter((c) => /gym_set_(add|update|delete)$/.test(c.type)).length;
      const writes0 = writes();
      typeW(W - 15);
      await sleep(100);
      log();
      await sleep(50);
      check(
        "reopened: still one set from the first frame, and the toast",
        count() === n0 + 1 && sets().at(-1).drop_of === lone.id && panel._toast === "Logged as a drop",
        JSON.stringify([count(), sets().at(-1).drop_of, panel._toast]),
      );
      await idle();
      await sleep(300);
      check(
        "reopened: one gym_set_add carrying drop_of, no second write",
        writes() === writes0 + 1 && adds().at(-1).drop_of === lone.id && !("drop_of_key" in adds().at(-1)),
        JSON.stringify([writes() - writes0, adds().at(-1)]),
      );
      check(
        "reopened: Sol has it attached",
        onSol().at(-1).drop_of === lone.id &&
          onSol().at(-1).weight === W - 15 &&
          panel._gymS.data.active.set_count === n0 + 1,
        JSON.stringify(onSol().at(-1)),
      );
      // ---- Acceptance 6: offline. A drop queued behind its main set lands attached.
      net.offline = true;
      typeW(W);
      await sleep(100);
      log();
      await sleep(300);
      step(-5);
      await sleep(150);
      log();
      await sleep(300);
      const queued = sets().slice(-2);
      check(
        "both wait on the phone, drawn as one set",
        panel._gymPending().waiting === 2 &&
          count() === n0 + 2 &&
          queued[1].drop_of === queued[0].id &&
          chips().at(-1).classList.contains("drop") &&
          chips().at(-1).classList.contains("waiting"),
        JSON.stringify(queued.map((x) => [x.id, x.drop_of, x.waiting])),
      );
      net.offline = false;
      panel._gymQueueNext = 0;
      panel._gymFlush();
      await idle();
      await sleep(300);
      const landed = onSol().slice(-2);
      check(
        "back online, the drop lands attached",
        landed[1].drop_of === landed[0].id &&
          landed[1].weight === W - 5 &&
          panel._gymS.data.active.set_count === n0 + 2,
        JSON.stringify(landed),
      );
      // The main set not sent ("Don't send"): its queued drop lands as an ordinary set.
      net.offline = true;
      typeW(W);
      await sleep(100);
      log();
      await sleep(300);
      step(-5);
      await sleep(150);
      log();
      await sleep(300);
      const held = sets().slice(-2);
      chipOf(held[0].id).click();
      await sleep(300);
      q('#sheet .gy-dock [data-action="q-discard"]').click();
      await sleep(300);
      check(
        "main set not sent: its drop is an ordinary set on the phone",
        count() === n0 + 3 &&
          sets().at(-1).drop_of == null &&
          sets().at(-1).weight === W - 5 &&
          panel._gymPending().waiting === 1,
        JSON.stringify(
          sets()
            .slice(-2)
            .map((x) => [x.weight, x.drop_of]),
        ),
      );
      net.offline = false;
      panel._gymQueueNext = 0;
      panel._gymFlush();
      await idle();
      await sleep(300);
      check(
        "and lands as an ordinary set",
        onSol().at(-1).weight === W - 5 &&
          onSol().at(-1).drop_of == null &&
          !("drop_of_key" in adds().at(-1)) &&
          panel._gymS.data.active.set_count === n0 + 3,
        JSON.stringify(onSol().at(-1)),
      );
      check(
        "no set was refused",
        !panel._gymPending().failed && !panel._gymQueue().length,
        panel._gymQueue().length,
      );
      // ---- Progress → Gym: a lift's own drop line under its chart, with the like-for-like change.
      panel._closeSheet();
      await sleep(500);
      panel._gymOpenReports();
      // With the set log, Progress → Gym is Explorer and the drop line sits on the lift page
      // under "To beat next time" (panel/gym-explorer.js), built from the set log.
      await until(() => q("#content .gy-segb, #content .gy-xold"), 5000);
      if (panel._gymHasLog()) {
        const m = panel._gymModel();
        const withDrop = m.lifts.filter((l) => l.dropTrend);
        const lift = withDrop.find((l) => l.dropTrend.prev) || withDrop[0];
        check("Explorer: a lift has drop points from the set log", lift, withDrop.length);
        if (lift) {
          panel._gymXAct({ action: "x-lift", ex: lift.id, list: "lifts" });
          await until(() => q("#sheet .gy-xdrop"), 4000);
          const t = q("#sheet .gy-xdrop")?.textContent.replace(/\s+/g, " ").trim() || "";
          check("Explorer: the lift page shows its Drop line", /^Drop: \S+ × \S+ after \S+ × \S+/.test(t), t);
          check(
            "Explorer: with the change since an earlier drop at the same weights",
            !lift.dropTrend.prev || /, (?:[+−]\d+ reps?|same reps) since \w+ \d+$/.test(t),
            t,
          );
          const beat = q("#sheet .gy-xbeat")?.getBoundingClientRect();
          const line = q("#sheet .gy-xdrop")?.getBoundingClientRect();
          check(
            "Explorer: the line is inside To beat next time",
            beat && line && line.top >= beat.top && line.bottom <= beat.bottom,
            JSON.stringify([beat?.top, line?.top, line?.bottom, beat?.bottom]),
          );
          panel._closeSheet();
        }
        const failedX = results.filter((r) => !r.ok);
        if (failedX.length) throw new Error(`${failedX.length} failed`);
        return;
      }
      // Without the set log, Progress → Gym is one card saying Sol needs an update.
      const oldCard = q("#content .gy-xold");
      check(
        "Progress → Gym without the set log: the update card",
        oldCard && /Gym history needs a Sol update/.test(oldCard.textContent),
        oldCard?.textContent,
      );
      check(
        "Progress → Gym without the set log: no controls, no Explorer, no set log read",
        !q("#content .gy-x button, #content .gy-x [data-act], #content .gy-segb") &&
          !window.CALLS.some((c) => c.type === "sol_habits/gym_set_log"),
      );
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  const solAppMains = (sets) => sets.filter((x) => x.drop_of == null).length;
  // ---- Gym Explorer (agent C block; panel/gym-explorer.js) --------------------------------
  // gym-explorer: Progress → Gym with the set log. Use ?light&gymlong&tab=progress:gym (also
  // ?gymearly, and ?gymold or ?gymnolog for the "needs a Sol update" card). Walks every segment, range,
  // area, sort and records chip, the search (only the list is patched; the field keeps focus),
  // both How to read this sheets, the Sort picker, the muscle page with previous / next through
  // all 19 muscles, a lift from it with previous / next through that muscle's lifts, a history
  // row into the workout sheet and the Back chain back out (lift, muscle), and checks that
  // nothing moved: the segmented control keeps its screen position through every segment and
  // chip change, the step buttons and Back link keep theirs through every step, and the model is
  // the same object all visit. Without set_log it checks the "needs a Sol update" card is
  // drawn instead, with no controls, and that neither gym_set_log nor the old screen's reads
  // (gym_heatmap, gym_reports) were sent. Results in window.__gymChecks.
  Object.assign(DEMOS, {
    "gym-explorer": async () => {
      const results = (window.__gymChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 200) });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r
          ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(",")
          : "none";
      };
      const click = async (sel, ms = 350) => {
        const el = typeof sel === "string" ? q(sel) : sel;
        if (!el) throw new Error(`no ${sel}`);
        el.click();
        await sleep(ms * SLOW);
        return el;
      };
      const sent = (type) => window.CALLS.filter((c) => c.type === `sol_habits/${type}`).length;
      await until(() => q('#content .gy-segb, #content .gy-xold, #content .gy-x [role="alert"]'), 6000);
      // ?failcmd=gym: the gym read failed, so there is no set log to ask about: Plan's
      // "Gym didn't load" with Try again, which reads Gym again and then draws Explorer.
      if (params.get("failcmd") === "gym") {
        const alert = q('#content .gy-x [role="alert"]');
        check(
          "gym read failed: Gym didn't load",
          alert && /Gym didn't load/.test(alert.textContent),
          alert?.textContent,
        );
        check(
          "gym read failed: one control, Try again",
          qa("#content .gy-x button").length === 1 && q('#content .gy-x [data-action="reload"]'),
        );
        check("gym read failed: no set log read", sent("gym_set_log") === 0);
        window.previewNet.fail = [];
        const before = sent("gym");
        await click('#content .gy-x [data-action="reload"]', 300);
        await until(() => q("#content .gy-segb"), 6000);
        check(
          "Try again: Gym read again, then Explorer",
          sent("gym") > before && q("#content .gy-segb"),
          `${before} -> ${sent("gym")}`,
        );
        const failedF = results.filter((r) => !r.ok);
        if (failedF.length) throw new Error(`${failedF.length} failed`);
        return;
      }
      if (!panel._gymHasLog()) {
        const card = q("#content .gy-xold");
        check(
          "without set_log: the update card",
          card &&
            /Gym history needs a Sol update/.test(card.textContent) &&
            card.getAttribute("aria-labelledby") === "gy-xold-t",
          card?.textContent,
        );
        check(
          "without set_log: no controls on the page",
          !q("#content .gy-x button, #content .gy-x [data-act], #content .gy-segb"),
        );
        check("without set_log: no set log read", sent("gym_set_log") === 0, sent("gym_set_log"));
        check(
          "without set_log: no gym_heatmap or gym_reports read for this page",
          sent("gym_heatmap") === 0 && sent("gym_reports") === 0,
          `${sent("gym_heatmap")} ${sent("gym_reports")}`,
        );
        const before = box(card);
        await sleep(1500 * SLOW);
        check(
          "without set_log: the card stays put",
          box(q("#content .gy-xold")) === before,
          `${before} -> ${box(q("#content .gy-xold"))}`,
        );
        const failed0 = results.filter((r) => !r.ok);
        if (failed0.length) throw new Error(`${failed0.length} failed`);
        return;
      }
      const model = panel._gymModel();
      check("one set log read", sent("gym_set_log") === 1, sent("gym_set_log"));
      check(
        "the strip's records equal Records → Recent for this week",
        model.week.records.now ===
          model.records.filter((r) => r.kind !== "reps" && r.date >= model.weekStart).length,
        model.week.records.now,
      );
      const seg = () => box(q("#content .gy-seg"));
      const seg0 = seg();
      // Segments and their chips: the control never moves.
      for (const v of ["lifts", "records", "muscles"]) {
        await click(`#content .gy-segb[data-v="${v}"]`);
        check(
          `segment ${v} drawn`,
          q(`#content .gy-xbody[data-gx-seg="${v}"]`) &&
            q(`#content .gy-segb[data-v="${v}"]`).getAttribute("aria-pressed") === "true",
        );
        check(`segment ${v}: the control did not move`, seg() === seg0, `${seg0} -> ${seg()}`);
      }
      for (const v of ["thisWeek", "avg12", "avg4"]) {
        await click(`#content .gy-pick[data-action="x-range"][data-v="${v}"]`);
        check(
          `range ${v}`,
          q(`#content .gy-pick[data-action="x-range"][data-v="${v}"]`)?.classList.contains("on") &&
            seg() === seg0,
          seg(),
        );
      }
      check(
        "19 muscle rows with an icon each",
        qa("#content .gy-xmrow").length === 19 && qa("#content .gy-xmrow .gy-mi svg").length === 19,
      );
      check(
        "the body's muscles are spoken buttons",
        qa('#content .bm [data-action="x-muscle"][role="button"][aria-label]').length >= 19,
      );
      // Lifts: areas, sort, search.
      await click('#content .gy-segb[data-v="lifts"]');
      const rows = () => qa("#content .gy-xliftrow").length;
      const all = rows();
      check("every lift listed", all === model.lifts.length, `${all}/${model.lifts.length}`);
      // Each muscle icon is drawn once (a <symbol> in one sprite) and rows only
      // reference it, so the Lifts tab stays small and a search keystroke re-parses little.
      const html = q("#content").innerHTML.length;
      check(
        "Lifts tab: under 90 KB of HTML",
        html < 90_000,
        `${html} characters, ${qa("#content *").length} nodes`,
      );
      const sprites = qa(".gy-sprite");
      check(
        "one icon sprite with the 19 symbols, outside the page and sheet",
        sprites.length === 1 &&
          sprites[0].parentNode === root() &&
          sprites[0].querySelectorAll("symbol").length === 19,
        `${sprites.length} sprites`,
      );
      check(
        "rows reference their icon",
        qa("#content .gy-xliftrow .gy-mi use").length === all &&
          qa("#content .gy-xliftrow .gy-mi use").every(
            (u) =>
              root().getElementById?.(u.getAttribute("href").slice(1)) ||
              root().querySelector(u.getAttribute("href")),
          ),
      );
      for (const a of qa('#content .gy-pick[data-action="x-area"]').map((b) => b.dataset.v)) {
        await click(`#content .gy-pick[data-action="x-area"][data-v="${a}"]`);
        const want = a === "all" ? model.lifts.length : model.lifts.filter((l) => l.group === a).length;
        check(`area ${a}`, rows() === want && seg() === seg0, `${rows()}/${want}`);
      }
      await click('#content .gy-pick[data-action="x-area"][data-v="all"]');
      await click("#content .gy-xsort", 500);
      check(
        "Sort picker opens",
        panel._sheet?.kind === "gym-x-sort" && qa('#sheet [role="radio"]').length === 3,
      );
      await click('#sheet [data-action="x-sort"][data-v="gain"]', 600);
      check(
        "Sort: Biggest gain picked and the picker closed",
        !panel._sheet && /Biggest gain/.test(q("#content .gy-xsort")?.textContent || ""),
      );
      const firstUp = model.lifts
        .filter((l) => l.status === "up")
        .sort((a, b) => (b.trendPct ?? -1e9) - (a.trendPct ?? -1e9) || b.sessions - a.sessions)[0];
      if (firstUp)
        check(
          "Biggest gain orders Improving",
          q("#content .gy-xliftrow")?.dataset.ex === firstUp.id,
          `${q("#content .gy-xliftrow")?.dataset.ex} ${JSON.stringify(model.lifts.filter((l) => l.status === "up").map((l) => [l.id.slice(-2), l.trendPct, l.sessions]))}`,
        );
      await click("#content .gy-xsort", 500);
      await click('#sheet [data-action="x-sort"][data-v="logged"]', 600);
      const field = q('#content input[name="gym-xq"]');
      field.focus();
      const name = model.lifts[0].name;
      field.value = name.split(" ")[0].toLowerCase();
      field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      await sleep(200 * SLOW);
      const want = model.lifts.filter((l) => l.name.toLowerCase().includes(field.value)).length;
      check("search filters the list", rows() === want && want < all, `${rows()}/${want}`);
      panel._queueRender(true);
      await sleep(300 * SLOW);
      check(
        "search: a forced render keeps the field and its focus",
        q('#content input[name="gym-xq"]') === field && root().activeElement === field && field.value,
      );
      field.value = "zzzz";
      field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      await sleep(200 * SLOW);
      check(
        "no match says so, with Clear search",
        q("#content .gy-xempty") && q('#content .gy-xempty [data-action="x-clear"]'),
      );
      await click('#content .gy-xempty [data-action="x-clear"]');
      check(
        "Clear search brings every lift back",
        rows() === all && !q('#content input[name="gym-xq"]').value,
      );
      field.blur();
      check("segment lifts: the control did not move", seg() === seg0, seg());
      // Help sheets.
      await click("#content .gy-xtools .gy-xhelp", 500);
      check(
        "How to read this (Lifts)",
        panel._sheet?.kind === "gym-x-help" && /Reading Lifts/.test(q("#sheet h3")?.textContent || ""),
      );
      panel._closeSheet();
      await sleep(600 * SLOW);
      // Records: Bests, Recent, rep records, Show earlier.
      await click('#content .gy-segb[data-v="records"]');
      check(
        "Bests: a row per lift",
        qa("#content .gy-xbestrow").length === model.lifts.length && seg() === seg0,
      );
      await click('#content .gy-pick[data-action="x-rec"][data-v="recent"]');
      const recRows = () => qa("#content .gy-xrecrow").length;
      const r0 = recRows();
      await click("#content .gy-xtoggle");
      check(
        "Rep records too adds rows",
        recRows() >= r0 && q("#content .gy-xtoggle").getAttribute("aria-pressed") === "true",
        `${r0} -> ${recRows()}`,
      );
      if (q("#content .gy-xmore")) {
        const r1 = recRows();
        await click("#content .gy-xmore");
        check("Show earlier adds months", recRows() > r1, `${r1} -> ${recRows()}`);
      }
      check("segment records: the control did not move", seg() === seg0, seg());
      await click('#content .gy-pick[data-action="x-rec"][data-v="bests"]');
      // Muscles → muscle page → step through all 19.
      await click('#content .gy-segb[data-v="muscles"]');
      await click("#content .gy-xhelp", 500);
      check("How to read this (Muscles)", /Reading Muscles/.test(q("#sheet h3")?.textContent || ""));
      panel._closeSheet();
      await sleep(600 * SLOW);
      await click('#content .gy-xmrow[data-m="chest"]', 700);
      // The muscle and lift pages are one full-screen page with the shell's
      // header and a view stack; previous / next sit in a bar pinned to the bottom.
      const backTo = () => q("#sheet .pg-back span")?.textContent;
      check(
        "muscle page opens as a page",
        panel._sheet?.kind === "gym-x-muscle" &&
          q("#sheet .sheet")?.dataset.page === "head" &&
          q("#sheet-title")?.textContent === "Chest" &&
          qa("#sheet-title").length === 1 &&
          backTo() === "Gym" &&
          !q("#sheet .pg-slot button"),
        `${q("#sheet-title")?.textContent} / ${backTo()}`,
      );
      check(
        "muscle page: previous / next in the bottom half",
        q('#sheet .gy-xstepb[data-d="1"]')?.getBoundingClientRect().top > innerHeight / 2 &&
          !q("#sheet .sheet-body [data-act='close']"),
      );
      const next = () => q('#sheet .gy-xstepb[data-d="1"]');
      const prev = () => q('#sheet .gy-xstepb[data-d="-1"]');
      const steps0 = [box(prev()), box(next())].join("|");
      check("the first muscle: previous disabled, not removed", prev()?.disabled && !next()?.disabled);
      const seen = [panel._sheet.id];
      for (let i = 0; i < model.muscleOrder.length - 1; i++) {
        next().click();
        await sleep(160 * SLOW);
        seen.push(panel._sheet.id);
        if ([box(prev()), box(next())].join("|") !== steps0) {
          check(
            `step ${i + 1}: the buttons did not move`,
            false,
            `${steps0} -> ${box(prev())}|${box(next())}`,
          );
          break;
        }
      }
      check(
        `next walks all ${model.muscleOrder.length} muscles in the list's order`,
        seen.join() === model.muscleOrder.join(),
        seen.join(),
      );
      check("the last muscle: next disabled, not removed", next()?.disabled && !prev()?.disabled);
      check(
        "previous / next carry a direction, not an id",
        next().dataset.d === "1" && prev().dataset.d === "-1" && !next().dataset.id && !next().dataset.m,
      );
      for (let i = 0; i < model.muscleOrder.length - 10; i++) {
        prev().click();
        await sleep(100 * SLOW);
      }
      check("previous walks back", panel._sheet.id === model.muscleOrder[9], panel._sheet.id);
      // Triceps → its first lift → step → history → workout → Back → Back.
      const mid = panel._sheet.id;
      await click("#sheet .gy-xliftrow", 800);
      const page = panel._sheet;
      check(
        "lift page from a muscle: the same page, one deeper",
        panel._sheet?.kind === "gym-x-lift" &&
          panel._sheet.stack?.length === 1 &&
          panel._sheet.stack[0].kind === "gym-x-muscle" &&
          backTo() === model.muscleById[mid].name &&
          q("#sheet-title")?.textContent === model.liftById[panel._sheet.id]?.name &&
          qa("#sheet-title").length === 1,
        `${backTo()} / ${q("#sheet-title")?.textContent}`,
      );
      const liftSteps = box(next());
      const n = (panel._sheet.list || []).length;
      check(
        "it steps through that muscle's lifts",
        n >= 2 &&
          n === model.muscleById[mid].lifts.filter((x) => model.liftById[x.id]).length &&
          /^1 of /.test(q("#sheet .gy-xstepn")?.textContent || ""),
        `${n} ${q("#sheet .gy-xstepn")?.textContent}`,
      );
      const id0 = panel._sheet.id;
      next().click();
      await sleep(250 * SLOW);
      check(
        "next lift in place, same buttons, same Back",
        panel._sheet === page &&
          panel._sheet.id === panel._sheet.list[1] &&
          box(next()) === liftSteps &&
          backTo() === model.muscleById[mid].name &&
          q("#sheet-title")?.textContent === model.liftById[panel._sheet.list[1]]?.name,
        `${box(next())}`,
      );
      prev().click();
      await sleep(250 * SLOW);
      check("previous lift", panel._sheet.id === id0);
      const l = model.liftById[id0];
      check(
        "header: the row chip's figure with its span",
        l.status === "new" ||
          q("#sheet .gy-xheadline")?.textContent.replace(/\s+/g, " ").trim().toLowerCase() ===
            l.change.line.toLowerCase(),
        q("#sheet .gy-xheadline")?.textContent,
      );
      check(
        "To beat next time: last time's sets and Best",
        qa("#sheet .gy-xbeat-sets .gy-sc").length === l.toBeat.sets.length &&
          (!l.toBeat.best || /Best/.test(q("#sheet .gy-xbeat-r.best")?.textContent || "")),
      );
      check(
        "the chart has a spoken summary",
        l.points.length < 2 ||
          /sessions? from/.test(q("#sheet .gy-lc-body")?.getAttribute("aria-label") || ""),
      );
      // Metric and range change the chart in place; the card keeps its height.
      const card = () => q("#sheet .gy-xchartcard");
      if (card() && q('#sheet [data-action="x-metric"]')) {
        const h0 = Math.round(card().getBoundingClientRect().height);
        for (const m of ["top", "volume", "e1rm"]) {
          await click(`#sheet [data-action="x-metric"][data-v="${m}"]`, 250);
          check(
            `metric ${m}: the chart card kept its height`,
            Math.round(card().getBoundingClientRect().height) === h0,
            `${h0} -> ${Math.round(card().getBoundingClientRect().height)}`,
          );
        }
        await click('#sheet [data-action="x-lrange"][data-v="12w"]', 250);
        await click('#sheet [data-action="x-lrange"][data-v="all"]', 250);
      }
      const hist = q("#sheet .gy-xhrow");
      const wid = hist.dataset.id;
      await click(hist, 900);
      check(
        "a history row opens the workout as a page over the lift page",
        panel._sheet?.kind === "gym-summary" &&
          panel._sheet.id === wid &&
          panel._sheet.prev === page &&
          q("#sheet .sheet")?.dataset.page === "head" &&
          !q("#sheet .gy-xback"),
      );
      check("the workout page's Back names the lift", backTo() === model.liftById[id0].name, backTo());
      await click("#sheet .pg-back", 700);
      check(
        "Back: the lift page",
        panel._sheet === page &&
          panel._sheet?.kind === "gym-x-lift" &&
          panel._sheet.id === id0 &&
          backTo() === model.muscleById[mid].name,
      );
      await click("#sheet .pg-back", 700);
      check(
        "Back: the muscle page",
        panel._sheet === page &&
          panel._sheet?.kind === "gym-x-muscle" &&
          panel._sheet.id === mid &&
          backTo() === "Gym" &&
          !page.stack.length,
      );
      await click("#sheet .pg-back", 700);
      check("Back: Progress → Gym, the page closed", !panel._sheet && panel._progressView === "gym");
      await sleep(600 * SLOW);
      // A lift from the Lifts tab steps through the list as filtered.
      await click('#content .gy-segb[data-v="lifts"]');
      await click('#content .gy-pick[data-action="x-area"][data-v="arms"]');
      await click("#content .gy-xliftrow", 800);
      const armIds = qa("#content .gy-xliftrow").map((r) => r.dataset.ex);
      check(
        "from Lifts: steps through the filtered list, Back to Lifts",
        JSON.stringify(panel._sheet.list) === JSON.stringify(armIds) && backTo() === "Lifts",
        `${panel._sheet.list?.length}/${armIds.length} ${backTo()}`,
      );
      panel._closeSheet();
      await sleep(600 * SLOW);
      await click('#content .gy-pick[data-action="x-area"][data-v="all"]');
      check("the model stayed the same object all visit", panel._gymModel() === model);
      check("no second set log read", sent("gym_set_log") === 1, sent("gym_set_log"));
      check(
        "only reads were sent",
        !window.CALLS.some((c) =>
          /gym_(set_add|set_update|set_delete|start|finish|workout_update)/.test(c.type || ""),
        ),
      );
      // 44 px targets on the screen.
      await click('#content .gy-segb[data-v="muscles"]');
      const small = qa("#content .gy-x button")
        .filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width && r.height < 43.5;
        })
        .map((b) => `${b.className}:${Math.round(b.getBoundingClientRect().height)}`);
      check("touch targets are 44 px", !small.length, small.slice(0, 4).join(" "));
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // gym-abductors: hip abductors are a muscle of their own. With ?gymlong&tab=progress:gym:
  // Explorer's Muscles list has an Abductors row right after Adductors, with its own icon (a
  // symbol in the sprite whose filled shape is not the glutes' or the adductors'); the body
  // figure has an Abductors button; the row opens the Abductors page, which lists the Hip
  // abduction machine, and its lift page shows the Abductors icon. With ?gymactive&tab=plan:gym:
  // the add-your-own form offers Abductors as a chip and on the body picture, and a tap and a
  // second tap make it primary then secondary. Results in window.__gymChecks.
  Object.assign(DEMOS, {
    "gym-abductors": async () => {
      const results = (window.__gymChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 200) });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const click = async (sel, ms = 350) => {
        const el = typeof sel === "string" ? q(sel) : sel;
        if (!el) throw new Error(`no ${sel}`);
        el.click();
        await sleep(ms * SLOW);
        return el;
      };
      const area = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? r.width * r.height : 0;
      };
      if (params.has("gymactive")) {
        panel._gymEnsure();
        await until(() => panel._gymS?.data?.active, 4000);
        panel._gymOpenWorkout();
        await until(() => q("#sheet .gy-ov"), 4000);
        await sleep(500 * SLOW);
        await click('#sheet [data-act="gym"][data-action="pick"]', 600);
        await click('#sheet [data-act="gym"][data-action="custom"]', 600);
        const chip = () => q('#sheet .gy-mchip[data-m="abductors"]');
        check(
          "the form offers an Abductors chip",
          chip() && chip().textContent.trim().startsWith("Abductors"),
          chip()?.textContent,
        );
        const order = qa("#sheet .gy-mchip").map((b) => b.dataset.m);
        check(
          "Abductors sits after Adductors",
          order.indexOf("abductors") === order.indexOf("adductors") + 1,
          order.join(),
        );
        const fig = q('#sheet .gy-pickbody [data-action="pick-muscle"][data-m="abductors"]');
        check("the body picture has an Abductors shape to tap", fig && area(fig) > 0, area(fig));
        await click(chip(), 300);
        check(
          "one tap: primary",
          panel._sheet?.pick?.load?.abductors === "p" && chip().classList.contains("pri"),
          JSON.stringify(panel._sheet?.pick?.load),
        );
        await click(chip(), 300);
        check(
          "two taps: secondary",
          panel._sheet?.pick?.load?.abductors === "s" && chip().classList.contains("sec"),
          JSON.stringify(panel._sheet?.pick?.load),
        );
        check(
          "the caption names it",
          /Abductors/.test(q("#sheet .gy-pickbody .gy-cap")?.textContent || ""),
          q("#sheet .gy-pickbody .gy-cap")?.textContent,
        );
        const failedP = results.filter((r) => !r.ok);
        if (failedP.length) throw new Error(`${failedP.length} failed`);
        return;
      }
      await until(() => q('#content .gy-segb[data-v="muscles"]'), 6000);
      await click('#content .gy-segb[data-v="muscles"]');
      const rows = qa("#content .gy-xmrow").map((b) => b.dataset.m);
      check(
        "Muscles lists Abductors after Adductors",
        rows.indexOf("abductors") > 0 && rows.indexOf("abductors") === rows.indexOf("adductors") + 1,
        rows.join(),
      );
      const row = q('#content .gy-xmrow[data-m="abductors"]');
      check(
        "the row is named Abductors",
        /Abductors/.test(row?.querySelector(".title")?.textContent || ""),
        row?.textContent,
      );
      check("the row has its own icon", row?.querySelector('.gy-mi:not(.none) use[href="#gyi-abductors"]'));
      const target = (id) => root().querySelector(`symbol#gyi-${id} g.t`)?.innerHTML || "";
      check("the icon fills a shape", /<path/.test(target("abductors")), target("abductors").slice(0, 80));
      check(
        "the icon is not the glutes' or the adductors'",
        target("abductors") !== target("glutes") && target("abductors") !== target("adductors"),
      );
      const fig = q('#content .bm [data-action="x-muscle"][data-m="abductors"]');
      check(
        "the body figure has an Abductors button",
        fig && fig.getAttribute("role") === "button" && area(fig) > 0,
        fig?.getAttribute("aria-label"),
      );
      await click(row, 700);
      check(
        "the Abductors page opens",
        panel._sheet?.kind === "gym-x-muscle" &&
          panel._sheet.id === "abductors" &&
          /Abductors/.test(q("#sheet h3")?.textContent || ""),
        q("#sheet h3")?.textContent,
      );
      const lift = qa("#sheet .gy-xliftrow").find((b) => /Hip abduction machine/.test(b.textContent));
      check("it lists the Hip abduction machine", lift);
      if (lift) {
        await click(lift, 800);
        check(
          "its lift page shows the Abductors icon",
          panel._sheet?.kind === "gym-x-lift" && q('#sheet .gy-xlhead use[href="#gyi-abductors"]'),
          q("#sheet .gy-xlhead")?.innerHTML.slice(0, 120),
        );
      }
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // gym-chart-drag: the lift chart's drag recogniser (panel/gym-explorer.js _gymXWire) under the
  // app's gesture rules. Use ?light&gymlong&tab=progress:gym. On a lift page: a sideways drag
  // takes the lock ("gym-chart") and moves the read-out with no render; the sheet does not move
  // and the Progress page does not swipe; a forced render mid-drag waits (the chart is not
  // replaced) and runs at the lift; pointercancel, a hidden page and the watchdog end it and put
  // the pick back; a vertical-first move gives the lock back without picking; a press in the left
  // 20 px is not taken; a tap picks. Results in window.__gestureChecks.
  Object.assign(DEMOS, {
    "gym-chart-drag": async () => {
      const results = (window.__gestureChecks = []);
      const check = (cause, ok, why = "") =>
        results.push({ kind: "gym-chart", cause, ok: Boolean(ok), why: String(why).slice(0, 200) });
      const q = (sel) => root().querySelector(sel);
      await until(() => q("#content .gy-segb"), 6000);
      const model = panel._gymModel();
      const lift = model.lifts.find((l) => l.points.length >= 6);
      panel._gymXAct({ action: "x-lift", ex: lift.id, list: "lifts" });
      await until(() => q("#sheet .gy-lc-plot"), 4000);
      await sleep(700 * SLOW);
      const plot = () => q("#sheet .gy-lc-plot");
      const selI = () =>
        [...plot().querySelectorAll(".gy-dot")].findIndex((d) => d.classList.contains("sel"));
      const readOut = () => q("#sheet .gy-ro-v")?.textContent;
      const sheetEl = () => q("#sheet .sheet");
      let pid = 600;
      const hide = () => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
        delete document.visibilityState;
        document.dispatchEvent(new Event("visibilitychange"));
      };
      // A drag from 85% of the plot to `to` of its width, `dy` down; the finger stays down.
      const begin = async (to = 0.2, dy = 0, from = 0.85) => {
        h.pid = ++pid;
        const el = plot();
        h.target = el;
        const r = el.getBoundingClientRect();
        const x0 = r.left + r.width * from,
          y0 = r.top + r.height * 0.5;
        h.down(x0, y0);
        await sleep(30);
        let x = x0,
          y = y0;
        for (let i = 1; i <= 10; i++) {
          x = x0 + (r.width * (to - from) * i) / 10;
          y = y0 + (dy * i) / 10;
          h.move(x, y);
          await sleep(30);
        }
        return { x, y, el };
      };
      const sheetMoved = () =>
        Boolean(sheetEl()?.style.transform) || sheetEl()?.classList.contains("dragging");
      const pageMoved = () => Boolean(q("#content").style.transform) || panel._progressView !== "gym";
      // 1. A drag picks along the way, with no render.
      const sel0 = selI(),
        ro0 = readOut();
      let d = await begin(0.2);
      check(
        "drag: lock taken",
        panel._gesture?.kind === "gym-chart" && !panel._gesture.held,
        panel._gesture?.kind,
      );
      check("drag: the read-out follows", selI() !== sel0 && readOut() !== ro0, `${sel0} -> ${selI()}`);
      check("drag: the sheet and the page did not move", !sheetMoved() && !pageMoved());
      h.up(d.x, d.y);
      await sleep(200);
      check("drag: released at the lift", !panel._gesture && panel._sheet?.kind === "gym-x-lift");
      check(
        "the chart is left alone by the page's back swipe",
        plot().closest("[data-noswipe]") && q("#sheet .sheet")?.dataset.page === "head",
      );
      // A rightward drag on the chart picks; it is never the page's Back.
      d = await begin(0.9, 0, 0.3);
      check(
        "rightward drag: the chart's, not Back",
        panel._gesture?.kind === "gym-chart" &&
          !sheetEl()?.classList.contains("dragging") &&
          !sheetEl()?.style.transform,
      );
      h.up(d.x, d.y);
      await sleep(300);
      check("rightward drag: still on the lift page", panel._sheet?.kind === "gym-x-lift" && !panel._gesture);
      const kept = selI();
      panel._queueRender(true);
      await sleep(300);
      check("drag: the pick survives a later draw", selI() === kept, `${kept} -> ${selI()}`);
      // 2. A forced render mid-drag waits.
      d = await begin(0.5);
      const el = plot();
      panel._queueRender(true);
      await sleep(300);
      check(
        "forced render: the chart was not replaced under the finger",
        el.isConnected && panel._gesture?.kind === "gym-chart",
      );
      h.up(d.x, d.y);
      await sleep(300);
      check("forced render: it ran at the lift", !panel._pendingRender && !panel._gesture);
      // 3. pointercancel, a hidden page, the watchdog: the pick goes back.
      for (const cause of ["pointercancel", "hidden", "watchdog"]) {
        const before = selI();
        d = await begin(before > 3 ? 0.05 : 0.95, 0, before > 3 ? 0.6 : 0.4);
        const live = panel._gesture?.kind === "gym-chart";
        if (cause === "pointercancel") h.cancel(d.x, d.y);
        if (cause === "hidden") hide();
        if (cause === "watchdog") await sleep(4300);
        await sleep(300);
        check(
          cause,
          live && !panel._gesture && selI() === before,
          `live=${live} lock=${panel._gesture?.kind} ${before} -> ${selI()}`,
        );
        h.up(d.x, d.y);
        await sleep(100);
      }
      // 4. Vertical first: a scroll, not a pick.
      const vBefore = selI();
      d = await begin(0.78, 120);
      check(
        "vertical-first: the lock given back, nothing picked",
        !panel._gesture && selI() === vBefore,
        `${panel._gesture?.kind} ${vBefore} -> ${selI()}`,
      );
      h.up(d.x, d.y);
      await sleep(100);
      // 5. The left 20 px are the edge swipe's.
      h.pid = ++pid;
      h.target = plot();
      const pr = plot().getBoundingClientRect();
      if (pr.left < 20) {
        h.down(10, pr.top + 20);
        check("left 20 px not taken", !panel._gesture);
        h.up(10, pr.top + 20);
      } else check("left 20 px not taken (the plot starts past them)", true);
      // 6. A tap picks the session under it.
      h.pid = ++pid;
      h.target = plot();
      h.down(pr.left + 2, pr.top + pr.height / 2);
      h.up(pr.left + 2, pr.top + pr.height / 2);
      await sleep(100);
      check("tap picks the nearest session", selI() === 0 && !panel._gesture, selI());
      // 6b. A second finger: it leaves the running drag alone, and lifting both
      // gives the lock back at once with the pick where the drag left it (never orphaned until the
      // watchdog, whose reset would put back the earlier pick).
      {
        d = await begin(0.15);
        const live = panel._gesture?.kind === "gym-chart";
        const picked = selI();
        const second = (type, x, y) =>
          q("#content").dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              composed: true,
              cancelable: true,
              pointerId: 999,
              pointerType: "touch",
              isPrimary: false,
              clientX: x,
              clientY: y,
              button: 0,
              buttons: type === "pointerup" ? 0 : 1,
            }),
          );
        second("pointerdown", 200, 400);
        await sleep(60);
        check(
          "second finger: the drag keeps going",
          live && panel._gesture?.kind === "gym-chart" && selI() === picked,
          `${panel._gesture?.kind}`,
        );
        second("pointerup", 200, 400);
        await sleep(40);
        h.up(d.x, d.y);
        await sleep(150);
        check(
          "second finger: lifting both gives the lock back at once",
          !panel._gesture && !panel._pendingRender,
          panel._gesture?.kind,
        );
        await sleep(4300);
        check(
          "second finger: the pick stays where the drag left it",
          selI() === picked,
          `${picked} -> ${selI()}`,
        );
      }
      // 7. The next drag goes live again.
      d = await begin(0.6);
      check("next drag goes live", panel._gesture?.kind === "gym-chart");
      h.up(d.x, d.y);
      await sleep(200);
      check(
        "no command sent",
        !window.CALLS.some((c) =>
          /gym_(set_add|set_update|set_delete|start|finish|workout_update)/.test(c.type || ""),
        ),
      );
      h.pid = 41;
      h.target = null;
      panel._closeSheet();
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // gym-explorer-first: the first frames of Progress → Gym on a fresh visit
  // with nothing read yet and every answer late (?lag). One neutral loading card (no
  // controls) until the gym read (and, with set_log, the set log) has answered, then Explorer;
  // without set_log (?gymold, ?gymnolog) the loading card, then the "needs a Sol update" card,
  // neither with a control, and no set log read. Between any two frames no control of the first
  // sits where the next has a control, so a tap in flight can't land on something it didn't aim
  // at. Results in window.__gymChecks.
  Object.assign(DEMOS, {
    "gym-explorer-first": async () => {
      const results = (window.__gymChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 200) });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const withLog = !params.has("gymold") && !params.has("gymnolog");
      await goTab("today");
      await sleep(600);
      // A fresh start: nothing of Gym read yet.
      Object.assign(panel, { _gymS: null, _gymLogS: null, _gymLogV: null, _gymRep: null });
      window.previewNet.lag = 700;
      const frames = []; // [{ kind, controls }]
      const kindNow = () =>
        q("#content .gy-x .gy-segb")
          ? "explorer"
          : q("#content .gy-x .gy-xold")
            ? "x-old"
            : q("#content .gy-x .gy-xload")
              ? "x-loading"
              : q("#content .gy-x")
                ? "x-other"
                : q("#content .gy-reports")
                  ? "old-screen"
                  : "none";
      const controls = () =>
        qa("#content button, #content [data-act]")
          .filter((b) => b.closest("[data-sec]")?.dataset.sec !== "head")
          .map((b) => b.getBoundingClientRect())
          .filter((b) => b.width && b.height);
      const look = () => {
        const k = kindNow();
        if (frames[frames.length - 1]?.kind !== k)
          frames.push({
            kind: k,
            controls: controls(),
            top: Math.round(q("#content .gy-x")?.getBoundingClientRect().top ?? -1),
          });
      };
      const mo = new MutationObserver(look);
      mo.observe(root(), { childList: true, subtree: true });
      panel._setTab("progress", { sub: "gym" });
      look();
      for (let i = 0; i < 80; i++) {
        await sleep(50);
        look();
      }
      mo.disconnect();
      window.previewNet.lag = 0;
      const seq = frames.map((f) => f.kind).filter((k) => k !== "none");
      check("the first Gym frame is the loading card", seq[0] === "x-loading", seq.join(" > "));
      if (!withLog) {
        check("the loading card, then the update card", seq.join(">") === "x-loading>x-old", seq.join(" > "));
        check(
          "no control in either frame",
          frames.filter((f) => f.kind !== "none").every((f) => !f.controls.length),
          frames.map((f) => `${f.kind}:${f.controls.length}`).join(" "),
        );
        check("no set log read", !window.CALLS.some((c) => c.type === "sol_habits/gym_set_log"));
      } else {
        check("the loading card, then Explorer", seq.join(">") === "x-loading>explorer", seq.join(" > "));
        check(
          "the loading card has no control",
          frames.filter((f) => f.kind === "x-loading").every((f) => !f.controls.length),
        );
      }
      {
        const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const real = frames.filter((f) => f.kind !== "none");
        for (let i = 1; i < real.length; i++) {
          const clash = real[i - 1].controls.filter((a) => real[i].controls.some((b) => hit(a, b)));
          check(
            `${real[i - 1].kind} > ${real[i].kind}: no control lands on a control of the next frame`,
            !clash.length,
            `${real[i - 1].controls.length} controls, ${clash.length} overlap`,
          );
          check(
            `${real[i - 1].kind} > ${real[i].kind}: the page starts at the same place`,
            real[i].top === real[i - 1].top && real[i].top > 0,
            `${real[i - 1].top} -> ${real[i].top}`,
          );
        }
      }
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // ---- end of the Gym Explorer block ------------------------------------------------
  // ---- Numbers to beat in the workout view (panel/gym-workout.js, "Numbers to
  // beat"). Use ?light&gymactive&tab=plan:gym&demo=gym-beat, and with &gymold or &gymnolog for a
  // backend without the set log (the view without numbers to beat). On the Push workout in
  // progress (Chest dip 4 sets, Incline dumbbell press 1 set, last time 3 × 60 × 10 each): the
  // "To beat" row with last time's date (never today's), the target on the logger's lift, a set
  // below (down), a new best (a trophy from the first frame, still there once Sol's records
  // say so), its drop (no mark, never a target), more sets than last time (the target stays on
  // the last one), a set beaten by reps on the other lift, editing a set and a drop (the target
  // and the logger line follow), the dock's and the header's heights never changing, no read on
  // the logging path, a new set log or catalog mid-visit changing nothing drawn, the waiting
  // state (adopted when untouched, "Reopen" once touched), the finished-workout sheet's
  // "Against last time" with the tally's count, and a past workout compared with the one before
  // it. Results in window.__gymChecks.
  Object.assign(DEMOS, {
    "gym-beat": async () => {
      const results = (window.__gymChecks = []);
      // A failed check carries the dock's and the header's parts (height and text of each) and
      // the font state, now and when the first heights were taken, so a height change is named.
      let diag = () => "";
      const check = (name, ok, extra = "") =>
        results.push({
          name,
          ok: Boolean(ok),
          extra: `${String(extra).slice(0, 240)}${ok ? "" : ` || ${diag()}`}`.slice(0, 1600),
        });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const noLog = params.has("gymold") || params.has("gymnolog");
      const net = window.previewNet;
      panel._gymEnsure();
      await until(() => panel._gymS?.data?.active, 4000);
      if (!noLog) await until(() => panel._gymLogS?.data, 4000);
      panel._gymOpenWorkout();
      await until(() => q("#sheet .gy-ov"), 4000);
      await sleep(500);
      // Each lift on its own page; the logger is the page's band.
      await GW.open(panel._sheet.cur);
      const idle = () => until(() => !panel._gymPending().total && !panel._gymFlushing, 6000);
      const field = (n, v) => {
        const f = q(`#sheet [name="${n}"]`);
        f.value = String(v);
        f.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      };
      const logSet = async (w, r, { wait = true } = {}) => {
        field("gym-w", w);
        field("gym-r", r);
        await sleep(80);
        q('#sheet .gy-dock [data-action="log"]').click();
        await frames();
        if (wait) {
          await idle();
          await sleep(300);
        }
      };
      const entry = (name) =>
        panel._gymEntries(panel._gymActive()).find((e) => e.exercise.name.startsWith(name));
      // A lift is read on its own page (opened from the overview when it is not the one shown).
      const pickLift = async (name) => {
        await GW.open(entry(name).exercise.id);
      };
      const card = (name) => (GW.onLift(entry(name).exercise.id) ? q("#sheet .gy-lift") : null);
      const chipsOf = (name) => [...(card(name)?.querySelectorAll(".gy-lsetg .gy-lset") || [])];
      const markOf = (c) => c?.querySelector(".gy-mk")?.classList[1] || null;
      const marks = (name) =>
        chipsOf(name)
          .map((c) => `${GW.no(c)}:${markOf(c) || "-"}`)
          .join(" ");
      const targetNo = (name) =>
        [...(card(name)?.querySelectorAll(".gy-lbeat .gy-lastset:not(.drop)") || [])].findIndex((c) =>
          c.classList.contains("gy-target"),
        ) + 1;
      // The tally is the overview's: read there, then back on the lift page that was shown.
      const tallyAt = async () => {
        const back = panel._sheet.view === "lift" ? panel._sheet.cur : null;
        await GW.toList();
        const t = q("#sheet .gy-tally")?.textContent || "";
        if (back) await GW.open(back);
        return t;
      };
      const marksOn = async (name) => {
        await pickLift(name);
        return marks(name);
      };
      const h = (sel) => Math.round((q(sel)?.getBoundingClientRect().height || 0) * 4) / 4;
      const dockH = () => h("#sheet .gy-dock");
      // The lift page's header (the overview's counts and tally are checked there).
      const headH = () => h("#sheet .gy-pghead");
      const dockLine = () =>
        q("#sheet .gy-dockline span[aria-hidden]")?.textContent ||
        q("#sheet .gy-dockline")?.textContent ||
        "";
      const tally = () => q("#sheet .gy-tally")?.textContent || "";
      void tally;
      const reads = () =>
        window.CALLS.filter(
          (c) => c.type === "sol_habits/gym_set_log" || c.type === "sol_habits/gym_exercises",
        ).length;
      const today = panel._gymToday();
      const short = (iso) => panel._gymShort(iso);
      const D0 = dockH();
      const H0 = headH();
      const parts = () =>
        [...(q("#sheet .gy-dock")?.children || [])]
          .map(
            (c) =>
              `${c.className.split(" ")[0]}:${c.getBoundingClientRect().height}:${c.textContent.replace(/\s+/g, " ").trim().slice(0, 28)}`,
          )
          .join(" | ") + ` || head ${h("#sheet .gy-pghead")} fonts ${document.fonts.status} w ${innerWidth}`;
      const P0 = parts();
      diag = () => `D0 ${D0} H0 ${H0} at open [${P0}] now ${dockH()}/${headH()} [${parts()}]`;
      const reads0 = reads();
      await pickLift("Incline");
      if (noLog) {
        // ---- No set log.
        check(
          "no set log: the visit draws no numbers to beat",
          panel._gymBeatV?.mode === "off",
          panel._gymBeatV?.mode,
        );
        check(
          "no set log: no logger line, no target, no marks on the lift page",
          !q("#sheet .gy-beatln:not(:has(ha-icon[icon='mdi:weight-lifter']))") &&
            !q("#sheet .gy-target") &&
            !q("#sheet .gy-mk") &&
            !q("#sheet .gy-tobeat"),
        );
        check(
          "no set log: the logger says only the set's number",
          /^Set \d+$/.test(q("#sheet .gy-lctlh")?.textContent.trim() || ""),
          q("#sheet .gy-lctlh")?.textContent,
        );
        check(
          "no set log: the row still reads Last time",
          /^Last time/.test(card("Incline").querySelector(".gy-prevl")?.textContent || ""),
          card("Incline").querySelector(".gy-prevl")?.textContent,
        );
        await logSet(55, 10);
        await logSet(65, 10);
        check("no set log: the dock kept its height while logging", dockH() === D0, `${D0} -> ${dockH()}`);
        check("no set log: still no marks", !q("#sheet .gy-mk"));
        check(
          "no set log: no gym_set_log read",
          !window.CALLS.some((c) => c.type === "sol_habits/gym_set_log"),
        );
        await GW.toList();
        check(
          "no set log: the overview has no tally and no marks",
          !q("#sheet .gy-tally") && !q("#sheet .gy-mk") && q("#sheet .gy-ov"),
        );
        q("#sheet .gy-topfin").click();
        await until(() => panel._sheet?.kind === "gym-summary" && q("#sheet .gy-wstats"), 6000);
        await sleep(300);
        check(
          "no set log: the finished sheet has no Against last time",
          !q("#sheet .gy-vs") && !/Against last time/.test(q("#sheet").textContent),
        );
        panel._closeSheet();
        const failedOff = results.filter((r) => !r.ok);
        if (failedOff.length) throw new Error(`${failedOff.length} failed`);
        return;
      }
      const log0 = panel._gymLogS.data;
      const inc = panel._gymBeatLast(panel._gymBeatV, entry("Incline").exercise.id).last;
      check(
        "opened with the set log: one source for the visit",
        panel._gymBeatV?.mode === "log" && panel._gymBeatV.log === log0,
        panel._gymBeatV?.mode,
      );
      // On the lift page To beat is the card with the user's records: "To beat" over the date.
      const beatLabel = (c) => {
        const l = c.querySelector(".gy-lrlab");
        return l
          ? `${l.querySelector("b").textContent} (${l.querySelector("small").textContent})`
          : c.querySelector(".gy-prevl")?.textContent;
      };
      check(
        "To beat: last time's date is the last finished workout's, never today's",
        inc && inc.date !== today && beatLabel(card("Incline")) === `To beat (${short(inc.date)})`,
        `${inc?.date} / ${beatLabel(card("Incline"))}`,
      );
      check(
        "To beat: last time's sets as chips",
        card("Incline").querySelectorAll(".gy-lbeat .gy-lastset").length === inc.sets.length,
        inc.sets.length,
      );
      check(
        "the target: set 2 against last time's set 2, and the logger says so",
        targetNo("Incline") === 2 && dockLine() === `Set 2 · to beat ${GY_SET(inc.mains[1])}`,
        `${targetNo("Incline")} / ${dockLine()}`,
      );
      // The target is the badge on one of last time's chips: one on the lift page; none on the
      // overview, whose Now row names the same set in words.
      const tgtChip = q("#sheet .gy-lift .gy-lastset.gy-target");
      check(
        "one target badge on the lift page, on the chip of the next set",
        qa("#sheet .gy-lift .gy-tgt").length === 1 &&
          qa("#sheet .gy-lift .gy-target").length === 1 &&
          tgtChip?.querySelector(".gy-tgt"),
        qa("#sheet .gy-lift .gy-tgt").length,
      );
      const tgtText = (tgtChip?.textContent || "").replace(/\s+/g, "");
      const tgtN = targetNo("Incline");
      const t0 = await tallyAt();
      check(
        "before: the tally counts the lifts started that have a last time",
        t0 === "Beat last time on 0 of 2 lifts so far",
        t0,
      );
      check(
        "the overview has no target badge",
        !q("#sheet .gy-ov .gy-tgt") && !q("#sheet .gy-ov .gy-target"),
      );
      // tallyAt read the overview and went back; read the Now row there too.
      await GW.toList();
      const nowRow = q("#sheet .gy-lrow.now");
      const nowLine = (nowRow?.querySelector(".gy-lline")?.textContent || "").replace(/\s+/g, "");
      check(
        "the Now row is that lift's and names the same set as the badge",
        nowRow?.dataset.ex === entry("Incline").exercise.id &&
          tgtText &&
          nowLine.includes(`set${tgtN}tobeat${tgtText}`),
        `${nowRow?.dataset.ex} ${nowLine} / set ${tgtN} ${tgtText}`,
      );
      await GW.open(entry("Incline").exercise.id);
      const mDip = await marksOn("Chest dip");
      const mInc = await marksOn("Incline");
      check(
        "each logged set already carries its mark",
        mDip === "1:same 2:same 3:same 4:same" && mInc === "1:same",
        `${mDip} | ${mInc}`,
      );
      check(
        "the marked chip says it",
        /^Set 1: 60 pounds for 10, same as last time's 60 pounds for 10\. Edit$/.test(
          chipsOf("Incline")[0].getAttribute("aria-label"),
        ),
        chipsOf("Incline")[0].getAttribute("aria-label"),
      );
      // ---- A set below last time, then a new best seen from the first frame (Sol answers late).
      await logSet(55, 10);
      check(
        "below: a down mark; the target moves to set 3",
        marks("Incline") === "1:same 2:down" &&
          targetNo("Incline") === 3 &&
          dockLine() === `Set 3 · to beat ${GY_SET(inc.mains[2])}`,
        `${marks("Incline")} / ${dockLine()}`,
      );
      net.lag = 1500;
      await logSet(65, 10, { wait: false });
      const pendingChip = chipsOf("Incline").at(-1);
      check(
        "new best: the trophy is in the chip from its first frame, before Sol answers",
        pendingChip.classList.contains("pending") && markOf(pendingChip) === "trophy",
        pendingChip.outerHTML.slice(0, 200),
      );
      check(
        "the dock and the header kept their heights",
        dockH() === D0 && headH() === H0,
        `${D0} -> ${dockH()} / ${H0} -> ${headH()}`,
      );
      const t1 = await tallyAt();
      check("new best: the tally counts it at once", t1 === "Beat last time on 1 of 2 lifts so far", t1);
      net.lag = 120;
      await idle();
      await sleep(300);
      const best = panel
        ._gymActive()
        .exercises.find((e) => e.exercise.name.startsWith("Incline"))
        .sets.at(-1);
      check(
        "new best: Sol's records name it, and the trophy stays",
        (panel._gymS.data.active.records || []).some((r) => r.set_id === best.id && r.kind === "e1rm") &&
          markOf(chipsOf("Incline").at(-1)) === "trophy",
        JSON.stringify(panel._gymS.data.active.records),
      );
      // ---- Its drop: no mark, never a target; the logger still points at set 4.
      await logSet(45, 12);
      const dropChip = chipsOf("Incline").at(-1);
      check(
        "a drop: drawn as a drop with no mark",
        dropChip.classList.contains("drop") && !markOf(dropChip),
        dropChip.outerHTML.slice(0, 160),
      );
      check(
        "a drop: the logger still points at the next set",
        dockLine() === `Set 4 · to beat ${GY_SET(inc.mains.at(-1))}` && targetNo("Incline") === 3,
        dockLine(),
      );
      // ---- More sets than last time: the target stays on last time's last set.
      panel._gymRestSave({ ...panel._gymRestLoad(), lastSetAt: Date.now() - 128_000 });
      await logSet(60, 10);
      check(
        "more sets than last time: compared with last time's last set",
        marks("Incline") === "1:same 2:down 3:trophy ↘:- 4:same" &&
          targetNo("Incline") === 3 &&
          dockLine() === `Set 5 · to beat ${GY_SET(inc.mains.at(-1))}`,
        `${marks("Incline")} / ${dockLine()}`,
      );
      // ---- The other lift: beaten by reps at the same (body) weight.
      await pickLift("Chest dip");
      await logSet(0, 14);
      check("beaten by reps: an up mark", marks("Chest dip").endsWith("5:up"), marks("Chest dip"));
      const t2 = await tallyAt();
      check("the tally: both lifts beat last time", t2 === "Beat last time on 2 of 2 lifts so far", t2);
      check("no read on the logging path", reads() === reads0, `${reads0} -> ${reads()}`);
      check(
        "the dock and the header never changed height",
        dockH() === D0 && headH() === H0,
        `${D0} -> ${dockH()} / ${H0} -> ${headH()}`,
      );
      // ---- Editing: the target and the logger line follow the set being edited.
      await pickLift("Incline");
      chipsOf("Incline")[1].click();
      await sleep(300);
      check(
        "editing set 2: its own number to beat",
        panel._sheet.edit &&
          targetNo("Incline") === 2 &&
          dockLine() === `Set 2 · to beat ${GY_SET(inc.mains[1])}` &&
          dockH() === D0,
        `${targetNo("Incline")} / ${dockLine()} / ${dockH()} / ${P0} / ${parts()}`,
      );
      chipsOf("Incline")
        .find((c) => c.classList.contains("drop"))
        .click();
      await sleep(300);
      check(
        "editing a drop: no target, and the logger says a drop is not compared",
        targetNo("Incline") === 0 && dockLine() === "A drop is not compared with last time" && dockH() === D0,
        `${targetNo("Incline")} / ${dockLine()} / ${dockH()}`,
      );
      q('#sheet .gy-dock [data-action="set-cancel"]').click();
      await sleep(300);
      // ---- The "To beat" row never re-wraps when the target moves or goes. At
      // text size 1, 1.25 and 1.5 (and the page widths run-demos gives each variant), the target
      // is moved through every place (editing set 1, 2 and 3, past the end, editing a drop: none)
      // and the row's height and every chip's place in the card must stay exactly the same.
      const rowShape = () => {
        const c = card("Incline");
        const top = c.querySelector(".gy-lbeat").getBoundingClientRect();
        const row = c.querySelector(".gy-tobeat");
        const box = (el) => {
          const r = el.getBoundingClientRect();
          return `${Math.round((r.left - top.left) * 4) / 4},${Math.round((r.top - top.top) * 4) / 4},${Math.round(r.width * 4) / 4}`;
        };
        return `${Math.round(row.getBoundingClientRect().height * 4) / 4}|${[...row.querySelectorAll(".gy-lastset")].map(box).join(" ")}|${[...c.querySelectorAll(".gy-lsetg .gy-lset")].map(box).join(" ")}`;
      };
      const uNow = Number(panel.style.getPropertyValue("--u")) || 1;
      for (const u of [1, 1.25, 1.5]) {
        panel._setTextScale(u);
        await frames();
        await sleep(250);
        const seen = [];
        const at = async (what, tap) => {
          if (tap) tap();
          await sleep(300);
          seen.push([what, targetNo("Incline"), rowShape()]);
        };
        await at("next set", null);
        for (const k of [0, 1, 2]) await at(`editing set ${k + 1}`, () => chipsOf("Incline")[k].click());
        await at("editing the drop", () =>
          chipsOf("Incline")
            .find((c) => c.classList.contains("drop"))
            .click(),
        );
        await at("editing set 4", () => chipsOf("Incline").at(-1).click());
        await at("cancelled", () => q('#sheet .gy-dock [data-action="set-cancel"]').click());
        const moved = seen.filter((x) => x[2] !== seen[0][2]);
        check(
          `text ${u}, ${innerWidth} wide: the target went through 1, 2, 3 and none`,
          seen.map((x) => x[1]).join("") === "3123033",
          seen.map((x) => `${x[0]}=${x[1]}`).join(" "),
        );
        check(
          `text ${u}, ${innerWidth} wide: nothing in the To beat row or the chips moved`,
          !moved.length,
          moved.map((x) => `${x[0]}: ${x[2]} (was ${seen[0][2]})`).join(" ; "),
        );
      }
      panel._setTextScale(uNow);
      await frames();
      await sleep(250);
      // ---- A new set log or catalog mid-visit changes nothing drawn.
      const drawn = () =>
        ["#sheet .gy-lhero", "#sheet .gy-lbeat", "#sheet .gy-lsetg"]
          .map((sel) => q(sel)?.innerHTML || "")
          .join("||");
      const before = [drawn(), dockLine(), await tallyAt()];
      panel._gymLogS.data = { workouts: [], exercises: {}, bests: {} };
      panel._gymCatalogEnsure(true);
      await sleep(600);
      panel._queueRender(true);
      await sleep(300);
      check(
        "a later set log or catalog read changes nothing drawn",
        drawn() === before[0] && dockLine() === before[1] && (await tallyAt()) === before[2],
      );
      panel._gymLogS.data = log0;
      // ---- The waiting state: the log on its way when the sheet opens.
      const waitOpen = async () => {
        panel._closeSheet();
        await sleep(600);
        panel._gymLogS = { ...panel._gymLogS, data: null, loading: true, promise: new Promise(() => {}) };
        panel._gymOpenWorkout();
        await until(() => q("#sheet .gy-tally"), 4000);
        await sleep(300);
      };
      const incId = entry("Incline").exercise.id;
      const land = async () => {
        Object.assign(panel._gymLogS, { data: log0, loading: false });
        panel._queueRender(true);
        await sleep(400);
      };
      await waitOpen();
      const tw = tally();
      await GW.open(incId);
      check(
        "waiting: plain rows, and both lines say it is loading, at the same heights",
        panel._gymBeatV.mode === "wait" &&
          tw === "Loading last time" &&
          dockLine() === "Last time is loading" &&
          !q("#sheet .gy-mk") &&
          dockH() === D0 &&
          headH() === H0,
        `${tw} / ${dockLine()} / ${dockH()}`,
      );
      await land();
      check(
        "waiting: the log landing before any touch is used",
        panel._gymBeatV.mode === "log" && q("#sheet .gy-mk") && /^Beat last time/.test(await tallyAt()),
        `${panel._gymBeatV.mode}`,
      );
      await waitOpen();
      q("#sheet .gy-wohead").dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          composed: true,
          pointerId: 9,
          pointerType: "touch",
        }),
      );
      q("#sheet .gy-wohead").dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, composed: true, pointerId: 9, pointerType: "touch" }),
      );
      await land();
      const tl = tally();
      await GW.open(incId);
      check(
        "waiting: after a touch it is not switched in under the finger",
        panel._gymBeatV.mode === "wait" &&
          !q("#sheet .gy-mk") &&
          tl === "Reopen to see the numbers to beat" &&
          dockH() === D0,
        `${panel._gymBeatV.mode} / ${tl}`,
      );
      panel._gymOpenWorkout();
      await sleep(400);
      check(
        "reopened: the numbers are back",
        panel._gymBeatV.mode === "log" && q("#sheet .gy-mk"),
        panel._gymBeatV.mode,
      );
      // ---- One side at a time against a one-side last time. Last time (the newest finished
      // workout in the held set log) gets a lift done L10 R9 and L10 R10 at 30 lb; a new visit
      // picks it up.
      const wid = panel._gymActive().id;
      const inWo = new Set(panel._gymEntries(panel._gymActive()).map((x) => x.exercise.id));
      // A lift with no history of its own, so its sets are compared with the sides only, never a best.
      const side =
        panel
          ._gymCatalog()
          .find((x) => !x.archived && !inWo.has(x.id) && !x.last && x.equipment === "dumbbell") ||
        panel._gymCatalog().find((x) => !x.archived && !inWo.has(x.id) && !x.last);
      const sideSet = (id, l, r) => ({
        id,
        exercise_id: side.id,
        position: 90,
        weight: 30,
        reps: Math.min(l, r),
        reps_left: l,
        reps_right: r,
        drop_of: null,
      });
      log0.workouts[0].sets.push(sideSet("side-a", 10, 9), sideSet("side-b", 10, 10));
      panel._gymAddPick(wid, side);
      panel._gymOpenWorkout();
      await sleep(300);
      await GW.open(side.id);
      const sideCard = () => (GW.onLift(side.id) ? q("#sheet .gy-lift") : null);
      const sideChips = () => [...(sideCard()?.querySelectorAll(".gy-lsetg .gy-lset") || [])];
      check(
        "one side: last time's sides as the target, and in the logger line",
        sideCard().querySelector(".gy-target")?.textContent === "30×L10 R9" &&
          dockLine() === "Set 1 · to beat 30 × L10 R9",
        `${sideCard().querySelector(".gy-target")?.textContent} / ${dockLine()}`,
      );
      q('#sheet .gy-dock [data-action="sides"]').click();
      await sleep(300);
      const DS = dockH();
      const logSides = async (w, l, r) => {
        field("gym-w", w);
        field("gym-rl", l);
        field("gym-rr", r);
        await sleep(80);
        q('#sheet .gy-dock [data-action="log"]').click();
        await frames();
      };
      await logSides(30, 10, 10);
      check(
        "one side: L10 R10 against L10 R9 is up, and says so",
        markOf(sideChips()[0]) === "up" &&
          /^Set 1: 30 pounds for 10 left, 10 right, beat last time's 30 pounds for 10 left, 9 right/.test(
            sideChips()[0].getAttribute("aria-label"),
          ),
        sideChips()[0].getAttribute("aria-label"),
      );
      await idle();
      await sleep(300);
      panel._gymRestSave({ ...panel._gymRestLoad(), lastSetAt: Date.now() - 128_000 });
      await logSides(30, 9, 10);
      await idle();
      await sleep(300);
      check(
        "one side: the weaker side decides (L9 R10 against L10 R10 is down)",
        markOf(sideChips()[1]) === "down" &&
          /below last time's 30 pounds for 10 left, 10 right/.test(
            sideChips()[1].getAttribute("aria-label"),
          ) &&
          dockH() === DS,
        `${sideChips()[1].getAttribute("aria-label")} / ${DS} -> ${dockH()}`,
      );
      // ---- A set Sol refuses: it keeps its mark, says it couldn't be sent, and the refusal takes
      // the logger line's place when the set is opened (the dock keeps its height).
      const tallyBefore = await tallyAt();
      const realSend = panel._send;
      let refuse = true;
      panel._send = function (msg, ...rest) {
        if (refuse && msg.type === "sol_habits/gym_set_add") {
          refuse = false;
          return Promise.reject({ code: "invalid_format", message: "Invalid weight for the set" });
        }
        return realSend.call(this, msg, ...rest);
      };
      panel._gymRestSave({ ...panel._gymRestLoad(), lastSetAt: Date.now() - 128_000 });
      await logSides(35, 10, 10);
      await until(() => sideChips().at(-1)?.classList.contains("failed"), 5000);
      await sleep(300);
      const bad = sideChips().at(-1);
      check(
        "refused: the chip keeps its mark and says it couldn't be sent",
        bad.classList.contains("failed") &&
          markOf(bad) === "up" &&
          /beat last time's 30 pounds for 10 left, 10 right, couldn't be sent\. Change or don't send$/.test(
            bad.getAttribute("aria-label"),
          ),
        `${markOf(bad)} / ${bad.getAttribute("aria-label")}`,
      );
      const tallyAfter = await tallyAt();
      check(
        "refused: the tally leaves it out",
        tallyAfter === tallyBefore,
        `${tallyBefore} -> ${tallyAfter}`,
      );
      sideChips().at(-1).click();
      await sleep(300);
      check(
        "refused: opened, Sol's reason takes the logger line's place; the dock keeps its height",
        q("#sheet .gy-dockerr")?.textContent.trim().length > 0 && !q("#sheet .gy-qerr") && dockH() === DS,
        `${q("#sheet .gy-dockerr")?.textContent} / ${DS} -> ${dockH()}`,
      );
      q('#sheet .gy-dock [data-action="q-discard"]').click();
      await sleep(400);
      delete panel._send;
      check(
        "refused: Don't send removes it",
        !sideChips().some((c) => c.classList.contains("failed")) && !panel._gymPending().failed,
        panel._gymPending().failed,
      );
      q('#sheet .gy-dock [data-action="sides"]').click();
      await sleep(200);
      // ---- Finish: Against last time, with the tally's count.
      const lastTally = await tallyAt();
      await GW.toList();
      q("#sheet .gy-topfin").click();
      await until(() => panel._sheet?.kind === "gym-summary" && q("#sheet .gy-vs"), 6000);
      await sleep(300);
      const rows = qa("#sheet .gy-vs .row");
      const rowMark = (name) =>
        rows.find((r) => r.querySelector(".title").textContent.startsWith(name))?.querySelector(".gy-mk");
      check(
        "finished: Against last time, with the tally's count",
        /Beat last time on 2 of 3 lifts\.$/.test(q("#sheet .gy-vshead")?.textContent || "") &&
          lastTally === "Beat last time on 2 of 3 lifts so far",
        `${q("#sheet .gy-vshead")?.textContent} / ${lastTally}`,
      );
      check(
        "finished: each lift's mark, spoken",
        rowMark("Incline")?.classList.contains("trophy") &&
          rowMark("Chest dip")?.classList.contains("up") &&
          rowMark("Chest dip").getAttribute("aria-label") === "Beat last time",
        rows.map((r) => r.textContent).join(" | "),
      );
      check(
        "finished: both best sets with last time's date",
        /Today 65 × 10 · last time 60 × 10 on /.test(
          rows.find((r) => r.textContent.includes("Incline"))?.textContent || "",
        ),
        rows.map((r) => r.textContent).join(" | "),
      );
      check(
        "finished: the block sits above the records",
        q("#sheet .gy-vs").compareDocumentPosition(q("#sheet .gy-sumrec")) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
      panel._closeSheet();
      await sleep(600);
      // ---- A past workout: compared with the workout before it, not the newest one.
      const done = log0.workouts.filter((w) => w.sets.some((s) => s.exercise_id === entry0(log0, "Incline")));
      const past = done[0];
      const before2 = done.find((w) => w.started_at < past.started_at);
      panel._gymOpenPast(past.id);
      await until(() => q("#sheet .gy-vs"), 6000);
      await sleep(300);
      const pastRow =
        qa("#sheet .gy-vs .row").find((r) => r.textContent.includes("Incline"))?.textContent || "";
      check(
        "a past workout: compared with the one before it",
        before2 && pastRow.endsWith(`on ${short(before2.habit_day)}`) && before2.habit_day !== past.habit_day,
        `${pastRow} / ${before2?.habit_day} / ${past.habit_day}`,
      );
      panel._closeSheet();
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // "180 × 6" as the workout view prints a set (GY.setOf), for the gym-beat checks.
  const GY_SET = (x) =>
    `${Number(x.weight) > 0 ? x.weight : "BW"} × ${x.reps_left != null && x.reps_right != null ? `L${x.reps_left} R${x.reps_right}` : x.reps}`;
  const entry0 = (log, name) => Object.values(log.exercises).find((e) => e.name.startsWith(name))?.id;
  // ---- end of agent D's block.
  // ---- The workout on the phone as an overview and a page per lift (panel/gym-lift.js),
  // with the page's guarantees (the workout as a page, lifts marked done). Use
  // ---- The P1 edit of a set on its way, the logger's limits, the
  // pages around the workout. Results in window.__gymChecks. Clicks are VoiceOver's (detail 0).
  // gym-edit-sending: a set logged offline, opened in the logger and changed
  // (+5) while the queue sends it. Before the fix Save sent gym_set_update with the "tmp-" id
  // (refused for ever), or, once the set had landed, quietly became "Log set n" and logged a
  // second set. Now the change lands on that set by its real id, and nothing else is added.
  Object.assign(DEMOS, {
    "gym-edit-sending": async () => {
      const results = (window.__gymChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 200) });
      const q = (sel) => root().querySelector(sel);
      const net = window.previewNet;
      panel._gymEnsure();
      await until(() => panel._gymS?.data?.active, 4000);
      panel._gymOpenWorkout();
      await until(() => q("#sheet .gy-ov"), 4000);
      await sleep(500);
      await GW.open(panel._sheet.cur);
      const adds = () => window.CALLS.filter((c) => c.type === "sol_habits/gym_set_add");
      const updates = () => window.CALLS.filter((c) => c.type === "sol_habits/gym_set_update");
      const idle = () =>
        until(() => !panel._gymPending().total && !panel._gymFlushing && !panel._busy.size, 8000);
      const primary = () => q("#sheet .gy-lctl .gy-dockacts > .btn:first-child");
      const entry = () => panel._gymQueue()[0];
      for (const phase of ["sending", "landed"]) {
        const a0 = adds().length;
        const u0 = updates().length;
        net.offline = true;
        q('#sheet .gy-lctl [data-action="log"]').click();
        await until(() => entry()?.state === "waiting", 4000);
        await sleep(200);
        const key = entry()?.key;
        const chip = q(`#sheet .gy-lset[data-set="tmp-${CSS.escape(key || "")}"]`);
        check(`${phase}: the waiting set is drawn`, chip, key);
        chip?.click();
        await until(() => panel._sheet.edit === `tmp-${key}`, 2000);
        const w0 = Number(panel._sheet.w) || 0;
        check(
          `${phase}: the logger shows the set's weight`,
          Number(q('#sheet .gy-lctl [name="gym-w"]')?.value) === w0,
          `${q('#sheet .gy-lctl [name="gym-w"]')?.value} vs ${w0}`,
        );
        [...root().querySelectorAll('#sheet .gy-lctl [data-action="w"]')]
          .find((b) => Number(b.dataset.d) === 5)
          ?.click();
        await sleep(150);
        check(`${phase}: +5 in the logger`, Number(panel._sheet.w) === w0 + 5, `${w0} -> ${panel._sheet.w}`);
        net.lag = phase === "sending" ? 1500 : 200;
        net.offline = false;
        panel._gymFlush();
        if (phase === "sending") {
          await until(() => entry()?.state === "sending", 3000);
          await sleep(150);
          check(
            "sending: Save goes through the queue, never set-save with a tmp id",
            primary()?.dataset.action === "q-save",
            primary()?.outerHTML.slice(0, 160),
          );
          primary()?.click();
        } else {
          await until(() => !panel._gymQueue().length, 4000);
          await sleep(300);
          check(
            "landed: the editor moved to the set's real id",
            panel._sheet.edit && !String(panel._sheet.edit).startsWith("tmp-"),
            panel._sheet.edit,
          );
          check(
            "landed: the button still says Save, not Log set",
            /^Save/.test(primary()?.textContent.trim() || "") && primary()?.dataset.action === "set-save",
            primary()?.textContent,
          );
          primary()?.click();
        }
        await idle();
        await sleep(300);
        const ups = updates().slice(u0);
        check(
          `${phase}: no write with a tmp id`,
          !window.CALLS.some((c) => String(c.set_id || "").startsWith("tmp-")),
          JSON.stringify(ups),
        );
        check(`${phase}: one set added, not two`, adds().length === a0 + 1, adds().length - a0);
        check(
          `${phase}: the change sent once, to the set's real id, with the new weight`,
          ups.length === 1 && ups[0].weight === w0 + 5 && !String(ups[0].set_id).startsWith("tmp-"),
          JSON.stringify(ups),
        );
        check(`${phase}: the logger is back to logging`, !panel._sheet.edit, panel._sheet.edit);
        net.lag = 120;
      }
      // The logger's limits: a typed 181850 is refused with its reason, never capped and logged.
      const a1 = adds().length;
      const f = q('#sheet .gy-lctl [name="gym-w"]');
      f.value = "181850";
      f.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      check("181850: the field is marked", f.getAttribute("aria-invalid") === "true");
      q('#sheet .gy-lctl [data-action="log"]').click();
      await sleep(400);
      check("181850: nothing logged", adds().length === a1, adds().length - a1);
      check(
        "181850: the reason is on screen",
        /can't be right/.test(q("#toast")?.textContent || "") && !q("#toast").hidden,
        q("#toast")?.textContent,
      );
      f.value = "185";
      f.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      check("185: the mark goes", !f.hasAttribute("aria-invalid"));
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // Edit days, All workouts and a past workout as pages; the summary's Reopen; the
  // workout's sub-views under the sticky header; Add your own keeps its name; Finish a moment
  // after the start asks; the start cards keep their order through a finish.
  Object.assign(DEMOS, {
    "gym-pages": async () => {
      const results = (window.__gymChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 200) });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const click = async (el, wait = 500) => {
        if (!el) throw new Error("nothing to click");
        el.click();
        await sleep(wait);
      };
      const head = () => ({
        page: q("#sheet .sheet")?.dataset.page,
        back: q("#sheet .pg-back span")?.textContent,
        title: q("#sheet-title")?.textContent,
        n: qa("#sheet-title").length,
        act: q("#sheet .pg-act")?.textContent || "",
      });
      const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? [r.left, r.top, r.width, r.height].map(Math.round).join(",") : "none";
      };
      panel._gymEnsure();
      await until(() => panel._gymS?.data?.active, 4000);
      await until(() => q("#content .gy-days"), 4000);
      const startOrder = () =>
        qa('#content .gy-days [data-action="start"]')
          .map((b) => b.dataset.day)
          .join(",");
      const order0 = startOrder();
      // Edit days.
      await click(q('#content [data-action="days"]'), 700);
      let h = head();
      check(
        "Edit days: a page",
        h.page === "head" && h.back === "Gym" && h.title === "Edit days" && h.n === 1 && h.act === "Save",
        JSON.stringify(h),
      );
      check("Edit days: Save off until something changed", q("#sheet .pg-act")?.disabled === true);
      const saveBox = box(q("#sheet .pg-act"));
      await click(q('#sheet [data-action="dd-rot"]'));
      check(
        "Edit days: Save on after a change, same box",
        q("#sheet .pg-act")?.disabled === false && box(q("#sheet .pg-act")) === saveBox,
        box(q("#sheet .pg-act")),
      );
      await click(q("#sheet .pg-back"));
      check(
        "Edit days: Back with a change asks first",
        panel._sheet?.kind === "confirm" && /Discard/.test(panel._sheet.title || ""),
        panel._sheet?.kind,
      );
      await click(
        q('#sheet [data-act="confirm-no"]') ||
          [...qa("#sheet button")].find((b) => /Keep editing/.test(b.textContent)),
      );
      check(
        "Edit days: Keep editing returns to the page",
        panel._sheet?.kind === "gym-days" && panel._sheet.dirty,
      );
      panel._sheet.dirty = false;
      await click(q("#sheet .pg-back"), 700);
      check("Edit days: Back returns to Gym", !panel._sheet && panel._planView === "gym");
      // All workouts and a past workout from it.
      await click(q('#content [data-action="history"]'), 900);
      h = head();
      check(
        "All workouts: a page",
        h.page === "head" && h.back === "Gym" && h.title === "All workouts" && h.n === 1 && !h.act,
        JSON.stringify(h),
      );
      await until(() => q('#sheet [data-action="past"]'), 4000);
      const row = q('#sheet [data-action="past"]');
      const name = row.dataset.name;
      await click(row, 900);
      await until(() => q('#sheet [data-action="sum-delete"]'), 4000);
      h = head();
      check(
        "Past workout: a view of the page",
        panel._sheet.kind === "gym-history" &&
          panel._sheet.view === "past" &&
          h.back === "All workouts" &&
          h.title === name &&
          h.n === 1,
        JSON.stringify(h),
      );
      const del = q('#sheet [data-action="sum-delete"]');
      const reo = q('#sheet [data-action="sum-reopen"]');
      check(
        "Past workout: Delete is last, not pinned",
        del &&
          !del.closest(".actions")?.nextElementSibling &&
          getComputedStyle(del.closest(".actions")).position === "static",
      );
      check(
        "Past workout: Reopen quiet and far above Delete",
        reo &&
          !reo.classList.contains("primary") &&
          del.getBoundingClientRect().top - reo.getBoundingClientRect().bottom > 24,
      );
      check(
        "Past workout: no Close, no title in the body",
        !q('#sheet .sheet-body [data-act="close"]') && !q("#sheet .sheet-body #sheet-title"),
      );
      await click(q("#sheet .pg-back"), 700);
      check(
        "Past workout: Back returns to All workouts",
        panel._sheet?.kind === "gym-history" &&
          panel._sheet.view === "list" &&
          head().title === "All workouts",
      );
      await click(q("#sheet .pg-back"), 700);
      check("All workouts: Back returns to Gym", !panel._sheet);
      // A past workout from Recent: "‹ Gym".
      await click(q('#content [data-action="past"]'), 900);
      h = head();
      check(
        "Recent: a past workout is a page",
        panel._sheet?.kind === "gym-summary" && h.page === "head" && h.back === "Gym" && h.n === 1,
        JSON.stringify(h),
      );
      await click(q("#sheet .pg-back"), 700);
      check("Recent: Back returns to Gym", !panel._sheet);
      // The workout: sub-views under the sticky header.
      panel._gymOpenWorkout();
      await until(() => q("#sheet .gy-ov"), 4000);
      await sleep(400);
      check(
        "Overview: one primary Finish",
        qa("#sheet .gy-ov .btn.primary").filter((b) => /Finish/.test(b.textContent)).length === 0 &&
          q("#sheet .gy-topfin"),
        qa("#sheet .gy-ov .btn.primary")
          .map((b) => b.textContent.trim())
          .join("|"),
      );
      await click(q('#sheet .gy-ov [data-action="pick"][data-area=""]'), 600);
      const sub = () => q("#sheet .gy-subhead");
      check(
        "Picker: the sticky header",
        sub() &&
          getComputedStyle(sub()).position === "sticky" &&
          q("#sheet .gy-subhead #sheet-title") &&
          qa("#sheet-title").length === 1,
      );
      await click(q('#sheet [data-action="custom"]'), 600);
      check(
        "Add your own: Save in the header",
        q('#sheet .gy-subhead button[type="submit"][form="gy-custom-form"]'),
      );
      const nf = q('#sheet [name="gym-cname"]');
      nf.value = "Landmine press";
      nf.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      await click(q("#sheet .gy-subhead .gy-pgback"), 600);
      check("Add your own: Back goes to Exercises without asking", panel._sheet.view === "pick");
      await click(q('#sheet [data-action="custom"]'), 600);
      check(
        "Add your own: the typed name is still there",
        q('#sheet [name="gym-cname"]')?.value === "Landmine press",
        q('#sheet [name="gym-cname"]')?.value,
      );
      await click(q("#sheet .gy-subhead .gy-pgback"), 600);
      await click(q("#sheet .gy-subhead .gy-pgback"), 600);
      check("Picker: Back returns to the overview", panel._sheet.view === "log");
      await click(q("#sheet .gy-daychip"), 600);
      check(
        "Change day: the sticky header",
        panel._sheet.view === "day" &&
          sub() &&
          q("#sheet .gy-subhead #sheet-title")?.textContent === "Change day",
      );
      await click(q("#sheet .gy-subhead .gy-pgback"), 600);
      // Finish a moment after the start asks; Keep sends nothing.
      const active = panel._gymS.data.active;
      const started = active.started_at;
      active.started_at = new Date(Date.now() - 30_000).toISOString();
      const fin0 = window.CALLS.filter((c) => c.finish).length;
      await click(q("#sheet .gy-topfin"), 600);
      check(
        "Finish right after the start asks",
        panel._sheet.view === "ask" && /Finish already/.test(q("#sheet-title")?.textContent || ""),
        q("#sheet-title")?.textContent,
      );
      await click(
        [...qa('#sheet [data-action="w-back"]')].find((b) => /Keep/.test(b.textContent)),
        600,
      );
      check(
        "Keep: nothing sent",
        window.CALLS.filter((c) => c.finish).length === fin0 && panel._sheet.view === "log",
      );
      active.started_at = started;
      // An ordinary finish goes straight through; the summary offers Reopen.
      await click(q("#sheet .gy-topfin"), 400);
      await until(() => panel._sheet?.kind === "gym-summary" && q('#sheet [data-action="sum-reopen"]'), 6000);
      check("Finish with sets: no question", window.CALLS.filter((c) => c.finish).length === fin0 + 1);
      check(
        "Summary: Reopen workout, no Delete",
        q('#sheet [data-action="sum-reopen"]') &&
          !q('#sheet [data-action="sum-delete"]') &&
          head().act === "Done",
      );
      await click(q("#sheet .pg-act"), 900);
      check("Done: back on Gym", !panel._sheet && panel._planView === "gym");
      check(
        "Start cards: the same order on the same visit",
        startOrder() === order0,
        `${order0} -> ${startOrder()}`,
      );
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // ?light&gymactive&tab=plan:gym&demo=gym-page (and ?dark, ?gymold). Real taps (pointer events
  // and a click with detail 1, so the tap guard sees them). The page: full screen, no dim layer,
  // handle or close button, over the tab bars, no drag down. The overview: one row per lift in
  // the drawn order, one fixed height per kind of row, done rows mint, the lift the user is on with
  // Continue; Edit gives up, down and Remove without moving a row. The exercise list and Change
  // day open at their top and the overview comes back where it was. A lift's page: focus on its
  // name, "n of N", the muscle tiles, To beat, the logger as the page's bottom band; Log set,
  // Done and Next lift never move when a set is logged, repeated or edited. Done goes on to the
  // next lift not done (a quick second tap does nothing), Next lift moves on without marking and
  // never wraps round, a done lift's page offers Not done. Back leaves the workout running and
  // Plan → Gym opens it again with the state kept. Also: a damaged done value, a
  // lift opened when every lift is done has the logger, Remove never lands on a done lift, Back
  // asks about a typed set, Discard checks again for a set being sent, the summary opens at its
  // top. Then the page reloads (phase 2, sessionStorage "sol-gym-page"): done is still there,
  // and Finish clears it. Results in window.__gymChecks.
  Object.assign(DEMOS, {
    "gym-page": async () => {
      const KEY = "sol-gym-page";
      const saved = JSON.parse(sessionStorage.getItem(KEY) || "null");
      const results = (window.__gymChecks = saved?.results || []);
      const check = (name, ok, extra = "") =>
        results.push({
          name: `${saved ? "2: " : ""}${name}`,
          ok: Boolean(ok),
          extra: String(extra).slice(0, 300),
        });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const old = params.has("gymold") || params.has("gymnolog");
      const r4 = (v) => Math.round(v * 4) / 4;
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return [r4(r.left), r4(r.top), r4(r.width), r4(r.height)];
      };
      const tapAt = async (x, y) => {
        h.target = root().elementFromPoint(x, y);
        h.down(x, y);
        await sleep(40);
        const t = (h.target = root().elementFromPoint(x, y));
        h.up(x, y);
        h.target = null;
        t?.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            composed: true,
            cancelable: true,
            detail: 1,
            clientX: x,
            clientY: y,
            view: window,
          }),
        );
        return t;
      };
      const tap = async (el, wait = 700) => {
        if (!el) throw new Error("nothing to tap");
        // Off screen, or under the header or the logger band: brought into view first, as a finger would.
        const r = el.getBoundingClientRect();
        const hb = q("#sheet .gy-pghead")?.getBoundingClientRect().bottom || 0;
        const dt = q("#sheet .gy-lctl")?.getBoundingClientRect().top ?? innerHeight;
        if (
          el.closest("#sheet .gy-flow") &&
          !el.closest(".gy-lctl, .gy-pghead") &&
          (r.top < hb || r.bottom > dt)
        ) {
          el.scrollIntoView({ block: "center" });
          await sleep(400);
        }
        const [x, y] = h.at(el);
        await tapAt(x, y);
        await frames();
        await sleep(wait);
      };
      const sc = () => q("#sheet .sheet");
      const idle = () => until(() => !panel._gymPending().total && !panel._gymFlushing, 6000);
      const headH = () => r4(q("#sheet .gy-pghead").getBoundingClientRect().height);
      const ids = () => panel._gymDrawnOrder(panel._gymActive());
      const nameOf = (id) =>
        panel._gymEntries(panel._gymActive()).find((e) => e.exercise.id === id)?.exercise.name;
      const rowOf = (id) =>
        q(`#sheet .gy-ov .gy-lrow[data-ex="${CSS.escape(id)}"]`) ||
        qa("#sheet .gy-ov .gy-lrow.edit").find((r) => r.querySelector(`[data-ex="${CSS.escape(id)}"]`));
      const order = () =>
        qa('#sheet .gy-ov .gy-lrow[data-action="l-open"]')
          .map((r) => r.dataset.ex)
          .join(",");
      const doneIds = () => [...panel._gymDoneIds(panel._gymActive().id)].sort().join(",");
      const kindOf = (r) =>
        r.classList.contains("done")
          ? "done"
          : r.classList.contains("now")
            ? "now"
            : r.classList.contains("gy-lslot")
              ? "slot"
              : "plain";
      // Every row's kind and height, and that each kind has one height.
      const rowsShape = () =>
        qa("#sheet .gy-ov .gy-lrow").map((r) => `${kindOf(r)}:${r4(r.getBoundingClientRect().height)}`);
      const oneHeightPerKind = (shape) => {
        const k = {};
        return shape.every((x) => {
          const [kind, hgt] = x.split(":");
          k[kind] ??= hgt;
          return k[kind] === hgt;
        });
      };
      const onList = () =>
        panel._sheet?.kind === "gym-workout" && panel._sheet.view === "log" && q("#sheet .gy-ov");
      const toList = async () => {
        if (panel._sheet?.view === "lift") await tap(q('#sheet .gy-lhead [data-action="l-back"]'), 600);
      };
      const openLift = async (id) => {
        await toList();
        await tap(rowOf(id), 700);
      };
      panel._gymEnsure();
      await until(() => panel._gymS?.data?.active, 4000);
      if (!old) await until(() => panel._gymLogS?.data, 4000);
      await sleep(400);
      // A workout in progress opens by itself at a visit's start (panel/gym-live.js), so
      // the first time here the page may already be up: the card is tapped only when it is not
      // (a tap at the card's place would land on the page, on a lift row in dark, and open a lift).
      const openFromGym = async () => {
        const card = q('#content [data-act="gym"][data-action="open"]');
        await until(() => panel._sheet?.kind === "gym-workout", 1500);
        if (panel._sheet?.kind !== "gym-workout") await tap(card, 900);
        await until(() => q("#sheet .gy-pghead") && q("#sheet .gy-ov"), 4000);
        await sleep(400);
        return card;
      };
      if (saved) {
        // ---- Phase 2: after a reload of the web view.
        sessionStorage.removeItem(KEY);
        check(
          "done is kept on the phone across a reload",
          localStorage.getItem("sol-app:gym-done") &&
            JSON.parse(localStorage.getItem("sol-app:gym-done")).ids.length === saved.done.split(",").length,
          localStorage.getItem("sol-app:gym-done"),
        );
        await openFromGym();
        check(
          "after the reload the same lifts are drawn done",
          doneIds() === saved.done &&
            qa("#sheet .gy-ov .gy-lrow.done").length === saved.done.split(",").length,
          `${doneIds()} / ${saved.done}`,
        );
        check(
          "after the reload no done lift is marked Now",
          !qa("#sheet .gy-lrow.now").some((r) => saved.done.includes(r.dataset.ex)),
          qa("#sheet .gy-lrow.now")
            .map((r) => r.dataset.ex)
            .join(","),
        );
        // Discard's question confirmed while a set is being sent does nothing.
        await tap(q('#sheet .gy-ldisc [data-action="discard"]'));
        const realPending = panel._gymPending;
        panel._gymPending = function (id) {
          return { ...realPending.call(this, id), sending: 1 };
        };
        const n0 = window.CALLS.length;
        await tap(q('#sheet [data-action="ask-yes"]'), 900);
        panel._gymPending = realPending;
        check(
          "Discard confirmed while a set is being sent: nothing is discarded",
          !window.CALLS.slice(n0).some((c) => c.type === "sol_habits/gym_workout_delete") &&
            panel._gymActive() &&
            panel._sheet?.kind === "gym-workout",
          window.CALLS.slice(n0)
            .map((c) => c.type)
            .join(","),
        );
        // Finish from far down the page; the summary opens at its top.
        q("#sheet .sheet").scrollTop = 600;
        await sleep(300);
        const scrolled = q("#sheet .sheet").scrollTop;
        await tap(q("#sheet .gy-topfin"), 300);
        await until(() => panel._sheet?.kind === "gym-summary", 6000);
        await until(() => q("#sheet .gy-wstats"), 6000);
        await frames();
        check(
          "the summary after Finish opens at its top",
          scrolled > 100 && q("#sheet .sheet").scrollTop === 0,
          `${scrolled} -> ${q("#sheet .sheet").scrollTop}`,
        );
        await sleep(600);
        check(
          "Finish works with lifts done and not done; the summary follows",
          panel._sheet?.kind === "gym-summary" && q("#sheet .gy-wstats"),
          panel._sheet?.kind,
        );
        check(
          "Finish clears done",
          localStorage.getItem("sol-app:gym-done") === null && !panel._gymDoneMem,
          localStorage.getItem("sol-app:gym-done"),
        );
        // The summary after Finish is a page with the shell's standard header.
        check(
          "the summary after Finish is a page: ‹ Gym, Workout done over the workout's name, Done in the header",
          q("#sheet .sheet").dataset.page === "head" &&
            q("#sheet .pg-back span")?.textContent === "Gym" &&
            q("#sheet .pg-head #sheet-title")?.textContent === "Workout done" &&
            q("#sheet .pg-sub")?.textContent === panel._gymPast.get(panel._sheet.id)?.data?.name &&
            q("#sheet .pg-act")?.textContent === "Done" &&
            qa("#sheet-title").length === 1,
          `${q("#sheet .sheet").dataset.page} ${q("#sheet .pg-sub")?.textContent}`,
        );
        check(
          "the summary page: no handle, no close button, no second Done under the list",
          getComputedStyle(q("#sheet .grab")).display === "none" &&
            getComputedStyle(q("#sheet .sheet-x")).display === "none" &&
            !q("#sheet .sheet-body .actions") &&
            !q("#sheet .gy-sumtop"),
        );
        await tap(q("#sheet .pg-act"), 900);
        check(
          "Done closes the summary onto Plan → Gym",
          !panel._sheet && panel._tab === "plan" && panel._planView === "gym",
          `${panel._sheet?.kind} ${panel._tab}:${panel._planView}`,
        );
        const past = (panel._gymS?.data?.recent || []).find((w) => w.finished_at);
        if (past) {
          panel._gymOpenPast(past.id);
          await until(() => panel._sheet?.kind === "gym-summary" && q("#sheet .gy-wstats"), 6000);
          await sleep(400);
          // A past workout is a page too ("‹ Gym", its name), Reopen in the body.
          check(
            "a past workout opens as a page with Reopen",
            q("#sheet .sheet").dataset.kind === "gym-summary" &&
              q("#sheet .sheet").dataset.page === "head" &&
              q("#sheet .pg-back span")?.textContent === "Gym" &&
              getComputedStyle(q("#sheet .grab")).display === "none" &&
              q('#sheet [data-action="sum-reopen"]'),
          );
          panel._closeSheet();
        }
        const failed = results.filter((r) => !r.ok);
        if (failed.length) throw new Error(`${failed.length} failed`);
        return;
      }
      // ---- Phase 1. A damaged sol-app:gym-done value is read as empty.
      const wid0 = panel._gymActive().id;
      for (const bad of [
        `{"workout":"${wid0}","ids":5}`,
        "{}",
        "[1,2]",
        `{"workout":"${wid0}","ids":{"a":1}}`,
        "not json",
      ]) {
        localStorage.setItem("sol-app:gym-done", bad);
        panel._gymDoneMem = undefined;
        let size = null;
        let err = "";
        try {
          size = panel._gymDoneIds(wid0).size;
        } catch (e) {
          err = e.message;
        }
        check(`a damaged done value (${bad.slice(0, 30)}) reads as none`, size === 0 && !err, err || size);
      }
      localStorage.removeItem("sol-app:gym-done");
      panel._gymDoneMem = undefined;
      // Opened from Plan → Gym's In progress card, by a tap: the overview.
      await openFromGym();
      const sh = sc();
      check(
        "a page: the whole screen",
        box(sh).join() === [0, 0, innerWidth, innerHeight].join(),
        `${box(sh)} / ${innerWidth}x${innerHeight}`,
      );
      check(
        "a page: no dim layer, no rounded top, no handle, no close button",
        getComputedStyle(q("#sheet .scrim"), "::before").display === "none" &&
          parseFloat(getComputedStyle(sh).borderTopLeftRadius) === 0 &&
          getComputedStyle(q("#sheet .grab")).display === "none" &&
          getComputedStyle(q("#sheet .sheet-x")).display === "none",
      );
      const tabPt = root().elementFromPoint(innerWidth * 0.2, innerHeight - 20);
      check(
        "a page: the tab bars are behind it",
        tabPt && tabPt.closest("#sheet") && !tabPt.closest(".tabbar"),
        tabPt?.className,
      );
      check(
        "a page: it arrives as a page (a fade from the right), not a sheet sliding up",
        matchMedia("(prefers-reduced-motion: reduce)").matches ||
          getComputedStyle(sh).animationName === "pg-in",
        getComputedStyle(sh).animationName,
      );
      check(
        "the overview's header: Back to Gym, the name, the time, Finish",
        q('#sheet .gy-pghead [data-action="w-leave"]') &&
          q("#sheet .gy-pghead #sheet-title") &&
          q("#sheet .gy-pghead [data-gy-since]") &&
          q("#sheet .gy-pghead .gy-topfin"),
      );
      check("the overview: no logger on it (the logger is on each lift's page)", !q("#sheet .gy-dock"));
      const H0 = headH();
      // No drag down: a downward touch drag on the page at its top, and on the header.
      sh.scrollTop = 0;
      await sleep(300);
      for (const sel of ["#sheet .gy-wohead", "#sheet .gy-pgt"]) {
        await h.touchDrag(q(sel), [2, 8, 30, 80, 150, 220, 280]);
        await sleep(700);
        check(
          `no drag down (${sel.split(" ").pop()})`,
          panel._sheet?.kind === "gym-workout" &&
            !sh.style.transform &&
            !sh.classList.contains("dragging") &&
            !q("#sheet .scrim.closing"),
          `${panel._sheet?.kind} ${sh.style.transform}`,
        );
      }
      // ---- Five lifts: the day's empty slots filled from the exercise list. A lift picked there
      // opens on its own page.
      panel._gymCatalogEnsure();
      await until(() => panel._gymCat?.items, 4000);
      const log = async (n, w, r) => {
        for (let i = 0; i < n; i++) {
          panel._gymAddSet(panel._sheet.cur, w, r);
          await sleep(120);
        }
        await idle();
      };
      for (let k = 0; k < 3; k++) {
        await toList();
        q('#sheet .gy-lrow.gy-lslot[data-area]:not(.gy-ladd):not([data-area=""])').click();
        await until(() => q("#sheet .gy-exrow"), 3000);
        await sleep(200);
        q("#sheet .gy-exrow:not(:has(.dchip))").click();
        await until(() => GW.onLift(), 3000);
        await sleep(400);
        if (k === 0)
          check(
            "a lift picked in the list opens as its own page",
            GW.onLift() && q("#sheet .gy-lift #sheet-title")?.textContent === nameOf(panel._sheet.cur),
            q("#sheet #sheet-title")?.textContent,
          );
        await log(2, 40 + 5 * k, 10);
      }
      await toList();
      await sleep(400);
      const L = ids();
      check(
        "five lifts, five rows in the drawn order",
        L.length === 5 && order() === L.join(","),
        `${L.length} / ${order()}`,
      );
      // ---- The exercise list opens at its top, and the overview comes back where the user left it.
      q("#sheet .gy-ladd").scrollIntoView({ block: "center" });
      await sleep(400);
      const left = sh.scrollTop;
      await tap(q("#sheet .gy-ladd"), 0);
      const first = sh.scrollTop;
      await sleep(500);
      const sb = q("#sheet .gy-search").getBoundingClientRect();
      check(
        "the list from far down the overview opens at its top (the search field and the first lift in view)",
        left > 200 &&
          first === 0 &&
          sh.scrollTop === 0 &&
          sb.top >= 0 &&
          sb.bottom < 200 &&
          q("#sheet .gy-exrow").getBoundingClientRect().bottom < innerHeight,
        `left ${left}, first frame ${first}, now ${sh.scrollTop}, search ${sb.top}`,
      );
      check(
        "the search field takes no focus (no keyboard)",
        root().activeElement?.name !== "gym-q",
        root().activeElement?.name,
      );
      await tap(q("#sheet .gy-flow > .gy-subhead .gy-pgback"), 0);
      const back1 = sh.scrollTop;
      await sleep(500);
      check(
        "closing the list: the overview is where it was left",
        back1 === left && sh.scrollTop === left,
        `${left} -> ${back1} -> ${sh.scrollTop}`,
      );
      sh.scrollTop = 0;
      await sleep(300);
      q("#sheet .gy-daychip").click();
      await frames();
      await sleep(500);
      check("Change day opens at its top", panel._sheet.view === "day" && sh.scrollTop === 0, sh.scrollTop);
      await tap(q("#sheet .gy-flow > .gy-subhead .gy-pgback"));
      check("and closes back to the overview", onList(), panel._sheet.view);
      // ---- The overview's rows.
      const shape0 = rowsShape();
      check(
        "rows: one fixed height per kind of row",
        oneHeightPerKind(shape0) && shape0.every((x) => Number(x.split(":")[1]) >= 56),
        shape0.join(" "),
      );
      const nowRow = q("#sheet .gy-lrow.now");
      check(
        "rows: the current lift is marked Now, with Continue",
        nowRow &&
          /Now/.test(nowRow.querySelector(".gy-lk").textContent) &&
          nowRow.querySelector(".gy-lgo")?.textContent.includes("Continue"),
        nowRow?.textContent,
      );
      check(
        "rows: each has its muscle icon and is spoken whole",
        qa('#sheet .gy-lrow[data-action="l-open"]').every(
          (r) =>
            r.querySelector(".gy-mi") &&
            /^\d of 5, .+: .+\. .+\. (Open|Continue)$/.test(r.getAttribute("aria-label")),
        ),
        qa('#sheet .gy-lrow[data-action="l-open"]')
          .map((r) => r.getAttribute("aria-label"))
          .find((t) => !/^\d of 5, .+: .+\. .+\. (Open|Continue)$/.test(t)),
      );
      const nowBox = box(nowRow);
      check(
        "rows: Continue is a large target (the whole row, at least 100 pt tall)",
        nowBox[3] >= 100 && nowBox[2] >= innerWidth - 40,
        nowBox.join(","),
      );
      // Edit: up, down and Remove in each row; no row moves or changes height.
      const tops0 = qa("#sheet .gy-ov .gy-lrow").map((r) => box(r).join(","));
      await tap(q('#sheet [data-action="l-order"]'));
      const tops1 = qa("#sheet .gy-ov .gy-lrow").map((r) => box(r).join(","));
      check(
        "Edit: every row keeps its place and height",
        tops0.join("|") === tops1.join("|"),
        `${tops0.find((x, i) => x !== tops1[i])} -> ${tops1.find((x, i) => x !== tops0[i])}`,
      );
      check(
        "Edit: each lift has Remove; up and down within its area",
        qa("#sheet .gy-lrow.edit").length === 5 &&
          qa('#sheet .gy-lrow.edit [data-action="remove-ex"]').length === 5 &&
          qa('#sheet .gy-lrow.edit [data-action="ex-move"]').length >= 2,
      );
      const mv = q('#sheet .gy-lrow.edit [data-action="ex-move"][data-d="1"]:not([disabled])');
      const mvId = mv.dataset.ex;
      const before = ids().join(",");
      await tap(mv);
      check(
        "Edit: down moves that lift one place within its area",
        ids().join(",") !== before && ids().indexOf(mvId) === before.split(",").indexOf(mvId) + 1,
        `${before} -> ${ids().join(",")}`,
      );
      await tap(
        q(`#sheet .gy-lrow.edit [data-action="ex-move"][data-d="-1"][data-ex="${CSS.escape(mvId)}"]`),
      );
      check("Edit: and up moves it back", ids().join(",") === before, ids().join(","));
      await tap(q('#sheet [data-action="l-order"]'));
      check(
        "Edit off: the rows are as before",
        qa("#sheet .gy-ov .gy-lrow")
          .map((r) => box(r).join(","))
          .join("|") === tops0.join("|"),
      );
      // ---- A lift's page, from its row (a tap on Continue).
      sh.scrollTop = 0;
      await sleep(300);
      const curId = q("#sheet .gy-lrow.now").dataset.ex;
      await tap(q("#sheet .gy-lrow.now"), 800);
      check("Continue opens that lift's page", GW.onLift(curId), panel._sheet.view);
      check(
        "the lift page: focus on its name (VoiceOver reads it first)",
        root().activeElement?.id === "sheet-title" && root().activeElement.textContent === nameOf(curId),
        root().activeElement?.outerHTML?.slice(0, 80),
      );
      check(
        "the lift page's header: back to the lifts, the lift's name, n of N, the dots spoken",
        q('#sheet .gy-lhead [data-action="l-back"]') &&
          q("#sheet .gy-lof").textContent === nameOf(curId) &&
          new RegExp(`^${L.indexOf(curId) + 1} of 5$`).test(q("#sheet .gy-lpos").textContent) &&
          /^\d of 5 lifts done$/.test(q("#sheet .gy-ldots").getAttribute("aria-label")),
        `${q("#sheet .gy-lof")?.textContent} ${q("#sheet .gy-lpos")?.textContent} / ${q("#sheet .gy-ldots")?.getAttribute("aria-label")}`,
      );
      check("the header keeps the overview's height", headH() === H0, `${H0} / ${headH()}`);
      check(
        "the lift page: the muscles it works, spoken",
        q("#sheet .gy-lmus[role=img]") &&
          /^Works .+/.test(q("#sheet .gy-lmus").getAttribute("aria-label")) &&
          q("#sheet .gy-lmt.main .gy-mi"),
        q("#sheet .gy-lmus")?.getAttribute("aria-label"),
      );
      check(
        "the lift page: last time's sets",
        q(old ? "#sheet .gy-lbeat .gy-prev" : "#sheet .gy-lbeat .gy-tobeat"),
        old,
      );
      const band = q("#sheet .gy-lctl");
      check(
        "the logger is the page's bottom band, on the screen's bottom edge",
        Math.abs(band.getBoundingClientRect().bottom - innerHeight) < 1 &&
          getComputedStyle(band).position === "sticky",
        band.getBoundingClientRect().bottom,
      );
      const lb = q('#sheet .gy-lctl [data-action="log"]').getBoundingClientRect();
      check("Log set in the lower part of the screen (thumb reach)", lb.top > innerHeight * 0.6, lb.top);
      // Positions that must not move.
      const P0 = GW.pos();
      const B0 = r4(band.getBoundingClientRect().height);
      const n0 = GW.sets().length;
      await tap(q('#sheet .gy-lctl [data-action="log"]'), 900);
      await idle();
      await sleep(400);
      check(
        "Log set: the set is drawn; Log set, Done and Next lift did not move",
        GW.sets().length === n0 + 1 &&
          GW.pos() === P0 &&
          r4(q("#sheet .gy-lctl").getBoundingClientRect().height) === B0,
        `${n0} -> ${GW.sets().length} / ${P0} -> ${GW.pos()}`,
      );
      const last = GW.sets().at(-1).getBoundingClientRect();
      check(
        "the new set is in view above the band",
        last.bottom <= q("#sheet .gy-lctl").getBoundingClientRect().top + 0.5 &&
          last.top >= q("#sheet .gy-pghead").getBoundingClientRect().bottom - 0.5,
        `${last.top}-${last.bottom}`,
      );
      await tap(q('#sheet .gy-lctl [data-action="again"]'), 900);
      await idle();
      await sleep(400);
      check("Same: one more set; nothing moved", GW.sets().length === n0 + 2 && GW.pos() === P0, GW.pos());
      await tap(GW.sets()[0], 600);
      check(
        "editing a set: Save in Log set's place, Done held, nothing moved",
        panel._sheet.edit &&
          q('#sheet .gy-lctl [data-action="set-save"]') &&
          q('#sheet .gy-lctl [data-action="l-done"]').disabled &&
          GW.pos() === P0 &&
          /Editing/.test(q("#sheet .gy-lctlh").textContent),
        `${GW.pos()} / ${q("#sheet .gy-lctlh")?.textContent}`,
      );
      await tap(q('#sheet .gy-lctl [data-action="set-cancel"]'), 600);
      // ---- Done: straight on to the next lift not done; a quick second tap does nothing.
      await openLift(L[0]);
      check("lift 1's page", GW.onLift(L[0]), panel._sheet.cur);
      const doneBtn = q('#sheet .gy-lctl [data-action="l-done"]');
      check(
        "Done says where it goes",
        /^Done with .+, then .+$/.test(doneBtn.getAttribute("aria-label")),
        doneBtn.getAttribute("aria-label"),
      );
      const [dx, dy] = h.at(doneBtn);
      await tapAt(dx, dy);
      await sleep(150);
      await tapAt(dx, dy);
      await frames();
      await sleep(800);
      check(
        "Done: lift 1 is done and the page is lift 2's",
        doneIds() === L[0] && GW.onLift(L[1]),
        `${doneIds()} / ${nameOf(panel._sheet.cur)}`,
      );
      check("Done: a quick second tap on lift 2's Done did nothing", !doneIds().includes(L[1]), doneIds());
      check(
        "Done: focus on the new lift's name",
        root().activeElement?.id === "sheet-title" && root().activeElement.textContent === nameOf(L[1]),
        root().activeElement?.textContent,
      );
      check("Done: nothing in the band moved", GW.pos() === P0, `${P0} -> ${GW.pos()}`);
      await tap(q('#sheet .gy-lctl [data-action="l-done"]'), 900);
      check(
        "Done again: lift 3's page",
        GW.onLift(L[2]) && doneIds() === [L[0], L[1]].sort().join(","),
        `${nameOf(panel._sheet.cur)} ${doneIds()}`,
      );
      // ---- Next lift moves on without marking done, and never wraps round.
      await tap(q('#sheet .gy-lctl [data-action="l-next"]'), 900);
      check(
        "Next lift: lift 4, lift 3 not done",
        GW.onLift(L[3]) && !doneIds().includes(L[2]),
        `${nameOf(panel._sheet.cur)} ${doneIds()}`,
      );
      await tap(q('#sheet .gy-lctl [data-action="l-next"]'), 900);
      check("Next lift: lift 5", GW.onLift(L[4]), nameOf(panel._sheet.cur));
      const nx = q('#sheet .gy-lctl [data-action="l-next"]');
      check(
        "on the last lift Next lift names no earlier lift (the empty slot, or All lifts)",
        !L.slice(0, 4).some((id) => nx.textContent.includes(nameOf(id))) &&
          /(Add a .+ exercise|All lifts)/.test(nx.textContent),
        nx.textContent,
      );
      await tap(nx, 0);
      const f2 = sh.scrollTop;
      await sleep(500);
      check(
        "Next lift after the last: the list for the empty slot, at its top",
        panel._sheet.view === "pick" && f2 === 0 && panel._sheet.area,
        `${panel._sheet.view} ${f2}`,
      );
      await tap(q("#sheet .gy-flow > .gy-subhead .gy-pgback"));
      check("its Back goes back to the lift page it came from", GW.onLift(L[4]), panel._sheet.view);
      await toList();
      // ---- The overview after: done rows mint, the order and the heights as they were.
      check("the overview: the order never changed", order() === L.join(","), order());
      const shape1 = rowsShape();
      check(
        "the overview: two rows done, one fixed height per kind",
        qa("#sheet .gy-ov .gy-lrow.done").length === 2 &&
          oneHeightPerKind(shape1) &&
          shape1.length === shape0.length,
        shape1.join(" "),
      );
      const doneBg = getComputedStyle(q("#sheet .gy-lrow.done")).backgroundColor;
      const said1 = rowOf(L[0]).getAttribute("aria-label");
      check(
        "a done row is spoken with its sets and best",
        new RegExp(
          `^1 of 5, .+: ${nameOf(L[0]).replace(/[-]/g, "\\-")}, done\\. \\d+ sets?, best (bodyweight|[\\d.]+ pounds) for \\d+(, (new best|beat last time|same as last time|below last time))?\\. Open$`,
        ).test(said1) &&
          (!old || !/last time|new best/.test(said1)),
        said1,
      );
      // ---- A done lift's page: Done tag and Not done; Not done and Done again.
      await tap(rowOf(L[0]), 800);
      check(
        "a done lift's page says done, and offers Not done",
        GW.onLift(L[0]) &&
          q("#sheet .gy-ldonetag") &&
          q('#sheet .gy-lctl [data-action="l-undone"]') &&
          doneIds().includes(L[0]),
        doneIds(),
      );
      const doneBtnBg = getComputedStyle(q('#sheet .gy-lctl [data-action="l-undone"]')).backgroundColor;
      check(
        "Not done wears the done state's mint (the action Done is paper)",
        doneBtnBg === doneBg,
        `${doneBtnBg} / ${doneBg}`,
      );
      await tap(q('#sheet .gy-lctl [data-action="l-undone"]'), 700);
      check(
        "Not done: the page stays, lift 1 not done",
        GW.onLift(L[0]) && !doneIds().includes(L[0]) && q('#sheet .gy-lctl [data-action="l-done"]'),
        doneIds(),
      );
      check(
        "Done is paper, not mint",
        getComputedStyle(q('#sheet .gy-lctl [data-action="l-done"]')).backgroundColor !== doneBg,
      );
      check("Not done and Done in the same place", GW.pos() === P0, `${P0} -> ${GW.pos()}`);
      await tap(q('#sheet .gy-lctl [data-action="l-done"]'), 900);
      check(
        "Done from lift 1 again: on to the next lift not done (lift 3)",
        GW.onLift(L[2]) && doneIds().includes(L[0]),
        nameOf(panel._sheet.cur),
      );
      // ---- Back to the overview and out: the workout keeps running; in again, as it was.
      await toList();
      const done1 = doneIds();
      await tap(q('#sheet .gy-pghead [data-action="w-leave"]'), 900);
      check(
        "Back: the workout keeps running, Plan → Gym shows it",
        !panel._sheet &&
          panel._tab === "plan" &&
          panel._planView === "gym" &&
          panel._gymActive() &&
          q('#content [data-act="gym"][data-action="open"]'),
        `${panel._sheet?.kind} ${panel._tab}:${panel._planView}`,
      );
      await openFromGym();
      check(
        "in again: the overview, the same lifts done, the same lift Now",
        onList() && doneIds() === done1 && q("#sheet .gy-lrow.now")?.dataset.ex === L[2],
        `${doneIds()} / ${q("#sheet .gy-lrow.now")?.dataset.ex}`,
      );
      check("the header kept one height throughout", headH() === H0, `${H0} -> ${headH()}`);
      // ---- A set waiting to send on a lift marked done: its row says so until it is sent.
      const net = window.previewNet;
      await openLift(L[3]);
      net.offline = true;
      await tap(q('#sheet .gy-lctl [data-action="log"]'), 700);
      check(
        "waiting: the set row says Waiting",
        GW.sets().at(-1)?.classList.contains("waiting") &&
          /Waiting/.test(GW.sets().at(-1).textContent) &&
          /waiting to send/.test(GW.sets().at(-1).getAttribute("aria-label")),
        GW.sets().at(-1)?.textContent,
      );
      const tallyW = await (async () => {
        await toList();
        const t = q("#sheet .gy-tally")?.textContent || "";
        await openLift(L[3]);
        return t;
      })();
      await tap(q('#sheet .gy-lctl [data-action="l-done"]'), 900);
      await toList();
      const rw = rowOf(L[3]);
      check(
        "waiting: done anyway, and its row says the set is waiting",
        rw?.classList.contains("done") &&
          /waiting/.test(rw.querySelector(".gy-donew")?.textContent || "") &&
          /waiting to send/.test(rw.getAttribute("aria-label")),
        rw?.getAttribute("aria-label"),
      );
      check(
        "the numbers-to-beat tally is the same with the lift done",
        (q("#sheet .gy-tally")?.textContent || "") === tallyW,
        `${tallyW} / ${q("#sheet .gy-tally")?.textContent}`,
      );
      const rowWH = r4(rw.getBoundingClientRect().height);
      net.offline = false;
      panel._gymQueueNext = 0;
      panel._gymFlush();
      await idle();
      await sleep(500);
      check(
        "sent: the row no longer says waiting, same height",
        !rowOf(L[3]).querySelector(".gy-donew") && r4(rowOf(L[3]).getBoundingClientRect().height) === rowWH,
        `${rowWH}`,
      );
      // Every lift done; one opened again has the logger.
      for (const id of [L[2], L[4]]) {
        await openLift(id);
        if (!GW.sets().length) await tap(q('#sheet .gy-lctl [data-action="log"]'), 900);
        await idle();
        await tap(q('#sheet .gy-lctl [data-action="l-done"]'), 900);
      }
      await toList();
      check(
        "every lift done: no row is Now, the list says all done",
        !q("#sheet .gy-lrow.now") && /all 5 done/i.test(q("#sheet .gy-lhd .eyebrow").textContent),
        q("#sheet .gy-lhd .eyebrow")?.textContent,
      );
      await tap(q('#sheet .gy-pghead [data-action="w-leave"]'), 900);
      await openFromGym();
      check(
        "every lift done, back and in again: still no Now row",
        !q("#sheet .gy-lrow.now") && qa("#sheet .gy-lrow.done").length === 5,
      );
      await tap(rowOf(L[1]), 800);
      check(
        "every lift done, one opened: its page has the logger",
        GW.onLift(L[1]) && q('#sheet .gy-lctl [data-action="log"]'),
        panel._sheet.view,
      );
      await tap(q('#sheet .gy-lctl [data-action="l-undone"]'), 700);
      // Remove on the lift the user is on never lands on a done lift.
      await toList();
      const done0 = doneIds();
      check(
        "the lift opened again is Now",
        q("#sheet .gy-lrow.now")?.dataset.ex === L[1],
        q("#sheet .gy-lrow.now")?.dataset.ex,
      );
      await tap(q('#sheet [data-action="l-order"]'));
      await tap(q(`#sheet .gy-lrow.edit [data-action="remove-ex"][data-ex="${CSS.escape(L[1])}"]`));
      await tap(q('#sheet .gy-lask [data-action="rm-yes"]'), 1200);
      await idle();
      await sleep(400);
      await tap(q('#sheet [data-action="l-order"]'));
      const nowAfter = q("#sheet .gy-lrow.now")?.dataset.ex || null;
      check(
        "Remove the current lift with the others done: it goes, and no done lift becomes Now",
        !rowOf(L[1]) && !nowAfter && !(panel._sheet.cur && done0.split(",").includes(panel._sheet.cur)),
        `${nameOf(panel._sheet.cur)} / ${nowAfter}`,
      );
      check(
        "Remove: the lifts marked done stay done",
        doneIds() === done0 && qa("#sheet .gy-lrow.done").length === 4,
        `${done0} / ${doneIds()}`,
      );
      // A set typed for a done lift: the user's choice, so it is not done any more and becomes Now.
      const qin = q('#sheet [name="gym-quick"]');
      qin.value = "chest dip bw 12";
      qin.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      q('#sheet form[data-form="gym-quick"] button[type="submit"]').click();
      await sleep(400);
      await idle();
      await sleep(400);
      check(
        "the quick line naming a done lift makes it not done and Now",
        panel._sheet.cur === L[0] &&
          !doneIds().includes(L[0]) &&
          q("#sheet .gy-lrow.now")?.dataset.ex === L[0],
        `${nameOf(panel._sheet.cur)} ${doneIds()}`,
      );
      // Back with a typed set not logged asks first.
      const qin2 = q('#sheet [name="gym-quick"]');
      qin2.value = "bench 100";
      qin2.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      await sleep(200);
      sh.scrollTop = 0;
      await sleep(200);
      await tap(q('#sheet .gy-pghead [data-action="w-leave"]'), 700);
      const act = q("#toast .toast-act");
      check(
        "Back with a typed set not logged: the page stays and asks",
        panel._sheet?.kind === "gym-workout" &&
          /unsaved/.test(q("#toast")?.textContent || "") &&
          act?.textContent === "Discard",
        `${panel._sheet?.kind} / ${q("#toast")?.textContent}`,
      );
      if (act) await tap(act, 900);
      check(
        "Discard on that question leaves for Plan → Gym",
        !panel._sheet && panel._tab === "plan" && panel._planView === "gym",
        `${panel._sheet?.kind} ${panel._planView}`,
      );
      await openFromGym();
      // ---- Phase 2 after a reload.
      sessionStorage.setItem(KEY, JSON.stringify({ results, done: doneIds() }));
      location.reload();
      await new Promise(() => {});
    },
  });
  // A phone held sideways (844 x 390 and 932 x 430: iOS rotates the Companion app, the app keeps
  // its phone layout). Use ?light&gymactive&tab=plan:gym&demo=gym-page-sideways at that size.
  // The overview's rows go two across; a lift's page is two columns, the lift, To beat and its
  // sets on the left and the logger on the right (nothing covers the sets); Log set is on screen
  // and logs a set without anything moving; Done and Next lift sit at the end of the left
  // column and Done goes on; the exercise list opens at its top. Results in __gymChecks.
  Object.assign(DEMOS, {
    "gym-page-sideways": async () => {
      const results = (window.__gymChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const r4 = (v) => Math.round(v * 4) / 4;
      const tapAt = async (x, y) => {
        h.target = root().elementFromPoint(x, y);
        h.down(x, y);
        await sleep(40);
        const t = (h.target = root().elementFromPoint(x, y));
        h.up(x, y);
        h.target = null;
        t?.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            composed: true,
            cancelable: true,
            detail: 1,
            clientX: x,
            clientY: y,
            view: window,
          }),
        );
        return t;
      };
      const tap = async (el, wait = 800) => {
        const [x, y] = h.at(el);
        const t = await tapAt(x, y);
        await frames();
        await sleep(wait);
        return t;
      };
      const hb = () => q("#sheet .gy-pghead").getBoundingClientRect().bottom;
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        return r.top >= hb() - 0.5 && r.bottom <= innerHeight + 0.5;
      };
      const shown = (el) => el && getComputedStyle(el).display !== "none";
      panel._gymEnsure();
      await until(() => panel._gymS?.data?.active, 4000);
      await until(() => panel._gymLogS?.data, 4000);
      await sleep(400);
      check(
        "sideways: still the phone layout",
        innerWidth > innerHeight && !panel._isDesktop(),
        `${innerWidth}x${innerHeight}`,
      );
      await tap(q('#content [data-act="gym"][data-action="open"]'), 1200);
      await until(() => q("#sheet .gy-ov"), 4000);
      await sleep(500);
      const sh = q("#sheet .sheet");
      check(
        "sideways: a page, the whole screen",
        r4(sh.getBoundingClientRect().height) === innerHeight &&
          r4(sh.getBoundingClientRect().width) === innerWidth,
      );
      const rows = qa('#sheet .gy-lrow[data-action="l-open"]');
      check(
        "sideways: the overview's rows two across, one height",
        rows.length >= 2 &&
          r4(rows[0].getBoundingClientRect().top) === r4(rows[1].getBoundingClientRect().top) &&
          new Set(rows.map((r) => r4(r.getBoundingClientRect().height))).size === 1,
        rows
          .map(
            (r) =>
              `${r4(r.getBoundingClientRect().left)},${r4(r.getBoundingClientRect().top)},${r4(r.getBoundingClientRect().height)}`,
          )
          .join(" "),
      );
      await tap(q("#sheet .gy-lrow.now"), 1000);
      check("sideways: Continue opens the lift's page", GW.onLift(), panel._sheet.view);
      // Measured as the page opened, before anything else scrolls: the logger, Log set, Done and
      // Next lift are where they stay (Done and Next lift on screen at the bottom of the left
      // column).
      const posS = () =>
        [
          "#sheet .gy-lctl",
          "#sheet .gy-lctl [data-action='log']",
          "#sheet .gy-lfoot-side [data-action='l-done']",
          "#sheet .gy-lfoot-side [data-action='l-next']",
        ]
          .map((sel) => {
            const r = q(sel).getBoundingClientRect();
            return [r.left, r.top, r.height].map(r4).join(",");
          })
          .join(" | ");
      const P0s = posS();
      const footOpen = q("#sheet .gy-lfoot-side").getBoundingClientRect();
      check(
        "sideways: Done and Next lift are on screen from the first draw",
        footOpen.bottom <= innerHeight + 0.5 && footOpen.top >= hb(),
        `${footOpen.top}-${footOpen.bottom} / ${innerHeight}`,
      );
      const setsOpen = q("#sheet .gy-lsetg").getBoundingClientRect();
      check(
        "sideways: as it opens, today's sets are on screen and clear of Done and Next lift",
        setsOpen.top >= hb() - 0.5 && setsOpen.bottom <= footOpen.top + 0.5,
        `${setsOpen.top}-${setsOpen.bottom} / ${footOpen.top}`,
      );
      const band = q("#sheet .gy-lctl");
      const sets = q("#sheet .gy-lsets");
      check(
        "sideways: the logger is beside the lift, not over it",
        band.getBoundingClientRect().left >= sets.getBoundingClientRect().right,
        `${band.getBoundingClientRect().left} / ${sets.getBoundingClientRect().right}`,
      );
      check(
        "sideways: To beat and today's sets are on screen",
        visible(q("#sheet .gy-lbeat")) ||
          (q("#sheet .gy-lbeat").scrollIntoView({ block: "nearest" }), visible(q("#sheet .gy-lbeat"))),
        `${q("#sheet .gy-lbeat").getBoundingClientRect().top} / ${innerHeight}`,
      );
      sets.scrollIntoView({ block: "nearest" });
      await sleep(300);
      check(
        "sideways: today's sets on screen beside the logger",
        visible(q("#sheet .gy-lsetg")),
        `${q("#sheet .gy-lsetg").getBoundingClientRect().bottom} / ${innerHeight}`,
      );
      // The lift's content, by its place in the page (screen top plus the page's scroll): logging
      // may scroll the page (only to bring the new set clear of Done and Next lift), never move
      // the content within it.
      const pageY = () =>
        ["#sheet .gy-lhero", "#sheet .gy-lbeat", "#sheet .gy-lsetg"]
          .map((sel) => r4(q(sel).getBoundingClientRect().top + sh.scrollTop))
          .join(",");
      const Y0 = pageY();
      const scroll0 = sh.scrollTop;
      const logBtn = q("#sheet .gy-lctl [data-action='log']");
      const lb = logBtn.getBoundingClientRect();
      const hit = root().elementFromPoint(lb.left + lb.width / 2, lb.top + lb.height / 2);
      check(
        "sideways: Log set is on screen and under the finger",
        lb.bottom <= innerHeight + 0.5 && hit?.closest?.("[data-action='log']") === logBtn,
        hit?.className,
      );
      const n0 = panel._gymActive().set_count;
      const D = band.getBoundingClientRect();
      await tap(logBtn, 1200);
      await until(() => !panel._gymPending().total && !panel._gymFlushing, 6000);
      await sleep(300);
      check(
        "sideways: a tap on Log set logs a set",
        panel._gymActive().set_count === n0 + 1,
        `${n0} -> ${panel._gymActive().set_count}`,
      );
      const D2 = q("#sheet .gy-lctl").getBoundingClientRect();
      check(
        "sideways: logging moved nothing in the logger",
        r4(D2.top) === r4(D.top) &&
          r4(D2.height) === r4(D.height) &&
          r4(q("#sheet .gy-lctl [data-action='log']").getBoundingClientRect().top) === r4(lb.top),
        `${D.top},${D.height} -> ${D2.top},${D2.height}`,
      );
      check(
        "sideways: the logger, Log set, Done and Next lift are where they were when the page opened",
        posS() === P0s,
        `${P0s} -> ${posS()}`,
      );
      check(
        "sideways: the lift's content did not move within the page (only the page scrolled, if at all)",
        pageY() === Y0,
        `${Y0} -> ${pageY()} (scroll ${scroll0} -> ${sh.scrollTop})`,
      );
      const lastS = GW.sets().at(-1).getBoundingClientRect();
      check(
        "sideways: the new set is on screen, clear of Done and Next lift",
        lastS.bottom <= q("#sheet .gy-lfoot-side").getBoundingClientRect().top + 0.5 &&
          lastS.top >= hb() - 0.5,
        `${lastS.top}-${lastS.bottom}`,
      );
      const foot = q("#sheet .gy-lfoot-side");
      check(
        "sideways: Done and Next lift at the end of the lift's column (not in the logger)",
        shown(foot) &&
          !shown(q("#sheet .gy-lctl .gy-lfoot")) &&
          foot.getBoundingClientRect().right <= q("#sheet .gy-lctl").getBoundingClientRect().left,
        `${shown(foot)} ${shown(q("#sheet .gy-lctl .gy-lfoot"))} ${foot.getBoundingClientRect().right} ${q("#sheet .gy-lctl").getBoundingClientRect().left}`,
      );
      foot.scrollIntoView({ block: "nearest" });
      await sleep(300);
      const cur0 = panel._sheet.cur;
      await tap(foot.querySelector('[data-action="l-done"]'), 1200);
      check(
        "sideways: Done goes on to the next lift not done",
        GW.onLift() && panel._sheet.cur !== cur0 && panel._gymDoneIds(panel._gymActive().id).has(cur0),
        panel._sheet.cur,
      );
      const s2 = q("#sheet .gy-lsetg").getBoundingClientRect();
      const f2 = q("#sheet .gy-lfoot-side").getBoundingClientRect();
      const n2 = q("#sheet .gy-lnameb").getBoundingClientRect();
      check(
        "sideways: the next lift opens with its sets clear of Done and Next lift, its name not cut",
        s2.top >= hb() - 0.5 &&
          s2.bottom <= f2.top + 0.5 &&
          (n2.top >= hb() - 0.5 || n2.bottom <= hb() + 0.5) &&
          posS() === P0s,
        `${s2.top}-${s2.bottom} / ${f2.top} / name ${n2.top}-${n2.bottom} / ${posS()}`,
      );
      await h.touchDrag(q("#sheet .gy-pgt"), [2, 8, 30, 80, 150, 220]);
      await sleep(700);
      check("sideways: no drag down", panel._sheet?.kind === "gym-workout" && !sh.style.transform);
      // The exercise list from the overview opens at its top.
      await tap(q('#sheet .gy-lhead [data-action="l-back"]'), 800);
      q("#sheet .gy-ladd").scrollIntoView({ block: "center" });
      await sleep(300);
      const left = sh.scrollTop;
      await tap(q("#sheet .gy-ladd"), 0);
      const f = sh.scrollTop;
      await sleep(500);
      check(
        "sideways: the exercise list opens at its top",
        panel._sheet.view === "pick" && f === 0 && sh.scrollTop === 0,
        `${f}`,
      );
      await tap(q("#sheet .gy-flow > .gy-subhead .gy-pgback"));
      check("sideways: and closes back where it was", sh.scrollTop === left, `${left} -> ${sh.scrollTop}`);
      panel._closeSheet();
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // ---- Large text on the lift page (use ?light&gymactive&u=1.5&tab=plan:gym&demo=gym-lift-text
  // at 360, 390 and 430 wide). Nothing is cut: no control's text overflows it, nothing is wider
  // than the screen; today's sets clear the band when the page opens; Log set, Done and Next lift
  // keep their places when a set is logged, repeated, edited and a drop added. Results in
  // __gymChecks.
  Object.assign(DEMOS, {
    "gym-lift-text": async () => {
      const results = (window.__gymChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const idle = () => until(() => !panel._gymPending().total && !panel._gymFlushing, 6000);
      const u = Number(panel.style.getPropertyValue("--u")) || 1;
      panel._gymEnsure();
      await until(() => panel._gymS?.data?.active, 4000);
      await until(() => panel._gymLogS?.data, 4000);
      panel._gymOpenWorkout();
      await until(() => q("#sheet .gy-ov"), 4000);
      await sleep(500);
      // A control whose contents (its text and icons, measured as a range) reach past its own box,
      // other than text it cuts with an ellipsis on purpose (a lift's name under Next lift).
      const clipped = (scope) =>
        qa(`${scope} button, ${scope} .gy-lk, ${scope} .gy-lline, ${scope} .gy-lsv`)
          .filter((e) => {
            if (
              getComputedStyle(e).display === "none" ||
              !e.getClientRects().length ||
              e.querySelector(".gy-lnt small, .gy-llt")
            )
              return false;
            const rg = document.createRange();
            rg.selectNodeContents(e);
            const c = rg.getBoundingClientRect();
            const b = e.getBoundingClientRect();
            return (
              c.left < b.left - 1 || c.right > b.right + 1 || c.top < b.top - 1 || c.bottom > b.bottom + 1
            );
          })
          .map((e) => `${e.className}:${e.textContent.trim().slice(0, 24)}`);
      check(
        `text ${u}, ${innerWidth} wide: the overview is no wider than the screen`,
        document.documentElement.scrollWidth <= innerWidth && q("#sheet .sheet").scrollWidth <= innerWidth,
        q("#sheet .sheet").scrollWidth,
      );
      const rowsTxt = qa("#sheet .gy-ov .gy-lrow")
        .map((r) =>
          [r.querySelector(".gy-lk"), r.querySelector(".gy-ltx > b")]
            .filter(Boolean)
            .filter((e) => e.scrollHeight > e.clientHeight + 1)
            .map((e) => e.textContent.trim()),
        )
        .flat();
      check(
        `text ${u}: no row's label or name is cut off at the bottom`,
        !rowsTxt.length,
        rowsTxt.join(" | "),
      );
      await GW.open(panel._sheet.cur);
      check(
        `text ${u}, ${innerWidth} wide: the lift page is no wider than the screen`,
        q("#sheet .sheet").scrollWidth <= innerWidth,
        q("#sheet .sheet").scrollWidth,
      );
      const lastSet = GW.sets().at(-1)?.getBoundingClientRect();
      const bandTop = q("#sheet .gy-lctl").getBoundingClientRect().top;
      check(
        `text ${u}: today's sets clear the band when the page opens`,
        lastSet &&
          lastSet.bottom <= bandTop + 0.5 &&
          lastSet.top >= q("#sheet .gy-pghead").getBoundingClientRect().bottom - 0.5,
        `${lastSet?.top}-${lastSet?.bottom} / ${bandTop}`,
      );
      // The lift's name is always in view while the band is: in the header, whole or cut with an
      // ellipsis (its full name is the page's heading); the hero's name and best never half under it.
      const hbx = q("#sheet .gy-pghead").getBoundingClientRect();
      const lof = q("#sheet .gy-lhead .gy-lof");
      const lb = lof?.getBoundingClientRect();
      check(
        `text ${u}: the header names the lift`,
        lof &&
          lof.textContent === q("#sheet #sheet-title").textContent &&
          lb.top >= hbx.top &&
          lb.bottom <= hbx.bottom + 0.5 &&
          lb.width > 40,
        `${lof?.textContent} ${lb?.top}-${lb?.bottom} w${lb?.width}`,
      );
      const nb = q("#sheet .gy-lnameb").getBoundingClientRect();
      check(
        `text ${u}: the hero's name and best are not cut by the header`,
        nb.top >= hbx.bottom - 0.5 || nb.bottom <= hbx.bottom + 0.5,
        `${nb.top}-${nb.bottom} / ${hbx.bottom}`,
      );
      // The keyboard comes and goes (data-kb, as panel/chat.js sets it): today's sets are clear of
      // the band afterwards, and a tap aimed at the last set lands on it.
      const sheetEl = q("#sheet .sheet");
      sheetEl.toggleAttribute("data-kb", true);
      await sleep(400);
      sheetEl.scrollTop = sheetEl.scrollHeight;
      await sleep(300);
      sheetEl.toggleAttribute("data-kb", false);
      await sleep(500);
      const ls = GW.sets().at(-1).getBoundingClientRect();
      const bt = q("#sheet .gy-lctl").getBoundingClientRect().top;
      const hitKb = root().elementFromPoint(ls.left + 20, Math.min(ls.bottom - 6, bt - 4));
      check(
        `text ${u}: after the keyboard, the last set is clear of the band and takes a tap`,
        ls.bottom <= bt + 0.5 && hitKb?.closest?.(".gy-lset") === GW.sets().at(-1),
        `${ls.bottom} / ${bt} / ${hitKb?.className}`,
      );
      const cut = clipped("#sheet .gy-lctl");
      check(`text ${u}: nothing in the band is cut`, !cut.length, cut.join(" | "));
      const vals = GW.sets()
        .map((c) => c.querySelector(".gy-lsv"))
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => e.textContent);
      check(`text ${u}: every set's weight × reps shows whole`, !vals.length, vals.join(" | "));
      const wIn = q('#sheet [name="gym-w"]');
      wIn.value = "102.5";
      check(
        `text ${u}: a 5-character weight fits its field`,
        wIn.scrollWidth <= wIn.clientWidth + 1,
        `${wIn.scrollWidth} / ${wIn.clientWidth}`,
      );
      wIn.value = wIn.defaultValue;
      const P0 = GW.pos();
      q('#sheet .gy-lctl [data-action="log"]').click();
      await idle();
      await sleep(400);
      check(`text ${u}: Log set: nothing moved`, GW.pos() === P0, `${P0} -> ${GW.pos()}`);
      q('#sheet .gy-lctl [data-action="again"]').click();
      await idle();
      await sleep(400);
      check(`text ${u}: Same: nothing moved`, GW.pos() === P0, `${P0} -> ${GW.pos()}`);
      const step = qa('#sheet .gy-lctl [data-action="w"]').find((b) => Number(b.dataset.d) === -5);
      step.click();
      await sleep(200);
      q('#sheet .gy-lctl [data-action="log"]').click();
      await idle();
      await sleep(400);
      check(
        `text ${u}: a drop added: nothing moved`,
        GW.pos() === P0 && (!panel._gymDrops() || GW.sets().at(-1).classList.contains("drop")),
        `${P0} -> ${GW.pos()}`,
      );
      GW.sets()[0].click();
      await sleep(400);
      check(
        `text ${u}: editing a set: nothing moved`,
        panel._sheet.edit && GW.pos() === P0,
        `${P0} -> ${GW.pos()}`,
      );
      q('#sheet .gy-lctl [data-action="set-cancel"]').click();
      await sleep(300);
      panel._closeSheet();
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // ---- The band acts only on its own lift, and the quick line on the
  // overview acts on the lift marked Now. Use ?light&gymactive&tab=plan:gym&demo=gym-lift-fixes
  // (390 x 844). (1) A weight and reps typed on one lift and not logged never show on, or are
  // logged to, another lift with the same starting values, by every way of changing lift: Next
  // lift, Done, a row on the overview, the exercise list; back on the first lift they are gone
  // (by design: only Log set records a set; ‹ Lifts keeps them, that lift is still the user's). (2) The
  // overview's quick line without a name goes to the Now row's lift with its own reps, never to a
  // done lift the user only looked at; a named line changes only that lift (logged, not done, Now; the
  // old Now row becomes plain); with every lift done a line without a name is refused. (6) Add
  // your own opens the new lift's page. (7) The list opened by Next lift after the last lift goes
  // back to that lift's page; a set open for editing is closed when the user moves on. (8) The large
  // text rule for the L·R pill is the lift page's own. Results in __gymChecks.
  Object.assign(DEMOS, {
    "gym-lift-fixes": async () => {
      const results = (window.__gymChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const idle = () => until(() => !panel._gymPending().total && !panel._gymFlushing, 6000);
      const wait = (ms = 450) => sleep(ms * SLOW);
      const type = (name, v) => {
        const f = q(`#sheet [name="${name}"]`);
        f.value = String(v);
        f.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      };
      const field = (name) => q(`#sheet [name="${name}"]`)?.value;
      const logLabel = () =>
        q('#sheet .gy-lctl [data-action="log"]')?.textContent.replace(/\s+/g, " ").trim();
      const act = async (sel) => {
        const el = q(sel);
        if (!el) throw new Error(`no ${sel}`);
        el.click();
        await frames();
        await wait();
      };
      const setsOf = (id) =>
        (panel._gymActive().exercises || []).find((e) => e.exercise.id === id)?.sets || [];
      const doneIds = () => panel._gymDoneIds(panel._gymActive().id);
      panel._gymEnsure();
      await until(() => panel._gymS?.data?.active, 4000);
      await until(() => panel._gymLogS?.data, 4000);
      await panel._gymCatalogEnsure(true);
      await until(() => panel._gymCat?.items, 4000);
      const w0 = panel._gymActive();
      // Three lifts never done before (every first-time lift starts at 0 × 8), added at the end.
      const inWo = new Set(panel._gymEntries(w0).map((e) => e.exercise.id));
      const fresh = panel
        ._gymCatalog()
        .filter((e) => !e.archived && !inWo.has(e.id) && !e.last && !(e.last_sets || []).length)
        .slice(0, 3);
      for (const e of fresh) panel._gymAddPick(w0.id, e);
      check("three first-time lifts to compare", fresh.length === 3, fresh.length);
      const [A, B, C] = fresh.map((e) => e.id);
      panel._gymOpenWorkout();
      await until(() => q("#sheet .gy-ov"), 4000);
      await wait(600);
      const own = (id) => ({ w: "0", r: "8", label: "Log set 1 · BW × 8" });
      const fresh0 = (id, how) => {
        const o = own(id);
        check(
          `${how}: the next lift's fields are its own`,
          GW.onLift(id) &&
            field("gym-w") === o.w &&
            field("gym-r") === o.r &&
            logLabel() === o.label &&
            panel._sheet.w === 0 &&
            panel._sheet.r === 8,
          `${panel._sheet.cur === id} ${field("gym-w")} × ${field("gym-r")} / ${logLabel()} / ${panel._sheet.w}×${panel._sheet.r}`,
        );
      };
      // (1) Next lift.
      await GW.open(A);
      type("gym-w", 25);
      type("gym-r", 9);
      await wait(200);
      await act('#sheet .gy-lctl [data-action="l-next"]');
      fresh0(B, "typed on one lift, Next lift");
      const nB = setsOf(B).length;
      await act('#sheet .gy-lctl [data-action="log"]');
      await idle();
      await wait(300);
      const logged = setsOf(B).at(-1);
      check(
        "Next lift: Log set records the next lift's own values",
        setsOf(B).length === nB + 1 && Number(logged.weight) === 0 && Number(logged.reps) === 8,
        JSON.stringify(logged),
      );
      // Done (B has a set now): typed on B, Done goes on to C.
      type("gym-w", 35);
      type("gym-r", 11);
      await wait(200);
      await act('#sheet .gy-lctl [data-action="l-done"]');
      fresh0(C, "typed on one lift, Done");
      // A row on the overview: typed on C, ‹ Lifts keeps it for C; another lift's row (A) shows A's own.
      type("gym-w", 45);
      type("gym-r", 7);
      await wait(200);
      await GW.toList();
      await GW.open(C);
      check(
        "‹ Lifts and back into the same lift keeps what was typed for it",
        field("gym-w") === "45" && field("gym-r") === "7",
        `${field("gym-w")} × ${field("gym-r")}`,
      );
      await GW.toList();
      await GW.open(A);
      fresh0(A, "typed on one lift, back to the lifts, another lift's row");
      // The exercise list: typed on C, Next lift after the last opens the list; picking A (in the
      // workout already) opens A's page with A's own values.
      type("gym-w", 55);
      type("gym-r", 6);
      await wait(200);
      const lastId =
        GW.q("#sheet .gy-lift") &&
        panel
          ._gymDrawnOrder(panel._gymActive())
          .filter((id) => !doneIds().has(id))
          .at(-1);
      await GW.open(lastId);
      type("gym-w", 55);
      type("gym-r", 6);
      await wait(200);
      const nx = q('#sheet .gy-lctl [data-action="l-next"]');
      if (nx && /Add a/.test(nx.textContent)) {
        await act('#sheet .gy-lctl [data-action="l-next"]');
        check("Next lift after the last: the list", panel._sheet.view === "pick", panel._sheet.view);
        // (7) Back from that list: the lift page the user came from.
        await act("#sheet .gy-flow > .gy-subhead .gy-pgback");
        check(
          "Back from the list opened by Next lift: the lift page it came from",
          GW.onLift(lastId),
          `${panel._sheet.view} ${panel._sheet.cur === lastId}`,
        );
        // A set open for editing when Next lift opens the list: closed, not left open behind it.
        if (!GW.sets().length) {
          await act('#sheet .gy-lctl [data-action="log"]');
          await idle();
          await wait(300);
        }
        GW.sets()[0].click();
        await wait();
        check("a set open for editing on the last lift", panel._sheet.edit, panel._sheet.edit);
        await act('#sheet .gy-lctl [data-action="l-next"]');
        check(
          "Next lift to the list with a set open for editing: the edit is closed",
          panel._sheet.view === "pick" && !panel._sheet.edit,
          `${panel._sheet.view} ${panel._sheet.edit}`,
        );
        if (q('#sheet [data-action="all-areas"][data-v="1"]'))
          await act('#sheet [data-action="all-areas"][data-v="1"]');
        type("gym-q", (panel._gymExercise(A) || {}).name || "");
        await wait(300);
        const row = qa("#sheet .gy-exrow").find((r) => r.dataset.ex === A);
        if (row) {
          row.click();
          await frames();
          await wait();
          fresh0(A, "typed on one lift, the exercise list");
        } else check("the exercise list lists the lift", false, A);
      } else
        check(
          "Next lift on the last lift offers the empty slot (the fixture's day has one)",
          false,
          nx?.textContent,
        );
      // (7) A set open for editing is closed when the user moves on.
      await GW.open(B);
      GW.sets()[0].click();
      await wait();
      check("a set open for editing", panel._sheet.edit, panel._sheet.edit);
      await act('#sheet .gy-lctl [data-action="l-next"]');
      check(
        "moving on closes it",
        !panel._sheet.edit && !GW.sets().some((c) => c.classList.contains("on")),
        panel._sheet.edit,
      );
      // (2) The overview's quick line. Make lateral-raise-style the scene: mark the first lift done
      // (Done goes on), look at its done page, back: Now is the next lift; "25x12" goes to Now.
      const order = panel._gymDrawnOrder(panel._gymActive());
      const first = order[0];
      await GW.open(first);
      if (!setsOf(first).length) {
        await act('#sheet .gy-lctl [data-action="log"]');
        await idle();
      }
      await act('#sheet .gy-lctl [data-action="l-done"]');
      await GW.toList();
      await GW.open(first);
      check("a done lift opened to look at stays done", doneIds().has(first) && q("#sheet .gy-ldonetag"));
      await GW.toList();
      const nowId = q("#sheet .gy-lrow.now")?.dataset.ex;
      check(
        "the overview marks a lift that is not done as Now",
        nowId && nowId !== first && !doneIds().has(nowId),
        nowId,
      );
      const shape = () =>
        qa("#sheet .gy-ov .gy-lrow").map(
          (r) =>
            `${r.dataset.ex || r.querySelector("[data-ex]")?.dataset.ex || "slot"}:${r.className.replace(/\s+/g, " ")}:${Math.round(r.getBoundingClientRect().height)}`,
        );
      const before = shape();
      const nFirst = setsOf(first).length;
      const nNow = setsOf(nowId).length;
      const quick = async (text) => {
        type("gym-quick", text);
        q('#sheet form[data-form="gym-quick"] button[type="submit"]').click();
        await frames();
        await wait(500);
        if (q('#sheet [data-action="quick-yes"]')) {
          q('#sheet [data-action="quick-yes"]').click();
          await frames();
          await wait(300);
        }
        await idle();
        await wait(300);
      };
      await quick("25x12");
      check(
        "quick line without a name: logged to the Now lift",
        setsOf(nowId).length === nNow + 1 &&
          Number(setsOf(nowId).at(-1).weight) === 25 &&
          Number(setsOf(nowId).at(-1).reps) === 12,
        JSON.stringify(setsOf(nowId).at(-1)),
      );
      check(
        "quick line without a name: the done lift last looked at is untouched",
        setsOf(first).length === nFirst && doneIds().has(first),
        `${setsOf(first).length} ${doneIds().has(first)}`,
      );
      const after = shape();
      const changed = before.filter(
        (x, i) =>
          x.replace(/:\d+$/, "").split(":").slice(0, 2).join(":") !==
            (after[i] || "").replace(/:\d+$/, "").split(":").slice(0, 2).join(":") ||
          x.split(":").at(-1) !== (after[i] || "").split(":").at(-1),
      );
      check("quick line without a name: no row changed kind or height", !changed.length, changed.join(" | "));
      // A named line without reps ("<lift> 30"): that lift's own last reps.
      const named = panel
        ._gymEntries(panel._gymActive())
        .find(
          (e) =>
            e.exercise.id !== nowId &&
            e.exercise.id !== first &&
            solAppMains(e.sets) &&
            panel._gymExercise(e.exercise.id),
        );
      if (named) {
        const ownR = Number(named.sets.filter((x) => x.drop_of == null).at(-1).reps);
        panel._sheet.r = ownR === 3 ? 4 : 3;
        const n0 = setsOf(named.exercise.id).length;
        const b2 = shape();
        await quick(`${named.exercise.name.toLowerCase()} 30`);
        const got = setsOf(named.exercise.id).at(-1);
        check(
          "a named line without reps takes that lift's own last reps",
          setsOf(named.exercise.id).length === n0 + 1 &&
            Number(got.reps) === ownR &&
            Number(got.weight) === 30,
          `${JSON.stringify(got)} / ${ownR}`,
        );
        const a2 = shape();
        const nowNew = q("#sheet .gy-lrow.now")?.dataset.ex;
        const other = b2.filter((x, i) => {
          const id = x.split(":")[0];
          return id !== named.exercise.id && id !== nowId && x !== a2[i];
        });
        const oldNowRow = a2.find((x) => x.startsWith(`${nowId}:`)) || "";
        check(
          "a named line changes only that lift (logged, not done, Now) and the old Now row (no longer Now)",
          nowNew === named.exercise.id &&
            !doneIds().has(named.exercise.id) &&
            !/\bnow\b/.test(oldNowRow.split(":")[1] || "") &&
            !other.length,
          `${nowNew} / ${oldNowRow} / ${other.join(" | ")}`,
        );
      } else check("a started lift to name", false);
      // Every lift done: a line without a name is refused.
      for (const id of panel._gymDrawnOrder(panel._gymActive()))
        if (setsOf(id).length) panel._gymDoneMark(panel._gymActive().id, id, true);
      for (const e of panel._gymEntries(panel._gymActive()))
        if (!e.sets.length)
          panel._gymPicksSet(
            panel._gymActive().id,
            panel._gymPicks(panel._gymActive().id).filter((p) => p.id !== e.exercise.id),
          );
      panel._sheet.cur = null;
      panel._queueRender(true);
      await wait();
      const total = panel._gymActive().set_count;
      await quick("40x10");
      check(
        "every lift done: a line without a name logs nothing and says what it needs",
        panel._gymActive().set_count === total && /name the lift/i.test(panel._toast || ""),
        `${total} -> ${panel._gymActive().set_count} / ${panel._toast}`,
      );
      // (6) Add your own opens the new lift's page.
      await act("#sheet .gy-ladd");
      await act('#sheet [data-action="custom"]');
      type("gym-cname", "Landmine press demo");
      q('#sheet [data-action="pick-muscle"][data-m="chest"]').dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
      await wait(300);
      // Save is the page header's (a submit button for the form, outside it).
      q(
        '#sheet button[type="submit"][form="gy-custom-form"], #sheet form[data-form="gym-custom"] button[type="submit"]',
      ).click();
      await until(() => GW.onLift(), 4000);
      await wait();
      const mine = panel._gymCatalog().find((e) => e.name === "Landmine press demo");
      check(
        "Add your own: the new lift's page",
        mine &&
          GW.onLift(mine.id) &&
          !doneIds().has(mine.id) &&
          q("#sheet #sheet-title")?.textContent === "Landmine press demo",
        `${panel._sheet.view} ${q("#sheet #sheet-title")?.textContent}`,
      );
      // (8) The large text rule for the L·R pill belongs to the lift page's band only.
      const css = [...root().querySelectorAll("style")].map((x) => x.textContent).join("");
      check(
        "large text: the L·R pill rule is scoped to the lift page",
        !/:host\(\[bigtext\]\) \.gy-side \{/.test(css) &&
          /:host\(\[bigtext\]\) \.gy-lctl \.gy-side \{/.test(css),
      );
      panel._closeSheet();
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // ---- The lift page's To beat section (panel/gym-lift.js _gymLiftRecords). Use
  // ?light&gymactive&tab=plan:gym&demo=gym-lift-records (390 x 844; also dark, 360 at u=1.5, 430
  // at 0.85, sideways and ?gymnolog). The name stands alone (no "Best:" line). Against the fake's
  // set log, worked out here on its own: the section's chips are To beat's (last time's sets in
  // order, its date, the target badge on the set to beat, a chip still fills the logger), Heaviest
  // the server's heaviest set, Most at <weight> the most reps in one main set at the target chip's
  // weight. The weight stepper, a set logged (heavier and longer than any before), Same and a set
  // edited change nothing in the records (their markup and box) or the section's box. A bodyweight
  // lift: one Most reps tile (BW × n). A lift never done: one First time card. The section has one
  // height in every state, and nothing in it is cut. With ?gymnolog (no set log) a line and
  // To beat row stay. Results in __gymChecks.
  Object.assign(DEMOS, {
    "gym-lift-records": async () => {
      const results = (window.__gymChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const idle = () => until(() => !panel._gymPending().total && !panel._gymFlushing, 6000);
      const nolog = params.has("gymnolog") || params.has("gymold");
      panel._gymEnsure();
      await until(() => panel._gymS?.data?.active, 4000);
      if (!nolog) await until(() => panel._gymLogS?.data, 4000);
      await panel._gymCatalogEnsure(true);
      await until(() => panel._gymCat?.items, 4000);
      const w0 = panel._gymActive();
      panel._gymOpenWorkout();
      await until(() => q("#sheet .gy-ov"), 4000);
      await sleep(500);
      const cur = panel._sheet.cur;
      await GW.open(cur);
      if (nolog) {
        check("no set log: no To beat section", !q("#sheet .gy-lrec"));
        check(
          "no set log: a line under the name",
          q("#sheet .gy-lnameb .gy-lbest"),
          q("#sheet .gy-lnameb")?.textContent,
        );
        panel._closeSheet();
        const failed = results.filter((r) => !r.ok);
        if (failed.length) throw new Error(`${failed.length} failed`);
        return;
      }
      const log = panel._gymLogS.data;
      const t0 = Date.parse(w0.started_at);
      const isDrop = (s) => s.drop_of != null;
      const repsOf = (s) =>
        s.reps_left != null && s.reps_right != null ? Math.min(s.reps_left, s.reps_right) : Number(s.reps);
      const wt = (n) => (Number(n) > 0 ? String(Number(n)) : "BW");
      const short = (iso) =>
        new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
      const before = log.workouts
        .filter((o) => o.id !== w0.id && Date.parse(o.started_at) < t0)
        .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
      const mine = (o, id) => (o.sets || []).filter((s) => s.exercise_id === id && !isDrop(s));
      const tiles = () => qa("#sheet .gy-lrec .gy-lrt");
      const tileOf = (k) => q(`#sheet .gy-lrec .gy-lrt.${k}`);
      const val = (t) => t?.querySelector(".gy-lrv")?.textContent.replace(/\s+/g, "") || "";
      const dat = (t) => t?.querySelector(".gy-lrd")?.textContent || "";
      // A box in the page (its screen place plus the page's scroll: the page may scroll a new set
      // into view, which moves everything together).
      const box = (el) => {
        const r = el?.getBoundingClientRect();
        const st = q("#sheet .sheet")?.scrollTop || 0;
        return r
          ? [r.left, r.top + st, r.width, r.height].map((v) => Math.round(v * 4) / 4).join(",")
          : "none";
      };
      const recs = () => {
        const r = q("#sheet .gy-lrec .gy-lrrow");
        return r ? `${r.outerHTML}|${box(r)}|${box(q("#sheet .gy-lrec"))}` : "none";
      };
      const height = () => Math.round(q("#sheet .gy-lrec").getBoundingClientRect().height * 4) / 4;
      const cut = () =>
        qa(
          "#sheet .gy-lrec .gy-lrk, #sheet .gy-lrec .gy-lrvl, #sheet .gy-lrec .gy-lrkt, #sheet .gy-lrec .gy-lrlab, #sheet .gy-lrft b, #sheet .gy-lrft small",
        )
          .filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)
          .map((e) => e.textContent);
      check(
        "the name stands alone: no Best line under it",
        q("#sheet .gy-lnameb") && !q("#sheet .gy-lnameb .gy-lbest") && !q("#sheet .gy-lnameb + .gy-lrec"),
        q("#sheet .gy-lnameb")?.outerHTML.slice(0, 120),
      );
      check(
        "the section is in To beat's place, after the muscles and before today's sets",
        q("#sheet .gy-lbeat > .gy-lrec") &&
          q("#sheet .gy-lhero").compareDocumentPosition(q("#sheet .gy-lrec")) &
            Node.DOCUMENT_POSITION_FOLLOWING &&
          q("#sheet .gy-lrec").compareDocumentPosition(q("#sheet .gy-lsets")) &
            Node.DOCUMENT_POSITION_FOLLOWING &&
          !q("#sheet .gy-lift .gy-prev"),
      );
      // (1) Last time: the chips of To beat's workout, with its date and the target badge.
      const lastW = [...before].reverse().find((o) => mine(o, cur).length);
      const lastSets = (lastW.sets || []).filter((s) => s.exercise_id === cur);
      const chips = qa("#sheet .gy-lrec .gy-lrchips .gy-lastset");
      check(
        "last time's sets as chips, in order, with drops marked",
        chips.length === lastSets.length &&
          chips.every((c, k) =>
            c.textContent
              .replace(/\s+/g, "")
              .startsWith(
                `${isDrop(lastSets[k]) ? "↘" : ""}${wt(lastSets[k].weight)}×${repsOf(lastSets[k])}`.replace(
                  /^↘/,
                  isDrop(lastSets[k]) ? "↘" : "",
                ),
              ),
          ),
        `${chips.map((c) => c.textContent).join(" ")} / ${lastSets.map((x) => `${x.weight}x${x.reps}`).join(" ")}`,
      );
      check(
        "the label says To beat and last time's date",
        q("#sheet .gy-lrlab b")?.textContent === "To beat" &&
          q("#sheet .gy-lrlab small")?.textContent === short(lastW.habit_day),
        q("#sheet .gy-lrlab")?.textContent,
      );
      const tgtChip = q("#sheet .gy-lrec .gy-target");
      check("the set to beat carries the badge", tgtChip && tgtChip.querySelector(".gy-tgt"));
      const hv = log.bests[cur].heaviest;
      check("two record tiles for a weighted lift", tiles().length === 2, tiles().length);
      check(
        "Heaviest: the server's heaviest set and its date",
        val(tileOf("heavy")) === `${wt(hv.weight)}×${repsOf(hv)}` &&
          dat(tileOf("heavy")) === short(hv.date) &&
          /Heaviest/.test(tileOf("heavy").textContent),
        `${val(tileOf("heavy"))} ${dat(tileOf("heavy"))} / ${JSON.stringify(hv)}`,
      );
      const W = Number((tgtChip?.textContent || "").split(/[×x]/)[0]);
      let most = null;
      for (const o of before)
        for (const s of [...(o.sets || [])].sort((a, b) => a.position - b.position))
          if (
            s.exercise_id === cur &&
            !isDrop(s) &&
            Number(s.weight) === W &&
            (!most || repsOf(s) > most.reps)
          )
            most = { reps: repsOf(s), date: o.habit_day };
      check(
        "Most at the target chip's weight: the most reps in one main set there, and its date",
        most &&
          tileOf("reps").querySelector(".gy-lrkt")?.textContent === `Most at ${W}` &&
          val(tileOf("reps")) === `${most.reps}${most.reps === 1 ? "rep" : "reps"}` &&
          dat(tileOf("reps")) === short(most.date),
        `${tileOf("reps")?.textContent} / ${W} ${JSON.stringify(most)}`,
      );
      check(
        "spoken: each tile says its label, set and date",
        /^Heaviest, .+ pounds for \d+, [A-Z][a-z]+ \d+$/.test(tileOf("heavy").getAttribute("aria-label")) &&
          /^Most reps at .+, \d+.*, [A-Z][a-z]+ \d+$/.test(tileOf("reps").getAttribute("aria-label")) &&
          /^To beat, last time on [A-Z][a-z]+ \d+, and your records$/.test(
            q("#sheet .gy-lrec").getAttribute("aria-label"),
          ),
        `${tileOf("heavy").getAttribute("aria-label")} / ${tileOf("reps").getAttribute("aria-label")} / ${q("#sheet .gy-lrec").getAttribute("aria-label")}`,
      );
      check(
        "the section is no wider than the screen and nothing in it is cut",
        q("#sheet .gy-lrec").getBoundingClientRect().right <= innerWidth && !cut().length,
        cut().join(" | "),
      );
      const H = height();
      // A chip still fills the logger.
      const first = chips.find((c) => !c.classList.contains("drop"));
      const fi = Number(first.dataset.i);
      first.click();
      await frames();
      await sleep(300);
      check(
        "a chip fills the logger with its set",
        Number(q('#sheet [name="gym-w"]').value) === Number(lastSets[fi].weight) &&
          Number(q('#sheet [name="gym-r"]').value) === repsOf(lastSets[fi]),
        `${q('#sheet [name="gym-w"]').value} × ${q('#sheet [name="gym-r"]').value}`,
      );
      // (2) Nothing in the records changes under the user's finger.
      const S0 = recs();
      const step = qa('#sheet .gy-lctl [data-action="w"]').find((b) => Number(b.dataset.d) === 5);
      const w1 = Number(q('#sheet [name="gym-w"]').value);
      step.click();
      await frames();
      await sleep(300);
      check(
        "the weight stepper moved",
        Number(q('#sheet [name="gym-w"]').value) === w1 + 5 || Number(panel._sheet.w) === w1 + 5,
        `${panel._sheet.w} ${q('#sheet [name="gym-w"]').value}`,
      );
      check(
        "the weight stepper changes nothing in the records or the section's box",
        recs() === S0,
        recs().slice(-60),
      );
      const f = q('#sheet [name="gym-r"]');
      f.value = "30";
      f.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      const fw = q('#sheet [name="gym-w"]');
      fw.value = String(Number(hv.weight) + 50);
      fw.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      await sleep(300);
      const n0 = (panel._gymActive().exercises.find((e) => e.exercise.id === cur)?.sets || []).length;
      q('#sheet .gy-lctl [data-action="log"]').click();
      await idle();
      await sleep(500);
      const setsNow = panel._gymActive().exercises.find((e) => e.exercise.id === cur)?.sets || [];
      check(
        "a set heavier and longer than any before was logged",
        setsNow.length === n0 + 1 && Number(setsNow.at(-1).weight) === Number(hv.weight) + 50,
        JSON.stringify(setsNow.at(-1)),
      );
      check(
        "logging a set changes nothing in the records or the section's box",
        recs() === S0,
        recs().slice(-60),
      );
      q('#sheet .gy-lctl [data-action="again"]').click();
      await idle();
      await sleep(400);
      check("Same changes nothing in the records", recs() === S0, recs().slice(-60));
      GW.sets()[0].click();
      await sleep(400);
      check(
        "editing a set changes nothing in the records",
        panel._sheet.edit && recs() === S0,
        recs().slice(-60),
      );
      q('#sheet .gy-lctl [data-action="set-cancel"]').click();
      await sleep(300);
      await GW.toList();
      await GW.open(cur);
      check(
        "back and in again: the same records",
        val(tileOf("heavy")) === `${wt(hv.weight)}×${repsOf(hv)}` && height() === H,
        `${val(tileOf("heavy"))} ${height()}`,
      );
      // (3) A bodyweight lift (never done with weight): one Most reps tile.
      const bwId = Object.keys(log.bests).find(
        (k) =>
          log.bests[k].heaviest &&
          !(Number(log.bests[k].heaviest.weight) > 0) &&
          panel._gymExercise(k) &&
          before.some((o) => mine(o, k).length),
      );
      if (bwId) {
        if (!panel._gymEntries(panel._gymActive()).some((e) => e.exercise.id === bwId))
          panel._gymAddPick(w0.id, panel._gymExercise(bwId));
        await sleep(200);
        await GW.toList();
        await GW.open(bwId);
        const bh = log.bests[bwId].heaviest;
        check(
          "bodyweight: one Most reps tile (BW × n) under the chips",
          tiles().length === 1 &&
            /Most reps/.test(tileOf("heavy").textContent) &&
            val(tileOf("heavy")) === `BW×${repsOf(bh)}` &&
            qa("#sheet .gy-lrec .gy-lastset").length > 0,
          `${tiles().length} ${tileOf("heavy")?.textContent}`,
        );
        check("bodyweight: the same height", height() === H, `${height()} / ${H}`);
        check("bodyweight: nothing cut", !cut().length, cut().join(" | "));
      } else check("a bodyweight lift in the fake's history", false);
      // (4) A lift never done: one First time card, the same height.
      const inWo = new Set(panel._gymEntries(panel._gymActive()).map((e) => e.exercise.id));
      const fresh = panel
        ._gymCatalog()
        .find(
          (e) =>
            !e.archived && !inWo.has(e.id) && !log.bests[e.id] && !before.some((o) => mine(o, e.id).length),
        );
      panel._gymAddPick(w0.id, fresh);
      await sleep(200);
      await GW.toList();
      await GW.open(fresh.id);
      check(
        "first time: one quiet First time card",
        q("#sheet .gy-lrec.first .gy-lrfirst") &&
          !tiles().length &&
          /First time/.test(q("#sheet .gy-lrec").textContent),
        q("#sheet .gy-lrec")?.textContent,
      );
      check("first time: the same height", height() === H, `${height()} / ${H}`);
      check("first time: nothing cut", !cut().length, cut().join(" | "));
      const F0 = q("#sheet .gy-lrec").outerHTML + box(q("#sheet .gy-lrec"));
      q('#sheet .gy-lctl [data-action="log"]').click();
      await idle();
      await sleep(400);
      check(
        "first time: logging the first set changes nothing in the card",
        q("#sheet .gy-lrec").outerHTML + box(q("#sheet .gy-lrec")) === F0,
      );
      panel._closeSheet();
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // ---- end of agent W's block.
  // The Back Tap link on a fresh load, the path the iPhone always takes. Use
  // ?light&fakemic&capture=voice&x=1&demo=capture-fresh (or fakemic=refuse): the link is in the
  // address when the element connects, before hass and the first load. The checks run once the
  // first data load and render are done (the demo runner waits for them). Results in
  // window.__capChecks.
  Object.assign(DEMOS, {
    "capture-fresh": async () => {
      const results = (window.__capChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 200) });
      const mic = window.__mic;
      if (!mic) throw new Error("load with ?fakemic");
      const q = (sel) => root().querySelector(sel);
      check(
        "link leaves the address, other parameters kept",
        !/capture=/.test(location.search) &&
          /[?&]x=1(&|$)/.test(location.search) &&
          /[?&]demo=capture-fresh/.test(location.search),
        location.search,
      );
      check("one microphone request", mic.calls === 1, JSON.stringify(mic.log));
      check("first render and data load done", panel._data && q("#content [data-sec]"));
      check("the chat sheet is the capture chat", panel._sheet?.kind === "capture", panel._sheet?.kind);
      check("the chat is drawn in the shadow DOM", q("#sheet .sheet-body .chat-composer"));
      if (mic.refuse) {
        check("refused: nothing stuck", !panel._rec && !panel._recStarting);
        check("refused: mic ready", q('#sheet [data-act="voice-start"]') && !q("#sheet .chat-mic.rec"));
        check("refused: toast", panel._toast === "Tap the mic to record.", panel._toast);
      } else {
        check(
          "still recording after the first load and render",
          panel._rec?.recorder.state === "recording" && mic.recorders === 1,
          `${panel._rec?.recorder.state} recorders=${mic.recorders}`,
        );
        check("the stop button is drawn", q('#sheet [data-act="voice-stop"]'));
        const sent = () => window.CALLS.filter((c) => c.type === "sol_habits/capture_voice").length;
        q('#sheet [data-act="voice-stop"]').click();
        await until(() => sent() > 0, 3000);
        await sleep(500);
        check("Stop sends exactly one voice note", sent() === 1 && !panel._rec, sent());
      }
      panel._closeSheet();
      const failed = results.filter((r) => !r.ok);
      if (failed.length) throw new Error(`${failed.length} failed`);
    },
  });
  // Year in grades (panel/year-grades.js), from Progress → Grades (?tab=progress:grades).
  // The Month | Year control opens a page with the standard header (‹ Grades, the year, no
  // action), this month's grades are not read again and last month is read once; while it is
  // on its way every control already has its box and keeps it when it lands; a
  // month row picks the month, a day picks the day and the fixed line names its grade in words;
  // Open day draws the existing grade sheet over the page and dismissing it comes back to the
  // page where it was; Back leaves to Grades and forgets the visit. With ?ygfail (year-grades-fail)
  // the page's read of last month fails: its squares show "couldn't load", the status row says
  // so with one Retry, and Retry reads it again. A failure throws with the failed checks' names.
  // Grades itself reads earlier months (the category trends), so the failure is aimed at the
  // next month_grades call once those have settled, not at a count from page load.
  Object.assign(DEMOS, {
    "year-grades": async () => {
      const results = (window.__ygChecks = []);
      const check = (name, ok, extra = "") =>
        results.push({ name, ok: Boolean(ok), extra: String(extra).slice(0, 200) });
      const q = (sel) => root().querySelector(sel);
      const qa = (sel) => [...root().querySelectorAll(sel)];
      const fail = new URLSearchParams(location.search).has("ygfail");
      const reads = () => window.CALLS.filter((c) => c.type === "sol_habits/month_grades");
      const today = panel._data?.habit_day?.current_day || fixtures.grades.current_day;
      const year = today.slice(0, 4);
      const d0 = new Date(Number(year), Number(today.slice(5, 7)) - 2, 1);
      const prev = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, "0")}`;
      const yr = q('#content [data-act="yg"][data-action="open"]');
      check(
        "Grades has Month | Year, Month pressed",
        yr && q('#content .yg-range [aria-pressed="true"]')?.textContent === "Month",
        yr?.outerHTML,
      );
      // Last month arrives late, so the page is measured before and after it lands.
      for (let n = -1; n !== reads().length;) {
        n = reads().length;
        await sleep(600);
      }
      window.previewNet.slow["month_grades"] = 1500;
      if (fail) window.previewNet.fail.push(`month_grades@${(window.previewNet.seen.month_grades || 0) + 1}`);
      const before = reads().length;
      yr?.click();
      await until(() => q("#sheet .yg-card"), 3000);
      await sleep(200);
      const sheet = q("#sheet .sheet");
      check("it is a page with the standard header", sheet?.dataset.page === "head", sheet?.dataset.page);
      check(
        "Back names Grades",
        q("#sheet .pg-back span")?.textContent === "Grades",
        q("#sheet .pg-back span")?.textContent,
      );
      check(
        "the title is the year, once",
        q("#sheet-title")?.textContent === year && qa("#sheet-title").length === 1,
        q("#sheet-title")?.textContent,
      );
      check("no header action (Open day is the page's one action)", !q("#sheet .pg-slot button"));
      check(
        "twelve month rows, the current month picked",
        qa("#sheet .yg-row").length === 12 &&
          q("#sheet .yg-row.on")?.dataset.m === String(Number(today.slice(5, 7)) - 1),
      );
      const box = () =>
        qa(
          "#sheet .yg-row, #sheet .yg-status, #sheet .yg-d, #sheet .yg-open, #sheet .yg-lg, #sheet .yg-run, #sheet .yg-facts",
        ).map((e) => {
          const r = e.getBoundingClientRect();
          return [
            e.className.split(" ")[0],
            Math.round(r.left),
            Math.round(r.top),
            Math.round(r.width),
            Math.round(r.height),
          ].join(",");
        });
      const early = box();
      check(
        "last month is on its way: its squares say loading",
        qa(`#sheet .yg-row[data-m="${d0.getMonth()}"] .q.ld`).length > 0 &&
          /Loading/.test(q("#sheet .yg-stt")?.textContent || ""),
        q("#sheet .yg-stt")?.textContent,
      );
      await until(() => !/Loading/.test(q("#sheet .yg-stt")?.textContent || ""), 6000);
      await sleep(300);
      const late = box();
      const moved = early.filter((b, i) => b !== late[i]);
      check(
        "nothing moved when last month landed",
        early.length === late.length && !moved.length,
        JSON.stringify(moved.slice(0, 3)),
      );
      const mine = reads().slice(before);
      check(
        "one read: last month, by day; this month reused",
        mine.length === (fail ? 1 : 1) && mine[0]?.day === `${prev}-01`,
        JSON.stringify(mine),
      );
      if (fail) {
        check(
          "couldn't load: the status row says so, one Retry",
          /Couldn't load/.test(q("#sheet .yg-stt")?.textContent || "") && qa("#sheet .yg-retry").length === 1,
          q("#sheet .yg-status")?.textContent,
        );
        check(
          "its squares are in the couldn't-load look",
          qa(`#sheet .yg-row[data-m="${d0.getMonth()}"] .q.err`).length > 0,
        );
        window.previewNet.slow["month_grades"] = 0;
        q("#sheet .yg-retry").click();
        await until(() => /Tap a month/.test(q("#sheet .yg-stt")?.textContent || ""), 4000);
        check(
          "Retry reads it again and it shows",
          reads().slice(before).length === 2 &&
            qa(`#sheet .yg-row[data-m="${d0.getMonth()}"] .q[class*="b-"]`).length > 0,
          JSON.stringify(reads().slice(before)),
        );
      }
      // Pick last month, then its 21st (a graded day in the fixtures).
      q(`#sheet .yg-row[data-m="${d0.getMonth()}"]`).click();
      await sleep(400);
      check(
        "a month row picks the month",
        q("#sheet .yg-row.on")?.dataset.m === String(d0.getMonth()) &&
          /^\S+ \d{4}$/.test(q("#sheet .yg-mhead b")?.textContent || ""),
        q("#sheet .yg-mhead b")?.textContent,
      );
      const dayIso = `${prev}-21`;
      const detH = q("#sheet .yg-detail").getBoundingClientRect().height;
      q(`#sheet .yg-d[data-day="${dayIso}"]`).click();
      await sleep(400);
      const letter = fixtures.gradesFor(dayIso).days[20].letter;
      check(
        "a day picks the day; the line states its grade in words",
        q(`#sheet .yg-d[data-day="${dayIso}"]`)?.classList.contains("sel") &&
          q("#sheet .yg-dt span")?.textContent.startsWith(`${letter} · `) &&
          q("#sheet .yg-dot")?.textContent === letter,
        q("#sheet .yg-detail")?.textContent,
      );
      check(
        "the line keeps its height",
        Math.abs(q("#sheet .yg-detail").getBoundingClientRect().height - detH) < 0.5,
      );
      check("Open day can act", q("#sheet .yg-open") && !q("#sheet .yg-open").disabled);
      const sc = q("#sheet .sheet");
      sc.scrollTop = 400;
      await sleep(200);
      const top = sc.scrollTop;
      q("#sheet .yg-open").click();
      await until(() => panel._sheet?.kind === "grade", 2000);
      await sleep(400);
      check(
        "Open day shows that day's grade as a page over the year, Back to Year",
        panel._sheet?.kind === "grade" &&
          panel._sheet.day === dayIso &&
          panel._sheet.prev?.kind === "year-grades" &&
          /21/.test(q("#sheet-title")?.textContent || "") &&
          /Year/.test(q("#sheet .pg-back")?.textContent || "") &&
          root().querySelectorAll("#sheet-title").length === 1,
        q("#sheet-title")?.textContent,
      );
      q("#sheet .pg-back").click();
      await until(() => panel._sheet?.kind === "year-grades", 2000);
      await sleep(500);
      check(
        "closing it comes back to the page where it was",
        panel._sheet?.kind === "year-grades" &&
          Math.abs(q("#sheet .sheet").scrollTop - top) < 2 &&
          q(`#sheet .yg-d[data-day="${dayIso}"]`)?.classList.contains("sel"),
        `${q("#sheet .sheet")?.scrollTop} vs ${top}`,
      );
      // A rest day and a day before grading: no Open day.
      q(`#sheet .yg-d[data-day="${prev}-23"]`).click();
      await sleep(300);
      check(
        "a rest day says so, nothing to open",
        /rest/i.test(q("#sheet .yg-detail")?.textContent || "") && q("#sheet .yg-open").disabled,
      );
      q(`#sheet .yg-d[data-day="${prev}-05"]`).click();
      await sleep(300);
      check(
        "a day before grading says so",
        /Before grading began/.test(q("#sheet .yg-detail")?.textContent || "") &&
          q("#sheet .yg-open").disabled,
      );
      check(
        "the legend names every bucket",
        qa("#sheet .yg-lg b")
          .map((b) => b.textContent)
          .join() === "A,B,C,D,F,None",
      );
      const n = reads().length;
      q("#sheet .pg-back").click();
      await until(() => !panel._sheet, 2000);
      await sleep(300);
      check(
        "Back goes to Grades and forgets the visit",
        !panel._sheet && !panel._yg && q('#content [data-act="yg"][data-action="open"]'),
      );
      check("no read after leaving", reads().length === n);
      const failed = results.filter((r) => !r.ok);
      if (failed.length)
        throw new Error(
          `${failed.length} failed: ${failed
            .map((f) => `${f.name} [${f.extra}]`)
            .join(" | ")
            .slice(0, 600)}`,
        );
    },
  });
  // Helpers for the sheet and player demos.
  Object.assign(h, {
    // The habit library is a page now, so an ordinary sheet is the habit sheet
    // (one habit of today); "long" is Needs attention (a sheet long enough to scroll).
    async sheet(kind) {
      const habit = () =>
        panel._openHabitSheet((panel._habitSource()?.today || []).find((x) => x.occurrence)?.habit.id);
      if (kind === "long") panel._perform("attention", {});
      else if (!panel._sheet) habit();
      await until(() => root().querySelector("#sheet .sheet-body")?.children.length, 3000);
      await sleep(700 * SLOW);
    },
    grab: () => root().querySelector("#sheet .grab"),
    inSheet(sel) {
      const el = root().querySelector(`#sheet .sheet-body ${sel.split(",").join(", #sheet .sheet-body ")}`);
      if (!el) throw new Error(`nothing for ${sel}`);
      return el;
    },
    async tap(sel) {
      const el = root().querySelector(`#sheet ${sel}`);
      if (!el) throw new Error(`no ${sel}`);
      const [x, y] = h.at(el);
      h.target = el;
      h.down(x, y);
      await sleep(40);
      h.up(x, y);
      el.click();
      h.target = null;
    },
    // Vertical pointer drag on `el` through the offsets `dys`, 16 ms apart (x slowmo unless fast).
    async vdrag(el, dys, { hold = 0, fast = false } = {}) {
      const [x, y0] = h.at(el);
      h.target = el;
      const step = () => sleep(fast ? 16 : 16 * SLOW);
      h.down(x, y0);
      await step();
      let y = y0;
      for (const dy of dys) {
        y = y0 + dy;
        h.move(x, y);
        await step();
      }
      for (let i = 0; i < hold; i++) {
        h.move(x, y);
        await step();
      }
      h.up(x, y);
      h.target = null;
    },
    // Horizontal pointer drag (the player's step card), ease-out like h.drag.
    async hdrag(el, dx, steps = 14, { hold = 0 } = {}) {
      const [x0, y] = h.at(el, 0.4, 0.5);
      h.target = el;
      h.down(x0, y);
      await sleep(16 * SLOW);
      let x = x0;
      for (let i = 1; i <= steps; i++) {
        x = x0 + dx * (1 - (1 - i / steps) ** 2);
        h.move(x, y);
        await sleep(16 * SLOW);
      }
      for (let i = 0; i < hold; i++) {
        h.move(x, y);
        await sleep(16 * SLOW);
      }
      h.up(x, y);
      h.target = null;
    },
    // A one-finger touch drag (TouchEvents, as the content path listens for), 16 ms x slowmo apart.
    async touchDrag(el, dys, { onMove = null } = {}) {
      const [x, y0] = h.at(el, 0.5, 0.3);
      const mk = (y) =>
        typeof Touch === "function"
          ? new Touch({ identifier: 5, target: el, clientX: x, clientY: y })
          : document.createTouch(window, el, 5, x, y, x, y);
      const send = (type, y, list) =>
        el.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            composed: true,
            cancelable: true,
            touches: list,
            targetTouches: list,
            changedTouches: [mk(y)],
          }),
        );
      send("touchstart", y0, [mk(y0)]);
      let y = y0;
      for (const dy of dys) {
        await sleep(16 * SLOW);
        y = y0 + dy;
        send("touchmove", y, [mk(y)]);
        onMove?.(dy);
      }
      send("touchend", y, []);
    },
  });
  (async () => {
    const ready = await window.previewReady;
    if (ready !== "ok" && ready !== "none") throw new Error(`preview not ready: ${ready}`);
    await until(() => panel._data && root()?.querySelector("#content [data-sec]"));
    await sleep(600 * SLOW); // the tab's own entrance
    const run = DEMOS[demoName];
    if (!run) throw new Error(`unknown demo ${demoName}`);
    html.setAttribute("data-demo", "running");
    await run(h);
    html.setAttribute("data-demo", "released");
    await h.settle();
    html.setAttribute("data-demo", "done");
  })().catch((e) => {
    console.error("demo failed", e);
    html.setAttribute("data-demo", `error:${e.message}`);
  });
}
