const made = [];
export const elements = made;
function element(kind, args) {
  const node = { kind, args, calls: [], kids: [] };
  const proxy = new Proxy(node, {
    get(target, key) {
      if (key === "node") return target;
      if (key === "then") return undefined;
      return (...values) => {
        target.calls.push([key, values]);
        if (key === "when" && values[0]) values[1](proxy);
        if (key === "child") target.kids.push(values[0]);
        if (key === "children") target.kids.push(...values[0]);
        return proxy;
      };
    },
  });
  return proxy;
}
export const div = () => element("div");
export const h_flex = () => element("h");
export const v_flex = () => element("v");
export const svg = (path) => element("svg", path);
export const image = (path) => element("image", path);
export const Input = { new: () => element("input") };
export const Textarea = Input;
export const TextView = { markdown: (id, text) => element("markdown", text) };
function state(options = {}) {
  let value = options.value ?? "";
  let range = { start: 0, end: 0 };
  const handlers = {};
  return {
    value: () => value,
    set_value(next) {
      value = next;
      range = { start: 0, end: 0 };
    },
    type(next, cx) {
      value = next;
      range = { start: next.length, end: next.length };
      handlers.change?.({}, cx);
    },
    enter(cx) {
      value = `${value.slice(0, range.start)}\n${value.slice(range.end)}`;
      range = { start: range.start + 1, end: range.start + 1 };
      handlers.change?.({}, cx);
      handlers.submit?.({}, cx);
    },
    on(name, handler) {
      handlers[name] = handler;
    },
    focus() {},
    set_auto_grow() {},
    selected_range: () => range,
    set_selected_range(next) {
      range = next;
    },
  };
}
export const InputState = { new: state };
export const TextareaState = { new: state };
export const measures = { viewport: 0, content: 0, offset: 0, items: [], isDrawing: false };
const handle = () => {
  if (measures.isDrawing) throw new Error("ScrollHandle.new() cannot run during render");
  return {
    offset: () => ({ y: measures.offset }),
    viewport_size: () => ({ height: measures.viewport }),
    content_size: () => ({ height: measures.content }),
    scroll_to_item: (index) => measures.items.push(index),
  };
};
export const ScrollHandle = {
  new: handle,
};
export class View {}
export function find(root, id) {
  const node = root?.node;
  if (!node) return null;
  if (node.calls.some(([key, values]) => key === "id" && values[0] === id)) return root;
  return node.kids.map((kid) => find(kid, id)).find(Boolean) ?? null;
}
export const press = (root, id, cx, event = { click_count: 1 }) => find(root, id).node.calls.find(([key]) => key === "on_click")[1][0](event, cx);
export function texts(root) {
  if (typeof root === "string") return [root];
  return [...(root?.node?.kids ?? []).flatMap(texts), ...(root?.node?.kind === "markdown" ? [root.node.args] : [])];
}
