import type { BootLink, NavLink } from './boot-link.ts';
import { L_SOFT } from './boot-link-index.ts';

let link: BootLink | null = null;

/**
 * Take the boot's link (./boot-link.ts `BootLink`): what a lazy chunk's `init` does as the boot
 * imports it (the hydrate core, the router's navigation, interaction replay). Every module those
 * chunks share reads it here; the boot never imports this module
 * (test/runtime-boot-svelte-free.test.ts).
 */
export function init(boot: BootLink): void {
	link = boot;
}

/** The boot's link, once a lazy chunk was handed it. */
export function boot_link(): BootLink {
	if (link === null) throw new Error('[ogygia] https://ogygiajs.dev/e/slot_not_linked?name=boot');
	return link;
}

/** The boot's link as the page navigation reads it (./router-nav.ts): a build that loads the
 *  navigation filled its places. */
export function nav_link(): NavLink {
	const boot = boot_link();
	if (boot[L_SOFT] === undefined)
		throw new Error('[ogygia] https://ogygiajs.dev/e/slot_not_linked?name=nav');
	return boot as NavLink;
}

/** The boot's link, or `null` where no boot handed one (the server's render, a harness). */
export function boot_link_or_null(): BootLink | null {
	return link;
}
