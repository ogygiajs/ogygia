// The workspace-shape check (./workspace-shape.ts), on made-up workspaces and on this one.
// Run by plain node: `node --test internal/checks/workspace-shape.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	check_workspace,
	disk_workspace,
	workspace_globs,
	type Member
} from './workspace-shape.ts';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const member = (dir: string, json: Member['json']): Member => ({ dir, json });
/** One package, so a test of another rule is not a workspace with no packages. */
const ONE: Member[] = [member('packages/one', { name: 'one' })];

const forward_problems = (file: string, text: string): string[] =>
	check_workspace({
		files: [file],
		members: [
			member('packages/ogygia', {
				name: 'ogygia',
				dependencies: { '@ogygia/core': 'workspace:*', '@ogygia/compiler': 'workspace:*' }
			})
		],
		texts: { [file]: text }
	});

test('a dependency two members install takes the catalog version in both', () => {
	const problems = check_workspace({
		files: [],
		members: [
			member('packages/a', { name: 'a', dependencies: { walker: '^3.0.0' } }),
			member('apps/b', { name: 'b', devDependencies: { walker: 'catalog:' } }),
			member('apps/c', { name: 'c', dependencies: { lone: '^1.0.0' } })
		]
	});
	assert.deepEqual(problems, [
		'packages/a/package.json: "walker": "^3.0.0" is used by 2 members; take it from the catalog ("catalog:")'
	]);
});

test('members, local folders and peer ranges are not catalog versions', () => {
	const problems = check_workspace({
		files: [],
		members: [
			member('packages/a', {
				name: 'a',
				dependencies: { b: 'workspace:*', fixture: 'file:../deps/x' },
				peerDependencies: { svelte: '^5.0.0' }
			}),
			member('packages/b', {
				name: 'b',
				devDependencies: { fixture: 'file:../deps/x', a: 'workspace:*' },
				peerDependencies: { svelte: '>=5' }
			})
		]
	});
	assert.deepEqual(problems, []);
});

test('a tracked .mjs file fails', () => {
	assert.deepEqual(check_workspace({ files: ['internal/x/run.mjs'], members: ONE }), [
		'internal/x/run.mjs: a .mjs file; scripts are .ts, run by plain Node'
	]);
});

test('package code lives in src/, beside test/, e2e/, bench/ and scripts/', () => {
	const problems = check_workspace({
		files: [
			'packages/a/src/index.ts',
			'packages/a/test/a.test.ts',
			'packages/a/e2e/app/src/routes/+page.svelte',
			'packages/a/bench/a.bench.ts',
			'packages/a/scripts/build.ts',
			'packages/a/tsdown.config.ts',
			'packages/a/ambient.d.ts',
			'packages/a/virtual/boot.d.ts',
			'packages/a/README.md',
			'packages/a/lib/helper.ts',
			'packages/a/index.js'
		],
		members: ONE
	});
	assert.deepEqual(problems, [
		'packages/a/lib/helper.ts: package code outside src/ (or test/, e2e/, bench/, scripts/)',
		'packages/a/index.js: package code outside src/ (or test/, e2e/, bench/, scripts/)'
	]);
});

test('a dependency cycle between packages fails once; a devDependency back-edge does not', () => {
	const problems = check_workspace({
		files: [],
		members: [
			member('packages/a', { name: 'a', dependencies: { b: 'workspace:*' } }),
			member('packages/b', { name: 'b', peerDependencies: { c: 'workspace:*' } }),
			member('packages/c', { name: 'c', dependencies: { a: 'workspace:*' } }),
			member('packages/d', { name: 'd', dependencies: { a: 'workspace:*' } }),
			member('packages/e', { name: 'e', dependencies: { f: 'workspace:*' } }),
			member('packages/f', { name: 'f', devDependencies: { e: 'workspace:*' } })
		]
	});
	assert.deepEqual(problems, ['a dependency cycle between packages: a → b → c → a']);
});

