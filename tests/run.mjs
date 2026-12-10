// Runs every tests/*.test.mjs file in its own Node process, one after another,
// and prints a summary. Usage: npm test
import { readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = new URL('./', import.meta.url);
const files = (await readdir(dir)).filter((f) => f.endsWith('.test.mjs')).sort();
let failed = 0;

for (const file of files) {
  const started = Date.now();
  const code = await new Promise((resolve) => {
    spawn(process.execPath, [fileURLToPath(new URL(file, dir))], { stdio: 'inherit' })
      .on('close', resolve);
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`${code === 0 ? 'PASS' : 'FAIL'}  ${file}  (${seconds} s)`);
  if (code !== 0) failed++;
}

console.log(failed
  ? `\n${failed} of ${files.length} test files failed`
  : `\nall ${files.length} test files passed`);
process.exit(failed ? 1 : 0);
