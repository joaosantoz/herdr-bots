const timeToConfirm = 5000;

let asked = { key: null, until: 0 };

export const isAsked = (key) => asked.key === key && Date.now() < asked.until;

export function askAgain(key, cx) {
  asked = { key, until: Date.now() + timeToConfirm };
  cx.notify();
  cx.timer.after(timeToConfirm, (cx) => cx.notify());
}

export function forgetAsked() {
  asked = { key: null, until: 0 };
}
