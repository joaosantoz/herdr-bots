import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, setShared } from "herdr";
import { alertsAreOn } from "./alerts.js";
import { theme } from "./drawing.js";
import { awakeState, staysAwake } from "./keep-awake.js";
import { keepRequestRecords, tellInAnyMessage, tellsInAnyMessage } from "./message-hook.js";
import { recordsAreOn } from "./permission-records.js";
import { KeySettings } from "./key-settings.js";
import { MacSettings } from "./mac-settings.js";
import { PhoneSettings } from "./phone-settings.js";
import { centered, choiceButton } from "./pieces.js";
import { hasMoved, setMoved } from "./team-move.js";
import { sizeChoices, textSize } from "./text-size.js";
import { readTone, tones } from "./tone.js";
import { UserNameSetting } from "./user-name.js";
import { inboxButton } from "./views.js";

const awakeNow = { awake: "Keeping it awake now.", low: "The battery is below 20%, so it can sleep now.", failed: "macOS did not accept the request, so it can sleep. Trying again.", free: "Nothing needs it now, so it can sleep." };

const onOrOff = (id) => [{ id: `${id}-on`, label: "On", value: true }, { id: `${id}-off`, label: "Off", value: false }];

function awakeLine() {
  const state = awakeState();
  if (staysAwake()) return ` ${awakeNow[state]}`;
  return state === "awake" ? " It can sleep again within a minute." : "";
}

function preference(title, description, key, choices, selected, change = (value) => setShared(key, value)) {
  const colors = theme();
  return centered(h_flex()
    .gap(24)
    .items_center()
    .justify_between()
    .child(v_flex()
      .flex_1()
      .min_w(0)
      .gap(4)
      .child(div().text_size(14).text_color(colors.foreground).child(title))
      .child(div().text_size(12).text_color(colors.muted).child(description)))
    .child(h_flex().flex_none().gap(8).children(choices.map(({ id, label, value }) => choiceButton(id, label, value === selected, () => change(value)).role("button")))));
}

export class Preferences {
  constructor() {
    this.keys = new KeySettings();
    this.mac = new MacSettings();
    this.phone = new PhoneSettings();
    this.userName = new UserNameSetting();
  }

  init(cx) {
    this.keys.init(cx);
    this.phone.init(cx);
  }

  render() {
    const colors = theme();
    return v_flex()
      .size_full()
      .bg(colors.background)
      .child(h_flex().h(52).px(18).flex_none().items_center().justify_between().child(div().text_size(15).font_semibold().text_color(colors.foreground).child("Settings")).child(inboxButton()))
      .child(v_flex()
        .id("preferences")
        .flex_1()
        .min_h(0)
        .py(8)
        .gap(28)
        .overflow_y_scroll()
        .child(this.userName.render())
        .child(preference(
          `Text size: ${textSize()}`,
          "Makes everything in Herdr bigger or smaller, also the terminals and the other layouts. The same as cmd + and cmd -.",
          null,
          sizeChoices,
          null,
          (command) => run(command),
        ))
        .child(preference(
          "How bots talk",
          "In rooms and tasks. Friendly bots greet, thank and joke, and use a few more tokens.",
          "bots.tone",
          tones.map(({ id, label }) => ({ id: `tone-${id}`, label, value: id })),
          readTone().id,
        ))
        .child(preference(
          "Permission buttons from a hook",
          "Claude Code can write a request in the conversation only after you answer it. A hook lets the app read the request before, to show the buttons.",
          "bots.requestRecords",
          onOrOff("request-records"),
          recordsAreOn(),
          keepRequestRecords,
        ))
        .child(preference(
          "Alerts",
          "A macOS notification when a bot needs you or finishes a task, and the number of things that wait for you on the Dock icon.",
          "bots.alerts",
          onOrOff("alerts"),
          alertsAreOn(),
        ))
        .child(preference(
          "Keep the Mac awake",
          `While a bot works, a task or room message waits to be sent, or the phone page is on. The screen can turn off. Closing the lid still sleeps.${awakeLine()}`,
          "bots.keepAwake",
          onOrOff("awake"),
          staysAwake(),
        ))
        .child(preference(
          "Changes to AGENTS.md in any message",
          "A running Claude Code bot learns what changed in its AGENTS.md with the next message, also from its terminal or another bot. It adds a hook to .claude/settings.local.json in the folder of each bot. Off takes it out.",
          "bots.changesInAnyMessage",
          onOrOff("any-message"),
          tellsInAnyMessage(),
          tellInAnyMessage,
        ))
        .child(preference(
          "The team moved to another app",
          "The bots command only reads: it refuses to change the board or send a message, and tells the bot to use guild, the command of the new app. Off brings everything back.",
          null,
          onOrOff("team-moved"),
          hasMoved(),
          setMoved,
        ))
        .child(this.keys.render())
        .child(this.phone.render())
        .child(this.mac.render()));
  }
}
