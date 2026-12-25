import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cx, prepare } from "./support/command.mjs";
const { texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { showImagesAsText } = await import(base + "image-text.js");
const { BotsChat } = await import(base + "chat.js");
const { RoomChat } = await import(base + "room.js");
const { readBot } = await import(base + "team.js");

const image = "![chart](chart.png)";
const written = `Done: ${image}\n\n\`\`\`\n${image}\n\`\`\``;
const expected = `Done: chart (\`chart.png\`)\n\n\`\`\`\n${image}\n\`\`\``;

beforeEach(prepare);

test("a chat shows the text and the path of an image, and Copy keeps what the bot wrote", () => {
  const chat = new BotsChat();
  chat.init({ ...cx, notify() {} }, null);
  const item = { kind: "reply", id: "a", time: new Date().toISOString(), text: written };
  assert.ok(texts(chat.row(readBot("writer"), item, null)).join("\n").includes(expected));
  let copied;
  chat.copy(item, { ...cx, timer: { after() {} }, write_to_clipboard: (text) => (copied = text) });
  assert.equal(copied, written);
});

test("a room shows the text and the path of an image", () => {
  const room = new RoomChat();
  room.init({ ...cx, notify() {} });
  assert.ok(texts(room.row({ id: 1, sender: "writer", text: written, time: new Date().toISOString() }, null)).join("\n").includes(expected));
});

const shown = {
  "no text": ["![](out/a.png)", "`out/a.png`"],
  "a path with spaces": ["![my chart](<my folder/a b.png>)", "my chart (`my folder/a b.png`)"],
  "a title": ['![chart](chart.png "The title")', "chart (`chart.png`)"],
  "parentheses in the path": ["![a](fig(1).png)", "a (`fig(1).png`)"],
  "a backtick in the path": ["![a](t`b.png)", "a (``t`b.png``)"],
  "an escaped sign in the path": ["![a](my\\_chart.png)", "a (`my_chart.png`)"],
  "a web address": ["![web](https://example.com/a.png)", "[web](<https://example.com/a.png>)"],
  "a web address without text": ["![](https://example.com/a.png)", "<https://example.com/a.png>"],
  "a web address with signs that end a link": ["![a](http://a/b>c)", "[a](<http://a/b%3Ec>)"],
  "a web address with spaces and no text": ["![](<https://a.com/a<b c.png>)".replace("a<b", "a\\<b"), "<https://a.com/a%3Cb%20c.png>"],
  "an image inside a link": [`[${image}](https://example.com)`, "[chart (`chart.png`)](https://example.com)"],
  "a web image inside a link": ["[![web](https://a.com/i.png)](https://b.com)", "[web (`https://a.com/i.png`)](https://b.com)"],
  "a reference": ["![chart][One]\n\n[one]: chart.png", "chart (`chart.png`)\n\n[one]: chart.png"],
  "a reference by its text": ["![one]\n\n[one]: chart.png", "one (`chart.png`)\n\n[one]: chart.png"],
  "an image written in the address": ["![a](data:image/png;base64,AAAA)", "a (`data:image/png;base64`)"],
  "a nested list": ["- item\n  - ![a](a.png)\n\n    ![b](b.png)", "- item\n  - a (`a.png`)\n\n    b (`b.png`)"],
  "a quote": ["> ![a](a.png)", "> a (`a.png`)"],
  "text after a block of code": ["```\nx\n```\n![a](a.png)", "```\nx\n```\na (`a.png`)"],
  "two images together": ["![a](a.png)![b](b.png)", "a (`a.png`)b (`b.png`)"],
  "two images without text together": ["![](a.png)![](b.png)", "`a.png` `b.png`"],
  "a sign before a web image": ["Done!![c](https://a.com/i.png)", "Done\\![c](<https://a.com/i.png>)"],
  "an escaped sign before a web image": ["\\!![c](https://a.com/i.png)", "\\![c](<https://a.com/i.png>)"],
  "two signs before an image": ["Done!!![c](c.png)", "Done!!c (`c.png`)"],
  "two web images inside a link": ["[![a](https://a.com/a.png) ![b](https://a.com/b.png)](https://c.com)", "[a (`https://a.com/a.png`) b (`https://a.com/b.png`)](https://c.com)"],
  "text after a block with a quote inside": ["```md\n> ```js\n> x\n> ```\n![c](c.png)\n```\n\n![d](d.png)", "```md\n> ```js\n> x\n> ```\n![c](c.png)\n```\n\nd (`d.png`)"],
  "text after a quote with a block that is not closed": ["> ```\n> ![a](a.png)\n\n![c](c.png)", "> ```\n> ![a](a.png)\n\nc (`c.png`)"],
  "text after a list with a block that is not closed": ["- ```\n  ![a](a.png)\n\n![c](c.png)", "- ```\n  ![a](a.png)\n\nc (`c.png`)"],
  "text after marks with four spaces": ["Text:\n    ```js\n    foo\n    ```\n\n![c](c.png)", "Text:\n    ```js\n    foo\n    ```\n\nc (`c.png`)"],
  "text after marks with four spaces and a blank line": ["Text:\n\n    ```js\n    foo\n    ```\n\n![c](c.png)", "Text:\n\n    ```js\n    foo\n    ```\n\nc (`c.png`)"],
  "a lone backtick in the item before": ["- a ` b\n- ![c](c.png) ` c", "- a ` b\n- c (`c.png`) ` c"],
  "text in the next line of a list": ["- item\n![c](c.png)", "- item\nc (`c.png`)"],
};
for (const [name, [text, result]] of Object.entries(shown)) test(`image with ${name}`, () => assert.equal(showImagesAsText(text), result));

const unchanged = {
  "a block of code": `\`\`\`md\n${image}\n\`\`\``,
  "a block with other marks inside": `~~~~\n~~~\n\`\`\`\n${image}\n~~~~`,
  "a block that is not closed": `\`\`\`\n${image}\n\n${image}`,
  "a block in a list": `- item\n\n  \`\`\`\n  ${image}\n  \`\`\``,
  "a block in a quote": `> \`\`\`\n> ${image}\n> \`\`\``,
  "a block made with spaces": `Text\n\n    ${image}\n\n    ${image}`,
  "a block made with spaces in a list": `- item\n\n      ${image}`,
  "a block made with spaces below a title": `# Title\n    ${image}`,
  "a block made with spaces below a line": `* * *\n\n    ${image}`,
  "marks with four spaces in a block": `\`\`\`\n    \`\`\`\n${image}\n\`\`\``,
  "code in a line": `Write \`${image}\` or \`\`a \` ${image}\`\``,
  "a backslash before the image": "\\![chart](chart.png)",
  "an HTML image": '<img src="chart.png" alt="chart"> ![',
  "a reference that does not exist": "![chart][none]",
  "a text without images": "[chart](chart.png)!",
};
for (const [name, text] of Object.entries(unchanged)) test(`${name} stays as it was written`, () => assert.equal(showImagesAsText(text), text));

test("a hard text does not hold the drawing", () => {
  const hard = ["![".repeat(10000), `![${"[a]".repeat(6600)}`, `![a](${"(".repeat(19000)}`, '![a](b "'.repeat(2500), `![a](b) ${"` `` ".repeat(3900)}`, "![a](a.png)".repeat(1800), "![](https://a.com/a.png) ".repeat(750), `![a](b) ${"!".repeat(19000)}`];
  const start = performance.now();
  hard.forEach(showImagesAsText);
  assert.ok(performance.now() - start < 1000);
});

test("a block of code in many quotes does not hold the drawing", () => {
  const quotes = (count) => "> ".repeat(count);
  const text = `${image}\n\n${quotes(30)}\`\`\`\n${quotes(30)}x\n${quotes(29)}y`;
  const start = performance.now();
  assert.ok(showImagesAsText(text).startsWith("chart (`chart.png`)"));
  assert.ok(performance.now() - start < 2000);
});

test("a message is read once, and only the last 200 are kept", (context) => {
  const split = context.mock.method(String.prototype, "split");
  const readings = (text) => {
    const before = split.mock.callCount();
    const result = showImagesAsText(text);
    return { result, isRead: split.mock.callCount() > before };
  };
  const first = `${image} first`;
  assert.deepEqual(readings(first), { result: "chart (`chart.png`) first", isRead: true });
  assert.deepEqual(readings(first), { result: "chart (`chart.png`) first", isRead: false });
  Array.from({ length: 200 }, (_empty, index) => showImagesAsText(`${image} ${index}`));
  assert.equal(readings(first).isRead, true);
});

test("a message that is too long stays as it was written", () => {
  const fitting = image + "a".repeat(20000 - image.length);
  assert.notEqual(showImagesAsText(fitting), fitting);
  assert.equal(showImagesAsText(`${fitting}a`), `${fitting}a`);
});
