// KIT'S ENV MODULE THAT NEVER ANSWERS, OR ANSWERS WITH NO ENV (KIT-PUBLIC-ENV, #2212): a prerendered
// page's code waits for it at most `ENV_WAIT_MS`, then runs, said once, with nothing waited for again.
// Its own file: the load is this frame's one, and it is held.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';

const answers = vi.hoisted(() => ({ load: (): Promise<unknown> => new Promise(() => {}) }));
vi.mock('../_stubs/kit-env-load.ts', () => ({ load_module: () => answers.load() }));
const { app_code, ENV_WAIT_MS, hold_open_page, holding, page_env } =
	await import('../../src/runtime/kit-env-first.ts');
const { reader_of } = await import('../_stubs/boot.kit-env.ts');

const MARK = 'c'.repeat(24);
let asks = 0;
beforeEach(() => {
	const page = document.createElement('template');
	page.innerHTML = `<script type="x" data-ogygia-runtime data-og-mark="${MARK}"></script><script type="application/ogygia-env-served" data-og-mark="${MARK}">${FIXTURE_BUILD}</script>`;
	document.head.prepend(...page.content.children);
});
afterEach(() => {
	for (const el of document.head.querySelectorAll(`[data-og-mark="${MARK}"]`)) el.remove();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

test("an env module that never answers holds its page's code until the deadline, then is said", async () => {
	vi.useFakeTimers();
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	answers.load = () => (asks++, new Promise(() => {}));
	hold_open_page();
	let ran = false;
	void app_code(async () => (ran = true));
	await vi.advanceTimersByTimeAsync(ENV_WAIT_MS - 1);
	expect([ran, holding(), said.mock.calls.length]).toEqual([false, true, 0]);
	await vi.advanceTimersByTimeAsync(1);
	expect([ran, holding()]).toEqual([true, false]);
	expect(said.mock.calls.flat().join(' ')).toContain('kit_env_missing');
	expect(await app_code(async () => 'at once')).toBe('at once');
	vi.useRealTimers();
	await expect.poll(() => asks).toBe(1);
	expect(await page_env(document, true)).toBe(false);
	expect(asks, 'a load on its way is joined, never started again').toBe(1);
});

test('an env module that exports no env is a failed load, never an env, and a later load of it still can', async () => {
	for (const wrong of [null, {}, { env: null }, { env: 'eu' }]) {
		const reader = reader_of(FIXTURE_BUILD, async () => wrong);
		await expect(reader.load_env()).rejects.toThrow('env.js exports no env');
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(reader.kit_env()).toEqual({});
	}
	const tries: string[] = [];
	const reader = reader_of(FIXTURE_BUILD, async (query) => {
		tries.push(query);
		return tries.length === 1 ? null : { env: { PUBLIC_REGION: 'deployed' } };
	});
	await expect(reader.load_env()).rejects.toThrow();
	await reader.load_env();
	await reader.load_env();
	expect(tries, 'a failed file is asked for under a URL the module map has not seen').toEqual([
		'',
		'?og-retry=1'
	]);
	expect(reader.env_read()).toBe('unread');
	expect(reader.kit_env()).toEqual({ PUBLIC_REGION: 'deployed' });
	expect(reader.env_read()).toBe('current');
});
