const label = String.raw`((?:\\[\s\S]|[^\[\]\\]|\[(?:\\[\s\S]|[^\[\]\\])*\])*)`;
const address = String.raw`(?:<((?:\\.|[^<>\\\n])*)>|((?:\\.|[^\s()\\<]|\((?:\\.|[^\s()\\])*\))(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))*))`;
const title = String.raw`(?:\s+(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\((?:\\[\s\S]|[^()\\])*\)))?`;
const name = String.raw`((?:\\[\s\S]|[^\[\]\\])*)`;

const images = new RegExp(String.raw`(?<!${"`"})(${"`"}+)(?!${"`"})[\s\S]*?(?<!${"`"})\1(?!${"`"})|${"`"}+|\\[\s\S]|!\[${label}\](?:\(\s*${address}${title}\s*\)|\[${name}\])?`, "g");
const definition = new RegExp(String.raw`^ {0,3}\[${name}\]:\s*${address}`);
const listItem = /^ *(?:[-*+]|\d{1,9}[.)])(?: +|$)/;
const fence = /^ *(?:(?:[-*+]|\d{1,9}[.)]) +)*(`{3,}(?!.*`)|~{3,})/;
const quoteMarks = /^ {0,3}(?:> ?)+/;

const isWeb = (path) => /^https?:\/\//i.test(path);

const keyOf = (reference) => reference.trim().replace(/\s+/g, " ").toLowerCase();

const unescaped = (path) => path.replace(/\\([!-/:-@[-`{-~])/g, "$1");

const readable = (path) => (/^data:/i.test(path) ? path.split(",", 1)[0] : path);

function code(text) {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const marks = "`".repeat(longest + 1);
  const space = /^`|`$/.test(text) ? " " : "";
  return `${marks}${space}${text}${space}${marks}`;
}

const isInLink = (before, after) => /(?<!\\)\[[^\[\]]*$/.test(before) && /^[^\[\]]*\][([]/.test(after);

function shown(text, path, canLink) {
  if (isWeb(path) && canLink) return text ? `[${text}](<${path}>)` : `<${path}>`;
  return text ? `${text} (${code(readable(path))})` : code(readable(path));
}

function withImagesAsText(prose, addresses) {
  return prose.replace(images, (whole, _marks, text, bracketed, plain, reference, position) => {
    if (text === undefined) return whole;
    const path = bracketed ?? plain ?? addresses.get(keyOf(reference || text));
    if (!path) return whole;
    return shown(text, unescaped(path), !isInLink(prose.slice(0, position), prose.slice(position + whole.length)));
  });
}

class Reader {
  constructor() {
    this.fence = null;
    this.indents = [];
    this.wasText = false;
  }

  isCode(line) {
    const inside = line.replace(quoteMarks, "").replace(/\t/g, "    ");
    if (this.fence) {
      const end = inside.trim();
      if (end.length >= this.fence.length && end === this.fence[0].repeat(end.length)) this.fence = null;
      this.wasText = false;
      return true;
    }
    this.fence = inside.match(fence)?.[1] ?? null;
    if (this.fence) return true;
    return this.isIndented(inside);
  }

  kindOf(line) {
    if (this.isCode(line)) return "code";
    return line.trim() ? "text" : "blank";
  }

  isIndented(line) {
    if (!line.trim()) {
      this.wasText = false;
      return false;
    }
    const indent = line.search(/\S/);
    if (!this.wasText) this.indents = this.indents.filter((width) => width <= indent);
    const isCode = !this.wasText && indent >= (this.indents.at(-1) ?? 0) + 4;
    if (isCode) return true;
    const item = line.match(listItem);
    if (item) this.indents = [...this.indents.filter((width) => width <= indent), item[0].length];
    this.wasText = true;
    return false;
  }
}

function partsOf(text) {
  const reader = new Reader();
  return text.split("\n").reduce((parts, line) => {
    const kind = reader.kindOf(line);
    const last = parts.at(-1);
    if (last?.kind === kind) last.lines.push(line);
    if (last?.kind !== kind) parts.push({ kind, lines: [line] });
    return parts;
  }, []);
}

function addressesIn(parts) {
  const found = parts.filter(({ kind }) => kind === "text").flatMap(({ lines }) => lines).map((line) => line.replace(quoteMarks, "").match(definition)).filter(Boolean);
  return new Map(found.reverse().map(([, reference, bracketed, plain]) => [keyOf(reference), bracketed ?? plain]));
}

export function showImagesAsText(text) {
  if (!text.includes("![")) return text;
  const parts = partsOf(text);
  const addresses = addressesIn(parts);
  return parts.map(({ kind, lines }) => (kind === "text" ? withImagesAsText(lines.join("\n"), addresses) : lines.join("\n"))).join("\n");
}
