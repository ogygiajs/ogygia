import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseSync } from 'rolldown/utils';
import { parse } from 'yaml';
import { check_args } from '../../.github/scripts/ci-plan-inputs.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const E2E = parse(readFileSync(path.join(ROOT, '.github/workflows/e2e.yml'), 'utf8')) as {
	jobs: Record<string, { steps?: { name?: string; run?: string; 'working-directory'?: string }[] }>;
};

type DryTask = {
	task: string;
	taskId: string;
	command?: string;
	directory: string;
	inputs?: Record<string, string>;
	dependencies?: string[];
};

type DryPlan = {
	globalCacheInputs?: { files?: Record<string, string> };
	tasks?: DryTask[];
};

/** A turbo dry run's plan. */
function dry_plan(cmd: string, args: string[]): DryPlan {
	return JSON.parse(execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }));
}

/** The `check` task ids of a turbo dry run. */
function check_tasks(cmd: string, args: string[]): string[] {
	const plan = dry_plan(cmd, args);
	return (plan.tasks ?? [])
		.filter((t) => t.task === 'check' && t.command !== '<NONEXISTENT>')
		.map((t) => t.taskId)
		.sort();
}

/** A step's command with the flags that only change how it runs (not what) taken out. */
function what_runs(run: string): string[] {
	const line = run.split('\n')[0]!.split('>')[0]!.trim();
	return line
		.split(/\s+/)
		.filter((w) => w !== '--silent' && w !== '--dry=json' && !w.startsWith('--concurrency='));
}

test("the check job's Plan and Type-check steps run the very same command, so a filter added to one fails here", () => {
	const steps = E2E.jobs.check!.steps!;
	const plan = steps.find((s) => s.name === 'Plan')?.run ?? '';
	const runs = steps.find((s) => s.name?.startsWith('Type-check (build:lib'))?.run ?? '';
	assert.deepEqual(what_runs(plan), what_runs(runs));
	assert.deepEqual(what_runs(runs), ['pnpm', 'run', 'check']);
});

test('the root check script takes --dry=json and its plan parses, with every internal package it checks', () => {
	const tasks = check_tasks('pnpm', ['--silent', 'run', 'check', '--dry=json']);
	assert.ok(tasks.length > 0);
	assert.ok(tasks.includes('ogygia-internal-macros#check'), tasks.join(', '));
});

test("ci-plan's check tasks are exactly the root check script's, so a PR touching only internal/macros still plans check", () => {
	assert.deepEqual(
		check_tasks('pnpm', ['exec', 'turbo', 'run', 'check', ...check_args(), '--dry=json']),
		check_tasks('pnpm', ['--silent', 'run', 'check', '--dry=json'])
	);
});

test('the bench type check is no turbo task: a plain turbo run check would cache it on the bench package alone and replay a stale pass', () => {
	const all = check_tasks('pnpm', ['exec', 'turbo', 'run', 'check', '--dry=json']);
	assert.deepEqual(
		all.filter((t) => t.startsWith('ogygia-internal-heisenbench#')),
		[]
	);
});

test("core's check and test hash the flow notes and their drawer, which flow-docs.test.ts reads, so a PR that changes only a note runs it (#2708)", () => {
	const drawer = 'internal/checks/flow-graphs.ts';
	const read = [
		drawer,
		...[...readFileSync(path.join(ROOT, drawer), 'utf8').matchAll(/note: '([^']+)'/g)].map(
			(m) => m[1]!
		)
	];
	assert.ok(read.length > 1, 'flow-graphs.ts names its notes');
	const plan = dry_plan('pnpm', [
		'exec',
		'turbo',
		'run',
		'check',
		'test',
		'--filter=@ogygia/core',
		'--dry=json'
	]);
	for (const id of ['@ogygia/core#check', '@ogygia/core#test']) {
		const task = plan.tasks!.find((t) => t.taskId === id)!;
		const inputs = new Set(
			Object.keys(task.inputs ?? {}).map((f) => path.normalize(path.join(task.directory, f)))
		);
		assert.deepEqual(
			read.filter((f) => !inputs.has(f)),
			[],
			`${id} does not hash what flow-docs.test.ts reads`
		);
	}
});

type AstNode = { type: string; [key: string]: unknown };

const is_ast = (node: unknown): node is AstNode =>
	typeof node === 'object' &&
	node !== null &&
	typeof (node as { type?: unknown }).type === 'string';

