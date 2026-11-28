// A DOCUMENT WHOSE CODE RAN KIT'S ENV MODULE EARLY (KIT-PUBLIC-ENV, #2212): another script ran it before
// env.js was in, so the document reads the build's values, and env.js came in time after all. A full
// load of another prerendered page would run that script first again: the router swaps it in, as on a
// page that asks for nothing. A page the server renders has newer values in it: that one is a full
// load. Its own file: what this frame's module read is this frame's.
import { afterEach, expect, test, vi } from 'vitest';
import { stringify } from 'devalue';
import { page_env } from '../../src/runtime/kit-env-first.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { env_read } from '../_stubs/boot.kit-env.ts';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';

const MARK = '8'.repeat(24);
const RUNTIME = `<script type="x" data-ogygia-runtime data-og-mark="${MARK}"></script>`;
const CHANNEL = `<script type="application/ogygia-env" data-og-mark="${MARK}">${stringify({ build: FIXTURE_BUILD, env: { PUBLIC_REGION: 'built' } })}</script>`;
const ASK = `<script type="application/ogygia-env-served" data-og-mark="${MARK}">${FIXTURE_BUILD}</script>`;
const parsed = (html: string) => new DOMParser().parseFromString(RUNTIME + html, 'text/html');
afterEach(() => {
	vi.restoreAllMocks();
});

test("a document that read the build's values before its env.js came in time swaps another prerendered page in, and leaves for one the server renders", async () => {
	init(link_boot());
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const page = document.createElement('template');
	page.innerHTML = RUNTIME + CHANNEL + ASK;
	const placed = [...page.content.children];
	document.head.prepend(...placed);
	const early = (await import('./fixtures/reads-kit-env.ts')) as { env: unknown };
	expect(early.env).toEqual({ PUBLIC_REGION: 'built' });
	expect(env_read()).toBe('built');
	expect(await page_env(document, true)).toBe(true);
	expect(page_env(parsed(CHANNEL + ASK), true)).toBe(null);
	expect(page_env(parsed(CHANNEL), true)).toBe(false);
	expect(page_env(parsed(''), true)).toBe(null);
	await expect.poll(() => said.mock.calls.flat().join(' ')).toContain('kit_env_missing');
	const of_env = said.mock.calls.filter((c) => c.join(' ').includes('kit_env_missing'));
	expect(of_env, 'said once').toHaveLength(1);
	for (const el of placed) el.remove();
});
