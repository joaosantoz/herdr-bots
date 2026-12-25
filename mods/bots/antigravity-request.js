const titles = {
  Command: { tools: ["run_command"], prompt: "Run this command?", labels: ["Yes, run command", "Yes, and always allow in this conversation for commands that start with '", "Yes, and always allow for commands that start with '", "No, cancel"] },
  "File access": { tools: ["read_file"], prompt: "Allow access to this file?", labels: ["Yes, allow access", "Yes, and always allow non-workspace access", "No, deny access"] },
  "Pending edit": { tools: ["edit_file"], prompt: "Accept this file edit?", labels: ["Yes, accept this change", "Yes, and always allow non-workspace access", "No, reject this change"] },
  "Create file": { tools: ["write_file"], prompt: "Allow creation of this file?", labels: ["Yes, allow creation", "Yes, and always allow non-workspace access", "No, deny creation"] },
};
const shortestRule = 20;
const rule = new RegExp(`^─{${shortestRule},}\\s*$`);
const optionRow = /^([> ]) \d+\. (.*)$/;
const checkbox = /^\[([ x])\] /;
const step = /^Question (\d+)\/(\d+): /;
const changedRow = /^\s*\d+(?:  ([-+ ])(?:  (.*))?)?\s*$/;
const cutPart = /^\s*⋯ \(\d+ lines? hidden\)$/;
// This one would open every folder of the computer to the bot.
const opensEverything = "Yes, and always allow non-workspace access";
const writeIn = "Write-in...";

const packed = (text) => text.replace(/\s+/g, "");
const filled = (lines) => lines.filter((line) => line.trim());

function optionsIn(lines) {
  const rows = lines.flatMap((line, index) => (optionRow.test(line) ? [index] : []));
  if (rows.length < 2) return null;
  const options = rows.map((row, index) => {
    const [, mark, text] = lines[row].match(optionRow);
    const box = text.match(checkbox);
    const label = [box ? text.slice(box[0].length) : text, ...lines.slice(row + 1, rows[index + 1] ?? row + 1)].map((line) => line.trim()).filter(Boolean).join(" ");
    return { label, description: "", checked: box ? box[1] === "x" : null, free: label === writeIn, hidden: label === opensEverything, current: mark === ">" };
  });
  return options.filter(({ current }) => current).length === 1 ? { first: rows[0], options } : null;
}

const signatureOf = (text, options) => JSON.stringify([text, options.map(({ label, checked }) => [label, checked])]);

function permissionIn(title, lines) {
  const { prompt, labels } = titles[title];
  const start = lines.findLastIndex((line) => line.trimEnd() === prompt);
  const found = start < 0 ? null : optionsIn(lines.slice(start + 1));
  if (!found || found.options.length !== labels.length || !labels.every((label, index) => found.options[index].label.startsWith(label))) return null;
  const body = lines.slice(0, start);
  const text = [title, ...filled(body), prompt].join("\n");
  return { text, options: found.options, request: { title, text, inside: body.join("\n"), dashes: 0, isQuestion: false, isCut: body.some((line) => cutPart.test(line)) }, signature: signatureOf(text, found.options) };
}

function questionIn(lines) {
  const found = optionsIn(lines);
  const asked = found && filled(lines.slice(0, found.first)).join("\n").trimEnd();
  const [heading, number, count] = asked?.match(step) ?? [];
  if (!heading || !found.options.at(-1).free) return null;
  const text = asked.slice(heading.length);
  const isTyping = lines.some((line) => /^\s*Your answer:/.test(line));
  const isMany = found.options.some(({ checked }) => checked !== null);
  const submit = { label: number === count ? "Submit" : "Next", description: "", checked: null, free: false, hidden: false, current: false, row: 0 };
  const options = [...found.options.map((option) => (option.checked === null ? option : { ...option, key: "space" })), ...(isMany ? [submit] : [])];
  return { text, options, isTyping, request: { title: "Question", labels: found.options.slice(0, -1).map(({ label }) => label), text, inside: text, dashes: 0, isQuestion: true, isCut: isTyping }, signature: signatureOf(asked, options) };
}

