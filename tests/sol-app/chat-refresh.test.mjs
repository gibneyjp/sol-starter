// The chat's open day is read again when the dashboard's "needs you" count changes: the lean dashboard carries only entries that need the user, so one resolved elsewhere
// just leaves it, and the thread would keep its old "needs review" copy until the day was read.
// Usage: node tests/sol-app/chat-refresh.test.mjs
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
globalThis.HTMLElement ||= class {};
globalThis.customElements ||= { get: () => undefined, define: () => {} };
const { ChatMethods } = await import(
  pathToFileURL(resolve(here, "../../apps/sol-app/src/panel/chat.js")).href
);

const panel = ({ open = true, day = "2026-12-14", today = "2026-12-14" } = {}) => {
  const p = Object.create(ChatMethods.prototype);
  Object.assign(p, {
    needs: 2,
    reads: [],
    patched: 0,
    _inboxNeedsYou() {
      return this.needs;
    },
    _isChatSheet: () => open,
    _chatDay: () => day,
    _chatToday: () => today,
    _chatLoadDay(d, opts) {
      this.reads.push([d, Boolean(opts?.fresh)]);
      return Promise.resolve(true);
    },
    _queueChatPatch() {
      this.patched += 1;
    },
  });
  return p;
};
const tick = () => new Promise((r) => setTimeout(r, 0));

{
  const p = panel();
  p._chatAfterDash();
  assert.deepEqual(p.reads, [], "the first answer only notes the count");
  p._chatAfterDash();
  assert.deepEqual(p.reads, [], "the same count: nothing read");
  p.needs = 1;
  p._chatAfterDash();
  await tick();
  assert.deepEqual(p.reads, [[null, true]], "today's thread is read again, fresh");
  assert.equal(p.patched, 1);
}
{
  const p = panel({ day: "2026-12-12" });
  p._chatAfterDash();
  p.needs = 3;
  p._chatAfterDash();
  assert.deepEqual(p.reads, [["2026-12-12", true]], "an earlier day open: that day");
}
{
  const p = panel({ open: false });
  p._chatAfterDash();
  p.needs = 0;
  p._chatAfterDash();
  assert.deepEqual(p.reads, [], "chat closed: its open reads the day anyway");
}
console.log("chat-refresh: ok");
