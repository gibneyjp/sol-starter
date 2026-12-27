// Gym: Edit days (sheet kind "gym-days"). A draft of the day types (s.draft) is edited in place:
// rename, move up or down, in or out of the rotation, focus areas with how many exercises each
// (steppers; 0 removes the area), add an area, add a day, remove a day (asked first, inline).
// Save sends the whole list in its order through gym_day_types_save (no id = new, a missing one
// is archived by the server). The draft is the sheet's own (ownDraft), so a redraw never moves
// typed names between days. The limits are the backend's (GYM_DAY_LIMITS: names 1 to 80
// characters, 1 to 10 exercises per area, each area once a day, at most 20 days), so nothing is
// refused only on Save; and closing with changes (×, Cancel, a tap beside, a drag down, Escape)
// asks "Discard changes?" first (panel/index.js _sheetDirty and _askDiscard read s.dirty).
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";
import { bodyMap } from "../body.js";
import { GY } from "./gym.js";

const GYM_DAY_LIMITS = { name: 80, perArea: 10, days: 20 };

export class GymDaysMethods {
  _gymOpenDays() {
    const g = this._gymS?.data;
    if (!g) return;
    const draft = [...(g.day_types || [])]
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .map((d) => ({
        id: d.id,
        name: d.name,
        in_rotation: d.in_rotation !== false,
        focus: (d.focus || []).map((f) => ({ area: f.area, exercises: f.exercises })),
      }));
    // A page: "‹ Gym · Edit days · Save". Save is the form's submit, off until
    // something changed; Back with changes asks first (_sheetDirty reads s.dirty).
    this._openSheet({
      kind: "gym-days",
      draft,
      ownDraft: true,
      ask: null,
      dirty: false,
      page: {
        back: "Gym",
        title: "Edit days",
        action: { label: "Save", submit: "gy-days-form", disabled: true },
      },
    });
  }

