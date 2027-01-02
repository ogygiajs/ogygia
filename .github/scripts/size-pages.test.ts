import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	utimesSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import {
	answering,
	inline_scripts,
	mask_chunk_hashes,
	page_apps,
	page_faults,
	page_plan,
	page_total,
	PAGES,
	size_dist_packages,
	size_filters,
	stale_builds,
	size_tool_files,
	size_tool_key,
	size_tool_reads,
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
		page_apps(root, true).map((p) => p.name),
		PAGES.filter((p) => p.app === 'apps/one-island').map((p) => p.name)
	);
});

test('the build filters name every page app by its package once, and the planner and the size job read them from here', () => {
	assert.deepEqual(size_filters(REPO, false), [
		...new Set(
			PAGES.map((p) => {
				const { name } = JSON.parse(readFileSync(join(REPO, p.app, 'package.json'), 'utf8'));
				return `--filter=${name}^...`;
			})
		)
	]);
	const plan = readFileSync(join(REPO, '.github/scripts/ci-plan.ts'), 'utf8');
	const job = readFileSync(join(REPO, '.github/workflows/e2e.yml'), 'utf8');
	assert.match(plan, /page_plan\(/);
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
	const same = page_total(`<html><head><script>${inline}</script></head></html>`, [
		Buffer.from('export const a = 2;')
	]);
	assert.equal(same.raw, total.raw);
	assert.notEqual(same.hash, total.hash, 'same size, other bytes, other hash');
	assert.equal(
		page_total(`<html><script>${inline}</script></html>`, [Buffer.from('export const a = 1;')])
			.hash,
		total.hash,
		'the same bytes in another HTML shell hash the same'
	);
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
	const root = tool_root();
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

test('a page that must load what another loads fails on other bytes of the same size, and when either was not measured', () => {
	const pages = [
		{ name: 'A', blurb: '', app: 'apps/a', path: '/', regions: 1, budget: 9 },
		{ name: 'B', blurb: '', app: 'apps/b', path: '/', regions: 1, budget: 9, same_as: 'A' }
	];
	const w = (files: number, brotli: number, hash = 'h') => ({ files, brotli, hash });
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
				['B', w(3, 100, 'other')]
			])
		)[0]!,
		/^B: .*not the same bytes/
	);
	assert.match(twin_faults(pages, new Map([['B', w(3, 100)]]))[0]!, /must both be measured/);
});

test('the Devtools off page is One island built again with devtools({ dock: false, profiler: false }), and must load the same bytes (#2619)', () => {
	const off = PAGES.find((p) => p.name === 'Devtools off')!;
	const one = PAGES.find((p) => p.name === 'One island')!;
	assert.equal(off.same_as, 'One island');
	assert.equal(off.app, one.app);
	assert.equal(off.path, one.path);
	assert.deepEqual(off.build_env, { OGYGIA_SIZE_DEVTOOLS: 'off' });
	assert.equal(one.build_env, undefined);
	assert.match(
		readFileSync(join(REPO, one.app, 'svelte.config.js'), 'utf8'),
		/version: \{ name: '\d+' \}/,
		'both builds carry the same Kit version, so a page that ships it stays the same bytes'
	);
	const config = readFileSync(join(REPO, one.app, 'vite.config.js'), 'utf8');
	assert.match(
		config,
		/process\.env\.OGYGIA_SIZE_DEVTOOLS === 'off'\s*\?\s*\[devtools\(\{ dock: false, profiler: false \}\)\]/
	);
});

test("the size gate's wait for a page server fails as soon as the server exits, saying so, not after its 30 s (#2686)", async () => {
	const port = await new Promise<number>((done) => {
		const srv = createServer().listen(0, '127.0.0.1', () => {
			const { port } = srv.address() as { port: number };
			srv.close(() => done(port));
		});
	});
	const server = spawn(process.execPath, ['-e', 'process.exit(3)'], { stdio: 'ignore' });
	const start = performance.now();
	await assert.rejects(
		answering(`http://127.0.0.1:${port}/`, server, () => 'its stderr'),
		/exited \(code 3\) before it answered[^]*its stderr/
	);
	assert.ok(performance.now() - start < 10_000, 'it waited past the exit');
});

