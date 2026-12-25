import { randomBytes } from "crypto";
import { TextView } from "gpui-base";
import { div } from "gpui-kit";
import { notify } from "herdr";
import { theme } from "./drawing.js";
import { fileOf, mayHavePaths, openFile, pathInCode, pathsInText } from "./file-links.js";
import { partsOf, showImagesAsText } from "./image-text.js";
import { KeptTexts } from "./kept-texts.js";
import { markdownMentions, mentions } from "./markdown-names.js";
import { withoutCode } from "./mentions.js";
import { knownBots, shownName } from "./names.js";
import { selectBot } from "./team.js";

const scheme = "herdr-bots:";
const bots = `${scheme}//${randomBytes(12).toString("hex")}/`;
const mostKept = 200;
const mostCharacters = 2_000_000;
const signs = /[!-/:-@[-`{-~]/g;

const escaped = (text) => text.replace(signs, "\\$&");

const typed = (text) => escaped(text.replace(/\r\n?/g, "\n")).replace(/\t/g, "    ").replace(/^ | (?= )/gm, "\u00a0").replace(/\n/g, "\\\n");

function placesOf(found, offset = 0) {
  const { folders } = knownBots();
  return [...found].map((place) => ({ start: offset + place.index, end: offset + place.index + place[0].length, sign: place.at(-2), folder: folders.get(place.at(-1)?.toLowerCase()) })).filter(({ folder }) => folder);
}

const placesInTyped = (text) => placesOf(withoutCode(text).matchAll(mentions));

const inOrder = (places) => places.toSorted((first, second) => first.start - second.start);

const filesInTyped = (text) => (mayHavePaths(text) ? pathsInText(text) : []);

const maskedText = (text) => text.replace(markdownMentions, (part) => (part[0] === "@" ? part : "`".repeat(part.length)));

function filesInPart(text, offset) {
  const codes = [...text.matchAll(markdownMentions)].filter(({ groups }) => groups.marks).map((found) => ({ start: found.index, end: found.index + found[0].length, file: pathInCode(found[0]), isCode: true }));
  return [...codes.filter(({ file }) => file), ...pathsInText(maskedText(text))].map((place) => ({ ...place, start: offset + place.start, end: offset + place.end }));
}

const filesInMarkdown = (text) => (mayHavePaths(text) ? inTextParts(text, filesInPart) : []);

const pathOf = ({ file }) => decodeURIComponent(fileOf(file));

export const filePathsIn = (text) => filesInMarkdown(showImagesAsText(text)).map(pathOf);

export const typedPathsIn = (text) => filesInTyped(text).map(pathOf);

const placesInMarkdown = (text) => inTextParts(text, (part, offset) => placesOf(part.matchAll(markdownMentions), offset));

function inTextParts(text, find) {
  let offset = 0;
  return partsOf(text).flatMap(({ kind, lines }) => {
    const part = lines.join("\n");
    const places = kind === "text" ? find(part, offset) : [];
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
  for (const { start, end, folder, file, isCode } of places) {
    add(withoutImage(write(text.slice(written, start))));
    written = end;
    if (file) {
      const path = text.slice(start, end);
      add(`[${isCode ? path : escaped(path)}](${file})`);
      continue;
    }
    const name = escaped(`@${shownName(folder)}`);
    labels.push({ start: length + 1, end: length + 1 + name.length });
    add(`[${name}](${addressOf(folder)})`);
  }
  add(write(text.slice(written)));
  return { text: parts.join(""), labels, isChanged: places.length > 0 };
}

export const labelledMarkdown = (text) => labelled(text, inOrder([...placesInMarkdown(text), ...filesInMarkdown(text)]), (part) => part);

export function labelledTyped(text) {
  const shown = text.trimEnd();
  return labelled(shown, inOrder([...placesInTyped(shown), ...filesInTyped(shown)]), typed);
}

const kept = new KeptTexts(mostKept, mostCharacters);
let namesOfKept = "";

function keeping(kind, text, work) {
  const { version } = knownBots();
  if (namesOfKept !== version) kept.clear();
  namesOfKept = version;
  const found = kept.read(`${kind} ${text}`, () => work(text));
  return found.isChanged ? found : null;
}

const phoneMarks = /[\ue000-\ue002]/g;

function markNames(source, placesIn) {
  const text = source.replace(phoneMarks, "");
  const places = placesIn(text);
  const shown = places.map(({ start, end, folder }, index) => `${text.slice(places[index - 1]?.end ?? 0, start)}\ue000${folder}\ue001@${shownName(folder)}\ue002`);
  return { text: `${shown.join("")}${text.slice(places.at(-1)?.end ?? 0)}`, isChanged: places.length > 0 };
}

const forPhone = (kind, text, placesIn) => (text.includes("@") && keeping(kind, text, () => markNames(text, placesIn))?.text) || text.replace(phoneMarks, "");

export const phoneMarkdown = (text) => forPhone("phone markdown", text, placesInMarkdown);

export const phoneTyped = (text) => forPhone("phone typed", text, placesInTyped);

let isCommandDown = false;

const hold = (event) => {
  isCommandDown = event.modifiers.platform;
};

function openPath(path) {
  if (isCommandDown) return openFile(path);
  notify({ title: "Press Command and click to open the file", body: path, level: "info" });
}

export function openLink(url, cx) {
  const path = fileOf(url);
  if (path) return void openPath(path);
  if (!url.toLowerCase().startsWith(scheme)) return cx.open_url(url);
  const folder = url.startsWith(bots) && knownBots().folders.get(decodeURIComponent(url.slice(bots.length)).toLowerCase());
  return folder ? selectBot(folder) : null;
}

function view(id, { text, labels }) {
  const plain = TextView.markdown(id, text).raw_html(false).selectable(true).on_link_click(openLink);
  return div().min_w(0).on_mouse_down("left", hold).child(labels.reduce((shown, { start, end }) => shown.highlight_range(start, end, theme().selected), plain));
}

const hasPlaces = (text) => text.includes("@") || mayHavePaths(text);

export function markdownView(id, source) {
  const text = showImagesAsText(source);
  return view(id, (hasPlaces(text) && keeping("markdown", text, labelledMarkdown)) || { text, labels: [] });
}

export function typedView(id, text) {
  const found = hasPlaces(text) && keeping("typed", text, labelledTyped);
  return found ? view(id, found) : text;
}
