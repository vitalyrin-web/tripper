// Runs src/Code.gs against mocks of the Apps Script services.
// Usage: node tests/test-backend.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { assembleIndex } from '../tools/build-local.mjs';
import { googleIdentity } from './gas-identity.mjs';

const src = fs.readFileSync(new URL('../src/Code.gs', import.meta.url), 'utf8');
const log = (...a) => console.log(...a);
const check = (name, ok, extra = '') => { log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); if (!ok) process.exitCode = 1; };

const io = [];
let failWrite = false;
let failFlush = false;
function makeSheet(name) {
  return {
    name, rows: [], _parent: null,
    getName() { return this.name; },
    setName(newName) { this.name = newName; return this; },
    getParent() { return this._parent; },
    getLastRow() { return this.rows.findLastIndex((row) => row.some((v) => v !== '')) + 1; },
    clearContents() { io.push('clear'); this.rows = []; },
    getRange(r, c, nr, nc) {
      const self = this;
      return {
        getValues() {
          io.push(lock ? 'read' : 'unlocked read');
          return self.rows.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc));
        },
        setValues(vals) {
          io.push(lock ? 'write' : 'unlocked write');
          if (failWrite) throw new Error('simulated write failure');
          if (vals.length !== nr || vals.some((row) => row.length !== nc)) throw new Error('range size mismatch');
          for (let i = 0; i < vals.length; i++) {
            const row = self.rows[r - 1 + i] = self.rows[r - 1 + i] || [];
            for (let j = 0; j < vals[i].length; j++) {
              const v = vals[i][j];
              // Sheets interprets a leading "=" as a formula and mangles the value.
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
const scriptProps = {};
let lock = null;
const spreadsheets = [];
// HtmlOutput as Apps Script really behaves: addMetaTag only accepts "viewport", anything else throws.
function outputLike() {
  return {
    setTitle() { return this; },
    addMetaTag(name) {
      if (name !== 'viewport') throw new Error('Указанный метатег не поддерживается в этом контексте.');
      return this;
    },
    setXFrameOptionsMode() { return this; }
  };
}
const cacheStore = new Map();
let activeEmail = '';
const identity = googleIdentity(() => activeEmail);
const sandbox = {
  Session: identity.Session,
  Utilities: { ...identity.Utilities, getUuid: () => 'invite-' + spreadsheets.length },
  PropertiesService: { getScriptProperties: () => ({
    getProperty: (k) => scriptProps[k] || null,
    setProperty: (k, v) => { scriptProps[k] = v; },
    getProperties: () => ({ ...scriptProps }),
    setProperties: values => Object.assign(scriptProps, values),
    deleteProperty: key => delete scriptProps[key]
  }) },
  LockService: { getScriptLock: () => ({ waitLock() { if (lock) throw new Error('already locked'); lock = this; }, releaseLock() { lock = null; } }) },
  CacheService: {
    getScriptCache: () => ({
      get(k) { return cacheStore.has(k) ? cacheStore.get(k) : null; },
      put(k, v) { cacheStore.set(k, String(v)); },
      remove(k) { cacheStore.delete(k); }
    })
  },
  SpreadsheetApp: {
    flush() {
      io.push(lock ? 'flush' : 'unlocked flush');
      if (failFlush) throw new Error('simulated flush failure');
    },
    create(name) { const ss = { id: 'ss_' + spreadsheets.length, sheets: [makeSheet('Sheet1')], _name: name }; spreadsheets.push(ss); return ss; },
    openById(id) { return spreadsheets.find((s) => s.id === id) || null; }
  },
  ScriptApp: {
    AuthMode: { FULL: 'FULL' },
    requireAllScopes() {},
    getIdentityToken: identity.getIdentityToken,
    getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/MOCK/exec' })
  },
  HtmlService: {
    missing: false,
    XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
    createTemplateFromFile(file) {
      const source = this.createHtmlOutputFromFile(file).getContent();
      return {
        evaluate() {
          const content = source.replace(/<\?!= include_\('([A-Za-z]+)'\); \?>/g,
            (_, name) => sandbox.include_(name));
          return Object.assign({ file, content }, outputLike());
        }
      };
    },
    createHtmlOutputFromFile(f) {
      if (this.missing === true || this.missing === f) throw new Error('The file ' + f + ' does not exist.');
      const content = fs.readFileSync(new URL('../src/' + f + '.html', import.meta.url), 'utf8');
      return Object.assign({ file: f, getContent: () => content }, outputLike());
    },
    createHtmlOutput(content) { return Object.assign({ content }, outputLike()); }
  },
  ContentService: { MimeType: { TEXT: 'TEXT' }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }) },
  JSON, Date, String, Number, Error, Math
};
const ssProto = {
  getOwner() { return { getEmail: () => this.owner }; },
  addViewer(email) { this.members[email] = 'viewer'; },
  addEditor(email) { this.members[email] = 'editor'; },
  removeEditor(email) { delete this.members[email]; },
  removeViewer(email) { delete this.members[email]; },
  getId() { return this.id; },
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; },
  insertSheet(n) { const sh = makeSheet(n); sh._parent = this; this.sheets.push(sh); return sh; },
  getSheets() { return this.sheets; },
  deleteSheet(sh) { this.sheets = this.sheets.filter((s) => s !== sh); },
  getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id; }
};
const origCreate = sandbox.SpreadsheetApp.create;
sandbox.SpreadsheetApp.create = (name) => { const ss = Object.assign(origCreate(name), ssProto, { owner: activeEmail, members: {} }); ss.sheets.forEach((sh) => { sh._parent = ss; }); return ss; };
sandbox.SpreadsheetApp.openById = (id) => { const s = spreadsheets.find((x) => x.id === id); return s ? Object.assign(s, ssProto) : null; };

vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'Code.gs' });
vm.runInContext(fs.readFileSync(new URL('../src/Workspace.gs', import.meta.url), 'utf8'), sandbox, { filename: 'Workspace.gs' });

