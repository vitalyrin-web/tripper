// Shared driver for the QA scripts (tests/qa/*.mjs).
// Phone widths: set the viewport, then reload (the meta viewport applies at load), going wide → narrow.
// When content overflows, Chrome widens the layout viewport, so window.innerWidth grows with the
// content: compare documentElement.scrollWidth with the emulated width, never with innerWidth.
import { captureScreenshot, writeArtifact } from '../test-artifacts.mjs';
import { openPage, sleep } from './browser.mjs';
import { seedStorage } from '../stand.mjs';

export const BASE = process.env.QA_BASE || 'http://127.0.0.1:8765/Index.html';

let page = null;
let browser;
const results = [];

export async function open() {
  browser = await openPage();
  page = browser.page;
  return page;
}

export async function finish(suite) {
  try {
    writeArtifact(`results/${suite}.json`, JSON.stringify(results, null, 2));
  } finally {
    if (browser) await browser.close();
  }
  const failed = results.filter((r) => r.status === 'FAIL').length;
  if (failed) process.exitCode = 1;
  console.log(`\n${suite}: ${results.filter((r) => r.status === 'PASS').length} passed, ${failed} failed, ${results.filter((r) => r.status === 'INFO').length} info`);
  const problems = browser?.problems ?? [];
  console.log('console/runtime problems:', problems.length ? '\n  ' + problems.join('\n  ') : 'none');
  if (problems.length) process.exitCode = 1;
  return { failed, problems };
}

// Records one check. `expected` is what a user should see; `actual` is what was observed.
export function check(id, name, ok, expected, actual) {
  results.push({ id, name, status: ok ? 'PASS' : 'FAIL', expected: expected || '', actual: actual == null ? '' : String(actual) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${id}] ${name}${ok ? '' : `\n        ожидалось: ${expected}\n        фактически: ${actual}`}`);
  return ok;
}
export function info(id, name, actual) {
  results.push({ id, name, status: 'INFO', expected: '', actual: actual == null ? '' : String(actual) });
  console.log(`INFO  [${id}] ${name} — ${actual}`);
}
export function crash(id, name, e) {
  results.push({ id, name, status: 'FAIL', expected: 'no exception', actual: 'EXCEPTION ' + (e && e.message || e) });
  console.log(`FAIL  [${id}] ${name} — EXCEPTION ${e && e.stack || e}`);
}

export async function loaded(maxMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    const ok = await page.evaluate(`!!document.querySelector('#app .hero, #app .trip-hero, #app .card.empty') && !document.querySelector('#app .loading')`);
    if (ok) return true;
    await sleep(150);
  }
  throw new Error('Интерфейс не загрузился');
}

// Boots the app from scratch. state === null → empty storage; state is object/string → seeded storage.
export async function boot(state) {
  await seedStorage(page, BASE, state);
  await page.goto(BASE + '#/');
  await loaded();
}
export async function reload() {
  await page.reload();
  await sleep(300);
  await loaded();
  await sleep(300);
}

// Waits for the 0.7 s autosave debounce and returns the persisted state (or null).
export async function saved(waitMs = 1300) {
  await sleep(waitMs);
  return page.evaluate(`localStorage.getItem('tripper.v1')`);
}
export async function go(hash) {
  await page.goto(BASE + hash);
  await page.locator('#app .hero, #app .trip-hero').first().waitFor();
}
export const tripHash = (id, tab) => `#/trip/${id}/${tab}`;

export async function text(selector) {
  return page.evaluate(`(document.querySelector(${JSON.stringify(selector)}) || {textContent: null}).textContent`);
}
export async function texts(selector) {
  return page.evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).map((e) => e.textContent.trim())`);
}
export async function count(selector) {
  return page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
}
export async function exists(selector) {
  return page.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
}
export async function click(selector) {
  return page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return 'MISSING ' + ${JSON.stringify(selector)}; el.click(); return 'ok'; })()`);
}
// A trusted click through the browser input pipeline (what a real user does).
export async function realClick(selector) {
  await page.locator(selector).first().click();
  await sleep(250);
  return 'ok';
}

