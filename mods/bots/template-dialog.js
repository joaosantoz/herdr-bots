import { div } from "gpui-kit";
import { Input, InputState, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, theme } from "herdr";
import { AgentPicker } from "./agent-picker.js";
import { createBot, folderName } from "./create.js";
import { recruiter, recruiterName } from "./hiring.js";
import { openCreate } from "./list.js";
import { choiceButton, solidButton } from "./pieces.js";
import { deleteTemplate, readSource, readTemplate, renameTemplate, saveTemplate } from "./templates.js";

const open = (values) => openOverlay({ mod: "bots", kind: "dialog", width: 480, height: 520, props: { ...values, botsRoot: props()?.botsRoot } });

export const openSaveTemplate = (bot) => open({ part: "save-template", bot });

export const openDuplicate = (bot) => open({ part: "start-from", bot });

export const openTemplate = (template, names) => open({ part: "start-from", template, names });

export const openRecruiter = (recruiterAgent, names) => open({ part: "start-from", recruiterAgent, names });

const mentions = (text, name) => text.toLowerCase().split(/[^a-z0-9_-]+/).includes(name.toLowerCase());

function field(element) {
  const colors = theme();
  return div().flex_none().px(12).py(8).rounded(9).bg(colors.raised).text_size(14).text_color(colors.foreground).child(element.w_full());
}

const instructionsField = (state) => field(Textarea.new(state).h(270));

function textButton(id, label, alert, press) {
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

function dialog(title, buttons, body) {
  const colors = theme();
  return v_flex()
    .size_full()
    .p(20)
    .gap(14)
    .bg(colors.popover)
    .child(h_flex()
      .flex_none()
      .gap(14)
      .items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().text_color(colors.foreground).child(title))
      .children(buttons))
    .children(body);
}

function footer(problem, hint, label, ready, press) {
  const colors = theme();
  return h_flex()
    .flex_none()
    .gap(12)
    .items_center()
    .child(div().flex_1().min_w(0).text_size(12).text_color(problem ? colors.blocked : colors.muted).child(problem ?? hint))
    .child(solidButton("save-template", label).opacity(ready ? 1 : 0.4).on_click((_event, cx) => press(cx)));
}

class SourceDialog {
  init(cx) {
    this.bot = props().bot ?? null;
    this.source = null;
    this.error = null;
    this.saving = false;
    this.name = InputState.new({ placeholder: "Name" });
    this.instructions = TextareaState.new({ placeholder: "AGENTS.md" });
    [this.name, this.instructions].forEach((state) => state.on("change", (_event, cx) => this.edited(cx)));
    this.name.on("submit", (_event, cx) => this.submit(cx));
    this.name.focus();
    cx.spawn((cx) => this.load(cx));
  }

  async load(cx) {
    try {
      const source = await this.read();
      this.instructions.set_value(source.instructions);
      this.source = source;
      this.loaded(cx);
    } catch (error) {
      this.error = error.message;
    }
    cx.notify();
  }

  read() {
    return readSource(this.bot);
  }

  loaded() {}

  edited(cx) {
    this.error = null;
    cx.notify();
  }

  finish(change, cx) {
    if (this.saving) return;
    this.saving = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await change(cx);
      } catch (error) {
        this.error = error.message;
      }
      this.saving = false;
      cx.notify();
    });
  }

  hint(state) {
    const typed = state.value().trim();
    const name = folderName(typed);
    if (name && name !== typed) return `It will be named ${name}`;
    if (this.source && !this.instructions.value().trim()) return "AGENTS.md is empty";
    if (this.bot && mentions(this.instructions.value(), this.bot)) return `AGENTS.md mentions ${this.bot}`;
    return "";
  }
}

export class SaveTemplateDialog extends SourceDialog {
  init(cx) {
    super.init(cx);
    this.name.set_value(this.bot);
  }

  ready() {
    return Boolean(this.source && folderName(this.name.value()) && !this.saving);
  }

  submit(cx) {
    if (!this.ready()) return;
    const overlay = props().overlay;
    this.finish(async () => {
      await saveTemplate(folderName(this.name.value()), { ...this.source, instructions: this.instructions.value() });
      closeOverlay(overlay);
    }, cx);
  }

  render() {
    return dialog(`Save ${this.bot} as template`, [], [
      field(Input.new(this.name)),
      div().flex_none().text_size(12).text_color(theme().muted).child("AGENTS.md"),
      div().flex_1().min_h(0).child(instructionsField(this.instructions)),
      footer(this.error, this.hint(this.name), this.saving ? "Saving" : "Save", this.ready(), (cx) => this.submit(cx)),
    ]);
  }
}

