import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const LOCKFILES: readonly string[] = [
	'pnpm-lock.yaml',
	'package-lock.json',
	'yarn.lock',
	'bun.lock',
	'bun.lockb'
];
const CONFIGS: readonly string[] = [
	'vite.config.ts',
	'vite.config.js',
	'vite.config.mjs',
	'vite.config.mts',
	'svelte.config.js',
	'svelte.config.ts',
	'svelte.config.mjs'
];

const fn_ids = new WeakMap<object, string>();
const installed = new Map<string, string>();

function hash(text: string | Buffer): string {
	return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/**
 * A stable text for a markdown config value: the same for the same code and options in every build,
 * different when either changes. A function is its name and the hash of its source; an object or
 * array is its parts, keys sorted; a Map or Set is its entries.
 */
export function cache_identity(value: unknown, seen: WeakSet<object> = new WeakSet()): string {
	if (typeof value === 'function') {
		let id = fn_ids.get(value);
		if (id === undefined) {
			id = `f:${value.name}#${hash(Function.prototype.toString.call(value))}`;
			fn_ids.set(value, id);
		}
		return id;
	}
	if (typeof value === 'bigint') return `${value}n`;
	if (value instanceof RegExp) return String(value);
	if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? String(value);
	if (seen.has(value)) return '~';
	seen.add(value);
	if (Array.isArray(value)) return `[${value.map((v) => cache_identity(v, seen)).join(',')}]`;
	if (value instanceof Map)
		return `Map[${[...value].map(([k, v]) => `${cache_identity(k, seen)}=>${cache_identity(v, seen)}`).join(',')}]`;
	if (value instanceof Set)
		return `Set[${[...value].map((v) => cache_identity(v, seen)).join(',')}]`;
	const keys = Object.keys(value).sort();
	return `{${keys.map((k) => `${k}:${cache_identity((value as Record<string, unknown>)[k], seen)}`).join(',')}}`;
}

/**
 * What the app installed and how it configured it: the nearest lockfile up from `from`, and the
 * Vite and Svelte config files in `from`. A plugin or Shiki upgrade changes the lockfile; an option
 * a plugin keeps in a closure changes the config file. Read once per folder in a process: a build
 * reads its app once, and a dev server restarts when its config or installs change.
 */
export function install_identity(from: string = process.cwd()): string {
	const known = installed.get(from);
	if (known !== undefined) return known;
	const parts: string[] = [];
	for (const name of CONFIGS) {
		const file = path.join(from, name);
		if (fs.existsSync(file)) parts.push(`${name}:${hash(fs.readFileSync(file))}`);
	}
	for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
		const lock = LOCKFILES.find((name) => fs.existsSync(path.join(dir, name)));
		if (lock) {
			parts.push(`${lock}:${hash(fs.readFileSync(path.join(dir, lock)))}`);
			break;
		}
		if (path.dirname(dir) === dir) break;
	}
	const identity = parts.join(',');
	installed.set(from, identity);
	return identity;
}
