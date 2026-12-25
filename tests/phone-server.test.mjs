import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const program = fileURLToPath(new URL("../mods/bots/phone/server.pl", import.meta.url));
const driver = fileURLToPath(new URL("support/phone.pl", import.meta.url));
const base = mkdtempSync(join(tmpdir(), "herdr-bots-phone-"));
const folder = join(base, "bots-phone");
const network = { address: "192.168.1.10", mask: "255.255.255.0", router: "aa:bb:cc:dd:ee:ff", name: "home.local" };
const host = "home.local:4820";
const hashOf = (text) => createHash("sha256").update(text).digest("hex");
const secret = "a".repeat(64);
const phone = "0123456789abcdef";
const cookie = `bots_phone=${phone}.${secret}`;
const save = (name, value) => writeFileSync(join(folder, name), typeof value === "string" ? value : JSON.stringify(value));
const load = (name) => JSON.parse(readFileSync(join(folder, name), "utf8"));

after(() => rmSync(base, { recursive: true, force: true }));

beforeEach(() => {
  rmSync(folder, { recursive: true, force: true });
  ["", "conversations", "messages", "answers", "phones", "done"].forEach((name) => mkdirSync(join(folder, name), { mode: 0o700 }));
  save("config.json", { enabled: true, since: 0, port: 4820, router: network.router });
  save("alive.json", String(Date.now()));
  save("state.json", { paused: false, bots: [{ name: "ana", status: "idle", can_write: true }, { name: "bia", status: "blocked", can_write: false }], rooms: [{ name: "team", can_write: true }, { name: "empty", can_write: false }] });
  save(`conversations/${hashOf("bot:ana")}.json`, { older: false, items: [{ kind: "reply", id: "1", text: "<img src=x onerror=alert(1)>" }], outgoing: [] });
  save(`phones/${phone}.json`, { id: phone, name: "iPhone", hash: hashOf(secret), paired: 1, expires: Date.now() + 60_000 });
});

