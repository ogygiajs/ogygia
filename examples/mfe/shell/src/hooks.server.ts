import { sequence } from '@sveltejs/kit/hooks';
import type { Handle } from '@sveltejs/kit';
import * as ogygia from 'ogygia/server';
import { postrender } from '@ogygia/postrender';
import { flags } from '$lib/flags.server.js';
import { shell_router } from '$lib/shell-router.js';

// The shell's programmatic router owns /cms/* (the mounted CMS app); everything else
// falls through to the Kit filesystem routes (the home page) — two routers, one app.
const mounted: Handle = async ({ event, resolve }) => shell_router.handle({ event, resolve });

export const handle = sequence(
	ogygia.handle({
		// THE identity (pretend session: a real app reads cookies / its auth layer here). Read as
		// `visitor(event)`, or `c.visitor` in the router; every hop signs it in (on-behalf-of,
		// never via the browser), so the cms and dash see the same person.
		visitor: () => ({ sub: 'demo', roles: ['admin'], locale: 'fr' }),
		vary: { owners: [flags.owner] },
		// The page store: the shell's pages are stored on their first request. Its anonymous home
		// bakes a static dash widget and is stored; a publish or deploy on the dash team clears it
		// via a cross-app thaw notice. The /cms/* mount pages read the visitor (the cms greets
		// them), so they stay per-request.
		postrender: postrender()
	}),
	mounted
);
