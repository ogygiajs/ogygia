import { afterEach, describe, expect, test, vi } from 'vitest';
import { fc } from '@ogygia/config/sim';
import { observe } from '@ogygia/machine';
import { it_with_history_unthrottled } from './_browsers.ts';
import { SpaRouter, type HistoryEntry } from '../../src/runtime/router.ts';

const home = location.href;
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	history.replaceState(null, '', home);
});

type Entry = { state: unknown; url: string; key: string };
type Step = { by: number | string; who: 'router' | 'visitor'; info?: unknown };
const to = (path: string) => new URL(path, home).href;
const id = () => (history.state as { ogygia?: unknown } | null)?.ogygia;

/**
 * One document's session history, as a browser keeps it: the router's own step and the visitor's
 * Back and Forward wait in one line, in the order they were asked for, and each runs from wherever
 * the browser is when its turn comes. A step past either end, or to an entry the browser no longer
 * has or is already on, goes nowhere and fires nothing; a step that lands fires a `navigate`
 * event that carries the step's `info`, then the router's `popstate`. A guard on the router cancels every Back and Forward it is asked about. Each entry has
 * its own Navigation API key, as a browser gives it, and the router's step goes to an entry by its
 * key (`navigation.traverseTo`); `keyless`: a browser with no Navigation API, where the router's
 * step is a move (`history.go`).
 */
function session(r: SpaRouter, keyless = false) {
	const entries: Entry[] = [{ state: history.state, url: location.href, key: 'k0' }];
	let pos = 0;
	let keys = 0;
	const line: Step[] = [];
	const seen = { asked: 0, popstates: 0, router_steps: 0, visitor_moves: 0 };
	const save = () =>
		(entries[pos] = {
			...entries[pos],
			state: history.state,
			url: location.href
		});
	/** A new entry after the one the browser is on, with its own key as it is made. */
	const add = (write: () => void) => {
		save();
		entries.splice(pos + 1);
		entries.push({ state: null, url: '', key: `k${++keys}` });
		pos++;
		write();
		save();
	};
	if (keyless) vi.stubGlobal('navigation', undefined);
	else {
		vi.spyOn(navigation, 'currentEntry', 'get').mockImplementation(
			() => ({ key: entries[pos].key }) as NavigationHistoryEntry
		);
		vi.spyOn(navigation, 'entries').mockImplementation(() =>
			entries.map((e) => ({ key: e.key }) as NavigationHistoryEntry)
		);
		vi.spyOn(navigation, 'traverseTo').mockImplementation((key, options) => {
			seen.router_steps++;
			line.push({ by: key, who: 'router', info: options?.info });
			const never = new Promise<NavigationHistoryEntry>(() => {});
			return { committed: never, finished: never };
		});
	}
	vi.spyOn(history, 'go').mockImplementation((by = 0) => {
		seen.router_steps++;
		line.push({ by, who: 'router' });
	});
	r.beforeNavigate((nav) => {
		if (nav.type !== 'popstate') return;
		seen.asked++;
		nav.cancel();
	});
	return {
		seen,
		/** The app's own new entry after the one the browser is on. */
		app_push(path: string) {
			add(() => history.pushState(null, '', to(path)));
		},
		/** The router's new entry after the one the browser is on, which it names first. */
		router_push(path: string) {
			void r.history.current;
			add(() => r.history.commit(new URL(to(path)), 'push'));
		},
		/** The entry the browser is on, written in place (the app's own `replaceState`). */
		save,
		/** The app's own `replaceState` on the entry the browser is on: its state, at `path`. */
		rewrite(path: string) {
			history.replaceState({ app: 'own' }, '', to(path));
			save();
		},
		/** A Back or Forward of `by` the guard let through, onto `entry`. */
		allow(by: number, entry: HistoryEntry) {
			save();
			pos += by;
			history.replaceState(entries[pos].state, '', entries[pos].url);
			r.history.arrive(entry);
			r.history.commit(new URL(entries[pos].url), 'pop', entry);
			save();
		},
		press(by: number) {
			line.push({ by, who: 'visitor' });
		},
		tick() {
			const step = line.shift();
			if (step === undefined) return;
			const to =
				typeof step.by === 'number' ? pos + step.by : entries.findIndex((e) => e.key === step.by);
			if (to < 0 || to >= entries.length || to === pos) return;
			save();
			pos = to;
			history.replaceState(entries[pos].state, '', entries[pos].url);
			seen.popstates++;
			if (step.who === 'visitor') seen.visitor_moves++;
			r.history.saw({ navigationType: 'traverse', info: step.info } as NavigateEvent);
			r.on_pop();
			save();
		},
		/** Runs the line out: false when it is still not empty after `max` steps (a loop). */
		drain(max = 20): boolean {
			for (let n = 0; n < max && line.length > 0; n++) this.tick();
			return line.length === 0;
		}
	};
}

