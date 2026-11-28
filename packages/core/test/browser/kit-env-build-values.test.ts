// CODE THAT READS A PRERENDERED PAGE'S ENV BEFORE env.js IS IN (KIT-PUBLIC-ENV, #2212): the runtime
// holds the imports it starts, and nothing holds the others (a plugin's own `import()`, another
// script's import of an app chunk). Kit's module runs once, so such a page carries the build's values
// too: code nobody can hold reads those, as it did before the page asked for the deployed ones, never
// `undefined`. Each test reads its own copy of the island (its own query); the served env is this
// frame's, so the test that has none comes first.
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { stringify } from 'devalue';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';
import { app_code, hold_open_page } from '../../src/runtime/kit-env-first.ts';
import { import_file } from '../../src/runtime/import-again.ts';
import { code_url_or_refuse } from '../../src/runtime/code-origins.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';

const MARK = '3'.repeat(24);
const ISLAND = '/test/browser/fixtures/reads-kit-env.ts';
const BUILT = { PUBLIC_REGION: 'built' };
type Reads = { env: Record<string, unknown> };
const placed: Element[] = [];
let said: MockInstance<typeof console.warn>;
beforeEach(() => {
	said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	init(link_boot());
	const html = document.createElement('template');
	html.innerHTML = `<script type="x" data-ogygia-runtime data-og-mark="${MARK}"></script><script type="application/ogygia-env" data-og-mark="${MARK}">${stringify({ build: FIXTURE_BUILD, env: BUILT })}</script><script type="application/ogygia-env-served" data-og-mark="${MARK}">${FIXTURE_BUILD}</script>`;
	placed.push(...html.content.children);
	document.head.prepend(...placed);
});
afterEach(() => {
	for (const el of placed.splice(0)) el.remove();
	vi.restoreAllMocks();
});

test("code nothing holds, that runs before env.js is in, reads the build's values, and it is said", async () => {
	const early = (await import(/* @vite-ignore */ `${ISLAND}?early`)) as Reads;
	expect(early.env).toEqual(BUILT);
	await expect.poll(() => said.mock.calls.flat().join(' ')).toContain('kit_env_missing');
	expect(said.mock.calls.flat().join(' ')).toContain('values it was built with');
});

test("the page's own code, held until env.js is in, reads the deployed server's values over the build's", async () => {
	hold_open_page();
	const held = await app_code(() => import_file<Reads>(code_url_or_refuse(`${ISLAND}?held`)));
	expect(held.env).toEqual({ PUBLIC_REGION: 'deployed' });
});
