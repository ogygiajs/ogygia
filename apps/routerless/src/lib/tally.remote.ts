import { command, form } from '$app/server';
import { bump_tally } from './server/tally';

export const bump = form(async () => ({ tally: bump_tally() }));

export const bump_quietly = command(async () => bump_tally());
