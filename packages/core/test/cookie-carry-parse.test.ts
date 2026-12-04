/**
 * The carry reads cookies the way Kit does, so an answer the router builds carries what Kit's own
 * would: a `set-cookie` header on a Headers without `getSetCookie` is split exactly as Kit splits it
 * (set-cookie-parser, Kit's own dependency, checked side by side on seeded inputs), and only a
 * write refused because the answer left counts as one.
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { OgygiaError } from '../src/messages/server.ts';
import { refused_after_answer, split_set_cookie } from '../src/server/cookie-carry.ts';

const kit_require = createRequire(
	createRequire(import.meta.url).resolve('@sveltejs/kit/package.json')
);
const { splitCookiesString } = kit_require('set-cookie-parser') as {
	splitCookiesString: (s: string) => string[];
};

const PIECES = [
	'a=1',
	'b=two',
	'sid=x%20y',
	'; Path=/',
	'; Expires=Wed, 21 Oct 2015 07:28:00 GMT',
	'; Max-Age=0',
	'; HttpOnly',
	', ',
	',',
	' ',
	'=',
	';',
	'c',
	'=v,w',
	'\t'
];

function seeded(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (s * 1_664_525 + 1_013_904_223) >>> 0;
		return s / 2 ** 32;
	};
}

describe('split_set_cookie', () => {
	it('splits a joined header as Kit does', () => {
		expect(
			split_set_cookie('a=1; Path=/; Expires=Wed, 21 Oct 2015 07:28:00 GMT, b=2; Path=/x')
		).toEqual(['a=1; Path=/; Expires=Wed, 21 Oct 2015 07:28:00 GMT', 'b=2; Path=/x']);
	});

	it('matches set-cookie-parser on 3000 seeded headers', () => {
		const next = seeded(2362);
		for (let i = 0; i < 3000; i++) {
			const n = 1 + Math.floor(next() * 10);
			let header = '';
			for (let j = 0; j < n; j++) header += PIECES[Math.floor(next() * PIECES.length)];
			expect(split_set_cookie(header), header).toEqual(splitCookiesString(header));
		}
	});
});

describe('refused_after_answer', () => {
	it('is true for ogygia’s refusal and Kit’s after-response guard, and nothing else', () => {
		expect(refused_after_answer(new OgygiaError('cookie_after_answer', { name: 'a' }))).toBe(true);
		expect(
			refused_after_answer(
				new Error('Cannot use `cookies.set(...)` after the response has been generated')
			)
		).toBe(true);
		expect(refused_after_answer(new Error('Cookie "a" is too large'))).toBe(false);
		expect(refused_after_answer({ code: 'cookie_after_answer' })).toBe(false);
		expect(refused_after_answer(undefined)).toBe(false);
	});
});
