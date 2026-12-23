import { library } from '@ogygia/config/tsdown';
import { package_macros } from 'ogygia-internal-macros/plugin';
import { strip } from 'anumana/build';

export default library({
	plugins: [strip({ check: true }), package_macros(new URL('.', import.meta.url))]
});
