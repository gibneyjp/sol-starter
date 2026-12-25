// Packs the Sol app for serving: the readable build (homeassistant/www/sol-app.js, committed, read
// by the tests and the preview) becomes three smaller files to serve:
//
//   sol-app.js      the same code without comments, indentation and blank lines
//   sol-app.js.br   that file compressed with brotli (a compression format browsers accept over HTTPS)
//   sol-app.js.gz   that file compressed with gzip (accepted everywhere, HTTP included)
//
// Home Assistant's file server (aiohttp) answers a request for sol-app.js with the .br or .gz
// sibling when the browser accepts it. A sibling that does not match sol-app.js would serve OLD
// code, so the three are always written together and checked together: copy all three to the
// server's www folder, or none.
//
//   node apps/sol-app/scripts/pack.mjs <readable sol-app.js> <out dir>      write and check the three
//   node apps/sol-app/scripts/pack.mjs --served <url of sol-app.js> <dir>   check what a server
//                                         answers, plain and compressed, against the files in <dir>
//   node apps/sol-app/scripts/pack.mjs --strip <readable sol-app.js>        the stripped code on stdout
//   node apps/sol-app/scripts/pack.mjs --siblings <dir>   the .br and .gz in <dir>, where present,
//                                         decompress to its sol-app.js (for files already on a server)
//
// No packages: the stripper below is a small tokenizer (strings, template strings, regular
// expressions and comments), and compression is Node's own zlib. It removes only what cannot
// change the program: comments, and the whitespace at the start and end of a line of code. Lines
// are never joined, names are never shortened, and nothing inside a string or template is touched.
// A full minifier (esbuild) would save about 6% more on the wire for a new build dependency.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, brotliDecompressSync, constants, gunzipSync, gzipSync } from "node:zlib";

export const SOURCE_MARK = "//# sol-app-source-sha256=";
const sha = (data) => createHash("sha256").update(data).digest("hex");

// A "/" starts a regular expression after these words, and a division after any other name.
const REGEX_AFTER_WORD = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);
const isWord = (ch) => /[A-Za-z0-9_$]/.test(ch);

