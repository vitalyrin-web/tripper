// В свойствах проекта хранятся только привязки и права. Данные и журнал каждой поездки — в её таблице.
var WORKSPACE_REV = 'TRIPPER_WORKSPACE_REV';
var TRIP_PREFIX = 'TRIPPER_TRIP_';
var STAGING_PREFIX = 'TRIPPER_STAGE_';
var REQUEST_PREFIX = 'TRIPPER_REQUEST_';

function workspaceEnabled_() {
  return PropertiesService.getScriptProperties().getProperty(WORKSPACE_REV) !== null;
}

function readTripState_(sheet) {
  return stateFromRows_(sheet.getRange(1, 1, sheet.getLastRow(), 4).getValues());
}

function createTripSheet_(trip, user, stageKey, history) {
  var props = PropertiesService.getScriptProperties();
  var staged = props.getProperty(stageKey);
  var ss = staged ? SpreadsheetApp.openById(staged) : SpreadsheetApp.create('Tripper — ' + String(trip.name || 'Поездка').slice(0, 100));
  if (!staged) props.setProperty(stageKey, ss.getId());
  var sheet = ss.getSheets()[0];
  sheet.setName(SHEET_NAME);
  var time = new Date().toISOString();
  writeStateRows_(sheet, encodeStateRows_({ version: 1, trips: [trip] }, time));
  if (history && history.length) writeSyncLog_(ss, history[history.length - 1].rev, history, time);
  var saved = readTripState_(sheet);
  if (!saved || saved.trips.length !== 1 || JSON.stringify(saved.trips[0]) !== JSON.stringify(trip)) {
    throw new Error('Проверка копии поездки не прошла. Исходная таблица сохранена.');
  }
  return { id: trip.id, sheetId: ss.getId(), owner: user.email, members: {},
    invite: Utilities.getUuid(), name: String(trip.name || 'Поездка').slice(0, 160) };
}

function migrateWorkspace_(user) {
  var props = PropertiesService.getScriptProperties();
  var source = getStateSheet_();
  var data = source && readTripState_(source);
  var trips = data ? data.trips : [];
  var log = source ? readSyncLog_(source.getParent()) : { rev: 0, ops: [] };
  if (source) {
    var owner = source.getParent().getOwner();
    if (!owner || owner.getEmail().toLowerCase() !== user.email) {
      throw new Error('Для переноса поездок сначала откройте Tripper из аккаунта владельца исходной таблицы.');
    }
  }
  var records = {};
  records[WORKSPACE_REV] = String(Math.max(1, log.rev + 1));
  if (source) records.TRIPPER_MIGRATED_COUNT = String(trips.length);
  trips.forEach(function (trip) {
    if (!isSafeId_(trip.id) || records[TRIP_PREFIX + trip.id]) {
      throw new Error('Нужны уникальные идентификаторы поездок. Исходная таблица сохранена.');
    }
    var history = log.ops.filter(function (item) {
      return item.tripId === trip.id && item.kind !== 'state.replace' && item.op && item.op.tripId === trip.id;
    });
    var record = createTripSheet_(trip, user, STAGING_PREFIX + trip.id, history);
    records[TRIP_PREFIX + trip.id] = JSON.stringify(record);
  });
  if (source && JSON.stringify(readTripState_(source)) !== JSON.stringify(data)) {
    throw new Error('Во время переноса изменились исходные данные. Обновите страницу для повторной проверки.');
  }
  // Публикуем индекс только после проверки всех копий. Старый файл остаётся резервной копией.
  props.setProperties(records);
  trips.forEach(function (trip) { props.deleteProperty(STAGING_PREFIX + trip.id); });
}

function workspaceIndex_() {
  var raw = PropertiesService.getScriptProperties().getProperties();
  var index = { rev: Number(raw[WORKSPACE_REV]), trips: Object.create(null), requests: [] };
  Object.keys(raw).forEach(function (key) {
    if (key.indexOf(TRIP_PREFIX) === 0) {
      var record = JSON.parse(raw[key]);
      index.trips[record.id] = record;
    } else if (key.indexOf(REQUEST_PREFIX) === 0) {
      index.requests.push(JSON.parse(raw[key]));
    }
  });
  return index;
}

function tripRole_(record, user) {
  if (!record || record.deleted) return '';
  if (record.owner === user.email) return 'owner';
  var member = record.members[user.email];
  return member ? member.role : '';
}

function openTripStorage_(record) {
  var ss = SpreadsheetApp.openById(record.sheetId);
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error('Таблица поездки недоступна.');
  var data = readTripState_(sheet);
  if (!data || data.trips.length !== 1 || data.trips[0].id !== record.id) {
    throw new Error('Данные поездки не соответствуют её таблице.');
  }
  return { sheet: sheet, state: data, log: readSyncLog_(ss) };
}

