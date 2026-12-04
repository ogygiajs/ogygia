import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { bridge } from '../bridge.ts';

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
	'vite.config.cjs',
	'vite.config.cts',
	'svelte.config.js',
	'svelte.config.ts',
	'svelte.config.mjs',
	'svelte.config.cjs'
];

function hash(text: string | Buffer): string {
	return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/**
 * Stable texts for markdown config values: the same for the same code and options in every build,
 * different when either changes. A function is its name and the hash of its own source (not the
 * helpers it calls from other files); an object or array is its parts, keys sorted; a Map or Set is
 * its entries. Its owner (a preprocessor, a snippet env) keeps one for its life, so a function's
 * source is hashed once.
 */
export class CacheIdentity {
	readonly #fn_ids = new WeakMap<object, string>();

	of(value: unknown, seen: WeakSet<object> = new WeakSet()): string {
		if (typeof value === 'function') {
			let id = this.#fn_ids.get(value);
			if (id === undefined) {
				id = `f:${value.name}#${hash(Function.prototype.toString.call(value))}`;
				this.#fn_ids.set(value, id);
			}
			return id;
		}
		if (typeof value === 'bigint') return `${value}n`;
		if (value instanceof RegExp) return String(value);
		if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? String(value);
		if (seen.has(value)) return '~';
		seen.add(value);
		if (Array.isArray(value)) return `[${value.map((v) => this.of(v, seen)).join(',')}]`;
		if (value instanceof Map)
			return `Map[${[...value].map(([k, v]) => `${this.of(k, seen)}=>${this.of(v, seen)}`).join(',')}]`;
		if (value instanceof Set) return `Set[${[...value].map((v) => this.of(v, seen)).join(',')}]`;
		const keys = Object.keys(value).sort();
		return `{${keys.map((k) => `${k}:${this.of((value as Record<string, unknown>)[k], seen)}`).join(',')}}`;
	}
}

/** One value's identity, with an identity of its own (a one-off read). */
export function cache_identity(value: unknown): string {
	return new CacheIdentity().of(value);
}

/**
 * What the app installed and how it configured it: the nearest lockfile up from `from`, and the
 * Vite and Svelte config files in `from`. A plugin or highlighter upgrade changes the lockfile; an
 * option a plugin keeps in a closure changes the config file. Reads the disk on each call: its
 * caller (a preprocessor, a snippet renderer) reads it once and keeps the answer for its own life,
 * so a dev server that restarts after a config edit reads it again.
 */
export function install_identity(from: string): string {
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
	return parts.join(',');
}

/** The app's install identity for the app being built: at the Vite root the `content()` plugin
 *  saw, else the process's folder (a preprocessor run outside Vite). */
export function app_identity(): string {
	return install_identity(bridge.root ?? process.cwd());
}
