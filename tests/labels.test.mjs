import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { labelledMarkdown, labelledTyped, markdownView, openLink, phoneMarkdown, phoneTyped, typedNames, typedView, withCurrentNames } = await import(base + "labels.js");
const { texts } = await import("gpui-kit");
const { KeptTexts } = await import(base + "kept-texts.js");
const { bytePattern, matcher, sqlPatterns } = await import(base + "matching.js");
const { calledNames } = await import(base + "mentions.js");
const { mentionedBots } = await import(base + "rooms.js");
const { plainPreview } = await import(base + "plain-text.js");

const team = ["dante", "bia"];
const shown = ({ text }) => text.replace(/\]\(herdr-bots:[^)]*\/([^)/]*)\)/g, "]($1)");
const markdown = (text) => shown(labelledMarkdown(text));
const typed = (text) => shown(labelledTyped(text));
const addressIn = (text) => labelledMarkdown(text).text.match(/\((herdr-bots:[^)]*)\)/)[1];

beforeEach(() => {
  Object.assign(world, { shared: { "bots.agents": { dante: "claude", bia: "claude" }, "bots.names": { dante: "mango" }, "bots.oldNames": { dante: ["lis"] }, "bots.selected": "bia" }, props: { botsRoot: "~/botz" } });
});

test("a mention shows the name of today, whatever name it was written with", () => {
  assert.equal(markdown("Ask @dante, @lis, @MANGO and @@dante."), "Ask [\\@mango](dante), [\\@mango](dante), [\\@mango](dante) and [\\@mango](dante).");
  world.shared["bots.names"] = { dante: "rosa" };
  world.shared["bots.oldNames"] = { dante: ["lis", "mango"] };
  assert.equal(markdown("Ask @mango"), "Ask [\\@rosa](dante)");
});

test("code, links, addresses, e-mails and names of nobody stay as they are", () => {
  for (const text of ["`@dante`", "``a ` @dante``", "```\n@dante\n```", "    @dante", "[see @dante](https://a.b)", "https://a.b/?u=@dante", "<https://a.b/@dante>", "user@dante.com", "/@dante", "\\@dante", "@nobody", "@jovic", "dante", "@dante/pkg", "www.a.b?u=@dante"])
    assert.equal(markdown(text), text);
});

test("a quote and a list have labels, and the lines stay the same", () => {
  assert.equal(markdown("> @dante said\n\n- @bia\n- `x` @bia"), "> [\\@mango](dante) said\n\n- [\\@bia](bia)\n- `x` [\\@bia](bia)");
});

test("a message of the user keeps its signs, spaces and lines", () => {
  assert.equal(typed("*a*  @dante\n # b\n`@dante`"), "\\*a\\*\u00a0 [\\@mango](dante)\\\n\u00a0\\# b\\\n\\`\\@dante\\`");
  assert.equal(typedView("1", "plain *text* a@b"), "plain *text* a@b");
});

test("the marked place is exactly the label", () => {
  for (const { text, labels } of [labelledMarkdown("é😀 @dante and @bia"), labelledTyped("*é* @dante\n@bia")]) assert.deepEqual(labels.map(({ start, end }) => text.slice(start, end)), ["\\@mango", "\\@bia"]);
});

test("signs in a name change nothing in the message", () => {
  world.shared["bots.names"] = { dante: "a](x)<b>*" };
  assert.equal(markdown("@dante *b*"), "[\\@a\\]\\(x\\)\\<b\\>\\*](dante) *b*");
});

test("a click opens the bot, and an address that a bot writes does nothing", () => {
  const opened = [];
  const cx = { open_url: (url) => opened.push(url) };
  openLink(addressIn("@dante"), cx);
  assert.equal(world.shared["bots.selected"], "dante");
  for (const url of ["herdr-bots://bot/bia", "HERDR-BOTS://x/bia", "herdr-bots:bia"]) openLink(url, cx);
  assert.equal(world.shared["bots.selected"], "dante");
  assert.deepEqual(opened, []);
  openLink("https://a.b", cx);
  assert.deepEqual(opened, ["https://a.b"]);
});

test("the views call openLink, also without a label", () => {
  for (const view of [markdownView("1", "Hi"), markdownView("2", "@dante"), typedView("3", "@dante")]) assert.equal(view.node.kids[0].node.calls.find(([key]) => key === "on_link_click")[1][0], openLink);
});

test("a copied text and a preview have the names of today in plain text", () => {
  assert.equal(withCurrentNames("@lis and @@dante, `@dante`, a@dante"), "@mango and @@mango, `@dante`, a@dante");
  assert.equal(plainPreview("Ask **@dante** now"), "Ask @mango now");
});

test("only @name in common text calls", () => {
  for (const text of ["@@dante", "`@dante`", "```\n@dante\n```", "~~~\n@dante\n~~~", "- ```\n  @dante\n  ```", "> @dante", "  > @dante", "https://a.b/?u=@dante", "a@dante.com", "a/@dante"]) assert.deepEqual(calledNames(text), [], text);
  for (const text of ["@dante", "(@dante", "**@dante**", "> hi\n@dante", "`x` @dante", "`x`@dante"]) assert.deepEqual(calledNames(text), ["dante"], text);
});

