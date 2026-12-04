import type { Plugin } from 'vite';

type Hook = 'transform' | 'watchChange' | 'configResolved';

/** A Vite plugin's hook as a plain call, run with a context that records the files it watches. */
export function hook(
	plugin: Plugin,
	name: Hook,
	watched: string[] = []
): (...args: unknown[]) => Promise<unknown> {
	const found = plugin[name];
	if (!found) throw new Error(`${plugin.name} has no ${name} hook`);
	const run = typeof found === 'function' ? found : found.handler;
	const ctx = { addWatchFile: (file: string) => void watched.push(file), warn() {} };
	return async (...args) => Reflect.apply(run, ctx, args);
}

/** The code a transform hook gives back, or null when it leaves the module as it is. */
export function code_of(out: unknown): string | null {
	if (out === null || out === undefined) return null;
	if (typeof out === 'object' && 'code' in out && typeof out.code === 'string') return out.code;
	throw new Error('a transform gave back neither null nor { code }');
}
