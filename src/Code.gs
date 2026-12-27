/**
 * Tripper — планировщик путешествий для Google Apps Script.
 *
 * Бэкенд хранит состояние приложения (поездки, места, расходы, сборы, брони и заметки)
 * одной JSON-строкой на листе State, разбитой на ячейки по 30 000 символов (лимит ячейки
 * Google Sheets — 50 000). Для совместного редактирования ведётся журнал операций и
 * счётчик ревизий на листе Sync (создаётся при первой совместной записи), а оперативный
 * номер ревизии и список участников онлайн кэшируются в CacheService.
 */

var SPREADSHEET_NAME = 'Tripper — данные путешествий';
var SHEET_NAME = 'State';
var SYNC_SHEET_NAME = 'Sync';
var PROP_SPREADSHEET_ID = 'TRIPPER_SPREADSHEET_ID';
var STATE_KEY = 'default';
var STATE_HEADER = ['key', 'chunk', 'data', 'updatedAt'];
var SYNC_HEADER = ['kind', 'rev', 'data', 'updatedAt'];
var CHUNK_SIZE = 30000;
var MAX_STATE_CHARS = 4 * 1024 * 1024;
// Google Sheets превращает строку, начинающуюся с "=", в формулу. Чтобы кусок JSON
// случайно не начался с "=", каждая ячейка хранится с префиксом, который снимается при чтении.
var CHUNK_PREFIX = '~';
var MAX_SYNC_OPS = 250;
var LOAD_OPS_LIMIT = 50;
var CACHE_REV_KEY = 'TRIPPER_REV_V1';
var CACHE_REV_TTL = 21600;
var CACHE_PRESENCE_KEY = 'TRIPPER_PRESENCE_V2';
var CACHE_PRESENCE_TTL = 300;
var PRESENCE_TTL_MS = 45000;
var ALLOWED_TABS = { home: 1, itinerary: 1, map: 1, budget: 1, packing: 1, bookings: 1, notes: 1, access: 1 };
var ALLOWED_PATCH_FIELDS = {
  'trip.update': { name: 1, destination: 1, start: 1, end: 1, currency: 1, budget: 1, color: 1, emoji: 1, center: 1 },
  'place.update': { name: 1, address: 1, category: 1, day: 1, time: 1, lat: 1, lng: 1, cost: 1, currency: 1, url: 1, notes: 1, order: 1 },
  'expense.update': { name: 1, category: 1, amount: 1, currency: 1, date: 1, paidBy: 1, split: 1, note: 1 },
  'booking.update': { type: 1, title: 1, start: 1, end: 1, address: 1, lat: 1, lng: 1, confirmation: 1, url: 1, cost: 1, currency: 1, notes: 1 }
};

/**
 * Точка входа веб-приложения.
 * Адрес с параметром ?diag=1 отдаёт простой текст с диагностикой вместо интерфейса —
 * это самый быстрый способ понять, что не так, если вместо приложения показывается
 * безликая страница ошибки Google.
 */