export function parseAntigravityQuestion(screen) {
  const all = screen.trimEnd().split("\n");
  if (!all.at(-1).startsWith("esc to cancel")) return null;
  const starts = all.flatMap((line, index) => ((Object.hasOwn(titles, line.trimEnd()) || line.trimEnd() === "Question") && rule.test(all[index + 1] ?? "") ? [index] : []));
  if (starts.length !== 1) return null;
  const [start] = starts;
  const title = all[start].trimEnd();
  const footer = all.findLastIndex((line) => /^  (↑\/↓ Navigate|enter Submit)( |$)/.test(line));
  const lines = all.slice(start + 2, footer < start ? start : footer);
  return title === "Question" ? questionIn(lines) : permissionIn(title, lines);
}

const withoutReason = (lines) => (/^Reason: /.test(lines.at(-1) ?? "") ? lines.slice(0, -1) : lines);

function changedLines(rows) {
  return rows.reduce((lines, row) => {
    const changed = row.match(changedRow);
    if (changed) return [...lines, { sign: changed[1] ?? " ", text: changed[2] ?? "" }];
    return [...lines.slice(0, -1), { ...lines.at(-1), text: lines.at(-1).text + row }];
  }, []);
}

function hasChanges(inside, paths, old, written) {
  const rows = withoutReason(filled(inside.split("\n")));
  const first = rows.findIndex((row) => changedRow.test(row));
  if (first < 1) return false;
  const heading = packed(rows.slice(0, first).join("")).replace(/(\+\d+)?(-\d+)?$/, "");
  const lines = changedLines(rows.slice(first));
  const side = (sign) => packed(lines.filter((line) => line.sign === sign || line.sign === " ").map(({ text }) => text).join(""));
  return paths.map(packed).includes(heading) && side("-") === packed(old) && side("+") === packed(written);
}

const readers = {
  run_command({ inside }, { CommandLine }) {
    const lines = filled(inside.split("\n"));
    const heading = lines.findIndex((line) => line.trimEnd() === "Requesting permission for:");
    const rows = lines.slice(heading + 1);
    const hasOnlyReason = heading === 0 || (heading > 0 && lines[0].startsWith("Reason: "));
    return hasOnlyReason && Boolean(packed(CommandLine)) && packed(rows.join("")) === packed(CommandLine);
  },
  read_file({ inside }, _input, paths) {
    const shown = packed(withoutReason(filled(inside.split("\n"))).join(""));
    return paths.some((path) => shown === packed(`Read:${path}`));
  },
  edit_file: ({ inside }, { Target, Replacement }, paths) => hasChanges(inside, paths, Target, Replacement),
  write_file: ({ inside }, { Content }, paths) => hasChanges(inside, paths, "", Content),
  ask_question({ text, labels }, { questions }) {
    return [questions].flat().some((asked) => Boolean(asked?.question) && packed(text) === packed(asked.question) && Array.isArray(asked.options) && packed(labels.join("\n")) === packed(asked.options.join("\n")));
  },
};

export const antigravityFields = {
  run_command: { CommandLine: "string", command: "string", BypassSandbox: "boolean", WaitMsBeforeAsync: "number", toolSummary: "string" },
  read_file: { Path: "string", StartLine: "number", EndLine: "number", toolSummary: "string" },
  edit_file: { Path: "string", Target: "string", Replacement: "string", toolSummary: "string" },
  write_file: { Path: "string", Content: "string", Overwrite: "boolean", toolSummary: "string" },
};

// Antigravity starts the rest of a long line in the first column, so the text of a call with a rule can draw the title of another request.
export const canDrawTitle = (text) => (text.match(/─/g) ?? []).length >= shortestRule;

export const isAntigravityKind = ({ title }, { name }) => (titles[title]?.tools ?? ["ask_question"]).includes(name);

export const isShownByAntigravity = (request, { name, input }, paths) => Boolean(readers[name]?.(request, input, paths));

export function antigravityNotes({ name, input }) {
  if (name === "run_command") {
    return [
      ...(input.BypassSandbox === true ? ["Runs outside the sandbox, with all the access of your user"] : []),
      ...(input.WaitMsBeforeAsync === undefined ? [] : [`Goes on in the background after ${input.WaitMsBeforeAsync / 1000} s`]),
    ];
  }
  if (name === "write_file" && input.Overwrite) return ["Replaces the whole file if it already exists"];
  if (name === "read_file" && (input.StartLine ?? input.EndLine) !== undefined) return [`Lines ${input.StartLine ?? 1} to ${input.EndLine ?? "the end"}`];
  return [];
}
