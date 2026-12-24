import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, knownAgents, openOverlay, props } from "herdr";
import { requestChange } from "./agent-changes.js";
import { readChoice, sameChoice } from "./choices.js";
import { outlivesNotice } from "./devin-process.js";
import { fittingHeight } from "./dialog-height.js";
import { theme } from "./drawing.js";
import { listModels } from "./models.js";
import { choiceButton, solidButton } from "./pieces.js";
import { agentNames, readBot } from "./team.js";
import { limitWarning } from "./usage-view.js";
import { shownName } from "./names.js";

const searchableModels = 12;

export const openAgent = (bot) => openOverlay({ mod: "bots", kind: "dialog", width: 480, height: fittingHeight(520), props: { part: "agent", bot: bot.name, botsRoot: props()?.botsRoot } });

export function agentButton(bot) {
  const colors = theme();
  const agent = agentNames[bot.agent] ?? bot.agent;
  const { label } = readChoice(bot.name, bot.agent);
  const warning = limitWarning(bot);
  return div()
    .id("change-agent")
    .px(8)
    .py(3)
    .min_w(0)
    .truncate()
    .rounded(7)
    .cursor_pointer()
    .text_size(12)
    .text_color(warning ? colors.blocked : colors.muted)
    .tooltip("Change agent, model and thinking")
    .hover((style) => style.bg(colors.hover).text_color(colors.foreground))
    .on_click(() => openAgent(bot))
    .child([agent, label, warning].filter(Boolean).join(" · "));
}

function effectOf(bot, agent) {
  if (bot.status === "offline") return `This is used the next time ${shownName(bot.name)} starts.`;
  if (bot.status === "working") return `This stops what ${shownName(bot.name)} is doing now and restarts it.`;
  if (bot.status === "blocked" && !bot.hidesBox) return `This drops the question ${shownName(bot.name)} is asking and restarts it.`;
  if (agent !== bot.agent) return `${shownName(bot.name)} restarts and keeps its memory, its rooms and the last messages.`;
  return `${shownName(bot.name)} restarts and continues the same conversation.`;
}