function router_on(path: string): SpaRouter {
	history.replaceState(null, '', new URL(path, home).href);
	const r = new SpaRouter();
	r.history.start();
	return r;
}

describe('a guard that cancels Back or Forward (#2807)', () => {
	test('a cancelled Back steps back once onto the page’s entry the app wrote its own state on, and never loops', () => {
		const r = router_on('/hg/a');
		const b = session(r);
		b.router_push('/hg/b');
		history.replaceState({ app: 'own' }, '', to('/hg/b?from=mail'));
		b.save();
		b.press(-1);
		expect(b.drain()).toBe(true);
		expect(b.seen.asked).toBe(1);
		expect(b.seen.popstates).toBe(2);
		expect(location.href).toBe(to('/hg/b?from=mail'));
		expect(id()).toBe(r.history.current.id);
	});

	test('a cancelled Back onto an entry the app pushed itself steps back to the page, once', () => {
		const r = router_on('/hg/a');
		const b = session(r);
		b.app_push('/hg/p');
		b.router_push('/hg/b');
		b.press(-1);
		expect(b.drain()).toBe(true);
		expect(b.seen.asked).toBe(1);
		expect(b.seen.router_steps).toBe(1);
		expect(location.href).toBe(to('/hg/b'));
		expect(id()).toBe(r.history.current.id);
	});

	test('a cancelled Back onto an entry from before the router steps back to the page’s entry by its key, once', () => {
		history.replaceState(null, '', to('/hg/before'));
		const r = new SpaRouter();
		const b = session(r);
		b.app_push('/hg/a');
		r.history.start();
		b.save();
		b.press(-1);
		expect(b.drain()).toBe(true);
		expect(b.seen.asked).toBe(1);
		expect(b.seen.router_steps).toBe(1);
		expect(location.href).toBe(to('/hg/a'));
	});

	test('with no Navigation API, a cancelled Back onto an entry from before the router has no place to step back from: the address stays, and nothing steps', () => {
		history.replaceState(null, '', to('/hg/before'));
		const r = new SpaRouter();
		const b = session(r, true);
		b.app_push('/hg/a');
		r.history.start();
		b.save();
		b.press(-1);
		expect(b.drain()).toBe(true);
		expect(b.seen.asked).toBe(1);
		expect(b.seen.router_steps).toBe(0);
		expect(location.href).toBe(to('/hg/before'));
	});

	for (const read of [false, true])
		test(`the app writes over the page’s own entry${read ? ', and the router reads it each time' : ''}: every cancelled Back and Forward steps back to it`, () => {
			const r = router_on('/hg/a');
			const b = session(r);
			b.router_push('/hg/b');
			const page = r.history.current;
			b.router_push('/hg/c');
			b.allow(-1, page);
			b.rewrite('/hg/b?from=mail');
			for (const by of [-1, -1, 1, 1, -1]) {
				if (read) void r.history.current;
				b.press(by);
				expect(b.drain()).toBe(true);
				expect(location.href).toBe(to('/hg/b?from=mail'));
			}
			expect(b.seen.asked).toBe(5);
			expect(b.seen.router_steps).toBe(5);
			expect(r.history.current).toBe(page);
			expect(id()).toBe(page.id);
		});

	it_with_history_unthrottled(
		'with no Navigation API, Backs and Forwards over entries from before the router take every step of the history place, and the page’s entry is never one of those',
		() => {
			const steps = new Set<string>();
			const stop = observe((name, from, next) => {
				if (name === 'history place' && next) steps.add(`${from.kind} -> ${next.kind}`);
			});
			history.replaceState(null, '', to('/hg/before'));
			const r = new SpaRouter();
			const b = session(r, true);
			b.app_push('/hg/x');
			b.app_push('/hg/a');
			r.history.start();
			b.router_push('/hg/b');
			b.router_push('/hg/c');
			const page = r.history.current;
			const walk = (by: number[], at: string) => {
				for (const n of by) b.press(n);
				expect(b.drain()).toBe(true);
				expect(location.href).toBe(to(at));
			};
			walk([-1, -1], '/hg/c');
			walk([-3], '/hg/x');
			walk([-1], '/hg/before');
			walk([2], '/hg/c');
			walk([-3, 3], '/hg/c');
			stop();
			expect(r.history.current).toBe(page);
			expect(id()).toBe(page.id);
			expect([...steps].sort()).toEqual(
				[
					'none -> on',
					'on -> on',
					'on -> off',
					'on -> returning',
					'off -> on',
					'off -> off',
					'off -> returning',
					'returning -> on',
					'returning -> returning'
				].sort()
			);
		}
	);

	for (const order of ['both Backs before the router’s step', 'the router’s step between them']) {
		test(`two quick Backs, ${order}: the guard is asked once a Back, and the address ends on the page`, () => {
			const r = router_on('/hg/a');
			const b = session(r);
			b.router_push('/hg/b');
			b.router_push('/hg/c');
			const page = r.history.current;
			b.press(-1);
			if (order !== 'both Backs before the router’s step') b.tick();
			b.press(-1);
			expect(b.drain()).toBe(true);
			expect(b.seen.asked).toBe(2);
			expect(b.seen.visitor_moves).toBe(2);
			expect(location.href).toBe(to('/hg/c'));
			expect(id()).toBe(page.id);
			expect(r.history.current).toBe(page);
		});
	}
});

