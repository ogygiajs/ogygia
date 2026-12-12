// The mobile bar's sheet switches views (nav, search) with its height gliding between them: it pins
// the old height, sets the new one, and lets go (back to `auto`) when the glide ends. When no glide
// runs (both views the same height, or a skin with no height transition) no `transitionend` comes:
// the switch must still let go, or the sheet keeps a fixed height its next content does not fit.
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import ShellBar from '../../src/site/components/ShellBar.svelte';
import type { NavTree } from '../../src/site/types.ts';

vi.mock('../../src/site/search-client.ts', () => ({
	SearchClient: class {
		ready = Promise.resolve();
		async query() {
			return [];
		}
		destroy() {}
	}
}));

const nav: NavTree = [{ kind: 'leaf', slug: 'a', href: '/a', title: 'A' }];

const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(read: () => T | null | undefined): Promise<T> {
	for (let i = 0; i < 100; i++) {
		const value = read();
		if (value) return value;
		await frame();
	}
	throw new Error('never came');
}

afterEach(() => {
	document.body.replaceChildren();
});

describe('the mobile bar switches its sheet between views', () => {
	it('lets go of the pinned height when no glide runs', async () => {
		const target = document.createElement('div');
		document.body.append(target);
		const app = mount(ShellBar, { target, props: { nav } });
		flushSync();

		const menu = await until(() => target.querySelector<HTMLButtonElement>('.og-cbar-menu'));
		menu.click();
		const swap = await until(() => document.querySelector<HTMLElement>('.og-sheet-swap'));

		const search = await until(() =>
			target.querySelector<HTMLButtonElement>('[data-ph-sheet-toggle]:not(.og-cbar-menu)')
		);
		search.click();
		// the two frames of the switch, then well past any glide
		await frame();
		await frame();
		await frame();
		await sleep(400);

		expect(swap.style.height).toBe('');
		await unmount(app);
	});

	it('holds the height through a glide, then lets go when it ends', async () => {
		const style = document.createElement('style');
		style.textContent = '.og-sheet-swap { overflow: hidden; transition: height 200ms linear; }';
		document.head.append(style);
		try {
			const target = document.createElement('div');
			document.body.append(target);
			const app = mount(ShellBar, { target, props: { nav } });
			flushSync();
			const menu = await until(() => target.querySelector<HTMLButtonElement>('.og-cbar-menu'));
			menu.click();
			const swap = await until(() => document.querySelector<HTMLElement>('.og-sheet-swap'));
			// (the nav view is taller than the search one)
			const view = await until(() => swap.querySelector<HTMLElement>('.og-sheet-view'));
			view.style.minHeight = '300px';
			const search = await until(() =>
				target.querySelector<HTMLButtonElement>('[data-ph-sheet-toggle]:not(.og-cbar-menu)')
			);
			search.click();
			await frame();
			await frame();
			await frame();

			// mid-glide: the height is held
			expect(swap.style.height).toMatch(/px$/);
			await sleep(400);
			expect(swap.style.height).toBe('');
			await unmount(app);
		} finally {
			style.remove();
		}
	});

	it('switches between the nav and search views without closing the sheet', async () => {
		const target = document.createElement('div');
		document.body.append(target);
		const app = mount(ShellBar, { target, props: { nav } });
		flushSync();
		const menu = await until(() => target.querySelector<HTMLButtonElement>('.og-cbar-menu'));
		menu.click();
		const sheet = await until(() => document.querySelector<HTMLElement>('.og-sheet'));
		await until(() => sheet.querySelector('nav'));
		const search = await until(() =>
			target.querySelector<HTMLButtonElement>('[data-ph-sheet-toggle]:not(.og-cbar-menu)')
		);
		search.click();
		await until(() => sheet.querySelector('.og-cbar-search'));
		expect(sheet.isConnected).toBe(true);
		expect(document.querySelectorAll('.og-sheet')).toHaveLength(1);
		await unmount(app);
	});

	it('swaps at once under reduced motion: no height is pinned', async () => {
		const real = window.matchMedia;
		window.matchMedia = ((q: string) =>
			({ matches: q.includes('reduce') }) as MediaQueryList) as typeof real;
		try {
			const target = document.createElement('div');
			document.body.append(target);
			const app = mount(ShellBar, { target, props: { nav } });
			flushSync();
			const menu = await until(() => target.querySelector<HTMLButtonElement>('.og-cbar-menu'));
			menu.click();
			const swap = await until(() => document.querySelector<HTMLElement>('.og-sheet-swap'));
			const search = await until(() =>
				target.querySelector<HTMLButtonElement>('[data-ph-sheet-toggle]:not(.og-cbar-menu)')
			);
			search.click();
			await frame();
			expect(swap.style.height).toBe('');
			await frame();
			expect(swap.style.height).toBe('');
			await unmount(app);
		} finally {
			window.matchMedia = real;
		}
	});

	it('lets go of a switch in flight when it unmounts', async () => {
		const target = document.createElement('div');
		document.body.append(target);
		const app = mount(ShellBar, { target, props: { nav } });
		flushSync();
		const menu = await until(() => target.querySelector<HTMLButtonElement>('.og-cbar-menu'));
		menu.click();
		const swap = await until(() => document.querySelector<HTMLElement>('.og-sheet-swap'));
		const search = await until(() =>
			target.querySelector<HTMLButtonElement>('[data-ph-sheet-toggle]:not(.og-cbar-menu)')
		);
		search.click();
		// the switch has pinned the height and waits for its frames
		await until(() => (swap.style.height ? swap : null));
		await unmount(app);
		expect(swap.style.height).toBe('');
	});
});

