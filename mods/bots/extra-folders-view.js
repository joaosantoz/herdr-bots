import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { home } from "herdr";
import { theme } from "./drawing.js";
import { addFolder, extraFolders, removeFolder } from "./extra-folders.js";
import { shownName } from "./names.js";
import { choiceButton } from "./pieces.js";

export class ExtraFoldersView {
  init() {
    this.name = null;
    this.error = null;
    this.saving = false;
    this.path = InputState.new({ placeholder: "~/projects/site" });
    this.path.on("submit", (_event, cx) => this.add(cx));
  }

  open(name) {
    this.name = name;
    this.error = null;
    this.path.set_value("");
  }

  change(action, cx) {
    if (this.saving) return;
    const { name } = this;
    this.saving = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await action(name);
      } catch (error) {
        if (this.name === name) this.error = `Couldn't change the folders: ${error.message}`;
      }
      this.saving = false;
      cx.notify();
    });
  }

  add(cx) {
    const typed = this.path.value();
    if (!typed.trim()) return;
    this.change(async (name) => {
      await addFolder(name, typed);
      if (this.name === name && this.path.value() === typed) this.path.set_value("");
    }, cx);
  }

  folder(path, index) {
    return h_flex()
      .gap(16)
      .items_center()
      .child(div().flex_1().min_w(0).text_size(13).text_color(theme().foreground).child(path.startsWith(`${home()}/`) ? path.replace(home(), "~") : path))
      .child(div().flex_none().child(choiceButton(`remove-folder-${index}`, "Remove", false, (cx) => this.change((name) => removeFolder(name, path), cx))));
  }

  render(name) {
    const colors = theme();
    return v_flex()
      .id("extra-folders")
      .gap(10)
      .child(div().text_size(14).font_semibold().text_color(colors.foreground).child("Other folders"))
      .child(div().text_size(12).text_color(colors.muted).child(`${shownName(name)} reads and changes files in these folders without asking you, as in its own. A change here counts the next time it starts.`))
      .children(extraFolders(name).map((path, index) => this.folder(path, index)))
      .child(h_flex()
        .gap(16)
        .items_center()
        .child(div().flex_1().min_w(0).px(12).py(8).rounded(9).bg(colors.raised).text_size(13).text_color(colors.foreground).child(Input.new(this.path).w_full()))
        .child(div().flex_none().child(choiceButton("add-folder", "Add", false, (cx) => this.add(cx)))))
      .when(Boolean(this.error), (element) => element.child(div().text_size(12).text_color(colors.blocked).child(this.error ?? "")));
  }
}
