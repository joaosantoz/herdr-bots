import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const installer = fileURLToPath(new URL("../install.sh", import.meta.url));
const programs = fileURLToPath(new URL("./support/installer", import.meta.url));
let home;
let link;

const install = (more = {}) => execFileSync("/bin/sh", [installer], { stdio: "pipe", env: { HOME: home, PATH: `${programs}:/usr/bin:/bin:${home}/.local/bin`, ...more } }).toString();

beforeEach(() => {
  home = mkdtempSync(join(realpathSync(tmpdir()), "herdr-bots-install-"));
  link = `${home}/.local/bin/bots`;
  mkdirSync(`${home}/.config/herdr-app`, { recursive: true });
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test("installing links the command, and doing it again changes and says nothing", () => {
  const first = install();
  assert.equal(readlinkSync(link), `${home}/.config/herdr-app/mods/bots/command/bots`);
  assert.match(execFileSync(link, ["board", "help"], { env: { HOME: home, PATH: "/usr/bin:/bin" } }).toString(), /^bots board list/);
  assert.equal(install(), first);
  assert.doesNotMatch(first, /\.local/);
});

test("another command with the same name stays, and the script says so", () => {
  mkdirSync(`${home}/.local/bin`, { recursive: true });
  writeFileSync(link, "mine");
  assert.match(install(), /There is already another .*\.local\/bin\/bots, and it was not changed\./);
  assert.ok(lstatSync(link).isFile());
  assert.equal(readFileSync(link, "utf8"), "mine");
  rmSync(link);
  symlinkSync("/nowhere/bots", link);
  assert.match(install(), /There is already another/);
  assert.equal(readlinkSync(link), "/nowhere/bots");
});

test("a copy in another folder never touches the command in use", () => {
  install();
  const other = `${home}/other`;
  mkdirSync(other);
  assert.match(install({ HERDR_APP_HOME: other }), /HERDR_APP_HOME is set, so .*\.local\/bin\/bots was not touched\. The command of this copy is .*\/other\/mods\/bots\/command\/bots/);
  assert.equal(readlinkSync(link), `${home}/.config/herdr-app/mods/bots/command/bots`);
  assert.ok(existsSync(`${other}/mods/bots/command/bots`));
  rmSync(link);
  install({ HERDR_APP_HOME: other });
  assert.ok(!existsSync(link));
});

test("when the link can't be made, the script says so and finishes", () => {
  mkdirSync(`${home}/.local`);
  writeFileSync(`${home}/.local/bin`, "a file");
  assert.match(install(), /\.local\/bin\/bots could not be made\. The command is [^\n]*\nInstalled\./);
});

test("a folder that is not in the PATH is said", () => {
  assert.match(install({ PATH: `${programs}:/usr/bin:/bin` }), /\.local\/bin is not in your PATH/);
  assert.ok(existsSync(link));
});

test("a command that runs while a new version is installed runs only once, as it was", async () => {
  const release = `${home}/release`;
  execFileSync("/usr/bin/mkfifo", [release]);
  cpSync(fileURLToPath(new URL("../mods", import.meta.url)), `${release}-source/mods`, { recursive: true });
  cpSync(fileURLToPath(new URL("../layouts", import.meta.url)), `${release}-source/layouts`, { recursive: true });
  cpSync(installer, `${release}-source/install.sh`);
  const installVersion = (text) => {
    writeFileSync(`${release}-source/mods/bots/command/bots`, text, { mode: 0o755 });
    execFileSync("/bin/sh", [`${release}-source/install.sh`], { env: { HOME: home, PATH: `${programs}:/usr/bin:/bin` } });
  };
  const old = `#!/bin/sh\necho started\nread _ < "${release}"\n`;
  installVersion(old);
  const running = spawn(link, { env: { HOME: home, PATH: "/usr/bin:/bin" } });
  let printed = "";
  await new Promise((started) => running.stdout.on("data", (data) => {
    printed += data;
    started();
  }));
  installVersion(`${old}echo again\n`);
  writeFileSync(release, "go\n");
  await new Promise((ended) => running.on("close", ended));
  assert.equal(printed, "started\n");
  assert.match(readFileSync(link, "utf8"), /echo again/);
  assert.equal(lstatSync(link).isSymbolicLink(), true);
});

test("the command ends with exit, so that nothing added to its file runs", () => {
  assert.ok(readFileSync(new URL("../mods/bots/command/bots", import.meta.url), "utf8").endsWith("\nesac\nexit\n"));
});

const devin = { name: "Devin", run: ["devin"] };
const droid = { name: "Droid", run: ["droid"] };
const saved = () => `${home}/.config/herdr-app/programs.json`;
const readSaved = () => JSON.parse(readFileSync(saved(), "utf8"));
const leftovers = () => readdirSync(`${home}/.config/herdr-app`).filter((name) => /^programs\.json\.(?!before$)/.test(name));

function refused(more) {
  try {
    install(more);
  } catch (error) {
    assert.equal(error.status, 1);
    return error.stderr.toString();
  }
  return assert.fail("it installed");
}

function withoutJq() {
  const only = `${home}/only`;
  mkdirSync(only);
  for (const folder of ["/usr/bin", "/bin"]) readdirSync(folder).filter((name) => name !== "jq" && !existsSync(`${only}/${name}`)).forEach((name) => symlinkSync(`${folder}/${name}`, `${only}/${name}`));
  return { PATH: `${programs}:${only}:${home}/.local/bin` };
}

test("Devin and Droid are added without jq, and doing it again changes nothing", () => {
  const more = withoutJq();
  assert.doesNotMatch(install(more), /jq/);
  assert.deepEqual(readSaved(), { programs: { devin, droid } });
  const [text, { mtimeMs }] = [readFileSync(saved(), "utf8"), lstatSync(saved())];
  install(more);
  assert.deepEqual([readFileSync(saved(), "utf8"), lstatSync(saved()).mtimeMs, existsSync(`${saved()}.before`)], [text, mtimeMs, false]);
});

test("what is already in programs.json stays, with a copy of the file before the change", () => {
  const mine = { theme: "it's mine", programs: { devin: { name: "My Devin", run: ["devin", "--fast"] }, other: { run: ["x"] } } };
  const text = JSON.stringify(mine);
  writeFileSync(saved(), text, { mode: 0o600 });
  install();
  assert.deepEqual(readSaved(), { ...mine, programs: { ...mine.programs, droid } });
  assert.equal(readFileSync(`${saved()}.before`, "utf8"), text);
  assert.equal(lstatSync(saved()).mode & 0o777, 0o600);
  assert.deepEqual(leftovers(), []);
});

for (const text of ["{ not json", "", "[]", '{"programs": []}']) {
  test(`with ${JSON.stringify(text)} in programs.json, the script stops and writes nothing`, () => {
    writeFileSync(saved(), text);
    assert.match(refused(), /programs\.json is not valid JSON, or has a format .* Nothing was installed\./);
    assert.equal(readFileSync(saved(), "utf8"), text);
    assert.deepEqual(readdirSync(`${home}/.config/herdr-app`), ["programs.json"]);
    assert.ok(!existsSync(link));
  });
}

test("a programs.json that is a link stays a link", () => {
  writeFileSync(`${home}/mine.json`, "{}");
  symlinkSync(`${home}/mine.json`, saved());
  install();
  assert.ok(lstatSync(saved()).isSymbolicLink());
  assert.deepEqual(JSON.parse(readFileSync(`${home}/mine.json`, "utf8")), { programs: { devin, droid } });
});

test("if the new programs.json can't take its place, the one in use stays whole", () => {
  writeFileSync(saved(), "{}");
  const broken = `${home}/broken`;
  mkdirSync(broken);
  writeFileSync(`${broken}/mv`, '#!/bin/sh\ncase "$*" in *programs.json*) exit 1;; esac\nexec /bin/mv "$@"\n', { mode: 0o755 });
  assert.match(refused({ PATH: `${broken}:${programs}:/usr/bin:/bin` }), /programs\.json could not be written, and it was not changed/);
  assert.equal(readFileSync(saved(), "utf8"), "{}");
  assert.deepEqual(leftovers(), []);
});

test("Herdr in a folder out of the PATH is said, and not that it wasn't found", () => {
  assert.match(refused({ PATH: "/usr/bin:/bin" }), /^herdr-app was not found\.$/m);
  mkdirSync(`${home}/.local/bin`, { recursive: true });
  cpSync(`${programs}/herdr-app`, `${home}/.local/bin/herdr-app`);
  assert.match(refused({ PATH: "/usr/bin:/bin" }), /^herdr-app is in .*\/\.local\/bin, which is not in your PATH\. Add that folder/m);
});
