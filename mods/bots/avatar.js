import { div, svg } from "gpui-kit";
import { theme, window } from "herdr";

const bodyColors = ["ansi1", "ansi2", "ansi3", "ansi4", "ansi5", "ansi6"];
const eyesFor = { working: "working", blocked: "blocked", done: "done", offline: "offline" };
const motionFor = {
  idle: { from: 0, to: 0.015, period: 4200 },
  starting: { from: 0, to: 0.03, period: 1800 },
  working: { from: 0.02, to: -0.06, period: 620 },
  blocked: { from: 0.03, to: -0.09, period: 380 },
};

function numberFrom(name) {
  const total = [...name].reduce((sum, letter) => Math.imul(sum ^ letter.codePointAt(0), 16777619), 2166136261);
  const mixed = Math.imul(total ^ (total >>> 15), 2246822507);
  return (mixed ^ (mixed >>> 13)) >>> 0;
}

function layer(file, size, color) {
  return div().absolute().left(0).top(0).child(svg(`mods/bots/art/${file}.svg`).size(size).text_color(color));
}

export function avatar(bot, size) {
  const colors = theme();
  const seed = numberFrom(bot.name);
  const motion = motionFor[bot.status];
  const figure = div()
    .absolute()
    .left(0)
    .top(0)
    .size(size)
    .child(layer(`body-${seed % 5}`, size, colors[bodyColors[(seed >>> 8) % bodyColors.length]]))
    .child(layer(`eyes-${eyesFor[bot.status] ?? "open"}`, size, colors.background))
    .child(layer(`extra-${(seed >>> 17) % 8}`, size, colors.foreground));
  return div()
    .id(`avatar-${bot.name}-${size}`)
    .relative()
    .size(size)
    .flex_none()
    .opacity(bot.status === "offline" ? 0.45 : 1)
    .transition("opacity", 400)
    .child(figure.when(Boolean(motion) && window()?.visible !== false, (element) => element.loop("top", { from: motion.from * size, to: motion.to * size, period: motion.period })));
}