  _gymDaysSheet(s) {
    const L = solAppLogic;
    const areas = this._gymAreas();
    const all = Object.keys(areas);
    const n = s.draft.length;
    const days = s.draft
      .map((d, i) => {
        const used = new Set(d.focus.map((f) => f.area));
        const focus = d.focus
          .map(
            (f, j) =>
              `<div class="gy-frow"><span class="gy-fname">${esc(L.gymName(f.area))}</span><div class="gy-fstep" role="group" aria-label="${esc(`${L.gymName(f.area)} exercises`)}"><button type="button" class="gy-sb" data-act="gym" data-action="dd-f" data-i="${i}" data-j="${j}" data-d="-1" aria-label="${esc(`${L.gymName(f.area)}: one fewer${f.exercises === 1 ? ", removes it" : ""}`)}">${GY.icon(f.exercises === 1 ? "mdi:close" : "mdi:minus")}</button><b aria-live="polite">${f.exercises}</b><button type="button" class="gy-sb" data-act="gym" data-action="dd-f" data-i="${i}" data-j="${j}" data-d="1" aria-label="${esc(`${L.gymName(f.area)}: one more${f.exercises >= GYM_DAY_LIMITS.perArea ? ", at the most" : ""}`)}"${f.exercises >= GYM_DAY_LIMITS.perArea ? " disabled" : ""}>${GY.icon("mdi:plus")}</button></div></div>`,
          )
          .join("");
        const free = all.filter((a) => !used.has(a));
        const add = free.length
          ? `<label class="gy-fadd"><span class="sr">Add an area to ${esc(d.name || "this day")}</span><select name="gymday-add-${i}" data-i="${i}"><option value="">+ Add an area</option>${free.map((a) => `<option value="${a}">${esc(L.gymName(a))}</option>`).join("")}</select></label>`
          : "";
        const ask =
          s.ask === i
            ? `<div class="gy-ask" role="group" aria-label="Remove ${esc(d.name)}?"><span>Remove ${esc(d.name || "this day")}? Past workouts keep it.</span><button type="button" class="btn small danger" data-act="gym" data-action="dd-rm-yes" data-i="${i}">Remove</button><button type="button" class="btn small" data-act="gym" data-action="dd-rm-no">Keep</button></div>`
            : "";
        return `<div class="card gy-dd${d.in_rotation ? "" : " out"}">
          <div class="gy-ddhead"><span class="gy-ddn" aria-hidden="true">${d.in_rotation ? s.draft.slice(0, i + 1).filter((x) => x.in_rotation).length : "–"}</span>
            <label class="gy-ddname"><span class="sr">Day ${i + 1} name</span><input name="gymday-name-${i}" data-i="${i}" type="text" maxlength="${GYM_DAY_LIMITS.name}" value="${esc(d.name)}" placeholder="Day name" autocomplete="off"></label>
            <button type="button" class="iconbtn" data-act="gym" data-action="dd-move" data-i="${i}" data-d="-1" aria-label="${esc(`Move ${d.name} up`)}"${i === 0 ? " disabled" : ""}>${GY.icon("mdi:arrow-up")}</button>
            <button type="button" class="iconbtn" data-act="gym" data-action="dd-move" data-i="${i}" data-d="1" aria-label="${esc(`Move ${d.name} down`)}"${i === n - 1 ? " disabled" : ""}>${GY.icon("mdi:arrow-down")}</button></div>
          <div class="gy-ddbody">${bodyMap({ load: L.gymFocusLoad(d.focus, areas), mode: "focus", size: "sm", label: "" })}<div class="gy-flist">${focus || `<p class="gy-none">No areas yet.</p>`}${add}</div></div>
          <div class="gy-ddfoot"><button type="button" class="chip gy-rot${d.in_rotation ? " on" : ""}" data-act="gym" data-action="dd-rot" data-i="${i}" aria-pressed="${d.in_rotation}">${GY.icon(d.in_rotation ? "mdi:sync" : "mdi:sync-off")}${d.in_rotation ? "In the rotation" : "Out of the rotation"}</button><button type="button" class="btn small quiet gy-rm" data-act="gym" data-action="dd-rm" data-i="${i}">${GY.icon("mdi:delete-outline")}Remove</button></div>${ask}</div>`;
      })
      .join("");
    const busy = this._busy.has("gym-days");
    const paged = this._pageHasHead(s);
    if (paged) {
      s.page.action.disabled = !s.dirty || busy;
      // Back lands on Plan → Gym (a plain close when that is the screen under the page).
      const onGym = this._tab === "plan" && this._planView === "gym";
      s.page.onBack = onGym
        ? null
        : () => {
            this._closeSheet({ dismissed: true });
            this._planGo("gym");
          };
    }
    const foot = paged
      ? ""
      : `<div class="actions"><button class="btn primary" type="submit"${busy ? " disabled" : ""}>Save days</button><button class="btn" type="button" data-act="close">Cancel</button></div>`;
    return `<form id="gy-days-form" data-form="gym-days" autocomplete="off">${paged ? "" : `<h3 id="sheet-title">Edit days</h3>`}<p>The rotation runs top to bottom, then starts over. A day names the areas to hit and how many exercises for each; you pick the lifts each time.</p>
      <div class="gy-ddlist">${days}</div>
      ${n >= GYM_DAY_LIMITS.days ? `<p class="gy-key">${GYM_DAY_LIMITS.days} days is the most a rotation can have.</p>` : `<button type="button" class="gy-slot any gy-ddadd" data-act="gym" data-action="dd-add"><span class="gy-slotadd">${GY.icon("mdi:plus")}Add a day</span></button>`}
      ${foot}</form>`;
  }

