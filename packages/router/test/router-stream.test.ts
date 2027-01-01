import { afterEach, describe, expect, it, vi } from 'vitest';
import { scope } from '@ogygia/machine';
import {
	bake_yield,
	late_region_chunks,
	merge_chunks,
	own_page,
	page_slot_chunks,
	SlotOwners,
	stream_document,
	until_drained,
	type LateChunk
} from '../src/stream.ts';

const DOC = '<html><head></head><body><main></main></body></html>';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function* chunks(...list: LateChunk[]): AsyncGenerator<LateChunk> {
	yield* list;
}

describe('a streamed response', () => {
	it('drops a content-length the page response carried, so the stream is not cut short', () => {
		const res = stream_document(
			DOC,
			new Response('', { headers: { 'content-length': '12' } }),
			chunks()
		);
		expect(res.headers.get('content-length')).toBeNull();
	});

	it('sets cache-control: no-transform when the page set no cache-control', () => {
		const res = stream_document(DOC, new Response(''), chunks());
		expect(res.headers.get('cache-control')).toBe('no-transform');
	});

	it('adds no-transform to a cache-control the page set, keeping what it said', () => {
		const res = stream_document(
			DOC,
			new Response('', { headers: { 'cache-control': 'private, max-age=0' } }),
			chunks()
		);
		expect(res.headers.get('cache-control')).toBe('private, max-age=0, no-transform');
	});

	it('leaves a cache-control that already says no-transform as it is', () => {
		const res = stream_document(
			DOC,
			new Response('', { headers: { 'cache-control': 'No-Transform, public' } }),
			chunks()
		);
		expect(res.headers.get('cache-control')).toBe('No-Transform, public');
	});

	it('puts the error card of a throwing chunk source in the slot it was given', async () => {
		async function* broken(): AsyncGenerator<LateChunk> {
			yield* chunks();
			throw new Error('db down');
		}
		const html = await stream_document(DOC, new Response(''), broken(), 'slot-7').text();
		expect(html).toMatch(/<template[^>]*slot-7[^>]*>[^]*data-og-late-error/);
		expect(html).not.toContain('db down');
	});

	it('ends the page generator when the request it belongs to ends', async () => {
		const seen = { ended: false };
		async function* slow(): AsyncGenerator<LateChunk> {
			try {
				for (let i = 0; ; i++) {
					await sleep(10);
					yield { slot: 'pg', html: `<p>${i}</p>` };
				}
			} finally {
				seen.ended = true;
			}
		}
		const request = scope();
		const reader = stream_document(
			DOC,
			new Response(''),
			slow(),
			undefined,
			request
		).body!.getReader();
		await reader.read();
		await reader.read();
		request.close();
		await sleep(30);
		expect(seen.ended).toBe(true);
	});
});

describe('a late part that fails', () => {
	const late = (ms: number, v: unknown) => sleep(ms).then(() => v);
	const card_in = (slot: string) =>
		new RegExp(`<template data-og-late="${slot}"><div data-og-late-error`);
	const none = () => null;
	afterEach(() => void vi.restoreAllMocks());

	it('fills the page slot with its card when the page throws, and still streams every late region pending', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		async function* page(): AsyncGenerator<unknown> {
			yield '<p>first</p>';
			throw new Error('the page failed');
		}
		const request = scope();
		const gen = page();
		await gen.next();
		const rest = merge_chunks(
			page_slot_chunks(own_page(gen, request)),
			late_region_chunks([{ id: 'r1', promise: late(10, '<p>region one</p>') }])
		);
		const html = await stream_document(
			DOC,
			new Response(''),
			until_drained(rest, none),
			'pg',
			request
		).text();
		expect(html).toMatch(card_in('pg'));
		expect(html).toContain('<template data-og-late="r1"><p>region one</p></template>');
		expect(html.endsWith('</body></html>')).toBe(true);
	});

	it('gives a late region whose value cannot bake its own card, and still streams the others', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const rest = late_region_chunks([
			{ id: 'r1', promise: late(0, 42) },
			{ id: 'r2', promise: late(10, '<p>region two</p>') }
		]);
		const html = await stream_document(
			DOC,
			new Response(''),
			until_drained(rest, none),
			'pg'
		).text();
		expect(html).toMatch(card_in('r1'));
		expect(html).toContain('<template data-og-late="r2"><p>region two</p></template>');
		expect(html).not.toMatch(card_in('pg'));
		expect(html.endsWith('</body></html>')).toBe(true);
	});
});

