import { knownAgents, notify } from "herdr";
import { query } from "./database.js";
import { listModels } from "./models.js";

export const changeableAgents = ["claude", "devin", "antigravity"];

const rowsOf = (models) => models.flatMap((model) => model.levels.map((level) => ({ model: model.id, effort: level.id, label: level.name })));

export const saveModels = (agent, models) => query`
  begin immediate;
  delete from agent_models where agent = ${agent};
  insert or ignore into agent_models (agent, position, model, effort, label)
    select ${agent}, key, value ->> 'model', value ->> 'effort', value ->> 'label' from json_each(${JSON.stringify(rowsOf(models))});
  commit;`;

export async function refreshModels() {
  const agents = (await knownAgents()).filter((agent) => agent.installed && changeableAgents.includes(agent.key));
  await Promise.all(agents.map(async (agent) => {
    try {
      await saveModels(agent.key, await listModels(agent));
    } catch (error) {
      notify({ title: `Couldn't list the models of ${agent.name ?? agent.key}`, body: error.message, level: "error" });
    }
  }));
}
