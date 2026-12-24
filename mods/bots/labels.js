import { randomBytes } from "crypto";
import { TextView } from "gpui-base";
import { theme } from "herdr";
import { linkPattern, partsOf, showImagesAsText } from "./image-text.js";
import { withoutCode } from "./mentions.js";
import { folderCalled, shownName } from "./names.js";
import { selectBot } from "./team.js";

const scheme = "herdr-bots:";
const bots = `${scheme}//${randomBytes(12).toString("hex")}/`;
const mostKept = 200;
const mention = String.raw`(?<![\w@./-])(@@?)([\w-]+)`;
const mentions = new RegExp(mention, "g");
const markdownMentions = new RegExp(String.raw`\\[\s\S]|(?<!${"`"})(?<marks>${"`"}+)(?!${"`"})[\s\S]*?(?<!${"`"})\k<marks>(?!${"`"})|${linkPattern}|<[^<>\s]+>|\b(?:https?:\/\/|www\.)[^\s<]+|${mention}`, "g");
const signs = /[!-/:-@[-`{-~]/g;

const escaped = (text) => text.replace(signs, "\\$&");

const typed = (text) => escaped(text).replace(/\t/g, "    ").replace(/^ | (?= )/gm, "\u00a0").replace(/\n/g, "\\\n");

function mentionsIn(text) {
  return [...withoutCode(text).matchAll(mentions)].map((found) => ({ start: found.index, end: found.index + found[0].length, sign: found[1], folder: folderCalled(found[2]) })).filter(({ folder }) => folder);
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
    const start = this.text.length + 1;
    this.labels.push({ start, end: start + shown.length });
    this.write(`[${shown}](${bots}${encodeURIComponent(folder).replace(/\(/g, "%28").replace(/\)/g, "%29")})`);
  }
}

function writeMarkdown(writer, text) {
  let written = 0;
  for (const found of text.matchAll(markdownMentions)) {
    const folder = found.at(-1) && folderCalled(found.at(-1));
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

const kept = new Map();

function keeping(kind, text, work) {
  const names = [...text.matchAll(mentions)].map(([, , word]) => folderCalled(word)).map((folder) => folder && `${folder} ${shownName(folder)}`);
  if (!names.some(Boolean)) return null;
  const key = JSON.stringify([kind, names, text]);
  const found = kept.get(key) ?? work(text);
  kept.delete(key);
  kept.set(key, found);
  if (kept.size > mostKept) kept.delete(kept.keys().next().value);
  return found.labels.length ? found : null;
}

export function openLink(url, cx) {
  if (!url.toLowerCase().startsWith(scheme)) return cx.open_url(url);
  const folder = url.startsWith(bots) && folderCalled(decodeURIComponent(url.slice(bots.length)));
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