describe('bake_yield', () => {
	it('bakes a region still waiting on its promise (a sync generator yields it unresolved)', async () => {
		expect(await bake_yield(Promise.resolve({ kind: 'inline', html: '<p>late</p>' }))).toBe(
			'<p>late</p>'
		);
	});
});

describe('a late region placed inside the page slot belongs to it (#2972)', () => {
	const late = (ms: number, v: unknown) => sleep(ms).then(() => v);
	const once = (list: { id: string; promise: Promise<unknown> }[]) => {
		let given = false;
		return () => (given ? null : ((given = true), list));
	};
	const DOC_NESTED =
		'<html><head></head><body><og-late-slot data-og-slot="pg" style="display:contents"><p>first</p><og-late-slot data-og-slot="r0" style="display:contents">…</og-late-slot></og-late-slot><og-late-slot data-og-slot="r1" style="display:contents">…</og-late-slot></body></html>';
	afterEach(() => void vi.restoreAllMocks());

	it('is cancelled and never sent when the page throws, while a region outside the page slot still streams', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		async function* page(): AsyncGenerator<unknown> {
			yield '<p>first</p>';
			throw new Error('the page failed');
		}
		const request = scope();
		const gen = page();
		await gen.next();
		const baked: string[] = [];
		const value = (id: string) => ({
			get html() {
				baked.push(id);
				return `<p>${id}</p>`;
			}
		});
		const html = await stream_document(
			DOC_NESTED,
			new Response(''),
			until_drained(
				page_slot_chunks(own_page(gen, request)),
				once([
					{ id: 'r0', promise: late(20, value('r0')) },
					{ id: 'r1', promise: late(20, value('r1')) }
				]),
				DOC_NESTED
			),
			'pg',
			request
		).text();
		expect([html.includes('data-og-late="r0"'), html.includes('data-og-late="r1"'), baked]).toEqual(
			[false, true, ['r1']]
		);
	});

	it("is cancelled and never sent when the page's next yield replaces the part that held it", async () => {
		async function* page(): AsyncGenerator<unknown> {
			yield '<p>first</p>';
			yield '<p>second</p>';
		}
		const request = scope();
		const gen = page();
		await gen.next();
		const html = await stream_document(
			DOC_NESTED,
			new Response(''),
			until_drained(
				page_slot_chunks(own_page(gen, request)),
				once([{ id: 'r0', promise: late(20, '<p>r0</p>') }]),
				DOC_NESTED
			),
			'pg',
			request
		).text();
		expect([
			html.includes('<template data-og-late="pg"><p>second</p>'),
			html.includes('data-og-late="r0"')
		]).toEqual([true, false]);
	});
});

describe('who owns a late slot’s work (#2972)', () => {
	it('a slot whose id holds a quote taking new content leaves another slot’s regions running', () => {
		const owners = new SlotOwners(
			scope(),
			'<og-late-slot data-og-slot="r1"><og-late-slot data-og-slot="r2">…</og-late-slot></og-late-slot>'
		);
		const r2 = owners.owner('r2');
		owners.placed('r1"', '<p>new</p>');
		expect(r2.closed).toBe(false);
	});

	it('an og-late-slot with no slot id does not end the scope of the slot that holds it', () => {
		const owners = new SlotOwners(
			scope(),
			'<og-late-slot data-og-slot="pg"><og-late-slot>…</og-late-slot><og-late-slot data-og-slot="r0">…</og-late-slot></og-late-slot>'
		);
		const r0 = owners.owner('r0');
		owners.placed('pg', '<p>next</p>');
		expect(r0.closed).toBe(true);
	});
});
