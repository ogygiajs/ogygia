// The upstream watcher's bump (#2262): svelte and @sveltejs/kit in the DEFAULT catalog move to the
// newest published versions (kit within the leg's range), so every package on `catalog:` builds
// against them. A named catalog (the Kit 3 fixtures' `kit3`, the `peers` ranges, a frozen repro)
// pins its own versions and stays where it is.
//
//   node .github/scripts/upstream-bump.ts <kit range>   e.g. `^2` or `latest`, run at the repo root
//   node .github/scripts/upstream-bump.ts --verify      after `pnpm install --no-frozen-lockfile`:
//                                                       fail if a package still resolves another
//                                                       svelte or kit than the default catalog's
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type Pins = { svelte: string; '@sveltejs/kit': string };
const NAMES: readonly (keyof Pins)[] = ['svelte', '@sveltejs/kit'];

/** The default catalog's lines in `lines`, as a half-open range. */
function default_catalog(lines: readonly string[]): { from: number; to: number } {
	const start = lines.indexOf('catalog:');
	if (start === -1) throw new Error('pnpm-workspace.yaml has no default `catalog:`');
	const end = lines.findIndex((line, i) => i > start && /^\S/.test(line));
	return { from: start + 1, to: end === -1 ? lines.length : end };
}

/** The line of `name` in the default catalog of `lines`. */
function catalog_line(lines: readonly string[], name: string): number {
	const block = default_catalog(lines);
	const key = name.startsWith('@') ? `'${name}'` : name;
	const at = lines.findIndex(
		(line, i) => i >= block.from && i < block.to && line.startsWith(`  ${key}:`)
	);
	if (at === -1) throw new Error(`the default catalog has no ${name} entry to bump`);
	return at;
}

/** `yaml` (a pnpm-workspace.yaml) with the default catalog's svelte and kit set to `pins`. */
export function catalog_bumped(yaml: string, pins: Pins): string {
	const lines = yaml.split('\n');
	for (const name of NAMES) {
		const key = name.startsWith('@') ? `'${name}'` : name;
		lines[catalog_line(lines, name)] = `  ${key}: ${pins[name]}`;
	}
	return lines.join('\n');
}

/** The default catalog's svelte and kit in `yaml`. */
function catalog_pins(yaml: string): Pins {
	const lines = yaml.split('\n');
	const value = (name: string): string =>
		lines[catalog_line(lines, name)]!.split(': ')[1]!.trim().replace(/^'|'$/g, '');
	return { svelte: value('svelte'), '@sveltejs/kit': value('@sveltejs/kit') };
}

/** `version` as numbers to compare: major, minor, patch, then a release above its prereleases. */
function rank(version: string): number[] {
	const m = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(version);
	if (!m) throw new Error(`not a version: ${version}`);
	return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? 0 : 1];
}

/** The highest of `versions` by semver. */
export function highest(versions: readonly string[]): string {
	if (versions.length === 0) throw new Error('no version to pick from');
	return versions.reduce((best, v) => {
		const [a, b] = [rank(v), rank(best)];
		const i = a.findIndex((n, k) => n !== b[k]);
		return i !== -1 && a[i]! > b[i]! ? v : best;
	});
}

/** A workspace package: its folder, its own svelte and kit specs, and what pnpm resolved. */
export type Resolved = {
	path: string;
	specs: Record<string, string>;
	resolved: Record<string, string>;
};

/** Each package that resolves another svelte or kit than `pins`, unless a named catalog pins it. */
export function stale_resolutions(projects: readonly Resolved[], pins: Pins): string[] {
	const stale: string[] = [];
	for (const p of projects)
		for (const name of NAMES) {
			const version = p.resolved[name];
			const spec = p.specs[name] ?? '';
			if (version === undefined || /^catalog:./.test(spec) || version === pins[name]) continue;
			stale.push(`${p.path}: ${name} ${version}, not ${pins[name]}`);
		}
	return stale;
}

type PackageJson = Record<string, unknown> & {
	peerDependencies?: Record<string, string>;
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
};

