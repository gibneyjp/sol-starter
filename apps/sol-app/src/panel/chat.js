// The Sol chat: the + sheet, and where Plan's Sol chat row and Today's review line go. Entries are
// Voice Inbox entries (voice notes and typed messages) shown as a conversation, one Sol day at a
// time (the habit day, which rolls over at 4 AM). Methods here are mixed into SolAppPanel (see
// panel/index.js); `this` is the panel.
//
// Where the entries come from:
// - the dashboard's `inbox` (the 20 newest), which every load refreshes;
// - `sol_habits/inbox_day` (one whole day plus the list of days), cached per day in memory;
// - `_chatLocal`: messages and voice notes sent here that no load has brought back yet.
// An integration without `inbox_day` still works: today comes from the dashboard and the day
// arrows step through the days present in it.

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { solMascot } from "../art.js";

// Data older than this is reloaded when the chat opens.
const CHAT_FRESH_MS = 5_000;
// A typed message the PC hasn't picked up after this long offers "Make it a task now".
const CHAT_STUCK_MS = 2 * 60_000;
// A user message longer than this folds to six lines behind More.
const CHAT_LONG = 280;

export class ChatMethods {
  _isChatSheet() {
    return this._sheet?.kind === "capture" || this._sheet?.kind === "inbox";
  }

  // Today's Sol day: the newest the dashboard or the chat's own reads report. The phone's clock
  // is only a fallback before anything has loaded.
  _chatToday() {
    const days = [this._data?.habit_day?.current_day, this._chatServerDay].filter(Boolean).sort();
    return days.pop() || solAppLogic.habitDay();
  }

  // The day on screen: today while following it (it moves on at 4 AM), else the day picked.
  _chatDay() {
    return this._chatFollow !== false || !this._chatView ? this._chatToday() : this._chatView;
  }

  // Opens the Sol chat. `kind` "inbox" opens it at the first item needing a decision, "capture" at
  // the newest. It stays a popup sheet (not a full page): the
  // day bar is its header, with the day as its title, and the X closes it. Typed text is a draft
  // kept in memory and sessionStorage, so closing never asks.
  _openChat(kind = "capture") {
    this._openSheet({ kind }, { sync: true });
  }

  // Static on purpose: the header, thread and composer controls are filled in by _patchChat, so a
  // refresh never replaces the field being typed in. The chat opens as a sheet, with the day as its
  // title; the page form (chat-paged, the shell's "Sol chat" header) is kept for a page opener.
  _renderChatSheet() {
    const paged = this._pageHasHead(this._sheet);
    const dayId = paged ? "" : ' id="sheet-title"';
    return `<div class="chat${paged ? " chat-paged" : ""}">
      <div class="chat-head">
        <button type="button" class="chat-nav" data-act="chat-day" data-dir="-1" aria-label="Earlier day"><ha-icon icon="mdi:chevron-left"></ha-icon></button>
        <button type="button" class="chat-title" data-act="chat-days" aria-haspopup="true" aria-expanded="false"><span${dayId} class="chat-title-text">Today</span><ha-icon icon="mdi:menu-down" aria-hidden="true"></ha-icon></button>
        <button type="button" class="chat-nav" data-act="chat-day" data-dir="1" aria-label="Later day" disabled><ha-icon icon="mdi:chevron-right"></ha-icon></button>
      </div>
      <div class="chat-body">
        <div class="chat-thread" data-hswipe="chatday" aria-label="Conversation with Sol" tabindex="-1"></div>
        <div class="chat-pin" hidden></div>
        <div class="chat-daylist" role="dialog" aria-label="Days with messages" hidden></div>
      </div>
      <div class="chat-backbar" hidden><span class="chat-backbar-text"></span><button type="button" data-act="chat-today">Back to today</button></div>
      <div class="chips chat-recent" role="group" aria-label="Recent meals" hidden></div>
      <form class="chat-composer" data-form="chat">
        <button type="button" class="chat-reccancel" data-act="voice-cancel" aria-label="Discard the recording. Nothing is sent"><ha-icon icon="mdi:trash-can-outline" aria-hidden="true"></ha-icon></button>
        <button type="button" class="chat-recbar" data-act="voice-stop" aria-label="Recording. Stop and send the voice note"><span class="chat-recpulse" aria-hidden="true"></span><span class="chat-reclabel">Recording</span><span class="chat-rectime-big"></span></button>
        <textarea name="chat-text" rows="1" maxlength="4000" placeholder="What did you eat?" aria-label="Message to Sol. Command Enter sends." autocomplete="off"></textarea>
        <span class="chat-mic-slot"></span>
        <button class="chat-send" type="submit" data-chat-send data-keep-focus disabled aria-label="Send to Sol"><span class="chat-send-text">Send</span><ha-icon icon="mdi:arrow-up" aria-hidden="true"></ha-icon></button>
      </form>
    </div>`;
  }

  // ---- Data

  // Every entry known: cached days and the dashboard, the most recent read winning per entry.
  _chatEntriesAll() {
    const reads = [...(this._chatCache?.values() || [])].map((c) => ({ at: c.at, list: c.entries }));
    reads.push({ at: this._dashSentAt || this._loadedAt || 0, list: this._inboxEntries() });
    reads.sort((a, b) => a.at - b.at);
    return solAppLogic.chatMerge(...reads.map((r) => r.list));
  }

  // Loaded entries plus messages sent here that no load has brought in yet. A local message is
  // forgotten as soon as a load contains it (by id, or before it has one by time and text).
  _chatItems() {
    const entries = this._chatEntriesAll();
    const ids = new Set(entries.map((e) => String(e.id)));
    const match = (l) =>
      entries.find(
        (e) =>
          Math.abs((Date.parse(e.captured_at) || 0) - (Date.parse(l.at) || 1)) < 1000 &&
          (l.kind === "voice" ? solAppLogic.chatKind(e) === "voice" : (e.transcript || "").trim() === l.text),
      );
    this._chatLocal = (this._chatLocal || []).filter((l) => {
      if (l.entry) return !ids.has(String(l.entry.id));
      // A load can bring the message in before its own send has answered.
      // A message kept across a reload may have reached Sol just before it: matched the same way.
      if (l.status === "sent" || l.status === "sending" || l.restored) {
        const e = match(l);
        if (e) this._chatAliasLocal(l, e);
        return !e;
      }
      return true;
    });
    const locals = this._chatLocal.map((l) =>
      l.entry
        ? { ...l.entry, habit_day: l.entry.habit_day || l.day, _local: l }
        : {
            id: l.id,
            captured_at: l.at,
            day: l.day,
            content_type: l.kind === "voice" ? "audio/webm" : "text/plain",
            status: "local",
            proposals: [],
            _local: l,
          },
    );
    return [...entries, ...locals];
  }

  // After each dashboard answer: when the "needs you" count changed while the chat is open, its
  // day is read again. The lean dashboard carries only entries that need the user, so one resolved
  // elsewhere simply leaves it, and the day's older copy would keep it "needs review". A closed
  // chat reads its day when it opens.
  _chatAfterDash() {
    const n = this._inboxNeedsYou();
    const was = this._chatNeedsSeen;
    this._chatNeedsSeen = n;
    if (was == null || was === n || !this._isChatSheet()) return;
    const day = this._chatDay();
    this._chatLoadDay(day === this._chatToday() ? null : day, { fresh: true }).then(() =>
      this._queueChatPatch(),
    );
  }

