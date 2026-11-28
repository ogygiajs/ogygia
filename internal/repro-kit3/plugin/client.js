// The browser half of the third build's plugin (REPRO_PLUGIN): it loads a module of its own as the
// runtime boots, as ogygia/plugin/client tells a plugin to load anything heavy. Nothing holds it.
import { defineClient } from 'ogygia/plugin/client';

export default defineClient({
	boot() {
		void import('./reads.js');
	}
});
