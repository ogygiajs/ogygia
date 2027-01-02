/**
 * THE FOREIGN-DOM LAW: post-SSR transforms must be invisible to hydration. The handle appends its
 * own injections to the head and body ends; it never rewrites a region's subtree (docs constraints,
 * rewrite). A region's bytes are the server's answer, and a page transform changing them breaks
 * Svelte's hydration.
 */
import { describe, expect, it } from 'vitest';

const { handle } = await import('../src/hooks.ts');

function region_subtrees(html: string): string[] {
	return [...html.matchAll(/<ogygia-region\b[^>]*>[\s\S]*?<\/ogygia-region>/g)].map((m) => m[0]);
}

const REGIONS = [
	'<ogygia-region entry="/_app/immutable/og-region.aaaa.js" wake="visible" data-og-fp="a1b2"> <p class="lead">Hello &amp; <b>world</b></p><!-- a comment --></ogygia-region>',
	'<ogygia-region entry="/_app/immutable/og-region.bbbb.js" render="defer" when="idle" endpoint="/__ogygia__?id=abc&amp;props=e30&amp;exp=1&amp;sig=s"><span class="fallback">loading</span></ogygia-region>',
	'<ogygia-region entry="https://peer.test/_app/ogygia/og-region.js" wake="load"><article data-kind="wysiwyg">unquoted &amp; quoted "text"</article></ogygia-region>'
];

const PAGE = `<!doctype html><html><head><title>t</title></head><body>
<main>
${REGIONS.join('\n')}
</main>
</body></html>`;

async function through_handle(html: string): Promise<string> {
	const url = new URL('https://app.test/p');
	let out = '';
	await handle()({
		event: {
			url,
			request: new Request(url),
			getClientAddress: () => '203.0.113.7',
			cookies: { get: () => undefined },
			route: { id: '/p' },
			params: {},
			isDataRequest: false,
			setHeaders() {},
			platform: undefined,
			locals: {}
		} as never,
		resolve: async (_event, opts) => {
			out = (await opts!.transformPageChunk!({ html, done: true })) ?? '';
			return new Response(out, { headers: { 'content-type': 'text/html' } });
		}
	});
	return out;
}

describe('handle() leaves region bytes untouched', () => {
	it('runs its own injections and leaves every region subtree byte-identical', async () => {
		const before = region_subtrees(PAGE);
		expect(before).toEqual(REGIONS);
		const after = await through_handle(PAGE);
		expect(after).not.toBe(PAGE);
		expect(region_subtrees(after)).toEqual(before);
	});
});
