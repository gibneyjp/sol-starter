// Home tab: rooms, tiles, remote and system.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { esc, num } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { solMascot } from "../art.js";

// Sticker colours, given out in a fixed order: scenes by their place in the config, rooms by
// their place in the room list. Modes are grape and System is sun (tomato when critical).
const SCENE_COLOURS = ["sun", "sky", "grape", "pink", "mint", "tomato"];
const ROOM_COLOURS = ["sky", "mint", "pink", "tomato", "sun"];

export class HomeMethods {
  // One visit to Home (nothing moves under a finger). Everything on Home whose presence,
  // order or shape could follow a device or the clock is decided once per visit and kept until
  // the next one: which tiles a room holds and whether it is a grid or the one-line offline card,
  // the scene order, whether Last night shows, the critical banner's place,
  // a room's temperature line and its All off pill. A visit starts on a tab change to Home, when
  // the app comes back to the front (index.js calls _lateReset, which clears _lateFrozen; the
  // first render after that sees it empty), and during a pull to refresh. The 4 AM rollover is not
  // a visit on its own, so an open Home does not reflow at 04:00.
  _homeVisit() {
    const fresh =
      !this._homeV ||
      !String(this._secKeys || "").startsWith("home|") ||
      !this._lateFrozen ||
      this._pullLoading;
    this._todayLate?.();
    if (fresh) {
      const h = new Date().getHours();
      this._homeV = {
        rooms: {},
        scenes: null,
        modes: null,
        night: h >= 4 && h < 12 && this._nightKnows(),
        attn: null,
      };
    }
    return this._homeV;
  }

  _renderHome() {
    const title = this._homeTitle();
    // Entering Home starts fresh, so tiles don't animate changes that happened elsewhere.
    if (!String(this._secKeys || "").startsWith("home|")) this._tileSeen = {};
    const v = this._homeVisit();
    // Travel mode: one status row and the switch, nothing else (panel/travel.js).
    if (this._tvOn()) return title + this._tvHome();
    // The page is a list of named parts, each its own section (see _patchSections). On a phone
    // they stack in this order; on desktop the banner, Last night, Scenes, System and the
    // hint become one side column (section "hside") beside the rooms and Modes.
    const parts = [];
    const part = (key, html) => parts.push({ key, html });
    // Its own section. Whether the critical banner has a place is decided once per visit: a
    // problem that starts while Home is open shows on the bell and the System row (and the banner
    // on the next visit); one that clears keeps the banner's place, saying so, until then.
    part("attn", this._homeAttn(v));
    part("night", this._renderNight());
    queueMicrotask(() => this._loadHomeHistory());
    // Pinned rooms (the bedroom) come first, then Scenes and Modes, then the other rooms.
    const rooms = this._homeRooms();
    const roomParts = (pinned) =>
      rooms.forEach((room, ri) =>
        Boolean(room.pin) === pinned ? part(`room-${ri}`, this._renderRoom(room, ri)) : null,
      );
    roomParts(true);
    // Scenes sit in one swipeable row instead of rows of tiles. An entry with `mode` is that
    // mode's switch as a chip (focus mode lives here and under Modes). Which chips and their
    // time-of-day order (orderScenes: morning, evening) are decided once per visit, so the
    // row never reorders at 04:00, 11:00 or 19:00 on an open screen. The row holds every
    // CONFIGURED chip, loaded or not; one whose entity Home Assistant hasn't loaded yet is drawn in
    // the offline look in its place and comes alive there, so the row never gains a chip.
    const conf = this._config.quick_actions || [];
    if (!v.scenes) {
      const have = conf.filter((q) => (q.mode ? this._modeConf(q.mode) : q.entity));
      // Mode chips (focus) go last. The focus chip keeps room for its time left, and first
      // in the row it left one scene in view at 375 pt; last, the scenes come first.
      const ordered = solAppLogic.orderScenes(have);
      v.scenes = [...ordered.filter((q) => !q.mode), ...ordered.filter((q) => q.mode)].map((q) =>
        conf.indexOf(q),
      );
    }
    const quick = v.scenes.map((i) => conf[i]).filter((q) => q && (!q.mode || this._modeConf(q.mode)));
    // Each scene keeps one sticker colour, picked by its place in the config (not the time-of-day
    // order), so a chip doesn't change colour as the day goes on.
    const colour = (q) => SCENE_COLOURS[Math.max(0, conf.indexOf(q)) % SCENE_COLOURS.length];
    part(
      "scenes",
      quick.length
        ? `<h2 class="hh">Scenes</h2><div class="chips scenes">${quick.map((q) => (q.mode ? this._modeChip(q) : this._sceneChip(q, colour(q)))).join("")}</div>`
        : "",
    );
    // Modes are switched rarely, but more often than the rooms below them. Every configured mode,
    // a missing one drawn offline, so the fold's summary line and grid keep their shape.
    const modeConf = this._config.modes || [];
    if (!v.modes) v.modes = modeConf.map((m, i) => (m.entity ? i : -1)).filter((i) => i >= 0);
    const modes = v.modes.map((i) => modeConf[i]).filter(Boolean);
    let modesHtml = "";
    // Travel mode's switch sits with the modes; whether it has a place is decided once per visit.
    v.travel ??= this._tvFeature();
    if (modes.length || v.travel) {
      const on = modes.filter((m) => this._isOn(this._hass.states[m.entity])).length;
      // Folded until the user opens it (then remembered): the rooms below come up a screen.
      const open = this._foldOpen("modes", false);
      const head = this._homeFold({
        key: "modes",
        def: false,
        open,
        title: "Modes",
        sub: on ? `${on} on` : "all off",
        icon: "mdi:tune-variant",
        colour: "grape",
      });
      modesHtml = open
        ? `${head}${this._foldBody("modes", `<div class="tiles${this._tilesOne()}">${modes.map((m) => this._tile(m, true)).join("")}${v.travel ? this._tvTile() : ""}</div>`)}`
        : head;
    }
    part("modes", modesHtml);
    roomParts(false);
    if (!rooms.length) part("norooms", this._homeNoRooms());
    part("system", this._renderSystem());
    // Devices in folded rooms (and offline rooms drawn as one line) aren't drawn as tiles, but
    // their state is still recorded, so unfolding a room later doesn't replay old changes.
    const seen = (this._tileSeen ||= {});
    for (const room of rooms)
      for (const e of room.entities || [])
        if (e.entity && this._hass.states[e.entity]) seen[e.entity] = this._tileSig(e.entity);
    for (const m of modes) seen[m.entity] = this._tileSig(m.entity);
    // The how-to line is shown until the first time a device's full controls are opened.
    if (this._readPref("home-hint-seen", "") !== "1")
      part(
        "hint",
        `<p class="hint">Tap the icon to switch. Tap the name, or press and hold any tile or scene, for full controls.</p>`,
      );
    const mark = (list) => list.map((x) => this._sec(x.key) + x.html).join("");
    if (!this._isDesktop()) return title + mark(parts);
    const SIDE = new Set(["attn", "night", "scenes", "system", "hint"]);
    return (
      title +
      this._sec("hside") +
      parts
        .filter((x) => SIDE.has(x.key))
        .map((x) => x.html)
        .join("") +
      mark(parts.filter((x) => !SIDE.has(x.key)))
    );
  }

  // The rooms to draw. While the panel's config names none of its own, the example rooms
  // (constants.js) show only if this Home Assistant really has one of their devices, so a new
  // install gets the note below instead of tiles for things that are not there.
  _homeRooms() {
    const rooms = this._config.rooms || [];
    if (!this._exampleRooms) return rooms;
    return rooms.some((r) => (r.entities || []).some((e) => this._hass.states[e.entity])) ? rooms : [];
  }

  _homeNoRooms() {
    return `<div class="card empty pgstate"><ha-icon icon="mdi:home-plus-outline" aria-hidden="true"></ha-icon><b>Add your rooms</b><span>List your rooms and devices under config in packages/sol_app.yaml, then restart Home Assistant.</span></div>`;
  }

