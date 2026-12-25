import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const folder = fileURLToPath(new URL("..", import.meta.url));

// They fail on Linux, because of its programs, dates or limits. In a pull request they run on macOS.
// Linux can give a new folder the number of the one just removed, so called-names and returning-bots fail there only sometimes.
export const macFiles = ["agents-file", "called-names", "database", "fixes", "message-command", "model-change", "returning-bots", "usage-reading"].map((name) => `${name}.test.mjs`);

export const testFiles = () => readdirSync(folder).filter((name) => name.endsWith(".test.mjs")).sort();

export function readTimes() {
  const lines = readFileSync(`${folder}file-times.txt`, "utf8").split("\n").filter((line) => /^\d/.test(line));
  return new Map(lines.map((line) => line.split(" ")).map(([seconds, name]) => [name, Number(seconds)]));
}

export function partsOf(files, times, count) {
  const known = files.filter((name) => times.has(name)).map((name) => times.get(name));
  const usual = known.length ? known.reduce((sum, time) => sum + time, 0) / known.length : 1;
  const timeOf = (name) => times.get(name) ?? usual;
  const parts = Array.from({ length: count }, () => ({ time: 0, files: [] }));
  files.toSorted((first, second) => timeOf(second) - timeOf(first)).forEach((name) => {
    const shortest = parts.reduce((best, part) => (part.time < best.time ? part : best));
    shortest.time += timeOf(name);
    shortest.files.push(name);
  });
  return parts.map((part) => part.files);
}

function linuxPart(part) {
  const [number, count] = part.split("/").map(Number);
  if (!(number >= 1 && number <= count)) throw new Error("Say the part as 1/4 or macos");
  const files = partsOf(testFiles().filter((name) => !macFiles.includes(name)), readTimes(), count)[number - 1];
  if (!files.length) throw new Error(`Part ${number} has no file`);
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = process.argv[2] === "macos" ? macFiles : linuxPart(process.argv[2] ?? "");
  console.log(files.map((name) => `tests/${name}`).join("\n"));
}
