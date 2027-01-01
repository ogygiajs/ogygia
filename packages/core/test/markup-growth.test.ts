import { expect, it } from 'vitest';
import { growth } from '../../../internal/heisenbench/src/growth.ts';

it('the markup cursor over an svg of nested groups and as many end tags that close nothing, and over <p><b>x</p> again and again, counts steps linear in the input', () => {
	const classes = growth('packages/core/bench/markup.bench.ts', 'adversarial');
	expect(classes.size).toBe(2);
	for (const [name, shape] of classes) expect(shape, name).toBe('linear');
}, 300_000);

it('the tag walk and the noscript scan over a script escaped by `<!--` with no `-->`, holding many tags or many double-escaped runs, count steps linear in the input', () => {
	const classes = growth('packages/core/bench/markup.bench.ts', 'escaped script');
	expect(classes.size).toBe(4);
	for (const [name, shape] of classes) expect(shape, name).toBe('linear');
}, 300_000);

it('the noscript scan over many open elements, then as many end tags that close nothing, as many noscripts, or as many unmatched end tags inside svg, counts steps linear in the input', () => {
	const classes = growth('packages/core/bench/markup.bench.ts', 'open stack');
	expect(classes.size).toBe(3);
	for (const [name, shape] of classes) expect(shape, name).toBe('linear');
}, 300_000);

it('the noscript scan over svg, noscripts and styles nested deep, read as markup inside the svg the parse found, counts steps linear in the input', () => {
	const classes = growth('packages/core/bench/markup.bench.ts', 'nested svg');
	expect(classes.size).toBe(1);
	for (const [name, shape] of classes) expect(shape, name).toBe('linear');
}, 300_000);

it('the noscript scan joining the spans of many <noscript>s side by side in svg counts steps linear in the input', () => {
	const classes = growth('packages/core/bench/markup.bench.ts', 'wide svg');
	expect(classes.size).toBe(1);
	for (const [name, shape] of classes) expect(shape, name).toBe('linear');
}, 300_000);
