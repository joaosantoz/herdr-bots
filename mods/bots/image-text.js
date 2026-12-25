const label = String.raw`((?:\\[\s\S]|[^\[\]\\]|\[(?:\\[\s\S]|[^\[\]\\])*\])*)`;
const address = String.raw`(?:<((?:\\.|[^<>\\\n])*)>|((?:\\.|[^\s()\\<]|\((?:\\.|[^\s()\\])*\))(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))*))`;
const title = String.raw`(?:\s+(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\((?:\\[\s\S]|[^()\\])*\)))?`;
const name = String.raw`((?:\\[\s\S]|[^\[\]\\])*)`;

export const linkPattern = String.raw`!?\[${label}\](?:\(\s*${address}${title}\s*\)|\[${name}\])`;

const images = new RegExp(String.raw`(?<!${"`"})(${"`"}+)(?!${"`"})[\s\S]*?(?<!${"`"})\1(?!${"`"})|${"`"}+|\\[\s\S]|(!*)!\[${label}\](?:\(\s*${address}${title}\s*\)|\[${name}\])?|!+`, "g");
const definition = new RegExp(String.raw`^ {0,3}\[${name}\]:\s*${address}`);
const listItem = /^ *(?:[-*+]|\d{1,9}[.)])(?: +|$)/;
const fence = /^ *(?:(?:[-*+]|\d{1,9}[.)]) +)*(`{3,}(?!.*`)|~{3,})/;
const quoteMarks = /^ {0,3}(?:> ?)+/;

const heading = /^ {0,3}#{1,6}(?: |$)/;
const longestText = 20000;
const mostKept = 200;
const around = 500;
const simpleImage = /!\[[^\[\]]*\]\([^()\s]*\)/g;

const isRule = (line) => /^ {0,3}(?:(?:- *){3,}|(?:\* *){3,}|(?:_ *){3,})\r?$/.test(line);

const indentOf = (line) => line.search(/\S|$/);

const quotesOf = (line) => (line.match(quoteMarks)?.[0].match(/>/g) ?? []).length;

function withoutQuotes(line, count) {
  if (!count) return line.replace(/\t/g, "    ");
  const marks = line.match(new RegExp(`^ {0,3}>(?: {0,4}>){${count - 1}} ?`));
  return marks && line.slice(marks[0].length).replace(/\t/g, "    ");
}

const isWeb = (path) => /^https?:\/\//i.test(path);

const keyOf = (reference) => reference.trim().replace(/\s+/g, " ").toLowerCase();

