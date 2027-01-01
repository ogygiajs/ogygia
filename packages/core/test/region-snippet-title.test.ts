import { it, expect } from 'vitest';
import type { Component } from 'svelte';
import { render } from 'svelte/server';
// @ts-expect-error -- Svelte ships no types for the internals its compiled server code imports
import { head } from 'svelte/internal/server';
import { og_portable } from '../src/region-snippet.ts';
import { PORTABLE_FORM } from '../src/portable-form.ts';

type R = {
	push(html: string): void;
	title(fn: (t: R) => void): void;
};

function entry(title: string | null) {
	return (($$renderer: R) => {
		head('e1', $$renderer as never, (r: R) => {
			if (title !== null) r.title((t) => t.push(`<title>${title}</title>`));
			r.push('<meta name="snippet-head">');
		});
		$$renderer.push('<p>snippet</p>');
	}) as never;
}

function page(Entry: never): Component<Record<string, never>> {
	return (($$renderer: R) => {
		head('p1', $$renderer as never, (r: R) => {
			r.title((t) => t.push('<title>Page</title>'));
		});
		const held = og_portable((() => {}) as never, Entry, {}, '/entry.js') as unknown as Record<
			typeof PORTABLE_FORM,
			(r: R) => void
		>;
		held[PORTABLE_FORM]($$renderer);
	}) as unknown as Component<Record<string, never>>;
}

it('a live snippet’s own title takes the page title’s place: the page sends one title (#2689)', () => {
	const out = render(page(entry('Snippet')));
	expect(out.head.match(/<title>/g)).toEqual(['<title>']);
	expect(out.head).toContain('<title>Snippet</title>');
	expect(out.head).toContain('<meta name="snippet-head">');
});

it('a live snippet with no title of its own leaves the page title as it was (#2689)', () => {
	const out = render(page(entry(null)));
	expect(out.head.match(/<title>/g)).toEqual(['<title>']);
	expect(out.head).toContain('<title>Page</title>');
	expect(out.head).toContain('<meta name="snippet-head">');
});
