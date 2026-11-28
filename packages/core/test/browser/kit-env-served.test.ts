// KIT'S ENV OF A PRERENDERED PAGE (KIT-PUBLIC-ENV, #2212): its HTML is the build's and its dynamic
// public env the deployed server's, so the page carries no value, only the server's marked ask. The
// runtime loads Kit's `_app/env.js` before any app code of that page runs, and Kit's patched
// `$app/env/public` reads it from its build's slot. The module's URL is the build's own, never the
// page's. Each test reads its own copy of the island (its own query); the env is served once per
// document, so a test that must find none served comes first.
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { stringify } from 'devalue';
import { Downloads } from '@ogygia/tooling/vitest/downloads';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';
import {
	app_code,
	hold_open_page,
	holding,
	kit_env_url,
	page_env
} from '../../src/runtime/kit-env-first.ts';
import { import_file } from '../../src/runtime/import-again.ts';
import { code_url_or_refuse } from '../../src/runtime/code-origins.ts';
import { kit_env } from '../../src/runtime/kit-env.ts';
import { KIT_ENV_SLOTS, KIT_ENV_SERVED_TYPE, kit_env_slot } from '../../src/kit-env-served.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { runtime_session } from '../../src/runtime/session.ts';

const ISLAND = '/test/browser/fixtures/reads-kit-env.ts';
const MARK = 'd'.repeat(24);
const load = (copy: string) =>
	app_code(() =>
		import_file<{ env: Record<string, unknown> }>(code_url_or_refuse(`${ISLAND}?${copy}`))
	);

const placed: Element[] = [];
function script(type: string, mark: string | null, text: string): HTMLScriptElement {
	const el = document.createElement('script');
	el.type = type;
	if (mark !== null) el.setAttribute('data-og-mark', mark);
	el.textContent = text;
	placed.push(el);
	return el;
}
function page(mark: string | null, text?: string): void {
	const runtime = script('application/x-runtime-stand-in', MARK, '');
	runtime.setAttribute('data-ogygia-runtime', '');
	document.head.prepend(runtime);
	document.body.append(
		text === undefined
			? script('application/ogygia-env-served', mark, FIXTURE_BUILD)
			: script('application/ogygia-env', mark, text)
	);
}
const unread = () => {
	kit_env_slot(FIXTURE_BUILD).read = undefined;
	kit_env_slot(FIXTURE_BUILD).env = undefined;
};

let said: MockInstance<typeof console.warn>;
beforeEach(() => {
	said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	init(link_boot());
});
afterEach(() => {
	for (const el of placed.splice(0)) el.remove();
	vi.restoreAllMocks();
});

const downloads = new Downloads();
const env_requests = () => downloads.named('/kit-app/env.js').length;

test("a page's markup asks for nothing: only the server's own mark holds a page's code and asks for the env", async () => {
	page(null);
	hold_open_page();
	expect(holding()).toBe(false);
	expect((await load('markup')).env).toEqual({});
	await expect.poll(() => said.mock.calls.flat().join(' ')).toContain('kit_env_missing');
	expect(env_requests()).toBe(0);
	unread();
});

test("the boot's link hands the router the served env's door", async () => {
	const { L_PAGE_ENV } = await import('../../src/runtime/boot-link-index.ts');
	expect(link_boot()[L_PAGE_ENV]).toBe(page_env);
});

test('a page that carries its env is not held, and loads no env module', async () => {
	page(MARK, stringify({ build: FIXTURE_BUILD, env: { PUBLIC_REGION: 'written' } }));
	hold_open_page();
	expect(holding()).toBe(false);
	expect((await load('written')).env).toEqual({ PUBLIC_REGION: 'written' });
	expect(env_requests()).toBe(0);
	unread();
});

test('a held page that is left holds nothing more: what waited runs at once, though the env never comes', async () => {
	page(MARK);
	const left = runtime_session.visit;
	hold_open_page();
	expect(holding()).toBe(true);
	let ran = false;
	const waited = app_code(async () => (ran = true));
	expect(ran).toBe(false);
	left.scope.close();
	await waited;
	expect(holding()).toBe(false);
	runtime_session.reset();
});

test("a prerendered page's region reads Kit's env module as its own module first runs", async () => {
	page(MARK);
	unread();
	hold_open_page();
	expect((await load('served')).env).toEqual({ PUBLIC_REGION: 'deployed' });
	expect(holding()).toBe(false);
	expect(said.mock.calls.flat().join(' ')).not.toContain('kit_env_missing');
});

test('a page whose build already read its env waits for nothing', () => {
	page(MARK);
	kit_env_slot(FIXTURE_BUILD).env = undefined;
	kit_env_slot(FIXTURE_BUILD).read = true;
	expect(page_env(document, true)).toBe(null);
});

test('a page whose env module ran with no env needs another document, whatever the next page asks', () => {
	kit_env_slot(FIXTURE_BUILD).read = false;
	expect(page_env(document, true)).toBe(false);
	page(MARK);
	expect(page_env(document, true)).toBe(false);
	kit_env_slot(FIXTURE_BUILD).read = true;
});

test("the boot and the reader name the server's ask and the builds' slots alike", async () => {
	const { KIT_ENV_SERVED_SELECTOR, ENV_SLOTS } = await import('../../src/runtime/kit-env.ts');
	expect(KIT_ENV_SERVED_SELECTOR).toBe(`script[type="${KIT_ENV_SERVED_TYPE}"]`);
	expect(ENV_SLOTS).toBe(KIT_ENV_SLOTS);
});

test("a page that carries its own env reads that, after a prerendered page's was served", async () => {
	page(MARK, stringify({ build: FIXTURE_BUILD, env: { PUBLIC_REGION: 'written' } }));
	expect(kit_env(FIXTURE_BUILD)).toEqual({ PUBLIC_REGION: 'written' });
});

test("the env module's URL is the app's own, beside its assets, so a page moved to another folder finds it; with assets on another host, the app's base", () => {
	const at = { base: '/shop', app_dir: '_app', assets: '' };
	const page_origin = 'https://app.example.com';
	expect(
		kit_env_url(
			at,
			'https://app.example.com/moved/shop/_app/immutable/chunks/x.js?v=1',
			page_origin
		)
	).toBe('https://app.example.com/moved/shop/_app/env.js');
	expect(
		kit_env_url(
			{ ...at, assets: 'https://cdn.example.com/a' },
			'https://cdn.example.com/a/_app/immutable/chunks/x.js',
			page_origin
		)
	).toBe('https://app.example.com/shop/_app/env.js');
	expect(
		kit_env_url(at, 'https://elsewhere.example.com/_app/immutable/chunks/x.js', page_origin)
	).toBe('https://app.example.com/shop/_app/env.js');
});
