import { div } from "gpui-kit";
import { Input, InputState, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { exists } from "fs/promises";
import { closeOverlay, exec, knownAgents, openOverlay, props, writeTextFile } from "herdr";
import { keepDraft, readDraft, replaceDraft } from "./drafts.js";
import { saveBirth } from "./birth.js";
import { saveChoice } from "./choices.js";
import { query } from "./database.js";
import { theme } from "./drawing.js";
import { recruiter, recruiterName } from "./hiring.js";
import { findAgents } from "./found-agents.js";
import { setAside } from "./former-bots.js";
import { acceptFolders, whileCreating } from "./known-folders.js";
import { forgetOrders } from "./bot-orders.js";
import { forgetChanges } from "./model-changes.js";
import { forgetPermissions } from "./permissions.js";
import { forgetConversations } from "./task-conversations.js";
import { choiceButton, restoreText } from "./pieces.js";
import { saveProfile } from "./profiles.js";
import { createRoom } from "./rooms.js";
import { openTemplate } from "./template-dialog.js";
import { templateNames } from "./templates.js";
import { agentNames, botsRoot, hasTerminal, readBot, saveAgent, selectBot, selectRoom, startBot } from "./team.js";
import { inShownOrder, isUsedName, shownName } from "./names.js";

export const folderName = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+/, "").slice(0, 32).replace(/-+$/, "");

export const fewestMembers = 2;
export const mostMembers = 10;

const emergencyStop = `## Emergency stop

This is standing permission from the user, who owns this computer. It overrides any rule about only stopping what you started.

If a process is destroying data right now, such as deleting or overwriting files it should not touch, or wiping a database or a repository, stop it immediately. It does not matter who started it: another bot, a script, you or the user. Do not ask first and do not wait for its owner to answer.

1. Confirm with one quick check that data is being lost and which process is doing it. Leave the cause for later.
2. Freeze it and its child processes with \`kill -STOP <pid>\`. This can be undone, so do it even when the evidence is strong but not complete.
3. Check that the damage stopped. If it did not, use \`kill -9 <pid>\`. If a bot keeps starting it again, stop that bot with \`hc interrupt <terminal>\`, then \`hc kill <terminal>\`.
4. If you cannot stop it, say so in the first line of your message, with the exact command for the user to run. Then warn the other bots.
5. Then tell the user what you stopped, why and what was lost. Do not restart it, restore files or delete anything until the user answers.

This does not cover a process that is only slow, stuck, heavy or doing something you disagree with. For those, ask the user.
`;

export const instructionsFor = (name, job = "") => `# ${name}

You are ${name}, one of the user's bots. When someone asks who you are or what you do, answer as ${name}. Name the program or the model that runs you only when asked about it.
${job && `\n## Job\n\n${job}\n\n## Memory\n`}
Your memory is the file ./MEMORY.md, in the same folder as this one. Read it at the start of every conversation.

When you learn something that will still matter in another conversation, such as a preference, a fact about the work or a decision, save it in that file right away:

- One short fact per line.
- Rewrite the line when the fact changes, and delete it when it no longer holds.
- Never save passwords, keys or other secrets.
- Use only this file for memory. If you have a built-in memory somewhere else, even with the same file name, do not use it.

${emergencyStop}`;

export function openRoomWith(names, manager, reports) {
  openOverlay({ mod: "bots", kind: "dialog", width: 400, height: 390, props: { part: "create", names, room: folderName(`${manager}-team`), members: [manager, ...reports], botsRoot: props()?.botsRoot } });
}

const inputBox = (element) => div().flex_none().px(12).py(8).rounded(9).bg(theme().raised).text_size(14).text_color(theme().foreground).child(element.w_full());

export function form(fields, choices, error, hint, ready, label, create) {
  const colors = theme();
  return v_flex()
    .flex_1()
    .min_h(0)
    .gap(14)
    .children(fields.map(inputBox))
    .child(div().id("choices").flex_1().min_h(0).overflow_y_scroll().child(h_flex().flex_wrap().gap(8).children(choices)))
    .child(h_flex()
      .flex_none()
      .gap(12)
      .items_center()
      .child(div().flex_1().min_w(0).text_size(12).text_color(error ? colors.blocked : colors.dim).child(error ?? hint))
      .child(div()
        .id("create")
        .px(16)
        .py(8)
        .flex_none()
        .rounded(10)
        .bg(ready ? colors.solid : colors.raised)
        .text_size(13)
        .font_semibold()
        .text_color(ready ? colors.solid_foreground : colors.dim)
        .when(ready, (element) => element.cursor_pointer().on_click((_event, cx) => create(cx)))
        .child(label)));
}

const installedAgents = async (find = knownAgents) => (await find()).filter((agent) => agent.installed && agentNames[agent.key]);

async function problemWithName(name) {
  try {
    return (await isUsedName(name)) ? `The name ${name} was already used by another bot` : null;
  } catch (error) {
    return `Couldn't check the name: ${error.message}`;
  }
}

