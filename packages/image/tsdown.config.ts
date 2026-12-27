import { library, strip_marks } from '@ogygia/config/tsdown';
import { package_macros } from 'ogygia-internal-macros/plugin';

export default library({
	plugins: [strip_marks(), package_macros(new URL('.', import.meta.url))],
	// the encoder: installed with the plugin, resolved by the app at build
	external: ['sharp', 'vite']
});
