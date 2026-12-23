"use strict";

const pollTime = 2000;
const longestRequest = 10000;
const pauseBetweenTimes = 30 * 60 * 1000;
const storageKey = "messages";
const element = (id) => document.getElementById(id);
const page = { data: null, version: "", bot: null, connected: true, paired: true, drafts: {}, removed: new Set(), polling: false, posting: false };

const statusLabels = { working: "Working", blocked: "Needs you", idle: "Idle", done: "Done", starting: "Starting", offline: "Offline" };
const problems = {
  stopped: "Not sent. Herdr is closed or shows another layout",
  cannot_write: "Not sent. The bot can't receive messages now",
  no_bot: "Not sent. This bot no longer exists",
  too_long: "Not sent. The message is too long",
  invalid: "Not sent. The Mac refused the message",
};

function made(name, className, text) {
  const created = document.createElement(name);
  if (className) created.className = className;
  if (text !== undefined) created.textContent = text;
  return created;
}

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const digits = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return [digits.slice(0, 8), digits.slice(8, 12), digits.slice(12, 16), digits.slice(16, 20), digits.slice(20)].join("-");
}

function readKept() {
  try {
    return JSON.parse(localStorage.getItem(storageKey)) ?? [];
  } catch {
    return [];
  }
}

const keep = (messages) => localStorage.setItem(storageKey, JSON.stringify(messages));
const change = (id, changes) => keep(readKept().map((message) => (message.id === id ? { ...message, ...changes } : message)));

async function ask(path, options = {}) {
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), longestRequest);
  try {
    const response = await fetch(path, { ...options, signal: control.signal, credentials: "same-origin", cache: "no-store" });
    const body = response.status === 204 ? null : await response.json();
    return { status: response.status, body, version: response.headers.get("X-Version") };
  } finally {
    clearTimeout(timer);
  }
}

const post = (path, value) => ask(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });

function shortTime(time) {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return "";
  const isToday = date.toDateString() === new Date().toDateString();
  return isToday ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : date.toLocaleDateString([], { day: "numeric", month: "short" });
}

