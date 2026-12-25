import { checking, exec, home, readTextFile, setShared, shared } from "herdr";
import { exists } from "fs/promises";
import { antigravityFiles, conversationIn } from "./antigravity.js";
import { readFrom } from "./database.js";
import { devinDatabase } from "./devin.js";
import { droidProject } from "./droid.js";
import { botsRoot } from "./team.js";
import { projectFolder } from "./transcript.js";
import { parseAntigravityUsage, parseClaudeQuota, parseClaudeUsage, parseDroidSession, parseDroidUsage } from "./usage-parse.js";
import { readAllSources, readFirstTime, readLimits, readSources, readTotals, readTurnTotals, saveLimits, saveResponses, saveSource } from "./usage-store.js";

const pause = 3000;
const oneMinute = 60000;
const devinOverlap = 200;
const longestListing = 2700000;
const claudeLines = '"type":"assistant"';
const droidLines = '"type":"(message|agent_turn_outcome|agent_turn_figures)"';

const antigravityLines = '"input_tokens":';

const readNewLines = `
  tail -c "+$(($2 + 1))" "$1" | head -c "$3" | LC_ALL=C awk -v range="$3" -v pattern="$4" '
    { bytes += length($0) + 1 }
    bytes > range { exit }
    { consumed = bytes }
    $0 ~ pattern { print; printed += length($0) }
    printed > 1000000 { exit }
    END { printf "%.0f\\n", consumed }'`;

function localDay(time) {
  const date = new Date(time);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
}

export const today = () => localDay(Date.now());

function startOfDay(daysAgo) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return date.toISOString();
}

async function run(command, options) {
  const result = await exec(command, options);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return result.stdout;
}

async function listFiles(folders, pattern) {
  const found = await Promise.all(folders.map((folder) => exists(folder)));
  const existing = folders.filter((_folder, index) => found[index]);
  if (!existing.length) return [];
  const listing = await run("find", [...existing, "-type", "f", "-name", pattern, "-exec", "/usr/bin/stat", "-f", "%z %Fm %N", "{}", "+"]);
  if (existing.length > 1 && listing.length > longestListing) throw new Error("The list of files may be cut");
  return listing.split("\n").filter(Boolean).map((line) => {
    const [, size, changed, path] = line.match(/^(\d+) (\S+) (.*)$/);
    return { path, size: Number(size), changed };
  });
}

async function followFile({ path, size }, source, pattern, save) {
  let position = Number(source?.position ?? 0);
  if (position > size) position = 0;
  while (position < size) {
    const lines = (await run("sh", ["-c", readNewLines, "sh", path, String(position), String(size - position), pattern])).trimEnd().split("\n");
    const consumed = Number(lines.pop());
    if (!consumed) return;
    position += consumed;
    await save(lines, position);
  }
}

async function startedIn(path, folder) {
  const { stdout } = await exec("grep", ["-m", "1", "-o", '"cwd":"[^"]*"', path]);
  return stdout.split("\n")[0] === `"cwd":${JSON.stringify(folder)}`;
}

async function readClaude(name, folder, sources) {
  for (const file of await listFiles([projectFolder(folder)], "*.jsonl")) {
    const isOwn = sources.has(file.path) || (await startedIn(file.path, folder));
    if (isOwn) await followFile(file, sources.get(file.path), claudeLines, async (lines, position) => {
      const { responses, limits } = parseClaudeUsage(lines);
      await saveResponses("claude", name, file.path, responses);
      await saveLimits("claude", name, limits);
      await saveSource(name, { path: file.path, position });
    });
  }
}

const isDroidRead = (file, settings, sources) => settings.changed === sources.get(settings.path)?.position && Number(sources.get(file.path)?.position) === file.size;

