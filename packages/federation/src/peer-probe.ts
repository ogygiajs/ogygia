/**
 * `@ogygia/federation/internal/tools`: the probe behind `probePeer`, with how its catalog read
 * went, for the tools that word a probe (the MCP's `ogygia_fragment`). Internal; apps use
 * `@ogygia/federation/tools`.
 *
 * @packageDocumentation
 */
import { net, scope } from '@ogygia/machine';
import type { PeerProbe } from './tools.ts';
import { moved } from './hop.ts';
import { OgygiaError } from './tools-messages.ts';
import { FRAGMENT_BASE, FRAGMENT_ROUTES_PATH } from './wire.ts';

const MAX_TIMER_MS = 2 ** 31 - 1;
const PAGE_STATES: ReadonlyMap<number, PeerProbe['pages']> = new Map([
	[401, 'signed'],
	[200, 'open'],
	[404, 'absent']
]);

/** A probe, and how its catalog read went: `'none'` (no answer, or not ok), `'not-json'` (a body
 *  that does not parse), `'json'` (parsed; `probe.catalog` is null when it is not a catalog). */
export interface PeerProbeRead {
	probe: PeerProbe;
	catalog_read: 'none' | 'not-json' | 'json';
}

/** Whether `value` is a list of strings. */
export function is_names(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((n) => typeof n === 'string');
}

/** The catalog a `__catalog` body holds, or null when it holds none (names that are not strings,
 *  or a widget whose `props` is not a list of strings). */
export function catalog_of(body: unknown): PeerProbe['catalog'] {
	const doc = body as { names?: unknown; widgets?: unknown } | null;
	if (!doc || typeof doc !== 'object') return null;
	if (!is_names(doc.names)) return null;
	const widgets =
		doc.widgets && typeof doc.widgets === 'object'
			? (doc.widgets as Record<string, { props?: unknown } | null>)
			: {};
	for (const w of Object.values(widgets)) {
		const props = w && typeof w === 'object' ? w.props : undefined;
		if (props !== undefined && !is_names(props)) return null;
	}
	return { names: doc.names, widgets: widgets as Record<string, { props?: string[] }> };
}

/** `probePeer`, and how its catalog read went. */
export async function probe_peer(
	origin: string,
	options: { timeout?: number; signal?: AbortSignal } = {}
): Promise<PeerProbeRead> {
	const at = new URL(origin).origin;
	const asked = options.timeout ?? 10_000;
	if (!Number.isFinite(asked))
		throw new OgygiaError('federation_tools_bad_option', { name: 'timeout', value: String(asked) });
	const timeout = Math.min(Math.max(asked, 0), MAX_TIMER_MS);
	const { signal } = options;
	signal?.throwIfAborted();
	const call = scope();
	const ac = new AbortController();
	call.timeout(() => ac.abort(), timeout);
	if (signal) call.on(signal, 'abort', () => ac.abort());
	const get = async (url: string): Promise<Response | null> => {
		try {
			const res = await net.fetch(url, {
				redirect: 'manual',
				signal: ac.signal,
				headers: { accept: 'application/json' }
			});
			if (!moved(res, new URL(url)) || (res.status >= 300 && res.status < 400)) return res;
			// oxlint-disable-next-line ogygia/no-silent-failures -- not the peer's answer: it reads as none
			await res.body?.cancel().catch(() => {});
			return null;
		} catch (e) {
			signal?.throwIfAborted();
			if (ac.signal.aborted) return null;
			if (e instanceof TypeError) return null;
			throw e;
		}
	};
	try {
		const [page, listed] = await Promise.all([
			get(`${at}${FRAGMENT_ROUTES_PATH}?path=${encodeURIComponent('/')}`),
			get(`${at}${FRAGMENT_BASE}__catalog`)
		]);
		// oxlint-disable-next-line ogygia/no-silent-failures -- only the page endpoint's status is read
		await page?.body?.cancel().catch(() => {});
		let catalog: PeerProbe['catalog'] = null;
		let catalog_read: PeerProbeRead['catalog_read'] = 'none';
		if (listed?.ok) {
			try {
				const body: unknown = JSON.parse(await listed.text());
				catalog_read = 'json';
				catalog = catalog_of(body);
			} catch (e) {
				signal?.throwIfAborted();
				if (!(e instanceof SyntaxError) && !ac.signal.aborted) throw e;
				if (e instanceof SyntaxError) catalog_read = 'not-json';
			}
		} else {
			// oxlint-disable-next-line ogygia/no-silent-failures -- only the catalog's status is read
			await listed?.body?.cancel().catch(() => {});
		}
		signal?.throwIfAborted();
		return {
			probe: {
				origin: at,
				pages: page ? (PAGE_STATES.get(page.status) ?? page.status) : 'unreachable',
				catalog
			},
			catalog_read
		};
	} finally {
		call.close();
	}
}
