import { randomBytes } from "crypto";
import { TextView } from "gpui-base";
import { theme } from "./drawing.js";
import { linkPattern, partsOf, showImagesAsText } from "./image-text.js";
import { withoutCode } from "./mentions.js";
import { knownBots, shownName } from "./names.js";
import { selectBot } from "./team.js";

const scheme = "herdr-bots:";
const bots = `${scheme}//${randomBytes(12).toString("hex")}/`;
const mostKept = 200;
const mention = String.raw`(?<![\w@./-])(@@?)([\w-]+)`;
const mentions = new RegExp(mention, "g");
const markdownMentions = new RegExp(String.raw`\\[\s\S]|(?<!${"`"})(?<marks>${"`"}+)(?!${"`"})[\s\S]*?(?<!${"`"})\k<marks>(?!${"`"})|^ {0,3}\[[^\]\n]+\]:|${linkPattern}|<[^<>\s]+>|\b(?:https?:\/\/|www\.)[^\s<]+|${mention}`, "gm");
const signs = /[!-/:-@[-`{-~]/g;

const escaped = (text) => text.replace(signs, "\\$&");

const typed = (text) => escaped(text.replace(/\r\n?/g, "\n")).replace(/\t/g, "    ").replace(/^ | (?= )/gm, "\u00a0").replace(/\n/g, "\\\n");

function mentionsIn(text) {
  const { folders } = knownBots();
  return [...withoutCode(text).matchAll(mentions)].map((found) => ({ start: found.index, end: found.index + found[0].length, sign: found[1], folder: folders.get(found[2].toLowerCase()) })).filter(({ folder }) => folder);
}

export function withCurrentNames(text) {
  if (!text.includes("@")) return text;
  return mentionsIn(text).reduceRight((shown, { start, end, sign, folder }) => `${shown.slice(0, start)}${sign}${shownName(folder)}${shown.slice(end)}`, text);
}

class Writer {
  constructor() {
    this.text = "";
    this.labels = [];
  }

  write(text) {
    this.text += text;
  }

  label(folder) {
    const shown = escaped(`@${shownName(folder)}`);
    this.text = this.text.replace(/(?<!\\)!$/, "\\!");
    const start = this.text.length + 1;
    this.labels.push({ start, end: start + shown.length });
    this.write(`[${shown}](${bots}${encodeURIComponent(folder).replace(/\(/g, "%28").replace(/\)/g, "%29")})`);
  }
}

function writeMarkdown(writer, text) {
  const { folders } = knownBots();
  let written = 0;
  for (const found of text.matchAll(markdownMentions)) {
    const folder = folders.get(found.at(-1)?.toLowerCase());
    if (!folder) continue;
    writer.write(text.slice(written, found.index));
    writer.label(folder);
    written = found.index + found[0].length;
  }
  writer.write(text.slice(written));
}

export function labelledMarkdown(text) {
  const writer = new Writer();
  partsOf(text).forEach(({ kind, lines }, index) => {
    if (index) writer.write("\n");
    if (kind === "text") return writeMarkdown(writer, lines.join("\n"));
    return writer.write(lines.join("\n"));
  });
  return writer;
}

export function labelledTyped(text) {
  const writer = new Writer();
  const end = mentionsIn(text).reduce((written, { start, end, folder }) => {
    writer.write(typed(text.slice(written, start)));
    writer.label(folder);
    return end;
  }, 0);
  writer.write(typed(text.slice(end)));
  return writer;
}

let kept = { version: "", texts: new Map() };

function keeping(kind, text, work) {
  const { version } = knownBots();
  if (kept.version !== version) kept = { version, texts: new Map() };
  const { texts } = kept;
  const key = `${kind} ${text}`;
  const found = texts.get(key) ?? work(text);
  texts.delete(key);
  texts.set(key, found);
  if (texts.size > mostKept) texts.delete(texts.keys().next().value);
  return found.labels.length ? found : null;
}

export function openLink(url, cx) {
  if (!url.toLowerCase().startsWith(scheme)) return cx.open_url(url);
  const folder = url.startsWith(bots) && knownBots().folders.get(decodeURIComponent(url.slice(bots.length)).toLowerCase());
  return folder ? selectBot(folder) : null;
}

function view(id, { text, labels }) {
  const plain = TextView.markdown(id, text).raw_html(false).selectable(true).on_link_click(openLink);
  return labels.reduce((shown, { start, end }) => shown.highlight_range(start, end, theme().selected), plain);
}

export function markdownView(id, source) {
  const text = showImagesAsText(source);
  return view(id, (text.includes("@") && keeping("markdown", text, labelledMarkdown)) || { text, labels: [] });
}

export function typedView(id, text) {
  const found = text.includes("@") && keeping("typed", text, labelledTyped);
  return found ? view(id, found) : text;
}
