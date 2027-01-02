// THE ROUTER'S OWN STEP BACK IS NEVER JUDGED (#2885). A guard cancels the visitor's Backs and
// Forwards, and the visitor presses them quickly, so the browser has several in its line before the
// first popstate. The steps are the browser's own (`history.back()`, `history.forward()`, run as
// each engine queues them), so this holds what the formal rig (which orders the steps itself)
// cannot: how a real browser lines up the router's own step behind the visitor's.
import { afterEach, expect, test } from 'vitest';
import { observe, scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { back_on, click, end, in_bar, on_screen, path_of, start } from './_own-step.ts';

afterEach(end);

test("two quick Backs a guard cancels, the second onto an entry the app pushed before the page, ask the guard at most once a Back, and the browser ends on the page's entry", async () => {
	const { r, seen } = start();
	history.pushState({ app: 1 }, '', path_of('x'));
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	const returns = seen.returns;
	history.back();
	history.back();
	await back_on(r, seen, 'b', returns + 1);
	expect(seen.asked).toBeLessThanOrEqual(2);
});

test("a step of the router's the browser drops ends at its bound: the router stops waiting for it, and judges the next step as any other", async () => {
	const { r, seen } = start();
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	const dropped = scope();
	patch(dropped, navigation, 'traverseTo', () => () => {
		const never = new Promise<NavigationHistoryEntry>(() => {});
		return { committed: never, finished: never };
	});
	history.back();
	await expect.poll(() => `${seen.asked} ${seen.place}`).toBe('1 returning');
	await expect.poll(() => seen.place, { timeout: 6_000 }).toBe('off');
	expect(`${in_bar()} ${on_screen()} ${r.nav.$kind}`).toBe('a b idle');
	dropped.close();
	history.forward();
	await expect.poll(() => seen.place).toBe('on');
	expect(seen.asked).toBe(1);
	const returns = seen.returns;
	history.back();
	await back_on(r, seen, 'b', returns + 1);
	expect(seen.asked).toBe(2);
});

test("the visitor's Backs and Forwards while the router's step is out keep its first bound: the router stops waiting STEP_MS after the step went out, while the visitor still steps, not after the visitor's last step", async () => {
	const { r, seen } = start();
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	const dropped = scope();
	patch(dropped, navigation, 'traverseTo', () => () => {
		const never = new Promise<NavigationHistoryEntry>(() => {});
		return { committed: never, finished: never };
	});
	let off = -1;
	let steps = 0;
	dropped.defer(
		observe((_name, _from, next, machine) => {
			if (machine === seen.machine && next?.kind === 'off' && off < 0) off = steps;
		})
	);
	const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
	history.back();
	await expect.poll(() => `${seen.asked} ${seen.place}`).toBe('1 returning');
	for (const page of ['b', 'a', 'b', 'a', 'b', 'a']) {
		await wait(900);
		if (page === 'b') history.forward();
		else history.back();
		await expect.poll(() => in_bar()).toBe(page);
		steps++;
	}
	dropped.close();
	expect(off).toBeGreaterThanOrEqual(0);
	expect(off).toBeLessThan(steps);
});

test("a step of the router's the browser starts and then drops at once (its marked navigate, then a navigateerror and its promises rejected) is taken again, long before its bound: the guard is asked once, and the browser ends on the page's entry", async () => {
	const { r, seen } = start();
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	const dropping = scope();
	let dropped = 0;
	patch(dropping, navigation, 'traverseTo', (go) => (key, options) => {
		if (dropped++ > 0) return go.call(navigation, key, options);
		navigation.dispatchEvent(Object.assign(new Event('navigate'), { info: options?.info }));
		navigation.dispatchEvent(new Event('navigateerror'));
		const aborted = Promise.reject(new DOMException('Navigation aborted', 'AbortError'));
		return { committed: aborted, finished: aborted };
	});
	const returns = seen.returns;
	history.back();
	await expect.poll(() => `${dropped} ${seen.place}`, { timeout: 1_000 }).toBe('2 on');
	dropping.close();
	await back_on(r, seen, 'b', returns + 1);
	expect(seen.asked).toBe(1);
});

test("the router's step back, landing after a Forward onto the page's entry and a Back the guard lets through, is the router's own: the guard is asked once a visitor's step, and the browser ends on the page the visitor went to", async () => {
	const { r, seen } = start((asked) => asked === 1);
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	click(path_of('c'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('c idle');
	history.back();
	await back_on(r, seen, 'b', seen.returns);
	const held: Array<() => void> = [];
	const holding = scope();
	patch(holding, navigation, 'traverseTo', (go) => (key, options) => {
		const committed = Promise.withResolvers<NavigationHistoryEntry>();
		const finished = Promise.withResolvers<NavigationHistoryEntry>();
		held.push(() => {
			const step = go.call(navigation, key, options) as Required<NavigationResult>;
			step.committed.then(committed.resolve, committed.reject);
			step.finished.then(finished.resolve, finished.reject);
		});
		return { committed: committed.promise, finished: finished.promise };
	});
	const pops = seen.pops;
	const returns = seen.returns;
	history.back();
	await expect.poll(() => `${seen.pops - pops} ${seen.asked} ${held.length}`).toBe('1 2 1');
	history.forward();
	await expect.poll(() => seen.pops - pops).toBe(2);
	history.back();
	await expect.poll(() => `${seen.pops - pops} ${on_screen()} ${r.nav.$kind}`).toBe('3 a idle');
	holding.close();
	for (const step of held.splice(0)) step();
	await back_on(r, seen, 'a', returns + 1);
	expect(seen.asked).toBe(3);
});

test('a step back the browser refuses over and over is tried once more and then stops at its bound, and the next step works', async () => {
	const { r, seen } = start();
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	const refusing = scope();
	let calls = 0;
	patch(refusing, navigation, 'traverseTo', () => () => {
		calls++;
		const aborted = new Promise<NavigationHistoryEntry>((_ok, no) =>
			setTimeout(() => no(new DOMException('Navigation aborted', 'AbortError')), 10)
		);
		return { committed: aborted, finished: aborted };
	});
	history.back();
	await expect.poll(() => `${seen.asked} ${seen.place}`, { timeout: 1_000 }).toBe('1 off');
	expect(calls).toBe(2);
	expect(seen.bounds).toBe(1);
	expect(seen.asked).toBe(1);
	refusing.close();
	history.forward();
	await expect
		.poll(() => `${in_bar()} ${on_screen()} ${r.nav.$kind} ${seen.place}`)
		.toBe('b b idle on');
	expect(seen.asked).toBe(1);
});