/** `json` (a package.json) with a default-catalog dev entry for each svelte or kit it only peers on. */
export function peer_dev_entries(json: PackageJson): PackageJson | undefined {
	const missing = NAMES.filter(
		(name) =>
			json.peerDependencies?.[name] !== undefined &&
			json.devDependencies?.[name] === undefined &&
			json.dependencies?.[name] === undefined
	);
	if (missing.length === 0) return undefined;
	const dev = { ...json.devDependencies };
	for (const name of missing) dev[name] = 'catalog:';
	return { ...json, devDependencies: dev };
}

/** Each package folder under packages/, as pnpm lists it, run at the repo root. */
function workspace_folders(): string[] {
	const listed: { path: string }[] = JSON.parse(
		execFileSync('pnpm', ['-r', 'list', '--depth', '-1', '--json'], {
			encoding: 'utf8',
			maxBuffer: 64 * 1024 * 1024
		})
	);
	return listed
		.map((p) => p.path)
		.filter((at) => path.relative(process.cwd(), at).startsWith(`packages${path.sep}`));
}

/** The newest published version of `name` in `range`. */
function newest(name: string, range: string): string {
	const out = execFileSync('npm', ['view', `${name}@${range}`, 'version', '--json'], {
		encoding: 'utf8'
	});
	const found: string | string[] = JSON.parse(out);
	return highest(Array.isArray(found) ? found : [found]);
}

type Listed = {
	path: string;
	dependencies?: Record<string, { version: string }>;
	devDependencies?: Record<string, { version: string }>;
	optionalDependencies?: Record<string, { version: string }>;
};

/** Every workspace package's svelte and kit, as `pnpm -r list` resolves them, run at the repo root. */
function workspace_resolutions(): Resolved[] {
	const listed: Listed[] = JSON.parse(
		execFileSync('pnpm', ['-r', 'list', ...NAMES, '--json', '--depth', '0'], {
			encoding: 'utf8',
			maxBuffer: 64 * 1024 * 1024
		})
	);
	return listed.map((p) => {
		const json = JSON.parse(readFileSync(path.join(p.path, 'package.json'), 'utf8'));
		const specs: Record<string, string> = {};
		const resolved: Record<string, string> = {};
		for (const name of NAMES) {
			const spec = json.devDependencies?.[name] ?? json.dependencies?.[name];
			if (spec) specs[name] = spec;
			const got =
				p.dependencies?.[name] ?? p.devDependencies?.[name] ?? p.optionalDependencies?.[name];
			if (got) resolved[name] = got.version;
		}
		return { path: path.relative(process.cwd(), p.path) || '.', specs, resolved };
	});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const arg = process.argv[2];
	if (!arg) throw new Error('usage: node .github/scripts/upstream-bump.ts <kit range> | --verify');
	const file = path.resolve('pnpm-workspace.yaml');
	if (arg === '--verify') {
		const pins = catalog_pins(readFileSync(file, 'utf8'));
		const stale = stale_resolutions(workspace_resolutions(), pins);
		for (const line of stale) console.error(`still on the old version: ${line}`);
		if (stale.length > 0) process.exit(1);
		console.log(
			`every package resolves svelte ${pins.svelte}, @sveltejs/kit ${pins['@sveltejs/kit']}`
		);
	} else {
		const pins: Pins = {
			svelte: newest('svelte', 'latest'),
			'@sveltejs/kit': newest('@sveltejs/kit', arg)
		};
		writeFileSync(file, catalog_bumped(readFileSync(file, 'utf8'), pins));
		console.log(`default catalog: svelte ${pins.svelte}, @sveltejs/kit ${pins['@sveltejs/kit']}`);
		for (const folder of workspace_folders()) {
			const at = path.join(folder, 'package.json');
			const fixed = peer_dev_entries(JSON.parse(readFileSync(at, 'utf8')));
			if (!fixed) continue;
			writeFileSync(at, `${JSON.stringify(fixed, null, '\t')}\n`);
			console.log(
				`${path.relative(process.cwd(), folder) || '.'}: peer-only svelte or kit now on the default catalog`
			);
		}
	}
}
