// @why Firefox, once it drops the Forward in this test, keeps its history index on the Forward's entry while the document stays on the Back's, so the steps after it go wrong in the same document, and the test has a document (a file) of its own (test: packages/core/test/browser/router-history-own-step-together.test.ts › a Back and a Forward together, a guard cancelling, from the page's own entry with an entry the app pushed after it, ask the guard at most once a step, and the browser ends on the page's entry)
import { afterEach, expect, test } from 'vitest';
import { ENGINE } from './_browsers.ts';
import { back_on, click, end, in_bar, on_screen, path_of, start } from './_own-step.ts';

afterEach(end);

test("a Back and a Forward together, a guard cancelling, from the page's own entry with an entry the app pushed after it, ask the guard at most once a step, and the browser ends on the page's entry", async () => {
	const { r, seen } = start();
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	history.pushState({ app: 1 }, '', path_of('y'));
	history.back();
	try {
		await expect.poll(() => seen.pops).toBe(1);
	} catch (cause) {
		throw new Error(
			`the browser never delivered the test's own Back (pops ${seen.pops}, history.length ${history.length}, navigation.currentEntry.index ${navigation.currentEntry?.index}, navigation.entries().length ${navigation.entries().length})`,
			{ cause }
		);
	}
	expect(seen.asked).toBe(0);
	const returns = seen.returns;
	history.back();
	history.forward();
	if (ENGINE === 'webkit') {
		// @why WebKit takes the Back and the Forward a page asks for in one task as one step of their sum, here none: nothing lands (test: packages/core/test/browser/router-history-own-step-together.test.ts › a Back and a Forward together, a guard cancelling, from the page's own entry with an entry the app pushed after it, ask the guard at most once a step, and the browser ends on the page's entry)
		await back_on(r, seen, 'b', returns);
		expect(`${seen.pops} ${seen.asked}`).toBe('1 0');
		return;
	}
	await expect.poll(() => seen.asked).toBe(1);
	await expect.poll(() => seen.place, { timeout: 6_000 }).toMatch(/^(on|off)$/);
	if (ENGINE === 'firefox' && seen.place === 'off') {
		// @why Firefox, given a Forward before its Back has landed, may drop the Forward and the router's `traverseTo` after it, whose promises then never settle (test: packages/core/test/browser/router-history-own-step.test.ts › a step of the router's the browser drops ends at its bound: the router stops waiting for it, and judges the next step as any other)
		expect(`${in_bar()} ${on_screen()} ${r.nav.$kind} ${seen.pops}`).toBe('a b idle 2');
		expect(`${seen.asked} ${seen.bounds}`).toBe('1 1');
		return;
	}
	await back_on(r, seen, 'b', returns + 1);
	expect(seen.asked).toBeLessThanOrEqual(2);
});
