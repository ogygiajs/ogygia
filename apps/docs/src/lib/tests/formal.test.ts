// The formal models on the tests page: the headline number and the card from a report's `formal`,
// and both as Svelte renders them on the server. Run by plain node:
// `node --test src/lib/tests/formal.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { formal_view, type Formal, type FormalView, type Summary } from './data.ts';

const COMMIT = '0123456789abcdef0123456789abcdef01234567';

const FULL: Formal = {
	models: 52,
	states: 1589671,
	bugs: 561,
	today: 2,
	rigs: { count: 44, states: 132527, steps: 291049, pairs: 699271, walks: 231260 },
	decisions: { tables: 7, rows: 779 }
};

const published = (path: string): unknown =>
	JSON.parse(readFileSync(new URL(`../../../static/tests/${path}`, import.meta.url), 'utf8'));

test('a report made before the formal models were counted shows neither number nor card', () => {
	assert.equal(formal_view(undefined, COMMIT), null);
	const { versions } = published('index.json') as { versions: string[] };
	const older = versions
		.map((v) => published(`${v}/summary.json`) as Summary)
		.filter((s) => s.formal === undefined);
	assert.ok(older.length > 0);
	for (const s of older) assert.equal(formal_view(s.formal, s.commit), null, s.version);
});

test('the headline and the card count from the report and link the method at its commit', () => {
	const v = formal_view(FULL, COMMIT);
	assert.ok(v);
	assert.deepEqual(v.headline, { n: '1,589,671', what: 'states checked across 52 models' });
	for (const n of [
		'52 models',
		'1,589,671 in all',
		'561 bugs',
		'44 rigs',
		'291,049 steps',
		'231,260 walks'
	])
		assert.ok(v.card.includes(n), n);
	assert.match(v.card, /7 tables, 779 rows/);
	assert.match(v.card, /still has 2 of the planted bugs/);
	assert.doesNotMatch(v.card, /—/);
	assert.equal(
		v.href,
		`https://github.com/ogygiajs/ogygia/blob/${COMMIT}/internal/notes/FORMAL.md`
	);
});

test('the card leaves out decision tables a commit has none of, and planted bugs it no longer has', () => {
	const v = formal_view({ ...FULL, decisions: null, today: 0 }, COMMIT);
	assert.ok(v);
	assert.doesNotMatch(v.card, /tables/);
	assert.doesNotMatch(v.card, /still has/);
	assert.match(v.card, /44 rigs/);
});

async function component(file: string): Promise<(props: { view: FormalView | null }) => string> {
	const source = readFileSync(new URL(file, import.meta.url), 'utf8');
	const { js } = compile(source, { generate: 'server', filename: file });
	const code = js.code.replaceAll(
		/from ['"](svelte[^'"]*)['"]/g,
		(_, id: string) => `from '${import.meta.resolve(id)}'`
	);
	const mod = (await import(`data:text/javascript,${encodeURIComponent(code)}`)) as {
		default: Component<{ view: FormalView | null }>;
	};
	return (props) => render(mod.default, { props }).body;
}

test('the headline number and the card render from the view, and nothing without one', async () => {
	const v = formal_view(FULL, COMMIT);
	assert.ok(v);
	const stat = await component('./FormalStat.svelte');
	const card = await component('./FormalCard.svelte');
	assert.match(stat({ view: v }), /1,589,671/);
	assert.match(stat({ view: v }), /states checked across 52 models/);
	const html = card({ view: v });
	assert.match(html, /Proved by models/);
	assert.match(html, /291,049 steps/);
	assert.ok(html.includes(`href="${v.href}"`));
	assert.doesNotMatch(stat({ view: null }), /class="stat"/);
	assert.doesNotMatch(card({ view: null }), /Proved by models/);
});
