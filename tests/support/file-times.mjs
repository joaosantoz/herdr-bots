import { basename } from "node:path";

export default async function* fileTimes(events) {
  const times = [];
  for await (const { type, data } of events) if (type === "test:summary" && data.file) times.push([Math.round(data.duration_ms / 100) / 10, basename(data.file)]);
  yield `\nSeconds of each file\n${times.toSorted(([first], [second]) => second - first).map((time) => time.join(" ")).join("\n")}\n`;
}
