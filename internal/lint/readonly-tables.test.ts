// `ogygia/readonly-tables` (./plugin.ts, #2599): a module-scope `const` Set, Map or array literal the
// module never mutates is typed ReadonlySet, ReadonlyMap or readonly T[]. Linted for real: files in
// a temporary tree, the repository's plugin.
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
function reported(rel: string, source: string): number[] {
	const dir = mkdtempSync(path.join(tmpdir(), 'og-readonly-tables-'));
	try {
		const file = path.join(dir, rel);
		mkdirSync(path.dirname(file), { recursive: true });
		writeFileSync(file, source);
		const config = path.join(dir, '.oxlintrc.json');
		writeFileSync(
			config,
			JSON.stringify({
				plugins: ['typescript'],
				jsPlugins: [path.join(ROOT, 'internal/lint/plugin.ts')],
				rules: { 'ogygia/readonly-tables': 'error' }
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
		return [...out.matchAll(/:(\d+):\d+: .* \[Error\/ogygia\(readonly-tables\)\]/g)].map((m) =>
			Number(m[1])
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const UNANNOTATED = dedent`
	export const ARRAY = [1, 2, 3];
	const SET = new Set<string>();
	const MAP = new Map<string, number>();
	const READONLY_ARRAY: readonly number[] = [1];
	const READONLY_SET: ReadonlySet<string> = new Set();
	const READONLY_MAP: ReadonlyMap<string, number> = new Map();
	const TUPLE = [1, 2] as const;
	const AS_READONLY = [1, 2] as readonly number[];
	const SATISFIES = [1] satisfies readonly number[];
`;

test('module tables the module never mutates must be Readonly*; readonly types and as const pass', () => {
	assert.deepEqual(reported('packages/demo/src/tables.ts', UNANNOTATED), [1, 2, 3]);
});

const MUTATED = dedent`
	const A = [1];
	A.push(2);
	const B = new Set<number>();
	B.add(1);
	const C = new Map<string, number>();
	C.set('a', 1);
	const D = [1, 2];
	D[0] = 3;
	const E = [1];
	E.length = 0;
	const F = [1];
	function add() { F.push(1); }
	const G = [1];
	const alias = G;
	alias.push(2);
	const H = [1];
	Object.assign(H, { 0: 2 });
	let I = [1];
	I = [2];
	const J = [1, 2];
	J[0]++;
	delete J[1];
`;

test('tables the module mutates directly, through an alias, or through a member are not reported', () => {
	assert.deepEqual(reported('packages/demo/src/mutated.ts', MUTATED), []);
});

test('module tables only: a const inside a function is not a module table', () => {
	const source = dedent`
		export function make() {
			const local = [1, 2];
			return local;
		}
		const MODULE = [1];
	`;
	assert.deepEqual(reported('packages/demo/src/local.ts', source), [5]);
});

test('legacy allowlist entries are scoped by file; the same table name elsewhere is reported', () => {
	assert.deepEqual(
		reported('packages/config/src/tsdown.ts', 'const SHARED: (string | RegExp)[] = [];\n'),
		[]
	);
	assert.deepEqual(
		reported('packages/demo/src/other.ts', 'const SHARED: (string | RegExp)[] = [];\n'),
		[1]
	);
});

test('outside package source is not linted', () => {
	assert.deepEqual(reported('apps/demo/src/tables.ts', UNANNOTATED), []);
});

test('a shadowed local or parameter does not hide a module table the module never mutates', () => {
	const source = dedent`
		const A = [1];
		const ALIAS = A;
		function by_param(A: number[]) {
			A.push(2);
		}
		function by_local() {
			const A = [2];
			A.push(3);
		}
		function by_alias_param(ALIAS: number[]) {
			ALIAS.push(4);
		}
		export { by_param, by_local, by_alias_param };
	`;
	assert.deepEqual(reported('packages/demo/src/shadow.ts', source), [1]);
});

test('Object.defineProperty, Reflect.set and Object.assign mutate a module table', () => {
	const source = dedent`
		const A = [1];
		Object.defineProperty(A, '0', { value: 2 });
		const B = [1];
		Reflect.set(B, 0, 2);
		const C = [1];
		Object.assign(C, { 0: 2 });
	`;
	assert.deepEqual(reported('packages/demo/src/object.ts', source), []);
});

test('a shadowed alias chain still marks the module table it reaches; a self-cycle reports the table', () => {
	const chain = dedent`
		const A = [1];
		const B = A;
		function f() {
			const A = B;
			A.push(2);
		}
	`;
	assert.deepEqual(reported('packages/demo/src/alias-chain.ts', chain), []);
	const cycle = dedent`
		const A = [1];
		function f() {
			const A = A;
		}
	`;
	assert.deepEqual(reported('packages/demo/src/self-cycle.ts', cycle), [1]);
});

test('a class static block binding shadows a module table of the same name', () => {
	const source = dedent`
		const A = [1];
		class C {
			static {
				const A = [2];
				A.push(3);
			}
		}
	`;
	assert.deepEqual(reported('packages/demo/src/static-block.ts', source), [1]);
});