export class AgentDialog {
  init(cx) {
    const bot = readBot(props().bot);
    this.agents = [];
    this.agent = bot.agent;
    this.choice = readChoice(bot.name, bot.agent);
    this.models = [];
    this.loading = true;
    this.error = null;
    this.changing = false;
    this.search = InputState.new({ placeholder: "Search models" });
    this.search.on("change", (_event, cx) => cx.notify());
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        this.agents = (await knownAgents()).filter((agent) => agent.installed && agentNames[agent.key]);
      } catch (error) {
        this.error = `Couldn't check the installed agents: ${error.message}`;
        this.loading = false;
        cx.notify();
        return;
      }
      await this.loadModels(cx);
    });
  }

  async loadModels(cx) {
    const wanted = this.agent;
    try {
      const agent = this.agents.find((candidate) => candidate.key === wanted);
      if (!agent) throw new Error("it is not installed on this computer");
      const models = await listModels(agent);
      if (this.agent !== wanted) return;
      this.models = models;
    } catch (error) {
      if (this.agent !== wanted) return;
      this.error = `Couldn't list the models of ${agentNames[wanted] ?? wanted}: ${error.message}`;
    }
    this.loading = false;
    cx.notify();
  }

  chooseAgent(key, cx) {
    if (this.changing || key === this.agent) return;
    this.agent = key;
    this.choice = readChoice(props().bot, key);
    this.models = [];
    this.loading = true;
    this.error = null;
    this.search.set_value("");
    cx.notify();
    cx.spawn((cx) => this.loadModels(cx));
  }

  choose(model, level, cx) {
    if (this.changing) return;
    this.choice = { model: model.id, effort: level.id, label: level.name };
    this.error = null;
    cx.notify();
  }

  chooseModel(model, cx) {
    this.choose(model, model.levels.find((level) => level.id === this.choice.effort) ?? model.levels[0], cx);
  }

  ready(bot) {
    if (this.changing || !this.agents.some((agent) => agent.key === this.agent)) return false;
    return this.agent !== bot.agent || !sameChoice(this.choice, readChoice(bot.name, bot.agent));
  }

  asksAgain(bot) {
    return this.error === outlivesNotice(bot.name);
  }

  label(bot) {
    if (this.changing) return "Changing";
    return this.asksAgain(bot) ? "Change anyway" : "Change";
  }

  change(cx) {
    const bot = readBot(props().bot);
    const overlay = props().overlay;
    if (!this.ready(bot)) return;
    const anyway = this.asksAgain(bot);
    this.changing = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await requestChange(bot, this.agent, this.choice, anyway);
        closeOverlay(overlay);
      } catch (error) {
        this.error = error.message;
      }
      this.changing = false;
      cx.notify();
    });
  }

  section(title, content) {
    return v_flex().flex_none().gap(8).child(div().text_size(12).text_color(theme().muted).child(title)).child(content);
  }

  modelChoices() {
    const typed = this.search.value().trim().toLowerCase();
    const found = this.models.filter((model) => model.label.toLowerCase().includes(typed));
    return found.map((model) => choiceButton(`model-${model.id}`, model.label, model.id === this.choice.model, (cx) => this.chooseModel(model, cx)));
  }

  modelSection() {
    const colors = theme();
    return v_flex()
      .flex_1()
      .min_h(0)
      .gap(8)
      .child(div().flex_none().text_size(12).text_color(colors.muted).child(this.loading ? "Loading models" : "Model"))
      .when(this.models.length > searchableModels, (element) => element.child(div().flex_none().px(12).py(6).rounded(9).bg(colors.raised).text_size(13).text_color(colors.foreground).child(Input.new(this.search).w_full())))
      .child(div().id("models").flex_1().min_h(0).overflow_y_scroll().child(h_flex().flex_wrap().gap(8).children(this.modelChoices())));
  }

  thinkingSection(model) {
    const buttons = model.levels.map((level) => choiceButton(`level-${level.id}`, level.label, level.id === this.choice.effort, (cx) => this.choose(model, level, cx)));
    return this.section("Thinking", div().id("levels").max_h(110).overflow_y_scroll().child(h_flex().flex_wrap().gap(8).children(buttons)));
  }

  message(bot, model) {
    if (this.error) return this.error;
    if (!this.loading && !model) return `${agentNames[this.agent]} no longer offers ${this.choice.label}. Choose another model.`;
    return effectOf(bot, this.agent);
  }

  render() {
    const colors = theme();
    const bot = readBot(props().bot);
    const model = this.models.find((candidate) => candidate.id === this.choice.model && candidate.levels.some((level) => level.id === this.choice.effort));
    const agents = this.agents.map((agent) => choiceButton(`agent-${agent.key}`, agentNames[agent.key], agent.key === this.agent, (cx) => this.chooseAgent(agent.key, cx)));
    return v_flex()
      .size_full()
      .p(20)
      .gap(14)
      .bg(colors.popover)
      .child(div().flex_none().text_size(15).font_semibold().text_color(colors.foreground).child(`Agent for ${shownName(bot.name)}`))
      .child(this.section("Agent", h_flex().gap(8).flex_wrap().children(agents)))
      .child(this.modelSection())
      .when(model?.levels.length > 1, (element) => element.child(this.thinkingSection(model)))
      .child(h_flex()
        .flex_none()
        .gap(12)
        .items_center()
        .child(div().flex_1().min_w(0).text_size(12).text_color(this.error ? colors.blocked : colors.muted).child(this.message(bot, model)))
        .child(solidButton("save-agent", this.label(bot)).opacity(this.ready(bot) ? 1 : 0.4).on_click((_event, cx) => this.change(cx))));
  }
}