const unescaped = (path) => path.replace(/\\([!-/:-@[-`{-~])/g, "$1");

const readable = (path) => (/^data:/i.test(path) ? path.split(",", 1)[0] : path);

function code(text) {
  const longest = (text.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0);
  const marks = "`".repeat(longest + 1);
  const space = /^`|`$/.test(text) ? " " : "";
  return `${marks}${space}${text}${space}${marks}`;
}

function isInLink(prose, start, end) {
  const before = prose.slice(Math.max(0, start - around), start).replace(simpleImage, "");
  const after = prose.slice(end, end + around).replace(simpleImage, "");
  return /(?<!\\)\[[^\[\]]*$/.test(before) && /^[^\[\]]*\][([]/.test(after);
}

function apart(result, before, after) {
  const start = result.startsWith("`") && /[`)\]]/.test(before) ? " " : "";
  const end = result.endsWith("`") && after === "`" ? " " : "";
  return `${start}${result}${end}`;
}

const linkTo = (path) => `<${path.replace(/[<>\\\s]/g, encodeURIComponent)}>`;

function shown(text, path, canLink) {
  if (isWeb(path) && canLink) return text ? `[${text}](${linkTo(path)})` : linkTo(path);
  return text ? `${text} (${code(readable(path))})` : code(readable(path));
}

function withImagesAsText(prose, addresses, found = () => {}) {
  return prose.replace(images, (whole, _marks, signs, text, bracketed, plain, reference, position) => {
    if (text === undefined) return whole;
    const path = bracketed ?? plain ?? addresses.get(keyOf(reference || text));
    if (!path) return whole;
    found(unescaped(path));
    const end = position + whole.length;
    const result = shown(text, unescaped(path), !isInLink(prose, position, end));
    const joins = signs && result.startsWith("[");
    return `${joins ? `${signs.slice(1)}\\!` : signs}${apart(result, signs ? "" : prose[position - 1] ?? "", prose[end] ?? "")}`;
  });
}

class Reader {
  constructor() {
    this.fence = null;
    this.indents = [];
    this.wasText = false;
  }

  isInFence(line) {
    if (!this.fence) return false;
    const inside = withoutQuotes(line, this.fence.quotes);
    if (inside === null) return false;
    return !inside.trim() || indentOf(inside) >= this.fence.indent;
  }

  closeFence(line) {
    const { quotes, indent, marks } = this.fence;
    const inside = withoutQuotes(line, quotes);
    const end = inside.trim();
    const isClosing = end.length >= marks.length && end === marks[0].repeat(end.length) && indentOf(inside) < indent + 4;
    if (isClosing) this.fence = null;
    return isClosing;
  }

  leave(indent) {
    this.indents = this.indents.filter((width) => width <= indent);
  }

  enter(line) {
    const item = isRule(line) ? null : line.match(listItem);
    this.leave(indentOf(line));
    if (item) this.indents = [...this.indents, item[0].length];
  }

  kindOf(line) {
    if (this.isInFence(line)) {
      return this.closeFence(line) ? "closing" : "code";
    }
    this.fence = null;
    const quotes = quotesOf(line);
    const inside = withoutQuotes(line, quotes);
    if (!inside.trim()) {
      this.wasText = false;
      return "blank";
    }
    const indent = indentOf(inside);
    const marks = inside.match(fence)?.[1];
    const parent = this.indents.findLast((width) => width <= indent) ?? 0;
    if (marks && indent < parent + 4) {
      this.enter(inside);
      this.fence = { marks, quotes, indent: this.indents.at(-1) ?? 0 };
      this.wasText = false;
      return "opening";
    }
    const isContinued = this.wasText && !listItem.test(inside);
    if (!isContinued) this.leave(indent);
    if (!this.wasText && indent >= (this.indents.at(-1) ?? 0) + 4) return "indented";
    if (!isContinued) this.enter(inside);
    this.wasText = !isRule(inside) && !heading.test(inside);
    return "text";
  }
}

const startsBlock = (line) => listItem.test(line.replace(quoteMarks, "")) || /^ *\|/.test(line);

export function partsOf(text) {
  const reader = new Reader();
  return text.split("\n").reduce((parts, line) => {
    const kind = reader.kindOf(line);
    const last = parts.at(-1);
    const isSame = last?.kind === kind && !(kind === "text" && startsBlock(line));
    if (isSame) last.lines.push(line);
    if (!isSame) parts.push({ kind, lines: [line] });
    return parts;
  }, []);
}

function addressesIn(parts) {
  const found = parts.filter(({ kind }) => kind === "text").flatMap(({ lines }) => lines).map((line) => line.replace(quoteMarks, "").match(definition)).filter(Boolean);
  return new Map(found.reverse().map(([, reference, bracketed, plain]) => [keyOf(reference), bracketed ?? plain]));
}

function converted(text) {
  const parts = partsOf(text);
  const addresses = addressesIn(parts);
  return parts.map(({ kind, lines }) => (kind === "text" ? withImagesAsText(lines.join("\n"), addresses) : lines.join("\n"))).join("\n");
}

export function imagePathsIn(text) {
  if (text.length > longestText || !text.includes("![")) return [];
  const parts = partsOf(text);
  const addresses = addressesIn(parts);
  const paths = [];
  parts.filter(({ kind }) => kind === "text").forEach(({ lines }) => withImagesAsText(lines.join("\n"), addresses, (path) => paths.push(path)));
  return paths;
}

const kept = new Map();

export function showImagesAsText(text) {
  if (text.length > longestText || !text.includes("![")) return text;
  const result = kept.get(text) ?? converted(text);
  kept.delete(text);
  kept.set(text, result);
  if (kept.size > mostKept) kept.delete(kept.keys().next().value);
  return result;
}