function visibleWorkspace_(index, user) {
  var access = Object.create(null);
  var requests = [];
  Object.keys(index.trips).forEach(function (id) {
    var record = index.trips[id];
    var role = tripRole_(record, user);
    if (!role) return;
    var members = [{ email: record.owner, role: 'owner' }];
    Object.keys(record.members).forEach(function (email) {
      members.push({ email: email, role: record.members[email].role, name: record.members[email].name });
    });
    access[id] = { role: role, members: members, sheetUrl: 'https://docs.google.com/spreadsheets/d/' + record.sheetId + '/edit' };
    if (role === 'owner') access[id].invite = record.invite;
  });
  index.requests.forEach(function (req) {
    if (access[req.tripId] && access[req.tripId].role === 'owner') requests.push(req);
  });
  return { access: access, requests: requests };
}

function findInvitation_(index, token) {
  if (!token || typeof token !== 'string') return null;
  return Object.values(index.trips).find(function (r) { return !r.deleted && r.invite === token; }) || null;
}

function loadWorkspace_(user, req) {
  if (!workspaceEnabled_()) migrateWorkspace_(user);
  var index = workspaceIndex_();
  var view = visibleWorkspace_(index, user);
  var ids = Object.keys(view.access);
  if (req.presence && (view.access[req.presence.tripId] || !req.presence.tripId)) touchPresence_(req.presence, user);
  var result = {
    ok: true, rev: index.rev, workspace: view, user: user, meta: getMeta_(null),
    presence: readPresence_().filter(function (entry) {
      return entry.id === user.id || (view.access[entry.tripId] && tripRole_(index.trips[entry.tripId], entry));
    })
  };
  if (req.invite) {
    var target = findInvitation_(index, req.invite);
    if (target && !view.access[target.id]) {
      result.workspace.invite = {
        id: target.id, name: target.name,
        pending: index.requests.some(function (r) { return r.tripId === target.id && r.email === user.email; })
      };
    }
  }
  if (req.baseRev === index.rev) return result;
  var trips = [];
  var ops = [];
  ids.forEach(function (id) {
    var storage = openTripStorage_(index.trips[id]);
    trips.push(storage.state.trips[0]);
    ops = ops.concat(storage.log.ops.slice(-LOAD_OPS_LIMIT));
  });
  ops.sort(function (a, b) { return a.rev - b.rev; });
  var data = { version: 1, trips: trips };
  if (req.baseRev == null) {
    result.state = !trips.length && index.rev === 1 && !req.invite && !PropertiesService.getScriptProperties().getProperty(PROP_SPREADSHEET_ID) ? null : data;
    result.ops = ops.slice(-LOAD_OPS_LIMIT);
  } else {
    result.fullState = data;
    result.remoteOps = ops.filter(function (op) { return op.rev > req.baseRev; });
  }
  return result;
}