  _chatUnknown(error) {
    return error?.code === "unknown_command" || /unknown.command/i.test(`${error?.message || error || ""}`);
  }

  // Reads one day (or, without `day`, the server's current day) through inbox_day. "Unknown
  // command" means an older integration only when the dashboard has worked on this connection;
  // during a Home Assistant restart every command is briefly unknown.
  //
  // `fresh`: the caller needs data newer than now (after a send or an action). A read already on
  // its way may have left before the change, so one more read is chained after it, as _load does.
  _chatLoadDay(day = null, { fresh = false } = {}) {
    if (!this._hass || this._chatCmd === "missing") return Promise.resolve(false);
    const slot = day || "current";
    this._chatInflight ||= new Map();
    this._chatNext ||= new Map();
    if (this._chatInflight.has(slot)) {
      if (!fresh) return this._chatInflight.get(slot);
      if (!this._chatNext.has(slot)) {
        const next = this._chatInflight.get(slot).then(() => {
          this._chatNext.delete(slot);
          return this._chatLoadDay(day);
        });
        this._chatNext.set(slot, next);
      }
      return this._chatNext.get(slot);
    }
    const run = (async () => {
      // Stamped when the read leaves: a reply that started before an action never outranks the
      // action's own result or a later read (see _chatEntriesAll).
      const sentAt = Date.now();
      try {
        const res = await this._send({ type: "sol_habits/inbox_day", ...(day ? { day } : {}) });
        this._chatCmd = "ok";
        const got = res?.day || day;
        if (!day && res?.day && res.day > (this._chatServerDay || "")) this._chatServerDay = res.day;
        (this._chatCache ||= new Map()).set(got, {
          entries: Array.isArray(res?.entries) ? res.entries : [],
          at: sentAt,
        });
        if (Array.isArray(res?.days)) this._chatDayList = res.days;
        else this._chatDayList = null; // an older Habit API: the list comes from loaded entries
        this._chatErrors?.delete(got);
        this._chatReachError = false;
        return true;
      } catch (error) {
        if (this._chatUnknown(error)) {
          if (this._dashOkGen != null && this._dashOkGen === this._connGen) {
            // An older integration, not a fault: nothing to report as unreachable.
            this._chatCmd = "missing";
            this._chatErrors?.clear();
            this._chatReachError = false;
            return false;
          }
          this._chatUnknownTemp = true;
        }
        (this._chatErrors ||= new Map()).set(day || this._chatToday(), this._errorMessage(error));
        this._chatReachError = true;
        return false;
      } finally {
        this._chatInflight.delete(slot);
        this._queueChatPatch();
      }
    })();
    this._chatInflight.set(slot, run);
    return run;
  }

  // After a send or an action: the dashboard (Today's counts) and the day on screen.
  async _chatRefresh() {
    const day = this._chatDay();
    await Promise.all([
      this._load(),
      this._chatLoadDay(day === this._chatToday() ? null : day, { fresh: true }),
    ]);
    this._patchChat();
  }

  // Writes an entry a command just returned (an applied proposal, a retry) into every read that
  // holds it, so the thread shows the new state at once instead of the cached one.
  _chatPut(entry) {
    if (!entry?.id) return;
    const id = String(entry.id);
    const swap = (list) => (Array.isArray(list) ? list.map((e) => (String(e?.id) === id ? entry : e)) : list);
    for (const c of this._chatCache?.values() || []) c.entries = swap(c.entries);
    const inbox = this._data?.inbox;
    if (Array.isArray(inbox)) this._data.inbox = swap(inbox);
    else if (Array.isArray(inbox?.items)) inbox.items = swap(inbox.items);
    this._patchChat();
  }

  // A local message keeps the key it was drawn with once the server's entry replaces it, so its
  // element, its More/Less state and its entrance animation aren't redone.
  _chatAliasLocal(local, entry) {
    if (!entry?.id) return;
    (this._chatAlias ||= new Map()).set(String(entry.id), `l:${local.id}`);
    // A later Sol day on the server than the one known here (a send just after 4 AM): today moves on.
    if (entry.habit_day && entry.habit_day > this._chatToday()) this._chatServerDay = entry.habit_day;
  }

  // Opening: the newest day, or for "inbox" the day with something to decide. Data older than a
  // few seconds is reloaded; what that first load brings in doesn't animate as "new".
  _chatBegin() {
    this._chatFollow = true;
    this._chatView = null;
    this._chatListOpen = false;
    this._chatQuiet = true;
    this._chatAtBottom = true;
    this._chatToNeeds = this._sheet?.kind === "inbox";
    if (this._chatToNeeds) {
      const today = this._chatToday();
      const { shown, carried } = solAppLogic.chatDayThread(this._chatItems(), today, today);
      const target = !shown.some((e) => solAppLogic.chatNeedsUser(e)) && this._chatCarry(carried)?.target;
      if (target) {
        this._chatFollow = false;
        this._chatView = target;
      }
    }
    this._chatOpenedAt = Date.now();
    const seq = (this._chatNavSeq = (this._chatNavSeq || 0) + 1);
    const stale = !this._data || this._fromCache || Date.now() - (this._loadedAt || 0) > CHAT_FRESH_MS;
    const day = this._chatDay();
    const jobs = [stale ? this._load() : null, this._chatLoadDay(day === this._chatToday() ? null : day)];
    Promise.allSettled(jobs).then(async () => {
      // An "unknown command" while Home Assistant was still starting: ask again now the
      // dashboard has answered, which settles whether the integration has inbox_day at all.
      if (this._chatUnknownTemp && this._dashOkGen === this._connGen && this._chatCmd !== "ok") {
        this._chatUnknownTemp = false;
        await this._chatLoadDay(day === this._chatToday() ? null : day);
      }
      this._patchChat();
      if (seq === this._chatNavSeq) this._chatQuiet = false;
    });
  }

  // What today's chip points to: open items on earlier days, counted per day from loaded entries
  // or the server's day list, whichever knows more. Null when nothing is open.
  _chatCarry(carried) {
    const today = this._chatToday();
    const perDay = new Map();
    for (const e of carried) {
      const d = solAppLogic.chatDayOf(e);
      const row = perDay.get(d) || { needs: 0, open: 0 };
      if (solAppLogic.chatNeedsUser(e) || e.status === "failed") row.needs += 1;
      else row.open += 1;
      perDay.set(d, row);
    }
    for (const r of this._chatDayList || []) {
      const d = String(r.day);
      if (d >= today || !(r.needs_review > 0)) continue;
      const row = perDay.get(d) || { needs: 0, open: 0 };
      row.needs = Math.max(row.needs, r.needs_review);
      perDay.set(d, row);
    }
    const needs = [...perDay.values()].reduce((sum, r) => sum + r.needs, 0);
    const open = [...perDay.values()].reduce((sum, r) => sum + r.open, 0);
    if (!needs && !open) return null;
    const target = [...perDay.entries()]
      .filter(([, r]) => (needs ? r.needs : r.open))
      .map(([d]) => d)
      .sort()
      .pop();
    return { n: needs || open, needs: Boolean(needs), target };
  }

