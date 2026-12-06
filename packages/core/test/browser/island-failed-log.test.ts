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
			.poll(
				() => errors.find((args) => args.some((a) => String(a).includes('island_hydrate_failed'))),
				{
					timeout: 5_000
				}
			)
			.toBeDefined();
		const line = errors.find((args) =>
			args.some((a) => String(a).includes('island_hydrate_failed'))
		)!;
		expect(line[0], 'a fixed format, so nothing in the text is read as a directive').toBe('%s');
		const text = line[1] as string;
		expect(text).toContain('a cause with %60c in it');
		expect(text).toContain(
			`/e/island_hydrate_failed?entry=${encodeURIComponent('/test/browser/fixtures/throws-percent-cause.ts')}`
		);
		expect(text, 'the link is the real link, never escaped for a format').not.toContain('%%');
	} finally {
		vi.restoreAllMocks();
		document.body.innerHTML = '';
	}
});
