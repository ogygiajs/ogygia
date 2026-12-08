// A pass says when it left part of the page undone (`HtmlPass.cut`): a request cancelled midway, an
// element it could not render. Such a page still goes out to its visitor, but no store keeps it for
// another (#2581).
import { describe, expect, it, vi } from 'vitest';
import type { ElementRewrite } from '../src/types.ts';
import { doc, event_of, island, response } from './fixtures/response.ts';

const box = (render: ElementRewrite['render']): ElementRewrite => ({ match: ['x-box'], render });
const rendered = box((els) => els.map((el) => el.html.replace('<x-box', '<x-box data-r')));

function cancelled_event() {
	const stop = new AbortController();
	const request = new Request('http://x/p', { signal: stop.signal });
	stop.abort();
	return { ...event_of(), request };
}

describe('a pass says what it left undone', () => {
	it('a page whose every element rendered is whole', async () => {
		const { pass, chunk } = response([rendered]);
		const out = await chunk(doc(island('<x-box>a</x-box>')));
		expect(out.html).toContain('<x-box data-r');
		expect(pass.cut?.()).toBeNull();
	});

	it('a page whose request was cancelled before its elements rendered is cut, naming the cancel', async () => {
		const { pass, chunk } = response([rendered], cancelled_event() as never);
		const out = await chunk(doc(island('<x-box>a</x-box>')));
		expect(out.html).not.toContain('data-r');
		expect(pass.cut?.()).toBe('the request was cancelled');
	});

	it('a page with an element whose render threw is cut, naming the element', async () => {
		const throws = box(() => {
			throw new Error('down');
		});
		const { pass, chunk } = response([throws]);
		await chunk(doc(island('<x-box>a</x-box>')));
		expect(pass.cut?.()).toMatch(/^<x-box> /);
	});

	it('a page whose page step threw is cut, naming the page rewrite', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { pass, chunk } = response([
			{
				page: () => {
					throw new Error('down');
				}
			}
		]);
		await chunk(doc('<p>a</p>'));
		expect(pass.cut?.()).toMatch(/^the page rewrite failed: /);
	});

	it('a region answer is cut the same way', async () => {
		const whole = response([rendered]);
		await whole.pass.region('<x-box>a</x-box>');
		expect(whole.pass.cut?.()).toBeNull();
		const cut = response([rendered], cancelled_event() as never);
		await cut.pass.region('<x-box>a</x-box>');
		expect(cut.pass.cut?.()).toBe('the request was cancelled');
	});
});
