// KIT'S ENV MODULE THAT NEVER ANSWERS, OR ANSWERS WITH NO ENV (KIT-PUBLIC-ENV, #2212): a prerendered
// page's code waits for it at most `kit_env_load`'s deadline, then runs, said once, with nothing
// waited for again. Its own file: the load is this frame's one, and it is held.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';

const answers = vi.hoisted(() => ({ load: (): Promise<unknown> => new Promise(() => {}) }));
vi.mock('../../src/runtime/import-again.ts', async (real) => ({
	...(await real<typeof import('../../src/runtime/import-again.ts')>()),
	import_file: () => answers.load()
}));
const { app_code, hold_open_page, holding, page_env } =
	await import('../../src/runtime/kit-env-first.ts');
const { kit_env_load } = await import('../../src/policies.ts');
const { kit_env_slot } = await import('../../src/kit-env-served.ts');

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
	await vi.advanceTimersByTimeAsync(kit_env_load.deadline - 1);
	expect([ran, holding(), said.mock.calls.length]).toEqual([false, true, 0]);
	await vi.advanceTimersByTimeAsync(1);
	expect([ran, holding()]).toEqual([true, false]);
	expect(said.mock.calls.flat().join(' ')).toContain('kit_env_missing');
	expect(await app_code(async () => 'at once')).toBe('at once');
	expect(asks).toBe(1);
});

test('an env module that exports no env is a failed load, never an env', async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	for (const wrong of [null, {}, { env: null }, { env: 'eu' }]) {
		answers.load = async () => wrong;
		expect(await page_env(document, true)).toBe(false);
	}
	expect(kit_env_slot(FIXTURE_BUILD).env).toBeUndefined();
	answers.load = async () => ({ env: { PUBLIC_REGION: 'deployed' } });
	expect(await page_env(document, true)).toBe(true);
});
