import { div, svg } from "gpui-kit";
import { ScrollHandle, TextareaState, h_flex, v_flex } from "gpui-base";
import { hc, notify, run, settings, theme } from "herdr";
import { agentButton } from "./agent.js";
import { withActions } from "./actions.js";
import { avatar } from "./avatar.js";
import { descriptionRequest } from "./description.js";
import { awaitsHandoff } from "./handoff.js";
import { MemoryView } from "./memory.js";
import { bubble, centered, markdown, messageField, notice, roundButton, solidButton, submittedText, timed } from "./pieces.js";
import { ProfileView, describeButton } from "./profile.js";
import { readProfile } from "./profiles.js";
import { answerQuestion, waitForQuestion } from "./question.js";
import { messageRequest } from "./requests.js";
import { interruptBot, memoryPath, readBot, selectedBot, startBot, statusLabels, writesSilently } from "./team.js";
import { readTranscript, transcriptsChanged } from "./transcript.js";

const transcriptLines = 400;

function groupEvents(items) {
  return items.reduce((groups, item) => {
    const last = groups.at(-1);
    if (item.kind !== "event") return [...groups, item];
    if (last?.kind !== "events" || item.switched || last.events[0].switched) return [...groups, { kind: "events", id: `group-${item.id}`, time: item.time, events: [item] }];
    return [...groups.slice(0, -1), { ...last, events: [...last.events, item] }];
  }, []);
}

const singleSpaced = (text) => text.replace(/\s+/g, " ").trim();

function withoutRecorded(messages, items) {
  const recorded = items.filter((item) => item.kind === "mine");
  return messages.filter((message) => {
    if (!message.sentAt) return true;
    const index = recorded.findIndex((item) => singleSpaced(item.text) === singleSpaced(message.text) && Date.parse(item.time) >= Math.floor(message.sentAt / 1000) * 1000);
    if (index < 0) return true;
    recorded.splice(index, 1);
    return false;
  });
}

function openTerminal(bot) {
  run("layout.show", { id: "panel" });
  run("pane.focus", { terminal: bot.address });
}

export class BotsChat {
  init(cx) {
    this.name = null;
    this.items = [];
    this.loaded = false;
    this.drafts = {};
    this.outgoing = {};
    this.question = null;
    this.questionKey = null;
    this.status = null;
    this.answering = false;
    this.error = null;
    this.expanded = new Set();
    this.hovered = null;
    this.confirmed = null;
    this.memory = new MemoryView();
    this.memory.init((name, text, cx) => this.request(name, text, null, cx));
    this.showMemory = false;
    this.profile = new ProfileView();
    this.profile.init((name, cx) => this.askDescription(name, cx));
    this.showProfile = false;
    this.scroll = ScrollHandle.new();
    this.message = TextareaState.new({ placeholder: "Message", rows: 1 });
    this.message.set_auto_grow(1, 8);
    this.message.on("submit", (event, cx) => this.submit(event, cx));
    this.message.on("change", (_event, cx) => cx.notify());
    cx.timer.every(1500, (cx) => {
      if (this.loaded && writesSilently(readBot(this.name))) cx.spawn((cx) => this.reload(this.name, cx));
    });
  }

  atEnd() {
    return this.scroll.offset().y + this.scroll.viewport_size().height >= this.scroll.content_size().height - 24;
  }

  async load(name, cx) {
    const follow = !this.loaded || this.atEnd();
    const items = groupEvents(await readTranscript(readBot(name), transcriptLines));
    if (this.name !== name) return;
    this.items = items;
    this.outgoing[name] = withoutRecorded(this.outgoing[name] ?? [], items);
    this.loaded = true;
    this.error = null;
    if (follow) this.scroll.scroll_to_item(items.length + this.outgoing[name].length);
    cx.notify();
  }

  async reload(name, cx) {
    try {
      await this.load(name, cx);
    } catch (error) {
      this.error = error.message;
      cx.notify();
    }
  }

  followStatus(bot, cx) {
    if (this.status === bot.status) return;
    this.status = bot.status;
    if (this.loaded) cx.spawn((cx) => this.reload(bot.name, cx));
  }

  open(name, cx) {
    this.name = name;
    this.items = [];
    this.loaded = false;
    this.error = null;
    this.showProfile = false;
    this.message.focus();
    cx.spawn(async (cx) => {
      this.message.set_value(this.drafts[name] ?? "");
      while (this.name === name) {
        const changed = transcriptsChanged([readBot(name).folder]);
        await this.reload(name, cx);
        await changed;
      }
    });
  }

