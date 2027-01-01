/**
 * A held region's live program: its ticks (`applyLive`), applied as static HTML morphed in place
 * or as an interactive island hydrated and fed props. Part of the live feature (./live.ts), which
 * the hydrate core installs: a build without held regions never ships it, and the boot keeps only
 * the call (./core.ts `#apply_live`). It reaches the element's state and the boot's helpers through
 * the {@link LiveLink} the element hands in with each tick.
 *
 * @internal
 * @packageDocumentation
 */
import { STALE, type Life, type Turn } from '@ogygia/machine';
import { OG_BAKED } from '../wire-markup.ts';
import { boot_link } from './lazy-link.ts';
import {
	L_FRAMES_PEEK,
	L_FRAMES_SUBSCRIBE,
	L_FRAMES_TICKET,
	L_HOOKS,
	L_MORPH,
	L_PAGE_VALUES_READY
} from './boot-link-index.ts';
import type { LazyHooks } from '../contract/runtime-hooks.ts';
import {
	answerPlaced as HOOK_ANSWER_PLACED,
	regionMount as HOOK_REGION_MOUNT,
	regionUnmount as HOOK_REGION_UNMOUNT
} from 'ogygia:boot/hook-bits';
import type { VerifiedHtml } from './html-sink.ts';
import type { FrameOrder } from '../frame.ts';
import type { IslandModule } from './hydrate-core.ts';

type HydrateCore = typeof import('./hydrate-core.ts');

/** A held region's tick, as `applyLive` takes it (./core.ts). */
export type LiveTick = {
	id: string;
	module: string;
	props: Record<string, unknown>;
	html: string;
	url?: string;
	hydrate?: string;
	hydrateMargin?: string;
	/** The data version its server gave it (`region()`'s `version`). */
	version?: number | undefined;
	/** The order the frame store judged its HTML at, carried on the value from its decode
	 *  (transport.ts, ../frame.ts `written_order`); none for a value that never went through it. */
	written?: FrameOrder | undefined;
	/** What the server painted in the element, on a tick from a baked element hydration found
	 *  (../region-parts/live-value.svelte.ts); none otherwise. */
	served?: LiveServed | undefined;
};

/** What the server painted in a baked element: the value's address and the order it stands at, or
 *  `null` for a value with no address. */
export type LiveServed = { address: string; order: FrameOrder; from: 'store' | 'own' } | null;

/** How a tick reaches the live program: the region's first value, a later one, or its last one again
 *  as the region comes back onto the page (./core.ts `#live_put_back`). */
export type LiveArrival = 'first' | 'next' | 'put back';

/** What the live program reaches in the boot: a region element's live and paint machines and
 *  mailbox, its nested regions' refresh, and the boot's helpers it shares with the element's other
 *  programs. The element hands it in with each tick (./core.ts). */
export type LiveLink = {
	live: (el: Element) => import('./region-machines.ts').Live;
	paint: (el: Element) => import('./region-machines.ts').Paint;
	box: (el: Element) => import('@ogygia/machine').Mailbox;
	/** The region element's lifetime: what it waits for before it paints is its own. */
	life: (el: Element) => import('@ogygia/machine').Life;
	/** A nested region refreshes against the HTML that came in around it. */
	renew: (el: Element) => void;
	region_fragment: typeof import('./core.ts').region_fragment;
	settle_in: (frag: DocumentFragment) => void;
	absorb_page_facts_now: () => void;
	take_answer: typeof import('./core.ts').take_answer;
	use_code_sheets: typeof import('./region-sheets.ts').use_code_sheets;
	init_shadow_registries: typeof import('./html-sink.ts').init_shadow_registries;
	vouch_remote_answer: typeof import('./html-sink.ts').vouch_remote_answer;
	noscript_ready: typeof import('./html-sink.ts').noscript_ready;
	frameAddress: typeof import('../frame.ts').frameAddress;
	older_by: typeof import('../frame.ts').older_by;
	island_entry_of: typeof import('./entry-locations.ts').island_entry_of;
	viewport_class: typeof import('./load-scheduler.ts').viewport_class;
	LoadSlot: typeof import('./load-scheduler.ts').LoadSlot;
	load_island: (
		entry: string,
		cls: import('./load-scheduler.ts').LoadClass
	) => Promise<import('./hydrate-core.ts').IslandModule>;
	hydrate_core: () => Promise<typeof import('./hydrate-core.ts') | import('@ogygia/machine').Stale>;
	devalue_for_wake: () => Promise<unknown> | undefined;
	dom_ready: () => Promise<unknown>;
	kit_boot_failed: (err: unknown) => boolean;
	say_island_failed: (entry: string | null, err: unknown) => void;
	/** The region failed: the `regionFailed` hook and devtools are told, as for a failed wake. */
	told_failed: (el: Element, err: unknown) => void;
	/** The region's component starts: `regionMount` is told, and what owes its `regionUnmount` is
	 *  returned (closing it tells it once; the region's teardown closes it too). */
	tell_mount: (el: Element) => Life | null;
};

