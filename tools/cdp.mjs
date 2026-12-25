// Minimal CDP CLI: node tools/cdp.mjs <port> <targetId> <method> [jsonParams] [outFile]
import fs from 'node:fs';
const [port, targetId, method, rawParams, outFile] = process.argv.slice(2);
const params = rawParams ? JSON.parse(rawParams) : {};
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
let t = targets.find(x => x.id === targetId) || targets.find(x => x.type === 'page');
if (!t) { console.error('no target'); process.exit(1); }
const ws = new WebSocket(t.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { const {resolve, reject} = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result); }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
function send(method, params) { return new Promise((resolve, reject) => { const i = ++id; pending.set(i, {resolve, reject}); ws.send(JSON.stringify({id: i, method, params})); }); }
const result = await send(method, params);
if (outFile && result.data) {
  fs.writeFileSync(outFile, Buffer.from(result.data, 'base64'));
  console.log('saved', outFile, result.data.length);
} else {
  console.log(JSON.stringify(result, null, 2).slice(0, 30000));
}
ws.close();
