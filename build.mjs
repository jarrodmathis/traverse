// Builds public/data.js: the book structure, the daily verse pools and the practice packs.
// Verse text is the Berean Standard Bible (public domain), fetched at build time.
import { readFile, writeFile } from "node:fs/promises";
const SRC = "https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/BSB.json";
const res = await fetch(SRC);
if (!res.ok) throw new Error("Could not fetch verse text: " + res.status);
const books = (await res.json()).books;
const fix = (n) => {
  n = n.replace(/^III /, "3 ").replace(/^II /, "2 ").replace(/^I /, "1 ");
  return n.startsWith("Revelation") ? "Revelation" : n;
};
const all = [];
const struct = books.map((b, bi) => [
  fix(b.name),
  b.chapters.map((c) => {
    for (const v of c.verses) all.push([bi, c.chapter, v.verse, v.text.trim()]);
    return c.verses.length;
  }),
]);
const pools = JSON.parse(await readFile(new URL("./pools.json", import.meta.url), "utf8"));

// Practice packs: references in the order Jarrod approved. Each verse carries the verses
// just before and after it in the same chapter, for the hint.
const index = new Map(all.map((x, i) => [x[0] + ":" + x[1] + ":" + x[2], i]));
const names = struct.map((b) => b[0].toLowerCase());
function find(ref) {
  const m = /^(.+?)\s+(\d+):(\d+)$/.exec(ref);
  if (!m) throw new Error("Bad reference in packs.json: " + ref);
  let name = m[1].toLowerCase();
  if (name === "psalm") name = "psalms";
  const b = names.indexOf(name);
  const i = index.get(b + ":" + m[2] + ":" + m[3]);
  if (b < 0 || i == null) throw new Error("Unknown reference in packs.json: " + ref);
  return i;
}
// A psalm's heading ("A Psalm of David.") sits inside verse 1 in this text and gives the book away.
const HEADING = /^(?:For the choirmaster|To the tune of|A Psalm|A psalm|A song|A Song|Of David|Of Solomon|Of the sons of Korah|According to \w+|A Maskil|A Miktam|A prayer|A Prayer|A Shiggaion)[^.]*\.”?\s+/;
function body(i) {
  let [b, c, v, t] = all[i];
  if (struct[b][0] === "Psalms" && v === 1) while (HEADING.test(t)) t = t.replace(HEADING, "");
  return t;
}
const near = (i, j) => (all[j] && all[j][0] === all[i][0] && all[j][1] === all[i][1] ? body(j) : "");
const packs = JSON.parse(await readFile(new URL("./packs.json", import.meta.url), "utf8")).map((p) => ({
  id: p.id, name: p.name, mark: p.mark, blurb: p.blurb, ends: p.ends || null,
  verses: p.refs.map((r) => { const i = find(r); return [all[i][0], all[i][1], all[i][2], body(i), near(i, i - 1), near(i, i + 1)]; }),
}));

// Parallel passages for every possible answer (made from OpenBible cross-references and shared wording):
// "b:c:v" of the answer -> [[b, c, v], ...] in other books. A guess that lands on one earns 60%.
const par = JSON.parse(await readFile(new URL("./parallels.json", import.meta.url), "utf8"));

const data = {
  books: struct,
  pools: [pools.easy, pools.medium, pools.hard, pools.easy2, ...pools.r2, ...pools.r3].map((p) => p.map((i) => all[i])),
  packs,
  par,
};
await writeFile(new URL("./public/data.js", import.meta.url), "window.TV_DATA=" + JSON.stringify(data) + ";");
console.log("Wrote public/data.js with", data.pools.map((p) => p.length).join(" + "), "verses and packs",
  packs.map((p) => p.id + " " + p.verses.length).join(", "));
