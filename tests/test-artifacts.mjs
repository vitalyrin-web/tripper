import fs from 'node:fs';
import path from 'node:path';

// Обычный прогон не создаёт файлов. Для диагностики сохраняем только явно запрошенные результаты.
const output = process.env.QA_KEEP_ARTIFACTS === '1'
  ? path.resolve(process.env.QA_OUTPUT || 'tests/artifacts')
  : null;

export function writeArtifact(name, data) {
  if (!output) return;
  const file = path.join(output, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}

export async function captureScreenshot(page, name, options = {}) {
  const png = await page.screenshot({ fullPage: options.captureBeyondViewport });
  if (png.readUInt32BE(0) !== 0x89504e47) throw new Error('Chrome не вернул PNG: ' + name);
  writeArtifact(name, png);
}
