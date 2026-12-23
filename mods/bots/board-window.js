import { settings } from "herdr";

const gap = 8;
const usualHeight = 150;
const usualViewport = 800;
const margin = 240;

export class BoardWindow {
  constructor(scrolls) {
    this.scrolls = scrolls;
    this.heights = {};
    this.drawn = {};
  }

  clear() {
    this.drawn = {};
  }

  measure(id, size) {
    this.heights[id] = size.height / (settings().zoom || 1);
  }

  heightOf(id) {
    return this.heights[id] ?? usualHeight;
  }

  near(column, ids) {
    const scroll = this.scrolls[column];
    const viewport = scroll.viewport_size().height || usualViewport;
    const height = ids.reduce((sum, id) => sum + this.heightOf(id) + gap, 0);
    const offset = Math.min(scroll.offset().y, Math.max(0, height - viewport));
    const top = offset - margin;
    const bottom = offset + viewport + margin;
    let start = 0;
    return ids.filter((id) => {
      const from = start;
      start += this.heightOf(id) + gap;
      return start > top && from < bottom;
    });
  }

  choose(column, ids) {
    this.drawn[column] = { ids, near: this.near(column, ids) };
    return this.drawn[column].near;
  }

  isBehind(column) {
    const drawn = this.drawn[column];
    if (!drawn) return false;
    return this.near(column, drawn.ids).some((id) => !drawn.near.includes(id));
  }

  isAnyBehind() {
    return Object.keys(this.drawn).some((column) => this.isBehind(column));
  }
}
