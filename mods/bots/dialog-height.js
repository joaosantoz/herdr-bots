import { settings } from "herdr";

const largestShare = 0.95;

export function fittingHeight(height) {
  const zoom = Number(settings().zoom) || 1;
  const available = globalThis.window?.viewport_size?.().height;
  return height * zoom > available * largestShare ? largestShare : height;
}
