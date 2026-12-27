// Mimics how Apps Script hosts a web app: an outer wrapper page on one origin embeds the
// app on another origin in a sandboxed iframe, google.script.run is injected before the app
// code runs, and the REAL src/Code.gs runs against in-memory mocks of SpreadsheetApp,
// LockService, CacheService, PropertiesService, ScriptApp, and Session.
//
// Usage: node tests/gas-sim-server.mjs <port> [appOriginBase]
//   The "app" instance (serves /echo, /_api, /_sim):   node tests/gas-sim-server.mjs 8767
//   The "wrapper" instance (serves /exec):             node tests/gas-sim-server.mjs 8766 http://localhost:8767
import fs from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { assembleIndex } from '../tools/build-local.mjs';
import { googleIdentity } from './gas-identity.mjs';

const codeGsSrc = fs.readFileSync(new URL('../src/Code.gs', import.meta.url), 'utf8');
const workspaceSrc = fs.readFileSync(new URL('../src/Workspace.gs', import.meta.url), 'utf8');

function createGasBackend() {
  let lock = null;
  let failSaves = false;
  let failFlush = false;
  let activeUserEmail = 'user@example.com';
  const identity = googleIdentity(() => activeUserEmail);
  let clockOffsetMs = 0;
  const cache = new Map();
  const scriptProps = {};
  const stats = { load: 0, save: 0, poll: 0, sheetReads: 0, sheetWrites: 0 };

  function makeSheet(name) {
    return {
      name,
      rows: [],
      _parent: null,
      getName() { return this.name; },
      setName(next) { this.name = next; return this; },
      getParent() { return this._parent; },
      getLastRow() { return this.rows.findLastIndex((row) => row.some((v) => v !== '')) + 1; },
      clearContents() { this.rows = []; },
      getRange(r, c, nr, nc) {
        const self = this;
        return {
          getValues() {
            stats.sheetReads++;
            return self.rows.slice(r - 1, r - 1 + nr).map((row) =>
              Array.from({ length: nc }, (_, j) => (row[c - 1 + j] !== undefined ? row[c - 1 + j] : ''))
            );
          },
          setValues(vals) {
            stats.sheetWrites++;
            if (vals.length !== nr || vals.some((row) => row.length !== nc)) throw new Error('range size mismatch');
            for (let i = 0; i < vals.length; i++) {
              const row = self.rows[r - 1 + i] = self.rows[r - 1 + i] || [];
              for (let j = 0; j < vals[i].length; j++) {
                const v = vals[i][j];
                if (typeof v === 'string' && v.charAt(0) === '=') throw new Error('cell would become a formula');
                if (typeof v === 'string' && v.length > 50000) throw new Error('cell too long');
                row[c - 1 + j] = v;
              }
            }
          }
        };
      }
    };
  }

  const spreadsheets = [];
  const ssProto = {
    getOwner() { return { getEmail: () => this.owner }; },
    addEditor(email) { this.members[email] = 'editor'; },
    addViewer(email) { this.members[email] = 'viewer'; },
    removeEditor(email) { delete this.members[email]; },
    removeViewer(email) { delete this.members[email]; },
    getId() { return this.id; },
    getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; },
    insertSheet(n) {
      const sh = makeSheet(n);
      sh._parent = this;
      this.sheets.push(sh);
      return sh;
    },
    getSheets() { return this.sheets; },
    deleteSheet(sh) { this.sheets = this.sheets.filter((s) => s !== sh); },
    getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id; }
  };

  const FakeDate = class extends Date {
    constructor(...args) {
      if (args.length === 0) super(Date.now() + clockOffsetMs);
      else super(...args);
    }
    static now() { return Date.now() + clockOffsetMs; }
  };

  const sandbox = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => scriptProps[k] || null,
        getProperties: () => ({ ...scriptProps }),
        setProperties: values => Object.assign(scriptProps, values),
        deleteProperty: key => delete scriptProps[key],
        setProperty: (k, v) => { scriptProps[k] = v; }
      })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock() {
          if (lock) throw new Error('already locked');
          lock = this;
        },
        releaseLock() { lock = null; }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get(key) {
          const entry = cache.get(key);
          if (!entry) return null;
          if (Date.now() > entry.expiresAt) { cache.delete(key); return null; }
          return entry.value;
        },
        put(key, value, ttlSec) {
          cache.set(key, { value: String(value), expiresAt: Date.now() + (Number(ttlSec) || 600) * 1000 });
        },
        remove(key) { cache.delete(key); }
      })
    },
    SpreadsheetApp: {
      flush() {
        if (failFlush) throw new Error('simulated flush failure');
      },
      create(name) {
        const ss = Object.assign({ id: 'ss_' + spreadsheets.length, sheets: [], _name: name, owner: activeUserEmail, members: {} }, ssProto);
        const first = ss.insertSheet('Sheet1');
        first._parent = ss;
        spreadsheets.push(ss);
        return ss;
      },
      openById(id) {
        const ss = spreadsheets.find((s) => s.id === id);
        if (ss && ss.owner !== activeUserEmail && !ss.members[activeUserEmail]) throw new Error('access denied');
        return ss || null;
      }
    },
    ScriptApp: { getIdentityToken: identity.getIdentityToken, getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/SIM/exec' }) },
    Session: identity.Session,
    Utilities: { ...identity.Utilities, getUuid: () => 'invite-' + spreadsheets.length },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
      createTemplateFromFile() { throw new Error('not used in sim'); },
      createHtmlOutputFromFile() { throw new Error('not used in sim'); },
      createHtmlOutput() { throw new Error('not used in sim'); }
    },
    ContentService: { MimeType: { TEXT: 'TEXT' }, createTextOutput: (t) => ({ text: t }) },
    JSON, Date: FakeDate, String, Number, Error, Math, Object, Array, RegExp, isFinite
  };

  vm.createContext(sandbox);
  vm.runInContext(codeGsSrc, sandbox, { filename: 'Code.gs' });
  vm.runInContext(workspaceSrc, sandbox, { filename: 'Workspace.gs' });

  return {
    stats,
    setFailSaves(v) { failSaves = !!v; },
    getFailSaves() { return failSaves; },
    reset() {
      cache.clear();
      for (const k of Object.keys(scriptProps)) delete scriptProps[k];
      spreadsheets.length = 0;
      stats.load = stats.save = stats.poll = stats.sheetReads = stats.sheetWrites = 0;
      failSaves = false;
      failFlush = false;
    },
    advanceClock(ms) { clockOffsetMs += Number(ms) || 0; },
    apiLoadState(arg, email) {
      stats.load++;
      activeUserEmail = email;
      if (failSaves) throw new Error('mock backend outage');
      return sandbox.apiLoadState(arg);
    },
    apiSaveState(arg, email) {
      stats.save++;
      activeUserEmail = email;
      if (failSaves) throw new Error('mock backend outage');
      return sandbox.apiSaveState(arg);
    },
    apiAccess(arg, email) {
      activeUserEmail = email;
      return sandbox.apiAccess(arg);
    },
    apiPoll(arg, email) {
      stats.poll++;
      activeUserEmail = email;
      // Poll remains quiet during simulated save outages so save-retry tests don't see spurious poll 500s.
      if (failSaves) return JSON.stringify({ ok: true, changed: false, rev: 0, remoteOps: [], presence: [] });
      return sandbox.apiPoll(arg);
    },
    getTripsCount() {
      try {
        const res = JSON.parse(sandbox.apiLoadState());
        return res.state && Array.isArray(res.state.trips) ? res.state.trips.length : 0;
      } catch {
        return 0;
      }
    }
  };
}

