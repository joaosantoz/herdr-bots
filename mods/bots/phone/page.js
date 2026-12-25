import { activeMention, mentionOptions, mentionReplacement } from "/mentions.js";

const pollTime = 2000;
const longestRequest = 10000;
const storageKey = "messages";
const draftsKey = "drafts";
const longestAnswer = 45000;
const cardsShown = 40;
const tabs = { bots: "Bots", rooms: "Rooms", board: "Board" };
const parents = { bot: "bots", room: "rooms", card: "board" };
const element = (id) => document.getElementById(id);
const page = { data: null, version: "", open: { kind: "bots", name: "" }, column: null, shown: {}, connected: true, paired: true, drafts: readDrafts(), removed: new Set(), polling: false, posting: false, answers: {}, positions: {}, restore: null, touching: false, late: false };

const statusLabels = { working: "Working", blocked: "Needs you", idle: "Idle", done: "Done", starting: "Starting", offline: "Offline", unknown: "Same bot or a new one?" };
const problems = {
  stopped: "Not sent. Herdr is closed or shows another layout",
  cannot_write: "Not sent. It can't receive messages now",
  no_bot: "Not sent. This bot no longer exists",
  no_room: "Not sent. This room no longer exists",
  too_long: "Not sent. The message is too long",
  command: "Not sent. From the phone, a message can't start with ! or /, except /clear and /compact. Start it with a word",
  closes: "Not sent. This text would close the agent of the bot",
  keys: "Not sent. The text has characters that act as keys in the terminal",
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

function readDrafts() {
  try {
    return JSON.parse(localStorage.getItem(draftsKey)) ?? {};
  } catch {
    return {};
  }
}

function keepDraft(text) {
  const { [keyOf(page.open)]: _before, ...others } = page.drafts;
  page.drafts = text ? { ...others, [keyOf(page.open)]: text } : others;
  localStorage.setItem(draftsKey, JSON.stringify(page.drafts));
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

const isSameDay = (first, second) => new Date(first).toDateString() === new Date(second).toDateString();

function dayOf(time) {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (isSameDay(time, new Date())) return "Today";
  return isSameDay(time, yesterday) ? "Yesterday" : shortTime(time);
}

function timeOf(item) {
  const date = new Date(item.time);
  const label = made("span", "time", date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  label.title = date.toLocaleString([], { dateStyle: "full", timeStyle: "short" });
  return label;
}

function botName(folder, shown) {
  const button = made("button", "bot-name", shown);
  button.addEventListener("click", () => go("bot", folder));
  return button;
}

function appendNames(parent, text) {
  text.split(/(\ue000[^\ue002]*\ue002)/).filter(Boolean).forEach((part) => {
    if (part[0] !== "\ue000") return parent.append(part);
    return parent.append(botName(...part.slice(1, -1).split("\ue001")));
  });
  return parent;
}

const inline = /(`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*\)|\*\*[^*\n]+\*\*|https?:\/\/[^\s<>"`|*\ue000-\ue002]+)/i;
const plainNames = (text) => text.replace(/\ue000[^\ue001]*\ue001|\ue002/g, "");

function link(address, shown) {
  const anchor = made("a", "", plainNames(shown));
  Object.assign(anchor, { href: address, target: "_blank", rel: "noopener noreferrer" });
  return anchor;
}

function appendAddress(parent, text) {
  const hasOpening = text.includes("(");
  const address = text.replace(hasOpening ? /[.,;:!?'\]]+$/ : /[.,;:!?'\])]+$/, "");
  parent.append(link(address, address));
  if (address.length < text.length) parent.append(text.slice(address.length));
}

