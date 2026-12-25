import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { existsSync, lstatSync, lutimesSync, mkdirSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { cx, prepare } from "./support/command.mjs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { ChatImages } = await import(base + "chat-images.js");
const { BotsChat } = await import(base + "chat.js");
const { RoomChat } = await import(base + "room.js");
const { readBot } = await import(base + "team.js");

const folder = () => `${realpathSync(world.home)}/pictures`;
const links = () => `${world.home}/.config/herdr-app/bots-images`;

function png(width, height) {
  const part = (type, data) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    return Buffer.concat([size, Buffer.from(type), data, Buffer.alloc(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), part("IHDR", header), part("IDAT", deflateSync(Buffer.alloc(8))), part("IEND", Buffer.alloc(0))]);
}

function jpeg(width, height, turn) {
  const size = Buffer.from([0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0, 0, 2, 0, 0, 3, 0, 0]);
  const entry = Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn ?? 1, 0, 0]);
  const exif = Buffer.concat([Buffer.from("Exif\0\0MM\0*", "latin1"), Buffer.from([0, 0, 0, 8, 0, 1]), entry]);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2]), exif, size]);
}

function save(name, data) {
  writeFileSync(`${folder()}/${name}`, data);
  return `${folder()}/${name}`;
}

async function shown(text, more = {}, images = new ChatImages()) {
  const work = [];
  images.follow([{}], () => ({ id: "a", text, folder: folder(), ...more }), { spawn: (task) => work.push(task({ notify() {} })) });
  await Promise.all(work);
  return images.shown.get("a").map(({ path, width, height, source }) => ({ name: path.replace(`${folder()}/`, ""), width, height, target: readlinkSync(`${world.home}/.config/herdr-app/${source}`), source }));
}

const names = async (...given) => (await shown(...given)).map(({ name }) => name);

beforeEach(async () => {
  await prepare();
  for (const place of [folder(), links()]) rmSync(place, { recursive: true, force: true });
  mkdirSync(folder(), { recursive: true });
  mkdirSync(`${world.home}/.config/herdr-app`, { recursive: true });
});

test("an image appears from inline code, plain text and an image of the folder of the bot, once each", async () => {
  const path = save("a b.png", png(100, 50));
  save("c.jpg", jpeg(80, 40));
  assert.deepEqual(await names(`\`${path}\` and ${folder()}/c.jpg, ![c](c.jpg) ![web](https://a.b/x.png)`), ["c.jpg", "a b.png"]);
  assert.deepEqual(await names(`${folder()}/c.jpg \`x\``, { isTyped: true }), ["c.jpg"]);
  assert.deepEqual(await names(`\`\`\`\n${folder()}/c.jpg\n\`\`\``), []);
});

test("the size is known before the drawing, inside the limits and with the turn of a photo", async () => {
  const sizes = async (name, data) => (await shown(`\`${save(name, data)}\``)).map(({ width, height }) => [width, height]);
  assert.deepEqual(await sizes("a.png", png(100, 50)), [[100, 50]]);
  assert.deepEqual(await sizes("b.png", png(1920, 1080)), [[480, 270]]);
  assert.deepEqual(await sizes("c.png", png(100, 3600)), [[10, 360]]);
  assert.deepEqual(await sizes("d.jpg", jpeg(300, 200)), [[300, 200]]);
  assert.deepEqual(await sizes("e.jpg", jpeg(300, 200, 6)), [[200, 300]]);
  assert.deepEqual(await sizes("f.jpg", jpeg(300, 200, 3)), [[300, 200]]);
});

