import "./support/register.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { SearchResults } = await import("../mods/bots/search-results.js");

const tick = () => new Promise((done) => setTimeout(done, 0));

test("the limit counts for each search, also with messages arriving all the time", async () => {
  const timers = [];
  const cx = { notify() {}, spawn: (work) => work(cx), timer: { after: (limit, work) => timers.push({ limit, work }) } };
  const answers = [];
  const results = Object.assign(new SearchResults(), { key: "plan", words: ["plan"], names: [] });
  results.search = async function search(run) {
    this.stale = false;
    await new Promise((done) => answers.push(done));
    return run;
  };
  results.refresh(cx);
  for (let message = 0; message < 3; message += 1) {
    results.refresh(cx);
    answers.at(-1)();
    await tick();
  }
  assert.equal(answers.length, 4);
  timers.slice(0, -1).forEach(({ work }) => work(cx));
  assert.equal(answers.length, 4);
  assert.equal(timers.at(-1).limit, 10000);
  timers.at(-1).work(cx);
  assert.equal(answers.length, 5);
});
