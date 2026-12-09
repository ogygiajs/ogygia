import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startPlugin } from '@ogygia/core/plugin/testing';

const noted = vi.hoisted(() => [] as [string | null, string][]);
vi.mock('@ogygia/core/internal/server', async (real) => ({
	...(await real<object>()),
	note_inline_style: (href: string | null, text: string) => noted.push([href, text])
}));

const { note_fragment_styles } = await import('../src/wire.ts');
const { PeerHandle } = await import('../src/peer.ts');
const { set_federation } = await import('../src/registry.ts');
const { default: fed_server } = await import('../src/server.ts');
const { set_current_request } = await import('../../core/src/plugin/facts.ts');

startPlugin(fed_server, { name: '@ogygia/federation' });

beforeEach(() => {
	noted.length = 0;
});

afterEach(() => {
	vi.unstubAllGlobals();
	set_federation(null);
	set_current_request(null);
});

describe("a fragment's inline styles join the host page's policy (#2731)", () => {
	it('notes every inline style by its text alone, never by a peer-given href (so a peer cannot grow the host cache); a link is not noted', () => {
		note_fragment_styles([
			'<style data-ogygia-region-css="/_app/a.css">a{}</style>',
			'<style>:root{--v:1}</style>',
			'<link rel="stylesheet" href="/_app/b.css">'
		]);
		expect(noted).toEqual([
			[null, 'a{}'],
			[null, ':root{--v:1}']
		]);
	});

	it("a peer page the host uses notes its fragment's inline styles", async () => {
		const css = ['<style data-ogygia-region-css="/_app/p.css">p{}</style>'];
		vi.stubGlobal(
			'fetch',
			async () => new Response(JSON.stringify({ status: 200, title: 't', css, body: 'B' }))
		);
		const cms = new PeerHandle('cms', { origin: 'https://cms.example' }, 'shell');
		set_current_request(() => new Request('https://shell.example/p'));
		await cms.page('/p');
		expect(noted).toEqual([[null, 'p{}']]);
	});
});