for (const method of ['doGet', 'apiLoadState', 'apiPoll', 'apiSaveState', 'getSpreadsheetUrl']) {
  let denied = false;
  try { sandbox[method]('{"trips":[]}'); } catch (e) { denied = /аккаунт Google/.test(e.message); }
  check('anonymous access denied: ' + method, denied);
}
activeEmail = 'anna@example.com';
const token = sandbox.ScriptApp.getIdentityToken();
sandbox.ScriptApp.getIdentityToken = () => null;
check('signed-in user without a profile token', JSON.parse(sandbox.apiLoadState()).user.email === activeEmail);
sandbox.ScriptApp.getIdentityToken = () => token;
activeEmail = '';
check('verified Google token without a session email', JSON.parse(sandbox.apiLoadState()).user.name === 'Анна');
activeEmail = 'anna@example.com';
sandbox.ScriptApp.getIdentityToken = identity.getIdentityToken;

// 1. Nothing saved yet
let r = JSON.parse(sandbox.apiLoadState());
check('load before first save returns empty state', r.state === null && r.meta.storage === 'not-initialized', JSON.stringify(r.meta));

// 2. Small state round-trips
const small = JSON.stringify({ version: 1, trips: [{ id: 'a', name: 'Поездка', places: [] }] });
r = JSON.parse(sandbox.apiSaveState(small));
check('small save writes one chunk', r.ok && r.chunks === 1, JSON.stringify(r));
check('small state round-trips', JSON.parse(sandbox.apiLoadState()).state.trips[0].name === 'Поездка');

// 3. Big state splits into chunks and reassembles byte-for-byte
const big = JSON.stringify({ version: 1, trips: [{ id: 'b', notes: 'я'.repeat(70000) }, { id: 'c', x: 'z'.repeat(40000) }] });
r = JSON.parse(sandbox.apiSaveState(big));
check('big save splits into 4 chunks', r.chunks === 4, JSON.stringify(r));
check('big state round-trips exactly', JSON.stringify(JSON.parse(sandbox.apiLoadState()).state) === big, `len=${big.length}`);

