/** A region's component started in the browser (as its wake starts, or as it mounts live). Each
 *  one gets exactly one {@link RegionUnmountEvent}. */
export interface RegionMountEvent {
	readonly el: Element;
	/** the region's entry (its component's stable module URL) */
	readonly entry: string;
	/** the files it runs from */
	readonly urls: readonly string[];
}

/** A region's component left the page: told once for each {@link RegionMountEvent}, naming the
 *  same entry. As its lifetime ends (it is taken off the page), or, right after `regionFailed`, as
 *  its wake fails or a later render takes it down; and as a wake ends with no island (tried again
 *  after a failed download, or with nothing to mount). */
export interface RegionUnmountEvent {
	readonly el: Element;
	readonly entry: string;
}

/** A region hydrated: when it woke, when its modules were in hand, when its scheduler turn began
 *  and when `data-hydrated` was set (page time, ms), with the markup the server sent. */
export interface RegionHydratedEvent {
	readonly el: Element;
	readonly t0: number;
	readonly tLoaded: number;
	readonly tTurn?: number;
	readonly tDone: number;
	readonly ssrHtml?: string | null;
}

/** A region failed: its wake (its hydrate, or what its first effects threw), or, once it woke, a
 *  later render that threw (it is taken down). `since`: when the wake began, or when that render
 *  failed; `turn`: when the wake's turn came (a failed wake only). */
export interface RegionFailedEvent {
	readonly el: Element;
	readonly message: string;
	readonly since: number;
	readonly turn?: number;
}

/** A hole's first answer replaced its fallback. `batch`: it came in a batch request of `size`
 *  holes that left at `left` and whose part for this hole landed `at`. */
export interface HoleAnsweredEvent {
	readonly el: Element;
	readonly start: number;
	readonly batch?: { readonly left: number; readonly at: number; readonly size: number };
}

/** Why a hole's answer was refused: it was redirected, came back as a document, or forbidden. */
export type HoleRefusal = 'redirected' | 'document' | 'forbidden';

/** A hole whose answer never came (no retry after). */
export interface HoleFailedEvent {
	readonly el: Element;
	/** the hole's island id (its endpoint's `?id=`) */
	readonly id: string;
	readonly reason: HoleRefusal | 'error';
	/** what answered instead, as a path (a refused answer) */
	readonly finalPath?: string;
	/** the error's first line (a failed request), or the server's reason (a refused capability) */
	readonly message?: string;
	readonly attempts: number;
	readonly t: number;
}

/** A batch request that carried fewer holes than it was sent for. */
export interface HoleBatchMissedEvent {
	readonly sent: number;
	readonly delivered: number;
	readonly status: number;
	readonly refused?: 'redirected' | 'document';
	readonly finalUrl?: string;
	/** the holes' endpoints */
	readonly endpoints: readonly string[];
}

/** A region whose location failed to load and fell back to its identity fetched fresh. */
export interface EntryFallbackEvent {
	/** the identity (the stable URL) */
	readonly entry: string;
	/** the location that failed */
	readonly src: string;
	/** the fresh identity loaded (false: that failed too) */
	readonly recovered: boolean;
}

/**
 * A chunk that no retry can load: its own file came, yet it still failed, because a static
 * dependency it imports failed to download and the document keeps that failure for its life (a
 * dropped connection mid-load). Only a reload loads it. Told once per page, for the first such chunk
 * (one reload loads them all), where the page says `chunk_reload_needed`.
 */
export interface ReloadNeededEvent {
	/** the chunk's URL, as the last retry asked for it */
	readonly url: string;
	/** the error that retry failed with */
	readonly error: unknown;
	/** the regions whose own file the chunk is (none for a chunk no region loads directly) */
	readonly regions: readonly Element[];
}

/** An in-app navigation, timed by the router (page time, ms). */
export interface NavigatedEvent {
	readonly from: string;
	readonly to: string;
	readonly type: string;
	readonly t: number;
	readonly fetched: number;
	readonly styled: number;
	readonly swapped: number;
	/** the page's address as fetched */
	readonly href?: string;
	/** the regions were reconciled in place (false: the whole body was swapped) */
	readonly reconciled: boolean;
}

/** An in-app navigation started (before the page is fetched or swapped). */
export interface NavStartedEvent {
	readonly from: string;
	readonly to: string;
	readonly type: string;
}

/** A region's schedule fired (`load`, `idle`, `visible`, `interaction`, `media`): it starts to wake,
 *  or a hole starts to fetch. */
export interface RegionWokeEvent {
	readonly el: Element;
	readonly when: string;
}

/** How a region's server markup and its live DOM disagreed as it hydrated: Svelte threw the server
 *  DOM away and rendered again (`recovered`), the runtime put the server markup back (`healed`), or a
 *  web component's own children were removed so hydration could read the markup (`conflict`). */
export type RegionMismatch = 'recovered' | 'healed' | 'conflict';

/** A region's markup was changed between the server and its hydration. */
export interface RegionMismatchedEvent {
	readonly el: Element;
	readonly kind: RegionMismatch;
	/** the first difference, when the runtime could name it (`conflict`: the element) */
	readonly reason?: string;
}