  // The critical banner on Home, placed once per visit. While a problem is critical it is the
  // usual slim banner (today.js _attentionBanner); if it clears before the next visit the same
  // place reads "All clear now" (one line, the same height) and still opens the details.
  _homeAttn(v) {
    const html = this._attentionBanner();
    if (v.attn == null) v.attn = Boolean(html);
    if (!v.attn || html) return v.attn ? html : "";
    return `<button class="banner slim" data-act="attention" aria-label="All clear now. Open details"><ha-icon icon="mdi:check-circle-outline"></ha-icon><b>All clear now</b><ha-icon class="chev" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
  }

  // The header, in the pattern Plan and Progress share: "Home" with the small mascot, the
  // date at the right (short form when the long one doesn't fit, none at large text), then the
  // activity, bell and refresh buttons. _topbar's parts are laid out in that row by .home-head
  // (styles-home.js).
  _homeTitle() {
    const bar = this._topbar(
      "Sol Home",
      "Home",
      `<button class="iconbtn" data-act="activity" aria-label="Today's activity"><ha-icon icon="mdi:history"></ha-icon></button>`,
    );
    const top = bar.slice(0, bar.indexOf('<div class="eyebrow">')).trim();
    const stale = bar.slice(bar.indexOf("</h1>") + 5);
    const now = new Date();
    const date = this._headDate(
      now.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" }),
      now.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    );
    return `<div class="home-head"><h1>Home</h1>${solMascot(this.hasAttribute("dark"), "small")}${date}${top}</div>${stale}`;
  }

  // A collapsible Home section (a room or Modes). Open, it is a heading with the controls under
  // it; folded, it is one outlined card: a round sticker badge, the name, a one-line summary and
  // a chevron. Both are the same fold button (data-act="fold"), so _toggleFold works unchanged.
  // `off` (a room where nothing answers) draws the badge in the offline look instead of a sticker.
  _homeFold({ key, def, open, title, sub = "", icon, colour, temp = "", trail = "", off = false }) {
    const attrs = `data-act="fold" data-fold="${esc(key)}"${def ? "" : ' data-def="0"'} aria-expanded="${open}"${open ? ` aria-controls="${this._foldId(key)}"` : ""}`;
    const chev = `<ha-icon class="chev" icon="mdi:chevron-down" aria-hidden="true"></ha-icon>`;
    if (open)
      return `<div class="roomhead"><div class="rh-main"><h2><button class="foldbtn" ${attrs}><span class="ft">${esc(title)}</span>${chev}</button></h2>${temp}</div>${trail}</div>`;
    return `<h2 class="fc-h"><button class="fc foldcard" ${attrs}><span class="fc-badge ${off ? "off" : `c-${colour}`}" aria-hidden="true"><ha-icon icon="${esc(icon)}"></ha-icon></span><span class="fc-main"><span class="ft">${esc(title)}</span>${sub ? `<span class="fc-sub">${esc(sub)}</span>` : ""}</span>${chev}</button></h2>`;
  }

  // A room's badge icon: its own `icon`, else a guess from the name (decoration only).
  _roomIcon(room) {
    if (room.icon) return room.icon;
    const n = String(room.name || "").toLowerCase();
    const guess = [
      [/bed/, "mdi:bed-outline"],
      [/bath|shower/, "mdi:water-outline"],
      [/kitchen/, "mdi:silverware-fork-knife"],
      [/out|garden|yard|porch|patio/, "mdi:pine-tree"],
      [/living|lounge/, "mdi:sofa-outline"],
      [/office|study|desk/, "mdi:desk"],
    ].find(([re]) => re.test(n));
    return guess ? guess[1] : "mdi:home-outline";
  }

  // A scene chip: a sticker in its own colour. It pulses while the call is in flight, then shows
  // a check for a moment.
  // A chip whose script or scene Home Assistant hasn't loaded is drawn disabled in the
  // offline look (same size, same place) and sends nothing until it is there.
  _sceneChip(q, colour = "sun") {
    const off = !this._hass.states[q.entity];
    const pending = !off && this._busy.has(`entity:${q.entity}`);
    const done = !off && !pending && Date.now() - (this._sceneDone?.[q.entity] || 0) < 1500;
    const icon = done ? "mdi:check-circle" : q.icon || "mdi:play";
    return `<button class="chip scene c-${colour} ${off ? "off" : ""} ${pending ? "pending" : ""} ${done ? "done" : ""}" data-act="scene" data-entity="${esc(q.entity)}" data-press="1" aria-busy="${pending}"${off ? ` disabled aria-label="${esc(q.name)}, offline"` : ""}><ha-icon icon="${esc(icon)}"></ha-icon>${esc(q.name)}${done ? `<span class="sr">, sent</span>` : ""}</button>`;
  }

  _modeConf(entity) {
    return (this._config.modes || []).find((m) => m.entity === entity) || null;
  }

  // A mode as a scene chip: it switches exactly like the mode's tile icon (through its `action`
  // script when it has one) and is tinted while on. A mode with the focus sheet shows the time
  // left in a session, and press-and-hold opens that sheet for a timed session.
  _modeChip(q) {
    const m = this._modeConf(q.mode);
    if (!m) return "";
    // A chip placed for this visit keeps its place if its entity goes missing (drawn offline).
    // A mode not loaded yet at the visit's start is drawn the same way, and its tap goes to
    // the plain toggle (which refuses a missing entity) rather than through its `action` script.
    const missing = !this._hass.states[m.entity];
    const state = this._hass.states[m.entity] || {
      entity_id: m.entity,
      state: "unavailable",
      attributes: {},
    };
    const on = this._isOn(state);
    const offline = state.state === "unavailable" || state.state === "unknown";
    const name = q.name || m.name || state.attributes.friendly_name || m.entity;
    const icon = q.icon || m.icon || this._defaultIcon(m.entity, on);
    const viaAction = !missing && m.action && this._hass.states[m.action];
    const act = viaAction
      ? `data-act="press" data-entity="${esc(m.action)}"`
      : m.readonly && !missing
        ? `data-act="more" data-entity="${esc(m.entity)}"`
        : `data-act="toggle" data-entity="${esc(m.entity)}"`;
    const pending = this._busy.has(`entity:${viaAction ? m.action : m.entity}`);
    const timed = this._focusTimed(m);
    const left = timed && on ? this._focusLeft() : "";
    const hold = timed ? ` data-hold="focus-sheet"` : ` data-info="${esc(m.entity)}"`;
    const spoken = `${name}, ${offline ? "offline" : on ? "on" : "off"}${left ? `, ${left} left` : ""}${timed ? ". Press and hold for a timed session" : ""}`;
    // A focus chip is always as wide as its longest state ("On" with the most minutes a
    // session can have left), so "23 min" coming and going never nudges the chips beside it. The
    // hidden sizer holds that width; the time left is drawn over it.
    let tail = "";
    if (timed) {
      const most = Math.max(
        10,
        ...(this._config.focus?.minutes || [25, 50, 90]).map(Number).filter(Number.isFinite),
      );
      const sizer = `${String(most).replace(/\d/g, "0")} min`;
      tail = `<span class="left" aria-hidden="true"><span class="lw">${esc(sizer)}</span><span class="lv">${esc(left)}</span></span>`;
    }
    return `<button class="chip modechip ${on ? "on" : ""} ${offline ? "off" : ""} ${pending ? "pending" : ""}" ${act} data-press="1"${hold} aria-pressed="${on}" aria-busy="${pending}" aria-label="${esc(spoken)}"><ha-icon icon="${esc(icon)}"></ha-icon>${esc(name)}${tail}</button>`;
  }

  // The press itself shows at once: _callEntity redraws the chip as pending before it calls.
  async _pressScene(entity) {
    // A chip drawn for a script Home Assistant hasn't loaded yet sends nothing.
    if (!entity || !this._hass?.states[entity] || this._busy.has(`entity:${entity}`)) return;
    const ok = await this._callEntity(entity);
    if (!ok) return;
    (this._sceneDone ||= {})[entity] = Date.now();
    // The chip stays busy for a moment after the call; draw the check once it clears, then remove it.
    setTimeout(() => this._queueRender(), 350);
    setTimeout(() => this._queueRender(), 1600);
  }

  // The room's temperature as plain text for a folded room's summary, or "".
  _roomTempText(room) {
    const c = (this._config.climate || []).find((x) => x.name === room.name);
    const t = c && this._hass.states[c.temperature];
    return t && t.state !== "unavailable" && t.state !== "unknown" ? this._fmtState(t) : "";
  }

  // The room's temperature line under its name. Whether the line has a place is decided per visit
  // (`keep`): while the thermometer is offline it reads "–" in the same place, so the tiles below
  // don't move up and down with it. The text is one line (styles-home.js .temp .tt).
  // The button is one width for the whole visit, whether it reads "–" or "71°F ↗ · 42%":
  // a hidden sizer (`tsz`, decided per visit by _roomTempSizer) holds its longest text and the
  // reading is drawn over it, as the focus chip does. So no point of the room header turns from
  // "fold the room" into "show history" when the thermometer comes or goes.
  _roomClimate(room, keep = false, tsz = null) {
    const c = (this._config.climate || []).find((x) => x.name === room.name);
    if (!c) return "";
    const t = this._hass.states[c.temperature];
    const h = c.humidity && this._hass.states[c.humidity];
    const stack = (list) => `<span class="tws">${list.map((x) => `<span>${esc(x)}</span>`).join("")}</span>`;
    const sizer = tsz
      ? `<span class="tw" aria-hidden="true">${stack(tsz.t)}<span class="tw-arrow"></span>${tsz.h.length ? ` · ${stack(tsz.h)}` : ""}</span>`
      : "";
    const wrap = (text) =>
      tsz
        ? `<span class="tt tsized">${sizer}<span class="tv">${text}</span></span>`
        : `<span class="tt">${text}</span>`;
    if (!t || t.state === "unavailable" || t.state === "unknown")
      return keep
        ? `<button class="temp off" data-act="more" data-entity="${esc(c.temperature)}" aria-label="Temperature unavailable, show history">${wrap("–")}</button>`
        : "";
    // Rising or falling over the last 3 hours (a degree or more); the graph is one tap away.
    const tr = this._homeHist?.trends?.[c.temperature] || "";
    const arrow = tr
      ? `<ha-icon class="trend" icon="mdi:arrow-${tr === "up" ? "top-right" : "bottom-right"}" aria-hidden="true"></ha-icon>`
      : "";
    const spoken = `${this._fmtState(t)}${tr ? `, ${tr === "up" ? "rising" : "falling"}` : ""}${h && h.state !== "unavailable" ? `, ${this._fmtState(h)} humidity` : ""}, show history`;
    return `<button class="temp" data-act="more" data-entity="${esc(c.temperature)}" aria-label="${esc(spoken)}">${wrap(`${esc(this._fmtState(t))}${arrow}${h && h.state !== "unavailable" ? ` · ${esc(this._fmtState(h))}` : ""}`)}</button>`;
  }

  // The longest texts a room's temperature button can show, decided when the visit starts:
  // a generic reading ("00.0 °F", "00 %") and, if the sensors are there, their own reading with
  // every digit written as 0. The arrow's place is always kept.
  _roomTempSizer(c) {
    const live = (id) => {
      const s = id && this._hass.states[id];
      return s && s.state !== "unavailable" && s.state !== "unknown"
        ? [String(this._fmtState(s)).replace(/\d/g, "0")]
        : [];
    };
    return { t: ["00.0 °F", ...live(c.temperature)], h: c.humidity ? ["00 %", ...live(c.humidity)] : [] };
  }

  // One history read for the room thermometers and the door, at most every 10 minutes while
  // Home is open: temperature trends for the room headers, door openings for the strip.
  async _loadHomeHistory(force = false) {
    if (!this._hass || this._homeHistLoading) return;
    // A door change refreshes the count early, at most once a minute (even while reads fail).
    const dayKey = (() => {
      const d = new Date();
      if (d.getHours() < 4) d.setDate(d.getDate() - 1);
      return d.toDateString();
    })();
    const rolled = this._homeHist?.day && this._homeHist.day !== dayKey;
    const doorChanged =
      Date.parse(this._hass.states[this._doorConf()?.entity]?.last_changed || "") >
        (this._homeHist?.good || 0) && Date.now() - (this._homeHistTried || 0) > 60_000;
    if (!force && !doorChanged && !rolled && this._homeHist && Date.now() - this._homeHist.at < 600_000)
      return;
    this._homeHistTried = Date.now();
    const temps = (this._config.climate || [])
      .map((c) => c.temperature)
      .filter((id) => this._hass.states[id]);
    const door = this._doorConf()?.entity;
    const ids = [...temps, ...(door && this._hass.states[door] ? [door] : [])];
    if (!ids.length) return;
    const now = new Date();
    const dayStart = new Date(now);
    if (dayStart.getHours() < 4) dayStart.setDate(dayStart.getDate() - 1);
    dayStart.setHours(4, 0, 0, 0);
    const start = new Date(Math.min(dayStart.getTime(), now.getTime() - 3 * 3600_000));
    this._homeHistLoading = true;
    try {
      const lists = await Promise.race([
        this._hass.callApi(
          "GET",
          `history/period/${encodeURIComponent(start.toISOString())}?filter_entity_id=${encodeURIComponent(ids.join(","))}&minimal_response&no_attributes`,
        ),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 20_000)),
      ]);
      const byId = {};
      for (const list of lists || []) if (list?.[0]?.entity_id) byId[list[0].entity_id] = list;
      const trends = {};
      // A degree Fahrenheit, or about the same in Celsius.
      for (const id of temps)
        trends[id] = solAppLogic.trend(
          byId[id] || [],
          now,
          3,
          /C/.test(this._hass.states[id]?.attributes?.unit_of_measurement || "") ? 0.6 : 1,
        );
      let doorToday = null;
      if (door && byId[door]) {
        // Openings since the habit day began (the list may start earlier for the 3-hour trends).
        const list = byId[door];
        const before = list.filter((h) => Date.parse(h.last_changed) < dayStart.getTime()).pop();
        const since = [
          ...(before ? [before] : []),
          ...list.filter((h) => Date.parse(h.last_changed) >= dayStart.getTime()),
        ];
        doorToday = solAppLogic.openings(since);
      }
      // `good` is when the read started, so a door change during the request still triggers one.
      this._homeHist = {
        at: Date.now(),
        good: now.getTime(),
        day: dayStart.toDateString(),
        trends,
        door: doorToday,
      };
    } catch (_) {
      // Quietly try again on the next visit; the strip and headers work without it.
      // Keep the last good values for up to 30 minutes, never across the 4 AM rollover.
      const prev = this._homeHist;
      const fresh = prev?.good && Date.now() - prev.good < 1_800_000 && prev.day === dayStart.toDateString();
      this._homeHist = {
        at: Date.now() - 480_000,
        good: fresh ? prev.good : 0,
        day: dayStart.toDateString(),
        trends: fresh ? prev.trends : {},
        door: fresh ? prev.door : null,
      };
    } finally {
      this._homeHistLoading = false;
    }
    this._queueRender();
  }

  // Whether Home Assistant has anything Last night could tell: the bedroom thermometer, a light in
  // a room, or the door. Without one there is no card.
  _nightKnows() {
    const s = this._hass.states;
    const light = (this._config.rooms || []).some((r) =>
      (r.entities || []).some((e) => e.entity?.startsWith("light.") && s[e.entity]),
    );
    return Boolean(light || s[this._bedroomTemp()] || s[this._doorConf()?.entity]);
  }

  // Mornings (4 AM to noon): last night from 9 PM, read once per morning.
  // Whether the card shows is decided once per visit, and its size never follows the data:
  // under the facts sits an invisible copy of the longest facts this card can hold (.nl-size), so
  // the card is as tall as that from the visit's first paint. While the history is read the card
  // is a placeholder in its own style ("Reading last night…"); when the facts arrive, are read
  // again before 8 AM, or the clock passes noon, nothing below it moves. A visit that reserved the
  // place keeps it even when there is nothing to tell ("Nothing recorded overnight").
  _renderNight() {
    const v = this._homeV || {};
    if (!v.night) return "";
    // The morning this visit is about (a visit that started before noon keeps it after noon).
    const key = v.nightDay || (v.nightDay = solAppLogic.localIso(new Date()));
    // Until 8 AM the night is still going, so it reads again every 30 minutes; the last facts stay
    // on screen meanwhile.
    const have = this._night?.day === key;
    const stale =
      have && this._night.until < Date.parse(`${key}T08:00:00`) && Date.now() - this._night.at > 1_800_000;
    if ((!have || stale) && !this._nightLoading) queueMicrotask(() => this._loadNight(key));
    const unit = this._hass.states[this._bedroomTemp()]?.attributes?.unit_of_measurement || "°";
    const fact = ([icon, text]) =>
      `<span><ha-icon icon="${icon}" aria-hidden="true"></ha-icon>${esc(text)}</span>`;
    const lights = (this._config.rooms || []).some((r) =>
      (r.entities || []).some((e) => e.entity?.startsWith("light.") && this._hass.states[e.entity]),
    );
    const door = this._doorConf()?.entity;
    const longest = [
      ["mdi:thermometer", `Bedroom stayed at 00.0${unit}`],
      lights ? ["mdi:lightbulb-alert-outline", "A light stayed on all night"] : null,
      door && this._hass.states[door] ? ["mdi:door", "Door opened 00× overnight"] : null,
    ].filter(Boolean);
    const card = (cls, body) =>
      `<div class="card night${cls}" role="group" aria-labelledby="night-title"><div class="eyebrow" id="night-title">Last night</div><div class="nl-box"><div class="nl nl-size" aria-hidden="true">${longest.map(fact).join("")}</div><div class="nl">${body}</div></div></div>`;
    if (!have) {
      v.nightPh = true;
      const msg =
        this._nightFailed === key
          ? "Couldn't read last night yet. Sol tries again in a minute."
          : "Reading last night…";
      return card(" ph", `<span class="nph">${esc(msg)}</span>`);
    }
    const r = this._night.report || {};
    const lines = [];
    if (r.temp)
      lines.push([
        "mdi:thermometer",
        r.temp.min === r.temp.max
          ? `Bedroom stayed at ${r.temp.min}${unit}`
          : `Bedroom ${r.temp.min}–${r.temp.max}${unit}`,
      ]);
    if (r.lightsOff)
      lines.push([
        "mdi:lightbulb-off-outline",
        `Lights off at ${new Date(r.lightsOff).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`,
      ]);
    if (r.lightLeftOn) lines.push(["mdi:lightbulb-alert-outline", "A light stayed on all night"]);
    if (r.doorOpenings != null)
      lines.push([
        "mdi:door",
        r.doorOpenings ? `Door opened ${r.doorOpenings}× overnight` : "Door stayed closed",
      ]);
    // A visit that opened with the facts already read and none to tell has no card (not even if a
    // later read finds some); one that showed the placeholder keeps the place and says so.
    if (!lines.length && !v.nightPh) {
      v.night = false;
      return "";
    }
    if (!lines.length) lines.push(["mdi:weather-night", "Nothing recorded overnight"]);
    // One compact card: the facts flow side by side instead of a row each.
    return card("", lines.map(fact).join(""));
  }

  _bedroomTemp() {
    return (this._config.climate || []).find((c) => /bed/i.test(c.name || ""))?.temperature || null;
  }

  async _loadNight(day) {
    this._nightLoading = true;
    const now = new Date();
    let from = new Date(now);
    from.setDate(from.getDate() - 1);
    from.setHours(21, 0, 0, 0);
    // Last night's recorded bedtime (Done for tonight), if it falls between 6 PM and 4 AM.
    // The helper's timestamp attribute is epoch seconds, so no timezone parsing.
    const bed = Number(this._hass.states[this._config.bedtime]?.attributes?.timestamp) * 1000;
    const sixPm = new Date(from);
    sixPm.setHours(18, 0, 0, 0);
    const fourAmToday = new Date(now);
    fourAmToday.setHours(4, 0, 0, 0);
    if (Number.isFinite(bed) && bed >= sixPm.getTime() && bed <= fourAmToday.getTime()) from = new Date(bed);
    const fourAm = new Date(now);
    fourAm.setHours(4, 0, 0, 0);
    const temp = this._bedroomTemp();
    const door = this._doorConf()?.entity;
    const lights = (this._config.rooms || [])
      .flatMap((r) => r.entities || [])
      .map((e) => e.entity)
      .filter((id) => id && id.startsWith("light."));
    const ids = [temp, door, ...lights].filter((id) => id && this._hass.states[id]);
    let report = null;
    try {
      if (ids.length) {
        const lists = await Promise.race([
          this._hass.callApi(
            "GET",
            `history/period/${encodeURIComponent(from.toISOString())}?filter_entity_id=${encodeURIComponent(ids.join(","))}&end_time=${encodeURIComponent(now.toISOString())}&minimal_response&no_attributes`,
          ),
          new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 20_000)),
        ]);
        const byId = {};
        for (const list of lists || []) if (list?.[0]?.entity_id) byId[list[0].entity_id] = list;
        // Temperature and door up to 8 AM (or now); "lights off" only counts until 4 AM.
        const eight = new Date(now);
        eight.setHours(8, 0, 0, 0);
        report = solAppLogic.nightReport({
          temp: byId[temp] || [],
          door: byId[door] || [],
          lights: Object.fromEntries(lights.map((id) => [id, byId[id] || []])),
          from,
          to: now < eight ? now : eight,
          lightsTo: now < fourAm ? now : fourAm,
        });
      }
      this._night = { day, report, at: Date.now(), until: Date.now() };
    } catch (_) {
      // Try again on the next visit after a minute or so; the card is optional.
      setTimeout(() => (this._nightLoading = false), 60_000);
      // The placeholder says so (same place, same size).
      this._nightFailed = day;
      this._queueRender();
      return;
    }
    this._nightLoading = false;
    this._queueRender();
  }

  // Whether a mode opens the focus sheet: it asks for it (`sheet: "focus"`) and Home Assistant has
  // the script that starts a timed session. Otherwise it is a plain switch.
  _focusTimed(conf) {
    return conf.sheet === "focus" && Boolean(this._hass.states[this._config.focus?.start]);
  }

  // Minutes left in a running focus session, as "23 min", or "" when none is running.
  _focusLeft() {
    const t = this._hass.states[this._config.focus?.timer];
    if (t?.state !== "active" || !t.attributes.finishes_at) return "";
    const mins = Math.max(0, Math.ceil((Date.parse(t.attributes.finishes_at) - Date.now()) / 60_000));
    return `${mins} min`;
  }

  _renderFocusSheet() {
    const f = this._config.focus || {};
    const on = this._hass.states[f.mode]?.state === "on";
    const left = this._focusLeft();
    const canTime = Boolean(this._hass.states[f.start]);
    let body = `<h3 id="sheet-title">Focus mode</h3><p>${on ? (left ? `On, ${esc(left)} left. It ends on its own.` : "On until you stop it.") : canTime ? "Focus mode is also a deep work session. Pick a length and it ends on its own." : "Focus mode is also a deep work session."}</p>`;
    if (canTime) {
      body += `<div class="chips" style="margin:8px 0 4px;padding:0">${(f.minutes || [25, 50, 90])
        .map(
          (m) =>
            `<button class="chip" data-act="focus-start" data-minutes="${Number(m)}" ${this._busy.has("focus") ? "disabled" : ""}>${on ? `Set to ${Number(m)} min` : `${Number(m)} min`}</button>`,
        )
        .join("")}</div>`;
    }
    body += `<div class="actions">${on ? `<button class="btn primary" data-act="focus-stop">End focus now</button>` : `<button class="btn" data-act="focus-open">Until I stop it</button>`}</div>`;
    return body;
  }

  async _focusStart(minutes) {
    const f = this._config.focus;
    if (this._busy.has("focus")) return;
    this._busy.add("focus");
    this._queueRender();
    try {
      await this._service("script", "turn_on", { entity_id: f.start, variables: { minutes } });
      this._closeSheet();
      this._showToast(`Focus for ${minutes} minutes`);
    } catch (error) {
      this._showToast(this._errorMessage(error));
    } finally {
      this._busy.delete("focus");
      this._queueRender();
    }
  }

  _doorConf() {
    return (this._config.modes || []).find(
      (m) => m.entity.startsWith("binary_sensor.") && /door/.test(m.entity),
    );
  }

  _renderRoom(room, ri) {
    // Devices are entries with an `entity` (loaded or not); entries with `sheet` are tiles that open
    // a sheet (the remote) and never count as on, off or offline.
    // Which entries a room holds, whether its heading has a temperature line and an All
    // off pill, and whether it is a grid or the one-line offline card are decided once per
    // visit (_homeVisit) and kept until the next one, whatever the devices do meanwhile.
    const v = this._homeV || (this._homeV = { rooms: {} });
    const all = room.entities || [];
    let rv = v.rooms[ri];
    if (!rv) {
      // The CONFIGURED entries, whether Home Assistant has loaded them or not (after a
      // restart integrations arrive late). One that is missing is drawn in its slot in the offline
      // look and comes alive in place, so the grid's shape follows the configuration only.
      const idx = all.map((e, i) => (e.entity || this._sheetAct(e.sheet) ? i : -1)).filter((i) => i >= 0);
      const climate = (this._config.climate || []).find((x) => x.name === room.name);
      // All off has a place when the room has a light or switch it may turn off (no `confirm`, and
      // a state that is reported, not assumed, or not loaded yet): the pill is always there,
      // disabled while nothing is on.
      const offable = idx.some((i) => {
        const e = all[i];
        const s = e.entity && this._hass.states[e.entity];
        return (
          e.entity &&
          !e.confirm &&
          ["light", "switch"].includes(e.entity.split(".")[0]) &&
          !s?.attributes?.assumed_state
        );
      });
      rv = v.rooms[ri] = {
        idx,
        temp: Boolean(climate),
        tsz: climate ? this._roomTempSizer(climate) : null,
        offable,
        grid: null,
      };
    }
    const items = rv.idx.map((i) => all[i]).filter(Boolean);
    const entities = items.filter((e) => e.entity);
    if (!items.length) return "";
    // An entity that went missing during the visit counts (and is drawn) as offline.
    const states = entities.map(
      (e) => this._hass.states[e.entity] || { entity_id: e.entity, state: "unavailable", attributes: {} },
    );
    const offline = states.filter((s) => s.state === "unavailable" || s.state === "unknown").length;
    const allOffline = entities.length > 0 && offline === entities.length;
    const onCount = states.filter((s) => this._isOn(s)).length;
    const offTargets = this._roomOffTargets(room);
    // Rooms fold away (remembered on the phone); a folded room still says what's on.
    // Keyed by position and name, so two rooms with one name keep their own fold; a fold saved
    // under the older name-only key is still honoured until the room is toggled again.
    // A `collapsed` room starts folded on every app open; unfolding it lasts for the session
    // only ("s:" keys are never saved, see _setFold).
    const key = room.collapsed ? `s:room:${ri}:${room.name}` : `room:${ri}:${room.name}`;
    const def = room.collapsed ? false : this._folds()[`room:${room.name}`] !== 0;
    const open = this._foldOpen(key, def);
    const state = onCount ? `${onCount} on` : allOffline ? "offline" : "all off";
    const n = offTargets.length;
    // With nothing All off may send, a device whose state is only assumed (an infrared device)
    // can still read on; the disabled pill says so instead of "nothing to turn off".
    const maybe = n ? [] : this._roomAssumedOn(room);
    const offLabel = n
      ? `Turn off ${n} ${room.name} lights and switches`
      : maybe.length
        ? `All off: ${maybe.join(" and ")} may still be on`
        : `All off: nothing in ${room.name} to turn off`;
    const trail =
      open && rv.offable
        ? `<button class="alloff" data-act="room-off" data-room="${ri}"${n ? "" : " disabled"} aria-label="${esc(offLabel)}"><ha-icon icon="mdi:power" aria-hidden="true"></ha-icon>All off</button>`
        : "";
    // Folded, the summary line says the temperature and what's on; the button reads it once with
    // the name. Open, the temperature is its own button (history) under the name.
    const temp = this._roomTempText(room);
    const colour = ROOM_COLOURS[ri % ROOM_COLOURS.length];
    const head = this._homeFold({
      key,
      def,
      open,
      title: room.name,
      sub: [temp, state].filter(Boolean).join(", "),
      icon: this._roomIcon(room),
      colour,
      temp: open && rv.temp ? this._roomClimate(room, true, rv.tsz) : "",
      trail,
      off: allOffline,
    });
    if (!open) return head;
    // A room where nothing answers is one quiet line, not a grid of greyed-out tiles, when it is
    // like that as the visit starts (or as the room is first unfolded in it). A room drawn as a
    // grid stays a grid for the visit, its tiles in the offline look; a room drawn as the
    // line stays the line, saying when the devices are back.
    if (rv.grid == null) rv.grid = !allOffline;
    if (!rv.grid && !this._expandedRooms.has(String(ri))) {
      const all = entities.length;
      const plural = (k) => `${k} device${k === 1 ? "" : "s"}`;
      const lines = [
        [`${plural(offline)} offline`, `${plural(all)} offline`, `${plural(all)} back online`],
        [
          offline
            ? "Usually means the wall switch is off. Tap to show them."
            : "The wall switch is back on. Tap to show them.",
          "Usually means the wall switch is off. Tap to show them.",
          "The wall switch is back on. Tap to show them.",
        ],
      ];
      // Each line is drawn over invisible copies of its other wordings, so the card is the same
      // height whether the devices are away or back (the line it stays for the visit).
      const line = ([shown, ...others], cls) =>
        `<div class="${cls} stk">${others.map((o) => `<span aria-hidden="true">${esc(o)}</span>`).join("")}<span>${esc(offline ? shown : others[1])}</span></div>`;
      return `${head}<div class="card fold offline-card" id="${this._foldId(key)}"><button class="offline" data-act="room-expand" data-room="${ri}"><ha-icon icon="mdi:lan-disconnect"></ha-icon><div class="main">${line(lines[0], "ml")}${line(lines[1], "sub")}</div></button></div>`;
    }
    // SAFETY: nothing in the room changes shape with a device's
    // state. Which tiles the grid holds is fixed for the visit, so a tap that switches one device
    // can never slide another (a heater, say) under the next tap; the blinds' presets always have
    // their place (disabled while the blinds are offline). The remote has no keys on
    // the page: its tile keeps its slot and turns sun while its device is on.
    const tilesHtml = items.map((e) => (e.entity ? this._tile(e, true) : this._sheetTile(e))).join("");
    const cover = items.find((e) => e.entity && e.entity.startsWith("cover."));
    const presets = cover ? this._coverPresets(cover) : "";
    return `${head}<div class="fold" id="${this._foldId(key)}"><div class="tiles${this._tilesOne()}">${tilesHtml}</div>${presets}</div>`;
  }

  // The room's blinds (its first cover tile whose entity exists), or null. The presets follow
  // the configured tile, so they always command the same entity the tile shows.
  _roomCover(room) {
    return (
      (room.entities || []).find(
        (e) => e.entity && e.entity.startsWith("cover.") && this._hass.states[e.entity],
      ) || null
    );
  }

  // One row of three 44pt chips under the room's tiles: Open, Half, Closed. The chip matching the
  // position is selected; offline, the chips stay in place but are disabled, so nothing below
  // them moves. A second chip is the way back, so there is no Undo.
  _coverPresets(conf) {
    const state = this._hass.states[conf.entity] || { state: "unavailable", attributes: {} };
    const off = state.state === "unavailable" || state.state === "unknown";
    const pos = off ? null : num(state.attributes.current_position);
    const name = conf.name || state.attributes.friendly_name || conf.entity;
    const chips = [
      ["open", "Open", 100],
      ["half", "Half", 50],
      ["closed", "Closed", 0],
    ].map(([preset, label, at]) => {
      const on = pos === at;
      const pending = this._busy.has(`cover-preset:${conf.entity}:${preset}`);
      return `<button class="chip${on ? " on" : ""}${pending ? " pending" : ""}" data-act="cover-preset" data-entity="${esc(conf.entity)}" data-preset="${preset}" aria-pressed="${on}" aria-busy="${pending}"${off ? " disabled" : ""}>${label}</button>`;
    });
    // A round blinds badge first (decoration), so the three words read as the blinds'.
    const badge = `<span class="cv-ic" aria-hidden="true"><ha-icon icon="${esc(conf.icon || "mdi:curtains")}"></ha-icon></span>`;
    return `<div class="covrow${off ? " off" : ""}" role="group" aria-label="${esc(`${name} position${off ? ", offline" : ""}`)}">${badge}${chips.join("")}</div>`;
  }

  // A blinds preset chip: open, half (50%) or closed, on the configured cover only. Nothing
  // else can be sent from here (never a switch).
  async _coverPreset(entity, preset) {
    const call = {
      open: ["open_cover", {}],
      half: ["set_cover_position", { position: 50 }],
      closed: ["close_cover", {}],
    }[preset];
    const conf = (this._config.rooms || []).map((r) => this._roomCover(r)).find((c) => c?.entity === entity);
    const state = this._hass?.states[entity];
    if (!call || !conf || !state || state.state === "unavailable" || state.state === "unknown") return;
    const key = `cover-preset:${entity}:${preset}`;
    if (this._busy.has(key)) return;
    this._busy.add(key);
    this._queueRender();
    this._haptic("light");
    try {
      await this._service("cover", call[0], { entity_id: entity, ...call[1] });
    } catch (error) {
      this._haptic("failure");
      const name = solAppLogic.shortName(conf.name || state.attributes.friendly_name || "the blinds");
      this._showToast(
        `Couldn't ${{ open: "open", half: "half-close", closed: "close" }[preset]} ${name}. ${solAppLogic.sentence(this._errorMessage(error))}`,
      );
    } finally {
      setTimeout(() => {
        this._busy.delete(key);
        this._queueRender();
      }, 300);
    }
  }

  // The remote's device (`remote.state`), or null.
  _remoteState() {
    return this._hass.states[this._config.remote?.state] || null;
  }

  // One tile a row at large text sizes, at the same text scale as Today's grid (today.js oneCol).
  _tilesOne() {
    return (Number(this.style.getPropertyValue("--u")) || 1) >= 1.3 ? " one" : "";
  }

  // Room entries that open a sheet instead of switching a device: { sheet, name, icon }.
  _sheetAct(sheet) {
    return { remote: "remote", focus: "focus-sheet" }[sheet] || null;
  }

  _sheetTileReady(e) {
    if (!this._sheetAct(e.sheet)) return false;
    if (e.sheet === "remote")
      return Boolean(this._config.remote && this._hass.states[this._config.remote.ok]);
    return Boolean(this._hass.states[this._config.focus?.mode]);
  }

  // One button: the whole tile opens the sheet. No state line. The remote's tile is drawn in the
  // active (sun) sticker look while its device is on, so the eye finds it; only its
  // colours change, never its size or place.
  _sheetTile(e) {
    const name = e.name || (e.sheet === "remote" ? this._config.remote?.name || "Remote" : "Focus mode");
    const icon = e.icon || (e.sheet === "remote" ? "mdi:remote" : "mdi:target");
    const on = e.sheet === "remote" && this._isOn(this._remoteState());
    // Kept in its slot in the offline look while what it controls hasn't loaded.
    const off = !on && !this._sheetTileReady(e);
    return `<button class="tile sheettile${on ? " on" : ""}${off ? " unavailable" : ""}" data-act="${this._sheetAct(e.sheet)}" aria-haspopup="dialog" aria-label="${esc(name)}${on ? ", on" : off ? ", offline" : ""}, opens its controls"><span class="ic" aria-hidden="true"><ha-icon icon="${esc(icon)}"></ha-icon></span><span class="nm">${esc(name)}</span><ha-icon class="go" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
  }

  // "All off" covers lights and switches whose state is reported, not assumed: an IR device's
  // assumed state can be wrong, and turning it "off" could send a power toggle that turns it on.
  _roomOffTargets(room) {
    return (room.entities || [])
      .filter((e) => e.entity && !e.confirm)
      .map((e) => this._hass.states[e.entity])
      .filter(
        (s) =>
          s &&
          ["light", "switch"].includes(s.entity_id.split(".")[0]) &&
          s.state === "on" &&
          !s.attributes.assumed_state,
      )
      .map((s) => s.entity_id);
  }

  // The names of the room's lights and switches that read on but whose state is only assumed
  // (an IR device): All off never sends them "off", so it names them instead.
  _roomAssumedOn(room) {
    return (room.entities || [])
      .filter((e) => e.entity && !e.confirm && ["light", "switch"].includes(e.entity.split(".")[0]))
      .filter((e) => {
        const s = this._hass.states[e.entity];
        return s && s.state === "on" && s.attributes.assumed_state;
      })
      .map((e) => e.name || this._hass.states[e.entity].attributes.friendly_name || e.entity);
  }

  // Undo turns back on only what it may: a `no_undo` entry stays off
  // (logic.js undoTargets), and the toast says so.
  async _roomOff(ri) {
    const room = (this._config.rooms || [])[ri];
    if (!room) return;
    const targets = this._roomOffTargets(room);
    if (!targets.length) return;
    const key = `room-off:${ri}`;
    if (this._busy.has(key)) return;
    this._busy.add(key);
    this._haptic("light");
    // A device whose state is only assumed (an infrared device) is never sent "off" (its power
    // key is a toggle), so if it reads on, the toast names it instead of leaving it out silently.
    // Read as the tap lands, before the call (a state update can arrive while it travels).
    const assumedOn = this._roomAssumedOn(room);
    const still = assumedOn.length ? ` · ${assumedOn.join(" and ")} may still be on` : "";
    try {
      await this._service("homeassistant", "turn_off", { entity_id: targets });
      const { undo, held } = solAppLogic.undoTargets(targets, room.entities);
      const note = held.length ? ` (${held.join(", ")} stay${held.length === 1 ? "s" : ""} off)` : "";
      // Undo, and Retry after a failed Undo, send this one call: `undo` was worked out once above
      // and never includes a `no_undo` entry.
      const undoCall = () =>
        this._service("homeassistant", "turn_on", { entity_id: [...undo] }).catch((error) => {
          this._haptic("failure");
          this._showToast(
            `Couldn't turn ${room.name} back on. ${solAppLogic.sentence(this._errorMessage(error))}`,
            { label: "Retry", run: undoCall },
          );
        });
      this._showToast(
        `${room.name}: ${targets.length} turned off${note}${still}`,
        undo.length ? { label: "Undo", run: undoCall } : null,
      );
    } catch (error) {
      this._haptic("failure");
      this._showToast(`Couldn't turn off ${room.name}. ${solAppLogic.sentence(this._errorMessage(error))}`, {
        label: "Retry",
        run: () => this._roomOff(ri),
      });
    } finally {
      this._busy.delete(key);
    }
  }

  _isOn(state) {
    if (!state) return false;
    return ["on", "open", "opening", "playing", "heat", "cool", "auto"].includes(state.state);
  }

  // Every device on the Home tab, for the activity feed.
  _homeEntities() {
    const c = this._config;
    const ids = new Set();
    for (const room of c.rooms || []) for (const e of room.entities || []) if (e.entity) ids.add(e.entity);
    for (const m of c.modes || []) ids.add(m.entity);
    for (const q of c.quick_actions || []) if (q.entity) ids.add(q.entity);
    return [...ids].filter((id) => id && this._hass.states[id]);
  }

  // Today's activity (Google Home's Activity tab): what changed on the Home tab's devices since
  // the start of the habit day, newest first, from Home Assistant's logbook.
  async _loadActivity() {
    const ids = this._homeEntities();
    if (!ids.length) {
      this._activity = { items: [] };
      return this._queueRender(true);
    }
    const start = new Date();
    if (start.getHours() < 4) start.setDate(start.getDate() - 1);
    start.setHours(4, 0, 0, 0);
    this._activity = { loading: true, items: this._activity?.items || [] };
    this._queueRender(true);
    try {
      const list = await Promise.race([
        this._hass.callApi(
          "GET",
          `logbook/${encodeURIComponent(start.toISOString())}?entity=${encodeURIComponent(ids.join(","))}`,
        ),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("The logbook didn't answer in time.")), 20_000),
        ),
      ]);
      // Scripts log "started" plus on/off state rows; the "started" line is enough.
      this._activity = {
        items: (list || [])
          .filter((e) => e.when && !(String(e.entity_id || "").startsWith("script.") && !e.message))
          .sort((a, b) => (a.when < b.when ? 1 : -1))
          .slice(0, 80),
      };
    } catch (error) {
      this._activity = { error: this._errorMessage(error), items: [] };
    }
    this._queueRender(true);
  }

  _renderActivity() {
    const a = this._activity || { loading: true, items: [] };
    // A page: the shell draws the title and Back ("‹ Home"), which is the way
    // out of every state here, loading included; the header's button reads the list again.
    const paged = this._pageHasHead();
    const n = a.items.length;
    if (paged)
      this._sheet.page.sub = a.error
        ? ""
        : a.loading && !n
          ? "Loading…"
          : n
            ? `${n === 80 ? "The last 80 changes" : `${n} change${n === 1 ? "" : "s"}`} since 4 AM`
            : "Since 4 AM";
    let body = paged ? "" : `<h3 id="sheet-title">Today's activity</h3>`;
    if (a.error)
      return (
        body +
        `<div class="card empty pgstate"><ha-icon icon="mdi:cloud-off-outline" aria-hidden="true"></ha-icon><b>Couldn't load today's activity</b><span>${esc(a.error)}</span><button class="btn small" data-act="activity">Try again</button></div>`
      );
    if (a.loading && !n) {
      const row = (w) =>
        `<div class="row skel-row"><div class="main"><span class="skel line" style="width:${w}%"></span><span class="skel line half"></span></div></div>`;
      return (
        body +
        `<div class="card list" role="status" aria-label="Loading today's activity">${[62, 48, 70, 54, 66, 44].map(row).join("")}</div>`
      );
    }
    if (!n)
      return (
        body +
        `<div class="card empty pgstate"><ha-icon icon="mdi:sleep" aria-hidden="true"></ha-icon><b>A quiet day so far</b><span>Nothing has changed on your devices since 4 AM.</span></div>`
      );
    const conf = (id) => this._entityConfig(id) || {};
    body += `<div class="card list">${a.items
      .map((e) => {
        const name = conf(e.entity_id).name || e.name || e.entity_id;
        const time = new Date(e.when).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
        const msg = e.message || this._stateWords(e.entity_id, e.state);
        return `<div class="row"><div class="main"><div class="title">${esc(name)}</div><div class="sub">${esc(msg)}</div></div><div class="trail" style="font-size:calc(14px * var(--u, 1))">${esc(time)}</div></div>`;
      })
      .join("")}</div>`;
    return body;
  }

  // A logbook state in words, the way tiles say it.
  _stateWords(entityId = "", state = "") {
    if (!state) return "";
    if (state === "unavailable") return "went offline";
    if (entityId.startsWith("binary_sensor.")) {
      const cls = this._hass.states[entityId]?.attributes?.device_class;
      const door = cls === "door" || cls === "opening" || entityId.includes("door");
      return door ? (state === "on" ? "opened" : "closed") : state === "on" ? "detected" : "cleared";
    }
    if (entityId.startsWith("cover.")) return state;
    if (state === "on" || state === "off") return `turned ${state}`;
    return `changed to ${state}`;
  }

  // `keep`: a tile placed for this visit (_renderRoom, Modes) is still drawn, offline, while its
  // entity is missing (gone during the visit, or not loaded yet as it started), so the grid
  // keeps its shape. Its switch then goes to the plain toggle, which refuses a missing entity
  // (actions.js _toggle) instead of running the tile's `action` script.
  _tile(conf, keep = false) {
    const state =
      this._hass.states[conf.entity] ||
      (keep ? { entity_id: conf.entity, state: "unavailable", attributes: {} } : null);
    if (!state) return "";
    const unavailable = state.state === "unavailable" || state.state === "unknown";
    const on = this._isOn(state);
    const name = conf.name || state.attributes.friendly_name || conf.entity;
    const icon = conf.icon || state.attributes.icon || this._defaultIcon(conf.entity, on);
    let detail = unavailable ? "Offline" : on ? "On" : "Off";
    if (conf.entity.startsWith("binary_sensor.") && !unavailable) {
      const cls = state.attributes.device_class;
      detail =
        cls === "door" || cls === "opening" || conf.entity.includes("door")
          ? state.state === "on"
            ? "Open"
            : "Closed"
          : state.state === "on"
            ? "Detected"
            : "Clear";
    }
    if (conf.note && !unavailable) detail += ` · ${conf.note}`;
    // How long it has been like this (Google Home): "On · 3 h", "Closed · 20 min", "Offline · 2 days".
    // Home Assistant resets this clock on restart, so it can read short after one.
    const held =
      (on || unavailable || conf.entity.startsWith("binary_sensor.")) && !conf.note
        ? solAppLogic.since(state.last_changed)
        : "";
    if (conf.entity.startsWith("light.") && on && state.attributes.brightness)
      detail = `${Math.round((state.attributes.brightness / 255) * 100)}%`;
    if (conf.entity.startsWith("cover.")) {
      const pos = state.attributes.current_position;
      const moving = state.state === "opening" ? "Opening…" : state.state === "closing" ? "Closing…" : null;
      detail = unavailable
        ? "Offline"
        : moving ||
          (pos != null
            ? pos === 0
              ? "Closed"
              : pos === 100
                ? "Open"
                : `${pos}% open`
            : state.state.charAt(0).toUpperCase() + state.state.slice(1));
    }
    const timed = this._focusTimed(conf);
    const left = timed && on ? this._focusLeft() : "";
    if (left) detail = `On · ${left} left`;
    else if (held && !conf.entity.startsWith("cover.")) detail += ` · ${held}`;
    const coverMoving =
      conf.entity.startsWith("cover.") && (state.state === "opening" || state.state === "closing");
    // A thin level bar: how far a cover is open, or how bright a light is.
    const bri =
      conf.entity.startsWith("light.") && on && num(state.attributes.brightness)
        ? Math.round((num(state.attributes.brightness) / 255) * 100)
        : null;
    const pos =
      conf.entity.startsWith("cover.") && !unavailable ? num(state.attributes.current_position) : bri;
    // A light or cover tile always keeps the bar's room (empty and hidden when there is no level),
    // so the tile is the same height on, off and offline.
    const levelTile = conf.entity.startsWith("light.") || conf.entity.startsWith("cover.");
    const pending = this._busy.has(`entity:${conf.action || conf.entity}`);
    this._noteTile(conf.entity, this._tileSig(conf.entity));
    // IR devices only know what Sol last sent; mark that quietly instead of "· assumed".
    const assumed = state.attributes.assumed_state && !unavailable;
    const assumedMark = assumed
      ? `<ha-icon class="assumed" icon="mdi:approximately-equal" aria-hidden="true"></ha-icon>`
      : "";
    const spoken = `${name}, ${detail}${assumed ? ", last sent state" : ""}`;
    return `<div class="tile ${on ? "on" : ""} ${unavailable ? "unavailable" : ""} ${pending ? "pending" : ""}" data-entity="${esc(conf.entity)}" data-press="1" aria-busy="${pending}">
      ${
        coverMoving
          ? `<button class="ic" data-act="cover-stop" data-entity="${esc(conf.entity)}" aria-label="Stop ${esc(name)}"><ha-icon icon="mdi:stop"></ha-icon></button>`
          : conf.action && this._hass.states[conf.action] && this._hass.states[conf.entity]
            ? `<button class="ic" data-act="press" data-entity="${esc(conf.action)}" aria-label="Toggle ${esc(name)}" aria-pressed="${on}"><ha-icon icon="${esc(icon)}"></ha-icon></button>`
            : conf.readonly || conf.action
              ? `<button class="ic" data-act="more" data-entity="${esc(conf.entity)}" aria-label="${esc(name)} details"><ha-icon icon="${esc(icon)}"></ha-icon></button>`
              : `<button class="ic" data-act="toggle" data-entity="${esc(conf.entity)}" aria-label="Toggle ${esc(name)}" aria-pressed="${on}"><ha-icon icon="${esc(icon)}"></ha-icon></button>`
      }
      <button data-act="${timed ? "focus-sheet" : "more"}" data-entity="${esc(conf.entity)}" aria-label="${esc(spoken)}. ${timed ? "Start a timed session" : "Open controls"}" style="text-align:left;flex:1;min-width:0;min-height:44px"><div class="nm">${esc(name)}</div><div class="st">${esc(detail)}${assumedMark}</div>${pos != null ? `<div class="pos" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, pos))}%"></i></div>` : levelTile ? `<div class="pos none" aria-hidden="true"></div>` : ""}</button>
    </div>`;
  }

  // A tile whose state changed while Home is open gets a short pop on its icon. The class goes on
  // the live element after the redraw (never into the markup), so later redraws don't replay it.
  // What the pop compares: offline, on or off.
  _tileSig(entityId) {
    const s = this._hass.states[entityId];
    return !s || s.state === "unavailable" || s.state === "unknown" ? "x" : this._isOn(s) ? "1" : "0";
  }

  _noteTile(entityId, sig) {
    const seen = (this._tileSeen ||= {});
    const changed = seen[entityId] != null && seen[entityId] !== sig;
    seen[entityId] = sig;
    if (!changed || this._reduceMotion()) return;
    queueMicrotask(() => {
      const el = this.shadowRoot?.querySelector(`#content .tile[data-entity="${CSS.escape(entityId)}"]`);
      if (!el) return;
      el.classList.add("flip");
      el.addEventListener("animationend", () => el.classList.remove("flip"), { once: true });
    });
  }

  _defaultIcon(entityId, on) {
    const domain = entityId.split(".")[0];
    return (
      {
        light: on ? "mdi:lightbulb-on" : "mdi:lightbulb-outline",
        switch: on ? "mdi:toggle-switch" : "mdi:toggle-switch-off-outline",
        cover: on ? "mdi:curtains" : "mdi:curtains-closed",
        fan: "mdi:fan",
        climate: "mdi:thermostat",
        media_player: "mdi:speaker",
        script: "mdi:play",
        scene: "mdi:palette",
        input_boolean: "mdi:toggle-switch-outline",
      }[domain] || "mdi:circle-outline"
    );
  }

  // The remote's D-pad, shown in a bottom sheet from its tile, so nothing on Home comes and goes with
  // the device.
  _renderRemotePad() {
    const r = this._config.remote;
    if (!r) return "";
    const b = (key, icon, label, cls = "") =>
      this._hass.states[r[key]]
        ? `<button class="${cls}" data-act="press" data-entity="${esc(r[key])}" aria-label="${label}">${icon ? `<ha-icon icon="${icon}"></ha-icon>` : label}</button>`
        : "<span></span>";
    // Power is not beside Up (a slip would turn the device off): it has
    // a row of its own under the pad, 28 px below Down. Every key keeps its slot when its entity
    // is missing.
    return `<div class="remote">
      <span></span>${b("up", "mdi:chevron-up", "Up")}<span></span>
      ${b("left", "mdi:chevron-left", "Left")}${b("ok", "", "OK", "ok")}${b("right", "mdi:chevron-right", "Right")}
      <span></span>${b("down", "mdi:chevron-down", "Down")}<span></span>
      <span class="gap" aria-hidden="true"></span>
      <span></span>${b("power", "mdi:power", "Power", "power")}<span></span>
    </div>`;
  }

  // One summary row; the detail rows open on tap.
  _renderSystem() {
    const items = (this._config.system || [])
      .map((s) => {
        const st = this._hass.states[s.entity];
        if (!st) return null;
        return { ...s, value: this._fmtState(st) };
      })
      .filter(Boolean);
    if (!items.length) return "";
    const crit = this._attention().critical;
    const first = items.find((i) => !i.entity.startsWith("binary_sensor."));
    const summary = crit.length
      ? crit.join(" · ")
      : `All good${first ? ` · ${first.name} ${first.value}` : ""}`;
    const rows = this._systemOpen
      ? items
          .map(
            (i) =>
              `<button class="row" data-act="more" data-entity="${esc(i.entity)}"><div class="main"><div class="title">${esc(i.name)}</div></div><div class="trail">${esc(i.value)}<ha-icon icon="mdi:chevron-right"></ha-icon></div></button>`,
          )
          .join("")
      : "";
    const sys = this._systemOpen;
    return `<div class="card list system${crit.length ? " crit" : ""}">
      <button class="fc" data-act="system-toggle" aria-expanded="${Boolean(sys)}"${sys ? ' aria-controls="system-rows"' : ""}><span class="fc-badge ${crit.length ? "c-tomato" : "c-sun"}" aria-hidden="true"><ha-icon icon="${crit.length ? "mdi:alert-circle-outline" : "mdi:shield-check-outline"}"></ha-icon></span><span class="fc-main"><span class="ft">System</span><span class="fc-sub">${esc(summary)}</span></span><ha-icon class="chev" icon="mdi:chevron-down" aria-hidden="true"></ha-icon></button>
      ${rows ? `<div class="list sysrows" id="system-rows">${rows}</div>` : ""}</div>`;
  }

  _toggleSystem() {
    const open = !this._systemOpen;
    this._foldTo("system-rows", open, () => (this._systemOpen = open), '[data-act="system-toggle"]');
  }

  _fmtState(state) {
    if (!state) return "–";
    if (state.state === "unavailable" || state.state === "unknown") return "–";
    try {
      if (this._hass.formatEntityState) return this._hass.formatEntityState(state);
    } catch (_) {
      /* fall back */
    }
    const unit = state.attributes.unit_of_measurement;
    const n = num(state.state);
    return n != null
      ? `${Math.round(n * 10) / 10}${unit ? (unit.startsWith("°") || unit === "%" ? unit : ` ${unit}`) : ""}`
      : state.state;
  }
}
