// A DOM that makes a page element an OWN property of the window (happy-dom: `<div id="__og_x">`),
// as the window's own `__og_rendered` / `__og_restore_ready` / `__og_restore_log`.
import { afterEach, expect, test } from 'vitest';
import { mark_render_made, server_body_child } from '../src/runtime/ownership.ts';
import { page_data, restore_log } from '../src/page-globals.ts';

const g = globalThis as Record<string, unknown>;
const element = () => ({ nodeType: 1, localName: 'div', id: 'x' });
const NAMES = ['__og_rendered', '__og_restore_ready', '__og_restore_log'];
afterEach(() => {
	for (const n of NAMES) delete g[n];
});

test('the nodes the render placed are recorded and found while the window’s own __og_rendered is a page element', () => {
	g.__og_rendered = element();
	const node = {} as Node;
	mark_render_made(node);
	expect(server_body_child(node)).toBe(true);
	expect(g.__og_rendered).toBeInstanceOf(WeakSet);
});

test('a page datum whose own value is a page element reads as undefined; the restorer’s log is empty', () => {
	for (const n of NAMES) g[n] = element();
	expect(page_data('__og_restore_ready', (v) => v instanceof Promise)).toBeUndefined();
	expect(page_data('__og_restore_log', Array.isArray)).toBeUndefined();
	expect(restore_log()).toEqual([]);
});
