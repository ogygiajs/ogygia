import type { Plugin } from 'vite';
import { definePlugin, type OgygiaPlugin } from '@ogygia/compiler/vite';
import { Options, type JumpstartOptions } from './options.ts';
import { ServerChunks } from './server-chunks.ts';

export type { JumpstartOptions } from './options.ts';

/**
 * `jumpstart()`: the server build in a few files, so a cold start reads a few files instead of
 * hundreds. Listed beside `ogygia()`:
 *
 * ```ts
 * plugins: [ogygia(), jumpstart({ external: ['sharp'] }), sveltekit()]
 * ```
 *
 * It changes the SSR build only: dependencies are bundled in (`noExternal`) except the packages in
 * `external`, the framework and every dependency the server loads at start go in one chunk, a
 * dependency only pages load in a chunk per set of pages that load it, and each region registry (a
 * script module that marks region imports) in a chunk of its own, which only a page that imports it
 * loads. The client build and dev are not touched, pages are served byte for byte as without it,
 * and each dependency runs when it would without it (the README says what differs). The build
 * prints one line naming each package left outside the bundle, and why, and one naming each
 * bundled package that may read a file beside its own module.
 */
export function jumpstart(options: JumpstartOptions = {}): [OgygiaPlugin, Plugin] {
	const chunks = new ServerChunks(new Options(options));
	return [
		definePlugin({ name: '@ogygia/jumpstart', build: (b) => chunks.attach(b.regions) }),
		chunks.plugin()
	];
}
