import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, knownAgents, openOverlay, props, theme } from "herdr";
import { changeAgent } from "./handoff.js";
import { choiceButton, solidButton } from "./pieces.js";
import { agentNames, readBot } from "./team.js";

export function agentButton(bot) {
  const colors = theme();
  return div()
    .id("change-agent")
    .px(8)
    .py(3)
    .flex_none()
    .rounded(7)
    .cursor_pointer()
    .text_size(12)
    .text_color(colors.muted)
    .tooltip("Change agent")
    .hover((style) => style.bg(colors.hover).text_color(colors.foreground))
    .on_click(() => openOverlay({ mod: "bots", kind: "dialog", width: 400, height: 230, props: { part: "agent", bot: bot.name, botsRoot: props()?.botsRoot } }))
    .child(agentNames[bot.agent] ?? bot.agent);
}

export class AgentDialog {
  init(cx) {
    this.agents = [];
    this.agent = readBot(props().bot).agent;
    this.error = null;
    this.changing = false;
    cx.spawn(async (cx) => {
      this.agents = (await knownAgents()).filter((agent) => agent.installed && agentNames[agent.key]);
      cx.notify();
    });
  }

  change(cx) {
    const bot = readBot(props().bot);
    const overlay = props().overlay;
    if (this.changing || this.agent === bot.agent) return;
    this.changing = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await changeAgent(bot, this.agent);
        closeOverlay(overlay);
      } catch (error) {
        this.error = error.message;
      }
      this.changing = false;
      cx.notify();
    });
  }

  render() {
    const colors = theme();
    const bot = readBot(props().bot);
    const ready = !this.changing && this.agent !== bot.agent;
    const warning = bot.status === "working" ? `This stops what ${bot.name} is doing now.` : `${bot.name} keeps its memory, its rooms and the last messages.`;
    return v_flex()
      .size_full()
      .p(20)
      .gap(14)
      .bg(colors.popover)
      .child(div().text_size(15).font_semibold().text_color(colors.foreground).child(`Agent for ${bot.name}`))
      .child(h_flex().gap(8).flex_wrap().children(this.agents.map((agent) => choiceButton(`agent-${agent.key}`, agentNames[agent.key], agent.key === this.agent, (cx) => {
        this.agent = agent.key;
        cx.notify();
      }))))
      .child(div().flex_1().text_size(12).text_color(this.error ? colors.blocked : colors.muted).child(this.error ?? warning))
      .child(h_flex().justify_end().child(solidButton("save-agent", this.changing ? "Changing" : "Change").opacity(ready ? 1 : 0.4).on_click((_event, cx) => this.change(cx))));
  }
}
