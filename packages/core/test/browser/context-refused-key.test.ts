// A context key the server left behind because it held a store with a method of its own
// (#2385, decision 144): an island that reads it fails loud with the code, naming the key.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { stringify } from 'devalue';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { collect_provided_context } from '../../src/context-bridge.ts';
import { REFUSED_NAME, key_name } from '../../src/contract/context-key.ts';

init(link_boot());

const MARK = '0123456789abcdef01234567';
const placed: Element[] = [];

function place(tag: string, attrs: Record<string, string>, text = ''): void {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	el.textContent = text;
	(tag === 'script' && 'data-ogygia-runtime' in attrs ? document.head : document.body).append(el);
	placed.push(el);
}

beforeEach(() => {
	document.dispatchEvent(new Event('og:after-swap'));
	place('script', {
		'data-ogygia-runtime': '',
		'data-og-mark': MARK,
		type: 'application/x-runtime-stand-in'
	});
});
afterEach(() => {
	for (const el of placed.splice(0)) el.remove();
});

const page_root = (values: Record<string, unknown>) =>
	place(
		'script',
		{ type: 'application/ogygia-ctx', 'data-ogygia-provide-page': '', 'data-og-mark': MARK },
		stringify(values)
	);

it('an island that reads a key left behind fails loud with the code, naming the key', () => {
	page_root({ theme: 'dark', [REFUSED_NAME]: { cart: 'reset' } });
	const context = collect_provided_context(null)!;
	expect(context.get('theme')).toBe('dark');
	const cart = context.get('cart') as { subscribe: unknown };
	expect(() => cart.subscribe).toThrow(/store_method_cannot_cross/);
	expect(() => cart.subscribe).toThrow(/cart/);
});

it('a shared symbol key left behind is named as the app wrote it', () => {
	page_root({ [REFUSED_NAME]: { [key_name(Symbol.for('app-cart'))!]: 'reset' } });
	const cart = collect_provided_context(null)!.get(Symbol.for('app-cart')) as {
		subscribe: unknown;
	};
	expect(() => cart.subscribe).toThrow(/app-cart/);
});

it('a key a nearer provider sets is not shadowed by the one left behind at the root', () => {
	page_root({ [REFUSED_NAME]: { cart: 'reset' } });
	const provide = document.createElement('ogygia-provide');
	const inner = document.createElement('script');
	inner.setAttribute('data-ogygia-provide', '');
	inner.textContent = stringify({ cart: 'from-provide' });
	provide.append(inner);
	const child = document.createElement('div');
	provide.append(child);
	document.body.append(provide);
	placed.push(provide);
	expect(collect_provided_context(child)!.get('cart')).toBe('from-provide');
});
