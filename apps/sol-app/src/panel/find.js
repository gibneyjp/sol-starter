// Find and every page's address.
//
// Find is a page (sheet kind "find"): the field, focused when it opens, pinned under the page
// header, and the results under it, grouped by section in a fixed order. Before anything is typed
// it shows the "Jump to" tiles and the "Do" verbs. It reads only what the
// app already holds or already reads for its sections, and sends NO write: choosing a result opens
// its page or flow the same way a tap in that section does (_findRun). Home devices open Home at
// their room; a device marked `no_undo` is never listed.
//
// Groups, in this order: Tasks, Habits, Routines, Home, Pages, Actions (all in memory), then Gym
// (day types and lifts), the list a section reads lazily. It is asked for once when Find opens
// (its own read and cache: _gymCatalogEnsure), and it comes last so that a list arriving while a
// query shows only fills the space below everything else (nothing above it moves). While it loads,
// its group is one quiet "Looking…" line in a row's box; a failed read is one quiet line.
//
// Results are worked out on each keystroke (find-match.js) and drawn by _findPaint into the list
// only, so the field is never replaced while typing; the markup is remembered as the sheet's last
// body (_lastSheetBody), so a refresh redraws nothing. Late data is drawn the same way, and waits
// while a finger is down on the list. Enter opens the first result.
//
// Back from a page opened from Find returns to Find with the query and the scroll where they were
// (_findAdopt): a sheet is opened over Find (`prev`); a page gets Back "‹ Find"
// (page.onBack and page.back are kept by accessors, so the page's own view stack still works and
// only its last Back leads here). A tab or a sub-page closes Find and goes there.
//
// Addresses: /sol?go=<address> (find-links.js has the registry and the parser). The parameter is taken off the address at once, an unknown address opens Plan,
// and a link never writes. ?capture=voice and ?reflect=deep-work are unchanged.
//
// Shortcuts on a keyboard: Command or Control + K, and "/" when no field has focus.
//
// This module adds itself to the panel (mix, at the end) and its stylesheet (_findWatch), so the
// shell (panel/index.js) holds only the header button (_findButton) and the _findWatch calls.
// Methods here are mixed into SolAppPanel; `this` is the panel.

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { solGymStats } from "../gym-stats.js";
import { solFindMatch } from "../find-match.js";
import { solFindLinks } from "../find-links.js";
import { scaleFonts } from "../styles.js";
import { STYLES_FIND } from "../styles-find.js";
import { SolAppPanel, mix } from "./index.js";

// The groups in the order they are shown, with their headings.
const FIND_GROUPS = [
  ["tasks", "Tasks"],
  ["habits", "Habits"],
  ["routines", "Routines"],
  ["home", "Home"],
  ["pages", "Pages"],
  ["verbs", "Actions"],
  ["gym", "Gym"],
];
const FIND_GROUP_IDS = FIND_GROUPS.map((g) => g[0]);
const FIND_LAZY = { gym: "your lifts" };
// Rows shown per group before "Show n more".
const FIND_CAP = 6;
const FIND_DOMAIN = {
  light: "Light",
  switch: "Switch",
  cover: "Cover",
  fan: "Fan",
  climate: "Heating",
  media_player: "Media",
  input_boolean: "Mode",
  script: "Scene",
  scene: "Scene",
  button: "Button",
  lock: "Lock",
};

// A device marked `no_undo` (constants.js) never appears in Find: it is only switched from its own
// tile, where its state is in view.
const findIsHeld = (e) => Boolean(e?.no_undo);

export class FindMethods {
  // ---- The header button and the shortcuts ------------------------------------------------

  // The magnifier beside the bell (panel/index.js _topbar). Always there, so nothing beside it
  // moves when it appears.
  _findButton() {
    return `<button class="iconbtn" data-act="find" data-do="open" aria-label="Find" aria-keyshortcuts="Meta+K Control+K /"><ha-icon icon="mdi:magnify"></ha-icon></button>`;
  }

