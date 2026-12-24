import { div, svg } from "gpui-kit";
import { setShared, shared } from "herdr";
import { conversationKey, titleOf, togglePinned } from "./conversations.js";

const pinnedKeys = () => shared("bots.pinned") ?? [];

export const isPinned = (key) => pinnedKeys().includes(key);

export const togglePin = (key) => setShared("bots.pinned", togglePinned(pinnedKeys(), key));

export function pinButton(id, conversation, { size, color }) {
  const pinned = isPinned(conversationKey(conversation));
  return div()
    .id(id)
    .role("button")
    .accessibility_label(`${pinned ? "Unpin" : "Pin"} ${titleOf(conversation)}`)
    .flex_none()
    .cursor_pointer()
    .tooltip(pinned ? "Unpin" : "Pin to the top")
    .child(svg("mods/bots/art/pin.svg").size(size).text_color(color));
}
