import { div } from "gpui-kit";
import { Input, InputState, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, openOverlay, props, theme } from "herdr";
import { approvePlan, directReports, savePlan } from "./delegations.js";
import { choiceButton, solidButton } from "./pieces.js";
import { problemWithPlan } from "./plan.js";
import { skillChoices } from "./skill-choices.js";
import { readSkills, skillProblem, subtaskSkill } from "./skills.js";
import { readBot } from "./team.js";

export function openPlan(task) {
  const { id, title, bot, delegation, plan, skill } = task;
  openOverlay({ mod: "bots", kind: "dialog", width: 520, height: 560, props: { part: "plan", task: { id, title, bot, delegation, plan, skill }, botsRoot: props()?.botsRoot } });
}

export class PlanDialog {
  init(cx) {
    this.error = null;
    this.skills = {};
    this.saving = false;
    this.subtasks = props().task.plan.map((subtask, index) => {
      const title = InputState.new({ placeholder: "Subtask", value: subtask.title });
      const details = TextareaState.new({ placeholder: "Details (optional)", rows: 2 });
      details.set_auto_grow(2, 8);
      details.set_value(subtask.details);
      const condition = TextareaState.new({ placeholder: "How to check that it is finished (optional)", rows: 1 });
      condition.set_auto_grow(1, 3);
      condition.set_value(subtask.done_when ?? "");
      [title, details, condition].forEach((field) => field.on("change", (_event, cx) => this.edited(cx)));
      return { id: index, bot: subtask.bot, skill: subtask.skill, title, details, condition };
    });
    if (checking()) return;
    directReports(props().task.bot).forEach((name) => cx.spawn(async (cx) => {
      const skills = await readSkills(readBot(name));
      this.skills = { ...this.skills, [name]: skills };
      cx.notify();
    }));
  }

  edited(cx) {
    this.error = null;
    cx.notify();
  }

  values() {
    return this.subtasks.map(({ bot, skill, title, details, condition }) => ({ bot, skill, title: title.value().replace(/\s+/g, " ").trim(), details: details.value().trim(), done_when: condition.value().trim() }));
  }

  finish(change, cx) {
    const { task, overlay } = props();
    const subtasks = this.values();
    if (this.saving || problemWithPlan(subtasks, task.bot, directReports(task.bot))) return;
    this.saving = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await change(task, subtasks);
        closeOverlay(overlay);
      } catch (error) {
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
      .on_click((_event, cx) => press(cx))
      .child(label);
  }

  subtask(subtask, reports) {
    const colors = theme();
    const choices = reports.map((name) => choiceButton(`report-${name}`, name, name === subtask.bot, (cx) => {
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
        .child(div().flex_1().min_w(0).px(10).py(6).rounded(9).bg(colors.raised).child(Input.new(subtask.title).w_full()))
        .child(this.quietButton("remove-subtask", "Remove", (cx) => this.remove(subtask, cx))))
      .child(div().px(10).py(6).rounded(9).bg(colors.raised).child(Textarea.new(subtask.details).w_full()))
      .child(div().text_size(12).text_color(colors.muted).child("Done when"))
      .child(div().px(10).py(6).rounded(9).bg(colors.raised).child(Textarea.new(subtask.condition).w_full()))
      .child(h_flex().flex_wrap().gap(6).children(choices))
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
    const reports = directReports(task.bot);
    const problem = this.error ?? problemWithPlan(this.values(), task.bot, reports) ?? this.problemWithSkills();
    return v_flex()
      .size_full()
      .p(20)
      .gap(14)
      .bg(colors.popover)
      .child(div().flex_none().truncate().text_size(15).font_semibold().text_color(colors.foreground).child(task.title))
      .child(v_flex().id("subtasks").flex_1().min_h(0).gap(10).overflow_y_scroll().children(this.subtasks.map((subtask) => this.subtask(subtask, reports))))
      .child(h_flex()
        .flex_none()
        .gap(14)
        .items_center()
        .child(div().flex_1().min_w(0).text_size(12).text_color(colors.blocked).child(problem ?? ""))
        .child(this.quietButton("save-plan", "Save", (cx) => this.finish(savePlan, cx)))
        .child(solidButton("approve-plan", "Approve").opacity(problem || this.saving ? 0.4 : 1).on_click((_event, cx) => this.finish(approvePlan, cx))));
  }
}
