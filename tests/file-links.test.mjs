import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { labelledMarkdown, labelledTyped, markdownView, openLink, phoneMarkdown, typedView } = await import(base + "labels.js");
const { openFile } = await import(base + "file-links.js");

const folder = realpathSync(mkdtempSync(`${tmpdir()}/file-links-`));
const opened = `${folder}/opened`;
const path = process.env.PATH;
mkdirSync(`${folder}/programs`);
writeFileSync(`${folder}/programs/open`, `#!/bin/sh\nprintf '%s\\n' "$@" >> '${opened}'\n`);
chmodSync(`${folder}/programs/open`, 0o755);
process.env.PATH = `${folder}/programs:${path}`;
after(() => rmSync(folder, { recursive: true, force: true }));

const markdown = (text) => labelledMarkdown(text).text;
const same = (...texts) => texts.forEach((text) => assert.equal(markdown(text), text));
const cx = { open_url: (url) => assert.fail(url) };

beforeEach(() => {
  rmSync(opened, { force: true });
  Object.assign(world, { notified: [], shared: { "bots.agents": { dante: "claude" }, "bots.names": { dante: "mango" } }, props: { botsRoot: "~/botz" } });
});

async function opens(name, ...given) {
  rmSync(opened, { force: true });
  await openFile(name);
  assert.deepEqual(readFileSync(opened, "utf8").trim().split("\n"), given);
}

function file(name) {
  writeFileSync(`${folder}/${name}`, "");
  return `${folder}/${name}`;
}

test("a path in inline code is a link, and keeps its look", () => {
  assert.equal(markdown("See `/Users/a/342-motion/index.html`."), "See [`/Users/a/342-motion/index.html`](file:///Users/a/342-motion/index.html).");
  assert.equal(markdown("- `~/a b/two (1).png`"), `- [\`~/a b/two (1).png\`](file://${world.home}/a%20b/two%20%281%29.png)`);
  assert.equal(markdown("`/tmp/a.js:12:3`"), "[`/tmp/a.js:12:3`](file:///tmp/a.js%3A12%3A3)");
});

test("a path in plain text is a link, without the sign that ends the sentence", () => {
  assert.equal(markdown("**/Users/a/x_y.md**, (/tmp/b.png). Then /tmp/c/."), "**[\\/Users\\/a\\/x\\_y\\.md](file:///Users/a/x_y.md)**, ([\\/tmp\\/b\\.png](file:///tmp/b.png)). Then [\\/tmp\\/c\\/](file:///tmp/c/).");
  assert.equal(labelledTyped("open /tmp/a.html!").text, "open [\\/tmp\\/a\\.html](file:///tmp/a.html)\\!");
});

test("commands, patterns, addresses, links and blocks of code stay as they are", () => {
  same("`/clear`", "/clear and /compact", "a/tmp/b", "https://a.b/Users/x.html", "/tmp/*.png", "/tmp/{a,b}", "/tmp/x*.png", "/tmp/x{a,b}", "`/tmp/*.png`", "`/tmp/a b`", "`/tmp/run.sh --all x.js`", "`cat /tmp/a.txt`", "[see](/Users/a/b.html)", "[`/tmp/a.png`](https://a.b)", "```\n/tmp/a.png\n```", "    /tmp/a.png", "src/tmp/a.js", "and/or");
});

test("names and paths work in the same message, and the mark of the name is in its place", () => {
  const { text, labels } = labelledMarkdown("`/tmp/a.png` for @dante in /tmp/b");
  assert.deepEqual(labels.map(({ start, end }) => text.slice(start, end)), ["\\@mango"]);
  assert.match(text, /^\[`\/tmp\/a\.png`\]\(file:\/\/\/tmp\/a\.png\) for \[\\@mango\]\(herdr-bots:.*\) in \[\\\/tmp\\\/b\]\(file:\/\/\/tmp\/b\)$/);
});

test("the phone doesn't get links to files of the Mac", () => {
  assert.equal(phoneMarkdown("`/tmp/a.png`"), "`/tmp/a.png`");
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

test("only Command and click opens a path, and a click alone says how", async () => {
  const page = file("page one.html");
  const view = markdownView("1", `\`${page}\``);
  const press = (platform) => view.node.calls.find(([key]) => key === "on_mouse_down")[1][1]({ modifiers: { platform } });
  const url = labelledMarkdown(`\`${page}\``).text.match(/\((file:.*)\)$/)?.[1] ?? `file://${encodeURI(page)}`;
  press(false);
  openLink(url, cx);
  await settle();
  assert.equal(world.notified[0].title, "Press Command and click to open the file");
  assert.throws(() => readFileSync(opened));
  press(true);
  openLink(url, cx);
  await settle();
  assert.equal(readFileSync(opened, "utf8"), `${page}\n`);
  assert.ok(typedView("2", "see /tmp/a").node);
});

test("a page and a picture open, a source opens as text, and a line number is left out", async () => {
  await opens(file("a.HTML"), `${folder}/a.HTML`);
  await opens(file("100%25.png"), `${folder}/100%25.png`);
  await opens(`${file("run.sh")}:12:3`, "-t", `${folder}/run.sh`);
});

test("what could run is only shown in the Finder, also behind another name", async () => {
  mkdirSync(`${folder}/Bad.app`);
  mkdirSync(`${folder}/plain`);
  for (const name of ["go.command", "a.webloc", "a.terminal", "noextension", "a.dmg"]) await opens(file(name), "-R", `${folder}/${name}`);
  await opens(`${folder}/Bad.app`, "-R", `${folder}/Bad.app`);
  await opens(`${folder}/plain`, `${folder}/plain`);
  symlinkSync(`${folder}/go.command`, `${folder}/nice.html`);
  await opens(`${folder}/nice.html`, "-R", `${folder}/go.command`);
});

test("a path that doesn't exist says so, and its text never runs", async () => {
  await openFile(`${folder}/$(touch ${folder}/ran)'; touch ${folder}/ran; '.html`);
  assert.match(world.notified[0].body, /It doesn't exist now/);
  assert.throws(() => readFileSync(`${folder}/ran`));
  assert.throws(() => readFileSync(opened));
});

test("a link to a file of another computer is not a path", () => {
  const urls = [];
  for (const url of ["file://server/a.html", "//server/a.html", "https://a.b"]) openLink(url, { open_url: (given) => urls.push(given) });
  assert.equal(urls.length, 3);
});
