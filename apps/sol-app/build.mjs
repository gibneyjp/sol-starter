// Builds homeassistant/www/sol-app.js, the one file Home Assistant serves, from apps/sol-app/src.
//
// It is one file because Home Assistant caches /local/ for 31 days and the loader
// (sol-app-loader.js) fingerprints only sol-app.js; separate modules would go stale. The built file
// is committed so that installing Sol needs no Node, and is left readable rather than minified.
//
//   npm run build           write the file
//   npm run check:build     exit 1 if the committed file is out of date

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "..", "homeassistant", "www", "sol-app.js");

const result = await build({
  absWorkingDir: here,
  entryPoints: ["src/main.js"],
  bundle: true,
  format: "esm",
  target: "es2022",
  charset: "utf8",
  write: false,
  banner: { js: "// GENERATED FILE. Edit apps/sol-app/src, then run: npm run build" },
});
const text = result.outputFiles[0].text;

if (process.argv.includes("--check")) {
  if (readFileSync(out, "utf8") !== text) {
    console.error("homeassistant/www/sol-app.js is out of date. Run: npm run build");
    process.exit(1);
  }
  console.log("sol-app.js is up to date");
} else {
  writeFileSync(out, text);
  console.log(`wrote ${out} (${text.length} bytes)`);
}
