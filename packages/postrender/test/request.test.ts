// The two tables a request meets before and after its render (§5): every row listed.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { table, dead_fields } from '@ogygia/machine/testing';
import { REQUEST } from '../src/request.ts';
import { route_problem, route_policy } from '../src/route.ts';
import { refused_before_body } from '../src/refuse.ts';

describe('REQUEST', () => {
	it('every row is what it was', () => {
		expect(table(REQUEST, { max: 20_000 })).toMatchSnapshot();
	});
	it('reads every field it lists', () => {
		expect(dead_fields(REQUEST, { max: 20_000 })).toEqual([]);
	});
	it('a bypassed GET is personal, so a cache never stores the bypassed answer', () => {
		const plan = REQUEST.decide({
			method: 'get',
			kind: 'page',
			query: 'none',
			private: false,
			building: false,
			route: 'on',
			form: true,
			credentials: false,
			bypass: true,
			dev: false
		});
		expect(plan.personal).toBe(true);
		expect(plan.store).toBe(false);
	});
});

describe('route policy', () => {
	it('says what is wrong with a config', () => {
		expect(route_problem({ keep: 'yes' })).toMatch(/keep/);
		expect(route_problem({ fresh: { ttl: -1 } })).toMatch(/fresh.ttl/);
		expect(route_problem({ forms: ['html'] })).toMatch(/forms/);
		expect(route_problem({ other: 1 })).toMatch(/unknown key/);
		expect(route_problem({ keep: 'with-credentials', fresh: { swr: 30 }, forms: ['data'] })).toBe(
			null
		);
	});
	it('the package claims `postrender` in its manifest, so the build reads it from Kit pages', () => {
		const manifest = JSON.parse(
			readFileSync(new URL('../package.json', import.meta.url), 'utf8')
		) as { ogygia?: { routeConfig?: string[] } };
		expect(manifest.ogygia?.routeConfig).toEqual(['postrender']);
	});
	it('a route that says nothing follows the app: all, or opt-in', () => {
		expect(route_policy(undefined, 'all').route).toBe('on');
		expect(route_policy(undefined, 'opt-in').route).toBe('off');
		expect(route_policy({ fresh: { ttl: 5 } }, 'opt-in').route).toBe('on');
	});
});

describe('REFUSE before the body', () => {
	const base = {
		status: 200,
		headers: new Headers({ 'content-type': 'text/html' }),
		form: 'document' as const,
		app: null,
		per_visitor: null,
		cut: null,
		streamed: false
	};
	it('a whole page is not refused', () => expect(refused_before_body(base)).toBe(null));
	it('names each refusal', () => {
		expect(refused_before_body({ ...base, per_visitor: 'cookie:a' })).toEqual({
			code: 'per_visitor_vary',
			vary: 'cookie:a'
		});
		expect(refused_before_body({ ...base, cut: 'x' })?.code).toBe('cut');
		expect(refused_before_body({ ...base, app: 'no-store' })?.code).toBe('app_cache_control');
		expect(refused_before_body({ ...base, status: 500 })?.code).toBe('status');
		expect(
			refused_before_body({ ...base, status: 301, headers: new Headers({ location: '/x' }) })
		).toBe(null);
		expect(
			refused_before_body({ ...base, headers: new Headers({ 'content-type': 'text/plain' }) })?.code
		).toBe('not_html');
		expect(refused_before_body({ ...base, streamed: true })?.code).toBe('streamed');
	});
});