const hooks = () => boot_link()[L_HOOKS] as LazyHooks;

type Stored = { v: number; d?: number | undefined; html: VerifiedHtml };
type Shown = { address: string; order: FrameOrder; from: 'store' | 'own' } | null;

// @why what a region shows is either the store's answer, named by its order, or HTML of its own the store never held, which stands at the order it came at; an order names an answer only within its address, so it keeps the address it was painted at, past the region leaving the page (test: test/browser/live-static-switch-address.test.ts › a held region switched to another address and back shows the first address again)
class LiveState {
	shown: Shown = null;
	given: Shown = null;
	ready = false;

	at(address: string, of: Shown = this.shown): Shown {
		return of?.address === address ? of : null;
	}
}

const states = new WeakMap<Element, LiveState>();

function state_of(el: Element): LiveState {
	let s = states.get(el);
	if (s === undefined) states.set(el, (s = new LiveState()));
	return s;
}

const hand_back = (release: () => void): void => release();

/** Applies a tick to `el` (see the region element's `applyLive`). */
export async function apply_live(
	el: HTMLElement,
	desc: LiveTick,
	arrival: LiveArrival,
	turn: Turn,
	link: LiveLink
): Promise<void> {
	const live = link.live(el);
	const st = state_of(el);
	el.setAttribute('render', 'defer');
	el.setAttribute('entry', desc.module || desc.id);
	if (desc.url) el.setAttribute('endpoint', desc.url);
	if (desc.hydrate) el.setAttribute('wake', desc.hydrate);
	else el.removeAttribute('wake');
	if (desc.hydrateMargin) el.setAttribute('hydrate-margin', desc.hydrateMargin);

	const interactive = !!desc.hydrate && !!desc.module;

	if (!interactive) {
		const address = desc.url ? link.frameAddress(desc.url) : null;
		const now = live.now;
		if (now.kind !== 'static' || now.bound.address !== address) {
			live.$go('static', { bound: { address } });
			if (address !== null) listen_at(el, address, st, link);
		}
		const boot = boot_link();
		const peek = boot[L_FRAMES_PEEK];
		const ticket = boot[L_FRAMES_TICKET];
		const adopted = adopt_baked(el, st);
		const served = adopted ? desc.served : undefined;
		// @why the element shows what the server painted, so a tick from hydration is judged against that, as any later tick is; a tick is the value the server painted only when it cannot be told apart from it: no address on either, or nothing said of the paint (test: test/browser/live-baked-served-order.test.ts › a baked held value that is another call on the client than on the server shows the client’s value once hydrated)
		if (served !== undefined) st.shown = served;
		const baked = adopted && (served === undefined || (served === null && address === null));
		const own = (shows: Shown): Promise<void> | void =>
			baked
				? said_live(el)
				: morph_live(el, link.vouch_remote_answer(desc.html), shows, turn, link);
		if (address === null || !peek || !ticket) {
			if (baked) st.shown = null;
			return own(null);
		}
		// @why a baked region adopted at put-back never had its first tick applied (that turn ended with the lifetime it left), so its first tick runs now and says it is live (test: test/browser/live-baked-first-tick.test.ts › a baked held region whose first tick runs after it left says it is live once, when put back)
		const again = arrival === 'put back' && !baked;
		const stored = peek(address);
		const from = desc.written ? 'store' : 'own';
		// @why a value that never went through the store is never written to it, so it can bring back no answer the store moved past; the region's first value stands before every answer there (it says nothing about when it was made), and a later one at the moment it came, so it shows over the answer it replaces (test: test/browser/live-value-judged.test.ts › a held value no decode wrote does not repaint an answer the store holds when it reaches a second region)
		// @why a static region put back weighs its last tick at the order it was given when it came, not as a new value, so it brings back no value the store or the region moved past (test: test/browser/live-put-back-store.test.ts › two held regions at one address show what the store holds after one is put back, when versioned and unversioned answers mix)
		const order = desc.written ??
			(again ? st.at(address, st.given)?.order : undefined) ?? {
				v: arrival === 'first' || baked ? 0 : ticket(address),
				d: desc.version
			};
		st.given = { address, order, from };
		if (stored !== null && (desc.written || link.older_by(order, stored) !== null)) {
			if (baked) st.shown = { address, order, from };
			return (
				show_stored(el, address, stored, st, turn, link) ?? (adopted ? said_live(el) : undefined)
			);
		}
		// @why the store holds no newer answer: the region keeps what it shows unless the tick stands after it, so a tick whose paint never landed paints when put back, and one the region moved past does not (test: test/browser/live-put-back-forgotten.test.ts › a static held region put back after the store let its address go shows its last tick, which it never painted)
		const o = st.at(address);
		if (o !== null && link.older_by(order, o.order) !== null)
			return adopted ? said_live(el) : undefined;
		const shows: Shown = { address, order, from };
		if (baked) st.shown = shows;
		return own(shows);
	}

	const s = live.now;
	// Keep-alive: same interactive module, already mounted → reactive prop push, no DOM churn.
	if (s.kind === 'live' && s.module === desc.module && s.app.set_props) {
		s.app.set_props(desc.props);
		el.dispatchEvent(new CustomEvent('ogygia:live', { bubbles: true }));
		return;
	}
	if (s.kind === 'hydrating' && s.module === desc.module) {
		s.pending.props = desc.props;
		return;
	}
	if (s.kind === 'failed' && s.module === desc.module)
		return morph_live(el, link.vouch_remote_answer(desc.html), null, turn, link);

	const pending: { props: Record<string, unknown> | null } = { props: null };
	live.$go('hydrating', { module: desc.module, pending });
	const hydrating = live.visit();
	const paint = link.paint(el);
	paint.$go('painting');
	const painting = paint.visit();
	st.ready = true;
	const html = link.vouch_remote_answer(desc.html);
	const scan = link.noscript_ready(html);
	if (scan) {
		$await(hydrating.task(() => turn.wait(scan)));
	}
	const answer = link.region_fragment(html, el, link.life(el));
	$await(hydrating.task(() => turn.wait(answer.ready)));
	if (!painting.closed) paint.$go('idle');
	link.take_answer(el, answer);
	const frag = answer.frag;
	link.settle_in(frag);
	el.replaceChildren(frag);
	st.shown = null;
	if (HOOK_ANSWER_PLACED) hooks().answerPlaced!({ el });
	link.init_shadow_registries(el);
	await live_hydrate(el, desc.props, hydrating, desc.module, pending, turn, link);
}

