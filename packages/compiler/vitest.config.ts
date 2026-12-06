import { defineConfig, mergeConfig } from 'vitest/config';
import { pluginTests } from '@ogygia/config/vitest';
import { server_marks_plugin } from './src/vite/server-marks.ts';

// Core's runtime messages are published the way core's own unit tests publish them.
export default defineConfig(
	mergeConfig(pluginTests(), {
		plugins: [server_marks_plugin(() => [])],
		test: { setupFiles: ['../core/test/_setup/messages.ts'] }
	})
);
