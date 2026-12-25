// Minimal CDP helper for driving the headless Chrome started with --remote-debugging-port.

export async function openPage(port, url) {
  port = Number(process.env.QA_CDP_PORT || port);
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const problems = [];
  const contexts = new Map(); // executionContextId -> { frameId, isDefault, origin }
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(JSON.stringify(m.error))); else resolve(m.result);
      return;
    }
    if (m.method === 'Runtime.executionContextCreated') {
      const c = m.params.context;
      contexts.set(c.id, { id: c.id, frameId: c.auxData?.frameId, isDefault: !!c.auxData?.isDefault, origin: c.origin });
    } else if (m.method === 'Runtime.executionContextDestroyed') {
      contexts.delete(m.params.executionContextId);
    } else if (m.method === 'Runtime.executionContextsCleared') {
      contexts.clear();
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      problems.push(`exception: ${d.text} ${d.exception?.description || ''} @${d.url || ''}:${d.lineNumber}`);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      problems.push('console.error: ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      problems.push(`log.error: ${m.params.entry.text} ${m.params.entry.url || ''}`);
    }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id; pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  // http.server sends Index.html without Cache-Control, so Chrome keeps a heuristically "fresh" copy
  // for hours: after an edit a run would silently test the previous version.
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 900, deviceScaleFactor: 1, mobile: false });

  const page = {
    problems,
    send,
    async goto(u) { await send('Page.navigate', { url: u }); },
    async wait(ms) { await new Promise((r) => setTimeout(r, ms)); },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('evaluate failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
    async click(selector) {
      return page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return 'MISSING ' + ${JSON.stringify(selector)}; el.click(); return 'ok'; })()`);
    },
    async type(selector, text) {
      return page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return 'MISSING ' + ${JSON.stringify(selector)}; el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', {bubbles:true})); return 'ok'; })()`);
    },
    async close() {
      ws.close();
      await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {});
    },
    // Evaluates in the main world of a specific frame (e.g. a cross-origin child iframe).
    async evalInFrame(frameId, expression) {
      const ctx = [...contexts.values()].find((c) => c.frameId === frameId && c.isDefault);
      if (!ctx) throw new Error('no main-world context for frame ' + frameId);
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, contextId: ctx.id });
      if (r.exceptionDetails) throw new Error('evaluate failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
    contexts
  };
  return page;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