// 4. A chunk starting with "=" must not be stored as a formula
const evilHead = '{"trips":[{"k":"';
const head = evilHead + 'a'.repeat(30000 - evilHead.length);
const evil = head + '=SUM(A1)"}],"x":1}';
check('test string really has "=" at the chunk boundary', evil.charAt(30000) === '=');
io.length = 0;
r = JSON.parse(sandbox.apiSaveState(evil));
const sheet = spreadsheets[0].sheets.find((s) => s.name === 'State');
const chunks = sheet.rows.slice(1, sheet.getLastRow());
check('every chunk starts with the prefix, never "="', chunks.length === 2 && chunks.every((row) => String(row[2]).charAt(0) === '~'), chunks.map((row) => String(row[2]).slice(0, 3)).join(' | '));
check('formula-looking chunk round-trips', JSON.stringify(JSON.parse(sandbox.apiLoadState()).state) === evil);
check('shrinking a document writes once, flushes and reads under the lock', io.join() === 'write,flush,read' && lock === null, io.join());

// 4a. A failed write must leave the previous document readable.
failWrite = true;
let writeError;
try { sandbox.apiSaveState(small); } catch (e) { writeError = e; }
failWrite = false;
check('failed write preserves old rows and releases the lock', !!writeError && lock === null && JSON.stringify(JSON.parse(sandbox.apiLoadState()).state) === evil);

// 4b. Each cell has to survive encoding independently before the rows are joined.
const boundary = head.slice(0, -1) + '🌍' + 'a'.repeat(29997) + '🧳' + '"}]}';
sandbox.apiSaveState(boundary);
const parts = sheet.rows.slice(1, sheet.getLastRow()).map((row) => row[2]);
check('no cell splits an emoji or exceeds the limit', parts.length === 3 && parts.every((v) => v.length <= 30001 && Buffer.from(v).toString() === v));
check('emoji at consecutive boundaries round-trips', JSON.stringify(JSON.parse(sandbox.apiLoadState()).state) === boundary);

// 4c. Invalid rows are not fresh projects, even if a missing chunk still leaves valid JSON.
const goodRows = sheet.rows;
const header = goodRows[0];
for (const [problem, rows] of [
  ['empty sheet', []],
  ['wrong key', [header, ['other', 0, '~' + small, '']]],
  ['blank chunk', [header, ['default', 0, '', '']]],
  ['missing index', [header, ['default', '', '~' + small, '']]],
  ['missing chunk', [header, ['default', 0, '~{"trips":[', ''], ['default', 2, '~]}', '']]],
  ['duplicate chunk', [header, ['default', 0, '~{"trips":[', ''], ['default', 0, '~]}', '']]],
  ['broken JSON', [header, ['default', 0, '~{', '']]],
  ['JSON null', [header, ['default', 0, '~null', '']]],
  ['missing trips', [header, ['default', 0, '~{}', '']]],
  ['null trip', [header, ['default', 0, '~{"trips":[null]}', '']]]
]) {
  sheet.rows = rows;
  const res = JSON.parse(sandbox.apiLoadState());
  check(problem + ' returns a load error without writes', res.state === null && !!res.error && lock === null && sheet.rows === rows);
}
sheet.rows = [header, ['default', 1, '~old"}]}', ''], ['default', 0, '{"trips":[{"name":"', '']];
check('legacy chunks without a prefix retain a literal tilde in index order', JSON.parse(sandbox.apiLoadState()).state?.trips[0].name === '~old');
// A blank tail after the last chunk (how a longer document is erased) is not data.
sheet.rows = [header, ['default', 0, '~' + small, ''], ['', '', '', ''], [null, null, null, null]];
check('blank rows after the last chunk are ignored', JSON.parse(sandbox.apiLoadState()).state?.trips[0].name === 'Поездка');
sheet.rows = [header, ['', '', '', '']];
check('only blank rows left means there is no state', (r = JSON.parse(sandbox.apiLoadState())).state === null && !r.error);
sheet.rows = goodRows;

