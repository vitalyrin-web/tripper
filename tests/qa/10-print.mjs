// Печать маршрута: настоящий вывод Page.printToPDF (A4 книжная и альбомная раскладки)
// и измерение раскладки при ширине листа в печатной медиа-эмуляции.
// Usage: node tests/qa/10-print.mjs
import { writeArtifact } from '../test-artifacts.mjs';
import { open, boot, finish, check, info, crash, go, sleep, page, mkTrip, mkPlace, shot } from './lib.mjs';

try {
  await open();
  const places = [];
  for (let d = 0; d < 3; d++) for (let i = 0; i < 3; i++) places.push(mkPlace(d * 3 + i + 1, { name: ['Сибуя', 'Синдзюку', 'Асакуса'][d] + ' — место ' + (i + 1), address: 'Токио, район ' + (d + 1), day: d, time: (10 + i * 3) + ':00', lat: 35.65 + d * 0.02 + i * 0.004, lng: 139.70 + d * 0.01, category: ['sight', 'food', 'activity'][i], cost: i === 2 ? 1500 : null }));
  await boot({ version: 1, trips: [mkTrip({ id: 't_p', name: 'Токио за 3 дня', start: '2027-03-20', end: '2027-03-22', budget: 100000, places })] });
  await go('#/trip/t_p/itinerary');
  await sleep(700);

  // 1. Настоящий вывод на печать (что уйдёт на принтер)
  for (const [orientation, paperWidth, paperHeight] of [['portrait', 8.27, 11.69], ['landscape', 11.69, 8.27]]) {
    const pdf = await page.pdf({ printBackground: true, width: paperWidth + 'in', height: paperHeight + 'in' });
    if (pdf.toString('ascii', 0, 5) !== '%PDF-') throw new Error('Некорректный PDF: ' + orientation);
    writeArtifact(`10-print-a4-${orientation}.pdf`, pdf);
  }
  info('PRINT-PDF', 'Chrome сформировал PDF', 'A4, книжная и альбомная ориентация');

  // 2. Раскладка при ширине листа в печатной медиа-эмуляции
  for (const [name, w, h] of [['a4-portrait', 794, 1123], ['a4-landscape', 1123, 794], ['a3-landscape', 1587, 1123]]) {
    await page.emulateMedia({ media: 'print' });
    await page.setViewportSize({ width: w, height: h });
    await sleep(500);
    const r = await page.evaluate(`(() => {
      const l = document.querySelector('.layout'), m = document.querySelector('.layout > main');
      const names = Array.from(document.querySelectorAll('.item .name .linklike'));
      const lines = names.map((n) => Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight)));
      return { grid: getComputedStyle(l).gridTemplateColumns, mainW: Math.round(m.getBoundingClientRect().width), pageW: document.documentElement.clientWidth, sideHidden: getComputedStyle(document.querySelector('.side')).display === 'none', maxLines: Math.max.apply(null, lines), avgLines: Number((lines.reduce((a, b) => a + b, 0) / lines.length).toFixed(1)) };
    })()`);
    check(`PRINT-${name}`, `печать (${name.replace('a4-', 'A4 ').replace('a3-', 'A3 ').replace('-', ' ')}): маршрут занимает всю ширину листа, названия мест в 1–2 строки`, r.sideHidden && r.mainW >= w * 0.8 && r.maxLines <= 2, `main ≥ ${Math.round(w * 0.8)} px, ≤ 2 строки`, JSON.stringify(r));
    await shot(`10-print-${name}`, { captureBeyondViewport: true });
  }
  await page.emulateMedia({ media: null });
  await page.setViewportSize({ width: 1380, height: 900 });
} catch (e) { crash('PRINT-99', 'print suite', e); }

await finish('10-print');
