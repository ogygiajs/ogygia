/**
 * THE KIT MODULE PATCHES: every SvelteKit module whose text the compiler changes, in one table. Each
 * row names the module (by its id), the text of Kit's it relies on, and what it makes of it. Kit's
 * generated text is Kit's private code: `test/canary/kit-build.test.ts` asks a real Kit app for each
 * row's module and fails, naming the row, when its text moves (internal/notes/INVARIANTS.md
 * KIT-PUBLIC-ENV).
 *
 * @packageDocumentation
 */
import { dedent, OGYGIA_VERSION } from '@ogygia/core/contract';
import { warn } from './messages.ts';

/** One patch of a Kit module, applied to the browser's copy only. */
export interface KitPatch {
	/** what the row is for, as its canary names it */
	readonly name: string;
	/** the ids of the Kit modules it patches */
	readonly id: RegExp;
	/** the Kit majors that generate the module, and the serve mode it is generated for (absent:
	 *  every one); the canary asks each of them for it */
	readonly kits: readonly number[];
	readonly mode?: 'dev' | 'build';
	/** the id Kit's Vite plugin serves the module under, for a module Kit writes no file of */
	readonly virtual?: string;
	/** the module holds something only under Kit 2's `experimental.explicitEnvironmentVariables` */
	readonly explicit_env?: true;
	/** the module's text, patched; `null`: left as Kit wrote it */
	readonly patch: (code: string, id: string) => string | null;
}

const KIT_PAGE_THREAD = `\n${dedent`
	import { page as __og_kit_page, navigating as __og_kit_nav } from '$app/state';
	import * as __og_kit_navigation from '$app/navigation';
	globalThis[globalThis.Symbol.for('ogygia.kit-page')] = { page: __og_kit_page, navigating: __og_kit_nav, navigation: __og_kit_navigation };
`}\n`;
const KIT_DISCLOSE_VERSION = `(({}.hasOwnProperty.call(globalThis, '__ogygia') && globalThis.__ogygia?.v instanceof globalThis.Set) ? globalThis.__ogygia : (globalThis.__ogygia = { v: new globalThis.Set() })).v.add(${JSON.stringify(OGYGIA_VERSION)});\n`;

const kit_public_env_re = (mode: string) =>
	new RegExp(`/generated/${mode}/env/public/client\\.js$`);
const KIT2_DYNAMIC_PUBLIC = '\0virtual:env/dynamic/public';
const KIT2_EXPLICIT_PUBLIC = '\0virtual:__sveltekit/env/public/client';
/** Every browser module of Kit's that reads its dynamic public env from Kit's boot payload: Kit 3's
 *  `$app/env/public` as Kit generates it under its out dir (dev and build), and Kit 2's
 *  `$env/dynamic/public` and explicit `$app/env/public`, which Kit's Vite plugin serves. */
export const KIT_PUBLIC_ENV_CLIENT_RE: RegExp =
	/\/generated\/(?:build|dev)\/env\/public\/client\.js$|^\0virtual:(?:env\/dynamic\/public|__sveltekit\/env\/public\/client)$/;
const KIT_ENV_READER = `import { kit_env as __og_kit_env } from 'ogygia:boot/kit-env';\n`;
/** The id of the reader a patched module imports: a chunk closure that holds it reads Kit's dynamic
 *  public env in the browser (link/island-deps.ts `env`, what the server's `needs="env"` stamps). */
export const KIT_ENV_READER_ID_RE: RegExp = /(?:^|\0)ogygia:boot\/kit-env$/;
const READ = '__og_kit_env(import.meta.url)';
const DYNAMIC_READ_RE = /=\s*env\./;
const EXPORTS_ENV_RE = /\bexport const env\b/;
const STRING_OR_COMMENT_G =
	/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
const ENV_REFERENCE_RE = /(?<![\w$.])env(?![\w$]|\s*:)/;
const KIT2_GLOBAL = String.raw`globalThis\.__sveltekit_\w+`;

interface PayloadRead {
	readonly read_capturing_payload_holder: RegExp;
	readonly reads_a_dynamic_variable: RegExp;
	readonly read_when_dynamic: (holder: string) => string;
	readonly read_when_static_or_kept: ((holder: string) => string) | null;
}