function appendInline(parent, text) {
  text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).filter(Boolean).forEach((part) => {
    if (/^`[^`]+`$/.test(part)) return parent.append(made("code", "", part.slice(1, -1)));
    if (/^\*\*[^*]+\*\*$/.test(part)) return parent.append(made("b", "", part.slice(2, -2)));
    return parent.append(part);
  });
  return parent;
}

function formatted(text) {
  const reply = made("div", "reply");
  text.split(/^(```[^\n]*\n[\s\S]*?(?:\n```[ \t]*$|$(?![\s\S])))/m).filter((part) => part.trim()).forEach((part) => {
    if (part.startsWith("```")) return reply.append(made("pre", "", part.replace(/^```[^\n]*\n/, "").replace(/\n?```[ \t]*$/, "")));
    return part.trim().split(/\n{2,}/).forEach((block) => {
      const title = block.match(/^#{1,6} (.*)$/);
      reply.append(appendInline(made(title ? "h3" : "p"), title ? title[1] : block));
    });
  });
  return reply;
}

const statusOf = (bot) => (bot.needs ? `${bot.needs[0].toUpperCase()}${bot.needs.slice(1)}` : bot.status === "working" && bot.action ? bot.action : statusLabels[bot.status] ?? bot.status);
const statusClass = (bot) => `status ${bot.needs ? "needs" : bot.status}`;

function botRow(bot) {
  const row = made("button", "bot");
  row.type = "button";
  const about = made("div", "about");
  const line = made("div", "line");
  line.append(made("span", "name", bot.name), made("span", "time", bot.last ? shortTime(bot.last.time) : ""));
  about.append(line, made("div", statusClass(bot), statusOf(bot)));
  if (bot.last) about.append(made("div", "preview", `${bot.last.received ? "" : "You: "}${bot.last.text}`));
  row.append(made("span", "face", [...bot.name][0]?.toUpperCase() ?? ""), about);
  row.addEventListener("click", () => {
    location.hash = encodeURIComponent(bot.name);
  });
  return row;
}

function sendingLabel(message) {
  if (message.problem) return problems[message.problem] ?? problems.invalid;
  if (message.state === "unsent") return "Not sent. The page was turned off or the bot is gone";
  if (message.state === "failed") return "May not have arrived. Check the conversation";
  if (message.state === "sent") return "Sent";
  if (message.state === "sending") return "Sending";
  if (message.state === "waiting") return "Waiting for the bot";
  if (message.received) return "Received by the Mac";
  return page.connected ? "Sending to the Mac" : "Waiting for the connection";
}

function sendAgain(message) {
  const kept = readKept().filter((candidate) => candidate.id !== message.id);
  const replaces = ["failed", "unsent"].includes(message.state) ? { replaces: message.id } : {};
  keep([...kept, { id: newId(), bot: page.bot, text: message.text, time: new Date().toISOString(), ...replaces }]);
  draw();
  deliver();
}

async function removeMessage(message) {
  try {
    if (message.state) await post("/api/messages/remove", { id: message.id });
    keep(readKept().filter((candidate) => candidate.id !== message.id));
    page.removed.add(message.id);
  } catch {
    page.connected = false;
  }
  draw();
}

function smallButton(label, press) {
  const button = made("button", "again", label);
  button.type = "button";
  button.addEventListener("click", press);
  return button;
}

function myMessage(item) {
  const own = made("div", "mine");
  own.append(made("div", "bubble", item.text));
  if (item.kind !== "pending") return own;
  const failed = ["failed", "unsent"].includes(item.state) || Boolean(item.problem);
  own.append(made("span", `sending${failed ? " failed" : ""}`, sendingLabel(item)));
  if (!failed) return own;
  const choices = made("div", "choices");
  choices.append(smallButton("Send again", () => sendAgain(item)), smallButton("Remove", () => removeMessage(item)));
  own.append(choices);
  return own;
}

function stepsLine(item) {
  const more = item.count > 1 ? ` and ${item.count - 1} more ${item.count === 2 ? "step" : "steps"}` : "";
  return made("div", `steps${item.failed ? " failed" : ""}`, `${item.title}${more}${item.failed ? " (failed)" : ""}`);
}

function itemsOf(conversation) {
  const outgoing = (conversation?.outgoing ?? []).filter((message) => !page.removed.has(message.id));
  const replaced = readKept().map((message) => message.replaces);
  const known = new Set(outgoing.map((message) => message.id));
  const own = readKept().filter((message) => message.bot === page.bot && !known.has(message.id));
  return [...(conversation?.items ?? []), ...[...outgoing, ...own].filter((message) => !replaced.includes(message.id)).map((message) => ({ ...message, kind: "pending" }))];
}

function drawConversation(bot) {
  const items = itemsOf(page.data.conversation);
  const list = made("div", "conversation");
  if (!page.data.conversation) list.append(made("p", "empty", page.data.stopped ? "The conversation can't be read now." : "Loading the conversation"));
  if (page.data.conversation && !items.length) list.append(made("p", "empty", "No conversation yet"));
  if (page.data.conversation?.older) list.append(made("p", "when", "Older messages are on the Mac"));
  items.forEach((item, index) => {
    const previous = items[index - 1];
    if (!previous || new Date(item.time) - new Date(previous.time) > pauseBetweenTimes) list.append(made("span", "when", shortTime(item.time)));
    const views = { reply: () => formatted(item.text), steps: () => stepsLine(item) };
    list.append((views[item.kind] ?? (() => myMessage(item)))());
  });
  if (bot.status === "working") list.append(made("div", "steps", bot.action ?? "Working"));
  return list;
}

function unavailableReason(bot) {
  if (page.data.stopped) return "You can write again when Herdr shows the bots layout.";
  if (bot.can_write) return "";
  if (bot.status === "offline") return `${bot.name} is offline. Start it on the Mac.`;
  return `${bot.name} is waiting for a permission or an answer. Give it on the Mac.`;
}

function warning() {
  if (!page.connected) return "No connection to the Mac. Trying again.";
  if (page.data?.stopped) return "Herdr is closed or shows another layout. Tasks, rooms and messages are stopped until you open the bots layout on the Mac.";
  return page.data?.state?.paused ? "Everything is paused. Tasks and room messages wait. Your messages still go." : "";
}

function show(id, text) {
  element(id).textContent = text;
  element(id).hidden = !text;
}

function drawPairing() {
  page.data = null;
  page.version = "";
  element("content").replaceChildren();
  element("message").value = "";
  show("warning", "");
  show("subtitle", "");
  element("title").textContent = "Bots";
}

function draw() {
  element("pairing").hidden = page.paired;
  element("content").hidden = !page.paired;
  if (!page.paired) {
    drawPairing();
    element("composer").hidden = true;
    element("back").hidden = true;
    return;
  }
  const bots = page.data?.state?.bots ?? [];
  const bot = bots.find((candidate) => candidate.name === page.bot);
  const content = element("content");
  const follows = content.scrollHeight - content.scrollTop - content.clientHeight < 80 || page.scrolls;
  const position = content.scrollTop;
  show("warning", warning());
  element("back").hidden = !page.bot;
  element("title").textContent = page.bot ?? "Bots";
  show("subtitle", bot ? statusOf(bot) : "");
  element("composer").hidden = !bot;
  if (!page.data) return;
  if (!page.bot) {
    content.replaceChildren(...(bots.length ? bots.map(botRow) : [made("p", "empty", "No bots yet")]));
    return;
  }
  if (!bot) {
    content.replaceChildren(made("p", "empty", "This bot no longer exists"));
    return;
  }
  const reason = unavailableReason(bot);
  show("unavailable", reason);
  element("message").disabled = Boolean(reason);
  element("send").disabled = Boolean(reason) || !element("message").value.trim();
  content.replaceChildren(drawConversation(bot));
  content.scrollTop = follows ? content.scrollHeight : position;
  page.scrolls = !page.data.conversation;
}

async function refresh() {
  if (page.polling || document.hidden || !page.paired) return;
  page.polling = true;
  const bot = page.bot;
  try {
    const kept = readKept().map((message) => message.id);
    const query = new URLSearchParams({ bot: bot ?? "", version: page.version, pending: kept.join(",") });
    const { status, body, version } = await ask(`/api/state?${query}`);
    const changed = !page.connected || status !== 204;
    page.connected = true;
    if (status === 401 || status === 403) page.paired = false;
    if (status === 200 && bot === page.bot) {
      page.data = body;
      page.version = version;
      keep(readKept().filter((message) => !body.done.includes(message.id)));
    }
    if (changed) draw();
  } catch {
    page.connected = false;
    draw();
  } finally {
    page.polling = false;
  }
}

async function deliver() {
  if (page.posting || !page.paired) return;
  const message = readKept().find((candidate) => !candidate.received && !candidate.problem);
  if (!message) return;
  page.posting = true;
  let answered = false;
  try {
    const { status, body } = await post("/api/messages", { id: message.id, bot: message.bot, text: message.text, replaces: message.replaces });
    answered = [200, 400, 409, 413].includes(status);
    if (status === 200) change(message.id, { received: true });
    if ([400, 409, 413].includes(status)) change(message.id, { problem: body.problem });
    if (status === 401 || status === 403) page.paired = false;
    page.connected = true;
  } catch {
    page.connected = false;
  } finally {
    page.posting = false;
  }
  draw();
  if (!answered) return;
  refresh();
  deliver();
}

function resize() {
  const field = element("message");
  field.style.height = "auto";
  field.style.height = `${field.scrollHeight}px`;
}

function openFromAddress() {
  if (page.bot) page.drafts[page.bot] = element("message").value;
  page.bot = decodeURIComponent(location.hash.slice(1)) || null;
  page.version = "";
  page.scrolls = true;
  if (page.data) page.data = { ...page.data, conversation: null };
  element("message").value = page.drafts[page.bot] ?? "";
  element("content").scrollTop = 0;
  draw();
  resize();
  refresh();
}

element("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = element("message").value.trim();
  if (!text || element("send").disabled) return;
  keep([...readKept(), { id: newId(), bot: page.bot, text, time: new Date().toISOString() }]);
  element("message").value = "";
  page.scrolls = true;
  resize();
  draw();
  deliver();
});

element("message").addEventListener("input", () => {
  element("send").disabled = !element("message").value.trim();
  resize();
});

element("back").addEventListener("click", () => {
  location.hash = "";
});

element("pairing").addEventListener("submit", async (event) => {
  event.preventDefault();
  show("problem", "");
  try {
    const { status, body } = await post("/api/pair", { code: element("code").value });
    element("code").value = "";
    if (status === 200) page.paired = true;
    if (status !== 200) show("problem", body.problem === "wrong_code" ? "This code is not right." : "There is no code to use now. Press Pair a phone on the Mac to get a new one.");
  } catch {
    show("problem", "No connection to the Mac.");
  }
  draw();
  refresh();
});

window.addEventListener("hashchange", openFromAddress);
document.addEventListener("visibilitychange", refresh);
setInterval(() => {
  refresh();
  deliver();
}, pollTime);
openFromAddress();
deliver();
