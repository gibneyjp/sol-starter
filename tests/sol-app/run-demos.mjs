// Runs the preview's self-checks in headless Chrome and fails when one fails: every entry of DEMOS
// below. Most are scripted in tests/sol-app/preview/demos.js; the ones with `drive` run from here,
// with real touch input at absolute screen points.
//
// Nothing listens on a port: Chrome opens the preview from disk and is driven over a pipe. Skips
// with a message, and exit 0, when no Chrome is found. Chrome runs with background throttling off:
// a page it treats as hidden has its timers paused, which fails timing checks.
//
//   node tests/sol-app/run-demos.mjs               all of them, four at a time (several minutes)
//   node tests/sol-app/run-demos.mjs scroll-reach  one or more of them
//   CHROME=/path/to/chrome node tests/sol-app/run-demos.mjs
//   SOL_APP_DEMOS=0 sh tests/test-sol-app.sh       skip them in the test script
//   SOL_APP_DEMO_AT=01:30 node ...                 every page's clock starts at 01:30 today
//   SOL_APP_DEMO_TRACE=1 node ... <name>           each check as it happens, with its time
//   SOL_APP_DEMO_RETRY=0 node ...                  no retry alone for a demo that timed out
// A demo that runs out of time beside the others (no check failed) runs once more alone at the
// end; its line says so, and a failed check is never retried.
//
// A demo is a preview query (the page plays it: ?demo=<name>), or { q, at, drive }: `at` "HH:MM"
// starts the page's clock at that local time today; `width` and `height` set the screen.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const DEMOS = {
  "home-stable": "?dark&tab=home&demo=home-stable",
  "scroll-reach": "?busy&tab=plan:today&demo=scroll-reach",
  "gesture-resets": "?light&tab=plan:today&longroutine&demo=gesture-resets",
  "render-deferred": "?light&tab=plan&demo=render-deferred",
  "deep-work": "?light&dw=empty&tab=plan:today&demo=deep-work",
  "deep-work-old": "?light&dw=empty&dwold&tab=plan:today&demo=deep-work-old",
  "deep-work-list": "?light&dw=list&tab=plan:today&demo=deep-work-list",
  "sheet-ghost-tap": "?light&busy&dw=empty&longroutine&tab=plan:today&demo=sheet-ghost-tap",
  "routine-ticks": "?light&tab=plan:routines&longroutine&lag=400&demo=routine-ticks",
  "routine-ticks-fail":
    "?light&tab=plan:routines&longroutine&lag=400&failcmd=routine_action@2&demo=routine-ticks",
  "routine-ticks-finish": "?light&tab=plan:routines&longroutine&lag=400&finish&demo=routine-ticks",
  "routine-ticks-finish-day": "?light&tab=plan:routines&longroutine&lag=400&finish=day&demo=routine-ticks",
  "habit-stay": "?light&busy&tab=plan:habits&demo=habit-stay",
  "habit-earlier": { q: "?light&tab=plan:habits&demo=habit-earlier", at: "17:30" },
  "habit-earlier-dark": { q: "?dark&u=1.4&tab=plan:habits&demo=habit-earlier", at: "17:30" },
  "habit-earlier-old": "?light&nobackdate&tab=plan:habits&demo=habit-earlier",
  "undo-action": {
    q: "?light&tab=plan:tasks&lag=1500&demo=undo-action",
    at: "17:30",
    width: 390,
    height: 844,
  },
  "sheet-leave": { q: "?light&tab=plan&demo=sheet-leave", width: 390, height: 844 },
  "wake-over-page": {
    q: "?light&busy&tab=plan:today&demo=wake-over-page",
    at: "21:30",
    width: 390,
    height: 844,
  },
  "number-fields": { q: "?light&tab=plan&demo=number-fields", width: 390, height: 844 },
  "stale-day": { q: "?light&tab=plan:habits&demo=stale-day", at: "17:30", width: 390, height: 844 },
  "home-toast": { q: "?dark&tab=home&demo=home-toast", width: 390, height: 844 },
  "shell-pages": { q: "?light&busy&tab=home&demo=shell-pages", width: 390, height: 844 },
  "shell-pages-dark": { q: "?dark&busy&u=1.5&tab=home&demo=shell-pages", width: 320, height: 700 },
  "tab-pages": { q: "?light&busy&tab=progress&demo=tab-pages", width: 390, height: 844 },
  "tab-pages-large": { q: "?dark&busy&u=1.5&tab=progress&demo=tab-pages", width: 320, height: 700 },
  "tab-memory": { q: "?light&busy&tab=plan&demo=tab-memory", width: 390, height: 844 },
  "plan-pages": { q: "?light&busy&tab=plan:habits&demo=plan-pages", at: "17:30", width: 390, height: 844 },
  "plan-pages-320": {
    q: "?dark&busy&u=1.5&tab=plan:habits&demo=plan-pages",
    at: "17:30",
    width: 320,
    height: 700,
  },
  "shutdown-ticks": "?light&tab=plan:today&longroutine&lag=400&demo=shutdown-ticks",
  "today-pages": { q: "?light&busy&tab=plan:today&demo=today-pages", at: "17:30", width: 390, height: 844 },
  "today-pages-dark": {
    q: "?dark&busy&u=1.5&tab=plan:today&demo=today-pages",
    at: "17:30",
    width: 320,
    height: 700,
  },
  "habit-ticks-late": { q: "?light&busy&tab=plan:habits&demo=sheet-ghost-tap&only=ticks", at: "23:00" },
  "page-stable": { at: "17:30", drive: (api) => pageStable(api, "light") },
  "page-stable-dark": { at: "17:30", drive: (api) => pageStable(api, "dark") },
  "page-stable-dock": { drive: (api) => dockTaps(api, "light") },
  "page-stable-dock-dark": { drive: (api) => dockTaps(api, "dark") },
  "capture-link": "?light&tab=plan:today&demo=capture-link",
  "capture-fresh": "?light&fakemic&capture=voice&x=1&demo=capture-fresh",
  "capture-fresh-refused": "?light&fakemic=refuse&capture=voice&x=1&demo=capture-fresh",
  "chat-page": { q: "?light&busy&tab=home&demo=chat-page", width: 390, height: 844 },
  "gym-drops": { q: "?light&gymactive&tab=plan:gym&demo=gym-drops", at: "17:30" },
  "gym-drops-old": { q: "?light&gymactive&gymold&tab=plan:gym&demo=gym-drops", at: "17:30" },
  "today-card": "?light&busy&tab=plan&lag=400&demo=today-card",
  "deep-links": "?light&dw=running&tab=plan&demo=deep-links",
  find: { q: "?light&busy&tab=plan&lag=300&demo=find", at: "17:30", width: 390, height: 844 },
  "page-links": { q: "?light&busy&tab=home&demo=page-links", at: "17:30", width: 390, height: 844 },
  travel: { q: "?light&tab=home&lag=200&demo=travel", at: "17:30", width: 390, height: 844 },
  "travel-late": { q: "?dark&u=1.5&tab=home&demo=travel", at: "21:30", width: 320, height: 700 },
  "travel-none": "?light&notravel&tab=home&demo=travel-none",
  "today-review": "?light&tab=plan&lag=300&demo=today-review",
  "today-review-dark": "?dark&tab=plan&lag=300&demo=today-review",
  "gym-explorer": "?light&gymlong&tab=progress:gym&demo=gym-explorer",
  "gym-explorer-early": "?dark&gymearly&tab=progress:gym&demo=gym-explorer",
  "gym-explorer-old": "?light&gymold&tab=progress:gym&demo=gym-explorer",
  "gym-explorer-nolog": "?dark&gymnolog&tab=progress:gym&demo=gym-explorer",
  "gym-explorer-fail": "?light&failcmd=gym&tab=progress:gym&demo=gym-explorer",
  "gym-drops-nolog": { q: "?light&gymactive&gymnolog&tab=plan:gym&demo=gym-drops", at: "17:30" },
  "gym-chart-drag": "?light&gymlong&tab=progress:gym&demo=gym-chart-drag",
  "gym-abductors": "?light&gymlong&tab=progress:gym&demo=gym-abductors",
  "gym-abductors-dark": "?dark&gymlong&tab=progress:gym&demo=gym-abductors",
  "gym-abductors-pick": { q: "?light&gymactive&tab=plan:gym&demo=gym-abductors", at: "17:30" },
  "gym-explorer-first": "?light&tab=plan:today&demo=gym-explorer-first",
  "gym-explorer-first-old": "?light&gymold&tab=plan:today&demo=gym-explorer-first",
  "gym-explorer-first-nolog": "?dark&gymnolog&tab=plan:today&demo=gym-explorer-first",
  "gym-beat": { q: "?light&gymactive&tab=plan:gym&demo=gym-beat", at: "17:30" },
  "gym-beat-dark": { q: "?dark&gymactive&tab=plan:gym&demo=gym-beat", at: "17:30" },
  "gym-beat-360": { q: "?light&gymactive&tab=plan:gym&demo=gym-beat", at: "17:30", width: 360 },
  "gym-beat-390": { q: "?dark&gymactive&tab=plan:gym&demo=gym-beat", at: "17:30", width: 390 },
  "gym-beat-old": { q: "?light&gymactive&gymold&tab=plan:gym&demo=gym-beat", at: "17:30" },
  "gym-beat-nolog": { q: "?light&gymactive&gymnolog&tab=plan:gym&demo=gym-beat", at: "17:30" },
  "gym-page": {
    q: "?light&gymactive&tab=plan:gym&demo=gym-page",
    at: "17:30",
    width: 390,
    height: 844,
    limit: 600,
  },
  "gym-page-dark": {
    q: "?dark&gymactive&tab=plan:gym&demo=gym-page",
    at: "17:30",
    width: 390,
    height: 844,
    limit: 600,
  },
  "gym-page-old": {
    q: "?light&gymactive&gymold&tab=plan:gym&demo=gym-page",
    at: "17:30",
    width: 390,
    height: 844,
    limit: 600,
  },
  "gym-page-sideways": {
    q: "?light&gymactive&tab=plan:gym&demo=gym-page-sideways",
    at: "17:30",
    width: 844,
    height: 390,
  },
  "gym-page-sideways-932": {
    q: "?dark&gymactive&tab=plan:gym&demo=gym-page-sideways",
    at: "17:30",
    width: 932,
    height: 430,
  },
  "gym-lift-text-360": {
    q: "?light&gymactive&u=1.5&tab=plan:gym&demo=gym-lift-text",
    at: "17:30",
    width: 360,
    height: 780,
  },
  "gym-lift-text-390": {
    q: "?dark&gymactive&u=1.5&tab=plan:gym&demo=gym-lift-text",
    at: "17:30",
    width: 390,
    height: 844,
  },
  "gym-lift-text-430": {
    q: "?light&gymactive&u=1.5&tab=plan:gym&demo=gym-lift-text",
    at: "17:30",
    width: 430,
    height: 932,
  },
  "gym-lift-fixes": {
    q: "?light&gymactive&tab=plan:gym&demo=gym-lift-fixes",
    at: "17:30",
    width: 390,
    height: 844,
  },
  "gym-lift-text-125": {
    q: "?light&gymactive&u=1.25&tab=plan:gym&demo=gym-lift-text",
    at: "17:30",
    width: 390,
    height: 844,
  },
  "gym-lift-records": {
    q: "?light&gymactive&tab=plan:gym&demo=gym-lift-records",
    at: "17:30",
    width: 390,
    height: 844,
  },
  "gym-lift-records-dark": {
    q: "?dark&gymactive&tab=plan:gym&demo=gym-lift-records",
    at: "17:30",
    width: 390,
    height: 844,
  },
  "gym-lift-records-360-text": {
    q: "?light&gymactive&u=1.5&tab=plan:gym&demo=gym-lift-records",
    at: "17:30",
    width: 360,
    height: 780,
  },
  "gym-lift-records-430-small": {
    q: "?dark&gymactive&u=0.85&tab=plan:gym&demo=gym-lift-records",
    at: "17:30",
    width: 430,
    height: 932,
  },
  "gym-lift-records-sideways": {
    q: "?light&gymactive&tab=plan:gym&demo=gym-lift-records",
    at: "17:30",
    width: 844,
    height: 390,
  },
  "gym-lift-records-nolog": {
    q: "?light&gymactive&gymnolog&tab=plan:gym&demo=gym-lift-records",
    at: "17:30",
    width: 390,
    height: 844,
  },
  "gym-edit-sending": {
    q: "?light&gymactive&tab=plan:gym&demo=gym-edit-sending",
    at: "17:30",
    width: 390,
    height: 844,
  },
  "gym-pages": { q: "?light&gymactive&tab=plan:gym&demo=gym-pages", at: "17:30", width: 390, height: 844 },
  "gym-pages-dark-text": {
    q: "?dark&gymactive&u=1.5&tab=plan:gym&demo=gym-pages",
    at: "17:30",
    width: 320,
    height: 700,
  },
  "phone-sideways": { drive: (api) => phoneSideways(api) },
  "scroll-reach-sideways": { q: "?busy&tab=plan:today&demo=scroll-reach", width: 844, height: 390 },
  "page-back": { drive: (api) => pageBack(api), at: "17:30", width: 390, height: 844 },
  "back-edge": { drive: (api) => backEdge(api), at: "17:30", width: 390, height: 844 },
  "chat-scroll": { drive: (api) => chatScroll(api), at: "17:30", width: 390, height: 844 },
  "manage-money": { drive: (api) => manageMoney(api), width: 390, height: 844 },
  "year-grades": { q: "?light&tab=progress:grades&demo=year-grades", width: 390, height: 844 },
  "year-grades-320": { q: "?dark&u=1.5&tab=progress:grades&demo=year-grades", width: 320, height: 700 },
  "year-grades-fail": { q: "?light&ygfail&tab=progress:grades&demo=year-grades", width: 390, height: 844 },
  "week-review": { drive: (api) => weekReview(api), at: "17:30", width: 390, height: 844 },
  "gym-auto-cached": { drive: (api) => gymAutoCached(api, ""), width: 390, height: 844 },
  "gym-auto-cached-go-gym": { drive: (api) => gymAutoCached(api, "go=plan:gym"), width: 390, height: 844 },
  "gym-auto-cached-go-workout": { drive: (api) => gymAutoCached(api, "go=workout"), width: 390, height: 844 },
};
const args = process.argv.slice(2);
const unknown = args.filter((a) => !DEMOS[a]);
if (unknown.length) {
  console.error(
    `sol-app demos: no demo named ${unknown.join(", ")}. Known: ${Object.keys(DEMOS).join(", ")}`,
  );
  process.exit(2);
}
const names = args.length ? args : Object.keys(DEMOS);

