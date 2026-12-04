import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function growth(bench: string, filter: string): Map<string, string> {
	const out = execFileSync(
		process.execPath,
		[
			'--import',
			'./internal/heisenbench/src/preload.ts',
			'node_modules/@bench/heisenbench/src/cli.ts',
			'growth',
			bench,
			'--root',
			'.',
			'--filter',
			filter
		],
		{ cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
	);
	const classes = new Map<string, string>();
	for (const line of out.split('\n')) {
		const m = /^ok\s+(.+?)\s{2,}(\w+) \(exponent/.exec(line);
		if (m) classes.set(m[1], m[2]);
	}
	return classes;
}

it('the markup cursor over an svg of nested groups and as many end tags that close nothing counts steps linear in the input', () => {
	const classes = growth('packages/core/bench/markup.bench.ts', 'adversarial');
	expect(classes.size).toBe(1);
	for (const [name, shape] of classes) expect(shape, name).toBe('linear');
}, 120_000);
