import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeToHtml } from 'shiki';
import { ogygia_names, ogygia_ranges, OGYGIA_CLASS } from './ogygia-names.ts';

/** The text of every range, in order. */
function painted(code: string): string[] {
	return ogygia_ranges(code).map(([a, b]) => code.slice(a, b));
}

/** The text of every token the transformer painted, after Shiki ran it. */
async function painted_html(code: string, lang: string): Promise<string[]> {
	const html = await codeToHtml(code, {
		lang,
		themes: { light: 'github-light', dark: 'github-dark' },
		defaultColor: 'light-dark()',
		transformers: [ogygia_names()]
	});
	return [
		...html.matchAll(new RegExp(`<span[^>]*class="${OGYGIA_CLASS}"[^>]*>([^<]*)</span>`, 'g'))
	]
		.map((m) => m[1].trim())
		.filter(Boolean);
}

test('an import attribute key is painted, the standard `type` key is not', () => {
	const code = `import A from './A.svelte' with { wake: 'visible', margin: '200px' };
import data from './data.json' with { type: 'json' };`;
	assert.deepEqual(painted(code), ['wake', 'margin']);
});

test('a quoted attribute key is painted without its quotes', () => {
	assert.deepEqual(painted(`import A from './A.svelte' with { 'render': 'deferred' };`), [
		'render'
	]);
});

test('a module of ogygia is painted with its quotes, any other module is not', () => {
	const code = `import { Region } from 'ogygia';
import { image } from '@ogygia/image/vite';
import * as server from 'ogygia/server';
import { sveltekit } from '@sveltejs/kit/vite';`;
	const got = painted(code);
	assert.ok(got.includes(`'ogygia'`));
	assert.ok(got.includes(`'@ogygia/image/vite'`));
	assert.ok(got.includes(`'ogygia/server'`));
	assert.ok(!got.some((t) => t.includes('sveltejs') || t === 'sveltekit'));
});

test('names imported from ogygia are painted where they are used, a namespace with its member', () => {
	const code = `import { Region, type ImageDescriptor as D } from 'ogygia';
import * as ogygia from 'ogygia/server';
export const handle = ogygia.handle();
let d: D;
<Region of={x} />`;
	const got = painted(code);
	assert.equal(got.filter((t) => t === 'Region').length, 2);
	assert.equal(got.filter((t) => t === 'D').length, 2);
	assert.ok(got.includes('handle'));
	assert.equal(got.filter((t) => t === 'ogygia').length, 2);
});

test('a variable of yours called wake is not painted', () => {
	const code = `import Panel from './Panel.svelte' with { wake: 'load' };
const wake = 3;
console.log(wake);`;
	assert.deepEqual(painted(code), ['wake']);
});

test('a name from another module is not painted, even when it matches an ogygia export', () => {
	assert.deepEqual(painted(`import { Region } from './my-region';\n<Region />`), []);
});

test('a property with an imported name is not a use of it', () => {
	assert.deepEqual(painted(`import { handle } from 'ogygia/server';\nobj.handle();`), [
		'handle',
		`'ogygia/server'`
	]);
});

test('Shiki paints the attribute keys, the module and a component tag in a Svelte block', async () => {
	const code = `<script>
  import { Region } from 'ogygia';
  import Counter from '$lib/Counter.svelte' with { wake: 'load' };
  const wake = 1;
</script>

<Region of={wake} />
<Counter />`;
	const got = await painted_html(code, 'svelte');
	assert.deepEqual(got.filter((t) => t === 'Region').length, 2);
	assert.equal(got.filter((t) => t === 'wake').length, 1);
	assert.ok(got.some((t) => t.includes('ogygia')));
	assert.ok(!got.includes('Counter'));
});

test('a painted token carries the green for both themes and no other color', async () => {
	const html = await codeToHtml(`import { Region } from 'ogygia';`, {
		lang: 'ts',
		themes: { light: 'github-light', dark: 'github-dark' },
		defaultColor: 'light-dark()',
		transformers: [ogygia_names()]
	});
	const span = /<span style="([^"]*)" class="og-api">Region<\/span>/.exec(html);
	assert.ok(span, html);
	assert.equal((span[1].match(/(?:^|;)color:/g) ?? []).length, 1);
	assert.match(span[1], /light-dark\(#0c6b44, #7ff0c0\)/);
});
