// Mimics how Apps Script hosts a web app: an outer wrapper page on one origin embeds the
// app on another origin in a sandboxed iframe, google.script.run is injected before the app
// code runs, and all state lives on the "server" (this process), not in browser storage.
//
// Usage: node tests/gas-sim-server.mjs <port> [appOriginBase]
//   The "app" instance (serves /echo, /_api, /_sim):   node tests/gas-sim-server.mjs 8767
//   The "wrapper" instance (serves /exec):             node tests/gas-sim-server.mjs 8766 http://localhost:8767
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { assembleIndex } from '../tools/build-local.mjs';

// Read on every request so edits to Index.html are picked up without restarting.

const injected = `<script>
(function () {
  window.__gasCalls = []; window.__gasErrors = [];
  window.google = { script: { run: (function () {
    function Runner(ok, err) { this._ok = ok; this._err = err; }
    Runner.prototype.withSuccessHandler = function (fn) { this._ok = fn; return this; };
    Runner.prototype.withFailureHandler = function (fn) { this._err = fn; return this; };
    function call(self, name, body) {
      window.__gasCalls.push(name);
      fetch('/_api/' + name, { method: 'POST', body: body == null ? '' : body })
        .then(function (r) { return r.text().then(function (t) { if (!r.ok) throw new Error(t); return t; }); })
        .then(function (t) { if (self._ok) self._ok(t); })
        .catch(function (e) { window.__gasErrors.push(String(e)); if (self._err) self._err(e); });
    }
    Runner.prototype.apiLoadState = function () { call(this, 'load', ''); };
    Runner.prototype.apiSaveState = function (json) { call(this, 'save', json); };
    return new Runner();
  })() } };
})();
</script>`;

// Build the app document: google.script.run must exist before the app code runs.
function buildInner() {
  const appHtml = assembleIndex();
  const inner = appHtml.replace('<head>', '<head>' + injected);
  if (inner === appHtml) throw new Error('could not inject google.script.run mock');
  return inner;
}

function wrapper(appBase) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Tripper (simulated Apps Script)</title>
<style>html,body{margin:0;height:100%;background:#f3f4f5}iframe{border:0;width:100vw;height:100vh;display:block}</style></head>
<body><iframe src="${appBase}/echo?user_content_key=sim" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-top-navigation-by-user-activation allow-downloads allow-modals allow-popups-to-escape-sandbox"></iframe></body></html>`;

}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

export function createSimulator(origin) {
  let store = null; // the "spreadsheet": one JSON string
  let failSaves = false;
  const stats = { load: 0, save: 0 };
  return http.createServer(async (req, res) => {
    const appBase = origin || 'http://' + req.headers.host;
    const url = new URL(req.url, 'http://' + req.headers.host);
    const send = (status, type, body) => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };

    if (url.pathname.startsWith('/_api/')) {
      if (req.method !== 'POST') return send(405, 'text/plain', 'POST required');
      const body = await readBody(req);
      // The server runs behind the app origin in the browser, so report that address.
      if (url.pathname === '/_api/load') {
        stats.load++;
        if (failSaves) return send(500, 'text/plain', 'mock backend outage');
        return send(200, 'text/plain', JSON.stringify({ state: store ? JSON.parse(store) : null, meta: { storage: 'google-sheets', sheetUrl: appBase + '/_sheet', serviceUrl: appBase + '/exec' } }));
      }
      if (url.pathname === '/_api/save') {
        stats.save++;
        if (failSaves) return send(500, 'text/plain', 'mock backend outage');
        try {
          const parsed = JSON.parse(body);
          if (!parsed || !Array.isArray(parsed.trips)) throw new Error('bad state');
        } catch (e) { return send(500, 'text/plain', 'invalid state: ' + e.message); }
        store = body;
        return send(200, 'text/plain', JSON.stringify({ ok: true, bytes: body.length }));
      }
      return send(404, 'text/plain', 'unknown function');
    }

    if (url.pathname === '/_sim') {
      // Test control plane: inspect or change the simulated backend.
      if (url.searchParams.get('fail') != null) failSaves = url.searchParams.get('fail') === '1';
      if (url.searchParams.get('reset') === '1') store = null;
      return send(200, 'application/json', JSON.stringify({ stats, bytes: store ? store.length : 0, failSaves, trips: store ? JSON.parse(store).trips.length : 0 }));
    }

    if (url.pathname === '/favicon.ico') return send(204, 'text/plain', ''); // иначе браузер журналирует 404
    if (url.pathname === '/echo') return send(200, 'text/html; charset=utf-8', buildInner());
    if (url.pathname === '/exec' || url.pathname === '/') return send(200, 'text/html; charset=utf-8', wrapper(appBase));
    return send(404, 'text/html', '<h2>404</h2>');
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2] || 8767);
  const appBase = (process.argv[3] || `http://app.localhost:${port}`).replace(/\/$/, '');
  createSimulator(appBase).listen(port, '127.0.0.1', () => {
    console.log(`Apps Script simulation on port ${port}: wrapper http://localhost:${port}/exec, app ${appBase}/echo`);
  });
}
