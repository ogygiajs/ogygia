import { lateChunk as late_chunk, LATE_BOOT_SCRIPT } from '@ogygia/core/plugin';
import { escapeText as escape_text } from '@ogygia/core/plugin/utils';
import {
	body_end,
	cleanup_failed,
	head_end,
	late_failed,
	next_open_or_close,
	OG_LATE_ERROR,
	OG_SLOT,
	OgygiaError,
	stream_note
} from '@ogygia/core/internal/server';
import { is_http_error } from './respond.ts';
import { scope, STALE, type Scope } from '@ogygia/machine';

/** The slot id for the page position (one streamed slot per page in v1). */
export const PAGE_SLOT_ID = 'pg';

/** Bake ANY yielded value to html: a string passes through, an inline region carries its html,
 *  a component/held region AWAITS into its bake (island shells + prefixed CSS links included —
 *  the same path federated widgets take). */
export async function bake_yield(v: unknown): Promise<string> {
	if (typeof v === 'string') return v;
	if (v && typeof v === 'object') {
		const o = v as {
			kind?: string;
			html?: unknown;
			props?: { html?: unknown };
			then?: unknown;
		};
		if (typeof o.then === 'function') return bake_yield(await (v as PromiseLike<unknown>));
		const html = o.html ?? o.props?.html;
		if (html != null) return String(html);
		if (o.kind != null) throw new OgygiaError('region_not_baked');
	}
	throw new OgygiaError('stream_yield_invalid');
}

/** Is this page slot an async-generator function? (Svelte components are plain functions —
 *  never async generators — so this discriminator needs no brand.) */
export function is_stream_slot(v: unknown): v is (...args: never[]) => AsyncGenerator<unknown> {
	return Object.prototype.toString.call(v) === '[object AsyncGeneratorFunction]';
}

const NO_TRANSFORM_RE = /no-transform/i;

/** One late chunk headed for one slot — the multi-slot unit `stream_document` drains. */
export interface LateChunk {
	slot: string;
	html: string;
	/** The chunk is the slot's error card. */
	card?: true;
}

/** A page generator and its one owner: closing `owner` ends `gen`, and `ended` settles once its
 *  `return()` has (a throw from its `finally` is said, never thrown). */
export interface OwnedPage {
	gen: AsyncGenerator<unknown>;
	owner: Scope;
	ended: Promise<unknown>;
}

/** Owns a page GENERATOR from the moment it is made, so every way out ends it once and its
 *  `finally` runs: the owner closes when the stream is done with it, or else when `request` ends.
 *  A throw from that `finally` is said as `request_cleanup_failed`. */
export function own_page(gen: AsyncGenerator<unknown>, request: Scope): OwnedPage {
	const owner = request.child();
	const ended = new Promise<unknown>((settle) => {
		owner.defer(() => settle(gen.return(undefined).catch(cleanup_failed)));
	});
	return { gen, owner, ended };
}

/** Adapt an owned page generator's remaining yields into page-slot chunks (bake included). However
 *  it ends (done, a throw, or a stop at a yield), it closes the generator's owner and waits for the
 *  generator's `finally` to end, so nothing follows (an error card, the close) while it still runs.
 *  A throw (the generator's, or a yield that cannot bake) becomes the page slot's error card, its
 *  last chunk, so the page's failure ends the page's slot alone and every other source streams on. */
export async function* page_slot_chunks(page: OwnedPage): AsyncGenerator<LateChunk> {
	let failed: { error: unknown } | null = null;
	try {
		for (;;) {
			const n = await page.gen.next();
			if (n.done) return;
			yield { slot: PAGE_SLOT_ID, html: await bake_yield(n.value) };
		}
	} catch (error) {
		failed = { error };
	} finally {
		page.owner.close();
		await page.ended;
	}
	if (failed) yield { slot: PAGE_SLOT_ID, html: error_card_html(failed.error), card: true };
}

/**
 * Turns a fully rendered document (first yield in place) and the remaining chunks into a streamed
 * Response: everything up to `</body>` flushes now, each later chunk follows as an inert
 * `<template>` that core's late boot script swaps into its slot as it parses, then the tail. The
 * status and headers go out with the first flush, so a later throw cannot change them: it becomes
 * an error card in `error_slot`. The stream ends when the visitor leaves (the body is cancelled)
 * or `request` ends, and its chunk source is ended with it. A request that ends first errors the
 * body with an `AbortError`, so a reader neither waits on it for ever nor takes the cut page for
 * whole. `answer`: the request it answers, whose facts say it streamed and, when an error card
 * went out, that it was cut (`stream_card`): only a stream that closed whole is kept.
 */