// @why a static tick at another address is a new visit: the old address's subscription, and a frame it queued, end with the old one (test: test/browser/live-static-switch-address.test.ts › an old address refresh queued before the switch does not paint over the new address)
function listen_at(el: HTMLElement, address: string, st: LiveState, link: LiveLink): void {
	const visit = link.live(el).visit();
	const box = link.box(el);
	const boot = boot_link();
	const peek = boot[L_FRAMES_PEEK];
	const off =
		peek &&
		boot[L_FRAMES_SUBSCRIBE]?.(address, () => {
			box.post((t) => {
				const stored = visit.closed ? null : peek(address);
				return stored === null ? undefined : show_stored(el, address, stored, st, t, link);
			});
		});
	if (off) visit.defer(off);
}

// @why the store orders every answer at an address, and the order is not transitive when versioned and unversioned answers mix, so a region showing the store's answer follows it rather than judging answers itself (test: test/browser/live-put-back-store.test.ts › a put-back does not repaint a tick the store dropped, when an answer asked before the tick lands after it)
function show_stored(
	el: HTMLElement,
	address: string,
	stored: Stored,
	st: LiveState,
	turn: Turn,
	link: LiveLink
): Promise<void> | undefined {
	const o = st.at(address);
	if (
		o !== null &&
		(o.from === 'store'
			? o.order.v === stored.v && o.order.d === stored.d
			: link.older_by(stored, o.order) !== null)
	)
		return;
	return morph_live(
		el,
		stored.html,
		{ address, order: { v: stored.v, d: stored.d }, from: 'store' },
		turn,
		link
	);
}

