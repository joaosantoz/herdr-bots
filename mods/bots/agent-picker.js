import { h_flex, v_flex } from "gpui-base";
import { AgentDialog } from "./agent.js";
import { unchanged } from "./models.js";
import { choiceButton } from "./pieces.js";
import { agentNames } from "./team.js";

const agentLabel = (key) => (Object.hasOwn(agentNames, key) ? agentNames[key] : key);

export class AgentPicker extends AgentDialog {
  init(cx, { agent, choice }) {
    this.open = false;
    super.init(cx);
    this.agent = agent;
    this.choice = choice;
  }

  async loadModels(cx) {
    await super.loadModels(cx);
    if (this.loading) return;
    if (!this.models.length && this.installed()) this.models = [unchanged];
    if (this.problem()) this.open = true;
    cx.notify();
  }

  installed() {
    return this.agents.some((agent) => agent.key === this.agent);
  }

  model() {
    return this.models.find((model) => model.id === this.choice.model);
  }

  chosen() {
    if (this.loading || !this.installed()) return null;
    const level = this.model()?.levels.find((candidate) => candidate.id === this.choice.effort);
    return level ? { agent: this.agent, choice: { ...this.choice, label: level.name } } : null;
  }

  problem() {
    const agent = agentLabel(this.agent);
    if (this.loading || this.chosen()) return null;
    if (!this.agents.length && this.error) return this.error;
    if (!this.installed()) return `${agent} is not available on this computer. Choose another agent.`;
    return this.error ?? `${agent} no longer offers ${this.choice.label || this.choice.model || this.choice.effort}. Choose another model.`;
  }

  label() {
    const agent = agentLabel(this.agent);
    return this.choice.label ? `${agent} · ${this.choice.label}` : agent;
  }

  render() {
    const model = this.model();
    const agents = this.agents.map((agent) => choiceButton(`agent-${agent.key}`, agentNames[agent.key], agent.key === this.agent, (cx) => this.chooseAgent(agent.key, cx)));
    return v_flex()
      .flex_1()
      .min_h(0)
      .gap(14)
      .child(this.section("Agent", h_flex().gap(8).flex_wrap().children(agents)))
      .child(this.modelSection())
      .when(model?.levels.length > 1, (element) => element.child(this.thinkingSection(model)));
  }
}