  _gymDaysAct(d) {
    const s = this._sheet;
    if (s?.kind !== "gym-days") return false;
    const i = Number(d.i);
    const day = s.draft[i];
    const done = () => {
      s.dirty = true;
      this._queueRender(true);
      return true;
    };
    switch (d.action) {
      case "dd-move": {
        const j = i + Number(d.d);
        if (!day || j < 0 || j >= s.draft.length) return true;
        s.draft.splice(i, 1);
        s.draft.splice(j, 0, day);
        s.ask = null;
        this._haptic("selection");
        done();
        // Focus follows the moved day's button, so VoiceOver and a keyboard keep their place.
        requestAnimationFrame(() =>
          this.shadowRoot
            .querySelector(`#sheet [data-action="dd-move"][data-i="${j}"][data-d="${d.d}"]:not([disabled])`)
            ?.focus({ preventScroll: true }),
        );
        return true;
      }
      case "dd-f": {
        const f = day?.focus[Number(d.j)];
        if (!f) return true;
        f.exercises = Math.min(GYM_DAY_LIMITS.perArea, f.exercises + Number(d.d));
        if (f.exercises <= 0) day.focus.splice(Number(d.j), 1);
        this._haptic("selection");
        return done();
      }
      case "dd-rot":
        if (day) day.in_rotation = !day.in_rotation;
        return done();
      case "dd-rm":
        s.ask = i;
        return done();
      case "dd-rm-no":
        s.ask = null;
        return done();
      case "dd-rm-yes":
        s.draft.splice(i, 1);
        s.ask = null;
        return done();
      case "dd-add":
        if (s.draft.length >= GYM_DAY_LIMITS.days) return true;
        s.draft.push({ id: null, name: `Day ${s.draft.length + 1}`, in_rotation: true, focus: [] });
        done();
        requestAnimationFrame(() => {
          const f = this.shadowRoot.querySelector(`#sheet [name="gymday-name-${s.draft.length - 1}"]`);
          // Focus brings it into sight inside the sheet only (index.js _fieldIntoView); a
          // scrollIntoView here also scrolled the page around the sheet on the iPhone.
          f?.focus({ preventScroll: true });
          f?.select?.();
        });
        return true;
    }
    return false;
  }

  _gymDaysInput(t) {
    const s = this._sheet;
    if (s?.kind !== "gym-days") return false;
    const i = Number(t.dataset.i);
    const day = s.draft[i];
    if (!day) return false;
    if (t.name.startsWith("gymday-name-")) {
      day.name = t.value;
      s.dirty = true;
      // The header's Save turns on as the user types (no redraw, so the caret stays put).
      if (s.page?.action?.disabled) {
        s.page.action.disabled = false;
        const b = this.shadowRoot?.querySelector("#sheet .pg-act");
        if (b) b.disabled = false;
      }
      return true;
    }
    if (t.name.startsWith("gymday-add-") && t.value) {
      if (!day.focus.some((f) => f.area === t.value)) day.focus.push({ area: t.value, exercises: 1 });
      s.dirty = true;
      this._queueRender(true);
      return true;
    }
    return false;
  }

  _gymSaveDays() {
    const s = this._sheet;
    if (s?.kind !== "gym-days") return;
    const list = s.draft.map((d) => ({
      ...(d.id ? { id: d.id } : {}),
      name: String(d.name || "").trim(),
      in_rotation: Boolean(d.in_rotation),
      focus: d.focus.filter((f) => f.exercises > 0),
    }));
    if (list.some((d) => !d.name)) return this._showToast("Every day needs a name.");
    if (list.some((d) => d.name.length > GYM_DAY_LIMITS.name))
      return this._showToast(`Day names go up to ${GYM_DAY_LIMITS.name} characters.`);
    if (list.length > GYM_DAY_LIMITS.days)
      return this._showToast(`A rotation has at most ${GYM_DAY_LIMITS.days} days.`);
    if (list.some((d) => new Set(d.focus.map((f) => f.area)).size !== d.focus.length))
      return this._showToast("Each area can be in a day once.");
    if (!list.some((d) => d.in_rotation)) return this._showToast("Keep at least one day in the rotation.");
    return this._gymWrite(
      "gym-days",
      { type: "sol_habits/gym_day_types_save", day_types: list },
      {
        failText: "Couldn't save the days.",
        haptic: "success",
        onResult: (days) => {
          const g = this._gymS?.data;
          if (g && Array.isArray(days)) g.day_types = days;
          s.dirty = false;
          // The user's own reorder: the start cards follow it now (gym.js _gymStartOrder).
          this._gymDaysRev = (this._gymDaysRev || 0) + 1;
          if (this._sheet === s) this._closeSheet();
          this._showToast("Days saved");
          // The next day in the rotation may have changed.
          this._gymLoad();
        },
      },
    );
  }

  // Closing Edit days with changes: "Discard changes?" (the confirm sheet; Keep editing goes back
  // to the same draft).
  _gymDaysAskDiscard() {
    const s = this._sheet;
    if (s?.kind !== "gym-days") return false;
    this._haptic("warning");
    this._openSheet({
      kind: "confirm",
      prev: s,
      title: "Discard changes?",
      body: "Your changes to the days aren't saved.",
      confirm: "Discard changes",
      cancel: "Keep editing",
      onConfirm: () => {},
    });
    return true;
  }
}
