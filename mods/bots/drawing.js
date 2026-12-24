import { agents as readAgents, shared, terminals as readTerminals, theme as readTheme } from "herdr";

// Herdr cuts a drawing at 50 ms and skips its finally, so answers also expire by themselves before that.
const longestUse = 40;

let drawing = null;

function current() {
  const age = Date.now() - drawing?.start;
  return age >= 0 && age < longestUse ? drawing : null;
}

export function whileDrawing(draw) {
  const outer = current();
  drawing = { start: Date.now(), answers: new Map() };
  try {
    return draw();
  } finally {
    drawing = outer;
  }
}

function askOnce(question, ask) {
  const answers = current()?.answers;
  if (!answers) return ask();
  if (!answers.has(question)) answers.set(question, ask());
  return answers.get(question);
}

export const theme = () => askOnce("theme", readTheme);

export const drawnTerminals = () => askOnce("terminals", readTerminals);

export const drawnAgents = () => askOnce("agents", readAgents);

export const drawnProfiles = () => askOnce("profiles", () => shared("bots.profiles")) ?? {};
