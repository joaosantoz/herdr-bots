import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { keepDraft, readDraft, saveDraft } from "./drafts.js";
import { theme } from "./drawing.js";
import { typedView } from "./labels.js";
import { centered, messageField, quietButton, restoreText, roundButton } from "./pieces.js";
import { addNote, changeNote, fittingNotes, notesVersion, readNotes, removeNote, restoreNote } from "./team-notes.js";
import { shortTime } from "./team.js";
import { shownName } from "./names.js";

const originOf = ({ author, source, place, edited, edited_by: editor, time }) => [
  shownName(author) || "You",
  shortTime(time),
  edited && `edited by ${shownName(editor) || "you"}`,
  author && `${source} ${place}`,
].filter(Boolean).join(" · ");

export class TeamNotes {
  init() {
    this.version = null;
    this.notes = [];
    this.loaded = false;
    this.readError = null;
    this.editing = null;
    this.removedHere = new Set();
    this.showRemoved = false;
    this.saving = false;
    this.error = null;
    this.added = InputState.new({ placeholder: "Add a note for the whole team…" });
    this.edited = InputState.new({ placeholder: "Team note" });
    this.added.on("change", (_event, cx) => {
      keepDraft("team-note", this.added.value() || null);
      this.typed(cx);
    });
    this.edited.on("change", (_event, cx) => {
      if (this.editing) this.keepEdit();
      this.typed(cx);
    });
    restoreText(this.added, readDraft("team-note") ?? "");
    this.added.on("submit", (_event, cx) => this.add(cx));
    this.edited.on("submit", (_event, cx) => this.saveEdit(cx));
  }

  typed(cx) {
    this.error = null;
    cx.notify();
  }

  follow(cx) {
    const version = notesVersion();
    if (this.version === version) return;
    this.version = version;
    cx.spawn((cx) => this.load(version, cx));
  }

  async load(version, cx) {
    try {
      const notes = await readNotes();
      if (this.version !== version) return;
      this.notes = notes;
      this.loaded = true;
      this.readError = null;
    } catch (error) {
      this.readError = `Couldn't read the team notes: ${error.message}`;
    }
    cx.notify();
  }

  finish(change, cx) {
    if (this.saving) return;
    this.saving = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await change();
      } catch (error) {
        this.error = error.message;
      }
      this.saving = false;
      cx.notify();
    });
  }

  add(cx) {
    const text = this.added.value();
    if (!text.trim()) return;
    this.finish(async () => {
      await addNote(text);
      if (this.added.value() !== text) return;
      this.added.set_value("");
      saveDraft("team-note", null);
    }, cx);
  }

  edit(note, cx) {
    this.editing = note;
    const draft = readDraft(`team-note ${note.id}`);
    this.base = draft?.from ?? note.text;
    restoreText(this.edited, draft?.text ?? note.text);
    this.edited.focus();
    this.typed(cx);
  }

  keepEdit() {
    const text = this.edited.value();
    keepDraft(`team-note ${this.editing.id}`, text === this.base ? null : { text, from: this.base });
  }

  keepMine(note, cx) {
    this.base = note.text;
    this.keepEdit();
    this.typed(cx);
  }

  changedNotice(note) {
    if (note.text === this.base) return [];
    const text = `This note changed after you started editing. It now says: ${note.text}`;
    return [
      div().px(16).text_size(12).text_color(theme().blocked).child(text),
      h_flex().px(16).child(quietButton("keep-my-edit", "Keep my text", (cx) => this.keepMine(note, cx))),
    ];
  }

  leaveEdit(cx) {
    saveDraft(`team-note ${this.editing.id}`, null);
    this.editing = null;
    this.typed(cx);
  }

  saveEdit(cx) {
    const note = this.editing;
    if (!note) return;
    this.finish(async () => {
      const text = this.edited.value();
      const saved = await changeNote({ id: note.id, text: this.base }, text);
      if (this.editing !== note) return;
      if (this.edited.value() !== text) return this.continueEdit(saved);
      saveDraft(`team-note ${note.id}`, null);
      this.editing = null;
    }, cx);
  }

  continueEdit(saved) {
    this.base = saved;
    this.keepEdit();
  }

  remove(note, cx) {
    this.finish(async () => {
      await removeNote(note.id);
      this.removedHere.add(note.id);
    }, cx);
  }

  buttons(note) {
    if (note.removed) return [quietButton(`undo-note-${note.id}`, "Undo", (cx) => this.finish(() => restoreNote(note.id), cx))];
    if (this.editing) return [];
    return [
      quietButton(`edit-note-${note.id}`, "Edit", (cx) => this.edit(note, cx)),
      quietButton(`remove-note-${note.id}`, "Remove", (cx) => this.remove(note, cx)),
    ];
  }

  problem() {
    const text = this.error ?? this.readError;
    return text ? [div().px(16).text_size(12).text_color(theme().blocked).child(text)] : [];
  }

  editor(note) {
    const ready = Boolean(this.edited.value().trim()) && !this.saving && note.text === this.base;
    return v_flex()
      .id(`editing-note-${note.id}`)
      .gap(6)
      .child(messageField(this.edited, true, roundButton("check", "Save", ready, (cx) => this.saveEdit(cx)), Input))
      .children(this.changedNotice(note))
      .children(this.problem())
      .child(h_flex().px(16).child(quietButton("cancel-edit", "Cancel", (cx) => this.leaveEdit(cx))));
  }

  row(note) {
    const colors = theme();
    if (this.editing?.id === note.id) return this.editor(note);
    return v_flex()
      .id(`team-note-${note.id}`)
      .min_w(0)
      .gap(3)
      .child(div().min_w(0).text_size(14).text_color(note.removed ? colors.dim : colors.foreground).child(typedView(`note-text-${note.id}`, note.text)))
      .child(h_flex()
        .gap(12)
        .items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(colors.muted).child(note.removed ? `Removed${note.removed_by ? ` by ${shownName(note.removed_by)}` : ""} · ${originOf(note)}` : originOf(note)))
        .children(this.buttons(note)));
  }

  isShown(note) {
    return !note.removed || this.showRemoved || this.removedHere.has(note.id) || this.editing?.id === note.id;
  }

  title(removed) {
    return h_flex()
      .gap(12)
      .items_center()
      .child(div().flex_1().text_size(12).font_semibold().text_color(theme().muted).child("Shared: team notes"))
      .when(removed > 0, (element) => element.child(quietButton("toggle-removed", this.showRemoved ? "Hide removed" : `Removed (${removed})`, (cx) => {
        this.showRemoved = !this.showRemoved;
        this.removedHere.clear();
        cx.notify();
      })));
  }

  render(cx) {
    const colors = theme();
    this.follow(cx);
    const current = this.notes.filter((note) => !note.removed);
    const shown = this.notes.filter((note) => this.isShown(note));
    const sent = fittingNotes(current).length;
    const ready = Boolean(this.added.value().trim()) && !this.saving;
    return centered(v_flex()
      .id("team-notes")
      .min_w(0)
      .gap(12)
      .child(this.title(this.notes.length - current.length))
      .child(messageField(this.added, true, roundButton("send", "Add team note", ready, (cx) => this.add(cx)), Input))
      .children(this.editing ? [] : this.problem())
      .when(this.loaded && !shown.length, (element) => element.child(div().text_size(13).text_color(colors.dim).child("Nothing saved yet")))
      .when(sent < current.length, (element) => element.child(div().text_size(12).text_color(colors.muted).child(`Bots receive only the ${sent} notes changed last. Remove or shorten some to fit the others.`)))
      .children(shown.map((note) => this.row(note))));
  }
}
