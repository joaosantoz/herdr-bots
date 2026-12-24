import { div } from "gpui-kit";
import { Input, InputState, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, openOverlay, props } from "herdr";
import { approvePlan, savePlan, teamOf } from "./delegations.js";
import { fittingHeight } from "./dialog-height.js";
import { keepDraft, readDraft, saveDraft } from "./drafts.js";
import { theme } from "./drawing.js";
import { choiceButton, restoreText, solidButton } from "./pieces.js";
import { mostRounds, problemWithPlan } from "./plan.js";
import { beginningOf } from "./requests.js";
import { skillChoices } from "./skill-choices.js";
import { readSkills, skillProblem, subtaskSkill } from "./skills.js";
import { readBot } from "./team.js";
import { shownName } from "./names.js";

const longestChoice = 40;

export function openPlan(task) {
  const { id, title, bot, delegation, plan, skill, round } = task;
  openOverlay({ mod: "bots", kind: "dialog", width: 520, height: fittingHeight(560), props: { part: "plan", task: { id, title, bot, delegation, plan, skill, round }, botsRoot: props()?.botsRoot } });
}

export class PlanDialog {
  init(cx) {
    this.error = null;
    this.skills = {};
    this.saving = false;
    this.discarding = false;
    const { plan } = props().task;
    this.subtasks = this.fieldsFor(plan);
    this.original = JSON.stringify(this.values());
    const draft = readDraft(this.draftKey());
    this.isBack = draft?.original === this.original;
    if (this.isBack) this.bringBack(draft.subtasks);
    if (!this.isBack) keepDraft(this.draftKey(), null);
    if (checking()) return;
    teamOf(props().task.bot).forEach((name) => cx.spawn(async (cx) => {
      const skills = await readSkills(readBot(name));
      this.skills = { ...this.skills, [name]: skills };
      cx.notify();
    }));
  }

  bringBack(subtasks) {
    this.subtasks = this.fieldsFor(subtasks);
    this.subtasks.flatMap(({ title, details, condition }) => [title, details, condition]).forEach((field) => restoreText(field, field.value()));
  }

  fieldsFor(plan) {
    return plan.map((subtask, index) => {
      const title = InputState.new({ placeholder: "Task", value: subtask.title });
      const details = TextareaState.new({ placeholder: "Details (optional)", rows: 2 });
      details.set_auto_grow(2, 8);
      details.set_value(subtask.details);
      const condition = TextareaState.new({ placeholder: "How to check that it is finished (optional)", rows: 1 });
      condition.set_auto_grow(1, 3);
      condition.set_value(subtask.done_when ?? "");
      [title, details, condition].forEach((field) => field.on("change", (_event, cx) => this.edited(cx)));
      return { id: index, bot: subtask.bot, skill: subtask.skill, waitsFor: subtask.waits_for ?? [], title, details, condition };
    });
  }

  draftKey() {
    return `plan ${props().task.delegation}`;
  }

  hasChanged() {
    return JSON.stringify(this.values()) !== this.original;
  }

  discard(cx) {
    if (!this.discarding) {
      this.discarding = true;
      cx.notify();
      return;
    }
    this.subtasks = this.fieldsFor(props().task.plan);
    this.isBack = false;
    saveDraft(this.draftKey(), null);
    this.edited(cx);
  }

  unsaved() {
    return this.hasChanged() ? { original: this.original, subtasks: this.values() } : null;
  }

  edited(cx) {
    this.error = null;
    this.discarding = false;
    keepDraft(this.draftKey(), this.unsaved());
    cx.notify();
  }

  values() {
    return this.subtasks.map(({ bot, skill, waitsFor, title, details, condition }) => ({
      bot,
      skill,
      title: title.value().replace(/\s+/g, " ").trim(),
      details: details.value().trim(),
      done_when: condition.value().trim(),
      waits_for: this.subtasks.flatMap(({ id }, position) => (waitsFor.includes(id) ? [position] : [])),
    }));
  }

