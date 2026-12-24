import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { layout, props, run, setShared, shared, theme } from "herdr";
import { readBot, selectedBot } from "./team.js";
import { shownName } from "./names.js";

function findNode(node, id) {
  if (node.id === id) return node;
  return (node.children ?? []).map((child) => findNode(child, id)).find(Boolean) ?? null;
}

function withComputer(node, computer) {
  if (node.id === "panel") return { ...node, children: [...node.children.filter((child) => child.id !== "computer"), computer] };
  if (!node.children) return node;
  return { ...node, children: node.children.map((child) => withComputer(child, computer)) };
}

function computerFor(address) {
  if (address) return { id: "computer", type: "block", content: { terminal: address } };
  return { id: "computer", type: "block", content: { mod: "bots", props: { part: "offline" } } };
}

function toggleExpanded() {
  const expanded = shared("bots.expanded") === true;
  const command = expanded ? "layout.show" : "layout.hide";
  setShared("bots.expanded", !expanded);
  run(command, { id: "sidebar" });
  run(command, { id: "chat" });
}

export class BotsPanel {
  showTerminal(address) {
    const tree = layout();
    const shown = findNode(tree, "computer");
    const wanted = computerFor(address);
    if (shown && shown.content.terminal === wanted.content.terminal) return;
    run("layout.set", { layout: withComputer(tree, wanted) });
  }

  render() {
    const colors = theme();
    const name = selectedBot();
    const bot = name ? readBot(name) : null;
    const expanded = shared("bots.expanded") === true;
    this.showTerminal(bot?.address ?? null);
    return h_flex()
      .size_full()
      .bg(colors.background)
      .pl(expanded ? 88 : 16)
      .pr(10)
      .items_center()
      .justify_between()
      .child(div().text_size(13).font_semibold().text_color(colors.foreground).child(expanded && bot ? `${shownName(bot.name)}'s computer` : "Computer"))
      .child(div()
        .id("expand")
        .px(10)
        .py(5)
        .rounded(8)
        .cursor_pointer()
        .text_size(12)
        .text_color(colors.muted)
        .hover((style) => style.bg(colors.hover).text_color(colors.foreground))
        .on_click(toggleExpanded)
        .child(expanded ? "Back" : "Expand"));
  }
}

export class OfflineComputer {
  render() {
    const colors = theme();
    return v_flex().size_full().bg(colors.background).items_center().justify_center().text_size(13).text_color(colors.dim).child(props()?.text ?? "The computer is off");
  }
}