// Comments, indentation, trailing spaces and blank lines removed from code; strings, templates and
// regular expressions copied byte for byte.
export function stripSource(text) {
  // Finished lines, and the line being written (`out`).
  const lines = [];
  let out = "";
  let i = 0;
  const n = text.length;
  // "code" frames carry the open-brace depth of a template's ${ } they are inside (null at top).
  const stack = [{ kind: "code", depth: null }];
  const top = () => stack[stack.length - 1];
  // The last character of code written that is not whitespace, and the word it ends, if any.
  let last = "";
  let word = "";
  const emitCode = (ch) => {
    const joined = out && isWord(out[out.length - 1]);
    out += ch;
    if (ch === " " || ch === "\t") return;
    word = isWord(ch) ? (joined ? word + ch : ch) : "";
    last = ch;
  };
  // Ends the current line of code: trailing spaces go, and so does a line left empty.
  const newline = () => {
    out = out.replace(/[ \t]+$/, "");
    if (out) lines.push(out);
    out = "";
  };
  const copyString = (quote) => {
    const start = i;
    i += 1;
    while (i < n && text[i] !== quote) {
      if (text[i] === "\\") i += 1;
      else if (text[i] === "\n") throw new Error(`unterminated string at offset ${start}`);
      i += 1;
    }
    i += 1;
    out += text.slice(start, i);
    last = quote;
    word = "";
  };
  const copyRegex = () => {
    const start = i;
    i += 1;
    let inClass = false;
    while (i < n && (inClass || text[i] !== "/")) {
      if (text[i] === "\\") i += 1;
      else if (text[i] === "[") inClass = true;
      else if (text[i] === "]") inClass = false;
      else if (text[i] === "\n") throw new Error(`unterminated regular expression at offset ${start}`);
      i += 1;
    }
    i += 1;
    while (i < n && /[a-z]/.test(text[i])) i += 1;
    out += text.slice(start, i);
    last = "/";
    word = "";
  };
  const regexAllowed = () => {
    if (!last) return true;
    if (word) return REGEX_AFTER_WORD.has(word);
    return !/[)\]}"'`/]/.test(last) && !isWord(last);
  };
  while (i < n && (text[i] === " " || text[i] === "\t")) i += 1;
  while (i < n) {
    const frame = top();
    const ch = text[i];
    if (frame.kind === "template") {
      // Copied as written, up to the closing backtick or a ${ that opens code.
      if (ch === "\\") {
        out += text.slice(i, i + 2);
        i += 2;
      } else if (ch === "`") {
        out += ch;
        i += 1;
        stack.pop();
        last = "`";
        word = "";
      } else if (ch === "$" && text[i + 1] === "{") {
        out += "${";
        i += 2;
        stack.push({ kind: "code", depth: 0 });
        last = "{";
        word = "";
      } else {
        // Everything up to the next character that could end the template or open code.
        let j = i + 1;
        while (j < n && text[j] !== "\\" && text[j] !== "`" && text[j] !== "$") j += 1;
        out += text.slice(i, j);
        i = j;
      }
      continue;
    }
    const next = text[i + 1];
    if (ch === "\n") {
      newline();
      i += 1;
      while (i < n && (text[i] === " " || text[i] === "\t")) i += 1;
    } else if (ch === "/" && next === "/") {
      while (i < n && text[i] !== "\n") i += 1;
    } else if (ch === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) throw new Error(`unterminated comment at offset ${i}`);
      const body = text.slice(i, end + 2);
      i = end + 2;
      // A comment between two tokens still separates them.
      if (body.includes("\n")) newline();
      else if (out && !out.endsWith(" ")) out += " ";
    } else if (ch === '"' || ch === "'") {
      copyString(ch);
    } else if (ch === "`") {
      out += ch;
      i += 1;
      stack.push({ kind: "template" });
    } else if (ch === "/" && regexAllowed()) {
      copyRegex();
    } else {
      if (frame.depth !== null) {
        if (ch === "{") frame.depth += 1;
        else if (ch === "}") {
          if (frame.depth === 0) {
            // The end of a template's ${ }.
            stack.pop();
            out += ch;
            i += 1;
            continue;
          }
          frame.depth -= 1;
        }
      }
      emitCode(ch);
      i += 1;
    }
  }
  if (stack.length !== 1) throw new Error("the source ended inside a template string");
  newline();
  return `${lines.join("\n")}\n`;
}

// The served file: the stripped code, then the readable build's checksum on the last line, so you
// can tell which commit the live file was built from whatever the stripper's version.
export function served(readable) {
  return `${stripSource(readable)}${SOURCE_MARK}${sha(readable)}\n`;
}

export function compress(buffer) {
  return {
    br: brotliCompressSync(buffer, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: buffer.length } }),
    gz: gzipSync(buffer, { level: 9 }),
  };
}

// Throws unless the three files in `dir` belong together.
export function checkDir(dir) {
  const main = readFileSync(join(dir, "sol-app.js"));
  const br = brotliDecompressSync(readFileSync(join(dir, "sol-app.js.br")));
  const gz = gunzipSync(readFileSync(join(dir, "sol-app.js.gz")));
  if (!br.equals(main)) throw new Error("sol-app.js.br does not decompress to sol-app.js");
  if (!gz.equals(main)) throw new Error("sol-app.js.gz does not decompress to sol-app.js");
  return main;
}

// The compressed copies present in `dir` match its sol-app.js; missing ones are fine (a readable
// build installed before packing). A copy that does not match is served in place of the file: a
// rollback or install that replaced only sol-app.js did nothing for most browsers.
export function checkSiblings(dir) {
  const main = readFileSync(join(dir, "sol-app.js"));
  const bad = [];
  for (const [ext, open] of [["br", brotliDecompressSync], ["gz", gunzipSync]]) {
    const path = join(dir, `sol-app.js.${ext}`);
    if (!existsSync(path)) continue;
    let same = false;
    try {
      same = open(readFileSync(path)).equals(main);
    } catch (_) {
      same = false;
    }
    if (!same) bad.push(`sol-app.js.${ext}`);
  }
  if (bad.length) throw new Error(`${bad.join(" and ")} ${bad.length > 1 ? "do" : "does"} not decompress to sol-app.js: browsers are served the compressed copy, not that file. Check which build should be live; before any manual install of sol-app.js run: sudo rm -f sol-app.js.br sol-app.js.gz`);
}

