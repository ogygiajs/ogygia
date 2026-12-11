import { afterEach, describe, expect, test, vi } from 'vitest';
import { fc } from '@ogygia/config/sim';
import { it_with_history_unthrottled } from './_browsers.ts';
import { SpaRouter } from '../../src/runtime/router.ts';

const home = location.href;
afterEach(() => {
	vi.restoreAllMocks();
	history.replaceState(null, '', home);
});

type Entry = { state: unknown; url: string };
type Step = { by: number; who: 'router' | 'visitor' };
const to = (path: string) => new URL(path, home).href;
const id = () => (history.state as { ogygia?: unknown } | null)?.ogygia;

/**
 * One document's session history, as a browser keeps it: the router's `history.go` and the
 * visitor's Back and Forward wait in one line, in the order they were asked for, and each runs from
 * wherever the browser is when its turn comes. A step past either end goes nowhere and fires
 * nothing; a step that lands fires the router's `popstate`. A guard on the router cancels every Back
 * and Forward it is asked about.
 */
function session(r: SpaRouter) {
	const entries: Entry[] = [{ state: history.state, url: location.href }];
	let pos = 0;
	const line: Step[] = [];
	const seen = { asked: 0, popstates: 0, router_steps: 0, visitor_moves: 0 };
	const save = () => (entries[pos] = { state: history.state, url: location.href });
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
			save();
			history.pushState(null, '', to(path));
			entries.splice(pos + 1);
			entries.push({ state: history.state, url: location.href });
			pos++;
		},
		/** The router's new entry after the one the browser is on, which it names first. */
		router_push(path: string) {
			void r.history.current;
			save();
			r.history.commit(new URL(to(path)), 'push');
			entries.splice(pos + 1);
			entries.push({ state: history.state, url: location.href });
			pos++;
		},
		/** The entry the browser is on, written in place (the app's own `replaceState`). */
		save,
		press(by: number) {
			line.push({ by, who: 'visitor' });
		},
		tick() {
			const step = line.shift();
			if (step === undefined) return;
			const to = pos + step.by;
			if (to < 0 || to >= entries.length) return;
			save();
			pos = to;
			history.replaceState(entries[pos].state, '', entries[pos].url);
			seen.popstates++;
			if (step.who === 'visitor') seen.visitor_moves++;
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

	test('a cancelled Back onto an entry from before the router has no place to step back from: the address stays, and nothing steps', () => {
		history.replaceState(null, '', to('/hg/before'));
		const r = new SpaRouter();
		const b = session(r);
		b.app_push('/hg/a');
		r.history.start();
		b.save();
		b.press(-1);
		expect(b.drain()).toBe(true);
		expect(b.seen.asked).toBe(1);
		expect(b.seen.router_steps).toBe(0);
		expect(location.href).toBe(to('/hg/before'));
	});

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
		'any Backs and Forwards a guard cancels end on the page, ask the guard at most once a step, and leave no step running',
		() => {
			type Act = { press: number } | { tick: true };
			fc.assert(
				fc.property(
					fc.integer({ min: 1, max: 4 }),
					fc.array(
						fc.oneof(
							fc.record({ press: fc.constantFrom(-2, -1, 1, 2) }),
							fc.record({ tick: fc.constant(true as const) })
						) as fc.Arbitrary<Act>,
						{ maxLength: 10 }
					),
					(pushes, acts) => {
						vi.restoreAllMocks();
						const r = router_on('/hg/0');
						const b = session(r);
						for (let n = 1; n <= pushes; n++) b.router_push(`/hg/${n}`);
						const page = r.history.current;
						for (const act of acts) {
							if ('press' in act) b.press(act.press);
							else b.tick();
						}
						if (!b.drain(100)) throw new Error('the steps never ran out (a loop)');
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