  // Called from connectedCallback (on) and disconnectedCallback (off): the stylesheet, the
  // keyboard shortcuts, Enter in the field, the finger-down watch, and the ?go= link.
  _findWatch(on) {
    if (!on) {
      if (this._findKeys) window.removeEventListener("keydown", this._findKeys);
      if (this._goOnLocation) {
        window.removeEventListener("location-changed", this._goOnLocation);
        window.removeEventListener("popstate", this._goOnLocation);
      }
      clearTimeout(this._goTimer);
      return;
    }
    const root = this.shadowRoot;
    if (root && !this._findRootWired) {
      this._findRootWired = true;
      const style = document.createElement("style");
      style.dataset.find = "1";
      style.textContent = scaleFonts(STYLES_FIND);
      const first = root.querySelector("style");
      if (first) first.after(style);
      else root.prepend(style);
      root.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.isComposing || event.target?.name !== "find-q") return;
        event.preventDefault();
        const s = this._sheet;
        if (s?.kind === "find" && s.first) this._findChoose(s.first);
      });
      // A finger on the list: late data waits until it lifts.
      root.addEventListener(
        "pointerdown",
        (event) => {
          const s = this._sheet;
          if (s?.kind === "find" && event.target.closest?.("#sheet .fd-res")) s.held = true;
        },
        true,
      );
      const lift = () => {
        const s = this._sheet;
        if (s?.kind !== "find" || !s.held) return;
        s.held = false;
        if (s.late) this._findLate(s);
      };
      root.addEventListener("pointerup", lift, true);
      root.addEventListener("pointercancel", lift, true);
    }
    if (!this._findKeys) {
      this._findKeys = (event) => {
        if (!this.isConnected || !this.getClientRects().length || document.visibilityState !== "visible")
          return;
        const t = event.composedPath?.()[0] || event.target;
        const typing = Boolean(
          t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || "") || t.isContentEditable),
        );
        const k = String(event.key || "").toLowerCase();
        if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && k === "k") {
          event.preventDefault();
          this._openFind();
        } else if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
          event.preventDefault();
          this._openFind();
        }
      };
    }
    window.addEventListener("keydown", this._findKeys);
    if (!this._goOnLocation) this._goOnLocation = () => this._goCheckLink();
    window.addEventListener("location-changed", this._goOnLocation);
    window.addEventListener("popstate", this._goOnLocation);
    this._goCheckLink();
  }

  // ---- The page ---------------------------------------------------------------------------

  // Opens Find (the header button, a shortcut, an address). `query`: text already typed.
  _openFind({ query = "", focus = true } = {}) {
    const open = this._sheet;
    if (open?.kind === "find") {
      if (query) this._findSet(open, query);
      if (focus) this._findFocus();
      return open;
    }
    // A form with typing is never replaced by a shortcut or a link.
    if (open && this._sheetDirty()) {
      this._showToast("Finish this first, then open Find.");
      return null;
    }
    const s = {
      kind: "find",
      q: String(query || ""),
      res: null,
      map: {},
      first: null,
      more: {},
      say: "",
      scroll: 0,
      page: {
        back: this._backLabel(),
        title: "Find",
        sub: "Everything in Sol, one field",
        dirty: () => false,
      },
    };
    this._findLoad(s);
    this._findCompute(s);
    // Drawn now, inside the tap, so the phone's keyboard comes up with the focus.
    this._openSheet(s, { sync: true });
    if (focus) this._findFocus();
    return s;
  }

  _findFocus() {
    const f = this.shadowRoot?.querySelector('#sheet input[name="find-q"]');
    if (!f)
      return requestAnimationFrame(() =>
        this.shadowRoot?.querySelector('#sheet input[name="find-q"]')?.focus({ preventScroll: true }),
      );
    f.focus({ preventScroll: true });
    // The caret after what is there (an address's query, a return).
    try {
      f.setSelectionRange(f.value.length, f.value.length);
    } catch (_) {
      /* not a text field in this browser */
    }
    return null;
  }

  // The renderer (panel/sheets.js, kind "find"). The page's header is fixed; the body is the
  // field and the results the last keystroke worked out (never worked out here, except after
  // data arrived while Find was away).
  _renderFind(s) {
    Object.assign(s.page, { title: "Find", sub: "Everything in Sol, one field", action: null, view: "" });
    if (s.res == null || s.stale) {
      s.stale = false;
      this._findCompute(s);
    }
    if (s.restore != null) {
      const top = s.restore;
      s.restore = null;
      requestAnimationFrame(() => {
        const sc = this.shadowRoot?.querySelector("#sheet .sheet");
        if (sc && this._sheet === s) sc.scrollTop = top;
      });
    }
    return this._findMarkup(s);
  }

  _findMarkup(s) {
    const q = s.q || "";
    const clear = q ? "" : ' tabindex="-1" aria-hidden="true"';
    return `<div class="fd"><div class="fd-bar"><label class="fd-field"><ha-icon icon="mdi:magnify" aria-hidden="true"></ha-icon><input name="find-q" type="text" inputmode="search" enterkeyhint="go" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="Tasks, habits, lifts, pages…" aria-label="Search Sol" aria-controls="fd-res" value="${esc(q)}"><button type="button" class="fd-clear${q ? "" : " off"}" data-act="find" data-do="clear" aria-label="Clear search"${clear}><ha-icon icon="mdi:close" aria-hidden="true"></ha-icon></button></label><span class="sr" role="status">${esc(s.say || "")}</span></div><div class="fd-res" id="fd-res" role="region" aria-label="Results">${s.res || ""}</div></div>`;
  }

  // Draws the results the last keystroke (or late data) worked out into the list, and the clear
  // button's state, without replacing the field; then remembers the markup as the sheet's body so
  // the next render finds nothing to change.
  _findPaint(s) {
    const body = this.shadowRoot?.querySelector("#sheet .sheet-body");
    const res = body?.querySelector(".fd-res");
    if (this._sheet !== s || !res) return;
    // Group by group: a group whose markup is the same keeps its elements (focus, a finger on a
    // row), so late data replaces only what it changes. Another set of groups: all of it.
    const tmp = document.createElement("div");
    tmp.innerHTML = s.res || "";
    const next = [...tmp.children];
    const now = [...res.children];
    if (
      next.length === now.length &&
      next.every((el, i) => el.dataset.g && el.dataset.g === now[i].dataset.g)
    ) {
      next.forEach((el, i) => {
        if (el.innerHTML !== now[i].innerHTML) now[i].replaceWith(el);
      });
    } else res.innerHTML = s.res || "";
    const clear = body.querySelector(".fd-clear");
    if (clear) {
      clear.classList.toggle("off", !s.q);
      if (s.q) {
        clear.removeAttribute("tabindex");
        clear.removeAttribute("aria-hidden");
      } else {
        clear.setAttribute("tabindex", "-1");
        clear.setAttribute("aria-hidden", "true");
      }
    }
    const say = body.querySelector(".fd-bar .sr");
    if (say && say.textContent !== s.say) say.textContent = s.say || "";
    if (this._lastSheetRef === s) this._lastSheetBody = this._findMarkup(s);
  }

  // A keystroke (panel/events.js _onInput, name find-q).
  _findInput(t) {
    const s = this._sheet;
    if (s?.kind !== "find") return;
    // The field's starting value follows the typing, so Find never reads as a form with unsaved
    // changes anywhere (the X on desktop, a link, a shortcut).
    t.defaultValue = t.value;
    this._findSet(s, t.value, false);
  }

  _findSet(s, q, field = true) {
    s.q = String(q || "");
    s.more = {};
    s.late = false;
    this._findCompute(s);
    if (field) {
      const f = this.shadowRoot?.querySelector('#sheet input[name="find-q"]');
      if (f && f.value !== s.q) {
        f.value = s.q;
        f.defaultValue = s.q;
      }
    }
    this._findPaint(s);
    // A new list starts at its top, under the field.
    const sc = this.shadowRoot?.querySelector("#sheet .sheet");
    if (sc && this._sheet === s && sc.scrollTop) sc.scrollTop = 0;
  }

  // Taps (panel/events.js, data-act="find").
  _findAct(d) {
    const s = this._sheet;
    switch (d.do) {
      case "open":
        return this._openFind();
      case "clear":
        if (s?.kind !== "find") return null;
        this._findSet(s, "");
        return this._findFocus();
      case "more":
        if (s?.kind !== "find" || !d.g) return null;
        s.more[d.g] = true;
        this._findCompute(s);
        return this._findPaint(s);
      case "go":
        return this._findChoose(d.k);
      default:
        return null;
    }
  }

  // ---- Lazy lists ---------------------------------------------------------------------------

  // Asks each lazily read section for its list once, through the section's own read (which keeps
  // its own cache: a list read a moment ago is not read again).
  _findLoad(s) {
    const jobs = [
      () => {
        this._gymEnsure?.();
        return this._gymS?.missing ? null : this._gymCatalogEnsure?.();
      },
    ];
    for (const job of jobs) {
      let p = null;
      try {
        p = job();
      } catch (error) {
        console.error("Sol app: a Find read failed", error);
      }
      if (p && typeof p.then === "function")
        p.then(
          () => this._findLate(s),
          () => this._findLate(s),
        );
    }
    // The gym read (day types) has no promise of its own here: _gymLoad's answer comes with the
    // catalog's or shortly after; looked at again when it is in.
    const g = this._gymS?.promise;
    if (g && typeof g.then === "function")
      g.then(
        () => this._findLate(s),
        () => this._findLate(s),
      );
  }

  // A lazy list arrived: drawn into the list now, or when the finger lifts, or when Find is back.
  _findLate(s) {
    if (this._sheet !== s) {
      s.stale = true;
      return;
    }
    if (s.held) {
      s.late = true;
      return;
    }
    s.late = false;
    const before = s.res;
    this._findCompute(s);
    if (s.res !== before) this._findPaint(s);
  }

  // "ready", "loading", "error" or "missing" for a lazy group.
  _findState(g) {
    if (g === "gym") {
      if (this._gymS?.missing) return "missing";
      const c = this._gymCat;
      if (c?.items) return "ready";
      return c?.error ? "error" : "loading";
    }
    return "ready";
  }

  // ---- What Find looks in -------------------------------------------------------------------

  // Every item, in each section's own order: { group, key, label, words, sub, colour, end?, run }.
  // `run` says how it opens (_findRun). Lazy groups only when their list is in.
  _findItems() {
    const items = [];
    const add = (x) => items.push(x);
    const L = solAppLogic;
    const d = this._data || {};
    // Tasks: open ones, each once, in Plan's group order (Focus, Overdue, Today, Upcoming...).
    if (d.tasks && !L.tasksProblem(d.tasks)) {
      const seen = new Set();
      for (const g of L.planTaskGroups(d.tasks)) {
        for (const t of g.list) {
          if (t.done || seen.has(t.id)) continue;
          seen.add(t.id);
          add({
            group: "tasks",
            key: `t:${t.id}`,
            label: t.title || "Task",
            sub: [g.name, t.project_title].filter(Boolean).join(" · "),
            colour: "sun",
            run: { k: "task", id: t.id },
          });
        }
      }
    }
    // Habits: today's first, in today's order, then the rest of Your habits.
    const src = this._habitSource?.() || d;
    const today = src?.today || [];
    const seenH = new Set();
    for (const it of today) {
      const h = it.habit;
      if (!h?.id || seenH.has(h.id)) continue;
      seenH.add(h.id);
      const st = it.occurrence?.status || "pending";
      const state =
        st === "completed"
          ? "Done"
          : st === "minimum"
            ? "Minimum done"
            : st === "skipped"
              ? "Skipped"
              : st === "missed"
                ? "Missed"
                : "To do";
      const time = h.preferred_time ? L.formatClock(h.preferred_time) : "";
      add({
        group: "habits",
        key: `h:${h.id}`,
        label: h.name,
        words: h.category || "",
        sub: [`${state} ${src?.habit_day?.is_current === false ? "that day" : "today"}`, h.category, time]
          .filter(Boolean)
          .join(" · "),
        colour: "mint",
        run: { k: "habit", id: h.id, today: Boolean(it.occurrence) },
      });
    }
    // Travel mode: only the kept habits (the day's list has them), and Home is one status row.
    const travel = this._tvOn?.() ? this._tvNow() : null;
    for (const h of this._habitLibrary?.() || []) {
      if (!h?.id || seenH.has(h.id) || (travel && !travel.habit_ids.includes(String(h.id)))) continue;
      seenH.add(h.id);
      add({
        group: "habits",
        key: `h:${h.id}`,
        label: h.name,
        words: h.category || "",
        sub: [h.active ? "Not today" : "Paused", h.category].filter(Boolean).join(" · "),
        colour: "mint",
        run: { k: "habit", id: h.id, today: false },
      });
    }
    // Routines: the day's, as Plan → Routines shows them.
    (src?.routines || []).forEach((r, i) => {
      const sub =
        r.status === "completed"
          ? "Done"
          : r.status === "in_progress"
            ? `${r.completed_steps || 0} of ${r.total_steps || 0} steps`
            : `Not started · ${r.total_steps || 0} steps`;
      add({
        group: "routines",
        key: `r:${r.routine_id}`,
        label: r.name,
        sub,
        colour: "sky",
        run: { k: "routine", i },
      });
    });
    // Home: each room's devices (never a `no_undo` one), then scenes and modes.
    const conf = travel ? {} : this._config || {};
    (conf.rooms || []).forEach((room, ri) => {
      (room.entities || []).forEach((e, ei) => {
        if (findIsHeld(e) || (!e.entity && !e.sheet)) return;
        const st = e.entity ? this._hass?.states?.[e.entity] : null;
        const name = e.name || st?.attributes?.friendly_name || e.entity || "Device";
        const kind =
          e.sheet === "remote" ? "Remote" : FIND_DOMAIN[String(e.entity || "").split(".")[0]] || "Device";
        add({
          group: "home",
          key: `e:${ri}:${ei}`,
          label: name,
          words: room.name || "",
          sub: `${kind} · ${room.name || "Home"}`,
          colour: "tomato",
          end: "Open Home",
          run: e.sheet === "remote" ? { k: "remote" } : { k: "room", ri },
        });
      });
    });
    for (const qa of conf.quick_actions || []) {
      if (!qa.entity || findIsHeld(qa)) continue;
      add({
        group: "home",
        key: `q:${qa.entity}`,
        label: qa.name || qa.entity,
        sub: "Scene",
        colour: "tomato",
        end: "Open Home",
        run: { k: "home", sec: "scenes" },
      });
    }
    for (const m of conf.modes || []) {
      if (!m.entity || findIsHeld(m)) continue;
      const st = this._hass?.states?.[m.entity];
      add({
        group: "home",
        key: `m:${m.entity}`,
        label: m.name || st?.attributes?.friendly_name || m.entity,
        sub: "Mode",
        colour: "grape",
        end: "Open Home",
        run: { k: "home", sec: "modes", fold: "modes" },
      });
    }
    // Pages, from the shared registry; Week in review and Year in grades once they exist.
    for (const dest of solFindLinks.dests) {
      if (dest.find === false || !this._findHas(dest)) continue;
      add({
        group: "pages",
        key: `d:${dest.id}`,
        label: dest.label,
        words: dest.words || "",
        sub: dest.path,
        colour: dest.colour,
        run: { k: "dest", id: dest.id },
      });
    }
    for (const v of solFindLinks.verbs)
      add({
        group: "verbs",
        key: `v:${v.id}`,
        label: v.label,
        words: v.words || "",
        sub: v.path,
        colour: "sun",
        verb: true,
        run: { k: "verb", id: v.id },
      });
    // Gym: the day types, then the lifts (the exercise catalog, those logged before first).
    if (this._findState("gym") === "ready") {
      for (const t of this._gymS?.data?.day_types || [])
        add({
          group: "gym",
          key: `g:${t.id}`,
          label: t.name,
          sub: "Gym day",
          colour: "pink",
          run: { k: "gymday" },
        });
      const lifts = (this._gymCatalog?.() || []).filter((x) => x && !x.archived && x.name);
      const done = lifts.filter((x) => x.last);
      for (const x of [...done, ...lifts.filter((y) => !y.last)]) {
        const muscles = (x.primary || [])
          .slice(0, 2)
          .map((m) => solGymStats.muscleName?.(m) || m)
          .join(" · ");
        const last = x.last
          ? `last ${x.last.weight > 0 ? `${x.last.weight} × ${x.last.reps}` : `${x.last.reps} reps`}`
          : "";
        add({
          group: "gym",
          key: `l:${x.id}`,
          label: x.name,
          words: muscles,
          sub: [muscles, last].filter(Boolean).join(" · ") || "Lift",
          colour: "pink",
          run: { k: "lift", id: x.id },
        });
      }
    }
    return items;
  }

  // ---- Working out the results ------------------------------------------------------------------

  _findCompute(s) {
    const items = this._findItems();
    s.map = {};
    for (const x of items) s.map[x.key] = x;
    s.first = null;
    const q = solFindMatch.norm(s.q);
    if (!q) {
      s.say = "";
      s.res = this._findDefault(s);
      return;
    }
    const found = solFindMatch.search(items, s.q, FIND_GROUP_IDS);
    const byId = new Map(found.map((g) => [g.group, g]));
    let html = "";
    let quiet = "";
    let count = 0;
    let loading = false;
    for (const [id, title] of FIND_GROUPS) {
      const g = byId.get(id);
      const lazy = FIND_LAZY[id];
      const state = lazy ? this._findState(id) : "ready";
      if (lazy && state !== "ready") {
        if (state === "missing") continue;
        if (state === "loading") loading = true;
        const line = state === "loading" ? `Looking in ${lazy}…` : `Couldn't look in ${lazy} just now.`;
        const part = `<div class="fd-g" data-g="${id}"><h2 class="fd-gh"><span class="eyebrow">${esc(title)}</span></h2><div class="card fd-quiet" role="status">${esc(line)}</div></div>`;
        html += part;
        quiet += part;
        continue;
      }
      if (!g) continue;
      count += g.total;
      if (!s.first) s.first = g.items[0].item.key;
      const all = Boolean(s.more[id]);
      const shown = all ? g.items : g.items.slice(0, FIND_CAP);
      const rest = g.total - shown.length;
      html += `<div class="fd-g" data-g="${id}"><h2 class="fd-gh"><span class="eyebrow">${esc(title)}</span><span class="count-pill" aria-label="${g.total} found">${g.total}</span></h2><div class="card list fd-list">${shown.map((r) => this._findRow(r.item, r.hit)).join("")}${rest > 0 ? `<button class="row fd-more" data-act="find" data-do="more" data-g="${id}">Show ${rest} more</button>` : ""}</div></div>`;
    }
    if (!count && !loading) {
      // Nothing anywhere: one line, then the verbs (with the text as a new task when no draft
      // is kept, so a kept draft is never overwritten), then a list that could not be read.
      const add = !String(this._taskDraft || "").trim();
      const verbs = solFindLinks.verbs.map((v) => s.map[`v:${v.id}`]).filter(Boolean);
      if (add) {
        const item = {
          group: "verbs",
          key: "v:add-as-task",
          label: `Add “${s.q.trim()}” as a task`,
          sub: "Plan › Tasks",
          colour: "sun",
          verb: true,
          run: { k: "verb", id: "add-as-task", text: s.q.trim() },
        };
        s.map[item.key] = item;
        verbs.unshift(item);
      }
      s.first = verbs[0]?.key || null;
      s.say = `Nothing called ${s.q.trim()}`;
      s.res = `<div class="fd-g" data-g="none"><p class="fd-none">Nothing called <b>“${esc(s.q.trim())}”</b>. Try a shorter word.</p><h2 class="fd-gh"><span class="eyebrow">Do</span></h2><div class="card list fd-list">${verbs.map((v) => this._findRow(v, null)).join("")}</div></div>${quiet}`;
      return;
    }
    s.say = count ? `${count} found` : "Looking…";
    s.res = html;
  }

  // The screen before anything is typed: the Jump to tiles and the Do verbs.
  _findDefault(s) {
    const tiles = solFindLinks
      .tiles()
      .filter((d) => this._findHas(d))
      .map(
        (dest) =>
          `<button class="fd-tile sticker c-${esc(dest.colour)}" data-act="find" data-do="go" data-k="d:${esc(dest.id)}" aria-label="${esc(`${dest.label}, ${dest.path}`)}">${esc(dest.label)}</button>`,
      )
      .join("");
    const verbs = solFindLinks.verbs.map((v) => s.map[`v:${v.id}`]).filter(Boolean);
    return `<div class="fd-g" data-g="default"><h2 class="fd-gh"><span class="eyebrow">Jump to</span></h2><div class="fd-tiles">${tiles}</div><h2 class="fd-gh"><span class="eyebrow">Do</span></h2><div class="card list fd-list">${verbs.map((v) => this._findRow(v, null)).join("")}</div></div>`;
  }

  _findRow(item, hit) {
    const [a, b, c] = solFindMatch.parts(item.label, hit);
    const title = b ? `${esc(a)}<b class="fd-hit">${esc(b)}</b>${esc(c)}` : esc(item.label);
    const dot = item.verb
      ? `<span class="fd-dot round c-sun" aria-hidden="true"><ha-icon icon="mdi:plus"></ha-icon></span>`
      : `<span class="fd-dot c-${esc(item.colour || "sun")}" aria-hidden="true"></span>`;
    const end = item.end
      ? `<span class="fd-pill" aria-hidden="true"><ha-icon icon="mdi:home-outline"></ha-icon><span class="fd-pt">${esc(item.end)}</span></span>`
      : `<span class="fd-end" aria-hidden="true"><ha-icon icon="mdi:chevron-right"></ha-icon></span>`;
    const spoken = `${item.label}${item.sub ? `, ${item.sub}` : ""}${item.end ? `. ${item.end}` : ""}`;
    return `<button class="row fd-row" data-act="find" data-do="go" data-k="${esc(item.key)}" aria-label="${esc(spoken)}">${dot}<span class="main"><span class="title">${title}</span>${item.sub ? `<span class="sub">${esc(item.sub)}</span>` : ""}</span>${end}</button>`;
  }

  // ---- Opening a result ---------------------------------------------------------------------------

  _findChoose(key) {
    const s = this._sheet;
    if (s?.kind !== "find") return null;
    const item = s.map?.[key];
    if (!item) return null;
    s.scroll = this.shadowRoot?.querySelector("#sheet .sheet")?.scrollTop || 0;
    // The keyboard goes down with the field's focus.
    this.shadowRoot?.activeElement?.blur?.();
    this._haptic?.("selection");
    return this._findRun(item.run, s);
  }

  // Opens what an item points at, as that section does. `s`: the Find page it was chosen on (null
  // for an address): overlays opened from it come back to it.
  _findRun(run, s) {
    const over = (fn) => this._findOver(fn, s);
    switch (run?.k) {
      case "task":
        return over(() => this._openSheet({ kind: "task", taskId: Number(run.id) }));
      case "habit": {
        // Today's habit: its sheet, as tapping it in Habits does. Another: its history page (the
        // habit sheet needs a day it is due on).
        const due = (this._habitSource?.()?.today || []).some((x) => x.habit?.id === run.id && x.occurrence);
        if (due) return over(() => this._openSheet({ kind: "habit", habitId: run.id }));
        return over(() => this._openHabitPage("history", { habitId: run.id }));
      }
      case "routine":
        // Opening the player starts a routine that hasn't started (a write): Find shows it on
        // Plan → Routines instead, where Start is one tap.
        return this._findNav("plan", "routines", `plan-routine-${run.i}`, s);
      case "room": {
        const room = (this._config.rooms || [])[run.ri];
        if (room) {
          const key = room.collapsed ? `s:room:${run.ri}:${room.name}` : `room:${run.ri}:${room.name}`;
          const def = room.collapsed ? false : this._folds?.()[`room:${room.name}`] !== 0;
          if (!this._foldOpen?.(key, def)) this._setFold?.(key, true);
        }
        return this._findNav("home", null, `room-${run.ri}`, s);
      }
      case "home":
        if (run.fold && !this._foldOpen?.(run.fold, false)) this._setFold?.(run.fold, true);
        return this._findNav("home", null, run.sec, s);
      case "remote":
        return over(() => this._openSheet({ kind: "remote" }));
      case "dest":
        return this._findOpenDest(run.id, s);
      case "verb":
        return this._findVerb(run, s);
      case "gymday":
        return this._findNav("plan", "gym", null, s);
      case "lift":
        if (!this._gymHasLog?.()) return this._findNav("progress", "gym", null, s);
        this._gymLogEnsure?.();
        return over(() => this._gymXOpen({ kind: "gym-x-lift", id: run.id, from: "lifts" }));
      default:
        return null;
    }
  }

  // A destination of the registry (a Pages result, a tile, an address).
  _findOpenDest(id, s = null) {
    const dest = solFindLinks.dest(id);
    if (!dest) return null;
    // A page travel mode hides, or an overlay under one: its tab's dashboard.
    const away = this._tvOn?.() ? solFindLinks.away(dest) : null;
    if (away) return this._findNav(away, "dash", null, s);
    if (dest.tab) return this._findNav(dest.tab, dest.view, null, s);
    const over = (fn) => this._findOver(fn, s);
    switch (dest.open) {
      case "deep-work":
        if (this._dwS?.missing) return this._findNav("plan", "today", null, s);
        return over(() => this._dwAct({ action: "day" }, null));
      case "calendar":
        return over(() => this._openCalendar());
      case "shutdown":
        return over(() => this._openShutdown());
      case "your-habits":
        return over(() => this._openHabitPage("list"));
      case "your-routines":
        return over(() => this._openRoutines());
      case "wake-week":
        return over(() => this._openWakeWeek());
      case "workouts":
        if (this._gymS?.missing) return this._findNav("plan", "gym", null, s);
        return over(() => this._gymOpenHistory());
      case "travel":
        if (!this._tvFeature()) return this._findNav("home", null, null, s);
        return over(() => this._tvOpen());
      case "chat":
        return over(() => this._openCaptureSheet());
      case "find":
        return this._openFind();
      case "workout":
        return this._findWorkout(s);
      case "week-review":
      case "year-grades": {
        const fn = this._findOpeners()[dest.open];
        if (!fn) return this._findNav("progress", null, null, s);
        return over(() => fn.call(this));
      }
      default:
        return null;
    }
  }

  // The live workout when one runs, else Plan → Gym (where Start is).
  _findWorkout(s = null) {
    if (this._gymActive?.() || this._data?.gym?.active)
      return this._findOver(() => this._gymOpenWorkout(), s);
    return this._findNav("plan", "gym", null, s);
  }

  // Week in review and Year in grades (panel/week-review.js, panel/year-grades.js): their pages
  // open through their own openers, with Back naming Progress and Grades as from their entries.
  _findOpeners() {
    return {
      "week-review": typeof this._wrOpen === "function" ? () => this._wrOpen("Progress") : null,
      "year-grades": typeof this._ygOpen === "function" ? () => this._ygOpen() : null,
    };
  }

  // Whether a destination can be shown in Find's Pages group.
  _findHas(dest) {
    if (dest.open === "week-review" || dest.open === "year-grades")
      return Boolean(this._findOpeners()[dest.open]);
    if (dest.gate === "travel") return Boolean(this._tvFeature?.());
    if (this._tvOn?.() && solFindLinks.away(dest)) return false;
    return true;
  }

  _findVerb(run, s) {
    const over = (fn) => this._findOver(fn, s);
    switch (run.id) {
      case "new-task":
        return over(() => this._openTaskComposer());
      case "add-as-task":
        // Only offered with no draft kept: the text becomes the draft, nothing is sent.
        if (!String(this._taskDraft || "").trim()) {
          this._taskDraft = String(run.text || "");
          this._saveTaskDraft?.();
        }
        return over(() => this._openTaskComposer());
      case "start-deep-work":
        if (this._dwS?.missing) return this._findNav("plan", "today", null, s);
        // A session running: its page, where Stop is. Otherwise the start sheet (nothing starts
        // until its Start is tapped).
        if (this._dwDay?.()?.active) return over(() => this._dwAct({ action: "day" }, null));
        return over(() => this._dwAct({ action: "start" }, null));
      case "chat":
        return over(() => this._openCaptureSheet());
      case "start-workout":
        return this._findWorkout(s);
      case "shutdown":
        return over(() => this._openShutdown());
      case "plan-week":
        return over(() => this._openSheet({ kind: "week-reset" }));
      case "new-habit":
        return over(() => this._openHabitPage("edit", { habitId: null }));
      default: {
        const v = solFindLinks.verbs.find((x) => x.id === run.id);
        return v ? this._findVerb({ id: v.open }, s) : null;
      }
    }
  }

  // A tab or a page of one: Find closes and the app goes there; `sec` scrolls to a section.
  _findNav(tab, view, sec, s = null) {
    if (s && this._sheet === s) this._closeSheet();
    const page = view != null ? solAppLogic.subView(tab, view, this._tvOn?.()) : null;
    const here = this._tab === tab && (page == null || this._subView?.(tab) === page);
    if (!here) this._setTab(tab, view);
    else if (tab === "home" && !sec) this.shadowRoot?.querySelector(".scroller")?.scrollTo?.({ top: 0 });
    if (sec) {
      this._scrollToSec = sec;
      this._queueRender(true);
    }
    return null;
  }

  // An overlay (a sheet or a page) opened from Find: `fn` opens it as the section does; then it
  // is made to come back to Find (_findAdopt). From an address (no Find page) it just opens.
  _findOver(fn, s) {
    const out = fn();
    if (s) this._findAdopt(s);
    // Some openers wait for a read first (Your routines, the live workout): adopt what they open.
    if (s && out && typeof out.then === "function")
      out.then(
        () => this._findAdopt(s),
        () => {},
      );
    return out;
  }

  // Makes the sheet or page now open come back to Find `s`: a sheet when it is dismissed (X, a
  // drag, Escape), a page with its Back (a right swipe, Escape). A page's X on desktop closes it
  // all, and a save that closes either is done: neither comes back.
  _findAdopt(s) {
    const t = this._sheet;
    if (!t || t === s || t.kind === "find" || t._fromFind) return;
    t._fromFind = s;
    if (!t.page) {
      // A sheet is drawn over Find and goes back to it when dismissed (`prev`;
      // the phone keeps Find under it). On desktop, where nothing is kept under a sheet, its
      // onClose brings Find back unless something else opened meanwhile.
      if (!t.prev) t.prev = s;
      const oc = typeof t.onClose === "function" ? t.onClose : null;
      t.onClose = () => {
        if (oc) oc();
        if (!this._sheet) this._findReturn(s);
      };
      return;
    }
    // A page: its own Back inside its view stack stays its own; its last Back leads to Find.
    const p = t.page;
    let own = typeof p.onBack === "function" ? p.onBack : null;
    let label = p.back;
    // Leaving the page this way is a dismissal: its own onClose still runs, once.
    const toFind = () => {
      const oc = typeof t.onClose === "function" ? t.onClose : null;
      this._findReturn(s);
      if (oc) this._sheetAfterClose(oc);
    };
    Object.defineProperty(p, "onBack", {
      configurable: true,
      enumerable: true,
      get: () => (typeof own === "function" ? own : toFind),
      set: (v) => {
        own = v;
      },
    });
    Object.defineProperty(p, "back", {
      configurable: true,
      enumerable: true,
      get: () => (typeof own === "function" ? label : "Find"),
      set: (v) => {
        label = v;
      },
    });
    this._queueRender(true);
  }

  // Back to Find, as it was: the query, the results, the scroll; focus on its title (the keyboard
  // stays down).
  _findReturn(s) {
    if (s.stale) this._findLoad(s);
    s.restore = s.scroll || 0;
    this._openSheet(s);
  }

  // ---- Addresses (/sol?go=...) ------------------------------------------------------------------

  // Takes ?go= off the address (a reload or Back must not act again), then acts.
  _goCheckLink() {
    let link;
    try {
      link = solFindLinks.link(location.search);
    } catch (_) {
      return;
    }
    if (link.go == null) return;
    try {
      history.replaceState(history.state, "", `${location.pathname}${link.search}${location.hash}`);
    } catch (_) {
      /* a sandboxed frame; the target below still runs once */
    }
    this._goPending = solFindLinks.target(link.go);
    this._goRun();
  }

  // Acts on the address: a tab or page now; an overlay once Sol's first answer is in (its
  // screens draw from it); never a write. A form with typing open is not replaced.
  _goRun() {
    const t = this._goPending;
    if (!t || !this.shadowRoot || !this.isConnected) return;
    clearTimeout(this._goTimer);
    if (document.visibilityState !== "visible") {
      this._goTimer = setTimeout(() => this._goRun(), 400);
      return;
    }
    const dest = solFindLinks.dest(t.id);
    // The saved dashboard a cold open draws first is not an answer: before Sol's first real one
    // there is no hass and no Gym read, so go=workout said "No workout in progress.".
    const ready = Boolean((this._data && !this._fromCache) || this._error);
    if (!dest?.tab && !ready) {
      // Sol's first answer: looked for again shortly (an address never waits more than 30 s).
      this._goSince ||= Date.now();
      if (Date.now() - this._goSince < 30_000) {
        this._goTimer = setTimeout(() => this._goRun(), 250);
        return;
      }
    }
    this._goPending = null;
    this._goSince = 0;
    if (this._sheet && this._sheet.kind !== "find") {
      if (this._sheetDirty()) return this._showToast("Finish this first, then open the link again.");
      this._closeSheet();
    }
    if (t.id === "find") return this._openFind({ query: t.query });
    if (this._sheet?.kind === "find") this._closeSheet();
    // An overlay's parent page first: its tab and page are under the overlay, so
    // its Back names them and lands there, wherever the app was before.
    const under = dest?.under ? solFindLinks.dest(dest.under) : null;
    if (under?.tab) this._findNav(under.tab, under.view, null, null);
    return this._findOpenDest(t.id, null);
  }
}

// Find adds itself to the panel here, after panel/index.js (the order in main.js), so the shell's mix
// list stays as it is.
mix(SolAppPanel, FindMethods);
