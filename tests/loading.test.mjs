import "./support/register.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { normalize } = String.prototype;
let normalized = 0;
String.prototype.normalize = function (...given) {
  normalized += 1;
  return normalize.apply(this, given);
};
const beforeLoading = Date.now();
await import("../mods/bots/main.js");
const afterLoading = Date.now();
const { bytePattern, matcher, sqlPatterns, wordsIn } = await import("../mods/bots/matching.js");
const { accentedLetters } = await import("../mods/bots/accented-letters.js");
const { BotsList } = await import("../mods/bots/list.js");
const { world } = await import("herdr");
const duringLoading = normalized;

const finds = (search, text) => matcher(wordsIn(search)).matches(text);
const letters = [[0xc0, 0x24f], [0x370, 0x52f], [0x1e00, 0x1fff]].flatMap(([first, last]) => Array.from({ length: last - first + 1 }, (_item, index) => String.fromCodePoint(first + index)));
const withoutMarks = (letter) => normalize.call(normalize.call(letter, "NFD").replace(/[\u0300-\u036f]/g, ""), "NFC").toLowerCase();
const isLetter = (letter) => /\p{L}/u.test(letter);

test("neither the loading of the app nor a search calculates the forms of the letters", () => {
  assert.equal(duringLoading, 0);
  const before = normalized;
  bytePattern("acao");
  sqlPatterns(["acao"]);
  matcher(["acao"]);
  assert.equal(normalized, before);
});

test("the table has every letter with an accent, in its place", () => {
  const groups = [...Map.groupBy(letters, withoutMarks)].filter(([plain]) => [...plain].length === 1);
  const forms = groups.map(([plain, group]) => [plain, ...group.filter((letter) => letter !== plain && letter !== plain.toUpperCase())].join(""));
  assert.deepEqual(accentedLetters, forms.filter((group) => [...group].length > 1));
});

test("words are found with and without accents, in any case", () => {
  for (const search of ["acao", "ação", "AÇÃO", "ac\u0327a\u0303o"]) {
    for (const text of ["acao", "Ação", "AÇÃO", "ac\u0327a\u0303o"]) assert.ok(finds(search, `uma ${text} nova`), `${search} in ${text}`);
  }
  assert.ok(finds("αθηνα", "Αθήνα"));
  assert.ok(finds("елка", "Ёлка"));
  assert.ok(!finds("acao", "aco"));
});

test("every letter with an accent is found by itself and by its plain form, in each kind of pattern", () => {
  const bytes = (text) => Buffer.from(text).toString("latin1");
  const missing = letters.filter(isLetter).filter((letter) => {
    const plain = withoutMarks(letter);
    const isInSql = new RegExp(sqlPatterns([plain])[0]).test(letter);
    return !finds(letter, letter) || !finds(plain, letter) || !isInSql || !new RegExp(bytePattern(plain)).test(bytes(letter));
  });
  assert.deepEqual(missing, []);
});

test("the time of the loading is the one of the files, also when the list starts again", (context) => {
  const begin = () => {
    new BotsList().init({ spawn() {}, notify() {}, timer: { every() {} } });
    return world.shared["bots.loadedAt"];
  };
  const first = begin();
  assert.ok(Date.parse(first) >= beforeLoading && Date.parse(first) <= afterLoading);
  context.mock.timers.enable({ apis: ["Date"], now: afterLoading + 60000 });
  assert.equal(begin(), first);
});
