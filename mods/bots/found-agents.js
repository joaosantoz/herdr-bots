import { exec, knownAgents } from "herdr";

const findPrograms = 'for name; do command -v "$name" >/dev/null && printf "%s\\n" "$name"; done; :';

export async function findAgents() {
  const agents = await knownAgents();
  const missing = agents.filter((agent) => !agent.installed).map((agent) => agent.run[0]);
  if (!missing.length) return agents;
  const { stdout } = await exec("sh", ["-c", findPrograms, "sh", ...missing]);
  const found = stdout.split("\n");
  return agents.map((agent) => ({ ...agent, installed: agent.installed || found.includes(agent.run[0]) }));
}