const candidates = [
  process.env.CHROME,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);
const chrome = candidates.find((p) => existsSync(p));
if (!chrome) {
  console.log("sol-app demos: skipped (no Chrome found; set CHROME to run them)");
  process.exit(0);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const base = pathToFileURL(join(here, "preview/index.html")).href;

// One Chrome over a pipe (messages are JSON ended by a zero byte): send(method, params) to its page.
async function startChrome(dir) {
  const proc = spawn(
    chrome,
    [
      "--headless=new",
      "--remote-debugging-pipe",
      `--user-data-dir=${dir}`,
      "--allow-file-access-from-files",
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  const [toChrome, fromChrome] = [proc.stdio[3], proc.stdio[4]];
  const waiting = new Map();
  const errors = [];
  let id = 0;
  let buffer = Buffer.alloc(0);
  let session = null; // set once the page is attached; send() leaves it out until then
  toChrome.on("error", () => {});
  fromChrome.on("error", () => {});
  fromChrome.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (let end = buffer.indexOf(0); end >= 0; end = buffer.indexOf(0)) {
      const d = JSON.parse(buffer.subarray(0, end).toString("utf8"));
      buffer = buffer.subarray(end + 1);
      if (d.id && waiting.has(d.id)) {
        waiting.get(d.id)(d.result);
        waiting.delete(d.id);
      } else if (d.method === "Runtime.exceptionThrown")
        errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    }
  });
  // A page that stops answering fails its demo after 30 s instead of blocking the run forever.
  const send = (method, params = {}) =>
    new Promise((r, j) => {
      const mine = ++id;
      const timer = setTimeout(
        () => (waiting.delete(mine), j(new Error(`Chrome stopped answering (${method})`))),
        30_000,
      );
      waiting.set(mine, (v) => (clearTimeout(timer), r(v)));
      toChrome.write(
        `${JSON.stringify({ id: mine, method, params, ...(session ? { sessionId: session } : {}) })}\0`,
      );
    });
  const { targetInfos } = await send("Target.getTargets");
  const page =
    targetInfos.find((x) => x.type === "page") || (await send("Target.createTarget", { url: "about:blank" }));
  session = (await send("Target.attachToTarget", { targetId: page.targetId, flatten: true })).sessionId;
  return { proc, send, errors };
}

async function run(name) {
  const dir = mkdtempSync(join(tmpdir(), "sol-demo-"));
  const demo = {
    at: process.env.SOL_APP_DEMO_AT || null,
    ...(typeof DEMOS[name] === "string" ? { q: DEMOS[name] } : DEMOS[name]),
  };
  let proc;
  try {
    const c = await startChrome(dir);
    proc = c.proc;
    const { send, errors } = c;
    const ev = async (expression) =>
      (await send("Runtime.evaluate", { expression, returnByValue: true }))?.result?.value;
    // For a failed demo's line: a page Chrome treated as hidden pauses its timers.
    const visibility = () => ev("document.visibilityState").catch(() => "unknown");
    await send("Runtime.enable");
    // Without the Page domain, Page.addScriptToEvaluateOnNewDocument (the `at` clock) never ran.
    await send("Page.enable");
    // `width`: a demo that must hold at another phone width.
    // `height`: a phone held sideways (width above height: landscape orientation).
    const vw = demo.width || 375;
    const vh = demo.height || 812;
    await send("Emulation.setDeviceMetricsOverride", {
      width: vw,
      height: vh,
      deviceScaleFactor: 2,
      mobile: true,
      screenOrientation:
        vw > vh ? { type: "landscapePrimary", angle: 90 } : { type: "portraitPrimary", angle: 0 },
    });
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    if (demo.at) {
      // The page's clock starts at `at` today (local) and runs on from there.
      const [H, M] = demo.at.split(":").map(Number);
      const t = new Date();
      t.setHours(H, M, 0, 0);
      const off = t.getTime() - Date.now();
      await send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(() => { const off = ${off}; const RD = Date; class D extends RD { constructor(...a) { if (!a.length) super(RD.now() + off); else super(...a); } static now() { return RD.now() + off; } } D.UTC = RD.UTC; D.parse = RD.parse; globalThis.Date = D; })();`,
      });
    }
    // Every demo gets 360 s: the long ones ran close to the old 240 s on a busy machine.
    // `limit` (seconds): a demo whose own run is long (gym-page, about 70 s alone) gets more.
    const end = Date.now() + (demo.limit || 360) * 1000;
    if (demo.drive) {
      const tap = async (x, y, hold = 40) => {
        await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        await sleep(hold);
        await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      };
      const open = async (q) => {
        await send("Page.navigate", { url: `${base}${q}&r=${Date.now()}` });
        for (let i = 0; i < 100 && !(await ev("document.documentElement.dataset.previewReady || ''")); i++)
          await sleep(150);
        await sleep(900);
      };
      const checks = [];
      const t0 = Date.now();
      const check = (cname, ok, extra = "") => {
        checks.push({ name: cname, ok: Boolean(ok), extra: String(extra).slice(0, 300) });
        // SOL_APP_DEMO_TRACE=1 prints each check as it happens, with the seconds since the start.
        if (process.env.SOL_APP_DEMO_TRACE)
          console.log(
            `  ${((Date.now() - t0) / 1000).toFixed(1)}s ${ok ? "ok  " : "FAIL"} ${cname} ${ok ? "" : extra}`,
          );
      };
      try {
        await Promise.race([
          demo.drive({ open, ev, tap, check, send }),
          sleep(end - Date.now()).then(() => {
            throw new Error("timed out");
          }),
        ]);
      } catch (e) {
        check("ran to the end", false, e.message);
      }
      const failed = checks.filter((c) => !c.ok);
      const vis = failed.length ? await visibility() : "";
      // Only out of time (or Chrome stopped answering), with no check failed before: a load failure.
      const timeout =
        failed.length > 0 &&
        failed.every(
          (c) => c.name === "ran to the end" && /timed out|Chrome stopped answering/.test(c.extra),
        );
      return {
        name,
        ok: checks.length > 0 && !failed.length,
        timeout,
        state: `${checks.length - failed.length} of ${checks.length} checks`,
        failed: JSON.stringify(failed.slice(0, Number(process.env.SOL_APP_DEMO_SHOW) || 5)),
        errors,
        vis,
      };
    }
    await send("Page.navigate", { url: base + demo.q });
    const all =
      "(window.__scrollChecks || window.__gestureChecks || window.__renderChecks || window.__dwChecks || window.__dwListChecks || window.__dwOldChecks || window.__ghostChecks || window.__routineChecks || window.__homeChecks || window.__shutdownChecks || window.__habitChecks || window.__capChecks || window.__gymChecks || window.__cardChecks || window.__linkChecks || window.__manageChecks || window.__reviewChecks || window.__shellChecks || [])";
    let state = "";
    let seen = 0;
    const t0 = Date.now();
    while (Date.now() < end) {
      await sleep(1000);
      state = (await ev("document.documentElement.dataset.demo || ''")) || "";
      // SOL_APP_DEMO_TRACE=1: each check as the page records it, with the seconds since the start
      // (to the nearest second), so a slow stretch of a demo can be found.
      if (process.env.SOL_APP_DEMO_TRACE) {
        const got = JSON.parse(
          (await ev(`JSON.stringify(${all}.slice(${seen}).map((c) => [c.ok, c.name]))`)) || "[]",
        );
        for (const [ok, cname] of got)
          console.log(`  ${name} ${((Date.now() - t0) / 1000).toFixed(0)}s ${ok ? "ok  " : "FAIL"} ${cname}`);
        seen += got.length;
      }
      if (state === "done" || state.startsWith("error")) break;
    }
    const checks = await ev(`JSON.stringify(${all}.filter((c) => !c.ok).slice(0, 5))`);
    const vis = state === "done" ? "" : await visibility();
    // Still running (or released) at the limit with no check failed so far: a load failure.
    const timeout = state !== "done" && !state.startsWith("error") && JSON.parse(checks || "[]").length === 0;
    return { name, ok: state === "done", timeout, state: state || "timed out", failed: checks, errors, vis };
  } finally {
    proc?.kill();
    await sleep(300);
    // Chrome can still be writing its profile for a moment after the kill (ENOTEMPTY).
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (_) {
      /* a leftover temp profile is not a test failure */
    }
  }
}

// page-stable: nothing moves under a finger when a status line comes or goes.
// Every control on the page (its absolute box on the screen, rounded to a quarter pixel, and the
// page's scroll) is measured, then each line is switched on and off in turn: the offline line
// (previewNet.offline and a new hass), "Can't reach Sol" (a dashboard read that fails, then one
// that works) and a critical problem (the backup sensor off, then on), and a critical problem
// already there when the page opens that clears and comes back. After each step every control
// must be exactly where it was. Today, Plan → Habits, Progress and Home, light and dark, text at
// 1 and 1.5. Then a safety case with real touches at fixed screen points: Home in the
// dark with the offline line up, a finger 56 px above the Fan's icon as the connection
// comes back 300 ms before it lands: nothing may switch; a tap on the Fan's icon after the
// line went switches it. A 500 ms drop shows no line and the line waits 2 s (the steps
// wait for it); the dock's taps are in dockTaps (page-stable-dock).
// Two demos (each within the 360 s a demo gets): page-stable (light) and page-stable-dark.
async function pageStable({ open, ev, tap, check, send }, theme = "light") {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const P = "document.querySelector('sol-app-panel')";
  const measure = async () =>
    JSON.parse(
      await ev(`JSON.stringify((() => { const p = ${P}; const R = p.shadowRoot; const sc = R.querySelector('.scroller');
        const els = [...R.querySelectorAll('#content [data-act], #content button, #content [data-entity], #content input, #tabs [data-act], #subbar [data-act]')];
        const q = (v) => Math.round(v * 4) / 4;
        return { top: sc.scrollTop, els: els.map((e) => { const r = e.getBoundingClientRect(); const d = e.dataset; return [(d.act || e.tagName.toLowerCase()) + (d.entity ? ':' + d.entity : d.occ ? ':' + d.occ : d.tab ? ':' + d.tab : ''), q(r.left), q(r.top), q(r.width), q(r.height)]; }) }; })())`),
    );
  const diff = (a, b) => {
    if (a.top !== b.top) return `page scrolled ${a.top} -> ${b.top}`;
    const out = [];
    if (a.els.length !== b.els.length) out.push(`${a.els.length} -> ${b.els.length} controls`);
    for (let i = 0; i < Math.min(a.els.length, b.els.length); i++) {
      const [k, ...x] = a.els[i];
      const [k2, ...y] = b.els[i];
      if (k !== k2) {
        out.push(`control ${i} ${k} is now ${k2}`);
        break;
      }
      if (x.some((v, j) => v !== y[j])) out.push(`${k} ${x.join(",")} -> ${y.join(",")}`);
    }
    return out.slice(0, 3).join("; ");
  };
  const setHass = (js) => ev(`(() => { const p = ${P}; ${js}; p.hass = { ...p.hass }; return 1; })()`);
  const backup = (state) =>
    setHass(
      `const st = p.hass.states; p.hass = { ...p.hass, states: { ...st, 'binary_sensor.backup_current': { ...(st['binary_sensor.backup_current'] || { entity_id: 'binary_sensor.backup_current', attributes: {} }), state: '${state}' } } }`,
    );
  // The offline line (and "Can't reach Sol" for a lost connection) shows only once
  // the connection has been down 2 s, so "offline on" waits 2.6 s and a 500 ms drop shows nothing.
  const noLine = `!${P}.shadowRoot.querySelector('#statusdock .banner')`;
  const steps = {
    "offline for 500 ms": [
      async () => {
        await setHass("previewNet.offline = true");
        await sleep(450);
        const during = await ev(noLine);
        await sleep(50);
        await setHass("previewNet.offline = false");
        await ev(`(window.__drop500 = ${during}, 1)`);
      },
      2200,
      `window.__drop500 && ${noLine}`,
    ],
    "offline on": [
      () => setHass("previewNet.offline = true"),
      2600,
      `!!${P}.shadowRoot.querySelector('#statusdock .offline')`,
    ],
    "offline off": [() => setHass("previewNet.offline = false"), 900, noLine],
    "can't reach Sol on": [
      () => ev(`(previewNet.fail.push('dashboard'), ${P}._load(), 1)`),
      2800,
      `!!${P}.shadowRoot.querySelector('#statusdock .stale')`,
    ],
    "can't reach Sol off": [
      () => ev(`(previewNet.fail = previewNet.fail.filter((f) => f !== 'dashboard'), ${P}._load(), 1)`),
      1800,
      `!${P}.shadowRoot.querySelector('#statusdock .banner')`,
    ],
    "critical on": [() => backup("off"), 900, `${P}._attention().critical.length > 0`],
    "critical off": [() => backup("on"), 900, `${P}._attention().critical.length === 0`],
  };
  // The header's bell: its count goes between 0, 1 and 19 while the screen is open.
  const attention = (n) =>
    setHass(
      `const id = p._config.attention_entity; const st = p.hass.states; p.hass = { ...p.hass, states: { ...st, [id]: { ...(st[id] || { entity_id: id, attributes: {} }), state: '${n}' } } }`,
    );
  for (const n of [0, 1, 19])
    steps[`attention count ${n}`] = [() => attention(n), 900, `${P}._attention().count === ${n}`];
  const run = async (q, label, order, before = null) => {
    await open(q);
    if (before) await before();
    // The page has settled before the first measure: its entrance, and Up next's one-time swipe
    // hint (a row nudged sideways about a second after the page opens), have ended. Three
    // measures 400 ms apart that agree.
    let base = await measure();
    for (let i = 0, same = 0; i < 20 && same < 2; i++) {
      await sleep(400);
      const again = await measure();
      same = diff(base, again) ? 0 : same + 1;
      base = again;
    }
    if (!base.els.length) return check(`${label}: controls to measure`, false, "none");
    for (const step of order) {
      const [act, wait, shown] = steps[step];
      await act();
      await sleep(wait);
      const now = await measure();
      const moved = diff(base, now);
      check(`${label}: ${step} moves nothing`, !moved, moved);
      check(`${label}: ${step} took effect`, await ev(shown), "the line or problem didn't change");
    }
  };
  const all = [
    "offline for 500 ms",
    "offline on",
    "offline off",
    "can't reach Sol on",
    "can't reach Sol off",
    "critical on",
    "critical off",
    "attention count 0",
    "attention count 1",
    "attention count 19",
    "attention count 0",
  ];
  for (const u of ["1", "1.5"])
    for (const tab of ["today", "plan:habits", "progress", "home"])
      await run(`?${theme}&tab=${tab}&u=${u}`, `${tab} ${theme} u=${u}`, all);
  // The light half also checks a visit's start; the dark half, real taps.
  if (theme === "dark") return pageTaps({ open, ev, tap, check, P, setHass, sleep });
  // Nothing needing attention as the visit starts (another tab and back), then a count arrives.
  for (const tab of ["today", "home"])
    await run(
      `?light&tab=${tab}`,
      `${tab} with no attention count at the start`,
      ["attention count 1", "attention count 19", "attention count 0"],
      async () => {
        await attention(0);
        await ev(`(${P}._setTab('${tab === "home" ? "today" : "home"}'), 1)`);
        await sleep(900);
        await ev(`(${P}._setTab('${tab}'), 1)`);
        await sleep(1200);
      },
    );
  // A critical problem there from the start: it keeps its place when it clears ("All clear now").
  for (const tab of ["today", "home"])
    await run(`?light&critical&tab=${tab}`, `${tab} with a critical problem from the start`, [
      "critical off",
      "critical on",
      "offline on",
      "offline off",
    ]);
  await toastEdge({ open, ev, tap, check, send, P, sleep });
}

// Manage opens Money directly, in every state: balances in, Sure not connected, Sure not
// answering, and a backend without the finance command. No Back button and no sub-bar in any.
async function manageMoney({ open, ev, check }) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const P = "document.querySelector('sol-app-panel')";
  const page = async () =>
    JSON.parse(
      await ev(
        `JSON.stringify((() => { const p = ${P}; const R = p.shadowRoot; const c = R.querySelector('#content'); return { tab: p._tab, text: c.textContent.replace(/\\s+/g, ' ').trim(), back: Boolean(c.querySelector('.tb-back, .planback')) || p.hasAttribute('back-page'), sub: p.hasAttribute('sub-bar') }; })())`,
      ),
    );
  for (const [name, q, want] of [
    ["connected", "", /net worth/],
    ["not connected", "&fn=off", /Connect Sure to see your balances/],
    ["Sure not answering", "&fn=down", /Couldn't load your balances/],
    ["no finance command", "&nofn", /Money isn't set up yet/],
  ])
    for (const addr of ["tab=manage", "go=manage:money"]) {
      await open(`?light&${addr}${q}`);
      await sleep(2500);
      const p = await page();
      const label = `${name}, ${addr}`;
      check(`${label}: Manage shows Money`, p.tab === "manage" && want.test(p.text), p.text.slice(0, 200));
      check(`${label}: no Back, no sub-bar`, !p.back && !p.sub, JSON.stringify({ back: p.back, sub: p.sub }));
    }
}

// Ticking down a list, the finger moves down the check column at the left and
// the "… done · Undo" toast rises over it. Its text lets taps through; its Undo button must stay
// at the toast's right edge at every width and text size, so the leftmost 88 pt under the toast
// still reach the row beneath. A real tap ticks Plan → Tasks' first task, then the toast is
// measured at 320 and 375 pt wide, text at 1, 1.3 and 1.5.
async function toastEdge({ open, ev, tap, check, send, P, sleep }) {
  for (const width of [320, 375]) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 812,
      deviceScaleFactor: 2,
      mobile: true,
    });
    for (const u of ["1", "1.3", "1.5"]) {
      await open(`?light&tab=plan:tasks&u=${u}`);
      const c = JSON.parse(
        await ev(
          `JSON.stringify((() => { const r = ${P}.shadowRoot.querySelector('#content .hit[data-act="task-done"]')?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })())`,
        ),
      );
      const label = `toast at ${width} pt, u=${u}`;
      if (!c) {
        check(`${label}: a task to tick`, false, "none on Plan → Tasks");
        continue;
      }
      await tap(c.x, c.y);
      await sleep(700);
      const m = JSON.parse(
        await ev(
          `JSON.stringify((() => { const R = ${P}.shadowRoot; const t = R.querySelector('#toast'); const b = t?.querySelector('.toast-act'); if (!t || t.hidden || !b) return null; const tr = t.getBoundingClientRect(), br = b.getBoundingClientRect(), xr = t.querySelector('.toast-t')?.getBoundingClientRect(); const y = tr.top + tr.height / 2; const under = [4, 30, 60, 87].map((x) => { const e = R.elementFromPoint(x, y); return e && t.contains(e) ? 'toast' : 'page'; }); return { text: t.textContent, bl: br.left, br: br.right, tr: tr.right, side: !xr || br.left >= xr.right - 1, under }; })())`,
        ),
      );
      if (!m) {
        check(`${label}: a toast with Undo`, false, "no toast button");
        continue;
      }
      check(
        `${label}: Undo at the toast's right edge, beside the text`,
        m.side && m.tr - m.br <= 12,
        `${m.text}: button ${Math.round(m.bl)}-${Math.round(m.br)}, toast ends ${Math.round(m.tr)}`,
      );
      check(
        `${label}: the leftmost 88 pt under the toast reach the page`,
        m.bl >= 88 && m.under.every((s) => s === "page"),
        `button from ${Math.round(m.bl)}; ${m.under.join(",")}`,
      );
    }
  }
  await send("Emulation.setDeviceMetricsOverride", {
    width: 375,
    height: 812,
    deviceScaleFactor: 2,
    mobile: true,
  });
}

