// `ctx.id()`: an id unique within the page, parts it loads later included.
import { describe, expect, it } from 'vitest';
import { fc, fuzz } from '@ogygia/config/html-fuzz';
import { rewrite } from '../src/index.ts';
import { Ids } from '../src/pass.ts';
import type { ElementRewrite, PageRewrite, RewriteContext } from '../src/types.ts';
import { doc, island, response } from './fixtures/response.ts';

const ANSWER_ID = /^([a-z][0-9a-z]{6})-(\d+)$/;

/** A rewrite that writes one id into each element it renders. */
function labelled(match: string): ElementRewrite {
	return {
		match,
		render: (els, ctx) => els.map((el) => el.html.replace('>', ` data-id="${ctx.id()}">`))
	};
}

const ids_in = (html: string) => [...html.matchAll(/data-id="([^"]*)"/g)].map((m) => m[1]);

describe('ctx.id()', () => {
	it('a document response counts 1, 2, … across its chunks and its rewrites', async () => {
		const { chunk } = response([labelled('x-a'), labelled('x-b')]);
		const first = await chunk(doc('<x-a>1</x-a><x-b>2</x-b>').replace('</body></html>', ''), {
			done: false
		});
		const second = await chunk('<x-a>3</x-a><x-b>4</x-b></body></html>');
		expect(ids_in(first.html)).toEqual(['1', '2']);
		expect(ids_in(second.html)).toEqual(['3', '4']);
	});

	it('a region answer’s ids carry a short prefix of its own, the same within the answer and another in the next one', async () => {
		const a = await response([labelled('x-a')]).pass.region('<x-a>1</x-a><x-a>2</x-a>');
		const b = await response([labelled('x-a')]).pass.region('<x-a>1</x-a>');
		const [one, two] = ids_in(a).map((id) => ANSWER_ID.exec(id)!);
		const [other] = ids_in(b).map((id) => ANSWER_ID.exec(id)!);
		expect(one[1]).toBe(two[1]);
		expect([one[2], two[2]]).toEqual(['1', '2']);
		expect(other[1]).not.toBe(one[1]);
		expect(other[2]).toBe('1');
	});

	it('equal elements of one batch whose render took ids get their own render, and their own ids', async () => {
		const seen: number[] = [];
		const { chunk } = response([
			{
				match: 'x-a',
				render: (els, ctx) => (
					seen.push(els.length),
					els.map((el) => el.html.replace('>', ` data-id="${ctx.id()}">`))
				)
			}
		]);
		const out = await chunk(doc('<x-a>same</x-a><x-a>same</x-a><x-a>same</x-a>'));
		expect(ids_in(out.html)).toEqual(['1', '2', '3']);
		expect(seen).toEqual([1, 2]);
	});

	it('equal elements whose render took no id are still rendered once', async () => {
		const seen: number[] = [];
		const { chunk } = response([
			{ match: 'x-a', render: (els) => (seen.push(els.length), els.map((el) => el.html)) }
		]);
		await chunk(doc('<x-a>same</x-a><x-a>same</x-a>'));
		expect(seen).toEqual([1]);
	});

	it('cards that differ only in what they hold render apart when they take ids, so each card has its own', async () => {
		const { chunk } = response([{ ...labelled('x-card'), hold: ['x-panel'] }]);
		const out = await chunk(
			doc('<x-card><x-panel>A</x-panel></x-card><x-card><x-panel>B</x-panel></x-card>')
		);
		expect(out.html).toContain(
			'<x-card data-id="1"><x-panel>A</x-panel></x-card><x-card data-id="2"><x-panel>B</x-panel></x-card>'
		);
	});

	it('equal elements whose batch failed, each retried alone, still get their own ids', async () => {
		const { chunk, failed } = response([
			{
				match: 'x-a',
				render: (els, ctx) => {
					if (els.length > 1) throw new Error('no batches');
					return els.map((el) => el.html.replace('>', ` data-id="${ctx.id()}">`));
				}
			}
		]);
		const out = await chunk(doc('<x-a>same</x-a><x-a>same</x-a><x-b></x-b><x-a>other</x-a>'));
		expect(failed).toEqual([]);
		expect(new Set(ids_in(out.html)).size).toBe(3);
	});

	it('a page the router fetches is an answer too: its ids carry a prefix of its own', async () => {
		const { pass } = response([labelled('x-a')]);
		const out = await pass.document(doc('<x-a>1</x-a><x-a>2</x-a>'), {
			csr: false,
			answer: true,
			head: true,
			body: true,
			done: true
		});
		const [one, two] = ids_in(out.html).map((id) => ANSWER_ID.exec(id));
		expect(one?.[1]).toBe(two?.[1]);
		expect([one?.[2], two?.[2]]).toEqual(['1', '2']);
	});

	it('a page rewrite gets one too, in a document and in a region answer', async () => {
		const page: PageRewrite = { page: (html, ctx) => `${html}${ctx.id()},${ctx.id()}` };
		const { chunk } = response([page]);
		expect((await chunk(doc(island('<p>a</p>')))).html.endsWith('1,2')).toBe(true);
		const answer = await response([page]).pass.region('<p>a</p>');
		expect(answer.split('</p>')[1]).toMatch(/^[a-z][0-9a-z]{6}-1,[a-z][0-9a-z]{6}-2$/);
	});

	it('.html() counts from 1 on each call, takes a region prefix for a region, and keeps an id function it is given', async () => {
		const rw = rewrite({ page: (html, ctx) => `${html}${ctx.id()}${ctx.id()}` });
		expect(await rw.html('a')).toBe('a12');
		expect(await rw.html('a')).toBe('a12');
		expect(await rw.html('a', { kind: 'region' })).toMatch(
			/^a[a-z][0-9a-z]{6}-1[a-z][0-9a-z]{6}-2$/
		);
		expect(await rw.html('a', { id: () => 'mine' })).toBe('aminemine');
	});

	it('.check() hands render a context with an id', async () => {
		let ctx: RewriteContext | null = null;
		await rewrite({
			match: 'x-',
			render: (els, c) => {
				ctx = c;
				return els.map((e) => e.html);
			}
		}).check('<x-a>1</x-a>');
		expect(ctx!.id()).toMatch(ANSWER_ID);
	});
});

