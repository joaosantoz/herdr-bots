import assert from "node:assert/strict";
import { runInThisContext } from "node:vm";
import { whileDrawing } from "../../mods/bots/drawing.js";

// Herdr stops a drawing that takes too long, and the engine skips its finally. A script of node with a time limit stops in the same way.
export function cutDrawing(draw) {
  let hasEnded = false;
  globalThis.drawForever = () => whileDrawing(() => {
    try {
      draw();
      for (;;);
    } finally {
      hasEnded = true;
    }
  });
  try {
    assert.throws(() => runInThisContext("drawForever()", { timeout: 100 }), { code: "ERR_SCRIPT_EXECUTION_TIMEOUT" });
  } finally {
    delete globalThis.drawForever;
  }
  assert.equal(hasEnded, false);
}
