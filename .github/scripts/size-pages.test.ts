import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import { inline_scripts, page_apps, page_faults, PAGES, size_filters } from './size-pages.ts';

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
