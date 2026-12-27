// The Sol app must not touch the phone's audio unless the user asks it to.
//
// Inside the Home Assistant iOS app (a WKWebView), playing a media element, starting an
// AudioContext, speaking or opening the microphone takes the phone's audio session, and whatever
// was playing in another app (Spotify, Apple Music, a podcast) pauses. In December 2026 a pause on
// every cold load was traced to the browser_mod integration, not to this app;
// this test keeps the app itself out of the question.
//
// It reads the source and the built file and fails when an audio-capable API appears anywhere but
// the reviewed call sites below, each of which runs only after a tap (or the Back Tap link, which
// the user starts themselves). Adding a call site means adding it here, with the reason.
// Usage: node tests/sol-app/no-audio-at-load.test.mjs [path/to/sol-app.js]

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const src = resolve(root, "apps/sol-app/src");
const built = resolve(process.argv[2] || resolve(root, "homeassistant/www/sol-app.js"));
const loader = resolve(root, "homeassistant/www/sol-app-loader.js");

// Never allowed, anywhere: nothing in the app needs them.
const NEVER = [
  ["AudioContext", /\b(webkit)?AudioContext\b|\bOfflineAudioContext\b/],
  ["new Audio()", /\bnew\s+Audio\b/],
  [
    "<audio> or <video>",
    /<\s*(audio|video)\b|createElement\(\s*["'`](audio|video|source|embed|object|iframe)["'`]/,
  ],
  ["media play()", /\.play\(\s*\)/],
  ["media data address", /data:(audio|video)\//],
  ["media file", /\.(mp3|m4a|wav|ogg|oga|aac|flac|mp4|m4v|webm|mov)\b["'`?]/],
  ["navigator.mediaSession", /\bmediaSession\b/],
  ["navigator.audioSession", /\baudioSession\b/],
  ["enumerateDevices", /\benumerateDevices\b/],
  ["SpeechRecognition", /\b(webkit)?SpeechRecognition\b/],
  ["Wake Lock", /\bwakeLock\b|\bNoSleep\b/],
  ["worker", /\bnew\s+(Shared)?Worker\b|serviceWorker\.register/],
  ["autoplay", /\bautoplay\b/i],
];

// Allowed only in these files, this many times. Each is behind a tap:
//   voice.js   _canRecord reads the names only; _startRecording (the mic button, or the
//              /sol?capture=voice Back Tap link) opens the microphone.
//   events.js  the "Read steps aloud" switch (off: cancel).
//   player.js  _speakStep, only with "Read steps aloud" on and the routine player open.
//   today.js   _speakBriefing, only from the "I'm up" tap with "Read steps aloud" on.
const GATED = [
  ["getUserMedia", /\bgetUserMedia\b/g, { "panel/voice.js": 2 }],
  ["MediaRecorder", /\bMediaRecorder\b/g, { "panel/voice.js": 3 }],
  [
    "speechSynthesis",
    /\bspeechSynthesis\b/g,
    { "panel/events.js": 1, "panel/player.js": 3, "panel/today.js": 3 },
  ],
  [
    "SpeechSynthesisUtterance",
    /\bSpeechSynthesisUtterance\b/g,
    { "panel/player.js": 1, "panel/today.js": 1 },
  ],
];

// Comments may name these APIs (this file's own header does); code may not.
const code = (text) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/([;{}),]\s*)\/\/.*$/gm, "$1");

const files = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = resolve(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".js")) files.push(p);
  }
};
walk(src);
assert.ok(files.length > 20, "the source files were found");

const problems = [];
const texts = new Map(
  files.map((f) => [relative(src, f).split("\\").join("/"), code(readFileSync(f, "utf8"))]),
);
texts.set("(built) sol-app.js", code(readFileSync(built, "utf8")));
texts.set("(loader) sol-app-loader.js", code(readFileSync(loader, "utf8")));

for (const [name, text] of texts) {
  for (const [what, re] of NEVER) {
    const m = text.match(re);
    if (m) problems.push(`${name}: ${what} ("${m[0]}") is not allowed in the Sol app`);
  }
}
for (const [what, re, allowed] of GATED) {
  let total = 0;
  for (const [name, text] of texts) {
    if (name.startsWith("(")) continue;
    const n = (text.match(re) || []).length;
    total += n;
    const want = allowed[name] || 0;
    if (n !== want)
      problems.push(
        `${name}: ${what} appears ${n} time(s), reviewed ${want}. Check that every use is behind a tap, then update GATED`,
      );
  }
  const inBuilt = (texts.get("(built) sol-app.js").match(re) || []).length;
  if (inBuilt !== total)
    problems.push(`(built) sol-app.js: ${what} appears ${inBuilt} time(s), the source has ${total}`);
  if ((texts.get("(loader) sol-app-loader.js").match(re) || []).length)
    problems.push(`(loader): ${what} is not allowed in the loader`);
}

// The two speech paths keep their guard as the first statement: the saved "Read steps aloud"
// choice is checked before the speech object is touched at all.
for (const [file, fn] of [
  ["panel/player.js", "_speakStep"],
  ["panel/today.js", "_speakBriefing"],
]) {
  const body = readFileSync(resolve(src, file), "utf8");
  const at = body.indexOf(`  ${fn}(`);
  assert.ok(at > 0, `${fn} is in ${file}`);
  const first = body.slice(at).split("\n")[1].trim();
  if (!/^if \(this\._readPref\("player-speak", ""\) !== "1"/.test(first))
    problems.push(`${file}: ${fn} must start by checking the player-speak choice`);
}

assert.deepEqual(problems, [], `audio use outside the reviewed call sites:\n  ${problems.join("\n  ")}`);
console.log("no-audio-at-load: ok");
