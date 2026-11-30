// A value of a page datum's shape that the window only inherits, from its prototype chain (where a
// browser keeps a page element named after it), is never that datum: only the window's own is.
import { afterEach, expect, test } from 'vitest';
import { mark_render_made } from '../src/runtime/ownership.ts';
import { restore_log, restore_ready } from '../src/page-globals.ts';

const g = globalThis as Record<string, unknown>;
const proto = Object.getPrototypeOf(globalThis) as Record<string, unknown>;
const NAMES = ['__og_rendered', '__og_restore_ready', '__og_restore_log'];
afterEach(() => {
	for (const n of NAMES) {
		delete proto[n];
		delete g[n];
	}
});

test('the page’s data reads in a browser with no Object.hasOwn (Safari before 15.4)', () => {
	const has_own = Object.hasOwn;
	const log = [{ kind: 'late' as const, host: 'demo-card', t: 1 }];
	g.__og_restore_log = log;
	Reflect.deleteProperty(Object, 'hasOwn');
	try {
		expect(restore_log()).toBe(log);
	} finally {
		Object.hasOwn = has_own;
	}
});

test('a restorer log, a restorer promise and a render record of the right shape the window only inherits are not the page’s: the log is empty, nothing waits, and the render records into a set of the window’s own', () => {
	const inherited = new WeakSet<Node>();
	proto.__og_restore_log = [{ kind: 'late', host: 'demo-card', t: 1 }];
	proto.__og_restore_ready = Promise.resolve();
	proto.__og_rendered = inherited;
	expect(restore_log()).toEqual([]);
	expect(restore_ready()).toBeUndefined();
	const node = {} as Node;
	mark_render_made(node);
	expect(inherited.has(node)).toBe(false);
	expect(Object.prototype.hasOwnProperty.call(g, '__og_rendered')).toBe(true);
	expect((g.__og_rendered as WeakSet<Node>).has(node)).toBe(true);
});
