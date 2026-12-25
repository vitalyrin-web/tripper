import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { assembleIndex } from '../tools/build-local.mjs';
import { createSimulator } from './gas-sim-server.mjs';

export async function seedStorage(page, base, data) {
  const seed = new URL('/seed', base).href;
  await page.route(seed, route => route.fulfill({ contentType: 'text/html', body: '<html></html>' }), { times: 1 });
  await page.goto(seed);
  await page.evaluate(value => {
    localStorage.clear();
    if (value != null) localStorage.setItem('tripper.v1', typeof value === 'string' ? value : JSON.stringify(value));
  }, data);
}

export async function startStand({ iframe = false } = {}) {
  const servers = [];
  async function listen(server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    servers.push(server);
    return 'http://127.0.0.1:' + server.address().port;
  }
  async function close() {
    await Promise.all(servers.map(server => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    })));
  }

  try {
    if (iframe) {
      const appOrigin = await listen(createSimulator());
      const wrapper = await listen(createSimulator(appOrigin));
      return { url: wrapper + '/exec', appOrigin, close };
    }
    const html = assembleIndex();
    const origin = await listen(createServer((req, res) => {
      if (req.url === '/favicon.ico') return res.writeHead(204).end();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
    }));
    return { url: origin + '/Index.html', close };
  } catch (error) {
    await close();
    throw error;
  }
}

const tile = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const leaflet = import.meta.resolve('leaflet/dist/leaflet.js');

export async function mockNetwork(context) {
  await context.route('https://**/*', async route => {
    const url = new URL(route.request().url());
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (url.hostname === 'unpkg.com' && url.pathname.startsWith('/leaflet@1.9.4/dist/')) {
      const file = url.pathname.split('/').pop();
      if (file === 'leaflet.js' || file === 'leaflet.css') {
        return route.fulfill({
          contentType: file.endsWith('.js') ? 'application/javascript' : 'text/css',
          body: await readFile(new URL(file, leaflet))
        });
      }
      return route.fulfill({ contentType: 'image/png', body: tile });
    }
    if (url.hostname.endsWith('.tile.openstreetmap.org')) {
      return route.fulfill({ contentType: 'image/png', body: tile });
    }
    if (url.hostname === 'photon.komoot.io') {
      return route.fulfill({ headers, json: { features: [{
        properties: { name: 'Сибуя', city: 'Токио', country: 'Япония' },
        geometry: { coordinates: [139.7, 35.66] }
      }] } });
    }
    if (url.hostname === 'nominatim.openstreetmap.org') {
      const place = { display_name: 'Сибуя, Токио, Япония', lat: '35.66', lon: '139.7' };
      return route.fulfill({ headers, json: url.pathname === '/reverse' ? place : [place] });
    }
    return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
  });
}
