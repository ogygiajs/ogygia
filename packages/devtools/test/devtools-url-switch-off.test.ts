// Turning devtools off from the URL (`?og-devtools=off`) is the same off as `ogygia.devtools.off()`
// (#2304): the saved dock layout goes with the switch, so a dock left open does not come back the
// next time devtools is turned on.
import { afterEach, expect, test, vi } from 'vitest';

const LAYOUT_KEY = 'ogygia:devtools:layout:v4';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

function browser(href: string) {
	const stored = new Map<string, string>([[LAYOUT_KEY, JSON.stringify({ open: true })]]);
	const doc = { cookie: 'og_devtools=on', querySelector: () => null };
	vi.stubGlobal('__OGYGIA_DEVTOOLS__', true);
	vi.stubGlobal('__OGYGIA_DEVTOOLS_LAZY__', true);
	vi.stubGlobal('window', globalThis);
	vi.stubGlobal('document', doc);
	vi.stubGlobal('location', { href });
	vi.stubGlobal('history', { state: null, replaceState: () => {} });
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => stored.get(k) ?? null,
		setItem: (k: string, v: string) => void stored.set(k, v),
		removeItem: (k: string) => void stored.delete(k)
	});
	return { stored, doc };
}

test('?og-devtools=off in the URL drops the saved dock layout, as ogygia.devtools.off() does', async () => {
	const { stored } = browser('https://example.com/page?og-devtools=off');
	const { install_devtools_ui } = await import('../src/devtools/ui.ts');
	install_devtools_ui();
	expect(stored.has(LAYOUT_KEY)).toBe(false);
});

test('ogygia.devtools.off() drops the saved dock layout', async () => {
	const { stored, doc } = browser('https://example.com/page');
	doc.cookie = '';
	const { install_devtools_ui } = await import('../src/devtools/ui.ts');
	install_devtools_ui();
	(globalThis as { ogygia?: { devtools?: { off(): string } } }).ogygia!.devtools!.off();
	expect(stored.has(LAYOUT_KEY)).toBe(false);
});
