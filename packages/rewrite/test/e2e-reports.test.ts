// The package runs two e2e suites (the default router, and serverDelta on), and in CI each writes a
// JSON report per engine for the tests report: two suites writing one file leave only the second's
// tests in it (#2700).
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllEnvs());

type Reporter = [string, { outputFile?: string }?];
const json_report = (config: { reporter?: unknown }): string | undefined =>
	(config.reporter as Reporter[]).find(([name]) => name === 'json')?.[1]?.outputFile;

it('the default and the serverDelta e2e suites write their CI reports to files of their own', async () => {
	vi.stubEnv('CI', '1');
	vi.stubEnv('OGYGIA_BROWSERS', 'webkit');
	const plain = (await import('../playwright.config.ts')).default;
	const delta = (await import('../playwright.delta.config.ts')).default;
	expect(json_report(plain)).toBeDefined();
	expect(json_report(delta)).toBeDefined();
	expect(json_report(delta)).not.toBe(json_report(plain));
});
