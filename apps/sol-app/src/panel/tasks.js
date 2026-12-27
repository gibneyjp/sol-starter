// Tasks tab and the task sheet.
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { esc, TASK_DONE_HIDE_MS } from "../constants.js";
import { solAppLogic } from "../logic.js";

export class TasksMethods {
  // Plan's Tasks page (the page around it comes from _renderPlan in panel/plan.js). Tasks are
  // always today's list, so a past day being fixed shows a line back to today instead.
  _renderTasksBody(counts) {
    const tasks = this._data.tasks;
    const problem = solAppLogic.tasksProblem(tasks);
    // Add is the strip's "+ Add" (the same place as Routines' and Habits' New);
    // a draft typed earlier is kept in the New task sheet, and the strip says so.
    const draft = this._taskDraft.trim();
    const open = counts.tasks ? `${counts.tasks} open` : "None open";
    let html = this._planHead("tasks", this._viewDay || problem ? "" : draft ? `${open} · draft kept` : open);
    if (this._viewDay)
      return (
        html +
        `${this._sec("plan-tasks-body")}<p class="planempty">Tasks always show today's list. <button class="link-inline" data-act="day-today">Back to today</button></p>`
      );
    if (problem) return html + `${this._sec("plan-tasks-body")}<p class="planempty">${esc(problem)}</p>`;
    // Nothing moves under a finger (habits.js _planVisit): a task the user ticks during this
    // visit stays where it was, shown done, though Sol's list drops a done task from Overdue,
    // Today and the rest; and it keeps the height its open row had (a done row is a little
    // shorter). Only for TASK_DONE_HIDE_MS, the time its Undo is up; then it slides
    // out (_taskHideDue) and lives under Completed at the bottom. A task done before this visit
    // (a finished Focus item) is not listed at all. A task moved to another group does move.
    const keep = this._planVisit("tasks", (v) => {
      v.h = new Map();
      v.lists = {};
      v.ticked = new Set();
      v.doneAt = new Map();
    });
    for (const el of (!keep.fresh &&
      this.shadowRoot?.querySelectorAll('#content [data-sec^="plan-group-"] [data-flip^="task:"]')) ||
      []) {
      if (
        el.querySelector('.hit[data-act="task-done"][data-done="0"]') &&
        !el.querySelector(".row.completing")
      )
        keep.h.set(el.dataset.flip, el.getBoundingClientRect().height);
    }
    const groups = solAppLogic.planTaskGroups(tasks);
    const listed = new Set(groups.flatMap((g) => g.list.map((t) => t.id)));
    for (const g of groups) {
      for (const t of g.list) if (!t.done && this._isCompleting(`task:${t.id}`)) keep.ticked.add(t.id);
      const was = keep.lists[g.key] || [];
      const ids = new Set(g.list.map((t) => t.id));
      const held = was
        .filter((t) => !ids.has(t.id) && !listed.has(t.id) && keep.ticked.has(t.id))
        .map((t) => ({ ...t, done: true }));
      // Every row keeps the place it had in this visit (a task reopened by Undo comes back where
      // it was, not where Sol lists it now); a task new to the group goes last.
      const order = new Map(was.map((t, i) => [t.id, i]));
      if (was.length)
        g.list = [...g.list, ...held].sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
      keep.lists[g.key] = g.list;
    }
    // Done rows: shown for TASK_DONE_HIDE_MS from the render that first drew them done, then gone.
    const now = Date.now();
    let next = Infinity;
    for (const g of groups) {
      for (const t of g.list) {
        if (!t.done) keep.doneAt.delete(t.id);
        else if (!keep.doneAt.has(t.id))
          keep.doneAt.set(t.id, keep.fresh || !keep.ticked.has(t.id) ? 0 : now);
      }
      g.list = g.list.filter((t) => {
        if (!t.done) return true;
        const left = keep.doneAt.get(t.id) + TASK_DONE_HIDE_MS - now;
        if (left > 0) next = Math.min(next, left);
        return left > 0;
      });
    }
    clearTimeout(this._taskHideTimer);
    this._taskHideTimer = next < Infinity ? setTimeout(() => this._taskHideDue(), next + 20) : null;
    if (keep.fresh && this._taskHist) this._taskHist.open = false;
    const history = this._taskHistoryHtml(tasks.today);
    if (!groups.some((g) => g.list.length))
      return html + `${this._sec("plan-tasks-none")}${this._doneSticker("No open tasks. Nice.")}${history}`;
    // Without a limit from the service, Focus shows just its count.
    const limit = Number(tasks.focus_limit) > 0 ? Number(tasks.focus_limit) : null;
    for (const g of groups) {
      const sec = this._sec(`plan-group-${g.key.replace("_", "")}`);
      // An empty group, Focus included, takes no room; the star on each row still focuses.
      if (!g.list.length) continue;
      // The far-off groups are cut to 3, so the soonest must come first.
      if (g.key === "upcoming" || g.key === "later") g.list = solAppLogic.planByDue(g.list);
      const opened = Boolean(this._tasksMore?.has(g.key));
      const shown = solAppLogic.planShown(g.key, g.list.length, opened);
      // Counts are of open tasks; a task ticked in this visit stays in place, shown done,
      // but no longer counts (in Focus's "n/limit" nor in "Show n more").
      const openCount = g.list.filter((t) => !t.done).length;
      const hiddenOpen = g.list.slice(shown).filter((t) => !t.done).length;
      let extra = `<span class="count">${g.key === "focus" && limit ? `${openCount}/${limit}` : openCount}</span>`;
      if (g.key === "overdue")
        extra += `<button class="link" data-act="overdue-today">All to today</button><button class="link" data-act="overdue-tomorrow">Tomorrow</button>`;
      // Upcoming, Later and No date show 3 until opened; opened, they offer to fold again.
      const more =
        shown < g.list.length
          ? `<button class="row planmore" data-act="task-more" data-group="${g.key}" aria-expanded="false"><div class="main">${hiddenOpen ? `Show ${hiddenOpen} more` : "Show more"}</div><ha-icon class="trail" icon="mdi:chevron-down" aria-hidden="true"></ha-icon></button>`
          : opened && solAppLogic.planShown(g.key, g.list.length) < g.list.length
            ? `<button class="row planmore" data-act="task-more" data-group="${g.key}" aria-expanded="true"><div class="main">Show fewer</div><ha-icon class="trail" icon="mdi:chevron-up" aria-hidden="true"></ha-icon></button>`
            : "";
      html += `${sec}<h3 class="plansub${g.key === "overdue" ? " bad" : ""}">${g.name}${extra}</h3><div class="card list">${g.list
        .slice(0, shown)
        .map((t) => this._taskRow(t, tasks.today, { minH: keep.h.get(`task:${t.id}`) || 0 }))
        .join("")}${more}</div>`;
    }
    return html + history;
  }

