import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { readOrders } from "./bot-orders.js";
import { theme } from "./drawing.js";
import { shownName } from "./names.js";
import { shortTime } from "./team.js";

const titles = { start: { done: "Started", failed: "Couldn't start" }, stop: { done: "Stopped", failed: "Couldn't stop" } };

const detailsOf = ({ author, reason, created_at, state, note }) => [shownName(author), shortTime(created_at), reason, state === "failed" && note].filter(Boolean).join(" · ");

export class OrderHistory {
  constructor() {
    this.open(null);
  }

  open(name) {
    this.name = name;
    this.orders = [];
    this.error = null;
  }

  get hasOrders() {
    return this.orders.length > 0 || Boolean(this.error);
  }

  async refresh(cx) {
    const { name } = this;
    const { orders, error } = await readOrders(name).then((found) => ({ orders: found, error: null }), ({ message }) => ({ orders: [], error: message }));
    if (this.name !== name) return;
    Object.assign(this, { orders, error });
    cx.notify();
  }

  render() {
    const colors = theme();
    return v_flex()
      .id("order-history")
      .gap(10)
      .child(div().text_size(14).font_semibold().text_color(colors.foreground).child("Started and stopped by bots"))
      .children(this.orders.map((order) => v_flex()
        .id(`order-${order.id}`)
        .gap(4)
        .child(div().text_size(13).text_color(colors.foreground).child(titles[order.action][order.state]))
        .child(div().text_size(12).text_color(colors.muted).child(detailsOf(order)))))
      .when(Boolean(this.error), (element) => element.child(div().text_size(12).text_color(colors.blocked).child(`Couldn't read who started and stopped this bot: ${this.error}`)));
  }
}
