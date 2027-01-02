// `ogygia/naming` (./plugin.ts, #2598): public entry exports are camelCase (classes and components
// PascalCase, module constants SCREAMING_SNAKE), internals snake_case, and public names say region,
// never island. Linted for real: files in a temporary tree, the repository's plugin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OXLINT = path.join(ROOT, 'node_modules/.bin/oxlint');

/** The lines of `source`, written at `rel` in a temporary package tree, the rule reports. */
function reported(
	rel: string,
	source: string,
	extra: Record<string, string> = {}
): { line: number; message: string }[] {
	const dir = mkdtempSync(path.join(tmpdir(), 'og-naming-'));
	try {
		for (const [name, text] of Object.entries(extra)) {
			const target = path.join(dir, name);
			mkdirSync(path.dirname(target), { recursive: true });
			writeFileSync(target, text);
		}
		const file = path.join(dir, rel);
		mkdirSync(path.dirname(file), { recursive: true });
		writeFileSync(file, source);
		const config = path.join(dir, '.oxlintrc.json');
		writeFileSync(
			config,
			JSON.stringify({
				plugins: ['typescript'],
				jsPlugins: [path.join(ROOT, 'internal/lint/plugin.ts')],
				rules: { 'ogygia/naming': 'error' }
			})
		);
		let out = '';
		try {
			out = execFileSync(OXLINT, ['-c', config, '--format', 'unix', file], {
				cwd: dir,
				encoding: 'utf8'
			});
		} catch (e) {
			out = String((e as { stdout?: string }).stdout ?? '');
		}
		return [...out.matchAll(/:(\d+):\d+: (.*) \[Error\/ogygia\(naming\)\]/g)].map((m) => ({
			line: Number(m[1]),
			message: m[2]!
		}));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const lines = (findings: { line: number }[]): number[] => findings.map((f) => f.line);

const PUBLIC = dedent`
	export function goodThing() {}
	export function bad_thing() {}
	export class GoodClass {}
	export class bad_class {}
	export const GOOD_CONST = 1;
	export const goodConst = 2;
	export const bad_const = 3;
	export type GoodType = string;
	export type bad_type = string;
	export interface GoodOptions {
		goodKey?: string;
		bad_key?: string;
		rootMargin?: string;
	}
`;

test('public entry exports are camelCase or PascalCase, module constants SCREAMING, option keys camelCase', () => {
	const findings = reported('packages/demo/src/index.ts', PUBLIC);
	assert.deepEqual(lines(findings), [2, 4, 7, 9, 12]);
	assert.match(findings[0]!.message, /bad_thing/);
});

const INTERNAL = dedent`
	function good_helper() {}
	function badHelper() {}
	const GOOD_CONST = 1;
	const good_const = () => 1;
	const badConst = 1;
	const MyClassAlias = class MyClass {};
	let good_let = 1;
	let badLet = 1;
	class Box {
		#good_field = 1;
		#badField = 2;
		readonly #alsoBad = 3;
	}

`;

test('non-exported functions, lets and # fields are snake_case; module consts SCREAMING or snake', () => {
	const findings = reported('packages/demo/src/helper.ts', INTERNAL);
	assert.deepEqual(lines(findings), [2, 5, 8, 11, 12]);
});

test('the legacy public entries stay exempt while a new bad name in a new file is reported', () => {
	const legacy = reported(
		'packages/compiler/src/index.ts',
		dedent`
			export function parse_module() {}
			export function bad_new_name() {}
		`
	);
	assert.deepEqual(lines(legacy), [2]);
});

const ISLAND = dedent`
	export function islandThing() {}
	export const islandValue = 'x';
	export interface PublicOptions {
		islandKey?: string;
		region?: string;
	}
	export class Lake {}
`;

test('a public export or option key that says island is reported; region passes', () => {
	const findings = reported('packages/demo/src/index.ts', ISLAND);
	assert.deepEqual(lines(findings), [1, 2, 4]);
	for (const finding of findings) assert.match(finding.message, /island/);
});

test('legacy island names are allowed only in their existing entry files, and case is still checked', () => {
	assert.deepEqual(
		reported('packages/compiler/src/index.ts', "export const islandId = 'x';\n"),
		[]
	);
	const moved = reported('packages/demo/src/index.ts', "export const islandId = 'x';\n");
	assert.equal(moved.length, 1);
	assert.match(moved[0]!.message, /says island/);
	const mixed = reported('packages/demo/src/index.ts', 'export function island_bad_name() {}\n');
	assert.equal(mixed.length, 1);
	assert.match(mixed[0]!.message, /is not camelCase or PascalCase/);
	assert.match(mixed[0]!.message, /says island/);
	const findings = reported(
		'packages/demo/src/index.ts',
		'export interface Options { islandKey?: string }\n'
	);
	assert.equal(findings.length, 1);
	assert.match(findings[0]!.message, /option key/);
});

test('export * barrels are traversed for public entry case checks', () => {
	const findings = reported('packages/demo/src/index.ts', "export * from './helper.ts';\n", {
		'packages/demo/src/helper.ts': dedent`
			export function bad_export() {}
			export function goodExport() {}
		`
	});
	assert.equal(findings.length, 1);
	assert.match(findings[0]!.message, /bad_export/);
	assert.equal(findings[0]!.line, 1);
});

test('package.json exports entries that say island are reported', () => {
	const findings = reported('packages/demo/src/index.ts', 'export const ok = 1;\n', {
		'packages/demo/package.json': JSON.stringify({
			name: 'demo',
			exports: { '.': './src/index.ts', './island': './src/index.ts' }
		})
	});
	assert.ok(findings.some((finding) => /package\.json exports entry/.test(finding.message)));
});

test('Kit-contract shims and generated wrapper names are allowlisted with their reasons', () => {
	assert.deepEqual(
		reported(
			'packages/core/src/shims/kit-remote/paths-internal-stub.ts',
			dedent`
				export const app_dir = '';
				export const query_map = {};
			`
		),
		[]
	);
	assert.deepEqual(
		reported(
			'packages/demo/src/wrapper.ts',
			'export const Wrapper = class OgygiaRegion__Wrapper {};\n'
		),
		[]
	);
});

test('components are PascalCase and their scripts follow the internal rules', () => {
	const good = reported(
		'packages/demo/src/GoodName.svelte',
		dedent`
			<script lang="ts">
				let good_value = $state(1);
				function good_helper() { return good_value; }
			</script>
		`
	);
	assert.deepEqual(good, []);
	const bad = reported(
		'packages/demo/src/bad_name.svelte',
		dedent`
			<script lang="ts">
				let badValue = $state(1);
				function badFn() { return badValue; }
			</script>
		`
	);
	assert.equal(bad.length, 3);
	assert.ok(bad.some((finding) => /bad_name.*PascalCase/.test(finding.message)));
	assert.ok(bad.some((finding) => /badValue/.test(finding.message)));
	assert.ok(bad.some((finding) => /badFn/.test(finding.message)));
});

test('outside package source is not linted', () => {
	assert.deepEqual(reported('apps/demo/src/index.ts', PUBLIC), []);
});

test('wildcard package.json exports mark matching source files as public entries', () => {
	const findings = reported(
		'packages/demo/src/sub/item.ts',
		dedent`
			export function bad_name() {}
			export function islandThing() {}
		`,
		{
			'packages/demo/package.json': JSON.stringify({
				name: '@ogygia/demo',
				exports: {
					'.': { default: './src/index.ts' },
					'./sub/*.ts': { default: './dist/sub/*.js' }
				}
			}),
			'packages/demo/src/index.ts': 'export const ok = 1;\n'
		}
	);
	assert.deepEqual(lines(findings), [1, 2]);
	assert.match(findings[0]!.message, /bad_name/);
	assert.match(findings[1]!.message, /islandThing/);
});

test('export * from a .js specifier resolves the matching .ts helper', () => {
	const findings = reported('packages/demo/src/index.ts', "export * from './helper.js';\n", {
		'packages/demo/src/helper.ts': dedent`
			export function bad_export() {}
			export function islandHelper() {}
		`
	});
	assert.equal(findings.length, 2);
	assert.match(findings[0]!.message, /bad_export/);
	assert.match(findings[1]!.message, /islandHelper/);
});

test("export * from a workspace package resolves that package's exports", () => {
	const findings = reported('packages/a/src/index.ts', "export * from '@ogygia/b';\n", {
		'packages/a/package.json': JSON.stringify({
			name: '@ogygia/a',
			exports: { '.': './src/index.ts' }
		}),
		'packages/b/package.json': JSON.stringify({
			name: '@ogygia/b',
			exports: { '.': './src/index.ts' }
		}),
		'packages/b/src/index.ts': dedent`
			export function bad_export() {}
			export function islandHelper() {}
		`
	});
	assert.equal(findings.length, 2);
	assert.match(findings[0]!.message, /bad_export/);
	assert.match(findings[1]!.message, /islandHelper/);
});
