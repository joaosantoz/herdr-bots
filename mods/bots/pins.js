import { div, svg } from "gpui-kit";
import { setShared, shared, theme } from "herdr";
import { conversationKey, togglePinned } from "./conversations.js";

const pinnedKeys = () => shared("bots.pinned") ?? [];

export const isPinned = (key) => pinnedKeys().includes(key);

export const togglePin = (key) => setShared("bots.pinned", togglePinned(pinnedKeys(), key));

export function pinButton(id, conversation, { size, color }) {
  const pinned = isPinned(conversationKey(conversation));
  return div()
    .id(id)
    .role("button")
    .accessibility_label(`${pinned ? "Unpin" : "Pin"} ${conversation.name}`)
    .flex_none()
    .cursor_pointer()
    .tooltip(pinned ? "Unpin" : "Pin to the top")
    .child(svg("mods/bots/art/pin.svg").size(size).text_color(color));
}

export function headerPin(conversation) {
  const colors = theme();
  const key = conversationKey(conversation);
  const pinned = isPinned(key);
  return pinButton("toggle-pin", conversation, { size: 17, color: pinned ? colors.foreground : colors.muted })
    .p(7)
    .rounded(8)
    .when(pinned, (element) => element.bg(colors.selected))
    .hover((style) => style.bg(colors.hover))
    .on_click(() => togglePin(key));
}