function public_env_patch({
	read_capturing_payload_holder: read,
	reads_a_dynamic_variable: dynamic_re,
	read_when_dynamic: fallback,
	read_when_static_or_kept: inert
}: PayloadRead): KitPatch['patch'] {
	return (code, id) => {
		if (code.trim() === '') return null;
		const file = id.replace(/^\0/, '');
		const bare = code.replace(STRING_OR_COMMENT_G, (m) => (m[0] === '/' ? ' ' : '""'));
		const dynamic = dynamic_re.test(bare);
		const anchored = read.test(code);
		if (!dynamic && anchored && ENV_REFERENCE_RE.test(bare.replace(read, ''))) {
			warn('kit_env_unpatched', { file });
			return null;
		}
		const to = dynamic ? fallback : inert;
		if (to === null) return null;
		if (!anchored) {
			warn('kit_env_unpatched', { file });
			return null;
		}
		return (dynamic ? KIT_ENV_READER : '') + code.replace(read, (_, holder: string) => to(holder));
	};
}

/** The Kit module patches, in the order a module meets them. */
export const KIT_PATCHES: readonly KitPatch[] = [
	{
		name: "Kit's client app: the kit-page thread",
		id: /\/generated\/(?:build\/|dev\/)?client(-optimized)?\/app\.js$/,
		kits: [2, 3],
		patch: (code) => code + KIT_PAGE_THREAD + KIT_DISCLOSE_VERSION
	},
	{
		name: "Kit 3's dev $app/env/public: the env of a page Kit never started",
		id: kit_public_env_re('dev'),
		kits: [3],
		mode: 'dev',
		patch: public_env_patch({
			read_capturing_payload_holder: /const \{ env \} = (globalThis\.__sveltekit_dev);/,
			reads_a_dynamic_variable: DYNAMIC_READ_RE,
			read_when_dynamic: (g) => `const { env } = ${g} ?? { env: ${READ} };`,
			read_when_static_or_kept: (g) => `const { env } = ${g} ?? { env: {} };`
		})
	},
	{
		name: "Kit 3's built $app/env/public: the env of a page Kit never started",
		id: kit_public_env_re('build'),
		kits: [3],
		mode: 'build',
		patch: public_env_patch({
			read_capturing_payload_holder: /const env = (payload)\.env;/,
			reads_a_dynamic_variable: DYNAMIC_READ_RE,
			read_when_dynamic: (g) => `const env = ${g}.env ?? ${READ};`,
			read_when_static_or_kept: null
		})
	},
	{
		name: "Kit 2's $env/dynamic/public: the env of a page Kit never started",
		id: /^\0virtual:env\/dynamic\/public$/,
		kits: [2],
		virtual: KIT2_DYNAMIC_PUBLIC,
		patch: public_env_patch({
			read_capturing_payload_holder: new RegExp(`export const env = (${KIT2_GLOBAL})\\.env;`),
			reads_a_dynamic_variable: EXPORTS_ENV_RE,
			read_when_dynamic: (g) => `export const env = ${g}?.env ?? ${READ};`,
			read_when_static_or_kept: null
		})
	},
	{
		name: "Kit 2's explicit $app/env/public: the env of a page Kit never started",
		id: /^\0virtual:__sveltekit\/env\/public\/client$/,
		kits: [2],
		virtual: KIT2_EXPLICIT_PUBLIC,
		explicit_env: true,
		patch: public_env_patch({
			read_capturing_payload_holder: new RegExp(`const env = (${KIT2_GLOBAL})\\.env;`),
			reads_a_dynamic_variable: DYNAMIC_READ_RE,
			read_when_dynamic: (g) => `const env = ${g}?.env ?? ${READ};`,
			read_when_static_or_kept: (g) => `const env = ${g}?.env;`
		})
	}
];

/** `code` with every patch whose module `id` is, for the browser; `code` itself when none applies. */
export function patch_kit_module(code: string, id: string): string {
	let out = code;
	for (const row of KIT_PATCHES) if (row.id.test(id)) out = row.patch(out, id) ?? out;
	return out;
}

/** `ogygia:server/kit-env-url`: where this app's Kit serves its public env (`env_url`, Kit's
 *  `get_public_env`, the same in Kit 2 and 3), `null` with no Kit: no region then says it needs env.
 *  It imports nothing of Kit's. */
export function kit_env_url_module(major: number | null, env_url: string): string {
	return `export function kit_env_url() { return ${JSON.stringify(major === null ? null : env_url)}; }\n`;
}

/** Where Kit serves its public env module (`<base>/<app dir>/env.js`, Kit's `get_public_env`): a
 *  path on the app's own origin. */
export function kit_env_path(base: string, app_dir: string): string {
	return `${base}/${app_dir}/env.js`;
}

/** `ogygia:boot/kit-env`: the runtime's reader at `file` (a patched module hands it its own URL:
 *  the app it belongs to), and where this app's Kit serves `env.js`. */
export function kit_env_reader_module(file: string, env_url: string): string {
	return dedent`
		export { kit_env } from ${JSON.stringify(file)};
		export const kit_env_url = ${JSON.stringify(env_url)};
	`;
}