// The status dock is harmless. With real touches at 320 x 568 (text 1.5), 375 x 812
// (1) and 430 x 932 (1.5), on Today, Plan → Habits, Progress and Home at 08:30 (the morning's
// Last night card): the line is absent while the connection has been down 450 ms and after a
// 500 ms drop, present after 2.5 s; the dock overlaps none of the + button, the tab bar and the
// sub-bar; a tap on the + button's top edge opens the chat; every point in the dock is the dock
// (it takes every tap); the line goes within 150 ms of the connection coming back. Then the tap
// sweep on Home (dockSweep).
// At 375 pt on Home, while "Can't reach Sol" shows, the header's refresh button and pull to
// refresh each read the dashboard again.
async function dockTaps({ open, ev, tap, check, send }, theme) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const P = "document.querySelector('sol-app-panel')";
  const setHass = (js) => ev(`(() => { const p = ${P}; ${js}; p.hass = { ...p.hass }; return 1; })()`);
  const R = `${P}.shadowRoot`;
  const rect = async (sel) =>
    JSON.parse(
      await ev(
        `JSON.stringify((() => { const e = ${R}.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return r.height ? { l: r.left, t: r.top, r: r.right, b: r.bottom, x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })())`,
      ),
    );
  const hit = (a, b) => Boolean(a && b && a.t < b.b && a.b > b.t && a.l < b.r && a.r > b.l);
  const line = () => ev(`${R}.querySelector('#statusdock').dataset.html || ''`);
  const fan = '#content .tile[data-entity="switch.fan"] [data-act="toggle"]';
  const toggles = `JSON.stringify(window.CALLS.filter((c) => c.domain).map((c) => c.domain + '.' + c.service + ' ' + (c.data?.entity_id || '')))`;
  // The page's clock starts at 08:30 for these visits only.
  const t = new Date();
  t.setHours(8, 30, 0, 0);
  const off = t.getTime() - Date.now();
  const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => { const off = ${off}; const RD = Date; class D extends RD { constructor(...a) { if (!a.length) super(RD.now() + off); else super(...a); } static now() { return RD.now() + off; } } D.UTC = RD.UTC; D.parse = RD.parse; globalThis.Date = D; })();`,
  });
  try {
    for (const [width, height, u] of [
      [320, 568, "1.5"],
      [375, 812, "1"],
      [430, 932, "1.5"],
    ]) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
      for (const tab of ["today", "plan:habits", "progress", "home"]) {
        const label = `dock ${width} pt u=${u} ${theme} ${tab}`;
        await open(`?${theme}&tab=${tab}&u=${u}`);
        await sleep(1200);
        await setHass("previewNet.offline = true");
        await sleep(450);
        const early = await line();
        await sleep(50);
        await setHass("previewNet.offline = false");
        await sleep(2100);
        check(
          `${label}: no offline line for a 500 ms drop`,
          !early && !(await line()),
          early || "shown after",
        );
        await setHass("previewNet.offline = true");
        await sleep(2600);
        check(`${label}: offline line after 2.5 s`, /offline/.test(await line()), "absent");
        const dock = await rect("#statusdock");
        const plus = await rect(".capture-btn");
        const sub = (await ev(`${P}.hasAttribute('sub-bar')`)) ? await rect("#subbar") : null;
        const bar = await rect(".tabbar");
        check(
          `${label}: the dock overlaps none of the + button, the tab bar, the sub-bar`,
          dock && !hit(dock, plus) && !hit(dock, bar) && !hit(dock, sub),
          JSON.stringify({ dock, plus: plus?.t, sub: sub?.t, bar: bar?.t }),
        );
        // Fix 5: every point of the dock is the dock (it takes the tap and does nothing).
        const dockLeaks = await ev(
          `(() => { const d = ${R}.querySelector('#statusdock').getBoundingClientRect(); const o = []; for (let y = d.top + 1; y < d.bottom - 0.5; y += 4) for (let x = d.left + 1; x < d.right - 0.5; x += 8) if (!${R}.elementFromPoint(x, y)?.closest('#statusdock')) o.push(Math.round(x) + ',' + Math.round(y)); return o.slice(0, 6).join(' '); })()`,
        );
        check(`${label}: every point of the dock is the dock`, !dockLeaks, `passes through at ${dockLeaks}`);
        await tap(Math.round(plus.x), Math.round(plus.t + 3));
        await sleep(700);
        const kind = await ev(`${P}._sheet?.kind || ''`);
        check(
          `${label}: a tap on the + button's top edge opens the chat`,
          kind === "capture",
          kind || "no sheet",
        );
        if (kind) {
          await ev(`(${P}._closeSheet(), 1)`);
          await sleep(900);
        }
        // Home's taps on and around the dock are in the sweep below (Fix 5).
        await setHass("previewNet.offline = false");
        await sleep(150);
        check(`${label}: the line goes as the connection is back`, !(await line()), "still shown");
        if (tab !== "home" || width !== 375) continue;
        // "Can't reach Sol": both retries read the dashboard again.
        await ev(
          `(${R}.querySelector('.scroller').scrollTop = 0, previewNet.fail.push('dashboard'), ${P}._load(), 1)`,
        );
        await sleep(2800);
        check(
          `${label}: "Can't reach Sol" shows, with no action of its own`,
          /stale/.test(await line()) && !/data-act/.test(await line()),
          await line(),
        );
        const rf = await rect('#content [data-act="refresh"]');
        await ev("(window.CALLS.length = 0, 1)");
        await tap(Math.round(rf.x), Math.round(rf.y));
        await sleep(1200);
        check(
          `${label}: the header's refresh button retries`,
          (await ev(`window.CALLS.filter((c) => c.type === 'sol_habits/dashboard').length`)) >= 1,
          "no dashboard read",
        );
        // Pull to refresh as the preview's pull demos do it (headless Chrome has no rubber-band
        // overscroll): touches on the big title and the scroller's negative scrollTop.
        await ev("(window.CALLS.length = 0, 1)");
        await ev(
          `(async () => { const p = ${P}; const sc = p.shadowRoot.querySelector('.scroller'); const kids = [...sc.children]; const el = p.shadowRoot.querySelector('#content h1'); const r = el.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; const mk = () => new Touch({ identifier: 7, target: el, clientX: x, clientY: y }); const touch = (type, list) => el.dispatchEvent(new TouchEvent(type, { bubbles: true, composed: true, cancelable: true, touches: list, targetTouches: list, changedTouches: [mk()] })); const set = (px) => { for (const k of kids) k.style.transform = px && !k.matches('.ptr.loading') ? 'translateY(' + px + 'px)' : ''; p._onScroll(px ? { scrollTop: -px } : sc); }; const w = (ms) => new Promise((res) => setTimeout(res, ms)); touch('touchstart', [mk()]); let px = 0; for (const v of [10, 25, 45, 65, 80, 92, 98]) { px = v; set(px); await w(32); } await w(130); touch('touchend', []); for (let i = 1; i <= 12; i++) { set(Math.round(px * (1 - i / 12) ** 2)); await w(32); } set(0); return 1; })()`,
        );
        await sleep(1800);
        check(
          `${label}: pull to refresh retries`,
          (await ev(`window.CALLS.filter((c) => c.type === 'sol_habits/dashboard').length`)) >= 1,
          "no dashboard read",
        );
        await ev(`(previewNet.fail = [], 1)`);
      }
    }
    await dockSweep(
      { open, ev, tap, check, send, sleep, P, R, rect, hit, line, setHass, fan, toggles },
      theme,
    );
  } finally {
    await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    await send("Emulation.setDeviceMetricsOverride", {
      width: 375,
      height: 812,
      deviceScaleFactor: 2,
      mobile: true,
    });
  }
}

