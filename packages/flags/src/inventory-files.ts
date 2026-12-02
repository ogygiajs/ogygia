import { readdirSync, readFileSync, type Dirent } from 'node:fs';
import path from 'node:path';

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
const MAX_DEPTH = 12;

/** The `.ts` (not `.d.ts`) and `.svelte` files under `dir`, depth first, at most `max` + 1 (one
 *  more says the walk was cut). */
export function walk_flag_files(dir: string, max: number, out: string[] = [], depth = 0): string[] {
	if (depth > MAX_DEPTH || out.length > max) return out;
	let entries: Dirent[];
	try {
		entries = readdirSync(dir, { withFileTypes: true }) as Dirent[];
		// oxlint-disable-next-line ogygia/no-silent-failures -- a folder that cannot be read adds no files to the inventory
	} catch {
		return out;
	}
	for (const e of entries) {
		if (out.length > max) break;
		if (e.name.startsWith('.')) continue;
		if (e.isDirectory()) {
			if (!SKIP_DIRS.has(e.name)) walk_flag_files(path.join(dir, e.name), max, out, depth + 1);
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
