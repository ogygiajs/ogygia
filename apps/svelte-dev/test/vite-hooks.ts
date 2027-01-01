import type { Plugin } from 'vite';

/** A Vite plugin's transform hook as a plain call, run with a context that watches nothing. */
export function transform_of(plugin: Plugin): (code: string, id: string) => Promise<unknown> {
	const found = plugin.transform;
	if (!found) throw new Error(`${plugin.name} has no transform hook`);
	const run = typeof found === 'function' ? found : found.handler;
	const ctx = { addWatchFile() {}, warn() {} };
	return async (code, id) => Reflect.apply(run, ctx, [code, id]);
}
