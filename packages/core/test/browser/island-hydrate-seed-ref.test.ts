import { afterEach, beforeEach, expect, inject, test } from 'vitest';
import { from_b64 } from './b64.ts';
import { page } from 'vitest/browser';
import { bootDev } from '../../src/runtime/full.ts';
import { mark_live_head } from './_response-mark.ts';
import { DOWNLOAD_WAIT_MS } from '@ogygia/tooling/vitest/downloads';

const unmark: Array<() => void> = [];
beforeEach(() => void unmark.push(mark_live_head()));
afterEach(() => {
	for (const undo of unmark.splice(0)) undo();
});

const HYDRATED = 'ogygia-region[data-hydrated]';

test('an island whose props are a seed REFERENCE hydrates with the referenced data', async () => {
	document.body.innerHTML = from_b64(inject('counter_seedref_ssr_b64'));
	expect(document.querySelector('script[data-ogygia-props]')!.textContent).toContain(
		'OgygiaSeedRef'
	);
	const ssr_button = document.querySelector('button');

	bootDev();

	await expect
		.poll(() => document.querySelector(HYDRATED) !== null, { timeout: DOWNLOAD_WAIT_MS })
		.toBe(true);
	await expect.element(page.getByTestId('count')).toHaveTextContent('3');
	expect(document.querySelector('button')).toBe(ssr_button);
	await page.getByRole('button', { name: 'add' }).click();
	await expect.element(page.getByTestId('count')).toHaveTextContent('4');
});
