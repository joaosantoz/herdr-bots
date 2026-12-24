import test from "node:test";
import assert from "node:assert/strict";

test("a broken test shows as failed", () => assert.equal(1, 2));