  // A ticked task's 7 s are up: its row slides shut, then the page draws without it. Never while
  // a finger is down or has just touched (nothing moves under a finger): it waits.
  _taskHideDue() {
    this._taskHideTimer = null;
    if (this._tab !== "plan" || this._planView !== "tasks") return;
    if (this._gesture || this._sheet || performance.now() - (this._userAt || -1e9) < 700) {
      this._taskHideTimer = setTimeout(() => this._taskHideDue(), 700);
      return;
    }
    const keep = this._planVisits?.tasks;
    const now = Date.now();
    const gone = [...(keep?.doneAt || [])]
      .filter(([, at]) => at && now - at >= TASK_DONE_HIDE_MS)
      .map(([id]) => id);
    const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const rows = reduce
      ? []
      : gone.map((id) => this.shadowRoot?.querySelector(`#content [data-flip="task:${id}"]`)).filter(Boolean);
    for (const el of rows) {
      const h = el.getBoundingClientRect().height;
      el.classList.add("task-gone");
      el.animate?.(
        [
          { height: `${h}px`, opacity: 1 },
          { height: "0px", opacity: 0 },
        ],
        { duration: 260, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "forwards" },
      );
    }
    // Completed (when open) gains what just left.
    if (gone.length && this._taskHist?.open) this._taskHistLoad(1);
    setTimeout(() => this._queueRender(true), rows.length ? 270 : 0);
  }

  // ---- Completed ----
  // A folded row at the bottom of Plan → Tasks. Opened, it reads finished tasks from Vikunja,
  // newest first, by day (logic.js taskHistoryDays), 25 at a time with "Show older". The check on
  // a row reopens that task. Folded again whenever the page is opened afresh.
  _taskHistoryHtml(today) {
    const h = (this._taskHist ||= {
      open: false,
      items: [],
      page: 0,
      hasMore: false,
      total: null,
      loading: false,
      error: null,
    });
    const count = h.total != null ? `<span class="count">${h.total}</span>` : "";
    const head = `<button class="row" data-act="task-history" aria-expanded="${h.open}"><span class="check on" aria-hidden="true"><ha-icon icon="mdi:check"></ha-icon></span><div class="main"><div class="title">Completed${count ? ` ${count}` : ""}</div><div class="sub">${h.open ? "Newest first" : "Finished tasks"}</div></div><ha-icon class="trail chev" icon="mdi:chevron-down" aria-hidden="true"></ha-icon></button>`;
    let body = "";
    if (h.open) {
      const days = solAppLogic.taskHistoryDays(h.items, today);
      body = days
        .map(
          (d) =>
            `<h3 class="plansub">${esc(d.label)}</h3>${d.list
              .map(
                (t) =>
                  `<div class="row done"><button class="hit" data-act="task-hist-reopen" data-task="${Number(t.id)}" aria-label="Reopen ${esc(t.title)}"><span class="check on"><ha-icon icon="mdi:check"></ha-icon></span></button><div class="main"><div class="title">${esc(t.title)}<span class="sr">, done</span></div><div class="sub">${esc([t.time, t.project_title && t.project_title !== "Inbox" ? t.project_title : ""].filter(Boolean).join(" · "))}</div></div></div>`,
              )
              .join("")}`,
        )
        .join("");
      if (h.loading) body += `<div class="row"><div class="main"><div class="sub">Loading…</div></div></div>`;
      else if (h.error)
        body += `<div class="row"><div class="main"><div class="sub">${esc(h.error)}</div></div><button class="link" data-act="task-history-more">Try again</button></div>`;
      else if (!h.items.length)
        body += `<div class="row"><div class="main"><div class="sub">Nothing finished yet.</div></div></div>`;
      else if (h.hasMore)
        body += `<button class="row planmore" data-act="task-history-more"><div class="main">Show older</div><ha-icon class="trail" icon="mdi:chevron-down" aria-hidden="true"></ha-icon></button>`;
    }
    return `${this._sec("plan-taskhist")}<div class="card list plangap taskhist">${head}${body}</div>`;
  }