const ID_RULES = (id: string) =>
	id !== '0' && !id.includes('.') && !id.includes('--') && !/\s/.test(id) && id.length > 0;

describe('ctx.id() rules (a component library splits markers on "." and puts ids in comments)', () => {
	it('fuzz: a page and its answers never get an id with ".", "--" or whitespace, never "0", and never the same one twice', () => {
		fuzz(
			fc.record({
				page: fc.integer({ min: 0, max: 40 }),
				answers: fc.array(fc.integer({ min: 1, max: 40 }), { maxLength: 30 })
			}),
			({ page, answers }) => {
				const all: string[] = [];
				const doc_ids = new Ids();
				for (let i = 0; i < page; i++) all.push(doc_ids.next(false));
				for (const n of answers) {
					const ids = new Ids();
					for (let i = 0; i < n; i++) all.push(ids.next(true));
				}
				for (const id of all) expect(ID_RULES(id), id).toBe(true);
				expect(new Set(all).size).toBe(all.length);
				if (page) expect(all[0]).toBe('1');
			}
		);
	});

	it('an id asked for after render resolved, still in the request, goes on counting and keeps the rules', async () => {
		let kept: RewriteContext | null = null;
		const rw: ElementRewrite = {
			match: 'x-',
			render: (els, ctx) => {
				kept = ctx;
				return els.map((e) => e.html.replace('>', ` data-id="${ctx.id()}">`));
			}
		};
		const out = await response([rw]).pass.region('<x-a>1</x-a>');
		const [first] = ids_in(out);
		const later = kept!.id();
		const [, prefix, n] = ANSWER_ID.exec(later)!;
		expect(first).toBe(`${prefix}-1`);
		expect(n).toBe('2');
		expect(ID_RULES(later)).toBe(true);
		const { chunk } = response([rw]);
		await chunk(doc('<x-a>1</x-a>'));
		expect(kept!.id()).toBe('2');
	});
});
