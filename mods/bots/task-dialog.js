import { div } from "gpui-kit";
import { Input, InputState, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, props, shared, theme } from "herdr";
import { choiceButton, markdown, messageField, roundButton, solidButton, submittedText } from "./pieces.js";
import { skillChoices } from "./skill-choices.js";
import { readSkills, skillProblem } from "./skills.js";
import { changeTask, createTask, deleteTask, isWithBot, readTask, startTask } from "./tasks.js";
import { agentNames, readBot, selectedBot } from "./team.js";

const botNames = () => Object.keys(shared("bots.agents") ?? {}).sort((first, second) => first.localeCompare(second));

export class TaskDialog {
  init(cx) {
    this.id = props()?.task ?? null;
    this.task = null;
    this.names = botNames();
    this.bot = this.names.includes(selectedBot()) ? selectedBot() : this.names[0] ?? null;
    this.skill = "";
    this.skills = null;
    this.editing = this.id === null;
    this.error = null;
    this.confirming = false;
    this.saving = false;
    this.title = InputState.new({ placeholder: "Task" });
    this.details = TextareaState.new({ placeholder: "Details (optional)", rows: 4 });
    this.condition = TextareaState.new({ placeholder: "How to check that it is finished (optional)", rows: 1 });
    this.condition.set_auto_grow(1, 3);
    this.comment = TextareaState.new({ placeholder: "Answer, or say what should change", rows: 1 });
    this.comment.set_auto_grow(1, 4);
    [this.title, this.details, this.condition, this.comment].forEach((field) => field.on("change", (_event, cx) => this.edited(cx)));
    this.title.on("submit", (_event, cx) => this.save(cx));
    this.comment.on("submit", (event, cx) => {
      if (!event.shift) this.sendBack(submittedText(this.comment), cx);
    });
    if (this.editing) {
      this.title.focus();
      this.loadSkills(cx);
      return;
    }
    cx.spawn((cx) => this.load(cx));
  }

  async load(cx) {
    try {
      const task = await readTask(this.id);
      this.task = task;
      this.bot = task.bot;
      this.skill = task.skill;
      this.names = [...new Set([...this.names, task.bot])];
      this.editing = (task.state !== "done" && !task.unfinished_answer) || props()?.showRequest === true;
      this.title.set_value(task.title);
      this.details.set_value(task.details);
      this.condition.set_value(task.done_when);
      if (!this.editing) this.comment.focus();
      this.loadSkills(cx);
    } catch (error) {
      this.error = error.message;
    }
    cx.notify();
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
    cx.notify();
  }

  finish(change, cx) {
    if (this.saving) return;
    const overlay = props().overlay;
    this.saving = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await change();
        closeOverlay(overlay);
      } catch (error) {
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
    const task = { title: this.title.value().replace(/\s+/g, " ").trim(), details: this.details.value().trim(), done_when: this.condition.value().trim(), bot: this.bot, skill: this.skill };
    this.finish(() => (this.id === null ? createTask(task) : changeTask(this.id, task)), cx);
  }

  sendBack(comment, cx) {
    if (!comment) return;
    this.finish(async () => {
      if (!(await startTask(this.id, this.task.state, comment))) throw new Error("This task changed meanwhile");
    }, cx);
  }

  remove(cx) {
    if (this.confirming) {
      this.finish(() => deleteTask(this.id), cx);
      return;
    }
    this.confirming = true;
    cx.notify();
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
      .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().text_color(theme().foreground).child(label))
      .when(!this.editing && Boolean(this.task), (element) => element.child(this.textButton("edit-task", "Edit", false, (cx) => {
        this.editing = true;
        this.edited(cx);
      })))
      .when(Boolean(removable), (element) => element.child(this.textButton("delete-task", this.confirming ? "Press again to delete" : "Delete", this.confirming, (cx) => this.remove(cx))));
  }

  hint() {
    if (this.error) return this.error;
    if (this.task && isWithBot(this.task)) return `${this.task.bot} has this task now. Stop it to change it.`;
    if (!this.names.length) return "Create a bot first";
    if (this.skillProblem()) return `${this.skillProblem()}. Choose another or None.`;
    return "";
  }

  form() {
    const colors = theme();
    const field = () => div().flex_none().px(12).py(8).rounded(9).bg(colors.raised).text_size(14).text_color(colors.foreground);
    const choices = this.names.map((name) => choiceButton(`bot-${name}`, name, name === this.bot, (cx) => {
      this.bot = name;
      this.loadSkills(cx);
      this.edited(cx);
    }));
    return v_flex()
      .flex_1()
      .min_h(0)
      .gap(14)
      .child(field().child(Input.new(this.title).w_full()))
      .child(field().child(Textarea.new(this.details).w_full()))
      .child(v_flex()
        .flex_none()
        .gap(8)
        .child(div().text_size(12).text_color(colors.muted).child("Done when"))
        .child(field().child(Textarea.new(this.condition).w_full())))
      .child(div().id("task-bots").min_h(36).overflow_y_scroll().child(h_flex().flex_wrap().gap(8).children(choices)))
      .when(Boolean(this.skills), (element) => element.child(this.skillSection()))
      .child(h_flex()
        .flex_none()
        .mt_auto()
        .gap(12)
        .items_center()
        .child(div().flex_1().min_w(0).text_size(12).text_color(this.error || this.skillProblem() ? colors.blocked : colors.muted).child(this.hint()))
        .child(solidButton("save-task", this.id === null ? "Create" : "Save").opacity(this.ready() ? 1 : 0.4).on_click((_event, cx) => this.save(cx))));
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

  result() {
    const colors = theme();
    const comment = this.comment.value().trim();
    const { unfinished_answer, reply, details, problem } = this.task;
    return v_flex()
      .flex_1()
      .min_h(0)
      .gap(14)
      .when(Boolean(unfinished_answer), (element) => element.child(div().flex_none().text_size(12).text_color(colors.blocked).child(problem ?? "")))
      .child(div().id("task-result").flex_1().min_h(0).overflow_y_scroll().child(markdown(`task-result-${this.id}`, unfinished_answer || reply || details)))
      .when(Boolean(this.error), (element) => element.child(div().flex_none().text_size(12).text_color(colors.blocked).child(this.error ?? "")))
      .child(div().flex_none().child(messageField(this.comment, !this.saving, roundButton("send", "Send back", Boolean(comment) && !this.saving, (cx) => this.sendBack(comment, cx)))));
  }

  label() {
    if (this.id === null) return "New task";
    if (this.editing) return "Edit task";
    return this.task?.title ?? "";
  }

  body() {
    if (this.editing) return this.form();
    if (this.task) return this.result();
    return div().text_size(12).text_color(theme().blocked).child(this.error ?? "");
  }

  render() {
    return v_flex()
      .size_full()
      .p(20)
      .gap(14)
      .bg(theme().popover)
      .child(this.header(this.label()))
      .child(this.body());
  }
}
