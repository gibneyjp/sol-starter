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
// Source: apps/sol-app/src. Build: npm run build

import { solPerfMark } from "./constants.js";
import { SolAppPanel } from "./panel/index.js";
// Each of these adds its own methods to the panel when it loads.
import "./panel/year-grades.js";
import "./panel/life.js";
import "./panel/week-review.js";
import "./panel/find.js";
import "./panel/gym-live.js";

// The tests and the demo page read these from the built file.
export { solAppLogic } from "./logic.js";
export { solGymStats } from "./gym-stats.js";

solPerfMark("evaluated");
if (!customElements.get("sol-app-panel")) customElements.define("sol-app-panel", SolAppPanel);
