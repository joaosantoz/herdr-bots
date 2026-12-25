import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, run, settings } from "herdr";
import { theme } from "./drawing.js";

const timeOnScreen = 3000;
const timeToLook = 250;
const notice = { zoom: null, isOpen: false };

const zoomNow = () => Number(settings().zoom) || 1;

export const textSize = () => `${Math.round(zoomNow() * 100)}%`;
export const isUsualSize = () => textSize() === "100%";

export const sizeChoices = [
  { id: "text-smaller", label: "−", value: "app.zoom_out" },
  { id: "text-bigger", label: "+", value: "app.zoom_in" },
  { id: "text-reset", label: "Reset", value: "app.zoom_reset" },
];

export function followTextSize(cx) {
  const zoom = zoomNow();
  const isChanged = notice.zoom !== null && notice.zoom !== zoom;
  notice.zoom = zoom;
  if (!isChanged || notice.isOpen) return;
  notice.isOpen = true;
  cx.spawn(async () => openOverlay({ mod: "bots", kind: "window", width: 170, height: 44, props: { part: "text-size" } }));
}

export class TextSizeNotice {
  init(cx) {
    notice.isOpen = true;
    this.zoom = zoomNow();
    this.changedAt = Date.now();
    const { overlay } = props();
    cx.timer.every(timeToLook, () => this.follow(overlay));
  }

  follow(overlay) {
    if (this.zoom !== zoomNow()) {
      this.zoom = zoomNow();
      this.changedAt = Date.now();
    }
    if (Date.now() - this.changedAt >= timeOnScreen) closeOverlay(overlay);
  }

  close() {
    notice.isOpen = false;
  }

  render() {
    const colors = theme();
    return h_flex()
      .size_full()
      .px(14)
      .items_center()
      .justify_between()
      .bg(colors.popover)
      .child(div().text_size(14).font_semibold().text_color(colors.foreground).child(textSize()))
      .when(!isUsualSize(), (element) => element.child(div()
        .id("text-size-reset")
        .px(10)
        .py(5)
        .rounded(8)
        .cursor_pointer()
        .text_size(12)
        .text_color(colors.muted)
        .hover((style) => style.bg(colors.hover).text_color(colors.foreground))
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_click(() => run("app.zoom_reset"))
        .child("Reset")));
  }
}
