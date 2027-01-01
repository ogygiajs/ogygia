/**
 * Heisenbench's gate rule and its Markdown (`gate`, `render_gate`), from the Heisenbench that runs:
 * the one linked at `node_modules/@bench/heisenbench` (`HEISENBENCH_DIR`, else the installed package;
 * ./heisenbench.ts), so the rule the gate applies and the CLI it starts are one version.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type * as Coverage from 'heisenbench/coverage';
import { heisenbench_dir, link_heisenbench, REPO_ROOT } from './heisenbench.ts';

link_heisenbench(heisenbench_dir());
const coverage = (await import(
	pathToFileURL(
		createRequire(join(REPO_ROOT, 'package.json')).resolve('@bench/heisenbench/coverage')
	).href
)) as typeof Coverage;

export const gate: typeof Coverage.gate = coverage.gate;
export const render_gate: typeof Coverage.render_gate = coverage.render_gate;
