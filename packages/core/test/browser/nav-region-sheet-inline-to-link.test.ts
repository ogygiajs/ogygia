// A NAVIGATION WHOSE HEAD LINKS A REGION SHEET ALREADY INLINED (#3386): a full load inlines a
// region sheet as `<style data-ogygia-region-css="HREF">`, while a router answer seals and links it
// as `<link rel="stylesheet" href="HREF" data-ogygia-region-css>`. A sheet's identity is its
// resolved URL, so the head keeps one node, merges the owners onto it, and fetches nothing again.
import { expect } from 'vitest';
import { commands } from 'vitest/browser';
import { it_with_network_routes } from './_browsers.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { head_owners } from '../../src/head-owners.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		hold_downloads(path: string): Promise<void>;
		keep_downloads(path: string): Promise<void>;
		held_downloads(path: string): Promise<number>;
	}
}

const SHEET = '/_app/immutable/assets/Shared.nav-inline.css';
const OWNER_A = 'fp-inline-owner';
const OWNER_B = 'fp-link-owner';

it_with_network_routes(
	'a navigation whose head links a region sheet already inlined keeps one node, merges owners, and does not fetch it',
	async () => {
		const real_fetch = window.fetch;
		const home = location.href;
		const style = document.createElement('style');
		style.setAttribute('data-ogygia-region-css', SHEET);
		style.setAttribute('data-og-owner', OWNER_A);
		style.textContent = '.nav-inline{color:red}';
		document.head.append(style);
		document.body.innerHTML = `<ogygia-region wake="none" data-og-fp="${OWNER_A}"><p>a</p></ogygia-region>`;
		await commands.hold_downloads(SHEET);
		window.fetch = async (input) => {
			const url = new URL(String(input), location.href);
			if (url.pathname !== '/nav-inline-to-link') return real_fetch(input);
			const html = `<!doctype html><html><head>
				<meta name="ogygia-router" content="plain">
				<title>next</title>
				<link rel="stylesheet" href="${SHEET}" data-ogygia-region-css data-og-owner="${OWNER_B}">
				</head><body>
				<ogygia-region wake="none" data-og-fp="${OWNER_A}"><p>a</p></ogygia-region>
				<ogygia-region wake="none" data-og-fp="${OWNER_B}"><p>b</p></ogygia-region>
				</body></html>`;
			const res = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
			Object.defineProperty(res, 'url', { value: url.href });
			return res;
		};
		try {
			bootDev();
			const r = new SpaRouter();
			await r.navigate(new URL('/nav-inline-to-link', location.href));
			await expect.poll(() => r.nav.now.kind, { timeout: 5_000 }).toBe('idle');
			const sheets = [...document.head.querySelectorAll('[data-ogygia-region-css]')];
			expect(
				sheets.map(
					(n) =>
						new URL(
							n.getAttribute('data-ogygia-region-css') || (n as HTMLLinkElement).href,
							location.href
						).pathname
				),
				'one sheet node for the file inlined and linked'
			).toEqual([SHEET]);
			expect(sheets[0], 'the inlined style stays the one node').toBe(style);
			expect(
				head_owners(sheets[0]).sort(),
				'the tag names the owners of both representations'
			).toEqual([OWNER_A, OWNER_B].sort());
			expect(
				await commands.held_downloads(SHEET),
				'the sheet already in the head is not fetched'
			).toBe(0);
		} finally {
			window.fetch = real_fetch;
			history.replaceState(null, '', home);
			await commands.keep_downloads(SHEET);
			style.remove();
			document.head.querySelectorAll('[data-ogygia-region-css]').forEach((n) => n.remove());
			document.body.innerHTML = '';
		}
	}
);