function appendInline(parent, text) {
  text.split(inline).filter(Boolean).forEach((part) => {
    if (/^`[^`]+`$/.test(part)) return parent.append(made("code", "", part.slice(1, -1)));
    if (/^\*\*[^*]+\*\*$/.test(part)) return parent.append(appendInline(made("b"), part.slice(2, -2)));
    const written = part.match(/^\[([^\]]+)\]\((https?:.+)\)$/i);
    if (written) return parent.append(link(written[2], written[1]));
    if (/^https?:\/\//i.test(part)) return appendAddress(parent, part);
    return appendNames(parent, part);
  });
  return parent;
}

const cellsOf = (line) => line.trim().replace(/^\||\|$/g, "").replace(/\\\|/g, "\ue003").split("|").map((cell) => cell.replace(/\ue003/g, "|").trim());
const isDivider = (line = "") => line.includes("|") && cellsOf(line).every((cell) => /^:?-+:?$/.test(cell));

function table(lines) {
  const grid = made("table");
  lines.filter((_line, index) => index !== 1).forEach((line, index) => {
    const row = made("tr");
    row.append(...cellsOf(line).map((cell) => appendInline(made(index ? "td" : "th"), cell)));
    grid.append(row);
  });
  const area = made("div", "table");
  area.append(grid);
  return area;
}

function listItem([, space, mark, text]) {
  const item = made("div", "item");
  item.style.paddingLeft = `${Math.min(Math.floor(space.replace(/\t/g, "    ").length / 2), 4) * 16}px`;
  item.append(made("span", "mark", /\d/.test(mark) ? mark : "•"), appendInline(made("span", "words"), text));
  return item;
}

const title = /^ {0,3}#{1,6} +(.*)$/;
const listLine = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const quoteLine = /^ {0,3}> ?(.*)$/;
const ruleLine = /^ {0,3}([-*_])( *\1){2,} *$/;

function takeBlock(lines) {
  const [first, second] = lines;
  if (!first.trim()) return [null, 1];
  if (title.test(first)) return [appendInline(made("h3"), first.match(title)[1]), 1];
  if (ruleLine.test(first)) return [made("hr"), 1];
  const until = (isPart) => {
    const end = lines.findIndex((line, index) => index > 0 && !isPart(line));
    return end < 0 ? lines.length : end;
  };
  if (first.includes("|") && isDivider(second) && cellsOf(first).length === cellsOf(second).length) {
    const size = Math.max(2, until((line) => line.includes("|")));
    return [table(lines.slice(0, size)), size];
  }
  if (quoteLine.test(first)) {
    const size = until((line) => quoteLine.test(line));
    const quoted = made("blockquote");
    quoted.append(...blocks(lines.slice(0, size).map((line) => line.match(quoteLine)[1])));
    return [quoted, size];
  }
  if (listLine.test(first)) {
    const size = until((line) => /^\s+\S/.test(line) && !listLine.test(line));
    const [, space, mark, text] = first.match(listLine);
    return [listItem([first, space, mark, [text, ...lines.slice(1, size).map((line) => line.trim())].join("\n")]), size];
  }
  const size = lines.findIndex((line, index) => index > 0 && (!line.trim() || [title, listLine, quoteLine, ruleLine].some((kind) => kind.test(line)) || (line.includes("|") && isDivider(lines[index + 1]))));
  const end = size < 0 ? lines.length : size;
  return [appendInline(made("p"), lines.slice(0, end).join("\n")), end];
}

function blocks(lines) {
  const found = [];
  for (let start = 0; start < lines.length;) {
    const [block, size] = takeBlock(lines.slice(start));
    if (block) found.push(block);
    start += size;
  }
  return found;
}

function formatted(text) {
  const reply = made("div", "reply");
  text.split(/^([ \t]*```[^\n]*\n[\s\S]*?(?:\n[ \t]*```[ \t]*$|$(?![\s\S])))/m).filter((part) => part.trim()).forEach((part) => {
    if (/^[ \t]*```/.test(part)) return reply.append(made("pre", "", part.replace(/^[ \t]*```[^\n]*\n/, "").replace(/\n?[ \t]*```[ \t]*$/, "")));
    return reply.append(...blocks(part.split("\n")));
  });
  return reply;
}

const capitalized = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;
const keyOf = ({ kind, name }) => (kind === "board" ? "board:" : parents[kind] ? `${kind}:${name}` : "");
const isTalk = () => ["bot", "room"].includes(page.open.kind);
const target = () => ({ [page.open.kind]: page.open.name });
const isMine = (message) => message[page.open.kind] === page.open.name;
const openTalk = () => (page.data?.state?.[`${page.open.kind}s`] ?? []).find((candidate) => candidate.name === page.open.name);

function go(kind, name = "") {
  location.hash = name === "" ? kind : `${kind}/${encodeURIComponent(name)}`;
}

