import { exec, hc, setShared, shared } from "herdr";
import { hold, isHeld, isResting, release } from "./bot-lock.js";
import { canReceive } from "./direct-messages.js";
import { awaitsHandoff } from "./handoff.js";
import { uncheckedOf } from "./known-folders.js";
import { taggedText } from "./message-tag.js";
import { givenName } from "./names.js";
import { announceMessages, claimMessage, endMessage, giveBackMessage, keepWaits, markMessageSent, messagesVersion, readOpenMessages } from "./messages.js";
import { outgoingQueues } from "./outgoing.js";
import { isPaused } from "./pause.js";
import { staysSilent } from "./silent-starts.js";
import { agentOf, botsRoot, canTryAgain, clockTime, isFree, neverReported, readBot } from "./team.js";
import { messageArrived } from "./turns.js";
import { canSendTo, isHeldByText, terminalWait } from "./unsent-text.js";

const timeToLookAgain = 5000;
const timeToRepeat = 1000;
const timeToStart = 5000;
const timeToFind = 20000;
const timeToTryAgain = 60000;
const longestSend = 75000;
const longestHold = 3900000;
const longestPreparation = 60000;
const mostRecords = 20;
const oldMessage = 60000;
const appName = "herdr-bots";

const isKnown = (name) => Object.hasOwn(shared("bots.agents") ?? { [name]: null }, name);

async function isRemoved(name) {
  if (isKnown(name)) return false;
  const { code } = await exec("sh", ["-c", '[ -d "$1" ] && [ ! -e "$1/$2" ]', "sh", botsRoot(), name]);
  return code === 0;
}

function userIsFirst(name) {
  const next = outgoingQueues()[name]?.find((message) => message.state !== "sent");
  return Boolean(next) && next.state !== "failed";
}

const textWait = (name) => uncheckedOf(name) ?? terminalWait(name) ?? "unread";

const canStart = (bot) => isFree(bot) || canTryAgain(bot) || staysSilent(bot);

function stateWait(bot) {
  if (bot.status === "unknown") return "unknown";
  if (bot.status === "offline") return "closed";
  if (bot.hidesBox) return "unread";
  if (staysSilent(bot)) return null;
  if (bot.status === "starting") return "starting";
  if (bot.status !== "blocked") return null;
  if (canTryAgain(bot)) return Date.now() - bot.since < timeToTryAgain ? "retry" : null;
  if (bot.failure) return "error";
  return neverReported(bot.address) ? "starting" : "question";
}

function lineWait(message, keepsLine) {
  if (message.in_room) return "room";
  if (message.is_stopping) return "stopping";
  if (!keepsLine || message.in_card) return null;
  if (message.is_restarting) return "restarting";
  return message.is_behind ? "line" : null;
}

function ownWait(bot) {
  const { name } = bot;
  if (canReceive(bot) && userIsFirst(name)) return "chat";
  if (awaitsHandoff(name)) return "restarting";
  if (isHeld(name) || (isResting(name) && canStart(bot))) return "busy";
  return isHeldByText(name) ? textWait(name) : null;
}

function authorOf({ sender }) {
  if (!sender) return appName;
  const { address } = readBot(sender);
  return address ? `${address} ${sender}` : sender;
}

function promptFor(message) {
  const created = Date.parse(message.created_at);
  return taggedText(message, authorOf(message), Date.now() - created > oldMessage ? clockTime(created) : null, message.sender && givenName(message.sender));
}

function hasNotStarted({ stdout }) {
  try {
    return JSON.parse(stdout).started === false;
  } catch {
    return false;
  }
}

export class MessageCourier {
  constructor(letsPass) {
    this.letsPass = letsPass;
    this.version = null;
    this.isOpen = false;
    this.nextLook = 0;
    this.running = false;
    this.busy = new Map();
    this.lost = new Map();
    this.unstarted = new Set();
  }

  // Herdr can cut a function in the middle, and then no finally runs. So the timer frees the bot, and not the work itself.
  freeStopped() {
    [...this.busy].filter(([, { until }]) => Date.now() >= until).forEach(([bot, { message, turn }]) => {
      this.busy.delete(bot);
      if (turn) release(turn);
      this.nextLook = 0;
      setShared("bots.freedMessages", [...(shared("bots.freedMessages") ?? []), { bot, message, time: new Date().toISOString() }].slice(-mostRecords));
    });
  }

