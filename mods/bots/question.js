import { exec, hc } from "herdr";
import { parseAntigravityQuestion } from "./antigravity-request.js";

const cursorMark = /^(\s*)[❯›❱❭](?=\s+\S)/;
const divider = /^\s*[─╌]{5,}\s*$/;
const keyHint = /^\s*(esc|enter|tab|↑\/↓|(ctrl|shift)[+-][a-z]+) to [a-z]+( in [\w ]+)?( · .*)?$/i;
const frame = /^[─▔]{10,}\s*$/;
const dashes = /^\s*╌+\s*$/;
const moreLines = /^\s*([↑↓] \d+ more lines?\b|The diff doesn't show all)/;
const countdown = /^⚠\ufe0f? Claude Code will automatically block this request in (\d+(?::\d{2}){1,2}|\d+[hms](?: \d+[ms]){0,2}), to avoid holding up an unattended session$/;
const mostRowsOfCountdown = 5;
const withoutCursor = (line) => line.replace(cursorMark, "$1 ");
const indentation = (line) => withoutCursor(line).search(/\S/);
const optionNumber = (line) => Number(withoutCursor(line).match(/^\s*(\d+)\. /)?.[1] ?? 0);
const pause = (seconds) => exec("sleep", [String(seconds)]);

function numberedRows(lines) {
  const last = lines.findLastIndex((line) => optionNumber(line) > 0);
  if (last < 0) return [];
  const rows = [last];
  for (let index = last - 1; index >= 0 && optionNumber(lines[rows[0]]) > 1; index -= 1) {
    const previous = optionNumber(lines[rows[0]]) - 1;
    if (optionNumber(lines[index]) === previous && indentation(lines[index]) === indentation(lines[last])) rows.unshift(index);
  }
  if (optionNumber(lines[rows[0]]) !== 1) return [];
  const checkbox = lines[last].search(/\[[^\]]\]/);
  const next = lines.findIndex((line, index) => index > last && checkbox >= 0 && indentation(line) === checkbox);
  return next < 0 ? rows : [...rows, next];
}

function plainRows(lines, cursor) {
  const sameColumn = (index) => index >= 0 && index < lines.length && indentation(lines[index]) === indentation(lines[cursor]);
  const rows = [cursor];
  while (sameColumn(rows[0] - 1)) rows.unshift(rows[0] - 1);
  while (sameColumn(rows.at(-1) + 1)) rows.push(rows.at(-1) + 1);
  return rows;
}

const optionLabel = (text) => text.replace(/\s+←[^→]*→\s+/, " · ").replace(/\s{2,}/g, " · ");

function readOption(lines, row, nextRow) {
  const text = withoutCursor(lines[row]).trim().replace(/^\d+\. /, "");
  const checkbox = text.match(/^\[([^\]])\] /);
  const label = optionLabel(checkbox ? text.slice(checkbox[0].length) : text);
  const description = lines.slice(row + 1, nextRow).filter((line) => line.trim() && !divider.test(line)).map((line) => line.trim()).join(" ");
  return {
    label,
    description,
    checked: checkbox ? checkbox[1] !== " " : null,
    free: label.startsWith("Type something"),
    hidden: label === "Bypass mode",
    current: cursorMark.test(lines[row]),
  };
}

function questionLines(all) {
  const footer = all.findLastIndex((line) => /↑↓ select\s+·.*confirm\s+·\s+esc cancel/.test(line));
  if (footer < 0) return all.slice(all.findLastIndex((line) => frame.test(line)) + 1 || all.length);
  const start = all.findLastIndex((line, index) => index < footer && /^\s*[●•⏺]\s/.test(line));
  return start < 0 ? [] : all.slice(start, footer);
}

function endOfOptions(lines, row) {
  const end = lines.findIndex((line, index) => index > row && (divider.test(line) || (!lines[index - 1].trim() && keyHint.test(line))));
  return end < 0 ? lines.length : end;
}

function insideDashes(lines) {
  const marks = lines.flatMap((line, index) => (dashes.test(line) ? [index] : []));
  const part = marks.length ? lines.slice(marks[0] + 1, marks.at(-1)) : lines;
  return { dashes: marks.length, inside: part.map((line) => line.replace(/^\s*│ ?/, "")).join("\n") };
}