export function stream_document(
	full_html: string,
	res: Response,
	rest: AsyncGenerator<LateChunk>,
	error_slot: string = PAGE_SLOT_ID,
	request?: Scope,
	answer?: Request
): Response {
	const at = head_end(full_html);
	const with_boot =
		at === -1 ? full_html : `${full_html.slice(0, at)}${LATE_BOOT_SCRIPT}${full_html.slice(at)}`;
	const cut = body_end(with_boot);
	const head_part = cut === -1 ? with_boot : with_boot.slice(0, cut);
	const tail_part = cut === -1 ? '' : with_boot.slice(cut);
	const enc = new TextEncoder();

	const owner = scope(request);
	owner.defer(() => void rest.return(undefined).catch(cleanup_failed));
	if (answer !== undefined) stream_note(answer);
	const body = new ReadableStream<Uint8Array>({
		async start(controller) {
			controller.enqueue(enc.encode(head_part));
			try {
				for (;;) {
					const n = await owner.task(() => rest.next());
					if (n === STALE || owner.closed) return controller.error(owner.signal.reason);
					if (n.done) break;
					if (n.value.card && answer !== undefined) stream_note(answer, 'stream_card');
					controller.enqueue(enc.encode(late_chunk(n.value.slot, n.value.html)));
				}
			} catch (e) {
				if (owner.closed) return controller.error(owner.signal.reason);
				if (answer !== undefined) stream_note(answer, 'stream_card');
				controller.enqueue(enc.encode(late_chunk(error_slot, error_card_html(e))));
			}
			controller.enqueue(enc.encode(tail_part));
			controller.close();
			owner.close();
		},
		cancel() {
			owner.close();
		}
	});

	const headers = new Headers(res.headers);
	headers.delete('content-length');
	// @why a compressing proxy or CDN buffers a response while it compresses it, which turns the stream into one late paint; `no-transform` tells it to pass the bytes through (test: test/router-stream.test.ts › sets cache-control: no-transform when the page set no cache-control)
	const cc = headers.get('cache-control');
	if (!cc) headers.set('cache-control', 'no-transform');
	else if (!NO_TRANSFORM_RE.test(cc)) headers.set('cache-control', `${cc}, no-transform`);
	return new Response(body, { status: res.status, headers });
}

/** The in-slot failure card — a stream must never end broken or empty. It shows the message of the
 *  router's own `error(status, message)` thrown on purpose, and the code of ogygia's own failure
 *  (never its arguments); anything else, `error()` from `@sveltejs/kit` included, shows the visitor
 *  no detail. All but the router's `error()` are said on the server (`late_region_failed`). */
export function error_card_html(e: unknown): string {
	if (is_http_error(e)) return error_card(` ${escape_text(e.message)}`);
	late_failed(e);
	return error_card(is_coded(e) ? ` ${escape_text(e.code)}` : '');
}
const is_coded = (e: unknown): e is Error & { code: string } =>
	e instanceof Error &&
	e.name === 'OgygiaError' &&
	typeof (e as { code?: unknown }).code === 'string';
const error_card = (said: string): string =>
	`<div ${OG_LATE_ERROR} style="border:1px dashed #dc2626;border-radius:8px;padding:1rem;color:#dc2626">This section failed to load.${said}</div>`;

/** Drain registered LATE REGIONS (`<Region of={promise}>` holes) in COMPLETION order — the slot
 *  that resolves first streams first. A rejection, or a value that cannot bake, becomes that slot's
 *  error card; the others are unaffected (per-slot isolation, the same law as mounts). */
export async function* late_region_chunks(
	list: ReadonlyArray<{ id: string; promise: Promise<unknown> }>,
	owner_of?: (id: string) => Scope
): AsyncGenerator<LateChunk> {
	type Settled = { id: string; html: string; card?: true } | { id: string; dropped: true };
	const pending = new Map(
		list.map(({ id, promise }) => {
			const owner = owner_of?.(id);
			const work = owner ? owner.task(() => promise) : promise;
			return [
				id,
				work
					.then((v) => (v === STALE ? null : bake_yield(v)))
					.then(
						(html): Settled => (html === null ? { id, dropped: true } : { id, html }),
						(e: unknown): Settled => ({ id, html: error_card_html(e), card: true })
					)
			];
		})
	);
	while (pending.size) {
		const settled = await Promise.race(pending.values());
		pending.delete(settled.id);
		if ('dropped' in settled) continue;
		const { id, html, card } = settled;
		yield card ? { slot: id, html, card } : { slot: id, html };
	}
}

/**
 * WHO OWNS EACH LATE SLOT'S WORK (#2972). A slot's content has a scope, and a slot that content
 * holds is owned by it, as the markup nests them. When a slot takes new content (a page's next
 * yield, its error card, a late region's answer), the old content's scope closes: the late regions
 * it held are cancelled and never sent, since the client would drop their chunks with their slots.
 */
