import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "./drawing.js";
import { quietButton } from "./pieces.js";
import { agentNames, readBot } from "./team.js";
import { canReadTools, readTools } from "./tools.js";

const rowsShown = 6;
const rowsAdded = 20;

const small = (text, color) => div().text_size(12).text_color(theme()[color]).child(text);

function toolRow(part, { name, origin, state, note }, index) {
  const colors = theme();
  return h_flex()
    .id(`${part}-${index}`)
    .gap(16)
    .items_start()
    .child(v_flex()
      .flex_1()
      .min_w(0)
      .gap(2)
      .child(div().truncate().text_size(13).text_color(colors.foreground).child(name))
      .child(small([origin, note].filter(Boolean).join(" · "), "muted")))
    .child(div().flex_none().child(small(state === "Only you" ? "Only you start it" : state, state === "On" ? "foreground" : "muted")));
}

export class ToolsView {
  init() {
    this.reading = 0;
    this.open(null);
  }

  open(name) {
    this.name = name;
    this.agent = null;
    this.tools = null;
    this.error = null;
    this.shown = {};
    this.reading += 1;
  }

  async read(cx) {
    this.reading += 1;
    const { reading } = this;
    const bot = readBot(this.name);
    this.agent = bot.agent;
    this.tools = null;
    this.error = null;
    if (!canReadTools(bot.agent)) return;
    const { tools = null, error = null } = await readTools(bot).then((found) => ({ tools: found }), () => ({ error: "Couldn't read the files of this bot" }));
    if (this.reading !== reading) return;
    Object.assign(this, { tools, error });
    cx.notify();
  }

  readAgain(cx) {
    cx.spawn((cx) => this.read(cx));
    cx.notify();
  }

  part({ id, title, rows, notes }) {
    const colors = theme();
    const count = this.shown[id] ?? rowsShown;
    return v_flex()
      .id(`tools-${id}`)
      .gap(8)
      .child(div().text_size(12).text_color(colors.muted).child(rows.length ? `${title} (${rows.length})` : title))
      .children(rows.slice(0, count).map((entry, index) => toolRow(id, entry, index)))
      .when(!rows.length && id !== "connectors" && !notes.some((note) => note.startsWith("Not available")), (element) => element.child(small("None found", "dim")))
      .when(count < rows.length, (element) => element.child(h_flex().child(quietButton(`more-${id}`, `Show more of ${rows.length}`, (cx) => {
        this.shown = { ...this.shown, [id]: count + rowsAdded };
        cx.notify();
      }))))
      .children(notes.map((note) => small(note, "muted")));
  }

  content(bot) {
    if (bot.agent !== this.agent) return [small("The agent changed. Press Read again.", "muted")];
    if (!canReadTools(bot.agent)) return [small(`Not available: the app doesn't know the files of ${agentNames[bot.agent] ?? bot.agent}.`, "muted")];
    if (this.error) return [small(this.error, "blocked")];
    if (!this.tools) return [small("Reading the files", "muted")];
    return [...this.tools.problems.map((problem) => small(problem, "blocked")), ...this.tools.parts.map((part) => this.part(part)), ...this.tools.notes.map((note) => small(note, "dim"))];
  }

  render(bot) {
    const colors = theme();
    return v_flex()
      .id("tools")
      .gap(14)
      .child(h_flex()
        .gap(16)
        .items_center()
        .child(div().flex_1().text_size(14).font_semibold().text_color(colors.foreground).child("Tools"))
        .child(quietButton("read-tools", "Read again", (cx) => this.readAgain(cx))))
      .children(this.content(bot));
  }
}