async function readDroidSession(name, file, settings, sources) {
  if (isDroidRead(file, settings, sources)) return;
  const times = { ...sources.get(file.path) };
  await followFile(file, sources.get(file.path), droidLines, async (lines, position) => {
    const { responses, limits, first_time, last_time } = parseDroidUsage(lines, times);
    await saveResponses("droid", name, file.path, responses);
    await saveLimits("droid", name, limits);
    await saveSource(name, { path: file.path, position, first_time, last_time });
    Object.assign(times, { first_time, last_time });
  });
  const saved = await readTextFile(settings.path);
  if (!saved) return;
  const session = file.path.split("/").pop().replace(".jsonl", "");
  const time = times.last_time && localDay(times.first_time) === localDay(times.last_time) ? times.last_time : null;
  await saveResponses("droid", name, file.path, parseDroidSession(JSON.parse(saved), session, time, await readTurnTotals(file.path)));
  await saveSource(name, { path: settings.path, position: settings.changed });
}

function droidSessionsIn(files) {
  const byPath = new Map(files.map((file) => [file.path, file]));
  return files.filter(({ path }) => path.endsWith(".jsonl")).map((file) => ({ file, settings: byPath.get(file.path.replace(/\.jsonl$/, ".settings.json")) })).filter(({ settings }) => settings);
}

async function readDroid(name, folder, sources) {
  for (const { file, settings } of droidSessionsIn(await listFiles([droidProject(folder)], "*.json*"))) await readDroidSession(name, file, settings, sources);
}

async function readDevin(name, folder, sources) {
  const path = devinDatabase();
  if (!(await exists(path))) return;
  const position = Number(sources.get(path)?.position ?? 0);
  const rows = await readFrom(path)`
    select row_id, message_nodes.session_id || ' ' || coalesce(chat_message ->> '$.message_id', node_id) as id,
      coalesce(chat_message ->> '$.metadata.generation_model', model) as model,
      strftime('%Y-%m-%dT%H:%M:%fZ', message_nodes.created_at, 'unixepoch') as time,
      chat_message ->> '$.metadata.metrics.input_tokens' as input, chat_message ->> '$.metadata.metrics.cache_creation_tokens' as written,
      chat_message ->> '$.metadata.metrics.cache_read_tokens' as cached, chat_message ->> '$.metadata.metrics.output_tokens' as output
    from message_nodes join sessions on sessions.id = message_nodes.session_id
    where row_id > cast(${String(position - devinOverlap)} as integer) and working_directory = ${folder}
      and json_valid(chat_message) and chat_message ->> '$.role' = 'assistant'
    order by row_id`;
  if (!rows.length) return;
  await saveResponses("devin", name, path, rows.map(({ row_id: _row, ...response }) => response));
  await saveSource(name, { path, position: rows.at(-1).row_id });
}

async function readAntigravity(name, folder, sources) {
  for (const file of await antigravityFiles([folder])) {
    await followFile(file, sources.get(file.path), antigravityLines, async (lines, position) => {
      await saveResponses("antigravity", name, file.path, parseAntigravityUsage(lines, conversationIn(file.path)));
      await saveSource(name, { path: file.path, position });
    });
  }
}

async function readQuota() {
  const path = `${home()}/.claude.json`;
  if (!(await exists(path))) return null;
  const [saved] = await readFrom(":memory:")`
    with file as (select cast(readfile(${path}) as text) as content)
    select content ->> '$.cachedUsageUtilization.fetchedAtMs' as time, content -> '$.cachedUsageUtilization.utilization.limits' as limits
    from file where json_valid(content) and content ->> '$.cachedUsageUtilization.accountUuid' = content ->> '$.oauthAccount.accountUuid'`;
  return saved ? parseClaudeQuota(saved) : null;
}

const readers = { claude: readClaude, droid: readDroid, devin: readDevin, antigravity: readAntigravity };

const hasClaudeNews = (files, sources) => files.some(({ path, size }) => path.endsWith(".jsonl") && size > 0 && Number(sources.get(path)?.position) !== size);

const hasDroidNews = (files, sources) => droidSessionsIn(files).some(({ file, settings }) => !isDroidRead(file, settings, sources));

