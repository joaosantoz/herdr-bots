import { View } from "gpui-kit";
import { props } from "herdr";
import { Conversation } from "./conversation.js";
import { AgentDialog } from "./agent.js";
import { CreateDialog } from "./create.js";
import { whileDrawing } from "./drawing.js";
import { BotsList } from "./list.js";
import { ManagerDialog } from "./manager.js";
import { BotNotice } from "./notice.js";
import { PlanDialog } from "./plan-dialog.js";
import { BotsPanel, OfflineComputer } from "./panel.js";
import { ReasonDialog } from "./reason-dialog.js";
import { RoomSettings } from "./settings.js";
import { TaskDialog } from "./task-dialog.js";
import { UsagePanel } from "./usage-panel.js";
import { Shortcuts } from "./shortcuts.js";
import { SaveTemplateDialog, StartFromDialog } from "./template-dialog.js";
import { TextSizeNotice, followTextSize } from "./text-size.js";

const partsWithKeys = ["list", "chat", "panel", "offline"];
const parts = { list: BotsList, chat: Conversation, panel: BotsPanel, offline: OfflineComputer, create: CreateDialog, settings: RoomSettings, agent: AgentDialog, manager: ManagerDialog, task: TaskDialog, plan: PlanDialog, notice: BotNotice, reason: ReasonDialog, usage: UsagePanel, "save-template": SaveTemplateDialog, "start-from": StartFromDialog, "text-size": TextSizeNotice };

export default class Bots extends View {
  init(_props, cx) {
    this.name = props()?.part ?? (props()?.overlay ? "notice" : "list");
    this.part = new parts[this.name]();
    this.part.init?.(cx);
    this.keys = partsWithKeys.includes(this.name) ? new Shortcuts() : null;
    this.keys?.init(cx);
    this.part.takeFocus = () => this.keys?.handle.focus();
  }

  render(cx) {
    if (this.keys) followTextSize(cx);
    return whileDrawing(() => {
      const drawn = this.part.render(cx);
      return this.keys?.wrap(this.name, drawn) ?? drawn;
    });
  }

  async close(cx) {
    await this.part.close?.(cx);
  }
}
