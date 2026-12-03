/**
 * Remote-seeds feature: seed the reused Kit client query cache from the server's
 * `application/ogygia-remote` script, once per document and again after a navigation replaced the
 * page (test/remote-seeds.test.ts). A hydrate-phase feature, never in the boot
 * (test/runtime-boot-svelte-free.test.ts): the hydrate core and the page feature read it
 * (`ogygia:boot/remote-seeds`).
 *
 * @packageDocumentation
 */
import { boot_link } from './lazy-link.ts';
import { L_RUNTIME_SESSION, L_SERVER_CHANNEL } from './boot-link-index.ts';
import { app, seed_query_responses as seed_with } from '../shims/kit-remote/client-stub.ts';
import { page_value_decoders } from './page-decoders.ts';

export { clear_remote_seeds, release_remote_instances } from '../shims/kit-remote/remote-cache.ts';

/** A remote seed's `text` into the query cache, read as a page value: a query whose class did not
 *  load fails where it is read, and every other query seeds (#2303). */
export function seed_query_responses(text: string): void {
	seed_with(text, page_value_decoders(app.decoders));
}

const REMOTE_SEED_SELECTOR = 'script[type="application/ogygia-remote"]';

/** This document's remote seed into the query cache, once per document. */
export function seed_once(): void {
	const session = boot_link()[L_RUNTIME_SESSION];
	if (session.remote_seeded) return;
	session.mark_remote_seeded();
	if (typeof document === 'undefined') return;
	const text = boot_link()[L_SERVER_CHANNEL](document, REMOTE_SEED_SELECTOR)?.textContent;
	if (text) seed_query_responses(text);
}
