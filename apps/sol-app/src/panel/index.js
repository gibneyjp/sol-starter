// The panel element. Core lifecycle, data loading and region rendering live here; the other
// panel modules add their methods to this class through mix().

import {
  REFRESH_MS,
  TABS,
  TAB_ALIASES,
  FONT_FREDOKA_URL,
  FONT_NUNITO_URL,
  SOL_DESKTOP_MIN,
  SHEET_GHOST_MS,
  TAP_SWAP_MS,
  TAP_SWAP_PX,
  OFFLINE_LINE_MS,
  DOCK_GHOST_MS,
  UNDO_MS,
  SOL_PERF,
  solPerfMark,
  DEFAULT_CONFIG,
  esc,
} from "../constants.js";
import { solAppLogic } from "../logic.js";
import { STYLES, STYLES_PRESS, scaleFonts } from "../styles.js";
import { STYLES_PLAN } from "../styles-plan.js";
import { STYLES_VIEWS } from "../styles-views.js";
import { STYLES_CAPTURE } from "../styles-capture.js";
import { STYLES_TODAY } from "../styles-today.js";
import { STYLES_HOME } from "../styles-home.js";
import { STYLES_SHEETS } from "../styles-sheets.js";
import { STYLES_GYM } from "../styles-gym.js";
import { STYLES_GYM_X } from "../styles-gym-explorer.js";
import { STYLES_DEEP } from "../styles-deep.js";
import { STYLES_MANAGE } from "../styles-manage.js";
import { solMascot } from "../art.js";
import {
  solHaptic,
  solReduced,
  solFlipCapture,
  solFlipPlay,
  solBarCapture,
  solGrowBars,
  solMs,
  solSlowAnim,
  solClamp,
  solSettleMs,
  solAxisLock,
  solSheetOffset,
  solSheetDismiss,
  SolVelocity,
  SOL_BAR_SEL,
  SOL_EASE,
  solTabDir,
  solGestureStale,
} from "../motion.js";

