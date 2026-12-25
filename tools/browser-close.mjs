// Closes the headless Chrome that was started with --remote-debugging-port (this instance only).
// Usage: node tools/browser-close.mjs [port]
const port = process.argv[2] || '9222';
const info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const ws = new WebSocket(info.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
await new Promise((res) => setTimeout(res, 800));
console.log('headless browser close requested');
