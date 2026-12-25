import { isHeld } from "./bot-lock.js";
import { phoneTyped } from "./labels.js";
import { hashOf, readAnswers, readSettings, removeAnswer, takeAnswer } from "./phone-files.js";
import { refusalOf } from "./phone-text.js";
import { answerQuestion, readQuestion } from "./question.js";
import { whileAnswering } from "./questions.js";
import { readBot } from "./team.js";
import { askedQuestion } from "./whole-request.js";

const longestWait = 30000;
const longestAnswer = 60000;

const isStillOn = (settings, { time }) => Boolean(settings?.enabled) && time >= settings.since;

async function questionOf(bot) {
  if (bot.status !== "blocked" || bot.hidesBox) return null;
  const question = await readQuestion(bot);
  const tool = question && (await askedQuestion(bot, question));
  return tool ? { id: hashOf(JSON.stringify([bot.address, tool.id, question.signature])), tool: tool.id, question } : null;
}

const viewOf = ({ id, question: { text, options } }) => ({
  id,
  text: phoneTyped(text),
  options: options.map(({ label, description, checked, free }) => ({ label, description, checked, free })),
});

async function give({ bot: name, question: asked, option, text, time }) {
  if (text && refusalOf({ bot: name, text })) return "invalid";
  if (Date.now() - time > longestWait) return "late";
  const bot = readBot(name);
  const found = isHeld(name) ? null : await questionOf(bot);
  if (found?.id !== asked || !found.question.options[option] || Boolean(text) !== found.question.options[option].free) return "changed";
  const proofNow = async () => {
    const [settings, tool] = await Promise.all([readSettings(), askedQuestion(bot, found.question)]);
    return isStillOn(settings, { time }) && tool?.id === found.tool ? "whole" : "changed";
  };
  return (await whileAnswering(bot, () => answerQuestion(bot, found.question, option, text || null, proofNow))).outcome;
}

export class PhoneQuestions {
  constructor() {
    this.told = new Map();
    this.busy = new Set();
  }

  async shown(bot) {
    const found = await questionOf(bot).catch(() => null);
    return { question: found && viewOf(found), answered: this.told.get(bot.name) ?? null };
  }

  async deliver(settings, cx, onAnswered) {
    const answers = await readAnswers();
    answers.forEach((answer) => {
      if (this.busy.has(answer.bot)) return;
      this.busy.add(answer.bot);
      cx.spawn(async () => {
        try {
          await this.answer(answer, settings);
          await onAnswered(answer.bot);
        } finally {
          this.busy.delete(answer.bot);
        }
      });
    });
  }

  async answer(answer, settings) {
    if (answer.state !== "waiting") {
      if (Date.now() - answer.time < longestAnswer) return;
      await removeAnswer(answer);
      this.told.set(answer.bot, { id: answer.id, outcome: "unsure" });
      return;
    }
    try {
      await takeAnswer(answer);
    } catch {
      return;
    }
    const outcome = isStillOn(settings, answer) ? await give(answer).catch(() => "unsure") : "late";
    this.told.set(answer.bot, { id: answer.id, outcome });
    await removeAnswer(answer);
  }
}
