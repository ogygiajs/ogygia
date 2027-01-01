/**
 * THE DEV BRIDGE of one dev server: what its generated server modules read off the compiler serving
 * it, as they run (the module text is made once; what it reads changes while dev runs). Each open dev
 * server has its own bridge under its own `Symbol.for` key, written into every server module that
 * server loads, so two dev servers of one root open at once (a restart's old server still answering,
 * or one process serving two) each read their own (test/vite-hooks.test.ts › the dev bridge).
 *
 * @packageDocumentation
 */
import { randomUUID } from 'node:crypto';
import type { Scope } from '@ogygia/machine';
import type { ViteDevServer } from 'vite';

/** The readers a dev server's generated server modules call, each answering now. */
export interface DevBridge {
	/** the og.$ factories the compiler holds (tag → factory source): `ogygia:server/region-deps`
	 *  `fn_manifest()` (apps/palaestra/e2e/dev-dollar-fn.spec.ts) */
	fn_manifest(): Record<string, string>;
}

/** One open dev server: the scope it serves in (closed when it closes), its environments, and the
 *  key of its bridge, which its generated server modules read. */
export interface DevServed {
	readonly scope: Scope;
	readonly server: ViteDevServer;
	readonly environments: ReadonlySet<object>;
	readonly bridge_key: string;
}

/** A generated server module's call of the bridge's `reader` under `key`: `undefined` once that dev
 *  server closed, or with no dev server serving the module (`key` null). */
export const dev_bridge_call = (key: string | null, reader: keyof DevBridge): string =>
	key === null
		? 'undefined'
		: `globalThis[globalThis.Symbol.for(${JSON.stringify(key)})]?.${reader}()`;

/** Opens `bridge` for one dev server of the app at `root` under a key of its own, held while `scope`
 *  is open; returns the key. */
export function open_dev_bridge(root: string, bridge: DevBridge, scope: Scope): string {
	const key = `ogygia.dev.bridge:${root}#${randomUUID()}`;
	const slots = globalThis as Record<symbol, DevBridge | undefined>;
	const slot = Symbol.for(key);
	slots[slot] = bridge;
	scope.defer(() => {
		delete slots[slot];
	});
	return key;
}
