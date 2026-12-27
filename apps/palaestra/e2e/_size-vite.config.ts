// @why SvelteKit's client build reloads only the config file, so a strip() passed inline to vite.build() never reaches it: the size pages build with this file as their config (test: pnpm bundle-size matches the base on One island)
import { defineConfig, loadConfigFromFile, mergeConfig } from 'vite';
import { strip } from 'anumana/build';

export default defineConfig(async (env) => {
	const app = await loadConfigFromFile(env, undefined, process.cwd());
	if (app === null) throw new Error(`bundle-size: no vite config in ${process.cwd()}`);
	return mergeConfig(app.config, { plugins: [strip()] });
});
