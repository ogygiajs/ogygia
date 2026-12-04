import { readdirSync, readFileSync, type Dirent } from 'node:fs';
import path from 'node:path';
import { transformHost } from '../region/transform.ts';
import {
	base_name,
	error_of,
	hole_fetch,
	inspect_ctx,
	parse_marks,
	regions_of,
	type InspectedRegion,
	type Mark
} from './regions.ts';

/** A whole app's regions and what is wrong with them: {@link scanRegions}. */
export interface RegionScan {
	/** the folder scanned, absolute */
	root: string;
	/** the `.svelte` files scanned */
	files: number;
	/** every marked region, by file (relative to `root`), in walk order */
	regions: (InspectedRegion & { file: string })[];
	/** the build errors, one per file the transform refuses */
	errors: { file: string; code: string | null; message: string }[];
	/** soft anti-patterns the transform allows (`region-in-region`: a region marked inside a component
	 *  that is itself a region elsewhere), and what the scan cannot check (`preset-unchecked`: a
	 *  `preset`, which only the app's `ogygia({ presets })` resolves) */
	warnings: { file: string; rule: 'region-in-region' | 'preset-unchecked'; message: string }[];
	/** true when `maxFiles` cut the walk short */
	truncated: boolean;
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
const UNKNOWN_PRESET_RE = /unknown preset/i;
const SVELTE_EXT_RE = /\.svelte$/;
const BACKSLASH_G = /\\/g;
const MAX_DEPTH = 12;

/** The `.svelte` files under `dir`, depth first, at most `max` + 1 (one more says the walk was cut). */
export function walk_svelte(dir: string, max: number, out: string[] = [], depth = 0): string[] {
	if (depth > MAX_DEPTH || out.length > max) return out;
	let entries: Dirent[];
	try {
		entries = readdirSync(dir, { withFileTypes: true }) as Dirent[];
		// oxlint-disable-next-line ogygia/no-silent-failures -- a folder that cannot be read adds no files to the scan
	} catch {
		return out;
	}
	for (const e of entries) {
		if (out.length > max) break;
		if (e.name.startsWith('.') && e.name !== '.') continue;
		if (e.isDirectory()) {
			if (!SKIP_DIRS.has(e.name)) walk_svelte(path.join(dir, e.name), max, out, depth + 1);
		} else if (e.name.endsWith('.svelte')) {
			out.push(path.join(dir, e.name));
		}
	}
	return out;
}

/**
 * Every region of an app, and what is wrong with them: walks `dir` (relative to the working folder,
 * or absolute) for `.svelte` files, runs the real region transform on each, and lints the whole.
 * Node only. It skips `node_modules`, build output and dot folders.
 *
 * ```ts
 * import { scanRegions } from 'ogygia/inspect';
 * const scan = await scanRegions('src');
 * for (const e of scan.errors) console.error(`${e.file}: ${e.message}`);
 * if (scan.errors.length) process.exitCode = 1;
 * ```
 *
 * A file Svelte cannot parse has no marks, so it is left out; its own build says why.
 */
export async function scanRegions(
	dir: string,
	options: { maxFiles?: number } = {}
): Promise<RegionScan> {
	const asked = options.maxFiles ?? 1500;
	const max = Math.max(0, Number.isFinite(asked) ? asked : 1500);
	const root = path.resolve(dir);
	const walked = walk_svelte(root, max);
	const files = walked.slice(0, max);
	const rel = (f: string) => path.relative(root, f) || path.basename(f);
	const scan: RegionScan = {
		root,
		files: files.length,
		regions: [],
		errors: [],
		warnings: [],
		truncated: walked.length > max
	};
	const region_components = new Set<string>();
	const marked: { marks: Mark[]; file: string }[] = [];
	for (const f of files) {
		let source: string;
		try {
			source = readFileSync(f, 'utf8');
			// oxlint-disable-next-line ogygia/no-silent-failures -- a file gone or unreadable since the walk is left out of the scan
		} catch {
			continue;
		}
		const marks = parse_marks(source);
		if (!marks.length) continue;
		marked.push({ marks, file: f });
		const file = rel(f);
		let made: ReturnType<typeof transformHost> = null;
		try {
			made = transformHost(source, `/${file.replace(BACKSLASH_G, '/')}`, inspect_ctx(true));
		} catch (e) {
			const error = error_of(e);
			if (UNKNOWN_PRESET_RE.test(error.message))
				scan.warnings.push({ file, rule: 'preset-unchecked', message: error.message });
			else scan.errors.push({ file, ...error });
		}
		for (const region of regions_of(marks, made?.islands ?? [])) {
			scan.regions.push({ ...region, file });
			if (
				region.attributes.wake !== 'none' &&
				region.attributes.region !== 'raw' &&
				hole_fetch(region.attributes) == null
			)
				region_components.add(base_name(region.component));
		}
	}
	for (const { marks, file } of marked) {
		if (!region_components.has(base_name(file))) continue;
		const name = base_name(file).replace(SVELTE_EXT_RE, '');
		for (const m of marks) {
			if (m.attributes.wake === 'none' || m.attributes.region === 'raw') continue;
			scan.warnings.push({
				file: rel(file),
				rule: 'region-in-region',
				message: `${m.component} is marked inside ${name} — but ${name} is itself an island elsewhere, so this is island-in-island: the child shares the parent's JS and its own wake is ignored (dev warns). Only the closest marked parent's schedule wins.`
			});
		}
	}
	return scan;
}
