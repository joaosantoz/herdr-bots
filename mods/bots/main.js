import { View } from "gpui-kit";
import { props } from "herdr";
import { Conversation } from "./conversation.js";
import { AgentDialog } from "./agent.js";
import { CreateDialog } from "./create.js";
import { BotsList } from "./list.js";
import { ManagerDialog } from "./manager.js";
import { BotNotice } from "./notice.js";
import { PlanDialog } from "./plan-dialog.js";
import { BotsPanel, OfflineComputer } from "./panel.js";
import { ReasonDialog } from "./reason-dialog.js";
import { RoomSettings } from "./settings.js";
import { TaskDialog } from "./task-dialog.js";
import { UsagePanel } from "./usage-panel.js";
import { SaveTemplateDialog, StartFromDialog } from "./template-dialog.js";

const parts = { list: BotsList, chat: Conversation, panel: BotsPanel, offline: OfflineComputer, create: CreateDialog, settings: RoomSettings, agent: AgentDialog, manager: ManagerDialog, task: TaskDialog, plan: PlanDialog, notice: BotNotice, reason: ReasonDialog, usage: UsagePanel, "save-template": SaveTemplateDialog, "start-from": StartFromDialog };

export default class Bots extends View {
  init(_props, cx) {
    const Part = parts[props()?.part ?? (props()?.overlay ? "notice" : "list")];
    this.part = new Part();
    this.part.init?.(cx);
  }

  render(cx) {
    return this.part.render(cx);
  }

  async close(cx) {
    await this.part.close?.(cx);
  }
}
