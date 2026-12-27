// The panel's removal (panel/index.js disconnectedCallback) stops every timer it owns: a stand-in
// panel with each named timer armed, the real callback run on it, and none left to fire.
// Usage: node tests/sol-app/panel-cleanup.test.mjs
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
globalThis.HTMLElement ||= class {};
globalThis.customElements ||= { get: () => undefined, define: () => {} };
globalThis.document ||= { removeEventListener() {}, addEventListener() {} };
globalThis.removeEventListener ||= () => {};
globalThis.window ||= globalThis;
globalThis.sessionStorage ||= { setItem() {} };
const { SolAppPanel } = await import(
  pathToFileURL(resolve(here, "../../apps/sol-app/src/panel/index.js")).href
);
const P = SolAppPanel.prototype;

// Timers a removed panel must not leave behind.
const TIMERS = [
  "_taskHideTimer",
  "_toastTimer",
  "_retryTimer",
  "_noDataTimer",
  "_offTimer",
  "_themeTimer",
  "_chatPollTimer",
  "_gymRestTimer",
];
const fired = [];
const self = { style: { removeProperty() {} }, removeAttribute() {} };
for (const t of TIMERS) self[t] = setTimeout(() => fired.push(t), 30);
// Methods the callback calls on helpers this test does not load are no-ops; the panel's own
// fields are the stand-in's.
const stub = new Proxy(self, {
  get(target, prop) {
    if (prop in target) return target[prop];
    if (typeof P[prop] === "function" && prop !== "disconnectedCallback") return () => {};
    return undefined;
  },
});
P.disconnectedCallback.call(stub);
await new Promise((r) => setTimeout(r, 80));
assert.deepEqual(fired, [], `timers still fired after removal: ${fired.join(", ")}`);
console.log(`panel-cleanup: ok (${TIMERS.length} timers)`);