test("a file that is missing, broken, too large or of another kind shows nothing", async () => {
  const cases = { "a.png": "text", "b.png": "GIF89a\x10\0\x10\0", "c.png": png(5000, 5000), "d.jpg": Buffer.from([0xff, 0xd8, 0xff]), "e.png": png(0, 5), "f.png": "", "g.png": Buffer.concat([png(10, 10), Buffer.alloc(15 * 1024 * 1024)]) };
  for (const [name, data] of Object.entries(cases)) assert.deepEqual(await names(`\`${save(name, data)}\``), [], name);
  mkdirSync(`${folder()}/h.png`);
  assert.deepEqual(await names(`\`${folder()}/h.png\` \`${folder()}/none.png\``), []);
});

test("only the first six images of a message appear", async () => {
  const paths = Array.from({ length: 8 }, (_empty, index) => `\`${save(`${index}.png`, png(9, 9))}\``);
  assert.equal((await names(paths.join(" "))).length, 6);
});

test("a changed file gets another link, and the same file keeps its own", async () => {
  const text = `\`${save("a.png", png(10, 10))}\``;
  const [first] = await shown(text);
  assert.equal(first.target, `${folder()}/a.png`);
  assert.equal((await shown(text))[0].source, first.source);
  save("a.png", Buffer.concat([png(20, 10), Buffer.alloc(3)]));
  const [second] = await shown(text);
  assert.notEqual(second.source, first.source);
  assert.equal(second.width, 20);
});

test("only old links of the app leave, and never the image", async () => {
  const path = save("a.png", png(10, 10));
  const [{ source }] = await shown(`\`${path}\``);
  const own = `${world.home}/.config/herdr-app/${source}`;
  const other = `${links()}/mine.png`;
  const file = `${links()}/${"0".repeat(32)}.png`;
  symlinkSync(path, other);
  writeFileSync(file, "");
  const old = new Date(Date.now() - 31 * 86400000);
  for (const place of [own, other, file]) lutimesSync(place, old, old);
  await shown(`\`${save("b.png", png(10, 10))}\``);
  assert.ok(!existsSync(own));
  assert.ok(lstatSync(other).isSymbolicLink() && existsSync(file) && existsSync(path));
  assert.equal(readdirSync(links()).length, 3);
});

test("a message is read once, and one that arrives is read alone", async () => {
  const images = new ChatImages();
  const path = save("a.png", png(10, 10));
  let notices = 0;
  let readings = 0;
  const follow = async (messages) => {
    const work = [];
    images.follow(messages, (message) => message, { spawn: (task) => work.push(task({ notify: () => notices++ })) });
    readings += work.length;
    await Promise.all(work);
  };
  const first = { id: "a", text: `\`${path}\``, folder: folder() };
  const messages = [first];
  await follow(messages);
  await follow(messages);
  assert.equal(readings, 1);
  await follow([first, { id: "b", text: "Hi", folder: folder() }]);
  assert.equal(notices, 1);
  assert.equal(images.shown.get("a").length, 1);
  await follow([{ id: "b", text: "Hi", folder: folder() }]);
  assert.equal(images.shown.has("a"), false);
});

const drawn = (element) => {
  const node = element?.node;
  if (!node) return [];
  return [...(node.kind === "image" ? [node.args] : []), ...node.kids.flatMap(drawn)];
};

test("a chat and a room draw the image under the message", async () => {
  const [{ source }] = await shown(`\`${save("a.png", png(10, 10))}\``);
  const found = [{ path: "/a.png", source, width: 10, height: 10 }];
  const chat = new BotsChat();
  chat.init({ ...cx, notify() {} }, null);
  const time = new Date().toISOString();
  for (const kind of ["reply", "mine"]) {
    chat.images.shown.set(kind, found);
    assert.deepEqual(drawn(chat.row(readBot("writer"), { kind, id: kind, time, text: "x" }, null)), [source]);
  }
  const room = new RoomChat();
  room.init({ ...cx, notify() {} });
  room.name = "team";
  for (const sender of ["writer", null]) {
    room.images.shown.set(1, found);
    assert.deepEqual(drawn(room.row({ id: 1, sender, time, text: "x" }, null)), [source]);
  }
});
