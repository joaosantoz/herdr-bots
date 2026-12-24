import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "./drawing.js";
import { cleaned } from "./requests.js";
import { runningCommandsOf, subagentsOf } from "./subagents.js";

const labels = { running: "Running", done: "Done", failed: "Failed" };

function counted(count, name) {
  if (!count) return null;
  return `${count} ${count === 1 ? name : `${name}s`}`;
}

export function runningNote(task, bot) {
  if (task.run_state !== "sent") return null;
  const subagents = subagentsOf(bot.name).filter((subagent) => subagent.state === "running").length;
  const running = [counted(subagents, "subagent"), counted(runningCommandsOf(bot.name), "command")].filter(Boolean);
  return running.length ? `${running.join(" and ")} running` : null;
}

export function lengthOf({ state, started_at, ended_at }) {
  const end = state === "running" ? Date.now() : Date.parse(ended_at);
  const seconds = Math.max(0, Math.floor((end - Date.parse(started_at)) / 1000));
  if (Number.isNaN(seconds)) return null;
  if (seconds < 60) return state === "running" ? "less than 1m" : `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

function subagentLine(subagent, index) {
  const colors = theme();
  const title = cleaned(subagent.title ?? "").replace(/\s+/g, " ") || "No description";
  const state = labels[subagent.state] ?? "State unknown";
  return h_flex()
    .id(`subagent-${index}`)
    .gap(12)
    .text_size(12)
    .tooltip(title)
    .child(div().flex_1().min_w(0).truncate().text_color(colors.foreground).child(title))
    .child(div().flex_none().text_color(colors.muted).child([state, lengthOf(subagent)].filter(Boolean).join(" · ")));
}

export function subagentsSection({ items, error }) {
  const colors = theme();
  return v_flex()
    .flex_none()
    .gap(8)
    .child(div().text_size(12).text_color(colors.muted).child("Subagents"))
    .when(Boolean(error), (element) => element.child(div().text_size(12).text_color(colors.blocked).child(error ?? "")))
    .child(v_flex().id("subagents").max_h(110).gap(6).overflow_y_scroll().children(items.map(subagentLine)));
}