function saveWorkspace_(user, sync) {
  if (!sync || !Array.isArray(sync.ops)) throw new Error('Обновите вкладку Tripper перед сохранением.');
  var props = PropertiesService.getScriptProperties();
  var index = workspaceIndex_();
  var previousRev = index.rev;
  var changes = {};
  var applied = [];
  var conflicts = [];
  var storage = Object.create(null);
  sync.ops.forEach(function (op) {
    if (!isValidOp_(op) || !isSafeId_(op.tripId) || !isSafeId_(op.opId)) throw new Error('Некорректная операция.');
    var id = op.tripId;
    var record = index.trips[id];
    var creating = op.kind === 'trip.create' || op.kind === 'trip.duplicate' || op.kind === 'sample.seed';
    if (creating) {
      if (!op.trip || op.trip.id !== id) throw new Error('Некорректный идентификатор поездки.');
      if (op.kind === 'sample.seed' && Object.keys(index.trips).length) {
        applied.push(op.opId);
        return;
      }
      if (!record) {
        record = createTripSheet_(op.trip, user, STAGING_PREFIX + id);
        index.trips[id] = record;
        changes[TRIP_PREFIX + id] = JSON.stringify(record);
        index.rev++;
      } else if (record.owner !== user.email || record.deleted) throw new Error('Поездка уже существует.');
      applied.push(op.opId);
      return;
    }
    var role = tripRole_(record, user);
    if (role !== 'owner' && role !== 'editor') throw new Error('Недостаточно прав для редактирования поездки.');
    if (op.kind === 'trip.delete') {
      if (role !== 'owner') throw new Error('Удалить поездку может только владелец.');
      var file = SpreadsheetApp.openById(record.sheetId);
      Object.keys(record.members).forEach(function (email) {
        if (record.members[email].role === 'editor') file.removeEditor(email);
        else file.removeViewer(email);
      });
      record.deleted = true;
      changes[TRIP_PREFIX + id] = JSON.stringify(record);
      index.rev++;
      applied.push(op.opId);
      return;
    }
    var item = storage[id] || (storage[id] = openTripStorage_(record));
    if (item.log.ops.some(function (entry) { return entry.opId === op.opId; })) {
      applied.push(op.opId);
      return;
    }
    op.actor = sanitizeActor_({ id: user.id, name: op.actor && op.actor.name || user.name, color: op.actor && op.actor.color });
    var outcome = applyOperation_(item.state, op);
    if (outcome.conflict) conflicts.push(outcome.conflict);
    if (outcome.record) {
      if (op.kind === 'trip.update') {
        record.name = String(item.state.trips[0].name || 'Поездка').slice(0, 160);
        changes[TRIP_PREFIX + id] = JSON.stringify(record);
      }
      index.rev++;
      item.changed = true;
      item.log.rev = index.rev;
      item.log.ops.push({ rev: index.rev, opId: op.opId, kind: op.kind, tripId: id, targetId: op.targetId || null,
        actor: op.actor, summary: String(op.summary || '').slice(0, 180), at: new Date().toISOString(), op: op });
    }
    applied.push(op.opId);
  });
  Object.keys(storage).forEach(function (id) {
    var item = storage[id];
    if (!item.changed) return;
    var time = new Date().toISOString();
    if (JSON.stringify(item.state).length > MAX_STATE_CHARS) throw new Error('Поездка слишком большая для сохранения.');
    writeStateRows_(item.sheet, encodeStateRows_(item.state, time));
    writeSyncLog_(item.sheet.getParent(), item.log.rev, item.log.ops, time);
  });
  changes[WORKSPACE_REV] = String(index.rev);
  props.setProperties(changes);
  Object.keys(changes).forEach(function (key) {
    if (key.indexOf(TRIP_PREFIX) === 0) props.deleteProperty(STAGING_PREFIX + key.slice(TRIP_PREFIX.length));
  });
  var result = loadWorkspace_(user, { baseRev: sync.baseRev, presence: sync.presence, invite: sync.invite });
  if (sync.baseRev === previousRev && sync.ops.every(function (op) { return op.kind !== 'sample.seed'; })) {
    delete result.fullState;
  }
  result.appliedIds = applied;
  result.conflicts = conflicts;
  return result;
}

function apiAccess(json) {
  var user = requireGoogleUser_();
  var action = parseOptionalJson_(json);
  if (!action || !isSafeId_(action.tripId)) throw new Error('Некорректная ссылка на поездку.');
  return withStateLock_(function () {
    var props = PropertiesService.getScriptProperties();
    var index = workspaceIndex_();
    var record = index.trips[action.tripId];
    if (!record || record.deleted) throw new Error('Поездка недоступна.');
    var requesting = action.kind === 'request';
    var email = requesting ? user.email : String(action.email || '').trim().toLowerCase();
    var key = REQUEST_PREFIX + record.id + ':' + email;
    var pending = props.getProperty(key);
    var role = action.role;
    if (requesting) {
      if (record.invite !== action.invite) throw new Error('Нужна ссылка на поездку от владельца.');
      if (tripRole_(record, user)) throw new Error('У вас уже есть доступ.');
      if (role !== 'viewer' && role !== 'editor') throw new Error('Выберите уровень доступа.');
      if (!pending) props.setProperty(key, JSON.stringify({ tripId: record.id, name: user.name, email: email, role: role }));
    } else {
      if (record.owner !== user.email || email === record.owner) throw new Error('Управлять доступом может только владелец.');
      if (!pending && !record.members[email]) throw new Error('Запрос уже обработан.');
      if (action.kind === 'deny') {
        if (!pending) throw new Error('Запрос уже обработан.');
      } else {
        if (action.kind !== 'set' || ['editor', 'viewer', 'remove'].indexOf(role) < 0) throw new Error('Некорректный уровень доступа.');
        var ss = SpreadsheetApp.openById(record.sheetId);
        var previous = record.members[email];
        if (previous && previous.role === 'editor' && role !== 'editor') ss.removeEditor(email);
        if (previous && previous.role === 'viewer' && role === 'remove') ss.removeViewer(email);
        if (role === 'remove') delete record.members[email];
        else {
          if (role === 'editor') ss.addEditor(email);
          else ss.addViewer(email);
          record.members[email] = { role: role, name: pending ? JSON.parse(pending).name : previous.name };
        }
        props.setProperty(TRIP_PREFIX + record.id, JSON.stringify(record));
      }
      props.deleteProperty(key);
    }
    props.setProperty(WORKSPACE_REV, String(index.rev + 1));
    return JSON.stringify(loadWorkspace_(user, { invite: requesting ? record.invite : '', baseRev: index.rev }));
  });
}