function readAddress() {
  const [kind, ...rest] = location.hash.slice(1).split("/");
  try {
    const name = decodeURIComponent(rest.join("/"));
    if (parents[kind] && name) return { kind, name };
  } catch {
    return { kind: "bots", name: "" };
  }
  return { kind: tabs[kind] ? kind : "bots", name: "" };
}

const titleIn = (room) => (name) => room.titles?.[room.members.indexOf(name)] ?? name;

const titleOf = (talk) => talk.title ?? talk.name;

const statusOf = (bot) => (bot.needs ? capitalized(bot.needs) : bot.status === "working" && bot.action ? bot.action : statusLabels[bot.status] ?? bot.status);
const statusClass = (bot) => `status ${bot.needs ? "needs" : bot.status}`;

function talkRow(kind, talk, status, last) {
  const row = made("button", "bot");
  row.type = "button";
  const about = made("div", "about");
  const line = made("div", "line");
  line.append(made("span", "name", titleOf(talk)), made("span", "time", talk.last ? shortTime(talk.last.time) : ""));
  about.append(line, status);
  if (talk.last) about.append(made("div", "preview", last));
  row.append(made("span", "face", kind === "room" ? "#" : [...titleOf(talk)][0]?.toUpperCase() ?? ""), about);
  row.addEventListener("click", () => go(kind, talk.name));
  return row;
}

const botRow = (bot) => talkRow("bot", bot, made("div", statusClass(bot), statusOf(bot)), bot.last && `${bot.last.received || bot.last.written ? "" : "You: "}${bot.last.text}`);

const roomRow = (room) => talkRow("room", room, made("div", `status${room.needs ? " needs" : ""} one-line`, room.needs ? capitalized(room.needs) : room.members.join(", ")), room.last?.text);

function tab(id, label, count, selected, press) {
  const button = made("button", `tab${selected ? " selected" : ""}`, label);
  button.type = "button";
  button.id = id;
  button.setAttribute("aria-pressed", String(selected));
  if (count !== null) button.append(made("span", "count", String(count)));
  button.addEventListener("click", press);
  return button;
}

const originOf = ({ key, marks = [], parent }) => [key, ...marks, parent].filter(Boolean).join(" · ");

function cardRow(card) {
  const row = made("button", "card");
  row.type = "button";
  const origin = originOf(card);
  if (origin) row.append(made("div", "parent", origin));
  const line = made("div", "line");
  line.append(made("span", "owner", card.bot), made("span", "time", card.age ?? ""));
  row.append(made("div", "card-title", card.title), line);
  if (card.note) row.append(made("div", `note${card.alert ? " needs" : ""}`, card.note));
  if (card.running) row.append(made("div", "note", card.running));
  row.addEventListener("click", () => go("card", String(card.id)));
  return row;
}

function drawBoard() {
  const view = page.data.view;
  if (!view) return [made("p", "empty", page.data.stopped ? "The board can't be read now." : "Loading the board")];
  const column = view.columns.find(({ id }) => id === page.column) ?? view.columns.find(({ id, cards }) => id === "attention" && cards.length) ?? view.columns.find(({ id }) => id === "todo");
  page.column = column.id;
  const limit = page.shown[column.id] ?? cardsShown;
  const choices = made("div", "columns");
  choices.append(...view.columns.map(({ id, label, cards }) => tab(`column-${id}`, label, cards.length, id === column.id, () => {
    page.column = id;
    element("content").scrollTop = 0;
    draw();
  })));
  const cards = made("div", "cards");
  cards.append(...column.cards.slice(0, limit).map(cardRow));
  if (!column.cards.length) cards.append(made("p", "empty", column.empty));
  if (column.cards.length > limit) cards.append(smallButton("Show more", () => {
    page.shown[column.id] = limit + cardsShown;
    draw();
  }));
  return [choices, cards];
}

function section(title, text) {
  const part = made("section", "part");
  part.append(made("h2", "", title), formatted(text));
  return part;
}

function drawCard() {
  const view = page.data.view;
  if (!view) return [made("p", "empty", page.data.stopped ? "The card can't be read now." : "Loading the card")];
  if (view.missing) return [made("p", "empty", "This card no longer exists")];
  const card = made("div", "details");
  const origin = originOf(view);
  if (origin) card.append(made("p", "parent", origin));
  card.append(made("h2", "card-name", view.title), made("p", "status", `${view.bot} · ${view.column}`));
  if (view.note) card.append(made("p", `note${view.alert ? " needs" : ""}`, view.note));
  if (view.answer) card.append(section(view.unfinished ? "Answer, not finished" : "Answer", view.answer));
  if (view.details) card.append(section("Details", view.details));
  if (view.done_when) card.append(section("Done when", view.done_when));
  if (view.skill) card.append(section("Skill", view.skill));
  return [card];
}

