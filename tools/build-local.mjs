// Локальная сборка тех же HTML-фрагментов, которые подключает Apps Script.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const source = new URL('../apps-script/', import.meta.url);
const target = new URL('../.local/', import.meta.url);

export function assembleIndex() {
  const read = name => fs.readFileSync(new URL(name + '.html', source), 'utf8');
  const html = read('Index').replace(/<\?!=\s*include_\('([A-Za-z][A-Za-z0-9_]*)'\);\s*\?>/g,
    (_, name) => read(name));
  if (html.includes('<?')) throw new Error('В шаблоне осталась необработанная директива Apps Script');
  return html;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const html = assembleIndex();
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(new URL('Index.html', target), html);
  console.log('Готово: .local/Index.html');
}