  submit(event, cx) {
    if (event.shift) return;
    this.send(submittedText(this.message), cx);
  }

  send(text, cx) {
    const bot = readBot(this.name);
    const freeOption = this.freeOption(bot);
    if (text && freeOption >= 0) {
      this.message.set_value("");
      this.answer(bot, freeOption, text, cx);
      return;
    }
    if (!text || !this.canWrite(bot)) return;
    this.showMemory = false;
    this.showProfile = false;
    this.message.set_value("");
    this.enqueue(bot.name, text, null);
    this.scroll.scroll_to_item(this.items.length + this.outgoing[bot.name].length);
    cx.notify();
  }

  enqueue(name, text, source) {
    const message = { kind: "pending", id: `message-${Date.now()}`, time: new Date().toISOString(), text, source, state: "waiting", sentAt: 0 };
    this.outgoing[name] = [...this.outgoingOf(name), message];
    return message;
  }

  request(name, text, source, cx) {
    if (!this.canWrite(readBot(name))) return null;
    const follow = this.name === name && this.atEnd();
    const message = this.enqueue(name, text, source);
    if (follow) this.scroll.scroll_to_item(this.items.length + this.outgoing[name].length);
    cx.notify();
    return message;
  }

  askDescription(name, cx) {
    if (this.outgoingOf(name).some((message) => message.text === descriptionRequest)) return;
    this.request(name, descriptionRequest, null, cx);
  }

  toggleProfile(cx) {
    this.showProfile = !this.showProfile;
    this.showMemory = false;
    if (this.showProfile) this.profile.open(this.name, cx);
    cx.notify();
  }

  requestAbout(name, item) {
    return this.outgoingOf(name).find((message) => message.source === item.id);
  }

  remember(name, item, cx) {
    const key = `remember-${item.id}`;
    if (this.confirmed === key || this.requestAbout(name, item)) return;
    if (this.request(name, messageRequest(memoryPath(readBot(name)), item.text), item.id, cx)) this.confirm(key, cx);
  }

  copy(item, cx) {
    cx.write_to_clipboard(item.text);
    this.confirm(`copy-${item.id}`, cx);
  }

  confirm(key, cx) {
    this.confirmed = key;
    cx.notify();
    cx.timer.after(1500, (cx) => {
      if (this.confirmed !== key) return;
      this.confirmed = null;
      cx.notify();
    });
  }

  hover(id, hovered, cx) {
    if (!hovered && this.hovered !== id) return;
    this.hovered = hovered ? id : null;
    cx.notify();
  }

  outgoingOf(name) {
    return this.outgoing[name] ?? [];
  }

  deliverWaiting(cx) {
    Object.keys(this.outgoing).forEach((name) => {
      const bot = readBot(name);
      const message = this.outgoing[name].find((candidate) => candidate.state !== "sent");
      if (message?.state !== "waiting" || bot.status === "starting" || awaitsHandoff(name) || !this.canWrite(bot)) return;
      message.state = "sending";
      message.sentAt = Date.now();
      cx.spawn((cx) => this.deliver(bot, message, cx));
    });
  }

  async deliver(bot, message, cx) {
    const result = await hc(["send", "--json", "--", bot.address, message.text]);
    message.state = result.code === 0 ? "sent" : "failed";
    if (message.state === "failed") notify({ title: `Your message to ${bot.name} may not have arrived`, body: result.stderr.trim(), level: "error" });
    if (message.state === "sent" && message.text.startsWith("/")) this.outgoing[bot.name] = this.outgoing[bot.name].filter((candidate) => candidate !== message);
    cx.notify();
  }

  interrupt(bot) {
    return interruptBot(bot, () => [...this.items, ...this.outgoingOf(bot.name)].at(-1));
  }

  canWrite(bot) {
    return ["starting", "idle", "working", "done"].includes(bot.status);
  }

  freeOption(bot) {
    if (bot.status !== "blocked" || this.answering) return -1;
    return this.question?.options.findIndex((option) => option.free) ?? -1;
  }

  followQuestion(bot, cx) {
    const key = bot.status === "blocked" ? `${bot.address} ${bot.action}` : null;
    if (key === this.questionKey) return;
    this.questionKey = key;
    this.question = null;
    if (!key) return;
    cx.spawn(async (cx) => {
      const question = await waitForQuestion(bot);
      if (this.questionKey !== key) return;
      this.question = question;
      this.scroll.scroll_to_item(this.items.length + this.outgoingOf(bot.name).length);
      cx.notify();
    });
  }