test('the workspace globs read the same however the YAML quotes or orders them', () => {
	const want = ['packages/*', 'apps/*', '!apps/lab'];
	for (const yaml of [
		dedent`
			packages:
			  - 'packages/*'
			  - 'apps/*'
			  - '!apps/lab'
		`,
		dedent`
			packages:
			  - "packages/*"
			  - apps/*
			  - "!apps/lab"
		`,
		dedent`
			catalog:
			  vite: ^8.3.0
			packages:
			  # a comment between the globs
			  - packages/*
			  - 'apps/*'
			  - '!apps/lab'
		`
	])
		assert.deepEqual(workspace_globs(yaml), want, yaml);
	const no_packages = dedent`
		catalog:
		  vite: ^8.3.0
	`;
	assert.throws(() => workspace_globs(no_packages), /not a list of globs/);
});

test('a workspace with no packages/* member fails: the rules would read nothing', () => {
	assert.deepEqual(check_workspace({ files: [], members: [member('apps/a', { name: 'a' })] }), [
		'pnpm-workspace.yaml: no packages/* member found, so every rule would pass over nothing'
	]);
});

test('the root package.json is a member: a pin beside a catalog version fails', () => {
	const problems = check_workspace({
		files: [],
		members: [
			member('.', { name: 'root', devDependencies: { vite: '^8.0.0' } }),
			member('packages/a', { name: 'a', devDependencies: { vite: 'catalog:' } })
		]
	});
	assert.deepEqual(problems, [
		'./package.json: "vite": "^8.0.0" is used by 2 members; take it from the catalog ("catalog:")'
	]);
});

test('packages/ogygia depends only on @ogygia/core and @ogygia/compiler and forwards no plugin subpath', () => {
	const problems = check_workspace({
		files: ['packages/ogygia/src/index.ts', 'packages/ogygia/src/insights.ts'],
		members: [
			member('packages/ogygia', {
				name: 'ogygia',
				dependencies: {
					'@ogygia/core': 'workspace:*',
					'@ogygia/compiler': 'workspace:*',
					'@ogygia/insights': 'workspace:*'
				}
			}),
			member('packages/insights', { name: '@ogygia/insights' })
		],
		texts: {
			'packages/ogygia/src/index.ts': "export * from '@ogygia/core';\n",
			'packages/ogygia/src/insights.ts': "export * from '@ogygia/insights';\n"
		}
	});
	assert.deepEqual(problems, [
		'packages/ogygia/package.json: "@ogygia/insights": "workspace:*" in dependencies; ogygia depends only on @ogygia/core and @ogygia/compiler',
		'packages/ogygia/src/insights.ts: forwards to "@ogygia/insights"; no ogygia/* path forwards to a plugin package'
	]);
});

test('ogygia forwards to core and compiler only; devDependencies and peer ranges stay allowed', () => {
	const problems = check_workspace({
		files: ['packages/ogygia/src/index.ts', 'packages/ogygia/src/vite.ts'],
		members: [
			member('packages/ogygia', {
				name: 'ogygia',
				dependencies: { '@ogygia/core': 'workspace:*', '@ogygia/compiler': 'workspace:*' },
				devDependencies: { '@ogygia/config': 'workspace:*' },
				peerDependencies: { svelte: 'catalog:peers' }
			})
		],
		texts: {
			'packages/ogygia/src/index.ts': "export * from '@ogygia/core';\n",
			'packages/ogygia/src/vite.ts': "export * from '@ogygia/compiler/vite';\n"
		}
	});
	assert.deepEqual(problems, []);
});

test('ogygia depends only on core and compiler: a non-@ogygia runtime dependency fails', () => {
	const problems = check_workspace({
		files: [],
		members: [
			member('packages/ogygia', {
				name: 'ogygia',
				dependencies: {
					'@ogygia/core': 'workspace:*',
					'@ogygia/compiler': 'workspace:*',
					devalue: 'catalog:'
				},
				optionalDependencies: { picocolors: 'catalog:' }
			})
		]
	});
	assert.deepEqual(problems, [
		'packages/ogygia/package.json: "devalue": "catalog:" in dependencies; ogygia depends only on @ogygia/core and @ogygia/compiler',
		'packages/ogygia/package.json: "picocolors": "catalog:" in optionalDependencies; ogygia depends only on @ogygia/core and @ogygia/compiler'
	]);
});

