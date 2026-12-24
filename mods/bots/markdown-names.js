import { linkPattern, partsOf } from "./image-text.js";
import { calledNames, mentionedName, restOfAddress } from "./mentions.js";

const mention = String.raw`(?<![\w@./-])(@@?)${mentionedName}`;
export const mentions = new RegExp(mention, "g");
export const markdownMentions = new RegExp(String.raw`\\[\s\S]|(?<!${"`"})(?<marks>${"`"}+)(?!${"`"})[\s\S]*?(?<!${"`"})\k<marks>(?!${"`"})|^ {0,3}\[[^\]\n]+\]:|${linkPattern}|<[^<>\s]+>|\b(?:https?:\/\/|www\.)${restOfAddress}|${mention}`, "gm");

const hidden = (text) => text.replace(/\w/g, "x").replace(/[@/-]/g, ".").replace(/[^x.\n]/g, "!");

const onlyNames = (text) => text.replace(markdownMentions, (part) => (part[0] === "@" ? part : hidden(part))).replace(/`/g, "!");

const neverCloses = (parts, index) => ["opening", "code"].includes(parts[index].kind) && parts.slice(index + 1, index + 3).find(({ kind }) => kind !== "code")?.kind !== "closing";

function readPart({ kind, lines }, index, parts) {
  const text = lines.join("\n");
  if (kind === "text") return onlyNames(text);
  return kind === "blank" || neverCloses(parts, index) ? text : hidden(text);
}

export const calledInReply = (text) => calledNames(partsOf(text).map(readPart).join("\n"));
