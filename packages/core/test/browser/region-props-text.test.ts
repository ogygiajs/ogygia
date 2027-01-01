// A REGION'S PROPS TEXT is its sidecar's text (keyed at the end of the body, or the adjacent
// sidecar), or '' when it has none. A region the server did not stamp with `data-og-fp` takes its
// reconcile key from that text, so a navigation keeps it only while its props stay the same.
import { expect, test } from 'vitest';
import { region_props_text, stamp_region_keys } from '../../src/runtime/reconcile.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';

init(link_boot());

function body(html: string): HTMLElement {
	const b = document.createElement('body');
	b.innerHTML = html;
	return b;
}

const region_of = (b: HTMLElement): Element => b.querySelector('ogygia-region')!;

test('the props text of a region with a keyed sidecar at the end of the body is that sidecar’s text', () => {
	const b = body(
		`<ogygia-region entry="./a.js" data-og-fp="0123456789abcdef"></ogygia-region><p>content</p><script type="application/ogygia-props" data-ogygia-props="0123456789abcdef">["p",1]\x3C/script>`
	);
	expect(region_props_text(region_of(b))).toBe('["p",1]');
});

test('the props text of a region with an adjacent sidecar past a <link> is that sidecar’s text', () => {
	const b = body(
		`<ogygia-region entry="./a.js"></ogygia-region><link rel="stylesheet" href="/x.css"><script type="application/ogygia-props" data-ogygia-props>["p",2]\x3C/script>`
	);
	expect(region_props_text(region_of(b))).toBe('["p",2]');
});

test('a region with no sidecar has empty props text instead of throwing', () => {
	expect(region_props_text(region_of(body('<ogygia-region entry="./a.js"></ogygia-region>')))).toBe(
		''
	);
});

test('a region without data-og-fp whose props changed gets a new key, so a navigation does not keep it with stale props', () => {
	const page = (props: string) =>
		body(
			`<ogygia-region entry="./a.js"></ogygia-region><script type="application/ogygia-props" data-ogygia-props>${props}\x3C/script>`
		);
	const before = page('["p",1]');
	const same = page('["p",1]');
	const changed = page('["p",2]');
	for (const b of [before, same, changed]) stamp_region_keys(b);
	const key = (b: HTMLElement) => region_of(b).getAttribute('data-key');
	expect(key(before)).toBe(key(same));
	expect(key(before)).not.toBe(key(changed));
});
