#!/usr/bin/env node
// Rebuilds the precompiled Tailwind CSS that is inlined in index.html inside
// <style id="ace-tailwind-static">. Apps Script serves index.html as a single
// file, so the CSS must live in that block instead of a separate stylesheet.
// The block's source is src/client/01-tailwind.generated.html; this script
// scans all client parts, rewrites that part and rebuilds index.html.
//
// Usage:
//   npm run build:tailwind            regenerate the block in place
//   npm run build:tailwind -- --check exit 1 if the block is out of date
// The output is minified with esbuild.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import { transform } from 'esbuild';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const indexPath = path.join(projectRoot, 'src/client/01-tailwind.generated.html');
const { assemble, TARGETS } = await import('./build.mjs');
const checkOnly = process.argv.includes('--check');

const OPEN_TAG = '<style id="ace-tailwind-static">';
const html = await readFile(indexPath, 'utf8');
const fullPage = (await assemble(TARGETS[1])).content;
const start = html.indexOf(OPEN_TAG);
if (start === -1) {
  console.error('index.html has no ' + OPEN_TAG + ' block.');
  process.exit(1);
}
const cssStart = start + OPEN_TAG.length;
const cssEnd = html.indexOf('</style>', cssStart);
if (cssEnd === -1) {
  console.error('The ace-tailwind-static block is not closed.');
  process.exit(1);
}

// Scan the whole page without the generated CSS so removed classes drop out.
const scanSource = fullPage.replace(html, html.slice(0, cssStart) + html.slice(cssEnd));
const result = await postcss([
  tailwindcss({ content: [{ raw: scanSource, extension: 'html' }] })
]).process('@tailwind base;\n@tailwind components;\n@tailwind utilities;\n', { from: undefined });

// Minify: the page is served as one file, so every byte here is downloaded
// and parsed before first paint.
const minified = await transform(result.css, { loader: 'css', minify: true, target: ['chrome90', 'safari14', 'firefox90'] });
const nextCss = '\n' + minified.code.trim() + '\n';
const currentCss = html.slice(cssStart, cssEnd);
if (nextCss === currentCss) {
  console.log('Tailwind CSS is up to date.');
  process.exit(0);
}
if (checkOnly) {
  console.error('Tailwind CSS is out of date. Run: npm run build:tailwind');
  process.exit(1);
}
await writeFile(indexPath, html.slice(0, cssStart) + nextCss + html.slice(cssEnd));
const rebuilt = (await assemble(TARGETS[1])).content;
await writeFile(path.join(projectRoot, 'index.html'), rebuilt);
console.log('Updated Tailwind CSS (' + Buffer.byteLength(nextCss) + ' bytes) and rebuilt index.html.');
