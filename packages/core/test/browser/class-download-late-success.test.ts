// A page value's class whose load another region's props load mends while the page waits for the
// retry rule's verdict (runtime/wire-classes.ts, #2289). Its own file: it holds the rule's verdict
// back, which every test in a file would share.
import { expect, test, vi } from 'vitest';
import { wire_loaders } from '../_stubs/region.transportables.ts';

const gate = vi.hoisted(() => {
	let open = () => {};
	const opened = new Promise<void>((resolve) => (open = resolve));
	return { opened, open: () => open(), asked: 0 };
});
vi.mock('../../src/runtime/network.ts', async (original) => {
	const real = await original<typeof import('../../src/runtime/network.ts')>();
	return {
		...real,
		download_next: (...args: Parameters<typeof real.download_next>) => {
			gate.asked++;
			return gate.opened.then(() => real.download_next(...args));
		}
	};
});

const net = { failing: true, loaded: 0 };
wire_loaders['app/late'] = [
	async () => {
		net.loaded++;
		if (net.failing) throw new Error('app/late did not download');
	},
	null,
	import.meta.url
] as const;

const { page_values_ready, wire_classes_for } = await import('../../src/runtime/wire-classes.ts');
const { class_download_failure, class_given_up } = await import('../../src/class-downloads.ts');
const { runtime_session } = await import('../../src/runtime/session.ts');

function region(classes: string): Element {
	const host = document.createElement('div');
	const el = document.createElement('ogygia-region');
	const sidecar = document.createElement('script');
	sidecar.type = 'application/json';
	sidecar.setAttribute('data-ogygia-props', '');
	if (classes) sidecar.setAttribute('data-og-wire', classes);
	sidecar.textContent = '{}';
	host.append(el, sidecar);
	return el;
}

test('a page value’s class that another region’s props load mends while the page waits for its verdict is not given up, and nothing is said (#2289)', async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		const visit = runtime_session.next_visit();
		runtime_session.reset(visit);
		const provide = document.createElement('ogygia-provide');
		const payload = document.createElement('script');
		payload.type = 'application/json';
		payload.setAttribute('data-ogygia-provide', '');
		payload.textContent = '[{"v":["app/late#1"]}]';
		provide.append(payload);
		const inside = region('');
		provide.append(inside.parentElement!);
		const outside = region('app/late');
		document.body.append(provide, outside.parentElement!);

		const page = page_values_ready(inside)!;
		await vi.waitFor(() => expect(gate.asked, 'the page waits for the verdict').toBe(1));
		expect(class_download_failure('app/late'), 'its load failed').toBeDefined();

		net.failing = false;
		await wire_classes_for(outside);
		expect(class_download_failure('app/late'), 'the props load mended it').toBeUndefined();

		gate.open();
		await page;
		expect(class_given_up('app/late#1', visit.scope), 'not given up').toBe(false);
		expect(said, 'nothing said').not.toHaveBeenCalled();
	} finally {
		said.mockRestore();
		document.body.replaceChildren();
	}
});
