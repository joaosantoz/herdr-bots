import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, shared } from "herdr";
import { theme } from "./drawing.js";
import { canReportTo, managersOf } from "./hierarchy.js";
import { choiceButton } from "./pieces.js";
import { readProfile, saveProfile } from "./profiles.js";
import { inShownOrder, shownName } from "./names.js";

export const teamNames = () => Object.keys(shared("bots.agents") ?? {}).sort();

export const currentManagers = (names = teamNames()) => managersOf(names, (name) => readProfile(name).reports_to);

export async function saveManager(name, manager) {
  const managers = currentManagers();
  if (!(name in managers)) throw new Error(`${shownName(name)} no longer exists`);
  if (manager && !(manager in managers)) throw new Error(`${shownName(manager)} no longer exists`);
  if (!canReportTo(managers, name, manager)) throw new Error(`${shownName(manager)} already reports to ${shownName(name)}`);
  await saveProfile(name, { reports_to: manager });
}

export function openManager(bot) {
  openOverlay({ mod: "bots", kind: "dialog", width: 400, height: 330, props: { part: "manager", bot, botsRoot: props()?.botsRoot } });
}

export class ManagerDialog {
  init() {
    this.error = null;
    this.saving = false;
  }

  choose(manager, cx) {
    const { bot, overlay } = props();
    if (this.saving) return;
    this.saving = true;
    cx.spawn(async (cx) => {
      try {
        await saveManager(bot, manager);
        closeOverlay(overlay);
      } catch (error) {
        this.error = error.message;
      }
      this.saving = false;
      cx.notify();
    });
  }

  render() {
    const colors = theme();
    const bot = props().bot;
    const managers = currentManagers();
    const current = managers[bot] ?? null;
    const choices = teamNames().toSorted(inShownOrder).filter((name) => canReportTo(managers, bot, name));
    return v_flex()
      .size_full()
      .p(20)
      .gap(14)
      .bg(colors.popover)
      .child(div().flex_none().truncate().text_size(15).font_semibold().text_color(colors.foreground).child(`${shownName(bot)} reports to`))
      .child(div().id("managers").flex_1().min_h(0).overflow_y_scroll().child(h_flex()
        .flex_wrap()
        .gap(8)
        .child(choiceButton("manager-user", "You", current === null, (cx) => this.choose(null, cx)))
        .children(choices.map((name) => choiceButton(`manager-bot-${name}`, shownName(name), current === name, (cx) => this.choose(name, cx))))))
      .when(Boolean(this.error), (element) => element.child(div().flex_none().text_size(12).text_color(colors.blocked).child(this.error ?? "")));
  }
}
