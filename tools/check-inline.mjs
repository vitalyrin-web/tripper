// Extracts the inline <script> body from an HTML file and syntax-checks it.
// Usage: node tools/check-inline.mjs <html-file>
import fs from 'node:fs';
import vm from 'node:vm';

const file = process.argv[2];
const html = fs.readFileSync(file, 'utf8');
const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
let m, count = 0;
while ((m = re.exec(html))) {
  count += 1;
  try {
    new vm.Script(m[1], { filename: `${file}#inline${count}` });
    console.log(`inline script #${count}: OK (${m[1].length} chars)`);
  } catch (e) {
    console.error(`inline script #${count}: SYNTAX ERROR`);
    console.error(e.stack);
    process.exitCode = 1;
  }
}
console.log(`checked ${count} inline script(s)`);