  follow(cx) {
    this.freeStopped();
    if (this.running || !this.isDue()) return;
    this.running = true;
    cx.spawn((cx) => this.look(cx));
  }

  isDue() {
    return this.version !== messagesVersion() || (this.isOpen && Date.now() >= this.nextLook);
  }

  keepsLine(bot) {
    return isFree(bot) && !this.letsPass(bot.name);
  }

  async look(cx) {
    try {
      this.version = messagesVersion();
      this.nextLook = Date.now() + timeToLookAgain;
      this.isOpen = true;
      const open = await readOpenMessages();
      this.isOpen = open.length > 0;
      const lost = open.filter(({ state }) => state === "sending");
      this.lost = new Map(lost.map(({ id }) => [id, this.lost.get(id) ?? Date.now()]));
      lost.filter(({ receiver }) => !this.busy.has(receiver)).forEach((message) => this.begin(message, (work) => this.find(message, work), cx));
      const waits = open.filter(({ state }) => state === "waiting").map((message) => ({ message, bot: message.receiver, wait: this.busy.has(message.receiver) ? "busy" : this.waitFor(message) }));
      if (waits.some(({ bot }) => isResting(bot))) this.nextLook = Date.now() + timeToRepeat;
      await keepWaits(waits.map(({ bot, wait }) => ({ bot, wait })));
      waits.filter(({ wait }) => !wait || wait === "closed").forEach(({ message, wait }) => this.begin(message, (work) => (wait ? this.endIfRemoved(message, work) : this.deliver(message, work)), cx));
    } finally {
      this.running = false;
    }
  }

  waitFor(message) {
    const bot = readBot(message.receiver);
    if (isPaused()) return "paused";
    return stateWait(bot) ?? lineWait(message, this.keepsLine(bot)) ?? ownWait(bot);
  }

  begin({ id, receiver }, run, cx) {
    const work = { message: id, until: Date.now() + longestPreparation, turn: null };
    this.busy.set(receiver, work);
    cx.spawn(async () => {
      try {
        await run(work);
      } finally {
        if (this.isCurrent(receiver, work)) this.busy.delete(receiver);
      }
    });
  }

  isCurrent(receiver, work) {
    return this.busy.get(receiver) === work;
  }

  async endIfRemoved(message, work) {
    if ((await isRemoved(message.receiver)) && this.isCurrent(message.receiver, work)) await endMessage(message, "removed");
  }

  async hasArrived(message) {
    const bot = readBot(message.receiver);
    try {
      return await messageArrived(await agentOf(bot.name), bot, message);
    } catch {
      return false;
    }
  }

  async find(message, work) {
    if (await this.hasArrived(message)) {
      await markMessageSent(message.id);
      return;
    }
    if (!this.isCurrent(message.receiver, work)) return;
    const isUnstarted = this.unstarted.has(message.id);
    const isOver = (isUnstarted || Date.now() - Date.parse(message.sent_at) >= longestSend) && Date.now() - this.lost.get(message.id) >= timeToFind;
    if (isOver) await endMessage(message, isUnstarted ? "unstarted" : "doubt");
  }

  async deliver(message, work) {
    const turn = this.isCurrent(message.receiver, work) ? hold(message.receiver, longestHold) : null;
    if (!turn) return;
    work.turn = turn;
    let rest = 0;
    try {
      const seen = readBot(message.receiver);
      if (!(await canSendTo(seen))) {
        await keepWaits([{ bot: seen.name, wait: textWait(seen.name) }]);
        return;
      }
      if (!this.isCurrent(message.receiver, work)) return;
      const bot = readBot(message.receiver);
      if (stateWait(bot) || bot.address !== seen.address) return;
      const isStart = canStart(bot);
      if (!(await claimMessage(message, this.keepsLine(bot)))) return;
      if (!this.isCurrent(message.receiver, work)) {
        await giveBackMessage(message);
        return;
      }
      work.until = Infinity;
      rest = isStart ? timeToStart : 0;
      const result = await hc(["send", "--json", "--", bot.address, promptFor(message)]).catch((error) => ({ code: 1, stderr: error.message }));
      if (result.code === 0 && hasNotStarted(result)) {
        this.unstarted.add(message.id);
        this.lost.delete(message.id);
        return;
      }
      if (result.code === 0) {
        await markMessageSent(message.id);
        return;
      }
      await endMessage(message, "failed", result.stderr.trim());
    } finally {
      release(turn, rest);
      announceMessages();
    }
  }
}
