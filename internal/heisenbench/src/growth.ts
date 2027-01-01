import { execFileSync } from 'node:child_process';
import {
	heisenbench_cli_file,
	heisenbench_dir,
	link_heisenbench,
	REPO_ROOT
} from './heisenbench.ts';

/**
 * How the step count of each bench in `bench` whose name holds `filter` grows with its input, by
 * Heisenbench's `growth` command: bench name to its class (`linear`, `quadratic`, …). Finds
 * Heisenbench as a bench run does (`HEISENBENCH_DIR`, else the installed package), so a test that
 * calls it needs no bench script to have run first.
 */
export function growth(bench: string, filter: string): Map<string, string> {
	const dir = heisenbench_dir();
	link_heisenbench(dir);
	const out = execFileSync(
		process.execPath,
		[
			'--import',
			'./internal/heisenbench/src/preload.ts',
			heisenbench_cli_file(dir),
			'growth',
			bench,
			'--root',
			'.',
			'--filter',
			filter
		],
		{ cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
	);
	const classes = new Map<string, string>();
	for (const line of out.split('\n')) {
		const m = /^ok\s+(.+?)\s{2,}(\w+) \(exponent/.exec(line);
		if (m) classes.set(m[1], m[2]);
	}
	return classes;
}
