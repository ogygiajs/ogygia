// A HELD PAGE THAT IS LEFT (KIT-PUBLIC-ENV, #2212): the hold is the open page's, so it ends with its
// visit, though the env never comes; the document's one wait goes on, for the pages after it, and ends
// when it would have. Its own file: the wait is this frame's one.
import { afterEach, expect, test, vi } from 'vitest';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';

vi.mock('../_stubs/kit-env-load.ts', () => ({ load_module: () => new Promise(() => {}) }));
const { app_code, ENV_WAIT_MS, hold_open_page, holding, page_env } =
	await import('../../src/runtime/kit-env-first.ts');
const { runtime_session } = await import('../../src/runtime/session.ts');

const MARK = '5'.repeat(24);
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

test('a held page that is left holds nothing more: what waited runs at once, though the env never comes; the wait ends when it would have', async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.useFakeTimers();
	const page = document.createElement('template');
	page.innerHTML = `<script type="x" data-ogygia-runtime data-og-mark="${MARK}"></script><script type="application/ogygia-env-served" data-og-mark="${MARK}">${FIXTURE_BUILD}</script>`;
	const placed = [...page.content.children];
	document.head.prepend(...placed);
	const left = runtime_session.visit;
	hold_open_page();
	expect(holding()).toBe(true);
	let ran = false;
	const waited = app_code(async () => (ran = true));
	expect(ran).toBe(false);
	await vi.advanceTimersByTimeAsync(ENV_WAIT_MS / 2);
	left.scope.close();
	await waited;
	expect(holding()).toBe(false);
	expect(await app_code(async () => 'at once')).toBe('at once');
	runtime_session.reset();

	let next: unknown = 'waits';
	void Promise.resolve(page_env(document, true)).then((env) => (next = env));
	await vi.advanceTimersByTimeAsync(ENV_WAIT_MS / 2 - 1);
	expect(next).toBe('waits');
	await vi.advanceTimersByTimeAsync(1);
	expect(next).toBe(false);
	for (const el of placed) el.remove();
});