// 5. Invalid input is rejected before touching the sheet
const rowsBefore = sheet.rows.length;
let threw = false;
try { sandbox.apiSaveState('{not json'); } catch (e) { threw = true; }
check('invalid JSON is rejected', threw && sheet.rows.length === rowsBefore);
threw = false;
try { sandbox.apiSaveState(12345); } catch (e) { threw = true; }
check('non-string argument is rejected', threw);
threw = false;
try { sandbox.apiSaveState('[1,2,3]'); } catch (e) { threw = true; }
check('array instead of a state object is rejected', threw && sheet.rows.length === rowsBefore);
for (const invalid of ['{}', '{"trips":null}', '{"trips":[null]}', '{"trips":[[]]}']) {
  threw = false;
  try { sandbox.apiSaveState(invalid); } catch (e) { threw = true; }
  check('invalid state is rejected: ' + invalid, threw && sheet.rows.length === rowsBefore);
}
const lockReleased = lock === null;
check('lock released after failures', lockReleased);

// 6. Meta and helpers
r = JSON.parse(sandbox.apiLoadState());
check('meta reports sheet + service url', r.meta.storage === 'google-sheets' && r.meta.sheetUrl.includes(spreadsheets[0].id) && r.meta.serviceUrl.includes('/exec'), JSON.stringify(r.meta));
check('getSpreadsheetUrl returns a url', String(sandbox.getSpreadsheetUrl()).startsWith('https://docs.google.com/'));
check('default Sheet1 removed', spreadsheets[0].sheets.length === 1 && spreadsheets[0].sheets[0].name === 'State');
let html = null;
io.length = 0;
try { html = sandbox.doGet({ parameter: {} }); } catch (e) { html = null; }
check('doGet serves Index.html', !!html && html.file === 'Index', html ? '' : 'doGet threw');
check('local build matches the evaluated template', html?.content === assembleIndex() && html.content.includes('const Packing =') && html.content.includes('boot();'));
check('loading the interface does not read the spreadsheet', io.length === 0);

// 7. doGet fails helpfully instead of with Google's generic error page
sandbox.HtmlService.missing = true;
let broken = null;
try { broken = sandbox.doGet({ parameter: {} }); } catch (e) { broken = null; }
check('missing Index.html yields an explanatory page', broken && String(broken.content).includes('<b>Index</b>') && String(broken.content).includes('does not exist'), broken && broken.content.slice(0, 80));
sandbox.HtmlService.missing = 'Packing';
check('missing fragment is named in the error page and diagnostics',
  sandbox.doGet({}).content.includes('Packing') && sandbox.doGet({ parameter: { diag: '1' } }).text.includes('ОШИБКА'));
sandbox.HtmlService.missing = false;

// 8. ?diag=1 reports each thing that can break
const diag = sandbox.doGet({ parameter: { diag: '1' } }).text;
check('diag finds Index.html and the spreadsheet', diag.includes('Index.html: найден') && diag.includes('создана') && !diag.includes('ОШИБКА'), diag.replace(/\n/g, ' | '));
for (const problem of ['missing sheet', 'missing spreadsheet', 'permission error']) {
  const open = sandbox.SpreadsheetApp.openById;
  if (problem === 'missing sheet') sheet.name = 'Renamed';
  if (problem === 'missing spreadsheet') sandbox.SpreadsheetApp.openById = () => null;
  if (problem === 'permission error') sandbox.SpreadsheetApp.openById = () => { throw new Error('access denied'); };
  let errors = 0;
  try { sandbox.apiLoadState(); } catch { errors++; }
  try { sandbox.apiSaveState(small); } catch { errors++; }
  check(problem + ' cannot trigger replacement or detach the original', errors === 2 && !lock && spreadsheets.length === 1 && spreadsheets[0].sheets.length === 1 && scriptProps.TRIPPER_SPREADSHEET_ID === spreadsheets[0].id);
  sandbox.SpreadsheetApp.openById = open;
  sheet.name = 'State';
}
delete scriptProps['TRIPPER_SPREADSHEET_ID']; // simulate a project that was never saved to
const fresh = sandbox.doGet({ parameter: { diag: '1' } }).text;
check('diag on a fresh project says the sheet is not created yet', fresh.includes('ещё не создана') && fresh.includes('данных пока нет'), fresh.replace(/\n/g, ' | '));
check('fresh project loads an empty state', JSON.parse(sandbox.apiLoadState()).state === null);
failFlush = true;
try {
  sandbox.apiSaveState(small);
  check('SV15: failed flush rejects first save', false);
} catch (error) {
  check('SV15: failed flush leaves the project unbound and unlocked',
    error.message === 'simulated flush failure' && !scriptProps.TRIPPER_SPREADSHEET_ID && !lock);
} finally {
  failFlush = false;
}
sandbox.getSpreadsheetUrl();
const manual = JSON.parse(sandbox.apiLoadState());
check('a new spreadsheet created manually is ready for first use', manual.state === null && !manual.error && manual.meta.storage === 'google-sheets');

