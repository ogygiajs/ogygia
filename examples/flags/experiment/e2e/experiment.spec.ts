// The experiment example in a real browser: one layer, a holdout, exposures and a conversion. Each
// visitor is a browser id (`og-vid`) set before the first request, so the arms are reproducible.
import { test, expect, type BrowserContext, type Page } from '@playwright/test';

type Seen = { hero: { variant: string; by: string }; promo: { variant: string; by: string } };

const VISITORS = Array.from({ length: 40 }, (_, i) => `visitor-${String(i).padStart(5, '0')}`);

async function as_visitor(context: BrowserContext, vid: string): Promise<void> {
	await context.clearCookies();
	await context.addCookies([{ name: 'og-vid', value: vid, url: test.info().project.use.baseURL! }]);
}

async function seen(page: Page): Promise<Seen> {
	const read = async (member: string) => {
		const dd = page.locator(`dd[data-member="${member}"]`);
		return {
			variant: (await dd.getAttribute('data-variant'))!,
			by: (await dd.getAttribute('data-by'))!
		};
	};
	return { hero: await read('hero'), promo: await read('promo') };
}

test('a visitor is in at most one experiment of the layer, and holdouts are in neither', async ({
	page,
	context
}) => {
	const all: Seen[] = [];
	for (const vid of VISITORS) {
		await as_visitor(context, vid);
		await page.goto('/');
		const s = await seen(page);
		all.push(s);
		expect(
			[s.hero.by, s.promo.by].filter((by) => by === 'weights').length,
			`${vid} is assigned to at most one experiment`
		).toBeLessThanOrEqual(1);
		// the holdout is the instance's: a held visitor is held from both
		expect(s.hero.by === 'holdout', `${vid}'s holdout covers both`).toBe(s.promo.by === 'holdout');
		if (s.hero.by !== 'weights') expect(s.hero.variant).toBe('control');
		if (s.promo.by !== 'weights') expect(s.promo.variant).toBe('none');
	}
	// these 40 browser ids land in every case the page shows
	expect(all.some((s) => s.hero.by === 'weights')).toBe(true);
	expect(all.some((s) => s.promo.by === 'weights')).toBe(true);
	expect(all.some((s) => s.hero.by === 'layer' && s.promo.by === 'layer')).toBe(true);
	expect(all.some((s) => s.hero.by === 'holdout')).toBe(true);
});

test('a visitor keeps their arms across visits', async ({ page, context }) => {
	await as_visitor(context, VISITORS[3]!);
	await page.goto('/');
	const first = await seen(page);
	for (let i = 0; i < 3; i++) {
		await page.reload();
		expect(await seen(page)).toEqual(first);
	}
});

test('an assigned visitor is exposed once per view, and a sign-up carries their arms', async ({
	page,
	context,
	request
}) => {
	// (browser ids no other test or engine visits: the sink counts every view of the server's life)
	let vid = '';
	let arm: Seen['hero'] | undefined;
	for (const v of VISITORS.map(
		(id) => `${id.replace('visitor', 'buyer')}-${test.info().project.name}`
	)) {
		await as_visitor(context, v);
		await page.goto('/');
		const s = await seen(page);
		if (s.hero.by === 'weights') {
			vid = v;
			arm = s.hero;
			break;
		}
	}
	expect(arm, 'one of the visitors is in the hero experiment').toBeDefined();
	await expect
		.poll(async () => {
			const events = (await (await request.get('/exposures')).json()) as Array<
				Record<string, unknown> & { identity: { vid?: string } }
			>;
			return events.filter(
				(e) => e.kind === 'exposure' && e.flag === 'hero' && e.identity.vid === vid
			);
		})
		.toEqual([expect.objectContaining({ variant: arm!.variant, by: 'weights' })]);

	await page.getByRole('button', { name: 'Sign up' }).click();
	await expect(page.locator('[data-signed-up]')).toBeVisible();
	await expect
		.poll(async () => {
			const events = (await (await request.get('/exposures')).json()) as Array<
				Record<string, unknown> & { identity: { vid?: string } }
			>;
			return events.filter((e) => e.kind === 'track' && e.identity.vid === vid);
		})
		.toEqual([
			expect.objectContaining({
				name: 'signup',
				assignments: expect.objectContaining({ hero: arm!.variant })
			})
		]);
});
