/**
 * Type-check the bench files: `node internal/heisenbench/src/check.ts` (or `pnpm check:bench`).
 *
 * Writes their types first (types.ts), then runs `tsrs -p packages/<pkg>/bench` for every package
 * with bench files. Each bench tsconfig extends its package's and includes the package source, so
 * the source's own ambient declarations (virtual modules, Svelte) apply. Then `tsrs -p
 * internal/heisenbench`, the gate's own source and tests: after types.ts, which links Heisenbench, so
 * its imports of `@bench/heisenbench` resolve as they do when it runs.
 */
import { execFileSync } from 'node:child_process';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bench_packages, REPO_ROOT } from './heisenbench.ts';

const TYPES = fileURLToPath(new URL('./types.ts', import.meta.url));
const TSRS = join(REPO_ROOT, 'node_modules', '.bin', 'tsrs');

execFileSync(process.execPath, [TYPES], { cwd: REPO_ROOT, stdio: 'inherit' });

let failed = 0;
for (const pkg of bench_packages()) {
	const project = join(pkg.dir, 'bench');
	try {
		execFileSync(TSRS, ['-p', project], { cwd: REPO_ROOT, stdio: 'inherit' });
		console.log(`${relative(REPO_ROOT, project)}: ok`);
	} catch {
		failed++;
		console.error(`${relative(REPO_ROOT, project)}: type errors`);
	}
}
const GATE = join(REPO_ROOT, 'internal', 'heisenbench');
try {
	execFileSync(TSRS, ['-p', GATE], { cwd: REPO_ROOT, stdio: 'inherit' });
	console.log(`${relative(REPO_ROOT, GATE)}: ok`);
} catch {
	failed++;
	console.error(`${relative(REPO_ROOT, GATE)}: type errors`);
}
process.exitCode = failed > 0 ? 1 : 0;