function walk_ast(node: unknown, visit: (node: AstNode) => void, seen = new Set<object>()): void {
	if (Array.isArray(node)) {
		for (const child of node) walk_ast(child, visit, seen);
		return;
	}
	if (!is_ast(node) || seen.has(node)) return;
	seen.add(node);
	visit(node);
	for (const value of Object.values(node)) {
		if (typeof value === 'object' && value !== null) walk_ast(value, visit, seen);
	}
}

/** A string literal's value, or a template literal's when it has no expressions. */
function string_literal(node: unknown): string | undefined {
	if (!is_ast(node)) return undefined;
	if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
	if (node.type === 'TemplateLiteral') {
		const expressions = node.expressions;
		if (Array.isArray(expressions) && expressions.length === 0) {
			const quasis = node.quasis as Array<{ value?: { cooked?: unknown } }> | undefined;
			const cooked = quasis?.[0]?.value?.cooked;
			if (typeof cooked === 'string') return cooked;
		}
	}
	return undefined;
}

function identifier_name(node: unknown): string | undefined {
	return is_ast(node) && node.type === 'Identifier' && typeof node.name === 'string'
		? node.name
		: undefined;
}

function callee_name(node: unknown): string | undefined {
	if (!is_ast(node)) return undefined;
	const named = identifier_name(node);
	if (named !== undefined) return named;
	if (node.type !== 'MemberExpression' || node.computed) return undefined;
	return identifier_name(node.property);
}

/** The property of an `import.meta` member expression (`dirname`, `filename` or `url`). */
function import_meta_property(node: unknown): string | undefined {
	if (!is_ast(node) || node.type !== 'MemberExpression' || node.computed) return undefined;
	const object = node.object;
	if (!is_ast(object) || object.type !== 'MetaProperty') return undefined;
	const meta = object.meta;
	const property = object.property;
	if (identifier_name(meta) !== 'import' || identifier_name(property) !== 'meta') return undefined;
	return identifier_name(node.property);
}

const is_import_meta_url = (node: unknown): boolean => import_meta_property(node) === 'url';

/** A constant path expression a test writes, evaluated from `file`'s location and the root names. */
function eval_path(node: unknown, file: string, roots: ReadonlySet<string>): string | undefined {
	const literal = string_literal(node);
	if (literal !== undefined) return literal;
	if (!is_ast(node)) return undefined;
	const meta = import_meta_property(node);
	if (meta === 'dirname') return path.dirname(file);
	if (meta === 'filename') return file;
	const name = identifier_name(node);
	if (name !== undefined && roots.has(name)) return ROOT;
	if (node.type === 'NewExpression') {
		const args = Array.isArray(node.arguments) ? node.arguments : [];
		if (callee_name(node.callee) === 'URL' && is_import_meta_url(args[1])) {
			const first = string_literal(args[0]);
			if (first !== undefined) return path.resolve(path.dirname(file), first);
		}
		return undefined;
	}
	if (node.type !== 'CallExpression') return undefined;
	const call = callee_name(node.callee);
	const args = Array.isArray(node.arguments) ? node.arguments : [];
	if (call === 'fileURLToPath' && args.length === 1) {
		const value = eval_path(args[0], file, roots);
		return value === undefined ? undefined : path.resolve(value);
	}
	if (call === 'dirname' && args.length === 1) {
		const value = eval_path(args[0], file, roots);
		return value === undefined ? undefined : path.dirname(value);
	}
	if ((call === 'join' || call === 'resolve') && args.length > 0) {
		const values = args.map((arg) => eval_path(arg, file, roots));
		if (values.every((value): value is string => value !== undefined))
			return call === 'join' ? path.join(...values) : path.resolve(...values);
	}
	return undefined;
}

const ROOT_NAMES: ReadonlySet<string> = new Set(['ROOT', 'REPO_ROOT', 'root', 'repoRoot']);

/** A `join`/`resolve` whose first argument resolves to the repository root and the rest are literals. */
function root_join_literal(node: unknown, roots: ReadonlySet<string>): string | undefined {
	if (!is_ast(node) || node.type !== 'CallExpression') return undefined;
	const name = callee_name(node.callee);
	if (name !== 'join' && name !== 'resolve') return undefined;
	const args = Array.isArray(node.arguments) ? node.arguments : [];
	const first = args[0];
	const first_name = identifier_name(first);
	if (first_name === undefined || !roots.has(first_name)) return undefined;
	const parts = args.slice(1).map(string_literal);
	if (parts.length === 0 || parts.some((part) => part === undefined)) return undefined;
	return path.resolve(ROOT, ...(parts as string[]));
}