test('a page app missing from the checkout leaves the CI plan standing: the plan lists it, builds the rest, and the size job fails naming it (#2686)', () => {
	const root = mkdtempSync(join(tmpdir(), 'size-plan-'));
	const [gone, ...rest] = [...new Set(PAGES.map((p) => p.app))];
	for (const app of rest) {
		mkdirSync(join(root, app), { recursive: true });
		writeFileSync(join(root, app, 'package.json'), JSON.stringify({ name: `pkg-${app}` }));
	}
	assert.deepEqual(page_plan(root), {
		packages: rest.map((app) => `pkg-${app}`),
		missing: [gone]
	});
	assert.throws(() => page_apps(root, false), new RegExp(`${gone} is not in`));
	const plan = readFileSync(join(REPO, '.github/scripts/ci-plan.ts'), 'utf8');
	assert.match(plan, /page_plan\(/);
	assert.doesNotMatch(plan, /page_packages\(/);
});

test("a script's type or src is read after a quoted attribute with no space before it (#2688)", () => {
	const html = dedent`
		<script id="a"type="application/json">{"b":1}</script>
		<script id='c'src="/x.js"></script>
		<script id="d"type="module">e()</script>
	`;
	assert.deepEqual(inline_scripts(html), ['e()']);
	assert.equal(
		without_speculation_rules('<script id="a"type="speculationrules">{}</script><p>'),
		'<p>'
	);
});

/** A checkout holding the size gate's files as `files` says, the rest copied from this one. */
function tool_root(files: Record<string, string> = {}): string {
	const root = mkdtempSync(join(tmpdir(), 'size-tool-'));
	for (const f of [...size_tool_files(REPO), '.github/workflows/e2e.yml']) {
		mkdirSync(dirname(join(root, f)), { recursive: true });
		copyFileSync(join(REPO, f), join(root, f));
	}
	for (const [f, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, f)), { recursive: true });
		writeFileSync(join(root, f), text);
	}
	return root;
}

test('the size gate follows a file it imports for its effect or imports when it runs (#2688)', () => {
	const root = tool_root({
		'apps/palaestra/e2e/bundle-size.ts': dedent`
			import './side.ts';
			const later = await import('./later.ts');
		`,
		'apps/palaestra/e2e/side.ts': '',
		'apps/palaestra/e2e/later.ts': ''
	});
	assert.deepEqual(size_tool_files(root), [
		'apps/palaestra/e2e/bundle-size.ts',
		'apps/palaestra/e2e/later.ts',
		'apps/palaestra/e2e/side.ts'
	]);
});

test('every relative path the size gate names is a file it follows or a package build the key hashes: a path read another way would be left out of the key (#2688)', () => {
	assert.deepEqual(size_tool_reads(REPO), []);
	const root = tool_root({
		'apps/palaestra/e2e/bundle-size.ts': "readFileSync(join(HERE, './pages.json'));"
	});
	assert.deepEqual(size_tool_reads(root), ["apps/palaestra/e2e/bundle-size.ts: './pages.json'"]);
});