  _taskHistToggle() {
    const h = this._taskHist;
    const open = !h.open;
    this._planResize("plan-taskhist", () => (h.open = open), '[data-act="task-history"]');
    if (open) this._taskHistLoad(1);
  }

  // Page 1 replaces the list (fresh on every open); later pages add to it.
  async _taskHistLoad(page) {
    const h = this._taskHist;
    if (!h || (h.loading && page !== 1)) return;
    const seq = (h.seq = (h.seq || 0) + 1);
    h.loading = true;
    h.error = null;
    this._queueRender();
    try {
      const r = await this._send({ type: "sol_habits/tasks_completed", page });
      if (seq !== h.seq) return;
      const items = Array.isArray(r?.items) ? r.items : [];
      const seen = new Set(page === 1 ? [] : h.items.map((t) => t.id));
      h.items = page === 1 ? items : [...h.items, ...items.filter((t) => !seen.has(t.id))];
      h.page = page;
      h.hasMore = Boolean(r?.has_more);
      h.total = Number.isFinite(Number(r?.total)) ? Number(r.total) : h.items.length;
    } catch (err) {
      if (seq !== h.seq) return;
      const msg = this._errorMessage(err);
      h.error = /unknown command|not loaded/i.test(msg)
        ? "Completed needs Home Assistant restarted once to finish setting up."
        : `Couldn't load finished tasks. ${solAppLogic.sentence(msg)}`;
    } finally {
      if (seq === h.seq) h.loading = false;
      this._queueRender();
    }
  }

  async _taskHistReopen(taskId) {
    const h = this._taskHist;
    const t = h?.items.find((x) => x.id === taskId);
    const ok = await this._task(taskId, "reopen", null, t?.title || null);
    if (ok && h) {
      h.items = h.items.filter((x) => x.id !== taskId);
      if (h.total) h.total -= 1;
      this._queueRender();
    }
  }

  _planMore(group) {
    this._tasksMore ||= new Set();
    const open = !this._tasksMore.has(group);
    // The group's card grows or shrinks in place; focus stays on the toggle (panel/habits.js).
    this._planResize(
      `plan-group-${group.replace("_", "")}`,
      () => (open ? this._tasksMore.add(group) : this._tasksMore.delete(group)),
      `[data-act="task-more"][data-group="${CSS.escape(group)}"]`,
    );
  }

  // "Add a task" on Plan: a small New task sheet with its field focused, so the keyboard opens
  // in the same tap (iOS only opens it for a focus made during the tap). The + button is the Sol
  // chat now; this is where a task with a date and a list is typed directly.
  _openTaskComposer() {
    this._taskAdded = null;
    this._openSheet({ kind: "task-new" }, { sync: true });
    this.shadowRoot.querySelector('#sheet [name="task-title"]')?.focus({ preventScroll: true });
  }

