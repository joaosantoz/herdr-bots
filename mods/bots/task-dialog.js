import { div } from "gpui-kit";
import { Input, InputState, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, props, shared } from "herdr";
import { actionButton, actionsFor, isGone, noteFor, shortened, stateLabel } from "./board.js";
import { revealTask } from "./board-filter.js";
import { approvalOf, describeApproval } from "./card-approval.js";
import { cardFields, marksOf } from "./card-fields.js";
import { withKey } from "./card-keys.js";
import { labelFrom } from "./categories.js";
import { directReports } from "./delegations.js";
import { keepDraft, readDraft, replaceDraft, saveDraft } from "./drafts.js";
import { theme } from "./drawing.js";
import { epicOverview } from "./epic-overview.js";
import { choiceButton, markdown, messageField, restoreText, roundButton, solidButton, submittedText } from "./pieces.js";
import { skillChoices } from "./skill-choices.js";
import { readSkills, skillProblem } from "./skills.js";
import { checkedFolder } from "./task-check.js";
import { runningNote, subagentsSection } from "./subagents-view.js";
import { readSubagents, subagentsOf } from "./subagents.js";
import { readHistory } from "./task-history.js";
import { historySection } from "./task-history-view.js";
import { approveTask, changeTask, columnOf, createTask, deleteTask, isWithBot, readProjects, readTask, readTasks, startTask, takeBackApproval, tasksVersion } from "./tasks.js";
import { agentNames, readBot, selectedBot } from "./team.js";
import { inShownOrder, shownName } from "./names.js";

const kinds = [{ id: "task", label: "Task" }, { id: "epic", label: "Epic" }];
const longestTeam = 160;
const tallestReason = 120;

const botNames = () => Object.keys(shared("bots.agents") ?? {}).sort(inShownOrder);

const textFields = ["title", "details", "done_when"];
const checkFields = ["check_command", "check_folder"];
const emptyCard = { title: "", details: "", done_when: "", skill: "", project: "", priority: "", type: "", check_command: "", check_folder: "" };

export class TaskDialog {
  init(cx) {
    this.id = props()?.task ?? null;
    this.task = null;
    this.tasks = [];
    this.loaded = {};
    this.history = [];
    this.showsHistory = false;
    this.version = null;
    this.isEpic = false;
    this.subagents = { version: null, items: [], error: null };
    this.names = botNames();
    this.bot = this.names.includes(selectedBot()) ? selectedBot() : this.names[0] ?? null;
    this.skill = "";
    this.fields = { priority: "", type: "" };
    this.projects = [];
    this.skills = null;
    this.editing = this.id === null;
    this.error = null;
    this.confirming = false;
    this.discarding = false;
    this.isRestored = false;
    this.before = {};
    this.notice = "";
    this.saving = false;
    this.title = InputState.new({ placeholder: "Title" });
    this.details = TextareaState.new({ placeholder: "Details (optional)", rows: 4 });
    this.condition = TextareaState.new({ placeholder: "How to check that it is finished (optional)", rows: 1 });
    this.condition.set_auto_grow(1, 3);
    this.command = InputState.new({ placeholder: "Command the app runs when the bot says done (optional)" });
    this.folder = InputState.new({ placeholder: "Folder where it runs, such as ~/code/app" });
    this.project = InputState.new({ placeholder: "Write a new project (optional)" });
    this.comment = TextareaState.new({ placeholder: "Answer, or say what should change", rows: 1 });
    this.comment.set_auto_grow(1, 4);
    [this.title, this.details, this.condition, this.command, this.folder, this.project, this.comment].forEach((field) => field.on("change", (_event, cx) => this.edited(cx)));
    [this.title, this.project].forEach((field) => field.on("submit", (_event, cx) => this.save(cx)));
    cx.spawn((cx) => this.loadProjects(cx));
    this.comment.on("submit", (event, cx) => {
      if (!event.shift) this.sendBack(submittedText(this.comment), cx);
    });
    cx.timer.every(60000, (cx) => {
      if (this.subagents.items.length) cx.notify();
    });
    if (this.editing) {
      this.restore();
      this.title.focus();
      this.loadSkills(cx);
      return;
    }
    cx.spawn((cx) => this.load(cx));
  }

  async read() {
    const version = tasksVersion();
    this.version = version;
    const [task, tasks, history] = await Promise.all([readTask(this.id), readTasks(), readHistory(this.id)]);
    if (this.version !== version) return;
    this.task = task;
    this.tasks = tasks;
    this.history = history;
    this.isEpic = Boolean(this.card()?.is_epic);
  }

