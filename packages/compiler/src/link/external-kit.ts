import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = '@sveltejs/kit';
const KIT_PAGE_PATH_RE = /^src\/runtime\/app\/(?:state|stores)(?:[/.]|$)/;
const NODE_MODULES = '/node_modules/';
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const DRIVE_RE = /^[a-z]:\//i;
const APP_PAGE_RE = /^\$app\/(?:state|stores)$/;

type Manifest = {
	name?: unknown;
	dependencies?: unknown;
	peerDependencies?: unknown;
	optionalDependencies?: unknown;
	devDependencies?: unknown;
};

/**
 * Whether a module the bundle left out (an external) can reach Kit's page state: its package, or a
 * package in its dependency closure, declares `@sveltejs/kit`. The bundle holds no code of an
 * external, so this is the only way the build sees a page read inside one. A package is the one Node
 * loads at run time: a bare name from the app root, an absolute path by its `node_modules/<name>`
 * part, read from its real folder. The external's own package also counts Kit as a dev dependency.
 * Kit's own modules reach it only by its page-state path (`$app/state`, `$app/stores`); Kit's other
 * `$app/*` modules, a built-in and a module the runtime gives by a scheme (`cloudflare:`, `bun:`)
 * never do. An external it cannot place (a file outside any package, a package it cannot find or
 * read) counts as reaching Kit: the build cannot see into it. A package that imports Kit without
 * listing it is not seen. One per build: package reads are kept.
 */
export class ExternalKitReach {
	readonly #root: string;
	readonly #manifests = new Map<string, Manifest | null>();
	readonly #answers = new Map<string, boolean>();

	constructor(root: string) {
		this.#root = root;
	}

	/** The external `spec` can reach Kit's page state. */
	reaches(spec: string): boolean {
		const id = spec.split('?')[0]!.split('\\').join('/');
		if (id.startsWith('file:')) return this.reaches(fileURLToPath(id));
		if (APP_PAGE_RE.test(id)) return true;
		if (id.startsWith('\0') || id.startsWith('$app/') || isBuiltin(id)) return false;
		if (SCHEME_RE.test(id) && !DRIVE_RE.test(id)) return false;
		let name: string | null;
		let dir: string | null;
		if (path.isAbsolute(id)) {
			const at = id.lastIndexOf(NODE_MODULES);
			name = at === -1 ? null : package_name(id.slice(at + NODE_MODULES.length));
			dir = name === null ? null : id.slice(0, at + NODE_MODULES.length + name.length);
		} else {
			name = package_name(id);
			dir = name === null ? null : installed(name, this.#root);
		}
		if (name === KIT) return KIT_PAGE_PATH_RE.test(id.slice(id.lastIndexOf(KIT) + KIT.length + 1));
		if (dir === null) return true;
		if (fs.existsSync(dir)) dir = fs.realpathSync(dir);
		const known = this.#answers.get(dir);
		if (known !== undefined) return known;
		const answer = this.#closure(dir);
		this.#answers.set(dir, answer);
		return answer;
	}

	#closure(start: string): boolean {
		const seen = new Set([start]);
		const queue = [start];
		for (let i = 0; i < queue.length; i++) {
			const dir = queue[i]!;
			const pkg = this.#manifest(dir);
			if (pkg === null) return true;
			if (pkg.name === KIT) continue;
			if (dir === start && dev_kit(pkg)) return true;
			for (const name of declared(pkg)) {
				if (name === KIT) return true;
				const next = installed(name, dir);
				if (next !== null && !seen.has(next)) {
					seen.add(next);
					queue.push(next);
				}
			}
		}
		return false;
	}

	#manifest(dir: string): Manifest | null {
		if (this.#manifests.has(dir)) return this.#manifests.get(dir)!;
		let pkg: Manifest | null;
		try {
			pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as Manifest;
			// oxlint-disable-next-line ogygia/no-silent-failures -- a package.json that cannot be read or parsed: null, which counts as reaching Kit
		} catch {
			pkg = null;
		}
		this.#manifests.set(dir, pkg);
		return pkg;
	}
}

function declared(pkg: Manifest): string[] {
	const names: string[] = [];
	for (const field of [pkg.dependencies, pkg.peerDependencies, pkg.optionalDependencies])
		if (field !== null && typeof field === 'object') names.push(...Object.keys(field));
	return names;
}

function package_name(spec: string): string | null {
	const parts = spec.split('/');
	if (spec.startsWith('@')) return parts[1] ? `${parts[0]}/${parts[1]}` : null;
	return /^[a-z0-9][\w.-]*$/i.test(parts[0]!) ? parts[0]! : null;
}

function installed(name: string, from: string): string | null {
	for (let dir = from; ; dir = path.dirname(dir)) {
		const at = path.join(dir, 'node_modules', name);
		if (fs.existsSync(path.join(at, 'package.json'))) return fs.realpathSync(at);
		if (path.dirname(dir) === dir) return null;
	}
}

function dev_kit(pkg: Manifest): boolean {
	const dev = pkg.devDependencies;
	return dev !== null && typeof dev === 'object' && KIT in dev;
}