  // Static markup on purpose: the typed text, the add button's state and the selected chip are set
  // by _syncComposer, so re-renders never replace the field the user is typing in.
  _taskComposer(inSheet) {
    const dues = [
      ["today", "Today"],
      ["tomorrow", "Tomorrow"],
      ["date", "Date…"],
      ["none", "No date"],
    ];
    // Like Sol Habits: Inbox is the default (no project_id sent), other lists are optional.
    const projects = (this._data?.tasks?.projects || []).filter(
      (p) => String(p.title).toLowerCase() !== "inbox",
    );
    const picker = projects.length
      ? `<label class="field" style="padding-top:0"><span class="sub">List</span><select name="task-project" aria-label="Task list"><option value="">Inbox</option>${projects.map((p) => `<option value="${Number(p.id)}">${esc(p.title)}</option>`).join("")}</select></label>`
      : "";
    return `<form class="card" data-form="task"${inSheet ? ' id="task-new-form"' : ""} style="${inSheet ? "" : "margin-top:4px"}">
      <div class="addbar"><input name="task-title" placeholder="New task" autocomplete="off" enterkeyhint="send" maxlength="250" aria-label="New task title">
      ${inSheet ? "" : `<button class="go" data-task-go type="submit" disabled aria-label="Add task"><ha-icon icon="mdi:arrow-up"></ha-icon></button>`}</div>
      <div class="duechips" role="group" aria-label="Due date">${dues.map(([id, label]) => `<button type="button" data-keep-focus data-act="task-due" data-due="${id}">${label}</button>`).join("")}</div>
      <div class="quickdate" data-quick-date hidden aria-live="polite"></div>
      ${inSheet ? `<div class="quickdate added" data-task-added hidden aria-live="polite"></div>` : ""}
      <label class="field" data-due-date hidden style="padding-top:0"><span class="sub">Due</span><input type="date" name="task-date" aria-label="Due date"></label>
      ${picker}
    </form>`;
  }

  _findTask(taskId) {
    const t = this._data?.tasks;
    if (!t) return null;
    for (const list of Object.values(t.groups || {})) {
      const found = (list || []).find((x) => x.id === taskId);
      if (found)
        return { ...found, focused: found.focused || (t.focus || []).some((f) => f.task_id === taskId) };
    }
    const f = (t.focus || []).find((x) => x.task_id === taskId);
    return f
      ? {
          id: f.task_id,
          title: f.title,
          project_title: f.project_title,
          due_date: solAppLogic.focusDueDate(f),
          done: f.done,
          url: f.url,
          focused: true,
        }
      : null;
  }

  _renderTaskSheet(taskId) {
    const t = this._findTask(taskId);
    if (!t)
      return `<h3 id="sheet-title">Task not found</h3><p>It may have been finished elsewhere.</p><div class="actions"><button class="btn" data-act="close">Close</button></div>`;
    const today = this._data?.tasks?.today || solAppLogic.localIso();
    const facts = [
      t.due_date ? `Due ${solAppLogic.relativeDay(t.due_date, today).toLowerCase()}` : "No due date",
      t.project_title ? `In ${t.project_title}` : "",
      t.priority >= 3 ? "High priority" : "",
      t.repeats ? "Repeats" : "",
    ].filter(Boolean);
    // Only absolute web links are opened; anything else is ignored rather than guessed at.
    const url = /^https?:\/\//.test(t.url || "") ? t.url : null;
    const act = (a, label, cls = "") =>
      `<button class="btn ${cls}" data-act="${a}" data-task="${t.id}" data-done="${t.done ? 1 : 0}" data-focused="${t.focused ? 1 : 0}">${label}</button>`;
    // Move to another day (Things' "When"), hiding the choice the task already has.
    const moves = [
      ["today", "Today", today],
      ["tomorrow", "Tomorrow", solAppLogic.addDays(today, 1)],
      ["week", "Next week", solAppLogic.addDays(today, 7)],
      ["none", "No date", null],
    ].filter(([, , day]) => (day || null) !== (t.due_date || null));
    const moveRow =
      t.done || t.repeats
        ? ""
        : `<div class="duechips" role="group" aria-label="Move to" style="margin:4px 0 12px"><span class="sub" style="align-self:center;margin-right:4px">Move to</span>${moves.map(([id, label]) => `<button type="button" data-act="task-move" data-task="${t.id}" data-to="${id}" data-from="${esc(t.due_date || "")}">${label}</button>`).join("")}<label class="datechip">Date…<input type="date" name="task-move-date" min="${esc(today)}" value="${esc(t.due_date || "")}" data-task="${t.id}" data-from="${esc(t.due_date || "")}" aria-label="Move to a date"></label></div>`;
    // Focus is a small link under the actions, the same task-focus tap as the row's star.
    const focusLink = t.done
      ? ""
      : `<p class="taskfocus"><button class="link-inline" data-act="task-focus" data-task="${t.id}" data-focused="${t.focused ? 1 : 0}">${t.focused ? "Remove from focus" : "Add to focus"}</button></p>`;
    return `<h3 id="sheet-title">${esc(t.title)}</h3><p>${esc(facts.join(" · "))}</p>${moveRow}<div class="actions">
      ${act("task-done", t.done ? "Reopen" : "Complete", t.done ? "" : "primary")}
      ${url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener" style="display:flex;align-items:center;justify-content:center;text-decoration:none">Open in Vikunja</a>` : ""}
      <button class="btn" data-act="close">Close</button>${focusLink}</div>`;
  }
}
