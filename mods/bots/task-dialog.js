import { div } from "gpui-kit";
import { Input, InputState, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, shared, theme } from "herdr";
import { choiceButton, markdown, messageField, roundButton, solidButton, submittedText } from "./pieces.js";
import { changeTask, createTask, deleteTask, isWithBot, readTask, startTask } from "./tasks.js";
import { selectedBot } from "./team.js";

const botNames = () => Object.keys(shared("bots.agents") ?? {}).sort((first, second) => first.localeCompare(second));

export class TaskDialog {
  init(cx) {
    this.id = props()?.task ?? null;
    this.task = null;
    this.names = botNames();
    this.bot = this.names.includes(selectedBot()) ? selectedBot() : this.names[0] ?? null;
    this.editing = this.id === null;
    this.error = null;
    this.confirming = false;
    this.saving = false;
    this.title = InputState.new({ placeholder: "Task" });
    this.details = TextareaState.new({ placeholder: "Details (optional)", rows: 6 });
    this.comment = TextareaState.new({ placeholder: "What should change?", rows: 1 });
    this.comment.set_auto_grow(1, 4);
    [this.title, this.details, this.comment].forEach((field) => field.on("change", (_event, cx) => this.edited(cx)));
    this.title.on("submit", (_event, cx) => this.save(cx));
    this.comment.on("submit", (event, cx) => {
      if (!event.shift) this.sendBack(submittedText(this.comment), cx);
    });
    if (this.editing) {
      this.title.focus();
      return;
    }
    cx.spawn((cx) => this.load(cx));
  }

  async load(cx) {
    try {
      const task = await readTask(this.id);
      this.task = task;
      this.bot = task.bot;
      this.names = [...new Set([...this.names, task.bot])];
      this.editing = task.state !== "done" || props()?.showRequest === true;
      this.title.set_value(task.title);
      this.details.set_value(task.details);
      if (!this.editing) this.comment.focus();
    } catch (error) {
      this.error = error.message;
    }
    cx.notify();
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
    return Boolean(loaded && this.title.value().trim() && this.bot && !this.saving);
  }

  save(cx) {
    if (!this.ready()) return;
    const task = { title: this.title.value().replace(/\s+/g, " ").trim(), details: this.details.value().trim(), bot: this.bot };
    this.finish(() => (this.id === null ? createTask(task) : changeTask(this.id, task)), cx);
  }

  sendBack(comment, cx) {
    if (!comment) return;
    this.finish(async () => {
      if (!(await startTask(this.id, "done", comment))) throw new Error("This task is no longer done");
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
    return "";
  }

  form() {
    const colors = theme();
    const field = () => div().flex_none().px(12).py(8).rounded(9).bg(colors.raised).text_size(14).text_color(colors.foreground);
    const choices = this.names.map((name) => choiceButton(`bot-${name}`, name, name === this.bot, (cx) => {
      this.bot = name;
      this.edited(cx);
    }));
    return v_flex()
      .flex_1()
      .min_h(0)
      .gap(14)
      .child(field().child(Input.new(this.title).w_full()))
      .child(field().child(Textarea.new(this.details).w_full()))
      .child(div().id("task-bots").flex_1().min_h(0).overflow_y_scroll().child(h_flex().flex_wrap().gap(8).children(choices)))
      .child(h_flex()
        .flex_none()
        .gap(12)
        .items_center()
        .child(div().flex_1().min_w(0).text_size(12).text_color(this.error ? colors.blocked : colors.muted).child(this.hint()))
        .child(solidButton("save-task", this.id === null ? "Create" : "Save").opacity(this.ready() ? 1 : 0.4).on_click((_event, cx) => this.save(cx))));
  }

  result() {
    const colors = theme();
    const comment = this.comment.value().trim();
    const text = this.task.reply || this.task.details;
    return v_flex()
      .flex_1()
      .min_h(0)
      .gap(14)
      .child(div().id("task-result").flex_1().min_h(0).overflow_y_scroll().child(markdown(`task-result-${this.id}`, text)))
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
