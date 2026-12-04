/**
 * The homepage's sea is asked for before the page first paints, as the island and the palm are, so it
 * does not pop in after them, and only the sea of the theme on screen is downloaded (docs app).
 *
 *   pnpm turbo run e2e --filter=docs
 *
 * Self-booting: the docs app's `vite dev` comes up in `beforeAll` and is torn down after.
 */
import { test, expect, REPO as root } from '@ogygia/tooling/e2e';
import { downloads, hear_downloads } from '@ogygia/tooling/e2e/downloads.ts';
import { port, spawn_server, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';

const PORT = port(5174);
const base = `http://127.0.0.1:${PORT}`;

let srv: SpawnedServer | undefined;

test.beforeAll(async () => {
	test.setTimeout(5 * 60_000);
	srv = await spawn_server({
		cmd: 'pnpm',
		args: [
			'--filter',
			'docs',
			'exec',
			'vite',
			'dev',
			'--port',
			String(PORT),
			'--strictPort',
			'--host',
			'127.0.0.1'
		],
		cwd: root,
		app: `${root}/apps/docs`,
		url: `${base}/docs/start/overview`,
		timeout_ms: 180_000
	});
	await fetch(`${base}/`);
});
test.afterAll(() => srv?.kill());

const cases = [
	{ name: 'a dark device', scheme: 'dark', pick: null, shown: 'dark', hidden: 'light' },
	{ name: 'a light device', scheme: 'light', pick: null, shown: 'light', hidden: 'dark' },
	{
		name: 'a light device set to dark',
		scheme: 'light',
		pick: 'dark',
		shown: 'dark',
		hidden: 'light'
	}
] as const;

for (const c of cases) {
	test(`on ${c.name}, the sea is asked for before the page first paints, and the other theme's sea is never fetched`, async ({
		page
	}) => {
		test.setTimeout(2 * 60_000);
		await page.emulateMedia({ colorScheme: c.scheme, reducedMotion: 'reduce' });
		if (c.pick) {
			const pick = c.pick;
			await page.addInitScript((p) => localStorage.setItem('og-theme', p), pick);
		}
		const seas: string[] = [];
		page.on('request', (r) => {
			const m = /ocean-(dark|light)-\d+/.exec(r.url());
			if (m) seas.push(m[1]);
		});
		await hear_downloads(page);
		await page.goto(`${base}/`, { waitUntil: 'load', timeout: 60_000 });
		const sea = new RegExp(`ocean-${c.shown}-\\d+`);
		const asked = Math.min(
			...(await downloads(page)).filter((d) => sea.test(d.name)).map((d) => d.start)
		);
		const painted = await page.evaluate(
			// oxlint-disable-next-line ogygia/downloads-heard -- a paint entry, not a download: the resource timeline's cap does not reach it
			() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? -1
		);
		expect(painted, 'the page has painted').toBeGreaterThan(0);
		expect(asked, `the ${c.shown} sea is asked for before the page first paints`).toBeLessThan(
			painted
		);
		expect(seas, `only the ${c.shown} sea is fetched`).not.toContain(c.hidden);
	});
}
