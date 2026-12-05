import { expect, it } from 'vitest';
import { growth } from '../../../internal/heisenbench/src/growth.ts';

it('the markup cursor over an svg of nested groups and as many end tags that close nothing, and over <p><b>x</p> again and again, counts steps linear in the input', () => {
	const classes = growth('packages/core/bench/markup.bench.ts', 'adversarial');
	expect(classes.size).toBe(2);
	for (const [name, shape] of classes) expect(shape, name).toBe('linear');
}, 300_000);
