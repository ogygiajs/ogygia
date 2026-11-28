// KIT'S ENV OF A PRERENDERED PAGE (KIT-PUBLIC-ENV, #2212): its HTML is the build's and its dynamic
// public env the deployed server's, which the page asks for with the server's own mark. The runtime
// starts the load of Kit's `_app/env.js` before any app code of that page runs, and Kit's patched
// `$app/env/public` reads it from the reader that loaded it. The module's URL is the build's own,
// never the page's. The env is served once per document, so a test that must find none served comes
// first.
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { stringify } from 'devalue';
import { Downloads } from '@ogygia/tooling/vitest/downloads';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';
import { env_read, reader_of } from '../_stubs/boot.kit-env.ts';
import { app_code, hold_open_page, holding, page_env } from '../../src/runtime/kit-env-first.ts';
import { import_file } from '../../src/runtime/import-again.ts';
import { code_url_or_refuse } from '../../src/runtime/code-origins.ts';
import { KIT_ENV_SERVED_SELECTOR, kit_env_url } from '../../src/runtime/kit-env.ts';
import { KIT_ENV_SERVED_TYPE } from '../../src/kit-env-served.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';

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
const written = () => stringify({ build: FIXTURE_BUILD, env: { PUBLIC_REGION: 'written' } });

test("a page's markup asks for nothing: only the server's own mark holds a page's code and asks for the env", async () => {
	page(null);
	hold_open_page();
	expect(holding()).toBe(false);
	expect(reader_of(FIXTURE_BUILD).kit_env()).toEqual({});
	await expect.poll(() => said.mock.calls.flat().join(' ')).toContain('kit_env_missing');
	expect(env_requests()).toBe(0);
});

test("the boot's link hands the router the served env's door", async () => {
	const { L_PAGE_ENV } = await import('../../src/runtime/boot-link-index.ts');
	expect(link_boot()[L_PAGE_ENV]).toBe(page_env);
});

test('a page that carries its env is not held, and loads no env module', () => {
	page(MARK, written());
	hold_open_page();
	expect(holding()).toBe(false);
	expect(reader_of(FIXTURE_BUILD).kit_env()).toEqual({ PUBLIC_REGION: 'written' });
	expect(env_requests()).toBe(0);
});

test("a prerendered page's region reads Kit's env module as its own module first runs", async () => {
	page(MARK);
	hold_open_page();
	expect(holding()).toBe(true);
	expect((await load('served')).env).toEqual({ PUBLIC_REGION: 'deployed' });
	expect(holding()).toBe(false);
	expect(said.mock.calls.flat().join(' ')).not.toContain('kit_env_missing');
	expect(env_requests()).toBe(1);
});

test('a page whose build already read its env waits for nothing', () => {
	page(MARK);
	expect(env_read()).toBe('current');
	expect(page_env(document, true)).toBe(null);
});

test("the boot and the reader name the server's ask alike", () => {
	expect(KIT_ENV_SERVED_SELECTOR).toBe(`script[type="${KIT_ENV_SERVED_TYPE}"]`);
});

test("a page that carries its own env reads that, after a prerendered page's was served", async () => {
	const reader = reader_of(FIXTURE_BUILD);
	await reader.load_env();
	page(MARK, written());
	expect(reader.kit_env()).toEqual({ PUBLIC_REGION: 'written' });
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
