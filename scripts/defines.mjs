// Build-time constants, shared by the build (scripts/build.mjs) and the test
// runner (scripts/test.mjs). The matching ambient declarations live in
// types/globals.d.ts.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ROOT = new URL('..', import.meta.url);

/** @returns {string} */
function readCommitSha() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return (process.env.GITHUB_SHA ?? 'unknown').slice(0, 12);
  }
}

/**
 * esbuild `define` map for the build-time constants.
 * @returns {Record<string, string>}
 */
export function createDefines() {
  const pkg = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8'));
  return {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __COMMIT_SHA__: JSON.stringify(readCommitSha()),
  };
}

/**
 * Loaders shared by the build and the test bundles.
 * @type {Record<string, import('esbuild').Loader>}
 */
export const loaders = {
  '.html': 'file',
  '.wgsl': 'text',
};