// The sheet closes on a link that navigates this tab (#634); a click that opens elsewhere or goes
// nowhere (a modifier or middle click, a new-tab or download link, a handler that prevented it)
// leaves the visitor on this page, so the menu stays open.
describe('a link picked in the mobile sheet', () => {
	/** the sheet open over `links`, and whether a click (as `init`) on link `i` left it open */
	async function stays_open(i: number, init: MouseEventInit, prevent = false): Promise<boolean> {
		const target = document.createElement('div');
		document.body.append(target);
		const tree: NavTree = [
			{ kind: 'leaf', slug: 'a', href: '/a', title: 'A' },
			{ kind: 'leaf', slug: 'b', href: '/b', title: 'B' }
		];
		const app = mount(ShellBar, { target, props: { nav: tree } });
		flushSync();
		const menu = await until(() => target.querySelector<HTMLButtonElement>('.og-cbar-menu'));
		menu.click();
		const links = await until(() => {
			const all = document.querySelectorAll<HTMLAnchorElement>('.og-sheet-swap a[href]');
			return all.length ? all : null;
		});
		const link = links[i % links.length];
		if (i === 1) link.target = '_blank';
		if (i === 2) link.setAttribute('download', '');
		// (never navigate the test page)
		const stop = (e: Event) => e.preventDefault();
		if (prevent) link.addEventListener('click', stop);
		document.addEventListener('click', stop);
		link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
		document.removeEventListener('click', stop);
		flushSync();
		// (the menu button says whether the sheet is open; the sheet itself may still be fading out)
		const open = menu.getAttribute('aria-expanded') === 'true';
		await unmount(app);
		return open;
	}

	it('closes the sheet on a plain click', async () => {
		expect(await stays_open(0, {})).toBe(false);
	});

	it('keeps it open on a modifier or middle click, a new-tab or download link, or a prevented click', async () => {
		expect(await stays_open(0, { metaKey: true })).toBe(true);
		expect(await stays_open(0, { ctrlKey: true })).toBe(true);
		expect(await stays_open(0, { shiftKey: true })).toBe(true);
		expect(await stays_open(0, { button: 1 })).toBe(true);
		expect(await stays_open(1, {})).toBe(true);
		expect(await stays_open(2, {})).toBe(true);
		expect(await stays_open(0, {}, true)).toBe(true);
	});
});

