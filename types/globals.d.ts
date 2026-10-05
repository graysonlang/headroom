/// <reference types="@webgpu/types" />

// Ambient declarations for what the bundler provides; nothing here emits.

// Build-time constants substituted by esbuild's `define` (scripts/defines.mjs).
declare const __APP_VERSION__: string;
declare const __COMMIT_SHA__: string;

// Asset imports handled by esbuild loaders: files resolve to their emitted path, WGSL to its text.
declare module '*.html' {
  const path: string;
  export default path;
}

declare module '*.wgsl' {
  const source: string;
  export default source;
}