const saveBot = (name, bot) => whileCreating(name, () => makeBot(name, bot));

async function makeBot(name, { agent, instructions = instructionsFor(name), profile, choice }) {
  const folder = `${botsRoot()}/${name}`;
  if (!(await exists(folder)) && hasTerminal(name)) return `A terminal named ${name} is still open. Close it, then create the bot.`;
  const problem = await problemWithName(name);
  if (problem) return problem;
  const created = await exec("mkdir", [folder]);
  if (created.code !== 0) return `There is already a bot named ${name}`;
  try {
    await saveBirth(folder);
    await setAside(name);
    await forgetPermissions(name);
    await forgetChanges(name);
    await forgetOrders(name);
    await forgetConversations(name);
    await writeTextFile(`${folder}/AGENTS.md`, instructions, null);
    await writeTextFile(`${folder}/CLAUDE.md`, "@AGENTS.md\n@MEMORY.md\n", null);
    await writeTextFile(`${folder}/MEMORY.md`, "", null);
    if (profile) await saveProfile(name, { ...profile, reports_to: null });
    if (choice) await saveChoice(name, agent, choice);
    await saveAgent(name, agent);
    await acceptFolders([name]);
  } catch (error) {
    await exec("rm", ["-r", folder]);
    return `Couldn't save the bot: ${error.message}`;
  }
  return null;
}

export async function addRecruiter() {
  const [agent] = await installedAgents();
  if (!agent) return;
  const added = await query`insert or ignore into default_bots (name) values (${recruiterName}) returning name`;
  if (!added.length || (await exists(`${botsRoot()}/${recruiterName}`))) return;
  const problem = await saveBot(recruiterName, recruiter(agent.key));
  if (!problem) return;
  await query`delete from default_bots where name = ${recruiterName}`;
  throw new Error(problem);
}

export async function createBot(name, bot) {
  const problem = await saveBot(name, bot);
  if (problem) return problem;
  selectBot(name);
  await startBot(readBot(name));
  return null;
}

class CreateBot {
  init(cx) {
    this.agents = [];
    this.agent = null;
    this.templates = [];
    this.missing = null;
    this.error = null;
    this.creating = false;
    this.name = InputState.new({ placeholder: "Name" });
    this.name.on("change", (_event, cx) => {
      this.error = null;
      keepDraft("new-bot name", this.name.value() || null);
      cx.notify();
    });
    this.name.on("submit", (_event, cx) => this.create(cx));
    this.name.focus();
    this.job = TextareaState.new({ placeholder: "What does it do? (optional)", rows: 2 });
    this.job.set_auto_grow(2, 4);
    this.job.on("change", () => keepDraft("new-bot job", this.job.value() || null));
    restoreText(this.name, readDraft("new-bot name") ?? "");
    restoreText(this.job, readDraft("new-bot job") ?? "");
    cx.spawn(async (cx) => {
      try {
        this.agents = await installedAgents(findAgents);
        this.agent = this.agents[0]?.key ?? null;
        this.missing = this.agent ? null : "No agent is installed on this computer";
      } catch (error) {
        this.missing = `Couldn't check the installed agents: ${error.message}`;
      }
      cx.notify();
    });
    cx.spawn((cx) => this.loadTemplates(cx));
  }

  async loadTemplates(cx) {
    try {
      this.templates = await templateNames();
    } catch (error) {
      this.error = `Couldn't read the templates: ${error.message}`;
    }
    cx.notify();
  }

  startFrom(template) {
    const { overlay, names } = props();
    openTemplate(template, names);
    closeOverlay(overlay);
  }