function documentOfLength(length) {
  const empty = JSON.stringify({ trips: [{ notes: [{ text: '' }] }] });
  return JSON.stringify({ trips: [{ notes: [{ text: 'а'.repeat(length - empty.length) }] }] });
}

const activeSheet = sandbox.getStateSheet_();
for (const [length, expectedChunks] of [[29999, 1], [30000, 1], [30001, 2], [60000, 2], [60001, 3], [4194303, 140], [4194304, 140]]) {
  const document = documentOfLength(length);
  const result = JSON.parse(sandbox.apiSaveState(document));
  const chunks = activeSheet.rows.slice(1, activeSheet.getLastRow());
  const valid = chunks.every(([key, index, value, updated]) =>
    key === 'default' && index >= 0 && value.startsWith('~') && value.length <= 30001 && updated === result.updatedAt);
  check('SV06/SV09: ' + length + ' UTF-16 units round-trip',
    result.ok && result.bytes === length && result.chunks === expectedChunks &&
    chunks.length === expectedChunks && valid && chunks.every((row, i) => row[1] === i) &&
    JSON.stringify(JSON.parse(sandbox.apiLoadState()).state) === document);
}
const previous = sandbox.apiLoadState();
io.length = 0;
try {
  sandbox.apiSaveState(documentOfLength(4194305));
  check('SV09: oversize document rejected', false);
} catch (error) {
  check('SV09: oversize document rejected without a write',
    error.message.includes('Слишком большой') && !io.includes('write') && sandbox.apiLoadState() === previous);
}
const getLock = sandbox.LockService.getScriptLock;
let waitMs;
sandbox.LockService.getScriptLock = () => ({
  waitLock(timeout) { waitMs = timeout; throw new Error('lock timeout'); },
  releaseLock() { throw new Error('lock not acquired'); }
});
io.length = 0;
try {
  sandbox.apiSaveState(small);
  check('SV16: lock timeout rejects the write', false);
} catch (error) {
  check('SV16: no writes on lock timeout', waitMs === 20000 && error.message === 'lock timeout' && !io.length);
} finally {
  sandbox.LockService.getScriptLock = getLock;
}

// 9. Collaborative editing: atomic ops, non-overlapping merge, conflicts, idempotency, fast poll & presence
const anna = { id: 'u_anna', name: 'Анна', color: '#e23e57' };
const boris = { id: 'u_boris', name: 'Борис', color: '#3f52e3' };
const seedTrip = {
  id: 't_collab', name: 'Япония', destination: 'Токио', start: '2027-04-01', end: '2027-04-03',
  currency: 'RUB', color: '#3f52e3', emoji: '🌸', budget: 100000, center: null,
  places: [{ id: 'p1', name: 'Сибуя', address: '', category: 'sight', day: 0, time: '10:00', lat: 35.66, lng: 139.7, cost: null, currency: 'RUB', url: '', notes: 'Старая', order: 0 }],
  expenses: [{ id: 'e1', name: 'Отель', category: 'stay', amount: 40000, currency: 'RUB', date: '2027-04-01', paidBy: 'Анна', split: 2, note: '' }],
  checklists: [{ id: 'c1', name: 'Документы', items: [{ id: 'i1', text: 'Паспорт', done: false, qty: 1 }] }],
  bookings: [],
  notes: [{ id: 'n1', title: 'План', text: 'Исходный текст' }]
};
const rInit = JSON.parse(sandbox.apiSaveState(JSON.stringify({ version: 1, trips: [seedTrip] })));
check('collab: initial seed save succeeds', rInit.ok === true);