const answerProblems = {
  changed: "The question changed. Read it before you answer.",
  ignored: "The bot didn't take the answer. Try again.",
  late: "The answer took too long to reach the Mac, so it was not given. Try again.",
  unsure: "Can't tell if your answer arrived. Look at the conversation before you answer again.",
  partial: "This question can't be answered here. Answer it on the Mac.",
  stopped: "Not answered. Herdr is closed or shows another layout.",
  too_long: "Not answered. The text is too long.",
  command: "Not answered. From the phone, an answer can't start with ! or /. Start it with a word.",
  closes: "Not answered. This text would close the agent of the bot.",
  keys: "Not answered. The text has characters that act as keys in the terminal.",
  invalid: "Not answered. The Mac refused the text.",
};

const openQuestion = () => (page.open.kind === "bot" && openTalk()?.status === "blocked" ? page.data?.view?.question ?? null : null);
const freeOption = () => openQuestion()?.options.findIndex(({ free }) => free) ?? -1;
const isAnswering = () => Boolean(page.answers[page.open.name]?.id);

function endAnswer(bot, outcome) {
  const { text } = page.answers[bot];
  page.answers[bot] = { told: outcome === "answered" ? "" : answerProblems[outcome] ?? answerProblems.unsure };
  if (outcome === "answered" || !text || page.open.kind !== "bot" || page.open.name !== bot || element("message").value) return;
  element("message").value = text;
  keepDraft(text);
  resize();
}

function settleAnswers() {
  const { answered } = page.data?.view ?? {};
  const over = Object.entries(page.answers).filter(([, { id, sentAt }]) => id && (answered?.id === id || Date.now() - sentAt > longestAnswer));
  over.forEach(([bot, { id }]) => endAnswer(bot, answered?.id === id ? answered.outcome : "unsure"));
  return over.length > 0;
}

async function giveAnswer(option, text) {
  const bot = page.open.name;
  const question = openQuestion();
  if (!question || isAnswering()) return;
  const id = newId();
  page.answers[bot] = { id, text, sentAt: Date.now() };
  page.scrolls = true;
  draw();
  const end = (outcome) => page.answers[bot]?.id === id && endAnswer(bot, outcome);
  try {
    const { status, body } = await post("/api/answers", { id, bot, question: question.id, option, ...(text && { text }) });
    if (status === 401 || status === 403) page.paired = false;
    if (status !== 200) end(body?.problem);
  } catch {
    page.connected = false;
    end("unsure");
  }
  drawWhenFree();
}

function questionCard(question) {
  const card = made("section", "question");
  card.append(appendNames(made("p", "asked"), question.text));
  question.options.forEach(({ label, description, checked, free }, index) => {
    if (free) return;
    const button = made("button", `option${checked ? " checked" : ""}`);
    button.type = "button";
    button.disabled = isAnswering() || Boolean(page.data.stopped);
    if (checked !== null) button.setAttribute("aria-pressed", String(checked));
    const words = made("span", "about");
    words.append(made("span", "label", label));
    if (description) words.append(made("span", "note", description));
    button.append(words, ...(checked ? [made("span", "tick", "✓")] : []));
    button.addEventListener("click", () => giveAnswer(index));
    card.append(button);
  });
  return card;
}

function answerNotice() {
  const kept = page.open.kind === "bot" ? page.answers[page.open.name] : null;
  if (kept?.id) return [made("div", "steps", "Answering")];
  return kept?.told ? [made("div", "steps failed", kept.told)] : [];
}

