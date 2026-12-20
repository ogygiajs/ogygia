import { library } from '@ogygia/config/tsdown';
import { package_macros } from 'ogygia-internal-macros/plugin';

export default library({
	plugins: [package_macros(new URL('.', import.meta.url))],
	// the harness's own runners, resolved from the repository's install
	external: ['@playwright/test', 'vitest']
});
