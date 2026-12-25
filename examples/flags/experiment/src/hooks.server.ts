import * as ogygia from 'ogygia/server';
import { flags } from '$lib/server/flags';

// The instance is a vary owner; its experiments bucket on core's browser id (`og-vid`).
export const handle = ogygia.handle({ vary: { owners: [flags.owner] } });
