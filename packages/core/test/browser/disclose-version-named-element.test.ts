// `window.__ogygia` is a page datum like the others: a form named __ogygia is a property of the
// window too, and its control named v is the form's `v`.
import { afterEach, expect, test } from 'vitest';

const g = globalThis as Record<string, unknown>;
afterEach(() => {
	document.body.innerHTML = '';
	delete g.__ogygia;
	delete g.__OGYGIA_VERSION__;
});

test('the runtime discloses its version on window.__ogygia.v though the page has a form named __ogygia with a control named v', async () => {
	document.body.innerHTML = '<form name="__ogygia"><input name="v"></form>';
	expect(g.__ogygia).toBeInstanceOf(HTMLFormElement);
	g.__OGYGIA_VERSION__ = '0.0.0-test';
	const { disclose_version } = await import('../../src/runtime/disclose-version.ts');
	expect(() => disclose_version()).not.toThrow();
	const own = g.__ogygia as { v?: unknown };
	expect(own).not.toBeInstanceOf(HTMLFormElement);
	expect(own.v).toBeInstanceOf(Set);
	expect([...(own.v as Set<string>)]).toEqual(['0.0.0-test']);
});
