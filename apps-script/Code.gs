/**
 * Tripper — планировщик путешествий для Google Apps Script.
 *
 * Бэкенд намеренно маленький: всё состояние приложения (поездки, места,
 * расходы, сборы и брони) хранится одной JSON-строкой в Google Таблице,
 * разбитой на ячейки по 30 000 символов (лимит ячейки Google Sheets — 50 000).
 * Таблица создаётся автоматически при первом сохранении.
 */

var SPREADSHEET_NAME = 'Tripper — данные путешествий';
var SHEET_NAME = 'State';
var PROP_SPREADSHEET_ID = 'TRIPPER_SPREADSHEET_ID';
var STATE_KEY = 'default';
var STATE_HEADER = ['key', 'chunk', 'data', 'updatedAt'];
var CHUNK_SIZE = 30000;
var MAX_STATE_CHARS = 4 * 1024 * 1024;
// Google Sheets превращает строку, начинающуюся с "=", в формулу. Чтобы кусок JSON
// случайно не начался с "=", каждая ячейка хранится с префиксом, который снимается при чтении.
var CHUNK_PREFIX = '~';

/**
 * Точка входа веб-приложения.
 * Адрес с параметром ?diag=1 отдаёт простой текст с диагностикой вместо интерфейса —
 * это самый быстрый способ понять, что не так, если вместо приложения показывается
 * безликая страница ошибки Google.
 */
function doGet(e) {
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
      'Скопируйте содержимое одноимённых файлов из папки apps-script.</p>' +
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
 * Возвращает сохранённое состояние и служебные данные для интерфейса.
 * Результат — JSON-строка, чтобы не зависеть от правил сериализации
 * google.script.run для вложенных объектов.
 */
function apiLoadState() {
  return withStateLock_(function () {
    var sheet = getStateSheet_();
    var result = { state: null, meta: getMeta_(sheet) };
    if (sheet) {
      var count = sheet.getLastRow();
      var rows = count ? sheet.getRange(1, 1, count, 4).getValues() : [];
      try {
        result.state = stateFromRows_(rows);
      } catch (err) {
        result.error = 'Сохранённые данные повреждены и не могут быть прочитаны.';
      }
    }
    return JSON.stringify(result);
  });
}

/**
 * Сохраняет состояние, переданное из интерфейса как JSON-строка.
 */
function apiSaveState(json) {
  if (typeof json !== 'string') {
    throw new Error('Ожидается JSON-строка состояния.');
  }
  if (json.length > MAX_STATE_CHARS) {
    throw new Error('Слишком большой объём данных для сохранения.');
  }

  // Проверяем, что строка — корректное состояние Tripper, до записи в таблицу.
  parseState_(json);
  var updatedAt = new Date().toISOString();
  var rows = [STATE_HEADER];
  for (var offset = 0; offset < json.length;) {
    var end = Math.min(offset + CHUNK_SIZE, json.length);
    // Не разделяем суррогатную пару UTF-16 между двумя ячейками.
    if (end < json.length && /[\uD800-\uDBFF]/.test(json.charAt(end - 1))) end--;
    rows.push([STATE_KEY, rows.length - 1, CHUNK_PREFIX + json.slice(offset, end), updatedAt]);
    offset = end;
  }
  var chunks = rows.length - 1;
  withStateLock_(function () { writeStateRows_(getStateSheet_(), rows); });
  return JSON.stringify({ ok: true, chunks: chunks, bytes: json.length, updatedAt: updatedAt });
}

/**
 * Необязательная ручная проверка из редактора Apps Script: создаёт таблицу
 * и возвращает её URL. Можно запустить после первой авторизации.
 */
function getSpreadsheetUrl() {
  return withStateLock_(function () {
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
