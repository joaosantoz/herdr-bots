import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, notify } from "herdr";
import { theme } from "./drawing.js";
import { isPairing, newCode, readFile, readPhones, readSettings, removePhone, turnOff, turnOn } from "./phone-files.js";
import { centered, choiceButton, quietButton } from "./pieces.js";
import { shortTime } from "./team.js";
import { isShown } from "./views.js";

const problems = {
  no_wifi: "This Mac is not on Wi-Fi, so the page is closed.",
  public_address: "This Wi-Fi gives the Mac a public address, so the page is closed.",
  unknown_network: "The app couldn't recognize this Wi-Fi, so the page is closed.",
  other_network: "This is not the Wi-Fi where you turned the page on, so it is closed.",
  port_in_use: "Another program uses the port of the page, so it is closed.",
};

const small = (text, color = theme().muted) => div().text_size(12).text_color(color).child(text);

export class PhoneSettings {
  constructor() {
    this.enabled = false;
    this.server = null;
    this.phones = [];
    this.code = null;
    this.problem = null;
    this.busy = false;
    this.reading = false;
  }

  init(cx) {
    if (checking()) return;
    cx.spawn((cx) => this.refresh(cx));
    cx.timer.every(1000, (cx) => {
      if (isShown("settings")) cx.spawn((cx) => this.refresh(cx));
    });
  }

  async refresh(cx) {
    if (this.reading) return;
    this.reading = true;
    try {
      const [settings, server, phones, pairing] = await Promise.all([readSettings(), readFile("server.json"), readPhones(), isPairing()]);
      const before = JSON.stringify([this.enabled, this.server, this.phones, this.code]);
      this.enabled = Boolean(settings?.enabled);
      this.server = server;
      this.phones = phones;
      this.code = pairing && this.code?.expires > Date.now() ? this.code : null;
      if (before !== JSON.stringify([this.enabled, this.server, this.phones, this.code])) cx.notify();
    } finally {
      this.reading = false;
    }
  }

  act(title, work, cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        await work();
      } catch (error) {
        notify({ title, body: error.message, level: "error" });
      } finally {
        this.busy = false;
      }
      await this.refresh(cx);
      cx.notify();
    });
  }

  turnOn(cx) {
    this.act("Couldn't turn the phone page on", async () => {
      this.problem = await turnOn();
    }, cx);
  }

  turnOff(cx) {
    this.act("Couldn't turn the phone page off", async () => {
      this.problem = null;
      this.code = null;
      await turnOff();
    }, cx);
  }

  pair(cx) {
    this.act("Couldn't make a code", async () => {
      this.code = await newCode();
    }, cx);
  }

  address() {
    const colors = theme();
    if (!this.server?.open) {
      return h_flex()
        .gap(12)
        .items_center()
        .justify_between()
        .child(small(this.server ? problems[this.server.problem] ?? problems.unknown_network : "Opening the page", this.server ? colors.blocked : colors.muted))
        .when(this.server?.problem === "other_network", (element) => element.child(choiceButton("phone-network", "Use on this Wi-Fi", false, (cx) => this.turnOn(cx)).role("button")));
    }
    const { address, name, port } = this.server;
    return v_flex()
      .gap(2)
      .child(div().text_size(14).text_color(colors.foreground).child(`http://${name ?? address}:${port}`))
      .when(Boolean(name), (element) => element.child(small(`If it doesn't open, use http://${address}:${port}`)));
  }

  pairing() {
    const colors = theme();
    if (!this.code) return choiceButton("phone-pair", "Pair a phone", false, (cx) => this.pair(cx)).role("button");
    return v_flex()
      .gap(2)
      .child(div().text_size(24).font_semibold().text_color(colors.foreground).child(this.code.text))
      .child(small("Type it on the phone. It works once, for 5 minutes."));
  }

  phone(phone) {
    return h_flex()
      .gap(12)
      .items_center()
      .justify_between()
      .child(small(`${phone.name}, paired ${shortTime(phone.paired)}`, theme().foreground))
      .child(quietButton(`phone-remove-${phone.id}`, "Remove", (cx) => this.act("Couldn't remove the phone", () => removePhone(phone), cx)).role("button"));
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
          .child(div().text_size(14).text_color(colors.foreground).child("Phone page"))
          .child(small("Talk to your bots from a phone on the same Wi-Fi. The traffic is not encrypted, so use it only at home.")))
        .child(h_flex()
          .flex_none()
          .gap(8)
          .child(choiceButton("phone-on", "On", this.enabled, (cx) => !this.enabled && this.turnOn(cx)).role("button"))
          .child(choiceButton("phone-off", "Off", !this.enabled, (cx) => this.enabled && this.turnOff(cx)).role("button"))))
      .when(Boolean(this.problem) && !this.enabled, (element) => element.child(small(problems[this.problem] ?? problems.unknown_network, colors.blocked)))
      .when(this.enabled, (element) => element
        .child(this.address())
        .child(h_flex().child(this.pairing()))
        .children(this.phones.map((phone) => this.phone(phone)))));
  }
}