  async loadProjects(cx) {
    try {
      this.projects = await readProjects();
    } catch (error) {
      this.error = `Couldn't read the projects: ${error.message}`;
    }
    cx.notify();
  }

  card() {
    return this.tasks.find((candidate) => candidate.id === this.id);
  }

  followTask(cx) {
    if (!this.task || this.saving || this.version === tasksVersion()) return;
    cx.spawn(async (cx) => {
      try {
        await this.read();
      } catch (error) {
        this.error = error.message;
      }
      cx.notify();
    });
  }

  followSubagents(cx) {
    if (!this.task) return;
    const version = `${tasksVersion()} ${JSON.stringify(subagentsOf(this.task.bot))}`;
    if (this.subagents.version === version) return;
    this.subagents = { ...this.subagents, version };
    cx.spawn(async (cx) => {
      const result = await readSubagents(this.id).then((items) => ({ items, error: null }), (error) => ({ items: [], error: `Couldn't read the subagents: ${error.message}` }));
      if (this.subagents.version !== version) return;
      this.subagents = { version, ...result };
      cx.notify();
    });
  }

  async load(cx) {
    try {
      await this.read();
      const { task } = this;
      this.names = [...new Set([...this.names, task.bot])];
      this.editing = this.opensForm();
      this.fill(task);
      this.loaded = this.values();
      this.restore();
      if (!this.editing && this.hasAnswer()) this.comment.focus();
      this.loadSkills(cx);
      this.followSubagents(cx);
    } catch (error) {
      this.error = error.message;
    }
    cx.notify();
  }

  opensForm() {
    return this.id === null || props()?.edit === true;
  }

  fill(values, write = (state, text) => state.set_value(text)) {
    const fields = { title: this.title, details: this.details, done_when: this.condition, check_command: this.command, check_folder: this.folder, project: this.project };
    Object.entries(fields).filter(([field]) => field in values).forEach(([field, state]) => write(state, values[field]));
    this.bot = values.bot ?? this.bot;
    this.skill = values.skill ?? this.skill;
    this.fields = Object.fromEntries(cardFields.map(({ field }) => [field, values[field] ?? this.fields[field]]));
  }

  draftKey() {
    return `card ${this.id ?? "new"}`;
  }

  restore() {
    const draft = readDraft(this.draftKey());
    if (draft) this.bringBack(draft);
    this.isRestored = true;
    if (draft) keepDraft(this.draftKey(), this.unsaved());
  }

  bringBack({ changes, before, comment, isEpic }) {
    this.fill(changes, restoreText);
    restoreText(this.comment, comment);
    this.before = before;
    if (!Object.keys(this.unsaved()?.changes ?? {}).length) return;
    if (this.id === null) this.isEpic = isEpic;
    if (!this.task || !isWithBot(this.task)) this.editing = true;
    const hasChanged = Object.entries(before).some(([field, value]) => value !== this.loaded[field]);
    this.notice = `The text you didn't save is back.${hasChanged ? " The card changed meanwhile." : ""}`;
  }

  unsaved() {
    const changes = this.changed(this.values());
    const isWritten = this.id !== null || [...textFields, "check_command"].some((field) => changes[field]);
    return this.draftOf(isWritten ? changes : {}, this.comment.value());
  }

  draftOf(changes, comment) {
    const fields = Object.keys(changes);
    if (!fields.length && !comment) return null;
    const known = { ...this.loaded, ...this.before };
    const before = Object.fromEntries(fields.filter((field) => field in known).map((field) => [field, known[field]]));
    return { changes, before, comment, isEpic: this.isEpic };
  }

  discard(cx) {
    if (!this.discarding) {
      this.discarding = true;
      cx.notify();
      return;
    }
    this.fill(this.id === null ? { ...emptyCard, bot: this.bot } : this.loaded);
    this.comment.set_value("");
    this.notice = "";
    this.before = {};
    this.editing = this.opensForm();
    saveDraft(this.draftKey(), null);
    this.loadSkills(cx);
    this.edited(cx);
  }

  hasAnswer() {
    return this.task.state === "done" || Boolean(this.task.unfinished_answer);
  }

  loadSkills(cx) {
    const name = this.bot;
    this.skills = null;
    if (!name || checking()) return;
    cx.spawn(async (cx) => {
      const skills = await readSkills(readBot(name));
      if (this.bot !== name) return;
      this.skills = skills;
      cx.notify();
    });
  }