function buildInner(userEmail) {
  const appHtml = assembleIndex();
  const injected = `<script>
(function () {
  window.__gasCalls = []; window.__gasErrors = [];
  var USER_EMAIL = ${JSON.stringify(userEmail || '')};
  function apiUrl(path) {
    return USER_EMAIL ? path + '?user=' + encodeURIComponent(USER_EMAIL) : path;
  }
  window.google = { script: { run: (function () {
    function Runner(ok, err) { this._ok = ok; this._err = err; }
    Runner.prototype.withSuccessHandler = function (fn) { return new Runner(fn, this._err); };
    Runner.prototype.withFailureHandler = function (fn) { return new Runner(this._ok, fn); };
    function call(self, path, body) {
      window.__gasCalls.push(path);
      fetch(apiUrl('/_api/' + path), { method: 'POST', body: body == null ? '' : body })
        .then(function (r) { return r.text().then(function (t) { if (!r.ok) throw new Error(t); return t; }); })
        .then(function (t) { if (self._ok) self._ok(t); })
        .catch(function (e) { window.__gasErrors.push(String(e)); if (self._err) self._err(e); });
    }
    Runner.prototype.apiLoadState = function (arg) { call(this, 'load', arg == null ? '' : arg); };
    Runner.prototype.apiSaveState = function (json) { call(this, 'save', json); };
    Runner.prototype.apiPoll = function (arg) { call(this, 'poll', arg == null ? '' : arg); };
    Runner.prototype.apiAccess = function (arg) { call(this, 'access', arg); };
    return new Runner();
  })() } };
})();
</script>`;
  const inner = appHtml.replace('<head>', '<head>' + injected);
  if (inner === appHtml) throw new Error('could not inject google.script.run mock');
  return inner;
}