/** A download ogygia started on its own left the load scheduler's queue: its class, what it
 *  fetches, and how long it waited for its slot. */
export interface LoadStartedEvent {
	readonly class: 'user' | 'visible' | 'ahead' | 'speculative';
	readonly kind: 'code' | 'content';
	readonly label?: string;
	readonly waitedMs: number;
}

/** A Svelte hydration warning (dev): the server and the browser disagreed. */
export interface WarningEvent {
	readonly code: string;
	readonly message: string;
	readonly file?: string;
	readonly fp?: string;
	readonly t: number;
}

/** How the critical-resources wait ended: they `arrived` (or failed), the visitor's first `input`,
 *  the `cap`, or `none` were pending. */
export type CriticalOutcome = 'arrived' | 'input' | 'cap' | 'none';

/** The critical-resources wait settled: the region downloads it held back may start. */
export interface CriticalSettledEvent {
	readonly outcome: CriticalOutcome;
	/** how many critical resources it waited on */
	readonly resources: number;
	readonly waitedMs: number;
}

/** Svelte is about to hydrate a component over `el`'s server markup. */
export interface RegionHydrateEvent {
	readonly el: Element;
}

/** A region answer (a hole, a lake remount, a live region's tick) was parsed: `fragment` is inert,
 *  and nothing has read it yet. A subscriber may answer with a promise: nothing reads the fragment
 *  (the region's own copy of its markup, its placement) until it settles. */
export interface AnswerParsedEvent {
	readonly fragment: DocumentFragment;
}

/** A parsed answer went into the page: `el` is the region it went into. */
export interface AnswerPlacedEvent {
	readonly el: Element;
}

/** The runtime's moments a plugin's browser half can subscribe to (`defineClient({ hooks })`).
 *  Every hook is told with an event object of its own (a recorder dedupes by it). A
 *  hook is told; only `regionHydrate` answers: the function it returns runs right after the hydrate. */
export interface RuntimeHooks {
	regionMount(e: RegionMountEvent): void;
	regionUnmount(e: RegionUnmountEvent): void;
	regionHydrate(e: RegionHydrateEvent): (() => void) | void;
	answerParsed(e: AnswerParsedEvent): void | Promise<void>;
	answerPlaced(e: AnswerPlacedEvent): void;
	regionHydrated(e: RegionHydratedEvent): void;
	regionFailed(e: RegionFailedEvent): void;
	regionWoke(e: RegionWokeEvent): void;
	regionMismatched(e: RegionMismatchedEvent): void;
	holeAnswered(e: HoleAnsweredEvent): void;
	holeFailed(e: HoleFailedEvent): void;
	holeBatchMissed(e: HoleBatchMissedEvent): void;
	entryFallback(e: EntryFallbackEvent): void;
	reloadNeeded(e: ReloadNeededEvent): void;
	navStarted(e: NavStartedEvent): void;
	navigated(e: NavigatedEvent): void;
	criticalSettled(e: CriticalSettledEvent): void;
	loadStarted(e: LoadStartedEvent): void;
	warning(e: WarningEvent): void;
}

export type RuntimeHookName = keyof RuntimeHooks;

/** Every hook, by name. The compiler generates `ogygia:boot/hooks` from the ones the app's client
 *  realms subscribe to: each is a function there, every other one `0`, so its call folds out. */
export const RUNTIME_HOOK_NAMES: readonly RuntimeHookName[] = [
	'regionMount',
	'regionUnmount',
	'regionHydrate',
	'answerParsed',
	'answerPlaced',
	'regionHydrated',
	'regionFailed',
	'regionWoke',
	'regionMismatched',
	'holeAnswered',
	'holeFailed',
	'holeBatchMissed',
	'entryFallback',
	'reloadNeeded',
	'navStarted',
	'navigated',
	'criticalSettled',
	'loadStarted',
	'warning'
];

/** The hooks a lazy chunk tells (the hydrate core, the live program, the router's navigation). A
 *  lazy chunk may not import the boot's own modules (each one it shared would be a file of its own
 *  under Kit's chunking), so it reaches these through the boot link, with a `0`/`1` bit each from
 *  `ogygia:boot/hook-bits` that folds the call where no realm subscribes. */
export const LAZY_HOOK_NAMES: readonly LazyHookName[] = [
	'regionMount',
	'regionHydrate',
	'regionHydrated',
	'regionMismatched',
	'answerPlaced',
	'regionUnmount',
	'navStarted',
	'navigated'
];

export type LazyHookName =
	| 'regionMount'
	| 'regionHydrate'
	| 'regionHydrated'
	| 'regionMismatched'
	| 'answerPlaced'
	| 'regionUnmount'
	| 'navStarted'
	| 'navigated';

/** The lazy hooks the app's realms subscribe to, as the boot link hands them to a lazy chunk. */
export type LazyHooks = { readonly [K in LazyHookName]?: RuntimeHooks[K] };