function countdownAt(lines, start) {
  const counts = Array.from({ length: mostRowsOfCountdown }, (_row, index) => index + 1);
  const count = counts.find((rows) => countdown.test(lines.slice(start, start + rows).map((line) => line.trim()).join(" ")));
  if (!count) return null;
  const [, time] = lines.slice(start, start + count).map((line) => line.trim()).join(" ").match(countdown);
  return { start, end: start + count, time };
}

function withoutCountdown(lines) {
  const first = lines.findLastIndex((line) => dashes.test(line)) + 1;
  const found = lines.map((_line, index) => (index >= first ? countdownAt(lines, index) : null)).findLast(Boolean);
  return found ? { rest: lines.filter((_line, index) => index < found.start || index >= found.end), time: found.time } : { rest: lines, time: null };
}

export function parseQuestion(screen) {
  const all = screen.split("\n");
  const lines = questionLines(all);
  const cursor = lines.findLastIndex((line) => cursorMark.test(line));
  if (cursor < 0) return null;
  const numbered = numberedRows(lines);
  const rows = numbered.includes(cursor) ? numbered : plainRows(lines, cursor);
  if (rows.length < 2) return null;
  const end = endOfOptions(lines, rows.at(-1));
  const closing = lines.findLastIndex((line) => dashes.test(line));
  const isRule = (line, index) => dashes.test(line) || (closing >= 0 && index > closing && divider.test(line));
  const { rest, time } = withoutCountdown(lines.slice(0, rows[0]));
  const filled = rest.filter((line, index) => line.trim() && !isRule(line, index)).map((line) => line.trimEnd());
  const header = filled.slice(0, 1).filter((line) => /^\s*Ask(\s{2,}| · )/.test(line));
  const body = filled.slice(header.length);
  const margin = Math.min(...body.map(indentation));
  const options = rows.map((row, index) => readOption(lines, row, rows[index + 1] ?? end));
  const text = body.map((line) => line.slice(margin)).join("\n");
  const request = { title: (body[0] ?? "").trim(), text, isQuestion: header.length > 0, isCut: all.some((line) => moreLines.test(line)), ...insideDashes(lines.slice(0, rows[0])) };
  return { text, options, request, countdown: time, signature: JSON.stringify([header, text, options.map(({ label, description, checked }) => [label, description, checked])]) };
}

