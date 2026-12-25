// The packed build (apps/sol-app/scripts/pack.mjs): the stripper keeps the program, the three
// served files belong together, and a compressed copy from another build is caught.
//   node tests/sol-app/pack.test.mjs [built sol-app.js]
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { SOURCE_MARK, checkDir, stripSource } from "../../apps/sol-app/scripts/pack.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const tool = join(here, "..", "..", "apps", "sol-app", "scripts", "pack.mjs");
const app = process.argv[2] || join(here, "..", "..", "homeassistant", "www", "sol-app.js");

// Comments and indentation go; strings, templates and regular expressions stay as written. (A
// comment inside a line leaves its surrounding spaces: harmless, and simpler than closing them.)
const cases = [
  ["// top\nconst a = 1; // tail\n\n const b = 2;\n", "const a = 1;\nconst b = 2;\n"],
  ["/* one */ const a = /* two */ 1;\n/*\n many\n*/\nlet b;\n", " const a =  1;\nlet b;\n"],
  ['const u = "http://x//y"; // c\n', 'const u = "http://x//y";\n'],
  ["const u = 'it\\'s // not a comment';\n", "const u = 'it\\'s // not a comment';\n"],
  ["const t = `a // b\n   /* c */ ${x /* gone */ + `in // ner ${y}`} d`;\n", "const t = `a // b\n   /* c */ ${x  + `in // ner ${y}`} d`;\n"],
  ["const r = /\\/\\/[/\"'`]/g.test(s); // c\n", "const r = /\\/\\/[/\"'`]/g.test(s);\n"],
  ["const d = a / b / c; // not a regex\nconst e = (a) / 2; const f = x[0] / 2;\n", "const d = a / b / c;\nconst e = (a) / 2; const f = x[0] / 2;\n"],
  ["  return /^\\s*\\/\\//.test(l) ? `${a / b}` : 1 / 2;\n", "return /^\\s*\\/\\//.test(l) ? `${a / b}` : 1 / 2;\n"],
  ["const css = `\n  .a { color: red; } /* kept: CSS */\n`;\n", "const css = `\n  .a { color: red; } /* kept: CSS */\n`;\n"],
  ["const o = { a: `${{ b: 1 }.b}` }; // c\n", "const o = { a: `${{ b: 1 }.b}` };\n"],
];
for (const [input, want] of cases) assert.equal(stripSource(input), want, input);
assert.throws(() => stripSource("const a = `open"), /template/);

// The real build: packed, it parses, names its source and its copies decompress to it.
const dir = mkdtempSync(join(tmpdir(), "sol-pack-"));
try {
  execFileSync(process.execPath, [tool, app, dir], { stdio: "pipe" });
  const readable = readFileSync(app, "utf8");
  const packed = readFileSync(join(dir, "sol-app.js"), "utf8");
  checkDir(dir);
  assert.ok(packed.length < readable.length * 0.8, "the packed build is not smaller");
  assert.match(packed.trimEnd().split("\n").pop(), new RegExp(`^${SOURCE_MARK}[0-9a-f]{64}$`));
  assert.equal(stripSource(packed), packed.replace(new RegExp(`${SOURCE_MARK}.*\\n$`), ""), "stripping the packed build again changes it");
  // The same version string and the same commands as the readable build.
  const version = (t) => t.match(/SOL_APP_VERSION = "[^"]*"/)?.[0];
  assert.equal(version(packed), version(readable));
  const commands = (t) => [...new Set(t.match(/sol_habits\/[a-z_]+/g))].sort().join(" ");
  // (comments may name commands the code no longer sends, so the packed set is a subset)
  for (const c of commands(packed).split(" ")) assert.ok(commands(readable).includes(c), c);

  // A stale compressed copy on disk is refused.
  const stale = mkdtempSync(join(tmpdir(), "sol-pack-stale-"));
  try {
    writeFileSync(join(stale, "sol-app.js"), packed);
    writeFileSync(join(stale, "sol-app.js.gz"), gzipSync(Buffer.from(packed)));
    writeFileSync(join(stale, "sol-app.js.br"), brotliCompressSync(Buffer.from("old code")));
    assert.throws(() => checkDir(stale), /br does not decompress/);
  } finally {
    rmSync(stale, { recursive: true, force: true });
  }

  // As served: a server that picks the copy the browser accepts, like Home Assistant's. Right
  // files pass; an old .gz left beside the new file, or a missing copy, fails.
  const main = readFileSync(join(dir, "sol-app.js"));
  const good = { "": main, br: readFileSync(join(dir, "sol-app.js.br")), gzip: readFileSync(join(dir, "sol-app.js.gz")) };
  let files = good;
  const server = createServer((req, res) => {
    const accept = String(req.headers["accept-encoding"] || "");
    const enc = accept.includes("br") && files.br ? "br" : accept.includes("gzip") && files.gzip ? "gzip" : "";
    res.writeHead(200, { "content-type": "text/javascript", etag: `"${enc || "plain"}-${files[enc].length}"`, ...(enc ? { "content-encoding": enc } : {}) });
    res.end(files[enc]);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/local/sol-app.js`;
  // Asynchronous, so this process's own server can answer the child.
  const run = () => new Promise((resolve) => execFile(process.execPath, [tool, "--served", url, dir], (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr })));
  let r = await run();
  assert.equal(r.status, 0, r.stderr);
  files = { ...good, gzip: gzipSync(Buffer.from("old code")) };
  r = await run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /stale file is being served/);
  files = { "": main, gzip: good.gzip };
  r = await run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /sibling file missing/);
  server.close();
  // --siblings: the served .br and .gz must decompress to the served sol-app.js. A
  // rollback that put back only sol-app.js leaves the new copies being served; that fails loudly.
  const sib = mkdtempSync(join(tmpdir(), "sol-sib-"));
  try {
    const siblings = () => spawnSync(process.execPath, [tool, "--siblings", sib], { encoding: "utf8" });
    writeFileSync(join(sib, "sol-app.js"), main);
    assert.equal(siblings().status, 0, "a plain file with no copies is fine");
    writeFileSync(join(sib, "sol-app.js.br"), good.br);
    writeFileSync(join(sib, "sol-app.js.gz"), good.gzip);
    assert.equal(siblings().status, 0, siblings().stderr);
    writeFileSync(join(sib, "sol-app.js"), "// the older build a manual rollback installed\n");
    const r2 = siblings();
    assert.equal(r2.status, 1);
    assert.match(r2.stderr, /sol-app\.js\.br and sol-app\.js\.gz do not decompress to sol-app\.js/);
    assert.match(r2.stderr, /rm -f sol-app\.js\.br sol-app\.js\.gz/);
  } finally {
    rmSync(sib, { recursive: true, force: true });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("pack: ok");