function wrapper(appBase, userEmail, invite) {
  const qs = (userEmail ? '&user=' + encodeURIComponent(userEmail) : '') + (invite ? '&trip=' + encodeURIComponent(invite) : '');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Tripper (simulated Apps Script)</title>
<style>html,body{margin:0;height:100%;background:#f3f4f5}iframe{border:0;width:100vw;height:100vh;display:block}</style></head>
<body><iframe src="${appBase}/echo?user_content_key=sim${qs}" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-top-navigation-by-user-activation allow-downloads allow-modals allow-popups-to-escape-sandbox"></iframe></body></html>`;
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

export function createSimulator(origin) {
  const backend = createGasBackend();
  return http.createServer(async (req, res) => {
    const appBase = origin || 'http://' + req.headers.host;
    const url = new URL(req.url, 'http://' + req.headers.host);
    const send = (status, type, body) => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };

    if (url.pathname.startsWith('/_api/')) {
      if (req.method !== 'POST') return send(405, 'text/plain', 'POST required');
      const body = await readBody(req);
      const userEmail = url.searchParams.get('user') || 'user@example.com';
      if (url.pathname === '/_api/access') {
        try {
          return send(200, 'text/plain', backend.apiAccess(body, userEmail));
        } catch (e) {
          return send(500, 'text/plain', e.message);
        }
      }
      if (url.pathname === '/_api/load') {
        try {
          return send(200, 'text/plain', backend.apiLoadState(body || undefined, userEmail));
        } catch (e) {
          return send(500, 'text/plain', String(e && e.message ? e.message : e));
        }
      }
      if (url.pathname === '/_api/save') {
        try {
          return send(200, 'text/plain', backend.apiSaveState(body, userEmail));
        } catch (e) {
          return send(500, 'text/plain', String(e && e.message ? e.message : e));
        }
      }
      if (url.pathname === '/_api/poll') {
        try {
          return send(200, 'text/plain', backend.apiPoll(body || undefined, userEmail));
        } catch (e) {
          return send(500, 'text/plain', String(e && e.message ? e.message : e));
        }
      }
      return send(404, 'text/plain', 'unknown function');
    }

    if (url.pathname === '/_sim') {
      // Test control plane: inspect or change the simulated backend.
      if (url.searchParams.get('fail') != null) backend.setFailSaves(url.searchParams.get('fail') === '1');
      if (url.searchParams.get('reset') === '1') backend.reset();
      if (url.searchParams.get('advanceMs') != null) backend.advanceClock(Number(url.searchParams.get('advanceMs')));
      return send(200, 'application/json', JSON.stringify({
        stats: backend.stats,
        failSaves: backend.getFailSaves(),
        trips: backend.getTripsCount()
      }));
    }

    if (url.pathname === '/favicon.ico') return send(204, 'text/plain', '');
    const userEmail = url.searchParams.get('user') || '';
    if (url.pathname === '/echo') return send(200, 'text/html; charset=utf-8', buildInner(userEmail));
    if (url.pathname === '/exec' || url.pathname === '/') return send(200, 'text/html; charset=utf-8', wrapper(appBase, userEmail, url.searchParams.get('trip')));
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