/** The repo-root names, literal path reads, and exact source path of one test file. */
function test_file_reads(file: string): Set<string> {
	const abs = path.join(ROOT, file);
	const { program, errors } = parseSync(abs, readFileSync(abs, 'utf8'));
	if (errors.length > 0) throw new Error(`${file} does not parse: ${errors[0]!.message}`);
	const roots = new Set<string>();
	const declarations: Array<{ name: string; init: unknown }> = [];
	const body = (program as unknown as { body?: unknown[] }).body ?? [];

	for (const stmt of body) {
		if (!is_ast(stmt) || stmt.type !== 'ImportDeclaration') continue;
		const source = string_literal(stmt.source);
		if (source === undefined || !source.startsWith('.')) continue;
		const specifiers = Array.isArray(stmt.specifiers) ? stmt.specifiers : [];
		for (const specifier of specifiers) {
			if (!is_ast(specifier) || specifier.type !== 'ImportSpecifier') continue;
			const local = identifier_name(specifier.local);
			const imported = identifier_name(specifier.imported);
			if (local === undefined || imported === undefined || !ROOT_NAMES.has(local)) continue;
			const module_file = path.resolve(path.dirname(abs), source);
			if (!existsSync(module_file)) continue;
			const imported_program = parseSync(module_file, readFileSync(module_file, 'utf8')).program;
			walk_ast(imported_program, (node) => {
				if (node.type !== 'ExportNamedDeclaration' || !is_ast(node.declaration)) return;
				if (node.declaration.type !== 'VariableDeclaration') return;
				const declarations = Array.isArray(node.declaration.declarations)
					? node.declaration.declarations
					: [];
				for (const declaration of declarations) {
					if (!is_ast(declaration) || declaration.type !== 'VariableDeclarator') continue;
					if (identifier_name(declaration.id) !== imported) continue;
					const value = eval_path(declaration.init, module_file, new Set());
					if (value !== undefined && path.resolve(value) === ROOT) roots.add(local);
				}
			});
		}
	}

	walk_ast(program, (node) => {
		if (node.type !== 'VariableDeclarator') return;
		const name = identifier_name(node.id);
		if (name !== undefined && ROOT_NAMES.has(name)) declarations.push({ name, init: node.init });
	});
	for (const { name, init } of declarations) {
		const value = eval_path(init, abs, roots);
		if (value !== undefined && path.resolve(value) === ROOT) roots.add(name);
	}

	const assigned = new Map<string, string>();
	walk_ast(program, (node) => {
		const target =
			node.type === 'VariableDeclarator'
				? identifier_name(node.id)
				: node.type === 'AssignmentExpression'
					? identifier_name(node.left)
					: undefined;
		if (target === undefined) return;
		const init = node.type === 'VariableDeclarator' ? node.init : node.right;
		const resolved = root_join_literal(init, roots);
		if (resolved !== undefined) assigned.set(target, resolved);
	});

	const reads = new Set<string>();
	walk_ast(program, (node) => {
		if (node.type === 'NewExpression') {
			const args = Array.isArray(node.arguments) ? node.arguments : [];
			if (callee_name(node.callee) === 'URL' && is_import_meta_url(args[1])) {
				const literal = string_literal(args[0]);
				if (literal !== undefined) reads.add(path.resolve(path.dirname(abs), literal));
			}
			return;
		}
		if (node.type !== 'CallExpression') return;
		const name = callee_name(node.callee);
		if (name !== 'readFileSync' && name !== 'readFile') return;
		const arg = (Array.isArray(node.arguments) ? node.arguments : [])[0];
		const direct = root_join_literal(arg, roots);
		const arg_name = identifier_name(arg);
		if (direct !== undefined) reads.add(direct);
		else if (arg_name !== undefined && assigned.has(arg_name)) reads.add(assigned.get(arg_name)!);
	});
	return reads;
}

/** A test read of a file that changing runs every job anyway, with the reason. */
function allowed_undeclared_read(file: string): string | undefined {
	if (file === 'turbo.json') return 'global Turbo config';
	if (
		file === '.github/workflows/e2e.yml' ||
		file === '.github/workflows/e2e-slice.yml' ||
		file.startsWith('.github/scripts/')
	)
		return 'graph_input';
	return undefined;
}