function sendingLabel(message) {
  if (message.problem) return problems[message.problem] ?? problems.invalid;
  if (message.state === "unsent") return "Not sent. The page was turned off, or it no longer exists on the Mac";
  if (message.state === "failed") return "May not have arrived. Check the conversation";
  if (message.state === "sent") return "Sent";
  if (message.state === "sending") return "Sending";
  if (message.held) return "Waits for the message above, which may not have arrived";
  if (message.wait === "text") return "Waits for text not sent in the terminal of the bot, on the Mac";
  if (message.wait === "stopped") return "Waits: the message that you stopped may be in the text box of the bot. Say on the Mac that it is clean";
  if (message.wait === "unread") return "Waits: can't see the text box in the terminal of the bot. A menu may be open there, on the Mac";
  if (message.wait === "folder") return "Waits: the Mac can't check the folder of the bot. It tries again by itself";
  if (message.wait === "database") return "Waits: the Mac can't read the app's database. It tries again by itself";
  if (message.state === "waiting") return message.room ? "Waiting for the app" : "Waiting for the bot";
  if (message.received) return "Received by the Mac";
  return page.connected ? "Sending to the Mac" : "Waiting for the connection";
}

function sendAgain(message) {
  const kept = readKept().filter((candidate) => candidate.id !== message.id);
  const replaced = ["failed", "unsent"].includes(message.state) ? message.id : message.replaces;
  const replaces = replaced ? { replaces: replaced } : {};
  keep([...kept, { id: newId(), ...target(), text: message.text, time: new Date().toISOString(), ...replaces }]);
  draw();
  deliver();
}

