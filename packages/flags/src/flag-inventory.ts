/**
 * `@ogygia/flags/inventory`: every `flag()` call site of an app, from a Node script. Node only.
 *
 * @packageDocumentation
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { collect_flag_sites, flags_manifest, type FlagSite } from './inventory.ts';
import { read_flags_manifest, walk_flag_files } from './inventory-files.ts';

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
	/** the app has more than 3000 source files: the inventory read the first 3000 */
	truncated: boolean;
}

const BACKSLASH_G = /\\/g;
const MAX_FILES = 3000;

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
	const walked = walk_flag_files(path.join(at, 'src'), MAX_FILES);
	const files = walked.slice(0, MAX_FILES);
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
		stale: manifest ? manifest.names.filter((n) => !names.has(n)) : [],
		truncated: walked.length > MAX_FILES
	};
}
