import { execFileSync } from "node:child_process";
import { inApp, listed, screenText, shown, started } from "./support/hc-shapes.mjs";

const namedByUsers = ["labels", "records"];
const sample = { address: "t1", name: "bot", cwd: "/bot", state: "live", created_ms: 1, pid: 1, message: "Working" };
const documented = {
  "hc run": { address: ["string"] },
  "hc read": { text: ["string"] },
  "terminals() of the app": { report: ["object"], "report.msg": ["string"], "report.state": ["string"] },
};

const typeOf = (value) => {
  if (value === null) return "null";
  return Array.isArray(value) ? "array" : typeof value;
};

function fieldsOf(value, path = "", fields = new Map()) {
  if (path) fields.set(path, typeOf(value));
  if (Array.isArray(value)) value.forEach((item) => fieldsOf(item, `${path}[]`, fields));
  if (typeOf(value) !== "object" || namedByUsers.includes(path.split(".").at(-1))) return fields;
  Object.entries(value).forEach(([name, item]) => fieldsOf(item, path ? `${path}.${name}` : name, fields));
  return fields;
}

function known(answers) {
  const all = answers.map((answer) => fieldsOf(answer));
  const paths = new Set(all.flatMap((fields) => [...fields.keys()]));
  return new Map([...paths].map((path) => [path, { types: new Set(all.map((fields) => fields.get(path)).filter(Boolean)), isAlways: all.every((fields) => fields.has(path)) }]));
}

function compare(command, fake, real, listedTypes = {}) {
  return [...fieldsOf(fake)].flatMap(([path, type]) => {
    const found = real.get(path);
    const types = new Set([...(found?.types ?? []), ...(listedTypes[path] ?? [])]);
    if (!types.size) return [{ failed: true, text: `${command}: the fake has "${path}", the real one doesn't` }];
    types.delete("null");
    if (type !== "null" && types.size && !types.has(type)) return [{ failed: true, text: `${command}: "${path}" is ${type} in the fake and ${[...types].join(" or ")} in the real one` }];
    if (found && !found.isAlways) return [{ failed: false, text: `${command}: only some terminals have "${path}"` }];
    return [];
  });
}

const hc = (args) => JSON.parse(execFileSync("hc", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 }));

function realTerminals() {
  try {
    return hc(["ls", "--all", "--json"]);
  } catch {
    return null;
  }
}

function realTerminal(address) {
  try {
    return [hc(["get", "--json", "--", address])];
  } catch {
    return [];
  }
}

function check() {
  const list = realTerminals();
  if (!list || (Array.isArray(list.terminals) && !list.terminals.length)) return console.log("Skipped: the real hc wasn't found, didn't answer or has no terminal.");
  if (!Array.isArray(list.terminals)) {
    process.exitCode = 1;
    return console.log('FAIL hc ls: the fake has "terminals", the real one doesn\'t');
  }
  const opened = list.terminals.flatMap((terminal) => realTerminal(terminal.address));
  const problems = [
    ...compare("hc ls", listed(sample), known(list.terminals)),
    ...compare("hc get", shown(sample), known(opened)),
    ...compare("terminals() of the app", inApp(sample), known([...list.terminals, ...opened.map(({ status, ...terminal }) => terminal)]), documented["terminals() of the app"]),
    ...compare("hc run", started("t1"), new Map(), documented["hc run"]),
    ...compare("hc read", screenText(""), new Map(), documented["hc read"]),
  ];
  problems.forEach(({ failed, text }) => console.log(`${failed ? "FAIL" : "warning"} ${text}`));
  const failures = problems.filter(({ failed }) => failed).length;
  console.log(failures ? `${failures} fields of the fake hc don't match the real one.` : "The fake hc matches the real one.");
  process.exitCode = failures ? 1 : 0;
}

check();