  finish(change, cx) {
    const { task, overlay } = props();
    const key = this.draftKey();
    const subtasks = this.values();
    if (this.saving || problemWithPlan(subtasks, task.bot, teamOf(task.bot))) return;
    this.saving = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        saveDraft(key, null);
        await change(task, subtasks);
        saveDraft(key, null);
        closeOverlay(overlay);
      } catch (error) {
        saveDraft(key, this.unsaved());
        this.error = error.message;
      }
      this.saving = false;
      cx.notify();
    });
  }

  problemWithSkills() {
    return this.subtasks.map(({ bot, skill }) => this.skills[bot] && skillProblem(readBot(bot).agent, skill, this.skills[bot])).find(Boolean);
  }

  remove(subtask, cx) {
    this.subtasks = this.subtasks.filter((candidate) => candidate !== subtask);
    this.edited(cx);
  }

  toggleNeed(subtask, needed, cx) {
    const { waitsFor } = subtask;
    subtask.waitsFor = waitsFor.includes(needed.id) ? waitsFor.filter((id) => id !== needed.id) : [...waitsFor, needed.id];
    this.edited(cx);
  }

  quietButton(id, label, press) {
    const colors = theme();
    return div()
      .id(id)
      .flex_none()
      .role("button")
      .cursor_pointer()
      .text_size(12)
      .text_color(colors.muted)
      .hover((style) => style.text_color(colors.foreground))
      .on_click((event, cx) => {
        if (event.click_count < 2) press(cx);
      })
      .child(label);
  }

  subtask(subtask, position, team) {
    const colors = theme();
    const earlier = this.subtasks.slice(0, position).map((needed, index) => {
      const label = `${index + 1}. ${beginningOf(needed.title.value().trim(), longestChoice)}`;
      return choiceButton(`waits-for-${needed.id}`, label, subtask.waitsFor.includes(needed.id), (cx) => this.toggleNeed(subtask, needed, cx));
    });
    const choices = team.map((name) => choiceButton(`report-${name}`, shownName(name), name === subtask.bot, (cx) => {
      subtask.bot = name;
      subtask.skill = null;
      this.edited(cx);
    }));
    const skills = this.skills[subtask.bot] ?? [];
    const skill = subtaskSkill(subtask.skill, props().task.skill, skills);
    return v_flex()
      .id(`subtask-${subtask.id}`)
      .flex_none()
      .p(12)
      .gap(10)
      .rounded(12)
      .border(1)
      .border_color(colors.border)
      .text_size(13)
      .text_color(colors.foreground)
      .child(h_flex()
        .gap(12)
        .items_center()
        .child(div().flex_none().text_color(colors.muted).child(String(position + 1)))
        .child(div().flex_1().min_w(0).px(10).py(6).rounded(9).bg(colors.raised).child(Input.new(subtask.title).w_full()))
        .child(this.quietButton("remove-subtask", "Remove", (cx) => this.remove(subtask, cx))))
      .child(div().px(10).py(6).rounded(9).bg(colors.raised).child(Textarea.new(subtask.details).w_full()))
      .child(div().text_size(12).text_color(colors.muted).child("Done when"))
      .child(div().px(10).py(6).rounded(9).bg(colors.raised).child(Textarea.new(subtask.condition).w_full()))
      .child(h_flex().flex_wrap().gap(6).children(choices))
      .when(earlier.length > 0, (element) => element
        .child(div().text_size(12).text_color(colors.muted).child("Waits for"))
        .child(h_flex().flex_wrap().gap(6).children(earlier)))
      .when(skills.length > 0 || Boolean(skill), (element) => element
        .child(div().text_size(12).text_color(colors.muted).child("Skill"))
        .child(skillChoices(skills, skill, (name, cx) => {
          subtask.skill = name;
          this.edited(cx);
        })));
  }

  render() {
    const colors = theme();
    const { task } = props();
    const team = teamOf(task.bot);
    const problem = this.error ?? problemWithPlan(this.values(), task.bot, team, shownName) ?? this.problemWithSkills();
    return v_flex()
      .size_full()
      .p(20)
      .gap(14)
      .bg(colors.popover)
      .child(div().flex_none().truncate().text_size(15).font_semibold().text_color(colors.foreground).child(task.title))
      .when(task.round > 1, (element) => element.child(div().flex_none().text_size(12).text_color(colors.muted).child(`Corrections, round ${task.round} of ${mostRounds}`)))
      .child(v_flex().id("subtasks").flex_1().min_h(0).gap(10).overflow_y_scroll().children(this.subtasks.map((subtask, position) => this.subtask(subtask, position, team))))
      .child(h_flex()
        .flex_none()
        .gap(14)
        .items_center()
        .child(div().flex_1().min_w(0).text_size(12).text_color(problem ? colors.blocked : colors.muted).child(problem ?? (this.isBack ? "The text you didn't save is back." : "")))
        .when(this.hasChanged(), (element) => element.child(this.quietButton("discard-draft", this.discarding ? "Press again to discard" : "Discard changes", (cx) => this.discard(cx))))
        .child(this.quietButton("save-plan", "Save", (cx) => this.finish(savePlan, cx)))
        .child(solidButton("approve-plan", "Approve").opacity(problem || this.saving ? 0.4 : 1).on_click((_event, cx) => this.finish(approvePlan, cx))));
  }
}
