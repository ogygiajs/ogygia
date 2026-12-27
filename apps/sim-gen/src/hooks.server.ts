import { sequence } from '@sveltejs/kit/hooks';
import * as ogygia from 'ogygia/server';
// (a seed with a peer mounts its pages here; otherwise this hook passes every request on)
import { handle as mounted } from '$lib/gen/mount.server';
// (a seed's flag, its owner wired before the first request, and its exposure sink; none without one)
import { owners } from '$lib/gen/flags.server';
// (the page store: one backend for every server instance and build of the run)
import { store } from '$lib/gen/store.server';
// (a seed's reshape pass, in front of ogygia's: a web-component server render; else it passes on)
import { handle as reshaped } from '$lib/gen/reshape.server';

export const handle = sequence(
	reshaped,
	ogygia.handle({
		// (a peer's `/who` page shows this visitor, signed into the hop)
		visitor: () => ({ sub: 'visitor' }),
		vary: { owners },
		postrender: store
	}),
	mounted
);