export class StartFromDialog extends SourceDialog {
  init(cx) {
    this.template = props().template ?? null;
    this.recruiterAgent = props().recruiterAgent ?? null;
    this.picker = null;
    this.confirming = false;
    this.renaming = false;
    this.nextName = InputState.new({ placeholder: "Template name" });
    this.nextName.on("change", (_event, cx) => this.edited(cx));
    this.nextName.on("submit", (_event, cx) => this.rename(cx));
    super.init(cx);
    if (this.recruiterAgent) this.name.set_value(recruiterName);
  }

  read() {
    if (this.recruiterAgent) return recruiter(this.recruiterAgent);
    return this.template ? readTemplate(this.template) : super.read();
  }

  loaded(cx) {
    this.picker = new AgentPicker();
    this.picker.init(cx, this.source);
  }

  edited(cx) {
    this.confirming = false;
    super.edited(cx);
  }

  ready() {
    return Boolean(this.picker?.chosen() && folderName(this.name.value()) && !this.saving);
  }

  submit(cx) {
    if (!this.ready()) return;
    const overlay = props().overlay;
    this.finish(async () => {
      const problem = await createBot(folderName(this.name.value()), { ...this.picker.chosen(), profile: this.source.profile, instructions: this.instructions.value() });
      if (problem) throw new Error(problem);
      closeOverlay(overlay);
    }, cx);
  }

  back() {
    const { overlay, names } = props();
    openCreate(names);
    closeOverlay(overlay);
  }

  startRenaming(cx) {
    this.renaming = true;
    this.nextName.set_value(folderName(this.template));
    this.nextName.focus();
    this.edited(cx);
  }

  rename(cx) {
    const next = folderName(this.nextName.value());
    if (!next || next === this.template) return;
    this.finish(async (cx) => {
      await renameTemplate(this.template, next);
      this.template = next;
      this.renaming = false;
      if (!this.source) await this.load(cx);
    }, cx);
  }

  remove(cx) {
    if (!this.confirming) {
      this.confirming = true;
      cx.notify();
      return;
    }
    this.finish(async () => {
      await deleteTemplate(this.template);
      this.back();
    }, cx);
  }

  templateButtons() {
    if (this.recruiterAgent) return [textButton("back", "Back", false, () => this.back())];
    if (!this.template) return [];
    if (this.renaming) return [textButton("cancel-rename", "Cancel", false, (cx) => {
      this.renaming = false;
      this.edited(cx);
      if (!this.source) cx.spawn((cx) => this.load(cx));
    })];
    return [
      textButton("back", "Back", false, () => this.back()),
      textButton("rename-template", "Rename", false, (cx) => this.startRenaming(cx)),
      textButton("delete-template", this.confirming ? "Press again to delete" : "Delete", this.confirming, (cx) => this.remove(cx)),
    ];
  }

  show(picking, cx) {
    this.picker.open = picking;
    cx.notify();
  }

  renameForm() {
    const next = folderName(this.nextName.value());
    const ready = Boolean(next && next !== this.template && !this.saving);
    const hint = next && next !== this.nextName.value().trim() ? `It will be named ${next}` : "";
    return [
      field(Input.new(this.nextName)),
      div().flex_1(),
      footer(this.error, hint, this.saving ? "Renaming" : "Rename", ready, (cx) => this.rename(cx)),
    ];
  }

  form() {
    const { picker } = this;
    const hint = picker.loading ? "Loading models" : this.hint(this.name);
    return [
      field(Input.new(this.name)),
      h_flex()
        .flex_none()
        .gap(8)
        .child(choiceButton("show-instructions", "AGENTS.md", !picker.open, (cx) => this.show(false, cx)))
        .child(choiceButton("show-agent", picker.label(), picker.open, (cx) => this.show(true, cx))),
      picker.open ? picker.render() : div().flex_1().min_h(0).child(instructionsField(this.instructions)),
      footer(this.error ?? picker.problem(), hint, this.saving ? "Creating" : "Create", this.ready(), (cx) => this.submit(cx)),
    ];
  }

  body() {
    if (this.renaming) return this.renameForm();
    if (this.picker) return this.form();
    return [div().text_size(13).text_color(theme().blocked).child(this.error ?? "")];
  }

  title() {
    if (this.recruiterAgent) return "Open Bot Resources";
    return this.template ? `New bot from ${this.template}` : `Duplicate ${this.bot}`;
  }

  render() {
    return dialog(this.title(), this.templateButtons(), this.body());
  }
}
