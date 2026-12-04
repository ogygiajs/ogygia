import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';

const KIT = '@sveltejs/kit';

type Manifest = {
	name?: unknown;
	dependencies?: unknown;
	peerDependencies?: unknown;
	optionalDependencies?: unknown;
};

/**
 * Whether a module the bundle left out (an external) can reach Kit: its package, or a package in its
 * dependency closure, declares `@sveltejs/kit`. The bundle holds no code of an external, so this is
 * the only way the build sees a page read inside one. An external whose package cannot be found or
 * read counts as reaching Kit: the build cannot see into it. One per build: package reads are kept.
 */
export class ExternalKitReach {
	readonly #manifests = new Map<string, Manifest | null>();
	readonly #answers = new Map<string, boolean>();

	/** `spec`, imported by the bundled module `importer`, can reach Kit. */
	reaches(spec: string, importer: string): boolean {
		if (spec.startsWith('\0') || isBuiltin(spec)) return false;
		const dir = path.isAbsolute(spec)
			? package_root(path.dirname(spec))
			: installed(package_name(spec), path.dirname(importer));
		if (dir === null) return true;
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

function package_name(spec: string): string {
	const parts = spec.split('/');
	return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
}

function installed(name: string, from: string): string | null {
	for (let dir = from; ; dir = path.dirname(dir)) {
		const at = path.join(dir, 'node_modules', name);
		if (fs.existsSync(path.join(at, 'package.json'))) return fs.realpathSync(at);
		if (path.dirname(dir) === dir) return null;
	}
}

function package_root(from: string): string | null {
	for (let dir = from; ; dir = path.dirname(dir)) {
		if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
		if (path.dirname(dir) === dir) return null;
	}
}
