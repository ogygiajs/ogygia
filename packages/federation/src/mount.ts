import { clock } from '@ogygia/machine';
import { READ, readable, type Readable } from '@ogygia/core/server';
import { page, redirect, type PageDef, type Ctx } from '@ogygia/router';
import { child_traceparent, moved_card, type FragmentDocument } from './wire.ts';
import type { Peer } from './types.ts';
import { OgygiaError } from './messages.ts';
import { OG_MOUNT_FAILED, OG_MOUNT_FALLBACK, OG_MOUNT_MOVED } from '@ogygia/core/internal/server';

export interface MountOptions {
	/** STREAM the mount: the shell's page flushes immediately with `fallback` in the slot, and the
	 *  fragment swaps in down the SAME response when the peer answers. GET only. */
	stream?: boolean | { fallback?: unknown };
}

/** What `mount()` mounts: a peer, or a `Readable` of one, read for each request (a canary or a
 *  blue-green switch: `mount(v2.pick({ off: blue, on: green }))`). */
export type PeerSlot = Peer | Readable<Peer>;

const is_readable = (v: unknown): v is Readable<unknown> =>
	typeof v === 'object' && v !== null && READ in v;

/** The peer `target` gives for the request `c`: a `Readable` is read with `c`, and awaited. */
async function resolve_peer(target: PeerSlot, c: Ctx): Promise<Peer> {
	if (!is_readable(target)) return target;
	const got = (await target[READ](c)) as Peer | null | undefined;
	if (!got || typeof got.doc !== 'function') throw new OgygiaError('federation_mount_no_peer');
	return got;
}

const SKELETON = `<div ${OG_MOUNT_FALLBACK} style="min-height:6rem;border-radius:8px;background:linear-gradient(90deg,#f3f4f6,#e5e7eb,#f3f4f6)"></div>`;
const FAILED = `<div ${OG_MOUNT_FAILED} style="border:1px dashed #dc2626;border-radius:8px;padding:1rem;color:#dc2626">This section is temporarily unavailable.</div>`;

function server_timing(peer: Peer, hop_ms: number, doc: FragmentDocument): Record<string, string> {
	return {
		'server-timing': `${peer.label};dur=${hop_ms}${doc.server_ms != null ? `, ${peer.label}-render;dur=${doc.server_ms}` : ''}`,
		...(doc.trace ? { 'x-og-trace': doc.trace.trace_id } : {})
	};
}

function mount_fn(
	target: PeerSlot,
	opts: MountOptions = {}
): PageDef<readonly [], unknown, unknown, unknown, unknown> {
	if (opts.stream) {
		const fb =
			typeof opts.stream === 'object' && opts.stream.fallback != null
				? opts.stream.fallback
				: SKELETON;
		const stream_slot = async function* (c: Ctx) {
			if (typeof fb === 'string') yield fb;
			else {
				const { region } = await import('@ogygia/core/plugin');
				yield region(fb as never, {});
			}
			const rest = (c.params as { rest?: string }).rest ?? '';
			try {
				const peer = await resolve_peer(target, c);
				const doc = await peer.doc(
					c.request,
					`/${rest}`,
					c.url.search,
					child_traceparent(c.request.headers.get('traceparent')).traceparent
				);
				if (doc.location) {
					yield String(moved_card(OG_MOUNT_MOVED, 'page', doc.location));
					return;
				}
				if (doc.status >= 400) {
					yield FAILED;
					return;
				}
				yield (doc.css?.join('') ?? '') + (doc.head ?? '') + doc.body;
			} catch {
				yield FAILED;
			}
		};
		return page(stream_slot as never, {
			actions: { default: mount_action(target) }
		});
	}

	// the load's document, by the request it was read for: the page slot shows it
	const shown = new WeakMap<Request, FragmentDocument>();
	const mounted_view = readable((e) => {
		const doc = shown.get(e.request)!;
		return {
			__oghtml: true as const,
			html: doc.body,
			css: doc.css,
			title: doc.title || undefined,
			head: doc.head,
			status: doc.status
		};
	});

	return page(mounted_view as never, {
		load: async (c) => {
			const peer = await resolve_peer(target, c);
			const rest = (c.params as { rest?: string }).rest ?? '';
			const trace = child_traceparent(c.request.headers.get('traceparent'));
			const t0 = clock.mono();
			const doc = await peer.doc(c.request, `/${rest}`, c.url.search, trace.traceparent);
			const hop_ms = Math.round((clock.mono() - t0) * 10) / 10;
			if (doc.location) redirect(doc.status as 301 | 302 | 303 | 307 | 308, doc.location);
			c.setHeaders?.(server_timing(peer, hop_ms, doc));
			shown.set(c.request, doc);
			return { doc };
		},
		actions: { default: mount_action(target) }
	});
}

