const make = (tag, arg) => {
  const node = { tag, arg, calls: [], kids: [] };
  const proxy = new Proxy(node, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === "symbol" || k === "then") return undefined;
      return (...a) => {
        if (k === "when") return a[0] ? a[1](proxy) : proxy;
        if (k === "child") t.kids.push(a[0]);
        else if (k === "children") t.kids.push(...a[0]);
        else t.calls.push([k, ...a]);
        return proxy;
      };
    },
  });
  return proxy;
};
export const div = () => make("div"),
  svg = (p) => make("svg", p),
  image = (p) => make("image", p),
  h_flex = () => make("h"),
  v_flex = () => make("v");
class State {
  constructor(o) {
    this.v = "";
    this.h = {};
  }
  static new(o) {
    return new State(o);
  }
  value() {
    return this.v;
  }
  set_value(v) {
    this.v = v;
  }
  focus() {}
  on(e, f) {
    this.h[e] = f;
  }
  set_auto_grow() {}
  selected_range() {
    return { start: this.v.length };
  }
  set_selected_range() {}
}
export const TextareaState = State,
  InputState = State;
export const Textarea = { new: (s) => make("textarea", s) },
  Input = { new: (s) => make("input", s) };
export const TextView = { markdown: (id, t) => make("markdown", t) };
export const ScrollHandle = {
  new: () => ({
    scrolled: 0,
    offset: () => ({ y: 0 }),
    viewport_size: () => ({ height: 1 }),
    content_size: () => ({ height: 1 }),
    scroll_to_item() {
      this.scrolled += 1;
    },
  }),
};
export class View {}
