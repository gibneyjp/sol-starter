// Find's matching: which items a typed query finds and in what order.
// Pure: no DOM, no panel, no network. Tested in tests/sol-app/find-match.test.mjs.
//
// Case and accent insensitive ("cafe" finds "Café", "ROW" finds "Barbell row"). One query is
// matched against an item's label, and then its extra words (`words`, such as "alarm" for Wake):
//   tier 0  the whole label        "habits" -> "Habits"
//   tier 1  the label's start      "pro"    -> "Progress"
//   tier 2  a word's start         "pro"    -> "Hit the protein goal"
//   tier 3  anywhere in the label  "otei"   -> "Hit the protein goal"
//   tier 4  every word of a query of several words, each somewhere in the label, in any order
//           ("goal pro" -> "Hit the protein goal")
//   tier 5  an extra word (start or inside), never highlighted ("alarm" -> Wake)
// Within a group, a lower tier comes first and ties keep the section's own order (the order the
// items were given in). The ranking is stable: the same items and query always give the same list.
//
//   solFindMatch.fold(text)                 -> { text, map }  folded text and, per folded
//                                               character, its index in the original
//   solFindMatch.norm(query)                -> the folded query, spaces collapsed, trimmed
//   solFindMatch.match(label, query, words) -> null or { tier, at, len } (at/len in the label,
//                                               for the highlight; len 0 for no highlight)
//   solFindMatch.parts(label, hit)          -> [before, highlighted, after]
//   solFindMatch.search(items, query, groups) -> [{ group, total, items: [{ item, hit }] }] in the
//                                               order of `groups` (ids), empty groups left out

const FM_MARKS = /[̀-ͯ]/g;

export const solFindMatch = {
  fold(text) {
    const src = String(text ?? "");
    let out = "";
    const map = [];
    for (let i = 0; i < src.length; i++) {
      // Characters outside the BMP (an emoji in a name) take two code units: keep them together.
      const code = src.codePointAt(i);
      const ch = String.fromCodePoint(code);
      const f = ch.normalize("NFD").replace(FM_MARKS, "").toLowerCase();
      for (let k = 0; k < f.length; k++) map.push(i);
      out += f;
      if (ch.length === 2) i += 1;
    }
    return { text: out, map };
  },

  norm(query) {
    return solFindMatch.fold(query).text.replace(/\s+/g, " ").trim();
  },

  // True when position `at` of the folded text starts a word: the start, or after anything that
  // is not a letter or digit ("t-bar", "(Push)", "dumbbell/cable").
  _wordStart(text, at) {
    return at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]);
  },

  match(label, query, words = "") {
    const q = solFindMatch.norm(query);
    if (!q) return null;
    const { text, map } = solFindMatch.fold(label);
    const span = (at, n) => {
      const start = map[at] ?? 0;
      const end = (map[at + n - 1] ?? start) + 1;
      // A character folded into two (rare) keeps the original's whole character.
      return { at: start, len: Math.max(0, end - start) };
    };
    const flat = text.replace(/\s+/g, " ");
    if (flat.trim() === q) return { tier: 0, ...span(text.indexOf(text.trim()), text.trim().length) };
    if (text.startsWith(q)) return { tier: 1, ...span(0, q.length) };
    for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + 1)) {
      if (solFindMatch._wordStart(text, at)) return { tier: 2, ...span(at, q.length) };
    }
    const inside = text.indexOf(q);
    if (inside >= 0) return { tier: 3, ...span(inside, q.length) };
    const parts = q.split(" ");
    // Several words: each one somewhere in the label; the first word is the one highlighted.
    if (parts.length > 1 && parts.every((p) => text.includes(p)))
      return { tier: 4, ...span(text.indexOf(parts[0]), parts[0].length) };
    const extra = solFindMatch.fold(words).text;
    if (extra && (extra.includes(q) || (parts.length > 1 && parts.every((p) => extra.includes(p)))))
      return { tier: 5, at: 0, len: 0 };
    return null;
  },

  parts(label, hit) {
    const s = String(label ?? "");
    if (!hit || !hit.len) return [s, "", ""];
    return [s.slice(0, hit.at), s.slice(hit.at, hit.at + hit.len), s.slice(hit.at + hit.len)];
  },

  // `items`: [{ group, label, words? }] in each section's own order (the order they come in is the
  // tie-break). `groups`: the group ids in the fixed order the screen shows them.
  search(items, query, groups) {
    if (!solFindMatch.norm(query)) return [];
    const by = new Map(groups.map((g) => [g, []]));
    (items || []).forEach((item, order) => {
      const list = by.get(item.group);
      if (!list) return;
      const hit = solFindMatch.match(item.label, query, item.words || "");
      if (hit) list.push({ item, hit, order });
    });
    const out = [];
    for (const g of groups) {
      const list = by.get(g);
      if (!list.length) continue;
      list.sort((a, b) => a.hit.tier - b.hit.tier || a.order - b.order);
      out.push({ group: g, total: list.length, items: list.map(({ item, hit }) => ({ item, hit })) });
    }
    return out;
  },
};
