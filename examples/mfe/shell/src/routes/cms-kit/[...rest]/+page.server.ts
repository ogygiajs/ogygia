/**
 * mount.kit: the SAME cms app mounted from a PLAIN SvelteKit catchall — no ogygia router. The
 * shared client carries all transport policy; the hop's identity is the handle's visitor of this
 * request, as in the router. One tradeoff vs the router's mount(): an upstream 4xx becomes Kit's
 * error(status) — right status, shell's error page (the router keeps the MFE's error body too).
 */
import { mount } from '@ogygia/federation';
import { cms } from '$lib/federation.server.js';

const m = mount.kit(cms);
export const load = m.load;
export const actions = m.actions;