  // Days for the arrows and the list: the server's list when there is one, else what's loaded.
  _chatDayRows() {
    const today = this._chatToday();
    const derived = solAppLogic.chatDays(this._chatItems(), today);
    const rows =
      this._chatCmd !== "missing" && Array.isArray(this._chatDayList)
        ? this._chatDayList.map((d) => ({ ...d, day: String(d.day) }))
        : derived;
    // Counts from loaded entries can be newer than the list (a message just sent).
    const merged = new Map(rows.map((r) => [r.day, { ...r }]));
    for (const d of derived) {
      const r = merged.get(d.day);
      if (!r) merged.set(d.day, d);
      else if (this._chatCache?.has(d.day) || d.day === today)
        Object.assign(r, { count: Math.max(r.count, d.count), needs_review: d.needs_review });
    }
    return [...merged.values()].filter((r) => r.day <= today).sort((a, b) => (a.day < b.day ? 1 : -1));
  }

  // ---- Navigation

  _chatGo(day) {
    if (!day) return;
    const today = this._chatToday();
    const from = this._chatDay();
    this._chatListOpen = false;
    if (day >= today) {
      this._chatFollow = true;
      this._chatView = null;
    } else {
      this._chatFollow = false;
      this._chatView = day;
    }
    if (day === from) return this._patchChat();
    this._chatSwap = day < from ? "l" : "r";
    this._chatQuiet = true;
    this._chatAtBottom = true;
    this._chatToNeeds = false;
    // Only the newest switch ends the quiet spell: a slower read for a day passed through on the
    // way must not let the day on screen animate in as new.
    const seq = (this._chatNavSeq = (this._chatNavSeq || 0) + 1);
    this._patchChat();
    this._chatLoadDay(day >= today ? null : day).then(() => {
      this._patchChat();
      if (seq === this._chatNavSeq) this._chatQuiet = false;
    });
  }

  _chatStep(dir) {
    const day = this._chatDay();
    this._chatGo(solAppLogic.chatAdjacentDay(this._chatDayRows(), day, this._chatToday(), dir));
  }

  _chatToggleList() {
    this._chatListOpen = !this._chatListOpen;
    // The list refreshes when it opens, so counts on older days are current.
    if (this._chatListOpen && this._chatCmd !== "missing")
      this._chatLoadDay(this._chatDay() === this._chatToday() ? null : this._chatDay());
    this._patchChat();
    const root = this.shadowRoot;
    requestAnimationFrame(() => {
      const target = this._chatListOpen
        ? root.querySelector(".chat-daylist .chat-dayrow.sel, .chat-daylist .chat-dayrow")
        : root.querySelector(".chat-title");
      target?.focus({ preventScroll: true });
    });
  }

  // ---- Drawing

  // Coalesces chat redraws to one per frame. Unlike _queueRender, it runs while the chat field
  // has focus: the thread is patched in place and never touches the field.
  _queueChatPatch() {
    if (this._chatPatchQueued) return;
    this._chatPatchQueued = true;
    const run = () => {
      if (!this._chatPatchQueued) return;
      this._chatPatchQueued = false;
      this._patchChat();
    };
    requestAnimationFrame(run);
    setTimeout(run, 120);
  }

  // Draws the open chat sheet: header, thread, day list, back bar and composer controls. Called
  // after every render and directly after a send, an action or a poll.
  // Typed messages that haven't reached Sol (sending or failed) survive a reload of the web view
  // (the Home Assistant app reloads it after long backgrounding): text, time, day and idempotency
  // key in localStorage, so Try again after a reload can never make a copy. Voice notes are too
  // big to keep. A kept message comes back as failed; it is dropped after 24 hours, when dismissed,
  // or once a load brings in the entry it became (_chatItems).
  _chatSavePending() {
    const keep = (this._chatLocal || []).filter(
      (l) => l.kind === "text" && !l.entry && ["failed", "sending"].includes(l.status),
    );
    const text = JSON.stringify(
      keep.map((l) => ({ id: l.id, text: l.text, at: l.at, day: l.day, key: l.key, error: l.error || null })),
    );
    if (text === this._chatSavedPending) return;
    this._chatSavedPending = text;
    try {
      if (keep.length) localStorage.setItem("sol-app:chat-pending", text);
      else localStorage.removeItem("sol-app:chat-pending");
    } catch (_) {
      /* storage blocked: they live in memory only */
    }
  }

  _chatRestorePending() {
    try {
      const saved = JSON.parse(localStorage.getItem("sol-app:chat-pending") || "[]");
      const now = Date.now();
      return (Array.isArray(saved) ? saved : [])
        .filter(
          (l) => l && typeof l.text === "string" && l.text && l.key && now - (Date.parse(l.at) || 0) < 864e5,
        )
        .map((l, i) => ({
          id: `kept-${i + 1}`,
          kind: "text",
          text: l.text,
          at: l.at,
          day: l.day,
          key: l.key,
          status: "failed",
          error: l.error || "Not sent before the app closed.",
          restored: true,
        }));
    } catch (_) {
      return [];
    }
  }

  _patchChat() {
    const root = this.shadowRoot;
    if (!root) return;
    this._chatSavePending();
    // A finger on the thread (or any live gesture) owns what is under it (V-1, index.js _render):
    // the patch waits and is drawn by the render that runs when the gesture ends.
    if (this._gesture) {
      this._pendingRender = true;
      return;
    }
    this._chatPatchQueued = false;
    const chat = this._isChatSheet() ? root.querySelector("#sheet .scrim:not(.closing) .chat") : null;
    // A sheet sliding away keeps its shape until it's gone.
    root.querySelector("#sheet .scrim:not(.closing) .sheet")?.classList.toggle("chat-sheet", Boolean(chat));
    if (this.hasAttribute("chat-open") !== Boolean(chat)) this.toggleAttribute("chat-open", Boolean(chat));
    // The Gym workout sheet uses the same keyboard handling: its pinned logger stays above
    // the iOS keyboard while a weight is typed.
    this._chatViewport(Boolean(chat) || this._sheet?.kind === "gym-workout");
    if (!chat) {
      this._chatThreadEl = null;
      this._chatRO?.disconnect();
      this._chatRO = null;
      this._chatPollSync(false);
      return;
    }
    const thread = chat.querySelector(".chat-thread");
    const fresh = thread !== this._chatThreadEl;
    if (fresh) {
      this._chatThreadEl = thread;
      this._chatShown = null;
      this._chatWatchThread(thread);
      this._chatRecentWatch(chat.querySelector(".chat-recent"));
      this._chatBegin();
    }
    const today = this._chatToday();
    const day = this._chatDay();
    const dayChanged = this._chatShown !== day;
    const items = this._chatItems();
    const { shown, carried } = solAppLogic.chatDayThread(items, day, today);
    this._chatHead(chat, day, today);
    this._chatList(chat, day, today);
    this._chatThreadPatch(thread, { day, today, shown, carried, fresh, dayChanged });
    this._chatShown = day;
    this._chatMic(chat.querySelector(".chat-mic-slot"));
    this._syncChatComposer();
    this._chatPollSync(true);
  }

