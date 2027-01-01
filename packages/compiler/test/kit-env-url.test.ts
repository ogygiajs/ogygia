// KIT-PUBLIC-ENV: where the runtime loads an app's public env from. It is Kit's own `env.js`, at
// `<base>/<app dir>/env.js` (Kit's `get_public_env`), built from the app's config, never read off
// the page.
import { describe, expect, it } from 'vitest';
import { kit_env_path, kit_env_reader_module, kit_env_url_module } from '../src/kit-patches.ts';

/** What the module's `kit_env_url` answers. */
const answer = (code: string): unknown => {
	const body = /^export function kit_env_url\(\) \{ (.*) \}$/m.exec(code)?.[1];
	expect(body, code).toBeDefined();
	// oxlint-disable-next-line typescript/no-implied-eval -- the module's function text under test
	return (new Function(body!) as () => unknown)();
};

describe("where an app's public env is loaded from (KIT-PUBLIC-ENV)", () => {
	it("is Kit's env.js under the app's base and app dir", () => {
		expect(kit_env_path('', '_app')).toBe('/_app/env.js');
		expect(kit_env_path('/shop', '_shop')).toBe('/shop/_shop/env.js');
	});

	it('the server module answers it on Kit 2 and Kit 3, and null with no Kit', () => {
		expect(answer(kit_env_url_module(3, '/shop/_app/env.js'))).toBe('/shop/_app/env.js');
		expect(answer(kit_env_url_module(2, '/_app/env.js'))).toBe('/_app/env.js');
		expect(answer(kit_env_url_module(null, '/_app/env.js'))).toBe(null);
	});

	it("the browser reader hands on the runtime's reader and the same URL", () => {
		const code = kit_env_reader_module('/rt/kit-env.js', '/shop/_app/env.js');
		expect(code).toContain('export { kit_env } from "/rt/kit-env.js";');
		expect(code).toContain('export const kit_env_url = "/shop/_app/env.js";');
	});
});
