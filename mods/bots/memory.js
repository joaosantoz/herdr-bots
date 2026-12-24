import { div } from "gpui-kit";
import { Input, InputState, v_flex } from "gpui-base";
import { exists, readdir } from "fs/promises";
import { readTextFile, watchFolder } from "herdr";
import { shownState } from "./direct-messages.js";
import { keepDraft, noteDraft, readDraft, saveDraft } from "./drafts.js";
import { theme } from "./drawing.js";
import { centered, markdown, messageField, restoreText, roundButton } from "./pieces.js";
import { noteRequest, requestStatus } from "./requests.js";
import { TeamNotes } from "./team-notes-view.js";
import { botsRoot, memoryPath, readBot, selectedBot } from "./team.js";
import { shownName } from "./names.js";

const instructionFiles = ["AGENTS.md", "CLAUDE.md"];

async function readDocument(title, path) {
  const text = (await exists(path)) ? (await readTextFile(path)).trim() : "";
  return { title, path, text };
}

async function readDocuments(bot) {
  const entries = await readdir(botsRoot());
  const shared = entries.filter((name) => name.endsWith(".md") && !instructionFiles.includes(name)).sort();
  return Promise.all([
    readDocument(`What ${shownName(bot.name)} remembers`, memoryPath(bot)),
    ...shared.map((name) => readDocument(`Shared: ${name}`, `${botsRoot()}/${name}`)),
  ]);
}

export class MemoryView {
  init(ask) {
    this.ask = ask;
    this.filled = null;
    this.requests = {};
    this.note = InputState.new({ placeholder: "Add something to remember…" });
    this.note.on("submit", (_event, cx) => this.submit(cx));
    this.note.on("change", (_event, cx) => cx.notify());
    this.teamNotes = new TeamNotes();
    this.teamNotes.init();
  }

  forget(name) {
    delete this.requests[name];
    if (this.name === name) this.name = null;
    if (this.filled === name) this.filled = null;
  }

  submit(cx) {
    const text = this.note.value().trim();
    const message = text && this.ask(this.name, noteRequest(memoryPath(readBot(this.name)), text), cx);
    if (!message) return;
    this.note.set_value("");
    saveDraft(noteDraft(this.name), null);
    this.requests[this.name] = { message, started: false };
    cx.notify();
  }

  followRequests() {
    Object.entries(this.requests).filter(([, request]) => request.message.state === "removed").forEach(([name]) => delete this.requests[name]);
    Object.entries(this.requests).filter(([, request]) => request.message.state === "sent").forEach(([name, request]) => {
      const { status } = readBot(name);
      if (status === "working") request.started = true;
      if (request.started && ["idle", "done", "offline"].includes(status)) delete this.requests[name];
    });
  }

  open(bot, cx) {
    this.name = bot.name;
    this.filled = null;
    this.documents = [];
    this.error = null;
    cx.spawn(async (cx) => {
      this.note.set_value(readDraft(noteDraft(bot.name)) ?? "");
      this.filled = bot.name;
      await null;
      if (this.name !== bot.name) return;
      restoreText(this.note, this.note.value());
      while (this.name === bot.name && selectedBot() === bot.name) {
        const changed = watchFolder(botsRoot());
        await this.load(bot, cx);
        await changed;
      }
      if (this.name === bot.name) this.name = null;
    });
  }

  async load(bot, cx) {
    try {
      const documents = await readDocuments(bot);
      if (this.name !== bot.name) return;
      this.documents = documents;
      this.error = null;
    } catch (error) {
      this.error = `Couldn't read the memory: ${error.message}`;
    }
    cx.notify();
  }

  document({ title, path, text }) {
    const colors = theme();
    return centered(v_flex()
      .min_w(0)
      .gap(8)
      .child(div().text_size(12).font_semibold().text_color(colors.muted).child(title))
      .child(text ? markdown(path, text) : div().text_size(13).text_color(colors.dim).child("Nothing saved yet")));
  }

  noteField(bot, enabled, outgoing) {
    const request = this.requests[bot.name];
    const state = request && shownState(bot.name, outgoing, request.message);
    const ready = enabled && Boolean(this.note.value().trim());
    return centered(v_flex()
      .id("memory-note")
      .gap(6)
      .child(messageField(this.note, enabled, roundButton("send", "Ask to remember", ready, (cx) => this.submit(cx)), Input))
      .when(Boolean(request), (element) => element.child(div().px(16).text_size(12).text_color(theme().muted).child(requestStatus(bot.name, state, bot.status)))));
  }

  render(bot, enabled, outgoing, cx) {
    if (this.filled === bot.name) keepDraft(noteDraft(bot.name), this.note.value() || null);
    if (this.name !== bot.name) this.open(bot, cx);
    return v_flex()
      .flex_1()
      .min_h(0)
      .pt(12)
      .gap(16)
      .child(this.noteField(bot, enabled, outgoing))
      .child(this.documentList(bot, cx));
  }

  documentList(bot, cx) {
    const [own, ...shared] = this.documents;
    return v_flex()
      .id(`memory-${bot.name}`)
      .flex_1()
      .min_h(0)
      .gap(28)
      .overflow_y_scroll()
      .when(Boolean(this.error), (element) => element.child(centered(div().text_size(13).text_color(theme().blocked).child(this.error ?? ""))))
      .when(Boolean(own), (element) => element.child(this.document(own)))
      .child(this.teamNotes.render(cx))
      .children(shared.map((document) => this.document(document)));
  }
}