function mount_action(target: PeerSlot) {
	return async (c: Ctx) => {
		const peer = await resolve_peer(target, c);
		const rest = (c.params as { rest?: string }).rest ?? '';
		const body = await c.request.arrayBuffer();
		const doc = await peer.postDoc(
			c.request,
			`/${rest}`,
			c.url.search,
			body,
			c.request.headers.get('content-type') ?? 'application/x-www-form-urlencoded',
			child_traceparent(c.request.headers.get('traceparent')).traceparent
		);
		if (doc.location) redirect(303, doc.location);
		return { doc };
	};
}

type KitMountEvent = {
	params: Partial<Record<string, string>>;
	url: URL;
	request: Request;
	setHeaders?: (headers: Record<string, string>) => void;
};

export interface KitMountOptions {
	/** The catchall param name (`src/routes/cms/[...rest]` → 'rest'). Default 'rest'. */
	param?: string;
}

/** Mount a peer from a plain SvelteKit catchall — `export const load = mount.kit(cms).load`. The
 *  hop's claims are core's visitor of the event's request, as in a route table. */
export function kit_mount(
	peer: Peer,
	opts: KitMountOptions = {}
): {
	load: (e: KitMountEvent) => Promise<{ doc: FragmentDocument }>;
	actions: { default: (e: KitMountEvent) => Promise<{ doc: FragmentDocument }> };
} {
	const param = opts.param ?? 'rest';
	const kit = () => import('@sveltejs/kit');
	return {
		load: async (e) => {
			const rest = e.params[param] ?? '';
			const trace = child_traceparent(e.request.headers.get('traceparent'));
			const t0 = clock.mono();
			const doc = await peer.doc(e.request, `/${rest}`, e.url.search, trace.traceparent);
			const hop_ms = Math.round((clock.mono() - t0) * 10) / 10;
			const { error: kit_error, redirect: kit_redirect } = await kit();
			if (doc.location) kit_redirect(doc.status as 301, doc.location);
			e.setHeaders?.(server_timing(peer, hop_ms, doc));
			if (doc.status >= 400) kit_error(doc.status, doc.title || 'This section is unavailable.');
			return { doc };
		},
		actions: {
			default: async (e) => {
				const rest = e.params[param] ?? '';
				const body = await e.request.arrayBuffer();
				const doc = await peer.postDoc(
					e.request,
					`/${rest}`,
					e.url.search,
					body,
					e.request.headers.get('content-type') ?? 'application/x-www-form-urlencoded',
					child_traceparent(e.request.headers.get('traceparent')).traceparent
				);
				const { redirect: kit_redirect } = await kit();
				if (doc.location) kit_redirect(303, doc.location);
				return { doc };
			}
		}
	};
}

/**
 * Renders a whole remote app under the shell's chrome. In a route table:
 * `'/cms/[...rest]': mount(cms)`, where `cms` is a peer from `federate()`; the peer owns transport
 * (signing, timeout, cache, coalescing). From a plain SvelteKit catchall without ogygia's router:
 * `export const load = mount.kit(cms).load`. For a canary or blue-green switch, pass a `Readable`
 * of a peer, read for each request: `mount(v2.pick({ off: blue, on: green }))`.
 */
export const mount: typeof mount_fn & { kit: typeof kit_mount } = Object.assign(mount_fn, {
	kit: kit_mount
});