test('ogygia peer ranges are allowed, but an @ogygia plugin peer fails', () => {
	const members = [
		member('packages/ogygia', {
			name: 'ogygia',
			dependencies: { '@ogygia/core': 'workspace:*', '@ogygia/compiler': 'workspace:*' },
			peerDependencies: { svelte: 'catalog:peers' }
		})
	];
	assert.deepEqual(check_workspace({ files: [], members }), []);
	const bad = check_workspace({
		files: [],
		members: [
			member('packages/ogygia', {
				name: 'ogygia',
				dependencies: { '@ogygia/core': 'workspace:*', '@ogygia/compiler': 'workspace:*' },
				peerDependencies: { '@ogygia/insights': 'workspace:*', svelte: 'catalog:peers' }
			}),
			member('packages/insights', { name: '@ogygia/insights' })
		]
	});
	assert.deepEqual(bad, [
		'packages/ogygia/package.json: "@ogygia/insights": "workspace:*" in peerDependencies; ogygia depends only on @ogygia/core and @ogygia/compiler'
	]);
});

test('a second forward on the same line is still read', () => {
	const problems = check_workspace({
		files: ['packages/ogygia/src/both.ts'],
		members: [
			member('packages/ogygia', {
				name: 'ogygia',
				dependencies: { '@ogygia/core': 'workspace:*', '@ogygia/compiler': 'workspace:*' }
			})
		],
		texts: {
			'packages/ogygia/src/both.ts':
				"export * from '@ogygia/core'; export * from '@ogygia/insights';\n"
		}
	});
	assert.deepEqual(problems, [
		'packages/ogygia/src/both.ts: forwards to "@ogygia/insights"; no ogygia/* path forwards to a plugin package'
	]);
});

test('forwards named only in comments are ignored', () => {
	const problems = check_workspace({
		files: ['packages/ogygia/src/index.ts'],
		members: [
			member('packages/ogygia', {
				name: 'ogygia',
				dependencies: { '@ogygia/core': 'workspace:*', '@ogygia/compiler': 'workspace:*' }
			})
		],
		texts: {
			'packages/ogygia/src/index.ts': dedent`
				// export * from '@ogygia/insights'; import('@ogygia/flags');
				/* require('@ogygia/devtools') */
				export * from '@ogygia/core';
			`
		}
	});
	assert.deepEqual(problems, []);
});

test('a // inside a quoted string does not hide a later forward', () => {
	const problems = check_workspace({
		files: ['packages/ogygia/src/index.ts'],
		members: [
			member('packages/ogygia', {
				name: 'ogygia',
				dependencies: { '@ogygia/core': 'workspace:*', '@ogygia/compiler': 'workspace:*' }
			})
		],
		texts: {
			'packages/ogygia/src/index.ts':
				"const url = 'http://example.com'; export * from '@ogygia/insights';\n"
		}
	});
	assert.deepEqual(problems, [
		'packages/ogygia/src/index.ts: forwards to "@ogygia/insights"; no ogygia/* path forwards to a plugin package'
	]);
});

test('a bare export does not swallow an import() or require() on the next line', () => {
	for (const text of [
		"export { foo }\nimport('@ogygia/insights')",
		"export { foo }\nrequire('@ogygia/insights')"
	])
		assert.deepEqual(
			forward_problems('packages/ogygia/src/x.ts', text),
			[
				'packages/ogygia/src/x.ts: forwards to "@ogygia/insights"; no ogygia/* path forwards to a plugin package'
			],
			text
		);
});

test('import() and require() inside template interpolations are read', () => {
	for (const text of [
		'const x = `${import("@ogygia/insights")}`;',
		'const x = `${require("@ogygia/insights")}`;'
	])
		assert.deepEqual(
			forward_problems('packages/ogygia/src/x.ts', text),
			[
				'packages/ogygia/src/x.ts: forwards to "@ogygia/insights"; no ogygia/* path forwards to a plugin package'
			],
			text
		);
});

