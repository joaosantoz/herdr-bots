import { checking, shared } from "herdr";
import { callsVersion, readOpenCalls, userName } from "./calls.js";
import { queryTogether } from "./database.js";
import { keepMarks } from "./finished-marks.js";
import { unknownBots } from "./known-folders.js";
import { roomsVersion } from "./rooms.js";
import { columnOf, readTasks, tasksVersion } from "./tasks.js";
import { botsNow, oncePerBot } from "./team.js";

const currentVersion = () => `${roomsVersion()} ${tasksVersion()} ${callsVersion()}`;

const readFailedAnswers = (read) => read`
  select failed.id, failed.room, failed.bot, asked.sender, substr(asked.text, 1, 400) as text, coalesce(failed.sent_at, asked.created_at) as since
  from room_deliveries as failed join room_messages as asked on asked.id = failed.message_id
  where failed.state = 'failed' and failed.message_id >= (select max(id) from room_messages where room = failed.room and sender = '')`;

export function gather(bots, tasks, answers, calls = []) {
  const blocked = bots.filter((bot) => bot.status === "blocked");
  const isHeld = (task) => !["failed", "planned"].includes(task.run_state) && blocked.some((bot) => bot.name === task.bot);
  const botOf = oncePerBot(bots);
  const attention = tasks.filter((task) => columnOf(task, botOf(task.bot)) === "attention" && task.trouble?.state !== "failed");
  const isShown = (call) => bots.some((bot) => bot.name === call.bot) && !attention.some((task) => call.place === "card" && String(task.id) === call.target);
  return [
    ...blocked.map((bot) => ({ kind: "question", id: `question-${bot.name}`, bot, since: bot.since ?? 0, tasks: attention.filter((task) => task.bot === bot.name && isHeld(task)) })),
    ...bots.filter((bot) => bot.status === "unknown").map((bot) => ({ kind: "returned", id: `returned-${bot.name}`, bot, since: unknownBots()[bot.name] ?? 0 })),
    ...attention.filter((task) => !isHeld(task)).map((task) => ({ kind: "task", id: `task-${task.id}`, bot: botOf(task.bot), since: Date.parse(task.since), task })),
    ...answers.map((answer) => ({ kind: "answer", id: `answer-${answer.id}`, bot: botOf(answer.bot), since: Date.parse(answer.since), answer })),
    ...calls.filter(isShown).map((call) => ({ kind: "call", id: `call-${call.id}`, bot: botOf(call.bot), since: Date.parse(call.since), call })),
  ].sort((first, second) => first.since - second.since || first.id.localeCompare(second.id));
}

const finishedByBot = (tasks) => tasks
  .filter((task) => task.state === "done" && task.run_state === "answered" && !task.moved_by && !task.parent)
  .map((task) => ({ kind: "finished", id: `finished-${task.id}`, bot: { name: task.bot }, since: Date.parse(task.since), task }));

const movedByBots = (tasks) => tasks
  .filter((task) => task.state === "done" && task.moved_by && !task.parent)
  .map((task) => ({ kind: "finished", id: `moved-${task.id}`, bot: { name: task.moved_by }, since: Date.parse(task.moved_at), task, isMoved: true }));

export class Waiting {
  constructor() {
    this.version = null;
    this.tasks = [];
    this.answers = [];
    this.calls = [];
    this.finished = [];
    this.moved = [];
    this.loaded = false;
    this.error = null;
  }

  follow(cx) {
    const version = currentVersion();
    if (checking() || this.version === version) return;
    this.version = version;
    cx.spawn(async (cx) => {
      try {
        const together = queryTogether();
        const [tasks, answers, calls] = await Promise.all([readTasks(), readFailedAnswers(together), userName() ? readOpenCalls(together) : []]);
        if (this.version !== version) return;
        this.tasks = tasks.filter((task) => task.state === "doing");
        this.finished = finishedByBot(tasks);
        this.moved = movedByBots(tasks);
        this.answers = answers;
        this.calls = calls;
        this.loaded = true;
        this.error = null;
        keepMarks([...this.finished, ...this.moved]);
      } catch (error) {
        this.error = `Couldn't read what waits for you: ${error.message}`;
      }
      cx.notify();
    });
  }

  isCalled(place, target) {
    return this.calls.some((call) => call.place === place && call.target === target);
  }

  items(botOf = botsNow()) {
    return gather(Object.keys(shared("bots.agents") ?? {}).map(botOf), this.tasks, this.answers, this.calls);
  }
}
