import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import {
	inline_scripts,
	page_apps,
	page_faults,
	page_total,
	PAGES,
	size_filters,
	size_tool_files,
	size_tool_key,
	twin_faults,
	without_speculation_rules
} from './size-pages.ts';

const REPO = fileURLToPath(new URL('../..', import.meta.url));

test("a page's inline scripts are counted: no type, a JS type or a module; data, rules and a src'd one are not", () => {
	const html = dedent`
		<script>a()</script>
		<script type="module">b()</script>
		<script type="text/javascript" nonce="x">c()</script>
		<SCRIPT type="Application/JavaScript">d()</SCRIPT>
		<script type="application/json" data-ogygia-props>{"e":1}</script>
		<script type="speculationrules">{"prefetch":[]}</script>
		<script type="importmap">{"imports":{}}</script>
		<script src="/f.js"></script>
		<script type="module" src="/g.js"></script>
	`;
	assert.deepEqual(inline_scripts(html), ['a()', 'b()', 'c()', 'd()']);
});

test('a page that did not work is no measure: too few regions, one asleep, a page error, a failed or bad response', () => {
	const ok = { expected: 1, regions: 1, hydrated: 1, failures: [] };
	assert.deepEqual(page_faults(ok), []);
	assert.equal(page_faults({ ...ok, regions: 0, hydrated: 0 }).length, 1);
	assert.equal(page_faults({ ...ok, hydrated: 0 }).length, 1);
	assert.equal(page_faults({ ...ok, failures: ['GET /a.js: 404'] }).length, 1);
	assert.throws(() => page_faults({ ...ok, expected: 0 }), /at least one region/);
});

test("a page's app missing on this checkout stops the gate; on another checkout (--core) it is left out", () => {
	const root = mkdtempSync(join(tmpdir(), 'size-pages-'));
	assert.throws(() => page_apps(root, false), /apps\/one-island/);
	assert.deepEqual(page_apps(root, true), []);
	mkdirSync(join(root, 'apps/one-island'), { recursive: true });
	writeFileSync(join(root, 'apps/one-island/package.json'), '{"name":"one-island"}');
	assert.deepEqual(
		page_apps(root, true).map((p) => p.app),
		['apps/one-island']
	);
});

