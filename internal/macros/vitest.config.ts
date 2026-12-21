import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		environment: 'node',
		include: ['test/**/*.test.ts'],
		// @why a test that reads types builds a TypeScript program per site (about 0.5 s idle, past 5 s on a loaded CI runner) (test: test/machine.test.ts › a member the build rewrites, written without its $, is refused with its $ name)
		testTimeout: 60_000
	}
});
