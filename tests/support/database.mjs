import { DatabaseSync } from "node:sqlite";
import { setImmediate as nextTurn, setTimeout as pause } from "node:timers/promises";

const timeToRetry = 5;
const busy = 5;
const onlyInProgram = [/\bregexp\b/i, /\b(readfile|generate_series)\s*\(/i, /'\w+',\s*\(\s*select\s+json/i];

function readArguments(given) {
  const [flag, value, ...others] = given;
  if (flag === "-json") return readArguments(given.slice(1));
  if (flag === "-readonly") return { ...readArguments(given.slice(1)), readOnly: true };
  if (flag === "-cmd") {
    const rest = readArguments(others);
    return { ...rest, commands: [value, ...rest.commands] };
  }
  if (flag.startsWith("-")) throw new Error(`The database of the tests doesn't know ${flag}. Add it to tests/support/database.mjs.`);
  return { readOnly: false, commands: [], path: flag, statements: given.slice(1) };
}

function written(value) {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value.split("\0")[0]);
  if (value instanceof Uint8Array) return JSON.stringify(Buffer.from(value).toString("latin1"));
  if (Math.abs(Number(value)) === Infinity) return value > 0 ? "Inf" : "-Inf";
  return String(value);
}

const writtenRow = (row) => `{${Object.entries(row).map(([name, value]) => `${JSON.stringify(name)}:${written(value)}`).join(",")}}`;

const writtenRows = (rows) => (rows.length ? `[${rows.map(writtenRow).join(",\n")}]\n` : "");

async function whenFree(work, timeout) {
  const limit = performance.now() + timeout;
  while (true) {
    try {
      return work();
    } catch (error) {
      if (((error.errcode ?? 0) & 255) !== busy || performance.now() >= limit) throw error;
      await pause(timeToRetry);
    }
  }
}

function prepare(database, text) {
  try {
    return database.prepare(text);
  } catch (error) {
    if (error.code === "ERR_INVALID_ARG_VALUE") return null;
    throw error;
  }
}

function rowsOf(statement) {
  if (!statement.columns().length) {
    statement.run();
    return [];
  }
  statement.setReadBigInts(true);
  return statement.all();
}

async function runText(database, text, timeout) {
  const printed = { stdout: "", stderr: "" };
  let rest = text;
  while (rest) {
    const { statement, problem } = await whenFree(() => prepare(database, rest), timeout).then((statement) => ({ statement }), (problem) => ({ problem }));
    if (problem) printed.stderr += `Parse error: ${problem.message}\n`;
    if (!statement) return printed;
    rest = rest.slice(statement.sourceSQL.length);
    await whenFree(() => rowsOf(statement), timeout).then(
      (rows) => (printed.stdout += writtenRows(rows)),
      (error) => (printed.stderr += `Error: ${error.message}\n`),
    );
  }
  return printed;
}

async function runAll(database, { commands, statements }) {
  const total = { code: 0, stdout: "", stderr: "" };
  const add = ({ stdout, stderr }) => {
    total.stdout += stdout;
    total.stderr += stderr;
  };
  let timeout = 0;
  for (const command of commands) {
    const wanted = command.match(/^\.timeout (\d+)$/);
    if (wanted) timeout = Number(wanted[1]);
    if (!wanted) add(await runText(database, command, timeout));
  }
  for (const statement of statements) {
    await nextTurn();
    const printed = await runText(database, statement, timeout);
    add(printed);
    if (printed.stderr) return { ...total, code: 1 };
  }
  return total;
}

export const needsProgram = (given) => readArguments(given).statements.some((statement) => onlyInProgram.some((pattern) => pattern.test(statement)));

export async function answerQuery(given) {
  const wanted = readArguments(given);
  let database;
  try {
    database = new DatabaseSync(wanted.path, { readOnly: wanted.readOnly, enableForeignKeyConstraints: false, enableDoubleQuotedStringLiterals: true });
  } catch (error) {
    return { code: 1, stdout: "", stderr: `Error: unable to open database "${wanted.path}": ${error.message}\n` };
  }
  try {
    return await runAll(database, wanted);
  } finally {
    database.close();
  }
}
