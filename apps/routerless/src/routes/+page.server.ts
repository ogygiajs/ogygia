import { read_tally } from '$lib/server/tally';

export const load = () => ({ tally: read_tally() });
