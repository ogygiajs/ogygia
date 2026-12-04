import { expect, it } from 'vitest';
import { growth } from '../../../internal/heisenbench/src/growth.ts';

it('scan and hold over nested elements and as many end tags that close nothing count steps linear in the input', () => {
	const classes = growth('packages/rewrite/bench/markup.bench.ts', 'adversarial');
	expect(classes.size).toBe(2);
	for (const [name, shape] of classes) expect(shape, name).toBe('linear');
}, 300_000);
