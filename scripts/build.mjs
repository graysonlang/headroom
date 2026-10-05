import { runBuild } from '@graysonlang/esp/esbuild-runner';
import { createDefines, loaders } from './defines.mjs';

/** @type {import('@graysonlang/esp/esbuild-runner').GetOptions} */
function getOptions(args) {
  return {
    assetNames: '[name]',
    bundle: true,
    define: createDefines(),
    entryPoints: { main: 'app/main.ts', capture: 'app/capture.ts' },
    format: 'esm',
    loader: loaders,
    outdir: 'www',
    target: ['esnext'],
    ...args,
  };
}

runBuild(getOptions);