function doGet(e) {
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  requireGoogleUser_();
  if (e && e.parameter && e.parameter.diag === '1') {
    return diagnostics_();
  }

  var output;
  try {
    output = renderIndex_();
  } catch (err) {
    return HtmlService.createHtmlOutput(
      '<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Tripper — ошибка</title></head>' +
      '<body style="font-family:Arial,sans-serif;max-width:640px;margin:40px auto;padding:0 20px;line-height:1.5;color:#212529">' +
      '<h2 style="color:#e23e57">Tripper: не удалось открыть интерфейс</h2>' +
      '<p>Проверьте шаблон <b>Index</b> и все HTML-файлы, которые он подключает.</p>' +
      '<p>В редакторе Apps Script создайте отсутствующие файлы через «+» → «HTML». ' +
      'Скопируйте содержимое одноимённых файлов из папки src.</p>' +
      '<p>Технические детали:</p>' +
      '<pre style="background:#f3f4f5;padding:12px;border-radius:8px;white-space:pre-wrap">' +
      escapeHtml_(String(err && err.message ? err.message : err)) + '</pre>' +
      '</body></html>'
    ).setTitle('Tripper — ошибка');
  }

  // addMetaTag принимает только «viewport»: любой другой тег (например, theme-color)
  // бросает «Указанный метатег не поддерживается в этом контексте», и doGet падает целиком.
  return output
    .setTitle('Tripper — планировщик путешествий')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// Подключаем только файлы проекта, перечисленные в Index. Данные поездок загружаются отдельно.
function renderIndex_() {
  return HtmlService.createTemplateFromFile('Index').evaluate();
}

function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/**
 * Диагностика для адреса ?diag=1: по шагам проверяет то, что обычно ломается
 * (файл интерфейса, доступ к таблице, чтение сохранённого состояния).
 */
function diagnostics_() {
  var lines = [
    'Tripper — диагностика · ' + new Date().toISOString(),
    'Адрес веб-приложения: ' + safe_(function () {
      return ScriptApp.getService().getUrl() || 'не задан (нет развёрнутого веб-приложения)';
    }),
    'Файл Index.html: ' + safe_(function () {
      renderIndex_();
      return 'найден';
    }),
    'Таблица данных: ' + safe_(function () {
      if (workspaceEnabled_()) return 'отдельная для каждой поездки';
      var sheet = getStateSheet_();
      return sheet ? 'создана — ' + sheet.getParent().getUrl() : 'ещё не создана (появится при первом открытии)';
    }),
    'Чтение состояния: ' + safe_(function () {
      var raw = apiLoadState();
      var parsed = JSON.parse(raw);
      if (parsed.error) { throw new Error(parsed.error); }
      if (!parsed.state) { return 'ок, данных пока нет'; }
      return Array.isArray(parsed.state.trips)
        ? 'ок, поездок: ' + parsed.state.trips.length
        : 'данные повреждены: нет списка поездок';
    })
  ];
  return ContentService.createTextOutput(lines.join('\n')).setMimeType(ContentService.MimeType.TEXT);
}

function safe_(fn) {
  try {
    return String(fn());
  } catch (err) {
    return 'ОШИБКА — ' + String(err && err.message ? err.message : err);
  }
}

function escapeHtml_(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function withStateLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function parseState_(json) {
  var state = JSON.parse(json);
  if (!state || !Array.isArray(state.trips) || !state.trips.every(function (t) {
    return t && typeof t === 'object' && !Array.isArray(t);
  })) {
    throw new Error('Состояние должно быть объектом со списком поездок (trips).');
  }
  return state;
}

function stateFromRows_(rows) {
  var header = rows.shift();
  if (!header || !STATE_HEADER.every(function (name, i) { return header[i] === name; })) {
    throw new Error('Отсутствует заголовок листа State.');
  }
  // При ручной инициализации через getSpreadsheetUrl создаётся только заголовок.
  if (!rows.length) return null;

  // Совсем пустые строки — не данные: так выглядит стёртый хвост прежнего, более длинного документа.
  rows = rows.filter(function (row) {
    return row.some(function (cell) { return cell !== '' && cell != null; });
  });
  if (!rows.length) return null;

  rows.sort(function (a, b) { return a[1] - b[1]; });
  // Старый формат без префикса определяем по началу JSON. Внутри текста «~» может быть значимым.
  var prefixed = String(rows[0][2]).charAt(0) === CHUNK_PREFIX;
  var json = rows.map(function (row, i) {
    var data = row[2];
    if (row[0] !== STATE_KEY || String(row[1]) !== String(i) || typeof data !== 'string' ||
        !data || (prefixed && (data.charAt(0) !== CHUNK_PREFIX || data.length === 1))) {
      throw new Error('Некорректный фрагмент состояния.');
    }
    return prefixed ? data.slice(1) : data;
  }).join('');
  return parseState_(json);
}

/**
 * Возвращает сохранённое состояние, ревизию, недавние операции, онлайн-участников
 * и служебные данные для интерфейса.
 * Результат — JSON-строка, чтобы не зависеть от правил сериализации
 * google.script.run для вложенных объектов.
 */
function apiLoadState(optJson) {
  var user = requireGoogleUser_();
  var req = parseOptionalJson_(optJson);
  if ((req && req.workspace) || workspaceEnabled_()) {
    return withStateLock_(function () {
      return JSON.stringify(loadWorkspace_(user, req || {}));
    });
  }
  if (req && req.presence) touchPresence_(req.presence, user);

  return withStateLock_(function () {
    var sheet = getStateSheet_();
    var result = {
      state: null,
      rev: 0,
      ops: [],
      meta: getMeta_(sheet),
      presence: readPresence_(),
      user: user,
      access: resolveAccess_(req)
    };
    if (sheet) {
      var count = sheet.getLastRow();
      var rows = count ? sheet.getRange(1, 1, count, 4).getValues() : [];
      try {
        result.state = stateFromRows_(rows);
      } catch (err) {
        result.error = 'Сохранённые данные повреждены и не могут быть прочитаны.';
      }
      var ss = sheet.getParent();
      var syncLog = readSyncLog_(ss);
      result.rev = syncLog.rev;
      result.ops = syncLog.ops.slice(-LOAD_OPS_LIMIT);
      if (getCachedRev_() === null && syncLog.rev > 0) {
        setCachedRev_(syncLog.rev);
      }
    }
    return JSON.stringify(result);
  });
}

/**
 * Лёгкий опрос изменений для совместного редактирования.
 * Если кэшированная ревизия не ушла вперёд относительно baseRev, Google Sheets
 * и LockService вообще не задействуются.
 */
function apiPoll(optJson) {
  var user = requireGoogleUser_();
  var req = parseOptionalJson_(optJson) || {};
  if (workspaceEnabled_()) {
    return withStateLock_(function () { return JSON.stringify(loadWorkspace_(user, req)); });
  }
  if (req.presence) touchPresence_(req.presence, user);
  var presenceList = readPresence_();
  var baseRev = Math.max(0, Number(req.baseRev) || 0);
  var cachedRev = getCachedRev_();

  if (cachedRev !== null && baseRev >= cachedRev) {
    return JSON.stringify({
      ok: true,
      changed: false,
      rev: cachedRev,
      remoteOps: [],
      presence: presenceList
    });
  }

  return withStateLock_(function () {
    var sheet = getStateSheet_();
    if (!sheet) {
      setCachedRev_(0);
      return JSON.stringify({
        ok: true,
        changed: false,
        rev: 0,
        remoteOps: [],
        presence: readPresence_()
      });
    }
    var ss = sheet.getParent();
    var syncLog = readSyncLog_(ss);
    setCachedRev_(syncLog.rev);
    return JSON.stringify(buildSyncDiff_(sheet, syncLog, baseRev, presenceList));
  });
}

/**
 * Сохраняет состояние или применяет пакет совместных операций.
 * - Без поля `_sync`: классическая полная запись (обратная совместимость и импорт).
 * - С полем `_sync`: применяет операции поверх актуального состояния на сервере
 *   под LockService, не перезатирая чужие изменения, и возвращает пропущенные операции.
 */
function apiSaveState(json) {
  var user = requireGoogleUser_();
  if (typeof json !== 'string') {
    throw new Error('Ожидается JSON-строка состояния.');
  }
  if (json.length > MAX_STATE_CHARS) {
    throw new Error('Слишком большой объём данных для сохранения.');
  }

  var payload = parseState_(json);
  var sync = payload._sync && typeof payload._sync === 'object' && !Array.isArray(payload._sync)
    ? payload._sync
    : null;

  if (workspaceEnabled_()) {
    return withStateLock_(function () { return JSON.stringify(saveWorkspace_(user, sync)); });
  }
  checkWriteAccess_(sync);

  if (sync && Array.isArray(sync.ops)) {
    return applySyncRequest_(sync, user);
  }

  // Классическая полная запись состояния (без _sync).
  var updatedAt = new Date().toISOString();
  var rows = encodeStateRows_(payload, updatedAt);
  var chunks = rows.length - 1;
  var result = withStateLock_(function () {
    if (workspaceEnabled_()) throw new Error('Обновите вкладку Tripper перед сохранением.');
    var sheet = getStateSheet_();
    var ss = sheet ? sheet.getParent() : null;
    var hasSyncSheet = !!getSyncSheet_(ss);
    var nextRev = 0;
    if (hasSyncSheet) {
      nextRev = readSyncLog_(ss).rev + 1;
    } else {
      var cached = getCachedRev_();
      if (cached !== null) nextRev = cached + 1;
    }
    writeStateRows_(sheet, rows);
    if (hasSyncSheet) {
      writeSyncLog_(ss, nextRev, [], updatedAt);
    }
    if (nextRev > 0 || cachedRevExists_()) {
      setCachedRev_(nextRev);
    }
    return { ok: true, chunks: chunks, bytes: json.length, updatedAt: updatedAt, rev: nextRev };
  });
  return JSON.stringify(result);
}

function applySyncRequest_(sync, user) {
  if (sync.presence) touchPresence_(sync.presence, user);
  var baseRev = Math.max(0, Number(sync.baseRev) || 0);
  var incomingOps = sync.ops.filter(isValidOp_);

  return withStateLock_(function () {
    if (workspaceEnabled_()) throw new Error('Обновите вкладку Tripper перед сохранением.');
    var sheet = getStateSheet_();
    var ss = sheet ? sheet.getParent() : null;
    var currentState = null;
    if (sheet) {
      var count = sheet.getLastRow();
      var rawRows = count ? sheet.getRange(1, 1, count, 4).getValues() : [];
      currentState = stateFromRows_(rawRows);
    }
    var syncLog = ss ? readSyncLog_(ss) : { rev: 0, ops: [] };
    var prevRev = syncLog.rev;
    var serverState = currentState || { version: 1, trips: [] };
    var seenIds = {};
    syncLog.ops.forEach(function (o) { seenIds[o.opId] = true; });

    var appliedIds = [];
    var conflicts = [];
    var mutated = false;
    var forceSnapshot = false;
    var nowIso = new Date().toISOString();

    incomingOps.forEach(function (op) {
      if (!op.opId || seenIds[op.opId]) {
        if (op.opId) appliedIds.push(op.opId);
        return;
      }
      var outcome = applyOperation_(serverState, op);
      if (outcome.conflict) {
        conflicts.push(outcome.conflict);
      }
      if (outcome.mutated) {
        mutated = true;
      }
      if (outcome.forceSnapshot) {
        forceSnapshot = true;
      }
      if (outcome.record) {
        syncLog.rev += 1;
        var storedOp = {
          rev: syncLog.rev,
          opId: op.opId,
          kind: op.kind,
          tripId: op.tripId || null,
          targetId: op.targetId || null,
          actor: sanitizeActor_(op.actor),
          summary: typeof op.summary === 'string' ? op.summary.slice(0, 180) : '',
          at: nowIso,
          op: op
        };
        syncLog.ops.push(storedOp);
        seenIds[op.opId] = true;
      }
      appliedIds.push(op.opId);
    });

    var updatedAt = nowIso;
    var chunks = 0;
    var bytes = 0;
    if (mutated || !sheet) {
      var cleanState = { version: 1, trips: serverState.trips };
      var cleanJson = JSON.stringify(cleanState);
      if (cleanJson.length > MAX_STATE_CHARS) {
        throw new Error('Слишком большой объём данных для сохранения.');
      }
      var rows = encodeStateRows_(cleanState, updatedAt);
      chunks = rows.length - 1;
      bytes = cleanJson.length;
      writeStateRows_(sheet, rows);
      ss = sheet ? sheet.getParent() : ss;
      if (!ss) {
        ss = getStateSheet_().getParent();
      }
      writeSyncLog_(ss, syncLog.rev, syncLog.ops, updatedAt);
    }

    setCachedRev_(syncLog.rev);

    var remoteOps = syncLog.ops.filter(function (o) { return o.rev > baseRev; });
    var hasGap = baseRev < prevRev && (
      remoteOps.length === 0 || remoteOps[0].rev > baseRev + 1
    );
    var fullState = (hasGap || forceSnapshot) ? { version: 1, trips: serverState.trips } : null;

    return JSON.stringify({
      ok: true,
      rev: syncLog.rev,
      chunks: chunks,
      bytes: bytes,
      updatedAt: updatedAt,
      appliedIds: appliedIds,
      remoteOps: remoteOps,
      fullState: fullState,
      presence: readPresence_(),
      conflicts: conflicts
    });
  });
}

function buildSyncDiff_(sheet, syncLog, baseRev, presenceList) {
  if (baseRev >= syncLog.rev) {
    return {
      ok: true,
      changed: false,
      rev: syncLog.rev,
      remoteOps: [],
      presence: presenceList
    };
  }
  var remoteOps = syncLog.ops.filter(function (o) { return o.rev > baseRev; });
  var hasGap = remoteOps.length === 0 || remoteOps[0].rev > baseRev + 1;
  var fullState = null;
  if (hasGap) {
    var count = sheet.getLastRow();
    var rows = count ? sheet.getRange(1, 1, count, 4).getValues() : [];
    fullState = stateFromRows_(rows) || { version: 1, trips: [] };
  }
  return {
    ok: true,
    changed: true,
    rev: syncLog.rev,
    remoteOps: remoteOps,
    fullState: fullState,
    presence: presenceList
  };
}

/* ---------- Применение операций на сервере ---------- */

function resolveAccess_(req) {
  // Задел под ролевую модель: сейчас общий доступ по ссылке даёт права редактора.
  // В будущем здесь проверяется invite-токен / роль пользователя (owner / editor / viewer).
  return { role: 'editor', canEdit: true };
}

function checkWriteAccess_(req) {
  var access = resolveAccess_(req);
  if (!access.canEdit) {
    throw new Error('Недостаточно прав для редактирования.');
  }
}

function isValidOp_(op) {
  if (!op || typeof op !== 'object' || Array.isArray(op) || typeof op.kind !== 'string' || !op.kind) return false;
  if (op.tripId != null && !isSafeId_(op.tripId)) return false;
  if (op.placeId != null && !isSafeId_(op.placeId)) return false;
  if (op.expenseId != null && !isSafeId_(op.expenseId)) return false;
  if (op.checklistId != null && !isSafeId_(op.checklistId)) return false;
  if (op.itemId != null && !isSafeId_(op.itemId)) return false;
  if (op.bookingId != null && !isSafeId_(op.bookingId)) return false;
  if (op.noteId != null && !isSafeId_(op.noteId)) return false;
  if (op.targetId != null && !isSafeId_(op.targetId)) return false;
  return true;
}

function sanitizeActor_(actor) {
  if (!actor || typeof actor !== 'object') {
    return { id: 'anon', name: 'Участник', color: '#3f52e3', role: 'editor' };
  }
  var id = typeof actor.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(actor.id) ? actor.id : 'anon';
  var name = typeof actor.name === 'string' ? actor.name.trim().slice(0, 40) : '';
  var color = typeof actor.color === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(actor.color)
    ? actor.color
    : '#3f52e3';
  return { id: id, name: name || 'Участник', color: color, role: 'editor' };
}

function touchEntity_(obj, actor, at) {
  obj.updatedBy = actor;
  obj.updatedAt = at;
}

function touchTrip_(trip, actor, at) {
  trip.updatedBy = actor;
  trip.updatedAt = at;
}

function parseIsoDaySrv_(iso) {
  var m = String(iso || '').match(/^(\d{4,6})-(\d{2})-(\d{2})/);
  if (!m || !Number(m[1])) return null;
  var d = new Date(0);
  d.setUTCFullYear(+m[1], +m[2] - 1, +m[3]);
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
}

function dayCountSrv_(trip) {
  var start = parseIsoDaySrv_(trip.start);
  var end = parseIsoDaySrv_(trip.end || trip.start);
  if (!start) return 0;
  return end && end >= start ? Math.floor((end - start) / 86400000) + 1 : 1;
}

function clampDaySrv_(trip, day) {
  var days = Math.min(3660, dayCountSrv_(trip));
  return typeof day === 'number' && isFinite(day) && Math.floor(day) === day && day >= 0 && day < days ? day : null;
}

function placesForDaySrv_(trip, day) {
  var count = Math.min(3660, dayCountSrv_(trip));
  return (trip.places || []).filter(function (p) {
    if (day == null) return p.day == null || p.day < 0 || p.day >= count;
    return p.day === day;
  }).sort(function (a, b) {
    return (Number(a.order) || 0) - (Number(b.order) || 0);
  });
}

function assignOrdersSrv_(items) {
  for (var i = 0; i < items.length; i++) {
    items[i].order = i * 10;
  }
}

function movePlaceToEndSrv_(trip, p, day) {
  p.day = clampDaySrv_(trip, day);
  var items = placesForDaySrv_(trip, p.day).filter(function (x) { return x !== p; });
  items.push(p);
  assignOrdersSrv_(items);
}

function distKmSrv_(a, b) {
  var R = 6371, k = Math.PI / 180;
  var dLat = (b.lat - a.lat) * k, dLng = (b.lng - a.lng) * k;
  var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(a.lat * k) * Math.cos(b.lat * k) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(Math.min(1, s)));
}

function hasCoordsSrv_(p) {
  return p && p.lat != null && p.lng != null && isFinite(p.lat) && isFinite(p.lng);
}

function routeLengthSrv_(items) {
  var pts = items.filter(hasCoordsSrv_);
  var total = 0;
  for (var i = 1; i < pts.length; i++) total += distKmSrv_(pts[i - 1], pts[i]);
  return total;
}

function optimizeOrderSrv_(items) {
  var route = items.filter(hasCoordsSrv_);
  for (var i = 1; i < route.length; i++) {
    if (route[i].time) continue;
    var nearest = i, best = Infinity;
    for (var k = i; k < route.length && !route[k].time; k++) {
      var distance = distKmSrv_(route[i - 1], route[k]);
      if (distance < best) { best = distance; nearest = k; }
    }
    if (nearest !== i) route.splice(i, 0, route.splice(nearest, 1)[0]);
  }
  var improved = true, guard = 0;
  while (improved && guard < 50) {
    improved = false; guard++;
    for (var a = 1; a < route.length - 1; a++) {
      if (route[a].time) continue;
      for (var b = a + 1; b < route.length && !route[b].time; b++) {
        var before = distKmSrv_(route[a - 1], route[a]) + (b + 1 < route.length ? distKmSrv_(route[b], route[b + 1]) : 0);
        var after = distKmSrv_(route[a - 1], route[b]) + (b + 1 < route.length ? distKmSrv_(route[a], route[b + 1]) : 0);
        if (after < before - 1e-9) {
          var seg = route.slice(a, b + 1).reverse();
          route.splice.apply(route, [a, seg.length].concat(seg));
          improved = true;
        }
      }
    }
  }
  var index = 0;
  return items.map(function (p) { return hasCoordsSrv_(p) ? route[index++] : p; });
}

function sameFieldVal_(a, b) {
  if (a === b) return true;
  if ((a == null || a === '') && (b == null || b === '')) return true;
  return false;
}

function isSafeId_(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id) && !(id in Object.prototype);
}