  skillProblem() {
    return this.skills && skillProblem(readBot(this.bot).agent, this.skill, this.skills);
  }

  edited(cx) {
    this.error = null;
    this.confirming = false;
    this.discarding = false;
    if (this.isRestored) keepDraft(this.draftKey(), this.unsaved());
    cx.notify();
  }

  finish(change, remaining, cx) {
    if (this.saving) return;
    const overlay = props().overlay;
    const key = this.draftKey();
    this.saving = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        saveDraft(key, remaining);
        await change();
        replaceDraft(key, this.unsaved(), remaining);
        closeOverlay(overlay);
      } catch (error) {
        replaceDraft(key, remaining, this.unsaved());
        this.error = error.message;
      }
      this.saving = false;
      cx.notify();
    });
  }

  ready() {
    const loaded = this.id === null || (this.task && !isWithBot(this.task));
    const skillReady = !this.skill || (this.skills && !this.skillProblem());
    return Boolean(loaded && skillReady && this.title.value().trim() && this.bot && !this.saving);
  }

  save(cx) {
    if (!this.ready()) return;
    const values = this.values();
    this.finish(async () => {
      const task = this.changed({ ...values, ...(await this.check(values)), project: await this.settledProject(values) });
      if (this.id === null) await this.create(task);
      if (this.id !== null && Object.keys(task).length) await changeTask(this.id, task);
    }, this.draftOf({}, this.comment.value()), cx);
  }

  values() {
    const command = this.command.value().trim();
    return {
      title: this.title.value().replace(/\s+/g, " ").trim(),
      details: this.details.value().trim(),
      done_when: this.condition.value().trim(),
      bot: this.bot,
      skill: this.skill,
      project: this.project.value().trim(),
      ...this.fields,
      check_command: command,
      check_folder: command && this.folder.value().trim(),
    };
  }

  async settledProject({ project }) {
    return project === (this.loaded.project ?? "") ? project : labelFrom(project, await readProjects(this.id), "project");
  }

  async check({ check_command, check_folder }) {
    const isChanged = check_command !== this.loaded.check_command || check_folder !== this.loaded.check_folder;
    return check_command && isChanged ? { check_folder: await checkedFolder(check_folder) } : {};
  }

  changed(values) {
    const isChanged = (field) => values[field] !== this.loaded[field];
    const isCheckChanged = checkFields.some(isChanged);
    return Object.fromEntries(Object.entries(values).filter(([field]) => (checkFields.includes(field) ? isCheckChanged : isChanged(field))));
  }

  async create(task) {
    await createTask({ ...task, is_epic: this.isEpic });
    if (!this.isEpic) revealTask(task);
  }

  chooseKind(kind, cx) {
    this.isEpic = kind === "epic";
    this.skill = "";
    this.project.set_value("");
    this.fields = { priority: "", type: "" };
    this.edited(cx);
  }

  sendBack(comment, cx) {
    if (!comment) return;
    this.finish(async () => {
      if (!(await startTask(this.id, this.task.state, comment))) throw new Error("This task changed meanwhile");
    }, this.draftOf(this.changed(this.values()), ""), cx);
  }

  remove(cx) {
    if (this.confirming) {
      this.finish(() => deleteTask(this.id), null, cx);
      return;
    }
    this.confirming = true;
    cx.notify();
  }

  refill() {
    const typed = this.changed(this.values());
    const saved = Object.keys(emptyCard).concat("bot").filter((field) => field in this.task && !(field in typed));
    this.fill(Object.fromEntries(saved.map((field) => [field, this.task[field]])));
    const filled = this.values();
    this.loaded = { ...this.loaded, ...Object.fromEntries(saved.map((field) => [field, filled[field]])) };
  }

  edit(cx) {
    if (!this.editing && this.task) {
      this.refill();
      this.loadSkills(cx);
    }
    this.editing = true;
    this.edited(cx);
  }

  textButton(id, label, alert, press) {
    const colors = theme();
    return div()
      .id(id)
      .flex_none()
      .role("button")
      .cursor_pointer()
      .text_size(12)
      .text_color(alert ? colors.blocked : colors.muted)
      .hover((style) => style.text_color(alert ? colors.blocked : colors.foreground))
      .on_click((event, cx) => {
        if (event.click_count < 2) press(cx);
      })
      .child(label);
  }

  header(label) {
    const removable = this.task && !isWithBot(this.task);
    return h_flex()
      .flex_none()
      .gap(14)
      .items_center()
      .child(div().flex_1().min_w(0).when(this.editing, (element) => element.truncate()).text_size(15).font_semibold().text_color(theme().foreground).child(label))
      .when(this.isRestored && Boolean(this.unsaved()), (element) => element.child(this.textButton("discard-draft", this.discarding ? "Press again to discard" : "Discard changes", this.discarding, (cx) => this.discard(cx))))
      .when(!this.editing && Boolean(this.task), (element) => element.child(this.textButton("edit-task", "Edit", false, (cx) => this.edit(cx))))
      .when(Boolean(removable), (element) => element.child(this.textButton("delete-task", this.confirming ? "Press again to delete" : "Delete", this.confirming, (cx) => this.remove(cx))));
  }

  hint() {
    if (this.error) return this.error;
    if (this.task && isWithBot(this.task)) return `${shownName(this.task.bot)} has this ${this.isEpic ? "epic" : "task"} now. Stop it to change it.`;
    if (!this.names.length) return "Create a bot first";
    if (isGone(this.bot)) return this.reason().includes(`${shownName(this.bot)} no longer exists`) ? "Choose another bot." : `${shownName(this.bot)} no longer exists. Choose another bot.`;
    if (this.skillProblem()) return this.reason().includes(this.skillProblem()) ? "Choose another or None." : `${this.skillProblem()}. Choose another or None.`;
    return this.notice || (this.isEpic ? this.team() : "");
  }

  team() {
    const reports = directReports(this.bot).toSorted(inShownOrder);
    if (!reports.length) return `No bot reports to ${shownName(this.bot)}, so it plans tasks for itself.`;
    return shortened(`Team: ${[this.bot, ...reports].map(shownName).join(", ")}`, longestTeam);
  }

  form() {
    const colors = theme();
    const field = () => div().flex_none().px(12).py(8).rounded(9).bg(colors.raised).text_size(14).text_color(colors.foreground);
    const choices = this.names.map((name) => choiceButton(`bot-${name}`, shownName(name), name === this.bot, (cx) => {
      this.bot = name;
      this.loadSkills(cx);
      this.edited(cx);
    }));
    const kindChoices = kinds.map(({ id, label }) => choiceButton(`kind-${id}`, label, this.isEpic === (id === "epic"), (cx) => this.chooseKind(id, cx)).role("button"));
    const alert = this.error || this.skillProblem() || (this.bot && isGone(this.bot));
    const fields = v_flex()
      .id("task-fields")
      .flex_1()
      .min_h(0)
      .overflow_y_scroll()
      .gap(14)
      .when(this.id === null, (element) => element.child(h_flex().flex_none().gap(8).children(kindChoices)))
      .child(field().child(Input.new(this.title).w_full()))
      .child(field().child(Textarea.new(this.details).w_full()))
      .child(v_flex()
        .flex_none()
        .gap(8)
        .child(div().text_size(12).text_color(colors.muted).child("Done when"))
        .child(field().child(Textarea.new(this.condition).w_full())))
      .child(v_flex()
        .flex_none()
        .gap(8)
        .child(div().text_size(12).text_color(colors.muted).child("Check"))
        .child(field().child(Input.new(this.command).w_full()))
        .when(Boolean(this.command.value().trim()), (element) => element.child(field().child(Input.new(this.folder).w_full()))))
      .when(this.isEpic, (element) => element.child(div().flex_none().text_size(12).text_color(colors.muted).child("Lead")))
      .child(h_flex().id("task-bots").flex_none().flex_wrap().gap(8).children(choices))
      .children(this.isEpic ? [] : [this.projectSection()])
      .children(this.isEpic ? [] : cardFields.map((given) => this.fieldSection(given)))
      .when(Boolean(this.skills) && (!this.isEpic || Boolean(this.task?.skill)), (element) => element.child(this.skillSection()))
      .when(this.hasSubagents(), (element) => element.child(subagentsSection(this.subagents)))
      .children(this.historySections());
    return v_flex()
      .flex_1()
      .min_h(0)
      .gap(14)
      .child(fields)
      .child(h_flex()
        .flex_none()
        .gap(12)
        .items_center()
        .child(div().flex_1().min_w(0).text_size(12).text_color(alert ? colors.blocked : colors.muted).child(this.hint()))
        .child(solidButton("save-task", this.id === null ? "Create" : "Save").opacity(this.ready() ? 1 : 0.4).on_click((_event, cx) => this.save(cx))));
  }

  projectSection() {
    const current = this.project.value().trim();
    const choose = (project) => (cx) => {
      this.project.set_value(project);
      this.edited(cx);
    };
    const choices = this.projects.map((project) => choiceButton(`project-${project}`, project, project === current, choose(project)).role("button"));
    return v_flex()
      .id("task-project")
      .flex_none()
      .gap(8)
      .child(div().text_size(12).text_color(theme().muted).child("Project"))
      .child(div().px(12).py(8).rounded(9).bg(theme().raised).text_size(14).text_color(theme().foreground).child(Input.new(this.project).w_full()))
      .child(h_flex().flex_wrap().gap(8).children([choiceButton("no-project", "None", !current, choose("")).role("button"), ...choices]));
  }

  fieldSection({ field, label, choices }) {
    const buttons = [{ value: "", label: "None" }, ...choices].map((choice) => choiceButton(`${field}-${choice.value || "none"}`, choice.label, this.fields[field] === choice.value, (cx) => {
      this.fields = { ...this.fields, [field]: choice.value };
      this.edited(cx);
    }).role("button"));
    return v_flex()
      .flex_none()
      .gap(8)
      .child(div().text_size(12).text_color(theme().muted).child(label))
      .child(h_flex().id(`task-${field}`).flex_wrap().gap(8).children(buttons));
  }

  skillSection() {
    const { agent } = readBot(this.bot);
    const choices = skillChoices(this.skills, this.skill, (name, cx) => {
      this.skill = name;
      this.edited(cx);
    });
    return v_flex()
      .flex_none()
      .gap(8)
      .child(div().text_size(12).text_color(theme().muted).child(this.skills.length ? "Skill" : `Skill: none found for ${agentNames[agent] ?? agent}`))
      .when(this.skills.length > 0 || Boolean(this.skill), (element) => element.child(choices));
  }

  historySections() {
    if (!this.history.length) return [];
    return [historySection(this.history, this.showsHistory, (cx) => {
      this.showsHistory = true;
      cx.notify();
    })];
  }

  hasSubagents() {
    return this.subagents.items.length > 0 || Boolean(this.subagents.error);
  }

  answerField() {
    const comment = this.comment.value().trim();
    return div().flex_none().child(messageField(this.comment, !this.saving, roundButton("send", "Send back", Boolean(comment) && !this.saving, (cx) => this.sendBack(comment, cx))));
  }

  textSection(id, label, text) {
    return v_flex()
      .flex_none()
      .gap(6)
      .child(div().text_size(12).text_color(theme().muted).child(label))
      .child(markdown(id, text));
  }

  texts() {
    const { unfinished_answer, reply, details, done_when } = this.task;
    const answer = unfinished_answer || reply;
    const result = answer ? [this.textSection(`task-result-${this.id}`, "Result", answer)] : [];
    const request = [
      ...(details ? [this.textSection(`task-request-${this.id}`, "Details", details)] : []),
      ...(done_when ? [this.textSection(`task-condition-${this.id}`, "Done when", done_when)] : []),
    ];
    return props()?.showRequest === true ? [...request, ...result] : [...result, ...request];
  }

  state() {
    const card = this.card();
    if (!card) return [];
    const bot = readBot(card.bot);
    const column = columnOf(card, bot);
    const note = column !== "attention" && noteFor(card, bot);
    const running = card.state === "doing" && runningNote(card, bot);
    const line = [stateLabel(card, bot), shownName(card.bot), ...marksOf(card), note, running].filter(Boolean).join(" · ");
    return [div().id("task-state").flex_none().text_size(12).text_color(card.skill_problem ? theme().blocked : theme().muted).child(line)];
  }

  changeApproval(change, cx) {
    if (this.saving) return;
    this.saving = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await change();
      } catch (error) {
        this.error = error.message;
      }
      await this.read().catch((error) => {
        this.error = error.message;
      });
      this.saving = false;
      cx.notify();
    });
  }

  approval() {
    const card = this.card();
    if (!card) return [];
    const colors = theme();
    const approval = approvalOf(this.history);
    const { given, later } = approval ? describeApproval(approval) : {};
    const isOpen = card.state !== "done";
    const canApprove = isOpen && (!approval?.isOfUser || approval.changes.length > 0);
    if (!approval && !canApprove) return [];
    const approve = (cx) => this.changeApproval(() => approveTask(this.id, this.task), cx);
    return [v_flex()
      .id("task-approval")
      .flex_none()
      .gap(6)
      .text_size(12)
      .text_color(colors.muted)
      .when(Boolean(given), (element) => element.child(div().child(given ?? "")))
      .when(Boolean(later), (element) => element.child(div().text_color(colors.foreground).child(later ?? "")))
      .child(h_flex()
        .gap(14)
        .when(canApprove, (element) => element.child(this.textButton("approve-task", approval?.isOfUser ? "Approve again" : "Approve", false, approve)))
        .when(isOpen && Boolean(approval), (element) => element.child(this.textButton("take-back-approval", "Take back the approval", false, (cx) => this.changeApproval(() => takeBackApproval(this.id), cx)))))];
  }

  cardButtons() {
    const card = this.card();
    if (!card) return [];
    const actions = actionsFor(card, readBot(card.bot)).filter((action) => action.id !== "send-back");
    return actions.length ? [h_flex().flex_none().flex_wrap().gap(6).children(actions.map((action) => actionButton(this.windowAction(action))))] : [];
  }

  unsavedNotice() {
    if (!this.notice || !Object.keys(this.unsaved()?.changes ?? {}).length) return [];
    return [div().flex_none().text_size(12).text_color(theme().muted).child(`${this.notice} Press Edit to see it.`)];
  }

  result() {
    const colors = theme();
    return v_flex()
      .flex_1()
      .min_h(0)
      .gap(14)
      .children(this.state())
      .children(this.approval())
      .child(div().id("task-result").flex_1().min_h(0).overflow_y_scroll().child(v_flex().gap(16).children(this.texts()).children(this.historySections())))
      .when(this.hasSubagents(), (element) => element.child(subagentsSection(this.subagents)))
      .when(Boolean(this.error), (element) => element.child(div().flex_none().text_size(12).text_color(colors.blocked).child(this.error ?? "")))
      .children(this.unsavedNotice())
      .children(this.cardButtons())
      .when(this.hasAnswer() || Boolean(this.comment.value()), (element) => element.child(this.answerField()));
  }

  windowAction(action) {
    const { overlay } = props();
    if (["choose-bot", "choose-skill"].includes(action.id)) return { ...action, press: (cx) => this.edit(cx) };
    if (!["review-plan", "open", "open-terminal"].includes(action.id)) return action;
    return {
      ...action,
      press: async () => {
        await action.press();
        closeOverlay(overlay);
      },
    };
  }

  epic() {
    const card = this.card();
    const actions = actionsFor(card, readBot(card.bot)).filter((action) => action.id !== "send-back");
    return v_flex()
      .flex_1()
      .min_h(0)
      .gap(14)
      .child(epicOverview({
        epic: card,
        texts: this.task,
        tasks: this.tasks.filter((task) => task.epic === this.id).sort((first, second) => first.id - second.id),
        buttons: actions.map((action) => actionButton(this.windowAction(action))),
        subagents: [...(this.hasSubagents() ? [subagentsSection(this.subagents)] : []), ...this.historySections()],
      }))
      .when(Boolean(this.error), (element) => element.child(div().flex_none().text_size(12).text_color(theme().blocked).child(this.error ?? "")))
      .children(this.unsavedNotice())
      .when(this.hasAnswer() || Boolean(this.comment.value()), (element) => element.child(this.answerField()));
  }

  label() {
    const kind = this.isEpic ? "epic" : "task";
    if (this.id === null) return `New ${kind}`;
    if (this.editing) return withKey(this.task, `Edit ${kind}`);
    return this.task ? withKey(this.task, this.task.title) : "";
  }

  reason() {
    const card = this.card();
    if (!card || this.isEpic) return "";
    const bot = readBot(card.bot);
    const { unfinished_answer, problem } = this.task;
    const note = (columnOf(card, bot) === "attention" && noteFor(card, bot)) || "";
    return [note, unfinished_answer && !note.includes(problem) && problem].filter(Boolean).join("\n");
  }

  reasonSection() {
    const reason = this.reason();
    return reason ? [div().id("task-reason").flex_none().max_h(tallestReason).overflow_y_scroll().text_size(12).text_color(theme().blocked).child(reason)] : [];
  }

  body() {
    if (this.editing) return this.form();
    if (this.isEpic) return this.epic();
    if (this.task) return this.result();
    return div().text_size(12).text_color(theme().blocked).child(this.error ?? "");
  }

  render(cx) {
    this.followTask(cx);
    this.followSubagents(cx);
    return v_flex()
      .size_full()
      .p(20)
      .gap(14)
      .bg(theme().popover)
      .child(this.header(this.label()))
      .children(this.reasonSection())
      .child(this.body());
  }
}
