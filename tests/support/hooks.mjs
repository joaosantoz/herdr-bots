const src = {
  "gpui-kit": `export const {div,svg,image,View}=globalThis.S;`,
  "gpui-base": `export const {h_flex,v_flex,Input,InputState,Textarea,TextareaState,TextView,ScrollHandle}=globalThis.S;`,
  "fs/promises": `export const readdir=()=>[],exists=()=>false,stat=()=>null;`,
  herdr: `const H=globalThis.H; export const {${"appHome,checking,setBadge,exec,layouts,openOverlay,closeOverlay,props,run,setShared,shared,spaces,theme,watchFolder,window,terminals,agents,hc,home,knownAgents,notify,readTextFile,writeTextFile,settings,layout,focused".split(",")}}=H;`,
};
export const resolve = (s, c, n) => (src[s] ? { url: "stub:" + s, shortCircuit: true } : n(s, c));
export const load = (u, c, n) =>
  u.startsWith("stub:") ? { format: "module", source: src[u.slice(5)], shortCircuit: true } : u.endsWith(".js") ? n(u, { ...c, format: "module" }) : n(u, c);
