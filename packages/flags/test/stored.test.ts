import { describe, expect, test, vi } from 'vitest';
import {
	bound,
	decode,
	encode,
	Jar,
	payload_of,
	stored_config,
	week_of,
	type Entry
} from '../src/stored.ts';

const e = (name: string, variant: string, week: number, revision = 0): Entry => ({
	name,
	variant,
	revision,
	week
});

describe('og-a (§9.2)', () => {
	test('a value signed with the first secret verifies under any listed secret', () => {
		const v = encode([e('hero', 'bold', 2900)], 'new');
		expect(v.startsWith('3.')).toBe(true);
		const p = decode(v, ['other', 'new']);
		expect(p.state).toBe('ok');
		expect(p.state === 'ok' && p.entries.get('hero')?.variant).toBe('bold');
	});

	test('a value under no secret is forged, and says whether it parses', () => {
		const v = encode([e('hero', 'bold', 2900)], 'old');
		expect(decode(v, ['new'])).toEqual({ state: 'forged', parses: true });
		expect(decode('3.zzz.yyy', ['new'])).toEqual({ state: 'forged', parses: false });
		expect(decode(undefined, ['new'])).toEqual({ state: 'none' });
	});

	test('entries are written sorted by name', () => {
		expect(payload_of([e('b', 'x', 1), e('a', 'y', 2)])).toBe('a~y~0~2,b~x~0~1');
	});

	test('past maxEntries the oldest stamp drops first, ties by name', () => {
		const kept = bound([e('c', 'x', 5), e('a', 'x', 1), e('b', 'x', 1)], {
			maxEntries: 2,
			maxBytes: 3072
		});
		expect(kept.map((x) => x.name)).toEqual(['b', 'c']);
	});

	test('a jar writes once, ages entries out and cleans names the complete catalog lacks', () => {
		const now = 2900 * 7 * 86_400_000;
		const week = week_of(now);
		const c = stored_config({ secret: 's' });
		const raw = encode(
			[
				e('old', 'x', week - 9),
				e('gone', 'x', week),
				e('cms:a1', 'v2', week),
				e('keep', 'x', week)
			],
			's'
		);
		const jar = new Jar(c, raw);
		jar.set('hero', 'bold', 0, week);
		const metric = vi.fn();
		const line = jar.line(now, new Set(['hero', 'keep']), new Map([['hero', 0]]), true, metric);
		expect(line).not.toBeNull();
		const p = decode(line!.value, ['s']);
		expect(p.state === 'ok' && [...p.entries.keys()].sort()).toEqual(['cms:a1', 'hero', 'keep']);
		expect(metric).toHaveBeenCalledOnce();
	});

	test('cleanup drops nothing while the catalog is incomplete (#110)', () => {
		const now = 2900 * 7 * 86_400_000;
		const week = week_of(now);
		const c = stored_config({ secret: 's' });
		const jar = new Jar(c, encode([e('unvisited', 'x', week)], 's'));
		jar.set('hero', 'bold', 0, week);
		const line = jar.line(now, null, new Map(), true, () => {});
		const p = decode(line!.value, ['s']);
		expect(p.state === 'ok' && p.entries.has('unvisited')).toBe(true);
	});

	test('an entry recorded in this request is never dropped by the bound, even on a tie it would lose by name', () => {
		const now = 2900 * 7 * 86_400_000;
		const week = week_of(now);
		const c = stored_config({ secret: 's', maxEntries: 2 });
		const jar = new Jar(c, encode([e('b', 'treat', week), e('x', 'treat', week)], 's'));
		jar.set('a', 'control', 0, week);
		const line = jar.line(now, null, new Map([['a', 0]]), true, () => {});
		const p = decode(line!.value, ['s']);
		expect(p.state === 'ok' && [...p.entries.keys()].sort()).toEqual(['a', 'x']);
	});

	test('no record, no line', () => {
		const jar = new Jar(stored_config({ secret: 's' }), undefined);
		expect(jar.line(0, null, new Map(), true, () => {})).toBeNull();
	});

	test('stored() without a defined secret is flags_secret_missing', () => {
		expect(() => stored_config({ secret: [undefined] })).toThrow(/flags_secret_missing/);
	});
});
