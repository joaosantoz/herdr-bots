import { existsSync } from "node:fs";
export { readdir } from "node:fs/promises";
export const exists = async (path) => existsSync(path);
