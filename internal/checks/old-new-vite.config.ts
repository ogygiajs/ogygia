// The Vite config the old-against-new check (old-new.ts) builds and serves each app with: the app's
// own config, unchanged, plus one last plugin that records what every module became after every
// transform (Svelte's, ogygia's, barrels'), one JSON line per module, when OGYGIA_OLDNEW_RECORD names
// a file. The recorder returns nothing, so the build's output is the app's own.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { ConfigEnv, Plugin, UserConfig } from 'vite';

type AppConfig =
	| UserConfig
	| Promise<UserConfig>
	| ((env: ConfigEnv) => UserConfig | Promise<UserConfig>);

const app_config = process.env.OGYGIA_OLDNEW_APP_CONFIG;
if (!app_config)
	throw new Error(
		"old-new-vite.config.ts is the old-against-new check's config: run node internal/checks/old-new.ts (it sets OGYGIA_OLDNEW_APP_CONFIG to the app's own config)"
	);
const record = process.env.OGYGIA_OLDNEW_RECORD;
const app = ((await import(pathToFileURL(app_config).href)) as { default: AppConfig }).default;

function recorder(file: string): Plugin {
	return {
		name: 'ogygia-old-new-recorder',
		enforce: 'post',
		transform: {
			order: 'post',
			handler(code, id) {
				appendFileSync(file, `${JSON.stringify({ env: this.environment.name, id, code })}\n`);
			}
		}
	};
}

export default async (env: ConfigEnv): Promise<UserConfig> => {
	const config = typeof app === 'function' ? await app(env) : await app;
	return record ? { ...config, plugins: [...(config.plugins ?? []), recorder(record)] } : config;
};
