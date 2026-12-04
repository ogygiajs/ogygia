import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';

const KIT = '@sveltejs/kit';
const KIT_PAGE_PATH_RE = /^src\/runtime\/app\/(?:state|stores)(?:[/.]|$)/;
const NODE_MODULES = '/node_modules/';
const DEPENDENCY_FIELDS: readonly string[] = [
	'dependencies',
	'peerDependencies',
	'optionalDependencies'
];

/**
 * Does a module the server bundle leaves out (an external) read its page? The build never sees
 * inside one, so it answers from what it can see: a builtin or Kit's own `$app/*` reads nothing, a
 * deep import of Kit's page state reads, and a package reads when it or any package it depends on
 * depends on Kit. A module it cannot place (a file outside any package, a URL, a package it cannot
 * find or read) reads.
 */
export function external_reads(root: string): (id: string) => boolean {
	const listed = new Map<string, { kit: boolean; deps: readonly string[] }>();
	const answers = new Map<string, boolean>();
	const read_package = (dir: string): { kit: boolean; deps: readonly string[] } => {
		const known = listed.get(dir);
		if (known) return known;
		const pkg = read_json(path.join(dir, 'package.json'));
		const read = { kit: pkg === null, deps: [] as string[] };
		for (const field of DEPENDENCY_FIELDS) {
			const names = pkg?.[field];
			if (names === null || typeof names !== 'object') continue;
			for (const name of Object.keys(names)) {
				if (name === KIT) read.kit = true;
				else read.deps.push(name);
			}
		}
		listed.set(dir, read);
		return read;
	};
	const tied = (start: string): boolean => {
		const known = answers.get(start);
		if (known !== undefined) return known;
		const seen = new Set([start]);
		const queue = [start];
		for (let i = 0; i < queue.length; i++) {
			const { kit, deps } = read_package(queue[i]);
			if (kit) {
				answers.set(start, true);
				return true;
			}
			for (const name of deps) {
				const at = package_dir(name, queue[i]);
				if (at !== null && !seen.has(at)) {
					seen.add(at);
					queue.push(at);
				}
			}
		}
		for (const dir of seen) answers.set(dir, false);
		return false;
	};
	const reads = (raw: string): boolean => {
		const id = raw.split('?')[0].split('\\').join('/');
		if (id.startsWith('node:') || isBuiltin(id) || id.startsWith('$app/')) return false;
		let name: string | null;
		let dir: string | null;
		if (path.isAbsolute(id)) {
			const at = id.lastIndexOf(NODE_MODULES);
			name = at === -1 ? null : package_name(id.slice(at + NODE_MODULES.length));
			dir = name === null ? null : id.slice(0, at + NODE_MODULES.length + name.length);
		} else {
			name = package_name(id);
			dir = name === null ? null : package_dir(name, root);
		}
		if (name === KIT) {
			const sub = id.slice(id.lastIndexOf(KIT) + KIT.length + 1);
			return KIT_PAGE_PATH_RE.test(sub);
		}
		return dir === null || tied(dir);
	};
	return reads;
}

function package_name(spec: string): string | null {
	const parts = spec.split('/');
	if (spec.startsWith('@')) return parts.length >= 2 && parts[1] ? `${parts[0]}/${parts[1]}` : null;
	return /^[a-z0-9][\w.-]*$/i.test(parts[0]) ? parts[0] : null;
}

function package_dir(name: string, from: string): string | null {
	for (let dir = from; ;) {
		const at = path.join(dir, 'node_modules', name);
		if (fs.existsSync(path.join(at, 'package.json'))) return fs.realpathSync(at);
		const up = path.dirname(dir);
		if (up === dir) return null;
		dir = up;
	}
}

function read_json(file: string): Record<string, unknown> | null {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a package.json it cannot read answers "reads"
	} catch {
		return null;
	}
}
