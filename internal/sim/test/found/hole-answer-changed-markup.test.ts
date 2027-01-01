// FOUND BY THE SIMULATOR (palaestra, seed 346199490; #2116): the visitor goes to /frame-batch, and
// one of its holes' answers comes with a changed byte in `data-ogygia-region-css`. The hole's sheet
// is then no longer ogygia's to lift into the head, and stays in the body. Bytes no server wrote
// are the network's, as a changed byte in the document's own HTML is: html-kept sets the document
// aside. Re-picked once a fork mixed its name into its parent's key (#2962), and again once a hole
// answer links its sheet instead of inlining it (#3324): seed 329 changes that byte in a
// /frame-batch tab's hole answer, and the `<link>` stays in the body. (Skipped without the app
// built.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { signature } from '../../src/ci.ts';
import type { Plan } from '../../src/cli.ts';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const ready = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'].some((b) =>
	existsSync(`${APP}${b}/server/index.js`)
);

const SEED = 329;
const PLAN: Plan = {
	actions: [
		{ kind: 'goto', tab: 0, path: '/frame-batch' },
		{ kind: 'open', path: '/frame-batch' },
		{ kind: 'open', path: '/frame-batch' }
	]
};

describe.skipIf(!ready)('found: a hole answer a changed byte reached', () => {
	it('puts no finding of the page’s HTML on the page (6ac8849d58)', async () => {
		process.env.SIM_APP = APP;
		const { run } = await import('../../src/cli.ts');
		const tampered: string[] = [];
		let in_body = 0;
		const res = await run(
			SEED,
			PLAN.actions.length,
			Infinity,
			async (world, v) => {
				for (const e of world.network.exchanges)
					if (e.tampered) tampered.push(new URL(e.url).pathname);
				for (const t of v.tabs) {
					const doc = t.page.mainFrame.document as unknown as Document;
					in_body += doc.body.querySelectorAll(
						'ogygia-region > style, ogygia-region > link'
					).length;
				}
			},
			PLAN
		);
		expect(tampered, 'the case it is for: a hole answer with a changed byte').toContain(
			'/__ogygia__'
		);
		expect(in_body, 'the case it is for: the hole’s sheet left in the body').toBeGreaterThan(0);
		expect(res.broken.filter((b) => signature(b) === '6ac8849d58')).toEqual([]);
	}, 300_000);
});
