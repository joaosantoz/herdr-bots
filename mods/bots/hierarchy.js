export const cardSize = { width: 220, height: 72 };

const margin = 24;
const levelGap = 44;
const columnGap = 28;
const stackGap = 12;
const stackIndent = 22;
const railOffset = 8;
const longestStack = 6;

function returnsTo(name, start, managers) {
  const visited = new Set();
  let current = start;
  while (current && !visited.has(current)) {
    if (current === name) return true;
    visited.add(current);
    current = managers[current];
  }
  return false;
}

export function managersOf(names, wantedManager) {
  const wanted = Object.fromEntries(names.map((name) => [name, names.find((candidate) => candidate === wantedManager(name)) ?? null]));
  return Object.fromEntries(names.map((name) => [name, returnsTo(name, wanted[name], wanted) ? null : wanted[name]]));
}

export const reportsOf = (managers, manager) => Object.keys(managers).filter((name) => managers[name] === manager);

export const canReportTo = (managers, name, manager) => !returnsTo(name, manager, managers);

const moved = (items, x, y) => items.map((item) => ({ ...item, x: item.x + x, y: item.y + y }));

function stackBlock(names) {
  const top = (index) => index * (cardSize.height + stackGap);
  const middle = (index) => top(index) + cardSize.height / 2;
  return {
    width: stackIndent + cardSize.width,
    height: top(names.length) - stackGap,
    entry: railOffset,
    cards: names.map((name, index) => ({ name, x: stackIndent, y: top(index) })),
    lines: [
      { x: railOffset, y: 0, width: 1, height: middle(names.length - 1) + 1 },
      ...names.map((_name, index) => ({ x: railOffset, y: middle(index), width: stackIndent - railOffset, height: 1 })),
    ],
  };
}

function placedInRow(blocks) {
  let x = 0;
  return blocks.map((block) => {
    const placed = { ...block, x };
    x += block.width + columnGap;
    return placed;
  });
}

function treeBlock(name, managers, centered) {
  const reports = reportsOf(managers, name);
  const leaders = reports.filter((report) => reportsOf(managers, report).length);
  const others = reports.filter((report) => !leaders.includes(report));
  const stacks = Array.from({ length: Math.ceil(others.length / longestStack) }, (_value, index) => others.slice(index * longestStack, (index + 1) * longestStack));
  const blocks = placedInRow([...leaders.map((leader) => treeBlock(leader, managers, centered)), ...stacks.map((stack) => (stack.length === 1 ? treeBlock(stack[0], managers, centered) : stackBlock(stack)))]);
  const width = Math.max(cardSize.width, ...blocks.map((block) => block.x + block.width));
  const x = centered ? Math.round((width - cardSize.width) / 2) : 0;
  const entry = x + cardSize.width / 2;
  const card = { name, x, y: 0 };
  if (!blocks.length) return { width, height: cardSize.height, entry, cards: [card], lines: [] };
  const entries = blocks.map((block) => block.x + block.entry);
  const left = Math.min(entry, ...entries);
  const middle = cardSize.height + levelGap / 2;
  const top = cardSize.height + levelGap;
  return {
    width,
    height: top + Math.max(...blocks.map((block) => block.height)),
    entry,
    cards: [card, ...blocks.flatMap((block) => moved(block.cards, block.x, top))],
    lines: [
      { x: entry, y: cardSize.height, width: 1, height: levelGap / 2 },
      { x: left, y: middle, width: Math.max(entry, ...entries) - left + 1, height: 1 },
      ...entries.map((position) => ({ x: position, y: middle, width: 1, height: levelGap / 2 })),
      ...blocks.flatMap((block) => moved(block.lines, block.x, top)),
    ],
  };
}

export function arrange(managers, availableWidth) {
  const centered = treeBlock(null, managers, true);
  const fits = centered.width + 2 * margin <= availableWidth;
  const tree = fits ? centered : treeBlock(null, managers, false);
  const width = Math.max(availableWidth, tree.width + 2 * margin);
  const left = Math.max(margin, Math.floor((width - tree.width) / 2));
  return { width, height: tree.height + 2 * margin, cards: moved(tree.cards, left, margin), lines: moved(tree.lines, left, margin) };
}

export const cardAt = (cards, point) => cards.find((card) => point.x >= card.x && point.x < card.x + cardSize.width && point.y >= card.y && point.y < card.y + cardSize.height);
