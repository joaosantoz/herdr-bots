export const listed = ({ address, name, cwd, state }) => ({ address, agent: "claude", cwd, name, state, status: "idle", turn: 0 });

export const shown = ({ address, name, cwd, state, created_ms = 0, pid = 0, exit_code = null }) => ({ address, name, cwd, state, created_ms, pid, exit_code, foreground: { pid } });

export const inApp = ({ address, name, cwd, state = "live", pid = null, message = null }) => ({ state, name, cwd, address, foreground: { pid }, report: { msg: message } });

export const started = (address) => ({ address });

export const screenText = (text) => ({ text });
