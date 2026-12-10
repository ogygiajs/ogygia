import { describe, expect, it } from 'vitest';
import { compile } from 'svelte/compiler';
import { ogygiaPreprocess } from '../src/markdown/index.ts';
import { render_markdown } from '../src/markdown/render-md.ts';
import { compiled } from './_compile.ts';

const PAGE = '![a {b} `c` d](/i.png)\n';
const ALT = 'alt="a &#123;b&#125; c d"';

describe('an image keeps all its alt text, braces inert', () => {
	it('on a page', async () => {
		const out = await compiled(ogygiaPreprocess(), { content: PAGE, filename: '/x/page.md' });
		expect(out).toContain(ALT);
		expect(() => compile(out, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});

	it('on a page that overrides img', async () => {
		const pp = ogygiaPreprocess({ region: false, overrides: { tags: ['img'] } });
		const out = await compiled(pp, { content: PAGE, filename: '/x/slot.md' });
		expect(out).toContain(ALT);
		expect(() => compile(out, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});

	it('in md()', async () => {
		expect(await render_markdown(null, PAGE)).toContain(ALT);
	});
});
