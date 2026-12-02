/**
 * `@ogygia/flags/inventory`: every `flag()` call site of an app, from a Node script. Node only.
 *
 * @packageDocumentation
 */
import { readdirSync, readFileSync, type Dirent } from 'node:fs';
import path from 'node:path';
import { collect_flag_sites, flags_manifest, type FlagSite } from './inventory.ts';

/** An app's flags: {@link flagInventory}. */
export interface FlagInventory {
	/** every flag name in source, sorted */
	names: string[];
	/** every call site, by name then file; `file` relative to the root, with `/` */
	sites: { name: string; file: string; line: number }[];
	/** the source files read */
	files: number;
	/** the last client build's manifest (`node_modules/.ogygia/flags-manifest.json`); null before a
	 *  build */
	manifest: { names: string[] } | null;
	/** in the manifest but not in source now: deleted or renamed since that build */
	stale: string[];
}

const SKIP_DIRS: ReadonlySet<string> = new Set([
	'node_modules',
	'.svelte-kit',
	'.git',
	'dist',
	'build',
	'.vercel',
	'.netlify',
	'coverage'
]);
const BACKSLASH_G = /\\/g;
const MAX_FILES = 3000;
const MAX_DEPTH = 12;

/** The `.ts` (not `.d.ts`) and `.svelte` files under `dir`, depth first. */
export function walk_flag_files(dir: string, out: string[] = [], depth = 0): string[] {
	if (depth > MAX_DEPTH || out.length > MAX_FILES) return out;
	let entries: Dirent[];
	try {
		entries = readdirSync(dir, { withFileTypes: true }) as Dirent[];
		// oxlint-disable-next-line ogygia/no-silent-failures -- a folder that cannot be read adds no files to the inventory
	} catch {
		return out;
	}
	for (const e of entries) {
		if (e.name.startsWith('.')) continue;
		if (e.isDirectory()) {
			if (!SKIP_DIRS.has(e.name)) walk_flag_files(path.join(dir, e.name), out, depth + 1);
		} else if (
			(e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) ||
			e.name.endsWith('.svelte')
		) {
			out.push(path.join(dir, e.name));
		}
	}
	return out;
}

/** The last client build's manifest under `root`, or null when there is none to read. */
export function read_flags_manifest(root: string): { names: string[] } | null {
	let text: string;
	try {
		text = readFileSync(path.join(root, 'node_modules', '.ogygia', 'flags-manifest.json'), 'utf8');
		// oxlint-disable-next-line ogygia/no-silent-failures -- no build has written one yet: the inventory reads the source alone
	} catch {
		return null;
	}
	const json = JSON.parse(text) as { names?: unknown };
	return { names: Array.isArray(json.names) ? json.names.map(String) : [] };
}

/**
 * Every `flag()` call site of the app at `root` (its `src/`), found by the collector the build
 * runs: the real import bindings from `@ogygia/flags` (renamed and namespace imports too), literal
 * names only. Compared with the last client build's manifest, it names the flags that were deleted
 * or renamed since. Node only; it reads files and runs none of the app's code. A manifest that is
 * not JSON rejects with the parse error.
 *
 * ```ts
 * import { flagInventory } from '@ogygia/flags/inventory';
 * const inv = await flagInventory('.');
 * console.log(inv.names, inv.stale);
 * ```
 */
export async function flagInventory(root: string): Promise<FlagInventory> {
	const at = path.resolve(root);
	const manifest = read_flags_manifest(at);
	const files = walk_flag_files(path.join(at, 'src')).slice(0, MAX_FILES);
	const sites: FlagSite[] = [];
	for (const f of files) {
		let source: string;
		try {
			source = readFileSync(f, 'utf8');
			// oxlint-disable-next-line ogygia/no-silent-failures -- a file gone or unreadable since the walk is left out of the inventory
		} catch {
			continue;
		}
		const rel = path.relative(at, f).replace(BACKSLASH_G, '/');
		sites.push(...collect_flag_sites(source, rel, rel));
	}
	const live = flags_manifest(sites);
	const names = new Set(live.names);
	return {
		names: live.names,
		sites: live.flags.map((s) => ({ name: s.name, file: s.file, line: s.line })),
		files: files.length,
		manifest,
		stale: manifest ? manifest.names.filter((n) => !names.has(n)) : []
	};
}