test('the size job is planned on the build of every package whose dist the size gate reads, @ogygia/rewrite included (#2688)', () => {
	const dists = size_dist_packages(REPO);
	assert.ok(dists.includes('@ogygia/rewrite') && dists.includes('@ogygia/compiler'), dists.join());
	const plan = readFileSync(join(REPO, '.github/scripts/ci-plan.ts'), 'utf8');
	assert.match(plan, /size_dist_packages\(/);
});

test("the size job's skip key changes with the size job's own steps and with the version of a package the gate runs, and not with another job (#2688)", () => {
	const root = tool_root({
		'apps/palaestra/node_modules/rolldown/package.json': JSON.stringify({
			name: 'rolldown',
			version: '1.0.0'
		})
	});
	const before = size_tool_key(root);
	const e2e = join(root, '.github/workflows/e2e.yml');
	const yml = readFileSync(e2e, 'utf8');
	writeFileSync(e2e, yml.replace('name: Measure the base', 'name: Measure the base first'));
	assert.notEqual(size_tool_key(root), before, 'a size step changed');
	writeFileSync(
		e2e,
		yml.replace('run: node .github/scripts/ci-plan.ts', 'run: node ./.github/scripts/ci-plan.ts')
	);
	assert.equal(size_tool_key(root), before, 'another job changed');
	writeFileSync(e2e, yml);
	writeFileSync(
		join(root, 'apps/palaestra/node_modules/rolldown/package.json'),
		JSON.stringify({ name: 'rolldown', version: '1.0.1' })
	);
	assert.notEqual(size_tool_key(root), before, 'rolldown moved');
});

test('chunk hashes in file names are masked before brotli, so a different hash of the same code measures the same (#2559)', () => {
	const a = dedent`
		import("./lazy-BU5Ymvjl.js");
		import("./shared-_ZsPDXJh.js");
		import("./lazy-Bi-tiGMa.js");
	`;
	const b = dedent`
		import("./lazy-Xy12_-aB.js");
		import("./shared-0aB_cD9e.js");
		import("./lazy-7x7wU4Hb.js");
	`;
	assert.equal(
		mask_chunk_hashes(a),
		dedent`
			import("./lazy-00000000.js");
			import("./shared-00000000.js");
			import("./lazy-00000000.js");
		`
	);
	assert.equal(mask_chunk_hashes(a), mask_chunk_hashes(b));
	assert.equal(mask_chunk_hashes(a).length, a.length, 'the mask keeps every byte length');
	assert.equal(
		mask_chunk_hashes('a-1234567.js b-123456789.js c-12345678.json d-12345678.mjs'),
		'a-1234567.js b-123456789.js c-12345678.json d-12345678.mjs'
	);
	const page = (hash: string) =>
		page_total('<html><script>import("./lazy.js")</script></html>', [
			Buffer.from(`import("./lazy-${hash}.js");`)
		]);
	const first = page('BU5Ymvjl');
	const other = page('Xy12_-aB');
	assert.equal(first.brotli, other.brotli, 'a chunk hash change moves no measured brotli bytes');
	assert.notEqual(first.hash, other.hash, 'the raw content hash still sees the different bytes');
});

test('a package dist that is missing or older than its source or build config is stale (#2559)', () => {
	const root = mkdtempSync(join(tmpdir(), 'size-stale-'));
	const pkg = 'packages/core';
	const pkgDir = join(root, pkg);
	mkdirSync(join(pkgDir, 'src'), { recursive: true });
	mkdirSync(join(pkgDir, 'dist'), { recursive: true });
	const source = join(pkgDir, 'src/index.ts');
	const output = join(pkgDir, 'dist/index.js');
	const manifest = join(pkgDir, 'package.json');
	const config = join(pkgDir, 'tsdown.config.ts');
	writeFileSync(source, 'export const a = 1;');
	writeFileSync(output, 'export const a = 1;');
	writeFileSync(manifest, '{"name":"@ogygia/core"}');
	const at = (file: string, ms: number) => utimesSync(file, new Date(ms), new Date(ms));

	assert.deepEqual(stale_builds(root, [pkg]), [`${pkg}: its dist is missing`]);
	at(manifest, 100);
	at(source, 1000);
	at(output, 2000);
	assert.deepEqual(stale_builds(root, [pkg]), []);
	at(source, 3000);
	assert.deepEqual(stale_builds(root, [pkg]), [
		`${pkg}: its dist is stale: ${pkg}/src/index.ts is newer than ${pkg}/dist/index.js`
	]);
	at(source, 1000);
	writeFileSync(config, 'export default {};');
	at(config, 4000);
	assert.deepEqual(stale_builds(root, [pkg]), [
		`${pkg}: its dist is stale: ${pkg}/tsdown.config.ts is newer than ${pkg}/dist/index.js`
	]);
	assert.equal(stale_builds(root, ['packages/missing']).length, 0, 'a package not here is skipped');
});

test('the size gate masks chunk hashes before compressing and refuses a stale dist (#2559)', () => {
	const gate = readFileSync(join(REPO, 'apps/palaestra/e2e/bundle-size.ts'), 'utf8');
	assert.match(gate, /\bmask_chunk_hashes\(/);
	assert.match(gate, /\bstale_builds\(/);
});