// @why BAKED (Region.svelte, PromiseRegionAwait): the page was served with the first value's HTML and hydrated against it, so the region shows that value already, at the order its tick gives it; an answer that differs morphs the server's nodes by identity, as a later tick does, so Svelte's `{@html}` anchors stay (ownership.ts `order_owner`) (test: test/browser/live-baked-first-tick.test.ts › a baked held region shows the store’s answer on its first tick, when the store moved past the value it was served with)
function adopt_baked(el: HTMLElement, st: LiveState): boolean {
	if (st.ready || !el.isConnected || !el.hasAttribute(OG_BAKED)) return false;
	st.ready = true;
	el.setAttribute('data-hydrated', '');
	return true;
}

function said_live(el: HTMLElement): void {
	el.dispatchEvent(new CustomEvent('ogygia:live', { bubbles: true }));
}

// @why what a region shows is recorded in the step that paints it, so a paint that never lands (the region left mid-wait, or another paint took over) records nothing, and the answer it carried paints when it next reaches the region (test: test/browser/live-leave-ready-wait.test.ts › a static held region that leaves while an answer waits on its stylesheet paints that answer once put back)
async function morph_live(
	el: HTMLElement,
	html: VerifiedHtml,
	shows: Shown,
	turn: Turn,
	link: LiveLink
): Promise<void> {
	if (!el.isConnected) return;
	const st = state_of(el);
	const paint = link.paint(el);
	paint.$go('painting');
	const painting = paint.visit();
	const scan = link.noscript_ready(html);
	if (scan) {
		$await(painting.task(() => turn.wait(scan)));
	}
	const answer = link.region_fragment(html, el, link.life(el));
	// @why a wait is judged when its turn resumes, not when what it waited on settles: another tick's turn can run in between and take the paint over (test: test/browser/live-tick-superseded-before-core.test.ts › of two ticks sent before the live program loads, only the later one paints, though the earlier one has no stylesheet to wait for)
	$await(painting.task(() => turn.wait(answer.ready)));
	paint.$go('idle');
	link.take_answer(el, answer);
	const frag = answer.frag;
	link.settle_in(frag);
	if (!st.ready) {
		el.replaceChildren(frag);
		st.ready = true;
		el.setAttribute('data-hydrated', '');
	} else {
		const nodes = Array.from(frag.childNodes);
		const morph = boot_link()[L_MORPH];
		if (morph) morph(el, nodes);
		else el.replaceChildren(...nodes);
		for (const inner of el.querySelectorAll('ogygia-region')) link.renew(inner);
	}
	st.shown = shows;
	if (HOOK_ANSWER_PLACED) hooks().answerPlaced!({ el });
	link.init_shadow_registries(el);
	link.absorb_page_facts_now();
	el.dispatchEvent(new CustomEvent('ogygia:live', { bubbles: true }));
}