  answer(bot, index, text, cx) {
    if (this.answering) return;
    const key = this.questionKey;
    this.answering = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const question = await answerQuestion(bot, this.question, index, text);
        if (this.questionKey === key) this.question = question;
      } catch (error) {
        if (text && this.name === bot.name) this.message.set_value(text);
        notify({ title: `Couldn't answer ${bot.name}`, body: error.message, level: "error" });
      }
      this.answering = false;
      cx.notify();
    });
  }

  toggle(id, cx) {
    if (!this.expanded.delete(id)) this.expanded.add(id);
    cx.notify();
  }

  eventLine(id, title, extra, expandable) {
    const colors = theme();
    return h_flex()
      .id(id)
      .py(3)
      .gap(8)
      .items_center()
      .text_size(13)
      .text_color(colors.muted)
      .when(expandable, (element) => element
        .cursor_pointer()
        .hover((style) => style.text_color(colors.foreground))
        .on_click((_event, cx) => this.toggle(id, cx)))
      .child(div().min_w(0).truncate().child(title))
      .children(extra)
      .when(expandable, (element) => element.child(svg(`mods/workspace-chrome/chevron-${this.expanded.has(id) ? "down" : "right"}.svg`).size(12).flex_none().text_color(colors.dim)));
  }

  event(item) {
    const colors = theme();
    const extra = [
      item.changes && div().flex_none().text_color(colors.done).child(`+${item.changes.added}`),
      item.changes && div().flex_none().text_color(colors.blocked).child(`-${item.changes.removed}`),
      item.failed && div().flex_none().text_color(colors.blocked).child("failed"),
    ].filter(Boolean);
    return v_flex()
      .min_w(0)
      .child(this.eventLine(item.id, item.title, extra, Boolean(item.detail)))
      .when(this.expanded.has(item.id), (element) => element.child(div()
        .id(`detail-${item.id}`)
        .my(4)
        .p(12)
        .max_h(260)
        .overflow_y_scroll()
        .rounded(10)
        .bg(colors.raised)
        .text_size(12)
        .font_family(settings().font_family)
        .text_color(colors.muted)
        .child(item.detail)));
  }

  events(group) {
    if (group.events.length === 1) return this.event(group.events[0]);
    const colors = theme();
    const hidden = group.events.length - 1;
    const more = div().flex_none().text_color(colors.dim).child(`and ${hidden} more ${hidden === 1 ? "step" : "steps"}`);
    return v_flex()
      .min_w(0)
      .child(this.eventLine(group.id, (group.events.findLast((item) => item.detail) ?? group.events[0]).title, [more], true))
      .when(this.expanded.has(group.id), (element) => element.child(v_flex()
        .min_w(0)
        .ml(4)
        .pl(14)
        .border_l(1)
        .border_color(colors.border)
        .children(group.events.map((item) => this.event(item)))));
  }

  pending(item) {
    const colors = theme();
    const labels = { waiting: "Will be delivered when the bot is ready", failed: "May not have arrived. Try again" };
    return v_flex()
      .gap(4)
      .child(bubble(item.text))
      .when(Boolean(labels[item.state]), (element) => element.child(h_flex().justify_end().child(div()
        .id(`retry-${item.id}`)
        .text_size(11)
        .text_color(item.state === "failed" ? colors.blocked : colors.dim)
        .when(item.state === "failed", (label) => label.cursor_pointer().on_click((_event, cx) => {
          item.state = "waiting";
          cx.notify();
        }))
        .child(labels[item.state] ?? ""))));
  }

  copyAction(item) {
    const id = `copy-${item.id}`;
    const copied = this.confirmed === id;
    return { id, icon: copied ? "check" : "copy", label: copied ? "Copied" : "Copy", enabled: true, press: (cx) => this.copy(item, cx) };
  }

  rememberAction(bot, item) {
    const id = `remember-${item.id}`;
    const request = this.requestAbout(bot.name, item);
    const asked = this.confirmed === id || Boolean(request);
    const shown = asked && request?.state !== "failed";
    return { id, icon: shown ? "check" : "remember", label: shown ? "Asked to remember" : "Remember", enabled: this.canWrite(bot) && !asked, press: (cx) => this.remember(bot.name, item, cx) };
  }

  row(bot, item, previous) {
    if (item.kind === "events") return timed(item, previous, this.events(item)).pb(14);
    const views = { mine: () => bubble(item.text), pending: () => this.pending(item), reply: () => markdown(item.id, item.text) };
    const actions = item.kind === "pending" ? [this.copyAction(item)] : [this.copyAction(item), this.rememberAction(bot, item)];
    return timed(item, previous, withActions(views[item.kind](), this.hovered === item.id, actions))
      .id(`row-${item.id}`)
      .pb(14)
      .on_hover((hovered, cx) => this.hover(item.id, hovered, cx));
  }

  activity(bot) {
    const colors = theme();
    return centered(h_flex()
      .gap(10)
      .items_center()
      .child(avatar(bot, 28))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(colors.muted).child(bot.action ?? statusLabels[bot.status])));
  }

  empty(bot) {
    const colors = theme();
    const { role, description } = readProfile(bot.name);
    const summary = role ?? (description ? null : "No conversation yet");
    return v_flex()
      .flex_1()
      .min_h(0)
      .px(24)
      .items_center()
      .justify_center()
      .gap(14)
      .child(avatar(bot, 88))
      .child(div().text_size(16).font_semibold().text_color(colors.foreground).child(bot.name))
      .when(Boolean(summary), (element) => element.child(div().max_w(420).text_center().text_size(13).text_color(colors.muted).child(summary ?? "")))
      .when(Boolean(description), (element) => element.child(div()
        .id("empty-description")
        .max_w(420)
        .max_h(200)
        .overflow_y_scroll()
        .text_center()
        .text_size(13)
        .text_color(colors.foreground)
        .child(description ?? "")))
      .when(!description && this.canWrite(bot), (element) => element.child(describeButton(bot, (cx) => this.askDescription(bot.name, cx))));
  }

  timeline(bot) {
    const active = bot.status === "working" || bot.status === "starting";
    const items = [...this.items, ...this.outgoingOf(bot.name)];
    return v_flex()
      .id(`timeline-${bot.name}`)
      .flex_1()
      .min_h(0)
      .pt(12)
      .overflow_y_scroll()
      .track_scroll(this.scroll)
      .children(items.map((item, index) => this.row(bot, item, items[index - 1])))
      .child(div().min_h(1).flex_none().when(active, (element) => element.child(this.activity(bot))));
  }

  optionButton(bot, option, index) {
    const colors = theme();
    const mark = option.checked ? "✓" : "";
    return h_flex()
      .id(`option-${index}`)
      .w_full()
      .px(12)
      .py(8)
      .gap(10)
      .items_center()
      .rounded(10)
      .border(1)
      .border_color(option.checked ? colors.foreground : colors.border)
      .when(!this.answering, (element) => element
        .cursor_pointer()
        .hover((style) => style.bg(colors.hover))
        .on_click((_event, cx) => this.answer(bot, index, null, cx)))
      .child(v_flex()
        .flex_1()
        .min_w(0)
        .child(div().text_size(13).text_color(colors.foreground).child(option.label))
        .when(Boolean(option.description), (element) => element.child(div().text_size(12).text_color(colors.muted).child(option.description))))
      .when(option.checked !== null, (element) => element.child(div().w(16).flex_none().text_size(13).text_color(colors.foreground).child(mark)));
  }

  questionCard(bot) {
    const colors = theme();
    const { text, options } = this.question;
    return v_flex()
      .w_full()
      .p(14)
      .gap(10)
      .rounded(16)
      .bg(colors.raised)
      .opacity(this.answering ? 0.6 : 1)
      .child(h_flex()
        .justify_between()
        .items_center()
        .child(div().text_size(13).font_semibold().text_color(colors.foreground).child(`${bot.name} needs you`))
        .child(div()
          .id("open-terminal")
          .cursor_pointer()
          .text_size(12)
          .text_color(colors.muted)
          .hover((style) => style.text_color(colors.foreground))
          .on_click(() => openTerminal(bot))
          .child("Open terminal")))
      .child(div()
        .id("question-text")
        .max_h(220)
        .overflow_y_scroll()
        .text_size(13)
        .text_color(colors.foreground)
        .child(text))
      .child(v_flex().gap(6).children(options.map((option, index) => option.free || option.hidden ? null : this.optionButton(bot, option, index)).filter(Boolean)))
      .when(options.some((option) => option.free), (element) => element.child(div().text_size(12).text_color(colors.muted).child("Or type another answer below.")));
  }

  blockedNotice(bot) {
    if (this.question) return this.questionCard(bot);
    return notice(`${bot.name} needs you`, solidButton("open-terminal", "Open terminal").on_click(() => openTerminal(bot)));
  }

  composer(bot) {
    const enabled = this.canWrite(bot) || this.freeOption(bot) >= 0;
    const written = Boolean(this.message.value().trim());
    const ready = enabled && written;
    const stoppable = bot.status === "working" && !written;
    const button = stoppable ? roundButton("stop", "Stop", true, (cx) => cx.spawn(() => this.interrupt(bot))) : roundButton("send", "Send", ready, (cx) => this.send(this.message.value().trim(), cx));
    return messageField(this.message, enabled, button);
  }

  footer(bot) {
    if (bot.status === "offline") return notice(`${bot.name} is offline`, solidButton("start", "Start").on_click((_event, cx) => cx.spawn(() => startBot(bot))));
    return v_flex()
      .gap(8)
      .when(Boolean(this.error), (element) => element.child(div().text_size(12).text_color(theme().blocked).child(`Couldn't read the conversation: ${this.error}`)))
      .when(bot.status === "blocked", (element) => element.child(this.blockedNotice(bot)))
      .child(this.composer(bot));
  }

  header(bot) {
    const colors = theme();
    return h_flex()
      .h(52)
      .px(18)
      .flex_none()
      .items_center()
      .justify_between()
      .child(h_flex()
        .flex_1()
        .min_w(0)
        .gap(4)
        .items_center()
        .child(this.profileButton(bot))
        .child(agentButton(bot)))
      .child(h_flex().flex_none().gap(4)
        .child(this.headerButton("toggle-memory", this.showMemory ? "Back to the conversation" : "Memory", "file-text", this.showMemory ? colors.foreground : colors.muted, (cx) => {
          this.showMemory = !this.showMemory;
          this.showProfile = false;
          cx.notify();
        }))
        .child(this.headerButton("toggle-computer", "Show or hide the computer", "monitor", bot.status === "working" ? colors.working : colors.muted, () => run("layout.toggle", { id: "panel" }))));
  }

  profileButton(bot) {
    const colors = theme();
    const { role } = readProfile(bot.name);
    return h_flex()
      .id("toggle-profile")
      .min_w(0)
      .ml(-6)
      .px(6)
      .py(4)
      .gap(8)
      .items_center()
      .rounded(8)
      .cursor_pointer()
      .role("button")
      .accessibility_label(`Profile of ${bot.name}`)
      .tooltip(this.showProfile ? "Back to the conversation" : "Profile")
      .hover((style) => style.bg(colors.hover))
      .on_click((_event, cx) => this.toggleProfile(cx))
      .child(avatar(bot, 26))
      .child(div().min_w(0).truncate().text_size(15).font_semibold().text_color(colors.foreground).child(bot.name))
      .when(Boolean(role), (element) => element.child(div().min_w(0).truncate().text_size(12).text_color(colors.muted).child(role ?? "")));
  }

  headerButton(id, label, icon, color, press) {
    return div()
      .id(id)
      .p(7)
      .rounded(8)
      .cursor_pointer()
      .tooltip(label)
      .hover((style) => style.bg(theme().hover))
      .on_click((_event, cx) => press(cx))
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(17).text_color(color));
  }

  body(bot, cx) {
    if (this.showMemory) return this.memory.render(bot, this.canWrite(bot), cx);
    if (this.showProfile) return this.profile.render(bot, this.canWrite(bot), this.items, this.outgoingOf(bot.name));
    if (this.loaded && !this.items.length && !this.outgoingOf(bot.name).length) return this.empty(bot);
    return this.timeline(bot);
  }

  render(cx) {
    const name = selectedBot();
    const root = v_flex().size_full().bg(theme().background);
    if (this.name && this.name === name) this.drafts[name] = this.message.value();
    if (name && this.name !== name) this.open(name, cx);
    if (!name) return root;
    this.deliverWaiting(cx);
    this.memory.followRequests();
    const bot = readBot(name);
    this.followQuestion(bot, cx);
    this.followStatus(bot, cx);
    return root
      .child(this.header(bot))
      .child(this.body(bot, cx))
      .child(centered(this.footer(bot)).pt(12).pb(18));
  }
}
