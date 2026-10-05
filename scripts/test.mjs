// Test runner: bundle every test file with esbuild, then hand the output to
// `node --test`. Bundling lets tests import typed source (and WGSL as text)
// through the same resolution rules as the real build.

import { spawn } from 'node:child_process';
import { glob, rm } from 'node:fs/promises';
import { build } from 'esbuild';
import { createDefines, loaders } from './defines.mjs';

const OUT = 'dist-tests';
const PATTERNS = ['test/**/*.test.ts', 'test/**/*.test.mjs'];

const entryPoints = [];
for await (const file of glob(PATTERNS)) entryPoints.push(file);
if (entryPoints.length === 0) {
  console.error(`No test files matched:\n  ${PATTERNS.join('\n  ')}`);
  process.exit(1);
}

await rm(OUT, { recursive: true, force: true });
await build({
  entryPoints,
  outdir: OUT,
  define: createDefines(),
  loader: loaders,
  outbase: 'test',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'esnext',
  sourcemap: 'inline',
  logLevel: 'warning',
  packages: 'external',
});

const child = spawn(process.execPath, ['--enable-source-maps', '--test', `${OUT}/**/*.test.mjs`], {
  stdio: 'inherit',
});
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
