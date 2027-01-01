import { mailbox, type Kind, type Mailbox, type MachineGraph } from '@ogygia/machine';
import { ENDED_LIFE, rootLife } from '@ogygia/machine';
import { graph } from '@ogygia/machine';
import type { Life, Run } from '@ogygia/machine';
import type { IslandHandle } from './hydrate-core.ts';

type Lifetime = { life: Life; box: Mailbox };

type RegionStates = {
	detached: Lifetime;
	connected: Lifetime;
	scheduled: Lifetime;
};

const region_steps = {
	detached: ['connected'],
	connected: ['scheduled', 'detached'],
	scheduled: ['connected', 'detached']
} as const;

const region_definition = $machine<RegionStates>()({
	name: 'region-life',
	initial: 'detached',
	steps: region_steps
});

const DETACHED: Lifetime = { life: ENDED_LIFE, box: mailbox(ENDED_LIFE) };

/**
 * A region element's lifetime in the page (core.ts). `detached`: before its first connect, and
 * after it left the page (its lifetime closed). `connected`: in the page, a lifetime of its own (a
 * move, out and back in one task, is no removal: it keeps it). `scheduled`: its connect armed its
 * schedule (or found its answer), so a connect again stops there; a fetch that failed goes back to
 * `connected` for its retry to connect afresh.
 */
export type RegionLife = Run<RegionStates, typeof region_steps>;

/** The region life machine as data. */
export function region_life_graph(): MachineGraph {
	return graph(region_definition);
}

/** A region element's life machine, detached. */
export function create_region_life(): RegionLife {
	return $machine.$run(region_definition, DETACHED);
}

/** A new lifetime in the page: its scope and its mailbox. */
export function new_lifetime(): Lifetime {
	const l = rootLife();
	return { life: l, box: mailbox(l) };
}

/** The lifetime ended: what `detached` holds. */
export function detached(): Lifetime {
	return DETACHED;
}

type HoleStates = {
	idle: {};
	armed: { attempts: number; denied: number };
	fetching: { attempts: number; denied: number; revalidate: boolean };
	retrying: { attempts: number; denied: number; revalidate: boolean };
	offline: { revalidate: boolean };
	failed: {};
};

const hole_steps = {
	idle: ['armed', 'fetching'],
	armed: ['idle', 'fetching', 'failed'],
	fetching: ['idle', 'retrying', 'offline', 'failed'],
	retrying: ['idle', 'armed', 'fetching', 'failed'],
	offline: ['idle', 'armed', 'fetching'],
	failed: ['idle', 'armed', 'fetching']
} as const;

const hole_definition = $machine<HoleStates>()({
	name: 'hole',
	initial: 'idle',
	steps: hole_steps
});

/**
 * A deferred region's own fetch of its answer (the region element, core.ts, runs it beside
 * {@link Answer}). `idle`: not asked yet, or its fetch ended. `armed`: its `when` (and `prefetch`)
 * schedule waits; every listener a schedule arms ends when the hole leaves `armed`. `fetching`: its
 * own fetch is in flight (`revalidate`: past the browser cache). `retrying`: a fetch failed and it
 * waits to try again. `offline`: a fetch failed for the network while the browser is offline; it
 * asks again, with fresh tries, once the browser is back online (#891). `failed`: refused, or out of
 * tries, or its endpoint is on another origin (never asked: from `armed`, #3103); the
 * fallback (or the answer before) stands. `attempts` counts the fetches that failed
 * before; `denied` counts those refused for the answering server (`sig`, `shape`, `foreign-key`),
 * which have tries of their own.
 */
export type Hole = Run<HoleStates, typeof hole_steps>;

/** The hole's fetch machine as data (internal/notes/flows/holes.md draws it). */
export function hole_graph(): MachineGraph {
	return graph(hole_definition);
}

/** A hole's fetch machine, idle. */
export function create_hole(): Hole {
	return $machine.$run(hole_definition);
}

type AnswerStates = {
	none: {};
	answered: { address: string | null };
	kept: { address: string | null };
};

// @why each answer is a visit of its own, a second one too, so the trace sees every answer on screen (test: test/browser/hole-lifecycle.test.ts › a hole answered twice moves once per answer, and the second answer is the one on screen)
const answer_steps = {
	none: ['answered', 'kept'],
	answered: ['answered', 'kept'],
	kept: ['answered', 'kept']
} as const;

const answer_definition = $machine<AnswerStates>()({
	name: 'hole-answer',
	initial: 'none',
	steps: answer_steps
});

/** What is on screen from a hole's answers. `none`: its fallback. `answered`: an answer is swapped
 *  in. `kept`: it answered `keepFallback()`, so the fallback stands as its answer. Either is for
 *  `address`, the frame address the hole was bound to as it painted: once the hole is re-minted at
 *  another, the answer up is an older call's, not one for where it is now (holes.md 5.8). */
export type Answer = Run<AnswerStates, typeof answer_steps>;

/** The hole's answer machine as data (internal/notes/flows/holes.md draws it). */
export function answer_graph(): MachineGraph {
	return graph(answer_definition);
}

/** A hole's answer machine: nothing on screen yet. */
export function create_answer(): Answer {
	return $machine.$run(answer_definition);
}

type WakeStates = {
	cold: {};
	armed: { tries: number };
	waking: { tries: number };
	awake: {};
	offline: { error: unknown };
	retrying: { error: unknown };
	failed: { error: unknown };
};

