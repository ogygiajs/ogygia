// Answers a returning visitor's browser receives in parallel each write the whole `og-a`, and the
// browser keeps the last. Stickiness through that needs an adapter that answers one visitor the
// same way every time (FirstVisitRace's KeepsArm, its planted bug vendor_not_per_visitor). The first
// test walks the trace that planted bug gives, in the code.
import { expect, test } from 'vitest';
import { defineAdapter, defineFlags, stored, type Query } from '../src/index.ts';
import { decode } from '../src/stored.ts';
import { signedFor, testRequest } from '../src/testing.ts';

const SECRET = 'parallel-secret';
const VID = 'browser-parallel-0001';

/** A vendor that answers each ask with the next arm of `answers`, whoever asks. */
function vendor_of(answers: () => string) {
	return defineAdapter({
		name: 'vendor',
		decide: {
			local: true,
			needs: 'none',
			handles: ['s', 't'],
			run: (qs: readonly Query[]) => Object.fromEntries(qs.map((q) => [q.name, answers()]))
		}
	});
}

function setup(answers: () => string) {
	const flags = defineFlags({
		id: 'parallel',
		adapters: [stored({ secret: SECRET }), vendor_of(answers)]
	});
	const sticky = { s: flags.flag('s', { a: 1, b: 1 }), t: flags.flag('t', { a: 1, b: 1 }) };
	return { flags, sticky };
}

const entries = (og_a: string | undefined) => {
	const p = decode(og_a, [SECRET]);
	return p.state === 'ok' ? Object.fromEntries([...p.entries].map(([n, e]) => [n, e.variant])) : {};
};

test('two parallel first reads of one flag by a vendor that answers a visitor differently each time leave the browser in the arm it saw last', async () => {
	const arms = ['a', 'b'];
	const { flags, sticky } = setup(() => arms.shift() ?? 'b');
	const jar = { 'og-a': signedFor({ s: 'b' }, SECRET) };
	const r1 = testRequest(flags, { browser: VID, cookies: { ...jar } });
	const r2 = testRequest(flags, { browser: VID, cookies: { ...jar } });
	const shown = (await flags.decisions(r1.event, { d: sticky.t })).d.variant;
	expect((await flags.decisions(r2.event, { d: sticky.t })).d.variant).toBe('b');
	const l1 = r1.answer()['og-a'];
	const l2 = r2.answer()['og-a'];
	expect(entries(l1)).toEqual({ s: 'b', t: 'a' });
	expect(entries(l2)).toEqual({ s: 'b', t: 'b' });
	const r3 = testRequest(flags, { browser: VID, cookies: { 'og-a': l2! } });
	const later = (await flags.decisions(r3.event, { d: sticky.t })).d.variant;
	expect(shown).toBe('a');
	expect(later).toBe('b');
});

test("a parallel answer that read another flag drops the first one's og-a entry; a vendor that answers a visitor the same way keeps them in their arm", async () => {
	for (const per_visitor of [true, false]) {
		let asked = 0;
		const { flags, sticky } = setup(() => (per_visitor || asked++ === 0 ? 'b' : 'a'));
		const r1 = testRequest(flags, { browser: VID });
		const r2 = testRequest(flags, { browser: VID });
		const shown = (await flags.decisions(r1.event, { d: sticky.s })).d.variant;
		await flags.decisions(r2.event, { d: sticky.t });
		expect(entries(r1.answer()['og-a'])).toEqual({ s: 'b' });
		const kept = r2.answer()['og-a'];
		expect(entries(kept)).toEqual({ t: per_visitor ? 'b' : 'a' });
		const r3 = testRequest(flags, { browser: VID, cookies: { 'og-a': kept! } });
		const later = (await flags.decisions(r3.event, { d: sticky.s })).d.variant;
		expect(later === shown).toBe(per_visitor);
	}
});
