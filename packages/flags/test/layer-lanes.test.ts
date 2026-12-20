// LAYER LANES ARE INDEPENDENT, STABLE AND BALANCED (#2953). A layer picks each visitor's owner
// among its members. Two layers must split the same visitors independently (two experiments on
// different surfaces are never confounded), adding a member must only take visitors to the new
// member (a running experiment's arms never reshuffle), and every member gets its share.
// Every count here is over a fixed id set, so each test is deterministic; the bounds are at least
// six standard deviations wide for what an independent, uniform split would give.
import { describe, expect, it } from 'vitest';
import { decide, flag, type CtxLike } from '../src/index.ts';
import { startPlugin } from '@ogygia/core/plugin/testing';
import server from '../src/server.ts';

startPlugin(server, { name: '@ogygia/flags' });
decide({ overrides: () => true, source: undefined, exposure: undefined });

const N = 4000;
const IDS = Array.from({ length: N }, (_, i) => `v${i}`);

/** A fresh request per read: reads are memoized per request. */
function ctx(vid: string): CtxLike {
	const url = 'http://s/x';
	return {
		request: new Request(url),
		url: new URL(url),
		cookies: { get: (n: string) => (n === 'og-vid' ? vid : undefined) }
	};
}

/** The layer's members, each at 100% so a member answers on exactly when it owns the visitor. */
function layer(group: string, names: readonly string[]) {
	return names.map((name) => ({ name, read: flag(name, 100, { layer: group }) }));
}

/** The member that owns each id (the one that answers on). */
function owners(members: ReturnType<typeof layer>): string[] {
	return IDS.map((id) => {
		const on = members.filter((m) => m.read(ctx(id)) === true).map((m) => m.name);
		expect(on.length).toBe(1);
		return on[0];
	});
}

describe('layer lanes', () => {
	it('two layers split the same visitors independently of each other', () => {
		const hero = owners(layer('lanes-hero', ['lanes-hero-video', 'lanes-hero-quiz']));
		const checkout = owners(
			layer('lanes-checkout', ['lanes-checkout-upsell', 'lanes-checkout-banner'])
		);
		// Independent halves overlap on a quarter: 1000 expected, standard deviation about 27.
		for (const h of ['lanes-hero-video', 'lanes-hero-quiz']) {
			for (const k of ['lanes-checkout-upsell', 'lanes-checkout-banner']) {
				let both = 0;
				for (let i = 0; i < N; i++) if (hero[i] === h && checkout[i] === k) both++;
				expect(both, `${h} and ${k}`).toBeGreaterThan(N / 4 - 170);
				expect(both, `${h} and ${k}`).toBeLessThan(N / 4 + 170);
			}
		}
	});

	it('adding a member to a layer never moves a visitor between the members it had', () => {
		const before = owners(layer('lanes-promo', ['lanes-promo-a', 'lanes-promo-b']));
		const after = owners(layer('lanes-promo', ['lanes-promo-a', 'lanes-promo-b', 'lanes-promo-c']));
		let moved_to_new = 0;
		for (let i = 0; i < N; i++) {
			if (after[i] === before[i]) continue;
			expect(after[i], `visitor ${IDS[i]} moved from ${before[i]}`).toBe('lanes-promo-c');
			moved_to_new++;
		}
		// The new member takes its third: 1333 expected, standard deviation about 30.
		expect(moved_to_new).toBeGreaterThan(N / 3 - 180);
		expect(moved_to_new).toBeLessThan(N / 3 + 180);
	});

	it('a layer and member whose names join to the same text as another pair still split independently', () => {
		const joined = owners(layer('lanes-sep:x', ['lanes-sep-a', 'lanes-sep-b']));
		const plain = owners(layer('lanes-sep', ['x:lanes-sep-a', 'x:lanes-sep-b']));
		let both = 0;
		for (let i = 0; i < N; i++)
			if (joined[i] === 'lanes-sep-a' && plain[i] === 'x:lanes-sep-a') both++;
		expect(both).toBeGreaterThan(N / 4 - 170);
		expect(both).toBeLessThan(N / 4 + 170);
	});

	for (const lanes of [2, 3, 4, 8]) {
		it(`each of ${lanes} members gets its share, of everyone and of each lane of a 2-member layer`, () => {
			const names = Array.from({ length: lanes }, (_, i) => `lanes-share${lanes}-${i}`);
			const own = owners(layer(`lanes-share${lanes}`, names));
			const other = owners(
				layer(`lanes-split${lanes}`, [`lanes-split${lanes}-x`, `lanes-split${lanes}-y`])
			);
			for (const slice of [null, `lanes-split${lanes}-x`, `lanes-split${lanes}-y`]) {
				const ids = own.filter((_, i) => slice === null || other[i] === slice);
				const p = 1 / lanes;
				const sd = Math.sqrt(ids.length * p * (1 - p));
				for (const name of names) {
					const got = ids.filter((o) => o === name).length;
					const want = ids.length * p;
					expect(got, `${name} in ${slice ?? 'everyone'}`).toBeGreaterThan(want - 6 * sd);
					expect(got, `${name} in ${slice ?? 'everyone'}`).toBeLessThan(want + 6 * sd);
				}
			}
		});
	}
});
