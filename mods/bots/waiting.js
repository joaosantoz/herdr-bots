import { checking, shared } from "herdr";
import { query } from "./database.js";
import { roomsVersion } from "./rooms.js";
import { columnOf, tasksVersion } from "./tasks.js";
import { readBot } from "./team.js";

const currentVersion = () => `${roomsVersion()} ${tasksVersion()}`;

const readOpenTasks = () => query`
  select tasks.id, title, tasks.bot, tasks.state, last.state as run_state, last.problem,
    coalesce(last.ended_at, last.created_at, tasks.created_at) as since
  from tasks left join task_runs as last on last.id = (select max(id) from task_runs where task = tasks.id)
  where tasks.state = 'doing'`;

const readFailedAnswers = () => query`
  select failed.id, failed.room, failed.bot, asked.sender, substr(asked.text, 1, 400) as text, coalesce(failed.sent_at, asked.created_at) as since
  from room_deliveries as failed join room_messages as asked on asked.id = failed.message_id
  where failed.state = 'failed' and failed.message_id >= (select max(id) from room_messages where room = failed.room and sender = '')`;

export function gather(bots, tasks, answers) {
  const blocked = bots.filter((bot) => bot.status === "blocked");
  const isHeld = (task) => task.run_state !== "failed" && blocked.some((bot) => bot.name === task.bot);
  const attention = tasks.filter((task) => columnOf(task, readBot(task.bot)) === "attention");
  return [
    ...blocked.map((bot) => ({ kind: "question", id: `question-${bot.name}`, bot, since: bot.since ?? 0, tasks: attention.filter((task) => task.bot === bot.name && isHeld(task)) })),
    ...attention.filter((task) => !isHeld(task)).map((task) => ({ kind: "task", id: `task-${task.id}`, bot: readBot(task.bot), since: Date.parse(task.since), task })),
    ...answers.map((answer) => ({ kind: "answer", id: `answer-${answer.id}`, bot: readBot(answer.bot), since: Date.parse(answer.since), answer })),
  ].sort((first, second) => first.since - second.since || first.id.localeCompare(second.id));
}

export class Waiting {
  constructor() {
    this.version = null;
    this.tasks = [];
    this.answers = [];
    this.loaded = false;
    this.error = null;
  }

  follow(cx) {
    const version = currentVersion();
    if (checking() || this.version === version) return;
    this.version = version;
    cx.spawn(async (cx) => {
      try {
        const [tasks, answers] = await Promise.all([readOpenTasks(), readFailedAnswers()]);
        if (this.version !== version) return;
        this.tasks = tasks;
        this.answers = answers;
        this.loaded = true;
        this.error = null;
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