async function live_hydrate(
	el: HTMLElement,
	props: Record<string, unknown>,
	hydrating: Life,
	module: string,
	pending: { props: Record<string, unknown> | null },
	turn: Turn,
	link: LiveLink
): Promise<void> {
	const live = link.live(el);
	let mounted: Life | null = null;
	try {
		$await(hydrating.task(() => turn.wait(link.dom_ready())));
		if (!el.isConnected) return;
		const entry = link.island_entry_of(el);
		if (!entry) return;
		const cls = () => link.viewport_class(el);
		const slot = new link.LoadSlot({ kind: 'code', cls, label: entry, el });
		// (gone while it queued: the slot, when it comes, goes straight back)
		const release = $await(
			hydrating.task(() => turn.wait(slot.ready)),
			// oxlint-disable-next-line ogygia/no-silent-failures -- a slot's turn never fails
			void slot.ready.then(hand_back)
		);
		if (!el.isConnected) return release();
		const download = download_island(link, entry, cls());
		// @why the place in the downloads line is the download's, so it goes back when the download is done, not when the region stops waiting for it (test: test/browser/live-left-mid-load-slot.test.ts › a live region that leaves while its island downloads keeps its download place until the download is done)
		// oxlint-disable-next-line ogygia/no-silent-failures -- the place goes back either way; the wait below says a failure
		void download.then(release, release);
		const loaded = $await(hydrating.task(() => turn.wait(download)));
		const [mod, core] = loaded;
		$await(hydrating.task(() => turn.wait(boot_link()[L_PAGE_VALUES_READY]?.(el))));
		if (!el.isConnected) return;
		link.use_code_sheets(el, mod);
		// (Kit cannot start: the region keeps its swapped HTML, and the wait said why)
		$await(
			hydrating.task(() =>
				turn.wait(core.kit_page_wait(el, hydrating)).catch((err) => {
					if (link.kit_boot_failed(err)) return STALE;
					throw err;
				})
			)
		);
		if (!el.isConnected) return;
		if (HOOK_REGION_MOUNT || HOOK_REGION_UNMOUNT) mounted = link.tell_mount(el);
		const app = core.hydrate_live(el, entry, mod, props, (error) => {
			const now = live.now;
			if (now.kind !== 'live' || now.app !== app) return;
			link.told_failed(el, error);
			live.$go('failed', { module, error });
		});
		if (!app) return;
		const failed = app.mount_failure?.();
		if (failed) {
			app.dispose();
			throw failed.error;
		}
		live.$go('live', { module, app });
		const owed = mounted;
		mounted = null;
		live.visit().defer(() => {
			owed?.close();
			app.dispose();
		});
		app.woke?.();
		if (pending.props) app.set_props?.(pending.props);
		el.setAttribute('data-hydrated', '');
		el.dispatchEvent(new CustomEvent('ogygia:hydrated', { bubbles: true }));
		el.dispatchEvent(new CustomEvent('ogygia:live', { bubbles: true }));
	} catch (error) {
		// (a tick that took over, or the region gone: the failure is no longer this visit's)
		if (hydrating.closed) return;
		link.say_island_failed(el.getAttribute('entry'), error);
		link.told_failed(el, error);
		live.$go('failed', { module, error });
	} finally {
		mounted?.close();
		if (!hydrating.closed) live.$go('idle');
	}
}

async function download_island(
	link: LiveLink,
	entry: string,
	cls: import('./load-scheduler.ts').LoadClass
): Promise<[IslandModule, HydrateCore | import('@ogygia/machine').Stale, unknown]> {
	return Promise.all([link.load_island(entry, cls), link.hydrate_core(), link.devalue_for_wake()]);
}
