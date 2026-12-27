// Build the testing engine as one script a test injects before the page loads (dist/engine.js):
// devtools' built testing script (its dist: its build compiles its macros) with every import
// bundled in, so the page needs nothing of devtools to answer `window.__ogygia_testing`. Runs after
// tsdown in every build.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { engine_bundle } from './engine.ts';

const entry = fileURLToPath(
	new URL('../node_modules/@ogygia/devtools/dist/devtools/testing-script.js', import.meta.url)
);
const out = fileURLToPath(new URL('../dist/engine.js', import.meta.url));

const code = await engine_bundle(entry);
fs.mkdirSync(fileURLToPath(new URL('../dist/', import.meta.url)), { recursive: true });
fs.writeFileSync(out, code);
console.log(`wrote dist/engine.js (${code.length} bytes)`);