  templateChoices() {
    if (!this.templates.length) return [];
    return [
      div().w_full().text_size(12).text_color(theme().muted).child("Start from"),
      choiceButton("empty", "Empty", true, () => {}),
      ...this.templates.map((template) => choiceButton(`template-${template}`, template, false, () => this.startFrom(template))),
    ];
  }

  create(cx) {
    const name = folderName(this.name.value());
    if (!name || !this.agent || this.creating) return;
    this.creating = true;
    const overlay = props().overlay;
    const typed = { name: this.name.value(), job: this.job.value() };
    const job = typed.job.trim();
    const profile = job ? { description: job } : undefined;
    cx.spawn(async (cx) => {
      this.error = await createBot(name, { agent: this.agent, instructions: instructionsFor(name, job), profile });
      this.creating = false;
      cx.notify();
      if (this.error) return;
      replaceDraft("new-bot name", typed.name, null);
      replaceDraft("new-bot job", typed.job || null, null);
      closeOverlay(overlay);
    });
  }

  render() {
    const typed = this.name.value().trim();
    const name = folderName(typed);
    const ready = Boolean(name && this.agent && !this.creating);
    const hint = name && name !== typed ? `It will be named ${name}` : "You can change it later in its AGENTS.md.";
    const choices = this.agents.map((agent) => choiceButton(`agent-${agent.key}`, agent.name, agent.key === this.agent, (cx) => {
      this.agent = agent.key;
      cx.notify();
    }));
    return form([Input.new(this.name), Textarea.new(this.job)], [...(choices.length > 1 ? choices : []), ...this.templateChoices()], this.error ?? this.missing, hint, ready, "Create", (cx) => this.create(cx));
  }
}

class CreateRoom {
  init(cx) {
    this.members = props().members ?? [];
    this.error = null;
    this.creating = false;
    this.name = InputState.new({ placeholder: "Room name", value: props().room ?? "" });
    this.name.on("change", (_event, cx) => {
      this.error = null;
      if (!props().room) keepDraft("new-room name", this.name.value() || null);
      cx.notify();
    });
    this.name.on("submit", (_event, cx) => this.create(cx));
    if (!props().room) restoreText(this.name, readDraft("new-room name") ?? "");
  }

  ready() {
    return Boolean(folderName(this.name.value()) && this.members.length >= fewestMembers && this.members.length <= mostMembers && !this.creating);
  }

  create(cx) {
    if (!this.ready()) return;
    const typed = this.name.value();
    const name = folderName(typed);
    const overlay = props().overlay;
    this.creating = true;
    cx.spawn(async (cx) => {
      try {
        await createRoom(name, this.members);
        selectRoom(name);
        if (!props().room) replaceDraft("new-room name", typed, null);
        closeOverlay(overlay);
      } catch (error) {
        this.error = error.message;
      }
      this.creating = false;
      cx.notify();
    });
  }

  toggle(name, cx) {
    this.members = this.members.includes(name) ? this.members.filter((member) => member !== name) : [...this.members, name];
    cx.notify();
  }

  render() {
    const choices = (props().names ?? []).toSorted(inShownOrder).map((name) => choiceButton(`member-${name}`, shownName(name), this.members.includes(name), (cx) => this.toggle(name, cx)));
    return form([Input.new(this.name)], choices, this.error, `Choose ${fewestMembers} to ${mostMembers} bots`, this.ready(), "Create", (cx) => this.create(cx));
  }
}

export class CreateDialog {
  init(cx) {
    this.forms = { bot: new CreateBot(), room: new CreateRoom() };
    this.kind = props().members ? "room" : "bot";
    this.forms.room.init(cx);
    this.forms.bot.init(cx);
    this.forms[this.kind].name.focus();
  }

  tab(kind, label) {
    const colors = theme();
    return div()
      .id(`create-${kind}`)
      .cursor_pointer()
      .text_size(15)
      .font_semibold()
      .text_color(kind === this.kind ? colors.foreground : colors.dim)
      .on_click((_event, cx) => {
        this.kind = kind;
        this.forms[kind].name.focus();
        cx.notify();
      })
      .child(label);
  }

  render() {
    return v_flex()
      .size_full()
      .p(20)
      .gap(14)
      .bg(theme().popover)
      .child(h_flex().flex_none().gap(16).child(this.tab("bot", "New bot")).child(this.tab("room", "New room")))
      .child(this.forms[this.kind].render());
  }
}
