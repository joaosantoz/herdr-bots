import { linkPattern, partsOf } from "./image-text.js";
import { calledNames, mentionedName, restOfAddress } from "./mentions.js";

const mention = String.raw`(?<![\w@./-])(@@?)${mentionedName}`;
export const mentions = new RegExp(mention, "g");
export const markdownMentions = new RegExp(String.raw`\\[\s\S]|(?<!${"`"})(?<marks>${"`"}+)(?!${"`"})[\s\S]*?(?<!${"`"})\k<marks>(?!${"`"})|^ {0,3}\[[^\]\n]+\]:|${linkPattern}|<[^<>\s]+>|\b(?:https?:\/\/|www\.)${restOfAddress}|${mention}`, "gm");

const hidden = (text) => text.replace(/\w/g, "x").replace(/[@/-]/g, ".").replace(/[^x.\n]/g, "!");

const withoutLinks = (text) => text.replace(markdownMentions, (part) => (/^[@`]/.test(part) ? part : hidden(part)));

const readers = { text: withoutLinks, indented: hidden };

const readPart = ({ kind, lines }) => (readers[kind] ?? String)(lines.join("\n"));

export const calledInReply = (text) => calledNames(partsOf(text).map(readPart).join("\n"));