const wake_steps = {
	cold: ['armed'],
	armed: ['cold', 'waking'],
	waking: ['cold', 'awake', 'offline', 'retrying', 'failed'],
	awake: ['cold', 'failed'],
	offline: ['cold', 'armed'],
	retrying: ['cold', 'armed'],
	failed: ['cold']
} as const;

const wake_definition = $machine<WakeStates>()({
	name: 'wake',
	initial: 'cold',
	steps: wake_steps
});

/** An island's hydration. `cold`: asleep, nothing armed. `armed`: its schedule (and the capture of
 *  early input) waits (`tries`: the wakes whose code failed to download, since the network last
 *  came back). `waking`: its module and the hydrate core load, then its hydrate step runs.
 *  `awake`: hydrated. `offline`: its code failed to download while the browser is offline; it wakes
 *  again once the browser is back online, its server markup staying meanwhile (`error`: the failed
 *  download, #891). `retrying`: its code got no response online; it wakes again after the
 *  `region_fetch` backoff, as a hole's fetch does (#2271). `failed`: hydrating threw, its code
 *  could not load (a 404, a stuck loader), or its code's tries ran out, and its server markup stays
 *  as it is; or, awake, a later render threw, and the island is taken down (#2296). */
export type Wake = Run<WakeStates, typeof wake_steps>;

/** The wake machine's states and steps, as data (internal/notes/flows/region-wake.md draws it). */
export function wake_graph(): MachineGraph {
	return graph(wake_definition);
}

/** An island's wake machine, cold. */
export function create_wake(): Wake {
	return $machine.$run(wake_definition);
}

type LiveBinding = { address: string | null };

type LivePending = { props: Record<string, unknown> | null };

type LiveStates = {
	idle: {};
	static: { bound: LiveBinding };
	hydrating: { module: string; props: Record<string, unknown>; pending: LivePending };
	live: { module: string; app: IslandHandle; pending: LivePending };
	failed: { module: string; error: unknown };
};

const live_steps = {
	idle: ['static', 'hydrating'],
	static: ['idle', 'static', 'hydrating'],
	hydrating: ['idle', 'static', 'hydrating', 'live', 'failed'],
	live: ['idle', 'static', 'hydrating', 'failed'],
	failed: ['idle', 'static', 'hydrating']
} as const;

const live_definition = $machine<LiveStates>()({
	name: 'live-region',
	initial: 'idle',
	steps: live_steps
});

/** A live region, driven by `applyLive`. `idle`: no tick yet, or its island could not hydrate (the
 *  next tick starts over). `static`: the frame store's frames morph into it (`bound`: its
 *  address, whose subscription the visit holds; a tick at another address is a new visit).
 *  `hydrating`: an interactive tick's HTML is in; its island wakes with the tick's `props`, on the
 *  region's wake machine, as an island does (a download that failed offline waits for `online`,
 *  one with no response tries again; #2646), and stays here until that wake ends (`pending`: the
 *  props a same-module tick brought meanwhile, pushed once it is live; the tick's identity, kept
 *  in `live`). `live`: its island is live; a tick of the same module pushes props, and leaving
 *  disposes it. `failed`: its wake failed (its code could not load, or its tries ran out), or,
 *  live, a render threw (#2296; said once, coded); a tick of the same module shows its HTML and
 *  loads nothing, another module or a static tick starts afresh (#942). */
export type Live = Run<LiveStates, typeof live_steps>;

/** A live region's machine, before its first tick. */
export function create_live(): Live {
	return $machine.$run(live_definition);
}

type PaintStates = {
	idle: {};
	painting: {};
};

const paint_steps = {
	idle: ['painting'],
	painting: ['painting', 'idle']
} as const;

const paint_definition = $machine<PaintStates>()({
	name: 'region-paint',
	initial: 'idle',
	steps: paint_steps
});

/** Which frame (a hole's answer or refresh, a static live tick) paints next. `idle`: no frame is
 *  waiting. `painting`: a frame waits for its stylesheets, then paints. Each frame is a new visit,
 *  so an older frame whose sheets settle later never paints over a newer one. */
export type Paint = Run<PaintStates, typeof paint_steps>;

/** A region's paint machine: which frame (a hole's answer, a static live tick) paints next. */
export function create_paint(): Paint {
	return $machine.$run(paint_definition);
}

/** Where a region element's machines are, by machine name. (Its answer has no rest: a region put
 *  back keeps what it showed.) */
export type RegionMachinesNow = {
	hole: Kind<HoleStates>;
	wake: Kind<WakeStates>;
	'live-region': Kind<LiveStates>;
	'region-paint': Kind<PaintStates>;
};

/** Where each rests: off the page, a region's machines are here (core.ts `#teardown` puts them
 *  there; the rule `rule_region_left_busy` holds it). */
export const REGION_REST: Readonly<RegionMachinesNow> = {
	hole: 'idle',
	wake: 'cold',
	'live-region': 'idle',
	'region-paint': 'idle'
};

/** The machines in `now` not at rest, each as `name state` (the rule's detail). */
export function busy_machines(now: RegionMachinesNow): string[] {
	const busy: string[] = [];
	for (const name of Object.keys(REGION_REST) as Array<keyof RegionMachinesNow>) {
		if (now[name] !== REGION_REST[name]) busy.push(`${name} ${now[name]}`);
	}
	return busy;
}