// Sets named controls of a form and fires input/change like real typing would.
export async function fill(formSelector, values) {
  return page.evaluate(`(() => {
    const f = document.querySelector(${JSON.stringify(formSelector)});
    if (!f) return 'NOFORM';
    const v = ${JSON.stringify(values)};
    for (const k of Object.keys(v)) {
      const el = f.elements[k];
      if (!el) return 'MISSING ' + k;
      el.value = v[k];
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return 'ok';
  })()`);
}

// Submits through requestSubmit(): the browser's constraint validation runs exactly as for a click on the submit button.
// Returns { submitted, invalid: [{name, message, value}] }.
export async function submit(formSelector) {
  return page.evaluate(`(async () => {
    const f = document.querySelector(${JSON.stringify(formSelector)});
    if (!f) return { submitted: false, invalid: [], noform: true };
    let fired = false;
    f.addEventListener('submit', () => { fired = true; }, { once: true });
    f.requestSubmit();
    await new Promise((r) => setTimeout(r, 250));
    return { submitted: fired, invalid: Array.from(f.querySelectorAll(':invalid')).map((e) => e.name + ': ' + e.validationMessage) };
  })()`);
}

export async function shot(name, options) {
  return captureScreenshot(page, name + '.png', options);
}

export async function viewport(width, height) {
  await page.setViewportSize({ width, height });
}

// --- Domain helpers -------------------------------------------------------
export function mkTrip(o = {}) {
  return Object.assign({
    id: o.id || 't_qa', name: 'QA-поездка', destination: 'Токио, Япония', start: '2027-03-20', end: '2027-03-22',
    currency: 'RUB', emoji: '🧳', color: '#3f52e3', budget: null, center: null,
    places: [], expenses: [], checklists: [], bookings: [], notes: []
  }, o);
}
export function mkPlace(i, o = {}) {
  return Object.assign({ id: 'p' + i, name: 'Место ' + i, address: '', lat: 35.65 + i * 0.01, lng: 139.70 + i * 0.01, category: 'sight', day: 0, time: '', notes: '', cost: null, url: '', order: i * 10 }, o);
}

// Names of places shown in day N (0-based; N = 'ideas' for the unscheduled block).
export const dayNames = (day) => page.evaluate(`(() => { const d = ${JSON.stringify(day)} === 'ideas' ? Array.from(document.querySelectorAll('.day')).pop() : document.querySelectorAll('.day')[${JSON.stringify(day)}]; return d ? Array.from(d.querySelectorAll('.item .name .linklike')).map((n) => n.textContent.trim()) : null; })()`);
export const dayTimes = (day) => page.evaluate(`Array.from(document.querySelectorAll('.day')[${day}].querySelectorAll('.item .time')).map((n) => n.textContent.trim())`);

// Synthetic drag-and-drop through the real handlers (src/tgt are CSS selectors, where: 'top'|'bottom').
export async function drag(srcSelector, tgtSelector, where) {
  return page.evaluate(`(() => {
    const src = document.querySelector(${JSON.stringify(srcSelector)});
    const tgt = document.querySelector(${JSON.stringify(tgtSelector)});
    if (!src) return 'MISSING src ' + ${JSON.stringify(srcSelector)};
    if (!tgt) return 'MISSING tgt ' + ${JSON.stringify(tgtSelector)};
    const dt = new DataTransfer();
    src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    const r = tgt.getBoundingClientRect();
    const y = ${JSON.stringify(where)} === 'bottom' ? r.bottom - 2 : r.top + 2;
    tgt.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientY: y, clientX: r.left + 10 }));
    tgt.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientY: y, clientX: r.left + 10 }));
    src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return 'ok';
  })()`);
}
// Day blocks are addressed by their drop zone attribute ('' or 'ideas' is the «Идеи» block), so no :nth-of-type counting is needed.
export const zone = (day) => `.items[data-drop-day="${day === 'ideas' ? '' : day}"]`;
export const item = (day, i) => `${zone(day)} .item:nth-child(${i + 1})`;
export const dayBlock = (day) => `.day:has(${zone(day)})`;
export const daySub = (day) => `${dayBlock(day)} .day-head .sub`;

export { page as getPage, sleep };
// Scripts import `page` lazily through this getter because open() assigns it.
export { page };
