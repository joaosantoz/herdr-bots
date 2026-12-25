const longestLimitText = 200;

function parsed(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function errorText(content) {
  if (typeof content === "string") return content;
  return (content ?? []).find((block) => block.type === "text")?.text ?? "";
}

function claudeLimit(entry) {
  const text = errorText(entry.message.content).trim().split("\n", 1)[0];
  if (entry.error !== "rate_limit" || !text || text.startsWith("API Error")) return [];
  return [{ time: entry.timestamp, text: text.slice(0, longestLimitText).toWellFormed() }];
}

function claudeResponse({ uuid, timestamp, message }) {
  const { usage, model } = message;
  return {
    id: message.id ?? uuid,
    model,
    time: timestamp,
    input: usage.input_tokens ?? null,
    written: usage.cache_creation_input_tokens ?? null,
    cached: usage.cache_read_input_tokens ?? null,
    output: usage.output_tokens ?? null,
  };
}

export function parseClaudeUsage(lines) {
  const entries = lines.map(parsed).filter((entry) => entry?.type === "assistant" && entry.message?.usage);
  const answered = entries.filter((entry) => !entry.isApiErrorMessage && entry.message.model !== "<synthetic>");
  return {
    responses: [...new Map(answered.map(claudeResponse).map((response) => [response.id, response])).values()],
    limits: entries.filter((entry) => entry.isApiErrorMessage).flatMap(claudeLimit),
  };
}

export function parseAntigravityUsage(lines, conversation) {
  const steps = lines.map(parsed).filter((step) => step?.created_at && Number.isFinite(step.input_tokens));
  const responses = steps.map((step) => ({
    id: `${conversation} ${step.step_index}`,
    model: step.model ?? "Summary of the conversation",
    time: new Date(step.created_at).toISOString(),
    input: step.input_tokens,
    written: null,
    cached: step.cache_read_tokens ?? null,
    output: step.output_tokens ?? null,
  }));
  return [...new Map(responses.map((response) => [response.id, response])).values()];
}

const droidTokens = (usage) => ({ input: usage?.inputTokens ?? 0, written: usage?.cacheCreationTokens ?? 0, cached: usage?.cacheReadTokens ?? 0, output: usage?.outputTokens ?? 0 });

const without = (tokens, others) => Object.fromEntries(Object.entries(tokens).map(([kind, count]) => [kind, Math.max(0, count - (others?.[kind] ?? 0))]));

const isEmpty = (tokens) => Object.values(tokens).every((count) => !count);

function turnResponses({ turnId, figures }, time) {
  return Object.entries(figures?.tokenUsage?.byModel ?? {})
    .map(([model, usage]) => ({ id: `turn ${turnId} ${model}`, model, time, ...without(droidTokens(usage), droidTokens(figures.childTokenUsage?.byModel?.[model])) }))
    .filter(({ input, written, cached, output }) => !isEmpty({ input, written, cached, output }));
}

export function parseDroidUsage(lines, { first_time = null, last_time = null } = {}) {
  const found = { responses: [], limits: [], first_time, last_time };
  lines.map(parsed).forEach((entry) => {
    if (entry?.type === "message" && entry.timestamp) {
      found.first_time ??= entry.timestamp;
      found.last_time = entry.timestamp;
    }
    if (entry?.type === "agent_turn_figures") found.responses.push(...turnResponses(entry, found.last_time));
    if (entry?.type === "agent_turn_outcome" && entry.reason === "model_usage_exhausted" && found.last_time) found.limits.push({ time: found.last_time, text: "" });
  });
  return found;
}

function sessionModels({ model, tokenUsage }) {
  if (!tokenUsage) return [];
  if (tokenUsage.byModel) return Object.entries(tokenUsage.byModel);
  const used = !isEmpty(droidTokens(tokenUsage)) || tokenUsage.factoryCredits > 0;
  return used && model ? [[model, tokenUsage]] : [];
}

const notSaved = { input: null, written: null, cached: null, output: null };

export function parseDroidSession(settings, session, time, turns) {
  return sessionModels(settings).map(([model, usage]) => {
    const tokens = droidTokens(usage);
    const unsaved = isEmpty(tokens) && (usage.modelCalls > 0 || usage.factoryCredits > 0);
    return { id: `session ${session} ${model}`, model, time, ...(unsaved ? notSaved : without(tokens, turns[model])) };
  });
}

const limitNames = { session: "Session", weekly_all: "Week" };

function limitName({ kind, scope }) {
  if (kind === "weekly_scoped" && scope?.model?.display_name) return `Week, ${scope.model.display_name}`;
  return limitNames[kind] ?? null;
}

export function parseClaudeQuota({ time, limits }) {
  const known = (JSON.parse(limits ?? "null") ?? []).filter((limit) => limitName(limit) && Number.isFinite(limit.percent) && limit.resets_at);
  if (!time || !known.length) return null;
  return {
    time: new Date(time).toISOString(),
    limits: known.map((limit) => ({ name: limitName(limit), percent: limit.percent, resets: new Date(limit.resets_at).toISOString(), high: ["warning", "critical"].includes(limit.severity) })),
  };
}
