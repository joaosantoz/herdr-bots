import { div, svg } from "gpui-kit";
import { theme } from "./drawing.js";
import { lookOf } from "./look.js";
import { arcFor } from "./motions.js";
import { drawnProfile } from "./profiles.js";

const eyesFor = { working: "working", blocked: "blocked", done: "done", offline: "offline" };
const mustache = "11";

function layer(file, size, color) {
  return div().absolute().left(0).top(0).child(svg(`mods/bots/art/${file}.svg`).size(size).text_color(color));
}

export function drawing(look, eyes, size) {
  const colors = theme();
  return div()
    .absolute()
    .left(0)
    .top(0)
    .size(size)
    .child(layer(`body-${look.body}`, size, colors[look.color]))
    .child(layer(`eyes-${eyes}`, size, colors.background))
    .when(look.extra !== "none", (element) => element.child(layer(`extra-${look.extra}`, size, look.extra === mustache ? colors.background : colors.foreground)));
}

export const motionOf = (bot, isWorkingHere) => (bot.status !== "working" || isWorkingHere ? bot.status : null);

export function stillAvatar(bot, size, look = lookOf(bot.name, drawnProfile(bot.name))) {
  return div()
    .id(`avatar-${bot.name}-${size}`)
    .relative()
    .size(size)
    .flex_none()
    .opacity(bot.status === "offline" ? 0.45 : 1)
    .transition("opacity", 400)
    .child(drawing(look, eyesFor[bot.status] ?? "open", size));
}

export function avatar(bot, size, look = undefined, isWorkingHere = false) {
  const arc = arcFor([motionOf(bot, isWorkingHere)], size);
  return stillAvatar(bot, size, look).when(Boolean(arc), (element) => element.child(arc));
}
