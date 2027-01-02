/**
 * The config surface: the root is the region system (`visible`, `presets`, `ttl`, `maxPageAge`)
 * beside the router and the plugins.
 *
 * Covers: unknown options (errors, never ignored), the region options' config-time
 * validation, and the router. Content presets and the loader macro's `preset` door live with the
 * content plugin (packages/content/test/config-surface.test.ts).
 */
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { dedent } from '@ogygia/core/contract';
import { ogygia } from '../src/vite/index.ts';
import { resolve_options } from '../src/vite/options.ts';
import { transformHost, wrapperVirtualId } from '../src/region/transform.ts';
import { HOST_CTX_DEFAULTS } from './_host-ctx.ts';

describe('an option ogygia() does not have fails the build, never silently does nothing', () => {
	it.each([
		'regions',
		'continuity',
		'regionTtl',
		'preload',
		'plugins',
		'freeze',
		'content',
		'devtools',
		'profiler',
		'ttll'
	])('`%s` is an unknown option, named with the keys there are', (key) => {
		expect(() => ogygia({ [key]: true } as never)).toThrow(
			new RegExp(`\`${key}\`[\\s\\S]*maxPageAge[\\s\\S]*e/option_unknown`)
		);
	});
	it('every option it has is accepted', () => {
		expect(() =>
			ogygia({
				visible: { margin: '200px' },
				presets: {},
				ttl: 600,
				maxPageAge: 0,
				router: true,
				importKeys: {},
				rateLimit: false,
				sessionCookie: false
			})
		).not.toThrow();
	});
	it('the retired `barrels` option is an unknown option, any value', () => {
		for (const barrels of [true, false, { keep: ['x'] }])
			expect(() => ogygia({ barrels } as never)).toThrow(
				/`barrels`[\s\S]*maxPageAge[\s\S]*e\/option_unknown/
			);
	});
});

describe('ttl — the capability lifetime', () => {
	it('is read from ttl and clamped to [60, 86400]', () => {
		const ttl = (v?: number) => resolve_options({ ttl: v }, 3600).region_ttl;
		expect(ttl()).toBe(3600);
		expect(ttl(600)).toBe(600);
		expect(ttl(5)).toBe(60);
		expect(ttl(10 * 86400)).toBe(86400);
	});
});

describe('maxPageAge — the oldest cached page whose holes still come back', () => {
	const renew = (maxPageAge?: number) => resolve_options({ maxPageAge }, 3600, 691200).renew_window;
	it('defaults to 8 days', () => {
		expect(renew()).toBe(691200);
	});
	it('takes the app’s own number (a CDN that keeps pages longer)', () => {
		expect(renew(30 * 24 * 3600)).toBe(2592000);
		expect(renew(0)).toBe(0);
	});
	it('is capped at the prerender capability life (10 years)', () => {
		expect(renew(1e12)).toBe(10 * 365 * 24 * 3600);
	});
	it('rejects anything but seconds ≥ 0', () => {
		for (const bad of [-1, Number.NaN, Infinity, '30d' as never])
			expect(() => resolve_options({ maxPageAge: bad }, 3600)).toThrow(/maxPageAge must be/);
	});
	it('never touches the hole URL life (ttl)', () => {
		expect(resolve_options({ maxPageAge: 30 * 24 * 3600 }, 3600).region_ttl).toBe(3600);
	});
	// (it reaches the server, and never the browser, through the region-ttl module: virtual-table.test.ts)
});

describe('presets — config-time validation', () => {
	it('accepts the full legal vocabulary', () => {
		expect(() =>
			ogygia({
				visible: { margin: '120px' },
				presets: {
					demo: { wake: 'visible', margin: '200px' },
					hole: { render: 'deferred', maxAge: '1h', onExpire: 'fetch' },
					player: { wake: 'load', keep: 'player' }
				}
			})
		).not.toThrow();
	});
	it("takes `fetch`, a deferred hole's timing (0.10.0 rejected it: no deferred preset could be written)", () => {
		expect(() =>
			ogygia({
				presets: {
					navmenu: { render: 'deferred', fetch: 'interaction', prefetch: 'idle' },
					regionPicker: { render: 'deferred', fetch: 'idle', maxAge: '1h' }
				}
			})
		).not.toThrow();
	});
	it('rejects an empty preset', () => {
		expect(() => ogygia({ presets: { nothing: {} } })).toThrow(/nothing is empty/);
	});
	it('rejects unknown keys (closed vocabulary)', () => {
		expect(() => ogygia({ presets: { bad: { wakee: 'load' } as never } })).toThrow(
			/unknown key `wakee`/
		);
	});
});

