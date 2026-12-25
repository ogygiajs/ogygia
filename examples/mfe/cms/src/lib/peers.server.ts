/**
 * The CMS team's federation identity. cms both ANSWERS (it exposes its route table) and CALLS
 * (it stitches dash inside its own pages) — so `dash` is a peer it calls, `shell` a peer it hears
 * thaw notices from. Its own private key signs outbound hops + thaw notices.
 *
 * `expose: cms_router` is the whole app served as fragments. The cyclic import with router.ts
 * (which reads the `dash` peer) is fine: router.ts uses `dash` lazily, inside a load.
 */
import { federate } from '@ogygia/federation';
import { cms_router } from './router.ts';
import { csr } from './flags.server.ts';
import { env } from '$env/dynamic/private';

export const { dash } = federate({
	name: 'cms',
	key: env.CMS_SIGNING_KEY,
	base: '/cms',
	// the host peers sign their calls to cms for (a call made for another app is refused)
	audience: new URL(env.CMS_ORIGIN ?? 'http://localhost:5192').host,
	expose: cms_router,
	// the varies its pages read under a hop: the shell carries the csr arm it decided
	vary: [csr],
	peers: {
		dash: { origin: env.DASH_ORIGIN ?? 'http://localhost:5191', key: env.DASH_PUBLIC_KEY },
		shell: { origin: env.SHELL_ORIGIN ?? 'http://localhost:5190', key: env.SHELL_PUBLIC_KEY }
	}
});
