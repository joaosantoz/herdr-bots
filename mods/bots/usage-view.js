import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared, theme } from "herdr";
import { agentNames, shortTime } from "./team.js";
import { today } from "./usage.js";

const oneDay = 24 * 60 * 60 * 1000;
const periods = { today: "Today", week: "Last 7 days", total: "Total" };
const kinds = { input: "Input", output: "Output", cached: "Cached" };

const readUsage = () => shared("bots.usage") ?? null;

const agentName = (agent) => agentNames[agent] ?? agent;

export function shortNumber(count) {
  const [size, unit] = [[1e9, "B"], [1e6, "M"], [1e3, "k"]].find(([limit]) => count >= limit * 0.9995) ?? [1, ""];
  const value = count / size;
  return `${value < 9.95 ? Number(value.toFixed(1)) : Math.round(value)}${unit}`;
}

function rowsOf(name, period) {
  const usage = readUsage();
  if (!usage || (period === "today" && usage.day !== today())) return [];
  return usage.totals.filter((row) => row.bot === name && row.period === period);
}

export function todayText(name) {
  if (!readUsage()) return null;
  const rows = rowsOf(name, "today");
  if (rows.length && rows.every((row) => !row.saved)) return "Usage today not available";
  return `${shortNumber(rows.reduce((total, row) => total + row.input + row.output + row.cached, 0))} tokens today`;
}

const openLimits = () => (readUsage()?.quota?.limits ?? []).filter((limit) => Date.parse(limit.resets) > Date.now());

function resetTime(time) {
  const date = new Date(time);
  if (date.getTime() - Date.now() < oneDay) return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
  return date.toDateString().split(" ").slice(1, 3).join(" ");
}

export function reachedLimit(bot) {
  return readUsage()?.limits.find((limit) => limit.bot === bot.name && limit.agent === bot.agent) ?? null;
}

export function limitWarning(bot) {
  const reached = reachedLimit(bot);
  if (reached) return `Limit reached · ${shortTime(reached.time)}`;
  const high = bot.agent === "claude" && openLimits().find((limit) => limit.high);
  return high ? `${high.name} ${high.percent}% used` : null;
}

export function accountLimits(bot) {
  const limits = bot.agent === "claude" ? openLimits() : [];
  if (!limits.length) return "Not available";
  return [...limits.map((limit) => `${limit.name} ${limit.percent}% used, resets ${resetTime(limit.resets)}`), `Saved ${shortTime(readUsage().quota.time)}`].join(" · ");
}

function cell(text, color) {
  return div().w(64).flex_none().text_right().text_size(12).text_color(color).child(text);
}

function numbers(row) {
  const colors = theme();
  if (!row.saved) return [div().flex_none().text_size(12).text_color(colors.muted).child("Not available")];
  return Object.keys(kinds).map((kind) => cell(shortNumber(row[kind]), colors.foreground));
}

function usageRow(row) {
  const colors = theme();
  return h_flex()
    .gap(12)
    .items_center()
    .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(colors.foreground).child(`${agentName(row.agent)} · ${row.model}`))
    .children(numbers(row));
}

function periodRows(name, period) {
  const colors = theme();
  const rows = rowsOf(name, period);
  return v_flex()
    .gap(6)
    .child(div().text_size(12).text_color(colors.muted).child(periods[period]))
    .children(rows.map(usageRow))
    .when(!rows.length, (element) => element.child(div().text_size(13).text_color(colors.dim).child("None")));
}

function notes(name) {
  const rows = rowsOf(name, "total");
  const namesOf = (found) => [...new Set(found.map((row) => agentName(row.agent)))].join(" and ");
  const undated = namesOf(rows.filter((row) => row.undated && row.saved));
  const incomplete = namesOf(rows.filter((row) => row.unsaved && row.saved));
  return [
    undated && `${undated} saved no date for part of this. It counts only in the total.`,
    incomplete && `${incomplete} did not save the numbers of some answers.`,
    readUsage()?.error && `Couldn't read all the usage: ${readUsage().error}`,
  ].filter(Boolean);
}

export function usageSection(name) {
  const colors = theme();
  return v_flex()
    .gap(14)
    .child(h_flex()
      .gap(12)
      .items_center()
      .child(div().flex_1().text_size(14).font_semibold().text_color(colors.foreground).child("Usage"))
      .children(Object.values(kinds).map((label) => cell(label, colors.muted))))
    .when(!readUsage(), (element) => element.child(div().text_size(13).text_color(colors.muted).child("Reading")))
    .when(Boolean(readUsage()), (element) => element.children(Object.keys(periods).map((period) => periodRows(name, period))))
    .children(notes(name).map((note) => div().text_size(12).text_color(colors.muted).child(note)));
}
