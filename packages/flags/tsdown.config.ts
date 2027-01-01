import { library } from '@ogygia/config/tsdown';
import { package_macros } from 'ogygia-internal-macros/plugin';

export default library({
	external: ['vitest'],
	plugins: [package_macros(new URL('.', import.meta.url))]
});
