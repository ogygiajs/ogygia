import { navigating } from '$app/state';

/** Whether a navigation is under way: takes `navigating` from Kit, and no page. */
export const busy = (): boolean => navigating.to !== null;
