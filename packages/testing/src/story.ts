import type { DevtoolsEvent } from '@ogygia/core/contract';
import { dedent } from '@ogygia/core/plugin/utils';

type Named<N extends DevtoolsEvent['name']> = Extract<DevtoolsEvent, { name: N }>;

/** A server-transform restore the page logged: a host reached too late, or not put back exactly. */
export interface RestoreNote {
	type: 'late' | 'mismatch';
	host: string | null;
	diff: string | null;
}

const short = (fp: string) => fp.slice(0, 8);
const base = (p?: string) => (p ? p.split('?')[0].split('/').pop() || p : '');

/** The devtools events of a page as a story: each region's SSR, connect, wake and hydration (with
 *  ms on the page's clock), each hole's applied HTML, and the anomalies an agent acts on. */
export function render_story(url: string, events: DevtoolsEvent[]): string {
	if (!events.length)
		return `Loaded ${url}, but the devtools bus emitted no events — no islands on this page, or nothing had happened yet.`;

	const client_ts = events.filter((e) => e.realm === 'client').map((e) => Number(e.t ?? 0));
	const t0 = client_ts.length
		? Math.min(...client_ts)
		: Math.min(...events.map((e) => Number(e.t ?? 0)));
	const at = (e: DevtoolsEvent) =>
		e.realm === 'server' ? '' : `+${Math.round(Number(e.t ?? t0) - t0)}ms`;
	const when = (e?: DevtoolsEvent) => {
		if (!e) return '';
		const a = at(e);
		return a ? ` (${a})` : '';
	};
	const has = <N extends DevtoolsEvent['name']>(evs: DevtoolsEvent[], n: N) =>
		evs.find((e): e is Named<N> => e.name === n);

	const by_fp = new Map<string, DevtoolsEvent[]>();
	const global: DevtoolsEvent[] = [];
	for (const e of events) {
		const fp = 'fp' in e ? e.fp : undefined;
		if (typeof fp === 'string' && fp) {
			const arr = by_fp.get(fp) ?? [];
			arr.push(e);
			by_fp.set(fp, arr);
		} else {
			global.push(e);
		}
	}

	const warnings: string[] = [];
	const blocks: string[] = [];
	for (const [fp, evs_raw] of by_fp) {
		const evs = evs_raw.slice().sort((a, b) => Number(a.seq ?? 0) - Number(b.seq ?? 0));
		const ssr = has(evs, 'server.region.rendered');
		const connected = has(evs, 'region.connected');
		const woke = has(evs, 'wake.fired');
		const done = has(evs, 'region.hydrate.done');
		const failed = has(evs, 'region.hydrate.failed');
		const scheduled = has(evs, 'wake.scheduled');
		const replay = has(evs, 'interaction.replay');
		const strategy = String(connected?.wake ?? scheduled?.when ?? '(unknown)');
		const entry =
			connected?.entry ??
			scheduled?.entry ??
			evs.map((e) => ('entry' in e ? e.entry : undefined)).find(Boolean);
		const label = entry ? base(String(entry)) : `#${short(fp)}`;

		let status = '✅';
		if (failed) status = '❌';
		else if (ssr && !connected) status = '⚠️';
		else if (connected && !done) status = '⏳';

		const lines: string[] = [];
		if (ssr) lines.push(`  · SSR'd on the server${when(ssr)}`);
		if (connected)
			lines.push(
				`  · region connected — wake: ${strategy}${connected.nested ? ', nested (rides an awake ancestor)' : ''}${connected.deferred ? ', deferred hole' : ''}${when(connected)}`
			);
		if (woke) lines.push(`  · wake fired${when(woke)}`);
		if (done)
			lines.push(
				`  · hydrated${done.ms != null ? ` in ${Math.round(Number(done.ms) * 10) / 10}ms` : ''} — interactive${when(done)}`
			);
		if (replay)
			lines.push(`  · replayed ${String(replay.clicks ?? '?')} queued click(s) after wake`);
		if (failed) lines.push(`  · HYDRATION FAILED${failed.message ? `: ${failed.message}` : ''}`);

		blocks.push(
			`### ${status}  ${label}${strategy !== '(unknown)' ? ` — wake:${strategy}` : ''}${entry ? `  (#${short(fp)})` : ''}\n${lines.join('\n')}`
		);

		if (failed)
			warnings.push(
				`#${short(fp)}: hydration failed${failed.message ? ` — ${failed.message}` : ''}.`
			);
		else if (ssr && !connected)
			warnings.push(
				`#${short(fp)}: SSR'd but the region never connected — its custom element never ran (island JS not shipped/loaded, or a csr=true/false mismatch).`
			);
		else if (connected && strategy === 'load' && !done)
			warnings.push(
				`#${short(fp)}: connected with wake:load but never finished hydrating — stuck or errored mid-wake.`
			);
	}

	const holes = new Map<string, Named<'region.server.applied'>[]>();
	for (const e of global)
		if (e.name === 'region.server.applied') {
			const key = String(e.endpoint ?? e.entry ?? '(unknown hole)');
			const arr = holes.get(key) ?? [];
			arr.push(e);
			holes.set(key, arr);
		}
	for (const [key, evs_raw] of holes) {
		const evs = evs_raw.slice().sort((a, b) => Number(a.seq ?? 0) - Number(b.seq ?? 0));
		const first = evs.find((e) => !e.revalidate) ?? evs[0];
		const again = evs.filter((e) => e !== first).length;
		const label = first.entry ? base(String(first.entry)) : key;
		const waited = first.wait_ms != null ? `, the fallback showed ${String(first.wait_ms)}ms` : '';
		const lines = [`  · deferred HTML applied (${String(first.bytes)} B${waited})${when(first)}`];
		if (again) lines.push(`  · re-applied ${again} time(s) (live)`);
		blocks.push(`### ✅  ${label} — hole${first.entry ? `  (${key})` : ''}\n${lines.join('\n')}`);
	}

	const boot = has(global, 'runtime.boot');
	const navs = global.filter((e) => e.name.startsWith('nav.'));
	const booted = boot ? ` · runtime booted (${boot.features.join(', ') || 'no features'})` : '';
	const navigated = navs.length
		? ` · ${navs.filter((n) => n.name === 'nav.finish').length} navigation(s)`
		: '';
	const header = dedent`
		# Runtime story — ${url}

		${by_fp.size} island(s)${holes.size ? ` · ${holes.size} hole(s)` : ''} · ${events.length} events${booted}${navigated}
	`;

	const verdict = warnings.length
		? `## ⚠️ Warnings (${warnings.length})\n${warnings.map((w) => `- ${w}`).join('\n')}`
		: '## ✅ No lifecycle anomalies detected.';
	return dedent`
		${header}

		${blocks.join('\n\n')}

		${verdict}
	`;
}

/** What the page's restorer logged (an app with a server transform), as a story section; '' when
 *  it logged nothing. */
export function restore_section(restores: readonly RestoreNote[]): string {
	if (!restores.length) return '';
	const lines = restores.map((e) =>
		e.type === 'late'
			? `- a host (<${e.host ?? '?'}>) already had a shadow root when the restore reached it: something upgraded it first (a module script before the restorer, or an insertion ogygia did not make). It was left as served, so its island will heal or re-render.`
			: `- the transform broke hydration markup: ${e.diff ?? `<${e.host ?? '?'}>`}. Carry every og-* mark along, and render og-h hosts only by their plan (<slot> wrappers, og-shadow, og-keep).`
	);
	return `\n\n${dedent`
		## ⚠️ Server transform (${restores.length})
		${lines.join('\n')}
	`}`;
}
