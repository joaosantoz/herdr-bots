const pageScript = new URL("../../mods/bots/phone/page.js", import.meta.url);
const mentionsScript = new URL("../../mods/bots/mentions.js", import.meta.url);

class Element extends EventTarget {
  constructor(name) {
    super();
    Object.assign(this, { name, children: [], className: "", text: "", hidden: false, value: "", style: {}, clientHeight: 500, selectionStart: 0, position: 0 });
  }

  get textContent() {
    return this.text + this.children.map((child) => (typeof child === "string" ? child : child.textContent)).join("|");
  }

  set textContent(text) {
    this.text = text;
    this.children = [];
  }

  get scrollHeight() {
    return this.children.length ? 3000 : 0;
  }

  get scrollTop() {
    return this.position;
  }

  set scrollTop(position) {
    this.position = Math.max(0, Math.min(position, this.scrollHeight));
  }

  append(...children) {
    this.children.push(...children);
  }

  replaceChildren(...children) {
    this.children = children;
  }

  setAttribute() {}

  addEventListener(name, listener) {
    super.addEventListener(name, listener);
    this.listeners = [...(this.listeners ?? []), [name, listener]];
  }

  forgetListeners() {
    (this.listeners ?? []).forEach(([name, listener]) => this.removeEventListener(name, listener));
    this.listeners = [];
  }

  focus() {
    document.activeElement = this;
  }

  setRangeText(text, start, end) {
    this.value = this.value.slice(0, start) + text + this.value.slice(end);
    this.selectionStart = start + text.length;
  }

  all(className) {
    return this.children.filter((child) => typeof child !== "string").flatMap((child) => [...(child.className.split(" ").includes(className) ? [child] : []), ...child.all(className)]);
  }
}

const elements = {};
const stored = {};
let address = "";
let answers = 0;
let tick;

export const element = (id) => (elements[id] ??= new Element(id));
export const kept = () => JSON.parse(stored.messages ?? "[]");
export const mac = { state: { paused: false, bots: [], rooms: [] }, views: {}, posts: [], answer: () => [200, { received: true }] };
export const pause = (time = 10) => new Promise((resolve) => setTimeout(resolve, time));

export async function poll() {
  tick();
  await pause();
}

export async function open(hash) {
  location.hash = hash;
  await pause();
}

export async function press(target) {
  window.dispatchEvent(new Event("pointerdown"));
  window.dispatchEvent(new Event("pointerup"));
  target.dispatchEvent(new Event("click"));
  await pause(120);
}

export function type(text) {
  element("message").focus();
  element("message").value = text;
  element("message").selectionStart = text.length;
  element("message").dispatchEvent(new Event("input"));
}

export async function send(text) {
  type(text);
  element("composer").dispatchEvent(new Event("submit", { cancelable: true }));
  await pause();
}

export async function startPage(readFile) {
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { getElementById: element, createElement: (name) => new Element(name), hidden: false, activeElement: null });
  globalThis.localStorage = { getItem: (key) => stored[key] ?? null, setItem: (key, value) => (stored[key] = value) };
  globalThis.setInterval = (action) => (tick = action);
  globalThis.location = {
    get hash() {
      return address && `#${address}`;
    },
    set hash(next) {
      address = next;
      queueMicrotask(() => window.dispatchEvent(new Event("hashchange")));
    },
  };
  globalThis.fetch = async (path, { method, body }) => {
    if (method === "POST") {
      mac.posts.push([path, JSON.parse(body)]);
      const [status, answer] = mac.answer(path);
      return { status, json: async () => answer, headers: new Headers() };
    }
    if (mac.isLocked) return { status: 401, json: async () => ({}), headers: new Headers() };
    const view = mac.views[new URLSearchParams(path.split("?")[1]).get("open")] ?? null;
    answers += 1;
    return { status: 200, json: async () => structuredClone({ stopped: false, state: mac.state, view, done: [] }), headers: new Headers({ "X-Version": String(answers) }) };
  };
  await loadPage(readFile);
}

let loads = 0;

async function loadPage(readFile) {
  loads += 1;
  const script = `${readFile(pageScript, "utf8").replace('"/mentions.js"', JSON.stringify(mentionsScript.href))}\n// ${loads}`;
  await import(`data:text/javascript;base64,${Buffer.from(script).toString("base64")}`);
  await pause();
}

export async function reloadPage(readFile) {
  Object.values(elements).forEach((found) => {
    found.forgetListeners();
    found.value = "";
  });
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { getElementById: element, createElement: (name) => new Element(name), hidden: false, activeElement: null });
  await loadPage(readFile);
}
