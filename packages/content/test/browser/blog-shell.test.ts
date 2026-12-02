// The blog shell paints its own surface, as the docs shell does: under a theme in dark mode, the
// page behind a BlogList is the theme's `--og-bg` with its text color, never the app's own page
// color showing through (#2329).
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import BlogShell from '../../src/site/components/BlogShell.svelte';
import thalassa from '../../src/site/themes/thalassa.css?inline';

const root = document.documentElement;

afterEach(() => {
	document.body.replaceChildren();
	for (const s of document.head.querySelectorAll('style[data-test]')) s.remove();
	root.removeAttribute('data-theme');
});

function style(css: string) {
	const s = document.createElement('style');
	s.dataset.test = '';
	s.textContent = css;
	document.head.append(s);
}

describe('BlogShell', () => {
	it("paints the theme's background and text in dark mode, over the app's own page color", () => {
		style(thalassa);
		style('body { background: #ffffff; color: #000000; }');
		root.setAttribute('data-theme', 'dark');
		const target = document.createElement('div');
		document.body.append(target);
		const children = createRawSnippet(() => ({ render: () => '<p class="probe">page</p>' }));
		const app = mount(BlogShell, { target, props: { base: '/blog', children } });
		flushSync();
		try {
			const shell = target.querySelector<HTMLElement>('.og-blogshell')!;
			const tokens = getComputedStyle(root);
			const swatch = document.createElement('i');
			document.body.append(swatch);
			swatch.style.color = tokens.getPropertyValue('--og-bg');
			const bg = getComputedStyle(swatch).color;
			swatch.style.color = tokens.getPropertyValue('--og-text');
			const text = getComputedStyle(swatch).color;
			expect(getComputedStyle(shell).backgroundColor).toBe(bg);
			expect(getComputedStyle(target.querySelector('.probe')!).color).toBe(text);
		} finally {
			void unmount(app);
		}
	});
});