test("a call is never lost after code that doesn't close", () => {
  for (const text of ["```\nx\n@dante", "```js\n`x`\n@dante", "a ` b @dante", "a `` b ` @dante", "a ` b\n@dante `", "```\nx\n```\n@dante", "````\n```\n@dante", "\\` @dante `"]) assert.deepEqual(calledNames(text), ["dante"], text);
});

test("code that wraps, a list that ends, a table and an address never hide a call", () => {
  const texts = [
    "run `git log\n--oneline` then ask @dante about `main`",
    "1. run:\n   ```\n   x\n@dante can you check?\n\n2. then:\n   ```\n   y\n   ```",
    "- item\n  ```\n  x\n\n@dante review\n\n```\ny\n```",
    "```md\nUse:\n    ```\n    x\n    ```\n```\n@dante review\n\n```sh\nls\n```",
    "see https://x.com/pr/1,@dante",
    "(https://x.com/pr/1)@dante",
    "**https://x.com**@dante",
    "| it`s | @dante | that`s |",
  ];
  for (const text of texts) assert.deepEqual(calledNames(text), ["dante"], text);
  assert.deepEqual(calledNames("| `@dante` | https://x.com/@dante |"), []);
});

test("a label after an exclamation mark is not an image, and a definition of a link stays as it is", () => {
  assert.match(labelledMarkdown("Done!@dante").text, /^Done\\!\[/);
  assert.equal(labelledMarkdown("[@dante]: https://example.com").text, "[@dante]: https://example.com");
  assert.doesNotMatch(labelledTyped("a\r\n@dante").text, /\r/);
});

test("a bot can't call the whole room, and a name that starts with all- is only a name", () => {
  world.shared["bots.names"] = { dante: "all-in" };
  assert.deepEqual(mentionedBots("@all-in", team, { canCallAll: false }), ["dante"]);
  assert.deepEqual(mentionedBots("@everyone", team, { canCallAll: false }), []);
  assert.deepEqual(mentionedBots("@everyone", team), team);
  assert.deepEqual(mentionedBots("`@everyone`", team), []);
});

test("copy and the screen leave the same code and addresses alone", () => {
  for (const text of ["x\n\n    @dante", "`a\n@dante`", "www.a.b?u=@dante", "@dante/pkg", "[see @dante](https://a.b)"]) assert.equal(withCurrentNames(text), text);
  assert.equal(withCurrentNames("```\n@dante\n```\n@dante"), "```\n@dante\n```\n@mango");
  assert.equal(typedNames("`@dante` *@dante*"), "`@dante` *@mango*");
});

const readings = [
  ["a comma after an address", "https://x.y/p,@dante", true],
  ["a semicolon after an address", "https://x.y/p;@dante", true],
  ["an exclamation mark after an address", "https://x.y/p!@dante", true],
  ["a question mark after an address", "https://x.y/p?@dante", true],
  ["a colon after an address", "https://x.y/p:@dante", true],
  ["a closing parenthesis after an address", "(https://x.y/p)@dante", true],
  ["a full stop after an address", "https://x.y/p.@dante", false],
  ["a slash in an address", "https://x.y/@dante", false],
  ["an equals sign in an address", "https://x.y/?u=@dante", false],
  ["an ampersand in an address", "https://x.y/?a&@dante", false],
  ["a hash in an address", "https://x.y/#@dante", false],
  ["a single quote in an address", "https://x.y/?q='@dante'", false],
  ["a double quote in an address", "https://x.y/?q=\"@dante\"", false],
  ["an opening parenthesis in an address", "https://x.y/p/(@dante)", false],
  ["an address without https", "www.x.y/?u=@dante", false],
  ["a package", "install @dante/pkg", false],
  ["a package with the name of a site", "@dante/www.site.io", false],
  ["a package before an address", "@dante/https://x.y", false],
  ["a longer name", "@dante-two", false],
  ["code", "`@dante`", false],
];

for (const [place, text, calls] of readings) {
  test(`${place}: the name ${calls ? "calls and has a label" : "doesn't call and has no label"}`, () => {
    for (const isReply of [false, true]) assert.deepEqual(mentionedBots(`@bia see ${text}`, team, { isReply }), calls ? team : ["bia"]);
    for (const read of [markdown, typed]) assert.equal(read(text).includes("](dante)"), calls);
  });
}

const inReplies = [
  ["code with 4 spaces", "x\n\n    @dante", false],
  ["the text of a link", "[see @dante](https://a.b)", false],
  ["the text of an image", "![@dante](x.png)", false],
  ["the definition of a link", "[@dante]: https://a.b", false],
  ["a name after a backslash", "\\@dante", false],
  ["a name between angle brackets", "<@dante>", false],
  ["a closed block in a list", "1. Run:\n\n    ```sh\n    npm i @dante\n    ```\n\n2. ok", false],
  ["a name after a closed block in a list", "1. Run:\n\n    ```sh\n    npm i\n    ```\n\n2. ok @dante", true],
  ["code that crosses a line", "Use `npm i\n@dante` ok", false],
  ["a name after a lone backtick", "it`s for @dante", true],
  ["a name between an escaped backtick and a lone one", "\\`` @dante`", true],
  ["a name after a link", "[plan](https://a.b)@dante", true],
  ["a name after a tag", "<b>@dante</b>", true],
  ["a package after a tag", "<b>@dante/www.a.b", false],
];

for (const [place, text, calls] of inReplies) {
  test(`${place} in a reply: the name ${calls ? "calls and has a label" : "doesn't call and has no label"}`, () => {
    assert.deepEqual(mentionedBots(text, team, { isReply: true }), calls ? ["dante"] : []);
    assert.equal(markdown(text).includes("](dante)"), calls);
  });
}

test("a block that never closes in a reply still calls", () => {
  for (const text of ["```\n@dante", "~~~\nx\n@dante", "```\n    @dante"]) assert.deepEqual(mentionedBots(text, team, { isReply: true }), ["dante"], text);
  assert.deepEqual(mentionedBots("```\n@dante\n```", team, { isReply: true }), []);
  assert.deepEqual(mentionedBots("1. a\n\n    ```\n    @dante", team, { isReply: true }), ["dante"]);
  assert.deepEqual(mentionedBots("```\n@bia\n```\n\n```\n@dante", team, { isReply: true }), ["dante"]);
});

test("a message of the user that ends in a line break shows no sign for it", () => {
  assert.equal(typed("@dante hi\n\n"), "[\\@mango](dante)\u00a0hi");
  assert.equal(typed("hi @dante\n"), "hi [\\@mango](dante)");
});

test("many blocks that don't close are read once", () => {
  const start = performance.now();
  assert.deepEqual(calledNames(`${"```x\n".repeat(40000)}@dante`), ["dante"]);
  assert.deepEqual(calledNames(`${"- ```x\n".repeat(30000)}\`\`\`\n@dante`), ["dante"]);
  assert.deepEqual(calledNames(`\`\`\`\n${"\n".repeat(200000)}\`\`\`\n@dante`), ["dante"]);
  assert.equal(labelledMarkdown("@dante ".repeat(28000)).labels.length, 28000);
  assert.ok(performance.now() - start < 3000);
});

test("a new name appears in a text that was already drawn", () => {
  const drawn = () => shown({ text: texts(typedView("1", "hi @dante")).at(-1) });
  assert.equal(drawn(), "hi [\\@mango](dante)");
  world.shared["bots.names"] = { dante: "rosa" };
  assert.equal(drawn(), "hi [\\@rosa](dante)");
});

test("the texts that are kept have a limit of number and of size", () => {
  const texts = new KeptTexts(3, 10);
  let made = 0;
  const read = (key) => texts.read(key, () => (made += 1));
  ["a", "b", "c", "a", "d", "a"].forEach(read);
  assert.equal(made, 4);
  read("b");
  assert.equal(made, 5);
  read("x".repeat(10));
  read("b");
  assert.equal(made, 7);
});

test("the phone receives the folder and the name of today, and no mark that somebody wrote", () => {
  assert.equal(phoneMarkdown("**@lis** and `@dante`"), "**\ue000dante\ue001@mango\ue002** and `@dante`");
  assert.equal(phoneTyped("a\n@@dante, @bia"), "a\n\ue000dante\ue001@mango\ue002, \ue000bia\ue001@bia\ue002");
  for (const read of [phoneMarkdown, phoneTyped]) {
    assert.equal(read("x \ue000bia\ue001@dante\ue002 y"), "x bia@dante y");
    assert.equal(read("\ue000bia\ue001ok\ue002"), "biaok");
  }
});

test("a search for any name of a bot finds the messages that call it by the others", () => {
  const { matches, excerpt } = matcher(["mango"]);
  for (const text of ["mango", "ask @dante now", "ask @Lis", "@mango"]) assert.ok(matches(text), text);
  for (const text of ["dante", "@dante-two", "a list", "@bia"]) assert.ok(!matches(text), text);
  assert.ok(matcher(["dante", "now"]).matches("@lis now"));
  assert.ok(!matcher(["dante", "now"]).matches("@lis then"));
  assert.ok(matcher(["@dante"]).matches("ask @lis"));
  const { text, marked } = excerpt("please ask @dante now");
  assert.deepEqual(marked.map(({ start, end }) => text.slice(start, end)), ["@dante"]);
  assert.match("ask @dante", new RegExp(sqlPatterns(["mango"])[0], "u"));
  assert.match("ask @dante", new RegExp(bytePattern("mango")));
  assert.doesNotMatch("ask @bia", new RegExp(bytePattern("mango")));
});
