import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "./drawing.js";
import { checkMac } from "./mac-check.js";
import { centered, choiceButton } from "./pieces.js";

const labels = { ready: "Ready", missing: "Missing", partial: "Too old for a part", unknown: "Don't know", optional: "Optional" };

const small = (text, color = theme().muted) => div().text_size(12).text_color(color).child(text);

function summaryOf(rows) {
  const missing = rows.filter(({ state }) => state === "missing").length;
  if (!missing) return "Nothing that the app needs is missing.";
  return missing === 1 ? "1 thing is missing." : `${missing} things are missing.`;
}

export class MacSettings {
  constructor() {
    this.rows = null;
    this.checking = false;
    this.error = null;
  }

  check(cx) {
    if (this.checking) return;
    this.checking = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.rows = await checkMac();
      } catch (error) {
        this.error = `Couldn't check this Mac: ${error.message}`;
      }
      this.checking = false;
      cx.notify();
    });
  }

  label() {
    if (this.checking) return "Checking";
    return this.rows ? "Check again" : "Check";
  }

  row({ id, name, state, detail }) {
    const colors = theme();
    const color = ["missing", "partial"].includes(state) ? colors.blocked : colors.muted;
    return h_flex()
      .id(`mac-${id}`)
      .gap(24)
      .items_start()
      .justify_between()
      .child(v_flex().flex_1().min_w(0).gap(2).child(small(name, colors.foreground)).child(small(detail)))
      .child(div().flex_none().child(small(labels[state], color)));
  }

  render() {
    const colors = theme();
    return centered(v_flex()
      .gap(12)
      .child(h_flex()
        .gap(24)
        .items_center()
        .justify_between()
        .child(v_flex()
          .flex_1()
          .min_w(0)
          .gap(4)
          .child(div().text_size(14).text_color(colors.foreground).child("Check this Mac"))
          .child(small("What the app needs, what is missing and how to solve it. It installs nothing and sends nothing.")))
        .child(div().flex_none().child(choiceButton("check-mac", this.label(), false, (cx) => this.check(cx)).role("button"))))
      .when(Boolean(this.error), (element) => element.child(small(this.error, colors.blocked)))
      .when(Boolean(this.rows), (element) => element.child(small(summaryOf(this.rows))).children(this.rows.map((row) => this.row(row)))));
  }
}
