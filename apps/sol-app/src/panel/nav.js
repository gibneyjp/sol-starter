// Navigation: tab swipes, per-tab scroll memory, pull to refresh, the large title
// that settles into the compact bar, and the sideways swipes on Progress's month and the chat's
// day. Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.
//
// Gestures here follow the motion kit's rules (motion.js): pointer events (touch and pen only, so
// a mouse still selects text), passive listeners, the render lock while live (_gestureStart,
// _gestureAlive, _gestureEnd), transform and opacity only. Nothing starts within 24 px of either
// side edge (Home Assistant's sidebar swipe starts at the left one).
// Reduced motion: no finger-following page or calendar, no spring, no slide; the same release
// rules still switch (instantly). Pull to refresh fades instead of turning and popping.

import { BACK_EDGE_PX, PLAN_PAGES, SUB_PAGES, TABS, esc } from "../constants.js";
import { solAppLogic } from "../logic.js";
import {
  SOL_EASE,
  SolDrag,
  solClamp,
  solMs,
  solProgress,
  solPull,
  solPullY,
  solReduced,
  solRowCommit,
  solRubber,
  solSettleMs,
  solSlowAnim,
  solTabCommit,
  solTabNeighbour,
  solTabOffset,
} from "../motion.js";

const TAB_IDS = TABS.map((t) => t.id);
// Where a tab swipe never starts: rows (their own swipe wins), fields and sliders, anything with
// its own sideways gesture (data-hswipe: the player's card, the grade calendar, the chat thread).
const TAB_SWIPE_SKIP = ".swipe, input, textarea, select, [contenteditable], [data-hswipe], [data-nodrag]";
// Where a page's back swipe never starts: the same, and anything that asks to be left alone
// (data-noswipe). data-nodrag marks an element with a drag of its own (a chart, a reorder grip).
const PAGE_SWIPE_SKIP = `${TAB_SWIPE_SKIP}, [data-noswipe]`;
// What keeps its own sideways drag even in the Back edge zone: fields and sliders.
const EDGE_SKIP = "input, textarea, select, [contenteditable]";
// The pull that refreshes (px past the top) and how long a remembered place counts after a reload.
const PULL_PX = 70;
const SCROLL_KEEP_MS = 10 * 60_000;

export class NavMethods {
  // ---- Scroll: compact title, scroll memory, pull to refresh, title stretch

  // Every scroll of the page. iOS reports a negative scrollTop while the page rubber-bands past
  // the top: that is the pull to refresh and the large title's stretch.
  _onScroll(scroller) {
    const top = scroller.scrollTop;
    // When the page last moved (a finger or momentum): _applyScrollRestore stops a fling still
    // running before it moves the page itself.
    this._scrolledAt = performance.now();
    if (top >= 0) this._saveScroll(top, scroller);
    this._syncScrolled(top);
    this._pullTrack(top);
    this._titleStretch(top);
  }

  // The compact title bar shows once the tab's big title has passed under it (IntersectionObserver
  // in _observeTitle). Before the observer has answered (or without a title) it falls back to 56 px.
  _syncScrolled(top = this.shadowRoot?.querySelector(".scroller")?.scrollTop || 0) {
    const gone = this._titleGone;
    const scrolled = top > 0 && (gone == null ? top > 56 : gone);
    if (this.hasAttribute("scrolled") !== scrolled) this.toggleAttribute("scrolled", scrolled);
  }

