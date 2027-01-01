// An island's wake parses its server markup only to repair it, when the island was changed while it
// slept. An untouched island whose markup holds a `<noscript>` has nothing to parse, so it wakes
// without waiting for the noscript scan (#2523).
import { afterEach, expect, inject, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { noscript_ready } from '../../src/runtime/html-sink.ts';

const held = vi.hoisted(() => {
	let open = (): void => {};
	const gate = new Promise<void>((r) => (open = r));
	return { gate, open: () => open() };
});

vi.mock('../../src/runtime/noscript-text.ts', async (original) => {
	await held.gate;
	return original();
});

afterEach(() => {
	held.open();
	document.body.innerHTML = '';
});

test('an untouched island whose server markup holds a <noscript> wakes while the noscript scan is still loading', async () => {
	await Promise.all([
		import('/test/browser/fixtures/Counter.svelte'),
		import('../../src/runtime/hydrate-core.ts')
	]);
	document.body.innerHTML = from_b64(inject('counter_ssr_b64')).replace(
		'wake="load"',
		'wake="interaction"'
	);
	const region = document.querySelector('ogygia-region')!;
	region.insertAdjacentHTML('beforeend', '<noscript><b>n</b></noscript>');
	bootDev();
	try {
		await userEvent.click(region.querySelector('span')!);
		await expect.poll(() => region.hasAttribute('data-hydrated'), { timeout: 3_000 }).toBe(true);
	} finally {
		held.open();
		await noscript_ready('<noscript>');
	}
});
