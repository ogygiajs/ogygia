// Edge hits from CDN logs (§2.6, §15.1, §7.6): an edge hit's exposure carries the decision origin
// recomputed for it, `by` included, and the sample-ratio check counts only assignments by the split
// or a stored entry, rollouts included.
import { describe, expect, test } from 'vitest';
import type { EdgeHit } from '@ogygia/core/plugin';
import { defineFlags, stored } from '../src/index.ts';
import { decl_of, instance_of } from '../src/instance.ts';
import { floor } from '../src/model.ts';
import { signedFor, testRequest } from '../src/testing.ts';
import type { ExposureEvent, FlagEvent, FlagMetric } from '../src/types.ts';

const SECRET = 'test-secret';

/** A browser id whose floor decision of `member` is by `by`. */
function vid_by(member: object, by: string): string {
	const d = decl_of(member);
	for (let i = 0; i < 10_000; i++) {
		const vid = `edgevid${String(i).padStart(5, '0')}`;
		if (floor(d, { key: vid, now: Date.now() }, null).by === by) return vid;
	}
	throw new Error(`no browser id decides ${d.name} by ${by}`);
}

/** The `og-key` an edge stored a page under, naming `varies` with their values. */
function og_key(varies: Readonly<Record<string, string>>): string {
	const parts = Object.entries(varies).map(
		([name, value]) => `${encodeURIComponent(name)};x1=${encodeURIComponent(value)}`
	);
	return ['l.%2F', ...parts].join('&');
}

/** Ingests one edge hit through the app `flags` is wired into; the exposures it queued. */
async function ingest(
	flags: ReturnType<typeof defineFlags>,
	varies: Readonly<Record<string, string>>,
	cookies: EdgeHit['cookies']
): Promise<ExposureEvent[]> {
	const inst = instance_of(flags);
	const events: FlagEvent[] = [];
	inst.events_hook = (e) => events.push(e);
	try {
		const hit: EdgeHit = {
			path: '/',
			kind: 'page',
			purpose: null,
			secPurpose: null,
			status: 200,
			ogKey: og_key(varies),
			cache: 'hit',
			cookies,
			userAgent: 'Mozilla/5.0',
			at: Date.now(),
			id: `rid-${Math.random().toString(36).slice(2)}`
		};
		await inst.app.views.ingest([hit]);
	} finally {
		inst.events_hook = null;
	}
	return events.filter((e): e is ExposureEvent => e.kind === 'exposure');
}

function make() {
	const metrics: FlagMetric[] = [];
	const flags = defineFlags({
		id: 'edge',
		adapters: [stored({ secret: SECRET })],
		checks: { sampleRatio: { min: 1, p: 0.001 } },
		metrics: (m) => void metrics.push(m)
	});
	const home = flags.layer('home', { lanes: 100 });
	const hero = home.experiment('hero', { variants: { control: 50, bold: 50 }, lanes: [0, 50] });
	const dark = flags.flag('dark', 50);
	const a1 = flags.assignment({
		name: 'cms:a1',
		variants: [
			{ id: 'v1', weight: 1 },
			{ id: 'v2', weight: 1 }
		]
	});
	return { flags, hero, dark, a1, metrics };
}

const counted = (metrics: FlagMetric[], flag: string) =>
	metrics.filter((m) => m.kind === 'exposures' && m.flag === flag);

describe('edge hits from CDN logs', () => {
	test("an edge hit of a visitor outside a layer's lanes is exposed by layer, and the sample-ratio check does not count it", async () => {
		const { flags, hero, metrics } = make();
		const vid = vid_by(hero, 'layer');
		// (a request wires the instance into core's handle, as the app's first request does)
		await flags.read(testRequest(flags, { browser: 'browser-1' }).event, { hero });
		metrics.length = 0;
		const [e] = await ingest(flags, { 'flag@edge:hero': 'control' }, { 'og-vid': vid });
		expect(e).toMatchObject({ flag: 'hero', variant: 'control', by: 'layer' });
		expect(counted(metrics, 'hero')).toEqual([]);
	});

	test('an edge hit of a rollout is exposed by rollout, and the sample-ratio check counts it against the rollout', async () => {
		const { flags, dark, metrics } = make();
		const vid = vid_by(dark, 'rollout');
		const variant = floor(decl_of(dark), { key: vid, now: Date.now() }, null).variant;
		await flags.read(testRequest(flags, { browser: 'browser-1' }).event, { dark });
		metrics.length = 0;
		const [e] = await ingest(flags, { 'flag@edge:dark': variant }, { 'og-vid': vid });
		expect(e).toMatchObject({ flag: 'dark', variant, by: 'rollout' });
		expect(counted(metrics, 'dark')).toHaveLength(1);
	});

	test('an edge hit of a sticky assignment keyed by its og-a entry is exposed by stored', async () => {
		const { flags, a1 } = make();
		await flags.read(testRequest(flags, { browser: 'browser-1' }).event, { a1 });
		const [e] = await ingest(
			flags,
			{ 'flag@edge:cms:a1': 'v2' },
			{ 'og-vid': 'edgevid-a1', 'og-a': signedFor({ 'cms:a1': 'v2' }, SECRET) }
		);
		expect(e).toMatchObject({ flag: 'cms:a1', variant: 'v2', by: 'stored' });
	});
});