function pack(readablePath, dir) {
  const readable = readFileSync(readablePath, "utf8");
  const text = served(readable);
  // Stripping the stripped code again must change nothing.
  const once = stripSource(readable);
  if (stripSource(once) !== once) throw new Error("the stripper is not stable on its own output");
  mkdirSync(dir, { recursive: true });
  const main = Buffer.from(text);
  const { br, gz } = compress(main);
  writeFileSync(join(dir, "sol-app.js"), main);
  writeFileSync(join(dir, "sol-app.js.br"), br);
  writeFileSync(join(dir, "sol-app.js.gz"), gz);
  execFileSync(process.execPath, ["--check", join(dir, "sol-app.js")], { stdio: "inherit" });
  checkDir(dir);
  const raw = Buffer.byteLength(readable);
  const line = (name, size) => `     ${name.padEnd(14)} ${String(size).padStart(9)} bytes  ${(raw / size).toFixed(1)}x smaller than the readable build`;
  console.log(`     readable build ${String(raw).padStart(9)} bytes (served as it is)`);
  console.log(line("sol-app.js", main.length));
  console.log(line("sol-app.js.gz", gz.length));
  console.log(line("sol-app.js.br", br.length));
}

function get(url, acceptEncoding) {
  return new Promise((resolve, reject) => {
    const req = (url.startsWith("https:") ? httpsRequest : httpRequest)(url, { headers: { "Accept-Encoding": acceptEncoding }, timeout: 20_000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, encoding: res.headers["content-encoding"] || "", etag: res.headers.etag || "", body: Buffer.concat(chunks) }));
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end();
  });
}

// Asks the server for the file three ways, as browsers do, and compares each answer with `dir`.
async function checkServed(url, dir) {
  const main = checkDir(dir);
  const want = sha(main);
  const decode = { "": (b) => b, br: brotliDecompressSync, gzip: gunzipSync };
  const seen = new Set();
  for (const [accept, encoding] of [["identity", ""], ["gzip", "gzip"], ["gzip, deflate, br", "br"]]) {
    const res = await get(url, accept);
    if (res.status !== 200) throw new Error(`${url} answered ${res.status} for Accept-Encoding: ${accept}`);
    if (res.encoding !== encoding) throw new Error(`Accept-Encoding: ${accept} was answered with Content-Encoding "${res.encoding}", expected "${encoding}" (is the sibling file missing?)`);
    if (sha(decode[encoding](res.body)) !== want) throw new Error(`the ${encoding || "plain"} answer is not this build: a stale file is being served`);
    seen.add(res.etag);
    console.log(`     served ${(encoding || "plain").padEnd(5)} ${String(res.body.length).padStart(9)} bytes on the wire, checksum matches`);
  }
  // The loader fingerprints the file by its ETag, so each form needs one.
  if (seen.has("")) throw new Error("an answer carried no ETag: the loader could not tell a new build from the old one");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (args[0] === "--served" && args.length === 3) await checkServed(args[1], args[2]);
    else if (args[0] === "--siblings" && args.length === 2) checkSiblings(args[1]);
    else if (args[0] === "--strip" && args.length === 2) process.stdout.write(stripSource(readFileSync(args[1], "utf8")));
    else if (args.length === 2 && !args[0].startsWith("--")) pack(args[0], args[1]);
    else {
      console.error("usage: pack.mjs <readable sol-app.js> <out dir> | pack.mjs --served <url> <dir>");
      process.exit(2);
    }
  } catch (error) {
    console.error(`pack: ${error.message}`);
    process.exit(1);
  }
}
