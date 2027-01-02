import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { REPO_ROOT } from '../src/heisenbench.ts';
import { tracked_files } from '../src/scope.ts';

const SRC = join(REPO_ROOT, 'internal/heisenbench/src');
const CALL = /\b(join|resolve)\s*\(/g;

/** The arguments of a call's argument list, split at top-level commas. */
function split_args(text: string): string[] {
	const args: string[] = [];
	let depth = 0;
	let quote: string | null = null;
	let escaped = false;
	let from = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i]!;
		if (quote) {
			if (escaped) escaped = false;
			else if (c === '\\') escaped = true;
			else if (c === quote) quote = null;
			continue;
		}
		if (c === "'" || c === '"' || c === '`') quote = c;
		else if (c === '(' || c === '[' || c === '{') depth++;
		else if (c === ')' || c === ']' || c === '}') depth--;
		else if (c === ',' && depth === 0) {
			args.push(text.slice(from, i).trim());
			from = i + 1;
		}
	}
	args.push(text.slice(from).trim());
	return args;
}

/** The string an argument is, or null when it is not a single string literal. */
function literal(arg: string): string | null {
	const m = /^(?:'([^'\\]*)'|"([^"\\]*)"|`([^`\\$]*)`)$/.exec(arg);
	return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

/** Every static `join`/`resolve` call anchored at `REPO_ROOT` or `REPO`: the repo-relative paths
 *  its literal arguments name. A call with any dynamic argument is not static. */
function rooted_static_paths(source: string): string[] {
	const out: string[] = [];
	for (const m of source.matchAll(CALL)) {
		const start = m.index + m[0].length;
		let depth = 1;
		let quote: string | null = null;
		let escaped = false;
		let end = -1;
		for (let i = start; i < source.length; i++) {
			const c = source[i]!;
			if (quote) {
				if (escaped) escaped = false;
				else if (c === '\\') escaped = true;
				else if (c === quote) quote = null;
				continue;
			}
			if (c === "'" || c === '"' || c === '`') quote = c;
			else if (c === '(') depth++;
			else if (c === ')' && --depth === 0) {
				end = i;
				break;
			}
		}
		if (end === -1) continue;
		const args = split_args(source.slice(start, end));
		if (args[0] !== 'REPO_ROOT' && args[0] !== 'REPO') continue;
		const parts: string[] = [];
		let static_call = args.length > 1;
		for (const arg of args.slice(1)) {
			const value = literal(arg);
			if (value === null) {
				static_call = false;
				break;
			}
			parts.push(value);
		}
		if (static_call) out.push(posix.normalize(parts.join('/')));
	}
	return out;
}

const tracked = new Set(tracked_files(REPO_ROOT).keys());
const trackedDirs = new Set<string>();
for (const file of tracked)
	for (let at = file.lastIndexOf('/'); at !== -1; at = file.lastIndexOf('/', at - 1))
		trackedDirs.add(file.slice(0, at));

/** Non-import runtime and enumeration paths a static anchor may still name. */
function allowed(file: string, target: string): boolean {
	if (target === 'node_modules' || target.startsWith('node_modules/')) return true;
	if (target === '.heisenbench' || target.startsWith('.heisenbench/')) return true;
	if (target === 'packages') return true;
	return file === 'internal/heisenbench/src/check.ts' && target === 'internal/heisenbench';
}

test('the scanner catches a static repo-root path in a snippet', () => {
	assert.deepEqual(rooted_static_paths(`const p = join(REPO_ROOT, 'internal/foo/bar.ts');`), [
		'internal/foo/bar.ts'
	]);
	assert.deepEqual(
		rooted_static_paths(`const p = resolve(REPO, 'packages', 'core', 'src/x.ts');`),
		['packages/core/src/x.ts']
	);
	assert.deepEqual(rooted_static_paths(`const p = join(REPO_ROOT, name);`), []);
});

test('no tracked repo path in the gate source is built by anchoring a static join or resolve at REPO_ROOT or REPO', () => {
	const offenders: string[] = [];
	for (const name of readdirSync(SRC)
		.filter((f) => f.endsWith('.ts'))
		.sort()) {
		const file = `internal/heisenbench/src/${name}`;
		for (const target of rooted_static_paths(readFileSync(join(SRC, name), 'utf8'))) {
			if (allowed(file, target)) continue;
			if (!tracked.has(target) && !trackedDirs.has(target)) continue;
			offenders.push(`${file}: ${target}`);
		}
	}
	assert.deepEqual(offenders, []);
});
