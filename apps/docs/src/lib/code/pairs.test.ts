import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from 'mdsvex/compile';
import { dedent } from '@ogygia/core/plugin/utils';
import { page_of as paired } from './pairs.ts';
import { WrittenPages } from './written.ts';

const page_of = (md: string) => paired('/app/src/content/docs/x/+doc.svx', md, new WrittenPages());

const PAIR_RE =
	/<section class="og-pair"><div class="og-words">([\s\S]*?)<\/div><div class="og-codes">([\s\S]*?)<\/div><\/section>/g;
const ONE_PAIR = /class="og-pair"/;
const TAG_G = /<(h2|p|pre|ul|div|Tab|DockMock|DockSketch)\b/g;

function shape(md: string): unknown[] {
	const out = page_of(md);
	assert.ok(out !== null);
	const html = compile(out, { highlight: false }).code;
	const tags = (s: string) => [...s.matchAll(TAG_G)].map((m) => m[1]);
	const shapes: unknown[] = [];
	let at = 0;
	for (const m of html.matchAll(PAIR_RE)) {
		const before = tags(html.slice(at, m.index));
		if (before.length) shapes.push(before);
		shapes.push([tags(m[1]!), tags(m[2]!)]);
		at = m.index + m[0].length;
	}
	const after = tags(html.slice(at));
	if (after.length) shapes.push(after);
	return shapes;
}

test('each section becomes a pair: its words on one side, its examples on the other', () => {
	assert.deepEqual(
		shape(dedent`
			intro

			\`\`\`ts
			a
			\`\`\`

			## one

			x

			\`\`\`ts
			b
			\`\`\`

			\`\`\`ts
			c
			\`\`\`
		`),
		[
			[['p'], ['pre']],
			[
				['h2', 'p'],
				['pre', 'pre']
			]
		]
	);
});

test('a page with no top-level example is left as one column', () => {
	const md = dedent`
		a

		## b

		c
	`;
	assert.equal(page_of(md), null);
});

test('a fence inside a list stays with its words', () => {
	const md = dedent`
		## one

		- item

		  \`\`\`ts
		  x
		  \`\`\`
	`;
	assert.equal(page_of(md), null);
});

test('a code group and a callout stay with their words, as content turns them into markup before the page is laid out', () => {
	const md = dedent`
		## one

		::: tip

		Run it:

		\`\`\`ts
		in a callout
		\`\`\`

		:::

		::: code-group

		\`\`\`bash [npm]
		npm i ogygia
		\`\`\`

		:::

		\`\`\`ts
		beside
		\`\`\`
	`;
	const out = page_of(md)!;
	const [words, codes] = out.split('<div class="og-codes">');
	assert.match(words!, /::: tip[\s\S]*in a callout[\s\S]*:::/);
	assert.match(words!, /::: code-group[\s\S]*npm i ogygia[\s\S]*:::/);
	assert.doesNotMatch(codes!, /npm i ogygia/);
	assert.match(codes!, /beside/);
});

test('component scripts stay at the top level, outside every pair', () => {
	const out = page_of(dedent`
		<script>
		  let x = 1;
		</script>

		a

		\`\`\`ts
		b
		\`\`\`
	`)!;
	assert.ok(out.indexOf('<script>') < out.indexOf('<section class="og-pair">'));
	assert.ok(out.indexOf('</script>') < out.indexOf('<section class="og-pair">'));
});

test('a component marked pair sits beside the words, and an unmarked one stays with them', () => {
	assert.deepEqual(
		shape(dedent`
			## one

			x

			<DockMock pair tab="lens" />

			<DockSketch />
		`),
		[[['h2', 'p', 'DockSketch'], ['DockMock']]]
	);
});

test('the frontmatter stays first, as written', () => {
	const md = dedent`
		---
		title: T
		---

		a

		\`\`\`ts
		b
		\`\`\`
	`;
	const head = dedent`
		---
		title: T
		---
	`;
	assert.ok(page_of(md)!.startsWith(`${head}\n`));
});

test('a page whose frontmatter only a lenient parser reads (title: @ogygia/content) still pairs', () => {
	for (const title of ['@ogygia/content', 'a: b']) {
		const head = dedent`
			---
			title: ${title}
			---
		`;
		const out = page_of(dedent`
			${head}

			a

			\`\`\`ts
			b
			\`\`\`
		`);
		assert.ok(out !== null);
		assert.ok(out.startsWith(`${head}\n`));
		assert.match(out, ONE_PAIR);
	}
});
