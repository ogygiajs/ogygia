// An island whose page outlived its build, whose old file still answers with a 200 that cannot run
// (the test server's `moved_builds`, vitest.config.ts): it boots the island and waits for it to wake
// on the current build's file, hearing what the page said on the way. Each test that uses it is a
// file of its own: the reload message is said once per page.
import { afterEach, beforeEach, expect, inject, vi } from 'vitest';
import { from_b64 } from './b64.ts';
import { subscribe_realms } from '../_hooks.ts';
import { bootDev } from '../../src/runtime/full.ts';
import type { ClientRealm } from '../../src/runtime/client-plugins.ts';

const HYDRATED = 'ogygia-region[data-hydrated]';
/** The dev runtime's guard against reloading a tab twice in a row (runtime/stale-deps.ts). */
const DEV_RELOADED_AT = 'ogygia:dev:dep-reload';

beforeEach(() => {
	document.body.innerHTML = '';
	sessionStorage.setItem(DEV_RELOADED_AT, String(Date.now()));
});
afterEach(() => {
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

/** Boots the Counter island of build identity `name` (a fresh one per test), located at its old file, and waits until it
 *  wakes; what the page said on the way. */
export async function wakes_on_current_build(
	name: string
): Promise<{ said: string[]; heard: string[] }> {
	const said: string[] = [];
	vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
		said.push(a.map(String).join(' '));
	});
	const heard: string[] = [];
	const realms: ClientRealm[] = [
		{ name: 'test', client: { hooks: { reloadNeeded: (e) => void heard.push(e.url) } } }
	];
	document.body.innerHTML = from_b64(inject('counter_ssr_b64'));
	const el = document.querySelector('ogygia-region')!;
	el.setAttribute('entry', `${location.origin}/@moved/ogygia/og-region.${name}.js`);
	el.setAttribute('src', `${location.origin}/@moved/immutable/og-region.${name}.Old.js`);
	subscribe_realms(realms);
	bootDev(realms);
	await expect
		.poll(() => document.querySelector(HYDRATED) !== null, {
			timeout: 10_000,
			message: 'the island woke on the current build’s file'
		})
		.toBe(true);
	// (a little longer, so a reload said late, after the wake, is heard too)
	await new Promise((r) => setTimeout(r, 300));
	return { said, heard };
}

/** A fresh build identity whose name starts with `kind` (`html`: the host answers its old file with
 *  its fallback HTML). */
export const fresh_name = (kind: string): string => `${kind}${Math.random().toString(36).slice(2)}`;
