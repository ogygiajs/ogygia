import { test } from 'node:test';
import assert from 'node:assert/strict';
import { remarkPairs } from './remark-pairs.ts';

type N = {
	type: string;
	depth?: number;
	value?: string;
	children?: N[];
	data?: Record<string, unknown>;
};

const h2 = (t: string): N => ({
	type: 'heading',
	depth: 2,
	children: [{ type: 'text', value: t }]
});
const p = (t: string): N => ({ type: 'paragraph', children: [{ type: 'text', value: t }] });
const code = (v: string): N => ({ type: 'code', value: v });
const html = (v: string): N => ({ type: 'html', value: v });

/** The tree as words and codes per pair: [[words types…], [codes values…]]. */
function shape(tree: N) {
	return (tree.children ?? []).map((n) =>
		n.type === 'pair'
			? [
					n.children![0].children!.map((c) => c.value ?? c.type),
					n.children![1].children!.map((c) => c.value)
				]
			: n.value
	);
}

test('each section becomes a pair: its words on one side, its examples on the other', () => {
	const tree: N = {
		type: 'root',
		children: [p('intro'), code('a'), h2('one'), p('x'), code('b'), code('c')]
	};
	remarkPairs()(tree);
	assert.deepEqual(shape(tree), [
		[['paragraph'], ['a']],
		[
			['heading', 'paragraph'],
			['b', 'c']
		]
	]);
});

test('a page with no top-level example is left as one column', () => {
	const tree: N = { type: 'root', children: [p('a'), h2('b'), p('c')] };
	remarkPairs()(tree);
	assert.deepEqual(
		tree.children!.map((n) => n.type),
		['paragraph', 'heading', 'paragraph']
	);
});

test('a fence inside a component the page opens and closes stays with its words', () => {
	const tree: N = {
		type: 'root',
		children: [h2('tabs'), html('<Tab label="npm">'), code('npm i'), html('</Tab>'), code('after')]
	};
	remarkPairs()(tree);
	assert.deepEqual(shape(tree), [[['heading', '<Tab label="npm">', 'npm i', '</Tab>'], ['after']]]);
});

test('component scripts stay at the top level, outside every pair', () => {
	const tree: N = {
		type: 'root',
		children: [html('<script>let x = 1;</script>'), p('a'), code('b')]
	};
	remarkPairs()(tree);
	assert.equal(tree.children![0].type, 'html');
	assert.equal(tree.children![1].type, 'pair');
});

test('a component marked pair sits beside the words, and an unmarked one stays with them', () => {
	const tree: N = {
		type: 'root',
		children: [h2('one'), p('x'), html('<DockMock pair tab="lens" />'), html('<DockSketch />')]
	};
	remarkPairs()(tree);
	assert.deepEqual(shape(tree), [
		[['heading', 'paragraph', '<DockSketch />'], ['<DockMock pair tab="lens" />']]
	]);
});
