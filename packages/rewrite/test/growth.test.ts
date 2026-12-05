import { expect, it } from 'vitest';
import { growth } from '../../../internal/heisenbench/src/growth.ts';

it('scan and hold over nested elements and as many end tags that close nothing, scan over a comment left open across many chunks, and scan over a staircase of nested elements each holding a matched one, count steps linear in the input (#2422, #2433)', () => {
	const classes = growth('packages/rewrite/bench/markup.bench.ts', 'adversarial');
	expect(classes.size).toBe(4);
	for (const [name, shape] of classes) expect(shape, name).toBe('linear');
}, 300_000);
