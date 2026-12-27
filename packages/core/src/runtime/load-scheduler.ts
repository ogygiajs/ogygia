import { after_document_painted, yield_task } from './schedule.ts';
import { kit_hydrates_page } from './kit-boot.ts';
import { clock, type InFlight, type Place, type Queue, type Stale } from '@ogygia/machine';
import { plainFlights } from '@ogygia/machine';
import { rootLife } from '@ogygia/machine';
import type { Life } from '@ogygia/machine';
import { passQueue } from '@ogygia/machine';
import { emit as dt_emit } from '../events/bus.ts';
import { class_at, PRIORITY, type LoadClass } from './load-class.ts';
import { on_screen, watch_viewport } from './viewport.ts';
import type { CriticalOutcome } from '../contract/runtime-hooks.ts';
import { criticalSettled, loadStarted } from 'ogygia:boot/hooks';
import { downloaded, hear_responses } from './import-again.ts';
import { srcset_candidates } from '../srcset.ts';
import { attribute_is } from '../attribute-is.ts';

export { fetch_priority_of, type LoadClass } from './load-class.ts';

const DEVTOOLS = typeof __OGYGIA_DEVTOOLS__ !== 'undefined' ? __OGYGIA_DEVTOOLS__ : false;
const KIT_PAGES = typeof __OGYGIA_KIT_PAGES__ !== 'undefined' ? __OGYGIA_KIT_PAGES__ : true;
const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

/** `code`: an island's modules. `content`: HTML (a hole's answer, a prefetched page). */
export type LoadKind = 'code' | 'content';

/** How long background work waits for the page's critical resources at most. */
export const CRITICAL_CAP_MS = 2500;
/** Background (`ahead` + `speculative`) downloads in flight at once. */
export const BACKGROUND_WINDOW = 3;
/** Hole answers in flight at once, whatever their class: what one page asks of the origin. */
export const HOLE_WINDOW = 3;

/**
 * `visible` when `el` is on screen now, else `ahead`: the one viewport tracker's answer
 * (./viewport.ts), so a download's class agrees with the region's `visible` wake and its hydrate
 * turn. A region with no box of its own is decided by what it renders.
 */
export function viewport_class(el: Element): 'visible' | 'ahead' {
	return on_screen(el) ? 'visible' : 'ahead';
}

export type { CriticalOutcome };
type CriticalReport = { outcome: CriticalOutcome; resources: number; waited_ms: number };

const gate_definition = $machine<{
	fresh: {};
	touched: {};
	waiting: { t0: number; resources: number };
	settled: { report: CriticalReport };
}>()({
	name: 'critical-gate',
	initial: 'fresh',
	steps: {
		fresh: ['touched', 'waiting', 'settled'],
		touched: ['settled'],
		waiting: ['settled'],
		settled: []
	}
});

const is_background = (cls: LoadClass): boolean => cls === 'ahead' || cls === 'speculative';

function waits_for_critical(kind: LoadKind, cls: LoadClass): boolean {
	if (cls === 'user') return false;
	if (KIT_PAGES && kit_hydrates_page()) return false;
	return !(kind === 'content' && cls === 'visible');
}

class LoadScheduler {
	gate = $machine.$run(gate_definition);
	readonly critical = plainFlights({
		name: 'critical resources',
		run: () => this.#until_critical()
	});
	#owner: Life = rootLife();
	/** What hears the visitor's first click or key, once the scheduler has started. */
	#hearing: Life | undefined;
	line: Queue<LoadSlot> = this.#open_line();

	/** Starts the scheduler's hearing, once: the loader record ({@link hear_responses}), and the
	 *  visitor's first click or key, which ends whichever critical wait is up (`once`: the first of
	 *  each, for the document). */
	start(): Life {
		return (this.#hearing ??= this.#hear());
	}

	#hear(): Life {
		hear_responses();
		const hearing = this.#owner.child();
		if (typeof document !== 'undefined')
			for (const type of ['pointerdown', 'keydown'] as const)
				hearing.listen(window, type, () => this.on_first_input(), {
					capture: true,
					passive: true,
					once: true
				});
		return hearing;
	}

