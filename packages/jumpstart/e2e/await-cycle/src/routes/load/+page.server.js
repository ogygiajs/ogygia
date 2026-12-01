import { user } from '$lib/server';

export const load = () => ({ who: user() });
