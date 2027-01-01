/**
 * Heisenbench's macros (./macros.ts) as a Node `--import` hook, for a tool Node runs from source
 * whose files use them (internal/sim, internal/perf): `node --import
 * <repo>/internal/heisenbench/src/macro-hook.ts src/cli.ts`. Each file loads compiled in place, so
 * its `import.meta.url` stays its own.
 */
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { macro_compiled } from './macros.ts';

registerHooks({
	load(url, context, next) {
		if (!url.startsWith('file:')) return next(url, context);
		const at = url.indexOf('?');
		const code = macro_compiled(fileURLToPath(at === -1 ? url : url.slice(0, at)));
		if (code === null) return next(url, context);
		return { format: 'module-typescript', source: code, shortCircuit: true };
	}
});
