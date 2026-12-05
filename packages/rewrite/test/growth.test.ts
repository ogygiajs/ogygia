import { expect, it } from 'vitest';
import { growth } from '../../../internal/heisenbench/src/growth.ts';

it('scan and hold over nested elements and as many end tags that close nothing, and scan over a comment, a script or a style left open across many chunks, count steps linear in the input (#2422, #2482)', () => {
	const classes = growth('packages/rewrite/bench/markup.bench.ts', 'adversarial');
	expect(classes.size).toBe(5);
	for (const [name, shape] of classes) expect(shape, name).toBe('linear');
}, 300_000);
