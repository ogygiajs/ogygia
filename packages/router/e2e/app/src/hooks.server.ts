import type { Handle } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import { handle as ogygiaHandle } from 'ogygia/server';
import { hook, guard } from '$lib/hk/tables.ts';

// A hook between ogygia's handle and the tables that sets a cookie, as an auth hook refreshing a
// session does (e2e/hook-mode.spec.ts).
const early: Handle = ({ event, resolve }) => {
	if (event.url.pathname === '/hk/early') event.cookies.set('hk-early', 'from-hook', { path: '/' });
	return resolve(event);
};

export const handle = sequence(ogygiaHandle(), early, hook.handle, guard.handle);
