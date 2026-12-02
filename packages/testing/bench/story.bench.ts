// A page's trace told as a story: per region its SSR, connect, schedule, wake and hydration (one
// failing, one replaying clicks), each applied hole and its re-applies, a boot line, a navigation,
// and the server transform's restores (one late host, one broken mark); and the same page's server
// events alone, timed from the server's clock.
import { bench } from '@bench/heisenbench/bench';
import type { DevtoolsEvent } from '@ogygia/core/contract';
import { render_story, restore_section, type RestoreNote } from '../src/story.ts';

const at = { v: 1, realm: 'client' } as const;

function page(regions: number): DevtoolsEvent[] {
	const events: DevtoolsEvent[] = [
		{
			domain: 'runtime',
			name: 'runtime.boot',
			features: ['router', 'context'],
			seq: 0,
			t: 1,
			...at
		}
	];
	let seq = 1;
	for (let i = 0; i < regions; i++) {
		const fp = `${i.toString(16).padStart(8, '0')}abcdef01`;
		const entry = `src/lib/Region${i}.svelte`;
		const t = 10 + i * 5;
		events.push(
			{
				domain: 'server',
				name: 'server.region.rendered',
				fp,
				mode: 'island',
				entry,
				htmlBytes: 400 + i,
				seq: seq++,
				t,
				v: 1,
				realm: 'server'
			},
			{
				domain: 'runtime',
				name: 'region.connected',
				fp,
				entry,
				wake: i % 2 ? 'visible' : 'load',
				deferred: false,
				nested: false,
				seq: seq++,
				t: t + 1,
				...at
			},
			{
				domain: 'runtime',
				name: 'wake.scheduled',
				fp,
				entry,
				when: 'visible',
				seq: seq++,
				t: t + 2,
				...at
			},
			{
				domain: 'runtime',
				name: 'wake.fired',
				fp,
				entry,
				when: 'visible',
				seq: seq++,
				t: t + 3,
				...at
			},
			i % 5 === 4
				? {
						domain: 'runtime',
						name: 'region.hydrate.failed',
						fp,
						entry,
						message: 'count is not defined',
						seq: seq++,
						t: t + 4,
						...at
					}
				: {
						domain: 'runtime',
						name: 'region.hydrate.done',
						fp,
						entry,
						ms: 3,
						seq: seq++,
						t: t + 4,
						...at
					}
		);
		if (i % 3 === 0)
			events.push({
				domain: 'runtime',
				name: 'interaction.replay',
				fp,
				entry,
				clicks: 1,
				fields: 0,
				seq: seq++,
				t: t + 5,
				...at
			});
		if (i % 4 === 0)
			for (const revalidate of [false, true])
				events.push({
					domain: 'runtime',
					name: 'region.server.applied',
					entry: `src/lib/Hole${i}.svelte`,
					endpoint: `/__ogygia__/r?id=${i}`,
					bytes: 120,
					revalidate,
					...(revalidate ? {} : { wait_ms: 40 }),
					seq: seq++,
					t: t + 6,
					...at
				} as DevtoolsEvent);
	}
	events.push({
		domain: 'nav',
		name: 'nav.finish',
		to: '/next',
		ms: 30,
		reconciled: true,
		vt: false,
		seq: seq++,
		t: 900,
		...at
	} as DevtoolsEvent);
	return events;
}

function server_only(events: DevtoolsEvent[]): DevtoolsEvent[] {
	return events.filter((e) => e.realm === 'server');
}

const RESTORES: RestoreNote[] = [
	{ type: 'late', host: 'x-widget', diff: null },
	{ type: 'mismatch', host: 'x-card', diff: '<x-card og-h="1"> → <x-card>' }
];

bench(
	'trace story: a page of regions, holes and a navigation, with two restores',
	({ events, server }) =>
		render_story('http://localhost/', events).length +
		render_story('http://localhost/', server).length +
		restore_section(RESTORES).length,
	{
		setup: () => ({ events: page(12), server: server_only(page(12)) }),
		scale: (_ctx, k) => ({ events: page(12 * k), server: server_only(page(12 * k)) })
	}
);