  _chatHead(chat, day, today) {
    const title = solAppLogic.relativeDay(day, today);
    const text = chat.querySelector(".chat-title-text");
    if (text && text.textContent !== title) text.textContent = title;
    const rows = this._chatDayRows();
    const [prev, next] = chat.querySelectorAll(".chat-nav");
    const prevDay = solAppLogic.chatAdjacentDay(rows, day, today, -1);
    const nextDay = solAppLogic.chatAdjacentDay(rows, day, today, 1);
    const set = (btn, target, word) => {
      if (!btn) return;
      btn.disabled = !target;
      const label = target
        ? `${word}: ${solAppLogic.relativeDay(target, today)}`
        : `No ${word.toLowerCase()} with messages`;
      if (btn.getAttribute("aria-label") !== label) btn.setAttribute("aria-label", label);
    };
    set(prev, prevDay, "Earlier day");
    set(next, nextDay, "Later day");
    // On the page, Back with the day list open closes the list first (as Escape does).
    const page = this._sheet?.page;
    if (page) page.onBack = this._chatListOpen ? () => (this._chatListOpen = false) : null;
    const titleBtn = chat.querySelector(".chat-title");
    titleBtn?.setAttribute("aria-expanded", String(Boolean(this._chatListOpen)));
    titleBtn?.setAttribute("aria-label", `${title}. Show all days`);
    const back = chat.querySelector(".chat-backbar");
    const past = day !== today;
    if (back && back.hidden === past) back.hidden = !past;
    const backText = chat.querySelector(".chat-backbar-text");
    const words = `Reading ${title === "Yesterday" ? "yesterday" : title}. New messages go to today.`;
    if (backText && backText.textContent !== words) backText.textContent = words;
    const thread = chat.querySelector(".chat-thread");
    const label = `Conversation with Sol, ${title}`;
    if (thread.getAttribute("aria-label") !== label) thread.setAttribute("aria-label", label);
  }

  _chatList(chat, day, today) {
    const list = chat.querySelector(".chat-daylist");
    if (!list) return;
    if (list.hidden === Boolean(this._chatListOpen)) list.hidden = !this._chatListOpen;
    if (!this._chatListOpen) return;
    const rows = this._chatDayRows();
    if (!rows.some((r) => r.day === today)) rows.unshift({ day: today, count: 0, needs_review: 0 });
    const html = `<div class="chat-daylist-head">Days with messages</div>${rows
      .map((r) => {
        const name = solAppLogic.relativeDay(r.day, today);
        const count = r.count ? `${r.count} message${r.count === 1 ? "" : "s"}` : "No messages yet";
        const n = Number(r.needs_review) || 0;
        const need = n > 0 ? `<b class="chat-dayrow-need">${n} need${n === 1 ? "s" : ""} you</b>` : "";
        return `<button type="button" class="chat-dayrow${r.day === day ? " sel" : ""}" data-act="chat-goto" data-day="${esc(r.day)}" aria-current="${r.day === day ? "true" : "false"}"><span class="chat-dayrow-name">${esc(name)}</span><span class="chat-dayrow-n">${esc(count)}</span>${need}</button>`;
      })
      .join(
        "",
      )}${this._chatCmd === "missing" ? `<div class="chat-daylist-note">Only recent days are listed until Sol's Home Assistant integration is updated.</div>` : ""}`;
    if (list.dataset.html !== html) {
      list.dataset.html = html;
      const focusedDay = this.shadowRoot.activeElement?.closest?.(".chat-dayrow")?.dataset.day;
      list.innerHTML = html;
      if (focusedDay)
        list.querySelector(`[data-day="${CSS.escape(focusedDay)}"]`)?.focus({ preventScroll: true });
    }
  }

  // Thread scrolling: remember whether the reader is at the newest message, and keep them there
  // when the thread's box changes size (the keyboard, a growing composer).
  _chatWatchThread(thread) {
    this._chatRO?.disconnect();
    this._chatAtBottom = true;
    thread.addEventListener(
      "scroll",
      () => {
        this._chatAtBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 40;
      },
      { passive: true },
    );
    if (globalThis.ResizeObserver) {
      this._chatRO = new ResizeObserver(() => {
        if (this._chatAtBottom) thread.scrollTop = thread.scrollHeight;
      });
      this._chatRO.observe(thread);
    }
  }

  _chatThreadPatch(thread, { day, today, shown, carried, fresh, dayChanged }) {
    const blocks = [];
    // "N from earlier days need you" is pinned over the top of the thread, under the day bar, so
    // it is seen on open (the thread opens at its newest message, at the bottom). It overlays the
    // thread instead of pushing it: the thread gets the same room as top padding inside its
    // scroll, so the oldest message can still scroll out from under it.
    const carry = day === today ? this._chatCarry(carried) : null;
    const pin = thread.parentElement?.querySelector(".chat-pin");
    if (pin) {
      let html = "";
      if (carry) {
        const { n, needs, target } = carry;
        const text = needs
          ? `${n} from earlier day${n === 1 ? "" : "s"} need${n === 1 ? "s" : ""} you`
          : `${n} from earlier day${n === 1 ? "" : "s"} still waiting for Sol`;
        html = `<button type="button" class="chat-carry" data-act="chat-goto" data-day="${esc(target || "")}"><ha-icon icon="mdi:history" aria-hidden="true"></ha-icon><span class="chat-carry-text">${esc(text)}</span><ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button>`;
      }
      if (pin.dataset.html !== html) {
        pin.dataset.html = html;
        const had = this.shadowRoot.activeElement && pin.contains(this.shadowRoot.activeElement);
        pin.innerHTML = html;
        if (had) (pin.querySelector("button") || thread).focus({ preventScroll: true });
      }
      if (pin.hidden === Boolean(html)) pin.hidden = !html;
      thread.classList.toggle("chat-pinned", Boolean(html));
    }
    if (shown.length) {
      let last = 0;
      for (const e of shown) {
        const at = Date.parse(e.captured_at || "") || 0;
        const key = this._chatKey(e);
        // One time line per group: the first message, then after a 20-minute gap.
        if (at && (!last || at - last > 20 * 60_000))
          blocks.push([
            `t:${key}`,
            `<div class="chat-time">${esc(new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}</div>`,
          ]);
        if (at) last = at;
        blocks.push([key, this._chatItemHtml(e, key, today)]);
      }
    } else {
      blocks.push(["state", this._chatStateHtml(day, today)]);
    }
    const announce = [];
    const quiet = this._chatQuiet || fresh || dayChanged;
    const seen = (this._chatSeen ||= new Set());
    const states = (this._chatStates ||= new Map());
    for (const e of shown) {
      const key = this._chatKey(e);
      const state = e._local && !e._local.entry ? e._local.status : solAppLogic.chatState(e);
      const before = states.get(key);
      if (
        !quiet &&
        ["queued", "thinking", "sending", "sent"].includes(before) &&
        (state === "done" || state === "failed")
      ) {
        announce.push(state === "failed" ? "Sol couldn't finish a message." : `Sol: ${this._chatBrief(e)}`);
      }
      states.set(key, state);
    }
    const wasAtBottom = this._chatAtBottom;
    this._chatApply(thread, blocks, (key, el, replaced) => {
      if (key === "state" || key.startsWith("t:")) return;
      if (!seen.has(key)) {
        seen.add(key);
        if (!quiet && !replaced) this._chatAnimate(el, "chat-new");
      } else if (replaced && !quiet && el.dataset.state === "done" && replaced.dataset.state !== "done") {
        this._chatAnimate(el.querySelector(".chat-sol"), "chat-new");
      }
    });
    if (announce.length) this._announce(announce.join(" "));
    if (dayChanged && !fresh && this._chatSwap) {
      this._chatAnimate(thread, `chat-swap-${this._chatSwap}`);
      this._chatSwap = null;
    }
    if (fresh || dayChanged) this._chatScrollStart(thread);
    else if (this._chatStick || wasAtBottom) thread.scrollTop = thread.scrollHeight;
    this._chatStick = false;
  }

