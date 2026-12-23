import { existsSync } from "node:fs";
import { readdir as readFolder } from "node:fs/promises";
import { whileRunning } from "./herdr.mjs";

export const readdir = (path) => whileRunning(() => readFolder(path));
export const exists = async (path) => existsSync(path);
