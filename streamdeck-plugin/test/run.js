// Runs every *.test.js in this folder, one after the other, and fails if any of them fails (same shape as ../../tests/run.js).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const files = fs.readdirSync(dir).filter(f => f.endsWith('.test.js')).sort();
let failed = 0;
for (const file of files) {
  console.log(`\n────────── ${file}`);
  const run = spawnSync(process.execPath, [path.join(dir, file)], { stdio: 'inherit', cwd: path.dirname(dir) });
  if (run.status !== 0) failed++;
}
console.log(failed ? `\n${failed} of ${files.length} test file(s) FAILED` : `\nAll ${files.length} test files passed`);
process.exit(failed ? 1 : 0);