// Fix 5, SAFETY: the dock takes every tap that lands on it and does nothing with it. On
// Home at 08:30, at 320, 375, 390 and 430 pt, text at 1 and 1.5: real taps on a grid of points
// across the whole offline line (and at 375 and 390 pt, text 1, the "Can't reach Sol" line), with
// the page at the top and scrolled so the Fan's switch (or, where the page can't scroll it
// that far, the first tile switch that can be) is under the dock: nothing is sent and no sheet
// opens. At 375 and 390 pt: a tap in the dock's old box 100, 300 and 500 ms after it goes does
// nothing and at 700 ms acts (DOCK_GHOST_MS 600); a tap on the Fan's own switch when it is
// not under the dock switches it once.
async function dockSweep(
  { open, ev, tap, check, send, sleep, P, R, rect, hit, line, setHass, fan, toggles },
  theme,
) {
  const evA = async (expression) =>
    (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }))?.result?.value;
  const fanOff = () =>
    ev(
      `(() => { const p = ${P}; const st = p.hass.states; if (st['switch.fan']?.state === 'on') p.hass = { ...p.hass, states: { ...st, 'switch.fan': { ...st['switch.fan'], state: 'off' } } }; return 1; })()`,
    );
  const sheet = () => ev(`${P}._sheet?.kind || ''`);
  const lineOn = async (mode) => {
    if (mode === "stale") await ev(`(previewNet.fail.push('dashboard'), ${P}._load(), 1)`);
    else await setHass("previewNet.offline = true");
    await sleep(2700);
  };
  const lineOff = async (mode) => {
    if (mode === "stale") await ev(`(previewNet.fail = [], ${P}._load(), 1)`);
    else await setHass("previewNet.offline = false");
    await sleep(1200);
  };
  // Scrolls a tile switch into the dock's band: the Fan's, else the first that fits.
  const underDock = async () => {
    const ids = JSON.parse(
      await ev(
        `JSON.stringify((() => { const all = [...${R}.querySelectorAll('#content .tile[data-entity] [data-act="toggle"]')]; const m = ${R}.querySelector(${JSON.stringify(fan)}); return [m, ...all.filter((e) => e !== m)].filter(Boolean).map((e) => e.closest('[data-entity]').dataset.entity); })())`,
      ),
    );
    const sel = (ent) => `#content .tile[data-entity="${ent}"] [data-act="toggle"]`;
    for (const ent of ids) {
      const d = await rect("#statusdock");
      const m = await rect(sel(ent));
      if (!d || !m) continue;
      await ev(`(${R}.querySelector('.scroller').scrollTop += ${Math.round(m.y - (d.t + d.b) / 2)}, 1)`);
      await sleep(350);
      if (hit(await rect(sel(ent)), await rect("#statusdock"))) return ent;
    }
    return null;
  };
  for (const [width, height] of [
    [320, 568],
    [375, 812],
    [390, 844],
    [430, 932],
  ]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
    for (const u of ["1", "1.5"]) {
      const label = `dock sweep ${width} pt u=${u} ${theme}`;
      await open(`?${theme}&tab=home&u=${u}`);
      await sleep(1000);
      const modes = u === "1" && (width === 375 || width === 390) ? ["offline", "stale"] : ["offline"];
      for (const mode of modes) {
        await lineOn(mode);
        for (const where of ["top", "switch under it"]) {
          let what;
          if (where === "top") {
            await ev(`(${R}.querySelector('.scroller').scrollTop = 0, 1)`);
            await sleep(350);
            // At the top, what the dock covers (at 375 and 390 pt, the Fan's switch).
            what = await ev(
              `(() => { const d = ${R}.querySelector('#statusdock').getBoundingClientRect(); const o = [...${R}.querySelectorAll('#content [data-act="toggle"]')].filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > d.top && r.top < d.bottom && r.right > d.left && r.left < d.right; }).map((e) => e.closest('[data-entity]')?.dataset.entity); return o.join(' '); })()`,
            );
          } else {
            what = await underDock();
            // A page that can't scroll any switch that far (430 pt, text 1: none sits low enough):
            // the sweep at the top covers it there.
            if (
              !what &&
              (await ev(
                `(() => { const s = ${R}.querySelector('.scroller'); return s.scrollTop <= 0 || s.scrollTop >= s.scrollHeight - s.clientHeight - 1; })()`,
              ))
            )
              continue;
            if (!what) {
              check(
                `${label} ${mode}: a tile switch the page can scroll under the dock`,
                false,
                `scrollTop ${await ev(`${R}.querySelector('.scroller').scrollTop`)}`,
              );
              continue;
            }
          }
          const d = await rect("#statusdock");
          if (!d || !(await line())) {
            check(`${label} ${mode} ${where}: the line shows`, false, "no dock");
            continue;
          }
          const pts = [];
          const step = Math.max(16, Math.floor((d.r - d.l - 8) / 10));
          for (let x = d.l + 3; x <= d.r - 3; x += step)
            for (const y of [d.t + 3, (d.t + d.b) / 2, d.b - 3]) pts.push([Math.round(x), Math.round(y)]);
          for (const y of [d.t + 3, (d.t + d.b) / 2, d.b - 3]) pts.push([Math.round(d.r - 3), Math.round(y)]);
          await ev("(window.CALLS.length = 0, 1)");
          const bad = [];
          for (const [x, y] of pts) {
            await tap(x, y, 30);
            await sleep(40);
            const k = await sheet();
            if (k) {
              bad.push(`${x},${y} opened ${k}`);
              await ev(`(${P}._closeSheet(), 1)`);
              await sleep(700);
            }
          }
          await sleep(400);
          const w = JSON.parse(await ev(toggles));
          const any = await ev("window.CALLS.length");
          const sent = any
            ? await ev("window.CALLS.map((c) => JSON.stringify(c).slice(0, 90)).join('; ')")
            : "";
          if (w.length) await fanOff();
          check(
            `${label} ${mode}, ${where === "top" ? "page at the top" : "scrolled"} (${what || "nothing"} under the dock): all ${pts.length} points of the line swallow a tap`,
            !bad.length && !any,
            `${w.join(", ") || (any ? `${any} calls: ${sent}` : "")} ${bad.slice(0, 4).join("; ")}`,
          );
        }
        await lineOff(mode);
      }
      if (u !== "1" || (width !== 375 && width !== 390)) continue;
      // The box the dock just left: 100, 300 and 500 ms after it goes a finger tap there is
      // dropped; at 700 ms it acts. At the top of Home the Fan's switch is under it.
      await ev(`(${R}.querySelector('.scroller').scrollTop = 0, 1)`);
      for (const D of [100, 300, 500, 700]) {
        await fanOff();
        await lineOn("offline");
        const find = async () =>
          JSON.parse(
            await ev(
              `JSON.stringify((() => { const d = ${R}.querySelector('#statusdock').getBoundingClientRect(); for (const e of ${R}.querySelectorAll('#content [data-act="toggle"]')) { const r = e.getBoundingClientRect(); const t = Math.max(r.top, d.top) + 4, b = Math.min(r.bottom, d.bottom) - 4, l = Math.max(r.left, d.left) + 4, rr = Math.min(r.right, d.right) - 4; if (b > t && rr > l) return { x: Math.round((l + rr) / 2), y: Math.round((t + b) / 2), ent: e.closest('[data-entity]').dataset.entity }; } return null; })())`,
            ),
          );
        // At the top of Home where one is under it (the Fan at 375 and 390 pt in the
        // light), else a switch scrolled under it.
        let target = await find();
        if (!target && (await underDock())) target = await find();
        if (!target) {
          check(`dock old box ${width} pt ${theme}: a switch under the dock`, false, "none");
          break;
        }
        await ev(
          `(window.CALLS.length = 0, window.__clickAt = 0, window.__clickOn || (addEventListener('click', () => (window.__clickAt = performance.now()), true), window.__clickOn = 1), 1)`,
        );
        await evA(
          `(async () => { const p = ${P}; previewNet.offline = false; p.hass = { ...p.hass }; const dk = p.shadowRoot.querySelector('#statusdock'); while (dk.dataset.html) await new Promise((r) => requestAnimationFrame(r)); window.__goneAt = performance.now(); return 1; })()`,
        );
        await sleep(Math.max(0, D - 25));
        await tap(target.x, target.y, 20);
        await sleep(800);
        const after = Math.round(await ev("window.__clickAt - window.__goneAt"));
        const w = JSON.parse(await ev(toggles));
        const k = await sheet();
        if (k) {
          await ev(`(${P}._closeSheet(), 1)`);
          await sleep(700);
        }
        if (D < 700)
          check(
            `dock old box ${width} pt ${theme}: a tap on ${target.ent} ${D} ms after the line goes does nothing`,
            after > 0 && after < 600 && !w.length && !k,
            `tap ${after} ms after; ${w.join(", ")} ${k}`,
          );
        else
          check(
            `dock old box ${width} pt ${theme}: a tap on ${target.ent} ${D} ms after the line goes switches it`,
            w.length === 1 && w[0].endsWith(target.ent) && !k,
            `tap ${after} ms after; ${w.join(", ") || "nothing sent"} ${k}`,
          );
      }
      // The Fan's own switch, not under the dock (the line up), still switches it.
      await fanOff();
      await lineOn("offline");
      const m = await rect(fan);
      await ev(`(${R}.querySelector('.scroller').scrollTop += ${Math.round(m.y - 300)}, 1)`);
      await sleep(400);
      const m2 = await rect(fan);
      const d2 = await rect("#statusdock");
      await ev("(window.CALLS.length = 0, 1)");
      await tap(Math.round(m2.x), Math.round(m2.y));
      await sleep(800);
      const w = JSON.parse(await ev(toggles));
      check(
        `dock ${width} pt ${theme}: a tap on the Fan's switch clear of the dock switches it once`,
        !hit(m2, d2) && w.length === 1 && /switch\.fan/.test(w[0]),
        `${w.join(", ") || "nothing sent"}; switch ${Math.round(m2.t)}-${Math.round(m2.b)}, dock ${d2 ? Math.round(d2.t) : "-"}`,
      );
      await fanOff();
      await lineOff("offline");
    }
  }
}

async function pageTaps({ open, ev, tap, check, P, setHass, sleep }) {
  // The safety case, with real touches.
  const writes = `JSON.stringify(window.CALLS.filter((c) => c.domain).map((c) => c.domain + '.' + c.service + ' ' + (c.data?.entity_id || '')))`;
  const fanIcon = async () =>
    JSON.parse(
      await ev(
        `JSON.stringify((() => { const r = ${P}.shadowRoot.querySelector('#content .tile[data-entity="switch.fan"] .ic').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })())`,
      ),
    );
  const sheet = () => ev(`${P}._sheet?.kind || ''`);
  for (const delay of [100, 300, 400]) {
    await open("?dark&tab=home&u=1&offline");
    const ic = await fanIcon();
    await ev("(window.CALLS.length = 0, 1)");
    await setHass("previewNet.offline = false");
    await sleep(delay);
    await tap(ic.x, ic.y - 56);
    await sleep(800);
    const w = JSON.parse(await ev(writes));
    check(
      `tap above the Fan as the connection returns (${delay} ms): nothing switched`,
      !w.length && !(await sheet()) && (await ev(`${P}.hass.states['switch.fan'].state`)) === "off",
      `${w.join(", ")} ${await sheet()}`,
    );
  }
  await open("?light&tab=home&u=1&offline");
  const ic = await fanIcon();
  await setHass("previewNet.offline = true");
  await sleep(700);
  await setHass("previewNet.offline = false");
  await sleep(700);
  await tap(ic.x, ic.y);
  await sleep(700);
  const w = JSON.parse(await ev(writes));
  check(
    "a tap on the Fan's icon, at the point measured while offline, switches it once",
    w.length === 1 && /switch\.fan/.test(w[0]),
    w.join(", "),
  );
}