	#open_line(): Queue<LoadSlot> {
		return passQueue<LoadSlot>({
			name: 'downloads',
			owner: this.#owner,
			priority: (s) => PRIORITY[s.cls()],
			ready: (s) =>
				!(RULES && SH.waiting.has(s) && SH.holds(s.label) && SH.pick !== s.label) &&
				(this.critical_done() || !waits_for_critical(s.kind, s.cls())),
			windows: [
				{ max: BACKGROUND_WINDOW, holds: (s) => is_background(s.cls()) },
				{ max: HOLE_WINDOW, holds: (s) => s.window === 'holes' }
			],
			budget: {
				ms: 0,
				// oxlint-disable-next-line ogygia/no-silent-failures -- a task yield never rejects
				yield: (resume) => void yield_task().then(resume),
				defer: true
			},
			start: (s, place) => s.start(place),
			stale: (s) => s.leave()
		});
	}

	critical_done(): boolean {
		return this.gate.$kind === 'settled';
	}

	on_first_input(): void {
		const kind = this.gate.$kind;
		if (kind === 'fresh') this.gate.$go('touched');
		else if (kind === 'waiting') this.settle_critical('input');
	}

	settle_critical(outcome: CriticalOutcome): void {
		const s = this.gate.now;
		if (s.kind === 'settled') return;
		const report: CriticalReport =
			s.kind === 'waiting'
				? { outcome, resources: s.resources, waited_ms: Math.round(now() - s.t0) }
				: { outcome, resources: 0, waited_ms: 0 };
		this.gate.$go('settled', { report });
		if (DEVTOOLS) dt_emit({ domain: 'runtime', name: 'load.critical', ...report });
		if (criticalSettled)
			criticalSettled({
				outcome: report.outcome,
				resources: report.resources,
				waitedMs: report.waited_ms
			});
		this.line.recheck();
	}

	#until_critical(): Promise<void> {
		return after_document_painted().then(async () => {
			const gate = this.gate;
			const s = gate.now;
			if (s.kind === 'settled') return;
			const waiting =
				s.kind === 'touched' || document.visibilityState === 'hidden' ? [] : pending_critical();
			if (!waiting.length) return this.settle_critical('none');
			gate.$go('waiting', { t0: now(), resources: waiting.length });
			const wait = gate.visit();
			wait.later(() => this.settle_critical('cap'), CRITICAL_CAP_MS);
			let left = waiting.length;
			const one = () => {
				if (--left === 0) this.settle_critical('arrived');
			};
			for (const el of waiting) {
				wait.listen(el, 'load', one, { once: true });
				wait.listen(el, 'error', one, { once: true });
			}
			$await(gate.$wait('settled'));
		});
	}

	reset(): void {
		this.#owner.close();
		this.#hearing = undefined;
		this.#owner = rootLife();
		this.line = this.#open_line();
		this.critical.drop(() => true);
		this.gate.stop();
		this.gate = $machine.$run(gate_definition);
	}
}

const scheduler = new LoadScheduler();

class HeldSlots {
	holds: (label: string | undefined) => boolean = () => false;
	pick: string | undefined = undefined;
	readonly waiting = new Set<LoadSlot>();
	readonly out = new Map<string | undefined, number>();
}
const SH = /* @__PURE__ */ new HeldSlots();

/** Rules builds: from now on the downloads line starts none of the slots that follow an element (a
 *  region's wake) whose label `holds` (all others as ever, an island's warm too) but the one
 *  `give_slot` names; or, given `null`, it starts them as ever. */
export const hold_slots: (holds: ((label: string | undefined) => boolean) | null) => void = $rules(
	function hold_slots(holds: ((label: string | undefined) => boolean) | null): void {
		SH.holds = holds ?? (() => false);
		SH.pick = undefined;
		scheduler.line.recheck();
	}
);

/** Rules builds, the line held: it starts the slot labelled `label` next, in a task of its own, as
 *  it starts any slot. */
export const give_slot: (label: string) => void = $rules(function give_slot(label: string): void {
	SH.pick = label;
	scheduler.line.recheck();
});

/** Rules builds: how many slots labelled `label` that follow an element (a region's wake) wait in
 *  the line, and how many hold a place their holder has not given back. */
export function slots_of(label: string): { waiting: number; out: number } {
	let waiting = 0;
	for (const s of SH.waiting) if (s.label === label) waiting++;
	return { waiting, out: SH.out.get(label) ?? 0 };
}

function lent(slot: LoadSlot, place: Place): () => void {
	if (!SH.waiting.delete(slot)) return () => place.release();
	if (SH.pick === slot.label) SH.pick = undefined;
	SH.out.set(slot.label, (SH.out.get(slot.label) ?? 0) + 1);
	return () => {
		const out = (SH.out.get(slot.label) ?? 1) - 1;
		if (out > 0) SH.out.set(slot.label, out);
		else SH.out.delete(slot.label);
		place.release();
	};
}

/**
 * Starts the scheduler's hearing: the loader record, and the visitor's first click or key (it ends
 * whichever critical wait is up). The boot calls it; importing this module wires nothing. Once.
 */
export function start_load_scheduler(): void {
	scheduler.start();
}

/** The critical wait's outcome once it settled (the profiler's beacon reads it), else `null`. */
export function critical_outcome(): CriticalReport | null {
	const s = scheduler.gate.now;
	return s.kind === 'settled' ? s.report : null;
}

export function pending_critical(): Element[] {
	const out: Element[] = [];
	for (const img of document.querySelectorAll<HTMLImageElement>('img[fetchpriority]')) {
		if (!attribute_is(img, 'fetchpriority', 'high') || img.loading === 'lazy' || img.complete)
			continue;
		out.push(img);
	}
	for (const link of document.querySelectorAll<HTMLLinkElement>(
		'link[rel~="preload"][fetchpriority]'
	)) {
		if (!attribute_is(link, 'fetchpriority', 'high')) continue;
		if (link.media && !matchMedia(link.media).matches) continue;
		const urls = preload_urls(link);
		if (!urls.length) continue;
		if (urls.some(downloaded)) continue;
		out.push(link);
	}
	return out;
}

