const mostKept = 12_000_000;
const digestSize = 22;
const conversations = new Map();

function keep(key, lines) {
  conversations.delete(key);
  conversations.set(key, lines);
  const sizes = [...conversations].map(([other, kept]) => [other, [...kept.values()].reduce((sum, { size }) => sum + size, 0)]);
  let total = sizes.reduce((sum, [, size]) => sum + size, 0);
  for (const [other, size] of sizes) {
    if (total <= mostKept) return;
    conversations.delete(other);
    total -= size;
  }
}

// A line that Herdr cut has its whole digest and no entry: it is never kept, so the next reading gets it whole.
// `read` gets the digests of the lines that are kept, and gives back only the digest of those and the digest and the text of the others.
export async function readKeeping(key, read, convert) {
  const before = conversations.get(key) ?? new Map();
  const output = await read([...before.keys()].join(" "));
  const lines = new Map();
  const found = output.split("\f\n").map((conversation) => conversation.split("\n").filter(Boolean).map((row) => {
    const digest = row.slice(0, digestSize);
    const line = before.get(digest) ?? lines.get(digest) ?? { entry: convert(row.slice(digestSize)), size: row.length };
    if (line.entry) lines.set(digest, line);
    return line.entry;
  }));
  keep(key, lines);
  return found;
}
