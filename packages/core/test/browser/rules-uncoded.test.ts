// `rule_failure_uncoded` (runtime/rules.ts, #313): a STALE that escaped as a rejection, or an ogygia
// error with no code page, is broken; an ogygia error naming its code, or an error not ours, is not.
//
// Its own file: what it breaks stays broken for the document's life.
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { STALE } from '@ogygia/machine';
import { runDefinition } from '@ogygia/machine/testing';
import { bootDev } from '../../src/runtime/full.ts';

type Broken = Array<{ code: string; detail: string }>;
const rules = (): Broken =>
	(globalThis as unknown as { __ogygia_rules: () => Broken }).__ogygia_rules();
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

beforeAll(() => bootDev());
afterEach(() => vi.restoreAllMocks());

test('no failure without a code: a STALE rejection, an ogygia error with no code page', async () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	window.dispatchEvent(
		new PromiseRejectionEvent('unhandledrejection', {
			promise: Promise.resolve(),
			reason: new Error('[ogygia] https://ogygiajs.dev/e/goto_not_http')
		})
	);
	window.dispatchEvent(
		new PromiseRejectionEvent('unhandledrejection', {
			promise: Promise.resolve(),
			reason: new Error('not ours')
		})
	);
	expect(rules()).toEqual([]);
	window.dispatchEvent(
		new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason: STALE })
	);
	window.dispatchEvent(
		new PromiseRejectionEvent('unhandledrejection', {
			promise: Promise.resolve(),
			reason: new Error('[ogygia] something went wrong')
		})
	);
	expect(rules()).toEqual([
		{
			code: 'rule_failure_uncoded',
			detail:
				'a STALE escaped as a rejection; an ogygia error with no code: [ogygia] something went wrong'
		}
	]);
	// dev: a machine move asks for a check, and what is broken is said with its code, once
	const { createRun } = await import('@ogygia/machine');
	const m = createRun(
		runDefinition<{ a: {}; b: {} }>()({
			name: 'probe',
			initial: 'a',
			steps: { a: ['b'], b: [] }
		})
	);
	m.$go('b');
	await tick(10);
	const said = warn.mock.calls
		.map((c) => String(c[0]))
		.filter((s) => s.includes('rule_failure_uncoded'));
	expect(said).toHaveLength(1);
});
