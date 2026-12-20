import { afterAll, beforeAll, beforeEach, inject } from 'vitest';
import { from_b64 } from './b64.ts';
import type { Component } from 'svelte';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { load_devalue } from '../../src/runtime/devalue-lane.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import Counter from './fixtures/Counter.svelte';

/** The Counter fixture, as the module a region's entry loads. */
export const counter = { default: Counter as unknown as Component<Record<string, unknown>> };
const HEAD = '<!--svelte-1abc23--><meta name="x"><!---->';

/** The data of the head's comments, in order. */
export const head_comments = (): string[] =>
	[...document.head.childNodes].filter((n): n is Comment => n.nodeType === 8).map((c) => c.data);

/** A fetched answer's region (Kit never hydrates it), in the page. */
export function answer(): HTMLElement {
	const el = document.createElement('ogygia-region');
	el.setAttribute('render', 'defer');
	el.setAttribute('entry', '/counter');
	el.innerHTML = from_b64(inject('counter_render_b64'));
	document.body.append(el);
	return el;
}

/** A fresh page: an empty body, and a head with one `<svelte:head>` block. */
export function fresh_page(): void {
	document.body.innerHTML = '';
	for (const c of Array.from(document.head.childNodes)) if (c.nodeType === 8) c.remove();
	document.head.querySelector('meta[name="x"]')?.remove();
	document.head.insertAdjacentHTML('beforeend', HEAD);
}

/** The runtime up with devalue, a fresh page before each test, and the session's Kit fact and the
 *  head as they were once the file ends. */
export function hydrate_head_page(): void {
	let kit_page: boolean | undefined;
	beforeAll(async () => {
		init(link_boot());
		await load_devalue();
		kit_page = runtime_session.kit_page;
	});
	afterAll(() => {
		runtime_session.kit_page = kit_page;
		document.head.querySelector('meta[name="x"]')?.remove();
	});
	beforeEach(fresh_page);
}