  // Watches the current tab's h1 against the compact bar's bottom edge. Called after every render;
  // the h1 node changes whenever its section is redrawn, so it is observed again then (keeping the
  // last answer until the new one comes, so the bar never flickers on a refresh).
  _observeTitle() {
    const root = this.shadowRoot;
    const scroller = root?.querySelector(".scroller");
    const nav = root?.querySelector("#navbar");
    if (!scroller || !nav) return;
    const h1 = root.querySelector("#content h1");
    const barH = nav.offsetHeight;
    const view = `${this._tab}|${this._subView() || ""}`;
    if (h1 === this._titleEl && barH === this._titleBarH) return;
    this._titleIO?.disconnect();
    this._titleIO = null;
    if (view !== this._titleView) this._titleGone = null;
    this._titleView = view;
    this._titleEl = h1;
    this._titleBarH = barH;
    if (!h1 || typeof IntersectionObserver !== "function" || !barH) {
      this._titleGone = null;
      return this._syncScrolled(scroller.scrollTop);
    }
    // The root is the viewport (the bar is fixed to it), shrunk by the bar's height at the top:
    // with the scroller as root, WebKit measured from its content box (below the top padding),
    // so the bar showed about 70 px early. The callback measures against the bar's height (its layout box, not its slide-in transform).
    this._titleIO = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1];
        if (!e || e.target !== this._titleEl) return;
        // Up and away only: a tab swipe moving the title sideways out of view doesn't count.
        this._titleGone = e.boundingClientRect.bottom <= barH + 1; // the bar is fixed at the top
        this._syncScrolled(scroller.scrollTop);
      },
      { rootMargin: `-${barH}px 0px 0px 0px`, threshold: [0, 1] },
    );
    this._titleIO.observe(h1);
  }

  // Pulling down at the top stretches the big title a little (up to 1.06, from its left edge),
  // as on iOS; it settles with the page. Reduced motion: no stretch. In the Plan, Progress and
  // Home headers the small mascot right after the title moves out by what the title grew, so the
  // gap between them stays (at u=1.5 the grown title reached the mascot).
  _titleStretch(top) {
    const h1 = this._titleEl;
    if (!h1?.isConnected || this._isDesktop()) return;
    const s = top < 0 && !solReduced() ? 1 + Math.min(-top, 60) / 1000 : 1;
    const v = s === 1 ? "" : `scale(${s.toFixed(3)})`;
    if (h1.style.transform === v) return;
    h1.style.transformOrigin = "left center";
    h1.style.transform = v;
    const next = h1.nextElementSibling;
    if (next?.classList.contains("mascot"))
      next.style.transform = s === 1 ? "" : `translateX(${(h1.offsetWidth * (s - 1)).toFixed(1)}px)`;
  }

  // The scroller's top padding (the night sky strip adds 34 px); read once per theme.
  _scrollPad(scroller) {
    const dark = this.hasAttribute("dark");
    if (this._padCache?.dark !== dark)
      this._padCache = { dark, pad: parseFloat(getComputedStyle(scroller).paddingTop) || 0 };
    return this._padCache.pad;
  }

  // Scroll memory: each tab (and each Plan page) keeps its place for the session,
  // in memory and in sessionStorage (sol-app:scroll), so a reload of the web view lands there too.
  _scrollMemory() {
    if (!this._tabScroll) {
      this._tabScroll = {};
      try {
        const saved = JSON.parse(sessionStorage.getItem("sol-app:scroll") || "null");
        if (saved && typeof saved === "object") this._tabScroll = saved;
      } catch (_) {
        /* no storage */
      }
    }
    return this._tabScroll;
  }

  _saveScroll(top, scroller) {
    // While a tab change waits for its first draw, the page under it is the old tab's.
    if (this._restoreScroll || !this._tab) return;
    const key = solAppLogic.scrollKey(this._tab, this._subView());
    this._scrollMemory()[key] = { top: Math.round(top), pad: this._scrollPad(scroller), at: Date.now() };
    clearTimeout(this._scrollSaveTimer);
    this._scrollSaveTimer = setTimeout(() => {
      try {
        sessionStorage.setItem("sol-app:scroll", JSON.stringify(this._tabScroll));
      } catch (_) {
        /* private mode */
      }
    }, 300);
  }

  // Called by _render once the new page is drawn (and before its entrance plays). A section link
  // or jump asked for top 0 (the jump then scrolls itself); otherwise the remembered place.
  _applyScrollRestore() {
    const want = this._restoreScroll;
    if (!want) return;
    const root = this.shadowRoot;
    const scroller = root.querySelector(".scroller");
    // After a reload: wait for real content (not the loading placeholders) to restore into.
    if (want.boot && (!this._data || root.querySelector("#content .skeleton"))) return;
    this._restoreScroll = null;
    if (!scroller) return;
    const entry = want.top == null ? this._scrollMemory()[want.key] : null;
    const top =
      want.top ??
      solAppLogic.scrollRestore(entry, {
        pad: this._scrollPad(scroller),
        maxAge: want.boot ? SCROLL_KEEP_MS : Infinity,
        max: scroller.scrollHeight - scroller.clientHeight,
      }) ??
      0;
    if (want.boot && !top) return;
    this._stopFling(scroller);
    scroller.scrollTop = top;
    this._syncScrolled(top);
  }

  // The one scroller carries every tab and page, so a fling on one page was
  // still running when a sub-tab or tab tap drew the next page and set its scrollTop. On iOS the
  // momentum belongs to the scroll view in the UI process; moving scrollTop under it leaves the
  // two out of step, and the page then fights or stops the finger. Hiding the overflow for a
  // moment ends the fling first (the usual WebKit way to stop momentum); it only happens when the
  // page moved in the last second, so a still page is never touched.
  _stopFling(scroller) {
    if (!scroller || performance.now() - (this._scrolledAt || -1e9) > 1000) return;
    clearTimeout(this._flingTimer);
    scroller.style.overflowY = "hidden";
    void scroller.offsetHeight;
    this._flingTimer = setTimeout(() => {
      this._flingTimer = null;
      scroller.style.overflowY = "";
    }, 60);
  }

  // Touch state that a lost touchend or pointerup could leave behind: the
  // pull's finger count and latch, a row's pending swipe and a long-press. Called when the page
  // hides, on touchcancel and on every page change; a live drag is ended by _gestureEnd.
  _resetTouchState() {
    this._pullTouch = 0;
    this._pullLatched = false;
    if (this._pullArmed && !this._pullLoading) {
      this._pullArmed = false;
      const { ptr, label } = this._pullEls();
      ptr?.classList.remove("armed");
      if (label) label.textContent = "Pull to refresh";
    }
    if (this._swipe && !this._gesture) this._swipe = null;
    this._cancelPress?.();
  }

  // ---- Pull to refresh
  //
  // Pulling down at the top brings the small mascot down into the gap with "Pull to refresh". It
  // turns and grows with the pull; at 70 px it pops, ticks (selection haptic) and reads "Release
  // to refresh". Letting go there (touchend) refreshes: the mascot becomes a sticker reading
  // "Refreshing…" in a gap the page holds open above the header (so it covers no button), and
  // spins until the data is in; then it pops away and the page glides back up. Pushing back
  // above 70 px before letting go cancels. A touch device only arms while a finger is down (a
  // fling that overshoots the top never refreshes). Without touch (a mouse or trackpad), the pull
  // refreshes when the page comes back to the top. No toast on success; a failure still says why.
  _watchPull(scroller) {
    scroller.addEventListener(
      "touchstart",
      (event) => {
        this._sawTouch = true;
        this._pullTouch = event.touches?.length || 1;
      },
      { passive: true },
    );
    const end = (cancel) => (event) => {
      this._pullTouch = event.touches?.length || 0;
      if (this._pullTouch) return;
      const go = !cancel && this._pullArmed;
      this._pullLatched = false;
      if (go) this._pullRefresh();
    };
    scroller.addEventListener("touchend", end(false), { passive: true });
    scroller.addEventListener("touchcancel", end(true), { passive: true });
  }

  _pullEls() {
    const ptr = this.shadowRoot?.querySelector(".ptr");
    return {
      ptr,
      inner: ptr?.querySelector(".ptr-in"),
      label: ptr?.querySelector(".ptr-label"),
      mascot: ptr?.querySelector(".mascot"),
    };
  }

  _pullTrack(top) {
    // No pull to refresh on desktop (a trackpad's overscroll is not a pull).
    if (this._isDesktop()) return;
    const { ptr, inner, label, mascot } = this._pullEls();
    if (!ptr || !inner) return;
    const { px, p, armed: past } = solPull(top, PULL_PX);
    const touching = this._pullTouch > 0;
    const armed = past && !this._pullLoading && (touching || !this._sawTouch);
    if (!this._pullLoading) {
      if (px <= 0) {
        if (this._pullShown) {
          this._pullShown = false;
          inner.style.transform = "";
          inner.style.opacity = "";
          if (mascot) mascot.style.transform = "";
        }
      } else {
        this._pullShown = true;
        const nav = this.shadowRoot.querySelector("#navbar");
        const inset = Math.max(0, (parseFloat(nav ? getComputedStyle(nav).paddingTop : "10") || 10) - 10);
        const pad = this._scrollPad(this.shadowRoot.querySelector(".scroller"));
        inner.style.transform = `translate3d(0, ${solPullY(px, inset, pad).toFixed(1)}px, 0)`;
        inner.style.opacity = solClamp((px - 16) / 24, 0, 1).toFixed(2);
        if (mascot)
          mascot.style.transform = solReduced()
            ? ""
            : `rotate(${Math.round(p * 220)}deg) scale(${(0.6 + 0.4 * Math.min(p, 1)).toFixed(3)})`;
      }
    }
    if (armed !== Boolean(this._pullArmed)) {
      this._pullArmed = armed;
      ptr.classList.toggle("armed", armed);
      if (label) label.textContent = armed ? "Release to refresh" : "Pull to refresh";
      this._haptic("selection");
      // Pushed back above the line with the finger still down: cancelled.
      if (armed) this._pullLatched = true;
      else if (touching) this._pullLatched = false;
    }
    // No touchend came (a mouse, or WebKit dropped it during the rubber band): the page coming
    // back to the top after an armed pull is the release.
    if (top >= 0 && this._pullLatched && !touching) {
      this._pullLatched = false;
      this._pullRefresh();
    }
  }

  async _pullRefresh() {
    if (this._pullLoading) return;
    const { ptr, inner, label, mascot } = this._pullEls();
    this._pullLoading = true;
    this._pullArmed = false;
    // A pull to refresh is a new visit: the critical banner's place is decided again.
    this._attnVisit = null;
    this._bellVisit = null;
    // The page holds the gap open under the sticker while it shows (styles.js .ptr-hold), so the
    // sticker never covers the header's buttons.
    this.shadowRoot.querySelector(".scroller")?.classList.add("ptr-hold");
    if (ptr) {
      ptr.classList.remove("armed", "done");
      ptr.classList.add("loading");
      inner.style.transform = "";
      inner.style.opacity = "";
      if (mascot) mascot.style.transform = "";
      if (label) label.textContent = "Refreshing…";
    }
    // Shown long enough to read, even when the answer is instant. Never held open for good: a
    // refresh that throws or hangs still lets the page go after 25 s (the hold also adds to the
    // page's bottom padding, styles.js, so nothing is hidden under the bars meanwhile).
    const refresh = Promise.resolve()
      .then(() => this._refreshNow())
      .catch((e) => console.error("Sol app: refresh failed", e));
    await Promise.all([
      Promise.race([refresh, new Promise((r) => setTimeout(r, 25_000))]),
      new Promise((r) => setTimeout(r, solMs(500))),
    ]);
    const { ptr: p2, label: l2 } = this._pullEls();
    p2?.classList.add("done");
    // The sticker pops away first (ptr-out, 180 ms), then the page glides back up: together, the
    // shrinking sticker passed over the header's date or title. Reduced motion: at once.
    if (!solReduced()) await new Promise((r) => setTimeout(r, solMs(180)));
    this.shadowRoot?.querySelector(".scroller")?.classList.remove("ptr-hold");
    setTimeout(
      () => {
        this._pullLoading = false;
        this._pullShown = true;
        p2?.classList.remove("loading", "done");
        if (l2) l2.textContent = "Pull to refresh";
        this._pullTrack(this.shadowRoot.querySelector(".scroller")?.scrollTop || 0);
      },
      solReduced() ? 0 : solMs(200),
    );
  }

  // ---- Tab swipe
  //
  // Dragging sideways on a tab's page moves it with the finger (0.85x) and lights the tab it leads
  // to in the tab bar (.peek, --peek 0 to 1); at the ends (Today going right, Home going left) it
  // only rubber-bands. Past a third of the width or on a flick the page slides off and the next tab
  // slides in from that side; otherwise it springs back. Plan's wake page: a right swipe goes back
  // to Plan (as iOS back). Never starts from the side edges, on a row, a field, a slider, inside
  // anything that scrolls sideways and can, or anything with its own sideways swipe (data-hswipe),
  // or while a sheet is open or another gesture is live. Locks horizontal after 12 px at 1.6:1
  // (rows lock sooner, at 10 px and 1.5:1, so on a row the row wins); vertical or diagonal first is
  // a scroll and gives up. Sends nothing to Home Assistant. Render lock kind "tab".
  _watchTabSwipe() {
    const root = this.shadowRoot;
    const scroller = root.querySelector(".scroller");
    const content = root.querySelector("#content");
    let g = null;
    const scrollsX = (el) => {
      for (let n = el; n && n !== content && n !== scroller; n = n.parentElement) {
        if (n.scrollWidth > n.clientWidth + 1 && /^(auto|scroll)$/.test(getComputedStyle(n).overflowX))
          return true;
      }
      return false;
    };
    scroller.addEventListener(
      "pointerdown",
      (event) => {
        g = null;
        if (
          event.button > 0 ||
          event.isPrimary === false ||
          event.pointerType === "mouse" ||
          this._isDesktop()
        )
          return;
        const w = scroller.clientWidth || innerWidth;
        if (event.clientX < 24 || event.clientX > w - 24) return;
        if (this._sheet || this._gesture || this._tabSwitching) return;
        const t = event.target;
        if (!content.contains(t)) return;
        // In the Back edge zone of a page with a Back the swipe is Back, over a row too (_backEdge).
        const edge = this._backEdge(event);
        if (!edge && (t.closest?.(TAB_SWIPE_SKIP) || scrollsX(t))) return;
        g = {
          edge,
          pid: event.pointerId,
          drag: new SolDrag(event.clientX, event.clientY, { slop: 12, ratio: 1.6 }),
          live: false,
          w,
          x: 0,
          shown: 0,
          target: null,
          peek: null,
          armed: false,
        };
      },
      { passive: true },
    );
    scroller.addEventListener(
      "pointermove",
      (event) => {
        if (!g || (g.pid != null && event.pointerId != null && event.pointerId !== g.pid)) return;
        const axis = g.drag.move(event.clientX, event.clientY);
        if (!axis) return;
        if (axis !== "x") return void (g = null);
        // From the edge zone only Back: a leftward drag there is nothing.
        if (!g.live && g.edge && g.drag.dx < 0) return void (g = null);
        if (!g.live) {
          // A Home tile's long-press may have started its hold: a sideways drag ends it.
          if (this._gesture?.kind === "hold") this._cancelPress();
          if (this._gesture || this._sheet) return void (g = null);
          g.live = true;
          // Ended from outside (cancel, hidden page, watchdog, disconnect): the page springs back,
          // its inline transform and opacity and the tab bar's .peek go.
          const s = g;
          this._gestureStart("tab", {
            el: content,
            pid: s.pid,
            reset: () => {
              if (g === s) g = null;
              this._tabSwipeBack(s, content);
            },
          });
          // A tab entrance still playing would override the inline transform: stop it.
          content.classList.remove("tab-enter", "from-l", "from-r", "far", "content-in");
          for (const a of content.getAnimations?.() || []) a.cancel();
        }
        this._gestureAlive();
        this._tabSwipeMove(g, content);
      },
      { passive: true },
    );
    const up = (cancel) => (event) => {
      const s = g;
      if (!s || (s.pid != null && event?.pointerId != null && event.pointerId !== s.pid)) return;
      g = null;
      if (!s.live) return;
      this._gestureEnd("tab");
      // The click that follows a drag must not press what is under the finger.
      this._swallowClick = true;
      setTimeout(() => (this._swallowClick = false), 400);
      const v = s.drag.vx();
      if (!cancel && s.target && solTabCommit(s.x, v, s.w)) this._tabSwipeCommit(s, v, content);
      else this._tabSwipeBack(s, content);
    };
    scroller.addEventListener("pointerup", up(false), { passive: true });
    scroller.addEventListener("pointercancel", up(true), { passive: true });
  }

  // Where a drag of `dx` leads from the page on screen: a tab id, "back" from a page reached by a
  // back button (right only: any page under a dashboard), or null at an end.
  // Every page under a dashboard is a back page (_onBackPage), so a right swipe is Back on all of
  // them. A left swipe still leads to the next tab from a page that has
  // a sub-tab (as it always did on Plan and Progress); from one without (Plan's Today and wake
  // pages) it leads nowhere, as before.
  _tabSwipeTarget(dx) {
    if (this._onBackPage())
      return dx > 0
        ? "back"
        : this._subPages().some((p) => p.id === this._subView())
          ? solTabNeighbour(TAB_IDS, this._tab, dx)
          : null;
    return solTabNeighbour(TAB_IDS, this._tab, dx);
  }

  // A page under a tab's dashboard: every page of Plan and Progress but the dashboard. Each has
  // the same Back, in the same place (_tabNav), the compact bar's arrow (_syncNavBack) and a
  // right swipe (_swipeBack).
  _onBackPage() {
    const v = this._subView();
    return v != null && v !== "dash";
  }

  // THE BACK EDGE ZONE, the one place that decides it. A touch that lands within
  // BACK_EDGE_PX of the left edge of a page that has a Back (a page overlay on the phone, or a
  // tab page with the shell's Back row and no sheet over it) starts Back's swipe and nothing
  // else: rows (events.js), the player's card (player.js), the month and chat-day swipes and the
  // lift chart ask here and stand aside; the tab and page swipes ask here and skip their row and
  // card exclusions. Fields and sliders keep their own drag. The outer 24 px stay Home
  // Assistant's (the swipes never start there). Further in, a row keeps its own swipe.
  _backEdge(event) {
    if (!event || event.pointerType === "mouse" || event.button > 0 || this._isDesktop()) return false;
    const t = event.target;
    if (t?.closest?.(EDGE_SKIP)) return false;
    let left;
    if (this._sheet) {
      if (!this._isPage()) return false;
      const sheet = this.shadowRoot?.querySelector(
        "#sheet .scrim:not(.closing):not(.flinging) > .sheet[data-page]",
      );
      if (!sheet || !sheet.contains(t)) return false;
      left = sheet.getBoundingClientRect().left;
    } else {
      if (!this._onBackPage()) return false;
      const content = this.shadowRoot?.querySelector("#content");
      if (!content || !content.contains(t)) return false;
      left = this.shadowRoot.querySelector(".scroller")?.getBoundingClientRect().left || 0;
    }
    return event.clientX - left < BACK_EDGE_PX;
  }

  // TAB PAGES, ONE HEADER. What the page on screen declares for its header, or
  // null on a dashboard and on Home:
  //   { tab, view, back, act, data, title, action }
  //   back    the word after the chevron: the tab's name ("Plan"), or where the wake page was
  //           opened from. A section may name another with its hook.
  //   act, data   what Back's button carries (data-act, data-*): "plan-back" or "tab-back".
  //   title   the compact bar's title for the page.
  //   action  the page's ONE header button, or null: { label, act, data?, icon?, aria?,
  //           primary?, disabled? }, drawn at the right of the Back row.
  // A section declares its part with a method named after its tab, which the shell calls with the
  // view's id: _planPageHead(view), _progressPageHead(view), returning
  // { back?, title?, action? } or nothing.
  _tabPage(tab = this._tab) {
    const view = this._subView(tab);
    if (view == null || view === "dash") return null;
    let own = null;
    try {
      own = this[`_${tab}PageHead`]?.(view) || null;
    } catch (error) {
      console.error("Sol app: a tab page's header hook failed", error);
    }
    const name = TABS.find((t) => t.id === tab)?.label || "Back";
    let back = name;
    let act = "tab-back";
    const data = {};
    let title = SUB_PAGES[tab]?.find((p) => p.id === view)?.label || null;
    if (tab === "plan") {
      act = "plan-back";
      if (view === "wake") {
        back =
          this._wakeFrom === "today"
            ? "Today"
            : PLAN_PAGES.find((p) => p.id === this._wakeFrom)?.label || "Plan";
        title = "Wake schedule";
      } else if (view === "today") title = "Today";
    }
    const ret = this._tabReturnHere();
    if (ret) back = ret.label;
    return {
      tab,
      view,
      back: ret ? back : own?.back || back,
      act,
      data,
      title: own?.title || title || name,
      action: own?.action || null,
    };
  }

  // The Back row of a tab page, drawn by _topbar above every header's title row: Back at the
  // left, which names where it goes, and the page's one action at the right. 44 px tall, always
  // the same place (styles.js .tb-nav). Empty on a dashboard and on Home.
  _tabNav() {
    const p = this._tabPage();
    if (!p) return "";
    const attrs = (o) =>
      Object.entries(o || {})
        .map(([k, v]) => ` data-${esc(k)}="${esc(v)}"`)
        .join("");
    const a = p.action;
    const action = a
      ? `<button class="btn small pg-act tb-act${a.primary === false ? "" : " primary"}" data-act="${esc(a.act)}"${attrs(a.data)}${a.aria ? ` aria-label="${esc(a.aria)}"` : ""}${a.disabled ? " disabled" : ""}>${a.icon ? `<ha-icon icon="${esc(a.icon)}" aria-hidden="true"></ha-icon>` : ""}<span>${esc(a.label || "")}</span></button>`
      : "";
    return `<div class="tb-nav"><button class="pg-back tb-back" data-act="${p.act}"${attrs(p.data)} aria-label="Back to ${esc(p.back)}"><ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon><span>${esc(p.back)}</span></button>${action}</div>`;
  }

  // The back button of the page on screen, for the compact bar's copy of it (_syncNavBack): the
  // same data-act as the in-page button, so a tap does exactly what that one
  // does, and the page it goes back to. Null on a page without one.
  _backTarget() {
    const p = this._tabPage();
    return p ? { act: p.act, ...p.data, label: p.back } : null;
  }

  // The compact bar's back button: on a page with a back button (Plan's Today and wake
  // pages, say) the in-page "‹ Plan" scrolls away with the page, so the compact bar
  // that slides in carries a copy at its left. It sits in the bar's left padding (absolute, 48 px
  // wide, at least 44 px tall), so the centred title never moves when it appears; it is shown and
  // takes taps only while the bar is shown (host attributes scrolled and back-page, styles.js). It
  // goes through the panel's click handlers like any control, so the tap guard (_ghostClick,
  // _swapClick) covers it. Called after every render.
  _syncNavBack() {
    const btn = this.shadowRoot?.querySelector("#navback");
    if (!btn) return;
    const b = this._backTarget();
    if (this.hasAttribute("back-page") !== Boolean(b)) this.toggleAttribute("back-page", Boolean(b));
    if (!b) return;
    if (btn.dataset.act !== b.act) btn.dataset.act = b.act;
    const label = `Back to ${b.label}`;
    if (btn.getAttribute("aria-label") !== label) btn.setAttribute("aria-label", label);
  }

  // A tab page opened from a sheet (Plan the week's Wake and Tasks rows): the
  // sheet closes and the page opens. When the sheet lay over a page (Week in review), the tab
  // page's Back names that page and goes back to it, on the tab it was over, for this visit only
  // (_tabReturn; a later visit of the same page has its usual Back).
  _goFromSheet(tab, view) {
    const under = this._pageUnder();
    const from = [this._tab, this._subView(this._tab)];
    this._tabReturn = null;
    this._closeSheet();
    this._setTab(tab, view);
    if (under)
      this._tabReturn = {
        tab: this._tab,
        view: this._subView(),
        seq: this._visitSeq,
        from,
        sheet: under,
        label: under.page?.title || "Back",
      };
  }

  // The return above, when it applies to the page on screen now.
  _tabReturnHere() {
    const r = this._tabReturn;
    return r && !this._sheet && r.tab === this._tab && r.view === this._subView() && r.seq === this._visitSeq
      ? r
      : null;
  }

  // Back from such a page, as its back button does (a right swipe, "plan-back", "tab-back").
  _swipeBack(opts = {}) {
    if (!this._onBackPage()) return false;
    const ret = this._tabReturnHere();
    if (ret) {
      this._tabReturn = null;
      this._setTab(ret.from[0], ret.from[1]);
      this._openSheet(ret.sheet);
      return true;
    }
    if (this._tab === "progress") return this._progressGo("dash", opts);
    if (this._planView === "wake" || this._planView === "today") return this._leaveWake(opts);
    return this._planGo("dash", opts);
  }

  // TITLES NEVER CUT MID-WORD. The big title in the one-row screen headers
  // (.plan-head, .progress-head, .home-head) gives way to the round buttons beside it (it can
  // shrink to nothing, styles-plan.js), which at 320 px or with large text can cut a long title. After every draw (and a resize, and the fonts arriving) a title that does not fit
  // is drawn smaller, just enough to fit, down to 15 px; nothing else in the row moves (the title
  // only gets narrower). A title still too long at 15 px ends at its last whole word with "…";
  // the full title stays its accessible name. Same title, same size on every draw of a page.
  _fitTitles() {
    const root = this.shadowRoot;
    if (!root) return;
    for (const h of root.querySelectorAll("#content :is(.plan-head, .progress-head, .home-head) > h1")) {
      const full = h.dataset.full || h.textContent;
      if (h.style.fontSize) h.style.fontSize = "";
      if (h.dataset.full && h.textContent !== full) h.textContent = full;
      if (h.scrollWidth <= h.clientWidth + 1 || !h.clientWidth) continue;
      const base = parseFloat(getComputedStyle(h).fontSize) || 30;
      let size = base;
      for (let k = 0; k < 3 && h.scrollWidth > h.clientWidth + 1 && size > 15; k++) {
        size = Math.max(15, Math.floor(size * (h.clientWidth / h.scrollWidth) * 4) / 4);
        h.style.fontSize = `${size}px`;
      }
      if (h.scrollWidth <= h.clientWidth + 1) continue;
      // Still too long: whole words only, then the ellipsis.
      const words = full.split(/\s+/);
      h.dataset.full = full;
      if (!h.hasAttribute("aria-label")) h.setAttribute("aria-label", full);
      while (words.length > 1 && h.scrollWidth > h.clientWidth + 1) {
        words.pop();
        h.textContent = `${words.join(" ")}…`;
      }
    }
  }

  // A tab's name as its button says it ("Plan"): where a page opened from it goes back to.
  _tabName(tab = this._tab) {
    return TABS.find((t) => t.id === tab)?.label || "Back";
  }

  _tabSwipeMove(g, content) {
    const x = g.drag.tx;
    g.x = x;
    const target = this._tabSwipeTarget(x);
    g.shown = solReduced() ? 0 : solTabOffset(x, Boolean(target));
    content.style.transform = g.shown ? `translate3d(${g.shown.toFixed(1)}px, 0, 0)` : "";
    content.style.opacity = g.shown ? (1 - 0.25 * Math.min(1, Math.abs(g.shown) / g.w)).toFixed(3) : "";
    // The tab it leads to lights up in the tab bar (not for a page's back: its tab is lit).
    const peekId = target && target !== "back" ? target : null;
    if (peekId !== g.target || !g.peek) {
      g.peek?.classList.remove("peek");
      g.peek?.style.removeProperty("--peek");
      g.peek = peekId ? this.shadowRoot.querySelector(`#tabs .tab[data-tab="${peekId}"]`) : null;
      g.peek?.classList.add("peek");
    }
    g.target = target;
    g.peek?.style.setProperty("--peek", solProgress(x, g.w / 3).toFixed(3));
    // The tab bar's pill follows the finger toward that tab, in proportion to the page.
    this._tabPillDrag(peekId, peekId ? Math.min(1, Math.abs(g.shown) / g.w) : 0);
    const armed = Boolean(target) && Math.abs(x) >= g.w / 3;
    if (armed !== g.armed) {
      g.armed = armed;
      this._haptic("selection");
    }
  }

  _tabSwipeClearPeek(g) {
    g.peek?.classList.remove("peek");
    g.peek?.style.removeProperty("--peek");
    // The pill settles: back on the current tab, or on the new one once it is drawn.
    this._tabPillDrag(null, 0);
  }

  // Not far enough: the page springs back (320 ms, --sol-ease-spring) and the tab bar settles.
  _tabSwipeBack(g, content) {
    this._tabSwipeClearPeek(g);
    const from = g.shown;
    const op = content.style.opacity || "1";
    content.style.transform = "";
    content.style.opacity = "";
    if (!from || solReduced()) return;
    solSlowAnim(
      content.animate?.(
        [
          { transform: `translate3d(${from}px, 0, 0)`, opacity: op },
          { transform: "translate3d(0, 0, 0)", opacity: 1 },
        ],
        { duration: 320, easing: SOL_EASE.spring },
      ),
    );
  }

  // Far enough or a flick: the page carries on off the side and fades (about 120 ms, at the
  // finger's speed), then the next tab draws and slides in from that side (_playEnter, .far).
  _tabSwipeCommit(g, v, content) {
    this._haptic("selection");
    this._tabSwitching = true;
    // The pill goes straight on to the new tab in one move, while the page leaves.
    if (g.target !== "back") this._tabPillTo(g.target);
    const dir = g.x < 0 ? 1 : -1; // finger to the left: the tab to the right
    const finish = (anim) => {
      this._tabSwitching = false;
      content.style.transform = "";
      content.style.opacity = "";
      this._tabSwipeClearPeek(g);
      if (g.target === "back") this._swipeBack();
      else this._setTab(g.target, null, { dir, far: true });
      // Deferred if a new touch already owns something on the old page (V-1, index.js _render):
      // the next tab draws and slides in when that touch ends.
      this._render();
      anim?.cancel();
    };
    if (solReduced() || !content.animate) return finish(null);
    const to = Math.sign(g.x) * Math.max(Math.abs(g.shown) + 40, g.w * 0.3);
    const ms = Math.round(solSettleMs(to - g.shown, v, 90, 160));
    const anim = solSlowAnim(
      content.animate(
        [
          { transform: `translate3d(${g.shown}px, 0, 0)`, opacity: content.style.opacity || 1 },
          { transform: `translate3d(${to}px, 0, 0)`, opacity: 0 },
        ],
        { duration: ms, easing: SOL_EASE.in, fill: "forwards" },
      ),
    );
    setTimeout(() => finish(anim), solMs(ms));
  }

  // ---- Page back swipe
  //
  // On a page (a sheet with `page`, panel/index.js "Pages"; phone layout only) a right swipe is
  // Back: the page follows the finger (0.85x) and, past a third of the width or on a flick, does
  // exactly what its Back does (_pageBack: one level, asking first about unsaved typing);
  // otherwise it springs back. A page that closes is carried off to the right from where the
  // finger left it (_sheetFling with x, read by _patchSheet); a view change inside the page draws
  // the view gone back to in place. A leftward drag is nothing. Same rules as the tab swipe: 12 px
  // at 1.6:1, never from the 24 px at either edge, a row, a field, a slider, something that
  // scrolls sideways and can, or anything with a sideways gesture of its own (PAGE_SWIPE_SKIP, or
  // a lock another recogniser took at pointerdown); vertical or diagonal first is a scroll and
  // gives up. Sends nothing to Home Assistant by itself. Render lock kind "page"; its reset puts
  // the page back. Reduced motion: the page stays put and Back runs on release.
  _watchPageSwipe() {
    const root = this.shadowRoot;
    const host = root.querySelector("#sheet");
    let g = null;
    const scrollsX = (el, stop) => {
      for (let n = el; n && n !== stop; n = n.parentElement) {
        if (n.scrollWidth > n.clientWidth + 1 && /^(auto|scroll)$/.test(getComputedStyle(n).overflowX))
          return true;
      }
      return false;
    };
    // The page back where it belongs, as if the finger had lifted without acting.
    const home = (s, spring) => {
      s.sheet.classList.toggle("dragging", !spring);
      s.sheet.style.transform = "";
      s.scrim.classList.remove("pg-solid");
      if (!spring) requestAnimationFrame(() => s.sheet.classList.remove("dragging"));
    };
    host.addEventListener(
      "pointerdown",
      (event) => {
        g = null;
        if (
          event.button > 0 ||
          event.isPrimary === false ||
          event.pointerType === "mouse" ||
          !this._isPage() ||
          this._gesture
        )
          return;
        // Not while it is still arriving (its entrance would fight the drag).
        if (performance.now() - (this._sheetShownAt || 0) < 360) return;
        const sheet = host.querySelector(".scrim:not(.closing):not(.flinging) > .sheet[data-page]");
        const t = event.target;
        if (!sheet || !sheet.contains(t)) return;
        const box = sheet.getBoundingClientRect();
        if (event.clientX < box.left + 24 || event.clientX > box.right - 24) return;
        // In the Back edge zone the swipe is Back, over a row, the player's card or a chart too.
        if (!this._backEdge(event) && (t.closest?.(PAGE_SWIPE_SKIP) || scrollsX(t, sheet))) return;
        g = {
          ref: this._sheet,
          sheet,
          scrim: sheet.parentElement,
          pid: event.pointerId,
          drag: new SolDrag(event.clientX, event.clientY, { slop: 12, ratio: 1.6 }),
          live: false,
          w: box.width || innerWidth,
          x: 0,
          shown: 0,
          armed: false,
        };
      },
      { passive: true },
    );
    host.addEventListener(
      "pointermove",
      (event) => {
        if (!g || (g.pid != null && event.pointerId != null && event.pointerId !== g.pid)) return;
        const axis = g.drag.move(event.clientX, event.clientY);
        if (!axis) return;
        if (axis !== "x") return void (g = null);
        if (!g.live) {
          // Leftward is nothing here. A lock already held belongs to what is under the finger (a
          // row, a chart, a step card): theirs.
          if (this._gesture?.kind === "hold") this._cancelPress();
          if (g.drag.dx < 0 || this._gesture || this._sheet !== g.ref || !this._isPage())
            return void (g = null);
          g.live = true;
          const s = g;
          // Ended from outside (cancel, hidden page, watchdog, disconnect): the page goes back.
          this._gestureStart("page", {
            el: s.sheet,
            pid: s.pid,
            reset: () => {
              if (g === s) g = null;
              home(s, true);
            },
          });
          s.sheet.classList.add("dragging");
          // Back inside the page leads to another view of it, not to the screen underneath: that
          // screen is not shown behind the moving page.
          if (typeof s.ref.page?.onBack === "function") s.scrim.classList.add("pg-solid");
        }
        this._gestureAlive();
        const x = Math.max(0, g.drag.tx);
        g.x = x;
        g.shown = solReduced() ? 0 : solTabOffset(x, true);
        g.sheet.style.transform = g.shown ? `translate3d(${g.shown.toFixed(1)}px, 0, 0)` : "";
        const armed = x >= g.w / 3;
        if (armed !== g.armed) {
          g.armed = armed;
          this._haptic("selection");
        }
      },
      { passive: true },
    );
    const up = (cancel) => (event) => {
      const s = g;
      if (!s || (s.pid != null && event?.pointerId != null && event.pointerId !== s.pid)) return;
      g = null;
      if (!s.live) return;
      this._gestureEnd("page");
      // The click that follows a drag must not press what is under the finger.
      this._swallowClick = true;
      setTimeout(() => (this._swallowClick = false), 400);
      const v = s.drag.vx();
      if (cancel || this._sheet !== s.ref || !solTabCommit(s.x, v, s.w)) return home(s, true);
      this._haptic("selection");
      // If Back closes the page it leaves from here, at the finger's speed.
      this._sheetFling = solReduced()
        ? null
        : {
            x: true,
            from: Math.round(s.shown),
            h: Math.round(s.w),
            ms: Math.round(solSettleMs(s.w - s.shown, v, 120, 240)),
          };
      const did = this._pageBack();
      if (!this._sheet) return void s.scrim.classList.remove("pg-solid");
      // Still open: it asked about unsaved typing (the page springs back), or it went back one
      // view, which is drawn now in the page's place (deferred if a new touch already owns
      // something, index.js _render).
      this._sheetFling = null;
      if (did !== "back") return home(s, true);
      this._render();
      home(s, false);
    };
    host.addEventListener("pointerup", up(false), { passive: true });
    host.addEventListener("pointercancel", up(true), { passive: true });
  }

  // ---- Month and chat day swipes
  //
  // The grade calendar (data-hswipe="month") and the chat thread (data-hswipe="chatday") follow
  // the finger at half speed; past 60 px or on a flick they do exactly what their arrows do
  // (_shiftMonth(±1), _chatStep(±1)): finger to the left is the next month or the later day. The
  // way an arrow is disabled (this month, today) only rubber-bands (under 40 px). The calendar
  // slides out and the new month slides in from the side it came from; the chat keeps its own day
  // swap. Render lock kinds "month" and "chatday".
  _watchHSwipe() {
    const root = this.shadowRoot;
    let g = null;
    root.addEventListener(
      "pointerdown",
      (event) => {
        g = null;
        const el = event.target.closest?.('[data-hswipe="month"], [data-hswipe="chatday"]');
        if (
          !el ||
          event.button > 0 ||
          event.isPrimary === false ||
          event.pointerType === "mouse" ||
          this._gesture
        )
          return;
        if (
          event.clientX < 24 ||
          event.clientX > innerWidth - 24 ||
          event.target.closest("input, textarea, select")
        )
          return;
        // The Back edge zone of a page with a Back belongs to Back (_backEdge).
        if (this._backEdge(event)) return;
        const s = (g = {
          el,
          kind: el.dataset.hswipe,
          pid: event.pointerId,
          drag: new SolDrag(event.clientX, event.clientY, { slop: 10, ratio: 1.2 }),
          live: false,
          x: 0,
          shown: 0,
          allowed: false,
        });
        // The lock is taken now, before the drag is decided (V-2), as rows do: a refresh landing
        // in the first 10 px can't replace the calendar or the thread under the finger. A tap or
        // a scroll gives it back at once. Ended from outside: the element goes back.
        this._gestureStart(s.kind, {
          el,
          pid: s.pid,
          held: true,
          reset: () => {
            if (g === s) g = null;
            s.el.style.transform = "";
          },
        });
      },
      { passive: true },
    );
    root.addEventListener(
      "pointermove",
      (event) => {
        if (!g || (g.pid != null && event.pointerId != null && event.pointerId !== g.pid)) return;
        const axis = g.drag.move(event.clientX, event.clientY);
        if (!axis) return;
        if (axis !== "x") {
          const s = g;
          g = null;
          return void this._gestureEnd(s.kind);
        }
        if (!g.live) {
          g.live = true;
          this._gestureLive(g.kind);
          for (const a of g.el.getAnimations?.() || []) a.cancel();
        }
        this._gestureAlive();
        const x = g.drag.tx;
        g.x = x;
        g.allowed = Boolean(x) && this._hswipeAllowed(g, x < 0 ? 1 : -1);
        g.shown = solReduced() ? 0 : g.allowed ? 0.5 * x : solRubber(x, 40);
        g.el.style.transform = g.shown ? `translate3d(${g.shown.toFixed(1)}px, 0, 0)` : "";
      },
      { passive: true },
    );
    const up = (cancel) => (event) => {
      const s = g;
      if (!s || (s.pid != null && event?.pointerId != null && event.pointerId !== s.pid)) return;
      g = null;
      this._gestureEnd(s.kind);
      if (!s.live) return;
      this._swallowClick = true;
      setTimeout(() => (this._swallowClick = false), 400);
      const go =
        !cancel && solRowCommit(s.x, s.drag.vx(), s.allowed, { threshold: 60, flickV: 0.45, flickMin: 30 });
      const dir = s.x < 0 ? 1 : -1;
      if (go) {
        this._haptic("selection");
        if (s.kind === "month") return void this._monthSwipeCommit(s, dir);
        s.el.style.transform = ""; // the chat's own day swap (chat-swap-l / -r) takes it from here
        return void this._chatStep(dir);
      }
      const from = s.shown;
      s.el.style.transform = "";
      if (from && !solReduced())
        solSlowAnim(
          s.el.animate?.(
            [{ transform: `translate3d(${from}px, 0, 0)` }, { transform: "translate3d(0, 0, 0)" }],
            { duration: 320, easing: SOL_EASE.spring },
          ),
        );
    };
    root.addEventListener("pointerup", up(false), { passive: true });
    root.addEventListener("pointercancel", up(true), { passive: true });
  }

  // A direction is allowed when its arrow is: next month only before this month, a later chat day
  // only before today.
  _hswipeAllowed(g, dir) {
    const btn =
      g.kind === "month"
        ? g.el.closest(".fold")?.querySelector(`[data-act="month-nav"][data-dir="${dir}"]`)
        : this.shadowRoot.querySelector(`#sheet .chat-head [data-act="chat-day"][data-dir="${dir}"]`);
    return Boolean(btn && !btn.disabled);
  }

  async _monthSwipeCommit(g, dir) {
    const reduced = solReduced();
    const sign = -dir; // finger to the left (next month): out to the left, in from the right
    if (!reduced && g.el.animate) {
      solSlowAnim(
        g.el.animate(
          [
            { transform: `translate3d(${g.shown}px, 0, 0)`, opacity: 1 },
            { transform: `translate3d(${sign * 48}px, 0, 0)`, opacity: 0.2 },
          ],
          { duration: 140, easing: SOL_EASE.in, fill: "forwards" },
        ),
      );
    }
    g.el.style.transform = "";
    await this._shiftMonth(dir);
    // A new touch already holds the calendar: the new month draws when it lets go, no slide-in.
    if (!this._render()) return;
    const cal = this.shadowRoot.querySelector('[data-hswipe="month"]');
    if (!cal) return;
    for (const a of cal.getAnimations?.() || []) a.cancel();
    if (!reduced)
      solSlowAnim(
        cal.animate?.(
          [
            { transform: `translate3d(${-sign * 24}px, 0, 0)`, opacity: 0 },
            { transform: "translate3d(0, 0, 0)", opacity: 1 },
          ],
          { duration: 200, easing: SOL_EASE.out },
        ),
      );
  }

  // ---- Tab bar pill and the sub-bar (Progress too)
  //
  // The main bar's selection is one sticker pill (.tabpill) that slides from tab to tab: a
  // transform on one element, 260 ms on --sol-ease-spring (styles.js), with the icon and label
  // taking their selected colours as it arrives. During a tab swipe it follows the finger
  // (_tabPillDrag) and settles on release. The sub-bar (#subbar, inside the tab bar so it always
  // sits right on top of it) serves whichever tab has pages (SUB_PAGES: Plan's Routines, Habits,
  // Tasks, Gym; Progress's Grades, Food, Week, Gym). It slides up while such a tab is shown and
  // down when another is; going straight from Plan to Progress it stays up and its tabs change.
  // Its own pill marks the open page and is hidden on the dashboard. Pills are placed from layout
  // offsets (a pressed tab's scale never moves them). They move with motion only when the
  // selection changes; the first paint, a rotation, a text-size or theme change place them where
  // they belong without motion, and reduced motion never animates them.

  // The page shown on tab `tab` ("dash", a page id, Plan's "today" or "wake"), or null
  // for a tab that is one page (Manage, Home).
  _subView(tab = this._tab) {
    if (tab === "plan") return this._planView || "dash";
    if (tab === "progress") return this._progressView || "dash";
    return null;
  }

  // Moves to page `id` of Plan or Progress (a sub-tab, a dashboard row, a link).
  _subGo(tab, id, opts = {}) {
    return tab === "progress" ? this._progressGo(id, opts) : this._planGo(id, opts);
  }

  // The pages on `tab`'s sub-bar: SUB_PAGES without the ones travel mode hides.
  _subPages(tab = this._tab) {
    const travel = this._tvOn?.() ?? false;
    return (SUB_PAGES[tab] || []).filter((p) => !solAppLogic.travelHides(tab, p.id, travel));
  }

  // The sub-bar's tabs for `tab` (Plan when the tab has no pages, so the bar is never empty). Plan
  // keeps its own (data-act="plan-sub" data-plan); Progress's are data-act="progress-sub"
  // data-progress. Every button carries data-sub, which the pill and the sync use. data-pages
  // names the tabs it was built with, so a visit with another set rebuilds it (_syncBars).
  _subBarMarkup(tab = this._tab) {
    const t = SUB_PAGES[tab] ? tab : "plan";
    const label = TABS.find((x) => x.id === t)?.label || "Plan";
    const pages = this._subPages(t);
    const tabs = pages
      .map(
        (p) =>
          `<button class="subtab" role="tab" data-act="${t}-sub" data-${t}="${p.id}" data-sub="${p.id}" aria-selected="false"><span class="sl">${p.label}</span></button>`,
      )
      .join("");
    return `<div class="seg" role="tablist" aria-label="${label} pages" data-for="${t}" data-pages="${pages.map((p) => p.id).join(" ")}"><span class="subpill" aria-hidden="true"></span>${tabs}</div>`;
  }

  // After every render: the sub-bar shown or hidden (host attribute sub-bar), built for the tab
  // on screen, its selected tab and spoken counts, and both pills.
  // Whether the sub-bar is up: on a tab with pages, except Plan's Today page on the phone (the
  // bar would cost room near Up next). The wake
  // page keeps it. On the desktop rail the pages always stay listed under Plan.
  _subBarOn(tab = this._tab) {
    return Boolean(SUB_PAGES[tab]) && !(tab === "plan" && this._planView === "today" && !this._isDesktop());
  }

  // The host's sub-bar attribute alone (the scroller's bottom padding follows it), set before a
  // new page's scroll is restored so the restore measures the page with its own padding.
  _syncSubBarAttr() {
    const on = this._subBarOn();
    if (this.hasAttribute("sub-bar") !== on) this.toggleAttribute("sub-bar", on);
  }

  _syncBars() {
    const root = this.shadowRoot;
    const subbar = root?.querySelector("#subbar");
    if (!subbar) return;
    const pages = this._subPages();
    const on = this._subBarOn();
    // Built for this tab and its pages (kept as it was while the bar slides down under another
    // tab).
    const built = subbar.querySelector(".seg")?.dataset;
    if (on && (built?.for !== this._tab || built?.pages !== pages.map((p) => p.id).join(" "))) {
      const old = subbar.querySelector(".seg");
      if (old) this._barsRO?.unobserve(old);
      subbar.innerHTML = this._subBarMarkup(this._tab);
      this._subPillAt = null;
      const seg = subbar.querySelector(".seg");
      if (seg) this._barsRO?.observe(seg);
    }
    const view = this._subView();
    const sub = on && pages.some((p) => p.id === view) ? view : null;
    if (this.hasAttribute("sub-bar") !== on) this.toggleAttribute("sub-bar", on);
    // Hidden, it is out of reach of taps, focus and VoiceOver.
    if (subbar.inert === on) subbar.inert = !on;
    const spoken = on ? this._subSpoken(this._tab) : {};
    for (const b of subbar.querySelectorAll(".subtab")) {
      const sel = b.dataset.sub === sub;
      if (b.classList.contains("sel") !== sel) b.classList.toggle("sel", sel);
      if (b.getAttribute("aria-selected") !== String(sel)) b.setAttribute("aria-selected", String(sel));
      const label = spoken[b.dataset.sub];
      if (label && b.getAttribute("aria-label") !== label) b.setAttribute("aria-label", label);
    }
    this._arrangeRail();
    this._placeTabPill();
    this._placeSubPill(sub);
    this._watchBars();
  }

  // Keyboard order of the bars. On the phone the DOM is the sub-bar, the tabs, then the +
  // button. On desktop the rail reads + first, then each tab with its pages right under the open
  // one, so the nodes are moved to match what is seen (Tab follows the picture). Back on the
  // phone they return to the phone order. Called after every _syncBars and on a layout change.
  _arrangeRail() {
    const root = this.shadowRoot;
    const nav = root?.querySelector(".tabbar");
    const inner = nav?.querySelector("#tabs");
    const list = inner?.querySelector(".tablist");
    const sub = nav?.querySelector(".subclip");
    const cap = inner?.querySelector(".tab.capture");
    if (!nav || !inner || !list || !sub) return;
    if (this._isDesktop()) {
      if (cap && inner.firstElementChild !== cap) inner.insertBefore(cap, list);
      const open =
        list.querySelector(`.tab[data-tab="${this._tab}"]`) || list.querySelector('.tab[data-tab="plan"]');
      if (open && open.nextElementSibling !== sub) open.after(sub);
    } else {
      if (sub.parentElement !== nav || nav.firstElementChild !== sub) nav.prepend(sub);
      if (cap && cap.previousElementSibling !== list) list.after(cap);
    }
  }

  // What VoiceOver reads for each sub-tab: its name and today's count. While a past day is shown
  // the counts are left out, so a sub-tab never reads today's numbers over another day.
  _subSpoken(tab = this._tab) {
    const d = this._data;
    const out = Object.fromEntries(this._subPages(tab).map((p) => [p.id, p.label]));
    if (tab === "progress") {
      const foods = (d?.food_review || []).length;
      if (foods) out.food += `, ${foods} food${foods === 1 ? "" : "s"} to check`;
      return out;
    }
    if (!d || this._viewDay) return out;
    const c = solAppLogic.planCounts({
      routines: d.routines,
      today: d.today,
      tasks: d.tasks,
      rest: this._isRest(d.habit_day?.current_day),
    });
    if (c.routines.total && out.routines) out.routines += `, ${c.routines.done} of ${c.routines.total} done`;
    if (c.habits.rest) out.habits += ", rest day";
    else if (c.habits.total) out.habits += c.habits.left ? `, ${c.habits.left} left` : ", all done";
    if (c.tasks != null) out.tasks += c.tasks ? `, ${c.tasks} open` : ", none open";
    return out;
  }

  // The centre of tab `id`'s icon in the tab bar's box (the pill's offset parent), or null.
  _tabPillPos(id) {
    const tab = this.shadowRoot?.querySelector(`#tabs .tab[data-tab="${id}"]`);
    const icon = tab?.querySelector(".tabicon");
    if (!icon || !tab.offsetWidth) return null;
    return {
      x: tab.offsetLeft + icon.offsetLeft + icon.offsetWidth / 2,
      y: tab.offsetTop + icon.offsetTop + icon.offsetHeight / 2,
    };
  }

  // Sets a pill's transform; `still` places it without its transition (forced style flush).
  _setPill(pill, transform, still) {
    // Compared with what was last set (style.transform reads back normalized), so a redraw while
    // the pill is sliding never restarts or cuts its transition.
    if (pill._at === transform && pill.classList.contains("on")) return;
    pill._at = transform;
    if (still) {
      pill.classList.add("still");
      pill.style.transform = transform;
      void pill.offsetWidth;
      pill.classList.remove("still");
    } else pill.style.transform = transform;
    pill.classList.add("on");
  }

  _placeTabPill({ still = false } = {}) {
    const pill = this.shadowRoot?.querySelector(".tabpill");
    // On desktop the selected tab is a highlighted row of the rail: no pill.
    if (this._isDesktop()) return;
    const at = this._tabPillPos(this._tab);
    // A committed tab swipe already sent it to the new tab (_tabPillTo): a redraw of the old tab
    // in the meantime must not pull it back. A placement without motion (rotation) still lands.
    if (!pill || !at || pill.classList.contains("dragging") || (this._tabSwitching && !still)) return;
    // Motion only when the tab changed since it was last placed (and never on the first paint).
    const moving = !still && this._tabPillTab != null && this._tabPillTab !== this._tab;
    this._tabPillTab = this._tab;
    this._setPill(pill, `translate3d(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px, 0)`, !moving);
  }

  // A tab swipe: the pill between the current tab and `target`, `p` (0 to 1) of the way; with no
  // target it settles back (or on the new tab once that is drawn). Reduced motion: it stays.
  _tabPillDrag(target, p) {
    const pill = this.shadowRoot?.querySelector(".tabpill");
    if (!pill || this._isDesktop()) return;
    const a = target && !solReduced() ? this._tabPillPos(this._tab) : null;
    const b = a ? this._tabPillPos(target) : null;
    if (!a || !b) {
      if (!pill.classList.contains("dragging")) return;
      pill.classList.remove("dragging");
      const at = this._tabPillPos(this._tab);
      if (at) this._setPill(pill, `translate3d(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px, 0)`, false);
      return;
    }
    pill.classList.add("dragging");
    pill._at = null;
    pill.style.transform = `translate3d(${(a.x + (b.x - a.x) * p).toFixed(1)}px, ${(a.y + (b.y - a.y) * p).toFixed(1)}px, 0)`;
  }

  // A committed tab swipe: the pill leaves the finger's position for tab `id` in one move (the
  // usual 260 ms slide; none with reduced motion). The render of that tab then finds it already
  // there (_setPill compares the transform), so it neither stops halfway nor restarts.
  _tabPillTo(id) {
    const pill = this.shadowRoot?.querySelector(".tabpill");
    const at = this._tabPillPos(id);
    if (!pill || !at) return;
    pill.classList.remove("dragging");
    this._tabPillTab = id;
    this._setPill(pill, `translate3d(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px, 0)`, solReduced());
  }

  // The sub-bar's pill on sub-tab `sub`, or hidden (a dashboard, the wake page, another tab).
  // From hidden it appears where it belongs (fade and scale); between sub-tabs it slides.
  _placeSubPill(sub, { still = false } = {}) {
    const seg = this.shadowRoot?.querySelector("#subbar .seg");
    const pill = seg?.querySelector(".subpill");
    if (!pill || this._isDesktop()) return;
    const btn = sub ? seg.querySelector(`.subtab[data-sub="${sub}"]`) : null;
    if (!btn || !btn.offsetWidth) {
      pill.classList.remove("on");
      this._subPillAt = null;
      return;
    }
    const moving = !still && this._subPillAt != null && this._subPillAt !== sub;
    this._subPillAt = sub;
    const w = `${btn.offsetWidth}px`;
    if (pill.style.width !== w) pill.style.width = w;
    this._setPill(pill, `translate3d(${btn.offsetLeft}px, 0, 0)`, !moving);
  }

  // The window crossed SOL_DESKTOP_MIN (panel/index.js _watchLayout): the bottom bar and the
  // left rail are the same elements restyled, so what is left is the pills (hidden on desktop,
  // placed again without motion on the phone), the pull and title stretch states, the compact
  // title's observer and a redraw. Safe before the first render (no shadow root yet).
  _onLayoutChange(desktop) {
    const root = this.shadowRoot;
    if (!root) return;
    for (const pill of root.querySelectorAll(".tabpill, .subpill")) {
      pill._at = null;
      pill.classList.remove("on", "dragging");
      pill.style.transform = "";
    }
    this._tabPillTab = null;
    this._subPillAt = null;
    if (desktop) {
      // A chat opened on the phone leaves its keyboard handling (visualViewport listener and the
      // scrim's inline top/height, data-kb) behind.
      this._chatViewport?.(false);
      // Nothing of a pull or a tab swipe stays half-done.
      this._pullLatched = false;
      this._pullArmed = false;
      const { ptr, inner, label, mascot } = this._pullEls();
      ptr?.classList.remove("armed");
      if (inner) {
        inner.style.transform = "";
        inner.style.opacity = "";
      }
      if (mascot) mascot.style.transform = "";
      if (label && !this._pullLoading) label.textContent = "Pull to refresh";
      if (this._titleEl) {
        this._titleEl.style.transform = "";
        const next = this._titleEl.nextElementSibling;
        if (next?.classList.contains("mascot")) next.style.transform = "";
      }
    }
    this._arrangeRail();
    this._padCache = null;
    this._titleEl = null;
    this._titleBarH = null;
    if (this._tab) {
      this._syncBars();
      this._observeTitle();
    }
    this._queueRender?.();
  }

  // Rotation, a text-size change or anything else that resizes the bars: both pills are placed
  // again without motion.
  _watchBars() {
    if (this._barsRO !== undefined) return;
    const replace = () => {
      this._placeTabPill({ still: true });
      this._placeSubPill(this._subPillAt, { still: true });
      // The status dock stays clear of the bars' new size (index.js _dockPad).
      this._dockPad?.();
    };
    this._barsReplace = replace;
    this._barsRO = typeof ResizeObserver === "function" ? new ResizeObserver(replace) : null;
    for (const el of this.shadowRoot.querySelectorAll(".tabbar, #tabs, #subbar .seg"))
      this._barsRO?.observe(el);
    addEventListener("resize", replace, { passive: true });
  }
}
