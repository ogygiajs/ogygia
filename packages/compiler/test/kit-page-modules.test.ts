// Kit's page modules as the server build finds them: by resolving `$app/state` and `$app/stores`,
// then taking every module of Kit's page state, since `$app/state` only re-exports the page that
// `state/server.js` reads from the request.
import { describe, expect, it } from 'vitest';
import { is_kit_page, kit_modules } from '../src/link/page-read-answers.ts';

const APP = '/app/node_modules/@sveltejs/kit/src/runtime/app';

const resolver =
	(ids: Record<string, string>) =>
	async (specifier: string): Promise<{ id: string } | null> => {
		if (specifier === '$app/stores' && !('$app/stores' in ids))
			throw new Error('no $app/stores here');
		return specifier in ids ? { id: ids[specifier] } : null;
	};

describe("Kit's page modules", () => {
	it('are every module under the directory `$app/state` resolves into, and `$app/stores` with any directory of its name', async () => {
		const kit = await kit_modules(
			resolver({ '$app/state': `${APP}/state/index.js`, '$app/stores': `${APP}/stores.js` })
		);
		expect(kit).not.toBeNull();
		for (const id of [
			`${APP}/state/index.js`,
			`${APP}/state/server.js`,
			`${APP}/state/client.js?v=1`,
			`${APP}/stores.js`,
			`${APP}/stores/index.js`
		])
			expect([id, is_kit_page(kit!, id)]).toEqual([id, true]);
		for (const id of [`${APP}/paths/index.js`, `${APP}/navigation/index.js`, `${APP}/stores2.js`])
			expect([id, is_kit_page(kit!, id)]).toEqual([id, false]);
		expect(kit!.runtime).toBe('/app/node_modules/@sveltejs/kit/src/runtime/');
	});

	it('come from `$app/state` alone when resolving `$app/stores` throws', async () => {
		const kit = await kit_modules(resolver({ '$app/state': `${APP}/state/index.js` }));
		expect(kit).not.toBeNull();
		expect(is_kit_page(kit!, `${APP}/state/server.js`)).toBe(true);
		expect(is_kit_page(kit!, `${APP}/stores.js`)).toBe(false);
	});

	it('are none when neither resolves', async () => {
		expect(await kit_modules(resolver({}))).toBeNull();
	});
});
