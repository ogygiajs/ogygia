import { test } from 'node:test';
import assert from 'node:assert/strict';
import { remarkTables } from './remark-tables.ts';

type N = {
	type: string;
	value?: string;
	children?: N[];
	data?: { hProperties?: Record<string, unknown> };
};

const table = (): N => ({ type: 'table', children: [{ type: 'tableRow', children: [] }] });

test('a table at the top level and one nested in a list both take keyboard focus', () => {
	const top = table();
	const nested = table();
	const tree: N = {
		type: 'root',
		children: [top, { type: 'list', children: [{ type: 'listItem', children: [nested] }] }]
	};
	remarkTables()(tree);
	assert.equal(top.data?.hProperties?.tabIndex, 0);
	assert.equal(nested.data?.hProperties?.tabIndex, 0);
});

test('a table keeps the properties another plugin gave it', () => {
	const t: N = { ...table(), data: { hProperties: { className: ['wide'] } } };
	remarkTables()({ type: 'root', children: [t] });
	assert.deepEqual(t.data?.hProperties, { className: ['wide'], tabIndex: 0 });
});

const cell = (text: string): N => ({
	type: 'tableCell',
	children: text ? [{ type: 'text', children: [] }] : []
});
const row = (...cells: string[]): N => ({ type: 'tableRow', children: cells.map(cell) });
const tag = (n: N | undefined) => (n?.data as { hName?: string } | undefined)?.hName;

test('a table with a blank top-left heading names each row by its first cell', () => {
	const t: N = {
		type: 'table',
		children: [row('', 'A', 'B'), row('one', 'x', 'y'), row('two', 'x', 'y')]
	};
	remarkTables()({ type: 'root', children: [t] });
	const [head, ...rows] = t.children!;
	assert.equal(tag(head.children![0]), 'td');
	assert.equal(tag(head.children![1]), undefined);
	for (const r of rows) {
		assert.equal(tag(r.children![0]), 'th');
		assert.equal(r.children![0].data?.hProperties?.scope, 'row');
		assert.equal(tag(r.children![1]), undefined);
	}
});

test('a table with a named top-left heading keeps plain cells', () => {
	const t: N = { type: 'table', children: [row('Page', 'What'), row('one', 'x')] };
	remarkTables()({ type: 'root', children: [t] });
	assert.equal(tag(t.children![0].children![0]), undefined);
	assert.equal(tag(t.children![1].children![0]), undefined);
});

test('each table follows the waiver for Svelte’s focusable-table check, once', () => {
	const a = table();
	const b = table();
	const tree: N & { children: N[] } = {
		type: 'root',
		children: [a, { type: 'paragraph', children: [] }, b]
	};
	remarkTables()(tree);
	assert.deepEqual(
		tree.children.map((n) => n.value ?? n.type),
		[
			'<!-- svelte-ignore a11y_no_noninteractive_tabindex -->',
			'table',
			'paragraph',
			'<!-- svelte-ignore a11y_no_noninteractive_tabindex -->',
			'table'
		]
	);
});

test('nothing but tables is touched', () => {
	const p: N = { type: 'paragraph', children: [] };
	remarkTables()({ type: 'root', children: [p] });
	assert.equal(p.data, undefined);
});