function agentsWithNews(folder, files, sources, hasDevin, conversations) {
  const claudeFiles = files.get(projectFolder(folder)) ?? [];
  const droidFiles = files.get(droidProject(folder)) ?? [];
  const news = { claude: hasClaudeNews(claudeFiles, sources), droid: hasDroidNews(droidFiles, sources), devin: hasDevin, antigravity: hasClaudeNews(conversations.filter((file) => file.folder === folder), sources) };
  return Object.keys(news).filter((agent) => news[agent]);
}

async function listByProject(folders) {
  const projects = folders.flatMap((folder) => [projectFolder(folder), droidProject(folder)]);
  const depth = projectFolder("").split("/").length;
  const files = await listFiles(projects, "*.json*");
  return files.reduce((found, file) => {
    const project = file.path.split("/").slice(0, depth).join("/");
    if (!found.has(project)) found.set(project, []);
    found.get(project).push(file);
    return found;
  }, new Map());
}

async function listNews(names) {
  const folders = names.map((name) => `${botsRoot()}/${name}`);
  try {
    const [sources, files, hasDevin, conversations] = await Promise.all([readAllSources(), listByProject(folders), exists(devinDatabase()), antigravityFiles(folders)]);
    return new Map(names.map((name, index) => [name, agentsWithNews(folders[index], files, sources.get(name) ?? new Map(), hasDevin, conversations)]));
  } catch {
    return new Map(names.map((name) => [name, Object.keys(readers)]));
  }
}

async function readBot(name, agents) {
  if (!agents.length) return [];
  const folder = `${botsRoot()}/${name}`;
  const sources = await readSources(name);
  const readings = await Promise.allSettled(agents.map((agent) => readers[agent](name, folder, sources)));
  return readings.filter((reading) => reading.status === "rejected").map(({ reason }) => reason.message);
}

async function readBots(names) {
  const news = await listNews(names);
  const errors = [];
  for (const name of names) errors.push([name, (await readBot(name, news.get(name)))[0]]);
  return Object.fromEntries(errors.filter(([, message]) => message !== undefined));
}

const withoutTime = (usage) => JSON.stringify({ ...usage, read: null, reads: Object.keys(usage?.reads ?? {}) });

function publish(usage) {
  const previous = shared("bots.usage");
  const isRecent = Math.abs(Date.parse(usage.read) - Date.parse(previous?.read)) < oneMinute;
  if (withoutTime(usage) === withoutTime(previous) && (isRecent || usage.read === previous?.read)) return;
  setShared("bots.usage", usage);
}

function readsOf(names, failed, read) {
  const previous = new Map(Object.entries(shared("bots.usage")?.reads ?? {}));
  return Object.fromEntries(names.map((name) => [name, Object.hasOwn(failed, name) ? previous.get(name) : read]).filter(([, time]) => time));
}

async function summary(names, failed) {
  const day = today();
  const [totals, limits, quota, since] = await Promise.all([readTotals(startOfDay(0), startOfDay(6)), readLimits(), readQuota(), readFirstTime()]);
  const read = new Date().toISOString();
  return { day, totals, limits, quota, since, failed, reads: readsOf(names, failed, read), error: null, read };
}

export class UsageReader {
  init(cx) {
    this.names = [];
    this.pending = false;
    this.running = false;
    this.failedAt = null;
    this.day = today();
    if (checking()) return;
    cx.timer.every(pause, (cx) => {
      if (this.running || !this.isDue()) return;
      this.running = true;
      cx.spawn(() => this.read());
    });
  }

  isDue() {
    if (shared("bots.unlisted")) return false;
    const canRetry = this.failedAt !== null && Math.abs(Date.now() - this.failedAt) >= oneMinute;
    return this.pending || canRetry || this.day !== today();
  }

  follow(names) {
    this.names = names;
    this.pending = true;
  }

  async read() {
    this.pending = false;
    this.day = today();
    try {
      const { names } = this;
      const failed = await readBots(names);
      publish(await summary(names, failed));
      this.failedAt = Object.keys(failed).length ? Date.now() : null;
    } catch (error) {
      publish({ totals: [], limits: [], quota: null, since: null, failed: {}, reads: {}, day: this.day, read: null, ...shared("bots.usage"), error: error.message });
      this.failedAt = Date.now();
    }
    this.running = false;
  }
}