export class SlotOwners {
	readonly #root: Scope;
	readonly #content = new Map<string, Scope>();
	readonly #owner = new Map<string, Scope>();

	constructor(root: Scope, doc: string | undefined) {
		this.#root = root;
		if (doc !== undefined) this.#scan(root, doc);
	}

	/** The scope a slot's work runs under: the content that holds it, else the document's. */
	owner(id: string): Scope {
		return this.#owner.get(id) ?? this.#root;
	}

	/** Slot `id` took `html`: what its old content held is cancelled. */
	placed(id: string, html: string): void {
		this.#scan(this.#open(id, this.owner(id)), html);
	}

	/** Slot `id`, held by `parent`, takes new content: its old content's scope closes. */
	#open(id: string, parent: Scope): Scope {
		this.#content.get(id)?.close();
		const content = parent.child();
		this.#owner.set(id, parent);
		this.#content.set(id, content);
		return content;
	}

	#scan(top: Scope, html: string): void {
		const stack: Scope[] = [top];
		for (let t = next_open_or_close(html, LATE_SLOT, 0); t !== null;) {
			if ('close' in t) {
				if (stack.length > 1) stack.pop();
				t = next_open_or_close(html, LATE_SLOT, t.end);
				continue;
			}
			const id = t.tag.attr(OG_SLOT);
			const next = t.tag.next;
			const parent = stack[stack.length - 1]!;
			stack.push(id === undefined ? parent : this.#open(id, parent));
			t = next_open_or_close(html, LATE_SLOT, next);
		}
	}
}

const LATE_SLOT = 'og-late-slot';

/**
 * Every late chunk of the document, until nothing new registers. A chunk bakes its region as its
 * promise settles, and a region baked there may hold a `<Region of={promise}>` of its own: it
 * registers then, after the document's list was taken. So after each chunk the request's late
 * regions are taken again (`take`), and whatever registered joins as one more source, in
 * completion order with the rest. It ends only when every source ended and a last take finds
 * none: no slot is left that nothing fills. A source is asked for its next chunk only once its
 * last one was taken, so a stop (`return()`) at that chunk ends every source with nothing more
 * asked of any, and every next still out is one a race holds, so its rejection is heard.
 */
export function until_drained(
	first: AsyncGenerator<LateChunk> | null,
	take: () => ReadonlyArray<{ id: string; promise: Promise<unknown> }> | null,
	doc?: string
): AsyncGenerator<LateChunk> {
	return race_chunks(first ? [first] : [], take, doc);
}

/** Interleave chunk sources by READINESS (a page generator + the late-region pool run together;
 *  whichever has a chunk ready streams next). Ends when every source ends. A source is asked for
 *  its next chunk only once its last one was taken, as in `until_drained`. */
export function merge_chunks(...sources: AsyncGenerator<LateChunk>[]): AsyncGenerator<LateChunk> {
	return race_chunks(sources, null, undefined);
}

async function* race_chunks(
	first: readonly AsyncGenerator<LateChunk>[],
	take: (() => ReadonlyArray<{ id: string; promise: Promise<unknown> }> | null) | null,
	doc: string | undefined
): AsyncGenerator<LateChunk> {
	// @why the stream stopping (the visitor left) does not cancel a pending region: its failure is still said, as the design LateStream says (test: test/formal-late-stream.test.ts › the real streamed page takes every step of the design LateStream at the rig’s sizes, compared with the design after each)
	const owners = new SlotOwners(scope(), doc);
	const sources: AsyncGenerator<LateChunk>[] = [];
	// oxlint-disable-next-line ogygia/no-promise-cache -- not a cache: each source's one pending next(), raced and replaced as each lands
	const nexts = new Map<number, Promise<{ i: number; r: IteratorResult<LateChunk> }>>();
	const ask = (i: number) => {
		nexts.set(
			i,
			sources[i].next().then((r) => ({ i, r }))
		);
	};
	const take_more = () => {
		const more = take?.();
		if (more?.length) ask(sources.push(late_region_chunks(more, (id) => owners.owner(id))) - 1);
	};
	for (const source of first) ask(sources.push(source) - 1);
	take_more();
	try {
		for (;;) {
			if (nexts.size === 0) {
				take_more();
				if (nexts.size === 0) return;
			}
			const { i, r } = await Promise.race(nexts.values());
			if (r.done) {
				nexts.delete(i);
				continue;
			}
			owners.placed(r.value.slot, r.value.html);
			yield r.value;
			take_more();
			ask(i);
		}
	} finally {
		end_all(sources);
	}
}

function end_all(sources: readonly AsyncGenerator<LateChunk>[]): void {
	for (const s of sources) void s.return(undefined).catch(cleanup_failed);
}
