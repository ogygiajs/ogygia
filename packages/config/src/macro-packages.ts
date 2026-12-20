import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGES = fileURLToPath(new URL('../../', import.meta.url));
const INTERNAL = fileURLToPath(new URL('../../../internal/', import.meta.url));

const RUNS_MACROS_RE = /\bpackage_macros\(/;

/**
 * The packages whose build runs ogygia's macros over their own `src` (their tsdown config calls
 * `package_macros`, internal/macros), and the internal tools whose tests do (an unbuilt tool's
 * vitest config calls it; Node runs the tool through Heisenbench's macro hook, `--import
 * internal/heisenbench/src/macro-hook.ts`), as absolute folders. A test or a bench that reads one's
 * source by path reads it as that build compiles it (./vitest.ts `pluginTests`, Heisenbench's
 * mirror): the configs are the one list, so a package that starts running the macros is read so
 * everywhere.
 */
export function macro_packages(): string[] {
	return [
		...runs_macros(PACKAGES, 'tsdown.config.ts'),
		...runs_macros(INTERNAL, 'vitest.config.ts')
	];
}

/** The folders under `parent` whose `config` calls `package_macros`. */
function runs_macros(parent: string, config: string): string[] {
	const out: string[] = [];
	for (const name of readdirSync(parent)) {
		const file = join(parent, name, config);
		if (existsSync(file) && RUNS_MACROS_RE.test(readFileSync(file, 'utf8')))
			out.push(join(parent, name));
	}
	return out;
}
