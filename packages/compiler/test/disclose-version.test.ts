// The runtime discloses its version on `window.__ogygia.v`, as Svelte does on `window.__svelte.v`:
// a Set, so a page running more than one ogygia (a federated fragment's) lists each.
import { runInThisContext } from 'node:vm';
import { afterEach, expect, test, vi } from 'vitest';
import { dedent } from '@ogygia/core/contract';

type Own = { __ogygia?: { v?: Set<string> } };

const win = globalThis as Own;
afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
	delete win.__ogygia;
});

/** `page` with the realm's globals (`Set`) under its own data, as a browser window has them. */
function windowed<T extends object>(page: T): T {
	let p: object = page;
	while (Object.getPrototypeOf(p) !== Object.prototype) p = Object.getPrototypeOf(p) as object;
	Object.setPrototypeOf(p, globalThis);
	return page;
}

test('the version the plugin defined joins window.__ogygia.v', async () => {
	vi.stubGlobal('window', win);
	vi.stubGlobal('__OGYGIA_VERSION__', '0.12.4');
	const { disclose_version } = await import('../../core/src/runtime/disclose-version.ts');
	disclose_version();
	disclose_version();
	expect([...win.__ogygia!.v!]).toEqual(['0.12.4']);
});

test("another runtime's version joins the same Set", async () => {
	win.__ogygia = { v: new Set(['0.8.12']) };
	vi.stubGlobal('window', win);
	vi.stubGlobal('__OGYGIA_VERSION__', '0.12.4');
	const { disclose_version } = await import('../../core/src/runtime/disclose-version.ts');
	disclose_version();
	expect([...win.__ogygia!.v!]).toEqual(['0.8.12', '0.12.4']);
});

test('nothing is written without a defined version (a plain import of the module)', async () => {
	vi.stubGlobal('window', win);
	const { disclose_version } = await import('../../core/src/runtime/disclose-version.ts');
	disclose_version();
	expect(win.__ogygia).toBeUndefined();
});

test("a Kit page's app discloses the version on a window datum of its own, past a form named __ogygia with a control named v (inherited in a browser, own in happy-dom)", async () => {
	const { KIT_PATCHES } = await import('../src/kit-patches.ts');
	const { ogygia_version } = await import('@ogygia/core/contract');
	const line = KIT_PATCHES[0]
		.patch('', '/generated/client/app.js')!
		.split('\n')
		.filter((l) => l.includes('__ogygia'))
		.join('\n');
	const disclose_on = runInThisContext(dedent`
		(function (globalThis) {
			${line}
		})
	`) as (page: Own) => void;
	const disclose = (page: Own) => disclose_on(windowed(page));
	const form = () => ({ nodeType: 1, localName: 'form', v: { nodeType: 1, localName: 'input' } });
	for (const page of [Object.create({ __ogygia: form() }), { __ogygia: form() }] as Own[]) {
		disclose(page);
		expect(Object.prototype.hasOwnProperty.call(page, '__ogygia')).toBe(true);
		expect([...page.__ogygia!.v!]).toEqual([ogygia_version()]);
	}
	const shared: Own = { __ogygia: { v: new Set(['0.8.12']) } };
	disclose(shared);
	expect([...shared.__ogygia!.v!]).toEqual(['0.8.12', ogygia_version()]);
});

test("a Kit page's app writes its version to a Set of the window's own, never to one the window only inherits", async () => {
	const { KIT_PATCHES } = await import('../src/kit-patches.ts');
	const { ogygia_version } = await import('@ogygia/core/contract');
	const line = KIT_PATCHES[0]
		.patch('', '/generated/client/app.js')!
		.split('\n')
		.filter((l) => l.includes('__ogygia'))
		.join('\n');
	const disclose_on = runInThisContext(dedent`
		(function (globalThis) {
			${line}
		})
	`) as (page: Own) => void;
	const disclose = (page: Own) => disclose_on(windowed(page));
	const inherited = new Set(['0.8.12']);
	const page = Object.create({ __ogygia: { v: inherited } }) as Own;
	disclose(page);
	expect(Object.prototype.hasOwnProperty.call(page, '__ogygia')).toBe(true);
	expect([...page.__ogygia!.v!]).toEqual([ogygia_version()]);
	expect([...inherited]).toEqual(['0.8.12']);
});

test('the plugin reads the installed package version', async () => {
	const { ogygia_version } = await import('@ogygia/core/contract');
	const pkg = (await import('../../core/package.json', { with: { type: 'json' } })).default as {
		version: string;
	};
	expect(ogygia_version()).toBe(pkg.version);
});