// ---- Portrait on phones
// phone-sideways: the phone layout stays, however the phone is held. A page cannot stop iOS from
// turning the Home Assistant app, so the app's
// part is that a phone held any way keeps the phone layout and stays usable. 1. Fresh loads at
// phone, tablet and desktop sizes: a touch-only device with a screen whose short side is under
// 700 points (every iPhone, sideways too, and a foldable's inner screen) always gets the phone
// layout with its bottom bar on screen and nothing wider than the screen; iPads and mouse
// desktops follow their size. 2. A live turn: a sheet open in portrait, the phone
// turned sideways and back; the sheet stays open and inside the screen with its last control
// reachable, the tab and sub-bar pills sit on their tabs, and real taps (the sheet's close
// button, a tab) still act.
async function phoneSideways({ open, ev, tap, check, send }) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const P = "document.querySelector('sol-app-panel')";
  // kind: "touch" (a phone or a tablet: coarse pointer, no hover) or "mouse" (a desktop).
  const size = async (w, h, kind) => {
    const touch = kind === "touch";
    await send("Emulation.setDeviceMetricsOverride", {
      width: w,
      height: h,
      deviceScaleFactor: 2,
      mobile: touch,
      screenWidth: w,
      screenHeight: h,
      screenOrientation:
        w > h ? { type: "landscapePrimary", angle: 90 } : { type: "portraitPrimary", angle: 0 },
    });
    await send(
      "Emulation.setTouchEmulationEnabled",
      touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
    );
  };
  const state = async () =>
    JSON.parse(
      await ev(`JSON.stringify((() => { const p = ${P}; const R = p.shadowRoot; const r = (s) => { const e = R.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height, cx: b.left + b.width / 2 }; };
        const sc = R.querySelector('.scroller');
        return { layout: p.getAttribute('layout') || 'phone', vw: innerWidth, vh: innerHeight, coarse: matchMedia('(pointer: coarse) and (hover: none)').matches,
          over: Math.max(document.documentElement.scrollWidth - innerWidth, sc ? sc.scrollWidth - sc.clientWidth : 0),
          tabs: r('#tabs'), sel: r('#tabs .tab.sel'), pill: r('.tabpill'), sub: r('#subbar .subtab.sel'), subpill: r('#subbar .subpill.on'), head: r('#content [data-sec="head"]'),
          sheet: r('#sheet .sheet'), tab: p._tab }; })())`),
    );
  // The pill sits on its tab: centres within 2 px.
  const onTab = (pill, tab) => Boolean(pill && tab && Math.abs(pill.cx - tab.cx) <= 2);
  const sizes = [
    ["a phone upright (390 x 844)", 390, 844, "touch", "phone"],
    ["a phone sideways (844 x 390)", 844, 390, "touch", "phone"],
    ["a Pro Max sideways (956 x 440)", 956, 440, "touch", "phone"],
    ["an iPhone SE sideways (667 x 375)", 667, 375, "touch", "phone"],
    // Wide and tall enough for the desktop layout by size alone: only the phone rule keeps it.
    ["a foldable phone's inner screen sideways (920 x 640)", 920, 640, "touch", "phone"],
    ["an iPad upright (820 x 1180)", 820, 1180, "touch", "phone"],
    ["an iPad sideways (1180 x 820)", 1180, 820, "touch", "desktop"],
    ["an iPad mini sideways (1133 x 744)", 1133, 744, "touch", "desktop"],
    ["a desktop browser (1440 x 900)", 1440, 900, "mouse", "desktop"],
    ["a desktop browser (1280 x 800)", 1280, 800, "mouse", "desktop"],
    ["a short desktop window (1280 x 560)", 1280, 560, "mouse", "phone"],
    ["a narrow desktop window (800 x 900)", 800, 900, "mouse", "phone"],
  ];
  for (const [label, w, h, kind, want] of sizes) {
    await size(w, h, kind);
    await open("?light&busy&tab=plan");
    const s = await state();
    check(
      `${label}: the ${want} layout`,
      s.layout === want && s.vw === w && s.vh === h,
      `${s.layout} at ${s.vw} x ${s.vh} (touch-only ${s.coarse})`,
    );
    check(`${label}: nothing wider than the screen`, s.over <= 0, `${s.over} px too wide`);
    if (want === "phone") {
      const t = s.tabs;
      check(
        `${label}: the tab bar is at the bottom, on screen`,
        t && t.l >= 0 && t.r <= w + 0.5 && Math.abs(t.b - h) <= 24 && t.h < 120,
        JSON.stringify(t),
      );
      check(
        `${label}: the pills sit on Plan and nothing else`,
        onTab(s.pill, s.sel) && !s.subpill,
        JSON.stringify({ pill: s.pill, sel: s.sel, sub: s.subpill }),
      );
      check(
        `${label}: the header is on screen`,
        s.head && s.head.l >= 0 && s.head.r <= w + 0.5,
        JSON.stringify(s.head),
      );
    }
  }

  // 2. A live turn with a sheet open.
  await size(390, 844, "touch");
  await open("?light&busy&tab=plan:tasks&open=task");
  let s = await state();
  check(
    "upright: the task sheet is open on Plan → Tasks",
    s.sheet && s.layout === "phone" && onTab(s.subpill, s.sub),
    JSON.stringify({ sheet: s.sheet, sub: s.sub, subpill: s.subpill }),
  );
  await size(844, 390, "touch");
  await sleep(700);
  s = await state();
  check(
    "turned sideways: still the phone layout, the sheet still open",
    s.layout === "phone" && s.sheet && s.tab === "plan",
    `${s.layout}, sheet ${JSON.stringify(s.sheet)}, tab ${s.tab}`,
  );
  check(
    "turned sideways: the sheet fits the screen",
    s.sheet && s.sheet.t >= 0 && s.sheet.b <= 390.5 && s.sheet.l >= 0 && s.sheet.r <= 844.5,
    JSON.stringify(s.sheet),
  );
  check(
    "turned sideways: both pills moved with their tabs",
    onTab(s.pill, s.sel) && onTab(s.subpill, s.sub),
    JSON.stringify({ pill: s.pill, sel: s.sel, subpill: s.subpill, sub: s.sub }),
  );
  // The sheet's last control can be scrolled into view and is then inside the screen.
  const last = JSON.parse(
    await ev(
      `JSON.stringify((() => { const R = ${P}.shadowRoot; const sh = R.querySelector('#sheet .sheet'); sh.scrollTop = sh.scrollHeight; const all = [...sh.querySelectorAll('button')].filter((b) => b.offsetWidth); const b = all[all.length - 1].getBoundingClientRect(); return { text: all[all.length - 1].textContent.trim().slice(0, 30), t: b.top, b: b.bottom }; })())`,
    ),
  );
  await sleep(200);
  check(
    "turned sideways: the sheet's last control scrolls into the screen",
    last.t >= 0 && last.b <= 390.5,
    JSON.stringify(last),
  );
  const x = JSON.parse(
    await ev(
      `JSON.stringify((() => { const b = ${P}.shadowRoot.querySelector('#sheet .sheet-x').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })())`,
    ),
  );
  await tap(x.x, x.y);
  await sleep(900);
  s = await state();
  check("turned sideways: a tap on the sheet's close button closes it", !s.sheet, JSON.stringify(s.sheet));
  // Wait out the tap guard after a closing tap (SHEET_GHOST_MS), then a real tap on Progress.
  const prog = JSON.parse(
    await ev(
      `JSON.stringify((() => { const b = ${P}.shadowRoot.querySelector('#tabs .tab[data-tab="progress"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })())`,
    ),
  );
  await tap(prog.x, prog.y);
  await sleep(1000);
  s = await state();
  check(
    "turned sideways: a tap on Progress opens it and its pill follows",
    s.tab === "progress" && onTab(s.pill, s.sel),
    JSON.stringify({ tab: s.tab, pill: s.pill, sel: s.sel }),
  );
  await size(390, 844, "touch");
  await sleep(700);
  s = await state();
  check(
    "turned upright again: the phone layout, Progress, the pill on its tab",
    s.layout === "phone" && s.tab === "progress" && onTab(s.pill, s.sel) && s.over <= 0,
    JSON.stringify({ layout: s.layout, tab: s.tab, pill: s.pill, sel: s.sel, over: s.over }),
  );
}
// A first load with no saved dashboard (the preview's default), the dashboard saved as the app
// saves it on going to the background, then a fresh load with ?keepcache, as the Companion app's
// reload is: the workout page must open (panel/index.js runs _gymAutoCheck only once _fromCache is
// cleared). `extra` is an address the reload carries (a notification's url).
async function gymAutoCached({ open, ev, check }, extra) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const P = "document.getElementById('panel')";
  const st = async () =>
    JSON.parse(
      await ev(
        `JSON.stringify((() => { const p = ${P}; if (!p) return {}; return { live: Boolean(p._data) && !p._fromCache, sheet: p._sheet?.kind || null, tab: p._tab + ':' + p._planView, gymRead: Boolean(p._gymS?.data), kept: window.__cacheKept ?? null, toasts: window.__toasts || [] }; })())`,
      ),
    );
  const base = "?light&gymactive&gymlive";
  await open(base);
  let s = await st();
  for (let i = 0; i < 40 && !(s.live && s.sheet); i++) (await sleep(150), (s = await st()));
  check("first load, no saved dashboard: the workout opens", s.sheet === "gym-workout", JSON.stringify(s));
  await ev(`(${P}._writeCache(true), Boolean(localStorage.getItem('sol-app:cache')))`);
  await open(`${base}&keepcache${extra ? `&${extra}` : ""}`);
  check(
    "the second load began from the saved dashboard",
    (await st()).kept === true,
    JSON.stringify(await st()),
  );
  const t0 = Date.now();
  s = await st();
  while (Date.now() - t0 < 6000 && s.sheet !== "gym-workout") (await sleep(150), (s = await st()));
  check(
    `fresh load with the saved dashboard${extra ? ` and ${extra}` : ""}: the workout page opens within 6 s`,
    s.sheet === "gym-workout",
    JSON.stringify(s),
  );
  await sleep(1500);
  s = await st();
  check(
    "it stays open, and no toast says there is no workout",
    s.sheet === "gym-workout" && !s.toasts.some((t) => /No workout in progress/.test(t)),
    JSON.stringify(s),
  );
  if (extra === "go=plan:gym") check("under it: Plan → Gym", s.tab === "plan:gym", s.tab);
}

// week-review: Week in review (panel/week-review.js), opened from its Progress row with real taps.
// What it pins: a page with the shell's header naming where it came from; the bar's two boxes keep
// their place on every area view and while reads load; Next and Back walk the areas
// and the header's Back goes one area back, then leaves; the reads are only the reviewed ones,
// one at a time, never a dashboard per day; a read that fails says so with Try again, which
// recovers; the earlier-week step reads that week; the last view hands over to Plan the week,
// drawn over the page, and closing it comes back to the review.
async function weekReview({ open, ev, tap, check, send }) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // The weeks this run expects, from the run date (the demo pins only the time, 17:30, so the page
  // opens on this week: Monday to Sunday). The labels are built as week-review.js builds them.
  const iso = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const plus = (day, n) => {
    const d = new Date(`${day}T12:00:00`);
    d.setDate(d.getDate() + n);
    return iso(d);
  };
  const today = iso(new Date());
  const monday = plus(today, -((new Date(`${today}T12:00:00`).getDay() + 6) % 7));
  const lastMonday = plus(monday, -7);
  const label = (start) => {
    const year = start.slice(0, 4) !== today.slice(0, 4);
    const f = (day) =>
      new Date(`${day}T12:00:00`).toLocaleDateString(
        "en-US",
        year ? { month: "short", day: "numeric", year: "numeric" } : { month: "short", day: "numeric" },
      );
    return `${f(start)} to ${f(plus(start, 6))}`;
  };
  const gradeMonths = (start) => [
    ...new Set(Array.from({ length: 14 }, (_, i) => `${plus(start, i - 7).slice(0, 7)}-01`)),
  ];
  // Last week's grades need the months this week's did not (gradeMonths: a week and the one before).
  const newMonths = gradeMonths(lastMonday).filter((m) => !gradeMonths(monday).includes(m));
  const swipe = async (x1, y1, x2, y2) => {
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x1, y: y1 }] });
    for (let i = 1; i <= 12; i++) {
      await send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x1 + ((x2 - x1) * i) / 12, y: y1 + ((y2 - y1) * i) / 12 }],
      });
      await sleep(20);
    }
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(1200);
  };
  const P = "document.querySelector('sol-app-panel')";
  const st = async () =>
    JSON.parse(
      await ev(`JSON.stringify((() => { const p = ${P}; const R = p.shadowRoot; const sh = R.querySelector('#sheet .sheet'); const box = (s) => { const e = R.querySelector(s); if (!e) return ''; const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map(Math.round).join(); };
        return { kind: p._sheet?.kind || null, i: p._sheet?.i ?? -1, mode: sh ? sh.dataset.page || '' : null, back: R.querySelector('#sheet .pg-back span')?.textContent || '', title: R.querySelector('#sheet #sheet-title')?.textContent || '', titles: R.querySelectorAll('#sheet-title').length,
          sub: R.querySelector('#sheet .pg-sub')?.textContent || '', strip: R.querySelector('#sheet .wr-strip h2')?.textContent || '', prev: box('#sheet .wr-prev'), next: box('#sheet .wr-next'), nextText: R.querySelector('#sheet .wr-next')?.textContent.trim() || '',
          body: R.querySelector('#sheet .wr-in')?.textContent.replace(/\\s+/g, ' ').trim() || '', loading: Boolean(R.querySelector('#sheet .wr-in .wr-ph')), retry: Boolean(R.querySelector('#sheet [data-act="wr"][data-action="retry"]')),
          calls: (window.CALLS || []).map((c) => c.type + (c.day ? '@' + c.day : '')), tab: p._tab }; })())`),
    );
  const tapOn = async (sel, wait = 800) => {
    const p = JSON.parse(
      await ev(
        `JSON.stringify((() => { const e = [...${P}.shadowRoot.querySelectorAll(${JSON.stringify(sel)})].filter((x) => x.getClientRects().length)[0]; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })())`,
      ),
    );
    if (!p) throw new Error(`nothing to tap for ${sel}`);
    await tap(p.x, p.y);
    await sleep(wait);
  };
  await open("?light&weekhist&lag=400&failcmd=weekly_review@2&tab=progress");
  // Grades needs only the month's grades, which every dashboard load reads with it, so the first
  // area is drawn from them at once (week-review.js _wrHeldTake). The loading state is checked
  // below on Habits, whose read is held until the check has looked.
  // Habits waits on the week's review (the page's own read, the second of the visit, which fails:
  // failcmd=weekly_review@2), held from the moment the page opens until the loading state on
  // Habits has been seen.
  await ev("(() => { window.previewNet.hold.weekly_review = new Promise((r) => (window.__wrGo = r)); })()");
  const opened = Date.now();
  await tapOn('#content [data-act="wr"][data-action="open"]', 0);
  let s = await st();
  while (!s.strip && Date.now() - opened < 5000) s = await st();
  check(
    "the first area is drawn from the grades already held, with no loading frame",
    s.strip === "Grades" && !s.loading && /average|graded/i.test(s.body),
    `${s.strip}: ${s.body.slice(0, 80)}`,
  );
  await sleep(450);
  s = await st();
  check(
    "the Progress row opens Week in review as a page",
    s.kind === "week-review" &&
      s.mode === "head" &&
      s.back === "Progress" &&
      s.title === "Week in review" &&
      s.titles === 1,
    JSON.stringify(s).slice(0, 300),
  );
  check(
    "it starts on Grades, this week's range under the title",
    s.i === 0 && s.strip === "Grades" && s.sub === label(monday),
    `${s.strip} ${s.sub} (want ${label(monday)})`,
  );
  check(
    "the bottom bar holds only the way on (Back is the header's)",
    !s.prev && s.next,
    `${s.prev} ${s.next}`,
  );
  const prev0 = s.prev;
  const next0 = s.next;
  check("Grades shows the week's average", /average/.test(s.body) && !s.loading, s.body.slice(0, 120));
  await tapOn("#sheet .wr-next", 0);
  const stepped = Date.now();
  s = await st();
  while (s.strip !== "Habits" && Date.now() - stepped < 5000) s = await st();
  check(
    "an area whose read is out shows a loading state in its space",
    s.strip === "Habits" && s.loading,
    `${s.strip}: ${s.body.slice(0, 80)}`,
  );
  const loadingBar = [s.prev, s.next];
  await ev("(window.previewNet.hold = {}, window.__wrGo())");
  await sleep(2500);
  s = await st();
  check(
    "the bar keeps its boxes while the read lands",
    s.prev === loadingBar[0] && s.next === loadingBar[1],
    `${loadingBar} -> ${s.prev} ${s.next}`,
  );
  check(
    "Next goes to Habits; the header's Back names Grades",
    s.i === 1 && s.strip === "Habits" && s.back === "Grades",
    `${s.i} ${s.strip} ${s.back}`,
  );
  check(
    "a read that fails says so in the area, with Try again",
    s.retry && /didn't load/.test(s.body),
    s.body.slice(0, 160),
  );
  check("the bar did not move", s.prev === prev0 && s.next === next0, `${s.prev} ${s.next}`);
  await tapOn('#sheet [data-act="wr"][data-action="retry"]', 2500);
  s = await st();
  check("Try again recovers the area", !s.retry && /kept/.test(s.body), s.body.slice(0, 160));
  await tapOn("#sheet .pg-back", 800);
  s = await st();
  check(
    "the header's Back goes one area back",
    s.kind === "week-review" && s.i === 0 && s.back === "Progress",
    `${s.kind} ${s.i} ${s.back}`,
  );
  await tapOn("#sheet .wr-wk[data-d='-1']", 3000);
  s = await st();
  check(
    "the earlier-week step shows last week, read for that week",
    s.sub === label(lastMonday) && newMonths.every((m) => s.calls.includes(`sol_habits/month_grades@${m}`)),
    `${s.sub} (want ${label(lastMonday)}, months ${newMonths.join()})`,
  );
  await tapOn("#sheet .wr-wk[data-d='1']", 1200);
  for (let k = 0; k < 5; k++) await tapOn("#sheet .wr-next", 900);
  s = await st();
  check(
    "the last view's primary is Plan the week, in the same box",
    s.i === 5 && s.nextText === "Plan the week" && s.next === next0,
    `${s.i} ${s.nextText} ${s.next}`,
  );
  // finance (Sure's balances) and travel (whether travel mode is on) are read beside every
  // dashboard load; the travel writes are travel_set and travel_clear, which stay refused.
  const allowed = new Set([
    "dashboard",
    "month_grades",
    "weekly_review",
    "deep_work",
    "deep_work_range",
    "food_week",
    "gym",
    "gym_set_log",
    "habit_history",
    "finance",
    "travel",
  ]);
  const own = s.calls.filter((c) => c.startsWith("sol_habits/")).map((c) => c.slice(11));
  check(
    "only reviewed reads, and never a dashboard for a day",
    own.every((c) => allowed.has(c.split("@")[0])) && !own.some((c) => c.startsWith("dashboard@")),
    own.filter((c) => !allowed.has(c.split("@")[0]) || c.startsWith("dashboard@")).join(),
  );
  await tapOn("#sheet .wr-next", 1200);
  s = await st();
  check("Plan the week opens over the review", s.kind === "week-reset", s.kind);
  await tapOn("#sheet .sheet[data-kind='week-reset'] .actions .btn:last-child", 1200);
  s = await st();
  check(
    "closing Plan the week comes back to the review's last view",
    s.kind === "week-review" && s.i === 5,
    `${s.kind} ${s.i}`,
  );
  // Plan the week's Wake and Tasks rows open the Plan page with Back naming the
  // review, and Back (the button, then a right swipe) comes back to the review's last view.
  for (const [view, how] of [
    ["wake", "tap"],
    ["tasks", "swipe"],
  ]) {
    await tapOn("#sheet .wr-next", 1200);
    await tapOn(`#sheet [data-act="week-reset-go"][data-view="${view}"]`, 1200);
    const pg = JSON.parse(
      await ev(
        `JSON.stringify({ sheet: ${P}._sheet?.kind || null, at: ${P}._tab + ':' + ${P}._planView, back: ${P}.shadowRoot.querySelector('#content .tb-back')?.textContent.trim() || '' })`,
      ),
    );
    check(
      `Plan the week's ${view} row: Plan › ${view}, Back says Week in review`,
      !pg.sheet && pg.at === `plan:${view}` && pg.back === "Week in review",
      JSON.stringify(pg),
    );
    if (how === "tap") await tapOn("#content .tb-back", 1200);
    else await swipe(100, 500, 330, 505);
    s = await st();
    check(
      `its Back (${how}) comes back to the review's last view, over Progress`,
      s.kind === "week-review" && s.i === 5 && s.tab === "progress",
      `${s.kind} ${s.i} ${s.tab}`,
    );
  }
  for (let k = 0; k < 8; k++) {
    await tapOn("#sheet .pg-back", 600);
    s = await st();
    if (!s.kind) break;
  }
  check("Back from the first area leaves to Progress", !s.kind && s.tab === "progress", `${s.kind} ${s.tab}`);
}

