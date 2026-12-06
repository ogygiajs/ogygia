import { expect, test, vi } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';

test('a failed island’s console line holds its code and its cause as text, a `%` in the cause kept as written (#2385)', async () => {
	const errors: unknown[][] = [];
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args));
	try {
		document.body.innerHTML =
			'<ogygia-region wake="load" entry="/test/browser/fixtures/throws-percent-cause.ts"><p>server</p></ogygia-region>';
		bootDev();
		await expect
			.poll(() => errors.find((args) => String(args[0]).includes('island_hydrate_failed')), {
				timeout: 5_000
			})
			.toBeDefined();
		const line = errors.find((args) => String(args[0]).includes('island_hydrate_failed'))!;
		expect(typeof line[0]).toBe('string');
		expect(line[0] as string).toContain('island_hydrate_failed');
		expect((line[0] as string).replaceAll('%%', '%')).toContain('a cause with %60c in it');
	} finally {
		vi.restoreAllMocks();
		document.body.innerHTML = '';
	}
});
