/**
 * The shell's federation identity — ONE `federate()`, the whole transport config. Each peer is a
 * remote team: its public key verifies the thaw notices it sends the shell; the shell's own private
 * key signs every outbound hop. A hop carries the shell's visitor (hooks.server.ts) and browser
 * id, plus the varies a peer lists in `vary`, all signed (never via the browser).
 */
import { federate } from '@ogygia/federation';
import { env } from '$env/dynamic/private';
import { csr } from './flags.server.ts';

export const { cms, dash } = federate({
	name: 'shell',
	key: env.SHELL_SIGNING_KEY,
	// the host peers sign their notices to the shell for (one made for another app is refused)
	audience: new URL(env.SHELL_ORIGIN ?? 'http://localhost:5190').host,
	peers: {
		// the CMS team's whole app — mounted under /cms/[...rest]; bounded latency + SWR cache
		cms: {
			origin: env.CMS_ORIGIN ?? 'http://localhost:5192',
			key: env.CMS_PUBLIC_KEY,
			timeout: 800,
			cache: { ttl: 3000 },
			// the csr arm the shell decided: the cms renders the same one (its `federate({ vary })`)
			vary: [csr]
		},
		// the dash team's widget catalog — stitched into the shell's own pages
		dash: {
			origin: env.DASH_ORIGIN ?? 'http://localhost:5191',
			key: env.DASH_PUBLIC_KEY,
			timeout: 2000
		}
	}
});