// Anna adds place p2, Boris (from stale baseRev=0) simultaneously toggles checklist item and updates expense note
const syncAnna = JSON.parse(sandbox.apiSaveState(JSON.stringify({
  version: 1, trips: [seedTrip],
  _sync: {
    baseRev: 0,
    actor: anna,
    presence: { id: 'g_102', email: 'fake@example.com', name: 'Подмена', color: anna.color, tripId: 't_collab', tab: 'itinerary' },
    ops: [
      { opId: 'op_a1', kind: 'place.add', tripId: 't_collab', day: 0, actor: anna, summary: 'добавлено место «Асакуса»', place: { id: 'p2', name: 'Асакуса', address: '', category: 'sight', day: 0, time: '14:00', lat: 35.71, lng: 139.79, cost: null, currency: 'RUB', url: '', notes: '', order: 0 } }
    ]
  }
})));
check('collab: Anna place.add increments rev and records op', syncAnna.ok && syncAnna.rev === 1 && syncAnna.appliedIds.includes('op_a1') && syncAnna.presence.some((u) => u.id === 'g_101' && u.name === 'Анна' && u.email === activeEmail), JSON.stringify(syncAnna));

activeEmail = 'boris@example.com';
const syncBoris = JSON.parse(sandbox.apiSaveState(JSON.stringify({
  version: 1, trips: [seedTrip],
  _sync: {
    baseRev: 0,
    actor: boris,
    presence: { id: boris.id, name: boris.name, color: boris.color, tripId: 't_collab', tab: 'packing' },
    ops: [
      { opId: 'op_b1', kind: 'item.toggle', tripId: 't_collab', checklistId: 'c1', itemId: 'i1', done: true, actor: boris, summary: 'отмечено «Паспорт»' },
      { opId: 'op_b2', kind: 'expense.update', tripId: 't_collab', expenseId: 'e1', patch: { note: 'Оплачено картой' }, baseFields: { note: '' }, actor: boris, summary: 'обновлён расход' }
    ]
  }
})));
check('collab: Boris concurrent edits succeed without overwriting Anna', syncBoris.ok && syncBoris.rev === 3 && syncBoris.remoteOps.length === 3 && syncBoris.presence.length === 2, JSON.stringify(syncBoris));

const afterBoth = JSON.parse(sandbox.apiLoadState()).state.trips[0];
check('collab: both Anna place and Boris checklist/expense changes survive',
  afterBoth.places.some((p) => p.id === 'p2' && p.updatedBy && p.updatedBy.id === 'u_anna') &&
  afterBoth.checklists[0].items[0].done === true &&
  afterBoth.checklists[0].items[0].updatedBy.id === 'u_boris' &&
  afterBoth.expenses[0].note === 'Оплачено картой');

// Idempotent retry: resending op_a1 must not duplicate place p2
const retryAnna = JSON.parse(sandbox.apiSaveState(JSON.stringify({
  version: 1, trips: [seedTrip],
  _sync: {
    baseRev: 1,
    actor: anna,
    ops: [{ opId: 'op_a1', kind: 'place.add', tripId: 't_collab', day: 0, actor: anna, place: { id: 'p2', name: 'Асакуса' } }]
  }
})));
check('collab: idempotent retry does not duplicate place or bump rev',
  retryAnna.ok && retryAnna.rev === 3 && JSON.parse(sandbox.apiLoadState()).state.trips[0].places.length === 2);

// Fast poll path: when baseRev === cachedRev, CacheService answers without reading Sheets or locking
io.length = 0;
const pollIdle = JSON.parse(sandbox.apiPoll(JSON.stringify({ baseRev: 3, presence: { id: boris.id, name: boris.name, color: boris.color, tripId: 't_collab', tab: 'notes' } })));
check('collab: fast poll uses cache without reading spreadsheet or locking',
  pollIdle.ok && pollIdle.changed === false && pollIdle.rev === 3 && pollIdle.presence.length === 2 && io.length === 0, JSON.stringify({ pollIdle, io }));

