/**
 * The shell's OWN v2 router — the headline API: a whole remote app mounted under shell
 * chrome with ONE table entry. Identity is the handle's `visitor` (hooks.server.ts), read here as
 * `c.visitor`; the csr arm rides the cms peer's hops (`vary` in federation.server.ts).
 */
import { routes, layout } from '@ogygia/router';
import { mount } from '@ogygia/federation';
import { cms } from './federation.server.ts';
import ShellChrome from './ShellChrome.svelte';
import ShellError from './ShellError.svelte';

// error boundary on the chrome layout: a dead mounted app renders the shell's card, not a 500
const chrome = layout('shell', ShellChrome, { error: ShellError });

// The shell's OWN home is a plain KIT route (routes/+page.*) whose load returns REGION values —
// proof that a region crosses a Kit load through the transport hook (src/hooks.ts). The router
// here owns only the mounted cms app.
export const shell_router = routes(
	{
		...chrome({
			// the cms PEER carries the transport policy; mount() is just the page glue
			'/cms/[...rest]': mount(cms)
		})
	},
	// (A hop's claims are built without a read, so carrying the csr arm to the cms reads nothing
	// on the shell's own pages: the anonymous home stays storable.)
	{ base: '' }
);
