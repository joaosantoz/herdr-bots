import { exec, hc } from "herdr";

const cursorMark = /^(\s*)[❯›❱❭](?=\s+\S)/;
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
  const description = lines.slice(row + 1, nextRow).filter((line) => indentation(line) > indentation(lines[row])).map((line) => line.trim()).join(" ");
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
  if (footer < 0) return all.slice(all.findLastIndex((line) => /^─{10,}/.test(line)) + 1 || all.length);
  const start = all.findLastIndex((line, index) => index < footer && /^\s*[●•⏺]\s/.test(line));
  return start < 0 ? [] : all.slice(start, footer);
}

export function parseQuestion(screen) {
  const lines = questionLines(screen.split("\n"));
  const cursor = lines.findLastIndex((line) => cursorMark.test(line));
  if (cursor < 0) return null;
  const numbered = numberedRows(lines);
  const rows = numbered.includes(cursor) ? numbered : plainRows(lines, cursor);
  if (rows.length < 2) return null;
  const body = lines.slice(0, rows[0]).filter((line) => line.trim() && !/^\s*╌+\s*$/.test(line) && !/^\s*Ask(\s{2,}| · )/.test(line)).map((line) => line.trimEnd());
  const margin = Math.min(...body.map(indentation));
  const options = rows.map((row, index) => readOption(lines, row, rows[index + 1] ?? row + 1));
  const text = body.map((line) => line.slice(margin)).join("\n");
  return { text, options, signature: JSON.stringify([text, options.map(({ label, checked }) => [label, checked])]) };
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
  const start = lines.findLastIndex((line, index) => index < top && !line.trim()) + 1;
  const text = lines.slice(start, top).map((line) => line.trim()).join("\n");
  const options = rows.slice(top + 1, bottom).map((row, index) => ({
    label: lines[top + 1 + index].replace(/^\s*│|│$/g, "").trim(),
    description: "",
    checked: null,
    free: false,
    hidden: false,
    current: selectedOption.test(row),
  }));
  if (options.filter((option) => option.current).length !== 1) return null;
  return { text, options, signature: JSON.stringify([text, options.map((option) => option.label)]) };
}

async function readQuestion(bot) {
  if (bot.agent === "droid") return parseBoxedQuestion((await exec("sh", ["-c", observeScreen, "sh", bot.address])).stdout);
  const result = await hc(["read", "--json", "--lines", "0", "--", bot.address]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return parseQuestion(JSON.parse(result.stdout).text);
}

async function readUntil(bot, accepted) {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const question = await readQuestion(bot);
    if (accepted(question)) return question;
    await pause(0.15);
  }
  return null;
}

export const waitForQuestion = (bot) => readUntil(bot, Boolean);

async function press(bot, keys) {
  const result = await hc(["keys", "--json", "--", bot.address, ...keys]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
}

export async function answerQuestion(bot, question, index, text) {
  const current = await readQuestion(bot);
  if (current?.signature !== question.signature) return current;
  const distance = index - current.options.findIndex((option) => option.current);
  if (distance) await press(bot, Array(Math.abs(distance)).fill(distance > 0 ? "down" : "up"));
  const ready = await readUntil(bot, (latest) => latest?.signature === question.signature && latest.options[index].current);
  if (!ready) throw new Error("The question changed before the answer. Check the terminal.");
  if (!text) await press(bot, ["enter"]);
  if (text) {
    const result = await hc(["send", "--force", "--json", "--", bot.address, text]);
    if (result.code !== 0) throw new Error(result.stderr.trim());
  }
  await readUntil(bot, (latest) => latest?.signature !== question.signature);
  await pause(0.3);
  return readQuestion(bot);
}