// Incremental poll returns ops since baseRev
io.length = 0;
const pollDelta = JSON.parse(sandbox.apiPoll(JSON.stringify({ baseRev: 1 })));
check('collab: incremental poll returns only ops after baseRev',
  pollDelta.ok && pollDelta.changed === true && pollDelta.rev === 3 && pollDelta.remoteOps.length === 2 && pollDelta.fullState === null);

// Concurrent edit of the SAME note field produces a conflict instead of silent overwrite
const noteA = JSON.parse(sandbox.apiSaveState(JSON.stringify({
  version: 1, trips: [afterBoth],
  _sync: {
    baseRev: 3, actor: anna,
    ops: [{ opId: 'op_n1', kind: 'note.update', tripId: 't_collab', noteId: 'n1', field: 'text', baseValue: 'Исходный текст', value: 'Версия Анны', actor: anna }]
  }
})));
const noteB = JSON.parse(sandbox.apiSaveState(JSON.stringify({
  version: 1, trips: [afterBoth],
  _sync: {
    baseRev: 3, actor: boris,
    ops: [{ opId: 'op_n2', kind: 'note.update', tripId: 't_collab', noteId: 'n1', field: 'text', baseValue: 'Исходный текст', value: 'Версия Бориса', actor: boris }]
  }
})));
check('collab: same-field note conflict preserves server value and returns conflict details',
  noteA.ok && noteA.conflicts.length === 0 &&
  noteB.ok && noteB.conflicts.length === 1 && noteB.conflicts[0].serverValue === 'Версия Анны' && noteB.conflicts[0].clientValue === 'Версия Бориса' &&
  JSON.parse(sandbox.apiLoadState()).state.trips[0].notes[0].text === 'Версия Анны');

// Force-resolving the conflict applies Boris's text cleanly
const noteForce = JSON.parse(sandbox.apiSaveState(JSON.stringify({
  version: 1, trips: [afterBoth],
  _sync: {
    baseRev: noteB.rev, actor: boris,
    ops: [{ opId: 'op_n3', kind: 'note.update', tripId: 't_collab', noteId: 'n1', field: 'text', value: 'Версия Бориса', force: true, actor: boris }]
  }
})));
check('collab: force resolution updates note value',
  noteForce.ok && noteForce.conflicts.length === 0 && JSON.parse(sandbox.apiLoadState()).state.trips[0].notes[0].text === 'Версия Бориса');

// Hostile patch keys (prototype pollution) and invalid IDs are ignored safely
const hostileOp = JSON.parse(sandbox.apiSaveState(JSON.stringify({
  version: 1, trips: [afterBoth],
  _sync: {
    baseRev: noteForce.rev, actor: boris,
    ops: [
      { opId: 'op_sec1', kind: 'expense.update', tripId: 't_collab', expenseId: 'e1', patch: JSON.parse('{"__proto__":{"polluted":1},"note":"Безопасно"}'), actor: boris },
      { opId: 'op_sec2', kind: 'place.delete', tripId: 'bad"id', placeId: 'p1', actor: boris }
    ]
  }
})));
check('collab: hostile op IDs and prototype keys are neutralized',
  hostileOp.ok && ({}).polluted === undefined && JSON.parse(sandbox.apiLoadState()).state.trips[0].expenses[0].note === 'Безопасно');

// Sample seed when trips already exist is a no-op (prevents duplicate sample trip on simultaneous first open)
const seedNoop = JSON.parse(sandbox.apiSaveState(JSON.stringify({
  version: 1, trips: [],
  _sync: {
    baseRev: hostileOp.rev, actor: anna,
    ops: [{ opId: 'op_seed_late', kind: 'sample.seed', trip: { id: 'late_sample', name: 'Лишний', places: [] }, actor: anna }]
  }
})));
check('collab: late sample.seed does not overwrite or duplicate existing trips',
  seedNoop.ok && JSON.parse(sandbox.apiLoadState()).state.trips.length === 1);

