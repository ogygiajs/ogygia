import { describe, expect, it } from 'vitest';
import { compile } from 'svelte/compiler';
import { ogygiaPreprocess } from '../src/markdown/index.ts';
import { render_markdown } from '../src/markdown/render-md.ts';
import { compiled } from './_compile.ts';

const ALTS = [
	'a {b} `c` d',
	'a *b* _c_ **d**',
	'a {@html "<b>x</b>"}',
	'a <span>{b}</span>',
	'</script><script>alert(1)</script>',
	'a { b',
	'a } b',
	'{ a } }'
];
const ENTITY_G = /&(lt|gt|amp|quot|#39|#123|#125);/g;
const ENTITY: Readonly<Record<string, string>> = {
	lt: '<',
	gt: '>',
	amp: '&',
	quot: '"',
	'#39': "'",
	'#123': '{',
	'#125': '}'
};

function alt_of(html: string): string {
	const m = /alt="([^"]*)"/.exec(html);
	expect(m, html).not.toBeNull();
	const raw = m![1]!;
	expect(raw, 'alt is inert: no raw <, { or }').not.toMatch(/[<{}]/);
	return raw.replace(ENTITY_G, (_, e: string) => ENTITY[e]!);
}

const page = (alt: string): string => `![${alt}](/i.png)\n`;

describe('an image keeps the source text of its alt, inert', () => {
	it.each(ALTS)('on a page: %s', async (alt) => {
		const out = await compiled(ogygiaPreprocess(), { content: page(alt), filename: '/x/page.md' });
		expect(alt_of(out)).toBe(alt);
		expect(() => compile(out, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});

	it.each(ALTS)('on a page that overrides img: %s', async (alt) => {
		const pp = ogygiaPreprocess({ region: false, overrides: { tags: ['img'] } });
		const out = await compiled(pp, { content: page(alt), filename: '/x/slot.md' });
		expect(alt_of(out)).toBe(alt);
		expect(() => compile(out, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});

	it.each(ALTS)('in md(): %s', async (alt) => {
		expect(alt_of(await render_markdown(null, page(alt)))).toBe(alt);
	});
});
