// Loads the Sol app (sol-app.js) so updates reach phones without a Home Assistant restart.
//
// Home Assistant serves /local/ files with a 31-day cache, and panel_custom's module_url is read
// only at startup. This loader is the module_url instead. It asks the server for sol-app.js's
// ETag (a short fingerprint that changes whenever the file changes; HEAD returns only headers)
// and imports the app with that fingerprint in the URL. Unchanged file: same URL, served from
// cache. Changed file: new URL, downloaded once. Keep this file tiny and stable; it is cached too.
//
// If the check fails (Home Assistant restarting, network blip), it uses the last fingerprint
// that worked, which is the copy this phone already has cached. If the import itself fails, it
// waits and tries once more with a fresh URL instead of leaving a blank page until a reload.
//
// It also notes when it started, when the check came back and when the app had loaded, for the
// app's cold open timing line (/sol?perf; apps/sol-app/src/constants.js SOL_PERF).
const APP_URL = "/local/sol-app.js";
const perf = (globalThis.__solPerf ||= {});
perf.loader = performance.now();
const KEY = "sol-app:loader-fingerprint";

const remembered = () => {
  try {
    return localStorage.getItem(KEY) || "";
  } catch (_) {
    return "";
  }
};

let fingerprint = "";
try {
  const response = await fetch(APP_URL, { method: "HEAD", cache: "no-cache" });
  if (response.ok)
    fingerprint = (response.headers.get("etag") || response.headers.get("last-modified") || "").replace(
      /"/g,
      "",
    );
} catch (_) {
  // Offline or restarting: fall back below.
}
fingerprint = fingerprint || remembered() || "cached";
perf.checked = performance.now();

try {
  await import(`${APP_URL}?v=${encodeURIComponent(fingerprint)}`);
  perf.imported = performance.now();
  try {
    localStorage.setItem(KEY, fingerprint);
  } catch (_) {
    /* storage blocked; the next open checks again */
  }
} catch (_) {
  await new Promise((resolve) => setTimeout(resolve, 3000));
  await import(`${APP_URL}?v=retry-${Date.now()}`);
}