describe('the mobile sheet carries the header chrome', () => {
	it('its nav view shows the top links and every switcher axis', async () => {
		const target = document.createElement('div');
		document.body.append(target);
		const switcher = [
			{
				axis: 'channel',
				label: 'Channel',
				current: 'beta',
				options: [
					{ value: 'stable', href: '/a', current: false, missing: false },
					{ value: 'beta', href: '/beta/a', current: true, missing: false }
				]
			}
		];
		const app = mount(ShellBar, {
			target,
			props: { nav, links: [{ text: 'Blog', href: '/blog' }], switcher }
		});
		flushSync();
		(await until(() => target.querySelector<HTMLButtonElement>('.og-cbar-menu'))).click();
		const sheet = await until(() => document.querySelector<HTMLElement>('.og-sheet'));
		const blog = sheet.querySelector('a[href="/blog"]')?.textContent;
		const channel = sheet.querySelector('.og-sw-trigger')?.textContent?.trim();
		await unmount(app);
		expect([blog, channel]).toEqual(['Blog', 'beta']);
	});
});

// A link marked `nav` gives the menu two levels, the way a site's own pages and its docs sit apart:
// the list of the site's links, where that one slides on to the contents tree, and back again.
describe('a menu with a link that leads to the tree', () => {
	const links = [
		{ text: 'docs', href: '/docs', nav: true },
		{ text: 'blog', href: '/blog' }
	];
	const top = createRawSnippet(() => ({ render: () => '<div class="the-top">top</div>' }));
	async function open_menu(base: string) {
		const target = document.createElement('div');
		document.body.append(target);
		const app = mount(ShellBar, { target, props: { nav, base, links, top } });
		flushSync();
		(await until(() => target.querySelector<HTMLButtonElement>('.og-cbar-menu'))).click();
		const sheet = await until(() => document.querySelector<HTMLElement>('.og-sheet'));
		return { sheet, done: () => unmount(app) };
	}

	const panels = (sheet: HTMLElement) =>
		[...sheet.querySelectorAll<HTMLElement>('.og-sheet-track > .og-sheet-panel')].map(
			(p) => !p.inert
		);

	it('opens on the list away from the docs, slides on to the tree, and back', async () => {
		const { sheet, done } = await open_menu('/nowhere');
		try {
			const track = await until(() => sheet.querySelector<HTMLElement>('.og-sheet-track'));
			const into = await until(() => sheet.querySelector<HTMLButtonElement>('.og-sheet-into'));
			expect(into.textContent?.trim()).toBe('docs');
			expect(sheet.querySelector('a[href="/blog"]')?.textContent).toBe('blog');
			expect([track.classList.contains('og-deep'), ...panels(sheet)]).toEqual([false, true, false]);
			into.click();
			flushSync();
			expect([track.classList.contains('og-deep'), ...panels(sheet)]).toEqual([true, false, true]);
			const back = sheet.querySelector<HTMLButtonElement>('.og-sheet-back')!;
			expect(back.textContent?.trim()).toBe('docs');
			back.click();
			flushSync();
			expect([track.classList.contains('og-deep'), ...panels(sheet)]).toEqual([false, true, false]);
			expect(document.querySelectorAll('.og-sheet')).toHaveLength(1);
		} finally {
			await done();
		}
	});

	it('takes the height of the panel in view, as the strip slides', async () => {
		const { sheet, done } = await open_menu('/nowhere');
		try {
			const track = await until(() => sheet.querySelector<HTMLElement>('.og-sheet-track'));
			const [list, tree] = track.children as unknown as HTMLElement[];
			const height = () => parseFloat(track.style.height);
			await until(() => height() > 0);
			expect(height()).toBe(list.offsetHeight);
			sheet.querySelector<HTMLButtonElement>('.og-sheet-into')!.click();
			flushSync();
			const deep = height();
			expect(deep).not.toBe(list.offsetHeight);
			expect(deep).toBe(
				[...tree.children].reduce(
					(h, c) =>
						h +
						(c.classList.contains('og-sheet-scroll')
							? c.scrollHeight
							: (c as HTMLElement).offsetHeight),
					0
				)
			);
			sheet.querySelector<HTMLButtonElement>('.og-sheet-back')!.click();
			flushSync();
			expect(height()).toBe(list.offsetHeight);
		} finally {
			await done();
		}
	});

	it('fits the strip again when what is in view changes size', async () => {
		const { sheet, done } = await open_menu('/nowhere');
		try {
			const track = await until(() => sheet.querySelector<HTMLElement>('.og-sheet-track'));
			const list = sheet.querySelector<HTMLElement>('.og-sheet-menu')!;
			sheet.querySelector<HTMLElement>('.og-sheet-into')!.style.minHeight = '300px';
			await until(
				() => list.scrollHeight >= 300 && parseFloat(track.style.height) === list.scrollHeight
			);
		} finally {
			await done();
		}
	});

	it('moves the focus to the way across once a slide lands', async () => {
		const { sheet, done } = await open_menu('/nowhere');
		try {
			const track = await until(() => sheet.querySelector<HTMLElement>('.og-sheet-track'));
			const into = sheet.querySelector<HTMLButtonElement>('.og-sheet-into')!;
			into.focus();
			into.click();
			flushSync();
			track.dispatchEvent(new TransitionEvent('transitionend', { propertyName: 'height' }));
			expect(document.activeElement).toBe(into);
			track.dispatchEvent(new TransitionEvent('transitionend', { propertyName: 'transform' }));
			expect(document.activeElement).toBe(sheet.querySelector('.og-sheet-back'));
			sheet.querySelector<HTMLButtonElement>('.og-sheet-back')!.click();
			flushSync();
			track.dispatchEvent(new TransitionEvent('transitionend', { propertyName: 'transform' }));
			expect(document.activeElement).toBe(into);
		} finally {
			await done();
		}
	});

	it('opens on the tree on a page under the docs, with the way back on top and the top snippet below the tree', async () => {
		const { sheet, done } = await open_menu(location.pathname);
		try {
			const track = await until(() => sheet.querySelector<HTMLElement>('.og-sheet-track'));
			expect([track.classList.contains('og-deep'), ...panels(sheet)]).toEqual([true, false, true]);
			const order = [...track.children[1].children].map((e) => e.className.split(' ')[0]);
			expect(order).toEqual(['og-sheet-back', 'og-sheet-scroll', 'og-sheet-top']);
			expect(sheet.querySelector('.og-sheet-links')).toBeNull();
		} finally {
			await done();
		}
	});

	it('marks the link for the part of the site the page is in', async () => {
		const was = location.href;
		history.replaceState(history.state, '', '/guide/start');
		onTestFinished(() => history.replaceState(history.state, '', was));
		const here = '/guide/x';
		const target = document.createElement('div');
		document.body.append(target);
		const app = mount(ShellBar, {
			target,
			props: {
				nav,
				base: '/nowhere',
				links: [
					{ text: 'docs', href: '/docs', nav: true },
					{ text: 'here', href: here },
					...links.slice(1)
				]
			}
		});
		flushSync();
		(await until(() => target.querySelector<HTMLButtonElement>('.og-cbar-menu'))).click();
		const sheet = await until(() => document.querySelector<HTMLElement>('.og-sheet'));
		const marked = await until(() => sheet.querySelector('.og-sheet-menu [aria-current="page"]'));
		const text = marked.textContent;
		await unmount(app);
		expect(text).toBe('here');
	});
});
