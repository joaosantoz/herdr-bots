import { div, svg } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { readdir } from "fs/promises";
import { closeOverlay, openOverlay, props } from "herdr";
import { fewestMembers, folderName, form, mostMembers } from "./create.js";
import { theme } from "./drawing.js";
import { choiceButton } from "./pieces.js";
import { moveDraft, roomDraft } from "./drafts.js";
import { quoteKey } from "./quotes.js";
import { changeRoom, deleteRoom, roomMembers } from "./rooms.js";
import { botsRoot } from "./team.js";
import { inShownOrder, shownName } from "./names.js";

export function openSettings(room) {
  openOverlay({ mod: "bots", kind: "dialog", width: 400, height: 330, props: { part: "settings", room, botsRoot: props()?.botsRoot } });
}

export function settingsButton(room) {
  const colors = theme();
  return div()
    .id("room-settings")
    .p(7)
    .flex_none()
    .rounded(8)
    .cursor_pointer()
    .tooltip("Room settings")
    .hover((style) => style.bg(colors.hover))
    .on_click(() => openSettings(room))
    .child(svg("mods/bots/art/settings.svg").size(17).text_color(colors.muted));
}

export class RoomSettings {
  init(cx) {
    this.room = props().room;
    this.members = roomMembers(this.room);
    this.choices = this.members;
    this.bots = [];
    this.error = null;
    this.confirming = false;
    this.saving = false;
    this.name = InputState.new({ placeholder: "Room name", value: this.room });
    this.name.on("change", (_event, cx) => this.edited(cx));
    this.name.on("submit", (_event, cx) => this.save(cx));
    this.name.focus();
    cx.spawn((cx) => this.loadBots(cx));
  }

  async loadBots(cx) {
    try {
      const entries = await readdir(botsRoot(), { withFileTypes: true });
      this.bots = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name);
      this.choices = [...new Set([...this.bots, ...this.choices])];
    } catch {
      this.error = `Couldn't open ${botsRoot()}`;
    }
    cx.notify();
  }

  edited(cx) {
    this.error = null;
    this.confirming = false;
    cx.notify();
  }

  toggle(name, cx) {
    this.members = this.members.includes(name) ? this.members.filter((member) => member !== name) : [...this.members, name];
    this.edited(cx);
  }

  ready() {
    return Boolean(folderName(this.name.value()) && this.members.length >= fewestMembers && this.members.length <= mostMembers && !this.saving);
  }

  finish(change, cx) {
    const overlay = props().overlay;
    this.saving = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await change();
        closeOverlay(overlay);
      } catch (error) {
        this.error = error.message;
      }
      this.saving = false;
      cx.notify();
    });
  }

  save(cx) {
    if (!this.ready()) return;
    const name = folderName(this.name.value());
    this.finish(async () => {
      await changeRoom(this.room, name, this.members);
      moveDraft(roomDraft(this.room), roomDraft(name));
      moveDraft(quoteKey(roomDraft(this.room)), quoteKey(roomDraft(name)));
    }, cx);
  }

  remove(cx) {
    if (this.saving) return;
    if (!this.confirming) {
      this.confirming = true;
      cx.notify();
      return;
    }
    this.finish(async () => {
      await deleteRoom(this.room, this.bots[0] ?? null);
      moveDraft(roomDraft(this.room), null);
      moveDraft(quoteKey(roomDraft(this.room)), null);
    }, cx);
  }

  removeButton() {
    const colors = theme();
    return div()
      .id("delete-room")
      .cursor_pointer()
      .text_size(12)
      .text_color(this.confirming ? colors.blocked : colors.muted)
      .hover((style) => style.text_color(this.confirming ? colors.blocked : colors.foreground))
      .on_click((event, cx) => {
        if (event.click_count < 2) this.remove(cx);
      })
      .child(this.confirming ? "Press again to delete" : "Delete room");
  }

  render() {
    const typed = this.name.value().trim();
    const name = folderName(typed);
    const hint = name && name !== typed ? `It will be named ${name}` : `Choose ${fewestMembers} to ${mostMembers} bots`;
    const choices = this.choices.toSorted(inShownOrder).map((bot) => choiceButton(`member-${bot}`, shownName(bot), this.members.includes(bot), (cx) => this.toggle(bot, cx)));
    return v_flex()
      .size_full()
      .p(20)
      .gap(14)
      .bg(theme().popover)
      .child(h_flex()
        .flex_none()
        .items_center()
        .justify_between()
        .child(div().text_size(15).font_semibold().text_color(theme().foreground).child("Room settings"))
        .child(this.removeButton()))
      .child(form([Input.new(this.name)], choices, this.error, hint, this.ready(), "Save", (cx) => this.save(cx)));
  }
}
