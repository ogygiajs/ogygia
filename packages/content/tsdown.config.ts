import { library } from '@ogygia/config/tsdown';
import { package_macros } from 'ogygia-internal-macros/plugin';
import { strip } from 'anumana/build';

export default library({
	plugins: [strip({ check: true }), package_macros(new URL('.', import.meta.url))],
	// the content stack: installed with the plugin, resolved by the app at runtime
	external: [
		'mdsvex',
		/^@twinkleplop\//,
		'@orama/orama',
		'bits-ui',
		'vite',
		/^@sveltejs\/vite-plugin-svelte/
	]
});
