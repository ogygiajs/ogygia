/**
 * A fence's language, permalink id and file name are author (or CMS) text: each goes into an HTML
 * attribute of the compiled page escaped, never as markup (#435).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { __set_fence_cache_dir } from '../src/markdown/fence-cache.ts';
import {
	configure_highlight,
	fence_highlighter,
	get_highlighter
} from '../src/markdown/highlight.ts';
import { default_pipeline } from '../src/markdown/code.ts';
import { fc } from '@ogygia/config/sim';
import { decodeText } from '@ogygia/core/plugin/utils';

beforeAll(() => __set_fence_cache_dir(null));
afterAll(() => __set_fence_cache_dir(undefined));

const cfg = configure_highlight();
const quiet = { filename: undefined, unknown_language: () => {}, warn: () => {} };
const render = async (lang: string, meta = '', id: string | null = null) => {
	const h = fence_highlighter(
		await get_highlighter(cfg),
		cfg,
		default_pipeline(),
		['escaping'],
		() => id
	);
	const b = h.block('let a = 1;', lang, meta, quiet);
	if (b === null) return '';
	return `${b.before}${b.attributes === null ? b.body : `<pre${b.attributes}>${b.body}</pre>`}${b.after}`;
};

/** The start tags in `html` (what a browser would parse as elements). */
const tags = (html: string) => [...html.matchAll(/<([a-z][a-z0-9-]*)/gi)].map((m) => m[1]);

describe('a fence that tries to break out of an attribute', () => {
	it('a language with a quote and markup stays inside data-lang', async () => {
		const html = await render('ts"><img src=x onerror=alert(1)>');
		expect(tags(html)).not.toContain('img');
		expect(html).toContain('data-lang="ts&quot;>&lt;img');
	});

	it('a permalink id with a quote and markup stays inside id', async () => {
		const html = await render('ts', '', 'x"><img/src=x/onerror=alert(1)>');
		expect(tags(html)).not.toContain('img');
		expect(html).toContain('id="x&quot;>&lt;img');
	});

	it('any language, id and file name stay inside their attributes and read back as themselves', async () => {
		const word = fc.string({
			unit: fc.constantFrom('"', "'", '<', '>', '&', '=', '/', 'a', 'x', ';', '#', '$', '`'),
			minLength: 1,
			maxLength: 16
		});
		await fc.assert(
			fc.asyncProperty(word, word, word, async (lang, id, file) => {
				const shown = file.replaceAll('"', '');
				const html = await render(lang, shown ? `title="${shown}"` : '', id);
				const open = /<pre ((?:[\w-]+="[^"]*" )*)/.exec(html);
				expect(open).not.toBeNull();
				const attrs = Object.fromEntries(
					[...open![1]!.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [
						m[1],
						decodeText(m[2]!.replaceAll('&#123;', '{').replaceAll('&#125;', '}'))
					])
				);
				expect(attrs.id).toBe(id);
				expect(attrs['data-lang']).toBe(lang);
				if (shown) expect(attrs['data-file']).toBe(shown);
			}),
			{ numRuns: 40 }
		);
	});

	it('a `$` pattern in the language or id is placed as written, never expanded', async () => {
		const html = await render("ts$'", '', "x$'$&");
		expect(html).toContain(`data-lang="ts$'" id="x$'$&amp;"`);
	});

	it("a file name's markup characters are escaped in data-file, as in any attribute", async () => {
		const html = await render('ts', 'title="a<img src=x>&b"');
		expect(html).toContain('data-file="a&lt;img src=x>&amp;b"');
	});
});
