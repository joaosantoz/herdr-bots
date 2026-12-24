import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay, props } from "herdr";
import { fittingHeight } from "./dialog-height.js";
import { theme } from "./drawing.js";
import { teamNames } from "./manager.js";
import { choiceButton } from "./pieces.js";
import { agentNames, readBot } from "./team.js";
import { accountLimits, agentName, isUnlisted, missingText, notes, readText, readUsage, rowsIn, teamFailures, unlistedText } from "./usage-view.js";
import { inShownOrder, shownName } from "./names.js";

const periods = { today: "Today", week: "Last 7 days", total: "All time" };
const columns = { total: "Total", input: "Input", output: "Output", cached: "Cached" };

const exact = (count) => String(count).replace(/\B(?=(\d{3})+$)/g, ",");

const totalOf = (rows) => rows.reduce((total, row) => total + row.input + row.output + row.cached, 0);

const sumOf = (rows) => ({
  total: totalOf(rows),
  input: rows.reduce((total, row) => total + row.input, 0),
  output: rows.reduce((total, row) => total + row.output, 0),
  cached: rows.reduce((total, row) => total + row.cached, 0),
});

const cell = (text, color) => div().w(106).flex_none().text_right().text_size(12).text_color(color).child(text);

function numbers(rows, missing) {
  const colors = theme();
  if (!rows.length) return [cell(missing(), colors.dim)];
  if (rows.every((row) => !row.saved)) return [cell("Not available", colors.muted)];
  const sum = sumOf(rows);
  return Object.keys(columns).map((column) => cell(exact(sum[column]), colors.foreground));
}

function line(label, cells) {
  return h_flex().w_full().px(8).py(5).gap(8).items_center().child(label).children(cells);
}

const title = (text) => div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(theme().foreground).child(text);

const small = (text) => div().text_size(12).text_color(theme().muted).child(text);

export function usageOfTeam(period, usage) {
  const rows = rowsIn(period, usage);
  const names = teamNames().toSorted(inShownOrder);
  const others = [...new Set(rows.map((row) => row.bot))].filter((name) => !names.includes(name));
  return [...names, ...others]
    .map((name) => ({ name, isListed: names.includes(name), rows: rows.filter((row) => row.bot === name) }))
    .sort((first, second) => totalOf(second.rows) - totalOf(first.rows) || second.rows.length - first.rows.length);
}

function agentsOf({ team }) {
  const used = team.flatMap(({ rows }) => rows.map((row) => row.agent));
  const chosen = team.filter(({ isListed }) => isListed).map(({ name }) => readBot(name).agent);
  return Object.keys(agentNames).filter((agent) => used.includes(agent) || chosen.includes(agent));
}

function sinceText({ since }) {
  if (!since) return null;
  const [, month, day, year] = new Date(since).toDateString().split(" ");
  return `All time starts on ${month} ${Number(day)}, ${year}, the date of the first answer that the app has.`;
}

export const openUsage = () => openOverlay({ mod: "bots", kind: "dialog", width: 720, height: fittingHeight(600), props: { part: "usage", botsRoot: props()?.botsRoot } });

export class UsagePanel {
  init() {
    this.period = "today";
    this.opened = [];
  }

  choose(period, cx) {
    this.period = period;
    cx.notify();
  }

  toggle(name, cx) {
    this.opened = this.opened.includes(name) ? this.opened.filter((opened) => opened !== name) : [...this.opened, name];
    cx.notify();
  }

  details({ name, isListed, rows }) {
    const colors = theme();
    const { agent } = isListed ? readBot(name) : {};
    return v_flex()
      .pl(16)
      .children(rows.map((row) => line(div().flex_1().min_w(0).text_size(12).text_color(colors.muted).child(`${agentName(row.agent)} · ${row.model}`), numbers([row]))))
      .when(Boolean(agent), (element) => element.child(div().px(8).py(5).child(small(`${agentName(agent)} limits · ${accountLimits({ agent })}`))));
  }

  bot(used, usage) {
    const colors = theme();
    const { name, isListed, rows } = used;
    const isOpen = this.opened.includes(name);
    const label = h_flex()
      .flex_1()
      .min_w(0)
      .gap(6)
      .child(div().min_w(0).truncate().text_size(13).font_semibold().text_color(colors.foreground).child(`${isOpen ? "▾" : "▸"} ${shownName(name)}`))
      .when(!isListed && !isUnlisted(), (element) => element.child(small("removed").flex_none()));
    return v_flex()
      .flex_none()
      .child(line(label, numbers(rows, () => missingText([name], this.period, usage)))
        .id(`usage-${name}`)
        .rounded(6)
        .role("button")
        .accessibility_label(isOpen ? `Close ${shownName(name)}` : `Open ${shownName(name)}`)
        .tooltip(shownName(name))
        .cursor_pointer()
        .hover((style) => style.bg(colors.hover))
        .on_click((_event, cx) => this.toggle(name, cx)))
      .when(isOpen, (element) => element.child(this.details(used)));
  }

  table(usage) {
    const team = usageOfTeam(this.period, usage);
    const colors = theme();
    const rows = team.flatMap((used) => used.rows);
    const names = team.map(({ name }) => name);
    const failures = teamFailures(names, usage);
    const texts = [
      "From the highest total to the lowest. The total adds input, output and cached.",
      this.period === "total" && sinceText(usage),
      ...notes(rows, rowsIn("total", usage), "All time"),
      ...agentsOf({ team }).map((agent) => `${agentName(agent)} limits · ${accountLimits({ agent })}`),
    ].filter(Boolean);
    return v_flex()
      .id("usage-table")
      .flex_1()
      .min_h(0)
      .overflow_y_scroll()
      .children(failures.map((text) => div().flex_none().px(8).pb(8).text_size(12).text_color(colors.blocked).child(text)))
      .child(line(div().flex_1(), Object.values(columns).map((column) => cell(column, colors.muted))))
      .child(line(title("Team"), numbers(rows, () => (isUnlisted() ? "Not read" : missingText(names, this.period, usage)))).border_b(1).border_color(colors.border))
      .children(team.map((used) => this.bot(used, usage)))
      .child(v_flex().flex_none().px(8).pt(14).gap(6).children(texts.map(small)));
  }

  render() {
    const colors = theme();
    const usage = readUsage();
    return v_flex()
      .size_full()
      .p(20)
      .gap(14)
      .bg(colors.popover)
      .child(h_flex()
        .flex_none()
        .items_center()
        .child(div().flex_1().text_size(15).font_semibold().text_color(colors.foreground).child("Usage"))
        .when(Boolean(usage?.read), (element) => element.child(small(readText(usage)))))
      .child(h_flex().flex_none().gap(8).children(Object.entries(periods).map(([period, label]) => choiceButton(`usage-${period}`, label, period === this.period, (cx) => this.choose(period, cx)))))
      .when(isUnlisted(), (element) => element.child(div().flex_none().text_size(12).text_color(colors.blocked).child(`${unlistedText()}, and the bots that have no usage in this period are missing.`)))
      .when(!usage && !isUnlisted(), (element) => element.child(small("Reading")))
      .when(Boolean(usage), (element) => element.child(this.table(usage)));
  }
}
