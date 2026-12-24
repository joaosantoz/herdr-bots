import { div, svg } from "gpui-kit";
import { window } from "herdr";
import { theme } from "./drawing.js";

export const arcGap = 3;
const motions = [
  { status: "blocked", color: "blocked", period: 600 },
  { status: "working", color: "working", period: 900 },
  { status: "starting", color: "muted", period: 1800 },
];

export function arcFor(statuses, size) {
  const motion = motions.find(({ status }) => statuses.includes(status));
  if (!motion || window()?.visible === false) return null;
  const arc = svg("mods/bots/art/arc.svg").size(size + 2 * arcGap).text_color(theme()[motion.color]);
  return div().absolute().left(-arcGap).top(-arcGap).child(arc.spin(motion.period));
}

// Herdr paints a turning arc above everything in its view, unless some element of the view changes its opacity on hover.
export const coversArcs = (element) => element.hover((style) => style.opacity(1));
