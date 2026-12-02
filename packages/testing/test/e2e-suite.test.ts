// The package's own e2e suite (playwright.config.ts): its specs boot the devtools lab's dev server,
// which the suite neither builds nor previews.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import config from '../playwright.config.ts';

const LAB = fileURLToPath(new URL('../../devtools/e2e/app', import.meta.url));

describe('e2e suite', () => {
	it("readies the devtools lab before the specs boot its dev server, so a fresh checkout's lab finds the tsconfig it extends", () => {
		expect(config.metadata).toEqual({ dev: LAB });
		expect(config.globalSetup).toBeTruthy();
	});
});
