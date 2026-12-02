import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { scanRegions } from '../src/inspect/index.ts';

let root = '';
afterEach(() => {
	if (root) rmSync(root, { recursive: true, force: true });
	root = '';
});

function app(files: Record<string, string>): string {
	root = realpathSync(mkdtempSync(path.join(tmpdir(), 'og-scan-')));
	for (const [name, source] of Object.entries(files)) {
		mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
		writeFileSync(path.join(root, name), source);
	}
	return root;
}

it('scanRegions: a file Svelte cannot parse is left out, and the other files are still scanned', async () => {
	const scan = await scanRegions(
		app({
			'routes/Broken.svelte': '{#if}',
			'routes/+page.svelte':
				"<script>import Counter from './Counter.svelte' with { wake: 'load' }</script><Counter />",
			'routes/Counter.svelte': '<button>+</button>'
		})
	);
	expect(scan.errors).toEqual([]);
	expect(scan.files).toBe(3);
	expect(scan.regions.map((r) => [r.file, r.local, r.attributes.wake])).toEqual([
		[path.join('routes', '+page.svelte'), 'Counter', 'load']
	]);
});

it('scanRegions: a component marked inside a component that is itself a region warns region-in-region', async () => {
	const scan = await scanRegions(
		app({
			'+page.svelte':
				"<script>import Outer from './Outer.svelte' with { wake: 'load' }</script><Outer />",
			'Outer.svelte':
				"<script>import Inner from './Inner.svelte' with { wake: 'visible' }</script><Inner />",
			'Inner.svelte': '<p>in</p>'
		})
	);
	expect(scan.warnings).toEqual([
		expect.objectContaining({ file: 'Outer.svelte', rule: 'region-in-region' })
	]);
	expect(scan.warnings[0].message).toContain('./Inner.svelte is marked inside Outer');
});

it('scanRegions: a preset the scan cannot see is a warning, not an error', async () => {
	const scan = await scanRegions(
		app({
			'+page.svelte':
				"<script>import W from './W.svelte' with { preset: 'below-fold' }</script><W />",
			'W.svelte': '<p>w</p>'
		})
	);
	expect(scan.errors).toEqual([]);
	expect(scan.warnings.map((w) => w.rule)).toEqual(['preset-unchecked']);
});

it('scanRegions: more files than maxFiles stops the walk and says so', async () => {
	const scan = await scanRegions(
		app({ 'A.svelte': '<p/>', 'B.svelte': '<p/>', 'C.svelte': '<p/>' }),
		{ maxFiles: 2 }
	);
	expect(scan.files).toBe(2);
	expect(scan.truncated).toBe(true);
});

it('scanRegions: build output, node_modules and dot folders are not scanned', async () => {
	const scan = await scanRegions(
		app({
			'node_modules/x/A.svelte': '<p/>',
			'.svelte-kit/B.svelte': '<p/>',
			'build/C.svelte': '<p/>',
			'.hidden/D.svelte': '<p/>',
			'src/E.svelte': '<p/>'
		})
	);
	expect(scan.files).toBe(1);
	expect(scan.truncated).toBe(false);
});
