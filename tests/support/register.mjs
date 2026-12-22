import { registerHooks } from "node:module";
const here = new URL("./", import.meta.url).href;
const fakes = { herdr: "herdr.mjs", "gpui-kit": "gpui.mjs", "gpui-base": "gpui.mjs", "fs/promises": "files.mjs" };
registerHooks({
  resolve(specifier, context, next) {
    if (fakes[specifier]) return { url: here + fakes[specifier], shortCircuit: true };
    return next(specifier, context);
  },
});
