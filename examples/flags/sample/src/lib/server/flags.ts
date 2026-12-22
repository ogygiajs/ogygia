/**
 * The app's flags: one instance, its adapters, and the members it declares. Server-only: nothing of
 * `@ogygia/flags` reaches the browser, only the values a load returns.
 */
import { env } from '$env/dynamic/private';
import { defineFlags, overrides } from '@ogygia/flags';

export const flags = defineFlags({
	// varies are `flag@shop:<name>`
	id: 'shop',
	adapters: [
		// `?og-exp=hero:bold` forces an arm, and a signed cookie keeps it for an hour, so the page's
		// server islands see it too. Anyone may here (a demo); a real app lets only its QA people
		// (`allow: (event) => …`).
		overrides({ allow: () => true, secret: [env.FLAGS_SECRET] })
	]
});

/** A 50/50 split, sticky by hash on the browser id: the same visitor sees the same hero. */
export const hero = flags.flag('hero', { control: 50, bold: 50 });

/** A rollout to half of visitors: a boolean flag, so the router takes it as a gate. */
export const newNav = flags.flag('new-nav', 50, { sticky: true });

/** Off for everyone unless forced: a switch the promo server island reads. */
export const promo = flags.flag('promo');
