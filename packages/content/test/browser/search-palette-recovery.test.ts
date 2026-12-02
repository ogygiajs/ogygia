// The palette with its real search client (#2283): the worker dies, the visitor types another term,
// and results show again from a new worker. The worker is a stand-in that answers the client's
// protocol; the palette and the client are the real ones.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SearchPalette from '../../src/site/components/SearchPalette.svelte';

class StandInWorker {
	static all: StandInWorker[] = [];
	onmessage: ((e: MessageEvent) => void) | null = null;
	onerror: ((e: ErrorEvent) => void) | null = null;
	constructor() {
		StandInWorker.all.push(this);
	}
	postMessage(m: { type: string; id?: number; q?: string }) {
		queueMicrotask(() => {
			if (m.type === 'load') this.onmessage?.({ data: { type: 'ready' } } as MessageEvent);
			else if (m.type === 'query')
				this.onmessage?.({
					data: {
						type: 'result',
						id: m.id,
						hits: [
							{
								href: `/${m.q}`,
								slug: m.q,
								title: `hit ${m.q}`,
								section: 'Docs',
								heading: '',
								excerpt: '',
								score: 1
							}
						]
					}
				} as MessageEvent);
		});
	}
	terminate() {}
	crash() {
		this.onerror?.({ message: 'worker died' } as ErrorEvent);
	}
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => {
	vi.unstubAllGlobals();
	StandInWorker.all = [];
	document.body.replaceChildren();
});

describe('the search palette after its worker crashes (#2283)', () => {
	it('shows results for the next term from a new worker', async () => {
		vi.stubGlobal('Worker', StandInWorker);
		const target = document.createElement('div');
		document.body.append(target);
		const app = mount(SearchPalette, { target, props: { mode: 'inline' } });
		flushSync();
		try {
			const input = target.querySelector<HTMLInputElement>('input')!;
			const type = async (text: string) => {
				input.value = text;
				input.dispatchEvent(new Event('input', { bubbles: true }));
				await sleep(300);
				flushSync();
			};
			await type('alpha');
			expect(target.querySelector('.og-search-hit')?.textContent).toContain('hit alpha');

			StandInWorker.all[0]!.crash();
			await type('beta');
			expect(StandInWorker.all).toHaveLength(2);
			expect(target.querySelector('.og-search-hit')?.textContent).toContain('hit beta');
			expect(target.querySelector('.og-search-error')).toBeNull();
		} finally {
			await unmount(app);
		}
	});
});
