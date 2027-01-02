// A NAVIGATION WHOSE HEAD LINKS A REGION SHEET ALREADY INLINED (#3386): a full load inlines a
// region sheet as `<style data-ogygia-region-css="HREF">`, while a router answer seals and links it
// as `<link rel="stylesheet" href="HREF" data-ogygia-region-css>`. A sheet's identity is its
// resolved URL, so the head keeps one node, merges the owners onto it, and fetches nothing again.
import { afterEach, expect, test, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { it_with_network_routes } from './_browsers.ts';
import { end_time_hold, hold_time, in_head, release_download, release_time } from './_in-head.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { head_node_key } from '../../src/runtime/router-nav.ts';
import { head_owners } from '../../src/head-owners.ts';
import { region_fragment } from './_html.ts';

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
const real_fetch = window.fetch;
const home = location.href;

afterEach(() => {
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	vi.unstubAllEnvs();
	document.head.querySelectorAll('[data-ogygia-region-css]').forEach((n) => n.remove());
	document.body.innerHTML = '';
});

it_with_network_routes(
	'a navigation whose head links a region sheet already inlined keeps one node, merges owners, and does not fetch it',
	async () => {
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
			await commands.keep_downloads(SHEET);
		}
	}
);

test('a navigation whose head inlines a sheet the page linked keeps the link and merges owners', async () => {
	const reverse = '/test/browser/fixtures/region-sheet.css';
	const link = document.createElement('link');
	link.rel = 'stylesheet';
	link.href = reverse;
	link.setAttribute('data-ogygia-region-css', '');
	link.setAttribute('data-og-owner', OWNER_A);
	document.head.append(link);
	document.body.innerHTML = `<ogygia-region wake="none" data-og-fp="${OWNER_A}"><p>a</p></ogygia-region>`;
	window.fetch = async (input) => {
		const url = new URL(String(input), location.href);
		if (url.pathname !== '/nav-link-to-inline') return real_fetch(input);
		const html = `<!doctype html><html><head>
			<meta name="ogygia-router" content="plain">
			<title>inline</title>
			<style data-ogygia-region-css="${reverse}" data-og-owner="${OWNER_B}">.reverse{color:red}</style>
			</head><body>
			<ogygia-region wake="none" data-og-fp="${OWNER_A}"><p>a</p></ogygia-region>
			<ogygia-region wake="none" data-og-fp="${OWNER_B}"><p>b</p></ogygia-region>
			</body></html>`;
		const res = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
		Object.defineProperty(res, 'url', { value: url.href });
		return res;
	};
	bootDev();
	const r = new SpaRouter();
	await r.navigate(new URL('/nav-link-to-inline', location.href));
	await expect.poll(() => r.nav.now.kind, { timeout: 5_000 }).toBe('idle');
	const sheets = [...document.head.querySelectorAll('[data-ogygia-region-css]')];
	expect(sheets, 'the link stays the one node').toEqual([link]);
	expect(head_owners(link).sort(), 'owners of both representations merge').toEqual(
		[OWNER_A, OWNER_B].sort()
	);
});

