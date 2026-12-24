import { checking, shared } from "herdr";
import { query } from "./database.js";
import { keepMarks } from "./finished-marks.js";
import { unknownBots } from "./known-folders.js";
import { roomsVersion } from "./rooms.js";
import { columnOf, readTasks, tasksVersion } from "./tasks.js";
import { oncePerBot, readBot } from "./team.js";

const currentVersion = () => `${roomsVersion()} ${tasksVersion()}`;

const readFailedAnswers = () => query`
  select failed.id, failed.room, failed.bot, asked.sender, substr(asked.text, 1, 400) as text, coalesce(failed.sent_at, asked.created_at) as since
  from room_deliveries as failed join room_messages as asked on asked.id = failed.message_id
  where failed.state = 'failed' and failed.message_id >= (select max(id) from room_messages where room = failed.room and sender = '')`;

export function gather(bots, tasks, answers) {
  const blocked = bots.filter((bot) => bot.status === "blocked");
  const isHeld = (task) => !["failed", "planned"].includes(task.run_state) && blocked.some((bot) => bot.name === task.bot);
  const botOf = oncePerBot(bots);
  const attention = tasks.filter((task) => columnOf(task, botOf(task.bot)) === "attention" && task.trouble?.state !== "failed");
  return [
    ...blocked.map((bot) => ({ kind: "question", id: `question-${bot.name}`, bot, since: bot.since ?? 0, tasks: attention.filter((task) => task.bot === bot.name && isHeld(task)) })),
    ...bots.filter((bot) => bot.status === "unknown").map((bot) => ({ kind: "returned", id: `returned-${bot.name}`, bot, since: unknownBots()[bot.name] ?? 0 })),
    ...attention.filter((task) => !isHeld(task)).map((task) => ({ kind: "task", id: `task-${task.id}`, bot: botOf(task.bot), since: Date.parse(task.since), task })),
    ...answers.map((answer) => ({ kind: "answer", id: `answer-${answer.id}`, bot: botOf(answer.bot), since: Date.parse(answer.since), answer })),
  ].sort((first, second) => first.since - second.since || first.id.localeCompare(second.id));
}

const finishedByBot = (tasks) => tasks
  .filter((task) => task.state === "done" && task.run_state === "answered" && !task.parent)
  .map((task) => ({ kind: "finished", id: `finished-${task.id}`, bot: { name: task.bot }, since: Date.parse(task.since), task }));

export class Waiting {
  constructor() {
    this.version = null;
    this.tasks = [];
    this.answers = [];
    this.finished = [];
    this.loaded = false;
    this.error = null;
  }

  follow(cx) {
    const version = currentVersion();
    if (checking() || this.version === version) return;
    this.version = version;
    cx.spawn(async (cx) => {
      try {
        const [tasks, answers] = await Promise.all([readTasks(), readFailedAnswers()]);
        if (this.version !== version) return;
        this.tasks = tasks.filter((task) => task.state === "doing");
        this.finished = finishedByBot(tasks);
        this.answers = answers;
        this.loaded = true;
        this.error = null;
        keepMarks(this.finished);
      } catch (error) {
        this.error = `Couldn't read what waits for you: ${error.message}`;
      }
      cx.notify();
    });
  }

  items() {
    return gather(Object.keys(shared("bots.agents") ?? {}).map(readBot), this.tasks, this.answers);
  }
}
