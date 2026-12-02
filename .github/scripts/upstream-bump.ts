// The upstream watcher's bump (#2262): svelte and @sveltejs/kit in the DEFAULT catalog move to the
// newest published versions (kit within the leg's range), so every package on `catalog:` builds
// against them. A named catalog (the Kit 3 fixtures' `kit3`, the `peers` ranges, a frozen repro)
// pins its own versions and stays where it is.
//
//   node .github/scripts/upstream-bump.ts <kit range>   e.g. `^2` or `latest`, run at the repo root
//
// Then `pnpm install --no-frozen-lockfile` resolves them.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type Pins = { svelte: string; '@sveltejs/kit': string };

/** `yaml` (a pnpm-workspace.yaml) with the default catalog's svelte and kit set to `pins`. */
export function catalog_bumped(yaml: string, pins: Pins): string {
	const lines = yaml.split('\n');
	const start = lines.indexOf('catalog:');
	if (start === -1) throw new Error('pnpm-workspace.yaml has no default `catalog:`');
	const end = lines.findIndex((line, i) => i > start && /^\S/.test(line));
	const block = { from: start + 1, to: end === -1 ? lines.length : end };
	for (const [name, version] of Object.entries(pins)) {
		const key = name.startsWith('@') ? `'${name}'` : name;
		const at = lines.findIndex(
			(line, i) => i >= block.from && i < block.to && line.startsWith(`  ${key}:`)
		);
		if (at === -1) throw new Error(`the default catalog has no ${name} entry to bump`);
		lines[at] = `  ${key}: ${version}`;
	}
	return lines.join('\n');
}

/** The newest published version of `name` in `range`. */
function newest(name: string, range: string): string {
	const out = execFileSync('npm', ['view', `${name}@${range}`, 'version', '--json'], {
		encoding: 'utf8'
	});
	const found: string | string[] = JSON.parse(out);
	const version = Array.isArray(found) ? found.at(-1) : found;
	if (!version) throw new Error(`npm has no ${name}@${range}`);
	return version;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const range = process.argv[2];
	if (!range) throw new Error('usage: node .github/scripts/upstream-bump.ts <kit range>');
	const pins: Pins = {
		svelte: newest('svelte', 'latest'),
		'@sveltejs/kit': newest('@sveltejs/kit', range)
	};
	const file = path.resolve('pnpm-workspace.yaml');
	writeFileSync(file, catalog_bumped(readFileSync(file, 'utf8'), pins));
	console.log(`default catalog: svelte ${pins.svelte}, @sveltejs/kit ${pins['@sveltejs/kit']}`);
}