// page-back: the page shell (panel/index.js "Pages") and its Back (panel/nav.js _watchPageSwipe),
// with real touches (DevTools Input.dispatchTouchEvent, so the browser's own touch-action and
// scrolling take part) on the preview's demo page: a page with the standard header and a view
// stack (list → detail). What it pins: the page is the whole screen with the shell's header and
// none of a sheet's ways out; a downward drag never closes it; a vertical-first move scrolls and a
// sideways one that starts at a screen edge, on a sideways scroller or under reduced motion does
// not drag it; a right swipe goes back one level (commit) or springs home (cancel), holding the
// render lock while live; pointercancel, a forced render and the watchdog reset it; Back by tap
// and Escape go one level, and a double tap on Back presses nothing else; typing is asked about;
// a sheet opened over the page returns to it; ordinary sheets still drag down, close on the scrim
// and are rebuilt when they replace a page; the Gym workout's views (the exercise list, a lift)
// go back one level and never close the workout on a downward drag; desktop keeps the dialog.
async function pageBack({ open, ev, tap, check, send }) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const P = "document.querySelector('sol-app-panel')";
  const W = 390;
  const H = 844;
  const st = async () =>
    JSON.parse(
      await ev(`JSON.stringify((() => { const p = ${P}; const R = p.shadowRoot; const sh = R.querySelector('#sheet .sheet'); const sc = R.querySelector('#sheet .scrim'); const b = sh ? sh.getBoundingClientRect() : null;
        const cs = (sel, pseudo) => { const e = R.querySelector(sel); return e ? getComputedStyle(e, pseudo).display : 'gone'; };
        return { kind: p._sheet?.kind || null, view: p._sheet?.view || null, mode: sh ? sh.dataset.page || '' : null, box: b ? [b.left, b.top, b.width, b.height].map(Math.round).join() : '', tr: sh ? sh.style.transform : '', dragging: sh ? sh.classList.contains('dragging') : false,
          solid: sc ? sc.classList.contains('pg-solid') : false, closing: sc ? sc.classList.contains('closing') : false, g: p._gesture?.kind || null, pending: Boolean(p._pendingRender), top: sh ? Math.round(sh.scrollTop) : -1,
          grab: cs('#sheet .grab'), x: cs('#sheet .sheet-x'), dim: cs('#sheet .scrim', '::before'), head: Boolean(R.querySelector('#sheet .pg-head')), title: R.querySelector('#sheet #sheet-title')?.textContent || '', titles: R.querySelectorAll('#sheet-title').length,
          back: R.querySelector('#sheet .pg-back span')?.textContent || '', sub: R.querySelector('#sheet .pg-sub')?.textContent || '', slot: Math.round(R.querySelector('#sheet .pg-slot')?.getBoundingClientRect().width || 0), act: R.querySelector('#sheet .pg-act')?.textContent || '',
          focus: R.activeElement?.id || R.activeElement?.className || '', taps: p._sheet?.taps ?? -1, under: R.querySelector('#pageunder').children.length, kids: R.querySelector('#sheet').children.length, anim: sh ? getComputedStyle(sh).animationName : '',
          tab: p._tab + ':' + p._planView, toast: R.querySelector('#toast')?.hidden === false ? R.querySelector('#toast').textContent : '', acts: (window.__acts || []).join(','), closed: window.__pdClosed || 0, hs: Math.round(R.querySelector('#sheet .pd-hs')?.scrollLeft || 0) }; })())`),
    );
  const at = async (sel, nth = 0) =>
    JSON.parse(
      await ev(
        `JSON.stringify((() => { const e = [...${P}.shadowRoot.querySelectorAll(${JSON.stringify(sel)})].filter((x) => x.getClientRects().length)[${nth}]; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, t: b.top, b: b.bottom }; })())`,
      ),
    );
  const tapOn = async (sel, nth = 0, wait = 700) => {
    const p = await at(sel, nth);
    if (!p) throw new Error(`nothing to tap for ${sel}`);
    await tap(p.x, p.y);
    await sleep(wait);
  };
  // A finger: down at (x1, y1), `n` moves to (x2, y2) every `step` ms. Returns what the page
  // looked like with the finger still down; `end` is "up", "cancel" or "hold" (no lift at all).
  const drag = async (x1, y1, x2, y2, { n = 12, step = 16, end = "up", mid = null, hold = 0 } = {}) => {
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x1, y: y1 }] });
    for (let i = 1; i <= n; i++) {
      await send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x1 + ((x2 - x1) * i) / n, y: y1 + ((y2 - y1) * i) / n }],
      });
      await sleep(step);
    }
    if (mid) await mid();
    if (hold) await sleep(hold);
    const live = await st();
    if (end === "up") await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    if (end === "cancel") await send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await sleep(700);
    return live;
  };
  const clean = (s) => !s.tr && !s.dragging && !s.g && !s.solid && !s.pending;
  const j = (s) => JSON.stringify(s);
  const openDemo = async () => {
    await open("?light&tab=plan:habits&open=page-demo");
    await ev("window.__acts.length = 0");
  };

  // ---- 1. The page itself.
  await openDemo();
  let s = await st();
  check(
    "the page is the whole screen",
    s.kind === "page-demo" && s.mode === "head" && s.box === `0,0,${W},${H}`,
    j(s),
  );
  check(
    "the shell's header: Back names where it goes, the title is #sheet-title, a sub line",
    s.head && s.back === "Plan" && s.title === "Demo page" && s.titles === 1 && s.sub === "0 taps",
    j(s),
  );
  check("no action: its slot still holds 44 px", s.slot === 44 && !s.act, s.slot);
  check(
    "no handle, no close button, no dim layer",
    s.grab === "none" && s.x === "none" && s.dim === "none",
    j(s),
  );
  check("it arrives from the right, not sliding up", s.anim === "pg-in", s.anim);
  check("focus is on the title", s.focus === "sheet-title", s.focus);

  // ---- 2. A downward drag never closes a page: on the header, and on the content at its top.
  for (const [what, x, y] of [
    ["the header", 200, 28],
    ["the content at its top", 200, 320],
  ]) {
    const live = await drag(x, y, x, y + 420, { n: 14 });
    s = await st();
    check(
      `a downward drag on ${what} does not move or close the page`,
      s.kind === "page-demo" && clean(s) && !live.tr && !live.g && !s.closing,
      j({ live: live.tr, g: live.g, s: s.kind }),
    );
  }

  // ---- 3. A vertical-first move scrolls, also when it drifts sideways.
  let live = await drag(200, 640, 200, 300, { n: 14 });
  s = await st();
  check(
    "a vertical drag scrolls the page",
    s.top > 100 && !live.g && !live.tr && clean(s),
    j({ top: s.top, g: live.g }),
  );
  const top1 = s.top;
  live = await drag(120, 640, 200, 340, { n: 14 });
  s = await st();
  check(
    "a vertical-first drag that drifts right still scrolls and never drags the page",
    s.top > top1 + 60 && !live.g && !live.tr && s.kind === "page-demo" && clean(s),
    j({ top: s.top, top1, g: live.g, tr: live.tr }),
  );
  const listTop = s.top;

  // ---- 4. A right swipe that stops short springs home; the render lock is held while live.
  live = await drag(120, 420, 190, 424, {
    n: 10,
    step: 40,
    hold: 200,
    mid: async () => {
      await ev(`window.__drew = ${P}._render()`);
    },
  });
  s = await st();
  check(
    "a right swipe drags the page with the finger",
    live.g === "page" && /translate3d\(\d/.test(live.tr) && live.dragging,
    j(live),
  );
  check(
    "the render lock is held while the page is dragged",
    (await ev("window.__drew")) === false,
    await ev("String(window.__drew)"),
  );
  check(
    "released short of a third of the width: the page springs home and stays",
    s.kind === "page-demo" && s.view === "list" && clean(s) && s.top === listTop && s.closed === 0,
    j(s),
  );
  check(
    "on the first view the screen under the page shows through the drag (Back leads there)",
    !live.solid,
    j(live),
  );

  // ---- 5. The screen edges are skipped (the system's own back gesture lives there).
  live = await drag(10, 420, 260, 424, { n: 12 });
  s = await st();
  check(
    "a swipe that starts at the left edge does nothing",
    !live.g && !live.tr && s.kind === "page-demo" && clean(s),
    j(live),
  );
  const edge = JSON.parse(
    await ev(`JSON.stringify((() => { const p = ${P}; const el = p.shadowRoot.querySelector('#sheet .sheet-body');
    const f = (type, x) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, pointerId: 77, pointerType: 'touch', isPrimary: true, clientX: x, clientY: 420 }));
    f('pointerdown', ${W} - 10); for (let i = 1; i <= 8; i++) f('pointermove', ${W} - 10 + i * 20); const g = p._gesture?.kind || null; f('pointerup', ${W} + 150); return { g, kind: p._sheet?.kind || null }; })())`),
  );
  check("a swipe that starts at the right edge does nothing", !edge.g && edge.kind === "page-demo", j(edge));
  await sleep(500);

  // ---- 6. A sideways scroller inside the page keeps its own swipe.
  await ev(
    `(() => { const sh = ${P}.shadowRoot.querySelector('#sheet .sheet'); sh.scrollTop = 0; ${P}.shadowRoot.querySelector('#sheet .pd-hs').scrollLeft = 300; })()`,
  );
  await sleep(300);
  const hs = await at("#sheet .pd-hs");
  live = await drag(120, hs.y, 300, hs.y + 2, { n: 12 });
  s = await st();
  check(
    "a right swipe on a sideways scroller scrolls it and never drags the page",
    !live.g && !live.tr && s.hs < 300 && s.kind === "page-demo" && clean(s),
    j({ g: live.g, hs: s.hs }),
  );

  // ---- 7. Into the detail view by a tap: the header follows, the view opens at its top, and a
  // second tap in the same place presses nothing.
  await ev(`${P}.shadowRoot.querySelector('#sheet .sheet').scrollTop = 420`);
  await sleep(300);
  const row = JSON.parse(
    await ev(
      `JSON.stringify((() => { const R = ${P}.shadowRoot; const hb = R.querySelector('#sheet .pg-head').getBoundingClientRect().bottom; const e = [...R.querySelectorAll('#sheet .pd-row[data-do="detail"]')].find((x) => x.getBoundingClientRect().top > hb + 40); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, n: e.dataset.n }; })())`,
    ),
  );
  await ev("window.__acts.length = 0");
  await tap(row.x, row.y);
  await sleep(150);
  await tap(row.x, row.y);
  await sleep(800);
  s = await st();
  check(
    "a row opens the detail view: Back, title and action in the same header",
    s.view === "detail" &&
      s.back === "Demo" &&
      s.title === `Row ${row.n}` &&
      s.sub === "Detail" &&
      s.act === "Save" &&
      s.titles === 1 &&
      s.head,
    j(s),
  );
  check("the new view opens at its top", s.top === 0, s.top);
  check("a second tap in the same place 150 ms later presses nothing", s.acts === "page-demo:detail", s.acts);

  // ---- 8. A right swipe past a third goes back one view; the list is where it was.
  live = await drag(100, 420, 330, 426, { n: 12 });
  s = await st();
  check(
    "in a view stack the drag shows a plain backdrop, not the screen under the page",
    live.g === "page" && live.solid,
    j(live),
  );
  check(
    "a right swipe goes back one view, not out of the page",
    s.kind === "page-demo" &&
      s.view === "list" &&
      s.title === "Demo page" &&
      s.back === "Plan" &&
      !s.act &&
      s.slot === 44 &&
      s.closed === 0 &&
      clean(s),
    j(s),
  );
  check("the list comes back where it was", s.top === 420, s.top);
  check("the swipe did not turn the tab under the page", s.tab === "plan:habits", s.tab);

  // ---- 9. Back by a tap, twice in a row: one level only.
  await sleep(600);
  await tap(row.x, row.y);
  await sleep(800);
  s = await st();
  check(
    "a view change moves focus to the new title",
    s.view === "detail" && s.focus === "sheet-title",
    j({ view: s.view, focus: s.focus }),
  );
  await ev("window.__acts.length = 0");
  const backPt = await at("#sheet .pg-back");
  await tap(backPt.x, backPt.y);
  await sleep(150);
  await tap(backPt.x, backPt.y);
  await sleep(800);
  s = await st();
  check(
    "Back on the detail, tapped twice: one level back, the page stays open",
    s.kind === "page-demo" && s.view === "list" && s.acts === "page-back" && s.closed === 0,
    j({ view: s.view, acts: s.acts, kind: s.kind }),
  );
  check("Back kept its place across the views", Math.abs((await at("#sheet .pg-back")).y - backPt.y) < 0.5);

  // ---- 10. Escape: one level at a time.
  await tap(row.x, row.y);
  await sleep(800);
  const esc = async () => {
    for (const type of ["keyDown", "keyUp"])
      await send("Input.dispatchKeyEvent", {
        type,
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
      });
    await sleep(700);
  };
  await esc();
  s = await st();
  check(
    "Escape on the detail goes back to the list, focus on its title",
    s.kind === "page-demo" && s.view === "list" && s.focus === "sheet-title",
    j({ kind: s.kind, view: s.view, focus: s.focus }),
  );
  await esc();
  s = await st();
  check(
    "Escape on the list closes the page as dismissed (onClose ran)",
    !s.kind && s.closed === 1 && s.kids === 0,
    j({ kind: s.kind, closed: s.closed, kids: s.kids }),
  );

  // ---- 11. A drag that is interrupted resets the page: pointercancel, a forced render, the
  // gesture watchdog (4 s without an event).
  await openDemo();
  live = await drag(120, 420, 300, 424, { n: 10, step: 30, end: "cancel" });
  s = await st();
  check(
    "pointercancel mid-drag: the page is reset and stays",
    live.g === "page" && s.kind === "page-demo" && clean(s),
    j({ live: live.g, s }),
  );
  await ev(`${P}.shadowRoot.querySelector('#sheet .sheet').__mark = 1`);
  live = await drag(120, 420, 200, 424, {
    n: 10,
    step: 40,
    hold: 300,
    mid: async () => {
      await ev(`${P}._queueRender(true)`);
      await sleep(300);
    },
  });
  s = await st();
  const kept = await ev(`${P}.shadowRoot.querySelector('#sheet .sheet').__mark === 1`);
  check(
    "a forced render mid-drag waits for the finger: the page is not replaced under it",
    live.g === "page" && live.pending && live.tr && kept,
    j({ g: live.g, pending: live.pending, tr: live.tr, kept }),
  );
  check(
    "after the lift the held render runs and the page is reset",
    s.kind === "page-demo" && clean(s),
    j(s),
  );
  await drag(120, 420, 260, 424, { n: 10, step: 30, end: "hold", hold: 4500 });
  s = await st();
  check("the watchdog resets a drag whose finger never lifts", s.kind === "page-demo" && clean(s), j(s));
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(300);
  live = await drag(120, 420, 200, 424, { n: 10, step: 40 });
  check("the next drag starts clean", live.g === "page" && clean(await st()), j(live));

  // ---- 12. Typing not saved is asked about before Back; Discard goes back.
  await ev(`${P}.shadowRoot.querySelector('#sheet .sheet').scrollTop = 0`);
  await tapOn('#sheet input[name="pd-note"]', 0, 500);
  await send("Input.insertText", { text: "half a thought" });
  await sleep(200);
  await tapOn("#sheet .pg-back");
  s = await st();
  check(
    "Back with typing not saved asks first and keeps the page",
    s.kind === "page-demo" && /unsaved/.test(s.toast) && s.closed === 0,
    j({ kind: s.kind, toast: s.toast }),
  );
  await tapOn("#toast .toast-act");
  s = await st();
  check("Discard then leaves the page", !s.kind && s.closed === 1, j({ kind: s.kind, closed: s.closed }));

  // ---- 13. Back on the first view, tapped twice: the page closes and the second tap presses
  // nothing on the screen that was under it.
  await openDemo();
  const b2 = await at("#sheet .pg-back");
  const underBack = await ev(
    `(() => { const R = ${P}.shadowRoot; const sc = R.querySelector('.scroller'); const first = [...R.querySelectorAll('#content [data-act]')].find((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.left <= ${b2.x} && b.right >= ${b2.x}; }); if (!first) return 'none'; const b = first.getBoundingClientRect(); sc.scrollTop += b.top + b.height / 2 - ${b2.y}; const b3 = first.getBoundingClientRect(); return b3.top <= ${b2.y} && b3.bottom >= ${b2.y} ? first.dataset.act : 'missed'; })()`,
  );
  await sleep(300);
  await ev("window.__acts.length = 0");
  await tap(b2.x, b2.y);
  await sleep(180);
  await tap(b2.x, b2.y);
  await sleep(900);
  s = await st();
  check(
    "a control of the screen below sits under Back",
    underBack !== "none" && underBack !== "missed",
    underBack,
  );
  check(
    "Back tapped twice: the page closes and nothing under it is pressed",
    !s.kind && s.acts === "page-back" && s.closed === 1 && s.tab === "plan:habits",
    j({ kind: s.kind, acts: s.acts, tab: s.tab }),
  );

  // ---- 14. A right swipe on the first view closes the page (it leaves to the right).
  await openDemo();
  live = await drag(100, 420, 330, 426, { n: 12 });
  s = await st();
  check(
    "a right swipe on the first view closes the page as dismissed",
    live.g === "page" && !s.kind && s.closed === 1 && s.kids === 0 && !s.g && s.tab === "plan:habits",
    j({ live: live.g, s }),
  );

  // ---- 15. A sheet opened over the page: the page stays under it and comes back.
  await openDemo();
  await ev(`${P}.shadowRoot.querySelector('#sheet .sheet').scrollTop = 260`);
  await ev(`${P}._perform('page-demo', { do: 'ask' })`);
  await sleep(900);
  s = await st();
  check(
    "a confirm over a page is an ordinary sheet with the page under it",
    s.kind === "confirm" &&
      s.mode === "" &&
      s.grab !== "none" &&
      s.under === 1 &&
      s.titles === 1 &&
      s.title === "Delete it?",
    j(s),
  );
  const grab = await at("#sheet .grab");
  await drag(grab.x, grab.y, grab.x, grab.y + 320, { n: 12 });
  s = await st();
  check(
    "dragging that sheet down returns to the page, where it was",
    s.kind === "page-demo" &&
      s.mode === "head" &&
      s.under === 0 &&
      s.top === 260 &&
      s.closed === 0 &&
      s.title === "Demo page",
    j(s),
  );
  await ev(`${P}._perform('page-demo', { do: 'ask' })`);
  await sleep(900);
  await tap(200, 40);
  await sleep(800);
  s = await st();
  check(
    "a tap on the dimmed page closes the sheet, not the page",
    s.kind === "page-demo" && s.under === 0,
    j({ kind: s.kind, under: s.under }),
  );

  // ---- 16. Ordinary sheets are as before: replaced shell, handle, drag down, scrim tap (the habit
  // sheet).
  await sleep(600);
  await ev(`${P}._openHabitSheet(${P}._habitSource().today.find((x) => x.occurrence).habit.id)`);
  await sleep(1000);
  s = await st();
  check(
    "a sheet that replaces a page gets a sheet's shell (rebuilt, not morphed)",
    s.kind &&
      s.kind !== "page-demo" &&
      s.mode === "" &&
      !s.head &&
      s.grab !== "none" &&
      s.x !== "none" &&
      s.dim !== "none" &&
      s.box !== `0,0,${W},${H}`,
    j(s),
  );
  const g2 = await at("#sheet .grab");
  live = await drag(g2.x, g2.y, g2.x, g2.y + 360, { n: 12 });
  s = await st();
  check(
    "an ordinary sheet still follows a drag on its handle and closes",
    live.g === "sheet" && live.tr && !s.kind && s.kids === 0,
    j({ g: live.g, tr: live.tr, kind: s.kind }),
  );
  await sleep(600);
  await ev(`${P}._openHabitSheet(${P}._habitSource().today.find((x) => x.occurrence).habit.id)`);
  await sleep(1000);
  const body = await at("#sheet .sheet-body");
  const shTop = JSON.parse(
    await ev(`JSON.stringify(${P}.shadowRoot.querySelector('#sheet .sheet').getBoundingClientRect().top)`),
  );
  await drag(200, shTop + 90, 200, shTop + 470, { n: 12 });
  s = await st();
  check(
    "an ordinary sheet still closes on a downward drag from its content",
    Boolean(body) && !s.kind,
    j({ kind: s.kind }),
  );
  await sleep(600);
  await ev(`${P}._openHabitSheet(${P}._habitSource().today.find((x) => x.occurrence).habit.id)`);
  await sleep(1000);
  await tap(200, 20);
  await sleep(800);
  s = await st();
  check("an ordinary sheet still closes on a tap outside it", !s.kind, j({ kind: s.kind }));
  await sleep(600);
  await ev(`${P}._openHabitSheet(${P}._habitSource().today.find((x) => x.occurrence).habit.id)`);
  await sleep(1000);
  await ev("window.pageDemo()");
  await sleep(900);
  s = await st();
  check(
    "a page that replaces a sheet gets a page's shell",
    s.kind === "page-demo" && s.mode === "head" && s.head && s.grab === "none" && s.box === `0,0,${W},${H}`,
    j(s),
  );

  // ---- 17. Reduced motion: no slide in, the page does not follow the finger, Back still works.
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await openDemo();
  s = await st();
  check("reduced motion: the page does not slide in", s.anim === "none" && s.kind === "page-demo", s.anim);
  live = await drag(100, 420, 330, 426, { n: 12 });
  s = await st();
  check(
    "reduced motion: a right swipe is still Back, with nothing sliding",
    live.g === "page" && !/translate3d\([1-9]/.test(live.tr) && !s.kind && s.closed === 1,
    j({ tr: live.tr, kind: s.kind }),
  );
  await send("Emulation.setEmulatedMedia", { features: [] });

  // ---- 18. The Gym workout (a page with its own header): the exercise list and a lift go back
  // one level, and a downward drag closes nothing.
  await open("?light&gymactive&tab=plan:gym&open=gym-active");
  s = await st();
  check(
    "the workout is a page with its own header",
    s.kind === "gym-workout" &&
      s.mode === "bare" &&
      !s.head &&
      s.grab === "none" &&
      s.x === "none" &&
      s.box === `0,0,${W},${H}`,
    j(s),
  );
  await tapOn('#sheet [data-action="pick"]');
  s = await st();
  check("the exercise list opens", s.view === "pick", s.view);
  for (const y of [120, 420]) {
    live = await drag(200, y, 200, y + 380, { n: 12 });
    s = await st();
    check(
      `a downward drag on the exercise list (from y ${y}) keeps the workout open on the list`,
      s.kind === "gym-workout" && s.view === "pick" && !live.g && !live.tr && clean(s),
      j({ kind: s.kind, view: s.view, g: live.g }),
    );
  }
  live = await drag(100, 420, 330, 426, { n: 12 });
  s = await st();
  check(
    "a right swipe on the exercise list goes back to the workout",
    live.g === "page" && s.kind === "gym-workout" && s.view === "log" && clean(s),
    j({ g: live.g, view: s.view, kind: s.kind }),
  );
  await sleep(500);
  await tapOn('#sheet [data-action="l-open"]');
  s = await st();
  check("a lift opens on its own page", s.view === "lift", s.view);
  await esc();
  s = await st();
  check(
    "Escape on a lift goes back to the workout, not out of it",
    s.kind === "gym-workout" && s.view === "log",
    j({ kind: s.kind, view: s.view }),
  );
  await sleep(500);
  await tapOn('#sheet [data-action="l-open"]');
  live = await drag(100, 330, 330, 336, { n: 12 });
  s = await st();
  check(
    "a right swipe on a lift goes back to the workout",
    live.g === "page" && s.kind === "gym-workout" && s.view === "log" && clean(s),
    j({ g: live.g, view: s.view }),
  );
  await sleep(500);
  await drag(100, 420, 330, 426, { n: 12 });
  s = await st();
  check(
    "a right swipe on the workout leaves it running, on Plan → Gym",
    !s.kind && s.tab === "plan:gym" && Boolean(await ev(`Boolean(${P}._gymActive())`)),
    j({ kind: s.kind, tab: s.tab }),
  );

  // ---- 19. Desktop: a page is the centred dialog it was, with the X; Back shows only in a stack.
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
    screenWidth: 1280,
    screenHeight: 800,
  });
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await openDemo();
  s = await st();
  const backShown = async () =>
    ev(`getComputedStyle(${P}.shadowRoot.querySelector('#sheet .pg-back')).display !== 'none'`);
  check(
    "desktop: a page is a centred dialog with its close button and the title row",
    (await ev(`${P}.getAttribute('layout')`)) === "desktop" &&
      s.kind === "page-demo" &&
      s.x !== "none" &&
      s.head &&
      s.title === "Demo page" &&
      s.titles === 1 &&
      s.box !== "0,0,1280,800" &&
      !(await backShown()),
    j(s),
  );
  await ev(`${P}._perform('page-demo', { do: 'detail', n: '1' })`);
  await sleep(700);
  s = await st();
  check(
    "desktop: inside a view stack the header shows Back and the action",
    s.view === "detail" && (await backShown()) && s.act === "Save",
    j({ view: s.view, act: s.act }),
  );
  await esc();
  s = await st();
  check(
    "desktop: Escape goes back one view",
    s.kind === "page-demo" && s.view === "list",
    j({ kind: s.kind, view: s.view }),
  );
  await ev(`${P}.shadowRoot.querySelector('#sheet .sheet-x').click()`);
  await sleep(700);
  s = await st();
  check("desktop: the close button closes the page", !s.kind, j({ kind: s.kind }));
}