// Legacy plain apiSaveState after Sync sheet bumps rev and gives polling clients fullState
const legacyAfter = JSON.parse(sandbox.apiSaveState(small));
const pollAfterLegacy = JSON.parse(sandbox.apiPoll(JSON.stringify({ baseRev: noteForce.rev })));
check('collab: legacy save bumps rev and triggers fullState resync on poll',
  legacyAfter.ok && legacyAfter.rev > noteForce.rev && pollAfterLegacy.changed === true && Array.isArray(pollAfterLegacy.fullState?.trips));

// Сценарий обновления существующего приложения с двумя разными поездками.
activeEmail = 'anna@example.com';
const original = { version: 1, trips: [seedTrip, { id: 'secret', name: 'Личная', notes: [{ text: '🔐'.repeat(30000) }] }] };
sandbox.apiSaveState(JSON.stringify(original));
const oldSheet = sandbox.getStateSheet_();
oldSheet.getParent().owner = activeEmail;
const oldRows = JSON.stringify(oldSheet.rows);
const load = () => JSON.parse(sandbox.apiLoadState(JSON.stringify({ workspace: true })));
const access = body => JSON.parse(sandbox.apiAccess(JSON.stringify({ tripId: seedTrip.id, invite: copies[0].invite, ...body })));
function denied(fn) {
  try { fn(); return false; } catch { return true; }
}
failFlush = true;
check('migration: failed write leaves the original intact', denied(load) && !sandbox.workspaceEnabled_() && JSON.stringify(oldSheet.rows) === oldRows);
failFlush = false;
const migrated = load();
const copies = Object.values(migrated.workspace.access);
check('migration: every trip is verified, original untouched', JSON.stringify(migrated.state) === JSON.stringify(original) &&
  copies.length === 2 && copies[0].sheetUrl !== copies[1].sheetUrl && JSON.stringify(oldSheet.rows) === oldRows);
const count = spreadsheets.length;
check('migration: repeated load does not create duplicates', JSON.stringify(load().state) === JSON.stringify(original) && spreadsheets.length === count);
activeEmail = 'boris@example.com';
check('access: no trips before approval', load().state.trips.length === 0);
check('access: a trip ID alone is not an invitation', denied(() => access({ kind: 'request', role: 'editor', invite: '' })));
access({ kind: 'request', role: 'editor', email: 'fake@example.com' });
access({ kind: 'request', role: 'editor' });
check('access: guest cannot approve own request', denied(() => access({ kind: 'set', role: 'editor', email: activeEmail })));
activeEmail = 'anna@example.com';
check('access: owner receives one request from verified account', load().workspace.requests.length === 1 && load().workspace.requests[0].email === 'boris@example.com');
access({ kind: 'set', email: 'boris@example.com', role: 'viewer' });
activeEmail = 'boris@example.com';
const guest = load();
check('access: viewer sees only shared trip', guest.state.trips.length === 1 && guest.state.trips[0].id === seedTrip.id && !JSON.stringify(guest).includes('Личная'));
const editTrip = tripId => sandbox.apiSaveState(JSON.stringify({ trips: [], _sync: { baseRev: guest.rev,
  ops: [{ opId: 'edit_' + tripId, kind: 'trip.update', tripId, patch: { name: 'Изменено' } }] } }));
check('access: viewer cannot edit or replace all trips', denied(() => editTrip(seedTrip.id)) && denied(() => sandbox.apiSaveState(small)));
activeEmail = 'anna@example.com';
access({ kind: 'set', email: 'boris@example.com', role: 'editor' });
activeEmail = 'boris@example.com';
check('access: editor cannot alter a private trip', denied(() => editTrip('secret')) && JSON.parse(editTrip(seedTrip.id)).ok);
activeEmail = 'anna@example.com';
access({ kind: 'set', email: 'boris@example.com', role: 'remove' });
activeEmail = 'boris@example.com';
check('access: revocation blocks reads and writes', load().state.trips.length === 0 && denied(() => editTrip(seedTrip.id)));

cacheStore.clear();
