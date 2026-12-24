import { randomBytes } from "crypto";
import { TextView } from "gpui-base";
import { theme } from "./drawing.js";
import { linkPattern, partsOf, showImagesAsText } from "./image-text.js";
import { KeptTexts } from "./kept-texts.js";
import { mentionedName, restOfAddress, withoutCode } from "./mentions.js";
import { knownBots, shownName } from "./names.js";
import { selectBot } from "./team.js";

const scheme = "herdr-bots:";
const bots = `${scheme}//${randomBytes(12).toString("hex")}/`;
const mostKept = 200;
const mostCharacters = 2_000_000;
const mention = String.raw`(?<![\w@./-])(@@?)${mentionedName}`;
const mentions = new RegExp(mention, "g");
const markdownMentions = new RegExp(String.raw`\\[\s\S]|(?<!${"`"})(?<marks>${"`"}+)(?!${"`"})[\s\S]*?(?<!${"`"})\k<marks>(?!${"`"})|^ {0,3}\[[^\]\n]+\]:|${linkPattern}|<[^<>\s]+>|\b(?:https?:\/\/|www\.)${restOfAddress}|${mention}`, "gm");
const signs = /[!-/:-@[-`{-~]/g;

const escaped = (text) => text.replace(signs, "\\$&");

const typed = (text) => escaped(text.replace(/\r\n?/g, "\n")).replace(/\t/g, "    ").replace(/^ | (?= )/gm, "\u00a0").replace(/\n/g, "\\\n");

function placesOf(found, offset = 0) {
  const { folders } = knownBots();
  return [...found].map((place) => ({ start: offset + place.index, end: offset + place.index + place[0].length, sign: place.at(-2), folder: folders.get(place.at(-1)?.toLowerCase()) })).filter(({ folder }) => folder);
}

const placesInTyped = (text) => placesOf(withoutCode(text).matchAll(mentions));

function placesInMarkdown(text) {
  let offset = 0;
  return partsOf(text).flatMap(({ kind, lines }) => {
    const part = lines.join("\n");
    const places = kind === "text" ? placesOf(part.matchAll(markdownMentions), offset) : [];
    offset += part.length + 1;
    return places;
  });
}

const namesIn = (text, placesIn) => (text.includes("@") ? placesIn(text).reduceRight((shown, { start, end, sign, folder }) => `${shown.slice(0, start)}${sign}${shownName(folder)}${shown.slice(end)}`, text) : text);

export const withCurrentNames = (text) => namesIn(text, placesInMarkdown);

export const typedNames = (text) => namesIn(text, placesInTyped);

const withoutImage = (part) => (/(?<!\\)!$/.test(part.slice(-2)) ? `${part.slice(0, -1)}\\!` : part);

const addressOf = (folder) => `${bots}${encodeURIComponent(folder).replace(/\(/g, "%28").replace(/\)/g, "%29")}`;

function labelled(text, places, write) {
  const parts = [];
  const labels = [];
  let length = 0;
  let written = 0;
  const add = (part) => {
    parts.push(part);
    length += part.length;
  };
  for (const { start, end, folder } of places) {
    const name = escaped(`@${shownName(folder)}`);
    add(withoutImage(write(text.slice(written, start))));
    labels.push({ start: length + 1, end: length + 1 + name.length });
    add(`[${name}](${addressOf(folder)})`);
    written = end;
  }
  add(write(text.slice(written)));
  return { text: parts.join(""), labels };
}

export const labelledMarkdown = (text) => labelled(text, placesInMarkdown(text), (part) => part);

export function labelledTyped(text) {
  const shown = text.trimEnd();
  return labelled(shown, placesInTyped(shown), typed);
}

const kept = new KeptTexts(mostKept, mostCharacters);
let namesOfKept = "";

function keeping(kind, text, work) {
  const { version } = knownBots();
  if (namesOfKept !== version) kept.clear();
  namesOfKept = version;
  const found = kept.read(`${kind} ${text}`, () => work(text));
  return found.labels.length ? found : null;
}

const phoneMarks = /[\ue000-\ue002]/g;

function markNames(source, placesIn) {
  const text = source.replace(phoneMarks, "");
  const places = placesIn(text);
  const shown = places.map(({ start, end, folder }, index) => `${text.slice(places[index - 1]?.end ?? 0, start)}\ue000${folder}\ue001@${shownName(folder)}\ue002`);
  return { text: `${shown.join("")}${text.slice(places.at(-1)?.end ?? 0)}`, labels: places };
}

const forPhone = (kind, text, placesIn) => (text.includes("@") && keeping(kind, text, () => markNames(text, placesIn))?.text) || text.replace(phoneMarks, "");

export const phoneMarkdown = (text) => forPhone("phone markdown", text, placesInMarkdown);

export const phoneTyped = (text) => forPhone("phone typed", text, placesInTyped);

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
