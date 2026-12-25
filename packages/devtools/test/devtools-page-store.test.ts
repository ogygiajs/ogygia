/**
 * THE PAGE STORE IN DEVTOOLS (devtools/page-store.ts, postrender §18.2): the `server.postrender`
 * events a request reported, read back as one row per page.
 */
import { describe, expect, it } from 'vitest';
import type { DevtoolsEvent } from '@ogygia/core/events';
import { page_store_rows } from '../src/devtools/page-store.ts';

let seq = 0;
const ev = (fields: Record<string, unknown>): DevtoolsEvent =>
	({
		domain: 'server',
		name: 'server.postrender',
		v: 1,
		seq: seq++,
		t: seq,
		realm: 'server',
		...fields
	}) as DevtoolsEvent;

const FRESH = { ttl: 60, swr: 0, sie: 600, read: 1_000, until: null };

describe('the page store in devtools', () => {
	it('devtools shows a page’s tree, freshness, tags and last edge key result', () => {
		const rows = page_store_rows([
			ev({ op: 'lookup', url: '/p', resource: '/p', tree: ['n./p', 'l./p&f:x;x1=a'] }),
			ev({ op: 'walk', url: '/p', walk: [['flag@main:hero', 'a']] }),
			ev({ op: 'node', url: '/p', vary: 'flag@main:hero' }),
			ev({ op: 'edge-key', url: '/p', key: 'not-covered' }),
			ev({ op: 'hit', url: '/p', fresh: FRESH, tags: ['og.r.1', 'og.b.2'], bytes: 120 }),
			ev({ op: 'edge-key', url: '/p', key: 'covers' }),
			ev({ op: 'lookup', url: '/q', resource: '/q' }),
			ev({ op: 'refused', url: '/q', code: 'set_cookie' })
		]);
		expect(rows).toEqual([
			{
				url: '/p',
				resource: '/p',
				tree: ['n./p', 'l./p&f:x;x1=a'],
				walk: [['flag@main:hero', 'a']],
				nodes: ['flag@main:hero'],
				outcome: 'hit',
				code: null,
				fresh: FRESH,
				tags: ['og.r.1', 'og.b.2'],
				bytes: 120,
				edgeKey: 'covers'
			},
			{
				url: '/q',
				resource: '/q',
				tree: [],
				walk: [],
				nodes: [],
				outcome: 'refused',
				code: 'set_cookie',
				fresh: null,
				tags: [],
				bytes: null,
				edgeKey: null
			}
		]);
	});

	it('other events, and page store events with no page, make no row', () => {
		const rows = page_store_rows([
			{ ...ev({}), name: 'server.delta.skip', fp: 'x' } as unknown as DevtoolsEvent,
			ev({ op: 'evicted', what: '{"path":"/p"}', count: 2 })
		]);
		expect(rows).toEqual([]);
	});
});