// @font-face inside a shadow root is ignored, so the two fonts are added to the document, once.
// A family the page already declares is left alone; a file that fails to load only means the
// fallback font (the font stacks in styles.js).
let solFontsRegistered = false;
function registerSolFonts() {
  if (solFontsRegistered) return;
  solFontsRegistered = true;
  const fonts = globalThis.document?.fonts;
  if (!fonts || typeof globalThis.FontFace !== "function") return;
  const has = (family) => [...fonts].some((f) => f.family.replace(/["']/g, "") === family);
  for (const [family, url, weight] of [
    ["Fredoka", FONT_FREDOKA_URL, "500 700"],
    ["Nunito", FONT_NUNITO_URL, "600 800"],
  ]) {
    if (has(family)) continue;
    try {
      const face = new FontFace(family, `url(${url}) format('woff2')`, { weight, display: "swap" });
      fonts.add(face);
      face.load().catch(() => {});
    } catch (_) {
      /* fallback font */
    }
  }
}

import { EventsMethods } from "./events.js";
import { ActionsMethods } from "./actions.js";
import { TodayMethods } from "./today.js";
import { RowsMethods } from "./rows.js";
import { HabitsMethods } from "./habits.js";
import { VoiceMethods } from "./voice.js";
import { ChatMethods } from "./chat.js";
import { CalendarMethods } from "./calendar.js";
import { TasksMethods } from "./tasks.js";
import { PlanMethods } from "./plan.js";
import { GymMethods } from "./gym.js";
// Gym: the workout screen, Edit days and the reports, mixed in like gym.js.
import { GymWorkoutMethods } from "./gym-workout.js";
import { GymDaysMethods } from "./gym-days.js";
import { GymLogMethods } from "./gym-log.js";
import { GymExplorerMethods } from "./gym-explorer.js";
import { GymLiftMethods } from "./gym-lift.js";
import { DeepWorkMethods } from "./deep-work.js";
import { HomeMethods } from "./home.js";
import { InsightsMethods } from "./insights.js";
import { ManageMethods } from "./manage.js";
import { TravelMethods } from "./travel.js";
import { FinanceMethods } from "./finance.js";
import { FinanceAnalyticsMethods } from "./finance-analytics.js";
import { SheetsMethods } from "./sheets.js";
import { PlayerMethods } from "./player.js";
import { NavMethods } from "./nav.js";

// What _patchSections keeps in place across a patch (FLIP): every section of the tab (not the
// header) and every element with data-flip (Up next entries and habit and task rows, keyed like
// the busy keys: habit:<occ>, task:<id>).
const SOL_FLIP_SEL = ':scope > [data-sec]:not([data-sec="head"]), [data-flip]';

// The desktop layout also needs this much panel height: a landscape phone (932 x 430) is
// wide but too short for the rail, whose Home tab would fall below the screen.
const SOL_DESKTOP_MIN_H = 600;

// A phone never gets the desktop layout, however it is held. A touch-only device
// (coarse pointer, no hover) whose screen's short side is under this many points is a phone:
// every iPhone is at most 440 (a Pro Max), an iPhone Duo's inner screen 626, an iPad mini 744.
// The screen's size, unlike the panel's, does not change when the phone turns, so the layout
// cannot flip mid-rotation; a mouse or trackpad device is never affected.
const SOL_PHONE_SCREEN_MAX = 700;
const solIsPhone = () => {
  const s = globalThis.screen;
  const short = Math.min(Number(s?.width) || Infinity, Number(s?.height) || Infinity);
  return (
    short < SOL_PHONE_SCREEN_MAX &&
    Boolean(globalThis.matchMedia?.("(pointer: coarse) and (hover: none)")?.matches)
  );
};

// A list's check buttons, which the general tap guard never drops (_swapClick): a habit's
// and a task's round check, a routine step row on Plan → Routines and in the shutdown sheet.
const SOL_LIST_CHECKS =
  '#content .hit[data-act="habit-done"], #content .hit[data-act="task-done"], #content .steprow > .row[data-act="routine-step"], #sheet .sd-step[data-act="routine-step"]';

export class SolAppPanel extends HTMLElement {
  constructor() {
    super();
    solPerfMark("created");
    this._hass = null;
    this._narrow = false;
    this._config = { ...DEFAULT_CONFIG };
    // Plan is the first tab; a saved "today" (the old Today tab) opens Plan's
    // dashboard, since the constructor uses only an alias's tab.
    const savedTab = this._readPref("tab", "plan");
    const alias = TAB_ALIASES[savedTab];
    this._tab = alias ? alias.tab : TABS.some((t) => t.id === savedTab) ? savedTab : "plan";
    // Plan always opens on its dashboard, after a reload too; the sub-page is never restored.
    this._planView = "dash";
    this._wakeFrom = "dash";
    // Progress too: it opens on its dashboard; a page comes only from a link.
    this._progressView = "dash";
    // Older versions saved the Plan view and its folded sections; neither is read any more.
    try {
      for (const k of ["plan-view", "plan-folded"]) localStorage.removeItem(`sol-app:${k}`);
    } catch (_) {
      /* private mode */
    }
    // A reload of the web view comes back where the page was (panel/nav.js scroll memory).
    this._restoreScroll = {
      key: solAppLogic.scrollKey(this._tab, this._subView(this._tab)),
      top: null,
      boot: true,
    };
    this._data = null;
    this._grades = null;
    this._week = null;
    this._loading = false;
    this._error = null;
    this._loadedAt = 0;
    this._busy = new Set();
    this._sheet = null;
    this._toast = null;
    this._taskDraft = "";
    this._taskDue = "today";
    this._signature = "";
    this._renderQueued = false;
    this._pendingRender = false;
    this._loadPromise = null;
    this._nextLoad = null;
    this._gradesDue = true;
    this._secCache = {};
    this._secKeys = "";
    this._sheetFocusReturn = null;
    this._expandedRooms = new Set();
    this._systemOpen = false;
    // Home Assistant connection generation: bumped on every "ready" (a reconnect). The dashboard
    // records the generation it last worked on (_dashOkGen); see panel/chat.js.
    this._connGen = 0;
    this._dashOkGen = null;
    // The first draw enters like a tab switch; after that only real tab changes animate.
    this._tabEnter = true;
    const seen = Number(this._readPref("attention-seen", ""));
    this._attentionSeen = Number.isFinite(seen) && this._readPref("attention-seen", "") !== "" ? seen : null;
    this._restoreCache();
    this._tvVisit();
    this._restoreTaskDraft();
    this._chatLocal = this._chatRestorePending();
  }

  set hass(hass) {
    const first = !this._hass;
    if (first && hass) solPerfMark("hass");
    this._hass = hass;
    this._applyTheme();
    // Home Assistant reuses state objects for entities that didn't change, so comparing
    // references for the entities this app shows is cheap, even with many updates a second.
    // The status dock's offline line (_staleStrip) follows the connection: a change of it
    // draws now (the line itself waits OFFLINE_LINE_MS, armed there).
    const off = this._offline();
    if (first || this._statesChanged(hass) || off !== this._offSeen) this._queueRender();
    this._watchConnection(hass?.connection);
    if (first && this.isConnected && !this._loadPromise) this._load();
  }

  // Light by day and for 90 minutes after sunset, dark the rest of the night (logic.js
  // themeFromSun). The 90-minute mark is not a sun.sun state change, so one timer is armed for the
  // next flip; it is cleared on disconnect and the theme is checked again when the page shows.
  _applyTheme() {
    const hass = this._hass;
    if (!hass) return;
    const { dark, nextChange } = solAppLogic.themeFromSun(
      new Date(),
      hass.states?.["sun.sun"],
      hass.themes?.darkMode,
    );
    if (this.hasAttribute("dark") !== dark) {
      // Night adds a strip of sky above the content (the scroller's top padding). When the page
      // is scrolled, move scrollTop by the change so what is on screen stays put; at the top the
      // strip simply appears or goes.
      const scroller = this.shadowRoot?.querySelector(".scroller");
      const padBefore =
        scroller && scroller.scrollTop > 0 ? parseFloat(getComputedStyle(scroller).paddingTop) || 0 : null;
      this.toggleAttribute("dark", dark);
      if (padBefore !== null) {
        const delta = (parseFloat(getComputedStyle(scroller).paddingTop) || 0) - padBefore;
        if (delta) scroller.scrollTop += delta;
      }
      // The mascots switch with the colours, at once: a full render may wait while a field has
      // focus (_queueRender), so only the mascot nodes are swapped here. The render that follows
      // draws them from the new theme anyway.
      for (const node of this.shadowRoot?.querySelectorAll(".mascot") || []) {
        const size = node.querySelector("svg")?.getAttribute("width") === "32" ? "small" : "large";
        node.outerHTML = solMascot(dark, size);
      }
      this._syncThemeColor();
      // Colours only, but the bars' pills are placed again anyway, without motion.
      this._barsReplace?.();
      this._queueRender();
    }
    const at = nextChange ? nextChange.getTime() : null;
    if (at === this._themeAt) return;
    clearTimeout(this._themeTimer);
    this._themeTimer = null;
    this._themeAt = at;
    if (at === null || !this.isConnected) return;
    // setTimeout overflows past about 24.8 days; a day is plenty, the check simply runs again.
    const wait = Math.min(Math.max(at - Date.now(), 0) + 1000, 864e5);
    this._themeTimer = setTimeout(() => {
      this._themeTimer = null;
      this._themeAt = null;
      this._applyTheme();
    }, wait);
  }

  // The document's theme-color: the Home Assistant companion app and Safari tint the status
  // bar area from it, and Home Assistant sets it to its own header colour. While the panel is on
  // screen it is the Sol page colour (--sol-page-base: cream by day, the night sky's navy); the
  // value it had is put back when the panel is removed. Home Assistant writing its own colour
  // meanwhile (a theme change) is remembered as the value to restore, and Sol's is set again.
  _syncThemeColor() {
    if (!this.isConnected || typeof document === "undefined" || !document.head) return;
    const want = getComputedStyle(this).getPropertyValue("--sol-page-base").trim();
    if (!want) return;
    let metas = [...document.head.querySelectorAll('meta[name="theme-color"]')];
    if (!metas.length) {
      const meta = document.createElement("meta");
      meta.name = "theme-color";
      meta.dataset.solApp = "";
      document.head.appendChild(meta);
      metas = [meta];
    }
    this._themeMetas ||= new Map();
    for (const meta of metas) {
      if (!this._themeMetas.has(meta))
        this._themeMetas.set(meta, meta.hasAttribute("data-sol-app") ? null : meta.getAttribute("content"));
      if (meta.getAttribute("content") !== want) meta.setAttribute("content", want);
    }
    this._themeColor = want;
    if (!this._themeMetaObs && typeof MutationObserver === "function") {
      this._themeMetaObs = new MutationObserver((records) => {
        for (const r of records) {
          const meta = r.target;
          const now = meta.getAttribute("content");
          if (!this._themeMetas?.has(meta) || now === this._themeColor) continue;
          this._themeMetas.set(meta, now);
          meta.setAttribute("content", this._themeColor);
        }
      });
    }
    this._themeMetaObs?.disconnect();
    for (const meta of metas)
      this._themeMetaObs?.observe(meta, { attributes: true, attributeFilter: ["content"] });
  }

  _restoreThemeColor() {
    this._themeMetaObs?.disconnect();
    this._themeMetaObs = null;
    for (const [meta, prev] of this._themeMetas || []) {
      if (prev === null) meta.remove();
      else meta.setAttribute("content", prev);
    }
    this._themeMetas = null;
    this._themeColor = null;
  }

  _statesChanged(hass) {
    const states = hass?.states || {};
    const count = Object.keys(states).length;
    if (!this._ids || count !== this._idsCount) {
      this._ids = this._entityIds();
      this._idsCount = count;
      this._prevStates = null;
    }
    const prev = this._prevStates;
    this._prevStates = states;
    return !prev || this._ids.some((id) => states[id] !== prev[id]);
  }

  // After Home Assistant restarts, its connection fires "ready". Reload then instead of waiting
  // for the next minute, and retry a few times while the Sol integration is still starting.
  _watchConnection(conn) {
    if (!conn || conn === this._conn || typeof conn.addEventListener !== "function") return;
    // Each "ready" starts a new connection: what the chat concluded about missing commands on the
    // old one (panel/chat.js) is asked again.
    this._onReady ||= () => {
      this._connGen += 1;
      if (this._chatCmd === "missing") this._chatCmd = null;
      this._chatChannelMissing = false;
      // Back: the offline line goes now, not with the next state update or the reload.
      this._queueRender();
      this._retryLoad(0);
    };
    // Lost: the offline line shows at once (_staleStrip), without waiting for a new hass.
    this._onDown ||= () => this._queueRender();
    this._conn?.removeEventListener?.("ready", this._onReady);
    this._conn?.removeEventListener?.("disconnected", this._onDown);
    conn.addEventListener("ready", this._onReady);
    conn.addEventListener("disconnected", this._onDown);
    this._conn = conn;
  }

  async _retryLoad(attempt) {
    clearTimeout(this._retryTimer);
    await this._load();
    if (!this.isConnected) return;
    if (
      this._error &&
      /unknown command|not loaded|connection|didn't answer|unavailable/i.test(this._error) &&
      attempt < 5
    ) {
      this._retryTimer = setTimeout(
        () => this._retryLoad(attempt + 1),
        [2_000, 5_000, 10_000, 20_000, 30_000][attempt],
      );
    }
  }

  get hass() {
    return this._hass;
  }

  set narrow(value) {
    if (this._narrow === Boolean(value)) return;
    this._narrow = Boolean(value);
    this._queueRender();
  }

  set panel(panel) {
    const config = panel?.config || {};
    this._config = { ...DEFAULT_CONFIG, ...config };
    // The example rooms stand in until the config has its own (home.js _homeRooms).
    this._exampleRooms = !config?.rooms;
    this._ids = null; // the watched entities follow the config
    this._queueRender();
  }

  connectedCallback() {
    // The loader imports this file asynchronously, so Home Assistant may set hass, panel and
    // narrow on the element before the class is defined. Those land as plain properties that
    // hide the setters; move them through the setters now.
    for (const prop of ["panel", "narrow", "hass"]) {
      if (Object.prototype.hasOwnProperty.call(this, prop)) {
        const value = this[prop];
        delete this[prop];
        this[prop] = value;
      }
    }
    solPerfMark("connected");
    this._perfFlagRead();
    registerSolFonts();
    this._watchLayout();
    // Gym's rest buzz, if a rest was running when the panel was taken out (its timer is released
    // in disconnectedCallback).
    this._gymRestArm?.();
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `<style>${STYLES}${scaleFonts(STYLES_PLAN)}${scaleFonts(STYLES_VIEWS)}${scaleFonts(STYLES_CAPTURE)}${scaleFonts(STYLES_TODAY)}${scaleFonts(STYLES_HOME)}${scaleFonts(STYLES_SHEETS)}${scaleFonts(STYLES_GYM)}${scaleFonts(STYLES_GYM_X)}${scaleFonts(STYLES_DEEP)}${scaleFonts(STYLES_MANAGE)}${STYLES_PRESS}</style><div class="navbar" id="navbar"><button class="nb-back" id="navback" data-act="plan-back" aria-label="Back"><ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon></button><span class="nb-t" aria-hidden="true"></span></div><div class="app"><div class="scroller"><div class="ptr" aria-hidden="true"><div class="ptr-in">${solMascot(this.hasAttribute("dark"), "small")}<span class="ptr-label">Pull to refresh</span></div></div><div class="wrap" id="content"></div></div></div><nav class="tabbar" aria-label="Tab bar"><div class="subclip"><div class="subbar" id="subbar">${this._subBarMarkup()}</div></div><span class="tabpill" aria-hidden="true"></span><div class="inner" id="tabs"></div></nav><div class="statusdock" id="statusdock" role="status"></div><div id="pageunder"></div><div id="sheet"></div><div class="toast" id="toast" role="status" aria-live="polite" hidden></div><div class="sr" id="announce" aria-live="polite"></div>`;
      // Keep a toast with Undo on screen while it is touched or focused.
      const toast = this.shadowRoot.querySelector("#toast");
      const hold = () => {
        this._toastHeld = true;
        clearTimeout(this._toastTimer);
      };
      const release = () => {
        this._toastHeld = false;
        if (this._toast) this._armToast();
      };
      toast.addEventListener("focusin", hold);
      toast.addEventListener("pointerenter", hold);
      toast.addEventListener("focusout", release);
      toast.addEventListener("pointerleave", release);
      // iOS applies :active (pressed states) only when a touch listener exists.
      this.shadowRoot.addEventListener("touchstart", () => {}, { passive: true });
      // A field focused inside a sheet is kept in sight above the keyboard (_fieldIntoView).
      this.shadowRoot.addEventListener("focusin", (event) => {
        const t = event.target;
        // Not the chat's composer: it is pinned to the bottom of its sheet already (panel/voice.js).
        if (
          t.closest?.(".sheet") &&
          !t.closest(".chat-composer") &&
          /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)
        )
          this._fieldIntoView(t);
        this._selectNumber(t);
      });
      // The toast as a tap target of its own, like the dock below (a solid toast, _toastSolid).
      for (const type of ["click", "mousedown", "mouseup"]) toast.addEventListener(type, () => {});
      // First of all: a tap on the status dock stops there (_dockSwallow). Its own click
      // listener makes the dock a tap target in the browser's touch adjustment: without one, a
      // touch near the dock's edge was moved to the nearest control under it (a tile's icon).
      const dockEl = this.shadowRoot.querySelector("#statusdock");
      for (const type of ["click", "mousedown", "mouseup"]) dockEl.addEventListener(type, () => {});
      for (const type of [
        "pointerdown",
        "pointermove",
        "pointerup",
        "touchstart",
        "touchmove",
        "touchend",
        "mousedown",
        "mouseup",
        "click",
        "dblclick",
        "auxclick",
        "contextmenu",
      ]) {
        this.shadowRoot.addEventListener(type, (event) => this._dockSwallow(event), {
          capture: true,
          passive: !/^(click|dblclick|auxclick|contextmenu)$/.test(type),
        });
      }
      // Before any handler: the second tap of a double tap on a sheet's button.
      this.shadowRoot.addEventListener("click", (event) => this._ghostClick(event), true);
      this.shadowRoot.addEventListener(
        "pointerdown",
        () => (this._tapAt = this._userAt = performance.now()),
        true,
      );
      // The last thing the user did, a key included (_wrote: a write after it retires an older Undo).
      this.shadowRoot.addEventListener(
        "keydown",
        (event) => {
          if (event.key === "Enter" || event.key === " ") this._userAt = performance.now();
        },
        true,
      );
      this.shadowRoot.addEventListener("click", (event) => this._onClick(event));
      this.shadowRoot.addEventListener("input", (event) => this._onInput(event));
      this.shadowRoot.addEventListener("change", (event) => this._onInput(event));
      this.shadowRoot.addEventListener("submit", (event) => this._onSubmit(event));
      // Before any recognizer: a gesture left over from a lost pointerup ends here.
      this.shadowRoot.addEventListener("pointerdown", (event) => this._gestureCheckStale(event), true);
      this.shadowRoot.addEventListener("pointerdown", (event) => this._onPointerDown(event));
      this.shadowRoot.addEventListener("pointermove", (event) => this._onPointerMove(event));
      this.shadowRoot.addEventListener("pointerup", (event) => this._onPointerUp(false, event));
      this.shadowRoot.addEventListener("pointercancel", (event) => {
        this._onPointerUp(true, event);
        // Only the dragging pointer's cancel ends the gesture; another finger's doesn't (V-5).
        const pid = this._gesture?.pid;
        if (pid == null || event.pointerId == null || event.pointerId === pid) this._gestureEnd();
      });
      // A system interruption (call, alert, Control Center) ends whatever drag was live, and
      // leaves no half-finished touch state behind.
      this.shadowRoot.addEventListener(
        "touchcancel",
        (event) => {
          this._gestureEnd();
          if (!event.touches?.length) this._resetTouchState();
        },
        { passive: true },
      );
      // Holding a row or a Home tile is ours (long-press): no system menu or text selection.
      this.shadowRoot.addEventListener("contextmenu", (event) => {
        if (event.target.closest?.(".swipe, [data-press]")) event.preventDefault();
      });
      // Tapping a due-date chip must not take focus from the task field (that closes the keyboard).
      this.shadowRoot.addEventListener("mousedown", (event) => {
        if (event.target.closest?.("[data-keep-focus]")) event.preventDefault();
      });
      this.shadowRoot.addEventListener("keydown", (event) => {
        // Deep work's lists: Enter in the add field adds the item instead of sending the form.
        if (event.key === "Enter" && !event.isComposing && this._sheet && this._dwEnter(event)) return;
        // In the chat, Command or Control + Enter sends (Enter alone is a new line, as on a phone).
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && event.target?.name === "chat-text") {
          event.preventDefault();
          return this._sendChat();
        }
        // Escape closes the chat's day list before the sheet.
        if (event.key === "Escape" && this._chatListOpen && this._isChatSheet())
          return this._chatToggleList();
        if (event.key === "Escape" && this._sheet) {
          // On a page Escape is Back, one level (_pageBack); a sheet closes.
          if (this._sheet.page) this._pageBack();
          else if (this._leaveDirty()) this._askDiscard();
          else this._closeSheet({ dismissed: true });
        }
        // Tab stays inside an open sheet.
        if (event.key === "Tab" && this._sheet) {
          const sheet = this.shadowRoot.querySelector("#sheet .sheet");
          const items = [
            ...(sheet?.querySelectorAll(
              'button:not([disabled]), input:not([disabled]), select, textarea, a[href], [tabindex]:not([tabindex="-1"])',
            ) || []),
          ].filter((el) => el.tabIndex >= 0 && !el.closest("[hidden]"));
          if (!items.length) return;
          const first = items[0];
          const last = items[items.length - 1];
          const active = this.shadowRoot.activeElement;
          if (event.shiftKey && (active === first || !sheet.contains(active))) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && (active === last || !sheet.contains(active))) {
            event.preventDefault();
            first.focus();
          }
        }
      });
      this._watchSheetDrag();
      this._watchSheetScrollLeak();
      this._watchPageSwipe();
      this._watchPlayerSwipe();
      this._watchStepDrag();
      const scroller = this.shadowRoot.querySelector(".scroller");
      scroller.addEventListener("scroll", () => this._onScroll(scroller), { passive: true });
      this._watchPull(scroller);
      this._watchTabSwipe();
      this._watchHSwipe();
      this.shadowRoot.addEventListener("contextmenu", (event) => {
        if (event.target.closest?.("[data-entity]")) event.preventDefault();
      });
      this.shadowRoot.addEventListener("focusout", () => {
        if (this._pendingRender) setTimeout(() => this._queueRender(), 0);
      });
    }
    this._onVisible = () => {
      // Hidden or back to the front: either way the next screen shown is a new visit:
      // the evening order (today.js _lateReset) and the critical banner's place (_holdAttn).
      this._lateReset?.();
      this._attnVisit = null;
      this._bellVisit = null;
      // The offline line's wait (OFFLINE_LINE_MS, _staleStrip) starts again: a connection that
      // dropped as the app went to the back gets its grace to reconnect when it comes back.
      this._offSince = 0;
      if (document.visibilityState !== "visible") {
        // Home Assistant may alert when a rest ends now (panel/gym-live.js).
        this._gymLive?.("back");
        this._gymAutoVisit = null;
        this._gestureEnd();
        this._resetTouchState();
        if (this._data && !this._fromCache) this._writeCache(true);
        return;
      }
      this._applyTextScale();
      // A /sol?capture=voice link that arrived while the page was hidden records now.
      this._capLinkRun();
      // A phone that slept through sunrise or the after-sunset mark gets the right theme now.
      this._themeAt = undefined;
      this._applyTheme();
      // The visit starts now, not at whatever render comes next.
      this._queueRender();
      // A closed sheet's hook that waited for the app to come back (_sheetAfterClose).
      this._afterCloseWait?.();
      if (Date.now() - this._loadedAt > 15_000) this._load();
      // The app is on screen (no rest alert needed), and a workout in progress opens at the
      // visit's start (panel/gym-live.js).
      this._gymLive?.("front");
      this._gymAutoStart?.();
    };
    this._applyTextScale();
    this._themeAt = undefined;
    this._applyTheme();
    this._syncThemeColor();
    document.addEventListener("visibilitychange", this._onVisible);
    this._timer = setInterval(() => {
      if (document.visibilityState === "visible") this._load();
    }, REFRESH_MS);
    // The minute clock (greeting, "now" labels) only matters while the app is on screen.
    this._clock = setInterval(() => {
      if (document.visibilityState === "visible") this._queueRender();
    }, 60_000);
    if (this._hass && !this._loadPromise) this._load();
    // Opening the panel is a visit's start too (panel/gym-live.js): a workout in progress
    // opens once the data says so.
    this._gymAutoStart?.();
    // The reminder's link, /sol?reflect=deep-work, now and on Home Assistant's navigation.
    this._dwWatchLink(true);
    // The Back Tap link, /sol?capture=voice: the Sol chat, recording at once.
    this._capWatchLink(true);
    // Find: its stylesheet, its shortcuts and the /sol?go= address (panel/find.js).
    this._findWatch?.(true);
    this._queueRender();
  }

  // Desktop layout: the host gets layout="desktop"
  // while the panel itself (Home Assistant's sidebar excluded) is at least SOL_DESKTOP_MIN px
  // wide, and no layout attribute below that, so every phone rule stays as it was. Styles for
  // the wide layout are written under :host([layout="desktop"]); code asks _isDesktop().
  // Never on a phone (solIsPhone above), so a phone turned sideways keeps the phone layout.
  _watchLayout() {
    if (this._layoutObserver || typeof ResizeObserver !== "function") return;
    const apply = (width, height) => {
      const desktop = width >= SOL_DESKTOP_MIN && height >= SOL_DESKTOP_MIN_H && !solIsPhone();
      if (desktop === this.hasAttribute("layout")) return;
      if (desktop) this.setAttribute("layout", "desktop");
      else this.removeAttribute("layout");
      this._onLayoutChange?.(desktop);
    };
    this._layoutObserver = new ResizeObserver((entries) => {
      const r = entries[entries.length - 1].contentRect;
      apply(r.width, r.height);
      this._fitTitles?.();
    });
    // The display font arriving late changes the titles' widths.
    document.fonts?.ready?.then(() => this._fitTitles?.());
    this._layoutObserver.observe(this);
    const box = this.getBoundingClientRect();
    apply(box.width, box.height);
  }

  _isDesktop() {
    return this.getAttribute("layout") === "desktop";
  }

  disconnectedCallback() {
    this._layoutObserver?.disconnect();
    this._layoutObserver = null;
    this._dwWatchLink(false);
    this._capWatchLink(false);
    this._findWatch?.(false);
    // Deep work's running clock (panel/deep-work.js).
    clearInterval(this._dwTick);
    this._dwTick = null;
    document.removeEventListener("visibilitychange", this._onVisible);
    this._conn?.removeEventListener?.("ready", this._onReady);
    // And "disconnected": otherwise every re-attach added one more listener.
    this._conn?.removeEventListener?.("disconnected", this._onDown);
    this._conn = null;
    clearTimeout(this._retryTimer);
    clearTimeout(this._noDataTimer);
    this._noDataTimer = null;
    clearTimeout(this._offTimer);
    this._offTimer = null;
    this._offSince = 0;
    this._restoreThemeColor();
    clearTimeout(this._themeTimer);
    this._themeTimer = null;
    this._themeAt = undefined;
    this._cancelPress();
    // A drag cut off by the removal is put back (its reset runs: #content's inline transform,
    // a row's offset, the sheet's), so a later reconnect starts clean.
    this._gestureEnd();
    this._swipe = null;
    // Timers and the title observer go with the element.
    // A scroll position still waiting to be saved is saved now.
    if (this._scrollSaveTimer && this._tabScroll) {
      try {
        sessionStorage.setItem("sol-app:scroll", JSON.stringify(this._tabScroll));
      } catch (_) {
        /* private mode */
      }
    }
    // Gym's clock tick on the workout screen and the In progress card (panel/gym-workout.js).
    clearInterval(this._gymTick);
    this._gymTick = null;
    // Round "usability": also the toast's own timer (it fired on a removed element), the
    // closing sheet's and Gym's rest countdown; the Gym queue's
    // "storage" listener (panel/gym.js _gymQueueListen, on window) and the lift page's band
    // observer (panel/gym-lift.js). Each is set up again by the code that needs it. Plan → Tasks'
    // hide timer for done rows is armed again by the next Tasks render (tasks.js).
    for (const t of [
      "_playerUndoTimer",
      "_nudgeTimer",
      "_scrollSaveTimer",
      "_contentInTimer",
      "_toastOutTimer",
      "_enterTimer",
      "_toastTimer",
      "_sheetCloseTimer",
      "_gymRestTimer",
      "_taskHideTimer",
    ]) {
      clearTimeout(this[t]);
      clearInterval(this[t]);
      this[t] = null;
    }
    if (this._gymQueueHeard) {
      window.removeEventListener("storage", this._gymQueueHeard);
      this._gymQueueHeard = null;
    }
    this._gymBandObs?.disconnect?.();
    this._gymBandObs = null;
    // A toast caught leaving is hidden now rather than left half-faded; one still up goes with
    // its timer (it would otherwise be there, with its Undo, whenever the panel comes back).
    const toastEl = this.shadowRoot?.querySelector("#toast");
    this._toast = null;
    this._toastAction = null;
    this._toastHeld = false;
    if (toastEl) {
      toastEl.classList.remove("out");
      toastEl.hidden = true;
      this.style.removeProperty("--toast-pad");
    }
    // A sheet caught sliding away is taken out now (its timer went with the others above).
    const sheetEl = this.shadowRoot?.querySelector("#sheet");
    if (!this._sheet && sheetEl?.firstElementChild?.matches?.(".closing, .flinging")) sheetEl.innerHTML = "";
    this.shadowRoot
      ?.querySelector("#content")
      ?.classList.remove("content-in", "tab-enter", "from-r", "from-l", "far");
    clearTimeout(this._rowSettle?.timer);
    this._rowSettle = null;
    this._titleIO?.disconnect();
    this._titleIO = null;
    // The bars' resize watchers (panel/nav.js _watchBars) go too; the next render after a
    // reconnect sets them up again.
    this._barsRO?.disconnect();
    if (this._barsReplace) removeEventListener("resize", this._barsReplace);
    this._barsRO = undefined;
    this._barsReplace = null;
    clearInterval(this._timer);
    clearInterval(this._clock);
    clearInterval(this._tick);
    this._tick = null;
    // The chat's keyboard listeners, thread observer and poll go with the element.
    clearTimeout(this._chatPollTimer);
    this._chatPollTimer = null;
    this._chatViewport(false);
    this._chatRO?.disconnect();
    this._chatRO = null;
    this._chatThreadEl = null;
    this.removeAttribute("chat-open");
    if (this._rec) {
      this._releaseRecording(this._rec);
      this._rec = null;
    }
  }

  // Follows the iPhone's text-size setting. WebKit resolves `font: -apple-system-body` to the
  // Dynamic Type body size (17 px at the default setting). Other browsers keep a scale of 1.
  _applyTextScale() {
    let scale = 1;
    try {
      if (globalThis.CSS?.supports?.("font", "-apple-system-body")) {
        const probe = document.createElement("span");
        probe.style.font = "-apple-system-body";
        probe.style.position = "absolute";
        probe.style.visibility = "hidden";
        this.shadowRoot.appendChild(probe);
        const px = parseFloat(getComputedStyle(probe).fontSize);
        probe.remove();
        if (px > 0) scale = Math.min(1.5, Math.max(0.85, px / 17));
      }
    } catch (_) {
      scale = 1;
    }
    this._setTextScale(scale);
  }

  // --u for every font size, plus the `bigtext` host attribute from 1.25 up (the accessibility
  // sizes): CSS has no query on a custom property, so layouts that must change at large text (the
  // routine player, styles-sheets.js) key on :host([bigtext]). The preview's ?u= calls this too.
  _setTextScale(scale) {
    const u = String(Math.round(scale * 100) / 100);
    const big = Number(u) >= 1.25;
    if (this.hasAttribute("bigtext") !== big) this.toggleAttribute("bigtext", big);
    if (this.style.getPropertyValue("--u") === u) return;
    this.style.setProperty("--u", u);
    // The tab bar's labels change size: its pills are placed again without motion.
    requestAnimationFrame(() => this._barsReplace?.());
    // Some layouts (Today's summary bar, Progress's glance row) restack at large sizes.
    this._queueRender();
  }

  // _onScroll, the compact title, pull to refresh and scroll memory: panel/nav.js.

  _entityIds() {
    const c = this._config;
    const ids = [];
    for (const x of c.climate || []) ids.push(x.temperature, x.humidity);
    for (const x of c.quick_actions || []) ids.push(x.entity);
    for (const r of c.rooms || []) for (const e of r.entities || []) ids.push(e.entity);
    for (const x of c.system || []) ids.push(x.entity);
    ids.push(c.remote?.state, c.attention_entity);
    for (const x of c.attention_sources || []) ids.push(x.entity);
    for (const x of c.critical || []) ids.push(x.entity);
    for (const x of c.wind_down || []) ids.push(x.entity);
    for (const x of c.modes || []) ids.push(x.entity);
    if (c.wake) ids.push(...(c.wake.running || []), ...(c.wake.settings || []).map((x) => x.entity));
    // Calendars are read through their own refresh (_loadCalendar), so they aren't watched here.
    if (c.stretch) ids.push(...Object.values(c.stretch));
    // Focus session timer and bedtime, so their changes redraw at once.
    if (c.focus) ids.push(c.focus.timer, c.focus.mode);
    if (c.bedtime) ids.push(c.bedtime);
    return ids.filter(Boolean);
  }

  // Every call gives up after a while: during a reconnect Home Assistant queues messages, and
  // one that never settles would leave a spinner or a busy row stuck. Voice uploads get longer.
  _send(message, ms = message.type === "sol_habits/capture_voice" ? 120_000 : 20_000) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Sol didn't answer. Check your connection.")), ms);
    });
    this._wrote(message.type);
    return Promise.race([this._hass.callWS(message), timeout]).finally(() => clearTimeout(timer));
  }

  // Device commands get the same limit, so a tile or a form never stays busy for good.
  _service(domain, service, data, ms = 20_000) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Home Assistant didn't answer. Check your connection.")), ms);
    });
    this._wrote();
    return Promise.race([this._hass.callService(domain, service, data), timeout]).finally(() =>
      clearTimeout(timer),
    );
  }

  // ONE UNDO, ONE ACTION. If an Undo toast stayed up for its 8 s whatever the user did next, then with a slow connection "All to today", then a task ticked, then Undo
  // would take the move back, not the tick. Every write goes through _send or _service, and tells this:
  //   - a write that follows a newer gesture than the toast on screen retires that toast's Undo.
  //     The button stays in its box, greyed, and does nothing (so a tap aimed at it never lands
  //     on the row under it), and the toast leaves like one without a button. The sends of the
  //     action the toast itself belongs to are not newer (a gym set from the quick line goes out
  //     after its toast is up), and neither is a resend made with no gesture since.
  //   - _writeSeq counts the gestures that wrote, so _run can tell its caller that a newer one
  //     went out while its own was on the way (_undoAction: that toast then has no Undo at all).
  // Reads (logic.js isRead) count for nothing.
  _wrote(type = null) {
    if (type && solAppLogic.isRead(type)) return;
    const g = this._userAt || 0;
    if (g > (this._writeGesture ?? -1)) {
      this._writeGesture = g;
      this._writeSeq = (this._writeSeq || 0) + 1;
    }
    const a = this._toastAction;
    if (!this._toast || a?.label !== "Undo" || a.retired || g <= (this._toastAt || 0)) return;
    this._toastAction = { label: a.label, retired: true };
    if (!this._toastHeld) this._armToast();
    this._renderToast();
  }

  // The Undo for the write _run just made (call it right after `await this._run(...)`): null when
  // a newer gesture's write went out meanwhile, so the toast names what happened and offers no
  // Undo that the user would take for the newer action's.
  _undoAction(run) {
    return this._runNewer ? null : { label: "Undo", run };
  }

  // Loads are never dropped: a request made while one is running queues exactly one more, and
  // every caller's promise settles only after data at least as new as its request has arrived.
  _load({ grades = false } = {}) {
    if (!this._hass) return Promise.resolve();
    if (grades) {
      this._gradesDue = true;
      this._gradesGen = (this._gradesGen || 0) + 1;
    }
    if (this._loadPromise) {
      if (!this._nextLoad) {
        this._nextLoad = this._loadPromise.then(() => {
          this._nextLoad = null;
          return this._load();
        });
      }
      return this._nextLoad;
    }
    this._loading = true;
    this._queueRender();
    this._loadPromise = this._fetchAll().finally(() => {
      this._loading = false;
      this._loadPromise = null;
      this._noDataRetry();
      this._queueRender();
    });
    return this._loadPromise;
  }

  // With nothing to show at all (no saved copy either), a failed load tries again by itself
  // 5 s, 15 s and 30 s later; after that the 60 s refresh and the Try again button remain. Data
  // arriving resets the count; the timer is cleared when the panel is removed.
  _noDataRetry() {
    if (this._data) {
      this._noDataTries = 0;
      clearTimeout(this._noDataTimer);
      this._noDataTimer = null;
      return;
    }
    const n = this._noDataTries || 0;
    const wait = solAppLogic.noDataRetryDelay(n);
    if (!this._error || this._noDataTimer || this._nextLoad || wait == null || !this.isConnected) return;
    this._noDataTimer = setTimeout(() => {
      this._noDataTimer = null;
      this._noDataTries = n + 1;
      if (this.isConnected && !this._data) this._load();
    }, wait);
  }

  // Instant start: the last good dashboard is kept on this phone and shown at once on the next
  // open, with the refresh icon spinning until fresh data replaces it. Older than 18 hours is
  // ignored, so a new morning never opens on yesterday's list.
  _restoreCache() {
    try {
      const cached = JSON.parse(localStorage.getItem("sol-app:cache") || "null");
      // Versioned, so a saved copy from an older app build is ignored rather than misread.
      if (
        !cached ||
        cached.v !== 1 ||
        !Number.isFinite(cached.at) ||
        Date.now() - cached.at > 18 * 3_600_000 ||
        !cached.data
      )
        return;
      // Only the current habit day (which rolls over at 4 AM): yesterday's list would let a
      // tap complete yesterday's habits before fresh data arrives.
      if (cached.data?.habit_day?.current_day !== solAppLogic.habitDay()) return;
      this._data = cached.data;
      // The version Sol gave that copy: sent with the first read, which then costs a few bytes
      // when the day has not changed since.
      this._dataVersion = typeof cached.ver === "string" ? cached.ver : null;
      this._grades = cached.grades || null;
      // Deep work's day, shown until Sol's own answer replaces it; a deep link waits for that.
      if (cached.dw?.day === cached.data.habit_day.current_day && Array.isArray(cached.dw.sessions))
        this._dwS = { data: cached.dw, at: cached.at, cached: true };
      this._loadedAt = cached.at;
      this._fromCache = true;
    } catch (_) {
      /* no storage, or a corrupt entry: start empty */
    }
  }

  // Written at most every 10 minutes, and whenever the app goes to the background.
  // Never while the data carries an optimistic patch (_run): only Sol's own copy is saved.
  _writeCache(force = false) {
    if (this._dataLocal) return;
    if (!force && this._cacheWrittenAt && Date.now() - this._cacheWrittenAt < 600_000) return;
    try {
      const dw = this._dwS?.data?.day === this._data?.habit_day?.current_day ? this._dwS.data : null;
      const text = JSON.stringify({
        v: 1,
        at: this._loadedAt,
        data: this._data,
        grades: this._grades,
        ...(this._dataVersion ? { ver: this._dataVersion } : {}),
        ...(dw ? { dw } : {}),
      });
      if (text !== this._lastCache) localStorage.setItem("sol-app:cache", text);
      this._lastCache = text;
      this._cacheWrittenAt = Date.now();
    } catch (_) {
      /* storage full or blocked; the app still works without it */
    }
  }

  // The dashboard and, when due, the month's grades are fetched side by side. A dashboard that
  // left before an optimistic patch (_run) and lands after it is older than what is on screen: it
  // is dropped, and the load the patch queued brings the fresh one.
  async _fetchAll() {
    try {
      // When the request left, not when it came back: the chat compares reads by this (chat.js).
      const sentAt = Date.now();
      // Which optimistic patch the screen was on when the request left (see _markPatched).
      const sentSeq = this._patchSeq || 0;
      // The lean dashboard (logic.js dashMessage): smaller, with today's deep work in it, and
      // "unchanged" when the copy held here is still Sol's (never claimed for a copy that carries
      // a local patch). An older integration refuses it once per connection (_dashRead) and is
      // asked the plain way, with deep work as its own read beside it (panel/deep-work.js _dwRead).
      const lean = this._dashPlainGen !== this._connGen;
      const known = lean && this._data && !this._dataLocal ? this._dataVersion || null : null;
      const dwSeq = this._dwSeq || 0;
      const dashboard = this._dashRead(lean, known);
      if (!lean) this._dwRead();
      // Money only while Manage is the tab on screen, at most every five minutes (_manageReads).
      // Manage's own visit asks too (panel/manage.js _mgVisit), so no other tab pays for it.
      if (this._tab === "manage") this._manageReads();
      // Grades change only after an action or when the habit day rolls over.
      const gen = this._gradesGen || 0;
      const monthDay = this._gradesDay;
      const fetchGrades = () =>
        this._send({ type: "sol_habits/month_grades", ...(monthDay ? { day: monthDay } : {}) }).catch(
          () => null,
        );
      let gradesReq = this._gradesDue || !this._grades ? fetchGrades() : null;
      let got;
      try {
        got = solAppLogic.dashAnswer(await dashboard);
        solPerfMark("answer", { answerUnchanged: got.unchanged });
      } catch (error) {
        gradesReq?.catch(() => {});
        throw error;
      }
      // Unchanged: the copy on screen stays, the same object, so nothing is drawn again.
      const data = got.unchanged ? this._data : got.data;
      const day = data?.habit_day?.current_day;
      // The habit day rolled over since the grades were read: read them now (rare, so in turn).
      if (!gradesReq && day && this._grades?.current_day !== day) gradesReq = fetchGrades();
      const grades = gradesReq ? await gradesReq : null;
      if (grades) {
        // A month picked meanwhile wins; a newer request for fresh grades keeps the flag.
        if (this._gradesDay === monthDay) this._grades = grades;
        if ((this._gradesGen || 0) === gen) this._gradesDue = false;
      }
      this._error = null;
      if (solAppLogic.answerIsStale(sentSeq, this._patchSeq)) return;
      // Travel mode's cut (panel/travel.js), as this visit draws it; an unchanged copy has it.
      this._data = got.unchanged ? data : solAppLogic.travelView(data, this._tvNow());
      this._dataVersion = got.version;
      this._dataLocal = false;
      this._loadedAt = Date.now();
      if (this._dashPlainGen !== this._connGen) this._dwFromDash(got, dwSeq);
      // The integration answers on this connection, so an "unknown command" now is a real one.
      this._dashOkGen = this._connGen;
      // Finance answered "unknown command" before this: ask once more now, so an older backend is
      // recognised at once and not a minute later.
      if (this._fnS?.unknownTemp) this._fnRead();
      this._tvRead();
      this._dashSentAt = sentAt;
      this._chatAfterDash?.();
      // The first answer tells Home Assistant the app is on screen, and
      // the visit's jump to a workout in progress gets its answer.
      if (!this._gymLiveFront && document.visibilityState === "visible") {
        this._gymLiveFront = true;
        this._gymLive?.("front");
      }
      // The phone's own habit day at load time: if it changes, a rollover passed since.
      this._loadedPhoneDay = solAppLogic.habitDay();
      this._fromCache = false;
      // After _fromCache is cleared: the check counts the dashboard only once it is Sol's own
      // answer, so on an open that drew the saved day first (every reload of the web view, which
      // is what a tap on the Live Activity does) it would otherwise wait for ever.
      this._gymAutoCheck?.();
      this._writeCache();
      this._loadCalendar().catch(() => {});
      this._loadStreaks().catch(() => {});
      if (this._tab === "progress") this._loadWeek();
      if (this._viewDay && (!this._pastData || this._pastError)) this._loadPast();
    } catch (error) {
      this._error = this._errorMessage(error);
      this._failedAt = Date.now();
    }
  }

  // ---- Cold open timing (constants.js SOL_PERF, logic.js perfLine) ---------------------------
  // The marks are always taken (a few numbers, once per page). /sol?perf shows them as Today's
  // last line from then on, /sol?perf=0 hides them again.
  _perfFlagRead() {
    let flag = null;
    try {
      flag = solAppLogic.perfFlag(location.search);
    } catch (_) {
      /* no address to read */
    }
    if (flag != null) this._writePref("perf", flag ? "1" : "0");
    this._perfOn = this._readPref("perf", "0") === "1";
  }

  // Called after each draw: the first one with anything in it, and the first one of Sol's own
  // answer. "Ready" is the first moment after that draw when the page is free to take a tap.
  _perfPainted(content) {
    if (SOL_PERF.ready != null || !content?.children.length) return;
    solPerfMark("paint", {
      paintFrom: !this._data ? "placeholders" : this._fromCache ? "saved day" : "live",
    });
    if (!this._data || this._fromCache || !solPerfMark("live")) return;
    requestAnimationFrame(() =>
      setTimeout(() => {
        solPerfMark("ready");
        try {
          localStorage.setItem(
            "sol-app:perf-last",
            JSON.stringify({
              at: Date.now(),
              marks: SOL_PERF,
              bundle: this._perfBundle(),
              line: this._perfText(),
            }),
          );
        } catch (_) {
          /* storage blocked: the line still shows */
        }
        if (this._perfOn) this._queueRender();
      }, 0),
    );
  }

  // The browser's own record of the bundle's download (null where it keeps none).
  _perfBundle() {
    try {
      const e = performance
        .getEntriesByType("resource")
        .filter((x) => /\/sol-app\.js(\?|$)/.test(x.name))
        .pop();
      return e
        ? {
            start: e.startTime,
            duration: e.duration,
            transfer: e.transferSize,
            encoded: e.encodedBodySize,
            decoded: e.decodedBodySize,
          }
        : null;
    } catch (_) {
      return null;
    }
  }

  _perfText() {
    return solAppLogic.perfLine(SOL_PERF, this._perfBundle());
  }

  // The dashboard read itself. Lean first; an integration from before the lean dashboard refuses
  // the new keys, which is remembered for this connection (a restart of Home Assistant may bring
  // a newer integration) and answered by the plain message and deep work's own read. "Unchanged"
  // for a copy that is no longer held (it cannot happen while loads run one at a time, but the
  // screen must never be left empty by it) is asked again in full.
  async _dashRead(lean, known) {
    if (lean) {
      try {
        const answer = await this._send(solAppLogic.dashMessage(true, known));
        if (answer?.unchanged === true && !(known && this._data))
          return await this._send(solAppLogic.dashMessage(true));
        return answer;
      } catch (error) {
        if (!solAppLogic.refusedKeys(error)) throw error;
        this._dashPlainGen = this._connGen;
        this._dataVersion = null;
        this._dwRead();
      }
    }
    return this._send(solAppLogic.dashMessage(false));
  }

  // Today's deep work as the lean dashboard brought it (`got`, logic.js dashAnswer), under the
  // rules of deep work's own read (panel/deep-work.js _dwRead): an answer that left before a
  // deep work write is older than that write's own answer and is dropped. An unchanged answer
  // with no deep work in it says the copy held is still right. Whenever the copy held may not be
  // what the version describes, the deep work half of the version is forgotten, so the next
  // dashboard sends it again; and with nothing usable in the answer, deep work is read by itself.
  _dwFromDash(got, seq) {
    const s = (this._dwS ||= {});
    const forget = () =>
      (this._dataVersion = this._dataVersion ? `${this._dataVersion.split(".")[0]}.` : null);
    if ((this._dwSeq || 0) !== seq || this._busy.has("dw") || s.reading) return forget();
    if (got.deepWork && Array.isArray(got.deepWork.sessions)) {
      s.error = null;
      s.missing = false;
      return this._dwTake(got.deepWork);
    }
    if (got.unchanged && !got.hasDeepWork && s.data) {
      // Still Sol's: a saved copy counts as fresh now (a reflection link waits for that).
      s.error = null;
      s.cached = false;
      s.at = Date.now();
      return this._dwLinkRun();
    }
    forget();
    return this._dwRead();
  }

  // Manage's reads beside a dashboard load, never waited for, each with its own five-minute rule
  // (finance.js _fnRead, finance-analytics.js _faRead). A pull asks Sure afresh.
  _manageReads() {
    const fresh = Boolean(this._pullLoading);
    this._fnRead(fresh);
    this._faRead(fresh);
  }

  // Pull to refresh and the refresh button. The spinning icon (and the pull's mascot) is the
  // feedback; only a failure toasts.
  async _refreshNow() {
    await this._load();
    if (this._error) this._showToast(`Can't reach Sol: ${this._error}`);
  }

  _errorMessage(error) {
    const message = error?.message || error?.body?.message || String(error || "Unknown error");
    if (/unauthori[sz]ed|admin/i.test(message))
      return "Sol data needs a Home Assistant administrator account.";
    if (/unknown command/i.test(message))
      return "The Sol Habits integration is not loaded in Home Assistant.";
    return message.replace(/^Error:\s*/, "");
  }

  _key(prefix, id) {
    const random = globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2);
    return `app-${prefix}-${id}-${random}`.slice(0, 150);
  }

  // Data held in memory overnight (app in the background) is as stale as saved data: before a
  // change, wait for today's. Stale means saved data, or a 4 AM rollover on the phone's clock since
  // the last load; comparing the phone's day with the server's would misfire across timezones.
  _isStale() {
    return Boolean(
      this._fromCache || (this._loadedPhoneDay && this._loadedPhoneDay !== solAppLogic.habitDay()),
    );
  }

  async _ensureFresh(busyKey = "fresh") {
    if (!this._isStale()) return true;
    this._busy.add(busyKey);
    try {
      await this._load();
    } finally {
      this._busy.delete(busyKey);
    }
    if (this._isStale()) {
      this._showToast(
        this._error ? `Can't reach Sol: ${this._error}` : "Still loading today. Try again in a moment.",
      );
      return false;
    }
    return true;
  }

  // Known to be offline: Home Assistant's socket says so, or (when it doesn't say) the last load
  // failed with a lost connection. A write is refused at once then instead of hanging for 20 s.
  _offline() {
    const connected = this._hass?.connection?.connected;
    if (connected === false) return true;
    return connected !== true && /connection lost|not connected|disconnected/i.test(this._error || "");
  }

  // Runs one write and returns true when Sol accepted it. Returns as soon as the command is
  // accepted: the success toast, haptic and `onResult` happen then, and the refresh (dashboard and
  // month grades, side by side) runs in the background.
  //
  // `patch(source)` applies the change to the data on screen at once (logic.js patchHabitStatus,
  // patchTaskDone, patchRoutineStep; `source` is _habitSource(), so a past day being fixed is
  // patched in place). With a patch that applied, the busy key is released straight away (the row
  // already shows the new state); without one it stays set until the refresh is in, so a row
  // can't be tapped twice while it still shows the old state. `wait: true` (editors that read the
  // fresh data next) and `after` (the Sol chat, which reads its day again) keep the old order:
  // refresh, then `after`, then release, then return.
  //
  // Failure (offline, timeout, an error from Sol): `onFail(message)` runs, a row's drawn tick is
  // undrawn in the same frame as the toast, and the toast says `failText` ("Couldn't check off
  // Drink water.") plus the reason, with Retry when `retry` is given. `haptic` is the type played
  // on success (default "success"; null for none); a failure always plays "failure".
  // `sameDay`: the write belongs to the day on screen (a habit's occurrence). If waiting for
  // fresh data brought a new Sol day (the list was drawn before 4 AM), nothing is sent: the list
  // is today's now and a toast says so. Routine steps send their drawn day instead (actions.js).
  async _run(
    busyKey,
    message,
    successText,
    {
      grades = true,
      needsFresh = true,
      onResult = null,
      after = null,
      haptic = "success",
      patch = null,
      wait = false,
      early = false,
      failText = null,
      retry = null,
      onFail = null,
      okError = null,
      sameDay = false,
      pastDay = false,
    } = {},
  ) {
    this._lastRunError = null;
    this._runNewer = false;
    if (this._busy.has(busyKey)) return false;
    const drawnDay = sameDay ? this._data?.habit_day?.day || null : null;
    // Saved data is for looking at: a change waits for today's data to load first, so it can
    // never act on yesterday's list. If loading fails, say why instead of acting.
    // Data held in memory overnight (app in the background) is as stale as saved data: wait for
    // today's before acting, so a tap can't change yesterday's list.
    if (needsFresh && !this._offline() && !(await this._ensureFresh(busyKey))) {
      this._runFailed(busyKey, null, { onFail });
      return false;
    }
    if (drawnDay && this._data?.habit_day?.day && this._data.habit_day.day !== drawnDay) {
      this._lastRunError = "New day";
      this._runFailed(busyKey, null, { onFail });
      this._showToast("New day: list refreshed");
      return false;
    }
    if (this._offline()) {
      this._lastRunError = "You're offline.";
      this._runFailed(busyKey, `You're offline. ${failText || "Nothing was changed."}`, {
        retry,
        onFail,
        raw: true,
      });
      return false;
    }
    this._busy.add(busyKey);
    this._queueRender();
    let result;
    let seq = 0;
    try {
      const sent = this._send(message);
      seq = this._writeSeq || 0;
      result = await sent;
    } catch (error) {
      // `okError(error)` true: this error means the change is already made (a delete that Sol
      // applied after an earlier attempt timed out answers "not found"), so it counts as success.
      if (!okError?.(error)) {
        this._lastRunError = this._errorMessage(error);
        this._busy.delete(busyKey);
        this._runFailed(busyKey, this._lastRunError, { failText, retry, onFail });
        return false;
      }
      result = null;
    }
    try {
      onResult?.(result);
    } catch (error) {
      console.error("Sol app: onResult failed", error);
    }
    if (successText) this._showToast(successText);
    if (haptic) this._haptic(haptic);
    // Fixing a past day can join or break a streak, so streaks are read again with this load.
    // `pastDay` covers a past-day write (or its Undo) sent after the view went back to today.
    if (this._viewDay || pastDay) this._dropStreaks();
    const patched = patch ? this._applyPatch(patch) : false;
    const refresh = (async () => {
      await this._load({ grades });
      if (this._viewDay) await this._loadPast();
    })();
    const settle = async () => {
      try {
        await refresh;
        if (after) await after();
      } catch (error) {
        this._lastRunError = this._errorMessage(error);
      } finally {
        this._busy.delete(busyKey);
        this._queueRender();
      }
    };
    if (early) {
      // The answer itself shows the new state (onResult wrote it in): the key is free as soon as
      // Sol accepts, and the refresh and `after` run behind it.
      this._busy.delete(busyKey);
      this._queueRender();
      refresh
        .then(() => after?.())
        .catch((error) => console.error("Sol app: refresh after a change failed", error));
    } else if (after || wait) await settle();
    else if (patched) {
      this._busy.delete(busyKey);
      this._queueRender();
    } else settle();
    // Read by _undoAction in the caller's next line.
    this._runNewer = (this._writeSeq || 0) !== seq;
    return true;
  }

  // Applies an optimistic patch to the data on screen (see _run). Marks the data as local, so it
  // is never saved as Sol's copy, and stamps the time, so an older dashboard can't undo it.
  _applyPatch(patch) {
    const source = this._habitSource();
    if (!source) return false;
    let changed;
    try {
      changed = patch(source) !== false;
    } catch (error) {
      console.error("Sol app: patch failed", error);
      return false;
    }
    if (!changed) return false;
    // Set even when a past day was patched: a patch may touch today's data too (tasks).
    this._markPatched();
    this._queueRender();
    return true;
  }

  // The data on screen now carries a local change: it is never saved as Sol's copy, and any
  // dashboard (today's or a past day's) whose request left before this moment is dropped when it
  // lands. A sequence number, not the clock: two things in the same millisecond still order.
  _markPatched() {
    this._patchSeq = (this._patchSeq || 0) + 1;
    this._dataLocal = true;
  }

  // A write that didn't happen: the row's drawn tick goes (same frame as the toast), then the
  // toast and the failure haptic. `text` null means the caller already said why (_ensureFresh).
  _runFailed(busyKey, text, { failText = null, retry = null, onFail = null, raw = false } = {}) {
    this._completing?.delete(busyKey);
    try {
      onFail?.(text);
    } catch (error) {
      console.error("Sol app: onFail failed", error);
    }
    this._queueRender(true);
    if (text == null) return;
    this._haptic("failure");
    const words = raw || !failText ? text : `${failText} ${solAppLogic.sentence(text)}`;
    this._showToast(words, retry ? { label: "Retry", run: retry } : null);
  }

  // Tab change: the new tab's content slides in from the side it lies on in the tab bar (in from the
  // right, back out from the left); `dir` overrides that and `far` slides from further (a tab
  // swipe, panel/nav.js). Each page comes back where it was left (scroll memory, nav.js); a link
  // to a Plan page from another tab (`view`: a PLAN_PAGES id, "today", "wake", or an old name)
  // starts at its top. Plan and Progress open on their dashboards unless a link names a
  // page. On any of them, a tap on the tab returns to the dashboard; on the
  // dashboard it leaves a past day and scrolls up. `view` is a page name or { sub: "gym" }
  // (_setTab("progress", { sub: "gym" }) opens Progress on its Gym page; "insights" is Progress's
  // old name). "today" is Plan's Today page, and view "dw" lands on that
  // page at its deep work card.
  _setTab(tab, view = null, { dir = null, far = false } = {}) {
    view = solAppLogic.tabArgs(view).view;
    const alias = TAB_ALIASES[tab];
    if (alias) {
      tab = alias.tab;
      view = view || alias.view || null;
    }
    if (!TABS.some((t) => t.id === tab)) return;
    const scroller = this.shadowRoot.querySelector(".scroller");
    const changed = tab !== this._tab;
    const page = solAppLogic.subView(tab, view, this._tvOn());
    // The header's deep work chip (_headDate) and the reminder's link land on the Today
    // page's deep work card (Today is a page of Plan).
    const toDw = tab === "plan" && view === "dw";
    if (
      !changed &&
      this._subView(tab) != null &&
      (page ? page !== this._subView(tab) : this._subView(tab) !== "dash")
    ) {
      // Within Plan or Progress: a link moves to its page (from its top); the tab itself
      // goes to the dashboard.
      this._scrollToSec = toDw ? "dw" : null;
      // Both from the top: a link's page, and the dashboard reached by the tab's own button.
      return this._subGo(tab, page || "dash", { top: 0 });
    }
    if (!changed) {
      // A second tap also leaves past-day mode, so the tab always returns to today.
      if (this._viewDay) {
        this._viewDay = null;
        this._pastData = null;
        this._queueRender(true);
      }
      scroller?.scrollTo?.({
        top: 0,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
      return;
    }
    const fromTab = this._tab;
    this._resetTouchState();
    this._tab = tab;
    this._writePref("tab", tab);
    // A tab comes back on the page it was left on (Plan's Habits, Progress's Gym); only a link that names a page changes it. The tab's own
    // button, tapped while the tab is open, goes to the dashboard (above).
    if (tab === "plan" && page) {
      this._planView = page;
      if (page === "wake") this._wakeFrom = "dash";
    }
    if (tab === "progress" && page) this._progressView = page;
    if (tab !== "plan" && this._viewDay) {
      this._viewDay = null;
      this._pastData = null;
    }
    if (tab === "progress") this._loadWeek();
    // Leaving Progress returns grades to the current month, so Today's grade is never hidden.
    if (tab !== "progress" && this._gradesDay) {
      this._gradesDay = null;
      this._load({ grades: true });
    }
    this._tabEnter = true;
    this._enterDir =
      dir ??
      solTabDir(
        TABS.map((t) => t.id),
        fromTab,
        tab,
      );
    this._enterFar = far;
    this._restoreScroll = {
      key: solAppLogic.scrollKey(tab, this._subView(tab)),
      top: page && page !== "dash" ? 0 : null,
    };
    this._scrollToSec = toDw ? "dw" : null;
    // Up next's last list belongs to this visit; rows completed elsewhere never replay leaving.
    this._lastUpNext = null;
    // A new visit: the evening order (today.js _lateReset) and the critical
    // banner's place (_holdAttn) are worked out again, and the status dock's extra bottom padding
    // that waited for this goes if the dock has (_dockPad).
    this._lateReset?.();
    this._attnVisit = null;
    this._bellVisit = null;
    if (!this.shadowRoot.querySelector("#statusdock")?.dataset.html) this.style.removeProperty("--dock-pad");
    this._queueRender(true);
  }

  _moreInfo(entityId) {
    if (!entityId) return;
    this._writePref("home-hint-seen", "1");
    this._queueRender(); // Home's how-to line goes away now, not on the next device change
    this.dispatchEvent(
      new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }),
    );
  }

  _openSheet(sheet, { sync = false } = {}) {
    if (!this._sheet) this._sheetFocusReturn = this.shadowRoot.activeElement;
    // "Delete X?" opened from an editor: Cancel goes back to the editor, not out of everything.
    if (sheet.kind === "confirm" && !("prev" in sheet)) sheet.prev = this._sheet;
    // One sheet replaced by another (or brought back by a closing sheet's onClose) right
    // after a finger's tap: the rest of a double tap must not press what the new sheet has at that
    // spot. Same guard as a closed sheet (_ghostClick), new sheet included.
    // Also a sheet opened while a finger-closed one's guard still runs (a
    // confirm's Yes whose action opens the next question at once): without this the new sheet
    // was exempt, and its button at the same spot, the same control, took the second tap.
    const swap =
      (this._sheet && this._sheet !== sheet) ||
      this._sheetHook ||
      (!this._sheet && this._sheetShutAt && performance.now() - this._sheetShutAt < SHEET_GHOST_MS);
    if (swap && performance.now() - (this._tapAt || -1e9) < 1000) {
      this._sheetShutAt = performance.now();
      this._sheetSwap = true;
    }
    this._sheet = sheet;
    this._sheetOpens = (this._sheetOpens || 0) + 1;
    if (sync) this._render();
    else this._queueRender(true);
  }

  // True when a field in the open sheet differs from how it was drawn.
  _sheetDirty() {
    // Edit days keeps its own draft (panel/gym-days.js): changed is what it says.
    if (this._sheet?.kind === "gym-days") return Boolean(this._sheet.dirty);
    // Deep work's reflection: ratings picked but not saved.
    if (this._dwSheetDirty()) return true;
    const body = this.shadowRoot?.querySelector("#sheet .sheet-body");
    if (!body) return false;
    // The task composer and the Sol chat keep their drafts in memory, so closing loses nothing.
    const own = new Set(["task-title", "task-date", "task-project", "task-move-date", "chat-text"]);
    return [...body.querySelectorAll("input, textarea, select")].some((f) => {
      if (own.has(f.name)) return false;
      if (f.type === "checkbox" || f.type === "radio") return f.checked !== f.defaultChecked;
      // A select with no `selected` attribute starts on its first option.
      if (f.tagName === "SELECT")
        return (
          f.value !== ([...f.options].find((o) => o.defaultSelected)?.value ?? f.options[0]?.value ?? "")
        );
      return f.value !== f.defaultValue;
    });
  }

  // "Leaving would lose typing": what every way out of a sheet asks first (the X, a tap beside
  // it, a drag down, Escape; events.js "close"). A page says it with its own `dirty` when it has
  // one (on desktop a page is a dialog with an X).
  _leaveDirty() {
    const p = this._sheet?.page;
    return typeof p?.dirty === "function" ? Boolean(p.dirty()) : this._sheetDirty();
  }

  // A field just focused in a sheet stays in sight once the keyboard is up. This was
  // scrollIntoView({ block: "center" }) 250 ms after focus: on the iPhone that also scrolled the
  // page around the sheet and centred fields already in sight, so tapping the Name box in Gym →
  // Add your own threw the page to its bottom and the box out of view. Now: wait for the keyboard
  // (the visual viewport's resize, or 400 ms), then move only the sheet's own scroll, only when
  // the field is under the header or the keyboard, and only by as much as that takes.
  _fieldIntoView(t) {
    const vv = globalThis.visualViewport;
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      vv?.removeEventListener("resize", soon);
      clearTimeout(timer);
      const sc = t.isConnected ? t.closest(".sheet") : null;
      if (!sc || this.shadowRoot.activeElement !== t) return;
      const box = sc.getBoundingClientRect();
      // The page's header, or the Gym workout's own (gy-pghead), stays over the top of the scroll.
      let top = box.top;
      for (const h of sc.querySelectorAll(":scope > .pg-head, .gy-pghead"))
        if (getComputedStyle(h).position === "sticky" || getComputedStyle(h).position === "fixed")
          top = Math.max(top, h.getBoundingClientRect().bottom);
      top += 8;
      const bottom = Math.min(box.bottom, vv ? vv.offsetTop + vv.height : globalThis.innerHeight) - 12;
      const r = t.getBoundingClientRect();
      // A tall field (a notes box) only needs its first lines in sight.
      const rb = Math.min(r.bottom, r.top + 64);
      let dy = 0;
      if (r.top < top) dy = r.top - top;
      else if (rb > bottom) dy = Math.min(rb - bottom, r.top - top);
      if (Math.abs(dy) > 1) sc.scrollTop += dy;
    };
    // Measured a frame after the keyboard's resize, when the sheet has its new size.
    const soon = () => requestAnimationFrame(run);
    const timer = setTimeout(run, 400);
    vv?.addEventListener("resize", soon, { once: true });
  }

  // A number field (weight, reps, grams, money, minutes: type="number" or inputmode numeric
  // or decimal) has its content selected when focus arrives, so typing replaces the number
  // instead of adding digits to it (28 and "30" made 2830 g). Once more after the tap that gave
  // it focus has placed its caret (the browser does that after the focus event). Only on focus:
  // a second tap into a field that already has it places the caret as usual. The fields are
  // 16 px or larger already, so iOS does not zoom.
  _selectNumber(t) {
    if (t?.tagName !== "INPUT" || t.readOnly || t.disabled) return;
    if (t.type !== "number" && !/^(numeric|decimal)$/.test(t.getAttribute("inputmode") || "")) return;
    if (!["number", "text", "tel"].includes(t.type) || t.value === "") return;
    const value = t.value;
    const all = () => {
      if (this.shadowRoot.activeElement !== t || t.value !== value) return;
      try {
        t.select();
        if (t.type !== "number") t.setSelectionRange(0, t.value.length);
      } catch (_) {
        /* a field type without a selection */
      }
    };
    all();
    setTimeout(all, 0);
  }

  // ---- Pages. A sheet object may carry `page`: on the phone the shell then draws it as a
  // full screen with a header instead of a bottom sheet, like the Gym workout:
  //   page: { back, title, sub?, action?, onBack?, dirty?, view?, head? }
  //   back    where Back goes, as a word ("Gym"): the Back control reads "‹ Gym"
  //   title   the header's title (#sheet-title); sub: one muted line under it
  //   action  the header's one button: { label, act, data?, submit?, primary?, danger?, disabled?,
  //           icon?, aria? }; `act` and `data` become data-act and data-*, `submit` (a form's id)
  //           makes it that form's submit button instead. With none, its 44 px slot stays empty.
  //   onBack  Back inside the page (a view stack): called instead of closing. Without it Back
  //           closes the page as dismissed, so the sheet's onClose runs.
  //   dirty   () => boolean, replaces _sheetDirty() as "Back must ask first".
  //   view    any string naming the view on screen; the shell keeps each view's scroll position,
  //           moves focus to the title and arms the ghost-tap guard when it changes.
  //   head    false: the feature draws its own header (with #sheet-title) and only wants the
  //           page behaviour (the Gym workout).
  // `page` is there from _openSheet on and `head` never changes; the renderer may set the other
  // fields while it draws (the shell reads them after _renderSheet). A page has no handle, no X,
  // no scrim tap and no drag down (_watchSheetDrag); Back, a right swipe (nav.js _watchPageSwipe)
  // and Escape all go through _pageBack. On desktop a page is the centred dialog with its X; the
  // header is its title row, and Back shows only inside a view stack.
  _pageMode(sheet = this._sheet) {
    const p = sheet?.page;
    return !p ? "" : p.head === false ? "bare" : "head";
  }

  // True when the open sheet is drawn as a full-screen page (a page, on the phone layout).
  _isPage(sheet = this._sheet) {
    return Boolean(sheet?.page) && !this._isDesktop();
  }

  // True when the shell draws this sheet's title: its body must not carry #sheet-title as well.
  _pageHasHead(sheet = this._sheet) {
    return this._pageMode(sheet) === "head";
  }

  // The page a sheet was opened over, on the phone: the first sheet with `page` up its `prev`
  // chain (a confirm gets `prev` by itself in _openSheet; any other sheet opened from a page sets
  // `prev: this._sheet`). That page stays drawn under the sheet (_patchSheet), and dismissing the
  // sheet goes back to it (_closeSheet).
  _pageUnder(sheet = this._sheet) {
    if (!sheet || sheet.page || this._isDesktop()) return null;
    for (let p = sheet.prev, n = 0; p && n < 8; p = p.prev, n++) if (p.page) return p;
    return null;
  }

  // Back on a page, one level: the header's Back (data-act="page-back"), a right swipe and
  // Escape. Typing not saved is asked about first (Discard then goes back); then the page's own
  // onBack (a view inside it) or the page closes as dismissed. Returns "asked", "back" (the page
  // stays, on another view), "closed", or false when the open sheet is not a page.
  _pageBack({ ask = true } = {}) {
    const s = this._sheet;
    const p = s?.page;
    if (!p) return false;
    if (ask) {
      // What a tap outside a field does: a field that saves itself on change (a note) saves now.
      const a = this.shadowRoot.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.closest("#sheet")) a.blur();
      if (typeof p.dirty === "function" ? p.dirty() : this._sheetDirty()) {
        this._askDiscard(() => {
          if (this._sheet === s) this._pageBack({ ask: false });
        });
        return "asked";
      }
    }
    if (typeof p.onBack === "function") {
      p.onBack();
      if (this._sheet === s) {
        this._queueRender(true);
        return "back";
      }
      return "closed";
    }
    this._closeSheet({ dismissed: true });
    return "closed";
  }

  // The page header, built once with the shell and then patched in place (text, and the action's
  // state), so the same elements stay under a finger and the title never shifts. The
  // action button is rebuilt only when what it does changes.
  _patchPageHead(head, p) {
    if (!head || !p) return;
    const set = (el, text) => {
      if (el && el.textContent !== text) el.textContent = text;
    };
    const attr = (el, name, value) => {
      if (value == null || value === "") {
        if (el.hasAttribute(name)) el.removeAttribute(name);
      } else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
    };
    const to = String(p.back || "Back");
    const back = head.querySelector(".pg-back");
    set(back.querySelector("span"), to);
    attr(back, "aria-label", p.back ? `Back to ${to}` : "Back");
    // Inside a view stack (desktop shows Back only then; the X closes the dialog).
    attr(head, "data-stack", typeof p.onBack === "function" ? "1" : null);
    set(head.querySelector("#sheet-title"), String(p.title || ""));
    set(head.querySelector(".pg-sub"), String(p.sub || ""));
    const slot = head.querySelector(".pg-slot");
    const a = p.action || null;
    const key = a ? JSON.stringify([a.act || "", a.data || null, a.submit || "", a.icon || ""]) : "";
    if ((slot._key || "") !== key) {
      slot._key = key;
      const hook = a?.submit
        ? `type="submit" form="${esc(a.submit)}"`
        : `type="button" data-act="${esc(a?.act || "")}"`;
      const data = Object.entries(a?.data || {})
        .map(([k, v]) => ` data-${esc(k)}="${esc(String(v))}"`)
        .join("");
      slot.innerHTML = a
        ? `<button class="btn small pg-act" ${hook}${data}>${a.icon ? `<ha-icon icon="${esc(a.icon)}"></ha-icon>` : ""}<span></span></button>`
        : "";
    }
    const btn = slot.firstElementChild;
    if (!btn || !a) return;
    set(btn.querySelector("span"), String(a.label || ""));
    attr(btn, "aria-label", a.aria || null);
    if (btn.classList.contains("primary") !== (a.primary !== false && !a.danger))
      btn.classList.toggle("primary", a.primary !== false && !a.danger);
    if (btn.classList.contains("danger") !== Boolean(a.danger))
      btn.classList.toggle("danger", Boolean(a.danger));
    if (btn.disabled !== Boolean(a.disabled)) btn.disabled = Boolean(a.disabled);
  }

  // A page kept under the sheet opened over it (_pageUnder): its shell moves, as it is, from
  // #sheet to #pageunder (inert, its title's id put aside so the sheet's own is the only one), and
  // back when the sheet goes, with its scroll position and whatever was typed in it.
  _pageUnderTake(under, shell, sheet) {
    const sc = shell.querySelector(":scope > .sheet");
    const top = sc?.scrollTop || 0;
    this._pageUnderDrop(under);
    shell.classList.add("pg-still");
    shell.inert = true;
    for (const t of shell.querySelectorAll("#sheet-title")) {
      t.removeAttribute("id");
      t.dataset.pgTitle = "1";
    }
    under.append(shell);
    if (sc) sc.scrollTop = top;
    under._page = { sheet, shell, top, body: this._lastSheetBody };
  }

  _pageUnderGive(under, host) {
    const p = under._page;
    under._page = null;
    host.innerHTML = "";
    host.append(p.shell);
    p.shell.inert = false;
    for (const t of p.shell.querySelectorAll("[data-pg-title]")) {
      t.id = "sheet-title";
      delete t.dataset.pgTitle;
    }
    const sc = p.shell.querySelector(":scope > .sheet");
    if (sc) sc.scrollTop = p.top;
    this._lastSheetBody = p.body;
    this._lastSheetRef = p.sheet;
  }

  _pageUnderDrop(under) {
    if (!under) return;
    under._page = null;
    if (under.firstChild) under.innerHTML = "";
  }

  // Sheets follow the finger down. Three ways in: the grab handle (pointer events, so a mouse
  // works too), the chat's header (pointer, after 8 px, so its buttons still take taps), and on a
  // touch screen the content itself while it is scrolled to the top: a touch on #sheet that moves
  // down first takes the sheet over (its touchmoves are cancelled, which iOS allows only before
  // native scrolling has begun, hence the decision on the first moves). Content that scrolls, or a
  // drag that starts upward or sideways (the player's step card), is left alone, and so are fields,
  // sliders, the chat thread and day list, and anything with data-nodrag (the routine editor's
  // grips). Down follows the finger; up stretches a little (motion.js solSheetOffset); the dim
  // layer lightens with the drag (--drag on .scrim). Letting go closes the sheet past min(140 px,
  // 30%) or on a downward flick (solSheetDismiss), carried off at the finger's speed
  // (this._sheetFling, read by _patchSheet); otherwise it springs back (380 ms). A sheet with
  // unsaved changes springs back and asks first. Holds the render lock (kind "sheet") while live.
  // Reduced motion: the drag still tracks; release snaps (no spring, no fling).
  // A page (a sheet with `page`, on the phone) never drags down, from anywhere on it: `never`
  // below is the one place that decides it, for both ways in (no per-view data-nodrag needed).
  _watchSheetDrag() {
    const root = this.shadowRoot;
    const host = root.querySelector("#sheet");
    let drag = null; // { sheet, scrim, y0, dy, vel, h, live, pid?, touch?, tid?, grab? }
    let touch = null; // a touch on the content, not decided yet
    const NO_DRAG = "input, textarea, select, .chat-thread, .chat-daylist, [data-nodrag], .grab, .chat-head";
    // A row that scrolls sideways (the new task sheet's due chips, any chip row) is its own: a
    // touch that starts in one is never taken over.
    const scrollsX = (el, stop) => {
      for (let n = el; n && n !== stop; n = n.parentElement) {
        if (n.scrollWidth > n.clientWidth + 1 && /^(auto|scroll)$/.test(getComputedStyle(n).overflowX))
          return true;
      }
      return false;
    };
    // Throws for a pointer that is no longer down (and for synthetic test events); the drag works
    // without capture, it only follows the finger less well outside the sheet.
    const capture = (el, id) => {
      try {
        el.setPointerCapture?.(id);
      } catch (_) {
        /* pointer already gone */
      }
    };
    const fresh = () => performance.now() - (this._sheetShownAt || 0) < 360;
    const never = () => !this._sheet || this._isDesktop() || this._isPage();
    const begin = (sheet, y0, extra = {}) => {
      const scrim = sheet.parentElement;
      const d = (drag = {
        sheet,
        scrim,
        y0,
        dy: 0,
        vel: new SolVelocity().add(0),
        h: sheet.offsetHeight || 1,
        live: true,
        past: false,
        ...extra,
      });
      // Ended from outside (cancel, hidden page, watchdog): the sheet goes back up, nothing closes.
      this._gestureStart("sheet", {
        el: sheet,
        pid: extra.pid ?? null,
        reset: () => {
          if (drag === d) drag = null;
          d.sheet.classList.remove("dragging");
          d.scrim?.classList.remove("dragging");
          d.sheet.style.transform = "";
          d.scrim?.style.removeProperty("--drag");
        },
      });
      sheet.classList.add("dragging");
      scrim?.classList.add("dragging");
    };
    const follow = (y) => {
      const d = drag;
      d.dy = y - d.y0;
      d.vel.add(d.dy);
      d.sheet.style.transform = `translateY(${solSheetOffset(d.dy).toFixed(1)}px)`;
      d.scrim?.style.setProperty("--drag", solClamp(d.dy / d.h, 0, 1).toFixed(3));
      const past = d.dy > Math.min(140, d.h * 0.3);
      if (past !== d.past) {
        d.past = past;
        this._haptic("light");
      }
      this._gestureAlive();
    };
    const end = (cancel) => {
      const d = drag;
      drag = null;
      if (!d?.live) return;
      this._gestureEnd("sheet");
      const v = d.vel.value();
      d.sheet.classList.remove("dragging");
      d.scrim?.classList.remove("dragging");
      const dismiss = !cancel && solSheetDismiss(d.dy, v, d.h);
      if (dismiss && !this._leaveDirty()) {
        // Carried off from where it is, as fast as the finger was going (_patchSheet).
        this._sheetFling = {
          from: Math.max(0, d.dy),
          h: d.h,
          ms: Math.round(solSettleMs(d.h + 24 - d.dy, v, 160, 320)),
        };
        return this._closeSheet({ dismissed: true });
      }
      d.sheet.style.transform = "";
      d.scrim?.style.removeProperty("--drag");
      if (dismiss) this._askDiscard();
    };
    root.addEventListener("pointerdown", (event) => {
      // A chat-header press that never moved and never lifted is forgotten (it never went live).
      if (drag && !drag.live && !drag.touch) drag = null;
      const grab = event.target.closest?.(".grab, .chat-head");
      const sheet = grab?.closest(".sheet");
      if (!sheet || never() || event.button > 0 || drag || fresh()) return;
      if (grab.classList.contains("grab")) {
        begin(sheet, event.clientY, { pid: event.pointerId });
        capture(grab, event.pointerId);
      } else drag = { sheet, grab, pid: event.pointerId, y0: event.clientY, live: false };
    });
    root.addEventListener("pointermove", (event) => {
      if (
        !drag ||
        drag.touch ||
        (drag.pid != null && event.pointerId != null && event.pointerId !== drag.pid)
      )
        return;
      if (!drag.live) {
        if (event.clientY - drag.y0 < 8) return;
        const { sheet, grab, pid, y0 } = drag;
        begin(sheet, y0 + 8, { pid });
        capture(grab, pid);
        // The click that ends this drag must not press a header button.
        this._swallowClick = true;
        setTimeout(() => (this._swallowClick = false), 400);
      }
      follow(event.clientY);
    });
    // Only the pointer that drags ends the drag: a second finger lifting does nothing (V-5).
    const other = (event) => drag?.pid != null && event.pointerId != null && event.pointerId !== drag.pid;
    root.addEventListener("pointerup", (event) => {
      if (drag && !drag.touch && !other(event)) end(false);
    });
    root.addEventListener("pointercancel", (event) => {
      if (drag && !drag.touch && !other(event)) end(true);
    });
    // The content path (touch only).
    const own = (list, id) => [...list].find((t) => t.identifier === id) || null;
    host.addEventListener(
      "touchstart",
      (event) => {
        touch = null;
        if (drag || never() || event.touches.length !== 1 || fresh() || this._isChatSheet()) return;
        const sheet = host.querySelector(".scrim:not(.closing):not(.flinging) > .sheet");
        const t = event.touches[0];
        if (
          !sheet ||
          !sheet.contains(event.target) ||
          event.target.closest?.(NO_DRAG) ||
          scrollsX(event.target, sheet)
        )
          return;
        touch = { sheet, id: t.identifier, x0: t.clientX, y0: t.clientY };
      },
      { passive: true },
    );
    host.addEventListener(
      "touchmove",
      (event) => {
        if (drag?.touch) {
          const t = own(event.changedTouches, drag.tid);
          if (!t) return;
          if (event.cancelable) event.preventDefault();
          return follow(t.clientY);
        }
        if (!touch) return;
        const t = own(event.changedTouches, touch.id);
        if (!t) return;
        const dx = t.clientX - touch.x0;
        const dy = t.clientY - touch.y0;
        // Content that can scroll up, an upward start, another live gesture (the step card),
        // a second finger: native behaviour, for the rest of this touch.
        // (A lock only held at pointerdown, not yet a drag, doesn't count: the step card holds
        // one from the moment it is touched, and a downward drag on it still pulls the sheet.)
        if (
          touch.sheet.scrollTop > 0 ||
          dy < -2 ||
          (this._gesture && !this._gesture.held) ||
          event.touches.length > 1
        )
          return void (touch = null);
        const axis = solAxisLock(dx, dy, 6, 1, "y");
        if (axis === "x") return void (touch = null);
        // Undecided: leave the touchmove to the browser. Cancelling a touch's first moves stops
        // WebKit from scrolling for the rest of it, so nothing is cancelled until the drag is
        // decided as downward.
        if (axis !== "y" || dy <= 0) return;
        if (event.cancelable) event.preventDefault();
        const { sheet, id, y0 } = touch;
        touch = null;
        begin(sheet, y0 + 6, { touch: true, tid: id });
        follow(t.clientY);
      },
      { passive: false },
    );
    const lift = (cancel) => (event) => {
      touch = null;
      if (drag?.touch && (!event.changedTouches || own(event.changedTouches, drag.tid))) end(cancel);
    };
    host.addEventListener("touchend", lift(false), { passive: true });
    host.addEventListener("touchcancel", lift(true), { passive: true });
  }

  // Nothing behind a sheet moves under a finger on it (in the chat popup with a short
  // thread, a drag from the middle would pull Home Assistant's page down). iOS Safari hands a drag on a box that cannot scroll to the next one out, ending at
  // the document, and overscroll-behavior: contain only holds on a box that actually overflows. So
  // a touch that starts where nothing between it and #sheet can scroll (the short thread, the
  // composer, the dim layer, a sheet that fits) has its moves cancelled: there is nothing for them
  // to scroll. Decided when the touch starts, because WebKit makes moves uncancellable once
  // anything has begun to scroll. Left alone: a touch where something can scroll (either way, so
  // chip rows keep their sideways scroll), the field being typed in, sliders and pickers, a second
  // finger, desktop.
  // The app's own gestures read the same moves and still run (the day swipe, drag down to close).
  _watchSheetScrollLeak() {
    const host = this.shadowRoot.querySelector("#sheet");
    let hold = null; // the touch whose moves are cancelled
    const scrolls = (el) => {
      for (let n = el; n && n !== host; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (/^(auto|scroll)$/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) return true;
        if (/^(auto|scroll)$/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 1) return true;
      }
      return false;
    };
    host.addEventListener(
      "touchstart",
      (event) => {
        hold = null;
        if (event.touches.length !== 1 || !this._sheet || this._isDesktop()) return;
        const el = event.target;
        const field = el?.closest?.("input, textarea, select, [contenteditable]");
        // A field being typed in keeps its touches (caret, selection); one that is not is just
        // somewhere a drag starts (the chat's message field before it is tapped). Sliders, pickers
        // and switches always keep theirs.
        if (
          field &&
          (field === this.shadowRoot.activeElement ||
            !/^(TEXTAREA|INPUT)$/.test(field.tagName) ||
            /^(range|checkbox|radio|color|file)$/.test(field.type))
        )
          return;
        if (scrolls(el)) return;
        hold = event.touches[0].identifier;
      },
      { passive: true },
    );
    host.addEventListener(
      "touchmove",
      (event) => {
        if (hold == null) return;
        if (event.touches.length > 1) return void (hold = null);
        if (event.cancelable && [...event.changedTouches].some((t) => t.identifier === hold))
          event.preventDefault();
      },
      { passive: false },
    );
    const lift = () => (hold = null);
    host.addEventListener("touchend", lift, { passive: true });
    host.addEventListener("touchcancel", lift, { passive: true });
  }

  // `run`: what Discard does when it is not "close the sheet" (a page's Back, _pageBack).
  _askDiscard(run = null) {
    if (this._gymDaysAskDiscard?.()) return;
    this._haptic("warning");
    this._showToast("You have unsaved changes", {
      label: "Discard",
      run: run || (() => this._closeSheet({ dismissed: true })),
    });
  }

  // `dismissed`: the person left the sheet without finishing it (the X, a tap on the scrim, a
  // close or Cancel button with data-act="close", a drag down, Escape, Discard). Only then does
  // the sheet's own `onClose` run.
  // A sheet opened over a page (_pageUnder) and dismissed goes back to that page, which is still
  // drawn under it; only code closing it (a confirm's Yes) closes the page as well.
  _closeSheet({ dismissed = false } = {}) {
    if (!this._sheet) return;
    const onClose = dismissed && typeof this._sheet.onClose === "function" ? this._sheet.onClose : null;
    const under = dismissed ? this._pageUnder() : null;
    if (under) {
      this._sheetFling = null;
      // Counts as a sheet replaced by a finger: the rest of a double tap presses nothing on the page.
      this._openSheet(under);
      if (onClose) this._sheetAfterClose(onClose);
      return;
    }
    // A recording started here would otherwise run on unseen; stopping it saves the note.
    if (this._rec && ["capture", "inbox"].includes(this._sheet.kind)) {
      this._stopRecording();
      this._showToast("Recording stopped. Saving your voice note…");
    }
    this._sheet = null;
    // Closed by a finger (a tap or a drag just now, not Escape or a late answer): the rest of a
    // double tap must not land on what the sheet covered (_ghostClick).
    if (performance.now() - (this._tapAt || -1e9) < 1000) {
      this._sheetShutAt = performance.now();
      this._sheetSwap = false;
    }
    clearTimeout(this._playerUndoTimer);
    this._queueRender(true);
    const back = this._sheetFocusReturn;
    this._sheetFocusReturn = null;
    if (back && back.isConnected) requestAnimationFrame(() => back.focus?.({ preventScroll: true }));
    if (onClose) this._sheetAfterClose(onClose);
  }

  // A sheet finished by its own button (the wake sheet's Set, No alarm, Use usual time): back to
  // the page it was opened over (_pageUnder), which is still drawn under it, else closed. Not a
  // dismissal: its onClose does not run.
  _finishSheet() {
    const under = this._pageUnder();
    if (!under) return this._closeSheet();
    this._sheetFling = null;
    this._openSheet(under);
  }

  // A sheet's `onClose` (a function on the sheet object, set by the feature that
  // opens it; deep work's end-time sheet goes back to the reflection) runs once, after the sheet
  // has started to slide away, so a sheet it opens slides in fresh instead of taking over the
  // closing one mid-drag. Never for a sheet replaced by _openSheet or closed by code. A sheet it
  // opens counts as replacing this one for the ghost-tap guard: a double tap on the X must not
  // close the sheet that comes back.
  // Not while the app is in the background (the 150 ms fallback runs in a hidden
  // page): then it waits, and runs when the app is back only if no sheet was opened meanwhile
  // (_onVisible, _openSheet counts openings in _sheetOpens).
  _sheetAfterClose(fn) {
    let done = false;
    const opens = this._sheetOpens || 0;
    const run = () => {
      if (done || !this.shadowRoot) return;
      if (document.hidden) {
        this._afterCloseWait = () => {
          this._afterCloseWait = null;
          if (!this._sheet && (this._sheetOpens || 0) === opens) run();
          else done = true;
        };
        return;
      }
      done = true;
      // The close drawn first when no frame has run yet (a hidden page): no new sheet takes over
      // the old one in place.
      const host = this.shadowRoot.querySelector("#sheet");
      if (!this._sheet && host?.firstElementChild && !host.firstElementChild.matches(".closing, .flinging"))
        this._patchSheet(host);
      this._sheetHook = true;
      try {
        fn();
      } catch (err) {
        console.error("Sol app: a sheet's onClose failed", err);
      } finally {
        this._sheetHook = false;
      }
    };
    requestAnimationFrame(() => setTimeout(run, 0));
    setTimeout(run, 150);
  }

  // A quick double tap on a sheet button that closes the sheet (deep work's Start, a
  // habit's Done, the remote's Done) sent its second click to whatever the sheet had covered: the
  // tab bar, a row's menu, the chat button. For SHEET_GHOST_MS after a finger closed a sheet,
  // finger clicks are dropped before any handler or default action (a form's submit, a
  // checkbox) runs, anywhere in the panel, the tab bars included. Not a click with detail 0
  // (keyboard, VoiceOver, code), and not one inside a sheet that has opened since (an editor
  // coming back from its "Delete?" question). The pointerdown/_swallowClick path is separate:
  // the next pointerdown clears that flag, which is why it couldn't catch this.
  // A sheet replaced by another right after a tap arms it too, and then the new sheet is
  // not exempt (_openSheet). Then the general guard below.
  _ghostClick(event) {
    if (event.detail === 0) return;
    let drop = false;
    // Fix 5: a finger tap inside the box the status dock just left (_dockPad).
    const left = this._dockLeft;
    if (left) {
      if (performance.now() - left.at > DOCK_GHOST_MS) this._dockLeft = null;
      // Not a tap on the toast that is up now (a solid toast replaced by another, _toastLeft).
      else
        drop =
          event.clientX >= left.left &&
          event.clientX <= left.right &&
          event.clientY >= left.top &&
          event.clientY <= left.bottom &&
          !event.target?.closest?.("#toast");
    }
    if (this._sheetShutAt) {
      if (performance.now() - this._sheetShutAt > SHEET_GHOST_MS) this._sheetShutAt = 0;
      else
        drop = !(this._sheet && !this._sheetSwap && event.target?.closest?.("#sheet .scrim:not(.closing)"));
    }
    if (!drop) drop = this._swapClick(event);
    if (!drop) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  // SAFETY: the status dock is opaque and drawn over the page, so what it covers
  // can't be seen (at 375 pt the "Can't reach Sol" line can cover a device's switch, and a tap on the
  // line must never reach it). The dock takes every tap that lands on it and does nothing with
  // it: its click and the pointer, touch and mouse events of a press that starts on it stop here,
  // before any handler, so no action, row swipe, long press, tile press or pull starts under it.
  // A press that started on it is followed to its end (a mouse is not captured to it). Cancels
  // pass: they only end gestures. Registered first on the shadow root (capture).
  _dockSwallow(event) {
    // And a solid toast (Home, _toastSolid), all of it but its button.
    const tg = event.target;
    const type = event.type;
    const fam = type.startsWith("pointer")
      ? "p"
      : type.startsWith("touch")
        ? "t"
        : type.startsWith("mouse")
          ? "m"
          : "";
    const down = /down$|start$/.test(type);
    // A finger's press is the dock's when it starts inside the dock's box, whatever the browser's
    // touch adjustment made its target (a tile just above the dock's edge took taps at its top
    // line); its click then stops too, wherever it was moved.
    const own = this._dockOwn || (this._dockOwn = {});
    let on = Boolean(
      tg?.closest?.("#statusdock") || (tg?.closest?.("#toast.solid") && !tg.closest(".toast-act")),
    );
    if (!on && down && fam !== "m") on = this._inDock(event);
    // The click, and the mouse events a touch is followed by, of a press the dock took.
    if (!on && (!fam || fam === "m") && own.click && performance.now() - own.click < 1000) on = true;
    if (!fam && type === "click") own.click = 0;
    let stop = on;
    if (down) {
      own[fam] = on;
      if (fam !== "m") own.click = on ? performance.now() : 0;
    } else if (fam) {
      stop = on || Boolean(own[fam]);
      if (/up$|end$/.test(type)) own[fam] = false;
    }
    if (!stop) return;
    if (!fam) event.preventDefault();
    event.stopImmediatePropagation();
  }

  // True when a press starts inside the shown dock's box (the solid toast is matched by target).
  _inDock(event) {
    const dock = this.shadowRoot?.querySelector("#statusdock");
    if (!dock?.dataset.html) return false;
    const pt = event.changedTouches?.[0] || event;
    const x = pt.clientX;
    const y = pt.clientY;
    if (typeof x !== "number" || typeof y !== "number") return false;
    const r = dock.getBoundingClientRect();
    return r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  // "The control under the finger changed". A double tap on a habit's Min sent the
  // minimum and then opened the habit's options (Min goes, the row's main button is under the
  // finger); a double tap on a routine player's "Then:" chip marked two steps (the next chip
  // slides under). Each finger click is remembered by its spot, time and control identity
  // (_tapIdentity); a finger click within TAP_SWAP_MS and TAP_SWAP_PX of the last one that lands
  // on a DIFFERENT control is dropped. The same control again always acts (gym steppers, Log set,
  // remote keys, month and day arrows, a row ticked and unticked), and so does a different control
  // farther away (ticking down a list row by row). Never a click with detail 0 (keyboard,
  // VoiceOver, code), never a field or label (a label forwards its click to its field), and not a
  // check on Today's Up next, whose rapid ticking at one spot has its own rule (today.js
  // _upNextRetarget; any other control there is guarded). A tap that missed every
  // control arms nothing, so a corrected miss acts.
  _swapClick(event) {
    const t = event.target;
    if (!t?.closest || t.closest("input, select, textarea, label, option")) return false;
    // Nor a list's check button. Ticking down a list (Plan → Habits, Tasks, a
    // routine's steps, the shutdown sheet's steps) taps a different check every 300 to 450 ms a
    // row lower; within a visit a ticked row stays where it is, so the check under the
    // finger is always the one aimed at. Not the player's "Then:" chips (they slide) and not Min
    // (its second tap lands on the row's options, which stays guarded).
    const now = performance.now();
    const x = event.clientX;
    const y = event.clientY;
    const el = t.closest(
      "[data-act], button, a[href], [role='button'], [role='tab'], [role='radio'], [data-entity]",
    );
    // Fix 5: inside Today's Up next only a CHECK skips the guard. A tap on a check is
    // remembered (so a row body, event row, "…" or link that slides under the next tap is
    // dropped like anywhere else); a tap on the card's blank space (a leaving row's ghost takes
    // no taps) is left to today.js _upNextRetarget, which remembers it as that check when it sends
    // it on. Unlike elsewhere, a blank tap here arms the guard too: it is the thumb ticking down
    // at one spot, and the row that glides into that spot next may be an event.
    const up = t.closest("#content .upnext");
    if (up) {
      const check = t.closest('.hit[data-act="habit-done"], .hit[data-act="task-done"]');
      if (check || !el || !up.contains(el)) {
        this._lastTap = this._swallowClick
          ? null
          : { t: now, x, y, id: check ? this._tapIdentity(check) : "upnext|blank" };
        return false;
      }
    } else if (t.closest(SOL_LIST_CHECKS)) {
      this._lastTap = null;
      return false;
    }
    const id = el ? this._tapIdentity(el) : null;
    const last = this._lastTap;
    if (
      last &&
      id !== last.id &&
      now - last.t < TAP_SWAP_MS &&
      Math.hypot(x - last.x, y - last.y) <= TAP_SWAP_PX
    ) {
      // On Up next a thumb still tapping at the spot keeps the guard up: the dropped tap
      // counts as the previous tap, so the event row that slid under it can't take the next one.
      if (up) last.t = now;
      return true;
    }
    // A drag's own click (swallowed by _onClick) is not a tap.
    this._lastTap = id && !this._swallowClick ? { t: now, x, y, id } : null;
    return false;
  }

  // What a control does, not how it looks right now: its tag, page or sheet, and its data-*
  // values except the ones that only say its state (a step's done, a task's focus, a row's
  // place in the FLIP); a control with no data uses its label or text.
  _tapIdentity(el) {
    const skip = new Set(["done", "focused", "state", "flip", "busy", "press", "later", "gySince"]);
    const data = Object.keys(el.dataset || {})
      .filter((k) => !skip.has(k))
      .sort()
      .map((k) => `${k}=${el.dataset[k]}`)
      .join("&");
    const text = data
      ? ""
      : (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
    return `${el.closest("#sheet") ? "sheet" : "page"}|${el.tagName}|${data}|${text}`;
  }

  _showToast(text, action = null) {
    this._toast = text;
    this._toastAction = action;
    // When it went up: a write after a newer gesture than this retires its Undo (_wrote).
    this._toastAt = performance.now();
    if (!this._toastHeld) this._armToast();
    this._renderToast();
  }

  _armToast() {
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(
      () => {
        this._toast = null;
        this._toastAction = null;
        this._renderToast();
      },
      this._toastAction && !this._toastAction.retired ? UNDO_MS : 2400,
    );
  }

  // SAFETY: on Home the toast is solid. It takes every tap on its box (its Undo still
  // works; the rest does nothing: _dockSwallow), because what it covers there is a device tile
  // (text that let taps through would switch it). It also sits lower there, in the status dock's place right above
  // the tab bar (_placeToast), and the box it leaves is guarded like the dock's (_toastLeft).
  _toastSolid() {
    return this._tab === "home";
  }

  // The solid toast went: finger taps in the box it left do nothing for DOCK_GHOST_MS (the same
  // guard as the dock's, _ghostClick reads _dockLeft).
  _toastLeft(el) {
    if (!el.classList.contains("solid") || el.hidden) return;
    const r = el.getBoundingClientRect();
    if (r.height)
      this._dockLeft = { top: r.top, bottom: r.bottom, left: r.left, right: r.right, at: performance.now() };
  }

  // Short messages for VoiceOver that aren't toasts (for example the next routine step).
  _announce(text) {
    const el = this.shadowRoot?.querySelector("#announce");
    if (el && el.textContent !== text) el.textContent = text;
  }

  // One persistent live region, so VoiceOver announces each message and no re-render is needed.
  _renderToast() {
    const el = this.shadowRoot?.querySelector("#toast");
    if (!el) return;
    // Leaving: .out drops and fades it (180 ms), then it is hidden; only the class changes, so
    // VoiceOver doesn't read it again. A new toast meanwhile takes the box back at once.
    if (!this._toast) {
      if (el.hidden || el.classList.contains("out")) return;
      this._toastLeft(el);
      if (solReduced()) {
        el.hidden = true;
        return this._toastPad(el);
      }
      el.classList.add("out");
      const gone = () => {
        clearTimeout(this._toastOutTimer);
        el.removeEventListener("animationend", gone);
        if (!this._toast && el.classList.contains("out")) el.hidden = true;
        el.classList.remove("out");
        this._toastPad(el);
      };
      el.addEventListener("animationend", gone);
      clearTimeout(this._toastOutTimer);
      this._toastOutTimer = setTimeout(gone, solMs(250));
      return;
    }
    if (el.classList.contains("out")) {
      clearTimeout(this._toastOutTimer);
      el.classList.remove("out");
    }
    el.hidden = false;
    // Text and button as two boxes: the button stays at the toast's right edge.
    // A retired Undo (_wrote) keeps its box and does nothing.
    const html = `<span class="toast-t">${esc(this._toast)}</span>${this._toastAction ? `<button class="toast-act" data-act="toast-action"${this._toastAction.retired ? ' aria-disabled="true"' : ""}>${esc(this._toastAction.label)}</button>` : ""}`;
    if (el.dataset.html !== html) {
      // A solid toast replaced by a smaller one: the part it no longer covers is guarded too.
      if (!el.hidden && el.dataset.html) this._toastLeft(el);
      el.dataset.html = html;
      el.innerHTML = html;
    }
    el.classList.toggle("solid", this._toastSolid());
    this._placeToast(el);
    this._toastPad(el);
  }

  // The toast sits over the bottom of the page for up to 8 s. Only its button takes
  // taps (styles.js .toast), and while it is up at the bottom the page gets as much more bottom
  // padding as the toast covers above the bars, so the last row (and its "…") can be scrolled
  // clear of it. 62 = the toast's 150px from the bottom less the page's own 96px, plus 8px.
  _toastPad(el) {
    const up = !el.hidden && !this._sheet && !this._isDesktop();
    // A solid toast (Home) sits in the dock's place, 54 px lower: 8 px over its own height.
    if (up)
      this.style.setProperty(
        "--toast-pad",
        `${Math.ceil(el.offsetHeight) + (el.classList.contains("solid") ? 8 : 62)}px`,
      );
    else this.style.removeProperty("--toast-pad");
  }

  // With a sheet open the toast sits at the top, or under the sheet's title and close button when
  // the sheet reaches that high. Layout offsets, not transformed rects, so a sheet still
  // sliding in or being dragged gives the same answer.
  _placeToast(el) {
    const sheet = this._sheet ? this.shadowRoot.querySelector("#sheet .sheet") : null;
    el.style.removeProperty("--toast-top");
    // A solid toast (Home) with no sheet open sits where the status dock does, 8 px above the
    // tab bar and its raised + button (_barsTop), above the dock when that is up (--dock-h).
    if (!sheet && !el.hidden && el.classList.contains("solid") && !this._isDesktop())
      el.style.setProperty("--toast-bottom", `${this._barsTop()}px`);
    else el.style.removeProperty("--toast-bottom");
    if (!sheet || el.hidden) return;
    const box = sheet.getBoundingClientRect();
    const rel = (sel) => {
      const node = sheet.querySelector(sel);
      return node ? node.getBoundingClientRect().bottom - box.top : -Infinity;
    };
    // A page can name what the toast must stay under (the workout's lift page: the lift's
    // name and best, or the page's header when they are scrolled away).
    const head = Math.max(
      rel(".sheet-x"),
      rel("#sheet-title"),
      rel("[data-toast-under]"),
      rel(".gy-pghead"),
      rel(".pg-head"),
    );
    const sheetTop = sheet.offsetTop;
    const top = solAppLogic.toastTopInSheet({
      defTop: el.offsetTop,
      toastH: el.offsetHeight,
      sheetTop,
      headBottom: head > 0 ? sheetTop + head : sheetTop,
    });
    if (top !== null) el.style.setProperty("--toast-top", `${top}px`);
  }

  // Haptics: success | warning | failure | light | medium | heavy | selection (motion.js
  // solHaptic). On the iPhone the companion app plays them through Home Assistant's `haptic`
  // window event; Android vibrates. Which to use:
  //   selection  a drag crossing a threshold (each way), pull to refresh arming, a slot change
  //   light      Home toggles, a long-press firing, a sheet's dismiss threshold
  //   medium     a row lifting on long-press, recording starting
  //   success    a habit, task or routine step confirmed (_run's default)
  //   warning    the "unsaved changes" question
  //   failure    a command that failed (_run does this itself)
  _haptic(type = "light") {
    return solHaptic(type);
  }

  // Render lock for gestures. A gesture owns the element it drags until it ends:
  // while a drag is live, NO render runs, forced or not (the minute clock, the 1 s tick, Home
  // Assistant state changes, a failure toast's forced redraw would otherwise replace the element
  // under the finger, and its pointerup would then go to a detached node). What waited is drawn
  // when the gesture ends, forced if any of it was.
  //
  // Every recognizer calls _gestureStart(kind, { reset, el, pid }) when its drag goes live,
  // _gestureAlive() on each move, and _gestureEnd(kind) when it ends by itself (it has already
  // put its element where it belongs). `reset` puts everything back as if the finger had lifted
  // without acting (row home, #content's inline transform and .peek cleared, sheet back, card
  // back, lifted step dropped, helper classes removed); it runs whenever the gesture ends for any
  // other reason: _gestureEnd() with no kind from pointercancel, touchcancel, the page hiding,
  // disconnecting, the 4 s watchdog, the dragged element `el` found detached, or a new pointerdown
  // that proves the old pointer is gone (motion.js solGestureStale: a primary pointer, the same
  // pointer id again, or `el` detached), checked in the capture phase before any recognizer sees
  // that pointerdown. So stale recognizer state can never block the next touch.
  //
  // `held: true` takes the lock at pointerdown, before the drag is decided (rows, the month
  // calendar, the chat thread, the routine player's card: V-2), so a render can't replace the
  // element during the slop; the recognizer calls _gestureLive(kind) when its drag goes live, and
  // _gestureEnd(kind) when the touch turns out to be a tap or a scroll (renders then draw at once).
  _gestureStart(kind, { reset = null, el = null, pid = null, held = false } = {}) {
    // A different gesture still holding the lock is over (only one finger drives at a time).
    if (this._gesture) this._gestureEnd();
    this._gesture = { kind, at: performance.now(), reset, el, pid, held };
    this._gestureAlive();
  }

  // A lock taken at pointerdown (held) became a live drag.
  _gestureLive(kind) {
    if (this._gesture?.kind === kind) this._gesture.held = false;
    this._gestureAlive();
  }

  _gestureAlive() {
    const g = this._gesture;
    if (!g) return;
    if (g.el && !g.el.isConnected) return void this._gestureEnd();
    clearTimeout(this._gestureDog);
    this._gestureDog = setTimeout(() => this._gestureEnd(), 4000);
  }

  // kind: the recognizer ending its own gesture (a stale end from another recognizer is ignored);
  // none: ended from outside, so the recognizer's reset runs.
  _gestureEnd(kind = null) {
    const g = this._gesture;
    if (!g || (kind && g.kind !== kind)) return;
    this._gesture = null;
    clearTimeout(this._gestureDog);
    this._gestureDog = null;
    if (!kind && g.reset) {
      try {
        g.reset();
      } catch (error) {
        console.error("Sol app: gesture reset failed", error);
      }
    }
    if (this._pendingRender) {
      const forced = Boolean(this._pendingForced);
      this._pendingForced = false;
      this._queueRender(forced);
    }
  }

  // Capture-phase pointerdown on the shadow root: a live gesture whose pointer is provably gone
  // ends (with its reset) before the new touch is looked at.
  _gestureCheckStale(event) {
    const g = this._gesture;
    if (!g) return;
    if (
      solGestureStale(
        { pid: g.pid, connected: g.el ? g.el.isConnected : true },
        { pointerId: event.pointerId, isPrimary: event.isPrimary },
      )
    )
      this._gestureEnd();
  }

  _readPref(key, fallback) {
    try {
      return localStorage.getItem(`sol-app:${key}`) || fallback;
    } catch (_) {
      return fallback;
    }
  }

  _writePref(key, value) {
    try {
      localStorage.setItem(`sol-app:${key}`, value);
    } catch (_) {
      /* private mode */
    }
  }

  _queueRender(force = false) {
    if (!this.shadowRoot) return;
    const active = this.shadowRoot.activeElement;
    if (!force && active && (/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) || active.isContentEditable)) {
      this._pendingRender = true;
      // The chat is patched in place and never touches its field, so its timer, sending states
      // and Sol's answers keep moving while the user types.
      if (this._isChatSheet()) this._queueChatPatch();
      return;
    }
    // A live drag holds every render, forced too, until it ends (_gestureEnd draws them).
    if (this._gesture) {
      this._pendingRender = true;
      if (force) this._pendingForced = true;
      return;
    }
    if (force) this._renderForced = true;
    if (this._renderQueued) return;
    this._renderQueued = true;
    // Animation frames pause in hidden or throttled web views; the timer makes sure state that
    // changed in the background is drawn anyway. Whichever fires first renders once.
    const run = () => {
      if (!this._renderQueued) return;
      clearTimeout(this._renderTimer);
      this._renderQueued = false;
      // Queued before a drag went live: it waits for the drag too, forced or not.
      if (this._gesture) {
        this._pendingRender = true;
        if (this._renderForced) this._pendingForced = true;
        this._renderForced = false;
        return;
      }
      this._renderForced = false;
      this._pendingRender = false;
      this._render();
    };
    requestAnimationFrame(run);
    this._renderTimer = setTimeout(run, 120);
  }

  // Draws now, unless a gesture owns an element (V-1): then nothing is replaced, the render waits
  // for the gesture's end (_gestureEnd draws it, forced) and this returns false, so a caller that
  // wanted to use the new markup right away knows it isn't there yet. Every synchronous render in
  // the app goes through here, so no call site can replace an element under a live drag.
  _render() {
    if (this._gesture) {
      this._pendingRender = true;
      this._pendingForced = true;
      if (this._noFlip) this._pendingNoFlip = true;
      return false;
    }
    // A self-animating render (_renderNoFlip) that had to wait still draws without FLIP.
    const noFlip = this._pendingNoFlip && !this._noFlip;
    this._pendingNoFlip = false;
    if (noFlip) this._noFlip = true;
    try {
      this._renderNow();
    } finally {
      if (noFlip) this._noFlip = false;
    }
    return true;
  }

  _renderNow() {
    const root = this.shadowRoot;
    if (!root) return;
    // Each region renders on its own, so a bad payload in one tab can't take down the others.
    const content = root.querySelector("#content");
    const wasSkeleton = Boolean(content?.querySelector(".skeleton"));
    this._guard("content", () => {
      this._patchSections(content, this._renderTab());
      this._syncErrState(root);
    });
    this._guard("status", () => this._syncStatusDock(root));
    this._perfPainted(content);
    // The first data replacing the loading placeholders fades in, once.
    if (wasSkeleton && content && !content.querySelector(".skeleton") && !solReduced()) {
      content.classList.remove("content-in");
      void content.offsetWidth;
      content.classList.add("content-in");
      clearTimeout(this._contentInTimer);
      this._contentInTimer = setTimeout(() => content.classList.remove("content-in"), solMs(260));
    }
    // The sub-bar's padding first (Plan's Today page has no sub-bar, panel/nav.js _subBarOn), so
    // the restore measures the page as it will be.
    this._syncSubBarAttr();
    // A tab change lands where that page was left (panel/nav.js), before its entrance plays.
    this._applyScrollRestore();
    // ... or at a section a link asked for (the deep work chip opens Today at its card).
    const toSec = this._scrollToSec && content?.querySelector(`:scope > [data-sec="${this._scrollToSec}"]`);
    if (toSec?.firstElementChild) {
      this._scrollToSec = null;
      const scroller = root.querySelector(".scroller");
      const bar = root.querySelector("#navbar")?.offsetHeight || 0;
      const top =
        scroller.scrollTop +
        toSec.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        bar -
        8;
      scroller.scrollTop = Math.max(0, top);
      this._syncScrolled?.(scroller.scrollTop);
    }
    const entering = this._tabEnter;
    this._guard("tabs", () => {
      this._syncTabs(root.querySelector("#tabs"));
      // The sliding pills and the Plan sub-bar (panel/nav.js).
      this._syncBars();
    });
    if (entering) {
      this._tabEnter = false;
      this._playEnter(root);
    }
    // A Plan page opened from inside the content (panel/plan.js _planGo): focus on its title, so
    // VoiceOver and the keyboard start from the new page instead of a button that is gone.
    if (this._focusTitle && content) {
      this._focusTitle = false;
      const h1 = content.querySelector("h1");
      if (h1 && !this._sheet) {
        h1.tabIndex = -1;
        h1.focus({ preventScroll: true });
      }
    }
    this._guard("sheet", () => this._patchSheet(root.querySelector("#sheet")));
    this._guard("chat", () => this._patchChat());
    // With a sheet open, the page behind is inert (not focusable or readable) and the toast
    // moves to the top so it never sits over the sheet's buttons. The page's content is made
    // inert, never the scroller or its .app parent: the scroller's own
    // scrolling state is never switched off and on with every sheet. The scrim covers it anyway.
    const open = Boolean(this._sheet);
    if (this.hasAttribute("sheet-open") !== open) {
      this.toggleAttribute("sheet-open", open);
      for (const el of root.querySelectorAll("#content, .ptr, .tabbar, #navbar")) el.inert = open;
    }
    const navbar = root.querySelector("#navbar");
    const subPage = this._tabPage()?.title;
    const navTitle = subPage || TABS.find((t) => t.id === this._tab)?.label || "Sol";
    const navT = navbar?.querySelector(".nb-t");
    if (navT && navT.textContent !== navTitle) navT.textContent = navTitle;
    // Its back button, on a page reached by one (panel/nav.js).
    this._syncNavBack();
    // The big title never cut mid-word (nav.js).
    this._fitTitles();
    this._renderToast();
    // The compact bar's title follows this page's big title (panel/nav.js).
    this._observeTitle();
    this._syncComposer();
    this._syncDrafts();
    const ticking =
      Boolean(this._rec || this._recStarting) ||
      this._sheet?.kind === "player" ||
      (this._onTodayPage() && this._hass?.states[this._config.stretch?.timer]?.state === "active");
    if (ticking && !this._tick) this._tick = setInterval(() => this._queueRender(), 1000);
    if (!ticking && this._tick) {
      clearInterval(this._tick);
      this._tick = null;
    }
  }

  // The main tab bar. Its buttons are built once and then updated in place (selection,
  // aria-selected, badge and spoken label), so a tab change keeps the same elements and the
  // held-back colour switch (styles.js .tab.sel) lands as the sliding pill arrives. The
  // tab list owns only the four tabs; the raised + button sits beside it, not in it.
  _syncTabs(el) {
    if (!el) return;
    if (el.querySelectorAll(".tablist > .tab").length !== TABS.length) {
      const tab = (t) =>
        `<button class="tab" role="tab" data-act="tab" data-tab="${t.id}" aria-selected="false"><span class="tabicon"><ha-icon icon="${t.icon}"></ha-icon></span>${t.label}</button>`;
      const capture = `<button class="tab capture" data-act="capture" aria-label="Talk to Sol: type or record anything"><span class="capture-btn"><ha-icon icon="mdi:plus"></ha-icon></span></button>`;
      el.innerHTML = `<div class="tablist" role="tablist" aria-label="Sol sections">${TABS.map(tab).join("")}</div>${capture}`;
      this._lastTabs = null;
    }
    for (const b of el.querySelectorAll(".tablist > .tab")) {
      const t = TABS.find((x) => x.id === b.dataset.tab);
      if (!t) continue;
      const on = t.id === this._tab;
      if (b.classList.contains("sel") !== on) b.classList.toggle("sel", on);
      if (b.getAttribute("aria-selected") !== String(on)) b.setAttribute("aria-selected", String(on));
      const badge = this._tabBadge(t.id);
      const label = `${t.label}${badge ? `, ${badge} ${t.id === "home" ? "need attention" : "overdue"}` : ""}`;
      if (b.getAttribute("aria-label") !== label) b.setAttribute("aria-label", label);
      const icon = b.querySelector(".tabicon");
      let mark = icon?.querySelector(".tabbadge");
      const text = badge ? (badge > 99 ? "99+" : String(badge)) : "";
      if (!text) mark?.remove();
      else if (icon) {
        if (!mark) {
          mark = document.createElement("b");
          mark.className = "tabbadge";
          icon.append(mark);
        }
        if (mark.textContent !== text) mark.textContent = text;
      }
    }
  }

  _guard(region, fn) {
    try {
      fn();
    } catch (error) {
      console.error(`Sol app: ${region} failed to render`, error);
      // The tab bar must always be usable, so it falls back to plain tabs without badges.
      if (region === "tabs") {
        const tabs = TABS.map(
          (t) =>
            `<button class="tab ${t.id === this._tab ? "sel" : ""}" data-act="tab" data-tab="${t.id}">${t.label}</button>`,
        ).join("");
        this._patch(this.shadowRoot.querySelector("#tabs"), "_lastTabs", tabs);
      }
      if (region === "content") {
        const content = this.shadowRoot.querySelector("#content");
        this._secKeys = "";
        this._secCache = {};
        content.innerHTML = `${this._topbar("Sol", "Something broke")}<div class="card empty">This screen couldn't be drawn from the data Sol sent. Other tabs still work. Pull down or tap refresh to try again.</div>`;
      }
    }
  }

  _patch(el, key, html) {
    if (!el || this[key] === html) return;
    this[key] = html;
    el.innerHTML = html;
  }

  // Tab markup is split into named sections by <!--sec:name--> markers. Only sections whose markup
  // changed are replaced, so a temperature update rewrites the climate row and nothing else:
  // taps in progress survive, icons don't flicker, and VoiceOver keeps its place.
  _patchSections(container, html) {
    const parts = html.split(/<!--sec:([a-z0-9-]+)-->/);
    const sections = [["head", parts[0]]];
    for (let i = 1; i < parts.length; i += 2) sections.push([parts[i], parts[i + 1]]);
    const keys = `${this._tab}|${sections.map(([k]) => k).join(",")}`;
    const sameTab = keys === this._secKeys;
    // A critical banner's place is decided once per visit (_holdAttn).
    for (const s of sections) if (s[0] === "attn") s[1] = this._holdAttn(s[1]);
    if (!sameTab) {
      this._secKeys = keys;
      this._secCache = {};
      container.innerHTML = sections.map(([k]) => `<div data-sec="${k}"></div>`).join("");
    }
    const changed = sections.filter(([key, part]) => this._secCache[key] !== part);
    if (!changed.length) return;
    // Reflow (motion.js solFlipCapture / solFlipPlay): on the same tab, elements matching
    // SOL_FLIP_SEL glide from where they were. Not across a tab change, during a drag, under
    // reduced motion, in a hidden page, or while _noFlip is set (folds that animate themselves).
    // Bars in a changed section grow to their new length (solBarCapture / solGrowBars).
    const flip =
      sameTab && !this._noFlip && !this._gesture && document.visibilityState === "visible" && !solReduced();
    const before = flip ? solFlipCapture(container, SOL_FLIP_SEL) : null;
    const bars = [];
    for (const [key, part] of changed) {
      this._secCache[key] = part;
      const el = container.querySelector(`:scope > [data-sec="${key}"]`);
      if (!el) continue;
      const prev = flip ? solBarCapture(el, SOL_BAR_SEL) : null;
      // A row scrolled sideways (the scene chips) stays where it was scrolled to.
      const across = sameTab ? el.querySelector(".chips.scenes")?.scrollLeft || 0 : 0;
      el.innerHTML = part;
      if (across) {
        const row = el.querySelector(".chips.scenes");
        if (row) row.scrollLeft = across;
      }
      if (prev?.length) bars.push([el, prev]);
    }
    if (before?.size) solFlipPlay(before, container, SOL_FLIP_SEL);
    for (const [el, prev] of bars) solGrowBars(prev, el, SOL_BAR_SEL);
  }

  // The critical banner (today.js _attentionBanner, in a page's "attn" section)
  // may come or go while a screen is open; it must not move anything below it. Whether it has a
  // place is decided once per visit (a tab change, the app back to the front, a pull to refresh):
  // a problem that starts meanwhile shows on the bell until the next visit, and one that clears
  // keeps the place, saying "All clear now" (one line, the same height, as Home's _homeAttn).
  _holdAttn(html) {
    const has = Boolean(String(html || "").trim());
    const v = this._attnVisit;
    if (!v || v.tab !== this._tab) {
      this._attnVisit = { tab: this._tab, shown: has };
      return html;
    }
    if (!v.shown) return "";
    if (has) return html;
    return `<button class="banner slim" data-act="attention" aria-label="All clear now. Open details"><ha-icon icon="mdi:check-circle-outline"></ha-icon><b>All clear now</b><ha-icon class="chev" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
  }

  // A render that animates itself (a fold's height tween): no FLIP on top of it.
  _renderNoFlip() {
    this._noFlip = true;
    try {
      return this._render();
    } finally {
      this._noFlip = false;
    }
  }

  // The scrim and sheet are created once per opening; later changes replace only the body, so
  // the slide-in doesn't replay and fields inside keep focus. A page (a sheet with `page`, see
  // "Pages" above) gets its own shell, marked data-page="head" or "bare": when a page replaces a
  // sheet or the reverse the shell is built again instead of one morphing into the other.
  _patchSheet(host) {
    if (!host) return;
    const under = this.shadowRoot.querySelector("#pageunder");
    if (!this._sheet) {
      this._pageUnderDrop(under);
      this._pageSeen = null;
      // The sheet slides down before it goes; it takes no taps meanwhile.
      const last = host.firstElementChild;
      const fling = this._sheetFling;
      this._sheetFling = null;
      if (last && !last.classList.contains("closing") && !last.classList.contains("flinging")) {
        if (solReduced()) host.innerHTML = "";
        else {
          // Dragged and let go (_watchSheetDrag): it carries on from the finger at the finger's
          // speed, the dim layer fading with it. Otherwise the usual 200 ms slide down. A page
          // swiped back (nav.js _watchPageSwipe, fling.x) carries on off the right side.
          const sheet = fling && last.querySelector(":scope > .sheet");
          let ms = 220;
          if (sheet) {
            ms = fling.ms;
            last.style.setProperty("--fling-ms", `${ms}ms`);
            last.classList.add("flinging");
            const at = (px) => (fling.x ? `translate3d(${px}px, 0, 0)` : `translateY(${px}px)`);
            solSlowAnim(
              sheet.animate?.(
                [
                  { transform: at(fling.from) },
                  { transform: at(Math.round(fling.x ? fling.h : fling.h + 24)) },
                ],
                { duration: ms, easing: SOL_EASE.out, fill: "forwards" },
              ),
            );
          } else last.classList.add("closing");
          last.inert = true;
          clearTimeout(this._sheetCloseTimer);
          this._sheetCloseTimer = setTimeout(
            () => {
              if (!this._sheet && host.firstElementChild === last) host.innerHTML = "";
            },
            solMs(ms + 20),
          );
        }
      }
      this._lastSheetBody = null;
      return;
    }
    // A sheet opened while the last one is still sliding away starts fresh.
    if (host.firstElementChild?.matches?.(".closing, .flinging")) {
      clearTimeout(this._sheetCloseTimer);
      host.innerHTML = "";
    }
    const mode = this._pageMode();
    const page = mode ? this._sheet.page : null;
    // A sheet opened over a page (a confirm, a quick pick): the page stays drawn under it, and
    // comes back as it was when the sheet goes (_pageUnderTake / _pageUnderGive).
    const keep = this._pageUnder();
    let back = false;
    if (under) {
      const shell = host.firstElementChild;
      if (keep && shell?.dataset.page && this._lastSheetRef === keep) this._pageUnderTake(under, shell, keep);
      else if (under._page && under._page.sheet === this._sheet) {
        this._pageUnderGive(under, host);
        back = true;
      } else if (under._page && under._page.sheet !== keep) this._pageUnderDrop(under);
    }
    // A page where a sheet was, a sheet where a page was, or a page with another kind of header:
    // a new shell, as a new opening (never one morphing into the other).
    if (host.firstElementChild && (host.firstElementChild.dataset.page || "") !== mode) host.innerHTML = "";
    const focusTitle = () =>
      requestAnimationFrame(() => {
        const title = host.querySelector("#sheet-title");
        // Not away from a field the new sheet put the keyboard on.
        const active = this.shadowRoot.activeElement;
        if (
          !title ||
          !this._sheet ||
          (active && host.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))
        )
          return;
        title.setAttribute("tabindex", "-1");
        title.focus({ preventScroll: true });
      });
    let body = host.querySelector(".sheet-body");
    if (!body) {
      this._sheetShownAt = performance.now();
      const pg = mode ? ` data-page="${mode}"` : "";
      // The page header (not for head: false): Back, the title over its sub line, and the action's
      // slot. Always the same three boxes; _patchPageHead fills them.
      const head =
        mode === "head"
          ? `<header class="pg-head"><button class="pg-back" type="button" data-act="page-back"><ha-icon icon="mdi:chevron-left"></ha-icon><span></span></button><div class="pg-t"><h3 id="sheet-title" tabindex="-1"></h3><span class="pg-sub"></span></div><span class="pg-slot"></span></header>`
          : "";
      host.innerHTML = `<div class="scrim" data-act="close" data-scrim="1"${pg}><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" data-kind="${esc(String(this._sheet?.kind || ""))}"${pg}><div class="grab"></div><button class="sheet-x" data-act="close" aria-label="Close"><ha-icon icon="mdi:close"></ha-icon></button>${head}<div class="sheet-body"></div></div></div>`;
      body = host.querySelector(".sheet-body");
      this._lastSheetBody = null;
      requestAnimationFrame(() => {
        if (this.shadowRoot.activeElement && host.contains(this.shadowRoot.activeElement)) return;
        // The title first, so VoiceOver reads what the sheet is and a stray tap acts on nothing.
        const title = host.querySelector("#sheet-title");
        if (title) {
          title.setAttribute("tabindex", "-1");
          title.focus({ preventScroll: true });
        }
      });
    }
    const html = this._renderSheet();
    // The sheet's kind as data-kind, so the desktop layout can size each kind; it can change
    // while the same sheet stays open.
    const sheetEl = host.querySelector(".sheet");
    const kind = String(this._sheet?.kind || "");
    // Another kind of sheet in the same frame (an editor back from its "Delete?" question,
    // deep work's end time back to its reflection): its title takes focus, as a new sheet's does,
    // so VoiceOver says where it is and focus isn't left on a removed button.
    const kindChanged = Boolean(sheetEl && sheetEl.dataset.kind !== kind);
    // Where the view being left was scrolled, read before the reset below zeroes it (Back
    // from a habit's editor to the habit list came back at the top, not where the user left it).
    const leftTop = sheetEl ? sheetEl.scrollTop : 0;
    if (kindChanged) {
      sheetEl.dataset.kind = kind;
      // Another kind of sheet opens at its top (the workout page's summary
      // after Finish was left at the page's offset). A sheet that wants another place sets it
      // after the draw (Explorer's Back, gym-explorer.js _gymXScrollSheet).
      sheetEl.scrollTop = 0;
      focusTitle();
    } else if (back) focusTitle();
    // A page's header and its view (the renderer may have set them while it drew). A change of
    // `page.view` is a move inside the page: a view not seen yet (or left by going back) opens at
    // its top, one gone back to comes back where it was left, and the views above it are
    // forgotten. Read before the body is replaced: the scroller still shows the view being left.
    if (mode === "head") this._patchPageHead(sheetEl.querySelector(":scope > .pg-head"), page);
    let turn = "";
    if (page) {
      const view = String(page.view ?? "");
      const seen = this._pageSeen;
      if (!seen || seen.sheet !== this._sheet)
        this._pageSeen = { sheet: this._sheet, view, stack: [{ view, top: 0 }] };
      else if (seen.view !== view) {
        seen.stack[seen.stack.length - 1].top = leftTop;
        const at = seen.stack.findIndex((e) => e.view === view);
        if (at >= 0) seen.stack.length = at + 1;
        else seen.stack.push({ view, top: 0 });
        seen.view = view;
        turn = at >= 0 ? "back" : "fwd";
      }
    }
    if (html !== this._lastSheetBody) {
      // Same sheet redrawn (data changed): carry over anything the person typed or ticked.
      // Forms that keep their own draft (the routine editor) opt out: their field names follow
      // positions that can change, so restoring by name would put text in the wrong place.
      const kept =
        this._lastSheetRef === this._sheet && !this._sheet?.ownDraft ? this._typedFields(body) : null;
      // Remember which control had focus so a redraw doesn't drop VoiceOver to the top.
      const focused = body.contains(this.shadowRoot.activeElement) ? this.shadowRoot.activeElement : null;
      const focusAct = focused?.dataset?.act;
      const focusName = focused?.getAttribute?.("name");
      // Where the caret was in a text field, so a redraw while the user types (a queued set
      // sending, the catalog arriving) leaves it where it was instead of at the start.
      let caret = null;
      try {
        if (focusName && typeof focused.selectionStart === "number")
          caret = [focused.selectionStart, focused.selectionEnd, focused.selectionDirection];
      } catch (_) {
        /* a field type without a selection */
      }
      // The same control by its identity (act plus the item it acts on), so a list of rows with
      // the same buttons never moves focus to another row's button.
      const ident =
        focused && focusAct
          ? [
              "act",
              "action",
              "occ",
              "task",
              "habit",
              "entity",
              "to",
              "step",
              "date",
              "ex",
              "set",
              "day",
              "i",
              "j",
              "d",
              "m",
              "range",
              "scale",
              "value",
              "id",
            ]
              .filter((k) => focused.dataset[k] != null)
              .map((k) => `[data-${k}="${CSS.escape(focused.dataset[k])}"]`)
              .join("")
          : "";
      this._lastSheetBody = html;
      // The same sheet redrawn: its bars (the player's steps) grow to their new length.
      const bars =
        this._lastSheetRef === this._sheet && document.visibilityState === "visible"
          ? solBarCapture(body, SOL_BAR_SEL)
          : null;
      body.innerHTML = html;
      if (bars?.length) solGrowBars(bars, body, SOL_BAR_SEL);
      if (this._sheet?.kind === "player") this._playerAfterPatch(body);
      if (kept) this._restoreFields(body, kept);
      if (focused) {
        const enabled = (sel) => [...body.querySelectorAll(sel)].find((x) => !x.disabled) || null;
        const again =
          (focusName && body.querySelector(`[name="${CSS.escape(focusName)}"]`)) ||
          (ident && enabled(ident)) ||
          (focusAct &&
            !focused.dataset.occ &&
            !focused.dataset.task &&
            enabled(`[data-act="${CSS.escape(focusAct)}"]`)) ||
          host.querySelector("#sheet-title");
        if (again) {
          if (again.id === "sheet-title") again.setAttribute("tabindex", "-1");
          again.focus({ preventScroll: true });
          if (caret && again.getAttribute("name") === focusName) {
            try {
              again.setSelectionRange(
                Math.min(caret[0], again.value.length),
                Math.min(caret[1], again.value.length),
                caret[2] || "none",
              );
            } catch (_) {
              /* a field type without a selection */
            }
          }
        }
      }
    }
    if (turn) {
      // In the task that drew the view, so no frame shows it at the old offset.
      sheetEl.scrollTop = turn === "back" ? this._pageSeen.stack[this._pageSeen.stack.length - 1].top : 0;
      focusTitle();
      // The new view puts other controls where the finger just was: the rest of a double tap
      // presses none of them, as after a sheet replaced by a finger (_ghostClick, _openSheet).
      if (performance.now() - (this._tapAt || -1e9) < 1000) {
        this._sheetShutAt = performance.now();
        this._sheetSwap = true;
      }
      // A page with the shell's header slides its new view in (a feature with its own header
      // moves its own views): from the right going in, from the left going back.
      if (mode === "head" && !solReduced()) {
        body.classList.remove("pg-in-fwd", "pg-in-back");
        void body.offsetWidth;
        body.classList.add(`pg-in-${turn}`);
        clearTimeout(this._pageTurnTimer);
        this._pageTurnTimer = setTimeout(() => body.classList.remove("pg-in-fwd", "pg-in-back"), solMs(300));
      }
    }
    this._lastSheetRef = this._sheet;
  }

  // Named fields whose value differs from what the markup set, i.e. what the person changed.
  _typedFields(root) {
    const kept = {};
    for (const f of root.querySelectorAll("input[name], textarea[name], select[name]")) {
      if (f.type === "checkbox" || f.type === "radio") {
        if (f.checked !== f.defaultChecked) kept[f.name] = { checked: f.checked, def: f.defaultChecked };
      } else if (f.tagName === "SELECT") {
        const def = [...f.options].find((o) => o.defaultSelected)?.value ?? f.options[0]?.value;
        if (f.value !== def) kept[f.name] = { value: f.value, def };
      } else if (f.value !== f.defaultValue) {
        kept[f.name] = { value: f.value, def: f.defaultValue };
      }
      // A field can say what its value belongs to (data-carry: the workout logger's lift), so
      // a value typed for one thing is never restored into the same-named field of another.
      if (kept[f.name]) kept[f.name].scope = f.dataset.carry ?? null;
    }
    return kept;
  }

  _restoreFields(root, kept) {
    for (const [name, v] of Object.entries(kept)) {
      const f = root.querySelector(`[name="${CSS.escape(name)}"]`);
      if (!f) continue;
      if ((v.scope ?? null) !== (f.dataset.carry ?? null)) continue;
      // Only when the field still starts from the same value; if the data changed it (Home
      // Assistant updated a setting, say), the new value wins.
      if ("checked" in v) {
        if (f.defaultChecked !== v.def) continue;
        f.checked = v.checked;
      } else {
        const def =
          f.tagName === "SELECT"
            ? ([...f.options].find((o) => o.defaultSelected)?.value ?? f.options[0]?.value)
            : f.defaultValue;
        if (def !== v.def) continue;
        f.value = v.value;
      }
      // "input", not "change": it refreshes dependent UI (hidden fields, labels) without
      // triggering saves that only run on change, such as the wake light sliders.
      f.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  _renderTab() {
    if (!this._hass) return `<div class="empty">Connecting to Home Assistant…</div>`;
    switch (this._tab) {
      case "manage":
        return this._renderManage();
      case "home":
        return this._renderHome();
      case "progress":
        return this._renderInsights();
      default:
        return this._renderPlan();
    }
  }

  // Is the old Today screen on screen? It is Plan's "today" page, so every
  // check of it reads this (the stretch timer's tick,
  // the deep work chip, the swipe nudge, the celebration, the mascot hop and Up next's tap rule).
  _onTodayPage() {
    return this._tab === "plan" && this._planView === "today";
  }

  // `extra` sits beside the bell on the right; `lead` on the left (Today's next alarm).
  _topbar(eyebrow, title, extra = "", lead = "") {
    const menu = this._narrow
      ? `<button class="iconbtn" data-act="menu" aria-label="Open Home Assistant menu"><ha-icon icon="mdi:menu"></ha-icon></button>`
      : "";
    const attn = this._attention();
    const live = attn.count || attn.critical.length;
    // The bell's place is decided once per visit (like _holdAttn), so a count going to 0
    // or up from 0 never slides the buttons beside it (Home's activity button) under a finger.
    // Shown at the visit's start, it stays for the visit, without its badge once nothing is left;
    // absent then, a count that rises waits for the next visit (Home's System row says it).
    const bv =
      this._bellVisit?.tab === this._tab
        ? this._bellVisit
        : (this._bellVisit = { tab: this._tab, shown: Boolean(live) });
    const dot = !bv.shown
      ? ""
      : live
        ? `<button class="iconbtn attn-dot ${attn.critical.length ? "crit" : ""}" data-act="attention" aria-label="${live} things need attention${attn.critical.length ? `, including: ${esc(attn.critical.join(", "))}` : ""}"><ha-icon icon="mdi:bell-outline"></ha-icon><b>${attn.critical.length ? "!" : attn.count}</b></button>`
        : `<button class="iconbtn attn-dot" data-act="attention" aria-label="Nothing needs attention now"><ha-icon icon="mdi:bell-outline"></ha-icon></button>`;
    const spin = this._loading ? " spinning" : "";
    // The status lines (offline, can't reach Sol, a critical problem) are not in the header any
    // more: they float in the status dock above the tab bar (_syncStatusDock).
    // On a page under a dashboard the Back row comes first (nav.js _tabNav). Find (panel/find.js):
    // the magnifier beside the bell, then Refresh.
    const find = this._findButton?.() || "";
    return `${this._tabNav()}<div class="topbar">${menu}${lead}<div class="spacer"></div>${extra}${dot}${find}<button class="iconbtn${spin}" data-act="refresh" aria-label="${this._loading ? "Refreshing" : "Refresh"}"><ha-icon icon="mdi:refresh"></ha-icon></button></div>
      <div class="eyebrow">${esc(eyebrow)}</div><h1>${esc(title)}</h1>`;
  }

  // The date at the right of a screen header: one line, never broken. styles.js (.hdate) shows
  // the long form when it fits, else the short one, else nothing; the title and buttons win.
  // With no date yet (skeleton, failure card) the box is still there, empty, so it keeps
  // pushing the buttons to the right edge.
  // While a deep work session runs, the same box (Plan, Progress, Home) holds a
  // chip instead of the date, so the session isn't invisible outside Today: "2:10 deep work",
  // "2:10" or the icon alone, whatever the box has room for (styles.js .hdw container queries),
  // none under 44 px. The box keeps its size either way and the mascot beside it steps aside, so
  // no header button moves when a session starts or ends. It changes with the minute clock, not
  // each second; a tap opens Plan's Today page at the deep work card (_setTab view "dw").
  _headDate(long, short = "") {
    const run = !this._onTodayPage() ? this._dwDay?.()?.active : null;
    if (run) {
      const min = solAppLogic.dwElapsed(run.started_at);
      const clock = `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
      return `<div class="eyebrow hdate hdw"><button class="topchip dwchip" data-act="tab" data-tab="plan" data-view="dw" aria-label="${esc(`Deep work running, ${solAppLogic.dwSpoken(min)}. Open on Today`)}"><span class="tc-in"><ha-icon icon="mdi:head-lightbulb-outline" aria-hidden="true"></ha-icon><span class="dwt">${clock}</span><span class="dwl">deep work</span></span></button></div>`;
    }
    if (!long) return `<div class="eyebrow hdate" aria-hidden="true"></div>`;
    return `<div class="eyebrow hdate"><span class="dl">${esc(long)}</span>${short && short !== long ? `<span class="ds">${esc(short)}</span>` : ""}</div>`;
  }

  // Shown over the last good data when a refresh fails, instead of hiding everything.
  // Offline: one quiet line instead while Home Assistant's connection is down, so a tap
  // that can't save is no surprise. Taps still go through (_run refuses a write at once with its
  // own toast). Not before any data: the failure card says it then. Drawn in the status dock
  // (_syncStatusDock), never in the page.
  // A lost connection (offline, or "Can't reach Sol" because the connection was
  // lost) shows only once it has lasted OFFLINE_LINE_MS: Home Assistant reconnects every time the
  // app comes to the front and that blip never flashes a line. It goes at once when the
  // connection is back. Another failure ("didn't answer") shows at once, as before. "Can't reach
  // Sol" is a plain line, not a button: the header's refresh button and pull to refresh retry.
  _staleStrip() {
    const off = Boolean(this._data) && this._offline();
    this._offSeen = this._offline();
    const lost =
      off ||
      Boolean(this._data && this._error && /connection lost|not connected|disconnected/i.test(this._error));
    if (!lost) {
      this._offSince = 0;
      clearTimeout(this._offTimer);
      this._offTimer = null;
    } else if (!this._offSince) {
      this._offSince = Date.now();
      clearTimeout(this._offTimer);
      this._offTimer = setTimeout(() => {
        this._offTimer = null;
        this._queueRender();
      }, OFFLINE_LINE_MS + 50);
    }
    if (lost && Date.now() - this._offSince < OFFLINE_LINE_MS) return "";
    if (off)
      return `<div class="banner slim offline"><ha-icon icon="mdi:cloud-off-outline" aria-hidden="true"></ha-icon><b>Offline · changes won't save yet</b></div>`;
    if (!this._error || !this._data) return "";
    const at = this._loadedAt
      ? new Date(this._loadedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
      : "earlier";
    // One slim line in the dock, wrapping at large text.
    return `<div class="banner slim error stale"><ha-icon icon="mdi:cloud-off-outline" aria-hidden="true"></ha-icon><b>Can't reach Sol · showing data from ${esc(at)}</b></div>`;
  }

  // NOTHING MOVES UNDER A FINGER. The connection lines (offline, "Can't reach
  // Sol") come and go while a screen is open. In the page they would push
  // everything below by 44 to 56 px as they came and went, and a tap could land on the wrong
  // device. So they float in a dock above the tab bar
  // (and above the Plan / Progress sub-bar), like a music app's mini player. It takes no layout
  // space, so nothing on any page moves when it comes or goes.
  // The dock takes every tap that lands on it and does nothing with it
  // (_dockSwallow), and for DOCK_GHOST_MS after it goes or shrinks a finger tap in the box it left is
  // dropped (_dockPad records the box, _ghostClick drops). It sits clear of the raised + button, the tab bar and the sub-bar at
  // every width and text size (_dockPad measures them), and the page gets more bottom padding
  // while it shows (--dock-pad, never taken back while that would move a page scrolled to its
  // end), so the last rows scroll clear of it. The critical banner stays in the page, its place
  // decided once per visit (_holdAttn).
  _syncStatusDock(root) {
    const dock = root.querySelector("#statusdock");
    if (!dock) return;
    const html = this._staleStrip();
    if ((dock.dataset.html || "") !== html) {
      dock.dataset.html = html;
      dock.innerHTML = html;
      this.toggleAttribute("status-dock", Boolean(html));
    }
    this._dockPad(dock);
  }

  // Where the dock sits (--dock-bottom: 8 px above the highest of the tab bar, its raised + button
  // and, on Plan and Progress, the sub-bar; from layout sizes, so a pressed button's scale or the
  // sub-bar sliding in never skews it), its height for the toast (lifted above it, --dock-h) and
  // the page's bottom padding (--dock-pad: enough for the page's end to clear the dock's top).
  // The padding shrinks only when that can't move the page: not while it is scrolled into the
  // part that would go (_setTab takes it back on the next visit).
  _dockPad(dock = this.shadowRoot?.querySelector("#statusdock")) {
    if (!dock) return;
    const root = this.shadowRoot;
    const on = Boolean(dock.dataset.html);
    let need = 0;
    if (on && !this._isDesktop()) {
      const bottom = this._barsTop();
      this.style.setProperty("--dock-bottom", `${bottom}px`);
      const sc = root.querySelector(".scroller");
      const cur = parseFloat(this.style.getPropertyValue("--dock-pad")) || 0;
      const toast = parseFloat(this.style.getPropertyValue("--toast-pad")) || 0;
      const base = sc ? (parseFloat(getComputedStyle(sc).paddingBottom) || 0) - cur - toast : 0;
      need = Math.max(0, bottom + Math.ceil(dock.offsetHeight) + 8 - base);
    } else this.style.removeProperty("--dock-bottom");
    const h = on ? Math.ceil(dock.offsetHeight) + 8 : 0;
    if (h) this.style.setProperty("--dock-h", `${h}px`);
    else this.style.removeProperty("--dock-h");
    this._dockPadTo(Math.max(h, need));
    // Fix 5: the dock went or shrank (or moved): the box it left is guarded for
    // DOCK_GHOST_MS (_ghostClick), so a tap aimed at the line never acts on what it uncovered.
    const prev = this._dockBox;
    const r = on ? dock.getBoundingClientRect() : null;
    const box = r && r.height ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right } : null;
    if (
      prev &&
      (!box ||
        prev.top < box.top - 0.5 ||
        prev.bottom > box.bottom + 0.5 ||
        prev.left < box.left - 0.5 ||
        prev.right > box.right + 0.5)
    )
      this._dockLeft = { ...prev, at: performance.now() };
    this._dockBox = box;
  }

  // 8 px above the highest of the tab bar, its raised + button and the sub-bar, measured up from
  // the bottom of the screen (layout sizes): where the dock sits, and a solid toast.
  _barsTop() {
    const root = this.shadowRoot;
    const bar = root.querySelector(".tabbar");
    const cap = root.querySelector(".tab.capture");
    const btn = root.querySelector(".capture-btn");
    const barH = bar?.offsetHeight || 0;
    // The + button's top, measured up from the bar's bottom edge (the screen's).
    const plus = bar && cap && btn ? barH - (bar.clientTop + cap.offsetTop + btn.offsetTop) : 0;
    const sub = this._subBarOn() ? barH + (root.querySelector("#subbar")?.offsetHeight || 0) : 0;
    return Math.ceil(Math.max(barH, plus, sub)) + 8;
  }

  _dockPadTo(h) {
    const pad = parseFloat(this.style.getPropertyValue("--dock-pad")) || 0;
    if (h > pad) return this.style.setProperty("--dock-pad", `${h}px`);
    if (h === pad) return;
    const sc = this.shadowRoot?.querySelector(".scroller");
    if (sc && sc.scrollTop > sc.scrollHeight - sc.clientHeight - (pad - h)) return;
    if (h) this.style.setProperty("--dock-pad", `${h}px`);
    else this.style.removeProperty("--dock-pad");
  }

  // Only used before any data has arrived; afterwards stale data stays on screen. While loading,
  // placeholder rows shaped like the screen shimmer in place ("today": the dashboard's hero and tiles).
  // A failed first load is a card: the mascot (not on Today, whose header has it already),
  // what went wrong, when it was last tried, Try again ("Trying again…" while a load runs, also the
  // automatic retries of _noDataRetry), and a way to Home, whose controls run on Home Assistant's
  // live states and still work.
  // The card's markup never changes with the retry state: a re-render that replaced it took
  // keyboard and VoiceOver focus off Try again and inserted a fresh live region each time (which
  // WebKit may not announce). _syncErrState updates the one live region's text and the same
  // button's label and aria-busy in place after every render.
  _statusBanner(shape = "list") {
    if (this._data) return "";
    if (this._error) {
      const mascot = shape === "today" ? "" : solMascot(this.hasAttribute("dark"), "large");
      return `<div class="card errstate${shape === "today" ? " inhead" : ""}" role="group" aria-labelledby="errstate-t">${mascot}<h3 id="errstate-t">Sol didn't answer</h3><p class="why">${esc(solAppLogic.sentence(this._error))}</p>
        <p class="tried" role="status" aria-live="polite"></p>
        <button class="btn primary" data-act="retry"><ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon><span class="lbl">Try again</span></button>
        ${this._tab === "home" ? "" : `<p class="homeline">Your Home controls still work.</p><button class="btn" data-act="tab" data-tab="home"><ha-icon icon="mdi:home-outline" aria-hidden="true"></ha-icon>Open Home</button>`}</div>`;
    }
    const row = (w) =>
      `<div class="row skel-row"><span class="skel dot"></span><div class="main"><span class="skel line" style="width:${w}%"></span><span class="skel line half"></span></div></div>`;
    if (shape === "today") return this._todaySkeleton();
    return `<div class="skeleton" role="status" aria-label="Loading"><div class="skel h"></div><div class="card list">${[72, 54, 64, 46, 58].map(row).join("")}</div></div>`;
  }

  // The failure card's changing parts: "Trying again…" while a load runs (the manual Try
  // again and _noDataRetry's automatic ones), else when it was last tried; the same nodes every
  // time, so focus stays on the button and the status line is one persistent live region.
  _syncErrState(root) {
    const card = root.querySelector("#content .errstate");
    if (!card) return;
    const trying = Boolean(this._loading);
    const at = this._failedAt
      ? new Date(this._failedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
      : "";
    const tried = card.querySelector(".tried");
    const btn = card.querySelector('[data-act="retry"]');
    const text = trying ? "Trying again…" : at ? `Last tried at ${at}` : "";
    if (tried && tried.dataset.text !== text) {
      tried.dataset.text = text;
      // The time never breaks across lines ("AM" alone on a line at large text).
      tried.innerHTML = trying || !at ? esc(text) : `Last tried at <span class="nw">${esc(at)}</span>`;
    }
    tried?.classList.toggle("sr", trying);
    if (btn) {
      btn.classList.toggle("trying", trying);
      if (trying) btn.setAttribute("aria-busy", "true");
      else btn.removeAttribute("aria-busy");
      const lbl = btn.querySelector(".lbl");
      const word = trying ? "Trying again…" : "Try again";
      if (lbl && lbl.textContent !== word) lbl.textContent = word;
    }
  }

  // Tab or Plan page change: the content slides in (the tab bar's pill slides on its own,
  // panel/nav.js _syncBars). Classes go straight on the element (not into the markup), so
  // section patches and refreshes never replay them. The content comes from the side the change
  // went (from-r: a tab or page to the right, from-l: to the left; .far after a swipe), the first
  // draw rises in as before. Reduced motion: none of it.
  _playEnter(root) {
    const dir = this._enterDir || 0;
    const far = this._enterFar;
    this._enterDir = 0;
    this._enterFar = false;
    if (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    const content = root.querySelector("#content");
    if (content) {
      content.classList.remove("tab-enter", "from-r", "from-l", "far");
      void content.offsetWidth; // restart the animation
      if (dir) content.classList.add(dir > 0 ? "from-r" : "from-l", ...(far ? ["far"] : []));
      content.classList.add("tab-enter");
    }
    clearTimeout(this._enterTimer);
    this._enterTimer = setTimeout(
      () => content?.classList.remove("tab-enter", "from-r", "from-l", "far"),
      solMs(400),
    );
    if (this._onTodayPage()) this._swipeNudge();
  }

  // Until the first swipe (pref swipe-hint-seen), the first Up next row nudges right once per app
  // session, 800 ms after Today opens, with the Done colour peeking out (styles.js .swipe.nudge).
  _swipeNudge() {
    if (this._nudged || this._readPref("swipe-hint-seen", "") === "1") return;
    clearTimeout(this._nudgeTimer);
    this._nudgeTimer = setTimeout(() => {
      if (
        !this._onTodayPage() ||
        this._gesture ||
        this._sheet ||
        solReduced() ||
        document.visibilityState !== "visible"
      )
        return;
      const el = this.shadowRoot.querySelector("#content .upnext .swipe:not(.swiped):not(.back)");
      if (!el) return;
      this._nudged = true;
      el.classList.add("nudge");
      setTimeout(() => el.classList.remove("nudge"), solMs(760));
    }, solMs(800));
  }

  // Small counts on the tab bar: what's left to do in Plan, and items to check in Progress.
  _tabBadge(tab) {
    const d = this._data;
    if (!d) return 0;
    // Badges only for things that are late, so they stay worth looking at.
    if (tab === "plan") {
      const overdueHabits = solAppLogic
        .openHabits(d.today)
        .filter(
          (h) => h.occurrence.status === "missed" || solAppLogic.habitTiming(h.habit) === "overdue",
        ).length;
      const overdueTasks = solAppLogic.tasksProblem(d.tasks) ? 0 : (d.tasks.groups.overdue || []).length;
      return overdueHabits + overdueTasks;
    }
    if (tab === "home") return this._attention().critical.length;
    return 0;
  }

  _sec(name) {
    return `<!--sec:${name}-->`;
  }
}

// Copies each module's methods (and getters/setters) onto the panel prototype.
export function mix(target, ...parts) {
  for (const part of parts) {
    for (const name of Object.getOwnPropertyNames(part.prototype)) {
      if (name === "constructor") continue;
      if (Object.prototype.hasOwnProperty.call(target.prototype, name))
        throw new Error(`Sol app: ${name} is defined twice`);
      Object.defineProperty(target.prototype, name, Object.getOwnPropertyDescriptor(part.prototype, name));
    }
  }
}

mix(
  SolAppPanel,
  EventsMethods,
  ActionsMethods,
  TodayMethods,
  RowsMethods,
  HabitsMethods,
  VoiceMethods,
  ChatMethods,
  CalendarMethods,
  TasksMethods,
  PlanMethods,
  GymMethods,
  GymWorkoutMethods,
  GymDaysMethods,
  GymLogMethods,
  GymExplorerMethods,
  GymLiftMethods,
  DeepWorkMethods,
  HomeMethods,
  InsightsMethods,
  FinanceMethods,
  FinanceAnalyticsMethods,
  TravelMethods,
  ManageMethods,
  SheetsMethods,
  PlayerMethods,
  NavMethods,
);
