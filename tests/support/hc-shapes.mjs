export const listed = ({ address, name, cwd, state }) => ({ address, agent: "claude", cwd, name, state, status: "idle", turn: 0 });

export const shown = ({ address, name, cwd, state, created_ms = 0, pid = 0, exit_code = null, labels = {}, finished_ms = null, argv = [] }) => ({ address, argv, name, cwd, state, created_ms, finished_ms, pid, exit_code, labels, foreground: { pid } });

export const marked = (terminal, [name, value]) => ({ ...terminal, labels: value ? { ...terminal.labels, [name]: value } : {} });

export const inApp = ({ address, name, cwd, state = "live", pid = null, message = null, status = null }) => ({ state, name, cwd, address, foreground: { pid }, report: { state: status, msg: message } });

export const started = (address) => ({ address });

export const screenText = (text) => ({ text });
