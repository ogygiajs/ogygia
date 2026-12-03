import type { Handle, HandleFetch } from '@sveltejs/kit';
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

// What the app's fetch hook answers itself (a proxy's backend, a third party), and an outside URL it
// routes into the app (e2e/hook-mode.spec.ts): Kit copies a sub-request's cookies only from an
// answer the app served.
export const handleFetch: HandleFetch = ({ event, request, fetch }) => {
	const url = new URL(request.url);
	if (url.pathname === '/hk/proxied' || url.origin === 'https://cross.example')
		return Promise.resolve(
			new Response('{}', { headers: { 'set-cookie': 'hk-backend=x; Path=/' } })
		);
	if (url.origin === 'https://outside.example')
		return fetch(new Request(new URL('/hk/sub-login', event.url), request));
	return fetch(request);
};
