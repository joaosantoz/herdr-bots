import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared } from "herdr";
import { theme } from "./drawing.js";
import { agentNames, botsRoot, clockTime, dayOf, shortTime } from "./team.js";
import { today } from "./usage.js";
import { shownName } from "./names.js";

const oneDay = 24 * 60 * 60 * 1000;
const periods = { today: "Today", week: "Last 7 days", total: "Total" };
const kinds = { input: "Input", output: "Output", cached: "Cached" };

export const readUsage = () => shared("bots.usage") ?? null;

export const agentName = (agent) => agentNames[agent] ?? agent;

export function shortNumber(count) {
  const [size, unit] = [[1e9, "B"], [1e6, "M"], [1e3, "k"]].find(([limit]) => count >= limit * 0.9995) ?? [1, ""];
  const value = count / size;
  return `${value < 9.95 ? Number(value.toFixed(1)) : Math.round(value)}${unit}`;
}

export const isUnlisted = () => Boolean(shared("bots.unlisted"));

const isOld = (period, usage) => period === "today" && usage.day !== today();

export function rowsIn(period, usage = readUsage()) {
  if (!usage || isOld(period, usage)) return [];
  return usage.totals.filter((row) => row.period === period);
}

const rowsOf = (name, period) => rowsIn(period).filter((row) => row.bot === name);

export const dayAndTime = (time) => `${dayOf(time).replace("Today", "today").replace("Yesterday", "yesterday")} at ${clockTime(time)}`;

const valueOf = (values, name) => (Object.hasOwn(values ?? {}, name) ? values[name] : null);

const hasFailed = ({ error }) => typeof error === "string";

const failureText = (what, message, read) => [`Couldn't read ${what}: ${message.split("\n", 1)[0] || "unknown error"}`, read && `Last good reading: ${dayAndTime(read)}`].filter(Boolean).join(" · ");

export const unlistedText = () => `Couldn't open ${botsRoot()}. The numbers are not being updated`;

export const readText = (usage) => `Read ${dayAndTime(usage.read)}`;

function unlistedOf(usage) {
  if (!isUnlisted()) return [];
  return [[unlistedText(), usage.read && readText(usage)].filter(Boolean).join(" · ")];
}

function failureOf(name) {
  const usage = readUsage() ?? {};
  const read = valueOf(usage.reads, name);
  if (hasFailed(usage)) return [failureText("the usage", usage.error, read)];
  const message = valueOf(usage.failed, name);
  return message === null ? [] : [failureText("all the usage", message, read)];
}

export function teamFailures(names, usage) {
  if (hasFailed(usage)) return [failureText("the usage", usage.error, usage.read)];
  const failed = names.filter((name) => valueOf(usage.failed, name) !== null);
  const groups = Map.groupBy(failed, (name) => failureText("*", usage.failed[name], valueOf(usage.reads, name)));
  return [...groups].map(([text, bots]) => text.replace("*", () => `all the usage of ${bots.map(shownName).join(", ")}`));
}

const pendingText = () => (isUnlisted() ? "Not read" : "Reading");

export function missingText(names, period, usage = readUsage()) {
  if (hasFailed(usage) || names.some((name) => valueOf(usage.failed, name) !== null)) return "Not read";
  if (isOld(period, usage) || names.some((name) => !valueOf(usage.reads, name))) return pendingText();
  return "None";
}

const mayBeOld = (name, usage) => isUnlisted() || hasFailed(usage) || valueOf(usage.failed, name) !== null;

export function todayText(name) {
  const usage = readUsage();
  if (!usage) return null;
  const rows = rowsOf(name, "today");
  if (rows.length && rows.every((row) => !row.saved)) return "Usage today not available";
  if (!rows.length && missingText([name], "today") !== "None") return "Usage today not read";
  const count = shortNumber(rows.reduce((total, row) => total + row.input + row.output + row.cached, 0));
  return mayBeOld(name, usage) ? `${count} today · may be old` : `${count} tokens today`;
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
    .when(!rows.length, (element) => element.child(div().text_size(13).text_color(colors.dim).child(missingText([name], period))));
}

export function notes(rows, everyRow, total) {
  const namesOf = (found) => [...new Set(found.map((row) => agentName(row.agent)))].join(" and ");
  const undated = namesOf(everyRow.filter((row) => row.undated && row.saved));
  const incomplete = namesOf([...rows, ...everyRow.filter((row) => row.undated)].filter((row) => row.unsaved));
  return [
    undated && `${undated} saved no date for part of this. It counts only in ${total}.`,
    incomplete && `${incomplete} did not save the numbers of some answers.`,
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
    .when(!readUsage(), (element) => element.child(div().text_size(13).text_color(colors.muted).child(pendingText())))
    .when(Boolean(readUsage()), (element) => element.children(Object.keys(periods).map((period) => periodRows(name, period))))
    .children([...unlistedOf(readUsage() ?? {}), ...failureOf(name), ...notes(rowsOf(name, "total"), rowsOf(name, "total"), "the total")].map((note) => div().text_size(12).text_color(colors.muted).child(note)));
}
