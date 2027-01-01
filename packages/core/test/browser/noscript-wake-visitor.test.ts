// An island changed while it slept waits for the noscript scan before its wake parses its server
// markup. A visitor who presses it during that wait has their replay in before the island is
// live, as one who came during its turn does (#260, #2523).
import { afterEach, expect, inject, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { noscript_ready } from '../../src/runtime/html-sink.ts';

const held = vi.hoisted(() => {
	const gate = () => {
		let open = (): void => {};
		const shut = new Promise<void>((r) => (open = r));
		return { shut, open: () => open() };
	};
	return { scan: gate(), replay: gate() };
});

vi.mock('../../src/runtime/noscript-text.ts', async (original) => {
	await held.scan.shut;
	return original();
});

vi.mock('../../src/runtime/interaction-replay.ts', async (original) => {
	await held.replay.shut;
	return original();
});

afterEach(() => {
	held.scan.open();
	held.replay.open();
	document.body.innerHTML = '';
});

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('a visitor who presses an island while its wake waits for the noscript scan has their press replayed before the island is live', async () => {
	await Promise.all([
		import('/test/browser/fixtures/Counter.svelte'),
		import('../../src/runtime/hydrate-core.ts')
	]);
	document.body.innerHTML = from_b64(inject('counter_ssr_b64'));
	const region = document.querySelector('ogygia-region')!;
	region.insertAdjacentHTML('beforeend', '<noscript><b>n</b></noscript>');
	try {
		bootDev();
		region.append(document.createTextNode(' '));
		await settle(300);
		expect(region.hasAttribute('data-hydrated')).toBe(false);
		const count = region.querySelector('[data-testid="count"]')!;
		const start = Number(count.textContent);
		await userEvent.click(region.querySelector('button')!);
		held.scan.open();
		await settle(300);
		expect(region.hasAttribute('data-hydrated')).toBe(false);
		held.replay.open();
		await expect.poll(() => region.hasAttribute('data-hydrated'), { timeout: 3_000 }).toBe(true);
		await expect
			.poll(() => region.querySelector('[data-testid="count"]')!.textContent)
			.toBe(String(start + 1));
	} finally {
		held.scan.open();
		held.replay.open();
		await noscript_ready('<noscript>');
	}
});
