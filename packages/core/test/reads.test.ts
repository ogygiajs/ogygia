import { afterEach, describe, expect, it } from 'vitest';
import {
	note_vary,
	observe_reads,
	open_reads,
	ReadSet,
	set_listed_reads,
	set_open_reads,
	set_vary_keyed
} from '../src/plugin/reads.ts';

afterEach(() => set_open_reads(null));

describe('read sets', () => {
	it('a read lands in its own set and in every set around it; the first one names each', () => {
		const page = new ReadSet();
		const hole = new ReadSet(page);
		const inner = new ReadSet(hole);
		page.vary('flag:hero');
		inner.vary('cookie:session');
		expect(inner.perVisitor).toBe('cookie:session');
		expect(hole.perVisitor).toBe('cookie:session');
		expect(page.perVisitor).toBe('flag:hero');
	});

	it('a page.data read lands in every set around it', () => {
		const page = new ReadSet();
		const hole = new ReadSet(page);
		hole.page();
		expect(hole.pageData).toBe(true);
		expect(page.pageData).toBe(true);
	});

	it("a read with no work running lands in the request's set; under work, in both", () => {
		const request = new ReadSet();
		note_vary(request, 'header:authorization');
		expect(request.perVisitor).toBe('header:authorization');

		const other = new ReadSet();
		const work = new ReadSet();
		set_open_reads(() => work);
		note_vary(other, 'cookie:x');
		expect(work.perVisitor).toBe('cookie:x');
		expect(other.perVisitor).toBe('cookie:x');
	});

	it('two module instances of this file (a plugin package and core) share the running set', async () => {
		const copy = (await import(
			// @ts-expect-error -- `?copy` loads a second instance of the module; TypeScript has no declaration for the query
			'../src/plugin/reads.ts?copy'
		)) as typeof import('../src/plugin/reads.ts');
		expect(copy.open_reads).not.toBe(open_reads);
		const work = new ReadSet();
		set_open_reads(() => work);
		expect(copy.open_reads()).toBe(work);
	});
});

describe('an identity header a proxy adds is a personal read (a render that reads it is never shared)', () => {
	const event_with = (headers: Record<string, string>) => ({
		request: new Request('https://app.test/', { headers }),
		cookies: { get: () => undefined, getAll: () => [] },
		locals: {},
		getClientAddress: () => '198.51.100.4'
	});
	for (const header of [
		'x-forwarded-user',
		'x-forwarded-email',
		'remote-user',
		'x-ssl-client-s-dn',
		'x-ms-client-principal-name',
		'x-amzn-oidc-identity',
		'cf-access-jwt-assertion',
		'x-client-cert'
	]) {
		it(`${header} read by name`, () => {
			const event = event_with({ [header]: 'alice' });
			const reads = new ReadSet();
			observe_reads(event as never, reads);
			event.request.headers.get(header);
			expect(reads.perVisitor).toBe(`header:${header}`);
		});
		it(`the headers read whole while ${header} is there`, () => {
			const event = event_with({ [header]: 'alice' });
			const reads = new ReadSet();
			observe_reads(event as never, reads);
			const _all = [...event.request.headers];
			expect(reads.perVisitor).toBe('headers');
		});
	}
	it('a header the browser sets about the request (accept, sec-fetch-user, sec-ch-ua) or a delivery header (x-request-id) is not personal', () => {
		const event = event_with({
			accept: 'text/html',
			'sec-fetch-user': '?1',
			'sec-ch-ua': '"Chromium";v="140"',
			'x-request-id': 'r1'
		});
		const reads = new ReadSet();
		observe_reads(event as never, reads);
		for (const name of ['accept', 'sec-fetch-user', 'sec-ch-ua', 'x-request-id'])
			event.request.headers.get(name);
		const _all = [...event.request.headers];
		expect(reads.perVisitor).toBeNull();
	});
});

describe('cookies and headers the app lists in vary', () => {
	const listed = (said: string[]) => ({
		cookie: (name: string) => name === 'theme',
		header: (name: string) => name === 'x-region',
		inert: (name: string) => name.startsWith('_ga'),
		inert_read: (name: string) => said.push(name)
	});
	const event_with = (cookies: Record<string, string>, headers: Record<string, string> = {}) => ({
		request: new Request('https://app.test/', { headers }),
		url: new URL('https://app.test/'),
		cookies: {
			get: (name: string) => cookies[name],
			getAll: () => Object.entries(cookies).map(([name, value]) => ({ name, value }))
		},
		locals: {},
		getClientAddress: () => '198.51.100.4'
	});
	afterEach(() => {
		set_listed_reads(null);
		set_vary_keyed(null);
	});

	it('a listed cookie read is a vary with its value, and an absent one reads as empty', () => {
		set_listed_reads(listed([]));
		set_vary_keyed((name) => name === 'cookie:theme');
		const event = event_with({ theme: 'dark' });
		const reads = new ReadSet();
		observe_reads(event as never, reads);
		event.cookies.get('theme');
		expect([...reads.varies]).toEqual([['cookie:theme', 'dark']]);
		expect(reads.perVisitor).toBeNull();
		const absent = event_with({});
		const absent_reads = new ReadSet();
		observe_reads(absent as never, absent_reads);
		absent.cookies.get('theme');
		expect([...absent_reads.varies]).toEqual([['cookie:theme', '']]);
		expect(absent_reads.perVisitor).toBeNull();
	});

	it('a listed header read is a vary with its value', () => {
		set_listed_reads(listed([]));
		set_vary_keyed((name) => name === 'header:x-region');
		const event = event_with({}, { 'x-region': 'eu' });
		const reads = new ReadSet();
		observe_reads(event as never, reads);
		event.request.headers.get('x-region');
		expect(reads.varies.get('header:x-region')).toBe('eu');
		expect(reads.perVisitor).toBeNull();
	});

	it('a read of an inert cookie is said, and still varies per visitor', () => {
		const said: string[] = [];
		set_listed_reads(listed(said));
		const event = event_with({ _ga: '1' });
		const reads = new ReadSet();
		observe_reads(event as never, reads);
		event.cookies.get('_ga');
		expect(said).toEqual(['_ga']);
		expect(reads.perVisitor).toBe('cookie:_ga');
	});

	it('without a listing, every cookie read varies per visitor, as before', () => {
		const event = event_with({ theme: 'dark' });
		const reads = new ReadSet();
		observe_reads(event as never, reads);
		event.cookies.get('theme');
		expect(reads.perVisitor).toBe('cookie:theme');
		expect(reads.varies.get('cookie:theme')).toBeNull();
	});
});
