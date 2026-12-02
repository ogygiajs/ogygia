import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DevtoolsEvent } from '@ogygia/core/contract';
import { Ogygia } from '../src/index.ts';

const EVENTS: DevtoolsEvent[] = [
	{
		domain: 'runtime',
		name: 'region.hydrate.failed',
		fp: 'abcdef0123456789',
		entry: 'src/lib/Counter.svelte',
		message: 'count is not defined',
		v: 1,
		seq: 1,
		t: 20,
		realm: 'client'
	}
];

/** A page driver whose `evaluate` runs the function here, against a fake page's globals. */
function page(devtools: boolean, button: { clicked: string[] } | null = null) {
	vi.stubGlobal('location', { href: 'http://app.test/cart' });
	vi.stubGlobal('window', {
		...(devtools ? { __ogygia_devtools: { trace: () => ({ events: EVENTS }) } } : {}),
		__og_restore_log: [
			{ kind: 'late', host: 'x-widget' },
			{ kind: 'restored', host: 'x-other' }
		],
		scrollTo: () => {}
	});
	vi.stubGlobal(
		'PointerEvent',
		class {
			type: string;
			constructor(type: string) {
				this.type = type;
			}
		}
	);
	vi.stubGlobal('document', {
		body: { scrollHeight: 0 },
		querySelector: (s: string) =>
			button && s === '#buy'
				? {
						dispatchEvent: (e: { type: string }) => button.clicked.push(e.type),
						click: () => button.clicked.push('click')
					}
				: null
	});
	return {
		evaluate: async (fn: (arg: unknown) => unknown, arg?: unknown) => fn(arg),
		wait: async () => {}
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('Ogygia#trace', () => {
	it("reads the page's events and restores into a story, and keeps the report", async () => {
		const o = new Ogygia(page(true), { timeout: 50 });
		const report = await o.trace({ scroll: false });
		expect(report).toMatchObject({
			kind: 'trace',
			events: EVENTS,
			restores: [{ type: 'late', host: 'x-widget', diff: null }],
			clicked: null
		});
		expect(report.story).toContain('http://app.test/cart');
		expect(report.story).toContain('HYDRATION FAILED: count is not defined');
		expect(report.story).toContain('- a host (<x-widget>) already had a shadow root');
		expect(o.reports.at(-1)).toBe(report);
	});

	it('clicks the selector the way a person does, and says whether it was found', async () => {
		const button = { clicked: [] as string[] };
		const o = new Ogygia(page(true, button), { timeout: 50 });
		expect((await o.trace({ scroll: false, click: '#buy' })).clicked).toBe(true);
		expect(button.clicked).toEqual(['pointerover', 'pointerdown', 'click']);
		expect((await o.trace({ scroll: false, click: '#gone' })).clicked).toBe(false);
	});

	it('walks the page down in 400px steps, pausing at each, then back to the top', async () => {
		const driver = page(true);
		const went: number[] = [];
		(window as unknown as { scrollTo: (x: number, y: number) => void }).scrollTo = (_x, y) =>
			went.push(y);
		(document as unknown as { body: { scrollHeight: number } }).body.scrollHeight = 900;
		const o = new Ogygia(driver, { timeout: 50 });
		await o.trace();
		expect(went).toEqual([0, 400, 800, 0]);
	});

	it('a page that grows as it scrolls (an endless feed) still ends the walk, and trace returns', async () => {
		const driver = page(true);
		let steps = 0;
		(window as unknown as { scrollTo: () => void }).scrollTo = () => steps++;
		let height = 0;
		Object.defineProperty(document.body, 'scrollHeight', { get: () => (height += 400) });
		const pause = globalThis.setTimeout;
		vi.stubGlobal('setTimeout', (fn: () => void) => pause(fn, 0));
		const o = new Ogygia(driver, { timeout: 50 });
		await o.trace();
		expect(steps).toBeLessThanOrEqual(101);
	}, 10_000);

	it("a restore the server transform broke, as the page's restore log records it, shows in the restore section with its difference", async () => {
		const driver = page(true);
		(window as unknown as { __og_restore_log: unknown[] }).__og_restore_log = [
			{ kind: 'mismatch', host: 'x-card', t: 5, diff: '<x-card og-h="1"> → <x-card>' },
			{ kind: 'sheet', host: 'x-other', t: 6, key: 'k' }
		];
		const report = await new Ogygia(driver, { timeout: 50 }).trace({ scroll: false });
		expect(report.restores).toEqual([
			{ type: 'mismatch', host: 'x-card', diff: '<x-card og-h="1"> → <x-card>' }
		]);
		expect(report.story).toContain('## ⚠️ Server transform (1)');
		expect(report.story).toContain(
			'- the transform broke hydration markup: <x-card og-h="1"> → <x-card>.'
		);
	});

	it('a page without devtools is refused with testing_devtools_absent', async () => {
		const o = new Ogygia(page(false), { timeout: 20 });
		await expect(o.trace()).rejects.toMatchObject({ code: 'testing_devtools_absent' });
	});
});