describe('the history model under a guard that cancels, simulated', () => {
	it_with_history_unthrottled(
		'any Backs and Forwards a guard cancels, with the app writing over entries and the router reading its place between, end on the page, ask the guard at most once a step, and leave no step running',
		() => {
			type Act = { press: number } | { tick: true } | { rewrite: true } | { read: true };
			fc.assert(
				fc.property(
					fc.integer({ min: 1, max: 4 }),
					fc.array(
						fc.oneof(
							fc.record({ press: fc.constantFrom(-2, -1, 1, 2) }),
							fc.record({ tick: fc.constant(true as const) }),
							fc.record({ rewrite: fc.constant(true as const) }),
							fc.record({ read: fc.constant(true as const) })
						) as fc.Arbitrary<Act>,
						{ maxLength: 10 }
					),
					(pushes, acts) => {
						vi.restoreAllMocks();
						const r = router_on('/hg/0');
						const b = session(r);
						for (let n = 1; n <= pushes; n++) b.router_push(`/hg/${n}`);
						const page = r.history.current;
						let n = 0;
						for (const act of acts) {
							if ('press' in act) b.press(act.press);
							else if ('rewrite' in act) b.rewrite(`${new URL(location.href).pathname}?w=${++n}`);
							else if ('read' in act) void r.history.current;
							else b.tick();
						}
						if (!b.drain(100)) throw new Error('the steps never ran out (a loop)');
						void r.history.current;
						if (id() !== page.id)
							throw new Error(`the address bar is on ${String(id())}, the page on ${page.id}`);
						if (r.history.current !== page) throw new Error('the model left the page');
						if (b.seen.asked > b.seen.visitor_moves)
							throw new Error(
								`the guard was asked ${b.seen.asked} times for ${b.seen.visitor_moves} steps`
							);
					}
				),
				{ numRuns: 300, seed: 2807 }
			);
		}
	);
});
