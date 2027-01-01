import { afterEach, beforeEach, expect, inject, test, vi } from 'vitest';
import { DOWNLOAD_WAIT_MS, Downloads, timeline_full } from '@ogygia/tooling/vitest/downloads';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';

const SLOW = '/test/browser/fixtures/slow-entry.ts';
const SLOW_FAIL = '/test/browser/fixtures/slow-fail-entry.ts';
const island = (entry: string) =>
	from_b64(inject('counter_ssr_b64')).replace(/entry="[^"]*"/, `entry="${entry}"`);

const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));
const downloads = new Downloads();

beforeEach(() => timeline_full());

afterEach(() => {
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

/** Out of the page past its task, then back where it was (in front of its props sidecar). */
async function out_and_back(el: Element, while_out?: () => void): Promise<void> {
	const spot = el.nextSibling;
	const parent = el.parentNode!;
	el.remove();
	await tick(10); // past its task: its visit is over
	while_out?.();
	parent.insertBefore(el, spot);
}

test('a region taken off the page while its island’s module loads, and put back, starts a new visit that mounts the island once', async () => {
	document.body.innerHTML = island(`${SLOW}?once`);
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	const ssr_button = el.querySelector('button')!;
	let hydrated = 0;
	el.addEventListener('ogygia:hydrated', () => hydrated++);
	bootDev();
	await downloads.loading('slow-entry.ts?import&once');
	await out_and_back(el);
	await expect
		.poll(() => el.hasAttribute('data-hydrated'), { timeout: DOWNLOAD_WAIT_MS })
		.toBe(true);
	await tick(300);
	expect(hydrated, 'one mount').toBe(1);
	expect(el.querySelector('button'), 'the server button, adopted once').toBe(ssr_button);
	el.querySelector('button')!.click();
	await tick(0);
	expect(el.querySelector('[data-testid="count"]')!.textContent, 'one handler').toBe('4');
});

test('an old run’s failure, landing while the region’s new visit wakes, leaves that visit alone (it hydrates once and is live) and is said once, under the old run’s own entry', async () => {
	// The old visit loads a module that fails as it loads (400 ms); the element comes back carrying
	// a module that loads (400 ms too), so the old failure lands while the new visit is waking.
	document.body.innerHTML = island(SLOW_FAIL);
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	const errors: string[] = [];
	vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
		errors.push(a.map((x) => String((x as Error)?.message ?? x)).join(' '));
	});
	let hydrated = 0;
	el.addEventListener('ogygia:hydrated', () => hydrated++);
	bootDev();
	await downloads.loading('slow-fail-entry.ts');
	await out_and_back(el, () => el.setAttribute('entry', `${SLOW}?fresh`));
	await expect
		.poll(() => el.hasAttribute('data-hydrated'), {
			timeout: DOWNLOAD_WAIT_MS,
			message: 'the new visit hydrated'
		})
		.toBe(true);
	await tick(300);
	expect(hydrated, 'one mount').toBe(1);
	el.querySelector('button')!.click();
	await tick(0);
	expect(el.querySelector('[data-testid="count"]')!.textContent, 'the island is live').toBe('4');
	expect(errors, 'the old run’s broken module said once, under its own entry').toEqual([
		expect.stringContaining(
			`https://ogygiajs.dev/e/island_hydrate_failed?${new URLSearchParams({ entry: SLOW_FAIL })}`
		)
	]);
});
