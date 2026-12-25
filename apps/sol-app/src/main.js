// Sol app: a phone-first Home Assistant custom panel.
//
// Home Assistant registers this element through `panel_custom` (see packages/sol_app.yaml) and
// hands it `hass`, `narrow`, and `panel`. Everything runs through the signed-in Home Assistant
// session: device control uses `hass.callService`, Sol data uses the existing `sol_habits/*`
// WebSocket commands. The page holds no token of its own.
//
// Layout follows common productivity apps: a Things-style Today list, Fitness-style rings,
// a Todoist-style task list, Apple Home-style room tiles, and a bottom tab bar.
//
// Source: apps/sol-app/src. Build: node apps/sol-app/build.mjs

export { solAppLogic } from "./logic.js";
import { SolAppPanel } from "./panel/index.js";
// Find (panel/find.js) adds its methods to the panel when it loads.
import "./panel/find.js";
// Gym live: the visit's jump to a workout and the Home Assistant hooks.
import "./panel/gym-live.js";

if (!customElements.get("sol-app-panel")) customElements.define("sol-app-panel", SolAppPanel);