test('the build filters name every page app by its package, and the planner and the size job read them from here', () => {
	assert.deepEqual(
		size_filters(REPO, false),
		PAGES.map((p) => {
			const { name } = JSON.parse(readFileSync(join(REPO, p.app, 'package.json'), 'utf8'));
			return `--filter=${name}^...`;
		})
	);
	const plan = readFileSync(join(REPO, '.github/scripts/ci-plan.ts'), 'utf8');
	const job = readFileSync(join(REPO, '.github/workflows/e2e.yml'), 'utf8');
	assert.match(plan, /page_packages\(/);
	assert.equal((job.match(/size-pages\.ts/g) ?? []).length, 2);
	for (const p of PAGES) {
		const dir = p.app.split('/').pop()!;
		assert.ok(!plan.includes(dir), `ci-plan.ts names ${dir} itself`);
		assert.ok(!job.includes(dir), `e2e.yml names ${dir} itself`);
	}
});

test("an attribute's name is matched whole: data-type and data-src say nothing of the script", () => {
	const html = dedent`
		<script data-type="application/json">a()</script>
		<script data-src="/x.js">b()</script>
		<script data-type="module" type="application/json">{"c":1}</script>
	`;
	assert.deepEqual(inline_scripts(html), ['a()', 'b()']);
});

test('every JavaScript MIME type the HTML spec names runs, with its parameters', () => {
	const types = [
		'text/jscript',
		'text/livescript',
		'text/javascript1.0',
		'text/javascript1.5',
		'text/x-ecmascript',
		'application/x-javascript',
		'text/javascript; charset=utf-8'
	];
	const html = types.map((t, i) => `<script type="${t}">s${i}()</script>`).join('\n');
	assert.deepEqual(
		inline_scripts(html),
		types.map((_, i) => `s${i}()`)
	);
	assert.deepEqual(inline_scripts('<script type="text/javascript2.0">x()</script>'), []);
});

test('speculation rules come out of the measured page; a script that only names them in another attribute stays', () => {
	const html = dedent`
		<script type="speculationrules">{"prerender":[]}</script>
		<script data-kind="speculationrules">a()</script>
		<script type='SpeculationRules'>{}</script>
	`;
	assert.equal(
		without_speculation_rules(html).trim(),
		'<script data-kind="speculationrules">a()</script>'
	);
});

test("a page's total holds every response once and the bytes of its inline scripts", () => {
	const inline = 'window.__start = () => console.log("a known inline script");';
	const total = page_total(`<html><head><script>${inline}</script></head></html>`, [
		Buffer.from('export const a = 1;')
	]);
	assert.equal(total.raw, 'export const a = 1;'.length + inline.length);
	assert.equal(total.files, 2);
	assert.throws(() => page_total('', []), /no HTML/);
});

test("the size job's skip key hashes every file the size gate reads", () => {
	assert.deepEqual(size_tool_files(REPO), [
		'.github/scripts/size-pages.ts',
		'apps/palaestra/e2e/_programs.ts',
		'apps/palaestra/e2e/_sourcemap.ts',
		'apps/palaestra/e2e/bundle-size.snapshot.json',
		'apps/palaestra/e2e/bundle-size.ts'
	]);
	const root = mkdtempSync(join(tmpdir(), 'size-tool-'));
	for (const f of size_tool_files(REPO)) {
		mkdirSync(dirname(join(root, f)), { recursive: true });
		copyFileSync(join(REPO, f), join(root, f));
	}
	const before = size_tool_key(root);
	assert.equal(size_tool_key(root), before);
	const pages = join(root, '.github/scripts/size-pages.ts');
	writeFileSync(pages, readFileSync(pages, 'utf8').replace('regions: 1,', 'regions: 2,'));
	assert.notEqual(size_tool_key(root), before);
	const plan = readFileSync(join(REPO, '.github/scripts/ci-plan.ts'), 'utf8');
	assert.match(plan, /size_tool_key\(/);
	assert.match(plan, /size_tool_files\(/);
});

test('the size job stops where the page list fails: each read of it is a plain assignment', () => {
	const job = readFileSync(join(REPO, '.github/workflows/e2e.yml'), 'utf8');
	const reads = job.split('\n').filter((l) => l.includes('size-pages.ts'));
	assert.equal(reads.length, 2);
	for (const l of reads) assert.match(l, /^\s*pages=\$\(node [^)]*size-pages\.ts[^)]*\)\s*$/);
});

test('a page that must weigh what another weighs fails on one more byte or file, and when either was not measured', () => {
	const pages = [
		{ name: 'A', blurb: '', app: 'apps/a', path: '/', regions: 1, budget: 9 },
		{ name: 'B', blurb: '', app: 'apps/b', path: '/', regions: 1, budget: 9, same_as: 'A' }
	];
	const w = (files: number, brotli: number) => ({ files, brotli });
	assert.deepEqual(
		twin_faults(
			pages,
			new Map([
				['A', w(3, 100)],
				['B', w(3, 100)]
			])
		),
		[]
	);
	assert.match(
		twin_faults(
			pages,
			new Map([
				['A', w(3, 100)],
				['B', w(3, 101)]
			])
		)[0]!,
		/^B: .*ships code/
	);
	assert.match(
		twin_faults(
			pages,
			new Map([
				['A', w(3, 100)],
				['B', w(4, 100)]
			])
		)[0]!,
		/^B: /
	);
	assert.match(twin_faults(pages, new Map([['B', w(3, 100)]]))[0]!, /must both be measured/);
});

test('the devtools-off page is One island with devtools({ dock: false, profiler: false }) listed, and must weigh the same (#2619)', () => {
	const off = PAGES.find((p) => p.app === 'apps/devtools-off')!;
	assert.equal(off.same_as, 'One island');
	const config = readFileSync(join(REPO, 'apps/devtools-off/vite.config.js'), 'utf8');
	assert.match(config, /devtools\(\{ dock: false, profiler: false \}\)/);
	for (const f of [
		'src/routes/+page.svelte',
		'src/routes/+layout.ts',
		'src/lib/Counter.svelte',
		'src/hooks.server.ts',
		'src/app.html',
		'svelte.config.js'
	])
		assert.equal(
			readFileSync(join(REPO, 'apps/devtools-off', f), 'utf8'),
			readFileSync(join(REPO, 'apps/one-island', f), 'utf8'),
			`${f} is One island's`
		);
});
