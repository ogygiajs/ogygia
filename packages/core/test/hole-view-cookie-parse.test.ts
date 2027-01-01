// A PUBLIC HOLE'S STRANGER HAS KIT 3'S `cookies.parse` (#2915). Kit 3 added `parse`, which reads
// a `Set-Cookie` string the render hands it (from another server's answer) and nothing of the
// visitor's. The stranger's cookies pass it through, and a render that only parses is not made
// `no-store` for it.
import { expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ building: false, browser: false, dev: false, version: 'test' }));

const { hole_view } = await import('../src/server/hole-view.ts');

/** A Kit 3 event: its cookies have `parse`. */
function kit3_event() {
	const url = new URL('https://app.test/__ogygia__?id=x');
	return {
		url,
		request: new Request(url),
		getClientAddress: () => '203.0.113.7',
		cookies: {
			get: () => 'secret',
			getAll: () => [{ name: 'sid', value: 'secret' }],
			parse: (str: string) => {
				const [pair = ''] = str.split(';');
				const at = pair.indexOf('=');
				return { name: pair.slice(0, at), value: pair.slice(at + 1) };
			}
		},
		route: { id: null },
		params: {},
		isDataRequest: false,
		setHeaders() {},
		platform: undefined,
		locals: {}
	};
}

it("a public hole's render can parse a Set-Cookie line, and parsing alone does not make it one visitor's", () => {
	const view = hole_view(true, kit3_event() as never);
	const cookies = view.event.cookies as unknown as {
		parse(str: string): { name: string; value: string };
	};
	expect(view.run(() => cookies.parse('theme=dark; Path=/; HttpOnly'))).toEqual({
		name: 'theme',
		value: 'dark'
	});
	expect(view.leaked()).toBe(null);
});

it("a public hole's stranger still reads no cookie of the visitor's", () => {
	const view = hole_view(true, kit3_event() as never);
	expect(view.event.cookies.get('sid')).toBe(undefined);
	expect(view.leaked()).toBe('cookie:sid');
});
