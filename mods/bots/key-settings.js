import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { checking } from "herdr";
import { prefixFrom, problemWithPrefix, readPrefix, savePrefix } from "./card-keys.js";
import { theme } from "./drawing.js";
import { centered, choiceButton } from "./pieces.js";
import { announce } from "./tasks.js";

const small = (text, color = theme().muted) => div().text_size(12).text_color(color).child(text);

export class KeySettings {
  constructor() {
    this.prefix = InputState.new({ placeholder: "No prefix" });
    this.saved = "";
    this.loaded = false;
    this.saving = false;
    this.error = null;
  }

  init(cx) {
    this.prefix.on("change", (_event, cx) => {
      this.error = null;
      cx.notify();
    });
    this.prefix.on("submit", (_event, cx) => this.save(cx));
    if (!checking()) cx.spawn((cx) => this.load(cx));
  }

  async load(cx) {
    try {
      this.saved = await readPrefix();
      if (!this.prefix.value()) this.prefix.set_value(this.saved);
      this.loaded = true;
    } catch (error) {
      this.error = `Couldn't read the prefix: ${error.message}`;
    }
    cx.notify();
  }

  wanted() {
    return prefixFrom(this.prefix.value());
  }

  canSave() {
    return this.loaded && !this.saving && this.wanted() !== this.saved && !problemWithPrefix(this.prefix.value());
  }

  save(cx) {
    if (!this.canSave()) return;
    const text = this.prefix.value();
    const prefix = prefixFrom(text);
    this.saving = true;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        await savePrefix(text);
        this.saved = prefix;
        this.prefix.set_value(prefix);
        announce();
      } catch (error) {
        this.error = `Couldn't save the prefix: ${error.message}`;
      }
      this.saving = false;
      cx.notify();
    });
    cx.notify();
  }

  notice() {
    const colors = theme();
    const problem = this.error ?? problemWithPrefix(this.prefix.value());
    if (problem) return small(problem, colors.blocked);
    if (!this.loaded || this.wanted() === this.saved || !this.saved) return null;
    return small(`The key of every card changes. Pull requests that already use ${this.saved} keep it, and bots board stops accepting it.`);
  }

  render() {
    const colors = theme();
    const notice = this.notice();
    return centered(v_flex()
      .gap(8)
      .child(h_flex()
        .gap(24)
        .items_center()
        .justify_between()
        .child(v_flex()
          .flex_1()
          .min_w(0)
          .gap(4)
          .child(div().text_size(14).text_color(colors.foreground).child("Prefix of the cards"))
          .child(small("With GUILD, card 96 is GUILD-96, and its bot uses the key in the title of the pull request. Empty shows no keys.")))
        .child(h_flex()
          .flex_none()
          .gap(8)
          .items_center()
          .child(div().w(140).px(12).py(8).rounded(9).bg(colors.raised).text_size(14).text_color(colors.foreground).child(Input.new(this.prefix).w_full()))
          .when(this.canSave(), (element) => element.child(choiceButton("save-prefix", "Save", false, (cx) => this.save(cx)).role("button")))))
      .children(notice ? [notice] : []));
  }
}
