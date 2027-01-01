import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { set_request_event_stub } from './_stubs/server.request-event.ts';
import {
	claim_inline_style,
	INLINE_STYLE_HASH_BUDGET,
	inline_styles_of,
	join_inline_styles,
	note_inline_style,
	seal_inline_styles
} from '../src/server/inline-styles.ts';
import { EMPTY_REGION_SOURCE, type CspSource } from '../src/server/early-holes-csp.ts';

const hash = (text: string) =>
	`'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
const serving = (request: Request) => set_request_event_stub(() => ({ request }));

afterEach(() => set_request_event_stub(null));

describe('an inlined region sheet joins the page policy (#2731)', () => {
	it('is noted on the request being served as a style hash of its text', () => {
		const request = new Request('https://app.test/a');
		serving(request);
		note_inline_style('/_app/a.css', 'p{color:red}');
		expect(inline_styles_of(request)).toEqual([{ kind: 'style', hash: hash('p{color:red}') }]);
	});

	it('is noted once per request however many regions write it, and hashed once per href', () => {
		const request = new Request('https://app.test/b');
		serving(request);
		note_inline_style('/_app/b.css', 'b{}');
		note_inline_style('/_app/b.css', 'b{}');
		const [first] = inline_styles_of(request);
		const other = new Request('https://app.test/c');
		serving(other);
		note_inline_style('/_app/b.css', 'b{}');
		expect(inline_styles_of(request)).toHaveLength(1);
		expect(inline_styles_of(other)[0]).toBe(first);
	});

	it('outside a request nothing is noted', () => {
		set_request_event_stub(() => {
			throw new Error('no request');
		});
		note_inline_style('/_app/d.css', 'd{}');
		expect(inline_styles_of(undefined)).toEqual([]);
	});

	it('joins the sources a page already has, each once', () => {
		const request = new Request('https://app.test/e');
		serving(request);
		note_inline_style('/_app/e.css', 'e{}');
		const sources: CspSource[] = [EMPTY_REGION_SOURCE];
		join_inline_styles(sources, request);
		join_inline_styles(sources, request);
		expect(sources).toEqual([EMPTY_REGION_SOURCE, { kind: 'style', hash: hash('e{}') }]);
	});

	it('a sheet whose text changes under the same href gets the new text hash, not a stale one', () => {
		const request = new Request('https://app.test/f');
		serving(request);
		note_inline_style('/_app/f.css', 'f{color:red}');
		note_inline_style('/_app/f.css', 'f{color:blue}');
		expect(inline_styles_of(request)).toEqual([
			{ kind: 'style', hash: hash('f{color:red}') },
			{ kind: 'style', hash: hash('f{color:blue}') }
		]);
	});

	it('a style with no href is noted by its text hash, once per request', () => {
		const request = new Request('https://app.test/g');
		serving(request);
		note_inline_style(null, ':root{--theme:1}');
		note_inline_style(null, ':root{--theme:1}');
		expect(inline_styles_of(request)).toEqual([{ kind: 'style', hash: hash(':root{--theme:1}') }]);
	});
});

describe('a region sheet is inlined only while the page policy can still carry its hash (#2738)', () => {
	it('before the policy is written, it is inlined and its hash is noted', () => {
		const request = new Request('https://app.test/h');
		serving(request);
		expect(claim_inline_style('/_app/h.css', 'h{}')).toBe(true);
		expect(inline_styles_of(request)).toEqual([{ kind: 'style', hash: hash('h{}') }]);
	});

	it('once the page policy is written, a late sheet is not inlined and adds no hash', () => {
		const request = new Request('https://app.test/i');
		serving(request);
		join_inline_styles([EMPTY_REGION_SOURCE], request);
		expect(claim_inline_style('/_app/i.css', 'i{}')).toBe(false);
		expect(inline_styles_of(request)).toEqual([]);
	});

	it('a request that answers into a page already served (sealed) inlines nothing', () => {
		const request = new Request('https://app.test/j');
		serving(request);
		seal_inline_styles(request);
		expect(claim_inline_style('/_app/j.css', 'j{}')).toBe(false);
	});

	it('the hashes stop at the byte budget, and the sheets past it are not inlined', () => {
		const request = new Request('https://app.test/k');
		serving(request);
		const claimed: boolean[] = [];
		for (let i = 0; i < 400; i++) claimed.push(claim_inline_style(`/_app/k${i}.css`, `k${i}{}`));
		const bytes = inline_styles_of(request).reduce((n, s) => n + s.hash.length + 1, 0);
		expect([claimed.includes(false), bytes <= INLINE_STYLE_HASH_BUDGET]).toEqual([true, true]);
		expect(claimed.indexOf(false)).toBe(inline_styles_of(request).length);
	});

	it('the same sheet claimed again on the request is inlined again at no cost', () => {
		const request = new Request('https://app.test/l');
		serving(request);
		for (let i = 0; claim_inline_style(`/_app/l${i}.css`, `l${i}{}`); i++);
		expect(claim_inline_style('/_app/l0.css', 'l0{}')).toBe(true);
	});

	it('off any request a sheet is still inlined (no policy to carry)', () => {
		set_request_event_stub(() => {
			throw new Error('no request');
		});
		expect(claim_inline_style('/_app/m.css', 'm{}')).toBe(true);
	});
});