describe('router absorbs continuity', () => {
	it('router: false and router: { forms: false } both accepted; forms is not a top-level key', () => {
		expect(() => ogygia({ router: false })).not.toThrow();
		expect(() => ogygia({ router: { viewTransitions: false, forms: false } })).not.toThrow();
	});

	const router = (r: Parameters<typeof resolve_options>[0]) => {
		const c = resolve_options(r, 3600);
		return [c.router_enabled, c.router_view_transitions, c.continuity_forms, c.server_delta];
	};

	it('on by default with view transitions and forms; server delta only when written', () => {
		expect(router({})).toEqual([true, true, true, false]);
		expect(router({ router: { serverDelta: true } })).toEqual([true, true, true, true]);
		expect(router({ router: { viewTransitions: false, forms: false } })).toEqual([
			true,
			false,
			false,
			false
		]);
	});

	it('router: false takes view transitions, forms and server delta with it', () => {
		expect(router({ router: false })).toEqual([false, false, false, false]);
	});
});

describe('the region endpoint', () => {
	it('rate limit: 60 a minute by default, clamped at 0 and 1 ms, off with false', () => {
		expect(resolve_options({}, 3600).rate_limit).toEqual({ max: 60, windowMs: 60_000 });
		expect(resolve_options({ rateLimit: { max: -5, windowMs: 0 } }, 3600).rate_limit).toEqual({
			max: 0,
			windowMs: 1
		});
		expect(resolve_options({ rateLimit: false }, 3600).rate_limit).toEqual({
			max: 0,
			windowMs: 60_000
		});
	});

	it('session cookie: the name when one is written, else unbound', () => {
		expect(resolve_options({ sessionCookie: 'sid' }, 3600).session_cookie).toBe('sid');
		expect(resolve_options({ sessionCookie: '' }, 3600).session_cookie).toBe('');
		expect(resolve_options({}, 3600).session_cookie).toBe('');
	});
});

const code_of = (fn: () => unknown): string | undefined => {
	try {
		fn();
	} catch (e) {
		return (e as { code?: string }).code;
	}
};

const region_preset_ctx = (presets: Record<string, Record<string, unknown>>) => ({
	...HOST_CTX_DEFAULTS,
	root: '/app',
	libDir: '/app/src/lib',
	readFile: () => null,
	dev: false,
	virtualPathFor: (_host: string, iid: string) => `ogygia:region/entry/${iid}.js`,
	wrapperPathFor: (_host: string, iid: string) => wrapperVirtualId(iid),
	devUrlFor: (p: string) => `/@id/${p}`,
	visibleMargin: '0px',
	presets,
	pathModule: path
});

describe('the config seal table: region half', () => {
	const HOST = '/app/src/routes/+page.svelte';
	const use_preset = (name: string) =>
		dedent`
			<script>
			import C from './C.svelte' with { preset: '${name}' };
			</script>
			<C />
		`;

	it('use site names an unknown preset → build-voice error listing that subsystem’s preset names', () => {
		expect(
			code_of(() =>
				transformHost(
					use_preset('nope'),
					HOST,
					region_preset_ctx({ alpha: { wake: 'load' }, beta: { wake: 'idle' } })
				)
			)
		).toBe('region_import_invalid');
		expect(() =>
			transformHost(
				use_preset('nope'),
				HOST,
				region_preset_ctx({ alpha: { wake: 'load' }, beta: { wake: 'idle' } })
			)
		).toThrow(/unknown preset 'nope'\. Available: alpha, beta\./);
	});

	it('unknown key in any bag → config-load error, each vocabulary closed', () => {
		expect(code_of(() => ogygia({ nope: true } as never))).toBe('option_unknown');
		expect(code_of(() => ogygia({ presets: { card: { wakee: 'load' } as never } }))).toBe(
			'preset_key_unknown'
		);
	});

	it('empty preset → config-load error', () => {
		expect(code_of(() => ogygia({ presets: { nothing: {} } }))).toBe('preset_empty');
	});

	it('legacy spellings → pointed errors, never silent aliasing', () => {
		for (const [legacy, value] of [
			['regions', { visible: { margin: '200px' } }],
			['continuity', { forms: false }],
			['regionTtl', 600],
			['content', { markdown: {} }]
		] as const) {
			expect(code_of(() => ogygia({ [legacy]: value } as never))).toBe('option_unknown');
			expect(() => ogygia({ [legacy]: value } as never)).toThrow(
				new RegExp(`\`ogygia\\(\\{ ${legacy} \\}\\)\`[\\s\\S]*e/option_unknown`)
			);
		}
	});
});
