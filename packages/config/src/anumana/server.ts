/**
 * anumana's loader, for a model of server code. anumana loads a model's code with the client's
 * resolve conditions, so `esm-env`'s `BROWSER` is true and a package's browser half loads in place
 * of its server half: {@link anumana_server} loads it with the server's instead. And anumana loads
 * no Node module no plugin provides, so the ones a model's code reaches only at import
 * (`node:async_hooks`, `node:crypto`, `node:util`) resolve to stand-ins. So do two modules with an
 * `import()` of a name they build, which anumana refuses while modules load: Svelte's server
 * `crypto.js` and the table of core's server-manifest stub. A model whose rules read
 * what one of them does needs the real module, not these: KeptFacts and RenderCache carry reads
 * across awaits through `AsyncLocalStorage`, so they wait for anumana's own.
 */
import { fileURLToPath } from 'node:url';
import { defaultServerConditions, type Plugin } from 'vite';

/** The environment anumana loads models in, and the condition it adds to its own. */
const ANUMANA = 'anumana';

const STAND_INS: ReadonlyMap<string, string> = new Map([
	['async_hooks', fileURLToPath(new URL('./async-hooks.ts', import.meta.url))],
	['crypto', fileURLToPath(new URL('./crypto.ts', import.meta.url))],
	['util', fileURLToPath(new URL('./util.ts', import.meta.url))]
]);
/** Modules by the file that imports them and how: Svelte's server `crypto.js` and the table of
 *  core's server-manifest stub. */
const BY_IMPORTER: readonly { source: string; importer: RegExp; stand_in: string }[] = [
	{
		source: './crypto.js',
		importer: /[/\\]svelte[/\\]src[/\\]internal[/\\]server[/\\][^/\\]+\.js$/,
		stand_in: fileURLToPath(new URL('./svelte-server-crypto.ts', import.meta.url))
	},
	{
		source: './server.server-manifest-table.ts',
		importer: /[/\\]core[/\\]test[/\\]_stubs[/\\]server\.server-manifest\.ts$/,
		stand_in: fileURLToPath(new URL('./server-manifest-table.ts', import.meta.url))
	}
];

/** In anumana's environment alone (every other test keeps its own): the server's resolve
 *  conditions, and the modules above resolved to their stand-ins. */
export function anumana_server(): Plugin {
	return {
		name: 'ogygia:anumana-server',
		enforce: 'pre',
		configEnvironment(name, config) {
			if (name !== ANUMANA) return;
			config.resolve ??= {};
			config.resolve.conditions = ['ogygia-source', ...defaultServerConditions, ANUMANA];
		},
		resolveId(source, importer) {
			if (this.environment.name !== ANUMANA) return null;
			for (const by of BY_IMPORTER)
				if (source === by.source && importer !== undefined && by.importer.test(importer))
					return by.stand_in;
			return STAND_INS.get(source.replace(/^node:/, '')) ?? null;
		}
	};
}