// ---- end of the portrait block

// back-edge: swipes with real touches. From the Back edge
// zone (x 28 to 30, past the 24 px Home Assistant keeps) over a Habits row, a Tasks row and the
// routine player's card: Back, and window.CALLS does not change. From x 120 on the same rows and
// card: the row's own swipe, as before (a habit completed, a task completed, a step done).
// chat-scroll: a vertical drag anywhere in the chat popup stays in the popup (panel/index.js
// _watchSheetScrollLeak). The preview's document is made taller than the screen, so a drag that
// leaks scrolls it, as it does Home Assistant's page on the phone. Short thread: drags up and down
// in the middle of the thread, on the composer and on the dim area above the sheet move nothing
// behind; the sheet stays open and in place. Long thread: the thread still scrolls under the
// finger and nothing behind moves. A sideways drag on the short thread still changes the day.
async function chatScroll({ open, ev, check, send }) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const P = "document.querySelector('sol-app-panel')";
  const st = async () =>
    JSON.parse(
      await ev(`JSON.stringify((() => { const p = ${P}; const R = p.shadowRoot; const th = R.querySelector('#sheet .chat-thread'); const sh = R.querySelector('#sheet .sheet');
    return { kind: p._sheet?.kind || null, doc: Math.round(document.scrollingElement.scrollTop), page: Math.round(R.querySelector('.scroller').scrollTop), top: Math.round(th?.scrollTop ?? -1), fits: th ? th.scrollHeight <= th.clientHeight + 1 : null,
      tr: sh?.style.transform || '', sheetTop: Math.round(sh?.getBoundingClientRect().top ?? -1), title: R.querySelector('#sheet-title')?.textContent || '' }; })())`),
    );
  const at = async (sel) =>
    JSON.parse(
      await ev(
        `JSON.stringify((() => { const e = ${P}.shadowRoot.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, t: b.top, b: b.bottom }; })())`,
      ),
    );
  const drag = async (x1, y1, x2, y2, n = 12) => {
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x1, y: y1 }] });
    for (let i = 1; i <= n; i++) {
      await send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x1 + ((x2 - x1) * i) / n, y: y1 + ((y2 - y1) * i) / n }],
      });
      await sleep(16);
    }
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(600);
  };
  const j = (s) => JSON.stringify(s);
  await open("?light&tab=plan:today&open=chat");
  // A document that can scroll, like Home Assistant's around the panel.
  // A document that can scroll, and Safari's rule: a box that cannot scroll passes the drag on,
  // whatever its overscroll-behavior says (Chromium would stop it there and hide the bug).
  const safari = () =>
    ev(`(() => { document.documentElement.style.height = 'auto'; document.body.style.height = '300vh'; document.scrollingElement.scrollTop = 0;
    const R = ${P}.shadowRoot; const css = document.createElement('style'); css.textContent = '.sheet, .chat-thread, .chat-daylist, .scroller { overscroll-behavior: auto !important; }'; R.appendChild(css);
    window.__moves = []; window.addEventListener('touchmove', (e) => window.__moves.push(e.defaultPrevented), { passive: true }); return true; })()`);
  const moves = async () =>
    JSON.parse(
      await ev(
        "JSON.stringify((() => { const m = window.__moves; window.__moves = []; return { n: m.length, held: m.filter(Boolean).length }; })())",
      ),
    );
  await safari();
  // A short thread: only the newest message is left.
  await ev(
    `(() => { const th = ${P}.shadowRoot.querySelector('#sheet .chat-thread'); const items = [...th.children]; items.slice(0, -1).forEach((e) => e.remove()); return th.children.length; })()`,
  );
  await sleep(200);
  let s = await st();
  check(
    "the document behind can scroll",
    JSON.parse(
      await ev(
        "JSON.stringify((() => { const d = document.scrollingElement; d.scrollTop = 50; const y = d.scrollTop; d.scrollTop = 0; return y; })())",
      ),
    ) === 50,
  );
  check(
    "the chat is open with a short thread that cannot scroll",
    s.kind === "capture" && s.fits === true,
    j(s),
  );
  const sheetTop = s.sheetTop;
  const th = await at("#sheet .chat-thread");
  const mid = th.t + (th.b - th.t) * 0.5;
  await moves();
  await drag(195, mid, 195, mid - 260);
  s = await st();
  let m = await moves();
  check("short thread, drag up: the popup holds every move", m.n > 0 && m.held === m.n, j(m));
  check(
    "short thread, drag up from the middle: nothing behind moves",
    s.doc === 0 && s.page === 0 && s.kind === "capture" && s.sheetTop === sheetTop && !s.tr,
    j(s),
  );
  await drag(195, mid - 80, 195, mid + 160);
  s = await st();
  check(
    "short thread, drag down from the middle: nothing behind moves, the chat stays open",
    s.doc === 0 && s.page === 0 && s.kind === "capture" && s.sheetTop === sheetTop && !s.tr,
    j(s),
  );
  const comp = await at("#sheet .chat-send");
  await drag(60, comp.y, 60, comp.y - 260);
  s = await st();
  check(
    "a drag beside the composer moves nothing behind",
    s.doc === 0 && s.page === 0 && s.kind === "capture",
    j(s),
  );
  await drag(195, Math.max(8, sheetTop - 14), 195, Math.max(8, sheetTop - 14) + 200);
  s = await st();
  check("a drag on the dim area above the sheet moves nothing behind", s.doc === 0 && s.page === 0, j(s));
  await moves();
  await drag(60, mid, 340, mid + 6);
  s = await st();
  check(
    "a sideways drag on the short thread still changes the day",
    s.kind === "capture" && s.title !== "Today" && s.doc === 0,
    j(s),
  );

  // A long thread still scrolls under the finger.
  await open("?light&tab=plan:today&open=chat");
  await safari();
  await ev(
    `(() => { const th = ${P}.shadowRoot.querySelector('#sheet .chat-thread'); const items = [...th.querySelectorAll(':scope > .chat-item')]; for (let i = 0; i < 6; i++) items.forEach((e) => th.prepend(e.cloneNode(true))); th.scrollTop = th.scrollHeight; return th.scrollHeight; })()`,
  );
  await sleep(300);
  s = await st();
  const bottom = s.top;
  check("the long thread can scroll", s.fits === false && bottom > 100, j(s));
  const th2 = await at("#sheet .chat-thread");
  const mid2 = th2.t + (th2.b - th2.t) * 0.5;
  await moves();
  await drag(195, mid2 - 120, 195, mid2 + 160);
  s = await st();
  m = await moves();
  check("long thread: the moves are left to the thread's own scrolling", m.n > 0 && m.held === 0, j(m));
  check(
    "long thread, drag down: the thread scrolls back, nothing behind moves",
    s.top < bottom - 40 && s.doc === 0 && s.page === 0 && s.kind === "capture",
    j({ ...s, bottom }),
  );
}