function applyPatchWithConflict_(target, kind, tripId, targetId, op, conflicts) {
  var patch = op.patch && typeof op.patch === 'object' ? op.patch : {};
  var base = op.baseFields && typeof op.baseFields === 'object' ? op.baseFields : null;
  var allowed = Object.prototype.hasOwnProperty.call(ALLOWED_PATCH_FIELDS, kind) ? ALLOWED_PATCH_FIELDS[kind] : null;
  var force = !!op.force;
  var applied = false;
  var conflictedFields = null;

  Object.keys(patch).forEach(function (k) {
    if (!allowed || !Object.prototype.hasOwnProperty.call(allowed, k)) return;
    if (!force && base && Object.prototype.hasOwnProperty.call(base, k)) {
      var cur = target[k];
      if (!sameFieldVal_(cur, base[k]) && !sameFieldVal_(cur, patch[k])) {
        if (!conflictedFields) conflictedFields = {};
        conflictedFields[k] = { serverValue: cur === undefined ? null : cur, clientValue: patch[k] };
        return;
      }
    }
    target[k] = patch[k];
    applied = true;
  });

  if (conflictedFields) {
    conflicts.push({
      opId: op.opId,
      kind: kind,
      tripId: tripId,
      targetId: targetId,
      fields: conflictedFields,
      serverActor: target.updatedBy || null,
      clientPatch: patch
    });
  }
  return applied;
}

