import { afterEach, beforeEach, expect, inject, test, vi } from 'vitest';
import { observe } from '@ogygia/machine';
import { from_b64 } from './b64.ts';
import { hear_none, subscribe_realms } from '../_hooks.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { region_now } from '../../src/runtime/rules.ts';
import { rig_gate, rig_on_call } from './fixtures/rig-hooks.ts';

vi.mock(import('../../src/runtime/put-back.ts'), async (original) => ({
	...(await original()),
	put_back: () => {
		throw new Error('the put-back throws');
	}
}));

let errors: unknown[][] = [];
const realms = [{ name: 'test', client: { hooks: {} } }];

beforeEach(() => {
	document.body.innerHTML = '';
	errors = [];
	subscribe_realms(realms);
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args));
	vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void errors.push(args));
});
afterEach(() => {
	rig_on_call(null);
	vi.restoreAllMocks();
	hear_none();
	document.body.innerHTML = '';
});

/** The errors said with `code`'s link, each as the first line of every error it was said with. */
const said = (code: string): string[][] =>
	errors
		.filter((args) =>
			args.some((a) => a instanceof Error && a.message.includes(`/e/${code}?`))
		)
		.map((args) => args.map((a) => (a instanceof Error ? a.message.split('\n')[0]! : String(a))));

test('a region whose component throws as it hydrates, and whose server markup then cannot be put back, says the component’s own error and the put-back’s, each once', async () => {
	const name = 'put-back-throws';
	const entry = `/test/browser/fixtures/rig-entry.ts?${name}`;
	document.body.innerHTML = `<ogygia-region wake="interaction" entry="${entry}">${from_b64(inject('rig_render_b64'))}</ogygia-region>`;
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	rig_on_call((code) => {
		if (code === 'mount') throw new Error('the component throws');
		return undefined;
	});
	bootDev(realms);
	const wake: string[] = [];
	const stop = observe((_name, _from, to, machine) => {
		if (machine === region_now(el)?.runs[1] && to) wake.push(to.kind);
	});
	el.querySelector('[data-rig]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
	rig_gate(name).resolve();
	try {
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('failed');
		await new Promise((r) => setTimeout(r, 100));
	} finally {
		stop();
	}
	expect(
		said('island_hydrate_failed').map((lines) => lines.at(-1)),
		'the component’s own error, said once'
	).toEqual(['the component throws']);
	expect(
		said('region_put_back_failed').map((lines) => lines.at(-1)),
		'the put-back’s error, said once'
	).toEqual(['the put-back throws']);
});
