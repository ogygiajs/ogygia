import { routes, page, layout, redirect, error, anonymousVisitor } from '@ogygia/router';
import Plain from './Plain.svelte';
import GuardShell from './GuardShell.svelte';
import Denied from './Denied.svelte';

/** What the guarded loads did, read back through `/hk/ran` (a table with no guard). */
export const ran = { layout: 0, page: 0 };

// SERVED FROM THE HOOK (e2e/hook-mode.spec.ts): `sequence(ogygia.handle(), hook.handle, …)`, so
// these answers are built outside Kit's `resolve`.
export const hook = routes(
	{
		'/set': page(Plain, {
			load: (c) => {
				c.cookies?.set('hk-session', 'from-load', { path: '/' });
				return { said: 'set' };
			}
		}),
		'/drop': page(Plain, {
			load: (c) => {
				c.cookies?.delete('hk-session', { path: '/' });
				return { said: 'drop' };
			}
		}),
		'/login': page(Plain, {
			actions: {
				default: (c) => {
					c.cookies?.set('hk-session', 'from-action', { path: '/' });
					redirect(303, '/hk/set');
				}
			}
		}),
		'/who': page(Plain, { load: (c) => ({ said: c.visitor?.vid ?? 'nobody' }) }),
		'/early': page(Plain),
		'/sub': page(Plain, {
			load: async (c) => {
				await c.fetch('/hk/sub-login');
				return { said: 'sub' };
			}
		}),
		'/proxy': page(Plain, {
			load: async (c) => {
				await c.fetch('/hk/proxied');
				return { said: 'proxy' };
			}
		}),
		'/outside': page(Plain, {
			load: async (c) => {
				await c.fetch('https://outside.example/login');
				return { said: 'outside' };
			}
		}),
		'/cross': page(Plain, {
			load: async (c) => {
				await c.fetch('https://cross.example/x');
				return { said: 'cross' };
			}
		}),
		'/sub-login': {
			GET: (c) => (c.cookies?.set('hk-sub', 'v', { path: '/' }), c.json({ ok: true }))
		},
		'/ran': { GET: (c) => c.json(ran) }
	},
	{ base: '/hk', visitor: anonymousVisitor() }
);

const guarded = layout('guarded', GuardShell, {
	load: () => {
		ran.layout++;
		return { layoutSecret: 'LAYOUT-SECRET' };
	}
});

// A TABLE-WIDE GUARD: without `?in` it turns the visitor away with error(401).
export const guard = routes(
	guarded({
		'/': page(Plain, {
			load: () => {
				ran.page++;
				return { pageSecret: 'PAGE-SECRET' };
			}
		})
	}),
	{
		base: '/guard',
		error: Denied,
		load: (c) => {
			if (!c.url.searchParams.has('in')) error(401, 'Sign in first');
			return { guard: 'passed' };
		}
	}
);
