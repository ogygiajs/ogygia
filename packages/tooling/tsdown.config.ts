import { library } from '@ogygia/config/tsdown';
import { package_macros } from 'ogygia-internal-macros/plugin';

/** The harness's own runners (`@playwright/test`, `vitest`) stay imports, resolved from the repository's install. */
export default library({
	plugins: [package_macros(new URL('.', import.meta.url))],
	external: ['@playwright/test', 'vitest']
});
