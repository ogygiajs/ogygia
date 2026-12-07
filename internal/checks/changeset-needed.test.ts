// The changeset check (./changeset-needed.ts): each plant is a real git repository with a base
// commit and one change on top. Run by plain node: `node --test internal/checks/changeset-needed.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import * as check from './changeset-needed.ts';
import { changeset_problems, find_base, git_change, type Change } from './changeset-needed.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function changeset(pkg: string): string {
	return dedent`
		---
		'${pkg}': patch
		---

		A plain sentence for users.
	`;
}

const CORE = {
	name: '@ogygia/core',
	version: '0.18.1',
	files: ['dist', 'README.md', 'ambient.d.ts', 'virtual'],
	dependencies: { svelte: 'catalog:', magic: 'catalog:tools' },
	devDependencies: { vitest: 'catalog:' }
};
const BASE_FILES: Record<string, string> = {
	'packages/core/package.json': JSON.stringify(CORE, null, '\t'),
	'packages/core/src/index.ts': 'export const a = 1;\n',
	'packages/core/src/index.test.ts': 'a test\n',
	'packages/core/test/a.test.ts': 'a test\n',
	'packages/core/bench/a.bench.ts': 'a bench\n',
	'packages/core/README.md': '# core\n',
	'packages/core/ambient.d.ts': 'declare module "x";\n',
	'packages/core/virtual/a.js': 'export {};\n',
	'packages/core/tsdown.config.ts': dedent`
		import { library } from '@ogygia/config/tsdown';
		import { core_macros } from './macros.config.ts';
		export default library({ plugins: [core_macros()] });
	`,
	'packages/core/tsconfig.json': dedent`
		{
			// what tsdown's declarations read
			"extends": "../../tsconfig.base.json",
			"compilerOptions": { "strict": true, },
		}
	`,
	'tsconfig.base.json': '{ "compilerOptions": { "target": "esnext" } }\n',
	'packages/core/macros.config.ts':
		"export { package_macros as core_macros } from 'ogygia-internal-macros/plugin';\n",
	'packages/config/package.json': JSON.stringify({
		name: '@ogygia/config',
		private: true,
		exports: { './tsdown': './src/tsdown.ts', './vitest': './src/vitest.ts' }
	}),
	'packages/config/src/tsdown.ts': dedent`
		import { shared } from './shared.ts';
		export const library = shared;
	`,
	'packages/config/src/shared.ts': 'export const shared = (x) => x;\n',
	'packages/config/src/vitest.ts': 'export const tests = 1;\n',
	'internal/macros/package.json': JSON.stringify({
		name: 'ogygia-internal-macros',
		private: true,
		exports: { './plugin': { default: './src/plugin.ts' } }
	}),
	'internal/macros/src/plugin.ts': dedent`
		import { names } from './names.ts';
		export const package_macros = () => names;
	`,
	'internal/macros/src/names.ts': 'export const names = [];\n',
	'internal/macros/src/unused.ts': 'export const unused = 1;\n',
	'packages/core/e2e/app/package.json': JSON.stringify({
		name: 'core-e2e',
		private: true
	}),
	'packages/core/e2e/app/src/a.ts': 'x\n',
	'packages/router/package.json': JSON.stringify({
		name: '@ogygia/router',
		files: ['dist']
	}),
	'packages/router/src/index.ts': 'export const b = 1;\n',
	'packages/tooling/package.json': JSON.stringify({
		name: '@ogygia/tooling',
		private: true
	}),
	'packages/tooling/src/index.ts': 'x\n',
	'internal/sim/src/a.ts': 'x\n',
	'apps/docs/src/a.ts': 'x\n',
	'pnpm-workspace.yaml': dedent`
			catalog:
			  svelte: 5.0.0
			  vitest: 4.0.0
			catalogs:
			  tools:
			    magic: 1.0.0
		`,
	'.changeset/README.md': '# changesets\n',
	'.changeset/old.md': changeset('@ogygia/core')
};

type Edit = Record<string, string | null>;

/** A scratch repository at `main` with `base` committed; `steps` runs git and writes files in it,
 *  then `read` gets the change against `main`. */