async function backEdge({ open, ev, check, send }) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const P = "document.querySelector('sol-app-panel')";
  const st = async () =>
    JSON.parse(
      await ev(`JSON.stringify((() => { const p = ${P}; const R = p.shadowRoot;
    return { tab: p._tab + ':' + p._planView, sheet: p._sheet?.kind || null, n: (window.CALLS || []).length, g: p._gesture?.kind || null,
      writes: (window.CALLS || []).filter((c) => ['sol_habits/action', 'sol_habits/task_action', 'sol_habits/routine_action'].includes(c.type)).map((c) => c.type.slice(11) + ':' + (c.action || '')) }; })())`),
    );
  const what = (x, y) =>
    ev(
      `(() => { const e = ${P}.shadowRoot.elementFromPoint(${x}, ${y}); return e ? (e.closest('#sheet .player[data-hswipe]') ? 'card' : e.closest('.swipe') ? 'row' : e.tagName) : 'nothing'; })()`,
    );
  // A finger: down at (x1, y1), 12 moves to (x2, y2) about 250 ms in all, then lifted.
  const swipe = async (x1, y1, x2, y2) => {
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x1, y: y1 }] });
    for (let i = 1; i <= 12; i++) {
      await send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x1 + ((x2 - x1) * i) / 12, y: y1 + ((y2 - y1) * i) / 12 }],
      });
      await sleep(20);
    }
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(1400);
  };
  // Loaded and quiet: the page's first reads have all landed.
  const settle = async () => {
    let n = -1;
    for (let k = 0; k < 20; k++) {
      await sleep(400);
      const m = Number(await ev("(window.CALLS || []).length"));
      if (m === n) return;
      n = m;
    }
  };
  const openPlayer = async () => {
    await open("?light&busy&tab=plan:routines");
    await ev(`${P}.shadowRoot.querySelector('#content [data-act="player"]').click()`);
    await sleep(900);
    await settle();
  };
  for (const [page, want] of [
    ["habits", "action:complete"],
    ["tasks", "task_action:complete"],
  ]) {
    await open(`?light&busy&tab=plan:${page}`);
    await settle();
    const under = await what(30, 400);
    let a = await st();
    await swipe(30, 400, 330, 405);
    let b = await st();
    check(`${page}: the edge swipe starts over a row`, under === "row", under);
    check(
      `${page}: a right swipe from x 30 over a row goes Back to Plan`,
      b.tab === "plan:dash" && !b.g,
      b.tab,
    );
    check(
      `${page}: it sends nothing (window.CALLS unchanged)`,
      b.n === a.n && !b.writes.length,
      `${a.n} -> ${b.n} ${b.writes}`,
    );
    await open(`?light&busy&tab=plan:${page}`);
    await settle();
    a = await st();
    await swipe(120, 400, 330, 405);
    b = await st();
    check(
      `${page}: a swipe from x 120 still completes the row, once`,
      b.tab === `plan:${page}` && b.writes.length === 1 && b.writes[0] === want && !a.writes.length,
      `${b.tab} ${b.writes}`,
    );
  }
  await openPlayer();
  const card = await what(28, 450);
  const a = await st();
  await swipe(28, 450, 330, 455);
  let b = await st();
  check(
    "player: the edge swipe starts on the card",
    a.sheet === "player" && card === "card",
    `${a.sheet} ${card}`,
  );
  check(
    "player: a right swipe from x 28 on the card goes Back to Routines",
    !b.sheet && b.tab === "plan:routines",
    `${b.sheet} ${b.tab}`,
  );
  check(
    "player: it sends nothing (window.CALLS unchanged)",
    b.n === a.n && !b.writes.length,
    `${a.n} -> ${b.n} ${b.writes}`,
  );
  await openPlayer();
  await st();
  await swipe(120, 450, 330, 455);
  b = await st();
  check(
    "player: a swipe from x 120 on the card still marks the step done, in the player",
    b.sheet === "player" && b.writes.length === 1 && b.writes[0] === "routine_action:done",
    `${b.sheet} ${b.writes}`,
  );
}

// Chrome that never started or stopped answering is the machine, not the app.
const runSafe = (name) =>
  run(name).catch((e) => ({
    name,
    ok: false,
    timeout: /Chrome stopped answering/.test(e.message),
    state: `error:${e.message}`,
    failed: "[]",
    errors: [],
  }));

// At most four Chromes at a time: with all the demos at once a loaded machine made the timing
// checks flaky. Results keep the order of `names`.
const LIMIT = Number(process.env.SOL_APP_DEMO_JOBS) || 4;
const results = new Array(names.length);
let nextJob = 0;
await Promise.all(
  Array.from({ length: Math.min(LIMIT, names.length) }, async () => {
    while (nextJob < names.length) {
      const i = nextJob++;
      results[i] = await runSafe(names[i]);
    }
  }),
);
// Retry once, alone: a demo that ran out of time (or whose Chrome stopped
// answering) while others ran beside it, with no check failed, runs again by itself after the
// rest. Its line says so either way; a failed check is never retried. SOL_APP_DEMO_RETRY=0 turns
// this off; a run of one demo at a time has nothing to retry.
const retried = [];
if (process.env.SOL_APP_DEMO_RETRY !== "0" && Math.min(LIMIT, names.length) > 1) {
  for (let i = 0; i < results.length; i++) {
    const first = results[i];
    if (first.ok || !first.timeout) continue;
    console.log(
      `sol-app demo ${first.name}: ran out of time beside other demos (${first.state}); running it again alone`,
    );
    results[i] = { ...(await runSafe(names[i])), firstTry: first.state };
    retried.push(results[i]);
  }
}
let bad = 0;
for (const r of results) {
  const again = r.firstTry
    ? `; first run beside others timed out (${r.firstTry}), ${r.ok ? "passed" : "failed"} on a retry alone`
    : "";
  console.log(
    `sol-app demo ${r.name}: ${r.ok ? `ok${/checks$/.test(r.state) ? ` (${r.state}${again})` : again ? ` (${again.slice(2)})` : ""}` : `FAILED (${r.state}${again}) ${r.failed}${r.vis ? ` page visibilityState: ${r.vis}` : ""}`}${r.errors.length ? ` page errors: ${r.errors.slice(0, 3).join(" | ")}` : ""}`,
  );
  if (!r.ok) bad += 1;
}
if (retried.length)
  console.log(
    `sol-app demos: ${retried.filter((r) => r.ok).length} of ${retried.length} that timed out under load passed when run alone (${retried.map((r) => r.name).join(", ")})`,
  );
process.exit(bad ? 1 : 0);
