import { describe, expect, it } from 'vitest';
import { compile } from 'mdsvex/compile';
import { dedent } from 'ogygia/plugin/utils';
import type { Fence } from '@ogygia/content/markdown';
import { admonitions } from '../src/lib/markdown/admonitions.ts';
import { twoslash } from '../src/lib/markdown/twoslash.ts';
import { expandTypes } from '../src/lib/markdown/expand-types.ts';

const html = (md: string) => compile(md, { highlight: false, parse_plugins: [admonitions] }).code;

describe('admonitions', () => {
	it('a note is a blockquote with the class note, without its marker', () => {
		const md = dedent`
			> [!NOTE] Hello
			> world *x*
		`;
		expect(html(md)).toBe(dedent`
			<blockquote class="note">
			<p>Hello
			world <strong>x</strong></p>
			</blockquote>
		`);
	});

	it('a marker alone on its line leaves no line break behind', () => {
		const md = dedent`
			> [!NOTE]
			> Hello
		`;
		expect(html(md)).toBe(dedent`
			<blockquote class="note">
			<p>Hello</p>
			</blockquote>
		`);
	});

	it('details take their summary from the first line', () => {
		const md = dedent`
			> [!DETAILS] Title here
			> body
			>
			> more
		`;
		expect(html(md)).toBe(dedent`
			<blockquote class="note">
			<details><summary>Title here</summary><p>body</p><p>more</p></details>
			</blockquote>
		`);
	});

	it('legacy is a details block named Legacy mode', () => {
		const md = dedent`
			> [!LEGACY]
			> In Svelte 4
		`;
		expect(html(md)).toBe(dedent`
			<blockquote>
			<details class="legacy"><summary>Legacy mode</summary><p>In Svelte 4</p></details>
			</blockquote>
		`);
	});

	it('deprecated is a blockquote with the class deprecated', () => {
		expect(html('> [!DEPRECATED] gone\n')).toBe(dedent`
			<blockquote class="deprecated">
			<p>gone</p>
			</blockquote>
		`);
	});

	it('a plain blockquote stays as it is', () => {
		expect(html('> plain\n')).toBe(dedent`
			<blockquote>
			<p>plain</p>
			</blockquote>
		`);
	});
});

describe('twoslash', () => {
	const mark = twoslash();
	const fence = (lang: string, raw_meta = ''): Fence => ({ lang, raw_meta, meta: {}, source: '' });

	it('marks every script fence', () => {
		expect(['js', 'ts', 'svelte'].map((lang) => mark(fence(lang)).raw_meta)).toEqual([
			'twoslash',
			'twoslash',
			'twoslash'
		]);
	});

	it('keeps the rest of the meta, and marks a fence once', () => {
		expect(mark(fence('ts', '{1}')).raw_meta).toBe('{1} twoslash');
		expect(mark(fence('ts', 'twoslash')).raw_meta).toBe('twoslash');
	});

	it('leaves other languages alone', () => {
		expect(mark(fence('css')).raw_meta).toBe('');
		expect(mark(fence('bash')).raw_meta).toBe('');
	});
});

describe('expandTypes', () => {
	type Transform = (this: unknown, code: string, id: string) => Promise<unknown>;
	const run = (code: string, id: string) =>
		(expandTypes().transform as Transform).call({ addWatchFile() {}, warn() {} }, code, id);

	it('a page imported as text (?raw, ?url, ?inline) is left as written: its directive is not expanded', async () => {
		for (const q of ['?raw', '?url', '?inline'])
			expect(await run('# Motion\n\n> MODULE: svelte/motion\n', `/app/content/motion.md${q}`)).toBe(
				null
			);
	});
});