test('AST specifier forms: static template, export type, TS import forms and string decoys', () => {
	const expected = [
		'packages/ogygia/src/x.ts: forwards to "@ogygia/insights"; no ogygia/* path forwards to a plugin package'
	];
	for (const text of [
		'const x = import(`@ogygia/insights`);',
		"export type * from '@ogygia/insights';",
		"import type { X } from '@ogygia/insights';",
		"type T = import('@ogygia/insights').X;",
		"import x = require('@ogygia/insights');"
	])
		assert.deepEqual(forward_problems('packages/ogygia/src/x.ts', text), expected, text);
	assert.deepEqual(
		forward_problems('packages/ogygia/src/x.ts', 'const s = "import(\'@ogygia/insights\')";'),
		[]
	);
});

test('a .svelte script forward to a plugin package is read', () => {
	assert.deepEqual(
		forward_problems(
			'packages/ogygia/src/Widget.svelte',
			"<script>import { x } from '@ogygia/insights';</script>\n<p>{x}</p>"
		),
		[
			'packages/ogygia/src/Widget.svelte: forwards to "@ogygia/insights"; no ogygia/* path forwards to a plugin package'
		]
	);
});

test('an unparseable forward file fails explicitly', () => {
	const problems = forward_problems('packages/ogygia/src/broken.ts', "export * from '");
	assert.equal(problems.length, 1);
	assert.match(problems[0]!, /^packages\/ogygia\/src\/broken\.ts: does not parse: /);
});

const APP_TSCONFIG = '{ "extends": "./.svelte-kit/tsconfig.json" }';
const generated_problems = (texts: Record<string, string>): string[] =>
	check_workspace({ files: Object.keys(texts), members: ONE, texts });

test('a test that imports from an app whose tsconfig svelte-kit sync writes fails, directly or through another file', () => {
	const problems = generated_problems({
		'packages/a/test/direct.test.ts': "import { x } from '../e2e/app/host.ts';",
		'packages/a/test/through.test.ts': "import { y } from '../e2e/pixels.ts';",
		'packages/a/e2e/pixels.ts': "export { x as y } from './app/host';",
		'packages/a/e2e/app/host.ts': 'export const x = 1;',
		'packages/a/e2e/app/tsconfig.json': APP_TSCONFIG
	});
	assert.deepEqual(problems, [
		'packages/a/test/direct.test.ts: imports packages/a/e2e/app/host.ts, whose tsconfig (packages/a/e2e/app/tsconfig.json) extends a file `svelte-kit sync` writes; move it out of the app',
		'packages/a/test/through.test.ts: imports packages/a/e2e/app/host.ts, whose tsconfig (packages/a/e2e/app/tsconfig.json) extends a file `svelte-kit sync` writes; move it out of the app'
	]);
});

test('a tsconfig that reaches the generated file through another is the same break', () => {
	const problems = generated_problems({
		'packages/a/test/a.test.ts': "await import('../e2e/app/lib/host.ts');",
		'packages/a/e2e/app/lib/host.ts': 'export const x = 1;',
		'packages/a/e2e/app/lib/tsconfig.json': '{ "extends": "../tsconfig.json" }',
		'packages/a/e2e/app/tsconfig.json': APP_TSCONFIG
	});
	assert.deepEqual(problems, [
		'packages/a/test/a.test.ts: imports packages/a/e2e/app/lib/host.ts, whose tsconfig (packages/a/e2e/app/lib/tsconfig.json) extends a file `svelte-kit sync` writes; move it out of the app'
	]);
});

test("an app's own tests, a node test, and a test's import beside the app are not breaks", () => {
	const problems = generated_problems({
		'apps/b/src/x.test.ts': "import { x } from './x.ts';",
		'apps/b/src/x.ts': 'export const x = 1;',
		'apps/b/tsconfig.json': APP_TSCONFIG,
		'scripts/c.test.ts':
			"import { test } from 'node:test'; import { x } from '../apps/b/src/x.ts';",
		'packages/a/test/a.test.ts': "import { y } from '../e2e/marks.ts';",
		'packages/a/e2e/marks.ts': 'export const y = 1;',
		'packages/a/e2e/tsconfig.json': '{ "extends": "@ogygia/tooling/tsconfig.e2e.json" }'
	});
	assert.deepEqual(problems, []);
});

test("this repository's workspace keeps its shape", () => {
	const ws = disk_workspace();
	assert.ok(ws.members.filter((m) => m.dir.startsWith('packages/')).length > 5);
	assert.deepEqual(check_workspace(ws), []);
});