  _chatKey(e) {
    if (e._local) return `l:${e._local.id}`;
    return this._chatAlias?.get(String(e.id)) || `e:${e.id}`;
  }

  _chatAnimate(el, cls) {
    if (!el || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    el.addEventListener("animationend", () => el.classList.remove(cls), { once: true });
  }

  // Keyed patching: an item whose markup didn't change keeps its element, so VoiceOver, focus,
  // scroll position and running animations are untouched; only changed items are replaced and new
  // ones inserted. `onPlace(key, el, replacedEl)` runs for every element put in.
  _chatApply(thread, blocks, onPlace) {
    const prev = (thread._keyed ||= new Map());
    const next = new Map();
    const root = this.shadowRoot;
    const active =
      root.activeElement && thread.contains(root.activeElement) && root.activeElement !== thread
        ? root.activeElement
        : null;
    const focusKey = active?.closest?.("[data-key]")?.dataset.key;
    const focusSel = active?.dataset?.act
      ? ["act", "action", "index", "local", "entry", "item"]
          .filter((k) => active.dataset[k] != null)
          .map((k) => `[data-${k}="${CSS.escape(active.dataset[k])}"]`)
          .join("")
      : "";
    const tpl = document.createElement("template");
    blocks.forEach(([key, html], i) => {
      let rec = prev.get(key);
      let replaced = null;
      if (!rec || rec.html !== html) {
        tpl.innerHTML = html.trim();
        const el = tpl.content.firstElementChild;
        el.dataset.key = key;
        replaced = rec?.el || null;
        rec = { el, html, fresh: true };
      } else rec.fresh = false;
      next.set(key, rec);
      const at = thread.children[i];
      if (at !== rec.el) thread.insertBefore(rec.el, at || null);
      if (rec.fresh) onPlace(key, rec.el, replaced);
    });
    for (const [key, rec] of prev) if (next.get(key) !== rec) rec.el.remove();
    while (thread.children.length > blocks.length) thread.lastElementChild.remove();
    thread._keyed = next;
    if (active && !thread.contains(root.activeElement)) {
      // The same control, else the first control left in that message (the button pressed has
      // usually gone: Apply becomes Undo), else the thread itself.
      const item = focusKey ? next.get(focusKey)?.el : null;
      const control =
        item &&
        ((focusSel && item.querySelector(focusSel)) ||
          item.querySelector("button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])"));
      (control || thread).focus({ preventScroll: true });
    }
  }

  // On open or a day change: the newest message, or the first one needing the user when opened
  // to review. Again a frame later, once icons and fonts have their size.
  _chatScrollStart(thread) {
    const toNeeds = this._chatToNeeds;
    const place = () => {
      const target = toNeeds ? thread.querySelector(".chat-item.chat-needs") : null;
      thread.scrollTop = target ? Math.max(0, target.offsetTop - 8) : thread.scrollHeight;
      this._chatAtBottom = !target;
    };
    place();
    requestAnimationFrame(place);
  }

  // No messages on screen: loading, couldn't load, or nothing that day.
  _chatStateHtml(day, today) {
    const cached = this._chatCache?.has(day);
    const dash =
      Boolean(this._data) && (day === this._data?.habit_day?.current_day || this._chatCmd === "missing");
    const loaded = cached || dash;
    const inflight = this._chatInflight?.has(day) || (day === today && this._chatInflight?.has("current"));
    const error = this._chatErrors?.get(day) || (!this._data && this._error);
    if (!loaded && error && !inflight && !this._loading) {
      return `<div class="chat-state" role="alert"><ha-icon icon="mdi:cloud-off-outline" aria-hidden="true"></ha-icon><b>Couldn't load your conversation</b><span>${esc(error)}</span><button type="button" class="minibtn primary" data-act="chat-retry">Try again</button></div>`;
    }
    if (!loaded) {
      const row = (side, w) => `<span class="skel chat-skel-${side}" style="width:${w}%"></span>`;
      return `<div class="chat-skel" role="status" aria-label="Loading the conversation">${row("me", 58)}${row("sol", 46)}${row("me", 40)}${row("sol", 64)}</div>`;
    }
    if (day !== today) return `<div class="chat-state"><b>No messages that day</b></div>`;
    return `<div class="chat-state chat-empty"><ha-icon icon="mdi:creation-outline" aria-hidden="true"></ha-icon><b>Talk to Sol</b><span>“Had oatmeal and walked 20 minutes.” “Call mom Friday.” Type it or tap the mic; your PC sorts it into habits, food and tasks.</span></div>`;
  }

  // Sol's answer in one line, for a settled reply and for VoiceOver.
  _chatBrief(e) {
    const done = (e.proposals || []).filter((p) => p.state === "applied");
    const say = (p) => {
      switch (p.kind) {
        case "habit_completion":
          return `Checked off ${p.habit_name}`;
        case "routine_step_completion":
          return `${p.routine_name}: ${p.step_name} done`;
        case "task":
          return `Added task: ${p.title}`;
        case "task_completion":
          return `Finished ${p.task_title}`;
        case "meal_item":
          return `Logged ${p.spoken || "food"}`;
        default:
          return this._proposalText(p);
      }
    };
    if (!done.length) return solAppLogic.chatSummary(e.proposals);
    return `${say(done[0])}${done.length > 1 ? ` +${done.length - 1} more` : ""}`;
  }

  _chatItemHtml(e, key, today) {
    const l = e._local || null;
    const pendingLocal = l && !l.entry;
    const voice = l ? l.kind === "voice" : solAppLogic.chatKind(e) === "voice";
    const waiting = e.status === "queued" || e.status === "leased";
    const mic = `<ha-icon class="chat-glyph" icon="mdi:microphone" aria-hidden="true"></ha-icon>`;
    const text = pendingLocal ? l.text || "" : e.transcript || l?.text || "";
    const open = this._chatOpenItems || new Set();
    let mine;
    if (voice && !text)
      mine = `${mic}<span>${pendingLocal ? (l.status === "failed" ? "Voice note · not sent" : "Voice note · sending…") : waiting ? "Voice note · transcribing…" : "Voice note"}</span>`;
    else {
      const long = text.length > CHAT_LONG || text.split("\n").length > 6;
      const more = long && !open.has(`more:${key}`);
      mine = `${voice ? `${mic}<span class="sr">Voice note: </span>` : ""}<span class="chat-me-text${more ? " clamp" : ""}">${esc(text)}</span>${long ? `<button type="button" class="chat-more" data-act="chat-toggle" data-item="more:${esc(key)}" aria-expanded="${more ? "false" : "true"}">${more ? "More" : "Less"}</button>` : ""}`;
    }
    const first = esc(text.replace(/\s+/g, " ").trim().split(" ").slice(0, 5).join(" ") || "voice note");
    const thinking = (words) =>
      `<div class="chat-thinking"><span class="chat-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>${words}</span></div>`;
    const reach = this._chatReachError
      ? `<div class="chat-bad">Can't reach Sol right now; this updates when it can.</div>`
      : "";
    let state;
    let reply;
    let cls = "";
    if (pendingLocal) {
      state = l.status;
      if (l.status === "sending" || l.status === "sent") reply = thinking("Sending…");
      else if (l.status === "task") {
        const rel = l.due
          ? solAppLogic.relativeDay(l.due, this._data?.tasks?.today || solAppLogic.localIso())
          : "";
        const due = /^(Today|Tomorrow)$/.test(rel) ? rel.toLowerCase() : rel;
        reply = `<div>Added to your task Inbox${due ? `, due ${esc(due)}` : ""}.</div><div class="chat-note">Sol's text channel isn't installed yet.</div>`;
      } else {
        reply = `<div class="chat-bad">Didn't send: ${esc(l.error || "unknown error")}</div><div class="chat-acts"><button type="button" class="minibtn primary" data-act="chat-resend" data-local="${esc(l.id)}" aria-label="Try again: ${first}">Try again</button><button type="button" class="minibtn" data-act="chat-dismiss" data-local="${esc(l.id)}" aria-label="${voice ? "Discard" : "Dismiss"}: ${first}">${voice ? "Discard" : "Dismiss"}</button></div>`;
        cls = " chat-needs";
      }
    } else {
      state = solAppLogic.chatState(e);
      const busy = this._busy.has(`voice:${e.id}`);
      const retry = (label = "Ask again") =>
        `<button type="button" class="minibtn" data-act="voice-retry" data-entry="${esc(e.id)}" aria-label="${label}: ${first}">${label}</button>`;
      if (state === "queued") {
        const tasked = this._chatTasked?.get(String(e.id));
        const stuck =
          !voice &&
          !e.attempt_count &&
          Date.now() - (Date.parse(e.captured_at) || Date.now()) > CHAT_STUCK_MS;
        reply =
          thinking(
            e.attempt_count > 0
              ? "Queued to try again when your PC is on."
              : "Queued. Sol's PC picks it up when it's on.",
          ) + reach;
        if (tasked)
          reply += `<div class="chat-note">Added to your tasks${tasked.due ? ` (due ${esc(solAppLogic.relativeDay(tasked.due, this._data?.tasks?.today || solAppLogic.localIso()).toLowerCase())})` : ""}. Sol still reads it when the PC is on.</div>`;
        else if (stuck)
          reply += `<div class="chat-acts"><button type="button" class="minibtn" data-act="chat-task" data-entry="${esc(e.id)}" aria-label="Make it a task now: ${first}">Make it a task now</button></div>`;
      } else if (state === "thinking") reply = thinking("Thinking…") + reach;
      else if (state === "failed") {
        reply = `<div class="chat-bad">Sol couldn't finish this${e.error_message ? `: ${esc(e.error_message)}` : "."}</div><div class="chat-acts">${retry("Retry")}</div>`;
        cls = " chat-needs";
      } else {
        const props = e.proposals || [];
        const deciding = props.some((p) => !p.state || p.state === "needs_review");
        const expanded = deciding || open.has(key);
        if (solAppLogic.chatNeedsUser(e)) cls = " chat-needs";
        if (!expanded) {
          const nothing = !props.some((p) => p.state === "applied");
          reply = `<button type="button" class="chat-sum" data-act="chat-toggle" data-item="${esc(key)}" aria-expanded="false" aria-label="Sol: ${esc(this._chatBrief(e))}. Show details"><ha-icon class="chat-sum-icon${nothing ? " plain" : ""}" icon="${nothing ? "mdi:information-outline" : "mdi:check-circle"}" aria-hidden="true"></ha-icon><span class="chat-sum-text">${esc(this._chatBrief(e))}</span><ha-icon class="chat-sum-more" icon="mdi:chevron-down" aria-hidden="true"></ha-icon></button>`;
          return this._chatItemWrap(key, state, cls, voice, mine, reply, "sum", busy);
        }
        const names = {
          needs_review: "Needs your decision",
          skipped: "No change",
          undone: "Undone",
          dismissed: "Dismissed",
        };
        const list = props
          .map((p, i) => {
            const applied =
              p.state === "applied"
                ? p.kind === "task"
                  ? "Added to Inbox ✓"
                  : p.kind === "task_completion"
                    ? "Checked off ✓"
                    : "Applied ✓"
                : names[p.state] || "";
            // "Needs your decision" goes without saying under "N things need your OK".
            const sub = [
              deciding && p.state === "needs_review" ? "" : applied,
              this._mealFixLine(p),
              p.state === "needs_review" ? p.review_reason || p.state_reason : "",
            ]
              .filter(Boolean)
              .join(" · ");
            const acts = this._proposalActions(e, p, i);
            return `<div class="chat-prop"><div class="chat-prop-text">${esc(this._proposalText(p))}</div>${sub ? `<div class="chat-prop-sub">${esc(sub)}</div>` : ""}${acts ? `<div class="chat-acts">${acts}</div>` : ""}</div>`;
          })
          .join("");
        const fold = deciding
          ? ""
          : `<button type="button" class="minibtn chat-fold" data-act="chat-toggle" data-item="${esc(key)}" aria-expanded="true" aria-label="Hide details: ${first}">Hide</button>`;
        // Ask again (send it back to the PC) only once nothing waits for a decision.
        reply = `<div class="chat-says">${esc(solAppLogic.chatSummary(props))}</div>${list}${deciding ? "" : `<div class="chat-acts chat-foot">${retry()}${fold}</div>`}`;
      }
      return this._chatItemWrap(key, state, cls, voice, mine, reply, "", busy);
    }
    return this._chatItemWrap(key, state, cls, voice, mine, reply, "", false);
  }

  // The user's words on the right (a sun sticker, sky for a voice note), Sol's reply under them
  // as a card with the small mascot as its avatar (decorative; it changes with the theme).
  _chatItemWrap(key, state, cls, voice, mine, reply, kind, busy) {
    const pending = ["queued", "thinking", "sending", "sent"].includes(state);
    return `<div class="chat-item${cls}" data-state="${state === "done" || state === "failed" || state === "task" ? state : "pending"}">
      <div class="chat-me${voice ? " voice" : ""}">${mine}</div>
      ${solMascot(this.hasAttribute("dark"), "small")}<div class="chat-sol${kind ? ` ${kind}` : ""}${busy ? " chat-busy" : ""}${pending ? " waiting" : ""}"><span class="sr">Sol: </span>${reply}</div>
    </div>`;
  }

  _chatToggle(item) {
    const open = (this._chatOpenItems ||= new Set());
    if (open.has(item)) open.delete(item);
    else open.add(item);
    this._patchChat();
  }

  // ---- Composer

  // The microphone has the same weight as Send. While recording it turns into a stop button, and
  // the field gives way to a red recording bar with the running time; the bar is a second Stop
  // (it looked like one). Left of the bar, away from the key the finger just
  // pressed, a small bin throws the recording away unsent. Only the time changes each second, so the button keeps
  // focus.
  _chatMic(slot) {
    if (!slot) return;
    const mode = this._recStarting ? "starting" : this._rec ? "rec" : this._canRecord() ? "idle" : "off";
    const secs = this._rec ? Math.floor((Date.now() - this._rec.startedAt.getTime()) / 1000) : 0;
    const time = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
    if (slot.dataset.mode !== mode) {
      slot.dataset.mode = mode;
      slot.innerHTML = {
        starting: `<button type="button" class="chat-mic" disabled aria-label="Starting the microphone"><ha-icon class="chat-spin" icon="mdi:loading"></ha-icon></button>`,
        // The time shows once, in the red bar; this key is the square stop sign.
        rec: `<button type="button" class="chat-mic rec" data-act="voice-stop" aria-label="Stop and send the voice note"><span class="chat-recdot" aria-hidden="true"></span></button>`,
        idle: `<button type="button" class="chat-mic" data-act="voice-start" aria-label="Record a voice note"><ha-icon icon="mdi:microphone"></ha-icon></button>`,
        // No microphone outside the secure address: the tap says why (see _startRecording).
        off: `<button type="button" class="chat-mic off" data-act="voice-start" aria-label="Record a voice note (needs Sol's secure address)"><ha-icon icon="mdi:microphone-off"></ha-icon></button>`,
      }[mode];
      slot.closest(".chat-composer")?.classList.toggle("rec", mode === "rec");
    }
    for (const timer of slot
      .closest(".chat-composer")
      ?.querySelectorAll(".chat-rectime, .chat-rectime-big") || [])
      if (timer.textContent !== time) timer.textContent = time;
  }

  _chatDraftValue() {
    if (this._chatDraft == null) {
      try {
        this._chatDraft = sessionStorage.getItem("sol-app:chat-draft") || "";
      } catch (_) {
        this._chatDraft = "";
      }
    }
    return this._chatDraft;
  }

  _chatSaveDraft() {
    try {
      if (this._chatDraft) sessionStorage.setItem("sol-app:chat-draft", this._chatDraft);
      else sessionStorage.removeItem("sol-app:chat-draft");
    } catch (_) {
      /* private mode: the draft lives in memory only */
    }
  }

  _syncChatComposer() {
    const root = this.shadowRoot;
    const draft = this._chatDraftValue();
    for (const field of root.querySelectorAll('[name="chat-text"]')) {
      if (field.value !== draft && root.activeElement !== field) {
        field.value = draft;
        this._chatGrow(field);
      }
    }
    for (const send of root.querySelectorAll("[data-chat-send]")) send.disabled = !draft.trim();
    this._chatRecentSync(draft);
  }

  // ---- Recent meals: up to four of the user's own typed messages that became meal items, as
  // chips above the composer while the field is empty. A tap fills the field and focuses it; it
  // never sends. The loaded threads give the newest; a few strings kept on the phone cover days
  // that aren't loaded (the dashboard only carries the 20 newest entries).

  _chatRecentMeals() {
    const norm = (t) => t.replace(/\s+/g, " ").trim();
    const meal = (e) =>
      solAppLogic.chatKind(e) === "text" &&
      typeof e.transcript === "string" &&
      norm(e.transcript) &&
      (e.proposals || []).some(
        (p) => p.kind === "meal_item" && (p.state === "applied" || p.state === "needs_review"),
      );
    const loaded = this._chatEntriesAll()
      .filter(meal)
      .sort((a, b) => (Date.parse(b.captured_at) || 0) - (Date.parse(a.captured_at) || 0))
      .map((e) => norm(e.transcript));
    let kept = [];
    try {
      const saved = JSON.parse(localStorage.getItem("sol-app:recent-meals") || "[]");
      if (Array.isArray(saved)) kept = saved.filter((t) => typeof t === "string" && t);
    } catch (_) {
      /* storage blocked or unreadable: the loaded threads only */
    }
    const seen = new Set();
    const out = [];
    for (const t of [...loaded, ...kept]) {
      const k = t.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(t);
      if (out.length === 4) break;
    }
    // Keep only short messages on the phone (a handful of strings, never the long ones).
    const keep = JSON.stringify(out.filter((t) => t.length <= 200));
    if (keep !== this._chatRecentSaved) {
      this._chatRecentSaved = keep;
      try {
        localStorage.setItem("sol-app:recent-meals", keep);
      } catch (_) {
        /* storage blocked: nothing kept */
      }
    }
    return out;
  }

  // Shown only while the field is empty and nothing is being recorded.
  _chatRecentSync(draft) {
    const box = this.shadowRoot?.querySelector("#sheet .scrim:not(.closing) .chat-recent");
    if (!box) return;
    const show = !draft && !this._rec && !this._recStarting;
    const list = show ? this._chatRecentMeals() : [];
    const html = list
      .map(
        (t) =>
          `<button type="button" class="chip" data-recent="${esc(t)}" aria-label="${esc(`Fill in: ${t}`)}"><span class="chat-recent-text">${esc(t)}</span></button>`,
      )
      .join("");
    if (box.dataset.html !== html) {
      box.dataset.html = html;
      box.innerHTML = html;
    }
    if (box.hidden === Boolean(list.length)) box.hidden = !list.length;
  }

  _chatRecentWatch(box) {
    box?.addEventListener("click", (ev) => {
      const chip = ev.target.closest?.("[data-recent]");
      if (!chip) return;
      const field = this.shadowRoot.querySelector('#sheet .scrim:not(.closing) [name="chat-text"]');
      if (!field) return;
      field.value = chip.dataset.recent;
      field.focus({ preventScroll: true });
      // The same path as typing: the draft is saved, the field grows, Send enables, chips hide.
      this._chatInput(field);
      field.setSelectionRange?.(field.value.length, field.value.length);
    });
  }

  // Grows with the text up to about four lines (the cap is max-height in styles-capture.js).
  _chatGrow(field) {
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight + 2}px`;
    // A taller field makes the thread shorter: keep the newest message in sight.
    const thread = this._chatThreadEl;
    if (thread && this._chatAtBottom) thread.scrollTop = thread.scrollHeight;
  }

  _chatInput(field) {
    this._chatDraft = field.value;
    this._chatSaveDraft();
    this._chatGrow(field);
    this._syncChatComposer();
  }

  // The composer always writes to today: from an earlier day the view goes back to today first.
  _chatBackToToday() {
    if (this._chatDay() !== this._chatToday()) this._chatGo(this._chatToday());
  }

  // Shows the message at once, then hands it to the PC through the Habit API. The draft clears
  // straight away; a message that doesn't send stays in the thread with Try again.
  _sendChat() {
    const text = this._chatDraftValue().trim();
    if (!text) return;
    this._chatBackToToday();
    this._chatSeq = (this._chatSeq || 0) + 1;
    const local = {
      id: `local-${this._chatSeq}`,
      kind: "text",
      text,
      at: new Date().toISOString(),
      day: this._chatToday(),
      status: "sending",
      key: this._key("text", Date.now()),
    };
    (this._chatLocal ||= []).push(local);
    this._chatDraft = "";
    this._chatSaveDraft();
    for (const field of this.shadowRoot.querySelectorAll('[name="chat-text"]')) {
      field.value = "";
      this._chatGrow(field);
    }
    this._haptic("light");
    // The field keeps the focus (and the keyboard) after a typed send, so the next meal is
    // typed straight away. Called from the Send tap or Command-Enter, inside the gesture.
    this.shadowRoot.querySelector('#sheet [name="chat-text"]')?.focus({ preventScroll: true });
    return this._deliverChat(local);
  }

  async _deliverChat(local) {
    local.status = "sending";
    local.error = null;
    this._chatStick = true;
    this._patchChat();
    if (this._chatChannelMissing) return this._chatAsTask(local);
    try {
      const entry = await this._send({
        type: "sol_habits/capture_text",
        text: local.text,
        captured_at: local.at,
        idempotency_key: local.key,
      });
      if (!entry?.id) {
        local.status = "failed";
        local.error = "Sol didn't confirm the message.";
        this._patchChat();
        return false;
      }
      local.entry = entry;
      local.status = "sent";
      this._chatAliasLocal(local, entry);
      this._chatStick = true;
      this._patchChat();
      await this._chatRefresh();
      return true;
    } catch (error) {
      if (!this._chatUnknown(error)) {
        local.status = "failed";
        local.error = this._errorMessage(error);
        this._patchChat();
        return false;
      }
      // "Unknown command" means an integration without the chat only when the dashboard works on
      // this connection; otherwise Home Assistant is restarting and Try again will get through.
      if (this._dashOkGen == null || this._dashOkGen !== this._connGen) {
        local.status = "failed";
        local.error = "Sol is restarting. Try again in a moment.";
        this._patchChat();
        return false;
      }
      this._chatChannelMissing = true;
      return this._chatAsTask(local);
    }
  }

  // Before the text channel is installed, a message becomes an Inbox task, so nothing is lost.
  async _chatAsTask(local) {
    const { title, due } = solAppLogic.chatFallbackTask(
      local.text,
      this._data?.tasks?.today || solAppLogic.localIso(),
    );
    local.taskKey ||= this._key("task", Date.now());
    try {
      await this._send({
        type: "sol_habits/task_create",
        title,
        ...(due ? { due_date: due } : {}),
        idempotency_key: local.taskKey,
      });
      Object.assign(local, { status: "task", title, due });
      this._chatStick = true;
      this._patchChat();
      await this._load();
      this._patchChat();
      return true;
    } catch (error) {
      local.status = "failed";
      local.error = this._errorMessage(error);
      this._patchChat();
      return false;
    }
  }

  // A typed message waiting for a PC that's off: add it to the task Inbox now. The entry stays
  // queued (the Habit API can't cancel it), so the thread says Sol will still read it.
  async _chatEntryAsTask(entryId) {
    const e = this._chatEntriesAll().find((x) => String(x.id) === String(entryId));
    if (!e?.transcript || this._busy.has(`voice:${e.id}`)) return;
    const { title, due } = solAppLogic.chatFallbackTask(
      e.transcript,
      this._data?.tasks?.today || solAppLogic.localIso(),
    );
    const ok = await this._run(
      `voice:${e.id}`,
      {
        type: "sol_habits/task_create",
        title,
        ...(due ? { due_date: due } : {}),
        idempotency_key: `app-task-entry-${e.id}`.slice(0, 150),
      },
      "Added to your tasks",
      { grades: false, needsFresh: false, failText: "Couldn't add it to your tasks." },
    );
    if (ok) (this._chatTasked ||= new Map()).set(String(e.id), { title, due });
    this._patchChat();
  }

  _chatResend(id) {
    const local = (this._chatLocal || []).find((l) => l.id === id);
    if (!local || local.status !== "failed") return;
    this._chatBackToToday();
    return local.kind === "voice" ? this._saveVoice(local) : this._deliverChat(local);
  }

  _chatDismiss(id) {
    this._chatLocal = (this._chatLocal || []).filter((l) => l.id !== id);
    this._patchChat();
    this.shadowRoot.querySelector('[name="chat-text"]')?.focus({ preventScroll: true });
  }

  _chatRetryLoad() {
    this._chatErrors?.clear();
    this._patchChat();
    const day = this._chatDay();
    return Promise.allSettled([this._load(), this._chatLoadDay(day === this._chatToday() ? null : day)]).then(
      () => this._patchChat(),
    );
  }

  // ---- Polling: while something waits for the PC, check again, slower the longer nothing
  // changes (5 s, 15 s, 30 s, then every minute). The light inbox_day read when the integration
  // has it, else a full dashboard load.

  _chatWantsPoll() {
    const today = this._chatToday();
    const day = this._chatDay();
    return this._chatItems().some((e) => {
      const d = solAppLogic.chatDayOf(e);
      if (d !== today && d !== day) return false;
      if (e._local && !e._local.entry) return e._local.status === "sending" || e._local.status === "sent";
      return e.status === "queued" || e.status === "leased";
    });
  }

  _chatPollSync(open) {
    if (!open || !this._chatWantsPoll()) {
      clearTimeout(this._chatPollTimer);
      this._chatPollTimer = null;
      this._chatPollN = 0;
      return;
    }
    // While a check runs, redraws don't schedule the next one: the run does, at its end, with
    // the delay its own result decided.
    if (this._chatPollTimer || this._chatPolling) return;
    this._chatPollTimer = setTimeout(
      () => this._chatPollRun(),
      solAppLogic.chatPollDelay(this._chatPollN || 0),
    );
  }

  async _chatPollRun() {
    this._chatPollTimer = null;
    if (!this.isConnected || !this._isChatSheet()) return;
    this._chatPolling = true;
    try {
      await this._chatPollOnce();
    } finally {
      this._chatPolling = false;
    }
    this._patchChat();
  }

  async _chatPollOnce() {
    if (document.visibilityState === "visible") {
      const before = solAppLogic.chatSignature(this._chatEntriesAll());
      const today = this._chatToday();
      const day = this._chatDay();
      if (this._chatCmd === "missing") await this._load();
      else {
        await Promise.all([this._chatLoadDay(null), day !== today ? this._chatLoadDay(day) : null]);
        if (this._chatCmd === "missing") await this._load();
      }
      const changed = before !== solAppLogic.chatSignature(this._chatEntriesAll());
      this._chatPollN = changed ? 0 : (this._chatPollN || 0) + 1;
      // Sol answered: Today's counts and lists follow.
      if (changed && this._chatCmd === "ok") this._load();
    }
  }

  // ---- The keyboard

  // Keeps the chat sheet (and so its composer) above the iOS keyboard: while the keyboard covers
  // part of the screen, the scrim follows the visible area and the sheet uses all of it.
  _chatViewport(open) {
    const vv = globalThis.visualViewport;
    // No on-screen keyboard on desktop (a pinch zoom must not shrink the sheet).
    if (!vv || (open && this._isDesktop())) return;
    if (open && !this._chatVV) {
      this._chatVV = () => {
        const scrim = this.shadowRoot?.querySelector("#sheet .scrim:not(.closing)");
        if (!scrim) return;
        const covered = globalThis.innerHeight - vv.height - vv.offsetTop > 1 || vv.offsetTop > 1;
        scrim.style.top = covered ? `${vv.offsetTop}px` : "";
        scrim.style.height = covered ? `${vv.height}px` : "";
        scrim.style.bottom = covered ? "auto" : "";
        // A keyboard is tall (over 120 px); a browser toolbar sliding is not.
        const kb = covered && globalThis.innerHeight - vv.height > 120;
        const sheet = scrim.querySelector(".sheet");
        if (sheet && sheet.hasAttribute("data-kb") !== kb) sheet.toggleAttribute("data-kb", kb);
        // Keep the newest message in sight: now (reading scrollHeight lays the sheet out at its
        // new size) and again next frame, after iOS finishes moving the viewport.
        const thread = this._chatThreadEl;
        if (thread && this._chatAtBottom) {
          thread.scrollTop = thread.scrollHeight;
          requestAnimationFrame(() => (thread.scrollTop = thread.scrollHeight));
        }
      };
      vv.addEventListener("resize", this._chatVV);
      vv.addEventListener("scroll", this._chatVV);
      this._chatVV();
    } else if (!open && this._chatVV) {
      vv.removeEventListener("resize", this._chatVV);
      vv.removeEventListener("scroll", this._chatVV);
      this._chatVV = null;
      // The next sheet (a confirm opened with the keyboard up) starts at full height.
      const scrim = this.shadowRoot?.querySelector("#sheet .scrim");
      if (scrim) for (const k of ["top", "height", "bottom"]) scrim.style.removeProperty(k);
      scrim?.querySelector(".sheet")?.removeAttribute("data-kb");
    }
  }
}
