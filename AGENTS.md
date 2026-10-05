# Agent Guidance

How AI coding assistants (Claude, Codex, etc.) work in this repo. This file is about *how to work*; what the project *is* belongs in [README.md](README.md).

## Hard rules

### Formatting

For prose in formatted documents (e.g. Markdown and HTML), don't hard-wrap paragraphs to a fixed column. Break lines at sentence or phrase boundaries instead since the browser/renderer re-wraps it anyway. Hard wraps due to a fixed width only makes diffs noisy in source control. Applies to every document in the repo except `LICENSE.md`.

### Source character set

Source code files (e.g. `.js`, `.mjs`, `.ts`, `.wgsl`, `.sh`, and the like) and code blocks should only use 7-bit ASCII (bytes 0x00-0x7F), comments and string literals included. No em-dash, en-dash, arrows, multiplication signs, check marks, or smart quotes. Use the low-ASCII equivalent: ` - `, `-`, `->`, `x`, straight quotes. Formatted document (e.g. Markdown/HTML) prose may use non-ASCII freely.

### Configuration files

JSON configs are strict JSON: no comments, no trailing commas.

### Language

US English spelling throughout: code, comments, UI strings and docs.

### Commits

No AI-attribution trailers of any kind: no `Co-Authored-By: Claude`, no "Generated with" line. Write the message as the author's own.

Commit incremental, logically grouped changes as you go. The message is a concise one-liner.

## Working in this repo

### Verification gate

A change is done when all four are green:

```sh
npm run typecheck   # tsc --noEmit
npm run lint        # biome check .
npm test            # node --test, over an esbuild bundle
npm run build       # esbuild, via esp's runner
```

`npm run check` chains all four, and CI runs the same four. Formatting is Biome's job: run `npm run lint:fix` and take what it produces. The one exception is `.vscode/launch_template.json`, which Biome skips because the `{{debug}}` placeholders in it are not valid JSON; edit it rather than the generated `.vscode/launch.json`, which is checkout-specific and not committed.

### Do not start the dev server

Do not run `npm run dev` or `npm run serve` for routine validation unless the user explicitly asks. `npm run build` is the right check that something compiles.

### Where not to look

Skip generated and dependency directories (`www/`, `dist-tests/`, `node_modules/`) when searching for source.
