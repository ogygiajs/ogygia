// `rule_failure_uncoded` (runtime/rules.ts, #1475): a failure nobody caught is ogygia's when it was
// thrown in ogygia's own code, whatever its message. A plain TypeError out of the runtime has no
// code, so it is broken (rules-uncoded-own-code-thrown.test.ts: what it breaks stays broken for the
// document's life); the same error thrown by the app's code is the app's.
//
// Its own file: the rules are module state shared by a file's tests.
import { beforeAll, expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { own_code_of } from '../../src/runtime/rules.ts';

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

test("a TypeError the app's own code threw is the app's: no rule is broken", () => {
	uncaught(thrown(() => (null as unknown as { x: number }).x));
	uncaught(new TypeError('no stack at all'));
	expect(rules()).toEqual([]);
});

test("in a bundle no frame is ogygia's: a chunk can hold the app's client plugins beside the runtime", () => {
	expect(own_code_of('http://localhost:5173/@fs/w/packages/core/src/runtime/rules.ts?v=1a2b')).toBe(
		'http://localhost:5173/@fs/w/packages/core/src/'
	);
	expect(own_code_of('http://localhost:5173/node_modules/@ogygia/core/src/runtime/rules.ts')).toBe(
		'http://localhost:5173/node_modules/@ogygia/core/src/'
	);
	expect(own_code_of('https://example.com/_app/immutable/og-runtime.Ab12Cd.js')).toBeNull();
	expect(own_code_of('https://example.com/_app/immutable/chunks/Bx9q.js')).toBeNull();
});