const observeScreen = 'hc attach --observe "$1" & observer=$!; sleep 0.4; kill $observer';
const styles = /\x1b\[[\d;]*m/g;
const selectedOption = /^(?:\x1b\[[\d;]*m|\s)*│(?:\x1b\[[\d;]*m)*\x1b\[1m/;

export function parseBoxedQuestion(output) {
  const rows = output.slice(output.lastIndexOf("\x1b[2J") + 4).split("\r\n");
  const lines = rows.map((row) => row.replace(styles, "").trimEnd());
  const footer = lines.findLastIndex((line) => /navigate\s+Enter select/.test(line));
  const bottom = lines.findLastIndex((line, index) => index < footer && /^\s*╰/.test(line));
  const top = lines.findLastIndex((line, index) => index < bottom && /^\s*╭/.test(line));
  if (top < 0) return null;
  const start = lines.findLastIndex((line, index) => index < top && !line.trim() && !lines[index - 1]?.trim()) + 1;
  const text = lines.slice(start, top).filter((line) => line.trim()).map((line) => line.trim()).join("\n");
  const options = rows.slice(top + 1, bottom).map((row, index) => ({
    label: lines[top + 1 + index].replace(/^\s*│|│$/g, "").trim(),
    description: "",
    checked: null,
    free: false,
    hidden: false,
    current: selectedOption.test(row),
  }));
  if (options.filter((option) => option.current).length !== 1) return null;
  const request = { title: "", text, inside: text, dashes: 0, isQuestion: false, isCut: false };
  return { text, options, request, signature: JSON.stringify([text, options.map((option) => option.label)]) };
}

export async function readQuestion(bot) {
  if (bot.agent === "droid") return parseBoxedQuestion((await exec("sh", ["-c", observeScreen, "sh", bot.address])).stdout);
  const result = await hc(["read", "--json", "--lines", "0", "--", bot.address]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  const { text } = JSON.parse(result.stdout);
  return bot.agent === "antigravity" ? parseAntigravityQuestion(text) : parseQuestion(text);
}

async function readUntil(bot, accepted) {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const question = await readQuestion(bot);
    if (accepted(question)) return { question };
    await pause(0.15);
  }
  return null;
}

export const isSame = (question, other) => question?.signature === other?.signature;

const withoutOption = ({ text, options }, index) => JSON.stringify([text, options.map(({ label, description, checked }, position) => (position === index ? null : [label, description, checked]))]);

const isSameBeside = (question, other, index) => Boolean(question && other) && withoutOption(question, index) === withoutOption(other, index);

const isMarkOf = (question, other, index) => question.options[index].checked !== other.options[index].checked;

export const isOwnMark = (question, other, index) => isSameBeside(question, other, index) && isMarkOf(question, other, index) && question.options[index].label === other.options[index].label && question.options[index].description === other.options[index].description;

export const isOnlyTyped = (question, other, index) => isSameBeside(question, other, index) && !isMarkOf(question, other, index);

async function readIgnored(bot, question, index, text) {
  const latest = (await readQuestion(bot)) ?? question;
  const isWaiting = isSame(latest, question) || (Boolean(text) && isOnlyTyped(question, latest, index));
  if (!isWaiting) return { outcome: "answered", question: latest };
  return { outcome: text ? "unsure" : "ignored", question: latest };
}

async function readSteady(bot) {
  let last = await readQuestion(bot);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await pause(0.15);
    const question = await readQuestion(bot);
    if (isSame(question, last)) return question;
    last = question;
  }
  return last;
}

export const waitForQuestion = async (bot) => ((await readUntil(bot, Boolean)) ? readSteady(bot) : null);

async function press(bot, keys) {
  const result = await hc(["keys", "--json", "--", bot.address, ...keys]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
}

// Antigravity loses a text that arrives before the field of the answer is open.
async function openAnswer(bot, question) {
  await press(bot, ["enter"]);
  return readUntil(bot, (latest) => isSame(latest, question) && latest.isTyping);
}

export async function answerQuestion(bot, question, index, text, proofNow = async () => "whole") {
  const current = await readQuestion(bot);
  if (!isSame(current, question)) return { outcome: "changed", question: await readSteady(bot) };
  const { row = index, key = "enter" } = question.options[index];
  const distance = row - current.options.findIndex((option) => option.current);
  if (distance) await press(bot, Array(Math.abs(distance)).fill(distance > 0 ? "down" : "up"));
  const ready = await readUntil(bot, (latest) => !isSame(latest, question) || latest.options[row].current);
  if (!ready) return { outcome: "ignored", question };
  if (!isSame(ready.question, question)) return { outcome: "changed", question: await readSteady(bot) };
  const proof = await proofNow();
  if (proof !== "whole") return { outcome: proof, question: ready.question };
  const last = await readQuestion(bot);
  if (!isSame(last, question) || !last.options[row].current) return { outcome: "changed", question: await readSteady(bot) };
  if (!text) await press(bot, [key]);
  if (text) {
    if (bot.agent === "antigravity" && !(await openAnswer(bot, question))) return { outcome: "ignored", question };
    const result = await hc(["send", "--force", "--json", "--", bot.address, text]);
    if (result.code !== 0) throw new Error(result.stderr.trim());
  }
  return afterAnswer(bot, question, index, text).catch((error) => {
    if (!text) throw error;
    return { outcome: "unsure", question };
  });
}

async function afterAnswer(bot, question, index, text) {
  const next = await readUntil(bot, (latest) => !isSame(latest, question) && !(text && isOnlyTyped(question, latest, index)));
  if (!next) return readIgnored(bot, question, index, text);
  await pause(0.3);
  return { outcome: "answered", question: await readSteady(bot) };
}