function scratch<T>(
	steps: (git: (...args: string[]) => string, write: (files: Edit) => void) => void,
	read: (change: Change) => T,
	base: Record<string, string> = BASE_FILES
): T {
	const dir = mkdtempSync(path.join(tmpdir(), 'changeset-needed-'));
	const run = (...args: string[]) =>
		execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
	const write = (files: Edit) => {
		for (const [file, text] of Object.entries(files)) {
			const at = path.join(dir, file);
			if (text === null) rmSync(at);
			else {
				mkdirSync(path.dirname(at), { recursive: true });
				writeFileSync(at, text);
			}
		}
	};
	try {
		run('init', '-q', '-b', 'main');
		run('config', 'user.email', 'test@example.com');
		run('config', 'user.name', 'test');
		write(base);
		run('add', '-A');
		run('commit', '-q', '-m', 'base');
		steps(run, write);
		return read(git_change(dir, 'main'));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** A repository with `base` on `main` and on branch `work`, then each step committed on `work` with
 *  its message, then `uncommitted` left in the working tree. */
function planted<T>(
	steps: ReadonlyArray<{ edit: Edit; message?: string }>,
	uncommitted: Edit,
	read: (change: Change) => T,
	base: Record<string, string> = BASE_FILES
): T {
	return scratch(
		(git, write) => {
			git('checkout', '-q', '-b', 'work');
			for (const { edit, message = 'change' } of steps) {
				write(edit);
				git('add', '-A');
				git('commit', '-q', '--allow-empty', '-m', message);
			}
			write(uncommitted);
		},
		read,
		base
	);
}

/** The problems for `edit` on top of the base, committed with `message` (or left uncommitted). */
function plant(
	edit: Edit,
	{ message = 'change', commit = true }: { message?: string; commit?: boolean } = {}
): string[] {
	return planted(commit ? [{ edit, message }] : [], commit ? {} : edit, changeset_problems);
}

const MISSING = (pkg: string, why: string) =>
	`${pkg} ships a change (${why}) and no changeset names it`;

test('a change to a package source with no changeset fails, naming the package and the file', () => {
	assert.deepEqual(plant({ 'packages/core/src/index.ts': 'export const a = 2;\n' }), [
		MISSING('@ogygia/core', 'packages/core/src/index.ts')
	]);
});

test('a changeset that names the package lets the change land', () => {
	assert.deepEqual(
		plant({
			'packages/core/src/index.ts': 'export const a = 2;\n',
			'.changeset/new.md': changeset('@ogygia/core')
		}),
		[]
	);
});

test('a changeset that names another package does not count for this one', () => {
	assert.deepEqual(
		plant({
			'packages/core/src/index.ts': 'export const a = 2;\n',
			'packages/router/src/index.ts': 'export const b = 2;\n',
			'.changeset/new.md': changeset('@ogygia/router')
		}),
		[MISSING('@ogygia/core', 'packages/core/src/index.ts')]
	);
});

test('a changeset already on the base does not count for a new change', () => {
	assert.deepEqual(plant({ 'packages/core/src/new.ts': 'x\n' }), [
		MISSING('@ogygia/core', 'packages/core/src/new.ts')
	]);
});

test('an uncommitted change and an untracked changeset are read like committed ones', () => {
	const edit = { 'packages/core/src/index.ts': 'export const a = 2;\n' };
	assert.deepEqual(plant(edit, { commit: false }), [
		MISSING('@ogygia/core', 'packages/core/src/index.ts')
	]);
	assert.deepEqual(
		plant({ ...edit, '.changeset/new.md': changeset('@ogygia/core') }, { commit: false }),
		[]
	);
});

test('a deleted source file ships a change too', () => {
	assert.deepEqual(plant({ 'packages/core/src/index.ts': null }), [
		MISSING('@ogygia/core', 'packages/core/src/index.ts')
	]);
});

test('a files entry, the build config and an install field of package.json ship', () => {
	const json = JSON.stringify({ ...CORE, exports: { '.': './dist/index.js' } });
	assert.deepEqual(
		plant({
			'packages/core/ambient.d.ts': 'declare module "y";\n',
			'packages/core/virtual/b.js': 'export {};\n',
			'packages/core/tsdown.config.ts': 'export default { minify: true };\n',
			'packages/core/package.json': json
		}),
		[
			MISSING(
				'@ogygia/core',
				'packages/core/ambient.d.ts, packages/core/package.json (a field an install reads), packages/core/tsdown.config.ts, packages/core/virtual/b.js'
			)
		]
	);
});

test('tests, benches, e2e apps, the README, private packages, apps and internal/ ship nothing', () => {
	assert.deepEqual(
		plant({
			'packages/core/src/index.test.ts': 'another test\n',
			'packages/core/test/a.test.ts': 'another test\n',
			'packages/core/bench/a.bench.ts': 'another bench\n',
			'packages/core/e2e/app/src/a.ts': 'y\n',
			'packages/core/README.md': '# core, said better\n',
			'packages/tooling/src/index.ts': 'y\n',
			'internal/sim/src/a.ts': 'y\n',
			'apps/docs/src/a.ts': 'y\n'
		}),
		[]
	);
});

test("a release's version bump and a dev-only dependency change ship nothing", () => {
	const json = JSON.stringify({
		...CORE,
		version: '0.19.0',
		devDependencies: { vitest: '^5' }
	});
	assert.deepEqual(plant({ 'packages/core/package.json': json, '.changeset/old.md': null }), []);
});

test('a catalog move reaches each package that installs that dependency, not one that only develops with it', () => {
	const yaml = dedent`
		catalog:
		  svelte: 5.1.0
		  vitest: 4.1.0
		catalogs:
		  tools:
		    magic: 2.0.0
	`;
	assert.deepEqual(plant({ 'pnpm-workspace.yaml': yaml }), [
		MISSING(
			'@ogygia/core',
			'pnpm-workspace.yaml (svelte: 5.0.0 → 5.1.0, in dependencies), pnpm-workspace.yaml (magic: 1.0.0 → 2.0.0, in dependencies)'
		)
	]);
	const dev_only = dedent`
		catalog:
		  svelte: 5.0.0
		  vitest: 4.1.0
		catalogs:
		  tools:
		    magic: 1.0.0
	`;
	assert.deepEqual(plant({ 'pnpm-workspace.yaml': dev_only }), []);
});

test('a commit trailer waives one package with its reason, and only that package', () => {
	const edit = {
		'packages/core/src/index.ts': 'export const a = 1; // a comment\n',
		'packages/router/src/index.ts': 'export const b = 2;\n'
	};
	assert.deepEqual(
		plant(edit, {
			message: dedent`
				refactor

				No-changeset: @ogygia/core -- a comment only
			`
		}),
		[MISSING('@ogygia/router', 'packages/router/src/index.ts')]
	);
});

test('a trailer with no reason waives nothing and is named', () => {
	assert.deepEqual(
		plant(
			{ 'packages/core/src/index.ts': 'export const a = 2;\n' },
			{
				message: dedent`
					refactor

					No-changeset: @ogygia/core
				`
			}
		),
		[
			'commit trailer `No-changeset: @ogygia/core` names no package and reason: write `No-changeset: <package> -- <reason>`',
			MISSING('@ogygia/core', 'packages/core/src/index.ts')
		]
	);
});

test('with no origin/main the base is local main, said out loud; with neither it fails', () => {
	const dir = mkdtempSync(path.join(tmpdir(), 'changeset-base-'));
	try {
		const run = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
		run('init', '-q', '-b', 'work');
		run(
			'-c',
			'user.email=t@example.com',
			'-c',
			'user.name=t',
			'commit',
			'-q',
			'--allow-empty',
			'-m',
			'x'
		);
		assert.match((find_base(dir, [], {}) as { error: string }).error, /git fetch origin main/);
		run('branch', 'main');
		const found = find_base(dir, [], {}) as { base: string; note: string };
		assert.equal(found.base, 'main');
		assert.match(found.note, /no origin\/main/);
		assert.deepEqual(find_base(dir, ['--base', 'abc'], {}), {
			base: 'abc',
			note: null
		});
		assert.deepEqual(find_base(dir, [], { OGYGIA_CHANGESET_BASE: 'def' }), {
			base: 'def',
			note: null
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('pnpm lint runs the check, and CI runs it against the pull request base in the plan job', () => {
	const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
		scripts: Record<string, string>;
	};
	assert.match(pkg.scripts.lint, /node internal\/checks\/changeset-needed\.ts/);
	const workflow = readFileSync(path.join(ROOT, '.github/workflows/e2e.yml'), 'utf8');
	const plan = workflow.slice(workflow.indexOf('\n  plan:'), workflow.indexOf('\n  check:'));
	assert.match(plan, /fetch-depth: 0/);
	assert.match(plan, /node internal\/checks\/changeset-needed\.ts --base "\$BASE_SHA"/);
});

test("CI's check job says it leaves the changeset check to the plan job", () => {
	const workflow = readFileSync(path.join(ROOT, '.github/workflows/e2e.yml'), 'utf8');
	const lint = workflow.slice(workflow.indexOf('- name: Lint (oxlint)'));
	assert.match(lint.slice(0, 200), /OGYGIA_CHANGESET_SKIP: \S/);
	const out = execFileSync('node', [path.join(ROOT, 'internal/checks/changeset-needed.ts')], {
		cwd: ROOT,
		encoding: 'utf8',
		env: { ...process.env, OGYGIA_CHANGESET_SKIP: 'the plan job runs it' }
	});
	assert.equal(out, 'changeset check skipped here: the plan job runs it\n');
});

const WAIVE_CORE = dedent`
	refactor

	No-changeset: @ogygia/core -- a comment only
`;
const READ_BY_BUILD = (file: string) => `${file} (its build reads it)`;

test('a file outside the package that its build config imports ships for that package', () => {
	assert.deepEqual(plant({ 'packages/config/src/tsdown.ts': 'export const library = 2;\n' }), [
		MISSING('@ogygia/core', READ_BY_BUILD('packages/config/src/tsdown.ts'))
	]);
	assert.deepEqual(plant({ 'packages/config/src/shared.ts': 'export const shared = 2;\n' }), [
		MISSING('@ogygia/core', READ_BY_BUILD('packages/config/src/shared.ts'))
	]);
	assert.deepEqual(plant({ 'internal/macros/src/names.ts': 'export const names = [1];\n' }), [
		MISSING('@ogygia/core', READ_BY_BUILD('internal/macros/src/names.ts'))
	]);
});

test('a file the build config imports from inside the package ships, as the config does', () => {
	assert.deepEqual(
		plant({
			'packages/core/macros.config.ts': 'export const core_macros = 2;\n'
		}),
		[MISSING('@ogygia/core', 'packages/core/macros.config.ts')]
	);
});

test('a file no build imports ships nothing, even in a package a build imports from', () => {
	assert.deepEqual(
		plant({
			'internal/macros/src/unused.ts': 'export const unused = 2;\n',
			'packages/config/src/vitest.ts': 'export const tests = 2;\n'
		}),
		[]
	);
});

test('a build import the check cannot follow fails, naming the import', () => {
	const config = dedent`
		import { x } from './missing.ts';
		export default x;
	`;
	assert.deepEqual(
		plant({
			'packages/core/tsdown.config.ts': config,
			'.changeset/new.md': changeset('@ogygia/core')
		}),
		[
			"packages/core/tsdown.config.ts imports './missing.ts', which the changeset check cannot find: fix it, or teach internal/checks/changeset-needed.ts to follow it"
		]
	);
});

test("in this repository every published package's build imports resolve, shared build files included", () => {
	const inputs = check.build_inputs(git_change(ROOT, 'HEAD'));
	const core = inputs.get('@ogygia/core');
	assert.ok(core, 'core has build inputs');
	for (const file of [
		'packages/core/tsdown.config.ts',
		'packages/core/macros.config.ts',
		'packages/config/src/tsdown.ts',
		'internal/macros/src/plugin.ts'
	])
		assert.ok(core.files.has(file), `core's build reads ${file}`);
	for (const [name, { files, unresolved }] of inputs) {
		assert.deepEqual(unresolved, [], `${name}'s build imports resolve`);
		const config = [...files].find((f) => f.endsWith('/tsdown.config.ts'));
		if (config && readFileSync(path.join(ROOT, config), 'utf8').includes("'@ogygia/config/tsdown'"))
			assert.ok(files.has('packages/config/src/tsdown.ts'), `${name}'s build reads library()`);
	}
});

test('only a real trailer waives: the same line in the middle of a commit body is prose', () => {
	assert.deepEqual(
		plant(
			{ 'packages/core/src/index.ts': 'export const a = 2;\n' },
			{
				message: dedent`
					feat

					No-changeset: trailers are new, and this paragraph says so.

					No-changeset: @ogygia/core -- quoted in a sentence about the format

					The last paragraph is prose, so the lines above are not trailers.
				`
			}
		),
		[MISSING('@ogygia/core', 'packages/core/src/index.ts')]
	);
});

test("a waiver covers only its own commit's changes, not a later commit to the same package", () => {
	const problems = planted(
		[
			{
				edit: {
					'packages/core/src/index.ts': 'export const a = 1; // a comment\n'
				},
				message: WAIVE_CORE
			},
			{
				edit: { 'packages/core/src/new.ts': 'export const added = 1;\n' },
				message: 'feat'
			}
		],
		{},
		changeset_problems
	);
	assert.equal(problems.length, 1);
	assert.match(
		problems[0],
		/^@ogygia\/core ships a change \(packages\/core\/src\/index\.ts, packages\/core\/src\/new\.ts\) and no changeset names it; the No-changeset trailer in [0-9a-f]{9} covers only its own commit, not [0-9a-f]{9}$/
	);
});

test('a waiver does not cover an uncommitted change to the same package', () => {
	const problems = planted(
		[
			{
				edit: {
					'packages/core/src/index.ts': 'export const a = 1; // a comment\n'
				},
				message: WAIVE_CORE
			}
		],
		{ 'packages/core/src/new.ts': 'export const added = 1;\n' },
		changeset_problems
	);
	assert.equal(problems.length, 1);
	assert.match(problems[0], /covers only its own commit, not the uncommitted change$/);
});

test('waivers in every commit that changes the package cover it', () => {
	const waive = WAIVE_CORE;
	assert.deepEqual(
		planted(
			[
				{
					edit: {
						'packages/core/src/index.ts': 'export const a = 1; // one\n'
					},
					message: waive
				},
				{
					edit: {
						'packages/core/src/index.ts': 'export const a = 1; // two\n'
					},
					message: waive
				}
			],
			{},
			changeset_problems
		),
		[]
	);
});

test('a deleted package is not asked for a changeset that cannot name it, and the output says so', () => {
	const report = planted(
		[
			{
				edit: {
					'packages/router/package.json': null,
					'packages/router/src/index.ts': null
				}
			}
		],
		{},
		(change) => check.changeset_report(change)
	);
	assert.deepEqual(report, {
		problems: [],
		notes: [
			'@ogygia/router: its package.json is gone (the package is deleted or renamed), so no changeset can name it and none is asked for'
		]
	});
});

test('editing an old changeset that already names the package does not cover a new change', () => {
	assert.deepEqual(
		plant({
			'packages/core/src/index.ts': 'export const a = 2;\n',
			'.changeset/old.md': changeset('@ogygia/core').replace('A plain', 'One plain')
		}),
		[MISSING('@ogygia/core', 'packages/core/src/index.ts')]
	);
});

/** A package whose build runs `library()` from `@ogygia/config/tsdown`, so an edit to
 *  `packages/config/src/shared.ts` reaches it. */
const BUILT_BY_CONFIG = (dir: string, name: string): Record<string, string> => ({
	[`packages/${dir}/package.json`]: JSON.stringify({ name, files: ['dist'] }),
	[`packages/${dir}/src/index.ts`]: 'export const x = 1;\n',
	[`packages/${dir}/tsdown.config.ts`]: dedent`
		import { library } from '@ogygia/config/tsdown';
		export default library({});
	`
});
const RELEASE_CONFIG = (config: Json) =>
	JSON.stringify({ baseBranch: 'main', ...config }, null, '\t');
type Json = Record<string, unknown>;
const GROUPED: Record<string, string> = {
	...BASE_FILES,
	...BUILT_BY_CONFIG('flags', '@ogygia/flags'),
	...BUILT_BY_CONFIG('machine', '@ogygia/machine'),
	...BUILT_BY_CONFIG('svelte-plugin', '@ogygia/tsdown-plugin-svelte'),
	...BUILT_BY_CONFIG('sandbox', '@ogygia/sandbox'),
	'.changeset/config.json': RELEASE_CONFIG({
		fixed: [['@ogygia/core', '@ogygia/flags', '@ogygia/machine']],
		linked: [],
		ignore: ['@ogygia/sandbox']
	})
};
const SHARED_EDIT = { 'packages/config/src/shared.ts': 'export const shared = (x) => [x];\n' };
const grouped = (edit: Edit, base: Record<string, string> = GROUPED) =>
	planted([{ edit }], {}, changeset_problems, base);

test('one changeset naming a member of a fixed group covers every member the change reaches', () => {
	assert.deepEqual(grouped({ ...SHARED_EDIT, '.changeset/new.md': changeset('@ogygia/core') }), [
		MISSING('@ogygia/tsdown-plugin-svelte', READ_BY_BUILD('packages/config/src/shared.ts'))
	]);
	assert.deepEqual(
		grouped({
			...SHARED_EDIT,
			'.changeset/new.md': changeset('@ogygia/machine'),
			'.changeset/plugin.md': changeset('@ogygia/tsdown-plugin-svelte')
		}),
		[]
	);
});

test('a package outside every fixed group still needs a changeset that names it', () => {
	assert.deepEqual(grouped(SHARED_EDIT), [
		MISSING('@ogygia/core', READ_BY_BUILD('packages/config/src/shared.ts')),
		MISSING('@ogygia/flags', READ_BY_BUILD('packages/config/src/shared.ts')),
		MISSING('@ogygia/machine', READ_BY_BUILD('packages/config/src/shared.ts')),
		MISSING('@ogygia/tsdown-plugin-svelte', READ_BY_BUILD('packages/config/src/shared.ts'))
	]);
	assert.deepEqual(
		grouped({ ...SHARED_EDIT, '.changeset/new.md': changeset('@ogygia/tsdown-plugin-svelte') }),
		[
			MISSING('@ogygia/core', READ_BY_BUILD('packages/config/src/shared.ts')),
			MISSING('@ogygia/flags', READ_BY_BUILD('packages/config/src/shared.ts')),
			MISSING('@ogygia/machine', READ_BY_BUILD('packages/config/src/shared.ts'))
		]
	);
});

test('an ignored package never needs a changeset', () => {
	assert.deepEqual(grouped({ 'packages/sandbox/src/index.ts': 'export const x = 2;\n' }), []);
	const by_pattern = {
		...GROUPED,
		'.changeset/config.json': RELEASE_CONFIG({ ignore: ['@ogygia/sand*'] })
	};
	assert.deepEqual(
		grouped({ 'packages/sandbox/src/index.ts': 'export const x = 2;\n' }, by_pattern),
		[]
	);
});

test('a linked group does not cover its members: changesets releases a linked package only when named', () => {
	const linked = {
		...GROUPED,
		'.changeset/config.json': RELEASE_CONFIG({
			fixed: [],
			linked: [['@ogygia/core', '@ogygia/flags']]
		})
	};
	assert.deepEqual(
		grouped(
			{
				'packages/flags/src/index.ts': 'export const x = 2;\n',
				'.changeset/new.md': changeset('@ogygia/core')
			},
			linked
		),
		[MISSING('@ogygia/flags', 'packages/flags/src/index.ts')]
	);
});

test('a .changeset/config.json the check cannot read fails the check', () => {
	assert.deepEqual(
		grouped({
			'packages/router/src/index.ts': 'export const b = 2;\n',
			'.changeset/new.md': changeset('@ogygia/router'),
			'.changeset/config.json': '{ "fixed": [['
		}),
		[
			'.changeset/config.json does not parse, so the check cannot tell which packages release together: fix it'
		]
	);
	assert.deepEqual(
		grouped({
			'packages/router/src/index.ts': 'export const b = 2;\n',
			'.changeset/new.md': changeset('@ogygia/router'),
			'.changeset/config.json': RELEASE_CONFIG({ fixed: ['@ogygia/core'] })
		}),
		[
			'.changeset/config.json: `fixed` is not a list of lists of package names, so the check cannot tell which packages release together: fix it'
		]
	);
	assert.deepEqual(
		grouped({
			'packages/router/src/index.ts': 'export const b = 2;\n',
			'.changeset/new.md': changeset('@ogygia/router'),
			'.changeset/config.json': RELEASE_CONFIG({ ignore: ['@ogygia/{a,b}'] })
		}),
		[
			'.changeset/config.json: `@ogygia/{a,b}` in `ignore` is a pattern the check cannot read, so the check cannot tell which packages release together: fix it'
		]
	);
});

test("in this repository one changeset for @ogygia/core covers a wire-markup.ts edit every fixed package's build reads", () => {
	const file = 'packages/core/src/wire-markup.ts';
	const real = (f: string) => {
		try {
			return readFileSync(path.join(ROOT, f), 'utf8');
		} catch {
			return null;
		}
	};
	const { listing } = git_change(ROOT, 'HEAD');
	const change = (extra: Record<string, string>): Change => {
		const files = [file, ...Object.keys(extra)];
		return {
			files,
			before: (f) => (f in extra ? null : f === file ? '' : real(f)),
			after: (f) => extra[f] ?? real(f),
			listing,
			commits: [{ sha: '0'.repeat(40), waivers: [], files, merge: false }],
			uncommitted: [],
			in_base: () => false,
			show: () => null
		};
	};
	const asked = changeset_problems(change({}));
	assert.ok(asked.length >= 16, `the edit reaches ${asked.length} packages`);
	assert.deepEqual(
		changeset_problems(change({ '.changeset/x.md': changeset('@ogygia/core') })),
		[]
	);
});

test('a fixed-group member whose own files change needs a changeset that names it; one for its group is not enough', () => {
	assert.deepEqual(
		grouped({
			'packages/flags/src/index.ts': 'export const x = 2;\n',
			'packages/machine/tsdown.config.ts': 'export default {};\n',
			'.changeset/new.md': changeset('@ogygia/core')
		}),
		[
			MISSING('@ogygia/flags', 'packages/flags/src/index.ts'),
			MISSING('@ogygia/machine', 'packages/machine/tsdown.config.ts')
		]
	);
});

test('a changeset naming the package that owns a shared build file covers every build that reads it, in its fixed group or not', () => {
	const base = {
		...GROUPED,
		'packages/svelte-plugin/tsdown.config.ts': dedent`
			import { wire } from '../core/src/wire.ts';
			export default wire;
		`,
		'packages/core/src/wire.ts': 'export const wire = 1;\n'
	};
	const edit = { 'packages/core/src/wire.ts': 'export const wire = 2;\n' };
	assert.deepEqual(grouped(edit, base), [
		MISSING('@ogygia/core', 'packages/core/src/wire.ts'),
		MISSING('@ogygia/tsdown-plugin-svelte', READ_BY_BUILD('packages/core/src/wire.ts'))
	]);
	assert.deepEqual(grouped({ ...edit, '.changeset/new.md': changeset('@ogygia/core') }, base), []);
});

/** Core's index.ts as 20 lines, with `edit` replacing some of them. */
const TWENTY = (edit: Record<number, string> = {}): string =>
	`${Array.from({ length: 20 }, (_, i) => edit[i] ?? `export const v${i} = ${i};`).join('\n')}\n`;

test('a stacked branch is not blamed for its squash-merged parent: only commits whose change is not in the base need a waiver', () => {
	const problems = scratch(
		(git, write) => {
			git('checkout', '-q', '-b', 'parent');
			write({
				'packages/core/src/index.ts': TWENTY({ 2: 'export const v2 = 22;' }),
				'.changeset/parent.md': changeset('@ogygia/core')
			});
			git('add', '-A');
			git('commit', '-q', '-m', 'fix(core): the parent');
			git('checkout', '-q', '-b', 'work');
			write({
				'packages/core/src/index.ts': TWENTY({
					2: 'export const v2 = 22;',
					17: 'export const v17 = 17; // a comment'
				})
			});
			git('add', '-A');
			git('commit', '-q', '-m', WAIVE_CORE);
			git('checkout', '-q', 'main');
			git('merge', '-q', '--squash', 'parent');
			git('commit', '-q', '-m', 'fix(core): the parent (#1)');
			git('checkout', '-q', 'work');
			git('merge', '-q', '--no-edit', 'main');
		},
		changeset_problems,
		{ ...BASE_FILES, 'packages/core/src/index.ts': TWENTY() }
	);
	assert.deepEqual(problems, []);
});

test('a waiver does not cover a later unwaived commit to the same file', () => {
	const problems = planted(
		[
			{
				edit: { 'packages/core/src/index.ts': 'export const a = 1; // a comment\n' },
				message: WAIVE_CORE
			},
			{
				edit: { 'packages/core/src/index.ts': 'export const a = 2; // a comment\n' },
				message: 'feat'
			}
		],
		{},
		changeset_problems
	);
	assert.equal(problems.length, 1);
	assert.match(problems[0], /covers only its own commit, not [0-9a-f]{9}$/);
});

const UNFOLLOWED = (what: string) =>
	`${what}: fix it, or teach internal/checks/changeset-needed.ts to follow it`;

test("a package's tsconfig and each tsconfig it extends in the repository are build inputs", () => {
	assert.deepEqual(
		plant({ 'packages/core/tsconfig.json': '{ "extends": "../../tsconfig.base.json" }\n' }),
		[MISSING('@ogygia/core', 'packages/core/tsconfig.json')]
	);
	assert.deepEqual(plant({ 'tsconfig.base.json': '{}\n' }), [
		MISSING('@ogygia/core', READ_BY_BUILD('tsconfig.base.json'))
	]);
	assert.deepEqual(
		plant({
			'packages/core/tsconfig.json': '{ "extends": "./missing.json" }\n',
			'.changeset/new.md': changeset('@ogygia/core')
		}),
		[
			UNFOLLOWED(
				"packages/core/tsconfig.json extends './missing.json', which the changeset check cannot find"
			)
		]
	);
	assert.deepEqual(
		plant({
			'packages/core/tsconfig.json': '{ "extends": "@tsconfig/strictest/tsconfig.json" }\n',
			'.changeset/new.md': changeset('@ogygia/core')
		}),
		[]
	);
});

test('a dynamic import is followed when its path is written out, and fails, naming it, when the check cannot read it', () => {
	const base = {
		...BASE_FILES,
		'packages/core/tsdown.config.ts': dedent`
			await import(\`./extra.ts\`);
			export default {};
		`,
		'packages/core/extra.ts': 'export const e = 1;\n'
	};
	assert.deepEqual(
		planted(
			[{ edit: { 'packages/core/extra.ts': 'export const e = 2;\n' } }],
			{},
			changeset_problems,
			base
		),
		[MISSING('@ogygia/core', 'packages/core/extra.ts')]
	);
	const computed = (arg: string) =>
		UNFOLLOWED(
			`packages/core/tsdown.config.ts imports a path it computes (\`${arg}\`), which the changeset check cannot follow`
		);
	const cases: ReadonlyArray<[string, string[]]> = [
		['name', [computed('name')]],
		['`./${name}.ts`', [computed('`./${name}.ts`')]],
		['`@ogygia/router/${name}`', [computed('`@ogygia/router/${name}`')]],
		['`some-lib/${name}.js`', []],
		[
			"'/abs/x.ts'",
			[
				UNFOLLOWED(
					"packages/core/tsdown.config.ts imports '/abs/x.ts', which the changeset check cannot find"
				)
			]
		]
	];
	for (const [arg, expected] of cases)
		assert.deepEqual(
			plant({
				'packages/core/tsdown.config.ts': dedent`
					const name = 'x';
					await import(${arg});
					export default {};
				`,
				'.changeset/new.md': changeset('@ogygia/core')
			}),
			expected,
			arg
		);
});

test("a build that reads another package's built dist is reached by that package's change; a type-only import reads nothing", () => {
	const router = (extra: Json) =>
		JSON.stringify({ name: '@ogygia/router', files: ['dist'], ...extra });
	const by_url = {
		...BASE_FILES,
		'packages/router/package.json': router({
			scripts: { build: 'tsdown && node scripts/bundle.ts' }
		}),
		'packages/router/scripts/bundle.ts':
			"export const at = new URL('../node_modules/@ogygia/core/dist/index.js', import.meta.url);\n"
	};
	const by_export = {
		...BASE_FILES,
		'packages/core/package.json': JSON.stringify({ ...CORE, exports: { '.': './dist/index.js' } }),
		'packages/router/tsdown.config.ts': dedent`
			import { a } from '@ogygia/core';
			export default a;
		`,
		'packages/core/tsdown.config.ts': dedent`
			import type { B } from '@ogygia/router';
			export default {};
		`
	};
	for (const base of [by_url, by_export]) {
		const edit = { 'packages/core/src/index.ts': 'export const a = 2;\n' };
		assert.deepEqual(planted([{ edit }], {}, changeset_problems, base), [
			MISSING('@ogygia/core', 'packages/core/src/index.ts'),
			MISSING('@ogygia/router', "packages/core/src/index.ts (its build reads @ogygia/core's dist)")
		]);
		assert.deepEqual(
			planted(
				[{ edit: { ...edit, '.changeset/new.md': changeset('@ogygia/core') } }],
				{},
				changeset_problems,
				base
			),
			[]
		);
	}
});

test("a merge's own edit needs a waiver on the merge itself; another commit's waiver does not cover it", () => {
	const merged = (message: string) =>
		scratch((git, write) => {
			git('checkout', '-q', '-b', 'work');
			write({ 'packages/core/src/index.ts': 'export const a = 1; // a comment\n' });
			git('add', '-A');
			git('commit', '-q', '-m', WAIVE_CORE);
			git('checkout', '-q', 'main');
			write({ 'apps/docs/src/a.ts': 'z\n' });
			git('add', '-A');
			git('commit', '-q', '-m', 'docs');
			git('checkout', '-q', 'work');
			git('merge', '-q', '--no-commit', 'main');
			write({ 'packages/core/src/merge.ts': 'export const m = 1;\n' });
			git('add', '-A');
			git('commit', '-q', '-m', message);
		}, changeset_problems);
	const problems = merged('Merge main');
	assert.equal(problems.length, 1);
	assert.match(problems[0], /covers only its own commit, not [0-9a-f]{9}$/);
	assert.deepEqual(
		merged(dedent`
			Merge main

			No-changeset: @ogygia/core -- an export nothing imports yet
		`),
		[]
	);
});

test('a trailer naming no package and no changed file waives nothing, and the output says so', () => {
	const report = planted(
		[
			{
				edit: { 'packages/core/src/index.ts': 'export const a = 2;\n' },
				message: dedent`
					refactor

					No-changeset: @ogygia/cor -- a typo
				`
			}
		],
		{},
		check.changeset_report
	);
	assert.deepEqual(report.problems, [MISSING('@ogygia/core', 'packages/core/src/index.ts')]);
	assert.match(
		report.notes.join('\n'),
		/^commit [0-9a-f]{9}: `No-changeset: @ogygia\/cor -- a typo` names no package and no file the change touches, so it waives nothing$/m
	);
});

test('a trailer can waive one shared build file for every package whose build reads it', () => {
	assert.deepEqual(
		planted(
			[
				{
					edit: SHARED_EDIT,
					message: dedent`
						refactor

						No-changeset: packages/config/src/shared.ts -- the same output, written shorter
					`
				}
			],
			{},
			changeset_problems,
			GROUPED
		),
		[]
	);
});

test('a ** in a .changeset/config.json name is a pattern the check cannot read', () => {
	assert.deepEqual(
		grouped({
			'packages/router/src/index.ts': 'export const b = 2;\n',
			'.changeset/new.md': changeset('@ogygia/router'),
			'.changeset/config.json': RELEASE_CONFIG({ ignore: ['@ogygia/**'] })
		}),
		[
			'.changeset/config.json: `@ogygia/**` in `ignore` is a pattern the check cannot read, so the check cannot tell which packages release together: fix it'
		]
	);
});

test('a change to .changeset/config.json is read from the change, and the output says so for its reviewer', () => {
	const report = planted(
		[
			{
				edit: {
					'packages/core/src/index.ts': 'export const a = 2;\n',
					'.changeset/config.json': RELEASE_CONFIG({ ignore: ['@ogygia/core'] })
				}
			}
		],
		{},
		check.changeset_report,
		GROUPED
	);
	assert.deepEqual(report, {
		problems: [],
		notes: [
			'.changeset/config.json changes here, and the check reads its new `fixed` and `ignore` lists: a reviewer checks them'
		]
	});
});

test('a commit that changes only package.json fields an install never reads needs no waiver', () => {
	const json = (extra: Json) => JSON.stringify({ ...CORE, ...extra }, null, '\t');
	const exports = { '.': './dist/index.js' };
	assert.deepEqual(
		planted(
			[
				{
					edit: { 'packages/core/package.json': json({ exports }) },
					message: dedent`
						refactor

						No-changeset: @ogygia/core -- the same files under an exports map
					`
				},
				{
					edit: { 'packages/core/package.json': json({ exports, scripts: { check: 'tsc' } }) },
					message: 'chore'
				}
			],
			{},
			changeset_problems
		),
		[]
	);
});
