import { div } from "gpui-kit";
import { Input, InputState, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { home } from "herdr";
import { keepDraft, profileDraft, readDraft, saveDraft } from "./drafts.js";
import { openAgent } from "./agent.js";
import { avatar, drawing } from "./avatar.js";
import { categoriesOfOthers, categoryFrom } from "./categories.js";
import { descriptionRequest, descriptionTurn, longestDescription } from "./description.js";
import { theme } from "./drawing.js";
import { takesFolders } from "./extra-folders.js";
import { ExtraFoldersView } from "./extra-folders-view.js";
import { lookChoices, lookOf, surprisingLook, unchosenLook } from "./look.js";
import { ModelHistory } from "./model-history.js";
import { OrderHistory } from "./order-history.js";
import { allow, hasPermission, permissionChoices, refuse } from "./permissions.js";
import { centered, choiceButton, notice, quietButton, solidButton, restoreText } from "./pieces.js";
import { readProfile, saveName, saveProfile } from "./profiles.js";
import { shownState } from "./direct-messages.js";
import { requestStatus } from "./requests.js";
import { roomsOf } from "./rooms.js";
import { agentNames, selectRoom } from "./team.js";
import { openDuplicate, openSaveTemplate } from "./template-dialog.js";
import { ToolsView } from "./tools-view.js";
import { accountLimits, limitWarning, reachedLimit, usageSection } from "./usage-view.js";
import { givenName, shownName } from "./names.js";

const partTitles = { color: "Color", body: "Body", extra: "Accessory" };

export const describeButton = (bot, press) => choiceButton("describe", `Ask ${shownName(bot.name)} to describe its job`, false, press);

const typedFields = ["name", "role", "description", "category"];

const only = (profile, fields) => Object.fromEntries(fields.map((field) => [field, profile[field]]));

const savedFields = (bot) => ({ ...readProfile(bot), name: givenName(bot) });

function unsavedFields(name, draft) {
  const profile = savedFields(name);
  return Object.fromEntries(Object.entries(draft).filter(([field, value]) => (value ?? "").trim() !== (profile[field] ?? "").trim()));
}

function inputBox(element) {
  const colors = theme();
  return div().px(12).py(8).rounded(9).bg(colors.raised).text_size(14).text_color(colors.foreground).child(element.w_full());
}

function detail(label, content) {
  const colors = theme();
  return h_flex()
    .gap(12)
    .items_center()
    .text_size(13)
    .child(div().w(80).flex_none().text_color(colors.muted).child(label))
    .child(div().flex_1().min_w(0).text_color(colors.foreground).child(content));
}

function sample(part, option, look) {
  if (part === "color") return div().size(24).rounded(12).bg(theme()[option.id]);
  return div().relative().size(40).child(drawing(look, "open", 40));
}

function agentDetail(bot) {
  const colors = theme();
  const warning = limitWarning(bot);
  const agent = agentNames[bot.agent] ?? bot.agent;
  if (!warning) return agent;
  return h_flex()
    .flex_wrap()
    .gap(10)
    .items_center()
    .child(agent)
    .child(div().min_w(0).text_color(colors.blocked).child([warning, reachedLimit(bot)?.text].filter(Boolean).join(" · ")))
    .child(choiceButton("profile-change-agent", "Change agent", false, () => openAgent(bot)));
}

export class ProfileView {
  init(ask) {
    this.ask = ask;
    this.name = null;
    this.saving = false;
    this.error = null;
    this.permissionError = null;
    this.models = new ModelHistory();
    this.models.init();
    this.orders = new OrderHistory();
    this.folders = new ExtraFoldersView();
    this.folders.init();
    this.tools = new ToolsView();
    this.tools.init();
    this.givenName = InputState.new({ placeholder: "Name" });
    this.role = InputState.new({ placeholder: "Role" });
    this.category = InputState.new({ placeholder: "Write a new category" });
    this.description = TextareaState.new({ placeholder: "What this bot does and when to call it", rows: 2 });
    this.description.set_auto_grow(2, 8);
    this.givenName.on("change", (_event, cx) => this.change({ name: this.givenName.value() }, cx));
    this.givenName.on("submit", (_event, cx) => this.save(cx));
    this.role.on("change", (_event, cx) => this.change({ role: this.role.value() }, cx));
    this.role.on("submit", (_event, cx) => this.save(cx));
    this.category.on("change", (_event, cx) => this.change({ category: this.category.value() }, cx));
    this.category.on("submit", (_event, cx) => this.save(cx));
    this.description.on("change", (_event, cx) => this.change({ description: this.description.value() }, cx));
  }

  open(name, cx) {
    this.name = name;
    this.permissionError = null;
    this.models.open(name);
    this.orders.open(name);
    this.folders.open(name);
    this.tools.open(name);
    this.fill(this.unsaved(), cx);
    cx.spawn(async () => {
      await null;
      const fields = { name: this.givenName, role: this.role, description: this.description, category: this.category };
      Object.entries(this.unsaved()).filter(([field]) => field in fields && this.name === name).forEach(([field, value]) => restoreText(fields[field], value ?? ""));
    });
    cx.spawn((cx) => this.models.refresh(cx));
    cx.spawn((cx) => this.orders.refresh(cx));
    cx.spawn((cx) => this.tools.read(cx));
  }

  kept(name, changes) {
    const before = readDraft(profileDraft(name))?.from ?? {};
    const shown = name === this.name ? only(this.shown, typedFields) : {};
    const known = { ...savedFields(name), ...shown, ...before };
    const from = Object.fromEntries(Object.keys(changes).map((field) => [field, known[field] ?? ""]));
    return Object.keys(changes).length ? { changes, from } : null;
  }

  keep(name, changes) {
    keepDraft(profileDraft(name), this.kept(name, changes));
  }

  changedSince() {
    const from = readDraft(profileDraft(this.name))?.from ?? {};
    const saved = savedFields(this.name);
    return Object.keys(this.unsaved()).filter((field) => (saved[field] ?? "").trim() !== (from[field] ?? "").trim());
  }

  keepMine(cx) {
    saveDraft(profileDraft(this.name), { changes: this.unsaved(), from: Object.fromEntries(Object.keys(this.unsaved()).map((field) => [field, savedFields(this.name)[field] ?? ""])) });
    cx.notify();
  }

  fill(draft, cx) {
    this.error = null;
    this.shown = savedFields(this.name);
    this.keep(this.name, draft);
    const { name, role, description, category } = { ...savedFields(this.name), ...draft };
    this.givenName.set_value(name ?? "");
    this.role.set_value(role ?? "");
    this.description.set_value(description ?? "");
    this.category.set_value(category ?? "");
    cx.notify();
  }

  change(changes, cx) {
    this.error = null;
    this.keep(this.name, unsavedFields(this.name, { ...this.unsaved(), ...changes }));
    cx.notify();
  }

  unsaved() {
    return unsavedFields(this.name, readDraft(profileDraft(this.name))?.changes ?? {});
  }

  chooseCategory(category, cx) {
    this.category.set_value(category);
    this.change({ category }, cx);
  }

  settleCategory(cx) {
    const { category } = this.unsaved();
    if (category === undefined) return true;
    try {
      this.chooseCategory(categoryFrom(category, categoriesOfOthers(this.name)), cx);
      return true;
    } catch (error) {
      this.error = `Couldn't save the profile: ${error.message}`;
      cx.notify();
      return false;
    }
  }

  settleName(cx) {
    if (this.unsaved().name?.trim() !== this.name) return;
    this.givenName.set_value("");
    this.change({ name: "" }, cx);
  }

  save(cx) {
    if (this.saving || this.changedSince().length || !this.settleCategory(cx)) return;
    this.settleName(cx);
    const name = this.name;
    const draft = this.unsaved();
    if (!Object.keys(draft).length) return;
    this.saving = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const saved = Object.fromEntries(Object.entries(draft).map(([field, value]) => [field, value?.trim() ?? null]));
        if ("name" in saved) await saveName(name, saved.name ?? "");
        await saveProfile(name, saved);
        this.settleSaved(name, saved);
      } catch (error) {
        if (this.name === name) this.error = `Couldn't save the profile: ${error.message}`;
      }
      this.saving = false;
      cx.notify();
    });
  }

  settleSaved(name, saved) {
    if (this.name === name) this.shown = { ...this.shown, ...saved };
    const { changes = {}, from = {} } = readDraft(profileDraft(name)) ?? {};
    keepDraft(profileDraft(name), { changes, from: { ...from, ...saved } });
    saveDraft(profileDraft(name), this.kept(name, unsavedFields(name, changes)));
  }

  changePermission(name, change, cx) {
    this.permissionError = null;
    cx.spawn(async (cx) => {
      try {
        await change();
      } catch (error) {
        if (this.name === name) this.permissionError = `Couldn't change the permission: ${error.message}`;
      }
      cx.notify();
    });
  }

  permission(name, { id, label, allowed, refused }) {
    const colors = theme();
    const isAllowed = hasPermission(name, id);
    const change = isAllowed ? () => refuse(name, id) : () => allow(name, id);
    return h_flex()
      .gap(16)
      .items_center()
      .child(v_flex()
        .flex_1()
        .min_w(0)
        .gap(4)
        .child(div().text_size(13).text_color(colors.foreground).child(label))
        .child(div().text_size(12).text_color(colors.muted).child(isAllowed ? allowed(shownName(name)) : refused(shownName(name)))))
      .child(div().flex_none().child(choiceButton(`permission-${id}`, isAllowed ? "Remove" : "Allow", false, (cx) => this.changePermission(name, change, cx))));
  }

  permissions(name) {
    const colors = theme();
    return v_flex()
      .id("permissions")
      .gap(10)
      .child(div().text_size(14).font_semibold().text_color(colors.foreground).child("Permissions"))
      .children(permissionChoices.map((choice) => this.permission(name, choice)))
      .when(Boolean(this.permissionError), (element) => element.child(div().text_size(12).text_color(colors.blocked).child(this.permissionError ?? "")));
  }

  describing(bot, enabled, items, outgoing) {
    if (this.description.value().trim() || readProfile(bot.name).introduction) return null;
    const waiting = outgoing.findLast((message) => message.text === descriptionRequest);
    const { current, answer } = descriptionTurn(items);
    const answering = current && ["working", "blocked"].includes(bot.status);
    const state = waiting ? shownState(bot.name, outgoing, waiting) : "sent";
    if (waiting || answering) return div().text_size(12).text_color(theme().muted).child(requestStatus(bot.name, state, bot.status));
    if (answer) return h_flex().child(choiceButton("use-answer", `Use ${shownName(bot.name)}'s answer`, false, (cx) => this.fill({ ...this.unsaved(), description: answer }, cx)));
    if (!enabled) return null;
    return h_flex().child(describeButton(bot, (cx) => this.ask(bot.name, cx)));
  }

  choice(part, option, look) {
    const colors = theme();
    const selected = look[part] === option.id;
    return div()
      .id(`${part}-${option.id}`)
      .p(4)
      .rounded(part === "color" ? 18 : 12)
      .border(2)
      .border_color(selected ? colors.foreground : colors.background)
      .cursor_pointer()
      .role("button")
      .accessibility_label(selected ? `${option.label}, selected` : option.label)
      .tooltip(option.label)
      .when(!selected, (element) => element.hover((style) => style.border_color(colors.border)))
      .on_click((_event, cx) => this.change({ [part]: option.id }, cx))
      .child(sample(part, option, { ...look, [part]: option.id }));
  }

  look(look, profile) {
    const colors = theme();
    const chosen = Object.keys(unchosenLook).some((part) => profile[part]);
    return v_flex()
      .gap(14)
      .child(h_flex()
        .gap(16)
        .items_center()
        .child(div().flex_1().text_size(14).font_semibold().text_color(colors.foreground).child("Look"))
        .child(quietButton("surprise", "Surprise me", (cx) => this.change(surprisingLook(look), cx)))
        .when(chosen, (element) => element.child(quietButton("reset-look", "Reset", (cx) => this.change(unchosenLook, cx)))))
      .children(Object.entries(lookChoices).map(([part, options]) => v_flex()
        .gap(6)
        .child(div().text_size(12).text_color(colors.muted).child(partTitles[part]))
        .child(h_flex().flex_wrap().gap(6).children(options.map((option) => this.choice(part, option, look))))));
  }

  details(bot) {
    const rooms = roomsOf(bot.name);
    const buttons = h_flex().flex_wrap().gap(6).children(rooms.map((room) => choiceButton(`profile-room-${room}`, room, false, () => selectRoom(room))));
    const reuse = h_flex()
      .flex_wrap()
      .gap(6)
      .child(choiceButton("save-as-template", "Save as template", false, () => openSaveTemplate(bot.name)))
      .child(choiceButton("duplicate", "Duplicate", false, () => openDuplicate(bot.name)));
    return v_flex()
      .gap(10)
      .child(detail("Agent", agentDetail(bot)))
      .child(detail("Limits", accountLimits(bot)))
      .child(detail("Folder", bot.folder.startsWith(`${home()}/`) ? bot.folder.replace(home(), "~") : bot.folder))
      .child(detail("Rooms", rooms.length ? buttons : "None"))
      .child(detail("Reuse", reuse));
  }

  categories(name) {
    const colors = theme();
    const current = this.category.value().trim();
    const choices = categoriesOfOthers(name).map((category) => choiceButton(`category-${category}`, category, category === current, (cx) => this.chooseCategory(category, cx)));
    const none = current ? [choiceButton("no-category", "None", false, (cx) => this.chooseCategory("", cx))] : [];
    return v_flex()
      .id("categories")
      .gap(8)
      .child(div().text_size(12).text_color(colors.muted).child("Category, to group the bots in the list"))
      .child(inputBox(Input.new(this.category)))
      .child(h_flex().flex_wrap().gap(6).children([...choices, ...none]));
  }

  unsavedNotice() {
    const buttons = h_flex()
      .flex_none()
      .gap(14)
      .items_center()
      .when(!this.saving, (element) => element.child(quietButton("discard-profile", "Discard", (cx) => this.fill({}, cx))))
      .child(solidButton("save-profile", this.saving ? "Saving" : "Save").on_click((_event, cx) => this.save(cx)));
    const changed = this.changedSince();
    if (!changed.length) return centered(notice(this.error ?? "Unsaved changes", buttons)).pt(12);
    const names = { name: "Name", role: "Role", description: "How other bots see it", category: "Category", color: "Color", body: "Body", extra: "Extra" };
    const now = changed.map((field) => `${names[field] ?? field} changed after you typed. It now says: ${savedFields(this.name)[field] || "nothing"}`).join("\n");
    const choices = h_flex()
      .flex_none()
      .gap(14)
      .child(quietButton("discard-profile", "Discard", (cx) => this.fill({}, cx)))
      .child(solidButton("keep-my-profile", "Keep my text").on_click((_event, cx) => this.keepMine(cx)));
    return centered(notice(now, choices)).pt(12);
  }

  render(bot, enabled, items, outgoing) {
    const colors = theme();
    const draft = this.unsaved();
    const profile = { ...savedFields(bot.name), ...draft };
    const look = lookOf(bot.name, profile);
    const describing = this.describing(bot, enabled, items, outgoing);
    const introduction = this.description.value().trim() ? null : profile.introduction;
    return v_flex()
      .flex_1()
      .min_h(0)
      .child(v_flex()
        .id(`profile-${bot.name}`)
        .flex_1()
        .min_h(0)
        .pt(12)
        .gap(28)
        .overflow_y_scroll()
        .child(centered(h_flex()
          .gap(20)
          .items_center()
          .child(avatar(bot, 96, look))
          .child(v_flex()
            .flex_1()
            .min_w(0)
            .gap(8)
            .child(div().truncate().text_size(18).font_semibold().text_color(colors.foreground).child(shownName(bot.name)))
            .child(inputBox(Input.new(this.role))))))
        .child(centered(v_flex()
          .gap(8)
          .child(div().text_size(12).text_color(colors.muted).child(`Name, shown and called in place of its folder, ${bot.name}`))
          .child(inputBox(Input.new(this.givenName)))))
        .child(centered(v_flex()
          .gap(8)
          .child(div().text_size(12).text_color(colors.muted).child("How other bots see it"))
          .child(inputBox(Textarea.new(this.description)))
          .when(Boolean(introduction), (element) => element
            .child(div().text_size(12).text_color(colors.muted).child("While this field is empty, other bots read this text from AGENTS.md:"))
            .child(div().text_size(13).text_color(colors.foreground).child(introduction)))
          .child(div().text_size(12).text_color(colors.muted).child(`Other bots read the first ${longestDescription} characters. ${shownName(bot.name)}'s own instructions live in AGENTS.md.`))
          .when(Boolean(describing), (element) => element.child(describing))))
        .child(centered(this.categories(bot.name)))
        .child(centered(this.details(bot)))
        .child(centered(this.models.render(bot)))
        .when(this.orders.hasOrders, (element) => element.child(centered(this.orders.render())))
        .child(centered(this.permissions(bot.name)))
        .when(takesFolders(bot.agent), (element) => element.child(centered(this.folders.render(bot.name))))
        .child(centered(this.tools.render(bot)))
        .child(centered(usageSection(bot.name)))
        .child(centered(this.look(look, profile)).pb(8)))
      .when(Object.keys(draft).length > 0, (element) => element.child(this.unsavedNotice()));
  }
}