it_with_network_routes(
	'a relative inline sheet stays one node across depths, and a hole answer at the new depth reuses it',
	async () => {
		const SHARED = '/shop/_app/immutable/assets/Shared.depth.css';
		const REL = '../../_app/immutable/assets/Shared.depth.css';
		history.replaceState(null, '', '/shop/a/b/c');
		const style = document.createElement('style');
		style.setAttribute('data-ogygia-region-css', REL);
		style.setAttribute('data-og-owner', OWNER_A);
		style.textContent = '.depth{color:red}';
		document.head.append(style);
		document.body.innerHTML = `<ogygia-region wake="none" data-og-fp="${OWNER_A}"><p>c</p></ogygia-region>`;
		await commands.hold_downloads(SHARED);
		window.fetch = async (input) => {
			const url = new URL(String(input), location.href);
			if (url.pathname !== '/shop/other') return real_fetch(input);
			const html = `<!doctype html><html><head>
				<meta name="ogygia-router" content="plain">
				<title>other</title>
				<link rel="stylesheet" href="./_app/immutable/assets/Shared.depth.css" data-ogygia-region-css data-og-owner="${OWNER_A}">
				</head><body>
				<ogygia-region wake="none" data-og-fp="${OWNER_A}"><p>other</p></ogygia-region>
				</body></html>`;
			const res = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
			Object.defineProperty(res, 'url', { value: url.href });
			return res;
		};
		try {
			bootDev();
			const r = new SpaRouter();
			await r.navigate(new URL('/shop/other', location.href));
			await expect.poll(() => r.nav.now.kind, { timeout: 5_000 }).toBe('idle');
			const sheets = () => [...document.head.querySelectorAll('[data-ogygia-region-css]')];
			expect(sheets(), 'one kept style across the depth change').toEqual([style]);
			expect(
				style.getAttribute('data-ogygia-region-css'),
				'the live style names its file independent of depth'
			).toBe(SHARED);
			expect(await commands.held_downloads(SHARED), 'the sheet is not fetched across depths').toBe(
				0
			);
			vi.stubEnv('DEV', false);
			region_fragment(
				`<link rel="stylesheet" href="./_app/immutable/assets/Shared.depth.css" data-ogygia-region-css><p data-served>served</p>`
			);
			expect(
				[...document.head.querySelectorAll('link[rel="stylesheet"]')].filter(
					(l) => new URL((l as HTMLLinkElement).href, location.href).pathname === SHARED
				),
				'no link appended for the style kept across depths'
			).toEqual([]);
			expect(sheets()).toEqual([style]);
		} finally {
			await commands.keep_downloads(SHARED);
		}
	}
);

test('a whitespace-only region-css style falls back to its text key', () => {
	const blank = document.createElement('style');
	blank.setAttribute('data-ogygia-region-css', '   ');
	blank.textContent = '.blank-fallback{color:red}';
	document.head.append(blank);
	expect(head_node_key(blank)).toBe('STYLE:.blank-fallback{color:red}');
});

it_with_network_routes(
	'a whitespace-only region-css style does not stand for a next-page sheet in the preload',
	async () => {
		const CUR = '/nav-whitespace-current';
		const NEXT = '/nav-whitespace-next';
		history.replaceState(null, '', CUR);
		const blank = document.createElement('style');
		blank.setAttribute('data-ogygia-region-css', '   ');
		blank.textContent = '.blank-preload{color:red}';
		document.head.append(blank);
		document.body.innerHTML = '<p>current</p>';
		await commands.hold_downloads(CUR);
		window.fetch = async (input) => {
			const url = new URL(String(input), location.href);
			if (url.pathname !== NEXT) return real_fetch(input);
			const html = `<!doctype html><html><head>
				<meta name="ogygia-router" content="plain">
				<title>next</title>
				<link rel="stylesheet" href="${CUR}">
				</head><body><p id="next">next</p></body></html>`;
			const res = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
			Object.defineProperty(res, 'url', { value: url.href });
			return res;
		};
		try {
			bootDev();
			const r = new SpaRouter();
			hold_time();
			const went = r.navigate(new URL(NEXT, location.href));
			const link = (await in_head(`link[href="${CUR}"]`)) as HTMLLinkElement;
			expect(r.nav.now.kind, 'the next page sheet is preloaded and waited for').toBe('loading');
			await release_download(link, () => commands.keep_downloads(CUR));
			release_time();
			await went;
			await expect.poll(() => r.nav.now.kind, { timeout: 5_000 }).toBe('idle');
		} finally {
			end_time_hold();
			await commands.keep_downloads(CUR);
			document.head.querySelectorAll(`link[href="${CUR}"]`).forEach((n) => n.remove());
		}
	}
);

