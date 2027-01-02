import { afterEach, expect, it } from 'vitest';
import { browser_runs } from '../src/vitest.ts';

const original = process.env.OGYGIA_BROWSERS;

afterEach(() => {
	if (original === undefined) delete process.env.OGYGIA_BROWSERS;
	else process.env.OGYGIA_BROWSERS = original;
});

it('WebKit test files run one at a time while other browsers keep their parallelism', async () => {
	process.env.OGYGIA_BROWSERS = 'chromium,webkit,firefox';
	const runs = await browser_runs();
	expect(runs.instances).toEqual([
		{ browser: 'chromium' },
		{ browser: 'webkit', fileParallelism: false },
		{ browser: 'firefox' }
	]);
});
