import { sequence } from '@sveltejs/kit/hooks';
import * as ogygia from 'ogygia/server';
import { flags } from '$lib/server/flags';
import { shop } from '$lib/server/shop';

export const handle = sequence(
	// The flags instance is a vary owner: each answer says which flags it read, and its decisions
	// ride on core's browser id (`og-vid`), minted on a visitor's first read.
	ogygia.handle({ vary: { owners: [flags.owner] } }),
	// The router table answers /shop and /beta; every other path goes on to Kit's routes.
	shop.handle
);
