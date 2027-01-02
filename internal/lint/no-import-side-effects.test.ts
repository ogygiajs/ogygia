// `ogygia/no-import-side-effects` (./plugin.ts, #2602): modules in packages/*/src have no
// import-time side effects: no bare local `import '…'` and no top-level call statements, outside
// the rule's named-reason allowlist. Linted for real: files in a temporary tree, the repository's
// plugin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OXLINT = path.join(ROOT, 'node_modules/.bin/oxlint');

/** What the rule reports over `source` at `rel` in a temporary package tree. */
function reported(rel: string, source: string): { line: number; message: string }[] {
	const dir = mkdtempSync(path.join(tmpdir(), 'og-no-import-side-effects-'));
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
				rules: { 'ogygia/no-import-side-effects': 'error' }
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
		return [...out.matchAll(/:(\d+):\d+: (.*) \[Error\/ogygia\(no-import-side-effects\)\]/g)]
			.map((m) => ({ line: Number(m[1]), message: m[2]! }))
			.sort((a, b) => a.line - b.line);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const lines = (findings: { line: number }[]): number[] => findings.map((f) => f.line);

test('a bare local import is refused; named, package and type imports are not', () => {
	const findings = reported(
		'packages/demo/src/entry.ts',
		dedent`
			import './register.ts';
			import '../setup.js';
			import {} from './empty.ts';
			import { a } from './a.ts';
			import 'svelte';
			import type { T } from './types.ts';
			export * from './more.ts';
			export const x = a;
		`
	);
	assert.deepEqual(lines(findings), [1, 2, 3]);
	for (const finding of findings) assert.match(finding.message, /bare local import/);
});

test('a top-level call statement is refused, including wrapped calls and constructs', () => {
	const findings = reported(
		'packages/demo/src/entry.ts',
		dedent`
			declare function setup(): void;
			declare function other(): Promise<void>;
			declare const Thing: { new (): unknown };
			setup();
			setup?.();
			(setup as () => void)();
			void setup();
			await other();
			new Thing();
			setup(), 0;
		`
	);
	assert.deepEqual(lines(findings), [4, 5, 6, 7, 8, 9, 10]);
	for (const finding of findings) assert.match(finding.message, /top-level call/);
});

test('a top-level dynamic import or tagged template is refused', () => {
	const findings = reported(
		'packages/demo/src/entry.ts',
		dedent`
			import('./lazy.ts');
			tag\`template\`;
		`
	);
	assert.deepEqual(lines(findings), [1, 2]);
	for (const finding of findings) assert.match(finding.message, /top-level call/);
});

test('calls in declarations, functions and classes are not top-level call statements', () => {
	assert.deepEqual(
		reported(
			'packages/demo/src/helper.ts',
			dedent`
				declare function setup(): number;
				const value = setup();
				export function run(): number {
					setup();
					return setup();
				}
				export class A {
					m(): void {
						setup();
					}
				}
				const holder = { value: setup() };
				export { value, holder };
			`
		),
		[]
	);
});

test('package source everywhere is read, machine included, while outside it is not', () => {
	const source = dedent`
		import './side.ts';
		setup();
	`;
	assert.deepEqual(lines(reported('packages/machine/src/x.ts', source)), [1, 2]);
	for (const rel of [
		'apps/demo/src/x.ts',
		'packages/demo/test/x.ts',
		'packages/demo/e2e/x.ts',
		'internal/demo/x.ts',
		'packages/demo/src/types.d.ts'
	])
		assert.deepEqual(reported(rel, source), [], rel);
});

test('a rune module (.svelte.ts) is read; a component instance script keeps its calls but not a bare local import', () => {
	assert.deepEqual(lines(reported('packages/demo/src/store.svelte.ts', 'setup();\n')), [1]);
	const component = dedent`
		<script lang="ts">
			import { onMount } from 'svelte';
			import './side.ts';
			onMount(() => setup());
			setup();
		</script>
	`;
	assert.deepEqual(lines(reported('packages/demo/src/Thing.svelte', component)), [3]);
});

test("a component's module script is module scope, so its top-level call is refused", () => {
	const component = dedent`
		<script module lang="ts">
			setup();
		</script>
		<script lang="ts">
			other();
		</script>
	`;
	assert.deepEqual(lines(reported('packages/demo/src/Thing.svelte', component)), [2]);
});

test('existing side-effect sites stay allowed by file and name, and a new call is still refused', () => {
	assert.deepEqual(reported('packages/flags/src/browser.ts', 'guard();\n'), []);
	assert.deepEqual(
		lines(
			reported(
				'packages/flags/src/browser.ts',
				dedent`
					guard();
					other();
				`
			)
		),
		[2]
	);
	assert.deepEqual(
		lines(
			reported(
				'packages/flags/src/browser.ts',
				dedent`
					guard(), other();
					other(), guard();
					guard(), guard();
					guard(), import('./lazy.ts');
					guard(), tag\`template\`;
				`
			)
		),
		[1, 2, 4, 5]
	);
	assert.deepEqual(reported('packages/demo/src/other.ts', 'guard();\n'), [
		{
			line: 1,
			message:
				'A top-level call runs when the module loads (an import-time side effect): move it inside the function that needs it, or say why it stays on the line before: `// oxlint-disable-next-line ogygia/no-import-side-effects -- <why>`.'
		}
	]);
	assert.deepEqual(
		reported(
			'packages/devtools/src/profiler/ui/Shell.svelte',
			dedent`
				<script lang="ts">
					import './profiler.css?inline';
				</script>
			`
		),
		[]
	);
	assert.deepEqual(
		lines(
			reported(
				'packages/devtools/src/profiler/ui/Shell.svelte',
				dedent`
					<script lang="ts">
						import './other.css';
					</script>
				`
			)
		),
		[2]
	);
});

test('a reasoned directive on the line before allows a site', () => {
	assert.deepEqual(
		reported(
			'packages/demo/src/directive.ts',
			dedent`
				// oxlint-disable-next-line ogygia/no-import-side-effects -- the manifest registers itself
				setup();
				// oxlint-disable-next-line ogygia/no-import-side-effects -- the stylesheet is the point
				import './side.ts';
				// oxlint-disable-next-line ogygia/no-import-side-effects -- a lazily registered plugin
				import('./lazy.ts');
				// oxlint-disable-next-line ogygia/no-import-side-effects -- a template tag that registers itself
				tag\`template\`;
			`
		),
		[]
	);
});
