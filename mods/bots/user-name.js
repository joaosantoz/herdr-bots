import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { shared } from "herdr";
import { saveUserName, userName } from "./calls.js";
import { theme } from "./drawing.js";
import { isUsedName, problemWithName } from "./names.js";
import { centered, solidButton } from "./pieces.js";

export async function problemWithUserName(name) {
  if (!name) return null;
  const problem = problemWithName("", name, Object.keys(shared("bots.agents") ?? {}));
  if (problem) return problem;
  return (await isUsedName(name)) ? `The name ${name} is or was the name of a bot` : null;
}

export class UserNameSetting {
  constructor() {
    this.problem = null;
    this.field = InputState.new({ placeholder: "Your name", value: userName() });
    this.field.on("change", (_event, cx) => {
      this.problem = null;
      cx.notify();
    });
    this.field.on("submit", (_event, cx) => this.save(cx));
  }

  save(cx) {
    const name = this.field.value().trim();
    if (name === userName()) return;
    cx.spawn(async (cx) => {
      try {
        this.problem = await problemWithUserName(name);
        if (!this.problem) saveUserName(name);
      } catch (error) {
        this.problem = `Couldn't save your name: ${error.message}`;
      }
      cx.notify();
    });
  }

  render() {
    const colors = theme();
    const isChanged = this.field.value().trim() !== userName();
    const description = "One word. A bot that writes @ and this name in an answer calls you: it appears in the Inbox until you answer or press Done. Empty turns it off.";
    return centered(h_flex()
      .gap(24)
      .items_center()
      .justify_between()
      .child(v_flex()
        .flex_1()
        .min_w(0)
        .gap(4)
        .child(div().text_size(14).text_color(colors.foreground).child("Your name"))
        .child(div().text_size(12).text_color(colors.muted).child(description))
        .when(Boolean(this.problem), (element) => element.child(div().id("user-name-problem").text_size(12).text_color(colors.blocked).child(this.problem ?? ""))))
      .child(h_flex()
        .flex_none()
        .gap(8)
        .items_center()
        .child(div().w(160).px(12).py(8).rounded(9).bg(colors.raised).text_size(14).text_color(colors.foreground).child(Input.new(this.field).w_full()))
        .when(isChanged, (element) => element.child(solidButton("save-user-name", "Save").on_click((_event, cx) => this.save(cx))))));
  }
}