function requestText({ method = "GET", path = "/api/state", headers = {}, body }) {
  const text = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  const all = { Host: host, ...(method === "POST" && { Origin: `http://${host}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) }), ...headers };
  return `${method} ${path} HTTP/1.1\r\n${Object.entries(all).filter(([, value]) => value !== null).map(([name, value]) => `${name}: ${value}\r\n`).join("")}\r\n${text}`;
}

function ask(...requests) {
  const given = JSON.stringify({ folder, network, requests: requests.map(requestText) });
  return JSON.parse(execFileSync("perl", [driver, program, given], { encoding: "utf8" })).map((response) => {
    if (response === null) return null;
    const [head, ...rest] = response.split("\r\n\r\n");
    return { status: Number(head.split(" ")[1]), head, body: rest.join("\r\n\r\n") };
  });
}

const statuses = (...requests) => ask(...requests).map((response) => response.status);
const paired = (request = {}) => ({ ...request, headers: { Cookie: cookie, ...request.headers } });
const message = (changes = {}) => paired({ method: "POST", path: "/api/messages", body: { id: randomUUID(), bot: "ana", text: "hello", ...changes } });
const pairing = (code) => ({ method: "POST", path: "/api/pair", body: { code }, headers: { "User-Agent": "Mozilla/5.0 (iPhone)" } });
const saveCode = (code, expires = Date.now() + 60_000) => save("pairing.json", { salt: "salt", hash: hashOf(`salt${code}`), expires });
const nothingWritten = () => assert.deepEqual([readdirSync(join(folder, "messages")), existsSync(join(folder, "open.json"))], [[], false]);

test("a paired phone reads the bots and the conversation it opened", () => {
  const [{ status, body }] = ask(paired({ path: "/api/state?open=bot:ana" }));
  assert.equal(status, 200);
  const found = JSON.parse(body);
  assert.equal(found.stopped, false);
  assert.equal(found.state.bots[0].name, "ana");
  assert.equal(found.view.items.length, 1);
  assert.ok(load("open.json")["bot:ana"] > 0);
});

test("without a paired phone nothing leaves and nothing is written", () => {
  const { headers: _headers, ...open } = message();
  const requests = [{}, { path: "/api/state?open=bot:ana" }, open, { ...open, path: "/api/messages/remove" }];
  assert.deepEqual(statuses(...requests), [401, 401, 401, 401]);
  assert.ok(ask(...requests).every(({ body }) => body === '{"problem":"not_paired"}'));
  nothingWritten();
});

test("a wrong secret, an expired session and a removed phone are refused", () => {
  assert.deepEqual(statuses(message({}), { headers: { Cookie: `bots_phone=${phone}.${"b".repeat(64)}` } }), [200, 401]);
  save(`phones/${phone}.json`, { ...load(`phones/${phone}.json`), expires: Date.now() - 1 });
  assert.deepEqual(statuses(paired()), [401]);
  rmSync(join(folder, `phones/${phone}.json`));
  assert.deepEqual(statuses(paired()), [401]);
});

test("the page of the code tells nothing about the bots, the user or the Mac", () => {
  const pages = ask({ path: "/" }, { path: "/page.js" }, { path: "/mentions.js" }, { path: "/manifest.json" });
  assert.deepEqual(pages.map(({ status }) => status), [200, 200, 200, 200]);
  assert.ok(pages.every(({ head, body }) => !/ana|bia|home\.local|192\.168/.test(`${head}${body}`.replace(/manage|canal/g, ""))));
});

test("the code pairs once and gives a session that the page can't read", () => {
  saveCode("ABCD2345");
  const [first, second] = ask(pairing("abcd-2345"), pairing("abcd-2345"));
  assert.deepEqual([first.status, second.status], [200, 403]);
  assert.match(first.head, /Set-Cookie: bots_phone=[0-9a-f]{16}\.[0-9a-f]{64}; Max-Age=\d+; Path=\/; HttpOnly; SameSite=Strict/);
  assert.doesNotMatch(first.head, /Secure/);
  const [, id, given] = first.head.match(/bots_phone=([0-9a-f]+)\.([0-9a-f]+)/);
  const saved = load(`phones/${id}.json`);
  assert.equal(saved.hash, hashOf(given));
  assert.equal(saved.name, "iPhone");
  assert.ok(!JSON.stringify(saved).includes(given));
  assert.equal(statSync(join(folder, `phones/${id}.json`)).mode & 0o777, 0o600);
  assert.deepEqual(statuses({ headers: { Cookie: `bots_phone=${id}.${given}` } }), [200]);
});

test("five wrong codes in total cancel the code, even the right one", () => {
  saveCode("ABCD2345");
  const wrong = Array(5).fill(pairing("AAAAAAAA"));
  assert.deepEqual(ask(...wrong, pairing("ABCD2345")).map(({ body }) => JSON.parse(body).problem), ["wrong_code", "wrong_code", "wrong_code", "wrong_code", "no_code", "no_code"]);
  assert.equal(existsSync(join(folder, "pairing.json")), false);
  assert.equal(readdirSync(join(folder, "phones")).length, 1);
});

test("an expired code and a page without a code pair nobody", () => {
  assert.deepEqual(statuses(pairing("ABCD2345")), [403]);
  saveCode("ABCD2345", Date.now() - 1);
  assert.deepEqual(statuses(pairing("ABCD2345")), [403]);
});

test("only the address and the .local name of this Mac are accepted as Host", () => {
  const hosts = ["192.168.1.10:4820", "HOME.local:4820", "home.local", "evil.example:4820", "home.local:80", "127.0.0.1:4820", null];
  assert.deepEqual(statuses(...hosts.map((Host) => paired({ headers: { Host } }))), [200, 200, 403, 403, 403, 403, 403]);
  assert.deepEqual(statuses({ path: "/", headers: { Host: "evil.example" } }), [403]);
});

test("another site open on the phone can't send anything", () => {
  const from = (headers) => ({ ...message(), headers: { Cookie: cookie, ...headers } });
  assert.deepEqual(statuses(from({ Origin: "http://evil.example" }), from({ Origin: null }), from({ Origin: "http://home.local:9999" }), from({ Origin: "http://192.168.1.10:4820" }), from({ "Sec-Fetch-Site": "cross-site" }), from({ "Content-Type": "text/plain" })), [403, 403, 403, 403, 403, 400]);
  assert.deepEqual(statuses(paired({ headers: { Origin: "http://evil.example" } })), [403]);
  nothingWritten();
});

test("the page turned off refuses everything", () => {
  save("config.json", { ...load("config.json"), enabled: false });
  assert.deepEqual(statuses(paired(), message(), { path: "/" }), [403, 403, 403]);
  nothingWritten();
});

test("rooms, board and cards need a paired phone too", () => {
  const views = ["room:team", "board:", "card:1"].map((key) => ({ path: `/api/state?open=${encodeURIComponent(key)}` }));
  const { headers: _headers, ...post } = message({ bot: undefined, room: "team" });
  assert.deepEqual(statuses(...views, post), [401, 401, 401, 401]);
  nothingWritten();
  assert.deepEqual(statuses(...views.map(paired)), [200, 200, 200]);
  assert.deepEqual(Object.keys(load("open.json")).sort(), ["board:", "card:1", "room:team"]);
});

test("only what is in the lists can be opened", () => {
  const keys = ["bot:zed", "room:zed", "room:ana", "bot:team", "card:0", "card:1x", "card:../1", "board:x", "other:1", ""];
  assert.deepEqual(statuses(...keys.map((key) => paired({ path: `/api/state?open=${encodeURIComponent(key)}` }))), keys.map(() => 200));
  assert.equal(existsSync(join(folder, "open.json")), false);
});

test("a room message is saved once, and only for a room that exists", () => {
  const sent = message({ bot: undefined, room: "team", text: "hi @ana" });
  const problems = ask(sent, sent, message({ bot: undefined, room: "zed" }), message({ bot: undefined, room: "empty" }), message({ room: "team" }), message({ bot: undefined }), message({ bot: undefined, room: ["team"] })).map(({ status, body }) => JSON.parse(body).problem ?? status);
  assert.deepEqual(problems, [200, 200, "no_room", "cannot_write", "invalid", "invalid", "invalid"]);
  const [name, ...others] = readdirSync(join(folder, "messages"));
  assert.deepEqual([others.length, load(`messages/${name}`).room, load(`messages/${name}`).bot], [0, "team", undefined]);
});

const crowd = fileURLToPath(new URL("support/phone-crowd.pl", import.meta.url));
const closedAmong = (peers) => JSON.parse(execFileSync("perl", [crowd, program, JSON.stringify({ network, peers })], { encoding: "utf8" }));

test("eight devices that hold every connection don't keep the phone out", () => {
  const holders = Array.from({ length: 64 }, (_, index) => `192.168.1.${20 + Math.floor(index / 8)}`);
  assert.deepEqual(closedAmong(holders), []);
  assert.deepEqual(closedAmong([...holders, "192.168.1.50", "192.168.1.51"]).length, 2);
  assert.ok(closedAmong([...holders, "192.168.1.50"]).every((index) => index < 64));
  assert.deepEqual(closedAmong([...holders.slice(0, 9), "192.168.1.50"].map((_, index) => (index < 9 ? "192.168.1.20" : "192.168.1.50"))), [8]);
});

test("nothing that the page can ask changes a card", () => {
  const paths = ["/api/tasks", "/api/cards", "/api/cards/1", "/api/board"];
  assert.deepEqual(statuses(...paths.map((path) => paired({ method: "POST", path, body: {} }))), [404, 404, 404, 404]);
});

test("when everything is full, the oldest unfinished connection gives its place", () => {
  const check = 'require $ARGV[0]; my $o = oldest_incomplete({ limit => 1, output => "x", id => "a" }, { limit => 3, id => "b" }, { limit => 2, id => "c" }); print $o->{id}, defined oldest_incomplete({ limit => 1, output => "x" }) ? "some" : "none"';
  assert.equal(execFileSync("perl", ["-e", check, program], { encoding: "utf8" }), "cnone");
});

test("a message is saved once, only for its owner to read, even when the phone repeats it", () => {
  const sent = message({ text: "olá $(rm -rf /) <b>" });
  assert.deepEqual(statuses(sent, sent), [200, 200]);
  const [name] = readdirSync(join(folder, "messages"));
  assert.deepEqual([load(`messages/${name}`).text, load(`messages/${name}`).state, load(`messages/${name}`).bot], ["olá $(rm -rf /) <b>", "waiting", "ana"]);
  assert.equal(statSync(join(folder, "messages", name)).mode & 0o777, 0o600);
  rmSync(join(folder, "messages", name));
  save(`done/${sent.body.id}`, "");
  assert.deepEqual(statuses(sent), [200]);
  assert.deepEqual(readdirSync(join(folder, "messages")), []);
});

test("a message never carries keys nor a command of the agent, and normal text arrives the same", () => {
  const problems = (...requests) => ask(...requests).map(({ body }) => JSON.parse(body).problem);
  const keys = ["\x1b[Z", "a\x1b[20\x1b[201~1~\x1b[Z", "a\x03", "a\rb", "a\x7f", "a\x9b13u", "a\0"];
  assert.deepEqual(problems(...keys.map((text) => message({ text }))), keys.map(() => "keys"));
  const commands = ["!ls", "  !ls", "\n!ls", "\u200b!ls", "！ls", "﹗ls", "/permissions", " /clear", "／plan", "/clearing", "/compactor", "/clear\n!ls", "\ufe0f!ls", "\u034f!ls", "\u3164!ls"];
  assert.deepEqual(problems(...commands.map((text) => message({ text }))), commands.map(() => "command"));
  const closing = ["exit", " Quit\n", ":q", ":q!", ":wq", "\u200bexit\ufe0f"];
  assert.deepEqual(problems(...closing.map((text) => message({ text }))), closing.map(() => "closes"));
  nothingWritten();
  assert.deepEqual(problems(message({ bot: undefined, room: "team", text: "a\x1b[Z" })), ["keys"]);
  nothingWritten();
  const texts = ["Olá!\n\tção ! /x\n!no meio", "# title", "exit the loop", "/clear", "/compact keep the plan"];
  assert.deepEqual(statuses(...texts.map((text) => message({ text }))), texts.map(() => 200));
  assert.deepEqual(readdirSync(join(folder, "messages")).map((name) => load(`messages/${name}`).text).sort(), [...texts].sort());
  assert.deepEqual(statuses(message({ bot: undefined, room: "team", text: "!wow" })), [200]);
});

test("messages that can't be delivered are refused with the reason", () => {
  const problems = (...requests) => ask(...requests).map(({ body }) => JSON.parse(body).problem);
  assert.deepEqual(problems(message({ bot: "bia" }), message({ bot: "../ana" }), message({ bot: "" }), message({ text: " " }), message({ id: "../../x" }), message({ text: "a".repeat(10_001) })), ["cannot_write", "no_bot", "no_bot", "invalid", "invalid", "too_long"]);
  save("alive.json", String(Date.now() - 60_000));
  assert.deepEqual(problems(message()), ["stopped"]);
  nothingWritten();
});

test("the page is told when Herdr is closed or in another layout", () => {
  save("alive.json", String(Date.now() - 60_000));
  assert.equal(JSON.parse(ask(paired())[0].body).stopped, true);
  rmSync(join(folder, "alive.json"));
  assert.equal(JSON.parse(ask(paired())[0].body).stopped, true);
});

test("only a message that wasn't sent can be removed", () => {
  const [waiting, failed] = [randomUUID(), randomUUID()];
  save(`messages/${waiting}.json`, { id: waiting, state: "waiting" });
  save(`messages/${failed}.json`, { id: failed, state: "failed" });
  const remove = (id) => paired({ method: "POST", path: "/api/messages/remove", body: { id } });
  assert.deepEqual(statuses(remove(waiting), remove(failed), remove("../config")), [409, 200, 400]);
  assert.deepEqual(readdirSync(join(folder, "messages")), [`${waiting}.json`]);
  assert.ok(existsSync(join(folder, "done", failed)));
});

test("large, broken and unknown requests are refused", () => {
  assert.deepEqual(statuses(paired({ headers: { Filler: "a".repeat(17_000) } })), [413]);
  assert.deepEqual(statuses(paired({ method: "POST", path: "/api/messages", body: "a", headers: { "Content-Length": 70_000 } })), [413]);
  assert.deepEqual(statuses(paired({ method: "POST", path: "/api/messages", body: "{" }), paired({ path: "/api/other" }), paired({ path: "/server.pl" }), paired({ path: "/../config.json" }), paired({ method: "DELETE" }), paired({ headers: { "Transfer-Encoding": "chunked" } })), [400, 404, 404, 404, 405, 400]);
  assert.deepEqual(ask(paired({ method: "POST", path: "/api/messages", body: "{}", headers: { "Content-Length": 50 } })), [null]);
});

test("a hostile header is refused at once", () => {
  const start = Date.now();
  assert.deepEqual(statuses({ headers: { a: `${" ".repeat(12_000)}\nx` } }, { headers: { a: `x${" ".repeat(12_000)}x` } }, { headers: { a: " ".repeat(12_000) } }), [400, 401, 401]);
  assert.ok(Date.now() - start < 2000);
});

test("an id with anything after it is refused", () => {
  assert.deepEqual(statuses(message({ id: `${randomUUID()}\n` })), [400]);
  nothingWritten();
});

test("the text of a bot is data, and the page only runs its own script", () => {
  const [{ head, body }] = ask(paired({ path: "/api/state?open=bot:ana" }));
  assert.match(head, /Content-Type: application\/json/);
  assert.match(head, /X-Content-Type-Options: nosniff/);
  assert.match(head, /Content-Security-Policy: default-src 'none'; script-src 'self'/);
  assert.equal(JSON.parse(body).view.items[0].text, "<img src=x onerror=alert(1)>");
  const page = readFileSync(new URL("../mods/bots/phone/page.js", import.meta.url), "utf8");
  assert.doesNotMatch(page, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  assert.doesNotMatch(page, /randomUUID|crypto\.subtle|navigator\.clipboard|serviceWorker/);
});

function networkWith(answers) {
  const programs = mkdtempSync(join(base, "programs-"));
  Object.entries(answers).forEach(([name, text]) => {
    writeFileSync(join(programs, name), `#!/bin/sh\n${text}\n`);
    chmodSync(join(programs, name), 0o700);
  });
  return JSON.parse(execFileSync("perl", [program, "--network"], { encoding: "utf8", env: { ...process.env, PATH: `${programs}:/usr/bin:/bin` } }));
}

const wifi = {
  networksetup: 'printf "Hardware Port: Ethernet\\nDevice: en5\\n\\nHardware Port: Wi-Fi\\nDevice: en0\\n"',
  ipconfig: 'case "$1 $3" in "getifaddr ") echo 192.168.1.10;; "getoption subnet_mask") echo 255.255.255.0;; "getoption router") echo 192.168.1.1;; esac',
  arp: 'echo "? (192.168.1.1) at a:b:cc:d:ee:ff on en0 ifscope [ethernet]"',
  scutil: "echo Home",
};

test("the Wi-Fi is recognized by its router, and any doubt keeps the page closed", () => {
  assert.deepEqual(networkWith(wifi), { address: "192.168.1.10", mask: "255.255.255.0", router: "0a:0b:cc:0d:ee:ff", name: "home.local" });
  assert.deepEqual(networkWith({ ...wifi, arp: 'echo "? (192.168.1.1) at (incomplete) on en0 ifscope [ethernet]"' }), { problem: "unknown_network" });
  assert.deepEqual(networkWith({ ...wifi, arp: 'echo "? (192.168.1.1) at a:b:cc:d:ee:ff on en5 ifscope [ethernet]"' }), { problem: "unknown_network" });
  assert.deepEqual(networkWith({ ...wifi, ipconfig: "exit 1" }), { problem: "no_wifi" });
  assert.deepEqual(networkWith({ ...wifi, ipconfig: "echo 200.10.1.5" }), { problem: "public_address" });
});

test("only the same router opens the page, and only neighbors are answered", () => {
  const check = `require $ARGV[0]; my $n = { address => "192.168.1.10", mask => "255.255.255.0", router => "aa" };
    print join ",", map { $_ // "none" } network_problem({ router => "aa" }, $n), network_problem({ router => "bb" }, $n), network_problem({}, $n), network_problem({ router => "aa" }, { problem => "no_wifi" }), (map { is_neighbor($_, $n) ? "yes" : "no" } "192.168.1.77", "192.168.2.77", "8.8.8.8", "127.0.0.1")`;
  assert.equal(execFileSync("perl", ["-e", check, program], { encoding: "utf8" }), "none,other_network,other_network,no_wifi,yes,no,no,no");
});

const answer = (changes = {}) => paired({ method: "POST", path: "/api/answers", body: { id: randomUUID(), bot: "bia", question: "a".repeat(64), option: 1, ...changes } });

test("an answer is saved once, for a bot that waits, and without a paired phone never", () => {
  const given = answer({ text: "olá" });
  assert.deepEqual(statuses(given, given, { ...given, headers: {} }, { ...given, headers: { ...given.headers, Origin: "http://evil.test" } }), [200, 200, 401, 403]);
  const names = readdirSync(join(folder, "answers"));
  assert.equal(names.length, 1);
  const { id, bot, question, option, text, state } = load(`answers/${names[0]}`);
  assert.deepEqual([id, bot, question, option, text, state], [given.body.id, "bia", "a".repeat(64), 1, "olá", "waiting"]);
});

test("an answer that makes no sense is refused with the reason", () => {
  const problems = ask(answer({ bot: "ana" }), answer({ bot: "../bia" }), answer({ option: -1 }), answer({ option: "1; rm" }), answer({ question: "x" }), answer({ text: " " }), answer({ id: "../../x" }), answer({ option: [1] }), answer({ text: "a".repeat(10_001) }), answer({ text: "\x1b[20\x1b[201~1~\x1b[A\x1b[13u" }), answer({ text: "!ls" })).map(({ body }) => JSON.parse(body).problem);
  assert.deepEqual(problems, ["changed", "no_bot", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid", "too_long", "keys", "command"]);
  save("alive.json", String(Date.now() - 60_000));
  assert.deepEqual(ask(answer()).map(({ body }) => JSON.parse(body).problem), ["stopped"]);
  assert.deepEqual(readdirSync(join(folder, "answers")), []);
});
