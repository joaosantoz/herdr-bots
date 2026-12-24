import { div, svg } from "gpui-kit";
import { theme, window } from "herdr";
import { lookOf } from "./look.js";
import { readProfile } from "./profiles.js";

const eyesFor = { working: "working", blocked: "blocked", done: "done", offline: "offline" };
const mustache = "11";
const motionFor = {
  starting: { from: 0, to: 0.03, period: 1800 },
  working: { from: 0.02, to: -0.06, period: 620 },
  blocked: { from: 0.03, to: -0.09, period: 380 },
};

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

export function avatar(bot, size, look = lookOf(bot.name, readProfile(bot.name)), isWorkingHere = false) {
  const motion = bot.status !== "working" || isWorkingHere ? motionFor[bot.status] : undefined;
  const figure = drawing(look, eyesFor[bot.status] ?? "open", size);
  return div()
    .id(`avatar-${bot.name}-${size}`)
    .relative()
    .size(size)
    .flex_none()
    .opacity(bot.status === "offline" ? 0.45 : 1)
    .transition("opacity", 400)
    .child(figure.when(Boolean(motion) && window()?.visible !== false, (element) => element.loop("top", { from: motion.from * size, to: motion.to * size, period: motion.period })));
}