/** The URLs a preload link may fetch: each `imagesrcset` candidate's (the browser picks one), and its `href`. */
export function preload_urls(link: HTMLLinkElement): string[] {
	const out: string[] = [];
	if (link.href) out.push(link.href);
	const set = link.getAttribute('imagesrcset');
	if (!set) return out;
	for (const { url } of srcset_candidates(set)) {
		try {
			const href = new URL(url, document.baseURI).href;
			if (!out.includes(href)) out.push(href);
			// oxlint-disable-next-line ogygia/no-silent-failures -- not a URL: the candidate is skipped
		} catch {}
	}
	return out;
}

/**
 * Resolves once the document is parsed and painted AND its author-marked critical resources have
 * arrived (or failed) — or at the visitor's first click or key, or {@link CRITICAL_CAP_MS} into the
 * wait. A page with no marked resource resolves right after the paint. Once resolved it stays so.
 */
export function critical_settled(): Promise<void | Stale> {
	return scheduler.critical.get();
}

/**
 * A queued download: asking for one queues it. `ready` resolves with a `release` to call when the
 * download is done (settled, success or not). `cls` may be a getter, re-read whenever the queue
 * drains; when it follows an element's place on screen, `el` names it: while the slot is queued the
 * element is watched (./viewport.ts, the one tracker), and its moving on or off screen drains the
 * queue. A slot that serves a shared download is given its `flight`: it is at least at the class of
 * the flight's priority, and a raise of the flight drains it at the new class.
 *
 * `ready` resolves in a task of its own, one slot per task, never the task that asked: a holder's
 * start-up runs promise steps after it, where the line cannot time it, so two in one task, or one
 * in the task that started a page's wakes, can make a long task.
 */
export class LoadSlot {
	readonly kind: LoadKind;
	readonly label: string | undefined;
	/** `holes`: a hole's answer, one of {@link HOLE_WINDOW} in flight. */
	readonly window: 'holes' | undefined;
	readonly queued_at: number = now();
	readonly ready: Promise<() => void>;
	/** Still in the queue: a drain takes it out when it starts. */
	queued = true;
	#read: () => LoadClass;
	#flight: InFlight | null;
	#resolve!: (release: () => void) => void;
	/** Stops watching its element (on start, or a test's reset). */
	unwatch: () => void = noop;

	constructor(o: {
		kind: LoadKind;
		cls: LoadClass | (() => LoadClass);
		label?: string;
		el?: Element;
		flight?: InFlight;
		window?: 'holes';
	}) {
		this.kind = o.kind;
		this.label = o.label;
		this.window = o.window;
		this.#read = typeof o.cls === 'function' ? o.cls : () => o.cls as LoadClass;
		this.#flight = o.flight ?? null;
		this.ready = new Promise<() => void>((r) => (this.#resolve = r));
		const line = scheduler.line;
		if (o.el) this.unwatch = watch_viewport(o.el, '0px', () => line.recheck());
		this.#flight?.onRaise(() => {
			if (this.queued) line.recheck();
		});
		if (!scheduler.critical_done() && waits_for_critical(this.kind, this.cls()))
			// oxlint-disable-next-line ogygia/no-silent-failures -- the critical wait only waits on timers and resources' events; it never rejects
			void critical_settled();
		if (RULES && o.el) SH.waiting.add(this);
		line.push(this);
	}

	/** Its class now: the getter's, or its flight's when that is more urgent. */
	cls(): LoadClass {
		const c = this.#read();
		const flight = this.#flight;
		return flight !== null && flight.priority > PRIORITY[c] ? class_at(flight.priority) : c;
	}

	/** Out of the queue: the holder's `ready` resolves with its place's release. */
	start(place: Place): void {
		this.queued = false;
		this.unwatch();
		const cls = this.cls();
		if (DEVTOOLS)
			dt_emit({
				domain: 'runtime',
				name: 'load.started',
				class: cls,
				kind: this.kind,
				label: this.label,
				waited_ms: Math.round(now() - this.queued_at)
			});
		if (loadStarted)
			loadStarted({
				class: cls,
				kind: this.kind,
				...(this.label !== undefined ? { label: this.label } : {}),
				waitedMs: Math.round(now() - this.queued_at)
			});
		this.#resolve(RULES ? lent(this, place) : () => place.release());
	}

	/** Out of the queue without a start (a fresh document): it stops watching, and never starts. */
	leave(): void {
		this.queued = false;
		this.unwatch();
		if (RULES) SH.waiting.delete(this);
	}
}

function noop(): void {}

const now = clock.mono;

/** Test seam: a fresh document. */
export function reset_load_scheduler(): void {
	scheduler.reset();
}