test('a shared relative inline sheet keeps a secondary owner when the first owner leaves', async () => {
	const SHARED = '/shop/_app/immutable/assets/Shared.owners.css';
	const REL = '../../_app/immutable/assets/Shared.owners.css';
	const ONE = 'fp-owner-one';
	const TWO = 'fp-owner-two';
	history.replaceState(null, '', '/shop/a/b/c');
	document.head.insertAdjacentHTML(
		'beforeend',
		`<style data-ogygia-region-css="${REL}" data-og-owner="${ONE}">.owners{color:red}</style>`
	);
	document.body.innerHTML = `
		<ogygia-region wake="none" data-og-fp="${ONE}"><p>one</p></ogygia-region>
		<ogygia-region wake="none" data-og-fp="${TWO}"><p>two</p></ogygia-region>
		<script type="application/json" data-og-owners>${JSON.stringify({ [REL]: [TWO] })}\x3C/script>
	`;
	window.fetch = async (input) => {
		const url = new URL(String(input), location.href);
		if (url.pathname !== '/shop/other') return real_fetch(input);
		const html = `<!doctype html><html><head>
			<meta name="ogygia-router" content="plain">
			<title>other</title>
			</head><body>
			<ogygia-region wake="none" data-og-fp="${TWO}"><p>two</p></ogygia-region>
			</body></html>`;
		const res = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
		Object.defineProperty(res, 'url', { value: url.href });
		return res;
	};
	bootDev();
	const r = new SpaRouter();
	await r.navigate(new URL('/shop/other', location.href));
	await expect.poll(() => r.nav.now.kind, { timeout: 5_000 }).toBe('idle');
	const style = document.head.querySelector('style[data-ogygia-region-css]');
	expect(style, 'the style stays for the owner still on the page').not.toBeNull();
	expect(style!.getAttribute('data-ogygia-region-css')).toBe(SHARED);
	expect(head_owners(style!)).toEqual([TWO]);
});

test('a fetched page relative inline sheet keeps its secondary owner across the next navigation', async () => {
	const SHARED = '/shop/_app/immutable/assets/Shared.fetched-owners.css';
	const REL = '../../_app/immutable/assets/Shared.fetched-owners.css';
	const ONE = 'fp-fetched-one';
	const TWO = 'fp-fetched-two';
	history.replaceState(null, '', '/shop/start');
	document.body.innerHTML = `<ogygia-region wake="none" data-og-fp="${TWO}"><p>start</p></ogygia-region>`;
	window.fetch = async (input) => {
		const url = new URL(String(input), location.href);
		if (url.pathname !== '/shop/a/b/c' && url.pathname !== '/shop/other') return real_fetch(input);
		const html =
			url.pathname === '/shop/a/b/c'
				? `<!doctype html><html><head>
					<meta name="ogygia-router" content="plain">
					<title>deep</title>
					<style data-ogygia-region-css="${REL}" data-og-owner="${ONE}">.fetched{color:red}</style>
					</head><body>
					<ogygia-region wake="none" data-og-fp="${ONE}"><p>one</p></ogygia-region>
					<ogygia-region wake="none" data-og-fp="${TWO}"><p>two</p></ogygia-region>
					<script type="application/json" data-og-owners>${JSON.stringify({ [REL]: [TWO] })}\x3C/script>
					</body></html>`
				: `<!doctype html><html><head>
					<meta name="ogygia-router" content="plain">
					<title>other</title>
					</head><body>
					<ogygia-region wake="none" data-og-fp="${TWO}"><p>two</p></ogygia-region>
					</body></html>`;
		const res = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
		Object.defineProperty(res, 'url', { value: url.href });
		return res;
	};
	bootDev();
	const r = new SpaRouter();
	await r.navigate(new URL('/shop/a/b/c', location.href));
	await expect.poll(() => r.nav.now.kind, { timeout: 5_000 }).toBe('idle');
	let style = document.head.querySelector('style[data-ogygia-region-css]');
	expect(style, 'the fetched style is in the head').not.toBeNull();
	expect(style!.getAttribute('data-ogygia-region-css')).toBe(SHARED);
	expect(head_owners(style!)).toEqual([ONE, TWO]);
	await r.navigate(new URL('/shop/other', location.href));
	await expect.poll(() => r.nav.now.kind, { timeout: 5_000 }).toBe('idle');
	style = document.head.querySelector('style[data-ogygia-region-css]');
	expect(style, 'the style stays across the next navigation for owner two').not.toBeNull();
	expect(head_owners(style!)).toEqual([TWO]);
});