function findTrip_(state, tripId) {
  for (var i = 0; i < state.trips.length; i++) {
    if (state.trips[i] && state.trips[i].id === tripId) return state.trips[i];
  }
  return null;
}

function findById_(list, id) {
  if (!Array.isArray(list)) return null;
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].id === id) return list[i];
  }
  return null;
}

function applyOperation_(state, op) {
  var actor = sanitizeActor_(op.actor);
  var at = typeof op.at === 'string' && op.at ? op.at : new Date().toISOString();
  var kind = op.kind;
  var conflicts = [];

  if (kind === 'sample.seed') {
    if (state.trips.length > 0 || !op.trip || typeof op.trip !== 'object') {
      return { mutated: false, record: false, forceSnapshot: state.trips.length > 0 };
    }
    var seeded = op.trip;
    seeded.createdBy = actor;
    touchEntity_(seeded, actor, at);
    state.trips.push(seeded);
    return { mutated: true, record: true };
  }

  if (kind === 'state.replace') {
    if (!Array.isArray(op.trips)) return { mutated: false, record: false };
    state.trips = op.trips;
    return { mutated: true, record: true, forceSnapshot: true };
  }

  if (kind === 'trip.create' || kind === 'trip.duplicate') {
    if (!op.trip || typeof op.trip !== 'object' || !op.trip.id) return { mutated: false, record: false };
    if (findTrip_(state, op.trip.id)) return { mutated: false, record: false };
    var createdTrip = op.trip;
    createdTrip.createdBy = actor;
    touchEntity_(createdTrip, actor, at);
    state.trips.push(createdTrip);
    return { mutated: true, record: true };
  }

  if (kind === 'trip.delete') {
    var beforeLen = state.trips.length;
    state.trips = state.trips.filter(function (x) { return x && x.id !== op.tripId; });
    var removed = state.trips.length !== beforeLen;
    return { mutated: removed, record: removed };
  }

  var trip = findTrip_(state, op.tripId);
  if (!trip) return { mutated: false, record: false };

  if (kind === 'trip.update') {
    var prevDest = trip.destination;
    var prevDays = dayCountSrv_(trip);
    var changed = applyPatchWithConflict_(trip, kind, trip.id, trip.id, op, conflicts);
    if (trip.destination !== prevDest && !Object.prototype.hasOwnProperty.call(op.patch || {}, 'center')) {
      trip.center = null;
    }
    var newDays = dayCountSrv_(trip);
    if (newDays !== prevDays && Array.isArray(trip.places)) {
      var limit = Math.min(3660, newDays);
      trip.places.forEach(function (p) {
        if (p.day != null && p.day >= limit) p.day = null;
      });
    }
    if (changed) touchTrip_(trip, actor, at);
    return { mutated: changed, record: changed, conflict: conflicts[0] || null };
  }

  if (kind === 'trip.setCenter') {
    if (trip.center || !op.center || !hasCoordsSrv_(op.center)) return { mutated: false, record: false };
    trip.center = { lat: Number(op.center.lat), lng: Number(op.center.lng) };
    return { mutated: true, record: false };
  }

  if (kind === 'place.add') {
    if (!Array.isArray(trip.places)) trip.places = [];
    if (!op.place || !op.place.id || findById_(trip.places, op.place.id)) return { mutated: false, record: false };
    var pAdd = op.place;
    pAdd.createdBy = actor;
    touchEntity_(pAdd, actor, at);
    trip.places.push(pAdd);
    movePlaceToEndSrv_(trip, pAdd, op.day !== undefined ? op.day : pAdd.day);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'place.update') {
    var pUpd = findById_(trip.places, op.placeId);
    if (!pUpd) return { mutated: false, record: false };
    var prevDay = pUpd.day;
    var pChanged = applyPatchWithConflict_(pUpd, kind, trip.id, pUpd.id, op, conflicts);
    if (Object.prototype.hasOwnProperty.call(op.patch || {}, 'day') && pUpd.day !== prevDay) {
      movePlaceToEndSrv_(trip, pUpd, pUpd.day);
      pChanged = true;
    }
    if (pChanged) {
      touchEntity_(pUpd, actor, at);
      touchTrip_(trip, actor, at);
    }
    return { mutated: pChanged, record: pChanged, conflict: conflicts[0] || null };
  }

  if (kind === 'place.delete') {
    var pBefore = (trip.places || []).length;
    trip.places = (trip.places || []).filter(function (x) { return x.id !== op.placeId; });
    var pDel = trip.places.length !== pBefore;
    if (pDel) touchTrip_(trip, actor, at);
    return { mutated: pDel, record: pDel };
  }

  if (kind === 'place.moveDay') {
    var pMove = findById_(trip.places, op.placeId);
    if (!pMove) return { mutated: false, record: false };
    movePlaceToEndSrv_(trip, pMove, op.day);
    touchEntity_(pMove, actor, at);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'place.reorder') {
    var pDrag = findById_(trip.places, op.placeId);
    if (!pDrag) return { mutated: false, record: false };
    if (op.targetId && op.targetId !== pDrag.id) {
      var tgt = findById_(trip.places, op.targetId);
      if (!tgt) return { mutated: false, record: false };
      var day = clampDaySrv_(trip, tgt.day);
      var group = placesForDaySrv_(trip, day).filter(function (x) { return x !== pDrag; });
      var idx = group.indexOf(tgt);
      group.splice(op.before ? idx : idx + 1, 0, pDrag);
      assignOrdersSrv_(group);
      pDrag.day = day;
    } else {
      movePlaceToEndSrv_(trip, pDrag, op.day);
    }
    touchEntity_(pDrag, actor, at);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'day.optimize') {
    var optDay = clampDaySrv_(trip, op.day);
    if (optDay == null) return { mutated: false, record: false };
    var dayItems = placesForDaySrv_(trip, optDay);
    if (dayItems.filter(hasCoordsSrv_).length < 3) return { mutated: false, record: false };
    var beforeDist = routeLengthSrv_(dayItems);
    var optItems = optimizeOrderSrv_(dayItems);
    var afterDist = routeLengthSrv_(optItems);
    if (afterDist >= beforeDist - 1e-9) return { mutated: false, record: false };
    assignOrdersSrv_(optItems);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'expense.add') {
    if (!Array.isArray(trip.expenses)) trip.expenses = [];
    if (!op.expense || !op.expense.id || findById_(trip.expenses, op.expense.id)) return { mutated: false, record: false };
    op.expense.createdBy = actor;
    touchEntity_(op.expense, actor, at);
    trip.expenses.push(op.expense);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'expense.update') {
    var eUpd = findById_(trip.expenses, op.expenseId);
    if (!eUpd) return { mutated: false, record: false };
    var eChanged = applyPatchWithConflict_(eUpd, kind, trip.id, eUpd.id, op, conflicts);
    if (eChanged) {
      touchEntity_(eUpd, actor, at);
      touchTrip_(trip, actor, at);
    }
    return { mutated: eChanged, record: eChanged, conflict: conflicts[0] || null };
  }

  if (kind === 'expense.delete') {
    var eBefore = (trip.expenses || []).length;
    trip.expenses = (trip.expenses || []).filter(function (x) { return x.id !== op.expenseId; });
    var eDel = trip.expenses.length !== eBefore;
    if (eDel) touchTrip_(trip, actor, at);
    return { mutated: eDel, record: eDel };
  }

  if (kind === 'checklist.add') {
    if (!Array.isArray(trip.checklists)) trip.checklists = [];
    if (!op.checklist || !op.checklist.id || findById_(trip.checklists, op.checklist.id)) return { mutated: false, record: false };
    op.checklist.createdBy = actor;
    touchEntity_(op.checklist, actor, at);
    trip.checklists.push(op.checklist);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'checklist.rename') {
    var clRen = findById_(trip.checklists, op.checklistId);
    if (!clRen) return { mutated: false, record: false };
    if (!op.force && op.baseName !== undefined && clRen.name !== op.baseName && clRen.name !== op.name) {
      return {
        mutated: false,
        record: false,
        conflict: {
          opId: op.opId,
          kind: kind,
          tripId: trip.id,
          targetId: clRen.id,
          fields: { name: { serverValue: clRen.name, clientValue: op.name } },
          serverActor: clRen.updatedBy || null
        }
      };
    }
    clRen.name = String(op.name || '').trim() || clRen.name;
    touchEntity_(clRen, actor, at);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'checklist.delete') {
    var clBefore = (trip.checklists || []).length;
    trip.checklists = (trip.checklists || []).filter(function (x) { return x.id !== op.checklistId; });
    var clDel = trip.checklists.length !== clBefore;
    if (clDel) touchTrip_(trip, actor, at);
    return { mutated: clDel, record: clDel };
  }

  if (kind === 'checklist.applyTemplate') {
    if (!Array.isArray(trip.checklists)) trip.checklists = [];
    if (!op.template || !op.template.name || !Array.isArray(op.template.items)) return { mutated: false, record: false };
    var clTpl = null;
    for (var ti = 0; ti < trip.checklists.length; ti++) {
      if (trip.checklists[ti].name === op.template.name) { clTpl = trip.checklists[ti]; break; }
    }
    if (!clTpl) {
      var newClId = isSafeId_(op.checklistId) ? op.checklistId : ('cl_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6));
      clTpl = { id: newClId, name: op.template.name, items: [], createdBy: actor };
      touchEntity_(clTpl, actor, at);
      trip.checklists.push(clTpl);
    }
    if (!Array.isArray(clTpl.items)) clTpl.items = [];
    var addedAny = false;
    op.template.items.forEach(function (entry, idx) {
      var text = String(entry && entry.text || '').trim();
      if (!text) return;
      var exists = clTpl.items.some(function (it) { return String(it.text || '').toLowerCase() === text.toLowerCase(); });
      if (exists) return;
      var rawItemId = (op.itemIds && op.itemIds[idx]) ? op.itemIds[idx] : '';
      var itemId = isSafeId_(rawItemId) ? rawItemId : ('it_' + Date.now().toString(36) + '_' + idx + '_' + Math.random().toString(36).slice(2, 5));
      clTpl.items.push({ id: itemId, text: text, done: false, qty: 1, createdBy: actor, updatedBy: actor, updatedAt: at });
      addedAny = true;
    });
    if (addedAny) {
      touchEntity_(clTpl, actor, at);
      touchTrip_(trip, actor, at);
    }
    return { mutated: addedAny, record: addedAny };
  }

  if (kind === 'item.add') {
    var clAdd = findById_(trip.checklists, op.checklistId);
    if (!clAdd) return { mutated: false, record: false };
    if (!Array.isArray(clAdd.items)) clAdd.items = [];
    if (!op.item || !op.item.id || findById_(clAdd.items, op.item.id)) return { mutated: false, record: false };
    op.item.createdBy = actor;
    touchEntity_(op.item, actor, at);
    clAdd.items.push(op.item);
    touchEntity_(clAdd, actor, at);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'item.toggle') {
    var clTog = findById_(trip.checklists, op.checklistId);
    var itTog = clTog && findById_(clTog.items, op.itemId);
    if (!itTog) return { mutated: false, record: false };
    itTog.done = !!op.done;
    touchEntity_(itTog, actor, at);
    touchEntity_(clTog, actor, at);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'item.qty') {
    var clQty = findById_(trip.checklists, op.checklistId);
    var itQty = clQty && findById_(clQty.items, op.itemId);
    if (!itQty) return { mutated: false, record: false };
    var q = Math.min(Math.max(Math.round(Number(op.qty) || 1), 1), 99);
    itQty.qty = q;
    touchEntity_(itQty, actor, at);
    touchEntity_(clQty, actor, at);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'item.delete') {
    var clDelIt = findById_(trip.checklists, op.checklistId);
    if (!clDelIt) return { mutated: false, record: false };
    var iBefore = (clDelIt.items || []).length;
    clDelIt.items = (clDelIt.items || []).filter(function (x) { return x.id !== op.itemId; });
    var iDel = clDelIt.items.length !== iBefore;
    if (iDel) {
      touchEntity_(clDelIt, actor, at);
      touchTrip_(trip, actor, at);
    }
    return { mutated: iDel, record: iDel };
  }

  if (kind === 'booking.add') {
    if (!Array.isArray(trip.bookings)) trip.bookings = [];
    if (!op.booking || !op.booking.id || findById_(trip.bookings, op.booking.id)) return { mutated: false, record: false };
    op.booking.createdBy = actor;
    touchEntity_(op.booking, actor, at);
    trip.bookings.push(op.booking);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'booking.update') {
    var bUpd = findById_(trip.bookings, op.bookingId);
    if (!bUpd) return { mutated: false, record: false };
    var bChanged = applyPatchWithConflict_(bUpd, kind, trip.id, bUpd.id, op, conflicts);
    if (bChanged) {
      touchEntity_(bUpd, actor, at);
      touchTrip_(trip, actor, at);
    }
    return { mutated: bChanged, record: bChanged, conflict: conflicts[0] || null };
  }

  if (kind === 'booking.delete') {
    var bBefore = (trip.bookings || []).length;
    trip.bookings = (trip.bookings || []).filter(function (x) { return x.id !== op.bookingId; });
    var bDel = trip.bookings.length !== bBefore;
    if (bDel) touchTrip_(trip, actor, at);
    return { mutated: bDel, record: bDel };
  }

  if (kind === 'note.add') {
    if (!Array.isArray(trip.notes)) trip.notes = [];
    if (!op.note || !op.note.id || findById_(trip.notes, op.note.id)) return { mutated: false, record: false };
    op.note.createdBy = actor;
    touchEntity_(op.note, actor, at);
    trip.notes.push(op.note);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'note.update') {
    var nUpd = findById_(trip.notes, op.noteId);
    if (!nUpd) return { mutated: false, record: false };
    var field = op.field === 'title' ? 'title' : op.field === 'text' ? 'text' : null;
    if (!field) return { mutated: false, record: false };
    var nextVal = String(op.value == null ? '' : op.value);
    if (!op.force && op.baseValue !== undefined && nUpd[field] !== op.baseValue && nUpd[field] !== nextVal) {
      return {
        mutated: false,
        record: false,
        conflict: {
          opId: op.opId,
          kind: kind,
          tripId: trip.id,
          targetId: nUpd.id,
          field: field,
          serverValue: nUpd[field],
          serverActor: nUpd.updatedBy || null,
          clientValue: nextVal,
          baseValue: op.baseValue
        }
      };
    }
    nUpd[field] = nextVal;
    touchEntity_(nUpd, actor, at);
    touchTrip_(trip, actor, at);
    return { mutated: true, record: true };
  }

  if (kind === 'note.delete') {
    var nBefore = (trip.notes || []).length;
    trip.notes = (trip.notes || []).filter(function (x) { return x.id !== op.noteId; });
    var nDel = trip.notes.length !== nBefore;
    if (nDel) touchTrip_(trip, actor, at);
    return { mutated: nDel, record: nDel };
  }

  return { mutated: false, record: false };
}

/* ---------- Хранилище: таблицы, Sync-лист, кэш и присутствие ---------- */

/**
 * Необязательная ручная проверка из редактора Apps Script: создаёт таблицу
 * и возвращает её URL. Можно запустить после первой авторизации.
 */
function getSpreadsheetUrl() {
  requireGoogleUser_();
  return withStateLock_(function () {
    if (workspaceEnabled_()) throw new Error('Откройте таблицу нужной поездки во вкладке «Доступы».');
    var sheet = getStateSheet_() || writeStateRows_(null, [STATE_HEADER]);
    return sheet.getParent().getUrl();
  });
}

function getMeta_(sheet) {
  var serviceUrl = '';
  try {
    // Пусто, пока приложение не развёрнуто как веб-приложение.
    serviceUrl = ScriptApp.getService().getUrl() || '';
  } catch (err) {
    serviceUrl = '';
  }
  return {
    storage: sheet ? 'google-sheets' : 'not-initialized',
    sheetUrl: sheet ? sheet.getParent().getUrl() : '',
    serviceUrl: serviceUrl
  };
}

// Отсутствие привязки означает первый запуск. Ошибка доступа не должна сменить привязку.
function getStateSheet_() {
  var id = PropertiesService.getScriptProperties().getProperty(PROP_SPREADSHEET_ID);
  if (!id) return null;
  var spreadsheet = SpreadsheetApp.openById(id);
  if (!spreadsheet) throw new Error('Не удалось открыть таблицу данных Tripper.');
  var sheet = spreadsheet.getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error('В таблице данных Tripper не найден лист State.');
  return sheet;
}

function encodeStateRows_(stateObj, updatedAt) {
  var json = JSON.stringify(stateObj);
  var rows = [STATE_HEADER];
  for (var offset = 0; offset < json.length;) {
    var end = Math.min(offset + CHUNK_SIZE, json.length);
    // Не разделяем суррогатную пару UTF-16 между двумя ячейками.
    if (end < json.length && /[\uD800-\uDBFF]/.test(json.charAt(end - 1))) end--;
    rows.push([STATE_KEY, rows.length - 1, CHUNK_PREFIX + json.slice(offset, end), updatedAt]);
    offset = end;
  }
  return rows;
}

function writeStateRows_(sheet, rows) {
  var isNew = !sheet;
  if (isNew) {
    sheet = SpreadsheetApp.create(SPREADSHEET_NAME).getSheets()[0];
    sheet.setName(SHEET_NAME);
  } else {
    // Стираем хвост прежнего документа в той же операции, что и запись нового.
    var count = sheet.getLastRow();
    while (rows.length < count) rows.push(['', '', '', '']);
  }
  sheet.getRange(1, 1, rows.length, 4).setValues(rows);
  SpreadsheetApp.flush();
  if (isNew) {
    PropertiesService.getScriptProperties().setProperty(PROP_SPREADSHEET_ID, sheet.getParent().getId());
  }
  return sheet;
}

function getSyncSheet_(ss) {
  return ss && typeof ss.getSheetByName === 'function' ? ss.getSheetByName(SYNC_SHEET_NAME) : null;
}

function readSyncLog_(ss) {
  var syncSheet = getSyncSheet_(ss);
  if (!syncSheet) return { rev: 0, ops: [] };
  var count = syncSheet.getLastRow();
  if (!count) return { rev: 0, ops: [] };
  var rows = syncSheet.getRange(1, 1, count, 4).getValues();
  var header = rows.shift();
  if (!header || !SYNC_HEADER.every(function (name, i) { return header[i] === name; })) {
    return { rev: 0, ops: [] };
  }
  var rev = 0;
  var ops = [];
  rows.forEach(function (row) {
    if (!row || !row[0]) return;
    var raw = typeof row[2] === 'string' ? row[2] : '';
    if (!raw) return;
    var text = raw.charAt(0) === CHUNK_PREFIX ? raw.slice(1) : raw;
    try {
      var parsed = JSON.parse(text);
      if (row[0] === 'meta' && parsed && typeof parsed.rev === 'number') {
        if (parsed.rev > rev) rev = parsed.rev;
      } else if (row[0] === 'op' && parsed && parsed.opId) {
        ops.push(parsed);
        if (typeof parsed.rev === 'number' && parsed.rev > rev) rev = parsed.rev;
      }
    } catch (e) { /* пропускаем повреждённую строку журнала */ }
  });
  ops.sort(function (a, b) { return (a.rev || 0) - (b.rev || 0); });
  return { rev: rev, ops: ops };
}

function writeSyncLog_(ss, rev, ops, updatedAt) {
  var syncSheet = ss.getSheetByName(SYNC_SHEET_NAME);
  if (!syncSheet) {
    syncSheet = ss.insertSheet(SYNC_SHEET_NAME);
  }
  var kept = ops.slice(-MAX_SYNC_OPS);
  var rows = [SYNC_HEADER];
  rows.push(['meta', rev, CHUNK_PREFIX + JSON.stringify({ rev: rev, updatedAt: updatedAt }), updatedAt]);
  kept.forEach(function (item) {
    rows.push(['op', item.rev, CHUNK_PREFIX + JSON.stringify(item), item.at || updatedAt]);
  });
  var count = syncSheet.getLastRow();
  while (rows.length < count) rows.push(['', '', '', '']);
  syncSheet.getRange(1, 1, rows.length, 4).setValues(rows);
  SpreadsheetApp.flush();
  return syncSheet;
}

function parseOptionalJson_(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  try {
    var parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (e) {
    return null;
  }
}

function getScriptCache_() {
  try {
    return typeof CacheService !== 'undefined' && CacheService.getScriptCache
      ? CacheService.getScriptCache()
      : null;
  } catch (e) {
    return null;
  }
}

function cachedRevExists_() {
  return getCachedRev_() !== null;
}

function getCachedRev_() {
  var cache = getScriptCache_();
  if (!cache) return null;
  try {
    var raw = cache.get(CACHE_REV_KEY);
    if (raw == null || raw === '') return null;
    var n = Number(raw);
    return isFinite(n) && n >= 0 ? n : null;
  } catch (e) {
    return null;
  }
}

function setCachedRev_(rev) {
  var cache = getScriptCache_();
  if (!cache) return;
  try {
    cache.put(CACHE_REV_KEY, String(Math.max(0, Number(rev) || 0)), CACHE_REV_TTL);
  } catch (e) { /* кэш необязателен */ }
}

// Google выдаёт токен текущего пользователя на сервере. В браузер передаём только поля профиля.
function requireGoogleUser_() {
  var email = '';
  var profile = {};
  try {
    email = Session.getActiveUser().getEmail().trim().toLowerCase();
  } catch (e) { /* Адрес может быть доступен только в токене Google. */ }
  try {
    var token = ScriptApp.getIdentityToken();
    if (token) {
      var payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      while (payload.length % 4) payload += '=';
      var bytes = Utilities.base64Decode(payload);
      profile = JSON.parse(Utilities.newBlob(bytes).getDataAsString('UTF-8'));
    }
  } catch (e) { /* Для входа достаточно адреса из сессии Google. */ }

  var tokenEmail = String(profile.email || '').trim().toLowerCase();
  if (email && tokenEmail && email !== tokenEmail) {
    throw new Error('Аккаунты Google в сессии и профиле различаются. Откройте Tripper с одним аккаунтом.');
  }
  // В режиме USER_ACCESSING Google выдаёт токен посетителя приложения.
  if (!email && (profile.email_verified === true || profile.email_verified === 'true')) email = tokenEmail;
  if (!email) {
    throw new Error('Google не передал адрес электронной почты. Откройте Tripper через аккаунт Google и разрешите доступ к адресу.');
  }
  var id = /^[a-zA-Z0-9_-]{1,60}$/.test(profile.sub) ? 'g_' + profile.sub : '';
  if (!id) {
    // Временный ключ привязан к пользователю и проекту, адрес не попадает в идентификатор правок.
    id = 'u_' + Session.getTemporaryActiveUserKey().slice(0, 60);
  }
  return { id: id, name: String(profile.name || '').trim(), email: email };
}

function sanitizePresenceEntry_(raw, user) {
  if (!raw || typeof raw !== 'object') return null;
  var actor = sanitizeActor_({ id: user.id, name: user.name || user.email, color: raw.color });
  var tripId = typeof raw.tripId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(raw.tripId) ? raw.tripId : null;
  var tab = typeof raw.tab === 'string' && Object.prototype.hasOwnProperty.call(ALLOWED_TABS, raw.tab) ? raw.tab : 'home';
  return { id: user.id, name: user.name || user.email, email: user.email, color: actor.color, tripId: tripId, tab: tab, at: Date.now() };
}

function touchPresence_(raw, user) {
  var entry = sanitizePresenceEntry_(raw, user);
  var cache = getScriptCache_();
  if (!entry || !cache) return;
  try {
    var map = {};
    var existing = cache.get(CACHE_PRESENCE_KEY);
    if (existing) {
      try {
        var parsed = JSON.parse(existing);
        if (parsed && typeof parsed === 'object') map = parsed;
      } catch (e) { map = {}; }
    }
    var now = Date.now();
    Object.keys(map).forEach(function (k) {
      if (!map[k] || (now - Number(map[k].at || 0)) > PRESENCE_TTL_MS) delete map[k];
    });
    map[entry.id] = entry;
    cache.put(CACHE_PRESENCE_KEY, JSON.stringify(map), CACHE_PRESENCE_TTL);
  } catch (e) { /* кэш присутствия необязателен */ }
}

function readPresence_() {
  var cache = getScriptCache_();
  if (!cache) return [];
  try {
    var raw = cache.get(CACHE_PRESENCE_KEY);
    if (!raw) return [];
    var map = JSON.parse(raw);
    if (!map || typeof map !== 'object') return [];
    var now = Date.now();
    var list = [];
    Object.keys(map).forEach(function (k) {
      var item = map[k];
      if (item && (now - Number(item.at || 0)) <= PRESENCE_TTL_MS) {
        list.push({
          id: item.id,
          name: item.name,
          email: item.email,
          color: item.color,
          tripId: item.tripId || null,
          tab: item.tab || 'home',
          at: item.at
        });
      }
    });
    list.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    return list;
  } catch (e) {
    return [];
  }
}
