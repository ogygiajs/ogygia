// `rule_failure_uncoded` (runtime/rules.ts, #1475): a plain TypeError thrown in ogygia's own code
// has no code, so it is broken (its other side, the app's own TypeError, is
// rules-uncoded-own-code.test.ts).
//
// Its own file: what it breaks stays broken for the document's life.
import { beforeAll, expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { unknown_markers } from '../../src/wire-markup.ts';

type Broken = Array<{ code: string; detail: string }>;
const rules = (): Broken =>
	(globalThis as unknown as { __ogygia_rules: () => Broken }).__ogygia_rules();

const uncaught = (reason: unknown): void => {
	window.dispatchEvent(
		new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason })
	);
};

const thrown = (run: () => unknown): Error => {
	try {
		run();
	} catch (e) {
		return e as Error;
	}
	throw new Error('it did not throw');
};

beforeAll(() => bootDev());

test("a TypeError thrown in ogygia's own code, with no code, breaks rule_failure_uncoded", () => {
	const ours = thrown(() => unknown_markers(null as unknown as string[]));
	expect(ours).toBeInstanceOf(TypeError);
	uncaught(ours);
	expect(rules()).toEqual([
		{
			code: 'rule_failure_uncoded',
			detail: expect.stringMatching(/^a TypeError thrown in ogygia's code, with no code: /)
		}
	]);
});