async function removeMessage(message) {
  try {
    if (message.state) await post("/api/messages/remove", { id: message.id });
    if (message.problem && message.replaces) await post("/api/messages/remove", { id: message.replaces });
    keep(readKept().filter((candidate) => candidate.id !== message.id));
    [message.id, message.problem && message.replaces].filter(Boolean).forEach((id) => page.removed.add(id));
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

function bubbleWithQuote({ text, quote }) {
  const bubble = made("div", "bubble");
  const quoted = made("div", "quote");
  quoted.append(made("strong", "", quote.author), made("span", "", quote.text));
  bubble.append(quoted, appendNames(made("span"), text));
  return bubble;
}

function myMessage(item) {
  const own = made("div", "mine");
  own.append(item.quote ? bubbleWithQuote(item) : appendNames(made("div", "bubble"), item.text), timeOf(item));
  if (!["pending", "lost"].includes(item.kind)) return own;
  const failed = ["failed", "unsent"].includes(item.state) || Boolean(item.problem);
  own.append(made("span", `sending${failed ? " failed" : ""}`, sendingLabel(item)));
  if (!failed) return own;
  const choices = made("div", "choices");
  if (item.kind === "pending") choices.append(smallButton("Send again", () => sendAgain(item)));
  choices.append(smallButton("Remove", () => removeMessage(item)));
  own.append(choices);
  return own;
}

function stepsLine(item) {
  const more = item.count > 1 ? ` and ${item.count - 1} more ${item.count === 2 ? "step" : "steps"}` : "";
  return made("div", `steps${item.failed ? " failed" : ""}`, `${item.title}${more}${item.failed ? " (failed)" : ""}`);
}

function itemsOf(conversation) {
  const outgoing = (conversation?.outgoing ?? []).filter((message) => !page.removed.has(message.id));
  const known = new Set(outgoing.map((message) => message.id));
  const own = readKept().filter((message) => isMine(message) && !known.has(message.id));
  const links = new Map(readKept().map((message) => [message.id, message.replaces]));
  const all = [...outgoing, ...own];
  const ids = new Set(all.map((message) => message.id));
  const newestOf = (message) => {
    const next = all.find((candidate) => links.get(candidate.id) === message.id);
    return next ? newestOf(next) : message;
  };
  return [...(conversation?.items ?? []), ...all.filter((message) => !ids.has(links.get(message.id))).map(newestOf).map((message) => ({ ...message, kind: "pending" }))];
}

function namedReply(item) {
  const reply = made("div", "from");
  const heading = made("div", "line");
  heading.append(made("span", "sender", item.sender), timeOf(item));
  reply.append(heading, formatted(item.text), ...(item.ignored ?? []).map((line) => made("div", "steps", line)));
  return reply;
}

function timedReply(item) {
  const reply = formatted(item.text);
  reply.append(timeOf(item));
  return reply;
}

const isGone = (kind, name) => Boolean(page.data?.state) && !page.data.state[`${kind}s`].some((talk) => talk.name === name);

function lostMessages(kind, name) {
  return readKept().filter((message) => message[kind] === name).map((message) => ({ ...message, kind: "lost", ...(message.received ? { state: "failed" } : { problem: message.problem ?? `no_${kind}` }) }));
}

function lostRows(kind) {
  const names = [...new Set(readKept().map((message) => message[kind]).filter((name) => name && isGone(kind, name)))];
  return names.map((name) => talkRow(kind, { name, last: null }, made("div", "status needs", `This ${kind} no longer exists. It has a message of yours`)));
}

function drawGone(kind, name) {
  const list = made("div", "conversation");
  list.append(made("p", "empty", `This ${kind} no longer exists`), ...lostMessages(kind, name).map(myMessage));
  return [list];
}

function drawConversation(talk) {
  const items = itemsOf(page.data.view);
  const list = made("div", "conversation");
  if (!page.data.view) list.append(made("p", "empty", page.data.stopped ? "The conversation can't be read now." : "Loading the conversation"));
  if (page.data.view && !items.length) list.append(made("p", "empty", "No conversation yet"));
  if (page.data.view?.older) list.append(made("p", "when", "Older messages are on the Mac"));
  items.forEach((item, index) => {
    const previous = items[index - 1];
    if (!previous || !isSameDay(item.time, previous.time)) list.append(made("span", "when", dayOf(item.time)));
    const views = { reply: () => (item.sender ? namedReply(item) : timedReply(item)), steps: () => stepsLine(item) };
    list.append((views[item.kind] ?? (() => myMessage(item)))());
  });
  if (talk.status === "working") list.append(made("div", "steps", talk.action ?? "Working"));
  (page.data.view?.activity ?? []).forEach(({ text, alert }) => list.append(made("div", `steps${alert ? " failed" : ""}`, text)));
  const question = openQuestion();
  list.append(...(question ? [questionCard(question)] : []), ...answerNotice());
  return list;
}

function unavailableReason(bot) {
  if (page.data.stopped) return "You can write again when Herdr shows the bots layout.";
  if (bot.can_write) return "";
  if (page.open.kind === "room") return "This room has no bots.";
  if (bot.status === "offline") return `${titleOf(bot)} is offline. Start it on the Mac.`;
  if (bot.status === "unknown") return `Say on the Mac if ${titleOf(bot)} is the same bot or a new one.`;
  if (openQuestion()) return freeOption() < 0 ? "Choose an answer above." : "";
  return `${titleOf(bot)} is waiting for a permission or an answer. Give it on the Mac.`;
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
  page.drafts = {};
  localStorage.setItem(draftsKey, "{}");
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
    element("tabs").hidden = true;
    return;
  }
  const { kind, name } = page.open;
  const talk = openTalk();
  const content = element("content");
  const follows = content.scrollHeight - content.scrollTop - content.clientHeight < 80 || page.scrolls;
  const position = content.scrollTop;
  show("warning", warning());
  element("back").hidden = !parents[kind];
  element("tabs").hidden = Boolean(parents[kind]);
  element("tabs").replaceChildren(...Object.entries(tabs).map(([id, label]) => tab(`tab-${id}`, label, null, id === kind, () => go(id))));
  element("title").textContent = tabs[kind] ?? (kind === "card" ? "Card" : titleOf(openTalk() ?? { name }));
  show("subtitle", talk ? (kind === "room" ? talk.members.map(titleIn(talk)).join(", ") : statusOf(talk)) : "");
  const appears = element("composer").hidden && talk;
  element("composer").hidden = !talk;
  if (appears) resize();
  if (!page.data) return;
  if (isTalk() && talk) {
    const reason = unavailableReason(talk);
    show("unavailable", reason);
    element("message").disabled = Boolean(reason);
    element("message").placeholder = kind === "room" ? "Message, or @name" : !openQuestion() ? "Message" : freeOption() < 0 ? "" : "Or type another answer";
    element("send").disabled = Boolean(reason) || (kind === "bot" && isAnswering()) || !element("message").value.trim();
    content.replaceChildren(drawConversation(talk));
    content.scrollTop = follows ? content.scrollHeight : position;
    page.scrolls = !page.data.view;
    drawMentions();
    return;
  }
  const { bots, rooms } = page.data.state ?? { bots: [], rooms: [] };
  const views = {
    bots: () => (bots.length || lostRows("bot").length ? [...lostRows("bot"), ...bots.map(botRow)] : [made("p", "empty", "No bots yet")]),
    rooms: () => (rooms.length || lostRows("room").length ? [...lostRows("room"), ...rooms.map(roomRow)] : [made("p", "empty", "No rooms yet. Make one on the Mac.")]),
    board: drawBoard,
    card: drawCard,
    bot: () => drawGone("bot", name),
    room: () => drawGone("room", name),
  };
  content.replaceChildren(...views[kind]());
  content.scrollTop = page.restore ?? position;
  if (kind !== "board" || page.data.view) page.restore = null;
}

function drawMentions() {
  const field = element("message");
  const mention = page.open.kind === "room" && document.activeElement === field ? activeMention(field.value, field.selectionStart) : null;
  const options = mention ? mentionOptions(mention.query, openTalk()?.members ?? [], titleIn(openTalk())) : [];
  element("mentions").hidden = !options.length;
  element("mentions").replaceChildren(...options.map((option) => {
    const button = made("button", "mention", `@${option.shown}`);
    button.type = "button";
    if (option.wholeRoom) button.append(made("span", "count", "everyone in the room"));
    button.addEventListener("pointerdown", (event) => event.preventDefault());
    button.addEventListener("click", () => choose(option.shown));
    return button;
  }));
}

function choose(name) {
  const field = element("message");
  const mention = activeMention(field.value, field.selectionStart);
  if (!mention) return;
  const { range, text } = mentionReplacement(mention, field.selectionStart, name, field.value);
  field.focus();
  field.setRangeText(text, range.start, range.end, "end");
  field.dispatchEvent(new Event("input"));
}

function drawWhenFree() {
  page.late = page.touching;
  if (!page.touching) draw();
}

function endTouch() {
  setTimeout(() => {
    page.touching = false;
    if (page.late) drawWhenFree();
  }, 100);
}

async function refresh() {
  if (page.polling || document.hidden || !page.paired) return;
  page.polling = true;
  const key = keyOf(page.open);
  try {
    const kept = readKept().map((message) => message.id);
    const query = new URLSearchParams({ open: key, version: page.version, pending: kept.join(",") });
    const { status, body, version } = await ask(`/api/state?${query}`);
    const changed = !page.connected || status !== 204;
    page.connected = true;
    if (status === 401 || status === 403) page.paired = false;
    if (status === 200 && key === keyOf(page.open)) {
      page.data = body;
      page.version = version;
      keep(readKept().filter((message) => !body.done.includes(message.id)));
    }
    if (settleAnswers() || changed) drawWhenFree();
  } catch {
    page.connected = false;
    drawWhenFree();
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
    const { status, body } = await post("/api/messages", { id: message.id, bot: message.bot, room: message.room, text: message.text, replaces: message.replaces });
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
  drawWhenFree();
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
  page.positions[keyOf(page.open) || page.open.kind] = element("content").scrollTop;
  page.open = readAddress();
  page.answers = Object.fromEntries(Object.entries(page.answers).filter(([, { id }]) => id));
  page.restore = parents[page.open.kind] ? null : page.positions[keyOf(page.open) || page.open.kind] ?? null;
  page.version = "";
  page.scrolls = isTalk();
  if (page.data) page.data = { ...page.data, view: null };
  element("message").value = page.drafts[keyOf(page.open)] ?? "";
  element("content").scrollTop = 0;
  draw();
  resize();
  refresh();
}

element("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = element("message").value.trim();
  if (!text || element("send").disabled) return;
  const free = freeOption();
  if (free < 0) keep([...readKept(), { id: newId(), ...target(), text, time: new Date().toISOString() }]);
  element("message").value = "";
  keepDraft("");
  page.scrolls = true;
  resize();
  drawMentions();
  if (free >= 0) return giveAnswer(free, text);
  draw();
  deliver();
});

element("message").addEventListener("input", () => {
  element("send").disabled = !element("message").value.trim() || (page.open.kind === "bot" && isAnswering());
  keepDraft(element("message").value);
  resize();
  drawMentions();
});

["click", "keyup"].forEach((name) => element("message").addEventListener(name, drawMentions));
element("message").addEventListener("blur", () => setTimeout(drawMentions, 200));
window.addEventListener("pointerdown", () => {
  page.touching = true;
});
["pointerup", "pointercancel"].forEach((name) => window.addEventListener(name, endTouch));

element("back").addEventListener("click", () => {
  go(parents[page.open.kind] ?? "bots");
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
