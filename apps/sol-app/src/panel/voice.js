// Voice recording and the Voice Inbox's proposals, used by the Sol chat (panel/chat.js).
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

import { esc, num } from "../constants.js";
import { solAppLogic } from "../logic.js";

// Keeps one voice note's WebSocket message under Home Assistant's 4 MiB limit (see below).
const MAX_AUDIO_BYTES = 2_800_000;

export class VoiceMethods {
  _canRecord() {
    return Boolean(
      globalThis.isSecureContext && navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder,
    );
  }

  // The permission prompt can take seconds: a second tap meanwhile does nothing (one stream), and
  // a sheet closed meanwhile gets no hidden recording (the stream is stopped at once).
  async _startRecording() {
    if (this._rec || this._recStarting) return;
    if (!this._canRecord()) return this._showToast("Voice needs a secure (HTTPS) address.");
    const sheet = this._sheet;
    this._recStarting = true;
    this._patchChat();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      return this._showToast(
        error?.name === "NotAllowedError"
          ? "Microphone permission was not granted."
          : this._errorMessage(error),
      );
    } finally {
      this._recStarting = false;
      this._patchChat();
    }
    if (!this.isConnected || this._sheet !== sheet || this._rec) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const types = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
    const mimeType = types.find((t) => MediaRecorder.isTypeSupported?.(t)) || "";
    let recorder;
    try {
      recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType, audioBitsPerSecond: 64_000 } : { audioBitsPerSecond: 64_000 },
      );
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      return this._showToast("This phone couldn't start recording. Try again.");
    }
    const rec = { recorder, stream, chunks: [], startedAt: new Date() };
    // Home Assistant drops any WebSocket message over 4 MiB, and that drops the whole connection.
    // Audio travels as base64 (a third bigger), so a note stops itself at 2.8 MB (about 5 minutes).
    rec.bytes = 0;
    recorder.ondataavailable = (event) => {
      if (!event.data?.size) return;
      rec.chunks.push(event.data);
      rec.bytes += event.data.size;
      if (rec.bytes >= MAX_AUDIO_BYTES * 0.97 && recorder.state === "recording") {
        rec.hitLimit = true;
        recorder.stop();
      }
    };
    recorder.onstop = () => this._finishRecording(rec);
    rec.limit = setTimeout(
      () => {
        rec.hitLimit = true;
        this._stopRecording();
      },
      5 * 60 * 1000,
    );
    this._rec = rec;
    try {
      recorder.start(1000);
    } catch (error) {
      this._releaseRecording(rec);
      this._rec = null;
      this._queueRender(true);
      return this._showToast("This phone couldn't start recording. Try again.");
    }
    this._haptic("medium");
    this._announce("Recording. Tap stop to send it to Sol.");
    this._queueRender(true);
  }

  // ---- The Back Tap link (/sol?capture=voice) ------------------

  // Same shape as deep work's /sol?reflect=deep-work link: Home Assistant's navigation
  // (location-changed) and the browser's (popstate) while the panel is on the page.
  _capWatchLink(on) {
    if (on) {
      if (!this._capOnLocation) this._capOnLocation = () => this._capCheckLink();
      window.addEventListener("location-changed", this._capOnLocation);
      window.addEventListener("popstate", this._capOnLocation);
      this._capCheckLink();
    } else if (this._capOnLocation) {
      window.removeEventListener("location-changed", this._capOnLocation);
      window.removeEventListener("popstate", this._capOnLocation);
    }
  }

  // Takes ?capture=voice off the address (a reload or Back must not record again), then acts.
  _capCheckLink() {
    let link;
    try {
      link = solAppLogic.captureLink(location.search);
    } catch (_) {
      return;
    }
    if (!link.voice) return;
    try {
      history.replaceState(history.state, "", `${location.pathname}${link.search}${location.hash}`);
    } catch (_) {
      /* a sandboxed frame; the flag below still runs once */
    }
    this._capLinkPending = true;
    this._capLinkRun();
  }

  // Opens the Sol chat and starts recording with no tap. Waits while the page is hidden (the
  // visibility listener in panel/index.js calls again). Recording needs no hass; sending waits
  // for Stop as always. A recording already running is left alone; a chat already open stays as
  // it is (its typed draft too); another sheet with unsaved changes is not replaced.
  async _capLinkRun() {
    if (!this._capLinkPending || !this.shadowRoot || !this.isConnected) return;
    if (document.visibilityState !== "visible") return;
    this._capLinkPending = false;
    if (this._rec || this._recStarting) {
      if (!this._isChatSheet()) this._showToast("Already recording.");
      return;
    }
    if (this._sheet && !this._isChatSheet()) {
      if (this._sheetDirty()) return this._showToast("Finish this first, then tap + to record.");
      this._sheet = null;
    }
    if (!this._isChatSheet()) this._openCaptureSheet();
    try {
      await this._startRecording();
    } catch (_) {
      /* the checks below leave the mic button ready */
    }
    if (this._rec || !this._isChatSheet()) return;
    // A failed start (no permission, WebKit wanting a tap) leaves the chat open, mic ready.
    this._recStarting = false;
    this._patchChat();
    if (this._canRecord()) this._showToast("Tap the mic to record.");
  }

  _stopRecording() {
    const rec = this._rec;
    if (rec && rec.recorder.state !== "inactive") rec.recorder.stop();
  }

  // The discard key beside the recording bar: stops the microphone and sends nothing (or a
  // recording started by accident would be a two-second empty note).
  _cancelRecording() {
    const rec = this._rec;
    if (!rec) return;
    rec.cancelled = true;
    if (rec.recorder.state !== "inactive") rec.recorder.stop();
    else this._finishRecording(rec);
  }

  _releaseRecording(rec) {
    if (!rec) return;
    clearTimeout(rec.limit);
    rec.stream.getTracks().forEach((track) => track.stop());
  }

  async _finishRecording(rec) {
    this._releaseRecording(rec);
    if (this._rec === rec) this._rec = null;
    this._queueRender(true);
    if (rec.cancelled) {
      rec.chunks.length = 0;
      this._haptic("light");
      this._announce("Recording discarded. Nothing was sent.");
      // The discard key is gone with the bar; focus goes to the microphone, where it began.
      requestAnimationFrame(() =>
        this.shadowRoot?.querySelector(".chat-mic")?.focus({ preventScroll: true }),
      );
      return this._showToast("Recording discarded.");
    }
    const blob = new Blob(rec.chunks, { type: rec.recorder.mimeType || "audio/webm" });
    if (!blob.size) return this._showToast("The recording was empty. Please try again.");
    if (blob.size > MAX_AUDIO_BYTES)
      return this._showToast("That recording is too long to send. Record a shorter note and try again.");
    if (rec.hitLimit) this._showToast("Notes stop at 5 minutes. Saving what you said.");
    this._announce("Recording stopped. Sending it to Sol.");
    let base64;
    try {
      base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",", 2)[1] || "");
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    } catch (_) {
      return this._showToast("The recording couldn't be read. Please record it again.");
    }
    const message = {
      type: "sol_habits/capture_voice",
      content_type: (blob.type || "audio/mp4").toLowerCase(),
      audio_base64: base64,
      captured_at: rec.startedAt.toISOString(),
      duration_ms: Math.max(0, Date.now() - rec.startedAt.getTime()),
      // One key per recording: the integration turns a retry of this note into the same save.
      idempotency_key: this._key("voice", rec.startedAt.getTime()),
    };
    // The note shows in the chat at once ("Voice note · sending"), and Sol's answer follows it.
    this._chatSeq = (this._chatSeq || 0) + 1;
    const local = {
      id: `local-${this._chatSeq}`,
      kind: "voice",
      at: message.captured_at,
      day: this._chatToday(),
      status: "sending",
      message,
    };
    (this._chatLocal ||= []).push(local);
    this._chatStick = true;
    return this._saveVoice(local);
  }

  // A voice note doesn't depend on the day's data, so it never waits for a load. Each save has its
  // own busy key, so a second note can be recorded while the first uploads. If saving fails (Home
  // Assistant restarting, say) the recording is kept and Try again sends it again with the same key,
  // so a note that did save the first time is never saved twice.
  async _saveVoice(local) {
    const key = `voice-save:${local.message?.idempotency_key || local.id}`;
    if (!local.message || this._busy.has(key)) return false;
    local.status = "sending";
    local.error = null;
    this._busy.add(key);
    this._patchChat();
    let ok = false;
    try {
      const entry = await this._send(local.message);
      ok = true;
      local.status = "sent";
      if (entry?.id) {
        local.entry = entry;
        this._chatAliasLocal(local, entry);
      }
      local.message = null; // the audio is the server's now
      this._haptic("success");
      if (!this._isChatSheet()) this._showToast("Voice note saved. Sol will read it when your PC is on.");
    } catch (error) {
      local.status = "failed";
      local.error = this._errorMessage(error);
      if (!this._isChatSheet())
        this._showToast("The voice note didn't save.", { label: "Retry", run: () => this._saveVoice(local) });
    } finally {
      this._busy.delete(key);
      this._patchChat();
    }
    if (ok) await this._chatRefresh();
    return ok;
  }

  _inboxEntries() {
    const inbox = this._data?.inbox;
    return Array.isArray(inbox) ? inbox : inbox?.items || [];
  }

  _inboxNeedsYou() {
    return this._inboxEntries().filter(
      (e) =>
        e.status === "review_required" ||
        (e.proposals || []).some((p) => p.state === "needs_review" && p.kind !== "meal_item"),
    ).length;
  }

  _proposalText(p) {
    switch (p.kind) {
      case "habit_completion":
        return `Check off ${p.habit_name}${p.completion === "minimum" ? " (minimum)" : ""}${p.value != null ? ` · ${num(p.value)} ${p.unit || ""}` : ""}`;
      case "routine_step_completion":
        return `${p.routine_name}: ${p.step_name}${p.completion === "minimum" ? " (short version)" : ""}`;
      case "meal_item": {
        const amount = p.quantity != null ? ` · ${num(p.quantity)} ${p.unit || ""}` : "";
        const match = p.match?.name || p.label_nutrition?.name;
        return `${p.meal_type ? `${p.meal_type.charAt(0).toUpperCase()}${p.meal_type.slice(1)}: ` : ""}${p.spoken || "food"}${match ? ` → ${match}` : ""}${amount}`;
      }
      case "task": {
        // "due tomorrow", "due Fri, Nov 20": the same words as the task fallback, never raw ISO.
        const rel = p.due_date
          ? solAppLogic.relativeDay(p.due_date, this._data?.tasks?.today || solAppLogic.localIso())
          : "";
        return `New task: ${p.title}${rel ? ` · due ${/^(Today|Tomorrow|Yesterday)$/.test(rel) ? rel.toLowerCase() : rel}` : ""}`;
      }
      case "task_completion":
        return `Finish task: ${p.task_title}`;
      case "routine_draft":
        return `Routine idea: ${p.title}`;
      case "note":
        return `Note: ${p.text}`;
      default:
        return p.kind || "Proposal";
    }
  }

  // A meal item the chat can't apply (no match, or a match with no amount) is fixed on Progress →
  // Food. Its reason is the Food page's own line (logic.js foodReviewLine, "No match yet · needs a
  // label"), so the chat and the page say the same thing about the same item; or "".
  _mealFixLine(p) {
    if (p?.kind !== "meal_item" || (p.match && p.quantity) || (p.state && p.state !== "needs_review"))
      return "";
    return solAppLogic.foodReviewLine(p);
  }

  // A food amount to log (Progress → Food's "How much" field, food_review items): why it can't be
  // right, or "". Typing into a prefilled field can append ("28" then "30" made 2830 g of
  // almonds), so an amount past the unit's ceiling, or more than ten times Sol's own
  // guess, is held with the reason; "Log anyway" still sends it (a real big amount).
  _foodAmountProblem(q, unit, guess) {
    if (!Number.isFinite(q) || q <= 0) return "Enter how much you ate.";
    const u = String(unit || "")
      .trim()
      .toLowerCase();
    // One ceiling per unit, the same one the field carries as its max (insights.js _foodMax).
    const cap = this._foodMax(unit);
    const amount = `${num(q)}${u ? ` ${unit}` : ""}`;
    if (q > cap) return `${amount} is more than one serving could be. Check the amount.`;
    const g = Number(guess);
    if (Number.isFinite(g) && g > 0 && q > g * 10)
      return `${amount} is over ten times Sol's guess (${num(g)}${u ? ` ${unit}` : ""}). Check the amount.`;
    return "";
  }

  _proposalActions(entry, p, index) {
    const actionable =
      ["habit_completion", "routine_step_completion", "task", "task_completion"].includes(p.kind) ||
      (p.kind === "meal_item" && p.match && p.quantity);
    // Every button says what it acts on, so VoiceOver's button list makes sense on its own.
    const what = this._proposalText(p).slice(0, 80);
    const btn = (action, label, cls = "") =>
      `<button class="minibtn ${cls}" data-act="proposal" data-entry="${esc(entry.id)}" data-index="${index}" data-action="${action}" aria-label="${esc(`${label}: ${what}`)}">${label}</button>`;
    if (p.state === "applied") return btn("undo", "Undo");
    if (!p.state || p.state === "needs_review") {
      const apply = actionable
        ? btn(
            "apply",
            p.kind === "task" ? "Add task" : p.kind === "task_completion" ? "Check off" : "Apply",
            "primary",
          )
        : "";
      // Opens Progress → Food at Foods to check (the same as Today's "foods to check" line).
      const fix = this._mealFixLine(p)
        ? `<button class="minibtn" data-act="review-go" data-to="food" aria-label="${esc(`Fix in Food: ${what}`)}">Fix in Food</button>`
        : "";
      return apply + fix + btn("dismiss", "Dismiss");
    }
    if (p.state === "undone" && actionable) return btn("apply", "Apply again");
    return "";
  }
}