test("a test's literal repo read is hashed by its check and test tasks, or is a path that runs every job (#2708)", () => {
	const plan = dry_plan('pnpm', ['exec', 'turbo', 'run', 'check', 'test', '--dry=json']);
	const active = new Map(
		(plan.tasks ?? [])
			.filter((task) => task.command !== '<NONEXISTENT>')
			.map((task) => [task.taskId, task] as const)
	);
	const by_dir = new Map<string, string[]>();
	for (const task of active.values()) {
		if (task.task !== 'check' && task.task !== 'test') continue;
		const ids = by_dir.get(task.directory) ?? [];
		ids.push(task.taskId);
		by_dir.set(task.directory, ids);
	}
	const dirs = [...by_dir.keys()].filter((dir) => dir !== '').sort((a, b) => b.length - a.length);
	const cached = new Map<string, Set<string>>();
	const all_inputs = (taskId: string): Set<string> => {
		const hit = cached.get(taskId);
		if (hit !== undefined) return hit;
		const inputs = new Set(Object.keys(plan.globalCacheInputs?.files ?? {}));
		const seen = new Set<string>();
		const todo = [taskId];
		while (todo.length > 0) {
			const id = todo.pop()!;
			if (seen.has(id)) continue;
			seen.add(id);
			const task = active.get(id);
			if (task === undefined) continue;
			for (const f of Object.keys(task.inputs ?? {}))
				inputs.add(path.normalize(path.join(task.directory, f)));
			for (const dep of task.dependencies ?? []) todo.push(dep);
		}
		cached.set(taskId, inputs);
		return inputs;
	};
	const tracked = new Set(
		execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean)
	);
	const test_files = [...tracked].filter(
		(file) =>
			/\.(test|spec)\.[cm]?[jt]s$/.test(file) &&
			!file.split('/').includes('e2e') &&
			dirs.some((dir) => file.startsWith(`${dir}/`))
	);
	assert.ok(test_files.length > 0, 'no test files were scanned');
	const problems: string[] = [];
	for (const file of test_files) {
		const dir = dirs.find((candidate) => file.startsWith(`${candidate}/`))!;
		for (const read of test_file_reads(file)) {
			const rel = path.relative(ROOT, read).split(path.sep).join('/');
			if (!tracked.has(rel) || allowed_undeclared_read(rel) !== undefined) continue;
			for (const taskId of by_dir.get(dir)!) {
				if (rel.startsWith(`${active.get(taskId)!.directory}/`)) continue;
				if (!all_inputs(taskId).has(rel))
					problems.push(`${taskId} does not hash ${rel}, which ${file} reads`);
			}
		}
	}
	assert.deepEqual(problems.sort(), []);
});

/** The check tasks the root check script leaves out, each with the CI step that runs it instead:
 *  the step's working directory (or none) and a line of its `run`. */
const RUN_APART: ReadonlyMap<string, { dir?: string; run: string; why: string }> = new Map([
	[
		'ogygia-internal-formal#check',
		{
			run: 'pnpm --filter ogygia-internal-formal exec tsrs -p .',
			why: 'the formal-runner jobs run its type check and tests beside the models, which took the check job past its cap (#3112)'
		}
	],
	[
		'ogygia-internal-sim#check',
		{
			dir: 'internal/sim',
			run: 'pnpm run check',
			why: "its tests need the palaestra's sim builds, so the check job runs it after them"
		}
	]
]);

test('every task of a plain turbo run check is in the root check script, or run apart by a named CI step (#2677)', () => {
	const all = check_tasks('pnpm', ['exec', 'turbo', 'run', 'check', '--dry=json']);
	const root = new Set(check_tasks('pnpm', ['--silent', 'run', 'check', '--dry=json']));
	assert.deepEqual(
		all.filter((t) => !root.has(t) && !RUN_APART.has(t)),
		[],
		'a check task CI never runs: add its package to the root check script, or name the step that runs it in RUN_APART'
	);
	const steps = Object.values(E2E.jobs).flatMap((job) => job.steps ?? []);
	for (const [task, { dir, run }] of RUN_APART) {
		assert.ok(!root.has(task), `${task} is in the root check script now: take it out of RUN_APART`);
		assert.ok(
			steps.some(
				(s) =>
					s['working-directory'] === dir && (s.run ?? '').split('\n').some((l) => l.trim() === run)
			),
			`no step of e2e.yml runs ${task} (${run}${dir ? ` in ${dir}` : ''})`
		);
	}
});
